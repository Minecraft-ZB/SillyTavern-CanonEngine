import { describe, expect, it } from 'vitest';
import {
  CanonEngine,
  buildBootstrap,
  canonicalEntityId,
  packedEntityId,
  projectCanonicalEntities,
  reduce,
  resolveUpdatedPlayerIdentity,
  validatePackText,
  WorldIndex,
  type CanonPack,
  type HostPort,
  type LedgerRecord,
  type ModelPort,
} from '../../src/core';
import { identityCandidates, projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { relationshipMap } from '../../src/core/runtime/relationship-map';
import { natureView } from '../../src/core/runtime/views';
import type { CampaignData } from '../../src/core/runtime/types';

function makePack(opts: { merged?: boolean; extraAlias?: boolean } = {}): CanonPack {
  const shenId = packedEntityId('person', '沈知遥');
  const shenOldId = packedEntityId('person', '沈');
  const guId = packedEntityId('person', '顾言');
  const entities: CanonPack['entities'] = [
    { id: 'world', name: '港口世界', aliases: [], kind: 'world', static_description: '世界', source_refs: ['s1'] },
    {
      id: shenId,
      name: '沈知遥',
      aliases: opts.merged ? ['沈'] : [],
      kind: 'person',
      static_description: '港口督察',
      source_refs: ['s1'],
    },
    ...(!opts.merged
      ? [
          {
            id: shenOldId,
            name: '沈',
            aliases: [],
            kind: 'person' as const,
            static_description: '港口官员简称',
            source_refs: ['s1'],
          },
        ]
      : []),
    {
      id: guId,
      name: '顾言',
      aliases: opts.extraAlias ? ['小顾'] : [],
      kind: 'person',
      static_description: '港口联络员',
      source_refs: ['s1'],
    },
  ];
  return {
    schema_version: '2.0.0',
    pack_id: opts.merged ? 'pack_merged' : 'pack_split',
    pack_version: opts.merged ? '1.0.1' : '1.0.0',
    title: '港口测试世界',
    language: 'zh',
    description: '测试包',
    calendar: { system: 'relative_day', origin_label: '第 0 天', day_length_minutes: 1440, time_zone_label: '当地时间', notes: '' },
    coverage: { start: { day: -1, minute: 1439 }, end: { day: 30, minute: 1439 }, notes: '' },
    sources: [{ id: 's1', title: '测试书', locator: '#1', kind: 'primary', notes: '' }],
    predicates: [
      { id: 'exists', description: '存在', value_type: 'boolean' },
      { id: 'location', description: '位置', value_type: 'string' },
      { id: 'status', description: '状态', value_type: 'string' },
    ],
    entities,
    initial_state: {
      at: { day: -1, minute: 1439 },
      facts: [{ fact: { entity_id: 'world', predicate: 'exists', value: true }, source_refs: ['s1'], note: '' }],
    },
    arcs: [],
    events: [],
    edges: [],
    relations: [
      {
        people: [shenId, guId],
        source_refs: ['s1'],
        stages: [
          {
            from_event: null,
            bond: '长期并肩的港口搭档',
            views: [
              { who: shenId, sees: '信任对方的判断' },
              { who: guId, sees: '敬重的前辈' },
            ],
          },
        ],
      },
    ],
    sandbox: { hints: [] },
    combat: { none: '测试用' },
  };
}

function loadPack(pack: CanonPack) {
  const res = validatePackText(JSON.stringify(pack));
  expect(res.ok, res.errors.map((e) => e.message).join('; ')).toBe(true);
  return res.loaded!;
}

describe('M12 Layer 1: Canonical entity read-time projection & legacy save compatibility', () => {
  it('folds legacy merged packed IDs without mutating raw state, merges facts chronologically, preserves secret knowers, drops self-loops, and enables canon base overlay', () => {
    const mergedPack = loadPack(makePack({ merged: true }));
    const shenId = packedEntityId('person', '沈知遥');
    const shenOldId = packedEntityId('person', '沈');
    const guId = packedEntityId('person', '顾言');
    const playerId = 'rt.player.me';

    const records: LedgerRecord[] = [
      {
        recordId: 'rec_player',
        sequence: 1,
        branchId: 'b1',
        commitId: 'c0',
        kind: 'persona_seed',
        storyTime: { lo: 0, hi: 0, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'Player seed',
        evidenceKind: 'bootstrap',
        runtimeEntities: [{ id: playerId, name: '旅行者', aliases: [], kind: 'person', description: '主角' }],
      },
      {
        recordId: 'rec_1',
        sequence: 2,
        branchId: 'b1',
        commitId: 'c1',
        kind: 'world_event',
        storyTime: { lo: 100, hi: 100, precision: 'minute' },
        sourceRefs: [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', spans: [{ quote: '沈在北门' }] }],
        factsSetOrUnset: [{ op: 'set', entity_id: shenOldId, predicate: 'location', value: '北门' }],
        eventOccurrenceIds: ['occ_secret'],
        occurrences: [
          {
            occurrenceId: 'occ_secret',
            title: '密谈',
            account: '沈获知密道情报',
            time: { lo: 100, hi: 100, precision: 'minute' },
            origin: 'gm',
            actors: [shenOldId, playerId],
            affected: [guId],
            locations: [],
            outcome: [],
            causes: [],
            refPhrases: ['密谈'],
            visibility: { mode: 'secret', knower_ids: [shenOldId, shenId] },
          },
        ],
        visibility: { mode: 'secret', knower_ids: [shenOldId, shenId] },
        summary: '密谈',
        evidenceKind: 'direct',
        relations: [
          // Self-loop after merge -> must be dropped
          { people: [shenOldId, shenId], bond: '误判关联', views: [], quote: 'q0', source: 'play' },
          // Relation with player under old ID -> must map to canonical shenId
          {
            people: [playerId, shenOldId],
            bond: '初识同伴',
            views: [
              { who: shenOldId, sees: '值得留意的新人' },
              { who: shenId, sees: '行事果断' },
            ],
            quote: 'q1',
            source: 'play',
          },
          // Player also met 顾言 so both 沈知遥 and 顾言 have appeared in this story
          { people: [playerId, guId], bond: '带路联络员', views: [], quote: 'q2', source: 'play' },
        ],
      },
      {
        recordId: 'rec_2',
        sequence: 3,
        branchId: 'b1',
        commitId: 'c2',
        kind: 'world_event',
        storyTime: { lo: 200, hi: 200, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: shenId, predicate: 'location', value: '钟楼' }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: '前往钟楼',
        evidenceKind: 'direct',
      },
      {
        recordId: 'rec_3',
        sequence: 4,
        branchId: 'b1',
        commitId: 'c3',
        kind: 'world_event',
        storyTime: { lo: 150, hi: 150, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: shenOldId, predicate: 'location', value: '南街' }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: '途径南街',
        evidenceKind: 'direct',
      },
    ];

    const rawState = reduce(mergedPack, records);
    const rawIndex = new WorldIndex(mergedPack, rawState);
    // Before projection: oldId is orphaned
    expect(rawIndex.entityExists(shenOldId)).toBe(false);
    expect(rawIndex.entityName(shenOldId)).toBe(shenOldId);

    const projected = projectCanonicalEntities(rawIndex);

    // Raw state untouched
    expect(rawState.facts.has(`${shenOldId}|location`)).toBe(true);
    expect(rawState.occurrences.get('occ_secret')!.actors).toContain(shenOldId);

    // Projected index transparently resolves oldId -> shenId
    expect(canonicalEntityId(projected, shenOldId)).toBe(shenId);
    expect(projected.entityExists(shenOldId)).toBe(true);
    expect(projected.entityName(shenOldId)).toBe('沈知遥');
    expect(projected.entityKind(shenOldId)).toBe('person');

    // Facts merged chronologically: tick 100 (北门) -> tick 150 (南街) -> tick 200 (钟楼)
    const locTransitions = projected.state.facts.get(`${shenId}|location`)!;
    expect(locTransitions.map((t) => [t.tick, t.value])).toEqual([
      [100, '北门'],
      [150, '南街'],
      [200, '钟楼'],
    ]);
    expect(projected.entityState(shenId, { tick: 250 }).facts.find((f) => f.predicate === 'location')?.value).toBe('钟楼');

    // Secret occurrence preserved private knowledge under deduplicated canonical ID
    const occ = projected.state.occurrences.get('occ_secret')!;
    expect(occ.actors).toEqual([shenId, playerId]);
    expect(occ.visibility.knower_ids).toEqual([shenId]);

    // Self-loop dropped; views on player-shen relation deduplicated & merged cleanly
    expect(projected.state.relations.some((r) => r.people[0] === r.people[1])).toBe(false);
    const relNow = projected.relationNow(playerId, shenId);
    expect(relNow?.bond).toBe('初识同伴');
    expect(relNow?.views.filter((v) => v.who === shenId)).toHaveLength(1);
    expect(relNow?.views[0].sees).toContain('值得留意的新人');
    expect(relNow?.views[0].sees).toContain('行事果断');

    // Relationship map with includeCanonBase=true overlays canon base relation (沈知遥 <-> 顾言)
    const map = relationshipMap(projected, 'story', false, playerId, null, undefined, [], true);
    const canonOverlay = map.rows.find((r) => r.overlay && r.ids?.includes(shenId) && r.ids?.includes(guId));
    expect(canonOverlay).toBeDefined();
    expect(canonOverlay!.bond).toBe('长期并肩的港口搭档');
  });

  it('forwards supportingOccurrences, factKeyExists, isNameOf, and nameDenied on CanonicalIndex for legacy merged IDs', () => {
    const mergedPack = loadPack(makePack({ merged: true }));
    const shenId = packedEntityId('person', '沈知遥');
    const shenOldId = packedEntityId('person', '沈');

    const records: LedgerRecord[] = [
      {
        recordId: 'rec_fwd_1',
        sequence: 1,
        branchId: 'b1',
        commitId: 'c1',
        kind: 'world_event',
        storyTime: { lo: 60, hi: 60, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: shenOldId, predicate: 'location', value: '西码头' }],
        eventOccurrenceIds: ['occ_fwd'],
        occurrences: [
          {
            occurrenceId: 'occ_fwd',
            title: '西码头值守',
            account: '沈在西码头值守',
            time: { lo: 60, hi: 60, precision: 'minute' },
            origin: 'gm',
            actors: [shenOldId],
            affected: [],
            locations: [],
            outcome: [],
            causes: [],
            refPhrases: ['西码头值守'],
            visibility: { mode: 'public', knower_ids: [] },
          },
        ],
        visibility: { mode: 'public', knower_ids: [] },
        summary: '西码头值守',
        evidenceKind: 'direct',
        names: [
          { words: '神秘客', id: shenOldId, removed: true, quote: '并非此人', source: 'ui' },
        ],
      },
    ];

    const projected = projectCanonicalEntities(new WorldIndex(mergedPack, reduce(mergedPack, records)));
    expect(projected.supportingOccurrences(shenOldId)).toEqual(['occ_fwd']);
    expect(projected.supportingOccurrences(shenId)).toEqual(['occ_fwd']);
    expect(projected.factKeyExists(shenOldId, 'location')).toBe(true);
    expect(projected.factKeyExists(shenOldId, 'status')).toBe(false);
    expect(projected.isNameOf('沈知遥', shenOldId)).toBe(true);
    expect(projected.isNameOf('沈', shenOldId)).toBe(true);
    expect(projected.isNameOf('顾言', shenOldId)).toBe(false);
    expect(projected.nameDenied('神秘客', shenOldId)).toBe(true);
    expect(projected.nameDenied('神秘客', shenId)).toBe(true);
    expect(projected.nameDenied('沈知遥', shenOldId)).toBe(false);
  });

  it('absorbs uniquely matched rt.entity.* from empty-shell saves, removes whoOne ambiguity, deduplicates natureView, and activates canon base overlay', () => {
    const mergedPack = loadPack(makePack({ merged: true }));
    const shenId = packedEntityId('person', '沈知遥');
    const guId = packedEntityId('person', '顾言');
    const playerId = 'rt.player.me';
    const rtShen = 'rt.entity.shell001';
    const rtGu = 'rt.entity.shell002';

    const records: LedgerRecord[] = [
      {
        recordId: 'r_seed',
        sequence: 1,
        branchId: 'b1',
        commitId: 'c0',
        kind: 'persona_seed',
        storyTime: { lo: 0, hi: 0, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'seed',
        evidenceKind: 'bootstrap',
        runtimeEntities: [{ id: playerId, name: '旅行者', aliases: [], kind: 'person', description: '主角' }],
      },
      {
        recordId: 'r_rt',
        sequence: 2,
        branchId: 'b1',
        commitId: 'c1',
        kind: 'runtime_entity',
        storyTime: { lo: 10, hi: 10, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'intro',
        evidenceKind: 'direct',
        runtimeEntities: [
          { id: rtShen, name: '沈', aliases: [], kind: 'person', description: '空壳期创建的临时人物' },
          { id: rtGu, name: '顾言', aliases: [], kind: 'person', description: '空壳期联络员' },
        ],
        relations: [
          { people: [playerId, rtShen], bond: '相识', views: [], quote: 'q', source: 'play' },
          { people: [playerId, rtGu], bond: '同行', views: [], quote: 'q2', source: 'play' },
        ],
      },
    ];

    const rawIndex = new WorldIndex(mergedPack, reduce(mergedPack, records));
    // Without projection, whoOne('沈') is ambiguous (returns null)!
    expect(rawIndex.whoOne('沈', { exact: true, kind: 'person' })).toBeNull();

    const projected = projectCanonicalEntities(rawIndex);
    // After projection, ambiguity is gone and rt.entity.* is absorbed
    expect(projected.whoOne('沈', { exact: true, kind: 'person' })).toBe(shenId);
    expect(projected.whoOne('顾言', { exact: true, kind: 'person' })).toBe(guId);
    expect(projected.state.runtimeEntities.has(rtShen)).toBe(false);
    expect(projected.state.runtimeEntities.has(rtGu)).toBe(false);

    // natureView lists 沈知遥 only once (no duplicate node)
    const nv = natureView(projected, true, playerId, null);
    expect(nv.people.filter((p) => p.name === '沈知遥' || p.name === '沈')).toHaveLength(1);

    // Canon base overlay activates between 沈知遥 and 顾言!
    const map = relationshipMap(projected, 'story', false, playerId, null, undefined, [], true);
    expect(map.rows.some((r) => r.overlay && r.ids?.includes(shenId) && r.ids?.includes(guId))).toBe(true);
  });

  it('protects rt.player.* and bound playerIdentity.sourceId, keeps identityCandidates canonicalized, and migrates playerIdentity across applyPackUpdate', async () => {
    const oldPackObj = makePack({ merged: false });
    const newPackObj = makePack({ merged: true });
    const oldPack = loadPack(oldPackObj);
    const newPack = loadPack(newPackObj);
    const shenId = packedEntityId('person', '沈知遥');
    const shenOldId = packedEntityId('person', '沈');
    const playerId = 'rt.player.me';
    const protectedRt = 'rt.entity.customplayer';

    // 1. Player entity & bound custom rt.entity sourceId are strictly protected from NPC absorption
    const stateWithSameNamePlayer = reduce(newPack, [
      {
        recordId: 'r_p',
        sequence: 1,
        branchId: 'b1',
        commitId: 'c0',
        kind: 'persona_seed',
        storyTime: { lo: 0, hi: 0, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'seed',
        evidenceKind: 'bootstrap',
        runtimeEntities: [
          { id: playerId, name: '沈', aliases: [], kind: 'person', description: '玩家自己' },
          { id: protectedRt, name: '顾言', aliases: [], kind: 'person', description: '玩家自定义绑定源' },
        ],
      },
    ]);
    const protectedIdx = projectCanonicalEntities(new WorldIndex(newPack, stateWithSameNamePlayer), {
      protectedIds: [playerId, protectedRt],
    });
    expect(canonicalEntityId(protectedIdx, playerId)).toBe(playerId);
    expect(canonicalEntityId(protectedIdx, protectedRt)).toBe(protectedRt);
    expect(protectedIdx.state.runtimeEntities.has(protectedRt)).toBe(true);

    // 2. Nested CanonicalIndex -> PlayerIndex: identityCandidates(index) sees canonicalized merged person, NOT split duplicates
    const splitHistoryState = reduce(newPack, [
      {
        recordId: 'r_seed',
        sequence: 1,
        branchId: 'b1',
        commitId: 'c0',
        kind: 'persona_seed',
        storyTime: { lo: 0, hi: 0, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'seed',
        evidenceKind: 'bootstrap',
        runtimeEntities: [
          { id: playerId, name: '旅行者', aliases: [], kind: 'person', description: '主角' },
          { id: 'rt.entity.temp_shen', name: '沈', aliases: [], kind: 'person', description: '旧临时' },
        ],
      },
      {
        recordId: 'r_ev',
        sequence: 2,
        branchId: 'b1',
        commitId: 'c1',
        kind: 'world_event',
        storyTime: { lo: 20, hi: 20, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: ['occ1'],
        occurrences: [
          {
            occurrenceId: 'occ1',
            title: '港湾巡视',
            account: '沈与顾言巡视港湾',
            time: { lo: 20, hi: 20, precision: 'minute' },
            origin: 'gm',
            actors: ['rt.entity.temp_shen', packedEntityId('person', '顾言')],
            affected: [],
            locations: [],
            outcome: [],
            causes: [],
            refPhrases: [],
            visibility: { mode: 'public', knower_ids: [] },
          },
        ],
        visibility: { mode: 'public', knower_ids: [] },
        summary: '巡视',
        evidenceKind: 'direct',
      },
    ]);
    const canonIdx = projectCanonicalEntities(new WorldIndex(newPack, splitHistoryState), { protectedIds: [playerId] });
    const playerIdx = projectPlayerIdentity(canonIdx, {
      packHash: newPack.hash,
      playerIdentity: { playerId, sourceId: packedEntityId('person', '顾言'), packHash: newPack.hash },
    });
    const cands = identityCandidates(playerIdx);
    // rt.entity.temp_shen is folded into 沈知遥 so only one candidate exists with events=1!
    expect(cands.filter((c) => c.name === '沈' || c.name === '沈知遥')).toHaveLength(1);
    expect(cands.find((c) => c.id === shenId)?.events).toBe(1);

    // 3. resolveUpdatedPlayerIdentity migrates sourceId from merged oldId -> canonical shenId and refreshes packHash
    const migrated = resolveUpdatedPlayerIdentity(oldPack.hash, newPack, undefined, {
      playerId,
      sourceId: shenOldId,
      packHash: oldPack.hash,
    });
    expect(migrated).toEqual({ playerId, sourceId: shenId, packHash: newPack.hash });

    // Stale link (packHash !== oldPack.hash) stays untouched
    const stale = resolveUpdatedPlayerIdentity(oldPack.hash, newPack, undefined, {
      playerId,
      sourceId: shenOldId,
      packHash: 'other_hash',
    });
    expect(stale?.packHash).toBe('other_hash');

    // 4. Full CanonEngine.applyPackUpdate preserves migrated playerIdentity & replays cleanly with 0 errors
    let camp: CampaignData | null = {
      storageVersion: 1,
      engineVersion: '1.92.0',
      enabled: true,
      sessionId: 'sess_1',
      branchId: 'br_1',
      parentBranch: null,
      chatId: 'chat_1',
      integrity: 'i1',
      packSnapshot: oldPackObj,
      packHash: oldPack.hash,
      packVersion: oldPackObj.pack_version,
      binding: { mode: 'new', startTick: 0, startLabel: 'D0', confirmedAt: 1, examinedMessages: 0, unresolved: [], originDate: null },
      bootstrapRecords: buildBootstrap(oldPack, 0).records,
      revision: 1,
      acceptedHead: null,
      transcriptFingerprint: 'root',
      manifest: [],
      interpretations: {},
      ledgerRecords: [],
      planRevisions: [],
      activePlanId: null,
      manifests: {},
      pendingTransaction: null,
      recoveryState: { status: 'ok' },
      uiPreferences: { inspectorOpen: false, spoilers: false },
      configRevisions: [],
      manualRecords: [
        {
          afterMessageId: null,
          at: 1,
          record: {
            recordId: 'seed_p',
            kind: 'persona_seed',
            storyTime: { lo: 0, hi: 0, precision: 'minute' },
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: 'player',
            evidenceKind: 'bootstrap',
            runtimeEntities: [{ id: playerId, name: '玩家', aliases: [], kind: 'person', description: '玩家' }],
          },
        },
      ],
      playerIdentity: { playerId, sourceId: shenOldId, packHash: oldPack.hash },
    };

    const model: ModelPort = {
      async generateDraft() { throw Error('unexpected model call'); },
      async runTask() { throw Error('unexpected model call'); },
    };
    const host: HostPort = {
      chatId: () => 'chat_1',
      isGroup: () => false,
      integrity: () => 'i1',
      now: () => 100,
      readTranscript: () => [],
      getCampaign: () => camp,
      setCampaign: (c) => { camp = c; },
      save: async () => {},
      hashAssistant: (s) => s,
      publish: async () => {},
      restorePrior: async () => {},
      persona: () => ({ name: '玩家', description: '玩家' }),
      sceneTracker: undefined as unknown as HostPort['sceneTracker'],
      model,
      log: () => {},
    };

    const engine = new CanonEngine(host);
    await engine.reconcile('init', { allowModel: false });
    expect(engine.playerIdentityView()?.sourceId).toBe(shenOldId);

    await engine.applyPackUpdate(JSON.stringify(newPackObj));
    expect(camp!.packHash).toBe(newPack.hash);
    expect(camp!.playerIdentity).toEqual({ playerId, sourceId: shenId, packHash: newPack.hash });
    expect(engine.playerIdentityView()?.sourceId).toBe(shenId);
    expect(engine.current?.replay.issue).toBeNull();
  });

  it('replays pre-existing chat interpretations referencing old merged IDs with 0 needs_reeval and keeps relationshipMap & unprojectedState clean', async () => {
    const oldPackObj = makePack({ merged: false });
    const newPackObj = makePack({ merged: true });
    const oldPack = loadPack(oldPackObj);
    const shenId = packedEntityId('person', '沈知遥');
    const shenOldId = packedEntityId('person', '沈');
    const guId = packedEntityId('person', '顾言');
    const playerId = 'rt.player.me';

    const transcript = [
      { index: 0, messageId: 'm0', variantId: 'v0', contentHash: 'ch0', role: 'user' as const, name: '旅行者', text: '我和沈还有顾言在码头碰面。' },
      { index: 1, messageId: 'm1', variantId: 'v0', contentHash: 'ch1', role: 'gm' as const, name: '港口物语', text: '沈点头向你致意，顾言递来港口地图。' },
    ];
    let camp: CampaignData | null = {
      storageVersion: 1,
      engineVersion: '1.92.0',
      enabled: true,
      sessionId: 'sess_old',
      branchId: 'br_old',
      parentBranch: null,
      chatId: 'chat_old',
      integrity: 'i_old',
      packSnapshot: oldPackObj,
      packHash: oldPack.hash,
      packVersion: oldPackObj.pack_version,
      binding: { mode: 'new', startTick: 0, startLabel: 'D0', confirmedAt: 1, examinedMessages: 0, unresolved: [], originDate: null },
      bootstrapRecords: buildBootstrap(oldPack, 0).records,
      revision: 3,
      acceptedHead: 'cmt1',
      transcriptFingerprint: 'root',
      manifest: transcript.map((e) => ({ messageId: e.messageId, variantId: e.variantId, contentHash: e.contentHash, role: e.role })),
      interpretations: {
        'm0:v0:ch0': [
          {
            key: 'm0:v0:ch0',
            messageId: 'm0',
            variantId: 'v0',
            contentHash: 'ch0',
            role: 'user',
            commitId: 'cmt0',
            createdAt: 10,
            origin: 'extraction',
            records: [],
            intents: [],
            stateClaims: [],
            playerActions: [],
            dependsOn: [],
            sceneEnd: null,
            flashback: false,
            sceneEntities: [shenOldId, guId],
            offscreenBasis: [],
            warnings: [],
            configRequests: [],
            declines: [],
          },
        ],
        'm1:v0:ch1': [
          {
            key: 'm1:v0:ch1',
            messageId: 'm1',
            variantId: 'v0',
            contentHash: 'ch1',
            role: 'gm',
            commitId: 'cmt1',
            createdAt: 20,
            origin: 'engine_commit',
            records: [
              {
                recordId: 'rec_old_gm',
                kind: 'world_event',
                storyTime: { lo: 30, hi: 30, precision: 'minute' },
                sourceRefs: [{ messageId: 'm1', variantId: 'v0', contentHash: 'ch1', spans: [{ quote: '沈点头向你致意' }] }],
                factsSetOrUnset: [{ op: 'set', entity_id: shenOldId, predicate: 'location', value: '码头' }],
                eventOccurrenceIds: ['occ_meet'],
                occurrences: [
                  {
                    occurrenceId: 'occ_meet',
                    title: '码头碰面',
                    account: '沈与顾言在码头迎接玩家',
                    time: { lo: 30, hi: 30, precision: 'minute' },
                    origin: 'gm',
                    actors: [playerId, shenOldId, guId],
                    affected: [],
                    locations: [],
                    outcome: [],
                    causes: [],
                    refPhrases: ['码头碰面'],
                    visibility: { mode: 'public', knower_ids: [] },
                  },
                ],
                visibility: { mode: 'public', knower_ids: [] },
                summary: '码头碰面',
                evidenceKind: 'direct',
                relations: [
                  { people: [playerId, shenOldId], bond: '码头初识', views: [], quote: '沈点头向你致意', source: 'play' },
                  { people: [playerId, guId], bond: '地图递交者', views: [], quote: '顾言递来港口地图', source: 'play' },
                ],
              },
            ],
            intents: [],
            stateClaims: [{ entity_id: shenOldId, predicate: 'location', value: '码头', quote: '沈点头向你致意' }],
            playerActions: [],
            dependsOn: [],
            sceneEnd: { lo: 30, hi: 30, precision: 'minute' },
            flashback: false,
            sceneEntities: [shenOldId, guId],
            present: [shenOldId, guId],
            offscreenBasis: [],
            warnings: [],
            configRequests: [],
            declines: [],
          },
        ],
      },
      ledgerRecords: [],
      planRevisions: [],
      activePlanId: null,
      manifests: {},
      pendingTransaction: null,
      recoveryState: { status: 'ok' },
      uiPreferences: { inspectorOpen: false, spoilers: false },
      configRevisions: [],
      manualRecords: [
        {
          afterMessageId: null,
          at: 1,
          record: {
            recordId: 'seed_old_p',
            kind: 'persona_seed',
            storyTime: { lo: 0, hi: 0, precision: 'minute' },
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: 'player',
            evidenceKind: 'bootstrap',
            runtimeEntities: [{ id: playerId, name: '旅行者', aliases: [], kind: 'person', description: '主角' }],
          },
        },
      ],
    };

    const model: ModelPort = {
      async generateDraft() { throw Error('unexpected model call'); },
      async runTask() { throw Error('unexpected model call'); },
    };
    const host: HostPort = {
      chatId: () => 'chat_old',
      isGroup: () => false,
      integrity: () => 'i_old',
      now: () => 200,
      readTranscript: () => transcript,
      getCampaign: () => camp,
      setCampaign: (c) => { camp = c; },
      save: async () => {},
      hashAssistant: (s) => s,
      publish: async () => {},
      restorePrior: async () => {},
      persona: () => ({ name: '旅行者', description: '主角' }),
      sceneTracker: undefined as unknown as HostPort['sceneTracker'],
      model,
      log: () => {},
    };

    const engine = new CanonEngine(host);
    await engine.reconcile('init', { allowModel: false });
    expect(engine.current?.replay.issue).toBeNull();

    // Now update to the merged pack (where shenOldId no longer exists in pack.entities!)
    await engine.applyPackUpdate(JSON.stringify(newPackObj));
    expect(engine.current?.replay.issue).toBeNull();
    // Raw interpretation still preserved unmodified
    expect(camp!.interpretations['m1:v0:ch1'][0].sceneEntities).toContain(shenOldId);
    // Story relationship map with includeCanonBase=true resolves old ID to '沈知遥' (zero raw hash!) AND overlays canon base (沈知遥 <-> 顾言)
    const relMap = engine.relationshipMap('story', false, true)!;
    expect(relMap.rows.some((r) => r.a.startsWith('person_') || r.b.startsWith('person_'))).toBe(false);
    expect(relMap.rows.some((r) => !r.overlay && (r.a === '沈知遥' || r.b === '沈知遥') && r.bond === '码头初识')).toBe(true);
    expect(relMap.rows.some((r) => r.overlay && r.ids?.includes(shenId) && r.ids?.includes(guId))).toBe(true);
  });
});
