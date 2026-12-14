// HC1–HC4: who holds an object. It does not end by the clock, and a holder recorded long ago yields to the reply.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick } from './fake';
import { factAt } from '../../src/core/domain/reducer';
import { ROOT } from './helpers';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
type X = ReturnType<typeof makeEngine>;
const [A, B, C] = ['mira', 'bo', 'cy'];
const withBox = () => {
  const p = JSON.parse(demo);
  if (!p.predicates.some((x: any) => x.id === 'holder')) p.predicates.push({ id: 'holder', description: 'Who holds the object.', value_type: 'entity_ref' });
  for (const [id, name] of [['bo', 'Bo'], ['cy', 'Cy']]) p.entities.push({ id, name, aliases: [], kind: 'person', static_description: `${name}, a dockhand.`, source_refs: [p.sources[0].id],
    aspects: { combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }] } });
  p.entities.push({ id: 'box', name: 'Tin Box', aliases: [], kind: 'object', static_description: 'An old tin box.', source_refs: [p.sources[0].id] });
  return JSON.stringify(p);
};
async function turn(x: X, user: string, draft: string, evalPatch: any) {
  x.host.addUser(user);
  x.model.draft(draft);
  x.model.on('evaluate', (i) => String(i.candidate).includes(draft.slice(-6)), evalPatch);
  return x.engine.runOperation('normal');
}
const give = (to: string, quote: string, until: any) => ({ transitions: [{ entity_id: 'box', predicate: 'holder', op: 'set', value: to, quote, until }] });
const claim = (who: string, quote: string) => ({ state_claims: [{ entity_id: 'box', predicate: 'holder', value: who, quote, at: null }] });
const holder = (x: X, at?: number) => factAt(x.engine.current!.replay.state, 'box', 'holder', at === undefined ? undefined : { tick: at }).value;
async function setup() {
  const x = makeEngine();
  await x.engine.bind(withBox(), { startTick: tick(4, 19, 0), mode: 'new' });
  await x.engine.reconcile('t');
  expect(await turn(x, 'I look.', `Mira picks up the Tin Box. [HC0a]`, give(A, 'picks up the Tin Box', 'lasting'))).toBe(true);
  expect(await turn(x, 'I wait.', `Bo takes the Tin Box along. [HC0b]`, give(B, 'takes the Tin Box along', { minutes: 60 }))).toBe(true);
  return x;
}

describe('who holds an object', () => {
  it('HC1 a holder given "for 60 minutes" still holds it afterwards: the box is not back with the one before', async () => {
    const x = await setup();
    expect(holder(x)).toBe(B);
    expect(holder(x, x.engine.current!.replay.state.clock.lo + 600)).toBe(B);
  });
  it('HC2 a reply that takes the box to be with someone else soon after is still sent back', async () => {
    const x = await setup();
    await turn(x, 'I ask.', `The Tin Box, long since with Cy, is not here. [HC2]`, claim(C, 'long since with'));
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/presupposes Tin Box\.holder="cy"/);
    expect(holder(x)).toBe(B);
  });
  it('HC3 more than a day later the reply\'s holder is taken, with a warning', async () => {
    const x = await setup();
    const patch = { ...claim(C, 'long since with'), scene_end: { lo: { day: 5, minute: 1260 }, hi: { day: 5, minute: 1270 }, precision: 'approx' } };
    expect(await turn(x, 'The next evening I ask.', `The Tin Box, long since with Cy, is not here. [HC3]`, patch)).toBe(true);
    expect(holder(x)).toBe(C);
    expect(x.engine.lastTrace!.attempts[0].violations).toEqual([]);
  });
  it('HC5 where the box stands says nothing of who holds it: such a claim is ignored, the reply passes and the holder stays', async () => {
    const x = await setup();
    expect(await turn(x, 'I look around.', `Cy laughs at the far end. The Tin Box stands by the door. [HC5]`, claim(C, 'stands by the door'))).toBe(true);
    expect(holder(x)).toBe(B);
    expect(x.engine.lastTrace!.attempts[0].violations).toEqual([]);
  });
  it('HC6 a false holder claim from discover on a standing-box clause is ignored even when other clauses in the same sentence contain pronouns or names', async () => {
    const x = await setup();
    const draft = '她推开窗，门旁立着那只锡盒，Cy还在门外。[HC6]';
    x.model.on('discover', (i) => String(i.text).includes('[HC6]'), {
      references: [{ id: 'r1', quote: '门旁立着那只锡盒', phrase: 'Tin Box', ref_kind: 'object', mode: 'indirect', assertion: 'narrator', temporal: 'present', candidate_ids: ['box'] }],
      claims: [{ id: 'c1', quote: '门旁立着那只锡盒', kind: 'state', entity_phrases: ['Tin Box'], assertion: 'narrator', expected: { entity_id: 'box', predicate: 'holder', value: C } }],
    });
    expect(await turn(x, 'I wait.', draft, { claim_checks: [{ claim_id: 'c1', verdict: 'consistent', record_ids: [], note: 'box stands by the door' }] })).toBe(true);
    expect(holder(x)).toBe(B);
    expect(x.engine.lastTrace!.attempts[0].violations).toEqual([]);
  });
  it('HC7 a holder claim from discover whose own clause names the claimed holder is still caught', async () => {
    const x = await setup();
    const draft = '风停了，Cy拎着那只锡盒走进大厅。[HC7]';
    x.model.on('discover', (i) => String(i.text).includes('[HC7]'), {
      references: [{ id: 'r1', quote: '那只锡盒', phrase: 'Tin Box', ref_kind: 'object', mode: 'indirect', assertion: 'narrator', temporal: 'present', candidate_ids: ['box'] }],
      claims: [{ id: 'c1', quote: 'Cy拎着那只锡盒', kind: 'state', entity_phrases: ['Tin Box'], assertion: 'narrator', expected: { entity_id: 'box', predicate: 'holder', value: C } }],
    });
    await turn(x, 'I look up.', draft, { claim_checks: [{ claim_id: 'c1', verdict: 'consistent', record_ids: [], note: '' }] });
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/Claim "Cy拎着那只锡盒" presupposes Tin Box\.holder="cy"/);
    expect(holder(x)).toBe(B);
  });
});
