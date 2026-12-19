import { redactDiagnostic } from '../../core';
import {
  formatQueryForEmbedding,
  getVectorPreset,
  resolveRequestDimensions,
  sanitizeEndpointUrl,
  type VectorRecallSettings,
} from './vector-config';

export type VectorErrorCode =
  | 'config'
  | 'mixed_content'
  | 'timeout'
  | 'aborted'
  | 'cors_or_network'
  | 'auth'
  | 'rate_limit'
  | 'bad_request'
  | 'server'
  | 'invalid_response';

const NORM_EPSILON = 1e-12;

function sanitizeProviderText(raw: string, apiKey?: string): string {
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
  return text;
}

export class VectorClientError extends Error {
  readonly code: VectorErrorCode;
  readonly status?: number;
  readonly hint: string;

  constructor(
    code: VectorErrorCode,
    message: string,
    opts?: { status?: number; hint?: string; apiKey?: string },
  ) {
    const cleanMessage = sanitizeProviderText(message, opts?.apiKey);
    const cleanHint = sanitizeProviderText(opts?.hint ?? '', opts?.apiKey);
    super(cleanMessage);
    this.name = 'VectorClientError';
    this.code = code;
    this.status = opts?.status;
    this.hint = cleanHint;
  }
}

export function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function detectMixedContent(targetUrl: string, pageProtocol?: string): boolean {
  const proto = String(
    pageProtocol !== undefined
      ? pageProtocol
      : typeof globalThis !== 'undefined'
        ? ((globalThis as { location?: { protocol?: string } }).location?.protocol ?? '')
        : '',
  ).toLowerCase();
  if (proto !== 'https:') return false;
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === 'http:' && !isLoopbackUrl(targetUrl);
  } catch {
    return false;
  }
}

function isOllamaLikeUrl(url: string): boolean {
  if (isLoopbackUrl(url)) return true;
  try {
    return new URL(url).port === '11434';
  } catch {
    return false;
  }
}

function extractProviderErrorDetail(rawBody: string): string {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string;
      message?: unknown;
      detail?: unknown;
    };
    const msg =
      typeof parsed?.error === 'string'
        ? parsed.error
        : typeof parsed?.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed?.message === 'string'
            ? parsed.message
            : typeof parsed?.detail === 'string'
              ? parsed.detail
              : '';
    if (msg.trim()) return msg.trim().slice(0, 300);
  } catch {
    /* non-JSON body */
  }
  return trimmed.slice(0, 300);
}

function validateEmbeddingVector(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let sumSq = 0;
  const out = new Array<number>(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    sumSq += v * v;
    out[i] = v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= NORM_EPSILON) return null;
  return out;
}

export interface EmbedTextsOptions {
  settings: VectorRecallSettings;
  apiKey?: string;
  texts: readonly string[];
  isQuery?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  pageProtocol?: string;
}

export interface EmbedTextsResult {
  vectors: number[][];
  dim: number;
  ms: number;
}

export async function embedTexts(opts: EmbedTextsOptions): Promise<EmbedTextsResult> {
  const start = Date.now();
  const apiKey = String(opts.apiKey ?? '').trim();

  if (!Array.isArray(opts.texts) || opts.texts.length === 0) {
    throw new VectorClientError('config', '待向量化的文本不能为空。', {
      hint: '请提供至少一条文本再发起向量请求。',
      apiKey,
    });
  }

  const urlCheck = sanitizeEndpointUrl(opts.settings.baseUrl);
  if (!urlCheck.ok) {
    throw new VectorClientError('config', urlCheck.error, {
      hint: '请检查向量接口地址是否有效。',
      apiKey,
    });
  }
  const endpointUrl = urlCheck.url;

  const model = String(opts.settings.model ?? '').trim();
  if (!model) {
    throw new VectorClientError('config', '向量模型名称不能为空。', {
      hint: '请填写有效的向量模型名称（如 Qwen/Qwen3-Embedding-8B 或 bge-m3）。',
      apiKey,
    });
  }

  if (detectMixedContent(endpointUrl, opts.pageProtocol)) {
    throw new VectorClientError(
      'mixed_content',
      '当前页面为 HTTPS，浏览器禁止直连非本机的 HTTP 向量接口。',
      {
        hint: '请改用 HTTPS 向量接口，或使用本机回环地址（127.0.0.1 / localhost）。',
        apiKey,
      },
    );
  }

  const preset = getVectorPreset(opts.settings.presetId);
  if (preset.requiresKey && !apiKey) {
    throw new VectorClientError('auth', '当前向量预设需要配置本机 API 密钥。', {
      hint: '请在本机填写该服务商的 API 密钥（密钥仅保存于当前浏览器，不会随存档同步）。',
      apiKey,
    });
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new VectorClientError('config', '当前环境不可用 fetch 接口。', {
      hint: '请在支持 Fetch API 的浏览器环境中启用向量召回。',
      apiKey,
    });
  }

  if (opts.signal?.aborted) {
    throw new VectorClientError('aborted', '向量请求已被取消。', {
      hint: '本次向量请求已在发送前取消。',
      apiKey,
    });
  }

  const input = opts.isQuery
    ? opts.texts.map((t) => formatQueryForEmbedding(t, model))
    : opts.texts.map((t) => String(t ?? ''));

  const reqDim = resolveRequestDimensions(opts.settings);
  const bodyObj: Record<string, unknown> = { model, input };
  if (reqDim !== undefined) {
    bodyObj.dimensions = reqDim;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : opts.isQuery
        ? 2500
        : 15000;

  const ctrl = new AbortController();
  let timedOut = false;
  let callerAborted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  let rejectRace!: (err: VectorClientError) => void;
  const raceGuard = new Promise<never>((_, reject) => {
    rejectRace = reject;
  });

  const onCallerAbort = () => {
    callerAborted = true;
    ctrl.abort();
    rejectRace(
      new VectorClientError('aborted', '向量请求已被取消。', {
        hint: '已取消本次向量请求。',
        apiKey,
      }),
    );
  };
  opts.signal?.addEventListener('abort', onCallerAbort, { once: true });

  timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
    rejectRace(
      new VectorClientError('timeout', `向量接口请求超时（>${timeoutMs}ms）。`, {
        hint: '向量请求超时，已自动回退常规召回，不会阻塞本轮生成。',
        apiKey,
      }),
    );
  }, timeoutMs);

  let responseText: string;
  let status = 0;
  let ok = false;

  try {
    const work = (async () => {
      const res = await fetchFn(endpointUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        headers,
        body: JSON.stringify(bodyObj),
        signal: ctrl.signal,
      });
      status = res.status;
      ok = res.ok;
      return await res.text();
    })();
    // Prevent unhandled rejection if raceGuard settles first on a mock fetch that ignores AbortSignal.
    work.catch(() => undefined);
    responseText = await Promise.race([work, raceGuard]);
  } catch (err) {
    if (err instanceof VectorClientError) {
      throw err;
    }
    if (timedOut) {
      throw new VectorClientError('timeout', `向量接口请求超时（>${timeoutMs}ms）。`, {
        hint: '向量请求超时，已自动回退常规召回，不会阻塞本轮生成。',
        apiKey,
      });
    }
    if (callerAborted || opts.signal?.aborted) {
      throw new VectorClientError('aborted', '向量请求已被取消。', {
        hint: '已取消本次向量请求。',
        apiKey,
      });
    }
    if ((err as { name?: string })?.name === 'AbortError') {
      throw new VectorClientError('aborted', '向量请求已被中止。', {
        hint: '本次向量请求已被中止。',
        apiKey,
      });
    }
    const hint = isOllamaLikeUrl(endpointUrl)
      ? '无法连接本地向量服务，请确认 Ollama 已启动并配置环境变量 OLLAMA_ORIGINS=* 后重启。'
      : '浏览器直连向量接口失败，可能是跨域（CORS）被拦截或网络不可达；请确认接口支持浏览器 CORS 或使用允许跨域的网关。';
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new VectorClientError('cors_or_network', `网络或跨域请求失败：${rawMsg}`, {
      hint,
      apiKey,
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onCallerAbort);
  }

  if (!ok) {
    const detail = extractProviderErrorDetail(responseText);
    const suffix = detail ? `：${detail}` : '';
    if (status === 401 || status === 403) {
      throw new VectorClientError('auth', `向量接口鉴权失败（HTTP ${status}）${suffix}`, {
        status,
        hint: '请检查本机 API 密钥是否正确、账户余额充足且具备所选模型权限。',
        apiKey,
      });
    }
    if (status === 429) {
      throw new VectorClientError('rate_limit', `向量接口触发限流（HTTP 429）${suffix}`, {
        status,
        hint: '向量接口触发频率或配额限制，已自动回退常规召回；若使用免费通道，建议稍后重试或切换至付费档 / 本地 Ollama。',
        apiKey,
      });
    }
    if (status === 408) {
      throw new VectorClientError('timeout', `向量接口请求超时（HTTP 408）${suffix}`, {
        status,
        hint: '服务端响应超时，已自动回退常规召回。',
        apiKey,
      });
    }
    if (status === 400 || status === 422) {
      const hint =
        reqDim !== undefined
          ? `请求参数被拒绝（HTTP ${status}），当前发送了 dimensions=${reqDim}，该模型或接口可能不支持自定义 dimensions；请清空维度或核对模型名。`
          : `请求参数被拒绝（HTTP ${status}），请检查模型名称与接口地址是否匹配。`;
      throw new VectorClientError('bad_request', `向量接口参数错误（HTTP ${status}）${suffix}`, {
        status,
        hint,
        apiKey,
      });
    }
    if (status >= 500) {
      throw new VectorClientError('server', `向量服务端错误（HTTP ${status}）${suffix}`, {
        status,
        hint: '向量服务商暂时返回服务端异常，已自动回退常规召回，可稍后再试。',
        apiKey,
      });
    }
    throw new VectorClientError('bad_request', `向量接口请求失败（HTTP ${status}）${suffix}`, {
      status,
      hint: '请检查向量接口地址、路径（/v1/embeddings）与模型名称是否正确。',
      apiKey,
    });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(responseText);
  } catch {
    throw new VectorClientError('invalid_response', '向量接口返回的不是有效 JSON。', {
      hint: '请确认接口地址指向 OpenAI 兼容的 /v1/embeddings 端点。',
      apiKey,
    });
  }

  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data) || data.length !== input.length) {
    throw new VectorClientError(
      'invalid_response',
      `向量接口返回条数与输入不匹配（期望 ${input.length}，实际 ${Array.isArray(data) ? data.length : 0}）。`,
      {
        hint: '请确认接口遵循 OpenAI embeddings 返回格式 { data: [{ index, embedding }] }。',
        apiKey,
      },
    );
  }

  const indexed = data.map((item, pos) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
    const rawIdx = obj && typeof obj.index === 'number' && Number.isInteger(obj.index) ? obj.index : pos;
    return { index: rawIdx, embedding: obj?.embedding };
  });
  indexed.sort((a, b) => a.index - b.index);

  const vectors: number[][] = [];
  let dim = 0;
  for (let i = 0; i < indexed.length; i++) {
    if (indexed[i].index !== i) {
      throw new VectorClientError('invalid_response', '向量接口返回的 index 序列不连续或重复。', {
        hint: '请检查该向量服务商的 OpenAI 兼容输出格式。',
        apiKey,
      });
    }
    const vec = validateEmbeddingVector(indexed[i].embedding);
    if (!vec) {
      throw new VectorClientError(
        'invalid_response',
        '向量接口返回了空向量、零向量或包含非有限数值（NaN/Infinity）。',
        {
          hint: '服务端返回的向量数据无效，已拒绝写入缓存。',
          apiKey,
        },
      );
    }
    if (dim === 0) {
      dim = vec.length;
    } else if (vec.length !== dim) {
      throw new VectorClientError('invalid_response', '同批次返回的向量维度不一致。', {
        hint: '请检查服务商响应是否异常。',
        apiKey,
      });
    }
    vectors.push(vec);
  }

  return {
    vectors,
    dim,
    ms: Math.max(0, Date.now() - start),
  };
}

export async function probeEmbeddingConnection(opts: {
  settings: VectorRecallSettings;
  apiKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  pageProtocol?: string;
}): Promise<
  | { ok: true; dim: number; ms: number }
  | { ok: false; code: VectorErrorCode; message: string; hint: string; ms: number }
> {
  const start = Date.now();
  try {
    const res = await embedTexts({
      settings: opts.settings,
      apiKey: opts.apiKey,
      texts: ['hello'],
      isQuery: false,
      timeoutMs: opts.timeoutMs ?? 15000,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      pageProtocol: opts.pageProtocol,
    });
    return { ok: true, dim: res.dim, ms: res.ms };
  } catch (err) {
    const ms = Math.max(0, Date.now() - start);
    if (err instanceof VectorClientError) {
      return {
        ok: false,
        code: err.code,
        message: err.message,
        hint: err.hint,
        ms,
      };
    }
    const cleanMsg = sanitizeProviderText(
      err instanceof Error ? err.message : String(err),
      opts.apiKey,
    );
    return {
      ok: false,
      code: 'cors_or_network',
      message: cleanMsg || '向量接口连通性测试失败。',
      hint: '请检查网络连通性、接口地址与配置后重试。',
      ms,
    };
  }
}
