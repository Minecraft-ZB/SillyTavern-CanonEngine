import { redactDiagnostic, type TaskName } from '../../core';

export type TaskPresetGroup = 'review' | 'extract_user' | 'mind' | 'living_world' | 'copilot' | 'other';

export interface TaskPrePromptSettings {
  enabled: boolean;
  text: string;
  scope: 'all' | 'selected';
  groups: TaskPresetGroup[];
  sourceName?: string;
}

export const TASK_PRESET_GROUPS: readonly TaskPresetGroup[] = [
  'review', 'extract_user', 'mind', 'living_world', 'copilot', 'other',
];

export const TASK_PRESET_GROUP_LABELS: Readonly<Record<TaskPresetGroup, { label: string; hint: string }>> = {
  review: {
    label: '剧情审核与事实发现',
    hint: '覆盖草稿发现、一致性审核、终局校验与裁决（discover / evaluate / ends / adjudicate）。',
  },
  extract_user: {
    label: '玩家意图提取',
    hint: '覆盖玩家消息中的行动、声明与指向提取（extract_user）。',
  },
  mind: {
    label: '角色盘算',
    hint: '覆盖后台角色心思与动机推演（mind）。',
  },
  living_world: {
    label: '活世界演化',
    hint: '覆盖离场角色动向与世界脉搏推演（living_world）。',
  },
  copilot: {
    label: '副驾许愿',
    hint: '覆盖剧情副驾与许愿建议生成（copilot）。',
  },
  other: {
    label: '其他后台任务',
    hint: '覆盖规划、影响、摘要、档案、战斗、时间跳跃与世界设定核验等后台任务。',
  },
};

export const TASK_PRESET_MAX_CHARS = 12000;
export const TASK_PRESET_WARN_CHARS = 4000;
export const TASK_PRESET_MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface ParsedPresetEntry {
  identifier: string;
  name: string;
  role: string;
  originalChars: number;
  cleanedText: string;
  presetEnabled: boolean;
  risks: string[];
  checkedByDefault: boolean;
}

export type PresetImportResult =
  | { ok: true; sourceName: string; entries: ParsedPresetEntry[]; ignoredCount: number; ignoredSummary: string }
  | { ok: false; error: string };

const TASK_GROUP_MAP: Readonly<Record<TaskName, TaskPresetGroup>> = {
  discover: 'review',
  evaluate: 'review',
  ends: 'review',
  adjudicate: 'review',
  extract_user: 'extract_user',
  mind: 'mind',
  living_world: 'living_world',
  copilot: 'copilot',
  plan: 'other',
  impact: 'other',
  digest: 'other',
  profile: 'other',
  integrate: 'other',
  foreknow: 'other',
  leap: 'other',
  world_check: 'other',
  world_confirm: 'other',
  affiliations: 'other',
  relate: 'other',
  combat: 'other',
  combat_fill: 'other',
  combat_who: 'other',
  persona_abilities: 'other',
  world_changes: 'other',
};

const VALID_GROUP_SET: ReadonlySet<string> = new Set(TASK_PRESET_GROUPS);

const ST_BUILTIN_MARKERS: ReadonlySet<string> = new Set([
  'chatHistory',
  'charDescription',
  'charPersonality',
  'scenario',
  'worldInfoBefore',
  'worldInfoAfter',
  'personaDescription',
  'dialogueExamples',
]);

const IGNORED_TOP_LEVEL_KEYS: readonly string[] = [
  'extensions',
  'regex_scripts',
  'scripts',
  'tools',
  'functions',
  'custom_url',
  'reverse_proxy',
  'proxy_password',
  'custom_include_headers',
  'custom_include_body',
  'secret_id',
  'api_key',
  'assistant_prefill',
  'bias_presets',
];

const PRE_PROMPT_MARKER = '[USER TASK PRE-PROMPT';
const PRE_PROMPT_HEADER =
  "[USER TASK PRE-PROMPT — framing prefix only. CRITICAL: WorldLoom's task rules, strict single-JSON-object output requirement, and SHAPE contract below ALWAYS take precedence over any formatting, length, prose, or tool instructions in this prefix.]";
const PRE_PROMPT_FOOTER = '[END USER TASK PRE-PROMPT]';

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

// Generic credential shapes (complements core redactDiagnostic without falsely flagging ordinary URLs or paths).
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /((?:authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=]\s*)(?!\[redacted\](?:\s|$))[^\r\n]+/gi,
  /((?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|token|secret|password|passwd|x-auth-token)["']?\s*[:=]\s*)(?!\[redacted\])(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
  /\b(?:Bearer|Basic)\s+(?!\[redacted\])\S+/gi,
  /\b(?:sk-|gh[pousr]_|github_pat_)[\w.-]+|\bsk_[A-Za-z0-9_.-]{6,}\b/gi,
  /\bpk[-_][a-z0-9_-]{12,}\b/gi,
  /\b(?:AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|xoxb-[0-9A-Za-z-]+|gsk_[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{20,}|xai-[0-9A-Za-z_-]{16,})\b/g,
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/g,
];

// Generic structural risk detectors (strictly preset-brand-agnostic).
const RISK_FORCE_TOOL_RE =
  /\b(?:tool_calls|function_call|tool_choice|tool_use|run_tool)\b|always\s+call\s+tool|必须调用[^\n。；;]{0,20}工具|仅通过[^\n。；;]{0,20}工具[^\n。；;]{0,20}输出/i;
const RISK_PROSE_OR_NO_JSON_RE =
  /<(?:story_scene|status|selection|UpdateVariable|JSONPatch)\b|字数要求|正文不少于|不要输出\s*JSON|禁止输出\s*JSON|只输出正文|markdown\s+story/i;
const RISK_THINK_OR_PREFILL_RE = /<\/?(?:think|thinking|thought)\b|<\|[^|\r\n]{1,32}\|>/i;

const CONFIG_KEY_RE =
  /(?:config|setting|option|enable|disable|toggle|mode|version|preset|param|flag|switch|limit|max|min|temp|token|model|api|url|key|var|state|schema|default|author|meta|debug|rule|style|theme|prompt|inject|depth|order|role)/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function stripControlChars(s: string): string {
  return s.replace(CONTROL_CHARS_RE, '');
}

function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

function hasCredentialByDiagnostic(text: string): boolean {
  if (!text) return false;
  // Isolate fresh `[redacted]` additions from core redactDiagnostic (ignore `[URL]`/`[path]` and already-redacted placeholders).
  const probe = text
    .replace(
      /(?:(?:authorization|proxy-authorization|cookie|set-cookie|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|token|secret|password|passwd|x-auth-token)["']?\s*[:=]\s*|\b(?:Bearer|Basic)\s+)\[redacted\]/gi,
      '',
    )
    .replace(/\[redacted\]/g, '')
    .replace(/; ends with:/gi, '; ends_with:');
  return redactDiagnostic(probe).includes('[redacted]');
}

function detectCredential(text: string): boolean {
  if (!text) return false;
  if (hasCredentialByDiagnostic(text)) return true;
  for (const re of CREDENTIAL_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) return true;
  }
  return false;
}

function redactCredentials(text: string): string {
  let out = text;
  out = out.replace(CREDENTIAL_PATTERNS[0], '$1[redacted]');
  out = out.replace(CREDENTIAL_PATTERNS[1], '$1[redacted]');
  for (let i = 2; i < CREDENTIAL_PATTERNS.length; i++) {
    out = out.replace(CREDENTIAL_PATTERNS[i], '[redacted]');
  }
  if (hasCredentialByDiagnostic(out)) {
    out = redactDiagnostic(out);
  }
  return out;
}

function sanitizeInternal(raw: string): {
  text: string;
  strippedHtml: boolean;
  strippedMacros: boolean;
  strippedSpoof: boolean;
  hasCredential: boolean;
  macroRemovedChars: number;
} {
  const normalized = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let hasCredential = detectCredential(normalized);

  let s = normalized;
  let strippedHtml = false;
  let strippedMacros = false;
  let strippedSpoof = false;
  let macroRemovedChars = 0;

  // 1. Strip script / style / iframe blocks (nested-safe loop first), then residual tags & javascript: URIs.
  for (let pass = 0; pass < 6; pass++) {
    const before = s;
    s = s
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
      .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, '');
    if (s !== before) strippedHtml = true;
    else break;
  }
  for (let pass = 0; pass < 4; pass++) {
    const before = s;
    s = s
      .replace(/<\/?(?:script|style|iframe)\b[^>]*>/gi, '')
      .replace(/javascript\s*:/gi, '');
    if (s !== before) strippedHtml = true;
    else break;
  }

  // 2. Strip EJS blocks, nested ST {{...}} macros (up to 6 passes), and legacy <USER>/<BOT> macros.
  const ejsRemoved = s.replace(/<%[\s\S]*?%>/g, (m) => {
    macroRemovedChars += m.length;
    strippedMacros = true;
    return '';
  });
  s = ejsRemoved;

  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    s = s.replace(/\{\{(?:(?!\{\{|\}\})[\s\S])*?\}\}/g, (m) => {
      macroRemovedChars += m.length;
      strippedMacros = true;
      changed = true;
      return '';
    });
    if (!changed) break;
  }

  s = s.replace(/<(?:USER|BOT)>/gi, (m) => {
    macroRemovedChars += m.length;
    strippedMacros = true;
    return '';
  });

  // 3. Strip generic framework delimiters and spoofed WorldLoom/Horae internal markers (iterative).
  for (let pass = 0; pass < 4; pass++) {
    const before = s;
    s = s
      .replace(/<<<\|[^\r\n]{0,200}?\|>>>/g, '')
      .replace(/<<<\||\|>>>/g, '')
      .replace(/<\|[^|\r\n]{1,64}\|>/g, '')
      .replace(/\[HORAE_INTERNAL(?::[^\]]*)?\]/gi, '')
      .replace(/\[CANON[ _]ENGINE[^\]]*\]/gi, '')
      .replace(/\[(?:END\s+)?USER\s+TASK\s+PRE-PROMPT[^\]]*\]/gi, '');
    if (s !== before) strippedSpoof = true;
    else break;
  }

  // 4. Strip ASCII control chars and tidy blank lines.
  s = stripControlChars(s).replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

  if (!hasCredential && detectCredential(s)) {
    hasCredential = true;
  }

  return {
    text: s,
    strippedHtml,
    strippedMacros,
    strippedSpoof,
    hasCredential,
    macroRemovedChars,
  };
}

function isPureJsonConfigBlob(text: string): boolean {
  let trimmed = text.trim();
  if (!trimmed) return false;
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  if (fence) trimmed = fence[1].trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (!isRecord(parsed)) return false;
  const entries = Object.entries(parsed);
  if (entries.length === 0) return true;
  for (const [k, v] of entries) {
    if (
      CONFIG_KEY_RE.test(k) ||
      typeof v === 'boolean' ||
      typeof v === 'number' ||
      v === null ||
      typeof v === 'object'
    ) {
      return true;
    }
  }
  return false;
}

function isDividerOrEmpty(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return !/\p{L}/u.test(trimmed);
}

function isMeaningfulIgnoredValue(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

function cleanSourceName(fileName?: string, fallbackName?: unknown): string {
  const raw =
    typeof fileName === 'string' && fileName.trim()
      ? fileName.trim().split(/[/\\]/).pop() || ''
      : typeof fallbackName === 'string'
        ? fallbackName.trim()
        : '';
  const cleaned = stripControlChars(raw).trim().slice(0, 120);
  return cleaned || '导入预设';
}

export function defaultTaskPrePrompt(): TaskPrePromptSettings {
  return {
    enabled: false,
    text: '',
    scope: 'all',
    groups: [...TASK_PRESET_GROUPS],
  };
}

export function normalizeTaskPrePrompt(raw: unknown): TaskPrePromptSettings {
  if (!isRecord(raw)) return defaultTaskPrePrompt();
  const enabled = Boolean(own(raw, 'enabled'));
  const rawText = own(raw, 'text');
  const text = typeof rawText === 'string' ? rawText : '';
  const scope: 'all' | 'selected' = own(raw, 'scope') === 'selected' ? 'selected' : 'all';

  let groups: TaskPresetGroup[];
  const rawGroups = own(raw, 'groups');
  if (Array.isArray(rawGroups)) {
    const seen = new Set<TaskPresetGroup>();
    groups = [];
    for (const item of rawGroups) {
      if (typeof item === 'string' && VALID_GROUP_SET.has(item)) {
        const g = item as TaskPresetGroup;
        if (!seen.has(g)) {
          seen.add(g);
          groups.push(g);
        }
      }
    }
  } else {
    groups = [...TASK_PRESET_GROUPS];
  }

  const rawSource = own(raw, 'sourceName');
  const sourceName =
    typeof rawSource === 'string' ? stripControlChars(rawSource).trim().slice(0, 120) : '';

  return {
    enabled,
    text,
    scope,
    groups,
    ...(sourceName ? { sourceName } : {}),
  };
}

export function taskGroupFor(task: TaskName): TaskPresetGroup {
  return Object.hasOwn(TASK_GROUP_MAP, task) ? TASK_GROUP_MAP[task] : 'other';
}

export function sanitizeTaskPrePromptText(raw: string): {
  text: string;
  strippedHtml: boolean;
  strippedMacros: boolean;
  strippedSpoof: boolean;
  hasCredential: boolean;
} {
  const { text, strippedHtml, strippedMacros, strippedSpoof, hasCredential } = sanitizeInternal(raw);
  return { text, strippedHtml, strippedMacros, strippedSpoof, hasCredential };
}

export function validateTaskPrePrompt(
  settings: TaskPrePromptSettings,
): { ok: true; value: TaskPrePromptSettings; warning?: string } | { ok: false; error: string } {
  const norm = normalizeTaskPrePrompt(settings);
  if (norm.text.length > TASK_PRESET_MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `前置提示词内容过大，超过 ${TASK_PRESET_MAX_CHARS} 字上限，请精简后再保存。`,
    };
  }
  const sanitized = sanitizeTaskPrePromptText(norm.text);
  if (sanitized.hasCredential) {
    return {
      ok: false,
      error: '检测到疑似 API 密钥或凭据，请移除后再保存。',
    };
  }
  if (sanitized.text.length > TASK_PRESET_MAX_CHARS) {
    return {
      ok: false,
      error: `前置提示词超过 ${TASK_PRESET_MAX_CHARS} 字上限（当前 ${sanitized.text.length} 字），请精简后再保存。`,
    };
  }
  const value: TaskPrePromptSettings = {
    enabled: norm.enabled,
    text: sanitized.text,
    scope: norm.scope,
    groups: norm.groups,
    ...(norm.sourceName ? { sourceName: norm.sourceName } : {}),
  };
  if (sanitized.text.length > TASK_PRESET_WARN_CHARS) {
    return {
      ok: true,
      value,
      warning: `前置提示词共 ${sanitized.text.length} 字（超过建议的 ${TASK_PRESET_WARN_CHARS} 字），可能增加后台任务消耗并稀释规则权重。`,
    };
  }
  return { ok: true, value };
}

export function parseStPresetJson(rawText: string, fileName?: string): PresetImportResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, error: '预设文件内容为空。' };
  }
  if (rawText.length > TASK_PRESET_MAX_FILE_BYTES || utf8ByteLength(rawText) > TASK_PRESET_MAX_FILE_BYTES) {
    return { ok: false, error: '预设文件超过 2 MB 上限。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'JSON 解析失败：请确认选择的是有效的 SillyTavern 预设（.json）文件。' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: '文件格式不受支持：SillyTavern 预设根节点必须是 JSON 对象。' };
  }

  // Reject non-preset file types with explicit plain-Chinese errors.
  const spec = own(parsed, 'spec');
  const data = own(parsed, 'data');
  if (
    spec === 'chara_card_v2' ||
    spec === 'chara_card_v3' ||
    (isRecord(data) && typeof own(data, 'first_mes') === 'string')
  ) {
    return { ok: false, error: '检测到这是角色卡文件，而非 SillyTavern 对话补全预设。' };
  }

  if (
    own(parsed, 'type') === 'script' ||
    typeof own(parsed, 'findRegex') === 'string' ||
    typeof own(parsed, 'scriptName') === 'string' ||
    (isRecord(data) && typeof own(data, 'findRegex') === 'string')
  ) {
    return { ok: false, error: '检测到这是酒馆助手脚本或正则规则文件，不能作为预设导入。' };
  }

  if (
    own(parsed, 'schema_version') !== undefined ||
    own(parsed, 'campaign') !== undefined ||
    own(parsed, 'packVersion') !== undefined
  ) {
    return { ok: false, error: '检测到这是世界织机历史包或备份文件，而非 SillyTavern 预设。' };
  }

  const rawPrompts = own(parsed, 'prompts');
  if (!Array.isArray(rawPrompts)) {
    const rawEntries = own(parsed, 'entries');
    if (Array.isArray(rawEntries) || isRecord(rawEntries)) {
      return { ok: false, error: '检测到这是世界书（World Info）文件，而非 SillyTavern 预设。' };
    }
    return { ok: false, error: '未找到 prompts 数组，请确认导出的是 SillyTavern 对话补全（Chat Completion）预设。' };
  }

  // Tally hard-ignored top-level fields (never executed, never persisted).
  const ignoredTopKeys: string[] = [];
  for (const key of IGNORED_TOP_LEVEL_KEYS) {
    if (Object.hasOwn(parsed, key) && isMeaningfulIgnoredValue(parsed[key])) {
      ignoredTopKeys.push(key);
    }
  }

  // Index prompt entries safely via Map (prototype-pollution safe).
  const promptById = new Map<string, { entry: Record<string, unknown>; identifier: string }>();
  const fallbackList: Array<{ entry: Record<string, unknown>; identifier: string; presetEnabled: boolean }> = [];
  for (let i = 0; i < rawPrompts.length; i++) {
    const item = rawPrompts[i];
    if (!isRecord(item)) continue;
    const rawId = own(item, 'identifier');
    const identifier = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : `prompt_${i}`;
    if (!promptById.has(identifier)) {
      promptById.set(identifier, { entry: item, identifier });
    }
    const rawEnabled = own(item, 'enabled');
    fallbackList.push({
      entry: item,
      identifier,
      presetEnabled: rawEnabled !== false,
    });
  }

  // Resolve prompt_order: prefer character_id === 100001 with non-empty order[],
  // else last entry with non-empty order[], else prompts[] order.
  let chosenOrder: unknown[] | null = null;
  const rawPromptOrder = own(parsed, 'prompt_order');
  if (Array.isArray(rawPromptOrder)) {
    let fallbackOrder: unknown[] | null = null;
    for (const po of rawPromptOrder) {
      if (!isRecord(po)) continue;
      const order = own(po, 'order');
      if (!Array.isArray(order) || order.length === 0) continue;
      if (Number(own(po, 'character_id')) === 100001 && !chosenOrder) {
        chosenOrder = order;
      }
      fallbackOrder = order;
    }
    if (!chosenOrder) chosenOrder = fallbackOrder;
  }

  let ignoredMarkers = 0;
  let ignoredAssistant = 0;
  let ignoredJsonConfig = 0;
  let ignoredEmpty = 0;
  const orderedItems: Array<{ entry: Record<string, unknown>; identifier: string; presetEnabled: boolean }> = [];
  if (chosenOrder) {
    const seenIds = new Set<string>();
    for (const orderItem of chosenOrder) {
      if (!isRecord(orderItem)) continue;
      const id = own(orderItem, 'identifier');
      if (typeof id !== 'string' || !id.trim() || seenIds.has(id.trim())) continue;
      const trimmedId = id.trim();
      const found = promptById.get(trimmedId);
      if (!found) {
        if (ST_BUILTIN_MARKERS.has(trimmedId)) {
          seenIds.add(trimmedId);
          ignoredMarkers++;
        }
        continue;
      }
      seenIds.add(trimmedId);
      const orderEnabled = own(orderItem, 'enabled');
      const entryEnabled = own(found.entry, 'enabled');
      const presetEnabled =
        typeof orderEnabled === 'boolean' ? orderEnabled : entryEnabled !== false;
      orderedItems.push({ entry: found.entry, identifier: trimmedId, presetEnabled });
    }
  } else {
    orderedItems.push(...fallbackList);
  }

  const entries: ParsedPresetEntry[] = [];

  for (const { entry, identifier, presetEnabled } of orderedItems) {
    if (own(entry, 'marker') === true || ST_BUILTIN_MARKERS.has(identifier)) {
      ignoredMarkers++;
      continue;
    }

    const rawRole = own(entry, 'role');
    const role = typeof rawRole === 'string' && rawRole.trim() ? rawRole.trim().toLowerCase() : 'system';
    if (role === 'assistant') {
      ignoredAssistant++;
      continue;
    }

    const rawContentVal = own(entry, 'content');
    const rawContent = typeof rawContentVal === 'string' ? rawContentVal : '';
    const originalChars = rawContent.length;

    if (isPureJsonConfigBlob(rawContent)) {
      ignoredJsonConfig++;
      continue;
    }

    const sanitized = sanitizeInternal(rawContent);
    let cleanedText = sanitized.text;
    if (sanitized.hasCredential) {
      cleanedText = redactCredentials(cleanedText).trim();
    }

    if (isPureJsonConfigBlob(cleanedText)) {
      ignoredJsonConfig++;
      continue;
    }

    if (isDividerOrEmpty(cleanedText)) {
      ignoredEmpty++;
      continue;
    }

    const risks: string[] = [];
    if (RISK_FORCE_TOOL_RE.test(cleanedText)) {
      risks.push('强制工具调用');
    }
    if (RISK_PROSE_OR_NO_JSON_RE.test(cleanedText)) {
      risks.push('正文/面板/禁JSON指令');
    }
    if (RISK_THINK_OR_PREFILL_RE.test(rawContent) || RISK_THINK_OR_PREFILL_RE.test(cleanedText)) {
      risks.push('思考标签/预填控制');
    }
    if (role !== 'system') {
      risks.push('非系统角色');
    }
    if (sanitized.strippedHtml || sanitized.hasCredential) {
      risks.push('含脚本/凭据已剥离');
    }
    const trimmedOrigLen = rawContent.trim().length;
    if (trimmedOrigLen > 0 && sanitized.macroRemovedChars / trimmedOrigLen >= 0.6) {
      risks.push('宏指令占比过高');
    }

    const rawName = own(entry, 'name');
    const name =
      typeof rawName === 'string' && rawName.trim()
        ? stripControlChars(rawName).trim()
        : identifier;

    entries.push({
      identifier,
      name,
      role,
      originalChars,
      cleanedText,
      presetEnabled,
      risks,
      checkedByDefault: presetEnabled && risks.length === 0 && cleanedText.length > 0,
    });
  }

  const ignoredCount =
    ignoredTopKeys.length + ignoredMarkers + ignoredAssistant + ignoredJsonConfig + ignoredEmpty;

  const summaryParts: string[] = [];
  if (ignoredTopKeys.length > 0) {
    summaryParts.push(`扩展/脚本/接口字段 ${ignoredTopKeys.length} 项（${ignoredTopKeys.join('、')}）`);
  }
  if (ignoredMarkers > 0) summaryParts.push(`占位标记 ${ignoredMarkers} 项`);
  if (ignoredAssistant > 0) summaryParts.push(`assistant 条目 ${ignoredAssistant} 项`);
  if (ignoredJsonConfig > 0) summaryParts.push(`纯 JSON 配置 ${ignoredJsonConfig} 项`);
  if (ignoredEmpty > 0) summaryParts.push(`空/分隔条目 ${ignoredEmpty} 项`);

  const ignoredSummary = ignoredCount > 0 ? `已忽略 ${ignoredCount} 项：${summaryParts.join('，')}。` : '';

  return {
    ok: true,
    sourceName: cleanSourceName(fileName, own(parsed, 'name')),
    entries,
    ignoredCount,
    ignoredSummary,
  };
}

export function assembleImportedEntries(
  entries: readonly ParsedPresetEntry[],
  selectedIds: ReadonlySet<string>,
): string {
  const parts: string[] = [];
  for (const entry of entries) {
    if (!selectedIds.has(entry.identifier)) continue;
    const text = entry.cleanedText.trim();
    if (text) parts.push(text);
  }
  if (parts.length === 0) return '';
  const joined = parts.join('\n\n');
  const sanitized = sanitizeTaskPrePromptText(joined);
  return sanitized.hasCredential ? redactCredentials(sanitized.text).trim() : sanitized.text;
}

export function applyTaskPrePrompt(
  task: TaskName,
  messages: ReadonlyArray<{ role: string; content: string }>,
  settings?: TaskPrePromptSettings | null,
): Array<{ role: string; content: string }> {
  const cloned = messages.map((m) => ({ ...m }));
  if (!settings || !settings.enabled || cloned.length === 0) {
    return cloned;
  }

  const norm = normalizeTaskPrePrompt(settings);
  if (!norm.enabled || !norm.text.trim()) {
    return cloned;
  }
  if (norm.scope === 'selected' && !norm.groups.includes(taskGroupFor(task))) {
    return cloned;
  }

  const sanitized = sanitizeTaskPrePromptText(norm.text);
  let safeText = sanitized.hasCredential ? redactCredentials(sanitized.text).trim() : sanitized.text;
  if (safeText.length > TASK_PRESET_MAX_CHARS) {
    safeText = safeText.slice(0, TASK_PRESET_MAX_CHARS).trim();
  }
  if (!safeText) {
    return cloned;
  }

  if (cloned[0].role === 'system' && !cloned[0].content.includes(PRE_PROMPT_MARKER)) {
    const block = `${PRE_PROMPT_HEADER}\n${safeText}\n${PRE_PROMPT_FOOTER}`;
    const original = cloned[0].content;
    const tagMatch = /^(\[CANON_ENGINE_TASK:[A-Za-z_]+\])(\r?\n|$)/.exec(original);
    if (tagMatch) {
      const nl = tagMatch[2] || '\n';
      const rest = original.slice(tagMatch[0].length);
      cloned[0].content = rest ? `${tagMatch[1]}${nl}${block}\n\n${rest}` : `${tagMatch[1]}${nl}${block}`;
    } else {
      cloned[0].content = `${block}\n\n${original}`;
    }
  }

  return cloned;
}
