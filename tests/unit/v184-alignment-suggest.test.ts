import { describe, expect, it } from 'vitest';
import type { OverviewNode } from '../../src/core/ui/overview-model';
import { suggestAlignments } from '../../src/core/ui/alignment-suggest';

const scene = (id: string, title: string, summary: string): OverviewNode => ({ id, title, summary, caption: 'D4 18:00' });
const port: OverviewNode = {
  ...scene('ref:port', '鸢尾在风车码头转交铜牌', '巡夜人在风车码头等候，鸢尾向他转交一枚铜牌。'),
  rank: 1, phase: 'before', originalId: 'port',
};
const letter: OverviewNode = {
  ...scene('ref:letter', '小站收到远洋信件', '信使在旧车站交出远洋信件，收件人核对了封蜡。'),
  rank: 2, phase: 'done',
};
const played = scene('play:digest:5', '风车码头，鸢尾转交铜牌', '鸢尾来到风车码头，找到巡夜人，亲手转交了铜牌。');
const receive = scene('play:7', '核对封蜡，收下远洋信件', '收件人在旧车站接过信使的远洋信件，并核对封蜡。');

describe('历史剧情本机推荐', () => {
  it('requires multiple distinct clues and returns full IDs with an inspectable reason, preserving play order', () => {
    const inputs = [[port, letter], [played, receive]];
    const before = structuredClone(inputs);
    const hits = suggestAlignments(inputs[0], inputs[1]);
    expect(hits.map(h => [h.playId, h.originalId])).toEqual([['play:digest:5', 'ref:port'], ['play:7', 'ref:letter']]);
    for (const hit of hits) {
      expect(hit.score).toBeGreaterThan(0);
      expect(hit.score).toBeLessThanOrEqual(1);
      expect(hit.reason).toContain('「');
    }
    expect(hits[0].reason).toContain('风车码头');
    expect(inputs).toEqual(before);
  });

  it('does not infer an encounter from the same clock, one repeated name, a shared title or a recap', () => {
    const long = '阿尔维诺斯';
    const originals = [
      port, { ...letter, title: long, summary: long + '登上火车。' },
      { ...letter, id: 'ref:recap', summary: '原作参考（原作进程·' + played.title + '）\n' + letter.summary },
    ];
    expect(suggestAlignments(originals, [
      scene('play:one', '鸢尾的午餐', '鸢尾到茶馆吃点心。'),
      scene('play:two', port.title, '雾散开了。'),
      scene('play:three', long + '的便签', long + '正在抄写笔记。'),
      scene('play:four', '晚饭', '前情回顾：' + played.summary + '\n两人吃完晚饭。'),
    ])).toEqual([]);
    expect(suggestAlignments([originals[2]], [played])).toEqual([]);
  });

  it('rejects future, unranked and ambiguous scenes and empty inputs', () => {
    const clone = { ...port, id: 'ref:double', rank: 3 };
    expect(suggestAlignments([port, clone], [played])).toEqual([]);
    expect(suggestAlignments([{ ...port, phase: 'next' }, { ...port, phase: 'pending' }, { ...port, rank: undefined }], [played])).toEqual([]);
    expect(suggestAlignments([port], [])).toEqual([]);
    expect(suggestAlignments([], [played])).toEqual([]);
  });

  it('returns one suggestion per event, even if a caller includes the same event twice', () => {
    expect(suggestAlignments([port], [played, { ...played }])).toHaveLength(1);
  });

  it('keeps successive events in the same scene and drops a later return to a previous rank', () => {
    const later = { ...played, id: 'play:return' };
    const again = { ...receive, id: 'play:another' };
    const hits = suggestAlignments([port, { ...letter, rank: 37 }], [played, receive, again, later]);
    expect(hits.map(h => h.playId)).toEqual([played.id, receive.id, again.id]);
    expect(hits.map(h => h.originalId)).toEqual([port.id, letter.id, letter.id]);
  });

  it('does not let a repeated run of weaker candidates outvote a strong match on either side', () => {
    const echoes = Array.from({ length: 30 }, (_, i) => ({ ...played, id: 'play:echo:' + i }));
    const direct = suggestAlignments([port, letter], [receive]);
    expect(suggestAlignments([port, letter], [receive, ...echoes])).toEqual(direct);
    expect(suggestAlignments([{ ...letter, rank: 1 }, { ...port, rank: 2 }], [...echoes, receive])).toEqual(direct);
  });

  it('leaves both sides of an equally supported reversal unresolved without dropping a later unambiguous scene', () => {
    const original = (id: string, rank: number, terms: string): OverviewNode => ({
      ...scene('ref:' + id, terms, terms + ' clues'), rank, phase: 'before',
    });
    const refs = [original('a', 1, 'amber coach ferry'), original('b', 2, 'light torch tower'), original('c', 3, 'snowy cloud eagle')];
    const events = refs.map(r => scene('play:' + r.rank, 'visit ' + r.title, r.title));
    expect(suggestAlignments(refs, events)).toHaveLength(3);
    expect(suggestAlignments(refs, [events[1], events[0], events[2]])).toMatchObject([{ originalId: 'ref:c' }]);
  });

  it.each(['尚未', '没有', '计划', '如果', '明日将会', '拒绝'])('skips hypothetical or unrealized outcomes marked %s', marker => {
    expect(suggestAlignments([port], [{ ...played, summary: played.summary.replace('亲手', marker) }])).toEqual([]);
  });

  it('compares normalized foreign words without accepting a planned action', () => {
    const original = { ...port, title: 'Linn delivers the silver compass', summary: 'At Harbor Station, Linn hands the silver compass to the pilot.' };
    const play = scene('play:station', 'LINN hands over the compass', 'The pilot receives a silver compass from Linn at Harbor Station.');
    const plan = scene('play:plan', play.title, 'Linn will give the pilot a silver compass at Harbor Station tomorrow.');
    expect(suggestAlignments([original], [play, plan])).toMatchObject([{ playId: play.id, originalId: original.id }]);
  });
});
