// 主动敌对 in the review of a reply: grudges the reply (or the player's message) shows someone taking up against the
// player, grudges it settles, a grudge acted on (a fight with its holder began: decided by code), and whether what was
// due came (a grudge or a danger the GM was told to bring): when it did not, the reply is sent back.
import type { GrudgeChange, Id, StoryTime } from '../domain/types';
import type { WorldIndex } from '../domain/world-query';
import { quoteInText, uniq } from '../domain/util';
import { fightNow } from '../combat';
import type { RecordDraft } from '../runtime/types';
import { hostilityRecord } from './record';
import { grudgesNow } from './state';
import type { HostileDue } from './turn';

/** The review's part (evaluate): grudges taken up and settled in this reply. */
export interface HostilityEvalOut {
  grudges?: { who: string; target?: string | null; why: string; quote: string; comes?: { day: number; minute: number } | null }[];
  grudges_ended?: { who: string; target?: string | null; quote: string }[];
  /** where the player character is at the end, most specific first */
  player_places?: string[];
  /** who comes at the player character in this reply (to hurt, rob, corner, threaten) */
  attackers?: string[];
}

/** What the review of this reply needs: what was due in it. */
export interface HostilityReview { due: HostileDue | null; playerId: Id | null }

/** The grudges in force, as the reviewer gets them (to end one the reply settles, or not take one up twice). */
export function grudgesForReview(index: WorldIndex): { who: string; target?: string; why: string }[] {
  return grudgesNow(index.state, index.state.clock.lo, index.identityLinksNow()).map((g) => ({
    who: `${g.holder} | ${index.entityName(g.holder)}`,
    ...(g.target ? { target: `${g.target} | ${index.entityName(g.target)}` } : {}),
    why: g.why,
  }));
}

/** When someone comes who gave no time: the next evening (18:00) at least six hours away. */
export function defaultComes(tick: number): number {
  let t = Math.floor(tick / 1440) * 1440 + 18 * 60;
  while (t < tick + 6 * 60) t += 1440;
  return t;
}

const grudgeKey = (holder: Id, target?: Id | null): string => `${holder}|${target || ''}`;

export function gateHostility(h: HostilityReview, ev: HostilityEvalOut, a: {
  index: WorldIndex; text: string; userText: string; resolve: (x: string) => Id | null; isPerson: (id: Id) => boolean;
  /** what this reply records so far (fights it starts, contacts it makes) */
  records: RecordDraft[]; sceneEnd: StoryTime; draft: boolean;
  /** When false (attempt >= 1), an omitted due grudge warns instead of blocking (stays due next turn). Default true. */
  chanceBlocking?: boolean;
}): { records: RecordDraft[]; violations: string[]; warnings: string[] } {
  const violations: string[] = [], warnings: string[] = [];
  const st = a.index.state;
  const tick = a.sceneEnd.lo;
  const activeLinks = a.index.identityLinksNow();
  const openList = grudgesNow(st, tick, activeLinks);
  const open = new Map(openList.map((g) => [grudgeKey(g.holder, g.target), g]));
  const shown = (q: string) => !!q && (quoteInText(q, a.text) || quoteInText(q, a.userText));
  const changes: GrudgeChange[] = [];
  const name = (id: Id) => a.index.entityName(id);
  const playerCluster = new Set<Id>(h.playerId ? a.index.mindClusterOf(h.playerId) : []);

  // a fight with the holder begins (the player's message or this reply): the grudge is acted on ONLY when the fight
  // involves g.target (or the holder knows the link between g.target and a fighting player-cluster identity).
  const fought = new Set<Id>([...(fightNow(st).ongoing ? fightNow(st).participants : []), ...a.records.flatMap((r) => (r.fight?.ongoing ? r.fight.participants : []))]);
  const fightHitsGrudge = (g: (typeof openList)[number]): boolean => {
    if (!fought.has(g.holder)) return false;
    const gTarget = g.target || h.playerId;
    if (!gTarget) return true;
    if (fought.has(gTarget)) return true;
    for (const p of fought) {
      if (p === g.holder) continue;
      if (playerCluster.has(p) && a.index.knowsIdentityLink(g.holder, p, gTarget)) return true;
    }
    return false;
  };
  for (const g of open.values()) {
    if (fightHitsGrudge(g)) {
      changes.push({ holder: g.holder, ...(g.target ? { target: g.target } : {}), why: g.why, quote: g.quote, comes: g.comes, ended: 'avenged', source: 'play' });
    }
  }
  const acted = new Set(changes.map((c) => grudgeKey(c.holder, c.target)));

  const resolveTarget = (raw: string | null | undefined): Id | undefined => {
    if (!raw || !String(raw).trim()) return undefined;
    const id = a.resolve(String(raw).trim());
    if (!id || !a.isPerson(id)) return undefined;
    return id === h.playerId ? undefined : id;
  };

  for (const x of ev.grudges || []) {
    const who = a.resolve(String(x.who || '').trim());
    const quote = String(x.quote || '').trim();
    if (!who || who === h.playerId || playerCluster.has(who) || !a.isPerson(who)) { warnings.push(`grudge of "${x.who}" left out: not a known person`); continue; }
    if (!shown(quote)) { warnings.push(`grudge of ${name(who)} left out: its words are not in the reply or the player's message`); continue; }
    const target = resolveTarget(x.target);
    const key = grudgeKey(who, target);
    if (acted.has(key)) continue;
    const at = x.comes && Number.isFinite(x.comes.day) && Number.isFinite(x.comes.minute) ? Math.max(tick, Math.round(x.comes.day) * 1440 + Math.round(x.comes.minute)) : null;
    if (open.has(key) && at === null) continue;   // already holds one; nothing new about when
    changes.push({ holder: who, ...(target ? { target } : {}), why: String(x.why || '').trim().slice(0, 200) || open.get(key)?.why || '', quote: quote.slice(0, 300), comes: at ?? defaultComes(tick), source: 'play' });
  }
  for (const x of ev.grudges_ended || []) {
    const who = a.resolve(String(x.who || '').trim());
    if (!who) continue;
    const quote = String(x.quote || '').trim();
    if (!shown(quote)) { warnings.push(`the end of ${name(who)}'s grudge left out: its words are not in the reply`); continue; }
    const explicitTarget = resolveTarget(x.target);
    const targetsToEnd = x.target !== undefined && x.target !== null && String(x.target).trim()
      ? [open.get(grudgeKey(who, explicitTarget))].filter((g): g is NonNullable<typeof g> => !!g)
      : openList.filter((g) => {
          if (g.holder !== who) return false;
          if (!g.target || g.target === h.playerId) return true;
          // Do not let reconciling with civilian playerId clear an alter-ego grudge unless holder knows the link
          // or the reconciliation quote explicitly names that alter-ego.
          if (h.playerId && a.index.knowsIdentityLink(who, h.playerId, g.target)) return true;
          return a.index.allNames(g.target).some((n) => n && quote.includes(n));
        });
    for (const g of targetsToEnd) {
      const key = grudgeKey(g.holder, g.target);
      if (acted.has(key)) continue;
      changes.push({ holder: g.holder, ...(g.target ? { target: g.target } : {}), why: g.why, quote: g.quote, comes: g.comes, ended: 'reconciled', source: 'play' });
    }
  }

  // what was due came: a fight with them begins. The reply was told to stop where the attack begins, so when they come
  // at the player (a hostile contact) and the review saw no fight yet, the code starts it: the player, them, and the
  // people of that contact (live: the reply stopped as a Level 3 raised his hand at the player; the review called it a
  // hostile contact, not a fight)
  let danger: { node: Id; place: Id | null } | undefined;
  let fight: { ongoing: true; participants: Id[]; source: 'engine'; why: string } | undefined;
  if (h.due && a.draft) {
    // who came at the player: the review's attackers and the people of a hostile contact (live: two thugs blocked the
    // player and one reached for her; the review gave neither a fight nor a hostile contact)
    const attackers = uniq([...(ev.attackers || []).map((x) => a.resolve(String(x || '').trim())), ...a.records.filter((r) => r.contact && r.contact.contactKind === 'hostile').flatMap((r) => r.contact!.actors)].filter((x): x is Id => !!x && x !== h.playerId && !playerCluster.has(x) && a.isPerson(x)));
    const started = a.records.some((r) => r.fight?.ongoing);
    const begin = (people: Id[], why: string) => {
      if (!started && h.playerId) fight = { ongoing: true, participants: uniq([h.playerId, ...people]).filter((x) => x === h.playerId || a.isPerson(x)), source: 'engine', why };
    };
    if (h.due.kind === 'grudge') {
      const g = h.due.grudge;
      const gKey = grudgeKey(g.holder, g.target);
      if (acted.has(gKey) || fought.has(g.holder)) {
        if (!acted.has(gKey)) changes.push({ holder: g.holder, ...(g.target ? { target: g.target } : {}), why: g.why, quote: g.quote, comes: g.comes, ended: 'avenged', source: 'play' });
      }
      else if (attackers.includes(g.holder)) {
        begin(attackers, `${name(g.holder)} comes for the player (grudge: ${g.why})`);
        changes.push({ holder: g.holder, ...(g.target ? { target: g.target } : {}), why: g.why, quote: g.quote, comes: g.comes, ended: 'avenged', source: 'play' });
      } else {
        (a.chanceBlocking === false ? warnings : violations).push(`${name(g.holder)} holds a grudge against the player character (${g.why}) and comes for them in this reply, but the reply does not show it. Bring them in where the player character is — waiting on the way, at a door, catching up in the street — and stop where the attack begins; leave what the player character does to the player.`);
      }
    } else {
      if (started || attackers.length) {
        danger = { node: h.due.node.id, place: h.due.from };
        begin(attackers, `${h.due.node.name}`);
      } else {
        warnings.push(`The danger of this place and hour reaches the player character in this reply (${h.due.node.name}), but the reply does not show it. Bring in people of the sort it says, who pick the player character, and stop where the attack begins; leave what the player character does to the player.`);
      }
    }
  }
  const records: RecordDraft[] = [];
  if (changes.length || danger || fight) {
    const summary = [...changes.map((c) => `${name(c.holder)}: ${c.ended ? `grudge over (${c.ended})` : 'grudge against the player'}`), ...(danger ? [`danger: ${a.index.pack.combat.nodes.get(danger.node)?.name || danger.node}`] : []), ...(fight ? ['a fight begins'] : [])].join('; ');
    records.push(hostilityRecord(a.sceneEnd, [], summary, { grudges: uniqChanges(changes), ...(danger ? { danger } : {}), ...(fight && fight.participants.length >= 2 ? { fight } : {}) }));
  }
  return { records, violations, warnings };
}

/** One change per (holder, target) (the last). */
function uniqChanges(list: GrudgeChange[]): GrudgeChange[] {
  const by = new Map<string, GrudgeChange>();
  for (const c of list) by.set(grudgeKey(c.holder, c.target), c);
  return uniq([...by.values()]);
}
