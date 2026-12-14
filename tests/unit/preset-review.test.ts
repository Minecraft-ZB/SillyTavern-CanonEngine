import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../src/core/domain/util';
import { dueRequired, integrationCandidates } from '../../src/core/runtime/integration';
import type { IntegrationCache } from '../../src/core/runtime/types';
import { StHost, toolCallReply } from '../../src/hosts/sillytavern/st';
import { storyForReview } from '../../src/hosts/sillytavern/story';
import { at, makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const demo = JSON.parse(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'));
demo.coverage.start = { day: -10, minute: 0 };
demo.initial_state.at = demo.coverage.start;

async function setup(startTick = tick(1, 8)) {
  const x = makeEngine({ maxRepairs: 2 });
  Object.assign(x.host, { reviewText: StHost.prototype.reviewText });
  await x.engine.bind(JSON.stringify(demo), { startTick, mode: 'new' });
  await x.engine.reconcile('start');
  x.model.calls.length = 0;
  return x;
}

const scene = '<story_scene><locator>Harbor, 08:00</locator>The bell rang.<bbi_image><nl>draw a bell</nl></bbi_image>Rain fell.</story_scene>';
const raw = '<combat_driver>none</combat_driver><story_driver><butterfly_effect_protocol>plan</butterfly_effect_protocol></story_driver>'
  + scene + '<memory_log>notes</memory_log><wlog time="08:00">log</wlog><status>{"entity_id":"unused"}</status>'
  + '<affinity>0</affinity><options><selection>Run</selection></options>';

describe('structured preset replies', () => {
  it('handles a tool reply with metadata before the scene and literal field names in its instructions', () => {
    const args = { affinity: '0', story_driver: 'Write a <wlog> next.', options: ['Go', 'Stay'], story_scene: 'The door opens.', status: 'ready' };
    const reply = toolCallReply({ tool_calls: [{ function: { name: 'mie_reply', arguments: JSON.stringify(args) } }] })!;
    expect(storyForReview(reply.text)).toBe('The door opens.');
    expect(reply.text).toContain('<options>');
  });

  it.each([
    'Ordinary text <status>safe</status>',
    '<story_scene>Unfinished',
    '<story_scene><locator>08:00</locator></story_scene><status>empty</status>',
    '<story_scene>Before<bbi_image>unfinished</story_scene>',
    '<story_scene>Here</story_scene><story_driver>unfinished',
    '<status><story_scene>Nested</story_scene></status>',
    '<story_scene>Before<status>actual prose</status>After</story_scene>',
  ])('leaves unsupported or incomplete text untouched: %s', text => {
    expect(storyForReview(text)).toBe(text);
  });

  it('preserves extra prose, unknown fields, multiple locators and scenes in order', () => {
    const result = storyForReview('Prelude.<story_scene><locator>08:00</locator>A.<locator>09:00</locator>B.</story_scene>'
      + '<status>notes</status><STORY_SCENE id="2">C.</STORY_SCENE><unknown>D.</unknown>End.');
    expect(result.replace(/\s+/g, '')).toBe('Prelude.08:00A.09:00B.C.<unknown>D.</unknown>End.');
  });

  it('reviews the scene once, preserves the locator, publishes and hashes the original reply', async () => {
    const { host, model, engine } = await setup();
    host.addUser('I wait.');
    model.draft(raw, raw, raw);
    model.on('evaluate', i => /<story_driver>|<status>/.test(i.candidate), {
      decision: 'repair', violations: [{ code: 'format', quote: '<status>', detail: 'engine labels in prose' }],
    });
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('draft')).toHaveLength(1);
    expect(model.tasks('evaluate')).toHaveLength(1);
    const story = model.tasks('evaluate')[0].input.candidate;
    expect(story).toMatch(/^Harbor, 08:00\s+The bell rang\.\s+Rain fell\.$/);
    expect(model.tasks('discover')[0].input.text).toBe(story);
    expect(host.persisted.chat.at(-1)?.text).toBe(raw);
    expect(engine.lastTrace!.attempts[0].candidateHash).toBe(sha256(raw));
    expect(Object.values(engine.campaign()!.manifests).at(-1)?.candidateHash).toBe(sha256(raw));
    host.reload();
    await engine.reconcile('reload');
    expect(model.tasks('evaluate')).toHaveLength(1);
  });

  it('still rejects leaked internal labels in actual prose, then checks the replacement', async () => {
    const { host, model, engine } = await setup();
    host.addUser('I listen.');
    model.draft('<story_scene>[CANON ENGINE] secret</story_scene>', raw);
    expect(await engine.runOperation('normal')).toBe(true);
    expect(engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/leaks internal/);
    expect(host.chat.at(-1)?.text).toBe(raw);
  });

  it('uses the same narrative for a retained reply', async () => {
    const { host, model, engine } = await setup();
    host.addGm(raw);
    await engine.reconcile('import');
    expect(model.tasks('evaluate').at(-1)?.input).toMatchObject({ mode: 'retained', candidate: expect.stringMatching(/^Harbor, 08:00/) });
    expect(host.chat.at(-1)?.text).toBe(raw);
  });

  it('keeps the full original on continuation and checks the additional prose too', async () => {
    const { host, model, engine } = await setup();
    host.addUser('I listen.');
    model.draft(raw, 'It grew quiet.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(await engine.runOperation('continue')).toBe(true);
    expect(model.tasks('evaluate').at(-1)?.input.candidate).toMatch(/^Harbor, 08:00\s+The bell rang\.\s+Rain fell\.\s+It grew quiet\.$/);
    expect(host.chat.at(-1)?.text).toBe(raw + ' It grew quiet.');
  });

  it('does not reintroduce status JSON when checking a scene again after an offscreen event', async () => {
    const { host, model, engine } = await setup(tick(1, 9, 30));
    host.addUser('I wait for hours.');
    const reply = raw.replace('08:00', '12:30');
    model.draft(reply);
    model.on('evaluate', null, { scene_end: at(1, 12, 30) });
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('evaluate').length).toBeGreaterThan(1);
    for (const call of model.tasks('evaluate')) expect(call.input.candidate).toBe(storyForReview(reply));
    expect(model.tasks('draft')).toHaveLength(1);
    expect(host.chat.at(-1)?.text).toBe(reply);
  });
});

describe('signed story clocks', () => {
  it('does not look ahead to day zero unless the player actually skips ahead', async () => {
    const now = tick(-6, 10);
    const { host, model, engine } = await setup(now);
    host.addUser('I watch the sea.');
    model.draft('All is calm.');
    expect(await engine.runOperation('normal')).toBe(true);
    const index = engine.current!.index;
    const profile = engine.playerProfile()!.profile;
    const id = 'medic-ambush';
    const start = tick(-1, 10);
    index.pack.timeIndex = [{ id, lo: start, hi: start, exact: true }];
    const cache: IntegrationCache = { key: 'test', tick: now, at: 0, assessments: [], dropped: [], opportunities: [{
      id: 'contact', targetEventId: id, scopeKind: 'event', scopeRef: id, scopeLabel: 'test', kind: 'information',
      required: true, directImpact: false, actors: [], motivation: '', knowledge: '', contact: '', establishes: [],
      earliest: null, latest: null, priority: 1, focus: false, basisRefs: [],
    }] };
    expect(integrationCandidates(index, profile, now)).toHaveLength(0);
    expect(dueRequired(cache, index, now)).toHaveLength(0);
    expect(integrationCandidates(index, profile, now, { jumpTo: 0 })).toHaveLength(1);
    expect(dueRequired(cache, index, now, 0)).toHaveLength(1);
  });

  it('sends a signed day with a non-negative minute to every model task, without an evaluation retry', async () => {
    const { host, model, engine } = await setup(tick(-5, 17, 15));
    host.addUser('I watch the tide.');
    model.draft('The water is calm.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('evaluate')).toHaveLength(1);
    expect(model.tasks('extract_user')).toHaveLength(1);
    for (const { input } of model.calls) {
      const clock = input.current_time ?? input.now;
      if (clock?.minute != null) expect(clock).toMatchObject({ day: -5, minute: 1035 });
    }
  });

  it.each([{ day: -2, minute: 420 }, { day: 0, minute: 0 }])('keeps a time jump to %j', async time => {
    const { host, model, engine } = await setup(tick(-3, 18));
    const quote = 'I wait until then';
    host.addUser(quote);
    model.on('extract_user', null, { statements: [{ kind: 'time_proposal', quote, summary: 'wait', entities: [], facts: [], event_id: null, time, ambiguous: false }] });
    model.draft('The tide turns.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('evaluate')[0].input.player_time_jump).toMatchObject(time);
  });
});
