import { afterEach, describe, expect, it } from 'vitest';
import { makeEngine, tick, at, D, occ } from './fake';
import { demoRaw, ordinary } from './helpers';
import {
  buildBootstrap,
  buildFactionOverview,
  buildMacroFactionBrief,
  clearFactionOverviewCache,
  DEFAULT_SETTINGS,
  EngineError,
  reduce,
  validatePackText,
  WorldIndex,
  type CanonPack,
  type LedgerRecord,
  type PackIdentityLink,
  type WorldRumorNote,
} from '../../src/core';
import {
  buildPacket,
  MACRO_FACTION_BRIEF_MAX,
  RELATION_MAX,
  relationSection,
  relationSectionPairKeys,
  relationSectionPeople,
  retrieve,
  type PacketInput,
} from '../../src/core/runtime/context';
import { stateHash } from '../../src/core/runtime/replay';
import { pairKey } from '../../src/core/domain/pack';

afterEach(() => {
  clearFactionOverviewCache();
});

// -------------------------------------------------------------------------------------------------
// Synthetic Genre-Agnostic Two-Faction Fixture Builder

function makeTwoFactionPack(opts?: {
  singleCommunity?: boolean;
  includeConflictBridge?: boolean;
  includeAllyBridge?: boolean;
  includeGatedSecret?: boolean;
  includeUnencounteredThirdFaction?: boolean;
  includeSecretIdentityLink?: boolean;
  extraManyPeople?: number;
}): { raw: CanonPack; text: string } {
  const raw = demoRaw();
  raw.events = [];
  raw.edges = [];
  raw.arcs = [];
  raw.relations = [];
  raw.identity_links = [];
  raw.entities = [];
  raw.sandbox = { hints: [] };
  raw.combat = { none: 'synthetic test fixture' };
  raw.coverage = { start: { day: 0, minute: 0 }, end: { day: 30, minute: 1439 }, notes: 'm21 test' };
  raw.initial_state = { at: { day: 0, minute: 0 }, facts: [] };
  raw.predicates = [
    { id: 'alive', description: 'is alive', value_type: 'boolean' },
    { id: 'members', description: 'organization members', value_type: 'entity_set' },
    { id: 'leader', description: 'organization leader', value_type: 'entity_ref' },
    { id: 'affiliation', description: 'organization affiliation', value_type: 'entity_ref' },
    { id: 'status', description: 'status text', value_type: 'string' },
    { id: 'location', description: 'current location', value_type: 'entity_ref' },
    { id: 'role', description: 'public role', value_type: 'string' },
  ];

  const src = raw.sources[0].id;
  if (opts?.includeGatedSecret) {
    raw.sources.push({ id: 'gate_secret_cabal', title: 'Hidden Cabal', locator: 'ch9', kind: 'primary', notes: 'gated secret' });
  }

  const addPerson = (id: string, name: string, sourceRef = src) => {
    raw.entities.push({ id, name, aliases: [], kind: 'person', static_description: `${name} description`, source_refs: [sourceRef] });
  };
  const addOrg = (id: string, name: string, members: string[], leader?: string, sourceRef = src) => {
    raw.entities.push({ id, name, aliases: [], kind: 'organization', static_description: name, source_refs: [sourceRef] });
    if (members.length) {
      raw.initial_state.facts.push({ fact: { entity_id: id, predicate: 'members', value: members }, source_refs: [sourceRef], note: 'init' });
    }
    if (leader) {
      raw.initial_state.facts.push({ fact: { entity_id: id, predicate: 'leader', value: leader }, source_refs: [sourceRef], note: 'leader' });
    }
  };
  const addRel = (a: string, b: string, bond: string) => {
    raw.relations!.push({ people: [a, b], source_refs: [src], stages: [{ from_event: null, bond, views: [] }] });
  };

  // Faction 1: 东港商会 (East Guild) — a1, a2, a3
  addPerson('a1', '林岚');
  addPerson('a2', '周衡');
  addPerson('a3', '沈墨');
  addOrg('org-east', '东港商会', ['a1', 'a2', 'a3'], 'a1');
  addRel('a1', 'a2', '挚友兼搭档');
  addRel('a2', 'a3', '同门好友');
  addRel('a1', 'a3', '信任的盟友');

  if (!opts?.singleCommunity) {
    // Faction 2: 北岸巡卫 (North Watch) — b1, b2, b3
    addPerson('b1', '韩烈');
    addPerson('b2', '许清');
    addPerson('b3', '顾遥');
    addOrg('org-north', '北岸巡卫', ['b1', 'b2', 'b3'], 'b1');
    addRel('b1', 'b2', '生死战友');
    addRel('b2', 'b3', '搭档同僚');
    addRel('b1', 'b3', '心腹盟友');

    if (opts?.includeConflictBridge !== false) {
      addRel('a2', 'b2', '宿敌对立，争夺航道控制权');
    }
    if (opts?.includeAllyBridge) {
      addRel('a3', 'b3', '暗中联络的旧识朋友');
    }
  }

  if (opts?.includeUnencounteredThirdFaction) {
    addPerson('c1', '幽影首领');
    addPerson('c2', '幽影副官');
    addPerson('c3', '幽影密探');
    addOrg('org-unseen', '未出场秘社', ['c1', 'c2', 'c3'], 'c1');
    addRel('c1', 'c2', '心腹同盟');
    addRel('c2', 'c3', '搭档盟友');
    addRel('c1', 'a1', '血仇死敌');
  }

  if (opts?.includeGatedSecret) {
    addPerson('g1', '禁区密使甲', 'gate_secret_cabal');
    addPerson('g2', '禁区密使乙', 'gate_secret_cabal');
    addOrg('org-gated', '隐秘议会', ['g1', 'g2'], 'g1', 'gate_secret_cabal');
    addRel('g1', 'g2', '生死之交');
  }

  if (opts?.includeSecretIdentityLink && !opts.singleCommunity) {
    addPerson('secret-mask', '黑鸦面具');
    const link: PackIdentityLink = {
      people: ['a1', 'secret-mask'],
      mode: 'same_body',
      secrecy: 'secret',
      knower_ids: [],
      note: '秘密双重身份',
      source_refs: [src],
    };
    raw.identity_links = [link];
  }

  if (opts?.extraManyPeople) {
    for (let i = 0; i < opts.extraManyPeople; i++) {
      const id = `extra-${i}`;
      addPerson(id, `成员${i}`);
      addRel('a1', id, '同僚合作');
      addRel('a2', id, '旧识熟人');
    }
  }

  ordinary(raw);
  return { raw, text: JSON.stringify(raw) };
}

function buildWorldFromPack(raw: CanonPack, extraRecords: LedgerRecord[] = []): { pack: NonNullable<ReturnType<typeof validatePackText>['loaded']>; index: WorldIndex } {
  const res = validatePackText(JSON.stringify(raw));
  expect(res.ok, JSON.stringify(res.errors)).toBe(true);
  const pack = res.loaded!;
  const boot = buildBootstrap(pack, 0).records.map((r, i): LedgerRecord => ({
    ...r,
    recordId: `rec-boot-${i}`,
    sequence: i,
    branchId: 'b1',
    commitId: `c-boot-${i}`,
  }));
  const extra = extraRecords.map((r, i) => ({ ...r, sequence: boot.length + 1 + i }));
  return { pack, index: new WorldIndex(pack, reduce(pack, [...boot, ...extra])) };
}

function makeDirectOcc(id: string, actors: string[], tickLo = 60, title = '码头会面'): LedgerRecord {
  return {
    recordId: `rec-${id}`,
    sequence: 1,
    commitId: `c-${id}`,
    branchId: 'b1',
    kind: 'world_event',
    storyTime: { lo: tickLo, hi: tickLo, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [id],
    visibility: { mode: 'public', knower_ids: [] },
    summary: title,
    evidenceKind: 'direct',
    occurrences: [
      {
        occurrenceId: id,
        title,
        account: `${title}的经过记录。`,
        time: { lo: tickLo, hi: tickLo, precision: 'minute' },
        actors,
        affected: [],
        locations: [],
        causes: [],
        outcome: [],
        visibility: { mode: 'public', knower_ids: [] },
        origin: 'gm',
        refPhrases: [],
      },
    ],
  };
}

function basePacketInput(pack: NonNullable<ReturnType<typeof validatePackText>['loaded']>, index: WorldIndex, present: string[], playerScope: string[] = []): PacketInput {
  const retrieval = retrieve(index, {
    refs: [],
    claims: [],
    sceneEntityIds: present,
    causalSeedEntityIds: [],
    freeText: playerScope,
    checkpointTick: 120,
  });
  return {
    pack,
    index,
    retrieval,
    checkpointTick: 120,
    origin: null,
    sceneLabel: 'Harbor square',
    playerScope,
    plan: null,
    forced: false,
    stagedNotes: [],
    opportunities: [],
    budgetChars: 60000,
    horizon: 1440,
    present,
  };
}

/** Seed initial GM turn so cast members appear in play ('story' scope). */
async function seedAppearedCast(
  engine: ReturnType<typeof makeEngine>['engine'],
  host: ReturnType<typeof makeEngine>['host'],
  model: ReturnType<typeof makeEngine>['model'],
  actors: string[],
  present: string[],
) {
  model.on(
    'evaluate',
    (inp) => inp.candidate?.includes('SEED_CAST_TURN'),
    {
      scene_end: at(1, 8, 30),
      scene_entities: present,
      occurrences: [
        occ('occ-seed-cast', '港口初遇', 'SEED_CAST_TURN', {
          actors,
          account: '各方人物在东港与北岸交界处露面。',
        }),
      ],
    },
    true,
  );
  model.draft('SEED_CAST_TURN: 众人于港口广场会面。');
  host.addUser('我来到港口广场环顾四周。');
  expect(await engine.runOperation('normal')).toBe(true);
}

// -------------------------------------------------------------------------------------------------
// 1. Settings & Relation Pair Key Exactness

describe('M21 Wave 2 — Settings & relationSectionPairKeys exactness', () => {
  it('sets DEFAULT_SETTINGS.factionBriefContext === true and treats omitted setting as enabled', () => {
    expect(DEFAULT_SETTINGS.factionBriefContext).toBe(true);
    expect(MACRO_FACTION_BRIEF_MAX).toBe(320);

    const { engine: defaultEngine } = makeEngine();
    expect(defaultEngine.settings.factionBriefContext).toBe(true);

    const { engine: disabledEngine } = makeEngine({ factionBriefContext: false });
    expect(disabledEngine.settings.factionBriefContext).toBe(false);
  });

  it('relationSectionPairKeys matches the exact RELATION_MAX=12 pairs displayed by relationSection()', () => {
    const { raw } = makeTwoFactionPack({ extraManyPeople: 10 });
    const { index } = buildWorldFromPack(raw);
    const present = ['a1', 'a2', 'a3', 'extra-0', 'extra-1', 'extra-2', 'extra-3', 'extra-4', 'extra-5', 'extra-6', 'extra-7'];
    const retrieval = retrieve(index, {
      refs: [],
      claims: [],
      sceneEntityIds: present,
      causalSeedEntityIds: [],
      freeText: ['韩烈'],
      checkpointTick: 120,
    });

    const relText = relationSection(index, retrieval, null, undefined, '韩烈', present);
    const { scene, here } = relationSectionPeople(index, retrieval, undefined, '韩烈', present);
    const keys = relationSectionPairKeys(index, here, 120, { scene });

    // Extract exact `[idA] ↔ ... [idB]` pairs from relationSection output
    const displayedKeys = new Set<string>();
    for (const m of relText.matchAll(/\[([^\]]+)\]\s*↔\s*[^[\n]+\[([^\]]+)\]/g)) {
      displayedKeys.add(pairKey(m[1], m[2]));
    }

    expect(displayedKeys.size).toBe(RELATION_MAX);
    expect(keys.size).toBe(RELATION_MAX);
    expect([...keys].sort()).toEqual([...displayedKeys].sort());
  });
});

// -------------------------------------------------------------------------------------------------
// 2. Isolated buildPacket Gates, Optional Placement, Budget Drop & Exact Review Echo Sync

describe('M21 Wave 2 — buildPacket optional[] placement, gates, budget drop & User Refinement #1', () => {
  it('produces byte-identical packets when macroFactionBrief / macroFactionReviewBrief are omitted or blank', () => {
    const { raw } = makeTwoFactionPack();
    const { pack, index } = buildWorldFromPack(raw);
    const base = basePacketInput(pack, index, ['a1', 'b1']);

    const pOmitted = buildPacket(base);
    const pUndefined = buildPacket({ ...base, macroFactionBrief: undefined, macroFactionReviewBrief: undefined });
    const pBlank = buildPacket({ ...base, macroFactionBrief: '   \n  ', macroFactionReviewBrief: '  ' });

    expect(pUndefined).toEqual(pOmitted);
    expect(pBlank).toEqual(pOmitted);
    expect(pOmitted.includedMacroFactionBrief).toBeUndefined();
    expect(pOmitted.text).not.toContain('FACTION OVERVIEW');

    const revOmitted = buildPacket({ ...base, review: true });
    const revBlank = buildPacket({ ...base, review: true, macroFactionBrief: 'ignored in review', macroFactionReviewBrief: '   ' });
    expect(revBlank).toEqual(revOmitted);
    expect(revOmitted.includedMacroFactionBrief).toBeUndefined();
  });

  it('places macroFactionBrief in optional[] after WORLD RUMORS, keeps required[] prefix 100% immutable, and clamps >320 chars', () => {
    const { raw } = makeTwoFactionPack();
    const { pack, index } = buildWorldFromPack(raw);
    const rumors: WorldRumorNote[] = [
      {
        pulseId: 'p-harbor',
        medium: '码头告示',
        headline: '航道税率调整',
        summary: '明日起东港码头将核验商船通行证。',
        stage: 'escalating',
      },
    ];
    const base = { ...basePacketInput(pack, index, ['a1', 'b1']), worldRumors: rumors };
    const baseline = buildPacket(base);

    const brief = '势力格局：东港商会(核心:林岚) / 北岸巡卫(核心:韩烈)；[冲突]东港商会×北岸巡卫(周衡-许清:宿敌对立)';
    const pkt = buildPacket({ ...base, macroFactionBrief: brief });

    // Gate 5: required[] prefix is byte-for-byte untouched!
    expect(pkt.required).toBe(baseline.required);
    expect(pkt.text.slice(0, baseline.required)).toBe(baseline.text.slice(0, baseline.required));
    expect(pkt.optional).toBeGreaterThan(baseline.optional);
    expect(pkt.includedMacroFactionBrief).toBe(brief);

    // Ordered right after WORLD RUMORS
    const rumorPos = pkt.text.indexOf('WORLD RUMORS — OPTIONAL ATMOSPHERE');
    const factionPos = pkt.text.indexOf('## FACTION OVERVIEW (READ-ONLY MACRO CONTEXT)');
    expect(rumorPos).toBeGreaterThan(-1);
    expect(factionPos).toBeGreaterThan(rumorPos);
    expect(pkt.text).toContain(brief);

    // Hard 320-char clamp defense-in-depth
    const oversized = '势力格局：' + '甲'.repeat(400);
    const clampedPkt = buildPacket({ ...base, macroFactionBrief: oversized });
    expect(clampedPkt.includedMacroFactionBrief).toBeDefined();
    expect(clampedPkt.includedMacroFactionBrief!.length).toBeLessThanOrEqual(320);
  });

  it('Gate 1 in buildPacket: suppresses macroFactionBrief when privateScene or leap is set', () => {
    const { raw } = makeTwoFactionPack();
    const { pack, index } = buildWorldFromPack(raw);
    const base = basePacketInput(pack, index, ['a1', 'b1']);
    const brief = '势力格局：东港商会 / 北岸巡卫；[冲突]东港商会×北岸巡卫(周衡-许清:宿敌对立)';

    const nsfwPkt = buildPacket({ ...base, privateScene: 'PRIVATE SCENE', macroFactionBrief: brief });
    expect(nsfwPkt.text).not.toContain('FACTION OVERVIEW');
    expect(nsfwPkt.includedMacroFactionBrief).toBeUndefined();

    const leapPkt = buildPacket({ ...base, leap: 'TIME LEAP PLAN', macroFactionBrief: brief });
    expect(leapPkt.text).not.toContain('FACTION OVERVIEW');
    expect(leapPkt.includedMacroFactionBrief).toBeUndefined();
  });

  it('Gate 5 & Gate 6 (User Refinement #1): tight budget drops macroFactionBrief without capacity error and syncs review echo 1:1', () => {
    const { raw } = makeTwoFactionPack();
    const { pack, index } = buildWorldFromPack(raw);
    const base = basePacketInput(pack, index, ['a1', 'b1']);
    const brief = '势力格局：东港商会(核心:林岚) / 北岸巡卫(核心:韩烈)；[冲突]东港商会×北岸巡卫(周衡-许清:宿敌对立)';

    const baseline = buildPacket(base);

    // Case A: generous budget -> included in GM packet AND echoed to review packet
    const gmIncluded = buildPacket({ ...base, budgetChars: baseline.required + 1000, macroFactionBrief: brief });
    expect(gmIncluded.text).toContain('## FACTION OVERVIEW (READ-ONLY MACRO CONTEXT)');
    expect(gmIncluded.includedMacroFactionBrief).toBe(brief);

    const revIncluded = buildPacket({
      ...base,
      review: true,
      budgetChars: (baseline.required + 1000) * 2,
      macroFactionReviewBrief: gmIncluded.includedMacroFactionBrief,
    });
    expect(revIncluded.text).toContain('## FACTION OVERVIEW GIVEN TO GM');
    expect(revIncluded.text).toContain(brief);
    expect(revIncluded.includedMacroFactionBrief).toBeUndefined();

    // Case B: tight budget (exact required size) -> drops optional brief cleanly, NEVER throws capacity error,
    // sets includedMacroFactionBrief = undefined, and review packet does NOT echo it!
    const gmDropped = buildPacket({ ...base, budgetChars: baseline.required, macroFactionBrief: brief });
    expect(gmDropped.truncatedOptional).toBe(true);
    expect(gmDropped.text).not.toContain('FACTION OVERVIEW');
    expect(gmDropped.text).not.toContain(brief);
    expect(gmDropped.includedMacroFactionBrief).toBeUndefined();

    const revDropped = buildPacket({
      ...base,
      review: true,
      budgetChars: baseline.required * 2,
      macroFactionReviewBrief: gmDropped.includedMacroFactionBrief,
    });
    expect(revDropped.text).not.toContain('FACTION OVERVIEW GIVEN TO GM');
    expect(revDropped.text).not.toContain(brief);
  });
});

// -------------------------------------------------------------------------------------------------
// 3. Deduplication & Trigger Gates via buildFactionOverview + buildMacroFactionBrief

describe('M21 Wave 2 — Gates 2, 3, 4 (community count, scene trigger, relation & pulse dedup)', () => {
  it('Gate 2 & 3: <2 communities or single-community without unstated conflict bridge emits 0 chars; conflict/cross-community emits <=320 chars', () => {
    // Gate 2: <2 communities -> 0 chars
    const single = makeTwoFactionPack({ singleCommunity: true });
    const { index: idxSingle } = buildWorldFromPack(single.raw, [makeDirectOcc('o1', ['a1', 'a2', 'a3'])]);
    const ovSingle = buildFactionOverview({ index: idxSingle, tick: 120, scope: 'story', spoilers: false, includeCanonBase: true });
    expect(ovSingle.communities.length).toBeLessThan(2);
    expect(buildMacroFactionBrief({ overview: ovSingle, sceneEntityIds: ['a1', 'a2'], index: idxSingle }).text).toBe('');

    // Gate 3a: 2 communities with ONLY an ally bridge (no conflict), single-community scene -> 0 chars
    const allyOnly = makeTwoFactionPack({ includeConflictBridge: false, includeAllyBridge: true });
    const { index: idxAlly } = buildWorldFromPack(allyOnly.raw, [
      makeDirectOcc('o1', ['a1', 'a2', 'a3']),
      makeDirectOcc('o2', ['b1', 'b2', 'b3']),
    ]);
    const ovAlly = buildFactionOverview({ index: idxAlly, tick: 120, scope: 'story', spoilers: false, includeCanonBase: true });
    expect(ovAlly.communities.length).toBeGreaterThanOrEqual(2);
    // Only a1 & a2 (single community, no conflict bridge) -> 0 chars
    expect(buildMacroFactionBrief({ overview: ovAlly, sceneEntityIds: ['a1', 'a2'], index: idxAlly }).text).toBe('');
    // Cross-community scene (a1 + b1) with ally bridge -> emits <=320 chars!
    const crossRes = buildMacroFactionBrief({ overview: ovAlly, sceneEntityIds: ['a1', 'b1'], index: idxAlly });
    expect(crossRes.text.length).toBeGreaterThan(0);
    expect(crossRes.text.length).toBeLessThanOrEqual(320);
    expect(crossRes.bridgeIds.length).toBeGreaterThanOrEqual(1);

    // Gate 3b: single-community scene touching a community with an UNSTATED conflict bridge -> emits <=320 chars!
    const conflictPack = makeTwoFactionPack({ includeConflictBridge: true });
    const { index: idxConf } = buildWorldFromPack(conflictPack.raw, [
      makeDirectOcc('o1', ['a1', 'a2', 'a3']),
      makeDirectOcc('o2', ['b1', 'b2', 'b3']),
    ]);
    const ovConf = buildFactionOverview({ index: idxConf, tick: 120, scope: 'story', spoilers: false, includeCanonBase: true });
    // Scene has only a1 (conflict bridge is a2-b2, NOT in relationSection for [a1])
    const pairsA1 = relationSectionPairKeys(idxConf, ['a1'], 120);
    const unstatedConf = buildMacroFactionBrief({
      overview: ovConf,
      sceneEntityIds: ['a1'],
      existingRelationPairs: pairsA1,
      index: idxConf,
    });
    expect(unstatedConf.text.length).toBeGreaterThan(0);
    expect(unstatedConf.text.length).toBeLessThanOrEqual(320);
    expect(unstatedConf.text).toContain('[冲突]');
  });

  it('Gate 4: deduplicates pairs already in relationSection and pulses already in worldRumors', () => {
    const conflictPack = makeTwoFactionPack({ includeConflictBridge: true });
    const { index } = buildWorldFromPack(conflictPack.raw, [
      makeDirectOcc('o1', ['a1', 'a2', 'a3']),
      makeDirectOcc('o2', ['b1', 'b2', 'b3']),
    ]);

    const pulseId = 'pulse-east-tax';
    const ov = buildFactionOverview({
      index,
      tick: 200,
      scope: 'story',
      spoilers: false,
      includeCanonBase: true,
      livingWorld: {
        pulses: [
          {
            id: pulseId,
            stage: 'escalating',
            topicLabel: '东港商会税争',
            entityIds: ['a1'],
            placeIds: [],
            orgIds: ['org-east'],
            secretTruth: 'SECRET_DO_NOT_SHOW',
            circleScoped: null,
            publicOpen: {
              medium: '港口告示',
              publicBasis: '公开张贴',
              headline: '东港商会宣布提高驳船停泊费',
              summary: '东港商会今晨贴出新规，引发北岸商船不满。',
              scheduledTick: null,
            },
            createdTick: 180,
            updatedTick: 195,
            expiresTick: null,
          },
        ],
        archivedPulses: [],
        revision: 'lw-1',
      },
    });

    // When a2 & b2 are BOTH in the scene, relationSectionPairKeys contains `a2|b2` -> bridge is deduplicated!
    const existingPairs = relationSectionPairKeys(index, ['a2', 'b2'], 200);
    expect(existingPairs.has(pairKey('a2', 'b2'))).toBe(true);

    // With pulse NOT in existingPulseIds: pulse anchor can appear (cross-community triggerA still active)
    const withPulse = buildMacroFactionBrief({
      overview: ov,
      sceneEntityIds: ['a2', 'b2'],
      existingRelationPairs: existingPairs,
      existingPulseIds: new Set(),
      index,
    });
    expect(withPulse.bridgeIds).toHaveLength(0); // a2-b2 bridge deduplicated against relationSection!
    expect(withPulse.text).toContain('东港商会宣布提高驳船停泊费');

    // With pulse ALREADY in worldRumors (existingPulseIds): pulse is NOT repeated!
    const withoutDupPulse = buildMacroFactionBrief({
      overview: ov,
      sceneEntityIds: ['a2', 'b2'],
      existingRelationPairs: existingPairs,
      existingPulseIds: new Set([pulseId]),
      index,
    });
    expect(withoutDupPulse.bridgeIds).toHaveLength(0);
    expect(withoutDupPulse.text).not.toContain('东港商会宣布提高驳船停泊费');
  });
});

// -------------------------------------------------------------------------------------------------
// 4. CanonEngine Query Methods (factionOverview, packFactions) & stateHash Invariance

describe('M21 Wave 2 — CanonEngine.factionOverview(), packFactions(), blind safety & stateHash()', () => {
  it('packFactions() parses packText offline with zero play state, respects blind vs spoilers, and rejects invalid packs', () => {
    const { text } = makeTwoFactionPack({ includeGatedSecret: true, includeSecretIdentityLink: true });
    const { engine, model } = makeEngine();

    // Works even on an UNBOUND engine!
    expect(engine.factionOverview()).toBeNull();

    const blind = engine.packFactions(text, false);
    expect(blind.scope).toBe('canon');
    expect(blind.spoilers).toBe(false);
    expect(blind.communities.length).toBeGreaterThanOrEqual(2);
    expect(blind.stats.conflictBridges).toBeGreaterThanOrEqual(1);
    // Blind mode hides gate_* org & members and NEVER leaks secret identity links (zero identity bridges, zero note, never merged into a1's community)
    const blindBlob = JSON.stringify(blind);
    expect(blindBlob).not.toContain('隐秘议会');
    expect(blindBlob).not.toContain('禁区密使');
    expect(blindBlob).not.toContain('秘密双重身份');
    expect(blind.bridges.some((b) => b.source === 'identity')).toBe(false);
    const eastComm = blind.communities.find((c) => c.memberIds.includes('a1'));
    expect(eastComm).toBeDefined();
    expect(eastComm!.memberIds).not.toContain('secret-mask');

    const spoiled = engine.packFactions(text, true);
    expect(spoiled.spoilers).toBe(true);
    expect(spoiled.communities.length).toBeGreaterThan(blind.communities.length);
    const spoiledBlob = JSON.stringify(spoiled);
    expect(spoiledBlob).toContain('禁区密使甲');

    // 0 LLM calls!
    expect(model.calls).toHaveLength(0);

    // Invalid pack text throws EngineError('invalid_pack')
    expect(() => engine.packFactions('{bad json')).toThrow(EngineError);
  });

  it('factionOverview() returns blind-safe FactionOverview, hides unencountered cast, and leaves stateHash() 100% unchanged', async () => {
    const { text } = makeTwoFactionPack({
      includeUnencounteredThirdFaction: true,
      includeGatedSecret: true,
      includeSecretIdentityLink: true,
    });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    await seedAppearedCast(engine, host, model, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], ['a1', 'b1']);

    const hashBefore = stateHash(engine.current!.replay.state);
    const callsBefore = model.calls.length;

    const storyBlind = engine.factionOverview('story', false, true);
    expect(storyBlind).not.toBeNull();
    expect(storyBlind!.scope).toBe('story');
    expect(storyBlind!.spoilers).toBe(false);
    expect(storyBlind!.includeCanonBase).toBe(true);
    expect(storyBlind!.communities.length).toBe(2);
    expect(storyBlind!.stats.conflictBridges).toBeGreaterThanOrEqual(1);

    // Unencountered 3rd faction, gated secrets, and secret identity link NEVER leak into blind story overview!
    const blindJson = JSON.stringify(storyBlind);
    expect(blindJson).not.toContain('未出场秘社');
    expect(blindJson).not.toContain('幽影首领');
    expect(blindJson).not.toContain('隐秘议会');
    expect(blindJson).not.toContain('黑鸦面具');

    // Canon scope includes pack factions
    const canonSpoiled = engine.factionOverview('canon', true, false);
    expect(canonSpoiled).not.toBeNull();
    expect(canonSpoiled!.communities.length).toBeGreaterThanOrEqual(3);

    // Zero LLM calls & stateHash 100% unchanged!
    expect(model.calls.length).toBe(callsBefore);
    expect(stateHash(engine.current!.replay.state)).toBe(hashBefore);
  });
});

// -------------------------------------------------------------------------------------------------
// 5. End-to-End CanonEngine Turn Pipeline (All 6 Gates + Exact Review Echo Sync + Repair Sync)

describe('M21 Wave 2 — CanonEngine end-to-end turn pipeline (6 gates + User Refinement #1)', () => {
  it('injects <=320-char brief into GM draft AND echoes exact brief to evaluate; suppresses on factionBriefContext=false, nsfwMode, and leapTo', async () => {
    const { text } = makeTwoFactionPack({ includeUnencounteredThirdFaction: true, includeSecretIdentityLink: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    await seedAppearedCast(engine, host, model, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], ['a1', 'b1']);

    // --- Turn A: Normal cross-faction scene with factionBriefContext=true (default) ---
    model.on('evaluate', (inp) => inp.candidate?.includes('TURN_A_CROSS'), {
      scene_end: at(1, 8, 45),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('TURN_A_CROSS: 林岚与韩烈在港口交换视线，气氛微妙。');
    host.addUser('我向林岚打听北岸巡卫最近的动向。');
    expect(await engine.runOperation('normal')).toBe(true);

    const draftA = model.tasks('draft').at(-1)!.input.engineContext as string;
    const evalA = model.tasks('evaluate').at(-1)!.input.retrieved_context as string;

    expect(draftA).toContain('## FACTION OVERVIEW (READ-ONLY MACRO CONTEXT)');
    expect(evalA).toContain('## FACTION OVERVIEW GIVEN TO GM');
    // Extract exact body line after header in both GM and review packets and verify 1:1 parity + <= 320 chars!
    const gmBodyMatch = draftA.match(/## FACTION OVERVIEW \(READ-ONLY MACRO CONTEXT\)\n([^\n]+)/);
    const revBodyMatch = evalA.match(/## FACTION OVERVIEW GIVEN TO GM[^\n]*\n([^\n]+)/);
    expect(gmBodyMatch).not.toBeNull();
    expect(revBodyMatch).not.toBeNull();
    expect(gmBodyMatch![1].length).toBeLessThanOrEqual(320);
    expect(revBodyMatch![1]).toBe(gmBodyMatch![1]);
    // Blind safety: macro faction brief never leaks unencountered faction or secret identity
    expect(gmBodyMatch![1]).not.toContain('未出场秘社');
    expect(gmBodyMatch![1]).not.toContain('黑鸦面具');
    expect(gmBodyMatch![1]).not.toContain('秘密双重身份');
    expect(draftA).not.toContain('未出场秘社');

    // --- Turn B: Gate 1 — factionBriefContext: false emits 0 chars in GM & review ---
    engine.settings.factionBriefContext = false;
    model.on('evaluate', (inp) => inp.candidate?.includes('TURN_B_DISABLED'), {
      scene_end: at(1, 9, 0),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('TURN_B_DISABLED: 港口风平浪静。');
    host.addUser('我继续和林岚交谈。');
    expect(await engine.runOperation('normal')).toBe(true);

    const draftB = model.tasks('draft').at(-1)!.input.engineContext as string;
    const evalB = model.tasks('evaluate').at(-1)!.input.retrieved_context as string;
    expect(draftB).not.toContain('FACTION OVERVIEW');
    expect(evalB).not.toContain('FACTION OVERVIEW GIVEN TO GM');

    // --- Turn C: Gate 1 — nsfwMode suppresses macro brief even when factionBriefContext=true ---
    engine.settings.factionBriefContext = true;
    engine.campaign()!.nsfwMode = true;
    model.on('evaluate', (inp) => inp.candidate?.includes('TURN_C_NSFW'), {
      scene_end: at(1, 9, 15),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('TURN_C_NSFW: 房间内一片静谧。');
    host.addUser('我们回到私密房间休息。');
    expect(await engine.runOperation('normal')).toBe(true);

    const draftC = model.tasks('draft').at(-1)!.input.engineContext as string;
    const evalC = model.tasks('evaluate').at(-1)!.input.retrieved_context as string;
    expect(draftC).not.toContain('FACTION OVERVIEW');
    expect(evalC).not.toContain('FACTION OVERVIEW GIVEN TO GM');

    // --- Turn D: Gate 1 — leapTo suppresses macro brief ---
    engine.campaign()!.nsfwMode = false;
    model.on('evaluate', (inp) => inp.candidate?.includes('TURN_D_LEAP'), {
      scene_end: at(2, 9, 0),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('TURN_D_LEAP: 次日清晨，码头雾气散去。');
    host.addUser('{{time_leap:day2 09:00}} 一夜过去，次日清晨我来到码头。');
    expect(await engine.runOperation('normal')).toBe(true);

    const draftD = model.tasks('draft').at(-1)!.input.engineContext as string;
    const evalD = model.tasks('evaluate').at(-1)!.input.retrieved_context as string;
    expect(draftD).not.toContain('FACTION OVERVIEW');
    expect(evalD).not.toContain('FACTION OVERVIEW GIVEN TO GM');
  });

  it('User Refinement #1 E2E: when tight budgetChars drops macroFactionBrief from GM packet, turn succeeds without capacity error AND review does NOT echo it', async () => {
    const { text } = makeTwoFactionPack();
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    await seedAppearedCast(engine, host, model, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], ['a1', 'b1']);

    // Measure baseline required size by running a normal turn first, then tighten budget so required fits
    // while optional macroFactionBrief is dropped!
    model.on('evaluate', (inp) => inp.candidate?.includes('PROBE_TURN'), {
      scene_end: at(1, 8, 40),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('PROBE_TURN: 林岚站在码头边。');
    host.addUser('我走向林岚。');
    expect(await engine.runOperation('normal')).toBe(true);

    const probeDraft = model.tasks('draft').at(-1)!.input.engineContext as string;
    const pktStart = probeDraft.indexOf('[CANON ENGINE CONTEXT');
    const macroIdx = probeDraft.indexOf('## FACTION OVERVIEW (READ-ONLY MACRO CONTEXT)');
    expect(pktStart).toBeGreaterThanOrEqual(0);
    expect(macroIdx).toBeGreaterThan(pktStart);

    // Exact required length of the packet up to right before the optional macro faction section!
    // Setting budgetChars = requiredLen + 30 comfortably fits required[] (zero capacity error)
    // while strictly below required + 2 + macroFactionSection.length (>= 100 chars), forcing clean optional drop!
    const requiredLen = macroIdx - pktStart;
    engine.settings.budgetChars = requiredLen + 30;

    model.on('evaluate', (inp) => inp.candidate?.includes('TIGHT_BUDGET_TURN'), {
      scene_end: at(1, 8, 50),
      scene_entities: ['a1', 'b1'],
    });
    model.draft('TIGHT_BUDGET_TURN: 林岚简短回应了几句。');
    host.addUser('我走向林岚。');

    expect(await engine.runOperation('normal')).toBe(true);

    const tightDraft = model.tasks('draft').at(-1)!.input.engineContext as string;
    const tightEval = model.tasks('evaluate').at(-1)!.input.retrieved_context as string;

    // Brief was dropped from GM packet due to tight budget, zero capacity error thrown, AND review did NOT receive it!
    expect(tightDraft).not.toContain('FACTION OVERVIEW');
    expect(tightEval).not.toContain('FACTION OVERVIEW GIVEN TO GM');
  });

  it('keeps review echo synced across repair attempts when draft is rejected and rebuilt', async () => {
    const { text } = makeTwoFactionPack();
    const { engine, host, model } = makeEngine({ maxRepairs: 1 });
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    await seedAppearedCast(engine, host, model, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], ['a1', 'b1']);

    const draftsBefore = model.tasks('draft').length;
    const evalsBefore = model.tasks('evaluate').length;

    // Attempt 0 fails validation -> Attempt 1 repairs and succeeds
    model.on(
      'evaluate',
      (inp) => inp.candidate?.includes('BAD_ATTEMPT_0'),
      {
        decision: 'repair',
        scene_end: at(1, 8, 45),
        violations: [{ code: 'contradiction', quote: 'BAD_ATTEMPT_0', detail: 'scripted repair trigger' }],
      },
      true,
    );
    model.on(
      'evaluate',
      (inp) => inp.candidate?.includes('REPAIRED_ATTEMPT_1'),
      {
        decision: 'retain',
        scene_end: at(1, 8, 45),
        scene_entities: ['a1', 'b1'],
      },
      true,
    );
    model.draft('BAD_ATTEMPT_0: 错误草稿。', 'REPAIRED_ATTEMPT_1: 修正后的东港与北岸会面。');
    host.addUser('我和林岚讨论北岸的僵局。');
    expect(await engine.runOperation('normal')).toBe(true);

    const drafts = model.tasks('draft').slice(draftsBefore);
    const evals = model.tasks('evaluate').slice(evalsBefore);
    expect(drafts).toHaveLength(2);
    expect(evals).toHaveLength(2);

    for (let i = 0; i < 2; i++) {
      const gmCtx = drafts[i].input.engineContext as string;
      const revCtx = evals[i].input.retrieved_context as string;
      const gmMatch = gmCtx.match(/## FACTION OVERVIEW \(READ-ONLY MACRO CONTEXT\)\n([^\n]+)/);
      const revMatch = revCtx.match(/## FACTION OVERVIEW GIVEN TO GM[^\n]*\n([^\n]+)/);
      expect(gmMatch).not.toBeNull();
      expect(revMatch).not.toBeNull();
      expect(revMatch![1]).toBe(gmMatch![1]);
    }
  });
});
