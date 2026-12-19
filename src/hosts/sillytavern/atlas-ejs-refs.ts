/**
 * Pure, zero-eval, O(n), ReDoS-safe static EJS / WorldInfo reference scanner.
 *
 * Inspects raw entry content BEFORE `preprocess()` so disabled entries
 * dynamically pulled in via `getwi(...)`, `EjsTemplate.getWorldInfo(...)`,
 * `TavernHelper.getLorebookEntries(...)`, `{{getwi::...}}`, etc. can be
 * discovered accurately with bounded transitive BFS.
 */

export interface EjsScanEntry {
  book: string;
  uid: string;
  title: string; // raw pre-slice title (for exact match)
  content: string;
  enabled: boolean;
}

export interface EjsSeedText {
  label: string; // e.g. '开场白' / '备选开场白 #1' / '系统提示词'
  content: string;
  book?: string; // optional default book for nullish bookArg
}

export interface EjsCallSite {
  fn: string; // 'getwi' | 'getWorldInfo' | 'getLore' | 'getLorebookEntries' | 'macro:getwi' | ...
  bookArg: string | null; // null => current/default book
  titleArg: string;
  dynamic?: false;
}

export interface EjsRefScanResult {
  /** Composite key `${book}\0${uid}` -> list of caller labels (capped at 6 per target). */
  referencedDisabled: Map<string, string[]>;
  /** Ordered composite keys of referenced disabled entries. */
  referencedKeys: string[];
  /** Total count of referenced disabled entries discovered. */
  count: number;
  /** Explicit book names referenced by scripts that exist in `allBookNames` but are NOT selected. */
  unselectedBooks: string[];
  /** True if any enabled entry / seed contained dynamic expressions like `getwi(null, varName)` or template literals with `${}`. */
  hasDynamicRefs: boolean;
  /** Up to 5 bounded caller labels where dynamic refs were observed (for a gentle UI note). */
  dynamicCallers: string[];
}

export const MAX_TEXT_CHARS = 512_000;
export const MAX_CALLS_PER_ENTRY = 200;
export const MAX_LITERAL_LEN = 200;
export const MAX_TRANSITIVE_DEPTH = 3;
export const MAX_CALLERS_PER_TARGET = 6;
export const MAX_DYNAMIC_CALLERS = 5;

const MAX_CALL_INSPECTIONS = MAX_CALLS_PER_ENTRY * 2;
const MAX_OBJECT_PROPS = 32;
const MAX_ARRAY_ITEMS = MAX_CALLS_PER_ENTRY;
const MAX_ARG_SCAN_SPAN = 4096;
const MAX_MACRO_SCAN_SPAN = MAX_LITERAL_LEN * 2 + 96;
const MAX_TEMPLATE_DEPTH = 32;

const TARGET_FUNCTIONS = new Set([
  'getwi',
  'getWorldInfo',
  'getWorldInfoEntry',
  'getLore',
  'getLorebookEntries',
  'getLorebookEntry',
]);

const ALLOWED_RECEIVERS = new Set([
  'EjsTemplate',
  'TavernHelper',
  'ST',
  'globalThis',
  'window',
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'in',
  'of',
  'await',
  'yield',
  'delete',
  'new',
  'do',
  'else',
]);

const TITLE_PROP_KEYS = new Set(['comment', 'name', 'title']);
const BOOK_PROP_KEYS = new Set(['book', 'world', 'lorebook']);

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  );
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57); // 0-9
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11 || code === 0xfeff;
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

/** Skip whitespace, `//...` line comments, and `/*...*\/` block comments in O(n). */
function skipWsAndComments(src: string, pos: number, end: number): number {
  let i = pos;
  while (i < end) {
    const ch = src.charCodeAt(i);
    if (isWhitespace(ch)) {
      i++;
      continue;
    }
    if (ch === 47 && i + 1 < end) {
      // '/'
      const next = src.charCodeAt(i + 1);
      if (next === 47) {
        // '//'
        i += 2;
        while (i < end && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++;
        continue;
      }
      if (next === 42) {
        // '/*'
        const close = src.indexOf('*/', i + 2);
        if (close === -1 || close + 2 > end) return end;
        i = close + 2;
        continue;
      }
    }
    break;
  }
  return i;
}

interface ParsedStringResult {
  kind: 'string' | 'dynamic' | 'too_long' | 'unterminated';
  value: string;
  end: number;
}

/**
 * Parse a JS string literal (`'...'`, `"..."`, or plain `` `...` `` without `${}`).
 * Strictly linear O(n) with bounded buffer allocation (`MAX_LITERAL_LEN`).
 */
function parseJsStringLiteral(src: string, start: number, end: number): ParsedStringResult {
  const quote = src.charCodeAt(start);
  const isBacktick = quote === 96; // '`'
  let i = start + 1;
  let out = '';
  let tooLong = false;

  while (i < end) {
    const ch = src.charCodeAt(i);

    if (ch === quote) {
      return {
        kind: tooLong ? 'too_long' : 'string',
        value: tooLong ? '' : out,
        end: i + 1,
      };
    }

    if (!isBacktick && (ch === 10 || ch === 13)) {
      return { kind: 'unterminated', value: '', end: i };
    }

    if (isBacktick && ch === 36 && i + 1 < end && src.charCodeAt(i + 1) === 123) {
      // `${` inside template literal => dynamic expression
      const tmplEnd = skipDynamicTemplateTail(src, i + 2, end);
      return { kind: 'dynamic', value: '', end: tmplEnd };
    }

    if (ch === 92 && i + 1 < end) {
      // '\' escape
      const esc = src.charCodeAt(i + 1);
      let decoded = '';
      let advance = 2;

      if (esc === 110) decoded = '\n'; // \n
      else if (esc === 114) decoded = '\r'; // \r
      else if (esc === 116) decoded = '\t'; // \t
      else if (esc === 98) decoded = '\b'; // \b
      else if (esc === 102) decoded = '\f'; // \f
      else if (esc === 118) decoded = '\v'; // \v
      else if (esc === 48) decoded = '\0'; // \0
      else if (esc === 10) decoded = ''; // line continuation \<LF>
      else if (esc === 13) {
        decoded = '';
        if (i + 2 < end && src.charCodeAt(i + 2) === 10) advance = 3; // \<CRLF>
      } else if (esc === 120 && i + 3 < end) {
        // \xHH
        const h1 = src.charCodeAt(i + 2);
        const h2 = src.charCodeAt(i + 3);
        if (isHexDigit(h1) && isHexDigit(h2)) {
          decoded = String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
          advance = 4;
        } else {
          decoded = 'x';
        }
      } else if (esc === 117) {
        // \uHHHH or \u{H...}
        if (i + 2 < end && src.charCodeAt(i + 2) === 123) {
          const closeBrace = src.indexOf('}', i + 3);
          if (closeBrace !== -1 && closeBrace < end && closeBrace - (i + 3) >= 1 && closeBrace - (i + 3) <= 6) {
            const hex = src.slice(i + 3, closeBrace);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              const cp = parseInt(hex, 16);
              if (cp <= 0x10ffff) {
                decoded = String.fromCodePoint(cp);
                advance = closeBrace - i + 1;
              } else {
                decoded = 'u';
              }
            } else {
              decoded = 'u';
            }
          } else {
            decoded = 'u';
          }
        } else if (i + 5 < end) {
          const hex = src.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            decoded = String.fromCharCode(parseInt(hex, 16));
            advance = 6;
          } else {
            decoded = 'u';
          }
        } else {
          decoded = 'u';
        }
      } else {
        decoded = src[i + 1];
      }

      if (!tooLong) {
        if (out.length + decoded.length > MAX_LITERAL_LEN) tooLong = true;
        else out += decoded;
      }
      i += advance;
      continue;
    }

    if (!tooLong) {
      if (out.length + 1 > MAX_LITERAL_LEN) tooLong = true;
      else out += src[i];
    }
    i++;
  }

  return { kind: 'unterminated', value: '', end };
}

/** Advance past the remainder of a template literal starting inside `${...}`. */
function skipDynamicTemplateTail(src: string, start: number, end: number): number {
  let i = start;
  let braceDepth = 1;
  const limit = Math.min(end, start + MAX_ARG_SCAN_SPAN);

  while (i < limit) {
    const ch = src.charCodeAt(i);
    if (braceDepth > 0) {
      if (ch === 39 || ch === 34) {
        i = skipSimpleString(src, i, limit);
        continue;
      }
      if (ch === 96) {
        const res = parseJsStringLiteral(src, i, limit);
        i = res.end;
        continue;
      }
      if (ch === 47 && i + 1 < limit) {
        const next = src.charCodeAt(i + 1);
        if (next === 47 || next === 42) {
          i = skipWsAndComments(src, i, limit);
          continue;
        }
      }
      if (ch === 123) braceDepth++;
      else if (ch === 125) braceDepth--;
      i++;
    } else {
      if (ch === 92) {
        i += 2;
        continue;
      }
      if (ch === 96) return i + 1;
      if (ch === 36 && i + 1 < limit && src.charCodeAt(i + 1) === 123) {
        braceDepth = 1;
        i += 2;
        continue;
      }
      i++;
    }
  }
  return i;
}

function skipSimpleString(src: string, start: number, end: number): number {
  const quote = src.charCodeAt(start);
  let i = start + 1;
  while (i < end) {
    const ch = src.charCodeAt(i);
    if (ch === 92) {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === 10 || ch === 13) return i;
    i++;
  }
  return end;
}

function skipRegexLiteral(src: string, start: number, end: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < end) {
    const ch = src.charCodeAt(i);
    if (ch === 92) {
      i += 2;
      continue;
    }
    if (ch === 10 || ch === 13) return i;
    if (ch === 91) inClass = true; // [
    else if (ch === 93) inClass = false; // ]
    else if (ch === 47 && !inClass) {
      i++;
      while (i < end && isIdentStart(src.charCodeAt(i))) i++;
      return i;
    }
    i++;
  }
  return end;
}

/** Skip a single balanced JS expression up to top-level `,` or `closingChar` (bounded). */
function skipBalancedValue(src: string, start: number, end: number, closingChar: number): number {
  let i = start;
  const limit = Math.min(end, start + MAX_ARG_SCAN_SPAN);
  let paren = 0;
  let bracket = 0;
  let brace = 0;

  while (i < limit) {
    i = skipWsAndComments(src, i, limit);
    if (i >= limit) break;
    const ch = src.charCodeAt(i);
    if (paren === 0 && bracket === 0 && brace === 0 && (ch === 44 || ch === closingChar)) {
      return i;
    }
    if (ch === 39 || ch === 34) {
      i = skipSimpleString(src, i, limit);
      continue;
    }
    if (ch === 96) {
      const r = parseJsStringLiteral(src, i, limit);
      i = r.end;
      continue;
    }
    if (ch === 40) paren++;
    else if (ch === 41) {
      if (paren > 0) paren--;
      else return i;
    } else if (ch === 91) bracket++;
    else if (ch === 93) {
      if (bracket > 0) bracket--;
      else return i;
    } else if (ch === 123) brace++;
    else if (ch === 125) {
      if (brace > 0) brace--;
      else return i;
    }
    i++;
  }
  return i;
}

type ParsedArg =
  | { kind: 'nullish'; end: number }
  | { kind: 'string'; value: string; end: number }
  | { kind: 'array'; values: string[]; hasDynamic: boolean; end: number }
  | { kind: 'object'; titles: string[]; book?: string | null; hasDynamic: boolean; hasBookDynamic: boolean; end: number }
  | { kind: 'skip'; end: number }
  | { kind: 'dynamic'; end: number };

function isArgTerminator(code: number): boolean {
  return code === 44 || code === 41; // ',' or ')'
}

function parseStaticArray(src: string, start: number, end: number): ParsedArg {
  const limit = Math.min(end, start + MAX_ARG_SCAN_SPAN);
  let i = start + 1; // past '['
  const values: string[] = [];
  let hasDynamic = false;
  let items = 0;

  while (i < limit) {
    i = skipWsAndComments(src, i, limit);
    if (i >= limit) return { kind: 'dynamic', end: i };
    const ch = src.charCodeAt(i);
    if (ch === 93) {
      // ']'
      return { kind: 'array', values, hasDynamic, end: i + 1 };
    }
    if (++items > MAX_ARRAY_ITEMS) {
      return { kind: 'array', values, hasDynamic, end: skipBalancedValue(src, i, limit, 93) };
    }

    if (ch === 39 || ch === 34 || ch === 96) {
      const str = parseJsStringLiteral(src, i, limit);
      const after = skipWsAndComments(src, str.end, limit);
      const nextCh = after < limit ? src.charCodeAt(after) : -1;
      if (str.kind === 'string' && (nextCh === 44 || nextCh === 93)) {
        if (str.value.length > 0) values.push(str.value);
        i = nextCh === 44 ? after + 1 : after;
        continue;
      }
      if (str.kind === 'too_long' && (nextCh === 44 || nextCh === 93)) {
        i = nextCh === 44 ? after + 1 : after;
        continue;
      }
      hasDynamic = true;
      const skipped = skipBalancedValue(src, after, limit, 93);
      if (skipped < limit && src.charCodeAt(skipped) === 44) i = skipped + 1;
      else i = skipped;
      continue;
    }

    // Dynamic or non-string element
    hasDynamic = true;
    const skipped = skipBalancedValue(src, i, limit, 93);
    if (skipped < limit && src.charCodeAt(skipped) === 44) i = skipped + 1;
    else i = skipped;
  }

  return { kind: 'dynamic', end: i };
}

function parseStaticObject(src: string, start: number, end: number): ParsedArg {
  const limit = Math.min(end, start + MAX_ARG_SCAN_SPAN);
  let i = start + 1; // past '{'
  const titles: string[] = [];
  const seenTitles = new Set<string>();
  let book: string | null | undefined = undefined;
  let hasDynamic = false;
  let hasBookDynamic = false;
  let props = 0;

  const pushTitle = (t: string) => {
    if (t.length > 0 && !seenTitles.has(t)) {
      seenTitles.add(t);
      titles.push(t);
    }
  };

  while (i < limit) {
    i = skipWsAndComments(src, i, limit);
    if (i >= limit) return { kind: 'dynamic', end: i };
    const ch = src.charCodeAt(i);
    if (ch === 125) {
      // '}'
      return { kind: 'object', titles, book, hasDynamic, hasBookDynamic, end: i + 1 };
    }
    if (++props > MAX_OBJECT_PROPS) {
      hasDynamic = true;
      const skipped = skipBalancedValue(src, i, limit, 125);
      const endPos = skipped < limit && src.charCodeAt(skipped) === 125 ? skipped + 1 : skipped;
      return { kind: 'object', titles, book, hasDynamic, hasBookDynamic, end: endPos };
    }

    // Spread `...expr`
    if (ch === 46 && i + 2 < limit && src.charCodeAt(i + 1) === 46 && src.charCodeAt(i + 2) === 46) {
      hasDynamic = true;
      const skipped = skipBalancedValue(src, i + 3, limit, 125);
      i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
      continue;
    }

    // Parse property key
    let propKey = '';
    if (isIdentStart(ch)) {
      const kStart = i;
      i++;
      while (i < limit && isIdentPart(src.charCodeAt(i))) i++;
      propKey = src.slice(kStart, i);
    } else if (ch === 39 || ch === 34) {
      const ks = parseJsStringLiteral(src, i, limit);
      if (ks.kind === 'string') propKey = ks.value;
      i = ks.end;
    } else {
      // Computed property `[expr]` or unexpected token
      hasDynamic = true;
      const skipped = skipBalancedValue(src, i, limit, 125);
      i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
      continue;
    }

    i = skipWsAndComments(src, i, limit);
    if (i >= limit) return { kind: 'dynamic', end: i };

    // Shorthand property `{ comment }` -> dynamic variable
    if (src.charCodeAt(i) === 44 || src.charCodeAt(i) === 125) {
      if (TITLE_PROP_KEYS.has(propKey)) hasDynamic = true;
      if (BOOK_PROP_KEYS.has(propKey)) {
        hasDynamic = true;
        hasBookDynamic = true;
      }
      if (src.charCodeAt(i) === 44) i++;
      continue;
    }

    if (src.charCodeAt(i) !== 58) {
      // Not ':' (e.g. method shorthand)
      const skipped = skipBalancedValue(src, i, limit, 125);
      i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
      continue;
    }
    i++; // past ':'
    i = skipWsAndComments(src, i, limit);
    if (i >= limit) return { kind: 'dynamic', end: i };

    const valCh = src.charCodeAt(i);
    if (TITLE_PROP_KEYS.has(propKey)) {
      if (valCh === 39 || valCh === 34 || valCh === 96) {
        const str = parseJsStringLiteral(src, i, limit);
        const after = skipWsAndComments(src, str.end, limit);
        const nextCh = after < limit ? src.charCodeAt(after) : -1;
        if (str.kind === 'string' && (nextCh === 44 || nextCh === 125)) {
          pushTitle(str.value);
          i = nextCh === 44 ? after + 1 : after;
          continue;
        }
        if (str.kind === 'too_long' && (nextCh === 44 || nextCh === 125)) {
          i = nextCh === 44 ? after + 1 : after;
          continue;
        }
        hasDynamic = true;
        const skipped = skipBalancedValue(src, after, limit, 125);
        i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
        continue;
      }
      if (valCh === 91) {
        const arr = parseStaticArray(src, i, limit);
        const after = skipWsAndComments(src, arr.end, limit);
        const nextCh = after < limit ? src.charCodeAt(after) : -1;
        if (arr.kind === 'array' && (nextCh === 44 || nextCh === 125)) {
          for (const v of arr.values) pushTitle(v);
          if (arr.hasDynamic) hasDynamic = true;
          i = nextCh === 44 ? after + 1 : after;
          continue;
        }
        hasDynamic = true;
        const skipped = skipBalancedValue(src, after, limit, 125);
        i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
        continue;
      }
      hasDynamic = true;
      const skipped = skipBalancedValue(src, i, limit, 125);
      i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
      continue;
    }

    if (BOOK_PROP_KEYS.has(propKey)) {
      if (valCh === 39 || valCh === 34 || valCh === 96) {
        const str = parseJsStringLiteral(src, i, limit);
        const after = skipWsAndComments(src, str.end, limit);
        const nextCh = after < limit ? src.charCodeAt(after) : -1;
        if (str.kind === 'string' && (nextCh === 44 || nextCh === 125)) {
          book = str.value.length > 0 ? str.value : null;
          i = nextCh === 44 ? after + 1 : after;
          continue;
        }
        hasDynamic = true;
        hasBookDynamic = true;
        const skipped = skipBalancedValue(src, after, limit, 125);
        i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
        continue;
      }
      if (isIdentStart(valCh)) {
        const idStart = i;
        let idEnd = i + 1;
        while (idEnd < limit && isIdentPart(src.charCodeAt(idEnd))) idEnd++;
        const ident = src.slice(idStart, idEnd);
        const after = skipWsAndComments(src, idEnd, limit);
        const nextCh = after < limit ? src.charCodeAt(after) : -1;
        if ((ident === 'null' || ident === 'undefined') && (nextCh === 44 || nextCh === 125)) {
          book = null;
          i = nextCh === 44 ? after + 1 : after;
          continue;
        }
      }
      hasDynamic = true;
      hasBookDynamic = true;
      const skipped = skipBalancedValue(src, i, limit, 125);
      i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
      continue;
    }

    // Unrelated option property: skip cleanly
    const skipped = skipBalancedValue(src, i, limit, 125);
    i = skipped < limit && src.charCodeAt(skipped) === 44 ? skipped + 1 : skipped;
  }

  return { kind: 'dynamic', end: i };
}

function parseSingleArgument(src: string, start: number, end: number): ParsedArg {
  const i = skipWsAndComments(src, start, end);
  if (i >= end) return { kind: 'dynamic', end: i };
  const ch = src.charCodeAt(i);

  // String literal ('...', "...", `...`)
  if (ch === 39 || ch === 34 || ch === 96) {
    const str = parseJsStringLiteral(src, i, end);
    const after = skipWsAndComments(src, str.end, end);
    const nextCh = after < end ? src.charCodeAt(after) : -1;
    if (str.kind === 'string' && isArgTerminator(nextCh)) {
      if (str.value.length === 0) return { kind: 'nullish', end: after };
      return { kind: 'string', value: str.value, end: after };
    }
    if (str.kind === 'too_long' && isArgTerminator(nextCh)) {
      return { kind: 'skip', end: after };
    }
    return { kind: 'dynamic', end: str.end };
  }

  // `null` / `undefined`
  if (isIdentStart(ch)) {
    let idEnd = i + 1;
    while (idEnd < end && isIdentPart(src.charCodeAt(idEnd))) idEnd++;
    const ident = src.slice(i, idEnd);
    const after = skipWsAndComments(src, idEnd, end);
    const nextCh = after < end ? src.charCodeAt(after) : -1;
    if ((ident === 'null' || ident === 'undefined') && isArgTerminator(nextCh)) {
      return { kind: 'nullish', end: after };
    }
    return { kind: 'dynamic', end: idEnd };
  }

  // Array literal `[...]`
  if (ch === 91) {
    const arr = parseStaticArray(src, i, end);
    if (arr.kind === 'array') {
      const after = skipWsAndComments(src, arr.end, end);
      const nextCh = after < end ? src.charCodeAt(after) : -1;
      if (isArgTerminator(nextCh)) {
        return { ...arr, end: after };
      }
    }
    return { kind: 'dynamic', end: arr.end };
  }

  // Shallow object literal `{...}`
  if (ch === 123) {
    const obj = parseStaticObject(src, i, end);
    if (obj.kind === 'object') {
      const after = skipWsAndComments(src, obj.end, end);
      const nextCh = after < end ? src.charCodeAt(after) : -1;
      if (isArgTerminator(nextCh)) {
        return { ...obj, end: after };
      }
    }
    return { kind: 'dynamic', end: obj.end };
  }

  return { kind: 'dynamic', end: i };
}

interface ScanState {
  refs: EjsCallSite[];
  hasDynamic: boolean;
  inspections: number;
  macroClosedMiss: boolean;
}

function pushRef(state: ScanState, fn: string, bookArg: string | null, titleArg: string): void {
  if (state.refs.length >= MAX_CALLS_PER_ENTRY) return;
  if (!titleArg || titleArg.length > MAX_LITERAL_LEN) return;
  if (bookArg !== null && bookArg.length > MAX_LITERAL_LEN) return;
  state.refs.push({ fn, bookArg, titleArg });
}

function emitTitleArg(state: ScanState, fn: string, bookArg: string | null, arg: ParsedArg): void {
  if (arg.kind === 'string') {
    pushRef(state, fn, bookArg, arg.value);
    return;
  }
  if (arg.kind === 'array') {
    if (arg.hasDynamic) state.hasDynamic = true;
    for (const t of arg.values) {
      if (state.refs.length >= MAX_CALLS_PER_ENTRY) break;
      pushRef(state, fn, bookArg, t);
    }
    return;
  }
  if (arg.kind === 'object') {
    if (arg.hasDynamic) state.hasDynamic = true;
    if (arg.hasBookDynamic) return;
    const effectiveBook = bookArg !== null ? bookArg : (arg.book ?? null);
    for (const t of arg.titles) {
      if (state.refs.length >= MAX_CALLS_PER_ENTRY) break;
      pushRef(state, fn, effectiveBook, t);
    }
    return;
  }
  if (arg.kind === 'dynamic') {
    state.hasDynamic = true;
  }
}

/**
 * Parse arguments starting right after `(` for a matched call site.
 * Returns the cursor index to resume scanning from (strictly advancing >= openParen + 1).
 */
function parseCallArguments(src: string, openParen: number, end: number, fn: string, state: ScanState): number {
  const afterOpen = skipWsAndComments(src, openParen + 1, end);
  if (afterOpen >= end) return end;

  // Empty call `fn()`
  if (src.charCodeAt(afterOpen) === 41) return afterOpen + 1;

  const arg0 = parseSingleArgument(src, afterOpen, end);
  if (arg0.kind === 'dynamic') {
    state.hasDynamic = true;
    // Resume right after '(' so nested static calls inside dynamic args are still scanned in O(n)
    return openParen + 1;
  }

  if (arg0.end >= end) return arg0.end;
  const sep0 = src.charCodeAt(arg0.end);

  // 1-argument call: `fn(arg0)`
  if (sep0 === 41) {
    if (arg0.kind !== 'nullish' && arg0.kind !== 'skip') {
      emitTitleArg(state, fn, null, arg0);
    }
    return arg0.end + 1;
  }

  if (sep0 !== 44) {
    state.hasDynamic = true;
    return openParen + 1;
  }

  // After `,`, check for trailing comma `fn(arg0,)`
  const afterComma = skipWsAndComments(src, arg0.end + 1, end);
  if (afterComma >= end) return end;
  if (src.charCodeAt(afterComma) === 41) {
    if (arg0.kind !== 'nullish' && arg0.kind !== 'skip') {
      emitTitleArg(state, fn, null, arg0);
    }
    return afterComma + 1;
  }

  // 2-argument (or 2+ argument) call: `fn(bookArg, titleArg, ...)`
  let bookArg: string | null;
  if (arg0.kind === 'nullish') {
    bookArg = null;
  } else if (arg0.kind === 'string') {
    bookArg = arg0.value;
  } else {
    // 1st arg of a 2-arg call must be nullish or static string literal
    if (arg0.kind !== 'skip') state.hasDynamic = true;
    return openParen + 1;
  }

  const arg1 = parseSingleArgument(src, afterComma, end);
  if (arg1.kind === 'dynamic') {
    state.hasDynamic = true;
    return afterComma;
  }

  if (arg1.kind !== 'nullish' && arg1.kind !== 'skip') {
    emitTitleArg(state, fn, bookArg, arg1);
  }

  if (arg1.end < end && src.charCodeAt(arg1.end) === 41) {
    return arg1.end + 1;
  }
  return arg1.end;
}

/**
 * Linear O(n) comment- and string-aware JS/EJS block scanner.
 * When `scanEmbeddedEjsInStrings` is true (inside `<script>`), `<% ... %>`
 * tags nested inside JS string literals are also scanned as EJS blocks.
 */
function scanJsBlock(
  src: string,
  start: number,
  end: number,
  state: ScanState,
  scanEmbeddedEjsInStrings: boolean,
): void {
  let i = start;
  let prevTokenKind: 'start' | 'ident' | 'dot' | 'op' | 'close' = 'start';
  let prevIdent = '';
  let chainValid = false; // true when preceding `.` came from an allowed receiver chain
  let canStartRegex = true;

  // Stack of brace depths for template literal `${...}` expressions
  const templateBraceStack: number[] = [];

  while (i < end) {
    if (state.refs.length >= MAX_CALLS_PER_ENTRY || state.inspections >= MAX_CALL_INSPECTIONS) {
      return;
    }

    const ch = src.charCodeAt(i);

    // Whitespace
    if (isWhitespace(ch)) {
      i++;
      continue;
    }

    // Inside <script>, skip EJS comment tags `<%# ... %>` directly
    if (
      scanEmbeddedEjsInStrings &&
      ch === 60 &&
      i + 2 < end &&
      src.charCodeAt(i + 1) === 37 &&
      src.charCodeAt(i + 2) === 35
    ) {
      const close = src.indexOf('%>', i + 3);
      i = close === -1 || close >= end ? end : close + 2;
      continue;
    }

    // Comments or `/` / regex literal
    if (ch === 47) {
      if (i + 1 < end) {
        const next = src.charCodeAt(i + 1);
        if (next === 47) {
          // Line comment `//...`
          i += 2;
          while (i < end && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++;
          continue;
        }
        if (next === 42) {
          // Block comment `/*...*/`
          const close = src.indexOf('*/', i + 2);
          if (close === -1 || close + 2 > end) return;
          i = close + 2;
          continue;
        }
      }
      if (canStartRegex) {
        i = skipRegexLiteral(src, i, end);
        prevTokenKind = 'close';
        prevIdent = '';
        chainValid = false;
        canStartRegex = false;
        continue;
      }
      i++;
      prevTokenKind = 'op';
      prevIdent = '';
      chainValid = false;
      canStartRegex = true;
      continue;
    }

    // Single or double quoted string literals
    if (ch === 39 || ch === 34) {
      const strEnd = skipSimpleString(src, i, end);
      if (scanEmbeddedEjsInStrings && strEnd - i > 6) {
        scanEmbeddedEjsTags(src, i + 1, strEnd - 1, state);
      }
      i = strEnd;
      prevTokenKind = 'close';
      prevIdent = '';
      chainValid = false;
      canStartRegex = false;
      continue;
    }

    // Template literal start `` `... ``
    if (ch === 96) {
      i++;
      const segStart = i;
      while (i < end) {
        const tc = src.charCodeAt(i);
        if (tc === 92) {
          i += 2;
          continue;
        }
        if (tc === 96) {
          if (scanEmbeddedEjsInStrings && i - segStart > 4) {
            scanEmbeddedEjsTags(src, segStart, i, state);
          }
          i++;
          break;
        }
        if (tc === 36 && i + 1 < end && src.charCodeAt(i + 1) === 123) {
          if (scanEmbeddedEjsInStrings && i - segStart > 4) {
            scanEmbeddedEjsTags(src, segStart, i, state);
          }
          if (templateBraceStack.length < MAX_TEMPLATE_DEPTH) {
            templateBraceStack.push(0);
          }
          i += 2;
          prevTokenKind = 'op';
          prevIdent = '';
          chainValid = false;
          canStartRegex = true;
          break;
        }
        i++;
      }
      if (templateBraceStack.length === 0) {
        prevTokenKind = 'close';
        prevIdent = '';
        chainValid = false;
        canStartRegex = false;
      }
      continue;
    }

    // Track `{` and `}` for active template `${...}` expressions
    if (ch === 123) {
      if (templateBraceStack.length > 0) {
        templateBraceStack[templateBraceStack.length - 1]++;
      }
      i++;
      prevTokenKind = 'op';
      prevIdent = '';
      chainValid = false;
      canStartRegex = true;
      continue;
    }

    if (ch === 125) {
      if (templateBraceStack.length > 0) {
        const top = templateBraceStack[templateBraceStack.length - 1];
        if (top > 0) {
          templateBraceStack[templateBraceStack.length - 1] = top - 1;
          i++;
          prevTokenKind = 'close';
          prevIdent = '';
          chainValid = false;
          canStartRegex = true;
          continue;
        }
        // Closing `}` of `${...}` -> resume scanning template literal text
        templateBraceStack.pop();
        i++;
        const segStart = i;
        while (i < end) {
          const tc = src.charCodeAt(i);
          if (tc === 92) {
            i += 2;
            continue;
          }
          if (tc === 96) {
            if (scanEmbeddedEjsInStrings && i - segStart > 4) {
              scanEmbeddedEjsTags(src, segStart, i, state);
            }
            i++;
            break;
          }
          if (tc === 36 && i + 1 < end && src.charCodeAt(i + 1) === 123) {
            if (scanEmbeddedEjsInStrings && i - segStart > 4) {
              scanEmbeddedEjsTags(src, segStart, i, state);
            }
            if (templateBraceStack.length < MAX_TEMPLATE_DEPTH) {
              templateBraceStack.push(0);
            }
            i += 2;
            prevTokenKind = 'op';
            prevIdent = '';
            chainValid = false;
            canStartRegex = true;
            break;
          }
          i++;
        }
        if (templateBraceStack.length === 0) {
          prevTokenKind = 'close';
          prevIdent = '';
          chainValid = false;
          canStartRegex = false;
        }
        continue;
      }
      i++;
      prevTokenKind = 'close';
      prevIdent = '';
      chainValid = false;
      canStartRegex = true;
      continue;
    }

    // Optional chaining `?.` or member access `.`
    if (ch === 46) {
      // '.' (ignore spread '...' or numeric '.5')
      if (i + 1 < end && src.charCodeAt(i + 1) === 46) {
        i += 2;
        if (i < end && src.charCodeAt(i) === 46) i++;
        prevTokenKind = 'op';
        prevIdent = '';
        chainValid = false;
        canStartRegex = true;
        continue;
      }
      // '.' preserves receiver chain validity only if previous token was a valid receiver identifier
      chainValid = prevTokenKind === 'ident' && chainValid;
      prevTokenKind = 'dot';
      prevIdent = '';
      canStartRegex = false;
      i++;
      continue;
    }

    if (ch === 63 && i + 1 < end && src.charCodeAt(i + 1) === 46 && !(i + 2 < end && src.charCodeAt(i + 2) >= 48 && src.charCodeAt(i + 2) <= 57)) {
      // '?.' optional chaining
      chainValid = prevTokenKind === 'ident' && chainValid;
      prevTokenKind = 'dot';
      prevIdent = '';
      canStartRegex = false;
      i += 2;
      continue;
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const idStart = i;
      i++;
      while (i < end && isIdentPart(src.charCodeAt(i))) i++;
      const ident = src.slice(idStart, i);

      const isMember = prevTokenKind === 'dot';
      const isDecl = prevTokenKind === 'ident' && prevIdent === 'function';
      const receiverOk = isMember ? chainValid : !isDecl;

      if (receiverOk && TARGET_FUNCTIONS.has(ident)) {
        const nextPos = skipWsAndComments(src, i, end);
        if (nextPos < end && src.charCodeAt(nextPos) === 40) {
          // Matched call site `ident(...)`
          state.inspections++;
          i = parseCallArguments(src, nextPos, end, ident, state);
          prevTokenKind = 'close';
          prevIdent = '';
          chainValid = false;
          canStartRegex = false;
          continue;
        }
      }

      // Update receiver chain state for potential subsequent `.method(...)`
      if (isMember) {
        chainValid = chainValid && ALLOWED_RECEIVERS.has(ident);
      } else {
        chainValid = !isDecl && ALLOWED_RECEIVERS.has(ident);
      }
      prevTokenKind = 'ident';
      prevIdent = ident;
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(ident);
      continue;
    }

    // Numbers
    if (ch >= 48 && ch <= 57) {
      i++;
      while (i < end && (isIdentPart(src.charCodeAt(i)) || src.charCodeAt(i) === 46)) i++;
      prevTokenKind = 'close';
      prevIdent = '';
      chainValid = false;
      canStartRegex = false;
      continue;
    }

    // Closing parens / brackets
    if (ch === 41 || ch === 93) {
      i++;
      prevTokenKind = 'close';
      prevIdent = '';
      chainValid = false;
      canStartRegex = false;
      continue;
    }

    // Any other punctuation / operator
    i++;
    prevTokenKind = 'op';
    prevIdent = '';
    chainValid = false;
    canStartRegex = true;
  }
}

/** Scan `<% ... %>` and `{{getwi::...}}` embedded inside `<script>` string literals. */
function scanEmbeddedEjsTags(src: string, start: number, end: number, state: ScanState): void {
  let i = start;
  while (i < end) {
    if (state.refs.length >= MAX_CALLS_PER_ENTRY || state.inspections >= MAX_CALL_INSPECTIONS) return;
    const ch = src.charCodeAt(i);
    if (ch === 60 && i + 1 < end && src.charCodeAt(i + 1) === 37) {
      const mod = i + 2 < end ? src.charCodeAt(i + 2) : -1;
      if (mod === 37) {
        i += 3;
        continue;
      }
      const close = src.indexOf('%>', i + 2);
      if (close === -1 || close >= end) return;
      if (mod === 35) {
        i = close + 2;
        continue;
      }
      let bodyStart = i + 2;
      if (mod === 61 || mod === 45 || mod === 95) bodyStart++;
      let bodyEnd = close;
      if (bodyEnd > bodyStart) {
        const trail = src.charCodeAt(bodyEnd - 1);
        if (trail === 45 || trail === 95) bodyEnd--;
      }
      scanJsBlock(src, bodyStart, bodyEnd, state, false);
      i = close + 2;
      continue;
    }
    if (ch === 123 && i + 1 < end && src.charCodeAt(i + 1) === 123) {
      i = tryParseGetwiMacro(src, i, end, state);
      continue;
    }
    i++;
  }
}

/** Case-insensitive match of `<script` followed by whitespace, `>`, or `/`. */
function isScriptOpenTag(src: string, idx: number, end: number): boolean {
  if (idx + 7 >= end) return false;
  if (
    src.charCodeAt(idx) !== 60 || // '<'
    (src.charCodeAt(idx + 1) | 32) !== 115 || // 's'
    (src.charCodeAt(idx + 2) | 32) !== 99 || // 'c'
    (src.charCodeAt(idx + 3) | 32) !== 114 || // 'r'
    (src.charCodeAt(idx + 4) | 32) !== 105 || // 'i'
    (src.charCodeAt(idx + 5) | 32) !== 112 || // 'p'
    (src.charCodeAt(idx + 6) | 32) !== 116 // 't'
  ) {
    return false;
  }
  const after = src.charCodeAt(idx + 7);
  return isWhitespace(after) || after === 62 || after === 47; // ws, '>', '/'
}

/** Find end of opening `<script ...>` tag (returns `{ bodyStart, selfClosing }` or null). */
function findScriptOpenEnd(src: string, idx: number, end: number): { bodyStart: number; selfClosing: boolean } | null {
  let i = idx + 7;
  const limit = Math.min(end, idx + 2048);
  while (i < limit) {
    const ch = src.charCodeAt(i);
    if (ch === 39 || ch === 34) {
      i = skipSimpleString(src, i, limit);
      continue;
    }
    if (ch === 62) {
      // '>'
      const selfClosing = i > idx + 7 && src.charCodeAt(i - 1) === 47;
      return { bodyStart: i + 1, selfClosing };
    }
    i++;
  }
  return null;
}

/** Find `</script>` closing tag linearly (case-insensitive). */
function findScriptClose(src: string, start: number, end: number): { bodyEnd: number; nextPos: number } | null {
  let i = start;
  while (i < end) {
    const lt = src.indexOf('</', i);
    if (lt === -1 || lt + 8 >= end) return null;
    if (
      (src.charCodeAt(lt + 2) | 32) === 115 && // s
      (src.charCodeAt(lt + 3) | 32) === 99 && // c
      (src.charCodeAt(lt + 4) | 32) === 114 && // r
      (src.charCodeAt(lt + 5) | 32) === 105 && // i
      (src.charCodeAt(lt + 6) | 32) === 112 && // p
      (src.charCodeAt(lt + 7) | 32) === 116 // t
    ) {
      let j = lt + 8;
      while (j < end && isWhitespace(src.charCodeAt(j))) j++;
      if (j < end && src.charCodeAt(j) === 62) {
        return { bodyEnd: lt, nextPos: j + 1 };
      }
    }
    i = lt + 2;
  }
  return null;
}

/** Parse a `{{getwi::...}}` macro starting at `{{`. Returns next index to continue from. */
function tryParseGetwiMacro(src: string, openIdx: number, end: number, state: ScanState): number {
  let p = openIdx + 2;
  // Skip template comments `{{!-- ... --}}` and `{{// ... }}`
  if (p + 2 < end && src.charCodeAt(p) === 33 && src.charCodeAt(p + 1) === 45 && src.charCodeAt(p + 2) === 45) {
    const close = src.indexOf('--}}', p + 3);
    return close === -1 || close >= end ? openIdx + 2 : close + 4;
  }
  if (p + 1 < end && src.charCodeAt(p) === 47 && src.charCodeAt(p + 1) === 47) {
    const close = src.indexOf('}}', p + 2);
    return close === -1 || close >= end ? openIdx + 2 : close + 2;
  }

  while (p < end && isWhitespace(src.charCodeAt(p))) p++;

  // Match `getwi` case-insensitively followed by optional whitespace and `::`
  if (
    p + 7 > end ||
    (src.charCodeAt(p) | 32) !== 103 || // g
    (src.charCodeAt(p + 1) | 32) !== 101 || // e
    (src.charCodeAt(p + 2) | 32) !== 116 || // t
    (src.charCodeAt(p + 3) | 32) !== 119 || // w
    (src.charCodeAt(p + 4) | 32) !== 105 // i
  ) {
    return openIdx + 2;
  }

  let q = p + 5;
  while (q < end && isWhitespace(src.charCodeAt(q))) q++;
  if (q + 1 >= end || src.charCodeAt(q) !== 58 || src.charCodeAt(q + 1) !== 58) {
    return openIdx + 2;
  }

  if (state.macroClosedMiss) return openIdx + 2;

  const argStart = q + 2;
  if (src.indexOf('}}', argStart) === -1) {
    state.macroClosedMiss = true;
    return openIdx + 2;
  }

  const limit = Math.min(end, openIdx + MAX_MACRO_SCAN_SPAN);
  let i = argStart;
  let depth = 1;
  let hasDynamic = false;

  while (i < limit && depth > 0) {
    const ch = src.charCodeAt(i);
    if (ch === 123 && i + 1 < limit && src.charCodeAt(i + 1) === 123) {
      // Nested `{{`
      depth++;
      hasDynamic = true;
      i += 2;
      continue;
    }
    if (ch === 125 && i + 1 < limit && src.charCodeAt(i + 1) === 125) {
      depth--;
      if (depth === 0) break;
      i += 2;
      continue;
    }
    if (
      (ch === 60 && i + 1 < limit && src.charCodeAt(i + 1) === 37) || // `<%`
      (ch === 123 && i + 1 < limit && src.charCodeAt(i + 1) === 37) // `{%`
    ) {
      hasDynamic = true;
    }
    i++;
  }

  if (depth !== 0) {
    return openIdx + 2;
  }

  state.inspections++;
  const closePos = i + 2;

  if (hasDynamic) {
    state.hasDynamic = true;
    return closePos;
  }

  const rawArgs = src.slice(argStart, i);
  const sep = rawArgs.indexOf('::');
  if (sep === -1) {
    const titleArg = rawArgs.trim();
    if (titleArg.length > 0 && titleArg.length <= MAX_LITERAL_LEN) {
      pushRef(state, 'macro:getwi', null, titleArg);
    }
  } else {
    const rawBook = rawArgs.slice(0, sep).trim();
    const titleArg = rawArgs.slice(sep + 2).trim();
    const bookArg = rawBook.length > 0 ? rawBook : null;
    if (
      titleArg.length > 0 &&
      titleArg.length <= MAX_LITERAL_LEN &&
      (bookArg === null || bookArg.length <= MAX_LITERAL_LEN)
    ) {
      pushRef(state, 'macro:getwi', bookArg, titleArg);
    }
  }

  return closePos;
}

/**
 * Extract static WorldInfo / Lorebook references from raw entry/seed text.
 *
 * Scans `<% ... %>`, `{% ... %}`, `<script ...>...</script>`, and standalone
 * `{{getwi::...}}` macros in strict O(n) time without `eval` or backtracking regexes.
 */
export function extractStaticEjsRefs(text: string): { refs: EjsCallSite[]; hasDynamic: boolean } {
  if (typeof text !== 'string' || !text) {
    return { refs: [], hasDynamic: false };
  }

  const src = text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
  const end = src.length;
  const state: ScanState = {
    refs: [],
    hasDynamic: false,
    inspections: 0,
    macroClosedMiss: false,
  };

  let i = 0;
  while (i < end) {
    if (state.refs.length >= MAX_CALLS_PER_ENTRY || state.inspections >= MAX_CALL_INSPECTIONS) {
      break;
    }

    const ch = src.charCodeAt(i);

    if (ch === 60 && i + 1 < end) {
      // '<'
      const next = src.charCodeAt(i + 1);

      // `<% ... %>` EJS block
      if (next === 37) {
        const mod = i + 2 < end ? src.charCodeAt(i + 2) : -1;
        if (mod === 37) {
          // `<%%` escaped literal `<%`
          i += 3;
          continue;
        }
        const close = src.indexOf('%>', i + 2);
        if (close === -1) {
          i += 2;
          continue;
        }
        if (mod === 35) {
          // `<%# ... %>` EJS comment
          i = close + 2;
          continue;
        }
        let bodyStart = i + 2;
        if (mod === 61 || mod === 45 || mod === 95) bodyStart++;
        let bodyEnd = close;
        if (bodyEnd > bodyStart) {
          const trail = src.charCodeAt(bodyEnd - 1);
          if (trail === 45 || trail === 95) bodyEnd--;
        }
        scanJsBlock(src, bodyStart, bodyEnd, state, false);
        i = close + 2;
        continue;
      }

      // `<script ...>...</script>` block
      if ((next | 32) === 115 && isScriptOpenTag(src, i, end)) {
        const openEnd = findScriptOpenEnd(src, i, end);
        if (openEnd) {
          if (openEnd.selfClosing) {
            i = openEnd.bodyStart;
            continue;
          }
          const closeTag = findScriptClose(src, openEnd.bodyStart, end);
          if (closeTag) {
            scanJsBlock(src, openEnd.bodyStart, closeTag.bodyEnd, state, true);
            i = closeTag.nextPos;
            continue;
          }
        }
      }
    } else if (ch === 123 && i + 1 < end) {
      // '{'
      const next = src.charCodeAt(i + 1);

      // `{% ... %}` template block
      if (next === 37) {
        const close = src.indexOf('%}', i + 2);
        if (close !== -1) {
          let bodyStart = i + 2;
          if (bodyStart < close && src.charCodeAt(bodyStart) === 45) bodyStart++;
          let bodyEnd = close;
          if (bodyEnd > bodyStart && src.charCodeAt(bodyEnd - 1) === 45) bodyEnd--;
          scanJsBlock(src, bodyStart, bodyEnd, state, false);
          i = close + 2;
          continue;
        }
      }

      // `{{getwi::...}}` standalone static macro (and `{{//...}}` / `{{!--...--}}` comments)
      if (next === 123) {
        i = tryParseGetwiMacro(src, i, end, state);
        continue;
      }
    }

    i++;
  }

  return { refs: state.refs, hasDynamic: state.hasDynamic };
}

// ---------------------------------------------------------------------------
// WorldInfo Reference Resolution & Bounded Transitive BFS
// ---------------------------------------------------------------------------

function compositeKey(book: string, uid: string): string {
  return `${book}\0${uid}`;
}

function normalizeTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeBookName(book: string): string {
  return book.trim().toLowerCase();
}

function formatEntryCallerLabel(entry: EjsScanEntry): string {
  const t = entry.title.trim();
  if (t.length > 0) return t.slice(0, 80);
  return `${entry.book}#${entry.uid}`.slice(0, 80);
}

interface BookIndex {
  exact: Map<string, EjsScanEntry[]>;
  norm: Map<string, EjsScanEntry[]>;
}

/**
 * Resolve static EJS/macro references from enabled entries and seed texts
 * (e.g. `first_mes`, alternate greetings, system prompt) to discover disabled
 * WorldInfo entries pulled in dynamically, using cycle-safe bounded BFS.
 */
export function scanEjsWorldInfoRefs(opts: {
  entries: readonly EjsScanEntry[];
  seedTexts?: readonly EjsSeedText[];
  selectedBooks?: ReadonlySet<string>;
  allBookNames?: ReadonlySet<string>;
  defaultBook?: string;
}): EjsRefScanResult {
  const referencedDisabled = new Map<string, string[]>();
  const referencedKeys: string[] = [];
  const unselectedBooks: string[] = [];
  const unselectedSet = new Set<string>();
  const dynamicCallers: string[] = [];
  const dynamicCallerSet = new Set<string>();
  let hasDynamicRefs = false;

  const entries = opts.entries ?? [];
  const seedTexts = opts.seedTexts ?? [];

  // Determine effective selected books and their input order
  const selectedBookSet: ReadonlySet<string> =
    opts.selectedBooks ?? new Set(entries.map((e) => e.book));

  const selectedBookOrder: string[] = [];
  const seenBookOrder = new Set<string>();
  const selectedBookNormMap = new Map<string, string[]>();

  const registerSelectedBook = (book: string) => {
    if (seenBookOrder.has(book)) return;
    seenBookOrder.add(book);
    selectedBookOrder.push(book);
    const nb = normalizeBookName(book);
    const list = selectedBookNormMap.get(nb);
    if (list) list.push(book);
    else selectedBookNormMap.set(nb, [book]);
  };

  for (const e of entries) {
    if (selectedBookSet.has(e.book)) registerSelectedBook(e.book);
  }
  for (const b of selectedBookSet) {
    registerSelectedBook(b);
  }

  // Index allBookNames for unselected book reporting
  const allBookNormMap = new Map<string, string[]>();
  if (opts.allBookNames) {
    for (const b of opts.allBookNames) {
      const nb = normalizeBookName(b);
      const list = allBookNormMap.get(nb);
      if (list) list.push(b);
      else allBookNormMap.set(nb, [b]);
    }
  }

  // Build per-book and global indexes over selected-book entries
  const byBook = new Map<string, BookIndex>();
  const globalNorm = new Map<string, EjsScanEntry[]>();
  const byComposite = new Map<string, EjsScanEntry>();
  const activeEntries: EjsScanEntry[] = [];

  for (const e of entries) {
    if (!selectedBookSet.has(e.book)) continue;
    const key = compositeKey(e.book, e.uid);
    if (byComposite.has(key)) continue;
    byComposite.set(key, e);
    activeEntries.push(e);

    let bIdx = byBook.get(e.book);
    if (!bIdx) {
      bIdx = { exact: new Map(), norm: new Map() };
      byBook.set(e.book, bIdx);
    }

    const exList = bIdx.exact.get(e.title);
    if (exList) exList.push(e);
    else bIdx.exact.set(e.title, [e]);

    const nt = normalizeTitle(e.title);
    if (nt) {
      const nList = bIdx.norm.get(nt);
      if (nList) nList.push(e);
      else bIdx.norm.set(nt, [e]);

      const gnList = globalNorm.get(nt);
      if (gnList) gnList.push(e);
      else globalNorm.set(nt, [e]);
    }
  }

  const resolveSelectedBook = (bookArg: string): string | null => {
    if (selectedBookSet.has(bookArg)) return bookArg;
    const matches = selectedBookNormMap.get(normalizeBookName(bookArg));
    if (matches && matches.length === 1) return matches[0];
    return null;
  };

  const resolveUnselectedKnownBook = (bookArg: string): string | null => {
    if (!opts.allBookNames) return null;
    if (opts.allBookNames.has(bookArg) && !selectedBookSet.has(bookArg)) return bookArg;
    const matches = allBookNormMap.get(normalizeBookName(bookArg));
    if (matches && matches.length === 1 && !selectedBookSet.has(matches[0])) return matches[0];
    return null;
  };

  const resolveCallTargets = (call: EjsCallSite, callerBook: string | undefined): EjsScanEntry[] => {
    if (call.bookArg !== null) {
      const resolvedBook = resolveSelectedBook(call.bookArg);
      if (!resolvedBook) {
        const unselected = resolveUnselectedKnownBook(call.bookArg);
        if (unselected && !unselectedSet.has(unselected)) {
          unselectedSet.add(unselected);
          unselectedBooks.push(unselected);
        }
        return [];
      }
      const bIdx = byBook.get(resolvedBook);
      if (!bIdx) return [];
      const exact = bIdx.exact.get(call.titleArg);
      if (exact && exact.length > 0) return exact;
      const nt = normalizeTitle(call.titleArg);
      if (nt) {
        const norm = bIdx.norm.get(nt);
        if (norm && norm.length === 1) return norm;
      }
      return [];
    }

    // Nullish bookArg disambiguation ladder:
    // (1) exact title in caller's book
    const effectiveBook = callerBook !== undefined ? resolveSelectedBook(callerBook) : null;
    if (effectiveBook) {
      const bIdx = byBook.get(effectiveBook);
      if (bIdx) {
        const exact = bIdx.exact.get(call.titleArg);
        if (exact && exact.length > 0) return exact;
        // (2) unique normalized in caller's book
        const nt = normalizeTitle(call.titleArg);
        if (nt) {
          const norm = bIdx.norm.get(nt);
          if (norm && norm.length === 1) return norm;
        }
      }
    }

    // (3) exact title in any selected book (in input book order)
    for (const bookName of selectedBookOrder) {
      const bIdx = byBook.get(bookName);
      if (!bIdx) continue;
      const exact = bIdx.exact.get(call.titleArg);
      if (exact && exact.length > 0) return exact;
    }

    // (4) globally unique normalized match across selected books ONLY if matches.length === 1
    const nt = normalizeTitle(call.titleArg);
    if (nt) {
      const matches = globalNorm.get(nt);
      if (matches && matches.length === 1) return matches;
    }

    return [];
  };

  const recordDynamicCaller = (label: string) => {
    hasDynamicRefs = true;
    if (dynamicCallers.length < MAX_DYNAMIC_CALLERS && label && !dynamicCallerSet.has(label)) {
      dynamicCallerSet.add(label);
      dynamicCallers.push(label);
    }
  };

  const recordDisabledRef = (targetKey: string, callerLabel: string) => {
    let callers = referencedDisabled.get(targetKey);
    if (!callers) {
      callers = [];
      referencedDisabled.set(targetKey, callers);
      referencedKeys.push(targetKey);
    }
    if (callers.length < MAX_CALLERS_PER_TARGET && callerLabel && !callers.includes(callerLabel)) {
      callers.push(callerLabel);
    }
  };

  interface BfsNode {
    label: string;
    content: string;
    book?: string;
    key?: string;
    depth: number;
  }

  const visited = new Set<string>();
  const queue: BfsNode[] = [];

  // Depth 0 seeds: all enabled entries in selected books
  for (const e of activeEntries) {
    if (!e.enabled) continue;
    const k = compositeKey(e.book, e.uid);
    visited.add(k);
    queue.push({
      label: formatEntryCallerLabel(e),
      content: e.content,
      book: e.book,
      key: k,
      depth: 0,
    });
  }

  // Depth 0 seeds: extra seedTexts (e.g. first_mes, alternate greetings, system prompt)
  for (const seed of seedTexts) {
    if (!seed || typeof seed.content !== 'string' || !seed.content) continue;
    const label = (seed.label || 'seed').trim().slice(0, 80) || 'seed';
    queue.push({
      label,
      content: seed.content,
      book: seed.book ?? opts.defaultBook,
      depth: 0,
    });
  }

  // Cycle-safe bounded BFS
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++];
    const extracted = extractStaticEjsRefs(node.content);
    if (extracted.hasDynamic) {
      recordDynamicCaller(node.label);
    }

    for (const call of extracted.refs) {
      const targets = resolveCallTargets(call, node.book);
      for (const target of targets) {
        const targetKey = compositeKey(target.book, target.uid);
        if (targetKey === node.key) continue; // ignore self-loop

        if (!target.enabled) {
          recordDisabledRef(targetKey, node.label);
        }

        const nextDepth = node.depth + 1;
        if (!visited.has(targetKey)) {
          visited.add(targetKey);
          if (nextDepth < MAX_TRANSITIVE_DEPTH) {
            queue.push({
              label: formatEntryCallerLabel(target),
              content: target.content,
              book: target.book,
              key: targetKey,
              depth: nextDepth,
            });
          }
        }
      }
    }
  }

  return {
    referencedDisabled,
    referencedKeys,
    count: referencedKeys.length,
    unselectedBooks,
    hasDynamicRefs,
    dynamicCallers,
  };
}
