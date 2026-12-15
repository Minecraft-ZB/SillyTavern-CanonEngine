// History graph views: the pack's canonical graph and the current playthrough's actual history.
// Pure SVG (no external libraries). Layout: a real time axis left→right (each box spans its event's
// start to end), swim lanes by classification (HARD / SOFT / FREE / 本局事件), greedy row packing inside lanes.
import type { RelationshipMap, RelationshipScope } from '../runtime/relationship-map';
import { makeNetwork, relationEvidence, layoutNetwork, networkHtml, netDefaults, netDetails, updateNetwork, type Reference, type Network } from './network';
import type { LoadedPack } from '../domain/pack';
import type { WorldState } from '../domain/reducer';
import { formatTick, formatStoryTime, occurrenceTime } from '../domain/time';
import { localTime } from '../domain/frames';
import { summaryLines } from '../domain/summary';
import { sceneRoot, segmentSceneChain, uniq } from '../domain/util';
import { defaultFilter, filteredGraph, orderedEvents, dayLabel, eventTime, views, allLanes as LANES, type View } from './worldline';
import { getLang, t } from './i18n';
import { deltaText } from '../domain/delta';
import type { FactDelta } from '../domain/types';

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
  when: string;
  short?: string;
  summary: string;
  /** What happened in play, distinct from the original pack summary. */
  account?: string;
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
}
export interface GEdge { from: string; to: string; kind: string; note?: string }
export interface GraphData {
  nodes: GNode[]; edges: GEdge[]; nowTick: number | null; arcs: { id: string; title: string }[]; origin?: { y: number; m: number; d: number } | null;
  /** Time frames (packs that have them): the frames for the legend, and the scene's frame now (current view). */
  frames?: { list: { id: string; name: string; idx: number }[]; now?: { id: string; name: string; local: string | null; main: boolean } | null };
}

const ORIGIN_KEYS = new Set(['player', 'gm', 'canon', 'offscreen', 'bootstrap', 'intervention']);
const originLabel = (o: string) => (ORIGIN_KEYS.has(o) ? t(`g_origin_${o}`) : o);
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

function sceneRefs(L: LoadedPack, s: WorldState, occurrences: {actors: string[]; affected: string[]; locations: string[]}[]) {
  return references(L,s,[[occurrences.flatMap(x=>x.locations),'At'],[occurrences.flatMap(x=>x.actors),'Actor'],[occurrences.flatMap(x=>x.affected),'Affected']]);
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

/** Current playthrough (Graph B): canon statuses + runtime occurrences with actual causal links. */
export function currentGraph(L: LoadedPack, s: WorldState, origin: { y: number; m: number; d: number } | null, spoilers: boolean, digest: { id: string; title: string; summary: string; members: string[] }[] = []): GraphData {
  const now = s.clock.lo;
  const g = packGraph(L, origin);
  const occByPack = new Map<string, string[]>();
  for (const o of s.occurrences.values()) if (o.packEventId) occByPack.set(o.packEventId, [...(occByPack.get(o.packEventId) || []), o.occurrenceId]);
  for (const n of g.nodes) {
    const d = s.dispositions.get(n.id);
    const ti = L.timeIndex.find((x) => x.id === n.id);
    if (d) n.status = d.disposition;
    else if (!ti) n.status = 'unscheduled';
    else if (ti.lo > now) n.status = 'future';
    else if (ti.hi >= now) n.status = 'pending';
    else n.status = 'unresolved';
    if (d) {
      const occ = d.occurrenceId ? s.occurrences.get(d.occurrenceId) : undefined;
      const actual = occ?.outcome.length ? [t('g_actualOutcome') + occ.outcome.map((x) => (x.op === 'unset' ? `${name(L, x.entity_id, s)}.${x.predicate} ${t('g_unknownValue')}` : deltaText(x, (id) => name(L, id, s)))).join(t('g_semi'))] : [];
      if (occ?.account) n.account = occ.account;
      if (occ) n.refs = sceneRefs(L,s,[occ]);
      else if (d.disposition !== 'occurred') n.refs = [];
      if (occ?.origin === 'intervention') n.forced = true;
      if (occ?.linkedFrom?.length) n.linked = true;
      if (/^concluded by the player/.test(d.reason || '')) { n.concluded = true; n.forced = true; }
      // after story: what the story showed of it after it closed, not yet merged into the result (重新分析 merges it)
      const merged = new Set(occ?.linkedFrom || []);
      const after = [...s.occurrences.values()].filter((o) => o.afterOf === n.id && !merged.has(o.occurrenceId)).sort((a, b) => a.time.lo - b.time.lo);
      if (after.length) n.afterStory = after.length;
      n.detail = [t('g_status') + statusLabel(n.status), ...(occ ? [t('g_account') + occ.account, t('g_source') + originLabel(occ.origin)] : []), ...actual, ...after.map((o) => tf('g_after', { t: formatTick(o.time.lo, origin) }) + o.account), ...(n.detail || [])];
    } else {
      // shown under way in play, result not settled yet: judged when it ends
      const beats = [...s.occurrences.values()].filter((o) => o.inProgressOf === n.id).sort((a, b) => a.time.lo - b.time.lo);
      if (beats.length) { n.inProgress = true; n.refs = sceneRefs(L,s,beats); }
      n.detail = [t('g_status') + (beats.length ? t('g_underWay') : statusLabel(n.status)), ...beats.map((o) => t('g_soFar') + o.account), ...(n.detail || [])];
    }
    if (!spoilers && (n.status === 'future' || n.status === 'pending')) {
      n.masked = true;
      n.refs = [];
      n.title = n.lane === 'HARD' ? t('g_hardHidden') : '？？？';
      n.summary = t('g_futureHidden');
      n.required = n.lane === 'HARD' ? t('g_hidden') : null;
      n.detail = [t('g_status') + statusLabel(n.status)];
      n.frame = undefined;
    }
  }
  // runtime occurrences (actual play) that are not a canon event's own record; a scene chain
  // (occurrences that continue one another) is shown as one box
  // 整理本局事件: events in a digest episode are drawn as that episode's box
  const digestOf = new Map<string, (typeof digest)[number]>();
  for (const dg of digest) for (const m of dg.members) if (s.occurrences.has(m)) digestOf.set(m, dg);
  const chains = new Map<string, Array<typeof s.occurrences extends Map<string, infer V> ? V : never>>();
  for (const o of s.occurrences.values()) {
    if (o.packEventId || digestOf.has(o.occurrenceId)) continue;
    const root = sceneRoot(s.occurrences, o.occurrenceId);
    chains.set(root, [...(chains.get(root) || []), o]);
  }
  const outcomeText = (o: { outcome: FactDelta[] }) => o.outcome.map((d) => (d.op === 'unset' ? `${name(L, d.entity_id, s)}.${d.predicate} ${t('g_unknownValue')}` : deltaText(d, (id) => name(L, id, s))));
  const segments: [string, typeof s.occurrences extends Map<string, infer V> ? V[] : never, (typeof digest)[number]?][] = [];
  for (const [root, ms] of chains) {
    ms.sort((a, b) => a.time.lo - b.time.lo);
    segmentSceneChain(ms).forEach((seg, i) => segments.push([i === 0 ? root : seg[0].occurrenceId, seg]));
  }
  for (const dg of digest) {
    const ms = dg.members.map((m) => s.occurrences.get(m)!).filter((o) => o && digestOf.get(o.occurrenceId) === dg).sort((a, b) => a.time.lo - b.time.lo);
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
    g.nodes.push({
      id: root, title: dg ? dg.title + tf('g_parts', { n: members.length }) : members.length > 1 ? first.title + tf('g_parts', { n: members.length }) : first.title, lane: 'RUNTIME', tick: lo, tickHi: hi, when, short: shortRange(lo, hi, origin),
      summary: dg ? `${dg.summary}\n\n${members.map((m) => `· ${formatTick(m.time.lo, origin).split(' ')[1]} ${m.title}`).join('\n')}` : members.length > 1 ? members.map((m) => `${m.title}：${m.account}`).join('\n') : first.account,
      refs: sceneRefs(L,s,members),
      status: 'runtime', origin: first.origin, members: members.map((m) => m.occurrenceId),
      detail: [t('g_source') + uniq(members.map((m) => originLabel(m.origin))).join(t('g_sep')), ...(members.length > 1 && !dg ? [t('g_sameScene') + members.map((m) => `${formatTick(m.time.lo, origin).split(' ')[1]} ${m.title}`).join(' → ')] : []), ...(outcomes.length ? [t('g_actualOutcome') + outcomes.join(t('g_semi'))] : [])],
    });
  }
  // actual causal links (occurrence -> occurrence), mapped onto canon nodes / scene boxes where applicable
  const nodeOf = (occId: string) => { const o = s.occurrences.get(occId); return o?.packEventId || boxOf.get(occId) || sceneRoot(s.occurrences, occId); };
  const edgeSeen = new Set<string>();
  for (const o of s.occurrences.values()) for (const c of o.causes) {
    const from = nodeOf(c), to = nodeOf(o.occurrenceId);
    if (from === to || edgeSeen.has(`${from}>${to}`)) continue;
    edgeSeen.add(`${from}>${to}`);
    g.edges.push({ from, to, kind: 'cause', note: t('g_actualCause') });
  }
  if (!spoilers) {
    const hidden = new Set(g.nodes.filter((n) => n.masked && n.lane !== 'HARD').map((n) => n.id));
    g.nodes = g.nodes.filter((n) => !hidden.has(n.id));
    g.edges = g.edges.filter((e) => !hidden.has(e.from) && !hidden.has(e.to));
  }
  g.nowTick = now;
  void occByPack;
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
const NODE_H = 46, ROW_GAP = 10, LANE_PAD = 28, AXIS_H = 40, LEFT = 92, MIN_BAR = 10, UNK_W = 168;
const laneLabel = (l: string) => t(`g_lane_${l}`);
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (mo: number) => (getLang() === 'en' ? MONTHS_EN[mo - 1] : t('g_month').replace('{m}', String(mo)));

interface Placed extends GNode { x: number; y: number; w: number; inside: boolean; title2: string; sub2: string }

/** Pixels between two adjacent boundaries `dt` minutes apart. */
const gapPx = (dt: number) => (dt <= 0 ? 0 : 10 + 26 * Math.log2(1 + dt / 60));
const textW = (s: string, px: number) => [...s].reduce((a, c) => a + (/[\u0000-ÿ]/.test(c) ? px * 0.56 : px), 0);

export function timeScale(ticks: number[], x0: number): { x: (t: number) => number; end: number } {
  const bps = [...new Set(ticks.filter(Number.isFinite))].sort((a, b) => a - b);
  const xs: number[] = [];
  let x = x0;
  bps.forEach((t, i) => { if (i) x += gapPx(t - bps[i - 1]); xs.push(x); });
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

export function layout(g: GraphData): { placed: Placed[]; width: number; height: number; laneY: Record<string, [number, number]>; ticks: { x: number; label: string; major: boolean }[]; nowX: number | null; axisStart: number } {
  // events at the same time (several of one day whose order alone is known) are stacked in the order they come in —
  // the pack's order, which the nodes keep — never by title (live: "其中第 5/8 件" drawn above 4/8, 3/8, 6/8 …)
  const seq = new Map(g.nodes.map((n, i) => [n.id, i]));
  const sorted = [...g.nodes].sort((a, b) => a.tick - b.tick || (a.tickHi ?? a.tick) - (b.tickHi ?? b.tick) || LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || seq.get(a.id)! - seq.get(b.id)!);
  const unknown = sorted.filter((n) => !Number.isFinite(n.tick));
  // undated background events sit in their own column left of the axis
  const unkRows = Math.max(...LANES.map((l) => unknown.filter((n) => n.lane === l).length), 0);
  const axisStart = LEFT + (unknown.length ? UNK_W + 40 : 0);
  const bounds = sorted.filter((n) => Number.isFinite(n.tick)).flatMap((n) => [n.tick, n.tickHi ?? n.tick]);
  if (g.nowTick !== null) bounds.push(g.nowTick);
  const sc = timeScale(bounds, axisStart + 10);
  const rowsByLane: Record<string, number[]> = { HARD: [], SOFT: [], FREE: [], RUNTIME: [] };
  const geo = new Map<string, { x: number; w: number; row: number; inside: boolean; title2: string; sub2: string }>();
  const unkIdx: Record<string, number> = { HARD: 0, SOFT: 0, FREE: 0, RUNTIME: 0 };
  for (const n of sorted) {
    const subRaw = n.sub || n.short || n.when.split(' · ')[0];
    if (!Number.isFinite(n.tick)) {
      const row = unkIdx[n.lane]++;
      geo.set(n.id, { x: LEFT, w: UNK_W, row, inside: true, title2: clip(n.title, 13), sub2: clip(subRaw, 26) });
      continue;
    }
    const x = sc.x(n.tick);
    const w = Math.max(MIN_BAR, sc.x(n.tickHi ?? n.tick) - x);
    const title2 = clip(n.title, 16), sub2 = clip(subRaw, 28);
    const need = Math.max(textW(title2, 12.5), textW(sub2, 10.5)) + 16;
    const inside = w >= need;
    const end = x + w + (inside ? 0 : 6 + need);
    const rows = rowsByLane[n.lane];
    let r = rows.findIndex((e) => e + 8 <= x);
    if (r < 0) { rows.push(0); r = rows.length - 1; }
    rows[r] = end;
    geo.set(n.id, { x, w, row: r, inside, title2, sub2 });
  }
  const laneY: Record<string, [number, number]> = {};
  let y = AXIS_H;
  for (const l of LANES) {
    if (!g.nodes.some((n) => n.lane === l)) { laneY[l] = [y, y]; continue; }
    const rows = Math.max(1, rowsByLane[l].length, unknown.length ? unkIdx[l] : 0);
    laneY[l] = [y, y + LANE_PAD + rows * (NODE_H + ROW_GAP)];
    y = laneY[l][1] + 6;
  }
  void unkRows;
  const placed: Placed[] = sorted.map((n) => { const p = geo.get(n.id)!; return { ...n, x: p.x, w: p.w, inside: p.inside, title2: p.title2, sub2: p.sub2, y: laneY[n.lane][0] + LANE_PAD / 2 + p.row * (NODE_H + ROW_GAP) }; });
  const ticks = axisTicks(g, sc, bounds);
  const nowX = g.nowTick !== null ? sc.x(g.nowTick) : null;
  const width = Math.max(sc.end, ...placed.map((p) => p.x + p.w + (p.inside ? 0 : 6 + textW(p.title2, 12.5) + 16))) + 60;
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

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The part of the graph to draw: a window in layout coordinates, and whether text is drawn (zoomed far out it is
 *  not: thousands of labels too small to read only make panning slow). */
export interface GraphView { x0: number; x1: number; y0: number; y1: number; detail: boolean }
export interface GraphLayout { g: GraphData; mode: 'pack' | 'current'; L: ReturnType<typeof layout>; pos: Map<string, Placed> }

/** Positions of every box (computed once per data change; drawing a window of it is cheap). */
export function graphLayout(g: GraphData, mode: 'pack' | 'current'): GraphLayout {
  // an event in another time frame shows its local time in the box (the axis keeps the main clock)
  const timeText = (n: GNode) => (n.frame ? (n.frame.linked ? `${n.frame.name} ${n.frame.local.split(' ')[0]}` : n.frame.name) : n.short || n.when.split(' · ')[0]);
  const g2 = { ...g, nodes: g.nodes.map((n) => ({ ...n, sub: mode === 'current' && n.status ? `${statusLabel(n.status)} · ${timeText(n)}` : timeText(n) })) };
  const L = layout(g2);
  return { g, mode, L, pos: new Map(L.placed.map((p) => [p.id, p])) };
}

/** The SVG's contents for a window of the layout (everything when no window is given). A very large pack (FGO: 3,747
 *  events, a 2.9 MB SVG) made the browser crawl when every box, label and link was in the page at once. */
export function graphContent(GL: GraphLayout, view?: GraphView | null): string {
  const { g, mode, L, pos } = GL;
  const v = view || { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity, detail: true };
  const boxEnd = (n: Placed) => n.x + n.w + (n.inside || !v.detail ? 0 : 6 + Math.max(textW(n.title2, 12.5), textW(n.sub2, 10.5)) + 12);
  const shown = (n: Placed) => boxEnd(n) >= v.x0 && n.x <= v.x1 && n.y + NODE_H >= v.y0 && n.y <= v.y1;
  const lanes = LANES.filter((l) => L.laneY[l][1] > L.laneY[l][0]).map((l, i) => `<rect x="0" y="${L.laneY[l][0]}" width="${L.width}" height="${L.laneY[l][1] - L.laneY[l][0]}" class="cg-lane cg-lane-${i % 2}"/><text x="${Math.max(8, Math.min(v.x0 + 8, L.width - 120))}" y="${L.laneY[l][0] + 18}" class="cg-lane-label">${laneLabel(l)}</text>`).join('');
  const ticks = L.ticks.filter((tk) => tk.x >= v.x0 - 200 && tk.x <= v.x1).map((tk) => `<line x1="${tk.x}" y1="${AXIS_H - 6}" x2="${tk.x}" y2="${L.height}" class="cg-tick${tk.major ? ' cg-tick-major' : ''}"/><text x="${tk.x + 3}" y="${AXIS_H - 12}" class="cg-tick-label${tk.major ? ' cg-tick-major' : ''}">${esc(tk.label)}</text>`).join('')
    + (L.axisStart > LEFT && v.x0 <= L.axisStart ? `<text x="${LEFT}" y="${AXIS_H - 12}" class="cg-tick-label">${t('g_timeUnknown')}</text><line x1="${L.axisStart - 20}" y1="${AXIS_H - 6}" x2="${L.axisStart - 20}" y2="${L.height}" class="cg-tick cg-tick-major"/>` : '');
  // zoomed far out the links are a tangle too small to follow: boxes only
  const edges = !v.detail ? '' : g.edges.map((e) => {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b) return '';
    // a link is drawn when its span crosses the window
    if (Math.max(a.x + a.w, b.x + b.w) < v.x0 || Math.min(a.x, b.x) > v.x1 || Math.max(a.y, b.y) + NODE_H + 60 < v.y0 || Math.min(a.y, b.y) > v.y1) return '';
    const x1 = a.x + a.w, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    const d = x2 >= x1 ? `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}` : `M${a.x + a.w / 2},${a.y + NODE_H} C${a.x + a.w / 2},${a.y + NODE_H + 60} ${b.x + b.w / 2},${b.y + NODE_H + 60} ${b.x + b.w / 2},${b.y + NODE_H}`;
    return `<path d="${d}" class="cg-edge cg-edge-${esc(e.kind)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" marker-end="url(#cg-arrow-${esc(e.kind)})"><title>${esc(e.kind)}${e.note ? '：' + esc(e.note) : ''}</title></path>`;
  }).join('');
  const clsOf = (n: Placed) => (mode === 'pack' ? `cg-c-${n.lane}` : `cg-c-${n.lane} cg-s-${n.status}`);
  // zoomed far out: one path per kind of box instead of one element per box. In SillyTavern every element added to
  // the page is seen by other observers; 12,000 of them blocked the page for seconds (the same SVG alone painted in a
  // frame). A click there zooms in on the box under the pointer.
  const far = () => {
    const groups = new Map<string, string[]>();
    for (const n of L.placed) if (shown(n)) groups.set(clsOf(n), [...(groups.get(clsOf(n)) || []), `M${n.x.toFixed(1)},${n.y}h${n.w.toFixed(1)}v${NODE_H}h${(-n.w).toFixed(1)}z`]);
    return [...groups].map(([cls, ds]) => `<g class="cg-far ${cls}"><path class="cg-agg" d="${ds.join('')}"/></g>`).join('');
  };
  const nodes = !v.detail ? far() : L.placed.filter(shown).map((n) => {
    const cls = clsOf(n);
    const tx = n.inside ? 8 : n.w + 6;
    const tc = n.inside ? '' : ' cg-out';
    const head = `<g class="cg-node ${cls}${n.inside ? '' : ' cg-narrow'}" data-id="${esc(n.id)}" transform="translate(${n.x},${n.y})"><rect width="${n.w}" height="${NODE_H}" rx="${Math.min(7, n.w / 2)}"/>`
      + (n.frame ? `<rect class="cg-frame cg-frame-${n.frame.idx % 8}" width="${n.w}" height="5" rx="2"/>` : '');
    const tip = `<title>${esc(n.title)} · ${esc(n.when)}${n.frame ? ` · ${esc(n.frame.name)} ${t('g_local')} ${esc(n.frame.local)}` : ''}</title></g>`;
    // a long bar repeats its title so it stays readable wherever it is in view (only the copies near the window)
    const repeats = n.inside && n.w > 1400 ? Array.from({ length: Math.floor((n.w - 400) / 1000) }, (_, k) => 8 + (k + 1) * 1000).filter((x) => n.x + x >= v.x0 - 1000 && n.x + x <= v.x1) : [];
    return head
      + (n.inside ? '' : `<rect class="cg-hit" x="${n.w}" width="${Math.max(textW(n.title2, 12.5), textW(n.sub2, 10.5)) + 12}" height="${NODE_H}"/>`)
      + `<text x="${tx}" y="18" class="cg-node-title${tc}">${esc(n.title2)}</text><text x="${tx}" y="36" class="cg-node-sub${tc}">${esc(n.sub2)}</text>`
      + repeats.map((x) => `<text x="${x}" y="18" class="cg-node-title">${esc(n.title2)}</text>`).join('')
      + tip;
  }).join('');
  const now = L.nowX !== null ? `<line x1="${L.nowX}" y1="0" x2="${L.nowX}" y2="${L.height}" class="cg-now"/><text x="${L.nowX + 4}" y="12" class="cg-now-label">${esc(nowLabel(g))}</text>` : '';
  const markers = ['enables', 'motivates', 'precedes', 'related', 'cause'].map((k) => `<marker id="cg-arrow-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="cg-arrow-${k}"/></marker>`).join('');
  return `<defs>${markers}</defs>${lanes}${ticks}${edges}${nodes}${now}`;
}

export function renderGraphSvg(g: GraphData, mode: 'pack' | 'current', view?: GraphView | null, GL?: GraphLayout): string {
  const lay = GL || graphLayout(g, mode);
  const L = lay.L;
  return `<svg class="cg-svg" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMinYMin meet" data-w="${L.width}" data-h="${L.height}" viewBox="0 0 ${Math.min(L.width, 1600)} ${L.height}">${graphContent(lay, view)}</svg>`;
}

/** Interactive panel controller (pan/zoom, selection, filters). */
export interface MembersView {
  now: { id: string; name: string; leader: string | null; members: string[]; status: string | null; statusSince?: string | null }[];
  changes: { when: string; event: string; org: string; what: 'members' | 'leader'; op: string; names: string[]; state: 'occurred' | 'diverged' | 'pending' | 'future' }[];
  hidden: number;
}

/** 常态 of the pack's people as the timeline shows them (see CanonEngine.natureView). */
export interface NatureView {
  people: { id: string; name: string; player?: boolean; mind?: { deliberation: string; sharpness: string; approach: string; thinks_hard_about?: string; pushed?: string; notices?: string; blind?: string; speaks?: string }; versions: { from: string | null; until: string | null; why?: string; habits: string; uses: string; others: string; limits: string; perceives?: { kinds: string[]; how?: string }; state: 'now' | 'ended' | 'later' }[]; }[];
  hidden: number;
}

export type RelationsView = RelationshipMap;
type RelSide = RelationsView['rows'][number]['ab'];

/** Forms of address as the panels show them: 「姐姐大人」（总是）；「那个笨蛋」（有时：跟别人提起他时）. */
export function addressText(list: { term: string; use: string; when?: string }[]): string {
  return list.map((f) => `「${f.term}」（${t('addrUse_' + f.use)}${f.when ? `：${f.when}` : ''}）`).join('；');
}

export class GraphPanel {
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
  private acts() { return this.mode === 'current' && !this.preview; }
  /** The current layout and the window of it that is drawn (see graphContent). */
  private GL: GraphLayout | null = null;
  private drawn: GraphView | null = null;
  private redrawTimer: ReturnType<typeof setTimeout> | null = null;
  private dragged = false;
  private getMembers: (spoilers: boolean) => MembersView | null;
  private getNature: (spoilers: boolean) => NatureView | null;
  private getRelations: (spoilers:boolean,scope:RelationshipScope) => RelationsView | null;
  private sharedOnly = false;
  private get relationScope(): RelationshipScope {
    return this.mode==='pack' ? 'canon' : this.sharedOnly ? 'shared' : 'story';
  }
  private relations?:RelationsView | null;
  private relationRows(spoilers:boolean){
    // A panel render pins one branch snapshot. Searching and paging never re-read the transcript.
    if (this.relations === undefined) this.relations=this.getRelations(spoilers,this.relationScope);
    return this.relations;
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
      const open = this.el.querySelector<HTMLDetailsElement>('.cg-popup[open]');
      if (open) open.open = false;
      else if (this.diagram && this.el.querySelector('.cg-detail:not([hidden])')) this.closeDetail();
      else if (this.web && this.narrow() && !this.netSettings.fold) this.toggleLayers();
      else if (this.el.classList.contains('cg-focus-mode')) this.toggleFocus();
      else if (this.selected && this.narrow()) this.closeDetail();
      else this.toggle(false);
    });
    this.el.addEventListener('keydown', ev=>{
      const target = (ev.target as Element).closest<SVGElement>('.cn-node');
      if (target && (ev.key==='Enter'||ev.key===' ')) { ev.preventDefault(); this.openVertex(Number(target.dataset.vertex)); }
    });
    this.el.addEventListener('compositionend', ev => this.onInput(ev));
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (ev) => this.onClick(ev));
    this.el.addEventListener('input', (ev) => this.onInput(ev));
    this.el.addEventListener('change', (ev) => this.onInput(ev));
  }

  isOpen() { return this.el.style.display !== 'none'; }
  onToggle?: (open: boolean) => void;
  private returnFocus: HTMLElement | null = null;
  private filtered: GraphData | null = null;
  private list: ReturnType<typeof orderedEvents> | null = null;
  private start = 0;
  private end = 0;
  private mapControl?: (op: string) => void;
  private resize?: ResizeObserver;
  private loaded?: ReturnType<GraphPanel['getData']>;
  private panel: 'list' | 'map' | 'members' | 'nature' | 'relations' = 'list';
  private relationPage = 0;
  private lastEvents: 'list' | 'map' = 'list';
  private get events() { return this.panel === 'list' || this.panel === 'map'; }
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
      if (this.redrawTimer) clearTimeout(this.redrawTimer);
      this.onPreviewEnd?.();
      this.returnFocus?.focus({ preventScroll: true });
      this.returnFocus = null;
      this.resetView();
      this.mode = 'current';
      this.panel = this.lastEvents = 'list';
      this.filter = defaultFilter();
      this.el.classList.remove('cg-focus-mode');
      this.el.replaceChildren();
      this.loaded = undefined;
      this.relations = undefined;
      this.sharedOnly = false;
      this.list = this.filtered = this.GL = null;
      this.data = { current: null, pack: null };
      this.mapControl = undefined;
    }
  }

  private netSettings = netDefaults();
  private network?: Network;
  private temporal = false;
  private table = false;
  private get diagram() { return this.panel === 'map' || this.panel === 'relations'; }
  private get web() { return this.panel === 'map' ? !this.temporal : this.panel === 'relations' && !this.table; }
  private resetNetwork() {
    const { light, labels } = this.netSettings;
    this.netSettings = { ...netDefaults(), light, labels, fold:this.narrow() || this.el.classList.contains('cg-focus-mode') };
    this.network = undefined;
  }

  private drawNetwork(canvas: HTMLElement, events: GraphData | null, rows: RelationsView['rows']) {
    const settings = this.netSettings;
    this.el.querySelector('[data-act="layers"]')?.setAttribute('aria-expanded',String(!settings.fold));
    const w = Math.max(300,canvas.clientWidth - (settings.fold || this.narrow() ? 0 : 216));
    const h = Math.max(180,canvas.clientHeight - 58);
    const g = makeNetwork(events,rows,settings,w,h);
    this.network = g;
    canvas.innerHTML = networkHtml(g,settings,this.panel==='relations');
    this.bindCanvas();
  }

  private markVertex(index: number) {
    const net = this.network;
    if (!net) return;
    const here = net.nodes[index];
    const related = new Set(net.edges.filter(e=>e.a===here || e.b===here).flatMap(e=>[e.a,e.b]));
    this.el.querySelectorAll<SVGGElement>('.cn-node').forEach((el,i)=>{
      el.classList.toggle('cn-selected',i===index);
      el.classList.toggle('cn-dim',!!here && i!==index && !related.has(net.nodes[i]));
    });
    this.el.querySelectorAll<SVGPathElement>('.cn-wire').forEach((el,i)=>{
      const edge=net.edges[i];
      el.classList.toggle('cn-highlight',!!here && (edge.a===here || edge.b===here));
      el.classList.toggle('cn-dim',!!here && edge.a!==here && edge.b!==here);
    });
  }

  private openVertex(index:number) {
    const net=this.network, v=net?.nodes[index];
    if (!net || !v) return;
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

  private networkBar() {
    if (!this.diagram) return '';
    const focus = this.el.classList.contains('cg-focus-mode');
    return `<div class="cn-bar">
      <div class="cn-views"><button data-act="web" aria-pressed="${this.web}">${t('netGraph')}</button>
      <button data-act="classic" aria-pressed="${!this.web}">${t(this.panel==='map'?'netTime':'netTable')}</button></div>
      ${this.web ? `<button data-act="layers" aria-expanded="${!this.netSettings.fold}">${t('netOptions')}</button>`:''}
      <button data-act="net-focus">${t(focus ? 'netExit':'netFocus')}</button>
    </div>`;
  }

  private resetView() {
    this.resetNetwork();
    this.keepView = false;
    this.selected = null;
    this.armed = null;
    this.start = this.end = this.relationPage = 0;
  }

  refresh() {
    if (!this.isOpen()) return;
    const d = this.getData(false);
    if (this.preview !== !!d.preview || (d.preview && d.preview !== this.loaded?.preview)) {
      this.mode = d.preview ? 'pack' : 'current';
      this.panel = this.lastEvents = 'list';
      this.filter = defaultFilter();
      this.resetView();
    }
    this.loaded = d;
    this.data = { pack: d.pack, current: d.current };
    this.preview = !!d.preview;
    if (!d.current && d.pack) this.mode = 'pack';
    if (!d.pack && d.current) this.mode = 'current';
    this.renderPanel();
  }

  private renderPanel() {
    this.relations = undefined;
    const d = this.loaded!;
    const g = this.data[this.mode];
    const current = this.mode === 'current';
    const tabs = [['list','wlList'], ['map','wlMap'], ...(!d.preview ? [['relations','wlPeople'], ['nature','wlNature'], ['members','wlOrgs']] : [])];
    const qLabel = t(this.panel === 'map' ? 'netSearch' : this.events ? 'graphSearch' : this.panel==='relations' ? 'relSearch' : 'wlSearch');
    const tool = (act: string, label: string, extra = '') => `<button type="button" data-act="${act}" ${extra}>${label}</button>`;
    const time = g && g.nowTick !== null ? formatTick(g.nowTick, g.origin).split(' ').slice(0, 2).join(' ') : '';
    const choices = ['wlAll','wlStory','wlDiverged','wlPending','wlFollowing'];
    const tools = this.acts() && d.current && this.events
      ? `<details class="cg-popup cg-tools"><summary>${t('wlTools')}</summary><div class="cg-options">
        ${d.current.frames?.now ? this.frameSelect(d.current) : ''}
        ${tool('digest', t('digest'), 'class="cg-digest"')}<small>${esc(t('digestTip'))}</small>
        ${d.digested ? tool('undigest', t('undigest')) : ''}</div></details>` : '';
    const previous = this.keepView ? this.el.querySelector('.cg-stream')?.scrollTop : undefined;
    this.el.innerHTML = `
      <div class="cg-head">
        <div class="cg-brand"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6v12m0-5c0-5 12 0 12-7"/><circle cx="6" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="4" r="2"/></svg>
        <b>${t('wlTitle')}</b>${time ? `<time>${esc(time)}</time>` : ''}</div>
        ${tools}${tool('close', '✕', `aria-label="${esc(t('ciClose'))}"`)}
      </div>
      <div class="cg-source">
      ${d.preview ? `<span class="cg-preview">${t('libViewing')} · ${esc(d.preview)}</span>${tool('preview-exit',t('libViewExit'))}` :
        `<div class="cg-tabs">
          <button data-mode="current" aria-pressed="${current}" ${d.current ? '' : 'disabled'}>${t('wlCurrent')}</button>
          <button data-mode="pack" aria-pressed="${!current}" ${d.pack ? '' : 'disabled'}>${t('wlPack')}</button>
        </div>
        ${d.current && (this.panel==='relations' ? !current : current || !this.events) ? `<label class="cg-lanechk" title="${esc(t('spoilers'))}"><input type="checkbox" class="cg-spoil" ${d.spoilers ? 'checked' : ''}>${t('ciSpoilers')}</label>` : ''}`}
      </div>
      <nav class="cg-pages">${tabs.map(([id,key]) => tool(id,t(key),`class="cg-${id}-btn" aria-pressed="${this.panel === id}"`)).join('')}</nav>
      <div class="cg-bar">
        ${this.panel==='relations' && current ? `<select class="cn-scope" aria-label="${t('relScope')}">
          <option value="story" ${!this.sharedOnly?'selected':''}>${t('relStory')}</option>
          <option value="shared" ${this.sharedOnly?'selected':''}>${t('relShared')}</option></select>` : ''}
        <input type="search" class="text_pole cg-q" placeholder="${qLabel}" aria-label="${qLabel}" value="${esc(this.filter.q)}">
        ${this.events && g ? `<details class="cg-popup cg-filters"><summary>${t('wlFilter')}${this.activeFilters ? ' · ' + this.activeFilters : ''}</summary>
          <div class="cg-options">
          ${current ? `<div class="cg-picks">${views.map((v,i) => `<button data-scope="${v}" aria-pressed="${v === this.filter.view}">${t(choices[i])}</button>`).join('')}</div>` : ''}
          <select class="text_pole cg-arc" aria-label="${t('graphAllArcs')}"><option value="">${t('graphAllArcs')}</option>${g.arcs.map((a) => `<option value="${esc(a.id)}" ${a.id === this.filter.arc ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select>
          <div class="cg-lanes">${LANES.filter((l) => current || l !== 'RUNTIME').map((l) => `<label class="cg-lanechk"><input type="checkbox" data-lane="${l}" ${this.filter.lanes.has(l) ? 'checked' : ''}>${laneLabel(l)}</label>`).join('')}</div>
          ${tool('reset', t('wlReset'))}</div></details>
          ${g.nowTick !== null ? tool('now',t('wlNow')) : ''}` : ''}
      </div>
      ${this.networkBar()}
      <div class="cg-body"><div class="cg-canvas"></div><div class="cg-detail" hidden></div></div>`;
    this.draw(previous);
  }

  private draw(previous?: number) {
    const d = this.loaded!;
    const g = this.data[this.mode];
    this.resize?.disconnect();
    this.mapControl = undefined;
    this.GL = null;
    this.network = undefined;
    this.list = null;
    this.filtered = this.events && g ? filteredGraph(g, this.filter, this.panel === 'map') : null;
    const view = this.filtered;
    const canvas = this.el.querySelector<HTMLElement>('.cg-canvas')!;
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    const oldTop = this.keepView ? previous : undefined;
    this.el.dataset.panel = this.panel;
    this.el.classList.toggle('cg-diagram', this.diagram);
    if (!this.diagram) this.el.classList.remove('cg-focus-mode');
    detail.hidden = true;
    detail.replaceChildren();
    if (!view?.nodes.some(n => n.id === this.selected)) this.selected = null;
    if (this.panel === 'relations' && this.web) {
      const q = this.filter.q.trim().toLowerCase();
      const data = this.relationRows(d.spoilers);
      const rows = data?.rows.filter(r=>!q || r.a.toLowerCase().includes(q)||r.b.toLowerCase().includes(q)) || [];
      if (rows.length) this.drawNetwork(canvas,null,rows);
      else canvas.innerHTML = `<div class="cg-empty">${t(!data?'graphNoData':q?'ciNoMatch':this.mode==='current'&&!this.sharedOnly?'relNoStory':'relationsNone')}</div>`;
    } else if (this.panel === 'relations') canvas.innerHTML = this.relationsHtml(d.spoilers);
    else if (this.panel === 'nature') canvas.innerHTML = this.natureHtml(d.spoilers);
    else if (this.panel === 'members') canvas.innerHTML = this.membersHtml(d.spoilers);
    else if (!view || !view.nodes.length) {
      canvas.innerHTML = `<div class="cg-empty">${t(view ? 'wlEmpty' : 'graphNoData')}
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
      html += `<button class="cg-event" data-index="${i}" data-state="${n.status || n.lane}" aria-pressed="${n.id === this.selected}">
        <span class="cg-meta"><time>${esc(eventTime(n,g.origin))}</time><span>${esc(status)}</span></span>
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
    let m = this.getMembers(spoilers);
    if (!m) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    const q = this.filter.q.trim().toLowerCase();
    if (q) m = { ...m, now: m.now.filter(o => [o.name,o.leader,...o.members].some(x => x?.toLowerCase().includes(q))),
      changes: m.changes.filter(c => [c.org,c.event,...c.names].some(x=> x.toLowerCase().includes(q))) };
    const now = m.now.length
      ? `<table class="canon-table cg-members"><tr><th>${t('membersOrg')}</th><th>${t('membersLeader')}</th><th>${t('membersList')}</th><th>${t('membersStatus')}</th></tr>${m.now.map((o) => `<tr><td>${esc(o.name)}</td><td>${esc(o.leader || '—')}</td><td>${esc(o.members.join('、') || '—')}</td><td>${esc(o.status || '')}${o.statusSince ? ` <span class="cg-since">(${t('membersSince')} ${esc(o.statusSince)})</span>` : ''}</td></tr>`).join('')}</table>`
      : `<div class="cg-empty">${t('membersNone')}</div>`;
    const ch = m.changes.length
      ? `<table class="canon-table cg-members"><tr><th>${t('membersWhen')}</th><th>${t('membersEvent')}</th><th>${t('membersOrg')}</th><th>${t('membersChange')}</th><th></th></tr>${m.changes.map((c) => `<tr class="cg-mstate-${c.state}"><td>${esc(c.when)}</td><td>${esc(c.event)}</td><td>${esc(c.org)}</td><td>${esc(memberChange(c))}</td><td><span class="cg-key cg-s-${c.state}">${statusLabel(c.state as GStatus)}</span></td></tr>`).join('')}</table>`
      : '';
    return `<div class="cg-memberswrap"><h4>${t('membersNowTitle')}</h4>${now}<h4>${t('membersChangesTitle')}</h4>${ch || `<div class="cg-empty">${t('membersNoChanges')}</div>`}${m.hidden ? `<div class="cg-hint">${t('membersHidden').replace('{n}', String(m.hidden))}</div>` : ''}</div>`;
  }

  /** 常态: each person's versions, the one in force in this game marked; the search box filters by name. */
  private natureHtml(spoilers: boolean): string {
    const v = this.getNature(spoilers);
    if (!v) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    if (!v.people.length) return `<div class="cg-empty">${t('natureNone')}</div>`;
    const q = this.filter.q.trim().toLowerCase();
    const people = v.people.filter((p) => !q || p.name.toLowerCase().includes(q));
    if (!people.length) return `<div class="cg-empty">${t('ciNoMatch')}</div>`;
    const field = (k: string, x: string) => (x.trim() ? `<div class="cg-nfield"><b>${t(k.startsWith('mind_') ? k : 'nature_' + k)}</b>${esc(x)}</div>` : '');
    const ver = (x: NatureView['people'][number]['versions'][number], player = false) => {
      const head = player ? t('naturePersona') : x.from ? t('natureFrom').replace('{e}', x.from) + (x.until ? t('natureUntil').replace('{e}', x.until) : '') : t('natureStart');
      return `<div class="cg-nver cg-nver-${x.state}"><div class="cg-nhead">${esc(head)} <span class="cg-key cg-nstate-${x.state}">${t('natureState_' + x.state)}</span>${x.why ? `<span class="cg-nwhy">${esc(x.why)}</span>` : ''}</div>${field('habits', x.habits)}${field('uses', x.uses)}${field('others', x.others)}${field('limits', x.limits)}${x.perceives?.kinds.length ? field('perceives', x.perceives.kinds.map((k) => t('perceive_' + k)).join('、') + (x.perceives.how ? `（${x.perceives.how}）` : '')) : ''}</div>`;
    };
    const mind = (m: NonNullable<NatureView['people'][number]['mind']>) => `<div class="cg-nver cg-nmind"><div class="cg-nhead">${t('mindTitle')} <span class="cg-key">${t('mindDelib_' + m.deliberation)} · ${t('mindSharp_' + m.sharpness)}</span></div>${(['approach', 'thinks_hard_about', 'pushed', 'notices', 'blind', 'speaks'] as const).map((k) => field('mind_' + k, m[k] || '')).join('')}</div>`;
    return `<div class="cg-memberswrap cg-naturewrap"><div class="cg-hint">${t('natureNote').replace('{n}', String(people.length))}</div>${people.map((p) => `<details class="cg-nperson"${people.length <= 3 ? ' open' : ''}><summary>${esc(p.name)}${p.player ? ` <span class="cg-hint">${t('naturePlayer')}</span>` : ''}${p.versions.length > 1 ? ` <span class="cg-hint">${t('natureVersions').replace('{n}', String(p.versions.length))}</span>` : ''}</summary>${p.versions.map((x) => ver(x, !!p.player)).join('')}${p.mind ? mind(p.mind) : ''}</details>`).join('')}${v.hidden ? `<div class="cg-hint">${t('natureHidden').replace('{n}', String(v.hidden))}</div>` : ''}</div>`;
  }

  /** 角色关系: a table, one row a relation — in force in this game now, or (spoilers) a pack stage still to come; the
   *  search box filters by name. */
  private relationsHtml(spoilers: boolean): string {
    const v = this.relationRows(spoilers);
    if (!v) return `<div class="cg-empty">${t('graphNoData')}</div>`;
    if (!v.rows.length) return `<div class="cg-empty">${t(this.relationScope==='story'?'relNoStory':'relationsNone')}</div>`;
    const q = this.filter.q.trim().toLowerCase();
    const rows = v.rows.filter((r) => !q || r.a.toLowerCase().includes(q) || r.b.toLowerCase().includes(q));
    if (!rows.length) return `<div class="cg-empty">${t('ciNoMatch')}</div>`;
    const side = (x?: RelSide) => (x ? `${x.address?.length ? `<span class="cg-hint">${esc(t('relAddress'))}${esc(addressText(x.address))}</span><br>` : ''}${esc(x.sees)}` : '');
    const when = (r: RelationsView['rows'][number]) => r.source==='shared' || r.source==='panel'
      ? `<span class="cg-key">${t('relSource_'+r.source)}</span>` : r.state === 'later'
      ? `<span class="cg-key cg-nstate-later">${t('natureState_later')}</span><br>${esc(r.when ? t('natureFrom').replace('{e}', r.when) : t('natureStart'))}`
      : `<span class="cg-key cg-nstate-now">${t(r.ended ? 'relationsEnded' : 'natureState_now')}</span><br>${esc(r.when ? t('relSince').replace('{t}', r.when) : t('relStart'))}${r.source && r.source !== 'pack' ? `<br>${t('relSource_' + r.source)}` : ''}`;
    const size = 20, pages = Math.ceil(rows.length/size);
    this.relationPage = Math.max(0, Math.min(this.relationPage,pages-1));
    const page = this.relationPage;
    const nav = `<div class="cg-pager"><span>${tf(this.relationScope==='shared'?'relPairCount':'relationsNote',{n:rows.length})}</span>${pages > 1 ?
      `<button data-act="prev-page" ${page ? '' : 'disabled'}>${t('wlPrevious')}</button>
      <span>${page+1} / ${pages}</span><button data-act="next-page" ${page+1 < pages ? '' : 'disabled'}>${t('wlNext')}</button>` : ''}</div>`;
    const body = rows.slice(page*size, (page+1)*size).map((r) => `<tr class="cg-mstate-${r.state}"><td>${esc(r.a)}${r.player ? ` <span class="cg-hint">${t('naturePlayer')}</span>` : ''}</td><td>${esc(r.b)}</td><td>${when(r)}</td><td>${esc(r.bond)}${relationEvidence(r)}</td><td>${side(r.ab)}</td><td>${side(r.ba)}</td><td>${esc(r.together || '')}</td></tr>`).join('');
    return `<div class="cg-memberswrap">${nav}<table class="canon-table cg-members cg-relations"><tr><th>${t('relationsA')}</th><th>${t('relationsB')}</th><th>${t('relationsWhen')}</th><th>${t('relationsBond')}</th><th>${t('relationsAB')}</th><th>${t('relationsBA')}</th><th>${t('relationsTogether')}</th></tr>${body}</table>${v.hidden ? `<div class="cg-hint">${t('relationsHidden').replace('{n}', String(v.hidden))}</div>` : ''}</div>`;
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
  private firstSvg(g: GraphData): string {
    this.GL = graphLayout(g, this.mode);
    const canvas = this.el.querySelector('.cg-canvas') as HTMLElement | null;
    const cw = canvas?.clientWidth || Math.max(600, (this.el.clientWidth || 1300) - 340), ch = canvas?.clientHeight || Math.max(400, (this.el.clientHeight || 800) - 120);
    const nowX = this.GL.L.nowX;
    if (!this.keepView) this.vb = { x: nowX !== null ? Math.max(0, nowX - cw * 0.6) : 0, y: 0, w: cw, h: ch };
    this.drawn = this.windowFor();
    return renderGraphSvg(g, this.mode, this.drawn, this.GL);
  }

  /** The window to draw for the current view box: one view width on each side, so short pans need no redraw. */
  private windowFor(): GraphView {
    const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
    const scale = this.vb.w / (svg?.clientWidth || this.vb.w || 1);
    return { x0: this.vb.x - this.vb.w, x1: this.vb.x + 2 * this.vb.w, y0: this.vb.y - this.vb.h, y1: this.vb.y + 2 * this.vb.h, detail: scale <= 4 };
  }

  /** After panning or zooming: draw the new window when the view left the drawn one or the zoom changed the detail. */
  private scheduleRedraw() {
    if (this.redrawTimer) clearTimeout(this.redrawTimer);
    this.redrawTimer = setTimeout(() => {
      this.redrawTimer = null;
      const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
      if (!svg || !this.GL || !this.drawn) return;
      const want = this.windowFor();
      const d = this.drawn;
      const inside = this.vb.x >= d.x0 && this.vb.x + this.vb.w <= d.x1 && this.vb.y >= d.y0 && this.vb.y + this.vb.h <= d.y1;
      if (inside && want.detail === d.detail && this.vb.w * 3 >= d.x1 - d.x0 - 1) return;
      this.drawn = want;
      svg.innerHTML = graphContent(this.GL, want);
      const fl = this.el.querySelector('.cg-flegend');
      if (fl) fl.innerHTML = this.frameLegend();
      if (this.selected) this.highlight(this.selected);
    }, 120);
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
      this.vb = { x: Math.max(0,x - cw * .46), y: node ? Math.max(0,node.y - ch * .4) : 0, w: cw, h: ch };
      apply();
    };
    const zoom = (factor: number, x = cw / 2, y = ch / 2) => {
      const k = this.vb.w / cw, next = Math.max(.33, Math.min(k * factor, Math.max(W / cw,H / ch,1) * 1.2));
      this.vb = { x: this.vb.x + x * (k - next), y: this.vb.y + y * (k - next), w: cw * next, h: ch * next };
      apply();
    };
    this.mapControl = op => {
      if (op === 'fit') {
        const k = Math.max(W / cw,H / ch,net ? 0 : 1);
        this.vb = { x: net ? (W-cw*k)/2 : 0, y: net ? (H-ch*k)/2 : 0, w: cw*k, h: ch*k };
        apply();
      } else if (op === 'now') center();
      else if (op === 'selected') center(this.selected || undefined);
      else zoom(op === 'in' ? .72 : 1/.72);
    };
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
        this.mapControl?.('fit');
      } else apply();
    });
    this.resize.observe(svg);
    // Capture only a drag. A tap on a node must still click that node.
    const points = new Map<number, { x: number; y: number }>();
    const distance = () => {
      const [a,b] = [...points.values()];
      return b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
    };
    svg.addEventListener('pointerdown', e => {
      if (e.button !== 0 || points.size >= 2) return;
      points.set(e.pointerId,{ x:e.clientX, y:e.clientY });
      const target=(e.target as Element).closest<SVGElement>('.cn-node');
      moving=net && target && points.size===1 ? Number(target.dataset.vertex) : null;
      this.dragged = points.size > 1;
      if (this.dragged) for (const id of points.keys()) svg.setPointerCapture(id);
    });
    svg.addEventListener('pointermove', e => {
      const prev = points.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX-prev.x, dy = e.clientY-prev.y;
      if (!this.dragged && Math.hypot(dx,dy) < 5) return;
      this.dragged = true;
      if (!svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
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
    if (tg.classList.contains('cg-q')) {
      if ((ev as InputEvent).isComposing || tg.value === this.filter.q) return;
      this.filter.q = tg.value;
      this.resetView();
      this.draw();
      return;
    }
    if (ev.type !== 'change') return;
    if (tg.classList.contains('cn-scope')) {
      this.sharedOnly = tg.value==='shared';
      this.resetView();
      this.renderPanel();
      return;
    }
    const layer=tg.dataset.layer;
    if (layer) {
      if (layer==='light' || layer==='labels') {
        this.netSettings[layer]=tg.checked;
        this.el.querySelector<HTMLElement>('.cn-work')!.dataset[layer]=String(tg.checked);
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
    if (tg.classList.contains('cg-spoil')) { this.setSpoilers(tg.checked); this.keepView = true; this.refresh(); return; }
    if (tg.classList.contains('cg-frame-sel')) { tg.disabled = true; void this.onEventAction('set-frame', tg.value).finally(() => { this.keepView = true; this.refresh(); }); }
  }

  private lastScroll = 0;
  private closeDetail() {
    this.markVertex(-1);
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    detail.hidden = true;
    const stream = this.el.querySelector<HTMLElement>('.cg-stream');
    if (stream && this.narrow()) stream.scrollTop = this.lastScroll;
    this.el.querySelector<HTMLElement>('.cg-event[aria-pressed="true"]')?.focus({preventScroll:true});
    this.el.querySelectorAll('.cg-event[aria-pressed="true"]').forEach(x=> x.setAttribute('aria-pressed','false'));
    this.el.querySelectorAll('.cg-sel, .cg-hl').forEach(x=>x.classList.remove('cg-sel','cg-hl'));
    this.armed = this.selected = null;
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
    for (const pop of this.el.querySelectorAll<HTMLDetailsElement>('.cg-popup[open]')) if (!pop.contains(tg)) pop.open = false;
    const b = tg.closest<HTMLElement>('[data-mode],[data-act],[data-scope],[data-index],[data-related]');
    const act = b?.dataset.act;
    const vertex = tg.closest<HTMLElement>('[data-vertex]');
    if (vertex) {
      if (!this.dragged || vertex.tagName === 'BUTTON') this.openVertex(Number(vertex.dataset.vertex));
      return;
    }
    if (act === 'web' || act === 'classic') {
      if (this.panel==='map') this.temporal=act==='classic';
      else this.table=act==='classic';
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
      if(net) this.markVertex(net.nodes.findIndex(x=>x.id===v.id));
      return;
    }
    if (act === 'net-prev' || act === 'net-next' || act === 'all-layers') {
      if (act==='all-layers') this.netSettings.hidden.clear();
      else this.netSettings.page+=act==='net-next'?1:-1;
      this.selected=null;
      this.draw();
      return;
    }
    if (b?.dataset.mode) {
      this.mode = b.dataset.mode as 'pack' | 'current';
      if(this.panel!=='relations') this.panel = this.lastEvents;
      this.resetView();
      this.filter = defaultFilter();
      this.renderPanel();
      return;
    }
    if (act === 'close') { this.toggle(false); return; }
    if (act === 'back') { this.closeDetail(); return; }
    if (act === 'preview-exit') { this.onPreviewEnd?.(); this.refresh(); return; }
    if (act === 'list' || act === 'map' || act === 'members' || act === 'nature' || act === 'relations') {
      const wasEvents = this.events;
      if ((this.events || act==='relations') && this.panel === act) return;
      this.panel = act === this.panel ? this.lastEvents : act;
      if (this.panel === 'list' || this.panel === 'map') this.lastEvents = this.panel;
      if (!wasEvents || !this.events) { this.filter.q = ''; this.resetView(); }
      if (this.diagram) {
        const anchor = this.selected;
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
        this.select(id,true);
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
    if (node && !this.dragged) { this.select(node.dataset.id!, true); return; }
    if (tg.closest('.cg-far') && !this.dragged) this.zoomTo(ev as MouseEvent);
  }

  /** Zoomed far out: zoom in on the box under the pointer (1:1) and select it. */
  private zoomTo(e: MouseEvent) {
    const svg = this.el.querySelector('.cg-svg') as SVGSVGElement | null;
    if (!svg || !this.GL) return;
    const r = svg.getBoundingClientRect();
    const px = this.vb.x + ((e.clientX - r.left) / r.width) * this.vb.w, py = this.vb.y + ((e.clientY - r.top) / r.height) * this.vb.h;
    const tol = (this.vb.w / r.width) * 3;
    const hit = this.GL.L.placed.find((n) => px >= n.x - tol && px <= n.x + n.w + tol && py >= n.y && py <= n.y + NODE_H);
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
    this.el.querySelector(`.cg-node[data-id="${CSS.escape(id)}"]`)?.classList.add('cg-sel');
    this.el.querySelectorAll(`.cg-edge[data-from="${CSS.escape(id)}"], .cg-edge[data-to="${CSS.escape(id)}"]`).forEach((x) => x.classList.add('cg-hl'));
  }

  private select(id: string, interactive = false) {
    const g = this.filtered;
    const n = g?.nodes.find((x) => x.id === id);
    if (!g || !n) return;
    this.selected = id;
    this.armed = null;
    this.highlight(id);
    this.el.querySelectorAll('.cg-event[aria-pressed="true"]').forEach(x=>x.setAttribute('aria-pressed','false'));
    const i = this.list?.nodes.indexOf(n);
    this.el.querySelector(`.cg-event[data-index="${i}"]`)?.setAttribute('aria-pressed','true');
    const relation = (other: string, kind: string) => {
      const item = g.nodes.find(x => x.id === other);
      if (!item) return '';
      const label = ['enables','motivates','precedes','related','cause'].includes(kind) ? t('g_rel_'+kind) : kind;
      return `<button data-related="${esc(other)}"><span>${esc(label)}</span>${esc(item.masked ? t('wlHidden') : item.title)}<b>›</b></button>`;
    };
    const ins = g.edges.filter((e) => e.to === id).map((e) => relation(e.from,e.kind));
    const outs = g.edges.filter((e) => e.from === id).map((e) => relation(e.to,e.kind));
    const detail = this.el.querySelector<HTMLElement>('.cg-detail')!;
    if (detail.hidden) this.lastScroll = this.el.querySelector('.cg-stream')?.scrollTop || 0;
    detail.hidden = false;
    detail.innerHTML = `
      <div class="cg-detailbar"><button data-act="back">‹ ${t('wlBack')}</button><b>${t('wlDetail')}</b></div>
      <h3>${esc(n.title)}</h3>
      <div class="cg-badges"><span class="cg-key cg-c-${n.lane}">${laneLabel(n.lane)}</span>${n.status && n.status !== 'runtime' ? `<span class="cg-key cg-s-${n.status}">${statusLabel(n.status)}</span>` : ''}</div>
      <div class="cg-when">${esc(n.masked ? n.short : n.when)}</div>
      ${n.required ? `<div class="cg-req"><b>${t('g_required')}</b>${esc(n.required)}</div>` : ''}
      ${n.account && !n.masked ? `<section class="cg-account"><b>${t('wlActual')}</b><p>${esc(n.account)}</p></section>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.masked ? `<section class="cg-original"><b>${t('wlOriginal')}</b><p>${esc(n.summary)}</p></section>` : `<p style="white-space:pre-line">${esc(n.summary)}</p>`}
      ${this.acts() && (n.lane === 'SOFT' || n.lane === 'FREE') && (n.status === 'future' || n.status === 'pending') ? `<button class="menu_button cg-focus${n.focused ? ' active' : ''}" data-act="focus" data-id="${esc(n.id)}" title="${esc(t('focusTip'))}">${n.focused ? t('unfocus') : t('focus')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && n.status !== 'occurred' && n.status !== 'diverged' ? `<button class="menu_button cg-force" data-act="force" data-id="${esc(n.id)}">${t('force')}</button>` : ''}
      ${this.acts() && n.forced ? `<button class="menu_button cg-unforce" data-act="unforce" data-id="${esc(n.id)}">${n.concluded ? t('unconclude') : n.linked ? t('unlink') : t('unforce')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.forced && (n.inProgress || n.status === 'pending' || n.status === 'unresolved') ? `<button class="menu_button cg-conclude" data-act="conclude" data-id="${esc(n.id)}" title="${esc(t('concludeTip'))}">${t('conclude')}</button>` : ''}
      ${this.acts() && n.lane !== 'RUNTIME' && !n.forced ? `<button class="menu_button cg-linkopen" data-act="linkopen" data-id="${esc(n.id)}" title="${esc(t('linkTip'))}">${t('link')}</button><div class="cg-linkpick"></div>` : ''}
      ${this.mode === 'current' && n.reanalyzable && !n.forced ? `<button class="menu_button cg-reanalyze" data-act="reanalyze" data-id="${esc(n.id)}" title="${esc(t(n.members ? 'reanalyzeOccTip' : 'reanalyzeTip'))}">${t('reanalyze')}</button>` : ''}
      ${(n.detail || []).filter(x=>!n.account || x !== t('g_account') + n.account).map((x) => `<div class="cg-line">${esc(x)}</div>`).join('')}
      ${ins.length ? `<div class="cg-rel"><b>${t('wlEarlier')}</b>${ins.join('')}</div>` : ''}
      ${outs.length ? `<div class="cg-rel"><b>${t('wlLater')}</b>${outs.join('')}</div>` : ''}`;
    detail.scrollTop = 0;
    if (interactive && this.narrow()) detail.querySelector('button')?.focus({preventScroll:true});
  }
}
