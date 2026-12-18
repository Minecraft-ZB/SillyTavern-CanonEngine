import { describe, expect, it } from 'vitest';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { retrieve } from '../../src/core/runtime/context';
import { runGate, type GateInput } from '../../src/core/runtime/gate';
import { DEFAULT_PLAYER_VOICE } from '../../src/core/runtime/voice';
import { at, defaultTask, occ, tick } from './fake';
import { demoRaw, load } from './helpers';

const pack = load(demoRaw());
const step_id = 'order:a65b2c';
const quote = '旧钟楼的大门已经打开。';
const enactment = { step_id, occurrence_ref: 'o1', quote };

function gateInput(): GateInput {
  const index = new WorldIndex(pack, reduce(pack, []));
  const clockTick = tick(1, 9);
  return {
    pack, index, clockTick, text: '海面上风平浪静。' + quote, userText: '我想去钟楼。', userSource: null,
    plan: null, orderStepIds: [step_id], mode: 'draft', forced: false, stagedHard: new Map(),
    claims: [], voice: DEFAULT_PLAYER_VOICE,
    retrieval: retrieve(index, { refs: [], claims: [], sceneEntityIds: [], causalSeedEntityIds: [], freeText: [], checkpointTick: clockTick }),
    evaluation: {
      ...defaultTask('evaluate', {}), scene_end: at(1, 9, 5),
      occurrences: [occ('o1', '钟楼开门', quote), occ('o2', '风平浪静', '海面上风平浪静。')],
      step_enactments: [{ ...enactment }],
    },
  };
}

describe('ordered original story evidence', () => {
  it.each(['gm', 'player'] as const)('links only the evidenced %s beat once without advancing a planner step', origin => {
    const input = gateInput();
    input.evaluation.occurrences[0].origin = origin;
    input.evaluation.step_enactments!.push({ ...enactment });
    const result = runGate(input);
    expect(result.violations).toEqual([]);
    expect(result.enactedSteps).toEqual([]);
    expect(result.records.find(r => r.occurrences?.[0].title === '钟楼开门')?.orderStepIds).toEqual([step_id]);
    expect(result.records.filter(r => r.orderStepIds || r.enactedStepIds)).toHaveLength(1);
  });

  const noEvidence: [string, (g: GateInput) => void][] = [
    ['no order mode', g => { delete g.orderStepIds; }],
    ['locked outcome', g => { g.orderStepIds = ['order:locked']; }],
    ['untrusted step id', g => { g.orderStepIds = ['s1']; g.evaluation.step_enactments![0].step_id = 's1'; }],
    ['no enactment', g => { delete g.evaluation.step_enactments; }],
    ['ambiguous ref', g => { g.evaluation.occurrences[1].ref = 'o1'; }],
    ['missing occurrence ref', g => { g.evaluation.step_enactments![0].occurrence_ref = 'o_missing'; }],
    ['quote not in text', g => { g.evaluation.step_enactments![0].quote = '完全不存在于正文的引文'; }],
    ['punctuation-only quote', g => { g.text += '……'; g.evaluation.step_enactments![0].quote = '……'; }],
    ['only user intent', g => { g.userText = quote; g.text = '海面上风平浪静。'; }],
    ['stitched evidence omitting a negation', g => {
      g.text = '旧钟楼的大门并没有打开。';
      g.evaluation.step_enactments![0].quote = g.evaluation.occurrences[0].quote = '旧钟楼的大门……打开。';
    }],
    ['flashback', g => { g.evaluation.flashback = true; }],
    ['dated backstory', g => { Object.assign(g.evaluation.occurrences[0], { backstory: true, time: at(0, 12) }); }],
    ['undated backstory', g => { g.evaluation.occurrences[0].backstory = true; }],
    ['future event', g => { g.evaluation.occurrences[0].time = { ...at(3, 9), precision: 'minute' }; }],
    ['earlier event', g => { g.evaluation.occurrences[0].time = { ...at(0, 9), precision: 'minute' }; }],
    ['intervention', g => { g.evaluation.occurrences[0].origin = 'intervention'; }],
    ['incomplete', g => { g.evaluation.occurrences[0].disposition = 'ongoing'; }],
    ['rejected candidate', g => { g.evaluation.decision = 'repair'; }],
  ];
  it.each(noEvidence)('keeps progress unchanged for %s', (_, mutate) => {
    const input = gateInput();
    mutate(input);
    const result = runGate(input);
    expect(result.records.flatMap(r => r.orderStepIds ?? [])).toEqual([]);
    expect(result.enactedSteps).toEqual([]);
  });

  it('accepts diverged completions and any valid contiguous verbatim quote from candidate text', () => {
    const input = gateInput();
    input.evaluation.occurrences[0].disposition = 'diverged';
    input.evaluation.step_enactments![0].quote = '大门已经打开';
    const result = runGate(input);
    expect(result.violations).toEqual([]);
    expect(result.records.find(r => r.occurrences?.[0].title === '钟楼开门')?.orderStepIds).toEqual([step_id]);
  });

  it('keeps normal plan steps separate even when the same occurrence proves both', () => {
    const input = gateInput();
    input.plan = {
      planId: 'plan', worldRevision: 1, sourcePrefixHash: '', mode: 'NORMAL', protectedAnchorIds: [], assumptions: [],
      rationale: '', risks: [], inadequacyNote: '', createdAtRevision: 1, status: 'active',
      steps: [{
        step_id: 's1', actors: [], targets: [], earliest: input.clockTick, latest: input.clockTick + 60,
        prerequisites: [], action: quote, intended_effects: [], visibility: 'public', knowers: [],
        depends_on: [], means: 'ordinary', serves_anchor: null, status: 'ready',
      }],
    };
    input.evaluation.step_enactments!.push({ ...enactment, step_id: 's1' });
    const result = runGate(input);
    expect(result.enactedSteps).toEqual(['s1']);
    expect(result.records.find(r => r.orderStepIds)).toMatchObject({ orderStepIds: [step_id], enactedStepIds: ['s1'] });
  });
});
