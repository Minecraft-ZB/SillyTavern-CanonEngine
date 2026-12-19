// Card-level reversible entity alias consolidation & 0-cost local duplicate-person discovery.
// Layer 1 strictly scans `person` entities for duplicate candidates while keeping the data model
// extensible for `organization` and `place`. All persistence uses read-merge-write on `periods:`
// so sibling `focus`, `size`, and `aliases` fields never overwrite each other.
import { hasIndependentMindCue, hasLinkedMindCue, hasSecretGuiseCue, INDEPENDENT_MIND_RE, isAliasSecretGuised, isUnsafePackAlias, LINKED_MIND_RE, normalizeName, sanitizeWorldbookBaseline, SECRET_GUISE_RE, type IdentityLinkMode, type IdentityLinkSecrecy, type WorldbookBaseline } from '../../core';
import { clean } from './monitor-model';
import { emptyFocus, type Focus } from './atlas-outline';
import type { Cache, Size } from './atlas-pipeline';
import type { Unit } from './atlas-source';
import { localRecord } from './world-files';
import { mergeWorldProfileRegistries, sanitizeWorldProfileRegistry, serializeRegistryForFocusSync, type CardWorldProfileRegistry } from './world-profiles';

export { SECRET_GUISE_RE, hasSecretGuiseCue, LINKED_MIND_RE, hasLinkedMindCue, INDEPENDENT_MIND_RE, hasIndependentMindCue, type IdentityLinkMode, type IdentityLinkSecrecy };

export type AliasEntityKind = 'person' | 'organization' | 'place';

export interface AliasMergeRule {
  kind: AliasEntityKind;
  from: string;
  to: string;
  /** True when created automatically by AI alias review (undoable in bulk without touching manual rules). */
  auto?: boolean;
  /** Short human-readable rationale (<= 100 chars). */
  reason?: string;
}

export interface AliasDismissPair {
  kind: AliasEntityKind;
  a: string;
  b: string;
  /** True when dismissed automatically by AI alias review (e.g. secret_guise / distinct). */
  auto?: boolean;
  /** Short human-readable rationale (<= 100 chars). */
  reason?: string;
}

export interface AliasIdentityLink {
  a: string;
  b: string;
  mode: IdentityLinkMode;
  secrecy: IdentityLinkSecrecy;
  knowers?: string[];
  note?: string;
  /** True when created automatically by AI alias review (undoable in bulk without touching manual links). */
  auto?: boolean;
}

export interface AliasRejectedIdentityLink {
  a: string;
  b: string;
  reason?: string;
}

export interface AliasMergeConfig {
  version: 1;
  merges: AliasMergeRule[];
  dismissed: AliasDismissPair[];
  identityLinks?: AliasIdentityLink[];
  rejectedIdentityLinks?: AliasRejectedIdentityLink[];
}

export interface CardPeriodState {
  focus: Focus;
  size?: Size;
  aliases?: AliasMergeConfig;
  worldBaseline?: WorldbookBaseline;
  worldProfiles?: CardWorldProfileRegistry;
  [extra: string]: unknown;
}

export interface PersonSummary {
  name: string;
  mentions: number;
  description: string;
  relations: number;
  neighbors?: string[];
}

export interface AliasCandidate {
  kind: 'person';
  from: string;
  to: string;
  score: number;
  signals: ('explicit_alias' | 'source_alias_conflict' | 'shared_relations' | 'title_variant' | 'name_contains' | 'same_entry' | 'desc_overlap')[];
  reasons: string[];
  fromDesc: string;
  toDesc: string;
  sharedNeighbors: string[];
  evidenceQuote?: string;
  directRelationWarning?: string;
}

export interface SourceAutoAliasRule {
  kind: AliasEntityKind;
  from: string;
  to: string;
  sourceQuote?: string;
}

export interface SourceAutoAliasConflict {
  kind: AliasEntityKind;
  alias: string;
  owners: string[];
  reason: 'multi_owner' | 'direct_relation' | 'dismissed' | 'secret_guise' | 'linked_mind' | 'identity_link' | 'unsafe_alias' | 'cycle' | 'manual_override';
}

export interface SourceAutoAliasResult {
  /** Safe auto-merges `B -> A` that passed all 4 hard conditions. */
  autoMerges: SourceAutoAliasRule[];
  /** Effective in-memory config combining user/AI rules + safe source auto-merges (user/AI always wins). */
  effectiveConfig: AliasMergeConfig;
  /** Extra unique, non-secret, non-unsafe source aliases per canonical entity (`kind|normCanonical -> string[]`). */
  entityExtraAliases: Map<string, string[]>;
  /** Conflicted or blocked source alias claims kept out of auto-merge. */
  skippedConflicts: SourceAutoAliasConflict[];
  /** Unmerged same-kind person pairs declared by source `item.aliases` (surfaced for Layer 1 review). */
  unmergedPersonPairs: Map<string, { from: string; to: string; reason: string; quote?: string }>;
}

export interface DuplicateScanResult {
  candidates: AliasCandidate[];
  persons: PersonSummary[];
  /** Map of `personPairKey(a, b)` -> bond summary for every direct `relation` between active person profiles. */
  directRelations: Record<string, string>;
}

const VALID_KINDS = new Set<string>(['person', 'organization', 'place']);
const VALID_LINK_MODES = new Set<string>(['same_body', 'linked_mind']);
const VALID_LINK_SECRECY = new Set<string>(['secret', 'restricted', 'public']);
const MAX_ALIAS_NAME_LEN = 80;
export const MAX_ALIAS_REASON_LEN = 100;
const MAX_MERGE_RULES = 2000;
const MAX_DISMISSED_PAIRS = 4000;
export const MAX_IDENTITY_LINKS = 1000;
export const MAX_REJECTED_IDENTITY_LINKS = 2000;
export const MAX_IDENTITY_KNOWERS = 24;
const MAX_ALIASES_BYTES = 512 * 1024;

const UNSAFE_ALIAS_TEXT_RE = /<\s*\/?\s*(?:script|iframe|style)\b|<%|\{\{|\[CANON_ENGINE_TASK|[\r\n\x00-\x1f]/i;
const CREDENTIAL_TEXT_RE = /(?:\b(?:sk-|xai-)[a-z0-9_-]{16,}|\b(?:gsk_|ghp_)[a-z0-9_-]{16,}|\bxoxb-[a-z0-9-]{6,}|\bbearer\s+[^\s"]{10,}|"(?:api_?key|secret_id|access_token|authorization|proxy_password|password)"\s*:|\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/i;

export function emptyAliasConfig(): AliasMergeConfig {
  return { version: 1, merges: [], dismissed: [] };
}

export function cardPeriodKey(owner: string, card: string): string {
  return `periods:atlas-v1:${owner}:${card}`;
}

/** Validate a single entity name before saving into synced card period storage. */
export function validateAliasName(raw: unknown): string {
  if (typeof raw !== 'string') throw Error('人物名称格式无效。');
  const trimmed = raw.trim();
  if (!trimmed) throw Error('人物名称不能为空。');
  if (trimmed.length > MAX_ALIAS_NAME_LEN) throw Error(`人物名称不能超过 ${MAX_ALIAS_NAME_LEN} 字。`);
  if (UNSAFE_ALIAS_TEXT_RE.test(trimmed)) throw Error('人物名称包含控制字符或不支持的标签。');
  if (CREDENTIAL_TEXT_RE.test(trimmed) || /\[redacted\]|\[凭据已隐藏\]/i.test(clean(trimmed))) {
    throw Error('人物名称中疑似包含凭据或敏感密钥，已阻止保存。');
  }
  return trimmed;
}

/** Sanitize an optional short reason string (<= 100 chars, stripped of control chars / credentials). */
export function sanitizeAliasReason(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const collapsed = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!collapsed) return undefined;
  const trimmed = collapsed.slice(0, MAX_ALIAS_REASON_LEN).trim();
  if (!trimmed) return undefined;
  if (UNSAFE_ALIAS_TEXT_RE.test(trimmed)) return undefined;
  if (CREDENTIAL_TEXT_RE.test(trimmed) || /\[redacted\]|\[凭据已隐藏\]/i.test(clean(trimmed))) return undefined;
  return trimmed;
}

/** Strictly validate an optional reason field before saving to synced card period storage. */
export function validateAliasReason(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') throw Error('别名备注格式无效。');
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_ALIAS_REASON_LEN) throw Error(`别名备注不能超过 ${MAX_ALIAS_REASON_LEN} 字。`);
  if (UNSAFE_ALIAS_TEXT_RE.test(trimmed)) throw Error('别名备注包含控制字符或不支持的标签。');
  if (CREDENTIAL_TEXT_RE.test(trimmed) || /\[redacted\]|\[凭据已隐藏\]/i.test(clean(trimmed))) {
    throw Error('别名备注中疑似包含凭据或敏感密钥，已阻止保存。');
  }
  return trimmed;
}

function pairNormKey(kind: AliasEntityKind, a: string, b: string): string {
  const na = normalizeName(a), nb = normalizeName(b);
  return na < nb ? `${kind}|${na}|${nb}` : `${kind}|${nb}|${na}`;
}

/** Canonical unordered pair key for two person names. */
export function personPairKey(a: string, b: string): string {
  return pairNormKey('person', a, b);
}

/** Normalize, deduplicate, flatten chains (C->B, B->A => C->A, B->A), and strip invalid/cyclic rules. */
export function normalizeAliasConfig(raw?: Partial<AliasMergeConfig> | null): AliasMergeConfig {
  const out = emptyAliasConfig();
  if (!raw || typeof raw !== 'object') return out;

  const rawMerges = Array.isArray(raw.merges) ? raw.merges : [];
  const direct = new Map<string, AliasMergeRule>();
  for (const r of rawMerges) {
    if (!r || typeof r !== 'object' || !VALID_KINDS.has(String(r.kind))) continue;
    const kind = r.kind as AliasEntityKind;
    let from: string, to: string;
    try {
      from = validateAliasName(r.from);
      to = validateAliasName(r.to);
    } catch {
      continue;
    }
    const nf = normalizeName(from), nt = normalizeName(to);
    if (!nf || !nt || nf === nt) continue;
    const reason = sanitizeAliasReason(r.reason);
    const rule: AliasMergeRule = {
      kind,
      from,
      to,
      ...(r.auto === true ? { auto: true } : {}),
      ...(reason ? { reason } : {}),
    };
    direct.set(`${kind}|${nf}`, rule);
    if (direct.size >= MAX_MERGE_RULES) break;
  }

  // Flatten chains while breaking cycles safely.
  const flattened = new Map<string, AliasMergeRule>();
  for (const [key, rule] of direct) {
    let curTo = rule.to;
    const visited = new Set<string>([`${rule.kind}|${normalizeName(rule.from)}`]);
    let cyclic = false;
    for (let step = 0; step < 32; step++) {
      const nextKey = `${rule.kind}|${normalizeName(curTo)}`;
      if (visited.has(nextKey)) {
        cyclic = true;
        break;
      }
      const next = direct.get(nextKey);
      if (!next) break;
      visited.add(nextKey);
      curTo = next.to;
    }
    if (cyclic || normalizeName(rule.from) === normalizeName(curTo)) continue;
    flattened.set(key, {
      kind: rule.kind,
      from: rule.from,
      to: curTo,
      ...(rule.auto === true ? { auto: true } : {}),
      ...(rule.reason ? { reason: rule.reason } : {}),
    });
  }
  out.merges = [...flattened.values()];

  const rawDismissed = Array.isArray(raw.dismissed) ? raw.dismissed : [];
  const seenDismiss = new Set<string>();
  for (const d of rawDismissed) {
    if (!d || typeof d !== 'object' || !VALID_KINDS.has(String(d.kind))) continue;
    const kind = d.kind as AliasEntityKind;
    let a: string, b: string;
    try {
      a = validateAliasName(d.a);
      b = validateAliasName(d.b);
    } catch {
      continue;
    }
    const na = normalizeName(a), nb = normalizeName(b);
    if (!na || !nb || na === nb) continue;
    const pk = pairNormKey(kind, a, b);
    if (seenDismiss.has(pk)) continue;
    seenDismiss.add(pk);
    const reason = sanitizeAliasReason(d.reason);
    out.dismissed.push({
      kind,
      a,
      b,
      ...(d.auto === true ? { auto: true } : {}),
      ...(reason ? { reason } : {}),
    });
    if (out.dismissed.length >= MAX_DISMISSED_PAIRS) break;
  }

  const canonPerson = (name: string) => resolveCanonicalName(out, 'person', name);

  const rawIdentityLinks = Array.isArray(raw.identityLinks) ? raw.identityLinks : [];
  const linkByPair = new Map<string, AliasIdentityLink>();
  for (const item of rawIdentityLinks) {
    if (!item || typeof item !== 'object') continue;
    if (!VALID_LINK_MODES.has(String(item.mode)) || !VALID_LINK_SECRECY.has(String(item.secrecy))) continue;
    let a: string, b: string;
    try {
      a = canonPerson(validateAliasName(item.a));
      b = canonPerson(validateAliasName(item.b));
    } catch {
      continue;
    }
    const na = normalizeName(a), nb = normalizeName(b);
    if (!na || !nb || na === nb) continue;
    const pk = personPairKey(a, b);
    const mode = item.mode as IdentityLinkMode;
    let secrecy = item.secrecy as IdentityLinkSecrecy;
    const knowers: string[] = [];
    const seenKnowers = new Set<string>([na, nb]);
    if (secrecy !== 'public' && Array.isArray(item.knowers)) {
      for (const rk of item.knowers) {
        let kn: string;
        try {
          kn = canonPerson(validateAliasName(rk));
        } catch {
          continue;
        }
        const nkn = normalizeName(kn);
        if (!nkn || seenKnowers.has(nkn)) continue;
        seenKnowers.add(nkn);
        knowers.push(kn);
        if (knowers.length >= MAX_IDENTITY_KNOWERS) break;
      }
    }
    if (secrecy === 'restricted' && !knowers.length) secrecy = 'secret';
    const note = sanitizeAliasReason(item.note);
    const incoming: AliasIdentityLink = {
      a,
      b,
      mode,
      secrecy,
      ...(secrecy !== 'public' && knowers.length ? { knowers } : {}),
      ...(note ? { note } : {}),
      ...(item.auto === true ? { auto: true } : {}),
    };
    const prev = linkByPair.get(pk);
    if (!prev) {
      if (linkByPair.size >= MAX_IDENTITY_LINKS) continue;
      linkByPair.set(pk, incoming);
    } else if (!prev.auto && incoming.auto) {
      // Manual link always wins over auto link; merge any extra knowers when non-public.
      if (prev.secrecy !== 'public' && incoming.knowers?.length) {
        const merged = [...(prev.knowers || [])];
        const seen = new Set<string>([normalizeName(prev.a), normalizeName(prev.b), ...merged.map(normalizeName)]);
        for (const kn of incoming.knowers) {
          const nkn = normalizeName(kn);
          if (!nkn || seen.has(nkn) || merged.length >= MAX_IDENTITY_KNOWERS) continue;
          seen.add(nkn);
          merged.push(kn);
        }
        linkByPair.set(pk, { ...prev, ...(merged.length ? { knowers: merged } : {}) });
      }
    } else {
      // Prefer manual over auto, or newer entry on equal precedence; merge knowers when non-public.
      const mergedKnowers: string[] = [];
      if (incoming.secrecy !== 'public') {
        const seen = new Set<string>([na, nb]);
        for (const kn of [...(prev.knowers || []), ...(incoming.knowers || [])]) {
          const nkn = normalizeName(kn);
          if (!nkn || seen.has(nkn) || mergedKnowers.length >= MAX_IDENTITY_KNOWERS) continue;
          seen.add(nkn);
          mergedKnowers.push(kn);
        }
      }
      const finalSecrecy: IdentityLinkSecrecy =
        incoming.secrecy === 'restricted' && !mergedKnowers.length ? 'secret' : incoming.secrecy;
      linkByPair.set(pk, {
        ...incoming,
        secrecy: finalSecrecy,
        ...(finalSecrecy !== 'public' && mergedKnowers.length ? { knowers: mergedKnowers } : {}),
        ...(!incoming.note && prev.note ? { note: prev.note } : {}),
      });
    }
  }
  if (linkByPair.size) out.identityLinks = [...linkByPair.values()];

  const rawRejected = Array.isArray(raw.rejectedIdentityLinks) ? raw.rejectedIdentityLinks : [];
  const seenRejected = new Set<string>();
  const rejectedOut: AliasRejectedIdentityLink[] = [];
  for (const r of rawRejected) {
    if (!r || typeof r !== 'object') continue;
    let a: string, b: string;
    try {
      a = canonPerson(validateAliasName(r.a));
      b = canonPerson(validateAliasName(r.b));
    } catch {
      continue;
    }
    const na = normalizeName(a), nb = normalizeName(b);
    if (!na || !nb || na === nb) continue;
    const pk = personPairKey(a, b);
    if (seenRejected.has(pk)) continue;
    seenRejected.add(pk);
    const reason = sanitizeAliasReason(r.reason);
    rejectedOut.push({ a, b, ...(reason ? { reason } : {}) });
    if (rejectedOut.length >= MAX_REJECTED_IDENTITY_LINKS) break;
  }
  if (rejectedOut.length) out.rejectedIdentityLinks = rejectedOut;

  return out;
}

/** Strict validation called before persisting alias rules to IndexedDB / PostgreSQL sync. */
export function validateAliasConfig(raw: AliasMergeConfig): AliasMergeConfig {
  if (!raw || typeof raw !== 'object') throw Error('别名规则格式无效。');
  if (Array.isArray(raw.merges) && raw.merges.length > MAX_MERGE_RULES) {
    throw Error(`合并规则不能超过 ${MAX_MERGE_RULES} 条。`);
  }
  if (Array.isArray(raw.dismissed) && raw.dismissed.length > MAX_DISMISSED_PAIRS) {
    throw Error(`忽略配对不能超过 ${MAX_DISMISSED_PAIRS} 组。`);
  }
  if (Array.isArray(raw.identityLinks) && raw.identityLinks.length > MAX_IDENTITY_LINKS) {
    throw Error(`身份连线不能超过 ${MAX_IDENTITY_LINKS} 条。`);
  }
  if (Array.isArray(raw.rejectedIdentityLinks) && raw.rejectedIdentityLinks.length > MAX_REJECTED_IDENTITY_LINKS) {
    throw Error(`已排除的身份连线不能超过 ${MAX_REJECTED_IDENTITY_LINKS} 组。`);
  }
  for (const m of raw.merges || []) {
    if (!VALID_KINDS.has(String(m?.kind))) throw Error('合并规则包含不支持的实体类别。');
    validateAliasName(m.from);
    validateAliasName(m.to);
    validateAliasReason(m.reason);
  }
  for (const d of raw.dismissed || []) {
    if (!VALID_KINDS.has(String(d?.kind))) throw Error('忽略配对包含不支持的实体类别。');
    validateAliasName(d.a);
    validateAliasName(d.b);
    validateAliasReason(d.reason);
  }
  for (const l of raw.identityLinks || []) {
    if (!l || typeof l !== 'object') throw Error('身份连线格式无效。');
    validateAliasName(l.a);
    validateAliasName(l.b);
    if (!VALID_LINK_MODES.has(String(l.mode))) throw Error('身份连线模式无效（仅支持表里同身或神念同体）。');
    if (!VALID_LINK_SECRECY.has(String(l.secrecy))) throw Error('身份连线保密级别无效。');
    if (l.knowers !== undefined) {
      if (!Array.isArray(l.knowers)) throw Error('身份连线知情人格式无效。');
      if (l.knowers.length > MAX_IDENTITY_KNOWERS) throw Error(`单条身份连线知情人不能超过 ${MAX_IDENTITY_KNOWERS} 人。`);
      for (const k of l.knowers) validateAliasName(k);
    }
    validateAliasReason(l.note);
  }
  for (const r of raw.rejectedIdentityLinks || []) {
    if (!r || typeof r !== 'object') throw Error('排除的身份连线格式无效。');
    validateAliasName(r.a);
    validateAliasName(r.b);
    validateAliasReason(r.reason);
  }
  const normalized = normalizeAliasConfig(raw);
  const bytes = new TextEncoder().encode(JSON.stringify(normalized)).length;
  if (bytes > MAX_ALIASES_BYTES) throw Error('别名归并配置体积过大，请精简后再保存。');
  return normalized;
}

/** Resolve any name to its configured canonical target (or return itself unchanged). */
export function resolveCanonicalName(
  config: AliasMergeConfig | undefined,
  kind: AliasEntityKind,
  name: string,
): string {
  const trimmed = String(name || '').trim();
  if (!trimmed || !config?.merges?.length) return trimmed;
  const nk = normalizeName(trimmed);
  if (!nk) return trimmed;
  const rule = config.merges.find((r) => r.kind === kind && normalizeName(r.from) === nk);
  return rule ? rule.to : trimmed;
}

/** List all configured `from` names mapped to a given canonical entity name. */
export function aliasesForCanonical(
  config: AliasMergeConfig | undefined,
  kind: AliasEntityKind,
  canonicalName: string,
): string[] {
  if (!config?.merges?.length) return [];
  const nk = normalizeName(canonicalName);
  if (!nk) return [];
  return config.merges
    .filter((r) => r.kind === kind && normalizeName(r.to) === nk)
    .map((r) => r.from);
}

/** Add a merge rule `from -> to` with strict validation, cycle detection, and chain flattening. */
export function addAliasMerge(config: AliasMergeConfig, rule: AliasMergeRule): AliasMergeConfig {
  if (!VALID_KINDS.has(rule.kind)) throw Error('不支持的实体类别。');
  const from = validateAliasName(rule.from);
  const to = validateAliasName(rule.to);
  const reason = validateAliasReason(rule.reason);
  const nf = normalizeName(from), nt = normalizeName(to);
  if (!nf || !nt) throw Error('请输入有效的人物名称。');
  if (nf === nt) throw Error('不能将同一人物合并给自己。');

  const base = normalizeAliasConfig(config);
  const resolvedTo = resolveCanonicalName(base, rule.kind, to);
  if (normalizeName(resolvedTo) === nf) {
    throw Error(`「${to}」当前已归并至「${from}」，不能形成循环合并；请先撤销已有规则或对调主副。`);
  }

  // Hard anti-merge invariant: never collapse direct or transitive endpoints of an active identity link.
  if (rule.kind === 'person' && base.identityLinks?.length) {
    const postCanon = (name: string) => {
      const c = resolveCanonicalName(base, 'person', name);
      return normalizeName(c) === nf ? resolvedTo : c;
    };
    for (const link of base.identityLinks) {
      if (normalizeName(postCanon(link.a)) === normalizeName(postCanon(link.b))) {
        const label = link.mode === 'same_body' ? '表里同身' : '神念同体';
        throw Error(`「${link.a}」与「${link.b}」当前存在身份连线（${label}），禁止直接合并为同一人物；请先删除身份连线后再合并。`);
      }
    }
  }

  const nextMerges = base.merges
    .filter((m) => !(m.kind === rule.kind && normalizeName(m.from) === nf))
    .map((m) => (m.kind === rule.kind && normalizeName(m.to) === nf ? { ...m, to: resolvedTo } : m));
  nextMerges.push({
    kind: rule.kind,
    from,
    to: resolvedTo,
    ...(rule.auto === true ? { auto: true } : {}),
    ...(reason ? { reason } : {}),
  });

  const dismissedKey = pairNormKey(rule.kind, from, resolvedTo);
  const rawPairKey = pairNormKey(rule.kind, from, to);
  const nextDismissed = base.dismissed.filter((d) => {
    const pk = pairNormKey(d.kind, d.a, d.b);
    return pk !== dismissedKey && pk !== rawPairKey;
  });

  return validateAliasConfig({
    version: 1,
    merges: nextMerges,
    dismissed: nextDismissed,
    ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
    ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
  });
}

/** Remove a merge rule by `(kind, from)` so the entity splits back cleanly on next pack. */
export function removeAliasMerge(config: AliasMergeConfig, kind: AliasEntityKind, from: string): AliasMergeConfig {
  const nf = normalizeName(from);
  const base = normalizeAliasConfig(config);
  return normalizeAliasConfig({
    version: 1,
    merges: base.merges.filter((m) => !(m.kind === kind && normalizeName(m.from) === nf)),
    dismissed: base.dismissed,
    ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
    ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
  });
}

/** Remove every AI-generated (`auto: true`) merge, dismissal & identity link while preserving all manual rules & rejections untouched. */
export function removeAllAutoAliasRules(config: AliasMergeConfig): {
  config: AliasMergeConfig;
  removedMerges: number;
  removedDismissed: number;
  removedIdentityLinks: number;
} {
  const base = normalizeAliasConfig(config);
  const merges = base.merges.filter((m) => !m.auto);
  const dismissed = base.dismissed.filter((d) => !d.auto);
  const prevLinks = base.identityLinks || [];
  const identityLinks = prevLinks.filter((l) => !l.auto);
  return {
    config: normalizeAliasConfig({
      version: 1,
      merges,
      dismissed,
      ...(identityLinks.length ? { identityLinks } : {}),
      ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
    }),
    removedMerges: base.merges.length - merges.length,
    removedDismissed: base.dismissed.length - dismissed.length,
    removedIdentityLinks: prevLinks.length - identityLinks.length,
  };
}

/** Add or update a person identity link (`same_body` | `linked_mind`), blocking merges/collisions and respecting manual decisions. */
export function upsertIdentityLink(config: AliasMergeConfig, link: AliasIdentityLink): AliasMergeConfig {
  const aRaw = validateAliasName(link.a);
  const bRaw = validateAliasName(link.b);
  if (!VALID_LINK_MODES.has(String(link.mode))) throw Error('身份连线模式无效（仅支持表里同身或神念同体）。');
  if (!VALID_LINK_SECRECY.has(String(link.secrecy))) throw Error('身份连线保密级别无效。');
  const note = validateAliasReason(link.note);

  const base = normalizeAliasConfig(config);
  const ca = resolveCanonicalName(base, 'person', aRaw);
  const cb = resolveCanonicalName(base, 'person', bRaw);
  const na = normalizeName(ca), nb = normalizeName(cb);
  if (!na || !nb) throw Error('请输入有效的人物名称。');
  if (na === nb) {
    if (normalizeName(aRaw) === normalizeName(bRaw)) {
      throw Error('不能将同一人物与自己建立身份连线。');
    }
    throw Error(`「${aRaw}」与「${bRaw}」当前已被别名规则合并为同一人物「${ca}」，请先撤销合并规则再建立身份连线。`);
  }

  const pk = personPairKey(ca, cb);
  const existingLinks = base.identityLinks || [];
  const existingIdx = existingLinks.findIndex((l) => personPairKey(l.a, l.b) === pk);
  const existing = existingIdx >= 0 ? existingLinks[existingIdx] : undefined;
  const rejected = base.rejectedIdentityLinks || [];

  // Never let AI overwrite a user's manual link or resurrect a user-rejected link.
  if (link.auto === true) {
    if (existing && !existing.auto) return base;
    if (rejected.some((r) => personPairKey(r.a, r.b) === pk)) return base;
  }

  const knowers: string[] = [];
  if (link.secrecy !== 'public' && Array.isArray(link.knowers)) {
    if (link.knowers.length > MAX_IDENTITY_KNOWERS) {
      throw Error(`单条身份连线知情人不能超过 ${MAX_IDENTITY_KNOWERS} 人。`);
    }
    const seen = new Set<string>([na, nb]);
    for (const rk of link.knowers) {
      const kn = resolveCanonicalName(base, 'person', validateAliasName(rk));
      const nkn = normalizeName(kn);
      if (!nkn || seen.has(nkn)) continue;
      seen.add(nkn);
      knowers.push(kn);
    }
  }
  const secrecy: IdentityLinkSecrecy =
    link.secrecy === 'restricted' && !knowers.length ? 'secret' : link.secrecy;

  const entry: AliasIdentityLink = {
    a: existing ? existing.a : ca,
    b: existing ? existing.b : cb,
    mode: link.mode,
    secrecy,
    ...(secrecy !== 'public' && knowers.length ? { knowers } : {}),
    ...(note ? { note } : {}),
    ...(link.auto === true ? { auto: true } : {}),
  };

  const nextLinks = [...existingLinks];
  if (existingIdx >= 0) nextLinks[existingIdx] = entry;
  else nextLinks.push(entry);

  // Manual upsert clears any previous rejection for this pair; also strip redundant auto dismissal on this pair.
  const nextRejected = link.auto === true ? rejected : rejected.filter((r) => personPairKey(r.a, r.b) !== pk);
  const nextDismissed = base.dismissed.filter((d) => !(d.kind === 'person' && d.auto === true && pairNormKey('person', d.a, d.b) === pk));

  return validateAliasConfig({
    version: 1,
    merges: base.merges,
    dismissed: nextDismissed,
    identityLinks: nextLinks,
    ...(nextRejected.length ? { rejectedIdentityLinks: nextRejected } : {}),
  });
}

/** Remove an identity link by `(a, b)`, optionally recording into `rejectedIdentityLinks` (never polluting `dismissed`). */
export function removeIdentityLink(
  config: AliasMergeConfig,
  a: string,
  b: string,
  opts?: { reject?: boolean; reason?: string },
): AliasMergeConfig {
  const base = normalizeAliasConfig(config);
  const ca = resolveCanonicalName(base, 'person', a);
  const cb = resolveCanonicalName(base, 'person', b);
  const pk = personPairKey(ca, cb);
  const rawPk = personPairKey(a, b);
  const nextLinks = (base.identityLinks || []).filter((l) => {
    const lk = personPairKey(l.a, l.b);
    return lk !== pk && lk !== rawPk;
  });
  let nextRejected = [...(base.rejectedIdentityLinks || [])];
  if (opts?.reject) {
    const va = validateAliasName(ca);
    const vb = validateAliasName(cb);
    const reason = validateAliasReason(opts.reason);
    if (normalizeName(va) !== normalizeName(vb)) {
      const idx = nextRejected.findIndex((r) => personPairKey(r.a, r.b) === pk);
      const item: AliasRejectedIdentityLink = { a: va, b: vb, ...(reason ? { reason } : {}) };
      if (idx >= 0) nextRejected[idx] = item;
      else nextRejected.push(item);
    }
  }
  return validateAliasConfig({
    version: 1,
    merges: base.merges,
    dismissed: base.dismissed,
    ...(nextLinks.length ? { identityLinks: nextLinks } : {}),
    ...(nextRejected.length ? { rejectedIdentityLinks: nextRejected } : {}),
  });
}

/** Remove a pair from `rejectedIdentityLinks` so AI or source extraction can evaluate it again. */
export function removeRejectedIdentityLink(config: AliasMergeConfig, a: string, b: string): AliasMergeConfig {
  const base = normalizeAliasConfig(config);
  const ca = resolveCanonicalName(base, 'person', a);
  const cb = resolveCanonicalName(base, 'person', b);
  const pk = personPairKey(ca, cb);
  const rawPk = personPairKey(a, b);
  const nextRejected = (base.rejectedIdentityLinks || []).filter((r) => {
    const rk = personPairKey(r.a, r.b);
    return rk !== pk && rk !== rawPk;
  });
  return normalizeAliasConfig({
    version: 1,
    merges: base.merges,
    dismissed: base.dismissed,
    ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
    ...(nextRejected.length ? { rejectedIdentityLinks: nextRejected } : {}),
  });
}

/** Remove ONLY AI-generated (`auto: true`) identity links while preserving manual links, merges, dismissals & rejections. */
export function removeAutoIdentityLinks(config: AliasMergeConfig): { config: AliasMergeConfig; removed: number } {
  const base = normalizeAliasConfig(config);
  const prev = base.identityLinks || [];
  const next = prev.filter((l) => !l.auto);
  return {
    config: normalizeAliasConfig({
      version: 1,
      merges: base.merges,
      dismissed: base.dismissed,
      ...(next.length ? { identityLinks: next } : {}),
      ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
    }),
    removed: prev.length - next.length,
  };
}

/** Mark a candidate pair as distinct people so it stops appearing in duplicate suggestions. */
export function dismissAliasPair(
  config: AliasMergeConfig,
  kind: AliasEntityKind,
  a: string,
  b: string,
  meta?: { auto?: boolean; reason?: string },
): AliasMergeConfig {
  const ca = validateAliasName(a), cb = validateAliasName(b);
  const reason = validateAliasReason(meta?.reason);
  if (normalizeName(ca) === normalizeName(cb)) return normalizeAliasConfig(config);
  const base = normalizeAliasConfig(config);
  const pk = pairNormKey(kind, ca, cb);
  const idx = base.dismissed.findIndex((d) => pairNormKey(d.kind, d.a, d.b) === pk);
  if (idx >= 0) {
    const existing = base.dismissed[idx];
    // Never let an auto dismissal overwrite a user's manual dismissal.
    if (meta?.auto && !existing.auto) return base;
    const nextDismissed = [...base.dismissed];
    nextDismissed[idx] = {
      kind,
      a: existing.a,
      b: existing.b,
      ...(meta?.auto ? { auto: true } : {}),
      ...(reason ? { reason } : existing.reason && meta?.auto ? { reason: existing.reason } : {}),
    };
    return validateAliasConfig({
      version: 1,
      merges: base.merges,
      dismissed: nextDismissed,
      ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
      ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
    });
  }
  return validateAliasConfig({
    version: 1,
    merges: base.merges,
    dismissed: [
      ...base.dismissed,
      {
        kind,
        a: ca,
        b: cb,
        ...(meta?.auto ? { auto: true } : {}),
        ...(reason ? { reason } : {}),
      },
    ],
    ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
    ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
  });
}

/** Remove a pair from the dismissed list so it can be re-evaluated. */
export function undismissAliasPair(config: AliasMergeConfig, kind: AliasEntityKind, a: string, b: string): AliasMergeConfig {
  const pk = pairNormKey(kind, a, b);
  const base = normalizeAliasConfig(config);
  return normalizeAliasConfig({
    version: 1,
    merges: base.merges,
    dismissed: base.dismissed.filter((d) => pairNormKey(d.kind, d.a, d.b) !== pk),
    ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
    ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
  });
}

/** True iff a local candidate qualifies for 0-cost one-click high-confidence merge. */
export function isHighConfidenceAliasCandidate(c: AliasCandidate): boolean {
  if (!c.signals.includes('explicit_alias') || !c.evidenceQuote?.trim()) return false;
  if (c.directRelationWarning) return false;
  const combined = [c.evidenceQuote, c.fromDesc, c.toDesc].filter(Boolean).join(' ');
  if (SECRET_GUISE_RE.test(combined) || LINKED_MIND_RE.test(combined)) return false;
  return true;
}

/** Batch-merge all safe high-confidence local candidates (0 model cost; never overrides manual decisions). */
export function mergeHighConfidenceCandidates(
  config: AliasMergeConfig,
  candidates: readonly AliasCandidate[],
): { config: AliasMergeConfig; mergedCount: number; mergedPairs: { from: string; to: string }[] } {
  let cur = normalizeAliasConfig(config);
  const manualFroms = new Set(cur.merges.filter((m) => !m.auto).map((m) => `${m.kind}|${normalizeName(m.from)}`));
  const manualDismissed = new Set(cur.dismissed.filter((d) => !d.auto).map((d) => pairNormKey(d.kind, d.a, d.b)));
  const linkedPairs = new Set((cur.identityLinks || []).map((l) => personPairKey(l.a, l.b)));
  const mergedPairs: { from: string; to: string }[] = [];

  for (const c of candidates) {
    if (!isHighConfidenceAliasCandidate(c)) continue;
    const fk = `person|${normalizeName(c.from)}`;
    const pk = pairNormKey('person', c.from, c.to);
    if (manualFroms.has(fk) || manualDismissed.has(pk) || linkedPairs.has(pk)) continue;
    // Skip if already resolved to the same canonical target in an earlier step of this batch.
    const rFrom = resolveCanonicalName(cur, 'person', c.from);
    const rTo = resolveCanonicalName(cur, 'person', c.to);
    if (normalizeName(rFrom) === normalizeName(rTo)) continue;
    if (linkedPairs.has(personPairKey(rFrom, rTo))) continue;
    try {
      cur = addAliasMerge(cur, { kind: 'person', from: c.from, to: c.to, reason: '高置信原文别名' });
      mergedPairs.push({ from: c.from, to: rTo });
    } catch {
      // Skip cyclic, identity-linked, or invalid pair safely without aborting remaining safe pairs.
    }
  }
  return { config: cur, mergedCount: mergedPairs.length, mergedPairs };
}

function validFocusShape(v: unknown): Focus {
  if (v && typeof v === 'object' && Array.isArray((v as Focus).pins) && Array.isArray((v as Focus).ranges)) {
    return v as Focus;
  }
  return emptyFocus();
}

export type RecordReader = <T>(owner: string, key: string, mode: 'read') => Promise<T | undefined>;
export type RecordWriter = <T>(owner: string, key: string, mode: 'write', value: T) => Promise<T | undefined>;
export type RecordDeleter = (owner: string, key: string, mode: 'delete') => Promise<unknown>;

/** Read the full `periods:` state for a card without stripping unknown/sibling fields. */
export async function readCardPeriodState(
  owner: string,
  card: string,
  reader: RecordReader = localRecord as RecordReader,
): Promise<CardPeriodState | undefined> {
  if (!owner || !card) return undefined;
  const raw = await reader<CardPeriodState>(owner, cardPeriodKey(owner, card), 'read');
  if (!raw || typeof raw !== 'object') return undefined;
  const out: CardPeriodState = {
    ...raw,
    focus: validFocusShape(raw.focus),
    ...(raw.aliases ? { aliases: normalizeAliasConfig(raw.aliases) } : {}),
  };
  if (raw.worldBaseline !== undefined) {
    const cleanBaseline = sanitizeWorldbookBaseline(raw.worldBaseline);
    if (cleanBaseline) out.worldBaseline = cleanBaseline;
    else delete out.worldBaseline;
  }
  if (raw.worldProfiles !== undefined) {
    const cleanProfiles = sanitizeWorldProfileRegistry(raw.worldProfiles);
    if (cleanProfiles.profiles.length > 0) out.worldProfiles = cleanProfiles;
    else delete out.worldProfiles;
  }
  return out;
}

export type CardPeriodPatch = Omit<
  Partial<Pick<CardPeriodState, 'focus' | 'size' | 'aliases' | 'worldBaseline' | 'worldProfiles'>>,
  'worldBaseline' | 'worldProfiles'
> & {
  worldBaseline?: WorldbookBaseline | null;
  worldProfiles?: CardWorldProfileRegistry | null;
};

/**
 * Safe read-merge-write update for `periods:atlas-v1:<owner>:<card>`.
 * Always preserves sibling fields (`focus`, `size`, `aliases`, `worldBaseline`, `worldProfiles`, etc.) so editing focus ranges
 * never erases alias rules, baselines, or world profiles and vice versa.
 * Ensures `worldBaseline` and `worldProfiles` are credential-safe and size-capped before writing locally or to `syncSave`.
 * Rolls back local write (including deleting a newly created record) if `syncSave` fails.
 */
export async function updateCardPeriodState(
  owner: string,
  card: string,
  patch: CardPeriodPatch,
  opts: {
    reader?: RecordReader;
    writer?: RecordWriter;
    deleter?: RecordDeleter;
    beforeEdit?: () => Promise<void>;
    syncSave?: (state: CardPeriodState) => Promise<void>;
  } = {},
): Promise<CardPeriodState> {
  const reader = opts.reader ?? (localRecord as RecordReader);
  const writer = opts.writer ?? (localRecord as RecordWriter);
  const deleter = opts.deleter ?? (localRecord as RecordDeleter);
  const key = cardPeriodKey(owner, card);
  await opts.beforeEdit?.();
  const existing = await reader<Record<string, unknown>>(owner, key, 'read');
  const base: Record<string, unknown> = existing && typeof existing === 'object' ? { ...existing } : {};

  const nextFocus = validFocusShape(patch.focus !== undefined ? patch.focus : base.focus);
  const next: CardPeriodState = { ...base, focus: nextFocus };

  if (patch.size !== undefined) next.size = patch.size;
  if (patch.aliases !== undefined) {
    next.aliases = validateAliasConfig(patch.aliases);
  } else if (base.aliases !== undefined) {
    next.aliases = normalizeAliasConfig(base.aliases as Partial<AliasMergeConfig>);
  }

  if ('worldBaseline' in patch) {
    if (patch.worldBaseline === undefined || patch.worldBaseline === null) {
      delete next.worldBaseline;
    } else {
      const cleanBaseline = sanitizeWorldbookBaseline(patch.worldBaseline);
      if (cleanBaseline) next.worldBaseline = cleanBaseline;
      else delete next.worldBaseline;
    }
  } else if (base.worldBaseline !== undefined) {
    const cleanBaseline = sanitizeWorldbookBaseline(base.worldBaseline);
    if (cleanBaseline) next.worldBaseline = cleanBaseline;
    else delete next.worldBaseline;
  }

  if ('worldProfiles' in patch) {
    if (patch.worldProfiles === undefined || patch.worldProfiles === null) {
      delete next.worldProfiles;
    } else {
      const serialized = serializeRegistryForFocusSync(patch.worldProfiles);
      if (serialized) next.worldProfiles = serialized;
      else delete next.worldProfiles;
    }
  } else if (base.worldProfiles !== undefined) {
    const serialized = serializeRegistryForFocusSync(base.worldProfiles as CardWorldProfileRegistry);
    if (serialized) next.worldProfiles = serialized;
    else delete next.worldProfiles;
  }

  await writer(owner, key, 'write', next);
  if (opts.syncSave) {
    try {
      await opts.syncSave(next);
    } catch (err) {
      if (existing !== undefined) {
        await writer(owner, key, 'write', existing as unknown as CardPeriodState).catch(() => undefined);
      } else {
        await deleter(owner, key, 'delete').catch(() => undefined);
      }
      throw err;
    }
  }
  return next;
}

/**
 * Union-merge local world profiles with the synced `periods:atlas-v1:<owner>:<baseCard>` focus record.
 * Never silently drops unpushed local profiles or unseen remote profiles; writes back sanitized `worldProfiles`
 * via `updateCardPeriodState` only when the remote/persisted record needs updating.
 */
export async function syncWorldProfilesWithFocus(opts: {
  owner: string;
  baseCard: string;
  localRegistry: CardWorldProfileRegistry;
  reader?: RecordReader;
  writer?: RecordWriter;
  deleter?: RecordDeleter;
  beforeEdit?: () => Promise<void>;
  syncSave?: (state: CardPeriodState) => Promise<void>;
}): Promise<{ merged: CardWorldProfileRegistry; changedLocal: boolean; pushedRemote: boolean }> {
  const cleanLocal = sanitizeWorldProfileRegistry(opts.localRegistry);
  if (!opts.owner || !opts.baseCard) {
    return { merged: cleanLocal, changedLocal: false, pushedRemote: false };
  }
  const periodState = await readCardPeriodState(opts.owner, opts.baseCard, opts.reader);
  const remoteProfiles = periodState?.worldProfiles;
  const cleanRemote: CardWorldProfileRegistry = remoteProfiles
    ? sanitizeWorldProfileRegistry(remoteProfiles)
    : { version: 1, profiles: [] };

  const merged = mergeWorldProfileRegistries(cleanLocal, cleanRemote);
  const changedLocal = JSON.stringify(cleanLocal) !== JSON.stringify(merged);

  const serializedRemote = remoteProfiles ? serializeRegistryForFocusSync(remoteProfiles) : undefined;
  const serializedMerged = serializeRegistryForFocusSync(merged);
  const remoteNeedsWrite = JSON.stringify(serializedRemote ?? null) !== JSON.stringify(serializedMerged ?? null);

  if (remoteNeedsWrite) {
    await updateCardPeriodState(
      opts.owner,
      opts.baseCard,
      { worldProfiles: serializedMerged ?? null },
      {
        reader: opts.reader,
        writer: opts.writer,
        deleter: opts.deleter,
        beforeEdit: opts.beforeEdit,
        syncSave: opts.syncSave,
      },
    );
  }

  return { merged, changedLocal, pushedRemote: remoteNeedsWrite };
}

// ---------------------------------------------------------------------------------------------
// 0-cost local duplicate person discovery (strictly `kind === 'person'` in Layer 1)

const TITLE_SUFFIX_RE = /(?:警官|长官|队长|博士|老师|教授|医师|医生|殿下|阁下|将军|司令|督察|主任|局长|院长|校长|会长|老板|大叔|大姐|哥哥|姐姐|少爷|大小姐|先生|小姐|女士|大人|总督|指挥官|舰长|执政官|领主)$/u;
const TITLE_PREFIX_RE = /^(?:dr\.?|mr\.?|mrs\.?|ms\.?|miss|sir|lady|lord|captain|capt\.?|officer|agent|chief|director|professor|prof\.?|commander|cmdr\.?|general|gen\.?|inspector|detective|master|saint)\s*/i;
const HEADING_TOPIC_KW = '(?:服装|外形|外貌|外观|衣着|着装|穿搭|装扮|装束|装备|武器|能力|技能|天赋|法术|异能|特性|性格|个性|心态|心理|自我认知|行动方式|行动模式|行为模式|行事风格|身份档案|人物档案|个人档案|基础档案|档案|资料|基础信息|基本信息|简介|背景|身世|经历|履历|过往|往事|人际|关系|评价|定位|战斗|作战|战术|设定|补充|详情|说明|笔记|备注|概况|概览|剧情|表现|状态|日常|习惯|喜好|弱点|秘密|appearance|abilities|ability|skills|personality|background|profile|bio|biography|combat|equipment|gear|weapons|relationships|overview|notes|lore|traits|behavior|mindset|details)';
const ANNOTATED_PAREN_RE = new RegExp(`[（(]\\s*(?:[^）)]{0,24}${HEADING_TOPIC_KW}[^）)]{0,24}|[^）)]{6,}(?:与|及|和|、|，|/|：)[^）)]{1,})\\s*[）)]$`, 'i');
const ANNOTATED_SUFFIX_RE = new RegExp(`(?:的\\s*${HEADING_TOPIC_KW}(?:[与及和、，/]\\S+)?|[：:\\-—·]\\s*${HEADING_TOPIC_KW}(?:[与及和、，/]\\S+)?)$`, 'i');
const PLACEHOLDER_SOURCE_ALIAS_RE = /^(?:主角|主人公|反派|路人|神秘人|未知|未知人物|无名氏|该人物|该角色|本人|此角色|无|暂无|none|unknown|n\/a|anonymous)$/i;
const BARE_ROLE_SOURCE_ALIAS_RE = /^(?:警官|长官|队长|老师|教授|医师|医生|殿下|阁下|将军|司令|督察|主任|局长|院长|校长|会长|老板|先生|小姐|女士|大人|总督|指挥官|舰长|执政官|领主|职员|干员|成员|士兵|守卫|护卫|侍卫|特工|官员|首领|领袖|队员|部下|下属|上司|officer|captain|commander|director|professor|chief|leader|member|agent|guard|soldier|sir|madam|lord|lady)$/i;

/** True when a name looks like a character-bio section heading (e.g. `某某（自我认知与行动方式）`, `某某（能力）`, `某某的衣着与装备`). */
export function isAnnotatedHeadingName(name: string): boolean {
  const s = String(name || '').trim();
  if (!s) return false;
  return ANNOTATED_PAREN_RE.test(s) || ANNOTATED_SUFFIX_RE.test(s);
}

/** Decide preferred canonical target (`to`) between two names (clean name always beats section-heading annotated suffix). */
export function preferCanonicalDirection<T extends { name: string; descLen?: number; mentions?: number }>(
  a: T,
  b: T,
  titleVariant = false,
): { to: T; from: T } {
  const aHead = isAnnotatedHeadingName(a.name);
  const bHead = isAnnotatedHeadingName(b.name);
  if (aHead !== bHead) {
    return aHead ? { to: b, from: a } : { to: a, from: b };
  }
  const aStripped = stripTitle(a.name) !== a.name;
  const bStripped = stripTitle(b.name) !== b.name;
  if (titleVariant && aStripped !== bStripped) {
    return aStripped ? { to: b, from: a } : { to: a, from: b };
  }
  if (b.name.length !== a.name.length) {
    return b.name.length > a.name.length ? { to: b, from: a } : { to: a, from: b };
  }
  const ad = a.descLen ?? 0, bd = b.descLen ?? 0;
  if (bd !== ad) {
    return bd > ad ? { to: b, from: a } : { to: a, from: b };
  }
  const am = a.mentions ?? 0, bm = b.mentions ?? 0;
  if (bm !== am) {
    return bm > am ? { to: b, from: a } : { to: a, from: b };
  }
  return a.name.localeCompare(b.name, 'zh') <= 0 ? { to: a, from: b } : { to: b, from: a };
}

function bodySentencesMentioning(body: string | undefined, alias: string): string[] {
  if (!body || !alias) return [];
  const lower = alias.toLowerCase();
  const norm = normalizeName(alias);
  const hits: string[] = [];
  for (const raw of body.split(/[\r\n。！？!?；;]+/)) {
    const s = raw.trim();
    if (!s) continue;
    if (s.toLowerCase().includes(lower) || (norm.length >= 2 && normalizeName(s).includes(norm))) {
      hits.push(s);
    }
  }
  return hits;
}

/**
 * Layer 2 pack-time 4-condition source `item.aliases` auto-merge gate.
 * Auto-merges `B -> A` ONLY when ALL 4 hard conditions hold simultaneously:
 *   1. `alias` uniquely belongs to `A` across the entire book for that `kind`, passes `isUnsafePackAlias`, and has no secret-guise cue;
 *   2. `B` has the same `kind` as `A` and `normalizeName(B) === normalizeName(alias)`;
 *   3. Raw cache contains NO direct `relation(A, B)`;
 *   4. Pair `(A, B)` is NOT in card-level `dismissed` blacklist (manual & AI decisions always override source auto-merge),
 *      does not override explicit `merges`, and creates no cycle.
 */
function isAliasLinkedMind(alias: string, texts: readonly (string | undefined)[]): boolean {
  const trimmed = String(alias || '').trim();
  if (!trimmed) return false;
  if (hasLinkedMindCue(trimmed)) return true;
  const aliasNorm = normalizeName(trimmed);
  const aliasLower = trimmed.toLowerCase();
  for (const raw of texts) {
    if (!raw) continue;
    for (const s of String(raw).split(/[\r\n。！？!?；;]+/)) {
      const sent = s.trim();
      if (!sent) continue;
      if (sent.toLowerCase().includes(aliasLower) || (aliasNorm.length >= 2 && normalizeName(sent).includes(aliasNorm))) {
        if (hasLinkedMindCue(sent)) return true;
      }
    }
  }
  return false;
}

export function computeSourceAutoAliases(
  units: readonly Unit[],
  cache: Cache,
  config?: AliasMergeConfig,
  opts?: { sourceIdentityLinkPairs?: Iterable<string> },
): SourceAutoAliasResult {
  const base = normalizeAliasConfig(config);
  const entityExtraAliases = new Map<string, string[]>();
  const skippedConflicts: SourceAutoAliasConflict[] = [];
  const unmergedPersonPairs = new Map<string, { from: string; to: string; reason: string; quote?: string }>();

  const manualMergeFrom = new Set(base.merges.map((m) => `${m.kind}|${normalizeName(m.from)}`));
  const dismissedKeys = new Set(base.dismissed.map((d) => pairNormKey(d.kind, d.a, d.b)));
  const identityLinkPairs = new Set<string>(
    (base.identityLinks || []).map((l) => personPairKey(l.a, l.b)),
  );
  if (opts?.sourceIdentityLinkPairs) {
    for (const pk of opts.sourceIdentityLinkPairs) {
      if (pk) identityLinkPairs.add(pk);
    }
  }
  // Collect source-extracted item.identityLinks pairs (optional field produced by Wave 2 atlas-pipeline).
  const rejectedLinkPairs = new Set<string>(
    (base.rejectedIdentityLinks || []).map((r) => personPairKey(r.a, r.b)),
  );
  for (const u of units) {
    if (u.gate) continue;
    const b = cache[u.hash];
    if (!b || b.omitted || b.deleted) continue;
    for (const r of b.items) {
      if (r.exclude || r.kind !== 'person') continue;
      if (r.reality === 'in_world_fiction' || r.reality === 'dream_vision') continue;
      const itemLinks = (r as { identityLinks?: { target?: string }[] }).identityLinks;
      if (!Array.isArray(itemLinks) || !itemLinks.length) continue;
      const ownerCanon = resolveCanonicalName(base, 'person', r.name).trim();
      const ownerNorm = normalizeName(ownerCanon);
      if (!ownerCanon || !ownerNorm) continue;
      for (const il of itemLinks) {
        const targetRaw = String(il?.target || '').trim();
        if (!targetRaw) continue;
        const targetCanon = resolveCanonicalName(base, 'person', targetRaw).trim();
        const targetNorm = normalizeName(targetCanon);
        if (!targetCanon || !targetNorm || targetNorm === ownerNorm) continue;
        const pk = personPairKey(ownerCanon, targetCanon);
        if (!rejectedLinkPairs.has(pk)) identityLinkPairs.add(pk);
      }
    }
  }

  interface PresentEntity {
    name: string;
    norm: string;
    mentions: number;
    descLen: number;
  }
  const presentByKind: Record<AliasEntityKind, Map<string, PresentEntity>> = {
    person: new Map(),
    organization: new Map(),
    place: new Map(),
  };
  const touchPresent = (kind: AliasEntityKind, rawName: string, weight: number, descLen = 0) => {
    const canon = resolveCanonicalName(base, kind, rawName).trim();
    const norm = normalizeName(canon);
    if (!canon || !norm) return;
    const map = presentByKind[kind];
    const cur = map.get(norm);
    if (!cur) {
      map.set(norm, { name: canon, norm, mentions: weight, descLen });
    } else {
      cur.mentions += weight;
      if (descLen > cur.descLen) cur.descLen = descLen;
    }
  };

  const directPersonPairs = new Set<string>();
  const secretBlockedKeys = new Set<string>(); // `${kind}|${aliasNorm}`
  const claimsByKey = new Map<
    string,
    {
      kind: AliasEntityKind;
      aliasNorm: string;
      owners: Map<string, { ownerName: string; ownerNorm: string; alias: string; quote?: string }>;
    }
  >();

  for (const u of units) {
    if (u.gate) continue;
    const b = cache[u.hash];
    if (!b || b.omitted || b.deleted) continue;
    for (const r of b.items) {
      if (r.exclude) continue;
      if (r.reality === 'in_world_fiction' || r.reality === 'dream_vision') continue;

      if (r.kind === 'person' || r.kind === 'org' || r.kind === 'place') {
        const ak: AliasEntityKind = r.kind === 'org' ? 'organization' : r.kind;
        touchPresent(ak, r.name, 2, (r.text || '').trim().length);
        const ownerName = resolveCanonicalName(base, ak, r.name).trim();
        const ownerNorm = normalizeName(ownerName);
        if (!ownerName || !ownerNorm || !Array.isArray(r.aliases) || !r.aliases.length) continue;

        for (const rawAlias of r.aliases) {
          if (typeof rawAlias !== 'string') continue;
          const alias = rawAlias.replace(/\s+/g, ' ').trim();
          const aliasNorm = normalizeName(alias);
          if (!alias || !aliasNorm || aliasNorm === ownerNorm) continue;

          if (
            alias.length > 40 ||
            UNSAFE_ALIAS_TEXT_RE.test(rawAlias) ||
            CREDENTIAL_TEXT_RE.test(alias) ||
            isUnsafePackAlias(alias) ||
            PLACEHOLDER_SOURCE_ALIAS_RE.test(alias) ||
            BARE_ROLE_SOURCE_ALIAS_RE.test(alias)
          ) {
            skippedConflicts.push({ kind: ak, alias, owners: [ownerName], reason: 'unsafe_alias' });
            continue;
          }

          const bodyHits = bodySentencesMentioning(u.body, alias);
          const secretByItem = isAliasSecretGuised(alias, [r.text, r.quote]);
          const secretByBody = bodyHits.some((s) => hasSecretGuiseCue(s));
          const key = `${ak}|${aliasNorm}`;
          if (secretByItem || secretByBody) {
            secretBlockedKeys.add(key);
            skippedConflicts.push({ kind: ak, alias, owners: [ownerName], reason: 'secret_guise' });
            continue;
          }
          const linkedByItem = ak === 'person' && isAliasLinkedMind(alias, [r.text, r.quote]);
          const linkedByBody = ak === 'person' && bodyHits.some((s) => hasLinkedMindCue(s));
          if (linkedByItem || linkedByBody) {
            secretBlockedKeys.add(key);
            skippedConflicts.push({ kind: ak, alias, owners: [ownerName], reason: 'linked_mind' });
            continue;
          }
          if (ak === 'person' && identityLinkPairs.has(personPairKey(ownerName, alias))) {
            skippedConflicts.push({ kind: ak, alias, owners: [ownerName], reason: 'identity_link' });
            continue;
          }

          // If user/AI already manually merged `alias -> ownerName`, keep as extra alias without creating a duplicate auto rule.
          const resolvedAlias = resolveCanonicalName(base, ak, alias);
          if (normalizeName(resolvedAlias) === ownerNorm) {
            const ek = `${ak}|${ownerNorm}`;
            const list = entityExtraAliases.get(ek) || [];
            if (!list.some((x) => normalizeName(x) === aliasNorm)) {
              list.push(alias);
              entityExtraAliases.set(ek, list);
            }
            continue;
          }
          // If user/AI already explicitly merged `alias` to a different entity, never override or collide with its aliases.
          if (manualMergeFrom.has(key)) {
            skippedConflicts.push({ kind: ak, alias, owners: [ownerName], reason: 'manual_override' });
            continue;
          }

          let bucket = claimsByKey.get(key);
          if (!bucket) {
            bucket = { kind: ak, aliasNorm, owners: new Map() };
            claimsByKey.set(key, bucket);
          }
          if (!bucket.owners.has(ownerNorm)) {
            bucket.owners.set(ownerNorm, { ownerName, ownerNorm, alias, quote: r.quote?.trim() || undefined });
          }
        }
      } else if (r.kind === 'relation' && r.people.length === 2) {
        const [p0, p1] = r.people;
        touchPresent('person', p0, 1);
        touchPresent('person', p1, 1);
        directPersonPairs.add(pairNormKey('person', p0, p1));
        const c0 = resolveCanonicalName(base, 'person', p0);
        const c1 = resolveCanonicalName(base, 'person', p1);
        if (normalizeName(c0) !== normalizeName(c1)) {
          directPersonPairs.add(pairNormKey('person', c0, c1));
        }
      } else if (r.kind === 'history') {
        for (const who of r.people || []) touchPresent('person', who, 1);
        if (r.place?.trim()) touchPresent('place', r.place, 1);
      }
    }
  }

  interface RawEdge {
    kind: AliasEntityKind;
    from: string;
    fromNorm: string;
    to: string;
    toNorm: string;
    quote?: string;
  }
  const candidateEdges = new Map<string, RawEdge>(); // `${kind}|${fromNorm}`

  for (const [key, bucket] of claimsByKey) {
    if (secretBlockedKeys.has(key)) continue;
    const { kind, aliasNorm, owners } = bucket;
    const presentB = presentByKind[kind].get(aliasNorm);

    // Condition 1: unique owner across the entire book for this kind.
    if (owners.size > 1) {
      const ownerList = [...owners.values()].map((o) => o.ownerName);
      const sampleAlias = owners.values().next().value!.alias;
      skippedConflicts.push({ kind, alias: sampleAlias, owners: ownerList, reason: 'multi_owner' });
      if (kind === 'person' && presentB) {
        for (const o of owners.values()) {
          if (o.ownerNorm === presentB.norm) continue;
          const pk = pairNormKey('person', presentB.name, o.ownerName);
          if (!unmergedPersonPairs.has(pk)) {
            unmergedPersonPairs.set(pk, {
              from: presentB.name,
              to: o.ownerName,
              reason: `源头别名「${o.alias}」同时归属多位人物（${ownerList.join('、')}），存在重名歧义未自动合并`,
              quote: o.quote,
            });
          }
        }
      }
      continue;
    }

    const owner = owners.values().next().value!;
    // Condition 2: check if a separate same-kind entity B exists with normalizeName(B) === aliasNorm.
    if (!presentB || presentB.norm === owner.ownerNorm) {
      if (kind === 'person' && identityLinkPairs.has(personPairKey(owner.alias, owner.ownerName))) {
        skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'identity_link' });
        continue;
      }
      if (dismissedKeys.has(pairNormKey(kind, owner.alias, owner.ownerName))) {
        skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'dismissed' });
        continue;
      }
      // No separate B entity to merge; keep as unique extra alias on owner A.
      const ek = `${kind}|${owner.ownerNorm}`;
      const list = entityExtraAliases.get(ek) || [];
      if (!list.some((x) => normalizeName(x) === aliasNorm)) {
        list.push(owner.alias);
        entityExtraAliases.set(ek, list);
      }
      continue;
    }

    // Condition 3: no direct relation(A, B) in raw cache.
    if (kind === 'person' && directPersonPairs.has(pairNormKey('person', presentB.name, owner.ownerName))) {
      skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'direct_relation' });
      const pk = pairNormKey('person', presentB.name, owner.ownerName);
      if (!unmergedPersonPairs.has(pk)) {
        unmergedPersonPairs.set(pk, {
          from: presentB.name,
          to: owner.ownerName,
          reason: `源头提取声明别名「${owner.alias}」，但原文存在直接关系，已拦截自动合并`,
          quote: owner.quote,
        });
      }
      continue;
    }

    // Condition 4: respect identity links, dismissed blacklist & explicit user/AI merge rules.
    if (kind === 'person' && identityLinkPairs.has(personPairKey(presentB.name, owner.ownerName))) {
      skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'identity_link' });
      continue;
    }
    if (dismissedKeys.has(pairNormKey(kind, presentB.name, owner.ownerName))) {
      skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'dismissed' });
      continue;
    }
    if (manualMergeFrom.has(`${kind}|${presentB.norm}`)) {
      skippedConflicts.push({ kind, alias: owner.alias, owners: [owner.ownerName], reason: 'manual_override' });
      continue;
    }

    candidateEdges.set(`${kind}|${presentB.norm}`, {
      kind,
      from: presentB.name,
      fromNorm: presentB.norm,
      to: owner.ownerName,
      toNorm: owner.ownerNorm,
      quote: owner.quote,
    });
  }

  // Break symmetric mutual claims (A claims B AND B claims A) deterministically into a single clean direction.
  const droppedMutual = new Set<string>();
  for (const [k, edge] of candidateEdges) {
    if (droppedMutual.has(k)) continue;
    const revKey = `${edge.kind}|${edge.toNorm}`;
    const rev = candidateEdges.get(revKey);
    if (!rev || rev.toNorm !== edge.fromNorm) continue;
    const fromEnt = presentByKind[edge.kind].get(edge.fromNorm) ?? { name: edge.from, norm: edge.fromNorm, mentions: 0, descLen: 0 };
    const toEnt = presentByKind[edge.kind].get(edge.toNorm) ?? { name: edge.to, norm: edge.toNorm, mentions: 0, descLen: 0 };
    const dir = preferCanonicalDirection(fromEnt, toEnt);
    if (dir.to.norm === edge.toNorm) {
      droppedMutual.add(revKey);
    } else {
      droppedMutual.add(k);
    }
  }
  for (const k of droppedMutual) candidateEdges.delete(k);

  // Resolve chains against both user/AI merges and remaining source edges, dropping any cycle or transitive violation.
  const combinedLookup = new Map<string, string>();
  for (const m of base.merges) {
    combinedLookup.set(`${m.kind}|${normalizeName(m.from)}`, m.to);
  }
  for (const [k, e] of candidateEdges) {
    if (!combinedLookup.has(k)) combinedLookup.set(k, e.to);
  }

  const acceptedByTarget = new Map<string, Set<string>>();
  const normPairKey = (na: string, nb: string) => (na < nb ? `person|${na}|${nb}` : `person|${nb}|${na}`);
  for (const m of base.merges) {
    if (m.kind !== 'person') continue;
    const tn = normalizeName(m.to), fn = normalizeName(m.from);
    if (!tn || !fn) continue;
    let bucket = acceptedByTarget.get(tn);
    if (!bucket) { bucket = new Set([tn]); acceptedByTarget.set(tn, bucket); }
    bucket.add(fn);
  }

  const autoMerges: SourceAutoAliasRule[] = [];
  for (const edge of candidateEdges.values()) {
    let curTo = edge.to;
    const visited = new Set<string>([`${edge.kind}|${edge.fromNorm}`]);
    let cyclic = false;
    for (let step = 0; step < 32; step++) {
      const nextKey = `${edge.kind}|${normalizeName(curTo)}`;
      if (visited.has(nextKey)) {
        cyclic = true;
        break;
      }
      const next = combinedLookup.get(nextKey);
      if (!next) break;
      visited.add(nextKey);
      curTo = next;
    }
    if (cyclic || normalizeName(curTo) === edge.fromNorm) {
      skippedConflicts.push({ kind: edge.kind, alias: edge.from, owners: [edge.to], reason: 'cycle' });
      continue;
    }
    if (edge.kind === 'person') {
      const curNorm = normalizeName(curTo);
      const targetGroup = acceptedByTarget.get(curNorm) ?? new Set<string>([curNorm]);
      const collapsesLink =
        identityLinkPairs.has(personPairKey(edge.from, curTo)) ||
        [...targetGroup].some((mn) => identityLinkPairs.has(normPairKey(edge.fromNorm, mn))) ||
        [...visited].some((vk) => {
          const vNorm = vk.slice('person|'.length);
          return identityLinkPairs.has(normPairKey(vNorm, curNorm)) ||
            [...targetGroup].some((mn) => identityLinkPairs.has(normPairKey(vNorm, mn)));
        });
      if (collapsesLink) {
        skippedConflicts.push({ kind: edge.kind, alias: edge.from, owners: [curTo], reason: 'identity_link' });
        continue;
      }
    }
    if (
      dismissedKeys.has(pairNormKey(edge.kind, edge.from, curTo)) ||
      (edge.kind === 'person' && directPersonPairs.has(pairNormKey('person', edge.from, curTo)))
    ) {
      skippedConflicts.push({ kind: edge.kind, alias: edge.from, owners: [curTo], reason: 'dismissed' });
      continue;
    }
    if (edge.kind === 'person') {
      const curNorm = normalizeName(curTo);
      let targetGroup = acceptedByTarget.get(curNorm);
      if (!targetGroup) { targetGroup = new Set<string>([curNorm]); acceptedByTarget.set(curNorm, targetGroup); }
      targetGroup.add(edge.fromNorm);
    }
    autoMerges.push({
      kind: edge.kind,
      from: edge.from,
      to: curTo,
      ...(edge.quote ? { sourceQuote: edge.quote } : {}),
    });
  }

  autoMerges.sort((a, b) => a.kind.localeCompare(b.kind) || a.to.localeCompare(b.to, 'zh') || a.from.localeCompare(b.from, 'zh'));

  const effectiveConfig = autoMerges.length
    ? normalizeAliasConfig({
        version: 1,
        merges: [
          ...base.merges,
          ...autoMerges.map((m) => ({
            kind: m.kind,
            from: m.from,
            to: m.to,
            reason: '源头提取公开别名自动归并',
          })),
        ],
        dismissed: base.dismissed,
        ...(base.identityLinks?.length ? { identityLinks: base.identityLinks } : {}),
        ...(base.rejectedIdentityLinks?.length ? { rejectedIdentityLinks: base.rejectedIdentityLinks } : {}),
      })
    : base;

  return {
    autoMerges,
    effectiveConfig,
    entityExtraAliases,
    skippedConflicts,
    unmergedPersonPairs,
  };
}
const ALIAS_CUE_RE = /(?:原名|本名|真名|全名|全称|代号|简称|又称|亦称|别名|外号|绰号|昵称|人称|俗称|化名|实名|真名为|本名为|原名为|代号为|real\s+name|true\s+name|full\s+name|codename|code\s+name|alias|a\.k\.a\.|aka|known\s+as|nicknamed|called)/i;
const KINSHIP_OR_DISTINCT_RE = /(?:父子|母女|父女|母子|父亲|母亲|爸爸|妈妈|女儿|儿子|兄妹|姐弟|兄弟|姐妹|哥哥|姐姐|弟弟|妹妹|双胞胎|孪生|夫妻|配偶|丈夫|妻子|师徒|师傅|师父|徒弟|上司|下属|上下级|宿敌|对手|敌对|死敌|搭档|同僚|挚友|恋人|情侣|部下|长辈|晚辈|father|mother|son|daughter|brother|sister|twin|spouse|husband|wife|mentor|apprentice|rival|enemy|boss|subordinate|partner|couple)/i;
const PAREN_KINSHIP_RE = /^(?:之|的)?(?:父|母|兄|弟|姐|妹|子|女|妻|夫|师|徒|部下|下属|上司|对手|宿敌|朋友|挚友|搭档|儿子|女儿|父亲|母亲|哥哥|姐姐|弟弟|妹妹)/u;

const STOP_TOKENS = new Set([
  '人物', '角色', '组织', '成员', '行动', '剧情', '事件', '世界', '地区', '地方', '人们', '自己', '对方', '没有', '已经', '可以', '一个', '同时', '因为', '所以', '但是', '如果', '这个', '那个', '他们', '她们', '我们', '这里', '那里', '目前', '曾经', '一直', '非常', '进行', '具有', '使用', '拥有', '作为', '成为', '以及', '相关', '重要', '主要', '性格', '能力',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'been', 'were', 'they', 'their', 'about', 'into', 'who', 'her', 'his', 'she', 'him', 'character', 'person', 'member',
]);

function stripTitle(name: string): string {
  let s = String(name || '').trim();
  const prev = s;
  s = s.replace(TITLE_PREFIX_RE, '').replace(TITLE_SUFFIX_RE, '').trim();
  return s || prev;
}

function distinctiveTokens(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of texts) {
    const s = String(raw || '').normalize('NFKC').toLowerCase();
    for (const w of s.match(/[a-z0-9]{3,}/g) || []) {
      if (!STOP_TOKENS.has(w)) out.add(w);
    }
    const cjk = s.replace(/[^㐀-鿿]/g, ' ');
    for (const seg of cjk.split(/\s+/)) {
      if (seg.length < 2) continue;
      for (let i = 0; i + 1 < seg.length; i++) {
        const bg = seg.slice(i, i + 2);
        if (!STOP_TOKENS.has(bg) && !/[的了着是就也都么吧吗啊呢那这把被还在又与和及或在]/u.test(bg)) {
          out.add(bg);
        }
      }
    }
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DIRECT_ALIAS_CUE = '(?:原名|本名|真名|全名|全称|代号|简称|又称|亦称|别名|外号|绰号|昵称|人称|俗称|化名|实名|real\\s+name|true\\s+name|full\\s+name|codename|code\\s+name|alias|a\\.k\\.a\\.|aka|known\\s+as|nicknamed)';
const NAME_CHAR_RE = /[A-Za-z0-9\u4e00-\u9fff·・]/;
const AFFILIATION_PREFIX_RE = /(?:加入|隶属|属于|出身于?|来自|位于|进入|离开|前往|效力于|任职于|就读于|归属|脱离|投奔|担任|身为|成为|前往|来到|的)\s*$/u;
const OTHER_SUBJECT_PREFIX_RE = /(?:父亲|母亲|爸爸|妈妈|哥哥|姐姐|弟弟|妹妹|儿子|女儿|丈夫|妻子|配偶|兄长|长兄|胞妹|胞弟|义兄|义妹|养父|养母|祖父|祖母|外祖父|外祖母|师父|师傅|徒弟|搭档|同伴|同僚|挚友|好友|上司|下属|首领|敌人|宿敌|对手|其父|其母|其兄|其姐|其弟|其妹|之父|之母|之子|之女)\s*$/u;
const CLAUSE_LEAD_RE = /(?:^|[\r\n。！？!?；;：:（(「『“"'\-•·\s]|(?:原名|本名|真名|全名|全称|代号|简称|又称|亦称|别名|外号|绰号|昵称|人称|俗称|化名|实名)[是为:：\s「『“"']{0,4})$/i;

function isNameBoundary(str: string, start: number, end: number): boolean {
  const prev = start > 0 ? str[start - 1] : '';
  const next = end < str.length ? str[end] : '';
  if (prev && NAME_CHAR_RE.test(prev)) return false;
  if (next && NAME_CHAR_RE.test(next)) return false;
  return true;
}

function isSlashMultiList(sent: string, name: string): boolean {
  // Reject multi-character slash enumerations like "本名：甲/乙/丙" (3+ slash-separated items)
  const slashRun = sent.match(/(?:原名|本名|真名|全名|全称)[是为:：\s]{0,4}([^，,。！？!?；;]+)/i);
  if (!slashRun) return false;
  const listPart = slashRun[1];
  return listPart.includes(name) && /[/／]/.test(listPart);
}

function findSubjectBioAliasQuote(subjectName: string, subjectDescs: string[], aliasName: string): string | undefined {
  const escAlias = escapeRegExp(aliasName);
  const cueRe = new RegExp(`(?:^|[，,；;。\\s])(${DIRECT_ALIAS_CUE})[是为:：\\s「『“"']{0,4}(${escAlias})`, 'ig');
  for (const desc of subjectDescs) {
    if (!desc || !desc.includes(aliasName)) continue;
    const sentences = desc.split(/[\r\n。！？!?；;]+/);
    for (const rawSent of sentences) {
      const s = rawSent.trim();
      if (!s || !s.includes(aliasName) || isSlashMultiList(s, aliasName)) continue;
      cueRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = cueRe.exec(s)) !== null) {
        const aliasStart = m.index + m[0].length - m[2].length;
        const aliasEnd = aliasStart + m[2].length;
        // Right boundary must be a non-name character (blocks "代号黑女皇" matching "黑");
        // left side is already bounded by the alias cue word (e.g. "代号陈").
        if (aliasEnd < s.length && NAME_CHAR_RE.test(s[aliasEnd])) continue;
        // Reject if followed by slash-enumeration of multiple distinct characters after 本名
        const after = s.slice(aliasEnd);
        if (/^\s*[/／]\s*[^，,。！？!?；;\s]+/.test(after) && /^(?:原名|本名|真名|全名|全称)$/i.test(m[1])) continue;
        const beforeCue = s.slice(0, m.index).trim();
        if (OTHER_SUBJECT_PREFIX_RE.test(beforeCue)) continue;
        return `${subjectName}：${s}`.slice(0, 120);
      }
    }
  }
  return undefined;
}

function matchStrictBridge(sent: string, aName: string, bName: string): boolean {
  const escA = escapeRegExp(aName), escB = escapeRegExp(bName);
  const re = new RegExp(`(${escA})([\\s,，、的（(]{0,4})(${DIRECT_ALIAS_CUE})[是为:：\\s「『“"'（(]{0,6}(${escB})`, 'ig');
  let m: RegExpExecArray | null;
  while ((m = re.exec(sent)) !== null) {
    const aStart = m.index;
    const aEnd = aStart + m[1].length;
    const bStart = m.index + m[0].length - m[4].length;
    const bEnd = bStart + m[4].length;
    // Left boundary of A: allow a leading cue word right before A (e.g. "本名拉普兰德·萨卢佐，代号拉普兰德"),
    // reject A embedded inside another word or preceded by an affiliation/origin verb ("加入罗德岛，代号崖心").
    const beforeA = sent.slice(0, aStart);
    const prevA = aStart > 0 ? sent[aStart - 1] : '';
    const prevIsCue = /(?:原名|本名|真名|全名|全称|代号|简称|又称|亦称|别名|外号|绰号|昵称|人称|俗称|化名|实名)[是为:：\s「『“"']{0,3}$/i.test(beforeA);
    if (prevA && NAME_CHAR_RE.test(prevA) && !prevIsCue) continue;
    // Right boundary of A must not attach to another name character (blocks "拉菲艾拉·席尔瓦" matching "席尔瓦" or "切利尼娜" inside "切利尼娜·德克萨斯")
    if (aEnd < sent.length && NAME_CHAR_RE.test(sent[aEnd]) && m[2].length === 0 && !/^(?:原名|本名|真名|全名|全称|代号|简称|又称|亦称|别名|外号|绰号|昵称|人称|俗称|化名|实名)/i.test(sent.slice(aEnd))) {
      continue;
    }
    // Right boundary of B must be a clean non-name boundary (blocks "代号黑女皇" matching "黑")
    if (bEnd < sent.length && NAME_CHAR_RE.test(sent[bEnd])) continue;
    if (AFFILIATION_PREFIX_RE.test(beforeA)) continue;
    if (OTHER_SUBJECT_PREFIX_RE.test(beforeA)) continue;
    // If there is a comma/pause between A and the cue ("A，代号B"), A must sit at clause start or right after a cue word
    if (/[,，]/.test(m[2]) && !CLAUSE_LEAD_RE.test(beforeA)) continue;
    // Reject slash-list under 本名
    if (isSlashMultiList(sent, aName) || isSlashMultiList(sent, bName)) continue;
    return true;
  }
  return false;
}

function matchStrictParen(sent: string, aName: string, bName: string): boolean {
  const escA = escapeRegExp(aName), escB = escapeRegExp(bName);
  const parenRe = new RegExp(`(${escA})\\s*[（(]\\s*([^）)]{1,40})\\s*[）)]`, 'ig');
  const exactInnerCueRe = new RegExp(`^(?:(?:${DIRECT_ALIAS_CUE}|即|也就是)[是为:：\\s「『“"']{0,4})?${escB}$`, 'i');
  let m: RegExpExecArray | null;
  while ((m = parenRe.exec(sent)) !== null) {
    const aStart = m.index;
    const prevA = aStart > 0 ? sent[aStart - 1] : '';
    const beforeA = sent.slice(0, aStart);
    const prevIsCue = /(?:初代|二代|圣女|原名|本名|真名|全名|全称|代号|简称)[是为:：\s「『“"']{0,3}$/i.test(beforeA);
    if (prevA && NAME_CHAR_RE.test(prevA) && !prevIsCue) continue;
    const inner = m[2].trim().replace(/^[「『“"'《]+|[」』”"'》]+$/g, '').trim();
    if (!inner || PAREN_KINSHIP_RE.test(inner)) continue;
    if (normalizeName(inner) === normalizeName(bName) || exactInnerCueRe.test(inner)) {
      return true;
    }
  }
  return false;
}

function findExplicitAliasQuote(texts: string[], aName: string, bName: string): string | undefined {
  for (const raw of texts) {
    if (!raw || !raw.includes(aName) || !raw.includes(bName)) continue;
    const sentences = raw.split(/[\r\n。！？!?；;]+/);
    for (const sent of sentences) {
      const s = sent.trim();
      if (!s || !s.includes(aName) || !s.includes(bName)) continue;
      if (matchStrictParen(s, aName, bName) || matchStrictParen(s, bName, aName)) {
        return s.slice(0, 120);
      }
      if (matchStrictBridge(s, aName, bName) || matchStrictBridge(s, bName, aName)) {
        return s.slice(0, 120);
      }
    }
  }
  return undefined;
}

function isNameContained(shorter: string, longer: string): boolean {
  const ns = normalizeName(shorter), nl = normalizeName(longer);
  if (!ns || !nl || ns === nl || ns.length >= nl.length) return false;
  const hasCjk = /[㐀-鿿]/.test(ns);
  if (hasCjk) {
    if (ns.length === 1) return nl.startsWith(ns) || nl.endsWith(ns);
    return nl.includes(ns);
  }
  if (ns.length < 3) return false;
  return nl.includes(ns);
}

interface PersonProfile {
  name: string;
  norm: string;
  descriptions: string[];
  descJoined: string;
  hasPersonItem: boolean;
  unitHashes: Set<string>;
  entryIds: Set<string>;
  neighbors: Map<string, { name: string; bonds: string[] }>;
  directBonds: Map<string, string[]>;
  mentions: number;
}

/**
 * 0-cost local duplicate person candidate scanner.
 * Layer 1 strictly scans `person` entities only; never auto-merges silently.
 */
export function findDuplicatePersonCandidates(
  units: readonly Unit[],
  cache: Cache,
  config?: AliasMergeConfig,
): DuplicateScanResult {
  const normalized = normalizeAliasConfig(config);
  const sourceAuto = computeSourceAutoAliases(units, cache, normalized);
  const normalizedEff = sourceAuto.effectiveConfig;
  const unitByHash = new Map<string, Unit>(units.map((u) => [u.hash, u]));
  const profiles = new Map<string, PersonProfile>();
  const nonPersonNames = new Set<string>();

  const canonPerson = (raw: string) => resolveCanonicalName(normalizedEff, 'person', raw);

  const ensureProfile = (rawName: string): PersonProfile | null => {
    const name = canonPerson(rawName).trim();
    const norm = normalizeName(name);
    if (!name || !norm) return null;
    let p = profiles.get(norm);
    if (!p) {
      p = {
        name,
        norm,
        descriptions: [],
        descJoined: '',
        hasPersonItem: false,
        unitHashes: new Set(),
        entryIds: new Set(),
        neighbors: new Map(),
        directBonds: new Map(),
        mentions: 0,
      };
      profiles.set(norm, p);
    }
    return p;
  };

  for (const u of units) {
    const b = cache[u.hash];
    if (!b || b.omitted || b.deleted) continue;
    const entryKeys = u.refs.map((ref) => `${ref.book}#${ref.uid}`);
    for (const r of b.items) {
      if (r.exclude) continue;
      if (r.kind === 'org' || r.kind === 'place') {
        const nk = normalizeName(r.name);
        if (nk) nonPersonNames.add(nk);
      } else if (r.kind === 'person') {
        const p = ensureProfile(r.name);
        if (!p) continue;
        p.hasPersonItem = true;
        p.mentions += 2;
        if (r.text?.trim() && !p.descriptions.includes(r.text.trim())) p.descriptions.push(r.text.trim());
        p.unitHashes.add(u.hash);
        for (const ek of entryKeys) p.entryIds.add(ek);
      } else if (r.kind === 'relation' && r.people.length === 2) {
        const pa = ensureProfile(r.people[0]);
        const pb = ensureProfile(r.people[1]);
        if (!pa || !pb || pa.norm === pb.norm) continue;
        pa.mentions++;
        pb.mentions++;
        pa.unitHashes.add(u.hash);
        pb.unitHashes.add(u.hash);
        for (const ek of entryKeys) { pa.entryIds.add(ek); pb.entryIds.add(ek); }
        const bond = (r.text || '').trim();
        const addEdge = (src: PersonProfile, dst: PersonProfile) => {
          let edge = src.neighbors.get(dst.norm);
          if (!edge) { edge = { name: dst.name, bonds: [] }; src.neighbors.set(dst.norm, edge); }
          if (bond && !edge.bonds.includes(bond)) edge.bonds.push(bond);
          const db = src.directBonds.get(dst.norm) || [];
          if (bond && !db.includes(bond)) db.push(bond);
          src.directBonds.set(dst.norm, db);
        };
        addEdge(pa, pb);
        addEdge(pb, pa);
      } else if (r.kind === 'history') {
        for (const who of r.people || []) {
          const p = ensureProfile(who);
          if (!p) continue;
          p.mentions++;
          p.unitHashes.add(u.hash);
          for (const ek of entryKeys) p.entryIds.add(ek);
        }
      }
    }
  }

  // Exclude entities that are exclusively registered as org/place (referenced inside a relation's people[] by mistake).
  for (const [norm, p] of [...profiles]) {
    if (!p.hasPersonItem && nonPersonNames.has(norm)) {
      profiles.delete(norm);
    } else {
      p.descJoined = p.descriptions.join('\n');
    }
  }

  const allProfiles = [...profiles.values()];
  const directRelations: Record<string, string> = {};
  for (let i = 0; i < allProfiles.length; i++) {
    const a = allProfiles[i];
    for (const [bNorm, bonds] of a.directBonds) {
      const b = profiles.get(bNorm);
      if (!b || a.norm >= b.norm) continue;
      const allBonds = [...new Set([...bonds, ...(b.directBonds.get(a.norm) || [])])].filter(Boolean);
      directRelations[pairNormKey('person', a.name, b.name)] = allBonds.join('；') || '直接关系';
    }
  }
  const persons: PersonSummary[] = allProfiles
    .map((p) => {
      const neighbors = [...p.neighbors.entries()]
        .filter(([nNorm]) => profiles.has(nNorm))
        .sort((x, y) => y[1].bonds.length - x[1].bonds.length || (profiles.get(y[0])?.mentions || 0) - (profiles.get(x[0])?.mentions || 0))
        .slice(0, 5)
        .map(([, info]) => info.name);
      return {
        name: p.name,
        mentions: p.mentions,
        description: p.descriptions[0] || '',
        relations: p.neighbors.size,
        neighbors,
      };
    })
    .sort((a, b) => b.mentions - a.mentions || b.relations - a.relations || a.name.localeCompare(b.name, 'zh'));

  const dismissedSet = new Set(
    normalized.dismissed.filter((d) => d.kind === 'person').map((d) => pairNormKey('person', d.a, d.b)),
  );
  const identityLinkSet = new Set(
    (normalizedEff.identityLinks || []).map((l) => personPairKey(l.a, l.b)),
  );
  const tokenCache = new Map<string, Set<string>>();
  const tokensOf = (p: PersonProfile) => {
    let set = tokenCache.get(p.norm);
    if (!set) { set = distinctiveTokens(p.descriptions); tokenCache.set(p.norm, set); }
    return set;
  };
  const strippedByNorm = new Map<string, { stripped: string; normStripped: string }>();
  for (const p of allProfiles) {
    const stripped = stripTitle(p.name);
    strippedByNorm.set(p.norm, { stripped, normStripped: normalizeName(stripped) });
  }

  const candidates: AliasCandidate[] = [];
  for (let i = 0; i < allProfiles.length; i++) {
    const a = allProfiles[i];
    if (isUnsafePackAlias(a.name)) continue;
    const sA = strippedByNorm.get(a.norm)!;
    for (let j = i + 1; j < allProfiles.length; j++) {
      const b = allProfiles[j];
      if (isUnsafePackAlias(b.name)) continue;
      const pairKey = pairNormKey('person', a.name, b.name);
      if (dismissedSet.has(pairKey) || identityLinkSet.has(pairKey)) continue;
      const sourceConflict = sourceAuto.unmergedPersonPairs.get(pairKey);

      const sB = strippedByNorm.get(b.norm)!;
      const titleVariant = Boolean(sA.normStripped && sA.normStripped === sB.normStripped && a.norm !== b.norm);
      const contained = !titleVariant && (
        isNameContained(a.name, b.name) ||
        isNameContained(b.name, a.name) ||
        ((sA.stripped !== a.name || sB.stripped !== b.name) && (isNameContained(sA.stripped, sB.stripped) || isNameContained(sB.stripped, sA.stripped)))
      );

      // Cheap pre-checks before any regex compilation:
      // Only inspect text quotes when one bio mentions the other's name, or they share a unit/entry or name link.
      let sharedUnitHit = false;
      const smallU = a.unitHashes.size <= b.unitHashes.size ? a.unitHashes : b.unitHashes;
      const bigU = smallU === a.unitHashes ? b.unitHashes : a.unitHashes;
      for (const h of smallU) {
        if (bigU.has(h)) { sharedUnitHit = true; break; }
      }
      const descMentions = a.descJoined.includes(b.name) || b.descJoined.includes(a.name);

      if (!titleVariant && !contained && !sharedUnitHit && !descMentions && !sourceConflict) continue;

      let evidenceQuote: string | undefined;
      if (descMentions) {
        evidenceQuote =
          findSubjectBioAliasQuote(a.name, a.descriptions, b.name) ||
          findSubjectBioAliasQuote(b.name, b.descriptions, a.name);
      }
      if (!evidenceQuote && (descMentions || sharedUnitHit || titleVariant || contained)) {
        const candidateTexts: string[] = [];
        if (a.descJoined.includes(a.name) && a.descJoined.includes(b.name)) candidateTexts.push(...a.descriptions);
        if (b.descJoined.includes(a.name) && b.descJoined.includes(b.name)) candidateTexts.push(...b.descriptions);
        if (sharedUnitHit) {
          for (const h of smallU) {
            if (!bigU.has(h)) continue;
            const body = unitByHash.get(h)?.body;
            if (body && body.includes(a.name) && body.includes(b.name)) candidateTexts.push(body);
          }
        } else if (titleVariant || contained) {
          for (const h of a.unitHashes) {
            const body = unitByHash.get(h)?.body;
            if (body && body.includes(a.name) && body.includes(b.name)) candidateTexts.push(body);
          }
          for (const h of b.unitHashes) {
            if (a.unitHashes.has(h)) continue;
            const body = unitByHash.get(h)?.body;
            if (body && body.includes(a.name) && body.includes(b.name)) candidateTexts.push(body);
          }
        }
        if (candidateTexts.length) {
          evidenceQuote = findExplicitAliasQuote(candidateTexts, a.name, b.name);
        }
      }

      const hasExplicit = Boolean(evidenceQuote);
      if (!hasExplicit && !titleVariant && !contained && !sourceConflict) continue;

      const sharedNeighbors: string[] = [];
      if (a.neighbors.size && b.neighbors.size) {
        for (const [nKey, nInfo] of a.neighbors) {
          if (nKey === b.norm || nKey === a.norm) continue;
          if (b.neighbors.has(nKey)) sharedNeighbors.push(nInfo.name);
        }
      }

      let sameEntry = sharedUnitHit;
      if (!sameEntry && a.entryIds.size && b.entryIds.size) {
        for (const ek of a.entryIds) {
          if (b.entryIds.has(ek)) { sameEntry = true; break; }
        }
      }

      let descOverlapCount = 0;
      if (sameEntry || contained || titleVariant || sharedNeighbors.length > 0 || sourceConflict) {
        const ta = tokensOf(a), tb = tokensOf(b);
        if (ta.size && tb.size) {
          for (const tok of ta) if (tb.has(tok)) descOverlapCount++;
        }
      }

      const directBonds = [
        ...(a.directBonds.get(b.norm) || []),
        ...(b.directBonds.get(a.norm) || []),
      ];
      const directText = [...new Set(directBonds)].join('；');
      const hasDirect = directBonds.length > 0;
      const hasKinship = hasDirect && KINSHIP_OR_DISTINCT_RE.test(directText);

      // Strict anti-false-merge inclusion gate:
      // - NEVER include solely from bare name containment;
      // - NEVER include unrelated-name coworkers who merely share faction colleagues or bio boilerplate
      //   (alien-spelling codenames without local explicit quotes are handled semantically by AI review).
      const passesGate =
        hasExplicit ||
        Boolean(sourceConflict) ||
        (titleVariant && (sharedNeighbors.length >= 1 || sameEntry || descOverlapCount >= 2)) ||
        (contained && (sharedNeighbors.length >= 1 || (sameEntry && descOverlapCount >= 2)));
      if (!passesGate) continue;

      // Suppress weak kinship/distinct-person false positives unless explicit alias evidence or source conflict exists.
      if (hasKinship && !hasExplicit && !sourceConflict && sharedNeighbors.length < 2) continue;

      let score = 0;
      const signals: AliasCandidate['signals'] = [];
      const reasons: string[] = [];

      if (hasExplicit) {
        score += 60;
        signals.push('explicit_alias');
        reasons.push('原文含显式别名/全称表述');
      } else if (sourceConflict) {
        score += 35;
        signals.push('source_alias_conflict');
        reasons.push(sourceConflict.reason);
      }
      if (sharedNeighbors.length > 0) {
        score += Math.min(55, sharedNeighbors.length * 25);
        signals.push('shared_relations');
        reasons.push(`共享 ${sharedNeighbors.length} 位共同关系对象（${sharedNeighbors.slice(0, 4).join('、')}${sharedNeighbors.length > 4 ? ' 等' : ''}）`);
      }
      if (titleVariant) {
        score += 30;
        signals.push('title_variant');
        reasons.push('去除称谓/职务后缀后姓名一致');
      } else if (contained) {
        score += 22;
        signals.push('name_contains');
        reasons.push('名称存在全名与简称包含关系');
      }
      if (sameEntry) {
        score += 15;
        signals.push('same_entry');
        reasons.push('在同一世界书条目中共现');
      }
      if (descOverlapCount >= 2) {
        score += Math.min(20, descOverlapCount * 5);
        signals.push('desc_overlap');
        reasons.push(`简介共享 ${descOverlapCount} 个特征词`);
      }
      if (hasDirect) {
        score -= hasKinship ? 65 : 45;
      }

      // Suggest canonical target (`to`): clean name always beats section-heading annotated suffix,
      // then un-padded full name, longer name, richer desc, higher mentions.
      const dir = preferCanonicalDirection(
        { name: a.name, descLen: a.descriptions[0]?.length || 0, mentions: a.mentions, prof: a },
        { name: b.name, descLen: b.descriptions[0]?.length || 0, mentions: b.mentions, prof: b },
        titleVariant,
      );
      const toProf = dir.to.prof;
      const fromProf = dir.from.prof;
      const quoteOut = evidenceQuote || sourceConflict?.quote;

      candidates.push({
        kind: 'person',
        from: fromProf.name,
        to: toProf.name,
        score,
        signals,
        reasons,
        fromDesc: (fromProf.descriptions[0] || '').slice(0, 120),
        toDesc: (toProf.descriptions[0] || '').slice(0, 120),
        sharedNeighbors: sharedNeighbors.slice(0, 6),
        ...(quoteOut ? { evidenceQuote: quoteOut } : {}),
        ...(hasDirect
          ? {
              directRelationWarning: `原文存在两人独立关系（${(directText || '已建关系').slice(0, 60)}），请核对是否为亲属/不同人物，切勿误合并`,
            }
          : {}),
      });
    }
  }

  candidates.sort(
    (x, y) =>
      Number(!!x.directRelationWarning) - Number(!!y.directRelationWarning) ||
      y.score - x.score ||
      x.to.localeCompare(y.to, 'zh'),
  );
  return { candidates, persons, directRelations };
}
