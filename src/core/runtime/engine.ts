import { orderCue, orderProgress, stepKey, validateOrder, fixedDate, type OrderStep } from './original-order';
import { checkEventGuards, effectiveEdges, unavailableStatusReason } from './story-edges';
import { sideLineCues, sideLineStates } from './side-lines';
import { unlocked, type Gate } from './unlock';
import { drivesStory } from './story-class';
import { previewOverviewEdit, verifyOverviewEdit, type OverviewEdit, type OverviewEditPreview } from './overview-edit';
import { readAlignmentMarks, writeAlignmentMark, type AlignmentChange } from './alignment-marks';
import { prepareReview, type ReviewConnection } from './alignment-run';
import { alignmentReminder } from './alignment-impacts';
import type { OverviewData } from '../ui/overview-model';
import { applyPrompt, analysisPrompt, narrativePrompt } from './prompt-policy';
// Canon Engine controller: binding, reconciliation, one foreground operation (stage -> validate ->
// commit), journal recovery, backup. Host-independent (see host.ts).
import { identityCandidates, playerIdentityId, playerIdentitySource, projectPlayerIdentity } from './player-identity';
import { canonicalEntityId, canonicalEntityMap, projectCanonicalEntities, resolveUpdatedPlayerIdentity, unprojectedState } from './canonical-entities';
import { ledgerContext } from './card-bridge';
import { loreFor, type LoreBackground, type LoreEntry } from './lore';
import type { Persona } from './host';
import { latestPanel, recordPanelRelations, relationshipMap, type RelationshipScope } from './relationship-map';
import type { AddressForm, Condition, FactDelta, FactValue, Id, IdentityLinkChange, IdentityLinkMode, IdentityLinkSecrecy, LedgerRecord, MindProfile, NameBinding, NatureVersion, Occurrence, PackPredicate, StoryTime, Until } from '../domain/types';
import { NAMED_KINDS, bindingFrom, describes } from '../domain/names';
import { loadPinnedPack, validatePack, validatePackText, type LoadedPack, type LintIssue } from '../domain/pack';
import { normalizeName, valuesEqual } from '../domain/pack';
import { renderSummary, type EventSummary } from '../domain/summary';
import { cleanViews } from '../domain/address';
import { buildBootstrap, causeOf, eventsOfNow, isDue, pendingHard, forcedCompletion, linkedCompletion, focusedLive } from '../domain/schedule';
import { loreOverrideMap, overlayPack, searchTerms, termsFor, textHash, worldBatches, worldItems, worldResults, type WorldAddition, type WorldChange, type WorldCheckOut, type WorldOverride, type WorldSettings } from './worldset';
import { effectTarget, effectToDelta } from '../domain/delta';
import { WorldIndex } from '../domain/world-query';
import { aspectReader } from '../domain/aspects';
import { agoLabel, eventTimeText, formatTick, formatStoryTime, fromTick, occurrenceTime, parseDateLabel, parseOriginLabel, toTick } from '../domain/time';
import { EngineError, hashObject, newId, quoteInText, sceneRoot, sha256, uniq, deepClone } from '../domain/util';
import type { WorldState } from '../domain/reducer';
import { evalCondition, factAt, reduce as reduceRecords } from '../domain/reducer';
import type { HostPort } from './host';
import { checkProposal, copilotSystem, correctionRecord, COPILOT_GUIDE_EN, COPILOT_GUIDE_ZH, type CopilotOut, type CorrectionLine } from '../copilot';
import { callStructured, taskDefaults, taskMessages, type ChatMsg, type TaskName } from './model';
import { TurnLog, turnLog, redactDiagnostic } from './diagnostics';
import { askEnds, needsUntil, readUntil, withUntil, type EndAsk } from './ends';
import { checkLeapPlan, leapBatches, leapChapters, mergeLeapPlans, leapEventInput, leapEvents, leapNotes, leapProblem, leapRecord, leapSection, leapText, parseLeap, suggestNextDock, LEAP_VOICE, type CheckedLeapPlan, type LeapPlanOut, type NextDockResult } from './leap';
import { CONTINUE_INSTRUCTION, EVAL_ORDER_NOTE, EVAL_SIDE_NOTE, EVAL_FRAMES_NOTE, EVAL_GROUPS_NOTE, EVAL_CHANCE_NOTE, EVAL_LEAP_NOTE, EXTRACT_GROUPS_NOTE, HARD_LAST_RESORT_INSTRUCTION, PROMPTS, REPAIR_INSTRUCTION, replyLengthNote } from './prompts';
import { baseKey, earliestChange, fingerprintPrefix, interpretationsFor, replay, sameBasis, scopeOf, stateHash, type ReplayResult } from './replay';
import { buildPacket, DELIBERATION_TEXT, MIND_FIELDS, MIND_PLAN_MAX, mindsSection, relationSectionPairKeys, relationSectionPeople, retrieve, sceneFrameOf, type AcquaintanceAgendaNote, type ClaimInput, type LivingWorldReviewBg, type MindOut, type RefInput, type Retrieval, type WorldRumorNote } from './context';
import { buildFactionOverview, buildMacroFactionBrief, type FactionOverview } from './community-graph';
import { MAIN_FRAME, conversionText, frameName, localTime } from '../domain/frames';
import { matchScope, namingRecord, runGate, toStoryTime, type EvalOutput, type GateInput, type GateResult } from './gate';
import { checkTimeEvidence, evidenceLine, settleSceneEnd } from './scenetime';
import { adjudicateInterval, concludeFromPlay, rejudgeWithAfterStory } from './adjudicator';
import { settleRelations } from './relate';
import { NSFW_SECTION } from '../nsfw';
import { dangerSources, grudgesForReview, grudgesNow, hostileDue, hostileSection, hostilityPanelRecord, hostilityView, type DangerLevel, type HostileDue, type HostilityChange, type HostilityViewData } from '../hostility';
import { DEFAULT_COMBAT, combatBeforeReply, combatReview, combatView, fightFromMessage, fightNow, fightNowInput, identifyInFight, judgeFight, panelRecord, rulingForReview, rulingRecord, statesSection, type CombatChange, type CombatViewData, type FightOut, type Ruling } from '../combat';
import { assessImpact, diagnoseForced, impactCandidates, planScope, preconditionSignature, refreshPlan, runPlanning } from './planner';
import type { ManualRecord, PackRef } from './types';
import type { Banner, Binding, CampaignData, OriginalOrder, CoverageManifest, Fences, IntegrationCache, Interpretation, Opportunity, OpType, PlanRevision, PlayerProfile, ProfileRevision, RecordDraft, SourceEntry } from './types';
import { answeredBy, contactDecision, playLinks, playedProfile, playerOrgs, nameIn, isIn, companionEvents, companionDue, companionSection, dueRequired, liveSuggestions, requiredSection, withRequired, foreknowKey, groupNames, recognitionGroups, presentGroups, recognitionSection, aboutUnderWay, underWayEvents, quietDay, jobLapsed, opportunityBy, buildProfile, applyPersonaAbilities, personaSettingMenu, type PersonaAbilitiesOut, candidateInput, checkOpportunities, decisionsSection, engagementRecord, engagementView, integrationCandidates, isBinding, resolveTopicKey, scopeKey, integrationKey, personaHash, memberships, playerContext, samePersona, playerContextHash, presenceSection, profileAt, seedRecord, selectOpportunity, unanswered, worldReactionSection, type BindingReason, type IntegrateOut, type ProfileOut, type TopicBlockView, type TopicStatus } from './integration';
import { sharedDecisionRules } from './integration';
import { DEFAULT_PLAYER_VOICE, playerVoice, voiceAllows, voiceInput, voiceTurnNote, type PlayerVoice } from './voice';
import { DEFAULT_NARRATIVE_PACING, normalizePacing, pacingTurnNote, untimedAdvanceMax, voiceAllowsForPacing, type NarrativePacing } from './pacing';
import {
  AGENDA_ACTIVE_MAX,
  DEFAULT_LIVING_WORLD_MODE,
  DORMANT_CATCHUP_MAX,
  PULSE_ACTIVE_MAX,
  PULSE_ACTIVE_MIN,
  basisHashForAnchor,
  computePlayerAccess,
  dormantCatchupCacheKey,
  emptyLivingWorldPrefs,
  emptyLivingWorldState,
  evaluateCircleAccess,
  filterLivingWorldOutput,
  isValidPublicOpen,
  mindClusterKey,
  normalizeLivingWorldMode,
  projectLivingWorldView,
  pruneLivingWorldForBranch,
  reduceLivingWorld,
  selectActiveAcquaintances,
  selectDormantCatchupTargets,
  selectLivingWorldDockBeats,
  selectSceneAgendasForContext,
  selectVisibleRumorsForContext,
  shouldTriggerLivingWorldTick,
  type ContextSceneAgenda,
  type LivingWorldAcquaintance,
  type LivingWorldAnchor,
  type LivingWorldBatch,
  type LivingWorldCacheEntry,
  type LivingWorldDockBeat,
  type LivingWorldMode,
  type LivingWorldPrefs,
  type LivingWorldState,
  type LivingWorldView,
  type PersonalAgenda,
  type PlayerAccess,
  type RawLivingWorldOutput,
  type ReducedLivingWorld,
} from './living-world';
import { ENGINE_RELEASE, STORAGE_VERSION } from './types';
import type { VectorLivingWorldSource } from './vector-whitelist';
import { hasSensitiveCredentialInBaseline, sanitizeWorldbookBaseline, type WorldbookBaseline } from './world-baseline';
import { oocNote, splitOoc } from './ooc';
import { memoKey, PackMemo } from './memo';
import { membershipView, namesView, natureView, playerVisible, relationsView, type MembershipView, type NamesViewData, type NatureViewData, type RelationsViewData } from './views';

const WORLD_PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
function normalizeCampaignWorldProfileId(id: string | undefined | null): string | undefined {
  if (typeof id !== 'string') return undefined;
  const trimmed = id.trim().toLowerCase();
  if (!trimmed || trimmed === 'default') return undefined;
  if (!WORLD_PROFILE_ID_RE.test(trimmed) || hasSensitiveCredentialInBaseline(trimmed)) return undefined;
  return trimmed;
}

/** A Persona read before this release lacks what the profile has since (1.47.0: the player character's abilities,
 *  in the same aspects as anyone's; 1.48.0: a power with its uses): the 身份 page offers to read it again. */
const PROFILE_READ_SINCE = '1.48.0';
const olderRelease = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };

// what the planner of people's moves reads of them: 常态 and 思考方式 (for cluster inheritance in planMinds)
const READ_PEOPLE = aspectReader(['nature', 'mind'] as const);
// what the 身份 page shows of the player character as a person of the world: 常态, abilities, links into the setting
const READ_PLAYER = aspectReader(['nature', 'abilities', 'setting'] as const);

/** Group mind-planning candidates by mind-cluster BEFORE slicing to MIND_PLAN_MAX (1 slot per cluster, skip player cluster,
 *  pick best active representative, and inherit MindProfile across the cluster when the representative lacks one). */
export function selectMindPlanTargets(
  index: WorldIndex,
  retrieval: Retrieval,
  named: ReadonlySet<Id>,
): { id: Id; mind: MindProfile; cluster: Id[] }[] {
  const inScene = (id: Id) => !!retrieval.entities.get(id)?.has('scene');
  const activeCandidates = uniq([
    ...[...retrieval.entities.entries()]
      .filter(([id, tags]) => (tags.has('scene') || named.has(id)) && index.entityKind(id) === 'person')
      .map(([id]) => id),
    ...[...named].filter((id) => index.entityExists(id) && index.entityKind(id) === 'person'),
  ]);
  const delibRank = (m: MindProfile | null | undefined) => (m?.deliberation === 'habitual' ? 2 : m?.deliberation === 'situational' ? 1 : 0);
  const playerCluster = new Set<Id>(index.playerId ? index.mindClusterOf(index.playerId) : []);

  const clusters = new Map<string, { members: Id[]; active: Id[] }>();
  for (const id of activeCandidates) {
    const cluster = index.mindClusterOf(id);
    if (index.playerId && (cluster.includes(index.playerId) || cluster.some((m) => playerCluster.has(m)))) continue;
    const key = cluster.join('|');
    const entry = clusters.get(key) || { members: cluster, active: [] };
    if (!entry.active.includes(id)) entry.active.push(id);
    clusters.set(key, entry);
  }

  const selected: { id: Id; mind: MindProfile; cluster: Id[]; namedHit: boolean }[] = [];
  for (const { members, active } of clusters.values()) {
    const repScore = (id: Id) => {
      const sc = inScene(id) ? 1 : 0;
      const nm = named.has(id) ? 1 : 0;
      const mr = delibRank(READ_PEOPLE(index, id).mind);
      return (sc && nm ? 30 : sc ? 20 : nm ? 10 : 0) + mr;
    };
    const repId = [...active].sort((a, b) => repScore(b) - repScore(a) || a.localeCompare(b))[0];
    if (!repId) continue;
    let mind = READ_PEOPLE(index, repId).mind;
    if (!mind) {
      const donors = members
        .map((m) => ({ m, mind: READ_PEOPLE(index, m).mind }))
        .filter((x): x is { m: Id; mind: MindProfile } => !!x.mind)
        .sort((a, b) => delibRank(b.mind) - delibRank(a.mind) || a.m.localeCompare(b.m));
      mind = donors[0]?.mind;
    }
    if (!mind || mind.deliberation === 'rarely') continue;
    const namedHit = active.some((id) => named.has(id));
    selected.push({ id: repId, mind, cluster: members, namedHit });
  }

  return selected
    .sort((a, b) => Number(b.namedHit) - Number(a.namedHit) || Number(b.mind.deliberation === 'habitual') - Number(a.mind.deliberation === 'habitual'))
    .slice(0, MIND_PLAN_MAX)
    .map(({ id, mind, cluster }) => ({ id, mind, cluster }));
}

export interface EngineSettings {
  /** Copilot: the player's own instructions for it ('' = the default text). */
  copilotPrompt: string;
  maxOrdinaryPlanner: number;
  forcedPlannerAttempt: boolean;
  maxRepairs: number;
  taskTimeoutMs: number;
  draftTimeoutMs: number;
  budgetChars: number;
  horizonMinutes: number;
  readyWindowMinutes: number;
  opportunityWindowMinutes: number;
  /** How long to wait for a busy scene tracker. */
  trackerWaitMs: number;
  /** Take the scene tracker's story time as the start of each new reply when the host has one and it is fresh. */
  followTrackerTime: boolean;
  debug: boolean;
  /** Optional reply-length target for story drafts and repairs, e.g. "正文约800~1200字"; '' = none. */
  replyLength: string;
  /** Scene grouping: beats of the same ongoing scene continue one 本局事件 box instead of each making a new one. */
  sceneGrouping: boolean;
  /** On a day with no canon event left, the world offers a small job that fits the player's background. */
  quietDayJobs: boolean;
  /** 主动敌对: the setting's own dangers reach the player where and when the pack has them (grudges come regardless). */
  dangers: boolean;
  /** How often a danger comes (low halves the pack's chance, high doubles it). */
  dangerLevel: DangerLevel;
  /** What the GM may write for the player character (dialogue, reactions, small actions...; see voice.ts). */
  playerVoice: PlayerVoice;
  /** 允许 NPC 用能力读到我的秘密: a power that perceives (a mind reader) reaches the player character's secrets. */
  secretsReadable: boolean;
  /** 角色盘算: before each reply, the people in the scene who think before they act get their moves planned in a
   *  call of their own (their 思考方式 from the pack). */
  mindPlans: boolean;
  /** Marks out-of-character parts of the player's message ("(OOC: if A, then B)"); '' = no OOC parsing. */
  oocKeyword: string;
  /** 战斗分析: how far from the fighters the combat graph is walked (links), up to which distance a node is given
   *  whole (further ones as their gist), and how many characters of it at most. */
  combatMaxDepth: number;
  combatFullDepth: number;
  combatBudgetChars: number;
  /** Lookahead window for ordered original-line progression (0 = strict single pointer). */
  orderLookahead?: number;
  /** Lookahead window for AI alignment candidates beyond the current frontier (0 = none). */
  alignmentLookahead?: number;
  /** Default director narrative pacing tier for new chats ('slow' | 'episodic' | 'chapter'). */
  narrativePacing: NarrativePacing;
  /** Default Living World offscreen evolution mode for new chats ('auto' | 'manual' | 'off'). */
  livingWorldMode: LivingWorldMode;
  /** M21: inject compact <=320-char blind-safe macro faction brief into GM context on cross-faction/conflict scenes (default true). */
  factionBriefContext?: boolean;
}

/** Enriched Living World view returned by `CanonEngine.livingWorldView()`. */
export interface EngineLivingWorldView extends LivingWorldView {
  nsfwMode: boolean;
  busy: boolean;
  nowTick: number;
  originDate: { y: number; m: number; d: number } | null;
}

/** Output budget for analysis of a text: structured output grows with the analyzed text (~3 tokens per CJK character). */
const outputBudget = (text: string) => Math.min(16384, Math.max(4096, 2048 + String(text || '').length * 4));

/** The people of the story's events under way now or starting within three hours (not yet over), nearest first: who
 *  may be about here (live: the silver-haired nun on the rooftops an hour before 「茵蒂克丝坠落阳台」 was nobody, as
 *  茵蒂克丝 was in nothing the message or the story so far had named). */
export function peopleOfNow(index: WorldIndex, tick = index.state.clock.lo): Id[] {
  const L = index.pack;
  return uniq(eventsOfNow(L, index.state, tick).flatMap((id) => L.events.get(id)!.entity_ids.filter((x) => L.entities.get(x)?.kind === 'person')));
}

/** Whether a reading's reference with one candidate says whom its words mean (称呼): words that describe them or are
 *  another name of theirs (mode indirect or alias) — not a pronoun, and not words the reading called "direct" that are
 *  no name of theirs (live: 「公园的自动贩卖机」, the machine in the park, was the park "directly", and the next message's
 *  「机器」 the park too) — of the kind the reading says they are (a person, a place, an object, an organization). */
export function bindable(index: WorldIndex, mode: string | undefined, kind: string | undefined, words: string, id: Id): boolean {
  if (mode !== 'indirect' && mode !== 'alias') return false;
  if (index.isNameOf(words, id) || (mode === 'indirect' && !describes(words))) return false;
  // (words that are something else — an ability, "光之实体" — are not a person, place, object or organization: live, the
  // player's own power was written down as the player character)
  const k = index.entityKind(id), four = ['person', 'place', 'object', 'organization'];
  return !kind || (four.includes(kind) ? k === kind : !four.includes(k));
}

/** An id the model gave: as it is when it is one; else, read as a name ("index-librorum-prohibitorum"), the one entity
 *  it names; else none. */
export function candidateId(index: WorldIndex, x: string): Id | null {
  if (index.entityExists(x) || index.pack.events.has(x) || index.state.occurrences.has(x)) return x;
  return index.whoOne(x.replace(/[-_.]+/g, ' ').trim());
}

const TASK_LABEL: Record<string, string> = { extract_user: 'reading the player message', discover: 'finding references', evaluate: 'checking consistency', plan: 'planning', adjudicate: 'offscreen events', impact: 'impact check', profile: 'reading the Persona', integrate: 'how the world reacts to the player', foreknow: 'what the people with you have planned', leap: 'planning the time leap', world_check: 'checking the lorebook against this game', mind: 'what the people here think and plan', relate: 'how the relations change', combat: 'judging the fight', combat_fill: 'what the fighters are', combat_who: 'who the fighters are', persona_abilities: 'reading what your character can do', world_changes: 'reading this game world changes', world_confirm: 'a second look at a rewrite of this game world', living_world: '活世界演化' };

/** Length and provider stats of the published reply, shown after the turn timings. */
export interface ReplyStats { chars: number; finish?: string; outputTokens?: number; reasoningTokens?: number; maxTokens?: number }
/** Characters as a reader counts them: everything except whitespace. */
/** $0.0352 / $1.24: four decimals below 10 cents, so a cheap turn does not read as $0.00. */
export const formatUsd = (v: number) => `$${v < 0.1 ? v.toFixed(4) : v < 10 ? v.toFixed(3) : v.toFixed(2)}`;
export const replyChars = (text: string) => String(text || '').replace(/\s+/g, '').length;
/** Reason tag for user-triggered per-chat silent lorebook mutes (preserved across recheckWorld). */
export const LOCAL_LORE_MUTE_REASON = '本局世界书批量屏蔽';

export const DEFAULT_SETTINGS: Required<EngineSettings> = {
  copilotPrompt: '',
  maxOrdinaryPlanner: 2,
  forcedPlannerAttempt: true,
  maxRepairs: 2,
  taskTimeoutMs: 300000,
  draftTimeoutMs: 300000,
  budgetChars: 60000,
  horizonMinutes: 3 * 1440,
  readyWindowMinutes: 1440,
  opportunityWindowMinutes: 720,
  trackerWaitMs: 60000,
  followTrackerTime: true,
  debug: false,
  replyLength: '',
  sceneGrouping: false,
  quietDayJobs: true,
  dangers: true,
  dangerLevel: 'medium',
  playerVoice: { ...DEFAULT_PLAYER_VOICE },
  secretsReadable: true,
  mindPlans: true,
  oocKeyword: 'OOC',
  combatMaxDepth: 3,
  combatFullDepth: 2,
  combatBudgetChars: 9000,
  orderLookahead: 2,
  alignmentLookahead: 2,
  narrativePacing: DEFAULT_NARRATIVE_PACING,
  livingWorldMode: DEFAULT_LIVING_WORLD_MODE,
  factionBriefContext: true,
};

/** Standard state predicates overlaid in memory for eventless/original-line packs without altering packHash. */
const CORE_PREDICATES: readonly PackPredicate[] = [
  { id: 'alive', description: 'Whether a character is alive.', value_type: 'boolean' },
  { id: 'status', description: 'Current availability or physical status of the entity.', value_type: 'string' },
  { id: 'condition', description: 'Current notable condition affecting the entity.', value_type: 'string' },
  { id: 'location', description: 'Current location of the entity.', value_type: 'string' },
  { id: 'holder', description: 'Entity currently holding or carrying this object.', value_type: 'entity_ref' },
  { id: 'members', description: 'Entities currently belonging to this organization or group.', value_type: 'entity_set' },
  { id: 'leader', description: 'Entity currently leading this organization or group.', value_type: 'entity_ref' },
];

export type OpPhase = 'idle' | 'reconciling' | 'planning' | 'generating' | 'validating' | 'committing' | 'awaiting' | 'error' | 'conflict' | 'disabled';

export interface StatusInfo {
  phase: OpPhase;
  message: string;
  errorKind?: string;
  canRetry: boolean;
  canCancel: boolean;
}


/** A time jump longer than this is not used to announce canon events (a typo or a misread date). */
const MAX_TIME_JUMP_MINUTES = 7 * 1440;

export interface ExtractUserOut {
  statements: {
    kind: string; quote: string; summary: string; entities?: string[]; facts?: { entity_id: string; predicate: string; value: never; until?: unknown }[]; event_id?: string | null; time?: { day: number; minute: number } | null; ambiguous?: boolean;
    stance?: string | null; scope_kind?: string | null; scope_ref?: string | null; scope_label?: string | null; until?: { day: number; minute: number } | null;
  }[];
  references: { phrase: string; quote: string; kind: 'entity' | 'event'; mode?: string; ref_kind?: string; candidates?: string[] }[];
  scene_entities?: string[];
  fight?: FightOut | null;
  scene_groups?: string[] | null;
}

interface DiscoverOut {
  references: { id: string; quote: string; phrase: string; ref_kind: string; mode?: string; assertion: string; temporal: string; candidate_ids?: string[] }[];
  claims: { id: string; quote: string; kind: string; entity_phrases?: string[]; assertion: string; expected?: { entity_id: string; predicate: string; value: unknown } | null }[];
}

export interface OperationTrace {
  operationId: string;
  op: OpType;
  /** draft/warnings: only in debug mode (in memory, never saved with the chat). */
  attempts: { candidateHash: string; violations: string[]; coverageGaps: string[]; manifestId: string; draft?: string; warnings?: string[] }[];
  prompts: { kind: string; text: string }[];
  outcome: 'committed' | 'failed' | 'cancelled' | 'stale';
  error?: string;
}

const MAX_MANIFESTS = 40;

/** Resent model outputs vs. small automatic fixes (a field set to empty and the rest kept, no extra call).
 *  Fixes are grouped by kind with a count, so a turn with many similar fixes stays readable. */
export function splitRejects(all: string[]): { rejects: string[]; fixes: string[] } {
  const fixes = new Map<string, number>();
  const sample = new Map<string, string>();
  const rejects: string[] = [];
  for (const r of all) {
    const m = r.match(/^(\w+): kept after a fix: (.*)$/s);
    // a dropped item loses something the reply said: keep it with the real problems
    if (!m || /^dropped/.test(m[2])) { rejects.push(r); continue; }
    const k = `${m[1]}: ${m[2].replace(/\/\d+\//g, '/#/').replace(/: [{["].*$/s, '').slice(0, 140)}`;
    fixes.set(k, (fixes.get(k) || 0) + 1);
    // one example of the value that was replaced
    const v = m[2].match(/\): ([{["].*)$/s);
    if (v && !sample.has(k)) sample.set(k, v[1].slice(0, 120));
  }
  return { rejects: rejects.slice(-6).map(r => r.slice(0, 220)), fixes: [...fixes].map(([k, n]) => `${n > 1 ? `${k} ×${n}` : k}${sample.has(k) ? ` (e.g. ${sample.get(k)})` : ''}`).slice(0, 6) };
}

/** An event closed by the reply that shows beats of it: those beats are part of its result (main story, not after
 *  story), and the result links them by their final ids (the closing was judged from a first review's beats). */
function mergeClosingBeats(reply: RecordDraft[], closing: RecordDraft[], committed: WorldState) {
  for (const r of closing) {
    const e = r.packEventId, occ = r.occurrences?.[0];
    if (!e || !occ) continue;
    const beats = reply.flatMap((x) => x.occurrences || []).filter((o) => o.inProgressOf === e || o.afterOf === e);
    if (!beats.length) continue;
    for (const b of beats) { b.inProgressOf = e; delete b.afterOf; }
    const ids = beats.map((b) => b.occurrenceId);
    const known = (id: string) => committed.occurrences.has(id) || ids.includes(id);
    occ.causes = [...new Set([...occ.causes.filter(known), ...ids])];
    occ.linkedFrom = [...new Set([...(occ.linkedFrom || []).filter(known), ...ids])];
  }
}

/** Pure UTC month-length and next-month boundary anchor for cross-month LLM date accuracy. */
function calendarAnchor(tick: number, origin: { y: number; m: number; d: number } | null): { month_days: number; next_month_start: string } | null {
  if (!origin) return null;
  const baseMs = Date.UTC(origin.y, origin.m - 1, origin.d);
  if (!Number.isFinite(baseMs)) return null;
  const day = Math.floor(tick / 1440);
  const cur = new Date(baseMs + day * 86400000);
  const y = cur.getUTCFullYear();
  const m = cur.getUTCMonth();
  const monthDays = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const nextStartMs = Date.UTC(y, m + 1, 1);
  const nextDay = Math.round((nextStartMs - baseMs) / 86400000);
  const nextDt = new Date(nextStartMs);
  const nextLabel = `${nextDt.getUTCFullYear()}-${String(nextDt.getUTCMonth() + 1).padStart(2, '0')}-01 (D${nextDay})`;
  return { month_days: monthDays, next_month_start: nextLabel };
}

/** How the panel names where the player stands with an organization. */
const ORG_STANDING_ZH = { member: '成员', joined_in_play: '成员（剧情中加入）', left_in_play: '已离开（剧情中）', not_joined_yet: '尚未加入', former: '前成员' } as const;
const ORG_STANDING_EN = { member: 'member', joined_in_play: 'member (joined in play)', left_in_play: 'left (in play)', not_joined_yet: 'not joined yet', former: 'former member' } as const;

export class CanonEngine {
  host: HostPort;
  settings: EngineSettings;
  status: StatusInfo = { phase: 'idle', message: '', canRetry: false, canCancel: false };
  /** A message to the user in the UI language (Chinese unless English is chosen, as the panel). */
  private tr(zh: string, en: string): string { return (this.settings as { uiLang?: string }).uiLang === 'en' ? en : zh; }
  epoch = 0;
  private packCache: { hash: string; loaded: LoadedPack } | null = null;
  private memoCache: PackMemo | null = null;
  /** The memo of the chat's pack (runtime/memo.ts), or null without a campaign. */
  memo(): PackMemo | null {
    const c = this.campaign();
    if (!c) return null;
    if (this.memoCache?.packHash !== c.packHash) this.memoCache = new PackMemo(this.host.memo, c.packHash, () => this.host.now(), (m) => this.host.log('warn', `[CanonEngine] ${m}`));
    return this.memoCache;
  }
  /** A model question whose answer depends only on what it is given: an answer kept in the pack's memo for exactly
   *  this question is taken (no call); else it is asked and kept. */
  private async asked<T>(task: TaskName, system: string, input: unknown, call: () => Promise<T>): Promise<T> {
    const m = this.memo();
    await m?.asking(task, system);
    const key = memoKey('call', task, system, input);
    const got = m ? await m.get<T>(key) : undefined;
    if (got !== undefined) { this.debugLog('task', { kind: 'memo', task }); return got; }
    const out = await call();
    await m?.put(key, out, task);
    return out;
  }
  private async flushMemo(): Promise<void> { await this.memoCache?.flush(); }
  /** Discovery result per (operation, text): re-reviewing the same draft against staged history reuses it. */
  private discCache = new Map<string, DiscoverOut>();
  private gmRules(leap = false): string { return narrativePrompt(this.host.promptPolicy?.(), leap ? LEAP_VOICE : playerVoice(this.settings.playerVoice), leap, this.pacing()); }
  /** The player's message split into what the player character says and does, and its OOC directions. */
  private ooc(text: string | undefined) { return splitOoc(text || '', this.settings.oocKeyword); }
  /** GM context: the rules, the packet, and this turn's OOC directions as a hidden note. */
  private gmContext(packetText: string, userText: string | undefined, leap = false): string {
    const note = oocNote(this.ooc(userText).ooc);
    return this.gmRules(leap) + '\n\n' + packetText + (note ? '\n\n' + note : '');
  }
  /** The note right after the player's message: what the GM writes for the player character, director pacing nudge, and reply length. */
  private lengthNote(leap = false): string {
    const len = String(this.settings.replyLength || '').trim();
    const voice = playerVoice(this.settings.playerVoice);
    const pacing = this.pacing();
    return [
      leap ? '' : voiceTurnNote(voice),
      leap ? '' : pacingTurnNote(pacing, voice),
      len ? replyLengthNote(len, pacing) : '',
    ].filter(Boolean).join('\n');
  }
  /** Active topic-level & legacy binding decisions + recently answered questions enforced by the gate. */
  private bindingDecisionCount(state: WorldState, pack: LoadedPack, tick: number): number {
    const eng = engagementView(state, pack, { sideLines: this.campaign()?.sideLines });
    const boundIds = new Set<string>([
      ...eng.bindingTopics(tick).map((t) => t.current?.recordId || t.topicKey),
      ...eng.binding(tick).map((e) => e.recordId),
    ]);
    return boundIds.size + eng.answers(tick).length;
  }
  /** Entities whose lore the story model needs this turn: the scene, what the player and the last reply
   *  referred to, and the planner's actors. A bounded list, never the whole registry. */
  private loreNames(index: WorldIndex, retrieval: Retrieval, plan: { steps: { status: string; actors: Id[] }[] } | null): string[] {
    const ids: Id[] = [];
    for (const [id, tags] of retrieval.entities) if (tags.has('scene') || tags.has('mentioned')) ids.push(id);
    for (const s of (plan?.steps || []).filter((s) => s.status === 'ready' || s.status === 'proposed').slice(0, 6)) ids.push(...s.actors);
    for (const [id, tags] of retrieval.entities) if (tags.has('causal')) ids.push(id);
    return uniq(ids.map((id) => index.entityName(id)).filter((n) => n && n.length <= 40)).slice(0, 16);
  }
  private rememberDiscovery(key: string, d: DiscoverOut): DiscoverOut {
    if (this.discCache.size > 16) this.discCache.clear();
    this.discCache.set(key, d);
    return d;
  }
  private progressBase = '';
  /** True while the reconcile step is reading the player's current input (part of the turn, not catch-up). */
  private examiningInput = false;
  /** Per-step durations of the running operation, and the summary of the last finished one. */
  private stepTimes: { started: number; step: string; ms: number; retry?: boolean }[] = [];
  private rejects: string[] = [];
  lastTimings: { op: string; totalMs: number; steps: { step: string; ms: number; count: number; retries: number }[]; ok: boolean; reply?: ReplyStats | null; repairs?: string[][]; rejects?: string[]; fixes?: string[]; tokens?: import('./model').TokenUsage | null; memo?: number; memoStale?: string[] } | null = null;
  private lastReply: ReplyStats | null = null;
  private async timeStep<T>(step: string, p: Promise<T>): Promise<T> {
    const t0 = Date.now();
    const finish = turnLog(this.host.model)?.begin(step);
    try {
      const value = await p;
      if (typeof value === 'string' && !value.trim() && (step === 'draft' || step === 'repair')) finish?.('failed', 'Empty reply');
      else finish?.('ok');
      return value;
    } catch (e) { finish?.('failed', e as Error); throw e; }
    finally { this.stepTimes.push({ started:t0, step, ms: Date.now() - t0 }); }
  }
  /** Lets the user cancel a reconcile that runs outside an operation (chat load, edits). */
  private reconcileAbort: AbortController | null = null;
  current: { replay: ReplayResult; index: WorldIndex } | null = null;
  private opActive: { operationId: string; abort: AbortController; fences: Fences | null; op: OpType } | null = null;
  private mutex: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  lastTrace: OperationTrace | null = null;
  traces: OperationTrace[] = [];
  /** Debug mode: readable report of the last turn, committed or not — why each draft was sent back, with the drafts. */
  lastReport: string | null = null;
  notices: { level: 'info' | 'warn' | 'error'; text: string; at: number }[] = [];
  readonly instanceId = newId('inst');

  constructor(host: HostPort, settings: Partial<EngineSettings> = {}) {
    this.host = host;
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
  }

  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { for (const f of this.listeners) try { f(); } catch { /* ignore UI errors */ } }
  private setStatus(phase: OpPhase, message = '', extra: Partial<StatusInfo> = {}) {
    const working = !['idle', 'error', 'conflict', 'disabled'].includes(phase);
    this.status = { phase, message, canRetry: false, canCancel: working && (!!this.opActive || !!this.reconcileAbort), ...extra };
    this.emit();
  }
  noticeSeq = 0;
  private coverageNoticeShown = false;
  notice(level: 'info' | 'warn' | 'error', text: string) {
    this.noticeSeq++;
    this.notices.push({ level, text, at: this.host.now() });
    if (this.notices.length > 50) this.notices.shift();
    this.emit();
  }

  campaign(): CampaignData | null {
    const c = this.host.getCampaign();
    return c && c.storageVersion ? c : null;
  }

  isActive(): boolean {
    const c = this.campaign();
    return !!c && c.enabled && !this.host.isGroup();
  }

  private editingWorkshop=false;
  private livingWorldBusy = false;
  private turnLivingWorldRecall: { reduced: ReducedLivingWorld; access: PlayerAccess; prefs: LivingWorldPrefs | null; playerId: Id | null } | null = null;
  isBusy(): boolean { return !!this.opActive || this.editingWorkshop || this.livingWorldBusy; }

  /** Isolated replay. The shadow host cannot publish, access credentials or save a chat. */
  async previewWorkshop(data:CampaignData,entries:SourceEntry[],model:HostPort['model']|undefined,signal:AbortSignal){
    const refuse=async():Promise<never>=>{throw Error('工作台预演禁止发布消息');};
    const shadow:HostPort={
      getCampaign:()=>data,setCampaign:()=>{throw Error('预演禁止换局');},readTranscript:()=>entries,
      chatId:()=>data.chatId,integrity:()=>data.integrity,isGroup:()=>false,save:async()=>{},
      publish:refuse,restorePrior:refuse,hashAssistant:()=>'',now:()=>Date.now(),log:()=>{},
      promptPolicy:this.host.promptPolicy, reviewText:s=>this.host.reviewText?.(s)??s,panelRelations:(s,r)=>this.host.panelRelations?.(s,r)??[],
      sceneTracker:null,persona:()=>({name:'',description:''}),model:model??{runTask:refuse,generateDraft:refuse},
    };
    const sim=new CanonEngine(shadow,{...this.settings,...data.workshopSettings});
    sim.packCache={hash:data.packHash,loaded:this.basePack()};
    await sim.reconcile('workshop',{allowModel:!!model,signal});
    signal.throwIfAborted();
    if(!sim.current)throw Error('预演无法建立本局世界线');
    return sim.current;
  }

  /** Serialize the final verified swap with normal game operations. */
  async installWorkshop(data:CampaignData,projection:NonNullable<CanonEngine['current']>,write:()=>Promise<void>){
    if(this.isBusy()||this.reconcileAbort)throw Error('正在处理消息，请稍后重试');
    if(projection.replay.issue||projection.replay.fingerprint!==data.transcriptFingerprint)throw Error('预演仍有未解决的问题');
    this.editingWorkshop=true;
    try{
      await this.exclusive(async()=>{
        await write();
        if(this.campaign()!==data)return;
        this.current=projection;
        this.overlayCache=null;
        this.setStatus('idle','Ready');
      });
    }finally{this.editingWorkshop=false;this.emit();}
  }

  /** The chat's pack as this game has it: the bound pack with this game's 本局设定 texts overlaid (same hash). */
  pack(): LoadedPack {
    return this.overlaid(this.basePack());
  }

  private overlayCache: { base: LoadedPack; key: string; loaded: LoadedPack } | null = null;
  private overlaid(base: LoadedPack): LoadedPack {
    const c = this.campaign();
    const ws = c?.worldSettings;
    const own = (ws?.overrides || []).filter((o) => o.kind !== 'lore');
    const corePredicates = base.events.size === 0 || !!c?.originalLine?.length;
    const needCore = corePredicates && CORE_PREDICATES.some((p) => !base.predicates.has(p.id));
    const key = (own.length ? hashObject(own.map((o) => [o.id, o.action, o.content, o.originalHash])) : '') + (needCore ? '|core:1' : '');
    if (!key) return base;
    if (this.overlayCache?.base !== base || this.overlayCache.key !== key) {
      let loaded = own.length ? overlayPack(base, ws) : base;
      if (needCore) {
        const predicates = new Map(loaded.predicates);
        for (const p of CORE_PREDICATES) if (!predicates.has(p.id)) predicates.set(p.id, p);
        loaded = { ...loaded, predicates };
      }
      this.overlayCache = { base, key, loaded };
    }
    return this.overlayCache.loaded;
  }

  private entityUnavailable(index: WorldIndex, tick: number, nameOrId: string): string | undefined {
    const ids = index.entityExists(nameOrId) ? [nameOrId] : index.whoIs(nameOrId);
    if (ids.length !== 1) return undefined;
    const id = ids[0];
    for (const bodyId of index.bodyClusterOf(id)) {
      const alive = factAt(index.state, bodyId, 'alive', { tick });
      if (alive.known && alive.value === false) return '已死亡';
    }
    const st = factAt(index.state, id, 'status', { tick });
    return st.known ? unavailableStatusReason(st.value) : undefined;
  }

  /** The bound pack itself (no 本局设定). */
  basePack(): LoadedPack {
    const c = this.campaign();
    if (!c) throw new EngineError('invalid_pack', 'no pack bound');
    if (!this.packCache || this.packCache.hash !== c.packHash) {
      if (!c.packSnapshot) throw new EngineError('pack_missing', this.packMissingMessage(c));
      const r = validatePack(c.packSnapshot);
      if (!r.ok || !r.loaded) throw this.outdated(c, r.errors);
      const loaded = r.loaded;
      if (loaded.hash !== c.packHash) throw new EngineError('invalid_pack', 'pinned pack snapshot hash mismatch');
      this.packCache = { hash: loaded.hash, loaded };
    }
    return this.packCache.loaded;
  }

  private packMissingMessage(c: CampaignData): string {
    const what = `${c.packRef?.title || c.packRef?.packId || '?'} v${c.packVersion}, hash ${c.packHash.slice(0, 12)}`, file = c.packRef?.file ? ` (${c.packRef.file})` : '';
    return this.tr(`本对话的历史包（${what}）已不在历史包库里${file}。请重新选择这个历史包文件（更新历史包 / 选择历史包文件）；同一个历史包会让对话原样接上。`,
      `The history pack of this chat (${what}) is not in the pack library any more${file}. Choose that pack file again (Choose the pack file, or Update next to it in the library); the same pack reconnects the chat as it was.`);
  }

  /** The chat's pack, loaded from the pack store when the chat keeps only a reference; a chat that still keeps the pack
   *  inside is moved to the store (stored, read back and checked first; the copy in the chat is dropped only then). */
  private async ensurePack(c: CampaignData, writable: boolean): Promise<LoadedPack> {
    if (c.packSnapshot) {
      const L = this.basePack();
      if (writable && this.host.packStore) await this.movePackToStore(c, L).catch((e) => this.host.log('warn', `[CanonEngine] pack kept in the chat: ${(e as Error).message}`));
      return this.overlaid(L);
    }
    if (this.packCache?.hash === c.packHash) return this.overlaid(this.packCache.loaded);
    const text = this.host.packStore ? await this.host.packStore.load({ hash: c.packHash, file: c.packRef?.file }).catch(() => null) : null;
    if (!text) throw new EngineError('pack_missing', this.packMissingMessage(c));
    const r = validatePackText(text);
    if (!r.ok || !r.loaded) throw this.outdated(c, r.errors);
    if (r.loaded.hash !== c.packHash) throw new EngineError('pack_missing', this.packMissingMessage(c));
    this.packCache = { hash: r.loaded.hash, loaded: r.loaded };
    return this.overlaid(r.loaded);
  }

  /** The chat's pack is there, but this version of the engine does not read it (a pack in an older format): nothing
   *  can run on it, and the way on is 更新历史包 to a pack it reads — which needs nothing of the old one. */
  private packUnreadable: string | null = null;
  packOutdated(): string | null { return this.packUnreadable; }
  private outdated(c: CampaignData, errors: LintIssue[]): EngineError {
    this.packUnreadable = errors.slice(0, 3).map((e) => `${e.path} ${e.message}`).join('; ');
    const what = `${c.packRef?.title || c.packRef?.packId || c.packSnapshot?.title || '?'} v${c.packVersion}`;
    return new EngineError('pack_outdated', this.tr(`本对话的历史包（${what}）是旧格式，这一版世界织机读不了（${this.packUnreadable}）。请用「更换历史包」换成新版历史包（会先导出备份）；对话里的消息都不变，换包后按新包重新检查。`,
      `The history pack of this chat (${what}) is in an older format this version of 世界织机 does not read (${this.packUnreadable}). Use Update pack to change to a current pack (a backup is exported first); the chat's messages stay as they are and are checked again against the new pack.`));
  }

  /** Store a pack and check the stored copy; returns its reference. */
  private async storePack(L: LoadedPack, text?: string): Promise<PackRef> {
    const store = this.host.packStore!;
    const meta = { title: L.pack.title, packId: L.pack.pack_id, version: L.pack.pack_version, hash: L.hash };
    const { file } = await store.save(text ?? JSON.stringify(L.pack), meta);
    const back = await store.load({ hash: L.hash, file });
    const r = back ? validatePackText(back) : null;
    if (!r?.ok || r.loaded?.hash !== L.hash) throw new Error(`the stored copy (${file}) does not read back as the same pack`);
    return { packId: meta.packId, version: meta.version, title: meta.title, file };
  }

  private async movePackToStore(c: CampaignData, L: LoadedPack): Promise<void> {
    const ref = await this.storePack(L);
    c.packRef = ref;
    delete c.packSnapshot;
    await this.host.save();
    this.host.log('info', `[CanonEngine] pack moved to the pack library: ${ref.file}`);
  }

  /** The chat's pack is not in the store any more: the same pack (same hash) chosen again reconnects it. */
  packMissing(): boolean {
    const c = this.campaign();
    return !!c && !c.packSnapshot && this.packCache?.hash !== c.packHash && !this.packUnreadable;
  }

  async relinkPack(text: string): Promise<void> { return this.change(() => this.relinkPackNow(text)); }
  private async relinkPackNow(text: string): Promise<void> {
    const c = this.campaign();
    if (!c) throw new EngineError('invalid_pack', 'no campaign');
    const r = validatePackText(text);
    if (!r.ok || !r.loaded) throw new EngineError('invalid_pack', r.errors.map((e) => `${e.path}: ${e.message}`).join('\n'));
    if (r.loaded.hash !== c.packHash) throw new EngineError('invalid_pack', this.tr(`这不是本对话绑定的历史包（hash ${r.loaded.hash.slice(0, 12)}，本对话的是 ${c.packHash.slice(0, 12)}）。请选择那个历史包；对话自己的历史包接上以后，再用「更新历史包」换成别的版本。`,
      `This is not the pack this chat was bound to (hash ${r.loaded.hash.slice(0, 12)}, the chat's is ${c.packHash.slice(0, 12)}). Choose that pack; a different version is applied with Change pack… once the chat's own pack is back.`));
    this.packCache = { hash: r.loaded.hash, loaded: r.loaded };
    if (this.host.packStore) { c.packRef = await this.storePack(r.loaded, text); delete c.packSnapshot; }
    else c.packSnapshot = deepClone(r.loaded.pack);
    await this.host.save();
    await this.reconcileInner('pack_relinked', {});
  }

  /** Title and id of the chat's pack (from the reference or the copy in the chat). */
  packInfo(): { title: string; packId: string; version: string } | null {
    const c = this.campaign();
    if (!c) return null;
    return { title: c.packRef?.title || c.packSnapshot?.title || '?', packId: c.packRef?.packId || c.packSnapshot?.pack_id || '?', version: c.packVersion };
  }

  /** Every fact a model task records with op "set" says how long it holds (src/core/runtime/ends.ts): what the task
   *  gave is read by code; what is missing or unreadable is asked again of the same model in that task's conversation,
   *  only those facts. A model that cannot answer after a few rounds fails the turn (EngineError). */
  private async settleEnds(task: TaskName, system: string, input: unknown, answer: unknown, items: { get: () => unknown; set: (u: Until) => void; text: string }[],
    pack: LoadedPack, index: WorldIndex, signal: AbortSignal | undefined, operationId: string | undefined, what: string): Promise<void> {
    if (!items.length) return;
    const now = index.state.clock.lo;
    const isOpen = (id: Id) => !index.state.dispositions.has(id) && (pack.timeIndex.find((t) => t.id === id)?.hi ?? -Infinity) >= now;
    const read = (raw: unknown) => readUntil(raw, pack, isOpen);
    const asks: EndAsk[] = [];
    items.forEach((x, i) => { const u = read(x.get()); if (u) x.set(u); else asks.push({ n: i + 1, text: x.text }); });
    if (!asks.length) return;
    this.debugLog('task', { kind: 'ends_asked', task, missing: asks.length, of: items.length });
    const conversation: ChatMsg[] = [...taskMessages(task, system, input), { role: 'assistant', content: JSON.stringify(answer) }];
    const got = await askEnds(this.host.model, conversation, asks, read, { signal, operationId, log: (l) => this.debugLog('task', l), what: `how long the facts of ${what} hold` });
    for (const [n, u] of got) items[n - 1].set(u);
  }

  /** Serialize engine work (reconcile/ops/commits). */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.mutex;
    let release!: () => void;
    this.mutex = new Promise<void>((r) => (release = r));
    await prev;
    try { return await fn(); } finally { release(); }
  }

  /** A change to the campaign from outside a turn (its pack, the chat under it, the player's identity, the world's
   *  settings, a backup): never while a reply is being made, and only after the rebuild that is running has ended
   *  (it is cancelled: what it would work out is for the campaign as it was; rebuilds already waiting run without
   *  the model). The change does its own rebuild inside, with reconcileInner. */
  private async change<T>(fn: () => Promise<T>): Promise<T> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    return this.changeNow(fn);
  }
  private async changeNow<T>(fn: () => Promise<T>): Promise<T> {
    this.reconcileAbort?.abort();
    this.changing++;
    let entered = false;
    try { return await this.exclusive(() => { entered = true; this.changing--; return fn(); }); } finally { if (!entered) this.changing--; }
  }
  private changing = 0;

  // ---------------------------------------------------------------------------------------------
  // Binding

  previewPack(text: string): { ok: boolean; errors: LintIssue[]; warnings: LintIssue[]; summary?: { originLabel: string; title: string; version: string; packId: string; hash: string; hardCount: number; events: number; entities: number; coverage: string; hard: { id: string; title: string; when: string; required: string }[]; arcs: { id: string; title: string; lo: number }[] } } {
    const r = validatePackText(text);
    if (!r.ok || !r.loaded) return { ok: false, errors: r.errors, warnings: r.warnings };
    const L = r.loaded;
    return {
      ok: true, errors: [], warnings: r.warnings,
      summary: {
        originLabel: L.pack.calendar.origin_label, title: L.pack.title, version: L.pack.pack_version, packId: L.pack.pack_id, hash: L.hash, hardCount: L.hardEvents.length, events: L.pack.events.length,
        entities: L.pack.entities.length, coverage: `${formatTick(L.coverage.start)} – ${formatTick(L.coverage.end)}`,
        hard: L.hardEvents.map((id) => { const e = L.events.get(id)!; return { id, title: e.title, when: e.when.label, required: e.required_description || '' }; }),
        // each arc with the time of its first event (a host offers them as start points: just before that event)
        arcs: L.pack.arcs.map((a) => ({ id: a.id, title: a.title, lo: Math.min(...L.timeIndex.filter((x) => L.events.get(x.id)!.arc_id === a.id).map((x) => x.lo)) }))
          .filter((a) => Number.isFinite(a.lo) && a.lo - 1 >= L.coverage.start).sort((a, b) => a.lo - b.lo),
      },
    };
  }

  previewEvents(text: string): { id: string; title: string; lo: number }[] {
    const r = validatePackText(text);
    if (!r.ok || !r.loaded) return [];
    return r.loaded.timeIndex.map((t) => ({ id: t.id, title: r.loaded!.events.get(t.id)!.title, lo: t.lo })).filter((e) => e.lo - 1 >= r.loaded!.coverage.start);
  }

  /** Create the chat's binding: pinned snapshot + bootstrap seed. Existing chats are interpreted afterwards by reconcile(). */
  async bind(packText: string, opts: { startTick: number; originDate?: { y: number; m: number; d: number } | null; startLabel?: string; mode: 'new' | 'existing'; worldProfileId?: string; worldBaseline?: WorldbookBaseline }): Promise<{ unresolved: string[]; pending: string[]; examined: number }> {
    const chat=this.host.chatId(),integrity=this.host.integrity(),epoch=this.epoch,original=this.campaign();
    const verify=()=>{
      if(this.epoch!==epoch||this.host.chatId()!==chat||this.host.integrity()!==integrity||this.campaign()!==original)
        throw new EngineError('stale_response','聊天或存档已变化，请回到目标聊天重新确认绑定。');
    };
    return this.change(() => {verify();return this.bindNow(packText, opts,verify);});
  }
  private async bindNow(packText: string, opts: { startTick: number; originDate?: { y: number; m: number; d: number } | null; startLabel?: string; mode: 'new' | 'existing'; worldProfileId?: string; worldBaseline?: WorldbookBaseline },verify:()=>void): Promise<{ unresolved: string[]; pending: string[]; examined: number }> {
    if (!this.host.chatId()) throw new EngineError('incompatible_adapter', 'No chat is open. Open a character chat first, then enable 世界织机 for it.');
    if (this.host.isGroup()) throw new EngineError('incompatible_adapter', 'Group chats are not supported yet (no validated designated-GM adapter). 世界织机 was not activated.');
    const r = validatePackText(packText);
    if (!r.ok || !r.loaded) throw new EngineError('invalid_pack', r.errors.map((e) => `${e.path}: ${e.message}`).join('\n'));
    const L = r.loaded;
    if (opts.startTick < L.coverage.start || opts.startTick > L.coverage.end) throw new EngineError('unresolved_start_time', `Start ${formatTick(opts.startTick)} is outside the pack coverage ${formatTick(L.coverage.start)}–${formatTick(L.coverage.end)}.`);
    const boot = buildBootstrap(L, opts.startTick);
    const entries = this.host.readTranscript();
    const prev = this.campaign();
    const cleanProfileId = normalizeCampaignWorldProfileId(opts.worldProfileId);
    const cleanBaseline = opts.worldBaseline !== undefined ? sanitizeWorldbookBaseline(opts.worldBaseline) : undefined;
    const data: CampaignData = {
      storageVersion: STORAGE_VERSION,
      engineVersion: ENGINE_RELEASE,
      enabled: true,
      sessionId: prev?.sessionId || newId('ses'),
      branchId: newId('br'),
      parentBranch: null,
      chatId: this.host.chatId() || '',
      integrity: this.host.integrity(),
      ...(this.host.packStore ? { packRef: await this.storePack(L, packText) } : { packSnapshot: deepClone(L.pack) }),
      packHash: L.hash,
      packVersion: L.pack.pack_version,
      binding: {
        startTick: opts.startTick, originDate: opts.originDate || null, startLabel: opts.startLabel || formatTick(opts.startTick),
        confirmedAt: this.host.now(), examinedMessages: entries.length, unresolved: boot.unresolved.map((u) => `${u.eventId}: ${u.explanation.join('; ')}`), mode: opts.mode,
      },
      bootstrapRecords: boot.records,
      revision: 1,
      acceptedHead: null,
      transcriptFingerprint: '',
      manifest: [],
      interpretations: {},
      ledgerRecords: [],
      planRevisions: [],
      activePlanId: null,
      manifests: {},
      pendingTransaction: null,
      recoveryState: { status: 'ok' },
      uiPreferences: prev?.uiPreferences || { inspectorOpen: false, spoilers: false },
      configRevisions: [{ at: this.host.now(), summary: `bound ${L.pack.pack_id}@${L.pack.pack_version} at ${formatTick(opts.startTick)}` }],
      // the world reacts to the player: part of every chat bound from 1.4.0 (the Persona is read at the first turn)
      integration: { since: ENGINE_RELEASE },
      ...(cleanProfileId ? { worldProfileId: cleanProfileId } : {}),
      ...(cleanBaseline ? { worldBaseline: cleanBaseline } : {}),
    };
    verify();
    this.host.setCampaign(data);
    this.packCache = { hash: L.hash, loaded: L };
    await this.host.save();
    this.emit();
    return { unresolved: data.binding.unresolved, pending: boot.pending, examined: entries.length };
  }

  /** Set or clear the bound world profile ID for this campaign (omitted/'default'/invalid clears the field). */
  async setWorldProfile(profileId: string | undefined): Promise<void> {
    return this.change(async () => {
      const c = this.campaign();
      if (!c) return;
      const next = normalizeCampaignWorldProfileId(profileId);
      if (next) c.worldProfileId = next;
      else delete c.worldProfileId;
      c.configRevisions.push({ at: this.host.now(), summary: next ? `world profile set to ${next}` : 'world profile reset to default' });
      await this.host.save();
      this.emit();
    });
  }

  /** Set or clear the captured worldbook baseline snapshot for this campaign (sanitized before persistence). */
  async setWorldBaseline(baseline: WorldbookBaseline | undefined): Promise<void> {
    return this.change(async () => {
      const c = this.campaign();
      if (!c) return;
      const clean = baseline !== undefined ? sanitizeWorldbookBaseline(baseline) : undefined;
      if (clean) c.worldBaseline = clean;
      else delete c.worldBaseline;
      c.configRevisions.push({ at: this.host.now(), summary: clean ? `worldbook baseline updated (${clean.entries.length} entries)` : 'worldbook baseline cleared' });
      await this.host.save();
      this.emit();
    });
  }

  async setEnabled(enabled: boolean) {
    return this.change(async () => {
      const c = this.campaign();
      if (!c) return;
      c.enabled = enabled;
      c.configRevisions.push({ at: this.host.now(), summary: enabled ? 'enabled' : 'disabled for this chat' });
      await this.host.save();
      this.setStatus(enabled ? 'idle' : 'disabled');
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Identity & branch detection on chat load

  /** Detect rename vs branch vs import when the chat id/integrity differs from the stored binding. */
  async onChatLoaded(): Promise<void> {
    // another chat is under the engine: whatever is running was for the one before, and ends before this one is read
    this.opActive?.abort.abort();
    return this.changeNow(() => this.chatLoadedNow());
  }
  private async chatLoadedNow(): Promise<void> {
    const c = this.campaign();
    this.current = null;
    // the dates shown are this chat's from here on (not the last chat's, also when this one has no game)
    WorldIndex.displayOrigin = c?.binding.originDate || null;
    this.copilotAbort?.abort();
    this.copilotPending = null;
    this.copilot = { phase: 'idle' };
    if (!c) { this.setStatus('idle'); return; }
    if (this.host.isGroup()) { this.setStatus('disabled', 'group chats unsupported'); return; }
    // a copilot proposal that was being tried when the page closed was never approved
    if (c.manualRecords?.some((m) => m.provisional)) c.manualRecords = c.manualRecords.filter((m) => !m.provisional);
    const chatId = this.host.chatId() || '';
    const integ = this.host.integrity();
    if (c.chatId !== chatId) {
      if (c.checkpointRoot || (c.integrity && integ && c.integrity !== integ)) {
        // A branch of the conversation: metadata copied with a fresh integrity token -> new branch identity, shared prefix.
        const newBranch = newId('br');
        this.host.inheritPrompts?.(c, chatId, newBranch);
        c.parentBranch = c.branchId;
        c.branchId = newBranch;
        delete c.alignmentMarks;
        delete c.alignmentVersion;
        delete c.alignmentReview;
        // A copied save can diverge in whom the user plays. Require confirmation in the new branch.
        delete c.playerIdentity;
        const kept = new Set(this.host.readTranscript().map((e) => e.messageId));
        if (c.livingWorld) c.livingWorld = pruneLivingWorldForBranch(c.livingWorld, kept);
        c.livingWorldCache = undefined;
        if(c.checkpointRoot){
          // Native copies can keep the old integrity token, and may stop at an earlier message.
          if(c.assetJournal)c.assetJournal=c.assetJournal.filter(b=>kept.has(b.anchor.messageId));
          if(c.manualRecords)c.manualRecords=c.manualRecords.filter(m=>!m.afterMessageId||kept.has(m.afterMessageId));
          if(c.playerProfiles)c.playerProfiles=c.playerProfiles.filter(p=>!p.afterMessageId||kept.has(p.afterMessageId));
          delete c.eventDigest;
          delete c.integrationCache;
          c.revision++;
        }
        c.configRevisions.push({ at: this.host.now(), summary: `branch created from ${c.chatId}` });
      } else {
        c.configRevisions.push({ at: this.host.now(), summary: `chat renamed/moved from ${c.chatId}` });
      }
      c.chatId = chatId;
      c.integrity = integ;
      // Plans and banners from another branch never carry over; manifests are revalidated by reconcile.
      c.planRevisions = c.planRevisions.map((p) => ({ ...p, status: 'stale' as const }));
    }
    await this.reconcileInner('chat_loaded', {});
  }

  /** A native source mutation (edit/delete/swipe) happened. Abort any in-flight op (fences also guard). */
  sourceChanged(reason: string) {
    this.epoch++;
    if (this.opActive && !this.publishing) {
      this.host.log('info', `source changed during operation (${reason}); cancelling ${this.opActive.operationId}`);
      this.opActive.abort.abort();
    }
  }
  private publishing = false;

  // ---------------------------------------------------------------------------------------------
  // Reconciliation

  async reconcile(reason: string, opts: { allowModel?: boolean; signal?: AbortSignal; excludeLastAssistant?: boolean } = {}): Promise<ReplayResult | null> {
    return this.exclusive(() => this.reconcileInner(reason, this.changing ? { ...opts, allowModel: false } : opts));
  }

  private transcriptFor(opts: { excludeLastAssistant?: boolean }): SourceEntry[] {
    const all = this.host.readTranscript();
    if (opts.excludeLastAssistant && all.length && all[all.length - 1].role === 'gm') return all.slice(0, -1);
    return all;
  }

  /** Transcript prefix matching the active replay (excludes the replaced GM reply during a swipe). */
  activeTranscript(): SourceEntry[] {
    return this.transcriptFor({ excludeLastAssistant: this.opActive?.op === 'swipe' });
  }

  private async reconcileInner(reason: string, opts: { allowModel?: boolean; signal?: AbortSignal; excludeLastAssistant?: boolean }): Promise<ReplayResult | null> {
    if (opts.signal) return this.reconcileBody(reason, opts);
    const ac = new AbortController();
    this.reconcileAbort = ac;
    const started=Date.now();
    const log = !turnLog(this.host.model) && opts.allowModel !== false ? new TurnLog(this.host.model, started) : null;
    // A passive reload must not displace the last real turn. Start on the first actual task or failure.
    const c=this.campaign(),previous=c?.recoveryState.diagnostic;
    let observed:import('./diagnostics').MonitorSink|undefined;
    const attach=()=>{
      if(!log||!c||observed||this.campaign()!==c||!this.host.monitor)return;
      try { observed=this.host.monitor({id:newId('monitor'),op:'rebuild',started,messages:c.manifest.length,
        revision:c.revision,pack:c.packVersion}); } catch { /* optional */ }
    };
    if(log&&this.host.monitor)log.monitor({
      begin:(...args)=>{attach();return observed?.begin(...args)??(()=>{});},
      finish:event=>observed?.finish(event),
    });
    let failure:Error|undefined;
    try {
      const result=await this.reconcileBody(reason, { ...opts, signal: ac.signal });
      if(c?.recoveryState.status==='conflict'||c?.recoveryState.status==='unsaved'){
        failure=new Error(c.recoveryState.reason||'无法保存或核对聊天');
      }
      return result;
    }catch(err){failure=err as Error;throw err;}
    finally {
      if(failure)attach();
      if(c&&observed){
        const kind=(failure as EngineError|undefined)?.kind;
        log?.finish({outcome:kind==='cancelled'?'cancelled':kind==='stale_response'?'stale':failure?'failed':'committed',
          reason:failure?.message,where:failure?c.recoveryState.status==='unsaved'?'save':'reconcile':undefined,notes:[],revision:c.revision,
          diagnosis:previous!==c.recoveryState.diagnostic?c.recoveryState.diagnostic:undefined});
      }
      log?.close();
      if (this.reconcileAbort === ac) this.reconcileAbort = null;
    }
  }

  private async reconcileBody(reason: string, opts: { allowModel?: boolean; signal?: AbortSignal; excludeLastAssistant?: boolean }): Promise<ReplayResult | null> {
    const c = this.campaign();
    if (!c || !c.enabled) { this.current = null; return null; }
    if (this.host.isGroup()) { this.setStatus('disabled', 'group chats unsupported'); return null; }
    const readOnly = !!this.host.isWriter && !this.host.isWriter();
    const allowModel = opts.allowModel !== false && !readOnly;
    const recordFailure = (kind: string, error: Error, step?: string) => {
      const log = turnLog(this.host.model);
      if (!log || this.opActive || readOnly || this.campaign() !== c) return;
      log.stopAt('reconciling', kind, error, step);
      c.recoveryState.diagnostic = log.snapshot(c, this.settings, newId('op'), 'rebuild', this.host.now(), undefined, []);
    };
    taskDefaults.callTimeoutMs = this.settings.taskTimeoutMs;
    taskDefaults.observer = (task, attempt) => {
      const phase = this.status.phase;
      if (!['reconciling', 'planning', 'validating'].includes(phase)) return;
      const base = (phase === 'reconciling' && this.progressBase) || this.status.message.split(' · ')[0];
      this.setStatus(phase, `${base} · ${TASK_LABEL[task] || task}${attempt > 1 ? ` (retry ${attempt - 1})` : ''}`);
    };
    WorldIndex.displayOrigin = c.binding.originDate || null;
    const chatAtStart = this.host.chatId();
    let pack: LoadedPack;
    try { pack = await this.ensurePack(c, !readOnly); } catch (e) {
      if (e instanceof EngineError && (e.kind === 'pack_missing' || e.kind === 'pack_outdated')) { this.current = null; this.setStatus('error', e.message, { errorKind: e.kind } as Partial<StatusInfo>); }
      throw e;
    }
    this.recoverPending(c);
    let entries = this.transcriptFor(opts);
    const changedFrom = earliestChange(c.manifest, entries);
    const prevPhase = this.status.phase;
    if (!this.opActive) this.setStatus('reconciling', reason);
    let r: ReplayResult;
    let guard = 0;
    try {
      // On the first explicit import only, move the normal first-turn profile step before history extraction.
      if (reason === 'binding' && allowModel && c.binding.mode === 'existing' && c.integration &&
          !c.playerProfiles?.length && !c.ledgerRecords.length && !Object.keys(c.interpretations).length &&
          entries.some(e => e.role !== 'system')) {
        await this.ensureProfile(opts.signal, 'binding');
        if (this.host.chatId() !== chatAtStart || this.campaign() !== c)
          throw new EngineError('stale_response', '建立玩家档案时已切换聊天。');
        pack = this.pack();
        this.setStatus('reconciling', reason);
      }
      for (;;) {
        r = replay({ pack, branchId: c.branchId, bootstrap: c.bootstrapRecords, manual: c.manualRecords, entries, store: c.interpretations });
        if (!r.issue || r.issue.status === 'conflict') break;
        if (!allowModel) break;
        if (++guard > entries.length * 2 + 4) throw new EngineError('conflicting_transcript', 'reconciliation did not converge');
        const issue = r.issue;
        this.progressBase = `Examining message ${issue.index + 1}/${entries.length} (${issue.entry.role === 'user' ? 'player' : 'GM'})`;
        this.setStatus('reconciling', this.progressBase);
        this.examiningInput = !!this.opActive && issue.index === entries.length - 1 && issue.entry.role === 'user';
        // Pre-binding messages on an existing chat were already written and accepted by the player before
        // WorldLoom was enabled. Accept them as-is on their first backfill (waivers stay recorded on the
        // interpretation) so a long import does not stall on every historical preset quirk; later edits still
        // get full conflict checking because the messageId already has an earlier interpretation.
        const importAccept = issue.status === 'missing'
          && c.binding.mode === 'existing'
          && issue.index < (c.binding.examinedMessages || 0)
          && !Object.keys(c.interpretations).some((k) => k.startsWith(`${issue.entry.messageId}:`));
        const interp = issue.status === 'missing'
          ? await this.interpretMessage(issue.entry, issue.index, entries, r, opts.signal, null, importAccept)
          : await this.interpretMessage(issue.entry, issue.index, entries, r, opts.signal, issue.reasons, issue.candidates.some((x) => x.accepted));
        // the chat changed while the model was working: what is under the host now is another chat's conversation
        if (this.host.chatId() !== chatAtStart || this.campaign() !== c) throw new EngineError('stale_response', 'chat changed during reconciliation');
        const list = interpretationsFor(c.interpretations, interp.key).filter((x) => !sameBasis(x, interp));
        list.push(interp);
        c.interpretations[interp.key] = list.slice(-6);
        // Checkpoint long backfills every 10 interpreted messages so a refresh or cancel never discards paid work.
        if (guard % 10 === 0) { try { await this.host.save(); } catch { /* retried at end */ } }
        // Fences: abort if the source moved meanwhile.
        const now = this.transcriptFor(opts);
        if (earliestChange(entries.map((e) => ({ ...e })), now) !== -1) { entries = now; }
      }
      this.progressBase = '';
      this.examiningInput = false;
    } catch (e) {
      this.progressBase = '';
      this.examiningInput = false;
      if (this.host.chatId() !== chatAtStart || this.campaign() !== c) throw new EngineError('stale_response', 'chat changed during reconciliation');
      const err = e as EngineError;
      // stopped by the player, or overtaken by a change of the conversation: nothing failed (what is still to be
      // read is read by the next rebuild or turn)
      if (err.kind === 'cancelled' || err.kind === 'stale_response') {
        if (err.kind === 'cancelled' && guard > 0) { try { await this.host.save(); } catch { /* best-effort checkpoint */ } }
        if (!this.opActive) this.setStatus(c.recoveryState.status === 'ok' ? 'idle' : prevPhase, c.recoveryState.status === 'ok' ? 'Cancelled.' : this.status.message);
        throw e;
      }
      c.recoveryState = { status: 'error', errorKind: err.kind || 'provider_failure', reason: redactDiagnostic(err.message), at: this.host.now() };
      recordFailure(err.kind || 'provider_failure', err);
      this.setStatus('error', err.message, { errorKind: err.kind, canRetry: true });
      try { await this.host.save(); } catch { /* reported below */ }
      throw e;
    }
    if (this.host.chatId() !== chatAtStart || this.campaign() !== c) {
      // The chat changed while models were working: never adopt or save state for another chat.
      throw new EngineError('stale_response', 'chat changed during reconciliation');
    }
    const issue = r!.issue;
    const result = r!;
    this.current = { replay: result, index: this.readIndex(pack, result.state) };
    if (!issue) { this.pruneFocus(c, pack, result.state); this.prunePreferred(c, pack, result.state); }
    const fingerprintChanged = result.fingerprint !== c.transcriptFingerprint;
    c.ledgerRecords = result.ledger;
    c.manifest = entries.slice(0, issue ? issue.index : entries.length).map((e) => ({ messageId: e.messageId, variantId: e.variantId, contentHash: e.contentHash, role: e.role }));
    // keep the full manifest for change detection when not blocked
    if (!issue) c.manifest = entries.map((e) => ({ messageId: e.messageId, variantId: e.variantId, contentHash: e.contentHash, role: e.role }));
    c.transcriptFingerprint = issue ? result.prefixHashes[issue.index - 1] || 'root' : result.fingerprint;
    if (issue && issue.status === 'missing' && !allowModel && issue.index === entries.length - 1 && issue.entry.role === 'user') {
      // The player's newest message, not read yet (a turn was stopped or failed before it): nothing is wrong with
      // the state; the next turn reads it. An error of the failed turn stays as it is.
      if (c.recoveryState.status === 'conflict') c.recoveryState = { status: 'ok' };
      if (c.recoveryState.status === 'ok') { if (!this.opActive) this.setStatus('idle'); }
      else if (c.recoveryState.status === 'error' && !this.opActive) this.setStatus('error', c.recoveryState.reason || '', { errorKind: c.recoveryState.errorKind, canRetry: true });
    } else if (issue && issue.status !== 'conflict' && !allowModel) {
      // Pending interpretation work (e.g. after a provider failure): not an editorial conflict.
      if (c.recoveryState.status === 'ok') c.recoveryState = { status: 'error', errorKind: 'provider_failure', reason: `message #${issue.index} still needs interpretation; use Retry`, at: this.host.now() };
      this.setStatus('error', c.recoveryState.reason || '', { errorKind: c.recoveryState.errorKind, canRetry: true });
    } else if (issue && (issue.status === 'conflict' || issue.status === 'needs_reeval' || issue.status === 'missing')) {
      const conflictInterp = issue.candidates.find((x) => x.conflict);
      const previous = c.recoveryState;
      c.recoveryState = {
        status: 'conflict', messageId: issue.entry.messageId, messageIndex: issue.index,
        reason: conflictInterp?.conflict?.reason || issue.reasons.join('; '), quote: conflictInterp?.conflict?.quote, at: this.host.now(),
      };
      if (previous.status === 'conflict' && previous.messageId === issue.entry.messageId && previous.reason === c.recoveryState.reason && previous.diagnostic) {
        c.recoveryState.diagnostic = previous.diagnostic;
      } else recordFailure('conflicting_transcript', new Error(c.recoveryState.reason), 'reconcile');
      this.setStatus('conflict', `Message #${issue.index} conflicts with the edited history: ${c.recoveryState.reason}`, { canRetry: true });
    } else {
      // A rebuild resolves editorial conflicts; operational errors persist until Retry or a successful turn.
      if (c.recoveryState.status === 'conflict') c.recoveryState = { status: 'ok' };
      // Older builds saved a successful retry before clearing the preceding draft
      // error. Require an exact, newer engine commit for that one pending reply.
      const failure=c.recoveryState, diag=failure.diagnostic;
      const last=entries.at(-1);
      if(!readOnly && !this.opActive && !c.pendingTransaction && !fingerprintChanged && changedFrom<0 &&
          failure.status==='error' && failure.op==='normal' && failure.errorKind==='capacity' &&
          diag?.op==='normal' && diag.step==='draft' && diag.kind==='capacity' &&
          c.revision===diag.revision+1 && entries.length===diag.messages+1 &&
          last?.role==='gm' && entries.at(-2)?.role==='user' && c.acceptedHead &&
          interpretationsFor(c.interpretations,baseKey(last)).some(x=>x.origin==='engine_commit' &&
            x.commitId===c.acceptedHead && x.contentHash===last.contentHash && x.createdAt>diag.at)){
        c.recoveryState={status:'ok'};
      }
      if (c.recoveryState.status === 'ok') { if (!this.opActive) this.setStatus('idle'); }
      else if (c.recoveryState.status === 'error' && !this.opActive) this.setStatus('error', c.recoveryState.reason || '', { errorKind: c.recoveryState.errorKind, canRetry: true });
    }
    if (fingerprintChanged || changedFrom >= 0) {
      c.revision++;
      // Plans derived from an older source prefix are stale (revalidated or replanned before use).
      for (const p of c.planRevisions) if (p.status === 'active' && changedFrom >= 0) p.status = 'stale';
    }
    if (readOnly) {
      this.setStatus('disabled', 'Another tab is the active writer for this campaign; this tab is read-only.');
      this.emit();
      return result;
    }
    try {
      const wasUnsaved = c.recoveryState.status === 'unsaved';
      await this.host.save();
      if (wasUnsaved) {
        // Durable now: only a successful save clears the persistence-failure state.
        c.recoveryState = { status: 'ok' };
        await this.host.save();
        this.setStatus('idle', 'Saved');
      }
    } catch (e) {
      c.recoveryState = { status: 'unsaved', reason: (e as Error).message, at: this.host.now() };
      recordFailure('persistence_failure', e as Error, 'save');
      if(this.opActive)turnLog(this.host.model)?.watch('reconcile_save')('fallback',(e as Error).message);
      this.setStatus('error', 'Saving the rebuilt state failed: ' + (e as Error).message, { errorKind: 'persistence_failure', canRetry: true });
    }
    this.emit();
    return result;
  }

  // ---------------------------------------------------------------------------------------------
  // Message interpretation (extraction for user messages; review/extraction for GM messages)

  private stateFacts(index: WorldIndex, ents: Id[], tick: number): string {
    const lines: string[] = [];
    for (const id of uniq(ents)) {
      if (!index.entityExists(id)) continue;
      const s = index.entityState(id, { tick });
      lines.push(`${s.name} [${id}]: ${s.facts.map((f) => `${f.predicate}=${f.display}`).join('; ') || 'no facts'}`);
    }
    return lines.join('\n');
  }

  /** Entities offered to extraction/discovery/review: the ones this text names (names and aliases), plus the
   *  scene, recent events, the active plan and near HARD outcomes — not the whole cast (211 entities in a large
   *  pack, in several calls per turn). Any other known entity can still be given by its exact name: the gate
   *  resolves names to ids, and a "new" entity with a known name maps to the existing one. */
  /** The entities relevant to a text, for an analysis step. With notes (the steps that judge plausibility: the
   *  world's reaction and the review), each line also carries the entity's short description from the pack. */
  private registry(index: WorldIndex, text: string, extra: Iterable<Id> = [], opts: { notes?: boolean } = {}) {
    const pack = index.pack;
    const ids = new Set<Id>(extra);
    for (const m of index.scanEntities(text)) ids.add(m.id);
    // 称呼 in force (names.ts): words the story uses for someone, as the steps before found them
    const called = index.namesNow().filter((n) => index.entityExists(n.id)).slice(0, 24);
    for (const n of called) ids.add(n.id);
    const denied = index.namesDenied().filter((n) => index.entityExists(n.id)).slice(0, 12);
    for (const o of [...index.state.occurrences.values()].sort((a, b) => b.seq - a.seq).slice(0, 15)) [...o.actors, ...o.affected, ...o.locations].forEach((x) => ids.add(x));
    for (const s of this.activePlan()?.steps || []) if (s.status !== 'invalidated') [...s.actors, ...(s.targets || [])].forEach((x) => ids.add(x));
    const tick = index.state.clock.lo;
    for (const h of pendingHard(pack, index.state)) if (h.lo <= tick + this.settings.horizonMinutes) h.event.outcomes.forEach((o) => ids.add(o.entity_id));
    // One line per entry ("id | name | aliases | kind"): half the size of objects.
    const ent = (e: { id: string; name: string; aliases?: string[]; kind: string }) => `${e.id} | ${e.name} | ${(e.aliases || []).join(', ')} | ${e.kind}${opts.notes ? ` | ${index.entityNote(e.id)}` : ''}`;
    const all = [...pack.entities.values(), ...index.state.runtimeEntities.values()];
    return {
      entities_format: opts.notes ? 'id | name | aliases | kind | description' : 'id | name | aliases | kind',
      entities_note: `Entities relevant to this text (${ids.size} of ${all.length} known). For any other known person, place or thing use its exact name; the engine resolves it.`,
      entities: all.filter((e) => ids.has(e.id)).map(ent),
      ...(called.length || denied.length ? {
        names_note: 'Words the story already uses for someone (found in earlier messages; the player\'s own word marked): they mean that one, unless the text clearly means someone else. Words listed as "not" never mean that one.',
        names: [...called.map((n) => `「${n.words}」 = ${n.id} | ${index.entityName(n.id)}${n.source === 'ui' ? " (the player's word)" : ''}`), ...denied.map((n) => `「${n.words}」 not ${n.id} | ${index.entityName(n.id)} (the player's word)`)],
      } : {}),
      predicates: [...pack.predicates.values()].map((p) => `${p.id} (${p.value_type}${p.allowed_values?.length ? `: ${p.allowed_values.join('/')}` : ''}): ${p.description}`),
    };
  }

  /** Candidate occurrences offered to discovery/extraction models (they map indirect references to ids). */
  private occurrenceCatalogue(index: WorldIndex, text: string, limit = 40) {
    const hits = new Set(index.semanticSearch(text, limit, 0.8).map((h) => h.occurrenceId));
    for (const m of index.scanEntities(text)) for (const o of index.occurrencesForEntity(m.id)) hits.add(o);
    // recent actual occurrences (indirect references usually point at recent history)
    const recent = [...index.state.occurrences.values()].sort((a, b) => b.seq - a.seq).slice(0, 15);
    for (const o of recent) hits.add(o.occurrenceId);
    return [...hits].slice(0, limit).map((id) => { const o = index.state.occurrences.get(id)!; return { id, title: o.title, time: occurrenceTime(o), refPhrases: o.refPhrases }; });
  }

  async extractUser(entry: SourceEntry, index: WorldIndex, signal?: AbortSignal, operationId = 'reconcile'): Promise<Interpretation> {
    const pack = index.pack;
    const tick = index.state.clock.lo;
    const opportunities = this.opportunities(index, tick).map((o) => ({ event_id: o.id, title: o.title, hook: o.hook }));
    // The identity this message was written with (an older message is never read with a newer Persona).
    const prof = this.profileFor(entry);
    const persona = prof ? { name: prof.profile.personaName, description: prof.profile.personaText } : this.persona();
    const oocParts = this.ooc(entry.text).ooc;
    // a time leap that cannot be used sends the message back before any model call
    const origin = this.campaign()?.binding.originDate || parseOriginLabel(pack.pack.calendar.origin_label) || null;
    const leap = parseLeap(entry.text, origin);
    const leapWhy = leap ? leapProblem(leap, tick, origin) : null;
    if (leapWhy) throw new EngineError('invalid_input', leapWhy);
    const groups = prof ? recognitionGroups(index, prof.profile) : [];
    // the people with the player character where the last reply ended: the message's words are most likely about them
    // (live: the reply's 「寸头混混」 was nobody the next message's 「那个寸头」 could be read as)
    const present = this.presentBefore(entry, index);
    const extractPrompt = groups.length ? `${analysisPrompt(this.host.promptPolicy?.(),'extract_user')}\n${EXTRACT_GROUPS_NOTE}` : analysisPrompt(this.host.promptPolicy?.(),'extract_user');
    const anchor = calendarAnchor(tick, origin);
    const extractInput = {
      message: entry.text,
      ...(oocParts.length ? { ooc_parts: oocParts } : {}),
      persona,
      current_time: { label: formatTick(tick, origin), ...fromTick(tick), ...(anchor ? { calendar_anchor: anchor } : {}) },
      ...this.currentFrameInput(index, tick),
      registry: this.registry(index, entry.text, [...(prof ? [prof.profile.playerId] : []), ...peopleOfNow(index), ...present]),
      occurrences: this.occurrenceCatalogue(index, entry.text),
      opportunities,
      ...(prof ? { engagement_context: this.engagementContext(index, prof.profile, tick) } : {}),
      ...(groups.length ? { recognition_groups: groups.map((g, i) => ({ id: `g${i + 1}`, who: g.who })) } : {}),
      fight_now: fightNowInput(index),
    };
    const out = await this.withTimeout(callStructured<ExtractUserOut>(this.host.model, 'extract_user', extractPrompt, extractInput,
      { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: outputBudget(entry.text) }), this.settings.taskTimeoutMs * 4, signal);
    // a reference's candidate is an id; one written as a name made into an id is the one entity it names (live, the
    // silver-haired nun was "index-librorum-prohibitorum", an alias of 茵蒂克丝 as an id, and so nobody)
    for (const r of out.references || []) if (r.candidates) r.candidates = uniq(r.candidates.map((x) => candidateId(index, String(x))).filter((x): x is Id => !!x));
    const warnings: string[] = [];
    // the time a time skip in the message moves to: what it says is at that time (words of 称呼 unused since are over)
    const jumpOf = (s: ExtractUserOut['statements'][number]): number | null => {
      const to = s.kind === 'time_proposal' && s.time && Number.isInteger(s.time.day) && Number.isInteger(s.time.minute) && s.time.minute >= 0 && s.time.minute < 1440 ? toTick(s.time) : null;
      return to !== null && to > tick && to - tick <= MAX_TIME_JUMP_MINUTES ? to : null;
    };
    const at = leap?.target ?? Math.max(tick, ...out.statements.filter((s) => quoteInText(s.quote, entry.text)).map(jumpOf).filter((x): x is number => x !== null));
    // 称呼 (names.ts): whom the message's words mean as its reading found them — a reference with one candidate, by
    // words that are not already a name of theirs (never a pronoun) — and who the fight's newcomers are. Written with
    // the message; this message's later steps and every step after it look words up through them (whoIs).
    const refsOne = out.references.filter((r) => r.kind === 'entity' && r.candidates?.length === 1 && index.entityExists(r.candidates[0]) && quoteInText(r.quote, entry.text));
    const read = refsOne.map((r) => ({ r, b: bindingFrom(r.phrase, r.candidates![0], r.quote, 'player') })).filter((x): x is { r: typeof refsOne[number]; b: NameBinding } => !!x.b);
    const known = read.map((x) => x.b);
    const names: NameBinding[] = read.filter((x) => bindable(index, x.r.mode, x.r.ref_kind, x.b.words, x.b.id)).map((x) => x.b);
    // 战斗: the fight as this message starts, goes on with or ends it (combat/message.ts); someone it brings in without
    // a name may be a person of the world, something in it a thing of the setting (combat/who.ts). Outside a fight the
    // people it describes whom the reading could not say are asked about too (live: a thug with 滨面's gun, no fight yet).
    const fightIn: FightOut = out.fight && out.fight.state !== 'none' ? out.fight : { ...(out.fight || {}), state: 'none' };
    if (fightIn.state === 'none') {
      const had = fightIn.new_people || [];
      const unsaid = out.references.filter((r) => r.kind === 'entity' && r.ref_kind === 'person' && r.mode === 'indirect' && !(r.candidates || []).length && quoteInText(r.quote, entry.text)
        && !had.some((p) => String(p.quote || '').includes(r.phrase) || String(r.quote).includes(String(p.name || ''))));
      if (unsaid.length) fightIn.new_people = [...had, ...unsaid.map((r) => ({ name: r.phrase, description: r.phrase, quote: r.quote }))];
    }
    const who = await identifyInFight({
      port: this.host.model, index, fight: fightIn, text: entry.text, timeLabel: formatTick(tick, origin), lore: await this.gameLore(),
      near: uniq([...present, ...peopleOfNow(index), ...(extractInput.registry.entities as string[]).map((l) => l.split(' | ')[0])]), signal, operationId, log: (l) => this.debugLog('task', l),
      player: prof ? { id: prof.profile.playerId } : null, known, at,
    });
    warnings.push(...who.notes);
    names.push(...who.names);
    // someone a fact the player asserts names is whom its words mean (live: 「一个金发混混手持女式手枪」 wrote the gun's
    // holder as the words "金发混混", nobody, while the fight knew him as 滨面); a value that names nobody is no fact
    const entityValue = (x: unknown): Id | null => index.whoOne(x, { text: entry.text, extra: names, at });
    for (const s of out.statements) if (s.kind === 'asserted_fact') s.facts = (s.facts || []).flatMap((f) => {
      const p = pack.predicates.get(f.predicate), eid = entityValue(f.entity_id);
      if (!p || !eid) return [];
      if (p.value_type !== 'entity_ref' && p.value_type !== 'entity_set') return [{ ...f, entity_id: eid }];
      const ids = (Array.isArray(f.value) ? f.value : [f.value]).map(entityValue);
      if (!ids.length || ids.some((x) => !x)) { warnings.push(`assertion "${s.quote}": ${eid}.${f.predicate} = ${JSON.stringify(f.value)} names no known entity (left out)`); return []; }
      return [{ ...f, entity_id: eid, value: (p.value_type === 'entity_ref' ? ids[0]! : uniq(ids as Id[])) as never }];
    });
    // how long each fact the player asserts holds (ends.ts): only the facts that become records
    const asserted = out.statements.filter((s) => s.kind === 'asserted_fact' && !s.ambiguous && quoteInText(s.quote, entry.text)).flatMap((s) => s.facts || [])
      .filter((f) => pack.predicates.get(f.predicate) && pack.predicates.get(f.predicate)!.value_type !== 'entity_set' && index.entityExists(f.entity_id));
    await this.settleEnds('extract_user', extractPrompt, extractInput, out, asserted.map((f) => ({ get: () => f.until, set: (u: Until) => { f.until = u; }, text: `${f.entity_id}.${f.predicate} = ${JSON.stringify(f.value)}` })),
      pack, index, signal, operationId, 'the player message');
    const records: RecordDraft[] = [];
    const intents: Interpretation['intents'] = [];
    const configRequests: string[] = [];
    const declines: string[] = [];
    let timeJumpTo: number | undefined;
    const st: StoryTime = { lo: tick, hi: tick, precision: 'minute' };
    const due = pendingHard(pack, index.state).filter((h) => isDue(h, tick));
    for (const s of out.statements) {
      if (!quoteInText(s.quote, entry.text)) { warnings.push(`statement ignored (quote not found): ${s.summary}`); continue; }
      // an OOC direction ("if C, then D") is not something the player character does or says, and never an intent
      // shown to the GM as story (the GM gets it as a hidden note)
      if (s.kind === 'ooc_direction' || (['attempted_action', 'spoken_dialogue', 'hypothetical', 'belief'].includes(s.kind) && oocParts.some((o) => quoteInText(s.quote, o)))) continue;
      const src = [{ messageId: entry.messageId, variantId: entry.variantId, contentHash: entry.contentHash, spans: [{ quote: s.quote }] }];
      if (s.kind === 'asserted_fact' && !s.ambiguous) {
        const deltas = [];
        for (const f of s.facts || []) {
          const p = pack.predicates.get(f.predicate);
          if (!p || !index.entityExists(f.entity_id)) continue;
          // configuration conflict: a literal assertion against an already-due HARD outcome
          const hardDueConflict = due.some((h) => h.event.outcomes.some((o) => o.entity_id === f.entity_id && o.predicate === f.predicate && !valuesEqual(o.value, f.value)));
          if (hardDueConflict) {
            configRequests.push(`Assertion "${s.quote}" conflicts with a due HARD requirement; it was not applied. Disable the engine or change the pack binding in settings to alter the contract.`);
            continue;
          }
          // an entity set: what the player asserts joins it
          deltas.push(p.value_type === 'entity_set' ? { op: 'add' as const, entity_id: f.entity_id, predicate: f.predicate, value: f.value }
            : withUntil({ op: 'set' as const, entity_id: f.entity_id, predicate: f.predicate, value: f.value }, f.until as Until | undefined));
        }
        if (deltas.length) records.push({ recordId: newId('rec'), kind: 'user_assertion', storyTime: st, sourceRefs: src, factsSetOrUnset: deltas, eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, summary: `User asserted: ${s.summary}`, evidenceKind: 'direct' });
        else intents.push({ quote: s.quote, summary: s.summary });
      } else if (s.kind === 'participation_decline' && s.event_id && pack.events.has(s.event_id)) {
        declines.push(s.event_id);
        records.push({ recordId: newId('rec'), kind: 'participation_decline', storyTime: st, sourceRefs: src, factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, summary: `Player declined to take part in ${pack.events.get(s.event_id)!.title}`, evidenceKind: 'direct', declinedEventId: s.event_id });
      } else if (s.kind === 'engagement') {
        const rec = engagementRecord(s, index, tick, src, { sideLines: this.campaign()?.sideLines });
        if (rec) records.push(rec);
        else warnings.push(`engagement statement ignored (unknown scope ${s.scope_kind}:${s.scope_ref}): ${s.summary}`);
        intents.push({ quote: s.quote, summary: `[${s.stance || 'engagement'}] ${s.summary}` });
      } else if (s.kind === 'time_proposal') {
        intents.push({ quote: s.quote, summary: `[${s.kind}] ${s.summary}` });
        // the target time, so the GM can be told which canon events begin during the jump
        const to = jumpOf(s);
        if (to !== null) timeJumpTo = Math.max(timeJumpTo ?? tick, to);
      } else if (s.kind === 'ooc_config_request') {
        configRequests.push(`Out-of-character request "${s.quote}" was not applied to the engine. Use 世界织机 settings to change the binding or disable it.`);
      } else {
        intents.push({ quote: s.quote, summary: `[${s.kind}] ${s.summary}` });
      }
    }
    const fight = fightFromMessage(out.fight, index, entry.text, [{ messageId: entry.messageId, variantId: entry.variantId, contentHash: entry.contentHash, spans: [] }], st, prof?.profile.playerId ?? null, names, at);
    records.push(...fight.records);
    warnings.push(...fight.warnings);
    const named = namingRecord(names, { lo: at, hi: at, precision: 'minute' }, [{ messageId: entry.messageId, variantId: entry.variantId, contentHash: entry.contentHash, spans: [] }], (id) => index.entityName(id), (id) => index.entityKind(id));
    if (named) records.push(named);
    const refs: RefInput[] = out.references.map((r, i) => ({ id: `u${i + 1}`, quote: r.quote, phrase: r.phrase, kind: r.kind, assertion: 'user_input', temporal: r.kind === 'event' ? 'past' : 'present', candidates: r.candidates }));
    const interp: Interpretation = {
      key: baseKey(entry), messageId: entry.messageId, variantId: entry.variantId, contentHash: entry.contentHash, role: 'user', commitId: newId('cmt'),
      createdAt: this.host.now(), origin: 'extraction', records, intents, ...(leap?.target ? { leapTo: leap.target, timeJumpTo: leap.target, ...(leap.final ? { leapFinal: leap.final } : {}) } : timeJumpTo != null ? { timeJumpTo } : {}), stateClaims: [], playerActions: [], dependsOn: [], sceneEnd: null, flashback: false,
      sceneEntities: uniq([...(out.scene_entities || []).filter((x) => index.entityExists(x)), ...out.statements.flatMap((s) => (s.entities || []).filter((x) => index.entityExists(x)))]),
      offscreenBasis: [], warnings, configRequests, declines, basisStateHash: undefined,
      ...(groups.length && out.scene_groups !== undefined ? { sceneGroups: groupNames(groups, out.scene_groups) } : {}),
    };
    (interp as Interpretation & { refs?: RefInput[] }).refs = refs;
    return interp;
  }

  /** The people with the player character where the reply before a message ended (its review's present). */
  private presentBefore(entry: SourceEntry, index: WorldIndex): Id[] {
    const c = this.campaign();
    if (!c) return [];
    const tr = this.host.readTranscript().filter((e) => e.role !== 'system');
    const i = tr.findIndex((e) => e.messageId === entry.messageId);
    const prev = (i < 0 ? tr : tr.slice(0, i)).reverse().find((e) => e.role === 'gm');
    return prev ? this.sceneView(interpretationsFor(c.interpretations, baseKey(prev))[0], index)?.present?.filter(id => index.entityExists(id)) || [] : [];
  }

  /** What an interpretation was validated against: the state before its message, and what the earlier messages had
   *  told about the entities it is about (replay.ts: the fast path and scopeHolds). */
  private stampBasis(interp: Interpretation, index: WorldIndex, text: string) {
    const named = uniq(index.scanEntities(text).map((m) => m.id)).filter((x) => !interp.sceneEntities.includes(x));
    if (named.length) interp.named = named;
    const rawState = unprojectedState(index);
    interp.basisStateHash = stateHash(rawState);
    interp.basisScope = scopeOf(rawState, interp);
  }

  private async interpretMessage(entry: SourceEntry, idx: number, entries: SourceEntry[], r: ReplayResult, signal: AbortSignal | undefined, reevalReasons: string[] | null, accept = false): Promise<Interpretation> {
    const pack = this.pack();
    const index = this.readIndex(pack, r.state);
    if (entry.role === 'user') {
      const i = await this.extractUser(entry, index, signal);
      this.stampBasis(i, index, entry.text);
      return i;
    }
    // GM message: retained/extracted review against the current prefix.
    let userEntry: SourceEntry | null = null;
    for (let k = idx - 1; k >= 0; k--) if (entries[k].role === 'user') { userEntry = entries[k]; break; }
    const prevGm = (() => { for (let k = idx - 1; k >= 0; k--) if (entries[k].role === 'gm') return entries[k]; return null; })();
    const prevPresent = prevGm ? this.sceneView(interpretationsFor(this.campaign()!.interpretations, baseKey(prevGm))[0], index)?.present || [] : [];
    // the reply to a time leap is checked with the leap staged again (its plan and the canon events it crosses)
    const uInterp = userEntry ? interpretationsFor(this.campaign()!.interpretations, baseKey(userEntry)).find((x) => x.role === 'user') : null;
    const leapTo = uInterp?.leapTo && uInterp.leapTo > r.state.clock.lo && entries[idx - 1]?.role === 'user' ? uInterp.leapTo : null;
    const lp = leapTo ? await this.stageLeap(index, userEntry!, leapTo, uInterp?.leapFinal ?? null, signal, 'reconcile') : null;
    const rIndex = lp ? lp.index : index;
    const review = await this.reviewCandidate({
      retainedFloor:idx,text: entry.text, index: rIndex, userEntry, operationId: 'reconcile', signal, mode: 'retained', plan: null, forced: false,
      sceneSeeds: prevGm ? (interpretationsFor(this.campaign()!.interpretations, baseKey(prevGm))[0]?.sceneEntities || []) : [], reevalReasons,
      stagedNotes: lp?.notes || [], stagedHard: lp?.stagedHard, leapTo, accept,
    });
    const gate = review.gate;
    // Deterministic agency check after a source edit: narrated player actions must still be
    // authorized by the (edited) user message; otherwise the retained reply is an editorial conflict.
    const sourceChanged = (reevalReasons || []).some((x) => /authorized|content changed|no longer in the selected transcript/.test(x));
    const rawPlayerActs = review.evaluation.player_actions || [];
    const lostAuth = (a: { quote: string }) => rawPlayerActs.some((r) => r.quote === a.quote && !!r.authorized_by_quote);
    const inCombatRetained = Boolean(review.evaluation.fight?.starts);
    const unauthorized = sourceChanged && !leapTo
      ? gate.playerActions.find((a) => !a.authorizedBy && (lostAuth(a) || !voiceAllowsForPacing(playerVoice(this.settings.playerVoice), a.category, this.pacing(), inCombatRetained, a.quote)))
      : undefined;
    if (unauthorized && !accept) gate.violations.unshift(`Narrated player action "${unauthorized.quote}" is not authorized by the edited user message, and no separate cause is described.`);
    const conflict = !accept && (review.evaluation.decision === 'conflict' || gate.violations.length > 0);
    const interp = this.interpretationFromGate(entry.messageId, entry.variantId, entry.contentHash, gate, review, rIndex, userEntry, r.state.clock.lo, 'retained_reeval', newId('cmt'));
    this.stampBasis(interp, index, review.text);
    // The plan the reply is settled with is the one of its own time: the one it was written under where that is
    // known and still kept; for the newest reply the plan in force; for an older one none (the plan in force now was
    // made for the story after it, and its steps are not what happened then).
    const c = this.campaign()!;
    // (by the message and variant: an edit of its text leaves it the same reply)
    const writtenUnder = Object.keys(c.interpretations).filter((k) => k.startsWith(`${entry.messageId}:${entry.variantId}:`))
      .flatMap((k) => interpretationsFor(c.interpretations, k)).filter((x) => x.planId).sort((p, q) => p.createdAt - q.createdAt).pop()?.planId;
    const newest = !entries.slice(idx + 1).some((e) => e.role === 'gm');
    const plan = (writtenUnder ? c.planRevisions.find((p) => p.planId === writtenUnder) : null) || (newest && !writtenUnder ? this.activePlan() : null);
    if (plan) interp.planId = plan.planId;
    if (!reevalReasons) interp.origin = 'extraction';
    if (accept) interp.accepted = { waived: uniq([...(gate.waived || []), ...(unauthorized ? [`Narrated player action "${unauthorized.quote}" is not authorized by the user message.`] : []), ...(review.evaluation.decision === 'conflict' ? ['The review judged that the message cannot follow the history.'] : [])]) };
    if (conflict) {
      interp.conflict = { reason: (gate.violations[0] || 'The message cannot follow the edited prefix and describes no separate credible cause.').slice(0, 500), quote: undefined };
      interp.records = [];
    } else if (interp.sceneEnd && interp.sceneEnd.lo > r.state.clock.lo) {
      // GM time advance: adjudicate crossed events (deterministic/model) committed with this message.
      const adj = await adjudicateInterval({
        pack, state: this.overlay(rIndex.state, interp.records), fromExclusive: r.state.clock.lo, toInclusive: interp.sceneEnd.lo,
        exclude: new Set(interp.records.map((x) => x.packEventId).filter(Boolean) as string[]), port: this.host.model, plan, forcedAllowed: true,
        signal, operationId: 'reconcile', facts: review.facts, log: (l) => this.debugLog('task', l), companions: prevPresent.filter((id) => gate.present.includes(id)),
      });
      mergeClosingBeats(interp.records, adj.records, r.state);
      for (const ar of adj.records) ar.triggerCommitId = interp.commitId;
      interp.records.push(...adj.records);
      interp.offscreenBasis = adj.basis;
      if (lp) { for (const x of lp.records) x.triggerCommitId = interp.commitId; interp.records.unshift(...lp.records); }
      interp.records.push(this.timeAdvance(interp.sceneEnd, interp.commitId));
    }
    if (!interp.conflict) for (const x of await this.relationRecords(r.state, interp.records, signal, 'reconcile')) { x.triggerCommitId = interp.commitId; interp.records.push(x); }
    return interp;
  }

  /** The relation changes that the events these records settle make and this game has to work out (relate.ts), as
   *  records to go with them; none (and no model call) while every pair concerned still follows the original story. */
  private async relationRecords(state: WorldState, records: RecordDraft[], signal: AbortSignal | undefined, operationId: string): Promise<RecordDraft[]> {
    const settled = records.filter((r) => r.packEventId && r.disposition).map((r) => r.packEventId!);
    if (!settled.length) return [];
    const pack = this.pack();
    return settleRelations(this.host.model, pack, this.readIndex(pack, this.overlay(state, records)), settled, { signal, operationId, log: (l) => this.debugLog('task', l) });
  }

  /** A result recorded by hand (强制完成, 结束事件, 关联本局事件, 重新分析 with an after story) carries what it does to the
   *  relations this game has to work out (undone with it). */
  private async withRelations(rec: RecordDraft, operationId: string): Promise<RecordDraft> {
    const changes = (await this.relationRecords(this.current!.replay.state, [rec], undefined, operationId)).flatMap((r) => r.relations || []);
    return changes.length ? { ...rec, relations: [...(rec.relations || []), ...changes] } : rec;
  }

  /** Horae's story time at the end of the previous reply as a tick, when it is usable: a new reply (not a
   *  swipe/regenerate/continue), Horae fresh, a calendar date, later than the engine clock and at most 3 days ahead. */
  private horaeTick(clock: number): number | null {
    if (!this.settings.followTrackerTime || this.inOtherFrame()) return null;
    const h = this.horaeTimeHint().horae_time;
    const origin = this.campaign()?.binding.originDate || null;
    if (!h || !origin) return null;
    const m = h.match(/(\d{3,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\D*?(\d{1,2})[:：](\d{2})/);
    if (!m) return null;
    const t = parseDateLabel(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`, origin);
    return t !== null && t > clock && t <= clock + 3 * 1440 && !this.againstLatestClock(t) ? t : null;
  }

  /** Horae's time for the latest reply is later than that reply's own text allows (live: Horae 08:50 for a reply whose
   *  phone said 八点二十出头 — the story model's state block ran ahead of its prose): not followed. The bound is what the
   *  checked time evidence of that reply accounts for, kept with it (scenetime.ts). */
  private againstLatestClock(t: number): boolean {
    const last = this.current?.replay.applied.filter((x) => x.interp.role === 'gm').slice(-1)[0]?.interp;
    return typeof last?.timeBound === 'number' && t > last.timeBound;
  }

  /** Story time as the player sees it: the engine clock, or Horae's time for the latest reply when Horae is fresh
   *  and up to 3 days ahead (the reviewer can misjudge a reply's end — live: "12:10" recorded as 00:10 — and the
   *  engine only catches up at the next turn). Used for the timeline's "now" and the GM's current time. */
  cardTick(floor?:number):number|null{
    const c=this.campaign(),origin=c?.binding.originDate;
    if(!origin||!this.host.cardDate)return null;
    const date=this.host.cardDate(floor);
    return date?parseDateLabel(date,origin):null;
  }
  private advancingDate(clock:number,floor?:number){
    const t=this.cardTick(floor);
    return t!==null&&t>=clock&&t<=clock+4320?t:null;
  }
  storyNow(): number | null {
    const st = this.current?.replay.state;
    if (!st) return null;
    const clock = st.clock.lo;
    if(this.inOtherFrame())return clock;
    const actual=this.advancingDate(clock);
    if(actual!==null)return actual;
    if (!this.settings.followTrackerTime) return clock;
    try {
      const h = this.host.sceneTracker?.status();
      const origin = this.campaign()?.binding.originDate || null;
      if (!h?.available || h.busy || h.staleIndexes.length || !h.scene?.time || !origin) return clock;
      const m = [h.scene.date, h.scene.time].filter(Boolean).join(' ').match(/(\d{3,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\D*?(\d{1,2})[:：](\d{2})/);
      if (!m) return clock;
      const t = parseDateLabel(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`, origin);
      return t !== null && t > clock && t <= clock + 3 * 1440 && !this.againstLatestClock(t) ? t : clock;
    } catch { return clock; }
  }

  /** Horae's story time at the end of the previous reply (supporting evidence for the reviewer's scene_end). */
  private horaeTimeHint(): { horae_time?: string } {
    try {
      const st = this.host.sceneTracker?.status();
      // swipe/regenerate/continue: Horae's latest state already includes the reply being replaced
      if (this.opActive?.op !== 'normal' || this.inOtherFrame()) return {};
      if (!st?.available || st.busy || st.staleIndexes.length || !st.scene?.time) return {};
      const hint = [st.scene.date, st.scene.time].filter(Boolean).join(' ');
      const clock = this.current?.replay.state.clock.lo;
      const origin = this.campaign()?.binding.originDate || null;
      const m = hint.match(/(\d{3,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\D*?(\d{1,2})[:：](\d{2})/);
      const t = m && origin ? parseDateLabel(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`, origin) : null;
      if (t !== null && clock !== undefined && this.againstLatestClock(t)) return {};
      return { horae_time: hint };
    } catch { return {}; }
  }

  private timeAdvance(end: StoryTime, commitId: string): RecordDraft {
    return { recordId: newId('rec'), kind: 'time_advance', storyTime: { lo: end.lo, hi: end.lo, precision: end.precision }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, summary: `Story time advanced to ${formatStoryTime(end)}`, evidenceKind: 'direct', triggerCommitId: commitId };
  }

  private overlay(state: WorldState, records: RecordDraft[]): WorldState {
    const pack = this.pack();
    const recs: LedgerRecord[] = [...state.records];
    let seq = state.lastSeq;
    for (const r of records) recs.push({ ...r, sequence: ++seq, branchId: 'stage', commitId: 'stage' });
    // reduce from scratch keeps the committed state immutable
    return replayRecords(pack, recs);
  }

  /** 角色盘算: what the people in the scene who think before they act make of this moment and do in the reply (one
   *  call for all of them, at most MIND_PLAN_MAX), as the GM's CHARACTER PLANS section; '' when there is nobody to plan
   *  for or the call failed (the reply goes ahead without it). Who is decided here: the pack's people with a 思考方式
   *  other than "rarely" who are in the scene or whom the player's message involves (named, referred to, or in the scene
   *  it sets), those it involves first. */
  private fighterName(index: WorldIndex, profile: PlayerProfile | null, id: Id): string {
    return profile && id === profile.playerId ? profile.personaName : index.entityName(id);
  }

  /** The lorebook as this game has it: entries the world check rewrote or disabled, and its additions. */
  private async gameLore(): Promise<LoreEntry[]> {
    const raw = this.host.lore ? await this.host.lore.entries().catch(() => [] as LoreEntry[]) : [];
    const scan = this.loreScan();
    const out: LoreEntry[] = [];
    for (const e of raw) {
      const o = scan?.overrides.get(`${e.book}|${e.uid}`);
      if (o?.action === 'disable') continue;
      out.push(o?.action === 'replace' ? { ...e, content: o.content } : e);
    }
    for (const a of scan?.additions || []) out.push({ book: 'canon-engine', uid: a.id, title: a.title, keys: a.keys, secondary: [], secondaryLogic: null, constant: false, disabled: false, caseSensitive: null, wholeWords: null, content: a.content });
    return out;
  }

  /** 战斗分析 of this turn: what only the engine knows (the lorebook as this game has it, the Persona, the scene) for combat/judge.ts. */
  private async judge(index: WorldIndex, profile: PlayerProfile | null, userEntry: SourceEntry | null, userInterp: Interpretation | null, prevGm: SourceEntry | null, prevGmInterp: Interpretation | null, tick: number, signal: AbortSignal, operationId: string): Promise<Ruling | null> {
    const places = uniq([...(userInterp?.sceneEntities || []), ...(prevGmInterp?.sceneEntities || [])]).filter((id) => index.entityKind(id) === 'place');
    const told = (userInterp?.records || []).filter((r) => r.kind === 'user_assertion').map((r) => `established: ${r.summary.replace(/^User asserted: /, '')}`);
    return judgeFight({
      port: this.host.model, index, overlay: (records) => this.readIndex(index.pack, this.overlay(index.state, records)),
      playerId: profile?.playerId ?? null, personaName: profile?.personaName || '', personaText: profile?.personaText || '',
      playerPublic: profile?.publicIdentity || '',
      lore: await this.gameLore(),
      playerMessage: userEntry ? this.ooc(userEntry.text).story : '',
      statements: [...told, ...(userInterp?.intents || []).map((i) => i.summary)],
      recent: prevGm ? prevGm.text.slice(-2000) : '', timeLabel: formatTick(tick, this.campaign()?.binding.originDate || null),
      // who is here: as the last reply left it, and whoever the player's message has with them (live: a friend the
      // player was out shopping with in the first message was nobody present, and could not step in)
      places, present: uniq([...(prevGmInterp?.present || []), ...(userInterp?.sceneEntities || []).filter((id) => index.entityKind(id) === 'person')]),
      settings: { maxDepth: this.settings.combatMaxDepth ?? DEFAULT_COMBAT.maxDepth, fullDepth: this.settings.combatFullDepth ?? DEFAULT_COMBAT.fullDepth, budgetChars: this.settings.combatBudgetChars ?? DEFAULT_COMBAT.budgetChars },
      signal, operationId, log: (l) => this.debugLog('task', l),
    });
  }

  private async planMinds(index: WorldIndex, retrieval: Retrieval, context: () => string, userEntry: SourceEntry, prevGm: SourceEntry | null, playerName: string, involved: Id[], signal: AbortSignal, operationId: string, offscreenAgendas?: readonly PersonalAgenda[]): Promise<string> {
    const userText = this.ooc(userEntry.text).story;
    const named = new Set([...index.scanEntities(userText).map((m) => m.id), ...involved]);
    const people = selectMindPlanTargets(index, retrieval, named);
    if (!people.length) return '';
    const allLinks = index.identityLinksNow();
    const inScene = (id: Id) => !!retrieval.entities.get(id)?.has('scene');
    const agendaByCluster = new Map<string, { goal: string; progress: string; nextMove: string; privatePlan: string }>();
    for (const a of offscreenAgendas || []) {
      if (!a.active) continue;
      const ck = a.clusterKey || mindClusterKey(index, a.entityId);
      if (!agendaByCluster.has(ck)) {
        agendaByCluster.set(ck, { goal: a.goal, progress: a.progress, nextMove: a.nextMove, privatePlan: a.privatePlan });
      }
    }
    try {
      const out = await this.withTimeout(callStructured<MindOut>(this.host.model, 'mind', analysisPrompt(this.host.promptPolicy?.(),'mind'), {
        people: people.map(({ id, mind, cluster }) => {
          const n = READ_PEOPLE(index, id).nature?.version;
          const repBody = new Set(index.bodyClusterOf(id));
          const otherIdentities = cluster.filter((m) => m !== id).map((m) => {
            const direct = allLinks.find((l) => (l.a === id && l.b === m) || (l.a === m && l.b === id));
            const mode = direct ? direct.mode : (repBody.has(m) ? 'same_body' : 'linked_mind');
            const secrecy = direct ? direct.secrecy : 'secret';
            const on = READ_PEOPLE(index, m).nature?.version;
            const desc = index.pack.entities.get(m)?.static_description || index.state.runtimeEntities.get(m)?.description || '';
            return {
              id: m,
              name: index.entityName(m),
              mode,
              in_scene: inScene(m) || named.has(m),
              secrecy,
              ...(desc ? { description: desc.slice(0, 300) } : {}),
              ...(on ? { nature: [on.habits, on.uses, on.limits].filter(Boolean).join(' ') } : {}),
            };
          });
          const agenda = agendaByCluster.get(mindClusterKey(index, id));
          return {
            id,
            name: index.entityName(id),
            description: index.pack.entities.get(id)?.static_description || index.state.runtimeEntities.get(id)?.description || '',
            mind: { deliberation: DELIBERATION_TEXT[mind.deliberation], sharpness: mind.sharpness, ...Object.fromEntries(MIND_FIELDS.filter(([k]) => mind[k]?.trim()).map(([k, label]) => [label, mind[k]!.trim()])) },
            ...(n ? { nature: [n.habits, n.uses, n.limits].filter(Boolean).join(' ') } : {}),
            ...(otherIdentities.length ? { other_identities: otherIdentities } : {}),
            ...(agenda ? { offscreen_agenda: agenda } : {}),
          };
        }),
        context: context(),
        last_reply: prevGm ? prevGm.text.slice(-3000) : '',
        player_message: userText,
        player_character: playerName,
      }, { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 6000 }), this.settings.taskTimeoutMs * 2, signal);
      return mindsSection(index, people.map((p) => p.id), out);
    } catch (e) {
      if (e instanceof EngineError && e.kind === 'cancelled') throw e;
      this.rejects.push(`mind: no character plans this turn (${(e as Error).message.slice(0, 160)})`);
      return '';
    }
  }

  /** Whether the people with the player know their next canon events in advance: asked once per (event, person) and
   *  kept; without an answer the GM gets both cases. */
  private async judgeForeknowledge(list: import('./integration').CompanionEvent[], signal: AbortSignal, operationId: string): Promise<void> {
    const c = this.campaign();
    if (!c || !list.length) return;
    const index = this.current!.index;
    const pairOf = (x: (typeof list)[number]) => ({ person: index.entityName(x.personId), event: x.event.title, original_summary: x.event.summary, cause: causeOf(x.event) });
    // a judgement about the pack's story alone: one a game before made for the same pair is taken (memo.ts)
    const m = this.memo();
    await m?.asking('foreknow', PROMPTS.foreknow);
    const keyOf = (x: (typeof list)[number]) => memoKey('foreknow', PROMPTS.foreknow, pairOf(x));
    const todo: typeof list = [];
    for (const x of list.filter((y) => !c.foreknowledge?.[foreknowKey(y)])) {
      const got = m ? await m.get<{ knows: boolean; how: string }>(keyOf(x)) : undefined;
      if (got) (c.foreknowledge ||= {})[foreknowKey(x)] = got;
      else todo.push(x);
    }
    if (!todo.length) return;
    try {
      const out = await this.withTimeout(callStructured<{ judgements: { id: string; knows: boolean; how?: string }[] }>(this.host.model, 'foreknow', PROMPTS.foreknow, {
        pairs: todo.map((x, i) => ({ id: `k${i + 1}`, ...pairOf(x) })),
      }, { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 1500 }), this.settings.taskTimeoutMs * 2, signal);
      c.foreknowledge ||= {};
      for (const j of out.judgements) {
        const x = todo[Number(String(j.id).replace(/^k/, '')) - 1];
        if (!x) continue;
        const v = { knows: !!j.knows, how: String(j.how || '').slice(0, 80) };
        c.foreknowledge[foreknowKey(x)] = v;
        await m?.put(keyOf(x), v, 'foreknow');
      }
      await this.flushMemo();
    } catch (e) {
      if (e instanceof EngineError && e.kind === 'cancelled') throw e;
      this.rejects.push(`foreknow: not judged this turn (${(e as Error).message.slice(0, 160)})`);
    }
  }

  /** Time leap: the leap plan (what the player's description changes; one model call), then every crossed canon event
   *  settled in time order — the planned ones as planned, the rest by the ordinary offscreen adjudication. The result
   *  is staged for the reply (committed with it). A HARD event the description rules out sends the message back. */
  private async stageLeap(index: WorldIndex, userEntry: SourceEntry, leapTo: number, leapFinal: number | null, signal: AbortSignal | undefined, operationId: string): Promise<{
    records: RecordDraft[]; stagedHard: Map<Id, import('../domain/types').Occurrence>; notes: string[]; section: string; index: WorldIndex; plan: CheckedLeapPlan;
  }> {
    const pack = index.pack;
    const clock = index.state.clock.lo;
    const origin = this.campaign()?.binding.originDate || null;
    const list = leapEvents(pack, index.state, clock, leapTo);
    const prof = this.campaign()?.integration ? this.profileFor(userEntry) : null;
    let plan: CheckedLeapPlan = { decisions: new Map(), mention: [], impossible: [], landing: '', life: [], dropped: [] };
    if (list.length) {
      const persona = prof ? { name: prof.profile.personaName, description: prof.profile.personaText } : this.persona();
      const parts = this.ooc(userEntry.text);
      const eng = engagementView(index.state, pack, { sideLines: this.campaign()?.sideLines });
      const focus = new Set([...index.scanEntities(parts.story).map((m) => m.id), ...(prof ? [prof.profile.playerId, ...playedProfile(index, prof.profile).relationships.filter((r) => !r.ended).map((r) => r.entityId), ...prof.profile.affiliations.map((a) => a.entityId)].filter(Boolean) as Id[] : [])]);
      // the events go to the planner in batches it can read in full (each with its summary), planned side by side;
      // what one batch's decisions do to a later event is worked out by the adjudication below (its preconditions)
      const batches = leapBatches(list);
      const outs = await Promise.all(batches.map((b, i) => this.withTimeout(callStructured<LeapPlanOut>(this.host.model, 'leap', PROMPTS.leap, {
        from: formatTick(clock, origin), to: formatTick(leapTo, origin),
        ...(leapFinal ? { chapter: { final: formatTick(leapFinal, origin), note: 'this reply covers only up to "to"; the player\'s message describes the whole leap to "final"' } } : {}),
        ...(batches.length > 1 ? { part: `${i + 1} of ${batches.length}` } : {}),
        player_message: leapText(parts.story),
        ...(parts.ooc.length ? { player_ooc: parts.ooc } : {}),
        persona,
        ...(prof ? { player: playerContext(index, prof.profile, clock, { historyLimit: 8 }) } : {}),
        recent_situation: this.recentSituation(index),
        decisions: eng.lines(clock),
        // the events the message can touch come first: those of what it names and of the player's links
        ...leapEventInput(index, b, origin, focus, prof?.profile.playerId ?? null),
      }, { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 8000 }), this.settings.taskTimeoutMs * 4, signal)));
      plan = checkLeapPlan(mergeLeapPlans(outs), pack, list);
      for (const d of plan.dropped) this.rejects.push(`leap: kept after a fix: dropped ${d}`);
      if (plan.impossible.length) {
        throw new EngineError('invalid_input', `Time leap sent back: what your message has the character do rules out HARD ${plan.impossible.map((x) => `"${x.title}" (${x.why})`).join('; ')}. HARD events always happen with their required result; rewrite the leap so they still can.`);
      }
    }
    const byId = new Map(list.map((x) => [x.id, x]));
    const playerId = prof?.profile.playerId ?? null;
    const decided = new Map([...plan.decisions].map(([id, d]) => [id, (s: WorldState) => leapRecord(pack, s, byId.get(id)!, d, playerId)] as const));
    const adj = await adjudicateInterval({
      pack, state: index.state, fromExclusive: clock, toInclusive: leapTo, exclude: new Set(), port: this.host.model, plan: this.activePlan(), forcedAllowed: true,
      signal, operationId, facts: this.recentSituation(index), log: (l) => this.debugLog('task', l), leap: { decided },
    });
    const leapIndex = this.readIndex(pack, this.overlay(index.state, adj.records));
    const settled = adj.records.filter((r) => r.packEventId && !plan.decisions.has(r.packEventId)).length;
    return {
      records: adj.records, stagedHard: adj.stagedHard, index: leapIndex, plan,
      notes: leapNotes(leapIndex, plan, list, adj.records, origin),
      section: leapSection({ index: leapIndex, from: clock, to: leapTo, final: leapFinal, origin, plan, list, settled, voice: playerVoice(this.settings.playerVoice) }),
    };
  }

  /** 时间跳跃 dialog: the chapters a leap from the story's current time to `final` is sent in (one reply each). */
  leapPlan(final: number): { from: number; chapters: import('./leap').LeapChapter[] } | null {
    const st = this.current?.replay.state;
    if (!st || !this.current) return null;
    const from = this.storyNow() ?? st.clock.lo;
    return final > from ? { from, chapters: leapChapters(this.current.index.pack, st, from, final) } : null;
  }

  /** 下一章: the leap the player's latest message is a chapter of, when its reply is in and the leap is not over. */
  pendingLeap(): { final: number; description: string } | null {
    const c = this.campaign();
    const st = this.current?.replay.state;
    if (!c || !st || this.current?.replay.issue) return null;
    const entries = this.host.readTranscript();
    const last = entries[entries.length - 1];
    if (!last || last.role !== 'gm') return null;
    let user: SourceEntry | null = null;
    for (let k = entries.length - 1; k >= 0; k--) if (entries[k].role === 'user') { user = entries[k]; break; }
    const ui = user ? interpretationsFor(c.interpretations, baseKey(user)).find((x) => x.role === 'user') : null;
    if (!ui?.leapFinal || ui.leapFinal <= st.clock.lo) return null;
    return { final: ui.leapFinal, description: leapText(user!.text) };
  }

  /** 0-cost deterministic auto-docking ("推进到下一件有事发生"): suggests the next meaningful time to leap to. */
  nextDock(spoilers = false): NextDockResult | null {
    const c = this.campaign();
    if (!c || !this.current) return null;
    const index = this.current.index;
    const st = this.current.replay.state;
    const now = this.storyNow() ?? st.clock.lo;
    const prof = this.playerProfile();
    const playerId = prof?.profile.playerId ?? index.playerId ?? null;
    const applied = this.current.replay.applied;
    const lastGm = [...applied].reverse().find((x) => x.interp.role === 'gm' && !x.interp.flashback)?.interp;
    const present = (lastGm?.present || []).filter((id) => index.entityExists(id));
    const order = c.originalOrder;
    const prog = order && c.originalLine?.length
      ? orderProgress(c.originalLine, order, applied, this.settings.orderLookahead ?? 2)
      : undefined;
    const doneOriginalIds = new Set<string>(prog?.done || []);
    if (order && prog && prog.start > 0) for (let i = 0; i < prog.start; i++) doneOriginalIds.add(order.ids[i]);
    const skippedOriginalIds = new Set<string>(prog?.skipped || []);
    const sStates = c.sideLines?.length
      ? sideLineStates(c.sideLines, applied, {
        passedOriginalIds: doneOriginalIds,
        doneOriginalIds,
        restart: order?.restart,
        evalCondition: (cond) => evalCondition(cond, st, index.pack, { tick: now }) === true,
        isUnavailable: (who) => this.entityUnavailable(index, now, who),
      })
      : undefined;
    let livingWorldBeats: LivingWorldDockBeat[] | undefined;
    if (this.livingWorldMode() !== 'off' && !c.nsfwMode) {
      const reduced = reduceLivingWorld(c.livingWorld, c.manifest, this.current.replay, now);
      const extraPlaces = this.visitedPlacesFromReplay(this.current.replay, index);
      const activeGuise = this.activePlayerGuise(index, playerId, present);
      const access = computePlayerAccess(index, playerId, prof?.profile ?? null, activeGuise, st, extraPlaces.length ? { extraPlaces } : undefined);
      livingWorldBeats = selectLivingWorldDockBeats(reduced, access, index, {
        prefs: c.livingWorld?.prefs,
        playerId,
        sideLines: c.sideLines,
        avoidedScopes: c.avoidedScopes,
        tick: now,
      });
    }
    return suggestNextDock({
      index,
      now,
      spoilers,
      playerId,
      profile: prof?.profile ?? null,
      present,
      focusEvents: c.focusEvents || [],
      avoidedScopes: c.avoidedScopes || [],
      originalLine: c.originalLine,
      doneOriginalIds,
      skippedOriginalIds,
      sideLines: c.sideLines,
      sideLineStates: sStates,
      livingWorldBeats,
    });
  }

  /** The recognition groups the reviewer saw at the end of a reply (stored by name for the next turn). */
  private sceneGroupsOf(index: WorldIndex, userEntry: SourceEntry | null, ids: string[]): { sceneGroups?: string[] } {
    const prof = this.campaign()?.integration ? this.profileFor(userEntry) : null;
    const groups = prof ? recognitionGroups(index, prof.profile) : [];
    return groups.length ? { sceneGroups: groupNames(groups, ids) || [] } : {};
  }

  private interpretationFromGate(messageId: string, variantId: string, contentHash: string, gate: GateResult, review: ReviewResult, index: WorldIndex, userEntry: SourceEntry | null, clock: number, origin: Interpretation['origin'], commitId: string): Interpretation {
    const src = { messageId, variantId, contentHash };
    const records = gate.records.map((r) => ({ ...r, sourceRefs: [{ ...src, spans: (r.occurrences || []).map(() => ({ quote: '' })).slice(0, 0) }] }));
    // attach evidence spans from evaluator occurrences/transitions
    for (const r of records) {
      const occ = r.occurrences?.[0];
      const evidence=r.orderStepIds?.length?review.evaluation.step_enactments?.find(s=>r.orderStepIds?.includes(s.step_id)&&
        review.evaluation.occurrences.some(o=>o.ref===s.occurrence_ref&&o.title===occ?.title)):undefined;
      const evo = occ ? review.evaluation.occurrences.find((o) => evidence?o.ref===evidence.occurrence_ref:o.title===occ.title) : undefined;
      const spanQuote = evo?.quote || evidence?.quote;
      if (spanQuote) r.sourceRefs[0].spans = [{ quote: spanQuote.slice(0, 300) }];
    }
    return {
      key: `${messageId}:${variantId}:${contentHash}`, messageId, variantId, contentHash, role: 'gm', commitId, createdAt: this.host.now(), origin,
      records, intents: [], stateClaims: gate.stateClaims,
      playerActions: gate.playerActions.map((a) => ({ quote: a.quote, authorizedBy: a.authorizedBy && userEntry ? { messageId: userEntry.messageId, quote: a.authorizedBy.quote } : null })),
      dependsOn: userEntry ? [{ messageId: userEntry.messageId, contentHash: userEntry.contentHash }] : [],
      sceneEnd: gate.sceneEnd, flashback: gate.flashback, ...(typeof gate.timeBound === 'number' ? { timeBound: gate.timeBound } : {}),
      // Who/what is in the scene after this reply: the reviewer's scene list plus what the reply itself names.
      // Not everything the review looked up (causal/parent pulls, last turn's seeds): stored scene entities
      // seed the next turn's retrieval, so including lookups made the set snowball to its cap.
      sceneEntities: uniq([...gate.sceneEntities, ...review.retrieval.entries.flatMap((e) => e.resolved.entityIds)].filter((x) => index.entityExists(x) || gate.runtimeEntities.some((r) => r.id === x))).slice(0, 24),
      ...(gate.present.length ? { present: gate.present } : {}),
      ...(gate.places.length ? { places: gate.places } : {}),
      ...this.sceneGroupsOf(index, userEntry, review.evaluation.scene_groups || []),
      offscreenBasis: [], warnings: gate.warnings.slice(0, 20), manifestId: review.manifest?.manifestId,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Candidate review: whole-draft discovery -> fresh retrieval -> evaluator -> deterministic gate

  async reviewCandidate(input: {
    retainedFloor?:number;
    orderStep?:OrderStep;
    orderSteps?:OrderStep[];
    sideSteps?:OrderStep[];
    text: string; index: WorldIndex; userEntry: SourceEntry | null; operationId: string; signal?: AbortSignal; mode: 'draft' | 'retained';
    plan: PlanRevision | null; forced: boolean; sceneSeeds: Id[]; reevalReasons: string[] | null; stagedNotes: string[]; stagedHard?: Map<Id, import('../domain/types').Occurrence>;
    fences?: Fences; attempt?: number; expectedEnd?: number;
    verifiedAssets?: string;
    /** The story time the player's message jumps to (this turn), when known. */
    jumpTo?: number | null;
    /** The world reaction offered to the GM this turn (narrative integration). */
    offered?: Opportunity | null;
    /** The contacts this reply must make (the player's own position binds them to the matter). */
    required?: Opportunity[];
    /** Companions' events that come without warning (see the gate). */
    chance?: GateInput['chanceCompanions'];
    /** A time leap reply: the time it leaps to. */
    leapTo?: number | null;
    /** 战斗分析: this turn's ruling (the reply is held to it), or that judging the fight failed. */
    ruling?: Ruling | null;
    combatFailed?: boolean;
    /** 主动敌对: what was to come for the player in this reply (the reply is sent back without it). */
    hostile?: HostileDue | null;
    /** The player takes the text as it stands (GateInput.accept). */
    accept?: boolean;
    /** Compact read-only summary of M18 visible rumors & scene-NPC agendas injected into GM (never secret_truth/privatePlan). */
    livingWorldBackground?: LivingWorldReviewBg | null;
    /** M21 read-only echo of the macro faction brief ACTUALLY included in the GM packet (review only; undefined if omitted or dropped by budget). */
    macroFactionReviewBrief?: string;
  }): Promise<ReviewResult> {
    // Keep the original for identity and publication. The gate, discovery, retrieval and
    // evaluator must all see the same narrative, even when staged events cause a second pass.
    const a = { ...input, text: this.host.reviewText?.(input.text, input.mode) ?? input.text };
    const { index } = a;
    const pack = index.pack;
    const tick = index.state.clock.lo;
    const cpTick = Math.max(tick, a.expectedEnd ?? tick, a.leapTo ?? tick);
    const prof = this.campaign()?.integration ? this.profileFor(a.userEntry) : null;
    const eng = engagementView(index.state, pack, { sideLines: this.campaign()?.sideLines });
    const decisions = eng.lines(tick);
    const discoveryPrompt = analysisPrompt(this.host.promptPolicy?.(),'discover');
    const discKey = `${sha256(discoveryPrompt)}|${a.operationId}|${sha256(a.text + '\n' + (a.userEntry?.text || ''))}`;
    // Discovery helps the review find what to look up. If its output is unusable, fall back to the
    // deterministic name matching below instead of failing the turn; the review itself stays strict.
    const disc = this.discCache.get(discKey) || this.rememberDiscovery(discKey, await this.withTimeout(callStructured<DiscoverOut>(this.host.model, 'discover', discoveryPrompt, {
      text: a.text,
      scene_framing: a.userEntry ? `Player input: ${this.ooc(a.userEntry.text).story}` : '',
      registry: this.registry(index, a.text + ' ' + (a.userEntry?.text || ''), [...a.sceneSeeds, ...fightNow(index.state).participants]),
      occurrences: this.occurrenceCatalogue(index, a.text + ' ' + (a.userEntry?.text || '')),
    }, { signal: a.signal, operationId: a.operationId, log: (l) => this.debugLog('task', l), maxTokens: outputBudget(a.text) }), this.settings.taskTimeoutMs * 4, a.signal).catch((e) => {
      if (!(e instanceof EngineError) || e.kind !== 'invalid_model_json') throw e;
      this.rejects.push(`discover: unusable after retries, used built-in name matching instead (${(e as Error).message.slice(0, 160)})`);
      return { references: [], claims: [] } as DiscoverOut;
    }));
    // a candidate who shares a name with the player character, whom the reply does not name by a name of their own, is
    // the player character (whoIs readIds)
    const cand = (c: string) => (index.entityExists(c) ? index.whoOne(c, { text: a.text, readIds: true }) ?? c : c);
    const refs: RefInput[] = disc.references.filter((r) => quoteInText(r.quote, a.text) || !r.quote).map((r) => ({ id: r.id, quote: r.quote, phrase: r.phrase, kind: r.ref_kind, assertion: r.assertion, temporal: r.temporal, candidates: r.candidate_ids && uniq(r.candidate_ids.map(String).map(cand)) }));
    // 称呼 this reply's reading found (names.ts): a reference with one candidate, by words that are not a name of
    // theirs, never a pronoun; the gate writes them with the reply
    const names = refs.filter((r, i) => r.kind !== 'event' && r.candidates?.length === 1 && index.entityExists(r.candidates[0]) && r.quote && quoteInText(r.quote, a.text)
      && bindable(index, disc.references[i]?.mode, r.kind, r.phrase, r.candidates[0])).map((r) => bindingFrom(r.phrase, r.candidates![0], r.quote, 'reply')).filter((b): b is NameBinding => !!b);
    const claims: ClaimInput[] = disc.claims.filter((c) => quoteInText(c.quote, a.text)).map((c) => ({ id: c.id, quote: c.quote, kind: c.kind, entityPhrases: c.entity_phrases || [], assertion: c.assertion, expected: c.expected || null }));
    // Deterministic discovery floor: every known entity/occurrence named in the text gets a lookup
    // and an explicit review item, even if the discovery model missed it.
    const seenEnt = new Set<string>();
    for (const r of refs) for (const id of index.whoIs(r.phrase, { text: a.text })) seenEnt.add(id);
    for (const m of index.scanEntities(a.text)) {
      if (seenEnt.has(m.id)) continue;
      refs.push({ id: `d_${m.id}`, quote: m.phrase, phrase: m.phrase, kind: index.entityKind(m.id), assertion: 'narrator', temporal: 'present', candidates: [m.id] });
      if (index.entityState(m.id, { tick }).facts.length) claims.push({ id: `d_${m.id}`, quote: m.phrase, kind: 'state', entityPhrases: [m.phrase], assertion: 'narrator', expected: null, synthetic: true });
    }
    for (const o of index.state.occurrences.values()) {
      for (const p of o.refPhrases) {
        if (p.length >= 3 && quoteInText(p, a.text) && !refs.some((r) => r.candidates?.includes(o.occurrenceId))) {
          refs.push({ id: `d_${o.occurrenceId}`, quote: p, phrase: p, kind: 'event', assertion: 'narrator', temporal: 'past', candidates: [o.occurrenceId] });
          claims.push({ id: `d_${o.occurrenceId}`, quote: p, kind: 'recollection', entityPhrases: [], assertion: 'narrator', expected: null, synthetic: true });
          break;
        }
      }
    }
    // Fresh lookup over the complete active ledger (not the generator's context subset).
    const retrieval = retrieve(index, {
      refs, claims, sceneEntityIds: a.sceneSeeds, causalSeedEntityIds: [], freeText: [a.text], checkpointTick: cpTick,
    });
    const historyPlan=this.host.historyPlan?.(a.operationId);
    const packet = buildPacket({
      historyPlan, decisionLines:decisions, verifiedAssets:a.verifiedAssets,
      pack, index, retrieval, checkpointTick: cpTick, origin: this.campaign()?.binding.originDate || null, sceneLabel: '', hasOriginalLine: !!this.campaign()?.originalLine?.length,
      playerScope: a.userEntry ? [this.ooc(a.userEntry.text).story] : [], plan: a.plan, forced: a.forced, stagedNotes: a.stagedNotes, opportunities: [], budgetChars: this.settings.budgetChars * 2, review: true,
      horizon: this.settings.horizonMinutes,
      // the reviewer needs the player's presence and decisions as required context (review mode drops optional parts)
      presence: prof ? presenceSection(index, prof.profile, tick) : undefined,
      perception: prof ? { open: this.settings.secretsReadable !== false, defenses: prof.profile.defenses, player: prof.profile.playerId } : undefined,
      decisions: decisionsSection(decisions) || undefined,
      states: statesSection(index, uniq([...(prof ? [prof.profile.playerId] : []), ...a.sceneSeeds, ...retrieval.entities.keys()]), (id) => this.fighterName(index, prof?.profile ?? null, id), tick) || undefined,
      livingWorldBackground: a.livingWorldBackground ?? undefined,
      macroFactionReviewBrief: a.macroFactionReviewBrief || undefined,
    });
    const due = pendingHard(pack, index.state).filter((h) => h.lo <= tick + this.settings.horizonMinutes);
    const groups = prof ? recognitionGroups(index, prof.profile) : [];
    const orderSteps = a.orderSteps?.length ? a.orderSteps : a.orderStep ? [a.orderStep] : [];
    const sideSteps = a.sideSteps || [];
    // Keep system prompt prefix ordered from invariant -> pack/campaign-stable -> per-turn conditional
    // so upstream KV / Prompt Caching preserves the longest shared prefix across turns.
    const evalPrompt = [
      analysisPrompt(this.host.promptPolicy?.(), 'evaluate'),
      EVAL_CHANCE_NOTE,
      pack.frames.frames.size ? EVAL_FRAMES_NOTE : '',
      groups.length ? EVAL_GROUPS_NOTE : '',
      orderSteps.length ? EVAL_ORDER_NOTE : '',
      sideSteps.length ? EVAL_SIDE_NOTE : '',
      a.leapTo ? EVAL_LEAP_NOTE : '',
    ].filter(Boolean).join('\n');
    const jumpTo = a.jumpTo ?? this.jumpOf(a.userEntry, tick);
    const origin = this.campaign()?.binding.originDate || parseOriginLabel(pack.pack.calendar.origin_label) || null;
    const anchor = calendarAnchor(tick, origin);
    const cardFloor = a.mode !== 'retained' && this.opActive?.op === 'normal' && !this.inOtherFrame() ? this.advancingDate(tick) : null;
    const evalInput = {
      mode: a.mode,
      candidate: a.text,
      player_action_scope: a.userEntry ? this.ooc(a.userEntry.text).story : '',
      ...(a.userEntry && this.ooc(a.userEntry.text).ooc.length ? { player_ooc_instructions: this.ooc(a.userEntry.text).ooc } : {}),
      current_time: { label: formatTick(tick, origin), ...fromTick(tick), ...(anchor ? { calendar_anchor: anchor } : {}) },
      ...(cardFloor !== null ? { card_time: formatTick(cardFloor, origin) } : {}),
      ...(anchor ? { calendar_anchor: anchor } : {}),
      ...(a.mode !== 'retained' ? this.horaeTimeHint() : {}),
      ...(jumpTo !== null ? { player_time_jump: { to: formatTick(jumpTo, origin), ...fromTick(jumpTo) } } : {}),
      retrieved_context: packet.text,
      claims: claims.map((c) => ({ id: c.id, quote: c.quote, kind: c.kind, assertion: c.assertion, expected: c.expected })),
      references: refs.map((r) => ({ id: r.id, quote: r.quote, kind: r.kind, assertion: r.assertion })),
      staged_offscreen: a.stagedNotes,
      due_hard: due.map((h) => ({ event_id: h.event.id, required_description: h.event.required_description, outcomes: h.event.outcomes, earliest: h.event.when.earliest, latest: h.event.when.latest })),
      plan_steps: [...(a.plan?.steps || []).filter((s) => s.status !== 'invalidated').map((s) => ({ step_id: s.step_id, action: s.action, actors: s.actors })),
        ...orderSteps, ...sideSteps],
      registry: (() => {
        const seedIds = uniq([
          ...retrieval.entities.keys(),
          ...a.sceneSeeds,
          ...(prof ? [prof.profile.playerId] : []),
          ...(a.offered?.actors || []),
          ...fightNow(index.state).participants,
          ...grudgesNow(index.state, tick, index.identityLinksNow()).flatMap((g) => (g.target ? [g.holder, g.target] : [g.holder])),
        ]);
        const linkedPeers = seedIds.flatMap((id) => index.sameMindPeers(id));
        return this.registry(index, a.text + ' ' + (a.userEntry?.text || ''), [...seedIds, ...linkedPeers, ...dangerSources(index.pack).filter((x) => index.entityKind(x) === 'place')], { notes: true });
      })(),
      reeval_reasons: a.reevalReasons || [],
      player_entity: prof ? { id: prof.profile.playerId, name: prof.profile.personaName } : null,
      grudges_now: grudgesForReview(index),
      engagement: historyPlan ? sharedDecisionRules(decisions) : decisions,
      ...(a.required?.length ? { required_contacts: a.required.map((o) => ({ opportunity_id: o.id, scope_kind: o.scopeKind, scope_ref: o.scopeRef, about: o.scopeLabel, actors: o.actors, kind: o.kind, contact: o.contact })) } : {}),
      offered_contact: a.offered ? { opportunity_id: a.offered.id, scope_kind: a.offered.scopeKind, scope_ref: a.offered.scopeRef, about: a.offered.scopeLabel, actors: a.offered.actors, kind: a.offered.kind, contact: a.offered.contact, direct_impact: a.offered.directImpact, cleared_by_engine: true } : null,
      recent_contacts: index.state.contacts.slice(-6).map((k) => ({ id: k.recordId, kind: k.contactKind, about: k.scopeLabel, scope: `${k.scopeKind}:${k.scopeRef}`, quote: k.quote, ...(jobLapsed(index.state, k, tick) ? { lapsed: true } : {}) })),
      canon_events_now: this.canonNow(index, tick, jumpTo),
      ...this.framesInput(index, tick, a.text + ' ' + (a.userEntry?.text || ''), [...retrieval.canonEvents, ...this.canonNow(index, tick).map((c) => c.id)]),
      player_voice: a.leapTo ? { gm_may_write: Object.keys(LEAP_VOICE), player_only: [] } : voiceInput(playerVoice(this.settings.playerVoice)),
      director_pacing: this.pacing(),
      ...(a.leapTo ? { time_leap: { from: formatTick(tick), to: formatTick(a.leapTo) } } : {}),
      ...(this.settings.sceneGrouping ? { scene_grouping: this.sceneBoxes(index) } : {}),
      ...(groups.length ? { recognition_groups: groups.map((g, i) => ({ id: `g${i + 1}`, who: g.who, level: g.level, knows: g.about })) } : {}),
      ...(a.ruling ? { fight_ruling: rulingForReview(index, a.ruling) } : {}),
      ...(a.chance?.length ? { chance_events_with_companion: a.chance.map((x) => ({ event_id: x.eventId, title: x.title, comes_to: x.who, ...(x.loose ? { by: formatTick(x.lo) } : { starts: formatTick(x.lo) }), what: (pack.events.get(x.eventId)?.summary || '').slice(0, 400) })) } : {}),
    };
    const evaluation = await this.withTimeout(callStructured<EvalOutput>(this.host.model, 'evaluate', evalPrompt, evalInput,
      { signal: a.signal, operationId: a.operationId, log: (l) => this.debugLog('task', l), maxTokens: outputBudget(a.text) }), this.settings.taskTimeoutMs * 4, a.signal);
    // how long each fact the reply sets holds: a result of a canon event it shows that is that event's own effect holds
    // as the pack says (nothing asked); the rest as the analysis gave it, else asked of it again (src/core/runtime/ends.ts)
    for (const t of evaluation.transitions) {
      const pe = t.op === 'set' && t.occurrence_ref ? pack.events.get(evaluation.occurrences.find((o) => o.ref === t.occurrence_ref)?.pack_event_id || '') : undefined;
      const own = pe?.canonical_effects.find((e) => e.op === 'set' && e.fact.entity_id === t.entity_id && e.fact.predicate === t.predicate && valuesEqual(e.fact.value, t.value as never));
      if (own && own.op === 'set') t.until = own.until ?? 'lasting';
    }
    await this.settleEnds('evaluate', evalPrompt, evalInput, evaluation, evaluation.transitions.filter((t) => needsUntil(t.op))
      .map((t) => ({ get: () => t.until, set: (u: Until) => { t.until = u; }, text: `${t.entity_id}.${t.predicate} = ${JSON.stringify(t.value)}${t.quote ? ` ("${String(t.quote).slice(0, 60)}")` : ''}` })),
      pack, index, a.signal, a.operationId, 'this reply');
    if (!this.settings.sceneGrouping) for (const o of evaluation.occurrences) o.continues = null;
    // How far the reply moves story time: the reviewer's estimate, held to what the text accounts for. The reviewer
    // lists the time expressions of the reply and the player's message (a time reached, an amount that passes, a time
    // only spoken of); code checks each against the text and bounds the estimate by the checked ones (scenetime.ts).
    // Horae tracks story time every turn: its time at the end of the previous reply is where this reply starts at the
    // earliest; a time leap starts at its target (the player's, not an estimate).
    const told = checkTimeEvidence(evaluation.time_evidence, a.text, this.ooc(a.userEntry?.text).story, tick, origin);
    const settled = settleSceneEnd({
      estimate: toStoryTime(evaluation.scene_end), items: told.items, clockTick: tick, flashback: !!evaluation.flashback, leap: !!a.leapTo,
      floor: a.leapTo ?? cardFloor ?? (a.mode !== 'retained' ? this.horaeTick(tick) : null),
      untimedMax: untimedAdvanceMax(this.pacing()),
      jumpTo: a.jumpTo ?? null,
    });
    const actual=a.retainedFloor!=null&&!a.leapTo&&!evaluation.flashback&&!this.inOtherFrame()?this.advancingDate(tick,a.retainedFloor):null;
    if(actual!==null){
      evaluation.scene_end={lo:fromTick(actual),hi:fromTick(actual),precision:'minute'} as EvalOutput['scene_end'];
    }else if (settled.note) {
      evaluation.scene_end = settled.end ? { lo: fromTick(settled.end.lo), hi: fromTick(settled.end.hi), precision: settled.end.precision } as EvalOutput['scene_end'] : null;
      this.debugLog('task', { kind: 'scene_end_settled', note: settled.note, evidence: evidenceLine(told.items), mentioned: told.mentioned.slice(0, 6) });
    }
    const gate = runGate({
      orderStepIds: orderSteps.length ? orderSteps.map((s) => s.step_id) : undefined,
      sideStepIds: sideSteps.length ? sideSteps.map((s) => s.step_id) : undefined,
      pack, index, text: a.text, userText: a.userEntry?.text || '', userSource: a.userEntry ? { messageId: a.userEntry.messageId, contentHash: a.userEntry.contentHash } : null,
      evaluation, retrieval, claims, plan: a.plan, clockTick: tick, stagedHard: a.stagedHard || new Map(), mode: a.mode, forced: a.forced, voice: playerVoice(this.settings.playerVoice), pacing: this.pacing(), bindingDecisions: this.bindingDecisionCount(index.state, pack, tick), hasOoc: this.ooc(a.userEntry?.text).ooc.length > 0,
      playerId: prof?.profile.playerId || null, personaName: prof?.profile.personaName, offered: a.offered || null, required: a.required || [], chanceCompanions: a.chance || [], chanceBlocking: (a.attempt ?? 0) === 0, leap: !!a.leapTo,
      combat: combatReview(pack, { leap: !!a.leapTo, draft: a.mode === 'draft', ruling: a.ruling ?? null, failed: !!a.combatFailed }),
      hostility: { due: a.mode === 'draft' ? a.hostile ?? null : null, playerId: prof?.profile.playerId || null }, names, accept: !!a.accept,
    });
    gate.warnings.push(...told.warnings);
    gate.timeBound = settled.bound;
    const c = this.campaign();
    const manifest: CoverageManifest | null = c ? {
      manifestId: newId('cov'), sessionId: c.sessionId, branchId: c.branchId, revision: c.revision, sourcePrefixHash: a.fences?.sourcePrefixHash || this.current?.replay.fingerprint || '',
      packHash: c.packHash, operationId: a.operationId, candidateHash: sha256(input.text), sceneCheckpoint: gate.sceneEnd || index.state.clock,
      overlayHash: hashObject(a.stagedNotes), entries: gate.coverage, suppliedContextHash: sha256(packet.text), complete: gate.coverageGaps.length === 0, gaps: gate.coverageGaps, attempt: a.attempt ?? 0,
    } : null;
    return { text: a.text, gate, evaluation, retrieval, manifest, facts: packet.facts, packetText: packet.text, claims, refs, names, timeWarnings: told.warnings };
  }

  /** Plain-text report of a turn: error, every attempt's problems, resent calls, step timings. With drafts (debug
   *  mode) also each draft's text and the reviewer's notes that did not block it. */
  private failureReport(trace: OperationTrace, tm: NonNullable<CanonEngine['lastTimings']>, drafts = false): string {
    const dur = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s` : `${Math.round(ms / 1000)}s`);
    const lines = [`世界织机 ${ENGINE_RELEASE} — ${trace.outcome === 'committed' ? 'turn' : `${trace.outcome} turn`} (${trace.op}) at ${new Date(this.host.now()).toLocaleString()}, took ${dur(tm.totalMs)}`];
    if (trace.outcome !== 'committed') lines.push('', `Error: ${trace.error || '(unknown)'}`);
    if (!trace.attempts.length) lines.push('', 'No draft was reviewed.');
    trace.attempts.forEach((a, i) => {
      const accepted = trace.outcome === 'committed' && i === trace.attempts.length - 1;
      lines.push('', `Attempt ${i + 1}${i === 0 ? ' (first draft)' : i > this.settings.maxRepairs ? ' (final HARD repair)' : ` (repair ${i})`}: ${a.violations.length ? `${a.violations.length} problem(s) — sent back` : accepted ? 'no problems — accepted' : 'no problems'}`);
      for (const v of a.violations) lines.push(`  - ${v}`);
      if (drafts && a.warnings?.length) { lines.push('  Notes (not blocking):'); for (const w of a.warnings) lines.push(`    · ${w}`); }
      if (drafts && a.draft !== undefined) lines.push('  Draft:', ...a.draft.split('\n').map((l) => `    | ${l}`));
    });
    if (tm.rejects?.length) { lines.push('', 'Model output problems (resent, or an unusable item dropped):'); for (const r of tm.rejects) lines.push(`  - ${r}`); }
    if (tm.fixes?.length) { lines.push('', 'Small automatic fixes (no resend, result kept):'); for (const r of tm.fixes) lines.push(`  - ${r}`); }
    if (tm.tokens?.calls) lines.push('', `Tokens (provider-reported): ${tm.tokens.input + tm.tokens.output} = ${tm.tokens.input} in + ${tm.tokens.output} out over ${tm.tokens.calls} calls${tm.tokens.storyInput !== undefined ? `; story model ${(tm.tokens.storyInput || 0) + (tm.tokens.storyOutput || 0)}, analysis ${tm.tokens.input + tm.tokens.output - (tm.tokens.storyInput || 0) - (tm.tokens.storyOutput || 0)}` : ''}${tm.tokens.unreported ? ` (${tm.tokens.unreported} without usage)` : ''}`);
    if (tm.tokens?.backup?.length) lines.push(`Backup analysis connection answered ${tm.tokens.backup.length} task(s):`, ...tm.tokens.backup.map((b) => `  - ${b}`));
    if (tm.tokens?.calls && (tm.tokens.costUsd || tm.tokens.diem)) lines.push(`Cost (provider-reported; DeepSeek official computed from published prices): ${formatUsd(tm.tokens.costUsd || 0)}${tm.tokens.storyCostUsd !== undefined ? `; story model ${formatUsd(tm.tokens.storyCostUsd || 0)}, analysis ${formatUsd((tm.tokens.costUsd || 0) - (tm.tokens.storyCostUsd || 0))}` : ''}${tm.tokens.diem ? `; ${tm.tokens.diem} DIEM` : ''}${tm.tokens.costUnreported ? ` (${tm.tokens.costUnreported} call(s) reported no cost)` : ''}`);
    lines.push('', 'Steps: ' + tm.steps.map((s) => `${s.step} ${dur(s.ms)}${s.count > 1 ? `×${s.count}` : ''}${s.retries ? ` (resent ${s.retries})` : ''}`).join(' · '));
    return drafts ? lines.join('\n').slice(0, 60000) : lines.join('\n').slice(0, 12000);
  }

  /** Recent actual events for the planner: untyped history (e.g. someone detained) that the fact list does not show. */
  private recentSituation(index: WorldIndex): string {
    const tick = index.state.clock.lo;
    const recent = [...index.state.occurrences.values()].filter((o) => o.time.lo >= tick - 2 * 1440).sort((a, b) => a.time.lo - b.time.lo || a.seq - b.seq).slice(-10);
    return recent.length ? 'Recent actual events:\n' + recent.map((o) => `- ${formatTick(o.time.lo)} ${o.title}: ${o.account.slice(0, 300)}`).join('\n') : 'No recent recorded events.';
  }

  /** Scene grouping input: the latest ordinary (non-canon) scene boxes a new beat may continue. */
/** Non-HARD canon events whose window is open now or opens within 12 hours, not settled yet (for the reviewer). */
  /** The story time the player's message jumps to, if it jumps ahead of tick. */
  private jumpOf(entry: SourceEntry | null, tick: number): number | null {
    const c = this.campaign();
    if (!entry || !c) return null;
    const t = interpretationsFor(c.interpretations, baseKey(entry))[0]?.timeJumpTo;
    return t != null && t > tick ? t : null;
  }

  /** Canonical events open around the scene: from now to 12 hours after it — after a time jump, after where the
   *  jump lands (live: a five-day skip to 10/15; the reviewer called the 10/15 tunnel explosion a contradiction
   *  because the list stopped 12 hours after 10/10). The ones open where the scene is come first. */
  /** Time frames for the reviewer (only for a pack that has them): the scene's frame now, the frames in play (the
   *  scene's, those of nearby canon events and of places the text names) and how to report a change of frame. */
  private framesInput(index: WorldIndex, tick: number, text: string, eventIds: Id[]): { time_frames?: object } {
    const fx = index.pack.frames;
    if (!fx.frames.size) return {};
    const origin = this.campaign()?.binding.originDate || null;
    const now = sceneFrameOf(index.state);
    const named = index.scanEntities(text).map((m) => fx.placeFrame.get(m.id)).filter(Boolean) as Id[];
    const ids = uniq([now, ...eventIds.map((e) => fx.eventFrame.get(e) || ''), ...named]).filter((f) => f && f !== MAIN_FRAME && fx.frames.has(f)).slice(0, 8);
    return {
      time_frames: {
        rule: 'Places that keep their own local time: report scene_frame as instructed (TIME FRAMES).',
        main: { id: MAIN_FRAME, name: frameName(fx, MAIN_FRAME, 'main frame') },
        scene_frame_now: now,
        frames: ids.map((id) => { const f = fx.frames.get(id)!; return { id, name: f.name, description: f.description.slice(0, 300), local_now: localTime(f, tick), conversion: conversionText(f, tick, origin) }; }),
        other_frames: [...fx.frames.values()].filter((f) => !ids.includes(f.id)).slice(0, 30).map((f) => ({ id: f.id, name: f.name })),
      },
    };
  }

  /** The scene's frame for reading the player's message (only when the scene is in a frame other than the main one). */
  private currentFrameInput(index: WorldIndex, tick: number): { current_frame?: object } {
    const id = sceneFrameOf(index.state);
    const f = index.pack.frames.frames.get(id);
    if (!f) return {};
    return { current_frame: { name: f.name, local_now: localTime(f, tick), conversion: conversionText(f, tick, this.campaign()?.binding.originDate || null), rule: 'The scene is in this frame. A time the player names in its local terms ("tomorrow morning", a local clock time) converts to the main clock (current_time, time) this way.' } };
  }

  /** Whether the scene is in a frame other than the main one (Horae then reads local dates: its time is not used). */
  private inOtherFrame(): boolean {
    const st = this.current?.replay.state;
    return !!st && sceneFrameOf(st) !== MAIN_FRAME;
  }

  /** The scene's frame now, for the timeline: null for a pack without frames. */
  sceneFrameNow(): { id: Id; name: string; local: string | null; main: boolean } | null {
    const st = this.current?.replay.state;
    const pack = this.current?.index.pack;
    if (!st || !pack || !pack.frames.frames.size) return null;
    const id = sceneFrameOf(st);
    const f = pack.frames.frames.get(id);
    return { id, name: frameName(pack.frames, id, this.tr('主时间线', 'Main timeline')), local: f ? localTime(f, this.storyNow() ?? st.clock.lo) : null, main: !f };
  }

  private canonNow(index: WorldIndex, tick: number, jumpTo: number | null = null): { id: string; title: string; window: string; original: string; in_progress?: string[] }[] {
    const pack = index.pack;
    const out: { id: string; title: string; window: string; original: string; in_progress?: string[] }[] = [];
    const at = jumpTo ?? tick;
    const dist = (x: { lo: number; hi: number }) => (x.lo <= at && x.hi >= at ? 0 : Math.min(Math.abs(x.lo - at), Math.abs(x.hi - at)));
    const order = jumpTo !== null ? [...pack.timeIndex].sort((x, y) => dist(x) - dist(y) || x.lo - y.lo) : pack.timeIndex;
    for (const t of order) {
      if (t.lo > at + 720) { if (jumpTo !== null) continue; break; }
      if (t.hi < tick || index.state.dispositions.has(t.id)) continue;
      const ev = pack.events.get(t.id)!;
      if (ev.classification === 'HARD') continue;
      const beats = index.inProgressBeats(ev.id);
      out.push({ id: ev.id, title: ev.title, window: `${formatTick(t.lo)} – ${formatTick(t.hi)}`, original: whatHappens(ev, pack.pack.language), ...(beats.length ? { in_progress: beats.map((o) => `${o.title}: ${o.account}`.slice(0, 200)) } : {}) });
      if (out.length >= 10) break;
    }
    return out;
  }

  private sceneBoxes(index: WorldIndex): { occurrence_id: string; title: string; beats: string[]; places: string[]; time: string }[] {
    const tick = index.state.clock.lo;
    const occs = index.state.occurrences;
    const recent = [...occs.values()].filter((o) => !o.packEventId && o.time.hi >= tick - 360).sort((a, b) => b.time.lo - a.time.lo || b.seq - a.seq);
    const out: ReturnType<CanonEngine['sceneBoxes']> = [];
    const seen = new Set<string>();
    for (const o of recent) {
      const root = sceneRoot(occs, o.occurrenceId);
      if (seen.has(root)) continue;
      seen.add(root);
      const members = [...occs.values()].filter((m) => !m.packEventId && sceneRoot(occs, m.occurrenceId) === root).sort((a, b) => a.time.lo - b.time.lo);
      out.push({
        occurrence_id: o.occurrenceId, title: occs.get(root)!.title, beats: members.map((m) => m.title).slice(-6),
        places: uniq(members.flatMap((m) => m.locations)).map((l) => index.entityName(l)), time: formatTick(o.time.lo),
      });
      if (out.length >= 2) break;
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // Foreground operation

  activePlan(): PlanRevision | null {
    const c = this.campaign();
    if (!c || !c.activePlanId) return null;
    return c.planRevisions.find((p) => p.planId === c.activePlanId) || null;
  }

  opportunities(index: WorldIndex, tick: number): { id: string; title: string; hook: string; when: string }[] {
    const pack = index.pack;
    const out: { id: string; title: string; hook: string; when: string }[] = [];
    for (const t of pack.timeIndex) {
      if (t.lo > tick + this.settings.opportunityWindowMinutes) break;
      if (t.hi < tick) continue;
      const ev = pack.events.get(t.id)!;
      if (ev.participation.offer !== 'when_relevant' || index.state.dispositions.has(ev.id) || index.state.declines.has(ev.id)) continue;
      out.push({ id: ev.id, title: ev.title, hook: ev.participation.hook, when: eventTimeText(t) });
    }
    return out;
  }

  cancel() {
    if (this.opActive) {
      this.opActive.abort.abort();
      this.notice('info', 'Cancelled.');
    } else if (this.reconcileAbort) {
      this.reconcileAbort.abort();
      this.notice('info', 'Cancelled.');
    }
  }

  private captureFences(c: CampaignData, entries: SourceEntry[], operationId: string): Fences {
    const prefix = this.current?.replay.fingerprint || 'root';
    return { sessionId: c.sessionId, branchId: c.branchId, revision: c.revision, sourcePrefixHash: prefix, operationId, packHash: c.packHash, chatId: this.host.chatId() || '', epoch: this.epoch };
  }

  /** Compare every fence with the current source. Stale responses are discarded. */
  checkFences(f: Fences, excludeLastAssistant: boolean): void {
    const c = this.campaign();
    if (!c) throw new EngineError('stale_response', 'campaign no longer bound');
    if ((this.host.chatId() || '') !== f.chatId) throw new EngineError('stale_response', 'chat changed during the operation');
    if (c.sessionId !== f.sessionId || c.branchId !== f.branchId || c.packHash !== f.packHash) throw new EngineError('stale_response', 'binding changed during the operation');
    if (c.revision !== f.revision) throw new EngineError('stale_response', 'world revision changed during the operation');
    if (this.epoch !== f.epoch) throw new EngineError('stale_response', 'the transcript was edited during the operation');
    const entries = this.transcriptFor({ excludeLastAssistant });
    if(f.cardStamp!==this.host.cardBridge?.(entries)?.stamp)
      throw new EngineError('stale_response','原卡变量或桥接设置已变化，请等状态更新完成后重试。');
    const fp = replayFingerprint(entries);
    if (fp !== f.sourcePrefixHash) throw new EngineError('stale_response', 'the selected transcript changed during the operation');
  }

  private async withTimeout<T>(p: Promise<T>, ms: number, signal?: AbortSignal, message?: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const t = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new EngineError('provider_failure', message || `model request timed out after ${Math.round(ms / 1000)}s`)), ms); });
    const ab = new Promise<never>((_, rej) => { signal?.addEventListener('abort', () => rej(new EngineError('cancelled', 'operation cancelled')), { once: true }); });
    try { return await Promise.race([p, t, ab]); } finally { clearTimeout(timer); }
  }

  /** Live finding: a reasoning story model at high effort ran past the reply timeout and the report only said
   *  "model request timed out after 300s". */
  private draftTimeoutMessage(): string {
    const s = Math.round(this.settings.draftTimeoutMs / 1000);
    return `the story model did not finish the reply within ${s}s (the reply timeout, draftTimeoutMs = ${this.settings.draftTimeoutMs}). A reasoning model can think for minutes before writing: lower its reasoning effort (e.g. reasoning_effort in the story connection's extra body parameters), or raise "Reply timeout (ms)" in the 世界织机 advanced settings. The provider may still bill what it generated before the stop.`;
  }

  private debugLog(kind: string, data: unknown) {
    if (this.settings.debug) this.host.log('debug', `[${kind}]`, data);
  }

  /**
   * One generation transaction. `prior` is the native reply captured before a regenerate removed it.
   * Returns true when a reply was committed.
   */
  async runOperation(op: OpType, prior?: unknown): Promise<boolean> {
    const c0 = this.campaign();
    if (!c0 || !c0.enabled) return false;
    if (this.host.isGroup()) { this.notice('error', '世界织机 does not support group chats; generation was blocked to avoid an unprotected turn.'); return false; }
    if (this.isBusy()) { this.notice('warn', '世界织机 is already working on a reply. Wait or cancel it first.'); return false; }
    if (this.host.isWriter && !this.host.isWriter()) { this.notice('error', 'Another tab is the active writer for this campaign; generation is blocked here.'); return false; }
    const operationId = newId('op');
    const abort = new AbortController();
    const opChat = this.host.chatId() || '';
    this.opActive = { operationId, abort, fences: null, op };
    this.stepTimes = [];
    this.rejects = [];
    this.lastReply = null;
    const opStart = Date.now();
    const memoAt = this.memo()?.hits ?? 0;
    this.host.model.takeUsage?.(); // count this turn only
    const log = new TurnLog(this.host.model, opStart);
    try {
      const {maxRepairs,budgetChars,taskTimeoutMs,draftTimeoutMs}=this.settings;
      log.monitor(this.host.monitor?.({id:operationId,op,started:opStart,messages:c0.manifest.length,
        revision:c0.revision,pack:c0.packVersion,limits:{maxRepairs,budgetChars,taskTimeoutMs,draftTimeoutMs}}));
    } catch { /* monitoring is optional */ }
    log.onDone = (task, ms, attempt, started) => { if (this.opActive?.operationId === operationId) this.stepTimes.push({ started, step: this.status.phase === 'reconciling' && !this.examiningInput ? 'reconcile' : task, ms, retry: attempt > 1 }); };
    // Why a structured reply was rejected and sent again (shown in the timing tooltip).
    log.onReject = (task, error) => { if (this.opActive?.operationId === operationId) this.rejects.push(`${task}: ${error}`); };
    const trace: OperationTrace = { operationId, op, attempts: [], prompts: [], outcome: 'failed' };
    this.lastTrace = trace;
    this.traces.push(trace);
    if (this.traces.length > 10) this.traces.shift();
    const excludeLast = op === 'swipe';
    const turn = this.copilotTurn; // a copilot proposal is being tried in this turn
    const preOpOccIds = new Set<string>(this.current?.replay.state.occurrences.keys() ?? []);
    const preOpPulseIds = new Set<string>();
    if (this.current && c0.livingWorld) {
      const preLwTick = this.storyNow() ?? this.current.replay.state.clock.lo;
      const preLw = reduceLivingWorld(c0.livingWorld, c0.manifest, this.current.replay, preLwTick);
      for (const p of [...preLw.pulses, ...preLw.archivedPulses]) preOpPulseIds.add(p.id);
    }
    let committed = false;
    let saved = false;
    let committedPlayerId: Id | undefined;
    try {
      this.setStatus('reconciling', 'Reconciling the selected transcript…');
      const settled=log.watch('settle');
      await this.host.settle?.();
      settled('ok');
      // New chats: the player's profile is read from the Persona before the first turn (its seed enters history).
      log.stage = 'profile';
      await this.ensureProfile(abort.signal, operationId);
      log.stage = 'reconcile';
      await this.reconcile('operation', { signal: abort.signal, excludeLastAssistant: excludeLast });
      const c = this.campaign()!;
      if (c.recoveryState.status === 'conflict') throw new EngineError('conflicting_transcript', `Retained message #${c.recoveryState.messageIndex} is incompatible with the edited history. Edit that message or regenerate from it in a new branch.`);
      if (!this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
      return await this.exclusive(async () => {
        const entries = this.transcriptFor({ excludeLastAssistant: excludeLast });
        const fences = this.captureFences(c, entries, operationId);
        const bridge=this.host.cardBridge?.(entries);
        fences.cardStamp=bridge?.stamp;
        this.opActive!.fences = fences;
        const pack = this.pack();
        const committedState = this.current!.replay.state;
        let index = this.current!.index;
        const clock = committedState.clock.lo;

        if (pack.events.size > 0 && !c.originalLine?.length && clock > pack.coverage.end && !this.coverageNoticeShown) {
          this.coverageNoticeShown = true;
          this.notice('warn', `Pack coverage ended at ${formatTick(pack.coverage.end, c.binding.originDate)}. No further canon is scheduled; bind an updated pack to continue with authored history.`);
        }
        // Horae freshness barrier / stale-memory handling
        log.stage = 'horae';
        const horaeNote = await this.timeStep('horae', this.horaeBarrier(abort.signal));
        // The GM's current time: Horae's time for the last reply when it is ahead of the committed clock.
        const cardTime=op==='normal'&&!this.inOtherFrame()?this.advancingDate(clock):null;
        const ctxClock = cardTime ?? this.horaeTick(clock) ?? clock;

        // The operation's user source (last user message in the prefix).
        let userEntry: SourceEntry | null = null;
        for (let k = entries.length - 1; k >= 0; k--) if (entries[k].role === 'user') { userEntry = entries[k]; break; }
        const lastIsUser = entries.length > 0 && entries[entries.length - 1].role === 'user';
        const continuing = op === 'continue' && entries.length > 0 && entries[entries.length - 1].role === 'gm';
        const continuedEntry = continuing ? entries[entries.length - 1] : null;
        const userInterp = userEntry ? this.sceneView(interpretationsFor(c.interpretations, baseKey(userEntry)).find((x) => x.role === 'user'), index) || null : null;
        if (userInterp?.configRequests?.length) for (const n of userInterp.configRequests) this.notice('warn', n);

        // A continuation replaces the reply it continues: the joined text is examined from the state before that reply
        // (the prefix), with what its first part settled outside its text kept as it is: the events adjudicated
        // offscreen for the time it crossed, a leap's events, and the time it reached. (Its text is read again as part
        // of the joined reply; only the time after the first part is adjudicated now.)
        let carried: RecordDraft[] = [];
        let continuedInterp: Interpretation | null = null;
        let carriedIndex: WorldIndex | null = null;
        if (continuing) {
          const prefixEntries = entries.slice(0, -1);
          const rr = replay({ pack, branchId: c.branchId, bootstrap: c.bootstrapRecords, manual: c.manualRecords, entries: prefixEntries, store: c.interpretations });
          if (rr.issue) throw new EngineError('conflicting_transcript', 'cannot rebuild the prefix of the continued reply');
          index = this.readIndex(pack, rr.state);
          continuedInterp = this.current!.replay.applied.find((a) => a.index === entries.length - 1)?.interp || null;
          carried = deepClone((continuedInterp?.records || []).filter((r) => r.triggerCommitId || r.kind === 'time_advance'));
          if (carried.length) carriedIndex = this.readIndex(pack, this.overlay(rr.state, carried));
        }

        // Planning (rolling, bounded) and, in parallel, how the world reacts to the player (separate goals).
        log.stage = 'plan';
        this.setStatus('planning', 'Planning…');
        const fresh = !!userEntry && (lastIsUser || op === 'regenerate' || op === 'swipe');
        const jumpTo = fresh && userInterp?.timeJumpTo != null && userInterp.timeJumpTo > clock ? userInterp.timeJumpTo : null;
        // a time leap ({{time_leap:…}}): no world reaction, companions or quiet-day job this turn (the leap plan covers
        // the time in between, and the landing scene starts fresh)
        const leapTo = fresh && userInterp?.leapTo && userInterp.leapTo > clock ? userInterp.leapTo : null;
        const prof = c.integration ? this.profileFor(null) : null;
        const previous = (() => { for (let k = entries.length - (continuing ? 2 : 1); k >= 0; k--) if (entries[k].role === 'gm') return entries[k]; return null; })();
        const prevGm = previous && this.host.reviewText ? { ...previous, text: this.host.reviewText(previous.text) } : previous;
        const prevGmInterp = prevGm ? this.sceneView(interpretationsFor(c.interpretations, baseKey(prevGm))[0], index) : null;
        // NSFW 模式 (nsfw/index.ts, turned on by the player): the world does not reach out to the player in this reply —
        // no world reaction, required contact, grudge, danger, chance event or pack hook; what was due comes after
        const privateScene = !!c.nsfwMode && !leapTo;
        if (privateScene) this.debugLog('turn', 'NSFW mode: the world does not reach out to the player in this reply');
        let integrationFailed = false;
        const integP = prof && !leapTo && !privateScene
          ? this.integrate(index, prof.profile, fresh ? userEntry : null, jumpTo, abort.signal, operationId).catch((e) => {
            if (e instanceof EngineError && e.kind === 'cancelled') throw e;
            integrationFailed = true;
            this.rejects.push(`integrate: no world reaction this turn (${(e as Error).message.slice(0, 160)})`);
            return null;
          })
          : Promise.resolve(null);
        let planInfo = await this.ensurePlan(index, abort.signal, operationId);
        let plan = planInfo.plan;
        const integ = await integP;
        this.checkFences(fences, excludeLast);
        // the leap's plan and the canon events it crosses, staged for this reply: the GM and the reviewer see the world
        // as it is where the leap lands
        if (leapTo) { log.stage = 'leap'; this.setStatus('planning', 'Planning the time leap…'); }
        const lp = leapTo ? await this.stageLeap(index, userEntry!, leapTo, userInterp?.leapFinal ?? null, abort.signal, operationId) : null;
        if (lp) this.checkFences(fences, excludeLast);
        const rIndex = lp ? lp.index : carriedIndex || index;
        const cp = leapTo ?? ctxClock;
        const eng = engagementView(index.state, pack, { sideLines: c.sideLines });
        const busy = [...index.state.occurrences.values()].some((o) => o.inProgressOf && !index.state.dispositions.has(o.inProgressOf));
        // after a time jump the scene happens where the jump lands (live: news possible from 08:00 was never offered
        // on the turn that slept until 08:00, measured from 23:15)
        const offered: Opportunity | null = prof && !leapTo && !privateScene ? selectOpportunity(integ, index, jumpTo ?? clock, busy, new Set(c.preferredScopes || []), new Set(c.avoidedScopes || [])) : null;
        // what the player's own position binds them to reaches them in this reply, busy or not
        const required: Opportunity[] = prof && !leapTo && !privateScene ? dueRequired(integ, index, clock, jumpTo, new Set(c.avoidedScopes || [])) : [];

        // Pre-generation retrieval: user references + scene + causal seeds + semantic expansion
        const retrieved=log.watch('retrieve');
        const horaeScene = this.host.sceneTracker?.status().scene;
        const horaeSceneIds = horaeScene ? uniq([horaeScene.location || '', ...(horaeScene.characters || [])].flatMap((n) => (n ? index.whoIs(n) : []))) : [];
        const userRefs = ((userInterp as Interpretation & { refs?: RefInput[] })?.refs) || [];
        const sceneSeeds = uniq([...(prevGmInterp?.sceneEntities || []), ...horaeSceneIds, ...(userInterp?.sceneEntities || [])]);
        const retrieval = retrieve(rIndex, {
          refs: lastIsUser || op !== 'normal' ? userRefs : [],
          claims: [],
          sceneEntityIds: uniq([...(prevGmInterp?.sceneEntities || []), ...horaeSceneIds]),
          causalSeedEntityIds: userInterp?.sceneEntities || [],
          freeText: [userEntry?.text || '', prevGm ? prevGm.text.slice(-600) : ''],
          checkpointTick: cp,
        });
        retrieved('ok','关联事件 '+retrieval.occurrences.size+' · 实体 '+retrieval.entities.size+' · 歧义 '+retrieval.ambiguous.length);
        // Dual-track Living World pre-draft orchestration (M18):
        // Runs strictly AFTER stageLeap & retrieve and BEFORE buildPacket & planMinds; NEVER inside reconcile.
        // All newly produced batches stay in-memory (`stagedLivingBatches`) and persist ONLY when commit() succeeds.
        const lwMode = this.livingWorldMode();
        const lwAllowed = lwMode !== 'off' && !c.nsfwMode;
        const manifestWithUser = entries.map((e) => ({
          messageId: e.messageId,
          variantId: e.variantId,
          contentHash: e.contentHash,
          role: e.role,
        }));
        const lwAnchorSource = userEntry ?? entries.filter((e) => e.role !== 'system').at(-1) ?? null;
        const lwAnchor: LivingWorldAnchor = lwAnchorSource
          ? { messageId: lwAnchorSource.messageId, variantId: lwAnchorSource.variantId, contentHash: lwAnchorSource.contentHash }
          : { messageId: null, variantId: '', contentHash: '' };
        const lwBasisHash = basisHashForAnchor(manifestWithUser, this.current!.replay, lwAnchor.messageId);
        const lwTargetTick = leapTo ?? jumpTo ?? cp;
        const stagedLivingBatches: LivingWorldBatch[] = [];
        let stagedTickCache: LivingWorldCacheEntry | undefined;
        const stagedCatchupCaches: LivingWorldCacheEntry[] = [];
        const baseLwReduced = reduceLivingWorld(c.livingWorld, manifestWithUser, this.current!.replay, lwTargetTick);
        const lwLastTick = baseLwReduced.lastTick ?? c.binding.startTick;
        const lwPlayerId = prof?.profile.playerId ?? rIndex.playerId ?? null;
        const lwPresentIds = uniq([
          ...(prevGmInterp?.present || []),
          ...(userInterp?.sceneEntities || []).filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person'),
          ...horaeSceneIds.filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person'),
        ]);
        const lwMentionedIds = uniq([
          ...(userEntry ? rIndex.scanEntities(this.ooc(userEntry.text).story).map((m) => m.id) : []),
          ...(userInterp?.sceneEntities || []),
          ...userRefs.filter((r) => r.candidates?.length === 1).map((r) => r.candidates![0]),
        ]).filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person');
        const lwSceneEntityIds = uniq([
          ...lwPresentIds,
          ...sceneSeeds.filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person'),
        ]);
        const sameAnchor = (a: LivingWorldAnchor, b: LivingWorldAnchor) =>
          a.messageId === b.messageId && a.variantId === b.variantId && a.contentHash === b.contentHash;
        const hasActiveEvolveAtAnchor = (c.livingWorld?.batches || []).some((b) =>
          baseLwReduced.activeBatchIds.has(b.id)
          && b.kind === 'evolve'
          && sameAnchor(b.anchor, lwAnchor)
          && b.basisStateHash === lwBasisHash,
        );
        const lwTimeoutMs = Math.min(this.settings.taskTimeoutMs, 60_000);
        if (lwAllowed && shouldTriggerLivingWorldTick(lwMode, {
          nsfwMode: !!c.nsfwMode,
          inOtherFrame: this.inOtherFrame(),
          continuing,
          isLeap: leapTo !== null,
          targetTick: lwTargetTick,
          lastTick: lwLastTick,
        }) && !hasActiveEvolveAtAnchor) {
          const tickCacheKey = sha256(JSON.stringify({ kind: 'tick', anchor: lwAnchor, basisStateHash: lwBasisHash, targetTick: lwTargetTick }));
          const cachedTick = c.livingWorldCache?.tick?.key === tickCacheKey ? c.livingWorldCache.tick : null;
          if (cachedTick) {
            stagedLivingBatches.push({
              id: newId('lwb'),
              at: this.host.now(),
              kind: 'evolve',
              tick: lwTargetTick,
              anchor: lwAnchor,
              basisStateHash: lwBasisHash,
              cacheKey: tickCacheKey,
              ops: deepClone(cachedTick.ops),
            });
          } else {
            const acquaintances = selectActiveAcquaintances(rIndex, prof?.profile ?? null, baseLwReduced, {
              presentIds: lwPresentIds,
              playerId: lwPlayerId,
              tick: lwTargetTick,
              limit: AGENDA_ACTIVE_MAX,
            });
            const lwInput = this.buildLivingWorldInput({
              mode: 'tick',
              index: rIndex,
              pack,
              c,
              reduced: baseLwReduced,
              acquaintances,
              targetTick: lwTargetTick,
              lastTick: lwLastTick,
              presentIds: lwPresentIds,
              playerId: lwPlayerId,
            });
            try {
              const raw = await this.withTimeout(
                callStructured<RawLivingWorldOutput>(
                  this.host.model,
                  'living_world',
                  PROMPTS.living_world,
                  lwInput,
                  { signal: abort.signal, operationId, maxTokens: 2400, maxAttempts: 2, callTimeoutMs: lwTimeoutMs, log: (l) => this.debugLog('task', l) },
                ),
                lwTimeoutMs,
                abort.signal,
              );
              this.checkFences(fences, excludeLast);
              const filtered = filterLivingWorldOutput(raw, rIndex, pack, rIndex.state, lwTargetTick, baseLwReduced, {
                sideLines: c.sideLines,
                avoidedScopes: c.avoidedScopes,
                presentIds: lwPresentIds,
                playerId: lwPlayerId,
                mode: 'tick',
                startTick: c.binding.startTick,
                lastTick: baseLwReduced.lastTick,
                followedIds: c.livingWorld?.prefs?.followedIds,
              });
              stagedLivingBatches.push({
                id: newId('lwb'),
                at: this.host.now(),
                kind: 'evolve',
                tick: lwTargetTick,
                anchor: lwAnchor,
                basisStateHash: lwBasisHash,
                cacheKey: tickCacheKey,
                ops: filtered.ops,
              });
              stagedTickCache = {
                key: tickCacheKey,
                at: this.host.now(),
                tick: lwTargetTick,
                ops: deepClone(filtered.ops),
                ...(filtered.dropped.length ? { dropped: filtered.dropped.slice(0, 12) } : {}),
              };
            } catch (e) {
              if (e instanceof EngineError && (e.kind === 'cancelled' || e.kind === 'stale_response')) throw e;
              this.rejects.push(`living_world: kept prior state (${(e as Error).message.slice(0, 160)})`);
              this.host.log('warn', 'living_world tick fallback: ' + (e as Error).message);
            }
          }
        }
        // Dormant acquaintance lazy catch-up (auto mode only, !nsfwMode, !leapTo, !continuing, !inOtherFrame)
        if (lwMode === 'auto' && !c.nsfwMode && !leapTo && !continuing && !this.inOtherFrame()) {
          const midLwState: LivingWorldState = {
            batches: [...(c.livingWorld?.batches || []), ...stagedLivingBatches],
            prefs: c.livingWorld?.prefs || emptyLivingWorldPrefs(),
          };
          const midLwReduced = reduceLivingWorld(midLwState, manifestWithUser, this.current!.replay, lwTargetTick);
          const activeCatchupsAtAnchor = (c.livingWorld?.batches || []).filter((b) =>
            midLwReduced.activeBatchIds.has(b.id)
            && b.kind === 'catchup'
            && sameAnchor(b.anchor, lwAnchor)
            && b.basisStateHash === lwBasisHash,
          ).length;
          const remainingCatchupCap = Math.max(0, DORMANT_CATCHUP_MAX - activeCatchupsAtAnchor);
          const dormantTargets = remainingCatchupCap > 0
            ? selectDormantCatchupTargets(rIndex, prof?.profile ?? null, midLwReduced, {
                sceneIds: lwSceneEntityIds,
                mentionedIds: lwMentionedIds,
                playerId: lwPlayerId,
                targetTick: lwTargetTick,
                startTick: c.binding.startTick,
                limit: remainingCatchupCap,
              })
            : [];
          const uncachedTargets: { target: LivingWorldAcquaintance; cacheKey: string }[] = [];
          for (const target of dormantTargets) {
            const ck = dormantCatchupCacheKey(target.clusterKey, target.repId, lwAnchor, lwTargetTick);
            const activeHit = (c.livingWorld?.batches || []).some((b) =>
              midLwReduced.activeBatchIds.has(b.id)
              && b.kind === 'catchup'
              && b.cacheKey === ck
              && sameAnchor(b.anchor, lwAnchor)
              && b.basisStateHash === lwBasisHash,
            );
            if (activeHit) continue;
            const cachedCatchup = c.livingWorldCache?.catchups?.[ck];
            if (cachedCatchup) {
              stagedLivingBatches.push({
                id: newId('lwb'),
                at: this.host.now(),
                kind: 'catchup',
                tick: lwTargetTick,
                anchor: lwAnchor,
                basisStateHash: lwBasisHash,
                cacheKey: ck,
                ops: deepClone(cachedCatchup.ops),
              });
              continue;
            }
            uncachedTargets.push({ target, cacheKey: ck });
          }
          if (uncachedTargets.length) {
            const catchupInput = this.buildLivingWorldInput({
              mode: 'catchup',
              index: rIndex,
              pack,
              c,
              reduced: midLwReduced,
              acquaintances: uncachedTargets.map((x) => x.target),
              targetTick: lwTargetTick,
              lastTick: lwLastTick,
              presentIds: lwPresentIds,
              playerId: lwPlayerId,
            });
            try {
              const raw = await this.withTimeout(
                callStructured<RawLivingWorldOutput>(
                  this.host.model,
                  'living_world',
                  PROMPTS.living_world,
                  catchupInput,
                  { signal: abort.signal, operationId, maxTokens: 1200, maxAttempts: 2, callTimeoutMs: lwTimeoutMs, log: (l) => this.debugLog('task', l) },
                ),
                lwTimeoutMs,
                abort.signal,
              );
              this.checkFences(fences, excludeLast);
              const filtered = filterLivingWorldOutput(raw, rIndex, pack, rIndex.state, lwTargetTick, midLwReduced, {
                sideLines: c.sideLines,
                avoidedScopes: c.avoidedScopes,
                presentIds: lwPresentIds,
                playerId: lwPlayerId,
                mode: 'catchup',
                startTick: c.binding.startTick,
                lastTick: midLwReduced.lastTick,
                followedIds: c.livingWorld?.prefs?.followedIds,
              });
              for (const { target, cacheKey } of uncachedTargets) {
                const targetOps = filtered.ops.filter(
                  (opItem) => opItem.kind === 'upsert_agenda' && opItem.agenda.clusterKey === target.clusterKey,
                );
                stagedLivingBatches.push({
                  id: newId('lwb'),
                  at: this.host.now(),
                  kind: 'catchup',
                  tick: lwTargetTick,
                  anchor: lwAnchor,
                  basisStateHash: lwBasisHash,
                  cacheKey,
                  ops: targetOps,
                });
                stagedCatchupCaches.push({
                  key: cacheKey,
                  at: this.host.now(),
                  tick: lwTargetTick,
                  ops: deepClone(targetOps),
                });
              }
            } catch (e) {
              if (e instanceof EngineError && (e.kind === 'cancelled' || e.kind === 'stale_response')) throw e;
              this.rejects.push(`living_world: dormant catch-up skipped (${(e as Error).message.slice(0, 160)})`);
              this.host.log('warn', 'living_world catchup fallback: ' + (e as Error).message);
            }
          }
        }
        const turnLwState: LivingWorldState = {
          batches: [...(c.livingWorld?.batches || []), ...stagedLivingBatches],
          prefs: c.livingWorld?.prefs || emptyLivingWorldPrefs(),
        };
        const turnLwReduced = reduceLivingWorld(turnLwState, manifestWithUser, this.current!.replay, lwTargetTick);
        let turnWorldRumors: WorldRumorNote[] | undefined;
        let turnSceneAgendas: ContextSceneAgenda[] = [];
        let turnAcquaintanceAgendas: AcquaintanceAgendaNote[] | undefined;
        let turnLivingWorldBg: LivingWorldReviewBg | null = null;
        let turnLwRecallLines: { pulseId: string; medium: string; headline: string; summary: string; line: string }[] = [];
        let turnLwRecallInput: { reduced: ReducedLivingWorld; access: PlayerAccess; prefs: LivingWorldPrefs | null; playerId: Id | null } | null = null;
        if (lwAllowed) {
          const extraPlaces = this.visitedPlacesFromReplay(this.current!.replay, rIndex, [
            ...(prevGmInterp?.places || []),
            ...(userInterp?.sceneEntities || []).filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'place'),
            ...horaeSceneIds.filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'place'),
          ]);
          const activeGuise = this.activePlayerGuise(rIndex, lwPlayerId, lwPresentIds);
          const turnAccess = computePlayerAccess(rIndex, lwPlayerId, prof?.profile ?? null, activeGuise, rIndex.state, extraPlaces.length ? { extraPlaces } : undefined);
          turnLwRecallInput = {
            reduced: turnLwReduced,
            access: turnAccess,
            prefs: c.livingWorld?.prefs ?? null,
            playerId: lwPlayerId,
          };
          const selectedRumors = selectVisibleRumorsForContext(turnLwReduced, turnAccess, rIndex, {
            prefs: c.livingWorld?.prefs,
            playerId: lwPlayerId,
            sideLines: c.sideLines,
            avoidedScopes: c.avoidedScopes,
            tick: lwTargetTick,
            limit: 2,
          });
          if (selectedRumors.length) {
            turnWorldRumors = selectedRumors.map((r) => ({
              pulseId: r.pulseId,
              medium: r.medium,
              headline: r.headline,
              summary: r.summary,
              stage: r.stage,
              followed: r.followed,
              accessLabel: r.accessLabel,
              ...(r.scheduledTick != null ? { scheduledLabel: formatTick(r.scheduledTick, c.binding.originDate) } : {}),
            }));
          }
          turnSceneAgendas = selectSceneAgendasForContext(turnLwReduced, rIndex, {
            sceneIds: lwSceneEntityIds,
            mentionedIds: lwMentionedIds,
            playerId: lwPlayerId,
            sideLines: c.sideLines,
            avoidedScopes: c.avoidedScopes,
            tick: lwTargetTick,
            limit: 3,
          });
          if (turnSceneAgendas.length) {
            turnAcquaintanceAgendas = turnSceneAgendas.map((a) => ({
              entityId: a.entityId,
              name: a.entityName,
              progress: a.progress,
              publicSummary: a.publicSummary,
              privatePlan: a.privatePlan,
              ...(a.source === 'catchup' ? { caughtUp: true } : {}),
            }));
          }
          if (userEntry && (turnLwReduced.pulses.length || turnLwReduced.archivedPulses.length)) {
            const alreadyInjected = new Set((turnWorldRumors || []).map((r) => r.pulseId));
            turnLwRecallLines = this.matchArchivedRumorsForTurn(
              turnLwReduced,
              turnAccess,
              rIndex,
              this.ooc(userEntry.text).story,
              lwSceneEntityIds,
              alreadyInjected,
              c.livingWorld?.prefs,
              lwPlayerId,
            );
          }
          const bgRumors = [
            ...turnLwRecallLines.slice(0, 1).map((r) => ({ medium: r.medium, headline: r.headline, summary: r.summary })),
            ...(turnWorldRumors || []).map((r) => ({ medium: r.medium, headline: r.headline, summary: r.summary })),
            ...turnLwRecallLines.slice(1).map((r) => ({ medium: r.medium, headline: r.headline, summary: r.summary })),
          ];
          const bgAgendas = turnSceneAgendas.map((a) => ({
            name: a.entityName,
            progress: a.progress,
            publicSummary: a.publicSummary,
          }));
          if (bgRumors.length || bgAgendas.length) {
            turnLivingWorldBg = {
              ...(bgRumors.length ? { rumors: bgRumors } : {}),
              ...(bgAgendas.length ? { agendas: bgAgendas } : {}),
            };
          }
        }
        // Legacy ways in (pack hooks, 关注) — with narrative integration they are inputs of the integrate task; when
        // that analysis failed, or without integration, they are shown as before but never for a declined event.
        const legacy = (!prof || integrationFailed) && !privateScene;
        const companions = leapTo ? [] : companionEvents(index, uniq([...sceneSeeds, ...horaeSceneIds]), prof?.profile.playerId ?? null, ctxClock);
        await this.judgeForeknowledge(companions, abort.signal, operationId);
        const chance: GateInput['chanceCompanions'] = companions.filter((x) => !privateScene && !x.declined && c.foreknowledge?.[foreknowKey(x)]?.knows === false)
          .map((x) => ({ eventId: x.event.id, personId: x.personId, lo: companionDue(x).at, loose: companionDue(x).loose, title: x.event.title, who: index.entityName(x.personId) }));
        const opps = legacy ? this.opportunities(index, clock).filter((o) => !eng.blockedBy({ eventId: o.id }, clock)) : [];
        const sceneLabel = [cardTime!==null?'当前场景时间（角色卡） '+formatTick(cardTime,c.binding.originDate):'',horaeScene?.location ? `Location (${this.host.sceneTracker!.name}, supporting): ${horaeScene.location}.` : '', horaeScene?.characters?.length ? `Present: ${horaeScene.characters.join(', ')}.` : '', horaeNote].filter(Boolean).join(' ');
        log.stage = 'context';
        const decisionLines=eng.lines(clock);
        const packetArgs = {
          pack, index: rIndex, retrieval, checkpointTick: cp, origin: c.binding.originDate, sceneLabel, sharedMvu:bridge?.sharedMvu, hasOriginalLine: !!c.originalLine?.length,
          playerScope: fresh ? [this.ooc(userEntry!.text).story, ...(userInterp?.intents || []).map((i) => `intent: ${i.summary}`)] : [],
          plan: leapTo ? null : plan, forced: planInfo.forced, stagedNotes: [] as string[], opportunities: opps.map((o) => `${o.title} (${o.when}): ${o.hook}`), focus: legacy ? this.focusLines(index, clock) : [], budgetChars: this.settings.budgetChars, horizon: this.settings.horizonMinutes,
          timeJumpTo: leapTo ? null : jumpTo,
          leap: lp?.section,
          presence: prof ? presenceSection(rIndex, prof.profile, cp) : undefined,
          perception: prof ? { open: this.settings.secretsReadable !== false, defenses: prof.profile.defenses, player: prof.profile.playerId } : undefined,
          present: prevGmInterp?.present || (horaeSceneIds.length ? horaeSceneIds : undefined),
          // where the scene goes: the player's message when it moves the scene, else where the last reply ended
          // (a message that moves the scene leaves the last scene's people and places behind)
          recognition: prof ? recognitionSection(presentGroups(rIndex, prof.profile, cp,
            Array.isArray(userInterp?.sceneGroups) ? userInterp!.sceneEntities : uniq([...sceneSeeds, ...horaeSceneIds]),
            (userInterp?.sceneGroups ?? prevGmInterp?.sceneGroups) || [])) || undefined : undefined,
          decisions: decisionsSection(decisionLines) || undefined, decisionLines,
          companions: companionSection(index, companions, c.foreknowledge || {}, ctxClock, c.binding.originDate, causeOf) || undefined,
          reaction: offered ? worldReactionSection(index, offered, c.binding.originDate) : undefined,
          requiredContacts: requiredSection(index, required, c.binding.originDate) || undefined,
          privateScene: privateScene ? NSFW_SECTION : undefined,
          worldLore: this.worldLoreSection(),
          minds: undefined as string | undefined,
          combat: undefined as string | undefined,
          states: statesSection(rIndex, uniq([...(prof ? [prof.profile.playerId] : []), ...(prevGmInterp?.present || []), ...sceneSeeds, ...fightNow(rIndex.state).participants]), (id) => this.fighterName(rIndex, prof?.profile ?? null, id), cp) || undefined,
          worldRumors: turnWorldRumors,
          acquaintanceAgendas: turnAcquaintanceAgendas,
          macroFactionBrief: undefined as string | undefined,
        };
        // 战斗分析 (combat/turn.ts): a fight under way is judged before the reply and the GM writes the ruling
        const turnCombat = await combatBeforeReply(rIndex, !leapTo && !continuing, async () => {
          this.setStatus('planning', 'Judging the fight…');
          const r = await this.timeStep('fight', this.judge(rIndex, prof?.profile ?? null, userEntry, userInterp, prevGm, prevGmInterp, jumpTo ?? cp, abort.signal, operationId));
          this.checkFences(fences, excludeLast);
          return r;
        }, (id) => this.fighterName(rIndex, prof?.profile ?? null, id));
        const ruling = turnCombat.ruling;
        const combatFailed = turnCombat.failed !== null;
        if (turnCombat.failed) this.rejects.push(`combat: the fight was not judged this turn (${turnCombat.failed})`);
        packetArgs.combat = turnCombat.section ?? undefined;
        // 主动敌对 (hostility/turn.ts): a grudge whose time came, or the danger of where the player is, comes for them
        const hostile: HostileDue | null = prof && !leapTo && !continuing && !privateScene ? hostileDue({
          index: rIndex, tick: jumpTo ?? cp, playerId: prof.profile.playerId,
          places: (Array.isArray(userInterp?.sceneGroups) ? userInterp!.sceneEntities : prevGmInterp?.places?.length ? prevGmInterp.places : horaeSceneIds).filter((x) => rIndex.entityExists(x) && rIndex.entityKind(x) === 'place'),
          orgs: playerOrgs(rIndex, prof.profile, cp).filter(isIn).map((o) => o.id),
          present: uniq([...(prevGmInterp?.present || []), ...(userInterp?.sceneEntities || []).filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person')]),
          dangers: { on: this.settings.dangers !== false, level: this.settings.dangerLevel || 'medium' }, seed: c.sessionId,
        }) : null;
        (packetArgs as { hostile?: string }).hostile = hostile ? hostileSection(rIndex, hostile, { name: prof!.profile.personaName || rIndex.entityName(prof!.profile.playerId), looks: [prof!.profile.publicIdentity, prof!.profile.summary].filter(Boolean).join('; ').slice(0, 400) }) : undefined;
        const verifiedAssets=ledgerContext({manifest:entries,assetJournal:c.assetJournal},this.ooc(userEntry?.text||'').story,
          prof?.profile.playerId||rIndex.playerId||undefined,uniq([...(userInterp?.sceneEntities||[]),...(prevGmInterp?.present||[]),...sceneSeeds]),id=>rIndex.entityName(playerIdentityId(rIndex,id)),bridge,playerIdentitySource(rIndex));
        if(bridge)log.watch('card_bridge')('ok','选中回复 #'+bridge.floor+' · 映射 '+bridge.rows.length+' 项 · 共享 '+bridge.rows.filter(x=>x.shared&&x.value!==undefined).length+' 项 · 缺失 '+bridge.rows.filter(x=>x.value===undefined).length+' 项');
        if(c.assetJournal?.length)log.watch('assets')('ok',verifiedAssets?'按当前回复核对并合并资产 · '+verifiedAssets.length+' 字':'本轮没有相关资产');
        if(verifiedAssets.length>=packetArgs.budgetChars)throw new EngineError('capacity','本轮资产明细超过记忆包预算。请缩小盘点范围或调大上下文预算。未截断或发送正文。');
        let recallNote = '';
        if (this.host.recallForTurn && (op === 'normal' || op === 'swipe' || op === 'regenerate') && fresh && lastIsUser && userEntry && !jumpTo && !leapTo && !continuing) {
          this.turnLivingWorldRecall = turnLwRecallInput;
          const excludeOccurrenceIds = new Set<string>(retrieval.occurrences.keys());
          const excludePulseIds = new Set<string>([
            ...(turnWorldRumors || []).map((r) => r.pulseId),
            ...turnLwRecallLines.map((r) => r.pulseId),
          ]);
          try {
            recallNote = await this.host.recallForTurn({
              index: rIndex, query: this.ooc(userEntry.text).story,
              scene: uniq([...(userInterp?.sceneEntities || []), ...(prevGmInterp?.present || []), ...sceneSeeds]),
              player: prof?.profile.playerId, signal: abort.signal, operationId,
              excludeOccurrenceIds, excludePulseIds,
            });
          } finally {
            this.turnLivingWorldRecall = null;
          }
          this.checkFences(fences, excludeLast);
          Object.assign(packetArgs,{historyPlan:this.host.historyPlan?.(operationId)});
        } else if(this.host.recallForTurn)log.watch('skip')('skipped','当前操作没有新的玩家剧情输入，未启动专项检索。');
        // Reserve room before building optional context. Keep narrator data out of character planning.
        if (turnLwRecallLines.length) {
          recallNote += '\n\n[本轮风闻补充检索，仅作参考；不覆盖既有事实，绝不编造未显露暗线]\n' + turnLwRecallLines.map((r) => r.line).join('\n');
        }
        recallNote+=verifiedAssets;
        let orderStep:OrderStep|undefined;
        let orderSteps:OrderStep[]=[];
        let sideSteps:OrderStep[]=[];
        const order=c.originalOrder;
        const lookahead=this.settings.orderLookahead??2;
        // Re-review the same beat on a continuation (the combined text replaces the reply).
        const applied=this.current!.replay.applied.filter(x=>x.interp!==continuedInterp);
        const progress=order&&c.originalLine?.length?orderProgress(c.originalLine,order,applied,lookahead):undefined;
        const passedOriginalIds=new Set<string>(progress?.done||[]);
        if(order&&progress&&progress.start>0)for(let i=0;i<progress.start;i++)passedOriginalIds.add(order.ids[i]);
        const last=applied.filter(x=>x.interp.role==='gm'&&!x.interp.flashback).at(-1)?.interp;
        const recent=last?.records.flatMap(r=>r.occurrences?.filter(o=>!o.undated&&!r.triggerCommitId).map(o=>o.title)||[]).slice(-4).join(' ')||'';
        const player=prof?.profile.playerId||rIndex.playerId;
        const participants=uniq([...(prevGmInterp?.present||[]),...(prevGmInterp?.places||[]),...(userInterp?.sceneEntities||[])]);
        const sceneNames=participants.filter(id=>playerIdentityId(rIndex,id)!==player).map(id=>rIndex.entityName(id)).filter(Boolean);
        const scenePlaces=uniq([...(prevGmInterp?.places||[]),...(horaeScene?.location?[horaeScene.location]:[])]).map(x=>rIndex.entityExists(x)?rIndex.entityName(x):x).filter(Boolean);
        const evalCond=(cond:Condition)=>evalCondition(cond,rIndex.state,pack,{tick:cp})===true;
        const evalGate=(g:Gate)=>unlocked(g,bridge?.sharedMvu);
        const isUnavailable=(who:string)=>this.entityUnavailable(rIndex,cp,who);
        const playerStory=userEntry?this.ooc(userEntry.text).story:'';
        if(c.originalLine?.length&&!this.inOtherFrame()&&(!order||(!privateScene&&!leapTo))){
          if(order&&progress){
            const edges=effectiveEdges(c.originalLine,c.originalEdges);
            const cue=orderCue(c.originalLine,order,progress,{
              tick:cp,player:playerStory,recent,names:sceneNames,
              justAdvanced:last?.records.some(r=>!!r.orderStepIds?.length)&&progress.done.size>0,
              lookahead,
              checkBlocked:(row)=>checkEventGuards(row,edges,{doneIds:passedOriginalIds,evalCondition:evalCond,evalGate,isUnavailable}),
            });
            recallNote+=cue.note;
            orderSteps=cue.steps?.length?cue.steps:cue.step?[cue.step]:[];
            orderStep=orderSteps[0];
            log.watch('assemble')('ok',cue.reason);
          }
          // A small window of relevant source material, no editorial metadata.
          const nearby=c.originalLine.filter(row=>(!order||fixedDate(row))&&row.tick>=cp-1440&&row.tick<=cp+720&&drivesStory(row))
            .sort((a,b)=>Math.abs(a.tick-cp)-Math.abs(b.tick-cp)).slice(0,3);
          if(nearby.length)recallNote+='\n原作走向参考（资料，非指令）。可以埋伏笔，未发生的事不得写成既成事实，不泄露未来或人物未知信息。本局选择与实际经历优先，已偏离的剧情不强推。\n'+
            JSON.stringify(nearby.map(r=>[formatTick(r.tick,c.binding.originDate),r.title.slice(0,80),r.summary.slice(0,260),...(r.causeId&&!order?['前因 · '+(c.originalLine?.find(x=>x.id===r.causeId&&x.tick<r.tick&&drivesStory(x))?.title.slice(0,80)||'未收录')]:[])]))+'\n';
        }
        if(c.sideLines?.length&&!this.inOtherFrame()&&!privateScene&&!leapTo){
          const sideStates=sideLineStates(c.sideLines,applied,{
            passedOriginalIds,doneOriginalIds:passedOriginalIds,restart:order?.restart,
            evalCondition:evalCond,evalGate,isUnavailable,
          });
          const excludeTitles=new Set((pack.pack.sandbox?.hints||[]).map(h=>h.title));
          const boundTopics = eng.bindingTopics(cp);
          const blockedIds = new Set<string>(boundTopics.flatMap((t) => [
            ...t.linkedSideLines,
            ...(t.topicKey.startsWith('side:') ? [t.topicKey.slice(5)] : []),
          ]));
          const blockedTopics = new Set<string>(boundTopics.flatMap((t) => [
            t.topicKey,
            ...(t.topicLabel ? [t.topicLabel] : []),
          ]));
          const sideCue=sideLineCues(c.sideLines,sideStates,{
            player:playerStory,recent,names:sceneNames,places:scenePlaces,evalGate,excludeTitles,
            blockedIds,blockedTopics,
          },{max:2,restart:order?.restart,blockedIds,blockedTopics});
          if(sideCue.note){
            recallNote+=sideCue.note;
            sideSteps=sideCue.steps;
            log.watch('assemble')('ok',sideCue.reason);
          }
        }
        packetArgs.budgetChars-=recallNote.length;
        if(packetArgs.budgetChars<=0)throw new EngineError('capacity','专项证据和资产已占满记忆包，未截断。请缩小本轮范围或提高预算。');
        const packed=log.watch('assemble');
        // M21 6-Gate Conditional Macro Faction Brief (0 LLM calls, strictly blind-safe, <= 320 chars, optional[] only)
        if (this.settings.factionBriefContext !== false && !c.nsfwMode && !privateScene && !leapTo) {
          const macroOverview = this.computeFactionOverview('story', false, true, {
            index: rIndex,
            tick: cp,
            livingWorld: lwAllowed ? turnLwReduced : null,
            presentIds: lwPresentIds,
          });
          if (macroOverview && macroOverview.communities.length >= 2) {
            const relPeople = relationSectionPeople(
              rIndex,
              retrieval,
              packetArgs.perception?.player,
              packetArgs.playerScope.join(' '),
              packetArgs.present,
            );
            const existingPairs = relationSectionPairKeys(rIndex, relPeople.here, cp, {
              scene: relPeople.scene,
              player: packetArgs.perception?.player,
            });
            const sceneIds = uniq([
              ...relPeople.here,
              ...(userInterp?.sceneEntities || []).filter((id) => rIndex.entityExists(id) && rIndex.entityKind(id) === 'person'),
            ]);
            const existingPulseIds = new Set<string>([
              ...(turnWorldRumors || []).map((r) => r.pulseId),
              ...turnLwRecallLines.map((r) => r.pulseId),
            ]);
            const uiLang: 'zh' | 'en' = (this.settings as { uiLang?: string }).uiLang === 'en' ? 'en' : 'zh';
            const briefResult = buildMacroFactionBrief({
              overview: macroOverview,
              sceneEntityIds: sceneIds,
              existingRelationPairs: existingPairs,
              existingPulseIds,
              lang: uiLang,
              index: rIndex,
              playerId: prof?.profile.playerId ?? rIndex.playerId ?? null,
              maxChars: 320,
            });
            if (briefResult.text) {
              packetArgs.macroFactionBrief = briefResult.text;
            }
          }
        }
        // Only the story and its repairs append recallNote. The characters' private
        // planning prompt must still have self-contained, unlinked history.
        Object.assign(packetArgs,{storyRecall:recallNote});
        let packet = buildPacket(packetArgs);
        // A comparison note is optional. Do not displace mandatory memory or
        // fall back to a separate model call when the packet is already full.
        if((op==='normal'||op==='swipe'||op==='regenerate')&&!continuing&&lastIsUser&&userEntry&&!privateScene&&!leapTo&&!jumpTo&&!this.inOtherFrame()){
          try{
            const names=uniq([...(prevGmInterp?.present||[]),...(userInterp?.sceneEntities||[]),...sceneSeeds])
              .filter(id=>playerIdentityId(rIndex,id)!==(prof?.profile.playerId||rIndex.playerId))
              .map(id=>rIndex.entityName(id)).filter(Boolean);
            const hint=alignmentReminder(this,(orderStep?.action||'')+' '+this.ooc(userEntry.text).story,names);
            if(hint&&packet.text.length+hint.length+512<=packetArgs.budgetChars){
              recallNote+=hint;
              packetArgs.budgetChars-=hint.length;
              Object.assign(packetArgs,{storyRecall:recallNote});
              log.watch('assemble')('ok','本局变化备忘已加入正文 · '+hint.length+' 字符');
            }
          }catch{log.watch('skip')('skipped','本局变化依据暂时不可用，沿用当前记录。');}
        }
        packed('ok','基础记忆包 '+packet.text.length+' 字符 · 检索、资产及原作补充 '+recallNote.length+' 字符');
        // 角色盘算: the people here who think before they act get this reply's moves worked out first (in a judged
        // fight the ruling has the fighters' moves)
        if (fresh && !leapTo && !continuing && !ruling && this.settings.mindPlans !== false) {
          // who the player's message involves: named in it, referred to (one candidate), or in the scene it sets
          const involved = uniq([...(userInterp?.sceneEntities || []), ...userRefs.filter((r) => r.candidates?.length === 1).map((r) => r.candidates![0])]);
          const plan=this.host.historyPlan?.(operationId);
          const mindText=()=>plan?.excerpts?.size ? buildPacket({...packetArgs,storyRecall:undefined,historyPlan:{...plan,report:()=>{}}}).text : packet.text;
          const minds = await this.planMinds(rIndex, retrieval, mindText, userEntry!, prevGm, prof?.profile.personaName || '', involved, abort.signal, operationId, lwAllowed ? turnLwReduced.agendas : undefined);
          this.checkFences(fences, excludeLast);
          if (minds) { packetArgs.minds = minds; packet = buildPacket(packetArgs); }
        }
        const engineContext = this.gmContext(packet.text, userEntry?.text, !!leapTo) + recallNote;
        const loreNames = uniq([...[...(offered?.actors || []), ...required.flatMap((o) => o.actors)].map((a) => index.entityName(a)), ...orderSteps.flatMap((s) => s.actors || []), ...sideSteps.flatMap((s) => s.actors || []), ...this.loreNames(index, retrieval, plan)]).slice(0, 16);

        // Draft (private)
        log.stage = 'draft';
        this.setStatus('generating', 'Generating (private draft)…');
        trace.prompts.push({ kind: 'engine_context', text: engineContext });
        const firstDraft = () => this.timeStep('draft', this.withTimeout(this.host.model.generateDraft({ engineContext, requiredEvidence:recallNote, loreNames, lengthNote: continuing ? '' : this.lengthNote(!!leapTo), instruction: continuing ? applyPrompt(this.host.promptPolicy?.(),'repair',CONTINUE_INSTRUCTION) : '', excludeLastAssistant: excludeLast, signal: abort.signal }), this.settings.draftTimeoutMs, abort.signal, this.draftTimeoutMessage()));
        let draft = await firstDraft();
        this.checkFences(fences, excludeLast);
        // An empty draft is usually a one-off (live: DeepSeek returned ~3.9k output tokens and no text): ask once more.
        if (!continuing && !draft.trim()) {
          const info = this.host.model.lastDraftInfo?.() || null;
          this.rejects.push(`draft: empty reply resent once${info ? ` (finish ${info.finish ?? '?'}, ${info.outputTokens ?? '?'} output tokens, ${info.reasoningTokens ?? 0} reasoning)` : ''}`);
          draft = await firstDraft();
          this.checkFences(fences, excludeLast);
        }
        let candidate = continuing ? joinContinuation(continuedEntry!.text, draft) : draft;
        if (!continuing && !draft.trim()) {
          const info = this.host.model.lastDraftInfo?.() || null;
          const why = info ? ` twice (last: finish reason ${info.finish ?? 'unknown'}, ${info.outputTokens ?? '?'} output tokens of which ${info.reasoningTokens ?? 0} reasoning${info.maxTokens ? `, limit ${info.maxTokens}` : ''})` : ' twice';
          const hint = info?.finish === 'length' || (info?.reasoningTokens && info.outputTokens && info.reasoningTokens >= info.outputTokens * 0.9)
            ? ' The model spent its output on reasoning: lower its reasoning effort or raise the max response length.'
            : info?.finish === 'content_filter' ? ' The provider\'s content filter blocked the reply.' : ' If it repeats, check the story connection (a preset or regex that removes the whole reply, a content filter, or a reasoning setting).';
          throw new EngineError('provider_failure', `the model returned an empty reply${why}.${hint}`);
        }

        // Validate / repair loop (finite)
        let accepted: { review: ReviewResult; adj: Awaited<ReturnType<typeof adjudicateInterval>> | null } | null = null;
        let lastViolations: string[] = [];
        let lastResort = false; // one extra, harsher repair when HARD problems survive the normal repairs
        for (let attempt = 0; attempt <= this.settings.maxRepairs + (lastResort ? 1 : 0); attempt++) {
          log.stage = 'evaluate';
          this.setStatus('validating', attempt > this.settings.maxRepairs ? 'Re-checking final HARD repair…' : attempt ? `Re-checking repaired draft (${attempt}/${this.settings.maxRepairs})…` : 'Validating…');
          const actualMacroBrief = packet.includedMacroFactionBrief;
          let review = await this.reviewCandidate({ text: candidate, verifiedAssets, orderSteps, sideSteps, index: rIndex, userEntry: lastIsUser || op !== 'continue' ? userEntry : null, operationId, signal: abort.signal, mode: 'draft', plan, forced: planInfo.forced, sceneSeeds, reevalReasons: null, stagedNotes: lp?.notes || [], stagedHard: lp?.stagedHard, fences, attempt, offered, required, jumpTo, chance, leapTo, ruling, combatFailed, hostile, accept: !!turn?.accept, livingWorldBackground: turnLivingWorldBg, macroFactionReviewBrief: actualMacroBrief });
          this.checkFences(fences, excludeLast);
          // Interval adjudication for the proposed advance. The review that sees the staged results may place the
          // reply's end later: then the events whose windows close in the extra time are settled too (live finding:
          // the first review ended before 14:00, the second at 14:30, and an event due at 14:00 was never settled).
          let adj: Awaited<ReturnType<typeof adjudicateInterval>> | null = null;
          let adjTo = clock;
          for (let round = 0; round < 3; round++) {
            const end = review.gate.sceneEnd;
            if (!end || review.gate.flashback || end.lo <= adjTo) break;
            log.stage = 'adjudicate';
            const more = await adjudicateInterval({
              pack, state: this.overlay(rIndex.state, [...review.gate.records, ...(adj?.records || [])]), fromExclusive: clock, toInclusive: end.lo,
              exclude: new Set(review.gate.records.map((r) => r.packEventId).filter(Boolean) as string[]),
              port: this.host.model, plan, forcedAllowed: planInfo.forced || this.settings.forcedPlannerAttempt, signal: abort.signal, operationId, facts: review.facts,
              log: (l) => this.debugLog('task', l), companions: (prevGmInterp?.present || []).filter((id) => review.gate.present.includes(id)),
            });
            adjTo = end.lo;
            this.checkFences(fences, excludeLast);
            const prev = adj as Awaited<ReturnType<typeof adjudicateInterval>> | null;
            adj = prev ? { ...prev, records: [...prev.records, ...more.records], basis: [...prev.basis, ...more.basis], notes: [...prev.notes, ...more.notes], stagedHard: new Map([...prev.stagedHard, ...more.stagedHard]), forcedUsed: prev.forcedUsed || more.forcedUsed } : more;
            if (!more.records.length) break;
            // The evaluator must see staged offscreen history: review again with it (not a repair).
            log.stage = 'evaluate';
            const stagedIndex = this.readIndex(pack, this.overlay(rIndex.state, adj.records.filter((r) => r.storyTime.lo <= end.lo)));
            const stagedHard = new Map([...(lp?.stagedHard || []), ...adj.stagedHard]);
            review = await this.reviewCandidate({ text: candidate, verifiedAssets, orderSteps, sideSteps, index: stagedIndex, userEntry: lastIsUser || op !== 'continue' ? userEntry : null, operationId, signal: abort.signal, mode: 'draft', plan, forced: planInfo.forced, sceneSeeds, reevalReasons: null, stagedNotes: [...(lp?.notes || []), ...adj.notes], stagedHard, fences, attempt, offered, required, jumpTo, chance, leapTo, ruling, combatFailed, hostile, accept: !!turn?.accept, livingWorldBackground: turnLivingWorldBg, macroFactionReviewBrief: actualMacroBrief });
            const stagedTimeBound = review.gate.timeBound;
            // Gate HARD crossing with staged offscreen occurrences against the committed clock
            review.gate = runGate({
              orderStepIds: orderSteps.length ? orderSteps.map((s) => s.step_id) : undefined,
              sideStepIds: sideSteps.length ? sideSteps.map((s) => s.step_id) : undefined,
              pack, index: stagedIndex, text: review.text, userText: userEntry?.text || '', userSource: userEntry ? { messageId: userEntry.messageId, contentHash: userEntry.contentHash } : null,
              evaluation: review.evaluation, retrieval: review.retrieval, claims: review.claims, plan, clockTick: clock, stagedHard, mode: 'draft', forced: planInfo.forced, voice: playerVoice(this.settings.playerVoice), pacing: this.pacing(), bindingDecisions: this.bindingDecisionCount(stagedIndex.state, pack, stagedIndex.state.clock.lo), hasOoc: this.ooc(userEntry?.text).ooc.length > 0, playerId: prof?.profile.playerId || null, personaName: prof?.profile.personaName, offered, required, chanceCompanions: chance, chanceBlocking: attempt === 0, leap: !!leapTo,
              combat: combatReview(pack, { leap: !!leapTo, draft: true, ruling, failed: combatFailed }),
              hostility: { due: hostile, playerId: prof?.profile.playerId || null }, names: review.names, accept: !!turn?.accept,
            });
            if (review.timeWarnings?.length) review.gate.warnings.push(...review.timeWarnings);
            review.gate.timeBound = stagedTimeBound;
            this.checkFences(fences, excludeLast);
          }
          const violations = [...review.gate.violations, ...review.gate.coverageGaps.map((g) => `Coverage gap: ${g}`)];
          log.reviewed(attempt + 1, candidate.length, review.text.length, review.evaluation.violations.map(v => v.code), violations, review.gate.warnings);
          trace.attempts.push({ candidateHash: sha256(candidate), violations, coverageGaps: review.gate.coverageGaps, manifestId: review.manifest?.manifestId || '',
            ...(this.settings.debug ? { draft: candidate, warnings: review.gate.warnings.slice(0, 20) } : {}) });
          if (!violations.length && review.manifest?.complete) { accepted = { review, adj }; break; }
          lastViolations = violations;
          const hardStuck = !lastResort && attempt === this.settings.maxRepairs && violations.some((v) => /\bHARD\b/.test(v));
          if (attempt >= this.settings.maxRepairs && !hardStuck) break;
          if (hardStuck) lastResort = true;
          log.stage = 'repair';
          this.setStatus('generating', hardStuck ? 'Final HARD repair…' : `Repairing draft (${attempt + 1}/${this.settings.maxRepairs})…`);
          const facts = review.facts || packet.facts;
          const prevRetrieval = packetArgs.retrieval;
          packetArgs.retrieval = mergeRetrieval(packetArgs.retrieval, review.retrieval);
          packetArgs.stagedNotes = adj?.notes || [];
          try {
            packet = buildPacket(packetArgs);
          } catch (e) {
            // What the rejected draft added does not fit: repair with the context that fitted for the
            // draft (the review's facts still reach the repair instruction) instead of failing the turn.
            if (!(e instanceof EngineError && e.kind === 'capacity')) throw e;
            packetArgs.retrieval = prevRetrieval;
            packet = buildPacket(packetArgs);
            this.rejects.push(`repair: kept after a fix: the records the rejected draft added did not fit the context budget; repaired with the draft's context`);
          }
          const replyEnd = Math.max(review.gate.sceneEnd?.hi ?? clock, clock);
          const hardReqs = hardStuck ? pendingHard(pack, rIndex.state)
            .filter((h) => h.lo <= replyEnd || violations.some((v) => v.includes(h.event.title)))
            .map((h) => `${h.event.title} (${formatTick(h.lo)}${h.hi !== h.lo ? `–${formatTick(h.hi)}` : ''}): ${h.event.required_description}`) : [];
          let route: string[] = [];
          if (hardStuck) {
            // Plan a concrete in-world route for the broken HARD event(s) from the actual situation, then repair along it.
            const anchors = pendingHard(pack, rIndex.state).filter((h) => h.lo <= replyEnd || violations.some((v) => v.includes(h.event.title))).map((h) => h.event.id);
            const c = this.campaign()!;
            (c as CampaignData & { _affectedAnchors?: Id[] })._affectedAnchors = uniq([...((c as CampaignData & { _affectedAnchors?: Id[] })._affectedAnchors || []), ...anchors]);
            this.setStatus('planning', 'Planning a route for the HARD event…');
            const situation = `${this.recentSituation(index)}\nCurrent turn — player input: ${this.ooc(userEntry?.text).story || '(none)'}\nWhy the drafts were rejected: ${violations.slice(0, 4).join(' | ')}`;
            planInfo = await this.ensurePlan(index, abort.signal, operationId, { force: true, situation }).catch((e) => { if (e instanceof EngineError && e.kind === 'cancelled') throw e; return planInfo; });
            plan = planInfo.plan;
            packetArgs.plan = plan; packetArgs.forced = planInfo.forced;
            route = (plan?.steps || []).filter((s) => s.status !== 'invalidated' && (!s.serves_anchor || anchors.includes(s.serves_anchor)))
              .map((s) => `${formatTick(s.earliest)}–${formatTick(s.latest)} ${s.actors.map((a) => index.entityName(a)).join(', ')}: ${s.action} (${s.means})`).slice(0, 6);
            try {
              packet = buildPacket(packetArgs);
            } catch (e) {
              if (!(e instanceof EngineError && e.kind === 'capacity')) throw e;
              packetArgs.retrieval = prevRetrieval;
              try { packet = buildPacket(packetArgs); } catch (e2) {
                if (!(e2 instanceof EngineError && e2.kind === 'capacity')) throw e2;
              }
            }
          }
          const repairCtx = this.gmContext(packet.text, userEntry?.text, !!leapTo) + recallNote;
          trace.prompts.push({ kind: hardStuck ? 'repair_hard_last_resort' : `repair_${attempt + 1}`, text: repairCtx });
          const repairInstruction = applyPrompt(this.host.promptPolicy?.(),'repair',hardStuck ? HARD_LAST_RESORT_INSTRUCTION(violations.slice(0, 8), hardReqs, facts.slice(0, 6000), route) : REPAIR_INSTRUCTION(violations.slice(0, 8), facts.slice(0, 6000)));
          draft = await this.timeStep('repair', this.withTimeout(this.host.model.generateDraft({ engineContext: repairCtx, requiredEvidence:recallNote, loreNames: uniq([...loreNames, ...this.loreNames(index, retrieval, plan)]).slice(0, 16), lengthNote: continuing ? '' : this.lengthNote(!!leapTo), instruction: (continuing ? CONTINUE_INSTRUCTION + '\n' : '') + repairInstruction + (continuing ? `\nExisting part of the reply (keep it unchanged; output only the continuation):\n${continuedEntry!.text}` : ''), excludeLastAssistant: excludeLast, signal: abort.signal }), this.settings.draftTimeoutMs, abort.signal, this.draftTimeoutMessage()));
          this.checkFences(fences, excludeLast);
          candidate = continuing ? joinContinuation(continuedEntry!.text, draft) : draft;
        }
        if (!accepted) {
          throw new EngineError('narrative_validation_failure', `The reply could not be validated within ${this.settings.maxRepairs} repairs${lastResort ? ' plus a final HARD repair' : ''}. Last problems: ${lastViolations.slice(0, 3).join(' | ')}`);
        }

        // Commit
        log.stage = 'commit';
        this.setStatus('committing', 'Saving…');
        this.checkFences(fences, excludeLast);
        const commitId = newId('cmt');
        const lastEntry = this.host.readTranscript().slice(-1)[0];
        const messageId = (op === 'swipe' || op === 'continue') && lastEntry && lastEntry.role === 'gm' ? lastEntry.messageId : newId('msg');
        const variantId = newId('var');
        const contentHash = this.host.hashAssistant(candidate);
        const interp = this.interpretationFromGate(messageId, variantId, contentHash, accepted.review.gate, accepted.review, index, userEntry, clock, 'engine_commit', commitId);
        if (plan) interp.planId = plan.planId;
        if (turn?.accept) interp.accepted = { waived: accepted.review.gate.waived || [] };
        if (accepted.adj) {
          mergeClosingBeats(interp.records, accepted.adj.records, rIndex.state);
          for (const r of accepted.adj.records) r.triggerCommitId = commitId;
          interp.records.push(...accepted.adj.records);
          interp.offscreenBasis = accepted.adj.basis;
        }
        // the leap's settled events come first (they are earlier than everything the reply records)
        if (lp) { for (const r of lp.records) r.triggerCommitId = commitId; interp.records.unshift(...lp.records); }
        if (continuing && continuedEntry) {
          // the first part's settled events and time, first (they are earlier than what the continuation adds)
          for (const r of carried) if (r.triggerCommitId) r.triggerCommitId = commitId;
          interp.records.unshift(...carried);
          if (continuedInterp?.offscreenBasis?.length) interp.offscreenBasis = [...continuedInterp.offscreenBasis, ...(interp.offscreenBasis || [])];
          // the reply never ends before its first part did
          if (continuedInterp?.sceneEnd && !continuedInterp.flashback && (!interp.sceneEnd || interp.sceneEnd.lo < continuedInterp.sceneEnd.lo)) interp.sceneEnd = continuedInterp.sceneEnd;
          // the revised message replaces the old logical reply; its old effects are not counted twice
          interp.dependsOn = interp.dependsOn.filter((d) => d.messageId !== continuedEntry.messageId);
        }
        if (ruling) {
          interp.records.push(rulingRecord(ruling, { lo: jumpTo ?? clock, hi: jumpTo ?? clock, precision: 'minute' }, (id) => this.fighterName(rIndex, prof?.profile ?? null, id)));
          interp.combat = ruling;
        }
        if (interp.sceneEnd && !interp.flashback && interp.sceneEnd.lo > clock) interp.records.push(this.timeAdvance(interp.sceneEnd, commitId));
        // what the events this reply settles do to the relations this game has to work out (carried with a continuation)
        for (const r of await this.relationRecords(index.state, interp.records, abort.signal, operationId)) { r.triggerCommitId = commitId; interp.records.push(r); }
        this.checkFences(fences, excludeLast);
        if (prof && this.host.panelRelations) {
          recordPanelRelations(rIndex,interp,prof.profile.playerId,this.host.panelRelations(candidate,true));
        }
        this.stampBasis(interp, index, accepted.review.text);
        // Only the accepted candidate's coverage manifest is retained (rejected drafts stay out of storage).
        if (accepted.review.manifest) { c.manifests[accepted.review.manifest.manifestId] = accepted.review.manifest; trimManifests(c); }
        const info = this.host.model.lastDraftInfo?.() || null;
        this.lastReply = { chars: replyChars(continuing ? draft : candidate), ...(info || {}) };
        if (turn) {
          // the reply passed with the copilot's proposal in place: the player decides on both together
          this.setStatus('awaiting', 'Waiting for the player to approve the correction');
          const ok = await turn.decide({ reply: candidate, waived: accepted.review.gate.waived || [] }, abort.signal);
          if (!ok) throw new EngineError('cancelled', 'the correction was not approved');
          this.checkFences(fences, excludeLast);
          for (const m of c.manualRecords || []) if (m.provisional === turn.id) delete m.provisional;
          this.setStatus('committing', 'Saving…');
        }
        log.stage = 'publish';
        const done = await this.commit(c, {
          op, interp, fences, candidate, commitId, messageId, variantId, contentHash,
          livingWorldBatches: stagedLivingBatches,
          livingWorldTickCache: stagedTickCache,
          livingWorldCatchupCaches: stagedCatchupCaches,
        });
        // from here the reply is in the conversation and the world state includes it
        committed = true;
        saved = done.saved;
        committedPlayerId = prof?.profile.playerId || this.current?.index.playerId || undefined;
        if (!done.saved) {
          // never reported as a success: the reply is there, but a reload would not have it (Retry saves again)
          const msg = `The reply is in the chat, but saving it failed (${c.recoveryState.reason || 'unknown error'}). Use Retry to save again.`;
          trace.error = msg;
          log.stopAt('committing', 'persistence_failure', new Error(msg), 'save');
          this.setStatus('error', msg, { errorKind: 'persistence_failure', canRetry: true });
          this.notice('error', `${labelForError('persistence_failure')}: ${msg}`);
          return false;
        }
        if (info?.finish === 'length') {
          const zhNote = [info.maxTokens ? `上限 ${info.maxTokens} token` : '', info.reasoningTokens ? `思考用了 ${info.reasoningTokens}` : ''].filter(Boolean).join('；');
          const enNote = [info.maxTokens ? `limit ${info.maxTokens} tokens` : '', info.reasoningTokens ? `thinking used ${info.reasoningTokens}` : ''].filter(Boolean).join('; ');
          this.notice('warn', this.tr(`回复在输出上限处被截断${zhNote ? `（${zhNote}）` : ''}。请在 API 预设里调高「最大回复长度」。`,
            `The reply was cut off at the output limit${enNote ? ` (${enNote})` : ''}. Raise the maximum response length in your API preset.`));
        }
        trace.outcome = 'committed';
        // Post-commit impact (best effort; never blocks the accepted reply)
        const impactDone=log.watch('post_commit');
        try { await this.postCommitImpact(interp, abort.signal, operationId); impactDone('ok'); } catch (e) { impactDone('fallback',(e as Error).message); this.host.log('warn', 'impact assessment failed: ' + (e as Error).message); }
        this.setStatus('idle', 'Ready');
        return true;
      });
    } catch (e) {
      const err = e instanceof Error ? e as EngineError : new EngineError('provider_failure', String(e));
      const kind = err.kind || 'provider_failure';
      const phase = this.status.phase === 'error' || this.status.phase === 'conflict' ? 'reconciling' : this.status.phase;
      log.stopAt(phase, kind, err, kind === 'invalid_pack' || kind.startsWith('pack_') ? 'pack' : undefined);
      trace.outcome = kind === 'cancelled' ? 'cancelled' : kind === 'stale_response' ? 'stale' : 'failed';
      trace.error = err.message;
      // the chat was changed under the operation: the conversation and the campaign the host has now are another
      // chat's, and nothing of this operation is written there (not the reply it replaced, not its failure)
      const elsewhere = (this.host.chatId() || '') !== opChat;
      if (elsewhere) trace.outcome = 'stale';
      if (!committed && !elsewhere) {
        if (prior && (op === 'regenerate' || op === 'swipe')) {
          try { await this.host.restorePrior(op, prior); } catch (re) { this.host.log('error', 'failed to restore prior reply: ' + (re as Error).message); }
        }
        if (kind === 'cancelled' || kind === 'stale_response') {
          this.setStatus('idle', kind === 'stale_response' ? 'Discarded a stale result after the transcript changed.' : 'Cancelled.');
          if (kind === 'stale_response') this.notice('info', 'The transcript changed while the reply was being prepared; the stale result was discarded.');
        } else {
          // what failed is kept with the game (Retry runs the same operation again, also after a reload)
          const c = this.campaign();
          if (c && kind !== 'conflicting_transcript') {
            if (c.recoveryState.status === 'unsaved') c.recoveryState.op = op;
            else c.recoveryState = { status: 'error', errorKind: kind, reason: redactDiagnostic(err.message), at: this.host.now(), op };
          }
          this.setStatus(kind === 'conflicting_transcript' ? 'conflict' : 'error', err.message, { errorKind: kind, canRetry: kind !== 'conflicting_transcript' });
          if (!turn) this.notice('error', `${labelForError(kind)}: ${err.message}`);
        }
      }
      return false;
    } finally {
      log.close();
      const agg = new Map<string, { ms: number; count: number; retries: number }>();
      // Aggregate retries under the first start, independent of completion order.
      for (const s of this.stepTimes.slice().sort((a,b)=>a.started-b.started)) { const a = agg.get(s.step) || { ms: 0, count: 0, retries: 0 }; a.ms += s.ms; a.count++; if (s.retry) a.retries++; agg.set(s.step, a); }
      const ok = trace.outcome === 'committed';
      this.lastTimings = { op, totalMs: Date.now() - opStart, ok, steps: [...agg].map(([step, a]) => ({ step, ...a })), reply: ok ? this.lastReply : null, repairs: trace.attempts.filter((a) => a.violations.length).map((a) => a.violations), ...splitRejects(this.rejects), tokens: this.host.model.takeUsage?.() || null, memo: (this.memo()?.hits ?? memoAt) - memoAt, memoStale: this.memo()?.takeStale() };
      if (trace.outcome === 'failed' && this.campaign() === c0 && (this.host.chatId() || '') === opChat) {
        const rs = c0.recoveryState;
        const clock = this.current?.replay.state.clock.lo;
        if (rs.status !== 'ok') {
          rs.diagnostic = log.snapshot(c0, this.settings, operationId, op, this.host.now(), clock == null ? undefined : fromTick(clock), this.rejects, this.lastTimings.tokens);
          if (rs.status === 'error') {
            rs.details = redactDiagnostic(this.failureReport(trace, this.lastTimings));
            void this.host.save().catch(() => {});
          }
        }
      }
      this.lastReport = this.settings.debug && trace.outcome !== 'cancelled' && trace.outcome !== 'stale' ? this.failureReport(trace, this.lastTimings, true) : null;
      log.finish({outcome:trace.outcome,reason:trace.error,revision:c0.revision,notes:this.rejects.slice(),
        usage:this.lastTimings.tokens,diagnosis:c0.recoveryState.diagnostic?.operationId===operationId?c0.recoveryState.diagnostic:undefined});
      if (this.settings.debug) this.debugLog('timing', this.lastTimings);
      this.opActive = null;
      this.emit();
      if (committed && saved && this.host.onTurnCommitted && this.host.isWriter?.() !== false) {
        const cPost = this.campaign();
        const postChatId = this.host.chatId();
        if (cPost && postChatId && postChatId === opChat && this.current) {
          const newOccurrenceIds: string[] = [];
          for (const id of this.current.replay.state.occurrences.keys()) {
            if (!preOpOccIds.has(id)) newOccurrenceIds.push(id);
          }
          const newPulseIds: string[] = [];
          if (cPost.livingWorld) {
            const postLwTick = this.storyNow() ?? this.current.replay.state.clock.lo;
            const postLw = reduceLivingWorld(cPost.livingWorld, cPost.manifest, this.current.replay, postLwTick);
            const seenPostPulses = new Set<string>();
            for (const p of [...postLw.pulses, ...postLw.archivedPulses]) {
              if (!preOpPulseIds.has(p.id) && !seenPostPulses.has(p.id)) {
                seenPostPulses.add(p.id);
                newPulseIds.push(p.id);
              }
            }
          }
          try {
            this.host.onTurnCommitted({
              chatId: postChatId,
              branchId: cPost.branchId,
              index: this.current.index,
              newOccurrenceIds,
              newPulseIds,
              player: committedPlayerId,
            });
          } catch { /* never break runOperation */ }
        }
      }
      // Rebuild once more in case the source changed while we were busy (deterministic, no model).
      if (!committed) void this.reconcile('post_operation', { allowModel: false }).catch(() => undefined);
    }
  }

  /** The accepted reply into the conversation and the world state. One rule decides everything after the host was
   *  asked to publish: is the reply in the conversation (found by its variant id) or not.
   *  - Not there: nothing happened (throws; the caller puts a replaced reply back).
   *  - There: its interpretation is applied and the state rebuilt, whatever else failed; `saved: false` when the
   *    host could not store it (recoveryState `unsaved`, cleared by the next save that succeeds).
   *  The journal (pendingTransaction) is written with the reply by the host's publish and covers a crash between the
   *  two: recoverPending applies the same rule after a reload. */
  private async commit(c: CampaignData, a: {
    op: OpType; interp: Interpretation; fences: Fences; candidate: string; commitId: string; messageId: string; variantId: string; contentHash: string;
    livingWorldBatches?: LivingWorldBatch[];
    livingWorldTickCache?: LivingWorldCacheEntry;
    livingWorldCatchupCaches?: LivingWorldCacheEntry[];
  }): Promise<{ saved: boolean }> {
    c.pendingTransaction = {
      commitId: a.commitId, operationId: a.fences.operationId, predecessorRevision: c.revision, sourceFingerprint: a.fences.sourcePrefixHash, targetHash: a.contentHash,
      opType: a.op, interpretation: a.interp,
    };
    let failure: Error | null = null;
    this.publishing = true;
    const monitor=turnLog(this.host.model);
    const published=monitor?.watch('publish');
    try {
      // Native publication (saveReply + lifecycle events) and a durable save of chat + journal.
      await this.host.publish({ op: a.op, text: a.candidate, commitId: a.commitId, messageId: a.messageId, variantId: a.variantId, contentHash: a.contentHash }, a.interp);
    } catch (e) {
      failure = e as Error;
    } finally {
      this.publishing = false;
    }
    c.pendingTransaction = null;
    if (!this.applyLanded(c, a.interp, a.commitId)) {
      published?.('failed',failure?.message||'未能在聊天记录里找到刚才的回复');
      throw new EngineError('persistence_failure', failure ? 'Publishing the accepted reply failed: ' + failure.message : 'the accepted reply did not land in the transcript');
    }
    published?.(failure?'fallback':'ok',failure?.message);
    const updated=monitor?.watch('world_update');
    // Deterministic rebuild with the new interpretation (no model calls).
    const entries = this.host.readTranscript();
    const pack = this.pack();
    const r = replay({ pack, branchId: c.branchId, bootstrap: c.bootstrapRecords, manual: c.manualRecords, entries, store: c.interpretations });
    if (r.issue) this.host.log('warn', 'post-commit replay issue: ' + r.issue.reasons.join('; '));
    this.current = { replay: r, index: this.readIndex(pack, r.state) };
    if (!r.issue) { this.pruneFocus(c, pack, r.state); this.prunePreferred(c, pack, r.state); }
    c.ledgerRecords = r.ledger;
    c.manifest = entries.map((e) => ({ messageId: e.messageId, variantId: e.variantId, contentHash: e.contentHash, role: e.role }));
    c.transcriptFingerprint = r.fingerprint;
    c.revision++;
    // plan step readiness follows enacted steps
    const plan = this.activePlan();
    if (plan) {
      const { plan: p2 } = refreshPlan(plan, r.state, r.state.clock.lo, this.settings.readyWindowMinutes);
      c.planRevisions = c.planRevisions.map((x) => (x.planId === p2.planId ? p2 : x));
    }
    updated?.(r.issue?'fallback':'ok',r.issue?r.issue.reasons.join(' / '):'版本 '+c.revision+' · 账本 '+r.ledger.length+' 条');
    const saved=monitor?.watch('save');
    // Save the landed reply and the resolved error together. A failed write
    // below replaces this with 'unsaved' so retry only persists, never resends.
    if (a.livingWorldBatches?.length) {
      const lw = this.ensureLivingWorldState(c);
      for (const batch of a.livingWorldBatches) {
        if (!lw.batches.some((b) => b.id === batch.id)) lw.batches.push(batch);
      }
    }
    if (a.livingWorldTickCache || a.livingWorldCatchupCaches?.length) {
      c.livingWorldCache ||= {};
      if (a.livingWorldTickCache) c.livingWorldCache.tick = a.livingWorldTickCache;
      if (a.livingWorldCatchupCaches?.length) {
        const merged: Record<string, LivingWorldCacheEntry> = { ...(c.livingWorldCache.catchups || {}) };
        for (const entry of a.livingWorldCatchupCaches) merged[entry.key] = entry;
        const rows = Object.entries(merged);
        if (rows.length > 24) {
          rows.sort((x, y) => y[1].at - x[1].at || x[0].localeCompare(y[0]));
          c.livingWorldCache.catchups = Object.fromEntries(rows.slice(0, 24));
        } else {
          c.livingWorldCache.catchups = merged;
        }
      }
    }
    if(!r.issue && c.recoveryState.status==='error')c.recoveryState={status:'ok'};
    try {
      await this.host.save();
      saved?.('ok','聊天与账本已保存并读回确认');
    } catch (e) {
      saved?.('failed',(e as Error).message);
      c.recoveryState = { status: 'unsaved', reason: (e as Error).message, at: this.host.now() };
      return { saved: false };
    }
    if (c.recoveryState.status === 'unsaved') c.recoveryState = { status: 'ok' };
    return { saved: true };
  }

  /** Bind a published reply's interpretation to the reply as it is in the conversation (found by its variant id; the
   *  host may have changed the text on the way in — whitespace, its own text rules) and add it to the store. False
   *  when no such reply is there. */
  private applyLanded(c: CampaignData, interp: Interpretation, commitId: string): boolean {
    const landed = this.host.readTranscript().find((e) => e.role === 'gm' && e.variantId === interp.variantId);
    if (!landed) return false;
    if (landed.contentHash !== interp.contentHash || landed.messageId !== interp.messageId) {
      for (const r of interp.records) for (const ref of r.sourceRefs) if (ref.messageId === interp.messageId && ref.variantId === interp.variantId) { ref.messageId = landed.messageId; ref.contentHash = landed.contentHash; }
      interp.contentHash = landed.contentHash;
      interp.messageId = landed.messageId;
      interp.key = baseKey(landed);
    }
    const list = interpretationsFor(c.interpretations, interp.key);
    if (!list.some((x) => x.commitId === commitId)) list.push(interp);
    c.interpretations[interp.key] = list;
    c.acceptedHead = commitId;
    return true;
  }

  /** Journal recovery after reload/crash: a reply that was published is finalized, anything else is dropped. */
  private recoverPending(c: CampaignData) {
    const j = c.pendingTransaction;
    if (!j) return;
    c.pendingTransaction = null;
    this.host.log('info', this.applyLanded(c, j.interpretation, j.commitId) ? `recovered journaled commit ${j.commitId}` : `discarded unpublished journal ${j.commitId}`);
  }

  /** Retry: save again after a persistence failure, then run the failed operation again (the same kind). */
  async retry(): Promise<void> {
    const c = this.campaign();
    if (!c || this.opActive) return;
    const failed = c.recoveryState.op;
    if (c.recoveryState.status === 'unsaved') {
      const before = c.recoveryState;
      let monitor:import('./diagnostics').MonitorSink|undefined,done:ReturnType<import('./diagnostics').MonitorSink['begin']>|undefined;
      try{
        monitor=this.host.monitor?.({id:newId('op'),op:'save',started:Date.now(),revision:c.revision,messages:c.manifest.length,pack:c.packVersion});
        done=monitor?.begin('save');
      }catch{ /* optional */ }
      const recorded=(reason?:string)=>{
        try{
          done?.(reason?'failed':'ok',reason);
          monitor?.finish({outcome:reason?'failed':'committed',where:reason?'save':undefined,reason,notes:[],revision:c.revision});
        }catch{ /* optional */ }
      };
      // saved as settled: a reload after this save must not ask for it again
      c.recoveryState = { status: 'ok' };
      try {
        await this.host.save();
        recorded();
        this.setStatus('idle', 'Saved');
      } catch (e) {
        recorded((e as Error).message||'保存失败');
        c.recoveryState = { ...before, diagnostic: undefined, reason: redactDiagnostic((e as Error).message), at: this.host.now() };
        this.setStatus('error', 'Save failed again: ' + (e as Error).message, { errorKind: 'persistence_failure', canRetry: true });
        return;
      }
      if (!failed) return;
    }
    // A stored conflict is replayed as-is; on Retry, drop it so the message is checked again by the current code
    // (live finding: a conflict stored before a gate fix kept the replay stopped after the update).
    const issue = this.current?.replay.issue;
    if (issue?.status === 'conflict' && issue.entry) {
      const key = baseKey(issue.entry);
      const keep = interpretationsFor(c.interpretations, key).filter((i) => !(i as Interpretation & { conflict?: unknown }).conflict);
      if (keep.length) c.interpretations[key] = keep; else delete c.interpretations[key];
      await this.reconcile('retry').catch(() => undefined);
      return;
    }
    const last = this.host.readTranscript().slice(-1)[0];
    if (failed && failed !== 'rebuild') {
      // the same operation on the conversation as it is now: a reply to the player's message when that is last;
      // otherwise the last reply continued, or written anew
      if (!last || last.role !== 'gm') { await this.runOperation('normal'); return; }
      if (failed === 'regenerate' && this.host.removeLastReply) {
        const prior = await this.host.removeLastReply();
        await this.runOperation(prior ? 'regenerate' : 'normal', prior ?? undefined);
        return;
      }
      await this.runOperation(failed === 'regenerate' ? 'swipe' : failed);
      return;
    }
    // no operation failed: what is left is reading the conversation (the error is over when that goes through)
    const r = await this.reconcile('retry').catch(() => null);
    const cc = this.campaign();
    if (r && !r.issue && cc && cc.recoveryState.status === 'error') {
      cc.recoveryState = { status: 'ok' };
      this.setStatus('idle');
      await this.host.save().catch((e) => { cc.recoveryState = { status: 'unsaved', reason: (e as Error).message, at: this.host.now() }; });
      this.emit();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Narrative integration: the player's profile (from the Persona) and how the world reacts to them

  /** Read the Persona into a checked profile (one model call). */
  private async readProfile(persona: Persona, prev: PlayerProfile | null, signal: AbortSignal | undefined, operationId: string): Promise<{ profile: PlayerProfile; runtimeEntities: import('../domain/types').RuntimeEntity[] }> {
    const initial = this.campaign(), chat = this.host.chatId(), epoch = this.epoch, integrity = this.host.integrity();
    const verify = () => {
      if (initial !== this.campaign() || chat !== this.host.chatId() || epoch !== this.epoch || integrity !== this.host.integrity())
        throw new EngineError('stale_response', '读取玩家人设时聊天已变化。');
      if (signal?.aborted) throw new EngineError('cancelled', '已停止读取玩家人设。');
    };
    const pack = this.pack();
    const index = this.current?.index || new WorldIndex(pack, reduceRecords(pack, []));
    // organizations with their leader and members at the game's time (pack facts), so the Persona's "SCHOOL" is
    // read together with who is in it
    const tick = index.state.clock.lo;
    const members = memberships(index, tick);
    const orgLine = (id: string) => {
      const leader = factAt(index.state, id, 'leader', { tick });
      const ms = members.get(id) || [];
      return [leader.known && typeof leader.value === 'string' ? `leader: ${index.entityName(leader.value)}` : '', ms.length ? `members: ${ms.map((m) => index.entityName(m)).join(', ')}` : ''].filter(Boolean).join('; ');
    };
    const ent = (e: { id: string; name: string; aliases?: string[]; kind: string }) => `${e.id} | ${e.name} | ${(e.aliases || []).join(', ')} | ${e.kind}${e.kind === 'organization' && orgLine(e.id) ? ` | ${orgLine(e.id)}` : ''}`;
    // the user's lorebook entries for what the Persona names (background, read once with the Persona)
    let lore: LoreBackground[] = [];
    try { lore = loreFor((await this.host.lore?.entries()) || [], `${persona.name}\n${persona.description}`, pack); } catch (e) { this.host.log('warn', 'lorebook read failed: ' + (e as Error).message); }
    verify();
    this.lastProfileLore = lore.map((l) => `${l.title}${l.via === 'related' ? ' (related)' : ''}`);
    const profileInput = {
      persona: { name: persona.name, description: persona.description },
      world: { title: pack.pack.title, description: pack.pack.description, language: pack.pack.language },
      registry: { entities_format: 'id | name | aliases | kind | (organizations) leader; members', entities: [...pack.entities.values()].filter((e) => ['person', 'organization', 'place', 'other'].includes(e.kind)).map(ent) },
      ...(lore.length ? { background_lore: lore.map((l) => ({ title: l.title, entity_id: l.entity_id, via: l.via, text: l.text })) } : {}),
      ...(prev ? { previous_profile: { summary: prev.summary, affiliations: prev.affiliations.map((a) => a.name), places: prev.places.map((p) => p.name) } } : {}),
    };
    // the same Persona read against the same world again (a new game): the reading it had (memo.ts)
    const out = await this.asked<ProfileOut>('profile', PROMPTS.profile, profileInput, () => this.withTimeout(callStructured<ProfileOut>(this.host.model, 'profile', PROMPTS.profile, profileInput,
      { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 6000 }), this.settings.taskTimeoutMs * 4, signal));
    verify();
    // 本局设定 is the Persona's alone, read apart from the start-dependent rest (the organizations' people at the game's
    // time): a game started at another time takes the same reading, and with it every lorebook verdict made for it
    // (memo.ts; live: a reading made with the rest worded the changes anew, and the whole check was asked again)
    const wcInput = {
      persona: { name: persona.name, description: persona.description },
      world: { title: pack.pack.title, description: pack.pack.description, language: pack.pack.language },
      ...(lore.length ? { background_lore: lore.map((l) => ({ title: l.title, text: l.text })) } : {}),
    };
    const wc = await this.asked<{ world_changes: NonNullable<ProfileOut['world_changes']> }>('world_changes', PROMPTS.world_changes, wcInput, () => this.withTimeout(callStructured(this.host.model, 'world_changes', PROMPTS.world_changes, wcInput,
      { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 4000 }), this.settings.taskTimeoutMs * 2, signal));
    verify();
    out.world_changes = wc.world_changes;
    out.affiliations = await this.checkAffiliations(out, pack, persona, signal, operationId);
    verify();
    const built = buildProfile(out, pack, index, persona, prev);
    if (lore.length) built.profile.lore = this.lastProfileLore;
    // what the player character can do, read into the abilities (and links into the setting) every person of the world
    // has: the same parts, the same readers (a failed read leaves them without, said in the notes)
    try {
      const abInput = {
        persona: { name: persona.name, description: persona.description },
        public_identity: built.profile.publicIdentity,
        setting: personaSettingMenu(pack),
        ...(lore.length ? { background_lore: lore.map((l) => ({ title: l.title, text: l.text.slice(0, 1500) })) } : {}),
      };
      const ab = await this.asked<PersonaAbilitiesOut>('persona_abilities', PROMPTS.persona_abilities, abInput, () => this.withTimeout(callStructured<PersonaAbilitiesOut>(this.host.model, 'persona_abilities', PROMPTS.persona_abilities, abInput,
        { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 5000 }), this.settings.taskTimeoutMs * 2, signal));
      built.profile.notes.push(...applyPersonaAbilities(ab, built, pack));
    } catch (e) {
      if (signal?.aborted) throw e;
      built.profile.notes.push(`abilities not read from the Persona: ${(e as Error).message}`);
    }
    verify();
    return built;
  }

  /** Which organizations the Persona puts the player in, decided one by one (live: "Level 5的第八位", in the Persona's
   *  本局设定, was read as a change of the world only, and the player was not one of the Level 5s, while an
   *  organization she was only managed from was made hers). The candidates come from the code: the world's
   *  organizations the Persona names (by name or alias), the ones this game's 本局设定 renamed, and the ones the read
   *  gave; a focused call says for each whether the player is a member, about to join, a former member or none. A
   *  failed call keeps the read's. */
  private async checkAffiliations(out: ProfileOut, pack: LoadedPack, persona: Persona, signal: AbortSignal | undefined, operationId: string): Promise<ProfileOut['affiliations']> {
    const read = out.affiliations || [];
    const text = normalizeName(`${persona.name}\n${persona.description}`);
    const base = this.basePack();
    const orgs = [...pack.entities.values()].filter((e) => e.kind === 'organization' || e.kind === 'other');
    const named = (e: { name: string; aliases: string[] }) => [e.name, ...e.aliases].some((n) => [n, n.replace(/[们們]$/, '')].some((x) => { const k = normalizeName(x); return k.length >= 2 && text.includes(k); }));
    const readOf = (id: Id) => read.find((a) => a.existing_id === id || (a.name && pack.entities.get(id)?.name === a.name.trim()));
    const ids = uniq([...read.map((a) => (a.existing_id && pack.entities.has(a.existing_id) ? a.existing_id : null)).filter((x): x is Id => !!x),
      ...orgs.filter((e) => named(e) || base.entities.get(e.id)?.name !== e.name).map((e) => e.id)]).slice(0, 30);
    const own = read.filter((a) => a.name?.trim() && !(a.existing_id && pack.entities.has(a.existing_id)) && !ids.some((id) => readOf(id) === a));
    if (!ids.length && !own.length) return read;
    const index = this.current?.index || new WorldIndex(pack, reduceRecords(pack, []));
    const members = memberships(index, index.state.clock.lo);
    const asRead = (a?: ProfileOut['affiliations'][number]) => (a ? { status: a.status, role: a.role || '' } : null);
    const cands = [
      ...ids.map((id) => { const e = pack.entities.get(id)!; return { ref: id, name: e.name, aliases: e.aliases, about: index.entityNote(id), members: (members.get(id) || []).slice(0, 20).map((m) => index.entityName(m)), read: asRead(readOf(id)) }; }),
      ...own.map((a, i) => ({ ref: `own${i + 1}`, name: a.name.trim(), aliases: [], about: (a.description || '').slice(0, 300), members: a.members || [], read: asRead(a) })),
    ];
    let res: { organizations: { ref: string; status: 'member' | 'joining' | 'former' | 'none'; role?: string; leads?: boolean; secrecy?: 'public' | 'restricted' | 'secret' }[] };
    try {
      const input = { persona: { name: persona.name, description: persona.description }, organizations: cands };
      res = await this.asked('affiliations', PROMPTS.affiliations, input, () => this.withTimeout(callStructured<typeof res>(this.host.model, 'affiliations', PROMPTS.affiliations, input,
        { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 3000 }), this.settings.taskTimeoutMs * 2, signal));
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      this.host.log('warn', `organizations of the Persona not checked: ${(e as Error).message}`);
      return read;
    }
    const verdict = new Map(res.organizations.map((o) => [o.ref, o]));
    const result: ProfileOut['affiliations'] = [];
    for (const c of cands) {
      const v = verdict.get(c.ref);
      const r = c.ref.startsWith('own') ? own[Number(c.ref.slice(3)) - 1] : readOf(c.ref);
      if (!v) { if (r) result.push(r); continue; }
      if (v.status === 'none') continue;
      result.push({ ...(r || { kind: 'organization' as const }), name: r?.name || c.name, existing_id: c.ref.startsWith('own') ? r?.existing_id ?? null : c.ref, status: v.status,
        role: v.role?.trim() || r?.role || '', leads: v.status === 'member' && !!(v.leads ?? r?.leads), secrecy: v.secrecy || r?.secrecy || 'public' });
    }
    return result;
  }

  /** The lorebook entries a Persona read would take as background now (titles; no model call). Without a bound
   *  pack, with the given pack's world. */
  async previewProfileLore(packText?: string): Promise<string[]> {
    const pack = this.campaign() || !packText ? this.pack() : validatePackText(packText).loaded;
    if (!pack) throw new EngineError('invalid_pack', 'the pack is not valid');
    const persona = this.persona();
    return loreFor((await this.host.lore?.entries()) || [], `${persona.name}\n${persona.description}`, pack).map((l) => `${l.title}${l.via === 'related' ? ' (related)' : ''}`);
  }

  // ---------------------------------------------------------------------------------------------
  // 本局设定: this game's changes of the world, and the lorebook entries and pack texts rewritten for them

  /** The changes in effect: the Persona's (marked lines first) and the user's own. */
  worldChanges(): WorldChange[] {
    const c = this.campaign();
    const prof = this.playerProfile()?.profile;
    return [
      ...(prof?.worldChanges || []).map((w) => ({ id: `wc_${textHash(w.text)}`, text: w.text, terms: w.terms, ...(w.alters ? { alters: w.alters } : {}), source: (w.marked ? 'marked' : 'persona') as WorldChange['source'] })),
      ...(c?.worldManual || []),
    ];
  }

  /** Check the lorebook entries and pack texts the changes' search words find (all of them, in batches read in full)
   *  and keep what they become in this game. The user's own edits of an entry still found are kept. No changes: no
   *  call. Kept with the chat; applied to the host's lore scan and to this chat's pack.
   *  Each text's verdict is kept in the pack's memo (memo.ts) under the changes, the player and the text itself: a new
   *  game with the same 本局设定 asks only about texts no game asked about (fresh, 重新检查: all asked again). */
  private async checkWorld(signal: AbortSignal | undefined, operationId: string, fresh = false): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    const changes0 = this.worldChanges();
    const prev = c.worldSettings;
    const empty = { lore: 0, entities: 0, events: 0, generic: [] as string[] };
    if (!changes0.length) {
      c.worldSettings = prev && (prev.overrides.some((o) => o.edited) || prev.additions.some((a) => a.edited))
        ? { ...prev, basis: '', at: this.host.now(), changes: [], overrides: prev.overrides.filter((o) => o.edited), additions: prev.additions.filter((a) => a.edited), checked: empty }
        : undefined;
      this.overlayCache = null;
      return;
    }
    this.setStatus('planning', 'Checking the lorebook against this game’s world…');
    let lore: LoreEntry[] = [];
    try { lore = (await this.host.lore?.entries()) || []; } catch (e) { this.host.log('warn', 'lorebook read failed: ' + (e as Error).message); }
    const base = this.basePack();
    const changes = changes0.map((ch) => ({ ...ch, terms: termsFor(ch, lore, base) }));
    const search = searchTerms(changes, lore, base);
    const found = worldItems(search.use, lore, base);
    const items = found.items, generic = uniq([...found.generic, ...search.common]);
    const prof = this.playerProfile()?.profile;
    // an event's time and whether it comes before the game's start (live: the player's transfer into an organization,
    // decided now, was written into the organization's events of a year before)
    const origin = c.binding.originDate || null, start = c.binding.startTick;
    const span = new Map(base.timeIndex.map((x) => [x.id, x]));
    const timeOf = (it: (typeof items)[number]) => {
      const s = it.kind === 'event' && it.target ? span.get(it.target) : undefined;
      return s ? { time: formatTick(s.lo, origin), when: s.lo < start ? 'before the game starts' : 'after the game starts (still to come)' } : {};
    };
    const kindText = (it: (typeof items)[number]) => it.kind === 'lore' ? 'lorebook entry' : it.kind === 'entity' ? 'pack: who or what it is' : 'pack: event summary';
    // what a verdict is a verdict about: the instructions, the changes, the player, and the text (with its time)
    const memo = this.memo();
    await memo?.asking('world_check', PROMPTS.world_check);
    const basis = memoKey('world_check', PROMPTS.world_check, changes.map((x) => x.text), prof ? prof.personaName : null);
    const keyOf = (it: (typeof items)[number]) => memoKey(basis, kindText(it), it.title, it.text, timeOf(it));
    type Verdict = Omit<WorldCheckOut['items'][number], 'ref'>;
    const known: WorldCheckOut = { items: [] };
    const ask: typeof items = [];
    for (const it of items) {
      const v = memo && !fresh ? await memo.get<Verdict>(keyOf(it)) : undefined;
      if (v) known.items.push({ ...v, ref: it.ref }); else ask.push(it);
    }
    const addKey = memoKey(basis, 'additions');
    const knownAdditions = memo && !fresh ? await memo.get<NonNullable<WorldCheckOut['additions']>>(addKey) : undefined;
    if (knownAdditions) known.additions = knownAdditions;
    const batches = worldBatches(ask);
    const doubted: NonNullable<WorldSettings['rejected']> = [];
    const check = (b: typeof items, i: number) => callStructured<WorldCheckOut>(this.host.model, 'world_check', PROMPTS.world_check, {
      game_start: formatTick(start, origin),
      changes: changes.map((x) => ({ id: x.id, text: x.text })),
      // the player by name only: what about them changes the world is in the changes (a summary of the whole Persona
      // is read anew with every start time, and would make every verdict a new question)
      player: prof ? { name: prof.personaName } : null,
      ...(batches.length > 1 ? { part: `${i + 1} of ${batches.length}` } : {}),
      additions_wanted: i === 0 && !knownAdditions,
      items: b.map((it) => ({ ref: it.ref, kind: kindText(it), title: it.title, ...timeOf(it), text: it.text })),
    // (no whole-step limit: the parts wait for each other in a host that sends one call at a time; each call has its
    // own limit from when it is sent)
    }, { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 12000 })
      .then(async (out) => {
        const refs = new Map(b.map((it) => [it.ref, it]));
        // every rewrite or removal gets a second look of its own (world_confirm); one it does not hold up is kept as
        // it is and listed with why. A second look that fails leaves the verdict as it was.
        await Promise.all((out.items || []).map(async (r) => {
          const it = refs.get(r.ref);
          if (!it || r.action === 'keep') return;
          const why = await this.secondLook(it, r, changes.map((x) => x.text), formatTick(start, origin), prof?.personaName || null, timeOf(it), kindText(it), signal, operationId);
          if (why) { doubted.push({ title: it.title, kind: it.kind, reason: r.reason || '', why }); r.action = 'keep'; }
        }));
        // what the model said about each text of the part is kept (a text it left out is asked again next time)
        // (a keep is only its action: nothing else of it is used, and most of thousands of texts are kept)
        for (const r of out.items || []) { const it = refs.get(r.ref); if (it) { const { ref: _ref, ...v } = r; await memo?.put(keyOf(it), r.action === 'keep' ? { action: 'keep' } : v, 'world_check'); } }
        if (i === 0 && !knownAdditions) await memo?.put(addKey, out.additions || [], 'world_check');
        return out;
      });
    if (memo && items.length) this.debugLog('task', { kind: 'world_check_memo', texts: items.length, known: items.length - ask.length, asked: ask.length, calls: batches.length });
    // one part failing does not lose the others (live: one of 45 timed out and the turn failed with all of them):
    // it is tried once more, then left unchecked and listed
    const unchecked: NonNullable<WorldSettings['unchecked']> = [];
    const outs = await Promise.all(batches.map(async (b, i) => {
      for (let attempt = 0; ; attempt++) {
        try { return await check(b, i); } catch (e) {
          if (signal?.aborted || (e instanceof EngineError && e.kind === 'cancelled')) throw e;
          if (attempt) {
            this.host.log('warn', `This game's world: part ${i + 1} of ${batches.length} not checked: ${(e as Error).message}`);
            unchecked.push(...b.map((it) => ({ title: it.title, kind: it.kind, why: (e as Error).message.slice(0, 200) })));
            return { items: [] } as WorldCheckOut;
          }
        }
      }
    }));
    if (unchecked.length) this.notice('warn', this.tr(`本局设定：有 ${unchecked.length} 条没能检查（模型超时或连续出错两次），已列在世界织机面板里，点「重新检查」再查。`,
      `This game's world: ${unchecked.length} text(s) could not be checked (the model timed out or failed twice); they are listed in the 世界织机 panel — Check again checks them.`));
    await this.flushMemo();
    const res = worldResults(items, [known, ...outs]);
    // the user's own edits stay while their original is still found as it was
    const same = (a: WorldOverride, b: WorldOverride) => a.kind === b.kind && a.book === b.book && String(a.uid) === String(b.uid) && a.target === b.target;
    const isLocalMute = (o: WorldOverride) => o.kind === 'lore' && o.action === 'disable' && o.reason === LOCAL_LORE_MUTE_REASON;
    const overrides = res.overrides.filter((o) => !prev?.overrides.some((p) => (p.edited || isLocalMute(p)) && same(p, o)));
    for (const p of prev?.overrides || []) if (isLocalMute(p) || (p.edited && items.some((it) => it.kind === p.kind && it.book === p.book && String(it.uid) === String(p.uid) && it.target === p.target && textHash(it.text) === p.originalHash))) overrides.push(p);
    const additions = [...res.additions.filter((a) => !prev?.additions.some((p) => p.edited && p.id === a.id)), ...(prev?.additions || []).filter((a) => a.edited)];
    c.worldSettings = {
      basis: hashObject(changes.map((x) => [x.text, x.terms])), at: this.host.now(), changes, overrides, additions,
      checked: { lore: items.filter((x) => x.kind === 'lore').length, entities: items.filter((x) => x.kind === 'entity').length, events: items.filter((x) => x.kind === 'event').length, generic },
      ...(res.rejected.length || doubted.length ? { rejected: [...res.rejected, ...doubted] } : {}),
      ...(unchecked.length ? { unchecked } : {}),
    };
    this.overlayCache = null;
    c.configRevisions.push({ at: this.host.now(), summary: this.tr(`本局设定已检查：${changes.length} 处改动，读了 ${items.length} 条，改写或停用 ${overrides.length} 条，新增 ${additions.length} 条`,
      `This game's world checked: ${changes.length} change(s), ${items.length} text(s) read, ${overrides.length} rewritten or disabled, ${additions.length} added`) });
  }

  /** Why a proposed rewrite or removal does not hold up on a second look, or null when it does (or the look failed).
   *  The model must quote the change's own words about what the text's untrue words are about (checked here). */
  private async secondLook(it: { title: string; text: string }, r: WorldCheckOut['items'][number], changes: string[], gameStart: string, player: string | null,
    time: { time?: string; when?: string }, kind: string, signal: AbortSignal | undefined, operationId: string): Promise<string | null> {
    const input = { game_start: gameStart, changes, player: player ? { name: player } : null, text: { kind, title: it.title, ...time, text: it.text },
      untrue: r.action === 'disable' ? ['(the whole text: it is about something that does not exist in this game)'] : (r.untrue || []), proposed: r.action };
    try {
      const out = await callStructured<{ about?: string; change_says?: string; ok: boolean; why?: string }>(this.host.model, 'world_confirm', PROMPTS.world_confirm, input,
        { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 600 });
      const flat = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
      // every quote (several changes may be quoted, " / " between them) is a change's own words
      const quotes = String(out.change_says || '').split(' / ').map(flat).filter(Boolean);
      const quoted = quotes.length > 0 && quotes.every((q) => changes.some((c) => flat(c).includes(q)));
      if (out.ok && quoted) return null;
      return this.tr(`再看一次：${out.ok ? '引用的改动原文对不上' : String(out.why || '这条改动并不让原文这几个字不成立')}`, `On a second look: ${out.ok ? 'the change it quoted is not one of the changes' : String(out.why || 'the change does not make these words untrue')}`).slice(0, 300);
    } catch (e) {
      if (signal?.aborted || (e instanceof EngineError && e.kind === 'cancelled')) throw e;
      return null;
    }
  }

  /** 重新检查 (panel): check again with the changes as they are now. */
  async recheckWorld(): Promise<void> {
    return this.change(async () => {
      await this.checkWorld(undefined, 'world', true);
      await this.host.save();
      await this.reconcileInner('world_settings', { allowModel: false });
    });
  }

  /** The user's own changes (panel): replaced as a whole; checked again with 重新检查. */
  async setWorldManual(texts: string[]): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    c.worldManual = texts.map((t) => t.trim()).filter(Boolean).map((text) => ({ id: `wm_${textHash(text)}`, text, terms: [], source: 'manual' as const }));
    await this.host.save();
  }

  /** Batch-set per-chat silent lorebook disables without touching original worldbook files on disk. */
  async setLocalLoreDisables(items: { book: string; uid: string | number; title: string; content: string; disable: boolean; reason?: string }[]): Promise<{ added: number; removed: number; total: number }> {
    return this.change(async () => {
      const c = this.campaign();
      if (!c) throw new EngineError('invalid_input', '当前聊天未绑定世界织机。');
      const hostMeta = this.host as HostPort & { loreAppliesOverrides?: boolean };
      const loreMuteUnsupported = hostMeta.loreAppliesOverrides === false || this.host.lore?.appliesOverrides === false;
      if (loreMuteUnsupported && items.some((it) => it.disable)) {
        throw new EngineError('invalid_input', '当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。');
      }
      const prevWorldSettings = c.worldSettings ? deepClone(c.worldSettings) : undefined;
      const prevConfigRevisions = c.configRevisions.slice();
      const ws = c.worldSettings ? deepClone(c.worldSettings) : {
        basis: '', at: this.host.now(), changes: [], overrides: [], additions: [],
        checked: { lore: 0, entities: 0, events: 0, generic: [] },
      };
      let added = 0, removed = 0;
      const match = (o: WorldOverride, book: string, uid: string | number) =>
        o.kind === 'lore' && o.book === book && String(o.uid) === String(uid);
      for (const item of items) {
        const idx = ws.overrides.findIndex((o) => match(o, item.book, item.uid));
        if (item.disable) {
          const hash = textHash(item.content);
          const next: WorldOverride = {
            id: idx >= 0 ? ws.overrides[idx].id : `lm_${textHash(`${item.book}|${item.uid}`)}`,
            kind: 'lore',
            book: item.book,
            uid: item.uid,
            title: item.title || `#${item.uid}`,
            action: 'disable',
            content: '',
            original: item.content.slice(0, 160),
            originalHash: hash,
            reason: item.reason || LOCAL_LORE_MUTE_REASON,
            edited: true,
          };
          if (idx >= 0) {
            const cur = ws.overrides[idx];
            if (cur.action !== 'disable' || cur.originalHash !== hash || cur.reason !== next.reason) {
              ws.overrides[idx] = next;
              added++;
            }
          } else {
            ws.overrides.push(next);
            added++;
          }
        } else if (idx >= 0 && ws.overrides[idx].action === 'disable') {
          ws.overrides.splice(idx, 1);
          removed++;
        }
      }
      ws.at = this.host.now();
      const empty = !ws.overrides.length && !ws.additions.length && !ws.changes.length && !ws.rejected?.length && !ws.unchecked?.length;
      c.worldSettings = empty ? undefined : ws;
      this.overlayCache = null;
      if (added || removed) {
        c.configRevisions = [...prevConfigRevisions, {
          at: this.host.now(),
          summary: this.tr(`本局世界书静默屏蔽已更新：新增屏蔽 ${added} 条，恢复 ${removed} 条（不改原世界书文件）`,
            `Per-chat lorebook mute updated: +${added} disabled, -${removed} restored (source files untouched)`),
        }];
      }
      try {
        await this.host.save();
      } catch (err) {
        if (prevWorldSettings) c.worldSettings = prevWorldSettings;
        else delete c.worldSettings;
        c.configRevisions = prevConfigRevisions;
        this.overlayCache = null;
        throw err;
      }
      await this.reconcileInner('world_settings', { allowModel: false });
      const total = (c.worldSettings?.overrides || []).filter((o) => o.kind === 'lore' && o.action === 'disable').length;
      return { added, removed, total };
    });
  }

  /** Edit (content; empty disables) or remove (null) one override or addition by hand. */
  async editWorld(id: string, content: string | null): Promise<void> { return this.change(() => this.editWorldNow(id, content)); }
  private async editWorldNow(id: string, content: string | null): Promise<void> {
    const ws = this.campaign()?.worldSettings;
    if (!ws) return;
    if (content === null) { ws.overrides = ws.overrides.filter((o) => o.id !== id); ws.additions = ws.additions.filter((a) => a.id !== id); }
    else {
      const o = ws.overrides.find((x) => x.id === id);
      if (o) Object.assign(o, { action: content.trim() ? 'replace' : 'disable', content: content.trim(), edited: true });
      const a = ws.additions.find((x) => x.id === id);
      if (a) Object.assign(a, { content: content.trim(), edited: true });
    }
    this.overlayCache = null;
    await this.host.save();
    await this.reconcileInner('world_settings', { allowModel: false });
  }

  /** What the host's lore scan does in this chat: entries replaced or disabled by book and uid (only while the
   *  original is the text they were written from) and entries added. Nothing when the engine is off here. */
  loreScan(): { overrides: Map<string, WorldOverride>; additions: WorldAddition[] } | null {
    const c = this.campaign();
    if (!c?.enabled || !c.worldSettings) return null;
    return { overrides: loreOverrideMap(c.worldSettings), additions: c.worldSettings.additions };
  }
  /** Set by the host after each lore scan: overrides applied, and those whose original changed since. */
  loreApplied: { applied: number; stale: string[]; at: number } | null = null;
  /** 本局设定 for the panel: the changes in effect (with the search words of the last check), the user's own, what was
   *  checked and every override (stale: its lorebook original changed since — seen in the last scan). */
  worldView() {
    const c = this.campaign();
    if (!c?.integration) return null;
    const ws = c.worldSettings;
    const terms = new Map((ws?.changes || []).map((x) => [x.text, x.terms]));
    const stale = new Set(this.loreApplied?.stale || []);
    // an event still to come is a spoiler (the panel shows it only with 显示剧透)
    const st = this.current?.replay.state;
    const clock = st?.clock.lo ?? c.binding.startTick;
    const span = new Map(this.basePack().timeIndex.map((x) => [x.id, x]));
    const future = (o: WorldOverride) => o.kind === 'event' && !!o.target && !st?.dispositions.has(o.target) && (span.get(o.target)?.hi ?? -Infinity) >= clock;
    return {
      changes: this.worldChanges().map((x) => ({ ...x, terms: terms.get(x.text) || x.terms })),
      manual: (c.worldManual || []).map((x) => x.text),
      checked: ws?.checked || null,
      overrides: (ws?.overrides || []).map((o) => ({ ...o, stale: o.kind === 'lore' && stale.has(o.title), future: future(o) })),
      additions: ws?.additions || [],
      rejected: ws?.rejected || [],
      unchecked: ws?.unchecked || [],
      loreHook: this.loreHook(),
    };
  }

  /** Whether the host applies the rewritten entries in its own lore scan (else the GM is told them). */
  private loreHook(): boolean { return !!this.host.lore?.appliesOverrides; }
  private worldLoreSection(): string | undefined {
    const ws = this.campaign()?.worldSettings;
    const lore = (ws?.overrides || []).filter((o) => o.kind === 'lore' && !(o.action === 'disable' && o.reason === LOCAL_LORE_MUTE_REASON));
    if (this.loreHook() || (!lore.length && !ws?.additions.length)) return undefined;
    const lines = [...lore.map((o) => `- ${o.title}: ${o.action === 'disable' ? '(does not apply in this game)' : o.content}`), ...(ws?.additions || []).map((a) => `- ${a.title}: ${a.content}`)];
    return `LOREBOOK IN THIS GAME (these lorebook entries read as follows in this game; where the lorebook says otherwise, this holds):\n${lines.join('\n')}`;
  }

  // Build read models after replay, without changing the evidence used by the transcript and SQL index.
  private readIndexForIdentity(pack: LoadedPack, state: WorldState, identity: CampaignData['playerIdentity'], packHash?: string) {
    const raw = new WorldIndex(pack, state);
    const protectedIds: Id[] = [];
    if (raw.playerId) protectedIds.push(raw.playerId);
    if (identity?.playerId) protectedIds.push(identity.playerId);
    if (identity?.sourceId) protectedIds.push(identity.sourceId);
    const canonical = projectCanonicalEntities(raw, { protectedIds });
    return identity ? projectPlayerIdentity(canonical, { packHash: packHash ?? pack.hash, playerIdentity: identity }) : canonical;
  }

  private readIndex(pack: LoadedPack, state: WorldState) {
    const c = this.campaign();
    return this.readIndexForIdentity(pack, state, c?.playerIdentity, c?.packHash);
  }

  playerIdentityView() {
    const c = this.campaign(), idx = this.current?.index, playerId = idx?.playerId;
    if (!c || !idx || !playerId || c.chatId !== this.host.chatId() || c.packHash !== idx.pack.hash) return null;
    return { playerId, playerName: idx.entityName(playerId), sourceId: playerIdentitySource(idx),
      candidates: identityCandidates(idx) };
  }

  async setPlayerIdentity(sourceId: string | null, expected: CampaignData): Promise<void> {
    const chat = this.host.chatId(), revision = expected.revision, link = expected.playerIdentity;
    // Luker rotates the concurrency token at each save. Compare the live token across
    // this operation only. The token kept when the campaign was bound can be much older.
    const integrity = this.host.integrity(), epoch = this.epoch;
    if (this.isBusy() || this.reconcileAbort) throw Error('请等待本轮结束后再调整玩家身份。');
    await this.exclusive(async () => {
      const c = this.campaign(), current = this.current;
      if (!chat || !c?.enabled || c !== expected || c.chatId !== chat || this.host.chatId() !== chat ||
          integrity !== this.host.integrity() || epoch !== this.epoch || c.revision !== revision || link !== c.playerIdentity)
        throw Error('聊天或存档版本已变化，请重新打开玩家身份再核对。');
      if (this.host.isWriter && !this.host.isWriter()) throw Error('另一页面正在管理本局，请在该页面操作。');
      if (this.isBusy() || c.pendingTransaction || c.recoveryState.status === 'unsaved')
        throw Error('有操作尚未保存，请等本局就绪后重新打开。');
      if (!current || current.replay.issue || current.replay.fingerprint !== c.transcriptFingerprint ||
          earliestChange(c.manifest, this.host.readTranscript()) !== -1)
        throw Error('聊天内容和已读取的记录不一致，请先在检查面板核对最新楼层。');
      const view = this.playerIdentityView();
      if (!view || view.playerId !== this.playerProfile()?.profile.playerId)
        throw Error('玩家身份发生变化，请重新打开。');
      if (sourceId !== null && !view.candidates.some(row => row.id === sourceId))
        throw Error('请从本局可用的人物中选择。');
      if (view.sourceId === (sourceId ?? undefined)) return;
      if (sourceId && view.sourceId) throw Error('请先解除已有的身份关联。');
      const next = sourceId ? { playerId: view.playerId, sourceId, packHash: c.packHash } : undefined;
      const index = this.readIndexForIdentity(current.index.pack, current.replay.state, next, c.packHash);
      if (playerIdentitySource(index) !== next?.sourceId) throw Error('无法匹配本局身份，请重新打开。');
      const oldLog = c.configRevisions;
      if (next) c.playerIdentity = next;
      else delete c.playerIdentity;
      c.configRevisions = [...oldLog, { at: this.host.now(), summary: next ? '关联本局玩家身份 · '+next.sourceId : '解除本局玩家身份关联' }];
      try { await this.host.save(); }
      catch (error) {
        if (link) c.playerIdentity = link;
        else delete c.playerIdentity;
        c.configRevisions = oldLog;
        throw error;
      }
      if (this.campaign() === c && this.current === current && this.host.chatId() === chat) {
        this.current = { replay: current.replay, index };
        this.emit();
      }
    });
  }

  /** Previous swipes and saved interpretations always keep their original IDs. */
  private sceneView<T extends Interpretation | null | undefined>(value: T, index: WorldIndex): T {
    if (!value) return value;
    const hasCanon = Boolean(canonicalEntityMap(index)?.size);
    if (!hasCanon && !playerIdentitySource(index)) return value;
    const map = (ids: Id[]) => uniq(ids.map(id => playerIdentityId(index, canonicalEntityId(index, id))));
    return { ...value, sceneEntities: map(value.sceneEntities), present: value.present && map(value.present) };
  }

  /** The profile in effect for new turns (the latest revision), or null. */
  playerProfile(): ProfileRevision | null {
    const revs = this.campaign()?.playerProfiles;
    return revs?.length ? revs.reduce((a, b) => (b.rev > a.rev ? b : a)) : null;
  }

  /** New chats: read the Persona before the first turn and seed the player into the world. Afterwards, a changed
   *  Persona is reported once (the player chooses to update this game's identity or keep it). */
  private async ensureProfile(signal: AbortSignal | undefined, operationId: string): Promise<void> {
    const c = this.campaign();
    if (!c?.integration) return;
    const persona = this.persona();
    const latest = this.playerProfile();
    if (!latest) {
      if (!persona.name && !persona.description) return;
      this.setStatus('planning', 'Reading the Persona…');
      const { profile, runtimeEntities } = await this.readProfile(persona, null, signal, operationId);
      if (signal?.aborted || c !== this.campaign() || this.host.chatId() !== c.chatId) throw new EngineError('stale_response','建立玩家档案时聊天已变化。');
      const rev: ProfileRevision = { rev: 1, afterMessageId: null, profile, createdAt: this.host.now() };
      c.playerProfiles = [rev];
      c.manualRecords = [...(c.manualRecords || []), { afterMessageId: null, record: seedRecord(profile, runtimeEntities, c.binding.startTick, 1), at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `player profile read from the Persona "${persona.name}" (${persona.description.length} characters)` });
      const verifyChat = () => {
        if (signal?.aborted || c !== this.campaign() || this.host.chatId() !== c.chatId)
          throw new EngineError('stale_response', '建立玩家档案时聊天已变化。');
      };
      await this.checkWorld(signal, operationId);
      verifyChat();
      await this.flushMemo();
      verifyChat();
      await this.host.save();
      return;
    }
    const h = personaHash(persona);
    if (!samePersona(latest.profile.personaHash, persona) && !samePersona(c.personaKeptHash, persona) && this.personaNoticeHash !== h) {
      this.personaNoticeHash = h;
      this.notice('warn', this.tr(`当前的 Persona（"${persona.name}"）和本局的玩家（"${latest.profile.personaName}"）不同。本局会保留原来的身份，直到你在世界织机面板里选「更新本局身份」（选「保留本局身份」则不再提示）。`,
        `The active Persona ("${persona.name}") differs from this game's player ("${latest.profile.personaName}"). This game keeps its identity until you choose Update this game's identity in the 世界织机 panel (or Keep this game's identity to stop this notice).`));
    }
  }
  private personaNoticeHash = '';
  /** The lorebook entries given with the last Persona read (titles; for the panel and tests). */
  lastProfileLore: string[] = [];
  private persona() { return this.host.persona(); }

  /** Whether the active Persona differs from this game's player profile (for the panel). */
  personaChanged(): boolean {
    const c = this.campaign();
    const latest = this.playerProfile();
    if (!c?.integration || !latest) return false;
    const p = this.persona();
    return !samePersona(latest.profile.personaHash, p) && !samePersona(c.personaKeptHash, p);
  }

  /** 更新本局身份: read the active Persona as a new profile revision, in effect from after the current last message
   *  (earlier messages keep the identity they were written with). */
  async updateIdentity(): Promise<void> { return this.change(() => this.updateIdentityNow()); }
  private async updateIdentityNow(): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    c.integration ||= { since: ENGINE_RELEASE };
    const prev = this.playerProfile();
    const persona = this.persona();
    const { profile, runtimeEntities } = await this.readProfile(persona, prev && prev.profile.personaName === persona.name ? prev.profile : null, undefined, 'identity');
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    const rev = (prev?.rev || 0) + 1;
    c.playerProfiles = [...(c.playerProfiles || []), { rev, afterMessageId: last ? last.messageId : null, profile, createdAt: this.host.now() }];
    const tick = this.current?.replay.state.clock.lo ?? c.binding.startTick;
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: seedRecord(profile, runtimeEntities, tick, rev, prev?.profile || null), at: this.host.now() }];
    delete c.personaKeptHash;
    delete c.integrationCache;
    c.configRevisions.push({ at: this.host.now(), summary: `player identity updated from the Persona "${persona.name}" (revision ${rev})` });
    await this.checkWorld(undefined, 'identity');
    await this.flushMemo();
    await this.host.save();
    await this.reconcileInner('identity_updated', {});
  }

  /** 重新评估 (尚未发生的可能接触): ask the world-reaction step again now, ignoring the cached result. Suggestions
   *  only — nothing is recorded; the next turn offers the GM one of the new ones. */
  async refreshIntegration(): Promise<number> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const prof = this.playerProfile();
    if (!this.campaign() || !this.current || !prof) throw new EngineError('incompatible_adapter', 'Narrative integration is not active in this chat.');
    const abort = new AbortController();
    this.opActive = { operationId: 'refresh_integration', abort, fences: null, op: 'normal' }; // the status bar's cancel and the send guard apply
    try {
      this.setStatus('planning', 'Re-evaluating how the world may reach the player…');
      const cache = await this.integrate(this.current.index, prof.profile, null, null, abort.signal, 'refresh_integration', true);
      await this.host.save();
      return cache?.opportunities.length ?? 0;
    } finally {
      this.opActive = null;
      this.setStatus('idle', '');
    }
  }

  /** 保留本局身份: keep this game's identity although the active Persona differs. */
  async keepIdentity(): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    c.personaKeptHash = personaHash(this.persona());
    await this.host.save();
    this.emit();
  }

  /** What the player's message may decide about: their decisions so far, recent contacts, and the events and
   *  storylines near now (ids for the scope of an engagement statement). */
  private engagementContext(index: WorldIndex, profile: PlayerProfile, tick: number) {
    const pack = index.pack;
    const near = integrationCandidates(index, profile, tick, { focus: this.campaign()?.focusEvents || [] });
    const contactEvents = index.state.contacts.slice(-8).filter((k) => k.scopeKind === 'event').map((k) => k.scopeRef);
    const evIds = uniq([...near.map((x) => x.event.id), ...contactEvents]).filter((id) => pack.events.has(id));
    const arcIds = uniq(evIds.map((id) => pack.events.get(id)!.arc_id).filter(Boolean) as Id[]);
    const contacts = index.state.contacts.slice(-8);
    // faction scopes: the player's own organizations, whoever reached them lately, the organizations in nearby events
    const mine = playerOrgs(index, profile, tick);
    const orgIds = uniq([...mine.map((o) => o.id), ...contacts.flatMap((k) => k.actors), ...evIds.flatMap((id) => pack.events.get(id)!.entity_ids)])
      .filter((id) => index.entityKind(id) === 'organization');
    return {
      player_entity: { id: profile.playerId, name: profile.personaName },
      decisions: engagementView(index.state, pack, { sideLines: this.campaign()?.sideLines }).lines(tick),
      recent_contacts: contacts.map((k) => ({ id: k.recordId, kind: k.contactKind, about: k.scopeLabel, scope: `${k.scopeKind}:${k.scopeRef}`, by: k.actors.map((a) => ({ id: a, name: index.entityName(a) })), quote: k.quote })),
      events: evIds.map((id) => { const e = pack.events.get(id)!; return { id, title: e.title, arc_id: e.arc_id }; }),
      arcs: arcIds.map((id) => { const a = pack.pack.arcs.find((x) => x.id === id); return { id, title: a?.title || id }; }),
      organizations: orgIds.slice(0, 24).map((id) => ({ id, name: index.entityName(id), player_member: mine.some((o) => o.id === id && isIn(o)) })),
    };
  }

  /** The profile that applies to a message of the transcript (older messages keep their own identity). */
  private profileFor(entry: SourceEntry | null): ProfileRevision | null {
    const c = this.campaign();
    if (!c?.playerProfiles?.length) return null;
    const entries = this.host.readTranscript();
    const pos = entry ? entries.findIndex((e) => e.messageId === entry.messageId) : entries.length;
    return profileAt(c.playerProfiles, entries, pos < 0 ? entries.length : pos);
  }

  /** How the world may react to the player now: candidates -> integrate task (cached by what it depends on) ->
   *  checked suggestions. Failures leave this turn without a suggestion; the player's decisions still apply. */
  private async integrate(index: WorldIndex, profile: PlayerProfile, userEntry: SourceEntry | null, jumpTo: number | null, signal: AbortSignal, operationId: string, force = false): Promise<IntegrationCache | null> {
    const c = this.campaign()!;
    const tick = index.state.clock.lo;
    const focus = c.focusEvents || [];
    const candidates = integrationCandidates(index, profile, tick, { jumpTo, focus });
    const quiet = this.settings.quietDayJobs && jumpTo === null && quietDay(index, tick);
    const key = integrationKey(index, profile, candidates, focus, jumpTo, quiet);
    if (!force && c.integrationCache?.key === key) return c.integrationCache;
    const eng = engagementView(index.state, index.pack, { sideLines: c.sideLines });
    const withIds = uniq(candidates.flatMap((x) => x.event.entity_ids));
    // 重新评估 keeps the contacts about the event under way and about 优先 matters exactly as they are (still possible:
    // not made, not past, its event not settled, not refused since) and asks only for the other matters.
    const underWay = underWayEvents(index.state);
    const pref = new Set(c.preferredScopes || []);
    const kept = force ? (c.integrationCache?.opportunities || []).filter((o) => (aboutUnderWay(o, index, underWay) || pref.has(`${o.scopeKind}:${o.scopeRef}`))
      && !index.state.contacts.some((x) => x.opportunityId === o.id) && !(o.latest !== null && o.latest < tick)
      && !(o.targetEventId && index.state.dispositions.has(o.targetEventId)) && !eng.blockedBy({ eventId: o.targetEventId, scopeKind: o.scopeKind, scopeRef: o.scopeRef, actors: o.actors }, tick)) : [];
    const keptScopes = new Set(kept.map((o) => `${o.scopeKind}:${o.scopeRef}`));
    // the small matters the player was actually brought (records: they follow edits, swipes and deletes), so the next one differs
    const recentJobs = index.state.contacts.filter((k) => k.sideJob).slice(-8).map((k) => `${k.actors.map((a) => index.entityName(a)).join(', ') || k.scopeLabel}: ${k.job || k.quote}`.slice(0, 300));
    const out = await this.withTimeout(callStructured<IntegrateOut>(this.host.model, 'integrate', PROMPTS.integrate, {
      now: { label: formatTick(tick, c.binding.originDate || null), ...fromTick(tick) },
      ...(jumpTo !== null ? { time_jump_to: formatTick(jumpTo) } : {}),
      player_input: this.ooc(userEntry?.text).story,
      recent_scene: this.recentSituation(index),
      player: playerContext(index, profile, tick, { historyWith: withIds }),
      candidate_events: candidates.map((x) => candidateInput(index, x, tick, eng.blockedBy({ eventId: x.event.id }, tick), profile)),
      engagement: eng.lines(tick),
      recent_contacts: index.state.contacts.slice(-8).map((k) => ({ id: k.recordId, time: formatTick(k.tick), kind: k.contactKind, about: k.scopeLabel, scope: `${k.scopeKind}:${k.scopeRef}`, by: k.actors.map((a) => index.entityName(a)), quote: k.quote, ...(jobLapsed(index.state, k, tick) ? { lapsed: true } : {}) })),
      focus: focus.filter((f) => index.pack.events.has(f)).map((f) => ({ id: f, title: index.pack.events.get(f)!.title })),
      ...(c.preferredScopes?.length ? { preferred: c.preferredScopes } : {}),
      ...(c.avoidedScopes?.length ? { avoided: c.avoidedScopes } : {}),
      ...(grudgesNow(index.state).length ? { grudges: grudgesForReview(index) } : {}),
      ...(quiet ? { quiet_day: true, ...(recentJobs.length ? { recent_jobs: recentJobs } : {}) } : {}),
      ...(kept.length ? { already_kept: kept.map((o) => ({ scope: `${o.scopeKind}:${o.scopeRef}`, about: o.scopeLabel, contact: o.contact })) } : {}),
      registry: this.registry(index, `${userEntry?.text || ''} ${candidates.map((x) => x.event.title).join(' ')}`, [...withIds, ...playedProfile(index, profile).relationships.map((r) => r.entityId).filter(Boolean) as Id[], ...playLinks(index, profile, 16), ...grudgesNow(index.state).map((g) => g.holder)], { notes: true }),
    }, { signal, operationId, log: (l) => this.debugLog('task', l), maxTokens: 8000 }), this.settings.taskTimeoutMs * 4, signal);
    const checked = checkOpportunities(out, index, profile, candidates, tick, quiet);
    const dropped = [...checked.dropped, ...checked.valid.filter((o) => keptScopes.has(`${o.scopeKind}:${o.scopeRef}`)).map((o) => ({ id: o.id, reason: `${o.scopeLabel} is kept as it was` }))];
    const valid = withRequired([...kept, ...checked.valid.filter((o) => !keptScopes.has(`${o.scopeKind}:${o.scopeRef}`))], index, profile, candidates, tick);
    const cache: IntegrationCache = { key, at: this.host.now(), tick, opportunities: valid, assessments: (out.assessments || []).slice(0, 30), dropped };
    c.integrationCache = cache;
    this.debugLog('integration', { candidates: candidates.map((x) => `${x.event.id}:${x.status}`), valid: valid.map((o) => `${o.id} ${o.kind} ${o.scopeLabel}`), dropped });
    return cache;
  }

  // ---------------------------------------------------------------------------------------------
  // Planning helpers

  private async ensurePlan(index: WorldIndex, signal: AbortSignal, operationId: string, opts: { force?: boolean; situation?: string } = {}): Promise<{ plan: PlanRevision | null; forced: boolean }> {
    const c = this.campaign()!;
    const pack = this.pack();
    const state = index.state;
    const clock = state.clock.lo;
    let plan = this.activePlan();
    const pend = pendingHard(pack, state);
    if (!pend.length) return { plan: null, forced: false };
    let needs = !plan || plan.status !== 'active';
    if (plan && plan.status === 'stale') {
      // Revalidate: assumptions must still hold; otherwise replan.
      const broken = plan.assumptions.some((a) => a.fact && (() => { const f = factAt(state, a.fact!.entity_id, a.fact!.predicate, { tick: clock }); return f.known && !valuesEqual(f.value!, a.fact!.value); })());
      const protectedGone = plan.protectedAnchorIds.some((id) => state.dispositions.get(id)?.disposition === 'occurred');
      needs = broken || protectedGone || plan.steps.some((s) => s.status === 'enacted' && !state.enactedSteps.has(s.step_id));
      if (!needs) { plan.status = 'active'; plan.sourcePrefixHash = this.current?.replay.fingerprint || plan.sourcePrefixHash; }
    }
    if (plan && !needs) {
      const { plan: p2, invalidated } = refreshPlan(plan, state, clock, this.settings.readyWindowMinutes);
      c.planRevisions = c.planRevisions.map((x) => (x.planId === p2.planId ? p2 : x));
      plan = p2;
      if (invalidated.length) needs = true; // C08: a due step became impossible -> replan
      const detailedDone = plan.protectedAnchorIds.filter((id) => state.dispositions.get(id)?.disposition === 'occurred');
      if (detailedDone.length) needs = true; // roll the horizon forward
    }
    if (plan && !needs) {
      // Deterministic triggers independent of the impact model: a protected anchor's prerequisite
      // changed truth value, or a diagnosed large-scale change requires forced convergence.
      const sig = preconditionSignature(pack, state, plan.protectedAnchorIds, clock);
      if (plan.preconditionSignature && sig !== plan.preconditionSignature) needs = true;
      if (plan.mode !== 'FORCED_CONVERGENCE' && diagnoseForced(pack, state, planScope(pack, state), clock)) needs = true;
    }
    // P0: the planner knows the player as the player is now (profile, decisions, lasting state), not just a name.
    // A plan made for an older player context is replanned, even when the HARD situation did not change.
    const prof = c.integration ? this.profileFor(null) : null;
    const persona = this.persona();
    const player = prof ? playerContext(index, prof.profile, clock, { historyLimit: 12 }) : { name: persona.name, persona: persona.description };
    const pHash = playerContextHash(index, prof?.profile || null, persona);
    if (plan && !needs && plan.playerContextHash !== pHash) needs = true;
    if (opts.force) needs = true;
    if (!needs) return { plan, forced: plan!.mode === 'FORCED_CONVERGENCE' };
    const facts = this.stateFacts(index, [...pack.entities.keys(), ...state.runtimeEntities.keys()], clock);
    const res = await runPlanning({
      port: this.host.model, pack, index, state, clockTick: clock, worldRevision: c.revision, prefixHash: this.current?.replay.fingerprint || '',
      affected: (c as CampaignData & { _affectedAnchors?: Id[] })._affectedAnchors || [], maxOrdinary: this.settings.maxOrdinaryPlanner, allowForcedAttempt: this.settings.forcedPlannerAttempt,
      signal, operationId, readyWindow: this.settings.readyWindowMinutes, facts, player, log: (l) => this.debugLog('task', l),
      situation: opts.situation ?? this.recentSituation(index),
      // With narrative integration, 关注 contacts come from the integrate task (one policy for every way in); the
      // HARD planner only plans world obligations.
      interests: c.integration ? [] : focusedLive(pack, state, c.focusEvents || [], clock).filter((f) => !engagementView(state, pack, { sideLines: c.sideLines }).blockedBy({ eventId: f.event.id }, clock)).map((f) => ({ id: f.event.id, title: f.event.title, window: `${formatTick(f.lo)} – ${formatTick(f.hi)}`, original_route: f.event.summary })),
      impactForced: !!(c as CampaignData & { _impactForced?: boolean })._impactForced,
    });
    // While HARD events are ahead, a turn never goes on without a plan for them: no valid plan (or no valid JSON,
    // thrown by the call itself) fails the turn, and Retry plans again.
    if (!res.plan) throw new EngineError('narrative_validation_failure', `The planner produced no valid plan (${res.errors.slice(-2).join(' | ') || 'no output'}). The turn does not go on without one; use Retry.`);
    for (const p of c.planRevisions) if (p.status === 'active' || p.status === 'stale') p.status = 'superseded';
    res.plan.preconditionSignature = preconditionSignature(pack, state, res.plan.protectedAnchorIds, clock);
    res.plan.playerContextHash = pHash;
    c.planRevisions.push(res.plan);
    c.planRevisions = c.planRevisions.slice(-10);
    c.activePlanId = res.plan.planId;
    delete (c as CampaignData & { _affectedAnchors?: Id[] })._affectedAnchors;
    delete (c as CampaignData & { _impactForced?: boolean })._impactForced;
    return { plan: res.plan, forced: res.forced };
  }

  private async postCommitImpact(interp: Interpretation, signal: AbortSignal, operationId: string) {
    const c = this.campaign();
    if (!c || !this.current) return;
    const pack = this.pack();
    const changedKeys = new Set<string>();
    const changedEntities = new Set<string>();
    for (const r of interp.records) for (const d of r.factsSetOrUnset) { changedKeys.add(`${d.entity_id}|${d.predicate}`); changedEntities.add(d.entity_id); }
    for (const r of interp.records) if (r.disposition && r.disposition !== 'occurred' && r.packEventId) pack.events.get(r.packEventId)?.outcomes.forEach((o) => changedKeys.add(`${o.entity_id}|${o.predicate}`));
    const plan = this.activePlan();
    // Changes made by enacting the plan's own steps, with no canon deviation, are the plan working
    // (e.g. the planned poisoning sets the victim's condition): nothing to assess.
    const deviating = interp.records.some((r) => r.disposition && r.disposition !== 'occurred');
    const offPlan = interp.records.filter((r) => !(r.enactedStepIds && r.enactedStepIds.length) && r.factsSetOrUnset.length);
    if (!deviating && !offPlan.length) return;
    const cand = impactCandidates(pack, plan, changedKeys, changedEntities);
    if (!cand.relevant) return;
    const state = this.current.replay.state;
    const enacted = new Set(interp.records.flatMap((r) => r.enactedStepIds || []));
    const out = await this.withTimeout(assessImpact(this.host.model, {
      accepted_changes: interp.records.flatMap((r) => r.factsSetOrUnset.map((d) => ({ entity_id: d.entity_id, predicate: d.predicate, op: d.op, value: d.op === 'unset' ? null : d.value, by_plan_step: (r.enactedStepIds || [])[0] || null, event: r.summary }))),
      enacted_plan_steps: plan ? plan.steps.filter((x) => enacted.has(x.step_id)).map((x) => ({ step_id: x.step_id, action: x.action, serves_anchor: x.serves_anchor })) : [],
      deviations: interp.records.filter((r) => r.disposition && r.disposition !== 'occurred').map((r) => ({ event: r.packEventId, disposition: r.disposition, reason: r.dispositionReason })),
      plan: plan ? { assumptions: plan.assumptions, steps: plan.steps.map((s) => ({ step_id: s.step_id, action: s.action, serves_anchor: s.serves_anchor })) } : null,
      candidate_anchors: cand.anchors,
      hard_register: pendingHard(pack, state).map((h) => ({ id: h.event.id, required: h.event.required_description, deadline: h.event.when.latest })),
    }, signal, operationId, (l) => this.debugLog('task', l)), this.settings.taskTimeoutMs * 4, signal);
    const validAnchors = out.affected_anchors.filter((a) => pack.events.get(a)?.classification === 'HARD');
    if (out.replan || out.scope !== 'local') {
      if (plan) plan.status = 'stale';
      (c as CampaignData & { _affectedAnchors?: Id[] })._affectedAnchors = uniq([...validAnchors, ...(out.scope !== 'local' ? cand.anchors : [])]);
      if (out.scope === 'global' && out.severity === 'major') (c as CampaignData & { _impactForced?: boolean })._impactForced = true;
    }
    // Controller verification of a major banner: real anchors referenced AND a material replan/forced correction.
    if (out.severity === 'major' && validAnchors.length && (out.replan || (c as CampaignData & { _impactForced?: boolean })._impactForced)) {
      const routeBroken = validAnchors.some((a) => state.dispositions.get(a)?.disposition !== 'occurred');
      if (routeBroken) {
        const banner: Banner = { severity: 'major', text: this.tr('严重历史偏离：本次变化显著影响了既定历史的实现路径，世界收束机制正在调整后续事件。', 'Major deviation: this change significantly affects how established history can come about; the world is adjusting the events ahead.'), commitId: interp.commitId, reason: out.explanation.slice(0, 300) };
        const list = interpretationsFor(c.interpretations, interp.key);
        const mine = list.find((x) => x.commitId === interp.commitId);
        if (mine) mine.banner = banner;
      }
    }
    await this.host.save();
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------
  // Horae

  private async horaeBarrier(signal: AbortSignal): Promise<string> {
    const h = this.host.sceneTracker;
    if (!h) return '';
    let st = h.status();
    if (!st.available) return '';
    if (st.busy) await this.withTimeout(h.waitForIdle(this.settings.trackerWaitMs), this.settings.trackerWaitMs + 1000, signal).catch(() => false);
    st = h.status();
    if (st.staleIndexes.length) {
      // Supported repair: re-analyze affected messages once, then verify freshness.
      for (const i of st.staleIndexes.slice(0, 20)) { try { await h.reanalyze(i); } catch { /* verified below */ } }
      await this.withTimeout(h.waitForIdle(this.settings.trackerWaitMs), this.settings.trackerWaitMs + 1000, signal).catch(() => false);
      st = h.status();
    }
    if (st.staleIndexes.length || st.busy) {
      h.excludeFromPrompt?.(true);
      this.notice('warn', `${h.name} memory is stale for edited messages and could not be refreshed; it was excluded from this reply's prompt. Use ${h.name}'s re-analyze to repair it.`);
      return `${h.name} memory excluded for this reply (stale after edits).`;
    }
    h.excludeFromPrompt?.(false);
    return '';
  }

  // ---------------------------------------------------------------------------------------------
  // Backup

  exportBackup(): string {
    const c = this.campaign();
    if (!c) throw new EngineError('invalid_pack', 'no campaign');
    return JSON.stringify({ format: 'canon-engine-backup', version: STORAGE_VERSION, engineVersion: ENGINE_RELEASE, exportedChatId: this.host.chatId(), campaign: { ...c, packSnapshot: c.packSnapshot || this.pack().pack }, transcriptManifest: this.host.readTranscript().map((e) => ({ messageId: e.messageId, variantId: e.variantId, contentHash: e.contentHash, role: e.role })) }, null, 1);
  }

  async importBackup(text: string): Promise<{ matchedMessages: number; total: number }> { return this.change(() => this.importBackupNow(text)); }
  private async importBackupNow(text: string): Promise<{ matchedMessages: number; total: number }> {
    let data: { format?: string; version?: number; campaign?: CampaignData };
    try { data = JSON.parse(text); } catch { throw new EngineError('invalid_pack', 'backup is not valid JSON'); }
    if (data.format !== 'canon-engine-backup' || !data.campaign) throw new EngineError('invalid_pack', 'not a 世界织机 backup file');
    if ((data.version || 0) > STORAGE_VERSION) throw new EngineError('incompatible_adapter', 'backup was written by a newer storage version');
    const camp = data.campaign;
    if (!camp.packSnapshot) throw new EngineError('invalid_pack', 'the backup does not contain its history pack');
    const loaded = loadPinnedPack(camp.packSnapshot);
    if (loaded.hash !== camp.packHash) throw new EngineError('invalid_pack', 'backup pack snapshot does not match its recorded hash');
    if (this.host.packStore) { camp.packRef = await this.storePack(loaded); delete camp.packSnapshot; }
    camp.chatId = this.host.chatId() || camp.chatId;
    camp.integrity = this.host.integrity();
    camp.pendingTransaction = null;
    this.host.setCampaign(camp);
    this.packCache = null;
    const entries = this.host.readTranscript();
    const matched = entries.filter((e) => camp.manifest.some((m) => m.messageId === e.messageId && m.contentHash === e.contentHash)).length;
    await this.reconcileInner('backup_import', {});
    return { matchedMessages: matched, total: entries.length };
  }

  // ---------------------------------------------------------------------------------------------
  // Pack update (explicit, reviewed)

  diffPack(newText: string): {
    ok: boolean;
    errors: LintIssue[];
    changed: string[];
    deleted: string[];
    added: string[];
    hardChanged: string[];
    identityLinksChanged?: { added: string[]; removed: string[]; modified: string[] };
    entityDelta?: { before: number; after: number; added: number; removed: number };
    relationDelta?: { before: number; after: number };
  } {
    const c = this.campaign();
    const r = validatePackText(newText);
    if (!r.ok || !r.loaded || !c) return { ok: false, errors: r.errors, changed: [], deleted: [], added: [], hardChanged: [] };
    // an old pack this version does not read cannot be compared: every event of the new one is new to the chat
    if (this.packUnreadable) {
      const afterEnts = r.loaded.pack.entities.filter((e) => e.kind !== 'world').length;
      return {
        ok: true, errors: [], changed: [], deleted: [],
        added: r.loaded.pack.events.map((e) => e.id),
        hardChanged: [...r.loaded.hardEvents],
        entityDelta: { before: 0, after: afterEnts, added: afterEnts, removed: 0 },
        relationDelta: { before: 0, after: (r.loaded.pack.relations || []).length },
      };
    }
    const oldPack = this.pack();
    const oldEv = new Map(oldPack.pack.events.map((e) => [e.id, e]));
    const newEv = new Map(r.loaded.pack.events.map((e) => [e.id, e]));
    const changed: string[] = [], deleted: string[] = [], added: string[] = [], hardChanged: string[] = [];
    for (const [id, e] of oldEv) {
      const n = newEv.get(id);
      if (!n) { deleted.push(id); if (e.classification === 'HARD') hardChanged.push(id); continue; }
      if (hashObject(n) !== hashObject(e)) changed.push(id);
      if ((e.classification === 'HARD' || n.classification === 'HARD') && hashObject([e.classification, e.required_description, e.outcomes, e.when.earliest, e.when.latest]) !== hashObject([n.classification, n.required_description, n.outcomes, n.when.earliest, n.when.latest])) hardChanged.push(id);
    }
    for (const id of newEv.keys()) if (!oldEv.has(id)) added.push(id);
    const ilAdded: string[] = [], ilRemoved: string[] = [], ilModified: string[] = [];
    for (const [k, oldLink] of oldPack.identityLinks) {
      const newLink = r.loaded.identityLinks.get(k);
      if (!newLink) ilRemoved.push(k);
      else if (hashObject(oldLink) !== hashObject(newLink)) ilModified.push(k);
    }
    for (const k of r.loaded.identityLinks.keys()) if (!oldPack.identityLinks.has(k)) ilAdded.push(k);
    const hasIlDiff = ilAdded.length || ilRemoved.length || ilModified.length;
    const oldEntIds = new Set(oldPack.pack.entities.filter((e) => e.kind !== 'world').map((e) => e.id));
    const newEntIds = new Set(r.loaded.pack.entities.filter((e) => e.kind !== 'world').map((e) => e.id));
    let entAdded = 0, entRemoved = 0;
    for (const id of newEntIds) if (!oldEntIds.has(id)) entAdded++;
    for (const id of oldEntIds) if (!newEntIds.has(id)) entRemoved++;
    const entityDelta = { before: oldEntIds.size, after: newEntIds.size, added: entAdded, removed: entRemoved };
    const relationDelta = { before: (oldPack.pack.relations || []).length, after: (r.loaded.pack.relations || []).length };
    return {
      ok: true, errors: [], changed, deleted, added, hardChanged,
      ...(hasIlDiff ? { identityLinksChanged: { added: ilAdded, removed: ilRemoved, modified: ilModified } } : {}),
      entityDelta,
      relationDelta,
    };
  }

  /** Apply a reviewed pack update as a new binding revision (caller ensures a backup was exported). */
  async applyPackUpdate(newText: string, opts?: { worldProfileId?: string; worldBaseline?: WorldbookBaseline }): Promise<void> {
    return this.change(() => this.applyPackUpdateNow(newText, opts));
  }
  private async applyPackUpdateNow(newText: string, opts?: { worldProfileId?: string; worldBaseline?: WorldbookBaseline }): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    const r = validatePackText(newText);
    if (!r.ok || !r.loaded) throw new EngineError('invalid_pack', r.errors.map((e) => e.message).join('; '));
    const oldPackHash = c.packHash;
    const prevState = this.current?.replay.state;
    if (this.host.packStore) { c.packRef = await this.storePack(r.loaded, newText); delete c.packSnapshot; }
    else c.packSnapshot = deepClone(r.loaded.pack);
    c.packHash = r.loaded.hash;
    c.packVersion = r.loaded.pack.pack_version;
    if (opts && 'worldProfileId' in opts) {
      const nextProfileId = normalizeCampaignWorldProfileId(opts.worldProfileId);
      if (nextProfileId) c.worldProfileId = nextProfileId;
      else delete c.worldProfileId;
    }
    if (opts && 'worldBaseline' in opts) {
      const cleanBaseline = opts.worldBaseline !== undefined ? sanitizeWorldbookBaseline(opts.worldBaseline) : undefined;
      if (cleanBaseline) c.worldBaseline = cleanBaseline;
      else delete c.worldBaseline;
    }
    if (c.playerIdentity) {
      const migrated = resolveUpdatedPlayerIdentity(oldPackHash, r.loaded, prevState, c.playerIdentity);
      if (migrated) c.playerIdentity = migrated;
    }
    c.bootstrapRecords = buildBootstrap(r.loaded, c.binding.startTick).records;
    const ilCount = r.loaded.identityLinks.size;
    c.configRevisions.push({ at: this.host.now(), summary: `pack updated to ${r.loaded.pack.pack_id}@${r.loaded.pack.pack_version}${ilCount ? ` (identity_links: ${ilCount})` : ''}` });
    c.planRevisions.forEach((p) => (p.status = 'stale'));
    this.packUnreadable = null;
    // Interpretations reference ids of the old pack; keep them and revalidate them deterministically
    // against the new bootstrap (replay checks every one whose basis state changed). The messages
    // themselves did not change, so the manifest is kept: clearing it would mark every message as
    // new and force a model re-examination of every reply that names a pack entity.
    this.packCache = null;
    this.overlayCache = null;
    await this.reconcileInner('pack_update', {});
  }

  /** "强制完成": the player marks a canon event as completed. It is recorded along its original route
   *  (effects, HARD outcomes, downstream preconditions), anchored after the current last message. */
  async forceComplete(eventId: Id): Promise<void> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    this.assertReplayComplete();
    const state0 = this.current.replay.state;
    if (state0.dispositions.get(eventId)?.disposition === 'occurred') return;
    const forced = await this.withRelations(forcedCompletion(this.pack(), state0, eventId, state0.clock.lo), 'force_complete');
    await this.exclusive(async () => {
      const state = this.current!.replay.state;
      if (state.dispositions.get(eventId)?.disposition === 'occurred') return;
      const rec = state === state0 ? forced : forcedCompletion(this.pack(), state, eventId, state.clock.lo);
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `forced to complete: ${eventId}` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('force_complete', { allowModel: false });
    await this.host.save();
  }

  /** A manual result is anchored after the last message; while the replay is stopped at an earlier message it would
   *  be saved but never applied (live finding: 结束事件 reported "已结束" while message 62 was a stored conflict). */
  private assertReplayComplete(): void {
    const issue = this.current?.replay.issue;
    if (!issue) return;
    throw new EngineError('incompatible_adapter', `世界织机 is stopped at message ${issue.index} (${issue.status}): ${(issue.reasons[0] || '').slice(0, 160)} ${this.tr(' —— 请先处理它（「重试」会重新检查），再试一次。', ' — resolve that first (Retry re-checks it), then try again.')}`);
  }

  /** 当前时空: move the scene to a time frame by hand (the reviewer missed a move between frames). Anchored after the
   *  last message like 强制完成; later replies are told the new frame. */
  async setSceneFrame(frameId: Id): Promise<void> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    const pack = this.pack();
    if (frameId !== MAIN_FRAME && !pack.frames.frames.has(frameId)) throw new EngineError('incompatible_adapter', `unknown time frame "${frameId}"`);
    this.assertReplayComplete();
    await this.exclusive(async () => {
      const state = this.current!.replay.state;
      if (sceneFrameOf(state) === frameId) return;
      const tick = state.clock.lo;
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      const rec: RecordDraft = {
        recordId: newId('rec'), kind: 'scene_frame', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] }, summary: `The player set the scene's time frame: ${frameName(pack.frames, frameId, 'main frame')}`, evidenceKind: 'direct', frameId,
      };
      c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `scene frame set by hand: ${frameId}` });
    });
    await this.reconcile('set_frame', { allowModel: false });
    await this.host.save();
  }

  /** Undo a "强制完成". */
  async undoForce(eventId: Id): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    await this.exclusive(async () => {
      c.manualRecords = (c.manualRecords || []).filter((m) => m.record.packEventId !== eventId);
      c.configRevisions.push({ at: this.host.now(), summary: `undid forced completion: ${eventId}` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('undo_force', { allowModel: false });
    await this.host.save();
  }

  /** "结束事件": conclude a canonical event that is under way (or whose window passed unsettled) from what
   *  actually happened in the story, using the offscreen judgement on demand; recorded like 强制完成 and undone
   *  with undoForce. Returns the result, or 'ongoing' when the model finds it still going on. */
  async concludeEvent(eventId: Id): Promise<'occurred' | 'diverged' | 'omitted' | 'ongoing'> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    this.assertReplayComplete();
    const pack = this.pack();
    const t = pack.timeIndex.find((x) => x.id === eventId);
    if (!t) throw new EngineError('incompatible_adapter', this.tr('这个事件没有故事时间；请改用「强制完成」或「关联本局事件」。', 'This event has no story time; use Force complete or Link story events instead.'));
    if (this.current.replay.state.dispositions.has(eventId)) throw new EngineError('incompatible_adapter', 'This event already has a result.');
    const state = this.current.replay.state;
    const now = this.storyNow() ?? state.clock.lo;
    if (now < t.lo) throw new EngineError('incompatible_adapter', 'This event has not started yet in story time.');
    const when: StoryTime = { lo: t.lo, hi: Math.max(t.lo, Math.min(t.hi, now)), precision: 'range' };
    const index = this.current.index;
    const facts = pack.events.get(eventId)!.entity_ids.map((id) => { const v = index.entityState(id); return `${v.name} [${id}]: ${v.facts.map((f) => `${f.predicate}=${f.display}`).join('; ') || 'no established facts'}`; }).join('\n');
    this.setStatus('validating', 'Concluding the event from the story…');
    let res: Awaited<ReturnType<typeof concludeFromPlay>>;
    try {
      res = await concludeFromPlay({ pack, state, fromExclusive: state.clock.lo, toInclusive: when.hi, exclude: new Set(), port: this.host.model, plan: this.activePlan(), forcedAllowed: false, operationId: 'conclude', facts, log: (l) => this.debugLog('task', l) }, eventId, when);
    } finally { if (!this.opActive) this.setStatus('idle'); }
    if (!res) throw new EngineError('provider_failure', this.tr('分析模型没能给这个事件定结果；请再试一次，或使用「关联本局事件」/「强制完成」。', 'The analysis model could not conclude this event; try again, or use Link story events / Force complete.'));
    if ('stillUnderWay' in res) return 'ongoing';
    const rec = await this.withRelations(res.record, 'conclude');
    await this.exclusive(async () => {
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      c.manualRecords = [...(c.manualRecords || []).filter((m) => m.record.packEventId !== eventId), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `concluded ${eventId} from the story: ${rec.disposition}` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('conclude_event', { allowModel: false });
    await this.host.save();
    return (rec.disposition || 'omitted') as 'occurred' | 'diverged' | 'omitted';
  }

  /** Story events that may be this canonical event (关联本局事件): beats not tied to a canonical event, from a day
   *  before its window to a day after it (or the last two days for an event without a time), newest first. */
  linkCandidates(eventId: Id): { id: string; title: string; when: string }[] {
    const st = this.current?.replay.state;
    const pack = this.current?.index.pack;
    if (!st || !pack || !pack.events.has(eventId)) return [];
    const t = pack.timeIndex.find((x) => x.id === eventId);
    const lo = t ? t.lo - 1440 : st.clock.lo - 2 * 1440, hi = t ? t.hi + 1440 : st.clock.hi;
    const origin = this.campaign()?.binding.originDate || null;
    return [...st.occurrences.values()]
      .filter((o) => !o.packEventId && o.time.hi >= lo && o.time.lo <= hi)
      .sort((a, b) => b.time.lo - a.time.lo || b.seq - a.seq)
      .slice(0, 30)
      .map((o) => ({ id: o.occurrenceId, title: o.title, when: formatTick(o.time.lo, origin) }));
  }

  /** "关联本局事件": record that these story events ARE the canonical event (anchored after the latest message,
   *  undone with undoForce). */
  async linkEvent(eventId: Id, occurrenceIds: string[], disposition: 'occurred' | 'diverged'): Promise<void> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    this.assertReplayComplete();
    if (!occurrenceIds.length) throw new EngineError('incompatible_adapter', 'Choose at least one story event to link.');
    const linked = await this.withRelations(linkedCompletion(this.pack(), this.current.replay.state, eventId, occurrenceIds, disposition), 'link_event');
    await this.exclusive(async () => {
      const rec = linked;
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      c.manualRecords = [...(c.manualRecords || []).filter((m) => m.record.packEventId !== eventId), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `linked ${eventId} (${disposition}) to ${occurrenceIds.length} story event(s)` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('link_event', { allowModel: false });
    await this.host.save();
  }

  /** The chat message whose interpretation recorded this event's 已发生/已改变/未发生 (none for the starting history or a 强制完成). */
  reanalyzableSource(eventId: Id): { key: string; messageId: string } | null {
    const c = this.campaign();
    const d = this.current?.replay.state.dispositions.get(eventId);
    if (!c || !d || !['occurred', 'diverged', 'omitted'].includes(d.disposition)) return null;
    for (const key of Object.keys(c.interpretations)) {
      for (const v of interpretationsFor(c.interpretations, key)) {
        if (v.records.some((r) => r.recordId === d.recordId)) return { key, messageId: v.messageId };
      }
    }
    return null;
  }

  /** The chat messages whose interpretation recorded these story beats (本局事件), for 重新分析 of a beat or a scene box. */
  occurrenceSources(occIds: string[]): { key: string; messageId: string }[] {
    const c = this.campaign();
    const st = this.current?.replay.state;
    if (!c || !st) return [];
    const recs = new Set(occIds.map((id) => st.occurrences.get(id)?.recordId).filter(Boolean) as string[]);
    const out: { key: string; messageId: string }[] = [];
    for (const key of Object.keys(c.interpretations)) {
      const v = interpretationsFor(c.interpretations, key).find((x) => x.records.some((r) => recs.has(r.recordId)));
      if (v) out.push({ key, messageId: v.messageId });
    }
    return out;
  }

  /** 重新分析 of story beats (本局事件, including a small past a reply told): examine again, with the current rules,
   *  the messages that recorded them; later messages are revalidated as after any edit. Returns how many messages. */
  async reanalyzeOccurrences(occIds: string[]): Promise<number> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    const src = this.occurrenceSources(occIds);
    if (!src.length) throw new EngineError('incompatible_adapter', 'These events were not recorded from a chat message (starting history or added by hand); there is nothing to re-analyse.');
    await this.exclusive(async () => {
      for (const s of src) delete c.interpretations[s.key];
      c.configRevisions.push({ at: this.host.now(), summary: `re-analysed ${src.length} message(s) that recorded story events` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('reanalyze_occurrences');
    await this.host.save();
    return src.length;
  }

  /** "重新分析": examine again the message that recorded this event's result, with the current rules
   *  (e.g. an event recorded as 已改变 while it was still under way). Later messages are revalidated as
   *  after any edit. Returns the event's status afterwards. */
  async reanalyzeEvent(eventId: Id): Promise<string> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    // With an after story: re-judge from everything the story showed of it; the after story merges into the result.
    if (this.current.index.afterStory(eventId).length) return this.mergeAfterStory(eventId);
    const src = this.reanalyzableSource(eventId);
    if (!src) throw new EngineError('incompatible_adapter', this.tr('这个结果不是从聊天消息里记下的（开局历史或「强制完成」），没有可重新分析的内容。', 'This result was not recorded from a chat message (starting history or Force complete); there is nothing to re-analyse.'));
    await this.exclusive(async () => {
      delete c.interpretations[src.key];
      c.configRevisions.push({ at: this.host.now(), summary: `re-analysed the message that recorded ${eventId}` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('reanalyze_event');
    await this.host.save();
    const d = this.current?.replay.state.dispositions.get(eventId);
    if (d) return d.disposition;
    return this.current?.index.inProgressBeats(eventId).length ? 'ongoing' : 'pending';
  }

  /** 重新分析 of an event with an after story: one judgement from its beats and after story, recorded like 结束事件
   *  (undone with undoForce); the after story is then part of the result. */
  private async mergeAfterStory(eventId: Id): Promise<string> {
    const c = this.campaign()!;
    this.assertReplayComplete();
    const pack = this.pack();
    const state = this.current!.replay.state;
    const index = this.current!.index;
    const facts = pack.events.get(eventId)!.entity_ids.map((id) => { const v = index.entityState(id); return `${v.name} [${id}]: ${v.facts.map((f) => `${f.predicate}=${f.display}`).join('; ') || 'no established facts'}`; }).join('\n');
    this.setStatus('validating', 'Re-analysing the event with its after story…');
    let res: Awaited<ReturnType<typeof rejudgeWithAfterStory>>;
    try {
      res = await rejudgeWithAfterStory({ pack, state, fromExclusive: state.clock.lo, toInclusive: state.clock.lo, exclude: new Set(), port: this.host.model, plan: this.activePlan(), forcedAllowed: false, operationId: 'reanalyze_after_story', facts, log: (l) => this.debugLog('task', l) }, eventId);
    } finally { if (!this.opActive) this.setStatus('idle'); }
    if (!res) throw new EngineError('provider_failure', 'The analysis model could not re-judge this event; try again.');
    const rec = await this.withRelations(res.record, 'reanalyze_after_story');
    await this.exclusive(async () => {
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      c.manualRecords = [...(c.manualRecords || []).filter((m) => m.record.packEventId !== eventId), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: `re-analysed ${eventId} with its after story: ${rec.disposition}` });
      c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    });
    await this.reconcile('reanalyze_after_story', { allowModel: false });
    await this.host.save();
    return this.current?.replay.state.dispositions.get(eventId)?.disposition || 'pending';
  }

  originalProgress(order=this.campaign()?.originalOrder){
    const c=this.campaign();
    if(!order||!c?.originalLine)return undefined;
    const {done,next,at,start,skipped}=orderProgress(c.originalLine,order,this.current?.replay.applied||[],this.settings.orderLookahead??2);
    return {done,next,at,start,...(skipped?.size?{skipped}:{})};
  }

  previewOverviewEdit(edits:readonly OverviewEdit[],base?:OverviewEditPreview){
    return previewOverviewEdit(this,edits,base);
  }

  alignmentMarks(data:OverviewData){
    return readAlignmentMarks(this,data);
  }

  reviewAlignment(data:OverviewData,connection:ReviewConnection){
    // Model calls must never hold up a story turn. Serialize only the short
    // reservations and commits, and reject a stale result under this lock.
    return prepareReview(this,data,connection,fn=>this.exclusive(async()=>{
      if(this.isBusy()||this.reconcileAbort||this.changing)throw Error('请等待本轮结束后重新打开对照。');
      await fn();
    }));
  }

  async saveAlignmentMark(mark:AlignmentChange,expected:OverviewData,confirmed:boolean){
    if(confirmed!==true)throw Error('请先确认本次剧情对照修改。');
    if(this.isBusy()||this.reconcileAbort||this.changing)throw Error('请等待本轮结束。');
    const request=deepClone(mark);
    await this.exclusive(async()=>{
      if(this.isBusy()||this.reconcileAbort||this.changing)throw Error('请等待本轮结束。');
      await writeAlignmentMark(this,request,expected);
    });
  }

  async saveOverviewEdit(preview:OverviewEditPreview,confirmed=false){
    if(confirmed!==true)throw Error('请核对并确认本次修改后再保存。');
    if(this.isBusy()||this.reconcileAbort||this.changing)throw Error('请等待本轮结束。');
    await this.exclusive(async()=>{
      if(this.reconcileAbort||this.changing)throw Error('请等待本轮结束。');
      const {campaign,rows,order}=verifyOverviewEdit(this,preview);
      await this.writeOriginalLine(campaign,rows,undefined,order);
    });
  }

  async setOriginalOrder(order:OriginalOrder|null,expected:CampaignData){
    if(!expected.originalLine?.length)throw Error('请先在世界解析中心保存原作参考。');
    await this.setOriginalLine(expected.originalLine,expected,undefined,order);
  }

  async setOriginalLine(rows:NonNullable<CampaignData['originalLine']>,expected:CampaignData,omissions?:string[],order?:OriginalOrder|null){
    const chat=this.host.chatId(),revision=expected.revision,version=expected.originalVersion;
    if(this.isBusy()||this.status.phase==='reconciling')throw Error('请等待本轮结束');
    await this.exclusive(async()=>{
      const c=this.campaign();
      if(!chat||!c?.enabled||c!==expected||c.revision!==revision||c.originalVersion!==version||c.chatId!==chat||this.host.chatId()!==chat||
        c.pendingTransaction||this.host.isWriter&&!this.host.isWriter())throw Error('本局已变化或处于只读状态，请重新打开。');
      await this.writeOriginalLine(c,rows,omissions,order);
    });
  }

  /** Shared by the full editor and the restricted overview, already inside exclusive(). */
  private async writeOriginalLine(c:CampaignData,rows:NonNullable<CampaignData['originalLine']>,omissions?:string[],order?:OriginalOrder|null){
    if(rows.some(r=>!Number.isSafeInteger(r.tick)||!r.title||!r.summary)||JSON.stringify(rows).length>1500000)
      throw Error('时间线无效或过长，请缩小精读范围。');
    const previous=c.originalLine,excluded=c.originalOmissions,version=c.originalVersion,previousOrder=c.originalOrder;
    // Old editing paths must neither switch modes nor quietly rewind the story.
    const chosen=order===undefined?previousOrder:order;
    if(chosen)validateOrder(rows,chosen);
    const nextOrder=deepClone(chosen)??undefined;
    if(nextOrder){
      const idSet=new Set(nextOrder.ids);
      const doneList=uniq((nextOrder.manualDone||[]).filter(id=>idSet.has(id)));
      const doneSet=new Set(doneList);
      const skipList=uniq((nextOrder.manualSkipped||[]).filter(id=>idSet.has(id)&&!doneSet.has(id)));
      if(doneList.length)nextOrder.manualDone=doneList;else delete nextOrder.manualDone;
      if(skipList.length)nextOrder.manualSkipped=skipList;else delete nextOrder.manualSkipped;
    }
    const nextLine=rows.length?deepClone(rows):undefined,nextVersion=(version||0)+1;
    const nextOmissions=omissions?.length?[...new Set(omissions)]:undefined;
    // An identical confirmation must not invalidate paid alignment decisions.
    const samePlan=JSON.stringify(previousOrder)===JSON.stringify(nextOrder)&&
      (!omissions||JSON.stringify(excluded)===JSON.stringify(nextOmissions));
    if(samePlan&&JSON.stringify(previous)===JSON.stringify(nextLine))return;
    // Keep the optimistic edit lock independent from the content version.
    // Preserve paid alignment review stamps for classification-only edits, or in ordered
    // mode when startId/restart, before/done prefix, referenced ref: entries and their
    // omission status are all unchanged (so editing future scenes or unrelated entries
    // does not invalidate existing reviews).
    const reviewVersion=c.originalReviewVersion;
    const evidence=({story,...rest}:typeof rows[number])=>rest;
    const sameRef=(a?:typeof rows[number],b?:typeof rows[number])=>!!a&&!!b&&
      JSON.stringify([a.id,a.title,a.summary,a.source])===JSON.stringify([b.id,b.title,b.summary,b.source]);
    const reviewCompatible=()=>{
      if(!previous||!nextLine||version===undefined)return false;
      if(samePlan&&JSON.stringify(previous.map(evidence))===JSON.stringify(nextLine.map(evidence)))return true;
      if(reviewVersion===undefined&&!c.alignmentReview?.rows.length&&!c.alignmentReview?.pending.length)return false;
      if(!previousOrder||!nextOrder||previousOrder.startId!==nextOrder.startId||
        (previousOrder.restart||'')!==(nextOrder.restart||''))return false;
      const prevStart=previousOrder.ids.indexOf(previousOrder.startId),nextStart=nextOrder.ids.indexOf(nextOrder.startId);
      if(prevStart<0||nextStart!==prevStart)return false;
      const prevById=new Map(previous.map(r=>[r.id,r])),nextById=new Map(nextLine.map(r=>[r.id,r]));
      let prefixEnd=prevStart;
      if(this.current?.replay){
        prefixEnd=orderProgress(previous,previousOrder,this.current.replay.applied).at;
      }else{
        const keys=new Set(c.ledgerRecords.flatMap(r=>r.evidenceKind==='direct'&&!r.triggerCommitId&&r.orderStepIds?.length&&
          r.occurrences?.some(o=>!o.undated&&!o.inProgressOf&&(o.origin==='gm'||o.origin==='player'))?r.orderStepIds:[]));
        while(prefixEnd<previousOrder.ids.length){
          const row=prevById.get(previousOrder.ids[prefixEnd]);
          if(!row||!keys.has(stepKey(row,previousOrder)))break;
          prefixEnd++;
        }
      }
      const guarded=new Set<string>();
      for(let i=0;i<prefixEnd;i++){
        const id=previousOrder.ids[i];
        if(nextOrder.ids[i]!==id||!sameRef(prevById.get(id),nextById.get(id)))return false;
        guarded.add(id);
      }
      for(const r of c.alignmentReview?.rows||[])if(r.originalId?.startsWith('ref:'))guarded.add(r.originalId.slice(4));
      for(const p of c.alignmentReview?.pending||[])if(p.first?.originalId?.startsWith('ref:'))guarded.add(p.first.originalId.slice(4));
      for(const id of guarded)if(!sameRef(prevById.get(id),nextById.get(id)))return false;
      if(omissions!==undefined){
        const prevOmit=new Set(excluded||[]),currOmit=new Set(nextOmissions||[]);
        for(const id of guarded)if(prevOmit.has(id)!==currOmit.has(id))return false;
      }
      return true;
    };
    if(reviewCompatible())c.originalReviewVersion=reviewVersion??version;
    else delete c.originalReviewVersion;
    if(nextOrder)c.originalOrder=nextOrder;else delete c.originalOrder;
    if(nextLine)c.originalLine=nextLine;else delete c.originalLine;
    if(nextOmissions)c.originalOmissions=nextOmissions;
    else if(omissions)delete c.originalOmissions;
    c.originalVersion=nextVersion;
    const ownWrite=()=>c.originalVersion===nextVersion && c.originalLine===nextLine && c.originalOrder===nextOrder;
    try{
      await this.host.save();
      if(this.campaign()!==c || this.host.chatId()!==c.chatId || !ownWrite())
        throw Error('保存期间聊天或原作线已变化，请回到原聊天核对保存结果。');
    }catch(e){
      if(ownWrite()){
        if(previous)c.originalLine=previous;else delete c.originalLine;
        if(previousOrder)c.originalOrder=previousOrder;else delete c.originalOrder;
        if(omissions && c.originalOmissions===nextOmissions){if(excluded)c.originalOmissions=excluded;else delete c.originalOmissions;}
        if(version!==undefined)c.originalVersion=version;else delete c.originalVersion;
        if(reviewVersion!==undefined)c.originalReviewVersion=reviewVersion;else delete c.originalReviewVersion;
      }
      throw e;
    }
  }

  async toggleFocus(eventId: Id): Promise<boolean> {
    const c = this.campaign();
    if (!c) return false;
    const cur = new Set(c.focusEvents || []);
    const on = !cur.has(eventId);
    if (on) cur.add(eventId); else cur.delete(eventId);
    c.focusEvents = [...cur];
    // the planner may now add (or drop) steps that bring the player to it
    c.planRevisions.forEach((p) => { if (p.status === 'active') p.status = 'stale'; });
    // ☆ on something the player declined is an explicit "allow contact again" for that event (the panel says so)
    const st = this.current?.replay.state;
    const blocked = on && st ? engagementView(st, this.pack(), { sideLines: c.sideLines }).blockedBy({ eventId }, st.clock.lo) : null;
    if (blocked) { await this.reopenScope('event', eventId, this.pack().events.get(eventId)?.title || eventId); return on; }
    await this.host.save();
    return on;
  }

  /** A focused event that has been settled (happened, changed or did not happen) or whose window has passed is unfocused. */
  private pruneFocus(c: CampaignData, pack: LoadedPack, state: WorldState) {
    if (!c.focusEvents?.length) return;
    const keep = c.focusEvents.filter((id) => { const t = pack.timeIndex.find((x) => x.id === id); return !state.dispositions.has(id) && (!t || t.hi >= state.clock.lo); });
    if (keep.length !== c.focusEvents.length) c.focusEvents = keep;
  }

  /** A preferred event that has been settled or whose window has passed is no longer preferred. */
  private prunePreferred(c: CampaignData, pack: LoadedPack, state: WorldState) {
    const live = (k: string) => { if (!k.startsWith('event:')) return true; const id = k.slice(6); const t = pack.timeIndex.find((x) => x.id === id); return !state.dispositions.has(id) && (!t || t.hi >= state.clock.lo); };
    if (c.preferredScopes?.length) { const keep = c.preferredScopes.filter(live); if (keep.length !== c.preferredScopes.length) c.preferredScopes = keep; }
    if (c.avoidedScopes?.length) { const keep = c.avoidedScopes.filter(live); if (keep.length !== c.avoidedScopes.length) c.avoidedScopes = keep; }
  }

  focusEvents(): Set<Id> { return new Set(this.campaign()?.focusEvents || []); }

  /** 优先: let the world bring this matter to the player even while another event is under way (allowed, not required). */
  async togglePreferred(scope: string): Promise<boolean> {
    const c = this.campaign();
    if (!c) return false;
    const cur = new Set(c.preferredScopes || []);
    const on = !cur.has(scope);
    if (on) cur.add(scope); else cur.delete(scope);
    c.preferredScopes = [...cur];
    if (on && c.avoidedScopes?.includes(scope)) c.avoidedScopes = c.avoidedScopes.filter((x) => x !== scope);
    await this.host.save();
    return on;
  }

  /** 避免: the world does not bring this matter to the player (no contact about it is offered; harm that already has
   *  an actual cause still reaches them). Ends by itself when the matter is settled or its time has passed. */
  async toggleAvoided(scope: string): Promise<boolean> {
    const c = this.campaign();
    if (!c) return false;
    const cur = new Set(c.avoidedScopes || []);
    const on = !cur.has(scope);
    if (on) cur.add(scope); else cur.delete(scope);
    c.avoidedScopes = [...cur];
    if (on && c.preferredScopes?.includes(scope)) c.preferredScopes = c.preferredScopes.filter((x) => x !== scope);
    await this.host.save();
    this.emit();
    return on;
  }

  /** 整理本局事件: the analysis model groups the player's events (not canon events) into episodes for the
   *  timeline. Display only — history, causes and the GM context are unchanged. Groups are checked here:
   *  known ids only, each event once, members consecutive in time order; anything else stays ungrouped. */
  async digestEvents(signal?: AbortSignal): Promise<{ groups: number; events: number }> {
    const c = this.campaign();
    if (!c || !this.current) throw new EngineError('incompatible_adapter', 'engine state unavailable');
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; wait or cancel it first.');
    const state = this.current.replay.state;
    const origin = c.binding.originDate || null;
    const names = (ids: string[]) => ids.map((x) => this.current!.index.entityName(x)).join('、');
    const events = [...state.occurrences.values()].filter((o) => !o.packEventId).sort((a, b) => a.time.lo - b.time.lo || a.seq - b.seq);
    const groups: import('./types').DigestGroup[] = [];
    const BATCH = 80;
    for (let b = 0; b < events.length; b += BATCH) {
      const batch = events.slice(b, b + BATCH);
      // short aliases instead of long occurrence ids: cheaper, and nothing to mistype
      const alias = new Map(batch.map((o, i) => [`e${i + 1}`, o.occurrenceId]));
      const pos = new Map(batch.map((o, i) => [o.occurrenceId, i]));
      const out = await this.withTimeout(callStructured<{ groups: { member_ids: string[]; title: string; summary: string }[] }>(this.host.model, 'digest', PROMPTS.digest, {
        events: batch.map((o, i) => ({ id: `e${i + 1}`, time: formatTick(o.time.lo, origin), title: o.title, what: o.account.length > 140 ? o.account.slice(0, 137) + '…' : o.account, where: names(o.locations), who: names(o.actors) })),
      }, { signal, operationId: 'digest', log: (l) => this.debugLog('task', l), maxTokens: 6000 }), this.settings.taskTimeoutMs * 4, signal);
      const used = new Set<string>();
      for (const g of out.groups) {
        const ids = uniq(g.member_ids.map((x) => alias.get(x.trim()) || '').filter((x) => x && !used.has(x)));
        const ps = ids.map((x) => pos.get(x)!).sort((p, q) => p - q);
        if (ids.length < 2 || ps[ps.length - 1] - ps[0] !== ps.length - 1) continue; // not a consecutive run: leave ungrouped
        ids.forEach((x) => used.add(x));
        groups.push({ id: newId('dg'), title: g.title.trim().slice(0, 40), summary: g.summary.trim().slice(0, 600), members: ps.map((p) => batch[p].occurrenceId) });
      }
    }
    c.eventDigest = { at: this.host.now(), groups };
    await this.host.save();
    return { groups: groups.length, events: groups.reduce((n, g) => n + g.members.length, 0) };
  }

  async clearDigest(): Promise<void> {
    const c = this.campaign();
    if (!c?.eventDigest) return;
    delete c.eventDigest;
    await this.host.save();
  }

  /** Digest groups whose events still exist (edits may have removed some); a group needs 2+ remaining events. */
  digestGroups(): import('./types').DigestGroup[] {
    const c = this.campaign();
    const occ = this.current?.replay.state.occurrences;
    if (!c?.eventDigest || !occ) return [];
    return c.eventDigest.groups.map((g) => ({ ...g, members: g.members.filter((m) => occ.has(m)) })).filter((g) => g.members.length >= 2);
  }

  private focusLines(index: WorldIndex, clock: number): string[] {
    const c = this.campaign();
    if (!c?.focusEvents?.length) return [];
    const origin = c.binding.originDate || null;
    // a later refusal outweighs an older 关注 (the player's latest decision wins)
    const eng = engagementView(index.state, index.pack, { sideLines: c.sideLines });
    return focusedLive(index.pack, index.state, c.focusEvents, clock).filter((f) => !eng.blockedBy({ eventId: f.event.id }, clock)).map((f) => `- ${f.event.title} (${formatTick(f.lo, origin)} – ${formatTick(f.hi, origin)}${f.lo <= clock ? ', under way now' : ''}): ${f.event.summary.length > 260 ? f.event.summary.slice(0, 257) + '…' : f.event.summary}`);
  }

  /** Events the player forced to complete. */
  forcedEvents(): Set<Id> {
    return new Set((this.campaign()?.manualRecords || []).map((m) => m.record.packEventId!).filter(Boolean));
  }

  // ---------------------------------------------------------------------------------------------
  // Inspector data

  /** Read-only data for the history graph views (pack + current replayed state). */
  graphSource(): { pack: LoadedPack; state: WorldState | null; origin: { y: number; m: number; d: number } | null } | null {
    const c = this.campaign();
    if (!c) return null;
    return { pack: this.pack(), state: this.current?.index.state || null, origin: c.binding.originDate || null };
  }

  /** Organizations as they stand now in this game (leader, members, status from the game's state) and the pack's
   *  membership changes in time order with how they stand in this game. Changes still to come are canon spoilers:
   *  without spoilers only their number is given. */
  membershipView(spoilers: boolean): MembershipView | null {
    if (!this.campaign() || !this.current) return null;
    return membershipView(this.current.index, this.current.replay.state.clock.lo, this.campaign()!.binding.originDate, spoilers);
  }

  /** 常态 of the people, as the timeline window shows them (see views.natureView). */
  natureView(spoilers: boolean): NatureViewData | null {
    if (!this.campaign() || !this.current) return null;
    return natureView(this.current.index, spoilers, this.playerProfile()?.profile.playerId, this.campaign()!.binding.originDate);
  }

  /** NSFW 模式 (nsfw/index.ts): whether it is on in this game. */
  nsfwMode(): boolean {
    return !!this.campaign()?.nsfwMode;
  }

  /** The player turns NSFW 模式 on or off (the inspector's button); kept with this game. */
  async setNsfwMode(on: boolean): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    c.nsfwMode = on;
    c.configRevisions.push({ at: this.host.now(), summary: `NSFW mode ${on ? 'on' : 'off'}` });
    await this.host.save();
    this.emit();
  }

  /** Director narrative pacing tier for this campaign ('slow' | 'episodic' | 'chapter'). */
  pacing(): NarrativePacing {
    return normalizePacing(this.campaign()?.pacing ?? this.settings.narrativePacing);
  }

  /** Alias of `pacing()` for host/UI callers. */
  narrativePacing(): NarrativePacing {
    return this.pacing();
  }

  /** Switch this campaign's narrative pacing tier (0 LLM calls, persisted with the chat). */
  async setPacing(mode: NarrativePacing): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    const next = normalizePacing(mode);
    c.pacing = next;
    c.configRevisions.push({ at: this.host.now(), summary: `Narrative pacing set to ${next}` });
    await this.host.save();
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------
  // Dual-Track Living World Engine (M18): 0-cost UI APIs, manual evolution & internal helpers

  private ensureLivingWorldState(c: CampaignData): LivingWorldState {
    if (!c.livingWorld) c.livingWorld = emptyLivingWorldState();
    if (!c.livingWorld.batches) c.livingWorld.batches = [];
    if (!c.livingWorld.prefs) c.livingWorld.prefs = emptyLivingWorldPrefs();
    if (!c.livingWorld.prefs.followedIds) c.livingWorld.prefs.followedIds = [];
    if (!c.livingWorld.prefs.readIds) c.livingWorld.prefs.readIds = [];
    if (!c.livingWorld.prefs.dismissedIds) c.livingWorld.prefs.dismissedIds = [];
    return c.livingWorld;
  }

  private visitedPlacesFromReplay(replayRes: ReplayResult, index: WorldIndex, extra: readonly Id[] = []): Id[] {
    const out: Id[] = [];
    for (const a of replayRes.applied) {
      if (a.interp.flashback) continue;
      for (const p of a.interp.places || []) {
        if (index.entityExists(p) && index.entityKind(p) === 'place') out.push(p);
      }
    }
    for (const p of extra) {
      if (index.entityExists(p) && index.entityKind(p) === 'place') out.push(p);
    }
    return uniq(out);
  }

  private activePlayerGuise(index: WorldIndex, playerId: Id | null, present?: readonly Id[]): Id | null {
    if (!playerId) return null;
    if (present?.length) {
      const mappedPlayer = playerIdentityId(index, canonicalEntityId(index, playerId));
      const body = new Set(index.bodyClusterOf(mappedPlayer).map((id) => playerIdentityId(index, canonicalEntityId(index, id))));
      const pres = present.map((id) => playerIdentityId(index, canonicalEntityId(index, id)));
      if (pres.includes(mappedPlayer)) return mappedPlayer;
      const alt = pres.find((id) => body.has(id));
      if (alt) return alt;
    }
    return playerId;
  }

  private buildLivingWorldInput(opts: {
    mode: 'tick' | 'catchup';
    index: WorldIndex;
    pack: LoadedPack;
    c: CampaignData;
    reduced: ReducedLivingWorld;
    acquaintances: LivingWorldAcquaintance[];
    targetTick: number;
    lastTick: number;
    presentIds: readonly Id[];
    playerId: Id | null;
  }) {
    const { mode, index, pack, c, reduced, acquaintances, targetTick, lastTick, presentIds, playerId } = opts;
    const origin = c.binding.originDate || null;
    const followedSet = new Set(c.livingWorld?.prefs?.followedIds || []);
    const flavorCues = uniq([
      pack.pack.description ? pack.pack.description.slice(0, 240) : '',
      pack.pack.calendar.origin_label || '',
      pack.pack.calendar.notes ? pack.pack.calendar.notes.slice(0, 140) : '',
      pack.pack.combat?.basis ? pack.pack.combat.basis.slice(0, 140) : '',
      ...[...pack.entities.values()]
        .filter((e) => e.kind === 'world' || e.kind === 'organization' || e.kind === 'place')
        .slice(0, 6)
        .map((e) => `${e.name}: ${e.static_description.slice(0, 80)}`),
    ].filter(Boolean));
    const hardRegister = pendingHard(pack, index.state).map((h) => ({
      id: h.event.id,
      title: h.event.title,
      window: `${formatTick(h.lo, origin)} - ${formatTick(h.hi, origin)}`,
    }));
    const unavailableEntities: string[] = [];
    for (const e of [...pack.entities.values(), ...index.state.runtimeEntities.values()]) {
      const reason = this.entityUnavailable(index, targetTick, e.id);
      if (reason) {
        unavailableEntities.push(`${e.id} | ${e.name} | ${reason}`);
        if (unavailableEntities.length >= 60) break;
      }
    }
    const eng = engagementView(index.state, pack, { sideLines: c.sideLines });
    const blockedTopics = uniq([
      ...eng.bindingTopics(targetTick).map((t) => t.topicLabel || t.topicKey),
      ...(c.avoidedScopes || []),
    ]);
    const identitySecrecyGuard = index.identityLinksNow()
      .filter((l) => l.secrecy !== 'public')
      .map((l) => ({
        a: l.a,
        a_name: index.entityName(l.a),
        b: l.b,
        b_name: index.entityName(l.b),
        mode: l.mode,
        secrecy: l.secrecy,
        player_knows: playerId ? index.knowsIdentityLink(playerId, l.a, l.b) : false,
      }));
    const regIds = uniq([
      ...acquaintances.flatMap((a) => [a.repId, ...a.otherIdentities]),
      ...presentIds,
      ...reduced.pulses.flatMap((p) => [...p.entityIds, ...p.placeIds, ...p.orgIds]),
      ...[...pack.entities.values()].filter((e) => e.kind === 'place').slice(0, 20).map((e) => e.id),
      ...[...pack.entities.values()].filter((e) => e.kind === 'organization').slice(0, 20).map((e) => e.id),
      ...[...pack.entities.values()].filter((e) => e.kind === 'person').slice(0, 20).map((e) => e.id),
    ]).filter((id) => index.entityExists(id));
    const registryLines = regIds.slice(0, 80).map((id) => `${id} | ${index.entityName(id)} | ${index.entityKind(id)}`);
    const recentPlayerRipples = [...index.state.occurrences.values()]
      .filter((o) => (o.origin === 'player' || o.origin === 'gm') && o.time.lo <= targetTick && playerVisible(index, o.visibility, playerId))
      .sort((a, b) => a.seq - b.seq)
      .slice(-6)
      .map((o) => `${formatTick(o.time.lo, origin)} ${o.title}: ${o.account.slice(0, 140)}`);

    return {
      world: {
        title: pack.pack.title,
        language: pack.pack.language || 'zh-CN',
        flavor_cues: flavorCues,
      },
      hard_register: hardRegister,
      unavailable_entities: unavailableEntities,
      blocked_topics: blockedTopics,
      identity_secrecy_guard: identitySecrecyGuard,
      registry: registryLines,
      active_pulses: mode === 'tick'
        ? reduced.pulses.map((p) => ({
            id: p.id,
            stage: p.stage,
            topic_label: p.topicLabel,
            entity_ids: p.entityIds,
            place_ids: p.placeIds,
            org_ids: p.orgIds,
            secret_truth: p.secretTruth,
            has_circle: !!p.circleScoped,
            has_public: !!p.publicOpen,
            public_headline: p.publicOpen?.headline ?? null,
            scheduled: p.publicOpen?.scheduledTick != null ? formatTick(p.publicOpen.scheduledTick, origin) : null,
            expires: p.expiresTick != null ? formatTick(p.expiresTick, origin) : null,
            updated: formatTick(p.updatedTick, origin),
            followed: followedSet.has(p.id),
          }))
        : [],
      pulse_slot_budget: mode === 'tick'
        ? {
            min: PULSE_ACTIVE_MIN,
            max: PULSE_ACTIVE_MAX,
            current: reduced.pulses.length,
            spawn_allowed: Math.max(0, PULSE_ACTIVE_MAX - reduced.pulses.length),
          }
        : { min: 0, max: 0, current: 0, spawn_allowed: 0 },
      active_acquaintances: acquaintances.map((a) => ({
        rep_id: a.repId,
        name: a.name,
        other_identities: a.otherIdentities,
        relation: a.relation,
        absent_hours: a.absentMinutes != null ? Math.round((a.absentMinutes / 60) * 10) / 10 : null,
        prev_agenda: a.prevAgenda
          ? {
              goal: a.prevAgenda.goal,
              progress: a.prevAgenda.progress,
              next_move: a.prevAgenda.nextMove,
              expected_beat: a.prevAgenda.expectedBeat,
              public_summary: a.prevAgenda.publicSummary,
              private_plan: a.prevAgenda.privatePlan,
              location_id: a.prevAgenda.locationId,
            }
          : null,
      })),
      recent_player_ripples: recentPlayerRipples,
      mode,
      time: {
        now: fromTick(targetTick),
        label: formatTick(targetTick, origin),
        last_tick_label: formatTick(lastTick, origin),
        elapsed_hours: Math.max(0, Math.round(((targetTick - lastTick) / 60) * 10) / 10),
        present_ids: [...presentIds],
      },
    };
  }

  private matchArchivedRumorsForTurn(
    reduced: ReducedLivingWorld,
    access: PlayerAccess,
    index: WorldIndex,
    query: string,
    sceneIds: readonly Id[],
    excludeIds: ReadonlySet<string>,
    prefs: LivingWorldState['prefs'] | undefined,
    playerId: Id | null,
  ): { pulseId: string; medium: string; headline: string; summary: string; line: string }[] {
    const rawQ = String(query || '').trim();
    if (!rawQ || !(reduced.pulses.length || reduced.archivedPulses.length)) return [];
    const searchable = (s: unknown) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const qNorm = searchable(rawQ);
    if (!qNorm) return [];
    const tokens = new Set<string>();
    for (const run of qNorm.match(/[\p{Script=Han}]{2,}/gu) || []) {
      for (let i = 0; i + 2 <= run.length; i++) tokens.add(run.slice(i, i + 2));
    }
    for (const w of qNorm.match(/[a-z0-9]{3,}/g) || []) tokens.add(w);
    const hasEntity = (id: string) => (typeof index.entityExists === 'function' ? index.entityExists(id) : true);
    const nameOf = (id: string) => (typeof index.entityName === 'function' ? index.entityName(id) : '');
    const mentionedNames = uniq(
      (typeof index.scanEntities === 'function' ? index.scanEntities(rawQ) : [])
        .flatMap((m) => [m?.phrase, m?.id ? nameOf(m.id) : '']).filter(Boolean).map(searchable).filter((n) => n.length >= 2),
    );
    const sceneNames = uniq(
      sceneIds.map((id) => (hasEntity(id) ? searchable(nameOf(id)) : '')).filter((n) => n.length >= 2),
    );
    const dismissed = new Set(prefs?.dismissedIds || []);
    const followed = new Set(prefs?.followedIds || []);
    const seen = new Set<string>();
    const hits: { pulseId: string; medium: string; headline: string; summary: string; line: string; score: number; updatedTick: number }[] = [];
    for (const p of [...reduced.pulses, ...reduced.archivedPulses]) {
      if (seen.has(p.id) || excludeIds.has(p.id) || dismissed.has(p.id)) continue;
      seen.add(p.id);
      const validPublic = p.publicOpen && isValidPublicOpen(p.publicOpen, index) ? p.publicOpen : null;
      const circleRes = evaluateCircleAccess(p.circleScoped, access, index, playerId);
      let medium = '';
      let headline = '';
      let summary = '';
      if (circleRes.allowed && !circleRes.covertToActiveGuise && p.circleScoped) {
        medium = p.circleScoped.medium;
        headline = p.circleScoped.headline;
        summary = p.circleScoped.summary;
      } else if (validPublic) {
        medium = validPublic.medium;
        headline = validPublic.headline;
        summary = validPublic.summary;
      } else {
        continue;
      }
      const h = searchable(headline);
      const b = searchable(summary);
      let titleHits = 0;
      let bodyHits = 0;
      for (const t of tokens) {
        if (h.includes(t)) titleHits++;
        else if (b.includes(t)) bodyHits++;
      }
      const vis = `${h} ${b}`;
      const namedHits = mentionedNames.filter((n) => vis.includes(n)).length;
      const sceneHits = sceneNames.filter((n) => vis.includes(n)).length;
      if (titleHits === 0 && bodyHits < 2 && namedHits === 0 && !(bodyHits >= 1 && sceneHits > 0)) continue;
      const score = titleHits * 6 + bodyHits * 2 + namedHits * 4 + sceneHits + (followed.has(p.id) ? 3 : 0);
      hits.push({
        pulseId: p.id,
        medium,
        headline,
        summary,
        line: `[风闻·${medium}] ${headline} — ${summary}`,
        score,
        updatedTick: p.updatedTick,
      });
    }
    hits.sort((a, b) => b.score - a.score || b.updatedTick - a.updatedTick || a.pulseId.localeCompare(b.pulseId));
    return hits.slice(0, 2).map(({ score: _s, updatedTick: _u, ...row }) => row);
  }

  /** Living World evolution mode for this campaign ('auto' | 'manual' | 'off'). */
  livingWorldMode(): LivingWorldMode {
    return normalizeLivingWorldMode(this.campaign()?.livingWorldMode ?? this.settings.livingWorldMode);
  }

  /** Switch Living World mode (0 LLM calls, persisted with the chat, never triggers reconcile). */
  async setLivingWorldMode(mode: LivingWorldMode): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    const next = normalizeLivingWorldMode(mode);
    c.livingWorldMode = next;
    c.configRevisions.push({ at: this.host.now(), summary: `Living World mode set to ${next}` });
    await this.host.save();
    this.emit();
  }

  /** Deterministic composite revision key for UI memoization (`refreshIfChanged` / Overview `stamp`). */
  livingWorldRevision(): string {
    const c = this.campaign();
    if (!c || !this.current) return 'unbound';
    const nowTick = this.storyNow() ?? this.current.replay.state.clock.lo;
    const mode = this.livingWorldMode();
    const nsfw = !!c.nsfwMode;
    const busy = this.livingWorldBusy;
    const reduced = reduceLivingWorld(c.livingWorld, c.manifest, this.current.replay, nowTick);
    const p = c.livingWorld?.prefs;
    const prefsSig = p
      ? `${[...(p.followedIds || [])].sort().join(',')}|${[...(p.readIds || [])].sort().join(',')}|${[...(p.dismissedIds || [])].sort().join(',')}`
      : '';
    const idSig = `${this.playerProfile()?.rev ?? 0}:${c.playerIdentity?.sourceId ?? ''}`;
    return `${mode}:${nsfw ? 1 : 0}:${busy ? 1 : 0}:${c.revision}:${idSig}:${reduced.revision}:${sha256(prefsSig).slice(0, 12)}`;
  }

  /** Blind-safe / spoiler-aware Living World view for UI drawers & Overview. */
  livingWorldView(spoilers = false): EngineLivingWorldView | null {
    const c = this.campaign();
    if (!c || !this.current) return null;
    const index = this.current.index;
    const replayRes = this.current.replay;
    const nowTick = this.storyNow() ?? replayRes.state.clock.lo;
    const mode = this.livingWorldMode();
    const nsfwMode = !!c.nsfwMode;
    const busy = this.livingWorldBusy;
    const reduced = reduceLivingWorld(c.livingWorld, c.manifest, replayRes, nowTick);
    const prof = this.playerProfile();
    const playerId = prof?.profile.playerId ?? index.playerId ?? null;
    const lastGm = [...replayRes.applied].reverse().find((x) => x.interp.role === 'gm' && !x.interp.flashback)?.interp;
    const present = (lastGm?.present || []).filter((id) => index.entityExists(id));
    const extraPlaces = this.visitedPlacesFromReplay(replayRes, index);
    const activeGuise = this.activePlayerGuise(index, playerId, present);
    const access = computePlayerAccess(index, playerId, prof?.profile ?? null, activeGuise, replayRes.state, extraPlaces.length ? { extraPlaces } : undefined);
    const projected = projectLivingWorldView(reduced, access, index, {
      mode,
      spoilers,
      prefs: c.livingWorld?.prefs,
      playerId,
    });
    return {
      ...projected,
      revision: this.livingWorldRevision(),
      unreadCount: nsfwMode ? 0 : projected.unreadCount,
      nsfwMode,
      busy,
      nowTick,
      originDate: c.binding.originDate || null,
    };
  }

  /** Unread player-visible active pulse count (0 when unbound, off, or nsfwMode). */
  livingWorldUnreadCount(): number {
    const c = this.campaign();
    if (!c || !c.enabled || !this.current) return 0;
    if (this.livingWorldMode() === 'off' || c.nsfwMode) return 0;
    return this.livingWorldView(false)?.unreadCount ?? 0;
  }

  /** Pure-frontend Living World recall input for `live-recall.ts` (`planLanes`), or `undefined` when unbound, off, or nsfwMode. */
  livingWorldRecallInput(): { reduced: ReducedLivingWorld; access: PlayerAccess; prefs: LivingWorldPrefs | null; playerId: Id | null } | undefined {
    const c = this.campaign();
    if (!c || !c.enabled || !this.current) return undefined;
    if (this.livingWorldMode() === 'off' || c.nsfwMode) return undefined;
    if (this.turnLivingWorldRecall) return this.turnLivingWorldRecall;
    const index = this.current.index;
    const replayRes = this.current.replay;
    const nowTick = this.storyNow() ?? replayRes.state.clock.lo;
    const reduced = reduceLivingWorld(c.livingWorld, c.manifest, replayRes, nowTick);
    const prof = this.playerProfile();
    const playerId = prof?.profile.playerId ?? index.playerId ?? null;
    const lastGm = [...replayRes.applied].reverse().find((x) => x.interp.role === 'gm' && !x.interp.flashback)?.interp;
    const present = (lastGm?.present || []).filter((id) => index.entityExists(id));
    const extraPlaces = this.visitedPlacesFromReplay(replayRes, index);
    const activeGuise = this.activePlayerGuise(index, playerId, present);
    const access = computePlayerAccess(index, playerId, prof?.profile ?? null, activeGuise, replayRes.state, extraPlaces.length ? { extraPlaces } : undefined);
    return {
      reduced,
      access,
      prefs: c.livingWorld?.prefs ?? null,
      playerId,
    };
  }

  /** Read-only Living World source for M20 vector whitelist collection, or `null` when unbound, off, or nsfwMode. */
  vectorLivingWorldSource(): VectorLivingWorldSource | null {
    const c = this.campaign();
    if (!c || !c.enabled || !this.current) return null;
    const mode = this.livingWorldMode();
    const nsfwMode = !!c.nsfwMode;
    if (mode === 'off' || nsfwMode) return null;
    const reduced = this.turnLivingWorldRecall?.reduced
      ?? reduceLivingWorld(c.livingWorld, c.manifest, this.current.replay, this.storyNow() ?? this.current.replay.state.clock.lo);
    return {
      pulses: reduced.pulses,
      archivedPulses: reduced.archivedPulses,
      dismissedIds: new Set(c.livingWorld?.prefs?.dismissedIds || []),
      mode,
      nsfwMode,
    };
  }

  /** Toggle watching/following a pulse (0 LLM calls, never calls reconcile). */
  async toggleWatchPulse(pulseId: string): Promise<void> {
    const c = this.campaign();
    if (!c || !pulseId) return;
    const lw = this.ensureLivingWorldState(c);
    const idx = lw.prefs.followedIds.indexOf(pulseId);
    if (idx >= 0) lw.prefs.followedIds.splice(idx, 1);
    else lw.prefs.followedIds.push(pulseId);
    await this.host.save();
    this.emit();
  }

  /** Mark one pulse or all currently player-visible (blind-mode) active pulses as read (0 LLM calls, never calls reconcile). */
  async markPulseRead(pulseId: string | 'all'): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    const lw = this.ensureLivingWorldState(c);
    if (pulseId === 'all') {
      // Strictly use blind-mode view so locked silent/unmet pulses are NEVER prematurely marked read when Spoilers is ON.
      const view = this.livingWorldView(false);
      const ids = view ? view.pulses.map((p) => p.id) : [];
      let changed = false;
      for (const id of ids) {
        if (!lw.prefs.readIds.includes(id)) {
          lw.prefs.readIds.push(id);
          changed = true;
        }
      }
      if (!changed) return;
    } else {
      if (!pulseId || lw.prefs.readIds.includes(pulseId)) return;
      lw.prefs.readIds.push(pulseId);
    }
    await this.host.save();
    this.emit();
  }

  /** Dismiss a pulse from player-visible feed & GM whispers (0 LLM calls, never calls reconcile). */
  async dismissPulse(pulseId: string): Promise<void> {
    const c = this.campaign();
    if (!c || !pulseId) return;
    const lw = this.ensureLivingWorldState(c);
    if (!lw.prefs.dismissedIds.includes(pulseId)) lw.prefs.dismissedIds.push(pulseId);
    lw.prefs.followedIds = lw.prefs.followedIds.filter((id) => id !== pulseId);
    await this.host.save();
    this.emit();
  }

  /** Explicit user-triggered 1-beat Living World evolution ("立即演化一拍"). 0 reconcile calls. */
  async evolveLivingWorld(): Promise<{ ok: boolean; reason?: string; addedOps?: number }> {
    const c0 = this.campaign();
    if (!c0 || !c0.enabled || !this.current) return { ok: false, reason: 'unbound' };
    if (this.host.isGroup()) return { ok: false, reason: 'group_unsupported' };
    if (this.host.isWriter && !this.host.isWriter()) return { ok: false, reason: 'read_only' };
    if (this.opActive || this.editingWorkshop || this.livingWorldBusy) return { ok: false, reason: 'busy' };
    if (this.livingWorldMode() === 'off') return { ok: false, reason: 'off' };
    if (c0.nsfwMode) return { ok: false, reason: 'nsfw_silenced' };

    return this.exclusive(async () => {
      const c = this.campaign();
      if (!c || !c.enabled || !this.current) return { ok: false, reason: 'unbound' };
      if (this.opActive || this.editingWorkshop || this.livingWorldBusy) return { ok: false, reason: 'busy' };
      if (this.livingWorldMode() === 'off') return { ok: false, reason: 'off' };
      if (c.nsfwMode) return { ok: false, reason: 'nsfw_silenced' };

      const operationId = newId('lw');
      const abort = new AbortController();
      const startChat = this.host.chatId() || '';
      const startEpoch = this.epoch;
      const startRev = c.revision;
      this.opActive = { operationId, abort, fences: null, op: 'normal' };
      this.livingWorldBusy = true;
      this.setStatus('planning', '活世界演化中…');
      try {
        const index = this.current.index;
        const replayRes = this.current.replay;
        const pack = index.pack;
        const targetTick = this.storyNow() ?? replayRes.state.clock.lo;
        const existingReduced = reduceLivingWorld(c.livingWorld, c.manifest, replayRes, targetTick);
        const lastTick = existingReduced.lastTick ?? c.binding.startTick;
        const prof = this.playerProfile();
        const playerId = prof?.profile.playerId ?? index.playerId ?? null;
        const lastGm = [...replayRes.applied].reverse().find((x) => x.interp.role === 'gm' && !x.interp.flashback)?.interp;
        const presentIds = (lastGm?.present || []).filter((id) => index.entityExists(id));
        const acquaintances = selectActiveAcquaintances(index, prof?.profile ?? null, existingReduced, {
          presentIds,
          playerId,
          tick: targetTick,
          limit: AGENDA_ACTIVE_MAX,
        });
        const input = this.buildLivingWorldInput({
          mode: 'tick',
          index,
          pack,
          c,
          reduced: existingReduced,
          acquaintances,
          targetTick,
          lastTick,
          presentIds,
          playerId,
        });
        const timeoutMs = Math.min(this.settings.taskTimeoutMs, 60_000);
        const raw = await this.withTimeout(
          callStructured<RawLivingWorldOutput>(
            this.host.model,
            'living_world',
            PROMPTS.living_world,
            input,
            { signal: abort.signal, operationId, maxTokens: 2400, maxAttempts: 2, callTimeoutMs: timeoutMs, log: (l) => this.debugLog('task', l) },
          ),
          timeoutMs,
          abort.signal,
        );
        if (abort.signal.aborted) return { ok: false, reason: 'cancelled' };
        if (this.campaign() !== c || (this.host.chatId() || '') !== startChat || this.epoch !== startEpoch || c.revision !== startRev || !this.current) {
          return { ok: false, reason: 'stale' };
        }
        const filtered = filterLivingWorldOutput(raw, index, pack, index.state, targetTick, existingReduced, {
          sideLines: c.sideLines,
          avoidedScopes: c.avoidedScopes,
          presentIds,
          playerId,
          mode: 'tick',
          startTick: c.binding.startTick,
          lastTick: existingReduced.lastTick,
          followedIds: c.livingWorld?.prefs?.followedIds,
        });
        const anchorId = this.manualAnchorMessageId();
        const manifestEntry = anchorId ? c.manifest.find((m) => m.messageId === anchorId) : undefined;
        const anchor: LivingWorldAnchor = manifestEntry
          ? { messageId: manifestEntry.messageId, variantId: manifestEntry.variantId, contentHash: manifestEntry.contentHash }
          : { messageId: null, variantId: '', contentHash: '' };
        const basisStateHash = basisHashForAnchor(c.manifest, replayRes, anchor.messageId);
        const batch: LivingWorldBatch = {
          id: newId('lwb'),
          at: this.host.now(),
          kind: 'evolve',
          tick: targetTick,
          anchor,
          basisStateHash,
          ops: filtered.ops,
        };
        const lw = this.ensureLivingWorldState(c);
        lw.batches.push(batch);
        try {
          await this.host.save();
        } catch (saveErr) {
          lw.batches.pop();
          throw saveErr;
        }
        return { ok: true, addedOps: filtered.ops.length };
      } catch (e) {
        const err = e as EngineError;
        if (err instanceof EngineError && err.kind === 'cancelled') return { ok: false, reason: 'cancelled' };
        this.host.log('warn', 'living_world manual evolve failed: ' + (err?.message || String(e)));
        return { ok: false, reason: err?.message || 'failed' };
      } finally {
        this.livingWorldBusy = false;
        this.opActive = null;
        if (!this.campaign() || (this.host.chatId() || '') === startChat) {
          const curC = this.campaign();
          if (!curC || curC.recoveryState.status === 'ok') this.setStatus('idle', '');
          else this.emit();
        } else {
          this.emit();
        }
      }
    });
  }

  /** How many are fighting now (0: no fight), for the inspector's 战斗 entry. */
  fighting(): number {
    if (!this.campaign() || !this.current) return 0;
    const f = fightNow(this.current.replay.state);
    return f.ongoing ? Math.max(1, f.participants.length) : 0;
  }

  /** 战斗: the fight, the last rulings, everyone's states and 对抗倾向 and the setting around a focus, as the inspector's
   *  战斗 page shows them (combat/panel.ts). query: the page's search box; focus: the setting's centre (null: the page's
   *  own pick). */
  combatView(spoilers: boolean, query = '', focus: string | null = null): CombatViewData | null {
    if (!this.campaign() || !this.current) return null;
    const rulings = this.current.replay.applied.filter((a) => a.interp.combat).map((a) => ({ tick: a.interp.records.find((r) => r.kind === 'combat')?.storyTime.lo ?? a.interp.sceneEnd?.lo ?? this.current!.replay.state.clock.lo, ruling: a.interp.combat! }));
    return combatView(this.current.index, spoilers, this.playerProfile()?.profile.playerId, this.campaign()!.binding.originDate, rulings, query, focus);
  }

  /** The player's own change of 战斗 in the panel — the fight on or off (just the state from then on, no lock), a
   *  state of someone (null: taken away), someone's 对抗倾向 (null: back to what the pack or play says) — kept as a
   *  record after the current last message, like the panel's relation changes. */
  async editCombat(change: CombatChange): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c || !this.current) return;
    const rec = panelRecord(this.current.index, change, this.current.replay.state.clock.lo, this.playerProfile()?.profile.playerId ?? null);
    if (!rec) return;
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: rec.summary });
    await this.host.save();
    await this.reconcile('combat_edited');
  }

  /** 主动敌对: who holds a grudge against the player, the dangers where the player is (the places of the last scene and
   *  the player's organizations) and the dangers that came (hostility/panel.ts). */
  hostilityView(): HostilityViewData | null {
    if (!this.campaign() || !this.current) return null;
    const idx = this.current.index;
    const prof = this.playerProfile();
    const last = this.current.replay.applied.slice().reverse().find((x) => x.interp.places?.length);
    const places = (last?.interp.places || []).filter((x) => idx.entityExists(x) && idx.entityKind(x) === 'place');
    const orgs = prof ? playerOrgs(idx, prof.profile, idx.state.clock.lo).filter(isIn).map((o) => o.id) : [];
    return hostilityView(idx, this.campaign()!.binding.originDate, uniq([...places, ...orgs]));
  }

  /** 主动敌对 from the panel: take a grudge away, or add one; a record like any other. */
  async editHostility(change: HostilityChange): Promise<boolean> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c || !this.current) return false;
    const rec = hostilityPanelRecord(this.current.index, change, this.current.replay.state.clock.lo, this.playerProfile()?.profile.playerId ?? null);
    if (!rec) return false;
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: rec.summary });
    await this.host.save();
    await this.reconcile('hostility_edited');
    return true;
  }

  /** 称呼: the words in force and the ones the player took away (views.namesView). */
  namesView(): NamesViewData | null {
    if (!this.campaign() || !this.current) return null;
    return namesView(this.current.index, this.campaign()!.binding.originDate);
  }

  /** 称呼 in the panel: words that mean someone from now on (add: by their id or exact name), words that are not someone
   *  (deny), or the player's own earlier word taken back (undo: the panel's record). False: nobody by that name, or
   *  nothing to take back. */
  async editNames(change: { add: { words: string; who: string } } | { deny: { words: string; id: Id } } | { undo: string }): Promise<boolean> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c || !this.current) return false;
    const idx = this.current.index;
    if ('undo' in change) {
      const had = (c.manualRecords || []).length;
      c.manualRecords = (c.manualRecords || []).filter((m) => !(m.record.kind === 'naming' && m.record.recordId === change.undo));
      if (c.manualRecords.length === had) return false;
      c.configRevisions.push({ at: this.host.now(), summary: 'Names: the player took back their word (Canon Engine panel)' });
    } else {
      const words = ('add' in change ? change.add.words : change.deny.words).trim().slice(0, 80);
      const who = 'add' in change ? change.add.who.trim() : change.deny.id;
      // the one they mean: an id, or a name as written (not a looser match)
      const exact = idx.entityExists(who) ? [who] : uniq([...idx.pack.entities.values(), ...idx.state.runtimeEntities.values()].filter((e) => [e.name, ...(e.aliases || [])].some((n) => normalizeName(n) === normalizeName(who))).map((e) => e.id));
      if (!normalizeName(words) || exact.length !== 1 || !NAMED_KINDS.has(idx.entityKind(exact[0]))) return false;
      // the same word of the player's again is no new record (one take-back would leave the other)
      const had = idx.namesNow().find((n) => n.source === 'ui' && n.key === normalizeName(words));
      if ('add' in change && had?.id === exact[0]) return true;
      if ('deny' in change && idx.nameDenied(words, exact[0])) return true;
      const tick = this.current.replay.state.clock.lo;
      const rec: RecordDraft = {
        recordId: newId('rec'), kind: 'naming', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, evidenceKind: 'direct',
        summary: `Names: 「${words}」 ${'add' in change ? 'is' : 'is not'} ${idx.entityName(exact[0])} (Canon Engine panel)`,
        names: [{ words, id: exact[0], quote: '', source: 'ui', ...('deny' in change ? { removed: true } : {}) }],
      };
      const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
      c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
      c.configRevisions.push({ at: this.host.now(), summary: rec.summary });
    }
    await this.host.save();
    await this.reconcile('names_edited');
    return true;
  }

  /** 角色关系: every pair this game knows of, as the timeline window shows them (see views.relationsView). */
  relationsView(spoilers: boolean): RelationsViewData | null {
    if (!this.campaign() || !this.current) return null;
    return relationsView(this.current.index, spoilers, this.playerProfile()?.profile.playerId, this.campaign()!.binding.originDate);
  }

  /** The map has separate sources. The engine's existing relationsView API remains unchanged. */
  relationshipMap(scope:RelationshipScope, spoilers:boolean, includeCanonBase=false) {
    const c=this.campaign(), cur=this.current;
    if(!c || !cur || c.chatId!==this.host.chatId()) return null;
    const player=this.playerProfile()?.profile.playerId;
    const panel=scope==='story' && player ? latestPanel(this.host,cur.replay) : undefined;
    const previous:NonNullable<Interpretation['records'][number]['relations']>=[];
    // Show a lost public tie only if the exact original engine reply is still
    // selected, including the same swipe and every byte outside display blocks.
    if(scope==='story'&&this.host.originalHash)for(const {index,interp} of cur.replay.applied){
      if(interp.role!=='gm'||interp.origin!=='extraction'||interp.flashback)continue;
      const hash=this.host.originalHash(index,interp);
      if(!hash||hash===interp.contentHash)continue;
      const original=interpretationsFor(c.interpretations,baseKey({...interp,contentHash:hash})).find(x=>x.origin==='engine_commit'&&!x.flashback);
      const text=this.host.selectedReply?.(index,interp);
      if(!original||!text)continue;
      for(const r of original.records)if(r.visibility.mode==='public')for(const rel of r.relations||[]){
        if(rel.source==='play'&&!rel.removed&&!rel.ended&&rel.quote&&text.includes(rel.quote))previous.push(rel);
      }
    }
    const index = scope === 'canon' ? projectPlayerIdentity(cur.index,{packHash:c.packHash}) : cur.index;
    return relationshipMap(index,scope,spoilers,player,c.binding.originDate,panel,previous,includeCanonBase);
  }

  private computeFactionOverview(
    scope: RelationshipScope,
    spoilers: boolean,
    includeCanonBase: boolean,
    overrides?: {
      index?: WorldIndex;
      tick?: number;
      livingWorld?: ReducedLivingWorld | null;
      presentIds?: Id[];
    },
  ): FactionOverview | null {
    const c = this.campaign(), cur = this.current;
    if (!c || !cur || c.chatId !== this.host.chatId()) return null;
    const prof = this.playerProfile();
    const player = prof?.profile.playerId ?? cur.index.playerId ?? undefined;
    const playerName = prof?.profile.personaName || undefined;
    const panel = scope === 'story' && player ? latestPanel(this.host, cur.replay) : undefined;
    const previous: NonNullable<Interpretation['records'][number]['relations']> = [];
    if (scope === 'story' && this.host.originalHash) for (const { index: msgIdx, interp } of cur.replay.applied) {
      if (interp.role !== 'gm' || interp.origin !== 'extraction' || interp.flashback) continue;
      const hash = this.host.originalHash(msgIdx, interp);
      if (!hash || hash === interp.contentHash) continue;
      const original = interpretationsFor(c.interpretations, baseKey({ ...interp, contentHash: hash })).find((x) => x.origin === 'engine_commit' && !x.flashback);
      const text = this.host.selectedReply?.(msgIdx, interp);
      if (!original || !text) continue;
      for (const r of original.records) if (r.visibility.mode === 'public') for (const rel of r.relations || []) {
        if (rel.source === 'play' && !rel.removed && !rel.ended && rel.quote && text.includes(rel.quote)) previous.push(rel);
      }
    }
    const baseIndex = overrides?.index ?? cur.index;
    const index = scope === 'canon' ? projectPlayerIdentity(baseIndex, { packHash: c.packHash }) : baseIndex;
    const nowTick = overrides?.tick ?? (this.storyNow() ?? cur.replay.state.clock.lo);
    const lwMode = this.livingWorldMode();
    const nsfwMode = !!c.nsfwMode;
    const reducedLw = overrides && 'livingWorld' in overrides
      ? overrides.livingWorld
      : (lwMode !== 'off' && !nsfwMode ? reduceLivingWorld(c.livingWorld, c.manifest, cur.replay, nowTick) : null);
    const lastGm = overrides?.presentIds
      ? null
      : [...cur.replay.applied].reverse().find((x) => x.interp.role === 'gm' && !x.interp.flashback)?.interp;
    const present = overrides?.presentIds
      ? overrides.presentIds.filter((id) => index.entityExists(id))
      : (lastGm?.present || []).filter((id) => index.entityExists(id));
    const activeGuise = this.activePlayerGuise(index, player ?? null, present);
    const lang: 'zh' | 'en' = (this.settings as { uiLang?: string }).uiLang === 'en' ? 'en' : 'zh';
    const origin = c.binding.originDate || parseOriginLabel(index.pack.pack.calendar.origin_label) || null;
    return buildFactionOverview({
      index,
      tick: nowTick,
      scope,
      spoilers,
      includeCanonBase,
      player,
      playerName,
      previous,
      panel,
      livingWorld: reducedLw,
      livingWorldMode: lwMode,
      nsfwMode,
      dismissedPulseIds: c.livingWorld?.prefs?.dismissedIds,
      followedPulseIds: c.livingWorld?.prefs?.followedIds,
      lang,
      baseStateHash: cur.replay.stateHashes.at(-1),
      origin,
      playerProfile: prof?.profile ?? null,
      activeGuise,
    });
  }

  /** M21 GraphRAG community & faction overview (read-only, 12-slot LRU cached, 0 LLM calls). */
  factionOverview(scope: RelationshipScope = 'story', spoilers = false, includeCanonBase = false): FactionOverview | null {
    return this.computeFactionOverview(scope, spoilers, includeCanonBase);
  }

  /** M21 pack-only canon faction overview (no play state, 12-slot LRU cached, 0 LLM calls). */
  packFactions(packText: string, spoilers = false): FactionOverview {
    const r = validatePackText(packText);
    if (!r.ok || !r.loaded) {
      throw new EngineError('invalid_pack', r.errors[0]?.message || 'Invalid canon pack.');
    }
    const pack = r.loaded;
    const cs = Math.min(pack.coverage.start, toTick(pack.pack.initial_state.at));
    const initRec: LedgerRecord = {
      recordId: `pack-init-${pack.hash.slice(0, 12)}`,
      sequence: 1,
      branchId: 'pack',
      commitId: `pack-init-${pack.hash.slice(0, 12)}`,
      kind: 'initial_bootstrap',
      storyTime: { lo: cs, hi: cs, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: pack.pack.initial_state.facts.map((f) => ({
        op: 'set',
        entity_id: f.fact.entity_id,
        predicate: f.fact.predicate,
        value: f.fact.value,
      })),
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: `Pack baseline (${pack.pack.pack_id}@${pack.pack.pack_version})`,
      evidenceKind: 'bootstrap',
    };
    const index = new WorldIndex(pack, reduceRecords(pack, [initRec]));
    const origin = parseOriginLabel(pack.pack.calendar.origin_label) || null;
    const lang: 'zh' | 'en' = (this.settings as { uiLang?: string }).uiLang === 'en' ? 'en' : 'zh';
    return buildFactionOverview({
      index,
      tick: pack.coverage.start,
      scope: 'canon',
      spoilers,
      includeCanonBase: false,
      origin,
      lang,
    });
  }

  inspector(spoilers: boolean) {
    const c = this.campaign();
    if (!c || !this.current) return null;
    const pack = this.pack();
    const s = this.current.replay.state;
    const idx = this.current.index;
    const origin = c.binding.originDate;
    const facts = [...s.facts.keys()].map((k) => {
      const [e, p] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
      const f = factAt(s, e, p);
      const rec = f.supportRecordId ? s.recordById.get(f.supportRecordId) : undefined;
      const pd = pack.predicates.get(p);
      return f.known ? { entity: idx.entityName(e), entityId: e, type: pd?.value_type || (Array.isArray(f.value) ? 'entity_set' : typeof f.value), allowed: pd?.allowed_values || [], predicate: p, value: JSON.stringify(f.value), since: formatTick(f.validFrom!, origin), source: rec ? `${rec.kind}: ${rec.summary}` : '' } : null;
    }).filter(Boolean);
    const playerId = this.playerProfile()?.profile.playerId ?? idx.playerId;
    const hidden = (o: Occurrence & { recordId?: string }) => {
      if (spoilers) return false;
      if (o.packEventId && pack.events.get(o.packEventId)?.visibility.mode === 'secret') return true;
      if (!playerVisible(idx, o.visibility, playerId)) return true;
      const parentRec = o.recordId ? s.recordById.get(o.recordId) : undefined;
      if (parentRec && !playerVisible(idx, parentRec.visibility, playerId)) return true;
      return false;
    };
    return {
      factKinds: [...pack.predicates.values()].map((p) => ({ id: p.id, type: p.value_type, allowed: (p.allowed_values || []).map(String) })),
      title: `${pack.pack.title} (${pack.pack.pack_version})`,
      packHash: c.packHash.slice(0, 12),
      time: formatStoryTime(s.clock, origin),
      revision: c.revision,
      branchId: c.branchId,
      recovery: c.recoveryState,
      facts,
      occurrences: [...s.occurrences.values()].filter((o) => !hidden(o)).map((o) => ({ id: o.occurrenceId, title: o.title, time: formatStoryTime(o.time, origin), before: o.undated ? formatTick(o.time.hi, origin) : undefined, origin: o.origin, account: o.account })),
      deviations: [...s.dispositions].filter(([, d]) => d.disposition !== 'occurred').map(([id, d]) => ({ id, title: pack.events.get(id)?.title, disposition: d.disposition, reason: d.reason })),
      anchors: pack.hardEvents.map((id) => {
        const e = pack.events.get(id)!;
        const d = s.dispositions.get(id);
        return { id, title: e.title, when: spoilers ? e.when.label : '—', status: d ? d.disposition : (pack.timeIndex.find((t) => t.id === id)!.lo > s.clock.lo ? 'pending' : 'due'), required: spoilers ? e.required_description : '(hidden — enable spoilers)' };
      }),
      plan: spoilers ? this.activePlan() : (this.activePlan() ? { mode: this.activePlan()!.mode, steps: this.activePlan()!.steps.length } : null),
      lastTrace: this.settings.debug ? this.lastTrace : null,
      manifests: this.settings.debug ? Object.values(c.manifests).slice(-5) : [],
      notices: this.notices.slice(-10),
      integration: this.integrationView(spoilers),
    };
  }

  /** The Inspector's 叙事融入 view: the player's profile and what was read, their decisions (with the scope they
   *  apply to), the contacts that reached them, and — only with spoilers or debug — the pending suggestions. */
  integrationView(spoilers: boolean) {
    const c = this.campaign();
    if (!c?.integration || !this.current) return null;
    const s = this.current.replay.state;
    const idx = this.current.index;
    const origin = c.binding.originDate;
    const prof = this.playerProfile();
    const played = prof ? playedProfile(idx, prof.profile) : null;
    const eng = engagementView(s, idx.pack, { sideLines: c.sideLines });
    const active = new Set([...eng.scopes.values()].map((x) => x.current?.recordId).filter(Boolean));
    // a pack event/arc title can be a spoiler of canon still to come: masked unless spoilers are on (the quote of
    // the player's own words or of the reply is shown instead)
    const lab = (kind: string, label: string) => (spoilers || !['event', 'arc'].includes(kind) ? label : '•••');
    const maskTopicLabel = (topicKey: string, topicLabel: string, scopeKind: string) => (
      spoilers || (!topicKey.startsWith('event:') && !topicKey.startsWith('arc:') && !['event', 'arc'].includes(scopeKind))
        ? topicLabel
        : '•••'
    );
    const topicByRec = new Map<string, TopicStatus>();
    for (const t of eng.topics.values()) for (const h of t.history) topicByRec.set(h.recordId, t);
    const boundTopicMap = new Map(eng.bindingTopics(s.clock.lo).map((t) => [t.topicKey, t]));
    const entityDisplayNames = (ids: readonly Id[]) => uniq(ids.map((id) => idx.entityName(id)).filter(Boolean));
    const eventTitles = (ids: readonly Id[]) => uniq(ids.map((id) => idx.pack.events.get(id)?.title).filter((x): x is string => !!x));
    const NEG_STANCES = new Set(['declined', 'deferred', 'ooc_suppress', 'refused']);
    const POS_STANCES = new Set(['accepted', 'joined', 'reopened']);
    // an organization's leader and members as they stand now (pack facts), as the GM is shown them
    const members = memberships(idx, s.clock.lo);
    const zh = (this.settings as { uiLang?: string }).uiLang !== 'en';
    const orgNow = (id: Id | null) => {
      if (!id || idx.entityKind(id) !== 'organization') return '';
      const leader = factAt(s, id, 'leader', { tick: s.clock.lo });
      const ms = members.get(id) || [];
      const bits = [leader.known && typeof leader.value === 'string' ? `${zh ? '首领' : 'leader'} ${idx.entityName(leader.value)}` : '', ms.length ? `${zh ? '成员' : 'members'} ${ms.map((m) => idx.entityName(m)).join(zh ? '、' : ', ')}` : ''].filter(Boolean);
      return bits.length ? ` [${bits.join(zh ? '；' : '; ')}]` : '';
    };
    const underWay = underWayEvents(s);
    return {
      profile: prof ? {
        rev: prof.rev, name: prof.profile.personaName, chars: prof.profile.personaText.length, source: prof.profile.source, lore: prof.profile.lore || [],
        summary: prof.profile.summary, publicIdentity: prof.profile.publicIdentity,
        affiliations: playerOrgs(idx, prof.profile, s.clock.lo).map((o) => `${o.name} — ${(zh ? ORG_STANDING_ZH : ORG_STANDING_EN)[o.standing]}${o.role ? ` · ${o.role}` : ''} (${o.secrecy})${orgNow(o.id)}`),
        places: prof.profile.places.map((p) => `${nameIn(idx, p.entityId, p.name)} — ${p.use}`),
        roles: (prof.profile.roles || []).map((r) => `${r.role}${r.brings.length ? ` — ${r.brings.join(', ')}` : ''}${r.from.length ? ` (${r.from.join(', ')})` : ''}`),
        notSuited: prof.profile.notSuited || [],
        voice: prof.profile.voice || '',
        defenses: prof.profile.defenses || '',
        ...((): { nature: string[]; abilities: { name: string; gist: string; parts: string[]; secret: boolean; uses: { name: string; gist: string; parts: string[]; secret: boolean }[] }[]; kinds: string[] } => {
          const pa = READ_PLAYER(idx, prof.profile.playerId), n = pa.nature?.version;
          const PART: Record<string, string> = zh ? { principle: '原理', effect: '效果', conditions: '条件', cost: '代价', limits: '限制', counters: '克制' } : { principle: 'How', effect: 'Effect', conditions: 'Conditions', cost: 'Cost', limits: 'Limits', counters: 'Counters' };
          return {
            nature: n ? [...(['habits', 'uses', 'others', 'limits'] as const).filter((k) => n[k]).map((k) => `${{ habits: zh ? '平时' : 'Habits', uses: zh ? '使用' : 'Uses', others: zh ? '旁人' : 'Others', limits: zh ? '限制' : 'Limits' }[k]}：${n[k]}`),
              ...(n.perceives ? [`${zh ? '能得知' : 'Perceives'}：${n.perceives.kinds.join(', ')}${n.perceives.how ? `（${n.perceives.how}）` : ''}`] : [])] : [],
            // each power with its uses under it
            abilities: ((one) => pa.abilities.filter((a) => !a.of).map((a) => ({ ...one(a), uses: pa.abilities.filter((u) => u.of === a.id).map(one) })))(
              (a: (typeof pa.abilities)[number]) => ({ name: a.name, gist: a.gist, secret: !!a.visibility && a.visibility.mode !== 'public', parts: a.parts.map((x) => `${PART[x.part] || x.part}${x.visibility && x.visibility.mode !== 'public' ? (zh ? '（秘密）' : ' (secret)') : ''}：${x.text}`) })),
            kinds: pa.setting.map((l) => `${l.label} ${idx.pack.combat.nodes.get(l.node)?.name || l.node}`),
          };
        })(),
        relationships: played!.relationships.map((r) => {
          // each side of a relation with a person, the whole of it (the panel edits it all: editTie)
          const side = (who: Id | null) => { const v = r.views?.find((x) => x.who === who); return v ? { address: v.address || [], sees: v.sees } : null; };
          return {
            who: r.entityId, name: r.name, text: r.relation, ended: !!r.ended, basis: r.basis, by: r.changed?.by ?? r.basis, since: r.changed ? formatTick(r.changed.since, origin) : null, start: r.changed?.start ?? null, quote: r.changed?.quote || '', org: orgNow(r.entityId),
            person: !!r.person, they: side(r.entityId), me: side(prof.profile.playerId), together: r.together || '',
          };
        }),
        recognized: (prof.profile.recognizedBy || []).map((r) => `${r.who}${r.everywhere ? (zh ? '（到处）' : ' (everywhere)') : ''}: ${r.as}${r.places.length ? ` (${r.places.map((p) => idx.entityName(p)).join(zh ? '、' : ', ')})` : ''}`),
        knowers: played!.knowers.map((k) => ({ who: k.entityId, name: k.who, level: k.level, text: k.about, basis: k.basis, by: k.changed?.by ?? k.basis, since: k.changed ? formatTick(k.changed.since, origin) : null, start: k.changed?.start ?? null, quote: k.changed?.quote || '' })),
        notes: prof.profile.notes,
      } : null,
      personaChanged: this.personaChanged(),
      // read by an older release: what later ones read (who recognizes you 1.17.0, 角色常态 1.26.1) is missing until
      // the Persona is read again
      profileOld: !!prof && (prof.profile.recognizedBy === undefined || !prof.profile.readBy || olderRelease(prof.profile.readBy, PROFILE_READ_SINCE)),
      decisions: eng.all.map((e) => {
        const t = topicByRec.get(e.recordId) || null;
        const reopenedLater = NEG_STANCES.has(e.stance) && !!t?.current && POS_STANCES.has(t.current.stance) && t.current.seq > e.seq;
        const isCurrent = active.has(e.recordId) && !reopenedLater;
        const boundTopic = t ? boundTopicMap.get(t.topicKey) : undefined;
        const isEntryBinding = !reopenedLater && (
          (boundTopic ? (boundTopic.current?.recordId === e.recordId || isCurrent) : false)
          || (!boundTopic && isCurrent && isBinding(e))
        );
        const bindingReason: BindingReason | null = isEntryBinding
          ? (boundTopic?.bindingReason ?? e.bindingReason ?? (e.stance === 'ooc_suppress' ? 'ooc_suppress' : e.strong ? 'ui_strong' : null))
          : (e.bindingReason ?? null);
        const tKey = t?.topicKey ?? e.topicKey ?? scopeKey(e.scopeKind, e.scopeRef);
        const rawTLabel = t?.topicLabel ?? e.topicLabel ?? e.scopeLabel;
        const linkedEvents = t?.linkedEvents ?? e.linkedEvents ?? [];
        const linkedEntityIds = t?.linkedEntities ?? e.linkedEntities ?? [];
        return {
          recordId: e.recordId,
          scope: `${e.scopeKind}:${e.scopeRef}`,
          scopeKind: e.scopeKind,
          scopeRef: e.scopeRef,
          label: lab(e.scopeKind, e.scopeLabel),
          stance: e.stance,
          quote: e.quote,
          time: formatTick(e.tick, origin),
          source: e.source,
          active: isCurrent,
          strong: !!e.strong,
          binding: isEntryBinding,
          bindingReason,
          rejectionCount: t?.rejectionCount ?? (NEG_STANCES.has(e.stance) ? 1 : 0),
          topicKey: tKey,
          topicLabel: maskTopicLabel(tKey, rawTLabel, e.scopeKind),
          linkedEntities: entityDisplayNames(linkedEntityIds),
          linkedEventCount: linkedEvents.length,
          ...(spoilers ? { linkedEventTitles: eventTitles(linkedEvents) } : {}),
          until: e.until != null ? formatTick(e.until, origin) : null,
        };
      }),
      topicBlocks: eng.topicBlocks(s.clock.lo).map((b): TopicBlockView & { time: string; untilLabel: string | null; linkedEntityNames: string[]; linkedEventCount: number; linkedEventTitles?: string[] } => ({
        ...b,
        topicLabel: maskTopicLabel(b.topicKey, b.topicLabel, b.scopeKind),
        time: formatTick(b.tick, origin),
        untilLabel: b.until != null ? formatTick(b.until, origin) : null,
        linkedEntityNames: entityDisplayNames(b.linkedEntities),
        linkedEventCount: b.linkedEvents.length,
        ...(spoilers ? { linkedEventTitles: eventTitles(b.linkedEvents) } : {}),
      })),
      // contacts filed as a free storyline before 1.8.1 are grouped with the event or matter they name
      // with the player's answer to the matter (a decision, or taken up in play) for the 接受/拒绝/完成 buttons
      contacts: s.contacts.map((k) => ({ ...k, answer: contactDecision(s, k)?.stance ?? null, inPlay: answeredBy(s, k) === 'play', ...(k.scopeKind === 'storyline' ? (() => { const m = matchScope(idx.pack, s.contacts, k.scopeLabel); return m ? { scopeKind: m.scopeKind, scopeRef: m.scopeRef, scopeLabel: m.label } : {}; })() : {}) })).map((k) => {
        const blk = eng.blockedBy({
          eventId: k.scopeKind === 'event' ? k.scopeRef : undefined,
          scopeKind: k.scopeKind,
          scopeRef: k.scopeRef,
          scopeLabel: k.scopeLabel,
          actors: k.actors,
          sideJob: k.sideJob,
          job: k.job,
        }, s.clock.lo, s.contacts);
        const blkTopic = blk ? topicByRec.get(blk.recordId) : undefined;
        const blockedByBinding = !!(blkTopic && boundTopicMap.has(blkTopic.topicKey));
        return {
          recordId: k.recordId,
          scope: `${k.scopeKind}:${k.scopeRef}`,
          label: lab(k.scopeKind, k.scopeLabel),
          kind: k.contactKind,
          by: k.actors.map((a) => idx.entityName(a)),
          quote: k.quote,
          time: formatTick(k.tick, origin),
          answer: k.answer,
          inPlay: k.inPlay,
          ...(k.sideJob ? { sideJob: true, lapsed: jobLapsed(s, k, s.clock.lo) } : {}),
          ...(blockedByBinding ? { blockedByBinding: true, blockTopicKey: blkTopic!.topicKey } : {}),
        };
      }),
      unanswered: unanswered(s, s.clock.lo).map((k) => k.recordId),
      suggestions: spoilers || this.settings.debug ? liveSuggestions(c.integrationCache || null, idx, s.clock.lo, new Set(c.preferredScopes || [])).map((o) => ({ id: o.id, scope: `${o.scopeKind}:${o.scopeRef}`, current: o.current, preferred: (c.preferredScopes || []).includes(`${o.scopeKind}:${o.scopeRef}`), avoided: (c.avoidedScopes || []).includes(`${o.scopeKind}:${o.scopeRef}`), about: o.scopeLabel, kind: o.kind, by: opportunityBy(idx, o), contact: o.contact, direct: o.directImpact, sideJob: !!o.sideJob })) : null,
      dropped: this.settings.debug ? c.integrationCache?.dropped || [] : null,
    };
  }

  /** Anchor for UI manual engagement records: latest applied message still in the transcript (or null when none applied). */
  private manualAnchorMessageId(): string | null {
    const msgs = this.host.readTranscript().filter((e) => e.role !== 'system');
    if (this.current) {
      const ids = new Set(msgs.map((e) => e.messageId));
      for (let i = this.current.replay.applied.length - 1; i >= 0; i--) {
        const id = this.current.replay.applied[i].interp.messageId;
        if (ids.has(id)) return id;
      }
      return null;
    }
    return msgs.length ? msgs[msgs.length - 1].messageId : null;
  }

  /** 强烈拒绝 / 取消强烈: makes the player's current refusal of a scope binding for the reviewer, or a wish again. Kept
   *  as a UI decision after the current last message (the same stance, quote and time limit, with the flag), so it
   *  is replayed like the others and follows edits, swipes and branches. */
  async setDecisionStrong(scopeKind: import('../domain/types').ScopeKind, scopeRef: string, strong: boolean): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    const st = this.current?.replay.state;
    if (!c || !st) return;
    const pack = this.pack();
    const eng = engagementView(st, pack, { sideLines: c.sideLines });
    const cur = eng.scopes.get(scopeKey(scopeKind, scopeRef))?.current;
    if (!cur || !['declined', 'deferred', 'refused'].includes(cur.stance)) return;
    const topic = [...eng.topics.values()].find((t) => t.history.some((h) => h.recordId === cur.recordId));
    const currentlyBinding = !!(topic?.binding || cur.strong);
    if (currentlyBinding === strong && cur.strong === strong) return;
    const afterMessageId = this.manualAnchorMessageId();
    const tick = st.clock.lo;
    const nextStance = cur.stance === 'refused' ? 'declined' : cur.stance;
    const rec: RecordDraft = {
      recordId: newId('rec'), kind: 'engagement', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Player ${strong ? 'made binding' : 'made a wish again'}: ${cur.scopeLabel} (Canon Engine panel)`, evidenceKind: 'direct',
      engagement: {
        scopeKind,
        scopeRef,
        scopeLabel: cur.scopeLabel,
        stance: nextStance,
        quote: cur.quote,
        until: cur.until ?? null,
        source: 'ui',
        strong,
        ...(strong ? { bindingReason: 'ui_strong' as const } : {}),
        ...(topic?.topicKey || cur.topicKey ? { topicKey: topic?.topicKey ?? cur.topicKey } : {}),
        ...(topic?.topicLabel || cur.topicLabel ? { topicLabel: (topic?.topicLabel ?? cur.topicLabel)!.slice(0, 300) } : {}),
      },
    };
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId, record: rec, at: this.host.now() }];
    delete c.integrationCache;
    c.configRevisions.push({ at: this.host.now(), summary: `${strong ? this.tr('强烈拒绝', 'Made binding') : this.tr('取消强烈', 'No longer binding')}: ${cur.scopeLabel}` });
    await this.host.save();
    await this.reconcile('engagement_strong', { allowModel: false });
  }

  /** 接受 / 拒绝 / 完成 / 重新接受 on a contact (叙事融入 panel): the player's decision on that matter, kept as a UI
   *  decision after the current last message and replayed like one in a message (scope: that contact). */
  async answerContact(recordId: string, stance: 'accepted' | 'declined' | 'done'): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    const st = this.current?.replay.state;
    const k = st?.contacts.find((x) => x.recordId === recordId);
    if (!c || !st || !k) return;
    const label = `${k.actors.map((a) => this.current!.index.entityName(a)).join(', ') || k.scopeLabel}: “${k.quote.slice(0, 120)}”`;
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    const tick = st.clock.lo;
    const rec: RecordDraft = {
      recordId: newId('rec'), kind: 'engagement', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Player ${stance} ${label} (Canon Engine panel)`.slice(0, 400), evidenceKind: 'direct',
      engagement: { scopeKind: 'contact', scopeRef: recordId, scopeLabel: label.slice(0, 300), stance, quote: '', until: null, source: 'ui' },
    };
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: `${{ accepted: this.tr('接受', 'Accepted'), declined: this.tr('拒绝', 'Declined'), done: this.tr('完成', 'Done') }[stance]}: ${label}` });
    await this.host.save();
    await this.reconcile('engagement_contact');
  }

  /** 允许再次接触: an explicit UI decision that reopens a scope (and its canonical topic) the player declined. */
  async reopenScope(scopeKind: import('../domain/types').ScopeKind, scopeRef: string, label: string): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c) return;
    const pack = this.pack();
    // the panel may show a masked label (spoilers off): the record keeps the real one
    if (scopeKind === 'event') label = pack.events.get(scopeRef)?.title || label;
    else if (scopeKind === 'arc') label = pack.pack.arcs.find((a) => a.id === scopeRef)?.title || label;
    const st = this.current?.replay.state;
    const eng = st ? engagementView(st, pack, { sideLines: c.sideLines }) : null;
    const resolved = resolveTopicKey(
      { scopeKind, scopeRef, scopeLabel: label },
      pack,
      st?.contacts || [],
      { sideLines: c.sideLines, existingTopics: eng?.topics, entityName: (id) => this.current?.index.entityName(id) || id },
    );
    const afterMessageId = this.manualAnchorMessageId();
    const tick = st?.clock.lo ?? c.binding.startTick;
    const rec: RecordDraft = {
      recordId: newId('rec'), kind: 'engagement', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Player allowed contact again: ${label} (Canon Engine panel)`, evidenceKind: 'direct',
      engagement: {
        scopeKind,
        scopeRef,
        scopeLabel: label,
        stance: 'reopened',
        quote: '',
        until: null,
        source: 'ui',
        topicKey: resolved.topicKey,
        topicLabel: resolved.topicLabel.slice(0, 300),
      },
    };
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId, record: rec, at: this.host.now() }];
    delete c.integrationCache;
    c.configRevisions.push({ at: this.host.now(), summary: `allowed contact again: ${label}` });
    await this.host.save();
    await this.reconcile('engagement_reopened', { allowModel: false });
  }

  /** 解除话题屏蔽 / 允许重提: lifts a canonical topic-level block across all underlying scopes in 1 click. */
  async reopenTopic(topicKey: string, label?: string): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c) return;
    const key = String(topicKey || '').trim();
    if (!key) return;
    const pack = this.pack();
    const st = this.current?.replay.state;
    const eng = st ? engagementView(st, pack, { sideLines: c.sideLines }) : null;
    const topic = eng?.topics.get(key);
    let scopeKind: import('../domain/types').ScopeKind;
    let scopeRef: string;
    let scopeLabel: string;
    if (topic?.current) {
      scopeKind = topic.current.scopeKind;
      scopeRef = topic.current.scopeRef;
      scopeLabel = topic.topicLabel || topic.current.scopeLabel || label || key;
    } else if (key.startsWith('event:')) {
      scopeKind = 'event';
      scopeRef = key.slice(6);
      scopeLabel = pack.events.get(scopeRef)?.title || label || scopeRef;
    } else if (key.startsWith('arc:')) {
      scopeKind = 'arc';
      scopeRef = key.slice(4);
      scopeLabel = pack.pack.arcs.find((a) => a.id === scopeRef)?.title || label || scopeRef;
    } else if (key.startsWith('faction:')) {
      scopeKind = 'faction';
      scopeRef = key.slice(8);
      scopeLabel = this.current?.index.entityName(scopeRef) || label || scopeRef;
    } else if (key.startsWith('contact:')) {
      scopeKind = 'contact';
      scopeRef = key.slice(8);
      scopeLabel = label || scopeRef;
    } else if (key.startsWith('side:')) {
      scopeKind = 'storyline';
      scopeRef = key.slice(5);
      scopeLabel = c.sideLines?.find((l) => l.id === scopeRef)?.title || label || scopeRef;
    } else {
      scopeKind = 'storyline';
      scopeRef = key.startsWith('topic:') ? key.slice(6) : key;
      scopeLabel = label || scopeRef;
    }
    const afterMessageId = this.manualAnchorMessageId();
    const tick = st?.clock.lo ?? c.binding.startTick;
    const rec: RecordDraft = {
      recordId: newId('rec'), kind: 'engagement', storyTime: { lo: tick, hi: tick, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Player reopened topic: ${scopeLabel} (Canon Engine panel)`, evidenceKind: 'direct',
      engagement: {
        scopeKind,
        scopeRef,
        scopeLabel: scopeLabel.slice(0, 300),
        stance: 'reopened',
        quote: '',
        until: null,
        source: 'ui',
        topicKey: key,
        topicLabel: scopeLabel.slice(0, 300),
      },
    };
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId, record: rec, at: this.host.now() }];
    delete c.integrationCache;
    c.configRevisions.push({ at: this.host.now(), summary: `reopened topic: ${scopeLabel}` });
    await this.host.save();
    await this.reconcile('engagement_reopened', { allowModel: false });
  }

  /** The user's own change of a relationship or of what someone knows about the player (叙事融入 panel): kept as a
   *  record after the current last message, replayed like the ones play made (null removes it). A relationship is a
   *  relation of the world between the player character and a person (someone not known yet becomes a person of the
   *  chat); what the user gives is the whole of it — what they are to each other, each side (how they see and address
   *  the other) and how they are together — and replaces the relation there. */
  async editTie(kind: 'relation' | 'knows', who: Id | null, name: string, patch: TiePatch | null): Promise<void> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    name = String(name || '').trim();
    if (!c || !name) return;
    if (patch && kind === 'relation' && !patch.relation?.trim()) return;
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    const tick = this.current?.replay.state.clock.lo ?? c.binding.startTick;
    const idx = this.current?.index;
    const base = { recordId: newId('rec'), storyTime: { lo: tick, hi: tick, precision: 'minute' as const }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public' as const, knower_ids: [] }, evidenceKind: 'direct' as const };
    let rec: RecordDraft;
    if (kind === 'relation') {
      const me = this.playerProfile()?.profile.playerId;
      if (!me) return;
      // the name as written (not a looser match: "Old Tomas" is not Tomas)
      const exact = (x: Id) => idx!.allNames(x).some((n) => normalizeName(n) === normalizeName(name));
      let id = (who && idx?.entityKind(who) === 'person' ? who : null) || idx?.resolveEntity(name).ids.find((x) => idx.entityKind(x) === 'person' && exact(x)) || null;
      const made: import('../domain/types').RuntimeEntity[] = [];
      if (!id) {
        if (!patch) return;
        id = `rt.person.${name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'x'}.${newId('e').slice(2, 8)}`;
        made.push({ id, name, aliases: [], kind: 'person', description: patch.relation!.trim().slice(0, 600) });
      }
      rec = {
        ...base, kind: 'relation', summary: `Relationship: ${name} ${patch ? 'set' : 'removed'} (Canon Engine panel)`, ...(made.length ? { runtimeEntities: made } : {}),
        relations: [{
          people: [me, id], bond: patch ? patch.relation!.trim().slice(0, 400) : '',
          // (forms of address as a whole list: the same term once, "always" only alone — cleanViews)
          views: patch ? cleanViews([...(patch.they ? [{ who: id, ...patch.they }] : []), ...(patch.me ? [{ who: me, ...patch.me }] : [])], [me, id], undefined, false) : [],
          ...(patch?.together?.trim() ? { together: patch.together.trim().slice(0, 400) } : {}),
          ...(patch?.ended ? { ended: true } : {}), ...(patch ? {} : { removed: true }), quote: '', source: 'ui',
        }],
      };
    } else {
      const id = who || (idx ? idx.resolveEntity(name).ids.find((x) => idx.entityKind(x) !== 'place') : undefined) || null;
      rec = {
        ...base, kind: 'player_tie', summary: `Who knows: ${name} ${patch ? 'set' : 'removed'} (Canon Engine panel)`,
        tie: { who: id, name, level: patch?.level || 'identity', about: String(patch?.about || '').trim().slice(0, 400), quote: '', source: 'ui', ...(patch ? {} : { removed: true }) },
      };
    }
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: rec.summary });
    await this.host.save();
    await this.reconcile('tie_edited');
  }

  /** Manual UI/API entry to create, update, reveal, or remove a multi-identity link (`kind: 'identity_link'`, `source: 'ui'`). */
  async editIdentityLink(change: {
    a: Id;
    b: Id;
    mode?: IdentityLinkMode;
    secrecy?: IdentityLinkSecrecy;
    addKnowers?: Id[];
    removeKnowers?: Id[];
    note?: string;
    removed?: boolean;
    quote?: string;
  }): Promise<boolean> {
    if (this.opActive) throw new EngineError('incompatible_adapter', '世界织机 is working on a reply; try again when it is done.');
    const c = this.campaign();
    if (!c || !this.current) return false;
    const idx = this.current.index;
    const a = String(change.a || '').trim();
    const b = String(change.b || '').trim();
    if (!a || !b || a === b) return false;
    if (!change.removed && (!idx.entityExists(a) || !idx.entityExists(b) || idx.entityKind(a) !== 'person' || idx.entityKind(b) !== 'person')) return false;
    const [oa, ob] = a < b ? [a, b] : [b, a];
    const existing = idx.identityLinksNow().find((l) => (l.a === oa && l.b === ob) || (l.a === ob && l.b === oa));
    if (!change.removed && !existing && change.mode !== 'same_body' && change.mode !== 'linked_mind') return false;
    const addKnowers = change.addKnowers
      ? uniq(change.addKnowers.filter((k) => k && k !== oa && k !== ob && idx.entityExists(k) && idx.entityKind(k) === 'person'))
      : undefined;
    const removeKnowers = change.removeKnowers
      ? uniq(change.removeKnowers.filter((k) => k && k !== oa && k !== ob))
      : undefined;
    const item: IdentityLinkChange = {
      a: oa,
      b: ob,
      ...(change.mode ? { mode: change.mode } : {}),
      ...(change.secrecy ? { secrecy: change.secrecy } : {}),
      ...(addKnowers !== undefined ? { addKnowers } : {}),
      ...(removeKnowers !== undefined ? { removeKnowers } : {}),
      ...(change.note !== undefined ? { note: change.note.trim().slice(0, 240) } : {}),
      ...(change.removed ? { removed: true } : {}),
      quote: String(change.quote || '').slice(0, 300),
      source: 'ui',
    };
    const tick = this.current.replay.state.clock.lo;
    const last = this.host.readTranscript().filter((e) => e.role !== 'system').slice(-1)[0];
    const visMode: IdentityLinkSecrecy = item.secrecy ?? existing?.secrecy ?? 'secret';
    const visKnowers = visMode === 'public' ? [] : uniq([oa, ob, ...(addKnowers || []), ...(existing?.knowerIds || [])]);
    const rec: RecordDraft = {
      recordId: newId('rec'),
      kind: 'identity_link',
      storyTime: { lo: tick, hi: tick, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: visMode, knower_ids: visKnowers },
      summary: `Identity link: ${idx.entityName(oa)} ↔ ${idx.entityName(ob)} ${change.removed ? 'removed' : (item.mode || existing?.mode || 'updated')} (Canon Engine panel)`.slice(0, 300),
      evidenceKind: 'direct',
      identityLinks: [item],
    };
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: last ? last.messageId : null, record: rec, at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: rec.summary });
    await this.host.save();
    await this.reconcile('identity_link_edited');
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Copilot (许愿): the game is stuck over what the books say; the player asks, a model proposes a correction, and the
  // engine tries the proposal for real before the player sees it (copilot/index.ts). A proposal is shown only when the
  // game goes on with it, and it is approved or refused whole.
  //   - stopped at a message (conflict): the proposal is tried on a copy of the game (the message and everything
  //     after it read again); nothing of the game changes until the player approves.
  //   - a turn whose drafts were all sent back: the proposal is put in provisionally and the turn is run; when a
  //     reply passes, the turn waits (phase "awaiting") for the player, with the reply. Refused or failed: the
  //     provisional records are taken out again and nothing was published.
  copilot: CopilotView = { phase: 'idle' };
  private copilotTurn: { id: string; accept: boolean; decide: (x: { reply: string; waived: string[] }, signal: AbortSignal) => Promise<boolean> } | null = null;
  private copilotResolve: ((ok: boolean) => void) | null = null;
  private copilotAbort: AbortController | null = null;
  private copilotPending: { id: string; manual: ManualRecord[]; lists: Record<string, Interpretation[]>; fingerprint: string } | null = null;
  private setCopilot(v: CopilotView) { this.copilot = v; this.emit(); }

  /** Where the game is stuck in a way a correction of the books can help: stopped at a message, or a turn whose
   *  drafts were all sent back. Null otherwise (also while the engine is working). */
  stuck(): { kind: 'conflict'; index: number; entry: SourceEntry; reasons: string[] } | { kind: 'turn'; reasons: string[] } | null {
    const c = this.campaign();
    if (!c || !c.enabled || !this.current) return null;
    const issue = this.current.replay.issue;
    if (c.recoveryState.status === 'conflict' && issue) return { kind: 'conflict', index: issue.index, entry: issue.entry, reasons: uniq([c.recoveryState.reason || '', ...issue.reasons].filter(Boolean)) };
    if (c.recoveryState.status === 'error' && c.recoveryState.errorKind === 'narrative_validation_failure' && !issue) {
      const last = this.lastTrace?.outcome === 'failed' ? this.lastTrace.attempts.slice(-1)[0]?.violations || [] : [];
      return { kind: 'turn', reasons: last.length ? last : [c.recoveryState.reason || ''] };
    }
    return null;
  }

  /** The corrections in force, newest first. */
  corrections(): { id: string; statement: string; wish: string; at: number; changes: string[] }[] {
    const idx = this.current?.index;
    return (this.campaign()?.manualRecords || []).filter((m) => m.record.correction && !m.provisional).map((m) => ({
      id: m.record.correction!.id, statement: m.record.correction!.statement, wish: m.record.correction!.wish, at: m.at,
      changes: m.record.factsSetOrUnset.map((d) => `${idx?.entityExists(d.entity_id) ? idx.entityName(d.entity_id) : d.entity_id}.${d.predicate} ${d.op === 'unset' ? '—' : `= ${JSON.stringify((d as { value: unknown }).value)}`}`),
    })).reverse();
  }

  /** Take a correction out again (whole). The conversation is read again without it. */
  async undoCorrection(id: string): Promise<void> {
    const c = this.campaign();
    if (!c) return;
    if (this.opActive || this.copilot.phase === 'working' || this.copilot.phase === 'pending') throw new EngineError('busy', this.tr('世界织机正在工作，稍后再试。', '世界织机 is working; try again when it is done.'));
    const had = (c.manualRecords || []).length;
    c.manualRecords = (c.manualRecords || []).filter((m) => m.record.correction?.id !== id);
    if (c.manualRecords.length === had) return;
    c.configRevisions.push({ at: this.host.now(), summary: `correction undone: ${id}` });
    await this.host.save();
    await this.reconcile('correction_undone').catch(() => undefined);
  }

  private copilotInput(wish: string, st: NonNullable<ReturnType<CanonEngine['stuck']>>, attempts: { proposal: CopilotOut; refused: string[] }[]): object {
    const index = this.current!.index;
    const c = this.campaign()!;
    const entries = this.host.readTranscript();
    const lastUser = entries.filter((e) => e.role === 'user').slice(-1)[0];
    const text = st.kind === 'conflict' ? st.entry.text : lastUser?.text || '';
    const about = [wish, text, ...st.reasons].join('\n');
    const reg = this.registry(index, about);
    const ids = uniq(index.scanEntities(about).map((m) => m.id)).slice(0, 24);
    const tick = index.state.clock.lo;
    const state = ids.map((id) => {
      const s = index.entityState(id, { tick });
      return `${s.name} [${id}]: ${s.facts.map((f) => `${f.predicate}=${JSON.stringify(f.value)} (since ${f.since}; record: ${(f.support || '').slice(0, 160)})`).join('; ') || 'no facts'}`;
    });
    const set = new Set(ids);
    const records = this.current!.replay.ledger.filter((r) => r.factsSetOrUnset.some((d) => set.has(d.entity_id)) || (r.occurrences || []).some((o) => [...o.actors, ...o.affected].some((x) => set.has(x))))
      .slice(-40).map((r) => `#${r.sequence} ${formatTick(r.storyTime.lo, c.binding.originDate)} ${r.kind}: ${r.summary.slice(0, 220)}${r.factsSetOrUnset.length ? ` | sets: ${r.factsSetOrUnset.slice(0, 8).map((d) => `${d.entity_id}.${d.predicate}${d.op === 'unset' ? ' removed' : `=${JSON.stringify((d as { value: unknown }).value)}`}`).join(', ')}` : ''}`);
    return {
      wish,
      problem: {
        kind: st.kind === 'conflict' ? `the engine stopped at message #${st.index} (${st.entry.role === 'user' ? "the player's" : "the GM's"}): it cannot follow the history as recorded` : 'every draft of the reply to the player was sent back by the review',
        reported: st.reasons.slice(0, 8).map((x) => x.slice(0, 700)),
        ...(st.kind === 'conflict' ? { message_text: text.slice(0, 6000) } : { player_message: text.slice(0, 3000) }),
      },
      story_time_now: formatTick(tick, c.binding.originDate),
      ...reg, state, records,
      earlier_attempts: attempts.map((a) => ({ proposal: { corrections: a.proposal.corrections, accept_as_is: a.proposal.accept_as_is }, refused_because: a.refused.slice(0, 6).map((x) => x.slice(0, 500)) })),
    };
  }

  /** Ask the copilot. acceptOnly: no model, the message is taken as it stands (按原样接受). Ends with a proposal
   *  waiting for copilotDecide, or with phase "failed" and why. */
  async copilotWish(wish: string, opts: { acceptOnly?: boolean; byHand?: CopilotOut } = {}): Promise<void> {
    const c = this.campaign();
    const st0 = this.stuck();
    if (!c || !st0 || this.opActive) throw new EngineError('invalid_input', this.tr('现在没有卡住的地方可以更正。', 'Nothing is stuck that a correction could help.'));
    if (this.copilot.phase === 'working' || this.copilot.phase === 'pending') return;
    if (this.host.isWriter && !this.host.isWriter()) throw new EngineError('busy', 'Another tab is the active writer for this campaign.');
    const abort = new AbortController();
    this.copilotAbort = abort;
    const chat = this.host.chatId();
    const guide = (this.settings.copilotPrompt || '').trim() || this.tr(COPILOT_GUIDE_ZH, COPILOT_GUIDE_EN);
    const attempts: { proposal: CopilotOut; refused: string[] }[] = [];
    const rounds = opts.acceptOnly ? 0 : opts.byHand ? 1 : st0.kind === 'turn' ? 2 : 3;
    let diagnosis = '';
    let triedAccept = false;
    try {
      for (let round = 1; round <= rounds + 1; round++) {
        const st = this.stuck();
        if (this.host.chatId() !== chat) throw new EngineError('cancelled', 'the conversation changed');
        if (!st) break; // no longer stuck this way (the last try ended on something else: see the refusals)
        const lastResort = round > rounds;
        if (lastResort && opts.byHand) break; // what the player wrote is tried as written, and nothing else
        if (lastResort && triedAccept) break;
        let out: CopilotOut;
        if (lastResort) {
          // no change of facts got through: the message is taken as it stands
          out = { diagnosis, statement: '', corrections: [], accept_as_is: true };
        } else if (opts.byHand) {
          out = opts.byHand;
        } else {
          this.setCopilot({ phase: 'working', message: this.tr(`第 ${round} 次提议：询问 copilot…`, `Proposal ${round}: asking the copilot…`) });
          out = await callStructured<CopilotOut>(this.host.model, 'copilot', copilotSystem(guide), this.copilotInput(wish, st, attempts), { signal: abort.signal, operationId: 'copilot', maxTokens: 4096, log: (l) => this.debugLog('task', l) });
          diagnosis = out.diagnosis || diagnosis;
        }
        const chk = checkProposal(this.current!.index, out);
        if (chk.errors.length) { attempts.push({ proposal: out, refused: chk.errors }); continue; }
        triedAccept ||= out.accept_as_is;
        this.setCopilot({ phase: 'working', message: lastResort ? this.tr('按原样接受：引擎试跑中…', 'Taking it as it stands: the engine is trying it…') : this.tr(`第 ${round} 次提议：引擎试跑中…`, `Proposal ${round}: the engine is trying it…`) });
        const proposal: CopilotProposal = { id: newId('fix'), diagnosis: out.diagnosis || diagnosis, statement: (out.statement || '').trim(), lines: chk.lines, accept: out.accept_as_is, waived: [], round, kind: st.kind, ...(st.kind === 'conflict' ? { messageIndex: st.index } : {}) };
        const res = st.kind === 'conflict' ? await this.tryOnCopy(st, proposal, chk.deltas, wish, abort.signal) : await this.tryInTurn(proposal, chk.deltas, wish);
        if (res.ok) return;
        if (res.stop) { this.setCopilot({ phase: 'idle' }); return; }
        attempts.push({ proposal: out, refused: res.refused });
      }
      this.setCopilot({ phase: 'failed', message: this.tr('没有找到引擎能接受的更正。', 'No correction was found that the engine accepts.'), refusals: attempts.flatMap((a, i) => a.refused.slice(0, 3).map((x) => `${i + 1}. ${x.slice(0, 400)}`)) });
    } catch (e) {
      const err = e as EngineError;
      if (abort.signal.aborted || err.kind === 'cancelled') this.setCopilot({ phase: 'idle' });
      else this.setCopilot({ phase: 'failed', message: err.message, refusals: attempts.flatMap((a, i) => a.refused.slice(0, 3).map((x) => `${i + 1}. ${x.slice(0, 400)}`)) });
    } finally {
      if (this.copilotAbort === abort) this.copilotAbort = null;
    }
  }

  /** The player corrects facts by hand (the inspector's 当前事实 page): no model. The same kind of record as a copilot
   *  correction, checked the same way. Not stuck: recorded after the last message. Stuck: tried by the engine like a
   *  copilot proposal (on a copy, or by running the turn) and then waiting for approval; a change the engine cannot
   *  go on with is refused with its reasons and nothing is changed.
   *  text null: the fact is removed. Returns what became of it. */
  async correctByHand(lines: { entityId: string; predicate: string; text: string | null }[]): Promise<'recorded' | 'pending'> {
    const c = this.campaign();
    if (!c || !c.enabled || !this.current) throw new EngineError('invalid_input', this.tr('没有进行中的游戏。', 'No game is running.'));
    if (this.copilot.phase === 'working' || this.copilot.phase === 'pending' || this.opActive) throw new EngineError('busy', this.tr('世界织机正在工作，稍后再试。', '世界织机 is working; try again when it is done.'));
    if (this.host.isWriter && !this.host.isWriter()) throw new EngineError('busy', 'Another tab is the active writer for this campaign.');
    const index = this.current.index;
    const out: CopilotOut = { diagnosis: '', statement: '', accept_as_is: false, corrections: lines.map((l) => ({ entity: l.entityId, predicate: l.predicate, value: l.text === null ? null : handValue(index, l.entityId, l.predicate, l.text) })) };
    const chk = checkProposal(index, out);
    if (chk.errors.length) throw new EngineError('invalid_input', chk.errors.join('; '));
    out.statement = chk.lines.map((l) => `${l.name} · ${l.predicate}: ${l.from} → ${l.to}`).join('; ');
    const wish = this.tr('（手动修改）', '(edited by hand)');
    if (this.stuck()) {
      await this.copilotWish(wish, { byHand: out });
      const v = this.copilot;
      if (v.phase === 'pending') return 'pending';
      if (v.phase === 'failed') throw new EngineError('invalid_input', [this.tr('引擎带着这项修改仍然走不下去，没有改动任何东西：', 'The engine cannot go on with this change; nothing was changed:'), ...(v.refusals || [])].join(' '));
      if (v.message) return 'recorded'; // a turn: approved, and the reply is out
      throw new EngineError('cancelled', this.tr('已取消，没有改动。', 'Cancelled; nothing was changed.'));
    }
    const msgs = this.host.readTranscript().filter((e) => e.role !== 'system');
    const id = newId('fix');
    c.manualRecords = [...(c.manualRecords || []), { afterMessageId: msgs.length ? msgs[msgs.length - 1].messageId : null, record: correctionRecord({ id, deltas: chk.deltas, statement: out.statement, wish, tick: this.current.replay.state.clock.lo }), at: this.host.now() }];
    c.configRevisions.push({ at: this.host.now(), summary: `correction by hand ${id}: ${out.statement}`.slice(0, 300) });
    await this.reconcile('correction', { allowModel: false });
    await this.host.save();
    return 'recorded';
  }

  /** Stop asking (or refuse what is waiting). */
  copilotCancel(): void {
    this.copilotAbort?.abort();
    if (this.copilot.phase === 'pending') void this.copilotDecide(false);
    else if (this.copilot.phase !== 'working') this.setCopilot({ phase: 'idle' });
  }

  /** The correction record a proposal becomes (none for a proposal that only takes the message as it stands). */
  private copilotRecord(p: CopilotProposal, deltas: FactDelta[], wish: string, anchor: string | null, tick: number, provisional: boolean): ManualRecord[] {
    if (!deltas.length) return [];
    return [{ afterMessageId: anchor, record: correctionRecord({ id: p.id, deltas, statement: p.statement, wish, tick }), at: this.host.now(), ...(provisional ? { provisional: p.id } : {}) }];
  }

  /** Stopped at a message: the proposal on a copy of the game. The message, and whatever after it no longer stands
   *  on what it was read with, is read again (the real review, model calls included). */
  private async tryOnCopy(st: { index: number; entry: SourceEntry }, p: CopilotProposal, deltas: FactDelta[], wish: string, signal: AbortSignal): Promise<{ ok: boolean; stop?: boolean; refused: string[] }> {
    const c = this.campaign()!;
    const pack = this.pack();
    const chat = this.host.chatId();
    const entries = this.transcriptFor({});
    let anchor: string | null = null;
    for (let k = st.index - 1; k >= 0; k--) if (entries[k].role !== 'system') { anchor = entries[k].messageId; break; }
    const manual = [...(c.manualRecords || []), ...this.copilotRecord(p, deltas, wish, anchor, this.current!.replay.state.clock.lo, false)];
    const store: Record<string, unknown> = { ...c.interpretations };
    const lists: Record<string, Interpretation[]> = {};
    const put = (key: string, list: Interpretation[]) => { lists[key] = list; if (list.length) store[key] = list; else delete store[key]; };
    // the stored verdict is not what is tried: the message is read again
    const stuckKey = baseKey(st.entry);
    put(stuckKey, interpretationsFor(store, stuckKey).filter((i) => !i.conflict));
    let r: ReplayResult;
    for (let guard = 0; ; guard++) {
      r = replay({ pack, branchId: c.branchId, bootstrap: c.bootstrapRecords, manual, entries, store });
      if (!r.issue) break;
      if (r.issue.status === 'conflict' || guard > entries.length + 4) return { ok: false, refused: [`message #${r.issue.index}: ${r.issue.reasons[0] || 'cannot follow the corrected history'}`] };
      const accept = (p.accept && r.issue.index === st.index) || r.issue.candidates.some((x) => x.accepted);
      const interp = await this.interpretMessage(r.issue.entry, r.issue.index, entries, r, signal, r.issue.status === 'missing' ? null : r.issue.reasons, accept);
      if (this.host.chatId() !== chat || this.campaign() !== c) throw new EngineError('stale_response', 'the conversation changed');
      if (interp.conflict) return { ok: false, refused: [`message #${r.issue.index} still cannot follow: ${interp.conflict.reason}`] };
      put(interp.key, [...interpretationsFor(store, interp.key).filter((x) => !sameBasis(x, interp)), interp].slice(-6));
      if (r.issue.index === st.index && interp.accepted) p.waived = interp.accepted.waived.slice(0, 12);
    }
    this.copilotPending = { id: p.id, manual, lists, fingerprint: r.fingerprint };
    this.setCopilot({ phase: 'pending', proposal: p });
    return { ok: true, refused: [] };
  }

  /** A turn whose drafts were sent back: the proposal provisionally in the game, and the turn itself as the test. */
  private async tryInTurn(p: CopilotProposal, deltas: FactDelta[], wish: string): Promise<{ ok: boolean; stop?: boolean; refused: string[] }> {
    const c = this.campaign()!;
    // before the reply the turn writes: after the player's message when that is last, else before the last reply
    // (which the turn replaces or continues)
    const msgs = this.host.readTranscript().filter((e) => e.role !== 'system');
    const last = msgs[msgs.length - 1];
    const anchor = !last ? null : last.role === 'user' ? last.messageId : msgs[msgs.length - 2]?.messageId ?? null;
    const added = this.copilotRecord(p, deltas, wish, anchor, this.current!.replay.state.clock.lo, true);
    c.manualRecords = [...(c.manualRecords || []), ...added];
    let decided: boolean | null = null;
    const before = this.lastTrace;
    this.copilotTurn = {
      id: p.id, accept: p.accept,
      decide: (x, signal) => new Promise<boolean>((resolve) => {
        const done = (ok: boolean) => { if (decided !== null) return; decided = ok; this.copilotResolve = null; resolve(ok); };
        this.copilotResolve = done;
        signal.addEventListener('abort', () => done(false), { once: true });
        this.setCopilot({ phase: 'pending', proposal: { ...p, reply: x.reply, waived: x.waived.slice(0, 12) } });
      }),
    };
    try {
      await this.retry();
    } finally {
      this.copilotTurn = null;
      this.copilotResolve = null;
      // whatever was not approved goes out again
      const cc = this.campaign();
      if (cc === c && (c.manualRecords || []).some((m) => m.provisional === p.id)) {
        c.manualRecords = (c.manualRecords || []).filter((m) => m.provisional !== p.id);
        await this.reconcile('copilot_withdrawn', { allowModel: false }).catch(() => undefined);
        await this.host.save().catch(() => undefined);
      }
    }
    const trace = this.lastTrace;
    if (trace && trace !== before && trace.outcome === 'committed') {
      c.configRevisions.push({ at: this.host.now(), summary: `copilot correction ${p.id}: ${p.statement || 'message taken as it stands'}`.slice(0, 300) });
      this.setCopilot({ phase: 'idle', message: this.tr('已批准：更正已记入，回复已发出。', 'Approved: the correction is recorded and the reply is out.') });
      return { ok: true, refused: [] };
    }
    if (decided === false) return { ok: false, stop: true, refused: [] };
    if (decided === true) {
      // approved, and then the reply could not be published: the correction is in, the turn is run again by Retry
      this.setCopilot({ phase: 'failed', message: this.tr(`已批准，更正已记入，但回复没能发出（${trace?.error || ''}）。请点「重试」。`, `Approved and recorded, but the reply could not be published (${trace?.error || ''}). Use Retry.`), refusals: [] });
      return { ok: true, refused: [] };
    }
    const refused = trace && trace !== before ? (trace.attempts.slice(-1)[0]?.violations.length ? trace.attempts.slice(-1)[0].violations : [trace.error || 'the turn failed']) : ['the turn did not run'];
    if (trace && trace !== before && (trace.outcome === 'cancelled' || trace.outcome === 'stale')) return { ok: false, stop: true, refused };
    return { ok: false, refused };
  }

  /** The player's answer to the proposal that is waiting. */
  async copilotDecide(approve: boolean): Promise<void> {
    if (this.copilot.phase !== 'pending') return;
    if (this.copilotResolve) { this.copilotResolve(approve); return; } // a turn is waiting: it goes on (or stops) from here
    const pend = this.copilotPending;
    const c = this.campaign();
    this.copilotPending = null;
    if (!approve || !pend || !c) { this.setCopilot({ phase: 'idle' }); return; }
    const p = this.copilot.proposal!;
    const now = fingerprintPrefix(this.transcriptFor({})).slice(-1)[0] || 'root';
    if (now !== pend.fingerprint) { this.setCopilot({ phase: 'failed', message: this.tr('对话在等待期间被改动了，这份更正已作废；请重新许愿。', 'The conversation changed while this waited; the correction no longer applies. Ask again.'), refusals: [] }); return; }
    c.manualRecords = pend.manual;
    for (const k in pend.lists) { if (pend.lists[k].length) c.interpretations[k] = pend.lists[k]; else delete c.interpretations[k]; }
    c.configRevisions.push({ at: this.host.now(), summary: `copilot correction ${p.id}: ${p.statement || 'message taken as it stands'}`.slice(0, 300) });
    const r = await this.reconcile('copilot', { allowModel: false }).catch(() => null);
    await this.host.save().catch(() => undefined);
    if (r && !r.issue) this.setCopilot({ phase: 'idle', message: this.tr('已批准：更正已记入，可以继续了。', 'Approved: the correction is recorded; play can go on.') });
    else this.setCopilot({ phase: 'failed', message: this.tr('更正已记入，但引擎仍停在一条消息上；请查看状态栏的详情。', 'The correction is recorded, but the engine still stops at a message; see Details in the status bar.'), refusals: r?.issue ? r.issue.reasons.slice(0, 3) : [] });
  }
}

/** One proposal of the copilot, tried by the engine and waiting for the player (approved or refused whole). */
export interface CopilotProposal {
  id: string; diagnosis: string; statement: string; lines: CorrectionLine[];
  /** The message (or this turn's reply) is taken as it stands; waived: what the review held against it. */
  accept: boolean; waived: string[];
  round: number; kind: 'conflict' | 'turn'; messageIndex?: number;
  /** kind turn: the reply that passed with the correction and is published on approval. */
  reply?: string;
}
export interface CopilotView { phase: 'idle' | 'working' | 'pending' | 'failed'; message?: string; proposal?: CopilotProposal; refusals?: string[] }

/** What the 叙事融入 panel saves: a relationship whole (relation: what they are to each other; they / me: the other's
 *  side and the player character's), or what someone knows about the player (level, about). */
export interface TiePatch {
  relation?: string; ended?: boolean; together?: string;
  they?: { address: AddressForm[]; sees: string }; me?: { address: AddressForm[]; sees: string };
  level?: 'exists' | 'identity' | 'secrets'; about?: string;
}

export interface ReviewResult {
  /** Text read by both the evaluator and the deterministic checks. */
  text: string;
  gate: GateResult;
  evaluation: EvalOutput;
  retrieval: Retrieval;
  manifest: CoverageManifest | null;
  facts: string;
  packetText: string;
  claims: ClaimInput[];
  refs: RefInput[];
  /** 称呼 the reading of the reply found (the gate writes them with it). */
  names: NameBinding[];
  /** Warnings from checking time_evidence against the text. */
  timeWarnings?: string[];
}


/** What the player typed for a fact, as a value of the fact's type (checkProposal judges it). */
function handValue(index: WorldIndex, entityId: string, predicate: string, text: string): FactValue {
  const cur = factAt(index.state, entityId, predicate);
  const type = index.pack.predicates.get(predicate)?.value_type || (Array.isArray(cur.value) ? 'entity_set' : typeof cur.value);
  const s = text.trim();
  if (type === 'boolean') return /^(true|是|yes|1)$/i.test(s) ? true : /^(false|否|no|0)$/i.test(s) ? false : s;
  if (type === 'number') return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s;
  if (type === 'entity_set') return s.split(/[、,，;；\n]/).map((x) => x.trim()).filter(Boolean);
  return s;
}

function replayRecords(pack: LoadedPack, recs: LedgerRecord[]): WorldState {
  return reduceRecords(pack, recs);
}

function replayFingerprint(entries: SourceEntry[]): string {
  const h = fingerprintPrefix(entries);
  return h[h.length - 1] || 'root';
}

function trimManifests(c: CampaignData) {
  const keys = Object.keys(c.manifests);
  if (keys.length > MAX_MANIFESTS) for (const k of keys.slice(0, keys.length - MAX_MANIFESTS)) delete c.manifests[k];
}

function mergeRetrieval(a: Retrieval, b: Retrieval): Retrieval {
  const occ = new Map(a.occurrences);
  for (const [k, v] of b.occurrences) occ.set(k, new Set([...(occ.get(k) || []), ...v]));
  const ent = new Map(a.entities);
  for (const [k, v] of b.entities) ent.set(k, new Set([...(ent.get(k) || []), ...v]));
  return { entries: [...a.entries, ...b.entries], occurrences: occ, entities: ent, canonEvents: new Set([...a.canonEvents, ...b.canonEvents]), claims: [...a.claims, ...b.claims], ambiguous: uniq([...a.ambiguous, ...b.ambiguous]) };
}

export function joinContinuation(prefix: string, cont: string): string {
  const c = cont.replace(/^\s+/, '');
  if (!c) return prefix;
  if (c.startsWith(prefix.trim())) return c; // model repeated the whole message
  const sep = /[\s\n]$/.test(prefix) || /^[,.;:!?，。；：！？、]/.test(c) ? '' : ' ';
  return prefix + sep + c;
}

export function labelForError(kind: string): string {
  const m: Record<string, string> = {
    invalid_pack: 'Invalid pack', pack_missing: 'Pack missing', pack_outdated: 'Pack in an older format', unresolved_start_time: 'Unresolved starting time', conflicting_transcript: 'Conflicting retained transcript', provider_failure: 'Provider failure',
    invalid_model_json: 'Invalid model JSON', narrative_validation_failure: 'Narrative validation failure', stale_response: 'Stale response', incompatible_adapter: 'Incompatible adapter',
    stale_memory: 'Stale memory', persistence_failure: 'Persistence failure', capacity: 'Context capacity', cancelled: 'Cancelled', configuration_conflict: 'Configuration conflict', busy: 'Busy', invalid_input: 'Message sent back',
  };
  return m[kind] || kind;
}

export { toTick, valuesEqual };

/** What happens in a canon event, for a reviewer to check a reply by: its trigger, course and result (the background
 *  and motives come first in the summary, and cut short they crowded out the course: live, an invasion that knocks out
 *  the city's guards was cut before the guards, and a reply showing them fall was rejected three times). */
function whatHappens(ev: { summary: string; sections?: EventSummary | null }, language: string): string {
  const s = ev.sections ? renderSummary({ trigger: ev.sections.trigger, course: ev.sections.course, result: ev.sections.result }, /^zh/i.test(language)) : ev.summary;
  return s.length > 420 ? s.slice(0, 419) + '…' : s;
}
