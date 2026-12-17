import { describe, expect, it } from 'vitest';
import { sha256 } from '../../src/core/domain/util';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { buildPacket, retrieve } from '../../src/core/runtime/context';
import { orderCue, orderProgress, stepKey } from '../../src/core/runtime/original-order';
import type { OriginalEvent, OriginalOrder } from '../../src/core/runtime/types';
import { makeEngine, tick } from './fake';
import { demoRaw, load } from './helpers';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';

function mkRow(id: string, title: string, summary: string, extra: Partial<OriginalEvent> = {}): OriginalEvent {
  return {
    id,
    title,
    summary,
    source: '旧港 · #1 · 第 1 段',
    timeNote: '日期 · 开场对齐推定　时刻 · AI 推定',
    tick: tick(1, 9),
    ...extra,
  };
}

function gmEnact(stepIds: string[], opts: { role?: 'gm' | 'user'; flashback?: boolean; evidenceKind?: 'direct' | 'indirect'; triggerCommitId?: string; undated?: boolean; inProgressOf?: string } = {}) {
  return {
    interp: {
      role: opts.role ?? 'gm',
      flashback: opts.flashback ?? false,
      records: [
        {
          evidenceKind: opts.evidenceKind ?? 'direct',
          triggerCommitId: opts.triggerCommitId,
          orderStepIds: stepIds,
          occurrences: [{ undated: opts.undated, inProgressOf: opts.inProgressOf, origin: 'gm' as const }],
        } as any,
      ],
    },
  };
}

describe('M2: orderProgress lookahead & skipped tracking', () => {
  const rows = [
    mkRow('s0', '登塔', '检查北岸灯塔的旧信号灯。'),
    mkRow('s1', '取钥', '在仓库寻得铜制密匙。'),
    mkRow('s2', '鸣钟', '敲响南岸钟楼的铜铃。'),
    mkRow('s3', '出航', '乘帆船离开旧港。'),
  ];
  const order: OriginalOrder = { version: 1, ids: rows.map(r => r.id), startId: 's0', restart: 'run-1' };

  it('pins the exact stepKey sha256 formula without changing it', () => {
    const r = rows[0];
    const expected = 'order:' + sha256(JSON.stringify([order.restart, r.id, r.title, r.summary])).slice(0, 24);
    expect(stepKey(r, order)).toBe(expected);
  });

  it('keeps single-pointer semantics when lookahead=0 and tracks out-of-order completion when lookahead=2', () => {
    const k0 = stepKey(rows[0], order);
    const k1 = stepKey(rows[1], order);
    const k2 = stepKey(rows[2], order);
    const k3 = stepKey(rows[3], order);

    // lookahead=0 ignores s2 until s0 & s1 are done
    const p0 = orderProgress(rows, order, [gmEnact([k2])]);
    expect(p0.done.size).toBe(0);
    expect(p0.at).toBe(0);
    expect(p0.next?.id).toBe('s0');
    expect(p0.skipped.size).toBe(0);
    expect(p0.window.map(r => r.id)).toEqual(['s0']);

    // lookahead=2 ignores s3 when s0..s2 are all still undone; records s2 in done, keeps s0 & s1 in skipped (not done)
    const p2 = orderProgress(rows, order, [gmEnact([k3]), gmEnact([k2])], 2);
    expect([...p2.done]).toEqual(['s2']);
    expect(p2.at).toBe(0);
    expect(p2.next?.id).toBe('s0');
    expect([...p2.skipped]).toEqual(['s0', 's1']);
    expect(p2.window.map(r => r.id)).toEqual(['s0', 's1', 's3']);

    // once s2 is done, s3 enters the 3-item undone window [s0, s1, s3] on the subsequent turn
    const p2Shift = orderProgress(rows, order, [gmEnact([k2]), gmEnact([k3])], 2);
    expect([...p2Shift.done]).toEqual(['s2', 's3']);
    expect([...p2Shift.skipped]).toEqual(['s0', 's1']);

    // flashback / user / indirect / triggerCommitId / undated do not advance progress
    const ignored = orderProgress(rows, order, [
      gmEnact([k0], { role: 'user' }),
      gmEnact([k0], { flashback: true }),
      gmEnact([k0], { evidenceKind: 'indirect' }),
      gmEnact([k0], { triggerCommitId: 'c1' }),
      gmEnact([k0], { undated: true }),
      gmEnact([k0], { inProgressOf: 'o1' }),
    ], 2);
    expect(ignored.done.size).toBe(0);
    expect(ignored.at).toBe(0);

    // completing s0 moves at to 1 (s1 remains skipped); completing s1 advances past s2 straight to s3
    const pMid = orderProgress(rows, order, [gmEnact([k2]), gmEnact([k0])], 2);
    expect(pMid.at).toBe(1);
    expect(pMid.next?.id).toBe('s1');
    expect([...pMid.skipped]).toEqual(['s1']);

    const pAll = orderProgress(rows, order, [gmEnact([k2]), gmEnact([k0]), gmEnact([k1])], 2);
    expect(pAll.at).toBe(3);
    expect(pAll.next?.id).toBe('s3');
    expect(pAll.skipped.size).toBe(0);
    expect(pAll.window.map(r => r.id)).toEqual(['s3']);
  });

  it('returns empty window and skipped when startId is absent', () => {
    const p = orderProgress(rows, { ...order, startId: 'missing' }, [], 2);
    expect(p.at).toBe(-1);
    expect(p.start).toBe(-1);
    expect(p.next).toBeUndefined();
    expect(p.window).toEqual([]);
    expect(p.skipped.size).toBe(0);
  });
});

describe('M2: orderCue lookahead, blocking, topic matching, summary & actors', () => {
  const r0 = mkRow('s0', '塔顶会面', '守塔人林岚在北岸灯塔等候。', { participants: ['林岚'] } as any);
  const r1 = mkRow('s1', '码头交接', '周澈在渡口移交航海图。', { actors: ['周澈'] });
  const r2 = mkRow('s2', '议事厅表决', '陈默在议事厅宣读航行令。', { actors: ['陈默'] });
  const rows = [r0, r1, r2];
  const order: OriginalOrder = { version: 1, ids: ['s0', 's1', 's2'], startId: 's0' };

  it('skips blocked beat and picks next unblocked beat in window, reporting blocked reasons', () => {
    const progress = orderProgress(rows, order, [], 2);
    const cue = orderCue(rows, order, progress, {
      tick: tick(2, 9),
      player: '我走到渡口寻找周澈拿航海图。',
      recent: '',
      names: ['周澈'],
      lookahead: 2,
      checkBlocked: row => row.id === 's0'
        ? { blocked: true, reason: '关键人物林岚已死亡', deadParticipants: ['林岚'] }
        : { blocked: false },
    });
    expect(cue.blocked).toEqual([{ id: 's0', reason: '关键人物林岚已死亡' }]);
    expect(cue.step?.step_id).toBe(stepKey(r1, order));
    expect(cue.steps?.map(s => s.step_id)).toEqual([stepKey(r1, order)]);
    expect(cue.note).toContain('码头交接');
    expect(cue.note).not.toContain('塔顶会面');
  });

  it('holds with blocked list when every beat in the lookahead window is blocked', () => {
    const progress = orderProgress(rows, order, [], 1);
    const cue = orderCue(rows, order, progress, {
      tick: tick(2, 9),
      player: '去灯塔和渡口看看。',
      recent: '',
      names: [],
      lookahead: 1,
      checkBlocked: row => ({ blocked: true, reason: row.title + '前提未满足' }),
    });
    expect(cue.note).toBe('');
    expect(cue.step).toBeUndefined();
    expect(cue.steps).toBeUndefined();
    expect(cue.reason).toContain('均被前因或人物状态阻断');
    expect(cue.blocked).toHaveLength(2);
    expect(cue.blocked?.map(b => b.id)).toEqual(['s0', 's1']);
  });

  it('includes only scene-relevant unblocked beats in steps and does not spoil later beats in note', () => {
    const progress = orderProgress(rows, order, [], 2);
    const oneMatch = orderCue(rows, order, progress, {
      tick: tick(2, 9),
      player: '我先去灯塔。',
      recent: '',
      names: [],
      lookahead: 2,
    });
    expect(oneMatch.steps?.map(s => s.step_id)).toEqual([stepKey(r0, order)]);
    expect(oneMatch.note).toContain('塔顶会面');
    expect(oneMatch.note).not.toContain('码头交接');

    const twoMatches = orderCue(rows, order, progress, {
      tick: tick(2, 9),
      player: '林岚在灯塔提到周澈正在渡口等我们。',
      recent: '',
      names: ['林岚', '周澈'],
      lookahead: 2,
    });
    expect(twoMatches.step?.step_id).toBe(stepKey(r0, order));
    expect(twoMatches.steps?.map(s => s.step_id)).toEqual([stepKey(r0, order), stepKey(r1, order)]);
    expect(twoMatches.note).toContain('塔顶会面');
    expect(twoMatches.note).not.toContain('码头交接');

    const noLookahead = orderCue(rows, order, progress, {
      tick: tick(2, 9),
      player: '林岚在灯塔提到周澈正在渡口等我们。',
      recent: '',
      names: ['林岚', '周澈'],
      lookahead: 0,
    });
    expect(noLookahead.step?.step_id).toBe(stepKey(r0, order));
    expect(noLookahead.steps).toBeUndefined();
  });

  it('matches 2-char Chinese places/items while filtering stop-2-grams, particles, and boilerplate header', () => {
    const itemRow = mkRow(
      'bell',
      '信号',
      '原作参考（原作进程·银港章节起点）\n我们准备明天继续一起检查铜铃，但是没有发现什么。',
    );
    const singleOrder: OriginalOrder = { version: 1, ids: ['bell'], startId: 'bell' };
    const p = orderProgress([itemRow], singleOrder, []);

    const stopOnly = orderCue([itemRow], singleOrder, p, {
      tick: tick(2, 9),
      player: '我们今天准备继续一起看看，但是没有发现什么。',
      recent: '然后明天之后觉得知道说道。',
      names: [],
    });
    expect(stopOnly.step).toBeUndefined();

    const boilerplateOnly = orderCue([itemRow], singleOrder, p, {
      tick: tick(2, 9),
      player: '聊聊银港章节和原作参考。',
      recent: '',
      names: [],
    });
    expect(boilerplateOnly.step).toBeUndefined();

    const twoCharHit = orderCue([itemRow], singleOrder, p, {
      tick: tick(2, 9),
      player: '拿起铜铃摇晃一下。',
      recent: '',
      names: [],
    });
    expect(twoCharHit.step?.step_id).toBe(stepKey(itemRow, singleOrder));

    const placeRow = mkRow('port', '渡口', '我到了苍渡的门。');
    const portOrder: OriginalOrder = { version: 1, ids: ['port'], startId: 'port' };
    const pp = orderProgress([placeRow], portOrder, []);
    expect(orderCue([placeRow], portOrder, pp, { tick: tick(2, 9), player: '我到了广场的门。', recent: '', names: [] }).step).toBeUndefined();
    expect(orderCue([placeRow], portOrder, pp, { tick: tick(2, 9), player: '我到了苍渡。', recent: '', names: [] }).step?.step_id).toBe(stepKey(placeRow, portOrder));
  });

  it('builds structured summary up to 1200 chars and populates actors with deduplication or scene fallback', () => {
    const longPlain = '灯塔守望记录：' + '海风吹拂着礁石与栈桥，远方传来低沉的汽笛声。'.repeat(60);
    expect(longPlain.length).toBeGreaterThan(1200);
    const plainRow = mkRow('plain', '长记录', longPlain);
    const plainOrder: OriginalOrder = { version: 1, ids: ['plain'], startId: 'plain' };
    const plainCue = orderCue([plainRow], plainOrder, orderProgress([plainRow], plainOrder, []), {
      tick: tick(2, 9),
      player: '去灯塔看看。',
      recent: '',
      names: ['海风', '甲'],
    });
    const plainContent = JSON.parse(plainCue.step!.action) as string[];
    expect(plainContent[1].length).toBe(1200);
    expect(plainCue.step!.actors).toEqual(['海风']);

    const richRow = mkRow('rich', '风暴防线', 'A'.repeat(1050) + '灯塔', {
      trigger: '夜潮漫过外堤',
      beats: ['封锁闸门', '点燃备用信标'],
      stateChanges: ['外堤受损', '航道暂时关闭'],
      locations: ['北岸灯塔', '外堤闸口'],
      actors: ['林岚', '周澈'],
      participants: ['周澈', '陈默'],
    } as any);
    const richOrder: OriginalOrder = { version: 1, ids: ['rich'], startId: 'rich' };
    const richCue = orderCue([richRow], richOrder, orderProgress([richRow], richOrder, []), {
      tick: tick(2, 9),
      player: '前往灯塔检查防线。',
      recent: '',
      names: ['林岚', '路人甲'],
    });
    const richSummary = (JSON.parse(richCue.step!.action) as string[])[1];
    expect(richSummary.length).toBeLessThanOrEqual(1200);
    expect(richSummary).toContain('触发：夜潮漫过外堤');
    expect(richSummary).toContain('关键节点：封锁闸门；点燃备用信标');
    expect(richSummary).toContain('状态变化：外堤受损；航道暂时关闭');
    expect(richSummary).toContain('地点：北岸灯塔、外堤闸口');
    expect(richCue.step!.actors).toEqual(['林岚', '周澈', '陈默']);
  });
});

describe('M2: overview-edit originalEdges enforcement', () => {
  async function setupEngine(edges: { from: string; to: string; relation: string }[], ordered = true) {
    const { engine, host } = makeEngine();
    host.chat[0].role = 'system';
    await engine.bind(JSON.stringify(demoRaw()), { startTick: tick(0, 9), mode: 'new' });
    await engine.reconcile('ready', { allowModel: false });
    const c = engine.campaign()! as any;
    const ids = ['序章', '当前', '甲幕', '乙幕', '丙幕'];
    const rows: OriginalEvent[] = ids.map((id, i) => ({
      id,
      title: id,
      tick: tick(0, 8 + i),
      source: 'test',
      summary: id + '内容',
      timeNote: '日期 · 推定',
    }));
    await engine.setOriginalLine(rows, c, [], ordered ? { version: 1, ids, startId: '当前' } : null);
    c.originalEdges = edges;
    return { engine, c };
  }

  it.each(['precedes', 'requires', 'causes'])('blocks reversing a %s edge', async relation => {
    const { engine } = await setupEngine([{ from: '甲幕', to: '乙幕', relation }]);
    expect(() => engine.previewOverviewEdit([{ kind: 'move', originalId: '乙幕', targetId: '甲幕', position: 'before' }]))
      .toThrow('解除前因');
  });

  it('allows reordering across motivates, may_affect, and depends_on edges even when bidirectional', async () => {
    const { engine } = await setupEngine([
      { from: '甲幕', to: '乙幕', relation: 'motivates' },
      { from: '乙幕', to: '甲幕', relation: 'may_affect' },
      { from: '乙幕', to: '丙幕', relation: 'depends_on' },
    ]);
    const preview = engine.previewOverviewEdit([
      { kind: 'move', originalId: '丙幕', targetId: '甲幕', position: 'before' },
    ]);
    expect(preview.order?.ids).toEqual(['序章', '当前', '丙幕', '甲幕', '乙幕']);
  });

  it('rejects cycles in ordered originalEdges and mixed cycles with new causeId edits', async () => {
    const direct = await setupEngine([
      { from: '甲幕', to: '乙幕', relation: 'requires' },
      { from: '乙幕', to: '甲幕', relation: 'causes' },
    ]);
    expect(() => direct.engine.previewOverviewEdit([])).toThrow('循环');

    const mixed = await setupEngine([{ from: '甲幕', to: '乙幕', relation: 'precedes' }], false);
    mixed.c.originalLine.find((r: OriginalEvent) => r.id === '甲幕').tick = tick(0, 20);
    expect(() => mixed.engine.previewOverviewEdit([{ kind: 'cause', originalId: '甲幕', causeId: '乙幕' }]))
      .toThrow('循环');
  });

  it('invalidates preview stamp when originalEdges changes before save', async () => {
    const { engine, c } = await setupEngine([{ from: '甲幕', to: '乙幕', relation: 'motivates' }]);
    const preview = engine.previewOverviewEdit([
      { kind: 'move', originalId: '丙幕', targetId: '乙幕', position: 'before' },
    ]);
    c.originalEdges = [{ from: '乙幕', to: '丙幕', relation: 'requires' }];
    await expect(engine.saveOverviewEdit(preview, true)).rejects.toThrow('变化');
  });
});

describe('M2: context buildPacket PACK COVERAGE ENDED suppression', () => {
  function packetFor(packRaw: any, hasOriginalLine?: boolean) {
    const pack = load(packRaw);
    const state = reduce(pack, []);
    const index = new WorldIndex(pack, state);
    const pastEnd = pack.coverage.end + 1440;
    const retrieval = retrieve(index, {
      refs: [],
      claims: [],
      sceneEntityIds: [],
      causalSeedEntityIds: [],
      freeText: [],
      checkpointTick: pastEnd,
    });
    return buildPacket({
      pack,
      index,
      retrieval,
      checkpointTick: pastEnd,
      origin: null,
      sceneLabel: '',
      playerScope: [],
      plan: null,
      forced: false,
      stagedNotes: [],
      opportunities: [],
      budgetChars: 60000,
      horizon: 0,
      hasOriginalLine,
    } as any);
  }

  it('keeps warning for non-empty pack without originalLine, suppresses for empty pack or hasOriginalLine=true', () => {
    const withEvents = demoRaw() as any;
    expect(packetFor(withEvents).text).toContain('PACK COVERAGE ENDED');
    expect(packetFor(withEvents, true).text).not.toContain('PACK COVERAGE ENDED');

    const emptyPack = JSON.parse(chatOnlyWorld());
    expect(packetFor(emptyPack).text).not.toContain('PACK COVERAGE ENDED');
  });
});
