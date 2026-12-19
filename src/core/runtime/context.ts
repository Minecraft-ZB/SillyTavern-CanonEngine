import {activeKeys} from './unlock';
// Controller-owned retrieval (causal OR mentioned, plus scene/entity constraints) and the
// bounded GM context packet. The model receives record CONTENT, never bare ids.
import type { Id, MindProfile, NatureVersion, PackEvent, PerceiveKind, RelationView } from '../domain/types';
import type { LoadedPack } from '../domain/pack';
import { pairKey } from '../domain/pack';
import { addressLine } from '../domain/address';
import { aspectReader } from '../domain/aspects';
import { WorldIndex, type HistoryRecordView, type EntityStateView, type CanonStatusView } from '../domain/world-query';
import { eventTimeText, formatStoryTime, formatTick, startsText, toTick } from '../domain/time';
import { causeOf, pendingHard, upcomingRoute } from '../domain/schedule';
import { summaryLines } from '../domain/summary';
import { evalCondition, factAt, triLabel } from '../domain/reducer';
import { statusesOf } from '../combat';
import { EngineError, epistemicContextLabel, sceneRoot, sha256 } from '../domain/util';
import { decisionsSection, sharedDecisionRules } from './integration';
import type { CoverageEntry, PlanRevision } from './types';
import { MAIN_FRAME, conversionText, frameName, localTime } from '../domain/frames';
import type { WorldState } from '../domain/reducer';

/** Whether the pack gives an event's time (not only the day or part of the day it falls in). */
const exactOf = (pack: LoadedPack, id: Id) => pack.timeIndex.find((t) => t.id === id)?.exact ?? true;
/** An event whose time is not known still comes after the events it follows in the original story (enables /
 *  precedes) that have not happened yet in this branch: several events of one afternoon share its window, and the GM
 *  is told their order (live: five 大霸星祭 beats all "12:00–17:59" read as at the same time). */
export const afterNote = (pack: LoadedPack, state: WorldState, id: Id): string => {
  if (exactOf(pack, id)) return '';
  const prev = (pack.edgesTo.get(id) || []).filter((e) => (e.relation === 'enables' || e.relation === 'precedes') && !state.dispositions.has(e.from))
    .map((e) => pack.events.get(e.from)?.title).filter(Boolean);
  return prev.length ? ` (after ${prev.map((t) => `"${t}"`).join(', ')})` : '';
};

export interface RefInput {
  id: string;
  quote: string;
  phrase: string;
  kind: string; // person|place|object|organization|event|other|entity
  assertion: string;
  temporal?: string;
  candidates?: string[];
}

export interface ClaimInput {
  id: string;
  quote: string;
  kind: string;
  entityPhrases: string[];
  assertion: string;
  expected?: { entity_id: string; predicate: string; value: unknown } | null;
  synthetic?: boolean;
}

export interface RetrievalSpec {
  refs: RefInput[];
  claims: ClaimInput[];
  sceneEntityIds: Id[];
  causalSeedEntityIds: Id[];
  freeText: string[];
  checkpointTick: number;
}

export interface Retrieval {
  entries: CoverageEntry[];
  occurrences: Map<string, Set<'causal' | 'mentioned' | 'scene'>>;
  entities: Map<Id, Set<'causal' | 'mentioned' | 'scene'>>;
  canonEvents: Set<Id>;
  claims: ClaimInput[];
  ambiguous: string[];
}

function add<K>(m: Map<K, Set<'causal' | 'mentioned' | 'scene'>>, k: K, t: 'causal' | 'mentioned' | 'scene') {
  if (!m.has(k)) m.set(k, new Set());
  m.get(k)!.add(t);
}

/** How many steps of causes are followed back from a retrieved record (one more for an event the text names).
 *  The whole chain back to the start of play grew with every turn; the nearest causes carry the "why". */
const CAUSE_DEPTH = 2;

export function retrieve(index: WorldIndex, spec: RetrievalSpec): Retrieval {
  const occurrences: Retrieval['occurrences'] = new Map();
  const entities: Retrieval['entities'] = new Map();
  const canonEvents = new Set<Id>();
  const entries: CoverageEntry[] = [];
  const ambiguous: string[] = [];
  const cp = { tick: spec.checkpointTick };

  const pullEntity = (id: Id, trigger: 'causal' | 'mentioned' | 'scene', quote?: string) => {
    add(entities, id, trigger);
    // Causal history behind the entity's current constraints (who/what established them).
    for (const o of index.supportingOccurrences(id, cp)) {
      add(occurrences, o, trigger === 'scene' ? 'scene' : 'causal');
      for (const c of index.causalClosure([o], { maxDepth: CAUSE_DEPTH })) add(occurrences, c, 'causal');
    }
    // Parent/containment constraints.
    const st = index.entityState(id, cp);
    for (const p of st.parents) {
      add(entities, p.parentId, 'scene');
      for (const o of index.supportingOccurrences(p.parentId, cp)) add(occurrences, o, 'causal');
    }
    // History of the entity that is semantically relevant to the mention text.
    if (quote) {
      const own = new Set(index.occurrencesForEntity(id));
      for (const h of index.semanticSearch(quote, 6, 1.0)) if (own.has(h.occurrenceId)) add(occurrences, h.occurrenceId, 'mentioned');
    }
  };

  for (const r of spec.refs) {
    const entry: CoverageEntry = {
      refId: r.id, quote: r.quote, kind: r.kind, assertion: r.assertion,
      resolved: { entityIds: [], occurrenceIds: [], packEventIds: [] },
      disposition: 'unresolved', triggers: ['mentioned'],
      lookups: { occurrenceIds: [], entityIds: [], canonEventIds: [], unknowns: [] }, checked: false,
    };
    const candIds = (r.candidates || []).filter((c) => index.entityExists(c) || index.state.occurrences.has(c) || index.pack.events.has(c));
    const entityIds = new Set<Id>(candIds.filter((c) => index.entityExists(c)));
    const occIds = new Set<string>(candIds.filter((c) => index.state.occurrences.has(c)));
    const packIds = new Set<Id>(candIds.filter((c) => index.pack.events.has(c)));
    // (a name the player character shares is theirs unless the text names the other by a name of their own: whoIs)
    const ent = index.whoIs(r.phrase, { text: `${r.quote} ${spec.freeText.join(' ')}` });
    if (r.kind !== 'event') ent.forEach((x) => entityIds.add(x));
    if (r.kind === 'event' || r.temporal === 'past' || r.temporal === 'flashback' || r.kind === 'other') {
      const ev = index.resolveEventPhrase(r.phrase + ' ' + r.quote);
      ev.occurrenceIds.forEach((x) => occIds.add(x));
      ev.packEventIds.forEach((x) => packIds.add(x));
    }
    // Indirect references ("the man I rescued", "that errand"): resolve through actual occurrences.
    if (!entityIds.size && !occIds.size && r.kind !== 'event') {
      const ev = index.resolveEventPhrase(r.phrase + ' ' + r.quote);
      for (const o of ev.occurrenceIds) {
        occIds.add(o);
        const oc = index.state.occurrences.get(o)!;
        for (const a of [...oc.affected, ...oc.actors]) if (index.entityKind(a) === (r.kind === 'person' ? 'person' : index.entityKind(a))) entityIds.add(a);
      }
    }
    if (ent.length > 1 && entityIds.size > 1 && !candIds.length) ambiguous.push(`${r.phrase}: ${[...entityIds].join(' | ')}`);
    entry.resolved = { entityIds: [...entityIds], occurrenceIds: [...occIds], packEventIds: [...packIds] };
    entry.disposition = entityIds.size + occIds.size + packIds.size === 0 ? (r.kind === 'event' ? 'unresolved' : 'new') : entityIds.size > 1 && !candIds.length ? 'ambiguous' : 'resolved';
    for (const id of entityIds) pullEntity(id, 'mentioned', r.quote);
    for (const o of occIds) {
      add(occurrences, o, 'mentioned');
      for (const c of index.causalClosure([o], { maxDepth: CAUSE_DEPTH + 1 })) if (c !== o) add(occurrences, c, 'causal');
    }
    for (const p of packIds) canonEvents.add(p);
    entry.lookups.entityIds = [...entityIds];
    entry.lookups.occurrenceIds = [...occIds];
    entry.lookups.canonEventIds = [...packIds];
    for (const id of entityIds) for (const u of index.entityState(id, cp).unknown) entry.lookups.unknowns.push(`${id}.${u}`);
    entries.push(entry);
  }
  for (const id of spec.sceneEntityIds) if (index.entityExists(id)) pullEntity(id, 'scene');
  for (const id of spec.causalSeedEntityIds) if (index.entityExists(id)) pullEntity(id, 'causal');
  // Semantic expansion for paraphrases / missing explicit causal links.
  for (const t of spec.freeText) {
    if (!t) continue;
    for (const h of index.semanticSearch(t, 4, 2.5)) {
      add(occurrences, h.occurrenceId, 'causal');
      for (const c of index.causalClosure([h.occurrenceId], { maxDepth: CAUSE_DEPTH })) add(occurrences, c, 'causal');
    }
    for (const m of index.scanEntities(t)) pullEntity(m.id, 'mentioned', t.slice(0, 400));
  }
  // Claims: resolve their entity phrases to state lookups.
  for (const c of spec.claims) {
    for (const ph of c.entityPhrases) for (const id of index.whoIs(ph, { text: `${c.quote} ${spec.freeText.join(' ')}` })) pullEntity(id, 'scene', c.quote);
    if (c.expected && index.entityExists(c.expected.entity_id)) pullEntity(c.expected.entity_id, 'scene', c.quote);
  }
  return { entries, occurrences, entities, canonEvents, claims: spec.claims, ambiguous };
}

/** A verified, operation-scoped set of records available for re-lookup. */
export interface HistoryPlan {
  indexed: ReadonlySet<string>;
  keep: ReadonlySet<string>;
  excerpts?: ReadonlyMap<string,{tag:string;line:string}>;
  report: (sample:{review:boolean; before:number; after:number; folded:number; total:number; linked:number; dedup:number})=>void;
}

export interface WorldRumorNote {
  pulseId: string;
  medium: string;
  headline: string;
  summary: string;
  stage: string;
  followed?: boolean;
  accessLabel?: string; // present when unlocked via circle_scoped
  scheduledLabel?: string;
}

export interface AcquaintanceAgendaNote {
  entityId: string;
  name: string;
  progress: string;
  publicSummary?: string | null;
  privatePlan?: string;
  caughtUp?: boolean;
}

export interface LivingWorldReviewBg {
  rumors?: readonly { medium: string; headline: string; summary: string }[];
  agendas?: readonly { name: string; progress: string; publicSummary?: string | null }[];
}

export interface PacketInput {
  sharedMvu?:import('./unlock').SharedValues;
  historyPlan?: HistoryPlan;
  /** Only the story and repair calls actually include this separately verified block. */
  storyRecall?: string;
  /** The unmodified source of both the rendered section and evaluate's engagement field. */
  decisionLines?: string[];
  /** Suppress false PACK COVERAGE ENDED notices when the campaign runs on a reviewed original line. */
  hasOriginalLine?: boolean;
  pack: LoadedPack;
  index: WorldIndex;
  retrieval: Retrieval;
  checkpointTick: number;
  origin: { y: number; m: number; d: number } | null;
  sceneLabel: string;
  playerScope: string[];
  plan: PlanRevision | null;
  forced: boolean;
  stagedNotes: string[];
  verifiedAssets?: string;
  opportunities: string[];
  /** Player-focused (关注) events that can still start soon. */
  focus?: string[];
  /** Story time the player's message explicitly jumps to ("睡到明天早上"): canon events starting before then are announced. */
  timeJumpTo?: number | null;
  budgetChars: number;
  horizon: number;
  /** Narrative integration (required context, also for the reviewer): the player's presence in the world and their
   *  binding decisions; and the one optional WORLD REACTION chosen for this reply (GM only). */
  presence?: string;
  /** The player character's secrets and other people's powers: open (the player allows it; default) and what the
   *  Persona says shields them; player: the player character's id (their own 常态 comes in HOW THEY ARE). Absent
   *  without a player profile. */
  perception?: { open: boolean; defenses?: string; player?: Id };
  /** The people with the player character as the last reply ended (the reviewer's present); missing: not known. */
  present?: Id[];
  /** 角色盘算: this turn's moves of the people here who think before they act (GM only). */
  minds?: string;
  /** 战斗分析: the ruling of this turn's fight (the GM writes it; the reviewer checks the reply against it). */
  combat?: string;
  /** 状态 of the people here (combat/reply.ts statesSection). */
  states?: string;
  /** Who in the scene knows about the player (GM only; the reviewer gets the groups as input). */
  recognition?: string;
  /** People with the player who take part in a canon event soon, and how it reaches them (GM only). */
  companions?: string;
  decisions?: string;
  reaction?: string;
  /** Contacts the world must make in this reply (GM only). */
  requiredContacts?: string;
  /** 主动敌对: someone with a grudge, or a danger of where the player is, comes for them in this reply (GM only;
   *  hostility/turn.ts). */
  hostile?: string;
  /** NSFW 模式: the world holds back in this reply (GM only; nsfw/index.ts). */
  privateScene?: string;
  /** 本局设定 when the host cannot take the rewritten lorebook entries in its own lore scan (GM only). */
  worldLore?: string;
  /** Time leap (this reply): what the GM writes for the time in between and where it lands (GM only). */
  leap?: string;
  /** Living World Track 1: top visible world/circle rumors for optional GM atmosphere (GM only). */
  worldRumors?: readonly WorldRumorNote[];
  /** Living World Track 2: offscreen continuity for scene-present/entering/mentioned acquaintances (GM only). */
  acquaintanceAgendas?: readonly AcquaintanceAgendaNote[];
  /** Living World reviewer background: read-only summary of ONLY the visible rumors & scene agendas injected this turn (review only; never secret_truth). */
  livingWorldBackground?: LivingWorldReviewBg | null;
  /** M21 conditional <=320-char blind-safe macro faction brief (optional section, GM only). */
  macroFactionBrief?: string;
  /** M21 read-only review echo of the macro faction brief ACTUALLY included in the GM packet (review only). */
  macroFactionReviewBrief?: string;
  /** The reviewer's copy: it gets the player's input, due HARD events and canon events now as separate inputs,
   *  so those sections and the GM-only background (canon routes, where others stand) are left out. */
  review?: boolean;
}

export interface Packet {
  text: string;
  facts: string;
  hash: string;
  required: number;
  optional: number;
  truncatedOptional: boolean;
  /** Trimmed macro faction brief body that actually fit in `optional[]` and was appended to `text` (undefined if omitted or dropped by budgetChars). */
  includedMacroFactionBrief?: string;
}

const clip = (s: string) => (s.length > 160 ? s.slice(0, 157) + '…' : s);
/** Canon events starting within this much story time are announced to the GM ("about to start"). */
export const START_SOON_MINUTES = 120;
const minutesAway = (m: number) => (m >= 1440 ? `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h` : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

function histLine(h: HistoryRecordView, triggers: Set<string> | undefined, compact: boolean): string {
  const acc = compact && h.account.length > 220 ? h.account.slice(0, 217) + '…' : h.account;
  const parts = [`- [${h.occurrenceId}] ${h.time} — ${h.title}: ${acc}`];
  if (h.actors.length) parts.push(`  actors: ${h.actors.join(', ')}`);
  if (h.outcome.length) parts.push(`  actual outcome: ${h.outcome.join('; ')}`);
  if (h.causes.length) parts.push(`  caused by: ${h.causes.map((c) => `${c.title} [${c.occurrenceId}]`).join('; ')}`);
  if (h.laterChanges.length) parts.push(`  later changes: ${(compact ? h.laterChanges.map(clip) : h.laterChanges).join('; ')}`);
  const ch = epistemicContextLabel(h);
  parts.push(`  origin: ${h.origin}; visibility: ${h.visibility}${ch ? `; source_channel: ${ch}` : ''}`);
  if (!compact && h.evidence.length) parts.push(`  evidence: ${h.evidence.slice(0, 2).map((e) => `"${e.quote.slice(0, 120)}"`).join(' ')}`);
  return parts.join('\n');
}

/** One block for several retrieved beats of the same scene (scene grouping): shared metadata once. */
function sceneHistLine(hs: HistoryRecordView[], triggers: (Set<string> | undefined)[], compact: boolean): string {
  const ids = new Set(hs.map((h) => h.occurrenceId));
  const all = <T,>(f: (h: HistoryRecordView) => T[]) => [...new Set(hs.flatMap(f))];
  const parts = [`- [${hs.map((h) => h.occurrenceId).join(', ')}] one scene, ${hs[0].time} → ${hs[hs.length - 1].time} — ${hs[0].title}:`];
  for (const h of hs) parts.push(`  · ${h.time} ${h.title}: ${compact && h.account.length > 220 ? h.account.slice(0, 217) + '…' : h.account}`);
  const actors = all((h) => h.actors), outcome = all((h) => h.outcome), later = all((h) => h.laterChanges);
  const causes = all((h) => h.causes.filter((c) => !ids.has(c.occurrenceId)).map((c) => `${c.title} [${c.occurrenceId}]`));
  if (actors.length) parts.push(`  actors: ${actors.join(', ')}`);
  if (outcome.length) parts.push(`  actual outcome: ${outcome.join('; ')}`);
  if (causes.length) parts.push(`  caused by: ${causes.join('; ')}`);
  if (later.length) parts.push(`  later changes: ${(compact ? later.map(clip) : later).join('; ')}`);
  const chs = all((h) => { const c = epistemicContextLabel(h); return c ? [c] : []; });
  parts.push(`  origin: ${all((h) => [h.origin]).join('/')}; visibility: ${all((h) => [h.visibility]).join('/')}${chs.length ? `; source_channel: ${chs.join(' / ')}` : ''}`);
  return parts.join('\n');
}

function stateLine(s: EntityStateView, compact: boolean, listed: Set<string>): string {
  // "since" labels are produced by entityState in pack-day form; keep them compact. The support note is
  // left out when the supporting record is already in ACTUAL HISTORY (it always is when it has an occurrence).
  const f = s.facts.length ? s.facts.map((x) => `${x.predicate}=${x.display} (since ${x.since}${!compact && x.support && !listed.has(x.supportRecordId || '') ? `; ${x.support}` : ''})`).join('; ') : 'no established facts';
  const lines = [`- ${s.name} [${s.entityId}] (${s.kind}): ${f}.`];
  if (s.uncertain.length) lines.push(`  uncertain timing: ${s.uncertain.join('; ')}`);
  for (const p of s.parents) lines.push(`  inside ${p.parentName} [${p.parentId}] via ${p.predicate}: ${p.parentFacts.join('; ') || 'no facts'}`);
  return lines.join('\n');
}

/** Canonical events shown under way in play whose result is not settled (as long as offscreen catch-up leaves
 *  them to the story: up to a day past their window). */
function underWayEvents(index: WorldIndex, tick: number): { id: Id; title: string; summary: string; lo: number; hi: number; beats: string[]; cls: string }[] {
  const ids = new Set([...index.state.occurrences.values()].map((o) => o.inProgressOf).filter(Boolean) as Id[]);
  const out: ReturnType<typeof underWayEvents> = [];
  for (const id of ids) {
    const ev = index.pack.events.get(id);
    const t = index.pack.timeIndex.find((x) => x.id === id);
    const beats = index.inProgressBeats(id);
    if (!ev || !t || !beats.length || tick > t.hi + 1440) continue;
    out.push({ id, title: ev.title, summary: ev.summary, lo: t.lo, hi: t.hi, beats: beats.map((o) => clip(o.account)), cls: ev.classification });
  }
  return out.slice(0, 4);
}

/** When a cast member first appears in the beats of an event under way (actual play), if they have. Live: 食蜂 walked
 *  into 177 at 16:10 in the story, the pack's cast said 17:00, and the GM held her back "until 17:00". */
function arrivedInPlay(index: WorldIndex, eventId: Id, entityId: Id): number | null {
  const beats = index.inProgressBeats(eventId).filter((o) => o.actors.includes(entityId) || o.affected.includes(entityId));
  return beats.length ? Math.min(...beats.map((o) => o.time.lo)) : null;
}
/** An event's cast at fixed times: who is already there at `tick` and who arrives later; someone the story already
 *  brought in is there since then, whatever the pack's time. */
function castLine(ev: PackEvent | undefined, index: WorldIndex, tick: number, origin: PacketInput['origin']): string {
  if (!ev?.cast?.length) return '';
  const parts = [...ev.cast].sort((a, b) => toTick(a.at) - toTick(b.at)).map((c) => {
    const at = toTick(c.at);
    const inPlay = arrivedInPlay(index, ev.id, c.entity_id);
    if (inPlay !== null && inPlay <= tick && inPlay < at) return `${index.entityName(c.entity_id)} already here since ${formatTick(inPlay, origin)} (actual play; the pack's time no longer applies) (${c.role})`;
    return `${index.entityName(c.entity_id)} ${at <= tick ? 'there since' : 'arrives'} ${formatTick(at, origin)} (${c.role})`;
  });
  return `\n  cast: ${parts.join('; ')}`;
}
/** Why an event happens, from the original story: the events leading to it (the pack's enables/motivates links and its
 *  preconditions), each with the link's note and that event's own cause. Live: the GM saw 食蜂突袭177支部 alone and read
 *  her goal as "make 初春 forget the photos"; the reason — she is hiding 10032 from 木原幻生 — sat in the 10032 event,
 *  which (already happened) showed only as a status. */
function whyLine(ev: PackEvent | undefined, index: WorldIndex): string {
  if (!ev) return '';
  const pack = index.pack;
  const preconds = (c: any): string[] => !c ? [] : 'all' in c ? c.all.flatMap(preconds) : 'any' in c ? c.any.flatMap(preconds) : 'occurred' in c ? [c.occurred] : [];
  const links = pack.pack.edges.filter((e) => e.to === ev.id && (e.relation === 'enables' || e.relation === 'motivates'));
  const ids = [...new Set([...links.map((e) => e.from), ...preconds(ev.canonical_preconditions)])].filter((id) => pack.events.has(id)).slice(0, 3);
  if (!ids.length) return '';
  const parts = ids.map((id) => {
    const up = pack.events.get(id)!;
    const note = links.find((e) => e.from === id)?.note;
    return `${up.title}${note ? ` — ${note}` : ''} (its cause: ${causeOf(up)})`;
  });
  return `\n  why (original story): ${parts.join('; ')}`;
}

// How far an event's original route binds, by class (live: in 食蜂突袭177支部, SOFT, told "the original route is reference
// only", the GM had 食蜂 drop what she came to do — erase 初春's data and memory — and leave with a warning, on its own
// guess about her; the player had done nothing to stop it).
const CLASS_RULE = 'HOW FAR THE ORIGINAL ROUTE OF A CANON EVENT BINDS, by its class: FREE — reference only; play decides its course. SOFT — the original route is the default course: its characters keep the goals they have in it (what they came to do) and pursue them the way it describes. Change how they pursue them, or what results, only where a concrete cause in actual play requires it — something the player character did or said in the story, or a recorded fact or event (someone dead, held captive, already gone) — and then they adapt in character toward the same goal; they do not drop it. Your own guess at what a character might think, fear or prefer is not such a cause. HARD — the required outcome must happen (HARD OBLIGATIONS).';
/** The original route: a structured summary one section per line (motives of those present first), else the text. */
function routeText(ev: PackEvent | undefined, text: string, present: Set<Id>, zh: boolean): string {
  if (!ev?.sections) return ` ${text}`;
  return '\n' + summaryLines(ev.sections, zh, present).map((l) => `    ${l}`).join('\n');
}
/** Who is at an event under way now: its cast whose time has come or who appear in its beats, and the beats' actors. */
function presentAt(index: WorldIndex, eventId: Id, tick: number): Set<Id> {
  const ev = index.pack.events.get(eventId);
  const beats = index.inProgressBeats(eventId);
  return new Set([...(ev?.cast || []).filter((c) => toTick(c.at) <= tick).map((c) => c.entity_id), ...beats.flatMap((o) => o.actors)]);
}
const routeLabel = (cls: string | undefined) => (cls === 'SOFT' ? 'Original route (SOFT: the default course)' : 'Original route (FREE: reference)');
const CAST_RULE = 'CAST of an event (fixed times, like the event\'s own): each listed person is objectively at the event from that time (unless actual history makes it impossible, such as dead or held captive). Objective presence does NOT mean putting every listed person into active dialogue at once — keep 2–4 characters in the active interactive spotlight (prioritizing whoever the player is engaging and any new arrival whose immediate goal directly addresses or interrupts the player), and keep other present cast naturally in the background ensemble (nearby, tending to their own role, or briefly glimpsed) until the player engages them or their immediate plot goal requires stepping in. Whoever\'s time is later arrives objectively at that time, whatever the player has done meanwhile (fighting or talking with someone else does not keep them away); only actual history that makes it impossible (dead, held captive) prevents it. If your reply ends before someone\'s time, they have not arrived yet; do not move the clock to reach or avoid an arrival. What they do once there follows from actual play; the role says why they are there.';

/** At most this many people's 常态 in one context: the people in the scene first, then those the text mentions. */
export const NATURE_MAX = 6;
// User: the worry is that the GM takes this as story to bring up every turn; it is written as patterns (no names, no
// episodes) and introduced as background.
const NATURE_HEAD = 'HOW THEY ARE (常态: the standing nature of people here — how their power, condition or body shows in everyday behaviour, as of now in this branch). Background, not story: let it show in what they do and notice when the scene gives it room — a habit, a reflex, a passive use — without making it a topic, and without the same display every reply. Nothing in it happened; it is how they are. What a person learns through their own power (reading minds, sensing) is how they know it, not "knowing what they could not know".';
// User: whatever an ordinary character has, the player character has too (except that the GM never acts for them):
// the player is read here like anyone, not in a section of their own that each feature has to remember.
// what the game master's context reads of people: 常态 and 思考方式
const READ = aspectReader(['nature', 'mind'] as const);
function natureSection(index: WorldIndex, retrieval: Retrieval, perception?: PacketInput['perception']): string {
  const rank = (t: Set<string>) => (t.has('scene') ? 0 : t.has('mentioned') ? 1 : 2);
  const player = perception?.player;
  const ids = [...(player ? [player] : []), ...[...retrieval.entities].filter(([id, t]) => id !== player && rank(t) < 2 && index.entityKind(id) === 'person')
    .sort((a, b) => rank(a[1]) - rank(b[1])).map(([id]) => id)];
  const people = ids.map((id) => ({ id, now: READ(index, id).nature })).filter((p) => p.now).slice(0, NATURE_MAX);
  if (!people.length) return '';
  const perceives = (p: { now: { version: NatureVersion } | null }) => !!p.now!.version.perceives?.kinds.length;
  return NATURE_HEAD + '\n' + people.map(({ id, now }) => {
    const v = now!.version;
    const parts = (['habits', 'uses', 'others', 'limits'] as const).filter((k) => v[k]?.trim()).map((k) => `${k}: ${v[k].trim()}`);
    if (v.perceives?.kinds.length) parts.push(`perceives: ${v.perceives.kinds.map((k) => PERCEIVE_TEXT[k]).join(', ')}${v.perceives.how ? ` (${v.perceives.how})` : ''}`);
    return `- ${index.entityName(id)} [${id}]${id === player ? ` (the player character: ${PC_NATURE})` : ''}: ${parts.join(' | ')}`;
  }).join('\n') + perceptionRule(people.filter((p) => p.id !== player && perceives(p)).map((p) => index.entityName(p.id)), perception)
    + (people.some((p) => p.id === player && perceives(p)) ? `\n${PC_PERCEIVES}` : '');
}
const PC_NATURE = 'signs that show by themselves may be written like a reaction; a deliberate use only as the player-character rules allow';
/** The player character's own power that perceives reaches other people's secrets as anyone's does. */
const PC_PERCEIVES = 'THE PLAYER CHARACTER PERCEIVES: what their power reaches is not hidden from them — other people\'s secrets included, whatever KNOWLEDGE BOUNDARIES say about who knows — whenever the scene puts someone within its conditions: show it as what they perceive (what comes by itself as a sign, what the player has them look for when they use it), never as a decision or conclusion of theirs. A shield or a power against it in someone\'s 常态 holds as it says.';

/** At most this many pairs in RELATIONSHIPS. */
export const RELATION_MAX = 12;
// User: the GM did not understand how characters stand with each other (御坂美琴 and 白井黑子, 御坂美琴 and 食蜂操祈).
// Only the pairs that matter right now are given: someone in the scene with someone else in it or mentioned. The
// player character is one of the people here like anyone (user: the Persona is a person of the world like the
// original's characters).
const RELATION_HEAD = 'RELATIONSHIPS (how the people here stand with each other now, in this game: each line is the whole relation as it stands, with everything the Persona and play changed in it). Play them toward each other by it — what they think of each other and how they are together shows in what they say and do, not explained. A relationship has several sides at once (rivals who trust each other still needle each other): play all of them, not only the first words of the line. It is how they are, not story to bring up. The player character\'s own side is what the Persona and play established: never decide the player character\'s feelings or words from it. Two people with no line here have no established relationship.';
// User: the GM often gets wrong how people address each other. Only the forms that are not simply the name are given,
// each with how often and when it is used, apart from the rest of the relation so they are not lost in it.
const ADDRESS_HEAD = 'FORMS OF ADDRESS (how one person here addresses or refers to another where it is not simply by name; use them in what they say, and think, about that person: always — the only form they use for them, never another; usually — their common form; sometimes — only in the situation given. Toward anyone not listed here, people use the name as the story would; a form listed is that person\'s own, not the others\' who know the same one. The player character\'s forms are the Persona\'s and the player\'s own words: with none listed, they too use the name.)';
/** People selected for `relationSection()` in exact priority order (`here = [...scene, ...mentioned]`). */
export function relationSectionPeople(
  index: WorldIndex,
  retrieval: Retrieval,
  player?: Id,
  playerText = '',
  present?: Id[],
): { scene: Id[]; mentioned: Id[]; here: Id[] } {
  const isPerson = (id: Id) => index.entityKind(id) === 'person';
  // who is with the player: the last reply's present when known (live: the scene list of a reply named 24 entities —
  // everyone it mentioned — and filled the list with people elsewhere), else the retrieval's scene
  const scene = [...new Set([...(player ? [player] : []), ...(present ? present.filter(isPerson) : [...retrieval.entities].filter(([id, t]) => t.has('scene') && isPerson(id)).map(([id]) => id))])];
  // named here: by the player's own words, or a reference that resolved to one person. Not everyone a vague phrase
  // could be (live: 狱彩 sisters, 支仓, 洁斋 filled the list from candidates of "常盘台的女生" and the like).
  const named = new Set([...index.scanEntities(playerText).map((m) => m.id), ...retrieval.entries.filter((e) => e.resolved.entityIds.length === 1).map((e) => e.resolved.entityIds[0])]);
  // live: 美琴 left at the end of one reply (present: the player and 黑子); the next message followed her, naming her —
  // tagged "scene" by the retrieval, she was taken for one of the scene and dropped with it. Named counts on its own.
  const mentioned = [...named].filter((id) => isPerson(id) && id !== player && !scene.includes(id));
  // live (first turn): 美琴 and 白井 were named in the player's message, not yet "in the scene", and their pair was left
  // out while the player's pairs with each were in. Everyone here counts; the pairs in the scene come first.
  return { scene, mentioned, here: [...scene, ...mentioned] };
}

function selectRelationPairs(
  index: WorldIndex,
  here: readonly Id[],
  sceneSet: ReadonlySet<Id>,
  player?: Id,
): { tier: number; key: string; rel: NonNullable<ReturnType<WorldIndex['relationNow']>> }[] {
  const seen = new Set<string>();
  const pairs: { tier: number; key: string; rel: NonNullable<ReturnType<WorldIndex['relationNow']>> }[] = [];
  for (let i = 0; i < here.length; i++) {
    const a = here[i];
    for (let j = i + 1; j < here.length; j++) {
      const b = here[j];
      const k = pairKey(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      const rel = index.relationNow(a, b);
      if (rel) {
        const aIn = sceneSet.has(a);
        const bIn = sceneSet.has(b);
        pairs.push({
          tier: aIn && bIn ? (a === player || b === player ? 1 : 0) : aIn || bIn ? 2 : 3,
          key: k,
          rel,
        });
      }
    }
  }
  pairs.sort((x, y) => x.tier - y.tier);
  return pairs.slice(0, RELATION_MAX);
}

/** Canonical `a|b` pair keys displayed by `relationSection()` (capped at `RELATION_MAX = 12`). */
export function relationSectionPairKeys(
  idx: WorldIndex,
  here: readonly Id[],
  _tick?: number,
  opts?: { scene?: readonly Id[]; player?: Id },
): Set<string> {
  const people = [...new Set(here.filter((id) => idx.entityKind(id) === 'person'))];
  const sceneSet = new Set<Id>(opts?.scene ? opts.scene : people);
  const shown = selectRelationPairs(idx, people, sceneSet, opts?.player);
  const keys = new Set<string>();
  for (const { key, rel } of shown) {
    keys.add(key);
    keys.add(pairKey(rel.people[0], rel.people[1]));
  }
  return keys;
}

/** The relations among the people here (in the scene, the player character included, or named in the text), as
 *  WorldIndex.relationNow has them: pairs both in the scene first (those without the player first: the player has
 *  their own lines too), then in the scene with one named, then two named. */
export function relationSection(index: WorldIndex, retrieval: Retrieval, origin: PacketInput['origin'], player?: Id, playerText = '', present?: Id[]): string {
  const { scene, here } = relationSectionPeople(index, retrieval, player, playerText, present);
  const shown = selectRelationPairs(index, here, new Set(scene), player);
  if (!shown.length) return '';
  const name = (id: Id) => index.entityName(id);
  const address = shown.flatMap(({ rel }) => (rel.ended ? [] : rel.views.filter((v) => v.address?.length)
    .map((v) => `- ${name(v.who)} → ${name(rel.people.find((x) => x !== v.who)!)}: ${addressLine(v.address)}`)));
  return RELATION_HEAD + '\n' + shown.map(({ rel }) => {
    const [a, b] = rel.people;
    const from = rel.source === 'pack' ? '' : rel.source === 'persona' ? ' (from the Persona)' : ` (changed in this game, ${formatTick(rel.since!, origin)})`;
    // (one whole line: what play changed is merged into the relation it changed — WorldIndex.relationNow)
    const views = rel.views.filter((v) => v.sees).map((v) => `${name(v.who)} → ${name(v.who === a ? b : a)}: ${v.sees}`);
    return `- ${name(a)} [${a}] ↔ ${name(b)} [${b}]: ${rel.ended ? 'ENDED: ' : ''}${rel.bond}${from}${views.length ? ' | ' + views.join(' | ') : ''}${rel.together ? ` | together: ${rel.together}` : ''}`;
  }).join('\n') + (address.length ? `\n\n${ADDRESS_HEAD}\n${address.join('\n')}` : '');
}

const IDENTITY_LINKS_MAX = 12;
const IDENTITY_LINKS_HEAD = 'IDENTITY LINKS & SECRECY (same_body = ONE physical body & ONE mind, NEVER physically present together at the same moment without an explicit guise-switch/unmasking, bodily injuries/death carry over across guises while costume/gear may differ; linked_mind = ONE shared mind across SEPARATE physical bodies, CAN appear concurrently with instant mutual awareness and independent bodily injuries. Keep secret/restricted links strictly concealed from non-knowers — never let non-knowers address, suspect or act on an unrevealed link, and never blow cover):';

/** Compact identity-links & secrecy section scoped to mind-clusters touching retrieval, present, or playerId. */
export function identityLinksSection(
  index: WorldIndex,
  retrieval: Retrieval,
  present: Id[] | undefined,
  playerId: Id | null | undefined,
  tick: number = index.state.clock.lo,
): string {
  const all = index.identityLinksNow();
  if (!all.length) return '';
  const presentSet = new Set(present || []);
  const seeds = new Set<Id>([...retrieval.entities.keys(), ...presentSet, ...(playerId ? [playerId] : [])]);
  const relevant = new Set<Id>();
  for (const s of seeds) for (const m of index.mindClusterOf(s)) relevant.add(m);
  const scoreOf = (l: (typeof all)[number]) => {
    let sc = 0;
    if (playerId && (l.a === playerId || l.b === playerId)) sc += 4;
    if (presentSet.has(l.a) || presentSet.has(l.b)) sc += 2;
    if (retrieval.entities.has(l.a) || retrieval.entities.has(l.b)) sc += 1;
    return sc;
  };
  const chosen = all
    .filter((l) => relevant.has(l.a) || relevant.has(l.b))
    .sort((x, y) => scoreOf(y) - scoreOf(x) || (x.a === y.a ? x.b.localeCompare(y.b) : x.a.localeCompare(y.a)))
    .slice(0, IDENTITY_LINKS_MAX);
  if (!chosen.length) return '';

  const name = (id: Id) => index.entityName(id);
  const lines: string[] = [];
  for (const l of chosen) {
    const secrecyText = l.secrecy === 'public'
      ? 'public (widely known)'
      : l.knowerIds.length
        ? `${l.secrecy} (knowers: ${l.knowerIds.map((k) => `${name(k)} [${k}]`).join(', ')}; all others do NOT know — do not blow cover)`
        : `${l.secrecy} (no external knowers — keep strictly concealed, do not blow cover)`;
    const noteText = l.note ? ` | note: ${l.note}` : '';
    lines.push(`- ${name(l.a)} [${l.a}] ↔ ${name(l.b)} [${l.b}] (${l.mode}, ${secrecyText})${noteText}`);
    if (l.mode === 'same_body') {
      for (const [partner, other] of [[l.a, l.b], [l.b, l.a]] as const) {
        if (presentSet.size && presentSet.has(partner) && !presentSet.has(other)) continue;
        const conds: string[] = [];
        const alive = factAt(index.state, partner, 'alive', { tick });
        if (alive.known && alive.value === false) conds.push('alive=false (shared body is DEAD)');
        for (const s of statusesOf(index.state, partner, tick)) {
          conds.push(`${s.text}${s.count != null ? ` ×${s.count}` : ''}`);
        }
        for (const f of index.entityState(partner, { tick }).facts) {
          if (f.predicate === 'alive') continue;
          const vt = index.pack.predicates.get(f.predicate)?.value_type;
          if (vt === 'entity_set' || vt === 'entity_ref') continue;
          if (/^(?:condition|health|injury|injured|status|wounded|physical_state|state)$/i.test(f.predicate) || /injur|wound|health|condit|body|vital|exhaust|poison|bleed|fractur|hurt|伤|体/i.test(f.predicate)) {
            conds.push(`${f.predicate}=${f.display}`.slice(0, 120));
          }
        }
        if (conds.length) {
          lines.push(`  ↳ physical carryover from ${name(partner)} [${partner}] (same body): ${conds.slice(0, 6).join('; ')}`);
        }
      }
    }
  }
  return `${IDENTITY_LINKS_HEAD}\n${lines.join('\n')}`;
}

/** People here with a 思考方式, the people in the scene first, then those the text mentions. */
export function mindPeople(index: WorldIndex, retrieval: Retrieval): { id: Id; mind: MindProfile }[] {
  const rank = (t: Set<string>) => (t.has('scene') ? 0 : t.has('mentioned') ? 1 : 2);
  return [...retrieval.entities].filter(([id, t]) => rank(t) < 2 && index.entityKind(id) === 'person')
    .sort((a, b) => rank(a[1]) - rank(b[1]))
    .map(([id]) => ({ id, mind: READ(index, id).mind! })).filter((p) => p.mind).slice(0, NATURE_MAX);
}
export const DELIBERATION_TEXT: Record<MindProfile['deliberation'], string> = {
  rarely: 'rarely thinks before acting (acts on instinct and feeling; thinks a problem through only when pushed)',
  situational: 'thinks when the stakes or their interest call for it',
  habitual: 'always thinking (reads the situation, plans, keeps their own angle)',
};
export const MIND_FIELDS = [['approach', 'approach'], ['thinks_hard_about', 'thinks hard about'], ['pushed', 'pushed to think by'], ['notices', 'notices'], ['blind', 'misjudges'], ['speaks', 'in speech']] as const;
/** User: smart characters only sounded clever; what they said was what anyone would say. People differ in how much
 *  effort they put into thinking before they act, not only in tone ("Tyson would think hard with a gun to his head,
 *  but normally he would not"). */
const MIND_HEAD = 'HOW THEY THINK (思考方式: how much effort each puts into thinking before acting, how well they reason when they do, how they go about a problem). Play each by it in what they say and do, not only in their tone: someone who rarely thinks before acting goes with instinct and does not reason like a scholar unless what pushes them is happening; someone always thinking keeps their own angle, reads what others let slip, and does not say every conclusion. Patterns, not story.';
function mindSection(index: WorldIndex, retrieval: Retrieval): string {
  const people = mindPeople(index, retrieval);
  if (!people.length) return '';
  return MIND_HEAD + '\n' + people.map(({ id, mind }) => {
    const parts = [`${DELIBERATION_TEXT[mind.deliberation]}; reasoning when they do: ${mind.sharpness}`, ...MIND_FIELDS.filter(([k]) => mind[k]?.trim()).map(([k, label]) => `${label}: ${mind[k]!.trim()}`)];
    return `- ${index.entityName(id)} [${id}]: ${parts.join(' | ')}`;
  }).join('\n');
}

/** At most this many people get their moves planned in one turn (角色盘算). */
export const MIND_PLAN_MAX = 3;
export interface MindOut { minds: { id: string; reads: { what: string; basis?: string; sure?: 'low' | 'mid' | 'high'; surface: 'say' | 'show' | 'keep'; purpose?: string }[]; wants: string; move: string; next?: string }[] }
const SURFACE: Record<'say' | 'show' | 'keep', string> = { say: 'says', show: 'shows', keep: 'keeps to themselves' };
// User: in stories a character shows what they think or says it so the reader can follow — never saying anything is
// hard to follow, saying everything is not clever. Each read says how it comes out this reply.
const MINDS_HEAD = 'CHARACTER PLANS (角色盘算: worked out for this reply as these people would think it; private — never print it or narrate it as such). Write their words and actions from it. "says" comes out in their words — the conclusion, not the reasoning, unless they mean to show it — for the purpose given; "shows" comes out as something visible (an action, a look, a pause, a question only someone who has worked it out would ask), not as narrated thought; "keeps to themselves" does not come out in this reply, neither in their words nor in narration of their thoughts. A plan is their intention: what the player character does can still change how it goes.';
/** The GM's CHARACTER PLANS section from the mind task's output ('' when it planned nobody it was asked about). */
export function mindsSection(index: WorldIndex, ids: Id[], out: MindOut): string {
  const lines = out.minds.filter((m) => ids.includes(m.id)).map((m) => {
    const reads = (['say', 'show', 'keep'] as const).map((k) => {
      const r = m.reads.filter((x) => x.surface === k);
      return r.length ? `${SURFACE[k]}: ${r.map((x) => `${x.what.trim()}${x.sure === 'low' ? ' (a guess)' : ''}${k === 'say' && x.purpose?.trim() ? ` — to ${x.purpose.trim()}` : ''}`).join('; ')}` : '';
    }).filter(Boolean);
    const peers = index.sameMindPeers(m.id);
    const clusterTag = peers.length ? ` (shared mind with: ${peers.map((p) => `${index.entityName(p)} [${p}]`).join(', ')})` : '';
    return `- ${index.entityName(m.id)} [${m.id}]${clusterTag}: wants: ${m.wants.trim()} | move: ${m.move.trim()}${reads.length ? ' | ' + reads.join(' | ') : ''}${m.next?.trim() ? ` | if others react: ${m.next.trim()}` : ''}`;
  });
  return lines.length ? MINDS_HEAD + '\n' + lines.join('\n') : '';
}

const PERCEIVE_TEXT: Record<PerceiveKind, string> = { thoughts: 'what someone is thinking', memories: "someone's memories", emotions: "someone's feelings", hidden: 'what is behind cover', whereabouts: 'where someone is', lies: 'whether someone lies', past: 'what happened at a place or to an object' };
/** User: a mind reader next to the player character was kept from their secrets — the GM steered the player
 *  character's thoughts away from a secret to protect it. A power that perceives is a way of learning like any other:
 *  secrecy says who knows now, not what can happen. The player can turn it off; the Persona's shields hold. */
function perceptionRule(who: string[], p?: PacketInput['perception']): string {
  if (!who.length || !p) return '';
  const names = who.join(', ');
  if (!p.open) return `\nPOWERS THAT PERCEIVE (${names}): the player has chosen that other people's powers do not reach the player character's secrets (from the Persona or from play). ${names} may perceive anything else as their power allows, but never those secrets.`;
  return `\nPOWERS THAT PERCEIVE (${names}): what such a power reaches is not hidden from its holder — secrets included, the player character's (from the Persona or from play) as much as anyone's — whenever the scene puts it within the power's conditions. Secrecy says who knows now, not what can happen: someone who perceives a secret learns it, as by seeing or overhearing. Do not steer the player character's thoughts toward a secret or away from it to protect it; they think what the scene makes them think, and what is on their mind is what a mind reader reads. This is the world finding out, not the player character revealing it.${p.defenses ? ` The Persona shields the player character: ${p.defenses} — that holds against these powers as it says.` : ''}`;
}

function canonLine(c: CanonStatusView): string {
  return `- ${c.title} [${c.packEventId}] (${c.classification}): ${c.status.toUpperCase()} — ${c.note}`;
}

// ---------------------------------------------------------------------------------------------
// Time frames (packs that have them; a pack without frames gets none of this)

/** The frame the scene is in (MAIN_FRAME unless a scene_frame record moved it). */
export function sceneFrameOf(state: WorldState): Id {
  return state.sceneFrame?.frameId || MAIN_FRAME;
}
/** " [in 奥尔良特异点; local 1431-05-03 10:00]" for an event in another frame, else "". */
export function eventFrameTag(pack: LoadedPack, eventId: Id, tick: number): string {
  const f = pack.frames.frames.get(pack.frames.eventFrame.get(eventId) || '');
  return f ? ` [in ${f.name}; local ${localTime(f, tick)}]` : '';
}
const MAIN_LABEL = 'the main frame';
/** The GM's TIME FRAMES section: what the clock is, the scene's frame and the local time of the frames in play. */
export function framesSection(pack: LoadedPack, state: WorldState, tick: number, origin: PacketInput['origin'], eventIds: Id[]): string {
  const fx = pack.frames;
  if (!fx.frames.size) return '';
  const now = sceneFrameOf(state);
  const ids = [...new Set([now, ...eventIds.map((e) => fx.eventFrame.get(e)).filter(Boolean) as Id[]])].filter((f) => f !== MAIN_FRAME && fx.frames.has(f)).slice(0, 5);
  const lines = ids.map((id) => { const f = fx.frames.get(id)!; return `- ${f.name} [${id}]: local time now ${localTime(f, tick)} (${conversionText(f, tick, origin)}).${f.description ? ' ' + f.description : ''}`; });
  const here = now === MAIN_FRAME ? `in ${frameName(fx, MAIN_FRAME, MAIN_LABEL)} (the main clock's own time)` : `in ${fx.frames.get(now)!.name}: local time now ${localTime(fx.frames.get(now)!, tick)}`;
  return `TIME FRAMES: every story time in this context is on the main clock (${frameName(fx, MAIN_FRAME, MAIN_LABEL)}), which only moves forward. Some places keep their own local time${lines.length ? ':\n' + lines.join('\n') : ' (none in play right now).'}\nThe scene is ${here}. In a frame, clocks, calendars and dates the characters see show its local time. Going to or leaving a frame (time travel, crossing to another world) takes the main-clock time the story shows; the main clock never jumps to the local date.`;
}

// Project only the model's copy. The rule engine, gates, repair facts and ledger
// continue to see the full record. Never shorten an unverified or grouped scene.
const protectedEvent = /承诺|答应|约定|发誓|誓言|保证|禁止|绝不|务必|必须|拒绝|不能|不可|底线|永远|救命|救了|救出|营救|死亡|牺牲|受伤|失忆|遗忘|秘密|身份|泄露|真相|隐瞒|暴露|债|欠|期限|限时|截止|明天|将要|任务|委托|契约|关系改变|告白|交往|分手|背叛|线索|证据|密码|暗号|promise|vow|rescue|secret|deadline|never|forbid|death|must|betray/i;
function projectHistory(inp:PacketInput, groups:Map<string,string[]>, hist:string[]) {
  const plan=inp.historyPlan!;
  const pinned=new Set([...plan.keep,...inp.retrieval.entries.flatMap(e=>e.resolved.occurrenceIds)]);
  for (const [id,tags] of inp.retrieval.occurrences) if(tags.has('mentioned')) pinned.add(id);
  for (const id of [...pinned]) {
    for (const cause of inp.index.state.occurrences.get(id)?.causes||[]) pinned.add(cause);
  }
  // Even pinned facts can share *identical* text. Keep each occurrence, its time,
  // outcomes, sources and knowledge scope. Never link a private/title-only hit.
  const delivered=new Set(!inp.review && inp.storyRecall ? inp.storyRecall.split('\n') : []);
  const fullQuotes=new Map<string,string>();
  const single=new Set([...groups.values()].filter(ids=>ids.length===1).map(ids=>ids[0]));
  let folded=0, linked=0, previousTime='';
  const lines=[...groups.values()].map((ids,i)=>{
    if(ids.length!==1){ previousTime='';return hist[i]; }
    const id=ids[0], e=inp.index.state.occurrences.get(id)!;
    if(!plan.indexed.has(id)||e.visibility.mode==='secret'||!['player','gm'].includes(e.origin)){
      previousTime='';return hist[i];
    }
    const h=inp.index.historyView(id,inp.origin)!;
    const excerpt=plan.excerpts?.get(id);
    const share=e.visibility.mode==='public' && excerpt && delivered.has(excerpt.line) &&
      excerpt.line.startsWith(excerpt.tag) && excerpt.line.endsWith(' · '+h.title+' — '+h.account);
    const summarize=!share && !pinned.has(id) && e.visibility.mode==='public' &&
      !e.anonymous && !e.unverified && (!e.channel || e.channel === 'in_person') &&
      !e.packEventId && !e.linkedFrom?.length && !e.inProgressOf && !e.afterOf && inp.checkpointTick-e.time.hi>=120 &&
      !protectedEvent.test([h.title,h.account,...h.evidence.map(x=>x.quote),...e.refPhrases].join(' '));
    const time=previousTime===h.time && h.time.length>6?'同上时段':h.time;
    previousTime=h.time;
    const parts=[`- [${id}] ${time} — ${h.title}`+(share?'（详见补充检索'+excerpt.tag+'）':summarize?' [索引摘要]':': '+h.account)];
    if(h.actors.length)parts.push('人物 '+h.actors.join('、'));
    if(summarize && h.affected.length)parts.push('涉及 '+h.affected.join('、'));
    if(summarize && h.locations.length)parts.push('地点 '+h.locations.join('、'));
    if(h.outcome.length)parts.push('结果 '+h.outcome.join('；'));
    if(h.causes.length)parts.push('前因 '+h.causes.map(c=>
      (single.has(c.occurrenceId)?'':c.title+' ')+'['+c.occurrenceId+']').join('；'));
    if(h.laterChanges.length)parts.push('后续 '+h.laterChanges.join('；'));
    const ch=epistemicContextLabel(h);
    parts.push(h.origin+' / '+h.visibility+(ch?' / '+ch:''));
    if(!summarize && h.evidence.length){
      const evidence=h.evidence.slice(0,2);
      const key=JSON.stringify([e.recordId,e.visibility.mode,e.visibility.knower_ids,evidence]);
      const first=fullQuotes.get(key);
      const quotes=evidence.map(x=>'"'+x.quote.slice(0,120)+'"').join(' ');
      const ref='同 ['+first+']';
      parts.push('引文 '+(first&&ref.length<quotes.length?ref:quotes));
      if(!first)fullQuotes.set(key,id);
    }
    const line=parts.join(' · ');
    if(line.length>=hist[i].length)return hist[i];
    if(share)linked++;
    folded++;
    return line;
  });
  let decisions=inp.decisions, dedup=0;
  if(inp.decisions && inp.decisionLines && decisionsSection(inp.decisionLines)===inp.decisions){
    const ref=inp.review?"PLAYER'S DECISIONS (binding): see the engagement array in this input."
      :decisionsSection(sharedDecisionRules(inp.decisionLines));
    if(ref.length<inp.decisions.length){dedup=inp.decisions.length-ref.length;decisions=ref;}
  }
  const saved=dedup+hist.reduce((n,line,i)=>n+line.length-lines[i].length,0);
  return {lines,decisions,folded,linked,dedup,saved};
}

/** Surface a small number of relevant hooks. The branch ledger remains the only source of actual outcomes. */
export function sandboxHints(inp:Pick<PacketInput,'pack'|'index'|'present'|'playerScope'|'sceneLabel'|'retrieval'|'sharedMvu'>){
  const hints=inp.pack.pack.sandbox?.hints;
  if(!hints?.length)return [];
  const fold=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
  const present=new Set((inp.present||[]).map(id=>fold(inp.index.entityName(id))));
  const context=fold([inp.sceneLabel,...inp.playerScope,...present,
    ...[...inp.retrieval.entities].filter(([,via])=>via.has('scene')).slice(0,24).map(([id])=>inp.index.entityName(id))].join(' '));
  const happened=new Set<string>();
  for(const o of inp.index.state.occurrences.values())happened.add(fold(o.title));
  const gates=new Map(inp.pack.pack.sources?.filter(s=>s.id.startsWith('gate_')).map(s=>[s.id,s.notes]));
  const candidates=hints.flatMap(h=>{
    const gate=h.source_refs?.find(id=>id.startsWith('gate_'));
    const keys=gate?activeKeys(gates.get(gate),inp.sharedMvu):h.keys;
    const score=keys.reduce((n,k)=>n+(k.trim()&&context.includes(fold(k))?1:0),0);
    if(!score||h.kind==='quest'&&happened.has(fold(h.title)))return [];
    if(h.kind==='secret'&&!h.knowers.some(n=>present.has(fold(n))))return [];
    const lead=h.kind==='quest'?'可选支线，须先核对条件「'+h.condition+'」，未满足、已经发生或本局已改变前提则跳过':
      h.kind==='secret'?'仅 '+h.knowers.join('、')+' 知情，不得直接泄露':gate?'当前条件下可用的设定，非本局经历'+(h.condition?'，额外前提「'+h.condition+'」':''):'世界规则';
    return [{score,text:'【沙盒参考 · '+lead+'】'+h.title+'　'+h.text}];
  });
  const lines:string[]=[];
  let chars=0;
  for(const c of candidates.sort((a,b)=>b.score-a.score)){
    if(chars+c.text.length>2000)continue;
    lines.push(c.text);chars+=c.text.length;
    if(lines.length===5)break;
  }
  return lines;
}

export const WORLD_RUMORS_MAX = 2;
export const ACQUAINTANCE_AGENDAS_MAX = 3;
export const MACRO_FACTION_BRIEF_MAX = 320;

const cleanInline = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();

const WORLD_RUMORS_HEAD = 'WORLD RUMORS — OPTIONAL ATMOSPHERE (optional atmosphere only: at most 0–1 organic passing mention if the scene naturally fits; NEVER output formatted news boxes, newspaper banners or bulletin panels that clash with card UI; NEVER force the player into quests; skip silently in tense, urgent or private scenes; for [FOLLOWED] items, let clues surface naturally if the player asks or investigates):';
const ACQUAINTANCE_AGENDAS_HEAD = 'ACQUAINTANCE OFFSCREEN CONTINUITY (recent offscreen continuity for acquaintances present, entering or mentioned in this turn; reflect private direction naturally through dialogue/behavior only — NEVER narrate as omniscient exposition):';
const LIVING_WORLD_REVIEW_HEAD = 'BACKGROUND ALREADY INJECTED INTO THIS TURN (DO NOT FLAG AS UNSUPPORTED — read-only summary of visible world rumors and scene-NPC offscreen continuity already provided to the GM; organic mentions of these items are grounded, not unsupported):';
const MACRO_FACTION_HEAD = '## FACTION OVERVIEW (READ-ONLY MACRO CONTEXT)';
const MACRO_FACTION_REVIEW_HEAD = '## FACTION OVERVIEW GIVEN TO GM (READ-ONLY BACKGROUND — DO NOT FLAG AS UNSUPPORTED)';

function clampMacroBrief(raw: string): string {
  const s = raw.trim();
  if (s.length <= MACRO_FACTION_BRIEF_MAX) return s;
  return `${s.slice(0, MACRO_FACTION_BRIEF_MAX - 1).trimEnd()}…`;
}

function worldRumorsSection(rumors: readonly WorldRumorNote[] | undefined): string {
  if (!rumors?.length) return '';
  const lines = rumors.slice(0, WORLD_RUMORS_MAX).map((r) => {
    const tag = r.followed ? '[FOLLOWED] ' : '';
    const meta = [cleanInline(r.stage), r.scheduledLabel ? cleanInline(r.scheduledLabel) : ''].filter(Boolean).join('; ');
    const access = r.accessLabel?.trim() ? ` — via ${cleanInline(r.accessLabel)}` : '';
    return `- ${tag}[${cleanInline(r.medium)}] ${cleanInline(r.headline)}${meta ? ` (${meta})` : ''}${access}: ${cleanInline(r.summary)}`;
  }).filter((l) => l.length > 4);
  return lines.length ? `${WORLD_RUMORS_HEAD}\n${lines.join('\n')}` : '';
}

function acquaintanceAgendasSection(agendas: readonly AcquaintanceAgendaNote[] | undefined): string {
  if (!agendas?.length) return '';
  const lines = agendas.slice(0, ACQUAINTANCE_AGENDAS_MAX).map((a) => {
    const parts = [`progress: ${cleanInline(a.progress)}`];
    if (a.publicSummary?.trim()) parts.push(`publicly known: ${cleanInline(a.publicSummary)}`);
    if (a.privatePlan?.trim()) parts.push(`private direction (reflect naturally through dialogue/behavior only — NEVER narrate as omniscient exposition): ${cleanInline(a.privatePlan)}`);
    return `- ${cleanInline(a.name)} [${a.entityId}]${a.caughtUp ? ' [caught up offscreen]' : ''}: ${parts.join(' | ')}`;
  });
  return lines.length ? `${ACQUAINTANCE_AGENDAS_HEAD}\n${lines.join('\n')}` : '';
}

function livingWorldReviewSection(bg: LivingWorldReviewBg | null | undefined): string {
  if (!bg) return '';
  const lines: string[] = [];
  for (const r of (bg.rumors || []).slice(0, WORLD_RUMORS_MAX)) {
    const h = cleanInline(r.headline), s = cleanInline(r.summary);
    if (!h && !s) continue;
    lines.push(`- [rumor / ${cleanInline(r.medium)}] ${h}: ${s}`);
  }
  for (const a of (bg.agendas || []).slice(0, ACQUAINTANCE_AGENDAS_MAX)) {
    const name = cleanInline(a.name), prog = cleanInline(a.progress);
    if (!name && !prog) continue;
    const pub = a.publicSummary?.trim() ? ` | known: ${cleanInline(a.publicSummary)}` : '';
    lines.push(`- [acquaintance continuity] ${name}: ${prog}${pub}`);
  }
  return lines.length ? `${LIVING_WORLD_REVIEW_HEAD}\n${lines.join('\n')}` : '';
}

export function buildPacket(inp: PacketInput, compact = false): Packet {
  const { pack, index, retrieval, checkpointTick } = inp;
  const cpLabel = formatTick(checkpointTick, inp.origin);
  const required: string[] = [];
  const optional: string[] = [];
  // Prepare history projection up front so quasi-static decisions (deduped if projected) can sit
  // in the stable prefix ahead of turn-varying sections for higher upstream KV / Prompt Cache hits.
  const occIds = [...retrieval.occurrences.keys()].filter((id) => index.state.occurrences.has(id));
  occIds.sort((a, b) => index.state.occurrences.get(a)!.time.lo - index.state.occurrences.get(b)!.time.lo);
  const groups = new Map<string, string[]>();
  for (const id of occIds) { const root = sceneRoot(index.state.occurrences, id); groups.set(root, [...(groups.get(root) || []), id]); }
  const hist = [...groups.values()].map((ids) => ids.length === 1
    ? histLine(index.historyView(ids[0], inp.origin)!, retrieval.occurrences.get(ids[0]), compact)
    : sceneHistLine(ids.map((id) => index.historyView(id, inp.origin)!), ids.map((id) => retrieval.occurrences.get(id)), compact));
  const projected=inp.historyPlan && !compact ? projectHistory(inp,groups,hist) : undefined;
  const historySection='ACTUAL HISTORY (retrieved because causally relevant OR mentioned; actually happened in this branch):\n' + (hist.length ? (projected?.lines??hist).join('\n') : '- (no matching actual occurrences)');

  required.push(`[CANON ENGINE CONTEXT — persisted engine data for this request. Categories are distinct; do not print them.]`);
  // Quasi-static sections first (stable across consecutive turns in a scene) to maximize Prompt Cache hits.
  if (checkpointTick > pack.coverage.end && pack.events.size > 0 && !inp.hasOriginalLine) required.push(`PACK COVERAGE ENDED at ${formatTick(pack.coverage.end, inp.origin)}: there is no further scheduled canon. Do not invent canonical events; continue only from actual history and the user's choices.`);
  if (inp.worldLore && !inp.review) required.push(inp.worldLore);
  // The player in the world and their decisions: required, never dropped for budget, also for the reviewer.
  if (inp.presence) required.push(inp.presence);
  const nature = natureSection(index, retrieval, inp.perception);
  if (nature) required.push(nature);
  const relations = relationSection(index, retrieval, inp.origin, inp.perception?.player, inp.playerScope.join(' '), inp.present);
  if (relations) required.push(relations);
  const identityLinks = identityLinksSection(index, retrieval, inp.present, inp.perception?.player ?? index.playerId ?? undefined, checkpointTick);
  if (identityLinks) required.push(identityLinks);
  const mind = inp.review ? '' : mindSection(index, retrieval);
  if (mind) required.push(mind);
  if (inp.recognition) required.push(inp.recognition);
  if (inp.decisions) required.push(projected?.decisions??inp.decisions);
  // Deviations (slow-changing branch history)
  const devs = [...index.state.dispositions].filter(([, d]) => d.disposition !== 'occurred').map(([id, d]) => `- ${pack.events.get(id)?.title} [${id}] (${pack.events.get(id)?.classification}): ${d.disposition} — ${d.reason || ''}`);
  if (devs.length) required.push('DEVIATIONS (original outcomes superseded by actual play; do not restore them):\n' + devs.join('\n'));

  // Dynamic per-turn sections (clock, frames, history, checkpoint-stamped entity state, turn-scoped directives)
  const clockSection = `CLOCK & SCENE: committed story time ${formatStoryTime(index.state.clock, inp.origin)}. ${inp.sceneLabel}`;
  required.push(clockSection);
  if (inp.leap && !inp.review) required.push(inp.leap);
  required.push(historySection);
  // Entity state (kept immediately after ACTUAL HISTORY for consumers slicing between the two headers)
  const ents = [...retrieval.entities.keys()].filter((id) => index.entityExists(id));
  const views = ents.map((id) => index.entityState(id, { tick: checkpointTick }));
  const listed = new Set(occIds.map((id) => index.state.occurrences.get(id)!.recordId));
  // Rules that hold for every entity are stated once in the header ("no other change", "not listed =
  // UNKNOWN") and entities with nothing established share one line. The compact form also leaves out
  // the support note behind each fact.
  const bare = views.filter((v) => !v.facts.length && !v.uncertain.length && !v.parents.length);
  const states = views.filter((v) => !bare.includes(v)).map((v) => stateLine(v, compact, listed));
  if (bare.length) states.push(`- no established facts: ${bare.map((v) => `${v.name} [${v.entityId}]`).join(', ')}`);
  required.push(`ENTITY / SCENE STATE at checkpoint ${cpLabel} (applies to every depicted entity, including incidental route stops; no other supported change through ${cpLabel}; a property not listed for an entity is UNKNOWN — not established, do not assume normality):\n` + (states.length ? states.join('\n') : '- (no referenced entities)'));
  if (inp.minds && !inp.review) required.push(inp.minds);
  if (inp.combat) required.push(inp.combat);
  if (inp.states) required.push(inp.states);
  if (inp.companions && !inp.review) required.push(inp.companions);
  // Explicit canon statuses for referenced canonical events (non-occurrence distinctions)
  const canon = [...retrieval.canonEvents].map((id) => index.canonStatus(id, checkpointTick)).filter(Boolean) as CanonStatusView[];
  if (canon.length) required.push('REFERENCED CANON EVENTS — status in THIS branch (pending/future/omitted are NOT accomplished):\n' + canon.map(canonLine).join('\n'));
  // Canon events starting shortly: the reply's own end time is only decided after it is written, so the GM
  // is told what begins if its story time gets there (not a reason to steer toward them).
  // A time jump the player asked for ("睡到明天早上") reaches further: everything starting before its target.
  const jump = Math.max(0, (inp.timeJumpTo ?? checkpointTick) - checkpointTick);
  const starting = upcomingRoute(pack, index.state, checkpointTick, Math.max(START_SOON_MINUTES, jump), jump > START_SOON_MINUTES ? 10 : 6);
  if (starting.length && !inp.review) {
    const head = jump > START_SOON_MINUTES
      ? `CANON EVENTS ABOUT TO START — the player's message jumps story time to ${formatTick(inp.timeJumpTo!, inp.origin)}; these start before then (NOT happened yet). Each begins at its time during the jump — the world does not wait: reflect the ones the player character would witness, be woken or interrupted by, or plausibly hear about; the others happen out of sight and you do not mention them. Keep the jump the player asked for: do not cut it short or stretch it to reach or avoid an event; how far their original routes bind depends on their class (rule below)`
      : `CANON EVENTS ABOUT TO START (within ${START_SOON_MINUTES / 60} hours of story time; NOT happened yet). If the story time of your reply reaches an event's start, it begins then — the world does not wait: show its start where the player character is present or would plausibly notice; otherwise it begins out of sight and you do not mention it. Do not speed up or slow down time to reach or avoid it; how far its original route binds depends on its class (rule below)`;
    required.push(`${head}:\n` + starting.map((u) => `- ${u.event.title} [${u.event.id}] (${u.event.classification}) ${startsText({ ...u, exact: exactOf(pack, u.event.id) }, inp.origin)}${afterNote(pack, index.state, u.event.id)}${eventFrameTag(pack, u.event.id, u.lo)}${exactOf(pack, u.event.id) ? ` (in ${minutesAway(u.lo - checkpointTick)})` : ''}: ${causeOf(u.event)}${castLine(u.event, index, checkpointTick, inp.origin)}`).join('\n'));
  }
  // Canon events the story has started but not finished: always shown, whether or not the latest messages name them.
  const underWay = underWayEvents(index, checkpointTick);
  if (underWay.length) required.push('CANON EVENTS UNDER WAY in this branch (started in the story, result NOT settled yet; continue from where they stand; how far the original route binds depends on the class — rule below):\n' + underWay.map((u) => `- ${u.title} [${u.id}] (${u.cls}; window ${formatTick(u.lo, inp.origin)} – ${formatTick(u.hi, inp.origin)}${eventFrameTag(pack, u.id, checkpointTick)}): so far — ${u.beats.join(' → ')}. ${routeLabel(u.cls)}:${routeText(index.pack.events.get(u.id), u.summary, presentAt(index, u.id, checkpointTick), /^zh/i.test(index.pack.pack.language))}${whyLine(index.pack.events.get(u.id), index)}${castLine(index.pack.events.get(u.id), index, checkpointTick, inp.origin)}`).join('\n'));
  // Hard obligations
  const hard = pendingHard(pack, index.state);
  const horizonEnd = checkpointTick + inp.horizon;
  const dueSoon = hard.filter((h) => h.lo <= horizonEnd);
  const later = hard.filter((h) => h.lo > horizonEnd);
  const hardLines = dueSoon.map((h) => `- [${h.event.id}] ${formatTick(h.lo, inp.origin)}${h.hi !== h.lo ? ' – ' + formatTick(h.hi, inp.origin) : ''}${exactOf(pack, h.event.id) ? '' : ' (some time in this span; its exact time is not known)'}${afterNote(pack, index.state, h.event.id)}${eventFrameTag(pack, h.event.id, h.lo)}: ${h.event.required_description} REQUIRED OUTCOMES: ${h.event.outcomes.map((o) => `${o.entity_id}.${o.predicate}=${JSON.stringify(o.value)}`).join(', ')}${h.hi <= checkpointTick ? ' **DUE NOW**' : ''}${castLine(h.event, index, checkpointTick, inp.origin)}`);
  if (!inp.review) required.push('FUTURE OBLIGATIONS (HARD; fixed content/outcome/time; route may change):\n' + (hardLines.length ? hardLines.join('\n') : '- none within the current horizon') + (later.length ? `\n- later HARD obligations exist (${later.length}); do not contradict them.` : ''));
  if (inp.forced) required.push('MODE: FORCED CONVERGENCE authorized by the controller — extraordinary world intervention may be depicted as a new event. It cannot erase history or choose the player\'s actions.');
  // Plan
  if (inp.plan) {
    const ready = inp.plan.steps.filter((s) => s.status === 'ready' || s.status === 'proposed').slice(0, 6);
    if (ready.length) required.push('PROPOSED ACTIONS (intentions, NOT accomplished; NPCs know only what they plausibly know; if the user\'s message skips past a window, that action happened off-screen during the skip):\n' + ready.map((s) => `- [${s.step_id}] ${formatTick(s.earliest)}–${formatTick(s.latest)} ${s.actors.map((a) => index.entityName(a)).join(', ')}: ${s.action} (${s.means}; ${s.visibility})`).join('\n'));
  }
  if (inp.stagedNotes.length) required.push('STAGED THIS OPERATION (validated but uncommitted):\n' + inp.stagedNotes.map((s) => '- ' + s).join('\n'));
  // Knowledge boundaries & epistemic source channels
  const occObjs = occIds.map((id) => index.state.occurrences.get(id)!);
  const restricted = occObjs.filter((o) => o.visibility.mode !== 'public');
  const remote = occObjs.filter((o) => o.channel && o.channel !== 'in_person');
  const anon = occObjs.filter((o) => o.anonymous);
  const unverified = occObjs.filter((o) => o.unverified);
  // Each record above already carries its visibility, knowers and source_channel: state the rules once.
  if (restricted.length || remote.length || anon.length || unverified.length) {
    const notes: string[] = [];
    if (restricted.length) notes.push(`${restricted.length} record(s) above are not public and are known only to the knowers listed with them (none listed: no established knowledge holder). Physical consequences remain visible; do not disclose the hidden cause to the player or other NPCs${inp.perception?.player && READ(index, inp.perception.player).nature?.version.perceives?.kinds.length ? ' — except as a power that perceives reaches it (HOW THEY ARE)' : ''}.`);
    if (remote.length) notes.push(`${remote.length} record(s) occurred via remote channels (direct_message / group_channel / public_media): remote correspondents are NOT physically in the room.`);
    if (unverified.length) notes.push(`${unverified.length} record(s) are marked unverified (posts, rumors or secondhand claims): treat them as unconfirmed hearsay, NOT established eyewitness facts.`);
    if (anon.length) notes.push(`${anon.length} record(s) are marked anonymous (including public anonymous posts): keep the sender/poster's real identity concealed — never name or assume their real identity until revealed in play.`);
    required.push(`KNOWLEDGE BOUNDARIES (world truth vs who knows it): ${notes.join(' ')}`);
  }
  if (retrieval.ambiguous.length) required.push('AMBIGUOUS REFERENCES (do not guess; keep ambiguity in narration):\n' + retrieval.ambiguous.map((a) => '- ' + a).join('\n'));
  if (inp.requiredContacts && !inp.review) required.push(inp.requiredContacts);
  if (inp.hostile && !inp.review) required.push(inp.hostile);
  if (inp.privateScene && !inp.review) required.push(inp.privateScene);
  if (inp.reaction && !inp.review) required.push(inp.reaction);
  if (!inp.review) required.push('PLAYER SCOPE (exact current player input; do not add actions/consent/dialogue beyond it):\n' + (inp.playerScope.length ? inp.playerScope.map((s) => '- ' + s).join('\n') : '- (no new player input in this operation)'));
  // Optional
  if (inp.focus?.length) optional.push('PLAYER WANTS TO EXPERIENCE (关注; for these events only this overrides "do not steer"): give the player character natural in-world chances to be present or involved when each one starts — an invitation, a rumor or news that reaches them, an errand or a chance meeting that brings them there, characters who would plausibly involve them. Lead up to it plausibly; do not force its course or result, do not act or decide for the player, and accept a decline:\n' + inp.focus.join('\n'));
  if (inp.opportunities.length) optional.push('PARTICIPATION OPPORTUNITIES (offer in-world only if plausible; never force; a decline is respected):\n' + inp.opportunities.map((s) => '- ' + s).join('\n'));
  let macroFactionSection: string | undefined;
  let macroFactionBody: string | undefined;
  if (!inp.review && !inp.privateScene) {
    const rumorsBlock = worldRumorsSection(inp.worldRumors);
    if (rumorsBlock) optional.push(rumorsBlock);
    const agendasBlock = acquaintanceAgendasSection(inp.acquaintanceAgendas);
    if (agendasBlock) optional.push(agendasBlock);
    if (!inp.leap && inp.macroFactionBrief?.trim()) {
      macroFactionBody = clampMacroBrief(inp.macroFactionBrief);
      macroFactionSection = `${MACRO_FACTION_HEAD}\n${macroFactionBody}`;
      optional.push(macroFactionSection);
    }
  }
  const canonRef = dueSoon.slice(0, 3).map((h) => `- ${h.event.title}: original route — ${h.event.summary}`);
  if (canonRef.length) optional.push('CANON REFERENCE (original routes; reference only, NOT facts):\n' + canonRef.join('\n'));
  const openEvents = pack.timeIndex
    .filter((t) => t.lo <= checkpointTick && t.hi > checkpointTick && !index.state.dispositions.has(t.id) && pack.events.get(t.id)?.classification !== 'HARD' && !underWay.some((u) => u.id === t.id)
      // an event whose original preconditions already failed will not happen; do not suggest it
      && triLabel(evalCondition(pack.events.get(t.id)!.canonical_preconditions, index.state, pack, { tick: checkpointTick })) !== 'FALSE')
    .slice(0, 4);
  const open = openEvents.map((t) => { const e = pack.events.get(t.id)!; return `- ${e.title} (${e.classification}; ${formatTick(t.lo, inp.origin)} – ${formatTick(t.hi, inp.origin)}${afterNote(pack, index.state, e.id)}${eventFrameTag(pack, e.id, checkpointTick)}): ${e.summary.length > 160 ? e.summary.slice(0, 157) + '…' : e.summary}${whyLine(e, index)}${castLine(e, index, checkpointTick, inp.origin)}`; });
  const soon = upcomingRoute(pack, index.state, checkpointTick, 24 * 60).filter((u) => !starting.some((x) => x.event.id === u.event.id)).map((u) => `- ${eventTimeText({ ...u, exact: exactOf(pack, u.event.id) }, inp.origin)}${afterNote(pack, index.state, u.event.id)}${eventFrameTag(pack, u.event.id, u.lo)} ${u.event.title}: ${causeOf(u.event)}`);
  if (soon.length) optional.push('WHERE OTHER CHARACTERS STAND (background only; from the original story of the next 24 hours; what these characters currently know, want and are doing — NOT what must happen). Use it only so that characters act on their own knowledge and motives: nobody notices, learns or pursues something earlier than this implies. Do not steer toward these events or foreshadow them (a WORLD REACTION given above is the one way the world may reach the player, and the COMPANIONS section says how the people with the player handle theirs); the player may change them, and actual play wins over this:\n' + soon.join('\n'));
  // An event in its window with a cast says who is there right now: never dropped for budget.
  const openCast = openEvents.some((t) => pack.events.get(t.id)!.cast?.length);
  if (open.length) (openCast && !inp.review ? required : optional).push('CANON EVENTS WITHIN THEIR WINDOW (not happened yet in this branch; if the story does not reach them they are settled offscreen when the window ends; NOT facts; how far the original route binds depends on the class — rule below):\n' + open.join('\n'));
  // The class rule, stated once, whenever a SOFT or FREE event is shown above.
  if (!inp.review && (underWay.length || starting.some((u) => u.event.classification !== 'HARD') || open.length)) required.push(CLASS_RULE);
  // The cast rule is stated once, whenever an event shown above (starting, under way, HARD, in its window) has a cast.
  const castShown = openCast || starting.some((u) => u.event.cast?.length) || underWay.some((u) => pack.events.get(u.id)?.cast?.length) || dueSoon.some((h) => h.event.cast?.length);
  if (castShown && !inp.review) {
    // For events under way the player is in: who is objectively present now (foreground first) and who comes next.
    const presentSet = new Set(inp.present || []);
    const scopeText = inp.playerScope.join(' ');
    const scopeNamed = new Set(scopeText ? index.scanEntities(scopeText).map((m) => m.id) : []);
    const focusRank = (id: Id) => (presentSet.has(id) && scopeNamed.has(id) ? 0 : presentSet.has(id) || scopeNamed.has(id) ? 1 : 2);
    const due = underWay.flatMap((u) => {
      const cast = pack.events.get(u.id)?.cast || [];
      const isHere = (c: (typeof cast)[number]) => toTick(c.at) <= checkpointTick || (arrivedInPlay(index, u.id, c.entity_id) ?? Infinity) <= checkpointTick;
      const here = cast.filter(isHere).sort((a, b) => focusRank(a.entity_id) - focusRank(b.entity_id)).map((c) => index.entityName(c.entity_id));
      const next = cast.filter((c) => !isHere(c)).sort((a, b) => toTick(a.at) - toTick(b.at)).map((c) => `${index.entityName(c.entity_id)} at ${formatTick(toTick(c.at), inp.origin)}`);
      return here.length || next.length ? [`- ${u.title}: present now — ${here.join(', ') || 'nobody listed'}${next.length ? `; still to come — ${next.join(', ')}` : ''}. Objective presence only: keep the active spotlight to 2–4 characters directly engaged with the player (or whose immediate role intersects them); let other present cast remain naturally in the background ensemble rather than crowding everyone into dialogue at once.`] : [];
    });
    required.push(CAST_RULE + (due.length ? '\nAT THE EVENT UNDER WAY:\n' + due.join('\n') : ''));
  }

  // Time frames: dynamically inserted right after CLOCK & SCENE (before ACTUAL HISTORY).
  const frames = framesSection(pack, index.state, checkpointTick, inp.origin, [...starting.map((u) => u.event.id), ...underWay.map((u) => u.id), ...dueSoon.map((h) => h.event.id), ...openEvents.map((t) => t.id), ...canon.map((c) => c.packEventId)]);
  const clockIdx = required.indexOf(clockSection);
  if (frames && clockIdx >= 0) required.splice(clockIdx + 1, 0, frames);
  if (inp.review && inp.verifiedAssets) required.push(inp.verifiedAssets);
  if (inp.review && inp.livingWorldBackground) {
    const lwBg = livingWorldReviewSection(inp.livingWorldBackground);
    if (lwBg) required.push(lwBg);
  }
  if (inp.review && inp.macroFactionReviewBrief?.trim()) {
    required.push(`${MACRO_FACTION_REVIEW_HEAD}\n${clampMacroBrief(inp.macroFactionReviewBrief)}`);
  }
  optional.unshift(...sandboxHints(inp));
  if (inp.review) optional.length = 0;
  const reqText = required.join('\n\n');
  let text = reqText;
  let truncated = false;
  let includedMacroFactionBrief: string | undefined;
  for (const o of optional) {
    if (text.length + (projected?.saved??0) + o.length + 2 <= inp.budgetChars) {
      text += '\n\n' + o;
      if (macroFactionSection && o === macroFactionSection) includedMacroFactionBrief = macroFactionBody;
    } else truncated = true;
  }
  if (reqText.length > inp.budgetChars) {
    if (!compact) return buildPacket(inp, true);
    const need = Math.ceil((reqText.length + 2000) / 10000) * 10000;
    throw new EngineError('capacity', `Required Canon Engine context (${reqText.length} chars: ${hist.length} history records, ${states.length} entity states) exceeds the configured budget (${inp.budgetChars}). Matched history and scene constraints are never silently dropped; raise budgetChars in Canon Engine advanced settings (高级设置) to at least ${need}.`);
  }
  const facts = [hist.join('\n'), states.join('\n')].filter(Boolean).join('\n');
  const optionalSize=text.length-reqText.length;
  if(projected)inp.historyPlan!.report({review:!!inp.review,before:text.length+projected.saved,after:text.length,
    folded:projected.folded,total:hist.length,linked:projected.linked,dedup:projected.dedup});
  return {
    text,
    facts,
    hash: sha256(text),
    required: text.length-optionalSize,
    optional: optionalSize,
    truncatedOptional: truncated,
    ...(includedMacroFactionBrief ? { includedMacroFactionBrief } : {}),
  };
}
