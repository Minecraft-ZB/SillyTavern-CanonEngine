import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collectVectorEligibleItems,
  WorldIndex,
  type CampaignData,
  type HostPort,
  type LedgerRecord,
  type LivingWorldMode,
  type WorldPulse,
} from '../../src/core';
import { validatePack, type LoadedPack } from '../../src/core/domain/pack';
import { applyRecord, emptyState } from '../../src/core/domain/reducer';
import type { CanonPack, Occurrence, PackEntity, PackIdentityLink } from '../../src/core/domain/types';
import { hasPromptEvidence } from '../../src/hosts/sillytavern/prompt-evidence';
import {
  DEFAULT_VECTOR_RECALL_SETTINGS,
  endpointKeyOf,
  type VectorRecallSettings,
} from '../../src/hosts/sillytavern/vector-config';
import { VectorStore } from '../../src/hosts/sillytavern/vector-store';
import {
  abortBackfillIfFenceChanged,
  buildVectorWhitelistInput,
  cancelCampaignBackfill,
  cancelVectorRecallActivity,
  clearVectorCache,
  getLastVectorTelemetry,
  inspectCampaignVectorStats,
  querySemanticCandidates,
  registerVectorRecallLeave,
  runCampaignBackfill,
  runCollabSemanticLookup,
  runStandaloneSemanticRecall,
  schedulePostCommitVectorIndex,
  subscribeVectorTelemetry,
  type BackfillProgress,
  type VectorEngineLike,
  type VectorHostLike,
  type VectorTelemetry,
} from '../../src/hosts/sillytavern/vector-recall';
import { binding, credentialLabel } from '../../src/hosts/sillytavern/live-recall';
import type { StHost } from '../../src/hosts/sillytavern/st';
import { deferred, makeEngine, tick } from './fake';
import { demoRaw, ordinary, ROOT, T } from './helpers';

const PLAYER_ID = 'rt.player.tester';
const SYNTHETIC_KEY = ['pk', 'unit', 'test', '9988776655'].join('-');

const ENABLED_SETTINGS: VectorRecallSettings = {
  ...DEFAULT_VECTOR_RECALL_SETTINGS,
  enabled: true,
  presetId: 'siliconflow_qwen3_8b',
  baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
  model: 'Qwen/Qwen3-Embedding-8B',
  dimensions: 8,
};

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
    { id: 'guild_open', name: '灯塔商盟', aliases: [], kind: 'organization', static_description: 'Public merchant guild.', source_refs: [raw.sources[0].id] },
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

let recSeq = 1;
function makeRecord(patch: Partial<LedgerRecord> & Pick<LedgerRecord, 'kind'>): LedgerRecord {
  const s = patch.sequence ?? recSeq++;
  return {
    recordId: patch.recordId || `rec_${s}`,
    commitId: patch.commitId || `cmt_${s}`,
    branchId: 'branch-1',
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

function makePulse(overrides: Partial<WorldPulse> & Pick<WorldPulse, 'id'>): WorldPulse {
  return {
    stage: 'foreshadowed',
    topicLabel: '港口传闻',
    entityIds: ['mira'],
    placeIds: ['harbor'],
    orgIds: [],
    secretTruth: '绝密底牌：三号码头藏着未登记的禁运箱。',
    circleScoped: null,
    publicOpen: null,
    createdTick: T(1, 8, 30),
    updatedTick: T(1, 9, 30),
    expiresTick: null,
    ...overrides,
  };
}

function buildWorldFixture(opts: {
  occurrences?: Occurrence[];
  pulses?: WorldPulse[];
  archivedPulses?: WorldPulse[];
  dismissedIds?: string[];
  livingWorldMode?: LivingWorldMode;
  nsfwMode?: boolean;
  branchId?: string;
  chatId?: string;
  links?: PackIdentityLink[];
} = {}) {
  const pack = buildPack({ links: opts.links });
  const state = emptyState(pack);
  applyRecord(
    state,
    makeRecord({
      kind: 'persona_seed',
      storyTime: { lo: T(1, 8, 0), hi: T(1, 8, 0), precision: 'minute' },
      runtimeEntities: [{ id: PLAYER_ID, name: '林青', aliases: [], kind: 'person', description: 'player' }],
    }),
  );
  if (opts.occurrences?.length) {
    for (const o of opts.occurrences) {
      applyRecord(
        state,
        makeRecord({
          kind: 'world_event',
          storyTime: o.time,
          visibility: o.visibility,
          occurrences: [o],
        }),
      );
    }
  }
  applyRecord(
    state,
    makeRecord({
      kind: 'time_advance',
      storyTime: { lo: T(1, 12, 0), hi: T(1, 12, 0), precision: 'minute' },
    }),
  );

  const index = new WorldIndex(pack, state);
  const mode: LivingWorldMode = opts.livingWorldMode ?? 'auto';
  const nsfwMode = opts.nsfwMode ?? false;
  const campaign = {
    branchId: opts.branchId ?? 'branch-1',
    livingWorldMode: mode,
    nsfwMode,
    livingWorld: {
      prefs: {
        followedIds: [],
        dismissedIds: opts.dismissedIds ?? [],
        lastReadTick: 0,
      },
    },
  } as unknown as CampaignData;

  let currentChatId = opts.chatId ?? 'chat-1';
  const host: VectorHostLike & { setChatId(id: string): void } = {
    chatId: () => currentChatId,
    getCampaign: () => campaign,
    setChatId(id: string) {
      currentChatId = id;
    },
  };

  const engine: VectorEngineLike = {
    campaign: () => campaign,
    livingWorldMode: () => mode,
    current: { index } as VectorEngineLike['current'],
    livingWorldRecallInput: () => {
      if (mode === 'off' || nsfwMode) return undefined;
      return {
        reduced: {
          pulses: opts.pulses ?? [],
          archivedPulses: opts.archivedPulses ?? [],
          agendas: [],
          lastTick: T(1, 12, 0),
          activeBatchIds: new Set<string>(),
          revision: '1',
        },
        access: {
          playerId: PLAYER_ID,
          activeGuiseId: null,
          knownOrgIds: new Set<string>(),
          knownPlaceIds: new Set<string>(),
          acquaintanceIds: new Set<string>(),
          allPlayerIds: new Set<string>([PLAYER_ID]),
          orgAccess: new Map(),
        } as unknown as NonNullable<ReturnType<VectorEngineLike['livingWorldRecallInput']>>['access'],
        prefs: {
          followedIds: [],
          dismissedIds: opts.dismissedIds ?? [],
          lastReadTick: 0,
        } as unknown as NonNullable<ReturnType<VectorEngineLike['livingWorldRecallInput']>>['prefs'],
        playerId: PLAYER_ID,
      };
    },
  };

  return { pack, state, index, campaign, host, engine };
}

function makeEmbedResponse(vectors: number[][]): Response {
  return new Response(
    JSON.stringify({
      data: vectors.map((embedding, index) => ({ index, embedding })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

afterEach(() => {
  cancelVectorRecallActivity();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('M20 host vector recall orchestrator', () => {
  it('Mode 1 standalone: default OFF makes 0 fetch calls and returns empty string', async () => {
    const { engine, host, index } = buildWorldFixture({
      occurrences: [makeOcc({ occurrenceId: 'occ-1', title: '码头契约', account: '船长在雾夜留下铜钥匙。' })],
    });
    const fetchSpy = vi.fn();
    const store = new VectorStore({ idbFactory: null });

    const note = await runStandaloneSemanticRecall({
      engine,
      host,
      input: {
        index,
        query: '那把钥匙究竟在哪儿？',
        scene: [],
        player: PLAYER_ID,
        signal: new AbortController().signal,
        operationId: 'op-off',
      },
      settings: DEFAULT_VECTOR_RECALL_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    expect(note).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Mode 1 standalone: returns zero-keyword semantic hit under 1100 chars, deduplicates exclusions, blocks secrets/M15 leaks, and emits telemetry', async () => {
    const { engine, host, index } = buildWorldFixture({
      links: [
        {
          people: ['mira', 'mask_a'],
          mode: 'same_body',
          secrecy: 'secret',
          knower_ids: ['mira'],
          note: 'secret guise',
        },
      ],
      occurrences: [
        makeOcc({
          occurrenceId: 'occ-ancient',
          title: '雾夜铜匣约定',
          account: '老灯塔看守人将刻有潮汐纹章的铜匣封存在石壁暗格里。',
          time: { lo: T(1, 8, 30), hi: T(1, 8, 30), precision: 'minute' },
        }),
        makeOcc({
          occurrenceId: 'occ-already-in-ctx',
          title: '刚提过的旧酒馆账单',
          account: '老板递来一张盖着红印的赊账单据。',
          time: { lo: T(1, 9, 10), hi: T(1, 9, 10), precision: 'minute' },
        }),
        makeOcc({
          occurrenceId: 'occ-secret',
          title: '暗中密谋',
          account: '绝密计划：今晚焚毁货仓。',
          visibility: { mode: 'secret', knower_ids: [PLAYER_ID] },
        }),
        makeOcc({
          occurrenceId: 'occ-m15-leak',
          title: '面具揭露',
          account: '米拉其实就是夜鸦的真身。',
          visibility: { mode: 'public', knower_ids: [] },
        }),
      ],
      pulses: [
        makePulse({
          id: 'pulse-open',
          publicOpen: {
            medium: '码头公告',
            publicBasis: '港务署公开张贴告示并经水手传颂',
            headline: '潮汐碑石夜间鸣响',
            summary: '守夜水手称潮汐石碑在涨潮前发出了低沉回声。',
            scheduledTick: null,
          },
        }),
        makePulse({
          id: 'pulse-dup',
          publicOpen: {
            medium: '酒馆闲谈',
            publicBasis: '码头酒馆公开张贴消息并经水手讨论',
            headline: '已在上下文中的旧传闻',
            summary: '水手们已经把这条风闻说过一遍。',
            scheduledTick: null,
          },
        }),
      ],
    });

    const store = new VectorStore({ idbFactory: null });
    const epKey = endpointKeyOf(ENABLED_SETTINGS.baseUrl);
    const eligible = collectVectorEligibleItems(buildVectorWhitelistInput(engine, index, PLAYER_ID));

    // Secret & M15-leaking items must not even be in the eligible whitelist.
    expect(eligible.some((x) => x.id === 'occ-secret')).toBe(false);
    expect(eligible.some((x) => x.id === 'occ-m15-leak')).toBe(false);
    expect(eligible.some((x) => x.text.includes('绝密底牌'))).toBe(false);

    // Seed vectors: occ-ancient & pulse-open align with query [1, 0, ...], excluded ones too!
    const queryVec = [1, 0, 0, 0, 0, 0, 0, 0];
    for (const item of eligible) {
      await store.putRawVector({
        textHash: item.textHash,
        endpointKey: epKey,
        model: ENABLED_SETTINGS.model,
        raw: queryVec,
      });
    }

    const telemetryEvents: Array<VectorTelemetry | null> = [];
    const unsub = subscribeVectorTelemetry((t) => telemetryEvents.push(t));

    const fetchSpy = vi.fn(async () => makeEmbedResponse([queryVec]));
    const note = await runStandaloneSemanticRecall({
      engine,
      host,
      input: {
        index,
        query: '这阵潮声像不像某种老物件发出的暗号？',
        scene: [],
        player: PLAYER_ID,
        signal: new AbortController().signal,
        operationId: 'op-standalone-1',
        excludeOccurrenceIds: new Set(['occ-already-in-ctx']),
        excludePulseIds: new Set(['pulse-dup']),
      },
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    unsub();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(note).toContain('雾夜铜匣约定');
    expect(note).toContain('潮汐碑石夜间鸣响');
    expect(note).not.toContain('刚提过的旧酒馆账单');
    expect(note).not.toContain('已在上下文中的旧传闻');
    expect(note).not.toContain('暗中密谋');
    expect(note).not.toContain('夜鸦');
    expect(note).not.toContain('绝密底牌');
    expect(note.length).toBeLessThanOrEqual(1100);
    expect(hasPromptEvidence([{ content: `prefix\n${note}\nsuffix` }], note)).toBe(true);

    const last = getLastVectorTelemetry();
    expect(last?.mode).toBe('standalone');
    expect(last?.state).toBe('ok');
    expect(last?.hits).toBe(2);
    expect(last?.summary).toMatch(/^向量命中 2 条 · \d+ ms$/);
    expect(telemetryEvents.at(-1)?.summary).toBe(last?.summary);
  });

  it('Mode 1 standalone: silently fails open on timeout, 429 rate limit, and CORS error without leaking apiKey', async () => {
    const { engine, host, index } = buildWorldFixture({
      occurrences: [makeOcc({ occurrenceId: 'occ-1', title: '海港灯火', account: '远处的灯塔闪烁三下。' })],
    });
    const store = new VectorStore({ idbFactory: null });
    const baseInput = {
      index,
      query: '灯塔在发什么信号？',
      scene: [],
      player: PLAYER_ID,
      signal: new AbortController().signal,
      operationId: 'op-err',
    };

    // 1. Timeout
    const hangFetch = vi.fn(() => new Promise<Response>(() => { /* intentionally never settles */ }));
    const timeoutNote = await runStandaloneSemanticRecall({
      engine,
      host,
      input: baseInput,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      timeoutMs: 25,
      fetchImpl: hangFetch as unknown as typeof fetch,
    });
    expect(timeoutNote).toBe('');
    expect(getLastVectorTelemetry()?.state).toBe('fallback');
    expect(getLastVectorTelemetry()?.code).toBe('timeout');
    expect(getLastVectorTelemetry()?.summary).toBe('向量降级：超时（已自动退回常规召回）');

    // 2. HTTP 429 echoing synthetic key in body -> must redact key!
    const rateLimitFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: `Rate limited for token ${SYNTHETIC_KEY}` } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const rateLimitNote = await runStandaloneSemanticRecall({
      engine,
      host,
      input: baseInput,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: rateLimitFetch as unknown as typeof fetch,
    });
    expect(rateLimitNote).toBe('');
    const rlTel = getLastVectorTelemetry();
    expect(rlTel?.state).toBe('fallback');
    expect(rlTel?.code).toBe('rate_limit');
    expect(rlTel?.summary).toContain('向量降级：');
    expect(JSON.stringify(rlTel)).not.toContain(SYNTHETIC_KEY);

    // 3. CORS / Network TypeError
    const corsFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const corsNote = await runStandaloneSemanticRecall({
      engine,
      host,
      input: baseInput,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: corsFetch as unknown as typeof fetch,
    });
    expect(corsNote).toBe('');
    expect(getLastVectorTelemetry()?.state).toBe('fallback');
    expect(getLastVectorTelemetry()?.code).toBe('cors_or_network');
    expect(getLastVectorTelemetry()?.summary).toContain('向量降级：');
  });

  it('Mode 2 collab lookup: returns ONLY public occurrences (capped at 16) and pulses (capped at 6) with 1-based ranks', async () => {
    const occs: Occurrence[] = [];
    for (let i = 1; i <= 20; i++) {
      occs.push(
        makeOcc({
          occurrenceId: `pub-${i}`,
          title: `公开记事 ${i}`,
          account: `公开海港事件第 ${i} 条详情。`,
          time: { lo: T(1, 8, i), hi: T(1, 8, i), precision: 'minute' },
        }),
      );
    }
    occs.push(
      makeOcc({
        occurrenceId: 'restricted-player-known',
        title: '私下叮嘱',
        account: '只有林青听见的低语。',
        visibility: { mode: 'restricted', knower_ids: [PLAYER_ID] },
      }),
    );
    const pulses: WorldPulse[] = [];
    for (let i = 1; i <= 8; i++) {
      pulses.push(
        makePulse({
          id: `pulse-${i}`,
          updatedTick: T(1, 9, i),
          publicOpen: {
            medium: '市集风声',
            publicBasis: '市集公告栏公开发布并广为流传',
            headline: `风闻标题 ${i}`,
            summary: `港口风闻内容 ${i}。`,
            scheduledTick: null,
          },
        }),
      );
    }

    const { engine, index } = buildWorldFixture({ occurrences: occs, pulses });
    const store = new VectorStore({ idbFactory: null });
    const epKey = endpointKeyOf(ENABLED_SETTINGS.baseUrl);
    const eligible = collectVectorEligibleItems(buildVectorWhitelistInput(engine, index, PLAYER_ID));
    const unitVec = [0, 1, 0, 0, 0, 0, 0, 0];

    for (const item of eligible) {
      await store.putRawVector({
        textHash: item.textHash,
        endpointKey: epKey,
        model: ENABLED_SETTINGS.model,
        raw: unitVec,
      });
    }

    const { hints, telemetry } = await runCollabSemanticLookup({
      engine,
      index,
      query: '海港最近有哪些风声和记事？',
      player: PLAYER_ID,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: (async () => makeEmbedResponse([unitVec])) as unknown as typeof fetch,
    });

    expect(telemetry.mode).toBe('collab');
    expect(telemetry.state).toBe('ok');
    expect(hints.occurrences.size).toBe(16);
    expect(hints.pulses.size).toBe(6);
    // Restricted occurrence must NEVER bypass into collab public occurrence hints!
    expect(hints.occurrences.has('restricted-player-known')).toBe(false);
    expect([...hints.occurrences.values()].map((h) => h.rank)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    expect([...hints.pulses.values()].map((h) => h.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('Post-commit micro-batch: caps at 3 items/turn, shares inflightHashes dedup with backfill, and silently catches errors', async () => {
    const occs = Array.from({ length: 5 }, (_, i) =>
      makeOcc({
        occurrenceId: `new-occ-${i + 1}`,
        title: `新事件 ${i + 1}`,
        account: `刚刚发生的第 ${i + 1} 段公开剧情。`,
        time: { lo: T(1, 10, i + 1), hi: T(1, 10, i + 1), precision: 'minute' },
      }),
    );
    const { engine, host, index } = buildWorldFixture({ occurrences: occs });
    const store = new VectorStore({ idbFactory: null });

    // 1. Cap at 3 items/turn + shared inflightHashes dedup with concurrent backfill
    const gate = deferred<void>();
    const postCommitPayloads: string[][] = [];
    const postCommitFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string[] };
      postCommitPayloads.push(body.input);
      await gate.promise;
      return makeEmbedResponse(body.input.map(() => [1, 0, 0, 0, 0, 0, 0, 0]));
    });

    const postPromise = schedulePostCommitVectorIndex({
      engine,
      host,
      chatId: 'chat-1',
      branchId: 'branch-1',
      index,
      newOccurrenceIds: occs.map((o) => o.occurrenceId),
      newPulseIds: [],
      player: PLAYER_ID,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: postCommitFetch as unknown as typeof fetch,
    });

    // Wait until post-commit fetch has been launched and holds 3 items in inflightHashes.
    await vi.waitFor(() => expect(postCommitPayloads.length).toBe(1));
    expect(postCommitPayloads[0]).toHaveLength(3);

    // Concurrently run backfill -> must skip the 3 items already in inflightHashes and ONLY embed the remaining 2!
    const backfillPayloads: string[][] = [];
    const backfillFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string[] };
      backfillPayloads.push(body.input);
      return makeEmbedResponse(body.input.map(() => [0, 1, 0, 0, 0, 0, 0, 0]));
    });

    const bfResult = await runCampaignBackfill({
      engine,
      host,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      delayMs: 0,
      batchSize: 10,
      fetchImpl: backfillFetch as unknown as typeof fetch,
    });

    gate.resolve();
    const pcResult = await postPromise;

    expect(pcResult.embedded).toBe(3);
    expect(bfResult.embedded).toBe(2);
    expect(bfResult.cachedSkipped).toBe(3);
    expect(backfillPayloads).toHaveLength(1);
    expect(backfillPayloads[0]).toHaveLength(2);
    // Ensure zero overlap between the two sets of embedded texts (no double-embedding!).
    const overlap = backfillPayloads[0].filter((t) => postCommitPayloads[0].includes(t));
    expect(overlap).toHaveLength(0);

    // Verify all 5 are now cached and inspectCampaignVectorStats does 0 network calls.
    const stats = await inspectCampaignVectorStats(engine, ENABLED_SETTINGS, store);
    expect(stats).toEqual({ totalEligible: 5, cachedCount: 5, pendingCount: 0, storeCount: 5 });

    // 2. Post-commit error must NEVER throw and NEVER spam console!
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await clearVectorCache(store);
    expect(await store.count()).toBe(0);

    const failResult = await schedulePostCommitVectorIndex({
      engine,
      host,
      chatId: 'chat-1',
      branchId: 'branch-1',
      index,
      newOccurrenceIds: ['new-occ-1'],
      newPulseIds: [],
      player: PLAYER_ID,
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    expect(failResult.embedded).toBe(0);
    expect(failResult.failed).toBe(1);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('Backfill: aborts cleanly on AbortController cancel AND on mid-run branchId change while preserving completed vectors', async () => {
    const occs = Array.from({ length: 4 }, (_, i) =>
      makeOcc({
        occurrenceId: `bf-occ-${i + 1}`,
        title: `旧记事 ${i + 1}`,
        account: `历史归档事件第 ${i + 1} 条内容。`,
        time: { lo: T(1, 8, i + 1), hi: T(1, 8, i + 1), precision: 'minute' },
      }),
    );

    // Case A: AbortController cancel after batch 1
    {
      const { engine, host } = buildWorldFixture({ occurrences: occs });
      const store = new VectorStore({ idbFactory: null });
      const ac = new AbortController();
      const progressLog: BackfillProgress[] = [];
      let batchCalls = 0;

      const res = await runCampaignBackfill({
        engine,
        host,
        settings: ENABLED_SETTINGS,
        apiKey: SYNTHETIC_KEY,
        store,
        batchSize: 2,
        delayMs: 0,
        signal: ac.signal,
        onProgress: (p) => {
          progressLog.push(p);
          if (p.embedded === 2 && !ac.signal.aborted) {
            ac.abort();
          }
        },
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          batchCalls++;
          const body = JSON.parse(String(init?.body)) as { input: string[] };
          // Document backfill must NEVER include Qwen3 query instruct prefix.
          for (const text of body.input) {
            expect(text.startsWith('Instruct:')).toBe(false);
          }
          return makeEmbedResponse(body.input.map(() => [1, 0, 0, 0, 0, 0, 0, 0]));
        }) as unknown as typeof fetch,
      });

      expect(batchCalls).toBe(1);
      expect(res.cancelled).toBe(true);
      expect(res.running).toBe(false);
      expect(res.embedded).toBe(2);
      expect(await store.count()).toBe(2);
      expect(progressLog.length).toBeGreaterThanOrEqual(2);
    }

    // Case B: Mid-run branchId change + abortBackfillIfFenceChanged immediately stops remaining batches
    {
      const { engine, host, campaign } = buildWorldFixture({ occurrences: occs, branchId: 'branch-A' });
      const store = new VectorStore({ idbFactory: null });
      let batchCalls = 0;

      const res = await runCampaignBackfill({
        engine,
        host,
        settings: ENABLED_SETTINGS,
        apiKey: SYNTHETIC_KEY,
        store,
        batchSize: 2,
        delayMs: 0,
        onProgress: (p) => {
          if (p.embedded === 2) {
            campaign.branchId = 'branch-B';
            expect(abortBackfillIfFenceChanged('chat-1', 'branch-B')).toBe(true);
          }
        },
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          batchCalls++;
          const body = JSON.parse(String(init?.body)) as { input: string[] };
          return makeEmbedResponse(body.input.map(() => [0, 0, 1, 0, 0, 0, 0, 0]));
        }) as unknown as typeof fetch,
      });

      expect(batchCalls).toBe(1);
      expect(res.cancelled).toBe(true);
      expect(res.embedded).toBe(2);
      expect(await store.count()).toBe(2);
    }
  });

  it('cancelVectorRecallActivity notifies leave listeners, aborts backfill, and resets telemetry', async () => {
    const leaveCalled = vi.fn();
    const unreg = registerVectorRecallLeave(leaveCalled);

    const { engine, index } = buildWorldFixture({
      occurrences: [makeOcc({ occurrenceId: 'occ-x', title: '信号塔', account: '风铃在塔顶作响。' })],
    });
    const store = new VectorStore({ idbFactory: null });
    const eligible = collectVectorEligibleItems(buildVectorWhitelistInput(engine, index, PLAYER_ID));
    const vec = [1, 0, 0, 0, 0, 0, 0, 0];
    await store.putRawVector({
      textHash: eligible[0].textHash,
      endpointKey: endpointKeyOf(ENABLED_SETTINGS.baseUrl),
      model: ENABLED_SETTINGS.model,
      raw: vec,
    });

    await querySemanticCandidates({
      engine,
      index,
      query: '风铃',
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: (async () => makeEmbedResponse([vec])) as unknown as typeof fetch,
    });
    await runStandaloneSemanticRecall({
      engine,
      input: {
        index,
        query: '风铃',
        scene: [],
        player: PLAYER_ID,
        signal: new AbortController().signal,
        operationId: 'op-leave',
      },
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: (async () => makeEmbedResponse([vec])) as unknown as typeof fetch,
    });
    expect(getLastVectorTelemetry()).not.toBeNull();

    cancelVectorRecallActivity();
    expect(leaveCalled).toHaveBeenCalledTimes(1);
    expect(getLastVectorTelemetry()).toBeNull();
    cancelCampaignBackfill();
    unreg();
  });

  it('checkpoint.ts Mode 2 wiring: runs vector_recall in parallel with db_read when enabled, and stays 0-fetch when disabled', async () => {
    const { host, engine } = makeEngine();
    await engine.bind(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'), {
      startTick: tick(1, 9, 30),
      mode: 'new',
    });
    await engine.reconcile('t');
    const c = engine.campaign()!;
    const st = host as unknown as StHost;

    const scope = binding(host.chatId()!, c.sessionId, c.branchId, c.packHash);
    vi.stubGlobal('__CANON_CHECKPOINT__', scope);

    const extSettings: { canonEngine?: { vectorRecall?: VectorRecallSettings } } = {
      canonEngine: {
        vectorRecall: {
          ...ENABLED_SETTINGS,
          presetId: 'ollama_local',
          baseUrl: 'http://127.0.0.1:11434/v1/embeddings',
          model: 'bge-m3',
          dimensions: null,
          enabled: true,
        },
      },
    };
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        getRequestHeaders: () => ({}),
        chat: host.chat.map((m) => ({ mes: m.text })),
        extensionSettings: extSettings,
      }),
    });

    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      requestedUrls.push(url);
      if (url === 'http://127.0.0.1:11434/v1/embeddings') {
        return makeEmbedResponse([[1, 0, 0, 0, 0, 0, 0, 0]]);
      }
      if (url === '/api/secrets/read') {
        return Response.json({ api_key_deepseek: [{ id: 'scope', label: credentialLabel }] });
      }
      if (url === '/api/backends/chat-completions/generate') {
        return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
      }
      throw new Error('unexpected URL: ' + url);
    });

    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    cp.installCheckpoint(st, engine);
    expect(cp.isCollabRecallActive(st)).toBe(true);

    const { index } = buildWorldFixture({
      occurrences: [makeOcc({ occurrenceId: 'occ-collab', title: '茶会邀约', account: '码头边摆好茶席。' })],
    });
    await cp.runCollabRecall(st, engine, {
      index,
      query: '茶会准备好了吗？',
      scene: [],
      player: PLAYER_ID,
      signal: new AbortController().signal,
      operationId: 'op-collab-vec',
    });

    expect(requestedUrls).toContain('http://127.0.0.1:11434/v1/embeddings');
    expect(getLastVectorTelemetry()?.mode).toBe('collab');
    expect(getLastVectorTelemetry()?.state).toBe('ok');

    // Now disable vectorRecall -> 0 embedding requests!
    requestedUrls.length = 0;
    extSettings.canonEngine!.vectorRecall!.enabled = false;
    await cp.runCollabRecall(st, engine, {
      index,
      query: '茶会准备好了吗？',
      scene: [],
      player: PLAYER_ID,
      signal: new AbortController().signal,
      operationId: 'op-collab-novec',
    });
    expect(requestedUrls).not.toContain('http://127.0.0.1:11434/v1/embeddings');

    cp.leaveCheckpoint();
  });

  it('End-to-end CanonEngine integration: Mode 1 standalone recall injects semantic note and onTurnCommitted indexes new occurrence', async () => {
    const { host, model, engine } = makeEngine();
    await engine.bind(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'), {
      startTick: tick(1, 9, 30),
      mode: 'new',
    });
    await engine.reconcile('t');

    const store = new VectorStore({ idbFactory: null });
    const indexedTexts: string[][] = [];
    const mockVec = [1, 0, 0, 0, 0, 0, 0, 0];

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string[] };
      indexedTexts.push(body.input);
      return makeEmbedResponse(body.input.map(() => mockVec));
    });

    // Wire host hooks just like index.ts (PG OFF, Mode 1 standalone ON).
    const postPromises: Promise<unknown>[] = [];
    const hostPort: HostPort = host;
    hostPort.recallForTurn = (input) =>
      runStandaloneSemanticRecall({
        engine,
        host,
        input,
        settings: ENABLED_SETTINGS,
        apiKey: SYNTHETIC_KEY,
        store,
        fetchImpl: mockFetch as unknown as typeof fetch,
      });
    hostPort.onTurnCommitted = (ev) => {
      postPromises.push(
        schedulePostCommitVectorIndex({
          engine,
          host,
          ...ev,
          settings: ENABLED_SETTINGS,
          apiKey: SYNTHETIC_KEY,
          store,
          fetchImpl: mockFetch as unknown as typeof fetch,
        }),
      );
    };

    // Turn 1: produces a new public occurrence -> onTurnCommitted indexes it into VectorStore.
    host.addUser('我打听起灯塔旧事。');
    model.draft('老水手提起十年前的铜铃暗记。 [T1]');
    model.on(
      'evaluate',
      null,
      {
        occurrences: [
          {
            ref: 'occ_bell',
            title: '十年前的铜铃暗记',
            account: '老水手在雾夜里讲述当年挂在灯塔北窗的铜铃暗记。',
            actors: ['mira'],
            affected: [],
            locations: ['harbor'],
            time: null,
            causes: [],
            quote: '老水手提起十年前的铜铃暗记',
            pack_event_id: null,
            disposition: null,
            ref_phrases: [],
            visibility: 'public',
            knowers: [],
            origin: 'gm',
          },
        ],
      },
      true,
    );
    expect(await engine.runOperation('normal')).toBe(true);
    await Promise.all(postPromises);
    expect(await store.count()).toBeGreaterThanOrEqual(1);
    expect(indexedTexts.length).toBeGreaterThanOrEqual(1);
    expect(indexedTexts[0][0]).toContain('十年前的铜铃暗记');
    expect(indexedTexts[0][0].startsWith('Instruct:')).toBe(false);

    // Direct standalone query against the freshly post-commit-indexed VectorStore retrieves it with Qwen3 Instruct query prefix!
    const directNote = await runStandaloneSemanticRecall({
      engine,
      host,
      input: {
        index: engine.current!.index,
        query: '那种金属回响究竟暗示着什么秘密？',
        scene: [],
        player: engine.current!.index.playerId || undefined,
        signal: new AbortController().signal,
        operationId: 'op-direct-check',
      },
      settings: ENABLED_SETTINGS,
      apiKey: SYNTHETIC_KEY,
      store,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(directNote).toContain('[本轮语义补充检索');
    expect(directNote).toContain('十年前的铜铃暗记');
    expect(indexedTexts.at(-1)?.[0]).toMatch(/^Instruct:/);

    // Turn 2: full CanonEngine runOperation with standalone recall wired succeeds cleanly!
    host.addUser('那种金属回响究竟暗示着什么秘密？');
    model.draft('风声掠过石阶。 [T2]');
    expect(await engine.runOperation('normal')).toBe(true);
    await Promise.all(postPromises);

    const lastDraft = model.tasks('draft').at(-1)!;
    expect(lastDraft.input.engineContext).toContain('十年前的铜铃暗记');
    expect(getLastVectorTelemetry()?.mode).toBe('standalone');
  });
});
