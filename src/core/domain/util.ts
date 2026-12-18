// Pure helpers shared by the domain and runtime layers. No host dependencies.

/** Deterministic JSON serialization with sorted object keys. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => stableStringify(v === undefined ? null : v)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

// ---- SHA-256 (synchronous, UTF-8) -------------------------------------------------------------
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export function sha256(input: string): string {
  const msg = utf8(input);
  const len = msg.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLenHi);
  dv.setUint32(padded.length - 4, bitLenLo);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15], w2 = W[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}

export function hashObject(value: unknown): string {
  return sha256(stableStringify(value));
}

/** Fast 53-bit hash of a string (cyrb53), as hex: for running digests computed at every replay, where a
 *  cryptographic hash per step would cost more than the replay itself. Not for identities that are stored as keys. */
export function quickHash(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** Short hash for display/keys. */
export function shortHash(value: string): string {
  return value.slice(0, 12);
}

/** Opaque random id. Never derived from array index, display name or timestamps. */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + '_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function deepClone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/** Normalize whitespace for evidence-quote comparison. */
export function normalizeText(s: string): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** True when `quote` occurs verbatim (modulo whitespace) inside `text`, or is spans of it in order joined by an
 *  ellipsis ("A……B", "A...B": models stitch the words they cite so; live, a fighter was dropped for it). Empty quotes,
 *  and a stitched span under two characters, never match. */
export function quoteInText(quote: string, text: string): boolean {
  const q = normalizeText(quote).toLowerCase();
  if (q.length < 2) return false;
  const t = normalizeText(text).toLowerCase();
  if (t.includes(q)) return true;
  const parts = q.split(/\s*(?:…+|\.{3,}|。{3,})\s*/).filter(Boolean);
  if (parts.length < 2 || parts.some((p) => p.length < 2)) return false;
  let at = 0;
  for (const p of parts) { const i = t.indexOf(p, at); if (i < 0) return false; at = i + p.length; }
  return true;
}

export function uniq<T>(arr: Iterable<T>): T[] {
  return [...new Set(arr)];
}

/** Error carrying a stable, actionable category. */
export type EngineErrorKind =
  | 'invalid_pack'
  | 'pack_missing'
  | 'pack_outdated'
  | 'unresolved_start_time'
  | 'conflicting_transcript'
  | 'provider_failure'
  | 'invalid_model_json'
  | 'narrative_validation_failure'
  | 'stale_response'
  | 'incompatible_adapter'
  | 'stale_memory'
  | 'persistence_failure'
  | 'capacity'
  | 'cancelled'
  | 'configuration_conflict'
  | 'busy'
  | 'invalid_input';

export class EngineError extends Error {
  kind: EngineErrorKind;
  details?: unknown;
  constructor(kind: EngineErrorKind, message: string, details?: unknown) {
    super(message);
    this.kind = kind;
    this.details = details;
  }
}

/** Scene grouping: the first occurrence of the chain that `id` continues (itself when it continues nothing). */
/** Limits of one scene box: beyond these a "continuation" starts a new box (a box is one stretch of one
 *  activity in one place, not a whole afternoon). */
export const SCENE_BOX = { maxMembers: 4, maxSpanMinutes: 90 };

export type EpistemicMeta = {
  channel?: 'in_person' | 'direct_message' | 'group_channel' | 'public_media';
  channelNote?: string;
  anonymous?: true;
  unverified?: true;
};

/** Compact English metadata label for model context (empty for ordinary face-to-face occurrences). */
export function epistemicContextLabel(o: EpistemicMeta): string {
  const ch = o.channel && o.channel !== 'in_person' ? o.channel : '';
  const note = (o.channelNote || '').trim();
  const parts: string[] = [];
  if (ch || note) parts.push(`${ch || 'in_person'}${note ? ` (${note})` : ''}`);
  if (o.anonymous) parts.push('anonymous');
  if (o.unverified) parts.push('unverified');
  return parts.join(', ');
}

const RECALL_CHANNEL_ZH: Record<string, string> = {
  direct_message: '私聊',
  group_channel: '群聊',
  public_media: '公开媒体',
};

/** Compact bracketed Chinese tag for live-recall excerpts, e.g. "[飞讯私聊]" or "[论坛热帖·匿名·未核实]". */
export function epistemicRecallTag(o: EpistemicMeta): string {
  const parts: string[] = [];
  const note = (o.channelNote || '').trim();
  const ch = o.channel && o.channel !== 'in_person' ? RECALL_CHANNEL_ZH[o.channel] || '' : '';
  if (note) parts.push(note);
  else if (ch) parts.push(ch);
  if (o.anonymous && !parts.some((p) => p.includes('匿名'))) parts.push('匿名');
  if (o.unverified && !parts.some((p) => p.includes('未核实'))) parts.push('未核实');
  return parts.length ? `[${parts.join('·')}]` : '';
}

/** Would adding `next` to the box made of `members` break the box limits? */
export function breaksSceneBox(
  members: { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } }[],
  next: { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } },
): boolean {
  if (!members.length) return false;
  if (members.length >= SCENE_BOX.maxMembers) return true;
  const lo = Math.min(...members.map((m) => m.time.lo), next.time.lo);
  const hi = Math.max(...members.map((m) => m.time.hi), next.time.hi);
  if (hi - lo > SCENE_BOX.maxSpanMinutes) return true;
  const ch0 = members[0].channel || 'in_person';
  const ch1 = next.channel || 'in_person';
  if (ch0 !== ch1) return true;
  const v0 = members[0].visibility?.mode;
  const v1 = next.visibility?.mode;
  if (v0 && v1 && v0 !== v1) return true;
  const places = new Set(members.flatMap((m) => m.locations));
  if (places.size && next.locations.length && !next.locations.some((l) => places.has(l))) return true;
  return false;
}

/** Splits a continues-chain (sorted by time) into boxes that respect the limits. */
export function segmentSceneChain<T extends { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } }>(members: T[]): T[][] {
  const out: T[][] = [];
  for (const m of members) {
    const cur = out[out.length - 1];
    if (!cur || breaksSceneBox(cur, m)) out.push([m]); else cur.push(m);
  }
  return out;
}

export function sceneRoot(occs: Map<string, { continues?: string }>, id: string): string {
  let cur = id;
  const seen = new Set<string>([cur]);
  for (;;) {
    const next = occs.get(cur)?.continues;
    if (!next || seen.has(next) || !occs.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}
