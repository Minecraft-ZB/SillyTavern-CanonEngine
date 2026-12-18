// 战斗 as this game has it: the pack's combat graph with this game's changes over it (links, states, 对抗倾向, the
// fight, who saw what), and the walk that takes what a fight needs. Pure: pack + replayed state in, answers out.
import type { AbilityPart, CombatLinkChange, CombatNode, CombatSource, CombatStyleVersion, FightChange, Id, LedgerRecord, StatusChange, StyleChange, Witnessed } from '../domain/types';
import type { LoadedPack } from '../domain/pack';
import type { WorldState } from '../domain/reducer';
import { factAt } from '../domain/reducer';
import { eventsOfNow } from '../domain/schedule';
import { eventTime, normalizeName } from '../domain/pack';
import { aspectReader, runtimeAbilities } from '../domain/aspects';
import { mindClusterOf, resolveIdentityLinks, type ResolvedIdentityLink } from '../domain/identity-links';

// what 战斗 reads of an entity: its abilities, its links into the setting, its 对抗倾向 (what an organization or
// object is in a fight is in the combat index, from 战斗中); what it holds and belongs to are facts (holder, members)
const READ = aspectReader(['abilities', 'setting', 'combat_style'] as const);

/** A combat change as replayed (record order). */
export type Replayed<T> = T & { recordId: string; seq: number; tick: number };

/** This game's combat changes, replayed in record order (WorldState.combat): links, states, 对抗倾向, the fight and
 *  who saw which ability. */
export interface CombatState {
  links: Replayed<CombatLinkChange>[];
  statuses: Replayed<StatusChange>[];
  styles: Replayed<StyleChange>[];
  fights: Replayed<FightChange>[];
  witnessed: Replayed<Witnessed>[];
}

export const emptyCombatState = (): CombatState => ({ links: [], statuses: [], styles: [], fights: [], witnessed: [] });

/** The reducer's step for a record's combat changes. */
export function applyCombat(cs: CombatState, rec: LedgerRecord, tick: number): void {
  const at = { recordId: rec.recordId, seq: rec.sequence, tick };
  for (const x of rec.combatLinks || []) cs.links.push({ ...x, ...at });
  for (const x of rec.statuses || []) cs.statuses.push({ ...x, ...at });
  for (const x of rec.styles || []) cs.styles.push({ ...x, ...at });
  if (rec.fight) cs.fights.push({ ...rec.fight, ...at });
  for (const x of rec.witnessed || []) cs.witnessed.push({ ...x, ...at });
}

/** Precedence of a change's source: the player's word and the panel over the Persona over play over what was filled
 *  in. The pack stands between play and fill: what the original story says is objective, fill never overrides it. */
const RANK: Record<CombatSource | 'pack', number> = { ui: 5, persona: 4, play: 3, pack: 2, fill: 1 };


export interface LinkNow { node: Id; label: string; source: CombatSource | 'pack'; quote?: string;
  /** Reached through what they hold or belong to now (holder, members): that entity. */
  via?: Id;
  /** A link the engine makes, not one written with a label: their own ability (has), an object they hold (holds), an
   *  organization they belong to (member). The label is then the engine's own words (the panel says it in its language). */
  how?: 'has' | 'holds' | 'member' | 'use' }

/** The combat graph's nodes in this game: the pack's (the setting, every entity's abilities, what an entity is in a
 *  fight) and the abilities of the people the story brought in (the player character's, from the Persona). */
const nodeCache = new WeakMap<WorldState, Map<Id, CombatNode>>();
export function combatNodes(L: LoadedPack, state: WorldState): Map<Id, CombatNode> {
  let m = nodeCache.get(state);
  if (m) return m;
  const extra = runtimeAbilities(state);
  m = extra.length ? new Map(L.combat.nodes) : L.combat.nodes;
  for (const { owner, ability: a } of extra) m.set(a.id, { id: a.id, kind: 'ability', name: a.name, gist: a.gist, text: a.text, parts: a.parts, ...(a.visibility ? { visibility: a.visibility } : {}), source_refs: a.source_refs, owner, from_event: a.from_event ?? null, until_event: a.until_event ?? null, ...(a.of ? { of: a.of } : {}) });
  nodeCache.set(state, m);
  return m;
}

/** Who holds which objects and belongs to which organizations at a time (the facts holder and members). */
const tieCache = new WeakMap<WorldState, Map<number, { holds: Map<Id, Id[]>; memberOf: Map<Id, Id[]> }>>();
function tiesAt(state: WorldState, tick: number) {
  let byTick = tieCache.get(state);
  if (!byTick) tieCache.set(state, (byTick = new Map()));
  let t = byTick.get(tick);
  if (t) return t;
  t = { holds: new Map(), memberOf: new Map() };
  for (const k of state.facts.keys()) {
    const i = k.lastIndexOf('|');
    const entity = k.slice(0, i), predicate = k.slice(i + 1);
    if (predicate !== 'holder' && predicate !== 'members') continue;
    const f = factAt(state, entity, predicate, { tick });
    if (!f.known) continue;
    const to = predicate === 'holder' ? t.holds : t.memberOf;
    for (const who of [f.value].flat()) if (typeof who === 'string') to.set(who, [...(to.get(who) || []), entity]);
  }
  // a member of an organization that is itself in a larger one belongs to that too (天草式 in 英国清教)
  const direct = new Map(t.memberOf);
  for (const [who, orgs] of direct) {
    const all = new Set(orgs), todo = [...orgs];
    while (todo.length) for (const o of direct.get(todo.pop()!) || []) if (!all.has(o) && o !== who) { all.add(o); todo.push(o); }
    t.memberOf.set(who, [...all]);
  }
  byTick.set(tick, t);
  return t;
}
/** The objects someone holds and the organizations they belong to now (also through an organization they are in). */
export function tiesOf(state: WorldState, entity: Id, tick = state.clock.lo): { holds: Id[]; memberOf: Id[] } {
  const t = tiesAt(state, tick);
  return { holds: t.holds.get(entity) || [], memberOf: t.memberOf.get(entity) || [] };
}

/** Who holds an object in a fight now: the world's fact; while it does not say, whom an event of the story under way
 *  now, or about to be, hands it to (live: at 15:30 the story was inside the window of the event that gives 滨面 the
 *  ladies' handgun, not yet settled, so the gun taken from him was nobody's). Null: nobody known. */
export function holderOf(L: LoadedPack, state: WorldState, obj: Id): Id | null {
  if (L.predicates.get('holder')?.value_type !== 'entity_ref') return null;
  const v = factAt(state, obj, 'holder', { tick: state.clock.lo });
  if (v.known) return typeof v.value === 'string' ? v.value : null;
  for (const id of eventsOfNow(L, state)) for (const x of L.events.get(id)!.canonical_effects) if (x.op === 'set' && x.fact.entity_id === obj && x.fact.predicate === 'holder' && typeof x.fact.value === 'string') return x.fact.value;
  return null;
}

/** The objects someone holds in a fight now (holderOf of each). */
export function heldBy(L: LoadedPack, state: WorldState, who: Id): Id[] {
  if (L.predicates.get('holder')?.value_type !== 'entity_ref') return [];
  const soon = eventsOfNow(L, state).flatMap((id) => L.events.get(id)!.canonical_effects.flatMap((x) => (x.op === 'set' && 'fact' in x && x.fact.predicate === 'holder' && x.fact.value === who ? [x.fact.entity_id] : [])));
  return [...new Set([...tiesOf(state, who).holds, ...soon])].filter((o) => holderOf(L, state, o) === who);
}

/** What someone is linked to in the combat graph now: what they are written to have — their abilities and links
 *  into the setting in force (the pack's; the Persona's for the player character) — and what comes with what they
 *  hold and belong to now (an object's or an organization's: what it is in a fight, its abilities, its links), with
 *  this game's changes over them in record order. A filled-in link never stands against one from a higher source,
 *  and never takes one away. A state that brings a node (holding a sword) links it too. */
export function linksOf(L: LoadedPack, state: WorldState, entity: Id, tick = state.clock.lo): LinkNow[] {
  const now = new Map<Id, LinkNow>();
  const src = { pack: L, state };
  const base: CombatSource | 'pack' = L.entities.has(entity) ? 'pack' : 'persona';
  const own = (id: Id, source: CombatSource | 'pack', via?: { id: Id; how: 'holds' | 'member' }) => {
    const a = READ(src, id);
    const through = via ? { via: via.id } : {};
    // what kind of being they are first, then what they can do
    for (const l of a.setting) if (!now.has(l.node)) now.set(l.node, { node: l.node, label: l.label, source, ...through, ...(via ? { how: via.how } : {}) });
    // a power first, its uses right after it (whatever order they are written in)
    const powers = a.abilities.filter((x) => x.of === undefined);
    const ordered = [...powers.flatMap((p) => [p, ...a.abilities.filter((x) => x.of === p.id)]), ...a.abilities.filter((x) => x.of !== undefined && !powers.some((p) => p.id === x.of))];
    for (const x of ordered) if (!now.has(x.id)) now.set(x.id, x.of !== undefined ? { node: x.id, label: `use of ${x.of}`, source, ...through, how: via ? via.how : 'use' } : { node: x.id, label: 'has', source, ...through, how: via ? via.how : 'has' });
  };
  own(entity, base);
  const ties = tiesOf(state, entity, tick);
  const nodes = combatNodes(L, state);
  for (const [ids, how, label] of [[ties.holds, 'holds', 'holds'], [ties.memberOf, 'member', 'belongs to']] as const) for (const id of ids) {
    if (nodes.has(id) && !now.has(id)) now.set(id, { node: id, label, source: 'pack', via: id, how });
    own(id, 'pack', { id, how });
  }
  const removedBy = new Map<Id, number>();
  for (const c of state.combat.links) {
    if (c.entity !== entity || !nodes.has(c.node)) continue;
    const cur = now.get(c.node);
    const curRank = cur ? RANK[cur.source] : removedBy.get(c.node) ?? 0;
    if (c.source === 'fill' && (c.removed || curRank > RANK.fill)) continue;
    if (c.removed) { now.delete(c.node); removedBy.set(c.node, RANK[c.source]); continue; }
    now.set(c.node, { node: c.node, label: c.label, source: c.source, ...(c.quote ? { quote: c.quote } : {}) });
  }
  for (const s of statusesOf(state, entity, tick)) if (s.node && nodes.has(s.node) && !now.has(s.node)) now.set(s.node, { node: s.node, label: s.text, source: s.source });
  return [...now.values()];
}

export type StatusNow = Replayed<StatusChange> & { endsAt?: number };

/** Someone's states now: each text's latest change (same text, normalized: replaced; removed: gone), without those
 *  whose time is over (minutes after they came; an event settled since; the thing at work they last while stopped,
 *  or the fight over, since). */
export function statusesOf(state: WorldState, entity: Id, tick = state.clock.lo): StatusNow[] {
  const by = new Map<string, Replayed<StatusChange>>();
  for (const s of state.combat.statuses) {
    if (s.entity !== entity || s.tick > tick) continue;
    const k = normalizeName(s.text);
    if (s.removed) by.delete(k); else by.set(k, s);
  }
  const out: StatusNow[] = [];
  for (const s of by.values()) {
    const u = s.until;
    if (u && u !== 'lasting' && 'minutes' in u) { const end = s.tick + Math.max(1, Math.round(u.minutes)); if (tick >= end) continue; out.push({ ...s, endsAt: end }); continue; }
    if (u && u !== 'lasting' && 'event' in u) { const d = state.dispositions.get(u.event); if (d && d.tick >= s.tick && d.tick <= tick) continue; }
    if (s.while && state.combat.fights.some((f) => f.seq >= s.seq && f.tick <= tick && (!f.ongoing || f.ended?.includes(s.while!)))) continue;
    out.push(s);
  }
  return out;
}

export type Style = Pick<CombatStyleVersion, 'start' | 'force' | 'response' | 'limit' | 'stop'>;

/** Someone's 对抗倾向 now: this game's own (the panel, the Persona, play) over the pack's version in force, which
 *  is over what was filled in. null: nothing says. */
export function styleOf(L: LoadedPack, state: WorldState, entity: Id): { style: Style; source: CombatSource | 'pack' } | null {
  let best: { style: Style; source: CombatSource | 'pack'; rank: number } | null = null;
  const v = READ({ pack: L, state }, entity).combat_style?.version;
  if (v) best = { style: { start: v.start, force: v.force, response: v.response, limit: v.limit, stop: v.stop }, source: L.entities.has(entity) ? 'pack' : 'persona', rank: L.entities.has(entity) ? RANK.pack : RANK.persona };
  for (const s of state.combat.styles) {
    if (s.entity !== entity) continue;
    if (!best || RANK[s.source] >= best.rank) best = { style: s.style, source: s.source, rank: RANK[s.source] };
  }
  return best && { style: best.style, source: best.source };
}

/** Whether a fight is under way now, and who is in it (the latest change: a player's correction in the panel is just
 *  the state from then on). */
export function fightNow(state: WorldState): { ongoing: boolean; participants: Id[]; source: 'player' | 'engine' | 'ui' | null; since: number | null; things: { node: Id; why: string }[] } {
  const fs = state.combat.fights;
  const f = fs[fs.length - 1];
  if (!f) return { ongoing: false, participants: [], source: null, since: null, things: [] };
  // what is at work in it, over this fight's records (a later change keeps the earlier findings; who the player's
  // words were found to mean is 称呼, names.ts)
  const things: { node: Id; why: string }[] = [];
  // (a thing that stopped later is no longer in it: a device burned)
  const gone = new Set<Id>();
  for (let i = fs.length - 1; i >= 0 && fs[i].ongoing; i--) {
    for (const x of fs[i].things || []) if (!gone.has(x.node) && !things.some((y) => y.node === x.node)) things.push(x);
    for (const x of fs[i].ended || []) gone.add(x);
  }
  return { ongoing: f.ongoing, participants: f.participants, source: f.source, since: f.tick, things: f.ongoing ? things.reverse() : [] };
}

/** Whether `who` knows a node, or a part of an ability: public; their own (linked to them now); named as a knower; or
 *  they saw it used. Knowledge is shared across `who`'s mind-cluster (same_body ∪ linked_mind), without leaking any
 *  fighter's own secret abilities to non-knower opponents. */
export function knowsNode(L: LoadedPack, state: WorldState, who: Id, nodeId: Id, part?: AbilityPart | null, links?: readonly ResolvedIdentityLink[]): boolean {
  const n = combatNodes(L, state).get(nodeId);
  if (!n) return false;
  const vis = (part && n.parts?.find((p) => p.part === part)?.visibility) || n.visibility;
  if (!vis || vis.mode === 'public') return true;
  const activeLinks = links ?? resolveIdentityLinks(L.identityLinks?.values(), state.identityLinks || []);
  const cluster = mindClusterOf(activeLinks, who);
  for (const m of cluster) {
    if (vis.knower_ids.includes(m)) return true;
    if (linksOf(L, state, m).some((l) => l.node === nodeId)) return true;
    if (state.combat.witnessed.some((w) => w.node === nodeId && (!w.part || !part || w.part === part) && w.who.includes(m))) return true;
  }
  return false;
}

export interface WalkedNode { node: CombatNode; depth: number; /** whole text (near) or only the gist (further away). */ full: boolean; /** who in the fight reaches it. */ from: Id[]; via: string;
  /** what it was reached from (an entity or a node) and by which link (null: a precedent the entity was in). */ viaFrom: Id; viaLabel: string | null }
export interface Walk { nodes: WalkedNode[]; /** reached but left out for the budget. */ cut: Id[]; chars: number }

/** What a fight needs from the combat graph: from the people in it, the place and the objects used, their links
 *  (depth 1) and their precedents, then outward along node links up to maxDepth. The walk never goes into another
 *  entity (from "magic" it does not reach every magus). Nodes up to fullDepth come whole, further ones as their gist.
 *  Order (what the budget keeps first): what the starts are linked to; up to PRECEDENTS_EACH original fights of the
 *  same two or more of them;
 *  depth 2; further out; then up to PRECEDENTS_EACH other fights of each (those already over in the story first, the
 *  nearest in time first). Within each, the starts take turns, so no one's long history crowds out another's
 *  abilities. Past the budget the rest is left out (listed in cut). */
export const PRECEDENTS_EACH = 3;
export function walkCombat(L: LoadedPack, state: WorldState, starts: Id[], opts: { maxDepth: number; fullDepth: number; budgetChars: number; tick?: number; /** only what holds without filled-in links (what can stand against the player's words). */ objective?: boolean }): Walk {
  const tick = opts.tick ?? state.clock.lo;
  const N = combatNodes(L, state);
  const seen = new Map<Id, { depth: number; from: Set<Id>; viaFrom: Id; viaLabel: string | null; order: number }>();
  const reach = (node: Id, depth: number, from: Id, viaFrom: Id, viaLabel: string | null) => {
    const s = seen.get(node);
    if (!s) { seen.set(node, { depth, from: new Set([from]), viaFrom, viaLabel, order: seen.size }); return true; }
    s.from.add(from);
    if (depth < s.depth) { s.depth = depth; s.viaFrom = viaFrom; s.viaLabel = viaLabel; return true; }
    return false;
  };
  for (const e of starts) {
    let frontier: Id[] = [];
    // a thing at work in the fight (a node): itself first
    if (N.has(e)) { reach(e, 1, e, e, null); frontier.push(e); }
    for (const l of linksOf(L, state, e, tick)) { if (opts.objective && l.source === 'fill') continue; reach(l.node, 1, e, e, l.via && l.via !== l.node ? `${l.label} (through ${l.via}, which they ${l.how === 'holds' ? 'hold' : 'belong to'})` : l.label); frontier.push(l.node); }
    for (const p of L.combat.precedentsOf.get(e) || []) { reach(p, 1, e, e, null); frontier.push(p); }
    for (let d = 2; d <= opts.maxDepth && frontier.length; d++) {
      const next: Id[] = [];
      for (const n of frontier) for (const l of L.combat.linksFrom.get(n) || []) {
        if (!N.has(l.to)) continue;
        const before = seen.get(l.to)?.from.has(e);
        reach(l.to, d, e, n, l.label);
        if (!before) next.push(l.to);
      }
      frontier = next;
    }
  }
  const startSet = new Set(starts);
  const startAt = new Map(starts.map((x, i) => [x, i]));
  const when = (n: CombatNode) => (n.event_id ? eventTime(L, n.event_id) : null);
  const tierOf = (n: CombatNode, depth: number) =>
    n.kind === 'precedent' ? ((n.who || []).filter((x) => startSet.has(x)).length >= 2 ? 1 : 4) : depth <= 1 ? 0 : depth === 2 ? 2 : 3;
  const all = [...seen.entries()].map(([id, s]) => {
    const node = N.get(id)!;
    const from = [...s.from].sort((a, b) => startAt.get(a)! - startAt.get(b)!);
    const t = when(node);
    return { node, depth: s.depth, full: s.depth <= opts.fullDepth, from, viaFrom: s.viaFrom, viaLabel: s.viaLabel, via: `${s.viaFrom} ${s.viaLabel ?? 'was in it'}`, tier: tierOf(node, s.depth), order: s.order,
      // precedents: over in the story before now first, then the nearest in time
      past: t && t.hi <= tick ? 0 : 1, distance: t ? Math.abs(t.lo - tick) : Infinity };
  });
  all.sort((a, b) => a.tier - b.tier || b.from.length - a.from.length || a.past - b.past || a.distance - b.distance || a.order - b.order);
  // a few original fights of the same people come first, the rest with the other fights (live: nine fights two of
  // them were in, most of them side by side, pushed out the rules of the runes and of an esper using magic)
  const shared = new Map<string, number>();
  for (const w of all) {
    if (w.tier !== 1) continue;
    const k = (w.node.who || []).filter((x) => startSet.has(x)).sort().join('|');
    const n = shared.get(k) || 0;
    shared.set(k, n + 1);
    if (n >= PRECEDENTS_EACH) w.tier = 4;
  }
  all.sort((a, b) => a.tier - b.tier || b.from.length - a.from.length || a.past - b.past || a.distance - b.distance || a.order - b.order);
  // the starts take turns within each tier (a node's turn: how many of its first start's came before it there)
  const turns = new Map<string, number>(), each = new Map<Id, number>();
  const ranked: (typeof all[number] & { turn: number })[] = [];
  for (const w of all) {
    if (w.tier === 4) {   // only a few other fights of each
      if (!w.from.some((x) => (each.get(x) || 0) < PRECEDENTS_EACH)) continue;
      w.from.forEach((x) => each.set(x, (each.get(x) || 0) + 1));
    }
    const k = `${w.tier}|${w.from[0]}`;
    const turn = turns.get(k) || 0;
    turns.set(k, turn + 1);
    ranked.push({ ...w, turn });
  }
  const list = ranked.sort((a, b) => a.tier - b.tier || a.turn - b.turn || startAt.get(a.from[0])! - startAt.get(b.from[0])!);
  const nodes: WalkedNode[] = [], cut: Id[] = [];
  let chars = 0;
  for (const w of list) {
    const size = (w.full ? w.node.text.length + (w.node.parts || []).reduce((n, p) => n + p.text.length, 0) : w.node.gist.length) + w.node.name.length + 20;
    if (cut.length || (chars + size > opts.budgetChars && nodes.length)) { cut.push(w.node.id); continue; }   // in order: once over, the rest is out
    chars += size;
    nodes.push({ node: w.node, depth: w.depth, full: w.full, from: w.from, via: w.via, viaFrom: w.viaFrom, viaLabel: w.viaLabel });
  }
  return { nodes, cut, chars };
}
