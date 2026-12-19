// What the timeline window's 组织成员 and 常态 views show, worked out from a world index and the story time. The engine
// calls these for the game in play; anything else holding a world (a pack's canon replayed to a time) calls them too.
import type { AddressForm, Id, IdentityLinkMode, IdentityLinkSecrecy, MindProfile, NatureVersion, Occurrence, RelationView } from '../domain/types';
import type { ResolvedIdentityLink } from '../domain/identity-links';
import type { WorldIndex } from '../domain/world-query';
import { aspectReader, aspectWritten } from '../domain/aspects';
import { factAt } from '../domain/reducer';
import { effectTarget, effectToDelta } from '../domain/delta';
import { agoLabel, formatTick } from '../domain/time';
import { memberships } from './integration';
import { pairKey } from '../domain/pack';
import { SCENE_GAP } from '../domain/names';
import { canonicalEntityId } from './canonical-entities';
import { playerIdentityId, playerIdentitySource } from './player-identity';
import { redactDiagnostic } from './diagnostics';

type Origin = { y: number; m: number; d: number } | null;
export interface ProfileBrief {
  source: 'player' | 'play' | 'pack';
  description?: string;
  reference?: string;
  appearances: number;
  last?: string;
}
export interface MembershipView {
  now: { id: Id; name: string; leader: string | null; members: string[]; status: string | null; statusSince: string | null; brief?: ProfileBrief }[];
  changes: { when: string; event: string; org: string; what: 'members' | 'leader'; op: 'set' | 'unset' | 'add' | 'remove'; names: string[]; state: 'occurred' | 'diverged' | 'pending' | 'future' }[];
  hidden: number;
}
/** A relation in force, as a person's 常态 view lists it: with whom, what they are, each side, since when. */
export interface NatureViewData {
  people: { id: Id; name: string; player?: boolean; brief?: ProfileBrief; mind?: MindProfile; versions: (NatureVersion & { from: string | null; until: string | null; state: 'now' | 'ended' | 'later' })[] }[];
  hidden: number;
}

function normalizeViewerId(idx: WorldIndex, id: Id): Id {
  return playerIdentityId(idx, canonicalEntityId(idx, id));
}

function playerIdSet(idx: WorldIndex, player?: Id | null): Set<Id> {
  const out = new Set<Id>();
  for (const raw of [player ?? idx.playerId, playerIdentitySource(idx)]) {
    if (!raw) continue;
    out.add(raw);
    const canon = canonicalEntityId(idx, raw);
    out.add(canon);
    out.add(playerIdentityId(idx, canon));
  }
  return out;
}

/**
 * True when an occurrence/record visibility is visible to the player without spoilers:
 * `public`, OR `restricted`/`secret` whose canonicalized/projected `knower_ids` intersects the player identity set
 * (including bound `playerIdentitySource`).
 */
export function playerVisible(
  idx: WorldIndex,
  visibility: { mode: string; knower_ids: Id[] } | undefined,
  player?: Id | null,
): boolean {
  if (!visibility) return false;
  if (visibility.mode === 'public') return true;
  if (visibility.mode !== 'restricted' && visibility.mode !== 'secret') return false;
  const pset = playerIdSet(idx, player);
  if (!pset.size) return false;
  return (visibility.knower_ids || []).some((k) => pset.has(k) || pset.has(canonicalEntityId(idx, k)) || pset.has(normalizeViewerId(idx, k)));
}

/**
 * True when an identity link is visible in the UI for the given `spoilers` flag and `player`:
 * `spoilers` on, `public`, player (or player's mind-cluster) is an endpoint, or player (or player's mind-cluster) is in `knowerIds`.
 */
export function identityLinkVisible(
  idx: WorldIndex,
  link: ResolvedIdentityLink,
  spoilers: boolean,
  player?: Id | null,
): boolean {
  if (spoilers || link.secrecy === 'public') return true;
  const pset = playerIdSet(idx, player);
  if (!pset.size) return false;
  const mindSet = new Set<Id>(pset);
  for (const pid of pset) {
    for (const m of idx.mindClusterOf(pid)) {
      mindSet.add(m);
      mindSet.add(normalizeViewerId(idx, m));
    }
  }
  const has = (id: Id) => mindSet.has(id) || mindSet.has(canonicalEntityId(idx, id)) || mindSet.has(normalizeViewerId(idx, id));
  if (has(link.a) || has(link.b)) return true;
  return link.knowerIds.some(has);
}

export interface IdentityLinkViewRow {
  a: Id;
  b: Id;
  aName: string;
  bName: string;
  mode: IdentityLinkMode;
  secrecy: IdentityLinkSecrecy;
  knowerIds: Id[];
  knowerNames: string[];
  knowerRedacted: boolean;
  note?: string;
  source: ResolvedIdentityLink['source'];
  player?: boolean;
}

/**
 * Spoiler-safe view of active identity links. Deliberately omits any `hidden` count so blind players
 * never receive meta-spoiler hints that concealed identity links exist.
 */
export function identityLinksView(idx: WorldIndex, spoilers: boolean, player?: Id | null): IdentityLinkViewRow[] {
  const pset = playerIdSet(idx, player);
  const mindSet = new Set<Id>(pset);
  for (const pid of pset) {
    for (const m of idx.mindClusterOf(pid)) {
      mindSet.add(m);
      mindSet.add(normalizeViewerId(idx, m));
    }
  }
  const inPlayerMind = (id: Id) => mindSet.has(id) || mindSet.has(canonicalEntityId(idx, id)) || mindSet.has(normalizeViewerId(idx, id));
  const out: IdentityLinkViewRow[] = [];
  for (const l of idx.identityLinksNow()) {
    if (!identityLinkVisible(idx, l, spoilers, player)) continue;
    const isPlayer = inPlayerMind(l.a) || inPlayerMind(l.b);
    const exposeAllKnowers = spoilers || l.secrecy === 'public';
    const knowerIds = exposeAllKnowers ? [...l.knowerIds] : l.knowerIds.filter(inPlayerMind);
    const knowerRedacted = !exposeAllKnowers && knowerIds.length < l.knowerIds.length;
    out.push({
      a: l.a,
      b: l.b,
      aName: idx.entityName(l.a),
      bName: idx.entityName(l.b),
      mode: l.mode,
      secrecy: l.secrecy,
      knowerIds,
      knowerNames: knowerIds.map((k) => idx.entityName(k)),
      knowerRedacted,
      ...(l.note ? { note: l.note } : {}),
      source: l.source,
      ...(isPlayer ? { player: true } : {}),
    });
  }
  return out;
}

// Build only from the current replay. Book prose can describe future events;
// in the normal view a player-visible appearance unlocks the name, not the whole bio.
function directory(idx: WorldIndex, spoilers: boolean, player = idx.playerId) {
  const s = idx.state, pack = idx.pack;
  const sources = new Map(pack.pack.sources.map(r => [r.id, r]));
  const appearances = new Map<Id, { count: number; last?: string }>();
  const privateCommits = new Set<string>();
  const visibleScenes: Occurrence[] = [];
  const safe = (text: string) => !/[<>{}`]/.test(text) && redactDiagnostic(text) === text ? text.trim() : undefined;
  for (const o of s.occurrences.values()) {
    const record = s.recordById.get(o.recordId);
    if (!playerVisible(idx, record?.visibility, player) || !playerVisible(idx, o.visibility, player) || !['gm','player'].includes(o.origin)) {
      privateCommits.add(o.commitId);
      continue;
    }
    if (o.inProgressOf || record?.evidenceKind !== 'direct') continue;
    visibleScenes.push(o);
    // Keep concealed anonymous senders/posters out of the non-spoiler character roster until unmasked.
    const shownIds = o.anonymous ? o.affected : [...o.actors, ...o.affected];
    for (const id of new Set(shownIds.map(id => playerIdentityId(idx, id)))) {
      appearances.set(id, {count: (appearances.get(id)?.count || 0) + 1, last: safe(o.title)?.slice(0, 100)});
    }
  }
  // Runtime definitions are shared by every beat of a reply, including private
  // beats. A unique, literal mention in a player-visible account can reveal the name,
  // but the description from that mixed reply must still be withheld.
  function addMentions(e: { id: Id; name: string }) {
    if (appearances.has(e.id) || e.name.length < 2 || idx.whoOne(e.name, {exact:true}) !== e.id) return;
    const mentions = visibleScenes.filter(o => o.title.includes(e.name) || o.account.includes(e.name));
    if (mentions.length) appearances.set(e.id, {count: mentions.length, last: safe(mentions.at(-1)!.title)?.slice(0, 100)});
  }
  for (const e of s.runtimeEntities.values()) {
    const r = s.recordById.get(e.recordId);
    if (playerVisible(idx, r?.visibility, player) && privateCommits.has(r!.commitId)) addMentions(e);
  }
  // A visible scene can name a faction without using it as an actor.
  for (const e of pack.entities.values()) if (e.kind === 'organization') addMentions(e);
  function allowed(id: Id) {
    const live = s.runtimeEntities.get(id);
    if (live) {
      const record = s.recordById.get(live.recordId);
      return playerVisible(idx, record?.visibility, player) && (record!.kind === 'persona_seed' ||
        !privateCommits.has(record!.commitId) || appearances.has(id));
    }
    const e = pack.entities.get(id);
    return !!e && !e.source_refs.some(ref => ref.startsWith('gate_'));
  }
  function brief(id: Id): ProfileBrief | undefined {
    const live = s.runtimeEntities.get(id), seen = appearances.get(id);
    if (!allowed(id) || !live && !seen && !spoilers && id !== player) return;
    const record = live && s.recordById.get(live.recordId);
    const canDescribe = live ? record && !privateCommits.has(record.commitId) : spoilers;
    const description = canDescribe ? safe(idx.entityNote(id)) : undefined;
    const source = !live && spoilers && pack.entities.get(id)?.source_refs.map(k => sources.get(k)).find(r => r?.kind === 'primary');
    return {
      source: id === player ? 'player' : live ? 'play' : 'pack',
      description: description && description !== idx.entityName(id) ? description : undefined,
      reference: source ? safe([source.title, source.locator].filter(Boolean).join(' · '))?.slice(0, 140) : undefined,
      appearances: seen?.count ?? 0, last: seen?.last,
    };
  }
  return { allowed, brief };
}

export interface VisibleOrgMembership {
  orgId: Id;
  orgName: string;
  leaderId?: Id;
  memberIds: Id[];
  status?: string;
}

/**
 * Pure ID-preserving visible organization memberships at `tick`, enforcing the exact same
 * `gate_*`, `privateCommits`, `roster.allowed`, and `playerVisible(supportRecord)` gates as `membershipView()`.
 * Every member and leader ID is projected via `playerIdentityId(idx, canonicalEntityId(idx, id))`, deduplicated,
 * and sorted stably by code-point order so homonyms and renames never collide.
 */
export function visibleOrgMemberships(
  idx: WorldIndex,
  tick: number,
  spoilers: boolean,
  player?: Id,
): VisibleOrgMembership[] {
  const s = idx.state, pack = idx.pack;
  const effectivePlayer = player ?? idx.playerId;
  const roster = directory(idx, spoilers, effectivePlayer);
  const members = memberships(idx, tick);
  const visible = (record?: Id) => !record || playerVisible(idx, s.recordById.get(record)?.visibility, effectivePlayer);
  const str = (id: Id, p: string) => {
    const f = factAt(s, id, p, { tick });
    return f.known && visible(f.supportRecordId) && typeof f.value === 'string' ? f.value : null;
  };
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const orgs = [
    ...new Set(
      [...pack.entities.values()]
        .filter((e) => e.kind === 'organization')
        .map((e) => e.id)
        .concat([...s.runtimeEntities.values()].filter((e) => e.kind === 'organization').map((e) => e.id)),
    ),
  ].sort(cmp);
  const out: VisibleOrgMembership[] = [];
  for (const id of orgs) {
    if (!roster.allowed(id)) continue;
    const leaderRaw = str(id, 'leader');
    const leaderId = leaderRaw && roster.allowed(leaderRaw) ? normalizeViewerId(idx, leaderRaw) : undefined;
    const st = factAt(s, id, 'status', { tick });
    const status = st.known && visible(st.supportRecordId) && typeof st.value === 'string' ? st.value : undefined;
    const list = factAt(s, id, 'members', { tick });
    const rawIds = (members.get(id) || []).filter(
      (m) =>
        roster.allowed(m) &&
        visible(list.known ? list.supportRecordId : factAt(s, m, 'affiliation', { tick }).supportRecordId),
    );
    const memberIds = [...new Set(rawIds.map((m) => normalizeViewerId(idx, m)))].sort(cmp);
    const brief = roster.brief(id);
    if (!leaderId && !memberIds.length && !status && !brief) continue;
    out.push({
      orgId: normalizeViewerId(idx, id),
      orgName: idx.entityName(id),
      ...(leaderId ? { leaderId } : {}),
      memberIds,
      ...(status ? { status } : {}),
    });
  }
  return out;
}

/** Organizations at `tick` (leader, members, status and how old it is) and the pack's membership changes; the ones
 *  still to come only with spoilers. */
export function membershipView(idx: WorldIndex, tick: number, origin: Origin, spoilers: boolean): MembershipView {
  const s = idx.state, pack = idx.pack;
  const roster = directory(idx, spoilers);
  const members = memberships(idx, tick);
  const player = idx.playerId;
  const visible = (record?: Id) => !record || playerVisible(idx, s.recordById.get(record)?.visibility, player);
  const str = (id: Id, p: string) => { const f = factAt(s, id, p, { tick }); return f.known && visible(f.supportRecordId) && typeof f.value === 'string' ? f.value : null; };
  const orgs = [...new Set([...pack.entities.values()].filter((e) => e.kind === 'organization').map((e) => e.id).concat([...s.runtimeEntities.values()].filter((e) => e.kind === 'organization').map((e) => e.id)))];
  const now = orgs.filter(roster.allowed).map((id) => {
    const leader = str(id, 'leader');
    // a status holds until another is written: when it was written shows how old it is
    const st = factAt(s, id, 'status', { tick });
    const status = st.known && visible(st.supportRecordId) && typeof st.value === 'string' ? st.value : null;
    const list = factAt(s, id, 'members', {tick});
    const ids = (members.get(id) || []).filter(m => roster.allowed(m) &&
      visible(list.known ? list.supportRecordId : factAt(s, m, 'affiliation', {tick}).supportRecordId));
    return { id, name: idx.entityName(id), brief: roster.brief(id),
      leader: leader && roster.allowed(leader) ? idx.entityName(playerIdentityId(idx, leader)) : null,
      members: [...new Set(ids.map(m => playerIdentityId(idx, m)))].map(m => idx.entityName(m)),
      status, statusSince: status && st.validFrom !== undefined ? `${formatTick(st.validFrom, origin)}, ${agoLabel(st.validFrom, tick)}` : null };
  }).filter((o) => o.leader || o.members.length || o.status || o.brief);
  const changes: MembershipView['changes'] = [];
  let hidden = 0;
  for (const t of pack.timeIndex) {
    const ev = pack.events.get(t.id)!;
    if (ev.visibility.mode !== 'public' || ev.source_refs.some(ref => ref.startsWith('gate_'))) continue;
    const fx = ev.canonical_effects.filter((x) => ['members', 'leader'].includes(effectTarget(x).predicate));
    if (!fx.length) continue;
    const d = s.dispositions.get(t.id)?.disposition;
    const state = d === 'occurred' ? 'occurred' : d === 'diverged' ? 'diverged' : t.hi < tick ? 'pending' : 'future';
    if (state === 'future' && !spoilers) { hidden += fx.length; continue; }
    for (const x of fx) {
      const d = effectToDelta(x);
      const ids = d.op === 'unset' ? [] : [d.value].flat().map(String);
      if (!roster.allowed(d.entity_id) || !ids.every(roster.allowed)) continue;
      const names = [...new Set(ids.map(id => playerIdentityId(idx, id)))].map(id => idx.entityName(id));
      changes.push({ when: formatTick(t.lo, origin), event: ev.title, org: idx.entityName(d.entity_id), what: d.predicate as 'members' | 'leader', op: d.op, names, state } as MembershipView['changes'][number]);
    }
  }
  return { now, changes, hidden };
}

/** 常态 of the people: each version with how it stands (in force now, ended, or not reached). A version not reached
 *  starts at an event still to come: a canon spoiler, shown only with spoilers on. The people the story brought in
 *  (the player character first) are listed like the pack's. With them, their relations in force in this game (the
 *  ones still to come are not shown: they are spoilers and change with play). */
// the 人物 page shows 常态 (every version, the one in force marked) and 思考方式
const WRITTEN = aspectWritten(['nature', 'mind'] as const);
const READ_NOW = aspectReader(['nature'] as const);
export function natureView(idx: WorldIndex, spoilers: boolean, player?: Id | null, origin: Origin = null): NatureViewData {
  const s = idx.state;
  player ??= idx.playerId;
  const roster = directory(idx, spoilers, player), linked = playerIdentitySource(idx);
  const title = (e?: Id | null) => (e ? idx.pack.events.get(e)?.title || e : null);
  const occurred = (e?: Id | null) => !!e && s.dispositions.get(e)?.disposition === 'occurred';
  let hidden = 0;
  const all = [...[...s.runtimeEntities.values()].sort((a, b) => Number(b.id === player) - Number(a.id === player)), ...idx.pack.entities.values()]
    .filter(e => e.kind === 'person' && e.id !== linked && roster.allowed(e.id))
    .map(e => ({ id: e.id, name: e.name, brief: roster.brief(e.id), ...WRITTEN(idx, e.id) }));
  const people: NatureViewData['people'] = all.filter((e) => e.nature?.length || e.mind || e.brief).map((e) => {
    const nowAt = READ_NOW(idx, e.id).nature?.index ?? -1;
    const versions = (e.nature || []).map((v, i) => ({ ...v, from: title(v.from_event), until: spoilers || occurred(v.until_event) ? title(v.until_event) : null,
      state: (i === nowAt ? 'now' : i === 0 || occurred(v.from_event) ? 'ended' : 'later') as 'now' | 'ended' | 'later' }))
      .filter((v) => { if (v.state === 'later' && !spoilers) { hidden++; return false; } return true; });
    return { id: e.id, name: e.name, brief: e.brief, ...(e.id === player ? { player: true } : {}), ...(e.mind ? { mind: e.mind } : {}), versions };
  });
  return { people, hidden };
}

/** 角色关系 as the timeline window shows them, one row a relation: every pair this game knows of (the pack's and those
 *  play or the Persona made) with the relation in force now; with spoilers also the original story's stages whose
 *  events are still to come, and the pairs who have not met yet. */
export interface RelationSide { address?: AddressForm[]; sees: string }
export interface RelationsViewData {
  rows: { a: string; b: string; ids?: [string, string]; player?: boolean; state: 'now' | 'later'; when: string | null; source?: 'pack' | 'persona' | 'play' | 'ui' | 'event'; bond: string; ended?: boolean; ab?: RelationSide; ba?: RelationSide; together?: string }[];
  hidden: number;
}
export function relationsView(idx: WorldIndex, spoilers: boolean, player?: Id | null, origin: Origin = null, canonOnly = false): RelationsViewData {
  const s = idx.state;
  const title = (e?: Id | null) => (e ? idx.pack.events.get(e)?.title || e : null);
  const keys = new Map<string, [Id, Id]>();
  for (const [k, r] of idx.pack.relations) keys.set(k, r.people);
  if (!canonOnly) for (const c of s.relations) keys.set(pairKey(c.people[0], c.people[1]), c.people);
  const sides = (a: Id, vs: RelationView[]) => {
    const one = (v?: RelationView) => (v ? { ...(v.address?.length ? { address: v.address } : {}), sees: v.sees } : undefined);
    const ab = one(vs.find((v) => v.who === a)), ba = one(vs.find((v) => v.who !== a));
    return { ...(ab ? { ab } : {}), ...(ba ? { ba } : {}) };
  };
  let hidden = 0;
  const rows: RelationsViewData['rows'] = [];
  for (const [k, [a, b]] of keys) {
    const base = { a: idx.entityName(a), b: idx.entityName(b), ids: [a,b] as [Id,Id], ...(a === player || b === player ? { player: true } : {}) };
    if (canonOnly) {
      // A branch edit or deletion must not replace the original reference in the Canon tab.
      const stages=idx.pack.relations.get(k)!.stages;
      let current = -1;
      stages.forEach((st,i)=>{
        if(st.from_event===null ? i===0 : s.dispositions.get(st.from_event)?.disposition==='occurred') current=i;
      });
      stages.forEach((st,i)=>{
        if(i<current) return;
        if(i>current && !spoilers){hidden++;return;}
        const d=st.from_event && s.dispositions.get(st.from_event);
        rows.push({...base,state:i===current?'now':'later',source:'pack',
          when:i===current ? d ? formatTick(d.tick,origin) : null : title(st.from_event),
          bond:st.bond,...sides(a,st.views),...(st.together?{together:st.together}:{})});
      });
      continue;
    }
    const rel = idx.relationNow(a, b);
    if (rel) rows.push({ ...base, state: 'now', when: rel.since === null ? null : formatTick(rel.since, origin), source: rel.source, bond: rel.bond, ...(rel.ended ? { ended: true } : {}), ...sides(a, rel.views), ...(rel.together ? { together: rel.together } : {}) });
    (idx.pack.relations.get(k)?.stages || []).forEach((st, i) => {
      // (an event that went otherwise or did not happen brings no stage of the original story: it is not to come)
      if (st.from_event === null ? i === 0 : s.dispositions.has(st.from_event)) return;
      if (!spoilers) { hidden++; return; }
      rows.push({ ...base, state: 'later', when: title(st.from_event), bond: st.bond, ...sides(a, st.views), ...(st.together ? { together: st.together } : {}) });
    });
  }
  const rank = (r: RelationsViewData['rows'][number]) => Number(!r.player) * 2 + Number(r.state === 'later');
  rows.sort((x, y) => Number(!x.player) - Number(!y.player) || (x.a + x.b).localeCompare(y.a + y.b, 'zh') || rank(x) - rank(y));
  return { rows, hidden };
}

/** 称呼 as the inspector shows them (names.ts): the words in force — whom they mean, which step found them, where, and
 *  until when (the player's own word: until taken away) — and the words the player said are not someone. people: what
 *  the panel offers to bind words to (every person, then the rest). */
export interface NamesViewData {
  now: { words: string; id: Id; name: string; source: 'player' | 'fight' | 'reply' | 'ui'; quote: string; why: string; since: string; until: string | null; recordId: string }[];
  denied: { words: string; id: Id; name: string; since: string; recordId: string }[];
  people: string[];
}

export function namesView(idx: WorldIndex, origin: Origin = null): NamesViewData {
  const name = (id: Id) => idx.entityName(id);
  const now = idx.namesNow().filter((n) => idx.entityExists(n.id)).map((n) => ({
    words: n.words, id: n.id, name: name(n.id), source: n.source, quote: n.quote, why: n.why || '', since: formatTick(n.since, origin),
    until: n.source === 'ui' ? null : formatTick(n.last + SCENE_GAP, origin), recordId: n.recordId,
  }));
  const denied = idx.namesDenied().filter((n) => idx.entityExists(n.id)).map((n) => ({ words: n.words, id: n.id, name: name(n.id), since: formatTick(n.since, origin), recordId: n.recordId }));
  const all = [...idx.pack.entities.values(), ...idx.state.runtimeEntities.values()];
  const people = [...new Set([...all.filter((e) => e.kind === 'person'), ...all.filter((e) => e.kind !== 'person')].map((e) => e.name))];
  return { now, denied, people };
}
