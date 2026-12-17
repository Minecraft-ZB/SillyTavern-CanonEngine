// Pure, deterministic causal and dependency edge helpers for original-line scenes.
import type { Condition } from '../domain/types';
import type { OriginalEvent, OriginalOrder, StoryEdge, StoryEdgeRelation } from './types';
import type { Gate } from './unlock';

export const ORDER_RELATIONS: ReadonlySet<StoryEdgeRelation> = new Set(['precedes', 'requires', 'causes']);
export const BLOCKING_RELATIONS: ReadonlySet<StoryEdgeRelation> = new Set(['requires', 'depends_on']);

const UNAVAILABLE_RE = /(?:死亡|已死|身亡|牺牲|失踪|下落不明|失联|失能|重伤昏迷|昏迷|\b(?:dead|deceased|killed|missing|mia|incapacitated|comatose|unconscious)\b)/i;

/** Return a human-readable unavailability label if a status value indicates a character cannot act. */
export function unavailableStatusReason(status: unknown): string | undefined {
  if (typeof status !== 'string') return undefined;
  const s = status.normalize('NFKC').trim();
  if (!s) return undefined;
  return UNAVAILABLE_RE.test(s) ? s.slice(0, 40) : undefined;
}

/** Merge explicit originalEdges with legacy row.causeId links not already covered (mapped to 'precedes' so loose legacy edges never deadlock old saves). */
export function effectiveEdges(rows: readonly OriginalEvent[], originalEdges?: readonly StoryEdge[]): StoryEdge[] {
  const out: StoryEdge[] = (originalEdges || []).map((e) => ({ ...e }));
  const covered = new Set(out.map((e) => `${e.from}\u0000${e.to}`));
  for (const row of rows) {
    if (!row.causeId || row.causeId === row.id) continue;
    const key = `${row.causeId}\u0000${row.id}`;
    if (covered.has(key)) continue;
    covered.add(key);
    out.push({ from: row.causeId, to: row.id, relation: 'precedes', ...(row.causeNote ? { note: row.causeNote } : {}) });
  }
  return out;
}

/** Validate ordering edges (precedes | requires | causes) for acyclicity and forward order within an active OriginalOrder. */
export function validateStoryEdges(
  rows: readonly OriginalEvent[],
  edges: readonly StoryEdge[],
  order?: OriginalOrder | null,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const label = (id: string) => byId.get(id)?.title || id;
  const adj = new Map<string, string[]>();
  const ordering = edges.filter((e) => ORDER_RELATIONS.has(e.relation));

  for (const e of ordering) {
    if (e.from === e.to) {
      errors.push(`事件「${label(e.from)}」存在自环（${e.relation}）。`);
      continue;
    }
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    const list = adj.get(e.from) || [];
    list.push(e.to);
    adj.set(e.from, list);
  }

  // 3-color DFS cycle detection over ordering edges only.
  const color = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const reported = new Set<string>();
  const dfs = (u: string) => {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      const c = color.get(v);
      if (c === 1) {
        const at = stack.indexOf(v);
        const cycle = stack.slice(at).concat(v).map(label).join(' → ');
        if (!reported.has(cycle)) {
          reported.add(cycle);
          errors.push(`顺序因果边存在环路：${cycle}。`);
        }
      } else if (!c) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  };
  for (const id of adj.keys()) if (!color.has(id)) dfs(id);

  if (order?.ids?.length) {
    const rank = new Map(order.ids.map((id, i) => [id, i]));
    for (const e of ordering) {
      if (e.from === e.to) continue;
      const rf = rank.get(e.from);
      const rt = rank.get(e.to);
      if (rf !== undefined && rt !== undefined && rf >= rt) {
        errors.push(`顺位内逆序：「${label(e.from)}」（第 ${rf + 1} 幕）应早于「${label(e.to)}」（第 ${rt + 1} 幕，${e.relation}）。`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export interface EventGuardContext {
  doneIds: ReadonlySet<string>;
  evalCondition: (c: Condition) => boolean;
  evalGate: (g: Gate) => boolean;
  isUnavailable: (nameOrId: string) => string | undefined;
}

export interface EventGuardResult {
  blocked: boolean;
  reason?: string;
  deadParticipants?: string[];
}

/** Determine whether a candidate scene is blocked by incoming blocking edges, stateGuards, or unavailable participants. */
export function checkEventGuards(
  row: OriginalEvent,
  edges: readonly StoryEdge[],
  ctx: EventGuardContext,
): EventGuardResult {
  const reasons: string[] = [];
  const deadParticipants: string[] = [];
  const seenDead = new Set<string>();

  for (const e of edges) {
    if (e.to !== row.id) continue;
    const note = e.note ? `：${e.note}` : '';
    if (e.relation === 'requires') {
      if (!ctx.doneIds.has(e.from)) reasons.push(`前置事件未完成（${e.from}）${note}`);
      if (e.condition && !ctx.evalCondition(e.condition)) reasons.push(`前置条件未满足${note}`);
      if (e.gate && !ctx.evalGate(e.gate)) reasons.push(`前置门控未解锁${note}`);
    } else if (e.relation === 'depends_on') {
      if (e.condition && !ctx.evalCondition(e.condition)) reasons.push(`依赖条件未满足${note}`);
      if (e.gate && !ctx.evalGate(e.gate)) reasons.push(`依赖门控未解锁${note}`);
    } else if (e.relation === 'may_affect' && e.blocks === true) {
      if (e.condition && !ctx.evalCondition(e.condition)) reasons.push(`影响条件阻断${note}`);
      if (e.gate && !ctx.evalGate(e.gate)) reasons.push(`影响门控阻断${note}`);
    }
  }

  for (const cond of row.stateGuards || []) {
    if (!ctx.evalCondition(cond)) reasons.push('状态守卫未满足');
  }

  const seenWho = new Set<string>();
  for (const who of [...(row.participants || []), ...(row.actors || [])]) {
    if (!who || seenWho.has(who)) continue;
    seenWho.add(who);
    const why = ctx.isUnavailable(who);
    if (why && !seenDead.has(who)) {
      seenDead.add(who);
      deadParticipants.push(who);
      reasons.push(`关键人物不可用：${who}（${why}）`);
    }
  }

  if (!reasons.length) return { blocked: false };
  return {
    blocked: true,
    reason: reasons.join('；'),
    ...(deadParticipants.length ? { deadParticipants } : {}),
  };
}
