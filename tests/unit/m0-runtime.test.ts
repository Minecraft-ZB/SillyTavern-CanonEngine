import { describe, expect, it } from 'vitest';
import { endpoints, type CheckedVerdict } from '../../src/core/runtime/alignment-marks';
import { buildPacket, type PacketInput } from '../../src/core/runtime/context';
import { redactDiagnostic } from '../../src/core/runtime/diagnostics';
import { stepKey } from '../../src/core/runtime/original-order';
import { checkTimeEvidence, CLOCK_READING_SLACK, writtenMinutes } from '../../src/core/runtime/scenetime';
import type { OriginalEvent, OriginalOrder } from '../../src/core/runtime/types';
import { buildOverview } from '../../src/core/ui/overview-model';
import { timelineData } from '../../src/core/ui/timeline';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { at, makeEngine, occ, tick } from './fake';
import { demoRaw } from './helpers';

const row = (id: string, title = id, summary = id + '的摘要', source = '书 · #1 · 第 1 段'): OriginalEvent => ({
  id, title, summary, source, tick: 20, timeNote: '日期 · AI 推定',
});

describe('M0 runtime safeguards', () => {
  it('preserves orderStepIds, timeBound and time_evidence warnings across the second runGate after offscreen adjudication', async () => {
    const x = makeEngine();
    await x.engine.bind(JSON.stringify(demoRaw()), { startTick: tick(1, 9, 55), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    x.model.vouchTime = false;
    const bell: OriginalEvent = {
      id: 'bell', tick: tick(0, 8), title: '铜门开启', summary: '旧钟楼的铜门开启，暗道显露。',
      source: '书 · #1 · 第 1 段', timeNote: '日期 · AI 推定',
    };
    const next: OriginalEvent = {
      id: 'letter', tick: tick(0, 9), title: '密函交付', summary: '信使交付密函。',
      source: '书 · #1 · 第 2 段', timeNote: '日期 · AI 推定',
    };
    const order: OriginalOrder = { version: 1, ids: [bell.id, next.id], startId: bell.id };
    await x.engine.setOriginalLine([bell, next], x.engine.campaign()!, undefined, order);

    const quote = '十点零五分，铜门向内敞开了。';
    let evalCount = 0;
    x.model.on('evaluate', (i: any) => i.candidate === quote, (i: any) => {
      evalCount++;
      const step = (i.plan_steps as { step_id: string }[]).find((s) => s.step_id.startsWith('order:'));
      return {
        scene_end: at(1, 10, 5),
        time_evidence: [
          { kind: 'now', quote: '十点零五分', at: { lo: { day: 1, minute: 605 }, hi: { day: 1, minute: 605 } }, minutes: null },
          { kind: 'now', quote: '不存在的钟声', at: { lo: { day: 1, minute: 660 }, hi: { day: 1, minute: 660 } }, minutes: null },
        ],
        occurrences: [occ('o1', '门扉敞开', quote)],
        step_enactments: step ? [{ step_id: step.step_id, occurrence_ref: 'o1', quote }] : [],
      };
    });

    x.host.addUser('我走到旧钟楼前推开铜门。');
    x.model.draft(quote);
    expect(await x.engine.runOperation('normal')).toBe(true);
    // Confirm offscreen adjudication ran (medic-ambush settles at Day 1 10:00) and triggered the second review.
    expect(evalCount).toBeGreaterThanOrEqual(2);
    expect(x.engine.current!.replay.state.dispositions.has('medic-ambush')).toBe(true);
    // orderStepIds survived the second runGate.
    expect(x.engine.originalProgress()?.done.has(bell.id)).toBe(true);
    const gmInterp = x.engine.current!.replay.applied.filter((a) => a.interp.role === 'gm').at(-1)!.interp;
    expect(gmInterp.records.some((r) => r.orderStepIds?.includes(stepKey(bell, order)))).toBe(true);
    // timeBound and told.warnings survived the second runGate.
    expect(gmInterp.timeBound).toBe(tick(1, 10, 5) + CLOCK_READING_SLACK);
    expect(gmInterp.warnings.join('\n')).toContain('不存在的钟声');
  });

  it('includes alignmentReminder on normal, swipe and regenerate, and excludes continue', async () => {
    const { engine, host, model } = makeEngine();
    host.chat[0].role = 'system';
    await engine.bind(JSON.stringify(demoRaw()), { startTick: tick(0, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()!;
    await engine.setOriginalLine([row('x', '来信', '海上的信使送来邀请。', '书')], c);
    const firstQuote = '信使从码头走来。';
    model.on('evaluate', (i: any) => i.candidate === firstQuote, { occurrences: [occ('o1', '来访', firstQuote)] });
    host.addUser('我在河边等候。');
    model.draft(firstQuote);
    expect(await engine.runOperation('normal')).toBe(true);

    const { pack, current } = timelineData(engine);
    const data = buildOverview(pack!, current!, 'compare');
    engine.alignmentMarks(data);
    const playId = data.lanes.flatMap((l) => l.nodes).find((n) => n.title === '来访')!.id;
    const message = '信使失去飞行能力，后由守卫送信。';
    await engine.saveAlignmentMark({ playId, kind: 'aside', impact: message }, data, true);

    const lastDraftCtx = () => String(model.calls.filter((x) => x.task === 'draft').at(-1)?.input.engineContext || '');

    // normal
    host.addUser('我问起信使的飞行能力。');
    model.draft('守卫指向码头。');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(lastDraftCtx()).toContain(message);

    // swipe (trailing GM message is excluded from the active replay during generation)
    model.draft('守卫轻声点头。');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(lastDraftCtx()).toContain(message);

    // continue (excluded)
    model.draft('接着递来灯笼。');
    expect(await engine.runOperation('continue')).toBe(true);
    expect(lastDraftCtx()).not.toContain(message);

    // regenerate (native host removes the last GM message before calling runOperation)
    host.chat.pop();
    model.draft('守卫重述了消息。');
    expect(await engine.runOperation('regenerate')).toBe(true);
    expect(lastDraftCtx()).toContain(message);
  });

  it('keeps originalReviewVersion when editing future scenes, reordering after start/done, adding unrelated entries, or toggling unrelated omissions', async () => {
    const { engine } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: 120, mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()!;
    const rows = [row('s0', '序幕'), row('s1', '起点'), row('s2', '未来一'), row('s3', '未来二'), { ...row('side1', '已引用支线'), story: { kind: 'side' as const, reason: '支线' } }];
    const order: OriginalOrder = { version: 1, ids: ['s0', 's1', 's2', 's3'], startId: 's1' };
    await engine.setOriginalLine(rows, c, ['s3'], order);
    c.originalVersion = 5;
    c.originalReviewVersion = 3;
    // Mark s1 as done via ledger fallback (simulate unloaded current.replay briefly in a later check) and attach a review referencing side1.
    const reviewRow: CheckedVerdict = {
      playId: 'play:1', playStamp: 'stub', originalId: 'ref:side1', originalStamp: 'ostub',
      kind: 'match', reason: '一致', playQuote: 'a', originalQuote: 'b', reviewed: 'r1',
    };
    c.alignmentReview = { rows: [reviewRow], pending: [] };

    // 1. Edit a future scene (s2) -> keep originalReviewVersion = 3
    let next = structuredClone(rows);
    next[2].title = '未来一（修订）';
    next[2].summary = '修改了未来摘要。';
    await engine.setOriginalLine(next, c, undefined, order);
    expect(c.originalReviewVersion).toBe(3);
    expect(c.originalVersion).toBe(6);

    // 2. Reorder future scenes (s2 <-> s3) -> keep 3
    const reordered: OriginalOrder = { version: 1, ids: ['s0', 's1', 's3', 's2'], startId: 's1' };
    await engine.setOriginalLine(next, c, undefined, reordered);
    expect(c.originalReviewVersion).toBe(3);

    // 3. Add unrelated side/past entry -> keep 3
    next = [...next, { ...row('side_new', '新支线'), story: { kind: 'side', reason: '新增' } }];
    await engine.setOriginalLine(next, c, undefined, reordered);
    expect(c.originalReviewVersion).toBe(3);

    // 4. Toggle omission of an unrelated future ID (s3 -> s2) -> keep 3
    await engine.setOriginalLine(next, c, ['s2'], reordered);
    expect(c.originalReviewVersion).toBe(3);
    expect(c.originalOmissions).toEqual(['s2']);

    // 5. Edit a referenced row (side1) -> invalidate
    const editRef = structuredClone(next);
    editRef[4].title = '已引用支线（改名）';
    await engine.setOriginalLine(editRef, c, undefined, reordered);
    expect(c.originalReviewVersion).toBeUndefined();

    // 6. Toggle omission of a before scene (s0) -> invalidate
    c.originalReviewVersion = 3;
    await engine.setOriginalLine(editRef, c, ['s2', 's0'], reordered);
    expect(c.originalReviewVersion).toBeUndefined();

    // 7. Edit a before scene (s0) -> invalidate
    c.originalReviewVersion = 3;
    const editBefore = structuredClone(editRef);
    editBefore[0].summary = '前情被改动。';
    await engine.setOriginalLine(editBefore, c, undefined, reordered);
    expect(c.originalReviewVersion).toBeUndefined();

    // 8. Change startId -> invalidate
    c.originalReviewVersion = 3;
    await engine.setOriginalLine(editBefore, c, undefined, { ...reordered, startId: 's3' });
    expect(c.originalReviewVersion).toBeUndefined();

    // 9. Edit a done scene (s1, checked against current.replay applied records) -> invalidate
    await engine.setOriginalLine(editBefore, c, undefined, reordered);
    const step1 = stepKey(editBefore[1], reordered);
    c.originalReviewVersion = 3;
    engine.current!.replay.applied.push({
      index: 99, key: 'm:v:h',
      interp: {
        key: 'm:v:h', messageId: 'm', variantId: 'v', contentHash: 'h', role: 'gm', commitId: 'c1',
        createdAt: 1, origin: 'engine_commit', intents: [], stateClaims: [], playerActions: [],
        dependsOn: [], sceneEnd: null, flashback: false, sceneEntities: [], offscreenBasis: [], warnings: [],
        records: [{
          recordId: 'r1', kind: 'world_event', storyTime: { lo: 120, hi: 120, precision: 'minute' },
          evidenceKind: 'direct', orderStepIds: [step1], sourceRefs: [], factsSetOrUnset: [],
          eventOccurrenceIds: ['o1'], visibility: { mode: 'public', knower_ids: [] }, summary: '起点',
          occurrences: [{ occurrenceId: 'o1', title: '起点', account: '发生', actors: [], affected: [], locations: [], time: { lo: 120, hi: 120, precision: 'minute' }, outcome: [], causes: [], refPhrases: [], origin: 'gm', visibility: { mode: 'public', knower_ids: [] } }],
        }],
      },
    });
    const editDone = structuredClone(editBefore);
    editDone[1].title = '起点（改名）';
    await engine.setOriginalLine(editDone, c, undefined, reordered);
    expect(c.originalReviewVersion).toBeUndefined();

    // 10. Calendar mode: classification-only keeps reviewVersion; title edit invalidates
    const calRows = [row('c0', '日历幕')];
    await engine.setOriginalLine(calRows, c, [], null);
    c.originalReviewVersion = 3;
    const calTagged = [{ ...calRows[0], story: { kind: 'main' as const, reason: '章节' } }];
    await engine.setOriginalLine(calTagged, c, undefined, null);
    expect(c.originalReviewVersion).toBe(3);
    const calEdited = [{ ...calTagged[0], title: '日历幕（改名）' }];
    await engine.setOriginalLine(calEdited, c, undefined, null);
    expect(c.originalReviewVersion).toBeUndefined();

    // 11. Pre-1.88 save with alignmentReview rows and no originalReviewVersion pins the prior version on future edit;
    //     when no review exists and originalReviewVersion is absent, no spurious field is written.
    const freshRows = [row('f0', '起点'), row('f1', '未来')];
    const freshOrder: OriginalOrder = { version: 1, ids: ['f0', 'f1'], startId: 'f0' };
    c.alignmentReview = undefined;
    await engine.setOriginalLine(freshRows, c, [], freshOrder);
    expect(c.originalReviewVersion).toBeUndefined();
    const fEdit1 = structuredClone(freshRows);
    fEdit1[1].title = '未来A';
    await engine.setOriginalLine(fEdit1, c, undefined, freshOrder);
    expect(c.originalReviewVersion).toBeUndefined();
    const pinnedVer = c.originalVersion!;
    c.alignmentReview = { rows: [{ ...reviewRow, originalId: 'ref:f0' }], pending: [] };
    const fEdit2 = structuredClone(fEdit1);
    fEdit2[1].title = '未来B';
    await engine.setOriginalLine(fEdit2, c, undefined, freshOrder);
    expect(c.originalReviewVersion).toBe(pinnedVer);
  });

  it('still allows readAlignmentMarks without changing playStamp when future scenes change', async () => {
    const { engine, host, model } = makeEngine();
    host.chat[0].role = 'system';
    await engine.bind(JSON.stringify(demoRaw()), { startTick: tick(0, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()!;
    const rows = [row('s0', '前情'), row('s1', '未来幕')];
    const order: OriginalOrder = { version: 1, ids: ['s0', 's1'], startId: 's1' };
    await engine.setOriginalLine(rows, c, undefined, order);
    const quote = '信使到达码头。';
    model.on('evaluate', (i: any) => i.candidate === quote, { occurrences: [occ('o1', '来访', quote)] });
    host.addUser('我等待信使。');
    model.draft(quote);
    expect(await engine.runOperation('normal')).toBe(true);

    const view = () => {
      const { pack, current } = timelineData(engine);
      return buildOverview(pack!, current!, 'compare');
    };
    const data = view();
    const live = endpoints(engine, c, JSON.stringify(data.lanes))!;
    const playId = data.lanes.flatMap((l) => l.nodes).find((n) => n.title === '来访')!.id;
    c.alignmentReview = {
      rows: [{
        playId, playStamp: live.aiPlay(playId)!, originalId: 'ref:s0', originalStamp: live.reference('ref:s0')!,
        kind: 'match', reason: '一致', playQuote: quote, playSource: 'reply',
        originalQuote: 's0', originalSource: 'source', reviewed: 'r1',
      }],
      pending: [],
    };
    const stampBefore = c.alignmentReview!.rows[0].playStamp;

    const updated = structuredClone(rows);
    updated[1].title = '未来幕（改写）';
    await engine.setOriginalLine(updated, c, undefined, order);

    expect(c.alignmentReview!.rows[0].playStamp).toBe(stampBefore);
    expect(engine.alignmentMarks(view())).toHaveLength(1);
  });

  it('omits sandboxHints from review packets while keeping them in draft packets', async () => {
    const raw = demoRaw();
    raw.sandbox = {
      hints: [{
        kind: 'rule', title: '港口宵禁规则', text: 'SANDBOX_HINT_SECRET_BODY',
        condition: '', keys: ['港口'], knowers: [], source_refs: ['example-source'],
      }],
    };
    const { engine } = makeEngine();
    await engine.bind(JSON.stringify(raw), { startTick: tick(1, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const base: PacketInput = {
      pack: engine.current!.index.pack,
      index: engine.current!.index,
      checkpointTick: tick(1, 9),
      origin: null,
      retrieval: {
        entries: [], occurrences: new Map(), entities: new Map(),
        canonEvents: new Set<string>(), claims: [], ambiguous: [],
      },
      plan: null,
      forced: false,
      stagedNotes: [],
      opportunities: [],
      budgetChars: 30000,
      horizon: 1440,
      playerScope: ['港口'],
      sceneLabel: '港口',
    };
    expect(buildPacket({ ...base, review: false }).text).toContain('SANDBOX_HINT_SECRET_BODY');
    expect(buildPacket({ ...base, review: true }).text).not.toContain('SANDBOX_HINT_SECRET_BODY');
  });

  it('parses single-char 分 and 夜 durations without matching clock readings or fractions', () => {
    expect(writtenMinutes('等了五分')).toBe(5);
    expect(writtenMinutes('再过5分')).toBe(5);
    expect(writtenMinutes('过了十分')).toBe(10);
    expect(writtenMinutes('走了十分钟')).toBe(10);
    expect(writtenMinutes('等了一夜')).toBe(720);
    expect(writtenMinutes('休整了两天一夜')).toBe(1440 * 2 + 720);
    expect(writtenMinutes('聊了半夜')).toBe(360);
    expect(writtenMinutes('三点二十分')).toBe(0);
    expect(writtenMinutes('三点零五分')).toBe(0);
    expect(writtenMinutes('三分之一')).toBe(0);

    const t = tick(1, 9, 0);
    expect(checkTimeEvidence([{ quote: '等了五分', kind: 'elapsed', minutes: 120 }], '等了五分。', '', t).items).toEqual([]);
    expect(checkTimeEvidence([{ quote: '等了五分', kind: 'elapsed', minutes: 5 }], '等了五分。', '', t).items).toHaveLength(1);
    expect(checkTimeEvidence([{ quote: '等了一夜', kind: 'elapsed', minutes: 2000 }], '等了一夜。', '', t).items).toEqual([]);
    expect(checkTimeEvidence([{ quote: '等了一夜', kind: 'elapsed', minutes: 480 }], '等了一夜。', '', t).items).toHaveLength(1);
    expect(checkTimeEvidence([{ quote: '走了十来分钟', kind: 'elapsed', minutes: 12 }], '走了十来分钟。', '', t).items).toHaveLength(1);
  });

  it('redacts additional API key and JWT token prefixes in redactDiagnostic', () => {
    const samples = [
      'AIza' + 'A'.repeat(20) + '_-',
      'AKIA' + 'TEST000000000001',
      'eyJ' + 'a'.repeat(12) + '.' + 'b'.repeat(12) + '.' + 'c'.repeat(12),
      'xoxb-' + '0000000000-synthetic',
      'gsk_' + 'b'.repeat(20),
      'ghp_' + 'c'.repeat(22),
      'xai-' + 'd'.repeat(20),
    ];
    const out = redactDiagnostic('err ' + samples.join(' | ') + ' HTTP 403 /foo/bar');
    for (const s of samples) expect(out).not.toContain(s);
    expect(out).toContain('HTTP 403 /foo/bar');
  });
});
