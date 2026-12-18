import { describe, expect, it } from 'vitest';
import {
  collectChatWorldNames,
  collectExtraWorldNames,
  scanBooks,
  type BookSet,
} from '../../src/hosts/sillytavern/atlas-source';
import { buildCoverageLedger, summarizeLedger } from '../../src/hosts/sillytavern/atlas-ledger';
import { atlasDraft, blockingProblems } from '../../src/hosts/sillytavern/atlas-pack';
import { item, problems } from '../../src/hosts/sillytavern/atlas-pipeline';
import { storyForRetainedReview, storyForReview } from '../../src/hosts/sillytavern/story';

describe('1.89.1 worldbook discovery, lane routing, and coverage pending split', () => {
  it('collects extra character worldbooks from getCharaAuxWorlds and charLore by avatar, stem, or name', () => {
    const ch = { avatar: 'HeroCard.png', name: '海港旅人' };
    const wi = {
      getCharaAuxWorlds: (k: string) => (k === 'HeroCard.png' ? ['附加书A', ' 附加书A '] : []),
      world_info: {
        charLore: [
          { name: 'HeroCard', extraBooks: ['附加书B'] },
          { name: '海港旅人', extraBooks: ['附加书C', ''] },
          { name: 'OtherCard', extraBooks: ['无关书'] },
        ],
      },
    };
    expect(collectExtraWorldNames(ch, wi)).toEqual(['附加书A', '附加书B', '附加书C']);
  });

  it('collects single and multi-book chat worldbooks from getChatWorldInfoNames and chatMetadata', () => {
    expect(collectChatWorldNames({ chatMetadata: { world_info: '单本聊天书' } }, {})).toEqual(['单本聊天书']);
    expect(collectChatWorldNames({ chatMetadata: { world_info: ['聊天书1', '聊天书2', '聊天书1'] } }, {})).toEqual([
      '聊天书1',
      '聊天书2',
    ]);
    expect(
      collectChatWorldNames(
        { chatMetadata: { world_info: ['聊天书1'] } },
        { getChatWorldInfoNames: () => ['聊天书2', '聊天书1'] },
      ),
    ).toEqual(['聊天书2', '聊天书1']);
  });

  it('routes act/chapter/prologue headings to 历史任务 without touching character entries or chunk hash', async () => {
    const set: BookSet = {
      card: 'c1',
      title: '测试卡',
      books: [{ name: '测试主线书', role: '本聊天', selected: true }],
      load: async () => ({
        entries: {
          0: { uid: 0, comment: '第一幕', content: '风暴降临港口，众人开始撤离。', key: [] },
          1: { uid: 1, comment: '第十二幕', content: '钟声敲响，决战落幕。', key: [] },
          2: { uid: 2, comment: 'Chapter 3', content: 'The convoy leaves at dawn.', key: [] },
          3: { uid: 3, comment: '思路与位置', content: '作者备注与排版说明。', key: [] },
          4: { uid: 4, comment: '[角色]:守灯人', content: '常年驻守灯塔。', key: ['守灯人'] },
          5: { uid: 5, comment: '无标题段落', content: '# 序章\n清晨的雾气笼罩港口。', key: [] },
        },
      }),
    };
    const scan = await scanBooks(set, new AbortController().signal);
    const byUid = new Map(scan.units.map((u) => [u.refs[0].uid, u]));
    expect(byUid.get('0')?.lane).toBe('历史任务');
    expect(byUid.get('1')?.lane).toBe('历史任务');
    expect(byUid.get('2')?.lane).toBe('历史任务');
    expect(byUid.get('3')?.lane).toBe('综合');
    expect(byUid.get('4')?.lane).toBe('人物关系');
    expect(byUid.get('5')?.lane).toBe('历史任务');
  });

  it('separates unextracted pending entries from conditionally held entries while keeping summary.held compatible', async () => {
    const set: BookSet = {
      card: 'c1',
      title: '测试卡',
      books: [{ name: '书', role: '角色主书', selected: true }],
      load: async () => ({
        entries: {
          1: { uid: 1, comment: '第一幕', content: '正常剧情正文，尚未提取。'.repeat(20), key: [] },
          2: { uid: 2, comment: '动态条目', content: '<% if (unknownFn()) { %>隐藏<% } %>', key: [] },
        },
      }),
    };
    const scan = await scanBooks(set, new AbortController().signal);
    const ledger = buildCoverageLedger({ scan, candidates: [], orderedIds: [] });
    const sum = summarizeLedger(ledger);
    expect(sum.pending).toBe(1);
    expect(sum.held - sum.pending).toBe(scan.held.length);
    expect(sum.held).toBe(1 + scan.held.length);
  });

  it('tolerates empty history.result in blockingProblems and atlasDraft without altering raw problems()', async () => {
    const set: BookSet = {
      card: 'c1',
      title: '测试卡',
      books: [{ name: '书', role: '角色主书', selected: true }],
      load: async () => ({
        entries: { 1: { uid: 1, comment: '历史 · 建城', content: '1090年众人在此建城并定居。', key: [] } },
      }),
    };
    const scan = await scanBooks(set, new AbortController().signal);
    const u = scan.units[0];
    const hist = item({
      kind: 'history',
      name: '建城',
      text: '1090年众人在此建城并定居。',
      result: '',
      quote: '1090年众人在此建城并定居。',
    });
    expect(problems(hist, u)).toContain('历史缺少实际结果');
    expect(blockingProblems(hist, u)).toEqual([]);
    const badQuote = item({ kind: 'person', name: '某人', text: '介绍', quote: '原文里不存在的句子' });
    expect(blockingProblems(badQuote, u)).toContain('请补充本片段的连续原文引文');
    const draft = atlasDraft('测试卡', [u], {
      [u.hash]: { items: [hist], skip: '', reviewed: true, approved: true, issues: [], model: 'm', reviewer: 'r' },
    });
    expect(draft.world.events[0]?.summary).toEqual({
      course: '1090年众人在此建城并定居。',
      result: '1090年众人在此建城并定居。',
    });
  });

  it('strips prefilled think blocks, planning comments, and stray closing tags in retained review while keeping timestamps', () => {
    const legacy = '<!-- begin_of_Subtext_think -->内部规划<cot>草稿<!-- end_of_Subtext_think --></thinking><time_format>1096-12-23 08:00</time_format><content><!-- 累计:0/500 -->大门打开了。<!-- Prism:备注 --></content><branches><details><summary>选项</summary>A</details></branches>';
    const cleaned = storyForRetainedReview(legacy);
    expect(cleaned).toContain('1096-12-23 08:00');
    expect(cleaned).toContain('大门打开了。');
    expect(cleaned).not.toMatch(/Subtext|内部规划|草稿|累计|Prism|选项|<!--|thinking/);

    const modern = '<think>思考</think><acg_think>心理</acg_think><story_scene><locator>20:26</locator>车队冲过桥底。</story_scene><memory_log>记</memory_log></wlog><status>x</status></status>';
    const cleanedModern = storyForRetainedReview(modern);
    expect(cleanedModern).toContain('20:26');
    expect(cleanedModern).toContain('车队冲过桥底。');
    expect(cleanedModern).not.toMatch(/思考|心理|wlog|memory_log|status/);

    const balancedDraft = '<think>t</think><acg_think>a</acg_think><story_scene>正文。</story_scene>';
    expect(storyForReview(balancedDraft)).toBe('正文。');
  });
});
