import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { packedEntityId, validatePackText } from '../../src/core';
import {
  addAliasMerge,
  cardPeriodKey,
  dismissAliasPair,
  emptyAliasConfig,
  findDuplicatePersonCandidates,
  isHighConfidenceAliasCandidate,
  mergeHighConfidenceCandidates,
  normalizeAliasConfig,
  readCardPeriodState,
  removeAliasMerge,
  undismissAliasPair,
  updateCardPeriodState,
  validateAliasName,
} from '../../src/hosts/sillytavern/atlas-aliases';
import { emptyFocus } from '../../src/hosts/sillytavern/atlas-outline';
import { atlasDraft } from '../../src/hosts/sillytavern/atlas-pack';
import type { Cache, Item } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { encodeWorld } from '../../src/hosts/sillytavern/world-draft';

function makeUnit(hash: string, uid: number, title: string, body: string): Unit {
  return {
    hash,
    body,
    lane: '人物关系',
    keys: [title],
    refs: [{ book: '港口设定集', uid: String(uid), title, part: 1 }],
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

describe('M12 Layer 1: Alias discovery, safe periods storage, and atlas packing', () => {
  it('shares the exact deterministic packedEntityId formula with atlasDraft', () => {
    const u = makeUnit('u1', 1, '人物·沈知遥', '沈知遥是港口督察。');
    const cache: Cache = {
      u1: {
        items: [makeItem({ kind: 'person', name: '沈知遥', text: '港口督察', quote: '沈知遥是港口督察。' })],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };
    const draft = atlasDraft('测试世界', [u], cache);
    const ent = draft.world.entities.find((e) => e.name === '沈知遥');
    expect(ent).toBeDefined();
    expect(ent!.id).toBe(packedEntityId('person', '沈知遥'));
  });

  it('strictly scans person entities only and excludes organizations and places from duplicate candidates', () => {
    const u1 = makeUnit(
      'u1',
      10,
      '港口与督察',
      '海港城（简称海港）是重要枢纽。海港城警备队驻扎在北岸灯塔（北岸）。沈知遥（简称沈）是督察，与顾言、林澈关系密切。',
    );
    const u2 = makeUnit(
      'u2',
      11,
      '人物关系补充',
      '沈常与顾言和林澈一起巡逻。海港与海港城警备队共同维护港口秩序。',
    );
    const cache: Cache = {
      u1: {
        items: [
          makeItem({ kind: 'org', name: '海港城', text: '重要港口城邦组织', quote: '海港城（简称海港）是重要枢纽。' }),
          makeItem({ kind: 'org', name: '海港城警备队', text: '驻扎在港口的警备组织', quote: '海港城警备队驻扎在北岸灯塔（北岸）。' }),
          makeItem({ kind: 'place', name: '北岸灯塔', text: '北岸地标灯塔', quote: '北岸灯塔（北岸）' }),
          makeItem({ kind: 'place', name: '北岸', text: '港口北岸区域', quote: '北岸灯塔（北岸）' }),
          makeItem({ kind: 'person', name: '沈知遥', text: '港口督察，负责防务巡逻', quote: '沈知遥（简称沈）是督察' }),
          makeItem({ kind: 'relation', name: '督察与顾言', text: '长期搭档', people: ['沈知遥', '顾言'], quote: '与顾言、林澈关系密切。' }),
          makeItem({ kind: 'relation', name: '督察与林澈', text: '并肩战友', people: ['沈知遥', '林澈'], quote: '与顾言、林澈关系密切。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
      u2: {
        items: [
          makeItem({ kind: 'person', name: '沈', text: '负责港口防务巡逻的官员', quote: '沈常与顾言和林澈一起巡逻。' }),
          makeItem({ kind: 'relation', name: '沈与顾言', text: '巡逻搭档', people: ['沈', '顾言'], quote: '沈常与顾言和林澈一起巡逻。' }),
          makeItem({ kind: 'relation', name: '沈与林澈', text: '巡逻同伴', people: ['沈', '林澈'], quote: '沈常与顾言和林澈一起巡逻。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const res = findDuplicatePersonCandidates([u1, u2], cache);
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates.every((c) => c.kind === 'person')).toBe(true);
    expect(res.candidates.some((c) => c.from.includes('海港') || c.to.includes('海港') || c.from.includes('北岸'))).toBe(false);
    // Bystanders mentioned in the same sentence ("顾言", "林澈") must NEVER falsely match explicit_alias or coworker noise!
    expect(res.candidates.some((c) => c.from === '顾言' || c.to === '顾言' || c.from === '林澈' || c.to === '林澈')).toBe(false);

    const shen = res.candidates.find((c) => c.from === '沈' && c.to === '沈知遥');
    expect(shen).toBeDefined();
    expect(shen!.signals).toContain('explicit_alias');
    expect(shen!.signals).toContain('shared_relations');
    expect(shen!.sharedNeighbors).toEqual(expect.arrayContaining(['顾言', '林澈']));
    expect(shen!.evidenceQuote).toContain('沈知遥（简称沈）');
  });

  it('never suggests bare name containment without supporting evidence, and flags kinship/direct-relation pairs', () => {
    const u1 = makeUnit('u1', 1, '人物甲', '林是南方旅商。');
    const u2 = makeUnit('u2', 2, '人物乙', '林墨是北方药师。');
    const u3 = makeUnit('u3', 3, '父子档案', '陆山和陆山河是父子，两人同与顾言、白露相识。');
    const cache: Cache = {
      u1: {
        items: [makeItem({ kind: 'person', name: '林', text: '南方旅商，经营香料', quote: '林是南方旅商。' })],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
      u2: {
        items: [makeItem({ kind: 'person', name: '林墨', text: '北方药师，采药为生', quote: '林墨是北方药师。' })],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
      u3: {
        items: [
          makeItem({ kind: 'person', name: '陆山', text: '老船长', quote: '陆山和陆山河是父子' }),
          makeItem({ kind: 'person', name: '陆山河', text: '年轻水手', quote: '陆山和陆山河是父子' }),
          makeItem({ kind: 'relation', name: '父子', text: '父子关系', people: ['陆山', '陆山河'], quote: '陆山和陆山河是父子' }),
          makeItem({ kind: 'relation', name: '陆山与顾言', text: '熟人', people: ['陆山', '顾言'], quote: '两人同与顾言、白露相识。' }),
          makeItem({ kind: 'relation', name: '陆山河与顾言', text: '熟人', people: ['陆山河', '顾言'], quote: '两人同与顾言、白露相识。' }),
          makeItem({ kind: 'relation', name: '陆山与白露', text: '朋友', people: ['陆山', '白露'], quote: '两人同与顾言、白露相识。' }),
          makeItem({ kind: 'relation', name: '陆山河与白露', text: '朋友', people: ['陆山河', '白露'], quote: '两人同与顾言、白露相识。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const res = findDuplicatePersonCandidates([u1, u2, u3], cache);
    // Bare containment ("林" vs "林墨") must NOT appear
    expect(res.candidates.some((c) => (c.from === '林' && c.to === '林墨') || (c.from === '林墨' && c.to === '林'))).toBe(false);
    // Direct kinship relation pair, if shown at all due to >=2 shared neighbors, MUST carry a red warning
    const lu = res.candidates.find((c) => (c.from === '陆山' && c.to === '陆山河') || (c.from === '陆山河' && c.to === '陆山'));
    if (lu) {
      expect(lu.directRelationWarning).toBeTruthy();
      expect(lu.directRelationWarning).toContain('父子');
    }

    // Dismiss & undismiss lifecycle
    const dismissed = dismissAliasPair(emptyAliasConfig(), 'person', '陆山', '陆山河');
    const afterDismiss = findDuplicatePersonCandidates([u1, u2, u3], cache, dismissed);
    expect(afterDismiss.candidates.find((c) => c.from === '陆山' || c.to === '陆山')).toBeUndefined();
    const restored = undismissAliasPair(dismissed, 'person', '陆山', '陆山河');
    expect(restored.dismissed).toHaveLength(0);
  });

  it('preserves aliases across remember() focus updates and preserves focus/size across alias updates (read-merge-write)', async () => {
    const db = new Map<string, unknown>();
    const syncedPayloads: unknown[] = [];
    const reader = async <T>(_owner: string, key: string) => db.get(key) as T | undefined;
    const writer = async <T>(_owner: string, key: string, _mode: 'write', value: T) => {
      db.set(key, structuredClone(value));
      return value;
    };
    const owner = 'tester';
    const card = 'a'.repeat(64);

    // Seed initial state with focus + size + extra sibling metadata
    db.set(cardPeriodKey(owner, card), {
      focus: { ...emptyFocus(), enabled: true, pins: ['hash1'] },
      size: 'balanced',
      extraSibling: 'keep-me',
    });

    // Step 1: Save alias rules
    const aliases = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '沈', to: '沈知遥' });
    await updateCardPeriodState(owner, card, { aliases }, {
      reader,
      writer,
      syncSave: async (s) => { syncedPayloads.push(structuredClone(s)); },
    });

    // Step 2: Simulate remember() updating focus ranges and size (without passing aliases)
    const nextFocus = { ...emptyFocus(), enabled: true, pins: ['hash1', 'hash2'], ranges: [{ axis: 'day' as const, lo: 1, hi: 5 }] };
    await updateCardPeriodState(owner, card, { focus: nextFocus, size: 'quality' }, {
      reader,
      writer,
      syncSave: async (s) => { syncedPayloads.push(structuredClone(s)); },
    });

    // Step 3: Re-read and verify NOTHING was wiped out
    const finalState = await readCardPeriodState(owner, card, reader);
    expect(finalState).toBeDefined();
    expect(finalState!.aliases?.merges).toEqual([{ kind: 'person', from: '沈', to: '沈知遥' }]);
    expect(finalState!.focus.pins).toEqual(['hash1', 'hash2']);
    expect(finalState!.focus.ranges).toEqual([{ axis: 'day', lo: 1, hi: 5 }]);
    expect(finalState!.size).toBe('quality');
    expect(finalState!.extraSibling).toBe('keep-me');
    expect(syncedPayloads).toHaveLength(2);
    expect((syncedPayloads[1] as { aliases?: { merges: unknown[] } }).aliases?.merges).toHaveLength(1);

    // Step 4: Rollback local write when syncSave throws
    const beforeFail = structuredClone(finalState);
    await expect(
      updateCardPeriodState(
        owner,
        card,
        { aliases: removeAliasMerge(aliases, 'person', '沈') },
        {
          reader,
          writer,
          syncSave: async () => { throw Error('offline'); },
        },
      ),
    ).rejects.toThrow('offline');
    const afterFail = await readCardPeriodState(owner, card, reader);
    expect(afterFail?.aliases).toEqual(beforeFail?.aliases);
  });

  it('deletes newly created local periods record on first-write syncSave failure', async () => {
    const db = new Map<string, unknown>();
    const deletedKeys: string[] = [];
    const reader = async <T>(_owner: string, key: string) => db.get(key) as T | undefined;
    const writer = async <T>(_owner: string, key: string, _mode: 'write', value: T) => {
      db.set(key, structuredClone(value));
      return value;
    };
    const deleter = async (_owner: string, key: string, _mode: 'delete') => {
      deletedKeys.push(key);
      db.delete(key);
    };
    const owner = 'fresh_owner';
    const card = 'b'.repeat(64);
    const key = cardPeriodKey(owner, card);
    expect(db.has(key)).toBe(false);

    const aliases = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '沈', to: '沈知遥' });
    await expect(
      updateCardPeriodState(owner, card, { aliases }, {
        reader,
        writer,
        deleter,
        syncSave: async () => { throw Error('network_down'); },
      }),
    ).rejects.toThrow('network_down');

    expect(deletedKeys).toEqual([key]);
    expect(db.has(key)).toBe(false);
    expect(await readCardPeriodState(owner, card, reader)).toBeUndefined();
  });

  it('0-cost mergeHighConfidenceCandidates merges safe explicit aliases only and excludes kinship warnings and secret-guise cues', () => {
    const u1 = makeUnit(
      'uh1',
      1,
      '公开简称与表里身份',
      '沈知遥（简称沈）是港口督察。白露（真实身份不为人知，暗地里是夜面）潜伏在港务局。林枫（化名潜伏为灰狐）在地下活动。陆山（简称陆）与陆山河是父子。',
    );
    const cache: Cache = {
      uh1: {
        items: [
          makeItem({ kind: 'person', name: '沈知遥', text: '港口督察', quote: '沈知遥（简称沈）是港口督察。' }),
          makeItem({ kind: 'person', name: '沈', text: '督察简称', quote: '沈知遥（简称沈）是港口督察。' }),
          makeItem({ kind: 'person', name: '白露', text: '港务局文员', quote: '白露（真实身份不为人知，暗地里是夜面）潜伏在港务局。' }),
          makeItem({ kind: 'person', name: '夜面', text: '神秘蒙面组织成员，秘密身份不为人知', quote: '白露（真实身份不为人知，暗地里是夜面）潜伏在港务局。' }),
          makeItem({ kind: 'person', name: '林枫', text: '密探', quote: '林枫（化名潜伏为灰狐）在地下活动。' }),
          makeItem({ kind: 'person', name: '灰狐', text: '地下情报贩', quote: '林枫（化名潜伏为灰狐）在地下活动。' }),
          makeItem({ kind: 'person', name: '陆山', text: '老船长', quote: '陆山（简称陆）与陆山河是父子。' }),
          makeItem({ kind: 'person', name: '陆', text: '老船长简称，与陆山有直接关系记录', quote: '陆山（简称陆）与陆山河是父子。' }),
          // Direct relation warning between 陆 and 陆山 should disqualify from 0-cost auto-batch
          makeItem({ kind: 'relation', name: '误标关系', text: '上下级', people: ['陆', '陆山'], quote: '陆山（简称陆）与陆山河是父子。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const scan = findDuplicatePersonCandidates([u1], cache);
    const high = scan.candidates.filter(isHighConfidenceAliasCandidate);
    expect(high.map((c) => `${c.from}->${c.to}`)).toEqual(['沈->沈知遥']);

    // Verify secret-guise candidates and direct-relation-warned candidate are excluded
    expect(high.some((c) => c.from === '夜面' || c.to === '夜面' || c.from === '灰狐' || c.to === '灰狐')).toBe(false);
    expect(high.some((c) => c.from === '陆' || c.to === '陆')).toBe(false);

    // Run 0-cost batch merge and confirm manual dismissed pairs are respected
    const batch = mergeHighConfidenceCandidates(emptyAliasConfig(), scan.candidates);
    expect(batch.mergedCount).toBe(1);
    expect(batch.config.merges).toHaveLength(1);
    expect(batch.config.merges[0]).toMatchObject({ kind: 'person', from: '沈', to: '沈知遥', reason: '高置信原文别名' });
    expect(batch.config.merges[0].auto).toBeUndefined();

    // If user already manually dismissed 沈 / 沈知遥, 0-cost batch must NOT override it
    const manuallyDismissed = dismissAliasPair(emptyAliasConfig(), 'person', '沈', '沈知遥');
    const batchAfterDismiss = mergeHighConfidenceCandidates(manuallyDismissed, scan.candidates);
    expect(batchAfterDismiss.mergedCount).toBe(0);
    expect(batchAfterDismiss.config.merges).toHaveLength(0);
  });

  it('catches subject-bio codenames while rejecting slash lists, long narrative parens, affiliation verbs, orgs, partial-name boundaries, and unrelated coworkers', () => {
    const u = makeUnit(
      'ureal',
      99,
      '复杂档案回归',
      [
        '- 本名：甲猫/乙猫/丙猫',
        '- 导师（也就是“执灯者”，但是林音不知道“执灯者”这个属于前文明的代号）：神秘人物',
        '- 期间苏岚加入灯塔会，代号“风铃”，来自北境的霜民，本名苏岚。',
        '- 本名艾琳·莫里斯，代号黑羽皇，女性，身高170cm，非感染者。',
      ].join('\n'),
    );
    const cache: Cache = {
      ureal: {
        items: [
          // 1. Subject-bio codename ("代号青，..." on "许青岚" without repeating "许青岚" in text) -> MUST match high-conf!
          makeItem({ kind: 'person', name: '许青岚', text: '代号青，北境巡查官，冷静果断', quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'person', name: '青', text: '北境巡查官简称', quote: '- 本名：甲猫/乙猫/丙猫' }),
          // 2. Multi-character slash list -> MUST NOT match
          makeItem({ kind: 'person', name: '甲猫', text: '本名：甲猫/乙猫/丙猫，机械工匠', quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'person', name: '乙猫', text: '本名：甲猫/乙猫/丙猫，文献学者', quote: '- 本名：甲猫/乙猫/丙猫' }),
          // 3. Long narrative parenthetical -> MUST NOT match 文 or 林音 with 导师
          makeItem({ kind: 'person', name: '导师', text: '神秘领路人', quote: '- 导师（也就是“执灯者”，但是林音不知道“执灯者”这个属于前文明的代号）：神秘人物' }),
          makeItem({ kind: 'person', name: '文', text: '档案记录员', quote: '- 导师（也就是“执灯者”，但是林音不知道“执灯者”这个属于前文明的代号）：神秘人物' }),
          makeItem({ kind: 'person', name: '林音', text: '见习干员', quote: '- 导师（也就是“执灯者”，但是林音不知道“执灯者”这个属于前文明的代号）：神秘人物' }),
          // 4. Org & affiliation verb ("加入灯塔会，代号风铃"; "来自北境的霜民，本名苏岚") -> MUST NOT match!
          makeItem({ kind: 'org', name: '灯塔会', text: '北境守望组织', quote: '- 期间苏岚加入灯塔会，代号“风铃”' }),
          makeItem({ kind: 'relation', name: '风铃与灯塔会', text: '所属关系', people: ['风铃', '灯塔会'], quote: '- 期间苏岚加入灯塔会，代号“风铃”' }),
          makeItem({ kind: 'person', name: '风铃', text: '守望者', quote: '- 期间苏岚加入灯塔会，代号“风铃”' }),
          makeItem({ kind: 'person', name: '苏岚', text: '北境少女', quote: '- 期间苏岚加入灯塔会，代号“风铃”' }),
          makeItem({ kind: 'person', name: '霜民', text: '北境族群泛称', quote: '来自北境的霜民，本名苏岚' }),
          // 5. Partial-name boundaries ("黑羽皇" != "黑", "艾琳·莫里斯" != "莫里斯") -> MUST NOT match!
          makeItem({ kind: 'person', name: '艾琳·莫里斯', text: '北境贵族', quote: '- 本名艾琳·莫里斯，代号黑羽皇' }),
          makeItem({ kind: 'person', name: '黑', text: '另一位狙击手', quote: '- 本名艾琳·莫里斯，代号黑羽皇' }),
          makeItem({ kind: 'person', name: '莫里斯', text: '家族姓氏人物', quote: '- 本名艾琳·莫里斯，代号黑羽皇' }),
          makeItem({ kind: 'person', name: '黑羽皇', text: '艾琳·莫里斯的称号', quote: '- 本名艾琳·莫里斯，代号黑羽皇' }),
          // 6. Unrelated coworkers sharing 2 colleagues + boilerplate -> MUST NOT flood candidates!
          makeItem({ kind: 'person', name: '阿南', text: '女性，出身港口，身高165cm，巡逻队员', quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'person', name: '小北', text: '女性，出身港口，身高165cm，医疗队员', quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'relation', name: 'r1', text: '同事', people: ['阿南', '导师'], quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'relation', name: 'r2', text: '同事', people: ['阿南', '林音'], quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'relation', name: 'r3', text: '同事', people: ['小北', '导师'], quote: '- 本名：甲猫/乙猫/丙猫' }),
          makeItem({ kind: 'relation', name: 'r4', text: '同事', people: ['小北', '林音'], quote: '- 本名：甲猫/乙猫/丙猫' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const scan = findDuplicatePersonCandidates([u], cache);
    const pairKeys = scan.candidates.map((c) => `${c.from}->${c.to}`);
    // True positives MUST be detected & high-confidence:
    expect(pairKeys).toContain('青->许青岚');
    expect(pairKeys).toContain('黑羽皇->艾琳·莫里斯');
    expect(isHighConfidenceAliasCandidate(scan.candidates.find((c) => c.from === '青' && c.to === '许青岚')!)).toBe(true);

    // Every single real-world false positive MUST be rejected:
    expect(scan.persons.some((p) => p.name === '灯塔会')).toBe(false);
    expect(pairKeys.some((k) => k.includes('甲猫') || k.includes('乙猫'))).toBe(false);
    expect(pairKeys.some((k) => k.includes('导师') && (k.includes('文') || k.includes('林音')))).toBe(false);
    expect(pairKeys.some((k) => k.includes('灯塔会') || k.includes('霜民'))).toBe(false);
    expect(pairKeys.some((k) => k === '黑->艾琳·莫里斯' || k === '艾琳·莫里斯->黑')).toBe(false);
    expect(pairKeys.some((k) => k.includes('莫里斯->黑羽皇') || k.includes('黑羽皇->莫里斯'))).toBe(false);
    expect(pairKeys.some((k) => (k.includes('阿南') && k.includes('小北')))).toBe(false);
  });

  it('rejects credentials, control tags, overlong names, self-merges, and cycles; flattens chains', () => {
    expect(() => validateAliasName('sk-1234567890abcdefghij')).toThrow(/凭据|敏感/);
    expect(() => validateAliasName('ghp_1234567890abcdefghij')).toThrow(/凭据|敏感/);
    expect(() => validateAliasName('<script>alert(1)</script>')).toThrow(/控制字符|标签/);
    expect(() => validateAliasName('x'.repeat(81))).toThrow(/80/);

    let cfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '老沈', to: '沈' });
    cfg = addAliasMerge(cfg, { kind: 'person', from: '沈', to: '沈知遥' });
    // Chain flattened: 老沈 -> 沈知遥 and 沈 -> 沈知遥
    expect(cfg.merges).toEqual(
      expect.arrayContaining([
        { kind: 'person', from: '老沈', to: '沈知遥' },
        { kind: 'person', from: '沈', to: '沈知遥' },
      ]),
    );
    expect(() => addAliasMerge(cfg, { kind: 'person', from: '沈知遥', to: '老沈' })).toThrow(/循环合并/);
    expect(() => addAliasMerge(cfg, { kind: 'person', from: '沈知遥', to: '沈知遥' })).toThrow(/同一人物/);

    // Direct malformed cyclic input normalized safely
    const safe = normalizeAliasConfig({
      version: 1,
      merges: [
        { kind: 'person', from: '甲', to: '乙' },
        { kind: 'person', from: '乙', to: '甲' },
      ],
      dismissed: [],
    });
    expect(safe.merges).toHaveLength(0);
  });

  it('merges entities, preserves event.id stability, drops self-loop relations, merges Stage 2 views/stages cleanly, and passes validatePackText with 0 errors', () => {
    const u1 = makeUnit('u1', 1, '开局档案', '沈知遥是港口督察。顾言是联络员。第 3 天港口遇袭，沈与顾言并肩退敌。第 10 天夜巡结盟，沈知遥与顾言确立生死之交。');
    const u2 = makeUnit('u2', 2, '补充关系', '沈被称为老沈，顾言汇报时有时叫沈知遥。秘密：沈知晓灯塔密道。');
    const cache: Cache = {
      u1: {
        items: [
          makeItem({ kind: 'person', name: '沈知遥', text: '港口督察，沉稳果断', quote: '沈知遥是港口督察。' }),
          makeItem({ kind: 'person', name: '顾言', text: '港口联络员', quote: '顾言是联络员。' }),
          makeItem({
            kind: 'history',
            name: '港口遇袭',
            text: '沈与顾言在码头并肩退敌',
            result: '成功守住码头',
            people: ['沈', '沈知遥', '顾言'],
            day: 3,
            quote: '第 3 天港口遇袭，沈与顾言并肩退敌。',
          }),
          makeItem({
            kind: 'history',
            name: '夜巡结盟',
            text: '沈知遥与顾言在夜巡后确立互信',
            result: '结为生死之交',
            people: ['沈知遥', '顾言'],
            day: 10,
            quote: '第 10 天夜巡结盟，沈知遥与顾言确立生死之交。',
          }),
          makeItem({
            kind: 'relation',
            name: '开局同僚',
            text: '同在港口任职的上下级',
            people: ['沈知遥', '顾言'],
            views: [{ who: '沈知遥', sees: '得力的年轻联络员', address: [{ term: '小顾', use: 'usually' }] }],
            together: '公事公办但互相信任',
            quote: '沈知遥是港口督察。顾言是联络员。',
          }),
          makeItem({
            kind: 'relation',
            name: '夜巡后的深厚互信',
            text: '生死与共的战友',
            people: ['沈知遥', '顾言'],
            condition: '夜巡结盟后',
            relationTiming: 'after_event',
            views: [{ who: '沈知遥', sees: '愿意托付后背的挚友' }],
            quote: '第 10 天夜巡结盟，沈知遥与顾言确立生死之交。',
          }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
      u2: {
        items: [
          makeItem({ kind: 'person', name: '沈', text: '常被熟人称作老沈', quote: '沈被称为老沈' }),
          // Self-loop candidate once merged: must be safely dropped
          makeItem({ kind: 'relation', name: '误拆自环', text: '同一人的误判关联', people: ['沈', '沈知遥'], quote: '沈被称为老沈，顾言汇报时有时叫沈知遥。' }),
          // Overlapping initial relation on old alias name with view whose address equals new canonical full name ("沈知遥")
          makeItem({
            kind: 'relation',
            name: '旧简称关系',
            text: '私下常交流情报',
            people: ['沈', '顾言'],
            views: [
              { who: '沈', sees: '非常欣赏对方的细致' },
              {
                who: '顾言',
                sees: '敬重的前辈',
                address: [
                  { term: '沈知遥', use: 'sometimes', when: '正式汇报时' },
                  { term: '老沈', use: 'usually' },
                ],
              },
            ],
            quote: '沈被称为老沈，顾言汇报时有时叫沈知遥。',
          }),
          // Earlier after_event stage arriving AFTER day-10 stage (must sort chronologically!)
          makeItem({
            kind: 'relation',
            name: '港口遇袭后改观',
            text: '经受实战考验的搭档',
            people: ['沈', '顾言'],
            condition: '港口遇袭后',
            relationTiming: 'after_event',
            views: [{ who: '沈', sees: '临危不乱的可靠伙伴' }],
            quote: '沈被称为老沈',
          }),
          // Secret hint with old alias as knower
          makeItem({
            kind: 'secret',
            name: '灯塔密道',
            text: '灯塔底部存在备用逃生通道',
            people: ['沈'],
            keys: ['灯塔'],
            quote: '秘密：沈知晓灯塔密道。',
          }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const unmerged = atlasDraft('测试港', [u1, u2], cache);
    const unmergedAttackEv = unmerged.world.events.find((e) => e.title === '港口遇袭')!;

    const cfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '沈', to: '沈知遥' });
    const merged = atlasDraft('测试港', [u1, u2], cache, [], undefined, undefined, cfg);
    const encoded = encodeWorld(merged);
    const check = validatePackText(encoded);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    // Zero address/relation/alias warnings
    expect(check.warnings.filter((w) => /alias|address|stage|relation/i.test(w.message))).toEqual([]);

    // 1. Entity consolidated with alias '沈'
    const people = merged.world.entities.filter((e) => e.kind === 'person');
    expect(people.map((e) => e.name).sort()).toEqual(['顾言', '沈知遥'].sort());
    const shen = people.find((e) => e.name === '沈知遥')!;
    expect(shen.aliases).toEqual(['沈']);
    expect(shen.static_description).toContain('港口督察');
    expect(shen.static_description).toContain('常被熟人称作老沈');

    // 2. Event ID remained identical (no drift!) while entity_ids are deduplicated canonical IDs
    const mergedAttackEv = merged.world.events.find((e) => e.title === '港口遇袭')!;
    expect(mergedAttackEv.id).toBe(unmergedAttackEv.id);
    expect(mergedAttackEv.entity_ids).toHaveLength(2);
    expect(new Set(mergedAttackEv.entity_ids).size).toBe(2);

    // 3. Relations deduplicated, self-loop dropped, stages sorted [null, day3, day10], address filtered against canonical full name
    expect(merged.world.relations).toHaveLength(1);
    const rel = merged.world.relations![0];
    expect(rel.stages).toHaveLength(3);
    expect(rel.stages[0].from_event).toBeNull();
    expect(rel.stages[1].from_event).toBe(mergedAttackEv.id);
    expect(rel.stages[2].from_event).toBe(merged.world.events.find((e) => e.title === '夜巡结盟')!.id);
    const guView = rel.stages[0].views.find((v) => v.who === packedEntityId('person', '顾言'))!;
    expect(guView.address?.map((a) => a.term)).toEqual(['老沈']); // "沈知遥" stripped because it equals canonical full name!
    const shenView = rel.stages[0].views.find((v) => v.who === shen.id)!;
    expect(shenView.sees).toContain('得力的年轻联络员');
    expect(shenView.sees).toContain('非常欣赏对方的细致');

    // 4. Sandbox secret hint remaps knowers and supplements alias keys
    const secretHint = merged.world.sandbox!.hints.find((h) => h.title === '灯塔密道')!;
    expect(secretHint.knowers).toEqual(['沈知遥']);
    expect(secretHint.keys).toEqual(expect.arrayContaining(['灯塔', '沈知遥', '沈']));

    // 5. Reversibility: removing rule splits back cleanly without modifying cache
    const revertedCfg = removeAliasMerge(cfg, 'person', '沈');
    const reverted = atlasDraft('测试港', [u1, u2], cache, [], undefined, undefined, revertedCfg);
    expect(reverted.world.entities.filter((e) => e.kind === 'person').map((e) => e.name).sort()).toEqual(['顾言', '沈', '沈知遥'].sort());
  });

  it('filters generic aliases like "人" from pack.entities[].aliases while still consolidating entities cleanly', () => {
    const u = makeUnit('ug', 1, '泛称测试', '神秘人是观察者。白衡是学者。');
    const cache: Cache = {
      ug: {
        items: [
          makeItem({ kind: 'person', name: '人', text: '泛称记录', quote: '神秘人是观察者。' }),
          makeItem({ kind: 'person', name: '白衡', text: '学者', quote: '白衡是学者。' }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };
    const cfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '人', to: '白衡' });
    const draft = atlasDraft('泛称测试', [u], cache, [], undefined, undefined, cfg);
    const check = validatePackText(encodeWorld(draft));
    expect(check.ok).toBe(true);
    expect(check.warnings.filter((w) => /generic or very short alias/i.test(w.message))).toEqual([]);
    const bai = draft.world.entities.find((e) => e.name === '白衡')!;
    expect(bai.aliases).toEqual([]);
  });

  it('merges same-event Branch B stages and gracefully overflows >6 stages to Branch C sandbox hints', () => {
    const eventsBody = Array.from({ length: 7 }, (_, i) => `第 ${i + 1} 天事件${i + 1}发生。`).join('');
    const u1 = makeUnit('ub1', 1, '七段事件', `沈知遥与顾言经历七次事件。${eventsBody}`);
    const u2 = makeUnit('ub2', 2, '补充转折', '沈与顾言在事件1中也立下誓约。');
    const histItems: Item[] = Array.from({ length: 7 }, (_, i) =>
      makeItem({
        kind: 'history',
        name: `事件${i + 1}`,
        text: `第 ${i + 1} 天事件${i + 1}经过`,
        result: `事件${i + 1}结束`,
        people: ['沈知遥', '顾言'],
        day: i + 1,
        quote: `第 ${i + 1} 天事件${i + 1}发生。`,
      }),
    );
    const relItems: Item[] = Array.from({ length: 7 }, (_, i) =>
      makeItem({
        kind: 'relation',
        name: `事件${i + 1}后关系`,
        text: `第 ${i + 1} 阶段关系`,
        people: ['沈知遥', '顾言'],
        condition: `事件${i + 1}后`,
        relationTiming: 'after_event',
        views: [{ who: '沈知遥', sees: `阶段${i + 1}看法` }],
        quote: `第 ${i + 1} 天事件${i + 1}发生。`,
      }),
    );
    const cache: Cache = {
      ub1: {
        items: [
          makeItem({ kind: 'person', name: '沈知遥', text: '督察', quote: '沈知遥与顾言经历七次事件。' }),
          makeItem({ kind: 'person', name: '顾言', text: '联络员', quote: '沈知遥与顾言经历七次事件。' }),
          ...histItems,
          ...relItems,
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
      ub2: {
        items: [
          makeItem({ kind: 'person', name: '沈', text: '简称', quote: '沈与顾言在事件1中也立下誓约。' }),
          // Duplicate from_event (事件1) arriving via merged alias '沈' -> must merge in place into stage 0!
          makeItem({
            kind: 'relation',
            name: '事件1同事件补充',
            text: '立下共同守港誓约',
            people: ['沈', '顾言'],
            condition: '事件1后',
            relationTiming: 'after_event',
            views: [{ who: '顾言', sees: '坚定跟随' }],
            together: '彼此默契配合',
            quote: '沈与顾言在事件1中也立下誓约。',
          }),
        ],
        skip: '',
        issues: [],
        reviewed: true,
        approved: true,
        model: 'test',
      },
    };

    const cfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '沈', to: '沈知遥' });
    const draft = atlasDraft('七段测试', [u1, u2], cache, [], undefined, undefined, cfg);
    const check = validatePackText(encodeWorld(draft));
    expect(check.ok, check.errors.map((e) => e.message).join('; ')).toBe(true);
    expect(draft.world.relations).toHaveLength(1);
    expect(draft.world.relations![0].stages).toHaveLength(6); // capped at schema maxItems: 6
    // Stage 0 merged both '沈知遥' and '沈' evidence for 事件1
    expect(draft.world.relations![0].stages[0].bond).toContain('立下共同守港誓约');
    expect(draft.world.relations![0].stages[0].views).toHaveLength(2);
    expect(draft.world.relations![0].stages[0].together).toBe('彼此默契配合');
    // 7th stage safely spilled to sandbox.hints (Branch C)
    expect(draft.world.sandbox!.hints.some((h) => h.title === '事件7后关系')).toBe(true);
  });

  it('wires card-level aliases into all 3 atlasDraft() call sites (atlas-ui.ts x2 + workshop.ts x1)', () => {
    const atlasUi = readFileSync('src/hosts/sillytavern/atlas-ui.ts', 'utf8');
    const workshop = readFileSync('src/hosts/sillytavern/workshop.ts', 'utf8');
    const uiCalls = atlasUi.split(/\r?\n/).filter((l) => l.includes('atlasDraft('));
    expect(uiCalls).toHaveLength(2);
    expect(uiCalls.every((c) => c.includes(',aliases)'))).toBe(true);
    const wsCalls = workshop.split(/\r?\n/).filter((l) => l.includes('atlasDraft('));
    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0]).toContain('periodState?.aliases');
  });
});
