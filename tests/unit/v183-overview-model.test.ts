import { describe, expect, it } from 'vitest';
import type { OriginalEvent, OriginalOrder } from '../../src/core/runtime/types';
import type { GNode, GraphData } from '../../src/core/ui/graph';
import { buildOverview, packOverview, type OverviewData } from '../../src/core/ui/overview-model';
import { timelineData } from '../../src/core/ui/timeline';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { makeEngine, occ, tick } from './fake';

const graph = (nodes: GNode[] = [], edges: GraphData['edges'] = []): GraphData => ({ nodes, edges, nowTick: 1900, arcs: [] });
const event = (id: string, data: Partial<GNode> = {}): GNode => ({
  id, title: id, tick: 120, when: 'D0 02:00', lane: 'FREE', summary: '未发生的原作结果', ...data,
});
const row = (id: string, data: Partial<OriginalEvent> = {}): OriginalEvent => ({
  id, title: id, tick: tick(78, 16, 5), timeNote: '日期 · AI 推定　时刻 · 自动补时',
  source: '旧港 · #4 · 第 2 段', summary: '原作参考（原作进程·本章起点）\n未发生的原作情节', ...data,
});
const all = (data: OverviewData) => data.lanes.flatMap(l => l.nodes);
const lane = (data: OverviewData, id: string) => data.lanes.find(l => l.id === id)!.nodes;

describe('全线总览', () => {
  it('retains references outside the calendar, all explicit causes and the saved order without making guesses into dates', async () => {
    const { engine, host, model } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: 120, mode: 'new' });
    await engine.reconcile('test', { allowModel: false });
    const c = engine.campaign()!;
    const rows = [
      row('回程', { tick: 1, causeId: '启航', causeNote: '航程结束' }),
      row('庆典', { timeNote: '日期 · 原文　时刻 · AI 推定', causeId: '启航' }),
      row('前史', { summary: '当年的风波' }),
      row('旧账', { timeNote: '日期 · 原文时距推定　时刻 · 推定' }),
      row('启航', { timeNote: '日期 · 开场对齐推定　时刻 · 原文', causeId: '支线 · 交付' }),
      row('支线 · 交付', { causeId: '前史' }),
      row('访客', { summary: '原作参考（原作进程·本章伴星第 1 幕）\n远行' }),
      row('相遇', { causeId: '缺失' }),
      row('晚宴', { timeNote: '日期 · 手动修改　时刻 · 原文' }),
      row('邻居', { summary: '船边的年轻人', causeId: '邻居' }),
    ];
    const order: OriginalOrder = { version: 1, ids: ['相遇', '启航', '回程'], startId: '启航' };
    await engine.setOriginalLine(rows, c, undefined, order);
    const before = JSON.stringify(c), saves = host.saves, calls = model.calls.length;
    const { pack, current } = timelineData(engine);
    expect(pack!.nodes.map(n => n.id)).toEqual(['庆典', '晚宴']);
    const data = buildOverview(pack, current, 'pack');
    expect(lane(data, 'order')).toMatchObject([
      { originalId: '相遇', phase: 'before', rank: 1, chapter: '旧港 · #4', caption: '第 1 幕' },
      { originalId: '启航', phase: 'next', rank: 2, caption: '第 2 幕 · 16:05' },
      { originalId: '回程', phase: 'pending', rank: 3, caption: '第 3 幕' },
    ]);
    expect(lane(data, 'fixed').map(n => n.caption)).toEqual(['D78', 'D78 16:05']);
    expect(lane(data, 'history').map(n => n.title)).toEqual(['前史', '旧账']);
    expect(lane(data, 'side').map(n => n.title)).toEqual(['支线 · 交付']);
    expect(lane(data, 'character').map(n => n.title)).toEqual(['访客']);
    expect(lane(data, 'extra')).toMatchObject([{ title: '邻居', caption: '日期未定' }]);
    expect(all(data).map(n => n.originalId).sort()).toEqual(rows.map(r => r.id).sort());
    expect(data.edges).toHaveLength(4);
    expect(data.edges).toContainEqual({ from: 'ref:启航', to: 'ref:回程', kind: 'enables', note: '航程结束' });
    expect(data.edges).toContainEqual(expect.objectContaining({ from: 'ref:支线 · 交付', to: 'ref:启航' }));
    expect(buildOverview(pack, current, 'current')).toEqual({ lanes: [], edges: [] });
    expect(JSON.stringify(c)).toBe(before);
    expect(host.saves).toBe(saves);
    expect(model.calls).toHaveLength(calls);
    await engine.setOriginalOrder(null, c);
    const calendar = buildOverview(timelineData(engine).pack, null, 'pack');
    expect(all(calendar)).toHaveLength(rows.length);
    expect(all(calendar).some(n => n.rank)).toBe(false);
    expect(calendar.edges).toEqual(data.edges);
    expect(all(calendar).find(n => n.title === '回程')!.caption).toBe('日期未定');
  });

  it('keeps legacy pack arcs and all types of declared edges, including across tracks', () => {
    const pack = graph([
      event('one', { lane: 'HARD', arc: 'a' }), event('two', { lane: 'SOFT' }), event('three', { tick: -Infinity }),
    ], [
      { from: 'one', to: 'two', kind: 'motivates', note: '前因' },
      { from: 'two', to: 'three', kind: 'related' },
      { from: 'missing', to: 'two', kind: 'enables' },
    ]);
    pack.arcs.push({ id: 'a', title: '第一章' });
    const data = buildOverview(pack, null, 'compare');
    expect(data.lanes.map(l => l.id)).toEqual(['HARD', 'SOFT', 'FREE']);
    expect(all(data)[0]).toMatchObject({ title: 'one', chapter: '第一章' });
    expect(all(data).some(n => n.originalId)).toBe(false);
    expect(data.edges).toEqual([
      { from: 'pack:one', to: 'pack:two', kind: 'motivates', note: '前因' },
      { from: 'pack:two', to: 'pack:three', kind: 'related' },
    ]);
    expect(buildOverview(null, null, 'compare')).toEqual({ lanes: [], edges: [] });
  });

  it('keeps independently authored IDs distinct across three sources and avoids sorting on inferred clock times', () => {
    const pack = graph([event('a')]);
    const fixed = (id: string, day: number, hour: number) =>
      row(id, { timeNote: '日期 · 原文　时刻 · AI 推定', tick: tick(day, hour) });
    const refs = [fixed('a', 2, 20), fixed('b', 2, 1), fixed('c', 1, 14)];
    pack.overview = packOverview(pack, new Map(refs.map(r => [r.id, r])));
    const current = graph([event('a', { lane: 'RUNTIME', summary: '相遇' })]);
    const data = buildOverview(pack, current, 'compare');
    expect(lane(data, 'fixed').map(n => [n.title, n.caption])).toEqual([['c', 'D1'], ['a', 'D2'], ['b', 'D2']]);
    expect(new Set(all(data).map(n => n.id)).size).toBe(5);
    expect(data.edges).toEqual([]);
  });

  it('supports an order-only graph, retaining all ranks without inventing cause IDs for repeated titles', () => {
    const pack = graph();
    pack.order = { start: 1, at: 3, scenes: ['甲', '乙', '乙', '丙', '丁'].map((title, i) =>
      ({ title, summary: '', source: '第二章', cause: i === 1 ? '甲' : i === 3 ? '乙' : undefined })) };
    const data = buildOverview(pack, null, 'pack');
    expect(all(data).map(n => n.phase)).toEqual(['before', 'done', 'done', 'next', 'pending']);
    expect(all(data).map(n => n.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(all(data)[3].summary).toContain('前因参考 · 乙');
    expect(data.edges).toEqual([{ from: 'scene:0', to: 'scene:1', kind: 'enables' }]);
    pack.order.at = 5;
    expect(all(buildOverview(pack, null, 'pack')).some(n => n.phase === 'next')).toBe(false);
  });

  it('keeps real accounts, the actual date and causal links on the play side without copying plans, author fields or ledger details', () => {
    const pack = graph([event('gate'), event('port')], [{ from: 'gate', to: 'port', kind: 'enables' }]);
    const current = graph([
      event('gate', { status: 'diverged', detail: ['私密备注'], required: '原作条件', account: '提前开门',
        actual: { tick: 1800, tickHi: 1800, when: 'D1 06:00', short: 'D1 06:00' } }),
      event('port', { status: 'occurred' }),
      event('hidden', { status: 'future', masked: true }), event('gone', { status: 'omitted' }),
      event('hidden runtime', { lane: 'RUNTIME', masked: true, summary: '私密编号' }),
      event('wait', { status: 'pending' }), event('elapsed', { status: 'unresolved' }),
      event('boat', { lane: 'RUNTIME', summary: '出海', detail: ['私密说明'], members: ['私密编号'], tick: 1890 }),
      event('island', { lane: 'RUNTIME', summary: '远方来信', origin: 'offscreen', tick: 1650 }),
      event('past', { lane: 'RUNTIME', summary: '过去', tick: 1900, origin: 'bootstrap', when: 'D1 12:00 之前某时（时间不详）', short: 'D1 12:00' }),
    ], [...pack.edges, { from: 'gate', to: 'boat', kind: 'cause' }, { from: 'gone', to: 'boat', kind: 'cause' }]);
    const before = JSON.stringify([pack, current]);
    const view = buildOverview(pack, current, 'current');
    expect(view.lanes.every(l => l.side === 'current')).toBe(true);
    expect(all(view)).toHaveLength(5);
    expect(lane(view, 'play')).toMatchObject([
      { id: 'play:port', summary: '' },
      { id: 'play:gate', summary: '提前开门', chapter: 'D1', caption: 'D1 06:00' },
      { id: 'play:boat', summary: '出海', now: true },
    ]);
    expect(lane(view, 'bootstrap')[0]).toMatchObject({ chapter: '时间不详', caption: 'D1 12:00 之前某时（时间不详）' });
    expect(JSON.stringify(view)).not.toMatch(/原作|私密|elapsed|gone|hidden|wait/);
    expect(view.edges).toEqual([{ from: 'play:gate', to: 'play:boat', kind: 'cause' }]);
    const compare = buildOverview(pack, current, 'compare');
    expect(new Set(all(compare).map(n => n.id)).size).toBe(7);
    expect(compare.edges.map(e => e.kind)).toEqual(['enables', 'cause']);
    expect(JSON.stringify([pack, current])).toBe(before);
  });

  it('ties a completed step only to its selected direct occurrence, even when grouped, and removes the link after a swipe', async () => {
    const { engine, host, model } = makeEngine();
    await engine.bind(chatOnlyWorld(), { startTick: tick(12, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const first = row('钟楼开门', { summary: '旧钟楼的铜门开启，暗道显露。' });
    const next = row('送信');
    await engine.setOriginalLine([first, next], engine.campaign()!, undefined, { version: 1, ids: [first.id, next.id], startId: first.id });
    const quote = '铜门向内敞开，露出一条地下暗道。';
    const second = '风吹过钟楼。';
    model.on('evaluate', input => input.candidate === quote + second, input => ({
      occurrences: [occ('o1', '门扉敞开', quote), occ('o2', '钟楼开门', second)],
      step_enactments: [{ step_id: input.plan_steps[0].step_id, occurrence_ref: 'o1', quote }],
    }));
    host.addUser('我用钥匙打开旧钟楼的门。');
    model.draft(quote + second);
    expect(await engine.runOperation('normal')).toBe(true);
    const read = (mode: 'pack' | 'current' | 'compare' = 'compare') => {
      const { pack, current } = timelineData(engine);
      return buildOverview(pack, current, mode);
    };
    const data = read();
    expect(lane(data, 'order').map(n => n.phase)).toEqual(['done', 'next']);
    expect(data.edges).toMatchObject([{ from: 'ref:钟楼开门', to: all(data).find(n => n.title === '门扉敞开')!.id, kind: 'enacted' }]);
    expect(read('pack').edges).toEqual([]);
    expect(read('current').edges).toEqual([]);
    model.on('digest', null, { groups: [{ member_ids: ['e1', 'e2'], title: '当晚', summary: '两件事' }] }, true);
    expect(await engine.digestEvents()).toMatchObject({ events: 2 });
    expect(read().edges).toMatchObject([{ kind: 'enacted', to: expect.stringMatching(/^play:digest:/) }]);
    model.draft('铜门纹丝不动。');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(read().edges).toEqual([]);
    expect(lane(read(), 'order')[0].phase).toBe('next');
  });
});
