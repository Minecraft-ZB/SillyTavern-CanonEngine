// Non-destructive read-time projection that folds legacy merged packed entity IDs
// and uniquely matched runtime entities (rt.entity.*) onto canonical pack entities.
// Keeps replay ledger, interpretations, stateHash, and SQL search index untouched.
import { packedEntityId } from '../domain/entity-id';
import { mindClusterOf, projectIdentityLinkChanges, resolveIdentityLinks } from '../domain/identity-links';
import { normalizeName, type LoadedPack } from '../domain/pack';
import { factKey, splitKey, type Transition, type WorldState } from '../domain/reducer';
import type { AddressChange, FactDelta, FactValue, Id, RelationViewChange } from '../domain/types';
import { PLAYER_PREFIX, WorldIndex } from '../domain/world-query';
import type { CampaignData } from './types';

export interface CanonicalProjectionOptions {
  /** Entity IDs that must never be absorbed as a merge source (e.g. playerId, bound playerIdentity.sourceId). */
  protectedIds?: Iterable<Id>;
}

function remapFactValue(pack: LoadedPack, predicate: Id, value: FactValue, mapId: (id: Id) => Id): FactValue {
  const pred = pack.predicates.get(predicate);
  if (!pred) return value;
  if (pred.value_type === 'entity_ref' && typeof value === 'string') return mapId(value);
  if (pred.value_type === 'entity_set' && Array.isArray(value)) {
    return [...new Set(value.map((x) => mapId(String(x))))].sort();
  }
  return value;
}

function remapDelta(pack: LoadedPack, d: FactDelta, mapId: (id: Id) => Id): FactDelta {
  const entity_id = mapId(d.entity_id);
  if (d.op === 'unset') return entity_id === d.entity_id ? d : { ...d, entity_id };
  const value = remapFactValue(pack, d.predicate, d.value, mapId);
  return { ...d, entity_id, value };
}

function mergeTransitionLists(lists: Transition[][]): Transition[] {
  const flat: Transition[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const t of list) {
      const sig = `${t.recordId}|${t.seq}|${t.tick}|${t.op}|${JSON.stringify(t.value ?? null)}|${JSON.stringify(t.change ?? null)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      flat.push(t);
    }
  }
  flat.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  return flat;
}

function mergeAddressChanges(base: AddressChange[] | undefined, next: AddressChange[] | undefined): AddressChange[] | undefined {
  if (!base?.length) return next?.length ? next.map((x) => ({ ...x })) : undefined;
  if (!next?.length) return base.map((x) => ({ ...x }));
  const out = base.map((x) => ({ ...x }));
  for (const c of next) {
    const k = normalizeName(c.term);
    if (!k) continue;
    const idx = out.findIndex((x) => normalizeName(x.term) === k);
    if (idx >= 0) out[idx] = { ...c };
    else out.push({ ...c });
  }
  return out;
}

function remapRelationViews(views: RelationViewChange[], pair: [Id, Id], mapId: (id: Id) => Id): RelationViewChange[] {
  const out: RelationViewChange[] = [];
  for (const v of views) {
    const who = mapId(v.who);
    if (who !== pair[0] && who !== pair[1]) continue;
    const prev = out.find((x) => x.who === who);
    if (prev) {
      const s = v.sees.trim();
      if (s && !prev.sees.includes(s)) prev.sees = prev.sees ? `${prev.sees}；${s}` : s;
      const addr = mergeAddressChanges(prev.address, v.address);
      if (addr?.length) prev.address = addr;
      else delete prev.address;
    } else {
      out.push({
        who,
        sees: v.sees,
        ...(v.address?.length ? { address: v.address.map((a) => ({ ...a })) } : {}),
      });
    }
  }
  return out;
}

/**
 * Compute deterministic legacy packed ID remaps solely from a LoadedPack's aliases:
 * for each alias of entity e, compute packedEntityId(e.kind, alias); if absent from
 * pack.entities and uniquely owned by e, map legacyId -> e.id.
 */
export function buildLegacyPackEntityMap(pack: LoadedPack, protectedIds?: Iterable<Id>): Map<Id, Id> {
  const protectedSet = new Set<Id>(protectedIds || []);
  const owners = new Map<Id, Set<Id>>();
  for (const e of pack.entities.values()) {
    for (const alias of e.aliases) {
      const trimmed = String(alias || '').trim();
      if (!trimmed) continue;
      const oldId = packedEntityId(e.kind, trimmed);
      if (oldId === e.id || pack.entities.has(oldId) || protectedSet.has(oldId)) continue;
      let set = owners.get(oldId);
      if (!set) { set = new Set(); owners.set(oldId, set); }
      set.add(e.id);
    }
  }
  const remap = new Map<Id, Id>();
  for (const [oldId, set] of owners) {
    if (set.size === 1) remap.set(oldId, [...set][0]);
  }
  return remap;
}

/**
 * Compute complete canonical entity remap:
 * 1) Unambiguous legacy merged packed IDs derived from pack entity aliases;
 * 2) Unambiguous non-player runtime entities (rt.entity.*) whose (kind, normalizedName)
 *    uniquely matches a single canonical pack entity and has no competing rt.entity.* twin.
 */
export function buildCanonicalEntityMap(
  pack: LoadedPack,
  state: Pick<WorldState, 'runtimeEntities'> & { identityLinks?: WorldState['identityLinks'] },
  opts: CanonicalProjectionOptions = {},
): Map<Id, Id> {
  const protectedSet = new Set<Id>(opts.protectedIds || []);
  for (const rtId of state.runtimeEntities.keys()) {
    if (rtId.startsWith(PLAYER_PREFIX)) protectedSet.add(rtId);
  }
  const remap = buildLegacyPackEntityMap(pack, protectedSet);
  const rawLinks = resolveIdentityLinks(pack.identityLinks?.values(), state.identityLinks || []);
  const wouldCollapseLink = (src: Id, dst: Id): boolean => {
    if (!rawLinks.length || src === dst) return false;
    const srcCluster = mindClusterOf(rawLinks, src);
    if (srcCluster.length <= 1) return false;
    if (srcCluster.includes(dst)) return true;
    for (const peer of srcCluster) {
      if (peer === src) continue;
      const mappedPeer = remap.get(peer) ?? peer;
      if (mappedPeer === dst) return true;
    }
    return false;
  };
  for (const [oldId, targetId] of [...remap.entries()]) {
    if (wouldCollapseLink(oldId, targetId)) remap.delete(oldId);
  }

  const packByKindName = new Map<string, Set<Id>>();
  for (const e of pack.entities.values()) {
    for (const label of [e.name, ...e.aliases]) {
      const nk = normalizeName(label);
      if (!nk) continue;
      const k = `${e.kind}|${nk}`;
      let set = packByKindName.get(k);
      if (!set) { set = new Set(); packByKindName.set(k, set); }
      set.add(e.id);
    }
  }

  const rtCounts = new Map<string, number>();
  for (const [rtId, re] of state.runtimeEntities) {
    if (!rtId.startsWith('rt.entity.') || protectedSet.has(rtId) || pack.entities.has(rtId)) continue;
    const nk = normalizeName(re.name);
    if (!nk) continue;
    const k = `${re.kind}|${nk}`;
    rtCounts.set(k, (rtCounts.get(k) || 0) + 1);
  }

  for (const [rtId, re] of state.runtimeEntities) {
    if (!rtId.startsWith('rt.entity.') || protectedSet.has(rtId) || pack.entities.has(rtId)) continue;
    const nk = normalizeName(re.name);
    if (!nk) continue;
    const k = `${re.kind}|${nk}`;
    if ((rtCounts.get(k) || 0) !== 1) continue;
    const targets = packByKindName.get(k);
    if (targets && targets.size === 1) {
      const targetId = [...targets][0];
      if (targetId !== rtId && !wouldCollapseLink(rtId, targetId)) remap.set(rtId, targetId);
    }
  }

  return remap;
}

class CanonicalIndex extends WorldIndex {
  constructor(
    readonly raw: WorldIndex,
    readonly remap: ReadonlyMap<Id, Id>,
    state: WorldState,
  ) {
    super(raw.pack, state);
  }

  canonId(id: Id): Id {
    return this.remap?.get(id) ?? id;
  }

  protected override mapIdentityId(id: Id): Id {
    return this.canonId(id);
  }

  override entityExists(id: Id): boolean {
    return super.entityExists(this.canonId(id));
  }

  override entityName(id: Id): string {
    return super.entityName(this.canonId(id));
  }

  override entityNote(id: Id): string {
    return super.entityNote(this.canonId(id));
  }

  override entityKind(id: Id): string {
    return super.entityKind(this.canonId(id));
  }

  override allNames(id: Id): string[] {
    return super.allNames(this.canonId(id));
  }

  override occurrencesForEntity(id: Id): string[] {
    return super.occurrencesForEntity(this.canonId(id));
  }

  override supportingOccurrences(entityId: Id, cp?: Parameters<WorldIndex['supportingOccurrences']>[1]): string[] {
    return super.supportingOccurrences(this.canonId(entityId), cp);
  }

  override factKeyExists(entity: Id, predicate: Id): boolean {
    return super.factKeyExists(this.canonId(entity), predicate);
  }

  override isNameOf(words: string, id: Id): boolean {
    return super.isNameOf(words, this.canonId(id));
  }

  override nameDenied(words: string, id: Id): boolean {
    return super.nameDenied(words, this.canonId(id));
  }

  override relationsOf(id: Id) {
    return super.relationsOf(this.canonId(id));
  }

  override relationNow(a: Id, b: Id) {
    const ca = this.canonId(a), cb = this.canonId(b);
    if (ca === cb) return null;
    return super.relationNow(ca, cb);
  }

  override entityState(entityId: Id, cp?: Parameters<WorldIndex['entityState']>[1], depth = 0) {
    return super.entityState(this.canonId(entityId), cp, depth);
  }

  override resolveEntity(phrase: string) {
    const rawW = String(phrase ?? '').trim();
    if (this.remap.has(rawW)) {
      const target = this.canonId(rawW);
      return { ids: [target], ambiguous: false };
    }
    const ids = [...new Set(super.resolveEntity(phrase).ids.map((id) => this.canonId(id)))];
    return { ids, ambiguous: ids.length > 1 };
  }

  override whoIs(words: unknown, o: Parameters<WorldIndex['whoIs']>[1] = {}) {
    const w = String(words ?? '').trim();
    if (w && this.remap.has(w)) {
      const mapped = this.canonId(w);
      return super.whoIs(mapped, o);
    }
    const ids = super.whoIs(words, o);
    return [...new Set(ids.map((id) => this.canonId(id)))];
  }

  override scanEntities(text: string) {
    const found = new Map<Id, string>();
    for (const mention of super.scanEntities(text)) {
      const id = this.canonId(mention.id);
      if (!found.has(id)) found.set(id, mention.phrase);
    }
    return [...found].map(([id, phrase]) => ({ id, phrase }));
  }
}

/** Resolve any ID through an active CanonicalIndex (including when wrapped by PlayerIndex). */
export function canonicalEntityId(idx: WorldIndex, id: Id): Id {
  let cur: WorldIndex | undefined = idx;
  while (cur) {
    if (cur instanceof CanonicalIndex) return cur.canonId(id);
    cur = (cur as { raw?: WorldIndex }).raw;
  }
  return id;
}

/** Read the active canonical remap map if projection is active on this index. */
export function canonicalEntityMap(idx: WorldIndex): ReadonlyMap<Id, Id> | null {
  let cur: WorldIndex | undefined = idx;
  while (cur) {
    if (cur instanceof CanonicalIndex) return cur.remap;
    cur = (cur as { raw?: WorldIndex }).raw;
  }
  return null;
}

/** Unwrap any read-time projection layers (PlayerIndex / CanonicalIndex) to read the raw replay state. */
export function unprojectedState(idx: WorldIndex): WorldState {
  let cur: WorldIndex = idx;
  while ((cur as { raw?: WorldIndex }).raw) {
    cur = (cur as { raw?: WorldIndex }).raw!;
  }
  return cur.state;
}

/** Apply canonical entity projection after replay, keeping the original ledger and hashes intact. */
export function projectCanonicalEntities(index: WorldIndex, opts: CanonicalProjectionOptions = {}): WorldIndex {
  const base = index instanceof CanonicalIndex ? index.raw : index;
  const protectedIds = [
    ...(opts.protectedIds || []),
    ...(base.playerId ? [base.playerId] : []),
  ];
  const remap = buildCanonicalEntityMap(base.pack, base.state, { protectedIds });
  if (!remap.size) return base;

  const pack = base.pack;
  const state = base.state;
  const mapId = (x: Id) => remap.get(x) ?? x;
  const mapIds = (list: Id[]) => (list.some((x) => remap.has(x)) ? [...new Set(list.map(mapId))] : list);

  const remapFactMap = (source: Map<string, Transition[]>): Map<string, Transition[]> => {
    const buckets = new Map<string, Transition[][]>();
    for (const [k, list] of source) {
      const { entity_id, predicate } = splitKey(k);
      const nextKey = factKey(mapId(entity_id), predicate);
      const mappedList = list.map((t) => {
        const nextVal = t.value !== undefined ? remapFactValue(pack, predicate, t.value, mapId) : undefined;
        const nextChange = t.change
          ? { ...t.change, value: remapFactValue(pack, predicate, t.change.value, mapId) }
          : undefined;
        return {
          ...t,
          ...(t.value !== undefined ? { value: nextVal } : {}),
          ...(nextChange ? { change: nextChange } : {}),
        };
      });
      const existing = buckets.get(nextKey);
      if (existing) existing.push(mappedList);
      else buckets.set(nextKey, [mappedList]);
    }
    const out = new Map<string, Transition[]>();
    for (const [k, lists] of buckets) {
      out.set(k, lists.length === 1 ? lists[0] : mergeTransitionLists(lists));
    }
    return out;
  };

  const facts = remapFactMap(state.facts);
  const idleChanges = remapFactMap(state.idleChanges);

  const occurrences = new Map(state.occurrences);
  for (const [key, o] of state.occurrences) {
    const actors = mapIds(o.actors);
    const affected = mapIds(o.affected);
    const locations = mapIds(o.locations);
    // Same person merged across IDs: preserve private/restricted knowledge under the canonical ID.
    const knowerIds = mapIds(o.visibility.knower_ids);
    const outcomeChanged = o.outcome.some((d) => {
      if (remap.has(d.entity_id)) return true;
      if (d.op === 'unset') return false;
      const pred = pack.predicates.get(d.predicate);
      if (!pred) return false;
      if (pred.value_type === 'entity_ref' && typeof d.value === 'string') return remap.has(d.value);
      if (pred.value_type === 'entity_set' && Array.isArray(d.value)) return d.value.some((v) => remap.has(String(v)));
      return false;
    });
    const outcome = outcomeChanged ? o.outcome.map((d) => remapDelta(pack, d, mapId)) : o.outcome;
    if (
      actors === o.actors &&
      affected === o.affected &&
      locations === o.locations &&
      knowerIds === o.visibility.knower_ids &&
      outcome === o.outcome
    ) {
      continue;
    }
    occurrences.set(key, {
      ...o,
      actors,
      affected,
      locations,
      outcome,
      visibility: knowerIds === o.visibility.knower_ids ? o.visibility : { ...o.visibility, knower_ids: knowerIds },
    });
  }

  const relations: WorldState['relations'] = [];
  for (const r of state.relations) {
    const a = mapId(r.people[0]);
    const b = mapId(r.people[1]);
    if (a === b) continue; // drop self-loop after canonical merge
    const changedPeople = a !== r.people[0] || b !== r.people[1];
    const changedViews = r.views.some((v) => remap.has(v.who));
    if (!changedPeople && !changedViews) {
      relations.push(r);
      continue;
    }
    const pair: [Id, Id] = [a, b];
    relations.push({
      ...r,
      people: pair,
      views: remapRelationViews(r.views, pair, mapId),
    });
  }

  const runtimeEntities = new Map<Id, WorldState['runtimeEntities'] extends Map<Id, infer V> ? V : never>();
  for (const [rtId, re] of state.runtimeEntities) {
    if (!remap.has(rtId)) runtimeEntities.set(rtId, re);
  }

  const names = state.names.map((n) => (remap.has(n.id) ? { ...n, id: mapId(n.id) } : n));
  const contacts = state.contacts.map((c) => (c.actors.some((x) => remap.has(x)) ? { ...c, actors: mapIds(c.actors) } : c));
  const ties = state.ties.map((t) => (t.who && remap.has(t.who) ? { ...t, who: mapId(t.who) } : t));
  const identityLinks = projectIdentityLinkChanges(state.identityLinks || [], mapId);

  return new CanonicalIndex(base, remap, {
    ...state,
    facts,
    idleChanges,
    occurrences,
    relations,
    identityLinks,
    runtimeEntities,
    names,
    contacts,
    ties,
  });
}

/**
 * Migrate an active playerIdentity binding across a pack update so a valid binding
 * does not silently break when packHash changes or sourceId was merged into a canonical person.
 */
export function resolveUpdatedPlayerIdentity(
  oldPackHash: string,
  newPack: LoadedPack,
  prevState: Pick<WorldState, 'runtimeEntities'> | undefined,
  link: CampaignData['playerIdentity'],
): CampaignData['playerIdentity'] {
  if (!link || link.packHash !== oldPackHash) return link;
  if (newPack.entities.get(link.sourceId)?.kind === 'person') {
    return { ...link, packHash: newPack.hash };
  }
  const legacyMap = buildLegacyPackEntityMap(newPack, [link.playerId]);
  const legacyTarget = legacyMap.get(link.sourceId);
  if (legacyTarget && newPack.entities.get(legacyTarget)?.kind === 'person') {
    return { ...link, sourceId: legacyTarget, packHash: newPack.hash };
  }
  if (prevState) {
    const rtMap = buildCanonicalEntityMap(newPack, prevState, { protectedIds: [link.playerId] });
    const rtTarget = rtMap.get(link.sourceId);
    if (rtTarget && newPack.entities.get(rtTarget)?.kind === 'person') {
      return { ...link, sourceId: rtTarget, packHash: newPack.hash };
    }
    if (prevState.runtimeEntities.get(link.sourceId)?.kind === 'person') {
      return { ...link, packHash: newPack.hash };
    }
  }
  return link;
}
