import { describe, expect, it } from 'vitest';
import { demoRaw, load } from './helpers';
import { tick } from './fake';
import { emptyState, applyRecord } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import type { CanonPack, LedgerRecord } from '../../src/core/domain/types';
import {
  ANSWER_SHOWN_MINUTES,
  checkOpportunities,
  engagementRecord,
  engagementView,
  isBinding,
  isStrongDismissal,
  resolveTopicKey,
} from '../../src/core/runtime/integration';
import {
  DEFAULT_NARRATIVE_PACING,
  directorBlock,
  normalizePacing,
  pacingTurnNote,
  untimedAdvanceMax,
  voiceAllowsForPacing,
} from '../../src/core/runtime/pacing';
import { DEFAULT_PLAYER_VOICE, INTERVENTION, VOICE_KINDS, VOICE_TEXT, playerVoice } from '../../src/core/runtime/voice';
import { sideLineCues, sideLineStates } from '../../src/core/runtime/side-lines';
import { MIN_DOCK_GAP_MIN, suggestNextDock } from '../../src/core/runtime/leap';
import { gateHostility, grudgesNow } from '../../src/core/hostility';
import type { OriginalEvent, PlayerProfile, SideLine } from '../../src/core/runtime/types';

function makeIndex(raw: CanonPack = demoRaw(), records: LedgerRecord[] = []) {
  const pack = load(raw);
  const state = emptyState(pack);
  for (const r of records) applyRecord(state, r);
  return { pack, state, index: new WorldIndex(pack, state) };
}

let seqCounter = 1;
function rec(patch: Partial<LedgerRecord> & Pick<LedgerRecord, 'kind'>): LedgerRecord {
  const seq = patch.sequence ?? seqCounter++;
  return {
    recordId: patch.recordId || `rec_${seq}`,
    sequence: seq,
    branchId: 'main',
    commitId: patch.commitId || `c_${seq}`,
    storyTime: patch.storyTime || { lo: tick(1, 9, 0), hi: tick(1, 9, 0), precision: 'minute' },
    sourceRefs: patch.sourceRefs || [],
    factsSetOrUnset: patch.factsSetOrUnset || [],
    eventOccurrenceIds: patch.eventOccurrenceIds || [],
    visibility: patch.visibility || { mode: 'public', knower_ids: [] },
    summary: patch.summary || patch.kind,
    evidenceKind: patch.evidenceKind || 'direct',
    ...patch,
  };
}

const TEST_PROFILE: PlayerProfile = {
  personaName: 'Vera',
  personaText: 'Vera runs a tea house.',
  personaHash: 'hash',
  source: 'standard_persona',
  playerId: 'rt.player.vera',
  summary: 'Tea house owner',
  publicIdentity: 'Tea house owner',
  affiliations: [],
  places: [],
  resources: [],
  goals: [],
  relationships: [],
  knowers: [],
  uncertain: [],
  notes: [],
};

// -------------------------------------------------------------------------------------------------
// Module 1: Topic-Level BINDING Dismissal & Side-Line Filtering
// -------------------------------------------------------------------------------------------------
describe('M17 Module 1: Topic-level BINDING dismissal & anti-pestering', () => {
  it('M1-01 isStrongDismissal matches ZH/Trad/JP/EN emphatic dismissals and never matches plain single refusals', () => {
    // Positive strong dismissals
    for (const q of [
      '我对这件事没兴趣，别再来找我了。',
      '這件事與我無關，免談！',
      '恕不奉陪，绝对不去。',
      '興味がない。二度と連絡するな。',
      '関係ありません、放っておいてください。',
      'I am not interested. Leave me alone.',
      "Hard no, count me out and don't bring this up again.",
      'That is none of my business, stop bothering me.',
    ]) {
      expect(isStrongDismissal(q), q).toBe(true);
    }
    // Plain single refusals (MUST stay false — preserves NI-24b / NI-24c / NI-46 / NI-49)
    for (const q of [
      'I stay out of the Council business',
      'I ignore the note',
      'None of your business.',
      'No thanks, not today.',
      '今天有点累，先算了。',
      '暂时不去，明天再看。',
    ]) {
      expect(isStrongDismissal(q), q).toBe(false);
    }
  });

  it('M1-02 single strong dismissal auto-escalates to BINDING (strong_dismissal), persists >24h, and populates engagementRecord metadata', () => {
    const { pack, state, index } = makeIndex();
    const draft = engagementRecord(
      {
        stance: 'declined',
        scope_kind: 'event',
        scope_ref: 'medic-ambush',
        scope_label: null,
        quote: '我对这件事没兴趣，别再来找我',
        summary: 'strongly declined ambush',
      },
      index,
      tick(1, 9, 0),
      [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', spans: [] }],
    )!;
    expect(draft).toBeTruthy();
    expect(draft.engagement).toMatchObject({
      topicKey: 'event:medic-ambush',
      topicLabel: 'Ambush of Mira',
      bindingReason: 'strong_dismissal',
      linkedEvents: ['medic-ambush'],
    });
    expect(draft.engagement!.linkedEntities).toContain('mira');
    expect(isBinding(draft.engagement!)).toBe(true);

    applyRecord(state, rec({ ...draft, sequence: 10, commitId: 'c10' }));
    const eng = engagementView(state, pack);
    // Still binding 3 days later (well past 24h ANSWER_SHOWN_MINUTES)
    const later = tick(1, 9, 0) + ANSWER_SHOWN_MINUTES * 3;
    expect(eng.binding(later)).toHaveLength(1);
    expect(eng.bindingTopics(later)[0]).toMatchObject({
      topicKey: 'event:medic-ambush',
      binding: true,
      bindingReason: 'strong_dismissal',
      rejectionCount: 1,
    });
    expect(eng.topicBlocks(later)[0]).toMatchObject({
      topicKey: 'event:medic-ambush',
      bindingReason: 'strong_dismissal',
      rejectionCount: 1,
    });
    const directive = eng.lines(later).join('\n');
    expect(directive).toContain('BINDING — declined: Ambush of Mira');
    expect(directive).toContain('any messenger, channel');
    expect(directive).toContain('ordinary greetings');
    expect(directive).toContain('inevitable causal consequences');
    expect(directive).toContain('explicitly reopens');
  });

  it('M1-03 2nd rejection across turns escalates to repeat_rejection; same-message dual scopes do NOT self-escalate', () => {
    const { pack, state } = makeIndex();
    const c1 = rec({
      recordId: 'c_contact_1',
      sequence: 1,
      kind: 'world_contact',
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'request',
        actors: ['council'],
        quote: 'A clerk asks you to help at the ambush.',
      },
    });
    applyRecord(state, c1);

    // Same user message m1 emits BOTH event:medic-ambush AND contact:c_contact_1 with mild wording
    applyRecord(state, rec({
      recordId: 'e_m1_a',
      sequence: 2,
      commitId: 'cm1',
      kind: 'engagement',
      sourceRefs: [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', spans: [] }],
      engagement: { scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush of Mira', stance: 'declined', quote: 'I stay out of the Council business', source: 'player_message' },
    }));
    applyRecord(state, rec({
      recordId: 'e_m1_b',
      sequence: 3,
      commitId: 'cm1',
      kind: 'engagement',
      sourceRefs: [{ messageId: 'm1', variantId: 'v0', contentHash: 'h1', spans: [] }],
      engagement: { scopeKind: 'contact', scopeRef: 'c_contact_1', scopeLabel: 'Council note', stance: 'declined', quote: 'I stay out of the Council business', source: 'player_message' },
    }));

    let eng = engagementView(state, pack);
    expect(eng.binding(tick(1, 9, 30))).toHaveLength(0);
    expect(eng.topics.get('event:medic-ambush')!.rejectionCount).toBe(1);

    // A 2nd rejection in a LATER message m2 (even from another contact/messenger on the same topic) escalates!
    const c2 = rec({
      recordId: 'c_contact_2',
      sequence: 4,
      kind: 'world_contact',
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'invitation',
        actors: ['union'],
        quote: 'A Union runner begs you to join.',
      },
    });
    applyRecord(state, c2);
    applyRecord(state, rec({
      recordId: 'e_m2',
      sequence: 5,
      commitId: 'cm2',
      kind: 'engagement',
      sourceRefs: [{ messageId: 'm2', variantId: 'v0', contentHash: 'h2', spans: [] }],
      engagement: { scopeKind: 'contact', scopeRef: 'c_contact_2', scopeLabel: 'Union plea', stance: 'declined', quote: 'Not going.', source: 'player_message' },
    }));

    eng = engagementView(state, pack);
    expect(eng.binding(tick(1, 9, 30))).toHaveLength(1);
    expect(eng.bindingTopics(tick(1, 9, 30))[0]).toMatchObject({
      topicKey: 'event:medic-ambush',
      binding: true,
      bindingReason: 'repeat_rejection',
      rejectionCount: 2,
    });
  });

  it('M1-04 cross-messenger & cross-channel blocking works WITHOUT actor overlap, while ordinary greetings to linkedEntities stay allowed', () => {
    const { pack, state } = makeIndex();
    applyRecord(state, rec({
      recordId: 'c_council',
      sequence: 1,
      kind: 'world_contact',
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'request',
        actors: ['council'],
        quote: 'Council wants you at the ambush.',
      },
    }));
    // Player strongly dismisses ONLY the council contact (scopeKind: 'contact')
    applyRecord(state, rec({
      recordId: 'e_strong',
      sequence: 2,
      kind: 'engagement',
      engagement: {
        scopeKind: 'contact',
        scopeRef: 'c_council',
        scopeLabel: 'Council request',
        stance: 'declined',
        quote: 'Not interested, leave me alone.',
        source: 'player_message',
      },
    }));

    const eng = engagementView(state, pack);
    const t = tick(1, 9, 30);
    // Different messenger (union / mira) pushing the SAME event -> BLOCKED!
    expect(eng.blockedBy({ eventId: 'medic-ambush', actors: ['union'] }, t)).toBeTruthy();
    expect(eng.blockedBy({ scopeKind: 'event', scopeRef: 'medic-ambush', actors: ['mira'] }, t)).toBeTruthy();
    // Ordinary greeting / unrelated storyline with Mira (who is in linkedEntities of medic-ambush!) -> NOT blocked!
    expect(eng.blockedBy({ scopeKind: 'storyline', scopeRef: 'tea-chat', scopeLabel: '喝茶闲聊', actors: ['mira'] }, t)).toBeNull();
    // Different event with Union -> NOT blocked!
    expect(eng.blockedBy({ eventId: 'harbor-festival', actors: ['union'] }, t)).toBeNull();
  });

  it('M1-05 sideJob isolation (NI-46): strong dismissal of a sideJob blocks repeating that job via any messenger without blocking the faction', () => {
    const { pack, state } = makeIndex();
    applyRecord(state, rec({
      recordId: 'c_job_1',
      sequence: 1,
      kind: 'world_contact',
      contact: {
        scopeKind: 'faction',
        scopeRef: 'union',
        scopeLabel: 'The Union',
        opportunityId: null,
        contactKind: 'request',
        actors: ['union'],
        quote: 'Scare off the petty smuggling crew.',
        sideJob: true,
        expires: tick(2, 0, 0),
        job: 'the Union dockmaster asks Vera to scare off a petty smuggling crew',
      },
    }));
    applyRecord(state, rec({
      recordId: 'e_job_dismiss',
      sequence: 2,
      kind: 'engagement',
      engagement: {
        scopeKind: 'contact',
        scopeRef: 'c_job_1',
        scopeLabel: 'The Union: scare off smuggling crew',
        stance: 'declined',
        quote: '没兴趣，别再来找我干这活',
        source: 'player_message',
      },
    }));

    const eng = engagementView(state, pack);
    const t = tick(1, 10, 0);
    const bt = eng.bindingTopics(t)[0];
    expect(bt.topicKey).toMatch(/^topic:job:/);
    // Same job re-pitched by a DIFFERENT messenger (mira) -> BLOCKED!
    expect(eng.blockedBy({
      scopeKind: 'faction',
      scopeRef: 'union',
      actors: ['mira'],
      sideJob: true,
      job: 'the Union dockmaster asks Vera to scare off a petty smuggling crew',
    }, t)).toBeTruthy();
    // Unrelated Union request / different job -> NOT blocked (preserves NI-46)!
    expect(eng.blockedBy({
      scopeKind: 'faction',
      scopeRef: 'union',
      actors: ['union'],
      sideJob: false,
      job: 'the dockmaster asks Vera to guard a night shipment',
    }, t)).toBeNull();
  });

  it('M1-06 causal-consequence exemption, manual strong:false downgrade, and reopened reset (preserving arc ooc_suppress isolation)', () => {
    const { pack, state, index } = makeIndex();
    // Causal occurrence in history
    applyRecord(state, rec({
      recordId: 'occ_cause_rec',
      sequence: 1,
      kind: 'world_event',
      occurrences: [{
        occurrenceId: 'occ_cause',
        title: 'Council marks tea house',
        account: 'Council guards mark the tea house.',
        actors: ['council'],
        affected: ['rt.player.vera'],
        locations: ['harbor'],
        time: { lo: tick(1, 8, 0), hi: tick(1, 8, 0), precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      }],
    }));
    // Strong dismissal of medic-ambush
    applyRecord(state, rec({
      recordId: 'e_strong',
      sequence: 2,
      kind: 'engagement',
      engagement: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        stance: 'declined',
        quote: '恕不奉陪，别再提这件事',
        source: 'player_message',
      },
    }));

    const ev = pack.events.get('medic-ambush')!;
    const checked = checkOpportunities(
      {
        assessments: [],
        opportunities: [
          {
            ref: 'causal_hostile',
            target_event_id: 'medic-ambush',
            scope_kind: 'event',
            scope_ref: 'medic-ambush',
            kind: 'hostile',
            direct_impact: true,
            actors: ['council'],
            motivation: 'retaliation',
            knowledge: 'marked tea house',
            contact: 'Council guards raid the tea house',
            basis_refs: ['occ_cause'],
          },
          {
            ref: 'contrived_plea',
            target_event_id: 'medic-ambush',
            scope_kind: 'event',
            scope_ref: 'medic-ambush',
            kind: 'request',
            direct_impact: false,
            actors: ['union'],
            motivation: 'wants help',
            knowledge: 'knows Vera',
            contact: 'Union runner begs Vera',
            basis_refs: [],
          },
        ],
      },
      index,
      TEST_PROFILE,
      [{ event: ev, lo: tick(1, 10, 0), hi: tick(1, 10, 0), status: 'upcoming', focus: false }],
      tick(1, 9, 30),
    );
    expect(checked.valid.map((o) => o.contact)).toEqual(['Council guards raid the tea house']);
    expect(checked.dropped.map((d) => d.id)).toEqual(['contrived_plea']);

    // Manual strong:false downgrades strong_dismissal back to soft wish (rejectionCount = 1)
    applyRecord(state, rec({
      recordId: 'e_ui_weak',
      sequence: 3,
      kind: 'engagement',
      engagement: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        stance: 'declined',
        quote: '恕不奉陪，别再提这件事',
        source: 'ui',
        strong: false,
      },
    }));
    let eng = engagementView(state, pack);
    expect(eng.binding(tick(1, 9, 30))).toEqual([]);
    expect(eng.topics.get('event:medic-ambush')).toMatchObject({ binding: false, bindingReason: null, rejectionCount: 1 });

    // Reopen resets rejectionCount=0 and lifts block
    applyRecord(state, rec({
      recordId: 'e_reopen',
      sequence: 4,
      kind: 'engagement',
      engagement: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        stance: 'reopened',
        quote: '',
        source: 'ui',
      },
    }));
    eng = engagementView(state, pack);
    expect(eng.topics.get('event:medic-ambush')).toMatchObject({ binding: false, rejectionCount: 0 });
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, tick(1, 9, 30))).toBeNull();

    // Joining one event still does NOT lift an ooc_suppress on its whole arc
    applyRecord(state, rec({
      recordId: 'e_ooc_arc',
      sequence: 5,
      kind: 'engagement',
      engagement: { scopeKind: 'arc', scopeRef: 'harbor-conflict', scopeLabel: 'Harbor conflict', stance: 'ooc_suppress', quote: 'stop harbor conflict', source: 'player_message' },
    }));
    applyRecord(state, rec({
      recordId: 'e_join_ev',
      sequence: 6,
      kind: 'engagement',
      engagement: { scopeKind: 'event', scopeRef: 'medic-ambush', scopeLabel: 'Ambush of Mira', stance: 'joined', quote: 'I jump in', source: 'player_message' },
    }));
    eng = engagementView(state, pack);
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, tick(1, 9, 30))).toBeNull();
    expect(eng.blockedBy({ eventId: 'council-broadcast' }, tick(1, 9, 30))?.stance).toBe('ooc_suppress');
  });

  it('M1-07 free storyline bigram merge & sideLineCues blockedIds/blockedTopics filtering', () => {
    const { pack, state } = makeIndex();
    const lines: SideLine[] = [
      {
        id: 'side_lighthouse',
        title: '灯塔秘宝调查',
        category: 'side',
        triggers: { keywords: ['灯塔', '秘宝'] },
        objectives: [{ id: 'obj1', title: '查明灯塔地下室', summary: '寻找灯塔地下的旧箱子' }],
      },
      {
        id: 'side_bakery',
        title: '港口面包坊帮忙',
        category: 'optional',
        triggers: { keywords: ['面包', '港口'] },
        objectives: [{ id: 'obj2', title: '送出一批面包', summary: '帮忙配送港口面包' }],
      },
    ];

    // Turn 1: decline free storyline with slightly different phrasing than Turn 2
    applyRecord(state, rec({
      recordId: 'e_free_1',
      sequence: 1,
      kind: 'engagement',
      sourceRefs: [{ messageId: 'mf1', variantId: 'v0', contentHash: 'hf1', spans: [] }],
      engagement: { scopeKind: 'storyline', scopeRef: 'ruin-clue', scopeLabel: '古老遗迹线索', stance: 'declined', quote: '先不去', source: 'player_message' },
    }));
    applyRecord(state, rec({
      recordId: 'e_free_2',
      sequence: 2,
      kind: 'engagement',
      sourceRefs: [{ messageId: 'mf2', variantId: 'v0', contentHash: 'hf2', spans: [] }],
      engagement: { scopeKind: 'storyline', scopeRef: 'old-ruin', scopeLabel: '关于古老遗迹的线索', stance: 'declined', quote: '说了不去', source: 'player_message' },
    }));
    // Strong dismissal matching side_lighthouse
    applyRecord(state, rec({
      recordId: 'e_side',
      sequence: 3,
      kind: 'engagement',
      engagement: { scopeKind: 'storyline', scopeRef: 'lighthouse', scopeLabel: '灯塔秘宝调查', stance: 'declined', quote: '没兴趣，别再提灯塔秘宝', source: 'player_message' },
    }));

    const eng = engagementView(state, pack, { sideLines: lines });
    const bound = eng.bindingTopics(tick(1, 10, 0));
    expect(bound.some((t) => t.bindingReason === 'repeat_rejection' && t.rejectionCount === 2)).toBe(true);
    expect(bound.some((t) => t.topicKey === 'side:side_lighthouse' && t.bindingReason === 'strong_dismissal')).toBe(true);

    const states = sideLineStates(lines, []);
    const blockedTopics = new Set(bound.map((t) => t.topicKey));
    const cue = sideLineCues(
      lines,
      states,
      { player: '我路过灯塔和港口面包坊，看看灯塔秘宝和面包。', blockedTopics },
      { max: 2 },
    );
    expect(cue.selected.map((s) => s.line.id)).toEqual(['side_bakery']);

    // Direct blockedIds also excludes side_bakery
    const cue2 = sideLineCues(
      lines,
      states,
      { player: '港口面包坊', blockedIds: new Set(['side_bakery']) },
    );
    expect(cue2.selected).toEqual([]);

    // resolveTopicKey direct unit check
    const r = resolveTopicKey({ scopeKind: 'storyline', scopeRef: 'x', scopeLabel: '灯塔秘宝调查' }, pack, [], { sideLines: lines });
    expect(r.topicKey).toBe('side:side_lighthouse');
    expect(r.linkedSideLines).toEqual(['side_lighthouse']);
  });

  it('M1-08 refused stance escalates on strong dismissal and persists >24h, while plain refused stays non-binding', () => {
    const { pack, state } = makeIndex();
    applyRecord(state, rec({
      recordId: 'c_probe_1',
      sequence: 1,
      kind: 'world_contact',
      storyTime: { lo: tick(1, 9, 0), hi: tick(1, 9, 0), precision: 'minute' },
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'probe',
        actors: ['council'],
        quote: 'Will you help tonight?',
      },
    }));
    applyRecord(state, rec({
      recordId: 'e_ref_strong',
      sequence: 2,
      kind: 'engagement',
      storyTime: { lo: tick(1, 9, 5), hi: tick(1, 9, 5), precision: 'minute' },
      engagement: {
        scopeKind: 'contact',
        scopeRef: 'c_probe_1',
        scopeLabel: 'The Council: “Will you help tonight?”',
        stance: 'refused',
        quote: '没兴趣，别再来烦我',
        source: 'player_message',
      },
    }));

    const eng = engagementView(state, pack);
    const later = tick(1, 9, 5) + ANSWER_SHOWN_MINUTES * 2;
    expect(eng.binding(later)).toHaveLength(1);
    expect(eng.bindingTopics(later)[0]).toMatchObject({
      topicKey: 'event:medic-ambush',
      bindingReason: 'strong_dismissal',
    });
    expect(eng.blockedBy({ eventId: 'medic-ambush', actors: ['union'] }, later)).toBeTruthy();
    expect(eng.lines(later).join('\n')).toContain('BINDING — declined (topic): Ambush of Mira');
  });
});

// -------------------------------------------------------------------------------------------------
// Module 3A: 3-Tier Director Pacing & Routine Inertia
// -------------------------------------------------------------------------------------------------
describe('M17 Module 3A: pacing.ts & voice.ts routine-inertia boundary', () => {
  it('M3A-01 normalizePacing & untimedAdvanceMax cover all 3 tiers cleanly', () => {
    expect(DEFAULT_NARRATIVE_PACING).toBe('episodic');
    expect(normalizePacing('slow')).toBe('slow');
    expect(normalizePacing('episodic')).toBe('episodic');
    expect(normalizePacing('chapter')).toBe('chapter');
    expect(normalizePacing('invalid')).toBe('episodic');
    expect(normalizePacing(undefined)).toBe('episodic');
    expect(untimedAdvanceMax('slow')).toBe(20);
    expect(untimedAdvanceMax('episodic')).toBe(45);
    expect(untimedAdvanceMax('chapter')).toBe(120);
  });

  it('M3A-02 voiceAllowsForPacing exempts non-combat routine movement/null in episodic/chapter while strictly enforcing ALL redline categories, combat, and 0-puppet mode', () => {
    const def = DEFAULT_PLAYER_VOICE;
    const zeroPuppet = playerVoice(Object.fromEntries(VOICE_KINDS.map((k) => [k, false])));
    const allTrue = playerVoice(Object.fromEntries(VOICE_KINDS.map((k) => [k, true])));

    // Routine movement & uncategorized non-decision acts in episodic/chapter
    expect(voiceAllowsForPacing(def, 'movement', 'episodic', false)).toBe(true);
    expect(voiceAllowsForPacing(def, 'movement', 'chapter', false)).toBe(true);
    expect(voiceAllowsForPacing(def, null, 'episodic', false)).toBe(true);
    expect(voiceAllowsForPacing(def, undefined, 'chapter', false)).toBe(true);

    // Slow mode stays strictly governed by voice
    expect(voiceAllowsForPacing(def, 'movement', 'slow', false)).toBe(false);
    expect(voiceAllowsForPacing(def, null, 'slow', false)).toBe(false);

    // Combat blocks routine movement & uncategorized acts even in chapter
    expect(voiceAllowsForPacing(def, 'movement', 'episodic', true)).toBe(false);
    expect(voiceAllowsForPacing(def, 'movement', 'chapter', true)).toBe(false);
    expect(voiceAllowsForPacing(def, null, 'chapter', true)).toBe(false);

    // 0-puppet mode (actions=false, trivial=false) stays strictly governed by voice
    expect(voiceAllowsForPacing(zeroPuppet, 'movement', 'episodic', false)).toBe(false);
    expect(voiceAllowsForPacing(zeroPuppet, null, 'chapter', false)).toBe(false);

    // ALL redline categories MUST remain strictly governed by voice (never exempted!)
    for (const red of ['decisions', 'items', 'skills', 'combat', 'secrets'] as const) {
      expect(voiceAllowsForPacing(def, red, 'episodic', false), red).toBe(false);
      expect(voiceAllowsForPacing(def, red, 'chapter', false), red).toBe(false);
    }
    // intervention is ALWAYS forbidden regardless of voice or pacing
    expect(voiceAllowsForPacing(allTrue, INTERVENTION, 'chapter', false)).toBe(false);

    // Optional quote guard rejects obvious uncategorized decisions/combat while allowing routine acts
    expect(voiceAllowsForPacing(def, null, 'episodic', false, 'You agree to help')).toBe(false);
    expect(voiceAllowsForPacing(def, null, 'episodic', false, 'You stab the guard')).toBe(false);
    expect(voiceAllowsForPacing(def, null, 'episodic', false, 'You pay for tea and walk to the station')).toBe(true);
  });

  it('M3A-03 directorBlock, pacingTurnNote & VOICE_TEXT clarify pacing + Module 4 spotlight/natural-intro without altering DEFAULT_PLAYER_VOICE', () => {
    for (const pacing of ['slow', 'episodic', 'chapter'] as const) {
      for (const mode of ['legacy', 'guided', 'character'] as const) {
        const blk = directorBlock(pacing, mode);
        expect(blk).toContain('2–4');
        expect(blk).toContain('1 spokesperson');
        expect(blk).not.toMatch(/暗部|\besper\b|\bgang\b/i);
        if (mode === 'character') expect(blk).toMatch(/character card's lived viewpoint/);
      }
    }
    expect(directorBlock('episodic', 'guided')).toContain('routine inertia');
    expect(directorBlock('chapter', 'legacy')).toContain('montage');
    expect(pacingTurnNote('slow', DEFAULT_PLAYER_VOICE)).toBe('');
    expect(pacingTurnNote('episodic', DEFAULT_PLAYER_VOICE)).toContain('episodic');
    expect(pacingTurnNote('chapter', DEFAULT_PLAYER_VOICE)).toContain('chapter');
    expect(pacingTurnNote('episodic', DEFAULT_PLAYER_VOICE)).not.toContain('\n');
    const zeroPuppet = playerVoice(Object.fromEntries(VOICE_KINDS.map((k) => [k, false])));
    expect(pacingTurnNote('episodic', zeroPuppet)).toContain('leaving every voluntary action and decision to the player');

    expect(DEFAULT_PLAYER_VOICE).toEqual({
      dialogue: true, reactions: true, actions: true, trivial: true,
      movement: false, items: false, skills: false, combat: false, decisions: false, secrets: false,
    });
    expect(VOICE_TEXT.movement).toContain('unrelated destination');
    expect(VOICE_TEXT.trivial).toContain('small change');
  });
});

// -------------------------------------------------------------------------------------------------
// Module 3B: Pure suggestNextDock Anti-Spoiler & Anti-Meta-Spoiler Auto-Docking
// -------------------------------------------------------------------------------------------------
describe('M17 Module 3B: suggestNextDock deterministic 0-cost auto-docking', () => {
  it('M3B-01 blind mode (!spoilers) merges calendar events & pending grudges into identical neutral world_beat with ZERO title/ambush/meta-spoiler leaks', () => {
    // Case A: pack calendar event (medic-ambush at D1 10:00)
    const a = makeIndex();
    const resEventBlind = suggestNextDock({ index: a.index, now: tick(1, 8, 0), spoilers: false, playerId: 'rt.player.vera' });
    expect(resEventBlind.primary).toEqual({
      tick: tick(1, 10, 0),
      kind: 'world_beat',
      label: '下一处剧情活跃时段',
      reason: '推进至下一件有事发生的时段（具体内容保持悬念）',
      deltaMin: 120,
    });
    expect(JSON.stringify(resEventBlind)).not.toMatch(/Ambush|Mira|HARD|SOFT|埋伏|报复|风声/);

    // Same state with spoilers=true exposes exact event title & classification
    const resEventSpoiler = suggestNextDock({ index: a.index, now: tick(1, 8, 0), spoilers: true, playerId: 'rt.player.vera' });
    expect(resEventSpoiler.primary.label).toContain('Ambush of Mira');
    expect(resEventSpoiler.primary.label).toMatch(/\[(HARD|SOFT|FREE)\]/);

    // Case B: pending grudge at D1 09:30 (before medic-ambush at 10:00)
    const b = makeIndex();
    applyRecord(b.state, rec({
      recordId: 'r_grudge',
      sequence: 1,
      kind: 'hostility',
      storyTime: { lo: tick(1, 7, 0), hi: tick(1, 7, 0), precision: 'minute' },
      grudges: [{ holder: 'mira', why: 'revenge ambush at pier', quote: 'I will get you', comes: tick(1, 9, 30), source: 'play' }],
    }));
    const resGrudgeBlind = suggestNextDock({ index: b.index, now: tick(1, 8, 0), spoilers: false, playerId: 'rt.player.vera' });
    // Exact same neutral kind, label, and reason as a calendar event — ZERO meta-spoiler distinction!
    expect(resGrudgeBlind.primary).toEqual({
      tick: tick(1, 9, 30),
      kind: 'world_beat',
      label: resEventBlind.primary.label,
      reason: resEventBlind.primary.reason,
      deltaMin: 90,
    });
    expect(JSON.stringify(resGrudgeBlind)).not.toMatch(/Mira|revenge|ambush|敌对|报复|埋伏|风声/i);

    // Same grudge with spoilers=true reveals holder name
    const resGrudgeSpoiler = suggestNextDock({ index: b.index, now: tick(1, 8, 0), spoilers: true, playerId: 'rt.player.vera' });
    expect(resGrudgeSpoiler.primary.label).toContain('主动敌对窗口：Mira');
  });

  it('M3B-02 60min proximity skip & calm-day segment fallback (08:00 / 12:00 / 18:00 / 次日 08:00)', () => {
    expect(MIN_DOCK_GAP_MIN).toBe(60);
    // Day 10 has no demo pack events -> calm-day fallback
    const { index } = makeIndex();

    // 11:20 -> skips 12:00 (+40m <= 60m) -> lands on 18:00
    const noonSkip = suggestNextDock({ index, now: tick(10, 11, 20), spoilers: false });
    expect(noonSkip.primary.kind).toBe('segment');
    expect(noonSkip.primary.tick).toBe(tick(10, 18, 0));
    expect(noonSkip.primary.deltaMin).toBe(400);
    expect(noonSkip.alternatives.length).toBeLessThanOrEqual(3);
    expect(noonSkip.alternatives.every((o) => o.tick > tick(10, 11, 20) + 60)).toBe(true);

    // 17:15 -> skips 18:00 (+45m <= 60m) -> lands on 次日 08:00
    const eveSkip = suggestNextDock({ index, now: tick(10, 17, 15), spoilers: false });
    expect(eveSkip.primary.kind).toBe('segment');
    expect(eveSkip.primary.tick).toBe(tick(11, 8, 0));
    expect(eveSkip.primary.label).toContain('次日清晨');

    // 06:00 -> lands on 08:00 (+120m > 60m)
    const morning = suggestNextDock({ index, now: tick(10, 6, 0), spoilers: false });
    expect(morning.primary.tick).toBe(tick(10, 8, 0));
    expect(morning.alternatives.map((o) => o.tick)).toEqual([tick(10, 12, 0), tick(10, 18, 0), tick(11, 8, 0)]);

    // Event within 60min (D1 10:00 from D1 09:20, delta = 40m <= 60m) MUST be skipped!
    const nearSkip = suggestNextDock({ index, now: tick(1, 9, 20), spoilers: false });
    expect(nearSkip.primary.tick).toBeGreaterThan(tick(1, 9, 20) + 60);
  });

  it('M3B-03 deferred commitment priority, active-only side-line deadlines, and currentActiveHint', () => {
    const { state, index } = makeIndex();
    // Deferred commitment at D1 10:00 (exact tie with medic-ambush -> commitment wins!)
    applyRecord(state, rec({
      recordId: 'e_defer',
      sequence: 1,
      kind: 'engagement',
      engagement: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        stance: 'deferred',
        quote: '十点再来找我',
        until: tick(1, 10, 0),
        source: 'player_message',
      },
    }));
    // Unanswered contact triggers currentActiveHint
    applyRecord(state, rec({
      recordId: 'c_unans',
      sequence: 2,
      kind: 'world_contact',
      storyTime: { lo: tick(1, 8, 0), hi: tick(1, 8, 0), precision: 'minute' },
      contact: {
        scopeKind: 'faction',
        scopeRef: 'union',
        scopeLabel: 'The Union',
        opportunityId: null,
        contactKind: 'invitation',
        actors: ['union'],
        quote: 'Come talk to us.',
      },
    }));

    const res = suggestNextDock({ index, now: tick(1, 8, 0), spoilers: false });
    expect(res.primary.kind).toBe('commitment');
    expect(res.primary.tick).toBe(tick(1, 10, 0));
    // Event title masked in blind play!
    expect(res.primary.reason).not.toContain('Ambush of Mira');
    expect(res.primary.reason).toContain('十点再来找我');
    expect(res.currentActiveHint).toContain('未回应接触');

    // Side-line deadlines: ONLY status === 'active' is shown; 'available' and 'locked' are ignored!
    const origLine: OriginalEvent[] = [
      { id: 'o_act', tick: tick(10, 15, 0), title: '港口封锁', summary: '', source: '', timeNote: '日期 · 原文' },
      { id: 'o_avail', tick: tick(10, 11, 0), title: '未开始支线截止', summary: '', source: '', timeNote: '日期 · 原文' },
    ];
    const sideLines: SideLine[] = [
      { id: 'sl_active', title: '修缮灯塔', category: 'side', objectives: [{ id: 'a', title: '找灯芯', summary: '' }], failConditions: { deadlineOriginalId: 'o_act' } },
      { id: 'sl_avail', title: '秘密密室', category: 'side', objectives: [{ id: 'b', title: '找钥匙', summary: '' }], failConditions: { deadlineOriginalId: 'o_avail' } },
    ];
    const sideStates = new Map([
      ['sl_active', { status: 'active' as const, done: new Set(['prev']), reason: '进行中' }],
      ['sl_avail', { status: 'available' as const, done: new Set<string>(), reason: '可触发' }],
    ]);
    const sideRes = suggestNextDock({
      index,
      now: tick(10, 8, 0),
      spoilers: false,
      originalLine: origLine,
      sideLines,
      sideLineStates: sideStates,
      // Mark originalLine rows skipped/done for world_beat so we test side-line deadline specifically
      doneOriginalIds: new Set(['o_act', 'o_avail']),
    });
    expect(sideRes.primary).toMatchObject({
      kind: 'sideline',
      tick: tick(10, 15, 0),
      label: '进行中支线截止前',
    });
    expect(sideRes.primary.reason).toContain('修缮灯塔');
    expect(JSON.stringify(sideRes)).not.toContain('秘密密室');
  });

  it('M3B-04 non-exact midnight snap (00:00 -> 08:00), >24h short-step alternative, binding/avoided skip, sideJob deadline & already-due grudge skip', () => {
    const raw = demoRaw();
    // Make harbor-festival a non-exact day-range event starting at D3 00:00..D3 23:59
    const fest = raw.events.find((e) => e.id === 'harbor-festival')!;
    fest.when = { ...fest.when, earliest: { day: 3, minute: 0 }, latest: { day: 3, minute: 1439 }, precision: 'day' };
    const { state, index } = makeIndex(raw);

    // Mark D1/D2 events settled so harbor-festival (D3) is the next world_beat from D1 08:00 (>24h away)
    for (const id of ['medic-ambush', 'council-broadcast', 'conflict-begins']) {
      applyRecord(state, rec({
        recordId: `disp_${id}`,
        sequence: seqCounter++,
        kind: 'canon_disposition',
        packEventId: id,
        disposition: 'occurred',
      }));
    }
    // Already-due grudge (comes <= now) must NOT propose a leap
    applyRecord(state, rec({
      recordId: 'r_due_now',
      sequence: seqCounter++,
      kind: 'hostility',
      storyTime: { lo: tick(1, 6, 0), hi: tick(1, 6, 0), precision: 'minute' },
      grudges: [{ holder: 'mira', why: 'due already', quote: 'now', comes: tick(1, 7, 30), source: 'play' }],
    }));

    const res = suggestNextDock({ index, now: tick(1, 8, 0), spoilers: true });
    // Non-exact D3 00:00 snaps to D3 08:00
    expect(res.primary.tick).toBe(tick(3, 8, 0));
    expect(res.primary.kind).toBe('world_beat');
    // Since primary is >24h away, 次日清晨 08:00 (D2 08:00) is offered in alternatives!
    expect(res.alternatives.some((a) => a.tick === tick(2, 8, 0))).toBe(true);

    // Avoiding harbor-festival skips it
    const avoidedRes = suggestNextDock({ index, now: tick(1, 8, 0), spoilers: true, avoidedScopes: ['event:harbor-festival'] });
    expect(avoidedRes.primary.tick).not.toBe(tick(3, 8, 0));

    // Active sideJob contact yields commitment before expiry
    applyRecord(state, rec({
      recordId: 'c_job_dock',
      sequence: seqCounter++,
      kind: 'world_contact',
      storyTime: { lo: tick(1, 8, 0), hi: tick(1, 8, 0), precision: 'minute' },
      contact: {
        scopeKind: 'faction',
        scopeRef: 'union',
        scopeLabel: 'The Union',
        opportunityId: null,
        contactKind: 'request',
        actors: ['union'],
        quote: 'Deliver crates before midnight.',
        sideJob: true,
        expires: tick(2, 0, 0),
        job: 'Deliver crates before midnight',
      },
    }));
    const jobRes = suggestNextDock({ index, now: tick(1, 8, 0), spoilers: false });
    expect(jobRes.primary).toMatchObject({
      kind: 'commitment',
      tick: tick(1, 22, 0),
      label: '今日小任务截止前',
    });
  });
});

// -------------------------------------------------------------------------------------------------
// Module 3C: hostility/review.ts Repair-Noise Reduction
// -------------------------------------------------------------------------------------------------
describe('M17 Module 3C: hostility/review.ts danger -> warning & grudge -> chanceBlocking 1-retry cap', () => {
  it('M3C-01 omitted ambient place danger ALWAYS warns (never blocks, never consumes daily cooldown)', () => {
    const raw = demoRaw();
    raw.combat!.nodes!.push({
      id: 'cb-harbor-muggers',
      kind: 'danger',
      name: 'Harbor muggers',
      gist: 'Muggers work the harbor road at night.',
      text: 'After dark, small gangs rob people walking alone.',
      hours: { from: '20:00', to: '04:00' },
      frequency: 'common',
      source_refs: ['example-source'],
    } as never);
    const harbor = raw.entities.find((e) => e.id === 'harbor')!;
    (harbor.aspects ||= {}).setting = [...(harbor.aspects.setting || []), { node: 'cb-harbor-muggers', label: 'danger' }];
    const { pack, index } = makeIndex(raw);
    const node = pack.combat.nodes.get('cb-harbor-muggers')!;

    const res = gateHostility(
      { due: { kind: 'danger', node, from: 'harbor' }, playerId: 'rt.player.vera' },
      { attackers: [] },
      {
        index,
        text: 'A quiet evening walk along the quay.',
        userText: 'I walk home.',
        resolve: () => null,
        isPerson: () => true,
        records: [],
        sceneEnd: { lo: tick(1, 21, 0), hi: tick(1, 21, 0), precision: 'minute' },
        draft: true,
        chanceBlocking: true,
      },
    );
    expect(res.violations).toEqual([]);
    expect(res.warnings.join(' ')).toContain('Harbor muggers');
    expect(res.records).toEqual([]);
  });

  it('M3C-02 omitted due grudge blocks when chanceBlocking=true (attempt 0), warns when chanceBlocking=false (attempt >= 1) and stays due', () => {
    const { state, index } = makeIndex();
    applyRecord(state, rec({
      recordId: 'r_g1',
      sequence: 1,
      kind: 'hostility',
      storyTime: { lo: tick(1, 7, 0), hi: tick(1, 7, 0), precision: 'minute' },
      grudges: [{ holder: 'mira', why: 'stole her medkit', quote: 'You will pay', comes: tick(1, 18, 0), source: 'play' }],
    }));
    const g = grudgesNow(state, tick(1, 19, 0))[0];
    expect(g).toBeTruthy();

    const baseArgs = {
      index,
      text: 'A quiet walk by the pier.',
      userText: 'I walk by the pier.',
      resolve: (x: string) => (x === 'mira' ? 'mira' : null),
      isPerson: (id: string) => id === 'mira',
      records: [],
      sceneEnd: { lo: tick(1, 19, 0), hi: tick(1, 19, 0), precision: 'minute' as const },
      draft: true,
    };

    // Attempt 0 (chanceBlocking default true): blocks
    const att0 = gateHostility({ due: { kind: 'grudge', grudge: g }, playerId: 'rt.player.vera' }, {}, baseArgs);
    expect(att0.violations).toHaveLength(1);
    expect(att0.violations[0]).toContain('Mira holds a grudge');
    expect(att0.records).toEqual([]);

    // Attempt >= 1 (chanceBlocking: false): warns only, never marks 'avenged', grudge remains active!
    const att1 = gateHostility({ due: { kind: 'grudge', grudge: g }, playerId: 'rt.player.vera' }, {}, { ...baseArgs, chanceBlocking: false });
    expect(att1.violations).toEqual([]);
    expect(att1.warnings).toHaveLength(1);
    expect(att1.warnings[0]).toContain('Mira holds a grudge');
    expect(att1.records).toEqual([]);
    expect(grudgesNow(state, tick(1, 19, 0))).toHaveLength(1);
  });
});
