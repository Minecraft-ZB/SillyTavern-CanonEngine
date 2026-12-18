import { describe, expect, it } from 'vitest';
import { validatePackText, WorldIndex } from '../../src/core';
import { emptyState } from '../../src/core/domain/reducer';
import {
  BLOCK_SCHEMA_VERSION,
  execute,
  item,
  mergeEnrichedItems,
  needsCheck,
  plan,
  problems,
  relationTimings,
  type Cache,
  type Item,
} from '../../src/hosts/sillytavern/atlas-pipeline';
import { submission } from '../../src/hosts/sillytavern/atlas-channel';
import { atlasDraft } from '../../src/hosts/sillytavern/atlas-pack';
import { encodeWorld } from '../../src/hosts/sillytavern/world-draft';
import type { Lane, Unit } from '../../src/hosts/sillytavern/atlas-source';

function makeUnit(id: number, body: string, opts?: { lane?: Lane; title?: string; keys?: string[] }): Unit {
  return {
    hash: `u_${id}_${body.length}`,
    body,
    lane: opts?.lane ?? '人物关系',
    keys: opts?.keys ?? [],
    refs: [{ uid: String(id), book: '港城志', title: opts?.title ?? `条目${id}`, part: 1 }],
  };
}

function approve(pairs: [Unit, Item[]][]): Cache {
  const cache: Cache = {};
  for (const [u, items] of pairs) {
    cache[u.hash] = {
      items,
      skip: '',
      issues: [],
      reviewed: true,
      approved: true,
      model: 'mock',
      reviewer: 'mock',
    };
  }
  return cache;
}

describe('m11 Stage 2: item() 校验清洗、Schema/提示词约束与 mergeEnrichedItems', () => {
  it('清洗 views/address/together/relationTiming：去括弧拆多称呼、过滤全名与非法项、收敛 always/sometimes、省略空侧、拦 XSS', () => {
    const clean = item({
      kind: 'relation',
      name: '林雾与沈策',
      text: '多年搭档',
      quote: '林雾与沈策是多年搭档。',
      people: ['林雾', '沈策'],
      relationTiming: 'initial',
      together: '  外冷内热，默契配合  ',
      views: [
        {
          who: '林雾',
          sees: '  嘴上嫌弃却在危急时刻护着对方  ',
          address: [
            { term: '「阿策」', use: 'always' },
            { term: '“铁锤”或“老沈”', use: 'sometimes' }, // missing when -> downgrade to usually; also multi-form settles always->usually
            { term: '沈策', use: 'usually' }, // full name of other -> filtered out!
            { term: '林雾', use: 'usually' }, // self full name -> filtered out!
            { term: '无效用法', use: 'invalid_use' }, // invalid use -> filtered out!
            { term: '笨蛋搭档', use: 'sometimes', when: '斗嘴时' },
          ],
        },
        {
          who: '沈策',
          sees: '   ', // empty sees & empty address -> whole empty side omitted!
          address: [{ term: '林雾', use: 'usually' }], // only full name -> becomes empty -> omitted!
        },
      ],
    });

    expect(clean.relationTiming).toBe('initial');
    expect(clean.together).toBe('外冷内热，默契配合');
    expect(clean.views).toHaveLength(1);
    expect(clean.views![0].who).toBe('林雾');
    expect(clean.views![0].sees).toBe('嘴上嫌弃却在危急时刻护着对方');
    expect(clean.views![0].address).toEqual([
      { term: '阿策', use: 'usually' },
      { term: '铁锤', use: 'usually' },
      { term: '老沈', use: 'usually' },
      { term: '笨蛋搭档', use: 'sometimes', when: '斗嘴时' },
    ]);

    // Empty optional fields omitted completely (100% clean)
    const minimal = item({
      kind: 'relation',
      name: '甲与乙',
      text: '同僚',
      quote: '甲与乙是同僚。',
      people: ['甲', '乙'],
      relationTiming: '',
      together: '   ',
      views: [],
    });
    expect(minimal.relationTiming).toBeUndefined();
    expect(minimal.together).toBeUndefined();
    expect(minimal.views).toBeUndefined();

    // Validation guards: >2 views, unknown relationTiming, >160 chars, XSS
    expect(() =>
      item({
        kind: 'relation',
        name: 'A与B',
        text: '搭档',
        quote: '搭档',
        people: ['A', 'B'],
        relationTiming: 'future_guess',
      }),
    ).toThrow(/关系时机/);
    expect(() =>
      item({
        kind: 'relation',
        name: 'A与B',
        text: '搭档',
        quote: '搭档',
        people: ['A', 'B'],
        together: '长'.repeat(161),
      }),
    ).toThrow(/过长/);
    expect(() =>
      item({
        kind: 'relation',
        name: 'A与B',
        text: '搭档',
        quote: '搭档',
        people: ['A', 'B'],
        views: [{ who: 'A', sees: '<script>alert(1)</script>' }],
      }),
    ).toThrow(/控制内容|格式不对/);
    expect(() =>
      item({
        kind: 'relation',
        name: 'A与B',
        text: '搭档',
        quote: '搭档',
        people: ['A', 'B'],
        views: [{ who: 'A', sees: '1' }, { who: 'B', sees: '2' }, { who: 'C', sees: '3' }],
      }),
    ).toThrow(/超过 2 项/);

    // problems(): gentle on old items; flags explicit views.who not in r.people
    const u = makeUnit(1, '林雾与沈策是多年搭档。');
    expect(problems(clean, u)).toEqual([]);
    const badWho = item({
      kind: 'relation',
      name: '林雾与沈策',
      text: '多年搭档',
      quote: '林雾与沈策是多年搭档。',
      people: ['林雾', '沈策'],
      views: [{ who: '陌生第三人', sees: '看法' }],
    });
    expect(problems(badWho, u).some((p) => p.includes('陌生第三人'))).toBe(true);
  });

  it('submission("extract") Schema 与三通道提示词及终审提示词均明确简洁/原文依据/零数字好感约束且新增字段非必填', async () => {
    const schema = submission('extract').function.parameters.properties.entries.items.properties.items.items;
    expect(schema.required).toEqual(['kind', 'name', 'text', 'quote']);
    expect(schema.properties.relationTiming.enum).toEqual(relationTimings);
    expect(schema.properties.together.description).toContain('100');
    expect(schema.properties.together.description).toContain('省略');
    expect(schema.properties.views.maxItems).toBe(2);
    expect(schema.properties.views.items.properties.sees.description).toContain('80');
    expect(schema.properties.views.items.properties.address.description).toContain('全名');

    // Verify prompts delivered to extract (all 3 lanes) and review contain required constraints
    const seenPrompts: Record<string, string> = {};
    const units = [
      makeUnit(1, '林雾与沈策是多年搭档。', { lane: '人物关系' }),
      makeUnit(2, '海防署由周衡统领，陈汐任副官。', { lane: '地理组织' }),
      makeUnit(3, '港口决战后，林雾与沈策正式结盟。', { lane: '历史任务' }),
    ];
    const cache: Cache = {};
    await execute({
      batches: plan(units, cache, 'quality'),
      all: units,
      cache,
      signal: new AbortController().signal,
      parallel: 1,
      send: async (stage, lane, msgs) => {
        seenPrompts[`${stage}:${lane}`] = msgs[0].content;
        if (stage === 'atlas_extract') {
          return JSON.stringify({ entries: [{ id: 1, items: [], skip: '测试' }] });
        }
        return JSON.stringify({ reviews: [{ id: 1, issues: [] }] });
      },
      model: () => 'mock',
      reviewer: 'mock',
      progress: async () => {},
    });

    expect(seenPrompts['atlas_extract:人物关系']).toContain('<= 80');
    expect(seenPrompts['atlas_extract:人物关系']).toContain('<= 100');
    expect(seenPrompts['atlas_extract:人物关系']).toContain('原文未提及一律省略');
    expect(seenPrompts['atlas_extract:人物关系']).toContain('严禁编造数字好感');
    expect(seenPrompts['atlas_extract:人物关系']).toContain('after_event');
    expect(seenPrompts['atlas_extract:地理组织']).toContain('relation');
    expect(seenPrompts['atlas_extract:历史任务']).toContain('after_event');
    expect(seenPrompts['atlas_review:人物关系']).toContain('关系方向');
    expect(seenPrompts['atlas_review:人物关系']).toContain('直呼全名');
    expect(seenPrompts['atlas_review:人物关系']).toContain('数字好感');
  });

  it('mergeEnrichedItems 无损补全 views/together/relationTiming，且旧缓存 schemaVersion 维持 2 零强制重跑', () => {
    expect(BLOCK_SCHEMA_VERSION).toBe(2);
    const oldItem = item({
      kind: 'relation',
      name: '林雾与沈策',
      text: '多年搭档',
      quote: '林雾与沈策是多年搭档。',
      people: ['林雾', '沈策'],
    });
    const enriched = item({
      kind: 'relation',
      name: '林雾与沈策',
      text: '多年搭档',
      quote: '林雾与沈策是多年搭档。',
      people: ['林雾', '沈策'],
      relationTiming: 'initial',
      together: '互损但彼此兜底',
      views: [{ who: '林雾', sees: '嘴硬心软', address: [{ term: '阿策', use: 'usually' }] }],
    });
    const merged = mergeEnrichedItems([oldItem], [enriched]);
    expect(merged[0]).toMatchObject({
      relationTiming: 'initial',
      together: '互损但彼此兜底',
      views: [{ who: '林雾', sees: '嘴硬心软', address: [{ term: '阿策', use: 'usually' }] }],
    });

    // Existing reviewed/approved cache block with schemaVersion 2 is never forced to re-run
    const u = makeUnit(1, '林雾与沈策是多年搭档。');
    const oldBlock = {
      items: [oldItem],
      skip: '',
      issues: [],
      reviewed: true,
      approved: true,
      schemaVersion: 2,
      model: 'old',
      reviewer: 'old',
    };
    expect(needsCheck(u, oldBlock)).toBe(false);
    expect(needsCheck(u, oldBlock, { forceEnrich: true })).toBe(false);
  });
});

describe('m11 Stage 2: atlasDraft 两遍组装 + 三分流（分支 A/B/C）与零剧透验证', () => {
  it('旧缓存无 views/together 时 100% 保持原行为，且分支 A 支持多段立体关系无损合并并通过 validatePackText（0 error / 0 relation warning）', () => {
    // 1) Legacy cache item without views/together/relationTiming
    const uLegacy = makeUnit(1, '旧缓存：甲与乙是港口同僚。');
    const legacyDraft = atlasDraft(
      '旧缓存测试',
      [uLegacy],
      approve([
        [
          uLegacy,
          [
            item({
              kind: 'relation',
              name: '甲与乙',
              text: '港口同僚',
              quote: '甲与乙是港口同僚。',
              people: ['甲', '乙'],
            }),
          ],
        ],
      ]),
    );
    expect(legacyDraft.world.relations).toHaveLength(1);
    expect(legacyDraft.world.relations![0].stages).toEqual([{ from_event: null, bond: '港口同僚', views: [] }]);
    const legacyCheck = validatePackText(encodeWorld(legacyDraft));
    expect(legacyCheck.ok).toBe(true);
    expect(legacyCheck.errors).toEqual([]);

    // 2) Branch A: multi-unit stereo merge (reversed people order across units, merging views/address/together/bond)
    const u1 = makeUnit(2, '林雾与沈策同在海防署任职，林雾私下叫他“老沈”，觉得他沉稳可靠。');
    const u2 = makeUnit(3, '沈策平时叫林雾“小雾”，暗中替她挡下不少暗箭，两人共事时少言却默契。');
    const d = atlasDraft(
      '海防港',
      [u1, u2],
      approve([
        [
          u1,
          [
            item({
              kind: 'relation',
              name: '林雾与沈策',
              text: '海防署搭档',
              quote: '林雾与沈策同在海防署任职',
              people: ['林雾', '沈策'],
              relationTiming: 'initial',
              views: [{ who: '林雾', sees: '视他为沉稳可靠的后盾', address: [{ term: '老沈', use: 'usually' }] }],
            }),
          ],
        ],
        [
          u2,
          [
            item({
              kind: 'relation',
              name: '沈策与林雾',
              text: '并肩同僚',
              quote: '沈策平时叫林雾“小雾”',
              people: ['沈策', '林雾'], // reversed order!
              together: '共事时少言却极有默契',
              views: [
                { who: '沈策', sees: '暗中护着她', address: [{ term: '小雾', use: 'usually' }] },
                { who: '林雾', address: [{ term: '铁锤', use: 'sometimes', when: '调侃他时' }] },
              ],
            }),
          ],
        ],
      ]),
    );

    expect(d.world.relations).toHaveLength(1);
    const rel = d.world.relations![0];
    expect(rel.stages).toHaveLength(1);
    const st0 = rel.stages[0];
    expect(st0.from_event).toBeNull();
    expect(st0.bond).toContain('海防署搭档');
    expect(st0.bond).toContain('并肩同僚');
    expect(st0.together).toBe('共事时少言却极有默契');
    expect(st0.views).toHaveLength(2);

    const entName = new Map(d.world.entities.map((e) => [e.id, e.name]));
    const linView = st0.views.find((v) => entName.get(v.who) === '林雾')!;
    const shenView = st0.views.find((v) => entName.get(v.who) === '沈策')!;
    expect(linView.sees).toBe('视他为沉稳可靠的后盾');
    expect(linView.address?.map((a) => a.term)).toEqual(['老沈', '铁锤']);
    expect(shenView.sees).toBe('暗中护着她');
    expect(shenView.address?.map((a) => a.term)).toEqual(['小雾']);

    const check = validatePackText(encodeWorld(d));
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.warnings.filter((w) => w.path.startsWith('/relations'))).toEqual([]);
  });

  it('分支 B（唯一双人事件多阶段）：relationNow 在事件发生前严格隐藏防剧透，事件 occurred 后自动生效', () => {
    // Pair 1 (林雾, 沈策): starts at from_event: null ("港口邻里"), evolves at unique dual-person event "码头夜袭" -> "生死挚友"
    // Pair 2 (陈汐, 周衡): unacquainted at start -> stages[0] directly starts at from_event: "灯塔合围" (relationNow === null before event!)
    const uInit = makeUnit(1, '开局时林雾与沈策只是港口邻里。');
    const uEv1 = makeUnit(2, '第 3 天夜里，码头夜袭爆发，林雾与沈策联手退敌，从此成为生死挚友。', { lane: '历史任务' });
    const uEv2 = makeUnit(3, '第 5 天清晨，灯塔合围中陈汐与周衡首次并肩作战，结为战友。', { lane: '历史任务' });
    // Put a cross-unit after_event relation referencing "灯塔合围" to verify whole-pack unique match too!
    const uCross = makeUnit(4, '灯塔合围后陈汐与周衡结为战友，陈汐称对方为“队长”。');

    const d = atlasDraft(
      '夜袭港',
      [uInit, uEv1, uEv2, uCross],
      approve([
        [
          uInit,
          [
            item({
              kind: 'relation',
              name: '林雾与沈策初态',
              text: '港口邻里',
              quote: '开局时林雾与沈策只是港口邻里。',
              people: ['林雾', '沈策'],
              relationTiming: 'initial',
            }),
          ],
        ],
        [
          uEv1,
          [
            item({
              kind: 'history',
              name: '码头夜袭',
              text: '林雾与沈策在码头联手击退夜袭者',
              result: '击退敌袭，两人建立过命交情',
              quote: '第 3 天夜里，码头夜袭爆发，林雾与沈策联手退敌',
              people: ['林雾', '沈策'],
              day: 3,
              time: '21:00',
            }),
            item({
              kind: 'relation',
              name: '夜袭后结为挚友',
              text: '生死挚友',
              quote: '林雾与沈策联手退敌，从此成为生死挚友。',
              people: ['林雾', '沈策'],
              relationTiming: 'after_event',
              condition: '码头夜袭后',
              views: [{ who: '林雾', sees: '托付后背的挚友', address: [{ term: '阿策', use: 'always' }] }],
              together: '险境中不必开口便知彼此意图',
            }),
          ],
        ],
        [
          uEv2,
          [
            item({
              kind: 'history',
              name: '灯塔合围',
              text: '陈汐与周衡首次在灯塔并肩退敌',
              result: '守住灯塔并正式结识',
              quote: '第 5 天清晨，灯塔合围中陈汐与周衡首次并肩作战',
              people: ['陈汐', '周衡'],
              day: 5,
              time: '06:00',
            }),
          ],
        ],
        [
          uCross,
          [
            item({
              kind: 'relation',
              name: '陈汐与周衡结为战友',
              text: '并肩战友',
              quote: '灯塔合围后陈汐与周衡结为战友，陈汐称对方为“队长”。',
              people: ['陈汐', '周衡'],
              relationTiming: 'after_event',
              condition: '灯塔合围',
              views: [{ who: '陈汐', address: [{ term: '队长', use: 'usually' }] }],
            }),
          ],
        ],
      ]),
    );

    const validated = validatePackText(encodeWorld(d));
    expect(validated.ok).toBe(true);
    expect(validated.errors).toEqual([]);
    expect(validated.warnings.filter((w) => w.path.startsWith('/relations'))).toEqual([]);

    const loaded = validated.loaded!;
    const idOf = (name: string) => [...loaded.entities.values()].find((e) => e.name === name)!.id;
    const evIdOf = (title: string) => [...loaded.events.values()].find((e) => e.title === title)!.id;

    const lin = idOf('林雾'), shen = idOf('沈策');
    const chen = idOf('陈汐'), zhou = idOf('周衡');
    const evAmbush = evIdOf('码头夜袭');
    const evLighthouse = evIdOf('灯塔合围');

    // Verify packed relation stages
    const lsRel = d.world.relations!.find((r) => r.people.includes(lin) && r.people.includes(shen))!;
    expect(lsRel.stages).toHaveLength(2);
    expect(lsRel.stages[0].from_event).toBeNull();
    expect(lsRel.stages[1].from_event).toBe(evAmbush);
    expect(lsRel.stages[1].why).toContain('码头夜袭');

    const czRel = d.world.relations!.find((r) => r.people.includes(chen) && r.people.includes(zhou))!;
    expect(czRel.stages).toHaveLength(1);
    expect(czRel.stages[0].from_event).toBe(evLighthouse);
    // Address-only view auto-filled non-empty factual sees to satisfy schema minLength:1
    expect(czRel.stages[0].views[0].sees).toContain('队长');

    // Runtime anti-spoiler verification via WorldIndex.relationNow!
    const state = emptyState(loaded);
    const idx = new WorldIndex(loaded, state);

    // Before events occur:
    expect(idx.relationNow(lin, shen)?.bond).toBe('港口邻里'); // stage 1 hidden!
    expect(idx.relationNow(chen, zhou)).toBeNull(); // unacquainted until 灯塔合围!

    // After events occur:
    state.dispositions.set(evAmbush, { disposition: 'occurred', recordId: 'r1', tick: 3 * 1440 + 1260, seq: 1 });
    state.dispositions.set(evLighthouse, { disposition: 'occurred', recordId: 'r2', tick: 5 * 1440 + 360, seq: 2 });
    expect(idx.relationNow(lin, shen)?.bond).toBe('生死挚友');
    expect(idx.relationNow(lin, shen)?.together).toBe('险境中不必开口便知彼此意图');
    expect(idx.relationNow(chen, zhou)?.bond).toBe('并肩战友');
    expect(idx.relationNow(chen, zhou)?.views[0].address?.[0].term).toBe('队长');
  });

  it('分支 C 宁缺毋滥三类安全降级：歧义多事件、目标事件缺一方（绝不篡改 ev.entity_ids）、无日期顺位幕次均降级至 sandbox.hints 且 validatePackText 0 error', () => {
    // Case 1: Ambiguous multiple dual-person events matching cue ("港口演习")
    const uAmb = makeUnit(
      1,
      '第 1 天甲乙参加港口演习初赛。第 2 天甲乙参加港口演习决赛。港口演习后甲与乙成为劲敌。',
      { lane: '历史任务' },
    );
    // Case 2: Event exists ("钟楼密谈") but ONLY contains 丙 (missing 丁!) -> MUST NOT mutate ev.entity_ids!
    const uMissing = makeUnit(
      2,
      '第 4 天丙独自出席钟楼密谈。钟楼密谈后丙与丁反目成仇。',
      { lane: '历史任务' },
    );
    // Case 3: Undated order-route quest (no PackEvent in w.events at all!)
    const uOrder = makeUnit(
      3,
      '第三章终幕后，戊与己冰释前嫌。',
      { lane: '历史任务' },
    );
    // Case 4: Chronological inversion (second after_event points to earlier day than existing stage)
    const uInvert = makeUnit(
      4,
      '第 6 天庚与辛决裂。第 2 天庚与辛曾短暂和解。',
      { lane: '历史任务' },
    );

    const d = atlasDraft(
      '宁缺毋滥测试',
      [uAmb, uMissing, uOrder, uInvert],
      approve([
        [
          uAmb,
          [
            item({
              kind: 'history',
              name: '港口演习初赛',
              text: '甲与乙参加演习初赛',
              result: '进入决赛',
              quote: '第 1 天甲乙参加港口演习初赛。',
              people: ['甲', '乙'],
              day: 1,
            }),
            item({
              kind: 'history',
              name: '港口演习决赛',
              text: '甲与乙参加演习决赛',
              result: '决出胜负',
              quote: '第 2 天甲乙参加港口演习决赛。',
              people: ['甲', '乙'],
              day: 2,
            }),
            item({
              kind: 'relation',
              name: '演习后成劲敌',
              text: '互相较劲的对手',
              quote: '港口演习后甲与乙成为劲敌。',
              people: ['甲', '乙'],
              relationTiming: 'after_event',
              condition: '港口演习',
            }),
          ],
        ],
        [
          uMissing,
          [
            item({
              kind: 'history',
              name: '钟楼密谈',
              text: '丙独自前往钟楼密谈',
              result: '丙得知真相',
              quote: '第 4 天丙独自出席钟楼密谈。',
              people: ['丙'], // ONLY 丙, missing 丁!
              day: 4,
            }),
            item({
              kind: 'relation',
              name: '密谈后反目',
              text: '反目成仇',
              quote: '钟楼密谈后丙与丁反目成仇。',
              people: ['丙', '丁'],
              relationTiming: 'after_event',
              condition: '钟楼密谈',
              views: [{ who: '丙', sees: '彻底不再信任对方' }],
            }),
          ],
        ],
        [
          uOrder,
          [
            item({
              kind: 'relation',
              name: '终幕和解',
              text: '冰释前嫌的旧友',
              quote: '第三章终幕后，戊与己冰释前嫌。',
              people: ['戊', '己'],
              relationTiming: 'after_event',
              condition: '原作进程·第三章终幕',
              together: '重新恢复往日交谈',
            }),
          ],
        ],
        [
          uInvert,
          [
            item({
              kind: 'history',
              name: '决裂之夜',
              text: '庚与辛公开决裂',
              result: '分道扬镳',
              quote: '第 6 天庚与辛决裂。',
              people: ['庚', '辛'],
              day: 6,
            }),
            item({
              kind: 'history',
              name: '短暂和解',
              text: '庚与辛短暂和解',
              result: '暂缓矛盾',
              quote: '第 2 天庚与辛曾短暂和解。',
              people: ['庚', '辛'],
              day: 2,
            }),
            item({
              kind: 'relation',
              name: '先到决裂',
              text: '决裂仇敌',
              quote: '第 6 天庚与辛决裂。',
              people: ['庚', '辛'],
              relationTiming: 'after_event',
              condition: '决裂之夜',
            }),
            item({
              kind: 'relation',
              name: '倒置的和解',
              text: '短暂缓和',
              quote: '第 2 天庚与辛曾短暂和解。',
              people: ['庚', '辛'],
              relationTiming: 'after_event',
              condition: '短暂和解',
            }),
          ],
        ],
      ]),
    );

    const validated = validatePackText(encodeWorld(d));
    expect(validated.ok).toBe(true);
    expect(validated.errors).toEqual([]);
    expect(validated.warnings.filter((w) => w.path.startsWith('/relations'))).toEqual([]);

    const w = d.world;
    const idOf = (name: string) => w.entities.find((e) => e.name === name)!.id;

    // 1) Ambiguous (甲, 乙) -> NOT in w.relations, degraded to w.sandbox.hints
    expect(w.relations!.some((r) => r.people.includes(idOf('甲')) && r.people.includes(idOf('乙')))).toBe(false);
    expect(w.sandbox!.hints.some((h) => h.kind === 'quest' && h.title === '演习后成劲敌' && h.keys.includes('甲') && h.keys.includes('乙'))).toBe(true);

    // 2) Missing person (丙, 丁) -> NOT in w.relations, AND 钟楼密谈.entity_ids MUST NOT be mutated!
    const bellEv = w.events.find((e) => e.title === '钟楼密谈')!;
    expect(bellEv.entity_ids).toEqual([idOf('丙')]); // ZERO mutation of unrelated event!
    expect(w.relations!.some((r) => r.people.includes(idOf('丙')) && r.people.includes(idOf('丁')))).toBe(false);
    const bellHint = w.sandbox!.hints.find((h) => h.title === '密谈后反目')!;
    expect(bellHint).toMatchObject({ kind: 'quest', condition: '钟楼密谈', knowers: [] });
    expect(bellHint.text).toContain('反目成仇');
    expect(bellHint.text).toContain('彻底不再信任对方');

    // 3) Undated order-route (戊, 己) -> NOT in w.relations, degraded to w.sandbox.hints
    expect(w.relations!.some((r) => r.people.includes(idOf('戊')) && r.people.includes(idOf('己')))).toBe(false);
    const orderHint = w.sandbox!.hints.find((h) => h.title === '终幕和解')!;
    expect(orderHint).toMatchObject({ kind: 'quest', condition: '原作进程·第三章终幕' });
    expect(orderHint.text).toContain('重新恢复往日交谈');

    // 4) Chronological inversion (庚, 辛): first stage (day 6) binds via Branch B, inverted day 2 degrades to Branch C!
    const gxRel = w.relations!.find((r) => r.people.includes(idOf('庚')) && r.people.includes(idOf('辛')))!;
    expect(gxRel.stages).toHaveLength(1);
    expect(gxRel.stages[0].bond).toBe('决裂仇敌');
    expect(w.sandbox!.hints.some((h) => h.title === '倒置的和解' && h.kind === 'quest')).toBe(true);
  });
});
