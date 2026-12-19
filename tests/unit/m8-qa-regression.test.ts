import { describe, expect, it, vi, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LOCAL_LORE_MUTE_REASON,
  textHash,
  type OriginalEvent,
  type OriginalOrder,
} from '../../src/core';
import { WorldIndex } from '../../src/core/domain/world-query';
import { buildPacket, retrieve, type PacketInput } from '../../src/core/runtime/context';
import { orderCue, orderProgress, stepKey } from '../../src/core/runtime/original-order';
import { applyLoreScan } from '../../src/hosts/sillytavern/lorescan';
import {
  EMBEDDED_BOOK_NAME,
  buildLoreMutePreset,
  classifyLoreEntries,
  computeSourceBookTogglePlan,
  extractOriginalSources,
  extractPackSources,
  isMechanismEntry,
  type RawLoreItem,
} from '../../src/hosts/sillytavern/lore-manager';
import {
  FAST_MODE_MAX_CONCURRENCY,
  FAST_MODE_MAX_RPM,
  FAST_MODE_SAFE_CONCURRENCY,
  FAST_MODE_SAFE_RPM,
  computeFastModePlan,
  describeFastProtectionNotice,
  hasReviewIssues,
  isAtlasDowngradeError as isAtlasUiDowngradeError,
  planBulkAuto,
} from '../../src/hosts/sillytavern/atlas-ui';
import { item, type Cache } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { collectCheckupItems } from '../../src/hosts/sillytavern/checkup-ui';
import { applyDraft, library } from '../../src/hosts/sillytavern/workshop-data';
import { formatAtlasCounts, isAtlasDowngradeError as isWorkshopDowngradeError, saveSqlAtlasPack } from '../../src/hosts/sillytavern/workshop';
import { post } from '../../src/hosts/sillytavern/checkpoint';
import { blankScene, chatOnlyWorld, emptyWorld, encodeWorld, timing } from '../../src/hosts/sillytavern/world-draft';
import { Pause } from '../../src/hosts/sillytavern/atlas-run';
import { ROOT } from './helpers';
import { makeEngine, tick } from './fake';

vi.mock('pg', () => ({
  default: {
    Pool: class FakePool {
      on() { return this; }
      async end() {}
    },
  },
}));

const demoText = () => readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
const framesText = () => readFileSync(join(ROOT, 'examples', 'demo', 'frames-demo.canon.json'), 'utf8');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function makeSandboxPack(entities: number, events: number, hints: number) {
  const d = emptyWorld();
  d.fresh = false;
  d.world.pack_id = 'ce_qa_atlas_v1';
  d.world.title = 'QA 资料包';
  d.world.description = '用于跨模块降级联调验证。';
  d.world.sandbox = { hints: [] };
  d.world.coverage.end = { day: Math.max(20, events + 5), minute: 1439 };
  for (let i = 1; i <= entities; i++) {
    d.world.entities.push({
      id: `p_${i}`,
      kind: 'person',
      name: `角色 ${i}`,
      aliases: [],
      static_description: `角色 ${i} 设定`,
      source_refs: ['author'],
    });
  }
  for (let i = 1; i <= events; i++) {
    const ev = blankScene('author');
    ev.id = `e_${i}`;
    ev.title = `事件 ${i}`;
    ev.when = timing(i, '09:00');
    ev.summary = `第 ${i} 天事件 ${i}`;
    ev.entity_ids = entities > 0 ? ['p_1'] : ['world'];
    ev.visibility = { mode: 'public', knower_ids: [] };
    d.world.events.push(ev);
  }
  for (let i = 1; i <= hints; i++) {
    d.world.sandbox.hints.push({
      kind: 'rule',
      title: `设定 ${i}`,
      text: `设定说明 ${i}`,
      condition: '',
      keys: [`设定${i}`],
      knowers: [],
      source_refs: ['author'],
    });
  }
  return encodeWorld(d);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('M8 QA cross-boundary regression tests (Round 1 + Round 2)', () => {
  it('Items 1+2+3+9b+9c+4c: full lore pipeline protects sourceDisabled, setting, English titles, embedded books, CRLF hashes, old-host hard block, rollback, and legacy old-host prompt filtering', async () => {
    const originalLine: OriginalEvent[] = [
      { id: 'ev1', tick: 10, title: 'Ch1', summary: 'Act 1', timeNote: '顺位', source: 'MainBook · #10 · 第 1 段' },
      { id: 'ev2', tick: 20, title: 'Ch2', summary: 'Act 2', timeNote: '顺位', source: `${EMBEDDED_BOOK_NAME} · #99 · 第 1 段` },
    ];
    const crlfBody = 'Line one of story beat.\r\nLine two of story beat.';
    const lfBody = crlfBody.replace(/\r\n?/g, '\n');

    const raw: RawLoreItem[] = [
      {
        book: 'MainBook', role: '角色主书', uid: 1, title: 'Status Quo',
        content: 'The fragile truce between the northern houses.',
        keys: ['truce'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 2, title: 'Natural Selection',
        content: 'Harsh winter eliminates weak beasts in the tundra.',
        keys: ['tundra'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 3, title: 'Status',
        content: 'At the end of every reply append <status>HP: 100</status>.',
        keys: [], constant: true, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 4, title: 'Player Status Bar',
        content: 'Compact HUD layout.',
        keys: [], constant: true, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 10, title: 'Chapter 1 Beat',
        content: lfBody,
        keys: ['ch1'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 11, title: 'Packed Lore',
        content: 'Already extracted into pack.',
        keys: ['packed'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: 'MainBook', role: '角色主书', uid: 12, title: 'Archived Source Disabled',
        content: 'Originally disabled in source book.',
        keys: ['old'], constant: false, sourceDisabled: true, editableSource: true,
      },
      {
        book: EMBEDDED_BOOK_NAME, role: '内嵌', uid: 99, title: 'Embedded Story Beat',
        content: 'Inside character_book.',
        keys: ['emb'], constant: false, sourceDisabled: false, editableSource: false, embedded: true,
      },
    ];

    expect(isMechanismEntry('Status Quo', raw[0].content)).toBe(false);
    expect(isMechanismEntry('Natural Selection', raw[1].content)).toBe(false);
    expect(isMechanismEntry('Status', raw[2].content)).toBe(true);
    expect(isMechanismEntry('Player Status Bar', raw[3].content)).toBe(true);

    const rows = classifyLoreEntries(raw, {
      originalSources: extractOriginalSources(originalLine),
      packSources: extractPackSources([{ title: 'MainBook · #11 · 第 1 段' }]),
    });

    // Item 2 + 3: non_mechanism preset skips setting, English setting titles, mechanism, sourceDisabled, and embedded books
    const preset = buildLoreMutePreset(rows, 'non_mechanism');
    expect(preset.map((p) => `${p.book}|${p.uid}`)).toEqual(['MainBook|10', 'MainBook|11']);

    // Item 1: source toggle plan NEVER resurrects sourceDisabled entries (enableCount === 0) and skips embedded books
    const draftMuted = new Map<string, boolean>(rows.map((r) => [r.key, false]));
    draftMuted.set('MainBook|10', true);
    draftMuted.set(`${EMBEDDED_BOOK_NAME}|99`, true);
    const togglePlan = computeSourceBookTogglePlan(rows, draftMuted, new Set(['MainBook']));
    expect(togglePlan.enableCount).toBe(0);
    expect(togglePlan.disableCount).toBe(1);
    expect(togglePlan.affectedBooks).toEqual(['MainBook']);
    expect([...togglePlan.byBook.get('MainBook')!.entries()]).toEqual([['10', true]]);

    // Round 2 Item 4c-core: old host (appliesOverrides === false) hard-blocks mute writes in engine & workshop-data
    const { host, engine } = makeEngine();
    (host as any).lore = { entries: async () => [], appliesOverrides: false };
    await engine.bind(demoText(), { mode: 'new', startTick: tick(1, 9, 0) });
    await engine.reconcile('init', { allowModel: false });

    await expect(engine.setLocalLoreDisables(preset)).rejects.toThrow(/版本过旧|不支持本局静默屏蔽/);
    const oldDraft = library(engine, [], [{ book: 'MainBook', uid: 10, comment: 'Chapter 1 Beat', content: lfBody, keys: ['ch1'] } as any]);
    expect(() =>
      applyDraft(oldDraft, [{ id: 'worldbook', field: '本局静默屏蔽', before: '', after: 'story_in_order' }], (_e, t) => textHash(t)),
    ).toThrow(/版本过旧|不支持本局静默屏蔽/);

    // Modern host (appliesOverrides === true): persist mutes cleanly and apply to CRLF World Info entry
    (host as any).lore = { entries: async () => [], appliesOverrides: true };
    const saved = await engine.setLocalLoreDisables(preset);
    expect(saved).toEqual({ added: 2, removed: 0, total: 2 });

    const scan = engine.loreScan()!;
    const crlfEntry = { world: 'MainBook', uid: 10, comment: 'Chapter 1 Beat', content: crlfBody, disable: false };
    const applied = applyLoreScan({ characterLore: [crlfEntry] }, scan, { ...crlfEntry });
    expect(applied.applied).toBe(1);
    expect(applied.stale).toEqual([]);
    expect(crlfEntry.disable).toBe(true);

    // Legacy save storing raw CRLF hash also still matches CRLF entry without false staleness
    const legacyScan = {
      overrides: new Map([
        ['MainBook|10', {
          id: 'legacy_1', kind: 'lore' as const, book: 'MainBook', uid: 10, title: 'Chapter 1 Beat',
          action: 'disable' as const, content: '', original: crlfBody, originalHash: textHash(crlfBody),
          reason: LOCAL_LORE_MUTE_REASON, edited: true,
        }],
      ]),
      additions: [],
    };
    const crlfEntry2 = { world: 'MainBook', uid: 10, comment: 'Chapter 1 Beat', content: crlfBody, disable: false };
    expect(applyLoreScan({ globalLore: [crlfEntry2] }, legacyScan, { ...crlfEntry2 }).applied).toBe(1);
    expect(crlfEntry2.disable).toBe(true);

    // Item 9c: if a save with existing LOCAL_LORE_MUTE_REASON overrides is opened on an old host, worldLoreSection skips them
    (host as any).lore = { entries: async () => [], appliesOverrides: false };
    expect((engine as any).worldLoreSection()).toBeUndefined();

    engine.campaign()!.worldSettings!.overrides.push({
      id: 'ov_real', kind: 'lore', book: 'MainBook', uid: 55, title: 'Real Rewrite',
      action: 'replace', content: 'Updated guild rule in this playthrough.', original: 'Old rule',
      originalHash: textHash('Old rule'), reason: '工作台确认', edited: true,
    });
    const mixedLoreOut = (engine as any).worldLoreSection() as string;
    expect(mixedLoreOut).toContain('Real Rewrite: Updated guild rule in this playthrough.');
    expect(mixedLoreOut).not.toContain('Chapter 1 Beat');
    expect(mixedLoreOut).not.toContain('Packed Lore');

    // Old host still allows disable: false (restoring/clearing legacy mutes) and Item 9b rollback still holds on save failure
    const wsBefore = structuredClone(engine.campaign()!.worldSettings);
    const revBefore = structuredClone(engine.campaign()!.configRevisions);
    const origSave = host.save.bind(host);
    host.save = async () => { throw new Error('disk full'); };
    await expect(engine.setLocalLoreDisables([
      { book: 'MainBook', uid: 10, title: 'Chapter 1 Beat', content: lfBody, disable: false },
    ])).rejects.toThrow('disk full');
    expect(engine.campaign()!.worldSettings).toEqual(wsBefore);
    expect(engine.campaign()!.configRevisions).toEqual(revBefore);
    host.save = origSave;

    // Round 2 Item 4c-ui: checkup-ui never shows green 'ok' when embedded-book conflicts exist or on old host
    const embOnlyRows = classifyLoreEntries([raw[7]], { originalSources: extractOriginalSources(originalLine) });
    const embCheckup = collectCheckupItems({
      promptMode: 'guided',
      hasStructuredTags: false,
      extraWrapperTags: [],
      playerBound: true,
      hasStatusFields: false,
      bridgeConfigured: true,
      dbAtlas: null,
      loreRows: embOnlyRows,
      loreAppliesOverrides: true,
    });
    const embLoreItem = embCheckup.find((x) => x.id === 'lore_mute')!;
    expect(embLoreItem.severity).toBe('warn');
    expect(embLoreItem.autoFixable).toBe(false);
    expect(embLoreItem.title).toContain('卡内嵌书');

    const oldHostCheckup = collectCheckupItems({
      promptMode: 'guided',
      hasStructuredTags: false,
      extraWrapperTags: [],
      playerBound: true,
      hasStatusFields: false,
      bridgeConfigured: true,
      dbAtlas: null,
      loreRows: rows,
      loreAppliesOverrides: false,
    });
    const oldLoreItem = oldHostCheckup.find((x) => x.id === 'lore_mute')!;
    expect(oldLoreItem.severity).toBe('warn');
    expect(oldLoreItem.autoFixable).toBe(false);
    expect(oldLoreItem.defaultSelected).toBe(false);
  });

  it('Items 4+5+R2-3b: computeFastModePlan uses bounded tiered concurrency/RPM, describeFastProtectionNotice is truthful, and planBulkAuto blocks every unit with real b.issues', () => {
    for (const badUsd of [0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      const plan = computeFastModePlan({
        usdLimit: badUsd,
        extractModel: 'Claude Sonnet',
        reviewModel: 'Gemini Pro',
      });
      expect(plan.concurrency).toBe(FAST_MODE_SAFE_CONCURRENCY);
      expect(plan.rpm).toBe(FAST_MODE_SAFE_RPM);
      expect(plan.cappedByNoUsdLimit).toBe(true);
      expect(plan.statusMessage).toContain('Claude Sonnet');
      expect(plan.statusMessage).toContain('Gemini Pro');
      expect(plan.statusMessage).not.toMatch(/DeepSeek Flash/i);
    }

    const tier1 = computeFastModePlan({ usdLimit: 0.25, extractModel: 'DeepSeek Chat', reviewModel: 'DeepSeek Chat' });
    expect(tier1.concurrency).toBe(16);
    expect(tier1.rpm).toBe(180);
    expect(tier1.cappedByNoUsdLimit).toBe(false);
    expect(tier1.statusMessage).toContain('$0.25');

    const tier2 = computeFastModePlan({ usdLimit: 2.5, extractModel: 'DeepSeek Chat', reviewModel: 'DeepSeek Chat' });
    expect(tier2.concurrency).toBe(24);
    expect(tier2.rpm).toBe(240);

    const tier3 = computeFastModePlan({ usdLimit: 50, extractModel: 'DeepSeek Chat', reviewModel: 'DeepSeek Chat' });
    expect(tier3.concurrency).toBe(FAST_MODE_MAX_CONCURRENCY);
    expect(tier3.concurrency).toBe(32);
    expect(tier3.rpm).toBe(FAST_MODE_MAX_RPM);
    expect(tier3.rpm).toBe(300);

    // Truthful protection notice when usd=0 but live concurrency exceeds safe ceiling
    expect(describeFastProtectionNotice({ usdLimit: 0, parallel: 32, audit: 12, isOnceScope: true })).toContain('未处于安全并发保护');
    expect(describeFastProtectionNotice({ usdLimit: 0, parallel: 12, audit: 12, isOnceScope: true })).toContain('安全并发保护');
    expect(describeFastProtectionNotice({ usdLimit: 5, parallel: 32, audit: 32, isOnceScope: true })).toBe('');

    const makeU = (id: string, body: string): Unit => ({
      hash: sha(id),
      body,
      keys: [],
      lane: '历史任务',
      refs: [{ book: 'B', uid: id, title: `T-${id}`, part: 1 }],
    });
    const uBlankIssue = makeU('blank', '守塔人阿久驻守灯塔。');
    const uPartialWithIssue = makeU('partial_issue', '船长宣布封港。');
    const uEmptyWithIssue = makeU('empty_issue', '仅含流程提示。');

    const cache: Cache = {
      [uBlankIssue.hash]: {
        items: [item({ kind: 'person', name: '阿久', text: '守塔人', quote: '守塔人阿久驻守灯塔。' })],
        skip: '',
        issues: ['   ', ''],
        reviewed: true,
        approved: false,
        model: 'test-model',
      },
      [uPartialWithIssue.hash]: {
        items: [
          item({ kind: 'person', name: '船长', text: '宣布封港', quote: '船长宣布封港。' }),
          item({ kind: 'person', name: '错误项', text: '无引文', quote: '不存在的句子' }),
        ],
        skip: '',
        issues: ['漏掉了封港原因'],
        reviewed: true,
        approved: false,
        model: 'test-model',
      },
      [uEmptyWithIssue.hash]: {
        items: [],
        skip: '纯指令段',
        issues: ['正文其实包含人物设定，不应跳过'],
        reviewed: true,
        approved: false,
        model: 'test-model',
      },
    };

    expect(hasReviewIssues(cache[uBlankIssue.hash])).toBe(false);
    expect(hasReviewIssues(cache[uPartialWithIssue.hash])).toBe(true);
    expect(hasReviewIssues(cache[uEmptyWithIssue.hash])).toBe(true);

    const auto = planBulkAuto([uBlankIssue, uPartialWithIssue, uEmptyWithIssue], cache);
    expect(auto.clean.map((u) => u.hash)).toEqual([uBlankIssue.hash]);
    expect(auto.reviewIssues.map((u) => u.hash)).toEqual([uPartialWithIssue.hash, uEmptyWithIssue.hash]);
    expect(auto.partial).toEqual([]);
    expect(auto.emptySkip).toEqual([]);
    expect(auto.touched.map((u) => u.hash)).toEqual([uBlankIssue.hash]);
  });

  it('Items 8a+8b+R2-4b: orderCue distinguishes manualSkipped from bypassed beats, workshop move_main inserts after startId, and reviewCompatible guards ref: targets', async () => {
    const rows: OriginalEvent[] = [
      { id: 's0', tick: 10, title: '灯塔初探', summary: '在北岸灯塔检查铜制聚光镜', timeNote: '顺位', source: 'B · #0' },
      { id: 's1', tick: 20, title: '秘库寻匙', summary: '在地下秘库寻找银色密匙', timeNote: '顺位', source: 'B · #1' },
      { id: 's2', tick: 30, title: '港口议事', summary: '已在港口议事大厅完成会晤', timeNote: '顺位', source: 'B · #2' },
      { id: 's3', tick: 40, title: '渡口启航', summary: '在南岸渡口登船启航', timeNote: '顺位', source: 'B · #3' },
      { id: 'sideA', tick: 50, title: '支线A', summary: '独立支线事件A', timeNote: '顺位', source: 'B · #4', story: { kind: 'side', reason: '支线' } },
      { id: 'sideB', tick: 60, title: '支线B', summary: '独立支线事件B', timeNote: '顺位', source: 'B · #5', story: { kind: 'side', reason: '支线' } },
    ];
    const order: OriginalOrder = {
      version: 1,
      ids: ['s0', 's1', 's2', 's3'],
      startId: 's0',
      manualDone: ['s2'],
      manualSkipped: ['s1'],
    };
    const prog = orderProgress(rows, order, []);
    const cue = orderCue(rows, order, prog, {
      tick: 50,
      player: '我检查北岸灯塔，也提到了地下秘库，准备前往南岸渡口登船。',
      recent: '',
      names: [],
      lookahead: 3,
    });
    expect(cue.steps?.map((s) => s.step_id)).toEqual([stepKey(rows[0], order), stepKey(rows[3], order)]);
    expect(cue.steps?.some((s) => s.step_id === stepKey(rows[1], order))).toBe(false);

    const { engine } = makeEngine();
    await engine.bind(demoText(), { mode: 'new', startTick: tick(1, 9, 0) });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;
    c.originalLine = structuredClone(rows);
    c.originalOrder = { version: 1, ids: ['s0', 's1', 's2', 's3'], startId: 's0' };
    c.originalVersion = 4;
    c.alignmentReview = {
      rows: [{ originalId: 'ref:s3', verdict: 'aligned', at: 1, reason: 'ok' } as any],
      pending: [],
    };

    // Round 2 Item 4b: move_main when active frontier === startId inserts AFTER startId and keeps batch order + preserves originalReviewVersion
    const draftMove = library(engine, [], []);
    applyDraft(
      draftMove,
      [{ id: 'order', field: '顺位操作', before: '', after: JSON.stringify([{ op: 'move_main', id: 'sideA' }, { op: 'move_main', id: 'sideB' }]) }],
      (_e, t) => textHash(t),
    );
    expect(draftMove.data.originalOrder!.ids.slice(0, 4)).toEqual(['s0', 'sideA', 'sideB', 's1']);
    expect(draftMove.data.originalReviewVersion).toBe(4);

    // Moving a ref:-referenced future beat out of order.ids must invalidate originalReviewVersion
    const draftDropRef = library(engine, [], []);
    applyDraft(
      draftDropRef,
      [{ id: 'order', field: '顺位操作', before: '', after: JSON.stringify([{ op: 'move_side', id: 's3' }]) }],
      (_e, t) => textHash(t),
    );
    expect(draftDropRef.data.originalReviewVersion).toBeUndefined();

    // Changing startId must invalidate originalReviewVersion
    const draftStart = library(engine, [], []);
    applyDraft(
      draftStart,
      [{ id: 'order', field: '顺位操作', before: '', after: JSON.stringify([{ op: 'set_start', id: 's2' }]) }],
      (_e, t) => textHash(t),
    );
    expect(draftStart.data.originalVersion).toBe(5);
    expect(draftStart.data.originalReviewVersion).toBeUndefined();
  });

  it('Item 9d: buildPacket preserves stable prefix across turns, keeps TIME FRAMES right after CLOCK & SCENE, and keeps ACTUAL HISTORY before ENTITY / SCENE STATE', async () => {
    const { engine } = makeEngine();
    await engine.bind(framesText(), { mode: 'new', startTick: tick(1, 13, 50) });
    await engine.reconcile('init', { allowModel: false });
    const loaded = engine.pack();
    const state = engine.current!.replay.state;
    const index = new WorldIndex(loaded, state);
    const retrieval = retrieve(index, {
      refs: [],
      claims: [],
      sceneEntityIds: [],
      causalSeedEntityIds: [],
      freeText: ['harbor-1600'],
      checkpointTick: tick(1, 13, 50),
    });

    const makeInput = (t: number): PacketInput => ({
      pack: loaded,
      index,
      retrieval,
      checkpointTick: t,
      origin: { y: 2031, m: 3, d: 3 },
      sceneLabel: 'Main HQ',
      playerScope: ['look around'],
      plan: null,
      forced: false,
      stagedNotes: [],
      opportunities: [],
      budgetChars: 30000,
      horizon: 180,
      worldLore: 'LOREBOOK IN THIS GAME:\n- Harbor Code: ships register at dawn.',
      presence: 'PLAYER PRESENCE:\n- You are a newly assigned archivist.',
    });

    const p1 = buildPacket(makeInput(tick(1, 13, 50))).text;
    const p2 = buildPacket(makeInput(tick(1, 13, 55))).text;

    const iLore = p1.indexOf('LOREBOOK IN THIS GAME');
    const iPres = p1.indexOf('PLAYER PRESENCE');
    const iClock = p1.indexOf('CLOCK & SCENE');
    const iFrames = p1.indexOf('TIME FRAMES');
    const iHist = p1.indexOf('ACTUAL HISTORY (retrieved');
    const iState = p1.indexOf('ENTITY / SCENE STATE');

    expect(iLore).toBeGreaterThan(0);
    expect(iPres).toBeGreaterThan(iLore);
    expect(iClock).toBeGreaterThan(iPres);
    expect(iFrames).toBeGreaterThan(iClock);
    expect(iHist).toBeGreaterThan(iFrames);
    expect(iState).toBeGreaterThan(iHist);

    expect(p1.slice(0, iClock)).toBe(p2.slice(0, p2.indexOf('CLOCK & SCENE')));
  });

  it('Items 10+12+R2-1b+R2-2a: real server /atlas 409 flows through checkpoint.ts:post into workshop & atlas-ui downgrade guards, force:true overrides cleanly, and sync.mjs handles cold-start missing ce.atlas_job', async () => {
    const { BudgetLimit } = await import('../../server/canon-memory/jobs.mjs');
    const bl = new BudgetLimit();
    expect(bl).toBeInstanceOf(Pause);
    expect(bl.publicCode).toBe('budget');
    expect(bl.status).toBe(409);

    // Wire real server registerAtlas handler behind mocked fetch -> checkpoint.ts:post -> workshop.saveSqlAtlasPack
    const { registerAtlas } = await import('../../server/canon-memory/index.mjs');
    const atlases = new Map<string, { owner: string; card: string; digest: string; body: string; updated: number }>();
    let seq = 0;
    const atlasDb = {
      async query(sql: string, params: any[] = []) {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q.includes('FROM pg_namespace') || q.startsWith('CREATE SCHEMA')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        if (q.startsWith('CREATE TABLE')) return { rows: [], rowCount: 0 };
        if (q.startsWith('SELECT body, digest FROM ce.world_atlas')) {
          const [owner, card] = params;
          const rows = [...atlases.values()]
            .filter((r) => r.owner === owner && r.card === card)
            .sort((a, b) => (b.updated - a.updated) || a.digest.localeCompare(b.digest));
          return { rows: rows.length ? [{ body: rows[0].body, digest: rows[0].digest }] : [], rowCount: rows.length ? 1 : 0 };
        }
        if (q.startsWith('SELECT 1 FROM ce.world_atlas')) {
          const [owner, card, digest] = params;
          const ok = atlases.has(`${owner}\0${card}\0${digest}`);
          return { rows: ok ? [{ '?column?': 1 }] : [], rowCount: ok ? 1 : 0 };
        }
        if (q.startsWith('INSERT INTO ce.world_atlas')) {
          const [owner, card, digest, body] = params;
          atlases.set(`${owner}\0${card}\0${digest}`, { owner, card, digest, body, updated: ++seq });
          return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${q}`);
      },
    };
    let atlasHandler!: (req: any, res: any) => Promise<void>;
    registerAtlas({ post: (_p: string, fn: any) => { atlasHandler = fn; } }, atlasDb, { owner: 'u1' });

    vi.stubGlobal('SillyTavern', { getContext: () => ({ getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }) });
    vi.stubGlobal('fetch', async (_url: string, init?: { body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      const res: any = {
        statusCode: 200,
        body: undefined,
        set() { return this; },
        status(n: number) { this.statusCode = n; return this; },
        sendStatus(n: number) { this.statusCode = n; return this; },
        json(d: any) { this.body = d; return this; },
      };
      await atlasHandler({ user: { profile: { handle: 'u1' }, directories: { chats: '/tmp' } }, body }, res);
      return {
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        async text() { return res.body === undefined ? '' : JSON.stringify(res.body); },
        async json() { return res.body; },
      };
    });

    const card = 'b'.repeat(64);
    const richPack = makeSandboxPack(10, 5, 8);
    const tinyPack = chatOnlyWorld();

    // Initial save succeeds
    const first = await saveSqlAtlasPack(new AbortController().signal, card, richPack, false);
    expect(first).toEqual({ ok: true });

    // Direct post() throws structured HttpError recognized by BOTH atlas-ui and workshop
    let caught: any;
    try {
      await post('plugins/canon-memory/atlas', new AbortController().signal, { action: 'save', card, text: tinyPack });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeTruthy();
    expect(caught.message).toContain('HTTP 409');
    expect(caught.status).toBe(409);
    expect(caught.code).toBe('atlas_downgrade');
    expect(caught.current).toMatchObject({ entities: 10, events: 5, hints: 8, total: 23 });
    expect(caught.incoming).toMatchObject({ entities: 0, events: 0, hints: 0, total: 0 });
    expect(isAtlasUiDowngradeError(caught)).toBe(true);
    expect(isWorkshopDowngradeError(caught)).toBe(true);

    // saveSqlAtlasPack returns structured downgrade notice with formatted counts, then force:true succeeds
    const blocked = await saveSqlAtlasPack(new AbortController().signal, card, tinyPack, false);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(formatAtlasCounts(blocked.downgrade.current)).toContain('设定 8 条');
      expect(formatAtlasCounts(blocked.downgrade.current)).toContain('总计 23 条');
    }
    const forced = await saveSqlAtlasPack(new AbortController().signal, card, tinyPack, true);
    expect(forced).toEqual({ ok: true });

    // Round 2 Item 2a: syncOperation with missing ce.atlas_job (to_regclass returns null) safely releases orphan job lock
    const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
    const seenSql: string[] = [];
    const head = { rev: 3, holder: 'job:stale-cold', expires: Date.now() + 60_000, pending: {}, progress: {} };
    const coldDb = {
      async connect() {
        return {
          release() {},
          async query(sql: string) {
            const q = sql.replace(/\s+/g, ' ').trim();
            seenSql.push(q);
            if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK' || q.startsWith('INSERT INTO ce.sync_head')) {
              return { rows: [], rowCount: 0 };
            }
            if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
              return { rows: [{ rev: String(head.rev), holder: head.holder, busy: true, seconds: 60, pending: {}, progress: {} }], rowCount: 1 };
            }
            if (q.includes("to_regclass('ce.atlas_job')")) {
              return { rows: [{ tbl: null }], rowCount: 1 };
            }
            if (q.startsWith('UPDATE ce.sync_head SET holder=NULL,expires=NULL WHERE')) {
              head.holder = null as any;
              head.expires = null as any;
              return { rows: [], rowCount: 1 };
            }
            if (q.includes('FROM ce.atlas_job')) {
              throw Object.assign(new Error('relation "ce.atlas_job" does not exist'), { code: '42P01' });
            }
            throw new Error(`Unexpected cold DB SQL: ${q}`);
          },
        };
      },
    };
    const statusRes = (await syncOperation(coldDb, 'u1', { space: card, action: 'status' })) as any;
    expect(statusRes.busy).toBe(false);
    expect(statusRes.backgroundBusy).toBe(false);
    expect(head.holder).toBeNull();
    expect(seenSql.some((q) => q.includes('FROM ce.atlas_job'))).toBe(false);

    // lukerModels: ERR_MODULE_NOT_FOUND -> 501 host_unsupported, broken settings.json -> 409 model
    const { lukerModels } = await import('../../server/canon-memory/job-models.mjs');
    const tmp = mkdtempSync(join(tmpdir(), 'ce-m8-qa-'));
    try {
      const user = { profile: { handle: 'u1' }, directories: { root: tmp, chats: tmp } };
      const routes = { extract: { id: 'flash', source: 'deepseek', model: 'deepseek-flash', fingerprint: 'x' } };
      await expect(lukerModels(user, routes, null, async (file: string) => {
        if (file === 'luker-dispatch/context.js') {
          throw Object.assign(new Error("Cannot find module 'luker-dispatch/context.js'"), { code: 'ERR_MODULE_NOT_FOUND' });
        }
        return {};
      })).rejects.toMatchObject({ status: 501, publicCode: 'host_unsupported' });

      writeFileSync(join(tmp, 'settings.json'), '{not-valid-json', 'utf8');
      await expect(lukerModels(user, routes, null, async () => ({
        SecretManager: class { getSecretState() { return {}; } },
        SECRET_KEYS: { DEEPSEEK: 'api_key_deepseek' },
        createDispatchContext: () => ({}),
        selectChatCompletionDispatch: () => () => {},
      }))).rejects.toMatchObject({ status: 409, publicCode: 'model' });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
