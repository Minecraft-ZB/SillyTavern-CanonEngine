import { describe, expect, it } from 'vitest';
import * as V from '../../src/core/generated/validators.js';
import { validatePack, type LoadedPack } from '../../src/core/domain/pack';
import { applyRecord, emptyState } from '../../src/core/domain/reducer';
import { DAY } from '../../src/core/domain/time';
import type { CanonPack, LedgerRecord, PackEntity, PackIdentityLink } from '../../src/core/domain/types';
import { WorldIndex } from '../../src/core/domain/world-query';
import { engagementRecord } from '../../src/core/runtime/integration';
import { MIN_DOCK_GAP_MIN, suggestNextDock } from '../../src/core/runtime/leap';
import {
  AGENDA_ACTIVE_MAX,
  DEFAULT_LIVING_WORLD_MODE,
  DORMANT_ABSENCE_MIN,
  DORMANT_CATCHUP_MAX,
  LIVING_WORLD_AUTO_DELTA_MIN,
  ORG_INTERNAL_DOC_RE,
  PULSE_ACTIVE_MAX,
  basisHashForAnchor,
  computePlayerAccess,
  dormantCatchupCacheKey,
  emptyLivingWorldState,
  evaluateCircleAccess,
  filterLivingWorldOutput,
  isValidPublicOpen,
  leaksSecretIdentity,
  mindClusterKey,
  normalizeLivingWorldMode,
  projectLivingWorldView,
  pruneLivingWorldForBranch,
  reduceLivingWorld,
  selectActiveAcquaintances,
  selectDormantCatchupTargets,
  selectLivingWorldDockBeats,
  selectSceneAgendasForContext,
  selectVisibleRumorsForContext,
  shouldTriggerLivingWorldTick,
  staggeredPulseTick,
  type LivingWorldBatch,
  type LivingWorldState,
  type ManifestEntry,
  type PersonalAgenda,
  type RawLivingWorldOutput,
  type WorldPulse,
} from '../../src/core/runtime/living-world';
import { baseKey, replay, stateHash } from '../../src/core/runtime/replay';
import type { Interpretation, PlayerProfile, SourceEntry } from '../../src/core/runtime/types';
import { demoRaw, ordinary, T } from './helpers';

// -------------------------------------------------------------------------------------------------
// Fixtures & Helpers

function buildM18Pack(opts: {
  extraEntities?: PackEntity[];
  links?: PackIdentityLink[];
  extraPredicates?: CanonPack['predicates'];
} = {}): LoadedPack {
  const raw = demoRaw() as CanonPack;
  raw.predicates.push(
    { id: 'members', description: 'Organization members.', value_type: 'entity_set' },
    { id: 'leader', description: 'Organization leader.', value_type: 'entity_ref' },
    { id: 'location', description: 'Current location.', value_type: 'entity_ref' },
    { id: 'located_in', description: 'Containment parent place.', value_type: 'entity_ref' },
    { id: 'status', description: 'Health or availability status.', value_type: 'string' },
    { id: 'occupation', description: 'Character occupation/role.', value_type: 'string' },
    ...(opts.extraPredicates || []),
  );
  for (const e of opts.extraEntities || []) {
    if (!raw.entities.some((x) => x.id === e.id)) raw.entities.push(e);
  }
  ordinary(raw);
  if (opts.links?.length) raw.identity_links = opts.links;
  const r = validatePack(raw);
  if (!r.ok || !r.loaded) throw new Error('invalid test pack: ' + JSON.stringify(r.errors));
  return r.loaded;
}

let seqCounter = 1;
function makeRec(patch: Partial<LedgerRecord> & Pick<LedgerRecord, 'kind'>): LedgerRecord {
  const seq = patch.sequence ?? seqCounter++;
  return {
    recordId: patch.recordId || `rec_${seq}`,
    sequence: seq,
    branchId: 'main',
    commitId: patch.commitId || `cmt_${seq}`,
    storyTime: patch.storyTime || { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
    sourceRefs: patch.sourceRefs || [],
    factsSetOrUnset: patch.factsSetOrUnset || [],
    eventOccurrenceIds: patch.eventOccurrenceIds || [],
    visibility: patch.visibility || { mode: 'public', knower_ids: [] },
    summary: patch.summary || patch.kind,
    evidenceKind: patch.evidenceKind || 'direct',
    ...patch,
  };
}

function makeWorld(pack: LoadedPack, records: LedgerRecord[] = []) {
  const state = emptyState(pack);
  for (const r of records) applyRecord(state, r);
  return { pack, state, index: new WorldIndex(pack, state) };
}

function makePulse(overrides: Partial<WorldPulse> & Pick<WorldPulse, 'id'>): WorldPulse {
  return {
    stage: 'brewing',
    topicLabel: '港口税率波动',
    entityIds: ['mira'],
    placeIds: ['harbor'],
    orgIds: [],
    secretTruth: '隐秘真相：议会私下扣押了一批船运物资。',
    circleScoped: null,
    publicOpen: null,
    createdTick: T(1, 8, 0),
    updatedTick: T(1, 10, 0),
    expiresTick: null,
    ...overrides,
  };
}

function makeAgenda(overrides: Partial<PersonalAgenda> & Pick<PersonalAgenda, 'clusterKey' | 'entityId'>): PersonalAgenda {
  return {
    goal: '补齐医馆药材',
    progress: '已经向港口商行询价',
    nextMove: '明早去码头验货',
    expectedBeat: '可能会在港口药铺偶遇',
    publicSummary: '听说最近常去港口药行采买草药。',
    privatePlan: '暗中将一半绷带留给地下伤员。',
    locationId: 'harbor',
    lastTick: T(1, 10, 0),
    active: true,
    source: 'evolve',
    ...overrides,
  };
}

function makeProfile(overrides: Partial<PlayerProfile> = {}): PlayerProfile {
  return {
    personaName: '林白',
    personaText: '港城茶馆老板',
    personaHash: 'p_hash',
    source: 'standard_persona',
    playerId: 'rt.player.lin',
    summary: '港城茶馆老板',
    publicIdentity: '港城古董茶馆老板 / 自由撰稿人',
    affiliations: [],
    places: [],
    resources: ['情报小报订阅'],
    goals: [],
    relationships: [],
    knowers: [],
    uncertain: [],
    notes: [],
    ...overrides,
  };
}

// -------------------------------------------------------------------------------------------------
// 1. JSON Schema Validator (`V.living_world`)

describe('M18 Schema Validator (V.living_world)', () => {
  it('accepts valid full living_world output including nullable public_open / circle_scoped / public_summary / location_id', () => {
    const valid: RawLivingWorldOutput = {
      pulses: [
        {
          op: 'spawn',
          id: 'pulse_dock_tax',
          stage: 'foreshadowed',
          topic_label: '码头夜祭筹备',
          entity_ids: ['mira'],
          place_ids: ['harbor'],
          org_ids: ['council'],
          secret_truth: '议会打算借夜祭转移一批旧档案。',
          circle_scoped: {
            medium: '议会内部通函',
            headline: '夜祭安保人手抽调',
            summary: '议会通知内线于当晚加派港口仓库守卫。',
            access: { org_ids: ['council'], role_keywords: ['议会文书'] },
            unverified: false,
          },
          public_open: {
            medium: '港城晚报',
            public_basis: '市政公告栏与晚报头版已刊登夜祭通知',
            headline: '港口夜祭明日开市',
            summary: '市政署张贴公告，宣布明晚在港区码头举办灯火夜祭并临时封路。',
            scheduled_time: { day: 2, minute: 1140 },
          },
          expires_time: { day: 4, minute: 1200 },
        },
        {
          op: 'advance',
          id: 'pulse_covert',
          stage: 'brewing',
          topic_label: '旧仓库暗流',
          entity_ids: [],
          place_ids: ['harbor'],
          secret_truth: '走私商在无声转移货物。',
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
      ],
      agendas: [
        {
          entity_id: 'mira',
          goal: '追查失踪药品',
          progress: '核对了三家药铺账单',
          next_move: '拜访港务局仓库管事',
          expected_beat: '在港务局外与玩家碰面',
          public_summary: null,
          private_plan: '准备深夜潜入核对批次号',
          location_id: null,
        },
        {
          entity_id: 'mira',
          goal: '准备义诊',
          progress: '已借到广场棚架',
          next_move: '张贴义诊告示',
          expected_beat: '广场义诊开场',
          public_summary: '',
          private_plan: '借机打听港口伤员去向',
          location_id: 'harbor',
        },
      ],
    };
    expect(V.living_world(valid)).toBe(true);
  });

  it('rejects public_open missing public_basis, empty public_basis, extra props, or out-of-range times', () => {
    const missingBasis = {
      pulses: [{
        op: 'spawn',
        id: 'p1',
        stage: 'brewing',
        topic_label: '测试',
        entity_ids: [],
        place_ids: [],
        secret_truth: '真相',
        circle_scoped: null,
        public_open: {
          medium: '街头小报',
          headline: '标题',
          summary: '摘要',
          scheduled_time: null,
        },
        expires_time: null,
      }],
      agendas: [],
    };
    expect(V.living_world(missingBasis)).toBe(false);

    const emptyBasis = {
      ...missingBasis,
      pulses: [{
        ...missingBasis.pulses[0],
        public_open: { ...missingBasis.pulses[0].public_open, public_basis: '' },
      }],
    };
    expect(V.living_world(emptyBasis)).toBe(false);

    const badTime = {
      ...missingBasis,
      pulses: [{
        ...missingBasis.pulses[0],
        public_open: {
          ...missingBasis.pulses[0].public_open,
          public_basis: '公告栏张贴',
          scheduled_time: { day: 0, minute: 1440 },
        },
      }],
    };
    expect(V.living_world(badTime)).toBe(false);

    const extraProp = { pulses: [], agendas: [], rogue: true };
    expect(V.living_world(extraProp)).toBe(false);
  });
});

// -------------------------------------------------------------------------------------------------
// 2. Reversible Journal, `basisHashForAnchor`, Reload / Swipe / Edit / Delete / Branch

describe('M18 Reversible Journal & basisHashForAnchor exact parity', () => {
  function makeInterp(entry: SourceEntry, basisHash: string, records: Interpretation['records'] = []): Interpretation {
    return {
      key: baseKey(entry),
      messageId: entry.messageId,
      variantId: entry.variantId,
      contentHash: entry.contentHash,
      role: entry.role === 'user' ? 'user' : 'gm',
      basisStateHash: basisHash,
      dependsOn: [],
      intents: [],
      stateClaims: [],
      playerActions: [],
      records,
      offscreenBasis: [],
      sceneEnd: null,
      flashback: false,
      sceneEntities: [],
      warnings: [],
      commitId: `cmt_${entry.messageId}_${entry.variantId}`,
      createdAt: 1,
      origin: 'engine_commit',
    };
  }

  function runTranscript(entries: SourceEntry[], pack: LoadedPack, extraRecordsByKey: Record<string, Interpretation['records']> = {}) {
    const store: Record<string, Interpretation[]> = {};
    // Build valid interpretations sequentially so replay() succeeds cleanly
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.role === 'system') continue;
      const partial = replay({ pack, branchId: 'main', bootstrap: [], entries: entries.slice(0, i), store });
      const sh = stateHash(partial.state);
      const k = baseKey(e);
      store[k] = [makeInterp(e, sh, extraRecordsByKey[k] || [])];
    }
    const r = replay({ pack, branchId: 'main', bootstrap: [], entries, store });
    expect(r.issue).toBeNull();
    const manifest: ManifestEntry[] = entries.map((e) => ({
      messageId: e.messageId,
      variantId: e.variantId,
      contentHash: e.contentHash,
      role: e.role,
    }));
    return { replay: r, manifest, store };
  }

  it('maintains exact basisHashForAnchor parity across system messages, reload, swipe, edit, delete, and branch', () => {
    const pack = buildM18Pack();
    const sys0: SourceEntry = { index: 0, messageId: 'sys0', variantId: 'v0', contentHash: 'hs0', role: 'system', name: 'sys', text: 'system prompt' };
    const u1: SourceEntry = { index: 1, messageId: 'u1', variantId: 'v0', contentHash: 'hu1', role: 'user', name: 'P', text: 'hello' };
    const g2: SourceEntry = { index: 2, messageId: 'g2', variantId: 'v0', contentHash: 'hg2', role: 'gm', name: 'GM', text: 'reply 1' };
    const u3: SourceEntry = { index: 3, messageId: 'u3', variantId: 'v0', contentHash: 'hu3', role: 'user', name: 'P', text: 'next day' };
    const g4: SourceEntry = { index: 4, messageId: 'g4', variantId: 'v0', contentHash: 'hg4', role: 'gm', name: 'GM', text: 'reply 2' };

    const entries = [sys0, u1, g2, u3, g4];
    const { replay: r1, manifest: m1 } = runTranscript(entries, pack);

    // Filtered manifest without system message MUST yield identical basisHashForAnchor!
    const mNoSys = m1.filter((x) => x.role !== 'system');
    expect(basisHashForAnchor(m1, r1, null)).toBe(r1.stateHashes[0]);
    expect(basisHashForAnchor(m1, r1, 'g2')).toBe(r1.stateHashes[2]);
    expect(basisHashForAnchor(mNoSys, r1, 'g2')).toBe(r1.stateHashes[2]);
    expect(basisHashForAnchor(m1, r1, 'g4')).toBe(r1.stateHashes[4]);
    expect(basisHashForAnchor(mNoSys, r1, 'g4')).toBe(r1.stateHashes[4]);

    const bRoot: LivingWorldBatch = {
      id: 'b_root',
      at: 1,
      kind: 'evolve',
      tick: T(1, 8, 0),
      anchor: { messageId: null, variantId: '', contentHash: '' },
      basisStateHash: basisHashForAnchor(m1, r1, null),
      ops: [{ kind: 'upsert_pulse', pulse: makePulse({ id: 'p_root', updatedTick: T(1, 8, 0) }) }],
    };
    const b2: LivingWorldBatch = {
      id: 'b_g2',
      at: 2,
      kind: 'evolve',
      tick: T(1, 20, 0),
      anchor: { messageId: 'g2', variantId: 'v0', contentHash: 'hg2' },
      basisStateHash: basisHashForAnchor(m1, r1, 'g2'),
      ops: [{ kind: 'upsert_pulse', pulse: makePulse({ id: 'p_g2', updatedTick: T(1, 20, 0) }) }],
    };
    const b4: LivingWorldBatch = {
      id: 'b_g4',
      at: 3,
      kind: 'evolve',
      tick: T(2, 9, 0),
      anchor: { messageId: 'g4', variantId: 'v0', contentHash: 'hg4' },
      basisStateHash: basisHashForAnchor(m1, r1, 'g4'),
      ops: [
        { kind: 'upsert_pulse', pulse: makePulse({ id: 'p_g4', updatedTick: T(2, 9, 0) }) },
        { kind: 'archive_pulse', pulseId: 'p_root' },
      ],
    };
    const lw: LivingWorldState = { batches: [bRoot, b2, b4], prefs: { followedIds: [], readIds: [], dismissedIds: [] } };

    // 1) Reload parity (exact same state & revision)
    const red1 = reduceLivingWorld(lw, m1, r1, T(2, 9, 0));
    const redReload = reduceLivingWorld(lw, m1, r1, T(2, 9, 0));
    expect(red1.revision).toBe(redReload.revision);
    expect([...red1.activeBatchIds]).toEqual(['b_root', 'b_g2', 'b_g4']);
    expect(red1.pulses.map((p) => p.id).sort()).toEqual(['p_g2', 'p_g4']);
    expect(red1.archivedPulses.map((p) => p.id)).toEqual(['p_root']);
    expect(red1.lastTick).toBe(T(2, 9, 0));

    // 2) Swipe on g4 -> b_g4 rolls back AND p_root is restored to active!
    const g4Swipe: SourceEntry = { ...g4, variantId: 'v1', contentHash: 'hg4_v1', text: 'alt reply 2' };
    const { replay: rSwipe, manifest: mSwipe } = runTranscript([sys0, u1, g2, u3, g4Swipe], pack);
    const redSwipe = reduceLivingWorld(lw, mSwipe, rSwipe, T(2, 9, 0));
    expect([...redSwipe.activeBatchIds]).toEqual(['b_root', 'b_g2']);
    expect(redSwipe.pulses.map((p) => p.id).sort()).toEqual(['p_g2', 'p_root']);
    expect(redSwipe.lastTick).toBe(T(1, 20, 0));

    // Swipe back to v0 -> b_g4 reactivates with 0 LLM calls!
    const redBack = reduceLivingWorld(lw, m1, r1, T(2, 9, 0));
    expect(redBack.revision).toBe(red1.revision);

    // 3) Edit directly on g2 -> contentHash changes -> b_g2 rolls back immediately
    const g2Edit: SourceEntry = { ...g2, contentHash: 'hg2_edited', text: 'edited reply 1' };
    const { replay: rEditDirect, manifest: mEditDirect } = runTranscript([sys0, u1, g2Edit, u3, g4], pack);
    const redEditDirect = reduceLivingWorld(lw, mEditDirect, rEditDirect, T(2, 9, 0));
    expect(redEditDirect.activeBatchIds.has('b_g2')).toBe(false);

    // 4) Edit upstream u1 changing world state -> basisStateHash at g2 & g4 shifts -> BOTH b_g2 and b_g4 roll back!
    const u1Edit: SourceEntry = { ...u1, contentHash: 'hu1_edited', text: 'mira changed fact' };
    const { replay: rUpstream, manifest: mUpstream } = runTranscript([sys0, u1Edit, g2, u3, g4], pack, {
      [baseKey(u1Edit)]: [{
        recordId: 'r_up',
        kind: 'world_event',
        storyTime: { lo: T(1, 8, 30), hi: T(1, 8, 30), precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'harbor', predicate: 'festival_held', value: true }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'upstream shift',
        evidenceKind: 'direct',
      }],
    });
    expect(basisHashForAnchor(mUpstream, rUpstream, 'g2')).not.toBe(b2.basisStateHash);
    const redUpstream = reduceLivingWorld(lw, mUpstream, rUpstream, T(2, 9, 0));
    expect([...redUpstream.activeBatchIds]).toEqual(['b_root']);

    // 5) Delete g4 -> b_g4 disappears immediately (no fall-through!)
    const { replay: rDel, manifest: mDel } = runTranscript([sys0, u1, g2, u3], pack);
    const redDel = reduceLivingWorld(lw, mDel, rDel, T(2, 9, 0));
    expect([...redDel.activeBatchIds]).toEqual(['b_root', 'b_g2']);

    // 6) Branch pruning -> keeps null + shared prefix, prunes forked tail
    const pruned = pruneLivingWorldForBranch(lw, new Set(['sys0', 'u1', 'g2']))!;
    expect(pruned.batches.map((b) => b.id)).toEqual(['b_root', 'b_g2']);
  });

  it('auto-archives expired pulses, caps active pulses at 5 (protecting followed), caps agendas at 5, and ignores catchup for lastTick', () => {
    const manifest: ManifestEntry[] = [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', role: 'gm' }];
    const fakeReplay = { stateHashes: ['sh0'], applied: [] };
    const pulses: WorldPulse[] = [
      makePulse({ id: 'p1', updatedTick: T(1, 8, 0) }), // oldest, followed -> MUST survive!
      makePulse({ id: 'p2', updatedTick: T(1, 9, 0) }), // oldest unfollowed -> evicted!
      makePulse({ id: 'p3', updatedTick: T(1, 10, 0) }),
      makePulse({ id: 'p4', updatedTick: T(1, 11, 0) }),
      makePulse({ id: 'p5', updatedTick: T(1, 12, 0) }),
      makePulse({ id: 'p6', updatedTick: T(1, 13, 0) }),
      makePulse({ id: 'p_exp', updatedTick: T(1, 14, 0), expiresTick: T(1, 15, 0) }), // expired at nowTick=16:00
    ];
    const agendas: PersonalAgenda[] = Array.from({ length: 6 }, (_, i) =>
      makeAgenda({ clusterKey: `npc_${i}`, entityId: `npc_${i}`, lastTick: T(1, 8 + i, 0) }),
    );
    const lw: LivingWorldState = {
      batches: [
        {
          id: 'b1',
          at: 1,
          kind: 'evolve',
          tick: T(1, 14, 0),
          anchor: { messageId: 'm1', variantId: 'v0', contentHash: 'h1' },
          basisStateHash: 'sh0',
          ops: [
            ...pulses.map((pulse) => ({ kind: 'upsert_pulse' as const, pulse })),
            ...agendas.map((agenda) => ({ kind: 'upsert_agenda' as const, agenda })),
          ],
        },
        {
          id: 'b_catchup',
          at: 2,
          kind: 'catchup',
          tick: T(3, 10, 0),
          anchor: { messageId: 'm1', variantId: 'v0', contentHash: 'h1' },
          basisStateHash: 'sh0',
          ops: [],
        },
      ],
      prefs: { followedIds: ['p1'], readIds: [], dismissedIds: [] },
    };

    const red = reduceLivingWorld(lw, manifest, fakeReplay, T(1, 16, 0));
    expect(red.pulses).toHaveLength(PULSE_ACTIVE_MAX);
    expect(red.pulses.some((p) => p.id === 'p1')).toBe(true);
    expect(red.pulses.some((p) => p.id === 'p2')).toBe(false);
    expect(red.pulses.some((p) => p.id === 'p_exp')).toBe(false);
    expect(red.archivedPulses.map((p) => p.id).sort()).toEqual(['p2', 'p_exp']);
    expect(red.agendas).toHaveLength(AGENDA_ACTIVE_MAX);
    expect(red.agendas.some((a) => a.clusterKey === 'npc_0')).toBe(false);
    // Catch-up batch must NOT advance Track 1 lastTick
    expect(red.lastTick).toBe(T(1, 14, 0));
  });
});

// -------------------------------------------------------------------------------------------------
// 3. Deterministic `playerAccess` & `evaluateCircleAccess`

describe('M18 Deterministic playerAccess & evaluateCircleAccess', () => {
  it('evaluates org / contact / place (with parent) / role / covert-guise / anonymous / dead / M15-no-secret-expand / fail-closed', () => {
    const pack = buildM18Pack({
      extraEntities: [
        { id: 'rt.player.lin', name: '林白', aliases: [], kind: 'person', static_description: '茶馆老板', source_refs: ['example-source'], aspects: { setting: [{ node: 'cb-ordinary', label: '港城茶商行会' }] } },
        { id: 'guise_shadow', name: '鸦羽', aliases: [], kind: 'person', static_description: '暗面身份', source_refs: ['example-source'] },
        { id: 'org_syndicate', name: '黑潮商社', aliases: [], kind: 'organization', static_description: '地下商社', source_refs: ['example-source'] },
        { id: 'org_former', name: '旧守望会', aliases: [], kind: 'organization', static_description: '已退出的组织', source_refs: ['example-source'] },
        { id: 'npc_day', name: '周明', aliases: [], kind: 'person', static_description: '书店伙计', source_refs: ['example-source'] },
        { id: 'npc_night', name: '银面客', aliases: [], kind: 'person', static_description: '秘密身份', source_refs: ['example-source'] },
        { id: 'npc_dead', name: '老陈', aliases: [], kind: 'person', static_description: '已故线人', source_refs: ['example-source'] },
        { id: 'npc_anon', name: '无名刺客', aliases: [], kind: 'person', static_description: '匿名袭击者', source_refs: ['example-source'] },
        { id: 'alley_south', name: '南巷', aliases: [], kind: 'place', static_description: '码头旁小巷', source_refs: ['example-source'] },
      ],
      links: [
        // Player's secret alter ego (covert to active civilian guise)
        { people: ['rt.player.lin', 'guise_shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
        // Contact's secret alter ego (unknown to player!)
        { people: ['npc_day', 'npc_night'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      ],
    });

    const records: LedgerRecord[] = [
      // guise_shadow belongs to org_syndicate; player is NOT in org_former
      makeRec({
        kind: 'world_event',
        factsSetOrUnset: [
          { op: 'set', entity_id: 'org_syndicate', predicate: 'members', value: ['guise_shadow'] },
          { op: 'set', entity_id: 'alley_south', predicate: 'located_in', value: 'harbor' },
          { op: 'set', entity_id: 'rt.player.lin', predicate: 'location', value: 'alley_south' },
          { op: 'set', entity_id: 'npc_dead', predicate: 'alive', value: false },
          { op: 'set', entity_id: 'rt.player.lin', predicate: 'occupation', value: '学生' },
        ],
      }),
      // Player knows npc_day & npc_dead via relations
      makeRec({
        kind: 'relation',
        relations: [{ people: ['rt.player.lin', 'npc_day'], bond: '熟客', views: [], source: 'play', quote: '常来买茶' }],
      }),
      makeRec({
        kind: 'relation',
        relations: [{ people: ['rt.player.lin', 'npc_dead'], bond: '旧识', views: [], source: 'play', quote: '旧识' }],
      }),
      // Anonymous ambush involving npc_anon -> MUST NOT grant contact access to npc_anon
      makeRec({
        kind: 'world_event',
        storyTime: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
        occurrences: [{
          occurrenceId: 'occ_anon',
          title: '暗巷偷袭',
          account: '蒙面人袭击了林白',
          time: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
          actors: ['npc_anon'],
          affected: ['rt.player.lin'],
          locations: ['alley_south'],
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
          anonymous: true,
        }],
      }),
    ];

    const { state, index } = makeWorld(pack, records);
    state.clock = { lo: T(1, 10, 0), hi: T(1, 10, 0), precision: 'minute' };

    const profile = makeProfile({
      affiliations: [
        { entityId: 'org_former', name: '旧守望会', role: '前哨', status: 'former', secrecy: 'public' },
      ],
    });

    const access = computePlayerAccess(index, 'rt.player.lin', profile, 'rt.player.lin', state);

    // 1. Fail-closed on empty access arrays
    expect(evaluateCircleAccess({ medium: '暗网', headline: '空权限', summary: '无条件', access: {} }, access, index, 'rt.player.lin').allowed).toBe(false);

    // 2. Former org MUST NOT grant access
    expect(access.orgIds.has('org_former')).toBe(false);
    expect(evaluateCircleAccess({ medium: '会刊', headline: '旧会消息', summary: '内容', access: { orgIds: ['org_former'] } }, access, index, 'rt.player.lin').allowed).toBe(false);

    // 3. Covert guise org DOES grant access in playerAccess, tagged covertToActiveGuise: true!
    const synRes = evaluateCircleAccess({ medium: '黑潮密信', headline: '货船换泊', summary: '今晚改停三号码头', access: { orgIds: ['org_syndicate'] } }, access, index, 'rt.player.lin');
    expect(synRes.allowed).toBe(true);
    expect(synRes.reasonKind).toBe('org');
    expect(synRes.viaGuiseId).toBe('guise_shadow');
    expect(synRes.covertToActiveGuise).toBe(true);
    expect(synRes.reasonLabel).toContain('黑潮商社');

    // Switching activeGuise to guise_shadow flips covertToActiveGuise -> false!
    const shadowAccess = computePlayerAccess(index, 'rt.player.lin', profile, 'guise_shadow', state);
    const synShadowRes = evaluateCircleAccess({ medium: '黑潮密信', headline: '货船换泊', summary: '今晚改停三号码头', access: { orgIds: ['org_syndicate'] } }, shadowAccess, index, 'rt.player.lin');
    expect(synShadowRes.allowed).toBe(true);
    expect(synShadowRes.covertToActiveGuise).toBe(false);

    // 4. Contact hit for live npc_day; dead npc_dead excluded; anonymous npc_anon excluded; secret alter-ego npc_night NOT expanded!
    expect(access.contactIds.has('npc_day')).toBe(true);
    expect(access.contactIds.has('npc_dead')).toBe(false);
    expect(access.contactIds.has('npc_anon')).toBe(false);
    expect(access.contactIds.has('npc_night')).toBe(false);
    expect(evaluateCircleAccess({ medium: '口信', headline: '书店消息', summary: '书店进货', access: { contactIds: ['npc_day'] } }, access, index, 'rt.player.lin').reasonKind).toBe('contact');
    expect(evaluateCircleAccess({ medium: '口信', headline: '暗面消息', summary: '银面客动向', access: { contactIds: ['npc_night'] } }, access, index, 'rt.player.lin').allowed).toBe(false);

    // Once player learns npc_day <-> npc_night link, npc_night IS unlocked!
    applyRecord(state, makeRec({
      kind: 'identity_link',
      identityLinks: [{ a: 'npc_day', b: 'npc_night', addKnowers: ['rt.player.lin'], quote: '玩家识破银面客是周明', source: 'play' }],
    }));
    const idxKnown = new WorldIndex(pack, state);
    const accessKnown = computePlayerAccess(idxKnown, 'rt.player.lin', profile, 'rt.player.lin', state);
    expect(accessKnown.contactIds.has('npc_night')).toBe(true);

    // 5. Place hit including containment parent (alley_south -> harbor)
    expect(access.placeIds.has('alley_south')).toBe(true);
    expect(access.placeIds.has('harbor')).toBe(true);
    const placeRes = evaluateCircleAccess({ medium: '码头闲谈', headline: '港区风声', summary: '潮汐异常', access: { placeIds: ['harbor'] } }, access, index, 'rt.player.lin');
    expect(placeRes.allowed).toBe(true);
    expect(placeRes.reasonKind).toBe('place');

    // 6. Role keyword hit (from publicIdentity & aspectReader(['setting'])) + no false escalation from '学生' -> '学园都市学生会'
    const roleOk = evaluateCircleAccess({ medium: '行会通讯', headline: '茶叶行情', summary: '新茶到港', access: { roleKeywords: ['茶商行会'] } }, access, index, 'rt.player.lin');
    expect(roleOk.allowed).toBe(true);
    expect(roleOk.reasonKind).toBe('role');
    const roleEscalationBlocked = evaluateCircleAccess({ medium: '内部通报', headline: '学生会密议', summary: '预算分配', access: { roleKeywords: ['学园都市学生会'] } }, access, index, 'rt.player.lin');
    expect(roleEscalationBlocked.allowed).toBe(false);
  });
});

// -------------------------------------------------------------------------------------------------
// 4. Anti-Omniscience Double Lock (`isValidPublicOpen`) & M15 Scrub (`leaksSecretIdentity`)

describe('M18 Anti-Omniscience Double Lock & M15 Secret-Identity Scrub', () => {
  it('enforces public_basis, covert-tone guard, and M15 secret-identity scrub without false positives on shared tokens', () => {
    const pack = buildM18Pack({
      extraEntities: [
        { id: 'alice_a', name: '神光爱丽丝', aliases: ['爱丽丝'], kind: 'person', static_description: 'A', source_refs: ['example-source'] },
        { id: 'alice_b', name: '爱丽丝·异典', aliases: ['异典'], kind: 'person', static_description: 'B', source_refs: ['example-source'] },
        { id: 'hero_civ', name: '高桥诚', aliases: [], kind: 'person', static_description: 'C', source_refs: ['example-source'] },
        { id: 'hero_mask', name: '夜枭假面', aliases: [], kind: 'person', static_description: 'D', source_refs: ['example-source'] },
      ],
      links: [
        { people: ['alice_a', 'alice_b'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
        { people: ['hero_civ', 'hero_mask'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      ],
    });
    const { index } = makeWorld(pack);

    // Missing / 1-char public_basis -> rejected
    expect(isValidPublicOpen({ medium: '晚报', public_basis: '', headline: '码头涨潮', summary: '潮位偏高' }, index)).toBe(false);
    expect(isValidPublicOpen({ medium: '晚报', public_basis: '报', headline: '码头涨潮', summary: '潮位偏高' }, index)).toBe(false);

    // Secret-claiming public_basis -> rejected
    expect(isValidPublicOpen({ medium: '晚报', public_basis: '只有当事人才知道的密谈', headline: '码头涨潮', summary: '潮位偏高' }, index)).toBe(false);
    expect(isValidPublicOpen({ medium: 'News', public_basis: 'nobody knows', headline: 'Harbor tide', summary: 'High water' }, index)).toBe(false);

    // Covert tone without public exposure cue -> rejected
    expect(isValidPublicOpen({
      medium: '街头流言',
      public_basis: '街边茶客议论',
      headline: '两方达成秘密协议',
      summary: '核心人物在密室内展开私下密谋与秘密交易。',
    }, index)).toBe(false);

    // Covert tone WITH explicit public exposure cue -> accepted
    expect(isValidPublicOpen({
      medium: '港城晚报',
      public_basis: '晚报头版与警署查封公告',
      headline: '秘密交易曝光，仓库遭查封',
      summary: '匿名举报信被报社公开，执法队连夜搜查码头仓库引发民众围观。',
    }, index)).toBe(true);

    // M15 scrub: co-mention of both unique names -> blocked
    expect(leaksSecretIdentity('高桥诚昨晚就是夜枭假面', index, null)).toBe(true);
    expect(isValidPublicOpen({
      medium: '论坛热帖',
      public_basis: '热帖流传',
      headline: '高桥诚与夜枭假面现身同一地点',
      summary: '目击者声称两人同时出现。',
    }, index)).toBe(false);

    // M15 scrub: single endpoint + reveal cue -> blocked
    expect(leaksSecretIdentity('夜枭假面的真实身份快藏不住了', index, null)).toBe(true);
    expect(leaksSecretIdentity('Rumors about 夜枭假面 alter ego spread', index, null)).toBe(true);

    // Normal sighting of masked persona alone without reveal cue -> allowed
    expect(leaksSecretIdentity('夜枭假面昨晚在码头屋顶闪过', index, null)).toBe(false);

    // Shared token ('爱丽丝') MUST NOT trigger false positive when neither distinguishing token co-occurs!
    expect(leaksSecretIdentity('爱丽丝今天去港口买面包', index, null)).toBe(false);
    expect(leaksSecretIdentity('神光爱丽丝和爱丽丝·异典同时出现', index, null)).toBe(true);
  });
});

// -------------------------------------------------------------------------------------------------
// 5. 6-Gate Deterministic Post-LLM Filter (`filterLivingWorldOutput`)

describe('M18 6-Gate Post-LLM Filter (filterLivingWorldOutput)', () => {
  it('enforces all 6 gates: dead actors, HARD anchors, M17 BINDING, M15 clusters/co-location/scrub, public_open forced null preserving secret+circle, sanitization', () => {
    const pack = buildM18Pack({
      extraEntities: [
        { id: 'rt.player.lin', name: '林白', aliases: [], kind: 'person', static_description: '玩家', source_refs: ['example-source'] },
        { id: 'npc_alive', name: '苏青', aliases: [], kind: 'person', static_description: '记者', source_refs: ['example-source'] },
        { id: 'npc_guise_a', name: '陆沉', aliases: [], kind: 'person', static_description: '白天身份', source_refs: ['example-source'] },
        { id: 'npc_guise_b', name: '夜刃', aliases: [], kind: 'person', static_description: '黑夜身份', source_refs: ['example-source'] },
        { id: 'npc_dead', name: '死人甲', aliases: [], kind: 'person', static_description: '已死亡', source_refs: ['example-source'] },
        { id: 'npc_coma', name: '昏迷乙', aliases: [], kind: 'person', static_description: '重伤昏迷', source_refs: ['example-source'] },
        { id: 'square', name: '中心广场', aliases: [], kind: 'place', static_description: '广场', source_refs: ['example-source'] },
      ],
      links: [
        { people: ['npc_guise_a', 'npc_guise_b'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      ],
    });

    const hardEv = [...pack.events.values()].find((e) => e.classification === 'HARD')!;
    expect(hardEv).toBeTruthy();

    const { state, index } = makeWorld(pack, [
      makeRec({
        kind: 'world_event',
        factsSetOrUnset: [
          { op: 'set', entity_id: 'npc_dead', predicate: 'alive', value: false },
          { op: 'set', entity_id: 'npc_coma', predicate: 'status', value: '重伤昏迷' },
          { op: 'set', entity_id: 'npc_guise_a', predicate: 'location', value: 'square' },
        ],
      }),
    ]);

    // Add a M17 BINDING dismissal for "地下赌坊招揽"
    const engDraft = engagementRecord(
      {
        stance: 'declined',
        scope_kind: 'storyline',
        scope_ref: 'underground-casino',
        scope_label: '地下赌坊招揽',
        quote: '我对地下赌坊没兴趣，别再来找我了！',
        summary: 'strongly dismissed underground casino',
      },
      index,
      T(1, 9, 0),
      [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', spans: [] }],
    )!;
    applyRecord(state, makeRec({ ...engDraft, kind: 'engagement' }));
    const idx = new WorldIndex(pack, state);

    const existingReduced = {
      pulses: [
        makePulse({ id: 'p_old_blocked', topicLabel: '地下赌坊招揽风波', entityIds: ['npc_alive'] }),
      ],
      archivedPulses: [],
      agendas: [],
      lastTick: T(1, 8, 0),
      activeBatchIds: new Set(['b0']),
      revision: 'rev0',
    };

    const raw: RawLivingWorldOutput = {
      pulses: [
        // Gate 5 test: covert public_open MUST be forced null while preserving secret_truth & circle_scoped AND sanitizing control/macro tokens!
        {
          op: 'spawn',
          id: 'p_keep_circle',
          stage: 'escalating',
          topic_label: '商船暗运{{macro}}',
          entity_ids: ['npc_alive', 'npc_dead'], // npc_dead stripped, npc_alive kept!
          place_ids: ['harbor'],
          org_ids: ['council'],
          secret_truth: '议会私下扣留[CANON_ENGINE_TASK:x]货柜\x07。',
          circle_scoped: {
            medium: '记者群组',
            headline: '货柜清单异常',
            summary: '苏青收到内部清单，发现三号仓缺货。',
            access: { contact_ids: ['npc_alive'] },
          },
          public_open: {
            medium: '街头流言',
            public_basis: '只有当事人才知道', // fails Lock 1 -> forced null!
            headline: '议会秘密交易',
            summary: '私下密谋截留物资',
            scheduled_time: { day: 2, minute: 600 },
          },
          expires_time: { day: 4, minute: 600 },
        },
        // Gate 1: all-dead spawn cast -> dropped
        {
          op: 'spawn',
          id: 'p_dead_cast',
          stage: 'brewing',
          topic_label: '亡者集会',
          entity_ids: ['npc_dead', 'npc_coma'],
          place_ids: ['harbor'],
          secret_truth: '死人开会',
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
        // Gate 2: unsettled HARD anchor -> dropped
        {
          op: 'spawn',
          id: 'p_hard_spoil',
          stage: 'escalating',
          topic_label: hardEv.title,
          entity_ids: ['npc_alive'],
          place_ids: ['harbor'],
          secret_truth: `提前剧透 ${hardEv.title}`,
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
        // Gate 3: M17 BINDING blocked topic -> dropped
        {
          op: 'spawn',
          id: 'p_casino_backdoor',
          stage: 'foreshadowed',
          topic_label: '地下赌坊招揽新客',
          entity_ids: ['npc_alive'],
          place_ids: ['harbor'],
          secret_truth: '地下赌坊继续派人拉拢玩家',
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
        // Gate 4: simultaneous same-body multi-guise pulse actors -> rejected
        {
          op: 'spawn',
          id: 'p_coloc',
          stage: 'brewing',
          topic_label: '双影同现',
          entity_ids: ['npc_guise_a', 'npc_guise_b'],
          place_ids: ['harbor'],
          secret_truth: '陆沉和夜刃同时出现在不同会场',
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
        // Valid public pulse with out-of-window scheduled_time (>30d -> coerced to null)
        {
          op: 'spawn',
          id: 'p_valid_pub',
          stage: 'foreshadowed',
          topic_label: '港口灯会',
          entity_ids: ['npc_alive'],
          place_ids: ['harbor'],
          secret_truth: '商会借灯会测试照明',
          circle_scoped: null,
          public_open: {
            medium: '港城晚报',
            public_basis: '晚报头版与街头海报公示',
            headline: '港口灯会月底启幕',
            summary: '港区贴出告示，欢迎市民前往观赏灯会。',
            scheduled_time: { day: 45, minute: 600 }, // >30d -> null!
          },
          expires_time: null,
        },
      ],
      agendas: [
        // Valid agenda for npc_guise_b whose same_body peer npc_guise_a is present at 'square' -> locationId 'harbor' cleared!
        // Also public_summary leaks secret link -> scrubbed to null!
        {
          entity_id: 'npc_guise_b',
          goal: '核查港口货单',
          progress: '已整理第一批线索',
          next_move: '等夜幕降临再行动',
          expected_beat: '深夜码头再会',
          public_summary: '听说夜刃其实就是陆沉',
          private_plan: '避开巡逻队检查三号仓',
          location_id: 'harbor',
        },
        // Duplicate mindCluster (npc_guise_a shares mindCluster with npc_guise_b) -> dropped!
        {
          entity_id: 'npc_guise_a',
          goal: '白天打探消息',
          progress: '在广场听闲话',
          next_move: '回店整理笔记',
          expected_beat: '广场碰面',
          public_summary: '在广场喝茶',
          private_plan: '准备晚上换装',
          location_id: 'square',
        },
        // Dead actor agenda -> dropped
        {
          entity_id: 'npc_dead',
          goal: '死人行动',
          progress: '进行中',
          next_move: '下一步',
          expected_beat: '碰面',
          public_summary: null,
          private_plan: '秘密',
          location_id: null,
        },
        // M17 BINDING blocked agenda -> dropped
        {
          entity_id: 'npc_alive',
          goal: '劝玩家去地下赌坊招揽局',
          progress: '准备发邀请函',
          next_move: '再次邀请去地下赌坊',
          expected_beat: '碰面发请帖',
          public_summary: '正在派发赌坊邀请',
          private_plan: '拉人入局',
          location_id: 'harbor',
        },
      ],
    };

    const res = filterLivingWorldOutput(raw, idx, pack, state, T(1, 20, 0), existingReduced, {
      presentIds: ['npc_guise_a'],
      playerId: 'rt.player.lin',
      mode: 'tick',
    });

    // Existing blocked pulse auto-archived!
    expect(res.ops.some((o) => o.kind === 'archive_pulse' && o.pulseId === 'p_old_blocked')).toBe(true);

    // Kept pulses: ONLY p_keep_circle & p_valid_pub
    const keptPulses = res.ops.filter((o) => o.kind === 'upsert_pulse').map((o) => o.pulse);
    expect(keptPulses.map((p) => p.id)).toEqual(['p_keep_circle', 'p_valid_pub']);

    const pCircle = keptPulses[0];
    expect(pCircle.publicOpen).toBeNull(); // Forced null by Lock 1!
    expect(pCircle.secretTruth).not.toContain('[CANON_ENGINE');
    expect(pCircle.secretTruth).not.toContain('\x07');
    expect(pCircle.topicLabel).not.toContain('{{');
    expect(pCircle.circleScoped).not.toBeNull(); // Preserved intact!
    expect(pCircle.entityIds).toEqual(['npc_alive']); // Dead actor stripped!

    const pPub = keptPulses[1];
    expect(pPub.publicOpen).not.toBeNull();
    expect(pPub.publicOpen!.scheduledTick).toBeNull(); // >30d coerced to null!

    // Kept agendas: ONLY npc_guise_b (duplicate mindCluster npc_guise_a, dead npc_dead, blocked npc_alive all dropped!)
    const keptAgendas = res.ops.filter((o) => o.kind === 'upsert_agenda').map((o) => o.agenda);
    expect(keptAgendas).toHaveLength(1);
    expect(keptAgendas[0].entityId).toBe('npc_guise_b');
    expect(keptAgendas[0].locationId).toBeNull(); // Cleared due to present same_body peer npc_guise_a at square!
    expect(keptAgendas[0].publicSummary).toBeNull(); // Scrubbed due to M15 secret-link leak!
  });
});

// -------------------------------------------------------------------------------------------------
// 6. Blind-Safe View Projection (`projectLivingWorldView`) — 0% Leak & 0 Hidden Counts

describe('M18 Blind-Safe View Projection (0% blind leak, 0 hidden counts)', () => {
  it('strips secretTruth, silent/unmet pulses, hidden counts, and agenda private fields when !spoilers; reveals on discoveredByPlayer or spoilers:true', () => {
    const pack = buildM18Pack({
      extraEntities: [
        { id: 'rt.player.lin', name: '林白', aliases: [], kind: 'person', static_description: '玩家', source_refs: ['example-source'] },
        { id: 'org_secret', name: '影阁', aliases: [], kind: 'organization', static_description: '秘密组织', source_refs: ['example-source'] },
      ],
    });
    const { state, index } = makeWorld(pack);
    const access = computePlayerAccess(index, 'rt.player.lin', makeProfile(), 'rt.player.lin', state);

    const reduced = {
      pulses: [
        makePulse({
          id: 'p_silent',
          secretTruth: 'SECRET_ONLY_TRUTH_XYZ',
          circleScoped: null,
          publicOpen: null,
        }),
        makePulse({
          id: 'p_unmet_circle',
          secretTruth: 'UNMET_CIRCLE_SECRET_ABC',
          circleScoped: {
            medium: '影阁密报',
            headline: 'UNMET_CIRCLE_HEADLINE',
            summary: 'UNMET_CIRCLE_SUMMARY',
            access: { orgIds: ['org_secret'] },
          },
          publicOpen: null,
        }),
        makePulse({
          id: 'p_public',
          secretTruth: 'PUBLIC_PULSE_HIDDEN_TRUTH_999',
          publicOpen: {
            medium: '港城晚报',
            publicBasis: '晚报头版刊登',
            headline: '港口夜祭开市',
            summary: '明晚港区举办灯火夜祭。',
            scheduledTick: T(2, 19, 0),
          },
        }),
        makePulse({
          id: 'p_discovered',
          secretTruth: 'DISCOVERED_TRUTH_OK',
          discoveredByPlayer: true,
          discoveredAtTick: T(1, 11, 0),
          publicOpen: null,
        }),
      ],
      archivedPulses: [
        makePulse({ id: 'p_arch_silent', stage: 'archived', secretTruth: 'ARCHIVED_SECRET_LEAK', publicOpen: null }),
      ],
      agendas: [
        makeAgenda({
          clusterKey: 'mira',
          entityId: 'mira',
          goal: 'AGENDA_GOAL_SECRET',
          progress: 'AGENDA_PROGRESS_SECRET',
          nextMove: 'AGENDA_NEXT_SECRET',
          expectedBeat: 'AGENDA_BEAT_SECRET',
          privatePlan: 'AGENDA_PRIVATE_PLAN_SECRET',
          publicSummary: '米拉正在港区诊所整理药箱。',
          locationId: 'harbor',
        }),
        makeAgenda({
          clusterKey: 'hidden_npc',
          entityId: 'hidden_npc',
          publicSummary: null,
          privatePlan: 'HIDDEN_NPC_PRIVATE',
        }),
      ],
      lastTick: T(1, 10, 0),
      activeBatchIds: new Set(['b1']),
      revision: 'rev1',
    };

    // Blind mode (`spoilers: false`)
    const blind = projectLivingWorldView(reduced, access, index, {
      mode: 'auto',
      spoilers: false,
      prefs: { followedIds: ['p_public'], readIds: [], dismissedIds: [] },
      playerId: 'rt.player.lin',
    });

    expect(blind.pulses.map((p) => p.id)).toEqual(['p_public', 'p_discovered']);
    expect(blind.archivedPulses).toEqual([]);
    expect(blind.unreadCount).toBe(2); // ONLY counts visible active unread pulses!
    expect('hiddenCount' in (blind as unknown as Record<string, unknown>)).toBe(false);
    expect('hidden' in (blind as unknown as Record<string, unknown>)).toBe(false);

    const blindJson = JSON.stringify(blind);
    expect(blindJson).not.toContain('SECRET_ONLY_TRUTH_XYZ');
    expect(blindJson).not.toContain('UNMET_CIRCLE_SECRET_ABC');
    expect(blindJson).not.toContain('UNMET_CIRCLE_HEADLINE');
    expect(blindJson).not.toContain('PUBLIC_PULSE_HIDDEN_TRUTH_999');
    expect(blindJson).not.toContain('ARCHIVED_SECRET_LEAK');
    expect(blindJson).not.toContain('AGENDA_GOAL_SECRET');
    expect(blindJson).not.toContain('AGENDA_PROGRESS_SECRET');
    expect(blindJson).not.toContain('AGENDA_NEXT_SECRET');
    expect(blindJson).not.toContain('AGENDA_BEAT_SECRET');
    expect(blindJson).not.toContain('AGENDA_PRIVATE_PLAN_SECRET');
    expect(blindJson).not.toContain('HIDDEN_NPC_PRIVATE');

    // Discovered truth IS visible, and public agenda summary IS visible with private fields stripped!
    expect(blindJson).toContain('DISCOVERED_TRUTH_OK');
    expect(blind.agendas).toHaveLength(1);
    expect(blind.agendas[0].publicSummary).toBe('米拉正在港区诊所整理药箱。');
    expect(blind.agendas[0].privatePlan).toBeUndefined();
    expect(blind.agendas[0].goal).toBeUndefined();
    expect(blind.agendas[0].locationId).toBeNull();

    // Spoiler mode (`spoilers: true`) reveals all pulses & private fields
    const god = projectLivingWorldView(reduced, access, index, {
      mode: 'auto',
      spoilers: true,
      prefs: { followedIds: ['p_public'], readIds: [], dismissedIds: [] },
      playerId: 'rt.player.lin',
    });
    expect(god.pulses).toHaveLength(4);
    expect(god.archivedPulses).toHaveLength(1);
    expect(god.pulses.find((p) => p.id === 'p_silent')?.secretTruth).toBe('SECRET_ONLY_TRUTH_XYZ');
    expect(god.agendas).toHaveLength(2);
    expect(god.agendas[0].privatePlan).toBe('AGENDA_PRIVATE_PLAN_SECRET');

    // Off mode -> zero items, zero unreadCount
    const offView = projectLivingWorldView(reduced, access, index, { mode: 'off', spoilers: false });
    expect(offView.pulses).toEqual([]);
    expect(offView.agendas).toEqual([]);
    expect(offView.unreadCount).toBe(0);
  });
});

// -------------------------------------------------------------------------------------------------
// 7. Cadence, Context Selectors & Active / Dormant Acquaintances

describe('M18 Cadence, Context Rumors/Agendas & Active/Dormant Acquaintances', () => {
  it('enforces exact auto/manual/off/nsfwMode cadence and catch-up cache keys', () => {
    expect(normalizeLivingWorldMode('invalid')).toBe(DEFAULT_LIVING_WORLD_MODE);
    expect(normalizeLivingWorldMode('manual')).toBe('manual');
    expect(normalizeLivingWorldMode('off')).toBe('off');

    // Auto: ordinary 30m turn -> false; 12h delta -> true; midnight cross -> true; leap -> true
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: false, targetTick: T(1, 8, 30), lastTick: T(1, 8, 0) })).toBe(false);
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: false, targetTick: T(1, 8, 0) + LIVING_WORLD_AUTO_DELTA_MIN, lastTick: T(1, 8, 0) })).toBe(true);
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: false, targetTick: T(2, 0, 10), lastTick: T(1, 23, 50) })).toBe(true);
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: true, targetTick: T(1, 9, 0), lastTick: T(1, 8, 0) })).toBe(true);

    // nsfwMode / off / inOtherFrame / continuing -> always false (even on leap!)
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: true, inOtherFrame: false, continuing: false, isLeap: true, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(false);
    expect(shouldTriggerLivingWorldTick('off', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: true, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(false);
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: true, continuing: false, isLeap: true, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(false);
    expect(shouldTriggerLivingWorldTick('auto', { nsfwMode: false, inOtherFrame: false, continuing: true, isLeap: true, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(false);

    // Manual: 12h delta -> false; leap -> true
    expect(shouldTriggerLivingWorldTick('manual', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: false, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(false);
    expect(shouldTriggerLivingWorldTick('manual', { nsfwMode: false, inOtherFrame: false, continuing: false, isLeap: true, targetTick: T(5, 8, 0), lastTick: T(1, 8, 0) })).toBe(true);

    const k1 = dormantCatchupCacheKey('a|b', 'a', { messageId: 'm1', variantId: 'v0', contentHash: 'h1' }, T(3, 10, 0));
    const k2 = dormantCatchupCacheKey('a|b', 'a', { messageId: 'm1', variantId: 'v0', contentHash: 'h1' }, T(3, 18, 0));
    const k3 = dormantCatchupCacheKey('a|b', 'a', { messageId: 'm1', variantId: 'v1', contentHash: 'h1' }, T(3, 10, 0));
    expect(k1).toBe(k2); // Same day bucket + same anchor -> cache hit!
    expect(k1).not.toBe(k3); // Different swipe variant -> distinct key!
  });

  it('selects visible rumors (excluding covert guise), scene agendas (by mindCluster), active acquaintances, and dormant catch-up targets', () => {
    const pack = buildM18Pack({
      extraEntities: [
        { id: 'rt.player.lin', name: '林白', aliases: [], kind: 'person', static_description: '玩家', source_refs: ['example-source'] },
        { id: 'guise_shadow', name: '鸦羽', aliases: [], kind: 'person', static_description: '马甲', source_refs: ['example-source'] },
        { id: 'org_shadow', name: '暗影社', aliases: [], kind: 'organization', static_description: '暗社', source_refs: ['example-source'] },
        { id: 'npc_1', name: '甲', aliases: [], kind: 'person', static_description: '1', source_refs: ['example-source'] },
        { id: 'npc_1_alt', name: '甲马甲', aliases: [], kind: 'person', static_description: '1b', source_refs: ['example-source'] },
        { id: 'npc_2', name: '乙', aliases: [], kind: 'person', static_description: '2', source_refs: ['example-source'] },
        { id: 'npc_3', name: '丙', aliases: [], kind: 'person', static_description: '3', source_refs: ['example-source'] },
        { id: 'npc_4', name: '丁', aliases: [], kind: 'person', static_description: '4', source_refs: ['example-source'] },
      ],
      links: [
        { people: ['rt.player.lin', 'guise_shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
        { people: ['npc_1', 'npc_1_alt'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
      ],
    });

    const { state, index } = makeWorld(pack, [
      makeRec({
        kind: 'world_event',
        factsSetOrUnset: [
          { op: 'set', entity_id: 'org_shadow', predicate: 'members', value: ['guise_shadow'] },
        ],
      }),
      makeRec({ kind: 'relation', relations: [{ people: ['rt.player.lin', 'npc_1'], bond: '友人', views: [], source: 'play', quote: 'q' }] }),
      makeRec({ kind: 'relation', relations: [{ people: ['rt.player.lin', 'npc_1_alt'], bond: '熟人', views: [], source: 'play', quote: 'q' }] }),
      makeRec({ kind: 'relation', relations: [{ people: ['rt.player.lin', 'npc_2'], bond: '友人', views: [], source: 'play', quote: 'q' }] }),
      makeRec({ kind: 'relation', relations: [{ people: ['rt.player.lin', 'npc_3'], bond: '友人', views: [], source: 'play', quote: 'q' }] }),
      makeRec({ kind: 'relation', relations: [{ people: ['rt.player.lin', 'npc_4'], bond: '友人', views: [], source: 'play', quote: 'q' }] }),
      makeRec({
        kind: 'world_event',
        storyTime: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
        occurrences: [{
          occurrenceId: 'occ_n2',
          title: '与乙告别',
          account: '与乙在码头告别',
          time: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
          actors: ['npc_2', 'rt.player.lin'],
          affected: [],
          locations: ['harbor'],
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        }],
      }),
    ]);
    state.clock = { lo: T(3, 10, 0), hi: T(3, 10, 0), precision: 'minute' };

    const profile = makeProfile();
    const access = computePlayerAccess(index, 'rt.player.lin', profile, 'rt.player.lin', state);

    const reduced = {
      pulses: [
        makePulse({
          id: 'p_covert_only',
          stage: 'escalating',
          circleScoped: { medium: '暗影密信', headline: '暗社行动', summary: '仅供马甲知情', access: { orgIds: ['org_shadow'] } },
          publicOpen: null,
        }),
        makePulse({
          id: 'p_brewing_follow',
          stage: 'brewing',
          publicOpen: { medium: '晚报', publicBasis: '晚报公告', headline: '跟进中的风闻', summary: '港口巡逻增加', scheduledTick: null },
        }),
        makePulse({
          id: 'p_escalating',
          stage: 'escalating',
          publicOpen: { medium: '晚报', publicBasis: '晚报头版', headline: '升级中的风闻', summary: '码头戒严通告', scheduledTick: null },
        }),
        makePulse({
          id: 'p_foreshadowed',
          stage: 'foreshadowed',
          publicOpen: { medium: '晚报', publicBasis: '晚报副刊', headline: '预兆风闻', summary: '船期延误告示', scheduledTick: null },
        }),
      ],
      archivedPulses: [],
      agendas: [
        makeAgenda({ clusterKey: mindClusterKey(index, 'npc_1'), entityId: 'npc_1', lastTick: T(2, 10, 0) }),
      ],
      lastTick: T(2, 10, 0),
      activeBatchIds: new Set(['b1']),
      revision: 'rev2',
    };

    // Context rumors: top 2, covert-only excluded, followed prioritized over escalating!
    const rumors = selectVisibleRumorsForContext(reduced, access, index, {
      prefs: { followedIds: ['p_brewing_follow'], readIds: [], dismissedIds: [] },
      playerId: 'rt.player.lin',
      tick: T(3, 10, 0),
    });
    expect(rumors.map((r) => r.pulseId)).toEqual(['p_brewing_follow', 'p_escalating']);

    // Scene agendas: matching npc_1_alt in scene finds npc_1's agenda via mindClusterOf!
    const sceneAgendas = selectSceneAgendasForContext(reduced, index, {
      sceneIds: ['npc_1_alt'],
      playerId: 'rt.player.lin',
      tick: T(3, 10, 0),
    });
    expect(sceneAgendas).toHaveLength(1);
    expect(sceneAgendas[0].entityId).toBe('npc_1');
    expect(sceneAgendas[0].matchedEntityId).toBe('npc_1_alt');

    // Active acquaintances: dedupes npc_1 + npc_1_alt into 1 cluster and excludes present npc_2!
    const activeAcq = selectActiveAcquaintances(index, profile, reduced, {
      presentIds: ['npc_2'],
      playerId: 'rt.player.lin',
      tick: T(3, 10, 0),
    });
    expect(activeAcq.some((a) => a.repId === 'npc_2')).toBe(false);
    const n1Clusters = activeAcq.filter((a) => a.clusterKey === mindClusterKey(index, 'npc_1'));
    expect(n1Clusters).toHaveLength(1);
    expect(n1Clusters[0].otherIdentities).toContain('npc_1_alt');

    // Dormant catch-up: outside active circle (npc_2, npc_3, npc_4), absent >= 24h, scene re-entry > mention, capped at 2!
    const dormant = selectDormantCatchupTargets(index, profile, reduced, {
      activeClusterKeys: new Set([mindClusterKey(index, 'npc_1')]),
      sceneIds: ['npc_2'],
      mentionedIds: ['npc_3', 'npc_4'],
      playerId: 'rt.player.lin',
      targetTick: T(3, 10, 0),
      startTick: T(1, 8, 0),
    });
    expect(dormant).toHaveLength(DORMANT_CATCHUP_MAX);
    expect(dormant[0].repId).toBe('npc_2'); // Scene re-entry ranked first!

    // Turn 1 (targetTick === startTick, absent < 24h) -> 0 dormant catch-ups!
    const dormantTurn1 = selectDormantCatchupTargets(index, profile, emptyReducedForTest(), {
      sceneIds: ['npc_3'],
      playerId: 'rt.player.lin',
      targetTick: T(1, 8, 30),
      startTick: T(1, 8, 0),
    });
    expect(dormantTurn1).toEqual([]);
    expect(DORMANT_ABSENCE_MIN).toBe(1440);
  });
});

function emptyReducedForTest() {
  return reduceLivingWorld(emptyLivingWorldState(), [], { stateHashes: [], applied: [] });
}

// -------------------------------------------------------------------------------------------------
// 8. M17 `suggestNextDock` Step 3d Integration (`src/core/runtime/leap.ts`)

describe('M18 + M17 suggestNextDock Step 3d (readable public beats & 60m gap & tie-break)', () => {
  it('surfaces readable public livingWorldBeats even when !spoilers, skips <= 60m & > 30d, breaks ties over BLIND_BEAT_LABEL, and never leaks silent pulses', () => {
    const pack = buildM18Pack();
    const { state, index } = makeWorld(pack);
    const now = T(1, 8, 0);
    state.clock = { lo: now, hi: now, precision: 'minute' };

    const access = computePlayerAccess(index, 'rt.player.lin', makeProfile(), 'rt.player.lin', state);

    // Note: in demoRaw(), `medic-ambush` is at Day 1, 10:00 (T(1, 10, 0) = now + 120m).
    const ambushTick = T(1, 10, 0);

    // Verify selectLivingWorldDockBeats excludes silent pulses and invalid public_open
    const reduced = {
      pulses: [
        makePulse({
          id: 'p_silent_sched',
          publicOpen: null,
        }),
        makePulse({
          id: 'p_soon',
          publicOpen: {
            medium: '港城晚报',
            publicBasis: '晚报头版',
            headline: '太近的预告',
            summary: '半小时后开始',
            scheduledTick: now + MIN_DOCK_GAP_MIN, // exactly +60m -> MUST be skipped by suggestNextDock!
          },
        }),
        makePulse({
          id: 'p_tie_normal',
          publicOpen: {
            medium: '港城晚报',
            publicBasis: '晚报公告',
            headline: '港务例行拍卖',
            summary: '公开拍卖会准时开始',
            scheduledTick: ambushTick,
          },
        }),
        makePulse({
          id: 'p_tie_followed',
          publicOpen: {
            medium: '市政公报',
            publicBasis: '市政公告栏公示',
            headline: '城邦夜祭开幕',
            summary: '广场公开举办夜祭开幕式',
            scheduledTick: ambushTick,
          },
        }),
        makePulse({
          id: 'p_too_far',
          publicOpen: {
            medium: '远期公告',
            publicBasis: '年度日程公示',
            headline: '下季庆典',
            summary: '两个月后举行',
            scheduledTick: now + 40 * DAY,
          },
        }),
      ],
      archivedPulses: [],
      agendas: [],
      lastTick: now,
      activeBatchIds: new Set(['b1']),
      revision: 'rev_dock',
    };

    const dockBeats = selectLivingWorldDockBeats(reduced, access, index, {
      prefs: { followedIds: ['p_tie_followed'], readIds: [], dismissedIds: [] },
      playerId: 'rt.player.lin',
      tick: now,
    });
    expect(dockBeats.some((b) => b.pulseId === 'p_silent_sched')).toBe(false);
    expect(dockBeats.map((b) => b.pulseId)).toEqual(['p_soon', 'p_tie_followed', 'p_tie_normal', 'p_too_far']);

    // Blind mode (`spoilers: false`):
    // - `p_soon` (at exact +60m) MUST be skipped!
    // - `p_too_far` (> 30d) MUST be skipped!
    // - At `ambushTick`, followed readable beat `★ 城邦夜祭开幕` MUST win tie-break over BOTH `p_tie_normal` AND masked `BLIND_BEAT_LABEL`!
    const dock = suggestNextDock({
      index,
      now,
      spoilers: false,
      livingWorldBeats: dockBeats,
    });

    expect(dock.primary.tick).toBe(ambushTick);
    expect(dock.primary.kind).toBe('world_beat');
    expect(dock.primary.label).toBe('★ 城邦夜祭开幕');
    expect(dock.primary.reason).toBe('来自「市政公报」的公开预告');

    // Non-followed readable beat STILL beats masked BLIND_BEAT_LABEL at identical tick!
    const dockUnfollowed = suggestNextDock({
      index,
      now,
      spoilers: false,
      livingWorldBeats: dockBeats.filter((b) => b.pulseId === 'p_tie_normal'),
    });
    expect(dockUnfollowed.primary.tick).toBe(ambushTick);
    expect(dockUnfollowed.primary.kind).toBe('world_beat');
    expect(dockUnfollowed.primary.label).toBe('公开预告：港务例行拍卖');
    expect(dockUnfollowed.primary.reason).toBe('来自「港城晚报」的公开预告');

    // Commitment at the exact same tick STILL outranks world_beat (M17 rank contract preserved)!
    const defDraft = engagementRecord(
      {
        stance: 'deferred',
        scope_kind: 'storyline',
        scope_ref: 'tea-meeting',
        scope_label: '茶馆之约',
        quote: '十点再谈',
        summary: 'deferred until 10:00',
        until: { day: 1, minute: 600 },
      },
      index,
      now,
      [],
    )!;
    applyRecord(state, makeRec({ ...defDraft, kind: 'engagement' }));
    const idxWithCommit = new WorldIndex(pack, state);
    const dockCommit = suggestNextDock({
      index: idxWithCommit,
      now,
      spoilers: false,
      livingWorldBeats: dockBeats,
    });
    expect(dockCommit.primary.tick).toBe(ambushTick);
    expect(dockCommit.primary.kind).toBe('commitment');
  });
});

// -------------------------------------------------------------------------------------------------
// 9. Living World 8 Polish Refinements — Staggered Timestamps, Org-Memo Guardrail & Followed Protection

describe('M18 Polish Refinements — Staggered Timestamps, Org-Internal Memo Guardrail & Followed Expire Protection', () => {
  it('Item #1: staggeredPulseTick is deterministic, strictly clamped to [startTick, targetTick], spread across batch, and monotonic on advance', () => {
    const startTick = T(1, 8, 0);
    const firstTarget = T(1, 20, 0);

    // First evolution (lastTick = null): window is [max(startTick, targetTick - 360), targetTick] = [14:00, 20:00]
    const ids = ['pulse_alpha', 'pulse_beta', 'pulse_gamma', 'pulse_delta', 'pulse_epsilon'];
    const ticksRun1 = ids.map((id) =>
      staggeredPulseTick(id, firstTarget, 'spawn', { startTick, lastTick: null, targetTick: firstTarget }),
    );
    const ticksRun2 = ids.map((id) =>
      staggeredPulseTick(id, firstTarget, 'spawn', { startTick, lastTick: null, targetTick: firstTarget }),
    );
    // 100% deterministic across repeated runs
    expect(ticksRun1).toEqual(ticksRun2);
    // Every tick strictly within [max(startTick, targetTick - 360), targetTick]
    for (const tk of ticksRun1) {
      expect(tk).toBeGreaterThanOrEqual(firstTarget - 360);
      expect(tk).toBeGreaterThanOrEqual(startTick);
      expect(tk).toBeLessThanOrEqual(firstTarget);
    }
    // Realistic spread across distinct pulses (not all identical to targetTick)
    expect(new Set(ticksRun1).size).toBeGreaterThan(1);
    expect(ticksRun1.some((tk) => tk < firstTarget)).toBe(true);

    // Clamped to startTick when targetTick - 360 < startTick
    const earlyTarget = T(1, 9, 0);
    const earlyTick = staggeredPulseTick('pulse_early', earlyTarget, 'spawn', { startTick, lastTick: null, targetTick: earlyTarget });
    expect(earlyTick).toBeGreaterThanOrEqual(startTick);
    expect(earlyTick).toBeLessThanOrEqual(earlyTarget);

    // Degenerate window (startTick === targetTick) -> returns targetTick
    expect(staggeredPulseTick('pulse_zero', startTick, 'spawn', { startTick, lastTick: null, targetTick: startTick })).toBe(startTick);

    // Subsequent evolution (lastTick < targetTick) + monotonic minTick on advance/resolve
    const secondTarget = T(2, 8, 0);
    const advTick = staggeredPulseTick('pulse_alpha', secondTarget, 'advance', {
      startTick,
      lastTick: firstTarget,
      targetTick: secondTarget,
      minTick: ticksRun1[0],
    });
    expect(advTick).toBeGreaterThanOrEqual(firstTarget);
    expect(advTick).toBeGreaterThanOrEqual(ticksRun1[0]);
    expect(advTick).toBeLessThanOrEqual(secondTarget);

    // Same-tick manual re-evolve (lastTick === targetTick) still respects minTick & <= targetTick
    const prevUpdated = firstTarget - 45;
    const sameTickAdv = staggeredPulseTick('pulse_alpha', firstTarget, 'advance', {
      startTick,
      lastTick: firstTarget,
      targetTick: firstTarget,
      minTick: prevUpdated,
    });
    expect(sameTickAdv).toBeGreaterThanOrEqual(prevUpdated);
    expect(sameTickAdv).toBeLessThanOrEqual(firstTarget);

    // End-to-end inside filterLivingWorldOutput: spawn sets createdTick===updatedTick staggered, advance preserves createdTick & monotonic updatedTick
    const pack = buildM18Pack();
    const { state, index } = makeWorld(pack);
    const spawnRaw: RawLivingWorldOutput = {
      pulses: ids.slice(0, 3).map((id, i) => ({
        op: 'spawn',
        id,
        stage: 'brewing',
        topic_label: `事件_${i}`,
        entity_ids: ['mira'],
        place_ids: ['harbor'],
        secret_truth: `真相_${i}`,
        circle_scoped: null,
        public_open: null,
        expires_time: null,
      })),
      agendas: [],
    };
    const r1 = filterLivingWorldOutput(spawnRaw, index, pack, state, firstTarget, null, {
      mode: 'tick',
      startTick,
      lastTick: null,
    });
    const r1Repeat = filterLivingWorldOutput(spawnRaw, index, pack, state, firstTarget, null, {
      mode: 'tick',
      startTick,
      lastTick: null,
    });
    expect(r1.ops).toEqual(r1Repeat.ops);
    const spawned = r1.ops.filter((o) => o.kind === 'upsert_pulse').map((o) => o.pulse);
    expect(spawned).toHaveLength(3);
    for (const p of spawned) {
      expect(p.createdTick).toBe(p.updatedTick);
      expect(p.createdTick).toBeGreaterThanOrEqual(firstTarget - 360);
      expect(p.createdTick).toBeLessThanOrEqual(firstTarget);
    }
    expect(new Set(spawned.map((p) => p.updatedTick)).size).toBeGreaterThan(1);

    // Advance pulse_alpha at secondTarget -> preserves createdTick, updatedTick monotonically >= previous and <= secondTarget
    const existingAfterSpawn = {
      pulses: spawned,
      archivedPulses: [],
      agendas: [],
      lastTick: firstTarget,
      activeBatchIds: new Set(['b1']),
      revision: 'rev_spawn',
    };
    const advRaw: RawLivingWorldOutput = {
      pulses: [
        {
          op: 'advance',
          id: 'pulse_alpha',
          stage: 'escalating',
          topic_label: '事件_0',
          entity_ids: ['mira'],
          place_ids: ['harbor'],
          secret_truth: '真相推进',
          circle_scoped: null,
          public_open: null,
          expires_time: null,
        },
      ],
      agendas: [],
    };
    const r2 = filterLivingWorldOutput(advRaw, index, pack, state, secondTarget, existingAfterSpawn, {
      mode: 'tick',
      startTick,
      lastTick: firstTarget,
    });
    const advPulse = r2.ops.find((o) => o.kind === 'upsert_pulse')!.pulse;
    expect(advPulse.createdTick).toBe(spawned[0].createdTick);
    expect(advPulse.updatedTick).toBeGreaterThanOrEqual(spawned[0].updatedTick);
    expect(advPulse.updatedTick).toBeGreaterThanOrEqual(firstTarget);
    expect(advPulse.updatedTick).toBeLessThanOrEqual(secondTarget);
  });

  it('Item #3: blocks org-internal memo access escalation via pure contact_ids (rebinds to pulse org_ids or drops circle_scoped while preserving secret_truth & public_open)', () => {
    expect(ORG_INTERNAL_DOC_RE.test('议会内部便笺 季度预算')).toBe(true);
    expect(ORG_INTERNAL_DOC_RE.test('Company Internal Memo: Q3 Audit')).toBe(true);
    expect(ORG_INTERNAL_DOC_RE.test('Classified Brief')).toBe(true);
    expect(ORG_INTERNAL_DOC_RE.test('茶馆私语 港口风声')).toBe(false);

    const pack = buildM18Pack({
      extraEntities: [
        { id: 'rt.player.lin', name: '林白', aliases: [], kind: 'person', static_description: '玩家', source_refs: ['example-source'] },
        { id: 'npc_clerk', name: '陈文书', aliases: [], kind: 'person', static_description: '议会职员', source_refs: ['example-source'] },
        { id: 'org_council', name: '港务议会', aliases: [], kind: 'organization', static_description: '议会', source_refs: ['example-source'] },
      ],
    });
    const { state, index } = makeWorld(pack, [
      // Player knows npc_clerk personally, but is NOT a member of org_council!
      makeRec({
        kind: 'relation',
        relations: [{ people: ['rt.player.lin', 'npc_clerk'], bond: '熟人', views: [], source: 'play', quote: '认识的职员' }],
      }),
    ]);
    state.clock = { lo: T(1, 10, 0), hi: T(1, 10, 0), precision: 'minute' };

    const raw: RawLivingWorldOutput = {
      pulses: [
        // Case A: internal memo with pure contact_ids AND valid pulse org_ids -> rebound to orgIds: ['org_council'], contactIds: []
        {
          op: 'spawn',
          id: 'p_memo_rebind',
          stage: 'foreshadowed',
          topic_label: '港务审计风波',
          entity_ids: ['npc_clerk'],
          place_ids: ['harbor'],
          org_ids: ['org_council'],
          secret_truth: '议会财务官私下挪用港口修缮款。',
          circle_scoped: {
            medium: '内部便笺',
            headline: '三号泊位经费核查通知',
            summary: '要求各科室于周五前封存修缮账本备查。',
            access: { contact_ids: ['npc_clerk'] },
          },
          public_open: null,
          expires_time: null,
        },
        // Case B: internal brief with pure contact_ids AND NO pulse org_ids -> circleScoped dropped to null, preserving secretTruth & valid publicOpen!
        {
          op: 'spawn',
          id: 'p_memo_drop',
          stage: 'escalating',
          topic_label: '码头仓库封锁',
          entity_ids: ['npc_clerk'],
          place_ids: ['harbor'],
          org_ids: [],
          secret_truth: '某神秘财团暗中收购港区货栈。',
          circle_scoped: {
            medium: 'Staff Memo',
            headline: 'Confidential Brief on Dock Takeover',
            summary: 'Internal directive freezing transfers at Pier 4.',
            access: { contact_ids: ['npc_clerk'] },
          },
          public_open: {
            medium: '港城晚报',
            public_basis: '码头四号仓门口张贴停运告示并拉起警戒线',
            headline: '四号货栈暂停对外装卸',
            summary: '港务公告栏贴出停运通告，四号货栈即日起暂停收货。',
            scheduled_time: null,
          },
          expires_time: null,
        },
        // Case C: casual personal word-of-mouth with contact_ids -> untouched!
        {
          op: 'spawn',
          id: 'p_casual_tip',
          stage: 'brewing',
          topic_label: '茶馆闲聊风声',
          entity_ids: ['npc_clerk'],
          place_ids: ['harbor'],
          org_ids: ['org_council'],
          secret_truth: '陈文书顺口提醒码头最近加班严重。',
          circle_scoped: {
            medium: '熟人口信',
            headline: '码头这周夜班排得很满',
            summary: '陈文书私下抱怨这几天单据核对到深夜。',
            access: { contact_ids: ['npc_clerk'] },
          },
          public_open: null,
          expires_time: null,
        },
      ],
      agendas: [],
    };

    const res = filterLivingWorldOutput(raw, index, pack, state, T(1, 18, 0), null, {
      playerId: 'rt.player.lin',
      mode: 'tick',
      startTick: T(1, 8, 0),
    });
    const byId = new Map(res.ops.filter((o) => o.kind === 'upsert_pulse').map((o) => [o.pulse.id, o.pulse]));

    // Case A rebound to orgIds, contactIds cleared -> player who only knows npc_clerk CANNOT read it!
    const pRebind = byId.get('p_memo_rebind')!;
    expect(pRebind.circleScoped).not.toBeNull();
    expect(pRebind.circleScoped!.access.orgIds).toEqual(['org_council']);
    expect(pRebind.circleScoped!.access.contactIds).toEqual([]);
    const nonMemberAccess = computePlayerAccess(index, 'rt.player.lin', makeProfile(), 'rt.player.lin', state);
    expect(evaluateCircleAccess(pRebind.circleScoped, nonMemberAccess, index, 'rt.player.lin').allowed).toBe(false);

    // Once player actually joins org_council, access IS granted via org!
    applyRecord(state, makeRec({
      kind: 'world_event',
      factsSetOrUnset: [{ op: 'set', entity_id: 'org_council', predicate: 'members', value: ['rt.player.lin'] }],
    }));
    const memberIdx = new WorldIndex(pack, state);
    const memberAccess = computePlayerAccess(memberIdx, 'rt.player.lin', makeProfile(), 'rt.player.lin', state);
    const memberRes = evaluateCircleAccess(pRebind.circleScoped, memberAccess, memberIdx, 'rt.player.lin');
    expect(memberRes.allowed).toBe(true);
    expect(memberRes.reasonKind).toBe('org');

    // Case B dropped circleScoped while preserving secretTruth & publicOpen
    const pDrop = byId.get('p_memo_drop')!;
    expect(pDrop.circleScoped).toBeNull();
    expect(pDrop.secretTruth).toBe('某神秘财团暗中收购港区货栈。');
    expect(pDrop.publicOpen).not.toBeNull();
    expect(pDrop.publicOpen!.headline).toBe('四号货栈暂停对外装卸');

    // Case C casual tip stays contact-accessible
    const pCasual = byId.get('p_casual_tip')!;
    expect(pCasual.circleScoped).not.toBeNull();
    expect(pCasual.circleScoped!.access.contactIds).toEqual(['npc_clerk']);
    expect(evaluateCircleAccess(pCasual.circleScoped, nonMemberAccess, index, 'rt.player.lin').allowed).toBe(true);
  });

  it('Item #4-core: intercepts premature expire on followed pulses while allowing expiry after deadline or M17 block', () => {
    const pack = buildM18Pack();
    const { state, index } = makeWorld(pack);
    const nowTick = T(2, 12, 0);

    const existingReduced = {
      pulses: [
        // Followed, future expiresTick -> MUST be protected!
        makePulse({ id: 'p_followed_alive', topicLabel: '港务招标线索', expiresTick: T(5, 12, 0) }),
        // Followed, past expiresTick -> allowed to expire!
        makePulse({ id: 'p_followed_past_exp', topicLabel: '已过期招标', expiresTick: T(2, 10, 0) }),
        // Followed, past publicOpen.scheduledTick -> allowed to expire!
        makePulse({
          id: 'p_followed_past_sched',
          topicLabel: '已过时拍卖会',
          expiresTick: T(5, 12, 0),
          publicOpen: {
            medium: '码头告示',
            publicBasis: '告示栏张贴',
            headline: '码头拍卖会',
            summary: '上午十点开拍',
            scheduledTick: T(2, 10, 0),
          },
        }),
        // Followed, but blocked by avoidedScopes -> M17 block archives it anyway!
        makePulse({ id: 'p_followed_m17_blocked', topicLabel: '地下赌局邀约', expiresTick: T(6, 12, 0) }),
        // Unfollowed, future expiresTick -> normal expire allowed!
        makePulse({ id: 'p_unfollowed', topicLabel: '普通街巷传闻', expiresTick: T(5, 12, 0) }),
      ],
      archivedPulses: [],
      agendas: [],
      lastTick: T(1, 20, 0),
      activeBatchIds: new Set(['b1']),
      revision: 'rev_follow',
    };

    const makeExpireRaw = (id: string) => ({
      op: 'expire' as const,
      id,
      stage: 'archived' as const,
      topic_label: id,
      entity_ids: [],
      place_ids: [],
      secret_truth: 'expire attempt',
      circle_scoped: null,
      public_open: null,
      expires_time: null,
    });

    const raw: RawLivingWorldOutput = {
      pulses: [
        makeExpireRaw('p_followed_alive'),
        makeExpireRaw('p_followed_past_exp'),
        makeExpireRaw('p_followed_past_sched'),
        makeExpireRaw('p_followed_m17_blocked'),
        makeExpireRaw('p_unfollowed'),
      ],
      agendas: [],
    };

    const res = filterLivingWorldOutput(raw, index, pack, state, nowTick, existingReduced, {
      mode: 'tick',
      startTick: T(1, 8, 0),
      avoidedScopes: ['storyline:p_followed_m17_blocked'],
      followedIds: new Set(['p_followed_alive', 'p_followed_past_exp', 'p_followed_past_sched', 'p_followed_m17_blocked']),
    });

    const archivedIds = res.ops.filter((o) => o.kind === 'archive_pulse').map((o) => o.pulseId);
    expect(archivedIds).not.toContain('p_followed_alive');
    expect(res.dropped).toContain('followed_expire_blocked:p_followed_alive');

    expect(archivedIds).toContain('p_followed_past_exp');
    expect(archivedIds).toContain('p_followed_past_sched');
    expect(archivedIds).toContain('p_followed_m17_blocked');
    expect(archivedIds).toContain('p_unfollowed');
    expect(res.dropped).not.toContain('followed_expire_blocked:p_followed_m17_blocked');
  });
});
