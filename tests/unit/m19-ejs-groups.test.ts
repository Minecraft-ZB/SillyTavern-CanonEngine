import { describe, expect, it } from 'vitest';
import {
  MAX_CALLERS_PER_TARGET,
  MAX_CALLS_PER_ENTRY,
  MAX_LITERAL_LEN,
  MAX_TEXT_CHARS,
  MAX_TRANSITIVE_DEPTH,
  extractStaticEjsRefs,
  scanEjsWorldInfoRefs,
  type EjsScanEntry,
} from '../../src/hosts/sillytavern/atlas-ejs-refs';
import {
  groupWorldbookEntries,
  type GroupableEntry,
} from '../../src/hosts/sillytavern/atlas-groups';

function keyOf(book: string, uid: string): string {
  return `${book}\0${uid}`;
}

describe('M19 Part A · Static EJS WorldInfo Reference Scanner (atlas-ejs-refs)', () => {
  it('extracts static call forms across EJS, Jinja, script blocks, and standalone macros', () => {
    const raw = [
      '<% const b = getwi(null, \'B\'); %>',
      '<%- await getwi("附书", "D") -%>',
      '<%= EjsTemplate.getWorldInfo(\'E\') %>',
      '{% set x = getLore([\'F\', \'G\']) %}',
      '<script type="module">',
      '  const h = await TavernHelper.getLorebookEntry({ comment: \'H\' });',
      '  const j = globalThis.ST.getWorldInfoEntry(undefined, `J`);',
      '  const k = window.TavernHelper.getLorebookEntries(\'\', { name: "K" });',
      '  const m = getLorebookEntry({ title: \'M\', enabled: false });',
      '</script>',
      '正文中的宏：{{getwi::I}} 以及跨书宏 {{getwi::附书::跨书条目}}。',
    ].join('\n');

    const res = extractStaticEjsRefs(raw);
    expect(res.hasDynamic).toBe(false);
    expect(res.refs).toEqual([
      { fn: 'getwi', bookArg: null, titleArg: 'B' },
      { fn: 'getwi', bookArg: '附书', titleArg: 'D' },
      { fn: 'getWorldInfo', bookArg: null, titleArg: 'E' },
      { fn: 'getLore', bookArg: null, titleArg: 'F' },
      { fn: 'getLore', bookArg: null, titleArg: 'G' },
      { fn: 'getLorebookEntry', bookArg: null, titleArg: 'H' },
      { fn: 'getWorldInfoEntry', bookArg: null, titleArg: 'J' },
      { fn: 'getLorebookEntries', bookArg: null, titleArg: 'K' },
      { fn: 'getLorebookEntry', bookArg: null, titleArg: 'M' },
      { fn: 'macro:getwi', bookArg: null, titleArg: 'I' },
      { fn: 'macro:getwi', bookArg: '附书', titleArg: '跨书条目' },
    ]);
  });

  it('ignores commented-out calls, string literals, EJS comment tags, unknown receivers, and plain prose', () => {
    const raw = [
      'Plain prose mentioning getwi(null, \'ProseFake\') should not match.',
      '<%# getwi(null, \'EjsCommentFake\') %>',
      '{{// {{getwi::TemplateCommentFake}} }}',
      '{{!-- {{getwi::HandlebarsCommentFake}} --}}',
      '<%',
      '  // getwi(null, \'Dead\')',
      '  /* getwi(null, \'Dead2\')',
      '     await EjsTemplate.getWorldInfo(\'Dead3\') */',
      '  const s1 = "getwi(null, \'InDoubleQuote\')";',
      '  const s2 = \'getwi(null, "InSingleQuote")\';',
      '  const s3 = `getwi(null, \'InTemplateString\')`;',
      '  const re = /don\'t/;',
      '  function getwi(a, b) { return b; }',
      '  customObj.getwi(null, \'UnknownReceiver\');',
      '  evil.EjsTemplate.getWorldInfo(\'PrefixedUnknownReceiver\');',
      '  const live = getwi(null, \'RealTarget\');',
      '%>',
    ].join('\n');

    const res = extractStaticEjsRefs(raw);
    expect(res.hasDynamic).toBe(false);
    expect(res.refs).toEqual([{ fn: 'getwi', bookArg: null, titleArg: 'RealTarget' }]);
  });

  it('extracts static calls inside template literal interpolations and embedded EJS inside script strings', () => {
    const raw = [
      '<% const out = `Prefix: ${getwi(null, \'FromInterpolation\')}`; %>',
      '<script>',
      '  // getwi(null, \'ScriptCommentDead\')',
      '  const html = "<%= getwi(null, \'EjsInScriptString\') %>";',
      '</script>',
    ].join('\n');

    const res = extractStaticEjsRefs(raw);
    expect(res.hasDynamic).toBe(false);
    expect(res.refs).toEqual([
      { fn: 'getwi', bookArg: null, titleArg: 'FromInterpolation' },
      { fn: 'getwi', bookArg: null, titleArg: 'EjsInScriptString' },
    ]);
  });

  it('flags dynamic expressions without throwing and skips them cleanly', () => {
    const cases = [
      '<% getwi(null, dynVar) %>',
      '<% getwi(null, `x_${y}`) %>',
      '<% getwi(null, \'prefix_\' + suffix) %>',
      '<% getwi(bookVar, \'StaticTitle\') %>',
      '<% getLore([\'StaticOK\', dynItem]) %>',
      '<% getLorebookEntry({ comment: titleVar }) %>',
      '<% getwi(null, computeTitle()) %>',
      '{{getwi::{{getvar::dynamic_name}}}}',
    ];

    for (const c of cases) {
      const res = extractStaticEjsRefs(c);
      expect(res.hasDynamic).toBe(true);
    }

    const mixed = extractStaticEjsRefs('<% getLore([\'StaticOK\', dynItem]); getwi(null, `x_${y}`); %>');
    expect(mixed.hasDynamic).toBe(true);
    expect(mixed.refs).toEqual([{ fn: 'getLore', bookArg: null, titleArg: 'StaticOK' }]);
  });

  it('discovers transitive disabled references (A -> B -> C), handles cycles (B <-> C), and bounds depth > 3', () => {
    const entries: EjsScanEntry[] = [
      { book: '主书', uid: '1', title: 'A', content: "<% getwi(null, 'B') %>", enabled: true },
      { book: '主书', uid: '2', title: 'B', content: "<% getwi(null, 'C') %>", enabled: false },
      { book: '主书', uid: '3', title: 'C', content: "<% getwi(null, 'B'); getwi(null, 'D'); %>", enabled: false },
      { book: '主书', uid: '4', title: 'D', content: "<% getwi(null, 'E') %>", enabled: false },
      { book: '主书', uid: '5', title: 'E', content: 'Too deep (depth 4)', enabled: false },
      { book: '主书', uid: '6', title: 'Orphan', content: "<% getwi(null, dynOrphan) %>", enabled: false },
    ];

    const res = scanEjsWorldInfoRefs({ entries });
    expect(MAX_TRANSITIVE_DEPTH).toBe(3);
    expect(res.referencedKeys).toEqual([
      keyOf('主书', '2'), // depth 1: B
      keyOf('主书', '3'), // depth 2: C
      keyOf('主书', '4'), // depth 3: D
    ]);
    expect(res.count).toBe(3);
    expect(res.referencedDisabled.get(keyOf('主书', '2'))).toContain('A');
    expect(res.referencedDisabled.get(keyOf('主书', '3'))).toContain('B');
    expect(res.referencedDisabled.get(keyOf('主书', '4'))).toContain('C');
    // Depth 4 (E) must not be discovered
    expect(res.referencedDisabled.has(keyOf('主书', '5'))).toBe(false);
    // Unreferenced disabled entry's dynamic ref must not pollute hasDynamicRefs
    expect(res.hasDynamicRefs).toBe(false);
    expect(res.dynamicCallers).toEqual([]);
  });

  it('discovers disabled targets from seedTexts (first_mes / system prompt) and reports unselectedBooks', () => {
    const entries: EjsScanEntry[] = [
      { book: '主书', uid: '10', title: '隐藏设定', content: '秘密内容', enabled: false },
      {
        book: '主书',
        uid: '11',
        title: '引导条目',
        content: "<% await getwi('未勾选附书', '远程资料'); getwi(null, dynName); %>",
        enabled: true,
      },
      { book: '附书', uid: '20', title: '附书设定', content: '附书详情', enabled: false },
    ];

    const res = scanEjsWorldInfoRefs({
      entries,
      seedTexts: [
        {
          label: '开场白',
          content: "欢迎来到港口。<% getwi(null, '隐藏设定') %> {{getwi::附书::附书设定}}",
          book: '主书',
        },
        {
          label: '系统提示词',
          content: "<% getwi(null, `prefix_${turn}`) %>",
        },
      ],
      selectedBooks: new Set(['主书', '附书']),
      allBookNames: new Set(['主书', '附书', '未勾选附书']),
    });

    expect(res.referencedKeys).toContain(keyOf('主书', '10'));
    expect(res.referencedKeys).toContain(keyOf('附书', '20'));
    expect(res.referencedDisabled.get(keyOf('主书', '10'))).toEqual(['开场白']);
    expect(res.referencedDisabled.get(keyOf('附书', '20'))).toEqual(['开场白']);
    expect(res.unselectedBooks).toEqual(['未勾选附书']);
    expect(res.hasDynamicRefs).toBe(true);
    expect(res.dynamicCallers).toEqual(['引导条目', '系统提示词']);
  });

  it('applies strict disambiguation rules for nullish vs explicit bookArg and caps callers/dynamicCallers', () => {
    const entries: EjsScanEntry[] = [
      // Ambiguous normalized titles in Book1 vs Book2
      { book: 'Book1', uid: '1', title: 'Alpha  One', content: 'b1', enabled: false },
      { book: 'Book2', uid: '2', title: 'alpha one', content: 'b2', enabled: false },
      { book: 'Book2', uid: '3', title: 'Unique  Normalized', content: 'u', enabled: false },
      { book: 'Book1', uid: '4', title: 'Target', content: 't', enabled: false },
      // 8 callers all calling Target + having dynamic refs
      ...Array.from({ length: 8 }, (_, idx) => ({
        book: 'Book1',
        uid: `c${idx}`,
        title: `Caller${idx}`,
        content: `<% getwi(null, 'Target'); getwi(null, dyn${idx}); %>`,
        enabled: true,
      })),
      // Caller in Book3 with nullish bookArg testing ambiguous vs globally unique normalized match
      {
        book: 'Book3',
        uid: '99',
        title: 'Resolver',
        content: "<% getwi(null, 'ALPHA ONE'); getwi(null, 'unique normalized'); %>",
        enabled: true,
      },
    ];

    const res = scanEjsWorldInfoRefs({ entries });
    // Globally ambiguous 'ALPHA ONE' (matches Book1#1 and Book2#2) must NOT resolve
    expect(res.referencedDisabled.has(keyOf('Book1', '1'))).toBe(false);
    expect(res.referencedDisabled.has(keyOf('Book2', '2'))).toBe(false);
    // Globally unique normalized 'unique normalized' resolves cleanly
    expect(res.referencedDisabled.has(keyOf('Book2', '3'))).toBe(true);
    // Callers per target capped at MAX_CALLERS_PER_TARGET (6)
    expect(res.referencedDisabled.get(keyOf('Book1', '4'))?.length).toBe(MAX_CALLERS_PER_TARGET);
    // Dynamic callers capped at 5
    expect(res.dynamicCallers.length).toBe(5);
  });

  it('bounds huge / adversarial ReDoS inputs cleanly within hard budgets', () => {
    // 1. Huge repeated unclosed call tokens (adversarial O(n^2) trap)
    const adversarialUnclosed = `<% ${'getwi('.repeat(40_000)} %>`;
    const t0 = performance.now();
    const res1 = extractStaticEjsRefs(adversarialUnclosed);
    const elapsed1 = performance.now() - t0;
    expect(elapsed1).toBeLessThan(500);
    expect(res1.hasDynamic).toBe(true);

    // 2. Huge unclosed macro tokens
    const adversarialMacro = '{{getwi::'.repeat(40_000);
    const t1 = performance.now();
    const res2 = extractStaticEjsRefs(adversarialMacro);
    const elapsed2 = performance.now() - t1;
    expect(elapsed2).toBeLessThan(500);
    expect(res2.refs).toEqual([]);

    // 3. Over-limit call count capped at MAX_CALLS_PER_ENTRY (200)
    const manyCalls = `<% ${Array.from({ length: 400 }, (_, i) => `getwi(null, 'T${i}');`).join(' ')} %>`;
    const res3 = extractStaticEjsRefs(manyCalls);
    expect(res3.refs.length).toBe(MAX_CALLS_PER_ENTRY);

    // 4. Over-limit literal length (> MAX_LITERAL_LEN) skipped without throwing
    const hugeLit = `<% getwi(null, '${'A'.repeat(MAX_LITERAL_LEN + 50)}'); getwi(null, 'OK'); %>`;
    const res4 = extractStaticEjsRefs(hugeLit);
    expect(res4.refs).toEqual([{ fn: 'getwi', bookArg: null, titleArg: 'OK' }]);

    // 5. Text exceeding MAX_TEXT_CHARS (512,000) is truncated safely
    const beyondCap = `${' '.repeat(MAX_TEXT_CHARS + 100)}<% getwi(null, 'BeyondCap') %>`;
    const res5 = extractStaticEjsRefs(beyondCap);
    expect(res5.refs).toEqual([]);

    // 6. Unclosed broken macro before a valid macro still extracts the valid macro
    const brokenThenValid = 'broken {{getwi::Unclosed and later {{getwi::ValidMacro}}';
    const res6 = extractStaticEjsRefs(brokenThenValid);
    expect(res6.refs).toEqual([{ fn: 'macro:getwi', bookArg: null, titleArg: 'ValidMacro' }]);
  });

  it('enforces explicit bookArg isolation and unique case-insensitive book matching', () => {
    const entries: EjsScanEntry[] = [
      {
        book: 'MainBook',
        uid: '1',
        title: 'Entry',
        content: "<% getwi(' sidebook ', 'Secret'); getwi('MainBook', 'OnlyInSide'); %>",
        enabled: true,
      },
      { book: 'SideBook', uid: '2', title: 'Secret', content: 'ok', enabled: false },
      { book: 'SideBook', uid: '3', title: 'OnlyInSide', content: 'nope', enabled: false },
    ];

    const res = scanEjsWorldInfoRefs({ entries });
    // Unique trim+lowercase match ' sidebook ' -> 'SideBook' succeeds
    expect(res.referencedDisabled.has(keyOf('SideBook', '2'))).toBe(true);
    // Explicit 'MainBook' must NOT fall back to 'SideBook' when title is absent in MainBook
    expect(res.referencedDisabled.has(keyOf('SideBook', '3'))).toBe(false);
  });
});

describe('M19 Part B · Universal Zero-Hardcoding 5-Step Title Grouper (atlas-groups)', () => {
  it('groups ZH titles across Steps 1-5 (leading brackets, separators, trailing brackets, 3+ CJK prefix, leftovers)', () => {
    const entries: GroupableEntry[] = [
      { key: 'e1', title: '01. 【现代篇】主角', enabled: true, unitId: 'u1', selected: true },
      { key: 'e2', title: '★ 02. 【现代篇】配角', enabled: true, unitId: 'u2', selected: true },
      { key: 'e3', title: '势力 / 教会', enabled: true, unitId: 'u3' },
      { key: 'e4', title: '势力 / 议会', enabled: false, ejsReferenced: true, unitId: 'u4' },
      { key: 'e5', title: '武器库（隐藏）', enabled: false, ejsReferenced: true },
      { key: 'e6', title: '密室（隐藏）', enabled: false },
      { key: 'e7', title: '星港码头', enabled: true, unitId: 'u7' },
      { key: 'e8', title: '星港酒馆', enabled: true, unitId: 'u8' },
      { key: 'e9', title: '星港商会', enabled: false, unitId: 'u9' },
      { key: 'e10', title: '孤立条目一', enabled: true },
    ];

    // Snapshot original titles to verify zero mutation
    const origTitles = entries.map((e) => e.title);
    const summary = groupWorldbookEntries(entries);
    expect(entries.map((e) => e.title)).toEqual(origTitles);

    expect(summary.totalEntries).toBe(10);
    expect(summary.meaningfulGroupCount).toBe(4);
    expect(summary.shouldShowBar).toBe(true);

    const byLabel = new Map(summary.groups.map((g) => [g.label, g]));
    expect(byLabel.get('现代篇')).toMatchObject({
      source: 'bracket_lead',
      total: 2,
      enabled: 2,
      disabled: 0,
      selected: 2,
      entryKeys: ['e1', 'e2'],
      unitIds: ['u1', 'u2'],
    });
    expect(byLabel.get('势力')).toMatchObject({
      source: 'separator',
      total: 2,
      enabled: 1,
      disabled: 1,
      ejsReferenced: 1,
      entryKeys: ['e3', 'e4'],
    });
    expect(byLabel.get('隐藏')).toMatchObject({
      source: 'bracket_trail',
      total: 2,
      enabled: 0,
      disabled: 2,
      ejsReferenced: 1,
      entryKeys: ['e5', 'e6'],
    });
    expect(byLabel.get('星港')).toMatchObject({
      source: 'prefix',
      total: 3,
      enabled: 2,
      disabled: 1,
      entryKeys: ['e7', 'e8', 'e9'],
    });

    // '__other__' is always last with localized label
    const last = summary.groups.at(-1)!;
    expect(last.key).toBe('__other__');
    expect(last.label).toBe('其他条目');
    expect(last.source).toBe('other');
    expect(last.entryKeys).toEqual(['e10']);

    // Sorting: enabled > 0 groups precede enabled === 0 groups, enabled DESC, total DESC, firstIndex ASC
    // 星港 (enabled 2, total 3) > 现代篇 (enabled 2, total 2) > 势力 (enabled 1, total 2) > 隐藏 (enabled 0, total 2) > 其他条目
    expect(summary.groups.map((g) => g.label)).toEqual(['星港', '现代篇', '势力', '隐藏', '其他条目']);

    // entryToGroup maps every entry key to its group key
    expect(summary.entryToGroup.size).toBe(entries.length);
    for (const g of summary.groups) {
      for (const ek of g.entryKeys) {
        expect(summary.entryToGroup.get(ek)).toBe(g.key);
      }
    }
  });

  it('groups JA and EN titles cleanly across brackets, separators, trailing tags, and Latin prefix clusters', () => {
    const jaEntries: GroupableEntry[] = [
      { key: 'j1', title: '「学院」寮', enabled: true },
      { key: 'j2', title: '「学院」図書館', enabled: true },
      { key: 'j3', title: '都市：港', enabled: true },
      { key: 'j4', title: '都市：市場', enabled: false },
    ];
    const jaSummary = groupWorldbookEntries(jaEntries);
    expect(jaSummary.shouldShowBar).toBe(true);
    expect(jaSummary.meaningfulGroupCount).toBe(2);
    expect(jaSummary.groups.map((g) => [g.label, g.source])).toEqual([
      ['学院', 'bracket_lead'],
      ['都市', 'separator'],
    ]);
    // 0 leftovers -> '__other__' omitted
    expect(jaSummary.groups.some((g) => g.key === '__other__')).toBe(false);

    const enEntries: GroupableEntry[] = [
      { key: 'n1', title: 'Locations / Harbor', enabled: true },
      { key: 'n2', title: 'locations / Market', enabled: true },
      { key: 'n3', title: 'Quest (DLC)', enabled: true },
      { key: 'n4', title: 'Boss (DLC)', enabled: false },
      { key: 'n5', title: 'Dark Forest North', enabled: true },
      { key: 'n6', title: 'dark forest South', enabled: true },
      { key: 'n7', title: 'Dark Forest Ruins', enabled: true },
      { key: 'n8', title: 'Misc Note', enabled: true },
    ];
    const enSummary = groupWorldbookEntries(enEntries, { isEn: true });
    expect(enSummary.shouldShowBar).toBe(true);
    expect(enSummary.meaningfulGroupCount).toBe(3);

    const enByLabel = new Map(enSummary.groups.map((g) => [g.label, g]));
    expect(enByLabel.get('Locations')?.source).toBe('separator');
    expect(enByLabel.get('Locations')?.entryKeys).toEqual(['n1', 'n2']);
    expect(enByLabel.get('DLC')?.source).toBe('bracket_trail');
    expect(enByLabel.get('DLC')?.entryKeys).toEqual(['n3', 'n4']);
    // Tie-break longer 2-word prefix 'Dark Forest' over 1-word 'Dark' (both count 3), preserving first casing
    expect(enByLabel.get('Dark Forest')?.source).toBe('prefix');
    expect(enByLabel.get('Dark Forest')?.entryKeys).toEqual(['n5', 'n6', 'n7']);
    expect(enSummary.groups.at(-1)).toMatchObject({
      key: '__other__',
      label: 'Other entries',
      source: 'other',
      entryKeys: ['n8'],
    });
  });

  it('never splits Sci-Fi or 08:30 and rejects bare chapter/day indices and pure numbers/versions', () => {
    const entries: GroupableEntry[] = [
      { key: 's1', title: 'Sci-Fi Lore', enabled: true },
      { key: 's2', title: 'Sci-Fi Ships', enabled: true },
      { key: 't1', title: '08:30 晨会', enabled: true },
      { key: 't2', title: '08:30 出发', enabled: true },
      { key: 'c1', title: '第1章：启程', enabled: true },
      { key: 'c2', title: '第1章：到达', enabled: true },
      { key: 'c3', title: 'Chapter 1: Intro', enabled: true },
      { key: 'c4', title: 'Chapter 1: Boss', enabled: true },
      { key: 'c5', title: 'Day 2 - Morning', enabled: true },
      { key: 'c6', title: 'Day 2 - Evening', enabled: true },
      { key: 'c7', title: 'Part 3 | Alpha', enabled: true },
      { key: 'c8', title: 'Part 3 | Beta', enabled: true },
      { key: 'v1', title: '[v1.2] Notes A', enabled: true },
      { key: 'v2', title: '[v1.2] Notes B', enabled: true },
      { key: 'p1', title: 'Item A (2024)', enabled: true },
      { key: 'p2', title: 'Item B (2024)', enabled: true },
    ];

    const summary = groupWorldbookEntries(entries);
    expect(summary.meaningfulGroupCount).toBe(0);
    expect(summary.shouldShowBar).toBe(false);
    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0].key).toBe('__other__');
    expect(summary.groups[0].total).toBe(entries.length);
  });

  it('enforces the zero-noise visibility rule on small and single-group worldbooks', () => {
    // 1. 3 unrelated entries -> shouldShowBar === false
    const small = groupWorldbookEntries([
      { key: 'a', title: '世界观概述', enabled: true },
      { key: 'b', title: '货币制度', enabled: true },
      { key: 'c', title: '历法说明', enabled: true },
    ]);
    expect(small.groups).toHaveLength(1);
    expect(small.meaningfulGroupCount).toBe(0);
    expect(small.shouldShowBar).toBe(false);

    // 2. 603 uniform entries all sharing 1 single group `人物 · 船主i` -> groups.length === 1 -> false!
    const uniform603: GroupableEntry[] = Array.from({ length: 603 }, (_, i) => ({
      key: `u${i + 1}`,
      title: `人物 · 船主${i + 1}`,
      enabled: true,
    }));
    const uniformSummary = groupWorldbookEntries(uniform603);
    expect(uniformSummary.groups).toHaveLength(1);
    expect(uniformSummary.groups[0].label).toBe('人物');
    expect(uniformSummary.groups[0].total).toBe(603);
    expect(uniformSummary.meaningfulGroupCount).toBe(1);
    expect(uniformSummary.shouldShowBar).toBe(false);

    // 3. 1 meaningful group + leftovers with total < 12 -> false
    const distinctLeftovers = [
      '风土人情',
      '历法记录',
      '货币体系',
      '航海日志',
      '饮食习惯',
      '建筑工艺',
      '节日庆典',
      '服饰礼仪',
      '气候特征',
      '贸易航线',
    ];
    const elevenEntries: GroupableEntry[] = [
      { key: 'g1', title: '【角色】甲', enabled: true },
      { key: 'g2', title: '【角色】乙', enabled: true },
      ...distinctLeftovers.slice(0, 9).map((title, i) => ({
        key: `o${i}`,
        title,
        enabled: true,
      })),
    ];
    const sum11 = groupWorldbookEntries(elevenEntries);
    expect(sum11.groups).toHaveLength(2);
    expect(sum11.meaningfulGroupCount).toBe(1);
    expect(sum11.totalEntries).toBe(11);
    expect(sum11.shouldShowBar).toBe(false);

    // 4. 1 meaningful group + leftovers with total >= 12 -> true
    const twelveEntries: GroupableEntry[] = [
      ...elevenEntries,
      { key: 'o9', title: distinctLeftovers[9], enabled: true },
    ];
    const sum12 = groupWorldbookEntries(twelveEntries);
    expect(sum12.groups).toHaveLength(2);
    expect(sum12.meaningfulGroupCount).toBe(1);
    expect(sum12.totalEntries).toBe(12);
    expect(sum12.shouldShowBar).toBe(true);

    // 5. Empty input -> safe empty summary
    const empty = groupWorldbookEntries([]);
    expect(empty.groups).toEqual([]);
    expect(empty.meaningfulGroupCount).toBe(0);
    expect(empty.totalEntries).toBe(0);
    expect(empty.shouldShowBar).toBe(false);
    expect(empty.entryToGroup.size).toBe(0);
  });

  it('supports all leading/trailing bracket styles, all 11 hierarchy separators, and CJK greedy longest-run tie-break', () => {
    const entries: GroupableEntry[] = [
      // Leading brackets: [], 《》, 〔〕, 『』
      { key: 'b1', title: '[Guild] Forge', enabled: true },
      { key: 'b2', title: '[guild] Vault', enabled: true },
      { key: 'b3', title: '《秘史》卷一', enabled: true },
      { key: 'b4', title: '《秘史》卷二', enabled: true },
      { key: 'b5', title: '〔阵营〕北境', enabled: true },
      { key: 'b6', title: '〔阵营〕南境', enabled: true },
      { key: 'b7', title: '『魔法』火系', enabled: true },
      { key: 'b8', title: '『魔法』水系', enabled: true },
      // Hierarchy separators: ::, \, |, ｜, —, –, spaced ` - `, spaced `: `
      { key: 's1', title: 'Lore::Origin', enabled: true },
      { key: 's2', title: 'Lore::Myth', enabled: true },
      { key: 's3', title: 'Map\\North', enabled: true },
      { key: 's4', title: 'Map\\South', enabled: true },
      { key: 's5', title: 'Item|Blade', enabled: true },
      { key: 's6', title: 'Item｜Shield', enabled: true },
      { key: 's7', title: '人物—主角', enabled: true },
      { key: 's8', title: '人物–反派', enabled: true },
      { key: 's9', title: 'Region - Coast', enabled: true },
      { key: 's10', title: 'Region: Inland', enabled: true },
      // Trailing brackets: [...], 【...】
      { key: 't1', title: 'Alpha [Side]', enabled: true },
      { key: 't2', title: 'Beta [Side]', enabled: true },
      { key: 't3', title: '甲号档案【机密】', enabled: true },
      { key: 't4', title: '乙号档案【机密】', enabled: true },
      // CJK Step 4 tie-break: 3 entries share '星港东区' (len 4) vs '星港' (len 2) -> longer wins
      { key: 'p1', title: '星港东区码头', enabled: true },
      { key: 'p2', title: '星港东区酒馆', enabled: true },
      { key: 'p3', title: '星港东区商会', enabled: true },
    ];

    const summary = groupWorldbookEntries(entries);
    expect(summary.shouldShowBar).toBe(true);
    expect(summary.groups.some((g) => g.key === '__other__')).toBe(false);

    const byLabel = new Map(summary.groups.map((g) => [g.label, g]));
    expect(byLabel.get('Guild')?.source).toBe('bracket_lead');
    expect(byLabel.get('秘史')?.source).toBe('bracket_lead');
    expect(byLabel.get('阵营')?.source).toBe('bracket_lead');
    expect(byLabel.get('魔法')?.source).toBe('bracket_lead');
    expect(byLabel.get('Lore')?.source).toBe('separator');
    expect(byLabel.get('Map')?.source).toBe('separator');
    expect(byLabel.get('Item')?.source).toBe('separator');
    expect(byLabel.get('人物')?.source).toBe('separator');
    expect(byLabel.get('Region')?.source).toBe('separator');
    expect(byLabel.get('Side')?.source).toBe('bracket_trail');
    expect(byLabel.get('机密')?.source).toBe('bracket_trail');
    expect(byLabel.get('星港东区')?.source).toBe('prefix');
    expect(byLabel.get('星港东区')?.total).toBe(3);
  });
});
