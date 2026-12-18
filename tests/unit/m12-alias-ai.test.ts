import { describe, expect, it } from 'vitest';
import {
  addAliasMerge,
  dismissAliasPair,
  emptyAliasConfig,
  findDuplicatePersonCandidates,
  personPairKey,
  removeAllAutoAliasRules,
} from '../../src/hosts/sillytavern/atlas-aliases';
import {
  aliasReviewMessages,
  applyAliasReviewDecisions,
  buildAliasReviewBatches,
  formatAliasAiSummary,
  parseAliasReviewResponse,
} from '../../src/hosts/sillytavern/atlas-alias-ai';
import type { Cache, Item } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';

function makeUnit(hash: string, uid: number, title: string, body: string): Unit {
  return {
    hash,
    body,
    lane: '人物关系',
    keys: [title],
    refs: [{ book: '通用设定集', uid: String(uid), title, part: 1 }],
  };
}

function makeItem(over: Partial<Item> & Pick<Item, 'kind' | 'name' | 'text' | 'quote'>): Item {
  return {
    people: [],
    keys: [],
    place: '',
    condition: '',
    day: null,
    time: '',
    result: '',
    ...over,
  };
}

describe('M12 AI 4-category alias consolidation engine (offline mock)', () => {
  it('builds compact full-card batches (<=80 char desc, top-5 neighbors) and splits cleanly under char budget', () => {
    const longDesc = '这是一位性格非常复杂、经历过漫长流亡与多场战役的资深指挥官，掌握港口全部情报网络，并且在多个阵营之间游走协调各方矛盾。'.repeat(2);
    const items: Item[] = [
      makeItem({ kind: 'person', name: '顾言', text: longDesc, quote: '顾言是联络员' }),
      makeItem({ kind: 'person', name: '黑鸦', text: '顾言在地下情报网公开使用的代号', quote: '黑鸦是代号' }),
      ...Array.from({ length: 7 }, (_, i) =>
        makeItem({
          kind: 'relation',
          name: `顾言与同事${i + 1}`,
          text: '同僚',
          people: ['顾言', `同事${i + 1}`],
          quote: '顾言是联络员',
        }),
      ),
    ];
    for (let i = 1; i <= 30; i++) {
      items.push(
        makeItem({
          kind: 'person',
          name: `角色甲${i}`,
          text: `第 ${i} 号港口驻守人员，负责日常巡检与后勤登记事务，熟悉码头规章制度。`,
          quote: '顾言是联络员',
        }),
      );
    }
    const u = makeUnit('u_batch', 1, '人物花名册', '顾言是联络员。黑鸦是代号。');
    const cache: Cache = {
      u_batch: { items, skip: '', issues: [], reviewed: true, approved: true, model: 'mock' },
    };

    // Single batch under normal 22k budget
    const fullPlan = buildAliasReviewBatches([u], cache, emptyAliasConfig());
    expect(fullPlan.personCount).toBe(39);
    expect(fullPlan.batchCount).toBe(1);
    expect(fullPlan.allowedNames.has('顾言')).toBe(true);
    expect(fullPlan.allowedNames.has('黑鸦')).toBe(true);

    const guLine = fullPlan.batches[0].peopleLines.find((l) => l.startsWith('顾言 | '))!;
    expect(guLine).toBeDefined();
    const parts = guLine.split(' | ');
    expect(parts[1].length).toBeLessThanOrEqual(80);
    // Top-5 neighbors cap
    expect(parts[2].replace(/^关系:/, '').split('、').length).toBeLessThanOrEqual(5);

    const msgs = aliasReviewMessages(fullPlan.batches[0]);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe('system');
    expect(msgs[0].content).toContain('same_body');
    expect(msgs[0].content).toContain('linked_mind');
    expect(msgs[0].content).toContain('distinct');
    expect(msgs[1].content).toContain('黑鸦 |');

    // Tight budget forces deterministic multi-batch splitting
    const splitPlan = buildAliasReviewBatches([u], cache, emptyAliasConfig(), { maxBatchChars: 1500 });
    expect(splitPlan.batchCount).toBeGreaterThan(1);
    expect(splitPlan.batches.reduce((n, b) => n + b.personNames.length, 0)).toBe(39);
  });

  it('parses valid plain/fenced JSON responses and throws clear Chinese errors on malformed output', () => {
    const fenced = '```json\n{"decisions":[{"kind":"merge","from":"黑鸦","to":"顾言","reason":"同一人的公开代号"},{"kind":"secret_guise","from":"夜面","to":"白露","reason":"隐藏的秘密马甲"}]}\n```';
    const parsed = parseAliasReviewResponse(fenced);
    expect(parsed).toEqual([
      { kind: 'merge', from: '黑鸦', to: '顾言', reason: '同一人的公开代号' },
      { kind: 'same_body', from: '夜面', to: '白露', reason: '隐藏的秘密马甲' },
    ]);

    const wrapped = '好的，以下是分析结果：{"decisions":[{"kind":"unsure","from":"甲","to":"乙","reason":"证据不足"}]}';
    expect(parseAliasReviewResponse(wrapped)).toHaveLength(1);

    expect(() => parseAliasReviewResponse('')).toThrow(/JSON/);
    expect(() => parseAliasReviewResponse('not json at all')).toThrow(/JSON/);
    expect(() => parseAliasReviewResponse('{"other":[]}')).toThrow(/decisions/);
  });

  it('enforces all programmatic safety gates: 4 categories, anti-hallucination, manual rule protection, kinship/direct-relation block, secret-guise downgrade, and bulk AI undo', () => {
    const u = makeUnit(
      'u_gate',
      1,
      '复杂人物档案',
      '顾言在港口对外常用代号黑鸦。白露暗地里是夜面，真实身份不为人知。陆山和陆山河是父子船长。沈知遥（简称沈）是督察。阿青是老沈的旧部，曾被手动归入沈知遥。',
    );
    const cache: Cache = {
      u_gate: {
        items: [
          makeItem({ kind: 'person', name: '顾言', text: '港口联络员，公开代号黑鸦', quote: '顾言在港口对外常用代号黑鸦。' }),
          makeItem({ kind: 'person', name: '黑鸦', text: '情报网联络员', quote: '顾言在港口对外常用代号黑鸦。' }),
          makeItem({ kind: 'person', name: '白露', text: '港务局文员', quote: '白露暗地里是夜面，真实身份不为人知。' }),
          makeItem({ kind: 'person', name: '夜面', text: '蒙面义警', quote: '白露暗地里是夜面，真实身份不为人知。' }),
          makeItem({ kind: 'person', name: '陆山', text: '老船长', quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'person', name: '陆山河', text: '年轻船长', quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'relation', name: '陆氏父子', text: '父子关系', people: ['陆山', '陆山河'], quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'person', name: '赵明', text: '南区队长', quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'person', name: '赵阳', text: '北区副官', quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'relation', name: '赵氏上下级', text: '宿敌与对手', people: ['赵明', '赵阳'], quote: '陆山和陆山河是父子船长。' }),
          makeItem({ kind: 'person', name: '沈知遥', text: '港口督察', quote: '沈知遥（简称沈）是督察。' }),
          makeItem({ kind: 'person', name: '沈', text: '督察简称', quote: '沈知遥（简称沈）是督察。' }),
          makeItem({ kind: 'person', name: '林澈', text: '巡逻员', quote: '沈知遥（简称沈）是督察。' }),
          makeItem({ kind: 'person', name: '林风', text: '船工', quote: '沈知遥（简称沈）是督察。' }),
          makeItem({ kind: 'person', name: '陈舟', text: '账房', quote: '沈知遥（简称沈）是督察。' }),
          makeItem({ kind: 'person', name: '老陈', text: '掌柜', quote: '沈知遥（简称沈）是督察。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'mock',
      },
    };

    // Existing manual rules: manual merge (沈 -> 沈知遥) and manual dismiss (陈舟 ≠ 老陈)
    let baseCfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '沈', to: '沈知遥' });
    baseCfg = dismissAliasPair(baseCfg, 'person', '陈舟', '老陈');

    const scan = findDuplicatePersonCandidates([u], cache, baseCfg);
    const plan = buildAliasReviewBatches([u], cache, baseCfg, { scanResult: scan });
    expect(plan.directRelations[personPairKey('赵明', '赵阳')]).toContain('宿敌');

    const mockDecisions = parseAliasReviewResponse(JSON.stringify({
      decisions: [
        // 1. Valid public codename merge -> allowed (`auto: true`)
        { kind: 'merge', from: '黑鸦', to: '顾言', reason: '公开使用的情报网代号' },
        // 2. Explicit secret_guise -> MUST NOT merge, written to dismissed (`auto: true`)
        { kind: 'secret_guise', from: '夜面', to: '白露', reason: '不为人知的蒙面义警马甲' },
        // 3. Explicit distinct -> written to dismissed (`auto: true`)
        { kind: 'distinct', from: '陆山', to: '陆山河', reason: '亲生父子，并非同一人' },
        // 4. Unsure -> conservative skip (neither merged nor dismissed)
        { kind: 'unsure', from: '林澈', to: '林风', reason: '仅同姓，缺乏同一人证据' },
        // 5. Hallucinated name -> blocked!
        { kind: 'merge', from: '幽灵刺客', to: '顾言', reason: '模型编造的人物' },
        // 6. Attempt to override existing manual dismissed pair -> skippedManual!
        { kind: 'merge', from: '老陈', to: '陈舟', reason: '试图推翻手动忽略' },
        // 7. Attempt to redirect existing manual merge target (沈知遥 -> 顾言) -> skippedManual!
        { kind: 'merge', from: '沈知遥', to: '顾言', reason: '试图改写已有手动规则目标' },
        // 8. Attempt to auto-merge direct-relation rivals (赵明 & 赵阳) without explicit alias proof -> blockedDirectRelation!
        { kind: 'merge', from: '赵阳', to: '赵明', reason: '名字相近' },
        // 9. Model mislabeled a secret identity as `merge` with secret wording in reason -> downgraded to secret_guise!
        { kind: 'merge', from: '林风', to: '陈舟', reason: '卧底伪装成船工的秘密身份' },
      ],
    }));

    const applied = applyAliasReviewDecisions(baseCfg, mockDecisions, {
      allowedNames: plan.allowedNames,
      directRelations: plan.directRelations,
      explicitSafePairs: plan.explicitSafePairs,
    });

    expect(applied.stats).toEqual({
      merged: 1,
      sameBody: 2,
      linkedMind: 0,
      secretGuise: 2,
      distinct: 1,
      unsure: 1,
      blockedHallucination: 1,
      blockedDirectRelation: 1,
      skippedManual: 2,
      rejected: 0,
    });
    expect(applied.sameBodyCount).toBe(2);
    expect(applied.linkedMindCount).toBe(0);
    expect(applied.addedIdentityLinks).toHaveLength(2);

    // Verify merged rules: manual rule intact + AI auto merge added with auto:true
    expect(applied.config.merges).toHaveLength(2);
    expect(applied.config.merges.find((m) => m.from === '沈')).toEqual({ kind: 'person', from: '沈', to: '沈知遥' });
    expect(applied.config.merges.find((m) => m.from === '黑鸦')).toEqual({
      kind: 'person',
      from: '黑鸦',
      to: '顾言',
      auto: true,
      reason: '公开使用的情报网代号',
    });

    // Verify same_body (including legacy secret_guise & downgraded merge) written to identityLinks with auto:true,
    // distinct written to dismissed with auto:true, and manual dismiss preserved untouched
    expect(applied.config.dismissed.find((d) => d.a === '陈舟' && d.b === '老陈')?.auto).toBeUndefined();
    expect(applied.config.dismissed.find((d) => (d.a === '陆山' && d.b === '陆山河') || (d.a === '陆山河' && d.b === '陆山'))?.auto).toBe(true);
    const secretLink = (applied.config.identityLinks || []).find((l) => (l.a === '夜面' && l.b === '白露') || (l.a === '白露' && l.b === '夜面'));
    expect(secretLink).toMatchObject({ mode: 'same_body', secrecy: 'secret', auto: true });
    const downgradedLink = (applied.config.identityLinks || []).find((l) => (l.a === '林风' && l.b === '陈舟') || (l.a === '陈舟' && l.b === '林风'));
    expect(downgradedLink).toMatchObject({ mode: 'same_body', secrecy: 'secret', auto: true });
    expect(applied.config.merges.some((m) => m.from === '赵阳' || m.from === '幽灵刺客')).toBe(false);

    // Summary banner reads cleanly in plain Chinese with counts ONLY (zero linked character names!)
    const summary = formatAliasAiSummary(applied.stats);
    expect(summary).toContain('AI 自动合并 1 组');
    expect(summary).toContain('识别身份连线 2 组');
    expect(summary).toContain('2 组表里同身');
    expect(summary).toContain('自动跳过 1 组非同人');
    expect(summary).toContain('直接关系拦截 1 组');
    expect(summary).not.toContain('夜面');
    expect(summary).not.toContain('白露');

    // Bulk undo removes ONLY auto:true rules (merges, dismissed, and identityLinks) and leaves manual rules 100% intact!
    const undone = removeAllAutoAliasRules(applied.config);
    expect(undone.removedMerges).toBe(1);
    expect(undone.removedDismissed).toBe(1);
    expect(undone.removedIdentityLinks).toBe(2);
    expect(undone.config.merges).toEqual([{ kind: 'person', from: '沈', to: '沈知遥' }]);
    expect(undone.config.dismissed).toEqual([{ kind: 'person', a: '陈舟', b: '老陈' }]);
    expect(undone.config.identityLinks).toBeUndefined();
  });
});
