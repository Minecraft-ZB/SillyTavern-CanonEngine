import { describe, expect, it } from 'vitest';
import {
  BLOCKING_RELATIONS,
  checkEventGuards,
  effectiveEdges,
  ORDER_RELATIONS,
  sideLineCues,
  sideLinesFromOptionalRows,
  sideLineStates,
  sideStepKey,
  unavailableStatusReason,
  validateStoryEdges,
  type OriginalEvent,
  type OriginalOrder,
  type SideLine,
  type StoryEdge,
} from '../../src/core';
import { runGate } from '../../src/core/runtime/gate';
import { impactCandidates } from '../../src/core/runtime/planner';
import { EVAL_SIDE_NOTE } from '../../src/core/runtime/prompts';
import { DEFAULT_PLAYER_VOICE } from '../../src/core/runtime/voice';
import { emptyState } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { at, makeEngine, occ, tick } from './fake';
import { demoRaw, load } from './helpers';

const row = (id: string, extra: Partial<OriginalEvent> = {}): OriginalEvent => ({
  id,
  title: id,
  summary: id + '的摘要',
  source: '档案 · #1 · 第 1 段',
  timeNote: '日期 · AI 推定',
  tick: tick(0, 8),
  ...extra,
});

describe('M2 independent side lines, strongly typed causal edges and state propagation', () => {
  it('injects the 7 core predicates in memory without altering packHash or packSnapshot, and suppresses coverage notices', async () => {
    const x = makeEngine();
    await x.engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const c = x.engine.campaign()!;
    const baseHash = x.engine.basePack().hash;
    const basePredCount = x.engine.basePack().predicates.size;
    const snapBefore = JSON.stringify(c.packSnapshot);

    const overlaid = x.engine.pack();
    expect(overlaid.hash).toBe(baseHash);
    expect(c.packHash).toBe(baseHash);
    for (const [id, vt] of [
      ['alive', 'boolean'],
      ['status', 'string'],
      ['condition', 'string'],
      ['location', 'string'],
      ['holder', 'entity_ref'],
      ['members', 'entity_set'],
      ['leader', 'entity_ref'],
    ] as const) {
      expect(overlaid.predicates.get(id)?.value_type).toBe(vt);
    }
    expect(x.engine.basePack().predicates.size).toBe(basePredCount);
    expect(JSON.stringify(c.packSnapshot)).toBe(snapBefore);

    // A transition using injected predicates (alive/status) is accepted in an eventless pack.
    const reply = '守望者在码头失踪，生死未卜。';
    x.model.on('evaluate', (i: any) => i.candidate === reply, {
      new_entities: [{ ref: 'n1', name: '守望者', kind: 'person', description: '港口守望者', quote: '守望者', same_as: null }],
      transitions: [
        { op: 'set', entity_id: 'n1', predicate: 'status', value: '失踪', quote: '在码头失踪' },
        { op: 'set', entity_id: 'n1', predicate: 'location', value: '码头', quote: '码头' },
      ],
      occurrences: [occ('o1', '守望者失踪', reply)],
      scene_end: at(5, 12),
    });
    x.host.addUser('我去打听守望者的消息。');
    x.model.draft(reply);
    expect(await x.engine.runOperation('normal')).toBe(true);
    const warnings = x.engine.current!.replay.applied.at(-1)!.interp.warnings.join('\n');
    expect(warnings).not.toContain('undeclared predicate');

    // Advancing past coverage.end (day 1) on an eventless pack triggers no PACK COVERAGE ENDED notice.
    x.host.addUser('第二天继续观察。');
    x.model.draft('港口一片平静。');
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.engine.notices.some((n) => /coverage ended/i.test(n.text))).toBe(false);

    // A pack with events and no originalLine skips injection until originalLine is attached; packHash stays unchanged.
    const raw = demoRaw();
    raw.predicates = raw.predicates.filter((p) => p.id !== 'holder' && p.id !== 'status' && p.id !== 'condition' && p.id !== 'location' && p.id !== 'members' && p.id !== 'leader');
    raw.predicates = raw.predicates.length ? raw.predicates : [{ id: 'alive', description: 'alive', value_type: 'boolean' }, { id: 'exists', description: 'exists', value_type: 'boolean' }];
    const y = makeEngine();
    await y.engine.bind(JSON.stringify(raw), { startTick: tick(1, 9), mode: 'new' });
    await y.engine.reconcile('ready', { allowModel: false });
    const yHash = y.engine.campaign()!.packHash;
    expect(y.engine.pack().predicates.has('status')).toBe(false);
    await y.engine.setOriginalLine([row('m1', { title: '启航' })], y.engine.campaign()!);
    expect(y.engine.pack().predicates.has('status')).toBe(true);
    expect(y.engine.pack().predicates.has('holder')).toBe(true);
    expect(y.engine.pack().hash).toBe(yHash);
  });

  it('merges legacy causeId, validates ordering-edge acyclicity/order, and checks guards & unavailable participants', () => {
    expect([...ORDER_RELATIONS].sort()).toEqual(['causes', 'precedes', 'requires']);
    expect([...BLOCKING_RELATIONS].sort()).toEqual(['depends_on', 'requires']);

    const a = row('a', { title: '开锁' });
    const b = row('b', { title: '入室', causeId: 'a', causeNote: '先开锁' });
    const c = row('c', { title: '取信', causeId: 'b' });
    const explicit: StoryEdge[] = [{ from: 'a', to: 'b', relation: 'requires', note: '强前置' }];
    const merged = effectiveEdges([a, b, c], explicit);
    expect(merged).toEqual([
      { from: 'a', to: 'b', relation: 'requires', note: '强前置' },
      { from: 'b', to: 'c', relation: 'precedes' },
    ]);

    const order: OriginalOrder = { version: 1, ids: ['a', 'b', 'c'], startId: 'a' };
    expect(validateStoryEdges([a, b, c], merged, order).ok).toBe(true);
    // Cycle and reversal on ordering edges fail.
    expect(validateStoryEdges([a, b], [{ from: 'a', to: 'b', relation: 'causes' }, { from: 'b', to: 'a', relation: 'precedes' }]).ok).toBe(false);
    expect(validateStoryEdges([a, b, c], [{ from: 'c', to: 'a', relation: 'requires' }], order).ok).toBe(false);
    expect(validateStoryEdges([a], [{ from: 'a', to: 'a', relation: 'precedes' }]).ok).toBe(false);
    // Weak/non-ordering edges do not trigger cycle or reversal errors.
    expect(validateStoryEdges([a, b], [
      { from: 'b', to: 'a', relation: 'motivates' },
      { from: 'a', to: 'b', relation: 'may_affect' },
      { from: 'b', to: 'a', relation: 'depends_on' },
    ], order).ok).toBe(true);

    const baseCtx = {
      doneIds: new Set<string>(),
      evalCondition: () => false,
      evalGate: () => false,
      isUnavailable: (w: string) => (w === '守卫' ? '已死亡' : w === '信使' ? unavailableStatusReason('missing') : undefined),
    };

    // precedes / motivates never block; requires / depends_on / may_affect(blocks:true) do.
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'precedes' }], baseCtx).blocked).toBe(false);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'motivates' }], baseCtx).blocked).toBe(false);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'requires' }], baseCtx).blocked).toBe(true);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'requires' }], { ...baseCtx, doneIds: new Set(['a']) }).blocked).toBe(false);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'depends_on', condition: { fact: { entity_id: 'e', predicate: 'p', value: true } } }], baseCtx).blocked).toBe(true);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'depends_on', gate: { path: ['k'], op: '==', value: 1 } }], baseCtx).blocked).toBe(true);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'may_affect', condition: { fact: { entity_id: 'e', predicate: 'p', value: true } } }], baseCtx).blocked).toBe(false);
    expect(checkEventGuards(b, [{ from: 'a', to: 'b', relation: 'may_affect', blocks: true, condition: { fact: { entity_id: 'e', predicate: 'p', value: true } } }], baseCtx).blocked).toBe(true);

    // stateGuards and participants/actors unavailability.
    expect(checkEventGuards(row('g', { stateGuards: [{ fact: { entity_id: 'e', predicate: 'p', value: true } }] }), [], baseCtx).blocked).toBe(true);
    const deadRes = checkEventGuards(row('d', { participants: ['守卫'], actors: ['信使', '守卫'] }), [], baseCtx);
    expect(deadRes.blocked).toBe(true);
    expect(deadRes.deadParticipants).toEqual(['守卫', '信使']);
    expect(unavailableStatusReason('重伤昏迷')).toBe('重伤昏迷');
    expect(unavailableStatusReason('incapacitated')).toBe('incapacitated');
    expect(unavailableStatusReason('健康')).toBeUndefined();
  });

  it('derives side-line state machine strictly from replay records, selects cues cleanly, and groups optional side rows', () => {
    const line: SideLine = {
      id: 'sl_port',
      title: '灯塔修缮',
      category: 'side',
      participants: ['技师'],
      preconditions: { afterOriginalId: 'main_1' },
      triggers: { places: ['灯塔'], keywords: ['灯芯'] },
      objectives: [
        { id: 'obj_1', title: '寻找灯芯', summary: '在仓库找到备用灯芯。' },
        { id: 'obj_2', title: '点亮主灯', summary: '将灯芯装入塔顶主灯。' },
        { id: 'obj_opt', title: '擦拭镜片', summary: '顺手擦拭镜片。', optional: true },
      ],
      failConditions: { deadlineOriginalId: 'main_5', requireAlive: ['技师'] },
    };
    const other: SideLine = {
      id: 'sl_market',
      title: '集市采买',
      category: 'optional',
      triggers: { keywords: ['香料', '灯芯'] },
      objectives: [{ id: 'm_1', title: '买回香料', summary: '去摊位买回香料。' }],
    };
    const third: SideLine = {
      id: 'sl_extra',
      title: '港口巡夜',
      category: 'side',
      triggers: { keywords: ['灯芯'] },
      objectives: [{ id: 'e_1', title: '巡查码头', summary: '夜间巡查码头。' }],
    };

    const k1 = sideStepKey('sl_port', 'obj_1');
    const k2 = sideStepKey('sl_port', 'obj_2');
    expect(k1).toMatch(/^side:[0-9a-f]{24}$/);
    expect(sideStepKey('sl_port', 'obj_1', 'r2')).not.toBe(k1);

    const makeApplied = (keys: string[], overrides: Record<string, any> = {}) => ({
      interp: {
        role: 'gm' as const,
        flashback: false,
        records: [{
          recordId: 'r1', kind: 'world_event' as const, storyTime: { lo: 10, hi: 10, precision: 'minute' as const },
          evidenceKind: 'direct' as const, sideStepIds: keys, sourceRefs: [], factsSetOrUnset: [],
          eventOccurrenceIds: ['o1'], visibility: { mode: 'public' as const, knower_ids: [] }, summary: 's',
          occurrences: [{
            occurrenceId: 'o1', title: 't', account: 'a', actors: [], affected: [], locations: [],
            time: { lo: 10, hi: 10, precision: 'minute' as const }, outcome: [], causes: [], refPhrases: [],
            origin: 'gm' as const, visibility: { mode: 'public' as const, knower_ids: [] },
            ...(overrides.occ || {}),
          }],
          ...(overrides.rec || {}),
        }],
        ...(overrides.interp || {}),
      },
    });

    // locked (before main_1)
    expect(sideLineStates([line], []).get('sl_port')?.status).toBe('locked');
    // available
    const passed = new Set(['main_1']);
    expect(sideLineStates([line], [], { passedOriginalIds: passed }).get('sl_port')?.status).toBe('available');
    // paused
    expect(sideLineStates([line], [], { passedOriginalIds: passed, pausedIds: new Set(['sl_port']) }).get('sl_port')?.status).toBe('paused');
    // ignored non-direct / flashback / triggerCommitId / undated / inProgressOf
    for (const bad of [
      { interp: { flashback: true } },
      { rec: { evidenceKind: 'indirect' } },
      { rec: { triggerCommitId: 'c0' } },
      { occ: { undated: true } },
      { occ: { inProgressOf: 'ev1' } },
    ]) {
      expect(sideLineStates([line], [makeApplied([k1], bad)], { passedOriginalIds: passed }).get('sl_port')?.status).toBe('available');
    }
    // active (obj_1 done)
    const activeStates = sideLineStates([line, other, third], [makeApplied([k1])], { passedOriginalIds: passed });
    expect(activeStates.get('sl_port')?.status).toBe('active');
    expect(activeStates.get('sl_port')?.next?.id).toBe('obj_2');
    // expired (deadline passed)
    expect(sideLineStates([line], [makeApplied([k1])], { passedOriginalIds: new Set(['main_1', 'main_5']) }).get('sl_port')?.status).toBe('expired');
    // failed (requireAlive unavailable)
    expect(sideLineStates([line], [], { passedOriginalIds: passed, isUnavailable: (w) => (w === '技师' ? '已死亡' : undefined) }).get('sl_port')?.status).toBe('failed');
    // completed (required obj_1 + obj_2 done; optional obj_opt omitted; wins over failConditions)
    expect(sideLineStates([line], [makeApplied([k1]), makeApplied([k2])], { passedOriginalIds: new Set(['main_1', 'main_5']) }).get('sl_port')?.status).toBe('completed');

    // sideLineCues: active preferred, max=2, dedupes excludeTitles
    const cue = sideLineCues([other, third, line], activeStates, { player: '我来打听灯芯和香料。', places: ['灯塔'] }, { max: 2 });
    expect(cue.selected.map((s) => s.line.id)).toEqual(['sl_port', 'sl_market']);
    expect(cue.steps.map((s) => s.step_id)).toEqual([k2, sideStepKey('sl_market', 'm_1')]);
    const deduped = sideLineCues([other, line], activeStates, { player: '灯芯香料', excludeTitles: new Set(['灯塔修缮']) });
    expect(deduped.selected.map((s) => s.line.id)).toEqual(['sl_market']);
    expect(sideLineCues([line], activeStates, { player: '今天天气不错。' }).steps).toEqual([]);

    // sideLinesFromOptionalRows preserves original row IDs verbatim and groups by source chapter prefix
    const grouped = sideLinesFromOptionalRows([
      row('ref_a', { title: '第一幕', source: '港城 · 同伴故事 · 第 1 段', story: { kind: 'side', reason: '支线', trackKind: 'companion' } }),
      row('ref_b', { title: '第二幕', source: '港城 · 同伴故事 · 第 2 段', story: { kind: 'side', reason: '支线' } }),
      row('ref_c', { title: '主线幕', source: '港城 · 主线 · 第 1 段', story: { kind: 'main', reason: '主线' } }),
      row('ref_d', { title: '春日庆典', source: '港城 · #99 · 第 1 段', story: { kind: 'side', reason: '支线' } }),
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].category).toBe('companion');
    expect(grouped[0].objectives.map((o) => [o.id, o.originalId])).toEqual([['ref_a', 'ref_a'], ['ref_b', 'ref_b']]);
    expect(grouped[1].category).toBe('festival');
    expect(grouped[1].title).toBe('春日庆典');
  });

  it('gate allows diverged and contiguous substring quote for both order: and side: steps', () => {
    const pack = load(demoRaw());
    const state = emptyState(pack);
    const index = new WorldIndex(pack, state);
    const text = '你在灯塔下找到了灯芯，但选择直接把它送给了过路的船长。';
    const orderId = 'order:000000000000000000000001';
    const sideId = 'side:000000000000000000000001';

    const res = runGate({
      pack,
      index,
      text,
      userText: '处理灯芯。',
      userSource: null,
      plan: null,
      orderStepIds: [orderId],
      sideStepIds: [sideId],
      clockTick: tick(1, 9),
      stagedHard: new Map(),
      voice: { ...DEFAULT_PLAYER_VOICE },
      mode: 'draft',
      forced: false,
      retrieval: { entries: [], occurrences: new Map(), entities: new Map(), canonEvents: new Set(), claims: [], ambiguous: [] },
      claims: [],
      evaluation: {
        decision: 'retain',
        scene_end: { lo: { day: 1, minute: 9 * 60 + 10 }, hi: { day: 1, minute: 9 * 60 + 10 }, precision: 'minute' },
        claim_checks: [],
        transitions: [],
        occurrences: [{
          ref: 'o1',
          title: '处理灯芯',
          account: '将灯芯交给了船长',
          actors: [],
          quote: '选择直接把它送给了过路的船长',
          disposition: 'diverged',
          origin: 'gm',
        }],
        state_claims: [],
        player_actions: [],
        step_enactments: [
          { step_id: orderId, occurrence_ref: 'o1', quote: '你在灯塔下找到了灯芯' },
          { step_id: sideId, occurrence_ref: 'o1', quote: '你在灯塔下找到了灯芯' },
        ],
        violations: [],
        hard_checks: [],
      },
    });
    expect(res.enactedSteps).toEqual([]);
    expect(res.records.flatMap((r) => r.orderStepIds || [])).toEqual([orderId]);
    expect(res.records.flatMap((r) => r.sideStepIds || [])).toEqual([sideId]);
  });

  it('tracks a side line through a full turn, injects EVAL_SIDE_NOTE only when active, and rolls back on swipe', async () => {
    const x = makeEngine();
    await x.engine.bind(chatOnlyWorld(), { startTick: tick(1, 9), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const c = x.engine.campaign()!;
    c.sideLines = [{
      id: 'sl_bell',
      title: '钟楼失物',
      category: 'side',
      triggers: { keywords: ['怀表'] },
      objectives: [{ id: 'find', title: '找回怀表', summary: '在长椅下找回遗失的怀表。' }],
    }];
    const key = sideStepKey('sl_bell', 'find');

    // Unrelated turn -> no EVAL_SIDE_NOTE
    x.host.addUser('我去港口散步。');
    x.model.draft('海风轻拂。');
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.model.tasks('evaluate').at(-1)!.messages![0].content).not.toContain(EVAL_SIDE_NOTE);

    // Matching turn -> completes side objective
    const found = '你弯腰从长椅下捡起了那块银色怀表。';
    x.model.on('evaluate', (i: any) => i.candidate === found, (i: any) => {
      const step = (i.plan_steps as { step_id: string }[]).find((s) => s.step_id === key);
      return {
        occurrences: [occ('o1', '拾得怀表', '捡起了那块银色怀表', { disposition: 'diverged' })],
        step_enactments: step ? [{ step_id: step.step_id, occurrence_ref: 'o1', quote: '从长椅下捡起' }] : [],
      };
    });
    x.host.addUser('我在钟楼附近寻找遗失的怀表。');
    x.model.draft(found);
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.model.tasks('evaluate').at(-1)!.messages![0].content).toContain(EVAL_SIDE_NOTE);
    expect(sideLineStates(c.sideLines, x.engine.current!.replay.applied).get('sl_bell')?.status).toBe('completed');

    // Swipe away to an alternative without finding it -> rolls back to available
    x.model.draft('长椅下空空如也。');
    expect(await x.engine.runOperation('swipe')).toBe(true);
    expect(sideLineStates(c.sideLines, x.engine.current!.replay.applied).get('sl_bell')?.status).toBe('available');
  });

  it('blocks a subsequent ordered scene in engine when a required participant is dead and skips ahead', async () => {
    const x = makeEngine();
    await x.engine.bind(JSON.stringify(demoRaw()), { startTick: tick(1, 9), mode: 'new' });
    await x.engine.reconcile('ready', { allowModel: false });
    const c = x.engine.campaign()!;
    const s1 = row('meet_mira', { title: '会见医官', summary: '在港口医馆与Mira会面商议。', participants: ['mira'] });
    const s2 = row('open_gate', { title: '开启铜门', summary: '独自前往港口旧钟楼开启铜门。' });
    await x.engine.setOriginalLine([s1, s2], c, undefined, { version: 1, ids: ['meet_mira', 'open_gate'], startId: 'meet_mira' });

    // Record Mira's death in a turn first.
    const deathReply = '噩耗传来，Mira已经去世。';
    x.model.on('evaluate', (i: any) => i.candidate === deathReply, {
      transitions: [{ op: 'set', entity_id: 'mira', predicate: 'alive', value: false, quote: 'Mira已经去世' }],
      occurrences: [occ('o_dead', 'Mira去世', deathReply)],
    });
    x.host.addUser('我去打听情况。');
    x.model.draft(deathReply);
    expect(await x.engine.runOperation('normal')).toBe(true);

    // Next turn near the clocktower: s1 (meet_mira) is blocked by dead participant mira; s2 (open_gate) is offered instead.
    x.host.addUser('我独自前往港口旧钟楼开启铜门，也顺便看看医馆。');
    x.model.draft('铜门紧闭着。');
    expect(await x.engine.runOperation('normal')).toBe(true);
    const ctx = String(x.model.tasks('draft').at(-1)!.input.engineContext);
    expect(ctx).not.toContain('会见医官');
    expect(ctx).toContain('开启铜门');
  });

  it('impactCandidates ignores weak precedes/related edges while still following enables/motivates', () => {
    const base = load(demoRaw());
    // Construct a minimal in-memory LoadedPack view with clean outcomes/edges (no demo combat/arc mutations).
    const mkEv = (id: string, cls: 'FREE' | 'HARD', entity: string) => ({
      ...base.events.get('medic-ambush')!,
      id,
      classification: cls,
      entity_ids: [entity],
      canonical_preconditions: { all: [] },
      outcomes: [{ entity_id: entity, predicate: 'exists', value: false }],
    });
    const events = new Map([
      ['up_weak', mkEv('up_weak', 'FREE', 'harbor')],
      ['up_strong', mkEv('up_strong', 'FREE', 'council')],
      ['hard_target', mkEv('hard_target', 'HARD', 'planet')],
    ]);
    const mkPack = (strongRel: 'enables' | 'motivates') => ({
      ...base,
      events,
      hardEvents: ['hard_target'],
      edgesTo: new Map([
        ['hard_target', [
          { id: 'e1', from: 'up_weak', to: 'hard_target', relation: 'precedes' as const, basis: 'editorial', source_refs: [], note: 'p' },
          { id: 'e2', from: 'up_weak', to: 'hard_target', relation: 'related' as const, basis: 'editorial', source_refs: [], note: 'r' },
          { id: 'e3', from: 'up_strong', to: 'hard_target', relation: strongRel, basis: 'editorial', source_refs: [], note: 's' },
        ]],
      ]),
    });

    const pack = mkPack('enables');
    expect(impactCandidates(pack, null, new Set(['harbor|exists']), new Set()).anchors).toEqual([]);
    expect(impactCandidates(pack, null, new Set(['council|exists']), new Set()).anchors).toEqual(['hard_target']);
    expect(impactCandidates(mkPack('motivates'), null, new Set(['council|exists']), new Set()).anchors).toEqual(['hard_target']);
  });
});
