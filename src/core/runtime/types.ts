// Runtime persistent types. Documented in docs/RUNTIME_SCHEMAS.md.
import type { CanonPack, FactDelta, FactValue, Id, LedgerRecord, NatureVersion, RelationView, StoryTime } from '../domain/types';

export const STORAGE_VERSION = 1;
/** Release version: shown to users, and written into campaigns and backups as the version that made them (kept equal
 *  to package.json/manifest.json by a unit test). */
export const ENGINE_RELEASE = '1.100.0';

export type RecordDraft = Omit<LedgerRecord, 'sequence' | 'branchId' | 'commitId'>;

export interface SourceEntry {
  index: number;
  messageId: string;
  variantId: string;
  contentHash: string;
  role: 'user' | 'gm' | 'system';
  name: string;
  text: string;
}

export interface Intent { quote: string; summary: string }
export interface StateClaim { entity_id: Id; predicate: Id; value: FactValue; quote: string }
export interface PlayerAction { quote: string; authorizedBy: { messageId: string; quote: string } | null; /** Kind of act (settings: what the GM may write for the player). */ category?: string | null }

export interface Banner { severity: 'major'; text: string; commitId: string; reason: string }

/** Persisted interpretation of one message variant (keyed by messageId:variantId:contentHash). */
export interface Interpretation {
  key: string;
  messageId: string;
  variantId: string;
  contentHash: string;
  role: 'user' | 'gm';
  commitId: string;
  createdAt: number; // diagnostics only (never story time)
  /** Taken as it stands by the player (copilot / 按原样接受): what the review held against it, waived. Where it
   *  disagreed with the books its version was recorded; a later re-reading takes it the same way. */
  accepted?: { waived: string[] };
  origin: 'engine_commit' | 'extraction' | 'bootstrap_import' | 'retained_reeval';
  records: RecordDraft[];
  intents: Intent[];
  /** Player message: the story time it explicitly jumps to (time_proposal with a computable time), if later than now. */
  timeJumpTo?: number;
  /** Player message: the time it leaps to ({{time_leap:…}}, see leap.ts). */
  leapTo?: number;
  /** ...as one chapter of a leap to this time ({{time_leap:<chapter end> → <final>}}). */
  leapFinal?: number;
  stateClaims: StateClaim[];
  playerActions: PlayerAction[];
  /** Message ids (with hashes) whose content this interpretation depended on. */
  dependsOn: { messageId: string; contentHash: string }[];
  sceneEnd: StoryTime | null;
  /** The latest end this reply's own text accounts for, when it reaches a time (scenetime.ts): Horae later than it is
   *  not followed. */
  timeBound?: number;
  /** 战斗分析: the ruling this reply was written from (the panel shows it). */
  combat?: import('../combat').Ruling;
  flashback: boolean;
  /** Ids of scene entities depicted (for the next turn's scene scope). */
  sceneEntities: Id[];
  /** The people physically with the player character where a reply ends (missing: not known). */
  present?: Id[];
  /** Where the player character is when a reply ends, from the most specific place out to its district or city
   *  (missing: not known). 主动敌对 takes the dangers of these places. */
  places?: Id[];
  /** Groups who know about the player (recognition groups, by name) present in the scene: for a reply, at its end;
   *  for a player message, where the scene goes (null: the message does not move the scene). */
  sceneGroups?: string[] | null;
  /** Deterministic offscreen adjudications committed with this message: eventId -> precondition basis. */
  offscreenBasis: { eventId: Id; precondition: string; mode: 'deterministic' | 'model' }[];
  banner?: Banner;
  manifestId?: string;
  warnings: string[];
  /** Out-of-character configuration requests detected in user text (never applied automatically). */
  configRequests?: string[];
  /** Hash of the prefix state this interpretation was validated against. */
  basisStateHash?: string;
  /** What the earlier messages had told about this message's entities when it was examined (entity -> the state's
   *  `told` digest; '' when nothing had). A reply stays valid only while these are the same: the same chat gives the
   *  same answer, whatever was rebuilt, failed or cancelled in between. Absent: written without it (nothing known). */
  basisScope?: Record<Id, string>;
  /** Entities the message's text names (names and aliases), beside the ones its interpretation is about. */
  named?: Id[];
  /** GM reply: the plan it was written and settled under (the offscreen events of the time it crosses were decided
   *  with this plan's steps). Examined again, it is settled with the same plan, not the one in force by then. */
  planId?: string;
  /** Set when this message cannot follow its (new) prefix: an editorial conflict, not a diegetic event. */
  conflict?: { reason: string; quote?: string };
  /** Participation opportunities declined (event ids) - mirrored in records. */
  declines?: string[];
}

export interface PlanStep {
  step_id: string;
  actors: Id[];
  targets: Id[];
  earliest: number;
  latest: number;
  prerequisites: string[];
  action: string;
  intended_effects: { entity_id: Id; predicate: Id; value: FactValue }[];
  visibility: 'public' | 'restricted' | 'secret';
  knowers: Id[];
  depends_on: string[];
  means: 'ordinary' | 'extraordinary';
  serves_anchor: Id | null;
  status: 'proposed' | 'ready' | 'enacted' | 'invalidated';
  enactedBy?: string;
}

export interface PlanRevision {
  planId: string;
  worldRevision: number;
  sourcePrefixHash: string;
  mode: 'NORMAL' | 'FORCED_CONVERGENCE';
  protectedAnchorIds: Id[];
  assumptions: { text: string; fact: { entity_id: Id; predicate: Id; value: FactValue } | null }[];
  rationale: string;
  risks: string[];
  steps: PlanStep[];
  inadequacyNote: string;
  createdAtRevision: number;
  status: 'active' | 'stale' | 'superseded';
  /** Truth values of protected anchors' original prerequisites when the plan was made. */
  preconditionSignature?: string;
  /** Hash of the player context the plan was made with (profile revision, the player's decisions, their lasting
   *  state): a plan made for an older player is replanned (P0 of narrative integration). */
  playerContextHash?: string;
}

export interface CoverageEntry {
  refId: string;
  quote: string;
  kind: string;
  assertion: string;
  resolved: { entityIds: Id[]; occurrenceIds: string[]; packEventIds: Id[] };
  disposition: 'resolved' | 'ambiguous' | 'new' | 'unresolved';
  triggers: ('causal' | 'mentioned' | 'scene')[];
  lookups: { occurrenceIds: string[]; entityIds: Id[]; canonEventIds: Id[]; unknowns: string[] };
  checked: boolean;
  verdict?: string;
}

export interface CoverageManifest {
  manifestId: string;
  sessionId: string;
  branchId: string;
  revision: number;
  sourcePrefixHash: string;
  packHash: string;
  operationId: string;
  candidateHash: string;
  sceneCheckpoint: StoryTime;
  overlayHash: string;
  entries: CoverageEntry[];
  suppliedContextHash: string;
  complete: boolean;
  gaps: string[];
  attempt: number;
}

export interface RecoveryState {
  status: 'ok' | 'conflict' | 'error' | 'unsaved' | 'stale_memory';
  messageId?: string;
  messageIndex?: number;
  reason?: string;
  quote?: string;
  errorKind?: string;
  at?: number;
  /** Full plain-text report of the failed turn (every attempt's problems, resent calls, timing). */
  details?: string;
  /** Full step log for this failure only. Older chats may have only details or a reason. */
  diagnostic?: import('./diagnostics').FailureDiagnostic;
  /** The operation that failed (Retry runs the same kind again). */
  op?: OpType;
}

export interface PendingTransaction {
  commitId: string;
  operationId: string;
  predecessorRevision: number;
  sourceFingerprint: string;
  targetHash: string;
  opType: string;
  /** Interpretation for the new GM variant (applied on recovery if a reply with its variant id is in the chat). */
  interpretation: Interpretation;
}

export interface Binding {
  startTick: number;
  originDate: { y: number; m: number; d: number } | null;
  startLabel: string;
  confirmedAt: number;
  examinedMessages: number;
  unresolved: string[];
  mode: 'new' | 'existing';
}

/** A reviewed, optional schedule for an existing save. Never an occurrence or hard anchor. */
export interface OriginalEvent {
  id:string; tick:number; title:string; summary:string; source:string; timeNote:string;
  /** Added only when a new authoring draft is accepted. Old ranks stay valid. */
  story?:import('./story-class').StoryClass;
  /** Optional, local to the author and this reference. Only facts and times are sent to the narrator. */
  causeId?:string; causeNote?:string; editNote?:string; edited?:boolean; openingDay?:number;
  /** Optional structured provenance and beat metadata. */
  refs?:{book:string;uid:string;title:string;part:number}[];
  unitHash?:string; itemKind?:string; linkedEventIds?:string[];
  referencedTimes?:{label:string;daysBefore?:number;role:'flashback_content'|'artifact_age'|'mentioned'|'deadline'}[];
  trigger?:string; course?:string; beats?:string[]; stateChanges?:string[]; actors?:string[]; locations?:string[];
  /** Optional runtime guard conditions and participant identifiers. */
  stateGuards?:import('../domain/types').Condition[];
  participants?:string[];
}
export type StoryEdgeRelation='precedes'|'requires'|'causes'|'depends_on'|'motivates'|'may_affect';
export interface StoryEdge {
  from:string; to:string; relation:StoryEdgeRelation;
  condition?:import('../domain/types').Condition;
  gate?:import('./unlock').Gate;
  note?:string; blocks?:boolean;
}
export type SideLineCategory='side'|'companion'|'festival'|'optional';
export type SideLineStatus='locked'|'available'|'active'|'paused'|'completed'|'failed'|'expired';
export interface SideLineObjective {
  id:string; originalId?:string; title:string; summary:string; optional?:boolean;
}
export interface SideLineIntersection {
  originalId:string; kind:'before'|'during'|'after'|'branches_from'|'merges_into'|'conflicts_with';
}
export interface SideLine {
  id:string; title:string; category:SideLineCategory; summary?:string; source?:string;
  participants?:string[];
  preconditions?:{ afterOriginalId?:string; condition?:import('../domain/types').Condition; gate?:import('./unlock').Gate };
  triggers?:{ names?:string[]; places?:string[]; keywords?:string[]; gate?:import('./unlock').Gate };
  objectives:SideLineObjective[];
  failConditions?:{ deadlineOriginalId?:string; condition?:import('../domain/types').Condition; gate?:import('./unlock').Gate; requireAlive?:string[] };
  intersections?:SideLineIntersection[];
}
export interface OriginalOrder {
  version:1; ids:string[]; startId:string;
  /** A fresh key when the user deliberately rewinds to a previously enacted step. */
  restart?:string;
  /** Beat IDs explicitly marked completed by the user or AI workshop (reversible). */
  manualDone?:string[];
  /** Beat IDs explicitly skipped by the user or AI workshop (not counted as completed, reversible). */
  manualSkipped?:string[];
}
export interface CampaignData {
  /** Display-only corrections. Never part of replay, story progress or model prompts. */
  alignmentMarks?:import('./alignment-marks').StoredAlignmentMark[];
  alignmentVersion?:number;
  alignmentReview?:import('./alignment-marks').StoredReview;
  originalOrder?:OriginalOrder;
  originalLine?:OriginalEvent[];
  originalOmissions?:string[];
  originalVersion?:number;
  /** A classification-only edit must not invalidate paid checks for this same text. */
  originalReviewVersion?:number;
  /** Optional independent side-lines referencing existing OriginalEvent IDs. */
  sideLines?:SideLine[];
  /** Optional strongly-typed causal/dependency edges between OriginalEvent IDs. */
  originalEdges?:StoryEdge[];

  storageVersion: number;
  engineVersion: string;
  enabled: boolean;
  sessionId: string;
  branchId: string;
  parentBranch: string | null;
  /** The original opted-in checkpoint branch. Inherited when a native copy is first loaded. */
  checkpointRoot?: string;
  assetJournal?: import('./assets').AssetBatch[];
  chatId: string;
  integrity: string | null;
  /** The pinned pack inside the chat (chats bound before 1.16.0, and hosts without a pack store). */
  packSnapshot?: CanonPack;
  /** The pinned pack kept in the host's pack store (ST: the pack library in the user's files); the chat keeps only
   *  this reference. A 15 MB pack (FGO) made every chat file and every chat backup 15 MB. */
  packRef?: PackRef;
  packHash: string;
  packVersion: string;
  binding: Binding;
  bootstrapRecords: RecordDraft[];
  revision: number;
  acceptedHead: string | null;
  transcriptFingerprint: string;
  manifest: { messageId: string; variantId: string; contentHash: string; role: string }[];
  interpretations: Record<string, Interpretation[]>;
  /** Active projection (rebuildable); kept for backup/inspection. */
  ledgerRecords: LedgerRecord[];
  planRevisions: PlanRevision[];
  activePlanId: string | null;
  manifests: Record<string, CoverageManifest>;
  pendingTransaction: PendingTransaction | null;
  recoveryState: RecoveryState;
  uiPreferences: { inspectorOpen: boolean; spoilers: boolean };
  configRevisions: { at: number; summary: string }[];
  /** Only explicitly selected per-game gameplay options. Never connection settings. */
  workshopSettings?: Partial<import('./engine').EngineSettings>;
  workshopPanel?: {promptNotes?:import('./prompt-policy').PromptPolicy['local'];affinityTags?:string;recordPanelTies?:boolean;autoRecall?:boolean};
  /** Last durable-save verification token (adapter-owned). */
  saveToken?: string;
  /** Records the player added by hand ("强制完成"), replayed after the message that was last when they were made
   *  (or at the end of the transcript if that message is gone). */
  manualRecords?: ManualRecord[];
  /** Events the player marked 关注 (wants to experience): the GM/planner give the player chances to be there when they start. */
  focusEvents?: string[];
  /** 优先: matters ("event:id", "faction:id"...) the player lets the world bring to them even while another event is
   *  under way. Allowed, never required: the GM may offer such a contact and may also leave it. */
  preferredScopes?: string[];
  /** 避免: matters the world does not bring to the player (no contact about them is offered, required ones neither;
   *  history goes on: harm with an actual cause still reaches them). The opposite of 优先. */
  avoidedScopes?: string[];
  /** NSFW 模式 (nsfw/index.ts): turned on by the player in the inspector; while on, the world does not reach out. */
  nsfwMode?: boolean;
  /** 叙事节奏 (pacing.ts): per-campaign pacing tier ('slow' | 'episodic' | 'chapter'; omitted defaults to 'episodic'). */
  pacing?: import('./pacing').NarrativePacing;
  /** 活世界引擎模式 (living-world.ts): per-campaign override ('auto' | 'manual' | 'off'; omitted defaults to account setting). */
  livingWorldMode?: import('./living-world').LivingWorldMode;
  /** 双轨活世界引擎 (living-world.ts): branch-safe reversible journal of world pulses, acquaintance agendas, and 0-cost prefs. */
  livingWorld?: import('./living-world').LivingWorldState;
  /** Derived, rebuildable cache for living-world ticks and dormant catch-ups (never history; cleared on branch fork). */
  livingWorldCache?: import('./living-world').LivingWorldCache;
  /** 整理本局事件: display-only episodes of the player's events for the timeline (never used as history). */
  eventDigest?: EventDigest;
  /** Narrative integration (the world reacts to the player) is part of this campaign: set for chats bound with
   *  1.4.0 or later. Older campaigns keep working without it. */
  integration?: { since: string };
  /** The player's profile read from their Persona, one revision per identity change; each takes effect after
   *  its anchor message (null: from the start). Its runtime entities enter history as a persona_seed record. */
  playerProfiles?: ProfileRevision[];
  /** Explicit, reversible link for this campaign's player. Never rewrites the pack or earlier interpretations. */
  playerIdentity?: { playerId: Id; sourceId: Id; packHash: string };
  /** A Persona the player chose to keep out of this game (hash): no "identity changed" prompt for it. */
  personaKeptHash?: string;
  /** Derived, rebuildable cache of the narrative-integration analysis (never history). */
  integrationCache?: IntegrationCache;
  /** 本局设定: changes the user added by hand, and the checked lorebook / pack overrides of this game. */
  worldManual?: import('./worldset').WorldChange[];
  worldSettings?: import('./worldset').WorldSettings;
  /** Whether a person knows in advance about a canon event they take part in ("eventId|personId"): a judgement about
   *  the pack's story, asked once per pair (companions' next events). */
  foreknowledge?: Record<string, { knows: boolean; how: string }>;
  /** M19 World Profile id bound to this chat (omitted or 'default' => baseCardKey). */
  worldProfileId?: string;
  /** M19 Worldbook baseline snapshot captured at bind / incremental sync for 0-cost drift & swap guard. */
  worldBaseline?: import('./world-baseline').WorldbookBaseline;
}

export type TieBasis = 'persona_stated' | 'implied' | 'play' | 'ui';
/** How play (or the user in the panel) changed a tie the Persona gave: since when, and what the Persona said. */
export interface TieChange { since: number; by: 'play' | 'ui'; start: string | null; quote: string }
export type AffiliationStatus = 'member' | 'joining' | 'former';

/** The player's 常态 (one version: the Persona describes the player at the start; a later Persona read replaces it). */
/** The player's 常态, read from the Persona like a pack person's (perceives: what their power lets them learn). */
export interface PlayerNature { habits: string; uses: string; others: string; limits: string; perceives?: NatureVersion['perceives'] }
export interface PlayerProfile {
  personaName: string;
  /** The Persona text the profile was read from (standard Persona description). */
  personaText: string;
  personaHash: string;
  /** Lorebook entries read as background with the Persona (titles; "(related)" for one hop further). */
  lore?: string[];
  /** persona_core: Persona Library's core text, its Additional Sections ignored (setting). */
  source: 'standard_persona' | 'persona_core';
  playerId: Id;
  summary: string;
  publicIdentity: string;
  /** status: what the Persona makes the player at the start of the game — a member, about to join (not yet in it), a
   *  former member. leads: the Persona makes the player its leader; memberIds: the other people the Persona puts in it.
   *  Only a member (and those people) is written into the organization's members, the leader into its leader
   *  (persona_seed); play changes it from there (the members facts). */
  affiliations: { entityId: Id; name: string; role: string; status: AffiliationStatus; secrecy: 'public' | 'restricted' | 'secret'; leads?: boolean; memberIds?: Id[] }[];
  places: { entityId: Id; name: string; use: string }[];
  resources: string[];
  goals: string[];
  /** The parts of the player's life from the Persona (occupation, organization, school, family, part-time job…):
   *  what each brings them and from whom. Missing on profiles read before 1.13.0. */
  roles?: { role: string; brings: string[]; from: string[]; style: string }[];
  /** Kinds of tasks or matters the player cannot or will not take on. */
  notSuited?: string[];
  /** How the player character comes across and talks (from the Persona). Missing on profiles read before 1.14.0. */
  voice?: string;
  /** The engine release that read the Persona (missing before 1.26.2): an older read lacks what later releases read. */
  readBy?: string;
  /** What the Persona says shields the player from other people's powers (a mind that cannot be read…). */
  defenses?: string;
  /** 本局设定: how this game's world differs from the original setting, as the Persona states it (marked lines always). */
  worldChanges?: { text: string; terms: string[]; alters?: string[]; marked: boolean }[];
  /** The player's relationships. Read from the Persona they are the start; playedProfile() gives them as play has
   *  changed them since (basis "play"/"ui" for a new one, `changed` for one play or the user changed). person: the other
   *  side is a person — then it is a relation of the world like anyone's (persona_seed starts it, relation records
   *  change it); views: each side as the Persona (or play) gives it. */
  relationships: { entityId: Id | null; name: string; relation: string; basis: TieBasis; person?: boolean; views?: RelationView[]; together?: string; ended?: boolean; changed?: TieChange }[];
  /** Who plausibly knows about the player, at which level: that an organization exists, the player's identity or
   *  role, or specific secrets (the Persona's start; as play changed it in playedProfile()). */
  knowers: { who: string; entityId: Id | null; level: 'exists' | 'identity' | 'secrets'; about: string; basis: TieBasis; places?: Id[]; changed?: TieChange }[];
  /** Who recognizes the player for their PUBLIC identity (nothing secret): the groups among whom the player is known,
   *  the organization they belong to, the places they are mostly found, or everywhere for someone famous. Missing on
   *  profiles read before 1.17.0. */
  recognizedBy?: { who: string; orgId: Id | null; places: Id[]; everywhere: boolean; as: string }[];
  uncertain: string[];
  /** What the controller dropped or changed, and why. */
  notes: string[];
}

export interface ProfileRevision { rev: number; afterMessageId: string | null; profile: PlayerProfile; createdAt: number }

export interface Opportunity {
  id: string;
  scopeKind: import('../domain/types').ScopeKind;
  scopeRef: string;
  scopeLabel: string;
  targetEventId: Id | null;
  kind: import('../domain/types').ContactInfo['contactKind'];
  directImpact: boolean;
  actors: Id[];
  /** A small matter's minor people it introduces, not yet in the world (names; they go into establishes). */
  newcomers?: string[];
  motivation: string;
  knowledge: string;
  contact: string;
  establishes: string[];
  earliest: number | null;
  latest: number | null;
  priority: number;
  focus: boolean;
  basisRefs: string[];
  /** A small job for a quiet day (no canon event for the rest of the day): offered first, changes no history. */
  sideJob?: boolean;
  /** Required: the player's own position binds them to it (their organization takes part, a duty of their role, a
   *  threat aimed at them), so the world reaches them before it begins, wherever they are; the reviewer sends back a
   *  reply that leaves it out. requiredBasis says why. */
  required?: boolean;
  requiredBasis?: string;
}

export interface IntegrationCache {
  key: string;
  at: number;
  /** Story time the analysis was made at. */
  tick: number;
  opportunities: Opportunity[];
  assessments: { target: string; classification: 'direct_impact' | 'opportunity' | 'no_connection'; reason: string }[];
  dropped: { id: string; reason: string }[];
}

export interface EventDigest { at: number; groups: DigestGroup[] }
export interface DigestGroup { id: string; title: string; summary: string; members: string[] }

export interface PackRef { packId: string; version: string; title: string; file: string }

/** provisional: a copilot proposal being tried in a turn (its id); never kept unless the player approves it. */
export interface ManualRecord { afterMessageId: string | null; afterVariantId?: string; record: RecordDraft; at: number; provisional?: string }

export interface Fences {
  cardStamp?: string;
  sessionId: string;
  branchId: string;
  revision: number;
  sourcePrefixHash: string;
  operationId: string;
  packHash: string;
  chatId: string;
  epoch: number;
}

export type OpType = 'normal' | 'regenerate' | 'swipe' | 'continue' | 'rebuild';

export type FactDeltaT = FactDelta;

export type { LivingWorldMode, LivingWorldState, LivingWorldCache } from './living-world';
