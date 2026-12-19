import { sha256 } from '../../core';
import { account } from './world-files';

export type VectorPresetId =
  | 'siliconflow_qwen3_8b'
  | 'siliconflow_qwen3_4b'
  | 'siliconflow_bge_m3_pro'
  | 'siliconflow_bge_m3_free'
  | 'ollama_local'
  | 'custom';

export interface VectorPreset {
  id: VectorPresetId;
  label: string;
  note: string;
  baseUrl: string;
  model: string;
  dimensions: number | null;
  supportsDimensions: boolean;
  requiresKey: boolean;
}

export const MAX_VECTOR_DIMENSIONS = 8192;

export const VECTOR_PRESETS: readonly VectorPreset[] = [
  {
    id: 'siliconflow_qwen3_8b',
    label: '硅基流动 · Qwen3-Embedding-8B（推荐 · 付费稳态）',
    note: '中文与多语言长文本语义召回表现最佳，按量付费、配额稳定，默认输出 1024 维向量。',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'Qwen/Qwen3-Embedding-8B',
    dimensions: 1024,
    supportsDimensions: true,
    requiresKey: true,
  },
  {
    id: 'siliconflow_qwen3_4b',
    label: '硅基流动 · Qwen3-Embedding-4B（付费轻量）',
    note: '更低延迟与单价的 Qwen3 轻量版本，按量付费，默认输出 1024 维向量。',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'Qwen/Qwen3-Embedding-4B',
    dimensions: 1024,
    supportsDimensions: true,
    requiresKey: true,
  },
  {
    id: 'siliconflow_bge_m3_pro',
    label: '硅基流动 · Pro/BAAI/bge-m3（付费经典）',
    note: '经典中文/多语言检索模型，付费通道更稳定，固定 1024 维（请求不传 dimensions）。',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'Pro/BAAI/bge-m3',
    dimensions: null,
    supportsDimensions: false,
    requiresKey: true,
  },
  {
    id: 'siliconflow_bge_m3_free',
    label: '硅基流动 · BAAI/bge-m3（免费通道 · 有限速）',
    note: '第三方当前提供的限速体验通道，配额与规则可能随时调整；若频繁触发 429 建议切回付费档或本地 Ollama。',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'BAAI/bge-m3',
    dimensions: null,
    supportsDimensions: false,
    requiresKey: true,
  },
  {
    id: 'ollama_local',
    label: '本地 Ollama（本机零费用）',
    note: '完全运行在本机，无需外部密钥；需先拉取模型（如 ollama pull bge-m3），跨端口访问需设置 OLLAMA_ORIGINS=*。',
    baseUrl: 'http://127.0.0.1:11434/v1/embeddings',
    model: 'bge-m3',
    dimensions: null,
    supportsDimensions: false,
    requiresKey: false,
  },
  {
    id: 'custom',
    label: 'OpenAI / 自定义兼容接口',
    note: '支持任意 OpenAI 兼容 /v1/embeddings 接口；是否需要密钥与 dimensions 取决于所选服务商。',
    baseUrl: '',
    model: '',
    dimensions: null,
    supportsDimensions: true,
    requiresKey: false,
  },
];

const PRESET_MAP = new Map<VectorPresetId, VectorPreset>(
  VECTOR_PRESETS.map((preset) => [preset.id, preset]),
);

/** Non-secret persisted vector recall configuration (stored in StSettings.vectorRecall; NEVER stores API keys). */
export interface VectorRecallSettings {
  enabled: boolean;
  presetId: VectorPresetId;
  baseUrl: string;
  model: string;
  dimensions: number | null;
}

export const DEFAULT_VECTOR_RECALL_SETTINGS: VectorRecallSettings = {
  enabled: false,
  presetId: 'siliconflow_qwen3_8b',
  baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
  model: 'Qwen/Qwen3-Embedding-8B',
  dimensions: 1024,
};

export function getVectorPreset(id: string): VectorPreset {
  return PRESET_MAP.get(id as VectorPresetId) ?? VECTOR_PRESETS[0];
}

export function sanitizeEndpointUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: '接口地址不能为空。' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '接口地址格式无效，请输入完整的 http:// 或 https:// 地址。' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '接口地址仅支持 http:// 或 https:// 协议。' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: '接口地址缺少有效主机名。' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '接口地址不允许包含内嵌账号或密码（user:pass@）。' };
  }
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${parsed.origin}${cleanPath}` };
}

export function endpointKeyOf(baseUrl: string): string {
  const sanitized = sanitizeEndpointUrl(baseUrl);
  return sha256(sanitized.ok ? sanitized.url : '').slice(0, 16);
}

function normalizeDimensionsField(raw: unknown, preset: VectorPreset): number | null {
  if (!preset.supportsDimensions && preset.id !== 'custom') return null;
  if (raw === undefined) return preset.dimensions;
  if (raw === null || raw === '') return null;
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : NaN;
  if (Number.isInteger(n) && n > 0 && n <= MAX_VECTOR_DIMENSIONS) {
    return n;
  }
  return null;
}

export function normalizeVectorSettings(raw: unknown): VectorRecallSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_VECTOR_RECALL_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const presetId: VectorPresetId =
    typeof obj.presetId === 'string' && PRESET_MAP.has(obj.presetId as VectorPresetId)
      ? (obj.presetId as VectorPresetId)
      : DEFAULT_VECTOR_RECALL_SETTINGS.presetId;
  const preset = getVectorPreset(presetId);

  let baseUrl = preset.baseUrl;
  if (typeof obj.baseUrl === 'string' && obj.baseUrl.trim()) {
    const sanitized = sanitizeEndpointUrl(obj.baseUrl);
    if (sanitized.ok) {
      baseUrl = sanitized.url;
    }
  }

  const model =
    typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : preset.model;

  const dimensions = normalizeDimensionsField(obj.dimensions, preset);

  return {
    enabled: Boolean(obj.enabled),
    presetId,
    baseUrl,
    model,
    dimensions,
  };
}

export function resolveRequestDimensions(cfg: VectorRecallSettings): number | undefined {
  const preset = getVectorPreset(cfg.presetId);
  if (!preset.supportsDimensions && cfg.presetId !== 'custom') return undefined;
  if (
    typeof cfg.dimensions === 'number' &&
    Number.isInteger(cfg.dimensions) &&
    cfg.dimensions > 0 &&
    cfg.dimensions <= MAX_VECTOR_DIMENSIONS
  ) {
    return cfg.dimensions;
  }
  return undefined;
}

// Asymmetric query instruction prefix for Qwen3-Embedding models.
// Documents and connectivity probes NEVER apply this prefix.
export const QWEN3_QUERY_INSTRUCT =
  'Instruct: Given a roleplay dialogue query, retrieve relevant past story events, clues, promises, or rumors\nQuery: ';

export function isQwen3EmbeddingModel(model: string): boolean {
  return /qwen3[-_]?embedding/i.test(String(model || ''));
}

export function formatQueryForEmbedding(query: string, model: string): string {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return '';
  if (!isQwen3EmbeddingModel(model)) return trimmed;
  if (trimmed.startsWith(QWEN3_QUERY_INSTRUCT) || /^Instruct:[^\r\n]*\r?\nQuery:\s*/i.test(trimmed)) {
    return trimmed;
  }
  return `${QWEN3_QUERY_INSTRUCT}${trimmed}`;
}

export function defaultSimilarityThreshold(model: string): number {
  const m = String(model || '');
  if (/bge[-_]?m3|\bbge\b/i.test(m)) return 0.45;
  if (/qwen3[-_]?embedding|text-embedding-3/i.test(m)) return 0.39;
  return 0.40;
}

// Local-only API key storage. Strictly distinct from `canon-panel.v1.*` so sync-store.ts never uploads it.
export const EMBED_SECRET_PREFIX = 'canon-embed-secret.v1.';

function resolveOwner(owner?: string): string {
  if (owner !== undefined) return String(owner).trim();
  try {
    return String(account() || '').trim();
  } catch {
    return '';
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined;
  } catch {
    return undefined;
  }
}

export function embedSecretStorageKey(owner: string): string {
  const clean = String(owner || '').trim();
  return clean ? `${EMBED_SECRET_PREFIX}${clean}` : '';
}

export function readEmbedApiKey(
  owner?: string,
  storage?: Pick<Storage, 'getItem'>,
): string {
  const key = embedSecretStorageKey(resolveOwner(owner));
  if (!key) return '';
  const store = storage ?? safeLocalStorage();
  if (!store) return '';
  try {
    return String(store.getItem(key) ?? '').trim();
  } catch {
    return '';
  }
}

export function writeEmbedApiKey(
  rawKey: string,
  owner?: string,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): boolean {
  const key = embedSecretStorageKey(resolveOwner(owner));
  if (!key) return false;
  const store = storage ?? safeLocalStorage();
  if (!store) return false;
  const trimmed = String(rawKey ?? '').trim();
  try {
    if (!trimmed) {
      store.removeItem(key);
      return true;
    }
    store.setItem(key, trimmed);
    return true;
  } catch {
    return false;
  }
}

export function clearEmbedApiKey(
  owner?: string,
  storage?: Pick<Storage, 'removeItem'>,
): void {
  const key = embedSecretStorageKey(resolveOwner(owner));
  if (!key) return;
  const store = storage ?? safeLocalStorage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    /* ignore unavailable storage */
  }
}
