import {
  collectVectorEligibleByIds,
  collectVectorEligibleItems,
  formatStandaloneSemanticNote,
  normalizeLivingWorldMode,
  redactDiagnostic,
  type CanonEngine,
  type HostPort,
  type VectorEligibleItem,
  type VectorLivingWorldSource,
  type VectorWhitelistInput,
  type WorldIndex,
} from '../../core';
import type { LiveInput, SemanticRecallHint, SemanticRecallHints } from './live-recall';
import {
  embedTexts,
  VectorClientError,
  type VectorErrorCode,
} from './vector-client';
import {
  defaultSimilarityThreshold,
  endpointKeyOf,
  normalizeVectorSettings,
  readEmbedApiKey,
  resolveRequestDimensions,
  type VectorRecallSettings,
} from './vector-config';
import {
  contentSpaceKey,
  cosineDotInt8,
  getSharedVectorStore,
  normalizeQueryFloat32,
  vectorCacheKey,
  type VectorStore,
} from './vector-store';

export const STANDALONE_SEMANTIC_MAX_HITS = 4;
export const STANDALONE_SEMANTIC_MAX_CHARS = 1100;
export const COLLAB_OCCURRENCE_HINT_CAP = 16;
export const COLLAB_PULSE_HINT_CAP = 6;
export const POST_COMMIT_BATCH_CAP = 3;
export const QUERY_TIMEOUT_MS = 2500;
export const POST_COMMIT_TIMEOUT_MS = 8000;
export const BACKFILL_TIMEOUT_MS = 15000;

export interface VectorTelemetry {
  at: number;
  mode: 'standalone' | 'collab';
  state: 'ok' | 'skipped' | 'fallback';
  hits: number;
  zeroKeywordNew?: number;
  ms: number;
  dim?: number;
  code?: VectorErrorCode;
  summary: string;
  detail?: string;
}

export interface BackfillProgress {
  running: boolean;
  total: number;
  done: number;
  cachedSkipped: number;
  embedded: number;
  failed: number;
  cancelled: boolean;
  error?: string;
}

export interface SemanticHit {
  item: VectorEligibleItem;
  sim: number;
}

export interface SemanticCandidateQueryResult {
  state: 'ok' | 'skipped' | 'fallback';
  hits: SemanticHit[];
  ms: number;
  dim?: number;
  code?: VectorErrorCode;
  summary: string;
  detail?: string;
}

export interface CampaignVectorStats {
  totalEligible: number;
  cachedCount: number;
  pendingCount: number;
  storeCount: number;
}

export type VectorEngineLike = Pick<CanonEngine, 'campaign' | 'livingWorldRecallInput'> &
  Partial<Pick<CanonEngine, 'livingWorldMode' | 'vectorLivingWorldSource' | 'current'>>;

export type VectorHostLike = Pick<HostPort, 'chatId' | 'getCampaign'>;

export interface QuerySemanticCandidatesOptions {
  engine: VectorEngineLike;
  index: WorldIndex;
  query: string;
  player?: string;
  excludeOccurrenceIds?: ReadonlySet<string>;
  excludePulseIds?: ReadonlySet<string>;
  applyExclusions?: boolean;
  settings: VectorRecallSettings;
  apiKey?: string;
  store?: VectorStore;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  pageProtocol?: string;
  timeoutMs?: number;
}

export interface StandaloneRecallOptions {
  engine: VectorEngineLike;
  host?: VectorHostLike;
  input: LiveInput;
  settings: VectorRecallSettings;
  apiKey?: string;
  store?: VectorStore;
  fetchImpl?: typeof fetch;
  pageProtocol?: string;
  timeoutMs?: number;
  maxChars?: number;
}

export interface CollabSemanticLookupOptions {
  engine: VectorEngineLike;
  index: WorldIndex;
  query: string;
  player?: string;
  excludeOccurrenceIds?: ReadonlySet<string>;
  excludePulseIds?: ReadonlySet<string>;
  settings: VectorRecallSettings;
  apiKey?: string;
  store?: VectorStore;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  pageProtocol?: string;
  timeoutMs?: number;
}

export interface PostCommitVectorIndexOptions {
  engine: VectorEngineLike;
  host?: VectorHostLike;
  chatId: string;
  branchId: string;
  index: WorldIndex;
  newOccurrenceIds: readonly string[];
  newPulseIds: readonly string[];
  player?: string;
  settings: VectorRecallSettings;
  apiKey?: string;
  store?: VectorStore;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  pageProtocol?: string;
  timeoutMs?: number;
}

export interface BackfillOptions {
  engine: VectorEngineLike;
  host: VectorHostLike;
  settings: VectorRecallSettings;
  apiKey?: string;
  store?: VectorStore;
  fetchImpl?: typeof fetch;
  pageProtocol?: string;
  onProgress?: (progress: BackfillProgress) => void;
  batchSize?: number;
  delayMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

// Shared module-level in-flight hash deduplication between post-commit indexing and manual backfill.
// Keyed strictly by `${textHash}|${endpointKey}|${model}` (via contentSpaceKey).
const inflightHashes = new Set<string>();

let lastTelemetry: VectorTelemetry | null = null;
const telemetryListeners = new Set<(t: VectorTelemetry | null) => void>();
const leaveListeners = new Set<() => void>();

let backfillAc: AbortController | null = null;
let backfillFence: { chatId: string; branchId: string } | null = null;
let backfillProgress: BackfillProgress = {
  running: false,
  total: 0,
  done: 0,
  cachedSkipped: 0,
  embedded: 0,
  failed: 0,
  cancelled: false,
};

function sanitizeDetail(raw: string, apiKey?: string): string {
  let text = String(raw ?? '');
  const secret = String(apiKey ?? '').trim();
  if (secret) {
    if (text.includes(secret)) {
      text = text.split(secret).join('[redacted]');
    }
    try {
      const encoded = encodeURIComponent(secret);
      if (encoded && encoded !== secret && text.includes(encoded)) {
        text = text.split(encoded).join('[redacted]');
      }
    } catch {
      /* ignore */
    }
  }
  text = text.replace(/\bpk-[\w.-]+/gi, '[redacted]');
  text = redactDiagnostic(text);
  if (secret && text.includes(secret)) {
    text = text.split(secret).join('[redacted]');
  }
  return text.slice(0, 320);
}

function shortFallbackReason(code: VectorErrorCode): string {
  switch (code) {
    case 'timeout':
      return '超时';
    case 'aborted':
      return '已取消';
    case 'rate_limit':
      return '触发限流（429）';
    case 'auth':
      return '密钥未配置或鉴权失败';
    case 'cors_or_network':
      return '跨域或网络不可达';
    case 'mixed_content':
      return '混合内容被拦截';
    case 'bad_request':
      return '接口参数不兼容';
    case 'config':
      return '配置不完整';
    case 'server':
      return '服务端异常';
    case 'invalid_response':
      return '响应格式无效';
  }
}

function formatFallbackSummary(code: VectorErrorCode): string {
  return `向量降级：${shortFallbackReason(code)}（已自动退回常规召回）`;
}

function setLastTelemetry(next: VectorTelemetry | null): void {
  lastTelemetry = next;
  for (const fn of [...telemetryListeners]) {
    try {
      fn(next);
    } catch {
      /* telemetry listeners must never throw */
    }
  }
}

export function getLastVectorTelemetry(): VectorTelemetry | null {
  return lastTelemetry;
}

export function subscribeVectorTelemetry(
  fn: (telemetry: VectorTelemetry | null) => void,
): () => void {
  telemetryListeners.add(fn);
  return () => {
    telemetryListeners.delete(fn);
  };
}

export function registerVectorRecallLeave(fn: () => void): () => void {
  leaveListeners.add(fn);
  return () => {
    leaveListeners.delete(fn);
  };
}

export function getBackfillProgress(): BackfillProgress {
  return { ...backfillProgress };
}

export function cancelCampaignBackfill(): void {
  const ac = backfillAc;
  backfillAc = null;
  backfillFence = null;
  if (ac && !ac.signal.aborted) {
    ac.abort();
  }
}

export function abortBackfillIfFenceChanged(
  chatId: string | null | undefined,
  branchId: string | null | undefined,
): boolean {
  if (!backfillFence || !backfillAc) return false;
  const curChat = String(chatId ?? '');
  const curBranch = String(branchId ?? '');
  if (backfillFence.chatId !== curChat || backfillFence.branchId !== curBranch) {
    cancelCampaignBackfill();
    return true;
  }
  return false;
}

export function cancelVectorRecallActivity(): void {
  cancelCampaignBackfill();
  if (lastTelemetry !== null) {
    setLastTelemetry(null);
  }
  for (const fn of [...leaveListeners]) {
    try {
      fn();
    } catch {
      /* leave listeners must never throw */
    }
  }
}

export function buildVectorWhitelistInput(
  engine: VectorEngineLike,
  index: WorldIndex,
  player?: string,
): VectorWhitelistInput {
  let livingWorld: VectorLivingWorldSource | null = null;
  let lwPlayerId: string | null | undefined;
  if (typeof engine.vectorLivingWorldSource === 'function') {
    livingWorld = engine.vectorLivingWorldSource();
  } else {
    const c = engine.campaign?.();
    const lwIn = engine.livingWorldRecallInput?.();
    lwPlayerId = lwIn?.playerId;
    if (lwIn?.reduced) {
      const mode = engine.livingWorldMode?.() ?? normalizeLivingWorldMode(c?.livingWorldMode);
      const nsfwMode = Boolean(c?.nsfwMode);
      const dismissedIds = new Set<string>(
        lwIn.prefs?.dismissedIds ?? c?.livingWorld?.prefs?.dismissedIds ?? [],
      );
      livingWorld = {
        pulses: lwIn.reduced.pulses || [],
        archivedPulses: lwIn.reduced.archivedPulses || [],
        dismissedIds,
        mode,
        nsfwMode,
      };
    }
  }
  return {
    index,
    playerId: player || lwPlayerId || index.playerId || undefined,
    livingWorld,
  };
}

export async function querySemanticCandidates(
  opts: QuerySemanticCandidatesOptions,
): Promise<SemanticCandidateQueryResult> {
  const start = Date.now();
  const cfg = normalizeVectorSettings(opts.settings);
  const query = String(opts.query ?? '').trim();

  // Step 1: disabled or empty query -> skipped with 0 network calls.
  if (!cfg.enabled) {
    return {
      state: 'skipped',
      hits: [],
      ms: 0,
      summary: '语义向量召回未开启',
    };
  }
  if (!query) {
    return {
      state: 'skipped',
      hits: [],
      ms: 0,
      summary: '本轮无剧情输入，跳过向量召回',
    };
  }

  // Step 2: build live pre-filtered whitelist.
  const allEligible = collectVectorEligibleItems(
    buildVectorWhitelistInput(opts.engine, opts.index, opts.player),
  );
  const eligible = opts.applyExclusions
    ? allEligible.filter((item) => {
        if (item.kind === 'occurrence' && opts.excludeOccurrenceIds?.has(item.id)) return false;
        if (item.kind === 'pulse' && opts.excludePulseIds?.has(item.id)) return false;
        return true;
      })
    : allEligible;

  // Step 3: empty whitelist -> skipped with 0 network calls.
  if (eligible.length === 0) {
    return {
      state: 'skipped',
      hits: [],
      ms: Math.max(0, Date.now() - start),
      summary: '当前无可补充的向量候选，跳过向量召回',
    };
  }

  const apiKey = opts.apiKey !== undefined ? opts.apiKey : readEmbedApiKey();
  const store = opts.store ?? getSharedVectorStore();
  const epKey = endpointKeyOf(cfg.baseUrl);
  const model = cfg.model.trim();
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : QUERY_TIMEOUT_MS;

  try {
    // Step 4: embed query with hard 2.5s timeout; silent fail-open on ANY error.
    const embedRes = await embedTexts({
      settings: cfg,
      apiKey,
      texts: [query],
      isQuery: true,
      timeoutMs,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      pageProtocol: opts.pageProtocol,
    });

    // Step 5: normalize query vector and read actual returned dimension.
    const rawQueryVec = embedRes.vectors[0];
    const queryUnit = rawQueryVec ? normalizeQueryFloat32(rawQueryVec) : null;
    if (!queryUnit) {
      const ms = Math.max(0, Date.now() - start);
      return {
        state: 'fallback',
        hits: [],
        ms,
        code: 'invalid_response',
        summary: formatFallbackSummary('invalid_response'),
        detail: '查询向量无效或为空',
      };
    }
    const actualDim = queryUnit.length;

    // Step 6: exact-key lookup for allowed whitelist items ONLY (never scans IDB globally).
    const keys = eligible.map((item) => vectorCacheKey(item.textHash, epKey, model, actualDim));
    const records = await store.getManyByExactKeys(keys);

    // Step 7: cosine scoring + model-aware threshold + deterministic sorting.
    const threshold = defaultSimilarityThreshold(model);
    const hits: SemanticHit[] = [];
    for (let i = 0; i < eligible.length; i++) {
      const item = eligible[i];
      const rec = records.get(keys[i]);
      if (!rec) continue;
      const sim = cosineDotInt8(queryUnit, rec.q, rec.scale);
      if (sim >= threshold) {
        hits.push({ item, sim });
      }
    }

    hits.sort(
      (a, b) =>
        b.sim - a.sim ||
        b.item.tick - a.item.tick ||
        a.item.id.localeCompare(b.item.id),
    );

    const ms = Math.max(0, Date.now() - start);
    return {
      state: 'ok',
      hits,
      ms,
      dim: actualDim,
      summary: `向量命中 ${hits.length} 条 · ${ms} ms`,
    };
  } catch (err) {
    const ms = Math.max(0, Date.now() - start);
    const code: VectorErrorCode =
      err instanceof VectorClientError ? err.code : 'cors_or_network';
    const rawDetail =
      err instanceof VectorClientError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    const detail = sanitizeDetail(rawDetail, apiKey);
    return {
      state: 'fallback',
      hits: [],
      ms,
      code,
      summary: formatFallbackSummary(code),
      detail: detail || undefined,
    };
  }
}

export async function runStandaloneSemanticRecall(
  opts: StandaloneRecallOptions,
): Promise<string> {
  const cfg = normalizeVectorSettings(opts.settings);
  if (!cfg.enabled) return '';

  const start = Date.now();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : readEmbedApiKey();
  try {
    const res = await querySemanticCandidates({
      engine: opts.engine,
      index: opts.input.index,
      query: opts.input.query,
      player: opts.input.player,
      excludeOccurrenceIds: opts.input.excludeOccurrenceIds,
      excludePulseIds: opts.input.excludePulseIds,
      applyExclusions: true,
      settings: cfg,
      apiKey,
      store: opts.store,
      fetchImpl: opts.fetchImpl,
      signal: opts.input.signal,
      pageProtocol: opts.pageProtocol,
      timeoutMs: opts.timeoutMs,
    });

    if (res.state === 'ok') {
      const topHits = res.hits.slice(0, STANDALONE_SEMANTIC_MAX_HITS);
      const note = topHits.length
        ? formatStandaloneSemanticNote(topHits, opts.maxChars ?? STANDALONE_SEMANTIC_MAX_CHARS)
        : '';
      const count = note ? topHits.length : 0;
      setLastTelemetry({
        at: Date.now(),
        mode: 'standalone',
        state: 'ok',
        hits: count,
        zeroKeywordNew: count,
        ms: res.ms,
        dim: res.dim,
        summary: `向量命中 ${count} 条 · ${res.ms} ms`,
      });
      return note;
    }

    setLastTelemetry({
      at: Date.now(),
      mode: 'standalone',
      state: res.state,
      hits: 0,
      zeroKeywordNew: 0,
      ms: res.ms,
      code: res.code,
      summary: res.summary,
      detail: res.detail,
    });
    return '';
  } catch (err) {
    const ms = Math.max(0, Date.now() - start);
    const code: VectorErrorCode =
      err instanceof VectorClientError ? err.code : 'cors_or_network';
    const detail = sanitizeDetail(
      err instanceof Error ? err.message : String(err),
      apiKey,
    );
    setLastTelemetry({
      at: Date.now(),
      mode: 'standalone',
      state: 'fallback',
      hits: 0,
      zeroKeywordNew: 0,
      ms,
      code,
      summary: formatFallbackSummary(code),
      detail: detail || undefined,
    });
    return '';
  }
}

export async function runCollabSemanticLookup(
  opts: CollabSemanticLookupOptions,
): Promise<{ hints: SemanticRecallHints; telemetry: VectorTelemetry }> {
  const occurrences = new Map<string, SemanticRecallHint>();
  const pulses = new Map<string, SemanticRecallHint>();
  const emptyHints: SemanticRecallHints = { occurrences, pulses };

  const cfg = normalizeVectorSettings(opts.settings);
  if (!cfg.enabled) {
    return {
      hints: emptyHints,
      telemetry: {
        at: Date.now(),
        mode: 'collab',
        state: 'skipped',
        hits: 0,
        ms: 0,
        summary: '语义向量召回未开启',
      },
    };
  }

  const start = Date.now();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : readEmbedApiKey();

  try {
    const res = await querySemanticCandidates({
      engine: opts.engine,
      index: opts.index,
      query: opts.query,
      player: opts.player,
      applyExclusions: false,
      settings: cfg,
      apiKey,
      store: opts.store,
      fetchImpl: opts.fetchImpl,
      signal: opts.signal,
      pageProtocol: opts.pageProtocol,
      timeoutMs: opts.timeoutMs,
    });

    if (res.state === 'ok') {
      let zeroKeywordNew = 0;
      for (const hit of res.hits) {
        if (
          hit.item.kind === 'occurrence' &&
          hit.item.isPublic &&
          occurrences.size < COLLAB_OCCURRENCE_HINT_CAP &&
          !occurrences.has(hit.item.id)
        ) {
          occurrences.set(hit.item.id, { sim: hit.sim, rank: occurrences.size + 1 });
          if (opts.excludeOccurrenceIds && !opts.excludeOccurrenceIds.has(hit.item.id)) {
            zeroKeywordNew++;
          }
        } else if (
          hit.item.kind === 'pulse' &&
          pulses.size < COLLAB_PULSE_HINT_CAP &&
          !pulses.has(hit.item.id)
        ) {
          pulses.set(hit.item.id, { sim: hit.sim, rank: pulses.size + 1 });
          if (opts.excludePulseIds && !opts.excludePulseIds.has(hit.item.id)) {
            zeroKeywordNew++;
          }
        }
        if (
          occurrences.size >= COLLAB_OCCURRENCE_HINT_CAP &&
          pulses.size >= COLLAB_PULSE_HINT_CAP
        ) {
          break;
        }
      }

      const totalHits = occurrences.size + pulses.size;
      const telemetry: VectorTelemetry = {
        at: Date.now(),
        mode: 'collab',
        state: 'ok',
        hits: totalHits,
        ...(opts.excludeOccurrenceIds || opts.excludePulseIds ? { zeroKeywordNew } : {}),
        ms: res.ms,
        dim: res.dim,
        summary: `向量命中 ${totalHits} 条 · ${res.ms} ms`,
      };
      setLastTelemetry(telemetry);
      return { hints: emptyHints, telemetry };
    }

    const telemetry: VectorTelemetry = {
      at: Date.now(),
      mode: 'collab',
      state: res.state,
      hits: 0,
      ms: res.ms,
      code: res.code,
      summary: res.summary,
      detail: res.detail,
    };
    setLastTelemetry(telemetry);
    return { hints: emptyHints, telemetry };
  } catch (err) {
    const ms = Math.max(0, Date.now() - start);
    const code: VectorErrorCode =
      err instanceof VectorClientError ? err.code : 'cors_or_network';
    const detail = sanitizeDetail(
      err instanceof Error ? err.message : String(err),
      apiKey,
    );
    const telemetry: VectorTelemetry = {
      at: Date.now(),
      mode: 'collab',
      state: 'fallback',
      hits: 0,
      ms,
      code,
      summary: formatFallbackSummary(code),
      detail: detail || undefined,
    };
    setLastTelemetry(telemetry);
    return { hints: emptyHints, telemetry };
  }
}

function isCommitFenceIntact(opts: PostCommitVectorIndexOptions): boolean {
  if (opts.signal?.aborted) return false;
  if (!opts.host) return true;
  const liveChat = opts.host.chatId();
  const liveBranch = opts.engine.campaign()?.branchId;
  if (opts.chatId && liveChat !== opts.chatId) return false;
  if (opts.branchId && liveBranch !== opts.branchId) return false;
  return true;
}

export async function indexNewTurnItems(
  opts: PostCommitVectorIndexOptions,
): Promise<{ embedded: number; skipped: number; failed: number }> {
  const cfg = normalizeVectorSettings(opts.settings);
  if (!cfg.enabled) return { embedded: 0, skipped: 0, failed: 0 };

  const occIds = new Set((opts.newOccurrenceIds || []).filter(Boolean));
  const pulseIds = new Set((opts.newPulseIds || []).filter(Boolean));
  if (occIds.size === 0 && pulseIds.size === 0) {
    return { embedded: 0, skipped: 0, failed: 0 };
  }
  if (!isCommitFenceIntact(opts)) {
    return { embedded: 0, skipped: 0, failed: 0 };
  }

  const claimedSpaces: string[] = [];
  let embedded = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const eligible = collectVectorEligibleByIds(
      buildVectorWhitelistInput(opts.engine, opts.index, opts.player),
      occIds,
      pulseIds,
    );
    if (!eligible.length) {
      return { embedded: 0, skipped: 0, failed: 0 };
    }

    const store = opts.store ?? getSharedVectorStore();
    const epKey = endpointKeyOf(cfg.baseUrl);
    const model = cfg.model.trim();
    const preferredDim =
      resolveRequestDimensions(cfg) ?? store.getLastKnownDim(epKey, model);

    const toEmbed: VectorEligibleItem[] = [];
    for (const item of eligible) {
      if (toEmbed.length >= POST_COMMIT_BATCH_CAP) {
        skipped++;
        continue;
      }
      const spaceKey = contentSpaceKey(item.textHash, epKey, model);
      if (inflightHashes.has(spaceKey)) {
        skipped++;
        continue;
      }
      const cached = await store.hasAnyDimForSpace(
        item.textHash,
        epKey,
        model,
        preferredDim,
      );
      if (cached || inflightHashes.has(spaceKey)) {
        skipped++;
        continue;
      }
      inflightHashes.add(spaceKey);
      claimedSpaces.push(spaceKey);
      toEmbed.push(item);
    }

    if (!toEmbed.length || !isCommitFenceIntact(opts)) {
      return { embedded, skipped, failed };
    }

    const apiKey = opts.apiKey !== undefined ? opts.apiKey : readEmbedApiKey();
    const timeoutMs =
      typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
        ? opts.timeoutMs
        : POST_COMMIT_TIMEOUT_MS;

    const res = await embedTexts({
      settings: cfg,
      apiKey,
      texts: toEmbed.map((x) => x.text),
      isQuery: false,
      timeoutMs,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      pageProtocol: opts.pageProtocol,
    });

    if (!isCommitFenceIntact(opts)) {
      return { embedded, skipped, failed };
    }

    for (let i = 0; i < toEmbed.length; i++) {
      const vec = res.vectors[i];
      if (!vec) {
        failed++;
        continue;
      }
      const stored = await store.putRawVector({
        textHash: toEmbed[i].textHash,
        endpointKey: epKey,
        model,
        raw: vec,
      });
      if (stored) embedded++;
      else failed++;
    }
  } catch {
    // Silent fail-open: post-commit indexing must NEVER throw or spam console.
    failed += Math.max(0, claimedSpaces.length - embedded - failed);
  } finally {
    for (const key of claimedSpaces) {
      inflightHashes.delete(key);
    }
  }

  return { embedded, skipped, failed };
}

export function schedulePostCommitVectorIndex(
  opts: PostCommitVectorIndexOptions,
): Promise<{ embedded: number; skipped: number; failed: number }> {
  return indexNewTurnItems(opts).catch(() => ({ embedded: 0, skipped: 0, failed: 0 }));
}

export async function inspectCampaignVectorStats(
  engine: VectorEngineLike,
  settings: VectorRecallSettings,
  store?: VectorStore,
): Promise<CampaignVectorStats> {
  const cfg = normalizeVectorSettings(settings);
  const activeStore = store ?? getSharedVectorStore();
  const storeCount = await activeStore.count();
  const index = engine.current?.index;
  if (!index) {
    return { totalEligible: 0, cachedCount: 0, pendingCount: 0, storeCount };
  }

  const eligible = collectVectorEligibleItems(buildVectorWhitelistInput(engine, index));
  const epKey = endpointKeyOf(cfg.baseUrl);
  const model = cfg.model.trim();
  const preferredDim =
    resolveRequestDimensions(cfg) ?? activeStore.getLastKnownDim(epKey, model);

  let cachedCount = 0;
  for (const item of eligible) {
    if (await activeStore.hasAnyDimForSpace(item.textHash, epKey, model, preferredDim)) {
      cachedCount++;
    }
  }

  return {
    totalEligible: eligible.length,
    cachedCount,
    pendingCount: Math.max(0, eligible.length - cachedCount),
    storeCount,
  };
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runCampaignBackfill(
  opts: BackfillOptions,
): Promise<BackfillProgress> {
  // Replace any prior running backfill cleanly.
  cancelCampaignBackfill();

  const ac = new AbortController();
  const onCallerAbort = () => ac.abort();
  if (opts.signal?.aborted) {
    const cancelled: BackfillProgress = {
      running: false,
      total: 0,
      done: 0,
      cachedSkipped: 0,
      embedded: 0,
      failed: 0,
      cancelled: true,
    };
    backfillProgress = cancelled;
    opts.onProgress?.({ ...cancelled });
    return cancelled;
  }
  opts.signal?.addEventListener('abort', onCallerAbort, { once: true });

  const startChat = String(opts.host.chatId() ?? '');
  const startBranch = String(opts.engine.campaign()?.branchId ?? '');
  backfillAc = ac;
  backfillFence = { chatId: startChat, branchId: startBranch };

  const isFenceIntact = (): boolean =>
    !ac.signal.aborted &&
    backfillAc === ac &&
    String(opts.host.chatId() ?? '') === startChat &&
    String(opts.engine.campaign()?.branchId ?? '') === startBranch;

  const cfg = normalizeVectorSettings(opts.settings);
  const store = opts.store ?? getSharedVectorStore();
  const epKey = endpointKeyOf(cfg.baseUrl);
  const model = cfg.model.trim();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : readEmbedApiKey();
  const batchSize = Math.max(1, Math.min(50, Math.floor(opts.batchSize ?? 10)));
  const delayMs = Math.max(0, Math.floor(opts.delayMs ?? 350));
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : BACKFILL_TIMEOUT_MS;

  const index = opts.engine.current?.index;
  const eligible = index
    ? collectVectorEligibleItems(buildVectorWhitelistInput(opts.engine, index))
    : [];

  const progress: BackfillProgress = {
    running: true,
    total: eligible.length,
    done: 0,
    cachedSkipped: 0,
    embedded: 0,
    failed: 0,
    cancelled: false,
  };

  const emitProgress = () => {
    backfillProgress = { ...progress };
    try {
      opts.onProgress?.({ ...progress });
    } catch {
      /* progress observer must never break backfill */
    }
  };

  emitProgress();

  try {
    const preferredDim =
      resolveRequestDimensions(cfg) ?? store.getLastKnownDim(epKey, model);

    // Pre-filter already cached, currently in-flight, or duplicate-text items.
    const seenSpaces = new Set<string>();
    const pending: Array<{ item: VectorEligibleItem; spaceKey: string }> = [];

    for (const item of eligible) {
      if (!isFenceIntact()) {
        progress.cancelled = true;
        break;
      }
      const spaceKey = contentSpaceKey(item.textHash, epKey, model);
      if (seenSpaces.has(spaceKey) || inflightHashes.has(spaceKey)) {
        progress.cachedSkipped++;
        progress.done++;
        continue;
      }
      const cached = await store.hasAnyDimForSpace(
        item.textHash,
        epKey,
        model,
        preferredDim,
      );
      if (!isFenceIntact()) {
        progress.cancelled = true;
        break;
      }
      if (cached || inflightHashes.has(spaceKey)) {
        progress.cachedSkipped++;
        progress.done++;
        continue;
      }
      seenSpaces.add(spaceKey);
      pending.push({ item, spaceKey });
    }

    if (progress.cachedSkipped > 0 || progress.cancelled) {
      emitProgress();
    }

    for (let offset = 0; offset < pending.length; offset += batchSize) {
      if (!isFenceIntact()) {
        progress.cancelled = true;
        break;
      }
      if (offset > 0 && delayMs > 0) {
        await abortableDelay(delayMs, ac.signal);
        if (!isFenceIntact()) {
          progress.cancelled = true;
          break;
        }
      }

      const chunk = pending.slice(offset, offset + batchSize);
      const batch: Array<{ item: VectorEligibleItem; spaceKey: string }> = [];
      const claimedSpaces: string[] = [];

      try {
        for (const entry of chunk) {
          if (!isFenceIntact()) {
            progress.cancelled = true;
            break;
          }
          if (inflightHashes.has(entry.spaceKey)) {
            progress.cachedSkipped++;
            progress.done++;
            continue;
          }
          const latestDim =
            resolveRequestDimensions(cfg) ?? store.getLastKnownDim(epKey, model);
          const cachedNow = await store.hasAnyDimForSpace(
            entry.item.textHash,
            epKey,
            model,
            latestDim,
          );
          if (!isFenceIntact()) {
            progress.cancelled = true;
            break;
          }
          if (cachedNow || inflightHashes.has(entry.spaceKey)) {
            progress.cachedSkipped++;
            progress.done++;
            continue;
          }
          inflightHashes.add(entry.spaceKey);
          claimedSpaces.push(entry.spaceKey);
          batch.push(entry);
        }

        if (progress.cancelled) break;
        if (!batch.length) {
          emitProgress();
          continue;
        }

        const embedRes = await embedTexts({
          settings: cfg,
          apiKey,
          texts: batch.map((b) => b.item.text),
          isQuery: false,
          timeoutMs,
          signal: ac.signal,
          fetchImpl: opts.fetchImpl,
          pageProtocol: opts.pageProtocol,
        });

        if (!isFenceIntact()) {
          progress.cancelled = true;
          break;
        }

        for (let i = 0; i < batch.length; i++) {
          if (!isFenceIntact()) {
            progress.cancelled = true;
            break;
          }
          const vec = embedRes.vectors[i];
          if (!vec) {
            progress.failed++;
            progress.done++;
            continue;
          }
          const stored = await store.putRawVector({
            textHash: batch[i].item.textHash,
            endpointKey: epKey,
            model,
            raw: vec,
          });
          if (stored) progress.embedded++;
          else progress.failed++;
          progress.done++;
        }

        emitProgress();
        if (progress.cancelled) break;
      } catch (err) {
        if (
          !isFenceIntact() ||
          (err instanceof VectorClientError && err.code === 'aborted')
        ) {
          progress.cancelled = true;
          break;
        }
        const msg = sanitizeDetail(
          err instanceof Error ? err.message : String(err),
          apiKey,
        );
        progress.failed += batch.length;
        progress.done += batch.length;
        progress.error = msg || '批量建立向量索引失败。';
        emitProgress();
        break;
      } finally {
        for (const key of claimedSpaces) {
          inflightHashes.delete(key);
        }
      }
    }
  } finally {
    opts.signal?.removeEventListener('abort', onCallerAbort);
    progress.running = false;
    if (backfillAc === ac) {
      backfillAc = null;
      backfillFence = null;
    }
    emitProgress();
  }

  return { ...progress };
}

export async function clearVectorCache(store?: VectorStore): Promise<void> {
  const activeStore = store ?? getSharedVectorStore();
  await activeStore.clear();
  if (lastTelemetry !== null) {
    setLastTelemetry(null);
  }
}
