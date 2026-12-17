import { formatTick, fromTick } from '../domain/time';
import { fixedDate, stepKey } from '../runtime/original-order';
import { drivesStory, sameWorld, storyLabels, type StoryKind } from '../runtime/story-class';
import type { OriginalEvent, OriginalOrder } from '../runtime/types';
import type { ReplayResult } from '../runtime/replay';
import { comparisonData } from './comparison';
import type { GEdge, GNode, GraphData } from './graph';
import { dayLabel, orderedEvents } from './worldline';

export interface OverviewNode {
  id: string;
  title: string;
  summary: string;
  caption: string;
  source?: string;
  chapter?: string;
  rank?: number;
  phase?: 'next' | 'done' | 'before' | 'pending';
  now?: boolean;
  originalId?: string;
  storyKind?: StoryKind;
}
export interface OverviewLane { id: string; side: 'pack' | 'current'; title: string; nodes: OverviewNode[] }
export type OverviewEdgeRelation = 'precedes' | 'requires' | 'causes' | 'depends_on' | 'motivates' | 'may_affect';
export type OriginalStoryEdge = { from: string; to: string; relation: OverviewEdgeRelation; note?: string };
export type OverviewEdge = GEdge & { relation?: OverviewEdgeRelation };
const VALID_RELATIONS = new Set<OverviewEdgeRelation>(['precedes', 'requires', 'causes', 'depends_on', 'motivates', 'may_affect']);
export interface OverviewData {
  lanes: OverviewLane[];
  edges: OverviewEdge[];
  /** Compare-only evidence retained on the source graph. Never an individual enactment edge. */
  enactedGroups?: { from: string; to: string[] }[];
}
export interface AlignmentEvidence {
  originalId: string;
  playId?: string;
  kind: 'match' | 'diverged' | 'omitted';
  reason: string;
}

const packTitles = {
  order: '原作顺位', fixed: '固定日期', history: '历史与前情 · 可选', side: '支线 · 可选',
  past:'人物往事 · 仅作背景', fiction:'虚构作品 · 仅作资料', rule:'世界规则 · 常设', unknown:'待确认 · 仅作资料',
  character: '人物故事 · 可选', extra: '其他原作 · 可加入顺位',
  HARD: '历史包 · 必然', SOFT: '历史包 · 重要', FREE: '历史包 · 背景', RUNTIME: '历史包 · 其他',
};
const playTitles = { play: '本局经历', offscreen: '本局 · 场外', bootstrap: '本局 · 开局背景', intervention: '本局 · 手动干预' };

function tracks<K extends string>(side: OverviewLane['side'], titles: Record<K, string>) {
  const lanes = (Object.keys(titles) as K[]).map((id): OverviewLane => ({ id, side, title: titles[id], nodes: [] }));
  const byId = new Map(lanes.map(l => [l.id, l.nodes]));
  return {
    add(id: K, node: OverviewNode) { byId.get(id)!.push(node); },
    filled() { return lanes.filter(l => l.nodes.length); },
  };
}

// Old saves only identify a book, entry and fragment. Group fragments of the
// same entry, without turning the book UID into a chapter number or a rank.
function sourceGroup(source = '') {
  return source.replace(/( · #[^·]+?) · 第 \d+ 段$/, '$1') || undefined;
}

function optionalTrack(row: OriginalEvent) {
  if(row.story&&row.story.kind!=='main'&&Object.hasOwn(storyLabels,row.story.kind))return row.story.kind;
  if (fixedDate(row)) return 'fixed';
  const label = row.source + '\n' + row.title;
  if (/伴星|同伴剧情|(?:人物|角色)(?:档案|传记|小传|生平|故事|资料|剧情|任务)|\b(?:biography|character (?:profile|story)|companion (?:quest|story))\b/i.test(label)
    || /^原作参考（原作进程·本章伴星第/.test(row.summary)) return 'character';
  if (/支线|番外|外传|可选任务|\bside\s*(?:story|quest)\b/i.test(label)) return 'side';
  if (/原文时距推定/.test(row.timeNote) || /保留旧事时间/.test(row.editNote || '')
    || /前史|世界历史|历史年表|背景故事|前情回顾|\bbackstory\b/i.test(label)
    || /^(?:回忆|追忆|前情|童年|幼年|昔日|往事|倒叙|flashback\b)/i.test(row.title)) return 'history';
  return 'extra';
}

function referenceNode(row: OriginalEvent, origin: GraphData['origin'], rank?: number): OverviewNode {
  const [day, time] = formatTick(row.tick, origin).split(' ');
  const clock = /时刻\s*·\s*(?:原文|手动修改)(?:\s|$)/.test(row.timeNote) ? time : '';
  const stamp = rank ? '第 ' + rank + ' 幕' : fixedDate(row) ? day : '';
  const kind=row.story?.kind??(!drivesStory(row)?'fiction':undefined);
  return {
    id: 'ref:' + row.id, originalId: row.id, title: row.title, summary: row.summary,
    source: row.source, chapter: sourceGroup(row.source), rank,
    ...(kind?{storyKind:kind}:{}),
    caption: [stamp, clock,kind&&storyLabels[kind]].filter(Boolean).join(rank ? ' · ' : ' ') || '日期未定',
  };
}

/** Capture the reviewed references BEFORE the calendar drops floating scenes
 * and their causes. An active order is authoritative, including a skipped prefix. */
export function packOverview(pack: GraphData, rows = new Map<string, OriginalEvent>(), order?: OriginalOrder,
  originalEdges?: readonly OriginalStoryEdge[]): OverviewData {
  const group = tracks('pack', packTitles);
  const edges: OverviewEdge[] = [];
  const selected = new Set(order?.ids);
  const strip = pack.order;
  if (strip) {
    // Legacy graphs have scene titles only. Resolve an explicit cause only
    // when it identifies exactly one scene or dated event in that graph.
    const unique = new Map<string, string | null>();
    const remember = (title: string, id: string) => unique.set(title, unique.has(title) ? null : id);
    if (!order) {
      strip.scenes.forEach((s, i) => remember(s.title, 'scene:' + i));
      for (const n of pack.nodes) remember(n.title, 'pack:' + n.id);
    }
    strip.scenes.forEach((s, i) => {
      const row = order && rows.get(order.ids[i]);
      const rank = i + 1;
      const node: OverviewNode = row ? referenceNode(row, pack.origin, rank) : {
        id: 'scene:' + i, title: s.title, summary: s.summary, source: s.source,
        chapter: sourceGroup(s.source), rank, caption: '第 ' + rank + ' 幕',
      };
      node.phase = i < strip.start ? 'before' : i < strip.at ? 'done' : i === strip.at ? 'next' : 'pending';
      group.add('order', node);
      if (!order && s.cause) {
        const from = unique.get(s.cause);
        if (from && from !== node.id) edges.push({ from, to: node.id, kind: 'enables' });
        else node.summary += '\n前因参考 · ' + s.cause;
      }
    });
  }
  const covered = new Set<string>();
  const seenEdges = new Set<string>();
  if (originalEdges?.length) {
    for (const e of originalEdges) {
      if (!e || e.from === e.to || !VALID_RELATIONS.has(e.relation)) continue;
      const fromRow = rows.get(e.from), toRow = rows.get(e.to);
      if (!fromRow || !toRow || !sameWorld(toRow, fromRow)) continue;
      const pair = e.from + '\u0000' + e.to;
      const sig = pair + '\u0000' + e.relation;
      if (seenEdges.has(sig)) continue;
      seenEdges.add(sig);
      covered.add(pair);
      edges.push({ from: 'ref:' + e.from, to: 'ref:' + e.to, kind: 'enables', relation: e.relation, ...(e.note !== undefined ? { note: e.note } : {}) });
    }
  }
  const fixed: OriginalEvent[] = [];
  for (const row of rows.values()) {
    if (!selected.has(row.id)) {
      const lane = optionalTrack(row);
      if (lane === 'fixed') fixed.push(row);
      else group.add(lane, referenceNode(row, pack.origin));
    }
    if (row.causeId && row.causeId !== row.id && rows.has(row.causeId) && sameWorld(row, rows.get(row.causeId)!)
      && !covered.has(row.causeId + '\u0000' + row.id))
      edges.push({ from: 'ref:' + row.causeId, to: 'ref:' + row.id, kind: 'enables', note: row.causeNote });
  }
  // Stable within a day: an automatically filled clock cannot establish order.
  fixed.sort((a, b) => fromTick(a.tick).day - fromTick(b.tick).day);
  for (const row of fixed) group.add('fixed', referenceNode(row, pack.origin));
  const arcs = new Map(pack.arcs.map(a => [a.id, a.title]));
  for (const n of orderedEvents(pack).nodes) {
    group.add(n.lane, {
      id: 'pack:' + n.id, title: n.title, summary: n.summary, caption: n.short || n.when,
      chapter: (n.arc && arcs.get(n.arc)) || dayLabel(n.tick, pack.origin),
    });
  }
  for (const e of pack.edges) edges.push({ ...e, from: 'pack:' + e.from, to: 'pack:' + e.to });
  return { lanes: group.filled(), edges };
}

/** Only attestations for completed steps in the selected replay qualify.
 * Never use other swipes, proximity, scene titles or an assumed next event. */
export function enactedEdges(rows: Map<string, OriginalEvent>, order: OriginalOrder, strip: NonNullable<GraphData['order']>,
  replay: ReplayResult, current: GraphData, groups?: OverviewData['enactedGroups']): OverviewEdge[] {
  if (strip.start < 0 || strip.at <= strip.start) return [];
  const box = new Map<string, string>();
  for (const n of current.nodes) for (const id of n.members || []) box.set(id, n.id);
  for (const [id, d] of replay.state.dispositions) if (d.occurrenceId && d.disposition !== 'omitted') box.set(d.occurrenceId, id);
  const edges: OverviewEdge[] = [];
  let at = strip.start;
  let next = rows.get(order.ids[at]);
  let key = next && stepKey(next, order);
  for (const { interp } of replay.applied) {
    if (!next || !key || at >= strip.at) break;
    if (interp.role !== 'gm' || interp.flashback) continue;
    const hits = interp.records.flatMap(r => r.evidenceKind === 'direct' && !r.triggerCommitId && r.orderStepIds?.includes(key!)
      ? (r.occurrences || []).filter(o => !o.undated && !o.inProgressOf && (o.origin === 'gm' || o.origin === 'player')) : []);
    if (!hits.length) continue;
    const from = 'ref:' + next.id;
    const ids = [...new Set(hits.map(o => o.occurrenceId))];
    const boxes = ids.map(id => box.get(id));
    if (boxes.length === 1 && boxes[0]) {
      edges.push({ from, to: 'play:' + boxes[0], kind: 'enacted', note: '本局已推进这一幕' });
    } else if (boxes.length > 1 && boxes.every(Boolean)) {
      // Keep the group intact even when a digest puts all hits into the same box.
      groups?.push({ from, to: [...new Set(boxes.map(id => 'play:' + id))] });
    }
    next = rows.get(order.ids[++at]);
    key = next && stepKey(next, order);
  }
  return edges;
}

/** Read-only comparison. A time, title, cause, or shared raw ID is never a match by itself. */
export function alignmentEvidence(pack: GraphData | null, current: GraphData | null, data: OverviewData): AlignmentEvidence[] {
  if (!pack || !current) return [];
  const original = new Set<string>(), completed = new Set<string>(), visible = new Set<string>();
  for (const lane of data.lanes) for (const n of lane.nodes) {
    if (lane.side === 'current') visible.add(n.id);
    else if (lane.id === 'order' && n.phase === 'done' && n.id.startsWith('ref:')) completed.add(n.id);
    else if (n.id.startsWith('pack:')) original.add(n.id);
  }
  const evidence: AlignmentEvidence[] = [];
  const history = new Set(pack.nodes.filter(n => !n.masked).map(n => 'pack:' + n.id));
  const played = new Map<string, GNode>();
  for (const n of current.nodes) {
    if (n.masked || n.inProgress) continue;
    const originalId = 'pack:' + n.id, playId = 'play:' + n.id;
    const settled = n.status === 'occurred' || n.status === 'diverged';
    if ((n.lane === 'RUNTIME' ? !n.status || n.status === 'runtime' : settled) && visible.has(playId)) played.set(playId, n);
    if (n.lane === 'RUNTIME' || !history.has(originalId) || !original.has(originalId)) continue;
    const source = n.concluded ? '玩家手动结束' : n.linked && n.forced ? '玩家手动关联' :
      n.linked ? '本局已关联的事件记录' : n.forced ? '强制完成记录' : '本局已生效的历史包记录';
    if (n.status === 'omitted') {
      evidence.push({ originalId, kind: 'omitted', reason: source + '，本局已确认此事未发生。' });
    } else if (settled && visible.has(playId)) {
      const changed = n.status === 'diverged';
      evidence.push({ originalId, playId, kind: changed ? 'diverged' : 'match',
        reason: source + (changed ? '，结果与原作不同。' : '，原作结果成立。') });
    }
  }
  for (const e of data.edges) {
    if (e.kind !== 'enacted' || !completed.has(e.from)) continue;
    const node = played.get(e.to);
    if (node) evidence.push({ originalId: e.from, playId: e.to, kind: 'match',
      reason: (node.members?.length || 0) > 1 ? '这组合并记录中有推进本幕的直接证据。' : '当前回复的直接证据已推进本幕。' });
  }
  for (const group of pack.overview?.enactedGroups || []) {
    if (!completed.has(group.from) || !group.to.every(id => played.has(id))) continue;
    for (const playId of group.to) evidence.push({ originalId: group.from, playId, kind: 'match',
      reason: '本幕的直接证据指向多条事件，成组对应本幕，不能据此判定单条事件独立完成了本幕。' });
  }
  return evidence;
}

function currentOverview(current: GraphData): OverviewData {
  // Reuse the comparison's settled-event, actual time, account and cause rules.
  // Copy only display fields. Neither details nor pack requirements belong here.
  const visible = { ...current, nodes: current.nodes.filter(n => !n.masked) };
  const [, played] = comparisonData({ nodes: [], edges: [], nowTick: null, arcs: [] }, visible, '');
  const group = tracks('current', playTitles);
  const { nodes } = orderedEvents(played);
  let now: OverviewNode | undefined;
  for (const n of nodes) {
    const lane = n.origin === 'offscreen' || n.origin === 'bootstrap' || n.origin === 'intervention' ? n.origin : 'play';
    const undated = /之前某时|some time before/i.test(n.when) || !Number.isFinite(n.tick);
    const node: OverviewNode = {
      id: n.id, title: n.title, summary: n.summary, caption: undated ? n.when : n.short || n.when,
      chapter: undated ? '时间不详' : dayLabel(n.tick, played.origin),
    };
    if (!undated && played.nowTick !== null && n.tick <= played.nowTick) now = node;
    group.add(lane, node);
  }
  if (now) now.now = true;
  return { lanes: group.filled(), edges: played.edges };
}

export function buildOverview(pack: GraphData | null, current: GraphData | null, mode: 'pack' | 'current' | 'compare'): OverviewData {
  const above = mode !== 'current' && pack ? pack.overview || packOverview(pack) : null;
  const below = mode !== 'pack' && current ? currentOverview(current) : null;
  const lanes = [...(above?.lanes || []), ...(below?.lanes || [])];
  const ids = new Set(lanes.flatMap(l => l.nodes.map(n => n.id)));
  const edges = [...(above?.edges || []), ...(below?.edges || [])].filter(e => ids.has(e.from) && ids.has(e.to));
  return { lanes, edges };
}
