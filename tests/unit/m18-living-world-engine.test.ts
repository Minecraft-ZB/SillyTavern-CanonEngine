import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick, at, D, deferred } from './fake';
import { ROOT, demoRaw, load, ordinary } from './helpers';
import {
  CanonEngine,
  DEFAULT_LIVING_WORLD_MODE,
  DEFAULT_SETTINGS,
  LIVING_WORLD_MODES,
  WORLD_RUMORS_MAX,
  ACQUAINTANCE_AGENDAS_MAX,
  basisHashForAnchor,
  computePlayerAccess,
  normalizeLivingWorldMode,
  reduce,
  reduceLivingWorld,
  sha256,
  WorldIndex,
  type CanonPack,
  type LedgerRecord,
  type LivingWorldState,
  type PackIdentityLink,
  type WorldPulse,
} from '../../src/core';
import {
  directParents,
  planLanes,
  recallLivingWorldRumors,
  termsFor,
  verifyIndex,
} from '../../src/hosts/sillytavern/live-recall';
import { library, applyDraft } from '../../src/hosts/sillytavern/workshop-data';
import { searchRows } from '../../src/v2/search-index';

const demoText = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');

function makeRichPack(extra?: {
  people?: { id: string; name: string; mind?: boolean }[];
  orgs?: { id: string; name: string }[];
  places?: { id: string; name: string }[];
  links?: PackIdentityLink[];
  calm?: boolean;
}): { raw: CanonPack; text: string } {
  const raw = demoRaw();
  if (!raw.predicates.some((p) => p.id === 'members')) {
    raw.predicates.push({ id: 'members', description: 'Organization members.', value_type: 'entity_set' });
  }
  if (!raw.predicates.some((p) => p.id === 'leader')) {
    raw.predicates.push({ id: 'leader', description: 'Organization leader.', value_type: 'entity_ref' });
  }
  if (!raw.entities.some((e) => e.id === 'harbor-clerk')) {
    raw.entities.push({
      id: 'harbor-clerk',
      name: '港务书吏',
      aliases: [],
      kind: 'person',
      static_description: 'A harbor registry clerk.',
      source_refs: ['example-source'],
    });
  }
  for (const p of extra?.people || []) {
    if (raw.entities.some((e) => e.id === p.id)) continue;
    raw.entities.push({
      id: p.id,
      name: p.name,
      aliases: [],
      kind: 'person',
      static_description: `${p.name} of the harbor district`,
      source_refs: ['example-source'],
      ...(p.mind
        ? {
            aspects: {
              mind: {
                deliberation: 'habitual' as const,
                sharpness: 'sharp' as const,
                approach: 'observes carefully before speaking',
              },
            },
          }
        : {}),
    });
  }
  for (const o of extra?.orgs || []) {
    if (raw.entities.some((e) => e.id === o.id)) continue;
    raw.entities.push({
      id: o.id,
      name: o.name,
      aliases: [],
      kind: 'organization',
      static_description: `${o.name} faction`,
      source_refs: ['example-source'],
    });
  }
  for (const pl of extra?.places || []) {
    if (raw.entities.some((e) => e.id === pl.id)) continue;
    raw.entities.push({
      id: pl.id,
      name: pl.name,
      aliases: [],
      kind: 'place',
      static_description: `${pl.name} landmark`,
      source_refs: ['example-source'],
    });
  }
  if (extra?.calm) {
    raw.events = [];
    raw.edges = [];
    raw.arcs = [];
    raw.sandbox = { hints: [] };
    if (raw.combat.nodes) raw.combat.nodes = raw.combat.nodes.filter((n) => !n.event_id);
    if (raw.combat.links) {
      const keep = new Set((raw.combat.nodes || []).map((n) => n.id));
      raw.combat.links = raw.combat.links.filter((l) => keep.has(l.from) && keep.has(l.to));
    }
    raw.coverage.end = { day: 30, minute: 1439 };
  }
  ordinary(raw);
  if (extra?.links) raw.identity_links = extra.links;
  return { raw, text: JSON.stringify(raw) };
}

function sampleTickOutput(opts: {
  pulseId?: string;
  headline?: string;
  summary?: string;
  secretTruth?: string;
  scheduled?: { day: number; minute: number } | null;
  includeSilent?: boolean;
  entityIds?: string[];
  agendaEntityId?: string;
  agendaProgress?: string;
  agendaPublic?: string | null;
  agendaPrivate?: string;
} = {}) {
  const pulses: any[] = [
    {
      op: 'spawn',
      id: opts.pulseId || 'pulse_harbor_auction',
      stage: 'escalating',
      topic_label: '码头夜航拍卖',
      entity_ids: opts.entityIds || ['harbor-clerk'],
      place_ids: ['harbor'],
      org_ids: [],
      secret_truth: opts.secretTruth || 'SECRET_TRUTH_DO_NOT_LEAK_SMUGGLER_CODE_99',
      circle_scoped: null,
      public_open: {
        medium: '码头告示板',
        public_basis: '港口事务处在码头告示板张贴了公开拍卖通知',
        headline: opts.headline || '码头夜航物资公开拍卖预告',
        summary: opts.summary || '明晚码头将举办公开拍卖会，大批远航补给箱将对外竞拍。',
        scheduled_time: opts.scheduled === undefined ? D(3, 18, 0) : opts.scheduled,
        anonymous: false,
        unverified: false,
      },
      expires_time: D(20, 0, 0),
    },
  ];
  if (opts.includeSilent) {
    pulses.push({
      op: 'spawn',
      id: 'pulse_silent_plot',
      stage: 'brewing',
      topic_label: '暗巷密谋',
      entity_ids: opts.entityIds || ['harbor-clerk'],
      place_ids: ['harbor'],
      org_ids: [],
      secret_truth: 'SILENT_CONSPIRACY_SECRET_777',
      circle_scoped: null,
      public_open: null,
      expires_time: D(20, 0, 0),
    });
  }
  const agendas: any[] = [];
  if (opts.agendaEntityId) {
    agendas.push({
      entity_id: opts.agendaEntityId,
      goal: '查清货船失踪清单',
      progress: opts.agendaProgress || '已拿到旧货单副页并约见船务会计',
      next_move: '在码头仓库外核对封条编号',
      expected_beat: '傍晚前确认私货去向',
      public_summary: opts.agendaPublic === undefined ? '最近频繁出入港务档案室查旧账' : opts.agendaPublic,
      private_plan: opts.agendaPrivate || 'PRIVATE_PLAN_SECRET_CHECK_FALSE_LEDGER_888',
      location_id: 'harbor',
    });
  }
  return { pulses, agendas };
}

describe('M18 Wave 2 — Settings, Workshop Validation & Core Exports', () => {
  it('exposes M18 defaults, core exports, and workshop livingWorldMode validation', async () => {
    expect(DEFAULT_LIVING_WORLD_MODE).toBe('auto');
    expect(DEFAULT_SETTINGS.livingWorldMode).toBe('auto');
    expect(LIVING_WORLD_MODES).toEqual(['auto', 'manual', 'off']);
    expect(normalizeLivingWorldMode('manual')).toBe('manual');
    expect(normalizeLivingWorldMode('bogus')).toBe('auto');
    expect(WORLD_RUMORS_MAX).toBe(2);
    expect(ACQUAINTANCE_AGENDAS_MAX).toBe(3);

    const { engine, host } = makeEngine();
    await engine.bind(demoText, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    const draft = library(engine, host.readTranscript());
    const settingsSheet = draft.sheets.get('settings')!;
    expect(settingsSheet.values.livingWorldMode).toBe('auto');

    // Valid choice accepted
    applyDraft(
      draft,
      [{ id: 'settings', field: 'livingWorldMode', before: 'auto', after: 'manual' }],
      (e, t) => sha256(`${e.role}\u0000${t}`),
    );
    expect(draft.data.workshopSettings?.livingWorldMode).toBe('manual');

    // Invalid choice rejected
    const draft2 = library(engine, host.readTranscript());
    expect(() =>
      applyDraft(
        draft2,
        [{ id: 'settings', field: 'livingWorldMode', before: 'auto', after: 'turbo' }],
        (e, t) => sha256(`${e.role}\u0000${t}`),
      ),
    ).toThrow(/可选值为 auto、manual、off/);
  });
});

describe('M18 Wave 2 — Cadence, Modes & NSFW Global Silence', () => {
  it('1. 0-cost on normal minute-scale turns; triggers 1 combined living_world call on 12h delta, midnight crossing, and time_leap', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput());

    // Turn 1: Day 1 08:00 -> 08:15 (minute-scale, 0 living_world calls!)
    model.on('evaluate', (inp) => inp.candidate?.includes('Morning fog'), { scene_end: at(1, 8, 15) });
    model.draft('Morning fog clings to the pier.');
    host.addUser('I walk down to the harbor.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(0);

    // Turn 2: Day 1 08:15 -> 08:30 (minute-scale, still 0 living_world calls!)
    model.on('evaluate', (inp) => inp.candidate?.includes('harbor bell'), { scene_end: at(1, 8, 30) });
    model.draft('The harbor bell tolls half past eight.');
    host.addUser('I buy a cup of tea.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(0);

    // Turn 3: GM advances to Day 1 20:30 (12h+ after startTick Day 1 08:00)
    model.on('evaluate', (inp) => inp.candidate?.includes('evening lanterns'), { scene_end: at(1, 20, 30) });
    model.draft('Hours pass until evening lanterns glow along the pier.');
    host.addUser('I spend the day sketching maps.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(0); // clock was 08:30 pre-draft

    // Turn 4: pre-draft clock is now Day 1 20:30 -> delta 750m >= 720m -> triggers 1 combined living_world call!
    model.on('evaluate', (inp) => inp.candidate?.includes('Night deepens'), { scene_end: at(1, 23, 30) });
    model.draft('Night deepens over the harbor.');
    host.addUser('I stroll along the evening quay.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1);
    expect(model.tasks('living_world')[0].input.mode).toBe('tick');
    expect(engine.livingWorldView(false)!.pulses).toHaveLength(1);

    // Turn 5: Day 1 23:30 (delta 180m < 720m, same day) -> 0 additional calls!
    model.on('evaluate', (inp) => inp.candidate?.includes('Midnight passes'), { scene_end: at(2, 0, 30) });
    model.draft('Midnight passes quietly.');
    host.addUser('I stay up past midnight.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1);

    // Turn 6: Day 2 00:30 -> midnight crossed since lastTick (Day 1 20:30, only 240m delta) -> triggers 2nd call!
    model.on('evaluate', (inp) => inp.candidate?.includes('cool night breeze'), { scene_end: at(2, 1, 0) });
    model.draft('A cool night breeze blows in from the sea.');
    host.addUser('I check the night watch.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(2);

    // Turn 7: explicit time_leap within same day (Day 2 01:00 -> Day 2 06:00, only 300m, same day) -> triggers 3rd call!
    model.on('evaluate', (inp) => inp.candidate?.includes('Dawn breaks'), { scene_end: at(2, 6, 0) });
    model.draft('Dawn breaks over the harbor.');
    host.addUser('{{time_leap:day2 06:00}} I sleep until dawn.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(3);
  });

  it('2. manual mode (0 auto calls; explicit evolveLivingWorld runs 1 call) & off mode (0 calls, 0 whispers, 0 dock beats)', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine({ livingWorldMode: 'manual' });
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ scheduled: D(2, 14, 0) }));

    // Advance past midnight in manual mode -> 0 auto calls
    model.on('evaluate', (inp) => inp.candidate?.includes('Next morning'), { scene_end: at(2, 9, 0) });
    model.draft('Next morning arrives.');
    host.addUser('I rest until morning.');
    expect(await engine.runOperation('normal')).toBe(true);

    model.on('evaluate', (inp) => inp.candidate?.includes('Morning bustles'), { scene_end: at(2, 9, 30) });
    model.draft('Morning bustles at the docks.');
    host.addUser('I look around the square.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(0);

    // Explicit manual evolveLivingWorld -> 1 call, 0 reconcile calls
    const extractBefore = model.tasks('extract_user').length;
    const res = await engine.evolveLivingWorld();
    expect(res.ok).toBe(true);
    expect(res.addedOps).toBe(1);
    expect(model.tasks('living_world')).toHaveLength(1);
    expect(model.tasks('extract_user')).toHaveLength(extractBefore);
    expect(engine.livingWorldView(false)!.pulses).toHaveLength(1);
    expect(engine.livingWorldUnreadCount()).toBe(1);

    // Switch to off mode -> 0 calls, 0 whispers, 0 dock beats, 0 unreadCount
    await engine.setLivingWorldMode('off');
    expect(engine.livingWorldMode()).toBe('off');
    expect(engine.livingWorldUnreadCount()).toBe(0);
    expect(engine.livingWorldView(false)!.pulses).toEqual([]);
    expect(await engine.evolveLivingWorld()).toEqual({ ok: false, reason: 'off' });
    expect(model.tasks('living_world')).toHaveLength(1);

    // nextDock has zero Living World beat when off
    const dockOff = engine.nextDock(false)!;
    const allDockLabelsOff = [dockOff.primary, ...dockOff.alternatives].map((o) => o.label).join(' ');
    expect(allDockLabelsOff).not.toContain('码头夜航物资公开拍卖预告');

    // Turn in off mode (even time_leap!) -> 0 living_world calls and 0 WORLD RUMORS in draft context
    model.on('evaluate', (inp) => inp.candidate?.includes('Another day'), { scene_end: at(3, 10, 0) });
    model.draft('Another day passes quietly.');
    host.addUser('{{time_leap:day3 10:00}} I wait a full day.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1);
    const lastDraft = model.tasks('draft').at(-1)!.input.engineContext as string;
    expect(lastDraft).not.toContain('WORLD RUMORS');
  });

  it('3. nsfwMode global silence blocks auto-tick, leap-tick, dormant catch-up, manual evolve, GM whispers, dock beats, and unreadCount', async () => {
    const { text } = makeRichPack({
      calm: true,
      people: [{ id: 'dormant_npc', name: '白鹭' }],
    });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ scheduled: D(1, 14, 0) }));

    // Seed 1 visible pulse via manual evolve BEFORE turning on nsfwMode
    expect((await engine.evolveLivingWorld()).ok).toBe(true);
    expect(engine.livingWorldUnreadCount()).toBe(1);

    // Turn on NSFW mode
    await engine.setNsfwMode(true);
    expect(engine.livingWorldUnreadCount()).toBe(0);
    expect(engine.livingWorldView(false)!.nsfwMode).toBe(true);
    expect(engine.livingWorldView(false)!.unreadCount).toBe(0);

    // Manual evolve blocked with 0 LLM call
    expect(await engine.evolveLivingWorld()).toEqual({ ok: false, reason: 'nsfw_silenced' });
    expect(model.tasks('living_world')).toHaveLength(1);

    // nextDock excludes living world beats during nsfwMode
    const dockNsfw = engine.nextDock(false)!;
    expect([dockNsfw.primary, ...dockNsfw.alternatives].map((o) => o.label).join(' ')).not.toContain('码头夜航物资公开拍卖预告');

    // Turn crossing midnight AND explicit time_leap during nsfwMode -> 0 living_world calls & 0 whispers!
    model.on('evaluate', (inp) => inp.candidate?.includes('Quiet private'), { scene_end: at(3, 10, 0) });
    model.draft('Quiet private time passes undisturbed.');
    host.addUser('{{time_leap:day3 10:00}} We spend a quiet retreat together and talk about 白鹭.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1);
    const draftCtx = model.tasks('draft').at(-1)!.input.engineContext as string;
    expect(draftCtx).not.toContain('WORLD RUMORS');
    expect(draftCtx).not.toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');

    // Turning nsfwMode off restores unreadCount at 0 LLM cost
    await engine.setNsfwMode(false);
    expect(engine.livingWorldUnreadCount()).toBe(1);
  });
});

describe('M18 Wave 2 — USER REFINEMENT #2 Atomic Commit, Reload, Swipe, Edit, Delete & Branch Matrix', () => {
  it('4a. reload restore (exact basisStateHash with system msg), same-user-turn swipe reuse (0 duplicate billing), edit invalidation & delete rollback', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    // Insert a system message at index 0 to prove system-message immunity of basisHashForAnchor!
    host.chat.unshift({ role: 'system', text: 'System preamble', mid: 'sys-0', vid: 'v0' });
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_reload_1' }));

    // Turn 1 advances clock to Day 2 09:00
    model.on('evaluate', (inp) => inp.candidate?.includes('long night'), { scene_end: at(2, 9, 0) });
    model.draft('The long night ends at dawn.');
    host.addUser('I rest at the inn.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(0);

    // Turn 2 triggers living_world tick anchored to userMsg2
    model.on('evaluate', (inp) => inp.candidate?.includes('Dock workers'), { scene_end: at(2, 9, 30) });
    model.draft('Dock workers whisper about the upcoming auction.');
    const userMsg2 = host.addUser('I step onto the harbor road.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1);
    expect(engine.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['pulse_reload_1']);

    // Verify exact basisStateHash parity on persisted batch
    const persistedBatch = engine.campaign()!.livingWorld!.batches[0];
    expect(persistedBatch.anchor.messageId).toBe(userMsg2.mid);
    expect(persistedBatch.basisStateHash).toBe(
      basisHashForAnchor(engine.campaign()!.manifest, engine.current!.replay, userMsg2.mid),
    );

    // 1) Reload restore into a brand-new CanonEngine instance!
    host.reload();
    const reloaded = new CanonEngine(host, { taskTimeoutMs: 5000, draftTimeoutMs: 5000 });
    await reloaded.onChatLoaded();
    expect(reloaded.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['pulse_reload_1']);

    // 2) Same-user-turn swipe reuse -> 0 duplicate living_world billing!
    model.on('evaluate', (inp) => inp.candidate?.includes('Alternate swipe'), { scene_end: at(2, 9, 35) });
    model.draft('Alternate swipe: seagulls circle over the auction board.');
    expect(await reloaded.runOperation('swipe')).toBe(true);
    expect(model.tasks('living_world')).toHaveLength(1); // ZERO duplicate billing!
    expect(reloaded.campaign()!.livingWorld!.batches).toHaveLength(1); // No duplicate batch
    expect(model.tasks('draft').at(-1)!.input.engineContext).toContain('码头夜航物资公开拍卖预告');

    // 3) In-place edit of anchor userMsg2 -> invalidates batch!
    const userIdx = host.chat.findIndex((m) => m.mid === userMsg2.mid);
    host.edit(userIdx, 'Actually I stayed indoors reading.');
    await reloaded.reconcile('edited');
    expect(reloaded.livingWorldView(false)!.pulses).toEqual([]);

    // 4) Message delete rollback: re-evolve anchored to latest applied message, then delete it -> rolled back!
    expect((await reloaded.evolveLivingWorld()).ok).toBe(true);
    expect(reloaded.livingWorldView(false)!.pulses).toHaveLength(1);
    const lastIdx = host.chat.length - 1;
    host.remove(lastIdx);
    await reloaded.reconcile('deleted');
    expect(reloaded.livingWorldView(false)!.pulses).toEqual([]);
  });

  it('4b. swipe rollback (manual anchor variant mismatch + upstream stateHash shift) and reversible return', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_swipe_manual' }));

    // Turn 1 commits m2_v1
    model.on('evaluate', (inp) => inp.candidate?.includes('First variant'), { scene_end: at(1, 9, 0) });
    model.draft('First variant reply.');
    host.addUser('Hello harbor.');
    expect(await engine.runOperation('normal')).toBe(true);

    // Manual evolve anchored to m2_v1
    expect((await engine.evolveLivingWorld()).ok).toBe(true);
    expect(engine.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['pulse_swipe_manual']);

    // Swipe m2 to v2 (different variantId) -> manual batch anchored to v1 immediately rolls back!
    model.on('evaluate', (inp) => inp.candidate?.includes('Second variant'), { scene_end: at(1, 9, 10) });
    model.draft('Second variant reply.');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(engine.livingWorldView(false)!.pulses).toEqual([]);

    // Switch back to swipe 0 (m2_v1) & reconcile -> manual batch cleanly resurfaces!
    const gmIdx = host.chat.length - 1;
    host.selectSwipe(gmIdx, 0);
    await engine.reconcile('swipe_back');
    expect(engine.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['pulse_swipe_manual']);
  });

  it('4c. unconditional branch pruning (WITHOUT checkpointRoot) clears truncated batches & disposable cache', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_prefix' }));

    // Prefix manual evolve anchored to greeting (index 0)
    expect((await engine.evolveLivingWorld()).ok).toBe(true);
    const greetingId = host.chat[0].mid;

    // Later turn on branch 1 advances to Day 2 09:00, then Turn 2 triggers living_world tick anchored to user2
    model.on('evaluate', (inp) => inp.candidate?.includes('Day 2 reply'), { scene_end: at(2, 9, 0) });
    model.draft('Day 2 reply.');
    host.addUser('Wait until tomorrow.');
    expect(await engine.runOperation('normal')).toBe(true);

    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_truncated' }));
    model.on('evaluate', (inp) => inp.candidate?.includes('Day 2 second'), { scene_end: at(2, 9, 30) });
    model.draft('Day 2 second reply.');
    host.addUser('Walk to the pier.');
    expect(await engine.runOperation('normal')).toBe(true);

    const c = engine.campaign()!;
    expect(c.checkpointRoot).toBeUndefined(); // Explicitly NO checkpointRoot!
    expect(c.livingWorld!.batches).toHaveLength(2);
    expect(c.livingWorldCache?.tick).toBeDefined();

    // Simulate branch fork back to prefix (only greeting kept) with new chatId & integrity
    host.chat = [host.chat[0]];
    host.chatIdValue = 'chat-branch-2';
    host.integrityValue = 'int-branch-2';
    await engine.onChatLoaded();

    const cAfter = engine.campaign()!;
    expect(cAfter.livingWorld!.batches).toHaveLength(1);
    expect(cAfter.livingWorld!.batches[0].anchor.messageId).toBe(greetingId);
    expect(cAfter.livingWorldCache).toBeUndefined();
    expect(engine.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['pulse_prefix']);
  });

  it('4d. cancel / draft failure leaves ZERO dirty batches persisted; living_world LLM error degrades gracefully without blocking turn', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    // Move clock to Day 2 so next turn triggers living_world tick
    model.on('evaluate', (inp) => inp.candidate?.includes('Morning comes'), { scene_end: at(2, 9, 0) });
    model.draft('Morning comes.');
    host.addUser('Sleep till morning.');
    expect(await engine.runOperation('normal')).toBe(true);

    // (a) living_world succeeds, THEN draft fails -> ZERO dirty batches persisted!
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_should_not_persist' }));
    model.failTask.draft = 1;
    host.addUser('Go to the market.');
    expect(await engine.runOperation('normal')).toBe(false);
    expect(model.tasks('living_world')).toHaveLength(1);
    expect(engine.campaign()!.livingWorld?.batches?.length ?? 0).toBe(0);
    expect(engine.campaign()!.livingWorldCache).toBeUndefined();

    // (b) living_world succeeds, THEN user cancels mid-draft -> ZERO dirty batches!
    const gate = deferred<void>();
    model.taskGate.draft = async () => {
      engine.cancel();
      await gate.promise;
    };
    const pCancel = engine.runOperation('normal');
    gate.resolve();
    expect(await pCancel).toBe(false);
    model.taskGate.draft = undefined;
    expect(engine.campaign()!.livingWorld?.batches?.length ?? 0).toBe(0);

    // (c) Manual evolveLivingWorld cancelled mid-flight -> ZERO dirty batches & busy cleared!
    const lwGate = deferred<void>();
    model.taskGate.living_world = async () => {
      expect(engine.livingWorldView(false)!.busy).toBe(true);
      engine.cancel();
      await lwGate.promise;
    };
    const pMan = engine.evolveLivingWorld();
    lwGate.resolve();
    expect(await pMan).toEqual({ ok: false, reason: 'cancelled' });
    model.taskGate.living_world = undefined;
    expect(engine.livingWorldView(false)!.busy).toBe(false);
    expect(engine.campaign()!.livingWorld?.batches?.length ?? 0).toBe(0);

    // (d) living_world provider failure degrades gracefully -> turn STILL commits!
    model.failTask.living_world = 5;
    model.on('evaluate', (inp) => inp.candidate?.includes('Market stalls'), { scene_end: at(2, 9, 20) });
    model.draft('Market stalls open along the road.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(engine.campaign()!.livingWorld?.batches?.length ?? 0).toBe(0);
  });
});

describe('M18 Wave 2 — Dormant Lazy Catch-Up, 0-Cost UI Actions, GM/Review/Mind/Dock Integration', () => {
  it('5. dormant acquaintance lazy catch-up (>=24h absent + mentioned, cap 2, cache hit 0 re-billing)', async () => {
    const { text } = makeRichPack({
      calm: true,
      people: [
        { id: 'dorm1', name: '沈青' },
        { id: 'dorm2', name: '周宁' },
        { id: 'dorm3', name: '许明' },
      ],
    });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    // Seed player profile with 3 known acquaintances so all 3 are known relationships
    model.on('profile', null, {
      player: { name: 'Traveler', aliases: [], summary: 'cartographer', public_identity: 'Traveler' },
      affiliations: [],
      places: [],
      resources: [],
      goals: [],
      relationships: [
        { existing_id: 'dorm1', name: '沈青', relation: 'old friend', basis: 'persona_stated' },
        { existing_id: 'dorm2', name: '周宁', relation: 'guild contact', basis: 'persona_stated' },
        { existing_id: 'dorm3', name: '许明', relation: 'rival scholar', basis: 'persona_stated' },
      ],
      knowers: [],
      uncertain: [],
    });

    model.on('living_world', (inp) => inp.mode === 'tick', () => ({ pulses: [], agendas: [] }));
    model.on('living_world', (inp) => inp.mode === 'catchup', (inp) => ({
      pulses: [],
      agendas: (inp.active_acquaintances || []).map((a: any) => ({
        entity_id: a.rep_id,
        goal: `${a.name}的近况目标`,
        progress: `${a.name}两天里独自调查港口旧账`,
        next_move: '准备与玩家核对线索',
        expected_beat: '今夜见面交换情报',
        public_summary: `${a.name}刚从外埠赶回港口`,
        private_plan: 'PRIVATE_CATCHUP_DO_NOT_LEAK',
        location_id: 'harbor',
      })),
    }));

    // Advance to Day 3 10:00 (> 24h absent for all 3 dormants)
    model.on('evaluate', (inp) => inp.candidate?.includes('Two days pass'), { scene_end: at(3, 10, 0) });
    model.draft('Two days pass.');
    host.addUser('I stay quietly at the inn for two days.');
    expect(await engine.runOperation('normal')).toBe(true);

    // Mention ALL 3 dormant acquaintances -> tick runs (empty agendas), then catch-up runs with HARD CAP = 2!
    model.on('evaluate', (inp) => inp.candidate?.includes('You ask about'), { scene_end: at(3, 10, 15) });
    model.draft('You ask about 沈青, 周宁 and 许明.');
    host.addUser('I go looking for 沈青, 周宁 and 许明 in the harbor.');
    expect(await engine.runOperation('normal')).toBe(true);

    const catchupCalls = model.tasks('living_world').filter((c) => c.input.mode === 'catchup');
    expect(catchupCalls).toHaveLength(1);
    expect(catchupCalls[0].input.active_acquaintances).toHaveLength(2); // Hard cap DORMANT_CATCHUP_MAX = 2!
    const draftCtx = model.tasks('draft').at(-1)!.input.engineContext as string;
    expect(draftCtx).toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');
    expect(draftCtx).toContain('[caught up offscreen]');

    // Swipe on the same turn -> catch-up cache hit, 0 re-billing!
    model.on('evaluate', (inp) => inp.candidate?.includes('Alternate swipe'), { scene_end: at(3, 10, 20) });
    model.draft('Alternate swipe asking about them.');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(model.tasks('living_world').filter((c) => c.input.mode === 'catchup')).toHaveLength(1);
  });

  it('6. 0-cost UI actions (setLivingWorldMode, toggleWatchPulse, markPulseRead, dismissPulse) never fire LLM calls even with uninterpreted user msg', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_ui_1' }));
    expect((await engine.evolveLivingWorld()).ok).toBe(true);

    // Add an uninterpreted trailing user message (reconcile would call extract_user!)
    host.addUser('Uninterpreted message sitting in chat');
    const callsBefore = model.calls.length;
    const rev0 = engine.livingWorldRevision();

    await engine.toggleWatchPulse('pulse_ui_1');
    const rev1 = engine.livingWorldRevision();
    expect(rev1).not.toBe(rev0);
    expect(engine.livingWorldView(false)!.pulses[0].followed).toBe(true);

    await engine.markPulseRead('pulse_ui_1');
    const rev2 = engine.livingWorldRevision();
    expect(rev2).not.toBe(rev1);
    expect(engine.livingWorldUnreadCount()).toBe(0);

    await engine.markPulseRead('all');
    await engine.dismissPulse('pulse_ui_1');
    const rev3 = engine.livingWorldRevision();
    expect(rev3).not.toBe(rev2);
    expect(engine.livingWorldView(false)!.pulses).toHaveLength(0);

    await engine.setLivingWorldMode('manual');
    const rev4 = engine.livingWorldRevision();
    expect(rev4).not.toBe(rev3);

    // Strictly ZERO LLM calls across all UI actions!
    expect(model.calls.length).toBe(callsBefore);
  });

  it('7. GM WORLD RUMORS + planMinds offscreen_agenda + reviewCandidate livingWorldBackground (0 secret_truth/privatePlan leak) + nextDock readable public beat', async () => {
    const { text } = makeRichPack({
      calm: true,
      people: [{ id: 'schemer', name: '顾慎', mind: true }],
    });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    model.on('living_world', null, () =>
      sampleTickOutput({
        pulseId: 'pulse_dock_pub',
        headline: '码头夜航物资公开拍卖预告',
        secretTruth: 'ULTRA_SECRET_TRUTH_TOKEN_XYZ',
        scheduled: D(1, 10, 30), // 150m > MIN_DOCK_GAP_MIN (60m), becomes primary dock beat!
        includeSilent: true,
        agendaEntityId: 'schemer',
        agendaProgress: '顾慎在港务处核对封条',
        agendaPublic: '顾慎近日常在港务档案室走动',
        agendaPrivate: 'ULTRA_PRIVATE_PLAN_TOKEN_ABC',
      }),
    );

    // Seed living world state via manual evolve, then follow the public pulse
    expect((await engine.evolveLivingWorld()).ok).toBe(true);
    await engine.toggleWatchPulse('pulse_dock_pub');

    // Blind nextDock(false): shows readable followed public beat AND strictly hides silent plot!
    const dockBlind = engine.nextDock(false)!;
    const dockAll = [dockBlind.primary, ...dockBlind.alternatives];
    const pubBeat = dockAll.find((o) => o.tick === tick(1, 10, 30));
    expect(pubBeat).toBeDefined();
    expect(pubBeat!.kind).toBe('world_beat');
    expect(pubBeat!.label).toBe('★ 码头夜航物资公开拍卖预告');
    expect(JSON.stringify(dockBlind)).not.toContain('SILENT_CONSPIRACY_SECRET_777');
    expect(JSON.stringify(dockBlind)).not.toContain('暗巷密谋');

    // Run a turn mentioning 顾慎 -> verify GM draft, planMinds, and reviewCandidate!
    model.on('evaluate', (inp) => inp.candidate?.includes('顾慎 nods'), { scene_end: at(1, 8, 20) });
    model.draft('顾慎 nods at you near the harbor board, mentioning the upcoming auction.');
    host.addUser('I walk up to 顾慎 and ask about the harbor.');
    expect(await engine.runOperation('normal')).toBe(true);

    // 1) GM draft packet receives WORLD RUMORS ([FOLLOWED]) & ACQUAINTANCE OFFSCREEN CONTINUITY, ZERO secret_truth!
    const draftCtx = model.tasks('draft').at(-1)!.input.engineContext as string;
    expect(draftCtx).toContain('WORLD RUMORS — OPTIONAL ATMOSPHERE');
    expect(draftCtx).toContain('[FOLLOWED] [码头告示板] 码头夜航物资公开拍卖预告');
    expect(draftCtx).toContain('ACQUAINTANCE OFFSCREEN CONTINUITY');
    expect(draftCtx).toContain('顾慎在港务处核对封条');
    expect(draftCtx).not.toContain('ULTRA_SECRET_TRUTH_TOKEN_XYZ');
    expect(draftCtx).not.toContain('SILENT_CONSPIRACY_SECRET_777');

    // 2) planMinds receives offscreen_agenda on 顾慎
    const mindCall = model.tasks('mind').at(-1)!;
    const schemerEntry = mindCall.input.people.find((p: any) => p.id === 'schemer');
    expect(schemerEntry?.offscreen_agenda).toEqual({
      goal: '查清货船失踪清单',
      progress: '顾慎在港务处核对封条',
      nextMove: '在码头仓库外核对封条编号',
      privatePlan: 'ULTRA_PRIVATE_PLAN_TOKEN_ABC',
    });

    // 3) reviewCandidate (evaluate) receives BACKGROUND ALREADY INJECTED with ZERO secret_truth & ZERO privatePlan!
    const evalCall = model.tasks('evaluate').at(-1)!;
    const evalCtx = evalCall.input.retrieved_context as string;
    expect(evalCtx).toContain('BACKGROUND ALREADY INJECTED INTO THIS TURN (DO NOT FLAG AS UNSUPPORTED');
    expect(evalCtx).toContain('码头夜航物资公开拍卖预告');
    expect(evalCtx).toContain('顾慎在港务处核对封条');
    expect(evalCtx).not.toContain('ULTRA_SECRET_TRUTH_TOKEN_XYZ');
    expect(evalCtx).not.toContain('ULTRA_PRIVATE_PLAN_TOKEN_ABC');
    expect(evalCtx).not.toContain('SILENT_CONSPIRACY_SECRET_777');
  });
});

describe('M18 Wave 2 — Pure-Frontend In-Memory Recall & Dynamic Retroactive Circle Unlock', () => {
  it('8. live-recall.ts matches public/accessed rumors (active & archived), never leaks unaccessed circle or secret_truth, preserves directParents, and dynamically unlocks archived circle_scoped rumors', () => {
    const { raw } = makeRichPack({
      calm: true,
      people: [
        { id: 'guild_contact', name: '林岚' },
        { id: 'hero_pack', name: '陆尘' },
        { id: 'hero_covert', name: '夜枭' },
      ],
      orgs: [
        { id: 'org_guild', name: '海商行会' },
        { id: 'org_shadow', name: '暗影议会' },
      ],
      places: [{ id: 'place_exchange', name: '港务交易所' }],
      links: [
        { people: ['hero_pack', 'hero_covert'], mode: 'same_body', secrecy: 'secret', knower_ids: [] },
      ],
    });
    const pack = load(raw);

    const pubPulse: WorldPulse = {
      id: 'p_pub_fire',
      stage: 'escalating',
      topicLabel: '仓库失火',
      entityIds: ['harbor-clerk'],
      placeIds: ['harbor'],
      orgIds: [],
      secretTruth: 'SECRET_ARSON_BY_CAPTAIN_404',
      circleScoped: null,
      publicOpen: {
        medium: '港口早报',
        publicBasis: '港口早报头版刊登了东区旧仓库失火消息',
        headline: '东区旧仓库昨夜突发大火',
        summary: '消防队连夜扑救旧仓库火势，现场封锁调查中。',
        scheduledTick: null,
      },
      createdTick: tick(1, 8, 0),
      updatedTick: tick(1, 9, 0),
      expiresTick: null,
    };

    const archivedGuildPulse: WorldPulse = {
      id: 'p_archived_guild',
      stage: 'archived',
      topicLabel: '海商行会暗盘货单',
      entityIds: ['guild_contact'],
      placeIds: ['place_exchange'],
      orgIds: ['org_guild'],
      secretTruth: 'SECRET_GUILD_SMUGGLING_999',
      circleScoped: {
        medium: '海商行会内刊',
        headline: '旧仓库失火批次货单紧急核销通知',
        summary: '行会成员需于三日内补报旧仓库受损货箱编号。',
        access: { orgIds: ['org_guild'] },
      },
      publicOpen: null,
      createdTick: tick(1, 6, 0),
      updatedTick: tick(1, 7, 0),
      expiresTick: null,
    };

    const covertGuisePulse: WorldPulse = {
      id: 'p_covert_only',
      stage: 'brewing',
      topicLabel: '暗影议会密令',
      entityIds: [],
      placeIds: [],
      orgIds: ['org_shadow'],
      secretTruth: 'COVERT_SECRET_555',
      circleScoped: {
        medium: '暗影密信',
        headline: '旧仓库失火后的暗影接头暗号',
        summary: '只有夜枭所属的暗影议会成员才收到的密信。',
        access: { orgIds: ['org_shadow'] },
      },
      publicOpen: null,
      createdTick: tick(1, 8, 0),
      updatedTick: tick(1, 9, 0),
      expiresTick: null,
    };

    const lwState: LivingWorldState = {
      batches: [
        {
          id: 'b1',
          at: 1000,
          kind: 'evolve',
          tick: tick(1, 9, 0),
          anchor: { messageId: null, variantId: '', contentHash: '' },
          basisStateHash: '',
          ops: [
            { kind: 'upsert_pulse', pulse: pubPulse },
            { kind: 'upsert_pulse', pulse: archivedGuildPulse },
            { kind: 'upsert_pulse', pulse: covertGuisePulse },
          ],
        },
      ],
      prefs: { followedIds: [], readIds: [], dismissedIds: [] },
    };

    const baseRecords: LedgerRecord[] = [
      {
        recordId: 'rec_shadow_member',
        commitId: 'c1',
        branchId: 'main',
        sequence: 1,
        kind: 'world_event',
        storyTime: { lo: tick(1, 8, 0), hi: tick(1, 8, 0), precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'org_shadow', predicate: 'members', value: ['hero_covert'] }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'covert guise is in org_shadow',
        evidenceKind: 'direct',
      },
    ];

    const ixBefore = new WorldIndex(pack, reduce(pack, baseRecords));
    ixBefore.state.clock = { lo: tick(1, 10, 0), hi: tick(1, 10, 0), precision: 'minute' };
    const reduced = reduceLivingWorld(lwState, [], { stateHashes: [''], applied: [] }, tick(1, 10, 0));
    expect(reduced.pulses.map((p) => p.id)).toContain('p_pub_fire');
    expect(reduced.archivedPulses.map((p) => p.id)).toContain('p_archived_guild');

    // Before joining org_guild (active guise is hero_pack, covert guise hero_covert is in org_shadow):
    const accessBefore = computePlayerAccess(ixBefore, 'hero_pack', null, 'hero_pack', ixBefore.state);

    // 1) Query mentioning secret_truth ONLY -> 0 match, 0 leak!
    const secretQueryHits = recallLivingWorldRumors(ixBefore, '打听 SECRET_ARSON_BY_CAPTAIN_404', [], {
      reduced,
      access: accessBefore,
      playerId: 'hero_pack',
    });
    expect(secretQueryHits).toEqual([]);

    // 2) Query about 旧仓库失火 -> recalls public pulse ONLY (NOT unaccessed archived org_guild, NOT covertToActiveGuise org_shadow!)
    const hitsBefore = recallLivingWorldRumors(ixBefore, '听说东区旧仓库失火了？', [], {
      reduced,
      access: accessBefore,
      playerId: 'hero_pack',
    });
    expect(hitsBefore).toHaveLength(1);
    expect(hitsBefore[0].id).toBe('lw:p_pub_fire');
    expect(hitsBefore[0].title).toContain('[风闻·港口早报]');
    expect(hitsBefore[0].title + hitsBefore[0].detail).not.toContain('SECRET_ARSON_BY_CAPTAIN_404');

    // 3) planLanes injects [风闻·港口早报] into world lane & directParents ignores lw:* (preserving ['player','gm'] strictly!)
    const lanesBefore = planLanes(ixBefore, '听说东区旧仓库失火了？', [], 'hero_pack', undefined, {
      reduced,
      access: accessBefore,
      playerId: 'hero_pack',
    });
    const worldLaneBefore = lanesBefore.find((l) => l.role === 'world')!;
    expect(worldLaneBefore.rows.map((r) => r.id)).toContain('lw:p_pub_fire');
    expect(worldLaneBefore.rows.map((r) => r.id)).not.toContain('lw:p_archived_guild');
    expect(worldLaneBefore.rows.map((r) => r.id)).not.toContain('lw:p_covert_only');

    const db = verifyIndex(
      { scope: 's', revision: 1, count: 0, hits: [], proof: sha256(JSON.stringify(searchRows(baseRecords))) },
      's',
      1,
      baseRecords,
      termsFor(ixBefore, '听说东区旧仓库失火了？'),
    );
    const dp = directParents(
      [
        {
          role: 'world',
          candidates: 1,
          selected: hitsBefore,
          requested: hitsBefore,
          started: 0,
          ended: 1,
        },
      ],
      { index: ixBefore, indexed: db.indexed, read: async () => {} },
    );
    expect(dp.rows).toEqual([]);
    expect(dp.roots).toBe(0);

    // 4) Dynamic retroactive unlock: player joins org_guild -> archived circle_scoped rumor IMMEDIATELY becomes recallable!
    const recordsAfter: LedgerRecord[] = [
      ...baseRecords,
      {
        recordId: 'rec_join_guild',
        commitId: 'c2',
        branchId: 'main',
        sequence: 2,
        kind: 'world_event',
        storyTime: { lo: tick(1, 10, 5), hi: tick(1, 10, 5), precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [{ op: 'set', entity_id: 'org_guild', predicate: 'members', value: ['hero_pack'] }],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'hero_pack joined org_guild',
        evidenceKind: 'direct',
      },
    ];
    const ixAfter = new WorldIndex(pack, reduce(pack, recordsAfter));
    ixAfter.state.clock = { lo: tick(1, 10, 10), hi: tick(1, 10, 10), precision: 'minute' };
    const accessAfter = computePlayerAccess(ixAfter, 'hero_pack', null, 'hero_pack', ixAfter.state);

    const hitsAfter = recallLivingWorldRumors(ixAfter, '打听旧仓库失火和货单核销的事', [], {
      reduced,
      access: accessAfter,
      playerId: 'hero_pack',
    });
    expect(hitsAfter.length).toBeLessThanOrEqual(2);
    expect(hitsAfter.map((r) => r.id)).toContain('lw:p_archived_guild');
    const guildRow = hitsAfter.find((r) => r.id === 'lw:p_archived_guild')!;
    expect(guildRow.title).toContain('[风闻·海商行会内刊]');
    expect(guildRow.title + guildRow.detail).not.toContain('SECRET_GUILD_SMUGGLING_999');
    expect(hitsAfter.map((r) => r.id)).not.toContain('lw:p_covert_only');
  });

  it('8b. engine.livingWorldRecallInput() returns valid recall input when active and undefined when unbound, off, or nsfwMode', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, model } = makeEngine();
    // Unbound -> undefined
    expect(engine.livingWorldRecallInput()).toBeUndefined();

    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');
    model.on('living_world', null, () => sampleTickOutput({ pulseId: 'pulse_recall_input' }));
    expect((await engine.evolveLivingWorld()).ok).toBe(true);

    // Active (auto) -> returns valid recall input with reduced pulses & playerAccess
    const inp = engine.livingWorldRecallInput();
    expect(inp).toBeDefined();
    expect(inp!.reduced.pulses.map((p) => p.id)).toEqual(['pulse_recall_input']);
    expect(inp!.access).toBeDefined();

    // nsfwMode -> undefined
    await engine.setNsfwMode(true);
    expect(engine.livingWorldRecallInput()).toBeUndefined();
    await engine.setNsfwMode(false);
    expect(engine.livingWorldRecallInput()).toBeDefined();

    // off mode -> undefined
    await engine.setLivingWorldMode('off');
    expect(engine.livingWorldRecallInput()).toBeUndefined();
  });
});

describe('M18 Polish Refinements — Engine Integration (Items #1, #4-core, #7)', () => {
  it('Item #1 & #4-core: engine passes startTick, lastTick, and followedIds into filterLivingWorldOutput across auto-tick & manual evolve, staggering timestamps deterministically and protecting followed pulses from premature expire', async () => {
    const { text } = makeRichPack({ calm: true });
    const { engine, host, model } = makeEngine();
    const start = tick(1, 8, 0);
    await engine.bind(text, { startTick: start, mode: 'new' });
    await engine.reconcile('init');

    // Advance story clock to Day 1 20:00 (12h later) so first auto-tick triggers with a 6h stagger window [14:00, 20:00]
    model.on('evaluate', (inp) => inp.candidate?.includes('Dusk settles'), { scene_end: at(1, 20, 0) });
    model.draft('Dusk settles over the harbor.');
    host.addUser('I spend the afternoon charting harbor tides.');
    expect(await engine.runOperation('normal')).toBe(true);

    let tickCall = 0;
    model.on('living_world', null, () => {
      tickCall++;
      if (tickCall === 1) {
        return {
          pulses: [
            {
              op: 'spawn',
              id: 'pulse_stagger_a',
              stage: 'foreshadowed',
              topic_label: '南码头灯塔检修',
              entity_ids: ['harbor-clerk'],
              place_ids: ['harbor'],
              org_ids: [],
              secret_truth: '灯塔技师发现了旧电缆裂痕。',
              circle_scoped: null,
              public_open: {
                medium: '码头告示板',
                public_basis: '港务处在告示板贴出灯塔检修公告',
                headline: '南码头灯塔本周例行检修',
                summary: '夜间航标灯将短暂切换为备用灯组。',
                scheduled_time: D(5, 18, 0),
              },
              expires_time: D(6, 18, 0),
            },
            {
              op: 'spawn',
              id: 'pulse_stagger_b',
              stage: 'brewing',
              topic_label: '鱼市早市摊位调整',
              entity_ids: ['harbor-clerk'],
              place_ids: ['harbor'],
              org_ids: [],
              secret_truth: '鱼市管事准备将东侧摊位外租。',
              circle_scoped: null,
              public_open: {
                medium: '港口早报',
                public_basis: '早报刊登了鱼市摊位抽签消息',
                headline: '鱼市东侧摊位重新抽签',
                summary: '本周内完成商贩登记与抽签。',
                scheduled_time: null,
              },
              expires_time: D(6, 12, 0),
            },
          ],
          agendas: [],
        };
      }
      // Second call (manual evolve at Day 1 20:20): LLM tries to prematurely expire BOTH pulses before Day 5/6 deadline!
      return {
        pulses: [
          {
            op: 'expire',
            id: 'pulse_stagger_a',
            stage: 'archived',
            topic_label: '南码头灯塔检修',
            entity_ids: [],
            place_ids: [],
            secret_truth: '模型试图提前过期已关注线索',
            circle_scoped: null,
            public_open: null,
            expires_time: null,
          },
          {
            op: 'expire',
            id: 'pulse_stagger_b',
            stage: 'archived',
            topic_label: '鱼市早市摊位调整',
            entity_ids: [],
            place_ids: [],
            secret_truth: '模型过期未关注线索',
            circle_scoped: null,
            public_open: null,
            expires_time: null,
          },
        ],
        agendas: [],
      };
    });

    // Turn 2 triggers auto-tick at Day 1 20:00
    model.on('evaluate', (inp) => inp.candidate?.includes('Lanterns flicker'), { scene_end: at(1, 20, 20) });
    model.draft('Lanterns flicker along the breakwater.');
    host.addUser('I stroll past the lighthouse.');
    expect(await engine.runOperation('normal')).toBe(true);

    const view1 = engine.livingWorldView(false)!;
    expect(view1.pulses).toHaveLength(2);
    const pA = view1.pulses.find((p) => p.id === 'pulse_stagger_a')!;
    const pB = view1.pulses.find((p) => p.id === 'pulse_stagger_b')!;
    // Both staggered deterministically inside [max(start, target - 360), target] = [Day 1 14:00, Day 1 20:00]
    expect(pA.createdTick).toBe(pA.updatedTick);
    expect(pB.createdTick).toBe(pB.updatedTick);
    expect(pA.createdTick).toBeGreaterThanOrEqual(tick(1, 14, 0));
    expect(pA.createdTick).toBeLessThanOrEqual(tick(1, 20, 0));
    expect(pB.createdTick).toBeGreaterThanOrEqual(tick(1, 14, 0));
    expect(pB.createdTick).toBeLessThanOrEqual(tick(1, 20, 0));
    expect(pA.createdTick).not.toBe(pB.createdTick);

    // Reload parity: exact same staggered timestamps preserved after reload
    host.reload();
    const reloaded = new CanonEngine(host, { taskTimeoutMs: 5000, draftTimeoutMs: 5000 });
    await reloaded.onChatLoaded();
    const viewReload = reloaded.livingWorldView(false)!;
    expect(viewReload.pulses.find((p) => p.id === 'pulse_stagger_a')!.createdTick).toBe(pA.createdTick);
    expect(viewReload.pulses.find((p) => p.id === 'pulse_stagger_b')!.createdTick).toBe(pB.createdTick);

    // Follow pulse_stagger_a, leave pulse_stagger_b unfollowed, then run manual evolveLivingWorld() where LLM emits op='expire' for BOTH!
    await reloaded.toggleWatchPulse('pulse_stagger_a');
    const manRes = await reloaded.evolveLivingWorld();
    expect(manRes.ok).toBe(true);

    const viewAfter = reloaded.livingWorldView(false)!;
    // Followed pulse_stagger_a MUST survive premature expire; unfollowed pulse_stagger_b archives!
    expect(viewAfter.pulses.map((p) => p.id)).toEqual(['pulse_stagger_a']);
    expect(viewAfter.archivedPulses.map((p) => p.id)).toEqual(['pulse_stagger_b']);

    // Also verify auto-tick (`runOperation('normal')` crossing midnight) protects followed pulse_stagger_a from premature expire!
    model.on('evaluate', (inp) => inp.candidate?.includes('Midnight bell'), { scene_end: at(2, 1, 0) });
    model.draft('Midnight bell tolls across the bay.');
    host.addUser('I stay up past midnight at the inn.');
    expect(await reloaded.runOperation('normal')).toBe(true);

    model.on('evaluate', (inp) => inp.candidate?.includes('Early mist'), { scene_end: at(2, 1, 15) });
    model.draft('Early mist rolls in from the harbor.');
    host.addUser('I step onto the balcony.');
    expect(await reloaded.runOperation('normal')).toBe(true);

    const viewAfterAuto = reloaded.livingWorldView(false)!;
    expect(viewAfterAuto.pulses.map((p) => p.id)).toEqual(['pulse_stagger_a']);
  });

  it('Item #7: markPulseRead("all") strictly uses blind-mode livingWorldView(false) so Spoilers ON never contaminates locked silent or unmet circle pulses', async () => {
    const { text } = makeRichPack({
      calm: true,
      orgs: [{ id: 'org_guild', name: '海商行会' }],
    });
    const { engine, host, model } = makeEngine();
    await engine.bind(text, { startTick: tick(1, 8, 0), mode: 'new' });
    await engine.reconcile('init');

    // Seed a player profile so playerId is established (not yet a member of org_guild)
    model.on('profile', null, {
      player: { name: '林白', aliases: [], summary: '港城茶馆老板', public_identity: '茶馆老板' },
      affiliations: [],
      places: [],
      resources: [],
      goals: [],
      relationships: [],
      knowers: [],
      uncertain: [],
    });
    model.on('evaluate', (inp) => inp.candidate?.includes('Tea steams'), { scene_end: at(1, 8, 10) });
    model.draft('Tea steams quietly on the counter.');
    host.addUser('I open the teahouse.');
    expect(await engine.runOperation('normal')).toBe(true);
    const playerId = engine.playerProfile()!.profile.playerId;

    // Seed 3 pulses: 1 public visible, 1 silent underground, 1 unmet org_guild circle_scoped!
    model.on('living_world', null, () => ({
      pulses: [
        {
          op: 'spawn',
          id: 'p_visible_pub',
          stage: 'escalating',
          topic_label: '码头公开拍卖',
          entity_ids: ['harbor-clerk'],
          place_ids: ['harbor'],
          org_ids: [],
          secret_truth: '公开拍卖真相',
          circle_scoped: null,
          public_open: {
            medium: '码头告示板',
            public_basis: '码头告示板公开张贴拍卖通知',
            headline: '码头物资公开拍卖',
            summary: '今日下午公开竞拍补给箱。',
            scheduled_time: null,
          },
          expires_time: D(10, 0, 0),
        },
        {
          op: 'spawn',
          id: 'p_locked_silent',
          stage: 'brewing',
          topic_label: '暗线走私密谋',
          entity_ids: ['harbor-clerk'],
          place_ids: ['harbor'],
          org_ids: [],
          secret_truth: '暗线走私尚未有任何公开迹象',
          circle_scoped: null,
          public_open: null,
          expires_time: D(10, 0, 0),
        },
        {
          op: 'spawn',
          id: 'p_locked_circle',
          stage: 'foreshadowed',
          topic_label: '海商行会内线调度',
          entity_ids: ['harbor-clerk'],
          place_ids: ['harbor'],
          org_ids: ['org_guild'],
          secret_truth: '行会准备更换东区货栈守卫',
          circle_scoped: {
            medium: '海商行会内刊',
            headline: '东区货栈换防通告',
            summary: '行会成员凭牌照入库核对货箱。',
            access: { org_ids: ['org_guild'] },
          },
          public_open: null,
          expires_time: D(10, 0, 0),
        },
      ],
      agendas: [],
    }));
    expect((await engine.evolveLivingWorld()).ok).toBe(true);

    // Turn Spoilers ON in campaign uiPreferences!
    const c = engine.campaign()!;
    c.uiPreferences = { ...(c.uiPreferences || {}), spoilers: true };

    // Confirm spoilers view sees ALL 3 pulses, while blind view sees ONLY p_visible_pub!
    expect(engine.livingWorldView(true)!.pulses.map((p) => p.id).sort()).toEqual([
      'p_locked_circle',
      'p_locked_silent',
      'p_visible_pub',
    ]);
    expect(engine.livingWorldView(false)!.pulses.map((p) => p.id)).toEqual(['p_visible_pub']);
    expect(engine.livingWorldUnreadCount()).toBe(1);

    // Click "Mark all read" while Spoilers is ON!
    await engine.markPulseRead('all');

    // ONLY p_visible_pub may be marked read; locked silent & unmet circle threads MUST stay UNREAD!
    expect(c.livingWorld!.prefs.readIds).toEqual(['p_visible_pub']);
    expect(engine.livingWorldUnreadCount()).toBe(0);

    // Later in story:
    // 1) Player joins org_guild in play -> unlocks p_locked_circle via real circle_scoped org access!
    model.on('evaluate', (inp) => inp.candidate?.includes('welcomes you into 海商行会'), {
      scene_end: at(1, 8, 30),
      transitions: [
        {
          entity_id: 'org_guild',
          predicate: 'members',
          op: 'add',
          value: [playerId],
          until: 'lasting',
          quote: 'welcomes you into 海商行会',
        },
      ],
    });
    model.draft('The guild steward welcomes you into 海商行会 and hands you a brass seal.');
    host.addUser('I sign the guild registry to join 海商行会.');
    expect(await engine.runOperation('normal')).toBe(true);

    // 2) p_locked_silent is discovered in story -> unlocks p_locked_silent!
    const lw = c.livingWorld!;
    lw.batches.push({
      id: 'b_unlock_silent',
      at: Date.now(),
      kind: 'evolve',
      tick: tick(1, 8, 30),
      anchor: lw.batches[0].anchor,
      basisStateHash: lw.batches[0].basisStateHash,
      ops: [
        { kind: 'discover_pulse', pulseId: 'p_locked_silent', tick: tick(1, 8, 30) },
      ],
    });

    const blindAfterUnlock = engine.livingWorldView(false)!;
    const vPub = blindAfterUnlock.pulses.find((p) => p.id === 'p_visible_pub')!;
    const vCircle = blindAfterUnlock.pulses.find((p) => p.id === 'p_locked_circle')!;
    const vSilent = blindAfterUnlock.pulses.find((p) => p.id === 'p_locked_silent')!;
    expect(vPub.read).toBe(true);
    expect(vCircle.visibilityTier).toBe('circle');
    expect(vCircle.read).toBe(false);
    expect(vSilent.discoveredByPlayer).toBe(true);
    expect(vSilent.read).toBe(false);
    expect(engine.livingWorldUnreadCount()).toBe(2);
  });
});
