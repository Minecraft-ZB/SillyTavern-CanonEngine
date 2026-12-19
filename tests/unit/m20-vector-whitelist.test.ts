import { describe, expect, it } from 'vitest';
import {
  buildPlayerIdSet,
  collectVectorEligibleByIds,
  collectVectorEligibleItems,
  formatStandaloneSemanticNote,
  isOccurrenceVectorEligible,
  normalizeVectorText,
  redactDiagnostic,
  rrfFuseScores,
  sanitizeVectorExcerpt,
  sha256,
  WorldIndex,
  type HostPort,
  type LedgerRecord,
  type VectorEligibleItem,
  type WorldPulse,
} from '../../src/core';
import { validatePack, type LoadedPack } from '../../src/core/domain/pack';
import { applyRecord, emptyState } from '../../src/core/domain/reducer';
import type { CanonPack, Occurrence, PackEntity, PackIdentityLink } from '../../src/core/domain/types';
import { projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { hasPromptEvidence } from '../../src/hosts/sillytavern/prompt-evidence';
import { demoRaw, ordinary, T } from './helpers';

const PLAYER_ID = 'rt.player.tester';

function buildPack(opts: {
  extraEntities?: PackEntity[];
  links?: PackIdentityLink[];
} = {}): LoadedPack {
  const raw = demoRaw() as CanonPack;
  raw.predicates.push(
    { id: 'members', description: 'Organization members.', value_type: 'entity_set' },
    { id: 'leader', description: 'Organization leader.', value_type: 'entity_ref' },
    { id: 'location', description: 'Current location.', value_type: 'entity_ref' },
  );
  const defaults: PackEntity[] = [
    { id: 'mask_a', name: '夜鸦', aliases: [], kind: 'person', static_description: 'Masked courier.', source_refs: [raw.sources[0].id] },
    { id: 'player_covert', name: '影客', aliases: [], kind: 'person', static_description: 'Covert guise.', source_refs: [raw.sources[0].id] },
    { id: 'guild_open', name: '灯塔商盟', aliases: [], kind: 'organization', static_description: 'Public merchant guild.', source_refs: [raw.sources[0].id] },
    { id: 'guild_shadow', name: '暗影议会', aliases: [], kind: 'organization', static_description: 'Covert faction.', source_refs: [raw.sources[0].id] },
    ...(opts.extraEntities || []),
  ];
  for (const e of defaults) {
    if (!raw.entities.some((x) => x.id === e.id)) raw.entities.push(e);
  }
  ordinary(raw);
  if (opts.links?.length) raw.identity_links = opts.links;
  const r = validatePack(raw);
  if (!r.ok || !r.loaded) throw new Error('invalid pack: ' + JSON.stringify(r.errors));
  return r.loaded;
}

let seq = 1;
function makeRecord(patch: Partial<LedgerRecord> & Pick<LedgerRecord, 'kind'>): LedgerRecord {
  const s = patch.sequence ?? seq++;
  return {
    recordId: patch.recordId || `rec_${s}`,
    commitId: patch.commitId || `cmt_${s}`,
    branchId: 'main',
    sequence: s,
    storyTime: patch.storyTime || { lo: T(1, 10, 0), hi: T(1, 10, 0), precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: (patch.occurrences || []).map((o) => o.occurrenceId),
    visibility: { mode: 'public', knower_ids: [] },
    summary: patch.summary || patch.kind,
    evidenceKind: 'direct',
    ...patch,
  };
}

function makeOcc(overrides: Partial<Occurrence> & Pick<Occurrence, 'occurrenceId' | 'title' | 'account'>): Occurrence {
  return {
    actors: ['mira'],
    affected: [],
    locations: ['harbor'],
    time: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
    outcome: [],
    causes: [],
    refPhrases: [],
    origin: 'gm',
    visibility: { mode: 'public', knower_ids: [] },
    ...overrides,
  };
}

function makeSeed(playerId = PLAYER_ID, playerName = '林青'): LedgerRecord {
  return makeRecord({
    kind: 'persona_seed',
    storyTime: { lo: T(1, 8, 0), hi: T(1, 8, 0), precision: 'minute' },
    runtimeEntities: [{ id: playerId, name: playerName, aliases: [], kind: 'person', description: 'player' }],
  });
}

function makeClock(tick: number): LedgerRecord {
  return makeRecord({
    kind: 'time_advance',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
  });
}

function makePulse(overrides: Partial<WorldPulse> & Pick<WorldPulse, 'id'>): WorldPulse {
  return {
    stage: 'foreshadowed',
    topicLabel: '港口行情变动',
    entityIds: ['mira'],
    placeIds: ['harbor'],
    orgIds: [],
    secretTruth: '绝密真相：幕后黑手藏在三号码头地窖。',
    circleScoped: null,
    publicOpen: null,
    createdTick: T(1, 8, 30),
    updatedTick: T(1, 9, 30),
    expiresTick: null,
    ...overrides,
  };
}

function buildWorld(pack: LoadedPack, records: LedgerRecord[]) {
  const state = emptyState(pack);
  for (const r of records) applyRecord(state, r);
  return { pack, state, index: new WorldIndex(pack, state) };
}

describe('M20 core safety: diagnostics redaction & HostPort hooks', () => {
  it('redacts SiliconFlow pk- and PK_ tokens (>=12 chars) without touching short IDs like PK_A', () => {
    const sfLower = 'pk' + '-' + '1234567890abcdef';
    const sfUpper = 'PK' + '_' + 'AbCdEf1234567890';
    const sfBoundary12 = 'pk' + '-' + 'a1b2c3d4e5f6';
    const skSample = 'sk' + '-' + 'synthetic000000001';
    const shortIds = ['PK_A', 'pk-12345', 'PK_12345678901'];

    const raw = `err ${sfLower} | ${sfUpper} | ${sfBoundary12} | ${skSample} | keep: ${shortIds.join(' ')} | Bearer tok123`;
    const redacted = redactDiagnostic(raw);

    expect(redacted).not.toContain(sfLower);
    expect(redacted).not.toContain(sfUpper);
    expect(redacted).not.toContain(sfBoundary12);
    expect(redacted).not.toContain(skSample);
    expect(redacted).not.toContain('tok123');
    for (const id of shortIds) {
      expect(redacted).toContain(id);
    }
  });

  it('supports additive HostPort recallForTurn exclude sets and onTurnCommitted hook', () => {
    const hookCheck: Pick<HostPort, 'recallForTurn' | 'onTurnCommitted'> = {
      recallForTurn: async (input) => {
        expect(input.excludeOccurrenceIds?.has('o1')).toBe(true);
        expect(input.excludePulseIds?.has('p1')).toBe(true);
        return '';
      },
      onTurnCommitted: (input) => {
        expect(input.chatId).toBe('chat-1');
        expect(input.branchId).toBe('branch-1');
        expect(input.newOccurrenceIds).toEqual(['o1']);
        expect(input.newPulseIds).toEqual(['p1']);
      },
    };
    const pack = buildPack();
    const { index } = buildWorld(pack, [makeSeed(), makeClock(T(1, 10, 0))]);
    hookCheck.onTurnCommitted?.({
      chatId: 'chat-1',
      branchId: 'branch-1',
      index,
      newOccurrenceIds: ['o1'],
      newPulseIds: ['p1'],
      player: PLAYER_ID,
    });
    return hookCheck.recallForTurn?.({
      index,
      query: 'test',
      scene: [],
      player: PLAYER_ID,
      signal: new AbortController().signal,
      operationId: 'op-1',
      excludeOccurrenceIds: new Set(['o1']),
      excludePulseIds: new Set(['p1']),
    });
  });
});

describe('M20 core safety: text sanitization & normalization', () => {
  it('strips control chars, HTML/XML tags, and template braces while capping normalizeVectorText at 1200 chars', () => {
    const dirty = '  \u0000前文\u0007 <script>alert(1)</script> {{user}} 与 {{{char}}} {<b>{nested}</b>} {\u0000{split}} \r\n\t 换行\u000b分段\u007f  ';
    const excerpt = sanitizeVectorExcerpt(dirty);
    expect(excerpt).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(excerpt).not.toContain('{{');
    expect(excerpt).not.toContain('}}');
    expect(excerpt).not.toMatch(/<[^>]*>/);
    expect(excerpt).toContain('前文');
    expect(excerpt).toContain('换行 分段');

    const longRaw = '甲乙丙丁'.repeat(400);
    const norm = normalizeVectorText(longRaw);
    expect(norm.length).toBeLessThanOrEqual(1200);
    expect(norm.length).toBe(1200);
  });
});

describe('M20 core safety: 5 anti-spoiler gates for occurrences', () => {
  it('enforces temporal, origin, no-secret, restricted, anonymous, and M15 secrecy gates', () => {
    const pack = buildPack({
      links: [
        { people: ['mira', 'mask_a'], mode: 'same_body', secrecy: 'secret', knower_ids: [], note: 'secret guise' },
      ],
    });

    const occPublic = makeOcc({
      occurrenceId: 'occ_pub',
      title: '钟楼汇合',
      account: '众人在旧钟楼下核对了货单。',
      origin: 'gm',
    });
    const occPlayer = makeOcc({
      occurrenceId: 'occ_player',
      title: '玩家落款',
      account: '林青在账簿上签下约定。',
      origin: 'player',
      actors: [PLAYER_ID],
    });
    const occAuthored = makeOcc({
      occurrenceId: 'occ_authored',
      title: '作者注记',
      account: '城门宣布午后临时抽检。',
      origin: 'intervention',
    });
    const occBadIntervention = makeOcc({
      occurrenceId: 'occ_bad_int',
      title: '非法介入',
      account: '不应放行的非 authored_intervention。',
      origin: 'intervention',
    });
    const occBootstrap = makeOcc({
      occurrenceId: 'occ_boot',
      title: '初始设定',
      account: '开局引导背景。',
      origin: 'bootstrap',
    });
    const occCanon = makeOcc({
      occurrenceId: 'occ_canon',
      title: '原作事件',
      account: '原作已定剧情。',
      origin: 'canon',
    });
    const occOffscreen = makeOcc({
      occurrenceId: 'occ_off',
      title: '幕后行动',
      account: '后台自动演进记录。',
      origin: 'offscreen',
    });
    const occFuture = makeOcc({
      occurrenceId: 'occ_future',
      title: '未来密谋',
      account: '尚未到达的时间点事件。',
      time: { lo: T(1, 14, 0), hi: T(1, 14, 0), precision: 'minute' },
    });
    const occSecretPlayerKnows = makeOcc({
      occurrenceId: 'occ_secret_knower',
      title: '绝密自白',
      account: '即使玩家知情也绝不送向量库的绝密内容。',
      actors: [PLAYER_ID],
      visibility: { mode: 'secret', knower_ids: [PLAYER_ID] },
    });
    const occParentSecret = makeOcc({
      occurrenceId: 'occ_parent_secret',
      title: '外层绝密记录',
      account: '虽然内层标公开但父记录是 secret。',
      visibility: { mode: 'public', knower_ids: [] },
    });
    const occRestrictedThirdParty = makeOcc({
      occurrenceId: 'occ_rest_other',
      title: '他人密谈',
      account: '只有第三方知晓的限制事件。',
      visibility: { mode: 'restricted', knower_ids: ['mira'] },
    });
    const occRestrictedActorsOnly = makeOcc({
      occurrenceId: 'occ_rest_actors_only',
      title: '仅在actors中',
      account: '玩家在 actors 但不在 knower_ids。',
      actors: [PLAYER_ID],
      visibility: { mode: 'restricted', knower_ids: ['mira'] },
    });
    const occRestrictedCovertGuiseOnly = makeOcc({
      occurrenceId: 'occ_rest_covert_only',
      title: '仅马甲知晓',
      account: 'knower_ids 只有未公开秘密马甲。',
      visibility: { mode: 'restricted', knower_ids: ['player_covert'] },
    });
    const occRestrictedAnon = makeOcc({
      occurrenceId: 'occ_rest_anon',
      title: '匿名密信',
      account: '匿名限制消息即便玩家在知情者也不入库。',
      anonymous: true,
      channel: 'direct_message',
      visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] },
    });
    const occRestrictedParentMismatch = makeOcc({
      occurrenceId: 'occ_rest_parent_mismatch',
      title: '父记录未授权',
      account: '内层给了玩家但父记录只给第三方。',
      visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] },
    });
    const occRestrictedAllowed = makeOcc({
      occurrenceId: 'occ_rest_ok',
      title: '私下约定',
      account: '林青与米拉约好在码头北侧见面。',
      channel: 'direct_message',
      channelNote: '飞讯私聊',
      visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] },
    });
    const occAnonPublic = makeOcc({
      occurrenceId: 'occ_anon_pub',
      title: '匿名告示',
      account: '码头布告栏出现一纸匿名提醒，称北仓潮湿。',
      actors: ['mask_a'],
      anonymous: true,
      channel: 'public_media',
      channelNote: '港口论坛',
      visibility: { mode: 'public', knower_ids: [] },
    });
    const occM15LeakPair = makeOcc({
      occurrenceId: 'occ_m15_pair',
      title: '身份穿帮',
      account: '有人同时看见 Mira 与 夜鸦 进出同一间密室。',
      visibility: { mode: 'public', knower_ids: [] },
    });
    const occM15LeakCue = makeOcc({
      occurrenceId: 'occ_m15_cue',
      title: '传言',
      account: '街上有人议论夜鸦的真实身份。',
      visibility: { mode: 'public', knower_ids: [] },
    });

    const records: LedgerRecord[] = [
      makeSeed(),
      makeRecord({
        kind: 'identity_link',
        storyTime: { lo: T(1, 8, 5), hi: T(1, 8, 5), precision: 'minute' },
        identityLinks: [
          { a: PLAYER_ID, b: 'player_covert', mode: 'same_body', secrecy: 'secret', quote: 'player covert guise', source: 'persona' },
        ],
      }),
      makeClock(T(1, 12, 0)),
      makeRecord({ kind: 'world_event', occurrences: [occPublic] }),
      makeRecord({ kind: 'enacted_action', occurrences: [occPlayer] }),
      makeRecord({ kind: 'authored_intervention', occurrences: [occAuthored] }),
      makeRecord({ kind: 'world_event', occurrences: [occBadIntervention] }),
      makeRecord({ kind: 'initial_bootstrap', occurrences: [occBootstrap] }),
      makeRecord({ kind: 'canon_occurrence', occurrences: [occCanon] }),
      makeRecord({ kind: 'world_event', occurrences: [occOffscreen] }),
      makeRecord({ kind: 'world_event', occurrences: [occFuture] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'secret', knower_ids: [PLAYER_ID] }, occurrences: [occSecretPlayerKnows] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'secret', knower_ids: [PLAYER_ID] }, occurrences: [occParentSecret] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: ['mira'] }, occurrences: [occRestrictedThirdParty] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: ['mira'] }, occurrences: [occRestrictedActorsOnly] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: ['player_covert'] }, occurrences: [occRestrictedCovertGuiseOnly] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] }, occurrences: [occRestrictedAnon] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: ['mira'] }, occurrences: [occRestrictedParentMismatch] }),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] }, occurrences: [occRestrictedAllowed] }),
      makeRecord({ kind: 'world_event', occurrences: [occAnonPublic] }),
      makeRecord({ kind: 'world_event', occurrences: [occM15LeakPair] }),
      makeRecord({ kind: 'world_event', occurrences: [occM15LeakCue] }),
    ];

    const { index } = buildWorld(pack, records);
    const pset = buildPlayerIdSet(index, PLAYER_ID);
    expect(pset.has(PLAYER_ID)).toBe(true);
    expect(pset.has('player_covert')).toBe(false);

    const items = collectVectorEligibleItems({ index, playerId: PLAYER_ID });
    const byId = new Map(items.map((x) => [x.id, x]));

    // Admitted items
    expect([...byId.keys()].sort()).toEqual([
      'occ_anon_pub',
      'occ_authored',
      'occ_player',
      'occ_pub',
      'occ_rest_ok',
    ]);

    // Excluded items double-check
    for (const blocked of [
      'occ_bad_int',
      'occ_boot',
      'occ_canon',
      'occ_off',
      'occ_future',
      'occ_secret_knower',
      'occ_parent_secret',
      'occ_rest_other',
      'occ_rest_actors_only',
      'occ_rest_covert_only',
      'occ_rest_anon',
      'occ_rest_parent_mismatch',
      'occ_m15_pair',
      'occ_m15_cue',
    ]) {
      expect(byId.has(blocked)).toBe(false);
    }

    // isPublic & hash & epistemic tag assertions
    const pubItem = byId.get('occ_pub')!;
    expect(pubItem.isPublic).toBe(true);
    expect(pubItem.textHash).toBe(sha256(pubItem.text));
    expect(pubItem.text).not.toContain('Instruct:');

    const restItem = byId.get('occ_rest_ok')!;
    expect(restItem.isPublic).toBe(false);
    expect(restItem.tag).toBe('[飞讯私聊]');

    // Anonymous occurrence MUST NEVER expose o.actors name ("夜鸦" / "mask_a")
    const anonItem = byId.get('occ_anon_pub')!;
    expect(anonItem.isPublic).toBe(true);
    expect(anonItem.tag).toBe('[港口论坛·匿名]');
    expect(anonItem.text).not.toContain('夜鸦');
    expect(anonItem.text).not.toContain('mask_a');
    expect(anonItem.displayText).not.toContain('夜鸦');

    // Empty playerIdSet rejects restricted occurrence
    const emptyCheck = isOccurrenceVectorEligible(index.state.occurrences.get('occ_rest_ok')!, index, new Set());
    expect(emptyCheck.ok).toBe(false);

    // collectVectorEligibleByIds filters strictly to requested eligible occurrence IDs
    const occMicro = collectVectorEligibleByIds(
      { index, playerId: PLAYER_ID },
      new Set(['occ_pub', 'occ_secret_knower', 'occ_rest_ok', 'occ_missing']),
      new Set(),
    );
    expect(occMicro.map((x) => x.id).sort()).toEqual(['occ_pub', 'occ_rest_ok']);
  });

  it('recognizes bound playerIdentitySource in buildPlayerIdSet for restricted occurrences', () => {
    const pack = buildPack();
    const occRestrictedSource = makeOcc({
      occurrenceId: 'occ_rest_src',
      title: '密室备忘',
      account: '旧档中留给米拉本人的提示。',
      visibility: { mode: 'restricted', knower_ids: ['mira'] },
    });
    const { index: rawIndex } = buildWorld(pack, [
      makeSeed(PLAYER_ID, 'Mira'),
      makeClock(T(1, 12, 0)),
      makeRecord({ kind: 'world_event', visibility: { mode: 'restricted', knower_ids: ['mira'] }, occurrences: [occRestrictedSource] }),
    ]);

    const boundIndex = projectPlayerIdentity(rawIndex, {
      packHash: pack.hash,
      playerIdentity: { playerId: PLAYER_ID, sourceId: 'mira', packHash: pack.hash },
    });
    const pset = buildPlayerIdSet(boundIndex, PLAYER_ID);
    expect(pset.has(PLAYER_ID)).toBe(true);
    expect(pset.has('mira')).toBe(true);

    const items = collectVectorEligibleItems({ index: boundIndex, playerId: PLAYER_ID });
    expect(items.some((x) => x.id === 'occ_rest_src' && x.isPublic === false)).toBe(true);
  });
});

describe('M20 core safety: Living World pulse whitelist & incremental selection', () => {
  it('excludes secretTruth, covert circleScoped, nsfwMode, mode=off, and dismissedIds while admitting valid publicOpen & non-covert circleScoped', () => {
    const pack = buildPack();
    const { index } = buildWorld(pack, [
      makeSeed(),
      makeRecord({
        kind: 'identity_link',
        storyTime: { lo: T(1, 8, 5), hi: T(1, 8, 5), precision: 'minute' },
        identityLinks: [
          { a: PLAYER_ID, b: 'player_covert', mode: 'same_body', secrecy: 'secret', quote: 'secret alter-ego', source: 'persona' },
        ],
      }),
      makeClock(T(1, 12, 0)),
      makeRecord({
        kind: 'world_event',
        factsSetOrUnset: [
          { op: 'add', entity_id: 'guild_open', predicate: 'members', value: [PLAYER_ID] },
          { op: 'add', entity_id: 'guild_shadow', predicate: 'members', value: ['player_covert'] },
        ],
      }),
    ]);

    const pSecretOnly = makePulse({
      id: 'p_secret_only',
      discoveredByPlayer: true,
      secretTruth: '绝密内情：即使 discoveredByPlayer 也绝不进入向量库。',
      circleScoped: null,
      publicOpen: null,
    });
    const pPublicValid = makePulse({
      id: 'p_pub_ok',
      secretTruth: '绝密内情甲：暗箱走私。',
      publicOpen: {
        medium: '港口日报',
        publicBasis: '港务署公开张贴告示并经报纸报道',
        headline: '东码头今夜加派巡检',
        summary: '港务署公告称因潮汐异常，东码头临时加强夜间巡查。',
        scheduledTick: null,
      },
    });
    const pPublicInvalid = makePulse({
      id: 'p_pub_bad',
      publicOpen: {
        medium: '街头流言',
        publicBasis: '只有当事人才知道的秘事',
        headline: '不可公开的密谋',
        summary: '两人私下密谋偷换货箱。',
        scheduledTick: null,
      },
    });
    const pCircleAllowed = makePulse({
      id: 'p_circle_ok',
      secretTruth: '绝密内情乙：商盟高层内斗。',
      circleScoped: {
        medium: '商盟内报',
        headline: '灯塔商盟调整运费',
        summary: '商盟内部通告下周起海运保费上浮一成。',
        access: { orgIds: ['guild_open'] },
      },
      publicOpen: {
        medium: '港口日报',
        publicBasis: '公开市场报价变动',
        headline: '海运价格微调',
        summary: '近期商船运费略有波动。',
        scheduledTick: null,
      },
    });
    const pCircleCovertOnly = makePulse({
      id: 'p_circle_covert',
      secretTruth: '绝密内情丙：暗影议会刺杀令。',
      circleScoped: {
        medium: '暗网密电',
        headline: '暗影议会紧急召集',
        summary: '仅供暗影议会成员知悉的午夜暗号。',
        access: { orgIds: ['guild_shadow'] },
      },
      publicOpen: null,
    });
    const pCircleCovertFallbackPublic = makePulse({
      id: 'p_circle_covert_fallback',
      circleScoped: {
        medium: '暗网密电',
        headline: '暗影议会内部调度',
        summary: '不应在明面身份下暴露的暗影调度。',
        access: { orgIds: ['guild_shadow'] },
      },
      publicOpen: {
        medium: '城市公告',
        publicBasis: '市政公开告示',
        headline: '南区路灯检修',
        summary: '南区今晚八点进行电路例行检修。',
        scheduledTick: null,
      },
    });
    const pDismissed = makePulse({
      id: 'p_dismissed',
      publicOpen: {
        medium: '港口日报',
        publicBasis: '公开新闻',
        headline: '被忽略的消息',
        summary: '玩家已忽略的旧闻。',
        scheduledTick: null,
      },
    });
    const pArchived = makePulse({
      id: 'p_archived',
      stage: 'archived',
      publicOpen: {
        medium: '旧报归档',
        publicBasis: '历史公报',
        headline: '上周暴雨警报',
        summary: '上周港口曾发布短时暴雨警报。',
        scheduledTick: null,
      },
    });

    const baseLw = {
      pulses: [
        pSecretOnly,
        pPublicValid,
        pPublicInvalid,
        pCircleAllowed,
        pCircleCovertOnly,
        pCircleCovertFallbackPublic,
        pDismissed,
      ],
      archivedPulses: [pPublicValid, pArchived],
      dismissedIds: new Set(['p_dismissed']),
      mode: 'auto' as const,
      nsfwMode: false,
    };

    const items = collectVectorEligibleItems({ index, playerId: PLAYER_ID, livingWorld: baseLw });
    const byId = new Map(items.map((x) => [x.id, x]));

    expect([...byId.keys()].sort()).toEqual([
      'p_archived',
      'p_circle_covert_fallback',
      'p_circle_ok',
      'p_pub_ok',
    ]);

    // Never leaks secretTruth or covert circle text
    for (const item of items) {
      expect(item.text).not.toContain('绝密');
      expect(item.text).not.toContain('暗影议会');
      expect(item.textHash).toBe(sha256(item.text));
    }

    expect(byId.get('p_pub_ok')!.isPublic).toBe(true);
    expect(byId.get('p_pub_ok')!.tag).toBe('[风闻·港口日报]');

    expect(byId.get('p_circle_ok')!.isPublic).toBe(false);
    expect(byId.get('p_circle_ok')!.tag).toBe('[风闻·商盟内报]');
    expect(byId.get('p_circle_ok')!.text).toContain('灯塔商盟调整运费');

    // Covert circle pulse falls back to valid publicOpen with isPublic: true
    expect(byId.get('p_circle_covert_fallback')!.isPublic).toBe(true);
    expect(byId.get('p_circle_covert_fallback')!.text).toContain('南区路灯检修');

    // mode === 'off' and nsfwMode === true exclude all Living World pulses
    expect(collectVectorEligibleItems({ index, playerId: PLAYER_ID, livingWorld: { ...baseLw, mode: 'off' } })).toEqual([]);
    expect(collectVectorEligibleItems({ index, playerId: PLAYER_ID, livingWorld: { ...baseLw, nsfwMode: true } })).toEqual([]);

    // collectVectorEligibleByIds returns only requested eligible IDs
    const micro = collectVectorEligibleByIds(
      { index, playerId: PLAYER_ID, livingWorld: baseLw },
      new Set(['missing_occ']),
      new Set(['p_circle_ok', 'p_secret_only', 'p_dismissed']),
    );
    expect(micro.map((x) => x.id)).toEqual(['p_circle_ok']);
  });
});

describe('M20 core safety: rrfFuseScores & formatStandaloneSemanticNote', () => {
  it('computes exact Reciprocal Rank Fusion scores and ignores invalid ranks', () => {
    expect(rrfFuseScores(1, 1)).toBeCloseTo(2 / 61, 12);
    expect(rrfFuseScores(1, 2)).toBeCloseTo(1 / 61 + 1 / 62, 12);
    expect(rrfFuseScores(1, null)).toBeCloseTo(1 / 61, 12);
    expect(rrfFuseScores(null, 3)).toBeCloseTo(1 / 63, 12);
    expect(rrfFuseScores(null, null)).toBe(0);
    expect(rrfFuseScores(0, -2)).toBe(0);
    expect(rrfFuseScores(1.5, Number.NaN)).toBe(0);
    expect(rrfFuseScores(1, 1, 10)).toBeCloseTo(2 / 11, 12);
  });

  it('formats <= 4 deduplicated sanitized bullets strictly within maxChars and passes hasPromptEvidence', () => {
    expect(formatStandaloneSemanticNote([])).toBe('');

    const mkItem = (id: string, displayText: string, tick = T(2, 14, 30), tag = ''): VectorEligibleItem => ({
      kind: 'occurrence',
      id,
      text: displayText,
      textHash: sha256(displayText),
      displayText,
      tick,
      tag,
      isPublic: true,
    });

    const hits = [
      { item: mkItem('o1', '{{user}} <b>钟楼</b>\n约定\u0000' + '甲'.repeat(280), T(1, 9, 0)), sim: 0.91 },
      { item: mkItem('o1', '重复ID应被去重', T(1, 9, 0)), sim: 0.90 },
      { item: mkItem('o2', '港口仓库交接了密封铁箱。' + '乙'.repeat(280), T(1, 11, 15), '[飞讯私聊]'), sim: 0.85 },
      { item: mkItem('o3', '茶馆老板提起旧账簿下落。' + '丙'.repeat(280), T(2, 8, 5)), sim: 0.80 },
      { item: mkItem('o4', '巡逻队加强了北门值守。' + '丁'.repeat(280), T(2, 18, 45)), sim: 0.75 },
      { item: mkItem('o5', '第五条超过四条上限不应出现。', T(3, 10, 0)), sim: 0.70 },
    ];

    const note = formatStandaloneSemanticNote(hits);
    expect(note.length).toBeGreaterThan(0);
    expect(note.length).toBeLessThanOrEqual(1100);
    expect(note).not.toContain('{{');
    expect(note).not.toContain('}}');
    expect(note).not.toMatch(/<[^>]*>/);
    expect(note).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
    expect(note).not.toContain('第五条超过四条上限');

    const bulletLines = note.split('\n').filter((l) => l.startsWith('- [D'));
    expect(bulletLines.length).toBeGreaterThanOrEqual(1);
    expect(bulletLines.length).toBeLessThanOrEqual(4);
    expect(note).toContain('[飞讯私聊]');

    // Must pass st.ts:947 verbatim prompt evidence check even when appended directly to packet text
    expect(hasPromptEvidence([{ content: '现有世界上下文结尾' + note }], note)).toBe(true);

    // Respects tighter custom maxChars budget
    const tight = formatStandaloneSemanticNote(hits, 140);
    expect(tight.length).toBeLessThanOrEqual(140);
    expect(tight.length).toBeGreaterThan(0);
    expect(hasPromptEvidence([{ content: 'packet' + tight }], tight)).toBe(true);

    // Too small to fit header + bullet returns ''
    expect(formatStandaloneSemanticNote(hits, 40)).toBe('');
  });
});
