import { describe, expect, it } from 'vitest';
import type { AlignmentMark } from '../../src/core/runtime/alignment-marks';
import {
  countLocalGuesses,
  originalLinks,
  projectedTracks,
  sequenceGuides,
} from '../../src/core/ui/comparison-projection';
import {
  filterOrderFlow,
  hasOrderFlow,
  orderFlowDetails,
  orderFlowLayout,
  orderFlowTracks,
  shouldPreferOrderFlow,
  type OrderFlowEdge,
  type OrderFlowNode,
} from '../../src/core/ui/comparison-order-flow';
import type { GNode, GraphData } from '../../src/core/ui/graph';
import type { OverviewEdge, OverviewNode } from '../../src/core/ui/overview-model';

function makeOrderFixture(opts?: {
  sceneCount?: number;
  fixedCount?: number;
  start?: number;
  at?: number;
  withSideLane?: boolean;
  extraEdges?: OverviewEdge[];
  chapters?: (i: number) => string | undefined;
}) {
  const sceneCount = opts?.sceneCount ?? 12;
  const fixedCount = opts?.fixedCount ?? 2;
  const start = opts?.start ?? 2;
  const at = opts?.at ?? 5;

  const scenes: OverviewNode[] = Array.from({ length: sceneCount }, (_, i) => ({
    id: `ref:s${i + 1}`,
    rank: i + 1,
    phase: i < start ? 'before' : i < at ? 'done' : i === at ? 'next' : 'pending',
    caption: `第 ${i + 1} 幕`,
    title: `序章事件${i + 1}`,
    summary: `第${i + 1}幕原作摘要`,
    source: `档案卷${i + 1}`,
    ...(opts?.chapters ? { chapter: opts.chapters(i) } : {}),
  }));

  // Distinct shared phrases for 0-cost local guess matching on scenes[0] & scenes[1] (phase: before)
  if (scenes[0]) {
    scenes[0].title = '鸢尾在风车码头转交铜牌';
    scenes[0].summary = '巡夜人在风车码头等候，鸢尾向他转交一枚铜牌。';
  }
  if (scenes[1]) {
    scenes[1].title = '钟楼暗室解开密文账册';
    scenes[1].summary = '书记官在钟楼暗室打开密文账册，核对走私船名录。';
  }

  const fixed: GNode[] = Array.from({ length: fixedCount }, (_, i) => ({
    id: `day${i}`,
    title: `固定日程${i}`,
    lane: 'FREE',
    tick: 60 * i,
    when: `D0 0${i}:00`,
    summary: `固定日期事件${i}`,
  }));

  const lanes = [
    { side: 'pack' as const, id: 'order', title: '原作顺位', nodes: scenes },
    ...(fixedCount
      ? [
          {
            side: 'pack' as const,
            id: 'fixed',
            title: '固定日期',
            nodes: fixed.map((n) => ({ ...n, caption: n.when, id: 'ref:' + n.id })),
          },
        ]
      : []),
    ...(opts?.withSideLane === false
      ? []
      : [
          {
            side: 'pack' as const,
            id: 'side',
            title: '支线',
            nodes: [
              {
                id: 'ref:side1',
                caption: '日期未定',
                title: '古堡逸闻支线',
                summary: '不应进入主线顺位泳道的支线',
              },
            ],
          },
        ]),
  ];

  const pack: GraphData = {
    nodes: fixed,
    edges: fixedCount >= 2 ? [{ from: 'day0', to: 'day1', kind: 'enables' }] : [],
    arcs: [],
    nowTick: 600,
    order: {
      start,
      at,
      scenes: scenes.map((s) => ({
        id: s.id,
        rank: s.rank!,
        title: s.title,
        summary: s.summary,
        source: s.source!,
        ...(s.chapter ? { chapter: s.chapter } : {}),
      })),
    },
    overview: {
      lanes,
      edges: [
        ...(opts?.extraEdges ?? [
          { from: 'ref:s3', to: 'ref:s4', kind: 'enables', note: 'AI 推定因果 · 巡夜线索' },
          { from: 'ref:s4', to: 'ref:s6', kind: 'enables', note: '手动指定前因 · 证据链' },
        ]),
      ],
      enactedGroups: [],
    },
  };

  const playNode = (id: string, tick: number, title: string, summary: string): GNode => ({
    id,
    title,
    summary,
    tick,
    when: `D1 0${Math.floor(tick / 60)}:${String(tick % 60).padStart(2, '0')}`,
    lane: 'RUNTIME',
  });

  const current: GraphData = {
    arcs: [],
    nowTick: 600,
    nodes: [
      playNode('p_port', 100, '风车码头，鸢尾转交铜牌', '鸢尾来到风车码头，找到巡夜人，亲手转交了铜牌。'),
      playNode('p_bell', 140, '钟楼暗室核对密文账册', '书记官在钟楼暗室解开密文账册，查清走私船名录。'),
      {
        ...playNode('p_s3', 200, '本局港口盘查', '主角提前识破巡夜人的暗号。'),
        refs: [{ id: 'ent:iris', name: '鸢尾船长', type: 'Person', kind: 'Actor' }],
      },
      playNode('p_s4', 260, '本局灰塔对峙', '双方在灰塔门前爆发冲突。'),
      { ...playNode('p_wip', 320, '进行中的草稿', '尚未落定'), inProgress: true },
    ],
    edges: [{ from: 'p_s3', to: 'p_s4', kind: 'cause' }],
  };

  const marks: AlignmentMark[] = [
    { playId: 'play:p_s3', originalId: 'ref:s3', kind: 'partial', aiReason: '提前识破暗号', impact: '避免埋伏' },
    { playId: 'play:p_s4', originalId: 'ref:s4', kind: 'diverged', impact: '灰塔谈判破裂' },
  ];

  return { pack, current, marks, scenes };
}

describe('comparison-projection: 0 费用本地推测开关与反污染铁律', () => {
  it('默认关闭本地推测以保持向后兼容，countLocalGuesses 准确统计可用本地推测条数', () => {
    const { pack, current, marks } = makeOrderFixture();
    const snapshot = structuredClone({ pack, current, marks });

    const count = countLocalGuesses(pack, current, () => marks);
    expect(count).toBeGreaterThanOrEqual(1);

    const [aboveDefault] = projectedTracks(pack, current, () => marks);
    expect(aboveDefault.nodes.some((n) => n.projection?.kind === 'guess')).toBe(false);
    expect(aboveDefault.nodes.filter((n) => n.projection).map((n) => n.projection!.originalId)).toEqual([
      'ref:s3',
      'ref:s4',
    ]);

    // Traditional pack without order has 0 guesses
    const traditional: GraphData = { nodes: pack.nodes, edges: [], arcs: [], nowTick: 100 };
    expect(countLocalGuesses(traditional, current)).toBe(0);
    expect({ pack, current, marks }).toEqual(snapshot);
  });

  it('开启 includeGuesses=true 时投射本地推测节点，带显眼 0 费用文案与双向 paired，且不污染输入', () => {
    const { pack, current, marks } = makeOrderFixture();
    const snapshot = structuredClone({ pack, current, marks });

    const [above, below] = projectedTracks(pack, current, () => marks, true);
    const guesses = above.nodes.filter((n) => n.projection?.kind === 'guess');
    expect(guesses.length).toBe(countLocalGuesses(pack, current, () => marks));
    expect(guesses.length).toBeGreaterThanOrEqual(1);

    for (const g of guesses) {
      expect(g.projection?.guess).toBe(true);
      expect(g.projection?.label).toBe('本地推测 · 推测对应');
      expect(g.short).toBe('本地推测 · 借本局时间');
      expect(g.when).toContain('本地免费推测（0 费用，未经 AI 核实）');
      expect(g.paired?.length).toBe(1);
      const peer = below.nodes.find((n) => n.id === g.paired![0]);
      expect(peer).toBeDefined();
      expect(peer?.inProgress).not.toBe(true);
      expect(peer?.paired).toContain(g.id);
    }

    expect({ pack, current, marks }).toEqual(snapshot);
  });

  it('反污染铁律：本地推测节点绝不参与 originalLinks 因果连线或 sequenceGuides 顺位虚线', () => {
    const { pack, current, marks } = makeOrderFixture({
      extraEdges: [
        // guess -> guess
        { from: 'ref:s1', to: 'ref:s2', kind: 'enables', note: '推测间前因' },
        // fixed -> guess
        { from: 'ref:day0', to: 'ref:s1', kind: 'enables', note: '固定到推测' },
        // guess -> verified
        { from: 'ref:s2', to: 'ref:s3', kind: 'enables', note: '推测到已核实' },
        // verified -> verified (should remain!)
        { from: 'ref:s3', to: 'ref:s4', kind: 'enables', note: 'AI 推定因果 · 合法边' },
      ],
    });

    const [above] = projectedTracks(pack, current, () => marks, true);
    const guessIds = new Set(above.nodes.filter((n) => n.projection?.kind === 'guess').map((n) => n.id));
    expect(guessIds.size).toBeGreaterThanOrEqual(1);

    // No edge in above.edges may touch any guess node
    for (const e of above.edges) {
      expect(guessIds.has(e.from)).toBe(false);
      expect(guessIds.has(e.to)).toBe(false);
    }
    // Verified link ref:s3 -> ref:s4 is preserved
    const refOf = (id: string) => above.nodes.find((n) => n.id === id)?.projection?.originalId || id;
    expect(above.edges.map((e) => [refOf(e.from), refOf(e.to)])).toContainEqual(['ref:s3', 'ref:s4']);

    // Explicitly re-running originalLinks also never adds guess edges
    const beforeLen = above.edges.length;
    originalLinks(above, pack.overview!);
    expect(above.edges).toHaveLength(beforeLen);

    // sequenceGuides never touches any guess node (even if rank 1/2 are guesses and rank 3 is verified)
    const guides = sequenceGuides(above);
    for (const g of guides) {
      expect(guessIds.has(g.from)).toBe(false);
      expect(guessIds.has(g.to)).toBe(false);
    }
  });
});

describe('comparison-order-flow: 检测与默认视图切换判据', () => {
  it('hasOrderFlow 正确识别含主线顺位的设定包（含仅有 pack.order 无 pack.overview 的情况）', () => {
    const { pack } = makeOrderFixture({ sceneCount: 3 });
    expect(hasOrderFlow(pack)).toBe(true);

    const orderOnly: GraphData = { ...pack, overview: undefined };
    expect(hasOrderFlow(orderOnly)).toBe(true);

    const traditional: GraphData = { nodes: pack.nodes, edges: [], arcs: [], nowTick: 0 };
    expect(hasOrderFlow(traditional)).toBe(false);
    expect(hasOrderFlow(null)).toBe(false);
    expect(hasOrderFlow(undefined)).toBe(false);
  });

  it('shouldPreferOrderFlow 仅在主线 >= 5 幕且日历上轨 <= 3 节点时默认首选顺位因果流', () => {
    const sparse = makeOrderFixture({ sceneCount: 274, fixedCount: 2 });
    const [sparseCalTop] = projectedTracks(sparse.pack, { nodes: [], edges: [], arcs: [], nowTick: 0 });
    expect(sparseCalTop.nodes.length).toBe(2);
    expect(shouldPreferOrderFlow(sparse.pack, sparseCalTop)).toBe(true);

    // Rich calendar top (> 3 nodes, e.g. comparison-projection.mjs with 5 fixed + mapped) stays on calendar
    const rich = makeOrderFixture({ sceneCount: 514, fixedCount: 5 });
    const [richCalTop] = projectedTracks(rich.pack, rich.current, () => rich.marks);
    expect(richCalTop.nodes.length).toBeGreaterThan(3);
    expect(shouldPreferOrderFlow(rich.pack, richCalTop)).toBe(false);

    // Tiny ordered pack (< 5 scenes, e.g. worldline-split.mjs with 1 scene) stays on calendar
    const tiny = makeOrderFixture({ sceneCount: 1, fixedCount: 0, start: 0, at: 0 });
    const [tinyCalTop] = projectedTracks(tiny.pack, { nodes: [], edges: [], arcs: [], nowTick: 0 });
    expect(shouldPreferOrderFlow(tiny.pack, tinyCalTop)).toBe(false);

    // Traditional pack stays on calendar
    const traditional: GraphData = { nodes: [], edges: [], arcs: [], nowTick: 0 };
    expect(shouldPreferOrderFlow(traditional, traditional)).toBe(false);
  });
});

describe('comparison-order-flow: orderFlowTracks 数据构建与隔离', () => {
  it('仅展开主线顺位（无独立支线泳道），命名空间隔离，配对优先级正确，且只保留合法主线因果边', () => {
    const { pack, current, marks } = makeOrderFixture({
      sceneCount: 10,
      fixedCount: 2,
      start: 2,
      at: 5,
      withSideLane: true,
      extraEdges: [
        { from: 'ref:s3', to: 'ref:s4', kind: 'enables', note: 'AI 推定因果 · 主线' },
        { from: 'ref:s3', to: 'ref:s4', kind: 'enables', note: '重复边应去重' },
        { from: 'ref:s3', to: 'ref:s3', kind: 'enables', note: '自环应剔除' },
        { from: 'ref:side1', to: 'ref:s4', kind: 'enables', note: '支线跨边应剔除' },
        { from: 'ref:day0', to: 'ref:s4', kind: 'enables', note: '固定日程跨边应剔除' },
        { from: 'ref:s4', to: 'play:p_s4', kind: 'enacted' },
        { from: 'ref:s1', to: 'ref:s9', kind: 'enables', note: '长跨度伏笔' },
      ],
      chapters: (i) => (i < 5 ? '第一章' : '第二章'),
    });
    // Add two marks on the same scene ref:s3: match + diverged -> diverged must win priority
    const multiMarks: AlignmentMark[] = [
      ...marks,
      { playId: 'play:p_s3', originalId: 'ref:s3', kind: 'match', aiReason: '基础对应' },
      { playId: 'play:p_port', originalId: 'ref:s3', kind: 'diverged', impact: '严重改写' },
    ];
    const snapshot = structuredClone({ pack, current, multiMarks });

    const bundle = orderFlowTracks(pack, current, () => multiMarks, false);
    expect(bundle.totalScenes).toBe(10);
    expect(bundle.nextRank).toBe(6);
    expect(bundle.top.nodes).toHaveLength(10);
    // Side-line and fixed-date nodes must NOT appear in upper order-flow track
    expect(bundle.top.nodes.every((n) => n.id.startsWith('order:ref:s'))).toBe(true);
    expect(bundle.top.nodes.some((n) => n.title.includes('古堡逸闻'))).toBe(false);
    expect(bundle.bottom.nodes.every((n) => n.id.startsWith('play:'))).toBe(true);

    // Check orderPhase / orderRank / orderChapter / tick === rank
    const topNodes = bundle.top.nodes as OrderFlowNode[];
    expect(topNodes[0]).toMatchObject({ orderPhase: 'before', orderRank: 1, orderChapter: '第一章', tick: 1 });
    expect(topNodes[2]).toMatchObject({ orderPhase: 'done', orderRank: 3, orderChapter: '第一章', tick: 3 });
    expect(topNodes[5]).toMatchObject({ orderPhase: 'next', orderRank: 6, orderChapter: '第二章', tick: 6 });
    expect(topNodes[9]).toMatchObject({ orderPhase: 'pending', orderRank: 10, orderChapter: '第二章', tick: 10 });

    // Priority check on ref:s3: diverged beats match & partial
    const s3 = topNodes.find((n) => n.id === 'order:ref:s3')!;
    expect(s3.projection?.kind).toBe('diverged');
    expect(s3.paired).toEqual(['play:p_port', 'play:p_s3']);
    expect(bundle.bottom.nodes.find((n) => n.id === 'play:p_s3')?.paired).toContain('order:ref:s3');

    // Only genuine main-order enables edges survive (deduped, no self-loop, no side/fixed/enacted)
    expect(bundle.causalEdges).toBe(2);
    expect(bundle.top.edges.map((e) => [e.from, e.to])).toEqual([
      ['order:ref:s3', 'order:ref:s4'],
      ['order:ref:s1', 'order:ref:s9'],
    ]);
    expect(bundle.guessPairs).toBe(0);
    expect(bundle.verifiedPairs).toBe(3);
    expect({ pack, current, multiMarks }).toEqual(snapshot);
  });

  it('支持仅含 pack.order 无 pack.overview、空本局记录以及 includeGuesses=true 本地推测开关', () => {
    const { pack, current, marks } = makeOrderFixture({ sceneCount: 8, start: 2, at: 5 });

    // 1) pack.order only without pack.overview
    const orderOnly: GraphData = { ...pack, overview: undefined };
    const bOrderOnly = orderFlowTracks(orderOnly, { nodes: [], edges: [], arcs: [], nowTick: 0 });
    expect(bOrderOnly.totalScenes).toBe(8);
    expect(bOrderOnly.top.nodes).toHaveLength(8);
    expect(bOrderOnly.bottom.nodes).toHaveLength(0);
    expect(bOrderOnly.nextRank).toBe(6);

    // 2) includeGuesses = true surfaces guess pairs without adding causal edges
    const bNoGuess = orderFlowTracks(pack, current, () => marks, false);
    const bGuess = orderFlowTracks(pack, current, () => marks, true);
    expect(bNoGuess.guessPairs).toBe(0);
    expect(bGuess.guessPairs).toBeGreaterThanOrEqual(1);
    expect(bGuess.causalEdges).toBe(bNoGuess.causalEdges);

    const guessedNode = bGuess.top.nodes.find((n) => n.projection?.kind === 'guess');
    expect(guessedNode).toBeDefined();
    expect(guessedNode?.projection?.guess).toBe(true);
    expect(guessedNode?.projection?.label).toBe('本地推测 · 推测对应');
    expect(guessedNode?.when).toContain('本地免费推测（0 费用，未经 AI 核实）');
    expect(guessedNode?.paired?.length).toBeGreaterThanOrEqual(1);

    // 3) When all scenes are done (at === sceneCount), nextRank === totalScenes + 1
    const finished = makeOrderFixture({ sceneCount: 6, start: 0, at: 6 });
    const bDone = orderFlowTracks(finished.pack, { nodes: [], edges: [], arcs: [], nowTick: 0 });
    expect(bDone.nextRank).toBe(7);
  });
});

describe('comparison-order-flow: filterOrderFlow 搜索过滤', () => {
  it('支持精确幕号、标题/摘要/章节/来源/配对影响及下轨文本搜索，双向保留配对并裁剪无关边', () => {
    const { pack, current, marks } = makeOrderFixture({
      sceneCount: 15,
      chapters: (i) => (i < 6 ? '迷雾港' : '灰塔篇'),
      extraEdges: [
        { from: 'ref:s3', to: 'ref:s4', kind: 'enables' },
        { from: 'ref:s4', to: 'ref:s12', kind: 'enables' },
      ],
    });
    // Put "第12幕" text in scene 2's summary to verify exact rank search doesn't false-match text mentions
    pack.overview!.lanes[0].nodes[1].summary = '此处提前预告第12幕伏笔';
    const bundle = orderFlowTracks(pack, current, () => marks, false);
    const snapshot = structuredClone(bundle);

    // Exact rank search ("第3幕" and "第 3 幕")
    const byRankCompact = filterOrderFlow(bundle, '第3幕');
    expect(byRankCompact.top.nodes.map((n) => n.id)).toEqual(['order:ref:s3']);
    expect(byRankCompact.bottom.nodes.map((n) => n.id)).toEqual(['play:p_s3']);
    expect(byRankCompact.top.edges).toEqual([]);

    const byRankSpaced = filterOrderFlow(bundle, '第 12 幕');
    expect(byRankSpaced.top.nodes.map((n) => n.id)).toEqual(['order:ref:s12']);

    // Search by chapter
    const byChapter = filterOrderFlow(bundle, '灰塔篇');
    expect(byChapter.top.nodes).toHaveLength(9);

    // Search by projection impact
    const byImpact = filterOrderFlow(bundle, '灰塔谈判破裂');
    expect(byImpact.top.nodes.map((n) => n.id)).toEqual(['order:ref:s4']);
    expect(byImpact.bottom.nodes.map((n) => n.id)).toEqual(['play:p_s4']);

    // Search by lower play entity ref name -> brings in paired upper scene
    const byPlayRef = filterOrderFlow(bundle, '鸢尾船长');
    expect(byPlayRef.bottom.nodes.map((n) => n.id)).toEqual(['play:p_s3']);
    expect(byPlayRef.top.nodes.map((n) => n.id)).toEqual(['order:ref:s3']);

    // Empty query returns original bundle; non-matching query returns empty safely
    expect(filterOrderFlow(bundle, '   ')).toBe(bundle);
    const empty = filterOrderFlow(bundle, '绝对不存在的关键词XYZ');
    expect(empty.top.nodes).toHaveLength(0);
    expect(empty.bottom.nodes).toHaveLength(0);
    expect(() => orderFlowLayout(empty)).not.toThrow();

    // Non-mutating
    expect(bundle).toEqual(snapshot);
  });
});

describe('comparison-order-flow: orderFlowLayout 2D 有界拓扑布局与大规模性能', () => {
  it('保证正向因果严格从左到右、单列最多 3 行、线性章节 2 行紧凑排布、换章换列、长跨度边标记与独立下轨', () => {
    const { pack, current, marks } = makeOrderFixture({
      sceneCount: 16,
      start: 2,
      at: 6,
      chapters: (i) => (i < 8 ? '第一章' : '第二章'),
      extraEdges: [
        // 1 -> 4 causal fan-out from s1 to s2, s3, s4, s5 (must cap at 3 rows in col 1 and spill s5 to col 2)
        { from: 'ref:s1', to: 'ref:s2', kind: 'enables' },
        { from: 'ref:s1', to: 'ref:s3', kind: 'enables' },
        { from: 'ref:s1', to: 'ref:s4', kind: 'enables' },
        { from: 'ref:s1', to: 'ref:s5', kind: 'enables' },
        // Long-span edge across > 4 ranks and > 2 columns
        { from: 'ref:s1', to: 'ref:s14', kind: 'enables', note: '长跨度伏笔' },
        // Short adjacent edge (should NOT be longSpan and should suppress precedes guide between s9 and s10)
        { from: 'ref:s9', to: 'ref:s10', kind: 'enables' },
      ],
    });

    const bundle = orderFlowTracks(pack, current, () => marks, false);
    const { both, tracks, topLayout, colOf } = orderFlowLayout(bundle, true);
    const [top, bottom] = tracks;

    expect(top).toBe(topLayout);
    expect(top.L.height).toBeLessThanOrEqual(240);
    // Row 0 leaves >= 40px top clearance so top-corridor long-span arcs never touch rank tick text
    expect(Math.min(...top.L.placed.map((p) => p.y))).toBeGreaterThanOrEqual(40);
    // All laneY entries suppressed so graphContent won't print calendar "自由事件" label
    expect(Object.values(top.L.laneY).every(([a, b]) => a === 0 && b === 0)).toBe(true);

    // Every placed card has fixed W=208, x >= 48 (left-routed guides never clip negative X), and max 3 cards per column
    const byCol = new Map<number, typeof top.L.placed>();
    for (const p of top.L.placed) {
      expect(p.w).toBe(208);
      expect(p.inside).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(48);
      const c = colOf.get(p.id)!;
      const arr = byCol.get(c) || [];
      arr.push(p);
      byCol.set(c, arr);
    }
    for (const arr of byCol.values()) {
      expect(arr.length).toBeLessThanOrEqual(3);
    }

    // Causal fan-out from s1 (col 0): s2, s3, s4 stack in col 1 (3 rows); s5 spills to col 2
    expect(colOf.get('order:ref:s1')).toBe(0);
    expect(colOf.get('order:ref:s2')).toBe(1);
    expect(colOf.get('order:ref:s3')).toBe(1);
    expect(colOf.get('order:ref:s4')).toBe(1);
    expect(colOf.get('order:ref:s5')).toBe(2);

    // Chapter switch at s9 (第二章) starts a strictly later column than s8 (第一章)
    expect(colOf.get('order:ref:s9')!).toBeGreaterThan(colOf.get('order:ref:s8')!);

    // Every forward causal edge flows strictly left-to-right: col(to) > col(from)
    for (const e of top.g.edges) {
      expect(colOf.get(e.to)!).toBeGreaterThan(colOf.get(e.from)!);
    }

    // longSpan marked iff spanRanks > 4 && spanCols > 2
    const longEdge = top.g.edges.find((e) => e.from === 'order:ref:s1' && e.to === 'order:ref:s14') as OrderFlowEdge;
    const shortEdge = top.g.edges.find((e) => e.from === 'order:ref:s9' && e.to === 'order:ref:s10') as OrderFlowEdge;
    expect(longEdge.longSpan).toBe(true);
    expect(longEdge.spanRanks).toBe(13);
    expect(shortEdge.longSpan).toBeUndefined();

    // Ticks include "下一幕 · 第 7 幕" and nowX matches exact x of next card
    const nextCard = top.pos.get('order:ref:s7')!;
    expect(top.L.nowX).toBe(nextCard.x);
    expect(top.L.ticks.some((tk) => tk.label === '下一幕 · 第 7 幕' && tk.major)).toBe(true);
    expect(top.L.ticks.some((tk) => tk.label.includes('第二章') && tk.major)).toBe(true);

    // Adjacent precedes guides exist where no direct causal edge connects them, and are omitted where direct edge exists
    const guidePairs = (top.guides || []).map((g) => [g.from, g.to]);
    expect(guidePairs).not.toContainEqual(['order:ref:s1', 'order:ref:s2']);
    expect(guidePairs).not.toContainEqual(['order:ref:s9', 'order:ref:s10']);
    expect(guidePairs).toContainEqual(['order:ref:s10', 'order:ref:s11']);
    expect(both.edges.some((e) => e.kind === 'precedes')).toBe(false);

    // Independent lower layout ticks vs upper rank ticks; unique IDs across both
    expect(bottom.L.placed.length).toBeGreaterThan(0);
    expect(bottom.L.ticks).not.toEqual(top.L.ticks);
    expect(new Set(both.nodes.map((n) => n.id)).size).toBe(both.nodes.length);

    // includeBottom = false yields empty bottom layout
    const noBottom = orderFlowLayout(bundle, false);
    expect(noBottom.tracks[1].L.placed).toHaveLength(0);
  });

  it('纯线性无因果分叉章节按 2 行紧凑排布（单屏 1440px 可见 >= 10 张卡）', () => {
    const { pack, current } = makeOrderFixture({
      sceneCount: 20,
      extraEdges: [],
      chapters: () => '线性卷',
    });
    const bundle = orderFlowTracks(pack, current, undefined, false);
    const { topLayout, colOf } = orderFlowLayout(bundle, false);

    // 20 scenes packed 2 per column = 10 columns (0..9)
    expect(Math.max(...colOf.values())).toBe(9);
    const visibleIn1440 = topLayout.L.placed.filter((p) => p.x < 1440).length;
    expect(visibleIn1440).toBeGreaterThanOrEqual(10);
  });

  it('520 幕大规模顺位与因果网布局在 100ms 内完成、零重叠、零 ID 冲突', () => {
    const extraEdges: OverviewEdge[] = [];
    for (let i = 1; i <= 510; i += 3) {
      extraEdges.push({ from: `ref:s${i}`, to: `ref:s${i + 1}`, kind: 'enables' });
      if (i % 15 === 1 && i + 10 <= 520) {
        extraEdges.push({ from: `ref:s${i}`, to: `ref:s${i + 10}`, kind: 'enables', note: '伏笔回响' });
      }
    }
    const { pack, current } = makeOrderFixture({
      sceneCount: 520,
      fixedCount: 2,
      start: 5,
      at: 42,
      extraEdges,
      chapters: (i) => `第${Math.floor(i / 40) + 1}卷`,
    });
    const bundle = orderFlowTracks(pack, current, undefined, false);

    const t0 = performance.now();
    const { both, topLayout, colOf } = orderFlowLayout(bundle, true);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(topLayout.L.placed).toHaveLength(520);
    expect(topLayout.L.height).toBeLessThanOrEqual(240);
    expect(new Set(both.nodes.map((n) => n.id)).size).toBe(both.nodes.length);

    // Check zero rectangle overlaps & monotonic columns
    const seenCells = new Set<string>();
    for (const p of topLayout.L.placed) {
      const cell = `${p.x}:${p.y}`;
      expect(seenCells.has(cell)).toBe(false);
      seenCells.add(cell);
    }
    for (const e of topLayout.g.edges) {
      expect(colOf.get(e.to)!).toBeGreaterThan(colOf.get(e.from)!);
    }
    // Interval ticks use 10-scene step for > 80 scenes
    expect(topLayout.L.ticks.some((tk) => tk.label === '第 10 幕' || tk.label === '第 20 幕')).toBe(true);
  });
});

describe('comparison-order-flow: orderFlowDetails 顺位导航与因果跳转', () => {
  it('输出上下幕按钮（边界禁用）、前因/后续可点击跳转并严格转义 HTML', () => {
    const { pack, current } = makeOrderFixture({
      sceneCount: 4,
      extraEdges: [
        { from: 'ref:s1', to: 'ref:s2', kind: 'enables', note: 'AI 推定因果 · <script>alert(1)</script>' },
        { from: 'ref:s2', to: 'ref:s4', kind: 'enables', note: '手动指定前因 · 关键决定' },
      ],
    });
    pack.overview!.lanes[0].nodes[0].title = '<b>危险标题</b>';

    const bundle = orderFlowTracks(pack, current, undefined, false);

    // Middle node s2 has both prev/next, cause (s1), and effect (s4)
    const htmlMid = orderFlowDetails(pack, bundle.top, 'order:ref:s2');
    expect(htmlMid).toContain('class="cg-story-nav"');
    expect(htmlMid).toContain('data-related="order:ref:s1"');
    expect(htmlMid).toContain('data-related="order:ref:s3"');
    expect(htmlMid).toContain('data-related="order:ref:s4"');
    expect(htmlMid).toContain('前因 · AI 推定');
    expect(htmlMid).toContain('后续 · 手动');
    expect(htmlMid).toContain('&lt;b&gt;危险标题&lt;/b&gt;');
    expect(htmlMid).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlMid).not.toContain('<script>');

    // First node disables prev; last node disables next
    const htmlFirst = orderFlowDetails(pack, bundle.top, 'order:ref:s1');
    expect(htmlFirst).toContain('<button type="button" disabled>‹ 上一幕</button>');
    expect(htmlFirst).toContain('data-related="order:ref:s2"');

    const htmlLast = orderFlowDetails(pack, bundle.top, 'order:ref:s4');
    expect(htmlLast).toContain('<button type="button" disabled>下一幕 ›</button>');

    // Unknown node returns empty string
    expect(orderFlowDetails(pack, bundle.top, 'order:not-exist')).toBe('');
  });
});
