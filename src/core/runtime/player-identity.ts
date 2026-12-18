import { mindClusterOf, projectIdentityLinkChanges, resolveIdentityLinks } from '../domain/identity-links';
import { normalizeName, pairKey } from '../domain/pack';
import type { WorldState } from '../domain/reducer';
import type { Id } from '../domain/types';
import { PLAYER_PREFIX, WorldIndex } from '../domain/world-query';
import { canonicalEntityId } from './canonical-entities';
import type { CampaignData } from './types';

type Binding = Pick<CampaignData, 'playerIdentity' | 'packHash'>;
type Candidate = { id: Id; name: string; description: string; events: number; relations: number; matched: boolean };

/** A binding is a reading of one branch. The raw index remains available for the original line and undo. */
class PlayerIndex extends WorldIndex {
  constructor(readonly raw: WorldIndex, readonly sourceId: Id, state: WorldState) {
    super(raw.pack, state);
  }

  // This branch has an explicit choice. Do not let the usual same-name heuristic
  // also absorb a third person who happens to have a name in common.
  override playerByName(id: Id, _text: string): boolean {
    return id === this.sourceId;
  }

  protected override mapIdentityId(id: Id): Id {
    const canon = canonicalEntityId(this.raw, id);
    return canon === this.sourceId ? this.playerId! : canon;
  }

  override resolveEntity(phrase: string) {
    const ids = [...new Set(super.resolveEntity(phrase).ids.map(id => playerIdentityId(this, id)))];
    return { ids, ambiguous: ids.length > 1 };
  }

  override whoIs(words: unknown, options: Parameters<WorldIndex['whoIs']>[1] = {}) {
    const ids = super.whoIs(words, options);
    if (!ids.includes(this.sourceId)) return ids;
    // Exact name lookups in WorldIndex use the original alias tables directly.
    if (this.nameDenied(String(words ?? ''), this.playerId!)) return ids.filter(id => id !== this.sourceId);
    return [...new Set(ids.map(id => playerIdentityId(this, id)))];
  }

  override scanEntities(text: string) {
    const found = new Map<Id, string>();
    for (const mention of super.scanEntities(text)) {
      const id = playerIdentityId(this, mention.id);
      if (!found.has(id)) found.set(id, mention.phrase);
    }
    return [...found].map(([id, phrase]) => ({ id, phrase }));
  }
}

/** For selected-reply metadata (e.g. scene IDs) held outside the world state. */
export function playerIdentityId(idx: WorldIndex, id: Id): Id {
  return idx instanceof PlayerIndex && id === idx.sourceId ? idx.playerId! : id;
}

export function playerIdentitySource(idx: WorldIndex): Id | undefined {
  return idx instanceof PlayerIndex ? idx.sourceId : undefined;
}

const eligible = (idx: WorldIndex, id: Id) =>
  !!id && !id.startsWith(PLAYER_PREFIX) && idx.entityKind(id) === 'person';

/** Exact names and aliases are suggestions only. Never bind somebody just because their names match. */
export function identityCandidates(index: WorldIndex): Candidate[] {
  const idx = index instanceof PlayerIndex ? index.raw : index;
  if (!idx.playerId || idx.entityKind(idx.playerId) !== 'person') return [];
  const names = new Set(idx.allNames(idx.playerId).map(normalizeName).filter(Boolean));
  const rows = new Map<Id, Candidate>();
  for (const id of [...idx.pack.entities.keys(), ...idx.state.runtimeEntities.keys()]) {
    if (!eligible(idx, id)) continue;
    rows.set(id, { id, name: idx.entityName(id), description: idx.entityNote(id),
      events: 0, relations: 0, matched: idx.allNames(id).some(name => names.has(normalizeName(name))) });
  }
  for (const event of idx.state.occurrences.values()) {
    if (event.origin === 'canon' || event.origin === 'bootstrap') continue;
    for (const id of new Set([...event.actors, ...event.affected])) {
      const row = rows.get(id);
      if (row) row.events++;
    }
  }
  const pairs = new Set<string>();
  for (const rel of idx.state.relations) {
    if (rel.event && idx.state.dispositions.get(rel.event)?.recordId !== rel.eventRecord) continue;
    const key = pairKey(...rel.people);
    if (rel.removed) pairs.delete(key);
    else pairs.add(key);
  }
  for (const pair of pairs) for (const id of pair.split('|')) {
    const row = rows.get(id);
    if (row) row.relations++;
  }
  return [...rows.values()].sort((a, b) => Number(b.matched) - Number(a.matched)
    || b.events - a.events || b.relations - a.relations || a.name.localeCompare(b.name, 'zh'));
}

/** Apply only after replay. Keep the evidence ledger, replay hashes, facts, property and reference pack intact. */
export function projectPlayerIdentity(index: WorldIndex, c: Binding): WorldIndex {
  const idx = index instanceof PlayerIndex ? index.raw : index;
  const link = c.playerIdentity;
  if (!link || link.packHash !== c.packHash || c.packHash !== idx.pack.hash || idx.state.packHash !== c.packHash
    || !idx.playerId || idx.playerId !== link.playerId || idx.entityKind(idx.playerId) !== 'person'
    || typeof link.sourceId !== 'string' || !eligible(idx, link.sourceId)) return idx;
  const { playerId, sourceId } = link;
  if (index instanceof PlayerIndex && index.sourceId === sourceId) return index;
  const id = (x: Id) => x === sourceId ? playerId : x;
  const ids = (list: Id[]) => list.includes(sourceId) ? [...new Set(list.map(id))] : list;
  const state = idx.state;
  const occurrences = new Map(state.occurrences);
  for (const [key, e] of state.occurrences) {
    if (e.origin === 'canon' || e.origin === 'bootstrap') continue;
    const actors = ids(e.actors), affected = ids(e.affected);
    // Being involved does not imply knowing anything: never add playerId unless sourceId itself was already a knower.
    // When sourceId IS already in knower_ids, remap it to playerId so private/restricted knowledge stays unified on the same person.
    const known = e.visibility.knower_ids;
    const knowers = ids(known);
    if (actors === e.actors && affected === e.affected && known === knowers) continue;
    occurrences.set(key, { ...e, actors, affected,
      visibility: known === knowers ? e.visibility : { ...e.visibility, knower_ids: knowers } });
  }
  // Preserve change order. WorldIndex merges changes for one pair, including removals and forms of address.
  const relations: WorldState['relations'] = [];
  for (const r of state.relations) {
    if (!r.people.includes(sourceId)) { relations.push(r); continue; }
    const [a, b] = r.people.map(id);
    if (a !== b) relations.push({ ...r, people: [a, b], views: r.views.map(v => ({ ...v, who: id(v.who) })) });
  }
  const identityLinks = projectIdentityLinkChanges(state.identityLinks || [], id);
  const projectLinkId = (x: Id) => {
    const canon = canonicalEntityId(idx, x);
    return canon === sourceId ? playerId : canon;
  };
  const resolvedLinks = resolveIdentityLinks(idx.pack.identityLinks?.values(), identityLinks, projectLinkId);
  const playerMindCluster = new Set(mindClusterOf(resolvedLinks, playerId));
  return new PlayerIndex(idx, sourceId, {
    ...state, occurrences, relations, identityLinks,
    names: state.names.map(n => n.id === sourceId ? { ...n, id: playerId } : n),
    contacts: state.contacts.map(c => c.actors.includes(sourceId) ? { ...c, actors: ids(c.actors) } : c),
    // A knower of the player's secrets is a third party. Do not turn the player or their own alter-ego/avatar into a tie.
    ties: state.ties.filter(t => !t.who || (t.who !== sourceId && !playerMindCluster.has(projectLinkId(t.who)))),
  });
}
