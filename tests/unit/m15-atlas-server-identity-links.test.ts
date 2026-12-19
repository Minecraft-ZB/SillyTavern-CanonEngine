import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packedEntityId, validatePackText, type PackIdentityLink } from '../../src/core';

vi.mock('pg', () => ({
  default: {
    Pool: class FakePool {
      on() { return this; }
      async end() {}
    },
  },
}));
import {
  addAliasMerge,
  dismissAliasPair,
  emptyAliasConfig,
  findDuplicatePersonCandidates,
  removeIdentityLink,
  upsertIdentityLink,
  type AliasMergeConfig,
} from '../../src/hosts/sillytavern/atlas-aliases';
import {
  aliasReviewMessages,
  applyAliasReviewDecisions,
  buildAliasReviewBatches,
  formatAliasAiSummary,
  parseAliasReviewResponse,
} from '../../src/hosts/sillytavern/atlas-alias-ai';
import {
  BLOCK_SCHEMA_VERSION,
  cleanItemIdentityLinks,
  execute,
  item,
  mergeEnrichedItems,
  type Block,
  type Cache,
  type Item,
} from '../../src/hosts/sillytavern/atlas-pipeline';
import { submission } from '../../src/hosts/sillytavern/atlas-channel';
import { atlasDraft } from '../../src/hosts/sillytavern/atlas-pack';
import { blankScene, emptyWorld, encodeWorld, timing } from '../../src/hosts/sillytavern/world-draft';
import { formatAtlasCounts } from '../../src/hosts/sillytavern/workshop';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { ROOT } from './helpers';

function makeUnit(
  hash: string,
  uid: number,
  title: string,
  body: string,
  over: Partial<Unit> = {},
): Unit {
  return {
    hash,
    body,
    lane: '人物关系',
    keys: [title],
    refs: [{ book: '通用世界书', uid: String(uid), title, part: 1 }],
    ...over,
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

function makeApprovedBlock(items: Item[]): Block {
  return {
    items,
    skip: '',
    issues: [],
    reviewed: true,
    approved: true,
    model: 'mock',
  };
}

function makeSyncMockDb() {
  const heads = new Map<string, { rev: number; holder: string | null; expires: number | null; pending: Record<string, string>; progress: Record<string, unknown> }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const keyOf = (owner: string, space: string) => `${owner}\0${space}`;
  return {
    parts,
    async connect() {
      return {
        release() {},
        async query(sql: string, params: any[] = []) {
          const q = sql.replace(/\s+/g, ' ').trim();
          if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK' || q.startsWith('CREATE TABLE')) {
            return { rows: [], rowCount: 0 };
          }
          if (q.startsWith('INSERT INTO ce.sync_head')) {
            const k = keyOf(params[0], params[1]);
            if (!heads.has(k)) heads.set(k, { rev: 0, holder: null, expires: null, pending: {}, progress: {} });
            return { rows: [], rowCount: 1 };
          }
          if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
            const h = heads.get(keyOf(params[0], params[1]))!;
            return {
              rows: [{ rev: String(h.rev), holder: h.holder, busy: false, seconds: 0, pending: { ...h.pending }, progress: { ...h.progress } }],
              rowCount: 1,
            };
          }
          if (q.startsWith('INSERT INTO ce.sync_part')) {
            const [owner, space, json] = params;
            for (const row of JSON.parse(json)) {
              parts.set(`${owner}\0${space}\0${row.name}`, row);
            }
            return { rows: [], rowCount: 1 };
          }
          if (q.startsWith('DELETE FROM ce.sync_part')) {
            const [owner, space, names] = params;
            for (const n of names) parts.delete(`${owner}\0${space}\0${n}`);
            return { rows: [], rowCount: 1 };
          }
          if (q.startsWith('UPDATE ce.sync_head SET rev=rev+1')) {
            const [owner, space, pending, progress] = params;
            const h = heads.get(keyOf(owner, space))!;
            h.rev += 1;
            h.pending = { ...pending };
            h.progress = { ...progress };
            return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
          }
          throw new Error(`Unexpected mock SQL: ${q}`);
        },
      };
    },
  };
}

// ============================================================================
// 1. 5-Category atlas-alias-ai: parser, batching, two-pass anti-merge, guardrails, anti-spoiler summary
// ============================================================================
describe('M15 Stream B: atlas-alias-ai 5-category engine & anti-spoiler guardrails', () => {
  it('parses 5 categories, maps legacy secret_guise -> same_body, supports a/b fallback and optional secrecy/knowers/note', () => {
    const raw = JSON.stringify({
      decisions: [
        { kind: 'same_body', from: '夜面', to: '白露', secrecy: 'restricted', knowers: ['林导师'], note: '夜间行动马甲' },
        { kind: 'secret_guise', a: '幽影', b: '苏禾', reason: '旧格式秘密身份' },
        { kind: 'linked_mind', from: '零号化身', to: '星澜', secrecy: 'secret', reason: '实时共享意识与记忆' },
        { kind: 'distinct', from: '双子甲', to: '双子乙', reason: '普通双胞胎，独立意识' },
        { kind: 'merge', from: '阿言', to: '顾言', reason: '公开昵称' },
        { kind: 'unsure', from: '甲', to: '乙' },
        { kind: 'unknown_kind', from: '丙', to: '丁' },
      ],
    });
    const parsed = parseAliasReviewResponse(raw);
    expect(parsed).toEqual([
      { kind: 'same_body', from: '夜面', to: '白露', secrecy: 'restricted', knowers: ['林导师'], note: '夜间行动马甲' },
      { kind: 'same_body', from: '幽影', to: '苏禾', reason: '旧格式秘密身份' },
      { kind: 'linked_mind', from: '零号化身', to: '星澜', secrecy: 'secret', reason: '实时共享意识与记忆' },
      { kind: 'distinct', from: '双子甲', to: '双子乙', reason: '普通双胞胎，独立意识' },
      { kind: 'merge', from: '阿言', to: '顾言', reason: '公开昵称' },
      { kind: 'unsure', from: '甲', to: '乙' },
    ]);
  });

  it('clusters cross-mentioned descriptions and existing/source identity links into the same batch under tight budgets', () => {
    const body = '人物名录与隐藏联系。';
    const items: Item[] = [
      // Cross-mentioned pair (placed far apart in mention/order without sharing name substrings)
      makeItem({ kind: 'person', name: '白露', text: '港务局文员，暗地里以夜面身份行动。', quote: body }),
      makeItem({ kind: 'person', name: '星澜', text: '远海观测者。', quote: body, identityLinks: [{ target: '零号化身', mode: 'linked_mind', secrecy: 'secret' }] }),
      // 28 filler persons to force multiple batches
      ...Array.from({ length: 28 }, (_, i) =>
        makeItem({
          kind: 'person',
          name: `守卫编号${i + 1}`,
          text: `负责第 ${i + 1} 号码头闸口巡逻与货箱登记，作息规律，与其他区域人员往来很少。`,
          quote: body,
        }),
      ),
      makeItem({ kind: 'person', name: '夜面', text: '夜间出没的蒙面行动者。', quote: body }),
      makeItem({ kind: 'person', name: '零号化身', text: '驻守北境的远程傀儡体。', quote: body }),
      makeItem({ kind: 'person', name: '旧友甲', text: '普通船员。', quote: body }),
      makeItem({ kind: 'person', name: '旧友乙', text: '普通水手。', quote: body }),
    ];
    const u = makeUnit('u_cluster', 1, '大名单', body);
    const cache: Cache = { u_cluster: makeApprovedBlock(items) };

    let cfg = upsertIdentityLink(emptyAliasConfig(), {
      a: '旧友甲',
      b: '旧友乙',
      mode: 'same_body',
      secrecy: 'secret',
    });
    cfg = removeIdentityLink(cfg, '守卫编号1', '守卫编号2', { reject: true, reason: '无关' });

    const plan = buildAliasReviewBatches([u], cache, cfg, { maxBatchChars: 1300 });
    expect(plan.batchCount).toBeGreaterThan(1);

    const batchOf = (name: string) => plan.batches.findIndex((b) => b.personNames.includes(name));
    expect(batchOf('白露')).toBeGreaterThanOrEqual(0);
    expect(batchOf('白露')).toBe(batchOf('夜面'));
    expect(batchOf('星澜')).toBe(batchOf('零号化身'));
    expect(batchOf('旧友甲')).toBe(batchOf('旧友乙'));

    // Prompt carries manual identity links & rejected links protection sections and independent-mind guidance
    const msgs = aliasReviewMessages(plan.batches[0]);
    expect(msgs[0].content).toContain('same_body');
    expect(msgs[0].content).toContain('linked_mind');
    expect(msgs[0].content).toContain('普通克隆体');
    expect(msgs[1].content).toContain('[已有手动身份连线');
    expect(msgs[1].content).toContain('旧友甲 ⇄ 旧友乙');
    expect(msgs[1].content).toContain('[已排除的身份连线');
    expect(msgs[1].content).toContain('守卫编号1 ⇎ 守卫编号2');
  });

  it('enforces two-pass anti-merge, downgrade safety nets, secrecy normalization, anti-hallucination knowers, manual protection, and counts-only summary', () => {
    const body = '人物设定总览。';
    const names = [
      '白露', '夜面', '林导师',
      '星澜', '零号化身',
      '克隆甲', '克隆乙',
      '陈晖洁', '小陈',
      '青雀', '暗羽',
      '本体丙', '化身丙',
      '手动甲', '手动乙',
      '排除甲', '排除乙',
      '矛盾甲', '矛盾乙', '矛盾丙',
    ];
    const items: Item[] = names.map((name) => makeItem({ kind: 'person', name, text: `${name}的档案`, quote: body }));
    const u = makeUnit('u_5cat', 1, '综合设定', body);
    const cache: Cache = { u_5cat: makeApprovedBlock(items) };

    let baseCfg: AliasMergeConfig = upsertIdentityLink(emptyAliasConfig(), {
      a: '手动甲',
      b: '手动乙',
      mode: 'same_body',
      secrecy: 'secret',
      note: '玩家手动设置',
    });
    baseCfg = removeIdentityLink(baseCfg, '排除甲', '排除乙', { reject: true, reason: '用户已排除' });

    const plan = buildAliasReviewBatches([u], cache, baseCfg);

    const decisions = parseAliasReviewResponse(JSON.stringify({
      decisions: [
        // 1. Contradictory output: `merge` appears BEFORE `same_body` -> two-pass ensures `same_body` wins & NEVER merges!
        { kind: 'merge', from: '夜面', to: '白露', reason: '误标为合并' },
        {
          kind: 'same_body',
          from: '夜面',
          to: '白露',
          secrecy: 'restricted',
          knowers: ['林导师', '幻觉知情人', '白露', '夜面'],
          reason: '隐秘身份，仅林导师知情',
        },
        // 2. Transitive collapse attempt: merge(矛盾乙 -> 矛盾丙) + merge(矛盾丙 -> 矛盾甲) + same_body(矛盾甲, 矛盾乙)
        // Pass 1 links (矛盾甲, 矛盾乙); Pass 2 merges 矛盾乙->矛盾丙 (remaps link to 矛盾甲<->矛盾丙), then REJECTS 矛盾丙->矛盾甲!
        { kind: 'merge', from: '矛盾乙', to: '矛盾丙', reason: '公开简称' },
        { kind: 'merge', from: '矛盾丙', to: '矛盾甲', reason: '企图传递坍缩' },
        { kind: 'same_body', from: '矛盾甲', to: '矛盾乙', secrecy: 'secret', reason: '表里身份' },
        // 3. Valid linked_mind with public+secret cue -> downgraded from public to secret (0 knowers)
        { kind: 'linked_mind', from: '零号化身', to: '星澜', secrecy: 'public', reason: '隐秘身份下的神念分身' },
        // 4. linked_mind + independent-mind cue -> downgraded to distinct!
        { kind: 'linked_mind', from: '克隆甲', to: '克隆乙', reason: '拥有独立意识的克隆体，记忆不互通' },
        // 5. merge + secret-guise cue -> downgraded to same_body (secret)
        { kind: 'merge', from: '暗羽', to: '青雀', reason: '暗地里是伪装潜伏的卧底身份' },
        // 6. merge + linked-mind cue -> downgraded to linked_mind (secret)
        { kind: 'merge', from: '化身丙', to: '本体丙', reason: '共享意识与记忆的精神化身' },
        // 7. restricted with 0 valid knowers (only hallucinated knower) -> normalized to secret
        { kind: 'same_body', from: '小陈', to: '陈晖洁', secrecy: 'restricted', knowers: ['不存在的人'], reason: '变身马甲' },
        // 8. Attempt to overwrite manual link -> skippedManual
        { kind: 'linked_mind', from: '手动甲', to: '手动乙', secrecy: 'public', reason: '试图改写手动连线' },
        // 9. Attempt to resurrect rejected link -> skippedManual
        { kind: 'same_body', from: '排除甲', to: '排除乙', reason: '试图复活已排除连线' },
      ],
    }));

    const applied = applyAliasReviewDecisions(baseCfg, decisions, {
      allowedNames: plan.allowedNames,
      directRelations: plan.directRelations,
      explicitSafePairs: plan.explicitSafePairs,
    });

    // Nightmask/Bailu MUST NOT be merged; saved as same_body with ONLY valid third-party knower 林导师
    expect(applied.config.merges.some((m) => m.from === '夜面')).toBe(false);
    const bailuLink = (applied.config.identityLinks || []).find(
      (l) => (l.a === '夜面' && l.b === '白露') || (l.a === '白露' && l.b === '夜面'),
    );
    expect(bailuLink).toMatchObject({
      mode: 'same_body',
      secrecy: 'restricted',
      knowers: ['林导师'],
      auto: true,
    });

    // Transitive collapse: 矛盾乙->矛盾丙 succeeded, 矛盾丙->矛盾甲 was REJECTED, link remapped to 矛盾甲 <-> 矛盾丙
    expect(applied.config.merges.some((m) => m.from === '矛盾乙' && m.to === '矛盾丙')).toBe(true);
    expect(applied.config.merges.some((m) => m.from === '矛盾丙' && m.to === '矛盾甲')).toBe(false);
    expect(applied.stats.rejected).toBe(1);
    const remappedConflictLink = (applied.config.identityLinks || []).find(
      (l) => (l.a === '矛盾甲' && l.b === '矛盾丙') || (l.a === '矛盾丙' && l.b === '矛盾甲'),
    );
    expect(remappedConflictLink).toBeDefined();

    // linked_mind with public + secret cue downgraded to secret
    const starLink = (applied.config.identityLinks || []).find(
      (l) => (l.a === '零号化身' && l.b === '星澜') || (l.a === '星澜' && l.b === '零号化身'),
    );
    expect(starLink).toMatchObject({ mode: 'linked_mind', secrecy: 'secret', auto: true });
    expect(starLink?.knowers).toBeUndefined();

    // linked_mind + independent-mind cue -> downgraded to distinct (in dismissed, NOT identityLinks)
    expect(
      (applied.config.identityLinks || []).some((l) => l.a === '克隆甲' || l.b === '克隆甲'),
    ).toBe(false);
    expect(
      applied.config.dismissed.some((d) => (d.a === '克隆甲' && d.b === '克隆乙') || (d.a === '克隆乙' && d.b === '克隆甲')),
    ).toBe(true);

    // merge + secret cue -> same_body; merge + linked_mind cue -> linked_mind
    expect(
      (applied.config.identityLinks || []).find((l) => l.a === '暗羽' || l.b === '暗羽'),
    ).toMatchObject({ mode: 'same_body', secrecy: 'secret', auto: true });
    expect(
      (applied.config.identityLinks || []).find((l) => l.a === '化身丙' || l.b === '化身丙'),
    ).toMatchObject({ mode: 'linked_mind', secrecy: 'secret', auto: true });

    // restricted w/ 0 valid knowers -> secret
    const chenLink = (applied.config.identityLinks || []).find((l) => l.a === '小陈' || l.b === '小陈');
    expect(chenLink).toMatchObject({ mode: 'same_body', secrecy: 'secret', auto: true });
    expect(chenLink?.knowers).toBeUndefined();

    // Manual link untouched & rejected link not resurrected
    const manualLink = (applied.config.identityLinks || []).find((l) => l.a === '手动甲' && l.b === '手动乙');
    expect(manualLink).toMatchObject({ mode: 'same_body', secrecy: 'secret', note: '玩家手动设置' });
    expect(manualLink?.auto).toBeUndefined();
    expect((applied.config.identityLinks || []).some((l) => l.a === '排除甲' || l.b === '排除甲')).toBe(false);

    // Cross-stream contract counts
    expect(applied.sameBodyCount).toBe(4); // 夜面/白露, 矛盾甲/矛盾乙, 暗羽/青雀, 小陈/陈晖洁
    expect(applied.secretGuiseCount).toBe(4);
    expect(applied.linkedMindCount).toBe(2); // 零号化身/星澜, 化身丙/本体丙
    expect(applied.addedIdentityLinks).toHaveLength(6);
    expect(applied.stats.distinct).toBe(1);
    expect(applied.stats.skippedManual).toBe(2);

    // formatAliasAiSummary: works with BOTH stats and full ApplyResult, and prints ZERO character names!
    const summaryFromStats = formatAliasAiSummary(applied.stats);
    const summaryFromResult = formatAliasAiSummary(applied);
    expect(summaryFromResult).toBe(summaryFromStats);
    expect(summaryFromResult).toContain('AI 自动合并 1 组');
    expect(summaryFromResult).toContain('识别身份连线 6 组（4 组表里同身 / 2 组神念同体');
    expect(summaryFromResult).toContain('自动跳过 1 组非同人');
    for (const forbiddenName of names) {
      expect(summaryFromResult).not.toContain(forbiddenName);
    }
  });
});

// ============================================================================
// 2. Zero-Cost Source Extraction (`atlas-pipeline.ts`, `atlas-channel.ts`, `jobs.mjs`)
// ============================================================================
describe('M15 Stream B: source item.identityLinks extraction, candidate() post-quote cleaning & channel schema', () => {
  it('keeps BLOCK_SCHEMA_VERSION at 2 and exposes optional identityLinks on extract tool schema and jobs.mjs enrich prompt', () => {
    expect(BLOCK_SCHEMA_VERSION).toBe(2);
    const tool = submission('extract');
    const itemProps = (tool.function.parameters.properties.entries.items.properties.items.items as any).properties;
    expect(itemProps.identityLinks).toBeDefined();
    expect(itemProps.identityLinks.maxItems).toBe(4);
    expect(itemProps.identityLinks.items.properties.mode.enum).toEqual(['same_body', 'linked_mind']);
    expect(itemProps.identityLinks.items.properties.secrecy.enum).toEqual(['secret', 'restricted', 'public']);
    expect((tool.function.parameters.properties.entries.items.properties.items.items as any).required).toEqual([
      'kind', 'name', 'text', 'quote',
    ]);

    const jobsSrc = readFileSync(join(ROOT, 'server/canon-memory/jobs.mjs'), 'utf8');
    expect(jobsSrc).toContain('aliases、identityLinks');
  });

  it('sanitizes identityLinks strictly on person items, strips link targets from aliases, blocks linked-mind aliases, and rejects independent-mind / unsafe / bare-role targets', () => {
    // Non-person items drop identityLinks completely
    const placeItem = item({
      kind: 'place',
      name: '雾港',
      text: '海边港口',
      quote: '雾港',
      identityLinks: [{ target: '南港', mode: 'same_body' }],
    });
    expect(placeItem.identityLinks).toBeUndefined();

    // Person item cleans targets, knowers, secrecy, caps at 4, strips target from aliases, blocks linked-mind alias
    const personItem = item({
      kind: 'person',
      name: '白露',
      text: '港务局文员，公开外号小白。神念分身零号与她共享意识。',
      quote: '白露的公开外号是小白',
      aliases: ['小白', '夜面', '零号', '神秘人'],
      identityLinks: [
        { target: '白露', mode: 'same_body' }, // self-link -> dropped
        { target: '警官', mode: 'same_body' }, // bare role -> dropped
        { target: '神秘人', mode: 'same_body' }, // placeholder -> dropped
        { target: '<script>x</script>', mode: 'same_body' }, // unsafe -> dropped
        { target: 'sk-' + '1234567890abcdefghijklmnop', mode: 'same_body' }, // credential -> dropped
        { target: '克隆体乙', mode: 'linked_mind', note: '拥有独立意识的克隆体' }, // independent mind -> dropped
        { target: '夜面', mode: 'same_body', secrecy: 'restricted', knowers: ['林导师', '白露', '夜面', '警官', '路人'] },
        { target: '零号', mode: 'linked_mind', secrecy: 'restricted', knowers: [] }, // restricted w/ 0 knowers -> secret
        { target: '甲身', mode: 'same_body', secrecy: 'public', knowers: ['林导师'] }, // public -> knowers cleared
        { target: '乙身', mode: 'same_body' },
        { target: '丙身', mode: 'same_body' }, // exceeds cap 4 -> dropped
      ],
    });
    expect(personItem.identityLinks).toEqual([
      { target: '夜面', mode: 'same_body', secrecy: 'restricted', knowers: ['林导师'] },
      { target: '零号', mode: 'linked_mind', secrecy: 'secret' },
      { target: '甲身', mode: 'same_body', secrecy: 'public' },
      { target: '乙身', mode: 'same_body', secrecy: 'secret' },
    ]);
    // 夜面 stripped because it is in identityLinks; 零号 blocked by linked-mind cue; 神秘人 blocked as placeholder
    expect(personItem.aliases).toEqual(['小白']);

    // cleanItemIdentityLinks throws on non-array
    expect(() => cleanItemIdentityLinks('bad', 'person', '白露')).toThrow(/身份连线/);
  });

  it('re-runs quote-aware cleaning in candidate() AFTER restoring quote (rejecting quote-only independent-mind links, public-secret leaks, and linked-mind aliases)', async () => {
    const body = '克隆甲和克隆乙外貌完全一致，但他们是拥有独立意识的克隆体，记忆不互通。白露暗地里是夜面，真实身份不为人知。星澜的神念分身是零号。';
    const u = makeUnit('u_cand', 1, '身份核查', body);
    const cache: Cache = {};

    await execute({
      batches: [{ lane: '人物关系', units: [u], reviewOnly: false }],
      all: [u],
      cache,
      signal: new AbortController().signal,
      parallel: 1,
      model: () => 'mock-extract',
      reviewer: 'mock-review',
      send: async (stage) => {
        if (stage === 'atlas_extract') {
          return JSON.stringify({
            entries: [
              {
                id: 1,
                skip: '',
                items: [
                  {
                    kind: 'person',
                    name: '克隆甲',
                    text: '实验体成员，与克隆乙外貌相同。', // neutral text! independent-mind cue is ONLY in quote!
                    quote: '他们是拥有独立意识的克隆体，记忆不互通。',
                    identityLinks: [{ target: '克隆乙', mode: 'linked_mind', secrecy: 'secret' }],
                  },
                  {
                    kind: 'person',
                    name: '白露',
                    text: '港务局文员。', // neutral text! secret-guise cue is ONLY in quote!
                    quote: '白露暗地里是夜面，真实身份不为人知。',
                    identityLinks: [{ target: '夜面', mode: 'same_body', secrecy: 'public' }],
                  },
                  {
                    kind: 'person',
                    name: '星澜',
                    text: '观测者。', // neutral text! linked-mind cue is ONLY in quote!
                    quote: '星澜的神念分身是零号。',
                    aliases: ['零号'],
                  },
                ],
              },
            ],
          });
        }
        return JSON.stringify({ reviews: [{ id: 1, issues: [] }] });
      },
      progress: async () => {},
    });

    const items = cache[u.hash].items;
    const cloneItem = items.find((x) => x.name === '克隆甲')!;
    expect(cloneItem.identityLinks).toBeUndefined();

    const bailuItem = items.find((x) => x.name === '白露')!;
    expect(bailuItem.identityLinks).toEqual([{ target: '夜面', mode: 'same_body', secrecy: 'secret' }]);

    const starItem = items.find((x) => x.name === '星澜')!;
    expect(starItem.aliases).toBeUndefined();
  });

  it('merges identityLinks in mergeEnrichedItems and strips newly linked targets from legacy aliases', () => {
    const oldItems = [
      makeItem({ kind: 'person', name: '白露', text: '港务局文员', quote: '白露是文员', aliases: ['小白', '夜面'] }),
    ];
    const enriched = [
      makeItem({
        kind: 'person',
        name: '白露',
        text: '港务局文员',
        quote: '白露是文员',
        identityLinks: [{ target: '夜面', mode: 'same_body', secrecy: 'secret' }],
      }),
    ];
    const merged = mergeEnrichedItems(oldItems, enriched);
    expect(merged[0].identityLinks).toEqual([{ target: '夜面', mode: 'same_body', secrecy: 'secret' }]);
    expect(merged[0].aliases).toEqual(['小白']);
  });
});

// ============================================================================
// 3. Pack Assembly (`atlas-pack.ts`), `world-draft.ts`, and `workshop.ts`
// ============================================================================
describe('M15 Stream B: atlasDraft packing, priority, existence gate, gate isolation, anti-leak & world-draft pruning', () => {
  it('enforces priority (Manual > AI > Source), AI+source knower/ref enrichment, existence gate, u.gate isolation, canonical remapping, relation preservation, alias anti-leak, pack_id sensitivity, and validatePackText pass', () => {
    const body1 = '陈晖洁（简称陈）暗地里是夜刃，仅老魏（魏彦吾）知情。白露的秘密身份是未登场的神秘代号幽灵。星澜操控神念分身零号。林霜与夜鸦互相敌对但同为一人。';
    const u1 = makeUnit('u_main_1', 1, '主要人物', body1);

    const gateBody = '锁定的隐藏分支中，甲角色其实是乙角色。';
    const uGate = makeUnit('u_gated_1', 2, '隐藏分支', gateBody, {
      gate: { path: ['route'], op: '==', value: 'secret' },
    });

    const cache: Cache = {
      u_main_1: makeApprovedBlock([
        makeItem({
          kind: 'person',
          name: '陈晖洁',
          text: '近卫局督察',
          quote: '陈晖洁（简称陈）',
          identityLinks: [
            // Source says linked_mind + restricted + knowers:['老魏']; AI will override mode -> same_body with empty knowers -> source enriches knowers & source_refs!
            { target: '夜刃', mode: 'linked_mind', secrecy: 'restricted', knowers: ['老魏'], note: '原文线索' },
          ],
        }),
        makeItem({ kind: 'person', name: '陈', text: '督察简称', quote: '陈晖洁（简称陈）' }),
        makeItem({ kind: 'person', name: '夜刃', text: '蒙面剑客', quote: '夜刃', aliases: ['黑刃'] }),
        makeItem({ kind: 'person', name: '魏彦吾', text: '龙门长官', quote: '魏彦吾' }),
        makeItem({ kind: 'person', name: '老魏', text: '长官旧称', quote: '老魏' }),
        makeItem({
          kind: 'person',
          name: '白露',
          text: '港务局文员',
          quote: '白露',
          identityLinks: [
            // Target '幽灵' does NOT exist as a person entity -> existence gate MUST drop it and NEVER create person '幽灵'!
            { target: '幽灵', mode: 'same_body', secrecy: 'secret' },
          ],
        }),
        makeItem({
          kind: 'person',
          name: '星澜',
          text: '观测者',
          quote: '星澜操控神念分身零号。',
          identityLinks: [
            // Source link between 星澜 & 零号; will be tested both active and rejected!
            { target: '零号', mode: 'linked_mind', secrecy: 'secret', note: '神念分身' },
          ],
        }),
        makeItem({ kind: 'person', name: '零号', text: '远程化身', quote: '星澜操控神念分身零号。' }),
        makeItem({
          kind: 'person',
          name: '林霜',
          text: '商队护卫',
          quote: '林霜与夜鸦互相敌对但同为一人。',
          identityLinks: [{ target: '夜鸦', mode: 'linked_mind', secrecy: 'public' }],
        }),
        makeItem({ kind: 'person', name: '夜鸦', text: '蒙面线人', quote: '林霜与夜鸦互相敌对但同为一人。' }),
        // Public facade relation between linked pair (林霜 <-> 夜鸦) MUST be preserved!
        makeItem({
          kind: 'relation',
          name: '林霜与夜鸦表面对立',
          text: '表面互为敌对的线人关系',
          people: ['林霜', '夜鸦'],
          quote: '林霜与夜鸦互相敌对但同为一人。',
        }),
        makeItem({ kind: 'person', name: '甲角色', text: '普通路人甲', quote: '陈晖洁（简称陈）' }),
        makeItem({ kind: 'person', name: '乙角色', text: '普通路人乙', quote: '陈晖洁（简称陈）' }),
      ]),
      u_gated_1: makeApprovedBlock([
        makeItem({
          kind: 'person',
          name: '甲角色',
          text: '隐藏路线揭示甲角色即乙角色',
          quote: '甲角色其实是乙角色',
          identityLinks: [{ target: '乙角色', mode: 'same_body', secrecy: 'secret' }],
        }),
      ]),
    };

    // Configure aliases:
    // - Merges: 陈 -> 陈晖洁, 老魏 -> 魏彦吾
    // - AI link (auto: true): 陈 <-> 夜刃 as same_body (secrecy: secret, empty knowers) -> beats source's linked_mind, gets source's knower 老魏 -> 魏彦吾 & source_refs!
    // - Manual link (!auto): 林霜 <-> 夜鸦 as same_body (secrecy: secret) -> beats source's linked_mind/public!
    // - Rejected link: 星澜 <-> 零号 -> suppresses source link!
    let cfg = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '陈', to: '陈晖洁' });
    cfg = addAliasMerge(cfg, { kind: 'person', from: '老魏', to: '魏彦吾' });
    cfg = upsertIdentityLink(cfg, { a: '陈', b: '夜刃', mode: 'same_body', secrecy: 'secret', auto: true });
    cfg = upsertIdentityLink(cfg, { a: '林霜', b: '夜鸦', mode: 'same_body', secrecy: 'secret', note: '手动覆盖表里同身' });
    cfg = removeIdentityLink(cfg, '星澜', '零号', { reject: true, reason: '手动排除' });

    const draft = atlasDraft('测试卡', [u1, uGate], cache, [], undefined, undefined, cfg);
    const encoded = encodeWorld(draft);
    const validated = validatePackText(encoded);
    expect(validated.ok).toBe(true);
    expect(validated.errors).toEqual([]);

    const w = draft.world;
    const idChen = packedEntityId('person', '陈晖洁');
    const idYeRen = packedEntityId('person', '夜刃');
    const idWei = packedEntityId('person', '魏彦吾');
    const idLin = packedEntityId('person', '林霜');
    const idYa = packedEntityId('person', '夜鸦');
    const idStar = packedEntityId('person', '星澜');
    const idZero = packedEntityId('person', '零号');
    const idGhost = packedEntityId('person', '幽灵');
    const idJia = packedEntityId('person', '甲角色');
    const idYi = packedEntityId('person', '乙角色');

    // Existence gate: '幽灵' was NEVER auto-created as a person entity
    expect(w.entities.some((e) => e.id === idGhost || e.name === '幽灵')).toBe(false);

    // Exactly 2 links: (陈晖洁, 夜刃) and (林霜, 夜鸦)
    // - (白露, 幽灵) dropped by existence gate
    // - (星澜, 零号) dropped by rejectedIdentityLinks
    // - (甲角色, 乙角色) isolated inside u.gate editorial record
    expect(w.identity_links).toHaveLength(2);

    const chenLink = w.identity_links!.find((l) => l.people.includes(idChen) && l.people.includes(idYeRen))!;
    expect(chenLink).toBeDefined();
    expect(chenLink.people).toEqual([idChen, idYeRen].sort());
    expect(chenLink.mode).toBe('same_body'); // AI mode beat source's linked_mind
    expect(chenLink.secrecy).toBe('restricted'); // enriched from source's restricted + knowers
    expect(chenLink.knower_ids).toEqual([idWei]); // remapped 老魏 -> 魏彦吾
    expect(chenLink.source_refs?.length).toBeGreaterThan(0); // enriched provenance from source

    const linLink = w.identity_links!.find((l) => l.people.includes(idLin) && l.people.includes(idYa))!;
    expect(linLink).toBeDefined();
    expect(linLink.mode).toBe('same_body'); // manual beat source's linked_mind
    expect(linLink.secrecy).toBe('secret'); // manual beat source's public
    expect(linLink.knower_ids).toEqual([]);
    expect(linLink.note).toBe('手动覆盖表里同身');

    // Rejected pair & gated pair absent
    expect(w.identity_links!.some((l) => l.people.includes(idStar) && l.people.includes(idZero))).toBe(false);
    expect(w.identity_links!.some((l) => l.people.includes(idJia) && l.people.includes(idYi))).toBe(false);

    // Cover PackRelation between linked pair (林霜, 夜鸦) preserved intact!
    expect(
      w.relations!.some((r) => r.people.includes(idLin) && r.people.includes(idYa)),
    ).toBe(true);

    // Pass 3 anti-leak: 陈晖洁 never receives 夜刃 or 黑刃 as aliases; 夜刃 keeps its own alias 黑刃
    const chenEnt = w.entities.find((e) => e.id === idChen)!;
    const yeRenEnt = w.entities.find((e) => e.id === idYeRen)!;
    expect(chenEnt.aliases).toContain('陈');
    expect(chenEnt.aliases).not.toContain('夜刃');
    expect(chenEnt.aliases).not.toContain('黑刃');
    expect(yeRenEnt.aliases).toContain('黑刃');
    expect(yeRenEnt.aliases).not.toContain('陈晖洁');
    expect(yeRenEnt.aliases).not.toContain('陈');

    // pack_id changes when identity_links changes, and stays identical when omitted
    const cfgNoLinks = addAliasMerge(
      addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '陈', to: '陈晖洁' }),
      { kind: 'person', from: '老魏', to: '魏彦吾' },
    );
    const cachePlain: Cache = {
      u_main_1: makeApprovedBlock(
        cache.u_main_1.items.map(({ identityLinks: _drop, ...rest }) => rest),
      ),
    };
    const draftNoLinks = atlasDraft('测试卡', [u1], cachePlain, [], undefined, undefined, cfgNoLinks);
    expect(draftNoLinks.world.identity_links).toBeUndefined();
    const draftWithManualLink = atlasDraft(
      '测试卡',
      [u1],
      cachePlain,
      [],
      undefined,
      undefined,
      upsertIdentityLink(cfgNoLinks, { a: '林霜', b: '夜鸦', mode: 'same_body', secrecy: 'secret' }),
    );
    expect(draftWithManualLink.world.pack_id).not.toBe(draftNoLinks.world.pack_id);
  });

  it('prunes contradictory linked_mind across an existing same_body chain so validatePackText succeeds, and preserves base.world.identity_links in supplement mode', () => {
    const body = '甲乙丙三者同身。';
    const u1 = makeUnit('u_tri_1', 1, '三人', body);
    const u2 = makeUnit('u_tri_2', 2, '补全人物', '丁是新增角色。');
    const cache: Cache = {
      u_tri_1: makeApprovedBlock([
        makeItem({ kind: 'person', name: '甲身', text: '第一身份', quote: body }),
        makeItem({ kind: 'person', name: '乙身', text: '第二身份', quote: body }),
        makeItem({ kind: 'person', name: '丙身', text: '第三身份', quote: body }),
      ]),
      u_tri_2: makeApprovedBlock([
        makeItem({ kind: 'person', name: '丁身', text: '第四身份', quote: '丁是新增角色。' }),
      ]),
    };
    let cfg = upsertIdentityLink(emptyAliasConfig(), { a: '甲身', b: '乙身', mode: 'same_body', secrecy: 'secret' });
    cfg = upsertIdentityLink(cfg, { a: '乙身', b: '丙身', mode: 'same_body', secrecy: 'secret' });
    cfg = upsertIdentityLink(cfg, { a: '甲身', b: '丙身', mode: 'linked_mind', secrecy: 'secret' }); // contradicts same_body chain!

    const baseDraft = atlasDraft('三角测试', [u1], cache, [], undefined, undefined, cfg);
    expect(validatePackText(encodeWorld(baseDraft)).ok).toBe(true);
    expect(baseDraft.world.identity_links).toHaveLength(2);
    expect(baseDraft.world.identity_links!.every((l) => l.mode === 'same_body')).toBe(true);

    // Supplement mode preserves base.world.identity_links even when aliasConfig is omitted
    const expanded = atlasDraft('三角测试', [u1, u2], cache, [], undefined, baseDraft, undefined);
    expect(validatePackText(encodeWorld(expanded)).ok).toBe(true);
    expect(expanded.world.identity_links).toHaveLength(2);
  });

  it('world-draft encodeWorld non-sandbox pruning preserves identity_links entities/sources and drops dangling links cleanly', () => {
    const d = emptyWorld();
    d.fresh = true;
    d.world.sources.push({ id: 'src_link', title: '设定', locator: '#1', kind: 'primary', notes: '' });
    d.world.entities.push(
      { id: 'p_a', kind: 'person', name: '甲', aliases: [], static_description: '甲', source_refs: ['src_link'] },
      { id: 'p_b', kind: 'person', name: '乙', aliases: [], static_description: '乙', source_refs: ['src_link'] },
      { id: 'p_k', kind: 'person', name: '丙', aliases: [], static_description: '知情人', source_refs: ['src_link'] },
      { id: 'p_unused', kind: 'person', name: '路人', aliases: [], static_description: '未用', source_refs: ['author'] },
    );
    const ev = blankScene('author');
    ev.id = 'ev_1';
    ev.title = '开场';
    ev.when = timing(0, '09:00');
    ev.summary = { course: '开场剧情', result: '序幕展开' };
    ev.entity_ids = ['p_a'];
    ev.visibility = { mode: 'public', knower_ids: [] };
    d.world.events.push(ev);

    const links: PackIdentityLink[] = [
      { people: ['p_a', 'p_b'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['p_k', 'p_missing'], source_refs: ['src_link', 'src_missing'] },
      { people: ['p_a', 'p_missing'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ];
    d.world.identity_links = links;

    const encoded = encodeWorld(d);
    const res = validatePackText(encoded);
    expect(res.ok).toBe(true);
    const pack = res.loaded!.pack;
    expect(pack.entities.map((e) => e.id)).toContain('p_b');
    expect(pack.entities.map((e) => e.id)).toContain('p_k');
    expect(pack.entities.map((e) => e.id)).not.toContain('p_unused');
    expect(pack.sources.map((s) => s.id)).toContain('src_link');
    expect(pack.identity_links).toEqual([
      { people: ['p_a', 'p_b'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['p_k'], source_refs: ['src_link'] },
    ]);
  });

  it('workshop formatAtlasCounts includes identityLinks count when positive and keeps legacy format when 0/omitted', () => {
    expect(formatAtlasCounts({ entities: 5, events: 2, relations: 1, hints: 3, total: 11 })).toBe(
      '实体 5 条、事件 2 条、关系 1 条、设定 3 条（总计 11 条）',
    );
    expect(formatAtlasCounts({ entities: 5, events: 2, relations: 1, hints: 3, total: 13, identityLinks: 2 } as any)).toBe(
      '实体 5 条、事件 2 条、关系 1 条、身份连线 2 条、设定 3 条（总计 13 条）',
    );
  });
});

// ============================================================================
// 4. Server Validation (`sync.mjs`, `index.mjs`) & 20-file `__CANON_SERVER_RULES__` (`scripts/build.mjs`)
// ============================================================================
describe('M15 Stream B: server sync.mjs validation, index.mjs atlasStats/downgrade & build.mjs 20-file hash', () => {
  const cardSpace = 'c'.repeat(64);
  const baseFocus = { focus: { enabled: false, pins: [], ranges: [], linked: true, important: true, uncertain: false } };

  it('sync.mjs accepts valid identityLinks & rejectedIdentityLinks and rejects invalid, oversized, unsafe, and credential payloads', async () => {
    const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
    const db = makeSyncMockDb();

    const patchAliases = (aliases: unknown, rev = '0') =>
      syncOperation(db, 'tester', {
        space: cardSpace,
        action: 'patch',
        rev,
        changes: [{ name: 'focus', value: { ...baseFocus, aliases } }],
      });

    // Valid payload with both identityLinks and rejectedIdentityLinks succeeds
    const ok = await patchAliases({
      version: 1,
      merges: [],
      dismissed: [],
      identityLinks: [
        { a: '白露', b: '夜面', mode: 'same_body', secrecy: 'restricted', knowers: ['林导师'], note: '表里同身', auto: true },
        { a: '星澜', b: '零号', mode: 'linked_mind', secrecy: 'secret' },
      ],
      rejectedIdentityLinks: [
        { a: '克隆甲', b: '克隆乙', reason: '独立意识' },
      ],
    });
    expect(ok.rev).toBe('1');

    // Invalid shapes rejected with 400 invalid
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: 'bad' }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: 'A', b: 'B', mode: 'bad', secrecy: 'secret' }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: 'A', b: 'B', mode: 'same_body', secrecy: 'top_secret' }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: 'A', b: 'B', mode: 'same_body', secrecy: 'secret', extra: 1 }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: 'A', b: 'B', mode: 'same_body', secrecy: 'restricted', knowers: Array.from({ length: 25 }, (_, i) => `K${i}`) }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: 'A', b: 'B', mode: 'same_body', secrecy: 'secret', note: 'n'.repeat(101) }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: [{ a: '<script>x</script>', b: 'B', mode: 'same_body', secrecy: 'secret' }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: Array.from({ length: 1001 }, (_, i) => ({ a: `A${i}`, b: `B${i}`, mode: 'same_body', secrecy: 'secret' })) }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], rejectedIdentityLinks: [{ a: 'A', b: 'B', extra: true }] }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], rejectedIdentityLinks: Array.from({ length: 2001 }, (_, i) => ({ a: `A${i}`, b: `B${i}` })) }, '1')).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });

    // Credential inside identityLinks note blocked with 400 credential
    await expect(patchAliases({
      version: 1,
      merges: [],
      dismissed: [],
      identityLinks: [{ a: '白露', b: '夜面', mode: 'same_body', secrecy: 'secret', note: 'sk-' + '1234567890abcdefghijklmnop' }],
    }, '1')).rejects.toMatchObject({ publicCode: 'credential', status: 400 });

    // Oversized > 512 KiB rejected with 413 size
    const hugeLinks = Array.from({ length: 1000 }, (_, i) => ({
      a: `人物甲_${i}`,
      b: `人物乙_${i}`,
      mode: 'same_body',
      secrecy: 'restricted',
      knowers: Array.from({ length: 20 }, (_, j) => `知情人_${i}_${j}_超长名称填充文本`),
      note: '说明'.repeat(45),
    }));
    await expect(patchAliases({ version: 1, merges: [], dismissed: [], identityLinks: hugeLinks }, '1')).rejects.toMatchObject({ publicCode: 'size', status: 413 });
  });

  it('index.mjs atlasStats counts identity_links cleanly and isAtlasDowngrade handles both new and legacy packs', async () => {
    const { atlasStats, isAtlasDowngrade } = await import('../../server/canon-memory/index.mjs');

    const legacy = atlasStats({
      entities: [{ id: 'world' }, { id: 'p_1' }, { id: 'p_2' }],
      events: [{ id: 'e_1' }],
      relations: [{ people: ['p_1', 'p_2'] }],
      sandbox: { hints: [] },
    });
    expect(legacy).toEqual({ entities: 2, events: 1, relations: 1, identityLinks: 0, hints: 0, total: 4 });

    const withLinks = atlasStats({
      entities: [{ id: 'world' }, { id: 'p_1' }, { id: 'p_2' }],
      events: [{ id: 'e_1' }],
      relations: [{ people: ['p_1', 'p_2'] }],
      identity_links: [{ people: ['p_1', 'p_2'], mode: 'same_body', secrecy: 'secret', knower_ids: [] }],
      sandbox: { hints: [] },
    });
    expect(withLinks).toEqual({ entities: 2, events: 1, relations: 1, identityLinks: 1, hints: 0, total: 5 });

    // Adding identityLinks registers as growth (not downgrade), even on staleStored flag
    expect(isAtlasDowngrade(legacy, withLinks, true)).toBe(false);
    // Dropping identityLinks on a stale stored version registers as downgrade
    expect(isAtlasDowngrade(withLinks, legacy, true)).toBe(true);
    // Legacy stat objects omitting identityLinks remain 100% compatible
    expect(isAtlasDowngrade({ entities: 2, events: 1, relations: 1, hints: 0, total: 4 }, withLinks, true)).toBe(false);
  });

  it('scripts/build.mjs hashes exactly 20 source-of-truth files in __CANON_SERVER_RULES__ and excludes generated validators.js', () => {
    const buildSrc = readFileSync(join(ROOT, 'scripts/build.mjs'), 'utf8');
    const m = buildSrc.match(/__CANON_SERVER_RULES__:\s*JSON\.stringify\(hashFiles\(([\s\S]*?)\)\)/);
    expect(m).toBeTruthy();
    const files = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(files).toHaveLength(20);
    expect(files).toContain('schemas/canon-pack.schema.json');
    expect(files).toContain('src/core/domain/pack.ts');
    expect(files).toContain('src/core/domain/identity-links.ts');
    expect(files).toContain('server/canon-memory/db-config.mjs');
    expect(files.some((f) => f.includes('validators.js'))).toBe(false);
  });
});
