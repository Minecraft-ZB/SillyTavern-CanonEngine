import { describe, expect, it } from 'vitest';
import {
  buildBalancedAxis,
  buildBalancedComparison,
  CLUSTER_ID_PREFIX,
  CLUSTER_SPAN_PX,
  CLUSTER_THRESHOLD,
  computeExpandWindow,
  isClusterNodeId,
  isNodeInExpandWindow,
  type BalancedComparisonPlan,
} from '../../src/core/ui/comparison-balance';
import { comparisonLayout, layout, timeScale, type GEdge, type GNode, type GraphData } from '../../src/core/ui/graph';

const DAY = 1440;
const YEAR = 365 * DAY;

const makeNode = (id: string, tick: number, extra: Partial<GNode> = {}): GNode => ({
  id,
  title: extra.title ?? id,
  tick,
  lane: extra.lane ?? 'FREE',
  when: extra.when ?? `D${Number.isFinite(tick) ? Math.floor(tick / DAY) : '?'}`,
  summary: extra.summary ?? `summary:${id}`,
  ...extra,
});

const makeTrack = (
  nodes: GNode[],
  edges: GEdge[] = [],
  extra: Partial<GraphData> = {},
): GraphData => ({
  nodes,
  edges,
  nowTick: extra.nowTick !== undefined ? extra.nowTick : 480,
  arcs: [],
  origin: extra.origin !== undefined ? extra.origin : { y: 1096, m: 5, d: 23 },
  ...extra,
});

function build241PlayBurstDataset() {
  const origin = { y: 1096, m: 5, d: 23 };
  // 8 canon events across 7 days; play burst sits between c0 (08:00) and c1 (09:00)
  const packNodes: GNode[] = [
    makeNode('pack:c0', 480, { title: '晨钟集结', lane: 'HARD', paired: ['play:p120', 'play:p200'] }),
    makeNode('pack:c1', 540, { title: '城门开启', lane: 'SOFT' }),
    makeNode('pack:c2', 1 * DAY + 480, { title: '议会宣誓', lane: 'HARD' }),
    makeNode('pack:c3', 2 * DAY + 480, { title: '商队离港', lane: 'FREE' }),
    makeNode('pack:c4', 4 * DAY + 480, { title: '边境烽火', lane: 'HARD' }),
    makeNode('pack:c5', 5 * DAY + 480, { title: '夜袭前哨', lane: 'SOFT' }),
    makeNode('pack:c6', 6 * DAY + 480, { title: '盟约签署', lane: 'HARD' }),
    makeNode('pack:c7', 7 * DAY + 480, { title: '凯旋入城', lane: 'FREE' }),
  ];

  // 241 play events compressed into 40 minutes [480..520] (distinct ticks every 10s = 1/6 min)
  const playNodes: GNode[] = Array.from({ length: 241 }, (_, i) => {
    const tick = 480 + i * (40 / 240);
    const paired = i === 120 || i === 200 ? ['pack:c0'] : undefined;
    return makeNode(`play:p${i}`, tick, {
      lane: 'RUNTIME',
      title: `本局动作#${i}`,
      when: `1096-05-23 08:${String(Math.floor((i * 40) / 240)).padStart(2, '0')}`,
      ...(paired ? { paired } : {}),
    });
  });

  const playEdges: GEdge[] = Array.from({ length: 240 }, (_, i) => ({
    from: `play:p${i}`,
    to: `play:p${i + 1}`,
    kind: 'cause',
  }));

  return {
    pack: makeTrack(packNodes, [{ from: 'pack:c0', to: 'pack:c1', kind: 'enables' }], {
      origin,
      nowTick: 520,
    }),
    current: makeTrack(playNodes, playEdges, { origin, nowTick: 520 }),
  };
}

function build1428DistantCanonDataset() {
  const origin = { y: 1096, m: 5, d: 23 };
  // Play track in year 1096 (D0..D9)
  const playNodes: GNode[] = Array.from({ length: 10 }, (_, i) =>
    makeNode(`play:d${i}`, i * DAY + 480, {
      lane: 'RUNTIME',
      title: `1096年第${i + 1}日`,
      ...(i === 4 ? { paired: ['pack:future500'] } : {}),
    }),
  );

  // Ancient canon events in year 1050 (~46 years before 1096 => deeply negative ticks!)
  const ancientStart = -46 * YEAR;
  const ancientNodes: GNode[] = Array.from({ length: 8 }, (_, i) =>
    makeNode(`pack:anc${i}`, ancientStart + i * DAY, {
      lane: 'HARD',
      title: `1050古史#${i}`,
    }),
  );

  // 1,428 distant canon events in year 1147 (~51 years after 1096)
  const year1147Start = 51 * YEAR;
  const distantNodes: GNode[] = Array.from({ length: 1428 }, (_, i) =>
    makeNode(`pack:future${i}`, year1147Start + Math.floor((i * YEAR) / 1428), {
      lane: i % 3 === 0 ? 'HARD' : 'FREE',
      title: `1147年编年史#${i}`,
      ...(i === 500 ? { paired: ['play:d4'] } : {}),
    }),
  );

  const packEdges: GEdge[] = [
    { from: 'pack:anc0', to: 'pack:anc1', kind: 'enables' },
    { from: 'pack:anc7', to: 'pack:future0', kind: 'enables' },
    { from: 'pack:future0', to: 'pack:future1', kind: 'enables' },
  ];

  return {
    pack: makeTrack([...ancientNodes, ...distantNodes], packEdges, {
      origin,
      nowTick: 9 * DAY + 480,
    }),
    current: makeTrack(playNodes, [], { origin, nowTick: 9 * DAY + 480 }),
  };
}

describe('comparison-balance engine', () => {
  it('union mode matches legacy comparisonAxis scale & ticks identically with zero clustering', () => {
    const pack = makeTrack([
      makeNode('old', -1e9),
      makeNode('undated', -Infinity),
      makeNode('anchor', 480),
      makeNode('late', 2e9),
    ]);
    const current = makeTrack([
      makeNode('other', 480, { lane: 'RUNTIME' }),
      makeNode('different', 460, { lane: 'RUNTIME' }),
    ]);

    const legacy = comparisonLayout(pack, current, '');
    const prefixedPack: GraphData = {
      ...pack,
      nodes: pack.nodes.map((n) => ({ ...n, id: `pack:${n.id}` })),
    };
    const prefixedPlay: GraphData = {
      ...current,
      nodes: current.nodes.map((n) => ({ ...n, id: `play:${n.id}` })),
    };

    const plan = buildBalancedComparison({
      pack: prefixedPack,
      current: prefixedPlay,
      mode: 'union',
    });

    expect(plan.axis.effectiveMode).toBe('union');
    expect(plan.axis.axisStart).toBe(legacy.tracks[0].L.axisStart);
    expect(plan.axis.ticks).toEqual(legacy.tracks[0].L.ticks);
    expect(plan.axis.expandBand).toBeNull();
    expect(plan.clusters.size).toBe(0);
    expect(plan.memberToCluster.size).toBe(0);
    expect(plan.baseClusters.size).toBe(0);
    expect(plan.pack).toBe(prefixedPack);
    expect(plan.current).toBe(prefixedPlay);

    // Monotonicity and exact parity with graph.ts timeScale
    const refScale = timeScale(plan.axis.breakpoints, plan.axis.axisStart + 14, 48);
    const probeTicks = [-1e9, -1000, 0, 460, 470, 480, 1000, 2e9];
    let prevX = -Infinity;
    for (const tk of probeTicks) {
      const x = plan.axis.sc.x(tk);
      expect(x).toBeCloseTo(refScale.x(tk), 8);
      expect(x).toBeGreaterThan(prevX);
      prevX = x;
    }
  });

  it('canon mode eliminates black-hole void from 241 play events in 40 minutes, collapses to 1 paired-first Cluster Card, and prevents skyscraper', () => {
    const { pack, current } = build241PlayBurstDataset();
    const saved = JSON.stringify([pack, current]);

    const unionPlan = buildBalancedComparison({ pack, current, mode: 'union' });
    const canonPlan = buildBalancedComparison({ pack, current, mode: 'canon' });

    expect(canonPlan.axis.effectiveMode).toBe('canon');
    // Canon span stays tight: no 241-breakpoint black-hole void!
    const unionSpan = unionPlan.axis.sc.x(540) - unionPlan.axis.sc.x(480);
    const canonSpan = canonPlan.axis.sc.x(540) - canonPlan.axis.sc.x(480);
    expect(unionSpan).toBeGreaterThan(5000);
    expect(canonSpan).toBeLessThan(300);
    expect(canonPlan.axis.breakpoints.length).toBeLessThanOrEqual(pack.nodes.length + 3);

    // 241 play events collapse into 1 crisp Cluster Card
    expect(canonPlan.clusters.size).toBe(1);
    expect(canonPlan.current.nodes).toHaveLength(1);
    const clusterNode = canonPlan.current.nodes[0];
    expect(isClusterNodeId(clusterNode.id)).toBe(true);
    expect(clusterNode.id).toBe(`${CLUSTER_ID_PREFIX}play:0`);
    expect(clusterNode.lane).toBe('RUNTIME');
    expect(clusterNode.paired).toEqual(['pack:c0']);

    const meta = canonPlan.clusters.get(clusterNode.id)!;
    expect(meta.track).toBe('play');
    expect(meta.count).toBe(241);
    expect(meta.pairedCount).toBe(2);
    expect(meta.memberIds).toHaveLength(241);
    expect(meta.members).toHaveLength(241);
    expect(meta.tickLo).toBe(480);
    expect(meta.tickHi).toBe(520);
    expect(meta.rangeLabel).toContain('08:00');
    expect(meta.rangeLabel).toContain('08:40');

    // Paired-first top 2 previews (p120 and p200 were deep in the middle, yet appear first!)
    expect(meta.previews).toHaveLength(2);
    expect(meta.previews[0]).toMatchObject({ id: 'play:p120', paired: true });
    expect(meta.previews[1]).toMatchObject({ id: 'play:p200', paired: true });

    // Internal edges inside the single cluster are all dropped cleanly
    expect(canonPlan.current.edges).toEqual([]);

    // Zero skyscraper: layout height of compressed track stays a single row!
    const playLayout = layout(canonPlan.current, canonPlan.axis);
    expect(playLayout.placed).toHaveLength(1);
    expect(playLayout.height).toBeLessThan(150);

    // Input graphs never mutated
    expect(JSON.stringify([pack, current])).toBe(saved);
  });

  it('play mode eliminates black-hole void from 1,428 distant-year canon events with zero negative X on ancient year-1050 events', () => {
    const { pack, current } = build1428DistantCanonDataset();

    const unionPlan = buildBalancedComparison({ pack, current, mode: 'union' });
    const playPlan = buildBalancedComparison({ pack, current, mode: 'play' });

    expect(playPlan.axis.effectiveMode).toBe('play');
    // Breakpoints stay tiny: only 10 play ticks + at most 1 left sentinel (1050) + 1 right sentinel (1147)
    expect(playPlan.axis.breakpoints.length).toBeLessThanOrEqual(current.nodes.length + 2);
    expect(unionPlan.axis.breakpoints.length).toBeGreaterThan(1000);
    expect(playPlan.axis.sc.end).toBeLessThan(unionPlan.axis.sc.end / 10);

    // ZERO negative X across EVERY finite node on BOTH tracks (including year-1050 ancient events!)
    const minAllowedX = playPlan.axis.axisStart + 14;
    for (const n of pack.nodes) {
      expect(playPlan.axis.sc.x(n.tick)).toBeGreaterThanOrEqual(minAllowedX);
      expect(playPlan.axis.baseSc.x(n.tick)).toBeGreaterThanOrEqual(minAllowedX);
    }
    for (const n of current.nodes) {
      expect(playPlan.axis.sc.x(n.tick)).toBeGreaterThanOrEqual(minAllowedX);
      expect(playPlan.axis.baseSc.x(n.tick)).toBeGreaterThanOrEqual(minAllowedX);
    }

    // Strict monotonicity across ancient 1050 -> play 1096 -> distant 1147
    const sortedProbes = [
      pack.nodes[0].tick,
      pack.nodes[7].tick,
      current.nodes[0].tick,
      current.nodes[9].tick,
      pack.nodes[8].tick,
      pack.nodes[pack.nodes.length - 1].tick,
    ];
    for (let i = 1; i < sortedProbes.length; i++) {
      expect(playPlan.axis.sc.x(sortedProbes[i])).toBeGreaterThan(
        playPlan.axis.sc.x(sortedProbes[i - 1]),
      );
    }

    // Ancient year-1050 (8 events) -> 1 cluster; Distant year-1147 (1,428 events) -> 1 cluster!
    expect(playPlan.clusters.size).toBe(2);
    expect(playPlan.pack.nodes).toHaveLength(2);
    const metas = [...playPlan.clusters.values()];
    const ancientMeta = metas.find((m) => m.count === 8)!;
    const distantMeta = metas.find((m) => m.count === 1428)!;
    expect(ancientMeta).toBeDefined();
    expect(distantMeta).toBeDefined();
    expect(distantMeta.pairedCount).toBe(1);
    expect(distantMeta.previews[0]).toMatchObject({ id: 'pack:future500', paired: true });
    expect(distantMeta.previews[1].paired).toBe(false);

    // External edge between ancient cluster and distant cluster is redirected cleanly; internal edges dropped!
    expect(playPlan.pack.edges).toEqual([
      { from: ancientMeta.id, to: distantMeta.id, kind: 'enables' },
    ]);
  });

  it('meets < 50ms performance budget for BOTH 241-event and 1,428-event build + expand flows', () => {
    const ds241 = build241PlayBurstDataset();
    const ds1428 = build1428DistantCanonDataset();

    // Warm-up JIT briefly
    buildBalancedComparison({ ...ds241, mode: 'canon' });

    const t0 = performance.now();
    const base241 = buildBalancedComparison({ ...ds241, mode: 'canon' });
    const win241 = computeExpandWindow(ds241, 'canon', 'pack:c0', base241);
    const exp241 = buildBalancedComparison({ ...ds241, mode: 'canon', expand: win241 });
    const elapsed241 = performance.now() - t0;

    expect(win241?.expandedCount).toBe(241);
    expect(exp241.current.nodes).toHaveLength(241);
    expect(elapsed241).toBeLessThan(50);

    const t1 = performance.now();
    const base1428 = buildBalancedComparison({ ...ds1428, mode: 'play' });
    const distantClusterId = [...base1428.clusters.values()].find((m) => m.count === 1428)!.id;
    const win1428 = computeExpandWindow(ds1428, 'play', distantClusterId, base1428);
    const exp1428 = buildBalancedComparison({ ...ds1428, mode: 'play', expand: win1428 });
    const elapsed1428 = performance.now() - t1;

    expect(win1428?.expandedCount).toBe(1428);
    expect(exp1428.pack.nodes.filter((n) => !isClusterNodeId(n.id))).toHaveLength(1428);
    expect(elapsed1428).toBeLessThan(50);
  });

  it('enforces exact CLUSTER_THRESHOLD boundary: 4 stay individual cards, 5 collapse into 1 Cluster Card', () => {
    const pack = makeTrack([makeNode('pack:a', 0), makeNode('pack:b', 1000)], [], { nowTick: 1000 });

    const play4 = makeTrack(
      Array.from({ length: CLUSTER_THRESHOLD - 1 }, (_, i) =>
        makeNode(`play:e${i}`, 100 + i * 5, { lane: 'RUNTIME' }),
      ),
      [],
      { nowTick: 1000 },
    );
    const plan4 = buildBalancedComparison({ pack, current: play4, mode: 'canon' });
    expect(plan4.clusters.size).toBe(0);
    expect(plan4.memberToCluster.size).toBe(0);
    expect(plan4.current.nodes).toHaveLength(4);
    expect(plan4.current.nodes.every((n) => !isClusterNodeId(n.id))).toBe(true);

    // 4 finite + 1 undated still stays individual (undated is never clustered)
    const play4PlusUndated = makeTrack(
      [...play4.nodes, makeNode('play:unk', -Infinity, { lane: 'RUNTIME' })],
      [],
      { nowTick: 1000 },
    );
    const planUndated = buildBalancedComparison({ pack, current: play4PlusUndated, mode: 'canon' });
    expect(planUndated.clusters.size).toBe(0);
    expect(planUndated.current.nodes).toHaveLength(5);

    const play5 = makeTrack(
      Array.from({ length: CLUSTER_THRESHOLD }, (_, i) =>
        makeNode(`play:e${i}`, 100 + i * 5, { lane: 'RUNTIME' }),
      ),
      [],
      { nowTick: 1000 },
    );
    const plan5 = buildBalancedComparison({ pack, current: play5, mode: 'canon' });
    expect(plan5.clusters.size).toBe(1);
    expect(plan5.memberToCluster.size).toBe(5);
    expect(plan5.current.nodes).toHaveLength(1);
    expect(isClusterNodeId(plan5.current.nodes[0].id)).toBe(true);
    expect(plan5.clusters.get(plan5.current.nodes[0].id)!.count).toBe(5);
  });

  it('Focus+Context computeExpandWindow unfolds only the clicked era, collapses on sparse/empty slots, and expands clicked Cluster Cards', () => {
    const pack = makeTrack(
      [
        makeNode('pack:e1', 0, { title: '第一章', paired: ['play:a2'] }),
        makeNode('pack:e2', 1000, { title: '第二章' }),
        makeNode('pack:e3', 5000, { title: '第三章（无对手）' }),
        makeNode('pack:e4', 10000, { title: '第四章（稀疏对手）' }),
        makeNode('pack:e5', 20000, { title: '第五章' }),
      ],
      [],
      { nowTick: 20000 },
    );

    const eraA = Array.from({ length: 6 }, (_, i) =>
      makeNode(`play:a${i}`, 10 + i * 5, {
        lane: 'RUNTIME',
        ...(i === 2 ? { paired: ['pack:e1'] } : {}),
      }),
    );
    const sparseNearE4 = Array.from({ length: 3 }, (_, i) =>
      makeNode(`play:sp${i}`, 10010 + i * 5, { lane: 'RUNTIME' }),
    );
    const eraB = Array.from({ length: 7 }, (_, i) =>
      makeNode(`play:b${i}`, 20100 + i * 5, { lane: 'RUNTIME' }),
    );
    const current = makeTrack([...eraA, ...sparseNearE4, ...eraB], [], { nowTick: 20000 });

    const basePlan: BalancedComparisonPlan = buildBalancedComparison({
      pack,
      current,
      mode: 'canon',
    });
    expect(basePlan.clusters.size).toBe(2);
    const clusterA = [...basePlan.clusters.values()].find((c) => c.count === 6)!;
    const clusterB = [...basePlan.clusters.values()].find((c) => c.count === 7)!;

    // 1. Clicking primary event e1 unfolds ONLY eraA while eraB remains clustered with stable ID!
    const winE1 = computeExpandWindow({ pack, current }, 'canon', 'pack:e1', basePlan);
    expect(winE1).not.toBeNull();
    expect(winE1!.sourceId).toBe('pack:e1');
    expect(winE1!.compressedTrack).toBe('play');
    expect(winE1!.winLo).toBe(10);
    expect(winE1!.winHi).toBe(35);
    expect(winE1!.expandedCount).toBe(6);
    expect(winE1!.expandedNodeIds).toEqual(eraA.map((n) => n.id));

    const expandedPlan = buildBalancedComparison({
      pack,
      current,
      mode: 'canon',
      expand: winE1,
    });
    expect(expandedPlan.axis.expandBand).not.toBeNull();
    expect(expandedPlan.axis.expandBand!.count).toBe(6);
    expect(expandedPlan.axis.expandBand!.x1 - expandedPlan.axis.expandBand!.x0).toBeGreaterThanOrEqual(120);
    // eraA is unfolded individually; sparseNearE4 stays individual; clusterB keeps its exact cluster ID!
    expect(expandedPlan.clusters.size).toBe(1);
    expect(expandedPlan.clusters.has(clusterB.id)).toBe(true);
    expect(expandedPlan.baseClusters.size).toBe(2);
    for (const n of eraA) {
      expect(expandedPlan.current.nodes.some((x) => x.id === n.id)).toBe(true);
      expect(isNodeInExpandWindow(winE1, n.id)).toBe(true);
    }
    expect(isNodeInExpandWindow(winE1, 'play:b0')).toBe(false);

    // 2. Clicking primary event e3 (0 opposite events in its slot) returns null (clean collapse!)
    expect(computeExpandWindow({ pack, current }, 'canon', 'pack:e3', expandedPlan)).toBeNull();

    // 3. Clicking primary event e4 (only 3 already-unclustered events in its slot) returns null!
    expect(computeExpandWindow({ pack, current }, 'canon', 'pack:e4', expandedPlan)).toBeNull();

    // 4. Clicking clusterB directly expands its exact 7 members while clusterA stays clustered!
    const winClusterB = computeExpandWindow({ pack, current }, 'canon', clusterB.id, expandedPlan);
    expect(winClusterB).not.toBeNull();
    expect(winClusterB!.sourceId).toBe(clusterB.id);
    expect(winClusterB!.expandedNodeIds).toEqual(eraB.map((n) => n.id));
    expect(winClusterB!.winLo).toBe(20100);
    expect(winClusterB!.winHi).toBe(20130);

    const planB = buildBalancedComparison({ pack, current, mode: 'canon', expand: winClusterB });
    expect(planB.clusters.size).toBe(1);
    expect(planB.clusters.has(clusterA.id)).toBe(true);
    expect(planB.current.nodes.some((n) => n.id === 'play:b6')).toBe(true);

    // 5. Clicking in union mode always returns null
    const unionPlan = buildBalancedComparison({ pack, current, mode: 'union' });
    expect(computeExpandWindow({ pack, current }, 'union', 'pack:e1', unionPlan)).toBeNull();
  });

  it('expands paired distant cluster cleanly and preserves visible band width on single-minute bursts', () => {
    const pack = makeTrack(
      [
        makeNode('pack:e1', 0, { paired: ['play:burst3'] }),
        makeNode('pack:e2', 1000),
        makeNode('pack:e3', 2000),
      ],
      [],
      { nowTick: 5000 },
    );
    // Single-minute burst (all 6 events at exact tick 5000)
    const current = makeTrack(
      Array.from({ length: 6 }, (_, i) =>
        makeNode(`play:burst${i}`, 5000, {
          lane: 'RUNTIME',
          ...(i === 3 ? { paired: ['pack:e1'] } : {}),
        }),
      ),
      [],
      { nowTick: 5000 },
    );

    const basePlan = buildBalancedComparison({ pack, current, mode: 'canon' });
    expect(basePlan.clusters.size).toBe(1);

    // Clicking pack:e1 pulls in its paired peer play:burst3 and expands the WHOLE cluster (never splits halfway!)
    const win = computeExpandWindow({ pack, current }, 'canon', 'pack:e1', basePlan);
    expect(win).not.toBeNull();
    expect(win!.expandedCount).toBe(6);
    expect(win!.winLo).toBe(5000);
    expect(win!.winHi).toBe(5000);

    const expPlan = buildBalancedComparison({ pack, current, mode: 'canon', expand: win });
    expect(expPlan.clusters.size).toBe(0);
    expect(expPlan.axis.expandBand).not.toBeNull();
    expect(expPlan.axis.expandBand!.x1 - expPlan.axis.expandBand!.x0).toBeGreaterThanOrEqual(120);
  });

  it('search bypass (searching: true) NEVER hides matched events inside cluster cards', () => {
    const { pack, current } = build241PlayBurstDataset();

    const searchCanon = buildBalancedComparison({
      pack,
      current,
      mode: 'canon',
      searching: true,
    });
    expect(searchCanon.clusters.size).toBe(0);
    expect(searchCanon.memberToCluster.size).toBe(0);
    expect(searchCanon.current.nodes).toHaveLength(241);
    expect(searchCanon.current.nodes.every((n) => !isClusterNodeId(n.id))).toBe(true);

    const ds1428 = build1428DistantCanonDataset();
    const searchPlay = buildBalancedComparison({
      ...ds1428,
      mode: 'play',
      searching: true,
    });
    expect(searchPlay.clusters.size).toBe(0);
    expect(searchPlay.pack.nodes).toHaveLength(ds1428.pack.nodes.length);
  });

  it('gracefully falls back to effectiveMode union when primary track has 0 finite ticks (even with finite nowTick)', () => {
    const emptyPack = makeTrack([makeNode('pack:undated', -Infinity)], [], { nowTick: 480 });
    const busyPlay = makeTrack(
      Array.from({ length: 10 }, (_, i) => makeNode(`play:p${i}`, 480 + i * 5, { lane: 'RUNTIME' })),
      [],
      { nowTick: 525 },
    );

    const canonFallback = buildBalancedComparison({
      pack: emptyPack,
      current: busyPlay,
      mode: 'canon',
    });
    expect(canonFallback.axis.mode).toBe('canon');
    expect(canonFallback.axis.effectiveMode).toBe('union');
    expect(canonFallback.clusters.size).toBe(0);
    expect(canonFallback.current.nodes).toHaveLength(10);

    const emptyPlay = makeTrack([], [], { nowTick: 480 });
    const busyPack = makeTrack(
      Array.from({ length: 10 }, (_, i) => makeNode(`pack:c${i}`, 480 + i * 5)),
      [],
      { nowTick: 480 },
    );
    const playFallback = buildBalancedComparison({
      pack: busyPack,
      current: emptyPlay,
      mode: 'play',
    });
    expect(playFallback.axis.mode).toBe('play');
    expect(playFallback.axis.effectiveMode).toBe('union');
    expect(playFallback.clusters.size).toBe(0);
    expect(playFallback.pack.nodes).toHaveLength(10);
  });

  it('ignores stale expand from opposite compressedTrack and validates helper guards', () => {
    const { pack, current } = build241PlayBurstDataset();
    const baseCanon = buildBalancedComparison({ pack, current, mode: 'canon' });
    const canonWin = computeExpandWindow({ pack, current }, 'canon', 'pack:c0', baseCanon);
    expect(canonWin?.compressedTrack).toBe('play');

    // Switching mode to 'play' with a stale 'play'-compressed expand window must ignore it cleanly
    const switchedAxis = buildBalancedAxis({ pack, current, mode: 'play', expand: canonWin });
    expect(switchedAxis.expandBand).toBeNull();

    // Guard helpers
    expect(isClusterNodeId('cluster:play:0')).toBe(true);
    expect(isClusterNodeId('cluster:pack:12')).toBe(true);
    expect(isClusterNodeId('play:p0')).toBe(false);
    expect(isClusterNodeId(null)).toBe(false);
    expect(isClusterNodeId(undefined)).toBe(false);
    expect(isNodeInExpandWindow(null, 'play:p0')).toBe(false);
    expect(isNodeInExpandWindow(canonWin, null)).toBe(false);
    expect(CLUSTER_SPAN_PX).toBe(160);
    expect(CLUSTER_THRESHOLD).toBe(5);
  });

  it('splits distinct primary eras cleanly even when compressed events land directly on a primary anchor, and deduplicates remapped edges', () => {
    const pack = makeTrack(
      [makeNode('pack:a', 480), makeNode('pack:b', 540), makeNode('pack:c', 600)],
      [],
      { nowTick: 600 },
    );
    // 5 events in [480..520] (era a) + 5 events in [540..580] starting RIGHT on pack:b (540) + 1 individual event at 599
    const eraA = Array.from({ length: 5 }, (_, i) =>
      makeNode(`play:a${i}`, 480 + i * 5, { lane: 'RUNTIME' }),
    );
    const eraB = Array.from({ length: 5 }, (_, i) =>
      makeNode(`play:b${i}`, 540 + i * 5, { lane: 'RUNTIME' }),
    );
    const edges: GEdge[] = [
      // Internal edges inside eraA & eraB (must be dropped)
      { from: 'play:a0', to: 'play:a1', kind: 'cause' },
      { from: 'play:b0', to: 'play:b1', kind: 'cause' },
      // Parallel external edges from eraA -> eraB (must collapse to ONE deduplicated edge)
      { from: 'play:a2', to: 'play:b0', kind: 'cause' },
      { from: 'play:a4', to: 'play:b3', kind: 'cause' },
      // Dangling edge to nonexistent node (must be dropped)
      { from: 'play:a0', to: 'play:missing', kind: 'cause' },
    ];
    const current = makeTrack([...eraA, ...eraB], edges, { nowTick: 600 });

    const plan = buildBalancedComparison({ pack, current, mode: 'canon' });
    expect(plan.clusters.size).toBe(2);
    const [c0, c1] = [...plan.clusters.values()];
    expect(c0.memberIds).toEqual(eraA.map((n) => n.id));
    expect(c1.memberIds).toEqual(eraB.map((n) => n.id));
    expect(plan.current.edges).toEqual([{ from: c0.id, to: c1.id, kind: 'cause' }]);
  });

  it('picks dominant lane for pack clusters in play mode and handles empty datasets without NaN', () => {
    const emptyPack = makeTrack([], [], { nowTick: null });
    const emptyPlay = makeTrack([], [], { nowTick: null });
    const emptyPlan = buildBalancedComparison({
      pack: emptyPack,
      current: emptyPlay,
      mode: 'canon',
    });
    expect(emptyPlan.axis.effectiveMode).toBe('union');
    expect(emptyPlan.axis.breakpoints).toEqual([]);
    expect(Number.isFinite(emptyPlan.axis.sc.x(0))).toBe(true);
    expect(emptyPlan.axis.sc.x(0)).toBeGreaterThan(0);

    // Dominant lane check on pack cluster: 3 SOFT + 2 FREE -> SOFT
    const play = makeTrack([makeNode('play:now', 0, { lane: 'RUNTIME' })], [], { nowTick: 0 });
    const pack = makeTrack(
      [
        makeNode('pack:s0', 10000, { lane: 'SOFT' }),
        makeNode('pack:s1', 10010, { lane: 'SOFT' }),
        makeNode('pack:s2', 10020, { lane: 'SOFT' }),
        makeNode('pack:f0', 10030, { lane: 'FREE' }),
        makeNode('pack:f1', 10040, { lane: 'FREE' }),
      ],
      [],
      { nowTick: 0 },
    );
    const playPlan = buildBalancedComparison({ pack, current: play, mode: 'play' });
    expect(playPlan.clusters.size).toBe(1);
    expect(playPlan.pack.nodes[0].lane).toBe('SOFT');
  });
});
