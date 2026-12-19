import { describe, expect, it } from 'vitest';
import {
  CanonEngine,
  computePlayerAccess,
  reduce,
  reduceLivingWorld,
  rrfFuseScores,
  sha256,
  validatePackText,
  WorldIndex,
  type CanonPack,
  type HostPort,
  type LedgerRecord,
  type LivingWorldState,
  type PackIdentityLink,
  type WorldPulse,
} from '../../src/core';
import type { Occurrence } from '../../src/core/domain/types';
import {
  planLanes,
  recallLivingWorldRumors,
  termsFor,
  verifyIndex,
  type SemanticRecallHints,
} from '../../src/hosts/sillytavern/live-recall';
import { searchRows } from '../../src/v2/search-index';
import { at, D, deferred, makeEngine, occ, tick } from './fake';
import { demoRaw, ordinary } from './helpers';

function makeEvent(
  seq: number,
  title: string,
  account = title,
  age = 720,
  mode: 'public' | 'restricted' | 'secret' = 'public',
  knower_ids: string[] = [],
  opts: {
    occurrenceId?: string;
    recordId?: string;
    actors?: string[];
    refPhrases?: string[];
    origin?: 'gm' | 'player';
  } = {},
) {
  const occurrenceId = opts.occurrenceId ?? String(seq);
  return {
    occurrenceId,
    recordId: opts.recordId ?? 'r' + seq,
    seq,
    title,
    account,
    origin: opts.origin ?? 'gm',
    time: { lo: 10000 - age, hi: 10000 - age, precision: 'minute' as const },
    actors: opts.actors ?? [],
    affected: [],
    locations: [],
    outcome: [],
    causes: [],
    refPhrases: opts.refPhrases ?? [],
    visibility: { mode, knower_ids },
  };
}

function makeFixture(
  events: ReturnType<typeof makeEvent>[],
  people: string[] = [],
  places: string[] = [],
  recordVisibility?: Record<string, 'public' | 'restricted' | 'secret'>,
) {
  const recordById = new Map<string, { recordId: string; visibility: { mode: string; knower_ids: string[] } }>();
  if (recordVisibility) {
    for (const [recordId, mode] of Object.entries(recordVisibility)) {
      recordById.set(recordId, { recordId, visibility: { mode, knower_ids: [] } });
    }
  }
  return {
    state: {
      clock: { lo: 10000, hi: 10000, precision: 'minute' },
      occurrences: new Map(events.map((e) => [e.occurrenceId, e])),
      ...(recordVisibility ? { recordById } : {}),
    },
    scanEntities: (s: string) =>
      [...people, ...places].filter((name) => s.includes(name)).map((name) => ({ id: name, phrase: name })),
    entityKind: (id: string) => (people.includes(id) ? 'person' : 'place'),
    entityName: (id: string) => id,
    entityExists: (id: string) => people.includes(id) || places.includes(id),
  } as unknown as WorldIndex;
}

function makeDb(ix: WorldIndex, text: string, excludeIds?: Set<string>) {
  const records = [...ix.state.occurrences.values()]
    .filter((e) => !excludeIds?.has(e.occurrenceId))
    .map((e) => ({ recordId: e.recordId, sequence: e.seq, occurrences: [e] }));
  const rows = searchRows(records);
  const terms = termsFor(ix, text);
  const hits = rows.filter((r) => r.keys.some((k) => terms.includes(k))).map((r) => r.id);
  return verifyIndex(
    { scope: 'm20', revision: 1, count: rows.length, hits, proof: sha256(JSON.stringify(rows)) },
    'm20',
    1,
    records,
    terms,
  );
}

function makeRichPack(extra?: {
  people?: { id: string; name: string }[];
  orgs?: { id: string; name: string }[];
  places?: { id: string; name: string }[];
  links?: PackIdentityLink[];
  calm?: boolean;
}) {
  const raw = demoRaw() as CanonPack;
  if (!raw.predicates.some((p) => p.id === 'members')) {
    raw.predicates.push({ id: 'members', description: 'Organization members.', value_type: 'entity_set' });
  }
  if (!raw.entities.some((e) => e.id === 'harbor-clerk')) {
    raw.entities.push({
      id: 'harbor-clerk',
      name: '港务书吏',
      aliases: [],
      kind: 'person',
      static_description: 'A harbor registry clerk.',
      source_refs: ['example-source'],
    });
  }
  for (const p of extra?.people || []) {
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
  for (const o of extra?.orgs || []) {
    if (raw.entities.some((e) => e.id === o.id)) continue;
    raw.entities.push({
      id: o.id,
      name: o.name,
      aliases: [],
      kind: 'organization',
      static_description: `${o.name} faction`,
      source_refs: ['example-source'],
    });
  }
  for (const pl of extra?.places || []) {
    if (raw.entities.some((e) => e.id === pl.id)) continue;
    raw.entities.push({
      id: pl.id,
      name: pl.name,
      aliases: [],
      kind: 'place',
      static_description: `${pl.name} landmark`,
      source_refs: ['example-source'],
    });
  }
  if (extra?.calm) {
    raw.events = [];
    raw.edges = [];
    raw.arcs = [];
    raw.sandbox = { hints: [] };
    if (raw.combat.nodes) raw.combat.nodes = raw.combat.nodes.filter((n) => !n.event_id);
    if (raw.combat.links) {
      const keep = new Set((raw.combat.nodes || []).map((n) => n.id));
      raw.combat.links = raw.combat.links.filter((l) => keep.has(l.from) && keep.has(l.to));
    }
    raw.coverage.end = { day: 30, minute: 1439 };
  }
  ordinary(raw);
  if (extra?.links) raw.identity_links = extra.links;
  const text = JSON.stringify(raw);
  const res = validatePackText(text);
  if (!res.ok || !res.loaded) throw new Error('invalid pack: ' + JSON.stringify(res.errors));
  return { raw, text, loaded: res.loaded };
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

describe('M20 Hybrid RRF — planLanes & recallLivingWorldRumors', () => {
  it('1. planLanes without semantic (and with empty semantic maps) is 100% identical to baseline', () => {
    const query = '昨天在钟楼码头核对货箱并商议茶馆夜航。';
    const ix = makeFixture(
      [
        makeEvent(1, '钟楼码头货箱盘点', '昨日在钟楼码头核对货箱清单。', 600),
        makeEvent(2, '茶馆商议夜航', '众人聚在茶馆讨论码头夜航时间。', 200),
        makeEvent(3, '无关旧事', '北境雪原霜降。', 5000),
      ],
      [],
      ['钟楼', '码头', '茶馆'],
    );
    const db = makeDb(ix, query);

    const baseWithDb = planLanes(ix, query, [], undefined, db);
    const emptyWithDb = planLanes(ix, query, [], undefined, db, undefined, {
      occurrences: new Map(),
      pulses: new Map(),
    });
    expect(emptyWithDb).toEqual(baseWithDb);

    const baseNoDb = planLanes(ix, query, []);
    const emptyNoDb = planLanes(ix, query, [], undefined, undefined, undefined, {
      occurrences: new Map(),
      pulses: new Map(),
    });
    expect(emptyNoDb).toEqual(baseNoDb);
  });

  it('2. zero-keyword ancient public occurrence passes all 4 lexical gates (including DB miss, direct-only pool, stale-scenery drop) and rises into world via RRF', () => {
    const query = '我们去灯塔码头核对木箱封条，检查港务登记簿。';
    // Ancient foreshadowing with ZERO keyword overlap with the query!
    const ancient = makeEvent(
      1,
      '霜夜古钟异响',
      '深冬子夜山谷铁链断裂，寒鸦惊飞。',
      8500,
      'public',
      [],
      { occurrenceId: 'occ_ancient_foreshadow' },
    );
    // Two fresh high-overlap events (age <= 120, >= 3 matching keywords) -> activates BOTH direct-only pool filter AND stale-scenery drop!
    const fresh1 = makeEvent(
      20,
      '灯塔码头封条核对',
      '在灯塔码头核对木箱封条与港务登记簿。',
      15,
      'public',
      [],
      { occurrenceId: 'occ_fresh_1' },
    );
    const fresh2 = makeEvent(
      21,
      '港务登记簿木箱封条',
      '灯塔码头再次检查木箱封条和港务登记簿。',
      10,
      'public',
      [],
      { occurrenceId: 'occ_fresh_2' },
    );
    // Additional lexical matches
    const lex3 = makeEvent(10, '码头木箱记录', '登记了灯塔码头的木箱。', 400, 'public', [], { occurrenceId: 'occ_lex_3' });
    const lex4 = makeEvent(11, '港务封条检查', '核对过港务登记簿封条。', 350, 'public', [], { occurrenceId: 'occ_lex_4' });

    const ix = makeFixture([ancient, lex3, lex4, fresh1, fresh2], [], ['灯塔', '码头']);
    const db = makeDb(ix, query);

    // Verify precondition: DB indexed ancient occurrence, but DB lexical hits missed it!
    expect(db.indexed.has('occ_ancient_foreshadow')).toBe(true);
    expect(db.hits.has('occ_ancient_foreshadow')).toBe(false);

    // Without semantic: ancient zero-keyword event does NOT appear anywhere
    const lanesBefore = planLanes(ix, query, [], undefined, db);
    const allIdsBefore = lanesBefore.flatMap((l) => l.rows.map((r) => r.id));
    expect(allIdsBefore).not.toContain('occ_ancient_foreshadow');

    // With semantic rank 1 on ancient, plus semantic rank 2 on lex3 (dual-hit boost!)
    const semantic: SemanticRecallHints = {
      occurrences: new Map([
        ['occ_ancient_foreshadow', { sim: 0.89, rank: 1 }],
        ['occ_lex_3', { sim: 0.82, rank: 2 }],
      ]),
      pulses: new Map(),
    };
    const lanesAfter = planLanes(ix, query, [], undefined, db, undefined, semantic);
    const worldLane = lanesAfter.find((l) => l.role === 'world')!;
    expect(worldLane).toBeDefined();

    const ancientRow = worldLane.rows.find((r) => r.id === 'occ_ancient_foreshadow');
    expect(ancientRow).toBeDefined();
    expect(ancientRow!.cue).toBe('语义关联');

    // Verify exact RRF ranking:
    // - occ_lex_3 has BOTH lexical rank and semantic rank 2 -> highest RRF score -> index 0!
    // - fresh #1 (lex rank 1, no sem) & ancient (no lex, sem rank 1) tie at 1/61, fresh #1 wins tie-break by score -> index 1, ancient -> index 2 (beating fresh #2 at 1/62!)
    expect(worldLane.rows[0].id).toBe('occ_lex_3');
    expect(worldLane.rows[1].id).toBe('occ_fresh_2');
    expect(worldLane.rows[2].id).toBe('occ_ancient_foreshadow');
    expect(rrfFuseScores(3, 2, 60)).toBeGreaterThan(rrfFuseScores(1, null, 60));
    expect(rrfFuseScores(null, 1, 60)).toBeGreaterThan(rrfFuseScores(2, null, 60));
  });

  it('3. specialist lane semantic bypass honors signal and db.indexed invariant', () => {
    const query = '我来核实当初的约定是否还算数。';
    const ancientPromise = makeEvent(
      1,
      '霜林旧誓',
      '红枫树下双方郑重承诺来年交付金铃。',
      5000,
      'public',
      [],
      { occurrenceId: 'occ_sem_promise' },
    );
    const unindexedPromise = makeEvent(
      2,
      '未入库旧誓',
      '山崖边立誓承诺守望灯火。',
      4000,
      'public',
      [],
      { occurrenceId: 'occ_unindexed_promise' },
    );
    const ix = makeFixture([ancientPromise, unindexedPromise]);
    // Build DB that indexes occ_sem_promise (missed lexically) and does NOT index occ_unindexed_promise
    const db = makeDb(ix, query, new Set(['occ_unindexed_promise']));
    expect(db.indexed.has('occ_sem_promise')).toBe(true);
    expect(db.hits.has('occ_sem_promise')).toBe(false);
    expect(db.indexed.has('occ_unindexed_promise')).toBe(false);

    const semantic: SemanticRecallHints = {
      occurrences: new Map([
        ['occ_sem_promise', { sim: 0.88, rank: 1 }],
        ['occ_unindexed_promise', { sim: 0.87, rank: 2 }],
      ]),
      pulses: new Map(),
    };
    const lanes = planLanes(ix, query, [], undefined, db, undefined, semantic);
    const promiseLane = lanes.find((l) => l.role === 'promise');
    expect(promiseLane).toBeDefined();
    expect(promiseLane!.rows.map((r) => r.id)).toContain('occ_sem_promise');
    expect(promiseLane!.rows.find((r) => r.id === 'occ_sem_promise')!.cue).toBe('语义关联');
    // Unindexed occurrence MUST NOT enter specialist lane when db is present!
    expect(promiseLane!.rows.map((r) => r.id)).not.toContain('occ_unindexed_promise');
  });

  it('4. secret and restricted occurrences passed in semantic.occurrences are 100% blocked from world/specialists and perActor stays 100% isolated', () => {
    const { loaded: pack } = makeRichPack({
      people: [
        { id: 'alice', name: '林岚' },
        { id: 'shadow', name: '影刃' },
        { id: 'bob', name: '周明' },
      ],
      links: [{ people: ['alice', 'shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [] }],
    });
    const playerId = 'rt.player.hero.01';
    const occSecret: Occurrence = {
      occurrenceId: 'occ_secret_1',
      title: '密室密约',
      account: '林岚私下立誓藏匿铁匣。',
      actors: ['alice'],
      affected: [],
      locations: [],
      time: { lo: 920, hi: 922, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'secret', knower_ids: ['alice'] },
    };
    const occRestricted: Occurrence = {
      occurrenceId: 'occ_restricted_1',
      title: '暗巷私谈',
      account: '周明与林岚低声约定转移账册。',
      actors: ['bob', 'alice'],
      affected: [],
      locations: [],
      time: { lo: 930, hi: 932, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'restricted', knower_ids: ['bob'] },
    };
    const occPublicUnderSecretRec: Occurrence = {
      occurrenceId: 'occ_pub_under_secret_rec',
      title: '霜夜密电',
      account: '孤塔中传出隐秘电波。',
      actors: ['bob'],
      affected: [],
      locations: [],
      time: { lo: 940, hi: 942, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    };
    const occPublicZeroLex: Occurrence = {
      occurrenceId: 'occ_pub_zero_lex',
      title: '霜降旧碑',
      account: '北山石碑铭刻着古老历法。',
      actors: ['alice'],
      affected: [],
      locations: [],
      time: { lo: 910, hi: 912, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: ['alice'] },
    };
    const occLexActor: Occurrence = {
      occurrenceId: 'occ_lex_actor',
      title: '港口茶馆风波',
      account: '周明在港口茶馆打翻茶盏。',
      actors: ['bob'],
      affected: [],
      locations: [],
      time: { lo: 980, hi: 982, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'restricted', knower_ids: ['bob'] },
    };

    const records: LedgerRecord[] = [
      makeRec(1, { kind: 'persona_seed', runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'Hero' }] }),
      makeRec(2, { occurrences: [occSecret], visibility: occSecret.visibility }),
      makeRec(3, { occurrences: [occRestricted], visibility: occRestricted.visibility }),
      // Parent record itself is secret even though nested occurrence visibility is public
      makeRec(4, { occurrences: [occPublicUnderSecretRec], visibility: { mode: 'secret', knower_ids: ['bob'] } }),
      makeRec(5, { occurrences: [occPublicZeroLex], visibility: occPublicZeroLex.visibility }),
      makeRec(6, { occurrences: [occLexActor], visibility: occLexActor.visibility }),
    ];

    const ix = new WorldIndex(pack, reduce(pack, records));
    ix.state.clock = { lo: 1000, hi: 1000, precision: 'minute' };
    const query = '大家提起港口茶馆的约定。';
    const rows = searchRows(records);
    const terms = termsFor(ix, query);
    const hits = rows.filter((r) => r.keys.some((k) => terms.includes(k))).map((r) => r.id);
    const db = verifyIndex(
      { scope: 'sec', revision: 1, count: rows.length, hits, proof: sha256(JSON.stringify(rows)) },
      'sec',
      1,
      records,
      terms,
    );

    const baselineLanes = planLanes(ix, query, ['alice', 'shadow', 'bob'], playerId, db);
    const baselinePerActor = baselineLanes.filter((l) => !!l.actor);

    // Adversarial semantic hints include secret, restricted, secret-parent public, and legit public!
    const adversarialSemantic: SemanticRecallHints = {
      occurrences: new Map([
        ['occ_secret_1', { sim: 0.99, rank: 1 }],
        ['occ_restricted_1', { sim: 0.98, rank: 2 }],
        ['occ_pub_under_secret_rec', { sim: 0.97, rank: 3 }],
        ['occ_pub_zero_lex', { sim: 0.88, rank: 4 }],
      ]),
      pulses: new Map(),
    };
    const afterLanes = planLanes(ix, query, ['alice', 'shadow', 'bob'], playerId, db, undefined, adversarialSemantic);

    // 1) Non-actor lanes (world/specialists/archive) MUST NEVER contain secret, restricted, or secret-parent occurrences!
    for (const lane of afterLanes.filter((l) => !l.actor)) {
      const ids = lane.rows.map((r) => r.id);
      expect(ids).not.toContain('occ_secret_1');
      expect(ids).not.toContain('occ_restricted_1');
      expect(ids).not.toContain('occ_pub_under_secret_rec');
    }
    // Legit public zero-keyword occurrence DOES enter world!
    const worldLane = afterLanes.find((l) => l.role === 'world')!;
    expect(worldLane.rows.map((r) => r.id)).toContain('occ_pub_zero_lex');

    // 2) perActor lanes are 100% IDENTICAL to baseline — zero vector contamination!
    const afterPerActor = afterLanes.filter((l) => !!l.actor);
    expect(afterPerActor).toEqual(baselinePerActor);
    for (const lane of afterPerActor) {
      expect(lane.rows.map((r) => r.id)).not.toContain('occ_secret_1');
      expect(lane.rows.map((r) => r.id)).not.toContain('occ_restricted_1');
      expect(lane.rows.map((r) => r.id)).not.toContain('occ_pub_zero_lex');
    }
  });

  it('5. semantic.pulses lifts zero-keyword unlocked public Living World pulses via RRF while blocking secretTruth, locked/covert circles, dismissed, and M15 leaks', () => {
    const { loaded: pack } = makeRichPack({
      people: [
        { id: 'hero_pack', name: '陆尘' },
        { id: 'hero_guise', name: '夜枭' },
      ],
      orgs: [
        { id: 'org_guild', name: '海商行会' },
        { id: 'org_covert', name: '暗夜社' },
      ],
      places: [{ id: 'pl_harbor', name: '东区码头' }],
      links: [{ people: ['hero_pack', 'hero_guise'], mode: 'same_body', secrecy: 'secret', knower_ids: [] }],
    });

    const records: LedgerRecord[] = [
      makeRec(1, {
        factsSetOrUnset: [{ op: 'set', entity_id: 'org_covert', predicate: 'members', value: ['hero_guise'] }],
      }),
    ];
    const ix = new WorldIndex(pack, reduce(pack, records));
    ix.state.clock = { lo: tick(3, 12, 0), hi: tick(3, 12, 0), precision: 'minute' };
    // Player is currently acting as hero_pack (NOT hero_guise, NOT in org_guild)
    const access = computePlayerAccess(ix, 'hero_pack', null, 'hero_pack', ix.state);

    const pulses: WorldPulse[] = [
      // Unlocked public pulse with ZERO lexical overlap with query
      {
        id: 'p_sem_pub',
        stage: 'escalating',
        topicLabel: '霜钟异象',
        entityIds: [],
        placeIds: ['pl_harbor'],
        orgIds: [],
        createdTick: tick(1, 10, 0),
        updatedTick: tick(2, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_BELL_CONSPIRACY_111',
        circleScoped: null,
        publicOpen: {
          medium: '港城晚报',
          publicBasis: '港城晚报头版报道了钟楼异响',
          headline: '孤塔古钟午夜自鸣',
          summary: '守夜人称子时听见三声低沉铜鸣。',
          scheduledTick: null,
        },
        discoveredByPlayer: false,
      },
      // Silent secretTruth-only pulse (MUST NEVER enter)
      {
        id: 'p_silent_secret',
        stage: 'brewing',
        topicLabel: '暗线走私',
        entityIds: [],
        placeIds: [],
        orgIds: [],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_SILENT_PLOT_222',
        circleScoped: null,
        publicOpen: null,
        discoveredByPlayer: false,
      },
      // Locked circle_scoped pulse (org_guild, player not a member -> MUST NEVER enter)
      {
        id: 'p_locked_circle',
        stage: 'escalating',
        topicLabel: '行会密令',
        entityIds: [],
        placeIds: [],
        orgIds: ['org_guild'],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_GUILD_333',
        circleScoped: {
          medium: '海商行会内刊',
          headline: '东区货栈秘密换防',
          summary: '仅限行会内部知晓的换防令。',
          access: { orgIds: ['org_guild'] },
        },
        publicOpen: null,
        discoveredByPlayer: false,
      },
      // Covert-to-active-guise circle_scoped pulse (belongs to hero_guise while hero_pack is active -> MUST NEVER enter)
      {
        id: 'p_covert_guise',
        stage: 'escalating',
        topicLabel: '暗夜社密信',
        entityIds: [],
        placeIds: [],
        orgIds: ['org_covert'],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_COVERT_444',
        circleScoped: {
          medium: '暗夜社暗号',
          headline: '夜枭分部密会',
          summary: '仅限暗夜社成员赴约。',
          access: { orgIds: ['org_covert'] },
        },
        publicOpen: null,
        discoveredByPlayer: false,
      },
      // Dismissed public pulse (MUST NEVER enter)
      {
        id: 'p_dismissed_pub',
        stage: 'escalating',
        topicLabel: '鱼市价格',
        entityIds: [],
        placeIds: [],
        orgIds: [],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_DISMISSED_555',
        circleScoped: null,
        publicOpen: {
          medium: '鱼市告示',
          publicBasis: '鱼市告示板张贴了价格调整通知',
          headline: '早市海鲜调价',
          summary: '本周鲈鱼价格上调两成。',
          scheduledTick: null,
        },
        discoveredByPlayer: false,
      },
      // Invalid publicOpen leaking M15 secret identity (hero_pack + hero_guise together) -> MUST NEVER enter
      {
        id: 'p_m15_leak_pub',
        stage: 'escalating',
        topicLabel: '身份传闻',
        entityIds: [],
        placeIds: [],
        orgIds: [],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 10, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_TRUTH_M15_666',
        circleScoped: null,
        publicOpen: {
          medium: '茶馆闲谈',
          publicBasis: '茶馆贴出陆尘即夜枭的传单',
          headline: '陆尘与夜枭本是同一人',
          summary: '街头传言陆尘夜间化名夜枭出没。',
          scheduledTick: null,
        },
        discoveredByPlayer: false,
      },
    ];

    const reduced = {
      pulses,
      archivedPulses: [] as WorldPulse[],
      agendas: [],
      lastTick: tick(3, 10, 0),
      activeBatchIds: new Set<string>(),
      revision: 'm20-rev-1',
    };
    const lwInput = {
      reduced,
      access,
      prefs: { followedIds: [], readIds: [], dismissedIds: ['p_dismissed_pub'] },
      playerId: 'hero_pack',
    };

    const query = '今天茶水味道不错，顺便聊聊天气。';

    // Without semantic: 0 matches
    expect(recallLivingWorldRumors(ix, query, [], lwInput)).toEqual([]);

    // Adversarial semanticPulses puts ALL locked/secret/dismissed/leaking pulses at top ranks AND legit p_sem_pub at rank 6!
    const semanticPulses = new Map([
      ['p_silent_secret', { sim: 0.99, rank: 1 }],
      ['p_locked_circle', { sim: 0.98, rank: 2 }],
      ['p_covert_guise', { sim: 0.97, rank: 3 }],
      ['p_dismissed_pub', { sim: 0.96, rank: 4 }],
      ['p_m15_leak_pub', { sim: 0.95, rank: 5 }],
      ['p_sem_pub', { sim: 0.85, rank: 6 }],
    ]);

    const hits = recallLivingWorldRumors(ix, query, [], lwInput, semanticPulses);
    expect(hits).toHaveLength(1);
    expect(hits[0].id).toBe('lw:p_sem_pub');
    expect(hits[0].cue).toBe('语义关联风闻');
    expect(hits[0].title + hits[0].detail + (hits[0].original || '')).not.toContain('SECRET_TRUTH');

    // Also verify end-to-end through planLanes!
    const lanes = planLanes(ix, query, [], 'hero_pack', undefined, lwInput, {
      occurrences: new Map(),
      pulses: semanticPulses,
    });
    const worldLane = lanes.find((l) => l.role === 'world')!;
    expect(worldLane.rows.map((r) => r.id)).toEqual(['lw:p_sem_pub']);
    expect(worldLane.rows[0].cue).toBe('语义关联风闻');

    // Verify RRF fusion ordering across lexical + semantic pulses (dual match beats purely-lexical #1)
    const rrfPulses: WorldPulse[] = [
      {
        id: 'p_lex_top',
        stage: 'escalating',
        topicLabel: '码头货箱拍卖',
        entityIds: [],
        placeIds: ['pl_harbor'],
        orgIds: [],
        createdTick: tick(2, 10, 0),
        updatedTick: tick(3, 11, 50),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_1',
        circleScoped: null,
        publicOpen: {
          medium: '码头告示',
          publicBasis: '港务处贴出码头货箱拍卖公告',
          headline: '码头货箱拍卖今夜举行',
          summary: '码头货箱将在今夜对外拍卖。',
          scheduledTick: null,
        },
        discoveredByPlayer: false,
      },
      {
        id: 'p_lex_and_sem',
        stage: 'escalating',
        topicLabel: '旧港货箱清单',
        entityIds: [],
        placeIds: ['pl_harbor'],
        orgIds: [],
        createdTick: tick(1, 10, 0),
        updatedTick: tick(1, 12, 0),
        expiresTick: tick(20, 0, 0),
        secretTruth: 'SECRET_2',
        circleScoped: null,
        publicOpen: {
          medium: '港城早报',
          publicBasis: '早报刊登了旧港货箱补录清单',
          headline: '旧港货箱补录',
          summary: '港务部门核对一批滞留补给箱。',
          scheduledTick: null,
        },
        discoveredByPlayer: false,
      },
    ];
    const rrfLw = {
      reduced: { pulses: rrfPulses, archivedPulses: [], agendas: [], lastTick: tick(3, 11, 50), activeBatchIds: new Set<string>(), revision: 'r2' },
      access,
      prefs: null,
      playerId: 'hero_pack',
    };
    const rrfQuery = '打听码头货箱拍卖的消息';
    const lexOnly = recallLivingWorldRumors(ix, rrfQuery, [], rrfLw);
    expect(lexOnly.map((r) => r.id)).toEqual(['lw:p_lex_top', 'lw:p_lex_and_sem']);
    // Empty semantic map preserves exact lexical order
    expect(recallLivingWorldRumors(ix, rrfQuery, [], rrfLw, new Map())).toEqual(lexOnly);
    // Semantic hit on p_lex_and_sem promotes it above p_lex_top via RRF!
    const rrfFused = recallLivingWorldRumors(ix, rrfQuery, [], rrfLw, new Map([['p_lex_and_sem', { sim: 0.91, rank: 1 }]]));
    expect(rrfFused.map((r) => r.id)).toEqual(['lw:p_lex_and_sem', 'lw:p_lex_top']);
  });
});

describe('M20 CanonEngine Wiring — excludeOccurrenceIds, excludePulseIds, onTurnCommitted & vectorLivingWorldSource', () => {
  it('6. passes excludeOccurrenceIds & excludePulseIds into host.recallForTurn and exposes vectorLivingWorldSource()', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();

    // Unbound -> null
    expect(engine.vectorLivingWorldSource()).toBeNull();

    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    // Seed a Living World pulse so selectVisibleRumorsForContext injects it into the turn context
    model.on('living_world', null, () => ({
      pulses: [
        {
          op: 'spawn',
          id: 'pulse_turn_ctx_rumor',
          stage: 'escalating',
          topic_label: '码头夜航拍卖',
          entity_ids: ['harbor-clerk'],
          place_ids: ['harbor'],
          org_ids: [],
          secret_truth: 'SECRET_AUCTION_TRUTH',
          circle_scoped: null,
          public_open: {
            medium: '码头告示板',
            public_basis: '港务处在告示板贴出拍卖公告',
            headline: '码头夜航物资公开拍卖',
            summary: '明晚在码头公开竞拍补给箱。',
            scheduled_time: D(3, 18, 0),
          },
          expires_time: D(20, 0, 0),
        },
      ],
      agendas: [],
    }));
    expect((await engine.evolveLivingWorld()).ok).toBe(true);

    // Check vectorLivingWorldSource() active / nsfwMode / off
    const src = engine.vectorLivingWorldSource();
    expect(src).not.toBeNull();
    expect(src!.mode).toBe('auto');
    expect(src!.nsfwMode).toBe(false);
    expect(src!.pulses.map((p) => p.id)).toEqual(['pulse_turn_ctx_rumor']);
    await engine.setNsfwMode(true);
    expect(engine.vectorLivingWorldSource()).toBeNull();
    await engine.setNsfwMode(false);
    await engine.setLivingWorldMode('off');
    expect(engine.vectorLivingWorldSource()).toBeNull();
    await engine.setLivingWorldMode('auto');

    // Turn 1: create a public occurrence at harbor so Turn 2 retrieves it into retrieval.occurrences
    model.on('evaluate', (inp) => inp.candidate?.includes('Harbor clerk hands you a brass lantern'), {
      scene_end: at(1, 8, 20),
      scene_entities: ['harbor-clerk', 'harbor'],
      occurrences: [
        occ('o_lantern', '港务书吏交付铜灯', 'Harbor clerk hands you a brass lantern at the harbor.', {
          actors: ['harbor-clerk'],
          locations: ['harbor'],
          time: at(1, 8, 15),
        }),
      ],
    });
    model.draft('Harbor clerk hands you a brass lantern at the harbor.');
    host.addUser('I visit 港务书吏 at the harbor.');
    expect(await engine.runOperation('normal')).toBe(true);

    const turn1OccIds = [...engine.current!.replay.state.occurrences.keys()];
    expect(turn1OccIds.length).toBeGreaterThanOrEqual(1);

    // Turn 2: capture input passed to host.recallForTurn
    let capturedRecall: Parameters<NonNullable<HostPort['recallForTurn']>>[0] | undefined;
    (host as HostPort).recallForTurn = async (input) => {
      capturedRecall = input;
      return '';
    };
    model.on('evaluate', (inp) => inp.candidate?.includes('You check the lantern wick'), {
      scene_end: at(1, 8, 30),
    });
    model.draft('You check the lantern wick quietly.');
    host.addUser('I ask 港务书吏 about the brass lantern again.');
    expect(await engine.runOperation('normal')).toBe(true);

    expect(capturedRecall).toBeDefined();
    expect(capturedRecall!.excludeOccurrenceIds).toBeInstanceOf(Set);
    expect(capturedRecall!.excludePulseIds).toBeInstanceOf(Set);
    // Turn 1 occurrence was retrieved via scene entity harbor-clerk -> MUST be in excludeOccurrenceIds!
    for (const id of turn1OccIds) {
      expect(capturedRecall!.excludeOccurrenceIds!.has(id)).toBe(true);
    }
    // The active visible Living World pulse was injected into turnWorldRumors -> MUST be in excludePulseIds!
    expect(capturedRecall!.excludePulseIds!.has('pulse_turn_ctx_rumor')).toBe(true);
  });

  it('7. host.onTurnCommitted fires ONLY on committed+saved turns with new occurrence & pulse IDs, never on reconcile/fail/cancel/unsaved/non-writer, and swallows sync throws', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();

    const events: Parameters<NonNullable<HostPort['onTurnCommitted']>>[0][] = [];
    let busyDuringHook: boolean | null = null;
    (host as HostPort).onTurnCommitted = (ev) => {
      busyDuringHook = engine.isBusy();
      events.push(ev);
    };

    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    // NEVER fires on reconcile() alone!
    expect(events).toHaveLength(0);

    // Turn 1: normal committed+saved turn creating 1 GM occurrence
    model.on('evaluate', (inp) => inp.candidate?.includes('First bell echoes'), {
      scene_end: at(1, 20, 30), // advance 12.5h so Turn 2 triggers living_world auto-tick!
      occurrences: [
        occ('o_t1', '首轮钟声', 'First bell echoes over the pier.', { time: at(1, 20, 20) }),
      ],
    });
    model.draft('First bell echoes over the pier.');
    host.addUser('I spend the day walking the pier.');
    expect(await engine.runOperation('normal')).toBe(true);

    expect(events).toHaveLength(1);
    expect(busyDuringHook).toBe(false);
    expect(events[0].chatId).toBe('chat-1');
    expect(events[0].branchId).toBe(engine.campaign()!.branchId);
    expect(events[0].newOccurrenceIds).toHaveLength(1);
    expect(events[0].newPulseIds).toEqual([]);
    const t1OccId = events[0].newOccurrenceIds[0];

    // Turn 2: triggers auto living_world pulse spawn AND adds a second occurrence -> reports ONLY the NEW occ & pulse IDs!
    model.on('living_world', null, () => ({
      pulses: [
        {
          op: 'spawn',
          id: 'pulse_spawned_t2',
          stage: 'foreshadowed',
          topic_label: '潮汐警报',
          entity_ids: ['harbor-clerk'],
          place_ids: ['harbor'],
          org_ids: [],
          secret_truth: 'SECRET_TIDE_TRUTH',
          circle_scoped: null,
          public_open: {
            medium: '港务公告',
            public_basis: '港务处发布夜间大潮公告',
            headline: '今夜将出现异常大潮',
            summary: '请沿海船只加固缆绳。',
            scheduled_time: D(2, 2, 0),
          },
          expires_time: D(5, 0, 0),
        },
      ],
      agendas: [],
    }));
    model.on('evaluate', (inp) => inp.candidate?.includes('Second lantern flickers'), {
      scene_end: at(1, 20, 45),
      occurrences: [
        occ('o_t2', '次轮灯影', 'Second lantern flickers by the seawall.', { time: at(1, 20, 40) }),
      ],
    });
    model.draft('Second lantern flickers by the seawall.');
    host.addUser('I inspect the seawall.');
    expect(await engine.runOperation('normal')).toBe(true);

    expect(events).toHaveLength(2);
    expect(events[1].newOccurrenceIds).toHaveLength(1);
    expect(events[1].newOccurrenceIds).not.toContain(t1OccId);
    expect(events[1].newPulseIds).toEqual(['pulse_spawned_t2']);

    // Failed turn (draft provider failure): MUST NOT fire onTurnCommitted!
    model.failTask.draft = 1;
    host.addUser('I try calling out to the lighthouse.');
    expect(await engine.runOperation('normal')).toBe(false);
    expect(events).toHaveLength(2);

    // Cancelled turn (aborted while drafting): MUST NOT fire onTurnCommitted!
    const gate = deferred();
    model.taskGate.draft = () => gate.promise;
    const cancelOp = engine.runOperation('normal');
    await new Promise((r) => setTimeout(r, 20));
    engine.cancel();
    gate.resolve();
    expect(await cancelOp).toBe(false);
    model.taskGate.draft = undefined;
    expect(events).toHaveLength(2);

    // Unsaved turn (publish lands message, then durable save fails -> committed=true, saved=false): MUST NOT fire!
    host.publishHook = async () => {
      host.failNextSaves = 2; // fail publish's save + commit()'s durable save after message lands in chat
    };
    model.on('evaluate', (inp) => inp.candidate?.includes('Unsaved fog rolls'), {
      scene_end: at(1, 21, 0),
      occurrences: [occ('o_unsaved', '未落盘事件', 'Unsaved fog rolls in.', { time: at(1, 20, 55) })],
    });
    model.draft('Unsaved fog rolls in.');
    expect(await engine.runOperation('normal')).toBe(false);
    expect(engine.campaign()!.recoveryState.status).toBe('unsaved');
    expect(events).toHaveLength(2);
    host.publishHook = null;
    host.failNextSaves = 0;
    // Clear unsaved recovery state via retry() (save-only) so next normal turn runs cleanly
    await engine.retry();
    expect(events).toHaveLength(2);

    // Synchronous throw inside onTurnCommitted MUST NEVER break runOperation!
    (host as HostPort).onTurnCommitted = () => {
      throw new Error('sidecar synchronous explosion');
    };
    model.on('evaluate', (inp) => inp.candidate?.includes('Steady tide returns'), {
      scene_end: at(1, 21, 15),
      occurrences: [occ('o_throw_safe', '安全落盘', 'Steady tide returns.', { time: at(1, 21, 10) })],
    });
    model.draft('Steady tide returns.');
    host.addUser('I watch the tide settle.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(engine.status.phase).toBe('idle');
    expect(engine.isBusy()).toBe(false);

    // Non-writer host MUST NOT fire onTurnCommitted (runOperation itself blocks non-writer too)
    let nonWriterFired = false;
    (host as HostPort).onTurnCommitted = () => {
      nonWriterFired = true;
    };
    host.writer = false;
    host.addUser('Read-only tab attempt.');
    expect(await engine.runOperation('normal')).toBe(false);
    expect(nonWriterFired).toBe(false);
  });
});
