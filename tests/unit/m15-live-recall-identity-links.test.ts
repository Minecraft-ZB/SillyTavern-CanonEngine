import { describe, expect, it } from 'vitest';
import {
  reduce,
  sha256,
  validatePackText,
  WorldIndex,
  type CanonPack,
  type LedgerRecord,
  type PackIdentityLink,
} from '../../src/core';
import type { Occurrence } from '../../src/core/domain/types';
import { projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import {
  directParents,
  parallel,
  planLanes,
  requestFor,
  termsFor,
  verifyIndex,
  type Run,
} from '../../src/hosts/sillytavern/live-recall';
import {
  formatProbePreviewRows,
  formatRecallTitles,
  MASKED_RECALL_TITLE,
} from '../../src/hosts/sillytavern/checkpoint';
import { searchRows } from '../../src/v2/search-index';
import { demoRaw, ordinary } from './helpers';

function makePack(extraPeople: { id: string; name: string }[], links: PackIdentityLink[]) {
  const raw = demoRaw() as CanonPack;
  for (const p of extraPeople) {
    if (raw.entities.some((e) => e.id === p.id)) continue;
    raw.entities.push({
      id: p.id,
      name: p.name,
      aliases: [],
      kind: 'person',
      static_description: `${p.name} description`,
      source_refs: ['example-source'],
    });
  }
  ordinary(raw);
  raw.identity_links = links;
  const res = validatePackText(JSON.stringify(raw));
  if (!res.ok || !res.loaded) throw new Error('invalid pack: ' + JSON.stringify(res.errors));
  return res.loaded;
}

function makeRec(seq: number, overrides: Partial<LedgerRecord> = {}): LedgerRecord {
  return {
    recordId: `r${seq}`,
    commitId: `c${seq}`,
    branchId: 'main',
    sequence: seq,
    kind: 'world_event',
    storyTime: { lo: 900 + seq, hi: 900 + seq, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: `rec ${seq}`,
    evidenceKind: 'direct',
    ...overrides,
  };
}

function buildDb(ix: WorldIndex, records: LedgerRecord[], query: string) {
  const rows = searchRows(records);
  const terms = termsFor(ix, query);
  const hits = rows.filter((r) => r.keys.some((k) => terms.includes(k))).map((r) => r.id);
  return verifyIndex(
    { scope: 'sc', revision: 1, count: rows.length, hits, proof: sha256(JSON.stringify(rows)) },
    'sc',
    1,
    records,
    terms,
  );
}

describe('M15 live-recall & checkpoint: shared-mind recall, secret isolation & anti-spoiler masking (USER REFINEMENT #4)', () => {
  const people = [
    { id: 'alice', name: '林岚' },
    { id: 'shadow', name: '影刃' },
    { id: 'astral', name: '灵身' },
    { id: 'third', name: '路人甲' },
    { id: 'recipient', name: '苏晴' },
    { id: 'recipient-alt', name: '白狐' },
    { id: 'hero-pack', name: '陆尘原身' },
    { id: 'hero-guise', name: '夜枭' },
    { id: 'hero-avatar', name: '星偶' },
  ];
  // A-B-C triangle (alice <-> shadow <-> astral, alice <-> astral) + recipient <-> recipient-alt + player-bound cluster
  const links: PackIdentityLink[] = [
    { people: ['alice', 'shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
    { people: ['shadow', 'astral'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    { people: ['alice', 'astral'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    { people: ['recipient', 'recipient-alt'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
    { people: ['hero-pack', 'hero-guise'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
    { people: ['hero-pack', 'hero-avatar'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
  ];

  it('① secret NEVER enters world, specialists, directParents, or excerpts; ② with DB enabled, unindexed secret passes local lexical matching into direct knower AND transitive A-B-C perActor once each', async () => {
    const pack = makePack(people, links);
    const playerId = 'rt.player.hero.01';
    const occSecret: Occurrence = {
      occurrenceId: 'occ_secret_vault',
      title: '密室暗格交易承诺',
      account: '林岚秘密在密室暗格藏下钥匙并立下约定。',
      actors: ['alice'],
      affected: [],
      locations: [],
      time: { lo: 980, hi: 982, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: ['密室暗格'],
      origin: 'gm',
      visibility: { mode: 'secret', knower_ids: ['alice'] },
    };
    const occPublicChild: Occurrence = {
      occurrenceId: 'occ_pub_child',
      title: '港口密室暗格传闻',
      account: '港口众人议论密室暗格的交易承诺。',
      actors: ['third'],
      affected: [],
      locations: [],
      time: { lo: 990, hi: 992, precision: 'minute' },
      outcome: [],
      causes: ['occ_secret_vault'], // points to secret parent -> directParents MUST reject!
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    };
    const records: LedgerRecord[] = [
      makeRec(1, { kind: 'persona_seed', runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'Hero' }] }),
      makeRec(2, { occurrences: [occSecret], visibility: occSecret.visibility }),
      makeRec(3, { occurrences: [occPublicChild], visibility: occPublicChild.visibility }),
    ];
    const ix = new WorldIndex(pack, reduce(pack, records));
    ix.state.clock = { lo: 1000, hi: 1000, precision: 'minute' };

    // Verify searchRows excludes secret, so db.indexed does NOT contain occ_secret_vault!
    const query = '我们检查密室暗格的交易和约定。';
    const db = buildDb(ix, records, query);
    expect(db.indexed.has('occ_secret_vault')).toBe(false);
    expect(db.indexed.has('occ_pub_child')).toBe(true);

    // Scene has direct knower alice, same_body shadow, transitive linked_mind astral, and third-party third
    const lanes = planLanes(ix, query, ['alice', 'shadow', 'astral', 'third'], playerId, db);

    // ① secret NEVER enters world or specialists!
    for (const nonActor of lanes.filter((l) => !l.actor)) {
      expect(nonActor.rows.map((r) => r.id)).not.toContain('occ_secret_vault');
    }

    // ② With DB enabled, unindexed secret STILL enters direct knower (alice) AND transitive A-B-C partners (shadow, astral), once each!
    const aliceLane = lanes.find((l) => l.actor === '林岚')!;
    const shadowLane = lanes.find((l) => l.actor === '影刃')!;
    const astralLane = lanes.find((l) => l.actor === '灵身')!;
    expect(aliceLane.rows.filter((r) => r.id === 'occ_secret_vault')).toHaveLength(1);
    expect(aliceLane.rows[0].sharedFrom).toBeUndefined(); // direct wins!
    expect(aliceLane.rows[0].isSecret).toBe(true);
    expect(aliceLane.rows[0].detail).toBe('');
    expect(aliceLane.rows[0].original).toBeUndefined();

    expect(shadowLane.rows.filter((r) => r.id === 'occ_secret_vault')).toHaveLength(1);
    expect(shadowLane.rows[0].sharedFrom).toBe('林岚');
    expect(shadowLane.rows[0].isSecret).toBe(true);
    expect(shadowLane.rows[0].detail).toBe('');
    expect(shadowLane.rows[0].original).toBeUndefined();

    expect(astralLane.rows.filter((r) => r.id === 'occ_secret_vault')).toHaveLength(1);
    expect(astralLane.rows[0].sharedFrom).toBe('林岚');
    expect(astralLane.rows[0].isSecret).toBe(true);

    // ③ Third-party NPC gets ZERO leakage, and raw knower_ids is NEVER mutated!
    expect(lanes.find((l) => l.actor === '路人甲')).toBeUndefined();
    expect(occSecret.visibility.knower_ids).toEqual(['alice']);

    // Off-scene partner alice is NEVER auto-added to actors when only shadow is in scene!
    const lanesOnlyShadow = planLanes(ix, query, ['shadow'], playerId, db);
    expect(lanesOnlyShadow.find((l) => l.actor === '影刃')?.rows.map((r) => r.id)).toContain('occ_secret_vault');
    expect(lanesOnlyShadow.find((l) => l.actor === '林岚')).toBeUndefined();

    // ① directParents NEVER pulls occ_secret_vault even when occ_pub_child lists it in causes!
    const dp = directParents(
      [{ role: 'world', candidates: 1, selected: [{ id: 'occ_pub_child', title: '港口密室暗格传闻', detail: '', seq: 3, age: 8, score: 10, cue: '' }], requested: [{ id: 'occ_pub_child', title: '港口密室暗格传闻', detail: '', seq: 3, age: 8, score: 10, cue: '' }], started: 0, ended: 1 }],
      { index: ix, indexed: db.indexed, read: async () => {} },
    );
    expect(dp.rows.map((r) => r.id)).not.toContain('occ_secret_vault');

    // requestFor & parallel formatting + ① secret NEVER enters excerpts!
    const reqShadow = requestFor(shadowLane, query, 'sec');
    expect(reqShadow.messages[0].content).toContain('sharedFrom');
    expect(reqShadow.messages[1].content).toContain('"sharedFrom":"林岚"');

    const publicLane = lanes.find((l) => !l.actor && l.rows.some((r) => r.id === 'occ_pub_child'))!;
    expect(publicLane).toBeDefined();
    expect(publicLane.rows.map((r) => r.id)).not.toContain('occ_secret_vault');

    const run: Run = { mode: 'live', phase: '', lanes: [], elapsed: 0, overlap: 0, note: '', revision: 1 };
    const note = await parallel(
      run,
      [publicLane, shadowLane, aliceLane],
      query,
      'sec',
      new AbortController().signal,
      async () => ({ choices: [{ message: { content: '{"ids":[1]}' } }] }),
      undefined,
      { limit: 4, lookup: { index: ix, indexed: db.indexed, read: async () => {} } },
    );
    expect(note).toContain('仅限影刃的内部共享记忆（来自同脑身份「林岚」，外人不知此关联，绝不向非知情第三方泄密或主动说出口） · 密室暗格交易承诺');
    expect(note).toContain('仅限林岚的已知往事（不自动说出口） · 密室暗格交易承诺');
    expect(run.excerpts!.has('occ_secret_vault')).toBe(false);
    expect(run.excerpts!.has('occ_pub_child')).toBe(true);
  });

  it('③ anonymous sender & recipient sides stay strictly isolated; player-bound same_body excluded while linked_mind allowed; checkpoint masks secret/shared titles when !spoilers', () => {
    const pack = makePack(people, links);
    const playerId = 'rt.player.hero.01';
    const occAnonDm: Occurrence = {
      occurrenceId: 'occ_anon_dm',
      title: '钟楼加密私信',
      account: '匿名发件人给苏晴发去钟楼暗号。',
      actors: ['alice'],
      affected: ['recipient'],
      locations: [],
      time: { lo: 985, hi: 986, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      channel: 'direct_message',
      anonymous: true,
      visibility: { mode: 'restricted', knower_ids: ['recipient'] },
    };
    const occPlayerSecret: Occurrence = {
      occurrenceId: 'occ_player_secret',
      title: '钟楼机关暗门',
      account: '陆尘独自发现钟楼机关暗门。',
      actors: ['hero-pack'],
      affected: [],
      locations: [],
      time: { lo: 988, hi: 989, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'player',
      visibility: { mode: 'secret', knower_ids: ['hero-pack'] },
    };
    const records: LedgerRecord[] = [
      makeRec(1, { kind: 'persona_seed', runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'Hero' }] }),
      makeRec(2, { occurrences: [occAnonDm], visibility: occAnonDm.visibility }),
      makeRec(3, { occurrences: [occPlayerSecret], visibility: occPlayerSecret.visibility }),
    ];

    const rawIx = new WorldIndex(pack, reduce(pack, records));
    rawIx.state.clock = { lo: 1000, hi: 1000, precision: 'minute' };
    // Bind player to hero-pack (who has same_body hero-guise and linked_mind hero-avatar)
    const ix = projectPlayerIdentity(rawIx, { packHash: pack.hash, playerIdentity: { playerId, sourceId: 'hero-pack', packHash: pack.hash } });

    const q = '大家查探钟楼加密私信和钟楼机关暗门。';
    const db = buildDb(ix, records, q);
    const lanes = planLanes(ix, q, ['shadow', 'recipient-alt', 'third', 'hero-guise', 'hero-avatar'], playerId, db);

    // Anonymous sender side: shadow (alice's partner) recalls via alice
    const shadowLane = lanes.find((l) => l.actor === '影刃')!;
    expect(shadowLane.rows.map((r) => r.id)).toEqual(['occ_anon_dm']);
    expect(shadowLane.rows[0].sharedFrom).toBe('林岚');

    // Anonymous recipient side: recipient-alt (苏晴's partner) recalls via 苏晴 ONLY — NEVER learns sender alice/shadow!
    const recipAltLane = lanes.find((l) => l.actor === '白狐')!;
    expect(recipAltLane.rows.map((r) => r.id)).toEqual(['occ_anon_dm']);
    expect(recipAltLane.rows[0].sharedFrom).toBe('苏晴');
    expect(recipAltLane.rows[0].sharedFrom).not.toBe('林岚');

    // Third-party gets ZERO leakage
    expect(lanes.find((l) => l.actor === '路人甲')).toBeUndefined();

    // Player-bound same_body alter-ego (夜枭 / hero-guise) MUST be excluded from NPC perActor lanes!
    expect(lanes.find((l) => l.actor === '夜枭')).toBeUndefined();

    // Player-bound concurrent linked_mind avatar (星偶 / hero-avatar) IS allowed when in scene, tagged sharedFrom player!
    const avatarLane = lanes.find((l) => l.actor === '星偶')!;
    expect(avatarLane).toBeDefined();
    expect(avatarLane.rows.map((r) => r.id)).toEqual(['occ_player_secret']);
    expect(avatarLane.rows[0].sharedFrom).toBe('陆尘');
    expect(avatarLane.rows[0].isSecret).toBe(true);

    // checkpoint.ts anti-spoiler masking (titles & probe preview) when !spoilers
    const blindTitles = formatRecallTitles([shadowLane, avatarLane], false);
    expect(blindTitles).not.toContain('钟楼加密私信');
    expect(blindTitles).not.toContain('钟楼机关暗门');
    expect(blindTitles).toContain(MASKED_RECALL_TITLE);

    const blindPreview = formatProbePreviewRows([shadowLane, avatarLane], false);
    expect(blindPreview.every((line) => line.endsWith(MASKED_RECALL_TITLE))).toBe(true);
    expect(blindPreview.join('\n')).not.toContain('钟楼机关暗门');

    // When spoilers=true, real titles are shown
    const spoilerTitles = formatRecallTitles([shadowLane, avatarLane], true);
    expect(spoilerTitles).toContain('钟楼加密私信');
    expect(spoilerTitles).toContain('钟楼机关暗门');
  });
});
