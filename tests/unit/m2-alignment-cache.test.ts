import { afterEach, describe, expect, it, vi } from 'vitest';
import { candidateIndex } from '../../src/core/ui/alignment-candidates';
import type { StoryCase, StoryContext } from '../../src/core/ui/alignment-review';
import * as overviewModel from '../../src/core/ui/overview-model';
import { buildOverview, packOverview, type OverviewNode } from '../../src/core/ui/overview-model';
import * as alignmentMarks from '../../src/core/runtime/alignment-marks';
import { alignmentReminder } from '../../src/core/runtime/alignment-impacts';
import { reviewContext } from '../../src/core/runtime/alignment-context';
import { reviewSnapshot } from '../../src/core/runtime/alignment-marks';
import type { ReviewConnection } from '../../src/core/runtime/alignment-run';
import { timelineData } from '../../src/core/ui/timeline';
import type { OriginalEvent, OriginalOrder } from '../../src/core/runtime/types';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { makeEngine, occ, tick } from './fake';

afterEach(() => {
  vi.restoreAllMocks();
});

const scene = (rank: number | undefined, phase?: OverviewNode['phase'], id = `ref:s-${rank ?? 'x'}`): OverviewNode => ({
  id, title: `场景${rank ?? '支线'}`, summary: `港口第${rank ?? '支线'}幕摘要。`, caption: '', rank, phase,
});
const play = (index: number, original?: OverviewNode): StoryCase => ({
  link: {
    index,
    kind: original ? 'match' : 'unknown',
    original,
    reason: '',
    play: { id: `play:p-${index}`, title: `经历${index}`, summary: `港口经历${index}。`, caption: '' },
  },
  excerpt: `回复 #${index}「港口经历${index}。」`,
});
const row = (id: string, extra: Partial<OriginalEvent> = {}): OriginalEvent => ({
  id, title: `幕${id}`, summary: `灯塔第${id}幕事件。`, source: '港志 · #1 · 第 1 段',
  tick: tick(1, 9), timeNote: '日期 · AI 推定　时刻 · 自动补时', ...extra,
});

describe('M2 alignment lookahead, overview cache, and typed story edges', () => {
  it('candidateIndex hides next/pending when lookahead is absent/0 and exposes exact next-first window when > 0', () => {
    const s1 = scene(1, 'before');
    const s2 = scene(2, 'done');
    const s3 = scene(3, 'next');
    const s4 = scene(4, 'pending');
    const s5 = scene(5, 'pending');
    const side = scene(undefined, undefined, 'ref:side-1');
    const base: StoryContext = {
      original: [s5, side, s3, s1, s4, s2],
      causes: [],
      played: [play(1), play(2, s2)],
    };

    const pickIds = (lookahead?: number) => candidateIndex({ ...base, lookahead }).choose([0], [], false, []).map(n => n.id);
    expect(pickIds(undefined)).toEqual(['ref:s-1', 'ref:s-2', 'ref:side-1']);
    expect(pickIds(0)).toEqual(['ref:s-1', 'ref:s-2', 'ref:side-1']);
    expect(pickIds(-2)).toEqual(['ref:s-1', 'ref:s-2', 'ref:side-1']);
    // lookahead=2 exposes rank 3 (next) and rank 4 (pending), excludes rank 5
    expect(pickIds(2)).toEqual(['ref:s-1', 'ref:s-2', 'ref:s-3', 'ref:s-4', 'ref:side-1']);
    // bounds upper[0] uses extended order.at(-1).rank (clamped by anchor rank 2 + overlap 1)
    expect(candidateIndex({ ...base, lookahead: 0 }).bounds(0)).toEqual({ minRank: undefined, maxRank: 2 });
    expect(candidateIndex({ ...base, lookahead: 2 }).bounds(0)).toEqual({ minRank: undefined, maxRank: 3 });

    // Anchor at extended rank 4 caps at 4 (not 5) when lookahead=2
    const anchored = { ...base, lookahead: 2, played: [play(1), play(2, s4)] };
    expect(candidateIndex(anchored).bounds(0)).toEqual({ minRank: undefined, maxRank: 4 });

    // Multiple next scenes (out of rank order) still beat earlier pending scenes
    const lateNext = scene(5, 'next', 'ref:late-next');
    const earlyPending = scene(3, 'pending', 'ref:early-pending');
    const midNext = scene(4, 'next', 'ref:mid-next');
    const multi: StoryContext = { original: [s1, earlyPending, lateNext, midNext], causes: [], played: [play(1)], lookahead: 2 };
    expect(candidateIndex(multi).choose([0], [], false, []).map(n => n.id)).toEqual(['ref:s-1', 'ref:mid-next', 'ref:late-next']);
  });

  it('prepareReview forwards alignmentLookahead (default 2, overridable to 0) while reviewContext defaults to undefined', async () => {
    const { engine, host, model } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()!;
    const rows = ['1', '2', '3', '4', '5'].map(id => row(id));
    const order: OriginalOrder = { version: 1, ids: rows.map(r => r.id), startId: '2' };
    await engine.setOriginalLine(rows, c, undefined, order);

    const quote = '巡逻艇驶出北港。';
    model.on('evaluate', i => i.candidate === quote, { occurrences: [occ('o1', '出港巡逻', quote)] });
    host.addUser('准备出发。');
    model.draft(quote);
    expect(await engine.runOperation('normal')).toBe(true);

    const openView = () => {
      const { pack, current } = timelineData(engine);
      const data = buildOverview(pack, current, 'compare');
      engine.alignmentMarks(data);
      return data;
    };
    const data = openView();
    // reviewContext without explicit lookahead preserves legacy undefined
    expect(reviewContext(engine, data, reviewSnapshot(engine, data)).context.lookahead).toBeUndefined();

    const seen: string[][] = [];
    const conn: ReviewConnection = {
      models: () => [{ id: 'm', label: 'mock' }],
      preferred: 'm',
      async open() {
        return {
          async send(messages) {
            const payload = JSON.parse(messages[1].content);
            seen.push(payload.originals.map((o: any) => o.title));
            return JSON.stringify({ results: [{ play: 1, kind: 'aside', ref: null, playQuote: '巡逻艇驶出北港', originalQuote: '', reason: '本局独立巡逻插曲，未触发原作主线' }] });
          },
          close() {},
        };
      },
    };

    // Default lookahead = 2 -> rank 1 (before), rank 2 (next), rank 3 (pending); excludes 4 & 5
    await engine.reviewAlignment(data, conn).run('m', new AbortController().signal, () => {});
    expect(seen).toEqual([['幕1', '幕2', '幕3']]);

    // Explicit alignmentLookahead = 0 -> rank 1 only
    seen.length = 0;
    await engine.reviewAlignment(openView(), conn).undo();
    (engine.settings as { alignmentLookahead?: number }).alignmentLookahead = 0;
    await engine.reviewAlignment(openView(), conn).run('m', new AbortController().signal, () => {});
    expect(seen).toEqual([['幕1']]);
  });

  it('alignmentReminder caches OverviewData across repeated calls and invalidates on originalVersion/alignmentVersion/startId changes', async () => {
    const { engine, host, model } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()!;
    await engine.setOriginalLine([row('1'), row('2')], c, undefined, { version: 1, ids: ['1', '2'], startId: '1' });

    const quote = '灯塔守望者折断了信号杖。';
    model.on('evaluate', i => i.candidate === quote, { occurrences: [occ('o1', '信号受损', quote)] });
    host.addUser('检查灯塔。');
    model.draft(quote);
    expect(await engine.runOperation('normal')).toBe(true);

    const { pack, current } = timelineData(engine);
    const view = buildOverview(pack, current, 'compare');
    engine.alignmentMarks(view);
    const playId = view.lanes.find(l => l.id === 'play')!.nodes[0].id;
    await engine.saveAlignmentMark({ playId, kind: 'aside', impact: '灯塔信号杖已折断，改由钟声报信。' }, view, true);

    const buildSpy = vi.spyOn(overviewModel, 'buildOverview');
    const readSpy = vi.spyOn(alignmentMarks, 'readAlignmentMarks');

    const r1 = alignmentReminder(engine, '灯塔信号还能用吗？', ['灯塔']);
    const afterFirst = buildSpy.mock.calls.length;
    const r2 = alignmentReminder(engine, '今晚灯塔怎么报信？', ['灯塔']);
    const afterSecond = buildSpy.mock.calls.length;

    expect(r1).toContain('灯塔信号杖已折断');
    expect(r2).toContain('灯塔信号杖已折断');
    // Same OverviewData reference passed to readAlignmentMarks (alignment-marks WeakMap hits)
    expect(readSpy.mock.calls[0][1]).toBe(readSpy.mock.calls[1][1]);
    // Second call skips alignmentReminder's own buildOverview (only readAlignmentMarks' internal endpoint check runs)
    expect(afterSecond - afterFirst).toBe(afterFirst - 1);

    // Changing originalVersion invalidates the cache
    c.originalVersion = (c.originalVersion ?? 0) + 1;
    alignmentReminder(engine, '灯塔信号如何？', ['灯塔']);
    expect(readSpy.mock.calls[2][1]).not.toBe(readSpy.mock.calls[1][1]);
    expect(buildSpy.mock.calls.length - afterSecond).toBe(afterFirst);

    // Changing alignmentVersion invalidates the cache
    c.alignmentVersion = (c.alignmentVersion ?? 0) + 1;
    alignmentReminder(engine, '灯塔信号如何？', ['灯塔']);
    expect(readSpy.mock.calls[3][1]).not.toBe(readSpy.mock.calls[2][1]);

    // Changing originalOrder.startId invalidates the cache
    c.originalOrder!.startId = '2';
    alignmentReminder(engine, '灯塔信号如何？', ['灯塔']);
    expect(readSpy.mock.calls[4][1]).not.toBe(readSpy.mock.calls[3][1]);
  });

  it('packOverview preserves typed originalEdges without breaking legacy causeId enables edges', () => {
    const a = row('a');
    const b = row('b', { causeId: 'a', causeNote: '旧前因' });
    const c = row('c', { causeId: 'b', causeNote: '保留旧前因' });
    const d = row('d');
    const fic = row('f', { story: { kind: 'fiction', reason: '画中故事' } });
    const rows = new Map([a, b, c, d, fic].map(r => [r.id, r]));
    const g = { nodes: [], edges: [], nowTick: 0, arcs: [] };

    // Without originalEdges: legacy causeId stays plain { kind: 'enables', note }
    const legacy = packOverview(g, rows);
    expect(legacy.edges).toEqual([
      { from: 'ref:a', to: 'ref:b', kind: 'enables', note: '旧前因' },
      { from: 'ref:b', to: 'ref:c', kind: 'enables', note: '保留旧前因' },
    ]);
    expect('relation' in legacy.edges[0]).toBe(false);

    // With originalEdges: overrides covered (a -> b), keeps uncovered (b -> c), preserves all 6 relations & filters invalid/cross-world/self/dup
    const typed = packOverview(g, rows, undefined, [
      { from: 'a', to: 'b', relation: 'requires', note: '必须先启航' },
      { from: 'a', to: 'b', relation: 'requires', note: '重复应忽略' },
      { from: 'a', to: 'c', relation: 'precedes' },
      { from: 'a', to: 'd', relation: 'causes', note: '直接引发' },
      { from: 'b', to: 'd', relation: 'depends_on' },
      { from: 'c', to: 'd', relation: 'motivates', note: '推动动机' },
      { from: 'd', to: 'a', relation: 'may_affect', note: '潜在回响' },
      { from: 'a', to: 'a', relation: 'causes' },
      { from: 'a', to: 'f', relation: 'causes' },
      { from: 'missing', to: 'b', relation: 'requires' },
      { from: 'a', to: 'd', relation: 'bogus' as any },
    ]);
    expect(typed.edges).toEqual([
      { from: 'ref:a', to: 'ref:b', kind: 'enables', relation: 'requires', note: '必须先启航' },
      { from: 'ref:a', to: 'ref:c', kind: 'enables', relation: 'precedes' },
      { from: 'ref:a', to: 'ref:d', kind: 'enables', relation: 'causes', note: '直接引发' },
      { from: 'ref:b', to: 'ref:d', kind: 'enables', relation: 'depends_on' },
      { from: 'ref:c', to: 'ref:d', kind: 'enables', relation: 'motivates', note: '推动动机' },
      { from: 'ref:d', to: 'ref:a', kind: 'enables', relation: 'may_affect', note: '潜在回响' },
      { from: 'ref:b', to: 'ref:c', kind: 'enables', note: '保留旧前因' },
    ]);

    // buildOverview keeps relation on pack/current edges
    const packG = {
      nodes: [
        { id: 'p1', title: '1', tick: 10, when: 'D0', lane: 'HARD' as const, summary: '' },
        { id: 'p2', title: '2', tick: 20, when: 'D0', lane: 'HARD' as const, summary: '' },
      ],
      edges: [{ from: 'p1', to: 'p2', kind: 'enables', relation: 'causes' as const, note: '因' } as any],
      nowTick: 30,
      arcs: [],
    };
    const built = buildOverview(packG, null, 'pack');
    expect(built.edges).toEqual([{ from: 'pack:p1', to: 'pack:p2', kind: 'enables', relation: 'causes', note: '因' }]);
  });
});
