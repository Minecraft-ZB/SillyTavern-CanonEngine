// Pure, deterministic M19 worldbook baseline snapshot, 0-cost drift diff, swap guard,
// safe restore planner, and zero-hardcoding multi-world hint detector.
// Zero DOM, zero eval, zero Math.random(), zero host imports, zero franchise hardcoding.

import { sha256 } from '../domain/util';

// -------------------------------------------------------------------------------------------------
// Types

export interface WorldbookRawEntryInput {
  book: string;
  uid: string | number;
  title: string;
  keys?: string[];
  content: string;
  enabled: boolean;
  unitHashes?: string[];
}

export interface WorldbookBaselineEntry {
  book: string;
  uid: string;
  title: string;
  enabled: boolean;
  contentHash: string;
  unitHashes?: string[];
}

export interface WorldbookBaseline {
  version: 1;
  capturedAt: number;
  profileId: string;
  books: string[];
  includeDisabled: boolean;
  extractInitVar: boolean;
  ejsIncludeReferenced?: boolean;
  entries: WorldbookBaselineEntry[];
  unitHashes: string[];
}

export interface WorldbookDiffItem {
  key: string; // `${book}\0${uid}`
  book: string;
  uid: string;
  title: string;
  base?: WorldbookBaselineEntry;
  current?: WorldbookBaselineEntry;
}

export interface WorldbookDiff {
  hasBaseline: boolean;
  baselineActiveCount: number;
  currentActiveCount: number;
  addedOrEnabled: WorldbookDiffItem[];
  modified: WorldbookDiffItem[];
  disabledOrRemoved: WorldbookDiffItem[];
  unchanged: WorldbookDiffItem[];
  stillDisabledCount: number;
  missingBooks: string[];
  unreadableBooks: string[];
  changeCount: number;
  changeRatio: number;
  replacedRatio: number;
  suspectedWorldSwap: boolean;
  staleUnitHashes: string[];
}

export interface BaselineRestoreBookPlan {
  book: string;
  changes: Map<string, boolean>; // uid -> wantDisable (false = restore ON, true = turn foreign OFF)
  enableCount: number;
  disableCount: number;
  keptDisabledCount: number;
  skippedUnrecordedCount: number;
}

export interface BaselineRestorePlan {
  editableBooks: BaselineRestoreBookPlan[];
  uneditableBooks: { book: string; changeCount: number }[];
  missingBooks: string[];
  totalEnable: number;
  totalDisable: number;
  totalKeptDisabled: number;
  totalSkippedUnrecorded: number;
  hasChanges: boolean;
}

export interface MultiWorldHintResult {
  likelyMultiWorld: boolean;
  reason: 'profiles' | 'skewed_groups' | 'none';
  profileCount: number;
  totalEntries: number;
  disabledCount: number;
  enabledCount: number;
  groupCount: number;
}

// -------------------------------------------------------------------------------------------------
// Constants & Guards

export const MAX_BASELINE_TITLE_LEN = 80;
export const MAX_BASELINE_ENTRIES = 4000;
export const OMIT_PER_ENTRY_UNIT_HASHES_OVER = 1000;
export const MAX_BASELINE_SYNC_BYTES = 1_500_000;

const COMPACT_BASELINE_TITLE_LEN = 40;
const ULTRA_COMPACT_TITLE_LEN = 16;
const MAX_BOOK_NAME_LEN = 256;
const MAX_UID_LEN = 256;
const MAX_PROFILE_ID_LEN = 128;
const REDACTED_TITLE = '[redacted-title]';
const HEX64_RE = /^[a-f0-9]{64}$/;
const CTRL_RE = /[\r\n\x00-\x1f]/;
const CTRL_GLOBAL_RE = /[\r\n\x00-\x1f]+/g;

// Aligned with server/canon-memory/sync.mjs `hasCredential` (lines 29-32).
const CREDENTIAL_RE_1 =
  /(?:\b(?:sk-|xai-)[a-z0-9_-]{16,}|\b(?:gsk_|ghp_)[a-z0-9_-]{16,}|\bxoxb-[a-z0-9-]{6,}|\bbearer\s+[^\s"]{10,}|"(?:api_?key|secret_id|access_token|authorization|proxy_password|password)"\s*:)/i;
const CREDENTIAL_RE_2 =
  /(?:\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

const UTF8_ENCODER = new TextEncoder();

function utf8ByteLength(str: string): number {
  return UTF8_ENCODER.encode(str).length;
}

function safeSlice(s: string, maxLen: number): string {
  if (s.length <= maxLen) return s;
  let end = maxLen;
  if (end > 0) {
    const code = s.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return s.slice(0, end);
}

/** Checks whether text contains credential-shaped tokens rejected by server sync (`sync.mjs`). */
export function hasSensitiveCredentialInBaseline(raw: string): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  return CREDENTIAL_RE_1.test(raw) || CREDENTIAL_RE_2.test(raw);
}

function sanitizeTitle(raw: string, maxLen: number): string {
  const source = String(raw ?? '');
  if (hasSensitiveCredentialInBaseline(source)) return REDACTED_TITLE;
  const cleaned = source.replace(CTRL_GLOBAL_RE, ' ').trim();
  if (hasSensitiveCredentialInBaseline(cleaned)) return REDACTED_TITLE;
  const sliced = safeSlice(cleaned, maxLen);
  if (hasSensitiveCredentialInBaseline(sliced)) return REDACTED_TITLE;
  return sliced;
}

function collectValidHashes(hashes: readonly unknown[] | undefined, into?: Set<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!hashes) return out;
  for (const h of hashes) {
    if (typeof h !== 'string' || !HEX64_RE.test(h)) continue;
    if (into) into.add(h);
    if (!seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

// -------------------------------------------------------------------------------------------------
// Keys & Content Hashing

export function entryCompositeKey(book: string, uid: string | number): string {
  return `${book}\0${String(uid)}`;
}

export function computeEntryContentHash(entry: {
  title: string;
  keys?: string[];
  content: string;
}): string {
  const normTitle = String(entry.title ?? '').trim().replace(/\s+/g, ' ');
  const keySet = new Set<string>();
  if (Array.isArray(entry.keys)) {
    for (const k of entry.keys) {
      const trimmed = String(k ?? '').trim();
      if (trimmed) keySet.add(trimmed);
    }
  }
  const normKeys = [...keySet].sort();
  const normContent = String(entry.content ?? '').replace(/\r\n?/g, '\n');
  return sha256(JSON.stringify([normTitle, normKeys, normContent]));
}

// -------------------------------------------------------------------------------------------------
// Baseline Construction & Sanitization

function stripPerEntryUnitHashes(entries: WorldbookBaselineEntry[]): WorldbookBaselineEntry[] {
  return entries.map((e) => ({
    book: e.book,
    uid: e.uid,
    title: e.title,
    enabled: e.enabled,
    contentHash: e.contentHash,
  }));
}

function trimEntryTitles(entries: WorldbookBaselineEntry[], maxLen: number): WorldbookBaselineEntry[] {
  return entries.map((e) => ({
    ...e,
    title: sanitizeTitle(e.title, maxLen),
  }));
}

function fitToSyncBudget(baseline: WorldbookBaseline): WorldbookBaseline {
  let current = baseline;
  if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;

  // Step 1: omit redundant per-entry unitHashes (top-level unitHashes already retains them).
  if (current.entries.some((e) => e.unitHashes !== undefined)) {
    current = { ...current, entries: stripPerEntryUnitHashes(current.entries) };
    if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;
  }

  // Step 2: trim titles to <= 40 chars.
  current = { ...current, entries: trimEntryTitles(current.entries, COMPACT_BASELINE_TITLE_LEN) };
  if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;

  // Step 3: cap top-level unitHashes cleanly to fit remaining byte budget.
  if (current.unitHashes.length > 0) {
    const withoutHashes = { ...current, unitHashes: [] as string[] };
    const baseBytes = utf8ByteLength(JSON.stringify(withoutHashes));
    if (baseBytes >= MAX_BASELINE_SYNC_BYTES) {
      current = withoutHashes;
    } else {
      // Each 64-hex hash serializes as `"<64>",` (67 ASCII bytes; last omits comma).
      const maxCount = Math.min(
        current.unitHashes.length,
        Math.max(0, Math.floor((MAX_BASELINE_SYNC_BYTES - baseBytes + 1) / 67)),
      );
      let kept = current.unitHashes.slice(0, maxCount);
      current = { ...current, unitHashes: kept };
      while (kept.length > 0 && utf8ByteLength(JSON.stringify(current)) > MAX_BASELINE_SYNC_BYTES) {
        kept = kept.slice(0, Math.max(0, kept.length - 16));
        current = { ...current, unitHashes: kept };
      }
      if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;
    }
  }

  // Step 4: extreme fallback (pathological book names) -> shorten titles further, then cap entries.
  current = { ...current, entries: trimEntryTitles(current.entries, ULTRA_COMPACT_TITLE_LEN) };
  if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;

  current = { ...current, entries: trimEntryTitles(current.entries, 0) };
  if (utf8ByteLength(JSON.stringify(current)) <= MAX_BASELINE_SYNC_BYTES) return current;

  let lo = 0;
  let hi = current.entries.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const probe = { ...current, entries: current.entries.slice(0, mid) };
    if (utf8ByteLength(JSON.stringify(probe)) <= MAX_BASELINE_SYNC_BYTES) lo = mid;
    else hi = mid - 1;
  }
  return { ...current, entries: current.entries.slice(0, lo) };
}

export function sanitizeWorldbookBaseline(raw: unknown): WorldbookBaseline | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  if (obj.version !== 1) return undefined;
  if (typeof obj.capturedAt !== 'number' || !Number.isFinite(obj.capturedAt) || obj.capturedAt < 0) return undefined;
  if (typeof obj.profileId !== 'string') return undefined;
  const rawProfileId = obj.profileId.replace(CTRL_GLOBAL_RE, '').trim();
  if (!rawProfileId) return undefined;
  const profileId = hasSensitiveCredentialInBaseline(rawProfileId)
    ? 'default'
    : safeSlice(rawProfileId, MAX_PROFILE_ID_LEN);

  if (typeof obj.includeDisabled !== 'boolean') return undefined;
  if (typeof obj.extractInitVar !== 'boolean') return undefined;
  if (obj.ejsIncludeReferenced !== undefined && typeof obj.ejsIncludeReferenced !== 'boolean') return undefined;

  if (!Array.isArray(obj.books)) return undefined;
  const books: string[] = [];
  const bookSeen = new Set<string>();
  for (const b of obj.books) {
    if (typeof b !== 'string') return undefined;
    if (!b || b.length > MAX_BOOK_NAME_LEN || CTRL_RE.test(b)) continue;
    if (hasSensitiveCredentialInBaseline(b)) continue;
    if (!bookSeen.has(b)) {
      bookSeen.add(b);
      books.push(b);
    }
  }

  if (!Array.isArray(obj.entries)) return undefined;
  if (!Array.isArray(obj.unitHashes)) return undefined;

  const topHashSet = new Set<string>();
  for (const h of obj.unitHashes) {
    if (typeof h !== 'string') return undefined;
    if (HEX64_RE.test(h)) topHashSet.add(h);
  }

  let entries: WorldbookBaselineEntry[] = [];
  const entrySeen = new Set<string>();
  for (const item of obj.entries) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const e = item as Record<string, unknown>;
    if (typeof e.book !== 'string' || !e.book || e.book.length > MAX_BOOK_NAME_LEN) return undefined;
    if (typeof e.uid !== 'string' || !e.uid || e.uid.length > MAX_UID_LEN) return undefined;
    if (typeof e.title !== 'string') return undefined;
    if (typeof e.enabled !== 'boolean') return undefined;
    if (typeof e.contentHash !== 'string' || !HEX64_RE.test(e.contentHash)) return undefined;
    if (e.unitHashes !== undefined && !Array.isArray(e.unitHashes)) return undefined;

    if (CTRL_RE.test(e.book) || CTRL_RE.test(e.uid)) continue;
    if (hasSensitiveCredentialInBaseline(e.book) || hasSensitiveCredentialInBaseline(e.uid)) continue;

    const compKey = entryCompositeKey(e.book, e.uid);
    if (entrySeen.has(compKey)) continue;
    entrySeen.add(compKey);

    let entryHashes: string[] | undefined;
    if (Array.isArray(e.unitHashes)) {
      for (const h of e.unitHashes) {
        if (typeof h !== 'string') return undefined;
      }
      const cleanedHashes = collectValidHashes(e.unitHashes, topHashSet);
      if (cleanedHashes.length > 0) entryHashes = cleanedHashes;
    }

    const sanitizedEntry: WorldbookBaselineEntry = {
      book: e.book,
      uid: e.uid,
      title: sanitizeTitle(e.title, MAX_BASELINE_TITLE_LEN),
      enabled: e.enabled,
      contentHash: e.contentHash,
      ...(entryHashes ? { unitHashes: entryHashes } : {}),
    };
    entries.push(sanitizedEntry);
  }

  if (entries.length > MAX_BASELINE_ENTRIES) {
    const enabledFirst: WorldbookBaselineEntry[] = [];
    const disabledRest: WorldbookBaselineEntry[] = [];
    for (const e of entries) {
      if (e.enabled) enabledFirst.push(e);
      else disabledRest.push(e);
    }
    entries = enabledFirst.concat(disabledRest).slice(0, MAX_BASELINE_ENTRIES);
  }

  if (entries.length > OMIT_PER_ENTRY_UNIT_HASHES_OVER) {
    entries = stripPerEntryUnitHashes(entries);
  }

  const candidate: WorldbookBaseline = {
    version: 1,
    capturedAt: Math.floor(obj.capturedAt),
    profileId,
    books,
    includeDisabled: obj.includeDisabled,
    extractInitVar: obj.extractInitVar,
    ...(obj.ejsIncludeReferenced !== undefined ? { ejsIncludeReferenced: obj.ejsIncludeReferenced } : {}),
    entries,
    unitHashes: [...topHashSet],
  };

  const fitted = fitToSyncBudget(candidate);
  if (hasSensitiveCredentialInBaseline(JSON.stringify(fitted))) return undefined;
  return fitted;
}

export function buildWorldbookBaseline(opts: {
  profileId?: string;
  books: string[];
  includeDisabled: boolean;
  extractInitVar: boolean;
  ejsIncludeReferenced?: boolean;
  entries: WorldbookRawEntryInput[];
  unitHashes?: string[];
  capturedAt?: number;
}): WorldbookBaseline {
  const capturedAt =
    typeof opts.capturedAt === 'number' && Number.isFinite(opts.capturedAt) && opts.capturedAt >= 0
      ? Math.floor(opts.capturedAt)
      : Date.now();

  const rawProfile = typeof opts.profileId === 'string' ? opts.profileId.replace(CTRL_GLOBAL_RE, '').trim() : '';
  const profileId =
    rawProfile && !hasSensitiveCredentialInBaseline(rawProfile)
      ? safeSlice(rawProfile, MAX_PROFILE_ID_LEN)
      : 'default';

  const books: string[] = [];
  const bookSet = new Set<string>();
  for (const b of opts.books || []) {
    if (typeof b !== 'string' || !b || b.length > MAX_BOOK_NAME_LEN || CTRL_RE.test(b)) continue;
    if (hasSensitiveCredentialInBaseline(b)) continue;
    if (!bookSet.has(b)) {
      bookSet.add(b);
      books.push(b);
    }
  }

  const topHashes = new Set<string>();
  collectValidHashes(opts.unitHashes, topHashes);

  const entries: WorldbookBaselineEntry[] = [];
  const seen = new Set<string>();
  for (const raw of opts.entries || []) {
    if (!raw || typeof raw.book !== 'string' || !bookSet.has(raw.book)) continue;
    const uid = String(raw.uid);
    if (!uid || uid.length > MAX_UID_LEN || CTRL_RE.test(uid)) continue;
    if (hasSensitiveCredentialInBaseline(uid)) continue;

    const compKey = entryCompositeKey(raw.book, uid);
    if (seen.has(compKey)) continue;
    seen.add(compKey);

    const entryHashes = collectValidHashes(raw.unitHashes, topHashes);
    const entry: WorldbookBaselineEntry = {
      book: raw.book,
      uid,
      title: sanitizeTitle(raw.title, MAX_BASELINE_TITLE_LEN),
      enabled: Boolean(raw.enabled),
      contentHash: computeEntryContentHash(raw),
      ...(entryHashes.length > 0 ? { unitHashes: entryHashes } : {}),
    };
    entries.push(entry);
  }

  const draft: WorldbookBaseline = {
    version: 1,
    capturedAt,
    profileId,
    books,
    includeDisabled: Boolean(opts.includeDisabled),
    extractInitVar: Boolean(opts.extractInitVar),
    ...(opts.ejsIncludeReferenced !== undefined ? { ejsIncludeReferenced: Boolean(opts.ejsIncludeReferenced) } : {}),
    entries,
    unitHashes: [...topHashes],
  };

  return (
    sanitizeWorldbookBaseline(draft) ?? {
      version: 1,
      capturedAt,
      profileId: 'default',
      books: [],
      includeDisabled: Boolean(opts.includeDisabled),
      extractInitVar: Boolean(opts.extractInitVar),
      ...(opts.ejsIncludeReferenced !== undefined ? { ejsIncludeReferenced: Boolean(opts.ejsIncludeReferenced) } : {}),
      entries: [],
      unitHashes: [],
    }
  );
}

// -------------------------------------------------------------------------------------------------
// 0-Cost Drift Diff & Swap Guard

export function diffWorldbookBaseline(
  baseline: WorldbookBaseline | undefined | null,
  currentEntries: readonly WorldbookRawEntryInput[],
  opts?: {
    currentBooks?: readonly string[];
    unreadableBooks?: readonly string[];
    currentActiveUnitHashes?: readonly string[];
  },
): WorldbookDiff {
  if (!baseline) {
    return {
      hasBaseline: false,
      baselineActiveCount: 0,
      currentActiveCount: 0,
      addedOrEnabled: [],
      modified: [],
      disabledOrRemoved: [],
      unchanged: [],
      stillDisabledCount: 0,
      missingBooks: [],
      unreadableBooks: [],
      changeCount: 0,
      changeRatio: 0,
      replacedRatio: 0,
      suspectedWorldSwap: false,
      staleUnitHashes: [],
    };
  }

  const unreadableBooks: string[] = [];
  const unreadableSet = new Set<string>();
  for (const b of opts?.unreadableBooks ?? []) {
    if (typeof b === 'string' && b && !unreadableSet.has(b)) {
      unreadableSet.add(b);
      unreadableBooks.push(b);
    }
  }

  const isActive = (e: { enabled: boolean }): boolean => (baseline.includeDisabled ? true : e.enabled);

  const baselineActiveCount = baseline.entries.filter(isActive).length;

  const baseMap = new Map<string, WorldbookBaselineEntry>();
  const unreadableHashes = new Set<string>();
  for (const e of baseline.entries) {
    if (unreadableSet.has(e.book)) {
      if (e.unitHashes) {
        for (const h of e.unitHashes) unreadableHashes.add(h);
      }
      continue;
    }
    const key = entryCompositeKey(e.book, e.uid);
    if (!baseMap.has(key)) baseMap.set(key, e);
  }

  const curMap = new Map<string, WorldbookBaselineEntry>();
  const currentEntryBooks = new Set<string>();
  for (const raw of currentEntries) {
    if (!raw || unreadableSet.has(raw.book)) continue;
    const uid = String(raw.uid);
    const key = entryCompositeKey(raw.book, uid);
    if (curMap.has(key)) continue;
    const entryHashes = collectValidHashes(raw.unitHashes);
    const cur: WorldbookBaselineEntry = {
      book: raw.book,
      uid,
      title: sanitizeTitle(raw.title, MAX_BASELINE_TITLE_LEN),
      enabled: Boolean(raw.enabled),
      contentHash: computeEntryContentHash(raw),
      ...(entryHashes.length > 0 ? { unitHashes: entryHashes } : {}),
    };
    curMap.set(key, cur);
    currentEntryBooks.add(raw.book);
  }

  const currentBooksSet = opts?.currentBooks ? new Set(opts.currentBooks) : undefined;
  const missingBooks: string[] = [];
  const missingSeen = new Set<string>();
  for (const book of baseline.books) {
    if (missingSeen.has(book)) continue;
    const absentFromCurrentBooks = currentBooksSet ? !currentBooksSet.has(book) : true;
    if (absentFromCurrentBooks && !unreadableSet.has(book) && !currentEntryBooks.has(book)) {
      missingSeen.add(book);
      missingBooks.push(book);
    }
  }

  const addedOrEnabled: WorldbookDiffItem[] = [];
  const modified: WorldbookDiffItem[] = [];
  const disabledOrRemoved: WorldbookDiffItem[] = [];
  const unchanged: WorldbookDiffItem[] = [];
  let stillDisabledCount = 0;
  let currentActiveCount = 0;

  for (const [key, base] of baseMap) {
    const cur = curMap.get(key);
    const baseActive = isActive(base);
    if (!cur) {
      if (baseActive) {
        disabledOrRemoved.push({
          key,
          book: base.book,
          uid: base.uid,
          title: base.title,
          base,
        });
      }
      continue;
    }

    const curActive = isActive(cur);
    if (curActive) currentActiveCount += 1;

    const title = cur.title || base.title;
    if (baseActive && curActive) {
      if (base.contentHash === cur.contentHash) {
        unchanged.push({ key, book: cur.book, uid: cur.uid, title, base, current: cur });
      } else {
        modified.push({ key, book: cur.book, uid: cur.uid, title, base, current: cur });
      }
    } else if (baseActive && !curActive) {
      disabledOrRemoved.push({ key, book: cur.book, uid: cur.uid, title, base, current: cur });
    } else if (!baseActive && curActive) {
      addedOrEnabled.push({ key, book: cur.book, uid: cur.uid, title, base, current: cur });
    } else {
      stillDisabledCount += 1;
    }
  }

  for (const [key, cur] of curMap) {
    if (baseMap.has(key)) continue;
    if (isActive(cur)) {
      currentActiveCount += 1;
      addedOrEnabled.push({
        key,
        book: cur.book,
        uid: cur.uid,
        title: cur.title,
        current: cur,
      });
    }
  }

  const changeCount = addedOrEnabled.length + modified.length + disabledOrRemoved.length;
  const denom = Math.max(1, baselineActiveCount);
  const changeRatio = changeCount / denom;
  const replacedRatio = disabledOrRemoved.length / denom;

  const minActiveForSwap = 6;
  const minDisabledCount = Math.max(5, Math.ceil(baselineActiveCount * 0.35));
  const suspectedWorldSwap =
    baselineActiveCount >= minActiveForSwap &&
    changeRatio >= 0.45 &&
    disabledOrRemoved.length >= minDisabledCount;

  const staleSet = new Set<string>();
  if (opts?.currentActiveUnitHashes !== undefined) {
    const activeHashSet = new Set(opts.currentActiveUnitHashes);
    for (const h of baseline.unitHashes) {
      if (!activeHashSet.has(h) && !unreadableHashes.has(h)) staleSet.add(h);
    }
  } else {
    const retainedHashes = new Set<string>();
    for (const item of unchanged) {
      if (item.base?.unitHashes) {
        for (const h of item.base.unitHashes) retainedHashes.add(h);
      }
      if (item.current?.unitHashes) {
        for (const h of item.current.unitHashes) retainedHashes.add(h);
      }
    }
    for (const item of modified) {
      if (item.base?.unitHashes) {
        for (const h of item.base.unitHashes) {
          if (!retainedHashes.has(h)) staleSet.add(h);
        }
      }
    }
    for (const item of disabledOrRemoved) {
      if (item.base?.unitHashes) {
        for (const h of item.base.unitHashes) {
          if (!retainedHashes.has(h)) staleSet.add(h);
        }
      }
    }
  }

  return {
    hasBaseline: true,
    baselineActiveCount,
    currentActiveCount,
    addedOrEnabled,
    modified,
    disabledOrRemoved,
    unchanged,
    stillDisabledCount,
    missingBooks,
    unreadableBooks,
    changeCount,
    changeRatio,
    replacedRatio,
    suspectedWorldSwap,
    staleUnitHashes: [...staleSet],
  };
}

// -------------------------------------------------------------------------------------------------
// Safe Baseline Restore Planner (Strict Anti-Resurrection)

export function computeBaselineRestorePlan(
  baseline: WorldbookBaseline,
  currentEntries: readonly WorldbookRawEntryInput[],
  editableBooks: ReadonlySet<string>,
  opts?: { currentBooks?: readonly string[] },
): BaselineRestorePlan {
  const baselineBooks: string[] = [];
  const baselineBookSet = new Set<string>();
  for (const b of baseline.books) {
    if (typeof b === 'string' && b && !baselineBookSet.has(b)) {
      baselineBookSet.add(b);
      baselineBooks.push(b);
    }
  }

  const baseByBook = new Map<string, Map<string, WorldbookBaselineEntry>>();
  for (const e of baseline.entries) {
    if (!baselineBookSet.has(e.book)) continue;
    let map = baseByBook.get(e.book);
    if (!map) {
      map = new Map();
      baseByBook.set(e.book, map);
    }
    if (!map.has(e.uid)) map.set(e.uid, e);
  }

  const curByBook = new Map<string, Map<string, WorldbookRawEntryInput>>();
  for (const raw of currentEntries) {
    if (!raw || !baselineBookSet.has(raw.book)) continue;
    const uid = String(raw.uid);
    let map = curByBook.get(raw.book);
    if (!map) {
      map = new Map();
      curByBook.set(raw.book, map);
    }
    if (!map.has(uid)) map.set(uid, raw);
  }

  const currentBooksSet = opts?.currentBooks ? new Set(opts.currentBooks) : undefined;
  const editableBookPlans: BaselineRestoreBookPlan[] = [];
  const uneditableBooks: { book: string; changeCount: number }[] = [];
  const missingBooks: string[] = [];

  let totalEnable = 0;
  let totalDisable = 0;
  let totalKeptDisabled = 0;
  let totalSkippedUnrecorded = 0;

  for (const book of baselineBooks) {
    const baseMap = baseByBook.get(book);
    const curMap = curByBook.get(book);
    const hasCurEntries = (curMap?.size ?? 0) > 0;
    const isMissing = currentBooksSet
      ? !currentBooksSet.has(book) && !hasCurEntries
      : !hasCurEntries && (baseMap?.size ?? 0) > 0;

    if (isMissing) {
      missingBooks.push(book);
      continue;
    }

    const changes = new Map<string, boolean>();
    let enableCount = 0;
    let disableCount = 0;
    let keptDisabledCount = 0;
    let skippedUnrecordedCount = 0;

    if (curMap) {
      for (const [uid, cur] of curMap) {
        const base = baseMap?.get(uid);
        if (!base) {
          skippedUnrecordedCount += 1;
          continue;
        }
        const curEnabled = Boolean(cur.enabled);
        if (base.enabled && !curEnabled) {
          changes.set(uid, false);
          enableCount += 1;
        } else if (!base.enabled && curEnabled) {
          changes.set(uid, true);
          disableCount += 1;
        } else if (!base.enabled && !curEnabled) {
          keptDisabledCount += 1;
        }
      }
    }

    if (!editableBooks.has(book)) {
      if (changes.size > 0) {
        uneditableBooks.push({ book, changeCount: changes.size });
      }
      continue;
    }

    totalKeptDisabled += keptDisabledCount;
    totalSkippedUnrecorded += skippedUnrecordedCount;
    if (changes.size > 0) {
      totalEnable += enableCount;
      totalDisable += disableCount;
      editableBookPlans.push({
        book,
        changes,
        enableCount,
        disableCount,
        keptDisabledCount,
        skippedUnrecordedCount,
      });
    }
  }

  return {
    editableBooks: editableBookPlans,
    uneditableBooks,
    missingBooks,
    totalEnable,
    totalDisable,
    totalKeptDisabled,
    totalSkippedUnrecorded,
    hasChanges: totalEnable + totalDisable > 0,
  };
}

// -------------------------------------------------------------------------------------------------
// Zero-Hardcoding Multi-World Card Hint Detector

const LEAD_DECO_RE = /^[\s*#•·\-_=~★☆◆◇■□●○▶▷]+/;
const LEAD_NUM_RE = /^(?:\(?\d{1,3}\)?[\s.)、_-]+|0?\d{1,2}\s*[-_.]\s*)/;
const PURE_NUM_VER_RE = /^v?\d+(?:\.\d+)*$/i;
const CHAPTER_DAY_RE = /^(?:第[一二三四五六七八九十百千\d]+[章节回天日]|Chapter\s*\d+|Day\s*\d+|Part\s*\d+)$/i;
const LEAD_BRACKET_RE =
  /^(?:【([^】]{1,48})】|\[([^\]]{1,48})\]|《([^》]{1,48})》|〔([^〕]{1,48})〕|「([^」]{1,48})」|『([^』]{1,48})』)/;
const TRAIL_BRACKET_RE =
  /(?:（([^）]{1,48})）|\(([^)]{1,48})\)|\[([^\]]{1,48})\]|【([^】]{1,48})】)\s*$/;
const SEP_RE = /(?:\s+[-:]\s+|:\s+|::|\/|\\|\||｜|—|–|·|：)/;

function isValidGroupSegment(seg: string, rejectChapter: boolean): boolean {
  const t = seg.trim();
  if (t.length < 2 || t.length > 24) return false;
  if (PURE_NUM_VER_RE.test(t)) return false;
  if (rejectChapter && CHAPTER_DAY_RE.test(t)) return false;
  return true;
}

function extractFallbackGroupKey(rawTitle: string): string | null {
  const pre = String(rawTitle ?? '')
    .trim()
    .replace(LEAD_DECO_RE, '')
    .replace(LEAD_NUM_RE, '')
    .trim();
  if (!pre) return null;

  const lead = LEAD_BRACKET_RE.exec(pre);
  if (lead) {
    const inner = (lead[1] ?? lead[2] ?? lead[3] ?? lead[4] ?? lead[5] ?? lead[6] ?? '').trim();
    if (isValidGroupSegment(inner, false)) return inner.toLowerCase();
  }

  const sep = SEP_RE.exec(pre);
  if (sep && sep.index > 0) {
    const head = pre.slice(0, sep.index).trim();
    if (isValidGroupSegment(head, true)) return head.toLowerCase();
  }

  const trail = TRAIL_BRACKET_RE.exec(pre);
  if (trail) {
    const inner = (trail[1] ?? trail[2] ?? trail[3] ?? trail[4] ?? '').trim();
    if (isValidGroupSegment(inner, false)) return inner.toLowerCase();
  }

  return null;
}

export function detectMultiWorldCardHint(opts: {
  profileCount: number;
  entries: readonly { title: string; enabled: boolean; groupKey?: string }[];
}): MultiWorldHintResult {
  const profileCount =
    typeof opts.profileCount === 'number' && Number.isFinite(opts.profileCount) && opts.profileCount > 0
      ? Math.floor(opts.profileCount)
      : 0;
  const entries = opts.entries ?? [];
  const totalEntries = entries.length;
  let enabledCount = 0;
  let disabledCount = 0;

  const groupStats = new Map<string, { total: number; enabled: number; disabled: number }>();

  for (const e of entries) {
    const enabled = Boolean(e.enabled);
    if (enabled) enabledCount += 1;
    else disabledCount += 1;

    const explicitKey = typeof e.groupKey === 'string' ? e.groupKey.trim() : '';
    const key = explicitKey
      ? explicitKey === '__other__'
        ? null
        : explicitKey
      : extractFallbackGroupKey(e.title);

    if (!key) continue;
    let stat = groupStats.get(key);
    if (!stat) {
      stat = { total: 0, enabled: 0, disabled: 0 };
      groupStats.set(key, stat);
    }
    stat.total += 1;
    if (enabled) stat.enabled += 1;
    else stat.disabled += 1;
  }

  let meaningfulGroupCount = 0;
  let hasMajorityEnabled = false;
  let hasMajorityDisabled = false;

  for (const stat of groupStats.values()) {
    if (stat.total < 2) continue;
    meaningfulGroupCount += 1;
    if (stat.enabled / stat.total >= 0.6) hasMajorityEnabled = true;
    if (stat.disabled / stat.total >= 0.6) hasMajorityDisabled = true;
  }

  if (profileCount >= 2) {
    return {
      likelyMultiWorld: true,
      reason: 'profiles',
      profileCount,
      totalEntries,
      disabledCount,
      enabledCount,
      groupCount: meaningfulGroupCount,
    };
  }

  const skewed =
    totalEntries >= 12 &&
    disabledCount >= 6 &&
    enabledCount >= 3 &&
    disabledCount / totalEntries >= 0.35 &&
    meaningfulGroupCount >= 2 &&
    hasMajorityEnabled &&
    hasMajorityDisabled;

  return {
    likelyMultiWorld: skewed,
    reason: skewed ? 'skewed_groups' : 'none',
    profileCount,
    totalEntries,
    disabledCount,
    enabledCount,
    groupCount: meaningfulGroupCount,
  };
}
