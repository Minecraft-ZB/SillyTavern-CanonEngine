import { describe, expect, it } from 'vitest';
import { demoRaw, load } from './helpers';
import { reduce } from '../../src/core/domain/reducer';
import type { LedgerRecord, Occurrence, RuntimeEntity } from '../../src/core/domain/types';
import { WorldIndex } from '../../src/core/domain/world-query';
import { identityCandidates, playerIdentityId, playerIdentitySource, projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { relationshipMap } from '../../src/core/runtime/relationship-map';
import { stateHash } from '../../src/core/runtime/replay';
import { searchRows } from '../../src/v2/search-index';

const pack = load(demoRaw());
const old = 'rt.person.sailor', me = 'rt.player.current', previous = 'rt.player.previous';
const link = (sourceId = old) => ({ packHash: pack.hash, playerIdentity: { sourceId, playerId: me, packHash: pack.hash } });
const time = { lo: 480, hi: 480, precision: 'minute' as const };
const person = (id: string, name: string, aliases: string[] = []): RuntimeEntity =>
  ({ id, kind: 'person', name, aliases, description: name + ' description' });
const event = (occurrenceId: string, mode: Occurrence['visibility']['mode'], origin: Occurrence['origin'] = 'gm'): Occurrence => ({
  occurrenceId, origin, title: 'At the pier', account: 'Two sailors meet', time, outcome: [], causes: [], refPhrases: [],
  actors: [old, me, 'mira'], affected: [old], locations: ['harbor'], visibility: { mode, knower_ids: [old, 'mira'] },
});
const record = (sequence: number, patch: Partial<LedgerRecord>): LedgerRecord => ({
  recordId: 'r' + sequence, branchId: 'branch', commitId: 'c' + sequence, sequence, storyTime: time, kind: 'world_event',
  sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] },
  summary: 'test', evidenceKind: 'direct', ...patch,
});
function setup(extra: LedgerRecord[] = []) {
  const records = [
    record(1, { kind: 'runtime_entity', runtimeEntities: [
      person(old, 'Captain Lee', ['Sailor', 'Skipper']), person('other', 'Captain Lee'), person(previous, 'Sailor'),
    ] }),
    record(2, { occurrences: [event('one', 'public')], names: [{ id: old, words: '旧船长', quote: '旧船长', source: 'ui' }],
      relations: [{ people: [old, 'mira'], bond: 'met yesterday', views: [{ who: old, sees: 'a doctor' }], quote: '', source: 'play' }] }),
    record(3, { kind: 'persona_seed', runtimeEntities: [person(me, 'Player', ['ＳＡＩＬＯＲ'])] }),
    record(4, { relations: [
      { people: ['mira', me], bond: 'friends', views: [{ who: 'mira', sees: 'a sailor' }], quote: '', source: 'play' },
      { people: [old, me], bond: 'duplicate', views: [], quote: '', source: 'play' },
    ] }),
    ...extra,
  ];
  return new WorldIndex(pack, reduce(pack, records));
}

describe('branch-local player identity', () => {
  it('suggests exact aliases, with unique local counts and no auto-merge, including pack and runtime people only', () => {
    const raw = setup([record(5, { relations: [{ people: ['mira', old], bond: 'crew', views: [], quote: '', source: 'play' }] })]);
    const candidates = identityCandidates(raw);
    expect(candidates[0]).toMatchObject({ id: old, matched: true, name: 'Captain Lee', events: 1, relations: 2 });
    expect(candidates.map(x => x.id).sort()).toEqual([old, 'mira', 'other'].sort());
    expect(candidates.find(x => x.id === 'other')?.matched).toBe(false);
    expect(identityCandidates(projectPlayerIdentity(raw, link()))).toEqual(candidates);
    expect(playerIdentityId(raw, old)).toBe(old);
    expect(relationshipMap(raw, 'story', true, me).rows).toHaveLength(3);
  });

  it('merges both sides chronologically, removes self-loops, and counts one shared event only once', () => {
    const projected = projectPlayerIdentity(setup(), link());
    expect(relationshipMap(projected, 'story', true, me).rows).toMatchObject([
      { bond: 'friends', player: true, shared: { count: 1 } },
    ]);
    expect(projected.relationNow('mira', me)?.views).toEqual([{ who: me, sees: 'a doctor' }, { who: 'mira', sees: 'a sailor' }]);
    expect(relationshipMap(projected, 'shared', true, me).rows).toMatchObject([{ ids: [me, 'mira'], shared: { count: 1 } }]);
    const removed = setup([record(5, { relations: [{ people: [old, 'mira'], removed: true, bond: '', views: [], quote: '', source: 'ui' }] })]);
    expect(relationshipMap(projectPlayerIdentity(removed, link()), 'story', true, me).rows).toHaveLength(0);
  });

  it('resolves explicit old references, scene aliases and panel names, without merging a second namesake', () => {
    const idx = projectPlayerIdentity(setup(), link());
    expect(playerIdentityId(idx, old)).toBe(me);
    expect(playerIdentityId(idx, 'other')).toBe('other');
    expect(idx.whoOne(old)).toBe(me);
    expect(idx.whoOne('Skipper', { exact: true })).toBe(me);
    expect(idx.whoOne('旧船长')).toBe(me);
    expect(idx.resolveEntity('Captain Lee').ids.sort()).toEqual([me, 'other'].sort());
    expect(idx.scanEntities('Skipper, Player, 旧船长').map(m => m.id)).toEqual([me]);
    expect(relationshipMap(idx, 'story', false, me, null, {
      floor: 3, rows: [{ name: 'Skipper', affinity: 1, trust: 1, bond: 'crew', quote: 'Skipper' }],
    }).rows).toHaveLength(1);
  });

  it('limits player-by-name recognition to the chosen ID even when all three names are identical', () => {
    const raw = setup([record(5, { kind: 'persona_seed', runtimeEntities: [person(me, 'Captain Lee')] })]);
    const idx = projectPlayerIdentity(raw, link());
    expect(playerIdentitySource(raw)).toBeUndefined();
    expect(playerIdentitySource(idx)).toBe(old);
    expect(idx.whoOne('other', { text: 'Captain Lee', readIds: true })).toBe('other');
    expect(idx.whoIs('Captain Lee', { exact: true }).sort()).toEqual([me, 'other'].sort());
    expect(idx.scanEntities('Captain Lee').map(x => x.id).sort()).toEqual([me, 'other'].sort());
  });

  it('remaps existing knower_ids for the linked player without inferring knowledge from participation', () => {
    const raw = setup([record(5, { occurrences: [
      event('restricted', 'restricted'), event('secret', 'secret'), event('original', 'public', 'canon'),
      event('start', 'public', 'bootstrap'), { ...event('other', 'public'), visibility: { mode: 'public', knower_ids: ['mira'] } },
      { ...event('unaware', 'restricted'), visibility: { mode: 'restricted', knower_ids: ['mira'] } },
    ] })]);
    const idx = projectPlayerIdentity(raw, link());
    expect(idx.state.occurrences.get('one')).toMatchObject({ actors: [me, 'mira'], affected: [me], visibility: { knower_ids: [me, 'mira'] } });
    expect(idx.state.occurrences.get('other')?.visibility.knower_ids).toEqual(['mira']);
    expect(idx.state.occurrences.get('unaware')?.visibility).toEqual({ mode: 'restricted', knower_ids: ['mira'] });
    for (const mode of ['restricted', 'secret']) {
      expect(idx.state.occurrences.get(mode)?.visibility).toEqual({ mode, knower_ids: [me, 'mira'] });
    }
    for (const key of ['original', 'start']) expect(idx.state.occurrences.get(key)).toBe(raw.state.occurrences.get(key));
  });

  it('binds a pack character on request, can switch or undo, and never alters the original replay or database proof', () => {
    const raw = setup(), before = structuredClone(raw.state), proof = searchRows(raw.state.records);
    const idx = projectPlayerIdentity(raw, link());
    expect(projectPlayerIdentity(idx, link())).toBe(idx);
    const swapped = projectPlayerIdentity(idx, link('mira'));
    expect(swapped.whoOne('Doctor Mira')).toBe(me);
    expect(playerIdentityId(swapped, old)).toBe(old);
    expect(projectPlayerIdentity(swapped, { packHash: pack.hash })).toBe(raw);
    expect(raw.state).toEqual(before);
    expect(idx.pack).toBe(raw.pack);
    expect(idx.state.records).toBe(raw.state.records);
    expect(stateHash(idx.state)).toBe(stateHash(raw.state));
    expect(searchRows(idx.state.records)).toEqual(proof);
  });

  it('disables stale or invalid links on absent players, changed profiles, foreign packs and missing people', () => {
    const raw = setup(), empty = new WorldIndex(pack, reduce(pack, []));
    expect(identityCandidates(empty)).toEqual([]);
    expect(projectPlayerIdentity(empty, link())).toBe(empty);
    for (const invalid of [link('missing'), link(me), link(previous), link('harbor'), link('union'),
      { ...link(), packHash: 'new' }, { ...link(), playerIdentity: { ...link().playerIdentity, packHash: 'new' } },
      { ...link(), playerIdentity: { ...link().playerIdentity, playerId: previous } }]) {
      expect(projectPlayerIdentity(raw, invalid)).toBe(raw);
    }
  });
});
