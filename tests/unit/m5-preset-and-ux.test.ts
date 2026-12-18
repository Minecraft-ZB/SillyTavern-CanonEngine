import { describe, expect, it } from 'vitest';
import { resolvePolicy } from '../../src/core/runtime/prompt-policy';
import { runGate } from '../../src/core/runtime/gate';
import { parsePanel } from '../../src/hosts/sillytavern/card-map';
import { checkFormat, policyFor, scopeKeys, savePage, rememberCopy, inheritCopy, type PromptBook } from '../../src/hosts/sillytavern/prompt-book';
import { detectExtraWrapperTags, parseExcludeTags, storyForRetainedReview, storyForReview } from '../../src/hosts/sillytavern/story';
import { humanizeDetail, isTagOrThinkingIssue, type Entry } from '../../src/hosts/sillytavern/monitor-model';
import { makeEngine, tick } from './fake';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';

const demoPackText = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');

describe('1.90.0 Batch 1: preset tags, custom exclude, stray closing wrappers, and card panel parsing', () => {
  it('ignores stray top-level closing wrapper tags without aborting <story_scene> and <think> stripping', () => {
    const raw = '<think>internal planning</think>\n<combat_driver>none</combat_driver>\n'
      + '<story_scene><locator>1096-12-30 20:31</locator>雨后的小巷一片寂静。<bbi_image><nl>alley</nl></bbi_image></story_scene>\n'
      + '<status>【时间】1096年12月30日 20:31</status></status>\n</wlog>';
    const cleaned = storyForReview(raw);
    expect(cleaned).toBe('1096-12-30 20:31\n雨后的小巷一片寂静。');
    expect(cleaned).not.toContain('<think>');
    expect(cleaned).not.toContain('<status>');
    expect(cleaned).not.toContain('<combat_driver>');
  });

  it('still bails out on genuinely unclosed <think> so runGate rejects leaked reasoning', () => {
    const raw = '<think>oops unclosed reasoning\n<story_scene>雨后的小巷一片寂静。</story_scene>';
    const cleaned = storyForReview(raw);
    expect(cleaned).toBe(raw);
    expect(cleaned).toContain('<think>');
  });

  it('strips user-configured exclude tags in both <story_scene> and plain-prose replies and detects extra tags', () => {
    const rawWithScene = '<story_scene>街道尽头亮起一盏路灯。</story_scene><silu>节点推进记录</silu><weizhi>主线节点：第51幕</weizhi>';
    expect(detectExtraWrapperTags(rawWithScene)).toEqual(['silu', 'weizhi']);
    expect(storyForReview(rawWithScene, '', { exclude: 'silu, weizhi' })).toBe('街道尽头亮起一盏路灯。');
    expect(detectExtraWrapperTags(rawWithScene, '', { exclude: 'silu, weizhi' })).toEqual([]);

    const rawPlain = '街道尽头亮起一盏路灯。\n<silu>节点推进记录</silu>\n<weizhi>位置标记</weizhi>';
    expect(storyForReview(rawPlain, '', { exclude: 'silu，weizhi' })).toBe('街道尽头亮起一盏路灯。');
    expect(storyForRetainedReview(rawPlain, '', { exclude: 'silu weizhi' })).toBe('街道尽头亮起一盏路灯。');
    // Unclosed custom tag in plain prose leaves text untouched for safety
    const broken = '正文内容<silu>未闭合';
    expect(storyForReview(broken, '', { exclude: 'silu' })).toBe(broken);
  });

  it('validates and persists custom exclude tags through PromptBook copy inheritance', async () => {
    const pBad = resolvePolicy(true, [{ exclude: 'silu, think, <bad>' }]);
    expect(checkFormat(pBad)).toContain('无效项');
    const pGood = resolvePolicy(true, [{ exclude: 'silu, weizhi' }]);
    expect(checkFormat(pGood)).toBe('');
    expect(parseExcludeTags('silu，weizhi; silu').tags).toEqual(['silu', 'weizhi']);

    const { engine, host } = makeEngine();
    await engine.bind(demoPackText, { mode: 'new', startTick: tick(1, 8) });
    const avatar = 'demo.png';
    const parent = structuredClone(engine.campaign()!);
    const keys = scopeKeys(avatar, parent);
    let book: PromptBook | undefined = savePage(undefined, keys[2], { mode: 'guided', exclude: 'silu, weizhi' });
    const eff = policyFor(book, keys, false);
    expect(eff.exclude).toBe('silu, weizhi');
    const target = (file_name: string) => ({ avatar_url: avatar, is_group: false, file_name });
    book = rememberCopy(book, avatar, parent, false, { sourceTarget: target(parent.chatId + '.jsonl'), targetTarget: target('branch-1'), branchName: 'branch-1' });
    book = inheritCopy(book, avatar, parent, 'branch-1', 'b-child', false, true);
    expect(policyFor(book, scopeKeys(avatar, { ...parent, branchId: 'b-child' }), false).exclude).toBe('silu, weizhi');
    void host;
  });

  it('parses Chinese and ASCII bracketed panel lines before colon-splitting so HH:MM values stay intact', () => {
    const text = '<status>\n【时间】1096年12月30日 20:31 星期日\n【地点】贫民窟 · 死胡同\n[状态]: 警惕\n- 余额: 500\n</status>';
    const parsed = parsePanel(text, 'status');
    expect(parsed).toEqual({
      时间: '1096年12月30日 20:31 星期日',
      地点: '贫民窟 · 死胡同',
      状态: '警惕',
      余额: '500',
    });
  });

  it('humanizes thinking/tag monitor rejections and flags tag issues for quick Prompt Center jump', () => {
    const entry: Entry = {
      id: 'm1', op: 'normal', started: 1, ended: 2, version: '1.90.0', outcome: 'committed',
      messages: 10, revision: 1, pack: '1', notes: [], calls: [],
      steps: [
        { key: 'gate', at: 10, ms: 5, state: 'blocked', detail: '原文 11382 字符 · 实际送审 11382 字符 · The reply contains the own reasoning of its writer (a thinking marker and the planning after it). Write only the story.' },
      ],
    };
    expect(isTagOrThinkingIssue(entry)).toBe(true);
    const zh = humanizeDetail(entry.steps[0].detail);
    expect(zh).toContain('思考标签误入正文');
    expect(zh).toContain('预设面板未被剥离');
    const labelZh = humanizeDetail('engine_label_in_prose: <silu>');
    expect(labelZh).toContain('额外忽略标签');
    void runGate;
  });
});
