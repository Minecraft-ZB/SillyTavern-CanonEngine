// M17 Wave 1 Stream A (Modules 2A & 2B):
// - Bilingual/punctuation/orthographic quote folding & exact origin-index tracking (util.ts)
// - Range/JP/Trad durations, cross-month calendar reconciliation, anti-rollback & jumpTo/untimedMax (scenetime.ts)
// - Zero-churn engagement stateHash extension (replay.ts)
// - JP/EN/parenthesized weekdays & clock ranges in mappedClock (card-map.ts)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldQuoteText, quoteIndexInText, quoteInText } from '../../src/core/domain/util';
import {
  checkTimeEvidence,
  CLOCK_READING_SLACK,
  dialClocks,
  explicitCalendarDay,
  settleSceneEnd,
  UNTIMED_ADVANCE_MAX,
  writtenMinutes,
} from '../../src/core/runtime/scenetime';
import { emptyState } from '../../src/core/domain/reducer';
import { validatePackText } from '../../src/core/domain/pack';
import { stateHash } from '../../src/core/runtime/replay';
import { fromTick } from '../../src/core/domain/time';
import { mappedClock } from '../../src/hosts/sillytavern/card-map';
import { tick } from './fake';
import { ROOT } from './helpers';

const span = (lo: number, hi = lo) => ({ lo: fromTick(lo), hi: fromTick(hi) });
const nowEv = (quote: string, lo: number, hi = lo) => ({ quote, kind: 'now' as const, at: span(lo, hi) });
const elapsedEv = (quote: string, minutes: number) => ({ quote, kind: 'elapsed' as const, minutes });
const est = (lo: number, hi = lo + 10) => ({ lo, hi, precision: 'approx' as const });

describe('Module 2A: bilingual quote folding & exact index tracking', () => {
  it('unifies CJK/JP/EN quotes, apostrophes, full/half-width punctuation, dashes, brackets, and ellipsis', () => {
    expect(quoteInText('“你别过来！”', '她后退一步：「你别过来！」')).toBe(true);
    expect(quoteInText('『別再打擾我』', '他冷冷地说："别再打扰我"')).toBe(true);
    expect(quoteInText("don't touch it", 'He warned: “don’t touch it.”')).toBe(true);
    expect(quoteInText('「你好, 世界」', '他轻声说：「你好，世界」')).toBe(true);
    expect(quoteInText('18:05-18:22', '记录显示 18：05 — 18：22 之间无人出入。')).toBe(true);
    expect(quoteInText('[任务简报]', '屏幕上弹出了【任務簡報】三个字。')).toBe(true);
    expect(quoteInText('<第七学区>', '档案标注为《第七學區》异常记录。')).toBe(true);
    expect(quoteInText('A·B~C', '名单写着 A・B〜C 三组。')).toBe(true);
    expect(quoteInText('“你...你是”', '他说：「你……你是」')).toBe(true);
    expect(quoteInText('走了 10 分钟', '三人走了10分钟才停下。')).toBe(true);
  });

  it('folds orthodox 1-to-1 Trad/JP Shinjitai glyph variants while preserving English word boundaries', () => {
    expect(quoteInText('學園都市的時間', '这是学园都市的时间记录。')).toBe(true);
    expect(quoteInText('学園都市の時間', 'これは学园都市の时间記録。')).toBe(true);
    expect(quoteInText('気を付けて、発言と実行を確認', '他提醒道：气を付けて，发言と实行を確認。')).toBe(true);
    expect(quoteInText('読書と聴覚の変化、戦場の黒竜', 'メモ：读书と听觉の変化，戦場の黑龙。'.replace('戦', '战'))).toBe(true);
    expect(quoteInText('讀書與聽覺的變化、戰場的黑龍', '笔记写着读书与听觉的变化、战场的黑龙。')).toBe(true);
    expect(quoteInText('黙って見守る', '默って见守る')).toBe(true);
    expect(quoteInText('一晩中', '两人一晚中都没合眼。')).toBe(true);
    expect(quoteInText('別れの一歩', 'それは别れの一步。')).toBe(true);
    // Idempotency of foldQuoteText
    const sample = '「學園都市・18：05 — 18：22」『気を付けて……』【実行】';
    expect(foldQuoteText(foldQuoteText(sample))).toBe(foldQuoteText(sample));
    // English word boundaries stay intact
    expect(quoteInText('twohours', 'They waited two hours at the gate.')).toBe(false);
    expect(quoteInText('two hours', 'They waited two hours at the gate.')).toBe(true);
  });

  it('strictly rejects semantic translations, ambiguous JP multi-merges, short substance, and hallucinations', () => {
    // STRICT REDLINE: 駅 -> 驿 (orthographic), NEVER 站 (semantic)
    expect(quoteInText('駅前', '她在站前等车。')).toBe(false);
    expect(quoteInText('駅前', '她在驿前等车。')).toBe(true);
    expect(quoteInText('駅', '驛前廣場')).toBe(false); // single char rejected too
    expect(quoteInText('駅前', '驛前廣場')).toBe(true);
    // STRICT REDLINE: 彼女 NEVER -> 她, の NEVER -> 的
    expect(quoteInText('彼女が笑った', '她が笑った')).toBe(false);
    expect(quoteInText('学園都市の時間', '这是学园都市的时间记录。')).toBe(false);
    // STRICT REDLINE: ambiguous JP multi-merges never folded
    expect(quoteInText('弁護', '辩护律师')).toBe(false);
    expect(quoteInText('弁別', '辨别真伪')).toBe(false);
    expect(quoteInText('芸術', '艺术展览')).toBe(false);
    expect(quoteInText('欠席', '缺席会议')).toBe(false);
    // Short substance guard in Tier 2 (quotes + 1 char)
    expect(quoteInText('「我」', '他说：『我』')).toBe(false);
    expect(quoteInText('「a」', 'He said "a"')).toBe(false);
    // allowEllipsis: false rejects stitched non-contiguous spans, allows literal ellipsis
    const text = '两个混混堵在巷口，伸手要钱。她直接一拳打了过去。';
    expect(quoteInText('两个混混堵在巷口……直接一拳', text)).toBe(true);
    expect(quoteInText('两个混混堵在巷口……直接一拳', text, { allowEllipsis: false })).toBe(false);
    expect(quoteInText('「你...你是', '他说：“你……你是谁？”', { allowEllipsis: false })).toBe(true);
  });

  it('returns exact UTF-16 origin indices and preserves relative pos ordering of mixed-tier time_evidence', () => {
    const text = '  😀 「都快十一點了。」随后两人又聊了二十分钟。';
    const idx1 = quoteIndexInText('都快十一点了', text); // Tier 2 (Trad 點 -> Simp 点)
    const idx2 = quoteIndexInText('又聊了二十分钟', text); // Tier 1 verbatim
    expect(idx1).toBe(text.indexOf('都快十一點了'));
    expect(idx2).toBe(text.indexOf('又聊了二十分钟'));
    expect(idx1).toBeLessThan(idx2);

    // checkTimeEvidence keeps told order: now(22:55-23:00) BEFORE elapsed(+20m) -> upper = 23:30
    const T = tick(1, 22, 40);
    const checked = checkTimeEvidence(
      [elapsedEv('又聊了二十分钟', 20), nowEv('都快十一点了', tick(1, 22, 55), tick(1, 23, 0))],
      text,
      '',
      T,
    );
    expect(checked.items.map((x) => x.kind)).toEqual(['now', 'elapsed']);
    expect(checked.items[0].pos).toBeLessThan(checked.items[1].pos);
    const settled = settleSceneEnd({ estimate: est(tick(1, 23, 40)), items: checked.items, clockTick: T, floor: null, flashback: false, leap: false });
    expect(settled.end!.lo).toBe(tick(1, 23, 30));
  });
});

describe('Module 2B: scenetime range/JP durations, calendar reconciliation & anti-rollback', () => {
  it('parses clock ranges including midnight/12h wrap and masks spans to avoid double-counting', () => {
    expect(writtenMinutes('18:05 - 18:22')).toBe(17);
    expect(writtenMinutes('18：05～18：22')).toBe(17);
    expect(writtenMinutes('18時05分から18時22分まで')).toBe(17);
    expect(writtenMinutes('23:50 - 00:15')).toBe(25);
    expect(writtenMinutes('11:30 - 1:00')).toBe(90);
    expect(writtenMinutes('9時～11時')).toBe(120);
    expect(writtenMinutes('9点半到11点')).toBe(90);
    expect(writtenMinutes('10:00 to 11:30')).toBe(90);
    expect(writtenMinutes('2020-10-01 18:05 - 18:22')).toBe(17);
    // Invalid clock ranges ignored
    expect(writtenMinutes('25:00 - 26:00')).toBeNull();
    expect(writtenMinutes('18:65 - 19:00')).toBeNull();
  });

  it('parses ZH/Trad/JP idiomatic durations, quantifiers, seconds clamping, and respects clock/date guards', () => {
    expect(writtenMinutes('十数秒')).toBe(1);
    expect(writtenMinutes('thirty seconds')).toBe(1);
    expect(writtenMinutes('走了十来分钟')).toBe(12);
    expect(writtenMinutes('十数分ほど')).toBe(15);
    expect(writtenMinutes('数十分くらい')).toBe(30);
    expect(writtenMinutes('数時間')).toBe(180);
    expect(writtenMinutes('小一時間')).toBe(50);
    expect(writtenMinutes('小一小时')).toBe(50);
    expect(writtenMinutes('小半時間')).toBe(25);
    expect(writtenMinutes('大半小時')).toBe(50);
    expect(writtenMinutes('半時間')).toBe(30);
    expect(writtenMinutes('半鐘頭')).toBe(30);
    expect(writtenMinutes('等了一个半小时')).toBe(90);
    expect(writtenMinutes('1時間30分')).toBe(90);
    expect(writtenMinutes('1小时30分')).toBe(90);
    expect(writtenMinutes('一刻钟')).toBe(15);
    expect(writtenMinutes('等了一刻')).toBe(15);
    expect(writtenMinutes('三刻')).toBe(45);
    expect(writtenMinutes('两刻钟')).toBe(30);
    expect(writtenMinutes('一个时辰')).toBe(120);
    expect(writtenMinutes('两个时辰')).toBe(240);
    expect(writtenMinutes('半个时辰')).toBe(60);
    expect(writtenMinutes('时辰')).toBe(120);
    expect(writtenMinutes('3日間')).toBe(4320);
    expect(writtenMinutes('2週間')).toBe(20160);
    expect(writtenMinutes('3ヶ月')).toBe(129600);
    expect(writtenMinutes('3か月')).toBe(129600);
    expect(writtenMinutes('3個月')).toBe(129600);
    expect(writtenMinutes('半天')).toBe(480);
    expect(writtenMinutes('半日')).toBe(480);
    expect(writtenMinutes('一整天')).toBe(1440);
    expect(writtenMinutes('丸一日')).toBe(1440);
    expect(writtenMinutes('終日')).toBe(1440);
    expect(writtenMinutes('一日中')).toBe(1440);
    expect(writtenMinutes('一整夜')).toBe(720);
    expect(writtenMinutes('一晚上')).toBe(720);
    expect(writtenMinutes('一晩中')).toBe(720);
    expect(writtenMinutes('通宵')).toBe(720);
    expect(writtenMinutes('徹夜')).toBe(720);
    expect(writtenMinutes('半月')).toBe(21600);
    expect(writtenMinutes('半年')).toBe(259200);

    // Date & clock guards
    expect(writtenMinutes('18時30分')).toBe(0);
    expect(writtenMinutes('10月3日')).toBe(0);
    expect(writtenMinutes('2020年10月1日')).toBe(0);
    expect(writtenMinutes('八点一刻')).toBe(0);
    expect(writtenMinutes('什么时辰了')).toBe(0);
    expect(writtenMinutes('10月3日，又走了二十分钟')).toBe(20);
    expect(writtenMinutes('18時30分，已经等了半時間')).toBe(30);

    // Seconds clamp prevents bypassing checkTimeEvidence upper bound
    const T = tick(1, 10, 0);
    expect(checkTimeEvidence([elapsedEv('十数秒后', 60)], '十数秒后门开了。', '', T).items).toEqual([]);
    expect(checkTimeEvidence([elapsedEv('十数秒后', 1)], '十数秒后门开了。', '', T).items).toHaveLength(1);
  });

  it('parses JP clocks, 正午, 零点, 零時 in dialClocks without false positives on durations', () => {
    expect(dialClocks('午後3時半')).toEqual([210]);
    expect(dialClocks('18時05分')).toEqual([365]);
    expect(dialClocks('正午')).toEqual([0]);
    expect(dialClocks('零点')).toEqual([0]);
    expect(dialClocks('零時十五分')).toEqual([15]);
    expect(dialClocks('1時間30分')).toEqual([]);
    expect(dialClocks('小一時間')).toEqual([]);
    expect(dialClocks('半時間')).toEqual([]);
    expect(dialClocks('一时半会儿')).toEqual([]);
  });

  it('reconciles cross-month and cross-year LLM calendar day off-by-1..2 errors via explicitCalendarDay', () => {
    const origin = { y: 2020, m: 9, d: 20 }; // D0 = 2020-09-20, D10 = 2020-09-30 (30 days in Sep), D11 = 2020-10-01
    const sep30 = tick(10, 22, 0);
    expect(explicitCalendarDay('2020-10-01 09:00', sep30, origin)).toBe(11);
    expect(explicitCalendarDay('2020年10月1日上午九点', sep30, origin)).toBe(11);
    expect(explicitCalendarDay('10月1日上午九点', sep30, origin)).toBe(11);
    expect(explicitCalendarDay('10/1 09:00', sep30, origin)).toBe(11);
    expect(explicitCalendarDay('9月31日', sep30, origin)).toBeNull(); // invalid calendar date

    // Cross-year rollover: Dec 31 (D6) -> Jan 1 (D7)
    const decOrigin = { y: 2020, m: 12, d: 25 };
    expect(explicitCalendarDay('1月1日 08:00', tick(6, 23, 0), decOrigin)).toBe(7);

    // LLM wrongly assumes September has 31 days and emits D12 for 10月1日上午九点 -> reconciled to D11!
    const checked = checkTimeEvidence(
      [nowEv('10月1日上午九点', tick(12, 9, 0))],
      '10月1日上午九点，阳光照进窗台。',
      '',
      sep30,
      origin,
    );
    expect(checked.items).toHaveLength(1);
    expect(checked.items[0].lo).toBe(tick(11, 9, 0));
    expect(checked.warnings.join('\n')).toMatch(/adjusted calendar day from D12 to D11/);

    // Past date mislabeled as today -> reconciled back to D9 and rejected as before clockTick
    const past = checkTimeEvidence(
      [nowEv('9月29日 09:00', tick(10, 9, 0))],
      '9月29日 09:00 的旧笔记。',
      '',
      sep30,
      origin,
    );
    expect(past.items).toEqual([]);
  });

  it('prevents date-less now items from rolling back across a calendar day while preserving same-day TS4/TT2 corrections', () => {
    const clockTick = tick(10, 9, 0);
    const floor = tick(11, 9, 0); // Day 11 from Horae/card clock

    // Case 1: date-less "09:15" mislabeled on D10 by evaluator -> aligned to D11 09:15, never drags bound/endLo to D10
    const r1 = settleSceneEnd({
      estimate: est(tick(10, 9, 15)),
      items: [{ pos: 0, quote: '09:15', kind: 'now', lo: tick(10, 9, 15), hi: tick(10, 9, 15), minutes: 0 }],
      clockTick,
      floor,
      flashback: false,
      leap: false,
    });
    expect(r1.end!.lo).toBeGreaterThanOrEqual(floor);
    expect(r1.bound).toBe(tick(11, 9, 15) + CLOCK_READING_SLACK);

    // Case 2: date-less "早上九点" on D10 when floor is D11 18:00 (un-alignable: D11 09:00 < floor - 60) -> ignored, no rollback
    const r2 = settleSceneEnd({
      estimate: est(tick(10, 9, 10)),
      items: [{ pos: 0, quote: '早上九点', kind: 'now', lo: tick(10, 9, 0), hi: tick(10, 9, 0), minutes: 0 }],
      clockTick,
      floor: tick(11, 18, 0),
      flashback: false,
      leap: false,
    });
    expect(r2.end!.lo).toBe(tick(11, 18, 0));
    expect(r2.bound).toBeNull();

    // Case 3: midnight straddle (clock D10 23:40, floor D11 00:15, date-less "23:55" on D10) -> neither jumps +24h nor rolls back to D10
    const r3 = settleSceneEnd({
      estimate: est(tick(11, 0, 20)),
      items: [{ pos: 0, quote: '23:55', kind: 'now', lo: tick(10, 23, 55), hi: tick(10, 23, 55), minutes: 0 }],
      clockTick: tick(10, 23, 40),
      floor: tick(11, 0, 15),
      flashback: false,
      leap: false,
    });
    expect(r3.end!.lo).toBe(tick(11, 0, 20));
    expect(r3.bound).toBeNull();

    // Case 4: genuine same-day clock correction (TS4/TT2) STILL works!
    const r4 = settleSceneEnd({
      estimate: est(tick(1, 10, 0)),
      items: [{ pos: 0, quote: '九点四十出头', kind: 'now', lo: tick(1, 9, 40), hi: tick(1, 9, 45), minutes: 0 }],
      clockTick: tick(1, 9, 30),
      floor: tick(1, 10, 20),
      flashback: false,
      leap: false,
    });
    expect(r4.end!.lo).toBe(tick(1, 9, 55));
    expect(r4.bound).toBe(tick(1, 9, 55));
  });

  it('honors optional untimedMax and verified jumpTo anchor in settleSceneEnd', () => {
    const T = tick(10, 22, 0);
    // Custom untimedMax (episodic=45, chapter=120; default remains UNTIMED_ADVANCE_MAX=20)
    expect(UNTIMED_ADVANCE_MAX).toBe(20);
    expect(settleSceneEnd({ estimate: est(tick(10, 23, 0)), items: [], clockTick: T, floor: null, flashback: false, leap: false }).end!.lo).toBe(T + 20);
    expect(settleSceneEnd({ estimate: est(tick(10, 23, 0)), items: [], clockTick: T, floor: null, flashback: false, leap: false, untimedMax: 45 }).end!.lo).toBe(T + 45);
    expect(settleSceneEnd({ estimate: est(tick(10, 23, 50)), items: [], clockTick: T, floor: null, flashback: false, leap: false, untimedMax: 120 }).end!.lo).toBe(tick(10, 23, 50));

    // jumpTo honored when estimate lands >= jumpTo with no contradictory earlier now item
    const jumpTo = tick(11, 9, 0);
    const j1 = settleSceneEnd({ estimate: est(tick(11, 9, 12)), items: [], clockTick: T, floor: null, flashback: false, leap: false, jumpTo });
    expect(j1.end!.lo).toBe(tick(11, 9, 12));
    // Still capped to jumpTo + untimedMax against runaway estimates
    const j2 = settleSceneEnd({ estimate: est(tick(11, 14, 0)), items: [], clockTick: T, floor: null, flashback: false, leap: false, jumpTo });
    expect(j2.end!.lo).toBe(jumpTo + UNTIMED_ADVANCE_MAX);
    // Not honored if an earlier now item contradicts it
    const j3 = settleSceneEnd({
      estimate: est(tick(11, 9, 10)),
      items: [{ pos: 0, quote: '晚上十一点', kind: 'now', lo: tick(10, 23, 0), hi: tick(10, 23, 0), minutes: 0 }],
      clockTick: T,
      floor: null,
      flashback: false,
      leap: false,
      jumpTo,
    });
    expect(j3.end!.lo).toBe(tick(10, 23, 10));
    // Not honored if estimate didn't reach jumpTo
    const j4 = settleSceneEnd({ estimate: est(tick(10, 22, 10)), items: [], clockTick: T, floor: null, flashback: false, leap: false, jumpTo });
    expect(j4.end!.lo).toBe(tick(10, 22, 10));
  });
});

describe('Module 1/2B plumbing: stateHash backward compatibility & mappedClock JP/range support', () => {
  it('stateHash appends :strong/:bindingReason only when present (zero hash churn on existing saves)', () => {
    const pack = validatePackText(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8')).loaded!;
    const s1 = emptyState(pack);
    const s2 = emptyState(pack);
    s1.engagements.push({ scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush', stance: 'declined', quote: 'no', source: 'player_message', recordId: 'r1', seq: 1, tick: 100 });
    s2.engagements.push({ scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush', stance: 'declined', quote: 'no', source: 'player_message', strong: false, recordId: 'r1', seq: 1, tick: 100 });
    expect(stateHash(s1)).toBe(stateHash(s2));

    const s3 = emptyState(pack);
    s3.engagements.push({ scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush', stance: 'declined', quote: 'no', source: 'ui', strong: true, recordId: 'r1', seq: 1, tick: 100 });
    expect(stateHash(s3)).not.toBe(stateHash(s1));

    const s4 = emptyState(pack);
    s4.engagements.push({ scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush', stance: 'declined', quote: '没兴趣', source: 'player_message', strong: true, bindingReason: 'strong_dismissal', recordId: 'r1', seq: 1, tick: 100 });
    expect(stateHash(s4)).not.toBe(stateHash(s3));
  });

  it('mappedClock parses JP/EN/parenthesized weekdays and clock ranges (taking end clock + midnight rollover)', () => {
    const ctxFor = (time: string) => ({ chat: [{ mes: 'ok', variables: [{ stat_data: { 世界: { 当前时间: time } } }] }] });
    expect(mappedClock(ctxFor('2020-10-01 (木) 18:05'))).toBe('2020-10-1 18:05');
    expect(mappedClock(ctxFor('2020/10/01（水）09:30'))).toBe('2020-10-1 9:30');
    expect(mappedClock(ctxFor('2020年10月1日 月曜日 09:05'))).toBe('2020-10-1 9:05');
    expect(mappedClock(ctxFor('2020年9月30日 周三 21:15'))).toBe('2020-9-30 21:15');
    expect(mappedClock(ctxFor('2020年10月1日 週四 14:20'))).toBe('2020-10-1 14:20');
    expect(mappedClock(ctxFor('2020-10-01 Thu 09:05'))).toBe('2020-10-1 9:05');
    expect(mappedClock(ctxFor('2020-10-01 (Thu) 18:05 - 18:22'))).toBe('2020-10-1 18:22');
    expect(mappedClock(ctxFor('2020/10/01（水）18:05～18:22'))).toBe('2020-10-1 18:22');
    expect(mappedClock(ctxFor('2020-09-30 (水) 23:50 - 00:15'))).toBe('2020-10-1 0:15');
    expect(mappedClock(ctxFor('第52年5月24日 11:45'))).toBe('52-5-24 11:45');
    expect(mappedClock(ctxFor('2020-10-01 18:05 - 25:00'))).toBeUndefined();
  });
});
