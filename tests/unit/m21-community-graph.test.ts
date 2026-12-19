import { afterEach, describe, expect, it } from 'vitest';
import { buildBootstrap, validatePackText, type LoadedPack } from '../../src/core/index';
import { reduce } from '../../src/core/domain/reducer';
import type { CanonPack, LedgerRecord, Occurrence } from '../../src/core/domain/types';
import { WorldIndex } from '../../src/core/domain/world-query';
import {
  buildCommunityGraph,
  buildFactionOverview,
  buildMacroFactionBrief,
  clearFactionOverviewCache,
  leaksSecretIdentity,
  membershipView,
  visibleOrgMemberships,
  type LivingWorldState,
  type WorldPulse,
} from '../../src/core/index';
import { projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import type { PanelRelation } from '../../src/core/runtime/host';
import { demoRaw, ordinary } from './helpers';

let seqCounter = 1;

function nextSeq(): number {
  return seqCounter++;
}

function loadStrict(packObj: CanonPack) {
  const res = validatePackText(JSON.stringify(packObj));
  expect(res.ok, JSON.stringify(res.errors)).toBe(true);
  return res.loaded!;
}

function buildWorld(pack: LoadedPack, extraRecords: LedgerRecord[] = []): WorldIndex {
  const boot = buildBootstrap(pack, 0).records.map((r, i): LedgerRecord => ({
    ...r,
    recordId: `rec-boot-${i}`,
    sequence: i,
    branchId: 'b1',
    commitId: `c-boot-${i}`,
  }));
  const normalizedExtra = extraRecords.map((r, i) => ({
    ...r,
    sequence: boot.length + 1 + i,
  }));
  return new WorldIndex(pack, reduce(pack, [...boot, ...normalizedExtra]));
}

function makeBasePack(): CanonPack {
  const p = demoRaw();
  // Clean demo down to minimal valid sandbox pack with 1 source
  p.events = [];
  p.edges = [];
  p.arcs = [];
  p.relations = [];
  p.identity_links = [];
  p.entities = [];
  p.sandbox = { hints: [] };
  p.combat = { none: 'synthetic test fixture' };
  p.coverage = { start: { day: 0, minute: 0 }, end: { day: 10, minute: 1439 }, notes: 'test' };
  p.initial_state = { at: { day: 0, minute: 0 }, facts: [] };
  p.predicates = [
    { id: 'alive', description: 'is alive', value_type: 'boolean' },
    { id: 'members', description: 'organization members', value_type: 'entity_set' },
    { id: 'leader', description: 'organization leader', value_type: 'entity_ref' },
    { id: 'affiliation', description: 'organization affiliation', value_type: 'entity_ref' },
    { id: 'status', description: 'status text', value_type: 'string' },
    { id: 'location', description: 'current location', value_type: 'entity_ref' },
    { id: 'role', description: 'public role or title', value_type: 'string' },
  ];
  return p;
}

function addPerson(p: CanonPack, id: string, name: string, desc = 'person', sourceRef?: string) {
  const src = sourceRef ?? p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'person', static_description: desc, source_refs: [src] });
}

function addOrg(p: CanonPack, id: string, name: string, members: string[], leader?: string, sourceRef?: string) {
  const src = sourceRef ?? p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'organization', static_description: name, source_refs: [src] });
  if (members.length) {
    p.initial_state.facts.push({
      fact: { entity_id: id, predicate: 'members', value: members },
      source_refs: [src],
      note: 'initial members',
    });
  }
  if (leader) {
    p.initial_state.facts.push({
      fact: { entity_id: id, predicate: 'leader', value: leader },
      source_refs: [src],
      note: 'initial leader',
    });
  }
}

function addPlace(p: CanonPack, id: string, name: string, sourceRef?: string) {
  const src = sourceRef ?? p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'place', static_description: name, source_refs: [src] });
}

function addRel(p: CanonPack, a: string, b: string, bond: string, fromEvent: string | null = null) {
  const src = p.sources[0].id;
  p.relations ||= [];
  p.relations.push({
    people: [a, b],
    source_refs: [src],
    stages: [{ from_event: fromEvent, bond, views: [] }],
  });
}

function seedPlayerRecord(playerId: string, name: string): LedgerRecord {
  return {
    recordId: `rec-seed-${playerId}`,
    sequence: nextSeq(),
    commitId: `c-seed-${playerId}`,
    branchId: 'b1',
    kind: 'persona_seed',
    storyTime: { lo: 0, hi: 0, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: `Player ${name}`,
    evidenceKind: 'direct',
    runtimeEntities: [{ id: playerId, name, aliases: [], kind: 'person', description: 'player' }],
  };
}

function makeRelRecord(
  id: string,
  a: string,
  b: string,
  bond: string,
  opts?: { tick?: number; ended?: boolean; visibility?: LedgerRecord['visibility'] },
): LedgerRecord {
  const tick = opts?.tick ?? 100;
  return {
    recordId: id,
    sequence: nextSeq(),
    commitId: `c-${id}`,
    branchId: 'b1',
    kind: 'relation',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: opts?.visibility ?? { mode: 'public', knower_ids: [] },
    summary: `Rel ${a}-${b}: ${bond}`,
    evidenceKind: 'direct',
    relations: [{ people: [a, b], bond, views: [], ...(opts?.ended ? { ended: true } : {}), quote: bond, source: 'play' }],
  };
}

function makeGrudgeRecord(
  id: string,
  holder: string,
  why: string,
  opts?: { target?: string; tick?: number; visibility?: LedgerRecord['visibility']; ended?: 'avenged' | 'reconciled' | 'ui' },
): LedgerRecord {
  const tick = opts?.tick ?? 120;
  return {
    recordId: id,
    sequence: nextSeq(),
    commitId: `c-${id}`,
    branchId: 'b1',
    kind: 'hostility',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: opts?.visibility ?? { mode: 'public', knower_ids: [] },
    summary: `Grudge ${holder}: ${why}`,
    evidenceKind: 'direct',
    grudges: [
      {
        holder,
        ...(opts?.target ? { target: opts.target } : {}),
        why,
        quote: why,
        comes: tick + 60,
        ...(opts?.ended ? { ended: opts.ended } : {}),
        source: 'play',
      },
    ],
  };
}

function makeOccRecord(id: string, occ: Occurrence, recVis = occ.visibility): LedgerRecord {
  return {
    recordId: id,
    sequence: nextSeq(),
    commitId: `c-${id}`,
    branchId: 'b1',
    kind: 'world_event',
    storyTime: occ.time,
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [occ.occurrenceId],
    visibility: recVis,
    summary: occ.title,
    evidenceKind: 'direct',
    occurrences: [occ],
  };
}

function makeTimeAdvance(id: string, tick: number): LedgerRecord {
  return {
    recordId: id,
    sequence: nextSeq(),
    commitId: `c-${id}`,
    branchId: 'b1',
    kind: 'time_advance',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: `Advance to ${tick}`,
    evidenceKind: 'direct',
  };
}

afterEach(() => {
  clearFactionOverviewCache();
});

// =================================================================================================
// 1. visibleOrgMemberships (ID-preserving + exact membershipView gates)
// =================================================================================================
describe('visibleOrgMemberships (views.ts)', () => {
  it('preserves canonical IDs across homonyms and enforces gate_*, privateCommits, and supportRecord visibility', () => {
    const p = makeBasePack();
    const src = p.sources[0].id;
    p.sources.push({ id: 'gate_secret_arc', title: 'Locked arc', locator: 'ch9', kind: 'primary', notes: '' });
    // Two distinct people sharing the exact same display name ("陈默")
    addPerson(p, 'p_chen_1', '陈默');
    addPerson(p, 'p_chen_2', '陈默');
    addPerson(p, 'p_gated', '封印角色', 'gated', 'gate_secret_arc');
    addOrg(p, 'org_harbor', '灰港公会', ['p_chen_1', 'p_chen_2', 'p_gated'], 'p_chen_1');
    addOrg(p, 'org_gated', '隐藏教团', ['p_chen_1', 'p_chen_2'], 'p_chen_1', 'gate_secret_arc');
    addOrg(p, 'org_secret_fact', '暗影阁', []);
    ordinary(p);

    const pack = loadStrict(p);
    const player = 'rt.player.scout';
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '旅人'),
      // Secret fact adding members to org_secret_fact (player is NOT a knower)
      {
        recordId: 'rec-secret-members',
        sequence: nextSeq(),
        commitId: 'c-secret-members',
        branchId: 'b1',
        kind: 'world_event',
        storyTime: { lo: 50, hi: 50, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'org_secret_fact', predicate: 'members', value: ['p_chen_1', 'p_chen_2'] }],
        eventOccurrenceIds: [],
        visibility: { mode: 'secret', knower_ids: ['p_chen_1'] },
        summary: 'Secret org members',
        evidenceKind: 'direct',
      },
      // Runtime org created in a private commit (hidden from blind player)
      {
        recordId: 'rec-priv-rt',
        sequence: nextSeq(),
        commitId: 'c-priv-rt',
        branchId: 'b1',
        kind: 'world_event',
        storyTime: { lo: 60, hi: 60, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'rt.org.hidden', predicate: 'members', value: ['p_chen_1'] }],
        eventOccurrenceIds: ['occ-priv-rt'],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Mixed private commit',
        evidenceKind: 'direct',
        runtimeEntities: [{ id: 'rt.org.hidden', name: '暗线小组', aliases: [], kind: 'organization', description: 'hidden' }],
        occurrences: [
          {
            occurrenceId: 'occ-priv-rt',
            title: '密谋',
            account: '暗中会面',
            actors: ['p_chen_1'],
            affected: [],
            locations: [],
            time: { lo: 60, hi: 60, precision: 'minute' },
            outcome: [],
            causes: [],
            refPhrases: [],
            origin: 'gm',
            visibility: { mode: 'secret', knower_ids: ['p_chen_1'] },
          },
        ],
      },
    ];

    const idx = buildWorld(pack, records);
    const list = visibleOrgMemberships(idx, 100, false, player);
    const harbor = list.find((o) => o.orgId === 'org_harbor');
    expect(harbor).toBeDefined();
    expect(harbor!.orgName).toBe('灰港公会');
    expect(harbor!.leaderId).toBe('p_chen_1');
    // Both homonyms preserved by distinct IDs; p_gated filtered out!
    expect(harbor!.memberIds).toEqual(['p_chen_1', 'p_chen_2']);
    // Gated org and privateCommit runtime org excluded
    expect(list.some((o) => o.orgId === 'org_gated')).toBe(false);
    expect(list.some((o) => o.orgId === 'rt.org.hidden')).toBe(false);
    // Secret supportRecordId members excluded
    const secretFactOrg = list.find((o) => o.orgId === 'org_secret_fact');
    expect(secretFactOrg?.memberIds ?? []).toEqual([]);

    // Existing membershipView() behavior unchanged
    const mv = membershipView(idx, 100, null, false);
    expect(mv.now.find((o) => o.id === 'org_harbor')?.members).toEqual(['陈默', '陈默']);
    expect(mv.now.some((o) => o.id === 'org_gated')).toBe(false);
  });

  it('projects bound playerIdentity sourceId cleanly without duplicating player and sourceId', () => {
    const p = makeBasePack();
    addPerson(p, 'pack_hero', '星落');
    addPerson(p, 'ally_1', '云霄');
    addOrg(p, 'org_star', '星辰会', ['pack_hero', 'ally_1'], 'pack_hero');
    ordinary(p);
    const pack = loadStrict(p);
    const player = 'rt.player.star';
    const rawIdx = buildWorld(pack, [seedPlayerRecord(player, '星落')]);
    const boundIdx = projectPlayerIdentity(rawIdx, {
      packHash: pack.hash,
      playerIdentity: { playerId: player, sourceId: 'pack_hero', packHash: pack.hash },
    });

    const orgs = visibleOrgMemberships(boundIdx, 10, false, player);
    const star = orgs.find((o) => o.orgId === 'org_star')!;
    expect(star).toBeDefined();
    expect(star.leaderId).toBe(player);
    expect(star.memberIds).toEqual(['ally_1', player].sort());
    expect(star.memberIds).not.toContain('pack_hero');
  });
});

// =================================================================================================
// 2. 100% Determinism Across Repeated Runs & Entity/Relation Insertion Orders
// =================================================================================================
describe('M21 Determinism & Insertion-Order Invariance', () => {
  function makeMultiFactionPack(reverseOrder: boolean): CanonPack {
    const p = makeBasePack();
    const people: [string, string][] = [
      ['a1', '白松'], ['a2', '青岚'], ['a3', '墨羽'], ['a4', '林汐'],
      ['b1', '铁衡'], ['b2', '赤霄'], ['b3', '玄策'], ['b4', '霜刃'],
      ['c1', '云起'], ['c2', '星遥'], ['c3', '霁月'],
      ['lone1', '独行客'],
    ];
    if (reverseOrder) people.reverse();
    for (const [id, name] of people) addPerson(p, id, name);

    const orgs: [string, string, string[], string][] = [
      ['org_a', '青灯书院', ['a1', 'a2', 'a3', 'a4'], 'a1'],
      ['org_b', '铸铁司', ['b1', 'b2', 'b3', 'b4'], 'b1'],
      ['org_c', '观星台', ['c1', 'c2', 'c3'], 'c1'],
    ];
    if (reverseOrder) orgs.reverse();
    for (const [id, name, members, leader] of orgs) {
      addOrg(p, id, name, reverseOrder ? [...members].reverse() : members, leader);
    }

    const rels: [string, string, string][] = [
      ['a1', 'a2', '挚友'],
      ['a2', 'a3', '师徒'],
      ['a3', 'a4', '同僚'],
      ['b1', 'b2', '战友'],
      ['b2', 'b3', '搭档'],
      ['b3', 'b4', '部下'],
      ['c1', 'c2', '盟友'],
      ['c2', 'c3', '同门'],
      ['a1', 'c1', '合作联络人'],
      ['a2', 'b1', '死敌'],
      ['b2', 'c2', '敌对'],
      ['lone1', 'a4', '路人'],
    ];
    if (reverseOrder) rels.reverse();
    for (const [x, y, bond] of rels) {
      addRel(p, reverseOrder ? y : x, reverseOrder ? x : y, bond);
    }
    ordinary(p);
    return p;
  }

  it('produces 100% identical FactionOverview across repeated runs and reversed entity/relation/org insertion orders', () => {
    const packFwd = loadStrict(makeMultiFactionPack(false));
    const packRev = loadStrict(makeMultiFactionPack(true));
    const idxFwd = buildWorld(packFwd);
    const idxRev = buildWorld(packRev);

    const run1 = buildFactionOverview({ index: idxFwd, scope: 'canon', spoilers: false });
    clearFactionOverviewCache();
    const run2 = buildFactionOverview({ index: idxFwd, scope: 'canon', spoilers: false });
    clearFactionOverviewCache();
    const runRev = buildFactionOverview({ index: idxRev, scope: 'canon', spoilers: false });

    expect(run1).toEqual(run2);
    expect(runRev).toEqual(run1);
    expect(run1.communities.length).toBe(3);
    expect(run1.stats.conflictBridges).toBeGreaterThanOrEqual(2);
    expect(run1.stats.allyBridges).toBeGreaterThanOrEqual(1);
    expect(run1.unclustered.count).toBe(1);
    expect(run1.unclustered.preview[0].entityId).toBe('lone1');
  });
});

// =================================================================================================
// 3. Dual-Channel Signed Separation: Hostile Bonds, Grudges, Resolved Hostility, Neutral/Ended, Panel
// =================================================================================================
describe('M21 Signed-Edge Polarity & Hostile/Grudge Separation', () => {
  it('never merges deadly enemies even when in the same organization, emitting a conflict bridge instead', () => {
    const p = makeBasePack();
    const ids = ['alpha1', 'alpha2', 'alpha3', 'beta1', 'beta2', 'beta3'];
    for (const id of ids) addPerson(p, id, `角色_${id}`);
    // All 6 belong to the SAME organization!
    addOrg(p, 'org_council', '议会', ids, 'alpha1');
    // Tight sub-groups
    addRel(p, 'alpha1', 'alpha2', '生死之交');
    addRel(p, 'alpha1', 'alpha3', '心腹');
    addRel(p, 'alpha2', 'alpha3', '搭档');
    addRel(p, 'beta1', 'beta2', '生死之交');
    addRel(p, 'beta1', 'beta3', '心腹');
    addRel(p, 'beta2', 'beta3', '搭档');
    // Deadly hostility between alpha1 and beta1 (and sub-faction friction)
    addRel(p, 'alpha1', 'beta1', '死敌');
    addRel(p, 'alpha2', 'beta2', '仇敌');
    addRel(p, 'alpha3', 'beta3', '宿敌');
    ordinary(p);

    const pack = loadStrict(p);
    const idx = buildWorld(pack);
    const ov = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false });

    const commOf = (id: string) => ov.communities.find((c) => c.memberIds.includes(id))?.id;
    expect(commOf('alpha1')).toBeDefined();
    expect(commOf('beta1')).toBeDefined();
    expect(commOf('alpha1')).not.toBe(commOf('beta1'));
    expect(commOf('alpha2')).not.toBe(commOf('beta2'));
    expect(commOf('alpha3')).not.toBe(commOf('beta3'));

    const conflictBridge = ov.bridges.find(
      (b) =>
        b.kind === 'conflict' &&
        ((b.personA === 'alpha1' && b.personB === 'beta1') || (b.personA === 'beta1' && b.personB === 'alpha1')),
    );
    expect(conflictBridge).toBeDefined();
    // Same-org enemies must NOT produce an ally bridge between alpha1 and beta1
    const bogusAlly = ov.bridges.find(
      (b) =>
        b.kind === 'ally' &&
        ((b.personA === 'alpha1' && b.personB === 'beta1') || (b.personA === 'beta1' && b.personB === 'alpha1')),
    );
    expect(bogusAlly).toBeUndefined();
  });

  it('zeros orgPos & coocPos on active grudgesNow(), emits conflict bridge with source="grudge", and respects resolved hostility', () => {
    const p = makeBasePack();
    addPerson(p, 'ally_a', '明轩');
    addPerson(p, 'ally_b', '清歌');
    addPerson(p, 'nemesis', '黑曜');
    addPerson(p, 'minion_1', '影卫甲');
    addPerson(p, 'minion_2', '影卫乙');
    addPerson(p, 'reconciled_foe', '浪客');
    addPerson(p, 'ended_ex', '旧友');
    addPerson(p, 'stranger_x', '路过者');
    const player = 'rt.player.protag';
    addOrg(p, 'org_same', '同盟会', ['ally_a', 'ally_b', 'nemesis']);
    ordinary(p);

    const pack = loadStrict(p);
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '主角'),
      // Put player in org_same too
      {
        recordId: 'rec-join',
        sequence: nextSeq(),
        commitId: 'c-join',
        branchId: 'b1',
        kind: 'world_event',
        storyTime: { lo: 10, hi: 10, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'add', entity_id: 'org_same', predicate: 'members', value: [player] }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Join org',
        evidenceKind: 'direct',
      },
      makeRelRecord('r1', player, 'ally_a', '挚友', { tick: 20 }),
      makeRelRecord('r2', 'ally_a', 'ally_b', '搭档', { tick: 21 }),
      makeRelRecord('r3', player, 'reconciled_foe', '化敌为友的战友', { tick: 22 }),
      makeRelRecord('r4', 'nemesis', 'minion_1', '主仆', { tick: 23 }),
      makeRelRecord('r5', 'minion_1', 'minion_2', '同伙', { tick: 24 }),
      makeRelRecord('r6', 'nemesis', 'minion_2', '心腹', { tick: 25 }),
      makeRelRecord('r7', player, 'ended_ex', '挚友', { tick: 26, ended: true }),
      makeRelRecord('r8', player, 'stranger_x', '路人', { tick: 27 }),
      // 3 shared fight scenes between player and nemesis (co-occurrence must be vetoed by grudge!)
      ...[30, 40, 50].map((t, i) =>
        makeOccRecord(`occ-clash-${i}`, {
          occurrenceId: `occ-clash-${i}`,
          title: `冲突交锋 ${i + 1}`,
          account: `主角与黑曜第 ${i + 1} 次交手`,
          actors: [player, 'nemesis'],
          affected: [player, 'nemesis'],
          locations: [],
          time: { lo: t, hi: t, precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        }),
      ),
      makeGrudgeRecord('rec-grudge-nem', 'nemesis', '夺宝血仇', { tick: 60 }),
      makeTimeAdvance('rec-adv', 100),
    ];

    const idx = buildWorld(pack, records);
    const ov = buildFactionOverview({ index: idx, scope: 'story', spoilers: false, player });

    const commOf = (id: string) => ov.communities.find((c) => c.memberIds.includes(id))?.id;
    expect(commOf(player)).toBeDefined();
    expect(commOf('nemesis')).toBeDefined();
    // Hard Signed Veto: grudge separates player and nemesis despite same org + 3 shared occurrences
    expect(commOf(player)).not.toBe(commOf('nemesis'));
    // Resolved hostility ("化敌为友的战友") treated as positive, merged into player's circle
    expect(commOf('reconciled_foe')).toBe(commOf(player));
    // Neutral & ended ties stay unclustered
    expect(commOf('ended_ex')).toBeUndefined();
    expect(commOf('stranger_x')).toBeUndefined();

    const grudgeBridge = ov.bridges.find(
      (b) =>
        b.kind === 'conflict' &&
        b.source === 'grudge' &&
        ((b.personA === player && b.personB === 'nemesis') || (b.personA === 'nemesis' && b.personB === player)),
    );
    expect(grudgeBridge).toBeDefined();
    expect(grudgeBridge!.label).toContain('夺宝血仇');
  });

  it('applies panel positive/negative polarity in story scope only', () => {
    const p = makeBasePack();
    addPerson(p, 'p1', '林风');
    addPerson(p, 'p2', '江雪');
    addPerson(p, 'p3', '赵炎');
    addPerson(p, 'p4', '沈寒');
    ordinary(p);
    const pack = loadStrict(p);
    const player = 'rt.player.me';
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '我'),
      makeRelRecord('r-p12', 'p1', 'p2', '挚友'),
      makeRelRecord('r-p34', 'p3', 'p4', '挚友'),
    ];
    const idx = buildWorld(pack, records);
    const panel: PanelRelation[] = [
      { name: '林风', affinity: 60, trust: 50, bond: '信赖伙伴', quote: '' },
      { name: '赵炎', affinity: -40, trust: -30, bond: '暗怀敌意', quote: '' },
    ];
    const ov = buildFactionOverview({ index: idx, scope: 'story', spoilers: false, player, panel });
    const commOf = (id: string) => ov.communities.find((c) => c.memberIds.includes(id))?.id;
    expect(commOf(player)).toBe(commOf('p1'));
    expect(commOf(player)).not.toBe(commOf('p3'));
    expect(ov.bridges.some((b) => b.kind === 'conflict' && (b.personA === 'p3' || b.personB === 'p3'))).toBe(true);
  });
});

// =================================================================================================
// 4. Mega-Org Guard (S > 24): Zero Clique Blowup, Sub-Factions Preserved
// =================================================================================================
describe('M21 Mega-Org Guard (S > 24)', () => {
  it('avoids O(S^2) clique blowup on a 60-member mega-org and preserves distinct internal sub-factions', () => {
    const p = makeBasePack();
    const allMembers: string[] = [];
    for (let i = 0; i < 60; i++) {
      const id = `m_${String(i).padStart(2, '0')}`;
      addPerson(p, id, `成员${i}`);
      allMembers.push(id);
    }
    // One 60-member mega-org (city / academy scale) with m_00 as leader
    addOrg(p, 'org_mega', '巨型学院城', allMembers, 'm_00');

    // 4 tightly-knit 8-member clubs inside the mega-org (members 1..32), no cross-club edges
    for (let g = 0; g < 4; g++) {
      const base = 1 + g * 8;
      for (let i = 0; i < 8; i++) {
        for (let j = i + 1; j < 8; j++) {
          if (j <= i + 3) {
            addRel(p, allMembers[base + i], allMembers[base + j], '挚友');
          }
        }
      }
    }
    ordinary(p);

    const pack = loadStrict(p);
    const idx = buildWorld(pack);
    const t0 = performance.now();
    const graph = buildCommunityGraph({ index: idx, scope: 'canon', spoilers: false });
    const ov = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false });
    const elapsed = performance.now() - t0;

    // Without mega-org guard, 60*59/2 = 1770 clique edges would be generated; with guard, far fewer!
    expect(graph.posEdges.length).toBeLessThan(250);
    // Must NOT collapse into 1 single 60-member giant blob; the 4 sub-factions stay distinct
    expect(ov.communities.length).toBeGreaterThanOrEqual(4);
    const cClub0 = ov.communities.find((c) => c.memberIds.includes('m_01'))?.id;
    const cClub1 = ov.communities.find((c) => c.memberIds.includes('m_09'))?.id;
    const cClub2 = ov.communities.find((c) => c.memberIds.includes('m_17'))?.id;
    const cClub3 = ov.communities.find((c) => c.memberIds.includes('m_25'))?.id;
    expect(new Set([cClub0, cClub1, cClub2, cClub3]).size).toBe(4);
    expect(elapsed).toBeLessThan(50);
  });
});

// =================================================================================================
// 5. 900+ Node / 1,600+ Edge Scale Benchmark & 12-Slot O(1) LRU Cache Invalidation
// =================================================================================================
describe('M21 900+ Node / 1,600+ Edge Performance & 12-Slot LRU Cache', () => {
  function makeLargeScalePack(numFactions = 28, membersPerFaction = 32, loners = 24): CanonPack {
    const p = makeBasePack();
    const megaMembers: string[] = [];
    let idx = 0;

    for (let f = 0; f < numFactions; f++) {
      const fMembers: string[] = [];
      for (let m = 0; m < membersPerFaction; m++) {
        const id = `n_${String(idx++).padStart(4, '0')}`;
        addPerson(p, id, `角色${idx}`);
        fMembers.push(id);
        if (f < 3 && m < 28) megaMembers.push(id);
      }
      // Small orgs (size 12 <= 24) for first half of members, ensuring rich org + relation structure
      addOrg(p, `org_f${f}`, `势力_${f}`, fMembers.slice(0, 10), fMembers[0]);
      // Intra-faction sparse edges (~2 edges per node -> ~1,750 edges total)
      for (let m = 0; m < fMembers.length; m++) {
        const next1 = fMembers[(m + 1) % fMembers.length];
        const next2 = fMembers[(m + 2) % fMembers.length];
        addRel(p, fMembers[m], next1, m % 3 === 0 ? '挚友' : '盟友');
        if (m % 2 === 0) addRel(p, fMembers[m], next2, '同僚');
      }
      // Cross-faction bridges (ally & conflict)
      if (f > 0) {
        const prevHub = `n_${String((f - 1) * membersPerFaction).padStart(4, '0')}`;
        const curHub = fMembers[0];
        addRel(p, prevHub, curHub, f % 2 === 0 ? '宿敌' : '合作联络人');
      }
    }
    // Add an 84-member mega-org across first 3 factions to exercise mega-org guard at scale
    addOrg(p, 'org_mega_city', '都城总署', megaMembers, megaMembers[0]);
    for (let k = 0; k < loners; k++) {
      addPerson(p, `loner_${k}`, `孤客${k}`);
    }
    ordinary(p);
    return p;
  }

  it('clusters 920 nodes / 1,600+ edges in < 50 ms cold and < 1 ms warm LRU hit, invalidating on relation/grudge change', () => {
    const rawPack = makeLargeScalePack(28, 32, 24); // 28*32 + 24 = 920 persons, ~1,600+ explicit relations + org edges
    expect(rawPack.entities.filter((e) => e.kind === 'person').length).toBe(920);
    expect((rawPack.relations || []).length).toBeGreaterThanOrEqual(1350);

    const pack = loadStrict(rawPack);
    const player = 'rt.player.bench';
    const seed = [seedPlayerRecord(player, '测试者')];
    const idx = buildWorld(pack, seed);

    // Warm up JIT once, then time 3 fully uncached cold runs and take the best wall-clock
    // sample so a single OS scheduling pause under 200+ parallel Vitest workers cannot flake.
    buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, player });
    let coldMs = Infinity;
    let cold = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, player });
    for (let sample = 0; sample < 3; sample++) {
      clearFactionOverviewCache();
      const t0 = performance.now();
      cold = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, player });
      coldMs = Math.min(coldMs, performance.now() - t0);
    }

    expect(cold.stats.communityCount).toBeGreaterThanOrEqual(20);
    expect(cold.stats.clusteredPeople).toBeGreaterThanOrEqual(800);
    expect(cold.bridges.length).toBeLessThanOrEqual(24);

    // Verify Leiden-style positive connectivity refinement on every returned community at 920-node scale
    const graphCheck = buildCommunityGraph({ index: idx, scope: 'canon', spoilers: false, player });
    const adj = new Map<string, string[]>();
    for (const e of graphCheck.posEdges) {
      const a = graphCheck.nodeIds[e.u];
      const b = graphCheck.nodeIds[e.v];
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a)!.push(b);
      adj.get(b)!.push(a);
    }
    for (const c of cold.communities) {
      expect(c.memberCount).toBeGreaterThanOrEqual(2);
      expect(c.bridges.length).toBeLessThanOrEqual(6);
      expect(Number.isFinite(c.cohesion)).toBe(true);
      const memberSet = new Set(c.memberIds);
      const seen = new Set<string>([c.memberIds[0]]);
      const q = [c.memberIds[0]];
      while (q.length) {
        const cur = q.shift()!;
        for (const nxt of adj.get(cur) || []) {
          if (memberSet.has(nxt) && !seen.has(nxt)) {
            seen.add(nxt);
            q.push(nxt);
          }
        }
      }
      expect(seen.size).toBe(c.memberCount);
    }
    expect(coldMs).toBeLessThan(50);

    // Warm LRU cache hit (< 1 ms)
    const t1 = performance.now();
    const warm = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, player });
    const warmMs = performance.now() - t1;
    expect(warm).toBe(cold); // exact cached reference
    expect(warmMs).toBeLessThan(1);

    // Cache invalidation on relation & grudge mutation (even though stateHash omits relations/grudges!)
    const storyBase = buildFactionOverview({ index: idx, scope: 'story', spoilers: false, player });
    expect(storyBase.communities.length).toBe(0);

    const r1 = makeRelRecord('rec-bench-r1', player, 'n_0000', '挚友', { tick: 10 });
    const r2 = makeRelRecord('rec-bench-r2', 'n_0000', 'n_0001', '挚友', { tick: 11 });
    const adv = makeTimeAdvance('rec-bench-adv', 50);
    const idxRel = buildWorld(pack, [...seed, r1, r2, adv]);
    const storyAfterRel = buildFactionOverview({ index: idxRel, scope: 'story', spoilers: false, player });
    expect(storyAfterRel).not.toBe(storyBase);
    expect(storyAfterRel.communities.length).toBe(1);
    expect(storyAfterRel.revision).not.toBe(storyBase.revision);

    const g1 = makeGrudgeRecord('rec-bench-g1', 'n_0032', '新仇', { tick: 12 });
    const r3 = makeRelRecord('rec-bench-r3', 'n_0032', 'n_0033', '死党', { tick: 12 });
    const idxGrudge = buildWorld(pack, [...seed, r1, r2, r3, g1, adv]);
    const storyAfterGrudge = buildFactionOverview({ index: idxGrudge, scope: 'story', spoilers: false, player });
    expect(storyAfterGrudge).not.toBe(storyAfterRel);
    expect(storyAfterGrudge.stats.conflictBridges).toBeGreaterThanOrEqual(1);
    expect(storyAfterGrudge.revision).not.toBe(storyAfterRel.revision);

    // Verify 12-slot LRU eviction handles > 12 distinct keys cleanly
    for (let i = 0; i < 15; i++) {
      buildFactionOverview({ index: idxRel, scope: 'story', spoilers: false, player, tick: 100 + i });
    }
    const afterEvict = buildFactionOverview({ index: idxRel, scope: 'story', spoilers: false, player, tick: 114 });
    expect(afterEvict.communities.length).toBe(1);
  });
});

// =================================================================================================
// 6. All 8 Anti-Spoiler & M15 Isolation Seals + User Refinements #2 & #3
// =================================================================================================
describe('M21 Anti-Spoiler & M15 Isolation Seals (1-8)', () => {
  function makeM15SecretPack(withSecretLinks: boolean): CanonPack {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPerson(p, 'mira', '米拉', '表面是书店店员，实则是暗夜组织的头目');
    addPerson(p, 'a2', '苏青', '店员');
    addPerson(p, 'a3', '周宁', '学徒');
    addPerson(p, 'mask_a', '夜鸦', '蒙面信使');
    addPerson(p, 'b2', '铁手', '护卫');
    addPerson(p, 'b3', '灰狼', '斥候');
    addPerson(p, 'watcher', '守密人', '旁观者');

    addOrg(p, 'org_book', '旧书铺', ['mira', 'a2', 'a3'], 'mira');
    addOrg(p, 'org_night', '夜巡团', ['mask_a', 'b2', 'b3'], 'mask_a');
    addRel(p, 'mira', 'a2', '挚友');
    addRel(p, 'a2', 'a3', '搭档');
    addRel(p, 'mask_a', 'b2', '战友');
    addRel(p, 'b2', 'b3', '搭档');
    addRel(p, 'mira', 'mask_a', '表面互不相熟的雇佣关系');

    if (withSecretLinks) {
      p.identity_links = [
        {
          people: ['mira', 'mask_a'],
          mode: 'same_body',
          secrecy: 'secret',
          knower_ids: [],
          note: '暗夜伪装',
          source_refs: [src],
        },
        {
          people: ['a2', 'b2'],
          mode: 'linked_mind',
          secrecy: 'restricted',
          knower_ids: ['watcher'],
          note: '远端共鸣',
          source_refs: [src],
        },
      ];
    }
    ordinary(p);
    return p;
  }

  it('Seal #1 & #4: produces bit-for-bit identical blind FactionOverview with vs without secret same_body/linked_mind links, never exposes pack bio in roleHint, and reveals read-only identity bridge only with spoilers', () => {
    const player = 'rt.player.blind';
    const seed = [seedPlayerRecord(player, '旅人')];

    const packNo = loadStrict(makeM15SecretPack(false));
    const packSec = loadStrict(makeM15SecretPack(true));
    const idxNo = buildWorld(packNo, seed);
    const idxSec = buildWorld(packSec, seed);

    const ovNo = buildFactionOverview({ index: idxNo, scope: 'canon', spoilers: false, player });
    clearFactionOverviewCache();
    const ovSec = buildFactionOverview({ index: idxSec, scope: 'canon', spoilers: false, player });

    // BIT-FOR-BIT IDENTICAL including revision!
    expect(ovSec).toEqual(ovNo);
    expect(ovSec.bridges.some((b) => b.source === 'identity')).toBe(false);
    // Seal #4: pack static_description ("实则是暗夜组织的头目") NEVER copied into blind roleHint
    expect(JSON.stringify(ovSec)).not.toContain('暗夜组织的头目');
    expect(JSON.stringify(ovSec)).not.toContain('暗夜伪装');
    expect(JSON.stringify(ovSec)).not.toContain('远端共鸣');

    // Nodes stay strictly unmerged even in spoilers=true, while identity link surfaces as a read-only bridge
    const ovSpoil = buildFactionOverview({ index: idxSec, scope: 'canon', spoilers: true, player });
    const commMira = ovSpoil.communities.find((c) => c.memberIds.includes('mira'))?.id;
    const commMask = ovSpoil.communities.find((c) => c.memberIds.includes('mask_a'))?.id;
    expect(commMira).toBeDefined();
    expect(commMask).toBeDefined();
    expect(commMira).not.toBe(commMask);
    expect(ovSpoil.bridges.some((b) => b.source === 'identity')).toBe(true);
  });

  it('Seal #2 (User Refinement #2): grudgesNow() isolates g.target on secret alter-ego AND blocks sameBodyPeers death side-channel', () => {
    // Part A: Grudge targeting player's secret alter-ego MUST attach ONLY to (holder, alterEgo), NEVER to civilian player!
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPerson(p, 'civ_a1', '安宁');
    addPerson(p, 'civ_a2', '温言');
    addPerson(p, 'mask_hero', '银狐');
    addPerson(p, 'mask_b1', '夜枭');
    addPerson(p, 'mask_b2', '暗隼');
    addPerson(p, 'foe_c1', '赤狼');
    addPerson(p, 'foe_c2', '狂熊');
    addPerson(p, 'foe_c3', '毒蝎');
    // NPC secret pair for death side-channel test
    addPerson(p, 'npc_day', '白昼商人');
    addPerson(p, 'npc_night', '暗影刺客');
    addPerson(p, 'npc_ally', '暗影帮手');
    ordinary(p);

    const player = 'rt.player.civilian';
    const makeRecords = (includeNpcSecretLink: boolean): LedgerRecord[] => [
      seedPlayerRecord(player, '林川'),
      // Player's secret same_body link to mask_hero
      {
        recordId: 'rec-idlink-player',
        sequence: nextSeq(),
        commitId: 'c-idlink-player',
        branchId: 'b1',
        kind: 'identity_link',
        storyTime: { lo: 5, hi: 5, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Player secret guise',
        evidenceKind: 'direct',
        identityLinks: [
          { a: player, b: 'mask_hero', mode: 'same_body', secrecy: 'secret', quote: '', source: 'persona' },
          ...(includeNpcSecretLink
            ? [{ a: 'npc_day', b: 'npc_night', mode: 'same_body' as const, secrecy: 'secret' as const, quote: '', source: 'play' as const }]
            : []),
        ],
      },
      // Faction A (civilian player)
      makeRelRecord('r-a1', player, 'civ_a1', '挚友', { tick: 10 }),
      makeRelRecord('r-a2', player, 'civ_a2', '挚友', { tick: 11 }),
      makeRelRecord('r-a3', 'civ_a1', 'civ_a2', '挚友', { tick: 12 }),
      // Faction B (alter-ego mask_hero)
      makeRelRecord('r-b1', 'mask_hero', 'mask_b1', '战友', { tick: 13 }),
      makeRelRecord('r-b2', 'mask_hero', 'mask_b2', '战友', { tick: 14 }),
      makeRelRecord('r-b3', 'mask_b1', 'mask_b2', '战友', { tick: 15 }),
      // Faction C (antagonist foe_c1)
      makeRelRecord('r-c1', 'foe_c1', 'foe_c2', '同伙', { tick: 16 }),
      makeRelRecord('r-c2', 'foe_c1', 'foe_c3', '同伙', { tick: 17 }),
      makeRelRecord('r-c3', 'foe_c2', 'foe_c3', '同伙', { tick: 18 }),
      // NPC assassin cluster
      makeRelRecord('r-n1', 'npc_night', 'npc_ally', '搭档', { tick: 19 }),
      // Grudge from foe_c1 strictly targeting alter-ego mask_hero (NOT civilian player!)
      makeGrudgeRecord('rec-g-mask', 'foe_c1', '破坏走私线', { target: 'mask_hero', tick: 25 }),
      // Grudge from npc_night targeting player, while npc_day is killed (secret same_body death side-channel!)
      makeGrudgeRecord('rec-g-night', 'npc_night', '暗杀悬赏', { target: player, tick: 26 }),
      {
        recordId: 'rec-day-dead',
        sequence: nextSeq(),
        commitId: 'c-day-dead',
        branchId: 'b1',
        kind: 'world_event',
        storyTime: { lo: 30, hi: 30, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'npc_day', predicate: 'alive', value: false }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Merchant died',
        evidenceKind: 'direct',
      },
      // Secret grudge record (player is not knower -> must be excluded in blind mode)
      makeGrudgeRecord('rec-g-secret', 'foe_c2', '绝密追杀令', {
        target: player,
        tick: 35,
        visibility: { mode: 'secret', knower_ids: ['foe_c2'] },
      }),
      makeTimeAdvance('rec-t-50', 50),
    ];

    const pack = loadStrict(p);
    const idxWithNpcLink = buildWorld(pack, makeRecords(true));
    const idxNoNpcLink = buildWorld(pack, makeRecords(false));

    const ovWith = buildFactionOverview({ index: idxWithNpcLink, scope: 'story', spoilers: false, player });
    clearFactionOverviewCache();
    const ovWithout = buildFactionOverview({ index: idxNoNpcLink, scope: 'story', spoilers: false, player });

    // 1. Grudge targeting alter-ego mask_hero attaches STRICTLY to (foe_c1, mask_hero) — NEVER onto civilian player!
    const maskGrudge = ovWith.bridges.find(
      (b) =>
        b.source === 'grudge' &&
        ((b.personA === 'foe_c1' && b.personB === 'mask_hero') || (b.personA === 'mask_hero' && b.personB === 'foe_c1')),
    );
    expect(maskGrudge).toBeDefined();
    const leakedToCivilian = ovWith.bridges.find(
      (b) =>
        b.source === 'grudge' &&
        ((b.personA === 'foe_c1' && b.personB === player) || (b.personA === player && b.personB === 'foe_c1')),
    );
    expect(leakedToCivilian).toBeUndefined();

    // 2. NPC secret same_body death side-channel blocked: npc_night's grudge stays active & bit-for-bit identical!
    expect(ovWith).toEqual(ovWithout);
    const nightGrudge = ovWith.bridges.find(
      (b) => b.source === 'grudge' && (b.personA === 'npc_night' || b.personB === 'npc_night'),
    );
    expect(nightGrudge).toBeDefined();

    // 3. Secret grudge record (foe_c2) never leaks in blind mode
    expect(JSON.stringify(ovWith)).not.toContain('绝密追杀令');
  });

  it('Seal #3, #5, #6, #7 & #8: blind story org intersection, anonymous occurrence isolation, Living World anti-leak, mindCluster visibility cap, and leaksSecretIdentity exit guard', () => {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPerson(p, 'f1_a', '顾青');
    addPerson(p, 'f1_b', '沈砚');
    addPerson(p, 'f1_unseen1', '未登场甲');
    addPerson(p, 'f1_unseen2', '未登场乙');
    addPerson(p, 'f2_a', '陆离');
    addPerson(p, 'f2_b', '叶舟');
    addPerson(p, 'peer_mind', '分身意识');
    addPerson(p, 'secret_alt', '暗面幽影');
    addOrg(p, 'org_guild', '长河会', ['f1_a', 'f1_b', 'f1_unseen1', 'f1_unseen2'], 'f1_unseen1');
    addOrg(p, 'org_watch', '巡河司', ['f2_a', 'f2_b'], 'f2_a');
    p.identity_links = [
      { people: ['f1_a', 'secret_alt'], mode: 'same_body', secrecy: 'secret', knower_ids: [], source_refs: [src] },
    ];
    ordinary(p);

    const player = 'rt.player.viewer';
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '观者'),
      // Link player to peer_mind via linked_mind (Seal #7: playerIdSet must NOT expand to peer_mind!)
      {
        recordId: 'rec-link-mind',
        sequence: nextSeq(),
        commitId: 'c-link-mind',
        branchId: 'b1',
        kind: 'identity_link',
        storyTime: { lo: 5, hi: 5, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'mind link',
        evidenceKind: 'direct',
        identityLinks: [{ a: player, b: 'peer_mind', mode: 'linked_mind', secrecy: 'secret', quote: '', source: 'persona' }],
      },
      makeRelRecord('r1', 'f1_a', 'f1_b', '挚友', { tick: 10 }),
      makeRelRecord('r2', 'f2_a', 'f2_b', '战友', { tick: 11 }),
      // Bridge with leaky secret-identity bond text (Seal #8 exit guard must scrub!)
      makeRelRecord('r3', 'f1_a', 'f2_a', '其实顾青的真实身份是暗面幽影', { tick: 12 }),
      // Secret runtime relation (must be filtered in blind mode!)
      makeRelRecord('r-sec', 'f1_b', 'f2_b', '秘密死敌', {
        tick: 13,
        visibility: { mode: 'secret', knower_ids: ['f1_b'] },
      }),
      // Seal #5: Anonymous occurrence by culprit f1_a against victim f2_a
      makeOccRecord('occ-anon', {
        occurrenceId: 'occ-anon',
        title: '匿名恐吓信',
        account: '一封匿名信送到了巡河司陆离手中',
        actors: ['f1_a'],
        affected: ['f2_a'],
        locations: [],
        time: { lo: 20, hi: 20, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
        anonymous: true,
      }),
      // Seal #7: Restricted occurrence known ONLY to peer_mind (NOT primary playerId!)
      makeOccRecord('occ-mind-only', {
        occurrenceId: 'occ-mind-only',
        title: '仅分身知晓的密会',
        account: '陆离与叶舟的私下密约',
        actors: ['f2_a', 'f2_b'],
        affected: [],
        locations: [],
        time: { lo: 25, hi: 25, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'restricted', knower_ids: ['peer_mind'] },
      }),
      makeTimeAdvance('rec-t100', 100),
    ];

    const pack = loadStrict(p);
    const idx = buildWorld(pack, records);

    // Seal #6: Living World pulses
    const secretMastermindPulse: WorldPulse = {
      id: 'pulse-hidden-mastermind',
      stage: 'escalating',
      topicLabel: '码头走私',
      entityIds: ['f1_a'], // raw entityIds points to f1_a — MUST NOT be used for matching!
      placeIds: [],
      orgIds: ['org_guild'], // raw orgIds points to org_guild — MUST NOT be used!
      secretTruth: '长河会顾青正在策划绝密劫船计划',
      circleScoped: null,
      publicOpen: {
        medium: '港报',
        publicBasis: '港务局发布公开封港通告',
        headline: '东码头今夜临时封港检修',
        summary: '港务局发布公开通告称今晚将封闭东码头例行检修。',
        scheduledTick: null,
      },
      createdTick: 50,
      updatedTick: 80,
      expiresTick: null,
    };

    const publicMentionPulse: WorldPulse = {
      id: 'pulse-public-watch',
      stage: 'foreshadowed',
      topicLabel: '巡河司增兵',
      entityIds: [],
      placeIds: [],
      orgIds: [],
      secretTruth: '巡河司内部绝密调动细节',
      circleScoped: null,
      publicOpen: {
        medium: '街坊传闻',
        publicBasis: '码头路人公开目击巡河司布防',
        headline: '巡河司加强夜间河道巡逻',
        summary: '多名商户目击陆离带队在河道沿线增加岗哨。',
        scheduledTick: null,
      },
      createdTick: 55,
      updatedTick: 90,
      expiresTick: null,
    };

    const lwState: LivingWorldState = {
      batches: [
        {
          id: 'b1',
          at: 1,
          kind: 'evolve',
          tick: 90,
          anchor: { messageId: null, variantId: 'v0', contentHash: 'h0' },
          basisStateHash: '',
          ops: [
            { kind: 'upsert_pulse', pulse: secretMastermindPulse },
            { kind: 'upsert_pulse', pulse: publicMentionPulse },
          ],
        },
      ],
      prefs: { followedIds: ['pulse-public-watch'], readIds: [], dismissedIds: [] },
    };

    const ovNoLw = buildFactionOverview({ index: idx, scope: 'story', spoilers: false, player });
    clearFactionOverviewCache();
    const ovWithLw = buildFactionOverview({
      index: idx,
      scope: 'story',
      spoilers: false,
      player,
      livingWorld: lwState,
      livingWorldMode: 'auto',
    });

    // Seal #6a: Clustering (community IDs, members, bridges) 100% unaffected by Living World!
    expect(ovWithLw.communities.map((c) => [c.id, c.memberIds])).toEqual(
      ovNoLw.communities.map((c) => [c.id, c.memberIds]),
    );
    expect(ovWithLw.bridges).toEqual(ovNoLw.bridges);

    // Seal #3: Unappeared pack org members (f1_unseen1, f1_unseen2) NEVER pulled into blind story
    const serialized = JSON.stringify(ovWithLw);
    expect(serialized).not.toContain('f1_unseen1');
    expect(serialized).not.toContain('f1_unseen2');
    expect(serialized).not.toContain('未登场甲');
    expect(serialized).not.toContain('秘密死敌');

    const commF1 = ovWithLw.communities.find((c) => c.memberIds.includes('f1_a'))!;
    const commF2 = ovWithLw.communities.find((c) => c.memberIds.includes('f2_a'))!;
    expect(commF1).toBeDefined();
    expect(commF2).toBeDefined();

    // Seal #5: Anonymous occurrence matches ONLY affected (commF2), NEVER culprit (commF1)!
    expect(commF1.recentAnchors.some((a) => a.id === 'occ-anon')).toBe(false);
    expect(commF2.recentAnchors.some((a) => a.id === 'occ-anon')).toBe(true);

    // Seal #7: Restricted occurrence known only to peer_mind is NOT visible
    expect(commF2.recentAnchors.some((a) => a.id === 'occ-mind-only')).toBe(false);

    // Seal #6b: secretTruth & raw entityIds/orgIds NEVER leak onto commF1; publicMentionPulse matches commF2 via visible text!
    expect(serialized).not.toContain('绝密劫船计划');
    expect(serialized).not.toContain('内部绝密调动细节');
    expect(commF1.recentAnchors.some((a) => a.id === 'pulse-hidden-mastermind')).toBe(false);
    const watchAnchor = commF2.recentAnchors.find((a) => a.id === 'pulse-public-watch');
    expect(watchAnchor).toBeDefined();
    expect(watchAnchor!.followed).toBe(true);

    // Seal #6c: nsfwMode=true or livingWorldMode='off' suppresses all pulse anchors
    clearFactionOverviewCache();
    const ovNsfw = buildFactionOverview({
      index: idx,
      scope: 'story',
      spoilers: false,
      player,
      livingWorld: lwState,
      nsfwMode: true,
    });
    expect(ovNsfw.communities.flatMap((c) => c.recentAnchors).some((a) => a.kind === 'pulse')).toBe(false);

    // Seal #8 (User Refinement #3): leaky secret-identity bridge label scrubbed cleanly!
    expect(serialized).not.toContain('暗面幽影');
    for (const b of ovWithLw.bridges) {
      expect(leaksSecretIdentity(b.label, idx, player)).toBe(false);
    }
  });
});

// =================================================================================================
// 7. Auto-Naming Ladder (org, org_pair, location + mega-place skip, hub, player clean naming, collision)
// =================================================================================================
describe('M21 Auto-Naming Ladder & Collision Disambiguation', () => {
  it('follows org -> org_pair -> location (skipping mega-place) -> non-player hub -> clean player circle -> collision disambiguation', () => {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPlace(p, 'place_city', '中央大城'); // mega-place shared by all communities
    addPlace(p, 'place_dock', '南港码头'); // local shared place

    // C1: single dominant org ('org')
    addPerson(p, 'o1', '甲一');
    addPerson(p, 'o2', '甲二');
    addPerson(p, 'o3', '甲三');
    addOrg(p, 'org_single', '银帆商社', ['o1', 'o2', 'o3'], 'o1');
    addRel(p, 'o1', 'o2', '搭档');
    addRel(p, 'o2', 'o3', '搭档');

    // C2: org_pair (2 orgs both >=40% and within 0.10 coverage)
    addPerson(p, 'p1', '乙一');
    addPerson(p, 'p2', '乙二');
    addPerson(p, 'p3', '乙三');
    addPerson(p, 'p4', '乙四');
    addOrg(p, 'org_pair_a', '星火社', ['p1', 'p2']);
    addOrg(p, 'org_pair_b', '夜铃社', ['p3', 'p4']);
    addRel(p, 'p1', 'p2', '盟友');
    addRel(p, 'p2', 'p3', '盟友');
    addRel(p, 'p3', 'p4', '盟友');
    addRel(p, 'p1', 'p4', '盟友');

    // C3: location fallback ('南港码头圈'), skipping mega-place '中央大城'
    addPerson(p, 'l1', '丙一');
    addPerson(p, 'l2', '丙二');
    addPerson(p, 'l3', '丙三');
    addRel(p, 'l1', 'l2', '挚友');
    addRel(p, 'l2', 'l3', '挚友');
    addRel(p, 'l1', 'l3', '挚友');
    for (const id of ['l1', 'l2', 'l3']) {
      p.initial_state.facts.push({ fact: { entity_id: id, predicate: 'location', value: 'place_dock' }, source_refs: [src], note: '' });
    }
    // Put all 3 other communities in mega-place place_city so place_city covers >= 85% of >= 3 comms if checked!
    for (const id of ['o1', 'o2', 'o3', 'p1', 'p2', 'p3', 'p4']) {
      p.initial_state.facts.push({ fact: { entity_id: id, predicate: 'location', value: 'place_city' }, source_refs: [src], note: '' });
    }

    // C4 & C5: Collision disambiguation — two separate disconnected communities sharing the same org base name
    addPerson(p, 'd1', '丁一');
    addPerson(p, 'd2', '丁二');
    addPerson(p, 'd3', '戊一');
    addPerson(p, 'd4', '戊二');
    addOrg(p, 'org_split', '巡逻队', ['d1', 'd2', 'd3', 'd4']);
    addRel(p, 'd1', 'd2', '生死之交');
    addRel(p, 'd3', 'd4', '生死之交');
    // Hostility splits org_split into two distinct communities both dominated by 巡逻队!
    addRel(p, 'd1', 'd3', '死敌');
    addRel(p, 'd1', 'd4', '死敌');
    addRel(p, 'd2', 'd3', '死敌');
    addRel(p, 'd2', 'd4', '死敌');

    // C6: hub fallback without org/place
    addPerson(p, 'h1', '云舒');
    addPerson(p, 'h2', '小雨');
    addPerson(p, 'h3', '清风');
    addRel(p, 'h1', 'h2', '师徒');
    addRel(p, 'h1', 'h3', '师徒');

    ordinary(p);
    const pack = loadStrict(p);
    const idx = buildWorld(pack);
    const ovZh = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, lang: 'zh' });
    const ovEn = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, lang: 'en' });

    const byMember = (ov: typeof ovZh, id: string) => ov.communities.find((c) => c.memberIds.includes(id))!;

    expect(byMember(ovZh, 'o1').namingBasis).toBe('org');
    expect(byMember(ovZh, 'o1').name).toBe('银帆商社');

    expect(byMember(ovZh, 'p1').namingBasis).toBe('org_pair');
    expect(byMember(ovZh, 'p1').name).toBe('星火社 / 夜铃社');

    expect(byMember(ovZh, 'l1').namingBasis).toBe('location');
    expect(byMember(ovZh, 'l1').name).toBe('南港码头圈');
    expect(byMember(ovEn, 'l1').name).toBe('南港码头 circle');

    expect(byMember(ovZh, 'h1').namingBasis).toBe('hub');
    expect(byMember(ovZh, 'h1').name).toBe('云舒周围');
    expect(byMember(ovEn, 'h1').name).toBe("云舒's circle");

    // Collision disambiguation: both split communities have distinct names containing 巡逻队
    const splitA = byMember(ovZh, 'd1');
    const splitB = byMember(ovZh, 'd3');
    expect(splitA.id).not.toBe(splitB.id);
    expect(splitA.name).not.toBe(splitB.name);
    expect(splitA.name).toContain('巡逻队');
    expect(splitB.name).toContain('巡逻队');
    expect(splitA.namingSource.disambiguator).toBeTruthy();
    expect(splitB.namingSource.disambiguator).toBeTruthy();
  });

  it('User Refinement #3: avoids awkward player-name fallback — prefers visible non-player hub or localized "你所在圈子" / "Your circle"', () => {
    const p = makeBasePack();
    addPerson(p, 'leaf1', '甲客');
    addPerson(p, 'leaf2', '乙客');
    addPerson(p, 'leaf3', '丙客');
    addPerson(p, 'hub_alice', '爱丽丝');
    addPerson(p, 'al_1', '伙伴一');
    addPerson(p, 'al_2', '伙伴二');
    ordinary(p);
    const pack = loadStrict(p);
    const player = 'rt.player.sole';

    // Case A: Player is the SOLE hub (star: player connects to 3 disconnected leaves) -> "你所在圈子" / "Your circle"
    const recsSole: LedgerRecord[] = [
      seedPlayerRecord(player, '旅行者X'),
      makeRelRecord('rs1', player, 'leaf1', '朋友'),
      makeRelRecord('rs2', player, 'leaf2', '朋友'),
      makeRelRecord('rs3', player, 'leaf3', '朋友'),
    ];
    const idxSole = buildWorld(pack, recsSole);
    const ovSoleZh = buildFactionOverview({ index: idxSole, scope: 'story', spoilers: false, player, lang: 'zh' });
    const ovSoleEn = buildFactionOverview({ index: idxSole, scope: 'story', spoilers: false, player, lang: 'en' });
    expect(ovSoleZh.communities[0].name).toBe('你所在圈子');
    expect(ovSoleEn.communities[0].name).toBe('Your circle');
    expect(ovSoleZh.communities[0].name).not.toContain('旅行者X');

    // Case B: Player is inside a circle with a visible non-player hub (爱丽丝 has degree 3) -> prefers "爱丽丝周围" / "爱丽丝's circle"
    const recsNonPlayer: LedgerRecord[] = [
      seedPlayerRecord(player, '旅行者X'),
      makeRelRecord('rn1', player, 'hub_alice', '挚友'),
      makeRelRecord('rn2', 'hub_alice', 'al_1', '挚友'),
      makeRelRecord('rn3', 'hub_alice', 'al_2', '挚友'),
    ];
    const idxNonPlayer = buildWorld(pack, recsNonPlayer);
    const ovNpZh = buildFactionOverview({ index: idxNonPlayer, scope: 'story', spoilers: false, player, lang: 'zh' });
    const ovNpEn = buildFactionOverview({ index: idxNonPlayer, scope: 'story', spoilers: false, player, lang: 'en' });
    expect(ovNpZh.communities[0].name).toBe('爱丽丝周围');
    expect(ovNpEn.communities[0].name).toBe("爱丽丝's circle");
  });

  it('skips global mega-places covering >= 85% of >= 3 communities, falling back to hub naming', () => {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPlace(p, 'mega_capital', '帝国王都');
    // 4 disconnected communities with NO orgs, ALL located in mega_capital (100% >= 85% across 4 >= 3 communities)
    for (let g = 0; g < 4; g++) {
      const a = `g${g}_a`, b = `g${g}_b`, c = `g${g}_c`;
      addPerson(p, a, `领队${g}`);
      addPerson(p, b, `随从${g}甲`);
      addPerson(p, c, `随从${g}乙`);
      addRel(p, a, b, '搭档');
      addRel(p, a, c, '搭档');
      for (const id of [a, b, c]) {
        p.initial_state.facts.push({
          fact: { entity_id: id, predicate: 'location', value: 'mega_capital' },
          source_refs: [src],
          note: '',
        });
      }
    }
    ordinary(p);
    const pack = loadStrict(p);
    const idx = buildWorld(pack);
    const ov = buildFactionOverview({ index: idx, scope: 'canon', spoilers: false, lang: 'zh' });
    expect(ov.communities.length).toBe(4);
    for (const comm of ov.communities) {
      expect(comm.namingBasis).toBe('hub');
      expect(comm.name).not.toContain('帝国王都');
    }
  });
});

describe('M21 Scope Semantics (shared & story + includeCanonBase) & CircleScoped Pulses', () => {
  it('supports shared co-occurrence scope, story includeCanonBase overlay strictly on appeared cast, and non-covert vs covert circleScoped pulses', () => {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPerson(p, 'c1', '林岚');
    addPerson(p, 'c2', '顾城');
    addPerson(p, 'c3', '未出场人物');
    addPerson(p, 'covert_guise', '暗夜化身');
    addOrg(p, 'org_public_club', '星海社', ['c1', 'c2'], 'c1');
    addOrg(p, 'org_covert_guild', '秘影盟', ['covert_guise', 'c2'], 'covert_guise');
    // Pack relation between c1 and c2 (not yet written to story relations), plus pack relation to unseen c3
    addRel(p, 'c1', 'c2', '生死之交');
    addRel(p, 'c1', 'c3', '挚友');
    ordinary(p);

    const pack = loadStrict(p);
    const player = 'rt.player.scope';
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '行者'),
      {
        recordId: 'rec-scope-join',
        sequence: nextSeq(),
        commitId: 'c-scope-join',
        branchId: 'b1',
        kind: 'world_event',
        storyTime: { lo: 5, hi: 5, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'add', entity_id: 'org_public_club', predicate: 'members', value: [player] }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Player joined public club',
        evidenceKind: 'direct',
      },
      // Player's secret alter-ego covert_guise is in org_covert_guild
      {
        recordId: 'rec-scope-idlink',
        sequence: nextSeq(),
        commitId: 'c-scope-idlink',
        branchId: 'b1',
        kind: 'identity_link',
        storyTime: { lo: 6, hi: 6, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Secret guise',
        evidenceKind: 'direct',
        identityLinks: [{ a: player, b: 'covert_guise', mode: 'same_body', secrecy: 'secret', quote: '', source: 'persona' }],
      },
      // Player met c1 and c2 in separate scenes (no direct c1-c2 story relation yet)
      makeRelRecord('rs-p-c1', player, 'c1', '朋友', { tick: 10 }),
      makeOccRecord('occ-shared-1', {
        occurrenceId: 'occ-shared-1',
        title: '港口茶会',
        account: '行者与林岚、顾城同桌叙旧',
        actors: [player, 'c1', 'c2'],
        affected: [],
        locations: [],
        time: { lo: 20, hi: 20, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      }),
      makeTimeAdvance('rec-scope-adv', 50),
    ];

    const idx = buildWorld(pack, records);

    // 1. scope='shared' forms community from visible co-occurrences
    const ovShared = buildFactionOverview({ index: idx, scope: 'shared', spoilers: false, player });
    expect(ovShared.communities.length).toBe(1);
    expect(ovShared.communities[0].memberIds).toEqual(['c1', 'c2', player].sort());

    // 2. scope='story', includeCanonBase=true overlays pack c1-c2 without pulling unseen c3!
    const ovOverlay = buildFactionOverview({
      index: idx,
      scope: 'story',
      spoilers: false,
      includeCanonBase: true,
      player,
    });
    expect(ovOverlay.communities.length).toBe(1);
    expect(ovOverlay.communities[0].memberIds).toEqual(['c1', 'c2', player].sort());
    expect(JSON.stringify(ovOverlay)).not.toContain('未出场人物');

    // 3. circleScoped pulse: non-covert (via org_public_club) ADMITTED; covert (via covert_guise -> org_covert_guild) REJECTED!
    const allowedCirclePulse: WorldPulse = {
      id: 'pulse-circle-ok',
      stage: 'brewing',
      topicLabel: '社团内部集会',
      entityIds: [],
      placeIds: [],
      orgIds: [],
      secretTruth: '绝密不外传',
      publicOpen: null,
      circleScoped: {
        medium: '社内简报',
        headline: '星海社下周举办物资盘点',
        summary: '通知所有社员整理仓库清单。',
        access: { orgIds: ['org_public_club'] },
      },
      createdTick: 30,
      updatedTick: 40,
      expiresTick: null,
    };
    const covertCirclePulse: WorldPulse = {
      id: 'pulse-circle-covert',
      stage: 'brewing',
      topicLabel: '秘影暗令',
      entityIds: [],
      placeIds: [],
      orgIds: [],
      secretTruth: '秘影绝密',
      publicOpen: null,
      circleScoped: {
        medium: '秘影密函',
        headline: '秘影盟紧急撤离指令',
        summary: '通知秘影盟核心成员连夜转移。',
        access: { orgIds: ['org_covert_guild'] },
      },
      createdTick: 35,
      updatedTick: 45,
      expiresTick: null,
    };

    const ovCircle = buildFactionOverview({
      index: idx,
      scope: 'story',
      spoilers: false,
      player,
      livingWorld: { pulses: [allowedCirclePulse, covertCirclePulse], archivedPulses: [], revision: 'r1' },
      livingWorldMode: 'auto',
    });
    const anchors = ovCircle.communities[0].recentAnchors;
    expect(anchors.some((a) => a.id === 'pulse-circle-ok')).toBe(true);
    expect(anchors.some((a) => a.id === 'pulse-circle-covert')).toBe(false);

    // Dismissing pulse-circle-ok removes it and invalidates cache
    const ovDismissed = buildFactionOverview({
      index: idx,
      scope: 'story',
      spoilers: false,
      player,
      livingWorld: { pulses: [allowedCirclePulse, covertCirclePulse], archivedPulses: [], revision: 'r1' },
      livingWorldMode: 'auto',
      dismissedPulseIds: new Set(['pulse-circle-ok']),
    });
    expect(ovDismissed.communities[0].recentAnchors.some((a) => a.id === 'pulse-circle-ok')).toBe(false);
  });
});

// =================================================================================================
// 8. buildMacroFactionBrief Gates, Deduplication, leaksSecretIdentity, and Hard <= 320-Char Cap
// =================================================================================================
describe('M21 buildMacroFactionBrief', () => {
  function makeBriefWorld() {
    const p = makeBasePack();
    const src = p.sources[0].id;
    addPerson(p, 'fa1', '沈苍');
    addPerson(p, 'fa2', '白芷');
    addPerson(p, 'fa3', '陆明');
    addPerson(p, 'fb1', '韩烈');
    addPerson(p, 'fb2', '秦霜');
    addPerson(p, 'fb3', '周毅');
    addPerson(p, 'fc1', '孤城');
    addPerson(p, 'fc2', '墨尘');
    addOrg(p, 'org_alpha', '青岚商盟与远洋航运联合总会超长名称用于测试截断上限保障', ['fa1', 'fa2', 'fa3'], 'fa1');
    addOrg(p, 'org_beta', '赤霄巡检署与港务防卫联合司令部超长名称用于测试截断上限', ['fb1', 'fb2', 'fb3'], 'fb1');
    addOrg(p, 'org_gamma', '观星议事庭', ['fc1', 'fc2'], 'fc1');
    // Secret identity link between fa1 and fc1 for final leaksSecretIdentity double-guard test
    p.identity_links = [
      { people: ['fa1', 'fc1'], mode: 'same_body', secrecy: 'secret', knower_ids: [], source_refs: [src] },
    ];
    ordinary(p);
    const pack = loadStrict(p);
    const player = 'rt.player.brief';
    const records: LedgerRecord[] = [
      seedPlayerRecord(player, '观察者'),
      makeRelRecord('b-r1', 'fa1', 'fa2', '挚友', { tick: 10 }),
      makeRelRecord('b-r2', 'fa2', 'fa3', '搭档', { tick: 11 }),
      makeRelRecord('b-r3', 'fb1', 'fb2', '战友', { tick: 12 }),
      makeRelRecord('b-r4', 'fb2', 'fb3', '搭档', { tick: 13 }),
      makeRelRecord('b-r5', 'fc1', 'fc2', '同门', { tick: 14 }),
      // Conflict bridge between org_alpha (fa1) and org_beta (fb1)
      makeRelRecord('b-r6', 'fa1', 'fb1', '争夺航道控制权结下的深重宿敌死仇与多年积怨难以调和', { tick: 15 }),
      // Ally bridge between org_alpha (fa2) and org_gamma (fc2)
      makeRelRecord('b-r7', 'fa2', 'fc2', '合作联络人', { tick: 16 }),
      makeOccRecord('occ-port-lock', {
        occurrenceId: 'occ-port-lock',
        title: '港口全面封锁检查行动引起商盟与巡检署激烈对峙',
        account: '商盟货船在港口被巡检署扣留，双方代表在码头当场爆发激烈争执与封锁对峙，事态仍在持续发酵。',
        actors: ['fa1', 'fb1'],
        affected: ['fa2', 'fb2'],
        locations: [],
        time: { lo: 30, hi: 30, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      }),
      makeTimeAdvance('b-adv', 50),
    ];
    const idx = buildWorld(pack, records);
    const overview = buildFactionOverview({ index: idx, scope: 'story', spoilers: false, player });
    return { idx, player, overview };
  }

  it('gates off cleanly on spoiler overview, <2 communities, or single community with no non-duplicate conflict', () => {
    const { idx, player, overview } = makeBriefWorld();
    const spoilOv = buildFactionOverview({ index: idx, scope: 'story', spoilers: true, player });

    // Spoiler overview rejected
    expect(buildMacroFactionBrief({ overview: spoilOv, sceneEntityIds: ['fa1', 'fb1'] }).text).toBe('');
    // Empty scene rejected
    expect(buildMacroFactionBrief({ overview, sceneEntityIds: [] }).text).toBe('');
    // Single community (org_gamma) with only an ally bridge (no conflict bridge) -> gated off!
    expect(buildMacroFactionBrief({ overview, sceneEntityIds: ['fc1'] }).text).toBe('');
    // Single community (org_alpha) whose ONLY conflict bridge (fa1|fb1) is already in existingRelationPairs -> gated off!
    expect(
      buildMacroFactionBrief({
        overview,
        sceneEntityIds: ['fa2'],
        existingRelationPairs: new Set(['fb1|fa1']), // reversed order still deduplicated!
      }).text,
    ).toBe('');
  });

  it('triggers on cross-faction scene or active non-duplicate conflict bridge, deduplicates pairs/pulses, enforces <= 320-char cap, and runs leaksSecretIdentity guard', () => {
    const { idx, player, overview } = makeBriefWorld();

    // Trigger B: single scene member fa2 (org_alpha) triggers because org_alpha has active conflict bridge (fa1-fb1) not in existingRelationPairs
    const resB = buildMacroFactionBrief({
      overview,
      sceneEntityIds: ['fa2'],
      existingRelationPairs: new Set(),
      lang: 'zh',
      index: idx,
      playerId: player,
    });
    expect(resB.text.length).toBeGreaterThan(0);
    expect(resB.text.length).toBeLessThanOrEqual(320);
    expect(resB.communityIds.length).toBe(2);
    expect(resB.bridgeIds.length).toBeGreaterThanOrEqual(1);
    expect(resB.text).toContain('[冲突]');
    expect(leaksSecretIdentity(resB.text, idx, player)).toBe(false);

    // EN variant also strictly <= 320 chars
    const resEn = buildMacroFactionBrief({
      overview,
      sceneEntityIds: ['fa2', 'fb2'],
      existingRelationPairs: new Set(),
      lang: 'en',
      index: idx,
      playerId: player,
    });
    expect(resEn.text.length).toBeGreaterThan(0);
    expect(resEn.text.length).toBeLessThanOrEqual(320);
    expect(resEn.text).toContain('[conflict]');

    // Trigger A with secret-identity co-mention (fa1 "沈苍" and fc1 "孤城" are secret same_body!)
    // buildMacroFactionBrief MUST pass leaksSecretIdentity exit double-guard!
    const resSecretPair = buildMacroFactionBrief({
      overview,
      sceneEntityIds: ['fa2', 'fc2'],
      existingRelationPairs: new Set(['fa1|fb1']), // exclude conflict so org_alpha + org_gamma are picked
      lang: 'zh',
      index: idx,
      playerId: player,
    });
    expect(resSecretPair.text.length).toBeLessThanOrEqual(320);
    expect(leaksSecretIdentity(resSecretPair.text, idx, player)).toBe(false);
    // Because fa1 ("沈苍") & fc1 ("孤城") would trigger leaksSecretIdentity if both hubs were printed,
    // the redaction fallback strips person hub names so BOTH cannot co-occur in the emitted text!
    expect(resSecretPair.text.includes('沈苍') && resSecretPair.text.includes('孤城')).toBe(false);
  });
});
