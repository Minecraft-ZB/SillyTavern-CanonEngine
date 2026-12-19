// Pure calendar comparison dual-side balance, compressed-side cluster card aggregation,
// and Focus+Context local accordion engine. Zero DOM/host/external dependencies.
import { formatTick } from '../domain/time';
import type { GEdge, GNode, GraphData } from './graph';

export type CompareBalanceMode = 'union' | 'canon' | 'play';

/** <= 4 compressed events stay individual cards; >= 5 collapse into one Cluster Card. */
export const CLUSTER_THRESHOLD = 5;

/** X-bucket span (px) on the unexpanded primary scale for merging dense compressed events. */
export const CLUSTER_SPAN_PX = 160;

/** Prefix identifying synthetic Cluster Card nodes in balanced comparison tracks. */
export const CLUSTER_ID_PREFIX = 'cluster:';

const LEFT = 92;
const UNK_W = 168;
const DEFAULT_SPACING = 48;
const AXIS_PAD = 14;
const ERA_SPLIT_MIN_SPAN_PX = 48;
const MIN_EXPAND_BAND_WIDTH_PX = 120;
const LANE_PRIORITY: readonly GNode['lane'][] = ['HARD', 'SOFT', 'FREE', 'RUNTIME'];

export interface ClusterPreview {
  id: string;
  title: string;
  when: string;
  paired: boolean;
}

export interface ClusterCardMeta {
  id: string;
  track: 'pack' | 'play';
  count: number;
  tickLo: number;
  tickHi: number;
  rangeLabel: string;
  previews: ClusterPreview[];
  memberIds: string[];
  members: GNode[];
  pairedCount: number;
}

export interface CompareExpandWindow {
  sourceId: string;
  compressedTrack: 'pack' | 'play';
  winLo: number;
  winHi: number;
  expandedNodeIds: string[];
  expandedCount: number;
}

export interface ExpandBand {
  winLo: number;
  winHi: number;
  x0: number;
  x1: number;
  count: number;
  sourceId: string;
  compressedTrack: 'pack' | 'play';
}

export interface BalancedComparisonInput {
  pack: GraphData;
  current: GraphData;
  mode: CompareBalanceMode;
  expand?: CompareExpandWindow | null;
  searching?: boolean;
  axisStart?: number;
  spacing?: number;
}

export interface BalancedComparisonAxis {
  mode: CompareBalanceMode;
  effectiveMode: CompareBalanceMode;
  axisStart: number;
  primaryBps: number[];
  breakpoints: number[];
  sc: { x: (t: number) => number; end: number };
  baseSc: { x: (t: number) => number; end: number };
  ticks: { x: number; label: string; major: boolean }[];
  expandBand?: ExpandBand | null;
}

export interface BalancedComparisonPlan {
  axis: BalancedComparisonAxis;
  pack: GraphData;
  current: GraphData;
  clusters: Map<string, ClusterCardMeta>;
  memberToCluster: Map<string, string>;
  baseClusters: Map<string, ClusterCardMeta>;
}

/** True when `id` names a synthetic Cluster Card node (`cluster:...`). */
export function isClusterNodeId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(CLUSTER_ID_PREFIX);
}

/** True when `nodeId` is one of the concrete compressed-side nodes inside an active accordion window. */
export function isNodeInExpandWindow(
  expand: CompareExpandWindow | null | undefined,
  nodeId: string | null | undefined,
): boolean {
  if (!expand || !nodeId) return false;
  return expand.expandedNodeIds.includes(nodeId);
}

/** Exact same logarithmic pixel gap formula as `graph.ts` (`timeScale`). */
function gapPx(dt: number): number {
  return dt <= 0 ? 0 : 10 + 26 * Math.log2(1 + dt / 60);
}

function nodeHi(n: GNode): number {
  return n.tickHi !== undefined && Number.isFinite(n.tickHi) && n.tickHi >= n.tick ? n.tickHi : n.tick;
}

function dedupeSortedTicks(ticks: number[]): number[] {
  const finite: number[] = [];
  for (let i = 0; i < ticks.length; i++) {
    const v = ticks[i];
    if (Number.isFinite(v)) finite.push(v === 0 ? 0 : v);
  }
  if (finite.length <= 1) return finite;
  finite.sort((a, b) => a - b);
  const out: number[] = [finite[0]];
  for (let i = 1; i < finite.length; i++) {
    if (finite[i] !== finite[i - 1]) out.push(finite[i]);
  }
  return out;
}

function collectNodeTicks(nodes: readonly GNode[]): number[] {
  const raw: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!Number.isFinite(n.tick)) continue;
    raw.push(n.tick);
    const hi = nodeHi(n);
    if (hi !== n.tick) raw.push(hi);
  }
  return dedupeSortedTicks(raw);
}

function resolveNowTick(pack: GraphData, current: GraphData): number | null {
  if (current.nowTick !== null && Number.isFinite(current.nowTick)) return current.nowTick;
  if (pack.nowTick !== null && Number.isFinite(pack.nowTick)) return pack.nowTick;
  return null;
}

function resolveOrigin(pack: GraphData, current: GraphData): { y: number; m: number; d: number } | null {
  return current.origin ?? pack.origin ?? null;
}

function formatCompactTick(tick: number, origin?: { y: number; m: number; d: number } | null): string {
  const parts = formatTick(tick, origin).split(' ');
  return parts.length >= 2 ? `${parts[0]} ${parts[1]}` : parts[0];
}

function formatRangeLabel(
  tickLo: number,
  tickHi: number,
  origin?: { y: number; m: number; d: number } | null,
): string {
  const start = formatCompactTick(tickLo, origin);
  if (tickLo === tickHi) return start;
  const end = formatCompactTick(tickHi, origin);
  const sParts = start.split(' ');
  const eParts = end.split(' ');
  if (sParts[0] === eParts[0] && sParts[1] && eParts[1]) {
    return `${sParts[0]} ${sParts[1]}–${eParts[1]}`;
  }
  return `${start} – ${end}`;
}

function isPairedNode(n: GNode): boolean {
  return Boolean(n.paired && n.paired.length > 0);
}

function dominantLane(track: 'pack' | 'play', members: readonly GNode[]): GNode['lane'] {
  if (track === 'play') return 'RUNTIME';
  const counts: Record<GNode['lane'], number> = { HARD: 0, SOFT: 0, FREE: 0, RUNTIME: 0 };
  for (let i = 0; i < members.length; i++) {
    counts[members[i].lane] = (counts[members[i].lane] || 0) + 1;
  }
  let best: GNode['lane'] = 'FREE';
  let bestCount = -1;
  for (const lane of LANE_PRIORITY) {
    if (counts[lane] > bestCount) {
      bestCount = counts[lane];
      best = lane;
    }
  }
  return best;
}

/** Pure self-contained monotonic piecewise-log time scale matching `graph.ts:timeScale`. */
export function balancedTimeScale(
  ticks: number[],
  x0: number,
  spacing = DEFAULT_SPACING,
): { x: (t: number) => number; end: number } {
  const bps = dedupeSortedTicks(ticks);
  const xs: number[] = [];
  let x = x0;
  for (let i = 0; i < bps.length; i++) {
    if (i > 0) x += spacing + gapPx(bps[i] - bps[i - 1]);
    xs.push(x);
  }
  const at = (t: number): number => {
    if (!bps.length) return x0;
    if (t <= bps[0]) return xs[0] - gapPx(bps[0] - t);
    if (t >= bps[bps.length - 1]) return xs[xs.length - 1] + gapPx(t - bps[bps.length - 1]);
    let lo = 0;
    let hi = bps.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (bps[m] <= t) lo = m;
      else hi = m;
    }
    return xs[lo] + ((t - bps[lo]) / (bps[hi] - bps[lo])) * (xs[hi] - xs[lo]);
  };
  return { x: at, end: xs.length ? xs[xs.length - 1] : x0 };
}

function buildTicks(
  breakpoints: readonly number[],
  sc: { x: (t: number) => number },
  origin: { y: number; m: number; d: number } | null,
): { x: number; label: string; major: boolean }[] {
  let previousDay: number | undefined;
  return breakpoints.map((tick) => {
    const day = Math.floor(tick / 1440);
    const major = day !== previousDay;
    previousDay = day;
    const label = formatCompactTick(tick, origin);
    return { x: sc.x(tick), label, major };
  });
}

/**
 * Compute the shared balanced comparison axis:
 * - `'union'`: exact parity with legacy `comparisonAxis` (all finite ticks of pack ∪ play ∪ nowTick).
 * - `'canon'` / `'play'`: primary-side breakpoints + at most 1 left & 1 right outer compressed sentinel
 *   (eliminating negative-X traps and distant-era breakpoint explosions) + optional expanded slice breakpoints.
 */
export function buildBalancedAxis(input: BalancedComparisonInput): BalancedComparisonAxis {
  const { pack, current, mode, expand, searching = false } = input;
  const hasUndated =
    pack.nodes.some((n) => !Number.isFinite(n.tick)) ||
    current.nodes.some((n) => !Number.isFinite(n.tick));
  const axisStart = input.axisStart ?? (hasUndated ? LEFT + UNK_W + 40 : 0);
  const spacing = input.spacing ?? DEFAULT_SPACING;
  const x0 = axisStart + AXIS_PAD;
  const nowTick = resolveNowTick(pack, current);
  const origin = resolveOrigin(pack, current);

  const packNodeTicks = collectNodeTicks(pack.nodes);
  const playNodeTicks = collectNodeTicks(current.nodes);

  let effectiveMode: CompareBalanceMode = mode;
  if (mode === 'canon' && packNodeTicks.length === 0) effectiveMode = 'union';
  else if (mode === 'play' && playNodeTicks.length === 0) effectiveMode = 'union';

  if (effectiveMode === 'union') {
    const rawUnion = [...packNodeTicks, ...playNodeTicks];
    if (nowTick !== null) rawUnion.push(nowTick);
    const breakpoints = dedupeSortedTicks(rawUnion);
    const sc = balancedTimeScale(breakpoints, x0, spacing);
    const ticks = buildTicks(breakpoints, sc, origin);
    return {
      mode,
      effectiveMode,
      axisStart,
      primaryBps: breakpoints,
      breakpoints,
      sc,
      baseSc: sc,
      ticks,
      expandBand: null,
    };
  }

  const compressedTrack: 'pack' | 'play' = effectiveMode === 'canon' ? 'play' : 'pack';
  const primaryNodeTicks = effectiveMode === 'canon' ? packNodeTicks : playNodeTicks;
  const compressedGraph = compressedTrack === 'play' ? current : pack;

  const primaryRaw = nowTick !== null ? [...primaryNodeTicks, nowTick] : [...primaryNodeTicks];
  const primaryBps = dedupeSortedTicks(primaryRaw);

  // Zero negative-X outer sentinels: include at most 1 left and 1 right extreme from compressed track.
  let minComp = Infinity;
  let maxComp = -Infinity;
  for (let i = 0; i < compressedGraph.nodes.length; i++) {
    const n = compressedGraph.nodes[i];
    if (!Number.isFinite(n.tick)) continue;
    if (n.tick < minComp) minComp = n.tick;
    const hi = nodeHi(n);
    if (hi > maxComp) maxComp = hi;
  }

  const baseRaw = [...primaryBps];
  if (Number.isFinite(minComp) && minComp < primaryBps[0]) baseRaw.push(minComp);
  if (Number.isFinite(maxComp) && maxComp > primaryBps[primaryBps.length - 1]) baseRaw.push(maxComp);
  const baseBps = dedupeSortedTicks(baseRaw);
  const baseSc = balancedTimeScale(baseBps, x0, spacing);

  // Optional Focus+Context local accordion expansion (disabled during search bypass).
  let breakpoints = baseBps;
  let sc = baseSc;
  let expandBand: ExpandBand | null = null;

  if (
    !searching &&
    expand &&
    expand.compressedTrack === compressedTrack &&
    expand.expandedNodeIds.length > 0
  ) {
    const expandedIdSet = new Set(expand.expandedNodeIds);
    const sliceTicks: number[] = [];
    let matchedCount = 0;
    let sliceLo = Infinity;
    let sliceHi = -Infinity;

    for (let i = 0; i < compressedGraph.nodes.length; i++) {
      const n = compressedGraph.nodes[i];
      if (!expandedIdSet.has(n.id) || !Number.isFinite(n.tick)) continue;
      const hi = nodeHi(n);
      if (
        Number.isFinite(expand.winLo) &&
        Number.isFinite(expand.winHi) &&
        (hi < expand.winLo || n.tick > expand.winHi)
      ) {
        continue;
      }
      matchedCount++;
      sliceTicks.push(n.tick);
      if (hi !== n.tick) sliceTicks.push(hi);
      if (n.tick < sliceLo) sliceLo = n.tick;
      if (hi > sliceHi) sliceHi = hi;
    }

    if (matchedCount > 0) {
      const winLo = Number.isFinite(expand.winLo) ? expand.winLo : sliceLo;
      const winHi = Number.isFinite(expand.winHi) ? Math.max(winLo, expand.winHi) : sliceHi;
      sliceTicks.push(winLo, winHi);
      breakpoints = dedupeSortedTicks([...baseBps, ...sliceTicks]);
      sc = balancedTimeScale(breakpoints, x0, spacing);
      const bx0 = sc.x(winLo);
      const bx1 = Math.max(sc.x(winHi), bx0 + MIN_EXPAND_BAND_WIDTH_PX);
      expandBand = {
        winLo,
        winHi,
        x0: bx0,
        x1: bx1,
        count: matchedCount,
        sourceId: expand.sourceId,
        compressedTrack,
      };
    }
  }

  const ticks = buildTicks(breakpoints, sc, origin);
  return {
    mode,
    effectiveMode,
    axisStart,
    primaryBps,
    breakpoints,
    sc,
    baseSc,
    ticks,
    expandBand,
  };
}

function buildClusterEntry(
  id: string,
  track: 'pack' | 'play',
  members: GNode[],
  origin: { y: number; m: number; d: number } | null,
): { node: GNode; meta: ClusterCardMeta } {
  let tickLo = Infinity;
  let tickHi = -Infinity;
  const pairedMembers: GNode[] = [];
  const unpairedMembers: GNode[] = [];
  const pairedSet = new Set<string>();

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (m.tick < tickLo) tickLo = m.tick;
    const hi = nodeHi(m);
    if (hi > tickHi) tickHi = hi;
    if (isPairedNode(m)) {
      pairedMembers.push(m);
      for (const pid of m.paired!) pairedSet.add(pid);
    } else {
      unpairedMembers.push(m);
    }
  }

  const rangeLabel = formatRangeLabel(tickLo, tickHi, origin);
  const topMembers = [...pairedMembers, ...unpairedMembers].slice(0, 2);
  const previews: ClusterPreview[] = topMembers.map((m) => ({
    id: m.id,
    title: m.title,
    when: m.when || m.short || formatCompactTick(m.tick, origin),
    paired: isPairedNode(m),
  }));

  const meta: ClusterCardMeta = {
    id,
    track,
    count: members.length,
    tickLo,
    tickHi,
    rangeLabel,
    previews,
    memberIds: members.map((m) => m.id),
    members,
    pairedCount: pairedMembers.length,
  };

  const sideLabel = track === 'play' ? '本局' : '原作';
  const node: GNode = {
    id,
    title: `${sideLabel} · ${members.length} 件`,
    lane: dominantLane(track, members),
    tick: tickLo,
    tickHi,
    when: rangeLabel,
    short: rangeLabel,
    sub: rangeLabel,
    summary: previews.map((p) => p.title).join(' · '),
    ...(pairedSet.size > 0 ? { paired: [...pairedSet] } : {}),
  };

  return { node, meta };
}

function remapCompressedEdges(
  edges: readonly GEdge[],
  memberToCluster: ReadonlyMap<string, string>,
  validNodeIds: ReadonlySet<string>,
): GEdge[] {
  const out: GEdge[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const from = memberToCluster.get(e.from) ?? e.from;
    const to = memberToCluster.get(e.to) ?? e.to;
    if (from === to) continue;
    if (!validNodeIds.has(from) || !validNodeIds.has(to)) continue;
    const key = `${from}\0${to}\0${e.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(from === e.from && to === e.to ? e : { ...e, from, to });
  }
  return out;
}

export interface ClusterCompressedTrackOptions {
  baseSc: { x: (t: number) => number; end: number };
  eraAnchors: readonly number[];
  expandedIds?: ReadonlySet<string>;
  origin?: { y: number; m: number; d: number } | null;
  baseClusters?: ReadonlyMap<string, ClusterCardMeta>;
}

/**
 * Deterministic O(N log N) clustering for the compressed track.
 * Uses `baseSc` so expanding one slice never shifts bucket membership of unrelated eras.
 */
export function clusterCompressedTrack(
  track: 'pack' | 'play',
  graph: GraphData,
  opts: ClusterCompressedTrackOptions,
): {
  graph: GraphData;
  clusters: Map<string, ClusterCardMeta>;
  memberToCluster: Map<string, string>;
} {
  const { baseSc, eraAnchors, expandedIds, origin = graph.origin ?? null, baseClusters } = opts;
  const clusters = new Map<string, ClusterCardMeta>();
  const memberToCluster = new Map<string, string>();
  const undated: GNode[] = [];
  const outFinite: { node: GNode; sortTick: number; sortHi: number; order: number }[] = [];
  const origIndex = new Map<string, number>();

  for (let i = 0; i < graph.nodes.length; i++) {
    origIndex.set(graph.nodes[i].id, i);
  }

  // Fast-path when projecting an active expand window onto stable `baseClusters`:
  // untouched clusters keep their exact clusterId and metadata without re-sweeping.
  if (baseClusters && expandedIds && expandedIds.size > 0) {
    const baseMemberClusterId = new Map<string, string>();
    for (const [cid, meta] of baseClusters) {
      for (const mid of meta.memberIds) baseMemberClusterId.set(mid, cid);
    }

    for (let i = 0; i < graph.nodes.length; i++) {
      const n = graph.nodes[i];
      if (!Number.isFinite(n.tick)) {
        undated.push(n);
        continue;
      }
      if (expandedIds.has(n.id) || !baseMemberClusterId.has(n.id)) {
        outFinite.push({ node: n, sortTick: n.tick, sortHi: nodeHi(n), order: i });
      }
    }

    for (const [cid, meta] of baseClusters) {
      let expandedInCluster = 0;
      for (const mid of meta.memberIds) {
        if (expandedIds.has(mid)) expandedInCluster++;
      }
      if (expandedInCluster === meta.members.length) continue;

      if (expandedInCluster === 0) {
        const entry = buildClusterEntry(cid, track, meta.members, origin);
        clusters.set(cid, entry.meta);
        for (const mid of entry.meta.memberIds) memberToCluster.set(mid, cid);
        const firstOrder = origIndex.get(meta.memberIds[0]) ?? 0;
        outFinite.push({
          node: entry.node,
          sortTick: entry.meta.tickLo,
          sortHi: entry.meta.tickHi,
          order: firstOrder,
        });
        continue;
      }

      // Partial overlap: split around expanded members so a cluster never straddles an expanded slice.
      const runs: GNode[][] = [];
      let currentRun: GNode[] = [];
      for (const m of meta.members) {
        if (expandedIds.has(m.id)) {
          if (currentRun.length > 0) {
            runs.push(currentRun);
            currentRun = [];
          }
        } else {
          currentRun.push(m);
        }
      }
      if (currentRun.length > 0) runs.push(currentRun);

      const clusterableRuns = runs.filter((r) => r.length >= CLUSTER_THRESHOLD);
      let subIdx = 0;
      for (const run of runs) {
        if (run.length < CLUSTER_THRESHOLD) {
          for (const m of run) {
            outFinite.push({
              node: m,
              sortTick: m.tick,
              sortHi: nodeHi(m),
              order: origIndex.get(m.id) ?? 0,
            });
          }
        } else {
          const nextId = clusterableRuns.length === 1 ? cid : `${cid}:${subIdx++}`;
          const entry = buildClusterEntry(nextId, track, run, origin);
          clusters.set(nextId, entry.meta);
          for (const mid of entry.meta.memberIds) memberToCluster.set(mid, nextId);
          outFinite.push({
            node: entry.node,
            sortTick: entry.meta.tickLo,
            sortHi: entry.meta.tickHi,
            order: origIndex.get(run[0].id) ?? 0,
          });
        }
      }
    }

    outFinite.sort((a, b) => a.sortTick - b.sortTick || a.sortHi - b.sortHi || a.order - b.order);
    const finalNodes = clusters.size === 0 ? graph.nodes : [...undated, ...outFinite.map((x) => x.node)];
    if (clusters.size === 0) {
      return { graph, clusters, memberToCluster };
    }
    const validIds = new Set(finalNodes.map((n) => n.id));
    const finalEdges = remapCompressedEdges(graph.edges, memberToCluster, validIds);
    return {
      graph: { ...graph, nodes: finalNodes, edges: finalEdges },
      clusters,
      memberToCluster,
    };
  }

  // Standard O(N log N) sweep on finite non-expanded compressed nodes.
  interface SweepItem {
    node: GNode;
    rawX: number;
    tick: number;
    hi: number;
    order: number;
  }
  const candidates: SweepItem[] = [];

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (!Number.isFinite(n.tick)) {
      undated.push(n);
      continue;
    }
    if (expandedIds?.has(n.id)) {
      outFinite.push({ node: n, sortTick: n.tick, sortHi: nodeHi(n), order: i });
      continue;
    }
    candidates.push({
      node: n,
      rawX: baseSc.x(n.tick),
      tick: n.tick,
      hi: nodeHi(n),
      order: i,
    });
  }

  candidates.sort(
    (a, b) => a.rawX - b.rawX || a.tick - b.tick || a.hi - b.hi || a.order - b.order,
  );

  const buckets: SweepItem[][] = [];
  let anchorPtr = 0;

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    if (buckets.length === 0) {
      buckets.push([item]);
      continue;
    }
    const bucket = buckets[buckets.length - 1];
    const bucketStartRawX = bucket[0].rawX;
    const bucketStartTick = bucket[0].tick;
    const spanPx = item.rawX - bucketStartRawX;

    while (anchorPtr < eraAnchors.length && eraAnchors[anchorPtr] <= bucketStartTick) {
      anchorPtr++;
    }
    const crossesPrimaryEra =
      anchorPtr < eraAnchors.length && eraAnchors[anchorPtr] <= item.tick;

    if (spanPx > CLUSTER_SPAN_PX || (crossesPrimaryEra && spanPx > ERA_SPLIT_MIN_SPAN_PX)) {
      buckets.push([item]);
    } else {
      bucket.push(item);
    }
  }

  let clusterIdx = 0;
  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    if (bucket.length < CLUSTER_THRESHOLD) {
      for (let j = 0; j < bucket.length; j++) {
        const it = bucket[j];
        outFinite.push({ node: it.node, sortTick: it.tick, sortHi: it.hi, order: it.order });
      }
      continue;
    }

    // Members in strict chronological order.
    const members = [...bucket]
      .sort((a, b) => a.tick - b.tick || a.hi - b.hi || a.order - b.order)
      .map((it) => it.node);
    const id = `${CLUSTER_ID_PREFIX}${track}:${clusterIdx++}`;
    const entry = buildClusterEntry(id, track, members, origin);
    clusters.set(id, entry.meta);
    for (const mid of entry.meta.memberIds) memberToCluster.set(mid, id);
    outFinite.push({
      node: entry.node,
      sortTick: entry.meta.tickLo,
      sortHi: entry.meta.tickHi,
      order: bucket[0].order,
    });
  }

  if (clusters.size === 0) {
    return { graph, clusters, memberToCluster };
  }

  outFinite.sort((a, b) => a.sortTick - b.sortTick || a.sortHi - b.sortHi || a.order - b.order);
  const finalNodes = [...undated, ...outFinite.map((x) => x.node)];
  const validIds = new Set(finalNodes.map((n) => n.id));
  const finalEdges = remapCompressedEdges(graph.edges, memberToCluster, validIds);
  return {
    graph: { ...graph, nodes: finalNodes, edges: finalEdges },
    clusters,
    memberToCluster,
  };
}

function findPrevAnchor(sorted: readonly number[], lo: number): number {
  if (!sorted.length || lo <= sorted[0]) return -Infinity;
  let l = 0;
  let r = sorted.length - 1;
  let ans = -Infinity;
  while (l <= r) {
    const m = (l + r) >> 1;
    if (sorted[m] < lo) {
      ans = sorted[m];
      l = m + 1;
    } else {
      r = m - 1;
    }
  }
  return ans;
}

function findNextAnchor(sorted: readonly number[], hi: number): number {
  if (!sorted.length || hi >= sorted[sorted.length - 1]) return Infinity;
  let l = 0;
  let r = sorted.length - 1;
  let ans = Infinity;
  while (l <= r) {
    const m = (l + r) >> 1;
    if (sorted[m] > hi) {
      ans = sorted[m];
      r = m - 1;
    } else {
      l = m + 1;
    }
  }
  return ans;
}

/**
 * Compute the Focus+Context local accordion window for a clicked node or Cluster Card.
 * Returns `null` in `'union'` mode or when clicking a primary event whose slot has no
 * clustered/dense compressed events (cleanly collapsing any previously expanded slice).
 */
export function computeExpandWindow(
  source: { pack: GraphData; current: GraphData },
  mode: CompareBalanceMode,
  clickedId: string,
  basePlan: BalancedComparisonPlan,
): CompareExpandWindow | null {
  if (!clickedId || mode === 'union' || basePlan.axis.effectiveMode === 'union') return null;

  const compressedTrack: 'pack' | 'play' = mode === 'canon' ? 'play' : 'pack';
  const primaryGraph = mode === 'canon' ? source.pack : source.current;
  const compressedGraph = mode === 'canon' ? source.current : source.pack;

  // Case A: clicked a Cluster Card directly.
  const directCluster = basePlan.baseClusters.get(clickedId) ?? basePlan.clusters.get(clickedId);
  if (directCluster && directCluster.track === compressedTrack && directCluster.memberIds.length > 0) {
    return {
      sourceId: clickedId,
      compressedTrack,
      winLo: directCluster.tickLo,
      winHi: directCluster.tickHi,
      expandedNodeIds: [...directCluster.memberIds],
      expandedCount: directCluster.memberIds.length,
    };
  }

  // Index unexpanded clusters by compressed member ID for whole-cluster closure.
  const baseClusterByMember = new Map<string, ClusterCardMeta>();
  for (const meta of basePlan.baseClusters.values()) {
    if (meta.track !== compressedTrack) continue;
    for (const mid of meta.memberIds) baseClusterByMember.set(mid, meta);
  }

  // Case B: clicked a node on the PRIMARY track.
  const primaryNode = primaryGraph.nodes.find((n) => n.id === clickedId);
  if (primaryNode) {
    const ePaired = new Set(primaryNode.paired ?? []);
    const hasFiniteE = Number.isFinite(primaryNode.tick);
    const eLo = primaryNode.tick;
    const eHi = hasFiniteE ? nodeHi(primaryNode) : NaN;

    const primaryAnchors = collectNodeTicks(primaryGraph.nodes);
    const anchorPool = primaryAnchors.length > 0 ? primaryAnchors : basePlan.axis.primaryBps;
    const prevAnchor = hasFiniteE ? findPrevAnchor(anchorPool, eLo) : -Infinity;
    const nextAnchor = hasFiniteE ? findNextAnchor(anchorPool, eHi) : Infinity;

    const candidateIds = new Set<string>();
    const compressedById = new Map<string, { node: GNode; order: number }>();

    for (let i = 0; i < compressedGraph.nodes.length; i++) {
      const c = compressedGraph.nodes[i];
      compressedById.set(c.id, { node: c, order: i });
      const pairedMatch = ePaired.has(c.id) || (c.paired?.includes(primaryNode.id) ?? false);
      let windowMatch = false;
      if (hasFiniteE && Number.isFinite(c.tick)) {
        const cLo = c.tick;
        const cHi = nodeHi(c);
        const overlapsE = cLo <= eHi && cHi >= eLo;
        const insideSlot = cLo > prevAnchor && cHi < nextAnchor;
        windowMatch = overlapsE || insideSlot;
      }
      if (pairedMatch || windowMatch) candidateIds.add(c.id);
    }

    if (candidateIds.size === 0) return null;

    let touchesCluster = false;
    for (const cid of candidateIds) {
      if (baseClusterByMember.has(cid)) {
        touchesCluster = true;
        break;
      }
    }

    // Clean no-op guard: if none of the candidates are compressed/clustered and count < threshold, collapse.
    if (!touchesCluster && candidateIds.size < CLUSTER_THRESHOLD) return null;

    // Expand whole clusters touched by any candidate so clicking E never splits a cluster halfway.
    const expandedIdSet = new Set<string>();
    for (const cid of candidateIds) {
      const cl = baseClusterByMember.get(cid);
      if (cl) {
        for (const mid of cl.memberIds) expandedIdSet.add(mid);
      } else {
        expandedIdSet.add(cid);
      }
    }

    const expandedEntries: { node: GNode; hi: number; order: number }[] = [];
    let winLo = Infinity;
    let winHi = -Infinity;
    for (const id of expandedIdSet) {
      const rec = compressedById.get(id);
      if (!rec || !Number.isFinite(rec.node.tick)) continue;
      const hi = nodeHi(rec.node);
      expandedEntries.push({ node: rec.node, hi, order: rec.order });
      if (rec.node.tick < winLo) winLo = rec.node.tick;
      if (hi > winHi) winHi = hi;
    }

    if (expandedEntries.length === 0) return null;

    expandedEntries.sort(
      (a, b) => a.node.tick - b.node.tick || a.hi - b.hi || a.order - b.order,
    );
    const expandedNodeIds = expandedEntries.map((e) => e.node.id);
    return {
      sourceId: clickedId,
      compressedTrack,
      winLo,
      winHi,
      expandedNodeIds,
      expandedCount: expandedNodeIds.length,
    };
  }

  // Case C fallback: clicked a compressed-side node that belongs to a cluster in baseClusters
  // (e.g. clicking an event row inside the Cluster Detail panel or jumping to a paired peer).
  const containingCluster = baseClusterByMember.get(clickedId);
  if (containingCluster) {
    return {
      sourceId: containingCluster.id,
      compressedTrack,
      winLo: containingCluster.tickLo,
      winHi: containingCluster.tickHi,
      expandedNodeIds: [...containingCluster.memberIds],
      expandedCount: containingCluster.memberIds.length,
    };
  }

  return null;
}

/**
 * Main entry: build the balanced comparison axis, unexpanded `baseClusters`, and active
 * compressed-side clustered/expanded tracks in one pass.
 */
export function buildBalancedComparison(input: BalancedComparisonInput): BalancedComparisonPlan {
  const axis = buildBalancedAxis(input);

  if (axis.effectiveMode === 'union' || input.searching) {
    return {
      axis,
      pack: input.pack,
      current: input.current,
      clusters: new Map(),
      memberToCluster: new Map(),
      baseClusters: new Map(),
    };
  }

  const compressedTrack: 'pack' | 'play' = axis.effectiveMode === 'canon' ? 'play' : 'pack';
  const primaryGraph = axis.effectiveMode === 'canon' ? input.pack : input.current;
  const compressedGraph = axis.effectiveMode === 'canon' ? input.current : input.pack;
  const eraAnchors = collectNodeTicks(primaryGraph.nodes);
  const origin = resolveOrigin(input.pack, input.current);

  const baseResult = clusterCompressedTrack(compressedTrack, compressedGraph, {
    baseSc: axis.baseSc,
    eraAnchors,
    origin,
  });

  let finalCompressed = baseResult.graph;
  let clusters = baseResult.clusters;
  let memberToCluster = baseResult.memberToCluster;

  if (axis.expandBand && input.expand && input.expand.expandedNodeIds.length > 0) {
    const rawIds = new Set(input.expand.expandedNodeIds);
    const expandedIds = new Set<string>();
    const { winLo, winHi } = axis.expandBand;
    for (let i = 0; i < compressedGraph.nodes.length; i++) {
      const n = compressedGraph.nodes[i];
      if (!rawIds.has(n.id) || !Number.isFinite(n.tick)) continue;
      const hi = nodeHi(n);
      if (hi < winLo || n.tick > winHi) continue;
      expandedIds.add(n.id);
    }
    const expandedResult = clusterCompressedTrack(compressedTrack, compressedGraph, {
      baseSc: axis.baseSc,
      eraAnchors,
      expandedIds,
      origin,
      baseClusters: baseResult.clusters,
    });
    finalCompressed = expandedResult.graph;
    clusters = expandedResult.clusters;
    memberToCluster = expandedResult.memberToCluster;
  }

  return {
    axis,
    pack: compressedTrack === 'pack' ? finalCompressed : input.pack,
    current: compressedTrack === 'play' ? finalCompressed : input.current,
    clusters,
    memberToCluster,
    baseClusters: baseResult.clusters,
  };
}
