import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VECTOR_RECALL_SETTINGS,
  EMBED_SECRET_PREFIX,
  QWEN3_QUERY_INSTRUCT,
  VECTOR_PRESETS,
  clearEmbedApiKey,
  defaultSimilarityThreshold,
  embedSecretStorageKey,
  endpointKeyOf,
  formatQueryForEmbedding,
  getVectorPreset,
  isQwen3EmbeddingModel,
  normalizeVectorSettings,
  readEmbedApiKey,
  resolveRequestDimensions,
  sanitizeEndpointUrl,
  writeEmbedApiKey,
  type VectorRecallSettings,
} from '../../src/hosts/sillytavern/vector-config';
import {
  DEFAULT_IDB_MAX_VECTORS,
  DEFAULT_MEM_LRU_MAX,
  VECTOR_DB_NAME,
  VECTOR_STORE_NAME,
  VectorStore,
  contentSpaceKey,
  cosineDotInt8,
  getSharedVectorStore,
  normalizeQueryFloat32,
  quantizeUnitInt8,
  vectorCacheKey,
  type StoredVectorRecord,
} from '../../src/hosts/sillytavern/vector-store';
import {
  VectorClientError,
  detectMixedContent,
  embedTexts,
  isLoopbackUrl,
  probeEmbeddingConnection,
} from '../../src/hosts/sillytavern/vector-client';

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomVector(dim: number, rand: () => number): number[] {
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = rand() * 2 - 1;
  }
  return out;
}

function exactCosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

/** Lightweight in-memory IDB mock covering objectStore, byLastUsed/bySpace indexes, cursors & quota injection. */
function createMockIdbFactory(opts?: { failPutWithQuota?: boolean }) {
  const records = new Map<string, StoredVectorRecord>();
  let failPutWithQuota = Boolean(opts?.failPutWithQuota);

  const schedule = (fn: () => void) => queueMicrotask(fn);

  const makeIndex = (name: 'byLastUsed' | 'bySpace', onCursorDone?: () => void) => ({
    getKey(query: string) {
      const req: Record<string, unknown> = {};
      schedule(() => {
        if (name === 'bySpace') {
          for (const rec of records.values()) {
            if (rec.space === query) {
              req.result = rec.key;
              (req.onsuccess as (() => void) | undefined)?.();
              return;
            }
          }
        }
        req.result = undefined;
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req as unknown as IDBRequest<IDBValidKey | undefined>;
    },
    openCursor() {
      const req: Record<string, unknown> = {};
      const sorted = [...records.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      let idx = 0;
      const emit = () => {
        if (idx >= sorted.length) {
          req.result = null;
          (req.onsuccess as (() => void) | undefined)?.();
          onCursorDone?.();
          return;
        }
        const cur = sorted[idx++];
        let continued = false;
        req.result = {
          value: cur,
          primaryKey: cur.key,
          delete() {
            records.delete(cur.key);
          },
          continue() {
            continued = true;
            schedule(emit);
          },
        };
        (req.onsuccess as (() => void) | undefined)?.();
        if (!continued) {
          onCursorDone?.();
        }
      };
      schedule(emit);
      return req as unknown as IDBRequest<IDBCursorWithValue | null>;
    },
  });

  const db = {
    objectStoreNames: { contains: (n: string) => n === VECTOR_STORE_NAME },
    onversionchange: null as (() => void) | null,
    close() {
      /* noop */
    },
    transaction(_storeName: string, _mode?: IDBTransactionMode) {
      const tx: Record<string, unknown> = { error: null };
      let pending = 0;
      let aborted = false;
      const finishIfDone = () => {
        if (pending === 0) {
          schedule(() => {
            if (aborted) (tx.onabort as (() => void) | undefined)?.();
            else (tx.oncomplete as (() => void) | undefined)?.();
          });
        }
      };
      const wrapOp = <T>(work: () => T, onErr?: () => DOMException | null) => {
        pending++;
        const req: Record<string, unknown> = { error: null };
        schedule(() => {
          const err = onErr?.() ?? null;
          if (err) {
            aborted = true;
            req.error = err;
            tx.error = err;
            (req.onerror as (() => void) | undefined)?.();
          } else {
            req.result = work();
            (req.onsuccess as (() => void) | undefined)?.();
          }
          pending--;
          finishIfDone();
        });
        return req as unknown as IDBRequest<T>;
      };
      const store = {
        indexNames: { contains: () => true },
        createIndex: () => undefined,
        get: (key: string) => wrapOp(() => records.get(key)),
        put: (rec: StoredVectorRecord) =>
          wrapOp(
            () => {
              records.set(rec.key, { ...rec, q: new Int8Array(rec.q) });
              return rec.key;
            },
            () => (failPutWithQuota ? new DOMException('Quota exceeded', 'QuotaExceededError') : null),
          ),
        count: () => wrapOp(() => records.size),
        clear: () =>
          wrapOp(() => {
            records.clear();
            return undefined;
          }),
        index: (name: 'byLastUsed' | 'bySpace') => {
          if (name === 'byLastUsed') {
            return {
              ...makeIndex(name),
              openCursor() {
                pending++;
                const idxObj = makeIndex(name, () => {
                  pending--;
                  finishIfDone();
                });
                return idxObj.openCursor();
              },
            };
          }
          return makeIndex(name);
        },
      };
      tx.objectStore = () => store;
      return tx as unknown as IDBTransaction;
    },
  };

  const factory = {
    open(_name: string, _version?: number) {
      const req: Record<string, unknown> = { result: db };
      schedule(() => {
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    records,
    setFailPutWithQuota(v: boolean) {
      failPutWithQuota = v;
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('M20 vector-config: presets, sanitization, Qwen3 prefix & local-only secrets', () => {
  it('defines the exact 6 paid-first presets in order with accurate dimensions and never claims permanent free', () => {
    expect(VECTOR_PRESETS.map((p) => p.id)).toEqual([
      'siliconflow_qwen3_8b',
      'siliconflow_qwen3_4b',
      'siliconflow_bge_m3_pro',
      'siliconflow_bge_m3_free',
      'ollama_local',
      'custom',
    ]);

    expect(VECTOR_PRESETS[0]).toMatchObject({
      id: 'siliconflow_qwen3_8b',
      label: '硅基流动 · Qwen3-Embedding-8B（推荐 · 付费稳态）',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
      supportsDimensions: true,
      requiresKey: true,
    });
    expect(VECTOR_PRESETS[1]).toMatchObject({
      id: 'siliconflow_qwen3_4b',
      label: '硅基流动 · Qwen3-Embedding-4B（付费轻量）',
      model: 'Qwen/Qwen3-Embedding-4B',
      dimensions: 1024,
      supportsDimensions: true,
      requiresKey: true,
    });
    expect(VECTOR_PRESETS[2]).toMatchObject({
      id: 'siliconflow_bge_m3_pro',
      label: '硅基流动 · Pro/BAAI/bge-m3（付费经典）',
      model: 'Pro/BAAI/bge-m3',
      dimensions: null,
      supportsDimensions: false,
      requiresKey: true,
    });
    expect(VECTOR_PRESETS[3]).toMatchObject({
      id: 'siliconflow_bge_m3_free',
      label: '硅基流动 · BAAI/bge-m3（免费通道 · 有限速）',
      model: 'BAAI/bge-m3',
      dimensions: null,
      supportsDimensions: false,
      requiresKey: true,
    });
    expect(VECTOR_PRESETS[4]).toMatchObject({
      id: 'ollama_local',
      label: '本地 Ollama（本机零费用）',
      baseUrl: 'http://127.0.0.1:11434/v1/embeddings',
      model: 'bge-m3',
      dimensions: null,
      supportsDimensions: false,
      requiresKey: false,
    });
    expect(VECTOR_PRESETS[5]).toMatchObject({
      id: 'custom',
      label: 'OpenAI / 自定义兼容接口',
      baseUrl: '',
      model: '',
      dimensions: null,
      supportsDimensions: true,
      requiresKey: false,
    });

    for (const p of VECTOR_PRESETS) {
      expect(`${p.label} ${p.note}`).not.toMatch(/永久免费|permanent\s+free/i);
    }

    expect(DEFAULT_VECTOR_RECALL_SETTINGS).toEqual({
      enabled: false,
      presetId: 'siliconflow_qwen3_8b',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
    });
    expect(getVectorPreset('nonexistent').id).toBe('siliconflow_qwen3_8b');
  });

  it('enforces resolveRequestDimensions per preset and positive integer <= 8192', () => {
    expect(resolveRequestDimensions(DEFAULT_VECTOR_RECALL_SETTINGS)).toBe(1024);
    expect(
      resolveRequestDimensions({
        enabled: true,
        presetId: 'siliconflow_qwen3_4b',
        baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
        model: 'Qwen/Qwen3-Embedding-4B',
        dimensions: 1024,
      }),
    ).toBe(1024);

    // Non-dimension presets always omit dimensions even if manually set
    for (const presetId of ['siliconflow_bge_m3_pro', 'siliconflow_bge_m3_free', 'ollama_local'] as const) {
      const p = getVectorPreset(presetId);
      expect(
        resolveRequestDimensions({
          enabled: true,
          presetId,
          baseUrl: p.baseUrl,
          model: p.model,
          dimensions: 1024,
        }),
      ).toBeUndefined();
    }

    // Custom preset sends only valid positive integers <= 8192
    const customBase: VectorRecallSettings = {
      enabled: true,
      presetId: 'custom',
      baseUrl: 'https://api.example.com/v1/embeddings',
      model: 'text-embedding-3-small',
      dimensions: null,
    };
    expect(resolveRequestDimensions({ ...customBase, dimensions: 512 })).toBe(512);
    expect(resolveRequestDimensions({ ...customBase, dimensions: 8192 })).toBe(8192);
    expect(resolveRequestDimensions({ ...customBase, dimensions: null })).toBeUndefined();
    expect(resolveRequestDimensions({ ...customBase, dimensions: 0 })).toBeUndefined();
    expect(resolveRequestDimensions({ ...customBase, dimensions: -64 })).toBeUndefined();
    expect(resolveRequestDimensions({ ...customBase, dimensions: 512.5 })).toBeUndefined();
    expect(resolveRequestDimensions({ ...customBase, dimensions: 8193 })).toBeUndefined();
  });

  it('sanitizes endpoint URLs, rejects embedded credentials, and strips unknown/secret fields in normalizeVectorSettings', () => {
    const clean = sanitizeEndpointUrl('https://api.siliconflow.cn/v1/embeddings///?foo=bar#frag');
    expect(clean).toEqual({ ok: true, url: 'https://api.siliconflow.cn/v1/embeddings' });
    expect(endpointKeyOf('https://api.siliconflow.cn/v1/embeddings/')).toBe(
      endpointKeyOf('https://api.siliconflow.cn/v1/embeddings?x=1#y'),
    );
    expect(endpointKeyOf('https://api.siliconflow.cn/v1/embeddings')).toHaveLength(16);

    expect(sanitizeEndpointUrl('https://alice:hunter2@api.siliconflow.cn/v1/embeddings').ok).toBe(false);
    expect(sanitizeEndpointUrl('ftp://api.siliconflow.cn/v1/embeddings').ok).toBe(false);
    expect(sanitizeEndpointUrl('javascript:alert(1)').ok).toBe(false);
    expect(sanitizeEndpointUrl('').ok).toBe(false);

    const fakeSecret = ['sk', 'should', 'never', 'persist'].join('-');
    const normalized = normalizeVectorSettings({
      enabled: true,
      presetId: 'siliconflow_bge_m3_pro',
      baseUrl: 'https://user:pass@evil.example/v1/embeddings',
      model: 'Pro/BAAI/bge-m3',
      dimensions: 1024,
      apiKey: fakeSecret,
      token: fakeSecret,
      extraField: 'strip-me',
    });
    expect(normalized).toEqual({
      enabled: true,
      presetId: 'siliconflow_bge_m3_pro',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Pro/BAAI/bge-m3',
      dimensions: null,
    });
    expect(Object.keys(normalized).sort()).toEqual([
      'baseUrl',
      'dimensions',
      'enabled',
      'model',
      'presetId',
    ]);
    expect(JSON.stringify(normalized)).not.toContain(fakeSecret);
  });

  it('applies Qwen3 asymmetric query prefix and per-model similarity thresholds accurately', () => {
    expect(isQwen3EmbeddingModel('Qwen/Qwen3-Embedding-8B')).toBe(true);
    expect(isQwen3EmbeddingModel('Qwen/Qwen3-Embedding-4B')).toBe(true);
    expect(isQwen3EmbeddingModel('qwen3_embedding:latest')).toBe(true);
    expect(isQwen3EmbeddingModel('Pro/BAAI/bge-m3')).toBe(false);
    expect(isQwen3EmbeddingModel('BAAI/bge-m3')).toBe(false);
    expect(isQwen3EmbeddingModel('text-embedding-3-small')).toBe(false);

    const q = '  昨夜钟楼里谁拿走了钥匙？  ';
    const formattedQwen = formatQueryForEmbedding(q, 'Qwen/Qwen3-Embedding-8B');
    expect(formattedQwen).toBe(`${QWEN3_QUERY_INSTRUCT}昨夜钟楼里谁拿走了钥匙？`);
    // Idempotent when already prefixed
    expect(formatQueryForEmbedding(formattedQwen, 'Qwen/Qwen3-Embedding-8B')).toBe(formattedQwen);
    // Pure text for BGE-M3
    expect(formatQueryForEmbedding(q, 'Pro/BAAI/bge-m3')).toBe('昨夜钟楼里谁拿走了钥匙？');

    expect(defaultSimilarityThreshold('Pro/BAAI/bge-m3')).toBe(0.45);
    expect(defaultSimilarityThreshold('BAAI/bge-m3')).toBe(0.45);
    expect(defaultSimilarityThreshold('bge-m3')).toBe(0.45);
    expect(defaultSimilarityThreshold('Qwen/Qwen3-Embedding-8B')).toBe(0.39);
    expect(defaultSimilarityThreshold('Qwen/Qwen3-Embedding-4B')).toBe(0.39);
    expect(defaultSimilarityThreshold('text-embedding-3-large')).toBe(0.39);
    expect(defaultSimilarityThreshold('nomic-embed-text')).toBe(0.40);
  });

  it('stores local-only API keys under canon-embed-secret.v1.<owner>, accepts pk-/sk-, and fails closed on empty owner', () => {
    const store = createMemoryStorage();
    const pkToken = ['pk', 'live', '9a8b7c6d5e4f3210'].join('-');
    const skToken = ['sk', 'live', '1122334455667788'].join('-');
    const owner = 'user_hash_abc123';

    expect(EMBED_SECRET_PREFIX).toBe('canon-embed-secret.v1.');
    const storageKey = embedSecretStorageKey(owner);
    expect(storageKey).toBe('canon-embed-secret.v1.user_hash_abc123');
    expect(storageKey.startsWith('canon-panel.v1.')).toBe(false);

    // pk- token round-trip
    expect(writeEmbedApiKey(`  ${pkToken}  `, owner, store)).toBe(true);
    expect(readEmbedApiKey(owner, store)).toBe(pkToken);
    expect([...store.map.keys()]).toEqual([storageKey]);
    expect([...store.map.keys()].every((k) => !k.startsWith('canon-panel.v1.'))).toBe(true);

    // sk- token overwrite & clear
    expect(writeEmbedApiKey(skToken, owner, store)).toBe(true);
    expect(readEmbedApiKey(owner, store)).toBe(skToken);
    clearEmbedApiKey(owner, store);
    expect(readEmbedApiKey(owner, store)).toBe('');
    expect(store.map.size).toBe(0);

    // Writing empty trims and removes key
    expect(writeEmbedApiKey(pkToken, owner, store)).toBe(true);
    expect(writeEmbedApiKey('   ', owner, store)).toBe(true);
    expect(store.map.size).toBe(0);

    // Fail closed on empty owner
    expect(embedSecretStorageKey('')).toBe('');
    expect(embedSecretStorageKey('   ')).toBe('');
    expect(writeEmbedApiKey(pkToken, '', store)).toBe(false);
    expect(readEmbedApiKey('', store)).toBe('');
    expect(store.map.size).toBe(0);

    // Graceful failure if storage throws
    const brokenStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(writeEmbedApiKey(pkToken, owner, brokenStorage)).toBe(false);
    expect(readEmbedApiKey(owner, brokenStorage)).toBe('');
    expect(() => clearEmbedApiKey(owner, brokenStorage)).not.toThrow();
  });
});

describe('M20 vector-store: Int8 quantization, anti-NaN/zero guardrail, speed & LRU/IDB eviction', () => {
  it('preserves > 0.995 cosine correlation on 1024-dim vectors and clamps output to [-1, 1]', () => {
    const rand = makePrng(20260420);
    const dim = 1024;
    const queryRaw = randomVector(dim, rand);
    const queryUnit = normalizeQueryFloat32(queryRaw)!;
    expect(queryUnit).toBeInstanceOf(Float32Array);

    const exacts: number[] = [];
    const quants: number[] = [];
    for (let i = 0; i < 60; i++) {
      // Mix positively correlated, negatively correlated, and random directions
      const docRaw = randomVector(dim, rand).map((v, idx) =>
        i % 3 === 0 ? v * 0.5 + queryRaw[idx] * 0.5 : i % 3 === 1 ? v * 0.5 - queryRaw[idx] * 0.5 : v,
      );
      const qv = quantizeUnitInt8(docRaw)!;
      expect(qv).not.toBeNull();
      expect(qv.q).toBeInstanceOf(Int8Array);
      expect(qv.q.length).toBe(dim);

      const exact = exactCosine(queryRaw, docRaw);
      const approx = cosineDotInt8(queryUnit, qv.q, qv.scale);
      expect(approx).toBeGreaterThanOrEqual(-1);
      expect(approx).toBeLessThanOrEqual(1);
      expect(Math.abs(exact - approx)).toBeLessThan(0.015);
      exacts.push(exact);
      quants.push(approx);
    }

    // Pearson correlation between exact float64 cosine and Int8 cosineDotInt8
    const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const mx = mean(exacts);
    const my = mean(quants);
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < exacts.length; i++) {
      const a = exacts[i] - mx;
      const b = quants[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    const corr = num / Math.sqrt(dx * dy);
    expect(corr).toBeGreaterThan(0.995);

    // Strict [-1, 1] clamp & mismatch safety
    const selfQ = quantizeUnitInt8(queryRaw)!;
    expect(cosineDotInt8(queryUnit, selfQ.q, selfQ.scale * 2)).toBe(1);
    expect(cosineDotInt8(queryUnit, selfQ.q, -selfQ.scale * 2)).toBe(-1);
    expect(cosineDotInt8(queryUnit, new Int8Array(8), 0.01)).toBe(0);
    expect(cosineDotInt8(queryUnit, selfQ.q, Number.NaN)).toBe(0);
  });

  it('rejects NaN, Infinity, empty, and zero/near-zero vectors without writing any rows', async () => {
    expect(quantizeUnitInt8([])).toBeNull();
    expect(quantizeUnitInt8([0, 0, 0, 0])).toBeNull();
    expect(quantizeUnitInt8([1e-15, -1e-15, 0])).toBeNull();
    expect(quantizeUnitInt8([1, Number.NaN, 2])).toBeNull();
    expect(quantizeUnitInt8([1, Number.POSITIVE_INFINITY, 2])).toBeNull();
    expect(quantizeUnitInt8([1, Number.NEGATIVE_INFINITY, 2])).toBeNull();

    expect(normalizeQueryFloat32([])).toBeNull();
    expect(normalizeQueryFloat32([0, 0, 0])).toBeNull();
    expect(normalizeQueryFloat32([1, Number.NaN])).toBeNull();
    expect(normalizeQueryFloat32([Number.POSITIVE_INFINITY, 1])).toBeNull();

    const store = new VectorStore({ idbFactory: null });
    expect(
      await store.putRawVector({
        textHash: 'h1',
        endpointKey: 'ep1',
        model: 'Qwen/Qwen3-Embedding-8B',
        raw: [0, 0, 0, 0],
      }),
    ).toBeNull();
    expect(
      await store.putRawVector({
        textHash: 'h2',
        endpointKey: 'ep1',
        model: 'Qwen/Qwen3-Embedding-8B',
        raw: [0.5, Number.NaN, 0.2],
      }),
    ).toBeNull();
    expect(
      await store.putRawVector({
        textHash: 'h3',
        endpointKey: 'ep1',
        model: 'Qwen/Qwen3-Embedding-8B',
        raw: [0.5, Number.POSITIVE_INFINITY, 0.2],
      }),
    ).toBeNull();
    expect(await store.count()).toBe(0);
  });

  it('scans 3,000 x 1024 Int8 vectors rapidly in-memory', () => {
    const rand = makePrng(99);
    const dim = 1024;
    const count = 3000;
    const queryUnit = normalizeQueryFloat32(randomVector(dim, rand))!;
    const corpus: { q: Int8Array; scale: number }[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const qv = quantizeUnitInt8(randomVector(dim, rand))!;
      corpus[i] = { q: qv.q, scale: qv.scale };
    }

    const t0 = performance.now();
    let best = -2;
    for (let i = 0; i < count; i++) {
      const score = cosineDotInt8(queryUnit, corpus[i].q, corpus[i].scale);
      if (score > best) best = score;
    }
    const elapsedMs = performance.now() - t0;

    expect(best).toBeGreaterThanOrEqual(-1);
    expect(best).toBeLessThanOrEqual(1);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('maintains bounded memory LRU, tracks lastKnownDim, and performs lazy IDB eviction', async () => {
    expect(VECTOR_DB_NAME).toBe('canon-semantic-vectors-v1');
    expect(VECTOR_STORE_NAME).toBe('vectors');
    expect(DEFAULT_IDB_MAX_VECTORS).toBe(8000);
    expect(DEFAULT_MEM_LRU_MAX).toBe(3500);
    expect(getSharedVectorStore()).toBe(getSharedVectorStore());

    // Memory-only fallback LRU eviction order
    const memStore = new VectorStore({ idbFactory: null, maxMemEntries: 3 });
    const ep = 'ep_abcd';
    const model = 'Qwen/Qwen3-Embedding-8B';
    await memStore.putRawVector({ textHash: 'a', endpointKey: ep, model, raw: [1, 0, 0, 0], now: 100 });
    await memStore.putRawVector({ textHash: 'b', endpointKey: ep, model, raw: [0, 1, 0, 0], now: 200 });
    await memStore.putRawVector({ textHash: 'c', endpointKey: ep, model, raw: [0, 0, 1, 0], now: 300 });
    expect(memStore.getLastKnownDim(ep, model)).toBe(4);
    expect(await memStore.hasAnyDimForSpace('a', ep, model)).toBe(true);
    expect(contentSpaceKey('a', ep, model)).toBe(`a|${ep}|${model}`);

    // Touch 'a' so 'b' becomes least-recently-used
    const keyA = vectorCacheKey('a', ep, model, 4);
    const keyB = vectorCacheKey('b', ep, model, 4);
    const keyC = vectorCacheKey('c', ep, model, 4);
    const keyD = vectorCacheKey('d', ep, model, 4);
    expect(await memStore.getByExactKey(keyA)).toBeDefined();

    await memStore.putRawVector({ textHash: 'd', endpointKey: ep, model, raw: [0, 0, 0, 1], now: 400 });
    expect(await memStore.count()).toBe(3);
    expect(await memStore.getByExactKey(keyB)).toBeUndefined();
    const batch = await memStore.getManyByExactKeys([keyA, keyB, keyC, keyD]);
    expect([...batch.keys()].sort()).toEqual([keyA, keyC, keyD].sort());

    await memStore.clear();
    expect(await memStore.count()).toBe(0);
    expect(memStore.getLastKnownDim(ep, model)).toBeUndefined();

    // Mock IDB path with lazy eviction & hydration
    const mockIdb = createMockIdbFactory();
    const idbStore = new VectorStore({
      idbFactory: mockIdb.factory,
      maxIdbEntries: 4,
      maxMemEntries: 2,
    });
    for (let i = 1; i <= 6; i++) {
      await idbStore.putRawVector({
        textHash: `h${i}`,
        endpointKey: ep,
        model,
        raw: [i, 1, 0, 0],
        now: i * 1000,
      });
      await new Promise((r) => setTimeout(r, 5));
    }
    // Lazy prune trims oldest lastUsedAt records down to maxIdbEntries (4)
    expect(await idbStore.count()).toBeLessThanOrEqual(4);
    expect(mockIdb.records.has(vectorCacheKey('h1', ep, model, 4))).toBe(false);
    expect(mockIdb.records.has(vectorCacheKey('h6', ep, model, 4))).toBe(true);
    // Record evicted from 2-slot memory LRU is still hydrated from IDB
    expect(await idbStore.hasAnyDimForSpace('h4', ep, model)).toBe(true);
    const hydrated = await idbStore.getByExactKey(vectorCacheKey('h4', ep, model, 4));
    expect(hydrated?.dim).toBe(4);

    // QuotaExceededError never throws or breaks memory cache
    mockIdb.setFailPutWithQuota(true);
    const saved = await idbStore.putRawVector({
      textHash: 'h_quota',
      endpointKey: ep,
      model,
      raw: [2, 3, 4, 5],
      now: 99999,
    });
    expect(saved).not.toBeNull();
    expect(await idbStore.getByExactKey(vectorCacheKey('h_quota', ep, model, 4))).toBeDefined();
  });
});

describe('M20 vector-client: mock fetchImpl, prefix routing, timeouts, error classification & redaction', () => {
  const qwenSettings: VectorRecallSettings = {
    ...DEFAULT_VECTOR_RECALL_SETTINGS,
    enabled: true,
  };
  const bgeProSettings: VectorRecallSettings = {
    enabled: true,
    presetId: 'siliconflow_bge_m3_pro',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'Pro/BAAI/bge-m3',
    dimensions: null,
  };
  const ollamaSettings: VectorRecallSettings = {
    enabled: true,
    presetId: 'ollama_local',
    baseUrl: 'http://127.0.0.1:11434/v1/embeddings',
    model: 'bge-m3',
    dimensions: null,
  };

  it('applies Qwen3 query prefix ONLY for isQuery:true on Qwen3, never on docs, probes, or bge-m3, and sends dimensions properly', async () => {
    const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
    const fakeKey = ['pk', 'unit', '0123456789abcdef'].join('-');
    const mockFetch: typeof fetch = async (input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url: String(input), init: init!, body: parsedBody });
      const inputs = Array.isArray(parsedBody.input) ? parsedBody.input : [parsedBody.input];
      // Return intentionally reversed index order to verify sorting
      const data = inputs
        .map((_, idx) => ({ index: idx, embedding: [idx + 1, 0.5, 0.25, 0.1] }))
        .reverse();
      return jsonResponse({ data }, 200);
    };

    // 1. Qwen3 query -> includes QWEN3_QUERY_INSTRUCT & dimensions: 1024 & cors/omit/no-store
    const qRes = await embedTexts({
      settings: qwenSettings,
      apiKey: fakeKey,
      texts: ['谁拿走了地窖钥匙？'],
      isQuery: true,
      fetchImpl: mockFetch,
    });
    expect(qRes.dim).toBe(4);
    expect(calls[0].init).toMatchObject({
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    });
    expect(calls[0].body.dimensions).toBe(1024);
    expect(calls[0].body.input).toEqual([`${QWEN3_QUERY_INSTRUCT}谁拿走了地窖钥匙？`]);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${fakeKey}`);

    // 2. Qwen3 document batch -> NO query prefix, sorted by index
    const dRes = await embedTexts({
      settings: qwenSettings,
      apiKey: fakeKey,
      texts: ['第一条线索', '第二条承诺'],
      isQuery: false,
      fetchImpl: mockFetch,
    });
    expect(calls[1].body.input).toEqual(['第一条线索', '第二条承诺']);
    expect(dRes.vectors[0][0]).toBe(1);
    expect(dRes.vectors[1][0]).toBe(2);

    // 3. probeEmbeddingConnection on Qwen3 -> pure 'hello', NEVER prefixed
    const probeRes = await probeEmbeddingConnection({
      settings: qwenSettings,
      apiKey: fakeKey,
      fetchImpl: mockFetch,
    });
    expect(probeRes.ok).toBe(true);
    expect(calls[2].body.input).toEqual(['hello']);

    // 4. BGE-M3 Pro query -> NO Qwen3 prefix, NO dimensions field
    await embedTexts({
      settings: bgeProSettings,
      apiKey: fakeKey,
      texts: ['谁拿走了地窖钥匙？'],
      isQuery: true,
      fetchImpl: mockFetch,
    });
    expect(calls[3].body.input).toEqual(['谁拿走了地窖钥匙？']);
    expect('dimensions' in calls[3].body).toBe(false);

    // 5. Local Ollama without key -> NO Authorization header, NO dimensions field
    await embedTexts({
      settings: ollamaSettings,
      texts: ['本地段落'],
      isQuery: false,
      fetchImpl: mockFetch,
    });
    expect('Authorization' in (calls[4].init.headers as Record<string, string>)).toBe(false);
    expect('dimensions' in calls[4].body).toBe(false);
  });

  it('rejects missing key for requiresKey preset BEFORE making any network call', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      return jsonResponse({ data: [{ index: 0, embedding: [1, 2] }] });
    };

    await expect(
      embedTexts({
        settings: qwenSettings,
        apiKey: '',
        texts: ['test'],
        fetchImpl: mockFetch,
      }),
    ).rejects.toMatchObject({ name: 'VectorClientError', code: 'auth' });
    expect(fetchCalls).toBe(0);
  });

  it('classifies 2.5s timeout as timeout without leaking unhandled rejections', async () => {
    vi.useFakeTimers();
    const fakeKey = ['pk', 'timeout', 'abcdef123456'].join('-');
    const hangingFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    const p = embedTexts({
      settings: qwenSettings,
      apiKey: fakeKey,
      texts: ['慢查询'],
      isQuery: true,
      fetchImpl: hangingFetch,
    });
    const assertion = expect(p).rejects.toMatchObject({
      name: 'VectorClientError',
      code: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(2600);
    await assertion;
  });

  it('classifies 401 as auth with ZERO echo of pk- key even when provider echoes it in body', async () => {
    const pkSecret = ['pk', 'echo', '9988776655443322'].join('-');
    const mockFetch: typeof fetch = async () =>
      jsonResponse(
        {
          error: {
            message: `Invalid API key provided: ${pkSecret} (Authorization: Bearer ${pkSecret})`,
          },
        },
        401,
      );

    let caught: unknown;
    try {
      await embedTexts({
        settings: qwenSettings,
        apiKey: pkSecret,
        texts: ['check'],
        fetchImpl: mockFetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(VectorClientError);
    const vErr = caught as VectorClientError;
    expect(vErr.code).toBe('auth');
    expect(vErr.status).toBe(401);
    expect(vErr.message).not.toContain(pkSecret);
    expect(vErr.hint).not.toContain(pkSecret);

    // probeEmbeddingConnection also returns sanitized auth failure with zero key echo
    const probe = await probeEmbeddingConnection({
      settings: qwenSettings,
      apiKey: pkSecret,
      fetchImpl: mockFetch,
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) {
      expect(probe.code).toBe('auth');
      expect(probe.message).not.toContain(pkSecret);
      expect(probe.hint).not.toContain(pkSecret);
    }
  });

  it('classifies 429 rate_limit, 400 dimensions bad_request, 500 server, and invalid/zero vector responses', async () => {
    const key = ['sk', 'unit', 'aabbccddeeff'].join('-');

    await expect(
      embedTexts({
        settings: qwenSettings,
        apiKey: key,
        texts: ['a'],
        fetchImpl: async () => jsonResponse({ error: { message: 'RPM limit reached' } }, 429),
      }),
    ).rejects.toMatchObject({ code: 'rate_limit', status: 429 });

    let badReqErr: VectorClientError | undefined;
    try {
      await embedTexts({
        settings: qwenSettings,
        apiKey: key,
        texts: ['a'],
        fetchImpl: async () => jsonResponse({ error: { message: 'unsupported dimensions' } }, 400),
      });
    } catch (e) {
      badReqErr = e as VectorClientError;
    }
    expect(badReqErr?.code).toBe('bad_request');
    expect(badReqErr?.hint).toMatch(/dimensions/i);

    await expect(
      embedTexts({
        settings: qwenSettings,
        apiKey: key,
        texts: ['a'],
        fetchImpl: async () => jsonResponse({ error: { message: 'internal error' } }, 502),
      }),
    ).rejects.toMatchObject({ code: 'server', status: 502 });

    await expect(
      embedTexts({
        settings: qwenSettings,
        apiKey: key,
        texts: ['a'],
        fetchImpl: async () => jsonResponse({ data: [{ index: 0, embedding: [0, 0, 0, 0] }] }, 200),
      }),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('classifies TypeError on loopback:11434 with OLLAMA_ORIGINS=* hint and enforces Mixed Content blocking', async () => {
    expect(isLoopbackUrl('http://127.0.0.1:11434/v1/embeddings')).toBe(true);
    expect(isLoopbackUrl('http://localhost:11434/v1/embeddings')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:11434/v1/embeddings')).toBe(true);
    expect(isLoopbackUrl('http://192.168.1.5:11434/v1/embeddings')).toBe(false);

    expect(detectMixedContent('http://192.168.1.5:11434/v1/embeddings', 'https:')).toBe(true);
    expect(detectMixedContent('http://127.0.0.1:11434/v1/embeddings', 'https:')).toBe(false);
    expect(detectMixedContent('https://api.siliconflow.cn/v1/embeddings', 'https:')).toBe(false);
    expect(detectMixedContent('http://192.168.1.5:11434/v1/embeddings', 'http:')).toBe(false);

    // TypeError on 127.0.0.1:11434 -> cors_or_network with OLLAMA_ORIGINS=* hint
    let ollamaErr: VectorClientError | undefined;
    try {
      await embedTexts({
        settings: ollamaSettings,
        texts: ['hello'],
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      });
    } catch (e) {
      ollamaErr = e as VectorClientError;
    }
    expect(ollamaErr?.code).toBe('cors_or_network');
    expect(ollamaErr?.hint).toContain('OLLAMA_ORIGINS=*');

    // https: page -> http://192.168.1.5 -> mixed_content BEFORE calling fetch
    let fetchCalls = 0;
    await expect(
      embedTexts({
        settings: {
          enabled: true,
          presetId: 'custom',
          baseUrl: 'http://192.168.1.5:11434/v1/embeddings',
          model: 'bge-m3',
          dimensions: null,
        },
        texts: ['hello'],
        pageProtocol: 'https:',
        fetchImpl: async () => {
          fetchCalls++;
          return jsonResponse({ data: [{ index: 0, embedding: [1, 2] }] });
        },
      }),
    ).rejects.toMatchObject({ code: 'mixed_content' });
    expect(fetchCalls).toBe(0);
  });
});
