import { describe, expect, it } from 'vitest';
import { validatePack, type LoadedPack } from '../../src/core/domain/pack';
import { applyRecord, emptyState, reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { runGate, type EvalOutput, type GateInput } from '../../src/core/runtime/gate';
import { buildPacket, identityLinksSection, mindsSection, type Retrieval } from '../../src/core/runtime/context';
import { GM_INTEGRATION_RULES, PROMPTS } from '../../src/core/runtime/prompts';
import { adjudicateInterval } from '../../src/core/runtime/adjudicator';
import { playerContextHash } from '../../src/core/runtime/integration';
import { selectMindPlanTargets } from '../../src/core/runtime/engine';
import { DEFAULT_PLAYER_VOICE } from '../../src/core/runtime/voice';
import { fightFromMessage, judgeFight, knowsNode, statesSection } from '../../src/core/combat';
import { gateHostility, grudgesNow, hostileDue } from '../../src/core/hostility';
import { EVAL_HOSTILITY } from '../../src/core/hostility/prompts';
import type { CanonPack, LedgerRecord, MindProfile, Occurrence, PackIdentityLink, RuntimeEntity } from '../../src/core/domain/types';
import type { PlayerProfile } from '../../src/core/runtime/types';
import type { ModelPort } from '../../src/core/runtime/model';
import { demoRaw, ordinary, T } from './helpers';
import { makeEngine } from './fake';

function buildPack(
  extraPeople: {
    id: string;
    name: string;
    aliases?: string[];
    mind?: MindProfile;
    secretAbility?: { id: string; name: string };
  }[] = [],
  links?: PackIdentityLink[],
): LoadedPack {
  const raw = demoRaw() as CanonPack;
  for (const p of extraPeople) {
    if (raw.entities.some((e) => e.id === p.id)) continue;
    raw.entities.push({
      id: p.id,
      name: p.name,
      aliases: p.aliases || [],
      kind: 'person',
      static_description: `${p.name} description`,
      source_refs: ['example-source'],
      aspects: {
        combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }],
        ...(p.mind ? { mind: p.mind } : {}),
        ...(p.secretAbility
          ? {
              abilities: [
                {
                  id: p.secretAbility.id,
                  name: p.secretAbility.name,
                  gist: 'Secret technique',
                  text: 'A concealed ability.',
                  parts: [{ part: 'effect', text: 'Hidden strike', visibility: { mode: 'secret', knower_ids: [p.id] } }],
                  visibility: { mode: 'secret', knower_ids: [p.id] },
                  source_refs: ['example-source'],
                },
              ],
            }
          : {}),
      },
    });
  }
  ordinary(raw);
  if (links?.length) raw.identity_links = links;
  const res = validatePack(raw);
  if (!res.ok || !res.loaded) throw new Error('invalid pack: ' + JSON.stringify(res.errors));
  return res.loaded;
}

function makeRec(seq: number, overrides: Partial<LedgerRecord> = {}): LedgerRecord {
  return {
    recordId: `rec_${seq}`,
    commitId: `c_${seq}`,
    branchId: 'main',
    sequence: seq,
    kind: 'world_event',
    storyTime: { lo: T(0, 10, seq), hi: T(0, 10, seq), precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: `record ${seq}`,
    evidenceKind: 'direct',
    ...overrides,
  };
}

function emptyRetrieval(entityIds: string[] = [], sceneIds: string[] = []): Retrieval {
  const entities = new Map<string, Set<'scene' | 'mentioned' | 'causal'>>();
  for (const id of entityIds) entities.set(id, new Set<'scene' | 'mentioned' | 'causal'>(['mentioned']));
  for (const id of sceneIds) {
    const s = entities.get(id) || new Set<'scene' | 'mentioned' | 'causal'>();
    s.add('scene');
    entities.set(id, s);
  }
  return { entities, occurrences: new Map(), canonEvents: new Set(), entries: [], claims: [], ambiguous: [] };
}

function baseEval(overrides: Partial<EvalOutput> = {}): EvalOutput {
  return {
    decision: 'retain',
    scene_end: { lo: { day: 0, minute: 610 }, hi: { day: 0, minute: 615 }, precision: 'minute' },
    flashback: false,
    claim_checks: [],
    transitions: [],
    occurrences: [],
    state_claims: [],
    player_actions: [],
    violations: [],
    hard_checks: [],
    scene_entities: [],
    present: [],
    ...overrides,
  };
}

function runGateWith(
  pack: LoadedPack,
  records: LedgerRecord[],
  text: string,
  ev: EvalOutput,
  extra: Partial<GateInput> = {},
) {
  const state = reduce(pack, records);
  state.clock = { lo: T(0, 10, 0), hi: T(0, 10, 0), precision: 'minute' };
  const index = new WorldIndex(pack, state);
  return runGate({
    pack,
    index,
    text,
    userText: extra.userText ?? '我观察周围的情况。',
    userSource: { messageId: 'u1', contentHash: 'h1' },
    evaluation: ev,
    retrieval: emptyRetrieval(),
    claims: [],
    plan: null,
    clockTick: T(0, 10, 0),
    stagedHard: new Map(),
    voice: DEFAULT_PLAYER_VOICE,
    mode: 'draft',
    forced: false,
    ...extra,
  });
}

describe('M15 gate.ts: same_body hard gate, anti-false-positives, dynamic reveal/create, NameBinding & agency', () => {
  const pack = buildPack(
    [
      { id: 'lin', name: '林岚', aliases: ['岚'] },
      { id: 'shadow', name: '影刃', aliases: ['暗影剑客'] },
      { id: 'clone', name: '灵身甲', aliases: [] },
      { id: 'witness', name: '周明', aliases: [] },
      { id: 'player-alt', name: '夜枭', aliases: [] },
    ],
    [
      { people: ['lin', 'shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [], note: 'Night disguise' },
      { people: ['shadow', 'clone'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [], note: 'Telepathic body' },
    ],
  );
  const playerId = 'rt.player.hero.001';
  const playerSeed = makeRec(1, {
    kind: 'persona_seed',
    runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'The player' }],
    identityLinks: [{ a: playerId, b: 'player-alt', mode: 'same_body', secrecy: 'secret', quote: 'player guise', source: 'persona' }],
  });

  it('Check 1: blocks same_body pair in present (draft), warns in retained, catches player alter-ego, strips remote-only', () => {
    // 1a. Draft mode blocks lin + shadow in present
    const resBlock = runGateWith(
      pack,
      [playerSeed],
      '林岚和影刃同时站在港口的路灯下。',
      baseEval({ present: ['lin', 'shadow'] }),
      { playerId },
    );
    expect(resBlock.violations.some((v) => v.includes('same_body'))).toBe(true);

    // 1b. Retained mode emits warning only (never blocks historical transcript)
    const resRetained = runGateWith(
      pack,
      [playerSeed],
      '林岚和影刃同时站在港口的路灯下。',
      baseEval({ present: ['lin', 'shadow'] }),
      { playerId, mode: 'retained' },
    );
    expect(resRetained.violations).toEqual([]);
    expect(resRetained.warnings.some((w) => w.includes('same_body'))).toBe(true);

    // 1c. Player same_body alter-ego erroneously listed in present alongside player -> blocked!
    const resPlayerAlt = runGateWith(
      pack,
      [playerSeed],
      '陆尘抬头看见夜枭站在自己面前。',
      baseEval({ present: ['player-alt'] }),
      { playerId },
    );
    expect(resPlayerAlt.violations.some((v) => v.includes('same_body'))).toBe(true);

    // 1d. Illusion/hologram/impostor cue near them downgrades to warning only
    const resIllusion = runGateWith(
      pack,
      [playerSeed],
      '林岚站在窗边，院子里那道影刃的身影其实只是全息投影幻象。',
      baseEval({ present: ['lin', 'shadow'] }),
      { playerId },
    );
    expect(resIllusion.violations).toEqual([]);
    expect(resIllusion.warnings.some((w) => w.includes('same_body'))).toBe(true);

    // 1e. Remote-only entity (only appearing in direct_message) is stripped from present with warning -> no false block!
    const resRemote = runGateWith(
      pack,
      [playerSeed],
      '林岚坐在桌前喝茶，手机突然收到影刃发来的定时私信。',
      baseEval({
        present: ['lin', 'shadow'],
        occurrences: [
          {
            ref: 'o1', title: '林岚喝茶', account: '林岚在桌前喝茶。',
            actors: ['lin'], affected: [], locations: [], quote: '林岚坐在桌前喝茶',
            channel: 'in_person', visibility: 'public',
          },
          {
            ref: 'o2', title: '定时私信', account: '影刃的定时私信到达。',
            actors: ['shadow'], affected: [playerId], locations: [], quote: '收到影刃发来的定时私信',
            channel: 'direct_message', visibility: 'restricted', knowers: [playerId],
          },
        ],
      }),
      { playerId },
    );
    expect(resRemote.violations).toEqual([]);
    expect(resRemote.present).toEqual(['lin']);
    expect(resRemote.warnings.some((w) => w.includes('remote channel'))).toBe(true);
  });

  it('Check 2 & anti-false-positives: inspects ONLY in_person o.actors; ignores affected/dialogue/scene_entities/flashback; exempts guise-switch & reveal; allows linked_mind', () => {
    // 2a. Dialogue mention / affected / scene_entities -> 0 violations
    const resDialogue = runGateWith(
      pack,
      [playerSeed],
      '林岚笑着提起昨天码头上关于影刃的传闻。',
      baseEval({
        present: ['lin'],
        scene_entities: ['lin', 'shadow'],
        occurrences: [
          {
            ref: 'o1', title: '谈起影刃', account: '林岚提到影刃的传闻。',
            actors: ['lin'], affected: ['shadow'], locations: [], quote: '林岚笑着提起昨天码头上关于影刃的传闻',
            channel: 'in_person', visibility: 'public',
          },
        ],
      }),
      { playerId },
    );
    expect(resDialogue.violations).toEqual([]);

    // 2b. Flashback -> 0 violations
    const resFlashback = runGateWith(
      pack,
      [playerSeed],
      '回忆中林岚和影刃的画面重叠在一起。',
      baseEval({
        flashback: true,
        present: ['lin', 'shadow'],
        occurrences: [
          {
            ref: 'o1', title: '错觉回忆', account: '回忆中林岚与影刃出现。',
            actors: ['lin', 'shadow'], quote: '回忆中林岚和影刃的画面重叠在一起',
            channel: 'in_person', visibility: 'public',
          },
        ],
      }),
      { playerId },
    );
    expect(resFlashback.violations).toEqual([]);

    // 2c. Single in_person occurrence with both in o.actors and NO guise-switch/reveal -> BLOCKING VIOLATION
    const resOccBlock = runGateWith(
      pack,
      [playerSeed],
      '林岚和影刃面对面交谈着港口的事。',
      baseEval({
        present: ['lin'],
        occurrences: [
          {
            ref: 'o1', title: '面对面交谈', account: '林岚与影刃面对面商量。',
            actors: ['lin', 'shadow'], quote: '林岚和影刃面对面交谈着港口的事',
            channel: 'in_person', visibility: 'public',
          },
        ],
      }),
      { playerId },
    );
    expect(resOccBlock.violations.some((v) => v.includes('face-to-face'))).toBe(true);

    // 2d. Guise-switch/unmasking cue in o.title/account/quote -> exempt (warning only)
    const resUnmask = runGateWith(
      pack,
      [playerSeed],
      '影刃在巷尾摘下面具，露出了林岚原本的容貌。',
      baseEval({
        present: ['lin'],
        occurrences: [
          {
            ref: 'o1', title: '摘下面具', account: '影刃摘下面具现出林岚的真身。',
            actors: ['shadow', 'lin'], quote: '影刃在巷尾摘下面具，露出了林岚原本的容貌',
            channel: 'in_person', visibility: 'restricted', knowers: [playerId],
          },
        ],
      }),
      { playerId },
    );
    expect(resUnmask.violations).toEqual([]);
    expect(resUnmask.warnings.some((w) => w.includes('same_body'))).toBe(true);

    // 2e. linked_mind pair co-present in present, o.actors, and fight -> ALLOWED (0 violations)
    const resLinked = runGateWith(
      pack,
      [playerSeed],
      '影刃与灵身甲并肩站在屋檐上，联手向陆尘发起进攻。',
      baseEval({
        present: ['shadow', 'clone'],
        occurrences: [
          {
            ref: 'o1', title: '联手迎敌', account: '影刃与灵身甲同时出手。',
            actors: ['shadow', 'clone'], quote: '影刃与灵身甲并肩站在屋檐上',
            channel: 'in_person', visibility: 'public',
          },
        ],
        fight: { starts: true, participants: [playerId, 'shadow', 'clone'], resolved_unruled: false, quote: '联手向陆尘发起进攻' },
      }),
      { playerId, combat: { ruled: false, fighters: [] } },
    );
    expect(resLinked.violations).toEqual([]);
    expect(resLinked.records.some((r) => r.fight?.ongoing && r.fight.participants.includes('shadow') && r.fight.participants.includes('clone'))).toBe(true);
  });

  it('Check 3: rejects newly started fight with two same_body peers (draft: blocking + fight removed; retained: warning)', () => {
    const resFightBlock = runGateWith(
      pack,
      [playerSeed],
      '林岚和影刃同时冲向陆尘，战斗一触即发。',
      baseEval({
        present: ['lin'],
        fight: { starts: true, participants: [playerId, 'lin', 'shadow'], resolved_unruled: false, quote: '战斗一触即发' },
      }),
      { playerId, combat: { ruled: false, fighters: [] } },
    );
    expect(resFightBlock.violations.some((v) => v.includes('Fight participants') && v.includes('same_body'))).toBe(true);
    expect(resFightBlock.records.some((r) => r.fight?.ongoing)).toBe(false);
  });

  it('Dynamic identity_links reveal/create validation: accepts authoritative changes, blocks rumors/NPC bluffs/contradictions, downgrades private public reveals', () => {
    // Reveal: valid reveal adds witness, downgrades public -> restricted when only secret/restricted remote occs exist
    const resRevealRemote = runGateWith(
      pack,
      [playerSeed],
      '周明在加密群聊中确认影刃就是林岚。',
      baseEval({
        occurrences: [
          {
            ref: 'o1', title: '群聊揭秘', account: '周明得知影刃即林岚。',
            actors: ['witness'], affected: ['lin', 'shadow'], quote: '周明在加密群聊中确认影刃就是林岚',
            channel: 'group_channel', visibility: 'restricted', knowers: ['witness'],
          },
        ],
        identity_links: [
          { action: 'reveal', people: ['lin', 'shadow'], link_mode: null, secrecy: 'public', knowers: ['witness'], quote: '周明在加密群聊中确认影刃就是林岚' },
        ],
      }),
      { playerId },
    );
    const ilRec = resRevealRemote.records.find((r) => r.kind === 'identity_link');
    expect(ilRec).toBeDefined();
    expect(ilRec!.identityLinks![0]).toMatchObject({ a: 'lin', b: 'shadow', secrecy: 'restricted', addKnowers: ['witness'], source: 'play' });
    expect(resRevealRemote.warnings.some((w) => w.includes('downgraded public -> restricted'))).toBe(true);

    // Reveal from unverified rumor occurrence -> DROPPED with warning
    const resRumor = runGateWith(
      pack,
      [playerSeed],
      '匿名论坛热帖疯传影刃其实是林岚。',
      baseEval({
        occurrences: [
          {
            ref: 'o1', title: '匿名谣言', account: '论坛传言影刃是林岚。',
            actors: [], affected: ['lin', 'shadow'], quote: '匿名论坛热帖疯传影刃其实是林岚',
            channel: 'public_media', anonymous: true, unverified: true, visibility: 'public',
          },
        ],
        identity_links: [
          { action: 'reveal', people: ['lin', 'shadow'], link_mode: null, secrecy: 'public', knowers: [], quote: '影刃其实是林岚' },
        ],
      }),
      { playerId },
    );
    expect(resRumor.records.some((r) => r.kind === 'identity_link')).toBe(false);
    expect(resRumor.warnings.some((w) => w.includes('unverified'))).toBe(true);

    // Create from pure NPC dialogue bluff (spokenLine, not in userText) -> REJECTED
    const resBluff = runGateWith(
      pack,
      [playerSeed],
      '周明开玩笑道：「其实我和米拉是一个身体里的双胞胎！」',
      baseEval({
        identity_links: [
          { action: 'create', people: ['witness', 'mira'], link_mode: 'same_body', secrecy: 'secret', knowers: [], quote: '「其实我和米拉是一个身体里的双胞胎！」' },
        ],
      }),
      { playerId, userText: '我听着周明说话。' },
    );
    expect(resBluff.records.some((r) => r.kind === 'identity_link')).toBe(false);
    expect(resBluff.warnings.some((w) => w.includes('pure NPC dialogue'))).toBe(true);

    // Create linked_mind on existing same_body pair -> REJECTED
    const resContradict = runGateWith(
      pack,
      [playerSeed],
      '林岚和影刃竟然是两个分开的身体。',
      baseEval({
        identity_links: [
          { action: 'create', people: ['lin', 'shadow'], link_mode: 'linked_mind', secrecy: 'secret', knowers: [], quote: '林岚和影刃竟然是两个分开的身体' },
        ],
      }),
      { playerId },
    );
    expect(resContradict.records.some((r) => r.kind === 'identity_link')).toBe(false);
    expect(resContradict.warnings.some((w) => w.includes('same_body cluster'))).toBe(true);

    // Create authoritative new linked_mind link via narration -> ACCEPTED (never public without verified public occ)
    const resCreateOk = runGateWith(
      pack,
      [playerSeed],
      '周明启动了精神共鸣，与米拉共享了同一意识。',
      baseEval({
        identity_links: [
          { action: 'create', people: ['witness', 'mira'], link_mode: 'linked_mind', secrecy: 'public', knowers: [], quote: '周明启动了精神共鸣，与米拉共享了同一意识' },
        ],
      }),
      { playerId },
    );
    const created = resCreateOk.records.find((r) => r.kind === 'identity_link');
    expect(created?.identityLinks?.[0]).toMatchObject({ a: 'mira', b: 'witness', mode: 'linked_mind', secrecy: 'secret', source: 'play' });
  });

  it('NameBinding anti-pollution & player agency check across same_body peers', () => {
    // NameBinding attempting to bind alter-ego official name "影刃" onto civilian "lin" -> DROPPED!
    const resName = runGateWith(
      pack,
      [playerSeed],
      '林岚低头整理袖口。',
      baseEval({ present: ['lin'], scene_entities: ['lin'] }),
      {
        playerId,
        names: [
          { words: '影刃', id: 'lin', quote: '林岚低头整理袖口', source: 'reply' },
          { words: '穿风衣的青年', id: 'lin', quote: '林岚低头整理袖口', source: 'reply' },
        ],
      },
    );
    const namingRec = resName.records.find((r) => r.kind === 'naming');
    expect(namingRec?.names?.map((n) => n.words)).toEqual(['穿风衣的青年']);
    expect(resName.warnings.some((w) => w.includes('NameBinding "影刃"'))).toBe(true);

    // Reviewer agency complaint quoting player's same_body alter-ego ("夜枭") -> NOT dismissed!
    const resAgency = runGateWith(
      pack,
      [playerSeed],
      '夜枭冷笑一声，主动答应了神秘人的危险交易。',
      baseEval({
        violations: [
          {
            code: 'player_agency',
            quote: '夜枭冷笑一声，主动答应了神秘人的危险交易。',
            detail: '替玩家角色做出了重大决定',
            blocking: true,
          },
        ],
      }),
      { playerId, voice: { ...DEFAULT_PLAYER_VOICE, dialogue: false, decisions: false } },
    );
    expect(resAgency.violations.some((v) => v.includes('替玩家角色做出了重大决定'))).toBe(true);
  });
});

describe('M15 planMinds clustering, context.ts IDENTITY LINKS & physical carryover, adjudicator.ts & integration.ts', () => {
  const habitual: MindProfile = { deliberation: 'habitual', sharpness: 'sharp', approach: 'plans ahead' };
  const pack = buildPack(
    [
      { id: 'lin', name: '林岚', mind: habitual },
      { id: 'shadow', name: '影刃' }, // deliberately NO own MindProfile -> should inherit from lin!
      { id: 'clone', name: '灵身甲' },
      { id: 'npc2', name: '陈二', mind: habitual },
      { id: 'npc3', name: '王三', mind: habitual },
      { id: 'player-alt', name: '夜枭', mind: habitual },
    ],
    [
      { people: ['lin', 'shadow'], mode: 'same_body', secrecy: 'restricted', knower_ids: ['npc2'], note: 'Dual guise' },
      { people: ['shadow', 'clone'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ],
  );
  const playerId = 'rt.player.hero.001';
  const seed = makeRec(1, {
    kind: 'persona_seed',
    runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'The player' }],
    identityLinks: [{ a: playerId, b: 'player-alt', mode: 'same_body', secrecy: 'secret', quote: 'persona', source: 'persona' }],
  });

  it('selectMindPlanTargets clusters before slicing to MIND_PLAN_MAX, skips player cluster, inherits MindProfile, and annotates mindsSection', () => {
    const state = reduce(pack, [seed]);
    const index = new WorldIndex(pack, state);
    // shadow (no MindProfile), clone, npc2, npc3, player-alt are all in scene!
    const retrieval = emptyRetrieval([], ['shadow', 'clone', 'npc2', 'npc3', 'player-alt']);
    const targets = selectMindPlanTargets(index, retrieval, new Set(['shadow', 'npc2', 'npc3', 'player-alt']));

    // Player cluster (player-alt) MUST be skipped!
    expect(targets.some((t) => t.id === 'player-alt' || t.id === playerId)).toBe(false);
    // shadow + clone + lin occupy ONLY 1 slot (not 2!), leaving room for npc2 & npc3 (total 3 = MIND_PLAN_MAX)
    expect(targets).toHaveLength(3);
    const rep = targets.find((t) => t.cluster.includes('lin'))!;
    expect(rep.id).toBe('shadow'); // active & named rep
    expect(rep.mind.deliberation).toBe('habitual'); // inherited from lin!
    expect(rep.cluster.sort()).toEqual(['clone', 'lin', 'shadow']);

    const sec = mindsSection(index, targets.map((t) => t.id), {
      minds: [{ id: 'shadow', reads: [{ what: 'keep cover', surface: 'keep' }], wants: 'stay hidden', move: 'watch quietly' }],
    });
    expect(sec).toContain('shared mind with:');
    expect(sec).toContain('林岚 [lin]');
    expect(sec).toContain('灵身甲 [clone]');
  });

  it('context.ts buildPacket places IDENTITY LINKS & SECRECY right after RELATIONSHIPS (GM & Reviewer) with same_body carryover only', () => {
    const state = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'combat',
        statuses: [
          { entity: 'shadow', text: '左臂骨折', until: 'lasting', source: 'play' },
          { entity: 'clone', text: '右腿擦伤', until: 'lasting', source: 'play' },
        ],
      }),
      makeRec(3, {
        kind: 'relation',
        relations: [{ people: ['lin', 'npc2'], bond: '老同学', views: [], quote: 'q', source: 'play' }],
      }),
    ]);
    const index = new WorldIndex(pack, state);
    const retrieval = emptyRetrieval(['lin', 'npc2'], ['lin']);

    const packetGm = buildPacket({
      pack, index, retrieval, checkpointTick: T(0, 11), origin: null, horizon: 240,
      plan: null, stagedNotes: [], forced: false, opportunities: [], playerScope: ['我看着林岚和陈二'],
      sceneLabel: 'Harbor', budgetChars: 24000, present: ['lin', 'npc2'],
      perception: { player: playerId, open: false },
    });
    const packetReview = buildPacket({
      pack, index, retrieval, checkpointTick: T(0, 11), origin: null, horizon: 240,
      plan: null, stagedNotes: [], forced: false, opportunities: [], playerScope: ['我看着林岚和陈二'],
      sceneLabel: 'Harbor', budgetChars: 24000, present: ['lin', 'npc2'], review: true,
      perception: { player: playerId, open: false },
    });

    for (const pkt of [packetGm, packetReview]) {
      const relPos = pkt.text.indexOf('RELATIONSHIPS');
      const idPos = pkt.text.indexOf('IDENTITY LINKS & SECRECY');
      expect(relPos).toBeGreaterThan(-1);
      expect(idPos).toBeGreaterThan(relPos);
      expect(pkt.text).toContain('林岚 [lin] ↔ 影刃 [shadow] (same_body, restricted');
      expect(pkt.text).toContain('knowers: 陈二 [npc2]');
      expect(pkt.text).toContain('physical carryover from 影刃 [shadow] (same body): 左臂骨折');
      // linked_mind partner clone's injury MUST NOT carry over as same_body physical carryover
      expect(pkt.text).not.toContain('physical carryover from 灵身甲');
    }

    // Direct section test: cap 12 links
    const manySec = identityLinksSection(index, retrieval, ['lin'], playerId, T(0, 11));
    expect(manySec).toContain('陆尘');
    expect(manySec).toContain('夜枭');
  });

  it('adjudicator.ts expands kept companions with sameBodyPeers (NOT linked_mind)', async () => {
    const raw = demoRaw() as CanonPack;
    raw.entities.push(
      {
        id: 'mira-guise', name: '夜影米拉', aliases: [], kind: 'person',
        static_description: 'Same body as Mira', source_refs: ['example-source'],
        aspects: { combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }] },
      },
      {
        id: 'mira-avatar', name: '星灵米拉', aliases: [], kind: 'person',
        static_description: 'Linked mind body', source_refs: ['example-source'],
        aspects: { combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }] },
      },
    );
    raw.identity_links = [
      { people: ['mira', 'mira-guise'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      { people: ['mira', 'mira-avatar'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ];
    const tmpl = JSON.parse(JSON.stringify(raw.events.find((e) => e.classification === 'SOFT') || raw.events[0]));
    raw.events.push(
      {
        ...tmpl,
        id: 'ev-same-body', title: '夜影米拉现身码头', classification: 'SOFT',
        when: { ...tmpl.when, precision: 'range', earliest: { day: 0, minute: 700 }, latest: { day: 0, minute: 720 }, label: 'D0 11:40–12:00' },
        entity_ids: ['mira-guise'], location_ids: ['harbor'],
        canonical_preconditions: { all: [] }, outcomes: [], canonical_effects: [],
        visibility: { mode: 'public', knower_ids: [] }, source_refs: ['example-source'],
      },
      {
        ...tmpl,
        id: 'ev-linked-mind', title: '星灵米拉巡逻码头', classification: 'SOFT',
        when: { ...tmpl.when, precision: 'range', earliest: { day: 0, minute: 700 }, latest: { day: 0, minute: 720 }, label: 'D0 11:40–12:00' },
        entity_ids: ['mira-avatar'], location_ids: ['harbor'],
        canonical_preconditions: { all: [] }, outcomes: [], canonical_effects: [],
        visibility: { mode: 'public', knower_ids: [] }, source_refs: ['example-source'],
      },
    );
    const arc = raw.arcs.find((a) => a.id === tmpl.arc_id);
    if (arc) arc.event_ids.push('ev-same-body', 'ev-linked-mind');
    ordinary(raw);
    const val = validatePack(raw);
    if (!val.ok || !val.loaded) throw new Error('adjudicator pack invalid: ' + JSON.stringify(val.errors));
    const L = val.loaded;
    const state = emptyState(L);
    state.clock = { lo: T(0, 11), hi: T(0, 11), precision: 'minute' };
    const modelPrompts: string[] = [];
    const mockPort: ModelPort = {
      runTask: async (_task, messages) => {
        modelPrompts.push(JSON.stringify(messages));
        return JSON.stringify({
          adjudications: [{
            event_id: 'ev-same-body', decision: 'omitted',
            time: { lo: { day: 0, minute: 700 }, hi: { day: 0, minute: 720 }, precision: 'minute' },
            account: 'Omitted because Mira stayed with the player', actors: [], causes: [], effects: [],
            plan_step_ids: [], reason: 'same body stayed with player', extraordinary: false,
          }],
        });
      },
      generateDraft: async () => '',
    };

    const adj = await adjudicateInterval({
      pack: L, state, fromExclusive: T(0, 11), toInclusive: T(0, 12, 30),
      exclude: new Set(['medic-ambush', 'market-fire', 'harbor-truce']),
      port: mockPort, plan: null, forcedAllowed: false, operationId: 'op1', facts: '',
      companions: ['mira'],
    });
    // ev-same-body MUST trigger model adjudication with keptNote because mira-guise shares Mira's physical body!
    expect(adj.basis.find((b) => b.eventId === 'ev-same-body')?.mode).toBe('model');
    expect(modelPrompts.some((p) => p.includes('sharing the same physical body'))).toBe(true);
    // ev-linked-mind MUST stay deterministic (separate physical body can still attend offscreen!)
    expect(adj.basis.find((b) => b.eventId === 'ev-linked-mind')?.mode).toBe('deterministic');
  });

  it('integration.ts playerContextHash includes player active identityLinks without churning saves without links', () => {
    const plainPack = buildPack();
    const profile: PlayerProfile = {
      personaHash: 'ph', personaName: '陆尘', personaText: '', source: 'standard_persona', playerId, summary: '', publicIdentity: '',
      affiliations: [], places: [], resources: [], goals: [], relationships: [], knowers: [], uncertain: [], notes: [],
    };
    const stNoLinks = reduce(plainPack, [makeRec(1, { kind: 'persona_seed', runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: '' }] })]);
    const h0 = playerContextHash(new WorldIndex(plainPack, stNoLinks), profile, { name: '陆尘', description: '' });

    const stWithLink = reduce(pack, [seed]);
    const h1 = playerContextHash(new WorldIndex(pack, stWithLink), profile, { name: '陆尘', description: '' });
    const stRevealed = reduce(pack, [
      seed,
      makeRec(2, { kind: 'identity_link', identityLinks: [{ a: playerId, b: 'player-alt', secrecy: 'restricted', addKnowers: ['npc2'], quote: 'revealed', source: 'play' }] }),
    ]);
    const h2 = playerContextHash(new WorldIndex(pack, stRevealed), profile, { name: '陆尘', description: '' });

    expect(h1).not.toBe(h0);
    expect(h2).not.toBe(h1);
  });
});

describe('M15 combat/ & hostility/ identity link integration', () => {
  const pack = buildPack(
    [
      { id: 'lin', name: '林岚', secretAbility: { id: 'ab-lin-secret', name: '秘剑·无痕' } },
      { id: 'shadow', name: '影刃', secretAbility: { id: 'ab-shadow-secret', name: '暗影斩' } },
      { id: 'clone', name: '灵身甲' },
      { id: 'enemy', name: '黑帮头目', secretAbility: { id: 'ab-enemy-secret', name: '毒雾术' } },
      { id: 'enemy-alt', name: '白衣绅士' },
      { id: 'player-alt', name: '夜枭' },
    ],
    [
      { people: ['lin', 'shadow'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      { people: ['shadow', 'clone'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
      { people: ['enemy', 'enemy-alt'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
    ],
  );
  const playerId = 'rt.player.hero.001';
  const seed = makeRec(1, {
    kind: 'persona_seed',
    runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'The player' }],
    identityLinks: [{ a: playerId, b: 'player-alt', mode: 'same_body', secrecy: 'secret', quote: 'persona', source: 'persona' }],
  });

  it('combat/state.ts knowsNode shares witnessed enemy ability across mind-cluster without leaking own secret abilities to non-knowers', () => {
    const state = reduce(pack, [
      seed,
      makeRec(2, { kind: 'combat', witnessed: [{ node: 'ab-enemy-secret', part: 'effect', who: ['lin'] }] }),
    ]);
    const index = new WorldIndex(pack, state);
    const links = index.identityLinksNow();
    // shadow (same_body with lin) and clone (linked_mind with shadow) both know ab-enemy-secret!
    expect(knowsNode(pack, state, 'shadow', 'ab-enemy-secret', 'effect', links)).toBe(true);
    expect(knowsNode(pack, state, 'clone', 'ab-enemy-secret', 'effect', links)).toBe(true);
    // Non-knower enemy MUST NOT know lin's or shadow's secret abilities!
    expect(knowsNode(pack, state, 'enemy', 'ab-lin-secret', 'effect', links)).toBe(false);
    expect(knowsNode(pack, state, 'enemy', 'ab-shadow-secret', 'effect', links)).toBe(false);
  });

  it('combat/message.ts deduplicates same_body pairs while preserving linked_mind pairs; combat/reply.ts carries over same_body states', () => {
    const state = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'combat',
        statuses: [
          { entity: 'shadow', text: '右肩灼伤', until: 'lasting', source: 'play' },
          { entity: 'clone', text: '护甲破损', until: 'lasting', source: 'play' },
        ],
      }),
    ]);
    state.clock = { lo: T(0, 12), hi: T(0, 12), precision: 'minute' };
    const index = new WorldIndex(pack, state);
    const stTime = { lo: T(0, 12), hi: T(0, 12), precision: 'minute' as const };

    // same_body dedup: [lin, shadow, enemy] -> keeps lin & enemy, drops shadow with warning
    const fm1 = fightFromMessage({ state: 'starts', participants: ['lin', 'shadow', 'enemy'], why: 'ambush' }, index, '林岚与敌人交战', [], stTime, null);
    expect(fm1.records[0].fight?.participants).toEqual(['lin', 'enemy']);
    expect(fm1.warnings.some((w) => w.includes('shares the same body'))).toBe(true);

    // Player vs own same_body alter-ego -> collapses to 1 -> NO fake fight!
    const fmSelf = fightFromMessage({ state: 'starts', participants: ['player-alt'], why: 'self' }, index, '夜枭出手', [], stTime, playerId);
    expect(fmSelf.records).toEqual([]);

    // linked_mind pair stays intact!
    const fmLinked = fightFromMessage({ state: 'starts', participants: ['shadow', 'clone', 'enemy'], why: 'combo' }, index, '影刃与灵身甲联手', [], stTime, null);
    expect(fmLinked.records[0].fight?.participants).toEqual(['shadow', 'clone', 'enemy']);

    // statesSection carries over shadow's injury onto lin, NOT clone's injury
    const sec = statesSection(index, ['lin'], (id) => index.entityName(id));
    expect(sec).toContain('林岚 [lin]');
    expect(sec).toContain('same-body carryover from 影刃 [shadow]');
    expect(sec).toContain('右肩灼伤');
    expect(sec).not.toContain('护甲破损');
  });

  it('combat/judge.ts injects same_body_conditions & linked_mind_groups and excludes fighters sameBodyPeers from bystanders', async () => {
    const state = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'combat',
        statuses: [{ entity: 'shadow', text: '肋骨骨裂', until: 'lasting', source: 'play' }],
        fight: { ongoing: true, participants: ['lin', 'enemy'], source: 'player', why: 'clash' },
      }),
    ]);
    state.clock = { lo: T(0, 12), hi: T(0, 12), precision: 'minute' };
    const index = new WorldIndex(pack, state);
    let capturedInput: any = null;
    const mockPort: ModelPort = {
      runTask: async (_task, messages) => {
        const userMsg = messages.find((m) => m.role === 'user')?.content || '{}';
        const start = userMsg.indexOf('{');
        capturedInput = JSON.parse(start >= 0 ? userMsg.slice(start) : '{}');
        return JSON.stringify({
          reasoning: 'test',
          joins: [],
          player_outcomes: [],
          exchanges: [{ actor: 'lin', text: '林岚格挡。', basis: [{ ref: 'judgement' }], unsupported: true }],
          statuses: [],
          witnessed: [],
          handovers: [],
          stops: [],
          over: false,
          over_why: '',
          stop_at: 'next move',
        });
      },
      generateDraft: async () => '',
    };
    const ruling = await judgeFight({
      port: mockPort,
      index,
      overlay: () => index,
      playerId,
      personaName: '陆尘',
      personaText: '',
      lore: [],
      playerMessage: '林岚迎战黑帮头目',
      statements: [],
      recent: '',
      timeLabel: 'D0 12:00',
      places: [],
      present: ['shadow', 'clone', 'enemy-alt', 'mira'],
      settings: { maxDepth: 2, fullDepth: 1, budgetChars: 4000 },
      operationId: 'op-judge',
    });
    expect(ruling).not.toBeNull();
    // Bystanders MUST exclude shadow (same_body of fighter lin) and enemy-alt (same_body of fighter enemy), keeping clone & mira!
    const bystanderIds = (capturedInput.present || []).map((b: any) => b.id);
    expect(bystanderIds).not.toContain('shadow');
    expect(bystanderIds).not.toContain('enemy-alt');
    expect(bystanderIds).toContain('clone');
    expect(bystanderIds).toContain('mira');
    // Fighter lin carries same_body_conditions from shadow
    const linFighter = capturedInput.fighters.find((f: any) => f.id === 'lin');
    expect(linFighter.same_body_conditions?.join(' ')).toContain('肋骨骨裂');
    // linked_mind_groups detects lin (fighter) + clone (bystander) sharing one mind!
    expect(capturedInput.linked_mind_groups).toHaveLength(1);
    expect(capturedInput.linked_mind_groups[0].members.join(' ')).toContain('lin');
    expect(capturedInput.linked_mind_groups[0].members.join(' ')).toContain('clone');
  });

  it('hostility/: grudgesNow ${holder}|${target} separation (USER REFINEMENT #4), same_body death, hostileDue non-knower isolation & present deadlock deferral, gateHostility', () => {
    // 1. Reconciling with civilian playerId MUST NOT overwrite or clear an active grudge targeting alter-ego player-alt!
    const stSeparate = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'hostility',
        grudges: [
          { holder: 'enemy', target: 'player-alt', why: '夜枭毁了货仓', quote: '夜枭我必杀你', comes: T(0, 12), source: 'play' },
          { holder: 'enemy', why: '陆尘撞了我', quote: '你小子等着', comes: T(0, 12), source: 'play' },
        ],
      }),
      makeRec(3, {
        kind: 'hostility',
        grudges: [
          { holder: 'enemy', why: '陆尘撞了我', quote: '算了和解吧', comes: T(0, 12), ended: 'reconciled', source: 'play' },
        ],
      }),
    ]);
    const idxSep = new WorldIndex(pack, stSeparate);
    const active = grudgesNow(stSeparate, T(0, 13), idxSep.identityLinksNow());
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ holder: 'enemy', target: 'player-alt', why: '夜枭毁了货仓' });

    // 2. hostileDue: non-knower enemy MUST NOT fire grudge targeting player-alt against civilian playerId!
    const dueUnaware = hostileDue({
      index: idxSep, tick: T(0, 13), playerId, places: [], orgs: [],
      dangers: { on: false, level: 'medium' }, seed: 's1',
    });
    expect(dueUnaware).toBeNull();

    // 3. Once enemy learns playerId === player-alt, hostileDue DOES fire — UNLESS enemy's same_body peer (enemy-alt) is in present!
    const stAware = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'hostility',
        grudges: [{ holder: 'enemy', target: 'player-alt', why: '夜枭毁了货仓', quote: '夜枭我必杀你', comes: T(0, 12), source: 'play' }],
      }),
      makeRec(3, {
        kind: 'identity_link',
        identityLinks: [{ a: playerId, b: 'player-alt', secrecy: 'restricted', addKnowers: ['enemy'], quote: '得知夜枭真身', source: 'play' }],
      }),
    ]);
    const idxAware = new WorldIndex(pack, stAware);
    // Deadlock prevention: enemy-alt (same_body with enemy) is in present -> DEFERRED!
    const dueDeferred = hostileDue({
      index: idxAware, tick: T(0, 13), playerId, places: [], orgs: [], present: ['enemy-alt'],
      dangers: { on: false, level: 'medium' }, seed: 's1',
    });
    expect(dueDeferred).toBeNull();
    // Without enemy-alt in present -> FIRES!
    const dueFires = hostileDue({
      index: idxAware, tick: T(0, 13), playerId, places: [], orgs: [], present: ['mira'],
      dangers: { on: false, level: 'medium' }, seed: 's1',
    });
    expect(dueFires?.kind).toBe('grudge');

    // 4. same_body death clears holder's grudge; linked_mind death does NOT clear surviving body's grudge
    const stDeadBody = reduce(pack, [
      seed,
      makeRec(2, {
        kind: 'hostility',
        grudges: [
          { holder: 'enemy', why: 'hate', quote: 'q', comes: T(0, 12), source: 'play' },
          { holder: 'shadow', why: 'hate2', quote: 'q2', comes: T(0, 12), source: 'play' },
        ],
      }),
      makeRec(3, {
        factsSetOrUnset: [
          { op: 'set', entity_id: 'enemy-alt', predicate: 'alive', value: false }, // same_body of enemy -> kills enemy grudge!
          { op: 'set', entity_id: 'clone', predicate: 'alive', value: false },     // linked_mind of shadow -> shadow stays alive!
        ],
      }),
    ]);
    const idxDead = new WorldIndex(pack, stDeadBody);
    expect(grudgesNow(stDeadBody, T(0, 13), idxDead.identityLinksNow()).map((g) => g.holder)).toEqual(['shadow']);

    // 5. gateHostility: rejects self-grudge for player's alter-ego; civilian reconciliation does NOT end alter-ego grudge; fight with civilian does NOT avenge non-knower alter-ego grudge
    const gh = gateHostility(
      { due: null, playerId },
      {
        grudges: [{ who: 'player-alt', why: 'self', quote: '夜枭发誓报复' }],
        grudges_ended: [{ who: 'enemy', quote: '黑帮头目向陆尘赔罪和解' }],
      },
      {
        index: idxSep,
        text: '夜枭发誓报复。黑帮头目向陆尘赔罪和解。',
        userText: '',
        resolve: (x) => (idxSep.entityExists(x) ? x : null),
        isPerson: (id) => idxSep.entityKind(id) === 'person',
        records: [{
          recordId: 'f1', kind: 'combat', storyTime: { lo: T(0, 13), hi: T(0, 13), precision: 'minute' },
          sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
          visibility: { mode: 'public', knower_ids: [] }, summary: 'fight', evidenceKind: 'direct',
          fight: { ongoing: true, participants: [playerId, 'enemy'], source: 'player', why: 'scuffle' },
        }],
        sceneEnd: { lo: T(0, 13), hi: T(0, 13), precision: 'minute' },
        draft: true,
      },
    );
    // Neither self-grudge nor ended alter-ego grudge should be recorded!
    expect(gh.records.flatMap((r) => r.grudges || [])).toEqual([]);
    expect(gh.warnings.some((w) => w.includes('player-alt'))).toBe(true);
  });
});

describe('M15 engine.ts: inspector(false) anti-spoiler seal (USER REFINEMENT #1), editIdentityLink, diffPack/applyPackUpdate & prompts', () => {
  it('inspector(false) filters non-player runtime secret/restricted occurrences while keeping public and player-known ones; editIdentityLink & diffPack/applyPackUpdate work', async () => {
    const raw = demoRaw() as CanonPack;
    raw.entities.push(
      { id: 'lin', name: '林岚', aliases: [], kind: 'person', static_description: 'Lin', source_refs: ['example-source'] },
      { id: 'shadow', name: '影刃', aliases: [], kind: 'person', static_description: 'Shadow', source_refs: ['example-source'] },
    );
    ordinary(raw);
    const { engine } = makeEngine();
    await engine.bind(JSON.stringify(raw), { startTick: T(0, 8), mode: 'new' });

    const playerId = 'rt.player.hero.001';
    const c = engine.campaign()!;
    c.manualRecords = [
      {
        afterMessageId: null,
        at: 1,
        record: makeRec(1, {
          kind: 'persona_seed',
          storyTime: { lo: T(0, 8, 1), hi: T(0, 8, 1), precision: 'minute' },
          runtimeEntities: [{ id: playerId, name: '陆尘', aliases: [], kind: 'person', description: 'Player' } as RuntimeEntity],
        }),
      },
      {
        afterMessageId: null,
        at: 2,
        record: makeRec(2, {
          storyTime: { lo: T(0, 8, 2), hi: T(0, 8, 2), precision: 'minute' },
          visibility: { mode: 'public', knower_ids: [] },
          occurrences: [{
            occurrenceId: 'occ_pub', title: '公开港口集会', account: '大家在港口见面。',
            actors: ['lin'], affected: [], locations: ['harbor'],
            time: { lo: T(0, 8, 2), hi: T(0, 8, 2), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
            origin: 'gm', visibility: { mode: 'public', knower_ids: [] },
          } as Occurrence],
        }),
      },
      {
        afterMessageId: null,
        at: 3,
        record: makeRec(3, {
          storyTime: { lo: T(0, 8, 3), hi: T(0, 8, 3), precision: 'minute' },
          visibility: { mode: 'secret', knower_ids: ['shadow'] },
          occurrences: [{
            occurrenceId: 'occ_npc_secret', title: '影刃秘密刺杀', account: '影刃暗中潜行。',
            actors: ['shadow'], affected: [], locations: ['harbor'],
            time: { lo: T(0, 8, 3), hi: T(0, 8, 3), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
            origin: 'gm', visibility: { mode: 'secret', knower_ids: ['shadow'] },
          } as Occurrence],
        }),
      },
      {
        afterMessageId: null,
        at: 4,
        record: makeRec(4, {
          storyTime: { lo: T(0, 8, 4), hi: T(0, 8, 4), precision: 'minute' },
          visibility: { mode: 'restricted', knower_ids: ['lin', 'mira'] },
          occurrences: [{
            occurrenceId: 'occ_npc_restricted', title: '林岚与米拉密谈', account: '两人悄悄商量。',
            actors: ['lin', 'mira'], affected: [], locations: ['harbor'],
            time: { lo: T(0, 8, 4), hi: T(0, 8, 4), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
            origin: 'gm', visibility: { mode: 'restricted', knower_ids: ['lin', 'mira'] },
          } as Occurrence],
        }),
      },
      {
        afterMessageId: null,
        at: 5,
        record: makeRec(5, {
          storyTime: { lo: T(0, 8, 5), hi: T(0, 8, 5), precision: 'minute' },
          visibility: { mode: 'restricted', knower_ids: [playerId, 'lin'] },
          occurrences: [{
            occurrenceId: 'occ_player_dm', title: '林岚发给陆尘的私信', account: '林岚私信陆尘。',
            actors: ['lin'], affected: [playerId], locations: [],
            time: { lo: T(0, 8, 5), hi: T(0, 8, 5), precision: 'minute' }, outcome: [], causes: [], refPhrases: [],
            origin: 'gm', visibility: { mode: 'restricted', knower_ids: [playerId, 'lin'] },
          } as Occurrence],
        }),
      },
    ];
    await engine.reconcile('test_seed');

    const blind = engine.inspector(false)!;
    const blindIds = blind.occurrences.map((o) => o.id);
    expect(blindIds).toContain('occ_pub');
    expect(blindIds).toContain('occ_player_dm');
    expect(blindIds).not.toContain('occ_npc_secret');
    expect(blindIds).not.toContain('occ_npc_restricted');

    const full = engine.inspector(true)!;
    const fullIds = full.occurrences.map((o) => o.id);
    expect(fullIds).toContain('occ_npc_secret');
    expect(fullIds).toContain('occ_npc_restricted');

    // editIdentityLink API
    const edited = await engine.editIdentityLink({ a: 'lin', b: 'shadow', mode: 'same_body', secrecy: 'secret', note: 'UI link' });
    expect(edited).toBe(true);
    expect(engine.current!.index.identityLinksNow()).toHaveLength(1);
    expect(engine.current!.index.sameBodyPeers('lin')).toEqual(['shadow']);

    // diffPack & applyPackUpdate reflect updated identity_links
    const updatedRaw = JSON.parse(JSON.stringify(raw)) as CanonPack;
    updatedRaw.pack_version = '1.0.1';
    updatedRaw.identity_links = [
      { people: ['lin', 'mira'], mode: 'linked_mind', secrecy: 'secret', knower_ids: [] },
    ];
    const diff = engine.diffPack(JSON.stringify(updatedRaw));
    expect(diff.ok).toBe(true);
    expect(diff.identityLinksChanged?.added).toEqual(['lin|mira']);
    await engine.applyPackUpdate(JSON.stringify(updatedRaw));
    // Both new pack link (lin <-> mira) and preserved UI link (lin <-> shadow) are active!
    expect(engine.current!.index.mindClusterOf('lin').sort()).toEqual(['lin', 'mira', 'shadow']);
  });

  it('prompts contain M15 identity link instructions and clean evaluate enum annotations', () => {
    expect(GM_INTEGRATION_RULES).toContain('IDENTITY LINKS & SECRECY');
    expect(PROMPTS.evaluate).toContain('identity_leak');
    expect(PROMPTS.evaluate).toContain('"action":"reveal|create"');
    expect(PROMPTS.evaluate).toContain('same_body');
    expect(PROMPTS.mind).toContain('other_identities');
    expect(PROMPTS.combat).toContain('same_body_conditions');
    expect(PROMPTS.combat).toContain('linked_mind_groups');
    expect(EVAL_HOSTILITY).toContain('target');
  });
});
