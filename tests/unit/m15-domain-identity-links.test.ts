import { describe, expect, it } from 'vitest';
import * as V from '../../src/core/generated/validators.js';
import { validatePack } from '../../src/core/domain/pack';
import { applyRecord, emptyState } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import {
  bodyClusterOf,
  identityLinkPairKey,
  knowsIdentityLink,
  mindClusterOf,
  projectIdentityLinkChanges,
  resolveIdentityLinks,
  sameBodyPeers,
  sameMindPeers,
} from '../../src/core/domain/identity-links';
import { hasIndependentMindCue, hasLinkedMindCue, packedEntityId } from '../../src/core/domain/entity-id';
import { buildCanonicalEntityMap, projectCanonicalEntities } from '../../src/core/runtime/canonical-entities';
import { projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { interpretationEntities, stateHash } from '../../src/core/runtime/replay';
import { identityLinksView, identityLinkVisible, playerVisible } from '../../src/core/runtime/views';
import { PROMPTS } from '../../src/core/runtime/prompts';
import type { CanonPack, LedgerRecord, PackIdentityLink } from '../../src/core/domain/types';
import type { Interpretation } from '../../src/core/runtime/types';
import {
  addAliasMerge,
  computeSourceAutoAliases,
  emptyAliasConfig,
  findDuplicatePersonCandidates,
  isHighConfidenceAliasCandidate,
  mergeHighConfidenceCandidates,
  normalizeAliasConfig,
  personPairKey,
  removeAliasMerge,
  removeAllAutoAliasRules,
  removeAutoIdentityLinks,
  removeIdentityLink,
  removeRejectedIdentityLink,
  upsertIdentityLink,
  validateAliasConfig,
} from '../../src/hosts/sillytavern/atlas-aliases';
import type { Cache } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { demoRaw } from './helpers';

function packWithPeople(extraPeople: { id: string; name: string; aliases?: string[] }[] = [], links?: PackIdentityLink[]): CanonPack {
  const raw = demoRaw() as CanonPack;
  const defaults = [{ id: 'tomas', name: 'Tomas', aliases: [] as string[] }];
  for (const p of [...defaults, ...extraPeople]) {
    if (raw.entities.some((e) => e.id === p.id)) continue;
    raw.entities.push({
      id: p.id,
      name: p.name,
      aliases: p.aliases || [],
      kind: 'person',
      static_description: `${p.name} description`,
      source_refs: ['example-source'],
      aspects: {
        combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }],
      },
    });
  }
  if (links) raw.identity_links = links;
  return raw;
}

function makeRec(overrides: Partial<LedgerRecord> & { recordId: string; sequence: number }): LedgerRecord {
  return {
    commitId: 'c1',
    branchId: 'b1',
    kind: 'identity_link',
    storyTime: { lo: 100, hi: 100, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: 'identity link change',
    evidenceKind: 'direct',
    ...overrides,
  };
}

describe('M15 schemas & validators', () => {
  it('validates CanonPack.identity_links and rejects malformed variants', () => {
    const valid = packWithPeople(
      [
        { id: 'alt-mira', name: 'Shadow Mira' },
        { id: 'avatar-mira', name: 'Astral Mira' },
      ],
      [
        {
          people: ['mira', 'alt-mira'],
          mode: 'same_body',
          secrecy: 'restricted',
          knower_ids: ['tomas'],
          note: 'Night vigilante alter-ego',
          source_refs: ['example-source'],
        },
        {
          people: ['alt-mira', 'avatar-mira'],
          mode: 'linked_mind',
          secrecy: 'secret',
          knower_ids: [],
        },
      ],
    );
    expect(V.pack(valid)).toBe(true);
    const res = validatePack(valid);
    expect(res.ok).toBe(true);
    expect(res.loaded!.identityLinks.size).toBe(2);

    // Invalid mode
    const badMode = JSON.parse(JSON.stringify(valid));
    badMode.identity_links[0].mode = 'clone';
    expect(V.pack(badMode)).toBe(false);

    // Additional property rejected
    const badExtra = JSON.parse(JSON.stringify(valid));
    badExtra.identity_links[0].extra = true;
    expect(V.pack(badExtra)).toBe(false);

    // Self-pair rejected by uniqueItems in schema
    const selfPair = JSON.parse(JSON.stringify(valid));
    selfPair.identity_links[0].people = ['mira', 'mira'];
    expect(V.pack(selfPair)).toBe(false);
  });

  it('validates evaluate.schema.json identity_links and grudges.target without clashing prompt enums', () => {
    const baseEval = {
      decision: 'retain',
      scene_end: null,
      claim_checks: [],
      transitions: [],
      occurrences: [],
      state_claims: [],
      player_actions: [],
      violations: [],
      hard_checks: [],
      grudges: [{ who: 'tomas', target: 'alt-mira', why: 'ambushed', quote: 'I will get you', comes: null }],
      identity_links: [
        { action: 'reveal', people: ['mira', 'alt-mira'], link_mode: null, secrecy: 'restricted', knowers: ['tomas'], note: null, quote: 'She pulled off her mask' },
        { action: 'create', people: ['mira', 'avatar-mira'], link_mode: 'linked_mind', secrecy: 'secret', knowers: [], note: 'astral body', quote: 'Her mind split into the avatar' },
      ],
    };
    expect(V.evaluate(baseEval)).toBe(true);

    const badAction = JSON.parse(JSON.stringify(baseEval));
    badAction.identity_links[0].action = 'merge';
    expect(V.evaluate(badAction)).toBe(false);

    // Ensure PROMPTS.evaluate enum annotation still works cleanly (no clash on existing enums)
    expect(PROMPTS.evaluate).toContain('"decision":"retain|repair|conflict"');
    expect(PROMPTS.evaluate).toContain('"visibility":"public|restricted|secret"');
    expect(PROMPTS.evaluate).toContain('"channel":"in_person|direct_message|group_channel|public_media"');
  });
});

describe('M15 pack lint & deterministic hash normalization', () => {
  it('enforces lint errors and warnings on identity_links', () => {
    const raw = packWithPeople(
      [
        { id: 'alt-a', name: 'Alt A' },
        { id: 'alt-b', name: 'Alt B' },
      ],
      [
        { people: ['mira', 'alt-a'], mode: 'same_body', secrecy: 'public', knower_ids: ['tomas'] }, // warn: public with knowers
        { people: ['alt-a', 'alt-b'], mode: 'same_body', secrecy: 'restricted', knower_ids: [] }, // warn: restricted without knowers
        { people: ['mira', 'alt-b'], mode: 'linked_mind', secrecy: 'secret', knower_ids: ['mira', 'harbor'] }, // error: contradicts same_body chain; warns: self & non-person knower
      ],
    );
    const res = validatePack(raw);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.message.includes('contradicts an existing same_body chain'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('public identity_link ignores knower_ids'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('restricted identity_link has no knower_ids'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('inherently knows'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('normally lists person entities'))).toBe(true);

    // Non-person endpoint & duplicate pair
    const badEndpoints = packWithPeople([{ id: 'alt-a', name: 'Alt A' }], [
      { people: ['mira', 'harbor'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      { people: ['mira', 'alt-a'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      { people: ['alt-a', 'mira'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ]);
    const res2 = validatePack(badEndpoints);
    expect(res2.ok).toBe(false);
    expect(res2.errors.some((e) => e.message.includes('identity_links must connect two person entities'))).toBe(true);
    expect(res2.errors.some((e) => e.message.includes('duplicate identity_link'))).toBe(true);
  });

  it('hashes identity_links order-independently', () => {
    const p1 = packWithPeople(
      [
        { id: 'alt-a', name: 'Alt A' },
        { id: 'alt-b', name: 'Alt B' },
      ],
      [
        { people: ['mira', 'alt-a'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['tomas', 'alt-b'] },
        { people: ['alt-a', 'alt-b'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
      ],
    );
    const p2 = packWithPeople(
      [
        { id: 'alt-a', name: 'Alt A' },
        { id: 'alt-b', name: 'Alt B' },
      ],
      [
        { people: ['alt-b', 'alt-a'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
        { people: ['alt-a', 'mira'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['alt-b', 'tomas'] },
      ],
    );
    const l1 = validatePack(p1).loaded!;
    const l2 = validatePack(p2).loaded!;
    expect(l1.hash).toBe(l2.hash);
  });
});

describe('M15 identity-links pure domain clustering & secrecy', () => {
  it('separates mind-clusters from body-clusters and preserves per-edge secrecy', () => {
    const links = resolveIdentityLinks([
      { people: ['a', 'b'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['k1'] },
      { people: ['b', 'c'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
      { people: ['k1', 'k2'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ]);

    expect(identityLinkPairKey('b', 'a')).toBe('a|b');
    expect(mindClusterOf(links, 'a')).toEqual(['a', 'b', 'c']);
    expect(mindClusterOf(links, 'c')).toEqual(['a', 'b', 'c']);
    expect(bodyClusterOf(links, 'a')).toEqual(['a', 'b']);
    expect(bodyClusterOf(links, 'c')).toEqual(['c']);
    expect(sameBodyPeers(links, 'a')).toEqual(['b']);
    expect(sameBodyPeers(links, 'c')).toEqual([]);
    expect(sameMindPeers(links, 'c')).toEqual(['a', 'b']);

    // Per-edge secrecy: k1 knows a↔b, does NOT know b↔c or a↔c
    expect(knowsIdentityLink(links, 'k1', 'a', 'b')).toBe(true);
    expect(knowsIdentityLink(links, 'k1', 'b', 'c')).toBe(false);
    expect(knowsIdentityLink(links, 'k1', 'a', 'c')).toBe(false);
    // Mind-cluster viewer inheritance: k2 shares mind with k1, so k2 knows a↔b (still not b↔c)
    expect(knowsIdentityLink(links, 'k2', 'a', 'b')).toBe(true);
    expect(knowsIdentityLink(links, 'k2', 'a', 'c')).toBe(false);
    // Outsider knows nothing; self knows whole own cluster
    expect(knowsIdentityLink(links, 'outsider', 'a', 'b')).toBe(false);
    expect(knowsIdentityLink(links, 'a', 'a', 'c')).toBe(true);
    expect(knowsIdentityLink(links, 'c', 'a', 'b')).toBe(true);
  });

  it('replays monotonic play reveals and authoritative ui edits', () => {
    const packLinks: PackIdentityLink[] = [
      { people: ['a', 'b'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
    ];
    const resolved = resolveIdentityLinks(packLinks, [
      { a: 'a', b: 'b', addKnowers: ['k1', 'a'], quote: 'k1 saw it', source: 'play', seq: 1 },
      // play cannot downgrade same_body -> linked_mind or remove
      { a: 'a', b: 'b', mode: 'linked_mind', removed: true, quote: 'bad', source: 'play', seq: 2 },
      { a: 'a', b: 'b', secrecy: 'public', quote: 'announced', source: 'play', seq: 3 },
      // ui can override secrecy/knowers and delete
      { a: 'a', b: 'b', secrecy: 'restricted', addKnowers: ['k2'], note: 'manual fix', quote: 'ui', source: 'ui', seq: 4 },
    ]);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      a: 'a',
      b: 'b',
      mode: 'same_body',
      secrecy: 'restricted',
      knowerIds: ['k2'],
      note: 'manual fix',
      source: 'ui',
    });

    const afterDelete = resolveIdentityLinks(packLinks, [
      { a: 'a', b: 'b', removed: true, quote: 'ui delete', source: 'ui', seq: 1 },
    ]);
    expect(afterDelete).toEqual([]);
  });

  it('projects changes and drops collapsed self-links', () => {
    const projected = projectIdentityLinkChanges(
      [
        { a: 'old_a', b: 'old_b', mode: 'same_body', addKnowers: ['old_a', 'old_k'], quote: 'q', source: 'play' },
        { a: 'old_a', b: 'canon_a', mode: 'same_body', quote: 'q2', source: 'play' },
      ],
      (id) => (id === 'old_a' ? 'canon_a' : id === 'old_k' ? 'canon_k' : id),
    );
    expect(projected).toHaveLength(1);
    expect(projected[0]).toMatchObject({ a: 'canon_a', b: 'old_b', addKnowers: ['canon_k'] });
  });
});

describe('M15 reducer, WorldIndex, replay, canonical & player projections, and views', () => {
  it('wires WorldState, WorldIndex, playerByName guard, stateHash, and interpretationEntities', () => {
    const loaded = validatePack(
      packWithPeople(
        [{ id: 'alt-mira', name: 'Mira Shadow' }],
        [{ people: ['mira', 'alt-mira'], mode: 'same_body', secrecy: 'secret', knower_ids: [] }],
      ),
    ).loaded!;
    const state = emptyState(loaded);
    const hashBefore = stateHash(state);
    // Seed player entity + runtime linked-mind avatar sharing a name token with player
    applyRecord(
      state,
      makeRec({
        recordId: 'r_seed',
        sequence: 1,
        kind: 'persona_seed',
        runtimeEntities: [
          { id: 'rt.player.chenming.1', name: '陈明', aliases: [], kind: 'person', description: 'PC' },
          { id: 'rt.entity.avatar.1', name: '陈明·灵身', aliases: [], kind: 'person', description: 'Avatar' },
          { id: 'rt.entity.twin.1', name: '陈明·路人', aliases: [], kind: 'person', description: 'Unrelated namesake' },
        ],
      }),
    );
    const hashWithSeed = stateHash(state);
    expect(hashWithSeed).toBe(hashBefore); // no identityLinks records yet -> no extra hash field

    applyRecord(
      state,
      makeRec({
        recordId: 'r_link',
        sequence: 2,
        identityLinks: [
          { a: 'rt.player.chenming.1', b: 'rt.entity.avatar.1', mode: 'linked_mind', secrecy: 'secret', quote: 'split', source: 'play' },
        ],
      }),
    );
    expect(stateHash(state)).not.toBe(hashWithSeed);

    const idx = new WorldIndex(loaded, state);
    expect(idx.mindClusterOf('rt.player.chenming.1')).toEqual(['rt.entity.avatar.1', 'rt.player.chenming.1']);
    expect(idx.bodyClusterOf('rt.player.chenming.1')).toEqual(['rt.player.chenming.1']);
    // playerByName MUST NOT absorb linked avatar, while still recognizing unrelated namesake when text only says 陈明
    expect(idx.playerByName('rt.entity.avatar.1', '陈明说话')).toBe(false);
    expect(idx.playerByName('rt.entity.twin.1', '陈明说话')).toBe(true);

    const interp = {
      sceneEntities: [],
      stateClaims: [],
      records: [
        {
          ...makeRec({
            recordId: 'r_rev',
            sequence: 3,
            identityLinks: [{ a: 'mira', b: 'alt-mira', addKnowers: ['tomas'], quote: 'saw', source: 'play' }],
          }),
        },
      ],
    } as unknown as Interpretation;
    const ents = interpretationEntities(interp);
    expect([...ents]).toEqual(expect.arrayContaining(['mira', 'alt-mira', 'tomas']));
  });

  it('prevents canonical projection from collapsing identity-linked rt.entity onto its partner', () => {
    const loaded = validatePack(
      packWithPeople([{ id: 'bruce', name: 'Bruce', aliases: ['Dark Knight'] }]),
    ).loaded!;
    const state = emptyState(loaded);
    applyRecord(
      state,
      makeRec({
        recordId: 'r_rt',
        sequence: 1,
        kind: 'runtime_entity',
        runtimeEntities: [
          { id: 'rt.entity.dk', name: 'Dark Knight', aliases: [], kind: 'person', description: 'Alter ego' },
          { id: 'rt.entity.mira_dup', name: 'Mira', aliases: [], kind: 'person', description: 'Duplicate of Mira' },
        ],
        identityLinks: [
          { a: 'bruce', b: 'rt.entity.dk', mode: 'same_body', secrecy: 'secret', addKnowers: ['rt.entity.mira_dup'], quote: 'alter', source: 'play' },
        ],
      }),
    );

    const map = buildCanonicalEntityMap(loaded, state);
    expect(map.has('rt.entity.dk')).toBe(false); // MUST NOT collapse onto bruce
    expect(map.get('rt.entity.mira_dup')).toBe('mira'); // unlinked duplicate still projects cleanly

    const projected = projectCanonicalEntities(new WorldIndex(loaded, state));
    const links = projected.identityLinksNow();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ a: 'bruce', b: 'rt.entity.dk', knowerIds: ['mira'] });
    expect(projected.knowsIdentityLink('rt.entity.mira_dup', 'bruce', 'rt.entity.dk')).toBe(true);
  });

  it('projects pack & runtime identity_links through playerIdentity while keeping partner separate and sealing views', () => {
    const loaded = validatePack(
      packWithPeople(
        [
          { id: 'alt-mira', name: 'Shadow Mira' },
          { id: 'npc-a', name: 'Alice' },
          { id: 'npc-b', name: 'Masked Alice' },
          { id: 'npc-c', name: 'Hidden Third' },
        ],
        [
          { people: ['mira', 'alt-mira'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
          { people: ['npc-a', 'npc-b'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['mira', 'tomas'] },
          { people: ['npc-b', 'npc-c'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
        ],
      ),
    ).loaded!;
    const state = emptyState(loaded);
    applyRecord(
      state,
      makeRec({
        recordId: 'r_seed',
        sequence: 1,
        kind: 'persona_seed',
        runtimeEntities: [{ id: 'rt.player.mira.1', name: 'Mira', aliases: [], kind: 'person', description: 'PC' }],
      }),
    );
    applyRecord(
      state,
      makeRec({
        recordId: 'r_tie',
        sequence: 2,
        kind: 'player_tie',
        tie: { who: 'alt-mira', name: 'Shadow Mira', level: 'secrets', about: 'self', quote: 'q', source: 'play' },
      }),
    );
    applyRecord(
      state,
      makeRec({
        recordId: 'r_tie2',
        sequence: 3,
        kind: 'player_tie',
        tie: { who: 'tomas', name: 'Tomas', level: 'identity', about: 'friend', quote: 'q', source: 'play' },
      }),
    );

    const raw = new WorldIndex(loaded, state);
    const pIdx = projectPlayerIdentity(raw, {
      packHash: loaded.hash,
      playerIdentity: { playerId: 'rt.player.mira.1', sourceId: 'mira', packHash: loaded.hash },
    });

    // Pack link (mira, alt-mira) projected to (rt.player.mira.1, alt-mira), keeping alt-mira separate!
    expect(pIdx.sameBodyPeers('rt.player.mira.1')).toEqual(['alt-mira']);
    expect(pIdx.sameBodyPeers('mira')).toEqual(['alt-mira']);
    // Third-party link knower_ids projected mira -> rt.player.mira.1
    expect(pIdx.knowsIdentityLink('rt.player.mira.1', 'npc-a', 'npc-b')).toBe(true);
    expect(pIdx.knowsIdentityLink('rt.player.mira.1', 'npc-b', 'npc-c')).toBe(false);
    // Player's own alter-ego filtered out of ties, while third-party Tomas remains
    expect(pIdx.state.ties.map((t) => t.who)).toEqual(['tomas']);

    // playerVisible: supports secret + bound sourceId
    expect(playerVisible(pIdx, { mode: 'secret', knower_ids: ['mira'] })).toBe(true);
    expect(playerVisible(pIdx, { mode: 'secret', knower_ids: ['tomas'] })).toBe(false);
    expect(playerVisible(pIdx, { mode: 'restricted', knower_ids: ['rt.player.mira.1'] })).toBe(true);

    // identityLinksView anti-spoiler: blind mode sees own link + npc-a↔npc-b (with tomas redacted!), NEVER npc-b↔npc-c
    const blindRows = identityLinksView(pIdx, false);
    expect(blindRows.map((r) => `${r.a}|${r.b}`)).toEqual(['alt-mira|rt.player.mira.1', 'npc-a|npc-b']);
    const npcLink = blindRows.find((r) => r.a === 'npc-a')!;
    expect(npcLink.knowerIds).toEqual(['rt.player.mira.1']);
    expect(npcLink.knowerRedacted).toBe(true);
    // No hidden count property exists
    expect(Array.isArray(blindRows)).toBe(true);

    // Spoiler mode exposes all 3 links and full unredacted knowers
    const spoilerRows = identityLinksView(pIdx, true);
    expect(spoilerRows).toHaveLength(3);
    const npcLinkFull = spoilerRows.find((r) => r.a === 'npc-a')!;
    expect(npcLinkFull.knowerIds).toEqual(['rt.player.mira.1', 'tomas']);
    expect(npcLinkFull.knowerRedacted).toBe(false);

    // Verify identityLinkVisible directly for completely blind unrelated player
    const unlinkedIdx = new WorldIndex(loaded, state);
    const secretNpcEdge = unlinkedIdx.identityLinksNow().find((l) => l.a === 'npc-b' && l.b === 'npc-c')!;
    expect(identityLinkVisible(unlinkedIdx, secretNpcEdge, false, 'rt.player.mira.1')).toBe(false);
    expect(identityLinkVisible(unlinkedIdx, secretNpcEdge, true, 'rt.player.mira.1')).toBe(true);
  });
});

describe('M15 entity-id cues & atlas-aliases.ts Wave 2 contract', () => {
  it('detects linked-mind and independent-mind cues genre-agnostically', () => {
    expect(hasLinkedMindCue('本体与神念分身共享意识与记忆')).toBe(true);
    expect(hasLinkedMindCue('remote avatar telepathically linked with one mind in two bodies')).toBe(true);
    expect(hasLinkedMindCue('普通的同班同学与好友')).toBe(false);
    expect(hasIndependentMindCue('拥有独立意识的克隆体，不共享记忆')).toBe(true);
    expect(hasIndependentMindCue('autonomous clone with independent mind and separate memories')).toBe(true);
    expect(hasIndependentMindCue('共享记忆的精神化身')).toBe(false);
  });

  it('supports CRUD, canonical remapping, bulk undo, and hard anti-merge invariants', () => {
    let cfg = emptyAliasConfig();
    expect(normalizeAliasConfig(cfg)).toEqual({ version: 1, merges: [], dismissed: [] });

    // Create manual & AI links
    cfg = upsertIdentityLink(cfg, {
      a: '陈',
      b: '黑衣剑客',
      mode: 'same_body',
      secrecy: 'restricted',
      knowers: ['老魏', '陈'],
      note: '夜间行动马甲',
    });
    cfg = upsertIdentityLink(cfg, {
      a: '青衣道人',
      b: '青衣灵身',
      mode: 'linked_mind',
      secrecy: 'secret',
      auto: true,
      note: '神念化身',
    });
    expect(cfg.identityLinks).toHaveLength(2);
    expect(cfg.identityLinks![0].knowers).toEqual(['老魏']); // stripped self endpoint

    // Merging a real alias of an endpoint remaps endpoints & knowers cleanly!
    cfg = addAliasMerge(cfg, { kind: 'person', from: '陈', to: '陈晖洁' });
    cfg = addAliasMerge(cfg, { kind: 'person', from: '老魏', to: '魏彦吾' });
    expect(cfg.identityLinks![0]).toMatchObject({ a: '陈晖洁', b: '黑衣剑客', knowers: ['魏彦吾'] });

    // Hard anti-merge invariant: direct AND transitive merge of linked endpoints MUST throw!
    expect(() => addAliasMerge(cfg, { kind: 'person', from: '黑衣剑客', to: '陈晖洁' })).toThrow(/身份连线/);
    expect(() => addAliasMerge(cfg, { kind: 'person', from: '黑衣剑客', to: '陈' })).toThrow(/身份连线/);

    // Creating a link between already-merged names MUST throw!
    expect(() =>
      upsertIdentityLink(cfg, { a: '陈', b: '陈晖洁', mode: 'same_body', secrecy: 'secret' }),
    ).toThrow(/合并为同一人物/);

    // Removing an auto link with reject=true records into rejectedIdentityLinks without touching dismissed,
    // and blocks AI from resurrecting it, while manual upsert clears the rejection.
    cfg = removeIdentityLink(cfg, '青衣道人', '青衣灵身', { reject: true, reason: '独立个体' });
    expect(cfg.identityLinks).toHaveLength(1);
    expect(cfg.dismissed).toHaveLength(0);
    expect(cfg.rejectedIdentityLinks).toHaveLength(1);
    const afterAiRetry = upsertIdentityLink(cfg, {
      a: '青衣道人',
      b: '青衣灵身',
      mode: 'linked_mind',
      secrecy: 'secret',
      auto: true,
    });
    expect(afterAiRetry.identityLinks).toHaveLength(1); // blocked by rejectedIdentityLinks

    cfg = removeRejectedIdentityLink(cfg, '青衣道人', '青衣灵身');
    expect(cfg.rejectedIdentityLinks).toBeUndefined();

    // Auto undo helpers preserve manual links & rejections
    cfg = upsertIdentityLink(cfg, { a: '青衣道人', b: '青衣灵身', mode: 'linked_mind', secrecy: 'secret', auto: true });
    cfg = addAliasMerge(cfg, { kind: 'person', from: '道长', to: '青衣道人', auto: true });
    const onlyLinksUndo = removeAutoIdentityLinks(cfg);
    expect(onlyLinksUndo.removed).toBe(1);
    expect(onlyLinksUndo.config.identityLinks).toHaveLength(1); // manual link kept
    expect(onlyLinksUndo.config.merges.some((m) => m.auto)).toBe(true); // auto merge untouched

    const allUndo = removeAllAutoAliasRules(cfg);
    expect(allUndo.removedMerges).toBe(1);
    expect(allUndo.removedIdentityLinks).toBe(1);
    expect(allUndo.config.identityLinks).toHaveLength(1); // manual link kept
    expect(allUndo.config.merges.every((m) => !m.auto)).toBe(true);

    // removeAliasMerge preserves identityLinks
    const afterRemoveMerge = removeAliasMerge(cfg, 'person', '老魏');
    expect(afterRemoveMerge.identityLinks).toHaveLength(2);
    expect(validateAliasConfig(afterRemoveMerge).identityLinks).toHaveLength(2);
  });

  it('blocks identity-linked pairs & linked-mind cues across source auto-aliases, high-confidence merge, and duplicate scanner', () => {
    const units: Unit[] = [
      {
        hash: 'u1',
        title: '角色设定',
        lane: '人物关系',
        keys: ['林川', '暗鸦', '青莲本体'],
        body: '林川与暗鸦在城内行动。林川的别名是小川。青莲本体与青莲化身共享意识与记忆，青莲化身是其神念分身。',
        refs: [{ book: 'b', uid: '1', title: '角色设定', part: 1 }],
      } as Unit,
    ];
    const cache: Cache = {
      u1: {
        items: [
          {
            kind: 'person',
            name: '林川',
            text: '林川（原名小川），与暗鸦同为一人。',
            quote: '林川的别名是小川',
            people: [],
            keys: ['林川'],
            place: '',
            condition: '',
            day: null,
            time: '',
            result: '',
            aliases: ['小川', '暗鸦'],
          },
          {
            kind: 'person',
            name: '小川',
            text: '林川简称小川。',
            quote: '林川的别名是小川',
            people: [],
            keys: ['小川'],
            place: '',
            condition: '',
            day: null,
            time: '',
            result: '',
          },
          {
            kind: 'person',
            name: '暗鸦',
            text: '暗鸦，与林川存在关联。',
            quote: '林川与暗鸦',
            people: [],
            keys: ['暗鸦'],
            place: '',
            condition: '',
            day: null,
            time: '',
            result: '',
          },
          {
            kind: 'person',
            name: '青莲本体',
            text: '青莲本体，远程操控青莲化身（神念分身，共享意识）。',
            quote: '青莲本体与青莲化身共享意识与记忆',
            people: [],
            keys: ['青莲本体'],
            place: '',
            condition: '',
            day: null,
            time: '',
            result: '',
            aliases: ['青莲化身'],
          },
          {
            kind: 'person',
            name: '青莲化身',
            text: '青莲本体的神念分身。',
            quote: '青莲化身是其神念分身',
            people: [],
            keys: ['青莲化身'],
            place: '',
            condition: '',
            day: null,
            time: '',
            result: '',
          },
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const config = upsertIdentityLink(emptyAliasConfig(), {
      a: '林川',
      b: '暗鸦',
      mode: 'same_body',
      secrecy: 'secret',
    });

    const sourceAuto = computeSourceAutoAliases(units, cache, config);
    // 小川 -> 林川 is safe and auto-merged; 暗鸦 (identity_link) and 青莲化身 (linked_mind) are strictly blocked!
    expect(sourceAuto.autoMerges.map((m) => `${m.from}->${m.to}`)).toEqual(['小川->林川']);
    expect(sourceAuto.skippedConflicts.some((c) => c.alias === '暗鸦' && c.reason === 'identity_link')).toBe(true);
    expect(sourceAuto.skippedConflicts.some((c) => c.alias === '青莲化身' && c.reason === 'linked_mind')).toBe(true);
    // Neither blocked partner leaks into entityExtraAliases
    const allExtras = [...sourceAuto.entityExtraAliases.values()].flat();
    expect(allExtras).not.toContain('暗鸦');
    expect(allExtras).not.toContain('青莲化身');

    // Duplicate scanner excludes active identity-linked pair (林川, 暗鸦)
    const scan = findDuplicatePersonCandidates(units, cache, config);
    const pairKeys = scan.candidates.map((c) => personPairKey(c.from, c.to));
    expect(pairKeys).not.toContain(personPairKey('林川', '暗鸦'));

    // High-confidence merge rejects linked_mind cues and active identity-linked pairs
    expect(
      isHighConfidenceAliasCandidate({
        kind: 'person',
        from: '青莲化身',
        to: '青莲本体',
        score: 80,
        signals: ['explicit_alias'],
        reasons: [],
        fromDesc: '神念分身',
        toDesc: '青莲本体',
        sharedNeighbors: [],
        evidenceQuote: '青莲化身是其神念分身',
      }),
    ).toBe(false);

    const hc = mergeHighConfidenceCandidates(config, [
      {
        kind: 'person',
        from: '暗鸦',
        to: '林川',
        score: 90,
        signals: ['explicit_alias'],
        reasons: [],
        fromDesc: 'desc',
        toDesc: 'desc',
        sharedNeighbors: [],
        evidenceQuote: '林川（暗鸦）',
      },
    ]);
    expect(hc.mergedCount).toBe(0);
    // Ensure packedEntityId stays deterministic for separate nodes
    expect(packedEntityId('person', '林川')).not.toBe(packedEntityId('person', '暗鸦'));
  });
});
