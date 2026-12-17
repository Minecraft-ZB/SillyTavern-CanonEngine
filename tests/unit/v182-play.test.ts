import { describe, expect, it } from 'vitest';
import { EVAL_ORDER_NOTE } from '../../src/core/runtime/prompts';
import type { OriginalEvent } from '../../src/core/runtime/types';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';
import { at, makeEngine, occ, tick } from './fake';

const first: OriginalEvent = {
  id: 'bell', tick: tick(0, 8), title: '铜门开启', summary: '旧钟楼的铜门开启，暗道显露。',
  source: 'PRIVATE_SOURCE_1', timeNote: 'PRIVATE_TIME_1',
};
const second: OriginalEvent = {
  id: 'letter', tick: tick(0, 9), title: '密函交付', summary: '信使在地下暗道交付密函。',
  causeId: first.id, source: 'PRIVATE_SOURCE_2', timeNote: 'PRIVATE_TIME_2',
};
const opening = '齿轮一响，铜门向内敞开了，露出一条地下暗道。';
const delivery = '信使把密函递到了你手中。';
const candidates = (input: { plan_steps: { step_id: string; action: string }[] }) =>
  input.plan_steps.filter(s => s.step_id.startsWith('order:'));

async function setup(ordered = true) {
  const x = makeEngine();
  // The guessed dates have both passed long before the player arrives.
  await x.engine.bind(chatOnlyWorld(), { startTick: tick(12, 9), mode: 'new' });
  await x.engine.reconcile('ready', { allowModel: false });
  await x.engine.setOriginalLine([first, second], x.engine.campaign()!, undefined,
    ordered ? { version: 1, ids: [first.id, second.id], startId: first.id } : undefined);
  x.model.on('evaluate', input => input.candidate.includes(opening) || input.candidate === delivery, input => {
    const quote = input.candidate.includes(opening) ? opening : delivery;
    const step = candidates(input)[0];
    return {
      occurrences: [occ('o1', quote === opening ? '门扉敞开' : '信件送达', quote)],
      step_enactments: step ? [{ step_id: step.step_id, occurrence_ref: 'o1', quote }] : [],
    };
  });
  return x;
}

async function play(x: ReturnType<typeof makeEngine>, user: string | null, reply: string) {
  const start = x.model.calls.length;
  if (user !== null) x.host.addUser(user);
  x.model.draft(reply);
  expect(await x.engine.runOperation(user === null ? 'swipe' : 'normal')).toBe(true);
  const calls = x.model.calls.slice(start);
  const drafts = calls.filter(c => c.task === 'draft');
  const reviews = calls.filter(c => c.task === 'evaluate' && c.input.candidate === reply);
  expect(drafts).toHaveLength(1);
  expect(reviews).toHaveLength(1);
  return {
    context: drafts[0].input.engineContext as string,
    evidence: drafts[0].input.requiredEvidence as string,
    steps: candidates(reviews[0].input),
    reviewer: reviews[0].messages![0].content,
  };
}

describe('ordered original line through a full conversation', () => {
  it('waits through detours and unsuccessful attempts, then reveals only the next relevant outcome', async () => {
    const x = await setup();
    const detour = '你在集市摆了三天摊，第四天早晨才收起货架。';
    x.model.on('evaluate', input => input.candidate === detour, { scene_end: at(15, 9) });
    const away = await play(x, '旧钟楼改天再去，我去集市摆三天摊。', detour);
    expect(x.engine.current!.replay.state.clock.lo).toBe(tick(15, 9));
    expect(away.context).not.toContain(first.title);
    expect(away.steps).toEqual([]);
    expect(away.reviewer).not.toContain(EVAL_ORDER_NOTE);
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);

    const wait = await play(x, '我到旧钟楼看看。', '门锁锈住了，怎么也推不开。');
    expect(wait.context).toContain(first.title);
    expect(wait.evidence).toContain(first.summary);
    expect(wait.context).not.toContain(second.title);
    expect(wait.context).not.toContain('PRIVATE_');
    expect(wait.steps).toHaveLength(1);
    expect(wait.steps[0].action).toContain(first.title);
    expect(wait.reviewer).toContain(EVAL_ORDER_NOTE);
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);

    const open = await play(x, '我用钥匙打开旧钟楼的门。', opening);
    expect(open.steps[0].step_id).toBe(wait.steps[0].step_id);
    expect(x.engine.originalProgress()?.next?.id).toBe(second.id);
    expect(x.engine.current!.replay.state.enactedSteps.size).toBe(0);

    const receive = await play(x, '进入地下暗道，寻找信使。', delivery);
    expect(receive.evidence).toContain(second.title);
    expect(receive.steps).toHaveLength(1);
    expect(receive.steps[0].step_id).not.toBe(open.steps[0].step_id);
    expect(x.engine.originalProgress()?.next).toBeUndefined();
  });

  it('checks the combined continuation against the original candidate, only once', async () => {
    const x = await setup();
    const open = await play(x, '我用钥匙打开旧钟楼的门。', opening);
    const sentence = '暗道里飘来潮湿的气味。';
    x.model.draft(sentence);
    expect(await x.engine.runOperation('continue')).toBe(true);
    const latest = x.model.tasks('evaluate').at(-1)!.input;
    expect(latest.candidate).toContain(opening);
    expect(latest.candidate).toContain(sentence);
    expect(candidates(latest)).toEqual(open.steps);
    expect(x.engine.originalProgress()?.next?.id).toBe(second.id);
    expect(x.engine.current!.replay.ledger.flatMap(r => r.orderStepIds ?? [])).toEqual([open.steps[0].step_id]);
  });

  it('keeps dated background while withholding nearby inferred dates for a deferred storyline', async () => {
    const x = await setup();
    const dated = { ...first, id: 'fair', tick: tick(12, 10), title: '春季庆典', summary: '广场举办庆典。', timeNote: '日期 · 原文' };
    const rows = [{ ...first, tick: tick(12, 8) }, { ...second, tick: tick(12, 9) }, dated];
    await x.engine.setOriginalLine(rows, x.engine.campaign()!);
    const result = await play(x, '先不去旧钟楼，我要在广场休息。', '广场的长椅还有空位。');
    expect(result.context).toContain(dated.title);
    expect(result.context).not.toContain(first.title);
    expect(result.context).not.toContain(second.title);
    expect(result.steps).toEqual([]);
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);
    x.host.failNextSaves = 1;
    await expect(x.engine.setOriginalOrder(null, x.engine.campaign()!)).rejects.toThrow('simulated save failure');
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);
  });

  it('rebuilds progress from the selected swipe without re-requesting a model on replay', async () => {
    const x = await setup();
    const open = await play(x, '我尝试打开旧钟楼的门。', opening);
    expect(x.engine.originalProgress()?.next?.id).toBe(second.id);
    const stuck = await play(x, null, '锁芯卡住，门纹丝不动。');
    expect(stuck.steps).toEqual(open.steps);
    expect(stuck.evidence).not.toContain(second.title);
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);
    const count = x.model.calls.length;
    const last = x.host.chat.length - 1;
    for (const swipe of [0, 1, 0]) {
      x.host.selectSwipe(last, swipe);
      x.engine.sourceChanged('swipe');
      await x.engine.reconcile('swipe', { allowModel: false });
      expect(x.engine.originalProgress()?.next?.id).toBe(swipe === 0 ? second.id : first.id);
    }
    x.host.remove(last);
    x.engine.sourceChanged('delete');
    await x.engine.reconcile('delete', { allowModel: false });
    expect(x.engine.originalProgress()?.next?.id).toBe(first.id);
    expect(x.model.calls).toHaveLength(count);
  });

  it('keeps the old fixed-time prompt and reviewer unchanged when no order is configured', async () => {
    const x = await setup(false);
    const result = await play(x, '我去旧钟楼转转。', '门前积满落叶。');
    expect(result.context).not.toContain(first.title);
    expect(result.steps).toEqual([]);
    expect(result.reviewer).not.toContain(EVAL_ORDER_NOTE);
  });
});
