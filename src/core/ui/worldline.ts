import type { GNode, GraphData } from './graph';
import { formatTick } from '../domain/time';
import { t } from './i18n';

export const views = ['all', 'story', 'diverged', 'pending', 'following'] as const;
export type View = typeof views[number];
export const allLanes: GNode['lane'][] = ['HARD', 'SOFT', 'FREE', 'RUNTIME'];
export const defaultFilter = () => ({ q: '', arc: '', lanes: new Set<string>(allLanes), view: 'all' as View });

/** Only use the supplied view. The current game may have redacted or removed future nodes. */
export function filteredGraph(g: GraphData, filter: ReturnType<typeof defaultFilter>, includeRefs = false): GraphData {
  const q = filter.q.trim().toLowerCase();
  const nodes = g.nodes.filter((n) => {
    if (!filter.lanes.has(n.lane) || (filter.arc && n.arc !== filter.arc)) return false;
    if (q && !(n.masked ? n.title : n.title + ' ' + n.summary + ' ' + (n.account || '')).toLowerCase().includes(q)
      && !(includeRefs && !n.masked && n.refs?.some(r=>r.name.toLowerCase().includes(q)))) return false;
    switch (filter.view) {
      case 'story': return n.lane === 'RUNTIME';
      case 'diverged': return n.status === 'diverged' || n.status === 'omitted';
      case 'pending': return !!n.inProgress || n.status === 'pending' || n.status === 'unresolved';
      case 'following': return !!n.focused;
      default: return true;
    }
  });
  const ids = new Set(nodes.map((n) => n.id));
  return { ...g, nodes, edges: g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
}

export function dayLabel(tick: number, origin: GraphData['origin']) {
  return Number.isFinite(tick) ? formatTick(tick, origin).split(' ')[0] : t('g_timeUnknown');
}

/** Preserve the original order for overlapping windows. Undated background goes last. */
export function orderedEvents(g: GraphData) {
  const time = (n: GNode) => Number.isFinite(n.tick) ? n.tick : Infinity;
  const nodes = [...g.nodes].sort((a, b) => time(a) - time(b));
  const days = new Map<string, number>();
  let nowIndex = -1;
  nodes.forEach((n, i) => {
    const day = dayLabel(n.tick, g.origin);
    if (!days.has(day)) days.set(day, i);
    if (g.nowTick !== null && time(n) <= g.nowTick) nowIndex = i;
  });
  return { nodes, days, nowIndex };
}

export function eventTime(n: GNode, origin: GraphData['origin']) {
  if (!Number.isFinite(n.tick)) return t('g_timeUnknown');
  // Keep "before ..." for undated background. Its sort key is only an upper bound.
  if (n.lane === 'RUNTIME' && n.when !== n.short && /之前某时|some time before/i.test(n.when)) return n.when;
  const date = dayLabel(n.tick, origin);
  const short = n.short || formatTick(n.tick, origin).split(' ').slice(0, 2).join(' ');
  return short.startsWith(date + ' ') && !short.includes('~') ? short.slice(date.length + 1) : short;
}
