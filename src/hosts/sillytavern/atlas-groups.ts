/**
 * Universal, zero-hardcoding 5-step worldbook title grouper.
 *
 * Works across ZH / JA / EN (and other Unicode scripts) without any hardcoded
 * card, world, or franchise names. Never mutates input entries or titles.
 */

export interface GroupableEntry {
  key: string; // unique entry or unit key
  title: string;
  enabled: boolean;
  ejsReferenced?: boolean;
  selected?: boolean;
  unitId?: string;
}

export type GroupSource = 'bracket_lead' | 'separator' | 'bracket_trail' | 'prefix' | 'other';

export interface WorldbookTitleGroup {
  key: string; // stable group key ('__other__' for leftovers)
  label: string;
  source: GroupSource;
  total: number;
  enabled: number;
  disabled: number;
  ejsReferenced: number;
  selected: number;
  entryKeys: string[];
  unitIds: string[];
}

export interface WorldbookGroupSummary {
  groups: WorldbookTitleGroup[];
  meaningfulGroupCount: number;
  totalEntries: number;
  shouldShowBar: boolean;
  entryToGroup: Map<string, string>;
}

const OTHER_GROUP_KEY = '__other__';
const MIN_LABEL_LEN = 2;
const MAX_LABEL_LEN = 24;
const MIN_CJK_PREFIX_LEN = 2;
const MAX_CJK_PREFIX_LEN = 8;

const LEADING_DECOR_RE = /^[\s*#•·\-_=~★☆◆◇■□●○▶▷]+/;
const LEADING_LIST_NUM_RE = /^(?:\(?\d{1,3}\)?[\s.)、_-]+|0?\d{1,2}\s*[-_.]\s*)/;

const PURE_NUMBER_OR_VERSION_RE = /^v?\d+(?:\.\d+)*$/i;
const HAS_LETTER_RE = /\p{L}/u;

const LEADING_BRACKET_RE =
  /^(?:【([^】]+)】|\[([^\]]+)\]|《([^》]+)》|〔([^〕]+)〕|「([^」]+)」|『([^』]+)』)/;

// Matches first occurrence of ::, /, \, |, ｜, —, –, ·, ：, or spaced ` - ` / `: `
// Deliberately does NOT match unspaced `Sci-Fi` or `08:30`.
const HIERARCHY_SEP_RE = /::|[\/\\|｜—–·：]|\s+-\s+|\s*:\s+/;

const BARE_CHAPTER_DAY_RE =
  /^(?:第[零一二三四五六七八九十百千万两\d]+[章节回天日]|Chapter\s*\d+|Day\s*\d+|Part\s*\d+)$/i;

const TRAILING_BRACKET_RE =
  /(?:（([^（）]+)）|\(([^()]+)\)|\[([^\[\]]+)\]|【([^【】]+)】)\s*$/;

const LATIN_START_RE = /^\p{Script=Latin}/u;
const LATIN_WORD_TOKEN_RE = /^([\p{Script=Latin}\d]+(?:['-][\p{Script=Latin}\d]+)*)/u;
const CJK_KANA_RUN_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,}/u;

function charLength(s: string): number {
  let count = 0;
  for (const _ of s) count++;
  return count;
}

function normalizeTitleForExtraction(rawTitle: string): string {
  const trimmed = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (!trimmed) return '';
  let s = trimmed.replace(LEADING_DECOR_RE, '');
  s = s.replace(LEADING_LIST_NUM_RE, '');
  s = s.replace(LEADING_DECOR_RE, '');
  return s || trimmed;
}

function normalizeGroupKeyPart(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isValidGroupLabel(raw: string, rejectChapterDay: boolean): boolean {
  const label = raw.trim();
  if (!label) return false;
  const len = charLength(label);
  if (len < MIN_LABEL_LEN || len > MAX_LABEL_LEN) return false;
  if (PURE_NUMBER_OR_VERSION_RE.test(label)) return false;
  if (!HAS_LETTER_RE.test(label)) return false;
  if (rejectChapterDay && BARE_CHAPTER_DAY_RE.test(label)) return false;
  return true;
}

function extractLeadingBracket(normTitle: string): string | null {
  const m = LEADING_BRACKET_RE.exec(normTitle);
  if (!m) return null;
  const raw = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '').trim();
  if (!isValidGroupLabel(raw, false)) return null;
  return raw;
}

function extractSeparatorPrefix(normTitle: string): string | null {
  const m = HIERARCHY_SEP_RE.exec(normTitle);
  if (!m || m.index <= 0) return null;
  const segment = normTitle.slice(0, m.index).trim();
  const rest = normTitle.slice(m.index + m[0].length).trim();
  if (!rest) return null;
  if (!isValidGroupLabel(segment, true)) return null;
  return segment;
}

function extractTrailingBracket(normTitle: string): string | null {
  const m = TRAILING_BRACKET_RE.exec(normTitle);
  if (!m || m.index <= 0) return null;
  const prefix = normTitle.slice(0, m.index).trim();
  if (!prefix) return null;
  const raw = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
  if (!isValidGroupLabel(raw, false)) return null;
  return raw;
}

interface PrefixCandidate {
  normKey: string;
  label: string;
  len: number;
}

function extractStep4Candidates(normTitle: string): PrefixCandidate[] {
  if (!normTitle) return [];

  // Latin/ASCII track: 1-2 word-boundary tokens (2..24 chars)
  if (LATIN_START_RE.test(normTitle)) {
    const out: PrefixCandidate[] = [];
    const m1 = LATIN_WORD_TOKEN_RE.exec(normTitle);
    if (!m1) return out;
    const w1 = m1[1];
    const afterW1 = normTitle.slice(w1.length);
    // Word boundary check after token 1: end of string, whitespace, or non-letter/non-digit
    if (afterW1.length > 0 && /^[\p{L}\d]/u.test(afterW1)) {
      return out;
    }

    if (isValidGroupLabel(w1, true)) {
      out.push({
        normKey: `latin:${normalizeGroupKeyPart(w1)}`,
        label: w1,
        len: charLength(w1),
      });
    }

    // Optional 2nd word token separated by whitespace
    const wsMatch = /^\s+/.exec(afterW1);
    if (wsMatch) {
      const restAfterWs = afterW1.slice(wsMatch[0].length);
      const m2 = LATIN_WORD_TOKEN_RE.exec(restAfterWs);
      if (m2) {
        const w2 = m2[1];
        const afterW2 = restAfterWs.slice(w2.length);
        if (afterW2.length === 0 || !/^[\p{L}\d]/u.test(afterW2)) {
          const phrase = `${w1} ${w2}`;
          if (isValidGroupLabel(phrase, true)) {
            out.push({
              normKey: `latin:${normalizeGroupKeyPart(phrase)}`,
              label: phrase,
              len: charLength(phrase),
            });
          }
        }
      }
    }
    return out;
  }

  // CJK/Kana track: leading contiguous run (2..8 chars before punctuation/space/other)
  const cjkMatch = CJK_KANA_RUN_RE.exec(normTitle);
  if (!cjkMatch) return [];
  const chars = [...cjkMatch[0]];
  const maxLen = Math.min(chars.length, MAX_CJK_PREFIX_LEN);
  const out: PrefixCandidate[] = [];
  for (let len = MIN_CJK_PREFIX_LEN; len <= maxLen; len++) {
    const sub = chars.slice(0, len).join('');
    if (isValidGroupLabel(sub, true)) {
      out.push({
        normKey: `cjk:${sub}`,
        label: sub,
        len,
      });
    }
  }
  return out;
}

interface InternalGroup {
  key: string;
  label: string;
  source: GroupSource;
  memberIndices: number[];
  firstIndex: number;
}

function buildTitleGroup(
  entries: readonly GroupableEntry[],
  group: InternalGroup,
): WorldbookTitleGroup {
  let enabled = 0;
  let disabled = 0;
  let ejsReferenced = 0;
  let selected = 0;
  const entryKeys: string[] = [];
  const unitIds: string[] = [];
  const seenUnits = new Set<string>();

  for (const idx of group.memberIndices) {
    const e = entries[idx];
    if (e.enabled) enabled++;
    else disabled++;
    if (e.ejsReferenced) ejsReferenced++;
    if (e.selected) selected++;
    entryKeys.push(e.key);
    if (e.unitId && !seenUnits.has(e.unitId)) {
      seenUnits.add(e.unitId);
      unitIds.push(e.unitId);
    }
  }

  return {
    key: group.key,
    label: group.label,
    source: group.source,
    total: group.memberIndices.length,
    enabled,
    disabled,
    ejsReferenced,
    selected,
    entryKeys,
    unitIds,
  };
}

/**
 * Group worldbook entries using the deterministic 5-step ladder:
 * 1. Leading brackets (`count >= 2`)
 * 2. Path / hierarchy separators (`count >= 2`)
 * 3. Trailing brackets (`count >= 2`)
 * 4. Common prefix clustering for Latin/ASCII (1-2 tokens) & CJK/Kana (2..8 chars) (`count >= 3`)
 * 5. Leftover singletons folded into `'__other__'` (omitted if 0 leftovers)
 */
export function groupWorldbookEntries(
  entries: readonly GroupableEntry[],
  opts?: { isEn?: boolean },
): WorldbookGroupSummary {
  const totalEntries = entries.length;
  const entryToGroup = new Map<string, string>();

  if (totalEntries === 0) {
    return {
      groups: [],
      meaningfulGroupCount: 0,
      totalEntries: 0,
      shouldShowBar: false,
      entryToGroup,
    };
  }

  const normTitles = entries.map((e) => normalizeTitleForExtraction(e.title));
  const assigned = new Uint8Array(totalEntries);
  const meaningfulGroups: InternalGroup[] = [];

  const runDirectStep = (
    source: 'bracket_lead' | 'separator' | 'bracket_trail',
    extractor: (normTitle: string) => string | null,
    minCount: number,
  ) => {
    const buckets = new Map<string, { label: string; indices: number[] }>();
    for (let i = 0; i < totalEntries; i++) {
      if (assigned[i]) continue;
      const raw = extractor(normTitles[i]);
      if (!raw) continue;
      const normKey = normalizeGroupKeyPart(raw);
      if (!normKey) continue;
      const existing = buckets.get(normKey);
      if (existing) {
        existing.indices.push(i);
      } else {
        buckets.set(normKey, { label: raw, indices: [i] });
      }
    }

    for (const [normKey, bucket] of buckets) {
      if (bucket.indices.length < minCount) continue;
      for (const idx of bucket.indices) assigned[idx] = 1;
      meaningfulGroups.push({
        key: `${source}:${normKey}`,
        label: bucket.label,
        source,
        memberIndices: bucket.indices,
        firstIndex: bucket.indices[0],
      });
    }
  };

  // Step 1 — Leading brackets (promote if count >= 2)
  runDirectStep('bracket_lead', extractLeadingBracket, 2);

  // Step 2 — Path / hierarchy separators (promote if count >= 2)
  runDirectStep('separator', extractSeparatorPrefix, 2);

  // Step 3 — Trailing brackets (promote if count >= 2)
  runDirectStep('bracket_trail', extractTrailingBracket, 2);

  // Step 4 — Common prefix clustering on unassigned entries (promote if count >= 3)
  interface PrefixBucket {
    normKey: string;
    label: string;
    len: number;
    indices: number[];
    activeCount: number;
    firstIndex: number;
  }

  const rawPrefixBuckets = new Map<string, PrefixBucket>();
  for (let i = 0; i < totalEntries; i++) {
    if (assigned[i]) continue;
    const candidates = extractStep4Candidates(normTitles[i]);
    if (candidates.length === 0) continue;
    const seenForEntry = new Set<string>();
    for (const c of candidates) {
      if (seenForEntry.has(c.normKey)) continue;
      seenForEntry.add(c.normKey);
      const existing = rawPrefixBuckets.get(c.normKey);
      if (existing) {
        existing.indices.push(i);
        existing.activeCount++;
      } else {
        rawPrefixBuckets.set(c.normKey, {
          normKey: c.normKey,
          label: c.label,
          len: c.len,
          indices: [i],
          activeCount: 1,
          firstIndex: i,
        });
      }
    }
  }

  // Keep only candidates with initial count >= 3 and build inverted index for O(n) updates
  const activeBuckets: PrefixBucket[] = [];
  const entryToBuckets = new Map<number, PrefixBucket[]>();
  for (const bucket of rawPrefixBuckets.values()) {
    if (bucket.activeCount < 3) continue;
    activeBuckets.push(bucket);
    for (const idx of bucket.indices) {
      const list = entryToBuckets.get(idx);
      if (list) list.push(bucket);
      else entryToBuckets.set(idx, [bucket]);
    }
  }

  // Greedy selection: largest activeCount first, tie-break longer prefix, then earliest firstIndex
  while (activeBuckets.length > 0) {
    let best: PrefixBucket | null = null;
    for (const b of activeBuckets) {
      if (b.activeCount < 3) continue;
      if (
        !best ||
        b.activeCount > best.activeCount ||
        (b.activeCount === best.activeCount && b.len > best.len) ||
        (b.activeCount === best.activeCount && b.len === best.len && b.firstIndex < best.firstIndex)
      ) {
        best = b;
      }
    }
    if (!best) break;

    const chosenIndices: number[] = [];
    for (const idx of best.indices) {
      if (assigned[idx]) continue;
      assigned[idx] = 1;
      chosenIndices.push(idx);
      const touched = entryToBuckets.get(idx);
      if (touched) {
        for (const tb of touched) tb.activeCount--;
      }
    }

    if (chosenIndices.length >= 3) {
      meaningfulGroups.push({
        key: `prefix:${best.normKey}`,
        label: best.label,
        source: 'prefix',
        memberIndices: chosenIndices,
        firstIndex: chosenIndices[0],
      });
    }
  }

  // Build final WorldbookTitleGroup records for meaningful groups
  const builtMeaningful = meaningfulGroups.map((g) => ({
    group: buildTitleGroup(entries, g),
    firstIndex: g.firstIndex,
  }));

  // Sort meaningful groups: (enabled > 0 ? 0 : 1, enabled DESC, total DESC, firstIndex ASC)
  builtMeaningful.sort((a, b) => {
    const aHasEn = a.group.enabled > 0 ? 0 : 1;
    const bHasEn = b.group.enabled > 0 ? 0 : 1;
    if (aHasEn !== bHasEn) return aHasEn - bHasEn;
    if (a.group.enabled !== b.group.enabled) return b.group.enabled - a.group.enabled;
    if (a.group.total !== b.group.total) return b.group.total - a.group.total;
    return a.firstIndex - b.firstIndex;
  });

  const groups: WorldbookTitleGroup[] = builtMeaningful.map((item) => item.group);
  const meaningfulGroupCount = groups.length;

  // Step 5 — Fold leftover singletons into '__other__' (omit if 0 leftovers)
  const leftoverIndices: number[] = [];
  for (let i = 0; i < totalEntries; i++) {
    if (!assigned[i]) leftoverIndices.push(i);
  }
  if (leftoverIndices.length > 0) {
    groups.push(
      buildTitleGroup(entries, {
        key: OTHER_GROUP_KEY,
        label: opts?.isEn ? 'Other entries' : '其他条目',
        source: 'other',
        memberIndices: leftoverIndices,
        firstIndex: leftoverIndices[0],
      }),
    );
  }

  for (const g of groups) {
    for (const k of g.entryKeys) {
      entryToGroup.set(k, g.key);
    }
  }

  const shouldShowBar =
    groups.length >= 2 &&
    (meaningfulGroupCount >= 2 || (meaningfulGroupCount >= 1 && totalEntries >= 12));

  return {
    groups,
    meaningfulGroupCount,
    totalEntries,
    shouldShowBar,
    entryToGroup,
  };
}
