// How far a reply moves story time. The reviewer reads the text: it lists each time expression of the reply and the
// player's message as evidence (time_evidence) — a time the story reaches ("now"), a stated amount of time that passes
// ("elapsed"), or a time that is only spoken of ("mentioned": a plan, an appointment, another day) — and estimates the
// end (scene_end). Whether a time is reached or only spoken of is a reading of the text, so it is the reviewer's; code
// checks each item against the text (the quote is there, its clock or duration is the one the item gives) and works
// out from the checked items how late the reply can end. An estimate past that is taken back: an overestimate is
// permanent (the clock never goes back), an underestimate is corrected by Horae's time next turn.
import type { PackTime, StoryTime } from '../domain/types';
import { DAY, formatTick, toTick } from '../domain/time';
import { normalizeText, quoteIndexInText } from '../domain/util';

/** Most a reply may advance the clock beyond what its checked evidence states (live finding: 12:10 -> 14:43 over 11
 *  short continuous replies, +20–40 min each). */
export const UNTIMED_ADVANCE_MAX = 20;
/** Minutes a reply may run on after a time it reaches before its estimated end is taken back (live: a reply ending a
 *  meal, with "都快十一点了" in it, was given 23:20). */
export const CLOCK_READING_SLACK = 10;
/** How far a stated clock may lie from the time an item gives it ("八点二十出头" is 8:20 to 8:35, not 8:50). */
const CLOCK_TOLERANCE = 15;

export interface TimeEvidence {
  quote: string;
  kind: 'now' | 'elapsed' | 'mentioned';
  /** now: the time the story reaches there (a part of the day as its span) */
  at?: { lo: PackTime; hi: PackTime } | null;
  /** elapsed: the minutes that pass */
  minutes?: number | null;
}

/** A checked item, at its place in the told order (the player's message first, then the reply). */
export interface CheckedTime { pos: number; quote: string; kind: 'now' | 'elapsed'; lo: number; hi: number; minutes: number }

const HALF_DAY = 720;
const MS_DAY = 86400000;

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 両: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function parseSmallNum(s: string): number | null {
  if (/^\d{1,2}$/.test(s)) return Number(s);
  const m = s.match(/^([零〇一二两兩両三四五六七八九])?(十)?([零〇一二两兩両三四五六七八九])?$/);
  if (!m || !s) return null;
  if (!m[2]) return m[1] && !m[3] ? CN_DIGIT[m[1]] : null;
  return (m[1] ? CN_DIGIT[m[1]] : 1) * 10 + (m[3] ? CN_DIGIT[m[3]] : 0);
}

/** Clock times written in a text, as minutes on a 12-hour dial ("八点二十" 500, "11:30 pm" 690, "三点半" 210, "午後3時半" 210).
 *  Only used to check the clock an item gives against its own quote; it decides nothing about whether the time is reached. */
export function dialClocks(text: string): number[] {
  const t = String(text ?? '').normalize('NFKC');
  const out: number[] = [];
  const push = (h: number | null, m: number | null) => {
    if (h !== null && m !== null && h >= 0 && h <= 24 && m >= 0 && m <= 59 && !(h === 24 && m > 0)) {
      out.push(((h % 12) * 60 + m) % HALF_DAY);
    }
  };
  for (const m of t.matchAll(/(\d{1,2})\s*[:：]\s*(\d{2})/g)) push(Number(m[1]), Number(m[2]));
  const N = '[零〇一二两兩両三四五六七八九十0-9]{1,3}';
  for (const m of t.matchAll(new RegExp(`(${N})[点點時时](?!間|间|辰|半[会會]|之|也|都|儿|兒)(?:(半)|(一刻)|(三刻)|零?(${N})分?)?`, 'g'))) {
    const at = m.index ?? 0;
    const before = t.slice(Math.max(0, at - 1), at);
    if (/[小半]/.test(before)) continue;
    push(parseSmallNum(m[1]), m[2] ? 30 : m[3] ? 15 : m[4] ? 45 : m[5] ? parseSmallNum(m[5]) : 0);
  }
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:o'?clock|a\.?m\.?|p\.?m\.?)/gi)) push(Number(m[1]), 0);
  for (const _ of t.matchAll(/正午/g)) push(12, 0);
  return out;
}

const maskSpan = (s: string, start: number, len: number): string => s.slice(0, start) + ' '.repeat(len) + s.slice(start + len);

function parseDurationQty(raw: string): number {
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const s = raw.replace(/[约約]/g, '');
  if (/^十[数數几幾]$/.test(s)) return 15;
  if (/^[数數几幾]十$/.test(s)) return 30;
  if (/^十[来來多余餘]$/.test(s)) return 12;
  if (s === '半') return 0.5;
  if (s === '几' || s === '幾' || s === '数' || s === '數') return 3;
  const approxTail = /[来來多余餘]$/.test(s);
  const core = approxTail ? s.slice(0, -1) : s;
  if (core.includes('十')) {
    const [a, b] = core.split('十');
    const base = (a ? CN_DIGIT[a] ?? 1 : 1) * 10 + (b ? CN_DIGIT[b] ?? 0 : 0);
    return approxTail ? base + 2 : base;
  }
  if (core.length === 2 && core[0] in CN_DIGIT && core[1] in CN_DIGIT) {
    return (CN_DIGIT[core[0]] + CN_DIGIT[core[1]]) / 2;
  }
  const single = CN_DIGIT[core];
  if (single !== undefined) return approxTail ? single + 0.5 : single;
  return 0;
}

/** Minutes the durations written in a text add up to ("走了十分钟" 10, "一个半小时" 90, "18:05 - 18:22" 17, "小一時間" 50,
 *  "half an hour" 30); null when the text has no unit of time or clock range. Only used to check an item's minutes against its quote. */
export function writtenMinutes(text: string): number | null {
  const t = String(text ?? '').normalize('NFKC');
  let work = t;
  let sum = 0;
  let matched = false;

  // Stage 1: Clock ranges ("18:05 - 18:22", "23:50 - 00:15", "9時～11時", "18時05分から18時22分") — masked after matching.
  const RANGE_RE = /(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[零〇一二两兩両三四五六七八九十]{1,3})\s*[时時点點](?!間|间|辰)\s*(?:(半)|(\d{1,2})分?)?)\s*(?:[-–—―─━~～〜至到]|\bto\b|から)\s*(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[零〇一二两兩両三四五六七八九十]{1,3})\s*[时時点點](?!間|间|辰)\s*(?:(半)|(\d{1,2})分?)?)/gi;
  for (const m of [...work.matchAll(RANGE_RE)]) {
    const at = m.index ?? 0;
    if (m[3] !== undefined && /[小半]/.test(work.slice(Math.max(0, at - 1), at))) continue;
    const h1 = m[1] !== undefined ? Number(m[1]) : parseSmallNum(m[3]);
    const m1 = m[2] !== undefined ? Number(m[2]) : m[4] ? 30 : m[5] !== undefined ? Number(m[5]) : 0;
    const h2 = m[6] !== undefined ? Number(m[6]) : parseSmallNum(m[8]);
    const m2 = m[7] !== undefined ? Number(m[7]) : m[9] ? 30 : m[10] !== undefined ? Number(m[10]) : 0;
    if (h1 === null || h2 === null) continue;
    if (h1 < 0 || h1 > 24 || m1 < 0 || m1 > 59 || (h1 === 24 && m1 > 0)) continue;
    if (h2 < 0 || h2 > 24 || m2 < 0 || m2 > 59 || (h2 === 24 && m2 > 0)) continue;
    const t1 = h1 * 60 + m1;
    const t2 = h2 * 60 + m2;
    let diff = 0;
    if (t2 > t1) diff = t2 - t1;
    else if (t2 < t1) {
      if (h1 > 12 || h2 === 0) diff = t2 + DAY - t1;
      else if (h1 <= 12 && h2 <= 12 && h2 >= 1) diff = t2 + HALF_DAY - t1;
    }
    if (diff > 0) {
      sum += diff;
      matched = true;
      work = maskSpan(work, at, m[0].length);
    }
  }

  // Stage 2: Idiomatic ZH/JP/Trad duration phrases — masked after matching so components aren't double-counted.
  const PRECEDED_BY_NUM_OR_COUNTER = /[0-9一二两兩両三四五六七八九十个個ヶかカヵケ]$/;
  const IDIOMS: { re: RegExp; mins: number; skipBefore?: RegExp }[] = [
    { re: /小一(?:小时|小時|時間)/g, mins: 50 },
    { re: /小半(?:小时|小時|時間)/g, mins: 25 },
    { re: /大半(?:小时|小時|時間)/g, mins: 50 },
    { re: /半(?:小时|小時|時間|钟头|鐘頭)/g, mins: 30, skipBefore: PRECEDED_BY_NUM_OR_COUNTER },
    { re: /一刻(?:钟|鐘)?/g, mins: 15, skipBefore: /[点點時时]$/ },
    { re: /三刻(?:钟|鐘)?/g, mins: 45, skipBefore: /[点點時时]$/ },
    { re: /一整天|丸一日|終日|终日|一日中/g, mins: 1440 },
    { re: /一整夜|一晚上?|一晩中?|通宵|彻夜|徹夜/g, mins: HALF_DAY },
    { re: /一整(?:个|個)?(?:时辰|時辰)/g, mins: 120 },
    { re: /半(?:天|日間?)/g, mins: 480, skipBefore: PRECEDED_BY_NUM_OR_COUNTER },
    { re: /半(?:[个個ヶかカヵケ])?月/g, mins: 21600, skipBefore: PRECEDED_BY_NUM_OR_COUNTER },
    { re: /半年/g, mins: 259200, skipBefore: PRECEDED_BY_NUM_OR_COUNTER },
  ];
  for (const idiom of IDIOMS) {
    for (const m of [...work.matchAll(idiom.re)]) {
      const at = m.index ?? 0;
      if (idiom.skipBefore && idiom.skipBefore.test(work.slice(Math.max(0, at - 1), at))) continue;
      sum += idiom.mins;
      matched = true;
      work = maskSpan(work, at, m[0].length);
    }
  }

  // Stage 3: Quantified CJK/JP durations with clock/date guards.
  const unit: Record<string, number> = {
    秒钟: 1 / 60, 秒鐘: 1 / 60, 秒間: 1 / 60, 秒间: 1 / 60, 秒: 1 / 60,
    分钟: 1, 分鐘: 1, 分間: 1, 分间: 1, 分: 1,
    刻钟: 15, 刻鐘: 15, 刻: 15,
    小时: 60, 小時: 60, 時間: 60, 时间: 60, 钟头: 60, 鐘頭: 60,
    时辰: 120, 時辰: 120,
    天: 1440, 日間: 1440, 日间: 1440, 日: 1440,
    夜: HALF_DAY, 晚: HALF_DAY, 晩: HALF_DAY,
    週間: 10080, 周间: 10080, 星期: 10080, 周: 10080, 週: 10080,
    月: 43200,
    年間: 525600, 年间: 525600, 年: 525600,
    second: 1 / 60, sec: 1 / 60,
    minute: 1, min: 1,
    hour: 60, hr: 60,
    day: 1440, night: HALF_DAY, week: 10080, month: 43200,
  };
  const CJK_DUR_RE = /(?:约|約)?(\d+(?:\.\d+)?|十[数數来來多余餘几幾]|[数數几幾]十|[一二两兩両三四五六七八九]?十[一二两兩両三四五六七八九]?[来來多余餘]?|[一二两兩両三四五六七八九]{1,2}|[半几幾数數])\s*(?:([个個ヶかカヵケ])\s*)?(?:[来來多余餘]\s*)?(半)?\s*(秒钟|秒鐘|秒間|秒间|秒|分钟|分鐘|分間|分间|分|刻钟|刻鐘|刻|小时|小時|時間|时间|钟头|鐘頭|时辰|時辰|天|日間|日间|日|夜|晚|晩|週間|周间|星期|周|週|月|年間|年间|年)(半)?(?:[来來多余餘左右前後前后強弱]|ほど|ばかり|くらい|ぐらい)?/g;
  for (const m of [...work.matchAll(CJK_DUR_RE)]) {
    const at = m.index ?? 0;
    const u = m[4];
    const before = t.slice(Math.max(0, at - 3), at);
    const after = t.slice(at + m[0].length);
    if (u === '分' && (/(?:^|[^小])[点點時时][零〇]?$/.test(before) || after.startsWith('之'))) continue;
    if (u === '刻' && /[点點時时]$/.test(before)) continue;
    if (u === '日' && /月\s*$/.test(before)) continue;
    if (u === '月' && !m[2] && (/^\s*(?:\d+|[一二三四五六七八九十]+)[日号號]/.test(after) || /年\s*$/.test(before))) continue;
    const baseQty = parseDurationQty(m[1]);
    if (u === '年' && (baseQty >= 1000 || /^\s*(?:\d+|[一二三四五六七八九十]+)月/.test(after))) continue;
    const qty = baseQty + (m[3] || m[5] ? 0.5 : 0);
    const add = qty * unit[u];
    if (add > 0) {
      sum += add;
      matched = true;
      work = maskSpan(work, at, m[0].length);
    }
  }
  // Standalone unmasked 时辰/時辰 (excluding interrogatives like "什么时辰")
  for (const m of [...work.matchAll(/时辰|時辰/g)]) {
    const at = m.index ?? 0;
    if (/[什么麼何哪]$/.test(t.slice(Math.max(0, at - 2), at))) continue;
    sum += 120;
    matched = true;
    work = maskSpan(work, at, m[0].length);
  }

  // Stage 4: English durations.
  const en: Record<string, number> = {
    a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50,
    several: 3, 'a few': 3, 'a couple': 2, 'a couple of': 2,
  };
  for (const m of work.matchAll(/\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|several|a few|a couple(?:\s+of)?)\s+(second|sec|minute|min|hour|hr|day|night|week|month)s?\b|\b(half an hour)\b|\b(a quarter(?: of an)? hour)\b/gi)) {
    if (m[3]) { sum += 30; matched = true; }
    else if (m[4]) { sum += 15; matched = true; }
    else {
      const qty = /^\d+(?:\.\d+)?$/.test(m[1]) ? Number(m[1]) : en[m[1].toLowerCase().replace(/\s+/g, ' ')] ?? 1;
      sum += qty * unit[m[2].toLowerCase()];
      matched = true;
    }
  }

  if (matched && sum > 0) return Math.max(1, Math.round(sum));
  if (/秒|分钟|分鐘|分間|分间|分|刻|小时|小時|時間|时间|钟头|鐘頭|时辰|時辰|天|日|夜|晚|晩|周|週|星期|月|second|sec|minute|min|hour|hr|day|night|week|month/i.test(t)) {
    return 0;
  }
  return null;
}

/** True when `quote` literally carries an explicit calendar date (YYYY-MM-DD, YYYY年M月D日, M月D日, or M/D). */
function hasExplicitCalendarDate(quote: string): boolean {
  const s = String(quote ?? '').normalize('NFKC');
  if (/\d{3,6}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}(?!\d)/.test(s)) return true;
  if (/\d{1,6}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号號]/.test(s)) return true;
  if (/(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*月\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号號]/.test(s)) return true;
  if (/(?<!\d[/-])(?<!\d)(?:1[0-2]|0?[1-9])\s*\/\s*(?:3[01]|[12]\d|0?[1-9])(?!\s*\/\s*\d)(?!\d)/.test(s)) return true;
  return false;
}

function validUtcDate(y: number, m: number, d: number): number | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}

/** If `quote` literally writes an explicit calendar date (`YYYY-MM-DD`, `YYYY年M月D日`, `M月D日`, `M/D`),
 *  return its exact story day relative to `origin` (using pure UTC Gregorian arithmetic), or null if absent/invalid. */
export function explicitCalendarDay(
  quote: string,
  clockTick: number,
  origin?: { y: number; m: number; d: number } | null,
): number | null {
  if (!origin) return null;
  const originMs = validUtcDate(origin.y, origin.m, origin.d);
  if (originMs === null) return null;
  const s = String(quote ?? '').normalize('NFKC');

  // 1. Full date with year: YYYY-MM-DD / YYYY/M/D / YYYY.M.D / YYYY年M月D日
  const full = s.match(/(\d{3,6})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})(?!\d)/)
    || s.match(/(\d{1,6})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]/);
  if (full) {
    const ms = validUtcDate(Number(full[1]), Number(full[2]), Number(full[3]));
    return ms === null ? null : Math.round((ms - originMs) / MS_DAY);
  }

  // 2. Month + Day without year: M月D日 / 十月一日 / M/D — pick nearest valid year around clockTick.
  let mNum: number | null = null;
  let dNum: number | null = null;
  const cjkMd = s.match(/(\d{1,2}|[一二三四五六七八九十]{1,3})\s*月\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号號]/);
  if (cjkMd) {
    mNum = parseSmallNum(cjkMd[1]);
    dNum = parseSmallNum(cjkMd[2]);
  } else {
    const slashMd = s.match(/(?<!\d[/-])(?<!\d)(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/\s*\d)(?!\d)/);
    if (slashMd) {
      mNum = Number(slashMd[1]);
      dNum = Number(slashMd[2]);
    }
  }
  if (mNum === null || dNum === null || mNum < 1 || mNum > 12 || dNum < 1 || dNum > 31) return null;
  const clockDay = Math.floor(clockTick / DAY);
  const curYear = new Date(originMs + clockDay * MS_DAY).getUTCFullYear();
  let bestDay: number | null = null;
  let bestDist = Infinity;
  for (const y of [curYear - 1, curYear, curYear + 1]) {
    const ms = validUtcDate(y, mNum, dNum);
    if (ms === null) continue;
    const day = Math.round((ms - originMs) / MS_DAY);
    const dist = Math.abs(day - clockDay);
    if (dist < bestDist) { bestDist = dist; bestDay = day; }
  }
  return bestDay;
}

/** A time the reviewer put on the clock's day more than half a day before the clock: a clock time after midnight
 *  written with the day before midnight (live: 02:40 after 19:25, given the same day; every reroll failed as "time
 *  moves backwards"). It is the next day. A time given on an earlier day is a past day, as written. */
export function pastMidnight(lo: number, hi: number, clockTick: number): { lo: number; hi: number } | null {
  if (Math.floor(hi / DAY) !== Math.floor(clockTick / DAY) || clockTick - hi <= HALF_DAY) return null;
  return { lo: lo + DAY, hi: hi + DAY };
}

const tickOf = (t: unknown): number | null => {
  const x = t as PackTime | null | undefined;
  return x && Number.isFinite(x.day) && Number.isFinite(x.minute) ? toTick(x) : null;
};

/** The reviewer's items checked against the text. An item whose quote is not in the player's message or the reply,
 *  whose clock is not the one its quote writes, or whose minutes are not a written amount of time, is left out (and
 *  said so): it then lifts nothing. */
export function checkTimeEvidence(
  list: unknown,
  replyText: string,
  playerText: string,
  clockTick: number,
  origin?: { y: number; m: number; d: number } | null,
): { items: CheckedTime[]; mentioned: string[]; warnings: string[] } {
  const items: CheckedTime[] = [];
  const mentioned: string[] = [];
  const warnings: string[] = [];
  const pText = String(playerText || '');
  const rText = String(replyText || '');
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as TimeEvidence;
    const quote = normalizeText(String(e.quote || '')).slice(0, 200);
    if (e.kind === 'mentioned') { if (quote) mentioned.push(quote); continue; }
    if (e.kind !== 'now' && e.kind !== 'elapsed') continue;
    const inPlayer = quoteIndexInText(quote, pText);
    const inReply = inPlayer >= 0 ? -1 : quoteIndexInText(quote, rText);
    if (inPlayer < 0 && inReply < 0) { warnings.push(`time evidence 「${quote}」 (${e.kind}) left out: not in the reply or the player's message`); continue; }
    const pos = inPlayer >= 0 ? inPlayer : pText.length + 1 + inReply;
    if (e.kind === 'now') {
      let lo = tickOf(e.at?.lo), hi = tickOf(e.at?.hi);
      if (lo === null && hi === null) { warnings.push(`time evidence 「${quote}」 (now) left out: no time given`); continue; }
      lo ??= hi!; hi ??= lo;
      if (hi < lo) [lo, hi] = [hi, lo];
      ({ lo, hi } = pastMidnight(lo, hi, clockTick) ?? { lo, hi });
      const calDay = explicitCalendarDay(quote, clockTick, origin);
      if (calDay !== null) {
        const loDay = Math.floor(lo / DAY);
        const diff = calDay - loDay;
        if (Math.abs(diff) >= 1 && Math.abs(diff) <= 2) {
          lo += diff * DAY;
          hi += diff * DAY;
          warnings.push(`time evidence 「${quote}」 (now): adjusted calendar day from D${loDay} to D${calDay} per explicit date in quote`);
        }
      }
      const clocks = dialClocks(quote);
      const fits = (c: number) => {
        if (hi! - lo! >= HALF_DAY) return true;
        const off = (((c - lo!) % HALF_DAY) + HALF_DAY) % HALF_DAY;
        return off <= hi! - lo! + CLOCK_TOLERANCE || off >= HALF_DAY - CLOCK_TOLERANCE;
      };
      if (clocks.length && !clocks.some(fits)) { warnings.push(`time evidence 「${quote}」 (now) left out: ${formatTick(lo)}–${formatTick(hi)} is not the clock it writes`); continue; }
      if (hi < clockTick - 60) { warnings.push(`time evidence 「${quote}」 (now) left out: ${formatTick(hi)} is before the current time ${formatTick(clockTick)}`); continue; }
      items.push({ pos, quote, kind: 'now', lo: Math.max(lo, clockTick), hi: Math.max(hi, clockTick), minutes: 0 });
    } else {
      const minutes = Math.round(Number(e.minutes));
      if (!Number.isFinite(minutes) || minutes <= 0) continue;
      const written = writtenMinutes(quote);
      if (written === null) { warnings.push(`time evidence 「${quote}」 (elapsed ${minutes}) left out: the quote writes no amount of time`); continue; }
      if (written > 0 && minutes > written * 1.5 + 5) { warnings.push(`time evidence 「${quote}」 (elapsed ${minutes}) left out: the quote writes ${written} minutes`); continue; }
      items.push({ pos, quote, kind: 'elapsed', lo: 0, hi: 0, minutes });
    }
  }
  items.sort((a, b) => a.pos - b.pos);
  return { items, mentioned, warnings };
}

/** The end of a reply from the reviewer's estimate and the checked evidence. The evidence, in told order from where the
 *  reply starts (Horae's time when later than the clock), gives the latest time the text accounts for: a time reached
 *  sets it, a stated amount adds to it. The estimate may run `untimedMax` (default UNTIMED_ADVANCE_MAX) past that
 *  (CLOCK_READING_SLACK after a time reached) and not further; it is never earlier than where the reply starts, unless
 *  a time the reply reaches is earlier than Horae's (same-day clock corrections win; date-less `now` items never roll
 *  back to an earlier calendar day than `floor`). `bound` is that latest end when the text reaches a time (kept with
 *  the reply: Horae later than it is not followed). A flashback is left as it is; a time leap starts at its target. */
export function settleSceneEnd(a: {
  estimate: StoryTime | null;
  items: CheckedTime[];
  clockTick: number;
  floor: number | null;
  flashback: boolean;
  leap: boolean;
  untimedMax?: number;
  jumpTo?: number | null;
}): { end: StoryTime | null; bound: number | null; note: string | null } {
  if (a.flashback) return { end: a.estimate, bound: null, note: null };
  const untimedMax = typeof a.untimedMax === 'number' && Number.isFinite(a.untimedMax) && a.untimedMax > 0
    ? Math.round(a.untimedMax)
    : UNTIMED_ADVANCE_MAX;
  const next = a.estimate && pastMidnight(a.estimate.lo, a.estimate.hi, a.clockTick);
  const est = next ? { ...a.estimate!, ...next } : a.estimate;
  const moved = next ? `estimate ${formatTick(a.estimate!.lo)} is after midnight: ${formatTick(next.lo)}` : null;
  const floor = a.floor !== null && a.floor > a.clockTick ? a.floor : null;
  if (a.leap) {
    if (floor === null || (est && est.lo >= floor)) return { end: est, bound: null, note: moved };
    return { end: { lo: floor, hi: Math.max(est?.hi ?? floor, floor), precision: 'approx' }, bound: null, note: `scene end from the time leap: ${formatTick(floor)}` };
  }

  // Anti-rollback guard: when `floor` (Horae/card clock) is on a later calendar day than a date-less `now` item,
  // align that item to `floor`'s calendar day if plausible (>= floor - 60 and not a midnight straddle); NEVER let
  // a date-less `now` item drag `endLo` or `bound` back to an earlier calendar day than `floor`.
  const floorDay = floor !== null ? Math.floor(floor / DAY) : null;
  const effectiveItems: CheckedTime[] = [];
  for (const x of a.items) {
    if (x.kind === 'now' && floor !== null && floorDay !== null && !hasExplicitCalendarDate(x.quote)) {
      const xDay = Math.floor(x.hi / DAY);
      if (xDay < floorDay) {
        const dayDiff = floorDay - xDay;
        const sLo = x.lo + dayDiff * DAY;
        const sHi = x.hi + dayDiff * DAY;
        if (floor - x.hi > 60 && sHi >= floor - 60) {
          effectiveItems.push({ ...x, lo: sLo, hi: sHi });
        }
        continue;
      }
    }
    effectiveItems.push(x);
  }

  // Optional verified player time_proposal anchor (`jumpTo`): honored when proposed `est` lands >= jumpTo
  // with no contradictory earlier `now` item.
  const hasContradictoryEarlierNow = a.jumpTo != null && effectiveItems.some((x) => x.kind === 'now' && x.hi < a.jumpTo!);
  const jumpAnchor = a.jumpTo != null && a.jumpTo > a.clockTick && est !== null && est.lo >= a.jumpTo && !hasContradictoryEarlierNow
    ? a.jumpTo
    : null;

  const start = Math.max(floor ?? a.clockTick, jumpAnchor ?? a.clockTick);
  let lo = start, hi = start;
  const reached = effectiveItems.some((x) => x.kind === 'now');
  for (const x of effectiveItems) {
    if (x.kind === 'now') { lo = x.lo; hi = x.hi; } else { lo += x.minutes; hi += x.minutes; }
  }
  const upper = hi + (reached ? CLOCK_READING_SLACK : untimedMax);
  const lower = floor === null ? null : reached ? Math.max(a.clockTick, Math.min(floor, upper)) : floor;
  const e = est ?? { lo: a.clockTick, hi: a.clockTick, precision: 'approx' as const };
  let endLo = lower !== null ? Math.max(e.lo, lower) : e.lo;
  if (endLo > upper) endLo = upper;
  const bound = reached ? upper : null;
  if (endLo === e.lo && est) return { end: est, bound, note: moved };
  const endHi = Math.max(endLo, Math.min(Math.max(e.hi, endLo), upper + untimedMax));
  const why = endLo < e.lo ? `estimate ${formatTick(e.lo)} is past what the text accounts for (${formatTick(upper)})` : `the reply starts at ${formatTick(endLo)} (Horae)`;
  return { end: { lo: endLo, hi: endHi, precision: 'approx' }, bound, note: `scene end ${formatTick(endLo)}: ${why}` };
}

/** For a debug line: the checked items in told order. */
export const evidenceLine = (items: CheckedTime[]) => items.map((x) => x.kind === 'now' ? `「${x.quote}」 now ${formatTick(x.lo)}` : `「${x.quote}」 +${x.minutes}`).join('; ');
