// Canon Engine core: the engine without any host. A host (src/hosts/sillytavern; any other program) implements
// HostPort and ModelPort and uses only what this file exports; scripts/check-boundary.mjs keeps it so. Built on its
// own as dist/canon-core.mjs.

// the engine and what a host gives it
export { CanonEngine, DEFAULT_SETTINGS, LOCAL_LORE_MUTE_REASON, labelForError, formatUsd, type EngineSettings, type EngineLivingWorldView, type CopilotProposal, type CopilotView } from './runtime/engine';
export { COPILOT_GUIDE_EN, COPILOT_GUIDE_ZH } from './copilot';
export type { HostPort, PanelRelation, Persona, PublishRequest, LorePort, SceneTrackerPort, SceneTrackerStatus } from './runtime/host';
export { TASK_TAG, isTransient, type ChatMsg, type DraftRequest, type ModelPort, type TaskName, type TokenUsage, type DraftInfo } from './runtime/model';
export * from './runtime/assets';
export { playerIdentityId, playerIdentitySource } from './runtime/player-identity';
export { canonicalEntityId, canonicalEntityMap, projectCanonicalEntities, buildCanonicalEntityMap, buildLegacyPackEntityMap, resolveUpdatedPlayerIdentity, type CanonicalProjectionOptions } from './runtime/canonical-entities';
export {gateLabel,unlocked,type Gate,type Scalar,type SharedValues} from './runtime/unlock';
export * from './runtime/card-bridge';
export { fixedDate, makeOrder, compactScenes } from './runtime/original-order';
export { effectiveEdges, validateStoryEdges, checkEventGuards, ORDER_RELATIONS, BLOCKING_RELATIONS, unavailableStatusReason, type EventGuardContext, type EventGuardResult } from './runtime/story-edges';
export { sideStepKey, sideLineStates, sideLineCues, sideLinesFromOptionalRows, type SideLineState, type SideLineContext, type SideLineScene } from './runtime/side-lines';
export { classifyStory, storyLabels, sameWorld, type StoryKind, type StoryClass, type StoryReality, type StoryDomain, type StoryTrackKind } from './runtime/story-class';
export type { OverviewEdit, OverviewEditPreview } from './runtime/overview-edit';
export type { AlignmentMark, AlignmentChange } from './runtime/alignment-marks';
export type { OverviewData } from './ui/overview-model';
export { ENGINE_RELEASE, type OriginalOrder, type OriginalEvent, type StoryEdgeRelation, type StoryEdge, type SideLineCategory, type SideLineStatus, type SideLineObjective, type SideLineIntersection, type SideLine, type CampaignData, type Interpretation, type OpType, type SourceEntry } from './runtime/types';
export { diagnosticReport } from './ui/diagnostic-report';
export {redactDiagnostic, type MonitorStart, type MonitorSink, type MonitorResult, type MonitorFinish} from './runtime/diagnostics';
export type { LoreEntry } from './runtime/lore';
export { textHash, type WorldAddition, type WorldOverride } from './runtime/worldset';
export { VOICE_KINDS, playerVoice } from './runtime/voice';
export { DEFAULT_NARRATIVE_PACING, NARRATIVE_PACINGS, normalizePacing, directorBlock, pacingTurnNote, type NarrativePacing } from './runtime/pacing';
export {
  LIVING_WORLD_MODES,
  DEFAULT_LIVING_WORLD_MODE,
  normalizeLivingWorldMode,
  LIVING_WORLD_AUTO_DELTA_MIN,
  DORMANT_ABSENCE_MIN,
  DORMANT_CATCHUP_MAX,
  PULSE_ACTIVE_MIN,
  PULSE_ACTIVE_MAX,
  AGENDA_ACTIVE_MAX,
  PULSE_SCHEDULE_HORIZON_DAYS,
  emptyLivingWorldPrefs,
  emptyLivingWorldState,
  mindClusterKey,
  shouldTriggerLivingWorldTick,
  dormantCatchupCacheKey,
  basisHashForAnchor,
  reduceLivingWorld,
  pruneLivingWorldForBranch,
  computePlayerAccess,
  evaluateCircleAccess,
  leaksSecretIdentity,
  isValidPublicOpen,
  projectLivingWorldView,
  selectVisibleRumorsForContext,
  selectSceneAgendasForContext,
  selectLivingWorldDockBeats,
  type LivingWorldMode,
  type PulseStage,
  type PulseVisibilityTier,
  type PulseCircleAccess,
  type PulseCircleLayer,
  type PulsePublicLayer,
  type WorldPulse,
  type PersonalAgenda,
  type LivingWorldOp,
  type LivingWorldAnchor,
  type LivingWorldBatch,
  type LivingWorldPrefs,
  type LivingWorldState,
  type LivingWorldCacheEntry,
  type LivingWorldCache,
  type ReducedLivingWorld,
  type PlayerOrgAccess,
  type PlayerAccess,
  type CircleAccessResult,
  type LivingWorldPulseView,
  type LivingWorldAgendaView,
  type LivingWorldView,
  type LivingWorldDockBeat,
  type ContextRumorItem,
  type ContextSceneAgenda,
  type LivingWorldAcquaintance,
} from './runtime/living-world';
export { WORLD_RUMORS_MAX, ACQUAINTANCE_AGENDAS_MAX, type WorldRumorNote, type AcquaintanceAgendaNote, type LivingWorldReviewBg } from './runtime/context';
export { isStrongDismissal, type TopicBlockView, type BindingReason } from './runtime/integration';
export { storyOnly } from './runtime/ooc';
export { parseLeapTime, suggestNextDock, MIN_DOCK_GAP_MIN, type DockOption, type DockOptionKind, type NextDockResult } from './runtime/leap';
export { interpretationsFor, baseKey } from './runtime/replay';
export { membershipView, visibleOrgMemberships, natureView, playerVisible, identityLinkVisible, identityLinksView, type MembershipView, type VisibleOrgMembership, type NatureViewData, type IdentityLinkViewRow } from './runtime/views';

// history packs and the world
export { validatePackText, lintPack, normalizeName, GENERIC_ALIASES, type LoadedPack, type LintIssue, type PackValidationResult } from './domain/pack';
export { packedEntityId, isGenericOrShortAlias, isUnsafePackAlias, SECRET_GUISE_RE, hasSecretGuiseCue, isAliasSecretGuised, LINKED_MIND_RE, hasLinkedMindCue, INDEPENDENT_MIND_RE, hasIndependentMindCue } from './domain/entity-id';
export { identityLinkPairKey, resolveIdentityLinks, mindClusterOf, bodyClusterOf, sameBodyPeers, sameMindPeers, knowsIdentityLink, projectIdentityLinkChanges, type ResolvedIdentityLink, type IdentityLinkEntry } from './domain/identity-links';
export { cleanAddress, mergeAddress, ADDRESS_USES } from './domain/address';
export { buildBootstrap } from './domain/schedule';
export { reduce, type WorldState } from './domain/reducer';
export { WorldIndex } from './domain/world-query';
export { aspectReader, aspectWritten, ASPECTS, type Ability, type Aspects, type AspectKey, type SettingLink, type Fighting } from './domain/aspects';
export { formatTick, fromTick, parseTickLabel, parseDateLabel, parseOriginLabel } from './domain/time';
export { newId, sha256, deepClone, EngineError, epistemicContextLabel, epistemicRecallTag, foldQuoteText, quoteIndexInText, type EpistemicMeta } from './domain/util';
export type { LedgerRecord, OccurrenceChannel, AddressForm, AddressUse, RelationView, RelationStage, PackRelation, IdentityLinkMode, IdentityLinkSecrecy, PackIdentityLink, IdentityLinkChange } from './domain/types';
export type { CanonPack, PackEvent, PackEdge, PackEntity, PackWhen } from './domain/types';
export type { EventSummary } from './domain/summary';

// the interface pieces any host can show: the timeline window, the inspector, the texts
export { GraphPanel, packGraph, currentGraph } from './ui/graph';
export { timelineData } from './ui/timeline';
export { createInspector } from './ui/inspector';
export { t, setLang, getLang } from './ui/i18n';

export * from './runtime/prompt-policy';
export * from './runtime/world-baseline';
export * from './runtime/vector-whitelist';
export {
  buildCommunityGraph,
  buildFactionOverview,
  clearFactionOverviewCache,
  buildMacroFactionBrief,
  type CommunityNamingBasis,
  type BondTendency,
  type BridgeKind,
  type LostTie,
  type CommunityLivingWorldInput,
  type CommunityOrgStat,
  type CommunityHub,
  type CommunityBridge,
  type CommunityAnchor,
  type CommunityBrief,
  type UnclusteredPerson,
  type FactionOverview,
  type CommunityGraphInput,
  type CommunityGraphData,
  type MacroFactionBriefInput,
  type MacroFactionBriefResult,
} from './runtime/community-graph';
export { scanCampaignIntegrity, migrateCampaign189, type IntegrityIssue, type IntegrityCounts, type IntegrityReport, type MigrationRule, type MigrationChange, type MigrationReport, type MigrationResult } from './runtime/migrate-189';
