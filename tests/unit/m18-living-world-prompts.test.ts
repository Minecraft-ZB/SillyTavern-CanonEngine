import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as V from '../../src/core/generated/validators.js';
import {
  cacheOrdered,
  callStructured,
  TASK_TAG,
  taskMessages,
  type ModelPort,
} from '../../src/core/runtime/model';
import { RECORD_LISTS } from '../../src/core/runtime/normalize';
import { PROMPTS } from '../../src/core/runtime/prompts';
import {
  ACQUAINTANCE_AGENDAS_MAX,
  buildPacket,
  retrieve,
  WORLD_RUMORS_MAX,
  type AcquaintanceAgendaNote,
  type LivingWorldReviewBg,
  type PacketInput,
  type WorldRumorNote,
} from '../../src/core/runtime/context';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const demoPackText = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');

function mockPort(replies: unknown[]): ModelPort & { seen: number; lastMessages: unknown } {
  const p: any = {
    seen: 0,
    lastMessages: null,
    async runTask(_task: string, messages: unknown) {
      p.seen++;
      p.lastMessages = messages;
      return JSON.stringify(replies.shift() ?? {});
    },
    async generateDraft() {
      return '';
    },
  };
  return p;
}

const silentPulse = {
  op: 'spawn',
  id: 'pulse-smuggling-1',
  stage: 'brewing',
  topic_label: '码头暗线走私',
  entity_ids: ['mira'],
  place_ids: ['harbor'],
  secret_truth: '两股势力正借夜航悄悄转移违禁货箱，尚无任何街头异动。',
  circle_scoped: {
    medium: '商会暗号',
    headline: '夜航舱单对不上数',
    summary: '几名熟门熟路的船行管事私下议论，近两夜靠岸的货箱比登记多了三成。',
    access: {
      org_ids: ['merchants-guild'],
      place_ids: ['harbor'],
      contact_ids: ['mira'],
      role_keywords: ['码头管事'],
    },
    anonymous: false,
    unverified: true,
  },
  public_open: null,
  expires_time: { day: 5, minute: 1200 },
};

const publicPulse = {
  op: 'advance',
  id: 'pulse-curfew-2',
  stage: 'escalating',
  topic_label: '北城门宵禁加严',
  entity_ids: ['watch-captain'],
  place_ids: ['north-gate'],
  secret_truth: '城防营借追查失窃印信之名顺势清查北城反对派。',
  circle_scoped: null,
  public_open: {
    medium: '城门告示',
    public_basis: '北城门贴出加盖公印的宵禁布告，且巡逻队已当街架设路障',
    headline: '北城门自今晚起提前落锁盘查',
    summary: '城门口新贴告示称今夜亥时起实行路障盘查，过往商旅须持通行文书。',
    scheduled_time: { day: 2, minute: 1260 },
    anonymous: false,
    unverified: false,
  },
  expires_time: { day: 4, minute: 480 },
};

const sampleAgenda = {
  entity_id: 'mira',
  goal: '核实旧账册下落',
  progress: '刚从东市旧书铺打听到原书商已经搬离',
  next_move: '明早去港口档案室查当年寄放记录',
  expected_beat: '可能会在港口附近与熟悉旧账的人碰面',
  public_summary: '近日常在旧书铺和茶肆一带四处打听陈年旧闻',
  private_plan: '怀疑旧账册里藏着当年陷害她师父的真名，绝不向生人提起',
  location_id: 'harbor',
};

const covertAgenda = {
  entity_id: 'courier',
  goal: '秘密联络北城线人',
  progress: '已将密信藏在废弃灯塔石缝中等待回信',
  next_move: '子夜前折返灯塔取回暗号',
  expected_beat: '若无意外将在明晨前拿到接头地点',
  public_summary: null,
  private_plan: '避开城防巡逻，绝不让任何熟人察觉自己在查失窃印信',
  location_id: null,
};

async function makePacketArgs(): Promise<PacketInput> {
  const x = makeEngine();
  await x.engine.bind(demoPackText, { mode: 'new', startTick: tick(1, 8) });
  await x.engine.reconcile('test');
  const index = x.engine.current!.index;
  const retrieval = retrieve(index, {
    refs: [],
    claims: [],
    sceneEntityIds: ['mira'],
    causalSeedEntityIds: [],
    freeText: [],
    checkpointTick: tick(1, 8),
  });
  return {
    pack: x.engine.pack(),
    index,
    retrieval,
    checkpointTick: tick(1, 8),
    origin: null,
    sceneLabel: 'Morning at the square.',
    playerScope: ['I look around the square.'],
    plan: null,
    forced: false,
    stagedNotes: [],
    opportunities: [],
    budgetChars: 30000,
    horizon: 4320,
  };
}

describe('M18 living_world schema, normalization & model registration', () => {
  it('registers pulses and agendas in RECORD_LISTS', () => {
    expect(RECORD_LISTS.has('pulses')).toBe(true);
    expect(RECORD_LISTS.has('agendas')).toBe(true);
  });

  it('validates public_open: null, valid public_open with public_basis, and catchup output', () => {
    expect(V.living_world({ pulses: [silentPulse, publicPulse], agendas: [sampleAgenda, covertAgenda] })).toBe(true);
    expect(V.living_world({ pulses: [], agendas: [covertAgenda] })).toBe(true);
  });

  it('rejects public_open missing public_basis or with empty public_basis', () => {
    const missingBasis = {
      ...publicPulse,
      public_open: {
        medium: '街谈巷议',
        headline: '某人暗中密谋交易',
        summary: '城里有人说地下正在进行秘密交易。',
        scheduled_time: null,
      },
    };
    expect(V.living_world({ pulses: [missingBasis], agendas: [] })).toBe(false);

    const emptyBasis = {
      ...publicPulse,
      public_open: {
        ...publicPulse.public_open,
        public_basis: '',
      },
    };
    expect(V.living_world({ pulses: [emptyBasis], agendas: [] })).toBe(false);
  });

  it('callStructured accepts valid living_world output, tags TASK_TAG, and neutralizes public_open missing public_basis to null', async () => {
    const okPort = mockPort([{ pulses: [silentPulse, publicPulse], agendas: [sampleAgenda] }]);
    const okOut = await callStructured<any>(okPort, 'living_world', PROMPTS.living_world, {
      time: { from_label: 'D1 08:00', to_label: 'D2 08:00' },
      mode: 'tick',
      world: { title: 'Demo', language: 'zh', flavor_cues: ['城门告示', '商会暗号'] },
    });
    expect(okPort.seen).toBe(1);
    expect((okPort.lastMessages as any[])[0].content).toContain(TASK_TAG('living_world'));
    expect(okOut.pulses).toHaveLength(2);
    expect(okOut.pulses[0].public_open).toBeNull();
    expect(okOut.pulses[1].public_open.public_basis).toBe(publicPulse.public_open.public_basis);

    // Missing public_basis on public_open -> dropBadItems neutralizes public_open to null while preserving secret_truth & circle_scoped
    const noBasisPulse = {
      ...silentPulse,
      public_open: {
        medium: '茶馆风声',
        headline: '街头传言',
        summary: '没有任何公开依据的传言。',
        scheduled_time: null,
      },
    };
    const p2 = mockPort([{ pulses: [noBasisPulse], agendas: [sampleAgenda] }]);
    const out2 = await callStructured<any>(p2, 'living_world', PROMPTS.living_world, {});
    expect(p2.seen).toBe(1);
    expect(out2.pulses).toHaveLength(1);
    expect(out2.pulses[0].public_open).toBeNull();
    expect(out2.pulses[0].secret_truth).toBe(silentPulse.secret_truth);
    expect(out2.pulses[0].circle_scoped?.headline).toBe(silentPulse.circle_scoped.headline);
  });

  it('drops a single malformed pulse or agenda item instead of failing the whole batch, and normalizes catchup defaults', async () => {
    const p = mockPort([{
      pulses: [
        { op: 'spawn', id: '', stage: 'brewing', topic_label: '坏条目', entity_ids: [], place_ids: [], secret_truth: '', circle_scoped: null, public_open: null, expires_time: null },
        silentPulse,
        { op: 'not_a_real_op', id: 'bad-op', stage: 'brewing', topic_label: '错误操作', entity_ids: [], place_ids: [], secret_truth: '真相', circle_scoped: null, public_open: null, expires_time: null },
      ],
      agendas: [
        { entity_id: '', goal: 'x', progress: 'x', next_move: 'x', expected_beat: 'x', public_summary: null, private_plan: 'x', location_id: null },
        sampleAgenda,
      ],
    }]);
    const out = await callStructured<any>(p, 'living_world', PROMPTS.living_world, {});
    expect(p.seen).toBe(1);
    expect(out.pulses.map((x: any) => x.id)).toEqual(['pulse-smuggling-1']);
    expect(out.agendas.map((x: any) => x.entity_id)).toEqual(['mira']);

    // catchup reply omitting pulses + minute >= 1440 rollover
    const catchupPort = mockPort([{
      agendas: [covertAgenda],
    }]);
    const catchupOut = await callStructured<any>(catchupPort, 'living_world', PROMPTS.living_world, {});
    expect(catchupPort.seen).toBe(1);
    expect(catchupOut.pulses).toEqual([]);
    expect(catchupOut.agendas).toHaveLength(1);
    expect(catchupOut.agendas[0].public_summary).toBeNull();

    // minute rollover on scheduled_time
    const rollPort = mockPort([{
      pulses: [{ ...publicPulse, public_open: { ...publicPulse.public_open, scheduled_time: { day: 2, minute: 1500 } } }],
      agendas: [],
    }]);
    const rollOut = await callStructured<any>(rollPort, 'living_world', PROMPTS.living_world, {});
    expect(rollOut.pulses[0].public_open.scheduled_time).toEqual({ day: 3, minute: 60 });
  });

  it('orders living_world inputs for prompt caching (stable world/guards first, changing mode/time last)', () => {
    const input = {
      time: { from_label: 'D1 08:00', to_label: 'D2 08:00' },
      mode: 'tick',
      recent_player_ripples: ['r1'],
      active_pulses: [],
      identity_secrecy_guard: [{ a: 'x', b: 'y', mode: 'same_body', secrecy: 'secret' }],
      blocked_topics: ['blocked-1'],
      unavailable_entities: ['dead-1'],
      hard_register: [{ id: 'h1' }],
      world: { title: 'Demo', language: 'zh', flavor_cues: ['告示'] },
      active_acquaintances: [],
    };
    const orderedKeys = Object.keys(cacheOrdered(input) as Record<string, unknown>);
    expect(orderedKeys.indexOf('world')).toBeLessThan(orderedKeys.indexOf('hard_register'));
    expect(orderedKeys.indexOf('hard_register')).toBeLessThan(orderedKeys.indexOf('unavailable_entities'));
    expect(orderedKeys.indexOf('identity_secrecy_guard')).toBeLessThan(orderedKeys.indexOf('active_pulses'));
    expect(orderedKeys.indexOf('recent_player_ripples')).toBeLessThan(orderedKeys.indexOf('mode'));
    expect(orderedKeys.indexOf('mode')).toBeLessThan(orderedKeys.indexOf('time'));

    const m1 = taskMessages('living_world', PROMPTS.living_world, { ...input, mode: 'tick', time: { to_label: 'D2 08:00' } })[1].content;
    const m2 = taskMessages('living_world', PROMPTS.living_world, { ...input, mode: 'catchup', time: { to_label: 'D2 14:00' } })[1].content;
    let shared = 0;
    while (shared < m1.length && m1[shared] === m2[shared]) shared++;
    expect(m1.slice(0, shared)).toContain('"identity_secrecy_guard"');
    expect(m1.slice(0, shared)).toContain('"blocked_topics"');
  });
});

describe('M18 PROMPTS.living_world contract', () => {
  it('includes annotated enums, both modes, genre-agnostic media rule, 3-layer separation & public_basis double-lock, and hard prohibitions without hardcoded franchises', () => {
    const p = PROMPTS.living_world;
    expect(p).toContain('"op":"advance|spawn|resolve|expire"');
    expect(p).toContain('"stage":"brewing|foreshadowed|escalating|resolved|archived"');
    expect(p).toContain('"public_basis"');
    expect(p).toContain('mode="tick"');
    expect(p).toContain('mode="catchup"');
    expect(p).toContain('"pulses": []');
    expect(p).toContain('world.flavor_cues');
    expect(p).toContain('secret_truth');
    expect(p).toContain('circle_scoped');
    expect(p).toContain('public_open');
    expect(p).toMatch(/public_open.*null/i);
    expect(p).toContain('public_basis');
    expect(p).toContain('hard_register');
    expect(p).toContain('unavailable_entities');
    expect(p).toContain('blocked_topics');
    expect(p).toContain('avoidedScopes');
    expect(p).toContain('identity_secrecy_guard');
    expect(p).toContain('mindClusterOf');
    expect(p).toContain('same_body');
    expect(p).toContain('public_summary');
    expect(p).toContain('private_plan');
    // Zero hardcoded franchise names
    expect(p).not.toMatch(/Academy City|Hogwarts|Night City|Gotham|Konoha|Toaru|Cyberpunk|学园都市|霍格沃茨|木叶|哥谭|夜之城/i);
  });

  it('enforces Living World polish prompt rules (Items #2, #3, #4, #8): de-protagonize, no recap/quest-giving, contact_ids vs org_ids memo rule, followed protection, and modern media examples', () => {
    const p = PROMPTS.living_world;
    // Item #2: De-protagonize + ban recapping current scene or disguised quest-giving
    expect(p).toMatch(/independent world currents/i);
    expect(p).toMatch(/at most 1 indirect/i);
    expect(p).toMatch(/FORBID recapping.*ongoing scene.*private agreements/i);
    expect(p).toMatch(/quest-giving/i);
    expect(p).toMatch(/mysterious guest|outsider|newcomer/i);

    // Item #3: contact_ids word-of-mouth only; org-internal memos/files MUST require org_ids
    expect(p).toMatch(/contact_ids.*word-of-mouth/i);
    expect(p).toMatch(/org-internal memos.*MUST require org_ids/i);

    // Item #4: Realistic expires_time & protect followed pulses from premature expire / hijack
    expect(p).toMatch(/expires_time.*2–7 days|expires_time.*2-7 days/i);
    expect(p).toMatch(/followed=true/i);
    expect(p).toMatch(/FORBID arbitrarily expiring/i);
    expect(p).toMatch(/hijack or resolve/i);

    // Item #8: Expanded genre-agnostic media examples including modern urban / workplace / campus
    expect(p).toContain('company memo');
    expect(p).toContain('industry news');
    expect(p).toContain('campus forum');
    expect(p).toContain('neighborhood notice');
  });
});

describe('M18 buildPacket context injection & review anti-unsupported guard', () => {
  it('produces 100% byte-identical packets when all 3 new optional fields are omitted or empty', async () => {
    const base = await makePacketArgs();

    const pOmitted = buildPacket(base);
    const pUndefined = buildPacket({
      ...base,
      worldRumors: undefined,
      acquaintanceAgendas: undefined,
      livingWorldBackground: undefined,
    });
    const pEmpty = buildPacket({
      ...base,
      worldRumors: [],
      acquaintanceAgendas: [],
      livingWorldBackground: { rumors: [], agendas: [] },
    });
    expect(pUndefined).toEqual(pOmitted);
    expect(pEmpty).toEqual(pOmitted);

    const revOmitted = buildPacket({ ...base, review: true });
    const revNull = buildPacket({
      ...base,
      review: true,
      worldRumors: [],
      acquaintanceAgendas: [],
      livingWorldBackground: null,
    });
    const revEmpty = buildPacket({
      ...base,
      review: true,
      livingWorldBackground: { rumors: [], agendas: [] },
    });
    expect(revNull).toEqual(revOmitted);
    expect(revEmpty).toEqual(revOmitted);
  });

  it('injects WORLD RUMORS into optional[] with non-box framing, [FOLLOWED] tag, accessLabel, and cap 2', async () => {
    const base = await makePacketArgs();
    const rumors: WorldRumorNote[] = [
      {
        pulseId: 'p1',
        medium: '城门告示',
        headline: '北城门提前宵禁',
        summary: '今夜亥时起实行路障盘查。',
        stage: 'escalating',
        followed: true,
        scheduledLabel: 'D2 21:00',
      },
      {
        pulseId: 'p2',
        medium: '商会暗号',
        headline: '夜航货箱数目异常',
        summary: '码头管事私下传言近两夜多出三成无名货箱。',
        stage: 'foreshadowed',
        accessLabel: '通过所属组织「商会」',
      },
      {
        pulseId: 'p3',
        medium: '茶馆闲谈',
        headline: '第三条应被截断的风闻',
        summary: '超出上限 2 条，不应出现在上下文中。',
        stage: 'brewing',
      },
    ];

    const baseline = buildPacket(base);
    const pkt = buildPacket({ ...base, worldRumors: rumors });
    expect(WORLD_RUMORS_MAX).toBe(2);
    expect(pkt.required).toBe(baseline.required);
    expect(pkt.optional).toBeGreaterThan(baseline.optional);
    expect(pkt.text).toContain('WORLD RUMORS — OPTIONAL ATMOSPHERE');
    expect(pkt.text).toMatch(/optional atmosphere only/i);
    expect(pkt.text).toMatch(/NEVER output formatted news boxes/i);
    expect(pkt.text).toMatch(/NEVER force the player into quests/i);
    expect(pkt.text).toContain('[FOLLOWED] [城门告示] 北城门提前宵禁 (escalating; D2 21:00): 今夜亥时起实行路障盘查。');
    expect(pkt.text).toContain('[商会暗号] 夜航货箱数目异常 (foreshadowed) — via 通过所属组织「商会」:');
    // Cap 2 enforced
    expect(pkt.text).not.toContain('第三条应被截断的风闻');
    // Internal pulseId never leaked into GM prose context
    expect(pkt.text).not.toContain('p1');

    // Suppressed in NSFW privateScene mode (defense-in-depth)
    const nsfwPkt = buildPacket({ ...base, privateScene: 'PRIVATE SCENE', worldRumors: rumors });
    expect(nsfwPkt.text).not.toContain('WORLD RUMORS — OPTIONAL ATMOSPHERE');
    expect(nsfwPkt.text).not.toContain('北城门提前宵禁');
  });

  it('injects ACQUAINTANCE OFFSCREEN CONTINUITY into optional[] with cap 3 and anti-omniscient-exposition guard', async () => {
    const base = await makePacketArgs();
    const agendas: AcquaintanceAgendaNote[] = [
      {
        entityId: 'mira',
        name: 'Mira',
        progress: '刚查到旧账册曾寄放在东市书铺',
        publicSummary: '近来常在旧书铺一带打听旧闻',
        privatePlan: '怀疑师父当年被同门出卖，打算独自查证',
        caughtUp: true,
      },
      {
        entityId: 'courier',
        name: 'Courier',
        progress: '在灯塔留下了暗记',
        publicSummary: null,
        privatePlan: '子夜前折返取回线人回信',
      },
      {
        entityId: 'npc3',
        name: 'Third Ally',
        progress: '在码头修补渔船',
        publicSummary: '忙于修船',
      },
      {
        entityId: 'npc4',
        name: 'Fourth Overflow',
        progress: '第四人不应被注入',
        publicSummary: '溢出条目',
      },
    ];

    const baseline = buildPacket(base);
    const pkt = buildPacket({ ...base, acquaintanceAgendas: agendas });
    expect(ACQUAINTANCE_AGENDAS_MAX).toBe(3);
    expect(pkt.required).toBe(baseline.required);
    expect(pkt.optional).toBeGreaterThan(baseline.optional);
    expect(pkt.text).toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');
    expect(pkt.text).toContain('NEVER narrate as omniscient exposition');
    expect(pkt.text).toContain('Mira [mira] [caught up offscreen]');
    expect(pkt.text).toContain('近来常在旧书铺一带打听旧闻');
    expect(pkt.text).toContain('怀疑师父当年被同门出卖，打算独自查证');
    expect(pkt.text).toContain('Courier [courier]');
    expect(pkt.text).not.toContain('publicly known: null');
    expect(pkt.text).toContain('Third Ally [npc3]');
    // Cap 3 enforced
    expect(pkt.text).not.toContain('Fourth Overflow');
    expect(pkt.text).not.toContain('第四人不应被注入');

    // Suppressed in NSFW privateScene mode (defense-in-depth)
    const nsfwPkt = buildPacket({ ...base, privateScene: 'PRIVATE SCENE', acquaintanceAgendas: agendas });
    expect(nsfwPkt.text).not.toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');
    expect(nsfwPkt.text).not.toContain('怀疑师父当年被同门出卖');
  });

  it('includes BACKGROUND ALREADY INJECTED INTO THIS TURN when review=true while stripping optional GM sections and never leaking secret_truth or privatePlan', async () => {
    const base = await makePacketArgs();
    const bgWithSmuggledSecrets = {
      rumors: [
        {
          medium: '城门告示',
          headline: '北城门提前宵禁',
          summary: '城门口新贴告示实行路障盘查。',
          secret_truth: 'SECRET_TRUTH_MUST_NEVER_LEAK',
        } as any,
      ],
      agendas: [
        {
          name: 'Mira',
          progress: '刚查到旧账册曾寄放在东市书铺',
          publicSummary: '近来常在旧书铺一带打听旧闻',
          privatePlan: 'PRIVATE_PLAN_MUST_NEVER_LEAK',
          secret_truth: 'ANOTHER_SECRET_NEVER_LEAK',
        } as any,
      ],
    } as LivingWorldReviewBg;

    const reviewPkt = buildPacket({
      ...base,
      review: true,
      worldRumors: [
        {
          pulseId: 'p1',
          medium: '城门告示',
          headline: '北城门提前宵禁',
          summary: '城门口新贴告示实行路障盘查。',
          stage: 'escalating',
          followed: true,
        },
      ],
      acquaintanceAgendas: [
        {
          entityId: 'mira',
          name: 'Mira',
          progress: '刚查到旧账册曾寄放在东市书铺',
          publicSummary: '近来常在旧书铺一带打听旧闻',
          privatePlan: 'GM_ONLY_PRIVATE_PLAN_NEVER_IN_REVIEW',
        },
      ],
      livingWorldBackground: bgWithSmuggledSecrets,
    });

    // Optional GM blocks stripped
    expect(reviewPkt.optional).toBe(0);
    expect(reviewPkt.text).not.toContain('WORLD RUMORS — OPTIONAL ATMOSPHERE');
    expect(reviewPkt.text).not.toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');
    expect(reviewPkt.text).not.toContain('GM_ONLY_PRIVATE_PLAN_NEVER_IN_REVIEW');

    // Review background present in required[]
    expect(reviewPkt.text).toContain('BACKGROUND ALREADY INJECTED INTO THIS TURN (DO NOT FLAG AS UNSUPPORTED');
    expect(reviewPkt.text).toContain('[rumor / 城门告示] 北城门提前宵禁: 城门口新贴告示实行路障盘查。');
    expect(reviewPkt.text).toContain('[acquaintance continuity] Mira: 刚查到旧账册曾寄放在东市书铺 | known: 近来常在旧书铺一带打听旧闻');

    // Zero secret_truth or privatePlan leaks
    expect(reviewPkt.text).not.toContain('SECRET_TRUTH_MUST_NEVER_LEAK');
    expect(reviewPkt.text).not.toContain('PRIVATE_PLAN_MUST_NEVER_LEAK');
    expect(reviewPkt.text).not.toContain('ANOTHER_SECRET_NEVER_LEAK');

    // Non-review packet ignores livingWorldBackground
    const draftWithBgOnly = buildPacket({ ...base, review: false, livingWorldBackground: bgWithSmuggledSecrets });
    expect(draftWithBgOnly.text).not.toContain('BACKGROUND ALREADY INJECTED INTO THIS TURN');
  });
});
