// Multi-world profile registry and effective card-key derivation for SillyTavern character cards.
// Default ('default') maps verbatim to baseCardKey for 100% backward compatibility with single-world cards.
import { sha256 } from '../../core';
import { accountSettings, type StSettings } from './settings';
import { ctx } from './st';

export const DEFAULT_WORLD_PROFILE_ID = 'default';
export const WORLD_PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const MAX_WORLD_PROFILES_PER_CARD = 32;
export const MAX_WORLD_PROFILE_NAME_LEN = 48;
export const MAX_WORLD_PROFILE_NOTE_LEN = 160;
export const MAX_WORLD_PROFILE_REGISTRY_BYTES = 16 * 1024;

export interface WorldProfileRecord {
  id: string;
  name: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CardWorldProfileRegistry {
  version: 1;
  lastSelectedId?: string;
  profiles: WorldProfileRecord[];
}

export interface ProfileRegistryValidationResult {
  ok: boolean;
  error?: string;
}

const DEFAULT_PROFILE_DISPLAY_NAME = '默认世界观';
const RESERVED_PROFILE_NAMES = new Set(['default', '默认', DEFAULT_PROFILE_DISPLAY_NAME]);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const CONTROL_CHAR_GLOBAL_RE = /[\x00-\x1f\x7f]+/g;

// Aligned 100% with server/canon-memory/sync.mjs `hasCredential` so PG focus.worldProfiles never triggers `credential` rejection.
const CREDENTIAL_CI_RE =
  /(?:\b(?:sk-|xai-)[a-z0-9_-]{16,}|\b(?:gsk_|ghp_)[a-z0-9_-]{16,}|\bxoxb-[a-z0-9-]{6,}|\bbearer\s+[^\s"]{10,}|"(?:api_?key|secret_id|access_token|authorization|proxy_password|password)"\s*:)/i;
const CREDENTIAL_CS_RE =
  /(?:\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

const UTF8_ENCODER = new TextEncoder();

function utf8Bytes(text: string): number {
  return UTF8_ENCODER.encode(text).length;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isSafeMapKey(k: string): boolean {
  return !!k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
}

function normalizeTimestamp(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
}

function extractValidSelectedId(raw: unknown): string | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const val = raw.lastSelectedId;
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === DEFAULT_WORLD_PROFILE_ID) return DEFAULT_WORLD_PROFILE_ID;
  return WORLD_PROFILE_ID_RE.test(trimmed) ? trimmed : undefined;
}

function readHostSettings(): StSettings | null {
  try {
    const c = ctx();
    if (!c || !c.extensionSettings || typeof c.extensionSettings !== 'object') return null;
    return accountSettings(c.extensionSettings);
  } catch {
    return null;
  }
}

/** Normalize any world profile ID; empty/nullish/'default'/invalid values normalize to 'default'. */
export function normalizeWorldProfileId(id: unknown): string {
  if (typeof id !== 'string') return DEFAULT_WORLD_PROFILE_ID;
  const trimmed = id.trim().toLowerCase();
  if (!trimmed || trimmed === DEFAULT_WORLD_PROFILE_ID) return DEFAULT_WORLD_PROFILE_ID;
  return WORLD_PROFILE_ID_RE.test(trimmed) ? trimmed : DEFAULT_WORLD_PROFILE_ID;
}

/** True for 'default' or a valid lowercase world profile ID matching WORLD_PROFILE_ID_RE. */
export function isValidWorldProfileId(id: unknown): id is string {
  return typeof id === 'string' && (id === DEFAULT_WORLD_PROFILE_ID || WORLD_PROFILE_ID_RE.test(id));
}

/**
 * Derive the effective card key for a world profile.
 * Default/omitted profile returns baseCardKey verbatim; custom profiles hash `${baseCardKey}/profile/${norm}`.
 */
export function deriveProfileCardKey(baseCardKey: string, profileId?: string | null): string {
  if (!baseCardKey) return '';
  if (!profileId || profileId === DEFAULT_WORLD_PROFILE_ID) return baseCardKey;
  const norm = normalizeWorldProfileId(profileId);
  if (norm === DEFAULT_WORLD_PROFILE_ID) return baseCardKey;
  return sha256(`${baseCardKey}/profile/${norm}`);
}

/** Generate a deterministic-friendly unique `wp_<12hex>` ID via sha256. */
export function generateWorldProfileId(
  baseCardKey: string,
  name: string,
  existingIds: Iterable<string>,
  now?: number,
): string {
  const taken = new Set<string>([DEFAULT_WORLD_PROFILE_ID]);
  for (const id of existingIds) {
    if (typeof id === 'string') taken.add(id.trim().toLowerCase());
  }
  const ts = typeof now === 'number' && Number.isFinite(now) ? Math.floor(now) : Date.now();
  for (let attempt = 0; attempt < 10000; attempt++) {
    const candidate = `wp_${sha256(`${baseCardKey}|${name}|${ts}|${attempt}`).slice(0, 12)}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `wp_${sha256(`${baseCardKey}|${name}|${ts}|fallback|${taken.size}`).slice(0, 24)}`;
}

/** True if raw text matches any credential pattern rejected by server/canon-memory/sync.mjs. */
export function hasSensitiveCredentialText(raw: string): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  return CREDENTIAL_CI_RE.test(raw) || CREDENTIAL_CS_RE.test(raw);
}

/** Validate user-supplied profile name and optional note against length, uniqueness, control-char, and credential rules. */
export function validateWorldProfileInput(
  name: string,
  note: string | undefined,
  existing: readonly WorldProfileRecord[],
  ignoreId?: string,
): ProfileRegistryValidationResult {
  if (typeof name !== 'string') return { ok: false, error: '档案名称格式无效。' };
  if (CONTROL_CHAR_RE.test(name)) return { ok: false, error: '档案名称不能包含控制字符或换行。' };
  const trimmedName = name.trim();
  if (!trimmedName) return { ok: false, error: '档案名称不能为空。' };
  if (trimmedName.length > MAX_WORLD_PROFILE_NAME_LEN) {
    return { ok: false, error: `档案名称不能超过 ${MAX_WORLD_PROFILE_NAME_LEN} 个字符。` };
  }
  const lowerName = trimmedName.toLowerCase();
  if (RESERVED_PROFILE_NAMES.has(lowerName)) {
    return { ok: false, error: '不能使用保留名称“默认”或“default”。' };
  }
  if (hasSensitiveCredentialText(trimmedName)) {
    return { ok: false, error: '档案名称包含疑似密钥或凭据内容，已拒绝。' };
  }
  const ignore = typeof ignoreId === 'string' ? ignoreId.trim().toLowerCase() : undefined;
  for (const item of existing) {
    if (ignore && item.id.trim().toLowerCase() === ignore) continue;
    if (item.name.trim().toLowerCase() === lowerName) {
      return { ok: false, error: '已存在同名的世界观档案，请换一个名称。' };
    }
  }
  if (note !== undefined) {
    if (typeof note !== 'string') return { ok: false, error: '档案备注格式无效。' };
    if (CONTROL_CHAR_RE.test(note)) return { ok: false, error: '档案备注不能包含控制字符或换行。' };
    const trimmedNote = note.trim();
    if (trimmedNote.length > MAX_WORLD_PROFILE_NOTE_LEN) {
      return { ok: false, error: `档案备注不能超过 ${MAX_WORLD_PROFILE_NOTE_LEN} 个字符。` };
    }
    if (trimmedNote && hasSensitiveCredentialText(trimmedNote)) {
      return { ok: false, error: '档案备注包含疑似密钥或凭据内容，已拒绝。' };
    }
  }
  return { ok: true };
}

/**
 * Strictly sanitize a raw world profile registry with a field allowlist, ID deduplication,
 * credential stripping, count capping, and UTF-8 byte-size capping.
 */
export function sanitizeWorldProfileRegistry(raw: unknown): CardWorldProfileRegistry {
  if (!isPlainRecord(raw)) return { version: 1, profiles: [] };
  const rawProfiles = Array.isArray(raw.profiles) ? raw.profiles : [];
  const byId = new Map<string, WorldProfileRecord>();

  for (const entry of rawProfiles) {
    if (!isPlainRecord(entry)) continue;
    if (typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
    const id = entry.id.trim().toLowerCase();
    if (!id || id === DEFAULT_WORLD_PROFILE_ID || !WORLD_PROFILE_ID_RE.test(id)) continue;
    if (hasSensitiveCredentialText(id) || hasSensitiveCredentialText(entry.name)) continue;

    const cleanName = entry.name
      .replace(CONTROL_CHAR_GLOBAL_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_WORLD_PROFILE_NAME_LEN)
      .trim();
    if (!cleanName || RESERVED_PROFILE_NAMES.has(cleanName.toLowerCase())) continue;
    if (hasSensitiveCredentialText(cleanName)) continue;

    let cleanNote: string | undefined;
    if (typeof entry.note === 'string') {
      if (hasSensitiveCredentialText(entry.note)) continue;
      const trimmedNote = entry.note
        .replace(CONTROL_CHAR_GLOBAL_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_WORLD_PROFILE_NOTE_LEN)
        .trim();
      if (trimmedNote) {
        if (hasSensitiveCredentialText(trimmedNote)) continue;
        cleanNote = trimmedNote;
      }
    }

    let createdAt = normalizeTimestamp(entry.createdAt);
    let updatedAt = normalizeTimestamp(entry.updatedAt);
    if (createdAt === 0 && updatedAt > 0) createdAt = updatedAt;
    if (updatedAt === 0 && createdAt > 0) updatedAt = createdAt;
    if (updatedAt < createdAt) updatedAt = createdAt;

    const rec: WorldProfileRecord =
      cleanNote !== undefined
        ? { id, name: cleanName, note: cleanNote, createdAt, updatedAt }
        : { id, name: cleanName, createdAt, updatedAt };
    if (hasSensitiveCredentialText(JSON.stringify(rec))) continue;

    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, rec);
    } else if (rec.updatedAt > prev.updatedAt) {
      const earliest =
        prev.createdAt > 0 && rec.createdAt > 0
          ? Math.min(prev.createdAt, rec.createdAt)
          : prev.createdAt || rec.createdAt;
      byId.set(id, { ...rec, createdAt: earliest, updatedAt: Math.max(rec.updatedAt, earliest) });
    } else if (rec.createdAt > 0 && (prev.createdAt === 0 || rec.createdAt < prev.createdAt)) {
      byId.set(id, { ...prev, createdAt: rec.createdAt });
    }
  }

  let profiles = [...byId.values()];
  if (profiles.length > MAX_WORLD_PROFILES_PER_CARD) {
    const keepIndices = new Set(
      profiles
        .map((p, idx) => ({ updatedAt: p.updatedAt, idx }))
        .sort((a, b) => b.updatedAt - a.updatedAt || a.idx - b.idx)
        .slice(0, MAX_WORLD_PROFILES_PER_CARD)
        .map((x) => x.idx),
    );
    profiles = profiles.filter((_, idx) => keepIndices.has(idx));
  }

  const rawSelected = extractValidSelectedId(raw);
  const validSelected =
    profiles.length > 0 &&
    rawSelected !== undefined &&
    (rawSelected === DEFAULT_WORLD_PROFILE_ID || profiles.some((p) => p.id === rawSelected))
      ? rawSelected
      : undefined;

  const out: CardWorldProfileRegistry = {
    version: 1,
    ...(validSelected !== undefined ? { lastSelectedId: validSelected } : {}),
    profiles,
  };

  if (utf8Bytes(JSON.stringify(out)) > MAX_WORLD_PROFILE_REGISTRY_BYTES) {
    // Pass 1: shed optional notes from oldest-updated profiles first so profile IDs and names stay intact.
    const byOldest = out.profiles
      .map((p, idx) => ({ p, idx }))
      .sort((a, b) => a.p.updatedAt - b.p.updatedAt || b.idx - a.idx);
    for (const { p } of byOldest) {
      if (p.note !== undefined) {
        delete p.note;
        if (utf8Bytes(JSON.stringify(out)) <= MAX_WORLD_PROFILE_REGISTRY_BYTES) break;
      }
    }
  }

  while (out.profiles.length > 0 && utf8Bytes(JSON.stringify(out)) > MAX_WORLD_PROFILE_REGISTRY_BYTES) {
    // Pass 2 fallback: drop oldest non-selected profile until within byte budget.
    let dropIdx = out.profiles.length - 1;
    if (out.lastSelectedId && out.profiles[dropIdx].id === out.lastSelectedId && out.profiles.length > 1) {
      dropIdx = out.profiles.length - 2;
    }
    out.profiles.splice(dropIdx, 1);
    if (
      out.lastSelectedId &&
      out.lastSelectedId !== DEFAULT_WORLD_PROFILE_ID &&
      !out.profiles.some((p) => p.id === out.lastSelectedId)
    ) {
      delete out.lastSelectedId;
    }
  }

  if (out.profiles.length === 0) {
    delete out.lastSelectedId;
  }

  return out;
}

/**
 * Union-merge local and remote world profile registries by immutable `profile.id`.
 * Never silently drops unpushed local profiles or unseen remote profiles; shared IDs resolve
 * by newer `updatedAt` (tie-break: local wins) with the earliest valid `createdAt`.
 */
export function mergeWorldProfileRegistries(localRaw: unknown, remoteRaw: unknown): CardWorldProfileRegistry {
  const local = sanitizeWorldProfileRegistry(localRaw);
  const remote = sanitizeWorldProfileRegistry(remoteRaw);
  const merged = new Map<string, WorldProfileRecord>();

  for (const l of local.profiles) {
    merged.set(l.id, { ...l });
  }
  for (const r of remote.profiles) {
    const l = merged.get(r.id);
    if (!l) {
      merged.set(r.id, { ...r });
      continue;
    }
    const createdAt =
      l.createdAt > 0 && r.createdAt > 0 ? Math.min(l.createdAt, r.createdAt) : l.createdAt || r.createdAt;
    const winner = r.updatedAt > l.updatedAt ? r : l;
    const updatedAt = Math.max(l.updatedAt, r.updatedAt, createdAt);
    merged.set(
      winner.id,
      winner.note !== undefined
        ? { id: winner.id, name: winner.name, note: winner.note, createdAt, updatedAt }
        : { id: winner.id, name: winner.name, createdAt, updatedAt },
    );
  }

  const profiles = [...merged.values()];
  const ids = new Set(profiles.map((p) => p.id));
  const localSelected = extractValidSelectedId(localRaw);
  const remoteSelected = extractValidSelectedId(remoteRaw);
  const isValidSelection = (sel: string | undefined): sel is string =>
    sel !== undefined && (sel === DEFAULT_WORLD_PROFILE_ID || ids.has(sel));

  let lastSelectedId: string | undefined;
  if (profiles.length > 0) {
    if (isValidSelection(localSelected)) lastSelectedId = localSelected;
    else if (isValidSelection(remoteSelected)) lastSelectedId = remoteSelected;
  }

  return sanitizeWorldProfileRegistry({
    version: 1,
    ...(lastSelectedId !== undefined ? { lastSelectedId } : {}),
    profiles,
  });
}

/** Return a sanitized copy safe for PG `focus.worldProfiles`, or `undefined` when no custom profiles exist. */
export function serializeRegistryForFocusSync(registry: CardWorldProfileRegistry): CardWorldProfileRegistry | undefined {
  const out = sanitizeWorldProfileRegistry(registry);
  if (out.profiles.length === 0) return undefined;
  const raw = JSON.stringify(out);
  if (utf8Bytes(raw) > MAX_WORLD_PROFILE_REGISTRY_BYTES) return undefined;
  if (hasSensitiveCredentialText(raw)) return undefined;
  return out;
}

/** Read the sanitized world profile registry for a base card key from an explicit map or host settings. */
export function getCardProfileRegistry(
  baseCardKey: string,
  allRegistries?: Record<string, CardWorldProfileRegistry>,
): CardWorldProfileRegistry {
  if (!isSafeMapKey(baseCardKey)) return { version: 1, profiles: [] };
  const source = allRegistries !== undefined ? allRegistries : readHostSettings()?.worldProfiles;
  const raw = source && Object.hasOwn(source, baseCardKey) ? source[baseCardKey] : undefined;
  return sanitizeWorldProfileRegistry(raw);
}

/** List selectable profiles for a card, always starting with the built-in default profile. */
export function listCardProfiles(
  baseCardKey: string,
  allRegistries?: Record<string, CardWorldProfileRegistry>,
): { id: string; name: string; note?: string; isDefault: boolean; updatedAt?: number }[] {
  const reg = getCardProfileRegistry(baseCardKey, allRegistries);
  return [
    { id: DEFAULT_WORLD_PROFILE_ID, name: DEFAULT_PROFILE_DISPLAY_NAME, isDefault: true },
    ...reg.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.note !== undefined ? { note: p.note } : {}),
      isDefault: false,
      updatedAt: p.updatedAt,
    })),
  ];
}

/**
 * Resolve the active world profile ID for the current card/chat.
 * Bound chats strictly honor their own `boundCampaign.worldProfileId` (or 'default' if omitted)
 * and NEVER fall back to `lastSelectedId`.
 */
export function resolveActiveProfileId(opts: {
  baseCardKey: string;
  boundCampaign?: { storageVersion?: number; worldProfileId?: string } | null;
  registries?: Record<string, CardWorldProfileRegistry>;
  explicitProfileId?: string | null;
}): string {
  if (typeof opts.explicitProfileId === 'string') {
    const trimmed = opts.explicitProfileId.trim().toLowerCase();
    if (trimmed && isValidWorldProfileId(trimmed)) {
      return normalizeWorldProfileId(trimmed);
    }
  }
  if (opts.boundCampaign && typeof opts.boundCampaign.storageVersion === 'number' && opts.boundCampaign.storageVersion > 0) {
    return normalizeWorldProfileId(opts.boundCampaign.worldProfileId);
  }
  const reg = getCardProfileRegistry(opts.baseCardKey, opts.registries);
  if (
    reg.lastSelectedId &&
    reg.lastSelectedId !== DEFAULT_WORLD_PROFILE_ID &&
    reg.profiles.some((p) => p.id === reg.lastSelectedId)
  ) {
    return reg.lastSelectedId;
  }
  return DEFAULT_WORLD_PROFILE_ID;
}

/** Resolve a display label for a profile ID, flagging unknown IDs (e.g. synced from another device). */
export function formatProfileLabel(
  baseCardKey: string,
  profileId: string | undefined,
  registries?: Record<string, CardWorldProfileRegistry>,
): { name: string; missingFromRegistry: boolean; isDefault: boolean } {
  const id = normalizeWorldProfileId(profileId);
  if (id === DEFAULT_WORLD_PROFILE_ID) {
    return { name: DEFAULT_PROFILE_DISPLAY_NAME, missingFromRegistry: false, isDefault: true };
  }
  const reg = getCardProfileRegistry(baseCardKey, registries);
  const found = reg.profiles.find((p) => p.id === id);
  if (found) {
    return { name: found.name, missingFromRegistry: false, isDefault: false };
  }
  return { name: `世界观档案 (${id.slice(0, 8)})`, missingFromRegistry: true, isDefault: false };
}

/** Purely create a new profile in a registry without mutating the input registry. */
export function createProfileInRegistry(
  registry: CardWorldProfileRegistry,
  baseCardKey: string,
  input: { name: string; note?: string; id?: string; now?: number },
): { ok: true; registry: CardWorldProfileRegistry; profile: WorldProfileRecord } | { ok: false; error: string } {
  const current = sanitizeWorldProfileRegistry(registry);
  if (current.profiles.length >= MAX_WORLD_PROFILES_PER_CARD) {
    return { ok: false, error: `每张角色卡最多只能创建 ${MAX_WORLD_PROFILES_PER_CARD} 个世界观档案。` };
  }
  const check = validateWorldProfileInput(input.name, input.note, current.profiles);
  if (!check.ok) return { ok: false, error: check.error || '档案信息无效。' };

  const existingIds = new Set(current.profiles.map((p) => p.id));
  let id: string;
  if (input.id !== undefined) {
    const candidate = typeof input.id === 'string' ? input.id.trim().toLowerCase() : '';
    if (!candidate || candidate === DEFAULT_WORLD_PROFILE_ID || !WORLD_PROFILE_ID_RE.test(candidate) || hasSensitiveCredentialText(candidate)) {
      return { ok: false, error: '档案标识格式无效，且不能为 default。' };
    }
    if (existingIds.has(candidate)) {
      return { ok: false, error: '该世界观档案标识已存在。' };
    }
    id = candidate;
  } else {
    id = generateWorldProfileId(baseCardKey, input.name.trim(), existingIds, input.now);
  }

  const ts = typeof input.now === 'number' && Number.isFinite(input.now) && input.now >= 0 ? Math.floor(input.now) : Date.now();
  const trimmedName = input.name.trim();
  const trimmedNote = typeof input.note === 'string' ? input.note.trim() : '';
  const profile: WorldProfileRecord = trimmedNote
    ? { id, name: trimmedName, note: trimmedNote, createdAt: ts, updatedAt: ts }
    : { id, name: trimmedName, createdAt: ts, updatedAt: ts };

  const nextCandidate: CardWorldProfileRegistry = {
    version: 1,
    ...(current.lastSelectedId !== undefined ? { lastSelectedId: current.lastSelectedId } : {}),
    profiles: [...current.profiles, profile],
  };
  if (utf8Bytes(JSON.stringify(nextCandidate)) > MAX_WORLD_PROFILE_REGISTRY_BYTES) {
    return { ok: false, error: '世界观档案总大小超过上限，请精简备注或删除不再使用的档案。' };
  }
  const next = sanitizeWorldProfileRegistry(nextCandidate);
  const saved = next.profiles.find((p) => p.id === id);
  if (!saved) return { ok: false, error: '档案内容未通过安全校验。' };
  return { ok: true, registry: next, profile: saved };
}

/** Purely rename/update a profile while preserving its immutable `id` and `createdAt`. */
export function renameProfileInRegistry(
  registry: CardWorldProfileRegistry,
  id: string,
  input: { name: string; note?: string; now?: number },
): { ok: true; registry: CardWorldProfileRegistry; profile: WorldProfileRecord } | { ok: false; error: string } {
  const targetId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!targetId || targetId === DEFAULT_WORLD_PROFILE_ID) {
    return { ok: false, error: '默认世界观档案不能重命名。' };
  }
  const current = sanitizeWorldProfileRegistry(registry);
  const idx = current.profiles.findIndex((p) => p.id === targetId);
  if (idx === -1) return { ok: false, error: '未找到指定的世界观档案。' };

  const existing = current.profiles[idx];
  const rawNote = input.note !== undefined ? input.note : existing.note;
  const check = validateWorldProfileInput(input.name, rawNote, current.profiles, targetId);
  if (!check.ok) return { ok: false, error: check.error || '档案信息无效。' };

  const now = typeof input.now === 'number' && Number.isFinite(input.now) && input.now >= 0 ? Math.floor(input.now) : Date.now();
  const updatedAt = Math.max(now, existing.createdAt);
  const trimmedName = input.name.trim();
  const trimmedNote = typeof rawNote === 'string' ? rawNote.trim() : '';
  const updated: WorldProfileRecord = trimmedNote
    ? { id: existing.id, name: trimmedName, note: trimmedNote, createdAt: existing.createdAt, updatedAt }
    : { id: existing.id, name: trimmedName, createdAt: existing.createdAt, updatedAt };

  const nextCandidate: CardWorldProfileRegistry = {
    version: 1,
    ...(current.lastSelectedId !== undefined ? { lastSelectedId: current.lastSelectedId } : {}),
    profiles: current.profiles.map((p, i) => (i === idx ? updated : p)),
  };
  if (utf8Bytes(JSON.stringify(nextCandidate)) > MAX_WORLD_PROFILE_REGISTRY_BYTES) {
    return { ok: false, error: '世界观档案总大小超过上限，请精简备注后重试。' };
  }
  const next = sanitizeWorldProfileRegistry(nextCandidate);
  const saved = next.profiles.find((p) => p.id === existing.id);
  if (!saved) return { ok: false, error: '档案内容未通过安全校验。' };
  return { ok: true, registry: next, profile: saved };
}

/** Purely remove a custom profile, blocking default, currently bound chats, and profiles with active jobs. */
export function removeProfileFromRegistry(
  registry: CardWorldProfileRegistry,
  id: string,
  opts?: { boundProfileId?: string; hasActiveJob?: boolean },
): { ok: true; registry: CardWorldProfileRegistry } | { ok: false; error: string } {
  const targetId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!targetId || targetId === DEFAULT_WORLD_PROFILE_ID) {
    return { ok: false, error: '默认世界观档案不能删除。' };
  }
  if (opts?.boundProfileId && normalizeWorldProfileId(opts.boundProfileId) === targetId) {
    return { ok: false, error: '当前对话已绑定此世界观档案，不能删除。' };
  }
  if (opts?.hasActiveJob === true) {
    return { ok: false, error: '该世界观档案存在正在进行的解析任务，请等待或停止后再删除。' };
  }
  const current = sanitizeWorldProfileRegistry(registry);
  if (!current.profiles.some((p) => p.id === targetId)) {
    return { ok: false, error: '未找到指定的世界观档案。' };
  }
  const nextProfiles = current.profiles.filter((p) => p.id !== targetId);
  const nextSelected = current.lastSelectedId === targetId ? undefined : current.lastSelectedId;
  const next = sanitizeWorldProfileRegistry({
    version: 1,
    ...(nextSelected !== undefined ? { lastSelectedId: nextSelected } : {}),
    profiles: nextProfiles,
  });
  return { ok: true, registry: next };
}

/** Adopt an unregistered `campaign.worldProfileId` (e.g. from another device) back into the registry without changing its ID. */
export function registerMissingProfileInRegistry(
  registry: CardWorldProfileRegistry,
  id: string,
  name: string,
  now?: number,
): { ok: true; registry: CardWorldProfileRegistry; profile: WorldProfileRecord } | { ok: false; error: string } {
  const targetId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!targetId || targetId === DEFAULT_WORLD_PROFILE_ID || !WORLD_PROFILE_ID_RE.test(targetId) || hasSensitiveCredentialText(targetId)) {
    return { ok: false, error: '档案标识无效，无法补录。' };
  }
  const current = sanitizeWorldProfileRegistry(registry);
  if (current.profiles.some((p) => p.id === targetId)) {
    return { ok: false, error: '该世界观档案已在列表中。' };
  }
  return createProfileInRegistry(current, '', { id: targetId, name, now });
}

/** Persist a card's world profile registry to ST extension settings (deleting empty registries cleanly). */
export function saveCardProfileRegistry(baseCardKey: string, registry: CardWorldProfileRegistry): void {
  if (!isSafeMapKey(baseCardKey)) return;
  const c = ctx();
  if (!c || !c.extensionSettings || typeof c.extensionSettings !== 'object') return;
  const s = accountSettings(c.extensionSettings);
  const sanitized = sanitizeWorldProfileRegistry(registry);
  const previous = s.worldProfiles;
  const nextMap: Record<string, CardWorldProfileRegistry> = previous ? { ...previous } : {};
  if (sanitized.profiles.length === 0) {
    delete nextMap[baseCardKey];
  } else {
    nextMap[baseCardKey] = sanitized;
  }
  if (Object.keys(nextMap).length === 0) {
    delete s.worldProfiles;
  } else {
    s.worldProfiles = nextMap;
  }
  try {
    c.saveSettingsDebounced?.();
  } catch (e) {
    if (previous === undefined) delete s.worldProfiles;
    else s.worldProfiles = previous;
    throw e;
  }
}

/**
 * Update `lastSelectedId` for a card only when it has custom profiles or when clearing back to 'default'.
 * Single-world cards with no custom profiles store nothing.
 */
export function setLastSelectedProfile(baseCardKey: string, profileId: string): void {
  if (!isSafeMapKey(baseCardKey)) return;
  const norm = normalizeWorldProfileId(profileId);
  const s = readHostSettings();
  if (!s) return;
  const hasStoredEntry = !!(s.worldProfiles && Object.hasOwn(s.worldProfiles, baseCardKey));
  const reg = getCardProfileRegistry(baseCardKey, s.worldProfiles);

  if (reg.profiles.length === 0) {
    if (norm === DEFAULT_WORLD_PROFILE_ID && hasStoredEntry) {
      saveCardProfileRegistry(baseCardKey, { version: 1, profiles: [] });
    }
    return;
  }

  if (norm === DEFAULT_WORLD_PROFILE_ID) {
    if (reg.lastSelectedId === DEFAULT_WORLD_PROFILE_ID) return;
    saveCardProfileRegistry(baseCardKey, { ...reg, lastSelectedId: DEFAULT_WORLD_PROFILE_ID });
    return;
  }

  if (!reg.profiles.some((p) => p.id === norm)) return;
  if (reg.lastSelectedId === norm) return;
  saveCardProfileRegistry(baseCardKey, { ...reg, lastSelectedId: norm });
}
