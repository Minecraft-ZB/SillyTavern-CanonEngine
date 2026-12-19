// History graph views: the pack's canonical graph and the current playthrough's actual history.
// Pure SVG (no external libraries). Layout: a real time axis left→right (each box spans its event's
// start to end), swim lanes by classification (HARD / SOFT / FREE / 本局事件), greedy row packing inside lanes.
import type { RelationshipMap, RelationshipScope } from '../runtime/relationship-map';
import type { BondTendency, CommunityBridge, CommunityBrief, FactionOverview } from '../runtime/community-graph';
import {
  communityPairKey,
  identityLinkKnowersText,
  identityLinkPillsHtml,
  makeNetwork,
  relationEvidence,
  relationTimelineHtml,
  layoutNetwork,
  networkHtml,
  netDefaults,
  netDetails,
  updateNetwork,
  vertexEntityId,
  type NetworkCommunityOverlay,
  type Reference,
  type Network,
} from './network';
import type { LoadedPack } from '../domain/pack';
import type { OccurrenceEntry, WorldState } from '../domain/reducer';
import type { WorldIndex } from '../domain/world-query';
import { mindClusterOf, resolveIdentityLinks } from '../domain/identity-links';
import { canonicalEntityId } from '../runtime/canonical-entities';
import { playerIdentityId, playerIdentitySource } from '../runtime/player-identity';
import { playerVisible } from '../runtime/views';
import { formatTick, formatStoryTime, occurrenceTime } from '../domain/time';
import { localTime } from '../domain/frames';
import { summaryLines } from '../domain/summary';
import { sceneRoot, segmentSceneChain, uniq } from '../domain/util';
import { defaultFilter, filteredGraph, orderedEvents, dayLabel, eventTime, views, allLanes as LANES, type View } from './worldline';
import { getLang, t } from './i18n';
import { deltaText } from '../domain/delta';
import type { FactDelta, Id, Occurrence } from '../domain/types';
import { comparisonData, filterComparison, mountComparison, type SparseGuideMeta } from './comparison';
import {
  buildBalancedComparison,
  computeExpandWindow,
  isClusterNodeId,
  isNodeInExpandWindow,
  type BalancedComparisonPlan,
  type ClusterCardMeta,
  type CompareBalanceMode,
  type CompareExpandWindow,
  type ExpandBand,
} from './comparison-balance';
import { causeLabel, countLocalGuesses, originalLinks, projectedTracks, sequenceGuides, type Projection } from './comparison-projection';
import { filterOrderFlow, hasOrderFlow, orderFlowDetails, orderFlowLayout, orderFlowTracks, shouldPreferOrderFlow, type CompareMapView, type OrderFlowBundle } from './comparison-order-flow';
import type { AlignmentMark } from '../runtime/alignment-marks';
import type { EngineLivingWorldView } from '../runtime/engine';
import type { LivingWorldAgendaView, LivingWorldMode, LivingWorldPulseView, PulseCircleLayer } from '../runtime/living-world';
import { mountStory } from './comparison-story';
import { mountOverview, type OverviewEditor } from './overview';
import { buildOverview, alignmentEvidence, type OverviewData } from './overview-model';
import { mountAligned, type AlignmentEditor } from './alignment-view';
import { installWorldlineSplits } from './worldline-split';

export type GStatus = 'occurred' | 'diverged' | 'omitted' | 'pending' | 'future' | 'unresolved' | 'unscheduled' | 'runtime';
export interface GNode {
  id: string;
  title: string;
  lane: 'HARD' | 'SOFT' | 'FREE' | 'RUNTIME';
  tick: number;
  /** End of the event's time window (defaults to tick). */
  tickHi?: number;
  /** Second line of the box (set by the renderer). */
  sub?: string;
  /** Display-only alignment. These IDs are never causal edges. */
  paired?: string[];
  projection?: Projection;
  when: string;
  short?: string;
  summary: string;
  /** What happened in play, distinct from the original pack summary. */
  account?: string;
  /** An occurrence can move relative to its pack window. Used only on the actual side of a comparison. */
  actual?: { tick:number; tickHi:number; when:string; short:string };
  refs?: Reference[];
  required?: string | null;
  arc?: string | null;
  status?: GStatus;
  origin?: string;
  detail?: string[];
  masked?: boolean;
  /** The player forced this event to complete ("强制完成"). */
  forced?: boolean;
  /** Shown under way in play; the result is not settled yet. */
  inProgress?: boolean;
  /** Linked by hand to story events (关联本局事件); undone like 强制完成. */
  linked?: boolean;
  /** Concluded by the player from the story (结束事件); undone like 强制完成. */
  concluded?: boolean;
  /** Its 已发生/已改变 was recorded from a chat message and can be re-examined. */
  reanalyzable?: boolean;
  /** A story beat or scene box (本局事件): the occurrences it shows. */
  members?: string[];
  /** After story entries (later developments of a closed event, merged by 重新分析). */
  afterStory?: number;
  /** The player marked this event 关注. */
  focused?: boolean;
  /** Time frames: the frame the event happens in (not the main one), its local start time and its color index. */
  frame?: { id: string; name: string; local: string; idx: number; linked: boolean };
  /** 0-based chat floor where this event was recorded (used to locate the message in chat). */
  floor?: number;
  /** Order-flow display metadata (never persisted; rank is sequence order, not a calendar date). */
  orderPhase?: 'before' | 'done' | 'next' | 'pending';
  orderRank?: number;
  orderChapter?: string;
  /** Compact non-default epistemic/channel/visibility badges (omitted for ordinary face-to-face public events). */
  epistemicBadges?: string[];
}
export interface GEdge { from: string; to: string; kind: string; note?: string; longSpan?: boolean }
export interface GraphData {
  overview?:import('./overview-model').OverviewData;
  order?:{start:number;at:number;scenes:{title:string;summary:string;source:string;cause?:string}[]};
  nodes: GNode[]; edges: GEdge[]; nowTick: number | null; arcs: { id: string; title: string }[]; origin?: { y: number; m: number; d: number } | null;
  /** Time frames (packs that have them): the frames for the legend, and the scene's frame now (current view). */
  frames?: { list: { id: string; name: string; idx: number }[]; now?: { id: string; name: string; local: string | null; main: boolean } | null };
}

const ORIGIN_KEYS = new Set(['player', 'gm', 'canon', 'offscreen', 'bootstrap', 'intervention']);
const originLabel = (o: string) => (ORIGIN_KEYS.has(o) ? t(`g_origin_${o}`) : o);
type EpistemicOcc = Pick<Occurrence, 'actors' | 'channel' | 'channelNote' | 'anonymous' | 'unverified' | 'visibility'>;
function epistemicBadgesFor(occs: EpistemicOcc[]): string[] {
  const badges: string[] = [];
  const push = (s: string) => { if (s && !badges.includes(s)) badges.push(s); };
  for (const o of occs) {
    if (o.channel && o.channel !== 'in_person') push(t(`g_ch_short_${o.channel}`));
    if (o.anonymous) push(t('g_ep_anonymous'));
    if (o.unverified) push(t('g_ep_unverified'));
    if (o.visibility?.mode === 'restricted') push(t('g_vis_restricted'));
    else if (o.visibility?.mode === 'secret') push(t('g_vis_secret'));
  }
  return badges;
}
function epistemicDetailLines(
  L: LoadedPack,
  s: WorldState,
  occs: EpistemicOcc[],
  spoilers: boolean,
  mindCluster?: (id: string) => string[],
): string[] {
  const lines: string[] = [];
  const chParts: string[] = [];
  for (const o of occs) {
    const ch = o.channel && o.channel !== 'in_person' ? t(`g_ch_${o.channel}`) : '';
    const note = (o.channelNote || '').trim();
    const flags: string[] = [];
    if (ch || note) flags.push(ch && note && note !== ch ? `${ch}（${note}）` : (ch || `${t('g_ch_in_person')}（${note}）`));
    if (o.anonymous) flags.push(t('g_ep_anonymous'));
    if (o.unverified) flags.push(t('g_ep_unverified'));
    const text = flags.join(' · ');
    if (text && !chParts.includes(text)) chParts.push(text);
  }
  if (chParts.length) lines.push(t('g_channel') + chParts.join(t('g_semi')));
  const visParts: string[] = [];
  for (const o of occs) {
    if (!o.visibility || o.visibility.mode === 'public') continue;
    const label = t(`g_vis_${o.visibility.mode}`);
    const hide = !spoilers && o.anonymous
      ? new Set((o.actors || []).flatMap((a) => (mindCluster ? mindCluster(a) : [a])))
      : null;
    const who = o.visibility.knower_ids.filter((id) => !hide?.has(id)).map((id) => name(L, id, s)).filter(Boolean);
    const text = who.length ? `${label}（${who.join(t('g_sep'))}）` : label;
    if (!visParts.includes(text)) visParts.push(text);
  }
  if (visParts.length) lines.push(t('g_visibility') + visParts.join(t('g_semi')));
  return lines;
}
/** A text with {name} fields filled in. */
const tf = (key: string, vars: Record<string, string | number>) => t(key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

/** References are explicit: shared involvement in a scene never creates a personal bond. */
function references(L: LoadedPack, s: WorldState | undefined, groups: [string[], Reference['kind']][]) {
  const result = new Map<string, Reference>();
  for (const [ids,kind] of groups) for (const id of ids) {
    const entry = L.entities.get(id) || s?.runtimeEntities.get(id);
    if (!entry || result.has(id)) continue;
    const type = entry.kind === 'person' ? 'Person' : entry.kind === 'place' ? 'Place' : entry.kind === 'organization' ? 'Organization' : null;
    if (type) result.set(id,{ id, name:entry.name, type,kind });
  }
  return [...result.values()];
}

function sceneRefs(L: LoadedPack, s: WorldState, occurrences: {actors: string[]; affected: string[]; locations: string[]; anonymous?: true}[], spoilers = false) {
  return references(L,s,[
    [occurrences.flatMap(x=>x.locations),'At'],
    [occurrences.flatMap(x=>!spoilers && x.anonymous ? [] : x.actors),'Actor'],
    [occurrences.flatMap(x=>x.affected),'Affected'],
  ]);
}

/** Canonical graph straight from the pack (Graph A). */
export function packGraph(L: LoadedPack, origin: { y: number; m: number; d: number } | null): GraphData {
  const nodes: GNode[] = [];
  const frameList = [...L.frames.frames.values()].map((f, idx) => ({ id: f.id, name: f.name, idx }));
  for (const ev of L.pack.events) {
    const ti = L.timeIndex.find((x) => x.id === ev.id);
    const fr = L.frames.frames.get(L.frames.eventFrame.get(ev.id) || '');
    const frame = fr ? { id: fr.id, name: fr.name, local: localTime(fr, ti ? ti.lo : 0), idx: frameList.findIndex((x) => x.id === fr.id), linked: fr.clock.kind === 'linked' } : undefined;
    nodes.push({
      frame,
      refs: references(L,undefined,[[ev.location_ids,'At'],[ev.entity_ids,'Involves']]),
      id: ev.id, title: ev.title, lane: ev.classification, tick: ti ? ti.lo : Number.NEGATIVE_INFINITY, tickHi: ti ? ti.hi : undefined,
      when: ti ? (ti.lo === ti.hi ? formatTick(ti.lo, origin) : `${formatTick(ti.lo, origin)} – ${formatTick(ti.hi, origin)}`) + ` · ${ev.when.label}` : ev.when.label,
      short: ti ? shortRange(ti.lo, ti.hi, origin) : ev.when.label,
      // a structured summary one section per line (the details panel keeps line breaks)
      summary: ev.sections ? summaryLines(ev.sections, /^zh/i.test(L.pack.language)).join('\n') : ev.summary, required: ev.required_description, arc: ev.arc_id,
      detail: [
        ...(frame ? [tf('g_frame', { name: frame.name, local: frame.local, until: ti && ti.hi > ti.lo ? tf('g_frameUntil', { t: localTime(fr!, ti.hi) }) : '' })] : []),
        ...(ev.outcomes.length ? [t('g_canonOutcome') + ev.outcomes.map((o) => `${name(L, o.entity_id)}.${o.predicate}=${JSON.stringify(o.value)}`).join(t('g_semi'))] : []),
        ...(ev.author_note ? [t('g_note') + ev.author_note] : []),
      ],
    });
  }
  // a time that is not known is "some time then": events of one afternoon share its window and are shown with it, and
  // with their place in the original order (live: five 大霸星祭 beats all "12:00–17:59" read as at the same time)
  const same = new Map<string, GNode[]>();
  for (const n of nodes) {
    const ti = L.timeIndex.find((x) => x.id === n.id);
    if (!ti || ti.exact) continue;
    n.short = `${n.short}${t('g_someTime')}`;
    const k = `${ti.lo}|${ti.hi}`;
    same.set(k, [...(same.get(k) || []), n]);
  }
  for (const ns of same.values()) if (ns.length > 1) ns.forEach((n, i) => { n.short = `${n.short} · ${tf('g_nth', { n: i + 1, of: ns.length })}`; });
  const edges: GEdge[] = L.pack.edges.map((e) => ({ from: e.from, to: e.to, kind: e.relation, note: e.note }));
  return { nodes, edges, nowTick: null, arcs: L.pack.arcs.map((a) => ({ id: a.id, title: a.title })), origin, ...(frameList.length ? { frames: { list: frameList } } : {}) };
}

export interface CurrentGraphViewer {
  index?: WorldIndex;
  player?: Id | null;
  playerSource?: Id | null;
}

function buildGraphViewer(L: LoadedPack, s: WorldState, viewer?: CurrentGraphViewer) {
  const idx = viewer?.index;
  const playerIds = new Set<string>();
  const addId = (id?: string | null) => {
    if (!id) return;
    playerIds.add(id);
    if (idx) {
      const canon = canonicalEntityId(idx, id);
      playerIds.add(canon);
      playerIds.add(playerIdentityId(idx, canon));
    }
  };
  addId(viewer?.player ?? idx?.playerId);
  addId(viewer?.playerSource ?? (idx ? playerIdentitySource(idx) : undefined));
  if (!playerIds.size) {
    for (const e of s.runtimeEntities.values()) {
      if (e.id.startsWith('rt.player.')) playerIds.add(e.id);
    }
  }
  const fallbackLinks = idx ? null : resolveIdentityLinks(L.pack.identity_links, s.identityLinks);
  const visOk = (vis: { mode: string; knower_ids: string[] } | undefined): boolean => {
    if (idx) return playerVisible(idx, vis, viewer?.player);
    if (!vis) return false;
    if (vis.mode === 'public') return true;
    if (vis.mode !== 'restricted' && vis.mode !== 'secret') return false;
    if (!playerIds.size) return false;
    return (vis.knower_ids || []).some((k) => playerIds.has(k));
  };
  const occVisible = (o: OccurrenceEntry): boolean => {
    if (!visOk(o.visibility)) return false;
    const rec = s.recordById.get(o.recordId);
    if (rec && !visOk(rec.visibility)) return false;
    return true;
  };
  const mindCluster = (id: string): string[] =>
    idx ? idx.mindClusterOf(id) : mindClusterOf(fallbackLinks || [], id);
  return { visOk, occVisible, mindCluster };
}

/** Current playthrough (Graph B): canon statuses + runtime occurrences with actual causal links. */
export function currentGraph(
  L: LoadedPack,
  s: WorldState,
  origin: { y: number; m: number; d: number } | null,
  spoilers: boolean,
  digest: { id: string; title: string; summary: string; members: string[] }[] = [],
  viewer?: CurrentGraphViewer,
): GraphData {
  const now = s.clock.lo;
  const g = packGraph(L, origin);
  const { visOk, occVisible, mindCluster } = buildGraphViewer(L, s, viewer);
  const visibleOccs = new Map<string, OccurrenceEntry>();
  for (const [id, o] of s.occurrences) {
    if (spoilers || occVisible(o)) visibleOccs.set(id, o);
  }
  const redactNode = (n: GNode) => {
    n.masked = true;
    n.refs = [];
    n.account = undefined;
    n.actual = undefined;
    n.afterStory = undefined;
    n.epistemicBadges = undefined;
    n.title = n.lane === 'HARD' ? t('g_hardHidden') : '？？？';
    n.summary = t('g_futureHidden');
    n.required = n.lane === 'HARD' ? t('g_hidden') : null;
    n.detail = [t('g_status') + statusLabel(n.status)];
    n.frame = undefined;
  };
  for (const n of g.nodes) {
    const d = s.dispositions.get(n.id);
    const ti = L.timeIndex.find((x) => x.id === n.id);
    const packEv = L.events.get(n.id);
    if (d) n.status = d.disposition;
    else if (!ti) n.status = 'unscheduled';
    else if (ti.lo > now) n.status = 'future';
    else if (ti.hi >= now) n.status = 'pending';
    else n.status = 'unresolved';
    if (d) {
      const rawOcc = d.occurrenceId ? s.occurrences.get(d.occurrenceId) : undefined;
      const settledVisible = spoilers || (rawOcc ? occVisible(rawOcc) : (!packEv || visOk(packEv.visibility)));
      if (!settledVisible) {
        redactNode(n);
        continue;
      }
      const occ = rawOcc;
      const actual = occ?.outcome.length ? [t('g_actualOutcome') + occ.outcome.map((x) => (x.op === 'unset' ? `${name(L, x.entity_id, s)}.${x.predicate} ${t('g_unknownValue')}` : deltaText(x, (id) => name(L, id, s)))).join(t('g_semi'))] : [];
      if (occ?.account) n.account = occ.account;
      if (occ) {
        n.refs = sceneRefs(L,s,[occ],spoilers);
        n.actual = { tick:occ.undated ? occ.time.hi : occ.time.lo, tickHi:occ.time.hi,
          when:occurrenceTime(occ,origin,getLang()), short:occ.undated ? t('g_timeUnknown') : shortRange(occ.time.lo,occ.time.hi,origin) };
      }
      else if (d.disposition !== 'occurred') n.refs = [];
      if (occ?.origin === 'intervention') n.forced = true;
      if (occ?.linkedFrom?.length) n.linked = true;
      if (/^concluded by the player/.test(d.reason || '')) { n.concluded = true; n.forced = true; }
      // after story: what the story showed of it after it closed, not yet merged into the result (重新分析 merges it)
      const merged = new Set(occ?.linkedFrom || []);
      const after = [...visibleOccs.values()].filter((o) => o.afterOf === n.id && !merged.has(o.occurrenceId)).sort((a, b) => a.time.lo - b.time.lo);
      if (after.length) n.afterStory = after.length;
      const epBadges = occ ? epistemicBadgesFor([occ]) : [];
      if (epBadges.length) n.epistemicBadges = epBadges;
      const epLines = occ ? epistemicDetailLines(L, s, [occ], spoilers, mindCluster) : [];
      n.detail = [t('g_status') + statusLabel(n.status), ...(occ ? [t('g_account') + occ.account, t('g_source') + originLabel(occ.origin)] : []), ...epLines, ...actual, ...after.map((o) => tf('g_after', { t: formatTick(o.time.lo, origin) }) + o.account), ...(n.detail || [])];
    } else {
      // shown under way in play, result not settled yet: judged when it ends
      const beats = [...visibleOccs.values()].filter((o) => o.inProgressOf === n.id).sort((a, b) => a.time.lo - b.time.lo);
      if (beats.length) { n.inProgress = true; n.refs = sceneRefs(L,s,beats,spoilers); }
      n.detail = [t('g_status') + (beats.length ? t('g_underWay') : statusLabel(n.status)), ...beats.map((o) => t('g_soFar') + o.account), ...(n.detail || [])];
    }
    if (!spoilers && (n.status === 'future' || n.status === 'pending' || (!d && packEv && !visOk(packEv.visibility)))) {
      redactNode(n);
    }
  }
  // runtime occurrences (actual play) that are not a canon event's own record; a scene chain
  // (occurrences that continue one another) is shown as one box
  // 整理本局事件: events in a digest episode are drawn as that episode's box
  const digestOf = new Map<string, (typeof digest)[number]>();
  for (const dg of digest) for (const m of dg.members) if (visibleOccs.has(m)) digestOf.set(m, dg);
  const chains = new Map<string, OccurrenceEntry[]>();
  for (const o of visibleOccs.values()) {
    if (o.packEventId || digestOf.has(o.occurrenceId)) continue;
    const root = sceneRoot(visibleOccs, o.occurrenceId);
    chains.set(root, [...(chains.get(root) || []), o]);
  }
  const outcomeText = (o: { outcome: FactDelta[] }) => o.outcome.map((d) => (d.op === 'unset' ? `${name(L, d.entity_id, s)}.${d.predicate} ${t('g_unknownValue')}` : deltaText(d, (id) => name(L, id, s))));
  const segments: [string, OccurrenceEntry[], (typeof digest)[number]?][] = [];
  for (const [root, ms] of chains) {
    ms.sort((a, b) => a.time.lo - b.time.lo);
    segmentSceneChain(ms).forEach((seg, i) => segments.push([i === 0 ? root : seg[0].occurrenceId, seg]));
  }
  for (const dg of digest) {
    const ms = dg.members.map((m) => visibleOccs.get(m)!).filter((o) => o && digestOf.get(o.occurrenceId) === dg).sort((a, b) => a.time.lo - b.time.lo);
    if (ms.length) segments.push([`digest:${dg.id}`, ms, dg]);
  }
  const boxOf = new Map<string, string>();
  for (const [id, seg] of segments) for (const m of seg) boxOf.set(m.occurrenceId, id);
  for (const [root, members, dg] of segments) {
    const first = members[0];
    // an undated backstory sits just before its latest possible time, not across the whole range it may be in
    const lo = Math.min(...members.map((m) => (m.undated ? m.time.hi : m.time.lo))), hi = Math.max(...members.map((m) => m.time.hi));
    const span = members.length > 1 ? { lo, hi, precision: 'range' as const } : first.time;
    const when = members.length === 1 ? occurrenceTime(first, origin, getLang()) : formatStoryTime(span, origin);
    const outcomes = members.flatMap(outcomeText);
    const epBadges = epistemicBadgesFor(members);
    const epLines = epistemicDetailLines(L, s, members, spoilers, mindCluster);
    g.nodes.push({
      id: root, title: dg ? dg.title + tf('g_parts', { n: members.length }) : members.length > 1 ? first.title + tf('g_parts', { n: members.length }) : first.title, lane: 'RUNTIME', tick: lo, tickHi: hi, when, short: shortRange(lo, hi, origin),
      summary: dg ? `${dg.summary}\n\n${members.map((m) => `· ${formatTick(m.time.lo, origin).split(' ')[1]} ${m.title}`).join('\n')}` : members.length > 1 ? members.map((m) => `${m.title}：${m.account}`).join('\n') : first.account,
      refs: sceneRefs(L,s,members,spoilers),
      status: 'runtime', origin: first.origin, members: members.map((m) => m.occurrenceId),
      ...(epBadges.length ? { epistemicBadges: epBadges } : {}),
      detail: [t('g_source') + uniq(members.map((m) => originLabel(m.origin))).join(t('g_sep')), ...epLines, ...(members.length > 1 && !dg ? [t('g_sameScene') + members.map((m) => `${formatTick(m.time.lo, origin).split(' ')[1]} ${m.title}`).join(' → ')] : []), ...(outcomes.length ? [t('g_actualOutcome') + outcomes.join(t('g_semi'))] : [])],
    });
  }
  // actual causal links (occurrence -> occurrence), mapped onto visible canon nodes / scene boxes only
  const maskedIds = new Set(g.nodes.filter((n) => n.masked).map((n) => n.id));
  const nodeOf = (occId: string): string | null => {
    const o = visibleOccs.get(occId);
    if (!o) return null;
    if (o.packEventId) return !spoilers && maskedIds.has(o.packEventId) ? null : o.packEventId;
    return boxOf.get(occId) || null;
  };
  const edgeSeen = new Set<string>();
  for (const o of visibleOccs.values()) for (const c of o.causes) {
    const from = nodeOf(c), to = nodeOf(o.occurrenceId);
    if (!from || !to || from === to || edgeSeen.has(`${from}>${to}`)) continue;
    edgeSeen.add(`${from}>${to}`);
    g.edges.push({ from, to, kind: 'cause', note: t('g_actualCause') });
  }
  if (!spoilers) {
    const hidden = new Set(g.nodes.filter((n) => n.masked && n.lane !== 'HARD').map((n) => n.id));
    g.nodes = g.nodes.filter((n) => !hidden.has(n.id));
    g.edges = g.edges.filter((e) => !hidden.has(e.from) && !hidden.has(e.to));
  }
  g.nowTick = now;
  return g;
}

function shortRange(lo: number, hi: number, origin: { y: number; m: number; d: number } | null): string {
  const a = formatTick(lo, origin).split(' ')[0], b = formatTick(hi, origin).split(' ')[0];
  const hm = (t: number) => formatTick(t, origin).split(' ')[1];
  if (a === b) return hi - lo >= 1439 ? a : `${a} ${hm(lo)}${hi > lo ? '–' + hm(hi) : ''}`;
  return `${a} ~ ${b.replace(/^(\d{4})-/, (m, y) => (a.startsWith(y) ? '' : m))}`;
}

/** A membership change as the table shows it: who joins (+) or leaves (−), or the leader. */
function memberChange(c: { what: 'members' | 'leader'; op: string; names: string[] }): string {
  const who = c.names.join('、');
  if (c.what === 'members') return c.op === 'add' ? `+${who}` : c.op === 'remove' ? `−${who}` : c.op === 'set' && c.names.length ? who : t('membersEmptied');
  return c.op === 'add' || c.op === 'set' ? `${t('membersLeader')} → ${who}` : c.op === 'remove' ? `${t('membersLeader')} −${who}` : `${t('membersLeader')} → ${t('membersNoLeader')}`;
}

function name(L: LoadedPack, id: string, s?: WorldState): string {
  return L.entities.get(id)?.name || s?.runtimeEntities.get(id)?.name || id;
}

export function statusLabel(st?: GStatus): string {
  const known = ['occurred', 'diverged', 'omitted', 'pending', 'future', 'unresolved', 'unscheduled', 'runtime'];
  return st ? (known.includes(st) ? t(`g_st_${st}`) : st) : '';
}

// ---------------------------------------------------------------------------------------------
// Layout + rendering

// Time axis: x is a monotone function of story time. Between consecutive event boundaries the
// distance grows with the logarithm of the gap, so hours stay readable next to decades while order
// and overlap stay exact. A box runs from its start to its end time; a box too narrow for its text
// shows the text beside it.
const NODE_H = 46, CLUSTER_H = 68, CLUSTER_MIN_W = 224, ROW_GAP = 10, LANE_PAD = 28, AXIS_H = 40, LEFT = 92, MIN_BAR = 10, UNK_W = 168;
const laneLabel = (l: string) => t(`g_lane_${l}`);
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (mo: number) => (getLang() === 'en' ? MONTHS_EN[mo - 1] : t('g_month').replace('{m}', String(mo)));

interface Placed extends GNode { x: number; y: number; w: number; h?: number; inside: boolean; title2: string; sub2: string }

/** Pixels between two adjacent boundaries `dt` minutes apart. */
const gapPx = (dt: number) => (dt <= 0 ? 0 : 10 + 26 * Math.log2(1 + dt / 60));
const textW = (s: string, px: number) => [...s].reduce((a, c) => a + (/[\u0000-ÿ]/.test(c) ? px * 0.56 : px), 0);
const boxTextWidth = (n:GNode,title:string,sub:string) => n.paired?.length
  ? Math.max(textW(title,13.5),textW(sub,12)) : Math.max(textW(title,12.5),textW(sub,10.5));

export function timeScale(ticks: number[], x0: number, spacing = 0): { x: (t: number) => number; end: number } {
  const bps = [...new Set(ticks.filter(Number.isFinite))].sort((a, b) => a - b);
  const xs: number[] = [];
  let x = x0;
  bps.forEach((t, i) => { if (i) x += spacing + gapPx(t - bps[i - 1]); xs.push(x); });
  const at = (t: number) => {
    if (!bps.length) return x0;
    if (t <= bps[0]) return xs[0] - gapPx(bps[0] - t);
    if (t >= bps[bps.length - 1]) return xs[xs.length - 1] + gapPx(t - bps[bps.length - 1]);
    let lo = 0, hi = bps.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bps[m] <= t) lo = m; else hi = m; }
    return xs[lo] + ((t - bps[lo]) / (bps[hi] - bps[lo])) * (xs[hi] - xs[lo]);
  };
  return { x: at, end: xs.length ? xs[xs.length - 1] : x0 };
}

export function layout(
  g: GraphData,
  shared?: ReturnType<typeof comparisonAxis>,
  clusters?: ReadonlyMap<string, ClusterCardMeta>,
): { placed: Placed[]; width: number; height: number; laneY: Record<string, [number, number]>; ticks: { x: number; label: string; major: boolean }[]; nowX: number | null; axisStart: number } {
  void clusters;
  // events at the same time (several of one day whose order alone is known) are stacked in the order they come in —
  // the pack's order, which the nodes keep — never by title (live: "其中第 5/8 件" drawn above 4/8, 3/8, 6/8 …)
  const seq = new Map(g.nodes.map((n, i) => [n.id, i]));
  const sorted = [...g.nodes].sort((a, b) => a.tick - b.tick || (a.tickHi ?? a.tick) - (b.tickHi ?? b.tick) || LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || seq.get(a.id)! - seq.get(b.id)!);
  const unknown = sorted.filter((n) => !Number.isFinite(n.tick));
  // undated background events sit in their own column left of the axis
  const unkRows = Math.max(...LANES.map((l) => unknown.filter((n) => n.lane === l).length), 0);
  const axisStart = shared?.axisStart ?? LEFT + (unknown.length ? UNK_W + 40 : 0);
  const bounds = sorted.filter((n) => Number.isFinite(n.tick)).flatMap((n) => [n.tick, n.tickHi ?? n.tick]);
  if (g.nowTick !== null) bounds.push(g.nowTick);
  const sc = shared?.sc ?? timeScale(bounds, axisStart + 10);
  const rowsByLane: Record<string, number[]> = { HARD: [], SOFT: [], FREE: [], RUNTIME: [] };
  const rowMaxHByLane: Record<string, number[]> = { HARD: [], SOFT: [], FREE: [], RUNTIME: [] };
  const geo = new Map<string, { x: number; w: number; h: number; row: number; inside: boolean; title2: string; sub2: string }>();
  const unkIdx: Record<string, number> = { HARD: 0, SOFT: 0, FREE: 0, RUNTIME: 0 };
  for (const n of sorted) {
    const subRaw = n.sub || n.short || n.when.split(' · ')[0];
    if (!Number.isFinite(n.tick)) {
      const row = unkIdx[n.lane]++;
      rowMaxHByLane[n.lane][row] = Math.max(rowMaxHByLane[n.lane][row] || NODE_H, NODE_H);
      geo.set(n.id, { x: LEFT, w: UNK_W, h: NODE_H, row, inside: true, title2: clip(n.title, 13), sub2: clip(subRaw, 26) });
      continue;
    }
    const x = sc.x(n.tick);
    const isCluster = isClusterNodeId(n.id);
    if (isCluster) {
      const w = Math.max(CLUSTER_MIN_W, sc.x(n.tickHi ?? n.tick) - x);
      const h = CLUSTER_H;
      const title2 = clip(n.title, 20), sub2 = clip(subRaw, 28);
      const end = x + w + 4;
      const rows = rowsByLane[n.lane];
      let r = rows.findIndex((e) => e + 8 <= x);
      if (r < 0) { rows.push(0); r = rows.length - 1; }
      rows[r] = end;
      rowMaxHByLane[n.lane][r] = Math.max(rowMaxHByLane[n.lane][r] || NODE_H, h);
      geo.set(n.id, { x, w, h, row: r, inside: true, title2, sub2 });
      continue;
    }
    const w = Math.max(MIN_BAR, sc.x(n.tickHi ?? n.tick) - x);
    const title2 = clip(n.title, 16), sub2 = clip(subRaw, 28);
    const need = boxTextWidth(n,title2,sub2) + 16;
    const inside = w >= need;
    const end = x + w + (inside ? 0 : 6 + need);
    const rows = rowsByLane[n.lane];
    let r = rows.findIndex((e) => e + 8 <= x);
    if (r < 0) { rows.push(0); r = rows.length - 1; }
    rows[r] = end;
    rowMaxHByLane[n.lane][r] = Math.max(rowMaxHByLane[n.lane][r] || NODE_H, NODE_H);
    geo.set(n.id, { x, w, h: NODE_H, row: r, inside, title2, sub2 });
  }
  const laneY: Record<string, [number, number]> = {};
  const rowYByLane: Record<string, number[]> = {};
  let y = shared ? 0 : AXIS_H;
  for (const l of LANES) {
    if (!g.nodes.some((n) => n.lane === l)) { laneY[l] = [y, y]; rowYByLane[l] = []; continue; }
    const rows = Math.max(1, rowsByLane[l].length, unknown.length ? unkIdx[l] : 0);
    const ys: number[] = [];
    let curY = y + LANE_PAD / 2;
    for (let r = 0; r < rows; r++) {
      ys.push(curY);
      curY += (rowMaxHByLane[l][r] ?? NODE_H) + ROW_GAP;
    }
    rowYByLane[l] = ys;
    laneY[l] = [y, curY + LANE_PAD / 2];
    y = laneY[l][1] + 6;
  }
  void unkRows;
  const placed: Placed[] = sorted.map((n) => {
    const p = geo.get(n.id)!;
    const py = rowYByLane[n.lane][p.row] ?? (laneY[n.lane][0] + LANE_PAD / 2 + p.row * (NODE_H + ROW_GAP));
    return { ...n, x: p.x, w: p.w, h: p.h, inside: p.inside, title2: p.title2, sub2: p.sub2, y: py };
  });
  const ticks = shared?.ticks ?? axisTicks(g, sc, bounds);
  const nowX = g.nowTick !== null ? sc.x(g.nowTick) : null;
  const width = Math.max(sc.end, ...placed.map((p) => p.x + p.w + (p.inside ? (isClusterNodeId(p.id) ? 4 : 0) : 6 + boxTextWidth(p,p.title2,p.sub2) + 16))) + 60;
  return { placed, width, height: y + 10, laneY, ticks, nowX, axisStart };
}

/** Year / month / day / hour marks, as dense as the scale allows without overlapping labels. */
function axisTicks(g: GraphData, sc: { x: (t: number) => number }, bounds: number[]) {
  const out: { x: number; label: string; major: boolean }[] = [];
  if (!bounds.length) return out;
  const lo = Math.min(...bounds), hi = Math.max(...bounds);
  const origin = g.origin || null;
  const cands: { t: number; label: string; major: boolean }[] = [];
  const day0 = Math.floor(lo / 1440), day1 = Math.ceil(hi / 1440);
  if (origin) {
    // calendar: month starts (major, with the year at January / first) and day starts
    const base = Date.UTC(origin.y, origin.m - 1, origin.d);
    const dayOf = (d: number) => new Date(base + d * 86400000);
    let prevY = NaN;
    const span = day1 - day0;
    if (span > 4000) {
      for (let yr = dayOf(day0).getUTCFullYear(); yr <= dayOf(day1).getUTCFullYear() + 1; yr++) {
        const d = Math.round((Date.UTC(yr, 0, 1) - base) / 86400000);
        cands.push({ t: d * 1440, label: `${yr}`, major: true });
      }
    }
    for (let d = Math.max(day0, day1 - 20000); d <= day1; d++) {
      const dt = dayOf(d);
      const yr = dt.getUTCFullYear(), mo = dt.getUTCMonth() + 1, dd = dt.getUTCDate();
      if (dd === 1) { cands.push({ t: d * 1440, label: yr !== prevY ? `${yr}-${String(mo).padStart(2, '0')}` : monthLabel(mo), major: true }); prevY = yr; }
      else cands.push({ t: d * 1440, label: `${mo}/${dd}`, major: false });
    }
  } else {
    for (let d = Math.max(day0, day1 - 20000); d <= day1; d++) cands.push({ t: d * 1440, label: `D${d}`, major: d % 30 === 0 });
  }
  // hour marks inside days that are drawn wide enough
  for (let d = day0; d <= day1 && d - day0 < 2000; d++) {
    if (sc.x((d + 1) * 1440) - sc.x(d * 1440) < 240) continue;
    for (let h = 3; h < 24; h += 3) cands.push({ t: d * 1440 + h * 60, label: `${String(h).padStart(2, '0')}:00`, major: false });
  }
  // majors first, then minors in the free space; a label needs its own width to the next mark
  const placedX: { x: number; w: number }[] = [];
  const free = (x: number, w: number) => placedX.every((p) => x + w <= p.x || x >= p.x + p.w);
  for (const major of [true, false]) {
    for (const c of cands.filter((k) => k.major === major).sort((a, b) => a.t - b.t)) {
      const x = sc.x(c.t);
      const w = textW(c.label, 11) + 10;
      if (!free(x, w)) continue;
      placedX.push({ x, w });
      out.push({ x, label: c.label, major: c.major });
    }
  }
  return out.sort((a, b) => a.x - b.x);
}

/** 现在, with the scene's time frame when the pack has frames (and its local time in another frame). */
function nowLabel(g: GraphData): string {
  const f = g.frames?.now;
  if (!f) return t('g_now');
  return f.main ? `${t('g_now')} · ${f.name}` : `${t('g_now')} · ${f.name} ${f.local || ''}`.trim();
}

const clip = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);
const clipToPx = (s: string, px: number, maxPx: number): string => {
  if (maxPx <= 0 || !s) return '';
  if (textW(s, px) <= maxPx) return s;
  const ellW = textW('…', px);
  const chars = [...s];
  let acc = 0;
  let end = 0;
  for (; end < chars.length; end++) {
    const cw = textW(chars[end], px);
    if (acc + cw + ellW > maxPx) break;
    acc += cw;
  }
  return end > 0 ? chars.slice(0, end).join('') + '…' : '';
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The part of the graph to draw: a window in layout coordinates, and whether text is drawn (zoomed far out it is
 *  not: thousands of labels too small to read only make panning slow). */
export interface GraphView { x0: number; x1: number; y0: number; y1: number; detail: boolean; vw?: number; focusId?: string | null; expandBand?: ExpandBand | null }
export interface GraphLayout { g: GraphData; mode: 'pack' | 'current'; L: ReturnType<typeof layout>; pos: Map<string, Placed>; guides?: GEdge[]; clusters?: Map<string, ClusterCardMeta>; expandBand?: ExpandBand | null }

/** Positions of every box (computed once per data change; drawing a window of it is cheap). */
export function graphLayout(
  g: GraphData,
  mode: 'pack' | 'current',
  shared?: ReturnType<typeof comparisonAxis>,
  clusters?: Map<string, ClusterCardMeta>,
): GraphLayout {
  // an event in another time frame shows its local time in the box (the axis keeps the main clock)
  const timeText = (n: GNode) => (n.frame ? (n.frame.linked ? `${n.frame.name} ${n.frame.local.split(' ')[0]}` : n.frame.name) : n.short || n.when.split(' · ')[0]);
  const subOf = (n: GNode) => {
    const base = mode === 'current' && n.status ? `${statusLabel(n.status)} · ${timeText(n)}` : timeText(n);
    return !n.masked && n.epistemicBadges?.length ? `${n.epistemicBadges.join('·')} · ${base}` : base;
  };
  const g2 = { ...g, nodes: g.nodes.map((n) => ({ ...n, sub: subOf(n) })) };
  const L = layout(g2, shared, clusters);
  return { g, mode, L, pos: new Map(L.placed.map((p) => [p.id, p])), ...(clusters ? { clusters } : {}) };
}

/** The SVG's contents for a window of the layout (everything when no window is given). A very large pack (FGO: 3,747
 *  events, a 2.9 MB SVG) made the browser crawl when every box, label and link was in the page at once. */
export function graphContent(GL: GraphLayout, view?: GraphView | null, split = false): string {
  const { g, mode, L, pos } = GL;
  const v: GraphView = view || { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity, detail: true };
  const activeBand = view?.expandBand !== undefined ? view.expandBand : (GL.expandBand ?? null);
  const band = activeBand
    ? `<rect class="cg-expand-band" x="${activeBand.x0}" y="0" width="${Math.max(40, activeBand.x1 - activeBand.x0)}" height="${L.height}" />`
    : '';
  const isOrderFlow = mode === 'pack' && L.placed.some((n) => n.orderRank !== undefined || n.orderPhase !== undefined);
  const boxEnd = (n: Placed) => n.x + n.w + (n.inside || !v.detail ? (isClusterNodeId(n.id) ? 4 : 0) : 6 + boxTextWidth(n,n.title2,n.sub2) + 12);
  const shown = (n: Placed) => boxEnd(n) >= v.x0 && n.x <= v.x1 && n.y + (n.h ?? NODE_H) >= v.y0 && n.y <= v.y1;
  const lanes = LANES.filter((l) => L.laneY[l][1] > L.laneY[l][0]).map((l, i) => `<rect x="0" y="${L.laneY[l][0]}" width="${L.width}" height="${L.laneY[l][1] - L.laneY[l][0]}" class="cg-lane cg-lane-${i % 2}"/><text x="${Math.max(8, Math.min(v.x0 + 8, L.width - 120))}" y="${L.laneY[l][0] + 18}" class="cg-lane-label">${laneLabel(l)}</text>`).join('');
  const ticks = isOrderFlow
    ? (!v.detail ? '' : L.ticks.filter((tk) => tk.x >= v.x0 - 160 && tk.x <= v.x1 + 40).map((tk) =>
        `<line x1="${tk.x}" y1="24" x2="${tk.x}" y2="${L.height}" class="cg-tick${tk.major ? ' cg-tick-major' : ''}"/>`
        + `<text x="${tk.x + 3}" y="15" class="cg-of-tick${tk.major ? ' cg-of-tick-major' : ''}${tk.label.includes('下一幕') ? ' cg-of-tick-next' : ''}">${esc(tk.label)}</text>`
      ).join(''))
    : split
      ? (!v.detail ? '' : L.ticks.filter(tk=>tk.x>=v.x0 && tk.x<=v.x1).map(tk=>`<line x1="${tk.x}" y1="0" x2="${tk.x}" y2="${L.height}" class="cg-tick${tk.major ? ' cg-tick-major' : ''}"/>`).join(''))
      : L.ticks.filter((tk) => tk.x >= v.x0 - 200 && tk.x <= v.x1).map((tk) => `<line x1="${tk.x}" y1="${AXIS_H - 6}" x2="${tk.x}" y2="${L.height}" class="cg-tick${tk.major ? ' cg-tick-major' : ''}"/><text x="${tk.x + 3}" y="${AXIS_H - 12}" class="cg-tick-label${tk.major ? ' cg-tick-major' : ''}">${esc(tk.label)}</text>`).join('')
        + (L.axisStart > LEFT && v.x0 <= L.axisStart ? `<text x="${LEFT}" y="${AXIS_H - 12}" class="cg-tick-label">${t('g_timeUnknown')}</text><line x1="${L.axisStart - 20}" y1="${AXIS_H - 6}" x2="${L.axisStart - 20}" y2="${L.height}" class="cg-tick cg-tick-major"/>` : '');
  const vw = v.vw ?? (Number.isFinite(v.x0) && Number.isFinite(v.x1) ? (v.x1 - v.x0) / 3 : Infinity);
  const minNodeY = isOrderFlow && L.placed.length ? Math.min(...L.placed.map((p) => p.y)) : 30;
  const maxNodeBottom = isOrderFlow && L.placed.length ? Math.max(...L.placed.map((p) => p.y + (p.h ?? NODE_H))) : L.height - 24;
  // zoomed far out the links are a tangle too small to follow: boxes only
  const edges = !v.detail ? '' : [...g.edges,...(GL.guides||[])].map((e) => {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b) return '';
    const ah = a.h ?? NODE_H, bh = b.h ?? NODE_H;
    // a link is drawn when its span crosses the window
    if (Math.max(a.x + a.w, b.x + b.w) < v.x0 || Math.min(a.x, b.x) > v.x1 || Math.max(a.y + ah, b.y + bh) + 60 < v.y0 || Math.min(a.y, b.y) > v.y1) return '';
    const x1 = a.x + a.w, y1 = a.y + ah / 2, x2 = b.x, y2 = b.y + bh / 2;
    const focused = !!v.focusId && (e.from === v.focusId || e.to === v.focusId);
    // Performance guard: skip unfocused ultra-long order-flow edges spanning > 2.5x viewport width
    if (isOrderFlow && e.longSpan && !focused && Number.isFinite(vw) && Math.abs(x2 - x1) > vw * 2.5) return '';
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    let d: string;
    if (isOrderFlow && e.longSpan) {
      // Detour smoothly outside card rows so long-span arcs never cut across card text
      const goTop = a.y === minNodeY && b.y === minNodeY;
      const corridorY = goTop ? Math.max(26, minNodeY - 11) : Math.min(L.height - 6, maxNodeBottom + 13);
      if (x2 >= x1 + 60) {
        d = `M${x1},${y1} C${x1 + 26},${y1} ${x1 + 10},${corridorY} ${x1 + 40},${corridorY} L${x2 - 40},${corridorY} C${x2 - 10},${corridorY} ${x2 - 26},${y2} ${x2},${y2}`;
      } else {
        const botY = Math.min(L.height - 4, maxNodeBottom + 16);
        d = `M${a.x + a.w / 2},${a.y + ah} C${a.x + a.w / 2},${botY} ${b.x + b.w / 2},${botY} ${b.x + b.w / 2},${b.y + bh}`;
      }
    } else if (isOrderFlow && e.kind === 'precedes' && a.x === b.x && b.y > a.y) {
      d = `M${a.x + a.w / 2},${a.y + ah} L${b.x + b.w / 2},${b.y}`;
    } else {
      // Two scenes may share the same occurrence. Route outside their bars
      // so the arrowhead does not disappear under the next row.
      d = split&&mode==='pack'&&a.x===b.x
        ? `M${a.x},${y1} C${a.x-42},${y1} ${b.x-42},${y2} ${b.x},${y2}`
        : x2 >= x1 ? `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}` : `M${a.x + a.w / 2},${a.y + ah} C${a.x + a.w / 2},${a.y + ah + 60} ${b.x + b.w / 2},${b.y + bh + 60} ${b.x + b.w / 2},${b.y + bh}`;
    }
    const original=(split||isOrderFlow)&&mode==='pack'&&e.kind==='enables';
    const label=original?causeLabel(e.note):e.kind==='precedes'?'顺位先后，不代表因果':e.kind;
    const marker=original&&label==='AI 推定前因'?'inferred':e.kind;
    return `<path d="${d}" class="cg-edge cg-edge-${esc(e.kind)}${marker!==e.kind?' cg-edge-inferred':''}${e.longSpan?' cg-edge-long':''}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" marker-end="url(#cg-arrow-${split ? mode+'-' : ''}${esc(marker)})"><title>${esc(label)}${e.note ? ' · ' + esc(e.note) : ''}</title></path>`;
  }).join('');
  const clsOf = (n: Placed) => (mode === 'pack' ? `cg-c-${n.lane}` : `cg-c-${n.lane} cg-s-${n.status}`)
    + (n.paired?.length?' cg-paired':'')
    + (n.projection?' cg-projected cg-projected-'+n.projection.kind:'')
    + (n.orderPhase?' cg-of-phase-'+n.orderPhase:'');
  // zoomed far out: one path per kind of box instead of one element per box. In SillyTavern every element added to
  // the page is seen by other observers; 12,000 of them blocked the page for seconds (the same SVG alone painted in a
  // frame). A click there zooms in on the box under the pointer.
  const far = () => {
    const groups = new Map<string, string[]>();
    for (const n of L.placed) if (shown(n)) {
      const cls=clsOf(n);
      const nh = n.h ?? NODE_H;
      if(!groups.has(cls)) groups.set(cls,[]);
      groups.get(cls)!.push(`M${n.x.toFixed(1)},${n.y}h${n.w.toFixed(1)}v${nh}h${(-n.w).toFixed(1)}z`);
    }
    return [...groups].map(([cls, ds]) => `<g class="cg-far ${cls}"><path class="cg-agg" d="${ds.join('')}"/></g>`).join('');
  };
  const nodes = !v.detail ? far() : L.placed.filter(shown).map((n) => {
    if (isClusterNodeId(n.id)) {
      const meta = GL.clusters?.get(n.id);
      const h = n.h ?? CLUSTER_H;
      const trackSide: 'pack' | 'play' = meta?.track ?? (mode === 'pack' ? 'pack' : 'play');
      const side = t(trackSide === 'pack' ? 'cmpClusterCanon' : 'cmpClusterPlay');
      const badgeText = meta ? tf('cmpClusterCount', { side, n: meta.count }) : n.title;
      const rangeRaw = meta?.rangeLabel ?? n.when ?? n.short ?? '';
      const badgeW = Math.min(n.w - 16, Math.max(54, Math.ceil(textW(badgeText, 11)) + 14));
      const rangeAvail = Math.max(0, n.w - 16 - badgeW - 8);
      const rangeText = rangeAvail >= 28 ? clipToPx(rangeRaw, 10.5, rangeAvail) : '';
      const ctaText = getLang() === 'en' ? 'Expand ▸' : '展开 ▸';
      const ctaW = Math.ceil(textW(ctaText, 10.5)) + 8;
      const previews = meta?.previews?.length
        ? meta.previews.slice(0, 2)
        : (n.summary ? [{ id: n.id, title: n.summary, when: '', paired: !!n.paired?.length }] : []);
      const previewHtml = previews.map((p, idx) => {
        const avail = idx === 0 ? Math.max(40, n.w - 18) : Math.max(40, n.w - 18 - ctaW - 6);
        const prefix = p.paired ? '★ ' : '· ';
        const line = clipToPx(`${prefix}${p.title}`, 11, avail);
        const py = n.y + (idx === 0 ? 41 : 58);
        return line ? `<text class="cg-cluster-preview" x="${n.x + 9}" y="${py}">${esc(line)}</text>` : '';
      }).join('');
      const ariaLabel = rangeRaw ? `${badgeText} · ${rangeRaw}` : badgeText;
      const tipText = `${ariaLabel}${previews.length ? ' · ' + previews.map((p) => p.title).join(' / ') : ''}`;
      const pairedCls = n.paired?.length ? ' cg-paired' : '';
      return `<g class="cg-node cg-cluster-card${pairedCls}" data-id="${esc(n.id)}" data-cluster="1" tabindex="0" role="button" aria-label="${esc(ariaLabel)}">`
        + `<rect class="cg-cluster-stack" x="${n.x + 4}" y="${n.y - 4}" width="${n.w}" height="${h}" rx="8" />`
        + `<rect class="cg-cluster-bg" x="${n.x}" y="${n.y}" width="${n.w}" height="${h}" rx="8" />`
        + `<rect class="cg-cluster-badge-bg" x="${n.x + 8}" y="${n.y + 7}" width="${badgeW}" height="18" rx="5" />`
        + `<text class="cg-cluster-badge" x="${n.x + 15}" y="${n.y + 19.5}">${esc(badgeText)}</text>`
        + (rangeText ? `<text class="cg-cluster-range" x="${n.x + n.w - 8}" y="${n.y + 19.5}" text-anchor="end">${esc(rangeText)}</text>` : '')
        + previewHtml
        + `<text class="cg-cluster-cta" x="${n.x + n.w - 8}" y="${n.y + h - 10}" text-anchor="end">${esc(ctaText)}</text>`
        + `<title>${esc(tipText)}</title></g>`;
    }
    const cls = clsOf(n);
    const tx = n.inside ? 8 : n.w + 6;
    const tc = n.inside ? '' : ' cg-out';
    const head = `<g class="cg-node ${cls}${n.inside ? '' : ' cg-narrow'}" data-id="${esc(n.id)}" transform="translate(${n.x},${n.y})"><rect width="${n.w}" height="${NODE_H}" rx="${Math.min(7, n.w / 2)}"/>`
      + (n.frame ? `<rect class="cg-frame cg-frame-${n.frame.idx % 8}" width="${n.w}" height="5" rx="2"/>` : '');
    const tip = `<title>${esc(n.title)} · ${n.projection ? esc(n.projection.label)+' · ' : ''}${esc(n.when)}${n.frame ? ` · ${esc(n.frame.name)} ${t('g_local')} ${esc(n.frame.local)}` : ''}</title></g>`;
    // a long bar repeats its title so it stays readable wherever it is in view (only the copies near the window)
    const repeats = n.inside && n.w > 1400 ? Array.from({ length: Math.floor((n.w - 400) / 1000) }, (_, k) => 8 + (k + 1) * 1000).filter((x) => n.x + x >= v.x0 - 1000 && n.x + x <= v.x1) : [];
    return head
      + (n.inside ? '' : `<rect class="cg-hit" x="${n.w}" width="${boxTextWidth(n,n.title2,n.sub2) + 12}" height="${NODE_H}"/>`)
      + `<text x="${tx}" y="18" class="cg-node-title${tc}">${esc(n.title2)}</text><text x="${tx}" y="36" class="cg-node-sub${tc}">${esc(n.sub2)}</text>`
      + repeats.map((x) => `<text x="${x}" y="18" class="cg-node-title">${esc(n.title2)}</text>`).join('')
      + tip;
  }).join('');
  const now = L.nowX !== null
    ? (isOrderFlow
      ? `<line x1="${L.nowX}" y1="24" x2="${L.nowX}" y2="${L.height}" class="cg-now"/>`
      : `<line x1="${L.nowX}" y1="0" x2="${L.nowX}" y2="${L.height}" class="cg-now"/><text x="${L.nowX + 4}" y="12" class="cg-now-label">${esc(nowLabel(g))}</text>`)
    : '';
  const markers = ['enables', 'motivates', 'precedes', 'related', 'cause', 'inferred'].map((k) => `<marker id="cg-arrow-${split ? mode+'-' : ''}${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="cg-arrow-${k}"/></marker>`).join('');
  return `${band}<defs>${markers}</defs>${lanes}${ticks}${edges}${split ? now+nodes : nodes+now}`;
}

export function renderGraphSvg(g: GraphData, mode: 'pack' | 'current', view?: GraphView | null, GL?: GraphLayout): string {
  const lay = GL || graphLayout(g, mode);
  const L = lay.L;
  return `<svg class="cg-svg" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMinYMin meet" data-w="${L.width}" data-h="${L.height}" viewBox="0 0 ${Math.min(L.width, 1600)} ${L.height}">${graphContent(lay, view)}</svg>`;
}

type ProfileBrief = import('../runtime/views').ProfileBrief;
function profileLabel(b?: ProfileBrief) {
  if (!b) return '';
  const source = getLang() === 'zh'
    ? {player: '玩家设定', play: '本局记录', pack: '剧本资料'}
    : {player: 'Persona', play: 'Story', pack: 'Pack'};
  const count = !b.appearances ? '' : getLang() === 'zh' ? ' · 本局提及 ' + b.appearances + ' 次' : ' · Story mentions: ' + b.appearances;
  return '<span class="cg-hint"> · ' + source[b.source] + count + '</span>';
}
function profileBody(b?: ProfileBrief) {
  if (!b) return '';
  const zh = getLang() === 'zh';
  const field = (k: string, x?: string) => x ? '<div class="cg-nfield"><b>' + k + '</b>' + esc(x) + '</div>' : '';
  const desc = b.description && zh ? b.description.replace(/^The player character\.\s*/i, '').trim() : b.description;
  return field(zh ? '简档' : 'Profile', desc)
    + field(zh ? '最近提及' : 'Last mention', b.last)
    + field(zh ? '出处' : 'Source', b.reference);
}

export interface MembersView {
  now: { id: string; name: string; brief?: ProfileBrief; leader: string | null; members: string[]; status: string | null; statusSince?: string | null }[];
  changes: { when: string; event: string; org: string; what: 'members' | 'leader'; op: string; names: string[]; state: 'occurred' | 'diverged' | 'pending' | 'future' }[];
  hidden: number;
}

/** 常态 of the pack's people as the timeline shows them (see CanonEngine.natureView). */
export interface NatureView {
  people: { id: string; name: string; player?: boolean; brief?: ProfileBrief; mind?: { deliberation: string; sharpness: string; approach: string; thinks_hard_about?: string; pushed?: string; notices?: string; blind?: string; speaks?: string }; versions: { from: string | null; until: string | null; why?: string; habits: string; uses: string; others: string; limits: string; perceives?: { kinds: string[]; how?: string }; state: 'now' | 'ended' | 'later' }[]; }[];
  hidden: number;
}

export type RelationsView = RelationshipMap;
type RelSide = RelationsView['rows'][number]['ab'];

export type WorldlinePanel = 'overview' | 'list' | 'map' | 'pulses' | 'members' | 'nature' | 'relations';

export interface LivingWorldController {
  read(spoilers: boolean): EngineLivingWorldView | null;
  setMode(mode: LivingWorldMode): Promise<void>;
  evolveNow(): Promise<{ ok: boolean; reason?: string; addedOps?: number }>;
  toggleWatch(pulseId: string): Promise<void>;
  markRead(pulseId: string | 'all'): Promise<void>;
  dismiss?(pulseId: string): Promise<void>;
  onJumpToTick?: (tick: number, description: string, title?: string) => void;
  modelHint?: () => string;
}

type PulseFilter = 'all' | 'public' | 'circle' | 'watched' | 'acquaintances' | 'underground' | 'agendas';

/** Forms of address as the panels show them: 「姐姐大人」（总是）；「那个笨蛋」（有时：跟别人提起他时）. */
export function addressText(list: { term: string; use: string; when?: string }[]): string {
  return list.map((f) => `「${f.term}」（${t('addrUse_' + f.use)}${f.when ? `：${f.when}` : ''}）`).join('；');
}

// Both tracks use exactly the same boundaries and spacing. Build marks from the
// event dates themselves: a gap of millennia costs no more than a single day.
function comparisonAxis(g:GraphData) {
  const axisStart = g.nodes.some(n=>!Number.isFinite(n.tick)) ? LEFT + UNK_W + 40 : 0;
  const bounds = g.nodes.flatMap(n=>[n.tick,n.tickHi ?? n.tick]).filter(Number.isFinite);
  if(g.nowTick!==null) bounds.push(g.nowTick);
  const sc=timeScale(bounds,axisStart+14,48);
  let previousDay:number|undefined;
  const ticks=[...new Set(bounds)].sort((a,b)=>a-b).map(tick=>{
    const day=Math.floor(tick/1440), major=day!==previousDay;
    previousDay=day;
    const [date,time]=formatTick(tick,g.origin).split(' ');
    return {x:sc.x(tick),label:date+' '+time,major};
  });
  return {axisStart,sc,ticks};
}

export function comparisonLayout(
  pack: GraphData,
  current: GraphData,
  q: string,
  source = projectedTracks(pack, current),
  opts?: { balanceMode?: CompareBalanceMode; expand?: CompareExpandWindow | null },
) {
  const [above, below] = filterComparison(source, q);
  // A search can hide the representative occurrence of a multi-pair scene.
  if (q.trim() && pack.overview) originalLinks(above, pack.overview);
  const searching = !!q.trim();
  const mode: CompareBalanceMode = opts?.balanceMode ?? 'union';
  const plan = buildBalancedComparison({
    pack: above,
    current: below,
    mode,
    expand: opts?.expand ?? null,
    searching,
  });
  const both: GraphData = {
    ...plan.current,
    nodes: [...plan.pack.nodes, ...plan.current.nodes],
    edges: [...plan.pack.edges, ...plan.current.edges],
  };
  const tracks: [GraphLayout, GraphLayout] = [
    graphLayout(plan.pack, 'pack', plan.axis, plan.clusters),
    graphLayout(plan.current, 'current', plan.axis, plan.clusters),
  ];
  tracks[0].expandBand = plan.axis.expandBand ?? null;
  tracks[1].expandBand = plan.axis.expandBand ?? null;
  tracks[0].guides = sequenceGuides(plan.pack);
  return { both, tracks, plan, sourceTracks: { pack: above, current: below } };
}

function expandWindowsEqual(a: CompareExpandWindow | null, b: CompareExpandWindow | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.sourceId === b.sourceId &&
    a.compressedTrack === b.compressedTrack &&
    a.winLo === b.winLo &&
    a.winHi === b.winHi &&
    a.expandedNodeIds.length === b.expandedNodeIds.length &&
    a.expandedNodeIds.every((id, i) => id === b.expandedNodeIds[i])
  );
}

/** Cross-track navigation is separate from the cause/effect list. */
function pairDetails(g:GraphData,n:GNode){
  if(!n.paired?.length)return '';
  const peers=new Map(g.nodes.map(node=>[node.id,node]));
  const rows=n.paired.map(id=>{
    const other=peers.get(id);
    const p=n.projection||other?.projection;
    if(!other||!p)return '';
    return `<div><button type="button" data-related="${esc(id)}"><span>${esc(p.label)}</span>${esc(other.title)}<b>›</b></button>
      <small>${esc(p.reason)}</small>${p.impact?'<small>影响 · '+esc(p.impact)+'</small>':''}</div>`;
  }).join('');
  const more=n.projection?g.nodes.filter(node=>node.id!==n.id&&node.projection?.originalId===n.projection!.originalId).map(node=>{
    const play=peers.get(node.paired![0]);
    return play?`<button type="button" data-related="${esc(node.id)}">${esc(play.title)} · ${esc(play.when)}<b>›</b></button>`:'';
  }).join(''):'';
  return `<section class="cg-rel cg-pair-info"><b>${n.projection?'对应本局经历':'对应原作'} · 仅对照，不表示因果</b>
    ${rows}${more?'<b>同一条原作的其他对应</b>'+more:''}</section>`;
}

/** Plot rank has no calendar units. Keep the sequence separate from both date scales. */
export function orderStrip(order:NonNullable<GraphData['order']>,query:string,focus=order.at,project=false){
  const q=query.trim().toLowerCase();
  const ids=order.scenes.flatMap((r,i)=>!q||[r.title,r.summary,r.source,'第'+(i+1)+'幕','第 '+(i+1)+' 幕'].some(s=>s.toLowerCase().includes(q))?[i]:[]);
  const index=Math.max(0,Math.min(ids.length-1,ids.findIndex(i=>i>=focus)<0?ids.length-1:ids.findIndex(i=>i>=focus)));
  const from=Math.max(0,Math.min(index-1,ids.length-6));
  const nav=(label:string,pos:number)=>'<button type="button" data-order-pos="'+pos+'" '+(pos<0?'disabled':'')+'>'+label+'</button>';
  return '<header><b>原作顺位 · '+(order.at<order.scenes.length?'下一幕 '+(order.at+1)+' / '+order.scenes.length:'已走完')+'</b>'+
    '<small>'+(project?'已对应的幕借本局时间对齐，不改变原作进度。':'下方只列有日期的事件。点标题看摘要。')+'</small><button type="button" data-act="overview">查看全部剧情</button>'+
    nav('前一组',from?ids[Math.max(0,from-4)]:-1)+nav('回到下一幕',order.at)+nav('后一组',ids[from+6]??-1)+'</header>'+
    '<div class="cg-story-steps">'+(ids.slice(from,from+6).map(i=>{
      const r=order.scenes[i],state=i<order.start?'起点前':i<order.at?'已推进':i===order.at?'下一幕':'待推进';
      return '<details '+(i===order.at?'aria-current="step"':'')+'><summary><small>第 '+(i+1)+' 幕 · '+state+'</small>'+
        esc(r.title)+'</summary><p>'+esc(r.summary)+'</p>'+(r.cause?'<small>前因参考 · '+esc(r.cause)+'</small>':'')+
        '<small>'+esc(r.source)+'</small></details>';
    }).join('')||'<small>顺位中没有匹配的剧情。</small>')+'</div>';
}

export function compareLines(pack:GraphData,current:GraphData,query:string,limit=60){
  const days=new Map<number,[GNode[],GNode[]]>();
  let total=0;
  for(const [side,g] of comparisonData(pack,current,query).entries()){
    for(const node of g.nodes){
      const day=Number.isFinite(node.tick)?Math.floor(node.tick/1440):-Infinity;
      if(!days.has(day))days.set(day,[[],[]]);
      days.get(day)![side].push(node);
      total++;
    }
  }
  const row=(a:GNode[],side:number,full:number)=>'<section><strong>'+(side?'本局经历':'原作参考')+' · '+full+
    (a.length<full?'（显示 '+a.length+'）':'')+'</strong>'+
    (a.map(n=>'<details><summary><small>'+esc(n.when||n.short)+' '+(side&&n.status==='diverged'?'· 发生偏离':'')+'</small>'+esc(n.title)+'</summary><p>'+esc(n.summary)+'</p>'+
    (side?'':(n.detail||[]).map(v=>'<small>'+esc(v)+'</small>').join(''))+'</details>').join('')||
    (full?'<p>本批已达上限，请点击下方「显示更多」。</p>':'<p>当天没有对应记录</p>'))+'</section>';
  const now=current.nowTick===null?null:Math.floor(current.nowTick/1440);
  const cap=Number.isFinite(limit)?Math.max(1,Math.floor(limit)):Infinity;
  let shown=0;
  const parts:string[]=[];
  for(const [d,[a,b]] of [...days].sort(([x],[y])=>x-y)){
    if(shown>=cap)break;
    const sa=[...a].sort((x,y)=>x.tick-y.tick);
    const sb=[...b].sort((x,y)=>x.tick-y.tick);
    const takeA=sa.slice(0,cap-shown); shown+=takeA.length;
    const takeB=sb.slice(0,cap-shown); shown+=takeB.length;
    parts.push('<article '+(d===now?'data-today':'')+'><h3>'+
      (Number.isFinite(d)?esc(formatTick(d*1440,pack.origin).split(' ')[0]):'日期待定')+(d===now?' · 当前日':'')+'</h3>'+
      row(takeA,0,sa.length)+row(takeB,1,sb.length)+'</article>');
  }
  const more=shown<total?'<div class="cg-compare-more-wrap"><button type="button" class="menu_button cg-compare-more" data-act="compare-more">显示更多（已显示 '+shown+' / '+total+' 组）</button></div>':'';
  return '<div class="cg-comparison"><p>按同一天并排查看。时间接近不代表两件事相同。点标题查看详情。</p>'+
    (pack.order?'<p>顺位剧情请看上方，日期不会推动它们。</p>':!pack.nodes.length?'<p>本局未载入原作事件。请到世界解析中心打开「原作时间线」，核对后加入本局。</p>':'')+
    parts.join('')+more+
    (days.size?'':'<p>没有匹配的记录</p>')+'</div>';
}

export class GraphPanel {
  private comparing=false;
  el: HTMLElement;
  private data: { pack: GraphData | null; current: GraphData | null } = { pack: null, current: null };
  private mode: 'pack' | 'current' = 'current';
  private filter = defaultFilter();
  private vb = { x: 0, y: 0, w: 1600, h: 600 };
  private keepView = false;
  private sig = '';
  private selected: string | null = null;
  /** `preview` names a library pack shown without a chat binding (only its canon reference view). */
  private getData: (spoilers: boolean) => { pack: GraphData | null; current: GraphData | null; spoilers: boolean; digested?: boolean; preview?: string };
  /** Called when the panel closes or the user leaves a library pack preview. */
  onPreviewEnd: (() => void) | null = null;
  private setSpoilers: (v: boolean) => void;
  private onEventAction: (act: 'force' | 'unforce' | 'focus' | 'digest' | 'undigest' | 'reanalyze' | 'conclude' | 'link-occurred' | 'link-diverged' | 'set-frame', id: string, ids?: string[]) => Promise<void>;
  private linkCandidates: (id: string) => { id: string; title: string; when: string }[];
  private armed: string | null = null;
  /** A preview has no game to act on: no game actions (force, link, digest...) are offered. */
  private preview = false;
  private acts() { return this.mode === 'current' && !this.preview && !this.comparing; }
  /** The current layout and the window of it that is drawn (see graphContent). */
  private GL: GraphLayout | null = null;
  private drawn: GraphView | null = null;
  private redrawTimer: ReturnType<typeof setTimeout> | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private compareLimit = 60;
  private storyCollapsed: boolean | null = null;
  private storyObserver?: MutationObserver;
  private dragged = false;
  private getMembers: (spoilers: boolean) => MembersView | null;
  private getNature: (spoilers: boolean) => NatureView | null;
  private getRelations: (spoilers: boolean, scope: RelationshipScope, includeCanonBase?: boolean) => RelationsView | null;
  private sharedOnly = false;
  private includeCanonBase = false;
  private get relationScope(): RelationshipScope {
    return this.mode==='pack' ? 'canon' : this.sharedOnly ? 'shared' : 'story';
  }
  private relations?:RelationsView | null;
  private relationRows(spoilers:boolean){
    // A panel render pins one branch snapshot. Searching and paging never re-read the transcript.
    if (this.relations === undefined) {
      const overlay = this.mode === 'current' && !this.sharedOnly ? this.includeCanonBase : false;
      this.relations = this.getRelations(spoilers, this.relationScope, overlay);
    }
    return this.relations;
  }
  private filteredRelationRows(spoilers: boolean) {
    const data = this.relationRows(spoilers);
    const q = this.filter.q.trim().toLowerCase();
    const rows = data?.rows.filter((r) => !q || r.a.toLowerCase().includes(q) || r.b.toLowerCase().includes(q)) || [];
    return { data, q, rows };
  }

  constructor(getData: GraphPanel['getData'], setSpoilers: (v: boolean) => void, onEventAction: GraphPanel['onEventAction'] = async () => undefined, linkCandidates: GraphPanel['linkCandidates'] = () => [], getMembers: GraphPanel['getMembers'] = () => null, getNature: GraphPanel['getNature'] = () => null, getRelations: GraphPanel['getRelations'] = () => null) {
    this.getData = getData;
    this.getRelations = getRelations;
    this.getMembers = getMembers;
    this.getNature = getNature;
    this.setSpoilers = setSpoilers;
    this.onEventAction = onEventAction;
    this.linkCandidates = linkCandidates;
    this.el = document.createElement('div');
    this.el.id = 'canon-graph-panel';
    this.el.className = 'canon-graph-panel';
    this.el.style.display = 'none';
    this.el.tabIndex = -1;
    this.el.setAttribute('role','dialog');
    this.el.setAttribute('aria-label',t('wlTitle'));
    this.el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      ev.stopPropagation();
      if(this.overview?.escape())return;
      const open = this.el.querySelector<HTMLDetailsElement>('.cg-popup[open]');
      if (open) open.open = false;
      else if (this.comparing && this.panel === 'map' && this.resolvedCompareView !== 'order-flow' && this.compareExpand) {
        ev.preventDefault();
        this.collapseCompareExpand();
      }
      else if (this.panel === 'relations' && this.web && this.focusedCommunityId) {
        ev.preventDefault();
        this.focusedCommunityId = '';
        this.renderPanel();
      }
      else if (this.diagram && this.el.querySelector('.cg-detail:not([hidden])')) this.closeDetail();
      else if (this.web && this.narrow() && !this.netSettings.fold) this.toggleLayers();
      else if (this.el.classList.contains('cg-focus-mode')) this.toggleFocus();
      else if (this.selected && this.narrow()) this.closeDetail();
      else this.toggle(false);
    });
    this.el.addEventListener('keydown', ev=>{
      if (ev.isComposing) return;
      const target = (ev.target as Element).closest<SVGElement>('.cn-node');
      if (target && (ev.key==='Enter'||ev.key===' ')) { ev.preventDefault(); this.openVertex(Number(target.dataset.vertex)); return; }
      const cluster = (ev.target as Element).closest<SVGElement>('.cg-cluster-card');
      if (cluster && (ev.key==='Enter'||ev.key===' ')) {
        ev.preventDefault();
        if (cluster.dataset.id) this.handleCompareNodeClick(cluster.dataset.id);
        return;
      }
      const mask = (ev.target as Element).closest<HTMLElement>('[data-act="toggle-spoiler-mask"]');
      if (mask && (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar')) {
        ev.preventDefault();
        if (mask.dataset.maskKey) this.toggleSpoilerMask(mask.dataset.maskKey, true);
      }
    });
    this.el.addEventListener('compositionend', ev => this.onInput(ev));
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (ev) => this.onClick(ev));
    this.el.addEventListener('input', (ev) => this.onInput(ev));
    this.el.addEventListener('change', (ev) => this.onInput(ev));
  }

  isOpen() { return this.el.style.display !== 'none'; }
  onToggle?: (open: boolean) => void;
  onJumpFloor?: (floor: number) => void;
  onOpenAtlas?: (opts?: { view?: 'aliases' }) => void;
  onOpenCheckup?: () => void;
  livingWorld?: LivingWorldController;
  getCommunities?: (spoilers: boolean, scope: RelationshipScope, includeCanonBase?: boolean) => FactionOverview | null;
  openAt(opts: { mode?: 'current' | 'pack'; panel?: WorldlinePanel; query?: string; comparing?: boolean } = {}) {
    if (!this.isOpen()) this.toggle(true);
    if (opts.comparing !== undefined) {
      this.comparing = opts.comparing && !!this.data.pack && !!this.data.current;
      if (this.comparing) { this.factionsView = false; this.focusedCommunityId = ''; }
    }
    if (opts.mode && this.data[opts.mode]) {
      if (opts.mode !== this.mode) this.focusedCommunityId = '';
      this.mode = opts.mode;
      if (opts.comparing === undefined) this.comparing = false;
    }
    if (opts.panel) {
      if (opts.panel !== 'relations') { this.factionsView = false; this.focusedCommunityId = ''; }
      this.panel = opts.panel;
      if (opts.panel === 'overview' || opts.panel === 'list' || opts.panel === 'map') this.lastEvents = opts.panel;
      if (opts.panel === 'pulses') {
        this.comparing = false;
        if (this.data.current) this.mode = 'current';
      }
    }
    if (opts.query !== undefined) {
      this.filter = defaultFilter();
      this.filter.q = opts.query;
    }
    this.resetView();
    this.renderPanel();
  }
  private returnFocus: HTMLElement | null = null;
  private filtered: GraphData | null = null;
  private list: ReturnType<typeof orderedEvents> | null = null;
  private start = 0;
  private end = 0;
  private mapControl?: (op: string) => void;
  private projectionTracks?:GraphData[];
  private compareView: 'auto' | CompareMapView = 'auto';
  private includeGuesses = false;
  private resolvedCompareView: CompareMapView = 'calendar';
  private compareBalance: CompareBalanceMode = 'union';
  private compareExpand: CompareExpandWindow | null = null;
  private comparePlan: BalancedComparisonPlan | null = null;
  private compareBasePlan: BalancedComparisonPlan | null = null;
  private compareSourceTracks: { pack: GraphData; current: GraphData } | null = null;
  private selectedCluster: ClusterCardMeta | null = null;
  private pendingCompareFocusId: string | null = null;
  private alignmentMarksCache?: AlignmentMark[];
  private orderFlowBundle?: OrderFlowBundle;
  private orderFlowTop?: GraphData;
  private story?:ReturnType<typeof mountStory>;
  private resize?: ResizeObserver;
  private loaded?: ReturnType<GraphPanel['getData']>;
  private panel: WorldlinePanel = 'overview';
  private pulseFilter: PulseFilter = 'all';
  private pulseBusy = false;
  private pulseError = '';
  private revealedSpoilers = new Set<string>();
  overviewEditor?:OverviewEditor;
  alignmentEditor?:AlignmentEditor;
  private aligned=true;
  private overview?:ReturnType<typeof mountOverview>|ReturnType<typeof mountAligned>;
  private relationPage = 0;
  private lastEvents: 'overview' | 'list' | 'map' = 'overview';
  private get events() { return this.panel === 'list' || this.panel === 'map'||this.panel==='overview'; }
  private get activeFilters() {
    return Number(!!this.filter.arc) + Number(this.filter.lanes.size !== LANES.length) + Number(this.filter.view !== 'all');
  }

  toggle(open?: boolean) {
    const o = open ?? !this.isOpen();
    if (o && !this.isOpen()) this.returnFocus = document.activeElement as HTMLElement | null;
    this.el.style.display = o ? '' : 'none';
    this.onToggle?.(o);
    if (o) {
      this.refresh();
      this.el.focus({ preventScroll: true });
    } else {
      this.resize?.disconnect();
      this.storyObserver?.disconnect();
      this.storyObserver = undefined;
      if (this.redrawTimer) clearTimeout(this.redrawTimer);
      if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null; }
      this.storyCollapsed = null;
      this.onPreviewEnd?.();
      this.returnFocus?.focus({ preventScroll: true });
      this.returnFocus = null;
      this.resetView();
      this.comparing=false;
      this.aligned=true;
      this.mode = 'current';
      this.panel = this.lastEvents = 'overview';
      this.pulseFilter = 'all';
      this.pulseBusy = false;
      this.pulseError = '';
      this.revealedSpoilers.clear();
      this.overview?.dispose();this.overview=undefined;
      this.filter = defaultFilter();
      this.el.classList.remove('cg-focus-mode');
      this.el.replaceChildren();
      this.loaded = undefined;
      this.relations = undefined;
      this.sharedOnly = false;
      this.includeCanonBase = false;
      this.factionsView = false;
      this.factionsFilter = 'all';
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.activeCommunityOverlay = undefined;
      this.selectedVertex = -1;
      this.focusedVertex = false;
      this.netSettings.showAll = false;
      this.netSettings.colorByCommunity = false;
      this.list = this.filtered = this.GL = null;
      this.data = { current: null, pack: null };
      this.mapControl = undefined;
      this.projectionTracks=undefined;
      this.compareView = 'auto';
      this.includeGuesses = false;
      this.resolvedCompareView = 'calendar';
      this.clearCompareExpand();
      this.comparePlan = null;
      this.compareBasePlan = null;
      this.compareSourceTracks = null;
      this.alignmentMarksCache = undefined;
      this.orderFlowBundle = undefined;
      this.orderFlowTop = undefined;
      this.story=undefined;
    }
  }

  private netSettings = netDefaults();
  private network?: Network;
  private selectedVertex = -1;
  private focusedVertex = false;
  private temporal = false;
  private table = false;
  private factionsView = false;
  private factionsFilter: 'all' | 'conflict' | 'bridges' = 'all';
  private focusedCommunityId = '';
  private cachedOverview: FactionOverview | null = null;
  private overviewLoaded = false;
  private activeCommunityOverlay?: NetworkCommunityOverlay;
  private saveView?: (settings:Record<string,boolean>)=>void;
  configureView(settings:Record<string,unknown>|undefined,save:(settings:Record<string,boolean>)=>void){
    this.saveView=save;
    if(typeof settings?.light==='boolean')this.netSettings.light=settings.light;
    if(typeof settings?.labels==='boolean')this.netSettings.labels=settings.labels;
    if(typeof settings?.temporal==='boolean')this.temporal=settings.temporal;
    if(typeof settings?.table==='boolean')this.table=settings.table;
  }
  private get diagram() { return this.panel === 'map' || this.panel === 'relations'; }
  private get factionsActive() { return !this.comparing && this.panel === 'relations' && this.factionsView && !!this.getCommunities; }
  private get web() { return !this.comparing && (this.panel === 'map' ? !this.temporal : this.panel === 'relations' && !this.table && !this.factionsActive); }
  private communityOverview(spoilers: boolean): FactionOverview | null {
    if (!this.getCommunities) return null;
    if (!this.overviewLoaded) {
      const overlay = this.mode === 'current' && !this.sharedOnly ? this.includeCanonBase : false;
      try {
        this.cachedOverview = this.getCommunities(spoilers, this.relationScope, overlay);
      } catch {
        this.cachedOverview = null;
      }
      this.overviewLoaded = true;
    }
    return this.cachedOverview;
  }
  private buildCommunityOverlay(overview: FactionOverview | null): NetworkCommunityOverlay | undefined {
    if (!this.getCommunities || !overview) return undefined;
    const slotByEntity = new Map<string, number>();
    const communityByEntity = new Map<string, string>();
    for (const c of overview.communities) {
      const slot = Number.isFinite(c.colorIndex) ? ((Math.trunc(c.colorIndex) % 8) + 8) % 8 : 0;
      for (const id of c.memberIds) {
        slotByEntity.set(id, slot);
        communityByEntity.set(id, c.id);
      }
    }
    let focused: NetworkCommunityOverlay['focused'] = null;
    if (this.focusedCommunityId) {
      const target = overview.communities.find((c) => c.id === this.focusedCommunityId);
      if (target) {
        const bridgeKindByPair = new Map<string, 'ally' | 'conflict'>();
        for (const b of target.bridges) {
          const pk = communityPairKey(b.personA, b.personB);
          if (b.kind === 'conflict' || !bridgeKindByPair.has(pk)) {
            bridgeKindByPair.set(pk, b.kind);
          }
        }
        focused = {
          id: target.id,
          name: target.name,
          colorIndex: target.colorIndex,
          memberIds: new Set(target.memberIds),
          bridgeKindByPair,
        };
      } else {
        this.focusedCommunityId = '';
      }
    }
    return {
      slotByEntity,
      communityByEntity,
      hasCommunities: overview.communities.length > 0,
      focused,
    };
  }
  private resetNetwork() {
    const { light, labels, showAll, colorByCommunity } = this.netSettings;
    this.netSettings = { ...netDefaults(), light, labels, showAll, colorByCommunity, fold:this.narrow() || this.el.classList.contains('cg-focus-mode') };
    this.network = undefined;
    this.activeCommunityOverlay = undefined;
    this.selectedVertex = -1;
    this.focusedVertex = false;
  }

  private drawNetwork(canvas: HTMLElement, events: GraphData | null, rows: RelationsView['rows']) {
    const settings = this.netSettings;
    this.el.querySelector('[data-act="layers"]')?.setAttribute('aria-expanded',String(!settings.fold));
    const w = Math.max(300,canvas.clientWidth - (settings.fold || this.narrow() ? 0 : 216));
    const h = Math.max(180,canvas.clientHeight - 58);
    const g = makeNetwork(events,rows,settings,w,h);
    this.network = g;
    const overlay = this.panel === 'relations' && this.loaded && this.getCommunities
      ? this.buildCommunityOverlay(this.communityOverview(this.loaded.spoilers))
      : undefined;
    this.activeCommunityOverlay = overlay;
    canvas.innerHTML = networkHtml(g, settings, this.panel === 'relations', overlay);
    this.bindCanvas();
    if (this.panel === 'relations') {
      const allBtn = this.el.querySelector<HTMLElement>('[data-act="net-show-all"]');
      if (allBtn) allBtn.textContent = t('netShowAllCount').replace('{n}', String(rows.length));
      const pagedBtn = this.el.querySelector<HTMLElement>('[data-act="net-paged"]');
      const pageSize = w <= 760 ? 8 : w < 1250 ? 16 : 24;
      if (pagedBtn) pagedBtn.textContent = t('netPagedCount').replace('{n}', String(pageSize));
      const q = this.filter.q.trim().toLowerCase();
      if (q && g.nodes.length) {
        let hit = g.nodes.findIndex((n) => n.title.toLowerCase() === q);
        if (hit < 0) hit = g.nodes.findIndex((n) => n.title.toLowerCase().includes(q));
        if (hit < 0) hit = 0;
        this.selectedVertex = hit;
        this.applyNetworkHighlight(hit);
        this.centerVertex(hit);
      } else if (overlay?.focused) {
        this.centerCommunity(overlay.focused.memberIds);
      }
    }
  }

  private centerCommunity(memberIds: ReadonlySet<string>) {
    const net = this.network;
    const svg = this.el.querySelector<SVGSVGElement>('.cn-svg');
    if (!net || !svg || !memberIds.size) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let count = 0;
    for (const v of net.nodes) {
      const eid = vertexEntityId(v);
      if (!eid || !memberIds.has(eid)) continue;
      const r = v.radius || 18;
      if (v.x - r < minX) minX = v.x - r;
      if (v.x + r > maxX) maxX = v.x + r;
      if (v.y - r < minY) minY = v.y - r;
      if (v.y + r + 38 > maxY) maxY = v.y + r + 38;
      count++;
    }
    if (!count) return;
    const cw = svg.clientWidth || Math.max(300, (this.el.clientWidth || 1200) - 360);
    const ch = svg.clientHeight || Math.max(200, (this.el.clientHeight || 800) - 160);
    const pad = 96;
    const boxW = Math.max(260, (maxX - minX) + pad * 2);
    const boxH = Math.max(200, (maxY - minY) + pad * 2);
    const scale = Math.max(0.55, boxW / cw, boxH / ch);
    const w = cw * scale;
    const h = ch * scale;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.vb = { x: cx - w / 2, y: cy - h / 2, w, h };
    svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
  }

  private centerVertex(index: number) {
    const net = this.network, v = net?.nodes[index];
    const svg = this.el.querySelector<SVGSVGElement>('.cn-svg');
    if (!net || !v || !svg) return;
    const cw = svg.clientWidth || Math.max(300, (this.el.clientWidth || 1200) - 360);
    const ch = svg.clientHeight || Math.max(200, (this.el.clientHeight || 800) - 160);
    const curK = this.vb.w / cw;
    const targetK = !Number.isFinite(curK) || curK <= 0 || curK > 1.25 ? 1.05 : Math.max(0.45, curK);
    const w = cw * targetK, h = ch * targetK;
    this.vb = { x: v.x - w / 2, y: v.y - h / 2, w, h };
    svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
    this.focusedVertex = true;
  }

  private applyNetworkHighlight(hoverIdx?: number) {
    const net = this.network;
    if (!net) return;
    const targetIdx = hoverIdx !== undefined ? hoverIdx : this.selectedVertex;
    const here = targetIdx >= 0 ? net.nodes[targetIdx] : undefined;
    const focused = !here && this.panel === 'relations' && this.focusedCommunityId
      ? this.activeCommunityOverlay?.focused ?? null
      : null;

    if (here) {
      const related = new Set(net.edges.filter(e => e.a === here || e.b === here).flatMap(e => [e.a, e.b]));
      this.el.querySelectorAll<SVGGElement>('.cn-node').forEach((el, i) => {
        el.classList.toggle('cn-selected', i === targetIdx);
        el.classList.toggle('cn-dim', i !== targetIdx && !related.has(net.nodes[i]));
      });
      this.el.querySelectorAll<SVGPathElement>('.cn-wire').forEach((el, i) => {
        const edge = net.edges[i];
        if (!edge) return;
        el.classList.toggle('cn-highlight', edge.a === here || edge.b === here);
        el.classList.toggle('cn-dim', edge.a !== here && edge.b !== here);
      });
      this.el.querySelectorAll<SVGPathElement>('.cn-wire-aura').forEach((el) => {
        const idx = Number(el.getAttribute('data-edge-aura'));
        const edge = net.edges[idx];
        if (!edge) return;
        el.classList.toggle('cn-highlight', edge.a === here || edge.b === here);
        el.classList.toggle('cn-dim', edge.a !== here && edge.b !== here);
      });
      return;
    }

    if (focused) {
      const vertexIdx = new Map(net.nodes.map((v, i) => [v, i] as const));
      const focusedMembers = new Set<number>();
      const focusedAdjacent = new Set<number>();
      net.nodes.forEach((v, i) => {
        const eid = vertexEntityId(v);
        if (eid && focused.memberIds.has(eid)) focusedMembers.add(i);
      });
      const edgeDim: boolean[] = [];
      const edgeBridge: Array<'ally' | 'conflict' | ''> = [];
      for (let i = 0; i < net.edges.length; i++) {
        const e = net.edges[i];
        const ai = vertexIdx.get(e.a);
        const bi = vertexIdx.get(e.b);
        const aIn = ai !== undefined && focusedMembers.has(ai);
        const bIn = bi !== undefined && focusedMembers.has(bi);
        const touchesFocused = aIn || bIn;
        const isCross = aIn !== bIn;
        if (isCross) {
          if (aIn && bi !== undefined) focusedAdjacent.add(bi);
          else if (bIn && ai !== undefined) focusedAdjacent.add(ai);
        }
        let bKind: 'ally' | 'conflict' | '' = '';
        if (isCross && e.key !== 'SameBody' && e.key !== 'LinkedMind' && focused.bridgeKindByPair) {
          const aEid = vertexEntityId(e.a);
          const bEid = vertexEntityId(e.b);
          if (aEid && bEid) {
            bKind = focused.bridgeKindByPair.get(communityPairKey(aEid, bEid)) || '';
          }
        }
        edgeDim[i] = !touchesFocused;
        edgeBridge[i] = bKind;
      }
      this.el.querySelectorAll<SVGGElement>('.cn-node').forEach((el, i) => {
        el.classList.remove('cn-selected');
        el.classList.toggle('cn-comm-focus', focusedMembers.has(i));
        el.classList.toggle('cn-dim', !focusedMembers.has(i) && !focusedAdjacent.has(i));
      });
      this.el.querySelectorAll<SVGPathElement>('.cn-wire').forEach((el, i) => {
        el.classList.remove('cn-highlight');
        el.classList.toggle('cn-dim', !!edgeDim[i]);
        el.classList.toggle('cn-bridge-ally', edgeBridge[i] === 'ally');
        el.classList.toggle('cn-bridge-conflict', edgeBridge[i] === 'conflict');
      });
      this.el.querySelectorAll<SVGPathElement>('.cn-wire-aura').forEach((el) => {
        const idx = Number(el.getAttribute('data-edge-aura'));
        el.classList.remove('cn-highlight');
        el.classList.toggle('cn-dim', !!edgeDim[idx]);
      });
      return;
    }

    this.el.querySelectorAll<SVGGElement>('.cn-node').forEach((el) => {
      el.classList.remove('cn-selected', 'cn-dim', 'cn-comm-focus');
    });
    this.el.querySelectorAll<SVGPathElement>('.cn-wire').forEach((el) => {
      el.classList.remove('cn-highlight', 'cn-dim', 'cn-bridge-ally', 'cn-bridge-conflict');
    });
    this.el.querySelectorAll<SVGPathElement>('.cn-wire-aura').forEach((el) => {
      el.classList.remove('cn-highlight', 'cn-dim');
    });
  }

  private markVertex(index: number) {
    this.applyNetworkHighlight(index >= 0 ? index : undefined);
  }

  private openVertex(index:number) {
    const net=this.network, v=net?.nodes[index];
    if (!net || !v) return;
    this.selectedVertex = index;
    if (this.el.clientWidth<=1030 && !this.netSettings.fold) this.toggleLayers();
    const detail=this.el.querySelector<HTMLElement>('.cg-detail')!;
    if (v.event) this.select(v.event,true);
    else {
      this.selected=this.armed=null;
      detail.hidden=false;
      detail.innerHTML=`<div class="cg-detailbar"><button data-act="back">‹ ${t('wlBack')}</button><b>${t('net'+v.kind)}</b></div><h3>${esc(v.title)}</h3>`;
    }
    const center = `<button data-act="net-center" data-at="${index}">${t('netCenter')}</button>`;
    detail.querySelector('h3')?.insertAdjacentHTML('afterend',center);
    detail.insertAdjacentHTML('beforeend',netDetails(net,v));
    detail.scrollTop=0;
    this.markVertex(index);
    if (this.narrow()) detail.querySelector('button')?.focus({preventScroll:true});
  }

  private readAlignmentMarks(data: OverviewData): AlignmentMark[] {
    if (this.preview || !this.alignmentEditor) return [];
    if (this.alignmentMarksCache === undefined) {
      this.alignmentMarksCache = this.alignmentEditor.read(data) || [];
    }
    return this.alignmentMarksCache;
  }

  private isPackOrderFlow(pack: GraphData | null): boolean {
    return !this.comparing && this.mode === 'pack' && this.panel === 'map' && hasOrderFlow(pack) && (pack?.nodes.length ?? 0) <= 3;
  }

  private resolveCompareView(d: NonNullable<GraphPanel['loaded']>): CompareMapView {
    if (!this.comparing || this.panel !== 'map' || !d.pack || !d.current || !hasOrderFlow(d.pack)) return 'calendar';
    if (this.compareView !== 'auto') return this.compareView;
    this.projectionTracks ??= projectedTracks(d.pack, d.current, (data) => this.readAlignmentMarks(data), this.includeGuesses);
    return shouldPreferOrderFlow(d.pack, this.projectionTracks[0]) ? 'order-flow' : 'calendar';
  }

  private networkBar() {
    if (!this.diagram) return '';
    const focus = this.el.classList.contains('cg-focus-mode');
    if(this.comparing) {
      const hasOrder = hasOrderFlow(this.loaded?.pack);
      const isOrderFlow = hasOrder && this.resolvedCompareView === 'order-flow';
      const hint = isOrderFlow
        ? '上轨按原作顺位展开因果网，下轨按本局时间排列，两轨独立拖动缩放；点配对卡片同步定位。'
        : '横向同步移动，纵向各自浏览。点事件查看对应，位置接近不代表存在因果。';
      const controls = hasOrder
        ? `<div class="cg-compare-seg" role="group" aria-label="对照视图">`
          + `<button type="button" data-compare-view="order-flow" aria-pressed="${isOrderFlow}">顺位因果流</button>`
          + `<button type="button" data-compare-view="calendar" aria-pressed="${!isOrderFlow}">日历对照</button>`
          + `</div>`
          + `<label class="cg-compare-guess" title="仅在本地用关键词免费推测可能对应的幕次（0 费用，不调用 AI，不修改存档，也不计入因果边）">`
          + `<input type="checkbox" data-compare-guess ${this.includeGuesses ? 'checked' : ''}>`
          + `<em>含本地推测<i class="cg-guess-cost"> (0 费用)</i></em></label>`
        : '';
      const balanceModes: [CompareBalanceMode, string, string][] = [
        ['union', 'cmpBalanceUnion', 'cmpBalanceUnionTip'],
        ['canon', 'cmpBalanceCanon', 'cmpBalanceCanonTip'],
        ['play', 'cmpBalancePlay', 'cmpBalancePlayTip'],
      ];
      const balanceSeg = this.panel === 'map' && !isOrderFlow
        ? `<div class="cg-balance-seg" role="group" aria-label="${esc(t('cmpBalanceLabel'))}">`
          + balanceModes.map(([m, labelKey, tipKey]) =>
            `<button type="button" class="cg-balance-btn${m === this.compareBalance ? ' is-on' : ''}" data-compare-balance="${m}" aria-pressed="${m === this.compareBalance}" title="${esc(t(tipKey))}">${esc(t(labelKey))}</button>`
          ).join('')
          + `</div>`
        : '';
      return `<div class="cn-bar cg-compare-bar">
        <strong>上下对照</strong>${controls}${balanceSeg}<span class="cg-compare-hint">${hint}</span>
        <button data-act="out" aria-label="${t('wlOut')}">−</button><button data-act="in" aria-label="${t('wlIn')}">＋</button>
        <button data-act="fit">${t('graphFit')}</button><button data-act="net-focus">${t(focus ? 'netExit':'netFocus')}</button>
      </div>`;
    }
    if (this.isPackOrderFlow(this.loaded?.pack ?? null)) {
      return `<div class="cn-bar cg-compare-bar">
        <strong>原作顺位因果流</strong><span class="cg-compare-hint">按主线顺位展开因果网（不伪造日历日期）。点幕次查看前因与后续。</span>
        <button data-act="out" aria-label="${t('wlOut')}">−</button><button data-act="in" aria-label="${t('wlIn')}">＋</button>
        <button data-act="fit">${t('graphFit')}</button><button data-act="net-focus">${t(focus ? 'netExit':'netFocus')}</button>
      </div>`;
    }
    let relModeSeg = '';
    if (this.panel === 'relations' && this.web && this.loaded) {
      const { rows } = this.filteredRelationRows(this.loaded.spoilers);
      if (rows.length) {
        const panelW = this.el.clientWidth || (typeof innerWidth === 'number' ? innerWidth : 1200);
        const stageW = Math.max(300, panelW - (this.netSettings.fold || this.narrow() ? 0 : 216));
        const pageSize = stageW <= 760 ? 8 : stageW < 1250 ? 16 : 24;
        relModeSeg = `<div class="cn-mode-seg" role="group" aria-label="${esc(t('netGraph'))}">`
          + `<button type="button" data-act="net-paged" aria-pressed="${!this.netSettings.showAll}">${esc(t('netPagedCount').replace('{n}', String(pageSize)))}</button>`
          + `<button type="button" data-act="net-show-all" aria-pressed="${this.netSettings.showAll}">${esc(t('netShowAllCount').replace('{n}', String(rows.length)))}</button>`
          + `</div>`;
      }
    }
    let commColorBtn = '';
    if (this.panel === 'relations' && this.web && this.loaded && this.getCommunities) {
      const overview = this.communityOverview(this.loaded.spoilers);
      if (overview && overview.communities.length > 0) {
        commColorBtn = `<button type="button" class="cn-comm-color-btn${this.netSettings.colorByCommunity ? ' is-on' : ''}" data-act="toggle-community-color" aria-pressed="${!!this.netSettings.colorByCommunity}">${esc(t('graph.factionsColorToggle'))}</button>`;
      }
    }
    const aliasJump = this.panel === 'relations' && this.onOpenAtlas
      ? `<button type="button" class="cg-alias-jump" data-act="open-atlas-aliases" title="${esc(t('mergeAliasesTip'))}">${esc(t('mergeAliasesJump'))}</button>`
      : '';
    const hasFactions = this.panel === 'relations' && !!this.getCommunities;
    const classicActive = this.panel === 'map' ? !this.web : (this.table && !this.factionsActive);
    const viewsHtml = hasFactions
      ? `<div class="cn-views"><button type="button" data-act="web"${this.web ? ' class="is-on"' : ''} aria-pressed="${this.web}">${t('netGraph')}</button>
      <button type="button" data-act="factions"${this.factionsActive ? ' class="is-on"' : ''} aria-pressed="${this.factionsActive}">${esc(t('graph.factionsView'))}</button>
      <button type="button" data-act="classic"${classicActive ? ' class="is-on"' : ''} aria-pressed="${classicActive}">${t('netTable')}</button></div>`
      : `<div class="cn-views"><button data-act="web" aria-pressed="${this.web}">${t('netGraph')}</button>
      <button data-act="classic" aria-pressed="${!this.web}">${t(this.panel==='map'?'netTime':'netTable')}</button></div>`;
    return `<div class="cn-bar">
      ${viewsHtml}
      ${relModeSeg}
      ${commColorBtn}
      ${aliasJump}
      ${this.web ? `<button data-act="layers" aria-expanded="${!this.netSettings.fold}">${t('netOptions')}</button>`:''}
      <button data-act="net-focus">${t(focus ? 'netExit':'netFocus')}</button>
    </div>`;
  }

  private clearCompareExpand() {
    this.compareExpand = null;
    this.selectedCluster = null;
    this.pendingCompareFocusId = null;
  }

  private collapseCompareExpand() {
    if (!this.compareExpand && !this.selectedCluster) return;
    const prevSource = this.compareExpand?.sourceId ?? null;
    this.clearCompareExpand();
    this.selected = null;
    if (prevSource && !isClusterNodeId(prevSource)) {
      this.pendingCompareFocusId = prevSource;
    }
    this.draw();
  }

  private ensureCompareBasePlan(): BalancedComparisonPlan | null {
    if (!this.compareSourceTracks) return null;
    if (
      !this.compareBasePlan ||
      this.compareBasePlan.axis.mode !== this.compareBalance
    ) {
      this.compareBasePlan = buildBalancedComparison({
        pack: this.compareSourceTracks.pack,
        current: this.compareSourceTracks.current,
        mode: this.compareBalance,
        expand: null,
        searching: false,
      });
    }
    return this.compareBasePlan;
  }

  private clusterItemsHtml(members: GNode[], query: string): string {
    const q = query.trim().toLowerCase();
    const list = q
      ? members.filter((m) =>
          [m.title, m.summary, m.account || '', m.when, m.short || '', ...(m.refs || []).map((r) => r.name)]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : members;
    if (!list.length) {
      return `<div class="cg-cluster-empty">${esc(t('cmpClusterEmpty'))}</div>`;
    }
    const pairedLabel = esc(t('cmpClusterPaired'));
    return list.map((m) => {
      const isPaired = !!(m.paired && m.paired.length);
      const whenText = m.short || m.when || '';
      const sumText = m.account || m.summary || '';
      return `<button type="button" class="cg-cluster-item" data-cluster-member="${esc(m.id)}">`
        + `<span class="cg-cluster-item-top"><span>${esc(m.title)}</span>${whenText ? `<span class="cg-cluster-item-when">${esc(whenText)}</span>` : ''}</span>`
        + (isPaired ? `<span class="cg-cluster-paired-tag">${pairedLabel}</span>` : '')
        + (sumText ? `<span class="cg-cluster-item-sum">${esc(clip(sumText, 90))}</span>` : '')
        + `</button>`;
    }).join('');
  }

  private renderClusterDetail(meta: ClusterCardMeta) {
    const detail = this.el.querySelector<HTMLElement>('.cg-detail');
    if (!detail) return;
    const sideLabel = t(meta.track === 'pack' ? 'cmpClusterCanon' : 'cmpClusterPlay');
    const title = tf('cmpClusterTitle', { side: sideLabel, n: meta.count });
    const targetBalance: CompareBalanceMode = meta.track === 'pack' ? 'canon' : 'play';
    const switchKey = meta.track === 'pack' ? 'cmpClusterSwitchCanon' : 'cmpClusterSwitchPlay';
    const searchPlaceholder = esc(t('cmpClusterSearch'));
    if (detail.hidden) this.lastScroll = this.el.querySelector('.cg-stream')?.scrollTop || 0;
    detail.hidden = false;
    detail.innerHTML = `<div class="cg-detailbar"><button type="button" data-act="back">‹ ${esc(t('wlBack'))}</button><b>${esc(sideLabel)} · ${esc(t('wlDetail'))}</b></div>`
      + `<div class="cg-cluster-detail">`
      + `<div class="cg-cluster-head">`
      + `<h3>${esc(title)}</h3>`
      + `<div class="cg-cluster-range">${esc(meta.rangeLabel)}</div>`
      + `<p>${esc(t('cmpClusterHint'))}</p>`
      + `</div>`
      + `<div class="cg-cluster-actions">`
      + `<button type="button" class="cg-cluster-switch" data-switch-balance="${targetBalance}">${esc(t(switchKey))}</button>`
      + `</div>`
      + `<input type="search" class="text_pole cg-cluster-search" placeholder="${searchPlaceholder}" aria-label="${searchPlaceholder}">`
      + `<div class="cg-cluster-list">${this.clusterItemsHtml(meta.members, '')}</div>`
      + `</div>`;
    detail.scrollTop = 0;
    if (this.narrow()) detail.querySelector('button')?.focus({ preventScroll: true });
  }

  private handleCompareNodeClick(id: string) {
    if (!this.comparing || this.panel !== 'map' || this.resolvedCompareView === 'order-flow') {
      this.select(id, true);
      const node = this.filtered?.nodes.find((x) => x.id === id);
      if (this.comparing) this.mapControl?.(node?.paired?.length ? 'selected' : 'clear-pair');
      return;
    }
    const searching = !!this.filter.q.trim();
    if (
      this.compareBalance === 'union' ||
      searching ||
      !this.compareSourceTracks ||
      this.comparePlan?.axis.effectiveMode === 'union'
    ) {
      this.selectedCluster = null;
      this.select(id, true);
      const node = this.filtered?.nodes.find((x) => x.id === id);
      this.mapControl?.(node?.paired?.length ? 'selected' : 'clear-pair');
      return;
    }
    const basePlan = this.ensureCompareBasePlan();
    if (!basePlan) return;

    // 1. Clicked a compressed-side Cluster Card: unfold all members and open searchable Cluster Detail panel.
    if (isClusterNodeId(id)) {
      const meta = this.comparePlan?.clusters.get(id) ?? basePlan.baseClusters.get(id) ?? null;
      if (!meta) return;
      const compressedTrack: 'pack' | 'play' = this.compareBalance === 'canon' ? 'play' : 'pack';
      const nextExpand = computeExpandWindow(this.compareSourceTracks, this.compareBalance, id, basePlan)
        ?? (meta.memberIds.length > 0
          ? {
              sourceId: meta.id,
              compressedTrack,
              winLo: meta.tickLo,
              winHi: meta.tickHi,
              expandedNodeIds: [...meta.memberIds],
              expandedCount: meta.memberIds.length,
            }
          : null);
      this.compareExpand = nextExpand;
      this.selectedCluster = meta;
      this.selected = null;
      this.pendingCompareFocusId = nextExpand?.expandedNodeIds[0] ?? null;
      this.draw();
      return;
    }

    // 2. Clicked an already-expanded compressed-side event: keep accordion open and show its detail.
    if (isNodeInExpandWindow(this.compareExpand, id)) {
      this.selectedCluster = null;
      this.select(id, true);
      const node = this.filtered?.nodes.find((x) => x.id === id);
      this.mapControl?.(node?.paired?.length ? 'selected' : 'clear-pair');
      return;
    }

    // 3. Clicked a primary-side event E: compute Focus+Context local accordion window.
    const primaryGraph = this.compareBalance === 'canon' ? this.compareSourceTracks.pack : this.compareSourceTracks.current;
    if (primaryGraph.nodes.some((n) => n.id === id)) {
      const prevExpand = this.compareExpand;
      const nextExpand = computeExpandWindow(this.compareSourceTracks, this.compareBalance, id, basePlan);
      const changed = !expandWindowsEqual(prevExpand, nextExpand);
      this.compareExpand = nextExpand;
      this.selectedCluster = null;
      this.selected = id;
      if (changed) {
        this.pendingCompareFocusId = id;
        this.draw();
      } else {
        this.select(id, true);
        const node = this.filtered?.nodes.find((x) => x.id === id);
        this.mapControl?.(node?.paired?.length ? 'selected' : 'clear-pair');
      }
      return;
    }

    // 4. Clicked an unclustered individual compressed-side event: select without mutating expand.
    this.selectedCluster = null;
    this.select(id, true);
    const node = this.filtered?.nodes.find((x) => x.id === id);
    this.mapControl?.(node?.paired?.length ? 'selected' : 'clear-pair');
  }

  private resetView() {
    this.resetNetwork();
    this.clearCompareExpand();
    this.keepView = false;
    this.selected = null;
    this.armed = null;
    this.start = this.end = this.relationPage = 0;
    this.compareLimit = 60;
  }

  private syncStoryStrip(strip: HTMLElement) {
    const narrow = typeof matchMedia === 'function' && matchMedia('(max-width: 480px), (max-height: 450px)').matches;
    const collapsed = narrow ? (this.storyCollapsed ?? true) : false;
    strip.classList.toggle('is-collapsed', collapsed);
    const header = strip.querySelector('header');
    if (!header) return;
    let btn = header.querySelector<HTMLButtonElement>('[data-story-toggle]');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cg-story-toggle';
      btn.dataset.storyToggle = '1';
      btn.onclick = (e) => {
        e.stopPropagation();
        this.storyCollapsed = !strip.classList.contains('is-collapsed');
        this.syncStoryStrip(strip);
      };
      header.append(btn);
    }
    btn.textContent = collapsed ? '展开' : '收起';
    btn.setAttribute('aria-expanded', String(!collapsed));
  }

  refresh() {
    if (!this.isOpen()) return;
    const d = this.getData(false);
    if (this.preview !== !!d.preview || (d.preview && d.preview !== this.loaded?.preview)) {
      this.comparing=false;
      this.mode = d.preview ? 'pack' : 'current';
      this.panel = this.lastEvents = 'overview';
      this.pulseFilter = 'all';
      this.pulseError = '';
      this.factionsView = false;
      this.factionsFilter = 'all';
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.netSettings.colorByCommunity = false;
      this.revealedSpoilers.clear();
      this.filter = defaultFilter();
      this.resetView();
    }
    if (!d.spoilers && this.revealedSpoilers.size) this.revealedSpoilers.clear();
    this.loaded = d;
    this.data = { pack: d.pack, current: d.current };
    this.preview = !!d.preview;
    if(!d.pack || !d.current) this.comparing=false;
    if (!d.current && d.pack) this.mode = 'pack';
    if (!d.pack && d.current) this.mode = 'current';
    this.renderPanel();
  }

  private renderPanel() {
    if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null; }
    this.relations = undefined;
    this.cachedOverview = null;
    this.overviewLoaded = false;
    this.projectionTracks=undefined;
    this.comparePlan = null;
    this.compareBasePlan = null;
    this.compareSourceTracks = null;
    this.alignmentMarksCache=undefined;
    this.orderFlowBundle=undefined;
    this.orderFlowTop=undefined;
    const d = this.loaded!;
    this.resolvedCompareView = this.resolveCompareView(d);
    const g = this.data[this.mode];
    const current = this.mode === 'current';
    const overview=this.panel==='overview';
    const hideStoryStrip = (this.comparing && this.panel === 'map' && this.resolvedCompareView === 'order-flow') || this.isPackOrderFlow(d.pack);
    const showStoryStrip = !overview && !!d.pack?.order && (!current || this.comparing) && this.events && !hideStoryStrip;
    const showPulsesTab = !d.preview && !!d.current && !!this.livingWorld;
    const lwView = showPulsesTab
      ? (() => { try { return this.livingWorld!.read(this.panel === 'pulses' ? d.spoilers : false); } catch { return null; } })()
      : null;
    const tabDotHidden = !(lwView && lwView.unreadCount > 0 && !lwView.nsfwMode && lwView.mode !== 'off');
    const tabs: [WorldlinePanel, string][] = [
      ['overview', 'wlOverview'],
      ['list', 'wlList'],
      ['map', 'wlMap'],
      ...(showPulsesTab ? [['pulses', 'wlPulses'] as [WorldlinePanel, string]] : []),
      ...(!d.preview ? [['relations', 'wlPeople'] as [WorldlinePanel, string], ['nature', 'wlNature'] as [WorldlinePanel, string], ['members', 'wlOrgs'] as [WorldlinePanel, string]] : []),
    ];
    const qLabel = t(
      this.panel === 'map' ? 'netSearch'
        : this.panel === 'pulses' ? 'pulseSearch'
          : this.events ? 'graphSearch'
            : this.panel === 'relations' ? 'relSearch'
              : 'wlSearch',
    );
    const tool = (act: string, label: string, extra = '') => `<button type="button" data-act="${act}" ${extra}>${label}</button>`;
    const time = g && g.nowTick !== null ? formatTick(g.nowTick, g.origin).split(' ').slice(0, 2).join(' ') : '';
    const choices = ['wlAll','wlStory','wlDiverged','wlPending','wlFollowing'];
    const tools = !this.comparing && this.acts() && d.current && this.events
      ? `<details class="cg-popup cg-tools"><summary>${t('wlTools')}</summary><div class="cg-options">
        ${d.current.frames?.now ? this.frameSelect(d.current) : ''}
        ${tool('digest', t('digest'), 'class="cg-digest"')}<small>${esc(t('digestTip'))}</small>
        ${d.digested ? tool('undigest', t('undigest')) : ''}</div></details>` : '';
    const previous = this.keepView
      ? (this.panel === 'pulses' ? this.el.querySelector('.cg-pulses-wrap')?.scrollTop
        : this.factionsActive ? this.el.querySelector('.cg-factions-wrap')?.scrollTop
          : this.el.querySelector('.cg-stream')?.scrollTop)
      : undefined;
    this.el.innerHTML = `
      <div class="cg-head">
        <div class="cg-brand"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6v12m0-5c0-5 12 0 12-7"/><circle cx="6" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="4" r="2"/></svg>
        <b>${t('wlTitle')}</b>${time ? `<time>${esc(time)}</time>` : ''}</div>
        ${tools}${tool('close', '✕', `aria-label="${esc(t('ciClose'))}"`)}
      </div>
      <div class="cg-source">
      ${d.preview ? `<span class="cg-preview">${t('libViewing')} · ${esc(d.preview)}</span>${tool('preview-exit',t('libViewExit'))}` :
        `<div class="cg-tabs">
          <button data-mode="current" aria-pressed="${current&&!this.comparing}" ${d.current ? '' : 'disabled'}>${t('wlCurrent')}</button>
          <button data-mode="pack" aria-pressed="${!current}" ${d.pack ? '' : 'disabled'}>${t('wlPack')}</button>
          ${d.current&&d.pack?tool('compare','两线对照（含剧透）','title="上方原作，下方本局。可切换剧情总览、按日列表和日期图，含剧透" aria-pressed="'+this.comparing+'"'):''}
        </div>
        ${!this.comparing && d.current && (this.panel==='relations' ? !current : current || !this.events) ? `<label class="cg-lanechk" title="${esc(t('spoilers'))}"><input type="checkbox" class="cg-spoil" ${d.spoilers ? 'checked' : ''}>${t('ciSpoilers')}</label>` : ''}`}
      </div>
      <nav class="cg-pages">${tabs.map(([id, key]) => {
        const label = this.comparing && id === 'list' ? '按日列表' : t(key);
        const dot = id === 'pulses' ? `<span class="cg-tab-dot"${tabDotHidden ? ' hidden' : ''} aria-hidden="true"></span>` : '';
        return tool(id, `${label}${dot}`, `class="cg-${id}-btn" aria-pressed="${this.panel === id}"`);
      }).join('')}</nav>
      <div class="cg-bar">
        ${this.panel==='relations' && current ? `<select class="cn-scope" aria-label="${t('relScope')}">
          <option value="story" ${!this.sharedOnly?'selected':''}>${t('relStory')}</option>
          <option value="shared" ${this.sharedOnly?'selected':''}>${t('relShared')}</option></select>` : ''}
        ${this.panel==='relations' && current && !this.sharedOnly ? `<label class="cn-canon-overlay" title="${esc(t('netCanonBaseTip'))}"><input type="checkbox" class="cn-canon-base" ${this.includeCanonBase ? 'checked' : ''}><span>${t('netCanonBase')}</span></label>` : ''}
        <input type="search" class="text_pole cg-q" placeholder="${qLabel}" aria-label="${qLabel}" value="${esc(this.filter.q)}">
        ${overview?'<button type="button" data-act="overview-now">定位当前</button>':''}
        ${!overview&&this.comparing && g && g.nowTick!==null ? tool('now',t('wlNow')) : ''}
        ${!overview&&!this.comparing && this.events && g ? `<details class="cg-popup cg-filters"><summary>${t('wlFilter')}${this.activeFilters ? ' · ' + this.activeFilters : ''}</summary>
          <div class="cg-options">
          ${current ? `<div class="cg-picks">${views.map((v,i) => `<button data-scope="${v}" aria-pressed="${v === this.filter.view}">${t(choices[i])}</button>`).join('')}</div>` : ''}
          <select class="text_pole cg-arc" aria-label="${t('graphAllArcs')}"><option value="">${t('graphAllArcs')}</option>${g.arcs.map((a) => `<option value="${esc(a.id)}" ${a.id === this.filter.arc ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select>
          ${(() => {
            const available = LANES.filter((l) => (current || l !== 'RUNTIME') && (!g.nodes.length || g.nodes.some((n) => n.lane === l)));
            return available.length > 1 || !current
              ? `<div class="cg-lanes">${available.map((l) => `<label class="cg-lanechk"><input type="checkbox" data-lane="${l}" ${this.filter.lanes.has(l) ? 'checked' : ''}>${laneLabel(l)}</label>`).join('')}</div>`
              : '';
          })()}
          ${tool('reset', t('wlReset'))}</div></details>
          ${g.nowTick !== null ? tool('now',t('wlNow')) : ''}` : ''}
      </div>
      ${this.networkBar()}
      <div class="cg-body">${showStoryStrip?
          '<div class="cg-story-stack"><section class="cg-story-strip" aria-label="原作剧情顺位"></section><div class="cg-canvas"></div></div>':
          '<div class="cg-canvas"></div>'}<div class="cg-detail" hidden></div></div>`;
    this.draw(previous, lwView);
  }

  private draw(previous?: number, preloadedLw?: EngineLivingWorldView | null) {
    this.overview?.dispose();this.overview=undefined;
    installWorldlineSplits(this.el);
    const d = this.loaded!;
    const g = this.data[this.mode];
    this.resize?.disconnect();
    this.storyObserver?.disconnect();
    this.storyObserver = undefined;
    this.mapControl = undefined;
    this.story=undefined;
    this.orderFlowTop=undefined;
    this.GL = null;
    this.network = undefined;
    this.activeCommunityOverlay = undefined;
    this.list = null;
    this.filtered = this.panel!=='overview'&&this.events && g ? filteredGraph(g, this.filter, this.panel === 'map') : null;
    const view = this.filtered;
    const canvas = this.el.querySelector<HTMLElement>('.cg-canvas')!;
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    const strip=this.el.querySelector<HTMLElement>('.cg-story-strip');
    const order=d.pack?.order;
    if(strip&&order&&!(this.comparing&&this.panel==='map')){
      const render=(pos?:number)=>{
        strip.innerHTML=orderStrip(order,this.filter.q,pos,this.comparing&&this.panel==='map');
        this.syncStoryStrip(strip);
        const row=strip.querySelector<HTMLElement>('.cg-story-steps')!;
        const active=row.querySelector<HTMLElement>('[aria-current=step]');
        if(active)row.scrollLeft=active.offsetLeft-row.offsetLeft;
        strip.scrollTop=0;
      };
      strip.onclick=e=>{
        const btn=(e.target as HTMLElement).closest<HTMLElement>('[data-order-pos]');
        if(btn)render(Number(btn.dataset.orderPos));
      };
      render(this.filter.q?0:undefined);
    }
    const oldTop = this.keepView
      ? (previous ?? (this.panel === 'pulses' ? this.el.querySelector('.cg-pulses-wrap')?.scrollTop : this.factionsActive ? this.el.querySelector('.cg-factions-wrap')?.scrollTop : undefined))
      : undefined;
    this.el.dataset.panel = this.panel;
    this.el.classList.toggle('cg-diagram', this.diagram);
    if (!this.diagram) this.el.classList.remove('cg-focus-mode');
    detail.hidden = true;
    detail.replaceChildren();
    if (!this.comparing && !view?.nodes.some(n => n.id === this.selected)) this.selected = null;
    if(this.panel==='overview'){
      const data=buildOverview(d.pack,d.current,this.comparing?'compare':this.mode);
      const clear=()=>{this.filter.q='';this.el.querySelector<HTMLInputElement>('.cg-q')!.value=''};
      if(this.comparing&&this.aligned){
        this.overview=mountAligned(canvas,data,alignmentEvidence(d.pack,d.current,data),this.filter.q,
          this.preview?undefined:this.alignmentEditor,()=>this.refresh(),clear);
        return;
      }
      this.overview=mountOverview(canvas,data,this.filter.q,
        !this.preview&&(this.comparing||this.mode==='pack')?this.overviewEditor:undefined,
        ()=>this.refresh(),clear,this.comparing);
      return;
    }
    if(this.comparing&&d.pack&&d.current){
      if(this.panel==='map'){
        const searching = !!this.filter.q.trim();
        if (this.resolvedCompareView === 'order-flow' && hasOrderFlow(d.pack)) {
          this.orderFlowBundle ??= orderFlowTracks(d.pack, d.current, (data) => this.readAlignmentMarks(data), this.includeGuesses);
          const filteredBundle = filterOrderFlow(this.orderFlowBundle, this.filter.q);
          const { both, tracks } = orderFlowLayout(filteredBundle, true);
          this.comparePlan = null;
          this.compareBasePlan = null;
          this.compareSourceTracks = null;
          this.filtered = both;
          if (this.selected && !both.nodes.some((n) => n.id === this.selected)) this.selected = null;
          this.orderFlowTop = tracks[0].g;
          this.dragged = false;
          const viewer = mountComparison(canvas, tracks, graphContent, {
            mode: 'order-flow',
            searching,
            selected: () => this.selected,
            highlight: (id) => this.highlight(id),
            drag: (flag) => (this.dragged = flag),
            select: (id) => this.select(id, true),
            orderMeta: {
              totalScenes: filteredBundle.totalScenes,
              nextRank: filteredBundle.nextRank,
              causalEdges: filteredBundle.causalEdges,
              verifiedPairs: filteredBundle.verifiedPairs,
              guessPairs: filteredBundle.guessPairs,
            },
          });
          this.resize = viewer.resize;
          this.mapControl = viewer.control;
          return;
        }
        this.projectionTracks ??= projectedTracks(d.pack, d.current, (data) => this.readAlignmentMarks(data), this.includeGuesses);
        const activeExpand = searching ? null : this.compareExpand;
        const { both, tracks, plan, sourceTracks } = comparisonLayout(
          d.pack,
          d.current,
          this.filter.q,
          this.projectionTracks,
          { balanceMode: this.compareBalance, expand: activeExpand },
        );
        this.comparePlan = plan;
        this.compareSourceTracks = sourceTracks;
        if (!activeExpand || searching || plan.axis.effectiveMode === 'union') {
          this.compareBasePlan = plan;
        } else if (
          !this.compareBasePlan ||
          this.compareBasePlan.axis.mode !== this.compareBalance ||
          this.compareBasePlan.axis.effectiveMode !== plan.axis.effectiveMode
        ) {
          this.compareBasePlan = buildBalancedComparison({
            pack: sourceTracks.pack,
            current: sourceTracks.current,
            mode: this.compareBalance,
            expand: null,
            searching: false,
          });
        }
        if (this.compareExpand && !searching && !plan.axis.expandBand) {
          this.compareExpand = null;
          this.selectedCluster = null;
        }
        this.filtered = both;
        if (this.selected && !both.nodes.some((n) => n.id === this.selected)) this.selected = null;
        this.dragged = false;
        if (strip && order) {
          this.story = mountStory(strip, d.pack, tracks[0].g, this.filter.q, (rank) => this.openStory(rank));
          this.syncStoryStrip(strip);
          if (typeof MutationObserver === 'function') {
            this.storyObserver = new MutationObserver(() => { if (!strip.querySelector('[data-story-toggle]')) this.syncStoryStrip(strip); });
            this.storyObserver.observe(strip, { childList: true });
          }
        }
        const mappedCount = sourceTracks.pack.nodes.filter((n) => n.projection).length;
        const fixedCount = sourceTracks.pack.nodes.filter((n) => !n.projection && Number.isFinite(n.tick)).length;
        const ordered = !!tracks[0].g.order || hasOrderFlow(d.pack);
        const totalScenes = d.pack.order?.scenes.length ?? d.pack.overview?.lanes.find((l) => l.side === 'pack' && l.id === 'order')?.nodes.length ?? 0;
        let sparseGuide: SparseGuideMeta | undefined;
        if (ordered && mappedCount === 0 && fixedCount <= 3 && !searching && totalScenes > 0) {
          const guessCount = this.includeGuesses ? 0 : countLocalGuesses(d.pack, d.current, (data) => this.readAlignmentMarks(data));
          sparseGuide = {
            totalScenes,
            fixedCount,
            guessCount,
            includeGuesses: this.includeGuesses,
            canOrderFlow: hasOrderFlow(d.pack),
          };
        }
        const focusId = this.pendingCompareFocusId;
        this.pendingCompareFocusId = null;
        const viewer = mountComparison(canvas, tracks, graphContent, {
          mode: 'calendar',
          searching,
          selected: () => this.selected,
          highlight: (id) => this.highlight(id),
          drag: (flag) => (this.dragged = flag),
          select: (id) => this.handleCompareNodeClick(id),
          expandBand: searching ? null : (plan.axis.expandBand ?? null),
          focusId,
          onCollapseExpand: () => this.collapseCompareExpand(),
          onBlankClick: () => {
            if (this.compareExpand) this.collapseCompareExpand();
          },
          sparseGuide,
          onAction: (op) => {
            if (op === 'order-flow') {
              this.compareView = 'order-flow';
              this.resetView();
              this.renderPanel();
            } else if (op === 'toggle-guess') {
              this.includeGuesses = !this.includeGuesses;
              if (this.compareView === 'auto') this.compareView = 'calendar';
              this.resetView();
              this.renderPanel();
            } else if (op === 'overview') {
              this.panel = this.lastEvents = 'overview';
              this.resetView();
              this.renderPanel();
            }
          },
        });
        this.resize = viewer.resize;
        this.mapControl = viewer.control;
        if (this.selectedCluster) this.renderClusterDetail(this.selectedCluster);
        else if (this.selected) this.select(this.selected, true);
        return;
      }
      canvas.innerHTML=compareLines(d.pack,d.current,this.filter.q,this.compareLimit);
      const scroller=canvas.querySelector<HTMLElement>('.cg-comparison')!;
      const today=scroller.querySelector<HTMLElement>('[data-today]');
      if(today&&!this.filter.q)scroller.scrollTop=today.offsetTop;
      return;
    }
    if (this.panel === 'relations' && this.factionsActive) {
      const overview = this.communityOverview(d.spoilers);
      canvas.innerHTML = this.renderFactionsView(overview, d.spoilers);
      if (oldTop !== undefined) {
        const wrap = canvas.querySelector<HTMLElement>('.cg-factions-wrap');
        if (wrap) wrap.scrollTop = oldTop;
      }
    } else if (this.panel === 'relations' && this.web) {
      const { data, q, rows } = this.filteredRelationRows(d.spoilers);
      if (rows.length) this.drawNetwork(canvas, null, rows);
      else if (!data) canvas.innerHTML = `<div class="cg-empty">${t('graphNoData')}</div>`;
      else if (q) canvas.innerHTML = `<div class="cg-empty">${t('ciNoMatch')}</div>`;
      else if (this.mode === 'pack') canvas.innerHTML = this.packRelationsEmptyHtml();
      else canvas.innerHTML = `<div class="cg-empty">${t(this.mode === 'current' && !this.sharedOnly ? 'relNoStory' : 'relationsNone')}</div>`;
    } else if (this.panel === 'relations') canvas.innerHTML = this.relationsHtml(d.spoilers);
    else if (this.panel === 'pulses') {
      canvas.innerHTML = this.pulsesHtml(d.spoilers, preloadedLw);
      if (oldTop !== undefined) {
        const wrap = canvas.querySelector<HTMLElement>('.cg-pulses-wrap');
        if (wrap) wrap.scrollTop = oldTop;
      }
    }
    else if (this.panel === 'nature') canvas.innerHTML = this.natureHtml(d.spoilers);
    else if (this.panel === 'members') canvas.innerHTML = this.membersHtml(d.spoilers);
    else if (this.isPackOrderFlow(d.pack) && d.pack) {
      const rawBundle = orderFlowTracks(d.pack, { nodes: [], edges: [], nowTick: null, arcs: [] }, undefined, false);
      const filteredBundle = filterOrderFlow(rawBundle, this.filter.q);
      const laid = orderFlowLayout(filteredBundle, false);
      this.filtered = laid.topLayout.g;
      this.orderFlowTop = laid.topLayout.g;
      if (!this.filtered.nodes.length) {
        canvas.innerHTML = `<div class="cg-empty">${t('wlEmpty')}${this.filter.q ? `<button data-act="reset">${t('wlReset')}</button>` : ''}</div>`;
      } else {
        canvas.innerHTML = this.firstSvg(this.filtered, laid.topLayout);
        this.bindCanvas();
        if (this.selected) this.select(this.selected);
      }
    }
    else if (!view || !view.nodes.length) {
      canvas.innerHTML = `<div class="cg-empty">${this.mode==='pack'&&g&&!g.nodes.length?g.order?'原作剧情见上方顺位，当前没有单独按日期排列的事件。':'原作事件为空。请在世界解析中心打开「原作时间线」，核对后加入本局。':t(view ? 'wlEmpty' : 'graphNoData')}
        ${view && (this.activeFilters || this.filter.q) ? `<button data-act="reset">${t('wlReset')}</button>` : ''}</div>`;
    } else if (this.web) {
      this.drawNetwork(canvas,view,[]);
    } else {
      if (this.panel === 'list') {
        this.list = orderedEvents(view);
        const { nodes, days, nowIndex } = this.list;
        const target = this.selected ? nodes.findIndex(n => n.id === this.selected) : this.filter.q || this.activeFilters ? 0 : Math.max(0, nowIndex);
        canvas.innerHTML = `<div class="cg-index"><span>${tf('wlEvents',{n:nodes.length})}</span>
          <select aria-label="${t('wlDate')}" class="cg-date"><option value="">${t('wlDate')}</option>${[...days].map(([day,i])=>`<option value="${i}">${esc(day)}</option>`).join('')}</select></div>
          <div class="cg-stream" tabindex="0"></div>`;
        this.fillStream(target, oldTop !== undefined);
        if (oldTop !== undefined) canvas.querySelector('.cg-stream')!.scrollTop = oldTop;
        if (!this.selected && !this.narrow()) this.selected = nodes[target].id;
      } else {
        canvas.innerHTML = this.firstSvg(view) + `<div class="cg-map-tools"><button data-act="out" aria-label="${t('wlOut')}">−</button><button data-act="in" aria-label="${t('wlIn')}">＋</button><button data-act="fit">${t('graphFit')}</button>
          <details class="cg-popup"><summary>${t('wlLegend')}</summary><div class="cg-options cg-legend">${this.legend()}<span class="cg-flegend">${this.frameLegend()}</span><span class="cg-hint">${this.mode === 'pack' ? t('graphPackNote') : t('graphCurrentNote')}</span></div></details></div>`;
        this.bindCanvas();
      }
      if (this.selected) this.select(this.selected);
    }
    this.keepView = false;
    this.labelTables(canvas);
  }

  private narrow() { return this.el.clientWidth <= 760; }

  private fillStream(target: number, keep = false) {
    const { nodes, nowIndex } = this.list!;
    const g = this.filtered!;
    const stream = this.el.querySelector<HTMLElement>('.cg-stream')!;
    if (!keep || !this.end) {
      this.start = Math.max(0, target - 50);
      this.end = Math.min(nodes.length, this.start + 110);
    }
    let html = this.start ? `<button data-act="earlier">${t('wlMoreBefore')}</button>` : '';
    let day = '';
    const marker = g.nowTick === null ? '' : `<div class="cg-marker">${esc(nowLabel(g))} · ${esc(formatTick(g.nowTick,g.origin).split(' ').slice(0,2).join(' '))}</div>`;
    if (nowIndex < 0 && !this.start) html += marker;
    for (let i = this.start; i < Math.min(this.end, nodes.length); i++) {
      const n = nodes[i];
      const date = dayLabel(n.tick, g.origin);
      if (day !== date) { day = date; html += `<div class="cg-day">${esc(day)}</div>`; }
      const status = n.inProgress ? t('wlInProgress') : n.status === 'unresolved' ? t('wlSettling') : n.status ? statusLabel(n.status) : laneLabel(n.lane);
      const title = n.masked ? t('wlHidden') : n.title;
      const excerpt = n.account || (n.status === 'diverged' || n.status === 'omitted' ? '' : n.summary);
      const epHtml = !n.masked && n.epistemicBadges?.length ? n.epistemicBadges.map((b) => `<span class="cg-ep-tag">${esc(b)}</span>`).join('') : '';
      html += `<button class="cg-event" data-index="${i}" data-state="${n.status || n.lane}" aria-pressed="${n.id === this.selected}">
        <span class="cg-meta"><time>${esc(eventTime(n,g.origin))}</time><span>${esc(status)}</span>${epHtml}</span>
        <strong>${esc(title)}</strong>${n.frame ? `<small>${esc(n.frame.name)} · ${esc(n.frame.local)}</small>` : ''}
        ${!n.masked && excerpt && excerpt !== title ? `<span class="cg-excerpt">${esc(clip(excerpt,130))}</span>` : ''}</button>`;
      if (i === nowIndex) html += marker;
    }
    stream.innerHTML = html + (this.end < nodes.length ? `<button data-act="later">${t('wlMoreAfter')}</button>` : '');
    if (!keep) this.locate(target);
  }

  private locate(index: number) {
    const stream = this.el.querySelector<HTMLElement>('.cg-stream')!;
    const item = stream.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!item) return;
    // Keep the date and the complete selected event in view on short screens.
    let first = item;
    const room = stream.clientHeight - item.offsetHeight - 86;
    while (!this.filter.q && !this.activeFilters) {
      const previous = first.previousElementSibling as HTMLElement | null;
      if (!previous?.classList.contains('cg-event') || item.offsetTop - previous.offsetTop > room) break;
      first = previous;
    }
    stream.scrollTop = first.offsetTop - 33;
  }

  private labelTables(canvas: HTMLElement) {
    for (const table of canvas.querySelectorAll<HTMLTableElement>('.cg-members')) {
      const [head,...rows] = [...table.rows];
      for (const row of rows) for (const cell of row.cells) {
        cell.dataset.label = head.cells[cell.cellIndex].textContent || '';
        if (cell.childNodes.length > 1) {
          const body = document.createElement('div');
          body.append(...cell.childNodes);
          cell.append(body);
        }
      }
    }
  }

  /** Re-render only when the underlying data changed; keeps viewport and selection. */
  refreshIfChanged(sig: string) {
    if (sig === this.sig) return;
    this.sig = sig;
    if (!this.isOpen()) return;
    this.keepView = true;
    this.refresh();
  }

  /** 组织成员: organizations now in this game, and the pack's membership changes (upcoming ones only with spoilers). */
  private membersHtml(spoilers: boolean): string {
    let m = this.getMembers(this.mode === 'pack' ? true : spoilers);
    if (!m) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    const packOnly = this.mode === 'pack';
    if (packOnly) m = { ...m, now: m.now.filter(o => o.brief?.source === 'pack') };
    const q = this.filter.q.trim().toLowerCase();
    if (q) m = { ...m, now: m.now.filter(o => [o.name,o.leader,...o.members,o.brief?.description,o.brief?.reference,o.brief?.last].some(x => x?.toLowerCase().includes(q))),
      changes: m.changes.filter(c => [c.org,c.event,...c.names].some(x=> x.toLowerCase().includes(q))) };
    const zh = getLang() === 'zh';
    const jumpBtn = (label: string) => `<button type="button" class="cg-filter-jump" data-filter-name="${esc(label)}">${zh ? '看相关事件 ›' : 'Events ›'}</button>`;
    const roster = m.now.filter(o => o.leader || o.members.length || o.status);
    const known = m.now.filter(o => !o.leader && !o.members.length && !o.status);
    const briefs = known.length ? `<div class="cg-hint">${zh ? '已收录下列组织，暂未记载成员名单。点「看相关事件」可按组织筛选时间轴。' : 'Known organizations without a recorded roster.'}</div>` +
      known.map(o => {
        const title = esc(o.name) + profileLabel(o.brief), body = profileBody(o.brief);
        return body ? `<details class="cg-nperson"${known.length <= 3 ? ' open' : ''}><summary>${title}</summary>${body}<div class="cg-nactions">${jumpBtn(o.name)}</div></details>`
          : `<div class="cg-nperson cg-nperson-row"><span>${title}</span>${jumpBtn(o.name)}</div>`;
      }).join('') : '';
    const now = roster.length
      ? `<table class="canon-table cg-members"><tr><th>${t('membersOrg')}</th><th>${t('membersLeader')}</th><th>${t('membersList')}</th><th>${t('membersStatus')}</th></tr>${roster.map((o) => `<tr><td>${esc(o.name)}${profileLabel(o.brief)}${profileBody(o.brief)}<div class="cg-nactions">${jumpBtn(o.name)}</div></td><td>${esc(o.leader || '—')}</td><td>${esc(o.members.join('、') || '—')}</td><td>${esc(o.status || '')}${o.statusSince ? ` <span class="cg-since">(${t('membersSince')} ${esc(o.statusSince)})</span>` : ''}</td></tr>`).join('')}</table>`
      : m.now.length ? '' : `<div class="cg-empty">${q ? t('ciNoMatch') : packOnly ? '当前历史包暂未收录原作组织。可在「世界书解析」保存资料后同步到本局。' : zh ? '暂无可见的组织记录。' : 'No visible organizations yet.'}</div>`;
    const ch = m.changes.length
      ? `<table class="canon-table cg-members"><tr><th>${t('membersWhen')}</th><th>${t('membersEvent')}</th><th>${t('membersOrg')}</th><th>${t('membersChange')}</th><th></th></tr>${m.changes.map((c) => `<tr class="cg-mstate-${c.state}"><td>${esc(c.when)}</td><td>${esc(c.event)}</td><td>${esc(c.org)}</td><td>${esc(memberChange(c))}</td><td><span class="cg-key cg-s-${c.state}">${statusLabel(c.state as GStatus)}</span></td></tr>`).join('')}</table>`
      : '';
    return `<div class="cg-memberswrap"><h4>${packOnly ? '原作组织资料' : t('membersNowTitle')}</h4>${now}${briefs}<h4>${t('membersChangesTitle')}</h4>${ch || `<div class="cg-empty">${t('membersNoChanges')}</div>`}${m.hidden ? `<div class="cg-hint">${t('membersHidden').replace('{n}', String(m.hidden))}</div>` : ''}</div>`;
  }

  /** 常态: each person's versions, the one in force in this game marked; the search box filters by name. */
  private natureHtml(spoilers: boolean): string {
    const packOnly = this.mode === 'pack';
    const v = this.getNature(packOnly ? true : spoilers);
    if (!v) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    const scoped = packOnly ? v.people.filter(p => p.brief?.source === 'pack') : v.people;
    if (!scoped.length) return `<div class="cg-empty">${packOnly ? '当前历史包暂未收录原作人物。可在「世界书解析」保存资料后同步到本局。' : getLang() === 'zh' ? '暂无可见的角色记录。' : 'No visible characters yet.'}</div>`;
    const q = this.filter.q.trim().toLowerCase();
    const people = scoped.filter((p) => !q || [p.name,p.brief?.description,p.brief?.reference,p.brief?.last].some(x => x?.toLowerCase().includes(q)));
    if (!people.length) return `<div class="cg-empty">${t('ciNoMatch')}</div>`;
    const zh = getLang() === 'zh';
    const jumpBtn = (label: string) => `<button type="button" class="cg-filter-jump" data-filter-name="${esc(label)}">${zh ? '看相关事件 ›' : 'Events ›'}</button>`;
    const field = (k: string, x: string) => (x.trim() ? `<div class="cg-nfield"><b>${t(k.startsWith('mind_') ? k : 'nature_' + k)}</b>${esc(x)}</div>` : '');
    const ver = (x: NatureView['people'][number]['versions'][number], player = false) => {
      const head = player ? t('naturePersona') : x.from ? t('natureFrom').replace('{e}', x.from) + (x.until ? t('natureUntil').replace('{e}', x.until) : '') : t('natureStart');
      return `<div class="cg-nver cg-nver-${x.state}"><div class="cg-nhead">${esc(head)} <span class="cg-key cg-nstate-${x.state}">${t('natureState_' + x.state)}</span>${x.why ? `<span class="cg-nwhy">${esc(x.why)}</span>` : ''}</div>${field('habits', x.habits)}${field('uses', x.uses)}${field('others', x.others)}${field('limits', x.limits)}${x.perceives?.kinds.length ? field('perceives', x.perceives.kinds.map((k) => t('perceive_' + k)).join('、') + (x.perceives.how ? `（${x.perceives.how}）` : '')) : ''}</div>`;
    };
    const mind = (m: NonNullable<NatureView['people'][number]['mind']>) => `<div class="cg-nver cg-nmind"><div class="cg-nhead">${t('mindTitle')} <span class="cg-key">${t('mindDelib_' + m.deliberation)} · ${t('mindSharp_' + m.sharpness)}</span></div>${(['approach', 'thinks_hard_about', 'pushed', 'notices', 'blind', 'speaks'] as const).map((k) => field('mind_' + k, m[k] || '')).join('')}</div>`;
    const aliasJump = this.onOpenAtlas
      ? `<button type="button" class="cg-alias-jump" data-act="open-atlas-aliases" title="${esc(t('mergeAliasesTip'))}">${esc(t('mergeAliasesJump'))}</button>`
      : '';
    return `<div class="cg-memberswrap cg-naturewrap"><div class="cg-nature-head"><div class="cg-hint">${t('natureNote').replace('{n}', String(people.length))}${zh ? ' · 点「看相关事件」可直接跳转到该人物的时间轴记录。' : ''}</div>${aliasJump}</div>${people.map((p) => {
      const body = profileBody(p.brief);
      if (!p.versions.length && !p.mind && !body) return `<div class="cg-nperson cg-nperson-row"><span>${esc(p.name)}${profileLabel(p.brief)}</span>${jumpBtn(p.name)}</div>`;
      return `<details class="cg-nperson"${people.length <= 3 ? ' open' : ''}><summary>${esc(p.name)}${p.player ? ` <span class="cg-hint">${t('naturePlayer')}</span>` : ''}${p.versions.length > 1 ? ` <span class="cg-hint">${t('natureVersions').replace('{n}', String(p.versions.length))}</span>` : ''}${profileLabel(p.brief)}</summary>${body}<div class="cg-nactions">${jumpBtn(p.name)}</div>${p.versions.map((x) => ver(x, !!p.player)).join('')}${p.mind ? mind(p.mind) : ''}</details>`;
    }).join('')}${v.hidden ? `<div class="cg-hint">${t('natureHidden').replace('{n}', String(v.hidden))}</div>` : ''}</div>`;
  }

  private packHasEntitiesOrEvents(): boolean {
    const p = this.data.pack;
    if (p && (p.nodes.length > 0 || (p.order?.scenes.length ?? 0) > 0 || p.overview?.lanes.some((l) => l.side === 'pack' && l.nodes.length > 0))) {
      return true;
    }
    const nat = this.getNature(true);
    if (nat?.people.some((person) => person.brief?.source === 'pack' || person.versions.length > 0)) return true;
    const mem = this.getMembers(true);
    if (mem?.now.some((org) => org.brief?.source === 'pack')) return true;
    return false;
  }

  private packRelationsEmptyHtml(): string {
    const hasContent = this.packHasEntitiesOrEvents();
    const msg = hasContent ? t('relEmptyOldAtlas') : t('relEmptyUnsynced');
    const btns: string[] = [];
    if (!hasContent) btns.push(`<button type="button" data-act="open-checkup">${esc(t('relOpenCheckup'))}</button>`);
    btns.push(`<button type="button" data-act="open-atlas">${esc(t('relOpenAtlas'))}</button>`);
    return `<div class="cg-empty"><div class="cg-empty-guide"><p>${esc(msg)}</p><div class="cg-empty-actions">${btns.join('')}</div></div></div>`;
  }

  private relationHistoryFold(r: RelationsView['rows'][number]): string {
    const history = r.history;
    if (!history || history.length <= 1) return '';
    const inner = relationTimelineHtml(history);
    if (!inner) return '';
    return `<details class="cn-timeline-fold"><summary>${esc(t('relTimelineCount').replace('{n}', String(history.length)))}</summary>${inner}</details>`;
  }

  /** 角色关系: a table, one row a relation — in force in this game now, or (spoilers) a pack stage still to come; the
   *  search box filters by name. */
  private relationsHtml(spoilers: boolean): string {
    const v = this.relationRows(spoilers);
    if (!v) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    if (!v.rows.length) {
      return this.mode === 'pack'
        ? this.packRelationsEmptyHtml()
        : `<div class="cg-empty">${t(this.relationScope==='story'?'relNoStory':'relationsNone')}</div>`;
    }
    const q = this.filter.q.trim().toLowerCase();
    const rows = v.rows.filter((r) => !q || r.a.toLowerCase().includes(q) || r.b.toLowerCase().includes(q));
    if (!rows.length) return `<div class="cg-empty">${t('ciNoMatch')}</div>`;
    const side = (x?: RelSide) => (x ? `${x.address?.length ? `<span class="cg-hint">${esc(t('relAddress'))}${esc(addressText(x.address))}</span><br>` : ''}${esc(x.sees)}` : '');
    const when = (r: RelationsView['rows'][number]) => {
      const overlayTag = r.overlay ? `<span class="cn-overlay-badge">${esc(t('netPackBase'))}</span>` : '';
      if (r.source==='shared' || r.source==='panel') return `${overlayTag}<span class="cg-key">${t('relSource_'+r.source)}</span>`;
      if (r.state === 'later') return `${overlayTag}<span class="cg-key cg-nstate-later">${t('natureState_later')}</span><br>${esc(r.when ? t('natureFrom').replace('{e}', r.when) : t('natureStart'))}`;
      return `${overlayTag}<span class="cg-key cg-nstate-now">${t(r.ended ? 'relationsEnded' : 'natureState_now')}</span><br>${esc(r.when ? t('relSince').replace('{t}', r.when) : t('relStart'))}${r.source && r.source !== 'pack' ? `<br>${t('relSource_' + r.source)}` : ''}`;
    };
    const size = 20, pages = Math.ceil(rows.length/size);
    this.relationPage = Math.max(0, Math.min(this.relationPage,pages-1));
    const page = this.relationPage;
    const nav = `<div class="cg-pager"><span>${tf(this.relationScope==='shared'?'relPairCount':'relationsNote',{n:rows.length})}</span>${pages > 1 ?
      `<button data-act="prev-page" ${page ? '' : 'disabled'}>${t('wlPrevious')}</button>
      <span>${page+1} / ${pages}</span><button data-act="next-page" ${page+1 < pages ? '' : 'disabled'}>${t('wlNext')}</button>` : ''}</div>`;
    const body = rows.slice(page*size, (page+1)*size).map((r) => {
      if (r.identityLink) {
        const idl = r.identityLink;
        const modeKey = idl.mode === 'same_body' ? 'SameBody' : 'LinkedMind';
        const modeText = t('net' + modeKey);
        return `<tr class="cg-mstate-${r.state} cg-row-identity cg-row-${modeKey}"><td>${esc(r.a)}${r.player ? ` <span class="cg-hint">${t('naturePlayer')}</span>` : ''}</td><td>${esc(r.b)}</td><td>${identityLinkPillsHtml(idl)}</td><td>${esc(modeText)}${idl.note ? `<div class="cn-id-note">${esc(idl.note)}</div>` : ''}</td><td></td><td></td><td><span class="cn-id-knowers">${esc(identityLinkKnowersText(idl))}</span></td></tr>`;
      }
      return `<tr class="cg-mstate-${r.state}${r.overlay ? ' cg-row-overlay' : ''}"><td>${esc(r.a)}${r.player ? ` <span class="cg-hint">${t('naturePlayer')}</span>` : ''}</td><td>${esc(r.b)}</td><td>${when(r)}</td><td>${esc(r.bond)}${relationEvidence(r)}${this.relationHistoryFold(r)}</td><td>${side(r.ab)}</td><td>${side(r.ba)}</td><td>${esc(r.together || '')}</td></tr>`;
    }).join('');
    return `${nav}<div class="cg-memberswrap"><table class="canon-table cg-members cg-relations"><tr><th>${t('relationsA')}</th><th>${t('relationsB')}</th><th>${t('relationsWhen')}</th><th>${t('relationsBond')}</th><th>${t('relationsAB')}</th><th>${t('relationsBA')}</th><th>${t('relationsTogether')}</th></tr>${body}</table>${v.hidden ? `<div class="cg-hint">${t('relationsHidden').replace('{n}', String(v.hidden))}</div>` : ''}</div>`;
  }

  /** 势力格局: card-based faction/community sub-view inside the Relations tab (0-cost, anti-spoiler). */
  private renderFactionsView(overview: FactionOverview | null, spoilers: boolean): string {
    const q = this.filter.q.trim().toLowerCase();
    const renderUnclustered = (ov: FactionOverview): string => {
      if (!ov.unclustered || ov.unclustered.count <= 0) return '';
      const people = q
        ? ov.unclustered.preview.filter((u) =>
            u.name.toLowerCase().includes(q) || (!!u.orgHint && u.orgHint.toLowerCase().includes(q)),
          )
        : ov.unclustered.preview;
      if (q && !people.length) return '';
      const count = q ? people.length : ov.unclustered.count;
      const chips = people.map((u) =>
        `<button type="button" class="cg-fac-hub${u.isPlayer ? ' is-player' : ''}" data-act="faction-open-person" data-entity-id="${esc(u.entityId)}" data-entity-name="${esc(u.name)}">${esc(u.name)}${u.orgHint ? ` <small>${esc(u.orgHint)}</small>` : ''}</button>`,
      ).join('');
      return `<details class="cg-fac-unclustered"${q ? ' open' : ''}><summary>${esc(t('graph.factionsUnclustered').replace('{n}', String(count)))}</summary><div class="cg-fac-hubs">${chips}</div></details>`;
    };

    if (!overview || overview.communities.length === 0) {
      const relData = this.relationRows(spoilers);
      if (!overview && !relData) return `<div class="cg-empty">${t('graphNoData')}</div>`;
      if (this.mode === 'pack' && (relData?.rows.length ?? 0) === 0) {
        return this.packRelationsEmptyHtml();
      }
      const enableBaseBtn = this.mode === 'current' && !this.sharedOnly && !this.includeCanonBase
        ? `<button type="button" data-act="faction-enable-canon-base">${esc(t('graph.factionsEmptyEnableBase'))}</button>`
        : '';
      const unclusteredHtml = overview ? renderUnclustered(overview) : '';
      return `<div class="cg-factions-wrap"><div class="cg-fac-empty"><h4>${esc(t('graph.factionsEmptyTitle'))}</h4><p>${esc(t('graph.factionsEmptyBody'))}</p>${enableBaseBtn}</div>${unclusteredHtml}</div>`;
    }

    const tendencyKeys: Record<BondTendency, string> = {
      intimate: 'graph.factionsTendencyIntimate',
      ally: 'graph.factionsTendencyAlly',
      colleague: 'graph.factionsTendencyColleague',
      mixed: 'graph.factionsTendencyMixed',
      shared: 'graph.factionsTendencyShared',
      loose: 'graph.factionsTendencyLoose',
    };

    const matchCommunityQuery = (c: CommunityBrief): boolean => {
      if (!q) return true;
      const visibleFields: string[] = [
        c.name,
        ...c.primaryOrgs.slice(0, 3).map((o) => o.name),
        ...c.coreHubs.flatMap((h) => (h.orgHint ? [h.name, h.orgHint] : [h.name])),
        ...c.bridges.flatMap((b) => [b.personAName, b.personBName, b.label, b.communityAName, b.communityBName]),
        ...c.recentAnchors.map((a) => a.text),
      ];
      return visibleFields.some((s) => !!s && s.toLowerCase().includes(q));
    };

    const filtered = overview.communities.filter((c) => {
      if (this.factionsFilter === 'conflict' && !c.bridges.some((b) => b.kind === 'conflict')) return false;
      if (this.factionsFilter === 'bridges' && c.totalBridgeCount <= 0) return false;
      return matchCommunityQuery(c);
    });

    const statsText = t('graph.factionsSummary')
      .replace('{c}', String(overview.stats.communityCount))
      .replace('{b}', String(overview.totalBridgeCount))
      .replace('{u}', String(overview.unclustered.count));

    const filterOpts: Array<['all' | 'conflict' | 'bridges', string]> = [
      ['all', 'graph.factionsFilterAll'],
      ['conflict', 'graph.factionsFilterConflict'],
      ['bridges', 'graph.factionsFilterBridges'],
    ];
    const filtersHtml = `<div class="cg-fac-filters" role="group">${filterOpts.map(([val, key]) => {
      const on = this.factionsFilter === val;
      return `<button type="button" class="cg-fac-filter${on ? ' is-on' : ''}" data-act="faction-filter" data-filter="${val}" aria-pressed="${on}">${esc(t(key))}</button>`;
    }).join('')}</div>`;
    const summaryHtml = `<div class="cg-fac-summary"><div class="cg-fac-stats">${esc(statsText)}</div>${filtersHtml}</div>`;

    const renderBridge = (c: CommunityBrief, b: CommunityBridge): string => {
      const isSideA = b.communityA === c.id;
      const p1Id = isSideA ? b.personA : b.personB;
      const p1Name = isSideA ? b.personAName : b.personBName;
      const p2Id = isSideA ? b.personB : b.personA;
      const p2Name = isSideA ? b.personBName : b.personAName;
      const otherCommId = isSideA ? b.communityB : b.communityA;
      const otherCommName = (isSideA ? b.communityBName : b.communityAName) || otherCommId;
      const kindCls = b.kind === 'conflict' ? 'is-conflict' : 'is-ally';
      const kindLabel = t(b.kind === 'conflict' ? 'graph.factionsBridgeConflict' : 'graph.factionsBridgeAlly');
      return `<div class="cg-fac-bridge ${kindCls}">`
        + `<span class="cg-fac-bridge-kind">${esc(kindLabel)}</span>`
        + `<button type="button" data-act="faction-open-person" data-entity-id="${esc(p1Id)}" data-entity-name="${esc(p1Name)}">${esc(p1Name)}</button>`
        + `<span aria-hidden="true">↔</span>`
        + `<button type="button" data-act="faction-open-person" data-entity-id="${esc(p2Id)}" data-entity-name="${esc(p2Name)}">${esc(p2Name)}</button>`
        + (b.label ? `<span class="cg-fac-bridge-label">${esc(b.label)}</span>` : '')
        + `<button type="button" data-act="faction-focus-community" data-community-id="${esc(otherCommId)}">${esc(otherCommName)}</button>`
        + `</div>`;
    };

    const renderCard = (c: CommunityBrief): string => {
      const slot = Number.isFinite(c.colorIndex) ? ((Math.trunc(c.colorIndex) % 8) + 8) % 8 : 0;
      const headHtml = `<div class="cg-fac-head">`
        + `<i class="cg-fac-dot" aria-hidden="true"></i>`
        + `<h4 class="cg-fac-title">${esc(c.name)}</h4>`
        + (c.hasPlayer ? `<span class="cg-fac-you">${esc(t('graph.factionsYouHere'))}</span>` : '')
        + `<span class="cg-fac-badge">${esc(t('graph.factionsMembers').replace('{n}', String(c.memberCount)))}</span>`
        + `</div>`;

      const orgPills = c.primaryOrgs.slice(0, 3).map((o) => `<span class="cg-fac-org">${esc(o.name)}</span>`).join('');
      const tendencyLabel = t(tendencyKeys[c.internalBondTendency] || 'graph.factionsTendencyLoose');
      const metaHtml = `<div class="cg-fac-meta">${orgPills}<span class="cg-fac-tendency">${esc(tendencyLabel)}</span></div>`;

      const hubsHtml = c.coreHubs.length
        ? `<div class="cg-fac-sec"><div class="cg-fac-sec-label">${esc(t('graph.factionsHubs'))}</div><div class="cg-fac-hubs">${c.coreHubs.map((h) =>
            `<button type="button" class="cg-fac-hub${h.isPlayer ? ' is-player' : ''}" data-act="faction-open-person" data-entity-id="${esc(h.entityId)}" data-entity-name="${esc(h.name)}">${esc(h.name)}${h.orgHint ? ` <small>${esc(h.orgHint)}</small>` : ''}</button>`,
          ).join('')}</div></div>`
        : '';

      let bridgesHtml = '';
      if (c.bridges.length > 0) {
        const visibleBridges = c.bridges.slice(0, 4);
        const overflowBridges = c.bridges.slice(4);
        const moreHtml = overflowBridges.length
          ? `<details class="cg-fac-bridge-more"><summary>${esc(t('graph.factionsMoreBridges').replace('{n}', String(overflowBridges.length)))}</summary><div class="cg-fac-bridges">${overflowBridges.map((b) => renderBridge(c, b)).join('')}</div></details>`
          : '';
        bridgesHtml = `<div class="cg-fac-sec"><div class="cg-fac-sec-label">${esc(t('graph.factionsBridges'))}</div><div class="cg-fac-bridges">${visibleBridges.map((b) => renderBridge(c, b)).join('')}</div>${moreHtml}</div>`;
      }

      const anchorsHtml = c.recentAnchors.length > 0
        ? `<div class="cg-fac-sec"><div class="cg-fac-sec-label">${esc(t('graph.factionsAnchors'))}</div><div class="cg-fac-anchors">${c.recentAnchors.map((a) =>
            `<div class="cg-fac-anchor"><div class="cg-fac-anchor-meta"><time>${esc(a.timeLabel)}</time>${a.tag ? `<span class="cg-fac-anchor-tag">${esc(a.tag)}</span>` : ''}</div><p class="cg-fac-anchor-text">${esc(a.text)}</p></div>`,
          ).join('')}</div></div>`
        : '';

      const footHtml = `<div class="cg-fac-foot"><button type="button" class="cg-fac-focus" data-act="faction-focus-community" data-community-id="${esc(c.id)}">${esc(t('graph.factionsFocusNet'))}</button></div>`;

      return `<article class="cg-fac-card" data-community-id="${esc(c.id)}" data-slot="${slot}">${headHtml}${metaHtml}${hubsHtml}${bridgesHtml}${anchorsHtml}${footHtml}</article>`;
    };

    const bodyHtml = filtered.length
      ? `<div class="cg-fac-grid">${filtered.map(renderCard).join('')}</div>`
      : `<div class="cg-fac-empty"><p>${esc(t('graph.factionsNoMatch'))}</p></div>`;

    return `<div class="cg-factions-wrap">${summaryHtml}${bodyHtml}${renderUnclustered(overview)}</div>`;
  }

  /** Open person detail inspector directly from visible relation rows (works even when network SVG is unmounted). */
  private openPersonDetail(entityId: string, name: string) {
    const detail = this.el.querySelector<HTMLElement>('.cg-detail');
    if (!detail || !this.loaded) return;
    const relData = this.relationRows(this.loaded.spoilers);
    const allRows = relData?.rows || [];
    let matched = allRows.filter((r) => {
      if (entityId && r.ids) return r.ids[0] === entityId || r.ids[1] === entityId;
      return !!name && (r.a === name || r.b === name);
    });
    if (!matched.length && name) {
      matched = allRows.filter((r) => r.a === name || r.b === name);
    }
    const displayName = name
      || (matched[0] ? (matched[0].ids?.[0] === entityId ? matched[0].a : matched[0].b) : entityId);
    const itemsHtml = matched.map((r) => {
      const isA = entityId && r.ids ? r.ids[0] === entityId : r.a === displayName;
      const otherName = isA ? r.b : r.a;
      const otherId = r.ids ? (isA ? r.ids[1] : r.ids[0]) : '';
      if (r.identityLink) {
        const meta = r.identityLink;
        const modeKey = meta.mode === 'same_body' ? 'SameBody' : 'LinkedMind';
        const modeText = t('net' + modeKey);
        const body = `<div class="cn-bond cn-bond-id">${identityLinkPillsHtml(meta)}${meta.note ? `<div class="cn-id-note">${esc(meta.note)}</div>` : ''}<div class="cn-id-knowers">${esc(identityLinkKnowersText(meta))}</div></div>`;
        return `<button type="button" data-act="faction-open-person" data-entity-id="${esc(otherId)}" data-entity-name="${esc(otherName)}"><span class="cn-id-tag cn-${esc(modeKey)}">${esc(modeText)}</span>${esc(otherName)}<b>›</b></button>${body}`;
      }
      const fallbackKey = r.source === 'shared' ? 'netShared' : r.ended ? 'netEnded' : r.state === 'later' ? 'netFuture' : r.source === 'panel' ? 'netPanel' : 'netBond';
      const srcLabel = r.overlay
        ? t('netPackBase')
        : r.source && r.state === 'now' && !r.ended
          ? t('relSource_' + r.source)
          : t(fallbackKey);
      const bondHtml = `<div class="cn-bond">${[
        r.when ? `<small>${esc(r.when)}</small>` : '',
        esc(r.bond),
        relationEvidence(r),
        r.ab?.sees ? `<p>${esc(r.a)} → ${esc(r.b)}<br>${esc(r.ab.sees)}</p>` : '',
        r.ba?.sees ? `<p>${esc(r.b)} → ${esc(r.a)}<br>${esc(r.ba.sees)}</p>` : '',
        r.together ? `<p>${esc(r.together)}</p>` : '',
        relationTimelineHtml(r.history),
      ].join('')}</div>`;
      return `<button type="button" data-act="faction-open-person" data-entity-id="${esc(otherId)}" data-entity-name="${esc(otherName)}"><span>${esc(srcLabel)}</span>${esc(otherName)}<b>›</b></button>${bondHtml}`;
    }).join('');

    const zh = getLang() === 'zh';
    const locateBtn = `<button type="button" data-act="faction-locate-person" data-entity-id="${esc(entityId)}" data-entity-name="${esc(displayName)}">${esc(t('graph.factionsLocatePerson'))}</button>`;
    const eventsBtn = `<button type="button" class="cg-filter-jump" data-filter-name="${esc(displayName)}">${zh ? '看相关事件 ›' : 'Events ›'}</button>`;
    const listHtml = matched.length
      ? `<div class="cg-rel cn-linked"><b>${esc(t('netRelated'))} · ${matched.length}</b>${itemsHtml}</div>`
      : `<div class="cg-hint">${esc(t('relationsNone'))}</div>`;

    this.selected = this.armed = null;
    if (detail.hidden) this.lastScroll = this.el.querySelector('.cg-factions-wrap')?.scrollTop || 0;
    detail.hidden = false;
    detail.innerHTML = `<div class="cg-detailbar"><button type="button" data-act="back">‹ ${esc(t('wlBack'))}</button><b>${esc(t('netPerson'))}</b></div>`
      + `<h3>${esc(displayName)}</h3>`
      + `<div class="cg-nactions">${locateBtn}${eventsBtn}</div>`
      + listHtml;
    detail.scrollTop = 0;
    if (this.narrow()) detail.querySelector('button')?.focus({ preventScroll: true });
  }

  /** Switch to network web view and locate/focus a specific person vertex. */
  private locatePersonInNetwork(entityId: string, name: string) {
    if (!this.loaded) return;
    const d = this.loaded;
    this.factionsView = false;
    this.table = false;
    this.filter.q = '';
    const { rows } = this.filteredRelationRows(d.spoilers);
    const panelW = this.el.clientWidth || (typeof innerWidth === 'number' ? innerWidth : 1200);
    const stageW = Math.max(300, panelW - (this.netSettings.fold || this.narrow() ? 0 : 216));
    const pageSize = stageW <= 760 ? 8 : stageW < 1250 ? 16 : 24;
    if (rows.length > pageSize) this.netSettings.showAll = true;
    this.resetView();
    this.renderPanel();

    const targetId = entityId ? `entity:${entityId}` : '';
    const findIdx = (net?: Network) => {
      if (!net) return -1;
      let idx = targetId ? net.nodes.findIndex((n) => n.id === targetId) : -1;
      if (idx < 0 && name) idx = net.nodes.findIndex((n) => n.title === name);
      return idx;
    };
    let idx = findIdx(this.network);
    if (idx < 0 && !this.netSettings.showAll && rows.length > 0) {
      this.netSettings.showAll = true;
      this.renderPanel();
      idx = findIdx(this.network);
    }
    if (idx >= 0) {
      this.openVertex(idx);
      this.centerVertex(idx);
    }
  }

  /** Bidirectional focus: switch to network web view, enable community color & full view if paged, and frame the community. */
  private focusCommunityInNetwork(communityId: string) {
    if (!communityId || !this.loaded || !this.getCommunities) return;
    const d = this.loaded;
    const overview = this.communityOverview(d.spoilers);
    const comm = overview?.communities.find((c) => c.id === communityId);
    if (!comm) return;

    this.filter.q = '';
    this.factionsView = false;
    this.table = false;
    this.focusedCommunityId = communityId;
    this.netSettings.colorByCommunity = true;
    const { rows } = this.filteredRelationRows(d.spoilers);
    const panelW = this.el.clientWidth || (typeof innerWidth === 'number' ? innerWidth : 1200);
    const stageW = Math.max(300, panelW - (this.netSettings.fold || this.narrow() ? 0 : 216));
    const pageSize = stageW <= 760 ? 8 : stageW < 1250 ? 16 : 24;
    if (rows.length > pageSize) this.netSettings.showAll = true;
    this.resetView();
    this.renderPanel();

    if (this.network && !this.netSettings.showAll && rows.length > this.network.edges.length) {
      const present = new Set(this.network.nodes.map((n) => vertexEntityId(n)).filter((x): x is string => !!x));
      if (comm.memberIds.some((id) => !present.has(id))) {
        this.netSettings.showAll = true;
        this.renderPanel();
      }
    }
  }

  private formatEvolveError(reason?: string): string {
    if (!reason) return tf('lwEvolveFailed', { r: 'unknown' });
    if (reason === 'unbound') return t('graphNoData');
    if (reason === 'group_unsupported') return t('groupUnsupported');
    if (reason === 'read_only') return t('notWriter');
    if (reason === 'busy') return t('busy');
    if (reason === 'off') return t('lwOffNotice');
    if (reason === 'nsfw_silenced') return t('lwNsfwSilence');
    return tf('lwEvolveFailed', { r: reason });
  }

  private unmetAccessLabel(circle: PulseCircleLayer): string {
    const a = circle.access;
    const parts: string[] = [];
    if (a.orgIds?.length) parts.push(a.orgIds.join(' / '));
    if (a.contactIds?.length) parts.push(a.contactIds.join(' / '));
    if (a.placeIds?.length) parts.push(a.placeIds.join(' / '));
    if (a.roleKeywords?.length) parts.push(a.roleKeywords.join(' / '));
    return parts.length ? tf('lwBadgeLockedDetail', { need: parts.join(' · ') }) : t('lwBadgeLocked');
  }

  private toggleSpoilerMask(maskKey: string, restoreFocus = false) {
    if (!maskKey) return;
    if (this.revealedSpoilers.has(maskKey)) this.revealedSpoilers.delete(maskKey);
    else this.revealedSpoilers.add(maskKey);
    this.keepView = true;
    const prevTop = this.el.querySelector<HTMLElement>('.cg-pulses-wrap')?.scrollTop;
    this.draw(prevTop);
    if (restoreFocus) {
      const safe = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(maskKey)
        : maskKey.replace(/["\\]/g, '\\$&');
      this.el.querySelector<HTMLElement>(`[data-act="toggle-spoiler-mask"][data-mask-key="${safe}"]`)?.focus({ preventScroll: true });
    }
  }

  private formatCompactExpiryDate(tick: number, nowTick: number, origin: { y: number; m: number; d: number } | null): string {
    const full = formatTick(tick, origin).replace(/ \(D-?\d+\)$/, '');
    if (!origin) return full;
    const nowFull = formatTick(nowTick, origin).replace(/ \(D-?\d+\)$/, '');
    const expYear = full.match(/^(-?\d+)-/)?.[1];
    const nowYear = nowFull.match(/^(-?\d+)-/)?.[1];
    if (expYear && nowYear && expYear === nowYear) {
      return full.slice(expYear.length + 1);
    }
    return full;
  }

  private renderSpoilerMask(maskKey: string, text: string, revealLabelKey: string): string {
    const revealed = this.revealedSpoilers.has(maskKey);
    const label = revealed ? t('lwSpoilerHide') : t(revealLabelKey);
    return `<div class="cg-spoiler-mask${revealed ? ' is-revealed' : ''}" role="button" tabindex="0" data-act="toggle-spoiler-mask" data-mask-key="${esc(maskKey)}" aria-expanded="${revealed}" aria-label="${esc(label)}"><span class="cg-spoiler-text">${esc(text)}</span>${revealed ? `<span class="cg-spoiler-rehide">${esc(t('lwSpoilerHide'))}</span>` : `<span class="cg-spoiler-veil">${esc(t(revealLabelKey))}</span>`}</div>`;
  }

  /** 风闻 / Pulse: dual-track Living World feed with strict blind-mode anti-spoiler & zero hidden counts. */
  private pulsesHtml(spoilers: boolean, preloaded?: EngineLivingWorldView | null): string {
    if (!this.livingWorld) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    let view: EngineLivingWorldView | null = preloaded !== undefined ? preloaded : null;
    if (preloaded === undefined) {
      try { view = this.livingWorld.read(spoilers); } catch { view = null; }
    }
    if (!view) return `<div class="cg-empty">${t('graphNoData')}</div>`;

    if (!spoilers && (this.pulseFilter === 'underground' || this.pulseFilter === 'agendas')) {
      this.pulseFilter = 'all';
    }

    const busy = this.pulseBusy || view.busy;
    const evolveDisabled = view.mode === 'off' || view.nsfwMode || busy;
    const hint = this.livingWorld.modelHint?.() || t('lwModelHint');
    const showReadAll = !view.nsfwMode && view.mode !== 'off' && view.unreadCount > 1;

    const ctrlHtml = `<div class="cg-pulses-ctrl">
      <div class="cg-pulses-mode" role="group" aria-label="${esc(t('lwModeGroup'))}">
        ${(['auto', 'manual', 'off'] as const).map((m) =>
          `<button type="button" class="cg-pulses-mode-btn${view!.mode === m ? ' is-on' : ''}" data-lw-mode="${m}" aria-pressed="${view!.mode === m}">${esc(t('lwMode_' + m))}</button>`
        ).join('')}
      </div>
      <button type="button" class="cg-pulses-evolve" data-act="pulse-evolve"${evolveDisabled ? ' disabled' : ''}>${esc(busy ? t('lwEvolving') : t('lwEvolve'))}</button>
      <span class="cg-pulses-evolve-hint">${esc(hint)}</span>
      ${showReadAll ? `<button type="button" class="cg-pulses-readall" data-act="pulse-read-all">${esc(t('lwMarkAllRead'))}</button>` : ''}
    </div>`;

    const banners: string[] = [];
    if (view.nsfwMode) banners.push(`<div class="cg-pulses-banner" data-banner="nsfw" role="status">${esc(t('lwNsfwSilence'))}</div>`);
    if (view.mode === 'off') banners.push(`<div class="cg-pulses-banner" data-banner="off" role="status">${esc(t('lwOffNotice'))}</div>`);
    if (this.pulseError) banners.push(`<div class="cg-pulses-banner" data-banner="error" role="alert">${esc(this.pulseError)}</div>`);

    if (view.mode === 'off') {
      return `<div class="cg-pulses-wrap">${ctrlHtml}${banners.join('')}</div>`;
    }

    // Defense-in-depth blind isolation on pulses & Track 2 acquaintances
    const visiblePulse = (p: LivingWorldPulseView): boolean => {
      if (spoilers) return true;
      if (p.dismissed) return false;
      if (p.visibilityTier === 'silent' && !p.discoveredByPlayer) return false;
      return true;
    };
    const baseActive = (view.pulses || []).filter(visiblePulse);
    const baseArchived = (view.archivedPulses || []).filter(visiblePulse);
    const baseAgendas = spoilers
      ? (view.agendas || [])
      : (view.agendas || []).filter((a) => typeof a.publicSummary === 'string' && a.publicSummary.trim().length > 0);

    const hasPublicAcquaintances = baseAgendas.some((a) => typeof a.publicSummary === 'string' && a.publicSummary.trim().length > 0);
    if (!spoilers && this.pulseFilter === 'acquaintances' && !hasPublicAcquaintances) {
      this.pulseFilter = 'all';
    }

    const filterItems: [PulseFilter, string][] = [
      ['all', 'lwFilter_all'],
      ['public', 'lwFilter_public'],
      ['circle', 'lwFilter_circle'],
      ['watched', 'lwFilter_watched'],
      ...(spoilers || hasPublicAcquaintances ? [['acquaintances', 'lwFilter_acquaintances'] as [PulseFilter, string]] : []),
      ...(spoilers ? [['underground', 'lwFilter_underground'] as [PulseFilter, string], ['agendas', 'lwFilter_agendas'] as [PulseFilter, string]] : []),
    ];

    const filtersHtml = `<div class="cg-pulses-filters" role="group" aria-label="${esc(t('lwFilterGroup'))}">
      ${filterItems.map(([key, lbl]) =>
        `<button type="button" class="cg-pulses-filter${this.pulseFilter === key ? ' is-on' : ''}" data-pulse-filter="${key}" aria-pressed="${this.pulseFilter === key}">${esc(t(lbl))}</button>`
      ).join('')}
    </div>`;

    const q = this.filter.q.trim().toLowerCase();
    const matchPulseQuery = (p: LivingWorldPulseView): boolean => {
      if (!q) return true;
      const fields: (string | null | undefined)[] = [
        p.headline,
        p.summary,
        p.medium,
        p.visibilityTier === 'circle' ? p.accessLabel : null,
        p.visibilityTier === 'public' ? p.publicBasis : null,
      ];
      if (spoilers || p.discoveredByPlayer) fields.push(p.secretTruth);
      if (spoilers) fields.push(p.topicLabel);
      return fields.some((s) => typeof s === 'string' && s.toLowerCase().includes(q));
    };
    const matchPulseFilter = (p: LivingWorldPulseView): boolean => {
      if (this.pulseFilter === 'public') return p.visibilityTier === 'public';
      if (this.pulseFilter === 'circle') return p.visibilityTier === 'circle';
      if (this.pulseFilter === 'watched') return !!p.followed;
      if (this.pulseFilter === 'underground') return p.visibilityTier === 'silent' || (!!p.circleScoped && p.visibilityTier !== 'circle');
      return true;
    };
    const matchAgendaQuery = (a: LivingWorldAgendaView): boolean => {
      if (!q) return true;
      const fields: (string | null | undefined)[] = [a.entityName, a.publicSummary];
      if (spoilers) fields.push(a.goal, a.progress, a.nextMove, a.expectedBeat, a.privatePlan, a.locationName);
      return fields.some((s) => typeof s === 'string' && s.toLowerCase().includes(q));
    };

    const renderPulseCard = (p: LivingWorldPulseView, archived = false): string => {
      const unread = !p.read && !view!.nsfwMode;
      const isSilentSpoiler = spoilers && p.visibilityTier === 'silent';
      const hasUnmetCircle = spoilers && !!p.circleScoped && p.visibilityTier !== 'circle';
      const cardCls = `cg-pulse-card${unread ? ' is-unread' : ''}${p.followed ? ' is-followed' : ''}${isSilentSpoiler ? ' is-silent' : ''}`;
      const timeText = formatTick(p.updatedTick, view!.originDate).replace(/ \(D-?\d+\)$/, '');
      const stageLabel = t('lwStage_' + p.stage);

      const tagEls: string[] = [];
      if (p.scheduledTick != null && p.scheduledTick > view!.nowTick) {
        const schedText = formatTick(p.scheduledTick, view!.originDate).replace(/ \(D-?\d+\)$/, '');
        tagEls.push(`<span class="cg-pulse-tag">${esc(tf('lwScheduledAt', { t: schedText }))}</span>`);
      }
      if (p.expiresTick != null) {
        const rem = p.expiresTick - view!.nowTick;
        let expiryText: string;
        if (rem <= 0) {
          expiryText = t('lwExpiryExpired');
        } else {
          const date = this.formatCompactExpiryDate(p.expiresTick, view!.nowTick, view!.originDate);
          if (Math.floor(p.expiresTick / 1440) === Math.floor(view!.nowTick / 1440)) {
            expiryText = tf('lwExpiryToday', { date });
          } else {
            const days = Math.max(1, Math.round(rem / 1440));
            expiryText = tf('lwExpiryDays', { date, days });
          }
        }
        tagEls.push(`<span class="cg-pulse-tag cg-pulse-expiry${rem <= 0 ? ' is-expired' : ''}">${esc(expiryText)}</span>`);
      }
      if (p.anonymous) tagEls.push(`<span class="cg-pulse-tag">${esc(t('lwAnonymous'))}</span>`);
      if (p.unverified) tagEls.push(`<span class="cg-pulse-tag">${esc(t('lwUnverified'))}</span>`);
      if (p.visibilityTier === 'public' && p.publicBasis) tagEls.push(`<span class="cg-pulse-tag">${esc(p.publicBasis)}</span>`);

      const secretText = p.secretTruth ? p.secretTruth.trim() : '';
      const showSecret = (spoilers || !!p.discoveredByPlayer) && !!secretText;
      const secretHtml = showSecret
        ? (p.discoveredByPlayer
            ? `<div class="cg-pulse-secret"><span class="cg-pulse-secret-label">${esc(t('lwDiscoveredLabel'))}</span><span>${esc(secretText)}</span></div>`
            : `<div class="cg-pulse-secret"><span class="cg-pulse-secret-label">${esc(t('lwSecretLabel'))}</span>${this.renderSpoilerMask('pulse:' + p.id, secretText, 'lwSpoilerRevealTruth')}</div>`)
        : '';
      const canJump = p.scheduledTick != null && p.scheduledTick > view!.nowTick && !!this.livingWorld?.onJumpToTick;
      const canDismiss = !archived && !p.dismissed && !!this.livingWorld?.dismiss;

      return `<article class="${cardCls}" data-pulse-id="${esc(p.id)}" data-visibility-tier="${esc(p.visibilityTier)}" data-stage="${esc(p.stage)}">
        <div class="cg-pulse-head">
          ${p.medium ? `<span class="cg-pulse-medium">${esc(p.medium)}</span>` : ''}
          <span class="cg-pulse-stage" data-stage="${esc(p.stage)}">${esc(stageLabel)}</span>
          <time class="cg-pulse-time">${esc(timeText)}</time>
          ${unread ? '<span class="cg-pulse-unread-dot" aria-hidden="true"></span>' : ''}
          ${isSilentSpoiler ? `<span class="cg-pulse-badge-silent">${esc(t('lwBadgeSilent'))}</span>` : ''}
          ${hasUnmetCircle ? `<span class="cg-pulse-badge-locked">${esc(this.unmetAccessLabel(p.circleScoped!))}</span>` : ''}
        </div>
        ${p.visibilityTier === 'circle' ? `<div class="cg-pulse-access">${esc(t('lwAccessPrefix'))}${esc(p.accessLabel || t('lwFilter_circle'))}</div>` : ''}
        <h4 class="cg-pulse-title">${esc((p.headline || '').trim() || (spoilers ? p.topicLabel : ''))}</h4>
        <p class="cg-pulse-body">${esc(p.summary)}</p>
        ${tagEls.length ? `<div class="cg-pulse-tags">${tagEls.join('')}</div>` : ''}
        ${secretHtml}
        <div class="cg-pulse-actions">
          <button type="button" class="cg-pulse-btn${p.followed ? ' is-on' : ''}" data-act="pulse-watch" data-pulse-id="${esc(p.id)}" aria-pressed="${p.followed}">${esc(t(p.followed ? 'lwWatched' : 'lwWatch'))}</button>
          ${canJump ? `<button type="button" class="cg-pulse-btn" data-act="pulse-jump" data-pulse-id="${esc(p.id)}" data-tick="${p.scheduledTick}" data-title="${esc((p.headline || '').trim() || p.topicLabel)}">${esc(t('lwJump'))}</button>` : ''}
          ${!p.read ? `<button type="button" class="cg-pulse-btn" data-act="pulse-read" data-pulse-id="${esc(p.id)}">${esc(t('lwMarkRead'))}</button>` : ''}
          ${canDismiss ? `<button type="button" class="cg-pulse-btn cg-pulse-dismiss" data-act="pulse-dismiss" data-pulse-id="${esc(p.id)}" title="${esc(t('lwDismissTip'))}">${esc(t('lwDismiss'))}</button>` : ''}
        </div>
      </article>`;
    };

    const renderAgendaCard = (a: LivingWorldAgendaView): string => {
      const pub = (a.publicSummary || '').trim();
      if (!spoilers) {
        return `<article class="cg-agenda-card" data-cluster-key="${esc(a.clusterKey)}" data-entity-id="${esc(a.entityId)}">
          <div class="cg-agenda-head">
            <strong class="cg-agenda-name">${esc(a.entityName)}</strong>
          </div>
          <p class="cg-agenda-public">${esc(pub)}</p>
        </article>`;
      }
      const rows: [string, string | undefined][] = [
        ['lwAgendaGoal', a.goal],
        ['lwAgendaProgress', a.progress],
        ['lwAgendaNextMove', a.nextMove],
        ['lwAgendaExpectedBeat', a.expectedBeat],
      ];
      const gridRows = rows
        .filter(([, val]) => !!(val && val.trim()))
        .map(([lblKey, val]) => `<div class="cg-agenda-row"><span class="cg-agenda-label">${esc(t(lblKey))}</span><span>${esc(val!.trim())}</span></div>`)
        .join('');
      const priv = (a.privatePlan || '').trim();
      const privHtml = priv
        ? `<div class="cg-agenda-private"><span class="cg-agenda-label">${esc(t('lwAgendaPrivatePlan'))}</span>${this.renderSpoilerMask('agenda:' + a.clusterKey, priv, 'lwSpoilerRevealPlan')}</div>`
        : '';
      return `<article class="cg-agenda-card" data-cluster-key="${esc(a.clusterKey)}" data-entity-id="${esc(a.entityId)}" data-agenda-source="${esc(a.source)}">
        <div class="cg-agenda-head">
          <strong class="cg-agenda-name">${esc(a.entityName)}</strong>
          ${a.source === 'catchup' ? `<span class="cg-agenda-badge-catchup">${esc(t('lwBadgeCatchup'))}</span>` : ''}
        </div>
        ${pub ? `<p class="cg-agenda-public">${esc(pub)}</p>` : ''}
        ${gridRows ? `<div class="cg-agenda-grid">${gridRows}</div>` : ''}
        ${privHtml}
      </article>`;
    };

    const renderAgendasSection = (list: LivingWorldAgendaView[], headKey: string): string => {
      if (!list.length) return '';
      return `<section class="cg-agendas-sec">
        <h4 class="cg-agendas-head">${esc(t(headKey))}</h4>
        <div class="cg-agendas-list">${list.map(renderAgendaCard).join('')}</div>
      </section>`;
    };

    let bodyHtml = '';
    if (this.pulseFilter === 'acquaintances' || this.pulseFilter === 'agendas') {
      const scopedAgendas = (this.pulseFilter === 'acquaintances'
        ? baseAgendas.filter((a) => typeof a.publicSummary === 'string' && a.publicSummary.trim().length > 0)
        : baseAgendas
      ).filter(matchAgendaQuery);
      const headKey = spoilers && this.pulseFilter === 'agendas' ? 'lwAgendasHead' : 'lwAcquaintancesHead';
      bodyHtml = scopedAgendas.length
        ? renderAgendasSection(scopedAgendas, headKey)
        : `<div class="cg-pulses-empty">${esc(q ? t('lwEmptyFilter') : t('lwEmptyAgendas'))}</div>`;
    } else {
      const activeList = baseActive.filter((p) => matchPulseFilter(p) && matchPulseQuery(p));
      const archivedList = baseArchived.filter((p) => matchPulseFilter(p) && matchPulseQuery(p));
      const agendaList = this.pulseFilter === 'all' ? baseAgendas.filter(matchAgendaQuery) : [];

      const parts: string[] = [];
      if (activeList.length) {
        parts.push(`<div class="cg-pulses-list">${activeList.map((p) => renderPulseCard(p, false)).join('')}</div>`);
      }
      if (agendaList.length) {
        parts.push(renderAgendasSection(agendaList, spoilers ? 'lwAgendasHead' : 'lwAcquaintancesHead'));
      }
      if (archivedList.length) {
        parts.push(`<details class="cg-pulses-archived"><summary>${esc(t('lwArchivedHeading'))}</summary><div class="cg-pulses-list">${archivedList.map((p) => renderPulseCard(p, true)).join('')}</div></details>`);
      }
      if (!parts.length) {
        const emptyKey = q || this.pulseFilter !== 'all'
          ? 'lwEmptyFilter'
          : view.mode === 'manual' ? 'lwEmptyManual' : 'lwEmpty';
        parts.push(`<div class="cg-pulses-empty">${esc(t(emptyKey))}</div>`);
      }
      bodyHtml = parts.join('');
    }

    return `<div class="cg-pulses-wrap">${ctrlHtml}${banners.join('')}${filtersHtml}${bodyHtml}</div>`;
  }

  /** 当前时空: the scene's time frame, changeable by hand when the reviewer missed a move between frames. */
  private frameSelect(g: GraphData): string {
    const now = g.frames!.now!;
    const opts = [{ id: 'main', name: now.main ? now.name : t('frameMain') }, ...g.frames!.list.map((f) => ({ id: f.id, name: f.name }))];
    return `<label class="cg-lanechk" title="${esc(t('frameTip'))}">${t('frameNow')} <select class="text_pole cg-frame-sel">${opts.map((o) => `<option value="${esc(o.id)}" ${o.id === now.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>`;
  }

  /** The frames of the boxes near the view (a pack with many frames — FGO has 21 — would fill rows with all of them). */
  private frameLegend(): string {
    const list = this.GL?.g.frames?.list || [];
    if (!list.length || !this.GL) return '';
    const v = this.drawn;
    const used = new Set(this.GL.L.placed.filter((n) => n.frame && (!v || (n.x + n.w >= v.x0 && n.x <= v.x1))).map((n) => n.frame!.id));
    return list.filter((f) => used.has(f.id)).map((f) => `<span class="cg-key cg-fkey cg-frame-${f.idx % 8}">${esc(f.name)}</span>`).join('');
  }

  private legend(): string {
    if (this.mode === 'pack') return `<span class="cg-key cg-c-HARD">HARD</span><span class="cg-key cg-c-SOFT">SOFT</span><span class="cg-key cg-c-FREE">FREE</span><span class="cg-ek cg-edge-enables">${t('g_rel_enables')}</span><span class="cg-ek cg-edge-motivates">${t('g_rel_motivates')}</span><span class="cg-ek cg-edge-precedes">${t('g_rel_precedes')}</span><span class="cg-ek cg-edge-related">${t('g_rel_related')}</span>`;
    return ['occurred', 'diverged', 'omitted', 'pending', 'future', 'runtime'].map((s) => `<span class="cg-key cg-s-${s}">${statusLabel(s as GStatus)}</span>`).join('') + `<span class="cg-ek cg-edge-cause">${t('g_rel_cause')}</span><span class="cg-ek cg-edge-enables">${t('g_rel_pack')}</span>`;
  }

  /** The view box for a new graph (near "now" in the current view, else at the beginning), and the SVG drawn for it. */
  private firstSvg(g: GraphData, prebuilt?: GraphLayout): string {
    this.GL = prebuilt || graphLayout(g, this.mode);
    const canvas = this.el.querySelector('.cg-canvas') as HTMLElement | null;
    const cw = canvas?.clientWidth || Math.max(600, (this.el.clientWidth || 1300) - 340), ch = canvas?.clientHeight || Math.max(400, (this.el.clientHeight || 800) - 120);
    const nowX = this.GL.L.nowX;
    if (!this.keepView) this.vb = { x: nowX !== null ? Math.max(0, nowX - cw * 0.6) : 0, y: 0, w: cw, h: ch };
    this.drawn = this.windowFor();
    return renderGraphSvg(g, this.mode, this.drawn, this.GL);
  }

  /** The window to draw for the current view box: one view width on each side, so short pans need no redraw. */
  private windowFor(focusId: string | null = this.selected): GraphView {
    const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
    const scale = this.vb.w / (svg?.clientWidth || this.vb.w || 1);
    return { x0: this.vb.x - this.vb.w, x1: this.vb.x + 2 * this.vb.w, y0: this.vb.y - this.vb.h, y1: this.vb.y + 2 * this.vb.h, detail: scale <= 4, vw: this.vb.w, focusId };
  }

  /** After panning or zooming: draw the new window when the view left the drawn one or the zoom changed the detail. */
  private scheduleRedraw(force = false, focusId: string | null = this.selected) {
    if (this.redrawTimer) clearTimeout(this.redrawTimer);
    const run = () => {
      this.redrawTimer = null;
      const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
      if (!svg || !this.GL || !this.drawn) return;
      const want = this.windowFor(focusId);
      const d = this.drawn;
      const inside = this.vb.x >= d.x0 && this.vb.x + this.vb.w <= d.x1 && this.vb.y >= d.y0 && this.vb.y + this.vb.h <= d.y1;
      if (!force && inside && want.detail === d.detail && (d.focusId ?? null) === (want.focusId ?? null) && this.vb.w * 3 >= d.x1 - d.x0 - 1) return;
      this.drawn = want;
      svg.innerHTML = graphContent(this.GL, want);
      const fl = this.el.querySelector('.cg-flegend');
      if (fl) fl.innerHTML = this.frameLegend();
      if (this.selected) this.highlight(this.selected);
    };
    if (force) run();
    else this.redrawTimer = setTimeout(run, 120);
  }

  private bindCanvas() {
    const svg = this.el.querySelector<SVGSVGElement>('.cg-svg');
    if (!svg || (!this.GL && !this.network)) return;
    const net=this.network;
    let moving:number | null=null;
    this.dragged=false;
    let W = Number(svg.dataset.w), H = Number(svg.dataset.h);
    let cw = svg.clientWidth || 1, ch = svg.clientHeight || 1;
    const apply = () => {
      svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
      if (!net) this.scheduleRedraw();
    };
    const center = (id?: string) => {
      const node = id && this.GL?.L.placed.find(n => n.id === id);
      const x = node ? node.x : this.GL?.L.nowX ?? 0;
      this.vb = { x: W<cw?(W-cw)/2:Math.max(0,Math.min(W-cw,x-cw*.46)), y: node ? Math.max(0,node.y - ch * .4) : 0, w: cw, h: ch };
      apply();
    };
    const zoom = (factor: number, x = cw / 2, y = ch / 2) => {
      const k = this.vb.w / cw, next = Math.max(.33, Math.min(k * factor, Math.max(W / cw,H / ch,1) * 1.2));
      this.vb = { x: this.vb.x + x * (k - next), y: this.vb.y + y * (k - next), w: cw * next, h: ch * next };
      apply();
    };
    this.mapControl = op => {
      if (op === 'fit') {
        this.focusedVertex = false;
        const k = Math.max(W / cw,H / ch,net ? 0 : 1);
        this.vb = { x: (W-cw*k)/2, y: (H-ch*k)/2, w: cw*k, h: ch*k };
        apply();
      } else if (op === 'now') center();
      else if (op === 'selected') { center(this.selected || undefined); if (this.orderFlowTop) this.scheduleRedraw(true, this.selected); }
      else if (op === 'sync-focus') { if (this.orderFlowTop) this.scheduleRedraw(true, this.selected); }
      else zoom(op === 'in' ? .72 : 1/.72);
    };
    if (net) {
      let hoveredVertex = -1;
      const restoreHover = () => {
        if (hoveredVertex < 0) return;
        hoveredVertex = -1;
        this.applyNetworkHighlight();
      };
      svg.addEventListener('pointerover', e => {
        if (e.pointerType !== 'mouse' || e.buttons || this.dragged) return;
        const hit = (e.target as Element).closest<SVGElement>('.cn-node');
        if (!hit || hit.dataset.vertex === undefined) return;
        const idx = Number(hit.dataset.vertex);
        if (!Number.isFinite(idx) || idx === hoveredVertex) return;
        hoveredVertex = idx;
        this.applyNetworkHighlight(idx);
      });
      svg.addEventListener('pointerout', e => {
        if (e.pointerType !== 'mouse') return;
        const hit = (e.target as Element).closest<SVGElement>('.cn-node');
        if (!hit) return;
        const nextHit = e.relatedTarget instanceof Element ? e.relatedTarget.closest<SVGElement>('.cn-node') : null;
        if (nextHit && nextHit.dataset.vertex === hit.dataset.vertex) return;
        restoreHover();
      });
      svg.addEventListener('pointerleave', restoreHover);
    }
    if (this.orderFlowTop && this.GL) {
      let hoveredId: string | null = null;
      const longCount = (id: string | null) => !id || !this.GL ? 0 : this.GL.g.edges.filter(e => e.longSpan && (e.from === id || e.to === id)).length;
      const safe = (s: string) => typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
      const lightEdges = (id: string | null) => {
        const keep = new Set<string>();
        if (this.selected) keep.add(this.selected);
        if (id) keep.add(id);
        svg.querySelectorAll<SVGElement>('.cg-edge').forEach(el => {
          el.classList.toggle('cg-hl', keep.has(el.dataset.from || '') || keep.has(el.dataset.to || ''));
        });
      };
      const clearHover = () => {
        if (!hoveredId) return;
        const hadLong = longCount(hoveredId) > 0;
        hoveredId = null;
        if (hadLong) this.scheduleRedraw(true, this.selected);
        lightEdges(null);
      };
      svg.addEventListener('pointerover', e => {
        if (e.pointerType !== 'mouse' || e.buttons) return;
        const id = (e.target as Element).closest<SVGGElement>('.cg-node')?.dataset.id || null;
        if (!id || id === hoveredId) return;
        hoveredId = id;
        const need = longCount(id);
        if (need && svg.querySelectorAll(`.cg-edge.cg-edge-long[data-from="${safe(id)}"], .cg-edge.cg-edge-long[data-to="${safe(id)}"]`).length < need) {
          this.scheduleRedraw(true, id);
        }
        lightEdges(id);
      });
      svg.addEventListener('pointerout', e => {
        if (e.pointerType !== 'mouse') return;
        const hit = (e.target as Element).closest<SVGGElement>('.cg-node');
        if (!hit) return;
        const nextHit = e.relatedTarget instanceof Element ? e.relatedTarget.closest<SVGGElement>('.cg-node') : null;
        if (nextHit && nextHit.dataset.id === hit.dataset.id) return;
        clearHover();
      });
      svg.addEventListener('pointerleave', clearHover);
    }
    if (net) this.mapControl('fit');
    else if (this.keepView) apply();
    else center(this.selected || (this.filter.q || this.activeFilters ? this.GL?.L.placed[0]?.id : undefined));
    this.resize = new ResizeObserver(() => {
      // The phone inspector temporarily covers the entire canvas. Keep its zoom and node positions.
      if (net && this.narrow() && this.el.querySelector('.cg-detail:not([hidden])')) return;
      if (!svg.clientWidth || !svg.clientHeight || (cw === svg.clientWidth && ch === svg.clientHeight)) return;
      const k = this.vb.w / cw;
      cw = svg.clientWidth; ch = svg.clientHeight;
      this.vb.w = cw * k; this.vb.h = ch * k;
      if (net) {
        layoutNetwork(net,this.netSettings.anchor,cw,ch,svg);
        W=net.width; H=net.height;
        if (this.focusedVertex && this.selectedVertex >= 0) this.centerVertex(this.selectedVertex);
        else if (this.activeCommunityOverlay?.focused) this.centerCommunity(this.activeCommunityOverlay.focused.memberIds);
        else this.mapControl?.('fit');
      } else apply();
    });
    this.resize.observe(svg);
    // Capture only a drag. A tap on a node must still click that node.
    const points = new Map<number, { x: number; y: number }>();
    const distance = () => {
      const [a,b] = [...points.values()];
      return b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
    };
    const capture = (id: number) => { try { svg.setPointerCapture(id); } catch { /* pointer ended */ } };
    svg.addEventListener('pointerdown', e => {
      if (e.button !== 0 || points.size >= 2) return;
      points.set(e.pointerId,{ x:e.clientX, y:e.clientY });
      const target=(e.target as Element).closest<SVGElement>('.cn-node');
      moving=net && target && points.size===1 ? Number(target.dataset.vertex) : null;
      this.dragged = points.size > 1;
      if (this.dragged) for (const id of points.keys()) capture(id);
    });
    svg.addEventListener('pointermove', e => {
      const prev = points.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX-prev.x, dy = e.clientY-prev.y;
      if (!this.dragged && Math.hypot(dx,dy) < 5) return;
      this.dragged = true;
      if (!svg.hasPointerCapture(e.pointerId)) capture(e.pointerId);
      svg.classList.add('cg-grab');
      const dist = distance();
      points.set(e.pointerId, { x:e.clientX, y:e.clientY });
      const k = this.vb.w / cw / points.size;
      if (net && moving !== null) { updateNetwork(svg,net,moving,dx*k,dy*k); return; }
      this.vb.x -= dx*k;
      this.vb.y -= dy*k;
      if (dist > 0 && distance() > 0) {
        const [a,b] = [...points.values()], r = svg.getBoundingClientRect();
        zoom(dist / distance(),(a.x+b.x)/2-r.left,(a.y+b.y)/2-r.top);
      } else apply();
    });
    const release = (e: PointerEvent) => {
      points.delete(e.pointerId);
      if (!points.size) svg.classList.remove('cg-grab');
    };
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    svg.addEventListener('lostpointercapture', e => { if (e.target === svg) release(e); });
    svg.addEventListener('pointerleave', e => { if (!svg.hasPointerCapture(e.pointerId)) release(e); });
    svg.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.vb.x += (e.deltaX || e.deltaY) * (this.vb.w / cw); apply(); return; }
      const r = svg.getBoundingClientRect();
      zoom(e.deltaY > 0 ? 1.15 : 1/1.15, e.clientX-r.left,e.clientY-r.top);
    }, { passive:false });
  }

  private onInput(ev: Event) {
    const tg = ev.target as HTMLInputElement;
    if (tg.classList.contains('cg-cluster-search')) {
      if ((ev as InputEvent).isComposing || ev.type === 'change') return;
      if (tg.value === (tg.dataset.lastQuery ?? '')) return;
      tg.dataset.lastQuery = tg.value;
      if (!this.selectedCluster) return;
      const listEl = this.el.querySelector<HTMLElement>('.cg-cluster-list');
      if (listEl) listEl.innerHTML = this.clusterItemsHtml(this.selectedCluster.members, tg.value);
      return;
    }
    if (tg.classList.contains('cg-q')) {
      if ((ev as InputEvent).isComposing || tg.value === this.filter.q) return;
      this.filter.q = tg.value;
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        this.searchTimer = null;
        if (!this.isOpen()) return;
        if (this.overview) { this.overview.search(this.filter.q); return; }
        this.resetView();
        this.draw();
      }, 180);
      return;
    }
    if (ev.type !== 'change') return;
    if (tg.dataset.compareGuess !== undefined) {
      this.includeGuesses = tg.checked;
      if (this.compareView === 'auto') this.compareView = this.resolvedCompareView;
      this.resetView();
      this.renderPanel();
      return;
    }
    if (tg.classList.contains('cn-canon-base')) {
      this.includeCanonBase = tg.checked;
      this.relations = undefined;
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.resetView();
      this.renderPanel();
      return;
    }
    if (tg.classList.contains('cn-scope')) {
      this.sharedOnly = tg.value==='shared';
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.resetView();
      this.renderPanel();
      return;
    }
    const layer=tg.dataset.layer;
    if (layer) {
      if (layer==='light' || layer==='labels') {
        if(this.netSettings[layer]!==tg.checked)this.saveView?.({[layer]:tg.checked});
        this.netSettings[layer]=tg.checked;
        this.el.querySelector<HTMLElement>('.cn-work')!.dataset[layer]=String(tg.checked);
      } else if (layer === 'communityColor') {
        this.netSettings.colorByCommunity = tg.checked;
        const barBtn = this.el.querySelector<HTMLElement>('[data-act="toggle-community-color"]');
        if (barBtn) {
          barBtn.classList.toggle('is-on', tg.checked);
          barBtn.setAttribute('aria-pressed', String(tg.checked));
        }
        const y = this.el.querySelector('.cn-sidebar')?.scrollTop || 0;
        this.draw();
        const sidebar = this.el.querySelector('.cn-sidebar');
        if (sidebar) sidebar.scrollTop = y;
      } else {
        if(tg.checked) this.netSettings.hidden.delete(layer);
        else this.netSettings.hidden.add(layer);
        const y=this.el.querySelector('.cn-sidebar')?.scrollTop || 0;
        this.draw();
        const sidebar=this.el.querySelector('.cn-sidebar');
        if(sidebar) sidebar.scrollTop=y;
      }
      return;
    }
    if (tg.classList.contains('cg-date') && tg.value) {
      const index = Number(tg.value);
      this.fillStream(index);
      if (!this.narrow()) this.select(this.list!.nodes[index].id);
      tg.value = '';
      return;
    }
    if (tg.classList.contains('cg-arc') || tg.dataset.lane) {
      if (tg.dataset.lane) {
        if (tg.checked) this.filter.lanes.add(tg.dataset.lane); else this.filter.lanes.delete(tg.dataset.lane);
      } else this.filter.arc = tg.value;
      this.resetView();
      this.draw();
      const sum = this.el.querySelector('.cg-filters summary');
      if (sum) sum.textContent = t('wlFilter') + (this.activeFilters ? ' · ' + this.activeFilters : '');
      return;
    }
    if (tg.classList.contains('cg-spoil')) {
      if (!tg.checked) {
        this.revealedSpoilers.clear();
        if (this.pulseFilter === 'underground' || this.pulseFilter === 'agendas') {
          this.pulseFilter = 'all';
        }
      }
      this.setSpoilers(tg.checked);
      this.keepView = true;
      this.refresh();
      return;
    }
    if (tg.classList.contains('cg-frame-sel')) { tg.disabled = true; void this.onEventAction('set-frame', tg.value).finally(() => { this.keepView = true; this.refresh(); }); }
  }

  private lastScroll = 0;
  private openStory(rank:number){
    const order=this.loaded?.pack?.order;
    if(!this.story||!order?.scenes[rank-1])return;
    if(this.filter.q&&!this.story.has(rank)){
      this.filter.q='';
      this.el.querySelector<HTMLInputElement>('.cg-q')!.value='';
      this.draw();
      if(!this.story)return;
    }
    const paired=this.story.first(rank);
    if(paired){
      this.select(paired.id,true);
      this.mapControl?.('selected');
      return;
    }
    const html=this.story.preview(rank);
    if(!html)return;
    this.story.focus(rank);
    this.selected=null;
    this.mapControl?.('clear-pair');
    this.el.querySelectorAll('.cg-sel,.cg-hl').forEach(el=>el.classList.remove('cg-sel','cg-hl'));
    const detail=this.el.querySelector<HTMLElement>('.cg-detail')!;
    detail.innerHTML=html;
    detail.hidden=false;
    detail.scrollTop=0;
    if(this.narrow())detail.querySelector('button')?.focus({preventScroll:true});
  }
  private closeDetail() {
    this.selectedVertex = -1;
    this.focusedVertex = false;
    this.applyNetworkHighlight();
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    const stream = this.el.querySelector<HTMLElement>('.cg-stream');
    const scroll = this.narrow() ? this.lastScroll : stream?.scrollTop;
    detail.hidden = true;
    if (stream && scroll!==undefined) stream.scrollTop = scroll;
    this.el.querySelector<HTMLElement>('.cg-event[aria-pressed="true"]')?.focus({preventScroll:true});
    this.el.querySelectorAll('.cg-event[aria-pressed="true"]').forEach(x=> x.setAttribute('aria-pressed','false'));
    this.el.querySelectorAll('.cg-sel, .cg-hl').forEach(x=>x.classList.remove('cg-sel','cg-hl'));
    this.armed = this.selected = null;
    this.selectedCluster = null;
    this.story?.focus();
    if (this.diagram) this.el.focus({preventScroll:true});
  }

  private restoreLayers = false;
  private toggleFocus() {
    const on=this.el.classList.toggle('cg-focus-mode');
    if (on) {
      this.restoreLayers = this.web && !this.netSettings.fold;
      if (this.restoreLayers) this.toggleLayers();
      if (this.el.querySelector('.cg-detail:not([hidden])')) this.closeDetail();
    } else if (this.web && this.restoreLayers && this.netSettings.fold && !this.narrow()) this.toggleLayers();
    const btn=this.el.querySelector('[data-act="net-focus"]');
    if (btn) btn.textContent=t(on?'netExit':'netFocus');
  }

  private toggleLayers() {
    const options=this.netSettings;
    options.fold=!options.fold;
    const work=this.el.querySelector<HTMLElement>('.cn-work');
    if(work) work.dataset.fold=String(options.fold);
    this.el.querySelector('[data-act="layers"]')?.setAttribute('aria-expanded',String(!options.fold));
  }

  private onClick(ev: Event) {
    const tg = ev.target as HTMLElement;
    const cmpBalance = tg.closest<HTMLElement>('[data-compare-balance]')?.dataset.compareBalance as CompareBalanceMode | undefined;
    if (cmpBalance && (cmpBalance === 'union' || cmpBalance === 'canon' || cmpBalance === 'play')) {
      if (this.compareBalance !== cmpBalance) {
        this.compareBalance = cmpBalance;
        this.clearCompareExpand();
        this.selected = null;
        this.renderPanel();
      }
      return;
    }
    const switchBalance = tg.closest<HTMLElement>('[data-switch-balance]')?.dataset.switchBalance as CompareBalanceMode | undefined;
    if (switchBalance && (switchBalance === 'union' || switchBalance === 'canon' || switchBalance === 'play')) {
      this.compareBalance = switchBalance;
      this.clearCompareExpand();
      this.selected = null;
      this.renderPanel();
      return;
    }
    const clusterMember = tg.closest<HTMLElement>('[data-cluster-member]')?.dataset.clusterMember;
    if (clusterMember) {
      this.selectedCluster = null;
      this.select(clusterMember, true);
      this.mapControl?.('selected');
      return;
    }
    const cmpView = tg.closest<HTMLElement>('[data-compare-view]')?.dataset.compareView as CompareMapView | undefined;
    if (cmpView && (cmpView === 'order-flow' || cmpView === 'calendar')) {
      if (this.resolvedCompareView !== cmpView || this.compareView !== cmpView) {
        this.compareView = cmpView;
        this.resetView();
        this.renderPanel();
      }
      return;
    }
    const jump=tg.closest<HTMLElement>('[data-story-target]');
    if(this.story&&jump){
      ev.preventDefault();
      this.openStory(Number(jump.dataset.storyTarget));
      return;
    }
    const filterBtn = tg.closest<HTMLElement>('[data-filter-name]');
    if (filterBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const name = filterBtn.dataset.filterName || '';
      if (name) {
        this.comparing = false;
        if (this.data.current) this.mode = 'current';
        this.panel = this.lastEvents = 'list';
        this.factionsView = false;
        this.focusedCommunityId = '';
        this.filter = defaultFilter();
        this.filter.q = name;
        this.resetView();
        this.renderPanel();
      }
      return;
    }
    const lwModeBtn = tg.closest<HTMLElement>('[data-lw-mode]');
    if (lwModeBtn) {
      const mode = lwModeBtn.dataset.lwMode;
      if ((mode === 'auto' || mode === 'manual' || mode === 'off') && this.livingWorld) {
        this.pulseError = '';
        void this.livingWorld.setMode(mode)
          .catch((e) => { this.pulseError = (e as Error)?.message || String(e); })
          .finally(() => { this.keepView = true; this.refresh(); });
      }
      return;
    }
    const pfBtn = tg.closest<HTMLElement>('[data-pulse-filter]');
    if (pfBtn) {
      const pf = pfBtn.dataset.pulseFilter as PulseFilter | undefined;
      if (pf && (this.loaded?.spoilers || (pf !== 'underground' && pf !== 'agendas'))) {
        this.pulseFilter = pf;
        this.draw();
      }
      return;
    }
    for (const pop of this.el.querySelectorAll<HTMLDetailsElement>('.cg-popup[open]')) if (!pop.contains(tg)) pop.open = false;
    const b = tg.closest<HTMLElement>('[data-mode],[data-act],[data-scope],[data-index],[data-related]');
    const act = b?.dataset.act;
    if (act === 'jump-floor') {
      const fl = Number(b?.dataset.floor);
      if (Number.isFinite(fl)) this.onJumpFloor?.(fl);
      return;
    }
    if (act === 'open-atlas') { this.onOpenAtlas?.(); return; }
    if (act === 'open-atlas-aliases') { this.onOpenAtlas?.({ view: 'aliases' }); return; }
    if (act === 'open-checkup') { this.onOpenCheckup?.(); return; }
    if (act === 'pulse-evolve') {
      if (!this.livingWorld || this.pulseBusy || (b as HTMLButtonElement | null)?.disabled) return;
      const cur = (() => { try { return this.livingWorld!.read(!!this.loaded?.spoilers); } catch { return null; } })();
      if (!cur || cur.mode === 'off' || cur.nsfwMode || cur.busy) return;
      this.pulseBusy = true;
      this.pulseError = '';
      this.keepView = true;
      this.renderPanel();
      void this.livingWorld.evolveNow()
        .then((res) => {
          this.pulseError = res && res.ok ? '' : this.formatEvolveError(res?.reason);
        })
        .catch((e) => {
          this.pulseError = tf('lwEvolveFailed', { r: (e as Error)?.message || String(e) });
        })
        .finally(() => {
          this.pulseBusy = false;
          this.keepView = true;
          this.refresh();
        });
      return;
    }
    if (act === 'pulse-read-all') {
      if (!this.livingWorld) return;
      if (b) (b as HTMLButtonElement).disabled = true;
      void this.livingWorld.markRead('all')
        .catch((e) => { this.pulseError = (e as Error)?.message || String(e); })
        .finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (act === 'pulse-watch') {
      const id = b?.dataset.pulseId || b?.closest<HTMLElement>('[data-pulse-id]')?.dataset.pulseId || '';
      if (!id || !this.livingWorld) return;
      if (b) (b as HTMLButtonElement).disabled = true;
      void this.livingWorld.toggleWatch(id)
        .catch((e) => { this.pulseError = (e as Error)?.message || String(e); })
        .finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (act === 'toggle-spoiler-mask') {
      const maskKey = b?.dataset.maskKey || '';
      if (!maskKey) return;
      const isRevealed = this.revealedSpoilers.has(maskKey);
      const selText = typeof window !== 'undefined' && typeof window.getSelection === 'function'
        ? (window.getSelection()?.toString() || '')
        : '';
      if (isRevealed && selText && !tg.closest('.cg-spoiler-rehide')) return;
      this.toggleSpoilerMask(maskKey);
      return;
    }
    if (act === 'pulse-dismiss') {
      const id = b?.dataset.pulseId || b?.closest<HTMLElement>('[data-pulse-id]')?.dataset.pulseId || '';
      if (!id || !this.livingWorld?.dismiss) return;
      if (b) (b as HTMLButtonElement).disabled = true;
      void this.livingWorld.dismiss(id)
        .catch((e) => { this.pulseError = (e as Error)?.message || String(e); })
        .finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (act === 'pulse-read') {
      const id = b?.dataset.pulseId || b?.closest<HTMLElement>('[data-pulse-id]')?.dataset.pulseId || '';
      if (!id || !this.livingWorld) return;
      if (b) (b as HTMLButtonElement).disabled = true;
      void this.livingWorld.markRead(id)
        .catch((e) => { this.pulseError = (e as Error)?.message || String(e); })
        .finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (act === 'pulse-jump') {
      const tick = Number(b?.dataset.tick);
      const title = b?.dataset.title || '';
      if (Number.isFinite(tick) && this.livingWorld?.onJumpToTick) {
        this.livingWorld.onJumpToTick(tick, tf('lwJumpDesc', { title }), t('leapPulseTitle'));
      }
      return;
    }
    if (act === 'net-paged' || act === 'net-show-all') {
      const wantAll = act === 'net-show-all';
      if (this.netSettings.showAll !== wantAll) {
        this.netSettings.showAll = wantAll;
        this.netSettings.page = 0;
        this.selected = null;
        this.selectedVertex = -1;
        this.focusedVertex = false;
        this.renderPanel();
      }
      return;
    }
    if(act==='overview-now'){if(this.searchTimer){clearTimeout(this.searchTimer);this.searchTimer=null;}this.overview?.now();return;}
    if(act==='compare-more'&&this.comparing&&this.loaded?.pack&&this.loaded?.current){
      this.compareLimit+=60;
      const canvas=this.el.querySelector<HTMLElement>('.cg-canvas');
      const prevTop=canvas?.querySelector<HTMLElement>('.cg-comparison')?.scrollTop||0;
      if(canvas){
        canvas.innerHTML=compareLines(this.loaded.pack,this.loaded.current,this.filter.q,this.compareLimit);
        const next=canvas.querySelector<HTMLElement>('.cg-comparison');
        if(next)next.scrollTop=prevTop;
      }
      return;
    }
    if(act==='alignment-toggle'&&this.comparing){
      this.aligned=!this.aligned;
      this.renderPanel();return;
    }
    const vertex = tg.closest<HTMLElement>('[data-vertex]');
    if (vertex) {
      if (!this.dragged || vertex.tagName === 'BUTTON') {
        const idx = Number(vertex.dataset.vertex);
        this.openVertex(idx);
        if (vertex.tagName === 'BUTTON' || vertex.closest('.cg-detail')) this.centerVertex(idx);
      }
      return;
    }
    if (act === 'toggle-community-color') {
      this.netSettings.colorByCommunity = !this.netSettings.colorByCommunity;
      this.renderPanel();
      return;
    }
    if (act === 'faction-filter') {
      const f = b?.dataset.filter;
      if (f === 'all' || f === 'conflict' || f === 'bridges') {
        if (this.factionsFilter !== f) {
          this.factionsFilter = f;
          this.draw();
        }
      }
      return;
    }
    if (act === 'faction-enable-canon-base') {
      this.includeCanonBase = true;
      this.relations = undefined;
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.resetView();
      this.renderPanel();
      return;
    }
    if (act === 'faction-open-person') {
      this.openPersonDetail(b?.dataset.entityId || '', b?.dataset.entityName || '');
      return;
    }
    if (act === 'faction-locate-person') {
      this.locatePersonInNetwork(b?.dataset.entityId || '', b?.dataset.entityName || '');
      return;
    }
    if (act === 'faction-focus-community') {
      this.focusCommunityInNetwork(b?.dataset.communityId || '');
      return;
    }
    if (act === 'clear-community-focus') {
      if (this.focusedCommunityId) {
        this.focusedCommunityId = '';
        this.renderPanel();
      }
      return;
    }
    if (act === 'factions' && this.panel === 'relations' && this.getCommunities) {
      if (!this.factionsView) {
        this.factionsView = true;
        this.focusedCommunityId = '';
        this.resetView();
        this.renderPanel();
      }
      return;
    }
    if (act === 'web' || act === 'classic') {
      if (this.panel==='map') {
        this.temporal=act==='classic';
        this.saveView?.({ temporal: act==='classic' });
      } else {
        this.factionsView = false;
        this.table=act==='classic';
        if (act === 'classic') this.focusedCommunityId = '';
        this.saveView?.({ table: act==='classic' });
      }
      this.resetView();
      this.renderPanel();
      return;
    }
    if (act === 'layers') {
      if (this.el.clientWidth<=1030 && this.netSettings.fold && this.el.querySelector('.cg-detail:not([hidden])')) this.closeDetail();
      this.toggleLayers();
      return;
    }
    if (act === 'net-focus') { this.toggleFocus(); return; }
    if (act === 'net-center') {
      const v = this.network?.nodes[Number(b?.dataset.at)];
      if (!v) return;
      this.netSettings.anchor=v.id;
      this.netSettings.page=0;
      this.selected=null;
      this.draw();
      const net=this.network as Network | undefined;
      if(net) {
        const nextIdx = net.nodes.findIndex(x=>x.id===v.id);
        this.selectedVertex = nextIdx;
        this.markVertex(nextIdx);
        if (nextIdx >= 0 && net.largeGraph) this.centerVertex(nextIdx);
      }
      return;
    }
    if (act === 'net-prev' || act === 'net-next' || act === 'all-layers') {
      if (act==='all-layers') this.netSettings.hidden.clear();
      else this.netSettings.page+=act==='net-next'?1:-1;
      this.selected=null;
      this.draw();
      return;
    }
    if(act==='compare'){
      this.aligned=true;this.comparing=true;this.compareView='auto';this.includeGuesses=false;this.mode='current';this.panel='overview';this.factionsView=false;this.focusedCommunityId='';this.filter=defaultFilter();
      this.resetView();this.renderPanel();return;
    }
    if(this.comparing && (act==='list'||act==='map'||act==='overview')){
      this.panel=act;
      this.resetView();this.renderPanel();return;
    }
    if(this.comparing&&(b?.dataset.mode||['members','nature','relations','pulses'].includes(act||''))){
      this.comparing=false;
      if (act === 'pulses' && this.data.current) this.mode = 'current';
      this.resetView();
    }
    if (b?.dataset.mode) {
      this.mode = b.dataset.mode as 'pack' | 'current';
      if (!['relations', 'nature', 'members'].includes(this.panel) && !(this.panel === 'pulses' && this.mode === 'current')) this.panel = this.lastEvents;
      if (this.panel !== 'relations') this.factionsView = false;
      this.focusedCommunityId = '';
      this.cachedOverview = null;
      this.overviewLoaded = false;
      this.netSettings.showAll = false;
      this.resetView();
      this.filter = defaultFilter();
      this.renderPanel();
      return;
    }
    if (act === 'close') { this.toggle(false); return; }
    if (act === 'back') { this.closeDetail(); return; }
    if (act === 'preview-exit') { this.onPreviewEnd?.(); this.refresh(); return; }
    if (act === 'overview'||act === 'list' || act === 'map' || act === 'pulses' || act === 'members' || act === 'nature' || act === 'relations') {
      const wasEvents = this.events;
      if ((this.events || act==='relations' || act==='pulses') && this.panel === act) return;
      if (act === 'pulses' && this.data.current) this.mode = 'current';
      this.panel = act === this.panel ? this.lastEvents : act;
      if (this.panel !== 'relations') this.factionsView = false;
      this.focusedCommunityId = '';
      if (this.panel==='overview'||this.panel==='list'||this.panel==='map') this.lastEvents = this.panel;
      if (!wasEvents || !this.events) { this.filter.q = ''; this.resetView(); }
      if (this.diagram) {
        const anchor = this.selected;
        this.netSettings.showAll = false;
        this.resetView();
        if (anchor && this.panel==='map') this.netSettings.anchor='event:'+anchor;
      }
      if (this.narrow()) this.selected = null;
      this.renderPanel();
      return;
    }
    if (b?.dataset.scope || act === 'reset' || act === 'now') {
      this.resetView();
      if (b?.dataset.scope) this.filter.view = b.dataset.scope as View;
      else this.filter = defaultFilter();
      this.renderPanel();
      return;
    }
    if (act === 'prev-page' || act === 'next-page') {
      this.relationPage += act === 'prev-page' ? -1 : 1;
      this.draw();
      return;
    }
    if (act === 'earlier' || act === 'later') {
      const stream = this.el.querySelector<HTMLElement>('.cg-stream')!;
      const top = stream.scrollTop, height = stream.scrollHeight;
      if (act === 'earlier') this.start = Math.max(0,this.start-80);
      else this.end = Math.min(this.end+80,this.list!.nodes.length);
      this.fillStream(this.start,true);
      stream.scrollTop = top + (act === 'earlier' ? stream.scrollHeight-height : 0);
      return;
    }
    if (b?.dataset.index && this.list) { this.select(this.list.nodes[Number(b.dataset.index)].id, true); return; }
    if (b?.dataset.related) {
      const id = b.dataset.related;
      const i = this.list?.nodes.findIndex(n=>n.id===id) ?? -1;
      if (i >= 0) this.fillStream(i);
      if (this.network) {
        const index = this.network.nodes.findIndex(n=>n.event===id);
        if(index >= 0) this.openVertex(index);
        else {
          this.netSettings.anchor='event:'+id;
          this.netSettings.page=0;
          this.draw();
          this.openVertex(0);
        }
      } else {
        if (
          this.comparing &&
          this.panel === 'map' &&
          this.resolvedCompareView !== 'order-flow' &&
          this.compareBalance !== 'union' &&
          !this.filter.q.trim() &&
          this.compareSourceTracks &&
          !this.filtered?.nodes.some((n) => n.id === id)
        ) {
          const basePlan = this.ensureCompareBasePlan();
          const nextExpand = basePlan
            ? computeExpandWindow(this.compareSourceTracks, this.compareBalance, id, basePlan)
            : null;
          if (nextExpand) {
            this.compareExpand = nextExpand;
            this.selectedCluster = null;
            this.selected = id;
            this.pendingCompareFocusId = id;
            this.draw();
            return;
          }
        }
        this.selectedCluster = null;
        this.select(id, true);
        this.mapControl?.('selected');
      }
      return;
    }
    if (act === 'fit' || act === 'in' || act === 'out') { this.mapControl?.(act); return; }
    if (b?.dataset.act === 'digest' || b?.dataset.act === 'undigest') {
      (b as HTMLButtonElement).disabled = true;
      if (b.dataset.act === 'digest') b.textContent = t('digestBusy');
      void this.onEventAction(b.dataset.act, '').finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (b?.dataset.act === 'linkopen') {
      const id = b.dataset.id!;
      const box = this.el.querySelector('.cg-linkpick') as HTMLElement | null;
      if (!box) return;
      if (box.innerHTML) { box.innerHTML = ''; return; }
      const cands = this.linkCandidates(id);
      box.innerHTML = cands.length
        ? `<div class="cg-linkhint">${esc(t('linkPick'))}</div>` + cands.map((c) => `<label class="cg-linkrow"><input type="checkbox" value="${esc(c.id)}"> <span class="cg-linkwhen">${esc(c.when)}</span> ${esc(c.title)}</label>`).join('') +
          `<div class="cg-linkbtns"><button class="menu_button" data-act="link-occurred" data-id="${esc(id)}" title="${esc(t('linkOccurredTip'))}">${t('linkOccurred')}</button><button class="menu_button" data-act="link-diverged" data-id="${esc(id)}" title="${esc(t('linkDivergedTip'))}">${t('linkDiverged')}</button></div>`
        : `<div class="cg-linkhint">${esc(t('linkNone'))}</div>`;
      return;
    }
    if (b && (b.dataset.act === 'link-occurred' || b.dataset.act === 'link-diverged')) {
      const ids = [...this.el.querySelectorAll('.cg-linkpick input:checked')].map((x) => (x as HTMLInputElement).value);
      if (!ids.length) { const h = this.el.querySelector('.cg-linkhint') as HTMLElement | null; if (h) h.textContent = t('linkPickFirst'); return; }
      (b as HTMLButtonElement).disabled = true;
      b.textContent = '…';
      void this.onEventAction(b.dataset.act as 'link-occurred' | 'link-diverged', b.dataset.id!, ids).finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (b?.dataset.act === 'focus') {
      (b as HTMLButtonElement).disabled = true;
      void this.onEventAction('focus', b.dataset.id!).finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (b && (b.dataset.act === 'force' || b.dataset.act === 'unforce' || b.dataset.act === 'reanalyze' || b.dataset.act === 'conclude')) {
      const id = b.dataset.id!, act = b.dataset.act;
      // two clicks: the first arms the button (no browser dialog), the second acts
      if (this.armed !== act + ':' + id) { this.armed = act + ':' + id; b.textContent = act === 'force' ? t('forceConfirm') : act === 'reanalyze' ? t('reanalyzeConfirm') : act === 'conclude' ? t('concludeConfirm') : t('unforceConfirm'); return; }
      this.armed = null;
      (b as HTMLButtonElement).disabled = true;
      b.textContent = '…';
      const members = act === 'reanalyze' ? this.data.current?.nodes.find((x) => x.id === id)?.members : undefined;
      void this.onEventAction(act as 'force' | 'unforce' | 'reanalyze' | 'conclude', id, members).finally(() => { this.keepView = true; this.refresh(); });
      return;
    }
    if (tg.closest('.cn-svg') && !this.dragged) { this.closeDetail(); return; }
    const node = tg.closest('.cg-node') as SVGGElement | null;
    if (node && !this.dragged) {
      const id = node.dataset.id!;
      if (this.comparing && this.panel === 'map' && this.resolvedCompareView !== 'order-flow') {
        this.handleCompareNodeClick(id);
        return;
      }
      this.select(id, true);
      if(this.comparing)this.mapControl?.(node.classList.contains('cg-paired')?'selected':'clear-pair');
      else if(this.orderFlowTop)this.mapControl?.('sync-focus');
      return;
    }
    if (tg.closest('.cg-far') && !this.dragged) this.zoomTo(ev as MouseEvent);
  }

  /** Zoomed far out: zoom in on the box under the pointer (1:1) and select it. */
  private zoomTo(e: MouseEvent) {
    const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
    if (!svg || !this.GL) return;
    const r = svg.getBoundingClientRect();
    const px = this.vb.x + ((e.clientX - r.left) / r.width) * this.vb.w, py = this.vb.y + ((e.clientY - r.top) / r.height) * this.vb.h;
    const tol = (this.vb.w / r.width) * 3;
    const hit = this.GL.L.placed.find((n) => px >= n.x - tol && px <= n.x + n.w + tol && py >= n.y && py <= n.y + (n.h ?? NODE_H));
    const cw = r.width, ch = r.height;
    this.vb = { x: Math.max(0, px - cw / 2), y: Math.max(0, py - ch / 2), w: cw, h: ch };
    svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
    this.scheduleRedraw();
    if (hit) this.select(hit.id, true);
  }

  /** Marks the selected box and its links (again after a redraw of the window). */
  private highlight(id: string) {
    this.el.querySelectorAll('.cg-node.cg-sel').forEach((x) => x.classList.remove('cg-sel'));
    this.el.querySelectorAll('.cg-edge.cg-hl').forEach((x) => x.classList.remove('cg-hl'));
    const safe = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&');
    this.el.querySelector(`.cg-node[data-id="${safe}"]`)?.classList.add('cg-sel');
    this.el.querySelectorAll(`.cg-edge[data-from="${safe}"], .cg-edge[data-to="${safe}"]`).forEach((x) => x.classList.add('cg-hl'));
  }

  private select(id: string, interactive = false) {
    const g = this.filtered;
    const n = g?.nodes.find((x) => x.id === id);
    if (!g || !n) return;
    this.selected = id;
    const rank=n.projection?.rank??(n.paired?.length?g.nodes.find(x=>x.id===n.paired![0])?.projection?.rank:undefined);
    this.story?.focus(rank);
    this.armed = null;
    this.highlight(id);
    this.el.querySelectorAll('.cg-event[aria-pressed="true"]').forEach(x=>x.setAttribute('aria-pressed','false'));
    const i = this.list?.nodes.indexOf(n);
    this.el.querySelector(`.cg-event[data-index="${i}"]`)?.setAttribute('aria-pressed','true');
    const isOrderNode = id.startsWith('order:');
    const orderDetailsHtml = isOrderNode && this.loaded?.pack && this.orderFlowTop
      ? orderFlowDetails(this.loaded.pack, this.orderFlowTop, id)
      : '';
    const relation = (other: string, kind: string) => {
      const item = g.nodes.find(x => x.id === other);
      if (!item) return '';
      // Ranked neighbours already appear in the scene navigator with their provenance.
      if(this.story&&n.projection?.rank&&item.projection?.rank&&kind==='enables')return '';
      const label = ['enables','motivates','precedes','related','cause'].includes(kind) ? t('g_rel_'+kind) : kind;
      return `<button data-related="${esc(other)}"><span>${esc(label)}</span>${esc(item.masked ? t('wlHidden') : item.title)}<b>›</b></button>`;
    };
    const ins = orderDetailsHtml ? [] : g.edges.filter((e) => e.to === id).map((e) => relation(e.from,e.kind)).filter(Boolean);
    const outs = orderDetailsHtml ? [] : g.edges.filter((e) => e.from === id).map((e) => relation(e.to,e.kind)).filter(Boolean);
    const phaseLabel = n.orderPhase ? ({ before: '起点前', done: '已推进', next: '下一幕', pending: '待推进' }[n.orderPhase]) : '';
    const primaryBadge = n.projection
      ? `<span class="cg-key ${n.projection.kind === 'guess' ? 'cg-key-guess' : 'cg-c-' + n.lane}">${esc(n.projection.label)}</span>`
      : `<span class="cg-key cg-c-${n.lane}">${phaseLabel || laneLabel(n.lane)}</span>`;
    const phaseBadge = n.projection && phaseLabel ? `<span class="cg-key cg-c-FREE">${phaseLabel}</span>` : '';
    const epBadgesHtml = !n.masked && n.epistemicBadges?.length ? n.epistemicBadges.map((b) => `<span class="cg-key cg-ep-tag">${esc(b)}</span>`).join('') : '';
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    if (detail.hidden) this.lastScroll = this.el.querySelector('.cg-stream')?.scrollTop || 0;
    detail.hidden = false;
    detail.innerHTML = `
      <div class="cg-detailbar"><button data-act="back">‹ ${t('wlBack')}</button><b>${this.comparing ? (id.startsWith('play:')?'本局经历':isOrderNode?'原作顺位':'原作参考')+' · ':isOrderNode?'原作顺位 · ':''}${t('wlDetail')}</b></div>
      <h3>${esc(n.title)}</h3>
      <div class="cg-badges">${primaryBadge}${phaseBadge}${n.status && n.status !== 'runtime' ? `<span class="cg-key cg-s-${n.status}">${statusLabel(n.status)}</span>` : ''}${epBadgesHtml}</div>
      <div class="cg-when">${esc(n.masked ? n.short : n.when)}${n.floor !== undefined ? ` · <span class="cg-floor-tag">第 #${n.floor} 层</span>` : ''}</div>
      ${n.floor !== undefined && this.onJumpFloor ? `<button type="button" class="menu_button cg-jump-floor" data-act="jump-floor" data-floor="${n.floor}">定位聊天楼层 #${n.floor} ›</button>` : ''}
      ${pairDetails(g,n)}
      ${n.required ? `<div class="cg-req"><b>${t('g_required')}</b>${esc(n.required)}</div>` : ''}
      ${n.account && !n.masked ? `<section class="cg-account"><b>${t('wlActual')}</b><p>${esc(n.account)}</p></section>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.masked ? `<section class="cg-original"><b>${t('wlOriginal')}</b><p>${esc(n.summary)}</p></section>` : `<p style="white-space:pre-line">${esc(n.summary)}</p>`}
      ${this.acts() && (n.lane === 'SOFT' || n.lane === 'FREE') && (n.status === 'future' || n.status === 'pending') ? `<button class="menu_button cg-focus${n.focused ? ' active' : ''}" data-act="focus" data-id="${esc(n.id)}" title="${esc(t('focusTip'))}">${n.focused ? t('unfocus') : t('focus')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && n.status !== 'occurred' && n.status !== 'diverged' ? `<button class="menu_button cg-force" data-act="force" data-id="${esc(n.id)}">${t('force')}</button>` : ''}
      ${this.acts() && n.forced ? `<button class="menu_button cg-unforce" data-act="unforce" data-id="${esc(n.id)}">${n.concluded ? t('unconclude') : n.linked ? t('unlink') : t('unforce')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.forced && (n.inProgress || n.status === 'pending' || n.status === 'unresolved') ? `<button class="menu_button cg-conclude" data-act="conclude" data-id="${esc(n.id)}" title="${esc(t('concludeTip'))}">${t('conclude')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.forced ? `<button class="menu_button cg-linkopen" data-act="linkopen" data-id="${esc(n.id)}" title="${esc(t('linkTip'))}">${t('link')}</button><div class="cg-linkpick"></div>` : ''}
      ${this.acts() && n.reanalyzable && !n.forced ? `<button class="menu_button cg-reanalyze" data-act="reanalyze" data-id="${esc(n.id)}" title="${esc(t(n.members ? 'reanalyzeOccTip' : 'reanalyzeTip'))}">${t('reanalyze')}</button>` : ''}
      ${(n.detail || []).filter(x=>!n.account || x !== t('g_account') + n.account).map((x) => `<div class="cg-line">${esc(x)}</div>`).join('')}
      ${orderDetailsHtml}
      ${this.story&&n.projection?.rank?this.story.neighbours(n.projection.rank):''}
      ${ins.length ? `<div class="cg-rel"><b>${t('wlEarlier')}</b>${ins.join('')}</div>` : ''}
      ${outs.length ? `<div class="cg-rel"><b>${t('wlLater')}</b>${outs.join('')}</div>` : ''}`;
    detail.scrollTop = 0;
    if (interactive && this.narrow()) detail.querySelector('button')?.focus({preventScroll:true});
  }
}
