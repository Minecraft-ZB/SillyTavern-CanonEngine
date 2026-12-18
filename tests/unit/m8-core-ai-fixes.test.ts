import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assetRows,
  LOCAL_LORE_MUTE_REASON,
  sha256,
  textHash,
  type OriginalEvent,
  type OriginalOrder,
} from '../../src/core';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { buildPacket, retrieve, type PacketInput } from '../../src/core/runtime/context';
import { runGate, type GateInput } from '../../src/core/runtime/gate';
import { orderCue, orderProgress, stepKey } from '../../src/core/runtime/original-order';
import {
  EVAL_CHANCE_NOTE,
  EVAL_FRAMES_NOTE,
  EVAL_GROUPS_NOTE,
  EVAL_LEAP_NOTE,
  EVAL_ORDER_NOTE,
  EVAL_SIDE_NOTE,
} from '../../src/core/runtime/prompts';
import { DEFAULT_PLAYER_VOICE } from '../../src/core/runtime/voice';
import type { CheckedVerdict } from '../../src/core/runtime/alignment-marks';
import { binding, credentialLabel } from '../../src/hosts/sillytavern/live-recall';
import type { StHost } from '../../src/hosts/sillytavern/st';
import type { HttpError } from '../../src/hosts/sillytavern/checkpoint';
import { applyDraft, library } from '../../src/hosts/sillytavern/workshop-data';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { searchRows } from '../../src/v2/search-index';
import { at, D, defaultTask, makeEngine, occ, tick } from './fake';
import { demoRaw, load, ROOT } from './helpers';

const demoText = () => readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
const framesText = () => readFileSync(join(ROOT, 'examples', 'demo', 'frames-demo.canon.json'), 'utf8');

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// #7: live-recall keep set only pins deferred lanes, not rejected chosen rows
// ---------------------------------------------------------------------------
describe('#7 live-recall checkpoint keep set', () => {
  it('allows projectHistory to fold rejected candidates from chosen lanes while protecting selected, parents, newest 10, and deferred lanes', async () => {
    const { host, engine } = makeEngine();
    await engine.bind(demoText(), { startTick: tick(5, 18, 0), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;
    const idx = engine.current!.index;
    const now = idx.state.clock.lo;

    const addOcc = (
      id: string,
      seq: number,
      title: string,
      account: string,
      ageMin: number,
      causes: string[] = [],
    ) => {
      const t = now - ageMin;
      const ev = {
        occurrenceId: id,
        seq,
        recordId: 'rec_' + id,
        commitId: 'cmt_' + id,
        kind: 'world_event' as const,
        sourceMessageIds: [],
        actors: [],
        affected: [],
        locations: [],
        refPhrases: [],
        title,
        account,
        origin: 'gm' as const,
        time: { lo: t, hi: t, precision: 'minute' as const },
        visibility: { mode: 'public' as const, knower_ids: [] },
        causes,
        outcome: [],
      };
      idx.state.occurrences.set(id, ev);
      c.ledgerRecords.push({
        sequence: seq,
        recordId: ev.recordId,
        commitId: ev.commitId,
        branchId: c.branchId,
        kind: 'world_event',
        storyTime: ev.time,
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [id],
        visibility: ev.visibility,
        summary: title,
        evidenceKind: 'direct',
        occurrences: [ev],
      });
    };

    const pad = '这是一段普通日常细节记录，用来确认折叠后会被摘要替代。'.repeat(8);
    // Parent of selected event (not directly matched by query, fetched via parents:[1])
    addOcc('ev_parent', 1, '旧仓库清点', 'PARENT_FULL_ACCOUNT ' + pad, 900);
    // Lane 1 (assets, chosen #1): two candidates — #1 selected, #2 rejected by model
    addOcc('ev_selected', 2, '铜币交易记录', 'SELECTED_FULL_ACCOUNT 钱包交易明细 ' + pad, 800, ['ev_parent']);
    addOcc('ev_rejected_1', 3, '木箱账簿核对', 'REJECTED_ONE_FULL_ACCOUNT 钱包盘点杂项 ' + pad, 780);
    // Lane 2 (scene, chosen #2): candidate rejected by model
    addOcc('ev_rejected_2', 4, '南街地点巡查', 'REJECTED_TWO_FULL_ACCOUNT 街道周边环境 ' + pad, 760);
    // Lane 3 (world, deferred because limit=2): must stay protected in keep
    addOcc('ev_deferred', 5, '灯塔铜铃鸣响', 'DEFERRED_FULL_ACCOUNT 铜铃清鸣回荡 ' + pad, 740);
    // 11 newer filler events so seq 1..5 are strictly outside newest 10 (newest 10 = seq 102..111)
    for (let i = 1; i <= 11; i++) {
      addOcc(`ev_new_${i}`, 100 + i, `近期记录${i}`, `NEWEST_ACCOUNT_${i} ` + pad, 300 - i * 10);
    }

    const st = host as unknown as StHost;
    vi.stubGlobal('__CANON_CHECKPOINT__', binding(host.chatId()!, c.sessionId, c.branchId, c.packHash));
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({ getRequestHeaders: () => ({}), chat: host.chat.map((m) => ({ mes: m.text })) }),
    });

    const allSearchRows = searchRows(c.ledgerRecords);
    const proof = sha256(JSON.stringify(allSearchRows));
    const assets = assetRows(c);
    const assetProof = sha256(JSON.stringify(assets));
    const recallRequests: string[] = [];

    vi.stubGlobal('fetch', async (url: string, opts?: RequestInit) => {
      if (url === '/api/plugins/canon-memory/search') {
        const body = JSON.parse(String(opts?.body || '{}')) as {
          scope: string;
          terms: string[];
          readIds?: string[];
        };
        const wanted = new Set(body.terms || []);
        const hits = allSearchRows.filter((r) => r.keys.some((k) => wanted.has(k))).map((r) => r.id);
        return Response.json({
          scope: body.scope,
          revision: c.revision,
          count: allSearchRows.length,
          proof,
          hits,
          evidence: body.readIds?.length ? body.readIds : undefined,
          assetCount: assets.length,
          assetProof,
        });
      }
      if (url === '/api/secrets/read') {
        return Response.json({ api_key_deepseek: [{ id: 'flash-key', label: credentialLabel }] });
      }
      if (url === '/api/backends/chat-completions/generate') {
        const body = JSON.parse(String(opts?.body || '{}'));
        const sys = String(body.messages?.[0]?.content || '');
        const user = JSON.parse(String(body.messages?.[1]?.content || '{}'));
        recallRequests.push(sys);
        if (sys.includes('物品来源')) {
          const selIdx = (user.entries as { id: number; title: string }[]).find((e) => e.title.includes('铜币交易'))!.id;
          return Response.json({ choices: [{ message: { content: JSON.stringify({ ids: [selIdx], parents: [selIdx] }) } }] });
        }
        return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
      }
      throw Error('unexpected fetch URL: ' + url);
    });

    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    cp.installCheckpoint(st, engine);
    try {
      const query = '核对钱包交易和铜币，顺便查查木箱账簿、南街地点以及灯塔铜铃。';
      const note = await st.recallForTurn!({
        index: idx,
        query,
        scene: [],
        signal: new AbortController().signal,
        operationId: 'op-live-7',
      });
      // Limit=2 dispatches only the first 2 active lanes (assets + scene); world lane is deferred.
      expect(recallRequests).toHaveLength(2);
      const plan = st.historyPlan!('op-live-7');
      expect(plan).toBeDefined();

      // Protected items: selected, direct parent, deferred lane candidate, newest 10
      expect(plan!.keep.has('ev_selected')).toBe(true);
      expect(plan!.keep.has('ev_parent')).toBe(true);
      expect(plan!.keep.has('ev_deferred')).toBe(true);
      expect(plan!.keep.has('ev_new_11')).toBe(true);
      expect(plan!.keep.has('ev_new_2')).toBe(true);
      // Rejected candidates from dispatched chosen lanes MUST NOT be pinned
      expect(plan!.keep.has('ev_rejected_1')).toBe(false);
      expect(plan!.keep.has('ev_rejected_2')).toBe(false);

      // Verify projectHistory actually folds rejected chosen-lane rows while keeping protected rows intact
      const retrieval = retrieve(idx, {
        refs: [],
        claims: [],
        sceneEntityIds: [],
        causalSeedEntityIds: [],
        freeText: [],
        checkpointTick: now,
      });
      for (const id of ['ev_parent', 'ev_selected', 'ev_rejected_1', 'ev_rejected_2', 'ev_deferred', 'ev_new_11']) {
        retrieval.occurrences.set(id, new Set(['causal']));
      }
      const pkt = buildPacket({
        pack: idx.pack,
        index: idx,
        retrieval,
        checkpointTick: now,
        origin: null,
        sceneLabel: '',
        playerScope: [],
        plan: null,
        forced: false,
        stagedNotes: [],
        opportunities: [],
        budgetChars: 100000,
        horizon: 0,
        historyPlan: plan,
        storyRecall: note,
      });

      // Rejected old candidates are folded to [索引摘要]
      expect(pkt.text).toContain('木箱账簿核对 [索引摘要]');
      expect(pkt.text).not.toContain('REJECTED_ONE_FULL_ACCOUNT');
      expect(pkt.text).toContain('南街地点巡查 [索引摘要]');
      expect(pkt.text).not.toContain('REJECTED_TWO_FULL_ACCOUNT');
      // Deferred lane candidate & newest 10 stay un-folded
      expect(pkt.text).toContain('DEFERRED_FULL_ACCOUNT');
      expect(pkt.text).toContain('NEWEST_ACCOUNT_11');
      // Selected & parent remain available (linked into note)
      expect(pkt.text + note).toContain('SELECTED_FULL_ACCOUNT');
      expect(pkt.text + note).toContain('PARENT_FULL_ACCOUNT');
    } finally {
      cp.leaveCheckpoint();
    }
  });
});

// ---------------------------------------------------------------------------
// #8: manualSkipped resurrection, workshop originalReviewVersion, main/side gate parity
// ---------------------------------------------------------------------------
describe('#8 original-order skip, workshop reviewVersion lock, and order/side gate parity', () => {
  const mkRow = (id: string, title: string, summary: string): OriginalEvent => ({
    id,
    title,
    summary,
    source: '旧港 · #1 · 第 1 段',
    timeNote: '日期 · 开场对齐推定　时刻 · AI 推定',
    tick: tick(1, 9),
  });

  it('8a: never resurrects manually skipped beats during tail lookahead or smaller progress window, while keeping out-of-order beats playable', () => {
    const r0 = mkRow('s0', '登塔查灯', '去北岸灯塔检查信号灯。');
    const r1 = mkRow('s1', '秘库取钥', '在秘库寻找铜制密匙。');
    const r2 = mkRow('s2', '渡口启航', '从南岸渡口乘帆船启航。');
    const rows = [r0, r1, r2];

    // Tail lookahead: 3 beats total, s1 manually skipped -> progress.window has length 2 < span(3)
    const orderWithSkip: OriginalOrder = {
      version: 1,
      ids: ['s0', 's1', 's2'],
      startId: 's0',
      manualSkipped: ['s1'],
    };
    const progTail = orderProgress(rows, orderWithSkip, [], 2);
    expect(progTail.window.map((r) => r.id)).toEqual(['s0', 's2']);

    // Talking directly about skipped s1 must NOT resurrect it
    const cueOnlySkipped = orderCue(rows, orderWithSkip, progTail, {
      tick: tick(2, 9),
      player: '我去秘库寻找铜制密匙。',
      recent: '',
      names: [],
      lookahead: 2,
    });
    expect(cueOnlySkipped.step).toBeUndefined();
    expect(cueOnlySkipped.steps).toBeUndefined();
    expect(cueOnlySkipped.note).toBe('');

    // Mentioning both skipped s1 and pending s2 only offers s2 (avoid DEFER_RE words)
    const cueBoth = orderCue(rows, orderWithSkip, progTail, {
      tick: tick(2, 9),
      player: '我路过秘库看看铜制密匙，然后直接到南岸渡口准备启航。',
      recent: '',
      names: [],
      lookahead: 2,
    });
    expect(cueBoth.step?.step_id).toBe(stepKey(r2, orderWithSkip));
    expect(cueBoth.steps?.map((s) => s.step_id)).toEqual([stepKey(r2, orderWithSkip)]);

    // Fallback path when orderProgress ran with lookahead=0 and orderCue runs with lookahead=2
    const progLa0 = orderProgress(rows, orderWithSkip, [], 0);
    const cueFallback = orderCue(rows, orderWithSkip, progLa0, {
      tick: tick(2, 9),
      player: '我去秘库寻找铜制密匙。',
      recent: '',
      names: [],
      lookahead: 2,
    });
    expect(cueFallback.step).toBeUndefined();

    // Synthetic progress.skipped (without order.manualSkipped) is also respected in fallback loop
    const plainOrder: OriginalOrder = { version: 1, ids: ['s0', 's1', 's2'], startId: 's0' };
    const cueSyntheticSkip = orderCue(
      rows,
      plainOrder,
      { done: new Set(), skipped: new Set(['s1']), at: 0, start: 0, next: r0 },
      { tick: tick(2, 9), player: '我去秘库寻找铜制密匙。', recent: '', names: [], lookahead: 2 },
    );
    expect(cueSyntheticSkip.step).toBeUndefined();

    // Out-of-order completion on a 3-beat tail (s2 done, s0 & s1 NOT manually skipped): s0 & s1 remain playable
    const k2 = stepKey(r2, plainOrder);
    const progOutOfOrder = orderProgress(rows, plainOrder, [{
      interp: {
        role: 'gm',
        flashback: false,
        records: [{
          evidenceKind: 'direct',
          orderStepIds: [k2],
          occurrences: [{ origin: 'gm' as const }],
        } as any],
      },
    }], 2);
    expect([...progOutOfOrder.done]).toEqual(['s2']);
    expect([...progOutOfOrder.skipped]).toEqual(['s0', 's1']);
    const cueBackfill = orderCue(rows, plainOrder, progOutOfOrder, {
      tick: tick(2, 9),
      player: '我去秘库寻找铜制密匙。',
      recent: '',
      names: [],
      lookahead: 2,
    });
    expect(cueBackfill.step?.step_id).toBe(stepKey(r1, plainOrder));
  });

  it('8b: locks originalReviewVersion in workshop order edits so manual progress/skip never invalidates paid alignment cache', async () => {
    const { engine, host } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;
    const rows = [
      mkRow('s0', '序幕', '前情'),
      mkRow('s1', '第一幕', '启程'),
      mkRow('s2', '第二幕', '抵达'),
      mkRow('s3', '第三幕', '会合'),
      { ...mkRow('side1', '支线一', '可选支线'), story: { kind: 'side' as const, reason: '支线' } },
    ];
    const order: OriginalOrder = { version: 1, ids: ['s0', 's1', 's2', 's3'], startId: 's1' };
    await engine.setOriginalLine(rows, c, undefined, order);
    c.originalVersion = 5;
    delete c.originalReviewVersion;
    const reviewRow: CheckedVerdict = {
      playId: 'play:1',
      playStamp: 'stamp-v5',
      originalId: 'ref:s0',
      originalStamp: 'ostub',
      kind: 'match',
      reason: '一致',
      playQuote: 'a',
      originalQuote: 'b',
      reviewed: 'r1',
    };
    c.alignmentReview = { rows: [reviewRow], pending: [] };

    const runOrderOps = (ops: unknown[]) => {
      const draft = library(engine, host.readTranscript(), []);
      applyDraft(
        draft,
        [{ id: 'order', field: '顺位操作', before: '', after: JSON.stringify(ops) }],
        (_e, t) => textHash(t),
      );
      return draft.data;
    };

    // 1. complete / skip / unmark lock originalReviewVersion to pre-edit originalVersion (5)
    const afterComplete = runOrderOps([{ op: 'complete', id: 's1' }]);
    expect(afterComplete.originalVersion).toBe(6);
    expect(afterComplete.originalReviewVersion).toBe(5);

    const afterSkip = runOrderOps([{ op: 'skip', id: 's2' }]);
    expect(afterSkip.originalVersion).toBe(6);
    expect(afterSkip.originalReviewVersion).toBe(5);

    // 2. Existing pinned originalReviewVersion (3) stays 3 on progress / future move_side / post-start move_main
    c.originalReviewVersion = 3;
    expect(runOrderOps([{ op: 'complete', id: 's1' }]).originalReviewVersion).toBe(3);
    expect(runOrderOps([{ op: 'unmark', id: 's1' }]).originalReviewVersion).toBe(3);
    expect(runOrderOps([{ op: 'move_side', id: 's3' }]).originalReviewVersion).toBe(3);
    // When s1 is already complete, nextId is s2 (after startId s1), so move_main inserts after prefix -> compatible
    c.originalOrder!.manualDone = ['s1'];
    expect(runOrderOps([{ op: 'move_main', id: 'side1' }]).originalReviewVersion).toBe(3);
    delete c.originalOrder!.manualDone;

    // 3. Incompatible edits (set_start or moving a before-start scene) clear originalReviewVersion
    expect(runOrderOps([{ op: 'set_start', id: 's2' }]).originalReviewVersion).toBeUndefined();
    expect(runOrderOps([{ op: 'move_side', id: 's0' }]).originalReviewVersion).toBeUndefined();

    // 4. Without any alignmentReview or originalReviewVersion, no spurious field is written
    delete c.originalReviewVersion;
    delete c.alignmentReview;
    const noReview = runOrderOps([{ op: 'complete', id: 's1' }]);
    expect(noReview.originalVersion).toBe(6);
    expect(noReview.originalReviewVersion).toBeUndefined();
  });

  it('8c: aligns EVAL_ORDER_NOTE and runGate order: criteria with side: to allow diverged completions and valid verbatim quotes', async () => {
    expect(EVAL_ORDER_NOTE).toMatch(/diverged or player-driven completion/i);
    expect(EVAL_ORDER_NOTE).toMatch(/contiguous verbatim evidence quote from the candidate text/i);
    expect(EVAL_ORDER_NOTE).not.toContain('SAME contiguous verbatim evidence quote as that occurrence');

    // Unit gate check: diverged + valid contiguous quote different from source.quote succeeds for order:
    const pack = load(demoRaw());
    const index = new WorldIndex(pack, reduce(pack, []));
    const stepId = 'order:11223344556677889900aabb';
    const text = '你绕开正门守卫，从侧窗翻入旧钟楼，亲手拉动了铜门绞盘。';
    const baseInput = (): GateInput => ({
      pack,
      index,
      clockTick: tick(1, 9),
      text,
      userText: '我绕路进钟楼拉动绞盘。',
      userSource: null,
      plan: null,
      orderStepIds: [stepId],
      mode: 'draft',
      forced: false,
      stagedHard: new Map(),
      claims: [],
      voice: DEFAULT_PLAYER_VOICE,
      retrieval: retrieve(index, { refs: [], claims: [], sceneEntityIds: [], causalSeedEntityIds: [], freeText: [], checkpointTick: tick(1, 9) }),
      evaluation: {
        ...defaultTask('evaluate', {}),
        decision: 'retain',
        scene_end: at(1, 9, 10),
        occurrences: [occ('o1', '侧窗开启铜门', '从侧窗翻入旧钟楼', { disposition: 'diverged', origin: 'player' })],
        step_enactments: [{ step_id: stepId, occurrence_ref: 'o1', quote: '亲手拉动了铜门绞盘' }],
      },
    });
    const ok = runGate(baseInput());
    expect(ok.records.flatMap((r) => r.orderStepIds || [])).toEqual([stepId]);

    // Still rejects ongoing or non-verbatim quote
    const ongoing = baseInput();
    ongoing.evaluation.occurrences[0].disposition = 'ongoing';
    expect(runGate(ongoing).records.flatMap((r) => r.orderStepIds || [])).toEqual([]);

    const forgedQuote = baseInput();
    forgedQuote.evaluation.step_enactments![0].quote = '完全不在正文里的句子';
    expect(runGate(forgedQuote).records.flatMap((r) => r.orderStepIds || [])).toEqual([]);

    // Full engine turn: diverged completion advances originalProgress without stalling
    const x = makeEngine();
    await x.engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const s1 = mkRow('bell', '铜门开启', '在旧钟楼正门开启铜门。');
    const s2 = mkRow('letter', '密函交付', '信使交付密函。');
    await x.engine.setOriginalLine([s1, s2], x.engine.campaign()!, undefined, { version: 1, ids: ['bell', 'letter'], startId: 'bell' });
    x.model.on('evaluate', (i: any) => i.candidate === text, (i: any) => {
      const stp = (i.plan_steps as { step_id: string }[]).find((s) => s.step_id.startsWith('order:'));
      return {
        occurrences: [occ('o1', '绕路开启铜门', '从侧窗翻入旧钟楼', { disposition: 'diverged', origin: 'player' })],
        step_enactments: stp ? [{ step_id: stp.step_id, occurrence_ref: 'o1', quote: '亲手拉动了铜门绞盘' }] : [],
      };
    });
    x.host.addUser('我去旧钟楼，绕路从侧窗翻进去开铜门。');
    x.model.draft(text);
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.engine.originalProgress()?.done.has('bell')).toBe(true);
    expect(x.engine.originalProgress()?.next?.id).toBe('letter');
  });
});

// ---------------------------------------------------------------------------
// #9: hardStuck repairCtx, setLocalLoreDisables rollback, worldLoreSection mute skip, KV cache prefix
// ---------------------------------------------------------------------------
describe('#9 core logic, rollback, old-host fallback, and KV cache prefix ordering', () => {
  it('9a: recomputes repairCtx from rebuilt hardStuck packet (with new plan & forced mode) before generateDraft and trace', async () => {
    const x = makeEngine({ maxRepairs: 1 });
    await x.engine.bind(demoText(), { startTick: tick(1, 9, 30), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });

    const customAction = 'SPECIAL_FORCED_ROUTE_ACTION_9A';
    x.model.on('plan', (i: any) => String(i.recent_situation || '').includes('Why the drafts were rejected'), {
      mode: 'FORCED_CONVERGENCE',
      steps: [{
        step_id: 'forced_step_1',
        actors: ['council'],
        targets: ['harbor'],
        earliest: D(1, 9, 30),
        latest: D(2, 10, 0),
        prerequisites: [],
        action: customAction,
        intended_effects: [],
        visibility: 'public',
        knowers: [],
        depends_on: [],
        means: 'extraordinary',
        serves_anchor: 'conflict-begins',
      }],
      assumptions: [],
      rationale: 'forced route test',
      risks: [],
      inadequacy_note: '',
    });

    x.host.addUser('I wait at the harbor.');
    x.model.draft('War is declared by decree. [H1]', 'War is declared by decree. [H2]', 'War is declared by decree. [H3]');
    x.model.on('evaluate', null, {
      transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'War is declared by decree', occurrence_ref: null }],
    });
    expect(await x.engine.runOperation('normal')).toBe(false);

    const drafts = x.model.tasks('draft');
    // initial + 1 normal repair + 1 hardStuck final repair = 3 drafts
    expect(drafts).toHaveLength(3);
    expect(String(drafts[1].input.engineContext)).not.toContain(customAction);
    const finalDraftCtx = String(drafts[2].input.engineContext);
    expect(finalDraftCtx).toContain(customAction);
    expect(finalDraftCtx).toContain('MODE: FORCED CONVERGENCE');

    const traceEntry = x.engine.lastTrace!.prompts.find((p) => p.kind === 'repair_hard_last_resort');
    expect(traceEntry?.text).toContain(customAction);
    expect(traceEntry?.text).toContain('MODE: FORCED CONVERGENCE');
  });

  it('9b: rolls back worldSettings and configRevisions completely when host.save() fails in setLocalLoreDisables', async () => {
    const { engine, host } = makeEngine();
    await engine.bind(demoText(), { startTick: tick(1, 9, 30), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;

    // Case 1: initially undefined worldSettings
    const revBefore1 = c.configRevisions.slice();
    host.failNextSaves = 1;
    await expect(engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '第一幕', content: '正文一', disable: true },
    ])).rejects.toThrow('simulated save failure');
    expect(c.worldSettings).toBeUndefined();
    expect(c.configRevisions).toEqual(revBefore1);
    expect(engine.loreScan()).toBeNull();

    // Case 2: pre-existing worldSettings with 1 muted item; failed update must restore exact prior snapshot
    await engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '第一幕', content: '正文一', disable: true },
    ]);
    const wsSnapshot = structuredClone(c.worldSettings);
    const revBefore2 = c.configRevisions.slice();
    host.failNextSaves = 1;
    await expect(engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '第一幕', content: '正文一', disable: false },
      { book: '主线书', uid: 2, title: '第二幕', content: '正文二', disable: true },
    ])).rejects.toThrow('simulated save failure');
    expect(c.worldSettings).toEqual(wsSnapshot);
    expect(c.configRevisions).toEqual(revBefore2);
    expect(engine.loreScan()?.overrides.size).toBe(1);
  });

  it('9c: skips LOCAL_LORE_MUTE_REASON bulk-muted entries in worldLoreSection() on old hosts without lore hook while keeping real overrides', async () => {
    const { engine, host, model } = makeEngine();
    host.lore = { entries: async () => [], appliesOverrides: true };
    await engine.bind(demoText(), { startTick: tick(1, 9, 30), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });

    // Persist 3 bulk-mute entries on a modern host, then load the save on an old host (appliesOverrides: false)
    await engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '批量屏蔽幕一', content: '剧情1', disable: true },
      { book: '主线书', uid: 2, title: '批量屏蔽幕二', content: '剧情2', disable: true },
      { book: '主线书', uid: 3, title: '批量屏蔽幕三', content: '剧情3', disable: true },
    ]);
    host.lore = { entries: async () => [], appliesOverrides: false };
    host.addUser('I look around the harbor.');
    model.draft('Calm harbor waves. [L1]');
    expect(await engine.runOperation('normal')).toBe(true);
    const ctx1 = String(model.tasks('draft').at(-1)!.input.engineContext);
    expect(ctx1).not.toContain('LOREBOOK IN THIS GAME');
    expect(ctx1).not.toContain('批量屏蔽幕一');

    // Add a real world-change lore override alongside the bulk mutes -> only the real override appears
    engine.campaign()!.worldSettings!.overrides.push({
      id: 'wo_real_1',
      kind: 'lore',
      book: '世界书',
      uid: 99,
      title: '真实本局改写设定',
      action: 'replace',
      content: '本局中港口共有八位长老。',
      original: '港口共有七位长老。',
      originalHash: textHash('港口共有七位长老。'),
      reason: '本局设定改写',
      edited: false,
    });
    host.addUser('I walk down the pier.');
    model.draft('Seagulls fly overhead. [L2]');
    expect(await engine.runOperation('normal')).toBe(true);
    const ctx2 = String(model.tasks('draft').at(-1)!.input.engineContext);
    expect(ctx2).toContain('LOREBOOK IN THIS GAME');
    expect(ctx2).toContain('真实本局改写设定: 本局中港口共有八位长老。');
    expect(ctx2).not.toContain('批量屏蔽幕一');
    expect(ctx2).not.toContain('批量屏蔽幕二');
    expect(ctx2).not.toContain('批量屏蔽幕三');
  });

  it('9d: places quasi-static sections ahead of dynamic sections in buildPacket() with identical prefix across turns, and keeps evalPrompt prefix stable', async () => {
    const pack = load(JSON.parse(framesText()));
    // Add nature & mind & relation to entities so all quasi-static sections are emitted
    const rawPack = JSON.parse(framesText());
    const entIds = rawPack.entities.filter((e: any) => e.kind === 'person').map((e: any) => e.id);
    const p1 = entIds[0] || rawPack.entities[0].id;
    const p2 = entIds[1] || rawPack.entities[1]?.id || p1;
    rawPack.entities.find((e: any) => e.id === p1).kind = 'person';
    rawPack.entities.find((e: any) => e.id === p1).aspects = {
      nature: [{ from_event: null, habits: 'checks pocket watch', uses: '', others: '', limits: '' }],
      mind: { deliberation: 'habitual', sharpness: 'sharp', approach: 'plans ahead' },
    };
    if (p2 !== p1) {
      rawPack.entities.find((e: any) => e.id === p2).kind = 'person';
      rawPack.relations = [{
        people: [p1, p2],
        stages: [{ from_event: null, bond: 'old colleagues', views: [] }],
        source_refs: [rawPack.sources[0].id],
      }];
    }
    const richPack = load(rawPack);
    expect(pack.frames.frames.size).toBeGreaterThan(0);

    const state1 = reduce(richPack, []);
    state1.clock = { lo: tick(1, 13, 50), hi: tick(1, 13, 50), precision: 'minute' };
    const idx1 = new WorldIndex(richPack, state1);
    const ret1 = retrieve(idx1, {
      refs: [],
      claims: [],
      sceneEntityIds: [p1, p2],
      causalSeedEntityIds: [],
      freeText: [],
      checkpointTick: state1.clock.lo,
    });
    const common: Omit<PacketInput, 'index' | 'retrieval' | 'checkpointTick'> = {
      pack: richPack,
      origin: null,
      sceneLabel: 'Headquarters',
      playerScope: ['I check the console.'],
      plan: null,
      forced: false,
      stagedNotes: [],
      opportunities: [],
      budgetChars: 100000,
      horizon: 1440,
      worldLore: 'LOREBOOK IN THIS GAME:\n- Rule A: stable lore text',
      presence: 'PLAYER IN THIS WORLD:\n- Ash [player]: stable persona',
      recognition: 'RECOGNITION IN THIS SCENE:\n- Staff recognize Ash.',
      decisions: "PLAYER'S DECISIONS (binding):\n- declined: side detour",
      present: [p1, p2],
    };

    const pkt1 = buildPacket({ ...common, index: idx1, retrieval: ret1, checkpointTick: state1.clock.lo }).text;

    // Quasi-static sections all come BEFORE CLOCK & SCENE
    const clockPos = pkt1.indexOf('CLOCK & SCENE:');
    expect(clockPos).toBeGreaterThan(0);
    for (const staticHeader of [
      'LOREBOOK IN THIS GAME',
      'PLAYER IN THIS WORLD',
      'HOW THEY ARE',
      'HOW THEY THINK',
      'RECOGNITION IN THIS SCENE',
      "PLAYER'S DECISIONS",
    ]) {
      const pos = pkt1.indexOf(staticHeader);
      expect(pos, `expected ${staticHeader} to exist`).toBeGreaterThan(0);
      expect(pos, `expected ${staticHeader} before CLOCK & SCENE`).toBeLessThan(clockPos);
    }
    if (p2 !== p1) {
      const relPos = pkt1.indexOf('RELATIONSHIPS');
      expect(relPos).toBeGreaterThan(0);
      expect(relPos).toBeLessThan(clockPos);
    }

    // Dynamic ordering contracts preserved: CLOCK & SCENE < TIME FRAMES < ACTUAL HISTORY < ENTITY / SCENE STATE
    const framesPos = pkt1.indexOf('TIME FRAMES:');
    const histPos = pkt1.indexOf('ACTUAL HISTORY (retrieved');
    const statePos = pkt1.indexOf('ENTITY / SCENE STATE');
    expect(framesPos).toBeGreaterThan(clockPos);
    expect(framesPos).toBeLessThan(histPos);
    expect(histPos).toBeLessThan(statePos);
    // ENTITY / SCENE STATE immediately follows ACTUAL HISTORY
    const betweenHistAndState = pkt1.slice(histPos, statePos);
    expect(betweenHistAndState.split('\n\n').filter(Boolean)).toHaveLength(1);

    // Next turn: advance clock + add a new history occurrence -> entire prefix before CLOCK & SCENE stays byte-identical!
    const state2 = reduce(richPack, [{
      sequence: 1,
      recordId: 'r_turn2',
      commitId: 'cmt_turn2',
      branchId: 'b1',
      kind: 'world_event',
      storyTime: { lo: tick(1, 14, 5), hi: tick(1, 14, 5), precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: ['occ_turn2'],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'New turn beat',
      evidenceKind: 'direct',
      occurrences: [{
        occurrenceId: 'occ_turn2',
        title: 'Alarm rings',
        account: 'A soft chime signals the next check.',
        actors: [p1],
        affected: [],
        locations: [],
        time: { lo: tick(1, 14, 5), hi: tick(1, 14, 5), precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      }],
    }]);
    state2.clock = { lo: tick(1, 14, 5), hi: tick(1, 14, 5), precision: 'minute' };
    const idx2 = new WorldIndex(richPack, state2);
    const ret2 = retrieve(idx2, {
      refs: [],
      claims: [],
      sceneEntityIds: [p1, p2],
      causalSeedEntityIds: [],
      freeText: [],
      checkpointTick: state2.clock.lo,
    });
    ret2.occurrences.set('occ_turn2', new Set(['scene']));
    const pkt2 = buildPacket({ ...common, index: idx2, retrieval: ret2, checkpointTick: state2.clock.lo }).text;
    const prefix1 = pkt1.slice(0, pkt1.indexOf('CLOCK & SCENE:'));
    const prefix2 = pkt2.slice(0, pkt2.indexOf('CLOCK & SCENE:'));
    expect(prefix2).toBe(prefix1);

    // Reviewer system prompt (evalPrompt) keeps invariant prefix stable when per-turn notes toggle
    const x = makeEngine();
    await x.engine.bind(framesText(), { startTick: tick(1, 13, 50), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const row1: OriginalEvent = {
      id: 'm1',
      tick: tick(1, 13, 50),
      title: '钟楼汇合',
      summary: '在旧钟楼与联络员汇合。',
      source: '书 · #1',
      timeNote: '顺位',
    };
    await x.engine.setOriginalLine([row1], x.engine.campaign()!, undefined, { version: 1, ids: ['m1'], startId: 'm1' });

    // Turn 1: unrelated (no EVAL_ORDER_NOTE)
    x.host.addUser('我先在走廊喝口水。');
    x.model.draft('走廊安静无声。[E1]');
    expect(await x.engine.runOperation('normal')).toBe(true);
    const sysNoOrder = x.model.tasks('evaluate').at(-1)!.messages![0].content;

    // Turn 2: triggers order step (EVAL_ORDER_NOTE appended at tail)
    x.host.addUser('我去旧钟楼找联络员。');
    x.model.draft('旧钟楼大门虚掩。[E2]');
    expect(await x.engine.runOperation('normal')).toBe(true);
    const sysWithOrder = x.model.tasks('evaluate').at(-1)!.messages![0].content;

    expect(sysNoOrder).toContain(EVAL_CHANCE_NOTE);
    expect(sysNoOrder).toContain(EVAL_FRAMES_NOTE);
    expect(sysNoOrder).not.toContain(EVAL_ORDER_NOTE);
    expect(sysNoOrder.indexOf(EVAL_CHANCE_NOTE)).toBeLessThan(sysNoOrder.indexOf(EVAL_FRAMES_NOTE));
    expect(sysWithOrder).toContain(EVAL_ORDER_NOTE);
    expect(sysWithOrder.startsWith(sysNoOrder + '\n')).toBe(true);
    // Reference check for exported note constants used in evalPrompt ordering
    expect([EVAL_GROUPS_NOTE, EVAL_SIDE_NOTE, EVAL_LEAP_NOTE].every((n) => n.length > 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Round 2 fixes: 1b-core (HttpError + workshop SQL downgrade), 4a, 4b, 4c-core
// ---------------------------------------------------------------------------
describe('Round 2 fixes: 1b-core, 4a, 4b, 4c-core', () => {
  const mkRow = (id: string, title: string, summary: string): OriginalEvent => ({
    id,
    title,
    summary,
    source: '旧港 · #1 · 第 1 段',
    timeNote: '日期 · 开场对齐推定　时刻 · AI 推定',
    tick: tick(1, 9),
  });

  it('1b-core: post() attaches structured HttpError fields and saveSqlAtlasPack supports 409 atlas_downgrade confirmation with force:true retry', async () => {
    const { post } = await import('../../src/hosts/sillytavern/checkpoint');
    const { formatAtlasCounts, isAtlasDowngradeError, saveSqlAtlasPack } = await import('../../src/hosts/sillytavern/workshop');
    vi.stubGlobal('SillyTavern', { getContext: () => ({ getRequestHeaders: () => ({}) }) });
    const ac = new AbortController();

    // 1. 409 atlas_downgrade JSON error attaches status/code/serverMessage/current/incoming/data
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      error: 'atlas_downgrade',
      message: '检测到待保存资料包少于当前库版本',
      current: { entities: 12, events: 8, relations: 3, hints: 4, total: 27 },
      incoming: { entities: 2, events: 1, relations: 0, hints: 0, total: 3 },
    }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    let caught: HttpError | undefined;
    try {
      await post('plugins/canon-memory/atlas', ac.signal, { action: 'save', card: 'a'.repeat(64), text: '{}' });
    } catch (e) {
      caught = e as HttpError;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught!.status).toBe(409);
    expect(caught!.code).toBe('atlas_downgrade');
    expect(caught!.serverMessage).toBe('检测到待保存资料包少于当前库版本');
    expect(caught!.current).toEqual({ entities: 12, events: 8, relations: 3, hints: 4, total: 27 });
    expect(caught!.incoming).toEqual({ entities: 2, events: 1, relations: 0, hints: 0, total: 3 });
    expect(caught!.data?.error).toBe('atlas_downgrade');
    expect(caught!.message).toContain('HTTP 409');
    expect(caught!.message).toContain('检测到待保存资料包少于当前库版本');
    expect(isAtlasDowngradeError(caught)).toBe(true);
    expect(formatAtlasCounts(caught!.current)).toContain('实体 12 条');
    expect(formatAtlasCounts(caught!.current)).toContain('设定 4 条');
    expect(formatAtlasCounts(caught!.current)).toContain('总计 27 条');

    // 2. Empty 409 & HTML 502 responses still throw cleanly with HTTP <status>
    vi.stubGlobal('fetch', async () => new Response(null, { status: 409 }));
    await expect(post('plugins/canon-memory/search', ac.signal, {})).rejects.toMatchObject({
      message: 'HTTP 409',
      status: 409,
    });
    vi.stubGlobal('fetch', async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(post('plugins/canon-memory/search', ac.signal, {})).rejects.toMatchObject({
      message: 'HTTP 502',
      status: 502,
    });

    // 3. End-to-end saveSqlAtlasPack: first call catches 409 atlas_downgrade -> second call with force:true succeeds
    const card = 'b'.repeat(64);
    const packBody = '{"pack_id":"slim"}';
    const digest = sha256(JSON.stringify(packBody));
    const payloads: any[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      payloads.push(body);
      if (!body.force) {
        return new Response(JSON.stringify({
          error: 'atlas_downgrade',
          message: '降级拦截提示',
          current: { entities: 20, events: 15, settings: 5, total: 40 },
          incoming: { entities: 4, events: 2, settings: 1, total: 7 },
        }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      }
      return Response.json({ digest });
    });

    const first = await saveSqlAtlasPack(ac.signal, card, packBody, false);
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.downgrade.card).toBe(card);
      expect(first.downgrade.current?.total).toBe(40);
      expect(first.downgrade.incoming?.total).toBe(7);
      expect(formatAtlasCounts(first.downgrade.incoming)).toBe('实体 4 条、事件 2 条、设定 1 条（总计 7 条）');
    }
    const forced = await saveSqlAtlasPack(ac.signal, card, packBody, true);
    expect(forced).toEqual({ ok: true });
    expect(payloads).toEqual([
      { action: 'save', card, text: packBody },
      { action: 'save', card, text: packBody, force: true },
    ]);
  });

  it('4a: interpretationFromGate matches orderStepIds evidence occurrence without requiring o.quote === s.quote', async () => {
    const x = makeEngine();
    await x.engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const s1 = mkRow('bell', '开启铜门', '在旧钟楼开启铜门。');
    const s2 = mkRow('letter', '密函交付', '信使交付密函。');
    await x.engine.setOriginalLine([s1, s2], x.engine.campaign()!, undefined, { version: 1, ids: ['bell', 'letter'], startId: 'bell' });

    const reply = '先试正门时门锁纹丝不动，随后你翻窗入内推开锈蚀铁栓，铜门向内敞开。';
    x.model.on('evaluate', (i: any) => i.candidate === reply, (i: any) => {
      const stp = (i.plan_steps as { step_id: string }[]).find((s) => s.step_id.startsWith('order:'));
      return {
        // Two occurrences share the exact same title; only o2 is enacted, with s.quote !== o2.quote
        occurrences: [
          occ('o1', '铜门交锋', '门锁纹丝不动', { origin: 'gm' }),
          occ('o2', '铜门交锋', '推开锈蚀铁栓', { disposition: 'diverged', origin: 'player' }),
        ],
        step_enactments: stp ? [{ step_id: stp.step_id, occurrence_ref: 'o2', quote: '铜门向内敞开' }] : [],
      };
    });
    x.host.addUser('我去旧钟楼开启铜门。');
    x.model.draft(reply);
    expect(await x.engine.runOperation('normal')).toBe(true);

    const gmInterp = x.engine.current!.replay.applied.filter((a) => a.interp.role === 'gm').at(-1)!.interp;
    const enactedRec = gmInterp.records.find((r) => r.orderStepIds?.length);
    expect(enactedRec).toBeDefined();
    // Must pick o2's exact evidence quote instead of falling back to o1 due to o.quote !== s.quote
    expect(enactedRec!.sourceRefs[0]?.spans?.[0]?.quote).toBe('推开锈蚀铁栓');
  });

  it('4b: workshop move_main inserts after startId, preserves multi-op order dynamically, and checks alignmentReview ref: rows/pending', async () => {
    const { engine, host } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;
    const rows = [
      mkRow('s0', '序幕', '前情'),
      mkRow('s1', '第一幕', '起点幕'),
      mkRow('s2', '第二幕', '后续幕'),
      mkRow('s3', '第三幕', '终幕'),
      { ...mkRow('side1', '支线一', '可选一'), story: { kind: 'side' as const, reason: '支线' } },
      { ...mkRow('side2', '支线二', '可选二'), story: { kind: 'side' as const, reason: '支线' } },
    ];
    const order: OriginalOrder = { version: 1, ids: ['s0', 's1', 's2', 's3'], startId: 's1' };
    await engine.setOriginalLine(rows, c, undefined, order);
    c.originalVersion = 5;
    c.originalReviewVersion = 3;
    const reviewRow: CheckedVerdict = {
      playId: 'play:1',
      playStamp: 'stamp-1',
      originalId: 'ref:s0',
      originalStamp: 'ostub',
      kind: 'match',
      reason: '一致',
      playQuote: 'a',
      originalQuote: 'b',
      reviewed: 'r1',
    };
    c.alignmentReview = { rows: [reviewRow], pending: [] };

    const runOps = (ops: unknown[]) => {
      const draft = library(engine, host.readTranscript(), []);
      applyDraft(
        draft,
        [{ id: 'order', field: '顺位操作', before: '', after: JSON.stringify(ops) }],
        (_e, t) => textHash(t),
      );
      return draft.data;
    };

    // 1. nextId === startId ('s1'): single move_main inserts AFTER startId and keeps originalReviewVersion
    const single = runOps([{ op: 'move_main', id: 'side1' }]);
    expect(single.originalOrder!.ids).toEqual(['s0', 's1', 'side1', 's2', 's3']);
    expect(single.originalOrder!.startId).toBe('s1');
    expect(single.originalReviewVersion).toBe(3);

    // 2. Multi-item move_main in one batch preserves batch order [side1, side2] right after startId
    const multi = runOps([{ op: 'move_main', id: 'side1' }, { op: 'move_main', id: 'side2' }]);
    expect(multi.originalOrder!.ids).toEqual(['s0', 's1', 'side1', 'side2', 's2', 's3']);
    expect(multi.originalReviewVersion).toBe(3);

    // 3. Mixed batch with set_start updates anchor dynamically so move_main never lands before new startId
    const shifted = runOps([{ op: 'set_start', id: 's2' }, { op: 'move_main', id: 'side1' }]);
    expect(shifted.originalOrder!.ids).toEqual(['s0', 's1', 's2', 'side1', 's3']);
    expect(shifted.originalReviewVersion).toBeUndefined();

    // 4. Moving a ref:-referenced row in alignmentReview.rows or pending invalidates originalReviewVersion
    c.alignmentReview = {
      rows: [{ ...reviewRow, originalId: 'ref:s3' }],
      pending: [],
    };
    expect(runOps([{ op: 'move_side', id: 's3' }]).originalReviewVersion).toBeUndefined();

    c.alignmentReview = {
      rows: [],
      pending: [{ playId: 'play:2', playStamp: 'p2', first: { ...reviewRow, originalId: 'ref:s3' } }],
    };
    expect(runOps([{ op: 'move_side', id: 's3' }]).originalReviewVersion).toBeUndefined();

    c.alignmentReview = {
      rows: [{ ...reviewRow, originalId: 'ref:side1' }],
      pending: [],
    };
    expect(runOps([{ op: 'move_main', id: 'side1' }]).originalReviewVersion).toBeUndefined();

    // Dangling ref: in alignmentReview also invalidates (aligned with engine.ts:4028)
    c.alignmentReview = {
      rows: [{ ...reviewRow, originalId: 'ref:missing_id' }],
      pending: [],
    };
    expect(runOps([{ op: 'complete', id: 's1' }]).originalReviewVersion).toBeUndefined();
  });

  it('4c-core: hard-blocks local silent lore disables on old hosts (loreAppliesOverrides===false / appliesOverrides===false) in both engine and workshop-data', async () => {
    const { engine, host } = makeEngine();
    await engine.bind(demoText(), { startTick: tick(1, 9, 30), mode: 'new' });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;

    // Mock host with undefined loreAppliesOverrides / lore stays allowed (strict === false check)
    const ok = await engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '第一幕', content: '正文一', disable: true },
    ]);
    expect(ok).toEqual({ added: 1, removed: 0, total: 1 });
    await engine.setLocalLoreDisables([
      { book: '主线书', uid: 1, title: '第一幕', content: '正文一', disable: false },
    ]);
    expect(c.worldSettings).toBeUndefined();

    // Old host via host.loreAppliesOverrides === false
    (host as any).loreAppliesOverrides = false;
    await expect(engine.setLocalLoreDisables([
      { book: '主线书', uid: 2, title: '第二幕', content: '正文二', disable: true },
    ])).rejects.toThrow(/当前酒馆版本过旧，不支持本局静默屏蔽/);
    expect(c.worldSettings).toBeUndefined();

    // Workshop-data worldbook sheet also hard-blocks presets & JSON disables on old host
    const lore = [
      { book: '主书', uid: 9, title: '思路与位置', keys: [], secondary: [], secondaryLogic: null, constant: true, disabled: false, caseSensitive: null, wholeWords: null, content: '输出 <silu>思路</silu>' },
    ];
    const draft1 = library(engine, host.readTranscript(), lore);
    expect(draft1.sheets.get('worldbook')!.values['操作说明']).toContain('当前酒馆版本过旧');
    expect(() => applyDraft(
      draft1,
      [{ id: 'worldbook', field: '本局静默屏蔽', before: '', after: 'story_and_conflict' }],
      (_e, t) => textHash(t),
    )).toThrow(/当前酒馆版本过旧，不支持本局静默屏蔽/);

    const draft2 = library(engine, host.readTranscript(), lore);
    expect(() => applyDraft(
      draft2,
      [{ id: 'worldbook', field: '本局静默屏蔽', before: '', after: JSON.stringify([{ book: '主书', uid: 9, disable: true }]) }],
      (_e, t) => textHash(t),
    )).toThrow(/当前酒馆版本过旧，不支持本局静默屏蔽/);

    // Old host via host.lore.appliesOverrides === false also hard-blocks engine & workshop
    delete (host as any).loreAppliesOverrides;
    host.lore = { entries: async () => lore, appliesOverrides: false };
    await expect(engine.setLocalLoreDisables([
      { book: '主书', uid: 9, title: '思路与位置', content: '输出 <silu>思路</silu>', disable: true },
    ])).rejects.toThrow(/当前酒馆版本过旧，不支持本局静默屏蔽/);
    const draft3 = library(engine, host.readTranscript(), lore);
    expect(() => applyDraft(
      draft3,
      [{ id: 'worldbook', field: '本局静默屏蔽', before: '', after: 'tracker_conflict' }],
      (_e, t) => textHash(t),
    )).toThrow(/当前酒馆版本过旧，不支持本局静默屏蔽/);
  });
});
