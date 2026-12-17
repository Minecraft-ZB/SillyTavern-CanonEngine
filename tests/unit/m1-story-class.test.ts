import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OriginalEvent, StoryClass, StoryDomain, StoryReality, StoryTrackKind } from '../../src/core';
import { classifyStory, drivesStory, sameWorld, storyLabels } from '../../src/core/runtime/story-class';
import { sha256 } from '../../src/core/domain/util';
import type { GraphData } from '../../src/core/ui/graph';
import { packOverview } from '../../src/core/ui/overview-model';

const row = (title: string, extra: Partial<OriginalEvent> = {}): OriginalEvent => ({
  id: title,
  title,
  summary: '港口记录了这一条目。',
  source: '档案集 · #1 · 第 1 段',
  timeNote: '日期 · AI 推定',
  tick: 10,
  ...extra,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('M1 story classification, axes and metadata', () => {
  it('exposes rule label, attaches orthogonal axes and preserves saved row.story verbatim', () => {
    expect(storyLabels.rule).toBe('世界规则');
    expect(Object.keys(storyLabels)).toEqual(['main', 'side', 'past', 'fiction', 'rule', 'unknown']);

    const reality: StoryReality = 'dream_vision';
    const domain: StoryDomain = 'world_rule';
    const track: StoryTrackKind = 'companion';
    expect([reality, domain, track]).toHaveLength(3);

    expect(classifyStory(row('启航'), { heading: '主线剧情', body: '' })).toMatchObject({
      kind: 'main', reality: 'canon_present', domain: 'plot_beat', trackKind: 'main',
    });
    expect(classifyStory(row('巡逻'), { heading: '角色故事', body: '' })).toMatchObject({
      kind: 'side', reality: 'canon_present', domain: 'plot_beat', trackKind: 'companion',
    });
    expect(classifyStory(row('送信'), { heading: '支线任务', body: '' })).toMatchObject({
      kind: 'side', reality: 'canon_present', domain: 'plot_beat', trackKind: 'side',
    });
    expect(classifyStory(row('旧事'), { heading: '人物往事', body: '' })).toMatchObject({
      kind: 'past', reality: 'canon_past', domain: 'plot_beat', trackKind: 'backstory',
    });
    expect(classifyStory(row('决斗'), { heading: '世界内的小说', body: '' })).toMatchObject({
      kind: 'fiction', reality: 'in_world_fiction', domain: 'plot_beat', trackKind: 'unclassified',
    });
    expect(classifyStory(row('未知'))).toMatchObject({
      kind: 'unknown', reality: 'canon_present', domain: 'plot_beat', trackKind: 'unclassified',
    });

    const saved: StoryClass = { kind: 'main', reason: '人工核对' };
    expect(classifyStory(row('旧条', { story: saved }))).toBe(saved);
  });

  it('classifies standing world rules by itemKind or generic topic+modal cues without overriding fiction or chapters', () => {
    const byKind = classifyStory(row('港口通行'), { heading: '设定集', body: '', itemKind: 'rule' });
    expect(byKind).toMatchObject({ kind: 'rule', domain: 'world_rule', reality: 'canon_present', trackKind: 'unclassified' });

    // A rule inside an in-world novel stays fiction.
    const novelRule = classifyStory(row('夜灯规则'), {
      heading: '馆藏《归航》', body: '- 类型：小说\n书中规定熄灯。', itemKind: 'rule',
    });
    expect(novelRule.kind).toBe('fiction');

    // Heuristic topic + modal/frequency without chapter marker.
    expect(classifyStory(row('盘后交易规则', { summary: '交易双方必须登记，盘后禁止私下结算。' }))).toMatchObject({
      kind: 'rule', domain: 'world_rule', reality: 'canon_present',
    });
    expect(classifyStory(row('古物保留条件'), {
      heading: '管理制度', body: '所有样本仅在获得研究权限后允许长期保留。',
    }).kind).toBe('rule');
    expect(classifyStory(row('Harbor rule', { summary: 'Vessels must report daily upon arrival.' })).kind).toBe('rule');

    // Single signal alone does not trigger rule.
    expect(classifyStory(row('今日天气', { summary: '港口经常下雨。' })).kind).toBe('unknown');
    expect(classifyStory(row('打破旧规则', { summary: '他撕毁了契约。' })).kind).toBe('unknown');

    // Chapter-marked beat discussing a rule remains main.
    expect(classifyStory(row('商议交易规则', { summary: '众人决定今后必须登记。' }), {
      heading: '第二章', body: '主线事件1：商议交易规则',
    }).kind).toBe('main');
  });

  it('recognizes extended in-world media, game suffixes and workType up to 2000 chars without false positives on real chapters', () => {
    for (const heading of [
      '虚构游戏《星港》', '电子游戏《骰子》', '桌上游戏：航路', '卡内游戏介绍', '小游戏合集',
      '童话《玻璃船》', '寓言故事：渡鸦', '动画片《云舟》', '绘本《海雾》', '歌剧《夜航》',
      '民间传说：守灯人', '神话故事集', '传说《白鲸》',
    ]) {
      expect(classifyStory(row('内部情节'), { heading, body: '' }), heading).toMatchObject({
        kind: 'fiction', reality: 'in_world_fiction',
      });
    }

    const deepBody = '序言。'.repeat(300) + '\n类型：桌面卡牌游戏\n玩家抽取两张牌。';
    expect(deepBody.indexOf('类型：')).toBeGreaterThan(650);
    expect(deepBody.indexOf('类型：')).toBeLessThan(2000);
    expect(classifyStory(row('抽牌对决'), { heading: '馆藏条目', body: deepBody })).toMatchObject({
      kind: 'fiction', reality: 'in_world_fiction',
    });

    // Real chapter titles mentioning legend/game stay main.
    expect(classifyStory(row('抵达遗迹'), { heading: '第一章：失落的传说', body: '' }).kind).toBe('main');
    expect(classifyStory(row('识破陷阱'), { heading: '第二章：危险的游戏', body: '' }).kind).toBe('main');

    // Real-world play/watch actions are kept out of nested fiction.
    expect(classifyStory(row('主角游玩电子游戏《星港》'), { heading: '电子游戏《星港》', body: '' }).kind).toBe('unknown');
    expect(classifyStory(row('主角玩小游戏'), { heading: '第三章', body: '' }).kind).toBe('main');
    // The noun "玩家" must not trigger the verb "玩".
    expect(classifyStory(row('游戏内的玩家误入梦境'), { heading: '设定', body: '' }).kind).toBe('fiction');
  });

  it('classifies dreams and simulations as dream_vision while keeping real investigation or waking actions', () => {
    expect(classifyStory(row('高塔崩塌'), { heading: '梦境记录', body: '天空倒悬。' })).toMatchObject({
      kind: 'fiction', reality: 'dream_vision',
    });
    expect(classifyStory(row('模拟体验中的试炼'), { heading: '训练室', body: '类型：模拟体验\n开始。' })).toMatchObject({
      kind: 'fiction', reality: 'dream_vision',
    });
    expect(classifyStory(row('坠落'), { heading: '第一章', body: '梦境情节：坠落' })).toMatchObject({
      kind: 'fiction', reality: 'dream_vision',
    });
    expect(classifyStory(row('噩梦重演'), { heading: '第一章', body: '' })).toMatchObject({
      kind: 'fiction', reality: 'dream_vision',
    });

    // Waking up or investigating in reality stays non-fiction.
    expect(classifyStory(row('从噩梦中惊醒'), { heading: '第一章', body: '主线事件1：从噩梦中惊醒' }).kind).toBe('main');
    expect(classifyStory(row('调查梦境异象'), { heading: '第一章', body: '主线事件1：调查梦境异象' }).kind).toBe('main');
    expect(classifyStory(row('退出模拟返回现实'), { heading: '模拟体验', body: '' }).kind).toBe('unknown');
  });

  it('no longer blocks inMemory classification on the removed narrow term 提灯', () => {
    const r = row('旧巷', { summary: '原作参考（原作进程·记忆中）\n他在旧巷提灯穿行。' });
    const src = { heading: '第一章', body: '进入他的记忆中，他在旧巷提灯穿行，寻找遗落的信件。醒来后已是清晨。' };
    expect(classifyStory(r, src)).toMatchObject({ kind: 'past', reality: 'canon_past' });
  });

  it('avoids misclassifying character profiles on a lone 曾经 and protects explicit chapter sections from recall words', () => {
    const profileBody = '船长负责港口日常调度。'.repeat(15) + '她曾经去过北方一次。如今每天在码头值班。';
    expect(classifyStory(row('码头值班', { summary: '船长每天在码头值班。' }), {
      heading: '角色档案：船长', body: profileBody,
    }).kind).toBe('unknown');

    expect(classifyStory(row('童年学艺', { summary: '早年在北方渔村学过航海。' }), {
      heading: '角色档案：船长', body: profileBody,
    }).kind).toBe('past');

    expect(classifyStory(row('初入港口', { summary: '初来乍到。' }), {
      heading: '人物小传：船长', body: '一段记录。',
    }).kind).toBe('past');

    // Explicit chapter section should not be dragged into past by recall words or head-level past text.
    const chBody = '主线事件1：回顾旧案\n众人谈起三年前的失火，随后前往钟楼。';
    expect(classifyStory(row('回顾旧案', {
      summary: '众人谈起三年前的失火。', timeNote: '日期 · 原文时距推定',
    }), { heading: '前史与主线', body: chBody }).kind).toBe('main');

    // Explicit editorial note still forces past.
    expect(classifyStory(row('回顾旧案', {
      editNote: '保留旧事时间',
    }), { heading: '第一章', body: chBody }).kind).toBe('past');
  });

  it('handles drivesStory, sameWorld, overview rule lane and optional OriginalEvent fields', () => {
    const ruleRow = row('禁令', { story: { kind: 'rule', reason: '常设' } });
    const mainRow = row('启航', {
      story: { kind: 'main', reason: '主线' },
      refs: [{ book: '档案集', uid: '1', title: '第一章', part: 1 }],
      unitHash: 'h1',
      itemKind: 'history',
      linkedEventIds: ['e2'],
      referencedTimes: [{ label: '三年前', daysBefore: 1095, role: 'mentioned' }],
      trigger: '潮汐退去',
      course: '船队离港',
      beats: ['鸣笛', '起锚'],
      stateChanges: ['港口清空'],
      actors: ['船长'],
      locations: ['码头'],
    });
    const dreamRow = row('噩梦', { story: { kind: 'fiction', reason: '梦境', reality: 'dream_vision' } });
    const untypedRule = row('禁令', { summary: '未经许可不得入内。' });
    const untypedFiction = row('书中情节：决斗');

    expect(drivesStory(ruleRow)).toBe(false);
    expect(drivesStory(mainRow)).toBe(true);
    expect(drivesStory(untypedRule)).toBe(true);
    expect(drivesStory(untypedFiction)).toBe(false);

    expect(sameWorld(ruleRow, mainRow)).toBe(true);
    expect(sameWorld(dreamRow, mainRow)).toBe(false);

    const g: GraphData = { nodes: [], edges: [], nowTick: 0, arcs: [] };
    const overview = packOverview(g, new Map([[ruleRow.id, ruleRow]]));
    const ruleLane = overview.lanes.find((l) => l.id === 'rule');
    expect(ruleLane?.title).toBe('世界规则 · 常设');
    expect(ruleLane?.nodes.map((n) => n.originalId)).toEqual(['禁令']);
  });

  it('detects serverRulesMismatch only when both local and remote hashes are non-empty and unequal', async () => {
    vi.resetModules();
    vi.stubGlobal('__CANON_CHECKPOINT__', '');
    vi.stubGlobal('__CANON_FAMILY__', '');
    vi.stubGlobal('__CANON_CHARACTER__', '');
    vi.stubGlobal('__CANON_ASSET_RULES__', '');
    vi.stubGlobal('location', { origin: 'https://host.test' });
    vi.stubGlobal('SillyTavern', { getContext: () => ({ getRequestHeaders: () => ({}) }) });

    let remoteRules = '';
    vi.stubGlobal('fetch', async (input: any) => {
      const url = String(input);
      if (url.endsWith('checkpoint.local.json')) return Response.json({ version: 2, universal: true });
      if (url === '/api/plugins/canon-memory/capabilities') {
        return Response.json({ version: 2, namespace: sha256('ns'), serverRules: remoteRules });
      }
      throw Error('unexpected ' + url);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    await cp.loadLocalBinding('https://host.test/ext/dist/index.js');

    // Both empty -> false
    await cp.discoverMemory();
    expect(cp.serverRulesMismatch()).toBe(false);

    // Only remote set -> false
    remoteRules = 'hash-remote';
    await cp.discoverMemory();
    expect(cp.serverRulesMismatch()).toBe(false);

    // Matching -> false
    vi.stubGlobal('__CANON_SERVER_RULES__', 'hash-remote');
    expect(cp.serverRulesMismatch()).toBe(false);
    await cp.discoverMemory();
    expect(warn).not.toHaveBeenCalled();

    // Only local set -> false
    remoteRules = '';
    await cp.discoverMemory();
    expect(cp.serverRulesMismatch()).toBe(false);

    // Both set and different -> true, and discoverMemory warns
    remoteRules = 'hash-other';
    await cp.discoverMemory();
    expect(cp.serverRulesMismatch()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
