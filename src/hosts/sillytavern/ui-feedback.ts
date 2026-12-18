import { clean } from './monitor-model';
import { symbol } from './symbol';

export type ErrorKind =
  | 'api_key'
  | 'quota'
  | 'rate_limit'
  | 'timeout'
  | 'offline'
  | 'server_5xx'
  | 'validation'
  | 'generic';

export interface FriendlyError {
  kind: ErrorKind;
  title: string;
  reason: string;
  suggestion: string;
  raw: string;
  retryable: boolean;
  actionHint?: 'retry' | 'retry_failed' | 'check_model' | 'check_prompts' | 'open_monitor';
}

export interface FeedbackAction {
  label: string;
  attr: string;
  primary?: boolean;
}

const STYLE_ID = 'ce-feedback-style';

const FEEDBACK_CSS = `
.ce-err-card,
.ce-empty-state,
.ce-partial-bar {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  font-family: var(--ce-font, system-ui, "Segoe UI", "Microsoft YaHei", sans-serif);
  color: var(--ce-ink, #f4f5fa);
  text-shadow: none;
}
#ce-atlas #at-why:has(.ce-err-card) {
  padding: 0;
  background: transparent;
  color: inherit;
  white-space: normal;
}
.ce-err-card *,
.ce-empty-state *,
.ce-partial-bar * {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  text-shadow: none;
}

.ce-err-card {
  display: grid;
  gap: 8px;
  padding: 13px 14px;
  margin: 8px 0;
  border-radius: 12px;
  border: 1px solid rgba(255, 170, 169, 0.42);
  border-left: 3px solid var(--ce-bad, #ffaaa9);
  background: linear-gradient(180deg, rgba(64, 36, 46, 0.94), rgba(42, 23, 32, 0.96));
  font-size: 13.5px;
  line-height: 1.55;
  text-align: left;
}
.ce-err-card.ce-err-compact {
  padding: 10px 12px;
  gap: 6px;
  font-size: 13px;
}
.ce-err-card[data-err-kind="rate_limit"],
.ce-err-card[data-err-kind="timeout"] {
  border-color: rgba(255, 209, 125, 0.42);
  border-left-color: var(--ce-caution, #ffd17d);
  background: linear-gradient(180deg, rgba(62, 46, 26, 0.92), rgba(42, 31, 18, 0.95));
}
.ce-err-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ce-err-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  background: rgba(255, 170, 169, 0.18);
  color: var(--ce-bad, #ffaaa9);
  border: 1px solid rgba(255, 170, 169, 0.35);
  white-space: nowrap;
}
.ce-err-card[data-err-kind="rate_limit"] .ce-err-badge,
.ce-err-card[data-err-kind="timeout"] .ce-err-badge {
  background: rgba(255, 209, 125, 0.16);
  color: var(--ce-caution, #ffd17d);
  border-color: rgba(255, 209, 125, 0.35);
}
.ce-err-title {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--ce-ink, #f4f5fa);
  line-height: 1.4;
}
.ce-err-reason {
  margin: 0;
  color: #f3dce0;
}
.ce-err-card[data-err-kind="rate_limit"] .ce-err-reason,
.ce-err-card[data-err-kind="timeout"] .ce-err-reason {
  color: #f7e9cf;
}
.ce-err-suggestion {
  margin: 0;
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(16, 17, 22, 0.48);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #dce0f2;
  font-size: 12.5px;
  line-height: 1.55;
}
.ce-err-actions,
.ce-empty-actions,
.ce-partial-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ce-err-actions {
  margin-top: 2px;
}
.ce-err-btn,
.ce-empty-btn,
.ce-partial-btn {
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: auto !important;
  max-width: 100%;
  min-height: 36px !important;
  padding: 6px 12px !important;
  margin: 0;
  border-radius: 8px;
  border: 1px solid var(--ce-border, #484c60) !important;
  background: var(--ce-raised, #282b39) !important;
  color: var(--ce-ink, #f4f5fa) !important;
  font: 600 13px/1.35 var(--ce-font, system-ui, sans-serif) !important;
  white-space: normal !important;
  overflow-wrap: anywhere;
  cursor: pointer;
  box-shadow: none;
  text-decoration: none;
}
.ce-err-btn:hover:not(:disabled),
.ce-empty-btn:hover:not(:disabled),
.ce-partial-btn:hover:not(:disabled) {
  border-color: var(--ce-accent, #b8b5ff) !important;
  filter: brightness(1.12);
}
.ce-err-btn.ce-btn-primary,
.ce-empty-btn.ce-btn-primary,
.ce-partial-btn.ce-btn-primary {
  background: var(--ce-accent, #b8b5ff) !important;
  border-color: var(--ce-accent, #b8b5ff) !important;
  color: var(--ce-on, #201b46) !important;
  font-weight: 700 !important;
}
.ce-partial-bar.is-warn .ce-partial-btn.ce-btn-primary {
  background: var(--ce-caution, #ffd17d) !important;
  border-color: var(--ce-caution, #ffd17d) !important;
  color: #261b08 !important;
}
.ce-err-raw {
  margin: 2px 0 0 !important;
  padding: 0 !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  border-radius: 8px !important;
  background: rgba(16, 17, 22, 0.52) !important;
}
.ce-err-raw > summary {
  padding: 7px 10px !important;
  cursor: pointer;
  color: var(--ce-muted, #b0b5c9) !important;
  font-size: 12px;
  font-weight: 600;
  list-style: disclosure-closed inside;
  user-select: none;
}
.ce-err-raw[open] > summary {
  list-style: disclosure-open inside;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  color: var(--ce-ink, #f4f5fa) !important;
}
.ce-err-raw > pre {
  margin: 0 !important;
  padding: 9px 10px !important;
  border: 0 !important;
  border-radius: 0 0 8px 8px !important;
  background: var(--ce-control, #13151d) !important;
  color: #c8cde0 !important;
  font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
  white-space: pre-wrap !important;
  overflow-wrap: anywhere !important;
  word-break: break-word !important;
  max-height: 220px !important;
  overflow: auto !important;
  user-select: text;
}

.ce-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  padding: 24px 16px;
  margin: 10px 0;
  border-radius: 12px;
  border: 1px dashed var(--ce-border, #484c60);
  background: rgba(29, 32, 43, 0.72);
}
.ce-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 999px;
  background: rgba(184, 181, 255, 0.14);
  border: 1px solid rgba(184, 181, 255, 0.28);
  color: var(--ce-accent, #b8b5ff);
}
.ce-empty-icon .ce-symbol {
  width: 20px;
  height: 20px;
}
.ce-empty-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ce-ink, #f4f5fa);
}
.ce-empty-desc {
  margin: 0;
  max-width: 44ch;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ce-muted, #b0b5c9);
}
.ce-empty-actions {
  justify-content: center;
  margin-top: 4px;
}

.ce-partial-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  padding: 12px 14px;
  margin: 8px 0 14px;
  border-radius: 12px;
  border: 1px solid var(--ce-line, #353947);
  background: var(--ce-card, #1d202b);
}
.ce-partial-bar.is-ok {
  border-color: rgba(118, 224, 187, 0.42);
  background: linear-gradient(180deg, rgba(25, 53, 47, 0.85), rgba(20, 41, 38, 0.9));
}
.ce-partial-bar.is-warn {
  border-color: rgba(255, 170, 169, 0.55);
  border-left: 3px solid var(--ce-bad, #ffaaa9);
  background: linear-gradient(180deg, rgba(64, 36, 46, 0.92), rgba(45, 25, 34, 0.95));
}
.ce-partial-bar.is-running {
  border-color: rgba(184, 181, 255, 0.48);
  border-left: 3px solid var(--ce-accent, #b8b5ff);
  background: linear-gradient(180deg, rgba(40, 43, 57, 0.94), rgba(29, 32, 43, 0.96));
}
.ce-partial-main {
  display: grid;
  gap: 5px;
  flex: 1 1 220px;
}
.ce-partial-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ce-partial-label {
  font-size: 14px;
  font-weight: 700;
  color: var(--ce-ink, #f4f5fa);
}
.ce-partial-status {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: rgba(184, 181, 255, 0.16);
  color: var(--ce-accent, #b8b5ff);
}
.ce-partial-bar.is-ok .ce-partial-status {
  background: rgba(118, 224, 187, 0.18);
  color: var(--ce-good, #76e0bb);
}
.ce-partial-bar.is-warn .ce-partial-status {
  background: rgba(255, 170, 169, 0.22);
  color: var(--ce-bad, #ffaaa9);
}
.ce-partial-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--ce-muted, #b0b5c9);
  font-variant-numeric: tabular-nums;
}
.ce-partial-ok {
  color: var(--ce-good, #76e0bb);
  font-weight: 700;
}
.ce-partial-fail {
  color: var(--ce-bad, #ffaaa9);
  font-weight: 700;
}
.ce-partial-total {
  color: var(--ce-ink, #f4f5fa);
  font-weight: 600;
}

.ce-field-invalid {
  border-color: var(--ce-bad, #ffaaa9) !important;
  box-shadow: 0 0 0 2px rgba(255, 170, 169, 0.24) !important;
  background-color: rgba(64, 36, 46, 0.38) !important;
}
.ce-field-err {
  display: block;
  flex: 1 0 100%;
  grid-column: 1 / -1;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  margin: 4px 0 2px;
  padding: 5px 9px;
  border-radius: 7px;
  border-left: 3px solid var(--ce-bad, #ffaaa9);
  background: rgba(64, 36, 46, 0.78);
  color: #ffd4d3;
  font: 500 12.5px/1.45 var(--ce-font, system-ui, "Segoe UI", "Microsoft YaHei", sans-serif);
  overflow-wrap: anywhere;
  word-break: break-word;
  text-align: left;
  white-space: normal;
}

@media (max-width: 480px) {
  .ce-err-card,
  .ce-partial-bar {
    padding: 10px 11px;
  }
  .ce-empty-state {
    padding: 18px 12px;
  }
  .ce-err-actions,
  .ce-empty-actions,
  .ce-partial-actions {
    width: 100%;
  }
  .ce-err-btn,
  .ce-empty-btn,
  .ce-partial-btn {
    min-height: 40px !important;
  }
}
`;

const KIND_BADGE: Record<ErrorKind, string> = {
  api_key: '身份鉴权',
  quota: '余额不足',
  rate_limit: '接口限流',
  timeout: '请求超时',
  offline: '网络中断',
  server_5xx: '服务端故障',
  validation: '格式校验',
  generic: '执行异常',
};

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SAFE_ATTR_NAME = /^(?:data-[a-z0-9_-]+|aria-[a-z0-9_-]+|id|name|value|title|disabled)$/i;

function safeAttr(rawAttr: string): string {
  const input = String(rawAttr ?? '').trim();
  if (!input) return '';
  const parts: string[] = [];
  const tokenRe = /([a-zA-Z][a-zA-Z0-9_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of input.matchAll(tokenRe)) {
    const name = match[1];
    if (!SAFE_ATTR_NAME.test(name)) continue;
    const val = match[2] ?? match[3] ?? match[4];
    if (name.toLowerCase() === 'disabled') {
      parts.push('disabled');
    } else if (val !== undefined) {
      parts.push(`${name}="${esc(val)}"`);
    } else {
      parts.push(`${name}=""`);
    }
  }
  return parts.join(' ');
}

function extractRawText(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'string') return raw;
  if (raw instanceof Error) {
    const parts = [raw.message || raw.name];
    const extra = raw as Error & { status?: number | string; code?: string | number; cause?: unknown };
    if (extra.status != null && !parts[0].includes(String(extra.status))) parts.unshift(`HTTP ${extra.status}`);
    if (extra.code != null && !parts[0].includes(String(extra.code))) parts.push(`code=${extra.code}`);
    if (extra.cause != null) {
      const causeText = extractRawText(extra.cause);
      if (causeText && !parts.join(' ').includes(causeText)) parts.push(causeText);
    }
    return parts.filter(Boolean).join(' · ');
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const pieces: string[] = [];
    if (obj.status != null) pieces.push(`HTTP ${obj.status}`);
    if (obj.code != null) pieces.push(String(obj.code));
    if (typeof obj.message === 'string' && obj.message) pieces.push(obj.message);
    if (typeof obj.detail === 'string' && obj.detail) pieces.push(obj.detail);
    if (typeof obj.reason === 'string' && obj.reason) pieces.push(obj.reason);
    if (obj.error && typeof obj.error === 'object') {
      const nested = extractRawText(obj.error);
      if (nested) pieces.push(nested);
    } else if (typeof obj.error === 'string' && obj.error) {
      pieces.push(obj.error);
    }
    if (pieces.length) return pieces.join(' · ');
    try {
      return JSON.stringify(raw);
    } catch {
      return String(raw);
    }
  }
  return String(raw);
}

function sanitizeRaw(text: string): string {
  const redacted = clean(text)
    .replace(/\b(?:sk[-_][a-zA-Z0-9_-]{8,}|pk[-_][a-zA-Z0-9_-]{8,})\b/g, '[redacted]')
    .trim();
  return redacted.length > 2400 ? `${redacted.slice(0, 2400)}\n…（已截断）` : redacted;
}

export function ensureFeedbackStyle(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (typeof document.getElementById === 'function' && document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = FEEDBACK_CSS;
  document.head.appendChild(style);
}

export function classifyError(raw: unknown): FriendlyError {
  const source = extractRawText(raw);
  const safeRaw = sanitizeRaw(source);
  const probe = source;

  // 1. API Key missing / invalid / unauthorized (401 / 403)
  if (
    /(?:^|[\s(:：\[])(?:HTTP\s*)?(?:401|403)(?:\b|[^\d])|invalid[_\s-]*api[_\s-]*key|incorrect[_\s-]*api[_\s-]*key|unauthorized|forbidden|authentication[_\s-]*(?:failed|error|required)|(?:no|missing|empty|expired)[_\s-]*(?:api[_\s-]*)?key|api[_\s-]*key\s*(?:is\s*)?(?:missing|invalid|required|empty|expired|wrong)|凭据缺失|缺少凭据|密钥无效|密钥缺失|未配置密钥|鉴权失败|身份验证失败|未授权|无权访问/i.test(
      probe,
    )
  ) {
    return {
      kind: 'api_key',
      title: 'API 密钥缺失或无效',
      reason: '模型接口拒绝了当前身份认证（常见为 401/403），通常是未填写 API Key、密钥填错、已过期或没有该模型的调用权限。',
      suggestion: '请前往酒馆「API 连接」或连接预设中重新检查 API Key 和模型权限，确认配置无误后再重试。',
      raw: safeRaw,
      retryable: false,
      actionHint: 'check_model',
    };
  }

  // 2. Balance / quota exhausted (402 / billing / insufficient_quota) — distinguish from per-minute rate limit
  const isPerMinuteRateLimit =
    /quota\s*exceeded\s*per\s*minute|per[-_\s]*minute\s*(?:quota|limit)|requests?\s*per\s*minute|\b(?:rpm|tpm)\b|rate[\s_-]*limit|too\s+many\s+requests|限流|请求过于频繁|并发超限/i.test(
      probe,
    );
  if (
    !isPerMinuteRateLimit &&
    /(?:^|[\s(:：\[])(?:HTTP\s*)?402(?:\b|[^\d])|payment\s+required|insufficient[_\s-]*quota|insufficient[_\s-]*balance|billing|out\s+of\s+credits?|credits?\s*(?:exhausted|insufficient|depleted|required|limit)|no\s+credits?|credit\s+balance|余额不足|余额|欠费|额度不足|配额已用尽|账户额度/i.test(
      probe,
    )
  ) {
    return {
      kind: 'quota',
      title: '接口余额或额度不足',
      reason: '服务商返回余额不足或账单额度已耗尽（如 HTTP 402 / insufficient_quota），当前账户无法继续扣费调用。',
      suggestion: '请前往模型服务商控制台核对账户余额与账单限额，充值或切换到其他可用模型连接后再重试。',
      raw: safeRaw,
      retryable: false,
      actionHint: 'check_model',
    };
  }

  // 3. Rate limit (429 / RPM / TPM)
  if (
    /(?:^|[\s(:：\[])(?:HTTP\s*)?429(?:\b|[^\d])|rate[\s_-]*limit|too\s+many\s+requests|quota\s*exceeded\s*per\s*minute|per[-_\s]*minute\s*(?:quota|limit)|requests?\s*per\s*minute|\b(?:rpm|tpm)\b|限流|请求过于频繁|并发超限|触发限速/i.test(
      probe,
    )
  ) {
    return {
      kind: 'rate_limit',
      title: '触发接口限流',
      reason: '短时间内发送的请求过多（常见为 HTTP 429），超出了模型服务商允许的每分钟请求次数或并发上限。',
      suggestion: '请稍等 10～30 秒后重试；若正在批量解析，可调低「同时几组」或在高级设置中填写「每分钟最多请求」。',
      raw: safeRaw,
      retryable: true,
      actionHint: 'retry',
    };
  }

  // 4. Timeout (504 / 408 / ETIMEDOUT / deadline)
  if (
    /(?:^|[\s(:：\[])(?:HTTP\s*)?(?:504|408)(?:\b|[^\d])|timed[\s_-]*out|timeout|etimedout|esockettimedout|deadline[\s_-]*exceeded|gateway\s+timeout|超时/i.test(
      probe,
    )
  ) {
    return {
      kind: 'timeout',
      title: '请求等待超时',
      reason: '在设定的等待时间内未能收到完整响应，请求已超时中断（已发出的请求仍可能按服务商规则计费）。',
      suggestion: '请稍候重试；若单次内容较长或模型思考耗时久，可适当调大「等待秒数」或缩小单批处理量。',
      raw: safeRaw,
      retryable: true,
      actionHint: 'retry',
    };
  }

  // 5. Offline / unreachable network
  if (
    /failed\s+to\s+fetch|networkerror|network[\s_-]*error|econnrefused|econnreset|enotfound|ehostunreach|err_network|err_internet_disconnected|err_connection|load\s+failed|socket\s+hang\s+up|\boffline\b|断网|网络中断|网络异常|网络连接失败|无法连接|连接被拒绝|服务不可达/i.test(
      probe,
    )
  ) {
    return {
      kind: 'offline',
      title: '网络中断或服务不可达',
      reason: '当前无法连接到酒馆后端或模型接口地址，可能是本地断网、代理异常、域名不可达或服务尚未启动。',
      suggestion: '请检查网络与代理设置，确认酒馆和中转服务均处于运行状态后再点击重试。',
      raw: safeRaw,
      retryable: true,
      actionHint: 'retry',
    };
  }

  // 6. Upstream 5xx server error (500 / 502 / 503 / overloaded)
  if (
    /(?:^|[\s(:：\[])(?:HTTP\s*)?(?:500|502|503|52[0-9]|5\d\d)(?:\b|[^\d])|bad\s+gateway|service\s+unavailable|internal\s+server\s+error|overloaded|server[_\s-]*error|upstream[\s_-]*error|服务端错误|服务器错误|网关错误|服务暂不可用|服务过载/i.test(
      probe,
    )
  ) {
    return {
      kind: 'server_5xx',
      title: '服务端临时故障（5xx）',
      reason: '模型服务商或网关返回了上游服务端异常（如 500/502/503 或服务过载），属于远端临时波动。',
      suggestion: '通常无需改动本地配置，请等待片刻后重试；若持续报错，可临时切换到其他模型或备用连接。',
      raw: safeRaw,
      retryable: true,
      actionHint: 'retry',
    };
  }

  // 7. Validation / format error
  if (
    /validation|invalid[\s_-]*(?:input|format|json|schema|param|argument|value|field|tag)|json\.parse|unexpected\s+token|syntaxerror|非法|必填|不能为空|不能超过|不能大于|不能小于|格式(?:错误|不符|不正确|无效)|校验失败|验证失败|请检查「|超出范围|必须是正整数|疑似含凭据|禁用宏|别名应为|无效项|标签/i.test(
      probe,
    )
  ) {
    return {
      kind: 'validation',
      title: '输入格式或校验未通过',
      reason: '当前填写的参数、标签、JSON 结构或模型输出未通过格式校验，插件已拦截提交以保护现有数据。',
      suggestion: '请检查标红提示的输入项或展开下方原始报错详情核对具体字段，修正后再继续。',
      raw: safeRaw,
      retryable: false,
      actionHint: 'check_prompts',
    };
  }

  // 8. Generic fallback (never expose raw JSON or stack directly outside <details>)
  return {
    kind: 'generic',
    title: '操作未能完成',
    reason: '执行过程中遇到未归类的异常，插件已保护原有进度和存档，未写入损坏数据。',
    suggestion: '可展开下方原始报错详情查看脱敏线索后重试；若多次出现，请在运行监控中复制诊断记录排查。',
    raw: safeRaw,
    retryable: true,
    actionHint: 'open_monitor',
  };
}

function renderActions(actions: FeedbackAction[] | undefined, containerClass: string, btnClass: string): string {
  if (!actions?.length) return '';
  const buttons = actions
    .filter((a) => a && a.label)
    .map((a) => {
      const attrs = safeAttr(a.attr);
      const cls = `${btnClass}${a.primary ? ' ce-btn-primary' : ''}`;
      return `<button type="button" class="${cls}"${attrs ? ' ' + attrs : ''}>${esc(a.label)}</button>`;
    })
    .join('');
  return buttons ? `<div class="${containerClass}">${buttons}</div>` : '';
}

export function renderErrorCard(
  err: unknown,
  opts?: { titlePrefix?: string; actions?: FeedbackAction[]; compact?: boolean },
): string {
  ensureFeedbackStyle();
  const info = classifyError(err);
  const prefix = opts?.titlePrefix?.trim() ? `${opts.titlePrefix.trim()} · ` : '';
  const actionsHtml = renderActions(opts?.actions, 'ce-err-actions', 'ce-err-btn');
  const rawContent = info.raw || '无附加原始报错信息。';
  return `<div class="ce-err-card${opts?.compact ? ' ce-err-compact' : ''}" data-err-kind="${esc(info.kind)}" role="alert">
  <div class="ce-err-head">
    <span class="ce-err-badge">${esc(KIND_BADGE[info.kind])}</span>
    <strong class="ce-err-title">${esc(prefix + info.title)}</strong>
  </div>
  <p class="ce-err-reason">${esc(info.reason)}</p>
  <p class="ce-err-suggestion">处理建议：${esc(info.suggestion)}</p>
  ${actionsHtml}
  <details class="ce-err-raw"><summary>查看原始报错详情</summary><pre>${esc(rawContent)}</pre></details>
</div>`;
}

export function renderEmptyState(opts: {
  title: string;
  desc: string;
  icon?: 'inspect' | 'recall' | 'graph' | 'clock' | 'workshop';
  actions?: FeedbackAction[];
}): string {
  ensureFeedbackStyle();
  const iconName = opts.icon ?? 'inspect';
  const actionsHtml = renderActions(opts.actions, 'ce-empty-actions', 'ce-empty-btn');
  return `<div class="ce-empty-state" role="status">
  <div class="ce-empty-icon">${symbol(iconName)}</div>
  <strong class="ce-empty-title">${esc(opts.title)}</strong>
  <p class="ce-empty-desc">${esc(opts.desc)}</p>
  ${actionsHtml}
</div>`;
}

export function renderPartialBanner(opts: {
  label: string;
  ok: number;
  failed: number;
  total: number;
  running?: boolean;
  retryAttr?: string;
  retryLabel?: string;
}): string {
  ensureFeedbackStyle();
  const ok = Math.max(0, Math.floor(Number(opts.ok) || 0));
  const failed = Math.max(0, Math.floor(Number(opts.failed) || 0));
  const total = Math.max(0, Math.floor(Number(opts.total) || 0));
  const running = !!opts.running;
  const tone = running ? 'is-running' : failed > 0 ? 'is-warn' : 'is-ok';
  const statusText = running
    ? failed > 0
      ? `进行中 · 已发现 ${failed} 段失败`
      : '进行中'
    : failed > 0
      ? `有 ${failed} 段失败待处理`
      : total > 0 && ok >= total
        ? '全部完成'
        : '本轮已结束';
  const retryAttrs = !running && failed > 0 && opts.retryAttr ? safeAttr(opts.retryAttr) : '';
  const retryBtn = retryAttrs
    ? `<div class="ce-partial-actions"><button type="button" class="ce-partial-btn ce-btn-primary" ${retryAttrs}>${esc(
        opts.retryLabel || `仅重试失败片段（${failed} 段）`,
      )}</button></div>`
    : '';
  return `<div class="ce-partial-bar ${tone}" role="status" data-partial-failed="${failed}">
  <div class="ce-partial-main">
    <div class="ce-partial-head">
      <strong class="ce-partial-label">${esc(opts.label)}</strong>
      <span class="ce-partial-status">${esc(statusText)}</span>
    </div>
    <div class="ce-partial-stats">
      <span>成功 <b class="ce-partial-ok">${ok}</b> 段</span>
      <span aria-hidden="true">·</span>
      <span>失败 <b class="ce-partial-fail">${failed}</b> 段</span>
      <span aria-hidden="true">·</span>
      <span>总计 <b class="ce-partial-total">${total}</b> 段</span>
    </div>
  </div>
  ${retryBtn}
</div>`;
}

function findFieldErrorNode(input: HTMLElement): HTMLElement | null {
  const next = input.nextElementSibling as HTMLElement | null;
  if (next && next.classList?.contains('ce-field-err')) return next;
  if (input.id && input.parentElement && typeof input.parentElement.querySelector === 'function') {
    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(input.id)
        : input.id.replace(/["\\]/g, '\\$&');
    const byAttr = input.parentElement.querySelector<HTMLElement>(`.ce-field-err[data-field-err-for="${escapedId}"]`);
    if (byAttr) return byAttr;
  }
  return null;
}

export function setFieldError(input: HTMLElement | null | undefined, message: string): void {
  if (!input || !input.classList) return;
  ensureFeedbackStyle();
  const text = String(message ?? '').trim();
  const existing = findFieldErrorNode(input);
  const errId = input.id ? `${input.id}-ce-err` : '';

  if (!text) {
    input.classList.remove('ce-field-invalid');
    input.removeAttribute('aria-invalid');
    if (errId && input.getAttribute('aria-describedby') === errId) {
      input.removeAttribute('aria-describedby');
    }
    existing?.remove();
    return;
  }

  input.classList.add('ce-field-invalid');
  input.setAttribute('aria-invalid', 'true');

  let note = existing;
  if (!note && typeof document !== 'undefined') {
    note = document.createElement('span');
    note.className = 'ce-field-err';
    note.setAttribute('role', 'alert');
    if (input.id) {
      note.id = errId;
      note.dataset.fieldErrFor = input.id;
    }
    if (typeof input.insertAdjacentElement === 'function') {
      input.insertAdjacentElement('afterend', note);
    } else if (input.parentElement) {
      input.parentElement.insertBefore(note, input.nextSibling);
    }
  }
  if (note) {
    note.textContent = text;
    if (errId) {
      if (!note.id) note.id = errId;
      input.setAttribute('aria-describedby', note.id);
    }
  }
}

export function clearFieldErrors(root: ParentNode): void {
  if (!root) return;
  if (typeof (root as HTMLElement).classList?.remove === 'function') {
    const el = root as HTMLElement;
    if (el.classList.contains('ce-field-invalid')) {
      el.classList.remove('ce-field-invalid');
      el.removeAttribute('aria-invalid');
    }
  }
  if (typeof root.querySelectorAll !== 'function') return;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.ce-field-invalid'))) {
    el.classList.remove('ce-field-invalid');
    el.removeAttribute('aria-invalid');
    const described = el.getAttribute('aria-describedby') || '';
    if (described.endsWith('-ce-err')) el.removeAttribute('aria-describedby');
  }
  for (const err of Array.from(root.querySelectorAll<HTMLElement>('.ce-field-err'))) {
    err.remove();
  }
}
