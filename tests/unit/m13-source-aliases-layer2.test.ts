import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isAliasSecretGuised,
  packedEntityId,
  validatePackText,
} from '../../src/core';
import { submission } from '../../src/hosts/sillytavern/atlas-channel';
import {
  BLOCK_SCHEMA_VERSION,
  item,
  mergeEnrichedItems,
  type Block,
  type Cache,
  type Item,
} from '../../src/hosts/sillytavern/atlas-pipeline';
import {
  addAliasMerge,
  computeSourceAutoAliases,
  dismissAliasPair,
  emptyAliasConfig,
  findDuplicatePersonCandidates,
  isAnnotatedHeadingName,
  isHighConfidenceAliasCandidate,
  preferCanonicalDirection,
} from '../../src/hosts/sillytavern/atlas-aliases';
import { atlasDraft } from '../../src/hosts/sillytavern/atlas-pack';
import { renderAliasesField, withPreservedItemMeta } from '../../src/hosts/sillytavern/atlas-ui';
import { encodeWorld } from '../../src/hosts/sillytavern/world-draft';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { ROOT } from './helpers';

function makeUnit(hash: string, title: string, body: string, opts: Partial<Unit> = {}): Unit {
  return {
    hash,
    refs: [{ book: '北港设定集', uid: hash, title, part: 1 }],
    lane: '人物关系',
    keys: [],
    body,
    ...opts,
  };
}

function makeBlock(items: Item[], overrides: Partial<Block> = {}): Block {
  return {
    items,
    skip: '',
    issues: [],
    reviewed: true,
    approved: true,
    model: 'demo',
    reviewer: 'demo',
    ...overrides,
  };
}

function makeSyncMockDb() {
  const heads = new Map<string, { rev: number; holder: string | null; expires: number | null; pending: Record<string, string>; progress: Record<string, unknown> }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const hKey = (o: string, s: string) => `${o}\0${s}`;
  const pKey = (o: string, s: string, n: string) => `${o}\0${s}\0${n}`;

  const query = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [], rowCount: 0 };
    if (q.startsWith('INSERT INTO ce.sync_head')) {
      const [o, s] = params;
      if (!heads.has(hKey(o, s))) {
        heads.set(hKey(o, s), { rev: 0, holder: null, expires: null, pending: {}, progress: {} });
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
      const [o, s] = params;
      const h = heads.get(hKey(o, s))!;
      return {
        rows: [{ rev: String(h.rev), holder: h.holder, busy: false, seconds: 0, pending: { ...h.pending }, progress: { ...h.progress } }],
        rowCount: 1,
      };
    }
    if (q.startsWith('INSERT INTO ce.sync_part')) {
      const [o, s, json] = params;
      for (const r of JSON.parse(json)) {
        parts.set(pKey(o, s, r.name), { name: r.name, body: r.body, digest: r.digest });
      }
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET rev=rev+1')) {
      const [o, s, pending, progress] = params;
      const h = heads.get(hKey(o, s))!;
      h.rev++;
      h.pending = pending;
      h.progress = progress;
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    throw new Error('Unexpected SQL in sync mock: ' + q);
  };

  return {
    parts,
    connect: async () => ({ query, release: () => {} }),
  };
}

// ============================================================================
// 1. Source extraction: item() parsing, sanitization, mergeEnrichedItems, prompts & schema
// ============================================================================
describe('M13 Layer 2: source aliases extraction, cleaning, schema & prompts', () => {
  it('cleans valid person/org/place aliases, filters generic/bare-role/secret/credential/long/duplicate entries, and keeps BLOCK_SCHEMA_VERSION=2', () => {
    expect(BLOCK_SCHEMA_VERSION).toBe(2);

    const p = item({
      kind: 'person',
      name: '沈知遥',
      text: '沈知遥公开简称阿遥，外号北港风铃。她暗地里是夜鸦的卧底，真实身份不为人知。',
      quote: '沈知遥公开简称阿遥',
      aliases: [
        '阿遥',
        '北港风铃',
        '阿遥', // duplicate
        '沈知遥', // equals primary name
        '她', // pronoun (isUnsafePackAlias)
        'x', // short Latin (isUnsafePackAlias)
        '神秘人', // placeholder
        '警官', // bare role
        '夜鸦', // secret-guise mentioned in secret sentence of text!
        '秘密身份·灰隼', // explicit secret-guise wording in alias
        'sk-1234567890abcdefghijklmnop', // credential
        '带换行\n别名', // control char
        '<script>alert(1)</script>', // unsafe tag
        '超长别名'.repeat(12), // > 40 chars
        '知遥',
        '沈三',
        '风铃客',
        '北岸掌灯',
        '青衣剑',
        '旧港向导',
        '第九条应被截断',
      ],
    });

    expect(p.aliases).toEqual([
      '阿遥',
      '北港风铃',
      '知遥',
      '沈三',
      '风铃客',
      '北岸掌灯',
      '青衣剑',
      '旧港向导',
    ]);
    expect(p.aliases?.length).toBe(8);

    // Works for org and place too
    const o = item({ kind: 'org', name: '北港航运公会', text: '简称航运公会。', quote: '简称航运公会', aliases: ['航运公会', '北港公会'] });
    expect(o.aliases).toEqual(['航运公会', '北港公会']);
    const pl = item({ kind: 'place', name: '白鹭旧灯塔', text: '俗称老灯塔。', quote: '俗称老灯塔', aliases: ['老灯塔'] });
    expect(pl.aliases).toEqual(['老灯塔']);

    // Silently ignored on non-entity kinds (history/relation/rule)
    const h = item({ kind: 'history', name: '潮汐会议', text: '签署协定', result: '达成休战', quote: '签署协定', aliases: ['不该保留'] });
    expect(h.aliases).toBeUndefined();
    const rel = item({ kind: 'relation', name: '搭档', text: '共事多年', quote: '共事多年', people: ['沈知遥', '林霜'], aliases: ['不该保留'] });
    expect(rel.aliases).toBeUndefined();

    // Legacy items without aliases keep aliases undefined (zero bloat)
    const legacy = item({ kind: 'person', name: '林霜', text: '海图绘制师', quote: '海图绘制师' });
    expect(legacy.aliases).toBeUndefined();

    // Non-array aliases on person/org/place throws cleanly
    expect(() => item({ kind: 'person', name: '林霜', text: '绘制师', quote: '绘制师', aliases: '阿霜' })).toThrow('别名列表格式不对');
  });

  it('isAliasSecretGuised blocks secret aliases without false-blocking public aliases in clean sentences', () => {
    const bio = '林霜公开代号雪鸮，人称霜姐。但她的秘密身份是夜鸦，真实身份不为人知。';
    expect(isAliasSecretGuised('雪鸮', [bio])).toBe(false);
    expect(isAliasSecretGuised('霜姐', [bio])).toBe(false);
    expect(isAliasSecretGuised('夜鸦', [bio])).toBe(true);
    expect(isAliasSecretGuised('隐藏身份·暗鸦', ['林霜是普通向导。'])).toBe(true);
    expect(isAliasSecretGuised('未提及马甲', ['她以化名潜伏在城中，真实身份保密。'])).toBe(true);
  });

  it('mergeEnrichedItems backfills aliases onto legacy items while preserving existing fields and existing aliases', () => {
    const oldLegacy = item({ kind: 'person', name: '沈知遥', text: '旧简介', quote: '沈知遥是灯塔向导' });
    const oldWithAliases = item({ kind: 'person', name: '林霜', text: '旧简介2', quote: '林霜画海图', aliases: ['旧别名'] });
    const enriched = [
      item({ kind: 'person', name: '沈知遥', text: '新简介不应覆盖旧简介', quote: '沈知遥是灯塔向导', aliases: ['阿遥', '风铃'] }),
      item({ kind: 'person', name: '林霜', text: '新简介2', quote: '林霜画海图', aliases: ['新别名不应覆盖'] }),
    ];

    const merged = mergeEnrichedItems([oldLegacy, oldWithAliases], enriched);
    expect(merged[0].text).toBe('旧简介');
    expect(merged[0].aliases).toEqual(['阿遥', '风铃']);
    expect(merged[1].aliases).toEqual(['旧别名']);
  });

  it('exposes aliases in extract Tool Schema and enforces all 3 source hygiene guardrails in prompts and jobs.mjs:139', () => {
    const tool = submission('extract');
    const itemProps = tool.function.parameters.properties.entries.items.properties.items.items.properties;
    expect(itemProps.aliases).toBeDefined();
    expect(itemProps.aliases.type).toBe('array');
    expect(itemProps.aliases.maxItems).toBe(8);
    expect(itemProps.aliases.items).toEqual({ type: 'string', maxLength: 40 });
    expect(itemProps.aliases.description).toContain('保密');
    expect(itemProps.name.description).toContain('分段小标题');
    expect(itemProps.people.description).toContain('组织');

    const pipelineSrc = readFileSync(join(ROOT, 'src/hosts/sillytavern/atlas-pipeline.ts'), 'utf8');
    expect(pipelineSrc).toContain('严禁把原文明确保密、隐藏、不为人知的表里身份');
    expect(pipelineSrc).toContain('设定分段小标题');
    expect(pipelineSrc).toContain('把组织、阵营或地点填入');

    const jobsSrc = readFileSync(join(ROOT, 'server/canon-memory/jobs.mjs'), 'utf8');
    expect(jobsSrc).toContain('referencedTimes、views、together、relationTiming、aliases');
  });
});

// ============================================================================
// 2. Pack-time 4-condition source auto-merge gate & validatePackText
// ============================================================================
describe('M13 Layer 2: 4-condition source auto-merge safety gate & atlasDraft', () => {
  it('auto-merges person/org/place when all 4 conditions hold, attaches extra aliases, and passes validatePackText with 0 errors and 0 warnings', () => {
    const u1 = makeUnit(
      'u-person-main',
      '人物 · 沈知遥',
      '沈知遥（公开简称阿遥，外号北港风铃）是北港航运公会的领航员。',
    );
    const u2 = makeUnit(
      'u-org-place',
      '组织与地点',
      '北港航运公会（简称航运公会）驻扎在白鹭旧灯塔（俗称老灯塔）。老灯塔负责指引船只。',
    );
    const u3 = makeUnit(
      'u-event-rel',
      '历史与关系',
      '2025年3月1日，阿遥在老灯塔与林霜共同修好了雾笛，随后航运公会恢复通航。阿遥与林霜是多年搭档。',
    );

    const cache: Cache = {
      [u1.hash]: makeBlock([
        item({
          kind: 'person',
          name: '沈知遥',
          text: '北港航运公会的领航员',
          quote: '沈知遥（公开简称阿遥，外号北港风铃）',
          aliases: ['阿遥', '北港风铃'],
        }),
        item({
          kind: 'person',
          name: '林霜',
          text: '海图绘制师',
          quote: '沈知遥（公开简称阿遥',
        }),
      ]),
      [u2.hash]: makeBlock([
        item({
          kind: 'org',
          name: '北港航运公会',
          text: '统筹北港护航的商船公会',
          quote: '北港航运公会（简称航运公会）',
          aliases: ['航运公会'],
        }),
        item({
          kind: 'org',
          name: '航运公会',
          text: '负责航线调度',
          quote: '简称航运公会',
        }),
        item({
          kind: 'place',
          name: '白鹭旧灯塔',
          text: '北岸崖顶的古老灯塔',
          quote: '白鹭旧灯塔（俗称老灯塔）',
          aliases: ['老灯塔', '北岸高塔'],
        }),
        item({
          kind: 'place',
          name: '老灯塔',
          text: '指引雾夜航船',
          quote: '老灯塔负责指引船只',
        }),
      ]),
      [u3.hash]: makeBlock([
        item({
          kind: 'history',
          name: '修复雾笛',
          text: '两人在灯塔共同修好雾笛',
          result: '雾夜航道恢复通航',
          quote: '2025年3月1日，阿遥在老灯塔与林霜共同修好了雾笛',
          people: ['阿遥', '林霜'],
          place: '老灯塔',
          day: 0,
        }),
        item({
          kind: 'relation',
          name: '灯塔搭档',
          text: '长期合作的航海搭档',
          quote: '阿遥与林霜是多年搭档',
          people: ['阿遥', '林霜'],
          views: [
            { who: '阿遥', sees: '信赖林霜的海图精度', address: [{ term: '霜画师', use: 'usually' }] },
          ],
          together: '出航前总是核对潮汐表。',
        }),
      ]),
    };

    const units = [u1, u2, u3];
    const auto = computeSourceAutoAliases(units, cache);
    expect(auto.autoMerges).toEqual([
      { kind: 'organization', from: '航运公会', to: '北港航运公会', sourceQuote: '北港航运公会（简称航运公会）' },
      { kind: 'person', from: '阿遥', to: '沈知遥', sourceQuote: '沈知遥（公开简称阿遥，外号北港风铃）' },
      { kind: 'place', from: '老灯塔', to: '白鹭旧灯塔', sourceQuote: '白鹭旧灯塔（俗称老灯塔）' },
    ]);
    expect(auto.entityExtraAliases.get('person|沈知遥')).toEqual(['北港风铃']);
    expect(auto.entityExtraAliases.get('place|白鹭旧灯塔')).toEqual(['北岸高塔']);

    const draft = atlasDraft('北港', units, cache);
    const persons = draft.world.entities.filter((e) => e.kind === 'person');
    expect(persons.map((e) => e.name).sort()).toEqual(['林霜', '沈知遥']);
    const shen = persons.find((e) => e.name === '沈知遥')!;
    expect(shen.aliases).toEqual(expect.arrayContaining(['阿遥', '北港风铃']));

    const orgs = draft.world.entities.filter((e) => e.kind === 'organization');
    expect(orgs.map((e) => e.name)).toEqual(['北港航运公会']);
    expect(orgs[0].aliases).toContain('航运公会');

    const places = draft.world.entities.filter((e) => e.kind === 'place');
    expect(places.map((e) => e.name)).toEqual(['白鹭旧灯塔']);
    expect(places[0].aliases).toEqual(expect.arrayContaining(['老灯塔', '北岸高塔']));

    // Event & relation remapped to canonical IDs cleanly
    const ev = draft.world.events[0];
    expect(ev.entity_ids).toEqual([packedEntityId('person', '沈知遥'), packedEntityId('person', '林霜')]);
    expect(ev.location_ids).toEqual([packedEntityId('place', '白鹭旧灯塔')]);
    expect(draft.world.relations?.[0].people).toEqual([packedEntityId('person', '沈知遥'), packedEntityId('person', '林霜')]);
    expect(draft.world.relations?.[0].stages[0].views[0].who).toBe(packedEntityId('person', '沈知遥'));

    // Full pack validation: 0 errors, 0 warnings!
    const validation = validatePackText(encodeWorld(draft));
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);
  });

  it('blocks auto-merge when Condition 1 (multi-owner collision or secret-guise) fails and surfaces multi-owner conflict in Layer 1', () => {
    const u1 = makeUnit(
      'u-multi',
      '两位同名简称角色',
      '陈墨与李墨在书院里都被叫做小墨。小墨负责整理卷宗。林霜的秘密身份是夜鸦，外人不知。夜鸦暗中活跃。另有一位守门人周青，公开简称老周。',
    );
    const cache: Cache = {
      [u1.hash]: makeBlock([
        item({ kind: 'person', name: '陈墨', text: '东院抄书人', quote: '陈墨与李墨', aliases: ['小墨'] }),
        item({ kind: 'person', name: '李墨', text: '西院画师', quote: '陈墨与李墨', aliases: ['小墨'] }),
        item({ kind: 'person', name: '小墨', text: '整理卷宗的助手', quote: '小墨负责整理卷宗' }),
        // Bypass item() text cue by storing clean text on item while unit body flags 夜鸦 as secret guise
        item({ kind: 'person', name: '林霜', text: '普通海图师', quote: '林霜的秘密身份是夜鸦', aliases: ['夜鸦'] }),
        item({ kind: 'person', name: '夜鸦', text: '神秘蒙面人', quote: '夜鸦暗中活跃' }),
        // Innocent character in the SAME unit whose public alias must NOT be blocked by 林霜's secret sentence!
        item({ kind: 'person', name: '周青', text: '北门守门人', quote: '公开简称老周', aliases: ['老周'] }),
        item({ kind: 'person', name: '老周', text: '照看北门石灯', quote: '公开简称老周' }),
      ]),
    };

    const auto = computeSourceAutoAliases([u1], cache);
    // Multi-owner '小墨' and secret-guise '夜鸦' are BOTH blocked; innocent '老周 -> 周青' passes!
    expect(auto.autoMerges.map((m) => `${m.from}->${m.to}`)).toEqual(['老周->周青']);
    expect(auto.skippedConflicts.some((c) => c.alias === '小墨' && c.reason === 'multi_owner')).toBe(true);

    // Layer 1 surfaces multi-owner conflict for human/AI review, NOT auto-eligible for 0-cost high-confidence batch merge
    const scan = findDuplicatePersonCandidates([u1], cache);
    const conflictCand = scan.candidates.find((c) => c.from === '小墨' || c.to === '小墨');
    expect(conflictCand).toBeDefined();
    expect(conflictCand!.signals).toContain('source_alias_conflict');
    expect(isHighConfidenceAliasCandidate(conflictCand!)).toBe(false);

    // Packed result preserves all unmerged entities cleanly with 0 pack errors & 0 collision warnings
    const draft = atlasDraft('书院', [u1], cache);
    const names = draft.world.entities.filter((e) => e.kind === 'person').map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['陈墨', '李墨', '小墨', '林霜', '夜鸦', '周青']));
    expect(names).not.toContain('老周');
    const validation = validatePackText(encodeWorld(draft));
    expect(validation.ok).toBe(true);
    expect(validation.warnings.filter((w) => w.message.includes('alias collision'))).toEqual([]);
  });

  it('blocks auto-merge when Condition 2 (cross-kind) or Condition 3 (direct relation) fails', () => {
    const u1 = makeUnit(
      'u-c23',
      '跨类与直接关系',
      '星港是繁华的海滨城镇，外号银湾。银湾是一名独立船匠。苏烈（外号阿烈）与阿烈在港口曾是师徒。',
    );
    const cache: Cache = {
      [u1.hash]: makeBlock([
        item({ kind: 'place', name: '星港', text: '海滨城镇', quote: '星港是繁华的海滨城镇', aliases: ['银湾'] }),
        item({ kind: 'person', name: '银湾', text: '独立船匠', quote: '银湾是一名独立船匠' }),
        item({ kind: 'person', name: '苏烈', text: '老铁匠', quote: '苏烈（外号阿烈）', aliases: ['阿烈'] }),
        item({ kind: 'person', name: '阿烈', text: '年轻学徒', quote: '曾是师徒' }),
        item({ kind: 'relation', name: '师徒', text: '港口师徒', quote: '曾是师徒', people: ['苏烈', '阿烈'] }),
      ]),
    };

    const auto = computeSourceAutoAliases([u1], cache);
    // Condition 2: place '星港' claiming '银湾' MUST NOT merge person '银湾'
    // Condition 3: person '苏烈' claiming '阿烈' blocked by direct relation(苏烈, 阿烈)
    expect(auto.autoMerges).toEqual([]);
    expect(auto.skippedConflicts.some((c) => c.alias === '阿烈' && c.reason === 'direct_relation')).toBe(true);

    // Surfaced in Layer 1 with directRelationWarning
    const scan = findDuplicatePersonCandidates([u1], cache);
    const pair = scan.candidates.find((c) => [c.from, c.to].sort().join('|') === '苏烈|阿烈');
    expect(pair).toBeDefined();
    expect(pair!.directRelationWarning).toContain('港口师徒');
    expect(isHighConfidenceAliasCandidate(pair!)).toBe(false);
  });

  it('respects Condition 4 (dismissed blacklist & explicit manual merges), resolves mutual claims cleanly, and ignores gated/dream items', () => {
    const uPublic = makeUnit(
      'u-c4',
      '公开条目',
      '沈知遥简称阿遥。顾清河简称老顾。韩雪别名雪刃，雪刃别名韩雪。',
    );
    const uGated = makeUnit(
      'u-gated',
      '条件解锁条目',
      '陆沉公开简称老陆。',
      { gate: { path: ['trust'], op: '>=', value: 50 } },
    );
    const uDream = makeUnit(
      'u-dream',
      '梦境条目',
      '梦中周岚化身白鸥。',
    );
    const cache: Cache = {
      [uPublic.hash]: makeBlock([
        item({ kind: 'person', name: '沈知遥', text: '领航员', quote: '沈知遥简称阿遥', aliases: ['阿遥'] }),
        item({ kind: 'person', name: '阿遥', text: '港口向导', quote: '沈知遥简称阿遥' }),
        item({ kind: 'person', name: '顾清河', text: '商队首领', quote: '顾清河简称老顾', aliases: ['老顾'] }),
        item({ kind: 'person', name: '老顾', text: '账房先生', quote: '顾清河简称老顾' }),
        item({ kind: 'person', name: '顾氏总管', text: '商队大总管', quote: '顾清河简称老顾' }),
        // Mutual symmetric claims: both claim each other!
        item({ kind: 'person', name: '韩雪', text: '北境巡林客，擅长长弓追踪', quote: '韩雪别名雪刃', aliases: ['雪刃'] }),
        item({ kind: 'person', name: '雪刃', text: '巡林客', quote: '雪刃别名韩雪', aliases: ['韩雪'] }),
      ]),
      [uGated.hash]: makeBlock([
        item({ kind: 'person', name: '陆沉', text: '隐藏角色', quote: '陆沉公开简称老陆', aliases: ['老陆'] }),
        item({ kind: 'person', name: '老陆', text: '港口旧友', quote: '陆沉公开简称老陆' }),
      ]),
      [uDream.hash]: makeBlock([
        item({ kind: 'person', name: '周岚', text: '梦境化身', quote: '梦中周岚化身白鸥', reality: 'dream_vision', aliases: ['白鸥'] }),
        item({ kind: 'person', name: '白鸥', text: '港口信使', quote: '梦中周岚化身白鸥' }),
      ]),
    };

    // Dismiss (沈知遥, 阿遥) AND manually merge 老顾 -> 顾氏总管
    let cfg = dismissAliasPair(emptyAliasConfig(), 'person', '沈知遥', '阿遥', { reason: '手动拆回' });
    cfg = addAliasMerge(cfg, { kind: 'person', from: '老顾', to: '顾氏总管' });

    const auto = computeSourceAutoAliases([uPublic, uGated, uDream], cache, cfg);

    // Dismissed pair blocked; manual merge direction preserved; gated & dream ignored; mutual claim resolved to 1 clean direction!
    expect(auto.autoMerges).toHaveLength(1);
    expect(auto.autoMerges[0]).toMatchObject({ kind: 'person', from: '雪刃', to: '韩雪' });
    expect(auto.skippedConflicts.some((c) => c.alias === '阿遥' && c.reason === 'dismissed')).toBe(true);
    expect(auto.skippedConflicts.some((c) => c.alias === '老顾' && c.reason === 'manual_override')).toBe(true);

    // Effective config keeps manual 老顾 -> 顾氏总管 intact
    expect(auto.effectiveConfig.merges.find((m) => m.from === '老顾')?.to).toBe('顾氏总管');
    expect(auto.effectiveConfig.merges.find((m) => m.from === '阿遥')).toBeUndefined();
  });
});

// ============================================================================
// 3. Default canonical direction fix (clean name beats annotated section heading)
// ============================================================================
describe('M13 Layer 2: default canonical direction prefers clean name over annotated section heading', () => {
  it('detects annotated section heading suffixes without misclassifying clean names or parenthesized real names', () => {
    expect(isAnnotatedHeadingName('林霜（自我认知与行动方式）')).toBe(true);
    expect(isAnnotatedHeadingName('沈知遥（身份档案）')).toBe(true);
    expect(isAnnotatedHeadingName('白薇（能力）')).toBe(true);
    expect(isAnnotatedHeadingName('苏岚的衣着与装备')).toBe(true);
    expect(isAnnotatedHeadingName('顾清河：性格与背景')).toBe(true);
    expect(isAnnotatedHeadingName('Mira (Appearance & Gear)')).toBe(true);

    expect(isAnnotatedHeadingName('林霜')).toBe(false);
    expect(isAnnotatedHeadingName('沈知遥')).toBe(false);
    expect(isAnnotatedHeadingName('白羽（欣特莱雅）')).toBe(false);
  });

  it('recommends clean name as `to` in preferCanonicalDirection and findDuplicatePersonCandidates while keeping short->full for normal names', () => {
    const headingDir = preferCanonicalDirection(
      { name: '林霜（自我认知与行动方式）', descLen: 80, mentions: 4 },
      { name: '林霜', descLen: 30, mentions: 2 },
    );
    expect(headingDir.to.name).toBe('林霜');
    expect(headingDir.from.name).toBe('林霜（自我认知与行动方式）');

    const normalDir = preferCanonicalDirection(
      { name: '沈', descLen: 50, mentions: 10 },
      { name: '沈知遥', descLen: 30, mentions: 2 },
    );
    expect(normalDir.to.name).toBe('沈知遥');
    expect(normalDir.from.name).toBe('沈');

    // End-to-end inside findDuplicatePersonCandidates
    const u = makeUnit(
      'u-head',
      '林霜档案',
      '林霜常年驻守北港灯塔，熟悉礁石航线。林霜（自我认知与行动方式）习惯独自巡逻并绘制礁石航线。',
    );
    const cache: Cache = {
      [u.hash]: makeBlock([
        item({ kind: 'person', name: '林霜', text: '常年驻守北港灯塔，熟悉礁石航线与潮汐变化', quote: '林霜常年驻守北港灯塔' }),
        item({ kind: 'person', name: '林霜（自我认知与行动方式）', text: '常年驻守北港灯塔，习惯独自巡逻绘制礁石航线与潮汐变化', quote: '林霜（自我认知与行动方式）' }),
      ]),
    };
    const scan = findDuplicatePersonCandidates([u], cache);
    const hit = scan.candidates.find((c) => c.to === '林霜' || c.from === '林霜');
    expect(hit).toBeDefined();
    expect(hit!.to).toBe('林霜');
    expect(hit!.from).toBe('林霜（自我认知与行动方式）');
  });
});

// ============================================================================
// 4. Atlas item editor preservation (renderAliasesField + withPreservedItemMeta)
// ============================================================================
describe('M13 Layer 2: Atlas item editor renders and preserves aliases safely', () => {
  it('omits alias input on legacy items without aliases and renders compact escaped input when present', () => {
    const legacy = item({ kind: 'person', name: '林霜', text: '海图师', quote: '海图师' });
    expect(renderAliasesField(legacy)).toBe('');

    const hist = item({ kind: 'history', name: '开港', text: '港口建成', result: '通航', quote: '港口建成' });
    expect(renderAliasesField(hist)).toBe('');

    const withAlias = item({ kind: 'person', name: '沈知遥', text: '领航员', quote: '领航员', aliases: ['阿遥', '风铃"客'] });
    const html = renderAliasesField(withAlias);
    expect(html).toContain('class="at-alias-field"');
    expect(html).toContain('data-key="aliases"');
    expect(html).toContain('阿遥、风铃&quot;客');
  });

  it('withPreservedItemMeta keeps orig.aliases on unrelated edits, applies explicit edits/clears, and drops on kind switch', () => {
    const orig = item({ kind: 'person', name: '沈知遥', text: '旧简介', quote: '原文', aliases: ['阿遥', '风铃'] });

    // Unrelated edit where raw omits aliases -> preserved!
    const preserved = withPreservedItemMeta(
      { kind: 'person', name: '沈知遥', text: '修改后简介', quote: '原文' },
      orig,
    );
    expect(preserved.aliases).toEqual(['阿遥', '风铃']);
    expect(preserved.aliases).not.toBe(orig.aliases);

    // Explicit edit -> uses edited aliases
    const edited = withPreservedItemMeta(
      { kind: 'person', name: '沈知遥', text: '修改后简介', quote: '原文', aliases: ['阿遥'] },
      orig,
    );
    expect(edited.aliases).toEqual(['阿遥']);

    // Explicit clear -> deletes aliases cleanly
    const cleared = withPreservedItemMeta(
      { kind: 'person', name: '沈知遥', text: '修改后简介', quote: '原文', aliases: [] },
      orig,
    );
    expect(cleared.aliases).toBeUndefined();

    // Switching kind away from person/org/place drops aliases
    const switched = withPreservedItemMeta(
      { kind: 'history', name: '旧事', text: '发生经过', quote: '原文', aliases: ['阿遥'] },
      orig,
    );
    expect(switched.aliases).toBeUndefined();
  });
});

// ============================================================================
// 5. Server sync.mjs validation for focus.aliases
// ============================================================================
describe('M13 Layer 2: server/canon-memory/sync.mjs validates optional focus.aliases', () => {
  const cardSpace = 'a'.repeat(64);
  const baseFocus = { focus: { enabled: false, pins: [], ranges: [], linked: true, important: true, uncertain: false } };

  it('accepts legacy focus without aliases and valid focus.aliases with merges/dismissed metadata', async () => {
    const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
    const db = makeSyncMockDb();

    const r1 = await syncOperation(db, 'tester', {
      space: cardSpace,
      action: 'patch',
      rev: '0',
      changes: [{ name: 'focus', value: baseFocus }],
    });
    expect(r1.rev).toBe('1');

    const r2 = await syncOperation(db, 'tester', {
      space: cardSpace,
      action: 'patch',
      rev: '1',
      changes: [{
        name: 'focus',
        value: {
          ...baseFocus,
          aliases: {
            version: 1,
            merges: [{ kind: 'person', from: '阿遥', to: '沈知遥', auto: true, reason: '公开简称' }],
            dismissed: [{ kind: 'person', a: '林霜', b: '夜鸦', auto: true, reason: '保密表里身份' }],
          },
        },
      }],
    });
    expect(r2.rev).toBe('2');
  });

  it('rejects malformed structure, unsafe tags/control chars, credentials, and oversized aliases payloads', async () => {
    const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
    const db = makeSyncMockDb();
    const patchAliases = (aliases: unknown) =>
      syncOperation(db, 'tester', {
        space: cardSpace,
        action: 'patch',
        rev: '0',
        changes: [{ name: 'focus', value: { ...baseFocus, aliases } }],
      });

    // Wrong version / null / unknown keys / bad kind / overlong / control chars / script tag
    await expect(patchAliases(null)).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 2, merges: [], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], extra: true })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'item', from: 'A', to: 'B' }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'person', from: 'A'.repeat(81), to: 'B' }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'person', from: 'A', to: 'B', reason: 'r'.repeat(101) }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'person', from: 'A\nB', to: 'C' }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'person', from: '<script>x</script>', to: 'C' }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [{ kind: 'person', from: 'A', to: 'B', auto: 'yes' }], dismissed: [] })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });

    // Credential leakage blocked with 400 credential
    await expect(
      patchAliases({
        version: 1,
        merges: [{ kind: 'person', from: 'A', to: 'B', reason: 'token sk-1234567890abcdefghijklmnop' }],
        dismissed: [],
      }),
    ).rejects.toMatchObject({ publicCode: 'credential', status: 400 });
    await expect(
      patchAliases({
        version: 1,
        merges: [],
        dismissed: [{ kind: 'person', a: 'ghp_1234567890abcdefghijklmnop', b: 'B' }],
      }),
    ).rejects.toMatchObject({ publicCode: 'credential', status: 400 });

    // Size limit (> 512 KiB) blocked with 413 size
    const hugeDismissed = Array.from({ length: 3500 }, (_, i) => ({
      kind: 'person',
      a: `人物甲_${i}_` + '长'.repeat(25),
      b: `人物乙_${i}_` + '长'.repeat(25),
      reason: '说明'.repeat(40),
    }));
    await expect(
      patchAliases({ version: 1, merges: [], dismissed: hugeDismissed }),
    ).rejects.toMatchObject({ publicCode: 'size', status: 413 });
  });
});
