import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LOCAL_LORE_MUTE_REASON,
  textHash,
  type OriginalEvent,
  type OriginalOrder,
  type LoreEntry,
  type PromptPolicy,
} from '../../src/core';
import { orderProgress } from '../../src/core/runtime/original-order';
import { scanBooks, type BookSet } from '../../src/hosts/sillytavern/atlas-source';
import { applyLoreScan } from '../../src/hosts/sillytavern/lorescan';
import {
  buildLoreMutePreset,
  classifyLoreEntries,
  extractOriginalSources,
  extractPackSources,
  type RawLoreItem,
} from '../../src/hosts/sillytavern/lore-manager';
import { collectCheckupItems } from '../../src/hosts/sillytavern/checkup-ui';
import { previewOrder } from '../../src/hosts/sillytavern/original-order-ui';
import { applyDraft, library } from '../../src/hosts/sillytavern/workshop-data';
import { consult } from '../../src/hosts/sillytavern/workshop-ai';
import { ROOT } from './helpers';
import { makeEngine } from './fake';

const demoPackText = () => readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');

describe('v1.91.0 worldbook batch manager, checkup, manual order & workshop control', () => {
  it('classifies worldbook entries generically and protects MVU/mechanism entries from presets', () => {
    const originalLine: OriginalEvent[] = [
      { id: 'ev1', tick: 10, title: '第一章 · 遇袭', summary: '主角遇袭', timeNote: '顺位', source: '剧情主线 · #10 · 第 1 段' },
      { id: 'ev2', tick: 20, title: '第二章 · 汇合', summary: '众人汇合', timeNote: '顺位', source: '剧情主线 · #11 · 第 2 段' },
    ];
    const raw: RawLoreItem[] = [
      {
        book: '主世界书', role: '角色主书', uid: 1, title: '[InitVar] 变量初始化',
        content: '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>\nstat_data.hp = 100',
        keys: [], constant: true, sourceDisabled: false, editableSource: true,
      },
      {
        book: '主世界书', role: '角色主书', uid: 2, title: '写作风格与状态栏',
        content: '每次回复末尾附带 <status> 与 <selection> 供玩家交互。',
        keys: [], constant: true, sourceDisabled: false, editableSource: true,
      },
      {
        book: '主世界书', role: '角色主书', uid: 13, title: '思路与位置',
        content: '每次回复必须先输出 <silu>当前剧情节点运行状态</silu> 和 <weizhi>地点</weizhi>。',
        keys: [], constant: true, sourceDisabled: false, editableSource: true,
      },
      {
        book: '剧情主线', role: '角色附加', uid: 10, title: '第一幕：街区遇袭',
        content: '敌方突袭了北门街区，众人奋力突围。',
        keys: ['北门'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: '主世界书', role: '角色主书', uid: 20, title: '北方城邦设定',
        content: '北方城邦以采矿和铁路运输闻名。',
        keys: ['北方城邦'], constant: false, sourceDisabled: false, editableSource: true,
      },
      {
        book: '主世界书', role: '角色主书', uid: 21, title: '旧版停用设定',
        content: '这是一段已经在原世界书里停用的旧设定。',
        keys: ['旧设定'], constant: false, sourceDisabled: true, editableSource: true,
      },
    ];
    const rows = classifyLoreEntries(raw, {
      originalSources: extractOriginalSources(originalLine),
      packSources: extractPackSources([{ title: '主世界书 · #20 · 第 1 段' }]),
    });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    expect(byKey.get('主世界书|1')?.category).toBe('mechanism');
    expect(byKey.get('主世界书|2')?.category).toBe('mechanism');
    expect(byKey.get('主世界书|13')?.category).toBe('tracker_conflict');
    expect(byKey.get('剧情主线|10')?.category).toBe('story_in_order');
    expect(byKey.get('主世界书|20')?.category).toBe('in_pack');
    expect(byKey.get('主世界书|21')?.category).toBe('setting');

    const storyAndConflict = buildLoreMutePreset(rows, 'story_and_conflict');
    expect(storyAndConflict.map((x) => `${x.book}|${x.uid}`)).toEqual(['主世界书|13', '剧情主线|10']);

    const nonMech = buildLoreMutePreset(rows, 'non_mechanism');
    expect(nonMech.map((x) => `${x.book}|${x.uid}`)).toEqual(['主世界书|13', '剧情主线|10', '主世界书|20']);
    // Mechanism entries and already-disabled source entries are never touched by mute presets
    expect(nonMech.some((x) => x.uid === 1 || x.uid === 2 || x.uid === 21)).toBe(false);
  });

  it('scanBooks skips disabled entries by default and reads them when includeDisabled is true', async () => {
    const set: BookSet = {
      card: 'card_demo',
      title: '测试角色',
      books: [{ name: '测试世界书', role: '角色主书', selected: true }],
      load: async () => ({
        entries: {
          0: { uid: 0, comment: '开启条目', content: '主角在城邦担任向导，熟悉每一条小巷。', key: ['向导'], disable: false },
          1: { uid: 1, comment: '停用章节', content: '第三幕：在暴雨中护送物资抵达南门，并与守卫长会合。', key: ['南门'], disable: true },
        },
      }),
    };
    const ac = new AbortController();
    const defaultScan = await scanBooks(set, ac.signal);
    expect(defaultScan.disabled).toBe(1);
    expect(defaultScan.units).toHaveLength(1);

    const withDisabled = await scanBooks(set, ac.signal, new Set(), undefined, { includeDisabled: true });
    expect(withDisabled.disabled).toBe(0);
    expect(withDisabled.units).toHaveLength(2);
    expect(withDisabled.units.some((u) => u.refs[0].title === '停用章节')).toBe(true);
  });

  it('persists compact per-chat silent lore disables, applies them via applyLoreScan, and restores cleanly', async () => {
    const { engine } = makeEngine();
    await engine.bind(demoPackText(), { mode: 'new', startTick: 2010 });
    await engine.reconcile('init', { allowModel: false });

    const longBody = '这是很长的一段剧情文本。'.repeat(200);
    const res = await engine.setLocalLoreDisables([
      { book: '主线书', uid: 7, title: '第七幕', content: longBody, disable: true },
    ]);
    expect(res).toEqual({ added: 1, removed: 0, total: 1 });

    const ov = engine.campaign()!.worldSettings!.overrides[0];
    expect(ov.reason).toBe(LOCAL_LORE_MUTE_REASON);
    expect(ov.original.length).toBeLessThanOrEqual(160);
    expect(ov.originalHash).toBe(textHash(longBody));

    const scan = engine.loreScan();
    expect(scan).not.toBeNull();
    const entry = { world: '主线书', uid: 7, comment: '第七幕', content: longBody, disable: false };
    const applied = applyLoreScan({ characterLore: [entry] }, scan!, { ...entry });
    expect(applied.applied).toBe(1);
    expect(entry.disable).toBe(true);

    // Preserved across recheckWorld when there are no worldChanges
    await engine.recheckWorld();
    expect(engine.campaign()!.worldSettings!.overrides).toHaveLength(1);

    // Restoring removes worldSettings cleanly
    const restored = await engine.setLocalLoreDisables([
      { book: '主线书', uid: 7, title: '第七幕', content: longBody, disable: false },
    ]);
    expect(restored).toEqual({ added: 0, removed: 1, total: 0 });
    expect(engine.campaign()!.worldSettings).toBeUndefined();
  });

  it('advances originalOrder deterministically past manualDone and manualSkipped without miscounting skipped as done', () => {
    const rows: OriginalEvent[] = [
      { id: 'a', tick: 10, title: '第一幕', summary: '一', timeNote: '顺位', source: '书 · #1' },
      { id: 'b', tick: 20, title: '第二幕', summary: '二', timeNote: '顺位', source: '书 · #2' },
      { id: 'c', tick: 30, title: '第三幕', summary: '三', timeNote: '顺位', source: '书 · #3' },
      { id: 'd', tick: 40, title: '第四幕', summary: '四', timeNote: '顺位', source: '书 · #4' },
    ];
    const order: OriginalOrder = {
      version: 1,
      ids: ['a', 'b', 'c', 'd'],
      startId: 'a',
      manualDone: ['a'],
      manualSkipped: ['b'],
    };
    const prog = orderProgress(rows, order, []);
    expect(prog.done.has('a')).toBe(true);
    expect(prog.done.has('b')).toBe(false);
    expect(prog.skipped?.has('b')).toBe(true);
    expect(prog.next?.id).toBe('c');
    expect(prog.at).toBe(2);

    const ui = previewOrder(order, prog.done);
    expect(ui.phases.get('a')).toBe('done');
    expect(ui.phases.get('b')).toBe('skipped');
    expect(ui.phases.get('c')).toBe('next');
    expect(ui.phases.get('d')).toBe('pending');
    expect(ui.completed).toBe(1);
    expect(ui.skipped).toBe(1);
  });

  it('collectCheckupItems detects all 6 actionable issue types with zero model calls', () => {
    const rows = classifyLoreEntries([
      { book: '主书', role: '角色主书', uid: 13, title: '思路与位置', content: '输出 <silu>节点</silu>', keys: [], constant: true, sourceDisabled: false, editableSource: true },
      { book: '主线', role: '角色附加', uid: 1, title: '第一幕', content: '剧情正文', keys: [], constant: false, sourceDisabled: false, editableSource: true },
    ], {
      originalSources: new Set(['主线|1']),
    });
    const items = collectCheckupItems({
      promptMode: 'legacy',
      hasStructuredTags: true,
      extraWrapperTags: ['silu', 'weizhi'],
      playerBound: false,
      playerCandidate: { id: 'p_doc', name: '博士' },
      hasStatusFields: true,
      bridgeConfigured: false,
      dbAtlas: { packHash: 'db_hash_new', entities: 2184, events: 1426, chars: 3340000, text: '{}' },
      campaignPackHash: 'old_empty_hash',
      campaignPackEntities: 1,
      loreRows: rows,
    });
    expect(items).toHaveLength(6);
    expect(items.filter((i) => i.severity !== 'ok')).toHaveLength(6);
    expect(items.find((i) => i.id === 'prompt_mode')?.autoFixable).toBe(true);
    expect(items.find((i) => i.id === 'extra_tags')?.autoFixable).toBe(true);
    expect(items.find((i) => i.id === 'player_identity')?.autoFixable).toBe(true);
    expect(items.find((i) => i.id === 'card_bridge')?.autoFixable).toBe(false);
    expect(items.find((i) => i.id === 'sql_atlas_sync')?.severity).toBe('warn');
    expect(items.find((i) => i.id === 'lore_mute')?.autoFixable).toBe(true);
  });

  it('exposes worldbook, order, and local_prompt sheets in AI Workshop and applies edits cleanly', async () => {
    const { engine, host } = makeEngine();
    const policy: PromptPolicy = { mode: 'legacy', rules: {}, writing: '', scene: '', status: '', exclude: '' };
    (host as unknown as { promptPolicy?: () => PromptPolicy }).promptPolicy = () => policy;
    await engine.bind(demoPackText(), { mode: 'new', startTick: 2010 });
    await engine.reconcile('init', { allowModel: false });
    const camp = engine.campaign()!;
    camp.originalLine = [
      { id: 's1', tick: 2010, title: '第一幕：启程', summary: '离开港城', timeNote: '顺位', source: '主线书 · #1 · 第 1 段' },
      { id: 's2', tick: 2020, title: '第二幕：抵达', summary: '抵达车站', timeNote: '顺位', source: '主线书 · #2 · 第 1 段' },
    ];
    camp.originalOrder = { version: 1, ids: ['s1', 's2'], startId: 's1' };
    const lore: LoreEntry[] = [
      { book: '主线书', uid: 1, title: '第一幕', keys: ['港城'], secondary: [], secondaryLogic: null, constant: false, disabled: false, caseSensitive: null, wholeWords: null, content: '离开港城的具体经过。' },
      { book: '主书', uid: 9, title: '思路与位置', keys: [], secondary: [], secondaryLogic: null, constant: true, disabled: false, caseSensitive: null, wholeWords: null, content: '输出 <silu>思路</silu>' },
    ];

    const draft = library(engine, host.readTranscript(), lore);
    expect(draft.sheets.has('worldbook')).toBe(true);
    expect(draft.sheets.has('order')).toBe(true);
    expect(draft.sheets.has('local_prompt')).toBe(true);

    applyDraft(
      draft,
      [
        { id: 'worldbook', field: '本局静默屏蔽', before: '', after: 'story_and_conflict' },
        { id: 'order', field: '顺位操作', before: '', after: JSON.stringify([{ op: 'complete', id: 's1' }]) },
        {
          id: 'local_prompt',
          field: '本局方案与标签',
          before: draft.sheets.get('local_prompt')!.values['本局方案与标签'],
          after: JSON.stringify({ mode: 'guided', scene: '', status: '', exclude: 'silu, weizhi' }),
        },
      ],
      (_e, t) => textHash(t),
    );

    const muted = draft.data.worldSettings?.overrides.filter((o) => o.kind === 'lore' && o.action === 'disable') || [];
    expect(muted).toHaveLength(2);
    expect(draft.data.originalOrder?.manualDone).toEqual(['s1']);
    expect(draft.promptPatch).toEqual({ mode: 'guided', scene: '', status: '', exclude: 'silu, weizhi' });

    // Regression: consult() reading a large order/worldbook sheet must record empty writable fields in snippets
    let step = 0;
    const ans = await consult(
      draft.sheets,
      '将第一幕标为已完成',
      [],
      [],
      async () => {
        step++;
        if (step === 1) return JSON.stringify({ read: [{ id: 'worldbook' }, { id: 'order' }] });
        return JSON.stringify({
          answer: '已拟定顺位完成提案',
          edits: [{ id: 'order', field: '顺位操作', before: '', after: [{ op: 'complete', id: 's1' }], why: '测试' }],
        });
      },
      () => {},
    );
    expect(ans.edits).toHaveLength(1);
    expect(ans.edits[0].id).toBe('order');
    expect(ans.edits[0].after).toBe('[{"op":"complete","id":"s1"}]');
  });
});
