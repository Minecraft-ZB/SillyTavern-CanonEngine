import { describe, expect, it } from 'vitest';
import { demoRaw, load, T } from './helpers';
import * as V from '../../src/core/generated/validators.js';
import { GM_INTEGRATION_RULES, PROMPTS } from '../../src/core/runtime/prompts';
import { runGate, type EvalOutput, type GateInput } from '../../src/core/runtime/gate';
import { playerVoice } from '../../src/core/runtime/voice';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { buildPacket, retrieve } from '../../src/core/runtime/context';
import { membershipView, natureView } from '../../src/core/runtime/views';
import { breaksSceneBox, epistemicContextLabel, epistemicRecallTag, sha256 } from '../../src/core/domain/util';
import { currentGraph, graphLayout } from '../../src/core/ui/graph';
import { setLang } from '../../src/core/ui/i18n';
import type { LedgerRecord, Occurrence, RuntimeEntity } from '../../src/core/domain/types';
import { searchRows } from '../../src/v2/search-index';
import { parallel, planLanes, requestFor, termsFor, verifyIndex, type Run } from '../../src/hosts/sillytavern/live-recall';
import { convert } from '../../src/v2/import-v1';
import { makeEngine } from './fake';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';

const pack = load(demoRaw());
const playerId = 'rt.player.doc';
const time = { lo: T(1, 9, 0), hi: T(1, 9, 5), precision: 'minute' as const };
const person = (id: string, name: string): RuntimeEntity => ({ id, kind: 'person', name, aliases: [], description: name + ' bio' });

function makeRecord(seq: number, patch: Partial<LedgerRecord>): LedgerRecord {
  return {
    recordId: 'rec_' + seq,
    commitId: 'c_' + seq,
    branchId: 'b1',
    sequence: seq,
    storyTime: time,
    kind: 'world_event',
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: 'test',
    evidenceKind: 'direct',
    ...patch,
  };
}

function baseEval(occurrences: EvalOutput['occurrences'], extra: Partial<EvalOutput> = {}): EvalOutput {
  return {
    decision: 'retain',
    scene_end: { lo: { day: 1, minute: 545 }, hi: { day: 1, minute: 545 }, precision: 'minute' },
    claim_checks: [],
    transitions: [],
    occurrences,
    state_claims: [],
    player_actions: [],
    violations: [],
    hard_checks: [],
    scene_entities: [],
    present: [],
    ...extra,
  };
}

function gateWith(idx: WorldIndex, text: string, evaluation: EvalOutput, overrides: Partial<GateInput> = {}) {
  const emptyRet = retrieve(idx, { refs: [], claims: [], sceneEntityIds: [], causalSeedEntityIds: [], freeText: [], checkpointTick: T(1, 9, 0) });
  return runGate({
    pack,
    index: idx,
    text,
    userText: '测试输入',
    userSource: { messageId: 'm1', contentHash: 'h1' },
    evaluation,
    retrieval: emptyRet,
    claims: [],
    plan: null,
    clockTick: T(1, 9, 0),
    stagedHard: new Map(),
    voice: playerVoice(undefined),
    mode: 'draft',
    forced: false,
    playerId,
    ...overrides,
  });
}

describe('M14 epistemic channels & knowledge boundaries', () => {
  it('annotates evaluate schema enums, excludes remote/phone from present, and instructs GM/mind prompts', () => {
    expect(PROMPTS.evaluate).toContain('"channel":"in_person|direct_message|group_channel|public_media"');
    expect(PROMPTS.evaluate).toContain('"visibility":"public|restricted|secret"');
    expect(PROMPTS.evaluate).toContain('NEVER write the unverified claim itself into transitions');
    expect(PROMPTS.evaluate).toContain('Exclude anyone only reached remotely');
    expect(PROMPTS.evaluate).not.toContain('on the phone or a video call counts');
    expect(GM_INTEGRATION_RULES).toContain('Remote channels (direct_message, group_channel, public_media)');
    expect(GM_INTEGRATION_RULES).toContain('Keep anonymous senders or posters\' real identities concealed');
    expect(PROMPTS.mind).toContain('Weigh the source channel of each record');

    // Schema tolerates explicit values, null, and omitted optional fields
    expect(V.evaluate(baseEval([{
      ref: 'o1', title: '飞讯私聊', account: '私聊内容', actors: ['mira'], quote: '私聊',
      visibility: 'restricted', knowers: ['mira'], channel: 'direct_message', channel_note: '飞讯私聊',
      anonymous: false, unverified: false,
    }]))).toBe(true);

    expect(V.evaluate(baseEval([{
      ref: 'o2', title: '普通对话', account: '面对面聊天', actors: ['mira'], quote: '聊天',
      visibility: null, channel: null, channel_note: null, anonymous: null, unverified: null,
    }]))).toBe(true);

    // Rejects invalid channel enum
    expect(V.evaluate(baseEval([{
      ref: 'o3', title: '非法渠道', account: '测试', actors: ['mira'], quote: '测试',
      channel: 'telepathy_bad' as never,
    }]))).toBe(false);
  });

  it('normalizes channels, narrows DM/group to restricted, guards knowers, and blocks unverified transitions/canon links', () => {
    const idx = new WorldIndex(pack, reduce(pack, [
      makeRecord(1, { kind: 'persona_seed', runtimeEntities: [person(playerId, '博士'), person('tomas', 'Tomas')] }),
    ]));
    const text = '手机屏幕亮起，米拉发来一条飞讯私聊约好今晚见面。同时论坛上出现匿名帖子声称米拉已经遇难，还有人暗中偷走了钥匙，以及两人面对面喝茶。';
    const ev = baseEval([
      {
        ref: 'o_dm', title: '飞讯约定见面', account: '米拉通过飞讯私聊约博士今晚见面。',
        actors: ['mira'], affected: [playerId], quote: '米拉发来一条飞讯私聊约好今晚见面',
        visibility: 'public', knowers: [], channel: 'direct_message', channel_note: '飞讯私聊', origin: 'gm',
      },
      {
        ref: 'o_rumor', title: '论坛匿名传闻', account: '匿名帖声称米拉遇难。',
        actors: ['tomas'], affected: ['mira'], quote: '论坛上出现匿名帖子声称米拉已经遇难',
        visibility: 'public', knowers: [], channel: 'public_media', channel_note: '论坛匿名帖',
        anonymous: true, unverified: true, pack_event_id: 'harbor-festival', disposition: 'diverged',
      },
      {
        ref: 'o_anon_dm', title: '匿名警示短信', account: '未知发信人发来匿名短信提醒博士小心。',
        actors: ['tomas'], affected: [playerId], quote: '手机屏幕亮起',
        visibility: 'restricted', knowers: [], channel: 'direct_message', channel_note: '匿名短信',
        anonymous: true,
      },
      {
        ref: 'o_anon_dm_known', title: '匿名警告私信', account: '托马斯匿名私信警告博士。',
        actors: ['tomas'], affected: [playerId], quote: '手机屏幕亮起',
        visibility: 'restricted', knowers: ['tomas'], channel: 'direct_message', channel_note: '匿名私信',
        anonymous: true,
      },
      {
        ref: 'o_secret', title: '暗中偷走钥匙', account: '托马斯趁无人注意偷走米拉的钥匙。',
        actors: ['tomas'], affected: ['mira'], quote: '还有人暗中偷走了钥匙',
        visibility: 'secret', knowers: [],
      },
      {
        ref: 'o_plain', title: '面对面喝茶', account: '两人坐下来喝茶。',
        actors: [playerId, 'mira'], quote: '两人面对面喝茶',
        visibility: 'public', knowers: [], channel: 'in_person', channel_note: '面对面',
        anonymous: false, unverified: false,
      },
    ], {
      transitions: [
        { op: 'set', entity_id: 'mira', predicate: 'status', value: 'dead', until: 'lasting', quote: '论坛上出现匿名帖子声称米拉已经遇难', occurrence_ref: 'o_rumor' },
      ],
    });

    const res = gateWith(idx, text, ev);
    const occs = res.records.flatMap((r) => r.occurrences || []);
    const byTitle = (t: string) => occs.find((o) => o.title === t)!;

    // 1. DM auto-narrowed to restricted + populated knowers
    const dm = byTitle('飞讯约定见面');
    expect(dm.channel).toBe('direct_message');
    expect(dm.channelNote).toBe('飞讯私聊');
    expect(dm.visibility.mode).toBe('restricted');
    expect(dm.visibility.knower_ids.sort()).toEqual(['mira', playerId].sort());

    // 2. Unverified rumor dropped its transition & pack_event_id
    const rumor = byTitle('论坛匿名传闻');
    expect(rumor.channel).toBe('public_media');
    expect(rumor.channelNote).toBe('论坛匿名帖');
    expect(rumor.anonymous).toBe(true);
    expect(rumor.unverified).toBe(true);
    expect(rumor.outcome).toEqual([]);
    expect(rumor.packEventId).toBeUndefined();
    expect(res.records.every((r) => r.factsSetOrUnset.length === 0)).toBe(true);
    expect(res.warnings.some((w) => w.includes('unverified occurrence'))).toBe(true);

    // 3. Anonymous restricted DM never leaks hidden sender (tomas) into knowers when knowers is empty,
    //    and ALWAYS includes playerId as recipient/sender even when model only listed knowers: ['tomas']!
    const anonDm = byTitle('匿名警示短信');
    expect(anonDm.visibility.mode).toBe('restricted');
    expect(anonDm.visibility.knower_ids).toEqual([playerId]);
    expect(anonDm.visibility.knower_ids).not.toContain('tomas');

    const anonDmKnown = byTitle('匿名警告私信');
    expect(anonDmKnown.visibility.mode).toBe('restricted');
    expect(anonDmKnown.visibility.knower_ids).toContain(playerId);
    expect(anonDmKnown.visibility.knower_ids).toContain('tomas');

    // 4. Secret fallback includes actor only, never unwitting victim (mira)
    const secret = byTitle('暗中偷走钥匙');
    expect(secret.visibility.mode).toBe('secret');
    expect(secret.visibility.knower_ids).toEqual(['tomas']);

    // 5. Plain in_person strips default channel/note/flags completely
    const plain = byTitle('面对面喝茶');
    expect(plain.channel).toBeUndefined();
    expect(plain.channelNote).toBeUndefined();
    expect(plain.anonymous).toBeUndefined();
    expect(plain.unverified).toBeUndefined();
  });

  it('prevents cross-channel or cross-visibility beats from merging into the same scene box', () => {
    const base = { time: { lo: 100, hi: 105 }, locations: ['harbor'], visibility: { mode: 'public' } };
    expect(breaksSceneBox([base], { time: { lo: 106, hi: 110 }, locations: ['harbor'], visibility: { mode: 'public' } })).toBe(false);
    expect(breaksSceneBox([base], { time: { lo: 106, hi: 110 }, locations: ['harbor'], channel: 'direct_message', visibility: { mode: 'restricted' } })).toBe(true);
    expect(breaksSceneBox([base], { time: { lo: 106, hi: 110 }, locations: ['harbor'], channel: 'public_media', visibility: { mode: 'public' } })).toBe(true);
    expect(breaksSceneBox([base], { time: { lo: 106, hi: 110 }, locations: ['harbor'], visibility: { mode: 'restricted' } })).toBe(true);
  });

  it('reveals player-known restricted DM contacts in views.ts while hiding NPC-only restricted/secret beats and anonymous posters', () => {
    const dmOcc: Occurrence = {
      occurrenceId: 'occ_dm', title: '深夜私聊', account: '林雨发来私信联络博士。',
      actors: ['rt.linyu', playerId], affected: [playerId], locations: [], time, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: [playerId, 'rt.linyu'] },
      channel: 'direct_message', channelNote: '飞讯私聊',
    };
    const villainOcc: Occurrence = {
      occurrenceId: 'occ_villain', title: '反派密谋', account: '黑影与托马斯私下密谈。',
      actors: ['rt.shadow', 'tomas'], affected: [], locations: [], time, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: ['rt.shadow', 'tomas'] },
      channel: 'direct_message',
    };
    const anonPost: Occurrence = {
      occurrenceId: 'occ_anon', title: '匿名爆料帖', account: '论坛里有人匿名发帖爆料港口黑幕。',
      actors: ['rt.mole'], affected: [], locations: [], time, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
      channel: 'public_media', channelNote: '论坛匿名帖', anonymous: true, unverified: true,
    };

    const idx = new WorldIndex(pack, reduce(pack, [
      makeRecord(1, { kind: 'persona_seed', runtimeEntities: [person(playerId, '博士')] }),
      makeRecord(2, { commitId: 'c_dm', kind: 'runtime_entity', runtimeEntities: [person('rt.linyu', '林雨')] }),
      makeRecord(3, { commitId: 'c_dm', occurrences: [dmOcc], visibility: dmOcc.visibility, factsSetOrUnset: [{ op: 'set', entity_id: 'council', predicate: 'status', value: '私聊中提及运转正常' }] }),
      makeRecord(4, { commitId: 'c_vil', kind: 'runtime_entity', runtimeEntities: [person('rt.shadow', '黑影')] }),
      makeRecord(5, { commitId: 'c_vil', occurrences: [villainOcc], visibility: villainOcc.visibility }),
      makeRecord(6, { commitId: 'c_anon', kind: 'runtime_entity', runtimeEntities: [person('rt.mole', '内鬼真名')], visibility: { mode: 'secret', knower_ids: ['rt.mole'] } }),
      makeRecord(7, { commitId: 'c_anon', occurrences: [anonPost] }),
    ]));

    const nv = natureView(idx, false, playerId);
    const names = nv.people.map((p) => p.name);
    expect(names).toContain('林雨');
    expect(names).not.toContain('黑影');
    expect(names).not.toContain('内鬼真名');

    const mv = membershipView(idx, time.lo, null, false);
    expect(mv.now.find((o) => o.id === 'council')?.status).toBe('私聊中提及运转正常');
  });

  it('injects source_channel & KNOWLEDGE BOUNDARIES for public anonymous posts, rumors, and DMs without folding them', () => {
    const dmOcc: Occurrence = {
      occurrenceId: 'occ_dm', title: '飞讯私聊约定', account: '米拉通过飞讯私聊让博士独自前往码头。' + 'x'.repeat(120),
      actors: ['mira', playerId], affected: [playerId], locations: [], time: { lo: T(1, 6, 0), hi: T(1, 6, 5), precision: 'minute' },
      outcome: [], causes: [], refPhrases: [], origin: 'gm',
      visibility: { mode: 'restricted', knower_ids: ['mira', playerId] },
      channel: 'direct_message', channelNote: '飞讯私聊',
    };
    const anonForum: Occurrence = {
      occurrenceId: 'occ_forum', title: '论坛匿名爆料', account: '有人匿名发帖称灯塔今晚会熄灭。' + 'y'.repeat(120),
      actors: ['tomas'], affected: [], locations: [], time: { lo: T(1, 6, 10), hi: T(1, 6, 12), precision: 'minute' },
      outcome: [], causes: [], refPhrases: [], origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
      channel: 'public_media', channelNote: '论坛热帖', anonymous: true, unverified: true,
    };

    const idx = new WorldIndex(pack, reduce(pack, [
      makeRecord(1, { kind: 'persona_seed', runtimeEntities: [person(playerId, '博士')] }),
      makeRecord(2, { occurrences: [dmOcc], visibility: dmOcc.visibility }),
      makeRecord(3, { occurrences: [anonForum] }),
    ]));

    // Test KNOWLEDGE BOUNDARIES for public_media + anonymous + unverified ALONE (even when visibility is public!)
    const retForumOnly = retrieve(idx, { refs: [], claims: [], sceneEntityIds: [], causalSeedEntityIds: [], freeText: [], checkpointTick: T(1, 12, 0) });
    retForumOnly.occurrences.set('occ_forum', new Set(['causal']));
    const baseArgs = {
      pack, index: idx, retrieval: retForumOnly, checkpointTick: T(1, 12, 0), origin: null,
      sceneLabel: '', playerScope: [], plan: null, forced: false, stagedNotes: [], opportunities: [],
      budgetChars: 50000, horizon: 0,
    };
    // Full histLine (without historyPlan)
    const pktFull = buildPacket(baseArgs);
    expect(pktFull.text).toContain('source_channel: public_media (论坛热帖), anonymous, unverified');
    expect(pktFull.text).toContain('KNOWLEDGE BOUNDARIES');
    expect(pktFull.text).toContain('marked anonymous (including public anonymous posts)');
    expect(pktFull.text).toContain('marked unverified');
    expect(pktFull.text).toContain('remote correspondents are NOT physically in the room');

    // Projected history (with historyPlan): must NOT fold unverified/anonymous public record to title-only [索引摘要]
    const pktForum = buildPacket({
      ...baseArgs,
      historyPlan: { indexed: new Set(['occ_forum']), keep: new Set(), report: () => {} },
    });
    expect(pktForum.text).toContain('public_media (论坛热帖), anonymous, unverified');
    expect(pktForum.text).not.toContain('[索引摘要]');
    expect(pktForum.text).toContain('有人匿名发帖称灯塔今晚会熄灭');

    // Helper checks
    expect(epistemicContextLabel(dmOcc)).toBe('direct_message (飞讯私聊)');
    expect(epistemicRecallTag(dmOcc)).toBe('[飞讯私聊]');
    expect(epistemicRecallTag(anonForum)).toBe('[论坛热帖·匿名·未核实]');
    expect(epistemicRecallTag({ channel: 'public_media', channelNote: '论坛匿名帖', anonymous: true, unverified: true })).toBe('[论坛匿名帖·未核实]');
    expect(epistemicRecallTag({})).toBe('');
  });

  it('indexes channel metadata in searchRows, stamps tags onto live-recall excerpts, and strictly isolates restricted memories per knower', async () => {
    const dm: Occurrence = {
      occurrenceId: 'occ_dm', title: '银塔密约', account: '米拉在飞讯里悄悄约定银塔暗号。',
      actors: ['mira', playerId], affected: [playerId], locations: [],
      time: { lo: 990, hi: 995, precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: [playerId, 'mira'] },
      channel: 'direct_message', channelNote: '飞讯私聊',
    };
    const forum: Occurrence = {
      occurrenceId: 'occ_forum', title: '银塔黑幕帖子', account: '论坛匿名帖声称银塔守卫受贿。',
      actors: [], affected: [], locations: [],
      time: { lo: 980, hi: 985, precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
      channel: 'public_media', channelNote: '论坛热帖', anonymous: true, unverified: true,
    };
    const secret: Occurrence = {
      occurrenceId: 'occ_secret', title: '银塔暗杀计划', account: '托马斯独自藏匿毒药。',
      actors: ['tomas'], affected: [], locations: [],
      time: { lo: 985, hi: 986, precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'secret', knower_ids: ['tomas'] },
    };

    const records = [
      makeRecord(1, { occurrences: [dm], visibility: dm.visibility }),
      makeRecord(2, { occurrences: [forum] }),
      makeRecord(3, { occurrences: [secret], visibility: secret.visibility }),
    ];

    // 1. searchRows indexes channel metadata and channelNote keys, preserves SQL indices [2]=origin & [8]=visibility.mode, excludes secret
    const rows = searchRows(records);
    expect(rows.map((r) => r.id).sort()).toEqual(['occ_dm', 'occ_forum']);
    const forumRow = rows.find((r) => r.id === 'occ_forum')!;
    const parsedForumBody = JSON.parse(forumRow.body);
    expect(parsedForumBody[2]).toBe('gm');
    expect(parsedForumBody[8]).toBe('public');
    expect(parsedForumBody.slice(13)).toEqual(['public_media', true, true, '论坛热帖']);
    expect(forumRow.keys).toContain('论坛');
    expect(forumRow.keys).toContain('热帖');

    const dmRow = rows.find((r) => r.id === 'occ_dm')!;
    expect(JSON.parse(dmRow.body).slice(13)).toEqual(['direct_message', false, false, '飞讯私聊']);
    expect(dmRow.keys).toContain('飞讯');

    // 2. planLanes + parallel: restricted DM ONLY enters Mira's perActor lane, NEVER world and NEVER third-party Tomas!
    const ix = new WorldIndex(pack, reduce(pack, [
      makeRecord(0, { kind: 'persona_seed', runtimeEntities: [person(playerId, '博士'), person('tomas', 'Tomas')] }),
      ...records,
    ]));
    ix.state.clock = { lo: 1000, hi: 1000, precision: 'minute' };

    // Case A: Third-party Tomas is in scene & mentioned (Mira is NOT) -> restricted DM must NOT leak to Tomas or world!
    const qThirdParty = '托马斯问起银塔密约和银塔黑幕帖子。';
    const termsA = termsFor(ix, qThirdParty);
    const dbA = verifyIndex({
      scope: 's', revision: 1, count: rows.length,
      hits: rows.filter((r) => r.keys.some((k) => termsA.includes(k))).map((r) => r.id),
      proof: sha256(JSON.stringify(rows)),
    }, 's', 1, records, termsA);
    const lanesA = planLanes(ix, qThirdParty, ['tomas'], playerId, dbA);
    expect(lanesA.flatMap((l) => l.rows.map((r) => r.id))).not.toContain('occ_dm');
    expect(lanesA.find((l) => l.actor === 'Tomas')).toBeUndefined();
    const worldLaneA = lanesA.find((l) => l.role === 'world')!;
    expect(worldLaneA.rows.find((r) => r.id === 'occ_forum')?.epistemic).toBe('[论坛热帖·匿名·未核实]');

    // Case B: Mira IS in scene -> Mira's perActor lane gets [飞讯私聊], world lane gets [论坛热帖·匿名·未核实]
    const qMira = '米拉提起银塔密约和银塔黑幕帖子。';
    const termsB = termsFor(ix, qMira);
    const dbB = verifyIndex({
      scope: 's', revision: 1, count: rows.length,
      hits: rows.filter((r) => r.keys.some((k) => termsB.includes(k))).map((r) => r.id),
      proof: sha256(JSON.stringify(rows)),
    }, 's', 1, records, termsB);
    const lanesB = planLanes(ix, qMira, ['mira', 'tomas'], playerId, dbB);
    const miraLane = lanesB.find((l) => l.actor === 'Mira')!;
    expect(miraLane).toBeDefined();
    expect(miraLane.rows.map((r) => r.id)).toEqual(['occ_dm']);
    expect(miraLane.rows[0].epistemic).toBe('[飞讯私聊]');
    expect(lanesB.find((l) => l.actor === 'Tomas')).toBeUndefined();

    // Verify requestFor sends channel tag to Flash, and parallel() stamps tags cleanly while keeping excerpt linking valid
    const reqWorld = requestFor(lanesB.find((l) => l.role === 'world')!, qMira, 'sec');
    expect(reqWorld.messages[1].content).toContain('[论坛热帖·匿名·未核实]');
    const run: Run = { mode: 'live', phase: '', lanes: [], elapsed: 0, overlap: 0, note: '', revision: 1 };
    const ac = new AbortController();
    const note = await parallel(run, lanesB, qMira, 'sec', ac.signal, async () => ({
      choices: [{ message: { content: '{"ids":[1]}' } }],
    }), undefined, { limit: 4, lookup: { index: ix, indexed: dbB.indexed, read: async () => {} } });

    expect(note).toContain('[论坛热帖·匿名·未核实] · 银塔黑幕帖子 — 论坛匿名帖声称银塔守卫受贿。');
    expect(note).toContain('仅限Mira的已知往事（不自动说出口） [飞讯私聊] · 银塔密约');
    expect(note).not.toContain('Tomas');
    // Verify excerpt still matches context.ts projectHistory share invariant
    const ex = run.excerpts!.get('occ_forum')!;
    expect(ex.line.startsWith(ex.tag)).toBe(true);
    expect(ex.line.endsWith(' · 银塔黑幕帖子 — 论坛匿名帖声称银塔守卫受贿。')).toBe(true);
  });

  it('renders subtle epistemic badges/details in currentGraph & preserves channel fields in v2 import', async () => {
    setLang('zh');
    const dm: Occurrence = {
      occurrenceId: 'occ_dm', title: '夜间飞讯', account: '米拉发来私信。',
      actors: ['mira', playerId], affected: [playerId], locations: [], time, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: ['mira', playerId] },
      channel: 'direct_message', channelNote: '飞讯私聊',
    };
    const rumor: Occurrence = {
      occurrenceId: 'occ_rumor', title: '论坛传闻', account: '匿名帖议论港口异动。',
      actors: [], affected: [], locations: [], time: { lo: T(1, 9, 10), hi: T(1, 9, 12), precision: 'minute' },
      outcome: [], causes: [], refPhrases: [], origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
      channel: 'public_media', channelNote: '论坛热帖', anonymous: true, unverified: true,
    };
    const anonDm: Occurrence = {
      occurrenceId: 'occ_anon_dm', title: '匿名私聊警告', account: '匿名发信人私信警告博士离开港口。',
      actors: ['tomas'], affected: [playerId], locations: ['harbor'],
      time: { lo: T(1, 9, 15), hi: T(1, 9, 17), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: ['tomas', playerId] },
      channel: 'direct_message', channelNote: '匿名私信', anonymous: true,
    };
    const anonSoloKnower: Occurrence = {
      occurrenceId: 'occ_anon_solo', title: '单向匿名密信', account: '一封未署名密信塞进门缝。',
      actors: ['tomas'], affected: [], locations: ['harbor'],
      time: { lo: T(1, 9, 18), hi: T(1, 9, 19), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'restricted', knower_ids: ['tomas'] },
      channel: 'direct_message', anonymous: true,
    };
    const anonPlayerSolo: Occurrence = {
      occurrenceId: 'occ_anon_player_solo', title: '玩家匿名留言', account: '博士匿名留下密信，暂无他人知晓。',
      actors: [playerId], affected: [], locations: ['harbor'],
      time: { lo: T(1, 9, 19), hi: T(1, 9, 19), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'player', visibility: { mode: 'restricted', knower_ids: [playerId] },
      channel: 'direct_message', anonymous: true,
    };
    const plain: Occurrence = {
      occurrenceId: 'occ_plain', title: '港口散步', account: '两人在码头散步。',
      actors: ['mira', playerId], affected: [], locations: ['harbor'],
      time: { lo: T(1, 9, 20), hi: T(1, 9, 25), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
      origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
    };

    const state = reduce(pack, [
      makeRecord(1, { kind: 'persona_seed', runtimeEntities: [person(playerId, '博士'), person('tomas', 'Tomas')] }),
      makeRecord(2, { occurrences: [dm], visibility: dm.visibility }),
      makeRecord(3, { occurrences: [rumor] }),
      makeRecord(4, { occurrences: [anonDm], visibility: anonDm.visibility }),
      makeRecord(5, { occurrences: [anonSoloKnower], visibility: anonSoloKnower.visibility }),
      makeRecord(6, { occurrences: [anonPlayerSolo], visibility: anonPlayerSolo.visibility }),
      makeRecord(7, { occurrences: [plain] }),
    ]);

    // Non-spoiler currentGraph hides anonymous sender (Tomas) in both refs and detail knowers
    const g = currentGraph(pack, state, null, false);
    const dmNode = g.nodes.find((n) => n.id === 'occ_dm')!;
    const rumorNode = g.nodes.find((n) => n.id === 'occ_rumor')!;
    const anonDmNode = g.nodes.find((n) => n.id === 'occ_anon_dm')!;
    const anonPlayerSoloNode = g.nodes.find((n) => n.id === 'occ_anon_player_solo')!;
    const plainNode = g.nodes.find((n) => n.id === 'occ_plain')!;

    expect(dmNode.epistemicBadges).toEqual(['私聊', '限知']);
    expect(dmNode.detail).toContain('来源渠道：远程私聊（飞讯私聊）');
    expect(dmNode.detail).toContain('知情范围：限知（Mira、博士）');

    expect(rumorNode.epistemicBadges).toEqual(['媒体', '匿名', '未核实']);
    expect(rumorNode.detail).toContain('来源渠道：公开媒体/传闻（论坛热帖） · 匿名 · 未核实');

    // Anonymous DM under spoilers=false: Tomas must NOT leak via refs or 知情范围, while Harbor & 博士 stay visible
    expect(anonDmNode.refs?.map((r) => r.name)).not.toContain('Tomas');
    expect(anonDmNode.refs?.map((r) => r.name)).toEqual(expect.arrayContaining(['Harbor', '博士']));
    expect(anonDmNode.detail?.join('\n')).not.toContain('Tomas');
    expect(anonDmNode.detail).toContain('知情范围：限知（博士）');
    // NPC-only restricted occurrence (player not in knower_ids) is strictly hidden under spoilers=false
    expect(g.nodes.find((n) => n.id === 'occ_anon_solo')).toBeUndefined();
    // When filtering out anonymous sender on a player-visible occurrence leaves zero names, bare 知情范围：限知 is shown
    expect(anonPlayerSoloNode.refs?.map((r) => r.name)).not.toContain('博士');
    expect(anonPlayerSoloNode.detail).toContain('知情范围：限知');
    expect(anonPlayerSoloNode.detail?.join('\n')).not.toContain('博士');

    // Under spoilers=true: Tomas & NPC-only restricted occurrence are revealed in both refs and detail knowers
    const gSpoil = currentGraph(pack, state, null, true);
    const anonDmSpoil = gSpoil.nodes.find((n) => n.id === 'occ_anon_dm')!;
    const anonSoloSpoil = gSpoil.nodes.find((n) => n.id === 'occ_anon_solo')!;
    expect(anonDmSpoil.refs?.map((r) => r.name)).toContain('Tomas');
    expect(anonDmSpoil.detail).toContain('知情范围：限知（Tomas、博士）');
    expect(anonSoloSpoil.detail).toContain('知情范围：限知（Tomas）');

    // Ordinary in_person + public event has zero extra badges or lines
    expect(plainNode.epistemicBadges).toBeUndefined();
    expect(plainNode.detail?.some((d) => d.startsWith('来源渠道') || d.startsWith('知情范围'))).toBe(false);

    // SVG layout subtitle carries compact badge prefix for non-default events
    const laid = graphLayout(g, 'current');
    expect(laid.L.placed.find((n) => n.id === 'occ_dm')?.sub).toContain('私聊·限知');
    expect(laid.L.placed.find((n) => n.id === 'occ_plain')?.sub).not.toContain('私聊');

    // v2 import-v1 preserves channel metadata and passes v2 validate()
    const { host, engine } = makeEngine();
    const packText = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
    await engine.bind(packText, { startTick: T(1, 9, 0), mode: 'new' });
    await engine.reconcile('t');
    const c = engine.campaign()!;
    const m0 = c.manifest[0];
    // Align contentHash with import-v1 selected() (role\0name\0mes\0attachments)
    const stHash = sha256(['gm', 'GM', host.chat[0].text, ''].join('\u0000'));
    const interp = structuredClone(Object.values(c.interpretations)[0][0]);
    interp.contentHash = stHash;
    interp.records.push({
      recordId: 'rec_v2_ep', kind: 'world_event',
      storyTime: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
      sourceRefs: [{ messageId: m0.messageId, variantId: m0.variantId, contentHash: stHash, spans: [{ quote: 'harbor' }] }],
      factsSetOrUnset: [], eventOccurrenceIds: ['occ_v2_ep'],
      occurrences: [{
        occurrenceId: 'occ_v2_ep', title: '论坛传闻', account: '匿名爆料', actors: ['mira'], affected: [], locations: [],
        time: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
        origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
        channel: 'public_media', channelNote: '论坛热帖', anonymous: true, unverified: true,
      }],
      visibility: { mode: 'public', knower_ids: [] }, summary: '论坛传闻', evidenceKind: 'direct',
    });
    const oldRows = [{
      name: 'GM', mes: host.chat[0].text, is_user: false,
      extra: { canonEngine: { mid: m0.messageId, vid: m0.variantId } },
    }];
    // Re-key interpretation under aligned stHash & replay via convert
    const entries = [{ index: 0, role: 'gm' as const, name: 'GM', text: host.chat[0].text, messageId: m0.messageId, variantId: m0.variantId, contentHash: stHash }];
    const { replay, baseKey } = await import('../../src/core/runtime/replay');
    const key = baseKey({ messageId: m0.messageId, variantId: m0.variantId, contentHash: stHash });
    const store = { [key]: [interp] };
    const runV2 = replay({
      pack, branchId: c.branchId, bootstrap: c.bootstrapRecords, manual: c.manualRecords, entries, store,
    });
    const alignedCamp = {
      ...c,
      manifest: [{ role: 'gm' as const, messageId: m0.messageId, variantId: m0.variantId, contentHash: stHash }],
      interpretations: store,
      ledgerRecords: runV2.ledger,
      transcriptFingerprint: runV2.fingerprint,
    };
    const v2World = convert(alignedCamp, oldRows, packText);
    const evV2 = v2World.events.find((e) => e.id === 'occ_v2_ep')!;
    expect(evV2.evidence).toMatchObject({
      channel: 'public_media', channelNote: '论坛热帖', anonymous: true, unverified: true,
    });
  });
});
