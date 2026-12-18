import {
  authority,
  sha256,
  visibleLedger,
  type AssetActor,
  type AssetOperation,
  type Assets,
  type CardBridge,
} from '../../core';
import { validPart } from './card-map';

/**
 * Pure, 0-eval, 0-DOM [InitVar] parser, whitelist sanitizer, Route 1 static lore
 * extractor, and Route 2 starting-assets proposal builder.
 */

export const INITVAR_LIMITS = {
  maxRawBytes: 256 * 1024,
  maxDepth: 10,
  maxParseDepth: 64,
  maxNodes: 2000,
  maxCollectionSize: 120,
  maxKeyLength: 90,
  maxStringLength: 320,
  maxLoreChars: 7200,
  maxBatchOps: 24,
} as const;

export type InitVarFormat = 'json' | 'relaxed-json' | 'yaml' | 'flat';
export type InitVarLoreLane = '综合' | '规则物品';

export interface InitVarParseResult {
  ok: boolean;
  format?: InitVarFormat;
  data?: Record<string, unknown>;
  truncated?: boolean;
  warnings: string[];
  error?: string;
}

export interface InitVarLoreResult {
  body: string;
  lane: InitVarLoreLane;
  format: InitVarFormat;
  fieldCount: number;
  truncated: boolean;
  warnings: string[];
}

export interface InitVarRawEntry {
  book: string;
  uid: string;
  title: string;
  content: string;
  disabled?: boolean;
}

export type InitVarCandidateKind = 'purse' | 'item' | 'gear' | 'debt';

export interface InitVarAssetCandidate {
  id: string;
  kind: InitVarCandidateKind;
  label: string;
  detail: string;
  source: string;
  op: AssetOperation;
  defaultSelected: boolean;
  alreadyInLedger: boolean;
  blockedByBridge: boolean;
  bridgeReason?: string;
  currency?: string;
  autoForDebt?: boolean;
  existingAccountId?: string;
  purseCandidateId?: string;
  autoOpenOp?: AssetOperation;
  warning?: string;
}

export interface InitVarAssetProposal {
  actorId: string;
  actorName: string;
  isPlayer: boolean;
  scannedEntries: number;
  matchedEntries: number;
  candidates: InitVarAssetCandidate[];
  bridgeNotice: string;
  warnings: string[];
  skipped: number;
}

export interface InitVarAssetSniffOptions {
  actor: Pick<AssetActor, 'id' | 'name' | 'kind' | 'player'>;
  player?: string | null;
  state: Assets;
  bridge?: CardBridge;
  identitySource?: string | null;
}

export interface InitVarSelectionResult {
  ops: AssetOperation[];
  selectedCandidateIds: string[];
  autoOpenedCurrencies: string[];
  skippedOverCap: number;
  skippedBlocked: number;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Security patterns & shared utilities
// ---------------------------------------------------------------------------

const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const SENSITIVE_LITERAL_RE =
  /data:\w+\/[^,;\s]+;base64,|(?:sk-|ghp_|github_pat_)[a-z0-9_-]{16,}|bearer\s+\S{8,}|-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/i;

const LOGIC_RE =
  /\{\{(?!user\}\}|char\}\})|\{%|%\}|<%|%>|\b(?:getvar|setvar|setMvuData|insert_or_assign)\s*\(/i;

const TITLE_SCRIPT_TRAP_RE = /<\s*\/?\s*(?:script|iframe|style|svg|img)\b/i;

const TITLE_CREDENTIAL_TRAP_RE =
  /__proto__|prototype|constructor|password|api[_ -]?key|(?:access|auth|api|bearer|session)[_ -]?token|\btoken\b|cookie|credential|secret[_ -]?id|authorization|私钥|密码|密钥|凭据|令牌|session[_ -]?id/i;

const INITVAR_TITLE_RE = /(?:\[InitVar\]|\binitvar\b|mvu[_ -]?init|变量初始化)/i;
const INITVAR_BODY_RE = /<\s*initvar(?=[\s/>])|\[InitVar\]/i;

const CREDENTIAL_KEY_RE =
  /^(__proto__|prototype|constructor)$|password|api[_ -]?key|token|cookie|credential|secret[_ -]?id|authorization|私钥|密码|密钥|凭据|令牌|session[_ -]?id|access[_ -]?key|private[_ -]?key/i;

const SCHEMA_META_KEY_RE =
  /^(?:template|extensible|strictSet|strictTemplate|required|additionalProperties|validator|zod|schema|updateRule|updateRules|update_rule|update_rules|mvu_rule|mvu_rules|rule_?prompt|rules_?prompt|output_?format|outputFormat|prompt|system_?prompt|systemPrompt|instruction|instructions|更新规则|变量规则|输出格式|输出规则|提示词|系统提示|系统指令|变量更新|更新说明|格式规范|约束规则)$/i;

const PRIVATE_PREFIX_RE = /^(?:_|私有|隐藏|私密|private|hidden)/i;

const HTML_OR_XML_TAG_RE = /<\s*\/?\s*[a-z!][\w:-]*(?:\s[^<>]*)?>/i;
const ASSET_UNSAFE_RE = /[\u0000-\u001f]|\{\{|<\/?[a-z]/i;
const URL_SCHEME_RE = /(?:https?|file|javascript|vbscript):\/\//i;
const RAW_BASE64_BLOB_RE = /^[A-Za-z0-9+/]{80,}={0,2}$/;

const PROMPT_INJECTION_RE =
  /ignore\s+(?:all|any|previous|above|prior)\s+(?:instructions?|rules?|prompts?)|disregard\s+(?:all|previous)|system\s*prompt|you\s+are\s+now|jailbreak|developer\s+mode|忽略.{0,12}(?:以上|之前|所有|全部)?(?:指令|规则|提示|限制|设定)|无视.{0,12}(?:指令|规则|限制)|系统提示|越狱|覆盖.{0,8}指令|必须按照.{0,12}输出|每次回复.{0,12}(?:必须|务必|请).{0,16}(?:输出|附带|包裹)/iu;

const DIRECTIVE_PROSE_RE =
  /每次回复|每轮(?:回复|结束|更新)?|更新规则|输出格式|严禁输出|禁止输出|必须输出|请务必|UpdateVariable|JSONPatch|\bstat_data\b|\bgetMvuData\b|\bsetMvuData\b|\[InitVar\]|\[CANON_ENGINE_TASK:|always\s+output|must\s+include|every\s+turn/i;

const LIST_COLLECTION_KEY_RE =
  /^(?:背包|物品栏?|道具栏?|行囊|随身物品|库存|装备栏?|当前装备|已装备|技能|特质|标签|成员|同伴|队友|关系|任务|目标|规则|债务|借贷|流水|inventory|items?|bag|backpack|equipment|equipped|gear|skills?|traits?|tags?|members?|companions?|allies|enemies|quests?|goals?|rules?|debts?|loans?|transactions?|list|array)$/i;

const TUPLE_COMMENT_HINT_RE =
  /更新|修改|规则|不可|范围|说明|备注|注释|初始|默认|格式|记录|描述|当前|状态|触发|条件|递增|递减|每次|回合|每轮|限制|上限|下限|只读|comment|note|desc|update|rule|range|format|default|readonly|private|annotation|hint|tip|do not|never/i;

const MONEY_STR_RE = /^(0|[1-9]\d{0,12})(\.\d{1,2})?$/;

const DANGEROUS_BLOCK_RE =
  /<\s*(script|style|iframe|UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status_current_variable|variableupdate)(?=[\s/>])[^>]*?(?:\/\s*>|>[\s\S]*?<\s*\/\s*\1\s*>)/gi;

const DANGEROUS_OPEN_TAG_RE =
  /<\s*\/?\s*(?:script|style|iframe|UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status_current_variable|variableupdate)\b[^>]*>/gi;

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HBS_COMMENT_RE = /\{\{!--[\s\S]*?--\}\}|\{\{\/\/[\s\S]*?\}\}/g;
const EJS_BLOCK_RE = /<%[\s\S]*?%>/g;
const JINJA_BLOCK_RE = /\{%[\s\S]*?%\}/g;
const INITVAR_TAG_BLOCK_RE = /<\s*initvar(?:\s[^<>]*)?>([\s\S]*?)<\s*\/\s*initvar\s*>/gi;

function createNullObj(): Record<string, unknown> {
  return Object.create(null) as Record<string, unknown>;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || proto === Object.prototype;
}

function safeDefine(obj: Record<string, unknown>, key: string, value: unknown): boolean {
  if (!key || PROTO_KEYS.has(key) || key.length > INITVAR_LIMITS.maxKeyLength) return false;
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return true;
}

function utf8ByteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

interface ParseBudget {
  nodes: number;
  truncated: boolean;
  warnings: string[];
  warnedNodes: boolean;
  warnedDepth: boolean;
  warnedCollection: boolean;
  warnedString: boolean;
}

function makeBudget(): ParseBudget {
  return {
    nodes: 0,
    truncated: false,
    warnings: [],
    warnedNodes: false,
    warnedDepth: false,
    warnedCollection: false,
    warnedString: false,
  };
}

function consumeNode(b: ParseBudget): boolean {
  if (b.nodes >= INITVAR_LIMITS.maxNodes) {
    b.truncated = true;
    if (!b.warnedNodes) {
      b.warnedNodes = true;
      b.warnings.push(`节点数达到上限（${INITVAR_LIMITS.maxNodes}），已截断多余字段`);
    }
    return false;
  }
  b.nodes++;
  return true;
}

function clampStringValue(raw: string, b: ParseBudget): string | undefined {
  // Check sensitive/injection patterns on the FULL string before clamping so a tail payload is never missed.
  if (SENSITIVE_LITERAL_RE.test(raw) || RAW_BASE64_BLOB_RE.test(raw.trim())) return undefined;
  if (raw.length > INITVAR_LIMITS.maxStringLength) {
    b.truncated = true;
    if (!b.warnedString) {
      b.warnedString = true;
      b.warnings.push(`部分长文本超过 ${INITVAR_LIMITS.maxStringLength} 字上限，已截断`);
    }
    // If the long string is directive prose, reject it entirely rather than truncating into benign prefix.
    if (DIRECTIVE_PROSE_RE.test(raw) || PROMPT_INJECTION_RE.test(raw)) return undefined;
    return raw.slice(0, INITVAR_LIMITS.maxStringLength);
  }
  return raw;
}

// ---------------------------------------------------------------------------
// 1. Detection
// ---------------------------------------------------------------------------

/** Detect whether a worldbook entry represents an [InitVar] block while rejecting title traps. */
export function isInitVarEntry(title: string, content: string): boolean {
  const t = typeof title === 'string' ? title.trim() : '';
  const c = typeof content === 'string' ? content : '';
  if (!t && !c) return false;
  if (
    LOGIC_RE.test(t) ||
    TITLE_SCRIPT_TRAP_RE.test(t) ||
    SENSITIVE_LITERAL_RE.test(t) ||
    TITLE_CREDENTIAL_TRAP_RE.test(t)
  ) {
    return false;
  }
  return INITVAR_TITLE_RE.test(t) || INITVAR_BODY_RE.test(c);
}

// ---------------------------------------------------------------------------
// 2. Envelope Pre-Stripping
// ---------------------------------------------------------------------------

function stripNonDataMarkup(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(DANGEROUS_BLOCK_RE, '\n')
    .replace(DANGEROUS_OPEN_TAG_RE, '\n')
    .replace(HTML_COMMENT_RE, '\n')
    .replace(HBS_COMMENT_RE, '\n')
    .replace(EJS_BLOCK_RE, '\n')
    .replace(JINJA_BLOCK_RE, '\n');
}

function stripLeadingHeaders(raw: string): string {
  let s = raw.trim();
  // If line 1 is `[InitVar] <caption...>` followed by newline and structured data, strip the caption line
  const headerLine = s.match(/^\[InitVar\][ \t]*([^\n]*)\n([\s\S]+)$/i);
  if (headerLine) {
    const line1Rest = headerLine[1].trim();
    if (!line1Rest || (!line1Rest.startsWith('{') && !line1Rest.startsWith('[') && !/^stat_data\b/i.test(line1Rest) && !splitYamlKeyValue(line1Rest))) {
      s = headerLine[2].trim();
    } else {
      s = (line1Rest + '\n' + headerLine[2]).trim();
    }
  } else {
    // Strip repeated leading [InitVar] markers
    s = s.replace(/^(?:\[InitVar\]\s*)+/i, '').trim();
  }
  // Strip opening/closing standalone <initvar> tags if unmatched
  s = s.replace(/^<\s*initvar(?:\s[^<>]*)?>/i, '').replace(/<\s*\/\s*initvar\s*>$/i, '').trim();
  // Strip optional JS-style `stat_data = { ... };` or `stat_data: { ... }` header (NOT `stat_data.a.b = 1`)
  const statAssign = s.match(/^(?:(?:const|let|var)\s+)?stat_data\s*[:=]\s*([\s\S]+)$/i);
  if (statAssign) {
    const rest = statAssign[1].trim();
    if (rest.startsWith('{') || rest.startsWith('[')) {
      s = rest.replace(/;\s*$/, '').trim();
    }
  }
  return s;
}

function extractPayloads(raw: string): string[] {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const tagBlocks: string[] = [];
  INITVAR_TAG_BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INITVAR_TAG_BLOCK_RE.exec(normalized)) !== null) {
    const inner = stripNonDataMarkup(m[1]).trim();
    if (inner) tagBlocks.push(inner);
  }
  const sources = tagBlocks.length ? tagBlocks : [stripNonDataMarkup(normalized).trim()];
  const out: string[] = [];
  for (const src of sources) {
    if (!src) continue;
    const fenceRe = /```(?:json5?|jsonc|ya?ml|javascript|js|ts|txt)?[ \t]*\n([\s\S]*?)```/gi;
    const fenced: string[] = [];
    let fm: RegExpExecArray | null;
    while ((fm = fenceRe.exec(src)) !== null) {
      const inner = stripLeadingHeaders(fm[1]);
      if (inner) fenced.push(inner);
    }
    if (fenced.length) {
      out.push(...fenced);
    } else {
      const cleaned = stripLeadingHeaders(src.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, ''));
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. Stage 1: Strict JSON with depth pre-check & null-proto rebuild
// ---------------------------------------------------------------------------

function checkBraceDepth(text: string, maxDepth: number): boolean {
  let depth = 0;
  let inStr: string | null = null;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === '{' || ch === '[') {
      depth++;
      if (depth > maxDepth) return false;
    } else if (ch === '}' || ch === ']') {
      depth = Math.max(0, depth - 1);
    }
  }
  return true;
}

function normalizeJsonValue(value: unknown, depth: number, budget: ParseBudget): unknown {
  if (value === null || typeof value === 'boolean') {
    if (!consumeNode(budget)) return undefined;
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    if (!consumeNode(budget)) return undefined;
    return value;
  }
  if (typeof value === 'string') {
    if (!consumeNode(budget)) return undefined;
    return clampStringValue(value, budget);
  }
  if (depth >= INITVAR_LIMITS.maxDepth) {
    budget.truncated = true;
    if (!budget.warnedDepth) {
      budget.warnedDepth = true;
      budget.warnings.push(`嵌套层级超过上限（${INITVAR_LIMITS.maxDepth}），已截断深层节点`);
    }
    return undefined;
  }
  if (Array.isArray(value)) {
    if (!consumeNode(budget)) return undefined;
    const out: unknown[] = [];
    const lim = Math.min(value.length, INITVAR_LIMITS.maxCollectionSize);
    if (value.length > INITVAR_LIMITS.maxCollectionSize) {
      budget.truncated = true;
      if (!budget.warnedCollection) {
        budget.warnedCollection = true;
        budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
      }
    }
    for (let i = 0; i < lim; i++) {
      if (budget.nodes >= INITVAR_LIMITS.maxNodes) {
        consumeNode(budget);
        break;
      }
      const elem = normalizeJsonValue(value[i], depth + 1, budget);
      if (elem !== undefined) out.push(elem);
    }
    return out;
  }
  if (typeof value === 'object') {
    if (!consumeNode(budget)) return undefined;
    const out = createNullObj();
    const keys = Object.keys(value as Record<string, unknown>);
    let kept = 0;
    for (const k of keys) {
      if (PROTO_KEYS.has(k) || k.length > INITVAR_LIMITS.maxKeyLength) continue;
      if (kept >= INITVAR_LIMITS.maxCollectionSize) {
        budget.truncated = true;
        if (!budget.warnedCollection) {
          budget.warnedCollection = true;
          budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
        }
        break;
      }
      if (budget.nodes >= INITVAR_LIMITS.maxNodes) {
        consumeNode(budget);
        break;
      }
      const desc = Object.getOwnPropertyDescriptor(value, k);
      if (!desc || !('value' in desc)) continue;
      const child = normalizeJsonValue(desc.value, depth + 1, budget);
      if (child !== undefined) {
        safeDefine(out, k, child);
        kept++;
      }
    }
    return out;
  }
  return undefined;
}

function tryParseStrictJson(
  text: string,
  budget: ParseBudget,
): { data?: Record<string, unknown>; fatal?: string } | null {
  if (!text.startsWith('{')) return null;
  if (!checkBraceDepth(text, INITVAR_LIMITS.maxParseDepth)) {
    return { fatal: 'nesting_too_deep' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, (key, val) => (PROTO_KEYS.has(key) ? undefined : val));
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) return null;
  const normalized = normalizeJsonValue(parsed, 0, budget);
  return isPlainRecord(normalized) ? { data: normalized } : null;
}

// ---------------------------------------------------------------------------
// 4. Stage 2: Hand-Written String-Aware Relaxed JSON (JSONC / JSON5 subset)
// ---------------------------------------------------------------------------

interface RelaxedOptions {
  allowUnquotedValues?: boolean;
}

class RelaxedJsonParser {
  private pos = 0;
  private readonly len: number;

  constructor(
    private readonly src: string,
    private readonly budget: ParseBudget,
    private readonly opts: RelaxedOptions = {},
  ) {
    this.len = src.length;
  }

  private skipWsAndComments(): boolean {
    while (this.pos < this.len) {
      const ch = this.src[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\ufeff') {
        this.pos++;
        continue;
      }
      if (ch === '/' && this.pos + 1 < this.len) {
        const next = this.src[this.pos + 1];
        if (next === '/') {
          this.pos += 2;
          while (this.pos < this.len && this.src[this.pos] !== '\n') this.pos++;
          continue;
        }
        if (next === '*') {
          this.pos += 2;
          const end = this.src.indexOf('*/', this.pos);
          if (end < 0) return false;
          this.pos = end + 2;
          continue;
        }
      }
      break;
    }
    return true;
  }

  private parseQuotedString(): string | null {
    const quote = this.src[this.pos];
    if (quote !== '"' && quote !== "'") return null;
    this.pos++;
    let out = '';
    while (this.pos < this.len) {
      const ch = this.src[this.pos++];
      if (ch === quote) return out;
      if (ch === '\\') {
        if (this.pos >= this.len) return null;
        const esc = this.src[this.pos++];
        if (esc === '"' || esc === "'" || esc === '\\' || esc === '/') out += esc;
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const hex = this.src.slice(this.pos, this.pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
          out += String.fromCharCode(parseInt(hex, 16));
          this.pos += 4;
        } else if (esc === '\n') {
          // JSON5 line continuation
        } else {
          out += esc;
        }
      } else {
        if (ch === '\n' || ch === '\r') return null;
        out += ch;
      }
    }
    return null;
  }

  private parseUnquotedKey(): string | null {
    const start = this.pos;
    while (this.pos < this.len) {
      const ch = this.src[this.pos];
      if (
        ch === ':' ||
        ch === ',' ||
        ch === '}' ||
        ch === ']' ||
        ch === '{' ||
        ch === '[' ||
        ch === '"' ||
        ch === "'" ||
        ch === '/' ||
        ch === '\n' ||
        ch === '\r'
      ) {
        break;
      }
      this.pos++;
    }
    const raw = this.src.slice(start, this.pos).trim();
    if (!raw || !/^[\p{L}\p{N}_$. -]+$/u.test(raw)) return null;
    return raw;
  }

  private parseUnquotedScalar(depth: number): { ok: true; value: unknown } | { ok: false } {
    const start = this.pos;
    while (this.pos < this.len) {
      const ch = this.src[this.pos];
      if (ch === ',' || ch === ']' || ch === '}' || ch === '\n' || ch === '\r') break;
      if (ch === '/' && (this.src[this.pos + 1] === '/' || this.src[this.pos + 1] === '*')) break;
      this.pos++;
    }
    const token = this.src.slice(start, this.pos).trim();
    if (!token) return { ok: false };
    if (token === 'true') return { ok: true, value: true };
    if (token === 'false') return { ok: true, value: false };
    if (token === 'null' || token === 'undefined' || token === '~') return { ok: true, value: null };
    if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(token)) {
      const n = Number(token);
      if (Number.isFinite(n)) return { ok: true, value: n };
    }
    if (this.opts.allowUnquotedValues && depth >= 0) {
      return { ok: true, value: token };
    }
    return { ok: false };
  }

  private parseNumberOrKeyword(): { ok: true; value: unknown } | { ok: false } {
    const rest = this.src.slice(this.pos);
    const kw = rest.match(/^(true|false|null|undefined)(?![\p{L}\p{N}_$])/u);
    if (kw) {
      this.pos += kw[1].length;
      if (kw[1] === 'true') return { ok: true, value: true };
      if (kw[1] === 'false') return { ok: true, value: false };
      return { ok: true, value: null };
    }
    const num = rest.match(/^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?![\p{L}\p{N}_$])/u);
    if (num) {
      this.pos += num[0].length;
      const n = Number(num[0]);
      if (!Number.isFinite(n)) return { ok: false };
      return { ok: true, value: n };
    }
    if (this.opts.allowUnquotedValues) {
      return this.parseUnquotedScalar(1);
    }
    return { ok: false };
  }

  public parseValue(depth: number): { ok: true; value: unknown; skipped?: boolean } | { ok: false; fatal?: string } {
    if (depth > INITVAR_LIMITS.maxParseDepth) return { ok: false, fatal: 'nesting_too_deep' };
    if (!this.skipWsAndComments()) return { ok: false };
    if (this.pos >= this.len) return { ok: false };
    const ch = this.src[this.pos];

    if (ch === '{') return this.parseObject(depth);
    if (ch === '[') return this.parseArray(depth);
    if (ch === '"' || ch === "'") {
      const s = this.parseQuotedString();
      if (s === null) return { ok: false };
      if (!consumeNode(this.budget)) return { ok: true, value: undefined, skipped: true };
      const clamped = clampStringValue(s, this.budget);
      return clamped === undefined ? { ok: true, value: undefined, skipped: true } : { ok: true, value: clamped };
    }
    const prim = this.parseNumberOrKeyword();
    if (!prim.ok) return { ok: false };
    if (!consumeNode(this.budget)) return { ok: true, value: undefined, skipped: true };
    if (typeof prim.value === 'string') {
      const clamped = clampStringValue(prim.value, this.budget);
      return clamped === undefined ? { ok: true, value: undefined, skipped: true } : { ok: true, value: clamped };
    }
    return { ok: true, value: prim.value };
  }

  private parseObject(depth: number): { ok: true; value: unknown; skipped?: boolean } | { ok: false; fatal?: string } {
    this.pos++; // consume '{'
    const overDepth = depth >= INITVAR_LIMITS.maxDepth;
    if (overDepth) {
      this.budget.truncated = true;
      if (!this.budget.warnedDepth) {
        this.budget.warnedDepth = true;
        this.budget.warnings.push(`嵌套层级超过上限（${INITVAR_LIMITS.maxDepth}），已截断深层节点`);
      }
    }
    const materialize = !overDepth && consumeNode(this.budget);
    const obj = materialize ? createNullObj() : null;
    let kept = 0;

    while (true) {
      if (!this.skipWsAndComments()) return { ok: false };
      if (this.pos >= this.len) return { ok: false };
      if (this.src[this.pos] === '}') {
        this.pos++;
        return materialize ? { ok: true, value: obj } : { ok: true, value: undefined, skipped: true };
      }
      const ch = this.src[this.pos];
      const key = ch === '"' || ch === "'" ? this.parseQuotedString() : this.parseUnquotedKey();
      if (key === null) return { ok: false };
      if (!this.skipWsAndComments()) return { ok: false };
      if (this.pos >= this.len || this.src[this.pos] !== ':') return { ok: false };
      this.pos++; // consume ':'
      const val = this.parseValue(depth + 1);
      if (!val.ok) return val;
      if (obj && !val.skipped && val.value !== undefined && !PROTO_KEYS.has(key) && key.length <= INITVAR_LIMITS.maxKeyLength) {
        if (kept < INITVAR_LIMITS.maxCollectionSize) {
          safeDefine(obj, key, val.value);
          kept++;
        } else {
          this.budget.truncated = true;
          if (!this.budget.warnedCollection) {
            this.budget.warnedCollection = true;
            this.budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
          }
        }
      }
      if (!this.skipWsAndComments()) return { ok: false };
      if (this.pos < this.len && this.src[this.pos] === ',') {
        this.pos++;
        continue;
      }
      if (this.pos < this.len && this.src[this.pos] === '}') {
        this.pos++;
        return materialize ? { ok: true, value: obj } : { ok: true, value: undefined, skipped: true };
      }
      return { ok: false };
    }
  }

  private parseArray(depth: number): { ok: true; value: unknown; skipped?: boolean } | { ok: false; fatal?: string } {
    this.pos++; // consume '['
    const overDepth = depth >= INITVAR_LIMITS.maxDepth;
    if (overDepth) {
      this.budget.truncated = true;
      if (!this.budget.warnedDepth) {
        this.budget.warnedDepth = true;
        this.budget.warnings.push(`嵌套层级超过上限（${INITVAR_LIMITS.maxDepth}），已截断深层节点`);
      }
    }
    const materialize = !overDepth && consumeNode(this.budget);
    const arr = materialize ? ([] as unknown[]) : null;

    while (true) {
      if (!this.skipWsAndComments()) return { ok: false };
      if (this.pos >= this.len) return { ok: false };
      if (this.src[this.pos] === ']') {
        this.pos++;
        return materialize ? { ok: true, value: arr } : { ok: true, value: undefined, skipped: true };
      }
      const val = this.parseValue(depth + 1);
      if (!val.ok) return val;
      if (arr && !val.skipped && val.value !== undefined) {
        if (arr.length < INITVAR_LIMITS.maxCollectionSize) {
          arr.push(val.value);
        } else {
          this.budget.truncated = true;
          if (!this.budget.warnedCollection) {
            this.budget.warnedCollection = true;
            this.budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
          }
        }
      }
      if (!this.skipWsAndComments()) return { ok: false };
      if (this.pos < this.len && this.src[this.pos] === ',') {
        this.pos++;
        continue;
      }
      if (this.pos < this.len && this.src[this.pos] === ']') {
        this.pos++;
        return materialize ? { ok: true, value: arr } : { ok: true, value: undefined, skipped: true };
      }
      return { ok: false };
    }
  }

  public isAtEnd(): boolean {
    if (!this.skipWsAndComments()) return false;
    if (this.pos < this.len && this.src[this.pos] === ';') {
      this.pos++;
      if (!this.skipWsAndComments()) return false;
    }
    return this.pos >= this.len;
  }
}

function tryParseRelaxedJson(
  text: string,
  budget: ParseBudget,
): { data?: Record<string, unknown>; fatal?: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('//') && !trimmed.startsWith('/*')) return null;
  const parser = new RelaxedJsonParser(trimmed, budget);
  const res = parser.parseValue(0);
  if (!res.ok) return res.fatal ? { fatal: res.fatal } : null;
  if (!parser.isAtEnd()) return null;
  return isPlainRecord(res.value) ? { data: res.value } : null;
}

// ---------------------------------------------------------------------------
// 5. Stage 3: Hand-Written Bounded YAML Indented Subset
// ---------------------------------------------------------------------------

/** Strip YAML `# ...` comment outside quoted strings (requires start-of-line or preceding whitespace). */
function stripYamlComment(line: string): string {
  let quote: string | null = null;
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && esc) {
        esc = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        esc = true;
        continue;
      }
      if (quote === "'" && ch === "'" && line[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
}

/** Detect YAML &anchor, *alias, or <<: merge key outside quotes and comments (anti-Billion-Laughs). */
function hasYamlAnchorOrAlias(rawLines: string[]): boolean {
  for (const rawLine of rawLines) {
    const line = stripYamlComment(rawLine);
    let quote: string | null = null;
    let esc = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (quote === '"' && esc) {
          esc = false;
          continue;
        }
        if (quote === '"' && ch === '\\') {
          esc = true;
          continue;
        }
        if (quote === "'" && ch === "'" && line[i + 1] === "'") {
          i++;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '&' || ch === '*') {
        const prev = i === 0 ? '' : line[i - 1];
        const boundary = i === 0 || /[\s,:[\]{}-]/.test(prev);
        if (boundary && /^[A-Za-z0-9_-]+/.test(line.slice(i + 1))) {
          return true;
        }
      }
      if (ch === '<' && line[i + 1] === '<') {
        const prev = i === 0 ? '' : line[i - 1];
        if ((i === 0 || /\s/.test(prev)) && /^\s*:/.test(line.slice(i + 2))) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Find the first unquoted YAML key: value separator (colon followed by whitespace or EOL). */
function splitYamlKeyValue(segment: string): { key: string; value: string } | null {
  let quote: string | null = null;
  let esc = false;
  let colonIdx = -1;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (quote === '"' && esc) {
        esc = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        esc = true;
        continue;
      }
      if (quote === "'" && ch === "'" && segment[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{' || ch === '[') return null;
    if (ch === ':' && (i + 1 === segment.length || segment[i + 1] === ' ' || segment[i + 1] === '\t')) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;
  const rawKey = segment.slice(0, colonIdx).trim();
  const value = segment.slice(colonIdx + 1).trim();
  const key = unquoteYamlScalar(rawKey);
  if (!key) return null;
  return { key, value };
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function parseYamlScalar(raw: string, budget: ParseBudget): unknown {
  const s = raw.trim();
  if (!s || s === 'null' || s === 'Null' || s === 'NULL' || s === '~') {
    return consumeNode(budget) ? null : undefined;
  }
  if (s === 'true' || s === 'True' || s === 'TRUE') {
    return consumeNode(budget) ? true : undefined;
  }
  if (s === 'false' || s === 'False' || s === 'FALSE') {
    return consumeNode(budget) ? false : undefined;
  }
  if ((s.startsWith('"') && s.endsWith('"') && s.length >= 2) || (s.startsWith("'") && s.endsWith("'") && s.length >= 2)) {
    if (!consumeNode(budget)) return undefined;
    return clampStringValue(unquoteYamlScalar(s), budget);
  }
  if (/^[+-]?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return consumeNode(budget) ? n : undefined;
  }
  if (!consumeNode(budget)) return undefined;
  return clampStringValue(s, budget);
}

interface YamlLine {
  indent: number;
  text: string;
  raw: string;
}

function flowBalanceDelta(s: string): number {
  let delta = 0;
  let quote: string | null = null;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && esc) {
        esc = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        esc = true;
        continue;
      }
      if (quote === "'" && ch === "'" && s[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') delta++;
    else if (ch === ']' || ch === '}') delta--;
  }
  return delta;
}

function tryParseYaml(
  text: string,
  budget: ParseBudget,
): { data?: Record<string, unknown>; fatal?: string } | null {
  const rawLines = text.split('\n');
  if (hasYamlAnchorOrAlias(rawLines)) {
    budget.warnings.push('检测到 YAML 锚点/引用（&/*），出于安全已拒绝解析');
    return { fatal: 'yaml_anchor_rejected' };
  }

  const lines: YamlLine[] = [];
  for (const raw of rawLines) {
    // Tabs at line start normalized to 2 spaces for indentation parsing
    const expanded = raw.replace(/^\t+/, (t) => '  '.repeat(t.length));
    const stripped = stripYamlComment(expanded);
    const trimmed = stripped.trim();
    if (!trimmed) continue;
    if (trimmed === '---') continue;
    if (trimmed === '...') break;
    const indent = stripped.length - stripped.trimStart().length;
    lines.push({ indent, text: trimmed, raw: expanded });
  }
  if (!lines.length) return null;

  // Quick check: root must start with a mapping line (not a prose paragraph or bare scalar)
  if (!splitYamlKeyValue(lines[0].text)) return null;

  let idx = 0;
  let badLines = 0;
  const totalLines = lines.length;

  function readBlockScalar(parentIndent: number, style: string): string | undefined {
    const folded = style.startsWith('>');
    const keepNewlines = style.endsWith('+');
    const stripNewlines = style.endsWith('-');
    const collected: { indent: number; raw: string }[] = [];
    let minIndent = Infinity;
    let rawChars = 0;
    const startRawIdx = rawLines.length; // use lines[] for bounded block reading
    void startRawIdx;
    while (idx < lines.length && lines[idx].indent > parentIndent && collected.length < 40) {
      const l = lines[idx];
      if (l.indent < minIndent) minIndent = l.indent;
      collected.push({ indent: l.indent, raw: l.raw.trimEnd() });
      rawChars += l.text.length + 1;
      idx++;
      if (rawChars > 2048) break;
    }
    // Skip any remaining lines belonging to this over-limit block scalar
    while (idx < lines.length && lines[idx].indent > parentIndent) {
      budget.truncated = true;
      idx++;
    }
    if (!collected.length) return '';
    const baseIndent = Number.isFinite(minIndent) ? minIndent : parentIndent + 2;
    const bodyLines = collected.map((c) => c.raw.slice(Math.min(baseIndent, c.raw.length)));
    let joined = folded ? bodyLines.join(' ') : bodyLines.join('\n');
    if (stripNewlines) joined = joined.replace(/\n+$/, '');
    else if (!keepNewlines) joined = joined.trimEnd();
    if (!consumeNode(budget)) return undefined;
    return clampStringValue(joined, budget);
  }

  function parseFlow(firstChunk: string, depth: number): unknown {
    let buf = firstChunk;
    let bal = flowBalanceDelta(buf);
    let extraLines = 0;
    while (bal > 0 && idx < lines.length && extraLines < 60) {
      buf += ' ' + lines[idx].text;
      bal += flowBalanceDelta(lines[idx].text);
      idx++;
      extraLines++;
    }
    if (bal !== 0) return undefined;
    const parser = new RelaxedJsonParser(buf, budget, { allowUnquotedValues: true });
    const res = parser.parseValue(depth);
    if (!res.ok || !parser.isAtEnd()) return undefined;
    return res.skipped ? undefined : res.value;
  }

  function parseValueOrChild(valText: string, parentIndent: number, depth: number): unknown {
    if (valText) {
      if (/^[|>][+-]?$/.test(valText)) {
        return readBlockScalar(parentIndent, valText);
      }
      if (valText.startsWith('{') || valText.startsWith('[')) {
        return parseFlow(valText, depth);
      }
      return parseYamlScalar(valText, budget);
    }
    if (idx >= lines.length) return null;
    const next = lines[idx];
    if (next.indent > parentIndent) {
      if (next.text === '-' || next.text.startsWith('- ')) {
        return parseSequence(next.indent, depth + 1);
      }
      return parseMapping(next.indent, depth + 1);
    }
    // YAML allows sequences at the exact same indent as their parent mapping key
    if (next.indent === parentIndent && (next.text === '-' || next.text.startsWith('- '))) {
      return parseSequence(next.indent, depth + 1);
    }
    return null;
  }

  function parseSequence(seqIndent: number, depth: number): unknown {
    const overDepth = depth > INITVAR_LIMITS.maxDepth;
    if (overDepth) {
      budget.truncated = true;
      if (!budget.warnedDepth) {
        budget.warnedDepth = true;
        budget.warnings.push(`嵌套层级超过上限（${INITVAR_LIMITS.maxDepth}），已截断深层节点`);
      }
    }
    const materialize = !overDepth && consumeNode(budget);
    const arr = materialize ? ([] as unknown[]) : null;

    while (idx < lines.length) {
      const line = lines[idx];
      if (line.indent < seqIndent) break;
      if (line.indent > seqIndent) break;
      if (line.text !== '-' && !line.text.startsWith('- ')) break;
      idx++;

      const rest = line.text === '-' ? '' : line.text.slice(2).trim();
      let itemVal: unknown;

      if (!rest) {
        if (idx < lines.length && lines[idx].indent > seqIndent) {
          const nxt = lines[idx];
          itemVal =
            nxt.text === '-' || nxt.text.startsWith('- ')
              ? parseSequence(nxt.indent, depth + 1)
              : parseMapping(nxt.indent, depth + 1);
        } else {
          itemVal = null;
        }
      } else if (rest.startsWith('{') || rest.startsWith('[')) {
        itemVal = parseFlow(rest, depth + 1);
      } else {
        const kv = splitYamlKeyValue(rest);
        if (kv) {
          // Inline map inside sequence item (`- key: val` + indented sibling keys)
          const mapOverDepth = depth + 1 > INITVAR_LIMITS.maxDepth;
          const itemMat = !mapOverDepth && consumeNode(budget);
          const obj = itemMat ? createNullObj() : null;
          let kept = 0;
          const firstVal = parseValueOrChild(kv.value, seqIndent + 1, depth + 1);
          if (obj && firstVal !== undefined && !PROTO_KEYS.has(kv.key) && kv.key.length <= INITVAR_LIMITS.maxKeyLength) {
            safeDefine(obj, kv.key, firstVal);
            kept++;
          }
          if (idx < lines.length && lines[idx].indent > seqIndent) {
            const subIndent = lines[idx].indent;
            while (idx < lines.length && lines[idx].indent >= subIndent) {
              if (lines[idx].indent > subIndent) {
                idx++;
                continue;
              }
              const subKv = splitYamlKeyValue(lines[idx].text);
              if (!subKv) {
                badLines++;
                idx++;
                continue;
              }
              idx++;
              const subVal = parseValueOrChild(subKv.value, subIndent, depth + 1);
              if (
                obj &&
                subVal !== undefined &&
                !PROTO_KEYS.has(subKv.key) &&
                subKv.key.length <= INITVAR_LIMITS.maxKeyLength
              ) {
                if (kept < INITVAR_LIMITS.maxCollectionSize) {
                  safeDefine(obj, subKv.key, subVal);
                  kept++;
                } else {
                  budget.truncated = true;
                  if (!budget.warnedCollection) {
                    budget.warnedCollection = true;
                    budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
                  }
                }
              }
            }
          }
          itemVal = obj ?? undefined;
        } else {
          itemVal = parseYamlScalar(rest, budget);
        }
      }

      if (arr && itemVal !== undefined) {
        if (arr.length < INITVAR_LIMITS.maxCollectionSize) {
          arr.push(itemVal);
        } else {
          budget.truncated = true;
          if (!budget.warnedCollection) {
            budget.warnedCollection = true;
            budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
          }
        }
      }
    }
    return arr ?? undefined;
  }

  function parseMapping(mapIndent: number, depth: number): unknown {
    const overDepth = depth > INITVAR_LIMITS.maxDepth;
    if (overDepth) {
      budget.truncated = true;
      if (!budget.warnedDepth) {
        budget.warnedDepth = true;
        budget.warnings.push(`嵌套层级超过上限（${INITVAR_LIMITS.maxDepth}），已截断深层节点`);
      }
    }
    const materialize = !overDepth && consumeNode(budget);
    const obj = materialize ? createNullObj() : null;
    let kept = 0;

    while (idx < lines.length) {
      const line = lines[idx];
      if (line.indent < mapIndent) break;
      if (line.indent > mapIndent) {
        // Unexpected extra indent — skip stray line
        badLines++;
        idx++;
        continue;
      }
      if (line.text === '-' || line.text.startsWith('- ')) break;
      const kv = splitYamlKeyValue(line.text);
      if (!kv) {
        badLines++;
        idx++;
        continue;
      }
      idx++;
      const val = parseValueOrChild(kv.value, mapIndent, depth);
      if (obj && val !== undefined && !PROTO_KEYS.has(kv.key) && kv.key.length <= INITVAR_LIMITS.maxKeyLength) {
        if (kept < INITVAR_LIMITS.maxCollectionSize) {
          safeDefine(obj, kv.key, val);
          kept++;
        } else {
          budget.truncated = true;
          if (!budget.warnedCollection) {
            budget.warnedCollection = true;
            budget.warnings.push(`数组或对象项数超过上限（${INITVAR_LIMITS.maxCollectionSize}），已截断`);
          }
        }
      }
    }
    return obj ?? undefined;
  }

  const root = parseMapping(lines[0].indent, 0);
  if (!isPlainRecord(root) || !Object.keys(root).length) return null;
  if (badLines > 0 && badLines / totalLines > 0.3) return null;
  return { data: root };
}

// ---------------------------------------------------------------------------
// 6. Stage 4: Flat `stat_data.a.b = scalar` Fallback
// ---------------------------------------------------------------------------

function parsePathSegments(rawPath: string): string[] | null {
  let s = rawPath.trim();
  if (/^stat_data(?=[.\[])/i.test(s)) {
    s = s.replace(/^stat_data/i, '');
  } else {
    return null;
  }
  const segs: string[] = [];
  let pos = 0;
  while (pos < s.length) {
    if (s[pos] === '.') {
      pos++;
      const m = s.slice(pos).match(/^[\p{L}\p{N}_$-]+/u);
      if (!m) return null;
      segs.push(m[0]);
      pos += m[0].length;
    } else if (s[pos] === '[') {
      pos++;
      const m = s.slice(pos).match(/^(?:'([^'\\\r\n]{1,90})'|"([^"\\\r\n]{1,90})"|(\d{1,6}))\]/);
      if (!m) return null;
      segs.push(m[1] ?? m[2] ?? m[3]);
      pos += m[0].length;
    } else {
      return null;
    }
    if (segs.length > INITVAR_LIMITS.maxDepth) return null;
  }
  if (!segs.length) return null;
  if (segs.some((k) => PROTO_KEYS.has(k) || k.length > INITVAR_LIMITS.maxKeyLength)) return null;
  return segs;
}

function tryParseFlat(text: string, budget: ParseBudget): { data?: Record<string, unknown> } | null {
  const root = createNullObj();
  let matched = 0;
  for (const rawLine of text.split('\n')) {
    const line = stripYamlComment(rawLine).trim().replace(/;\s*$/, '');
    if (!line || line.startsWith('//')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0 || line[eq + 1] === '=' || line[eq - 1] === '!' || line[eq - 1] === '<' || line[eq - 1] === '>') {
      continue;
    }
    const lhs = line.slice(0, eq).trim();
    const rhs = line.slice(eq + 1).trim().replace(/\s+\/\/.*$/, '').trim();
    const segs = parsePathSegments(lhs);
    if (!segs || !rhs) continue;
    if (/(?:=>|\bfunction\b|`|\$\{)/.test(rhs)) continue;

    let value: unknown;
    if (rhs.startsWith('[') || rhs.startsWith('{')) {
      const parser = new RelaxedJsonParser(rhs, budget, { allowUnquotedValues: true });
      const r = parser.parseValue(segs.length);
      if (!r.ok || !parser.isAtEnd() || r.skipped) continue;
      value = r.value;
    } else {
      value = parseYamlScalar(rhs, budget);
    }
    if (value === undefined) continue;

    let cur = root;
    let ok = true;
    for (let i = 0; i < segs.length - 1; i++) {
      const k = segs[i];
      const existing = Object.getOwnPropertyDescriptor(cur, k)?.value;
      if (isPlainRecord(existing)) {
        cur = existing;
      } else {
        if (Object.keys(cur).length >= INITVAR_LIMITS.maxCollectionSize || !consumeNode(budget)) {
          ok = false;
          break;
        }
        const next = createNullObj();
        safeDefine(cur, k, next);
        cur = next;
      }
    }
    if (!ok) continue;
    const lastKey = segs[segs.length - 1];
    if (!Object.prototype.hasOwnProperty.call(cur, lastKey) && Object.keys(cur).length >= INITVAR_LIMITS.maxCollectionSize) {
      budget.truncated = true;
      continue;
    }
    safeDefine(cur, lastKey, value);
    matched++;
  }
  return matched > 0 ? { data: root } : null;
}

// ---------------------------------------------------------------------------
// 7. Public 0-Eval Multi-Format Parser Entry
// ---------------------------------------------------------------------------

function unwrapStatDataContainer(data: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(data).filter((k) => !k.startsWith('$'));
  if (keys.length === 1 && /^(?:stat_data|variables|init_?var)$/i.test(keys[0])) {
    const inner = Object.getOwnPropertyDescriptor(data, keys[0])?.value;
    if (isPlainRecord(inner)) return unwrapStatDataContainer(inner);
  }
  return data;
}

function mergeParsedObjects(target: Record<string, unknown>, source: Record<string, unknown>) {
  for (const k of Object.keys(source)) {
    if (PROTO_KEYS.has(k) || k.length > INITVAR_LIMITS.maxKeyLength) continue;
    if (Object.keys(target).length >= INITVAR_LIMITS.maxCollectionSize && !Object.prototype.hasOwnProperty.call(target, k)) {
      break;
    }
    const v = Object.getOwnPropertyDescriptor(source, k)?.value;
    if (v !== undefined) safeDefine(target, k, v);
  }
}

/** Parse raw [InitVar] text using a 0-eval 4-stage cascade into a null-prototype object. */
export function parseInitVarData(raw: string): InitVarParseResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, warnings: [], error: 'empty' };
  }
  if (raw.length > INITVAR_LIMITS.maxRawBytes || utf8ByteLength(raw) > INITVAR_LIMITS.maxRawBytes) {
    return {
      ok: false,
      warnings: [`内容超过 ${INITVAR_LIMITS.maxRawBytes / 1024} KB 上限，已跳过解析`],
      error: 'raw_too_large',
    };
  }

  const payloads = extractPayloads(raw);
  if (!payloads.length) {
    return { ok: false, warnings: [], error: 'empty_payload' };
  }

  const combined = createNullObj();
  const warnings: string[] = [];
  let firstFormat: InitVarFormat | undefined;
  let anyParsed = false;
  let anyTruncated = false;
  let lastFatal: string | undefined;

  for (const payload of payloads) {
    let parsedFormat: InitVarFormat | undefined;
    let parsedData: Record<string, unknown> | undefined;
    let parsedBudget: ParseBudget | undefined;

    // Cascade: 1) Strict JSON -> 2) Relaxed JSON -> 3) Bounded YAML -> 4) Flat stat_data.a.b = scalar
    const b1 = makeBudget();
    const r1 = tryParseStrictJson(payload, b1);
    if (r1?.fatal) {
      lastFatal = r1.fatal;
      warnings.push(...b1.warnings);
      continue;
    }
    if (r1?.data) {
      parsedFormat = 'json';
      parsedData = r1.data;
      parsedBudget = b1;
    }

    if (!parsedData) {
      const b2 = makeBudget();
      const r2 = tryParseRelaxedJson(payload, b2);
      if (r2?.fatal) {
        lastFatal = r2.fatal;
        warnings.push(...b2.warnings);
        continue;
      }
      if (r2?.data) {
        parsedFormat = 'relaxed-json';
        parsedData = r2.data;
        parsedBudget = b2;
      }
    }

    if (!parsedData) {
      const b3 = makeBudget();
      const r3 = tryParseYaml(payload, b3);
      if (r3?.fatal) {
        lastFatal = r3.fatal;
        warnings.push(...b3.warnings);
        continue;
      }
      if (r3?.data) {
        parsedFormat = 'yaml';
        parsedData = r3.data;
        parsedBudget = b3;
      }
    }

    if (!parsedData) {
      const b4 = makeBudget();
      const r4 = tryParseFlat(payload, b4);
      if (r4?.data) {
        parsedFormat = 'flat';
        parsedData = r4.data;
        parsedBudget = b4;
      }
    }

    if (parsedData && parsedFormat && parsedBudget) {
      const unwrapped = unwrapStatDataContainer(parsedData);
      mergeParsedObjects(combined, unwrapped);
      if (!firstFormat) firstFormat = parsedFormat;
      anyParsed = true;
      if (parsedBudget.truncated) anyTruncated = true;
      warnings.push(...parsedBudget.warnings);
    }
  }

  if (!anyParsed || !Object.keys(combined).length) {
    return {
      ok: false,
      warnings: [...new Set(warnings)],
      error: lastFatal || 'parse_failed',
    };
  }

  return {
    ok: true,
    format: firstFormat,
    data: combined,
    truncated: anyTruncated,
    warnings: [...new Set(warnings)],
  };
}

// ---------------------------------------------------------------------------
// 8. Whitelist Sanitizer & MVU Tuple Unwrapper
// ---------------------------------------------------------------------------

function isSanitizedKeyAllowed(key: string): boolean {
  if (!key || key.length > INITVAR_LIMITS.maxKeyLength) return false;
  if (key.startsWith('$')) return false;
  if (PROTO_KEYS.has(key)) return false;
  if (PRIVATE_PREFIX_RE.test(key)) return false;
  if (SCHEMA_META_KEY_RE.test(key)) return false;
  if (CREDENTIAL_KEY_RE.test(key)) return false;
  if (!validPart(key)) return false;
  return true;
}

function sanitizeScalarString(raw: string, mode: 'lore' | 'assets'): string | undefined {
  let s = raw.replace(/\r?\n/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  if (SENSITIVE_LITERAL_RE.test(s) || RAW_BASE64_BLOB_RE.test(s) || URL_SCHEME_RE.test(s)) return undefined;
  if (HTML_OR_XML_TAG_RE.test(s)) return undefined;
  if (PROMPT_INJECTION_RE.test(s)) return undefined;
  if (DIRECTIVE_PROSE_RE.test(s) && (s.length > 60 || /UpdateVariable|JSONPatch|\bstat_data\b|\bgetMvuData\b|\[InitVar\]|\[CANON_ENGINE_TASK:/i.test(s))) {
    return undefined;
  }
  if (/```|<%|%>|\{%|%\}/.test(s)) return undefined;
  if (mode === 'lore') {
    if (LOGIC_RE.test(s)) return undefined;
  } else {
    // Route 2 assets: strip ALL {{...}} macros (including {{char}} / {{user}}) and reject remaining unsafe markers
    if (LOGIC_RE.test(s)) return undefined;
    s = s.replace(/\{\{\s*(?:char|user)\s*\}\}/gi, '').replace(/[{}]{2,}/g, '').replace(/\s+/g, ' ').trim();
    if (!s || ASSET_UNSAFE_RE.test(s)) return undefined;
  }
  if (s.length > INITVAR_LIMITS.maxStringLength) s = s.slice(0, INITVAR_LIMITS.maxStringLength).trim();
  return s || undefined;
}

function isMvuPrimitiveTuple(arr: unknown[], parentKey: string): boolean {
  if (arr.length !== 2) return false;
  const [v0, v1] = arr;
  if (typeof v1 !== 'string') return false;
  if (v0 === null || typeof v0 === 'number' || typeof v0 === 'boolean') return true;
  if (typeof v0 === 'string') {
    // Keep 2-string lists on known collection fields unless the 2nd string is clearly a meta/update comment
    if (LIST_COLLECTION_KEY_RE.test(parentKey)) {
      return TUPLE_COMMENT_HINT_RE.test(v1) || DIRECTIVE_PROSE_RE.test(v1);
    }
    return true;
  }
  return false;
}

/** Whitelist-sanitize parsed InitVar data for either Route 1 ('lore') or Route 2 ('assets'). */
export function sanitizeInitVarData(
  root: Record<string, unknown>,
  mode: 'lore' | 'assets',
): Record<string, unknown> {
  function walk(val: unknown, parentKey: string, depth: number): unknown {
    if (depth > INITVAR_LIMITS.maxDepth) return undefined;
    if (val === null) return undefined;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
    if (typeof val === 'string') return sanitizeScalarString(val, mode);
    if (Array.isArray(val)) {
      if (isMvuPrimitiveTuple(val, parentKey)) {
        return walk(val[0], parentKey, depth);
      }
      const out: unknown[] = [];
      for (const item of val.slice(0, INITVAR_LIMITS.maxCollectionSize)) {
        const clean = walk(item, parentKey, depth + 1);
        if (clean !== undefined) out.push(clean);
      }
      return out.length ? out : undefined;
    }
    if (isPlainRecord(val)) {
      const out = createNullObj();
      let count = 0;
      for (const k of Object.keys(val)) {
        if (count >= INITVAR_LIMITS.maxCollectionSize) break;
        if (!isSanitizedKeyAllowed(k)) continue;
        const rawChild = Object.getOwnPropertyDescriptor(val, k)?.value;
        const clean = walk(rawChild, k, depth + 1);
        if (clean !== undefined) {
          safeDefine(out, k, clean);
          count++;
        }
      }
      return count > 0 ? out : undefined;
    }
    return undefined;
  }

  const cleaned = walk(root, '', 0);
  return isPlainRecord(cleaned) ? cleaned : createNullObj();
}

// ---------------------------------------------------------------------------
// 9. Route 1: Static Lore Extraction (`extractInitVarLore`)
// ---------------------------------------------------------------------------

const VOLATILE_CONTAINER_RE =
  /^(?:flags?|switches|triggers|counters|stats_?delta|temp|runtime|cache|debug|cooldowns?|buffs?|debuffs?|标志位?|标记|开关|临时|计数器|状态标记|增减益|冷却)$/i;

const VOLATILE_KEY_RE =
  /^(?:hp|mp|sp|ep|ap|xp|exp|lv|level|lvl|stamina|energy|sanity|san|mana|rage|fury|hunger|thirst|fatigue|stress|mood|favor|favorability|affection|intimacy|trust|love|likability|reputation|karma|morale|turn|turns|round|rounds|day_?count|step|steps|score|points?|count|counter|flag|flags|state_?flag|cooldown|cd|buff|debuff|combo|crit|atk|def|spd|str|dex|con|int|wis|cha|agi|vit|luk|luck|max_?hp|max_?mp|cur_?hp|cur_?mp|生命值?|血量|体[力能]|精力|法力值?|魔力值?|蓝量|理智值?|饥饿度?|口渴度?|疲劳度?|压力值?|心情|情绪值?|好感度?|亲密度?|信任度?|恋爱度?|爱意|羁绊值?|声望值?|善恶值?|业力|士气|回合数?|轮次|步数|进度|经验值?|等级|属性点|技能点|标志位?|开关|冷却|攻击力?|防御力?|速度|力量|敏捷|体质|智力|精神|感知|魅力|幸运|暴击|闪避|命中|战斗力|战力|状态标记|是否.+)$/i;

const PLACEHOLDER_VALUE_RE =
  /^(?:无|暂无|未知|未设定|未填写|未触发|未开始|未解锁|待定|空|none|null|n\/a|na|empty|nil|[-—–_]+)$/i;

const FRACTION_STAT_RE = /^\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/;

type LoreBucket =
  | '时间与地点'
  | '势力与组织'
  | '人物设定与关系'
  | '初始物品与资产'
  | '世界规则与目标'
  | '其他静态设定';

const LORE_BUCKET_ORDER: LoreBucket[] = [
  '时间与地点',
  '势力与组织',
  '人物设定与关系',
  '初始物品与资产',
  '世界规则与目标',
  '其他静态设定',
];

function classifyLoreBucket(path: string[]): LoreBucket {
  const joined = path.join(' ');
  if (/背包|物品|道具|行囊|装备|武器|护甲|钱包|账户|钱袋|货币|资金|现金|金钱|余额|存款|金币|银币|铜币|星币|元宝|\p{Script=Han}{1,6}币|债务|借贷|欠款|inventory|items?|bag|equipment|gear|weapon|wallet|accounts?|money|currency|gold|silver|copper|credits?|debt|loan/iu.test(joined)) {
    return '初始物品与资产';
  }
  if (/时间|日期|纪元|历法|年代|年份|季节|天气|地点|位置|区域|地区|城市|城镇|港口|地图|场景|所在|world|time|date|era|calendar|weather|location|region|place|scene|map/i.test(joined)) {
    return '时间与地点';
  }
  if (/势力|组织|阵营|公会|宗门|门派|国家|王国|帝国|城邦|学院|帮派|机构|公司|财团|教会|faction|org|organization|guild|sect|kingdom|empire|academy|church|order|clan/i.test(joined)) {
    return '势力与组织';
  }
  if (/规则|体系|境界|修炼|魔法|异能|法则|设定|世界观|目标|任务|主线|支线|委托|禁忌|律法|条约|rule|rules|system|magic|power|realm|tier|goal|quest|mission|objective|taboo|law|lore/i.test(joined)) {
    return '世界规则与目标';
  }
  if (/人物|角色|玩家|主角|同伴|队友|关系|羁绊|姓名|名字|身份|职业|种族|年龄|性别|外貌|性格|背景|出身|经历|称号|头衔|盟友|敌人|character|npc|player|protagonist|profile|identity|role|occupation|race|age|gender|appearance|personality|background|relation|ally|enemy|title/i.test(joined)) {
    return '人物设定与关系';
  }
  return '其他静态设定';
}

function isStaticNumericKey(key: string): boolean {
  return /时间|日期|年份|年代|纪元|年龄|岁|金币|银币|铜币|星币|元宝|\p{Script=Han}{1,6}币|余额|资金|现金|金钱|存款|金额|数量|数目|件数|债务|欠款|借款|year|date|age|gold|silver|copper|credits?|money|cash|balance|amount|qty|count|debt|loan/iu.test(
    key,
  );
}

function summarizeCompactRecord(obj: Record<string, unknown>): string | null {
  const keys = Object.keys(obj);
  if (!keys.length || keys.length > 6) return null;
  const parts: string[] = [];
  for (const k of keys) {
    const v = Object.getOwnPropertyDescriptor(obj, k)?.value;
    if (v === null || v === undefined || typeof v === 'object') return null;
    if (VOLATILE_KEY_RE.test(k) && (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && FRACTION_STAT_RE.test(v)))) {
      continue;
    }
    if (typeof v === 'string' && PLACEHOLDER_VALUE_RE.test(v)) continue;
    if (typeof v === 'boolean') continue;
    if (typeof v === 'number' && !isStaticNumericKey(k)) continue;
    parts.push(`${k}：${String(v)}`);
  }
  return parts.length ? parts.join('；') : null;
}

/** Route 1: Extract deterministic, genre-agnostic static lore from an [InitVar] entry. */
export function extractInitVarLore(title: string, content: string): InitVarLoreResult | null {
  if (!isInitVarEntry(title, content)) return null;
  const parsed = parseInitVarData(content);
  if (!parsed.ok || !parsed.data || !parsed.format) return null;

  const clean = sanitizeInitVarData(parsed.data, 'lore');
  const buckets = new Map<LoreBucket, string[]>();
  for (const b of LORE_BUCKET_ORDER) buckets.set(b, []);
  const seenLines = new Set<string>();

  function pushFact(path: string[], valueText: string) {
    const cleanVal = valueText.trim();
    if (!cleanVal || PLACEHOLDER_VALUE_RE.test(cleanVal)) return;
    const bucket = classifyLoreBucket(path);
    const label = path.join(' / ');
    const line = `- ${label}：${cleanVal}`;
    if (seenLines.has(line)) return;
    seenLines.add(line);
    buckets.get(bucket)!.push(line);
  }

  function visit(node: unknown, path: string[]) {
    if (node === null || node === undefined) return;
    const leafKey = path[path.length - 1] ?? '';

    if (typeof node === 'boolean') {
      // Bare booleans are volatile runtime flags -> drop
      return;
    }
    if (typeof node === 'number') {
      if (VOLATILE_KEY_RE.test(leafKey)) return;
      if (!isStaticNumericKey(leafKey)) return;
      pushFact(path, String(node));
      return;
    }
    if (typeof node === 'string') {
      if (PLACEHOLDER_VALUE_RE.test(node)) return;
      if (VOLATILE_KEY_RE.test(leafKey) && (FRACTION_STAT_RE.test(node) || /^\d+(?:\.\d+)?%?$/.test(node))) {
        return;
      }
      pushFact(path, node);
      return;
    }
    if (Array.isArray(node)) {
      if (!node.length) return;
      // Primitive list -> join into one concise line
      if (node.every((x) => typeof x === 'string' || typeof x === 'number')) {
        const items = node
          .map((x) => String(x).trim())
          .filter((s) => s && !PLACEHOLDER_VALUE_RE.test(s));
        if (items.length) pushFact(path, items.join('、'));
        return;
      }
      // Array of objects
      const summaries: string[] = [];
      let allCompact = true;
      for (const el of node) {
        if (typeof el === 'string' && !PLACEHOLDER_VALUE_RE.test(el)) {
          summaries.push(el);
        } else if (isPlainRecord(el)) {
          const compact = summarizeCompactRecord(el);
          if (compact) summaries.push(compact);
          else {
            allCompact = false;
            break;
          }
        }
      }
      if (allCompact && summaries.length) {
        pushFact(path, summaries.join(' | '));
        return;
      }
      node.forEach((el, idx) => {
        if (isPlainRecord(el)) {
          const nameKey = Object.keys(el).find((k) => /^(?:名称|名字|姓名|标题|name|title)$/i.test(k));
          const nameVal = nameKey ? Object.getOwnPropertyDescriptor(el, nameKey)?.value : undefined;
          const seg = typeof nameVal === 'string' && nameVal.trim() ? nameVal.trim() : `#${idx + 1}`;
          visit(el, [...path, seg]);
        } else {
          visit(el, [...path, `#${idx + 1}`]);
        }
      });
      return;
    }
    if (isPlainRecord(node)) {
      const keys = Object.keys(node);
      if (!keys.length) return;
      if (path.length >= 2) {
        const compact = summarizeCompactRecord(node);
        if (compact) {
          pushFact(path, compact);
          return;
        }
      }
      for (const k of keys) {
        if (VOLATILE_CONTAINER_RE.test(k)) continue;
        const child = Object.getOwnPropertyDescriptor(node, k)?.value;
        if (child === undefined) continue;
        if (VOLATILE_KEY_RE.test(k) && (typeof child === 'number' || typeof child === 'boolean')) {
          continue;
        }
        visit(child, [...path, k]);
      }
    }
  }

  visit(clean, []);

  const safeBuckets: { bucket: LoreBucket; lines: string[] }[] = [];
  let fieldCount = 0;
  for (const b of LORE_BUCKET_ORDER) {
    const filtered = buckets.get(b)!.filter(
      (line) =>
        !HTML_OR_XML_TAG_RE.test(line) &&
        !/```|\[InitVar\]|\bstat_data\b|\bgetMvuData\b|UpdateVariable|JSONPatch/i.test(line) &&
        !SENSITIVE_LITERAL_RE.test(line),
    );
    if (filtered.length) {
      safeBuckets.push({ bucket: b, lines: filtered });
      fieldCount += filtered.length;
    }
  }
  if (fieldCount === 0) return null;

  const onlyRulesAndItems = safeBuckets.every(
    ({ bucket }) => bucket === '初始物品与资产' || bucket === '世界规则与目标',
  );
  const lane: InitVarLoreLane = onlyRulesAndItems ? '规则物品' : '综合';

  const outLines: string[] = ['【初始变量静态设定提炼】'];
  let totalLen = outLines[0].length;
  let truncated = !!parsed.truncated;

  outer: for (const { bucket, lines: bucketLines } of safeBuckets) {
    const header = `【${bucket}】`;
    const firstLine = bucketLines[0];
    if (totalLen + 1 + header.length + 1 + firstLine.length > INITVAR_LIMITS.maxLoreChars) {
      truncated = true;
      break;
    }
    outLines.push(header);
    totalLen += 1 + header.length;
    for (const line of bucketLines) {
      if (totalLen + 1 + line.length > INITVAR_LIMITS.maxLoreChars) {
        truncated = true;
        break outer;
      }
      outLines.push(line);
      totalLen += 1 + line.length;
    }
  }

  if (outLines.length <= 2) return null;
  return {
    body: outLines.join('\n'),
    lane,
    format: parsed.format,
    fieldCount,
    truncated,
    warnings: parsed.warnings,
  };
}

// ---------------------------------------------------------------------------
// 10. Route 2: Starting-Assets Proposal Builder (`sniffInitVarAssets`)
// ---------------------------------------------------------------------------

const PLAYER_CONTAINER_RE =
  /^(?:玩家|玩家信息|玩家状态|主角|主角信息|主角状态|player|player_?info|player_?status|protagonist|user|hero|mc)$/i;

const NPC_GROUP_RE =
  /^(?:角色|人物|npc|npcs|characters?|companions?|party|同伴|队友|配角|重要人物)$/i;

const ITEM_FIELDS_RE =
  /^(?:背包|物品栏?|道具栏?|行囊|随身物品|库存|行李|物品|道具|inventory|items?|bag|backpack|belongings)$/i;

const GEAR_FIELDS_RE =
  /^(?:当前装备|装备栏?|已装备|穿戴|装备|equipment|equipped|gear|loadout)$/i;

const WEAPON_FIELDS_RE =
  /^(?:常用武器|当前武器|主武器|副武器|武器|护甲|防具|weapon|main_?weapon|armor)$/i;

const EXPLICIT_WALLET_RE =
  /^(?:钱包|账户|钱袋|持有货币|currencies|wallet|accounts?|purse)$/i;

const GENERIC_MONEY_SCALAR_RE =
  /^(?:资金|现金|金钱|金钱余额|余额|存款|货币|money|balance|cash|funds|currency)$/i;

const CURRENCY_KEY_RE =
  /^(?:\p{Script=Han}{1,8}币|元宝|银两|铜钱|铜板|金镑|美元|欧元|日元|人民币|信用点|积分|灵石|魔石|仙玉|源石|贝利|摩拉|credits?|gold|silver|copper|dollars?|euros?|yen|coins?|gems?|crystals?|gp|sp|cp)$/iu;

const DEBT_FIELDS_RE =
  /^(?:借贷|债务|欠款|借款|负债|外债|债项|debts?|loans?|obligations?)$/i;

const CONTAINER_TYPE_RE = /^(?:容器|背包|箱|袋|储物|行囊|container|bag|chest|pouch)$/i;
const PROPERTY_TYPE_RE = /^(?:不动产|房产|地产|领地|房屋|店铺|庄园|property|estate|house|shop)$/i;

function sanitizeAssetText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let s = String(raw)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/[{}]{2,}/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/<(?=\/?[a-z])/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || ASSET_UNSAFE_RE.test(s)) return '';
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return ASSET_UNSAFE_RE.test(s) ? '' : s;
}

function formatStrictMoney(raw: unknown, allowZero: boolean): { amount: string; currency?: string } | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    if (!allowZero && raw === 0) return null;
    const rounded = Math.round(raw * 100);
    if (!Number.isSafeInteger(rounded) || rounded < 0) return null;
    if (!allowZero && rounded === 0) return null;
    const whole = Math.floor(rounded / 100);
    const frac = rounded % 100;
    const str = frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
    return MONEY_STR_RE.test(str) ? { amount: str } : null;
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s || s.startsWith('-')) return null;
    const m = s.match(/^([¥￥$€£])?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*([^\d\s,;，；]{1,16})?$/u);
    if (!m) return null;
    const sym = m[1];
    const wholeRaw = m[2].replace(/,/g, '');
    const wholeClean = wholeRaw.replace(/^0+(?=\d)/, '') || '0';
    const fracRaw = m[3];
    const str = fracRaw !== undefined ? `${wholeClean}.${fracRaw}` : wholeClean;
    if (!MONEY_STR_RE.test(str)) return null;
    const cents = Number(wholeClean) * 100 + Number((fracRaw ?? '').padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents < 0) return null;
    if (!allowZero && cents === 0) return null;
    const symCurrency =
      sym === '¥' || sym === '￥' ? '元' : sym === '$' ? '美元' : sym === '€' ? '欧元' : sym === '£' ? '英镑' : undefined;
    const trailCurrency = m[4] ? sanitizeAssetText(m[4], 40) : undefined;
    return { amount: str, currency: trailCurrency || symCurrency };
  }
  return null;
}

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw >= 1 && raw <= 999_999_999) return raw;
    return null;
  }
  if (typeof raw === 'string') {
    const s = raw.trim().replace(/,/g, '');
    if (/^[1-9]\d{0,8}$/.test(s)) return Number(s);
    return null;
  }
  return null;
}

function ownVal(obj: unknown, key: string): unknown {
  if (!isPlainRecord(obj)) return undefined;
  return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

function findProp(obj: unknown, re: RegExp): unknown {
  if (!isPlainRecord(obj)) return undefined;
  const k = Object.keys(obj).find((name) => re.test(name));
  return k ? ownVal(obj, k) : undefined;
}

function hasDirectAssetFields(obj: Record<string, unknown>): boolean {
  return Object.keys(obj).some(
    (k) =>
      ITEM_FIELDS_RE.test(k) ||
      GEAR_FIELDS_RE.test(k) ||
      WEAPON_FIELDS_RE.test(k) ||
      EXPLICIT_WALLET_RE.test(k) ||
      CURRENCY_KEY_RE.test(k) ||
      GENERIC_MONEY_SCALAR_RE.test(k) ||
      DEBT_FIELDS_RE.test(k),
  );
}

function resolveActorScope(
  root: Record<string, unknown>,
  actorName: string,
  isPlayer: boolean,
  warnings: string[],
): Record<string, unknown> | null {
  const topKeys = Object.keys(root);
  const normActor = actorName.trim().toLowerCase();

  if (isPlayer) {
    const playerContainers = topKeys.filter(
      (k) => PLAYER_CONTAINER_RE.test(k) && isPlainRecord(ownVal(root, k)),
    );
    if (playerContainers.length === 1) {
      return ownVal(root, playerContainers[0]) as Record<string, unknown>;
    }
    if (playerContainers.length > 1) {
      warnings.push(`检测到多个玩家容器（${playerContainers.join('、')}），为避免串账已跳过该条目`);
      return null;
    }
    // Check if actorName matches a direct top-level object key
    if (normActor) {
      const exactTop = topKeys.filter(
        (k) => k.trim().toLowerCase() === normActor && isPlainRecord(ownVal(root, k)),
      );
      if (exactTop.length === 1) return ownVal(root, exactTop[0]) as Record<string, unknown>;
    }
    // Fall back to unambiguous root-level asset fields (never recursing into NPC groups)
    if (hasDirectAssetFields(root)) return root;
    return null;
  }

  // NPC target: strictly match exact actorName container (never root or player container)
  if (!normActor) return null;
  const matches: Record<string, unknown>[] = [];
  for (const k of topKeys) {
    const val = ownVal(root, k);
    if (PLAYER_CONTAINER_RE.test(k)) continue;
    if (k.trim().toLowerCase() === normActor && isPlainRecord(val)) {
      matches.push(val);
      continue;
    }
    if (NPC_GROUP_RE.test(k)) {
      if (isPlainRecord(val)) {
        for (const subK of Object.keys(val)) {
          const subV = ownVal(val, subK);
          if (!isPlainRecord(subV)) continue;
          const explicitName = sanitizeAssetText(
            findProp(subV, /^(?:名称|名字|姓名|name)$/i),
            100,
          ).toLowerCase();
          if (subK.trim().toLowerCase() === normActor || (explicitName && explicitName === normActor)) {
            matches.push(subV);
          }
        }
      } else if (Array.isArray(val)) {
        for (const el of val) {
          if (!isPlainRecord(el)) continue;
          const explicitName = sanitizeAssetText(
            findProp(el, /^(?:名称|名字|姓名|name)$/i),
            100,
          ).toLowerCase();
          if (explicitName && explicitName === normActor) matches.push(el);
        }
      }
    }
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    warnings.push(`检测到多个名为「${actorName}」的角色容器，为避免串账已跳过该条目`);
  }
  return null;
}

/**
 * Route 2: Pure 0-cost starting-assets proposal builder from [InitVar] entries.
 * Scopes strictly to the target actor, respects CardBridge money/items locks,
 * deduplicates against visibleLedger (including M15 identitySource), avoids
 * equipment slot collisions, and emits `borrow` (mode: 'existing') for external debts.
 */
export function sniffInitVarAssets(
  entries: readonly InitVarRawEntry[],
  opts: InitVarAssetSniffOptions,
): InitVarAssetProposal {
  const actorId = opts.actor.id;
  const actorName = opts.actor.name || actorId;
  const isPlayer = opts.actor.player === true || (!!opts.player && actorId === opts.player);
  const bridge = opts.bridge;
  // Keep CardBridge conservative parity with core card-bridge.ts (`!player || player === id`)
  const bridgeApplies = isPlayer || !opts.player;
  const moneyBlocked = !!(bridge?.money && bridgeApplies);
  const itemsBlocked = !!(bridge?.items && bridgeApplies);
  const bridgeNotice = bridgeApplies ? authority(bridge) : '';

  const visible = visibleLedger(opts.state, bridge, opts.player, opts.identitySource ?? undefined);

  const warnings: string[] = [];
  let matchedEntries = 0;
  let skipped = 0;

  // Existing ledger lookup tables for target actor
  const existingAccountsByCurrency = new Map<string, { id: string; name: string; currency: string }[]>();
  const existingAccountTriple = new Set<string>();
  for (const a of visible.accounts) {
    if (a.owner !== actorId) continue;
    existingAccountTriple.add(`${a.name.toLowerCase()}\0${a.currency.toLowerCase()}`);
    const list = existingAccountsByCurrency.get(a.currency.toLowerCase()) ?? [];
    list.push(a);
    existingAccountsByCurrency.set(a.currency.toLowerCase(), list);
  }

  const existingItemNames = new Set<string>();
  const occupiedSlots = new Set<string>();
  for (const x of visible.items) {
    if (x.owner === actorId) existingItemNames.add(x.name.trim().toLowerCase());
    if (x.holder === actorId && x.slot) occupiedSlots.add(x.slot.trim().toLowerCase());
  }

  const existingExternalDebts = new Set<string>();
  const visibleAccountById = new Map(visible.accounts.map((a) => [a.id, a]));
  for (const d of visible.debts) {
    if (!d.remaining) continue;
    const ext = (d as { external?: { role?: string; name?: string } }).external;
    if (ext?.role === 'lender' && ext.name && d.to) {
      const toAcc = visibleAccountById.get(d.to);
      if (toAcc && toAcc.owner === actorId) {
        existingExternalDebts.add(`${ext.name.trim().toLowerCase()}\0${toAcc.currency.toLowerCase()}`);
      }
    }
  }

  const purseCandidates: InitVarAssetCandidate[] = [];
  const itemCandidates: InitVarAssetCandidate[] = [];
  const debtCandidates: InitVarAssetCandidate[] = [];

  const seenContentHashes = new Set<string>();
  const seenPurseTriple = new Set<string>();
  const sniffedPurseByCurrency = new Map<string, InitVarAssetCandidate>();
  const seenItemKey = new Set<string>();
  const seenDebtKey = new Set<string>();
  let seq = 0;

  for (const entry of entries) {
    if (!isInitVarEntry(entry.title, entry.content)) continue;
    const contentHash = sha256(entry.content.trim());
    if (seenContentHashes.has(contentHash)) continue;
    seenContentHashes.add(contentHash);
    matchedEntries++;

    const parsed = parseInitVarData(entry.content);
    if (!parsed.ok || !parsed.data) {
      warnings.push(...parsed.warnings);
      continue;
    }
    const clean = sanitizeInitVarData(parsed.data, 'assets');
    const scope = resolveActorScope(clean, actorName, isPlayer, warnings);
    if (!scope) continue;

    const cleanBook = sanitizeAssetText(entry.book || '世界书', 60) || '世界书';
    const cleanUid = sanitizeAssetText(entry.uid || '0', 30) || '0';
    const cleanTitle = sanitizeAssetText(entry.title || '[InitVar]', 60) || '[InitVar]';
    const source = `${cleanBook} #${cleanUid} · ${cleanTitle}`;
    const provenanceNote = sanitizeAssetText(`来自 [InitVar]「${cleanBook} #${cleanUid}」`, 300);

    // --- 1. Sniff Purses (`open`) ---
    const scopeKeys = Object.keys(scope);
    const explicitWallets = scopeKeys.filter((k) => EXPLICIT_WALLET_RE.test(k));
    const currencyKeys = scopeKeys.filter((k) => CURRENCY_KEY_RE.test(k));
    const genericMoneyKeys = scopeKeys.filter((k) => GENERIC_MONEY_SCALAR_RE.test(k));
    const capturedCurrenciesInEntry = new Set<string>();

    const addPurse = (rawName: string, rawCurrency: string, rawAmount: unknown, noteExtra?: string) => {
      const parsedAmt = formatStrictMoney(rawAmount, true);
      if (!parsedAmt) {
        skipped++;
        return;
      }
      const currency = sanitizeAssetText(rawCurrency || parsedAmt.currency || '', 100);
      if (!currency) {
        skipped++;
        warnings.push(`跳过未注明币种的金额字段「${rawName || '资金'}」`);
        return;
      }
      const rawLabel = sanitizeAssetText(rawName, 100);
      const name =
        !rawLabel || rawLabel.toLowerCase() === currency.toLowerCase()
          ? sanitizeAssetText(`${currency}账户`, 100) || currency
          : rawLabel;
      const triple = `${name.toLowerCase()}\0${currency.toLowerCase()}`;
      if (seenPurseTriple.has(triple)) return;
      seenPurseTriple.add(triple);
      capturedCurrenciesInEntry.add(currency.toLowerCase());

      const exactDup = existingAccountTriple.has(triple);
      const sameCurrencyExisting = existingAccountsByCurrency.get(currency.toLowerCase());
      const alreadyInLedger = exactDup || !!sameCurrencyExisting?.length;
      const note = sanitizeAssetText(noteExtra ? `${provenanceNote} · ${noteExtra}` : provenanceNote, 300);
      const op: AssetOperation = {
        op: 'open',
        owner: actorId,
        name,
        currency,
        amount: parsedAmt.amount,
        note,
      };
      const id = `iv-purse-${seq++}`;
      const cand: InitVarAssetCandidate = {
        id,
        kind: 'purse',
        label: name,
        detail: `${parsedAmt.amount} ${currency}${sameCurrencyExisting?.length && !exactDup ? ' · 账本已有同币种账户' : ''}`,
        source,
        op,
        defaultSelected: !moneyBlocked && !alreadyInLedger,
        alreadyInLedger,
        blockedByBridge: moneyBlocked,
        ...(moneyBlocked ? { bridgeReason: '玩家资金与借贷由原卡维护，已自动跳过' } : {}),
        currency,
      };
      purseCandidates.push(cand);
      if (!sniffedPurseByCurrency.has(currency.toLowerCase())) {
        sniffedPurseByCurrency.set(currency.toLowerCase(), cand);
      }
    };

    const inspectWalletValue = (key: string, val: unknown, fromExplicitContainer: boolean) => {
      if (val === null || val === undefined || typeof val === 'boolean') return;
      if (typeof val === 'number' || typeof val === 'string') {
        const inline = formatStrictMoney(val, true);
        if (!inline) {
          skipped++;
          return;
        }
        const inferredCurrency =
          inline.currency ||
          (CURRENCY_KEY_RE.test(key) || (fromExplicitContainer && !/^\d+$/.test(key) && !GENERIC_MONEY_SCALAR_RE.test(key))
            ? key
            : '');
        addPurse(inferredCurrency || key, inferredCurrency, val);
        return;
      }
      if (isPlainRecord(val)) {
        const bal = findProp(val, /^(?:余额|数额|金额|金额总计|balance|amount|value)$/i);
        const cur = sanitizeAssetText(findProp(val, /^(?:币种|单位|currency|unit)$/i), 100);
        const explicitName = sanitizeAssetText(findProp(val, /^(?:名称|名字|账户名|name|title|label)$/i), 100);
        if (bal !== undefined) {
          const fallbackCur =
            cur ||
            (CURRENCY_KEY_RE.test(key) || (fromExplicitContainer && !/^\d+$/.test(key) && !GENERIC_MONEY_SCALAR_RE.test(key))
              ? key
              : '');
          addPurse(explicitName || key, fallbackCur, bal);
          return;
        }
        // Nested map of currencies/purses inside wallet container
        for (const subK of Object.keys(val)) {
          inspectWalletValue(subK, ownVal(val, subK), true);
        }
        return;
      }
      if (Array.isArray(val)) {
        val.forEach((el, idx) => inspectWalletValue(String(idx), el, true));
      }
    };

    for (const k of explicitWallets) {
      inspectWalletValue(k, ownVal(scope, k), true);
    }
    for (const k of currencyKeys) {
      if (capturedCurrenciesInEntry.has(k.toLowerCase())) continue;
      inspectWalletValue(k, ownVal(scope, k), false);
    }
    // Generic money scalars only if no explicit wallet already captured them (anti-mirror dedup)
    if (!explicitWallets.length) {
      for (const k of genericMoneyKeys) {
        inspectWalletValue(k, ownVal(scope, k), false);
      }
    }

    // --- 2. Sniff Items & Gear (`register`) ---
    const addItem = (
      rawName: string,
      rawCount: unknown,
      rawKind: string,
      rawCondition: string,
      rawLocation: string,
      rawSlot: string,
      isGear: boolean,
    ) => {
      const name = sanitizeAssetText(rawName, 100);
      if (!name || PLACEHOLDER_VALUE_RE.test(name)) return;

      // Reject explicit 0 count (e.g. `{ 数量: 0 }`)
      if (rawCount === 0 || rawCount === '0') return;
      const count = rawCount === undefined || rawCount === null || rawCount === '' ? 1 : parsePositiveInt(rawCount);
      if (count === null) {
        skipped++;
        return;
      }

      const itemKey = `${name.toLowerCase()}\0${rawSlot.toLowerCase()}`;
      if (seenItemKey.has(itemKey)) return;
      seenItemKey.add(itemKey);

      let kind: 'item' | 'container' | 'property' = 'item';
      if (count === 1 && PROPERTY_TYPE_RE.test(rawKind)) kind = 'property';
      else if (count === 1 && CONTAINER_TYPE_RE.test(rawKind)) kind = 'container';

      let location = sanitizeAssetText(rawLocation, 100);
      if (!location) location = kind === 'property' ? '登记处' : '随身';

      let condition = sanitizeAssetText(rawCondition, 100);
      let slot = sanitizeAssetText(rawSlot, 100);
      let warning: string | undefined;

      if (slot) {
        const canEquip = count === 1 && kind !== 'property' && location === '随身';
        const slotKey = slot.toLowerCase();
        if (!canEquip) {
          condition = sanitizeAssetText([condition, `原装备位：${slot}`].filter(Boolean).join(' · '), 100);
          slot = '';
        } else if (occupiedSlots.has(slotKey)) {
          warning = `装备位「${slot}」已被占用，已转为随身物品登记`;
          condition = sanitizeAssetText([condition, `原装备位：${slot}`].filter(Boolean).join(' · '), 100);
          slot = '';
        } else {
          occupiedSlots.add(slotKey);
        }
      }

      const alreadyInLedger = existingItemNames.has(name.toLowerCase());
      const op: AssetOperation = {
        op: 'register',
        owner: actorId,
        name,
        kind,
        count,
        location,
        ...(condition ? { condition } : {}),
        ...(slot ? { slot } : {}),
        note: provenanceNote,
      };
      const id = `iv-${isGear || slot ? 'gear' : 'item'}-${seq++}`;
      const detailParts = [`× ${count}`, slot ? `装备于${slot}` : location, condition].filter(Boolean);
      itemCandidates.push({
        id,
        kind: isGear || slot ? 'gear' : 'item',
        label: name,
        detail: detailParts.join(' · '),
        source,
        op,
        defaultSelected: !itemsBlocked && !alreadyInLedger,
        alreadyInLedger,
        blockedByBridge: itemsBlocked,
        ...(itemsBlocked ? { bridgeReason: '玩家物品与装备由原卡维护，已自动跳过' } : {}),
        ...(warning ? { warning } : {}),
      });
    };

    const parseInlineItemString = (s: string): { name: string; count: number } => {
      const m = s.trim().match(/^(.+?)\s*[×xX*]\s*([1-9]\d{0,5})$/);
      if (m) return { name: m[1].trim(), count: Number(m[2]) };
      return { name: s.trim(), count: 1 };
    };

    const inspectInventory = (container: unknown, isGear: boolean) => {
      if (container === null || container === undefined || typeof container === 'boolean') return;
      if (typeof container === 'string') {
        const { name, count } = parseInlineItemString(container);
        addItem(name, count, '', '', '', isGear ? '装备' : '', isGear);
        return;
      }
      const handleEntry = (entryKey: string, val: unknown) => {
        if (val === null || val === undefined || val === false || val === '') return;
        const label = /^\d+$/.test(entryKey) ? '' : entryKey;
        if (typeof val === 'number') {
          if (label && val > 0) addItem(label, val, '', '', '', '', isGear);
          return;
        }
        if (typeof val === 'string') {
          if (PLACEHOLDER_VALUE_RE.test(val)) return;
          if (isGear && label) {
            const { name, count } = parseInlineItemString(val);
            addItem(name, count, '', '', '随身', label, true);
          } else if (label) {
            // Map like `{ 海图: '前往北岛的航线' }`
            addItem(label, 1, '', val, '随身', '', false);
          } else {
            const { name, count } = parseInlineItemString(val);
            addItem(name, count, '', '', '随身', '', isGear);
          }
          return;
        }
        if (val === true) {
          if (label) addItem(label, 1, '', '', '随身', '', isGear);
          return;
        }
        if (isPlainRecord(val)) {
          const rawCount = findProp(val, /^(?:数量|数目|件数|quantity|qty|count)$/i);
          if (rawCount === 0 || rawCount === '0') return;
          const explicitName = sanitizeAssetText(
            findProp(val, /^(?:名称|名字|物品名|道具名|name|title|label)$/i),
            100,
          );
          const name = explicitName || label;
          if (!name) return;
          const typeStr = sanitizeAssetText(findProp(val, /^(?:类别|类型|type|category|kind)$/i), 100);
          const descStr = sanitizeAssetText(
            findProp(val, /^(?:描述|说明|用途|简介|品相|状态|description|desc|condition|note)$/i),
            100,
          );
          const locStr = sanitizeAssetText(findProp(val, /^(?:位置|存放|地点|location)$/i), 100);
          const explicitSlot = sanitizeAssetText(findProp(val, /^(?:部位|装备位|槽位|slot)$/i), 100);
          const slot = explicitSlot || (isGear && label && label !== name ? label : '');
          const cond = [typeStr && !CONTAINER_TYPE_RE.test(typeStr) && !PROPERTY_TYPE_RE.test(typeStr) ? typeStr : '', descStr]
            .filter(Boolean)
            .join(' · ');
          addItem(name, rawCount ?? 1, typeStr, cond, locStr, slot, isGear);
        }
      };

      if (Array.isArray(container)) {
        container.forEach((el, i) => handleEntry(String(i), el));
      } else if (isPlainRecord(container)) {
        const hasSingleItemName = findProp(container, /^(?:名称|名字|物品名|道具名|name|title)$/i);
        if (typeof hasSingleItemName === 'string' && !Object.values(container).some(isPlainRecord)) {
          handleEntry('0', container);
        } else {
          for (const k of Object.keys(container)) {
            handleEntry(k, ownVal(container, k));
          }
        }
      }
    };

    for (const k of scopeKeys) {
      if (ITEM_FIELDS_RE.test(k)) inspectInventory(ownVal(scope, k), false);
      else if (GEAR_FIELDS_RE.test(k)) inspectInventory(ownVal(scope, k), true);
      else if (WEAPON_FIELDS_RE.test(k)) {
        const w = ownVal(scope, k);
        if (typeof w === 'string' && !PLACEHOLDER_VALUE_RE.test(w)) {
          const slotName = /护甲|防具|armor/i.test(k) ? '护甲' : '武器';
          addItem(w, 1, '', '', '随身', slotName, true);
        } else if (isPlainRecord(w)) {
          inspectInventory({ [(/护甲|防具|armor/i.test(k) ? '护甲' : '武器')]: w }, true);
        }
      }
    }

    // --- 3. Sniff External Starting Debts (`borrow`, mode: 'existing') ---
    const soleCurrency = (): string => {
      const set = new Set<string>();
      for (const a of visible.accounts) if (a.owner === actorId) set.add(a.currency);
      for (const p of purseCandidates) if (p.currency) set.add(p.currency);
      return set.size === 1 ? [...set][0] : '';
    };

    const addDebt = (entryKey: string, val: unknown) => {
      if (val === null || val === undefined || val === false || val === 0 || val === '0' || val === '') return;
      const keyLabel = /^\d+$/.test(entryKey) ? '' : entryKey;
      let counterparty = '';
      let rawAmt: unknown;
      let rawCurrency = '';
      let rawTerms = '';

      if (typeof val === 'number' || typeof val === 'string') {
        counterparty = sanitizeAssetText(keyLabel, 100);
        rawAmt = val;
      } else if (isPlainRecord(val)) {
        const dir = sanitizeAssetText(findProp(val, /^(?:方向|类型|角色|direction|role|type)$/i), 40);
        if (dir && /^(?:出借|借出|债权|应收|lender|receivable|lent)$/i.test(dir)) {
          warnings.push(`跳过对外债权「${keyLabel || '记录'}」（初始债务仅导入欠款）`);
          skipped++;
          return;
        }
        const explicitParty = sanitizeAssetText(
          findProp(val, /^(?:出借人|债主|债权人|对方|往来方|机构|creditor|lender|party|counterparty|name|名称)$/i),
          100,
        );
        counterparty = explicitParty || sanitizeAssetText(keyLabel, 100);
        rawAmt = findProp(val, /^(?:剩余|欠款|未还|金额|数额|本金|余额|remaining|amount|balance|principal|value)$/i);
        rawCurrency = sanitizeAssetText(findProp(val, /^(?:币种|单位|currency|unit)$/i), 100);
        const termsParts = [
          sanitizeAssetText(findProp(val, /^(?:条款|条件|约定|terms|agreement)$/i), 200),
          sanitizeAssetText(findProp(val, /^(?:利率|利息|interest)$/i), 80),
          sanitizeAssetText(findProp(val, /^(?:期限|到期|还款日|due|deadline)$/i), 80),
          sanitizeAssetText(findProp(val, /^(?:抵押|担保|collateral)$/i), 80),
          sanitizeAssetText(findProp(val, /^(?:描述|说明|备注|description|desc|note)$/i), 120),
        ].filter(Boolean);
        rawTerms = sanitizeAssetText([...new Set(termsParts)].join('；'), 200);
      } else {
        return;
      }

      if (!counterparty) {
        skipped++;
        return;
      }
      const parsedAmt = formatStrictMoney(rawAmt, false); // strictly > 0 for borrow
      if (!parsedAmt) {
        if (rawAmt !== 0 && rawAmt !== '0') skipped++;
        return;
      }
      const currency = sanitizeAssetText(rawCurrency || parsedAmt.currency || soleCurrency(), 100);
      if (!currency) {
        skipped++;
        warnings.push(`跳过未注明币种的初始债务「${counterparty}」`);
        return;
      }

      const dKey = `${counterparty.toLowerCase()}\0${currency.toLowerCase()}\0${parsedAmt.amount}`;
      if (seenDebtKey.has(dKey)) return;
      seenDebtKey.add(dKey);

      const alreadyInLedger = existingExternalDebts.has(`${counterparty.toLowerCase()}\0${currency.toLowerCase()}`);
      const existingList = existingAccountsByCurrency.get(currency.toLowerCase());
      let existingAccountId: string | undefined;
      let purseCandidateId: string | undefined;
      let autoOpenOp: AssetOperation | undefined;
      let accountField = '';

      if (existingList?.length) {
        existingAccountId = existingList[0].id;
        accountField = existingAccountId;
      } else {
        let purseCand = sniffedPurseByCurrency.get(currency.toLowerCase());
        const purseName = sanitizeAssetText(`${currency}账户`, 100) || currency;
        autoOpenOp = {
          op: 'open',
          owner: actorId,
          name: purseName,
          currency,
          amount: '0',
          note: sanitizeAssetText(`${provenanceNote} · 为初始债务建档自动开立`, 300),
        };
        if (!purseCand) {
          const autoId = `iv-purse-${seq++}`;
          purseCand = {
            id: autoId,
            kind: 'purse',
            label: purseName,
            detail: `0 ${currency} · 为初始债务建档自动开立`,
            source,
            op: { ...autoOpenOp },
            defaultSelected: !moneyBlocked && !alreadyInLedger,
            alreadyInLedger: false,
            blockedByBridge: moneyBlocked,
            ...(moneyBlocked ? { bridgeReason: '玩家资金与借贷由原卡维护，已自动跳过' } : {}),
            currency,
            autoForDebt: true,
          };
          purseCandidates.push(purseCand);
          sniffedPurseByCurrency.set(currency.toLowerCase(), purseCand);
        }
        purseCandidateId = purseCand.id;
        // Provisional @idx relative to purseCandidates; selectInitVarOps ALWAYS recomputes exact index
        accountField = `@${purseCandidates.indexOf(purseCand)}`;
      }

      const op: AssetOperation = {
        op: 'borrow',
        account: accountField,
        amount: parsedAmt.amount,
        counterparty,
        ...(rawTerms ? { terms: rawTerms } : {}),
        mode: 'existing',
        note: provenanceNote,
      };
      const id = `iv-debt-${seq++}`;
      debtCandidates.push({
        id,
        kind: 'debt',
        label: `欠 ${counterparty}`,
        detail: [ `${parsedAmt.amount} ${currency}`, '存量债务（不改现金余额）', rawTerms ].filter(Boolean).join(' · '),
        source,
        op,
        defaultSelected: !moneyBlocked && !alreadyInLedger,
        alreadyInLedger,
        blockedByBridge: moneyBlocked,
        ...(moneyBlocked ? { bridgeReason: '玩家资金与借贷由原卡维护，已自动跳过' } : {}),
        currency,
        ...(existingAccountId ? { existingAccountId } : {}),
        ...(purseCandidateId ? { purseCandidateId } : {}),
        ...(autoOpenOp ? { autoOpenOp } : {}),
      });
    };

    for (const k of scopeKeys) {
      if (!DEBT_FIELDS_RE.test(k)) continue;
      const dv = ownVal(scope, k);
      if (Array.isArray(dv)) {
        dv.forEach((el, idx) => addDebt(String(idx), el));
      } else if (isPlainRecord(dv)) {
        const directAmt = findProp(dv, /^(?:剩余|欠款|未还|金额|数额|remaining|amount|balance)$/i);
        if (directAmt !== undefined) {
          addDebt(k, dv);
        } else {
          for (const subK of Object.keys(dv)) addDebt(subK, ownVal(dv, subK));
        }
      }
    }
  }

  // Canonical order: purses -> items/gear -> debts (so open always precedes borrow)
  const candidates: InitVarAssetCandidate[] = [...purseCandidates, ...itemCandidates, ...debtCandidates];

  // Enforce defaultSelected count <= 24 ops so one-click preview stays within batch cap
  let defaultBudget = 0;
  for (const c of candidates) {
    if (!c.defaultSelected) continue;
    if (defaultBudget >= INITVAR_LIMITS.maxBatchOps) {
      c.defaultSelected = false;
    } else {
      defaultBudget++;
    }
  }
  // Do not default-select an auto-created 0-balance purse if none of its debts stayed default-selected
  const neededAutoPurses = new Set(
    candidates.filter((c) => c.kind === 'debt' && c.defaultSelected && c.purseCandidateId).map((c) => c.purseCandidateId!),
  );
  for (const c of candidates) {
    if (c.autoForDebt && c.defaultSelected && !neededAutoPurses.has(c.id)) {
      c.defaultSelected = false;
    }
  }

  return {
    actorId,
    actorName,
    isPlayer,
    scannedEntries: entries.length,
    matchedEntries,
    candidates,
    bridgeNotice,
    warnings: [...new Set(warnings)],
    skipped,
  };
}

// ---------------------------------------------------------------------------
// 11. Batch Selection & `@<opIndex>` Rewriter (`selectInitVarOps`)
// ---------------------------------------------------------------------------

/**
 * Build the final executable `AssetOperation[]` from user-checked candidate IDs:
 * - Drops any `blockedByBridge` candidate (defense in depth).
 * - Orders `open` ops before `borrow` ops and dynamically recomputes `@<opIndex>`
 *   against the FINAL `ops` array.
 * - Automatically prepends a zero-balance `open` op if a selected `borrow` references
 *   a currency that has neither an existing ledger purse nor a selected `open` op.
 * - Strictly enforces `maxOps` (default 24), never emitting a dangling auto-`open`.
 */
export function selectInitVarOps(
  candidates: readonly InitVarAssetCandidate[],
  selectedIds: Iterable<string>,
  maxOps: number = INITVAR_LIMITS.maxBatchOps,
): InitVarSelectionResult {
  const cap = Math.max(1, Math.min(INITVAR_LIMITS.maxBatchOps, Math.floor(maxOps)));
  const wanted = new Set(selectedIds);

  const ops: AssetOperation[] = [];
  const selectedCandidateIds: string[] = [];
  const autoOpenedCurrencies: string[] = [];
  const warnings: string[] = [];
  let skippedOverCap = 0;
  let skippedBlocked = 0;

  // Partition selected candidates into purses -> items/gear -> debts (preserving order within each group)
  const purses: InitVarAssetCandidate[] = [];
  const items: InitVarAssetCandidate[] = [];
  const debts: InitVarAssetCandidate[] = [];

  for (const c of candidates) {
    if (!wanted.has(c.id)) continue;
    if (c.blockedByBridge) {
      skippedBlocked++;
      continue;
    }
    if (c.kind === 'purse') purses.push(c);
    else if (c.kind === 'debt') debts.push(c);
    else items.push(c);
  }

  const openIndexById = new Map<string, number>();
  const openIndexByCurrency = new Map<string, number>();

  // 1. Emit selected `open` ops first
  for (const c of purses) {
    if (ops.length >= cap) {
      skippedOverCap++;
      continue;
    }
    const idx = ops.length;
    ops.push({ ...c.op });
    selectedCandidateIds.push(c.id);
    openIndexById.set(c.id, idx);
    if (c.currency && !openIndexByCurrency.has(c.currency.toLowerCase())) {
      openIndexByCurrency.set(c.currency.toLowerCase(), idx);
    }
  }

  // 2. Emit selected `register` ops (items & gear)
  for (const c of items) {
    if (ops.length >= cap) {
      skippedOverCap++;
      continue;
    }
    ops.push({ ...c.op });
    selectedCandidateIds.push(c.id);
  }

  // 3. Emit selected `borrow` ops with dynamically rewritten `@<opIndex>`
  for (const c of debts) {
    if (c.existingAccountId) {
      if (ops.length >= cap) {
        skippedOverCap++;
        continue;
      }
      ops.push({ ...c.op, account: c.existingAccountId });
      selectedCandidateIds.push(c.id);
      continue;
    }

    const curKey = (c.currency || '').toLowerCase();
    let refIdx =
      (c.purseCandidateId !== undefined ? openIndexById.get(c.purseCandidateId) : undefined) ??
      (curKey ? openIndexByCurrency.get(curKey) : undefined);

    if (refIdx !== undefined) {
      if (ops.length >= cap) {
        skippedOverCap++;
        continue;
      }
      ops.push({ ...c.op, account: `@${refIdx}` });
      selectedCandidateIds.push(c.id);
      continue;
    }

    // Need to auto-prepend a zero-balance `open` op for this debt's currency
    if (!c.autoOpenOp) {
      skippedOverCap++;
      warnings.push(`债务「${c.label}」缺少可用账户，已跳过`);
      continue;
    }
    if (ops.length + 2 > cap) {
      skippedOverCap++;
      continue;
    }
    refIdx = ops.length;
    ops.push({ ...c.autoOpenOp });
    if (curKey) {
      openIndexByCurrency.set(curKey, refIdx);
      if (c.currency) autoOpenedCurrencies.push(c.currency);
    }
    ops.push({ ...c.op, account: `@${refIdx}` });
    selectedCandidateIds.push(c.id);
  }

  if (skippedOverCap > 0) {
    warnings.push(`单批最多 ${cap} 项资产操作，已跳过超出上限的 ${skippedOverCap} 项`);
  }
  if (skippedBlocked > 0) {
    warnings.push(`已自动跳过 ${skippedBlocked} 项由原卡维护的资产操作`);
  }

  return {
    ops,
    selectedCandidateIds,
    autoOpenedCurrencies,
    skippedOverCap,
    skippedBlocked,
    warnings,
  };
}

/** Convenience alias matching Module B contract naming. */
export const buildInitVarAssetOps = selectInitVarOps;
