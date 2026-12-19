import { redactDiagnostic, type CanonEngine } from '../../core';
import type { StSettings } from './settings';
import type { StHost } from './st';
import { symbol } from './symbol';
import { clearFieldErrors, ensureFeedbackStyle, setFieldError } from './ui-feedback';
import {
  probeEmbeddingConnection,
  type VectorErrorCode,
} from './vector-client';
import {
  DEFAULT_VECTOR_RECALL_SETTINGS,
  MAX_VECTOR_DIMENSIONS,
  VECTOR_PRESETS,
  clearEmbedApiKey,
  defaultSimilarityThreshold,
  getVectorPreset,
  isQwen3EmbeddingModel,
  normalizeVectorSettings,
  readEmbedApiKey,
  resolveRequestDimensions,
  sanitizeEndpointUrl,
  writeEmbedApiKey,
  type VectorPreset,
  type VectorRecallSettings,
} from './vector-config';
import {
  cancelCampaignBackfill,
  clearVectorCache,
  getBackfillProgress,
  getLastVectorTelemetry,
  inspectCampaignVectorStats,
  registerVectorRecallLeave,
  runCampaignBackfill,
  subscribeVectorTelemetry,
  type BackfillProgress,
  type CampaignVectorStats,
  type VectorTelemetry,
} from './vector-recall';
import { getSharedVectorStore, type VectorStore } from './vector-store';

export interface VectorRecallDialogDeps {
  host: StHost;
  engine: CanonEngine;
  settings: () => StSettings;
  saveSettings: () => void;
  onChanged?: () => void;
  fetchImpl?: typeof fetch;
  store?: VectorStore;
  pageProtocol?: string;
}

const DIALOG_ID = 'ce-vector-recall';
const UNSUPPORTED_DIMS_NOTE = '当前预设自动省略 dimensions 字段，避免接口报 400';

let activeLeave: (() => void) | null = null;

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setHidden(el: HTMLElement, hide: boolean): void {
  el.hidden = hide;
  if (hide) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

function setDisabled(
  el: HTMLInputElement | HTMLButtonElement | HTMLSelectElement,
  disabled: boolean,
): void {
  el.disabled = disabled;
  if (disabled) el.setAttribute('disabled', '');
  else el.removeAttribute('disabled');
}

function supportsPresetDimensions(preset: VectorPreset): boolean {
  return preset.supportsDimensions || preset.id === 'custom';
}

function parseDimensionsInput(
  raw: string,
  allowDimensions: boolean,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (!allowDimensions) {
    return { ok: true, value: null };
  }
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `dimensions 需留空或填写 1～${MAX_VECTOR_DIMENSIONS} 的正整数。`,
    };
  }
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > MAX_VECTOR_DIMENSIONS) {
    return {
      ok: false,
      error: `dimensions 需为 1～${MAX_VECTOR_DIMENSIONS} 之间的正整数（留空表示不传）。`,
    };
  }
  return { ok: true, value: n };
}

function sanitizeUiErrorDetail(raw: string, apiKey?: string): string {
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
  text = text.replace(/\b(?:pk|sk)-[\w.-]+/gi, '[redacted]');
  text = redactDiagnostic(text);
  if (secret && text.includes(secret)) {
    text = text.split(secret).join('[redacted]');
  }
  return text.trim();
}

function describeProbeError(code: VectorErrorCode): { title: string; fallbackHint: string } {
  switch (code) {
    case 'auth':
      return {
        title: '鉴权失败（HTTP 401/403 或缺少密钥）',
        fallbackHint:
          '请检查本机 API 密钥是否正确、账户余额充足且具备所选模型权限（本地 Ollama 可留空）。',
      };
    case 'rate_limit':
      return {
        title: '触发接口限流（HTTP 429）',
        fallbackHint:
          '请求频率或免费体验配额已达上限，请稍后重试，或切换至付费稳态档 / 本地 Ollama。',
      };
    case 'cors_or_network':
      return {
        title: '网络不可达或浏览器 CORS 被拦截（本地 Ollama 需设置 OLLAMA_ORIGINS=*）',
        fallbackHint:
          '本地 Ollama 请确认服务已启动并配置环境变量 OLLAMA_ORIGINS=* 后重启；远程接口请确认支持浏览器跨域（CORS）且网络畅通。',
      };
    case 'mixed_content':
      return {
        title: 'HTTPS → HTTP 混合内容被浏览器拦截',
        fallbackHint:
          '当前页面为 HTTPS，无法直连非本机 HTTP 端点；请改用 HTTPS 接口或本机回环地址（127.0.0.1 / localhost）。',
      };
    case 'bad_request':
      return {
        title: '请求参数被拒绝（常见为 dimensions 不兼容或模型名无效）',
        fallbackHint:
          '若接口不支持自定义 dimensions，请清空维度留空，并核对模型名称与 /v1/embeddings 路径。',
      };
    case 'timeout':
      return {
        title: '连接或响应超时',
        fallbackHint:
          '向量接口未在限时内返回结果，请检查网络或服务负载；聊天中超时会自动退回常规召回，不阻塞生成。',
      };
    case 'server':
      return {
        title: '向量服务端临时故障（HTTP 5xx）',
        fallbackHint: '远端向量服务暂时不可用，请稍后重试或切换其他服务商预设。',
      };
    case 'invalid_response':
      return {
        title: '返回格式不符合 OpenAI embeddings 规范',
        fallbackHint: '请确认接口指向兼容 OpenAI 的 /v1/embeddings 端点并返回有效非零向量。',
      };
    case 'config':
      return {
        title: '配置校验未通过',
        fallbackHint: '请核对接口地址、模型名称与维度设置后再点击测试。',
      };
    case 'aborted':
      return {
        title: '连通测试已取消',
        fallbackHint: '可随时重新点击「测试连通」。',
      };
  }
}

function formatClock(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  } catch {
    return '';
  }
}

function renderTelemetryHtml(t: VectorTelemetry | null, apiKey: string): string {
  if (!t) {
    return '<div class="vr-telemetry-empty">本会话尚未执行语义向量召回</div>';
  }
  const modeLabel = t.mode === 'collab' ? '记忆协作混合检索' : '独立语义召回';
  const stateLabel =
    t.state === 'ok' ? '正常' : t.state === 'fallback' ? '已降级' : '已跳过';
  const stateClass =
    t.state === 'ok' ? 'is-ok' : t.state === 'fallback' ? 'is-warn' : 'is-muted';
  const clock = formatClock(t.at);
  const metaParts: string[] = [modeLabel, `耗时 ${t.ms} ms`];
  if (typeof t.dim === 'number' && t.dim > 0) metaParts.push(`实测维度 ${t.dim}`);
  if (typeof t.zeroKeywordNew === 'number') {
    metaParts.push(`零重合词新增 ${t.zeroKeywordNew} 条`);
  }
  if (clock) metaParts.push(clock);
  const cleanDetail = t.detail ? sanitizeUiErrorDetail(t.detail, apiKey) : '';
  return `<div class="vr-telemetry-head">
    <span class="vr-telemetry-badge ${stateClass}">${esc(stateLabel)}</span>
    <strong>${esc(t.summary)}</strong>
  </div>
  <div class="vr-telemetry-meta">${esc(metaParts.join(' · '))}</div>${
    cleanDetail ? `<small class="vr-telemetry-detail">${esc(cleanDetail)}</small>` : ''
  }`;
}

export function leaveVectorRecall(): void {
  cancelCampaignBackfill();
  const leave = activeLeave;
  activeLeave = null;
  if (leave) {
    leave();
    return;
  }
  if (typeof document !== 'undefined') {
    const existing = document.getElementById(DIALOG_ID) as HTMLDialogElement | null;
    if (existing) {
      try {
        if (existing.open && typeof existing.close === 'function') existing.close();
      } catch {
        /* ignore */
      }
      existing.remove();
    }
  }
}

registerVectorRecallLeave(leaveVectorRecall);

export async function openVectorRecallDialog(deps: VectorRecallDialogDeps): Promise<void> {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById(DIALOG_ID)) return;

  ensureFeedbackStyle();

  const activeStore = deps.store ?? getSharedVectorStore();
  let draft: VectorRecallSettings = normalizeVectorSettings(
    deps.settings()?.vectorRecall ?? DEFAULT_VECTOR_RECALL_SETTINGS,
  );
  let activePreset = getVectorPreset(draft.presetId);

  const presetOptionsHtml = VECTOR_PRESETS.map(
    (p) =>
      `<option value="${esc(p.id)}"${p.id === draft.presetId ? ' selected' : ''}>${esc(p.label)}</option>`,
  ).join('');

  const allowDimsInit = supportsPresetDimensions(activePreset);
  const dimsInitVal =
    allowDimsInit && draft.dimensions != null ? String(draft.dimensions) : '';

  const dialog = document.createElement('dialog');
  dialog.id = DIALOG_ID;
  dialog.setAttribute('aria-label', '语义向量辅助召回');
  dialog.innerHTML = `<header>
    <strong>${symbol('recall')} <span>语义向量辅助召回</span></strong>
    <button type="button" class="vr-close" data-vr="close" aria-label="关闭" title="关闭">${symbol('close')}</button>
  </header>
  <main class="vr-main">
    <label class="vr-master">
      <input type="checkbox" id="vr-enabled"${draft.enabled ? ' checked' : ''}>
      <span>
        <b>启用语义向量辅助召回（可选）</b>
        <small>默认关闭。开启后在回合后异步增量缓存新记忆，帮主笔与记忆协作捞起零重合词的远古伏笔；超时或出错自动退回常规召回，绝不阻塞聊天。</small>
      </span>
    </label>
    <div id="vr-config-body" class="vr-body"${draft.enabled ? '' : ' hidden'}>
      <section class="vr-card">
        <h3>服务商与模型配置</h3>
        <div class="vr-field">
          <label for="vr-preset">向量服务商预设</label>
          <select id="vr-preset" aria-label="向量服务商预设">${presetOptionsHtml}</select>
          <small id="vr-preset-note">${esc(activePreset.note)}</small>
        </div>
        <div class="vr-field">
          <label for="vr-url">接口地址（Embeddings URL）</label>
          <input type="url" id="vr-url" placeholder="https://api.siliconflow.cn/v1/embeddings" autocomplete="off" spellcheck="false">
        </div>
        <div class="vr-grid">
          <div class="vr-field">
            <label for="vr-model">模型名称</label>
            <input type="text" id="vr-model" placeholder="Qwen/Qwen3-Embedding-8B" autocomplete="off" spellcheck="false">
          </div>
          <div class="vr-field">
            <label for="vr-dims">向量维度（dimensions）</label>
            <input type="text" id="vr-dims" inputmode="numeric" placeholder="留空表示不传 dimensions"${allowDimsInit ? '' : ' disabled'}>
            <small id="vr-dims-note"></small>
          </div>
        </div>
        <div id="vr-model-switch-note" class="vr-note"></div>
      </section>

      <section class="vr-card">
        <h3>本机 API 密钥与连通测试</h3>
        <div class="vr-key-row">
          <input type="password" id="vr-apikey" autocomplete="off" spellcheck="false" placeholder="支持 pk- / sk- 或任意非空令牌（本地 Ollama 可留空）">
          <button type="button" data-vr="toggle-key" aria-pressed="false">显示</button>
          <button type="button" data-vr="clear-key">清除密钥</button>
        </div>
        <small class="vr-secret-note">密钥仅存于当前浏览器本地 localStorage（独立命名空间），绝不写入聊天存档、导出备份、扩展设置或 PostgreSQL 数据库。</small>
        <div class="vr-actions">
          <button type="button" class="vr-primary" data-vr="test">测试连通</button>
        </div>
        <div id="vr-test-result" role="status" aria-live="polite"></div>
      </section>

      <section class="vr-card">
        <h3>本局语义索引与本地缓存</h3>
        <div id="vr-stats" class="vr-stats" role="status">当前局可索引 0 条 · 已缓存 0 条 · 待补建 0 条</div>
        <div id="vr-progress" class="vr-progress" hidden>
          <progress id="vr-progress-bar" max="1" value="0"></progress>
          <span id="vr-progress-text"></span>
          <button type="button" data-vr="cancel-backfill">暂停 / 取消</button>
        </div>
        <div class="vr-actions">
          <button type="button" data-vr="backfill" disabled>补建本局语义索引</button>
          <button type="button" class="vr-danger" data-vr="clear-cache-start">清空本地向量缓存</button>
        </div>
        <div id="vr-clear-confirm" class="vr-confirm" role="alertdialog" aria-label="确认清空本地向量缓存" hidden>
          <p>确定要清空本机所有语义向量缓存吗？<strong>聊天记录、账本状态、历史包与世界观数据均不受影响</strong>；清空后可随时重新补建本局语义索引。</p>
          <div class="vr-actions">
            <button type="button" class="vr-danger" data-vr="clear-cache-confirm">确认清空缓存</button>
            <button type="button" data-vr="clear-cache-cancel">取消</button>
          </div>
        </div>
      </section>

      <section class="vr-card">
        <h3>最近一次语义向量召回</h3>
        <div id="vr-telemetry" class="vr-telemetry" role="status" aria-live="polite"></div>
      </section>
    </div>
  </main>`;

  const enabledInput = dialog.querySelector<HTMLInputElement>('#vr-enabled')!;
  const configBody = dialog.querySelector<HTMLElement>('#vr-config-body')!;
  const presetSelect = dialog.querySelector<HTMLSelectElement>('#vr-preset')!;
  const presetNote = dialog.querySelector<HTMLElement>('#vr-preset-note')!;
  const urlInput = dialog.querySelector<HTMLInputElement>('#vr-url')!;
  const modelInput = dialog.querySelector<HTMLInputElement>('#vr-model')!;
  const dimsInput = dialog.querySelector<HTMLInputElement>('#vr-dims')!;
  const dimsNote = dialog.querySelector<HTMLElement>('#vr-dims-note')!;
  const modelSwitchNote = dialog.querySelector<HTMLElement>('#vr-model-switch-note')!;
  const apiKeyInput = dialog.querySelector<HTMLInputElement>('#vr-apikey')!;
  const toggleKeyBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="toggle-key"]')!;
  const testBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="test"]')!;
  const testResultEl = dialog.querySelector<HTMLElement>('#vr-test-result')!;
  const statsEl = dialog.querySelector<HTMLElement>('#vr-stats')!;
  const progressBox = dialog.querySelector<HTMLElement>('#vr-progress')!;
  const progressBar = dialog.querySelector<HTMLProgressElement>('#vr-progress-bar')!;
  const progressText = dialog.querySelector<HTMLElement>('#vr-progress-text')!;
  const cancelBackfillBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="cancel-backfill"]')!;
  const backfillBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="backfill"]')!;
  const clearStartBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="clear-cache-start"]')!;
  const clearConfirmBox = dialog.querySelector<HTMLElement>('#vr-clear-confirm')!;
  const clearConfirmBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="clear-cache-confirm"]')!;
  const clearCancelBtn = dialog.querySelector<HTMLButtonElement>('[data-vr="clear-cache-cancel"]')!;
  const telemetryEl = dialog.querySelector<HTMLElement>('#vr-telemetry')!;

  // Explicitly sync control properties (ensures MiniDOM & real DOM match identically).
  enabledInput.checked = draft.enabled;
  setHidden(configBody, !draft.enabled);
  presetSelect.value = draft.presetId;
  urlInput.value = draft.baseUrl;
  modelInput.value = draft.model;
  dimsInput.value = dimsInitVal;
  setDisabled(dimsInput, !allowDimsInit);
  apiKeyInput.value = readEmbedApiKey();
  apiKeyInput.type = 'password';
  apiKeyInput.setAttribute('type', 'password');

  let disposed = false;
  let probing = false;
  let clearing = false;
  let backfillRunning = getBackfillProgress().running;
  let probeAc: AbortController | null = null;
  let unsubTelemetry: (() => void) | null = null;
  let statsSeq = 0;
  let lastStats: CampaignVectorStats = {
    totalEligible: 0,
    cachedCount: 0,
    pendingCount: 0,
    storeCount: 0,
  };

  const hasActiveBoundCampaign = (): boolean => {
    const camp = deps.host.getCampaign?.() ?? deps.engine.campaign?.();
    if (!camp || camp.enabled === false) return false;
    return Boolean(deps.engine.current?.index);
  };

  const normalizedDraft = (): VectorRecallSettings => normalizeVectorSettings(draft);

  const persistNonSecretConfig = () => {
    const next = normalizedDraft();
    draft = next;
    deps.settings().vectorRecall = {
      enabled: next.enabled,
      presetId: next.presetId,
      baseUrl: next.baseUrl,
      model: next.model,
      dimensions: next.dimensions,
    };
    deps.saveSettings();
    deps.onChanged?.();
  };

  const syncDimsControl = (preset: VectorPreset) => {
    const allow = supportsPresetDimensions(preset);
    setDisabled(dimsInput, !allow);
    if (!allow) {
      dimsInput.value = '';
      setFieldError(dimsInput, '');
      dimsNote.textContent = UNSUPPORTED_DIMS_NOTE;
    } else {
      dimsNote.textContent =
        preset.id === 'custom'
          ? `留空表示不传 dimensions；填写时需为 1～${MAX_VECTOR_DIMENSIONS} 的正整数。`
          : `支持自定义输出维度（1～${MAX_VECTOR_DIMENSIONS}），留空表示使用接口默认维度。`;
    }
  };

  const renderModelSwitchNote = () => {
    const cfg = normalizedDraft();
    const activeModel = cfg.model.trim() || activePreset.model;
    const threshold = defaultSimilarityThreshold(activeModel);
    const qwen3 = isQwen3EmbeddingModel(activeModel);
    const reqDim = resolveRequestDimensions(cfg);
    const prefixNote = qwen3
      ? 'Qwen3 非对称查询前缀：已启用（仅查询附加 Instruct，文档与连通测试不加前缀）'
      : '非对称查询前缀：不适用（标准对称向量）';
    const dimNote =
      reqDim !== undefined
        ? `当前请求维度：dimensions=${reqDim}`
        : '当前请求维度：省略 dimensions（按服务商默认维度）';
    modelSwitchNote.textContent = `本地缓存按「文本哈希 + 接口 + 模型 + 实测维度」内容寻址，切换模型或维度自动隔离、不会污染旧向量。校准阈值：${threshold.toFixed(2)} · ${prefixNote} · ${dimNote}。`;
  };

  const syncActionButtons = () => {
    const canBackfill =
      hasActiveBoundCampaign() && lastStats.pendingCount > 0 && !backfillRunning && !clearing;
    setDisabled(backfillBtn, !canBackfill);
    setDisabled(clearStartBtn, backfillRunning || clearing);
    setDisabled(clearConfirmBtn, clearing);
    setDisabled(testBtn, probing);
  };

  const renderStats = (stats: CampaignVectorStats) => {
    lastStats = stats;
    if (hasActiveBoundCampaign()) {
      statsEl.textContent = `当前局可索引 ${stats.totalEligible} 条 · 已缓存 ${stats.cachedCount} 条 · 待补建 ${stats.pendingCount} 条`;
    } else {
      statsEl.textContent = `当前未绑定活动剧情局 · 当前局可索引 0 条 · 已缓存 0 条 · 待补建 0 条（本地总缓存 ${stats.storeCount} 条）`;
    }
    syncActionButtons();
  };

  const refreshStats = async (): Promise<void> => {
    const seq = ++statsSeq;
    try {
      const stats = await inspectCampaignVectorStats(deps.engine, normalizedDraft(), activeStore);
      if (disposed || !dialog.isConnected || seq !== statsSeq) return;
      renderStats(stats);
    } catch {
      if (disposed || !dialog.isConnected || seq !== statsSeq) return;
      renderStats({ totalEligible: 0, cachedCount: 0, pendingCount: 0, storeCount: 0 });
    }
  };

  const renderBackfillProgress = (p: BackfillProgress) => {
    backfillRunning = p.running;
    const maxVal = Math.max(1, p.total);
    const curVal = Math.min(p.done, maxVal);
    progressBar.max = maxVal;
    progressBar.value = curVal;
    progressBar.setAttribute('max', String(maxVal));
    progressBar.setAttribute('value', String(curVal));

    if (p.running) {
      setHidden(progressBox, false);
      setHidden(cancelBackfillBtn, false);
      setDisabled(cancelBackfillBtn, false);
      const failPart = p.failed > 0 ? ` · 失败 ${p.failed}` : '';
      progressText.textContent = `正在补建语义索引：${p.done} / ${p.total}（新增 ${p.embedded} · 跳过已缓存 ${p.cachedSkipped}${failPart}）`;
    } else if (p.error) {
      setHidden(progressBox, false);
      setHidden(cancelBackfillBtn, true);
      const cleanErr = sanitizeUiErrorDetail(p.error, apiKeyInput.value);
      progressText.textContent = `补建中断（已写入 ${p.embedded} · 跳过 ${p.cachedSkipped} · 失败 ${p.failed}）：${cleanErr}`;
    } else if (p.cancelled) {
      setHidden(progressBox, false);
      setHidden(cancelBackfillBtn, true);
      progressText.textContent = `已取消补建：已完成 ${p.done} / ${p.total}（新增 ${p.embedded}，已保留可随时续建）`;
    } else if (p.total > 0) {
      setHidden(progressBox, false);
      setHidden(cancelBackfillBtn, true);
      const failPart = p.failed > 0 ? ` · 失败 ${p.failed}` : '';
      progressText.textContent = `补建完成：${p.done} / ${p.total}（新增 ${p.embedded} · 跳过已缓存 ${p.cachedSkipped}${failPart}）`;
    } else {
      setHidden(progressBox, true);
    }
    syncActionButtons();
  };

  const renderTelemetry = (t: VectorTelemetry | null) => {
    telemetryEl.classList.toggle('is-ok', t?.state === 'ok');
    telemetryEl.classList.toggle('is-warn', t?.state === 'fallback');
    telemetryEl.innerHTML = renderTelemetryHtml(t, apiKeyInput.value);
  };

  const validateUrlField = (): boolean => {
    const res = sanitizeEndpointUrl(urlInput.value);
    if (!res.ok) {
      setFieldError(urlInput, res.error);
      return false;
    }
    setFieldError(urlInput, '');
    draft.baseUrl = res.url;
    return true;
  };

  const validateModelField = (): boolean => {
    const trimmed = modelInput.value.trim();
    if (!trimmed) {
      setFieldError(modelInput, '向量模型名称不能为空。');
      return false;
    }
    setFieldError(modelInput, '');
    draft.model = trimmed;
    return true;
  };

  const validateDimsField = (): boolean => {
    const allow = supportsPresetDimensions(activePreset);
    const res = parseDimensionsInput(dimsInput.value, allow);
    if (!res.ok) {
      setFieldError(dimsInput, res.error);
      return false;
    }
    setFieldError(dimsInput, '');
    draft.dimensions = res.value;
    return true;
  };

  const validateAllFields = (): boolean => {
    const urlOk = validateUrlField();
    const modelOk = validateModelField();
    const dimsOk = validateDimsField();
    if (!urlOk) {
      urlInput.focus?.();
      return false;
    }
    if (!modelOk) {
      modelInput.focus?.();
      return false;
    }
    if (!dimsOk) {
      dimsInput.focus?.();
      return false;
    }
    return true;
  };

  const abortProbe = () => {
    if (probeAc) {
      probeAc.abort();
      probeAc = null;
    }
    probing = false;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abortProbe();
    unsubTelemetry?.();
    unsubTelemetry = null;
    if (activeLeave === leaveSelf) {
      activeLeave = null;
    }
    dialog.remove();
  };

  const closeDialog = (cancelBackfill: boolean) => {
    if (cancelBackfill) {
      cancelCampaignBackfill();
    }
    abortProbe();
    if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dispose();
    }
  };

  const leaveSelf = () => {
    closeDialog(true);
  };
  activeLeave = leaveSelf;

  // Initial sync of non-network UI notes, progress & telemetry.
  syncDimsControl(activePreset);
  renderModelSwitchNote();
  renderTelemetry(getLastVectorTelemetry());
  const initialProgress = getBackfillProgress();
  if (initialProgress.running) {
    renderBackfillProgress(initialProgress);
  }
  syncActionButtons();

  unsubTelemetry = subscribeVectorTelemetry((next) => {
    if (disposed || !dialog.isConnected) return;
    renderTelemetry(next);
  });

  // Master toggle (0 network calls, zero auto-backfill).
  enabledInput.addEventListener('change', () => {
    const nextEnabled = Boolean(enabledInput.checked);
    draft.enabled = nextEnabled;
    setHidden(configBody, !nextEnabled);
    if (!nextEnabled) {
      abortProbe();
      testBtn.textContent = '测试连通';
      syncActionButtons();
    }
    persistNonSecretConfig();
    renderModelSwitchNote();
    void refreshStats();
  });

  // Preset switch (fills defaults, disables dimensions when unsupported, 0 network calls).
  presetSelect.addEventListener('change', () => {
    abortProbe();
    testBtn.textContent = '测试连通';
    testResultEl.innerHTML = '';

    activePreset = getVectorPreset(presetSelect.value);
    presetNote.textContent = activePreset.note;
    draft.presetId = activePreset.id;
    draft.baseUrl = activePreset.baseUrl;
    draft.model = activePreset.model;
    draft.dimensions = supportsPresetDimensions(activePreset) ? activePreset.dimensions : null;

    urlInput.value = draft.baseUrl;
    modelInput.value = draft.model;
    dimsInput.value = draft.dimensions != null ? String(draft.dimensions) : '';
    clearFieldErrors(configBody);
    syncDimsControl(activePreset);
    persistNonSecretConfig();
    renderModelSwitchNote();
    syncActionButtons();
    void refreshStats();
  });

  const handleUrlEdit = (normalizeInputText: boolean) => {
    if (!validateUrlField()) return;
    if (normalizeInputText) {
      urlInput.value = draft.baseUrl;
    }
    persistNonSecretConfig();
    renderModelSwitchNote();
    void refreshStats();
  };
  urlInput.addEventListener('input', () => handleUrlEdit(false));
  urlInput.addEventListener('change', () => handleUrlEdit(true));

  const handleModelEdit = () => {
    if (!validateModelField()) return;
    persistNonSecretConfig();
    renderModelSwitchNote();
    void refreshStats();
  };
  modelInput.addEventListener('input', handleModelEdit);
  modelInput.addEventListener('change', handleModelEdit);

  const handleDimsEdit = () => {
    if (!validateDimsField()) return;
    persistNonSecretConfig();
    renderModelSwitchNote();
    void refreshStats();
  };
  dimsInput.addEventListener('input', handleDimsEdit);
  dimsInput.addEventListener('change', handleDimsEdit);

  // API key writes ONLY to local-only localStorage namespace — NEVER to deps.settings().
  const persistLocalApiKey = () => {
    writeEmbedApiKey(apiKeyInput.value);
  };
  apiKeyInput.addEventListener('input', persistLocalApiKey);
  apiKeyInput.addEventListener('change', persistLocalApiKey);
  apiKeyInput.addEventListener('blur', persistLocalApiKey);

  // Dialog-level click dispatcher covering backdrop close & every data-vr action.
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) {
      closeDialog(false);
      return;
    }
    const target = ev.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('[data-vr]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.vr;

    if (act === 'close') {
      closeDialog(false);
      return;
    }

    if (act === 'toggle-key') {
      const nextShow = apiKeyInput.type !== 'text';
      apiKeyInput.type = nextShow ? 'text' : 'password';
      apiKeyInput.setAttribute('type', nextShow ? 'text' : 'password');
      toggleKeyBtn.setAttribute('aria-pressed', nextShow ? 'true' : 'false');
      toggleKeyBtn.textContent = nextShow ? '隐藏' : '显示';
      return;
    }

    if (act === 'clear-key') {
      clearEmbedApiKey();
      apiKeyInput.value = '';
      apiKeyInput.type = 'password';
      apiKeyInput.setAttribute('type', 'password');
      toggleKeyBtn.setAttribute('aria-pressed', 'false');
      toggleKeyBtn.textContent = '显示';
      testResultEl.innerHTML = '';
      return;
    }

    if (act === 'test') {
      if (probing) return;
      if (!validateAllFields()) {
        testResultEl.innerHTML = '';
        return;
      }
      persistNonSecretConfig();
      const apiKey = apiKeyInput.value.trim();
      writeEmbedApiKey(apiKey);

      abortProbe();
      probing = true;
      const ac = new AbortController();
      probeAc = ac;
      testBtn.textContent = '正在测试…';
      syncActionButtons();
      testResultEl.innerHTML = '';

      void (async () => {
        try {
          const res = await probeEmbeddingConnection({
            settings: normalizedDraft(),
            apiKey,
            signal: ac.signal,
            fetchImpl: deps.fetchImpl,
            pageProtocol: deps.pageProtocol,
          });
          if (disposed || !dialog.isConnected || probeAc !== ac) return;
          if (res.ok) {
            testResultEl.innerHTML = `<div class="vr-ok-box">连通正常 · 实测维度 ${res.dim} · 耗时 ${res.ms} ms</div>`;
          } else {
            const info = describeProbeError(res.code);
            const safeHint = sanitizeUiErrorDetail(res.hint || info.fallbackHint, apiKey);
            const safeDetail = sanitizeUiErrorDetail(res.message, apiKey);
            testResultEl.innerHTML = `<div class="vr-err-card" data-err-code="${esc(res.code)}" role="alert">
              <strong>${esc(info.title)}</strong>
              <p>${esc(safeHint || info.fallbackHint)}</p>
              <details><summary>查看脱敏诊断详情</summary><pre>${esc(safeDetail || '无附加诊断信息。')}</pre></details>
            </div>`;
          }
        } catch (err) {
          if (disposed || !dialog.isConnected || probeAc !== ac) return;
          const info = describeProbeError('cors_or_network');
          const safeDetail = sanitizeUiErrorDetail(
            err instanceof Error ? err.message : String(err),
            apiKey,
          );
          testResultEl.innerHTML = `<div class="vr-err-card" data-err-code="cors_or_network" role="alert">
            <strong>${esc(info.title)}</strong>
            <p>${esc(info.fallbackHint)}</p>
            <details><summary>查看脱敏诊断详情</summary><pre>${esc(safeDetail || '无附加诊断信息。')}</pre></details>
          </div>`;
        } finally {
          if (probeAc === ac) {
            probeAc = null;
          }
          probing = false;
          if (!disposed && dialog.isConnected) {
            testBtn.textContent = '测试连通';
            syncActionButtons();
          }
        }
      })();
      return;
    }

    if (act === 'backfill') {
      if (backfillRunning || clearing) return;
      if (!hasActiveBoundCampaign() || lastStats.pendingCount <= 0) return;
      if (!validateAllFields()) return;

      persistNonSecretConfig();
      const apiKey = apiKeyInput.value.trim();
      writeEmbedApiKey(apiKey);
      setHidden(clearConfirmBox, true);

      backfillRunning = true;
      syncActionButtons();

      void (async () => {
        try {
          const finalProgress = await runCampaignBackfill({
            engine: deps.engine,
            host: deps.host,
            settings: normalizedDraft(),
            apiKey,
            store: activeStore,
            fetchImpl: deps.fetchImpl,
            pageProtocol: deps.pageProtocol,
            onProgress: (p) => {
              if (disposed || !dialog.isConnected) return;
              renderBackfillProgress(p);
            },
          });
          if (!disposed && dialog.isConnected) {
            renderBackfillProgress(finalProgress);
          }
        } finally {
          backfillRunning = false;
          if (!disposed && dialog.isConnected) {
            syncActionButtons();
            await refreshStats();
          }
        }
      })();
      return;
    }

    if (act === 'cancel-backfill') {
      cancelCampaignBackfill();
      setDisabled(cancelBackfillBtn, true);
      progressText.textContent = '正在取消补建…';
      return;
    }

    if (act === 'clear-cache-start') {
      if (backfillRunning || clearing) return;
      setHidden(clearConfirmBox, false);
      clearCancelBtn.focus?.();
      return;
    }

    if (act === 'clear-cache-cancel') {
      setHidden(clearConfirmBox, true);
      return;
    }

    if (act === 'clear-cache-confirm') {
      if (backfillRunning || clearing) return;
      clearing = true;
      syncActionButtons();
      void (async () => {
        try {
          await clearVectorCache(activeStore);
          if (disposed || !dialog.isConnected) return;
          setHidden(clearConfirmBox, true);
          if (!backfillRunning) {
            setHidden(progressBox, true);
          }
          renderTelemetry(getLastVectorTelemetry());
          await refreshStats();
        } finally {
          clearing = false;
          if (!disposed && dialog.isConnected) {
            syncActionButtons();
          }
        }
      })();
      return;
    }
  });

  dialog.oncancel = (ev) => {
    ev.preventDefault();
    if (!clearConfirmBox.hidden) {
      setHidden(clearConfirmBox, true);
      return;
    }
    closeDialog(false);
  };

  dialog.onclose = () => {
    dispose();
  };

  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.open = true;
  }

  await refreshStats();
}
