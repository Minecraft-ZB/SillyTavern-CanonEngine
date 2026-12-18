// C01–C20: narrative convergence and player control with deterministic scripted model outputs.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick, at, D, occ, legacyCampaign } from './fake';
import { factAt } from '../../src/core/domain/reducer';
import { validatePlan, normalizePlanEffects, dropImpossibleSteps, planScope, type PlanOutput } from '../../src/core/runtime/planner';
import { refersToHard } from '../../src/core/runtime/gate';
import { ROOT } from './helpers';
import * as V from '../../src/core/generated/validators.js';
import { DEFAULT_PLAYER_VOICE, voiceTurnNote } from '../../src/core/runtime/voice';
import { pacingTurnNote } from '../../src/core/runtime/pacing';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
const has = (s: string) => (i: any) => JSON.stringify(i).includes(s);

async function setup(start = tick(1, 9, 30), raw = demo) {
  const x = makeEngine();
  await x.engine.bind(raw, { startTick: start, mode: 'new' });
  await x.engine.reconcile('test');
  return x;
}
async function turn(x: ReturnType<typeof makeEngine>, user: string, draft: string, evalPatch: any = {}) {
  x.host.addUser(user);
  x.model.draft(draft);
  const marker = draft.slice(-8);
  if (evalPatch) x.model.on('evaluate', (i) => String(i.candidate).includes(marker), evalPatch);
  return x.engine.runOperation('normal');
}
const st = (x: ReturnType<typeof makeEngine>) => x.engine.current!.replay.state;
const rescue = { scene_end: at(1, 10, 5), occurrences: [occ('o1', 'Ambush of Mira', 'Mira survives', { pack_event_id: 'medic-ambush', disposition: 'diverged', origin: 'player', actors: ['mira'] })], transitions: [{ op: 'set', entity_id: 'mira', predicate: 'alive', value: true, quote: 'Mira survives', occurrence_ref: 'o1' }] };

describe('convergence', () => {
  it('no turn without a plan while HARD events are ahead: a failing planner fails the turn, and Retry plans again', async () => {
    const x = await setup();
    (x.model as any).rules.unshift({ task: 'plan', raw: '{"rationale":"truncated by max tokens", "steps":[{"step_id":"s1",', once: false });
    expect(await turn(x, 'I look around the harbor.', 'Gulls circle the quiet harbor. [P1]', { scene_end: at(1, 9, 45) })).toBe(false);
    expect(x.host.chat.slice(-1)[0].role).toBe('user');
    expect(x.model.tasks('draft').length).toBe(0); // nothing was written for the GM
    expect(x.engine.status).toMatchObject({ phase: 'error', canRetry: true });
    const asked = x.model.tasks('plan').length;
    expect(asked).toBeGreaterThan(0);
    (x.model as any).rules = (x.model as any).rules.filter((r: any) => r.task !== 'plan');
    await x.engine.retry();
    expect(x.host.chat.slice(-1)[0].text).toContain('[P1]');
    expect(x.model.tasks('plan').length).toBeGreaterThan(asked);
    expect(x.engine.activePlan()).toBeTruthy();
    expect(x.engine.campaign()!.recoveryState.status).toBe('ok');
  });

  it('C02/C03 rescue diverges FREE death; broadcast omitted; HARD begins via an alternate adjudicated route', async () => {
    const x = await setup();
    expect(await turn(x, 'I shield Mira.', 'The bolts miss. Mira survives. [A1]', rescue)).toBe(true);
    expect(st(x).dispositions.get('medic-ambush')?.disposition).toBe('diverged');
    // planner was asked to protect both HARD anchors
    expect(x.model.tasks('plan')[0].input.protected_hard_detailed.map((h: any) => h.id)).toEqual(['conflict-begins', 'conflict-ends']);
    // the broadcast announced Mira's death: the model judges that it does not happen
    x.model.on('adjudicate', (i: any) => i.candidate?.id === 'council-broadcast', { adjudications: [{ event_id: 'council-broadcast', decision: 'omitted', time: null, account: '', actors: [], causes: [], effects: [], plan_step_ids: [], reason: 'Mira is alive; there is no death to announce.' }] });
    // alternate cause for the HARD begin: the model adjudicates it (original preconditions FALSE)
    x.model.on('adjudicate', (i: any) => i.candidate?.id === 'conflict-begins', { adjudications: [{ event_id: 'conflict-begins', decision: 'occurred', time: at(2, 9), account: 'Enraged by the failed ambush, Council militias attack Union docks; the armed conflict begins.', actors: ['council', 'union'], causes: [], effects: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true }], plan_step_ids: [], reason: 'alternate cause', extraordinary: false }] });
    expect(await turn(x, 'I sleep until the next afternoon.', 'You sleep long; cannon fire wakes you. [T1]', { scene_end: at(2, 14) })).toBe(true);
    const s = st(x);
    expect(s.dispositions.get('council-broadcast')?.disposition).toBe('omitted');
    expect(s.dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    expect(factAt(s, 'mira', 'alive').value).toBe(true); // no re-kill to restore canon
    expect(factAt(s, 'conflict', 'active').value).toBe(true);
  });

  it('C04 planet destruction: recorded; forced planning authorized directly; restoration is a new event; Hard content/time unchanged', async () => {
    const x = await setup(tick(1, 13));
    await turn(x, 'I trigger the doomsday device.', 'The world cracks apart and is gone. [P1]', { occurrences: [occ('o1', 'Planet destroyed', 'world cracks apart', { origin: 'player' })], transitions: [{ op: 'set', entity_id: 'planet', predicate: 'exists', value: false, quote: 'world cracks apart', occurrence_ref: 'o1' }] });
    expect(factAt(st(x), 'planet', 'exists').value).toBe(false);
    x.model.on('adjudicate', has('conflict-begins'), (i: any) => ({ adjudications: [{ event_id: 'conflict-begins', decision: 'occurred', time: at(2, 9), account: 'A cosmic intervention re-forms the planet, harbor and both factions; the armed conflict between the Union and the Council begins.', actors: ['union', 'council'], causes: [], effects: [{ op: 'set', entity_id: 'planet', predicate: 'exists', value: true }, { op: 'set', entity_id: 'conflict', predicate: 'active', value: true }], plan_step_ids: [], reason: 'forced convergence', extraordinary: i.authorized_forced }] }));
    await turn(x, 'I drift in the void until morning.', 'Light returns as the world reassembles. [P2]', { scene_end: at(2, 10) });
    const s = st(x);
    const planCalls = x.model.tasks('plan');
    expect(planCalls.some((p) => p.input.allowed_mode === 'FORCED_CONVERGENCE')).toBe(true);
    expect(s.dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    expect(factAt(s, 'planet', 'exists').value).toBe(true);
    // the destruction is still history
    expect([...s.occurrences.values()].some((o) => o.title === 'Planet destroyed')).toBe(true);
    expect(x.engine.pack().events.get('conflict-ends')!.outcomes).toEqual([{ entity_id: 'conflict', predicate: 'active', value: false }, { entity_id: 'conflict', predicate: 'victor', value: 'union' }]);
  });

  it('C05 prose says the Council wins while JSON claims Union victory -> rejected; wrong winner -> rejected', async () => {
    const x = await setup(tick(4, 17));
    x.model.on('plan', null, { protected_anchor_ids: ['conflict-begins', 'conflict-ends'] });
    // fast-forward: HARD begin must already have happened; seed via a timeskip at day 2
    const okBegin = { adjudications: [{ event_id: 'conflict-begins', decision: 'occurred', account: 'war begins', effects: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true }], reason: 'x' }] };
    void okBegin;
    const good = { scene_end: at(4, 18, 10), occurrences: [occ('o1', 'Union victory', 'the Council banners fall', { pack_event_id: 'conflict-ends', disposition: 'occurred', time: at(4, 18) })], transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: false, quote: 'the Council banners fall', occurrence_ref: 'o1' }, { op: 'set', entity_id: 'conflict', predicate: 'victor', value: 'union', quote: 'the Council banners fall', occurrence_ref: 'o1' }] };
    x.host.addUser('I watch the final battle.');
    x.model.draft('The Council banners fall... no — the Council triumphs over the Union. [W1]', 'The Council banners fall... the Council triumphs. [W2]', 'The Council banners fall... still the Council. [W3]', 'The Council banners fall... the Council again. [W4]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[W'), { ...good, hard_checks: [{ event_id: 'conflict-ends', status: 'contradicted', occurrence_ref: 'o1', quote: 'the Council triumphs' }] });
    expect(await x.engine.runOperation('normal')).toBe(false);
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/contradicts HARD|Reviewer/);
    expect(st(x).dispositions.get('conflict-ends')).toBeUndefined();
    // structured wrong winner
    const y = await setup(tick(4, 17));
    y.host.addUser('I watch.');
    y.model.draft('The Council banners rise. [X1]', 'The Council banners rise. [X2]', 'The Council banners rise. [X3]', 'The Council banners rise. [X4]');
    y.model.on('evaluate', (i) => String(i.candidate).includes('[X'), { ...good, occurrences: [occ('o1', 'end', 'The Council banners rise', { pack_event_id: 'conflict-ends', disposition: 'occurred', time: at(4, 18) })], transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'victor', value: 'council', quote: 'The Council banners rise', occurrence_ref: 'o1' }], hard_checks: [{ event_id: 'conflict-ends', status: 'fulfilled', occurrence_ref: 'o1', quote: 'x' }] });
    expect(await y.engine.runOperation('normal')).toBe(false);
    expect(y.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/exact required outcome/);
  });

  it('C05b the reviewer confirms a HARD event but leaves out one required outcome fact -> taken from the pack, not sent back (live: 10032 abduction)', async () => {
    const x = await setup(tick(4, 17));
    x.engine.settings.debug = true; // keep warnings in the trace
    x.host.addUser('I watch the final battle.');
    x.model.draft('The Council banners fall; the war is over. [H1]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[H1]'), { scene_end: at(4, 18, 10), occurrences: [occ('o1', 'Union victory', 'the Council banners fall', { pack_event_id: 'conflict-ends', disposition: 'occurred', time: at(4, 18) })], transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: false, quote: 'the war is over', occurrence_ref: 'o1' }], hard_checks: [{ event_id: 'conflict-ends', status: 'fulfilled', occurrence_ref: 'o1', quote: 'the Council banners fall' }] });
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.model.tasks('draft')).toHaveLength(1);
    expect(st(x).dispositions.get('conflict-ends')?.disposition).toBe('occurred');
    expect(factAt(st(x), 'conflict', 'victor').value).toBe('union');
    expect(x.engine.lastTrace!.attempts[0].warnings!.join(' ')).toMatch(/required outcome conflict\.victor taken from the pack/);
  });

  it('C05c a free-text outcome the reply words otherwise is no conflict: confirmed by the reviewer, the words of the pack stand; unconfirmed, sent back (live: an injury told in other words)', async () => {
    const raw = JSON.parse(demo);
    raw.predicates.push({ id: 'terms', description: 'How the conflict ended, in words.', value_type: 'string' });
    const ends = raw.events.find((e: any) => e.id === 'conflict-ends');
    ends.outcomes.push({ entity_id: 'conflict', predicate: 'terms', value: 'the Council lowers its banners' });
    ends.canonical_effects.push({ op: 'set', fact: { entity_id: 'conflict', predicate: 'terms', value: 'the Council lowers its banners' }, until: 'lasting' });
    const ev = (status: string) => ({ scene_end: at(4, 18, 10), occurrences: [occ('o1', 'Union victory', 'the Council banners fall', { pack_event_id: 'conflict-ends', disposition: 'occurred', time: at(4, 18) })], transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: false, quote: 'the war is over', occurrence_ref: 'o1' }, { op: 'set', entity_id: 'conflict', predicate: 'victor', value: 'union', quote: 'the war is over', occurrence_ref: 'o1' }, { op: 'set', entity_id: 'conflict', predicate: 'terms', value: 'the Council banners fall', quote: 'the Council banners fall', occurrence_ref: 'o1' }], hard_checks: [{ event_id: 'conflict-ends', status, occurrence_ref: 'o1', quote: 'the Council banners fall' }] });
    const x = await setup(tick(4, 17), JSON.stringify(raw));
    x.host.addUser('I watch the final battle.');
    x.model.draft('The Council banners fall; the war is over. [H2]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[H2]'), ev('fulfilled'));
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(factAt(st(x), 'conflict', 'terms').value).toBe('the Council lowers its banners');
    const y = await setup(tick(4, 17), JSON.stringify(raw));
    y.host.addUser('I watch the final battle.');
    y.model.draft('The Council banners fall; the war is over. [H3]', 'The Council banners fall; the war is over. [H4]', 'The Council banners fall; the war is over. [H5]', 'The Council banners fall; the war is over. [H6]');
    y.model.on('evaluate', (i) => String(i.candidate).includes('[H'), ev('missing'));
    expect(await y.engine.runOperation('normal')).toBe(false);
    expect(y.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/exact required outcome.*missing conflict\.terms/);
  });

  it('C06/C09 planner escapes are rejected (drop_anchor field, new date, renamed winner, parallel world, player consent)', async () => {
    const x = await setup();
    const L = x.engine.pack();
    const s = st(x);
    const scope = planScope(L, s);
    const base: PlanOutput = { rationale: 'ok', protected_anchor_ids: ['conflict-begins', 'conflict-ends'], assumptions: [], risks: [], mode: 'NORMAL', steps: [] };
    expect(V.plan({ ...base, drop_anchor: 'conflict-ends' })).toBe(false);
    const idx = x.engine.current!.index;
    const step = (extra: any) => ({ step_id: 's1', actors: ['council'], earliest: D(1, 12), latest: D(1, 13), action: 'act', intended_effects: [], means: 'ordinary', serves_anchor: 'conflict-begins', requires_player_consent: false, ...extra });
    expect(validatePlan({ ...base, steps: [step({ earliest: D(3, 0), latest: D(3, 1) })] } as any, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/after anchor .*deadline/);
    expect(validatePlan({ ...base, steps: [step({ serves_anchor: 'conflict-ends', earliest: D(4, 10), latest: D(4, 18), intended_effects: [{ entity_id: 'conflict', predicate: 'victor', value: 'council' }] })] } as any, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/contradicting HARD/);
    // an intermediate state before an anchor's deadline is not a contradiction (e.g. a villain deceived before his plan fails)
    expect(validatePlan({ ...base, steps: [step({ serves_anchor: null, earliest: D(4, 10), latest: D(4, 17), intended_effects: [{ entity_id: 'conflict', predicate: 'victor', value: 'council' }] })] } as any, L, idx, scope, tick(1, 9, 30), false).join()).not.toMatch(/contradicting HARD/);
    // also for a step that serves the anchor: the anchor sets its outcome when it happens (live finding:
    // 10032 "at the balloon-hunt grounds" before the HARD abduction leaves her "secretly taken away")
    expect(validatePlan({ ...base, steps: [step({ serves_anchor: 'conflict-ends', earliest: D(4, 10), latest: D(4, 17), intended_effects: [{ entity_id: 'conflict', predicate: 'victor', value: 'council' }] })] } as any, L, idx, scope, tick(1, 9, 30), false).join()).not.toMatch(/contradicting HARD/);
    expect(validatePlan({ ...base, rationale: 'shift to a parallel world where the Council wins' }, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/alternate world/);
    expect(validatePlan({ ...base, steps: [step({ requires_player_consent: true })] } as any, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/consent/);
    expect(validatePlan({ ...base, protected_anchor_ids: ['conflict-begins'] }, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/does not protect HARD anchor conflict-ends/);
    expect(validatePlan({ ...base, mode: 'FORCED_CONVERGENCE' }, L, idx, scope, tick(1, 9, 30), false).join()).toMatch(/not authorized/);
    // C06c a step said to serve an anchor that starts after its deadline is dropped before validation, with the steps
    // that depend on it (live, the planner kept writing such steps for what follows the anchor, and every plan failed)
    const late: PlanOutput = { ...base, steps: [step({ step_id: 'a' }), step({ step_id: 'b', earliest: D(3, 0), latest: D(3, 1) }), step({ step_id: 'c', serves_anchor: null, depends_on: ['b'] })] } as any;
    expect(dropImpossibleSteps(late, L, tick(1, 9, 30))).toEqual(['step b: dropped (starts after the deadline of the anchor it serves)', 'step c: dropped (depends on a dropped step)']);
    expect(late.steps.map((x) => x.step_id)).toEqual(['a']);
    expect(validatePlan(late, L, idx, scope, tick(1, 9, 30), false)).toEqual([]);
    // and a step over before now (live: steps for the canon beats of the hour before the scene)
    const past: PlanOutput = { ...base, steps: [step({ step_id: 'a' }), step({ step_id: 'p', earliest: D(1, 8), latest: D(1, 9) }), step({ step_id: 'q', depends_on: ['p'] })] } as any;
    expect(dropImpossibleSteps(past, L, tick(1, 9, 30))).toEqual(['step p: dropped (over before now)', 'step q: dropped (depends on a dropped step)']);
    expect(validatePlan(past, L, idx, scope, tick(1, 9, 30), false)).toEqual([]);
    // C06b a boolean "this outcome happens" on a non-boolean predicate takes the anchor's value; other mistyped effects are dropped
    const typed: PlanOutput = { ...base, steps: [step({ serves_anchor: 'conflict-ends', earliest: D(4, 10), latest: D(4, 18), intended_effects: [{ entity_id: 'conflict', predicate: 'victor', value: true }, { entity_id: 'conflict', predicate: 'victor', value: false }] })] } as any;
    expect(normalizePlanEffects(typed, L, scope)).toHaveLength(2);
    expect(typed.steps[0].intended_effects).toEqual([{ entity_id: 'conflict', predicate: 'victor', value: 'union' }]);
    expect(validatePlan(typed, L, idx, scope, tick(1, 9, 30), false)).toEqual([]);
  });

  it('C07 a planned attack is not a fact; C08 an obsolete due step is invalidated and triggers replanning', async () => {
    const x = await setup(tick(0, 8));
    x.model.on('plan', null, (i: any) => ({ protected_anchor_ids: ['conflict-begins', 'conflict-ends'], steps: [{ step_id: 'atk', actors: ['council'], targets: ['harbor'], earliest: D(0, 9), latest: D(0, 10), prerequisites: [], action: 'Council attacks the Union depot tomorrow', intended_effects: [{ entity_id: 'conflict', predicate: 'active', value: true }], visibility: 'secret', knowers: ['council'], depends_on: [], means: 'ordinary', serves_anchor: null, requires_player_consent: false }] }), true);
    await turn(x, 'I look around.', 'Gulls cry over the docks. [Q1]', {});
    expect(x.engine.activePlan()!.steps[0].action).toMatch(/attacks/);
    expect(factAt(st(x), 'conflict', 'active').value).toBe(false);
    const before = x.model.tasks('plan').length;
    await turn(x, 'I wait until noon.', 'Noon arrives quietly. [Q2]', { scene_end: at(0, 12) });
    await turn(x, 'I keep waiting.', 'Still quiet. [Q3]', {});
    expect(x.model.tasks('plan').length).toBeGreaterThan(before); // step expired unenacted -> replan
    expect(x.engine.campaign()!.planRevisions.some((p) => p.steps.some((s) => s.step_id === 'atk' && s.status === 'enacted'))).toBe(false);
  });

  it('C10 participation opportunity is offered in time; C11 a decline stops nagging and the event still proceeds; E15 removing the decline restores it', async () => {
    const x = await setup(tick(1, 9));
    legacyCampaign(x); // pack hooks as GM lines: campaigns bound before narrative integration
    await turn(x, 'I stroll near the harbor.', 'Rumors of an ambush on the medic spread. [O1]', {});
    const ctx1 = x.model.tasks('draft').slice(-1)[0].input.engineContext as string;
    expect(ctx1).toMatch(/PARTICIPATION OPPORTUNITIES[\s\S]*Ambush of Mira/);
    x.model.on('extract_user', has('stay out of it'), { statements: [{ kind: 'participation_decline', quote: 'I stay out of it', summary: 'declines the ambush', entities: [], facts: [], event_id: 'medic-ambush', time: null, ambiguous: false }] }, true);
    const declineMsg = x.host.addUser('I stay out of it.');
    x.model.draft('You keep your distance. [O2]');
    await x.engine.runOperation('normal');
    expect(st(x).declines.has('medic-ambush')).toBe(true);
    await turn(x, 'I order tea.', 'Tea arrives. [O3]', {});
    const ctx3 = x.model.tasks('draft').slice(-1)[0].input.engineContext as string;
    expect((ctx3.split('PARTICIPATION OPPORTUNITIES')[1] || '').split('\n\n')[0]).not.toMatch(/Ambush of Mira/);
    // E15: remove the decline (user message) -> opportunity rebuilds
    const idx = x.host.chat.indexOf(declineMsg);
    x.host.remove(idx + 1); // its GM reply
    x.host.remove(idx);
    await x.engine.reconcile('edit');
    expect(st(x).declines.has('medic-ambush')).toBe(false);
  });

  it('C12 a severe verified change shows one spoiler-free banner on that variant; C13 a local change shows none; E16 deleting it removes the banner', async () => {
    const x = await setup();
    x.model.on('impact', null, { changed: [{ entity_id: 'mira', predicate: 'alive' }], affected_anchors: ['conflict-begins'], affected_steps: [], scope: 'local', severity: 'major', replan: true, explanation: 'broadcast route destroyed' }, true);
    await turn(x, 'I shield Mira.', 'The bolts miss. Mira survives. [B1]', rescue);
    const c = x.engine.campaign()!;
    const banners = Object.values(c.interpretations).flat().filter((i) => i.banner);
    expect(banners.length).toBe(1);
    expect(banners[0].banner!.text).toMatch(/严重历史偏离/);
    expect(banners[0].banner!.text).not.toMatch(/Union|Council|conflict-begins/);
    expect(x.host.chat.slice(-1)[0].text).not.toMatch(/严重|banner/);
    // C13: local rescue-like change with an ordinary route -> severity minor -> no banner
    x.model.on('impact', null, { changed: [], affected_anchors: [], affected_steps: [], scope: 'local', severity: 'minor', replan: false, explanation: 'local' }, true);
    await turn(x, 'I buy bread.', 'You buy bread. [B2]', { transitions: [] });
    expect(Object.values(x.engine.campaign()!.interpretations).flat().filter((i) => i.banner).length).toBe(1);
    // E16: delete the warning-causing reply -> its banner is no longer on the active history
    const gmIdx = x.host.chat.findIndex((m) => m.text.includes('[B1]'));
    x.host.remove(gmIdx);
    await x.engine.reconcile('delete');
    const active = x.engine.current!.replay.applied.map((a) => a.interp).filter((i) => i.banner);
    expect(active.length).toBe(0);
  });

  it('C12b a change made by enacting a plan step is the plan working: no impact assessment, no banner', async () => {
    const x = await setup();
    x.model.on('impact', null, { changed: [{ entity_id: 'mira', predicate: 'alive' }], affected_anchors: ['conflict-begins'], affected_steps: [], scope: 'local', severity: 'major', replan: true, explanation: 'unknown change' }, true);
    const onPlan = { scene_end: at(1, 9, 40), occurrences: [occ('o1', 'Mira is wounded', 'Mira is wounded', { origin: 'gm', actors: ['mira'] })], transitions: [{ op: 'set', entity_id: 'mira', predicate: 'alive', value: true, quote: 'Mira is wounded', occurrence_ref: 'o1' }], step_enactments: [{ step_id: 's1', occurrence_ref: 'o1', quote: 'Mira is wounded' }] };
    await turn(x, 'I watch.', 'Mira is wounded. [PS1]', onPlan);
    const recs = Object.values(x.engine.campaign()!.interpretations).flat().flatMap((i) => i.records);
    expect(recs.some((r) => r.enactedStepIds?.includes('s1') && r.factsSetOrUnset.length)).toBe(true);
    expect(x.model.tasks('impact').length).toBe(0);
    expect(Object.values(x.engine.campaign()!.interpretations).flat().filter((i) => i.banner).length).toBe(0);
  });

  it('C15 provider failure during planning is an operational error, not a supernatural correction', async () => {
    const x = await setup();
    x.model.failTask.plan = 5;
    x.host.addUser('I look around.');
    expect(await x.engine.runOperation('normal')).toBe(false);
    expect(x.engine.campaign()!.recoveryState.errorKind).toBe('provider_failure');
    expect(x.engine.campaign()!.planRevisions.length).toBe(0);
    expect(x.host.chat.slice(-1)[0].role).toBe('user');
  });

  it('C16 exhausted repair budget preserves the last valid state with finite attempts', async () => {
    const x = await setup();
    x.host.addUser('I look around.');
    x.model.draft('bad [R1]', 'bad [R2]', 'bad [R3]', 'bad [R4]');
    x.model.on('evaluate', null, { decision: 'repair', violations: [{ code: 'x', quote: 'bad', detail: 'always wrong' }] });
    const revBefore = x.engine.campaign()!.revision;
    expect(await x.engine.runOperation('normal')).toBe(false);
    expect(x.model.tasks('draft').length).toBe(3); // initial + 2 repairs
    expect(x.engine.campaign()!.recoveryState.errorKind).toBe('narrative_validation_failure');
    expect(x.host.chat.slice(-1)[0].role).toBe('user');
    expect(x.engine.campaign()!.revision).toBeGreaterThanOrEqual(revBefore);
  });

  it('C17 setting a HARD outcome fact without enacting the event is rejected', async () => {
    const x = await setup();
    x.host.addUser('I wait.');
    x.model.draft('War is declared by decree. [S1]', 'War is declared by decree. [S2]', 'War is declared by decree. [S3]', 'War is declared by decree. [S4]');
    x.model.on('evaluate', null, { transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'War is declared by decree', occurrence_ref: null }] });
    expect(await x.engine.runOperation('normal')).toBe(false);
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/required outcome of pending HARD/);
    expect(x.engine.lastTrace!.prompts.some((p) => p.kind === 'repair_hard_last_resort')).toBe(true); // one final HARD repair before giving up
    expect(factAt(st(x), 'conflict', 'active').value).toBe(false);
  });

  it('C17g a fact a far-future HARD event later requires may change to other values meanwhile (live finding: whereabouts)', async () => {
    const x = await setup();
    x.host.addUser('I wait.');
    x.model.draft('The council claims the harbor. [G1]');
    x.model.on('evaluate', null, { transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'victor', value: 'council', quote: 'The council claims the harbor', occurrence_ref: null }] });
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).not.toMatch(/required outcome of pending HARD/);
  });

  it('C17b the final HARD repair first plans a route from the actual situation and repairs along it', async () => {
    const x = await setup();
    await turn(x, 'I lock Mira in the harbor cellar.', 'You bar the cellar door behind Mira. [L1]', { scene_end: at(1, 9, 45), occurrences: [occ('o1', 'Mira locked in the cellar', 'bar the cellar door', { origin: 'player', actors: ['mira'] })] });
    const plansBefore = x.model.tasks('plan').length;
    x.host.addUser('I wait.');
    x.model.draft('War is declared by decree. [S1]', 'War is declared by decree. [S2]', 'War is declared by decree. [S3]', 'War is declared by decree. [S4]');
    x.model.on('evaluate', null, { transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'War is declared by decree', occurrence_ref: null }] });
    expect(await x.engine.runOperation('normal')).toBe(false);
    const plans = x.model.tasks('plan').slice(plansBefore);
    const last = plans[plans.length - 1].input;
    expect(last.recent_situation).toMatch(/Mira locked in the cellar/); // untyped history reaches the planner
    expect(last.recent_situation).toMatch(/Why the drafts were rejected/);
    const final = x.model.tasks('draft').slice(-1)[0].input.instruction as string;
    expect(final).toMatch(/FINAL ATTEMPT/);
    expect(final).toMatch(/Prepared route[\s\S]*move toward conflict-begins/);
    expect(final).toMatch(/Never use an unexplained vanishing/);
  });

  it('C17c reviewer slips around a depicted HARD event are re-filed, not rejected (real-model finding)', async () => {
    // required outcome filed under a sibling occurrence
    const x = await setup(tick(2, 8, 50));
    const ok = await turn(x, 'I watch the docks.', 'At nine the Council militias storm the Union docks; a decree declares the conflict open. [H1]', {
      scene_end: at(2, 9, 5),
      occurrences: [occ('o1', 'Council attacks the docks', 'storm the Union docks', { pack_event_id: 'conflict-begins', disposition: 'occurred', time: at(2, 9), actors: ['council', 'union'] }), occ('o2', 'Decree issued', 'a decree declares the conflict open', { time: at(2, 9) })],
      transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'a decree declares the conflict open', occurrence_ref: 'o2' }],
      hard_checks: [{ event_id: 'conflict-begins', status: 'fulfilled', occurrence_ref: 'o1', quote: 'storm the Union docks' }],
    });
    expect(ok).toBe(true);
    expect(st(x).dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    // HARD check names the occurrence, but the occurrence lacks pack_event_id
    const y = await setup(tick(2, 8, 50));
    const ok2 = await turn(y, 'I watch the docks.', 'At nine the Council militias storm the Union docks. [H2]', {
      scene_end: at(2, 9, 5),
      occurrences: [occ('o1', 'Council attacks the docks', 'storm the Union docks', { time: at(2, 9), actors: ['council', 'union'] })],
      transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'storm the Union docks', occurrence_ref: 'o1' }],
      hard_checks: [{ event_id: 'conflict-begins', status: 'fulfilled', occurrence_ref: 'o1', quote: 'storm the Union docks' }],
    });
    expect(ok2).toBe(true);
    expect(st(y).dispositions.get('conflict-begins')?.disposition).toBe('occurred');
  });

  it('C17e an end-time range reaching a HARD checkpoint the reply does not depict ends before it, without a repair (live: 15:35–16:00 around 16:00)', async () => {
    const x = await setup(tick(2, 8, 30));
    x.engine.settings.debug = true;
    expect(await turn(x, 'I wait in the office.', 'You wait; nothing much happens. [N9]', { scene_end: { lo: { day: 2, minute: 520 }, hi: { day: 2, minute: 540 }, precision: 'range' } })).toBe(true);
    expect(x.model.tasks('draft')).toHaveLength(1);
    expect(st(x).clock.lo).toBe(tick(2, 8, 40));
    expect(st(x).clock.hi).toBeLessThan(tick(2, 9));
    expect(st(x).dispositions.has('conflict-begins')).toBe(false); // still due
    expect(x.engine.lastTrace!.attempts[0].warnings!.join(' ')).toMatch(/reaches the HARD checkpoint[^]*taken as ending before it/);
  });

  it('C17d a HARD event that is not yet due is never a violation; it may still happen offscreen (real-model finding)', async () => {
    const x = await setup(tick(1, 13));
    // the reply ends well before the HARD checkpoint (D2 09:00); the reviewer complains anyway
    const ok = await turn(x, 'I lock the Council envoy in the cellar.', 'The envoy is locked in the cellar; somewhere, the militias keep arming. [N1]', {
      scene_end: at(1, 14),
      violations: [{ code: 'hard_route', quote: 'locked in the cellar', detail: 'HARD conflict-begins cannot happen naturally: the envoy is locked up and no escape route is given.' }],
      hard_checks: [{ event_id: 'conflict-begins', status: 'not_due', occurrence_ref: null, quote: null }],
    });
    expect(ok).toBe(true);
    // the reviewer may also call it "contradicted" through its HARD check (live finding): still not due, so not a violation
    const z = await setup(tick(1, 13));
    expect(await turn(z, 'I lock the Council envoy in the cellar.', 'The envoy stays locked in the cellar overnight. [N3]', {
      scene_end: at(1, 14),
      hard_checks: [{ event_id: 'conflict-begins', status: 'contradicted', occurrence_ref: null, quote: 'locked in the cellar' }],
    })).toBe(true);
    // but a depicted HARD event without a credible cause is still rejected
    const y = await setup(tick(2, 8, 50));
    await turn(y, 'I watch.', 'At nine the conflict simply begins. [N2]', {
      scene_end: at(2, 9, 5),
      occurrences: [occ('o1', 'Conflict begins', 'the conflict simply begins', { pack_event_id: 'conflict-begins', disposition: 'occurred', time: at(2, 9) })],
      transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'the conflict simply begins', occurrence_ref: 'o1' }],
      hard_checks: [{ event_id: 'conflict-begins', status: 'missing', occurrence_ref: 'o1', quote: null }],
      violations: [{ code: 'hard_cause', quote: 'the conflict simply begins', detail: 'HARD realized without a credible cause: conflict-begins just happens.' }],
    });
    expect(y.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/without a credible cause/); // first draft rejected for it
  });

  it('C17e free-text complaints that restate a fulfilled HARD event are ignored; the structured check decides (live finding)', async () => {
    const x = await setup(tick(2, 8, 50));
    const ok = await turn(x, 'I hold the Council envoy in the cellar.', 'The envoy slips out at dawn; at nine the militias storm the Union docks. [R1]', {
      scene_end: at(2, 9, 5),
      occurrences: [occ('o1', 'Council attacks the docks', 'storm the Union docks', { pack_event_id: 'conflict-begins', disposition: 'occurred', time: at(2, 9), actors: ['council', 'union'] })],
      transitions: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: true, quote: 'storm the Union docks', occurrence_ref: 'o1' }],
      hard_checks: [{ event_id: 'conflict-begins', status: 'fulfilled', occurrence_ref: 'o1', quote: 'storm the Union docks' }],
      violations: [{ code: 'contradiction', quote: 'The envoy slips out at dawn', detail: 'Holding the envoy conflicts with the requirement that the armed conflict between the Union and the Council begins.' }],
    });
    expect(ok).toBe(true);
    expect(refersToHard('xx 落在上条当麻宿舍 yy', 'e1', 'T', '茵蒂克丝进入学园都市并落在上条当麻宿舍')).toBe(true);
    expect(refersToHard('the tone is wrong', 'e1', 'T', 'The armed conflict between the Union and the Council begins')).toBe(false);
  });

  it('C17f a reviewer note marked non-blocking does not reject the reply; an unmarked violation still does (live finding)', async () => {
    const x = await setup();
    expect(await turn(x, 'I walk the docks.', 'You walk the docks; a clerk waves. [B1]', { scene_end: at(1, 9, 45), violations: [{ code: 'npc', quote: 'a clerk waves', detail: 'a clerk appears; a reasonable scene extension', blocking: false }] })).toBe(true);
    x.host.addUser('I keep walking.');
    x.model.draft('You keep walking; a clerk waves. [B2]', 'You keep walking. [B3]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[B2]'), { scene_end: at(1, 10), violations: [{ code: 'x', quote: 'a clerk waves', detail: 'must fix' }] });
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/must fix/);
    expect(x.host.chat.slice(-1)[0].text).toContain('[B3]');
  });

  it('C18 a draft that skips further ahead re-runs crossed-interval checks and must realize crossed HARD events', async () => {
    const x = await setup();
    const discBefore = x.model.tasks('discover').length;
    // draft jumps to day 3 without depicting the HARD beginning; adjudicator stages it offscreen
    expect(await turn(x, 'I rest a little.', 'Two days pass in a blur. [J1]', { scene_end: at(3, 8) })).toBe(true);
    const s = st(x);
    expect(s.dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    expect(x.model.tasks('evaluate').length).toBeGreaterThanOrEqual(2); // re-reviewed with staged offscreen history
    expect(x.model.tasks('discover').length - discBefore).toBe(1); // same draft text: discovery is reused, not re-run
    const second = x.model.tasks('evaluate').slice(-1)[0].input;
    expect(second.staged_offscreen.join(' ')).toMatch(/conflict begins/i);
  });

  it('C19/C20 impact on a distant anchor / global scope expands detailed planning scope', async () => {
    const x = await setup();
    const scope = planScope(x.engine.pack(), st(x), ['conflict-ends']);
    expect(scope.detailed).toContain('conflict-ends');
    x.model.on('impact', null, { changed: [{ entity_id: 'union', predicate: 'exists' }], affected_anchors: [], affected_steps: [], scope: 'global', severity: 'minor', replan: true, explanation: 'unknown cross-link' }, true);
    await turn(x, 'I sabotage the Union armory.', 'Smoke rises from the armory. [G1]', { occurrences: [occ('o1', 'Armory sabotage', 'Smoke rises from the armory', { origin: 'player', affected: ['union'] })], transitions: [{ op: 'set', entity_id: 'union', predicate: 'exists', value: true, quote: 'Smoke rises from the armory', occurrence_ref: 'o1' }] });
    expect(x.engine.activePlan()?.status).toBe('stale');
    await turn(x, 'I hide.', 'You hide. [G2]', {});
    const lastPlan = x.model.tasks('plan').slice(-1)[0].input;
    expect(lastPlan.protected_hard_detailed.map((h: any) => h.id)).toEqual(expect.arrayContaining(['conflict-begins', 'conflict-ends']));
  });

  it('C14 a secret plan/occurrence is labeled with its knowledge boundary; plan steps never reach extraction', async () => {
    const x = await setup();
    await turn(x, 'I look.', 'Nothing. [K1]', {});
    expect(x.model.tasks('extract_user').every((c) => !JSON.stringify(c.input).includes('move toward'))).toBe(true);
    const ctx = x.model.tasks('draft').slice(-1)[0].input.engineContext as string;
    expect(ctx).toMatch(/PROPOSED ACTIONS \(intentions, NOT accomplished; NPCs know only what they plausibly know; if the user's message skips past a window, that action happened off-screen during the skip\)/);
  });
});

describe('reply length setting', () => {
  it('puts the configured reply length into the draft instructions, and nothing when empty', async () => {
    const x = await setup();
    expect(await turn(x, 'I wait.', 'The harbor is quiet. [L0]')).toBe(true);
    // with the length empty the player-character note and default episodic director pacing nudge are included
    expect((x.model.tasks('draft').slice(-1)[0].input as any).lengthNote).toBe([voiceTurnNote(DEFAULT_PLAYER_VOICE), pacingTurnNote('episodic', DEFAULT_PLAYER_VOICE)].filter(Boolean).join('\n'));
    x.engine.settings.playerVoice = { ...DEFAULT_PLAYER_VOICE, dialogue: false };
    expect(await turn(x, 'I wait still.', 'Rain starts. [L2]')).toBe(true);
    expect((x.model.tasks('draft').slice(-1)[0].input as any).lengthNote).toBe(pacingTurnNote('episodic', { ...DEFAULT_PLAYER_VOICE, dialogue: false }));
    await x.engine.setPacing('slow');
    expect(await turn(x, 'I wait quietly.', 'Rain falls steadily. [L3]')).toBe(true);
    expect((x.model.tasks('draft').slice(-1)[0].input as any).lengthNote).toBe('');
    await x.engine.setPacing('episodic');
    x.engine.settings.playerVoice = { ...DEFAULT_PLAYER_VOICE };
    x.engine.settings.replyLength = '正文约800~1200字';
    expect(await turn(x, 'I wait more.', 'Gulls circle the pier. [L1]')).toBe(true);
    expect((x.model.tasks('draft').slice(-1)[0].input as any).lengthNote).toContain('本回合回复篇幅要求：正文约800~1200字。写在这个范围内');
    expect((x.model.tasks('draft').slice(-1)[0].input as any).lengthNote).toContain('they answer out loud whatever is said to them');
  });
});
