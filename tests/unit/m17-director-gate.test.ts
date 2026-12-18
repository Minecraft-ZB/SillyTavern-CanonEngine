// M17 Wave 2 Stream B: Director Pacing, Repair-Noise Audit (with recognition 1-retry refinement),
// Dual runGate Alignment, Clock Anti-Rollback, Topic-Level Anti-Pestering & Reopen, and Auto-Docking API.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick, at, D, occ } from './fake';
import { ROOT, demoRaw, load } from './helpers';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import { retrieve } from '../../src/core/runtime/context';
import { runGate, type GateInput } from '../../src/core/runtime/gate';
import { DEFAULT_PLAYER_VOICE, playerVoice, VOICE_KINDS } from '../../src/core/runtime/voice';
import {
  DEFAULT_NARRATIVE_PACING,
  NARRATIVE_PACINGS,
  normalizePacing,
  directorBlock,
  pacingTurnNote,
  suggestNextDock,
  MIN_DOCK_GAP_MIN,
  foldQuoteText,
  quoteIndexInText,
  isStrongDismissal,
} from '../../src/core';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
const loadedDemo = load(demoRaw());
const atMin = (day: number, h: number, m = 0) => ({ lo: D(day, h, m), hi: D(day, h, m), precision: 'minute' as const });

const PROFILE = {
  player: { name: 'Ash', aliases: [], summary: 'a dock worker', public_identity: '' },
  affiliations: [],
  places: [],
  resources: [],
  goals: [],
  relationships: [],
  knowers: [],
  uncertain: [],
};

function makeGateInput(overrides: Partial<GateInput> = {}): GateInput {
  const index = new WorldIndex(loadedDemo, reduce(loadedDemo, []));
  const clockTick = overrides.clockTick ?? tick(1, 9, 30);
  const base: GateInput = {
    pack: loadedDemo,
    index,
    clockTick,
    text: 'You finish paying a few coins and step out onto the harbor road toward the square.',
    userText: 'I head toward the square.',
    userSource: { messageId: 'm1', contentHash: 'h1' },
    plan: null,
    mode: 'draft',
    forced: false,
    stagedHard: new Map(),
    claims: [],
    voice: { ...DEFAULT_PLAYER_VOICE },
    pacing: 'episodic',
    chanceBlocking: true,
    retrieval: retrieve(index, { refs: [], claims: [], sceneEntityIds: [], causalSeedEntityIds: [], freeText: [], checkpointTick: clockTick }),
    evaluation: {
      ...{
        decision: 'retain' as const,
        scene_end: atMin(1, 9, 40),
        flashback: false,
        claim_checks: [],
        transitions: [],
        occurrences: [],
        state_claims: [],
        player_actions: [],
        step_enactments: [],
        new_entities: [],
        violations: [],
        hard_checks: [],
        scene_entities: [],
        present: [],
        summary: '',
      },
    },
  };
  return { ...base, ...overrides };
}

describe('M17 core index exports', () => {
  it('re-exports all Wave 3 required symbols from src/core/index.ts', () => {
    expect(DEFAULT_NARRATIVE_PACING).toBe('episodic');
    expect(NARRATIVE_PACINGS).toEqual(['slow', 'episodic', 'chapter']);
    expect(normalizePacing('chapter')).toBe('chapter');
    expect(normalizePacing('bogus')).toBe('episodic');
    expect(typeof directorBlock).toBe('function');
    expect(typeof pacingTurnNote).toBe('function');
    expect(typeof suggestNextDock).toBe('function');
    expect(MIN_DOCK_GAP_MIN).toBe(60);
    expect(typeof foldQuoteText).toBe('function');
    expect(typeof quoteIndexInText).toBe('function');
    expect(typeof isStrongDismissal).toBe('function');
  });
});

describe('M17 Gate — Module 3A Routine-Inertia Exemption', () => {
  it('downgrades routine movement & uncategorized non-decision acts to warning in episodic/chapter, while redlines stay blocking', () => {
    const moveQuote = 'step out onto the harbor road toward the square';
    const gEp = makeGateInput({
      pacing: 'episodic',
      evaluation: {
        ...makeGateInput().evaluation,
        player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: 'movement' }],
      },
    });
    const resEp = runGate(gEp);
    expect(resEp.violations).toEqual([]);
    expect(resEp.warnings.join(' ')).toMatch(/routine-inertia exemption.*movement/);

    const gCh = makeGateInput({
      pacing: 'chapter',
      evaluation: {
        ...makeGateInput().evaluation,
        player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: null }],
      },
    });
    const resCh = runGate(gCh);
    expect(resCh.violations).toEqual([]);
    expect(resCh.warnings.join(' ')).toMatch(/routine-inertia exemption/);

    // slow pacing strictly blocks movement
    const resSlow = runGate(makeGateInput({
      pacing: 'slow',
      evaluation: {
        ...makeGateInput().evaluation,
        player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: 'movement' }],
      },
    }));
    expect(resSlow.violations.join(' ')).toMatch(/leaves to themselves \(movement\)/);

    // active combat strictly blocks movement even in chapter pacing
    const resCombat = runGate(makeGateInput({
      pacing: 'chapter',
      evaluation: {
        ...makeGateInput().evaluation,
        fight: { starts: { participants: ['mira'], why: 'ambush', quote: moveQuote } } as any,
        player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: 'movement' }],
      },
    }));
    expect(resCombat.violations.join(' ')).toMatch(/leaves to themselves \(movement\)/);

    // 0-puppet mode (!actions && !trivial) strictly blocks movement
    const zeroPuppet = playerVoice(Object.fromEntries(VOICE_KINDS.map((k) => [k, false])));
    const resZero = runGate(makeGateInput({
      pacing: 'chapter',
      voice: zeroPuppet,
      evaluation: {
        ...makeGateInput().evaluation,
        player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: 'movement' }],
      },
    }));
    expect(resZero.violations.join(' ')).toMatch(/leaves to themselves \(movement\)/);

    // ALL redline categories stay strictly blocking even in chapter pacing
    for (const cat of ['decisions', 'items', 'skills', 'combat', 'secrets', 'intervention'] as const) {
      const resRed = runGate(makeGateInput({
        pacing: 'chapter',
        evaluation: {
          ...makeGateInput().evaluation,
          player_actions: [{ quote: moveQuote, authorized_by_quote: null, category: cat }],
        },
      }));
      expect(resRed.violations.join(' ')).toMatch(new RegExp(`leaves to themselves \\(${cat}\\)`));
    }
  });
});

describe('M17 Gate — Module 3C Repair-Noise Audit & Recognition Refinement', () => {
  it('recognition blocks on attempt 0 (chanceBlocking: true) and warns on attempt >= 1 (chanceBlocking: false); redlines always block', () => {
    const text = 'A regular squints at you. "And who are you?" she asks.';
    const mk = (chanceBlocking: boolean, violations: { code: string; quote?: string; detail: string; blocking?: boolean }[], bindingDecisions = 0) =>
      runGate(makeGateInput({
        text,
        chanceBlocking,
        bindingDecisions,
        evaluation: { ...makeGateInput().evaluation, violations },
      }));

    // recognition: attempt 0 blocks
    const rec0 = mk(true, [{ code: 'recognition', quote: 'And who are you?', detail: 'regular fails to recognize player', blocking: true }]);
    expect(rec0.violations.join(' ')).toMatch(/regular fails to recognize player/);

    // recognition: attempt >= 1 warns (never stalls)
    const rec1 = mk(false, [{ code: 'recognition', quote: 'And who are you?', detail: 'regular fails to recognize player', blocking: true }]);
    expect(rec1.violations).toEqual([]);
    expect(rec1.warnings.join(' ')).toMatch(/regular fails to recognize player/);

    // Hard redlines NEVER downgrade even when chanceBlocking: false
    for (const red of [
      { code: 'identity_leak', quote: 'And who are you?', detail: 'stranger knows secret alter-ego', blocking: true },
      { code: 'same_body_conflict', quote: 'And who are you?', detail: 'two guises co-present', blocking: true },
      { code: 'secret_leak', quote: 'And who are you?', detail: 'reveals player secret', blocking: true },
      { code: 'contradiction', quote: 'And who are you?', detail: 'contradicts recorded death', blocking: true },
      { code: 'unsupported', quote: 'And who are you?', detail: 'invents major past battle', blocking: true },
      { code: 'engagement_pressure', quote: 'And who are you?', detail: 'pushes declined topic via another NPC', blocking: true },
    ]) {
      const r = mk(false, [red], 1);
      expect(r.violations.length).toBeGreaterThan(0);
    }
  });

  it('always warns on wrong_address, character_caricature, stray time/format complaints, and quote-less vague agency when playerActions clean', () => {
    const text = 'Mira smiles at you across the counter. "Welcome back," she says.';
    const res = runGate(makeGateInput({
      text,
      chanceBlocking: true,
      evaluation: {
        ...makeGateInput().evaluation,
        violations: [
          { code: 'wrong_address', quote: 'Welcome back', detail: 'used casual greeting instead of formal title', blocking: true },
          { code: 'character_caricature', quote: 'Mira smiles', detail: 'slightly exaggerated quirk', blocking: true },
          { code: 'time_skip', detail: 'advanced 30 minutes without granular blow-by-blow', blocking: true },
          { code: 'pacing', detail: 'moved briskly through the meal', blocking: true },
          { code: 'format_panel', detail: 'panel divider style differed slightly', blocking: true },
          { code: 'style_tone', detail: 'prose felt brief', blocking: true },
          { code: 'agency', detail: 'slightly steered the mood without quoting a player act', blocking: true },
        ],
      },
    }));
    expect(res.violations).toEqual([]);
    expect(res.warnings.length).toBeGreaterThanOrEqual(7);
  });

  it('downgrades coverageGaps for synthetic d_* and non-narrator claims while keeping real narrator recollection/causal gaps', () => {
    const text = 'Mira mentions the harbor fire and remembers the old treaty.';
    const res = runGate(makeGateInput({
      text,
      claims: [
        { id: 'd_mira', quote: 'Mira', kind: 'state', entityPhrases: ['Mira'], assertion: 'narrator', expected: null, synthetic: true },
        { id: 'c_dlg', quote: 'harbor fire', kind: 'recollection', entityPhrases: [], assertion: 'dialogue', expected: null },
        { id: 'c_rumor', quote: 'old treaty', kind: 'causal', entityPhrases: [], assertion: 'rumor', expected: null },
        { id: 'c_state', quote: 'Mira mentions', kind: 'state', entityPhrases: [], assertion: 'narrator', expected: null },
        { id: 'c_real_rec', quote: 'the old treaty', kind: 'recollection', entityPhrases: [], assertion: 'narrator', expected: null },
      ],
      evaluation: {
        ...makeGateInput().evaluation,
        claim_checks: [],
      },
    }));
    expect(res.coverageGaps).toHaveLength(1);
    expect(res.coverageGaps[0]).toContain('c_real_rec');
    expect(res.warnings.filter((w) => w.includes('downgraded to warning'))).toHaveLength(4);
  });

  it('auto-calibrates unknown pack_event_id via title match or clearing + warning, while missed HARD stays caught', () => {
    const text = 'Crossbow bolts fly at Mira on the harbor road.';
    // Title-match fallback -> remaps bogus id to real medic-ambush
    const matched = runGate(makeGateInput({
      text,
      clockTick: tick(1, 10, 0),
      evaluation: {
        ...makeGateInput().evaluation,
        scene_end: atMin(1, 10, 5),
        occurrences: [occ('o1', 'Ambush of Mira', 'Crossbow bolts fly at Mira', { pack_event_id: 'typo-ambush-id', disposition: 'occurred', actors: ['mira'] })],
      },
    }));
    expect(matched.violations).toEqual([]);
    expect(matched.warnings.join(' ')).toMatch(/matched canonical event.*medic-ambush/);
    expect(matched.records.some((r) => r.packEventId === 'medic-ambush')).toBe(true);

    // Unmatchable id -> cleared to ordinary occurrence + warning (no blocking violation)
    const cleared = runGate(makeGateInput({
      text,
      evaluation: {
        ...makeGateInput().evaluation,
        occurrences: [occ('o1', 'Street chatter', 'Crossbow bolts fly at Mira', { pack_event_id: 'hallucinated-999', disposition: 'occurred', actors: ['mira'] })],
      },
    }));
    expect(cleared.violations).toEqual([]);
    expect(cleared.warnings.join(' ')).toMatch(/hallucinated-999.*cleared/);
    expect(cleared.records.some((r) => r.packEventId === 'hallucinated-999')).toBe(false);
    expect(cleared.records.some((r) => r.occurrences?.[0]?.title === 'Street chatter')).toBe(true);
  });

  it('auto-promotes HARD occurrence when disposition=occurred + all deltas present and hc omitted, but blocks explicit missing/contradicted hc', () => {
    const text = 'At dawn, war erupts across the piers and the harbor conflict begins.';
    const baseEval = () => ({
      ...makeGateInput().evaluation,
      scene_end: atMin(2, 9, 0),
      occurrences: [occ('o1', 'The harbor conflict begins', 'the harbor conflict begins', { pack_event_id: 'conflict-begins', disposition: 'occurred', actors: ['council', 'union'] })],
      transitions: [{ op: 'set' as const, entity_id: 'conflict', predicate: 'active', value: true, quote: 'the harbor conflict begins', occurrence_ref: 'o1', until: 'lasting' }],
    });

    // Omitted hc row -> auto-confirmed + warning
    const promoted = runGate(makeGateInput({
      text,
      clockTick: tick(2, 8, 50),
      evaluation: { ...baseEval(), hard_checks: [] },
    }));
    expect(promoted.violations).toEqual([]);
    expect(promoted.hardFulfilled).toContain('conflict-begins');
    expect(promoted.warnings.join(' ')).toMatch(/hard_checks row was omitted; auto-confirmed/);

    // Explicit hc with status 'missing' -> still strictly blocking
    const explicitMissing = runGate(makeGateInput({
      text,
      clockTick: tick(2, 8, 50),
      evaluation: { ...baseEval(), hard_checks: [{ event_id: 'conflict-begins', status: 'missing', occurrence_ref: 'o1', quote: null }] },
    }));
    expect(explicitMissing.violations.join(' ')).toMatch(/did not confirm the required content.*missing/);
  });

  it('auto-calibrates minor backwards time drift (<=30m or approx <=60m w/o explicit earlier time) while blocking genuine backwards jumps', () => {
    const clockTick = tick(1, 10, 0);

    // 20m backwards drift -> clamped up to clockTick + warning
    const minor = runGate(makeGateInput({
      clockTick,
      evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 9, 40) },
    }));
    expect(minor.violations).toEqual([]);
    expect(minor.sceneEnd?.lo).toBe(clockTick);
    expect(minor.warnings.join(' ')).toMatch(/minor backwards drift/);

    // 45m approx drift without explicit earlier time -> clamped + warning
    const approxDrift = runGate(makeGateInput({
      clockTick,
      evaluation: { ...makeGateInput().evaluation, scene_end: { lo: D(1, 9, 15), hi: D(1, 9, 15), precision: 'approx' } },
    }));
    expect(approxDrift.violations).toEqual([]);
    expect(approxDrift.sceneEnd?.lo).toBe(clockTick);

    // 45m approx drift WITH explicit earlier clock in time_evidence -> stays blocking
    const approxExplicit = runGate(makeGateInput({
      clockTick,
      text: 'The station clock reads 09:15 in the morning.',
      evaluation: {
        ...makeGateInput().evaluation,
        scene_end: { lo: D(1, 9, 15), hi: D(1, 9, 15), precision: 'approx' },
        time_evidence: [{ quote: '09:15', kind: 'now', at: { lo: D(1, 9, 15), hi: D(1, 9, 15) } }],
      },
    }));
    expect(approxExplicit.violations.join(' ')).toMatch(/moves backwards/);

    // 90m backwards jump -> strictly blocking
    const major = runGate(makeGateInput({
      clockTick,
      evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 8, 30) },
    }));
    expect(major.violations.join(' ')).toMatch(/moves backwards/);
  });

  it('caps required contact omission by deadline/chanceBlocking, fixes chanceCompanions present check, and passes chanceBlocking to gateHostility', () => {
    const reqOpp: any = {
      id: 'opp_1',
      scopeKind: 'faction',
      scopeRef: 'union',
      scopeLabel: 'Union summons',
      actors: ['union'],
      kind: 'request',
      contact: 'A Union runner delivers an urgent summons.',
      motivation: 'union member',
      knowledge: 'member',
      establishes: [],
      directImpact: true,
      earliest: tick(1, 9, 0),
      latest: tick(1, 12, 0),
    };

    // Before latest: attempt 0 blocks, attempt 1 warns
    const req0 = runGate(makeGateInput({ required: [reqOpp], chanceBlocking: true, evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 10, 0) } }));
    expect(req0.violations.join(' ')).toMatch(/must reach the player character/);
    const req1 = runGate(makeGateInput({ required: [reqOpp], chanceBlocking: false, evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 10, 0) } }));
    expect(req1.violations).toEqual([]);
    expect(req1.warnings.join(' ')).toMatch(/must reach the player character/);

    // At/past latest: ALWAYS blocking even on attempt >= 1
    const reqPast = runGate(makeGateInput({ required: [reqOpp], chanceBlocking: false, evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 12, 5) } }));
    expect(reqPast.violations.join(' ')).toMatch(/must reach the player character/);

    // chanceCompanions: mentioned in sceneEntities only (NOT in present) -> no violation and no warning
    const comp = { eventId: 'medic-ambush', personId: 'mira', lo: tick(1, 10, 0), title: 'Ambush of Mira', who: 'Mira', loose: false };
    const onlyMentioned = runGate(makeGateInput({
      chanceCompanions: [comp],
      chanceBlocking: true,
      evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 10, 30), scene_entities: ['mira'], present: [] },
    }));
    expect(onlyMentioned.violations).toEqual([]);
    expect(onlyMentioned.warnings).toEqual([]);

    // chanceCompanions: physically present but grazed boundary (< c.lo + 15) -> warning only
    const grazed = runGate(makeGateInput({
      chanceCompanions: [comp],
      chanceBlocking: true,
      evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 10, 10), scene_entities: ['mira'], present: ['mira'] },
    }));
    expect(grazed.violations).toEqual([]);
    expect(grazed.warnings.join(' ')).toMatch(/comes to Mira without warning/);

    // chanceCompanions: physically present and loose === true -> warning only
    const looseComp = runGate(makeGateInput({
      chanceCompanions: [{ ...comp, loose: true }],
      chanceBlocking: true,
      evaluation: { ...makeGateInput().evaluation, scene_end: atMin(1, 10, 30), scene_entities: ['mira'], present: ['mira'] },
    }));
    expect(looseComp.violations).toEqual([]);
    expect(looseComp.warnings.join(' ')).toMatch(/comes to Mira without warning/);

    // gateHostility receives chanceBlocking: due grudge blocks on attempt 0, warns on attempt 1
    const dueGrudge: any = { kind: 'grudge', grudge: { holder: 'tomas', why: 'betrayed at dock', quote: 'I will get you', comes: tick(1, 9, 0) } };
    const host0 = runGate(makeGateInput({ hostility: { due: dueGrudge, playerId: null }, chanceBlocking: true }));
    expect(host0.violations.join(' ')).toMatch(/holds a grudge/);
    const host1 = runGate(makeGateInput({ hostility: { due: dueGrudge, playerId: null }, chanceBlocking: false }));
    expect(host1.violations).toEqual([]);
    expect(host1.warnings.join(' ')).toMatch(/holds a grudge/);
  });

  it('Module 2A: order:/side: step enactments accept bilingual punctuation & Trad/Simp variants via quoteInText({ allowEllipsis: false })', () => {
    const text = '「舊鐘樓的大門已經打開」，港口的霧氣散去。';
    const res = runGate(makeGateInput({
      text,
      orderStepIds: ['order:step1'],
      sideStepIds: ['side:sl1:obj1'],
      evaluation: {
        ...makeGateInput().evaluation,
        occurrences: [occ('o1', '钟楼开门', '「旧钟楼的大门已经打开」')],
        step_enactments: [
          { step_id: 'order:step1', occurrence_ref: 'o1', quote: '“旧钟楼的大门已经打开”' },
          { step_id: 'side:sl1:obj1', occurrence_ref: 'o1', quote: '旧钟楼的大门已经打开' },
        ],
      },
    }));
    expect(res.violations).toEqual([]);
    const rec = res.records.find((r) => r.occurrences?.[0]?.title === '钟楼开门');
    expect(rec?.orderStepIds).toEqual(['order:step1']);
    expect(rec?.sideStepIds).toEqual(['side:sl1:obj1']);

    // Ellipsis-stitched step quote is still strictly rejected
    const resEllipsis = runGate(makeGateInput({
      text: '旧钟楼的大门并没有打开。',
      orderStepIds: ['order:step1'],
      evaluation: {
        ...makeGateInput().evaluation,
        occurrences: [occ('o1', '钟楼开门', '旧钟楼的大门并没有打开。')],
        step_enactments: [{ step_id: 'order:step1', occurrence_ref: 'o1', quote: '旧钟楼的大门...打开' }],
      },
    }));
    expect(resEllipsis.records.flatMap((r) => r.orderStepIds || [])).toEqual([]);
  });
});

describe('M17 Engine — Pacing, Dual runGate Alignment, Clock Anti-Rollback, Topic-Blocks & Auto-Dock', () => {
  async function setupEngine(opts: { startTick?: number; originDate?: { y: number; m: number; d: number } | null; pacing?: 'slow' | 'episodic' | 'chapter' } = {}) {
    const x = makeEngine(opts.pacing ? { narrativePacing: opts.pacing } : {});
    (x.host as any).persona = () => ({ name: 'Ash', description: 'Ash, a dock worker.' });
    x.model.on('profile', null, PROFILE);
    await x.engine.bind(demo, { startTick: opts.startTick ?? tick(1, 8, 30), originDate: opts.originDate ?? null, mode: 'new' });
    await x.engine.reconcile('test');
    return x;
  }

  it('engine.pacing() / setPacing() persists per-campaign pacing, passes director_pacing & untimedAdvanceMax, and updates gmRules/lengthNote', async () => {
    const x = await setupEngine();
    expect(x.engine.pacing()).toBe('episodic');
    expect(x.engine.narrativePacing()).toBe('episodic');

    const savesBefore = x.host.saves;
    await x.engine.setPacing('chapter');
    expect(x.engine.pacing()).toBe('chapter');
    expect(x.engine.campaign()!.pacing).toBe('chapter');
    expect(x.host.saves).toBe(savesBefore + 1);
    expect(x.engine.campaign()!.configRevisions.at(-1)?.summary).toMatch(/chapter/);

    x.model.vouchTime = false; // test untimedAdvanceMax(chapter) = 120m without time_evidence
    x.host.addUser('I stroll along the harbor.');
    x.model.draft('An uneventful montage carries you along the waterfront to the south gate. [PC1]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[PC1]'), {
      scene_end: at(1, 10, 0), // +90m untimed (within chapter 120m ceiling, > slow 20m & episodic 45m)
      time_evidence: [],
    });
    expect(await x.engine.runOperation('normal')).toBe(true);
    const evalCall = x.model.tasks('evaluate').at(-1)!;
    expect(evalCall.input.director_pacing).toBe('chapter');
    expect(String(x.model.tasks('draft').at(-1)!.input.engineContext)).toContain('DIRECTOR PACING (chapter');
    expect(String(x.model.tasks('draft').at(-1)!.input.lengthNote)).toContain('Director pacing (chapter)');
    // Scene end preserved at +90m (10:00) because untimedAdvanceMax('chapter') === 120
    expect(x.engine.current!.replay.state.clock.lo).toBe(tick(1, 10, 0));
  });

  it('BOTH runGate call sites (reviewCandidate & offscreen re-gate) stay aligned on pacing & topic-level bindingDecisions', async () => {
    const x = await setupEngine({ startTick: tick(1, 9, 30) });
    // First establish a strong in-character dismissal on a storyline topic -> BINDING
    x.host.addUser('我对那个神秘走私案没兴趣，别再找我了。');
    x.model.on('extract_user', (i) => String(i.message).includes('没兴趣'), {
      statements: [{
        kind: 'engagement',
        quote: '我对那个神秘走私案没兴趣，别再找我了',
        summary: 'strongly dismissed smuggling topic',
        stance: 'declined',
        scope_kind: 'storyline',
        scope_ref: 'smuggling',
        scope_label: '神秘走私案',
        until: null,
      }],
      references: [],
      scene_entities: [],
    }, true);
    x.model.draft('The harbor stays quiet as you leave the tavern. [AL0]');
    expect(await x.engine.runOperation('normal')).toBe(true);

    // Next turn crosses medic-ambush (10:00) so adjudicateInterval fires AND offscreen re-gate (L2491) runs!
    // Draft 1 includes routine movement (must be allowed by pacing in BOTH runGate calls) AND an engagement_pressure violation (must BLOCK in BOTH!).
    x.host.addUser('I walk down to the docks until noon.');
    x.model.draft(
      'You walk down to the docks while a messenger begs you to join the smuggling case. [AL1]',
      'You walk down to the docks and watch the boats roll in. [AL2]',
    );
    x.model.on('evaluate', (i) => String(i.candidate).includes('[AL1]'), {
      scene_end: at(1, 12, 0),
      player_actions: [{ quote: 'You walk down to the docks', authorized_by_quote: null, category: 'movement' }],
      violations: [{ code: 'engagement_pressure', quote: 'a messenger begs you to join the smuggling case', detail: 're-pushes declined smuggling topic via another messenger', blocking: true }],
    });
    x.model.on('evaluate', (i) => String(i.candidate).includes('[AL2]'), {
      scene_end: at(1, 12, 0),
      player_actions: [{ quote: 'You walk down to the docks', authorized_by_quote: null, category: 'movement' }],
    });
    expect(await x.engine.runOperation('normal')).toBe(true);
    // Proves offscreen interval adjudication + L2488/L2491 offscreen re-gate ran on BOTH drafts!
    const al1Evals = x.model.tasks('evaluate').filter((c) => String(c.input.candidate).includes('[AL1]'));
    const al2Evals = x.model.tasks('evaluate').filter((c) => String(c.input.candidate).includes('[AL2]'));
    expect(al1Evals.length).toBeGreaterThanOrEqual(2);
    expect(al1Evals.at(-1)!.input.staged_offscreen.length).toBeGreaterThan(0);
    expect(al2Evals.length).toBeGreaterThanOrEqual(2);
    expect(al2Evals.at(-1)!.input.staged_offscreen.length).toBeGreaterThan(0);
    const tr = x.engine.lastTrace!;
    expect(tr.attempts).toHaveLength(2);
    // Attempt 0 blocked ONLY for engagement_pressure (NOT movement!) even after offscreen re-gate
    expect(tr.attempts[0].violations.join(' ')).toMatch(/pulls the player toward something they declined/);
    expect(tr.attempts[0].violations.join(' ')).not.toMatch(/leaves to themselves \(movement\)/);
    // Attempt 1 passed cleanly with routine movement under episodic pacing across BOTH runGate sites!
    expect(tr.attempts[1].violations).toEqual([]);
  });

  it('Module 2B: passes calendar_anchor & card_time to models and uses cardFloor to prevent cross-month date-less rollback', async () => {
    // Origin = 2020-09-28 (D0), clock = D2 2020-09-30 22:00; cardDate already shows 2020-10-01 09:00 (D3)
    const x = await setupEngine({ startTick: tick(2, 22, 0), originDate: { y: 2020, m: 9, d: 28 } });
    (x.host as any).cardDate = () => '2020-10-01 09:00';
    x.model.vouchTime = false;

    x.host.addUser('I grab breakfast and glance at my watch.');
    x.model.draft('At 09:15 you finish your coffee and head outside. [CK1]');
    // Reviewer (anchored on clockTick D2) mistakenly places bare "09:15" on D2 instead of D3
    x.model.on('evaluate', (i) => String(i.candidate).includes('[CK1]'), {
      scene_end: at(2, 22, 15),
      time_evidence: [{ quote: '09:15', kind: 'now', at: { lo: D(2, 9, 15), hi: D(2, 9, 15) } }],
    });
    expect(await x.engine.runOperation('normal')).toBe(true);

    // extract_user & evaluate both received calendar_anchor with September's 30 days & 2020-10-01 (D3)
    const ext = x.model.tasks('extract_user').at(-1)!;
    expect(ext.input.current_time.calendar_anchor).toEqual({ month_days: 30, next_month_start: '2020-10-01 (D3)' });
    const ev = x.model.tasks('evaluate').at(-1)!;
    expect(ev.input.calendar_anchor).toEqual({ month_days: 30, next_month_start: '2020-10-01 (D3)' });
    expect(ev.input.card_time).toMatch(/^2020-10-01 09:00 \(D3\)$/);
    // Committed clock advanced to D3 (>= 09:00) and NEVER rolled back to D2!
    expect(x.engine.current!.replay.state.clock.lo).toBeGreaterThanOrEqual(tick(3, 9, 0));
  });

  it('Module 1: topic-level BINDING filters sideLineCues, enriches integrationView (blind vs spoilers), and engine.reopenTopic lifts all scopes', async () => {
    const x = await setupEngine({ startTick: tick(1, 8, 30) });
    // Attach a sideLine to the campaign
    x.engine.campaign()!.sideLines = [{
      id: 'sl-lantern',
      title: '灯塔夜巡委托',
      summary: '夜间去旧灯塔排查信号异常',
      category: 'companion',
      participants: ['Mira'],
      triggers: { keywords: ['灯塔', '夜巡'] },
      objectives: [{ id: 'obj1', title: '前往灯塔检查', summary: '在夜色下检查旧灯塔的透镜' }],
    }];

    // Turn 1: a contact about a pack event ('medic-ambush') arrives
    x.host.addUser('I check the notice board.');
    x.model.draft('Tomas hands you a note about the harbor ambush and Mira mentions the lantern patrol. [TB1]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[TB1]'), {
      contacts: [{
        quote: 'hands you a note about the harbor ambush',
        actors: ['tomas'],
        kind: 'request',
        scope_kind: 'event',
        scope_ref: 'medic-ambush',
        scope_label: 'Ambush of Mira',
        opportunity_id: null,
      }],
    });
    expect(await x.engine.runOperation('normal')).toBe(true);
    const contactRec = x.engine.current!.replay.state.contacts[0];

    // Turn 2: player strongly dismisses BOTH the contact's event topic AND the side-line topic
    x.host.addUser('我对那个伏击的事没兴趣，灯塔夜巡委托也恕不奉陪。');
    x.model.on('extract_user', (i) => String(i.message).includes('恕不奉陪'), {
      statements: [
        {
          kind: 'engagement',
          quote: '我对那个伏击的事没兴趣',
          summary: 'dismissed ambush contact',
          stance: 'declined',
          scope_kind: 'contact',
          scope_ref: contactRec.recordId,
          scope_label: null,
          until: null,
        },
        {
          kind: 'engagement',
          quote: '灯塔夜巡委托也恕不奉陪',
          summary: 'dismissed lantern side-line',
          stance: 'declined',
          scope_kind: 'storyline',
          scope_ref: 'lantern',
          scope_label: '灯塔夜巡委托',
          until: null,
        },
      ],
      references: [],
      scene_entities: [],
    }, true);
    x.model.draft('Tomas shrugs and walks away. [TB2]');
    expect(await x.engine.runOperation('normal')).toBe(true);

    // Side-line cues must NOT inject the dismissed 灯塔夜巡委托 even when player mentions 灯塔
    x.host.addUser('我路过旧灯塔外面的海岸。');
    x.model.draft('Waves crash below the headland. [TB3]');
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(String(x.model.tasks('draft').at(-1)!.input.engineContext)).not.toContain('可选支线');

    // integrationView(false) vs integrationView(true)
    const blindView = x.engine.integrationView(false)!;
    const spoilView = x.engine.integrationView(true)!;
    expect(blindView.topicBlocks).toHaveLength(2);
    const evBlockBlind = blindView.topicBlocks.find((b) => b.topicKey === 'event:medic-ambush')!;
    const evBlockSpoil = spoilView.topicBlocks.find((b) => b.topicKey === 'event:medic-ambush')!;
    expect(evBlockBlind.topicLabel).toBe('•••'); // spoiler-masked when !spoilers!
    expect((evBlockBlind as any).linkedEventTitles).toBeUndefined();
    expect(evBlockBlind.linkedEventCount).toBeGreaterThanOrEqual(1);
    expect(evBlockBlind.bindingReason).toBe('strong_dismissal');
    expect(evBlockSpoil.topicLabel).toBe('Ambush of Mira');
    expect(evBlockSpoil.linkedEventTitles).toContain('Ambush of Mira');

    // Contact enriched with blockedByBinding + blockTopicKey
    const cView = blindView.contacts.find((k) => k.recordId === contactRec.recordId)!;
    expect(cView.blockedByBinding).toBe(true);
    expect(cView.blockTopicKey).toBe('event:medic-ambush');

    // Decisions enriched with Module 1 metadata
    const dView = blindView.decisions.find((d) => d.topicKey === 'side:sl-lantern')!;
    expect(dView.binding).toBe(true);
    expect(dView.bindingReason).toBe('strong_dismissal');
    expect(dView.rejectionCount).toBe(1);
    expect(dView.topicLabel).toBe('灯塔夜巡委托');

    // engine.reopenTopic lifts the entire topic block & clears integrationCache
    x.engine.campaign()!.integrationCache = { key: 'stale', at: 1, tick: 1, opportunities: [], assessments: [], dropped: [] };
    await x.engine.reopenTopic('event:medic-ambush');
    expect(x.engine.campaign()!.integrationCache).toBeUndefined();
    const afterReopen = x.engine.integrationView(true)!;
    expect(afterReopen.topicBlocks.some((b) => b.topicKey === 'event:medic-ambush')).toBe(false);
    expect(afterReopen.contacts.find((k) => k.recordId === contactRec.recordId)?.blockedByBinding).toBeUndefined();
    expect(afterReopen.decisions.filter((d) => d.topicKey === 'event:medic-ambush' && d.stance === 'declined').every((d) => !d.active && !d.binding)).toBe(true);

    // Reopen side-line topic too -> sideLineCues resumes injecting it!
    await x.engine.reopenTopic('side:sl-lantern');
    x.host.addUser('我打算去灯塔看看夜巡的情况。');
    x.model.draft('The old lantern flickers against the dusk. [TB4]');
    expect(await x.engine.runOperation('normal')).toBe(true);
    const reopenedCtx = String(x.model.tasks('draft').at(-1)!.input.engineContext);
    expect(reopenedCtx).toContain('可选支线');
    expect(reopenedCtx).toContain('灯塔夜巡委托');
  });

  it('Module 3B: engine.nextDock(false) hides canon event & grudge spoilers while engine.nextDock(true) reveals exact labels', async () => {
    const x = await setupEngine({ startTick: tick(1, 8, 30) });
    // medic-ambush is at D1 10:00 (90m ahead > 60m MIN_DOCK_GAP_MIN)
    const blind = x.engine.nextDock(false)!;
    const spoil = x.engine.nextDock(true)!;
    expect(blind).not.toBeNull();
    expect(blind.now).toBe(tick(1, 8, 30));
    expect(blind.primary.tick).toBe(tick(1, 10, 0));
    expect(blind.primary.kind).toBe('world_beat');
    expect(blind.primary.label).toBe('下一处剧情活跃时段');
    expect(blind.primary.label).not.toContain('Mira');
    expect(blind.primary.reason).not.toContain('Mira');
    expect(blind.primary.reason).not.toContain('Ambush');

    expect(spoil.primary.tick).toBe(tick(1, 10, 0));
    expect(spoil.primary.label).toContain('Ambush of Mira');
    expect(spoil.primary.deltaMin).toBe(90);
    expect(blind.alternatives.length).toBeGreaterThan(0);
    expect(blind.alternatives.every((a) => a.deltaMin > MIN_DOCK_GAP_MIN)).toBe(true);
  });

  it('Module 1 QA regression: reopenTopic, reopenScope, and setDecisionStrong replay locally at 0 LLM cost even with uninterpreted messages', async () => {
    const x = makeEngine();
    (x.host as any).persona = () => ({ name: 'Ash', description: 'Ash, a dock worker.' });
    // Bind offline with allowModel: false while greeting message #0 remains uninterpreted (replay.issue != null, applied = [])
    await x.engine.bind(demo, { startTick: tick(1, 8, 30), mode: 'new' });
    await x.engine.reconcile('offline_init', { allowModel: false });
    expect(x.engine.current?.replay.issue).not.toBeNull();
    expect(x.engine.current?.replay.applied).toEqual([]);

    // Seed two binding topic blocks directly in manualRecords (anchored at null, matching offline/pre-turn state)
    const c = x.engine.campaign()!;
    c.manualRecords = [
      {
        afterMessageId: null,
        at: 1,
        record: {
          recordId: 'rec_blk_1',
          kind: 'engagement',
          storyTime: { lo: tick(1, 8, 30), hi: tick(1, 8, 30), precision: 'minute' },
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [],
          visibility: { mode: 'public', knower_ids: [] },
          summary: 'declined smuggling',
          evidenceKind: 'direct',
          engagement: {
            scopeKind: 'storyline',
            scopeRef: 'smuggling',
            scopeLabel: '走私委托',
            stance: 'declined',
            quote: '没兴趣，别再找我',
            until: null,
            source: 'player_message',
            topicKey: 'topic:smuggling',
            topicLabel: '走私委托',
            bindingReason: 'strong_dismissal',
          },
        },
      },
      {
        afterMessageId: null,
        at: 2,
        record: {
          recordId: 'rec_blk_2',
          kind: 'engagement',
          storyTime: { lo: tick(1, 8, 30), hi: tick(1, 8, 30), precision: 'minute' },
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [],
          visibility: { mode: 'public', knower_ids: [] },
          summary: 'declined harbor patrol',
          evidenceKind: 'direct',
          engagement: {
            scopeKind: 'storyline',
            scopeRef: 'patrol',
            scopeLabel: '港口巡逻',
            stance: 'declined',
            quote: '恕不奉陪',
            until: null,
            source: 'player_message',
            topicKey: 'topic:patrol',
            topicLabel: '港口巡逻',
            bindingReason: 'strong_dismissal',
          },
        },
      },
      {
        afterMessageId: null,
        at: 3,
        record: {
          recordId: 'rec_blk_3',
          kind: 'engagement',
          storyTime: { lo: tick(1, 8, 30), hi: tick(1, 8, 30), precision: 'minute' },
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [],
          visibility: { mode: 'public', knower_ids: [] },
          summary: 'declined warehouse errand',
          evidenceKind: 'direct',
          engagement: {
            scopeKind: 'storyline',
            scopeRef: 'warehouse',
            scopeLabel: '仓库跑腿',
            stance: 'declined',
            quote: '绝不去',
            until: null,
            source: 'player_message',
            topicKey: 'topic:warehouse',
            topicLabel: '仓库跑腿',
            bindingReason: 'strong_dismissal',
          },
        },
      },
    ];
    await x.engine.reconcile('seed_blocks', { allowModel: false });
    expect(x.engine.integrationView(false)!.topicBlocks).toHaveLength(3);

    // Force EVERY model task to throw if invoked — guarantees 0 LLM calls!
    const callsBefore = x.model.calls.length;
    x.model.failTask.discover = 99;
    x.model.failTask.evaluate = 99;
    x.model.failTask.extract_user = 99;

    // 1. reopenTopic lifts topic:smuggling offline at 0 LLM cost
    await x.engine.reopenTopic('topic:smuggling', '走私委托');
    expect(x.model.calls.length).toBe(callsBefore);
    expect(x.engine.integrationView(false)!.topicBlocks.map((b) => b.topicKey)).not.toContain('topic:smuggling');

    // 2. setDecisionStrong(..., false) downgrades topic:patrol to soft wish offline at 0 LLM cost
    await x.engine.setDecisionStrong('storyline', 'patrol', false);
    expect(x.model.calls.length).toBe(callsBefore);
    expect(x.engine.integrationView(false)!.topicBlocks.map((b) => b.topicKey)).not.toContain('topic:patrol');

    // 3. reopenScope lifts topic:warehouse offline at 0 LLM cost even if a new uninterpreted message was appended before reconcile
    x.host.addUser('An uninterpreted trailing message added before reconcile.');
    await x.engine.reopenScope('storyline', 'warehouse', '仓库跑腿');
    expect(x.model.calls.length).toBe(callsBefore);
    expect(x.engine.integrationView(false)!.topicBlocks).toEqual([]);

    // Also verify when replay.issue === null (clean state) and a new uninterpreted message enters BEFORE reopenTopic
    const y = makeEngine();
    (y.host as any).persona = () => ({ name: 'Ash', description: 'Ash, a dock worker.' });
    y.host.chat = []; // empty transcript -> clean replay (issue === null, applied === [])
    await y.engine.bind(demo, { startTick: tick(1, 8, 30), mode: 'new' });
    await y.engine.reconcile('clean_empty', { allowModel: false });
    expect(y.engine.current?.replay.issue).toBeNull();
    y.engine.campaign()!.manualRecords = [{
      afterMessageId: null,
      at: 1,
      record: {
        recordId: 'rec_blk_clean',
        kind: 'engagement',
        storyTime: { lo: tick(1, 8, 30), hi: tick(1, 8, 30), precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'declined smuggling',
        evidenceKind: 'direct',
        engagement: {
          scopeKind: 'storyline',
          scopeRef: 'smuggling',
          scopeLabel: '走私委托',
          stance: 'declined',
          quote: '没兴趣',
          until: null,
          source: 'player_message',
          topicKey: 'topic:smuggling',
          topicLabel: '走私委托',
          bindingReason: 'strong_dismissal',
        },
      },
    }];
    await y.engine.reconcile('seed_clean', { allowModel: false });
    expect(y.engine.current?.replay.issue).toBeNull();
    expect(y.engine.integrationView(false)!.topicBlocks).toHaveLength(1);
    // Uninterpreted message enters transcript BEFORE reconcile runs (replay.issue is STILL null!)
    y.host.addGm('Uninterpreted greeting appears before reconcile.');
    y.model.failTask.discover = 99;
    y.model.failTask.evaluate = 99;
    const yCalls = y.model.calls.length;
    await y.engine.reopenTopic('topic:smuggling', '走私委托');
    expect(y.model.calls.length).toBe(yCalls);
    expect(y.engine.integrationView(false)!.topicBlocks).toEqual([]);
  });
});
