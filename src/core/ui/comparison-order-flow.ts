import { alignStory, tag, type PlayLink } from './alignment';
import { comparisonData } from './comparison';
import { causeLabel, type Projection } from './comparison-projection';
import { graphLayout, type GEdge, type GNode, type GraphData, type GraphLayout } from './graph';
import { alignmentEvidence, buildOverview, packOverview, type OverviewData, type OverviewNode } from './overview-model';
import type { AlignmentMark } from '../runtime/alignment-marks';

export type CompareMapView = 'order-flow' | 'calendar';
export type OrderPhase = 'before' | 'done' | 'next' | 'pending';

export interface OrderFlowEdgeMeta {
  longSpan?: boolean;
  spanRanks?: number;
}

export type OrderFlowNode = GNode & {
  orderPhase?: OrderPhase;
  orderRank?: number;
  orderChapter?: string;
};

export type OrderFlowEdge = GEdge & OrderFlowEdgeMeta;

export interface OrderFlowBundle {
  top: GraphData;
  bottom: GraphData;
  totalScenes: number;
  nextRank: number;
  causalEdges: number;
  verifiedPairs: number;
  guessPairs: number;
}

const W = 208;
const H = 46;
const COL_GAP = 54;
const ROW_GAP = 16;
const TOP_PAD = 40;
const LEFT_PAD = 48;
const BOTTOM_PAD = 24;
const MAX_ROWS = 3;
const LINEAR_ROWS = 2;

const PHASE_LABEL: Record<OrderPhase, string> = {
  before: '起点前',
  done: '已推进',
  next: '下一幕',
  pending: '待推进',
};

const KIND_PRIORITY: Record<Projection['kind'], number> = {
  diverged: 4,
  partial: 3,
  match: 2,
  guess: 1,
};

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const clip = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);

const textW = (s: string, px: number) => [...s].reduce((a, c) => a + (/[\u0000-\u00ff]/.test(c) ? px * 0.56 : px), 0);

function clipToWidth(s: string, maxW: number, px: number): string {
  if (textW(s, px) <= maxW) return s;
  const chars = [...s];
  let out = '';
  let w = px; // reserve width for trailing ellipsis
  for (const ch of chars) {
    const cw = /[\u0000-\u00ff]/.test(ch) ? px * 0.56 : px;
    if (w + cw > maxW) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

function mainOrderScenes(pack: GraphData | null | undefined): OverviewNode[] {
  if (!pack) return [];
  const existing = pack.overview?.lanes.find((l) => l.side === 'pack' && l.id === 'order');
  if (existing) return existing.nodes;
  if (!pack.order?.scenes.length) return [];
  return packOverview(pack).lanes.find((l) => l.side === 'pack' && l.id === 'order')?.nodes || [];
}

/** True when the pack carries at least one main-order scene. */
export function hasOrderFlow(pack: GraphData | null | undefined): boolean {
  return mainOrderScenes(pack).length >= 1;
}

/** Prefer the 2D order-flow map by default when an ordered pack has >= 5 main scenes
 *  and the calendar top track is sparse (<= 3 nodes). Traditional & richly-mapped packs stay on calendar. */
export function shouldPreferOrderFlow(pack: GraphData, calendarTopTrack: GraphData): boolean {
  return mainOrderScenes(pack).length >= 5 && calendarTopTrack.nodes.length <= 3;
}

function derivePhase(order: GraphData['order'], index: number): OrderPhase {
  if (!order) return 'pending';
  if (index < order.start) return 'before';
  if (index < order.at) return 'done';
  if (index === order.at) return 'next';
  return 'pending';
}

function projectionOf(original: OverviewNode, rank: number, link: PlayLink): Projection {
  if (link.kind === 'guess') {
    return {
      originalId: original.id,
      rank,
      kind: 'guess',
      guess: true,
      label: '本地推测 · 推测对应',
      reason: link.reason,
      impact: link.impact,
    };
  }
  const kind = link.kind as 'match' | 'partial' | 'diverged';
  const label = (link.manual ? '手动' : link.ai ? 'AI' : '本局记录') + ' · ' + tag[kind];
  return {
    originalId: original.id,
    rank,
    kind,
    label,
    reason: link.reason,
    impact: link.impact,
  };
}

/** Build the upper main-order causal flow track and independent lower playthrough track.
 *  Read-only: never mutates pack/current, never adds side-line swimlanes, never turns guesses into causal edges. */
export function orderFlowTracks(
  pack: GraphData,
  current: GraphData,
  read?: (data: OverviewData) => AlignmentMark[],
  includeGuesses = false,
): OrderFlowBundle {
  const [, bottom] = comparisonData(pack, current, '');
  const data = buildOverview(pack, current, 'compare');
  const orderLane = data.lanes.find((l) => l.side === 'pack' && l.id === 'order');
  const scenes = orderLane?.nodes || [];
  const played = new Map(bottom.nodes.map((n) => [n.id, n]));
  const linksByOriginal = new Map<string, PlayLink[]>();

  if (scenes.length && current.nodes.length) {
    const { columns } = alignStory(data, alignmentEvidence(pack, current, data), read?.(data) || [], includeGuesses);
    for (const { original, links } of columns) {
      if (!original) continue;
      for (const link of links) {
        const isGuess = includeGuesses && link.kind === 'guess';
        if (link.unclear || (!isGuess && link.kind !== 'match' && link.kind !== 'partial' && link.kind !== 'diverged')) continue;
        const play = played.get(link.play.id);
        if (!play || play.inProgress) continue;
        const arr = linksByOriginal.get(original.id) || [];
        if (!arr.some((x) => x.play.id === link.play.id && x.kind === link.kind)) arr.push(link);
        linksByOriginal.set(original.id, arr);
      }
    }
  }

  const sceneRankByOriginalId = new Map<string, number>();
  const topNodes: OrderFlowNode[] = [];
  let verifiedPairs = 0;
  let guessPairs = 0;
  let nextRank = 0;

  scenes.forEach((s, index) => {
    const rank = s.rank ?? index + 1;
    const phase: OrderPhase = s.phase ?? derivePhase(pack.order, index);
    if (phase === 'next' && !nextRank) nextRank = rank;
    sceneRankByOriginalId.set(s.id, rank);

    const nodeId = 'order:' + s.id;
    const rawMatched = linksByOriginal.get(s.id) || [];
    const hasVerified = rawMatched.some((l) => l.kind !== 'guess');
    const matched = hasVerified ? rawMatched.filter((l) => l.kind !== 'guess') : rawMatched;
    const pairedIds: string[] = [];
    const seenPlay = new Set<string>();
    let bestProj: Projection | undefined;
    let bestScore = 0;

    // Sort paired play events chronologically so paired[0] is the earliest matching occurrence
    const sortedLinks = [...matched].sort((a, b) => (played.get(a.play.id)?.tick ?? 0) - (played.get(b.play.id)?.tick ?? 0));
    for (const link of sortedLinks) {
      const play = played.get(link.play.id);
      if (!play) continue;
      const proj = projectionOf(s, rank, link);
      const score = KIND_PRIORITY[proj.kind];
      if (score > bestScore) {
        bestScore = score;
        bestProj = proj;
      }
      if (!seenPlay.has(play.id)) {
        seenPlay.add(play.id);
        pairedIds.push(play.id);
        if (link.kind === 'guess') guessPairs++;
        else verifiedPairs++;
        if (!play.paired?.includes(nodeId)) (play.paired ??= []).push(nodeId);
      }
    }

    const stateLabel = PHASE_LABEL[phase];
    const short = bestProj
      ? (bestProj.guess ? '本地推测' : bestProj.label) + (pairedIds.length > 1 ? ` · ${pairedIds.length}处` : '')
      : stateLabel + (s.chapter ? ' · ' + s.chapter : '');
    const when = bestProj
      ? bestProj.guess
        ? `${stateLabel} · 本地免费推测（0 费用，未经 AI 核实）`
        : `${stateLabel} · ${bestProj.label}`
      : `${stateLabel} · 第 ${rank} 幕 · 按剧情顺位推进`;

    const detail: string[] = [];
    if (s.chapter) detail.push('章节 · ' + s.chapter);
    if (s.source) detail.push(s.source);

    topNodes.push({
      id: nodeId,
      title: `第 ${rank} 幕 · ${s.title}`,
      summary: s.summary,
      lane: 'FREE',
      tick: rank,
      short,
      when,
      detail,
      orderPhase: phase,
      orderRank: rank,
      orderChapter: s.chapter,
      ...(pairedIds.length ? { paired: pairedIds } : {}),
      ...(bestProj ? { projection: bestProj } : {}),
    });
  });

  if (!nextRank && scenes.length) {
    nextRank = pack.order ? Math.max(1, Math.min(pack.order.at + 1, scenes.length + 1)) : 1;
  }

  // Only genuine enables edges whose endpoints both belong to the main order lane.
  // Never turn local guesses into causal edges.
  const topEdges: OrderFlowEdge[] = [];
  const seenEdges = new Set<string>();
  for (const e of data.edges) {
    if (e.kind !== 'enables' || e.from === e.to) continue;
    const fromRank = sceneRankByOriginalId.get(e.from);
    const toRank = sceneRankByOriginalId.get(e.to);
    if (fromRank === undefined || toRank === undefined) continue;
    const from = 'order:' + e.from;
    const to = 'order:' + e.to;
    const key = JSON.stringify([from, to]);
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    const spanRanks = Math.abs(toRank - fromRank);
    topEdges.push({
      from,
      to,
      kind: e.kind,
      ...(e.note !== undefined ? { note: e.note } : {}),
      spanRanks,
      ...(spanRanks > 4 ? { longSpan: true } : {}),
    });
  }

  const top: GraphData = {
    nodes: topNodes as GNode[],
    edges: topEdges as GEdge[],
    nowTick: nextRank > 0 ? nextRank : null,
    arcs: [],
    origin: pack.origin ?? null,
    order: pack.order,
    overview: pack.overview,
  };

  return {
    top,
    bottom,
    totalScenes: scenes.length,
    nextRank,
    causalEdges: topEdges.length,
    verifiedPairs,
    guessPairs,
  };
}

/** Search main-order scenes (rank/title/summary/source/chapter/pair reason/impact) and lower play events.
 *  Preserves paired counterparts bidirectionally and prunes unrelated edges without mutating source bundle. */
export function filterOrderFlow(bundle: OrderFlowBundle, query: string): OrderFlowBundle {
  const q = query.trim().toLowerCase();
  if (!q) return bundle;
  const rankQuery = /^第\s*(\d+)\s*幕$/.exec(q);
  const keep = new Set<string>();

  for (const raw of bundle.top.nodes) {
    const n = raw as OrderFlowNode;
    const p = n.projection;
    const rank = n.orderRank ?? p?.rank;
    const match = rankQuery
      ? rank === Number(rankQuery[1])
      : [
          n.title,
          n.summary,
          n.when,
          n.orderChapter || '',
          rank ? `第${rank}幕` : '',
          ...(n.detail || []),
          p?.label || '',
          p?.reason || '',
          p?.impact || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
    if (!match) continue;
    keep.add(n.id);
    for (const peer of n.paired || []) keep.add(peer);
  }

  for (const n of bundle.bottom.nodes) {
    const match =
      !rankQuery &&
      [n.title, n.summary, n.when, ...(n.refs || []).map((r) => r.name), ...(n.detail || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    if (!match) continue;
    keep.add(n.id);
    for (const peer of n.paired || []) keep.add(peer);
  }

  const topNodes = bundle.top.nodes
    .filter((n) => keep.has(n.id))
    .map((n) => (n.paired ? { ...n, paired: n.paired.filter((id) => keep.has(id)) } : n));
  const topEdges = bundle.top.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const bottomNodes = bundle.bottom.nodes
    .filter((n) => keep.has(n.id))
    .map((n) => (n.paired ? { ...n, paired: n.paired.filter((id) => keep.has(id)) } : n));
  const bottomEdges = bundle.bottom.edges.filter((e) => keep.has(e.from) && keep.has(e.to));

  let verifiedPairs = 0;
  let guessPairs = 0;
  for (const n of topNodes) {
    if (!n.paired?.length || !n.projection) continue;
    if (n.projection.kind === 'guess') guessPairs += n.paired.length;
    else verifiedPairs += n.paired.length;
  }

  return {
    top: { ...bundle.top, nodes: topNodes, edges: topEdges },
    bottom: { ...bundle.bottom, nodes: bottomNodes, edges: bottomEdges },
    totalScenes: bundle.totalScenes,
    nextRank: bundle.nextRank,
    causalEdges: topEdges.length,
    verifiedPairs,
    guessPairs,
  };
}

type PlacedNode = GraphLayout['L']['placed'][number];

function emptyBottomLayout(g: GraphData): GraphLayout {
  return {
    g,
    mode: 'current',
    L: {
      placed: [],
      width: 400,
      height: 120,
      laneY: { HARD: [0, 0], SOFT: [0, 0], FREE: [0, 0], RUNTIME: [0, 0] },
      ticks: [],
      nowX: null,
      axisStart: 0,
    },
    pos: new Map(),
  };
}

/** 2D bounded topological layout for main-order causal flow.
 *  - Fixed card geometry: W=208, H=46, COL_GAP=54, ROW_GAP=16, TOP_PAD=40, max 3 rows per column (<=234px).
 *  - Every forward causal edge (from.rank < to.rank) strictly flows left-to-right (col(to) > col(from)).
 *  - Marks long-span edges (spanRanks > 4 && colSpan > 2) with longSpan: true.
 *  - Independent bottom playthrough layout via standard graphLayout(bundle.bottom, 'current'). */
export function orderFlowLayout(
  bundle: OrderFlowBundle,
  includeBottom = true,
): { both: GraphData; tracks: [GraphLayout, GraphLayout]; topLayout: GraphLayout; colOf: Map<string, number> } {
  const ordered = ([...bundle.top.nodes] as OrderFlowNode[]).sort(
    (a, b) => (a.orderRank ?? a.tick) - (b.orderRank ?? b.tick),
  );
  const rankOf = new Map<string, number>();
  ordered.forEach((n, idx) => rankOf.set(n.id, n.orderRank ?? (Number.isFinite(n.tick) ? n.tick : idx + 1)));

  // Forward-only causal predecessors (strictly acyclic by rank)
  const forwardIn = new Map<string, string[]>();
  const directLinked = new Set<string>();
  for (const e of bundle.top.edges) {
    directLinked.add(JSON.stringify([e.from, e.to]));
    directLinked.add(JSON.stringify([e.to, e.from]));
    const rf = rankOf.get(e.from);
    const rt = rankOf.get(e.to);
    if (rf !== undefined && rt !== undefined && rf < rt) {
      const list = forwardIn.get(e.to) || [];
      list.push(e.from);
      forwardIn.set(e.to, list);
    }
  }

  const colOf = new Map<string, number>();
  const colRows = new Map<number, OrderFlowNode[]>();
  const colPreds = new Map<number, Set<string>>();
  let frontierCol = 0;
  let prevChapter: string | undefined;

  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i];
    const preds = forwardIn.get(n.id) || [];
    let maxPredCol = 0;
    for (const p of preds) {
      const pc = colOf.get(p);
      if (pc !== undefined && pc + 1 > maxPredCol) maxPredCol = pc + 1;
    }

    const chapterChanged = i > 0 && !!n.orderChapter && !!prevChapter && n.orderChapter !== prevChapter;
    let col = i === 0 ? 0 : Math.max(frontierCol, maxPredCol);

    if (i > 0) {
      if (chapterChanged && col <= frontierCol) {
        col = frontierCol + 1;
      } else if (col === frontierCol) {
        const curCount = colRows.get(col)?.length || 0;
        const existingPreds = colPreds.get(col);
        const causalBranch =
          preds.length > 0 &&
          (preds.some((p) => colOf.get(p) === col - 1) || (!!existingPreds && preds.some((p) => existingPreds.has(p))));
        const cap = causalBranch ? MAX_ROWS : LINEAR_ROWS;
        if (curCount >= cap) col = frontierCol + 1;
      }
      while ((colRows.get(col)?.length || 0) >= MAX_ROWS) col++;
    }

    colOf.set(n.id, col);
    if (!colRows.has(col)) colRows.set(col, []);
    colRows.get(col)!.push(n);
    if (preds.length) {
      if (!colPreds.has(col)) colPreds.set(col, new Set());
      for (const p of preds) colPreds.get(col)!.add(p);
    }
    if (col > frontierCol) frontierCol = col;
    if (n.orderChapter) prevChapter = n.orderChapter;
  }

  // Refine edge longSpan with actual column span (spanRanks > 4 && colSpan > 2)
  const annotatedEdges: OrderFlowEdge[] = bundle.top.edges.map((raw) => {
    const e = raw as OrderFlowEdge;
    const rf = rankOf.get(e.from) ?? 0;
    const rt = rankOf.get(e.to) ?? 0;
    const spanRanks = Math.abs(rt - rf);
    const cf = colOf.get(e.from) ?? 0;
    const ct = colOf.get(e.to) ?? 0;
    const spanCols = Math.abs(ct - cf);
    const longSpan = spanRanks > 4 && spanCols > 2;
    return {
      from: e.from,
      to: e.to,
      kind: e.kind,
      ...(e.note !== undefined ? { note: e.note } : {}),
      spanRanks,
      ...(longSpan ? { longSpan: true } : {}),
    };
  });

  const placed: PlacedNode[] = [];
  let maxRow = 0;
  let maxCol = 0;
  let nowX: number | null = null;

  for (const [col, list] of [...colRows.entries()].sort((a, b) => a[0] - b[0])) {
    if (col > maxCol) maxCol = col;
    list.forEach((n, row) => {
      if (row > maxRow) maxRow = row;
      const x = LEFT_PAD + col * (W + COL_GAP);
      const y = TOP_PAD + row * (H + ROW_GAP);
      const subText = n.sub || n.short || n.when.split(' · ')[0];
      const item: PlacedNode = {
        ...(n as GNode),
        sub: subText,
        x,
        y,
        w: W,
        inside: true,
        title2: clipToWidth(n.title, W - 16, n.paired?.length ? 13.5 : 12.5),
        sub2: clipToWidth(subText, W - 16, n.paired?.length ? 12 : 10.5),
      };
      placed.push(item);
      if (n.orderPhase === 'next' || (nowX === null && bundle.nextRank > 0 && rankOf.get(n.id) === bundle.nextRank)) {
        nowX = x;
      }
    });
  }

  // Build crisp rank/chapter/next ticks (at most one tick per column, prioritized next > chapter > first > interval)
  const interval = bundle.totalScenes > 80 ? 10 : 5;
  const tickByCol = new Map<number, { x: number; label: string; major: boolean; priority: number }>();
  const setTick = (col: number, label: string, major: boolean, priority: number) => {
    const prev = tickByCol.get(col);
    if (!prev || priority > prev.priority) {
      tickByCol.set(col, { x: LEFT_PAD + col * (W + COL_GAP), label, major, priority });
    }
  };

  let lastTickChapter: string | undefined;
  ordered.forEach((n, i) => {
    const col = colOf.get(n.id)!;
    const rank = rankOf.get(n.id)!;
    const ch = n.orderChapter;
    if (n.orderPhase === 'next' || (bundle.nextRank > 0 && rank === bundle.nextRank)) {
      setTick(col, `下一幕 · 第 ${rank} 幕`, true, 4);
    } else if (i === 0) {
      setTick(col, ch ? `第 ${rank} 幕 · ${clip(ch, 8)}` : `第 ${rank} 幕`, true, 3);
    } else if (ch && lastTickChapter && ch !== lastTickChapter) {
      setTick(col, `第 ${rank} 幕 · ${clip(ch, 8)}`, true, 3);
    } else if (rank % interval === 0) {
      setTick(col, `第 ${rank} 幕`, false, 1);
    }
    if (ch) lastTickChapter = ch;
  });

  const ticks = [...tickByCol.values()]
    .sort((a, b) => a.x - b.x)
    .map(({ x, label, major }) => ({ x, label, major }));

  // Adjacent rank sequence guides only where no direct causal edge already connects them
  const guides: GEdge[] = [];
  for (let i = 0; i + 1 < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[i + 1];
    const ra = rankOf.get(a.id)!;
    const rb = rankOf.get(b.id)!;
    if (rb === ra + 1 && !directLinked.has(JSON.stringify([a.id, b.id]))) {
      guides.push({ from: a.id, to: b.id, kind: 'precedes' });
    }
  }

  const rowCount = placed.length ? maxRow + 1 : 1;
  const width = placed.length ? LEFT_PAD + (maxCol + 1) * (W + COL_GAP) + 40 : 400;
  const height = TOP_PAD + rowCount * H + Math.max(0, rowCount - 1) * ROW_GAP + BOTTOM_PAD;

  const topGraph: GraphData = { ...bundle.top, edges: annotatedEdges as GEdge[] };
  const topLayout: GraphLayout = {
    g: topGraph,
    mode: 'pack',
    L: {
      placed,
      width,
      height,
      // Suppress calendar swimlane labels on the order-flow track
      laneY: { HARD: [0, 0], SOFT: [0, 0], FREE: [0, 0], RUNTIME: [0, 0] },
      ticks,
      nowX,
      axisStart: 0,
    },
    pos: new Map(placed.map((p) => [p.id, p])),
    guides,
  };

  const bottomLayout = includeBottom ? graphLayout(bundle.bottom, 'current') : emptyBottomLayout(bundle.bottom);
  const both: GraphData = {
    ...bundle.bottom,
    nodes: [...topGraph.nodes, ...bundle.bottom.nodes],
    edges: [...topGraph.edges, ...bundle.bottom.edges],
  };

  return {
    both,
    tracks: [topLayout, bottomLayout],
    topLayout,
    colOf,
  };
}

/** Detail navigation snippet for a selected order-flow node: prev/next scene buttons + clickable cause/effect links. */
export function orderFlowDetails(_pack: GraphData, top: GraphData, nodeId: string): string {
  const ordered = ([...top.nodes] as OrderFlowNode[]).sort(
    (a, b) => (a.orderRank ?? a.tick) - (b.orderRank ?? b.tick),
  );
  const idx = ordered.findIndex((n) => n.id === nodeId);
  if (idx < 0) return '';
  const cur = ordered[idx];
  const prev = ordered[idx - 1];
  const next = ordered[idx + 1];
  const rank = cur.orderRank ?? cur.tick;
  const byId = new Map(ordered.map((n) => [n.id, n]));

  const navBtn = (target: OrderFlowNode | undefined, label: string) =>
    target
      ? `<button type="button" data-related="${esc(target.id)}">${label}</button>`
      : `<button type="button" disabled>${label}</button>`;

  const links = top.edges
    .filter((e) => e.from === nodeId || e.to === nodeId)
    .map((e) => {
      const isCause = e.to === nodeId;
      const other = byId.get(isCause ? e.from : e.to);
      if (!other) return '';
      return `<div><b>${isCause ? '前因' : '后续'} · ${esc(causeLabel(e.note).replace(/前因$/, ''))}</b>` +
        `<button type="button" data-related="${esc(other.id)}">${esc(other.title)} ›</button>` +
        `${e.note ? `<small>${esc(e.note)}</small>` : ''}</div>`;
    })
    .filter(Boolean)
    .join('');

  return `<section class="cg-story-nav"><div>${navBtn(prev, '‹ 上一幕')}<b>第 ${esc(rank)} 幕</b>${navBtn(next, '下一幕 ›')}</div>${links}</section>`;
}
