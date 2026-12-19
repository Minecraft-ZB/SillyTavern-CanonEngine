// Dual-track Living World Engine (M18):
//   Track 1: World Pulses (3-layer visibility: secret_truth / circle_scoped / public_open)
//   Track 2: Acquaintance Personal Agendas (mindCluster-keyed offscreen continuity + dormant lazy catch-up)
//
// Pure, host-independent core logic: reversible anchor-based journal replay, deterministic playerAccess,
// M15 secret-identity anti-leak scrub, public_open anti-omniscience double lock, 6-gate post-LLM filter,
// blind-safe view projection, GM context selection, and M17 dock-beat projection.
import { aspectReader } from '../domain/aspects';
import { normalizeName, type LoadedPack } from '../domain/pack';
import { factAt, type WorldState } from '../domain/reducer';
import { pendingHard } from '../domain/schedule';
import { DAY, toTick } from '../domain/time';
import type { Id } from '../domain/types';
import { hashObject, sha256, shortHash, uniq } from '../domain/util';
import type { WorldIndex } from '../domain/world-query';
import { canonicalEntityId } from './canonical-entities';
import { engagementView, isIn, orgsOf, playedProfile, playLinks, playerOrgs, scopeKey } from './integration';
import { playerIdentityId, playerIdentitySource } from './player-identity';
import type { ReplayResult } from './replay';
import { unavailableStatusReason } from './story-edges';
import type { PlayerProfile, SideLine } from './types';
import { playerVisible } from './views';

// -------------------------------------------------------------------------------------------------
// Modes, Constants & Core Types

export type LivingWorldMode = 'auto' | 'manual' | 'off';

export const LIVING_WORLD_MODES: readonly LivingWorldMode[] = ['auto', 'manual', 'off'] as const;

export const DEFAULT_LIVING_WORLD_MODE: LivingWorldMode = 'auto';

export function normalizeLivingWorldMode(v: unknown): LivingWorldMode {
  return v === 'auto' || v === 'manual' || v === 'off' ? v : DEFAULT_LIVING_WORLD_MODE;
}

/** Auto-evolution threshold: 12 story hours (or midnight day boundary, or explicit time_leap). */
export const LIVING_WORLD_AUTO_DELTA_MIN = 720;
/** Dormant acquaintance lazy catch-up absence threshold: 24 story hours. */
export const DORMANT_ABSENCE_MIN = 1440;
/** Hard cap on dormant catch-up acquaintances processed in one turn. */
export const DORMANT_CATCHUP_MAX = 2;
/** Target floor and hard ceiling for active world pulses. */
export const PULSE_ACTIVE_MIN = 3;
export const PULSE_ACTIVE_MAX = 5;
/** Hard ceiling for active acquaintance personal agendas. */
export const AGENDA_ACTIVE_MAX = 5;
/** Maximum future horizon (days) for scheduled public beats. */
export const PULSE_SCHEDULE_HORIZON_DAYS = 30;

export type PulseStage = 'brewing' | 'foreshadowed' | 'escalating' | 'resolved' | 'archived';

export interface PulseCircleAccess {
  orgIds?: Id[];
  placeIds?: Id[];
  contactIds?: Id[];
  roleKeywords?: string[];
}

export interface PulseCircleLayer {
  medium: string;
  headline: string;
  summary: string;
  access: PulseCircleAccess;
  anonymous?: boolean;
  unverified?: boolean;
}

export interface PulsePublicLayer {
  medium: string;
  publicBasis: string;
  headline: string;
  summary: string;
  scheduledTick: number | null;
  anonymous?: boolean;
  unverified?: boolean;
}

export interface WorldPulse {
  id: string;
  stage: PulseStage;
  topicLabel: string;
  entityIds: Id[];
  placeIds: Id[];
  orgIds: Id[];
  secretTruth: string;
  discoveredByPlayer?: boolean;
  discoveredAtTick?: number;
  circleScoped: PulseCircleLayer | null;
  publicOpen: PulsePublicLayer | null;
  createdTick: number;
  updatedTick: number;
  expiresTick: number | null;
}

export interface PersonalAgenda {
  clusterKey: string;
  entityId: Id;
  goal: string;
  progress: string;
  nextMove: string;
  expectedBeat: string;
  publicSummary: string | null;
  privatePlan: string;
  locationId: Id | null;
  lastTick: number;
  active: boolean;
  source: 'evolve' | 'catchup';
}

export type LivingWorldOp =
  | { kind: 'upsert_pulse'; pulse: WorldPulse }
  | { kind: 'archive_pulse'; pulseId: string; reason?: string }
  | { kind: 'discover_pulse'; pulseId: string; tick: number }
  | { kind: 'upsert_agenda'; agenda: PersonalAgenda }
  | { kind: 'retire_agenda'; clusterKey: string; reason?: string };

export interface LivingWorldAnchor {
  messageId: string | null;
  variantId: string;
  contentHash: string;
}

export interface LivingWorldBatch {
  id: string;
  at: number;
  kind: 'evolve' | 'catchup';
  tick: number;
  anchor: LivingWorldAnchor;
  basisStateHash: string;
  cacheKey?: string;
  ops: LivingWorldOp[];
}

export interface LivingWorldPrefs {
  followedIds: string[];
  readIds: string[];
  dismissedIds: string[];
}

export interface LivingWorldState {
  batches: LivingWorldBatch[];
  prefs: LivingWorldPrefs;
}

export interface LivingWorldCacheEntry {
  key: string;
  at: number;
  tick: number;
  ops: LivingWorldOp[];
  dropped?: string[];
}

export interface LivingWorldCache {
  tick?: LivingWorldCacheEntry;
  catchups?: Record<string, LivingWorldCacheEntry>;
}

export interface ReducedLivingWorld {
  pulses: WorldPulse[];
  archivedPulses: WorldPulse[];
  agendas: PersonalAgenda[];
  lastTick: number | null;
  activeBatchIds: Set<string>;
  revision: string;
}

export interface ManifestEntry {
  messageId: string;
  variantId: string;
  contentHash: string;
  role?: string;
}

/** Raw JSON output matching `schemas/runtime/living-world.schema.json`. */
export interface RawLivingWorldTime {
  day: number;
  minute: number;
}

export interface RawLivingWorldPulse {
  op: 'advance' | 'spawn' | 'resolve' | 'expire';
  id: string;
  stage: PulseStage;
  topic_label: string;
  entity_ids: string[];
  place_ids: string[];
  org_ids?: string[];
  secret_truth: string;
  circle_scoped: {
    medium: string;
    headline: string;
    summary: string;
    access: {
      org_ids?: string[];
      place_ids?: string[];
      contact_ids?: string[];
      role_keywords?: string[];
    };
    anonymous?: boolean;
    unverified?: boolean;
  } | null;
  public_open: {
    medium: string;
    public_basis: string;
    headline: string;
    summary: string;
    scheduled_time: RawLivingWorldTime | null;
    anonymous?: boolean;
    unverified?: boolean;
  } | null;
  expires_time: RawLivingWorldTime | null;
}

export interface RawLivingWorldAgenda {
  entity_id: string;
  goal: string;
  progress: string;
  next_move: string;
  expected_beat: string;
  public_summary: string | null;
  private_plan: string;
  location_id: string | null;
}

export interface RawLivingWorldOutput {
  pulses: RawLivingWorldPulse[];
  agendas: RawLivingWorldAgenda[];
}

export interface PlayerOrgAccess {
  orgId: Id;
  viaGuiseId: Id;
  role: string;
  leads: boolean;
}

export interface PlayerAccess {
  playerId: Id | null;
  baseIds: Id[];
  mindCluster: Id[];
  bodyCluster: Id[];
  activeGuiseId: Id | null;
  isPublicToActiveGuise: ReadonlyMap<Id, boolean>;
  orgIds: ReadonlyMap<Id, PlayerOrgAccess>;
  roleKeywords: ReadonlySet<string>;
  placeIds: ReadonlyMap<Id, { viaGuiseId: Id }>;
  contactIds: ReadonlyMap<Id, { viaGuiseId: Id }>;
}

export interface CircleAccessResult {
  allowed: boolean;
  reasonKind?: 'org' | 'contact' | 'place' | 'role';
  reasonLabel?: string;
  viaGuiseId?: Id;
  covertToActiveGuise?: boolean;
}

export type PulseVisibilityTier = 'public' | 'circle' | 'silent';

export interface LivingWorldPulseView {
  id: string;
  stage: PulseStage;
  topicLabel: string;
  entityIds: Id[];
  placeIds: Id[];
  orgIds: Id[];
  visibilityTier: PulseVisibilityTier;
  medium: string | null;
  headline: string;
  summary: string;
  publicBasis?: string;
  scheduledTick: number | null;
  expiresTick: number | null;
  createdTick: number;
  updatedTick: number;
  anonymous?: boolean;
  unverified?: boolean;
  accessKind?: 'public' | 'org' | 'contact' | 'place' | 'role';
  accessLabel?: string;
  viaGuiseId?: Id;
  covertToActiveGuise: boolean;
  followed: boolean;
  read: boolean;
  dismissed: boolean;
  /** Strictly omitted in blind mode unless `discoveredByPlayer === true`. */
  secretTruth?: string;
  discoveredByPlayer?: boolean;
  /** Strictly omitted in blind mode; populated only when `spoilers === true`. */
  circleScoped?: PulseCircleLayer | null;
  publicOpen?: PulsePublicLayer | null;
}

export interface LivingWorldAgendaView {
  clusterKey: string;
  entityId: Id;
  entityName: string;
  publicSummary: string | null;
  locationId: Id | null;
  locationName: string | null;
  lastTick: number;
  source: 'evolve' | 'catchup';
  /** Strictly omitted in blind mode; populated only when `spoilers === true`. */
  goal?: string;
  progress?: string;
  nextMove?: string;
  expectedBeat?: string;
  privatePlan?: string;
}

export interface LivingWorldView {
  mode: LivingWorldMode;
  revision: string;
  lastTick: number | null;
  unreadCount: number;
  pulses: LivingWorldPulseView[];
  archivedPulses: LivingWorldPulseView[];
  agendas: LivingWorldAgendaView[];
}

export interface ContextRumorItem {
  pulseId: string;
  stage: PulseStage;
  topicLabel: string;
  medium: string;
  headline: string;
  summary: string;
  followed: boolean;
  visibilityTier: 'public' | 'circle';
  accessLabel: string;
  scheduledTick: number | null;
}

export interface ContextSceneAgenda {
  clusterKey: string;
  entityId: Id;
  entityName: string;
  matchedEntityId: Id;
  goal: string;
  progress: string;
  nextMove: string;
  expectedBeat: string;
  publicSummary: string | null;
  privatePlan: string;
  locationId: Id | null;
  lastTick: number;
  source: 'evolve' | 'catchup';
}

export interface LivingWorldDockBeat {
  pulseId: string;
  scheduledTick: number;
  headline: string;
  medium: string;
  followed?: boolean;
}

export interface LivingWorldAcquaintance {
  clusterKey: string;
  repId: Id;
  name: string;
  otherIdentities: Id[];
  relation: string;
  lastSeenTick: number | null;
  absentMinutes: number | null;
  prevAgenda: PersonalAgenda | null;
}

export interface FilterLivingWorldOpts {
  sideLines?: readonly SideLine[];
  avoidedScopes?: readonly string[];
  presentIds?: readonly Id[];
  playerId?: Id | null;
  mode: 'tick' | 'catchup';
  startTick?: number;
  lastTick?: number | null;
  followedIds?: readonly string[] | ReadonlySet<string>;
}

export interface FilterLivingWorldResult {
  ops: LivingWorldOp[];
  dropped: string[];
}

export interface ProjectLivingWorldOpts {
  mode: LivingWorldMode;
  spoilers: boolean;
  prefs?: LivingWorldPrefs | null;
  playerId?: Id | null;
  includeDismissed?: boolean;
}

// -------------------------------------------------------------------------------------------------
// Internal Helpers & Regex Guards

const READ_SETTING = aspectReader(['setting']);

const ROLE_FACT_PRED_RE = /(?:role|occupation|job|title|rank|class|faction|group|circle|identity|position|career|profession|affiliation|身份|职业|职务|头衔|等级|阶层|派系|阵营|圈层)/i;
const ROLE_SPLIT_RE = /[\/|｜、,，;；·・()（）【】\[\]\s]+/;

const IDENTITY_REVEAL_RE = /真实身份|马甲|分身|同一人|同体|化身|真身|实为|\balter\s*ego\b|\breal\s+identity\b|\bsame\s+body\b|\bsame\s+person\b/i;

const SECRET_BASIS_RE = /只有当事人才知道|仅有当事人知情|无人知晓|绝对保密|秘而不宣|外人无从得知|仅内部绝密|\bnobody\s+knows\b|\btop\s*secret\s+only\b|\bonly\s+the\s+parties\s+know\b|\bstrictly\s+confidential\s+only\b/i;

const COVERT_TONE_RE = /秘密交易|暗中勾结|地下交易内幕|绝密计划|私下密谋|秘密协议|暗中密谋|地下密会|秘密密谈|黑箱密谋|\bsecretly\s+plotting\b|\bcovert\s+deal\b|\bsecret\s+deal\b|\bclandestine\s+meeting\b|\bbackroom\s+plot\b|\btop-secret\s+plan\b|\bsecret\s+conspiracy\b/i;

const PUBLIC_EXPOSURE_RE = /曝光|公开|告示|公告|通告|报纸|热帖|新闻|报案|封路|封锁|戒严|失火|火灾|爆炸|骚乱|围观|通缉|悬赏|传闻|风声|传言|流传|目击|喧哗|告发|举报|搜查|查封|\b(?:noticed|exposed|leaked|public\s+notice|bulletin|newspaper|headline|rumor|rumour|witnessed|lockdown|curfew|fire|explosion|riot|proclamation|wanted|bounty|raid)\b/i;

export const ORG_INTERNAL_DOC_RE = /内部便笺|内部通告|内部通函|内部通知|内部文件|内部通报|内部简报|内部纪要|内部备忘|内部公文|内部邮件|机密备忘|机密文件|机密简报|机密通告|密电|\b(?:internal\s+(?:memo|bulletin|notice|file|brief|circular|document|report)|confidential\s+(?:memo|brief|file|bulletin|notice)|staff\s+memo|classified\s+(?:brief|memo|file|document))\b/i;

const TOPIC_FILLER_ZH_RE = /(?:关于|有关|这个|那个|这件事|那件事|此事|话题|事情|问题|计划|委托|请求|提议|邀请|任务|事件|剧情|主线|支线|方面|相关|一下|一点|这里|那里)/g;
const TOPIC_STOP_2 = new Set(['这个', '那个', '事情', '问题', '相关', '方面', '一下', '已经', '正在', '目前', '可能', '似乎', '大家', '人们', '最近', '今天', '明天', '昨天']);
const TOPIC_STOP_EN = new Set(['the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'have', 'been', 'will', 'into', 'over', 'after', 'before', 'their', 'there', 'they', 'them', 'some', 'more', 'other', 'event', 'story', 'plan', 'topic', 'issue', 'rumor']);

const ACTIVE_STAGES: ReadonlySet<PulseStage> = new Set(['brewing', 'foreshadowed', 'escalating']);
const STAGE_PRIORITY: Record<PulseStage, number> = {
  escalating: 3,
  foreshadowed: 2,
  brewing: 1,
  resolved: 0,
  archived: 0,
};

export function emptyLivingWorldPrefs(): LivingWorldPrefs {
  return { followedIds: [], readIds: [], dismissedIds: [] };
}

export function emptyLivingWorldState(): LivingWorldState {
  return { batches: [], prefs: emptyLivingWorldPrefs() };
}

function mapEntityId(index: WorldIndex, id: Id): Id {
  return playerIdentityId(index, canonicalEntityId(index, id));
}

export function mindClusterKey(index: WorldIndex, id: Id): string {
  return uniq(index.mindClusterOf(id).map((x) => mapEntityId(index, x))).sort().join('|');
}

function bodyClusterKey(index: WorldIndex, id: Id): string {
  return uniq(index.bodyClusterOf(id).map((x) => mapEntityId(index, x))).sort().join('|');
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
    .replace(/\{\{/g, '(')
    .replace(/\}\}/g, ')')
    .replace(/\[CANON[ _]ENGINE[^\]]*\]?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function topicTokensLocal(raw: string): Set<string> {
  const out = new Set<string>();
  const cleaned = String(raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(TOPIC_FILLER_ZH_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hanRuns = cleaned.match(/[\p{Script=Han}]{2,}/gu) || [];
  for (const run of hanRuns) {
    for (let i = 0; i + 2 <= run.length; i++) {
      const bi = run.slice(i, i + 2);
      if (!TOPIC_STOP_2.has(bi)) out.add(bi);
    }
  }
  const kanaRuns = cleaned.match(/[\p{Script=Katakana}\p{Script=Hiragana}]{3,}/gu) || [];
  for (const k of kanaRuns) out.add(k);
  const words = cleaned.match(/[a-z0-9]{3,}/g) || [];
  for (const w of words) if (!TOPIC_STOP_EN.has(w)) out.add(w);
  return out;
}

function tokenOverlapCount(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n;
}

function topicSlugLocal(raw: string): string {
  const base = String(raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(TOPIC_FILLER_ZH_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base.replace(/[^a-z0-9\u3400-\u9fff\u3040-\u30ff]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'topic';
}

function entityUnavailableReason(index: WorldIndex, state: WorldState, id: Id, tick: number): string | undefined {
  for (const bodyId of index.bodyClusterOf(id)) {
    const alive = factAt(state, bodyId, 'alive', { tick });
    if (alive.known && alive.value === false) return 'dead';
  }
  const st = factAt(state, id, 'status', { tick });
  return st.known ? unavailableStatusReason(st.value) : undefined;
}

function isEntityDead(index: WorldIndex, state: WorldState, id: Id, tick: number): boolean {
  for (const bodyId of index.bodyClusterOf(id)) {
    const alive = factAt(state, bodyId, 'alive', { tick });
    if (alive.known && alive.value === false) return true;
  }
  return false;
}

function resolveEntityId(index: WorldIndex, rawId: string, kind?: string): Id | null {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return null;
  if (index.entityExists(trimmed)) {
    const mapped = mapEntityId(index, trimmed);
    return !kind || index.entityKind(mapped) === kind ? mapped : null;
  }
  const one = index.whoOne(trimmed, kind ? { kind } : {});
  return one ? mapEntityId(index, one) : null;
}

// -------------------------------------------------------------------------------------------------
// Cadence & Cache Key Helpers

export function shouldTriggerLivingWorldTick(
  mode: LivingWorldMode,
  opts: {
    nsfwMode: boolean;
    inOtherFrame: boolean;
    continuing: boolean;
    isLeap: boolean;
    targetTick: number;
    lastTick: number;
  },
): boolean {
  if (mode === 'off' || opts.nsfwMode || opts.inOtherFrame || opts.continuing) return false;
  if (mode === 'manual') return opts.isLeap;
  if (opts.isLeap) return true;
  if (opts.targetTick - opts.lastTick >= LIVING_WORLD_AUTO_DELTA_MIN) return true;
  return Math.floor(opts.targetTick / DAY) > Math.floor(opts.lastTick / DAY);
}

export function dormantCatchupCacheKey(
  clusterKey: string,
  repId: Id,
  anchor: LivingWorldAnchor,
  targetTick: number,
): string {
  return sha256(JSON.stringify({
    entityId: repId,
    mindClusterKey: clusterKey,
    afterMessageId: anchor.messageId ?? 'root',
    variantId: anchor.variantId,
    contentHash: anchor.contentHash,
    dayBucket: Math.floor(targetTick / DAY),
  }));
}

/**
 * Deterministic staggered past timestamp for a pulse within `[startTick, targetTick]`
 * (and monotonically non-decreasing with respect to `minTick`).
 * Pure SHA-256 based — no RNG, 100% reproducible across reload/re-run.
 */
export function staggeredPulseTick(
  pulseId: string,
  batchTick: number,
  op: string,
  opts: { startTick: number; lastTick: number | null; targetTick: number; minTick?: number },
): number {
  const startTick = opts.startTick;
  const hi = opts.targetTick;
  const baseLo = opts.lastTick != null && opts.lastTick < hi
    ? Math.max(startTick, opts.lastTick)
    : Math.max(startTick, hi - 360);
  const lo = Math.min(hi, Math.max(baseLo, opts.minTick ?? startTick));
  if (hi <= lo) return hi;
  const digest = sha256(`${pulseId}|${batchTick}|${op}`);
  const hashUint32 = parseInt(digest.slice(0, 8), 16) >>> 0;
  const span = hi - lo;
  return lo + (hashUint32 % (span + 1));
}

// -------------------------------------------------------------------------------------------------
// Reversible Journal Replay & Exact `basisStateHash` Alignment

/**
 * Canonical basis-state hash for an anchor message.
 * Both writers (engine commit / manual evolve) and readers (`reduceLivingWorld`) MUST use this single
 * function so `batch.basisStateHash` matches across reload, swipe, edit, delete, branch, and system messages.
 *
 * Alignment with `replay.ts:221-225`: `replay.stateHashes[i]` is the stateHash BEFORE `entries[i]` is applied.
 * When `anchorMessageId === null`, returns `replay.stateHashes[0] ?? ''`.
 * When `anchorMessageId` is in `manifest`, prefers the exact `replay.applied` entry index (immune to filtered
 * system messages) and falls back to `replay.stateHashes[manifestIdx] ?? ''`.
 */
export function basisHashForAnchor(
  manifest: readonly ManifestEntry[],
  replay: Pick<ReplayResult, 'stateHashes' | 'applied'>,
  anchorMessageId: string | null,
): string {
  if (anchorMessageId === null) return replay.stateHashes[0] ?? '';
  const idx = manifest.findIndex((m) => m.messageId === anchorMessageId);
  if (idx < 0) return '';
  const m = manifest[idx];
  const applied = replay.applied || [];
  for (let i = applied.length - 1; i >= 0; i--) {
    const a = applied[i];
    if (
      a.interp.messageId === anchorMessageId
      && a.interp.variantId === m.variantId
      && a.interp.contentHash === m.contentHash
    ) {
      return replay.stateHashes[a.index] ?? '';
    }
  }
  return replay.stateHashes[idx] ?? '';
}

/**
 * Pure deterministic reducer over `CampaignData.livingWorld` batches against the active transcript manifest
 * and replay hashes. Inactive batches (swiped, edited, deleted, or shifted upstream basisStateHash) are
 * cleanly rolled back without mutating the stored journal.
 */
export function reduceLivingWorld(
  lw: LivingWorldState | undefined,
  manifest: readonly ManifestEntry[],
  replay: Pick<ReplayResult, 'stateHashes' | 'applied'>,
  nowTick?: number,
): ReducedLivingWorld {
  const manifestMap = new Map<string, { entry: ManifestEntry; floor: number }>();
  for (let i = 0; i < manifest.length; i++) {
    manifestMap.set(manifest[i].messageId, { entry: manifest[i], floor: i });
  }

  const surviving: { batch: LivingWorldBatch; floor: number; order: number }[] = [];
  const rawBatches = lw?.batches || [];
  for (let i = 0; i < rawBatches.length; i++) {
    const batch = rawBatches[i];
    const anchor = batch.anchor;
    if (!anchor) continue;
    let floor = -1;
    if (anchor.messageId === null) {
      if (batch.basisStateHash) {
        const expected = basisHashForAnchor(manifest, replay, null);
        if (batch.basisStateHash !== expected) continue;
      }
    } else {
      const hit = manifestMap.get(anchor.messageId);
      if (!hit) continue;
      if (hit.entry.variantId !== anchor.variantId || hit.entry.contentHash !== anchor.contentHash) continue;
      if (batch.basisStateHash) {
        const expected = basisHashForAnchor(manifest, replay, anchor.messageId);
        if (batch.basisStateHash !== expected) continue;
      }
      floor = hit.floor;
    }
    surviving.push({ batch, floor, order: i });
  }

  surviving.sort((a, b) => a.floor - b.floor || a.order - b.order);

  const pulseMap = new Map<string, WorldPulse>();
  const agendaMap = new Map<string, PersonalAgenda>();
  const activeBatchIds = new Set<string>();
  let lastTick: number | null = null;

  for (const { batch } of surviving) {
    activeBatchIds.add(batch.id);
    if (batch.kind === 'evolve') {
      lastTick = lastTick === null ? batch.tick : Math.max(lastTick, batch.tick);
    }
    for (const op of batch.ops || []) {
      if (op.kind === 'upsert_pulse') {
        const prev = pulseMap.get(op.pulse.id);
        const next: WorldPulse = {
          ...op.pulse,
          entityIds: [...op.pulse.entityIds],
          placeIds: [...op.pulse.placeIds],
          orgIds: [...(op.pulse.orgIds || [])],
          circleScoped: op.pulse.circleScoped
            ? {
                ...op.pulse.circleScoped,
                access: {
                  ...(op.pulse.circleScoped.access.orgIds ? { orgIds: [...op.pulse.circleScoped.access.orgIds] } : {}),
                  ...(op.pulse.circleScoped.access.placeIds ? { placeIds: [...op.pulse.circleScoped.access.placeIds] } : {}),
                  ...(op.pulse.circleScoped.access.contactIds ? { contactIds: [...op.pulse.circleScoped.access.contactIds] } : {}),
                  ...(op.pulse.circleScoped.access.roleKeywords ? { roleKeywords: [...op.pulse.circleScoped.access.roleKeywords] } : {}),
                },
              }
            : null,
          publicOpen: op.pulse.publicOpen ? { ...op.pulse.publicOpen } : null,
          createdTick: prev ? Math.min(prev.createdTick, op.pulse.createdTick) : op.pulse.createdTick,
        };
        if (prev?.discoveredByPlayer && !next.discoveredByPlayer) {
          next.discoveredByPlayer = true;
          next.discoveredAtTick = prev.discoveredAtTick;
        }
        pulseMap.set(next.id, next);
      } else if (op.kind === 'archive_pulse') {
        const prev = pulseMap.get(op.pulseId);
        if (prev) {
          pulseMap.set(op.pulseId, {
            ...prev,
            stage: 'archived',
            updatedTick: Math.max(prev.updatedTick, batch.tick),
          });
        }
      } else if (op.kind === 'discover_pulse') {
        const prev = pulseMap.get(op.pulseId);
        if (prev) {
          pulseMap.set(op.pulseId, {
            ...prev,
            discoveredByPlayer: true,
            discoveredAtTick: prev.discoveredAtTick ?? op.tick,
          });
        }
      } else if (op.kind === 'upsert_agenda') {
        agendaMap.set(op.agenda.clusterKey, { ...op.agenda });
      } else if (op.kind === 'retire_agenda') {
        const prev = agendaMap.get(op.clusterKey);
        if (prev) {
          agendaMap.set(op.clusterKey, { ...prev, active: false });
        }
      }
    }
  }

  const followedSet = new Set(lw?.prefs?.followedIds || []);
  const activeCandidates: WorldPulse[] = [];
  const archivedPulses: WorldPulse[] = [];

  for (const p of pulseMap.values()) {
    const expired = p.expiresTick != null && nowTick != null && p.expiresTick <= nowTick;
    if (!ACTIVE_STAGES.has(p.stage)) {
      archivedPulses.push(p);
    } else if (expired) {
      archivedPulses.push({ ...p, stage: 'archived' });
    } else {
      activeCandidates.push(p);
    }
  }

  // Cap active pulses at PULSE_ACTIVE_MAX (5), evicting oldest unfollowed first.
  let pulses = activeCandidates;
  if (activeCandidates.length > PULSE_ACTIVE_MAX) {
    const evictOrder = [...activeCandidates].sort((a, b) =>
      Number(followedSet.has(a.id)) - Number(followedSet.has(b.id))
      || a.updatedTick - b.updatedTick
      || a.createdTick - b.createdTick
      || a.id.localeCompare(b.id),
    );
    const overflowCount = activeCandidates.length - PULSE_ACTIVE_MAX;
    const evictedIds = new Set(evictOrder.slice(0, overflowCount).map((p) => p.id));
    pulses = [];
    for (const p of activeCandidates) {
      if (evictedIds.has(p.id)) archivedPulses.push({ ...p, stage: 'archived' });
      else pulses.push(p);
    }
  }

  pulses.sort((a, b) => b.updatedTick - a.updatedTick || a.id.localeCompare(b.id));
  archivedPulses.sort((a, b) => b.updatedTick - a.updatedTick || a.id.localeCompare(b.id));

  const agendas = [...agendaMap.values()]
    .filter((a) => a.active)
    .sort((a, b) => b.lastTick - a.lastTick || a.clusterKey.localeCompare(b.clusterKey))
    .slice(0, AGENDA_ACTIVE_MAX);

  const revision = shortHash(hashObject({
    batches: [...activeBatchIds],
    pulses: pulses.map((p) => [p.id, p.stage, p.updatedTick, !!p.discoveredByPlayer, p.publicOpen?.scheduledTick ?? null]),
    archived: archivedPulses.map((p) => [p.id, p.stage, p.updatedTick, !!p.discoveredByPlayer]),
    agendas: agendas.map((a) => [a.clusterKey, a.entityId, a.lastTick, a.source]),
    prefs: lw?.prefs ? {
      f: [...(lw.prefs.followedIds || [])].sort(),
      r: [...(lw.prefs.readIds || [])].sort(),
      d: [...(lw.prefs.dismissedIds || [])].sort(),
    } : null,
  }));

  return { pulses, archivedPulses, agendas, lastTick, activeBatchIds, revision };
}

/** Unconditional branch pruning helper for `engine.ts` (`chatLoadedNow`). */
export function pruneLivingWorldForBranch(
  lw: LivingWorldState | undefined,
  keptMessageIds: ReadonlySet<string>,
): LivingWorldState | undefined {
  if (!lw) return undefined;
  return {
    batches: (lw.batches || []).filter(
      (b) => b.anchor.messageId === null || keptMessageIds.has(b.anchor.messageId),
    ),
    prefs: {
      followedIds: [...(lw.prefs?.followedIds || [])],
      readIds: [...(lw.prefs?.readIds || [])],
      dismissedIds: [...(lw.prefs?.dismissedIds || [])],
    },
  };
}

// -------------------------------------------------------------------------------------------------
// M15 Secret-Identity Anti-Leak Scrub & `public_open` Anti-Omniscience Double Lock

function nameTokensForEntity(index: WorldIndex, id: Id): string[] {
  const parts = (n: string) => [n, ...n.split(/[·・\s]/)].map(normalizeName).filter((k) => k.length >= 2);
  return uniq(index.allNames(id).flatMap(parts));
}

/**
 * True if `text` leaks a non-public M15 identity link that `viewerId` does not know:
 * - co-mentions distinguishing names (`len >= 2`) of both endpoints `l.a` and `l.b`, OR
 * - mentions one endpoint alongside explicit identity-reveal cues (真实身份/马甲/分身/同一人/alter ego/etc.).
 * Pass `viewerId = null` for `public_open` checks (no non-public link is exempted).
 */
export function leaksSecretIdentity(
  text: string,
  index: WorldIndex,
  viewerId?: Id | null,
): boolean {
  const raw = String(text || '');
  const norm = normalizeName(raw);
  if (!norm) return false;
  const hasRevealCue = IDENTITY_REVEAL_RE.test(raw);
  const viewer = viewerId ? mapEntityId(index, viewerId) : null;

  for (const l of index.identityLinksNow()) {
    if (l.secrecy === 'public') continue;
    if (viewer && index.knowsIdentityLink(viewer, l.a, l.b)) continue;

    const namesA = new Set(nameTokensForEntity(index, l.a));
    const namesB = new Set(nameTokensForEntity(index, l.b));
    const uniqueA = [...namesA].filter((k) => !namesB.has(k));
    const uniqueB = [...namesB].filter((k) => !namesA.has(k));

    if (uniqueA.length && uniqueB.length) {
      const hitA = uniqueA.some((k) => norm.includes(k));
      const hitB = uniqueB.some((k) => norm.includes(k));
      if (hitA && hitB) return true;
    }

    if (hasRevealCue) {
      const probeA = uniqueA.length ? uniqueA : [...namesA];
      const probeB = uniqueB.length ? uniqueB : [...namesB];
      if (probeA.some((k) => norm.includes(k)) || probeB.some((k) => norm.includes(k))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Triple-lock validation for `public_open` (Anti-Omniscience Double Lock + M15 Secret-Identity Scrub):
 * 1. Non-empty `public_basis` (`>= 2` chars) that does not itself describe secret/private-only knowledge.
 * 2. Covert-tone guard: rejects `headline + summary` containing covert/unexposed secret phrasing unless
 *    accompanied by an explicit public-manifestation or exposure cue.
 * 3. M15 secret-identity scrub (`viewerId = null`).
 */
export function isValidPublicOpen(
  pub: {
    medium: string;
    public_basis?: string;
    publicBasis?: string;
    headline: string;
    summary: string;
  } | null | undefined,
  index: WorldIndex,
): boolean {
  if (!pub) return false;
  const medium = String(pub.medium || '').trim();
  const headline = String(pub.headline || '').trim();
  const summary = String(pub.summary || '').trim();
  const basis = String(pub.public_basis ?? pub.publicBasis ?? '').trim();

  if (!medium || !headline || !summary) return false;

  // Lock 1: required public_basis
  if (basis.length < 2) return false;
  if (SECRET_BASIS_RE.test(basis)) return false;

  // Lock 2: covert-tone guard on headline + summary
  const body = `${headline} ${summary}`;
  if (COVERT_TONE_RE.test(body) && !PUBLIC_EXPOSURE_RE.test(body)) return false;

  // Lock 3: M15 secret-identity scrub
  if (leaksSecretIdentity(`${medium} ${basis} ${headline} ${summary}`, index, null)) return false;

  return true;
}

// -------------------------------------------------------------------------------------------------
// Deterministic `playerAccess` & `evaluateCircleAccess`

function preferGuise(
  existing: Id | undefined,
  candidate: Id,
  isPublic: ReadonlyMap<Id, boolean>,
  activeGuiseId: Id | null,
): Id {
  if (!existing) return candidate;
  if (candidate === activeGuiseId) return candidate;
  if (existing === activeGuiseId) return existing;
  if ((isPublic.get(candidate) ?? false) && !(isPublic.get(existing) ?? false)) return candidate;
  return existing;
}

export function computePlayerAccess(
  index: WorldIndex,
  playerId: Id | null | undefined,
  profile: PlayerProfile | null | undefined,
  activeGuise: Id | null | undefined,
  state: WorldState = index.state,
  opts?: { extraPlaces?: readonly Id[] },
): PlayerAccess {
  const tick = state.clock.lo;
  const primaryRaw = playerId ?? profile?.playerId ?? index.playerId ?? null;
  const primaryPlayerId = primaryRaw ? mapEntityId(index, primaryRaw) : null;
  const sourceId = playerIdentitySource(index);
  const baseIds = uniq([primaryPlayerId, sourceId].filter((x): x is Id => !!x));

  const bodyCluster = uniq(baseIds.flatMap((id) => index.bodyClusterOf(id)).map((x) => mapEntityId(index, x)));
  const mindCluster = uniq(baseIds.flatMap((id) => index.mindClusterOf(id)).map((x) => mapEntityId(index, x)));
  const mindSet = new Set<Id>(mindCluster);
  const bodySet = new Set<Id>(bodyCluster);

  let activeGuiseId: Id | null = primaryPlayerId;
  if (activeGuise) {
    const mappedGuise = mapEntityId(index, activeGuise);
    if (mindSet.has(mappedGuise) || bodySet.has(mappedGuise)) activeGuiseId = mappedGuise;
  }

  const isPublicToActiveGuise = new Map<Id, boolean>();
  for (const who of mindCluster) {
    const pub = !activeGuiseId || who === activeGuiseId || index.knowsIdentityLink(null, activeGuiseId, who);
    isPublicToActiveGuise.set(who, pub);
  }

  // Order mindCluster with activeGuise first, then public guises, then covert guises.
  const orderedMind = [...mindCluster].sort((a, b) => {
    if (a === activeGuiseId) return -1;
    if (b === activeGuiseId) return 1;
    return Number(isPublicToActiveGuise.get(b) ?? false) - Number(isPublicToActiveGuise.get(a) ?? false);
  });

  const played = profile ? playedProfile(index, profile) : null;
  const defaultGuise = primaryPlayerId ?? activeGuiseId ?? orderedMind[0] ?? '';

  // 1. Organizations / Factions (active memberships only — never former/left/not_joined_yet)
  const orgIds = new Map<Id, PlayerOrgAccess>();
  const recordOrg = (rawOrgId: Id, via: Id, role: string, leads: boolean) => {
    const oid = mapEntityId(index, rawOrgId);
    if (!oid) return;
    const prev = orgIds.get(oid);
    orgIds.set(oid, {
      orgId: oid,
      viaGuiseId: preferGuise(prev?.viaGuiseId, via, isPublicToActiveGuise, activeGuiseId),
      role: prev?.role || role || '',
      leads: !!(prev?.leads || leads),
    });
  };
  for (const who of orderedMind) {
    for (const oid of orgsOf(index, who, tick)) {
      const leads = factAt(state, oid, 'leader', { tick }).value === who;
      recordOrg(oid, who, '', leads);
    }
  }
  if (played && defaultGuise) {
    for (const po of playerOrgs(index, played, tick).filter(isIn)) {
      recordOrg(po.id, defaultGuise, po.role, po.leads);
    }
  }

  // 2. Role / Occupation / Circle keywords (never reads raw `.aspects` — uses aspectReader(['setting']))
  const roleKeywords = new Set<string>();
  const addRoleText = (raw: string | null | undefined) => {
    if (!raw) return;
    const whole = normalizeName(raw);
    if (whole.length >= 2 && whole.length <= 48) roleKeywords.add(whole);
    for (const part of String(raw).split(ROLE_SPLIT_RE)) {
      const np = normalizeName(part);
      if (np.length >= 2) roleKeywords.add(np);
    }
  };
  if (played) {
    addRoleText(played.publicIdentity);
    for (const r of played.roles || []) {
      addRoleText(r.role);
      for (const f of r.from || []) addRoleText(f);
      for (const b of r.brings || []) addRoleText(b);
    }
    for (const rec of played.recognizedBy || []) {
      addRoleText(rec.who);
      addRoleText(rec.as);
    }
    for (const res of played.resources || []) addRoleText(res);
  }
  for (const o of orgIds.values()) {
    addRoleText(o.role);
    if (index.entityExists(o.orgId)) addRoleText(index.entityName(o.orgId));
  }
  for (const who of orderedMind) {
    if (index.entityExists(who)) {
      const es = index.entityState(who, { tick });
      for (const f of es.facts) {
        if (!ROLE_FACT_PRED_RE.test(f.predicate)) continue;
        if (typeof f.value === 'string') addRoleText(f.value);
        else if (Array.isArray(f.value)) for (const item of f.value) addRoleText(String(item));
      }
      const { setting } = READ_SETTING(index, who);
      for (const link of setting || []) {
        addRoleText(link.label);
        if (index.entityExists(link.node)) addRoleText(index.entityName(link.node));
        else if (link.node && !/^rt\./.test(link.node)) addRoleText(link.node);
      }
    }
  }

  // 3. Visited / Known Places + containment parents
  const placeIds = new Map<Id, { viaGuiseId: Id }>();
  const addPlace = (rawPlaceId: Id, via: Id) => {
    const pid = mapEntityId(index, rawPlaceId);
    if (!pid) return;
    const prev = placeIds.get(pid);
    placeIds.set(pid, { viaGuiseId: preferGuise(prev?.viaGuiseId, via, isPublicToActiveGuise, activeGuiseId) });
    if (index.entityExists(pid)) {
      const es = index.entityState(pid, { tick });
      for (const parent of es.parents || []) {
        const parentId = mapEntityId(index, parent.parentId);
        if (!parentId) continue;
        const pPrev = placeIds.get(parentId);
        placeIds.set(parentId, { viaGuiseId: preferGuise(pPrev?.viaGuiseId, via, isPublicToActiveGuise, activeGuiseId) });
      }
    }
  };
  if (played && defaultGuise) {
    for (const p of played.places || []) addPlace(p.entityId, defaultGuise);
    for (const rec of played.recognizedBy || []) {
      for (const pid of rec.places || []) addPlace(pid, defaultGuise);
    }
    for (const k of played.knowers || []) {
      if (k.level === 'exists') continue;
      for (const pid of k.places || []) addPlace(pid, defaultGuise);
    }
  }
  for (const who of orderedMind) {
    const loc = factAt(state, who, 'location', { tick });
    if (loc.known && typeof loc.value === 'string') addPlace(loc.value, who);
  }
  if (opts?.extraPlaces?.length && defaultGuise) {
    for (const pid of opts.extraPlaces) addPlace(pid, activeGuiseId ?? defaultGuise);
  }

  // 4. Known Contacts & Acquaintances + Occurrence-derived places & contacts
  const contactIds = new Map<Id, { viaGuiseId: Id }>();
  const addContact = (rawContactId: Id, via: Id) => {
    const cid = mapEntityId(index, rawContactId);
    if (!cid || mindSet.has(cid)) return;
    if (index.entityExists(cid) && index.entityKind(cid) !== 'person') return;
    if (isEntityDead(index, state, cid, tick)) return;
    const prev = contactIds.get(cid);
    contactIds.set(cid, { viaGuiseId: preferGuise(prev?.viaGuiseId, via, isPublicToActiveGuise, activeGuiseId) });

    // M15 strict guard: NEVER expand to secret alter-ego unless player explicitly knows the identity link!
    if (primaryPlayerId) {
      for (const peer of index.sameMindPeers(cid)) {
        const mp = mapEntityId(index, peer);
        if (!mp || mp === cid || mindSet.has(mp)) continue;
        if (isEntityDead(index, state, mp, tick)) continue;
        if (index.knowsIdentityLink(primaryPlayerId, cid, mp)) {
          const pPrev = contactIds.get(mp);
          contactIds.set(mp, { viaGuiseId: preferGuise(pPrev?.viaGuiseId, via, isPublicToActiveGuise, activeGuiseId) });
        }
      }
    }
  };

  for (const who of orderedMind) {
    for (const { other, rel } of index.relationsOf(who)) {
      if (!rel.ended) addContact(other, who);
    }
  }
  if (played && defaultGuise) {
    for (const r of played.relationships || []) {
      if (!r.ended && r.entityId) addContact(r.entityId, defaultGuise);
    }
    for (const k of played.knowers || []) {
      if (k.entityId && k.level !== 'exists') addContact(k.entityId, defaultGuise);
    }
  }

  // Scan player-visible occurrences involving player's mindCluster
  for (const o of state.occurrences.values()) {
    if (o.time.lo > tick) continue;
    if (!playerVisible(index, o.visibility, primaryPlayerId)) continue;
    const parentRec = state.recordById.get(o.recordId);
    if (parentRec && !playerVisible(index, parentRec.visibility, primaryPlayerId)) continue;

    const actorMapped = (o.actors || []).map((a) => mapEntityId(index, a));
    const affectedMapped = (o.affected || []).map((a) => mapEntityId(index, a));
    const knowerMapped = (o.visibility.knower_ids || []).map((k) => mapEntityId(index, k));

    const matchedGuises = o.origin === 'bootstrap'
      ? uniq([...actorMapped, ...knowerMapped]).filter((id) => mindSet.has(id))
      : uniq([...actorMapped, ...affectedMapped, ...knowerMapped]).filter((id) => mindSet.has(id));
    if (!matchedGuises.length) continue;

    let via = matchedGuises[0];
    for (const g of matchedGuises) via = preferGuise(via, g, isPublicToActiveGuise, activeGuiseId);

    for (const loc of o.locations || []) addPlace(loc, via);

    // Anonymous actors MUST NOT become known contacts (`views.ts:167`).
    if (!o.anonymous) {
      for (const a of actorMapped) addContact(a, via);
    }
    for (const a of affectedMapped) addContact(a, via);
  }

  return {
    playerId: primaryPlayerId,
    baseIds,
    mindCluster,
    bodyCluster,
    activeGuiseId,
    isPublicToActiveGuise,
    orgIds,
    roleKeywords,
    placeIds,
    contactIds,
  };
}

/**
 * Deterministic fail-closed evaluator for `circle_scoped` access in priority order:
 *   org > contact > place > role.
 * Also applies read-time M15 secret-identity scrub for `playerId`.
 */
export function evaluateCircleAccess(
  circle: PulseCircleLayer | null | undefined,
  access: PlayerAccess,
  index: WorldIndex,
  playerId?: Id | null,
): CircleAccessResult {
  if (!circle || !circle.access) return { allowed: false };
  const reqOrgs = (circle.access.orgIds || []).map((id) => mapEntityId(index, id)).filter(Boolean);
  const reqContacts = (circle.access.contactIds || []).map((id) => mapEntityId(index, id)).filter(Boolean);
  const reqPlaces = (circle.access.placeIds || []).map((id) => mapEntityId(index, id)).filter(Boolean);
  const reqRoles = (circle.access.roleKeywords || []).map((r) => String(r || '').trim()).filter((r) => normalizeName(r).length >= 2);

  // Fail-closed when all 4 access arrays are empty.
  if (!reqOrgs.length && !reqContacts.length && !reqPlaces.length && !reqRoles.length) {
    return { allowed: false };
  }

  // Read-time M15 secret-identity scrub for the viewer.
  const viewer = playerId ?? access.playerId;
  if (leaksSecretIdentity(`${circle.medium} ${circle.headline} ${circle.summary}`, index, viewer)) {
    return { allowed: false };
  }

  const pickBest = <T extends { viaGuiseId: Id }>(hits: { id: Id; entry: T }[]) => {
    if (!hits.length) return null;
    hits.sort((a, b) => {
      const pa = Number(access.isPublicToActiveGuise.get(a.entry.viaGuiseId) ?? true);
      const pb = Number(access.isPublicToActiveGuise.get(b.entry.viaGuiseId) ?? true);
      return pb - pa || Number(b.entry.viaGuiseId === access.activeGuiseId) - Number(a.entry.viaGuiseId === access.activeGuiseId);
    });
    return hits[0];
  };

  // 1. Organization hit
  const orgHits = reqOrgs
    .map((id) => ({ id, entry: access.orgIds.get(id) }))
    .filter((x): x is { id: Id; entry: PlayerOrgAccess } => !!x.entry);
  const bestOrg = pickBest(orgHits);
  if (bestOrg) {
    const name = index.entityExists(bestOrg.id) ? index.entityName(bestOrg.id) : bestOrg.id;
    const covert = !(access.isPublicToActiveGuise.get(bestOrg.entry.viaGuiseId) ?? true);
    return {
      allowed: true,
      reasonKind: 'org',
      reasonLabel: `通过所属组织「${name}」`,
      viaGuiseId: bestOrg.entry.viaGuiseId,
      covertToActiveGuise: covert,
    };
  }

  // 2. Known contact hit
  const contactHits = reqContacts
    .map((id) => ({ id, entry: access.contactIds.get(id) }))
    .filter((x): x is { id: Id; entry: { viaGuiseId: Id } } => !!x.entry);
  const bestContact = pickBest(contactHits);
  if (bestContact) {
    const name = index.entityExists(bestContact.id) ? index.entityName(bestContact.id) : bestContact.id;
    const covert = !(access.isPublicToActiveGuise.get(bestContact.entry.viaGuiseId) ?? true);
    return {
      allowed: true,
      reasonKind: 'contact',
      reasonLabel: `通过已结识人脉「${name}」`,
      viaGuiseId: bestContact.entry.viaGuiseId,
      covertToActiveGuise: covert,
    };
  }

  // 3. Visited / known place hit
  const placeHits = reqPlaces
    .map((id) => ({ id, entry: access.placeIds.get(id) }))
    .filter((x): x is { id: Id; entry: { viaGuiseId: Id } } => !!x.entry);
  const bestPlace = pickBest(placeHits);
  if (bestPlace) {
    const name = index.entityExists(bestPlace.id) ? index.entityName(bestPlace.id) : bestPlace.id;
    const covert = !(access.isPublicToActiveGuise.get(bestPlace.entry.viaGuiseId) ?? true);
    return {
      allowed: true,
      reasonKind: 'place',
      reasonLabel: `到访地盘风声「${name}」`,
      viaGuiseId: bestPlace.entry.viaGuiseId,
      covertToActiveGuise: covert,
    };
  }

  // 4. Role / identity circle keyword hit (player role text contains required keyword, len >= 2)
  for (const rawKw of reqRoles) {
    const kw = normalizeName(rawKw);
    if (kw.length < 2) continue;
    for (const rk of access.roleKeywords) {
      if (rk === kw || rk.includes(kw)) {
        return {
          allowed: true,
          reasonKind: 'role',
          reasonLabel: `通过身份圈层「${rawKw}」`,
          ...(access.activeGuiseId ? { viaGuiseId: access.activeGuiseId } : {}),
          covertToActiveGuise: false,
        };
      }
    }
  }

  return { allowed: false };
}

// -------------------------------------------------------------------------------------------------
// Shared M17 Topic-Block & HARD Anchor Helpers

function buildTopicBlocker(
  state: WorldState,
  pack: LoadedPack,
  targetTick: number,
  sideLines?: readonly SideLine[],
  avoidedScopes?: readonly string[],
) {
  const eng = engagementView(state, pack, { sideLines });
  const boundTopics = eng.bindingTopics(targetTick);
  const avoided = new Set<string>(avoidedScopes || []);
  const sideById = new Map((sideLines || []).map((s) => [s.id, s]));

  return (
    label: string,
    bodyText: string,
    actors: readonly Id[],
    orgIds: readonly Id[] = [],
    pulseId?: string,
  ): string | null => {
    for (const a of [...actors, ...orgIds]) {
      if (avoided.has(scopeKey('faction', a))) return `avoided:faction:${a}`;
    }
    if (pulseId && avoided.has(scopeKey('storyline', pulseId))) {
      return `avoided:storyline:${pulseId}`;
    }

    const combined = `${label} ${bodyText}`;
    const combinedNorm = normalizeName(combined);
    const combinedTokens = topicTokensLocal(combined);
    const labelTokens = topicTokensLocal(label);

    for (const scope of avoided) {
      if (scope.startsWith('storyline:')) {
        const ref = scope.slice('storyline:'.length);
        const refNorm = normalizeName(ref);
        if (refNorm.length >= 2 && (combinedNorm.includes(refNorm) || topicSlugLocal(label) === ref)) {
          return `avoided:${scope}`;
        }
        const refTokens = topicTokensLocal(ref);
        if (refTokens.size >= 2 && tokenOverlapCount(refTokens, combinedTokens) >= 2) {
          return `avoided:${scope}`;
        }
      } else if (scope.startsWith('event:')) {
        const ev = pack.events.get(scope.slice('event:'.length));
        if (ev) {
          const evNorm = normalizeName(ev.title);
          if (evNorm.length >= 3 && combinedNorm.includes(evNorm)) return `avoided:${scope}`;
        }
      } else if (scope.startsWith('arc:')) {
        const arc = pack.pack.arcs.find((a) => a.id === scope.slice('arc:'.length));
        if (arc) {
          const arcNorm = normalizeName(arc.title);
          if (arcNorm.length >= 3 && combinedNorm.includes(arcNorm)) return `avoided:${scope}`;
        }
      }
    }

    const blk = eng.blockedBy(
      {
        scopeKind: 'storyline',
        scopeRef: pulseId || topicSlugLocal(label),
        scopeLabel: label,
        actors: [...actors, ...orgIds],
      },
      targetTick,
    );
    if (blk) return `blockedBy:${blk.scopeLabel || blk.scopeRef}`;

    for (const bt of boundTopics) {
      const btNorm = normalizeName(bt.topicLabel);
      if (btNorm.length >= 3 && combinedNorm.includes(btNorm)) {
        return `binding_topic:${bt.topicLabel}`;
      }
      const btTokens = topicTokensLocal(bt.topicLabel);
      if (btTokens.size >= 2 && (tokenOverlapCount(btTokens, labelTokens) >= 2 || tokenOverlapCount(btTokens, combinedTokens) >= 2)) {
        return `binding_topic:${bt.topicLabel}`;
      }
      for (const evId of bt.linkedEvents) {
        const ev = pack.events.get(evId);
        if (!ev) continue;
        const evNorm = normalizeName(ev.title);
        if (evNorm.length >= 3 && combinedNorm.includes(evNorm)) {
          return `binding_event:${ev.title}`;
        }
      }
      for (const slId of bt.linkedSideLines) {
        const sl = sideById.get(slId);
        if (!sl) continue;
        const slNorm = normalizeName(sl.title);
        if (slNorm.length >= 3 && combinedNorm.includes(slNorm)) {
          return `binding_sideline:${sl.title}`;
        }
      }
    }

    return null;
  };
}

function buildHardGuard(pack: LoadedPack, state: WorldState) {
  const unsettled = pendingHard(pack, state);
  const probes = unsettled.map(({ event }) => {
    const idNorm = normalizeName(event.id);
    const titleNorm = normalizeName(event.title);
    const tail = event.title.split(/[：:]/).slice(-1)[0] || '';
    const tailNorm = normalizeName(tail);
    return {
      id: event.id,
      title: event.title,
      idNorm: idNorm.length >= 4 ? idNorm : '',
      titleNorm: titleNorm.length >= 3 ? titleNorm : '',
      tailNorm: tailNorm.length >= 4 && tailNorm !== titleNorm ? tailNorm : '',
    };
  });

  return (pulseOrAgendaId: string | null, texts: readonly string[]): string | null => {
    if (!probes.length) return null;
    const norm = normalizeName(texts.join(' '));
    for (const p of probes) {
      if (pulseOrAgendaId && pulseOrAgendaId === p.id) return `hard_id:${p.id}`;
      if (p.idNorm && norm.includes(p.idNorm)) return `hard_id:${p.id}`;
      if (p.titleNorm && norm.includes(p.titleNorm)) return `hard_title:${p.title}`;
      if (p.tailNorm && norm.includes(p.tailNorm)) return `hard_title:${p.title}`;
    }
    return null;
  };
}

// -------------------------------------------------------------------------------------------------
// 6-Gate Deterministic Post-LLM Filter (`filterLivingWorldOutput`)

export function filterLivingWorldOutput(
  raw: RawLivingWorldOutput,
  index: WorldIndex,
  pack: LoadedPack,
  state: WorldState,
  targetTick: number,
  existingReduced: ReducedLivingWorld | null | undefined,
  opts: FilterLivingWorldOpts,
): FilterLivingWorldResult {
  const ops: LivingWorldOp[] = [];
  const dropped: string[] = [];

  const playerId = opts.playerId
    ? mapEntityId(index, opts.playerId)
    : (index.playerId ? mapEntityId(index, index.playerId) : null);
  const playerMindSet = new Set<Id>(playerId ? index.mindClusterOf(playerId).map((x) => mapEntityId(index, x)) : []);
  const presentSet = new Set<Id>((opts.presentIds || []).map((x) => mapEntityId(index, x)));
  const startTick = opts.startTick ?? 0;
  const lastTick = opts.lastTick !== undefined ? opts.lastTick : (existingReduced?.lastTick ?? null);
  const followedSet = opts.followedIds ? new Set(opts.followedIds) : new Set<string>();

  const isTopicBlocked = buildTopicBlocker(state, pack, targetTick, opts.sideLines, opts.avoidedScopes);
  const hitsHardAnchor = buildHardGuard(pack, state);

  const existingById = new Map<string, WorldPulse>();
  for (const p of existingReduced?.pulses || []) existingById.set(p.id, p);

  const archivedInThisBatch = new Set<string>();

  // Gate 3 (retroactive): auto-archive any existing active pulse that became blocked by M17 BINDING / avoidedScopes.
  for (const ep of existingById.values()) {
    const blocked = isTopicBlocked(
      ep.topicLabel,
      `${ep.secretTruth} ${ep.publicOpen?.headline || ''} ${ep.circleScoped?.headline || ''}`,
      ep.entityIds,
      ep.orgIds,
      ep.id,
    );
    if (blocked) {
      ops.push({ kind: 'archive_pulse', pulseId: ep.id, reason: blocked });
      archivedInThisBatch.add(ep.id);
    }
  }

  // ---- Track 1: Pulses (skipped in dormant catch-up mode) ----
  if (opts.mode === 'catchup') {
    for (const rp of raw.pulses || []) {
      dropped.push(`pulse:${rp.id || '?'}:ignored_in_catchup`);
    }
  } else {
    const seenPulseIds = new Set<string>();
    for (const rp of (raw.pulses || []).slice(0, 7)) {
      // Gate 6: sanitize core fields
      const id = sanitizeText(rp.id, 64);
      const topicLabel = sanitizeText(rp.topic_label, 80);
      const secretTruth = sanitizeText(rp.secret_truth, 280);
      if (!id || !topicLabel || !secretTruth) {
        dropped.push(`pulse:${id || '?'}:invalid_fields`);
        continue;
      }
      if (seenPulseIds.has(id)) {
        dropped.push(`pulse:${id}:duplicate`);
        continue;
      }
      seenPulseIds.add(id);

      const prev = existingById.get(id);

      if (rp.op === 'expire' || rp.stage === 'archived') {
        if (prev && !archivedInThisBatch.has(id)) {
          const isFollowed = followedSet.has(id);
          const deadlinePassed =
            (prev.expiresTick != null && prev.expiresTick <= targetTick)
            || (prev.publicOpen?.scheduledTick != null && prev.publicOpen.scheduledTick <= targetTick);
          if (isFollowed && !deadlinePassed) {
            dropped.push(`followed_expire_blocked:${id}`);
          } else {
            ops.push({ kind: 'archive_pulse', pulseId: id, reason: 'expired' });
            archivedInThisBatch.add(id);
          }
        }
        continue;
      }

      // Gate 1: entity existence + dead/unavailable actor check
      const liveActors: Id[] = [];
      let deadOrUnavailCount = 0;
      for (const rawEid of (rp.entity_ids || []).slice(0, 8)) {
        const eid = resolveEntityId(index, rawEid);
        if (!eid) {
          dropped.push(`pulse:${id}:unknown_entity:${rawEid}`);
          continue;
        }
        const why = entityUnavailableReason(index, state, eid, targetTick);
        if (why) {
          deadOrUnavailCount++;
          dropped.push(`pulse:${id}:unavailable_actor:${eid}:${why}`);
          continue;
        }
        if (!liveActors.includes(eid)) liveActors.push(eid);
      }
      if (rp.op === 'spawn' && (rp.entity_ids || []).length > 0 && liveActors.length === 0) {
        dropped.push(`pulse:${id}:all_actors_dead_or_unavailable`);
        continue;
      }
      if (rp.op === 'spawn' && deadOrUnavailCount > 0 && liveActors.length === 0) {
        dropped.push(`pulse:${id}:dead_cast`);
        continue;
      }

      // Gate 4 (M15): reject simultaneous multi-guise same-body pulse actors
      const seenBodies = new Set<string>();
      let bodyConflict = false;
      for (const eid of liveActors) {
        const bk = bodyClusterKey(index, eid);
        if (seenBodies.has(bk)) { bodyConflict = true; break; }
        seenBodies.add(bk);
      }
      if (bodyConflict) {
        dropped.push(`pulse:${id}:same_body_colocation`);
        continue;
      }

      const placeIds: Id[] = [];
      for (const rawPid of (rp.place_ids || []).slice(0, 4)) {
        const pid = resolveEntityId(index, rawPid, 'place') ?? resolveEntityId(index, rawPid);
        if (pid && !placeIds.includes(pid)) placeIds.push(pid);
      }
      const orgIds: Id[] = [];
      for (const rawOid of (rp.org_ids || []).slice(0, 4)) {
        const oid = resolveEntityId(index, rawOid, 'organization');
        if (oid && !orgIds.includes(oid)) orgIds.push(oid);
      }

      // Gate 2: HARD anchor protection
      const hardHit = hitsHardAnchor(id, [
        topicLabel,
        secretTruth,
        rp.circle_scoped?.headline || '',
        rp.circle_scoped?.summary || '',
        rp.public_open?.headline || '',
        rp.public_open?.summary || '',
      ]);
      if (hardHit) {
        dropped.push(`pulse:${id}:${hardHit}`);
        continue;
      }

      // Gate 3: M17 BINDING blocked topics & avoidedScopes
      const blocked = isTopicBlocked(
        topicLabel,
        `${secretTruth} ${rp.public_open?.headline || ''} ${rp.public_open?.summary || ''} ${rp.circle_scoped?.headline || ''}`,
        liveActors,
        orgIds,
        id,
      );
      if (blocked) {
        if (prev && !archivedInThisBatch.has(id)) {
          ops.push({ kind: 'archive_pulse', pulseId: id, reason: blocked });
          archivedInThisBatch.add(id);
        }
        dropped.push(`pulse:${id}:${blocked}`);
        continue;
      }

      // Gate 4 + 6: circle_scoped sanitization, access resolution, and M15 scrub
      let circleScoped: PulseCircleLayer | null = null;
      if (rp.circle_scoped) {
        const cMedium = sanitizeText(rp.circle_scoped.medium, 32);
        const cHeadline = sanitizeText(rp.circle_scoped.headline, 80);
        const cSummary = sanitizeText(rp.circle_scoped.summary, 220);
        const rawAcc = rp.circle_scoped.access || {};
        const accOrgIds = uniq((rawAcc.org_ids || []).slice(0, 4).map((x) => resolveEntityId(index, x, 'organization')).filter((x): x is Id => !!x));
        const accPlaceIds = uniq((rawAcc.place_ids || []).slice(0, 4).map((x) => resolveEntityId(index, x, 'place') ?? resolveEntityId(index, x)).filter((x): x is Id => !!x));
        const accContactIds = uniq(
          (rawAcc.contact_ids || []).slice(0, 4)
            .map((x) => resolveEntityId(index, x, 'person'))
            .filter((x): x is Id => !!x && !isEntityDead(index, state, x, targetTick)),
        );
        const accRoleKeywords = uniq(
          (rawAcc.role_keywords || []).slice(0, 4)
            .map((x) => sanitizeText(x, 32))
            .filter((x) => normalizeName(x).length >= 2),
        );
        const hasAnyAccess = accOrgIds.length > 0 || accPlaceIds.length > 0 || accContactIds.length > 0 || accRoleKeywords.length > 0;
        if (!cMedium || !cHeadline || !cSummary || !hasAnyAccess) {
          dropped.push(`pulse:${id}:circle_invalid_or_empty_access`);
        } else if (leaksSecretIdentity(`${cMedium} ${cHeadline} ${cSummary}`, index, playerId)) {
          dropped.push(`pulse:${id}:circle_m15_secret_leak`);
        } else {
          circleScoped = {
            medium: cMedium,
            headline: cHeadline,
            summary: cSummary,
            access: {
              ...(accOrgIds.length ? { orgIds: accOrgIds } : {}),
              ...(accPlaceIds.length ? { placeIds: accPlaceIds } : {}),
              ...(accContactIds.length ? { contactIds: accContactIds } : {}),
              ...(accRoleKeywords.length ? { roleKeywords: accRoleKeywords } : {}),
            },
            ...(rp.circle_scoped.anonymous ? { anonymous: true } : {}),
            ...(rp.circle_scoped.unverified ? { unverified: true } : {}),
          };
          // Guardrail: org-internal memos/bulletins/briefs/files MUST require orgIds, never pure contactIds escalation.
          if (
            ORG_INTERNAL_DOC_RE.test(`${cMedium} ${cHeadline}`)
            && accOrgIds.length === 0
            && accContactIds.length > 0
          ) {
            if (orgIds.length > 0) {
              circleScoped = {
                ...circleScoped,
                access: {
                  ...circleScoped.access,
                  orgIds: [...orgIds],
                  contactIds: [],
                },
              };
              dropped.push(`pulse:${id}:circle_org_internal_rebound`);
            } else {
              circleScoped = null;
              dropped.push(`pulse:${id}:circle_org_internal_dropped`);
            }
          }
        }
      }

      // Gate 5: public_open anti-omniscience double lock + M15 scrub + strict null preservation
      // If public_open fails validation, force publicOpen = null while PRESERVING secretTruth & circleScoped!
      let publicOpen: PulsePublicLayer | null = null;
      if (rp.public_open) {
        const pMedium = sanitizeText(rp.public_open.medium, 32);
        const pBasis = sanitizeText(rp.public_open.public_basis, 80);
        const pHeadline = sanitizeText(rp.public_open.headline, 80);
        const pSummary = sanitizeText(rp.public_open.summary, 220);
        if (!isValidPublicOpen({ medium: pMedium, public_basis: pBasis, headline: pHeadline, summary: pSummary }, index)) {
          dropped.push(`pulse:${id}:public_open_forced_null`);
        } else {
          let scheduledTick: number | null = null;
          if (rp.public_open.scheduled_time && Number.isInteger(rp.public_open.scheduled_time.day) && Number.isInteger(rp.public_open.scheduled_time.minute)) {
            const st = toTick(rp.public_open.scheduled_time);
            if (st > targetTick && st <= targetTick + PULSE_SCHEDULE_HORIZON_DAYS * DAY) {
              scheduledTick = st;
            }
          }
          publicOpen = {
            medium: pMedium,
            publicBasis: pBasis,
            headline: pHeadline,
            summary: pSummary,
            scheduledTick,
            ...(rp.public_open.anonymous ? { anonymous: true } : {}),
            ...(rp.public_open.unverified ? { unverified: true } : {}),
          };
        }
      }

      let expiresTick: number | null = null;
      if (rp.expires_time && Number.isInteger(rp.expires_time.day) && Number.isInteger(rp.expires_time.minute)) {
        const et = toTick(rp.expires_time);
        if (et > targetTick) expiresTick = et;
      }

      const stage: PulseStage = rp.op === 'resolve' ? 'resolved' : rp.stage;
      const pulseTick = prev
        ? staggeredPulseTick(id, targetTick, rp.op, { startTick, lastTick, targetTick, minTick: prev.updatedTick })
        : staggeredPulseTick(id, targetTick, rp.op, { startTick, lastTick, targetTick });
      ops.push({
        kind: 'upsert_pulse',
        pulse: {
          id,
          stage,
          topicLabel,
          entityIds: liveActors,
          placeIds,
          orgIds,
          secretTruth,
          ...(prev?.discoveredByPlayer ? { discoveredByPlayer: true, discoveredAtTick: prev.discoveredAtTick } : {}),
          circleScoped,
          publicOpen,
          createdTick: prev ? prev.createdTick : pulseTick,
          updatedTick: pulseTick,
          expiresTick,
        },
      });
    }
  }

  // ---- Track 2: Personal Agendas ----
  const seenClusters = new Set<string>();
  const agendaCap = opts.mode === 'catchup' ? DORMANT_CATCHUP_MAX : AGENDA_ACTIVE_MAX;
  let emittedAgendas = 0;

  for (const ra of raw.agendas || []) {
    if (emittedAgendas >= agendaCap) {
      dropped.push(`agenda:${ra.entity_id || '?'}:cap_reached`);
      continue;
    }

    // Gate 1: existence, person kind, non-player, alive/available
    const entityId = resolveEntityId(index, ra.entity_id, 'person');
    if (!entityId) {
      dropped.push(`agenda:${ra.entity_id || '?'}:unknown_or_non_person`);
      continue;
    }
    if (playerMindSet.has(entityId)) {
      dropped.push(`agenda:${entityId}:player_cluster`);
      continue;
    }
    const unavail = entityUnavailableReason(index, state, entityId, targetTick);
    if (unavail) {
      dropped.push(`agenda:${entityId}:unavailable:${unavail}`);
      continue;
    }

    // Gate 4 (M15): mindCluster deduplication (max 1 agenda per cluster)
    const clusterKey = mindClusterKey(index, entityId);
    if (seenClusters.has(clusterKey)) {
      dropped.push(`agenda:${entityId}:duplicate_mind_cluster`);
      continue;
    }

    // Gate 6: sanitize strings
    const goal = sanitizeText(ra.goal, 140);
    const progress = sanitizeText(ra.progress, 160);
    const nextMove = sanitizeText(ra.next_move, 140);
    const expectedBeat = sanitizeText(ra.expected_beat, 140);
    const publicSummaryClean = ra.public_summary == null ? '' : sanitizeText(ra.public_summary, 140);
    let publicSummary: string | null = publicSummaryClean || null;
    const privatePlan = sanitizeText(ra.private_plan, 160);

    if (!goal || !progress || !nextMove || !expectedBeat) {
      dropped.push(`agenda:${entityId}:invalid_fields`);
      continue;
    }

    // Gate 4 (M15): scrub secret identity leaks from publicSummary
    if (publicSummary && leaksSecretIdentity(publicSummary, index, null)) {
      publicSummary = null;
      dropped.push(`agenda:${entityId}:public_summary_m15_scrub`);
    }

    // Gate 2: HARD anchor protection
    const hardHit = hitsHardAnchor(null, [goal, progress, nextMove, expectedBeat, publicSummary || '', privatePlan]);
    if (hardHit) {
      dropped.push(`agenda:${entityId}:${hardHit}`);
      continue;
    }

    // Gate 3: M17 BINDING blocked topics & avoidedScopes
    const blocked = isTopicBlocked(
      goal,
      `${progress} ${nextMove} ${expectedBeat} ${publicSummary || ''} ${privatePlan}`,
      [entityId],
      [],
    );
    if (blocked) {
      dropped.push(`agenda:${entityId}:${blocked}`);
      continue;
    }

    // Gate 4 (M15): same_body co-location guard on locationId
    let locationId: Id | null = ra.location_id
      ? (resolveEntityId(index, ra.location_id, 'place') ?? resolveEntityId(index, ra.location_id))
      : null;
    if (locationId) {
      const sameBodyPeers = index.sameBodyPeers(entityId).map((x) => mapEntityId(index, x));
      const presentPeers = sameBodyPeers.filter((p) => presentSet.has(p));
      if (presentPeers.length > 0) {
        const matchesPresentPeerLoc = presentPeers.some((p) => {
          const f = factAt(state, p, 'location', { tick: targetTick });
          return f.known && typeof f.value === 'string' && mapEntityId(index, f.value) === locationId;
        });
        if (!matchesPresentPeerLoc) {
          locationId = null;
          dropped.push(`agenda:${entityId}:same_body_location_cleared`);
        }
      }
    }

    seenClusters.add(clusterKey);
    emittedAgendas++;
    ops.push({
      kind: 'upsert_agenda',
      agenda: {
        clusterKey,
        entityId,
        goal,
        progress,
        nextMove,
        expectedBeat,
        publicSummary,
        privatePlan,
        locationId,
        lastTick: targetTick,
        active: true,
        source: opts.mode === 'catchup' ? 'catchup' : 'evolve',
      },
    });
  }

  return { ops, dropped };
}

// -------------------------------------------------------------------------------------------------
// View Projection, Context Selection, Dock Beats & Acquaintance Selection

function projectSinglePulse(
  pulse: WorldPulse,
  access: PlayerAccess,
  index: WorldIndex,
  opts: ProjectLivingWorldOpts,
  followedSet: ReadonlySet<string>,
  readSet: ReadonlySet<string>,
  dismissedSet: ReadonlySet<string>,
): LivingWorldPulseView | null {
  const viewerId = opts.playerId ?? access.playerId;
  const validPublic = pulse.publicOpen && isValidPublicOpen(pulse.publicOpen, index) ? pulse.publicOpen : null;
  const circleRes = evaluateCircleAccess(pulse.circleScoped, access, index, viewerId);

  let visibilityTier: PulseVisibilityTier = 'silent';
  let medium: string | null = null;
  let headline = '';
  let summary = '';
  let publicBasis: string | undefined;
  let accessKind: LivingWorldPulseView['accessKind'];
  let accessLabel: string | undefined;
  let viaGuiseId: Id | undefined;
  let covertToActiveGuise = false;
  let anonymous: boolean | undefined;
  let unverified: boolean | undefined;

  if (circleRes.allowed && pulse.circleScoped) {
    visibilityTier = 'circle';
    medium = pulse.circleScoped.medium;
    headline = pulse.circleScoped.headline;
    summary = pulse.circleScoped.summary;
    accessKind = circleRes.reasonKind;
    accessLabel = circleRes.reasonLabel;
    viaGuiseId = circleRes.viaGuiseId;
    covertToActiveGuise = !!circleRes.covertToActiveGuise;
    anonymous = pulse.circleScoped.anonymous;
    unverified = pulse.circleScoped.unverified;
  } else if (validPublic) {
    visibilityTier = 'public';
    medium = validPublic.medium;
    headline = validPublic.headline;
    summary = validPublic.summary;
    publicBasis = validPublic.publicBasis;
    accessKind = 'public';
    accessLabel = '公开消息';
    covertToActiveGuise = false;
    anonymous = validPublic.anonymous;
    unverified = validPublic.unverified;
  }

  const dismissed = dismissedSet.has(pulse.id);
  if (!opts.spoilers) {
    if (dismissed && !opts.includeDismissed) return null;
    if (visibilityTier === 'silent' && !pulse.discoveredByPlayer) return null;
    if (visibilityTier === 'silent' && pulse.discoveredByPlayer) {
      headline = pulse.topicLabel;
      summary = pulse.secretTruth;
      accessLabel = '亲历真相';
    }
  } else {
    if (visibilityTier === 'silent') {
      headline = pulse.publicOpen?.headline || pulse.circleScoped?.headline || pulse.topicLabel;
      summary = pulse.publicOpen?.summary || pulse.circleScoped?.summary || pulse.secretTruth;
      medium = pulse.publicOpen?.medium || pulse.circleScoped?.medium || null;
      accessLabel = '暗线未显（剧透视图）';
    }
  }

  const out: LivingWorldPulseView = {
    id: pulse.id,
    stage: pulse.stage,
    topicLabel: pulse.topicLabel,
    entityIds: [...pulse.entityIds],
    placeIds: [...pulse.placeIds],
    orgIds: [...pulse.orgIds],
    visibilityTier,
    medium,
    headline,
    summary,
    ...(publicBasis ? { publicBasis } : {}),
    scheduledTick: validPublic?.scheduledTick ?? null,
    expiresTick: pulse.expiresTick,
    createdTick: pulse.createdTick,
    updatedTick: pulse.updatedTick,
    ...(anonymous ? { anonymous: true } : {}),
    ...(unverified ? { unverified: true } : {}),
    ...(accessKind ? { accessKind } : {}),
    ...(accessLabel ? { accessLabel } : {}),
    ...(viaGuiseId ? { viaGuiseId } : {}),
    covertToActiveGuise,
    followed: followedSet.has(pulse.id),
    read: readSet.has(pulse.id),
    dismissed,
  };

  if (opts.spoilers || pulse.discoveredByPlayer) {
    out.secretTruth = pulse.secretTruth;
    if (pulse.discoveredByPlayer) out.discoveredByPlayer = true;
  }
  if (opts.spoilers) {
    out.circleScoped = pulse.circleScoped;
    out.publicOpen = pulse.publicOpen;
  }

  return out;
}

/**
 * Blind-safe / spoiler-aware projection for UI & Engine.
 * Blind mode (`!spoilers`):
 * - Strictly strips `secretTruth` unless `discoveredByPlayer`.
 * - Strictly omits silent / unmet pulses with ZERO hidden counts.
 * - Keeps ONLY agendas with non-null `publicSummary`, strictly stripping `privatePlan`, `goal`,
 *   `progress`, `nextMove`, `expectedBeat`, and private `locationId`.
 */
export function projectLivingWorldView(
  reduced: ReducedLivingWorld,
  access: PlayerAccess,
  index: WorldIndex,
  opts: ProjectLivingWorldOpts,
): LivingWorldView {
  if (opts.mode === 'off') {
    return {
      mode: 'off',
      revision: reduced.revision,
      lastTick: reduced.lastTick,
      unreadCount: 0,
      pulses: [],
      archivedPulses: [],
      agendas: [],
    };
  }

  const followedSet = new Set(opts.prefs?.followedIds || []);
  const readSet = new Set(opts.prefs?.readIds || []);
  const dismissedSet = new Set(opts.prefs?.dismissedIds || []);

  const pulses: LivingWorldPulseView[] = [];
  for (const p of reduced.pulses) {
    const view = projectSinglePulse(p, access, index, opts, followedSet, readSet, dismissedSet);
    if (view) pulses.push(view);
  }

  const archivedPulses: LivingWorldPulseView[] = [];
  for (const p of reduced.archivedPulses) {
    const view = projectSinglePulse(p, access, index, opts, followedSet, readSet, dismissedSet);
    if (view) archivedPulses.push(view);
  }

  const unreadCount = pulses.filter((p) => !p.read && !p.dismissed).length;

  const agendas: LivingWorldAgendaView[] = [];
  for (const a of reduced.agendas) {
    const entityName = index.entityExists(a.entityId) ? index.entityName(a.entityId) : a.entityId;
    const safePublicSummary = a.publicSummary && !leaksSecretIdentity(a.publicSummary, index, null)
      ? a.publicSummary
      : null;

    if (!opts.spoilers) {
      if (!safePublicSummary) continue;
      agendas.push({
        clusterKey: a.clusterKey,
        entityId: a.entityId,
        entityName,
        publicSummary: safePublicSummary,
        locationId: null,
        locationName: null,
        lastTick: a.lastTick,
        source: a.source,
      });
    } else {
      const locationName = a.locationId && index.entityExists(a.locationId)
        ? index.entityName(a.locationId)
        : a.locationId;
      agendas.push({
        clusterKey: a.clusterKey,
        entityId: a.entityId,
        entityName,
        publicSummary: a.publicSummary,
        locationId: a.locationId,
        locationName,
        lastTick: a.lastTick,
        source: a.source,
        goal: a.goal,
        progress: a.progress,
        nextMove: a.nextMove,
        expectedBeat: a.expectedBeat,
        privatePlan: a.privatePlan,
      });
    }
  }

  return {
    mode: opts.mode,
    revision: reduced.revision,
    lastTick: reduced.lastTick,
    unreadCount,
    pulses,
    archivedPulses,
    agendas,
  };
}

/**
 * Selects top 1-2 active, non-dismissed, non-blocked, playerAccess-approved, non-covert-guise
 * rumors for GM optional atmosphere injection (`followed` first, then `escalating > foreshadowed > brewing`).
 */
export function selectVisibleRumorsForContext(
  reduced: ReducedLivingWorld,
  access: PlayerAccess,
  index: WorldIndex,
  opts: {
    prefs?: LivingWorldPrefs | null;
    playerId?: Id | null;
    sideLines?: readonly SideLine[];
    avoidedScopes?: readonly string[];
    tick?: number;
    limit?: number;
  } = {},
): ContextRumorItem[] {
  const limit = opts.limit ?? 2;
  if (limit <= 0) return [];
  const tick = opts.tick ?? index.state.clock.lo;
  const viewerId = opts.playerId ?? access.playerId;
  const followedSet = new Set(opts.prefs?.followedIds || []);
  const dismissedSet = new Set(opts.prefs?.dismissedIds || []);
  const isTopicBlocked = buildTopicBlocker(index.state, index.pack, tick, opts.sideLines, opts.avoidedScopes);

  const candidates: (ContextRumorItem & { _updatedTick: number })[] = [];
  for (const p of reduced.pulses) {
    if (!ACTIVE_STAGES.has(p.stage)) continue;
    if (dismissedSet.has(p.id)) continue;
    if (isTopicBlocked(p.topicLabel, `${p.secretTruth} ${p.publicOpen?.headline || ''} ${p.circleScoped?.headline || ''}`, p.entityIds, p.orgIds, p.id)) {
      continue;
    }

    const validPublic = p.publicOpen && isValidPublicOpen(p.publicOpen, index) ? p.publicOpen : null;
    const circleRes = evaluateCircleAccess(p.circleScoped, access, index, viewerId);

    // Exclude covert-guise-only circle rumors from oblivious-scene GM whispers (fall back to public_open if valid).
    if (circleRes.allowed && !circleRes.covertToActiveGuise && p.circleScoped) {
      candidates.push({
        pulseId: p.id,
        stage: p.stage,
        topicLabel: p.topicLabel,
        medium: p.circleScoped.medium,
        headline: p.circleScoped.headline,
        summary: p.circleScoped.summary,
        followed: followedSet.has(p.id),
        visibilityTier: 'circle',
        accessLabel: circleRes.reasonLabel || '圈层风声',
        scheduledTick: validPublic?.scheduledTick ?? null,
        _updatedTick: p.updatedTick,
      });
    } else if (validPublic) {
      candidates.push({
        pulseId: p.id,
        stage: p.stage,
        topicLabel: p.topicLabel,
        medium: validPublic.medium,
        headline: validPublic.headline,
        summary: validPublic.summary,
        followed: followedSet.has(p.id),
        visibilityTier: 'public',
        accessLabel: '公开消息',
        scheduledTick: validPublic.scheduledTick,
        _updatedTick: p.updatedTick,
      });
    }
  }

  candidates.sort((a, b) =>
    Number(b.followed) - Number(a.followed)
    || STAGE_PRIORITY[b.stage] - STAGE_PRIORITY[a.stage]
    || b._updatedTick - a._updatedTick
    || a.pulseId.localeCompare(b.pulseId),
  );

  return candidates.slice(0, limit).map(({ _updatedTick: _ignored, ...item }) => item);
}

/**
 * Selects offscreen PersonalAgendas ONLY for NPCs present in, entering, or mentioned in the current scene
 * (matched by `mindClusterOf`, capped at 3).
 */
export function selectSceneAgendasForContext(
  reduced: ReducedLivingWorld,
  index: WorldIndex,
  opts: {
    sceneIds?: readonly Id[];
    mentionedIds?: readonly Id[];
    playerId?: Id | null;
    sideLines?: readonly SideLine[];
    avoidedScopes?: readonly string[];
    tick?: number;
    limit?: number;
  },
): ContextSceneAgenda[] {
  const limit = opts.limit ?? 3;
  if (limit <= 0) return [];
  const tick = opts.tick ?? index.state.clock.lo;
  const playerId = opts.playerId
    ? mapEntityId(index, opts.playerId)
    : (index.playerId ? mapEntityId(index, index.playerId) : null);
  const playerMindSet = new Set<Id>(playerId ? index.mindClusterOf(playerId).map((x) => mapEntityId(index, x)) : []);
  const isTopicBlocked = buildTopicBlocker(index.state, index.pack, tick, opts.sideLines, opts.avoidedScopes);

  const sceneClusters = new Map<string, Id>();
  for (const rawId of opts.sceneIds || []) {
    const id = mapEntityId(index, rawId);
    if (!id || playerMindSet.has(id)) continue;
    const ck = mindClusterKey(index, id);
    if (!sceneClusters.has(ck)) sceneClusters.set(ck, id);
  }
  const mentionedClusters = new Map<string, Id>();
  for (const rawId of opts.mentionedIds || []) {
    const id = mapEntityId(index, rawId);
    if (!id || playerMindSet.has(id)) continue;
    const ck = mindClusterKey(index, id);
    if (!mentionedClusters.has(ck)) mentionedClusters.set(ck, id);
  }

  const hits: (ContextSceneAgenda & { _inScene: boolean })[] = [];
  for (const a of reduced.agendas) {
    if (!a.active) continue;
    const ck = a.clusterKey || mindClusterKey(index, a.entityId);
    const inSceneId = sceneClusters.get(ck);
    const mentionedId = mentionedClusters.get(ck);
    if (!inSceneId && !mentionedId) continue;
    if (playerMindSet.has(mapEntityId(index, a.entityId))) continue;
    if (entityUnavailableReason(index, index.state, a.entityId, tick)) continue;
    if (isTopicBlocked(a.goal, `${a.progress} ${a.nextMove} ${a.expectedBeat} ${a.publicSummary || ''} ${a.privatePlan}`, [a.entityId], [])) {
      continue;
    }
    const matchedEntityId = inSceneId || mentionedId || a.entityId;
    hits.push({
      clusterKey: ck,
      entityId: a.entityId,
      entityName: index.entityExists(a.entityId) ? index.entityName(a.entityId) : a.entityId,
      matchedEntityId,
      goal: a.goal,
      progress: a.progress,
      nextMove: a.nextMove,
      expectedBeat: a.expectedBeat,
      publicSummary: a.publicSummary,
      privatePlan: a.privatePlan,
      locationId: a.locationId,
      lastTick: a.lastTick,
      source: a.source,
      _inScene: !!inSceneId,
    });
  }

  hits.sort((a, b) =>
    Number(b._inScene) - Number(a._inScene)
    || b.lastTick - a.lastTick
    || a.clusterKey.localeCompare(b.clusterKey),
  );

  return hits.slice(0, limit).map(({ _inScene: _ignored, ...item }) => item);
}

/**
 * Selects future scheduled public/accessed pulses for M17 `suggestNextDock()` Step 3d.
 * Strictly NEVER emits silent (`public_open === null`) or invalid/blocked/dismissed pulses.
 */
export function selectLivingWorldDockBeats(
  reduced: ReducedLivingWorld,
  access: PlayerAccess,
  index: WorldIndex,
  opts: {
    prefs?: LivingWorldPrefs | null;
    playerId?: Id | null;
    sideLines?: readonly SideLine[];
    avoidedScopes?: readonly string[];
    tick?: number;
  } = {},
): LivingWorldDockBeat[] {
  const tick = opts.tick ?? index.state.clock.lo;
  const followedSet = new Set(opts.prefs?.followedIds || []);
  const dismissedSet = new Set(opts.prefs?.dismissedIds || []);
  const isTopicBlocked = buildTopicBlocker(index.state, index.pack, tick, opts.sideLines, opts.avoidedScopes);

  const beats: LivingWorldDockBeat[] = [];
  for (const p of reduced.pulses) {
    if (!ACTIVE_STAGES.has(p.stage)) continue;
    if (dismissedSet.has(p.id)) continue;
    if (!p.publicOpen || p.publicOpen.scheduledTick == null) continue;
    if (!isValidPublicOpen(p.publicOpen, index)) continue;
    if (isTopicBlocked(p.topicLabel, `${p.secretTruth} ${p.publicOpen.headline} ${p.publicOpen.summary}`, p.entityIds, p.orgIds, p.id)) {
      continue;
    }
    // Note: access is checked if ever extended; publicOpen is public to everyone once validPublic holds.
    void access;
    beats.push({
      pulseId: p.id,
      scheduledTick: p.publicOpen.scheduledTick,
      headline: p.publicOpen.headline,
      medium: p.publicOpen.medium,
      ...(followedSet.has(p.id) ? { followed: true } : {}),
    });
  }

  beats.sort((a, b) => a.scheduledTick - b.scheduledTick || Number(!!b.followed) - Number(!!a.followed) || a.pulseId.localeCompare(b.pulseId));
  return beats;
}

// -------------------------------------------------------------------------------------------------
// Active Acquaintance Selection & Dormant Lazy Catch-Up Selection

interface AcquaintanceCandidate {
  clusterKey: string;
  members: Id[];
  repId: Id;
  relation: string;
  lastSeenTick: number | null;
  playSeq: number;
  hasDirectRel: boolean;
  prevAgenda: PersonalAgenda | null;
}

function collectKnownAcquaintances(
  index: WorldIndex,
  profile: PlayerProfile | null | undefined,
  existingReduced: ReducedLivingWorld | null | undefined,
  opts: {
    playerId?: Id | null;
    tick?: number;
  },
): AcquaintanceCandidate[] {
  const state = index.state;
  const tick = opts.tick ?? state.clock.lo;
  const primaryRaw = opts.playerId ?? profile?.playerId ?? index.playerId ?? null;
  const primaryPlayerId = primaryRaw ? mapEntityId(index, primaryRaw) : null;
  const playerMind = primaryPlayerId ? index.mindClusterOf(primaryPlayerId).map((x) => mapEntityId(index, x)) : [];
  const playerMindSet = new Set<Id>(playerMind);
  const played = profile ? playedProfile(index, profile) : null;

  const prevAgendaByCluster = new Map<string, PersonalAgenda>();
  for (const a of existingReduced?.agendas || []) {
    prevAgendaByCluster.set(a.clusterKey, a);
  }

  // Gather known person IDs with relationship labels & play recency
  const candidatesByCluster = new Map<string, {
    members: Id[];
    repScores: Map<Id, number>;
    relation: string;
    hasDirectRel: boolean;
    playSeq: number;
  }>();

  const touch = (rawId: Id, relation: string, directRel: boolean, weight: number, playSeq = -1) => {
    const id = mapEntityId(index, rawId);
    if (!id || playerMindSet.has(id)) return;
    if (!index.entityExists(id) || index.entityKind(id) !== 'person') return;
    if (entityUnavailableReason(index, state, id, tick)) return;

    const ck = mindClusterKey(index, id);
    const members = uniq(index.mindClusterOf(id).map((x) => mapEntityId(index, x)));
    if (members.some((m) => playerMindSet.has(m))) return;

    const entry = candidatesByCluster.get(ck) || {
      members,
      repScores: new Map<Id, number>(),
      relation: '',
      hasDirectRel: false,
      playSeq: -1,
    };
    entry.repScores.set(id, (entry.repScores.get(id) ?? 0) + weight);
    if (relation && !entry.relation) entry.relation = relation;
    if (directRel) entry.hasDirectRel = true;
    if (playSeq > entry.playSeq) entry.playSeq = playSeq;
    candidatesByCluster.set(ck, entry);
  };

  for (const who of playerMind) {
    for (const { other, rel } of index.relationsOf(who)) {
      if (!rel.ended) touch(other, rel.bond || '', true, 30);
    }
  }
  if (played) {
    for (const r of played.relationships || []) {
      if (!r.ended && r.entityId) touch(r.entityId, r.relation || '', true, 25);
    }
    for (const k of played.knowers || []) {
      if (k.entityId && k.level !== 'exists') touch(k.entityId, k.about || '', false, 10);
    }
    const links = playLinks(index, played, 40);
    links.forEach((lid, idx) => {
      if (index.entityKind(lid) === 'person') touch(lid, '', false, 15, links.length - idx);
    });
  }

  // Also scan player-visible non-anonymous occurrences involving player mindCluster for lastSeenTick
  const lastSeenByCluster = new Map<string, number>();
  for (const o of state.occurrences.values()) {
    if (o.time.lo > tick) continue;
    if (o.origin === 'bootstrap') continue;
    if (!playerVisible(index, o.visibility, primaryPlayerId)) continue;
    const involved = uniq([
      ...(o.anonymous ? [] : (o.actors || [])),
      ...(o.affected || []),
    ]).map((x) => mapEntityId(index, x));
    const hasPlayer = involved.some((id) => playerMindSet.has(id));
    for (const id of involved) {
      if (playerMindSet.has(id)) continue;
      if (!index.entityExists(id) || index.entityKind(id) !== 'person') continue;
      const ck = mindClusterKey(index, id);
      const prev = lastSeenByCluster.get(ck);
      if (prev === undefined || o.time.hi > prev) lastSeenByCluster.set(ck, o.time.hi);
      if (hasPlayer) touch(id, '', false, 12, o.seq);
    }
  }

  const out: AcquaintanceCandidate[] = [];
  for (const [ck, info] of candidatesByCluster) {
    const repId = [...info.repScores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || info.members[0];
    const prevAgenda = prevAgendaByCluster.get(ck) || null;
    const occSeen = lastSeenByCluster.get(ck);
    let lastSeenTick: number | null = occSeen ?? null;
    if (prevAgenda && (lastSeenTick === null || prevAgenda.lastTick > lastSeenTick)) {
      lastSeenTick = prevAgenda.lastTick;
    }
    out.push({
      clusterKey: ck,
      members: info.members,
      repId,
      relation: info.relation,
      lastSeenTick,
      playSeq: info.playSeq,
      hasDirectRel: info.hasDirectRel,
      prevAgenda,
    });
  }
  return out;
}

/**
 * Selects top 3-5 non-present alive/available known acquaintances grouped by `mindClusterOf`
 * for Track 2 active-circle offscreen evolution.
 */
export function selectActiveAcquaintances(
  index: WorldIndex,
  profile: PlayerProfile | null | undefined,
  existingReduced: ReducedLivingWorld | null | undefined,
  opts: {
    presentIds?: readonly Id[];
    playerId?: Id | null;
    tick?: number;
    limit?: number;
  } = {},
): LivingWorldAcquaintance[] {
  const limit = opts.limit ?? AGENDA_ACTIVE_MAX;
  if (limit <= 0) return [];
  const tick = opts.tick ?? index.state.clock.lo;

  const presentClusters = new Set<string>(
    (opts.presentIds || []).map((id) => mindClusterKey(index, mapEntityId(index, id))),
  );

  const all = collectKnownAcquaintances(index, profile, existingReduced, {
    playerId: opts.playerId,
    tick,
  }).filter((c) => !presentClusters.has(c.clusterKey));

  all.sort((a, b) =>
    Number(!!b.prevAgenda) - Number(!!a.prevAgenda)
    || Number(b.hasDirectRel) - Number(a.hasDirectRel)
    || b.playSeq - a.playSeq
    || (b.lastSeenTick ?? -Infinity) - (a.lastSeenTick ?? -Infinity)
    || a.clusterKey.localeCompare(b.clusterKey),
  );

  return all.slice(0, limit).map((c) => ({
    clusterKey: c.clusterKey,
    repId: c.repId,
    name: index.entityName(c.repId),
    otherIdentities: c.members.filter((m) => m !== c.repId),
    relation: c.relation,
    lastSeenTick: c.lastSeenTick,
    absentMinutes: c.lastSeenTick != null ? Math.max(0, tick - c.lastSeenTick) : null,
    prevAgenda: c.prevAgenda,
  }));
}

/**
 * Selects dormant acquaintances (outside the active circle, absent >= 24h) that are re-entering the scene
 * or explicitly mentioned this turn, grouped by `mindClusterOf` and hard-capped at `DORMANT_CATCHUP_MAX = 2`.
 */
export function selectDormantCatchupTargets(
  index: WorldIndex,
  profile: PlayerProfile | null | undefined,
  existingReduced: ReducedLivingWorld | null | undefined,
  opts: {
    activeClusterKeys?: ReadonlySet<string>;
    sceneIds?: readonly Id[];
    mentionedIds?: readonly Id[];
    playerId?: Id | null;
    targetTick: number;
    startTick?: number;
    limit?: number;
  },
): LivingWorldAcquaintance[] {
  const limit = Math.min(opts.limit ?? DORMANT_CATCHUP_MAX, DORMANT_CATCHUP_MAX);
  if (limit <= 0) return [];

  const activeSet = opts.activeClusterKeys
    ? new Set(opts.activeClusterKeys)
    : new Set((existingReduced?.agendas || []).filter((a) => a.active).map((a) => a.clusterKey));

  const sceneClusters = new Set<string>(
    (opts.sceneIds || []).map((id) => mindClusterKey(index, mapEntityId(index, id))),
  );
  const mentionedClusters = new Set<string>(
    (opts.mentionedIds || []).map((id) => mindClusterKey(index, mapEntityId(index, id))),
  );

  const all = collectKnownAcquaintances(index, profile, existingReduced, {
    playerId: opts.playerId,
    tick: opts.targetTick,
  });

  const eligible: (AcquaintanceCandidate & { reentering: boolean; absentMin: number })[] = [];
  for (const c of all) {
    if (activeSet.has(c.clusterKey)) continue;
    const reentering = sceneClusters.has(c.clusterKey);
    const mentioned = mentionedClusters.has(c.clusterKey);
    if (!reentering && !mentioned) continue;

    // Must have been absent >= DORMANT_ABSENCE_MIN (24h).
    const baseline = c.lastSeenTick ?? opts.startTick ?? index.pack.coverage.start;
    const absentMin = opts.targetTick - baseline;
    if (absentMin < DORMANT_ABSENCE_MIN) continue;

    eligible.push({ ...c, reentering, absentMin });
  }

  eligible.sort((a, b) =>
    Number(b.reentering) - Number(a.reentering)
    || b.absentMin - a.absentMin
    || a.clusterKey.localeCompare(b.clusterKey),
  );

  return eligible.slice(0, limit).map((c) => ({
    clusterKey: c.clusterKey,
    repId: c.repId,
    name: index.entityName(c.repId),
    otherIdentities: c.members.filter((m) => m !== c.repId),
    relation: c.relation,
    lastSeenTick: c.lastSeenTick,
    absentMinutes: c.absentMin,
    prevAgenda: c.prevAgenda,
  }));
}
