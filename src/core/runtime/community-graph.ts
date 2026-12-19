// Pure, deterministic, offline 0-cost GraphRAG community clustering, FactionOverview builder,
// and conditional <=320-char Macro Faction Brief formatter (WorldLoom M21).
//
// Strict boundary & safety invariants:
// - Imports grudgesNow strictly via '../hostility' (never '../hostility/state').
// - Zero node:* imports, zero DOM/window globals, zero direct `.aspects` reads.
// - Zero Math.random(), zero LLM/network calls, 100% genre-agnostic (0 franchise/card hardcoding).
// - Dual-track anti-spoiler & M15 identity isolation: secret/restricted identity links never merge
//   nodes, never add clustering weight, and never emit blind-mode bridges or leak through grudgesNow.
import { normalizeName, pairKey } from '../domain/pack';
import { factAt, type RelationEntry, type WorldState } from '../domain/reducer';
import { formatTick } from '../domain/time';
import type { Id, Occurrence, RelationChange, RelationStage, RelationView } from '../domain/types';
import { epistemicRecallTag, sha256, shortHash } from '../domain/util';
import { mergeRelation, type RelationBody, type WorldIndex } from '../domain/world-query';
import { grudgesNow } from '../hostility';
import { canonicalEntityId } from './canonical-entities';
import type { PanelRelation } from './host';
import {
  computePlayerAccess,
  evaluateCircleAccess,
  isValidPublicOpen,
  leaksSecretIdentity,
  type LivingWorldMode,
  type LivingWorldPrefs,
  type LivingWorldState,
  type PulseStage,
  type ReducedLivingWorld,
  type WorldPulse,
} from './living-world';
import { playerIdentityId, playerIdentitySource } from './player-identity';
import { neutralBond, type RelationshipScope } from './relationship-map';
import type { PlayerProfile } from './types';
import { buildPlayerIdSet, isOccurrenceVectorEligible, sanitizeVectorExcerpt } from './vector-whitelist';
import { identityLinkVisible, playerVisible, visibleOrgMemberships, type VisibleOrgMembership } from './views';

// -------------------------------------------------------------------------------------------------
// Public Frozen Types (consumed by Wave 2 engine/context & Wave 3 UI/network)

export type CommunityNamingBasis = 'org' | 'org_pair' | 'location' | 'hub';
export type BondTendency = 'intimate' | 'ally' | 'colleague' | 'mixed' | 'shared' | 'loose';
export type BridgeKind = 'ally' | 'conflict';

export type LostTie = Pick<RelationChange, 'people' | 'bond'> & Partial<Omit<RelationChange, 'people' | 'bond'>>;

export type CommunityLivingWorldInput =
  | LivingWorldState
  | Pick<ReducedLivingWorld, 'pulses' | 'archivedPulses' | 'revision'>
  | {
      pulses: readonly WorldPulse[];
      archivedPulses?: readonly WorldPulse[];
      revision?: string;
      prefs?: Partial<LivingWorldPrefs>;
    };

export interface CommunityOrgStat {
  orgId: Id;
  name: string;
  count: number;
  coverage: number;
  leaderId?: Id;
  leaderName?: string;
}

export interface CommunityHub {
  entityId: Id;
  name: string;
  isPlayer: boolean;
  intraDegree: number;
  bridgeDegree: number;
  hubScore: number;
  orgHint?: string;
  roleHint?: string;
}

export interface CommunityBridge {
  id: string;
  kind: BridgeKind;
  communityA: string;
  communityB: string;
  communityAName: string;
  communityBName: string;
  personA: Id;
  personB: Id;
  personAName: string;
  personBName: string;
  label: string;
  strength: number;
  source: 'relation' | 'grudge' | 'shared' | 'identity';
}

export interface CommunityAnchor {
  kind: 'occurrence' | 'pulse';
  id: string;
  tick: number;
  timeLabel: string;
  tag: string;
  text: string;
  followed?: boolean;
}

export interface CommunityBrief {
  id: string;
  name: string;
  namingBasis: CommunityNamingBasis;
  namingSource: {
    labels: string[];
    orgIds?: Id[];
    placeId?: Id;
    hubId?: Id;
    disambiguator?: string;
  };
  colorIndex: number;
  memberCount: number;
  memberIds: Id[];
  hasPlayer: boolean;
  primaryOrgs: CommunityOrgStat[];
  coreHubs: CommunityHub[];
  internalBondTendency: BondTendency;
  internalEdgeCount: number;
  internalConflictCount: number;
  cohesion: number;
  bridges: CommunityBridge[];
  totalBridgeCount: number;
  recentAnchors: CommunityAnchor[];
}

export interface UnclusteredPerson {
  entityId: Id;
  name: string;
  isPlayer: boolean;
  orgHint?: string;
  negativeEdgeCount: number;
}

export interface FactionOverview {
  scope: RelationshipScope;
  spoilers: boolean;
  includeCanonBase: boolean;
  revision: string;
  communities: CommunityBrief[];
  bridges: CommunityBridge[];
  totalBridgeCount: number;
  unclustered: {
    count: number;
    preview: UnclusteredPerson[];
  };
  stats: {
    communityCount: number;
    clusteredPeople: number;
    unclusteredPeople: number;
    allyBridges: number;
    conflictBridges: number;
  };
}

export interface CommunityGraphInput {
  index: WorldIndex;
  tick?: number;
  scope: RelationshipScope;
  spoilers: boolean;
  includeCanonBase?: boolean;
  player?: Id;
  playerName?: string;
  previous?: readonly LostTie[];
  panel?: readonly PanelRelation[] | { floor: number; rows: readonly PanelRelation[] } | null;
  livingWorld?: CommunityLivingWorldInput | null;
  livingWorldMode?: LivingWorldMode;
  nsfwMode?: boolean;
  dismissedPulseIds?: ReadonlySet<string> | readonly string[];
  followedPulseIds?: ReadonlySet<string> | readonly string[];
  lang?: 'zh' | 'en';
  baseStateHash?: string;
  origin?: { y: number; m: number; d: number } | null;
  playerProfile?: PlayerProfile | null;
  activeGuise?: Id | null;
}

export interface MacroFactionBriefInput {
  overview: FactionOverview | null | undefined;
  sceneEntityIds: readonly Id[];
  existingRelationPairs?: ReadonlySet<string> | readonly string[];
  existingPulseIds?: ReadonlySet<string> | readonly string[];
  lang?: 'zh' | 'en';
  /** Optional WorldIndex + viewer for final `leaksSecretIdentity` safety gate. */
  index?: WorldIndex;
  playerId?: Id | null;
  /** Hard-clamped to <= 320 characters. */
  maxChars?: number;
}

export interface MacroFactionBriefResult {
  text: string;
  communityIds: string[];
  bridgeIds: string[];
}

// -------------------------------------------------------------------------------------------------
// Genre-Agnostic Polarity & Naming Constants

const EPS = 1e-9;
const GAMMA = 1.0;
const LAMBDA_NEG = 1.25;
const HARD_NEG_THRESHOLD = 3.0 - EPS;
const MAX_PASSES = 12;
const MAX_LEVELS = 3;
const MEGA_ORG_SIZE = 24;
const CROWD_CAP = 24;
const MAX_CACHE_ENTRIES = 12;
const MAX_MACRO_BRIEF_CHARS = 320;
const MAX_ANCHOR_TEXT_CHARS = 120;
const MAX_UNCLUSTERED_PREVIEW = 40;

const ACTIVE_PULSE_STAGES: ReadonlySet<PulseStage> = new Set(['brewing', 'foreshadowed', 'escalating']);

const RESOLVED_HOSTILE_RE =
  /(?:化敌为友|冰释前嫌|言归于好|重归于好|握手言和|和解|不再敌对|曾经的敌|昔日敌|前宿敌|昔日宿敌|已和解|former\s+(?:enemy|rival|foe|adversary)|reconciled|made\s+peace|no\s+longer\s+(?:enemies|hostile|rivals))/i;

const STRONG_HOSTILE_RE =
  /(?:敌对|仇敌|死敌|宿敌|仇人|敌人|对手|劲敌|敌视|敌意|反目|决裂|背叛|叛徒|追杀|通缉|暗杀|冲突|对立|交恶|不和|厌恶|憎恨|怨恨|仇恨|积怨|吵翻|翻脸|围剿|猎杀|血仇|世仇|死仇|敌方|拔刀相向|\b(?:enem(?:y|ies)|hostil(?:e|ity)|rival(?:ry|s)?|nemesis|adversar(?:y|ies)|foe|grudge|vendetta|feud|betray(?:al|ed|er)?|traitor|conflict|oppos(?:e|ed|ing|ition)|assassin(?:at(?:e|ion))?|hunt(?:ed|ing)|estranged|hatred|bitter)\b)/i;

const MILD_HOSTILE_RE =
  /(?:监视|盯梢|猜忌|怀疑|防备|戒备|警惕|提防|隔阂|冷战|忌惮|排斥|不满|提心吊胆|疑心|\b(?:distrust(?:ed|ful)?|suspici(?:on|ous)|surveillance|wary|guarded|friction|tension|resent(?:ment|ful)?)\b)/i;

const STRONG_POSITIVE_RE =
  /(?:挚友|生死之交|过命之交|莫逆|知己|恋人|爱人|情侣|夫妻|伴侣|配偶|未婚[夫妻]|家人|亲人|血亲|亲属|兄妹|姐弟|兄弟|姐妹|父[子女]|母[子女]|师徒|师傅|师父|导师|弟子|徒弟|搭档|拍档|战友|盟友|同盟|心腹|主仆|效忠|共患难|同舟共济|生死与共|至亲|闺蜜|死党|\b(?:best\s+friend|close\s+friend|lover|partner|spouse|husband|wife|fianc[eé]e?|family|sibling|brother|sister|parent|mentor|apprentice|disciple|ally|allies|allied|comrade|confidant|sworn|loyal|guardian|devoted|intimate)\b)/i;

const MODERATE_POSITIVE_RE =
  /(?:朋友|好友|同伴|伙伴|队友|同事|同僚|同窗|同学|室友|邻居|上下级|上司|下属|部下|长官|首领|成员|合作|协作|共事|联络人|接头人|线人|支援|协助|信任|亲近|友好|熟人|旧识|同行者|同伙|护卫|幕僚|雇主|雇员|同门|师兄|师姐|师弟|师妹|前辈|后辈|社友|同好|\b(?:friend(?:ly)?|companion|teammate|colleague|coworker|classmate|roommate|neighbor|neighbour|superior|subordinate|commander|leader|member|cooperat(?:e|ing|ion|ive)|collaborat(?:e|ing|ion|or)|liaison|handler|informant|trusted|acquaintance|crew|associate|assistant|escort|bodyguard)\b)/i;

const INTIMATE_TENDENCY_RE =
  /(?:挚友|生死之交|过命之交|莫逆|知己|恋人|爱人|情侣|夫妻|伴侣|配偶|未婚[夫妻]|家人|亲人|血亲|亲属|兄妹|姐弟|兄弟|姐妹|父[子女]|母[子女]|师徒|心腹|闺蜜|死党|至亲|\b(?:best\s+friend|close\s+friend|lover|spouse|husband|wife|family|sibling|mentor|confidant|intimate)\b)/i;

const COLLEAGUE_TENDENCY_RE =
  /(?:同事|同僚|同窗|同学|上下级|上司|下属|部下|长官|首领|成员|共事|同门|师兄|师姐|师弟|师妹|雇主|雇员|幕僚|护卫|\b(?:colleague|coworker|classmate|superior|subordinate|commander|leader|member|associate|staff|crew)\b)/i;

const PLACE_PRED_RE =
  /(?:location|located|base|headquarters|hq|residence|home|district|area|place|at|所在|位于|驻地|据点|住所|地点|位置)/i;

const ROLE_HINT_PRED_RE =
  /^(?:role|title|occupation|position|rank|post|job|profession|duty|身份|职业|职务|头衔|职位|职级|身份定位)$/i;

// -------------------------------------------------------------------------------------------------
// Pure Utility Helpers

function cmpId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function shortHexHash(input: string): string {
  return shortHash(sha256(input));
}

function normId(idx: WorldIndex, id: Id): Id {
  if (!id) return '';
  if (id.startsWith('panel:')) return id;
  return playerIdentityId(idx, canonicalEntityId(idx, id));
}

function canonPair(a: Id, b: Id): [Id, Id] {
  return a < b ? [a, b] : [b, a];
}

function canonPairKey(a: Id, b: Id): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function isNeutralOrEmpty(bond: string): boolean {
  const s = String(bond ?? '').trim();
  return !s || neutralBond(s);
}

function truncateClean(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return text.slice(0, Math.max(0, maxLen));
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function toStringSet(src?: ReadonlySet<string> | readonly string[]): Set<string> {
  if (!src) return new Set();
  if (src instanceof Set) return new Set(src);
  return new Set(src as Iterable<string>);
}

function extractPanelRows(
  panel: CommunityGraphInput['panel'],
): readonly PanelRelation[] {
  if (!panel) return [];
  if (Array.isArray(panel)) return panel;
  return (panel as { rows?: readonly PanelRelation[] }).rows || [];
}

function classifyBond(bond: string): {
  polarity: 'neutral' | 'strong_pos' | 'mod_pos' | 'weak_pos' | 'mild_neg' | 'strong_neg';
  tendency: 'intimate' | 'ally' | 'colleague' | 'loose' | 'none';
} {
  const s = String(bond ?? '').trim();
  if (!s || neutralBond(s)) return { polarity: 'neutral', tendency: 'none' };

  const resolvedHostile = RESOLVED_HOSTILE_RE.test(s);
  if (!resolvedHostile) {
    if (STRONG_HOSTILE_RE.test(s)) return { polarity: 'strong_neg', tendency: 'none' };
    if (MILD_HOSTILE_RE.test(s)) return { polarity: 'mild_neg', tendency: 'none' };
  }

  let tendency: 'intimate' | 'ally' | 'colleague' | 'loose' = 'loose';
  if (INTIMATE_TENDENCY_RE.test(s)) tendency = 'intimate';
  else if (COLLEAGUE_TENDENCY_RE.test(s)) tendency = 'colleague';
  else if (STRONG_POSITIVE_RE.test(s) || MODERATE_POSITIVE_RE.test(s)) tendency = 'ally';

  if (STRONG_POSITIVE_RE.test(s)) return { polarity: 'strong_pos', tendency };
  if (MODERATE_POSITIVE_RE.test(s)) return { polarity: 'mod_pos', tendency };
  return { polarity: 'weak_pos', tendency };
}

function isRecordBlindVisible(
  idx: WorldIndex,
  recordId: string | undefined,
  player?: Id,
): boolean {
  if (!recordId) return true;
  const rec = idx.state.recordById.get(recordId);
  if (!rec) return true;
  return rec.visibility.mode !== 'secret' && playerVisible(idx, rec.visibility, player);
}

// -------------------------------------------------------------------------------------------------
// Internal Pair & Graph Structures (zero LivingWorld dependency!)

interface PairAccum {
  u: Id;
  v: Id;
  directPos: number;
  orgPos: number;
  coocPos: number;
  neg: number;
  posLabel: string;
  posSource: 'relation' | 'shared';
  negLabel: string;
  negSource: 'relation' | 'grudge';
  tendency: 'intimate' | 'ally' | 'colleague' | 'shared' | 'loose' | 'none';
  sharedOrgName?: string;
  coocCount: number;
  coocTitle?: string;
  hasNow: boolean;
}

interface SignedEdge {
  u: number;
  v: number;
  w: number;
  hardNeg?: boolean;
}

export interface CommunityGraphData {
  nodeIds: Id[];
  idToIdx: Map<Id, number>;
  panelNames: Map<Id, string>;
  pairs: Map<string, PairAccum>;
  posEdges: SignedEdge[];
  negEdges: SignedEdge[];
  visibleOrgs: VisibleOrgMembership[];
  inScopeOrgs: VisibleOrgMembership[];
  appearedCast: Set<Id>;
  personOrgNames: Map<Id, string[]>;
  commOfNode: Int32Array;
  communityMembers: Id[][];
  unclusteredIds: Id[];
  allowedInBlind: (id: Id) => boolean;
}

// -------------------------------------------------------------------------------------------------
// Blind Entity Gate (mirrors views.ts directory() + strict secret exclusion)

function makeBlindRoster(idx: WorldIndex, tick: number, player?: Id) {
  const s = idx.state;
  const pack = idx.pack;
  const privateCommits = new Set<string>();
  const visibleAppearanceIds = new Set<Id>();
  const visibleScenes: Occurrence[] = [];

  for (const o of s.occurrences.values()) {
    const rec = s.recordById.get(o.recordId);
    const oVis = o.visibility.mode !== 'secret' && playerVisible(idx, o.visibility, player);
    const rVis = !rec || (rec.visibility.mode !== 'secret' && playerVisible(idx, rec.visibility, player));
    if (!oVis || !rVis || !['gm', 'player'].includes(o.origin)) {
      privateCommits.add(o.commitId);
      continue;
    }
    if (o.time.lo > tick) continue;
    if (o.inProgressOf || rec?.evidenceKind !== 'direct') continue;
    visibleScenes.push(o);
    const shownIds = o.anonymous ? o.affected : [...o.actors, ...o.affected];
    for (const raw of shownIds) {
      const id = normId(idx, raw);
      if (id) visibleAppearanceIds.add(id);
    }
  }

  for (const e of s.runtimeEntities.values()) {
    const r = s.recordById.get(e.recordId);
    if (
      r &&
      r.visibility.mode !== 'secret' &&
      playerVisible(idx, r.visibility, player) &&
      privateCommits.has(r.commitId)
    ) {
      const nid = normId(idx, e.id);
      if (!visibleAppearanceIds.has(nid) && e.name.length >= 2 && idx.whoOne(e.name, { exact: true }) === e.id) {
        if (visibleScenes.some((o) => o.title.includes(e.name) || o.account.includes(e.name))) {
          visibleAppearanceIds.add(nid);
        }
      }
    }
  }

  const allowed = (rawId: Id): boolean => {
    if (!rawId) return false;
    if (rawId.startsWith('panel:')) return true;
    const id = normId(idx, rawId);
    const live = s.runtimeEntities.get(id) ?? s.runtimeEntities.get(rawId);
    if (live) {
      const rec = s.recordById.get(live.recordId);
      if (!rec) return true;
      if (rec.visibility.mode === 'secret' || !playerVisible(idx, rec.visibility, player)) return false;
      return rec.kind === 'persona_seed' || !privateCommits.has(rec.commitId) || visibleAppearanceIds.has(id);
    }
    const e = pack.entities.get(id) ?? pack.entities.get(rawId);
    return !!e && !e.source_refs.some((ref) => ref.startsWith('gate_'));
  };

  return { allowed, visibleAppearanceIds };
}

// -------------------------------------------------------------------------------------------------
// Fast Single-Pass Relation Resolver (exact match to relationshipMap + blind recordId visibility)

function packStageAt(
  state: WorldState,
  stages: readonly RelationStage[],
  beforeSeq = Infinity,
): { index: number; broken: boolean } {
  let index = -1;
  for (let i = 0; i < stages.length; i++) {
    const st = stages[i];
    if (st.from_event === null) {
      if (i === 0) index = 0;
      continue;
    }
    const d = state.dispositions.get(st.from_event);
    if (!d || d.seq >= beforeSeq) continue;
    if (d.disposition !== 'occurred') return { index, broken: true };
    index = i;
  }
  return { index, broken: false };
}

function stageToBody(st: RelationStage): RelationBody {
  return {
    bond: st.bond,
    views: st.views as RelationView[],
    ...(st.together ? { together: st.together } : {}),
  };
}

// -------------------------------------------------------------------------------------------------
// Phase 1 + 1.5 + 2: Deterministic Signed Louvain + Leiden-Style Positive BFS Refinement

function clusterSignedGraph(
  n: number,
  posEdges: readonly SignedEdge[],
  negEdges: readonly SignedEdge[],
): Int32Array {
  const origToSuper = new Int32Array(n);
  for (let i = 0; i < n; i++) origToSuper[i] = i;
  if (n < 2 || posEdges.length === 0) return origToSuper;

  let curN = n;
  let curPosEdges: SignedEdge[] = posEdges.slice();
  let curNegEdges: SignedEdge[] = negEdges.slice();
  let curSelfPos = new Float64Array(n);
  let curSelfNeg = new Float64Array(n);

  // Total positive weight 2m^+ stays invariant across all coarsening levels.
  let twoM = 0;
  for (let i = 0; i < curPosEdges.length; i++) twoM += 2 * curPosEdges[i].w;
  if (twoM <= EPS) return origToSuper;

  let prevObjective = -Infinity;

  for (let level = 0; level < MAX_LEVELS; level++) {
    // Build CSR for positive & negative adjacency on current super-graph
    const posDeg = new Int32Array(curN);
    for (let i = 0; i < curPosEdges.length; i++) {
      const e = curPosEdges[i];
      if (e.u === e.v) continue;
      posDeg[e.u]++;
      posDeg[e.v]++;
    }
    const posOffset = new Int32Array(curN + 1);
    for (let i = 0; i < curN; i++) posOffset[i + 1] = posOffset[i] + posDeg[i];
    const posTotal = posOffset[curN];
    const posNbr = new Int32Array(posTotal);
    const posW = new Float64Array(posTotal);
    const posCursor = new Int32Array(posOffset.subarray(0, curN));
    const kPos = new Float64Array(curSelfPos);
    for (let i = 0; i < curPosEdges.length; i++) {
      const e = curPosEdges[i];
      if (e.u === e.v) continue;
      const pu = posCursor[e.u]++;
      posNbr[pu] = e.v;
      posW[pu] = e.w;
      const pv = posCursor[e.v]++;
      posNbr[pv] = e.u;
      posW[pv] = e.w;
      kPos[e.u] += e.w;
      kPos[e.v] += e.w;
    }

    const negDeg = new Int32Array(curN);
    for (let i = 0; i < curNegEdges.length; i++) {
      const e = curNegEdges[i];
      if (e.u === e.v) continue;
      negDeg[e.u]++;
      negDeg[e.v]++;
    }
    const negOffset = new Int32Array(curN + 1);
    for (let i = 0; i < curN; i++) negOffset[i + 1] = negOffset[i] + negDeg[i];
    const negTotal = negOffset[curN];
    const negNbr = new Int32Array(negTotal);
    const negW = new Float64Array(negTotal);
    const negHard = new Uint8Array(negTotal);
    const negCursor = new Int32Array(negOffset.subarray(0, curN));
    for (let i = 0; i < curNegEdges.length; i++) {
      const e = curNegEdges[i];
      if (e.u === e.v) continue;
      const isHard = e.hardNeg || e.w >= HARD_NEG_THRESHOLD ? 1 : 0;
      const nu = negCursor[e.u]++;
      negNbr[nu] = e.v;
      negW[nu] = e.w;
      negHard[nu] = isHard;
      const nv = negCursor[e.v]++;
      negNbr[nv] = e.u;
      negW[nv] = e.w;
      negHard[nv] = isHard;
    }

    // Community state in typed arrays (zero per-node Map allocation in inner loop)
    const comm = new Int32Array(curN);
    const sigmaPos = new Float64Array(curN);
    const commSize = new Int32Array(curN);
    const commMinIdx = new Int32Array(curN);
    const commHead = new Int32Array(curN);
    const nodePrev = new Int32Array(curN);
    const nodeNext = new Int32Array(curN);
    const freeComms = new Int32Array(curN);
    let freeTop = 0;

    for (let i = 0; i < curN; i++) {
      comm[i] = i;
      sigmaPos[i] = kPos[i];
      commSize[i] = 1;
      commMinIdx[i] = i;
      commHead[i] = i;
      nodePrev[i] = -1;
      nodeNext[i] = -1;
    }

    const kPosTo = new Float64Array(curN);
    const kNegTo = new Float64Array(curN);
    const hardNegStamp = new Int32Array(curN);
    const touchedStamp = new Int32Array(curN);
    const cands = new Int32Array(curN);
    let stamp = 0;

    const removeNodeFromComm = (u: number, c: number) => {
      const prev = nodePrev[u];
      const next = nodeNext[u];
      if (prev >= 0) nodeNext[prev] = next;
      else commHead[c] = next;
      if (next >= 0) nodePrev[next] = prev;
      nodePrev[u] = -1;
      nodeNext[u] = -1;
      commSize[c]--;
      sigmaPos[c] -= kPos[u];
      if (commSize[c] === 0) {
        commMinIdx[c] = 0x7fffffff;
        sigmaPos[c] = 0;
        freeComms[freeTop++] = c;
      } else if (u === commMinIdx[c]) {
        let minId = 0x7fffffff;
        for (let x = commHead[c]; x >= 0; x = nodeNext[x]) {
          if (x < minId) minId = x;
        }
        commMinIdx[c] = minId;
      }
    };

    const addNodeToComm = (u: number, c: number) => {
      const oldHead = commHead[c];
      nodePrev[u] = -1;
      nodeNext[u] = oldHead;
      if (oldHead >= 0) nodePrev[oldHead] = u;
      commHead[c] = u;
      commSize[c]++;
      sigmaPos[c] += kPos[u];
      if (u < commMinIdx[c]) commMinIdx[c] = u;
      comm[u] = c;
    };

    // Phase 1: Bounded local modularity moves
    let anyMove = false;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let movedInPass = false;
      for (let u = 0; u < curN; u++) {
        const ku = kPos[u];
        if (ku <= EPS) continue;

        const curC = comm[u];
        removeNodeFromComm(u, curC);

        stamp++;
        let candCount = 0;

        // Collect candidate communities from positive neighbors
        for (let ei = posOffset[u]; ei < posOffset[u + 1]; ei++) {
          const v = posNbr[ei];
          const c = comm[v];
          if (touchedStamp[c] !== stamp) {
            touchedStamp[c] = stamp;
            kPosTo[c] = 0;
            kNegTo[c] = 0;
            cands[candCount++] = c;
          }
          kPosTo[c] += posW[ei];
        }

        // Ensure curC is stamped so we can compute stayScore accurately
        if (touchedStamp[curC] !== stamp) {
          touchedStamp[curC] = stamp;
          kPosTo[curC] = 0;
          kNegTo[curC] = 0;
        }

        // Accumulate negative weights & hard-cannot-link flags for touched communities
        for (let ei = negOffset[u]; ei < negOffset[u + 1]; ei++) {
          const v = negNbr[ei];
          const c = comm[v];
          if (touchedStamp[c] === stamp) {
            kNegTo[c] += negW[ei];
            if (negHard[ei]) hardNegStamp[c] = stamp;
          }
        }

        const stayBlocked = hardNegStamp[curC] === stamp;
        const stayScore = stayBlocked
          ? -Infinity
          : (kPosTo[curC] - (GAMMA * ku * sigmaPos[curC]) / twoM) - LAMBDA_NEG * kNegTo[curC];

        let bestC = curC;
        let bestScore = stayScore;
        let bestMinIdx = commSize[curC] === 0 ? u : commMinIdx[curC];

        // Allow moving into a fresh singleton community (score = 0) if staying is strictly negative
        if (commSize[curC] > 0 && freeTop > 0 && 0 - stayScore > EPS) {
          bestC = -1; // sentinel for empty singleton
          bestScore = 0;
          bestMinIdx = u;
        }

        for (let ci = 0; ci < candCount; ci++) {
          const c = cands[ci];
          if (c === curC) continue;
          if (hardNegStamp[c] === stamp) continue; // deadly enemies / active grudges NEVER merged
          const score = (kPosTo[c] - (GAMMA * ku * sigmaPos[c]) / twoM) - LAMBDA_NEG * kNegTo[c];
          const diff = score - bestScore;
          if (diff > EPS) {
            bestC = c;
            bestScore = score;
            bestMinIdx = commMinIdx[c];
          } else if (Math.abs(diff) <= EPS && bestC !== curC && commMinIdx[c] < bestMinIdx) {
            bestC = c;
            bestScore = score;
            bestMinIdx = commMinIdx[c];
          }
        }

        // Move strictly when bestScore beats stayScore by > EPS (deterministic & guaranteed monotonic)
        if (bestC !== curC && bestScore - stayScore > EPS) {
          let targetC = bestC;
          if (targetC === -1) {
            targetC = freeComms[--freeTop];
            commMinIdx[targetC] = u;
          } else if (commSize[targetC] === 0) {
            // Re-consume targetC if somehow empty (never happens for cand with positive neighbor)
            commMinIdx[targetC] = u;
          }
          addNodeToComm(u, targetC);
          movedInPass = true;
          anyMove = true;
        } else {
          // If curC was emptied and pushed onto freeComms, pop it back cleanly
          if (commSize[curC] === 0 && freeTop > 0 && freeComms[freeTop - 1] === curC) {
            freeTop--;
          }
          addNodeToComm(u, curC);
        }
      }
      if (!movedInPass) break;
    }

    // Phase 1.5: O(V + E_pos) Leiden-style positive connectivity refinement
    const visited = new Uint8Array(curN);
    const queue = new Int32Array(curN);
    const refined = new Int32Array(curN);
    let numRefined = 0;

    for (let start = 0; start < curN; start++) {
      if (visited[start]) continue;
      const cid = comm[start];
      const compId = numRefined++;
      let qHead = 0;
      let qTail = 0;
      visited[start] = 1;
      refined[start] = compId;
      queue[qTail++] = start;
      while (qHead < qTail) {
        const u = queue[qHead++];
        for (let ei = posOffset[u]; ei < posOffset[u + 1]; ei++) {
          const v = posNbr[ei];
          if (!visited[v] && comm[v] === cid) {
            visited[v] = 1;
            refined[v] = compId;
            queue[qTail++] = v;
          }
        }
      }
    }

    // Evaluate exact signed objective F(C) on refined partition
    const refSigma = new Float64Array(numRefined);
    let objNum = 0;
    for (let u = 0; u < curN; u++) {
      const c = refined[u];
      refSigma[c] += kPos[u];
      objNum += curSelfPos[u] - LAMBDA_NEG * curSelfNeg[u];
      for (let ei = posOffset[u]; ei < posOffset[u + 1]; ei++) {
        if (refined[posNbr[ei]] === c) objNum += posW[ei];
      }
      for (let ei = negOffset[u]; ei < negOffset[u + 1]; ei++) {
        if (refined[negNbr[ei]] === c) objNum -= LAMBDA_NEG * negW[ei];
      }
    }
    for (let c = 0; c < numRefined; c++) {
      const s = refSigma[c];
      if (s > 0) objNum -= (GAMMA * s * s) / twoM;
    }
    const objective = objNum / twoM;

    // Project original nodes into refined super-nodes
    for (let i = 0; i < n; i++) {
      origToSuper[i] = refined[origToSuper[i]];
    }

    if (!anyMove || numRefined === curN || level + 1 >= MAX_LEVELS) break;
    if (level > 0 && objective - prevObjective < 1e-6) break;
    prevObjective = objective;

    // Phase 2: Coarsen graph to super-nodes 0 .. numRefined - 1
    const nextSelfPos = new Float64Array(numRefined);
    const nextSelfNeg = new Float64Array(numRefined);
    for (let u = 0; u < curN; u++) {
      const cu = refined[u];
      nextSelfPos[cu] += curSelfPos[u];
      nextSelfNeg[cu] += curSelfNeg[u];
    }

    const posAgg = new Map<number, number>();
    const stride = numRefined;
    for (let i = 0; i < curPosEdges.length; i++) {
      const e = curPosEdges[i];
      const cu = refined[e.u];
      const cv = refined[e.v];
      if (cu === cv) {
        nextSelfPos[cu] += 2 * e.w;
      } else {
        const a = cu < cv ? cu : cv;
        const b = cu < cv ? cv : cu;
        const key = a * stride + b;
        posAgg.set(key, (posAgg.get(key) || 0) + e.w);
      }
    }

    const negAgg = new Map<number, { w: number; hard: boolean }>();
    for (let i = 0; i < curNegEdges.length; i++) {
      const e = curNegEdges[i];
      const cu = refined[e.u];
      const cv = refined[e.v];
      const isHard = !!(e.hardNeg || e.w >= HARD_NEG_THRESHOLD);
      if (cu === cv) {
        nextSelfNeg[cu] += 2 * e.w;
      } else {
        const a = cu < cv ? cu : cv;
        const b = cu < cv ? cv : cu;
        const key = a * stride + b;
        const prev = negAgg.get(key);
        if (prev) {
          prev.w += e.w;
          if (isHard) prev.hard = true;
        } else {
          negAgg.set(key, { w: e.w, hard: isHard });
        }
      }
    }

    const nextPosEdges: SignedEdge[] = [];
    for (const [key, w] of posAgg) {
      const a = Math.floor(key / stride);
      const b = key - a * stride;
      nextPosEdges.push({ u: a, v: b, w });
    }
    const nextNegEdges: SignedEdge[] = [];
    for (const [key, info] of negAgg) {
      const a = Math.floor(key / stride);
      const b = key - a * stride;
      nextNegEdges.push({ u: a, v: b, w: info.w, hardNeg: info.hard });
    }

    curN = numRefined;
    curPosEdges = nextPosEdges;
    curNegEdges = nextNegEdges;
    curSelfPos = nextSelfPos;
    curSelfNeg = nextSelfNeg;
  }

  return origToSuper;
}

// -------------------------------------------------------------------------------------------------
// Pure Community Graph Construction (physically takes ZERO LivingWorld input!)

export function buildCommunityGraph(input: {
  index: WorldIndex;
  tick?: number;
  scope: RelationshipScope;
  spoilers: boolean;
  includeCanonBase?: boolean;
  player?: Id;
  previous?: readonly LostTie[];
  panel?: CommunityGraphInput['panel'];
}): CommunityGraphData {
  const idx = input.index;
  const s = idx.state;
  const pack = idx.pack;
  const tick = input.tick ?? s.clock.lo;
  const scope = input.scope;
  const spoilers = input.spoilers;
  const includeCanonBase = !!input.includeCanonBase;
  const primaryPlayerId = input.player
    ? normId(idx, input.player)
    : idx.playerId
      ? normId(idx, idx.playerId)
      : undefined;

  const blindRoster = spoilers ? null : makeBlindRoster(idx, tick, primaryPlayerId);
  const allowedInBlind = (id: Id): boolean => (spoilers ? true : blindRoster!.allowed(id));

  const isPersonId = (id: Id): boolean => {
    if (!id) return false;
    if (id.startsWith('panel:')) return true;
    return idx.entityKind(id) === 'person';
  };

  const pairs = new Map<string, PairAccum>();
  const nodeSet = new Set<Id>();
  const appearedCast = new Set<Id>();
  const panelNames = new Map<Id, string>();

  if (primaryPlayerId && isPersonId(primaryPlayerId) && allowedInBlind(primaryPlayerId)) {
    appearedCast.add(primaryPlayerId);
    if (scope !== 'canon') nodeSet.add(primaryPlayerId);
  }

  // Runtime entities from persona_seed (visible player-created cast)
  for (const re of s.runtimeEntities.values()) {
    if (re.kind !== 'person') continue;
    const rec = s.recordById.get(re.recordId);
    if (rec?.kind === 'persona_seed' && (spoilers || isRecordBlindVisible(idx, re.recordId, primaryPlayerId))) {
      const nid = normId(idx, re.id);
      if (nid && allowedInBlind(nid)) appearedCast.add(nid);
    }
  }

  const getPair = (rawA: Id, rawB: Id): PairAccum | null => {
    const a = normId(idx, rawA);
    const b = normId(idx, rawB);
    if (!a || !b || a === b) return null;
    if (!isPersonId(a) || !isPersonId(b)) return null;
    if (!allowedInBlind(a) || !allowedInBlind(b)) return null;
    const [u, v] = canonPair(a, b);
    const key = `${u}|${v}`;
    let p = pairs.get(key);
    if (!p) {
      p = {
        u,
        v,
        directPos: 0,
        orgPos: 0,
        coocPos: 0,
        neg: 0,
        posLabel: '',
        posSource: 'relation',
        negLabel: '',
        negSource: 'relation',
        tendency: 'none',
        coocCount: 0,
        hasNow: false,
      };
      pairs.set(key, p);
    }
    nodeSet.add(u);
    nodeSet.add(v);
    return p;
  };

  const applyBondToPair = (p: PairAccum, bond: string, scale = 1.0) => {
    const cls = classifyBond(bond);
    if (cls.polarity === 'neutral') return;
    if (cls.polarity === 'strong_neg') {
      p.neg += 3.0 * scale;
      if (!p.negLabel) {
        p.negLabel = bond;
        p.negSource = 'relation';
      }
    } else if (cls.polarity === 'mild_neg') {
      p.neg += 1.8 * scale;
      if (!p.negLabel) {
        p.negLabel = bond;
        p.negSource = 'relation';
      }
    } else {
      const w = cls.polarity === 'strong_pos' ? 3.0 : cls.polarity === 'mod_pos' ? 2.0 : 0.8;
      p.directPos += w * scale;
      if (!p.posLabel) {
        p.posLabel = bond;
        p.posSource = 'relation';
      }
      if (cls.tendency !== 'none') {
        // Prefer richer tendency signal (intimate > colleague > ally > loose)
        if (
          p.tendency === 'none' ||
          p.tendency === 'loose' ||
          p.tendency === 'shared' ||
          cls.tendency === 'intimate'
        ) {
          p.tendency = cls.tendency;
        }
      }
    }
  };

  // 1. Collect visible shared co-occurrences (used in 'story' and 'shared' scopes, and for appearedCast)
  const coocMap = new Map<string, { u: Id; v: Id; count: number; latestTitle: string }>();
  if (scope === 'story' || scope === 'shared') {
    const occs = [...s.occurrences.values()]
      .filter((o) => (o.origin === 'player' || o.origin === 'gm') && (spoilers || o.time.lo <= tick))
      .sort((a, b) => b.time.lo - a.time.lo || b.seq - a.seq || cmpId(a.occurrenceId, b.occurrenceId));

    for (const o of occs) {
      if (!spoilers) {
        if (o.visibility.mode === 'secret' || !playerVisible(idx, o.visibility, primaryPlayerId)) continue;
        const rec = s.recordById.get(o.recordId);
        if (rec && (rec.visibility.mode === 'secret' || !playerVisible(idx, rec.visibility, primaryPlayerId))) {
          continue;
        }
        if ((o.visibility.mode === 'restricted' || rec?.visibility?.mode === 'restricted') && o.anonymous) {
          continue;
        }
      }
      const rawParticipants = !spoilers && o.anonymous ? o.affected : [...o.actors, ...o.affected];
      const ids = [
        ...new Set(rawParticipants.map((id) => normId(idx, id)).filter((id) => isPersonId(id) && allowedInBlind(id))),
      ].sort(cmpId);
      for (const id of ids) {
        appearedCast.add(id);
        if (scope === 'shared') nodeSet.add(id);
      }
      if (ids.length < 2) continue;

      const addCooc = (a: Id, b: Id) => {
        const [u, v] = canonPair(a, b);
        const k = `${u}|${v}`;
        const cur = coocMap.get(k);
        if (cur) cur.count++;
        else coocMap.set(k, { u, v, count: 1, latestTitle: o.title });
      };

      if (ids.length > CROWD_CAP) {
        if (primaryPlayerId && ids.includes(primaryPlayerId)) {
          for (const id of ids) {
            if (id !== primaryPlayerId) addCooc(primaryPlayerId, id);
          }
        }
      } else {
        for (let i = 0; i < ids.length; i++) {
          for (let j = i + 1; j < ids.length; j++) {
            addCooc(ids[i], ids[j]);
          }
        }
      }
    }
  }

  // 2. Scope-specific relation edges
  if (scope === 'canon') {
    // Include all allowed pack persons so unclustered reflects isolated pack characters cleanly
    for (const e of pack.entities.values()) {
      if (e.kind !== 'person') continue;
      const nid = normId(idx, e.id);
      if (nid && allowedInBlind(nid)) nodeSet.add(nid);
    }
    for (const r of pack.relations.values()) {
      const a = normId(idx, r.people[0]);
      const b = normId(idx, r.people[1]);
      if (!a || !b || a === b || !isPersonId(a) || !isPersonId(b) || !allowedInBlind(a) || !allowedInBlind(b)) {
        continue;
      }
      const stages = r.stages;
      let current = -1;
      for (let i = 0; i < stages.length; i++) {
        const st = stages[i];
        if (st.from_event === null ? i === 0 : s.dispositions.get(st.from_event)?.disposition === 'occurred') {
          current = i;
        }
      }
      if (current >= 0) {
        const st = stages[current];
        const p = getPair(a, b);
        if (p) {
          p.hasNow = true;
          applyBondToPair(p, st.bond, 1.0);
        }
      } else if (spoilers) {
        // Fallback to first future stage at 0.35x ONLY when spoilers === true and no 'now' stage exists
        for (let i = 0; i < stages.length; i++) {
          const st = stages[i];
          if (!isNeutralOrEmpty(st.bond)) {
            const p = getPair(a, b);
            if (p) applyBondToPair(p, st.bond, 0.35);
            break;
          }
        }
      }
    }
  } else if (scope === 'shared') {
    for (const item of coocMap.values()) {
      const p = getPair(item.u, item.v);
      if (!p) continue;
      p.coocCount = item.count;
      p.coocTitle = item.latestTitle;
      p.coocPos = Math.min(0.6, 0.2 * Math.log2(1 + item.count));
      if (p.tendency === 'none') p.tendency = 'shared';
    }
  } else {
    // scope === 'story'
    // Single-pass O(R) grouping of active runtime relation changes (filtering secret/invisible records in blind mode)
    const changesByPair = new Map<string, RelationEntry[]>();
    const rawRemovedPairs = new Set<string>();
    const invisiblePairs = new Set<string>();

    for (const c of s.relations) {
      if (c.event && s.dispositions.get(c.event)?.recordId !== c.eventRecord) continue;
      const a = normId(idx, c.people[0]);
      const b = normId(idx, c.people[1]);
      if (!a || !b || a === b) continue;
      const key = canonPairKey(a, b);
      if (!spoilers && !isRecordBlindVisible(idx, c.recordId, primaryPlayerId)) {
        invisiblePairs.add(key);
        continue;
      }
      let arr = changesByPair.get(key);
      if (!arr) {
        arr = [];
        changesByPair.set(key, arr);
      }
      arr.push(c);
    }

    const activeStoryRelPairs = new Set<string>();
    for (const [key, changes] of changesByPair) {
      const first = changes[0];
      const [u, v] = canonPair(normId(idx, first.people[0]), normId(idx, first.people[1]));
      const packRel = pack.relations.get(pairKey(first.people[0], first.people[1])) ?? pack.relations.get(key);
      const line = packRel ? packStageAt(s, packRel.stages, first.seq) : { index: -1, broken: false };
      let body: RelationBody | null = packRel && line.index >= 0 ? stageToBody(packRel.stages[line.index]) : null;
      for (const c of changes) {
        body = mergeRelation(body, c);
      }
      const last = changes[changes.length - 1];
      if (last.removed || !body) {
        rawRemovedPairs.add(key);
        continue;
      }
      activeStoryRelPairs.add(key);
      if (isPersonId(u) && allowedInBlind(u)) {
        appearedCast.add(u);
        nodeSet.add(u);
      }
      if (isPersonId(v) && allowedInBlind(v)) {
        appearedCast.add(v);
        nodeSet.add(v);
      }
      if (body.ended) continue;
      const p = getPair(u, v);
      if (p) {
        p.hasNow = true;
        applyBondToPair(p, body.bond, 1.0);
      }
    }

    // Lost public ties from `previous` (mirroring relationship-map.ts:336-345)
    const prevList = input.previous || [];
    for (let i = prevList.length - 1; i >= 0; i--) {
      const item = prevList[i];
      if (!item?.people || !item.bond) continue;
      const a = normId(idx, item.people[0]);
      const b = normId(idx, item.people[1]);
      if (!a || !b || a === b) continue;
      const key = canonPairKey(a, b);
      if (activeStoryRelPairs.has(key) || rawRemovedPairs.has(key) || invisiblePairs.has(key)) continue;
      if (!isPersonId(a) || !isPersonId(b) || !allowedInBlind(a) || !allowedInBlind(b)) continue;
      appearedCast.add(a);
      appearedCast.add(b);
      activeStoryRelPairs.add(key);
      const p = getPair(a, b);
      if (p) {
        p.hasNow = true;
        applyBondToPair(p, item.bond, 1.0);
      }
    }

    // Latest panel snapshot (`story` scope only)
    const panelRows = extractPanelRows(input.panel);
    if (primaryPlayerId && panelRows.length) {
      for (const item of panelRows) {
        const cleanName = String(item.name || '').trim();
        const nk = normalizeName(cleanName);
        if (!nk) continue;
        const resolved = idx.whoOne(cleanName, { exact: true, kind: 'person' });
        const targetId = resolved ? normId(idx, resolved) : `panel:${nk}`;
        if (!targetId || targetId === primaryPlayerId) continue;
        if (!allowedInBlind(targetId)) continue;
        const key = canonPairKey(primaryPlayerId, targetId);
        if (rawRemovedPairs.has(key) || invisiblePairs.has(key)) continue;

        if (targetId.startsWith('panel:')) panelNames.set(targetId, cleanName);
        else appearedCast.add(targetId);
        nodeSet.add(targetId);

        const p = getPair(primaryPlayerId, targetId);
        if (!p) continue;
        const aff = Number.isFinite(item.affinity) ? item.affinity : 0;
        const tr = Number.isFinite(item.trust) ? item.trust : 0;
        const bondStr = String(item.bond || '').trim();

        // If no existing story relation set bond yet, classify panel bond text too
        if (!activeStoryRelPairs.has(key) && bondStr) {
          applyBondToPair(p, bondStr, 1.0);
        }

        if (aff <= -15 || tr <= -15) {
          const panelNeg = Math.min(2.5, (Math.max(0, -aff) + Math.max(0, -tr)) / 40);
          p.neg += Math.max(0.35, panelNeg);
          if (!p.negLabel) {
            p.negLabel = !isNeutralOrEmpty(bondStr) ? bondStr : '敌意/戒备';
            p.negSource = 'relation';
          }
        } else if (
          aff >= 25 &&
          tr >= 15 &&
          p.neg === 0 &&
          (!isNeutralOrEmpty(bondStr) || (aff >= 40 && tr >= 30))
        ) {
          const panelPos = Math.min(1.5, ((aff + tr) / 2) / 60);
          p.directPos += panelPos;
          if (!p.posLabel && !isNeutralOrEmpty(bondStr)) {
            p.posLabel = bondStr;
            p.posSource = 'relation';
          }
          if (p.tendency === 'none' || p.tendency === 'loose' || p.tendency === 'shared') {
            p.tendency = 'ally';
          }
        }
      }
    }

    // Optional `includeCanonBase`: pack current non-ended relations among ALREADY-APPEARED story cast only
    if (includeCanonBase) {
      for (const r of pack.relations.values()) {
        const a = normId(idx, r.people[0]);
        const b = normId(idx, r.people[1]);
        if (!a || !b || a === b) continue;
        if (!appearedCast.has(a) || !appearedCast.has(b)) continue;
        const key = canonPairKey(a, b);
        if (activeStoryRelPairs.has(key) || rawRemovedPairs.has(key) || invisiblePairs.has(key)) continue;
        const line = packStageAt(s, r.stages);
        if (line.index < 0) continue;
        const st = r.stages[line.index];
        const p = getPair(a, b);
        if (p) {
          p.hasNow = true;
          applyBondToPair(p, st.bond, 1.0);
        }
      }
    }

    // Weak co-occurrence tie-breaker (<= 0.6) in story scope
    for (const item of coocMap.values()) {
      const p = getPair(item.u, item.v);
      if (!p) continue;
      p.coocCount = item.count;
      p.coocTitle = item.latestTitle;
      p.coocPos = Math.min(0.6, 0.2 * Math.log2(1 + item.count));
      if (p.tendency === 'none') p.tendency = 'shared';
    }
  }

  // 3. Active Grudges via `../hostility` (`story` / `shared` ONLY, NEVER `canon`)
  // User Refinement #2: pass explicit `visibleLinks` in !spoilers (never `undefined`),
  // verify `g.recordId` via `playerVisible`, and attach strictly to `(normId(holder), normId(target || player))`
  // — NEVER collapsing a grudge targeting a secret alter-ego onto the player's civilian node!
  if (scope === 'story' || scope === 'shared') {
    const allLinks = idx.identityLinksNow();
    const linksForGrudges = spoilers
      ? allLinks
      : allLinks.filter((l) => identityLinkVisible(idx, l, false, primaryPlayerId));
    const activeGrudges = grudgesNow(s, tick, linksForGrudges);
    for (const g of activeGrudges) {
      if (!spoilers && !isRecordBlindVisible(idx, g.recordId, primaryPlayerId)) continue;
      const holderId = normId(idx, g.holder);
      const targetId = g.target ? normId(idx, g.target) : primaryPlayerId;
      if (!holderId || !targetId || holderId === targetId) continue;
      if (!isPersonId(holderId) || !isPersonId(targetId)) continue;
      if (!allowedInBlind(holderId) || !allowedInBlind(targetId)) continue;

      appearedCast.add(holderId);
      appearedCast.add(targetId);
      const p = getPair(holderId, targetId);
      if (!p) continue;
      p.neg += 3.5;
      p.negLabel = g.why?.trim() || p.negLabel || '结怨';
      p.negSource = 'grudge';
    }
  }

  // 4. Visible Organization Co-Membership (`visibleOrgMemberships` single pass + mega-org guard S > 24)
  const visibleOrgs = visibleOrgMemberships(idx, tick, spoilers, primaryPlayerId);
  const inScopeOrgs: VisibleOrgMembership[] = [];
  const personOrgNames = new Map<Id, string[]>();

  // Pre-collect existing explicit positive pairs in canonical key order so mega-org boost is O(E_direct + S) and order-invariant
  const sortedExplicitKeys = [...pairs.keys()].sort(cmpId);
  const explicitPosPairs: PairAccum[] = [];
  for (let i = 0; i < sortedExplicitKeys.length; i++) {
    const p = pairs.get(sortedExplicitKeys[i])!;
    if (p.directPos > 0) explicitPosPairs.push(p);
  }

  for (const org of visibleOrgs) {
    // Seal #3: blind `story` (and `shared`) intersects org membership with in-scope appeared cast only!
    let members: Id[];
    let leaderId = org.leaderId;
    if (scope === 'story' || scope === 'shared') {
      const inCast = new Set(org.memberIds.filter((m) => appearedCast.has(m) && isPersonId(m) && allowedInBlind(m)));
      if (leaderId && appearedCast.has(leaderId) && isPersonId(leaderId) && allowedInBlind(leaderId)) {
        const alive = factAt(s, leaderId, 'alive', { tick });
        if (!(alive.known && alive.value === false)) inCast.add(leaderId);
      } else {
        leaderId = undefined;
      }
      members = [...inCast].sort(cmpId);
    } else {
      const allAllowed = new Set(org.memberIds.filter((m) => isPersonId(m) && allowedInBlind(m)));
      if (leaderId && isPersonId(leaderId) && allowedInBlind(leaderId)) {
        const alive = factAt(s, leaderId, 'alive', { tick });
        if (!(alive.known && alive.value === false)) allAllowed.add(leaderId);
      } else {
        leaderId = undefined;
      }
      members = [...allAllowed].sort(cmpId);
    }

    if (members.length === 0) continue;
    inScopeOrgs.push({
      orgId: org.orgId,
      orgName: org.orgName,
      ...(leaderId ? { leaderId } : {}),
      memberIds: members,
      ...(org.status ? { status: org.status } : {}),
    });

    for (const m of members) {
      nodeSet.add(m);
      let list = personOrgNames.get(m);
      if (!list) {
        list = [];
        personOrgNames.set(m, list);
      }
      list.push(org.orgName);
    }

    const S = members.length;
    if (S < 2) continue;

    // Mega-org guard: trigger when org size > 24 (never O(S^2) clique!)
    const totalVisibleOrgSize = Math.max(S, org.memberIds.length);
    if (totalVisibleOrgSize > MEGA_ORG_SIZE) {
      const dampW = 0.35 / Math.sqrt(totalVisibleOrgSize);
      const memberSet = new Set<Id>(members);
      // O(S) star from visible leader
      if (leaderId && memberSet.has(leaderId)) {
        for (const m of members) {
          if (m === leaderId) continue;
          const p = getPair(leaderId, m);
          if (!p) continue;
          p.orgPos += dampW;
          if (!p.sharedOrgName) p.sharedOrgName = org.orgName;
          if (p.tendency === 'none' || p.tendency === 'shared') p.tendency = 'colleague';
        }
      }
      // O(E_direct) boost on already-existing explicit positive pairs among co-members
      for (let i = 0; i < explicitPosPairs.length; i++) {
        const p = explicitPosPairs[i];
        if (memberSet.has(p.u) && memberSet.has(p.v)) {
          p.orgPos += dampW;
          if (!p.sharedOrgName) p.sharedOrgName = org.orgName;
        }
      }
    } else {
      const baseW = 2.2 / Math.sqrt(S);
      for (let i = 0; i < S; i++) {
        const u = members[i];
        const uLeader = !!leaderId && u === leaderId;
        for (let j = i + 1; j < S; j++) {
          const v = members[j];
          const p = getPair(u, v);
          if (!p) continue;
          const bonus = uLeader || (!!leaderId && v === leaderId) ? 0.4 : 0;
          p.orgPos += baseW + bonus;
          if (!p.sharedOrgName) p.sharedOrgName = org.orgName;
          if (p.tendency === 'none' || p.tendency === 'shared') p.tendency = 'colleague';
        }
      }
    }
  }

  // 5. Build canonical node list & Hard Signed Veto edge lists
  const nodeIds = [...nodeSet].sort(cmpId);
  const idToIdx = new Map<Id, number>();
  for (let i = 0; i < nodeIds.length; i++) idToIdx.set(nodeIds[i], i);

  const posEdges: SignedEdge[] = [];
  const negEdges: SignedEdge[] = [];

  // Iterate pairs in deterministic sorted key order
  const sortedPairKeys = [...pairs.keys()].sort(cmpId);
  for (let i = 0; i < sortedPairKeys.length; i++) {
    const p = pairs.get(sortedPairKeys[i])!;
    const uIdx = idToIdx.get(p.u);
    const vIdx = idToIdx.get(p.v);
    if (uIdx === undefined || vIdx === undefined) continue;

    if (p.neg > 0) {
      // HARD SIGNED VETO: zero out orgPos & coocPos, record negative edge, subtract neg from directPos
      p.orgPos = 0;
      p.coocPos = 0;
      negEdges.push({ u: uIdx, v: vIdx, w: p.neg, hardNeg: p.neg >= HARD_NEG_THRESHOLD });
      const effectivePos = p.directPos > p.neg ? p.directPos - p.neg : 0;
      if (effectivePos > EPS) {
        posEdges.push({ u: uIdx, v: vIdx, w: effectivePos });
      }
    } else {
      const effectivePos = p.directPos + p.orgPos + p.coocPos;
      if (effectivePos > EPS) {
        posEdges.push({ u: uIdx, v: vIdx, w: effectivePos });
      }
    }
  }

  // 6. Run deterministic 2-phase signed Louvain + Leiden-style positive connectivity refinement
  const commOfNode = clusterSignedGraph(nodeIds.length, posEdges, negEdges);

  const buckets = new Map<number, Id[]>();
  for (let i = 0; i < nodeIds.length; i++) {
    const cid = commOfNode[i];
    let list = buckets.get(cid);
    if (!list) {
      list = [];
      buckets.set(cid, list);
    }
    list.push(nodeIds[i]);
  }

  const communityMembers: Id[][] = [];
  const unclusteredIds: Id[] = [];
  for (const members of buckets.values()) {
    members.sort(cmpId);
    if (members.length >= 2) communityMembers.push(members);
    else for (const id of members) unclusteredIds.push(id);
  }
  unclusteredIds.sort(cmpId);

  return {
    nodeIds,
    idToIdx,
    panelNames,
    pairs,
    posEdges,
    negEdges,
    visibleOrgs,
    inScopeOrgs,
    appearedCast,
    personOrgNames,
    commOfNode,
    communityMembers,
    unclusteredIds,
    allowedInBlind,
  };
}

// -------------------------------------------------------------------------------------------------
// Living World Pulse Normalization & M20/M18 Blind-Safe Anchor Collection

function extractActivePulses(
  lw: CommunityLivingWorldInput,
  tick: number,
  dismissedSet: ReadonlySet<string>,
): WorldPulse[] {
  let raw: readonly WorldPulse[];
  if ('pulses' in lw && Array.isArray(lw.pulses)) {
    raw = lw.pulses;
  } else {
    // Pure replay over LivingWorldState.batches (ordered)
    const state = lw as LivingWorldState;
    const pulseMap = new Map<string, WorldPulse>();
    for (const batch of state.batches || []) {
      for (const op of batch.ops || []) {
        if (op.kind === 'upsert_pulse') {
          const prev = pulseMap.get(op.pulse.id);
          pulseMap.set(op.pulse.id, {
            ...op.pulse,
            createdTick: prev ? Math.min(prev.createdTick, op.pulse.createdTick) : op.pulse.createdTick,
          });
        } else if (op.kind === 'archive_pulse') {
          const prev = pulseMap.get(op.pulseId);
          if (prev) pulseMap.set(op.pulseId, { ...prev, stage: 'archived' });
        } else if (op.kind === 'discover_pulse') {
          const prev = pulseMap.get(op.pulseId);
          if (prev) pulseMap.set(op.pulseId, { ...prev, discoveredByPlayer: true });
        }
      }
    }
    raw = [...pulseMap.values()];
  }

  const out: WorldPulse[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    if (!p || !p.id || seen.has(p.id) || dismissedSet.has(p.id)) continue;
    seen.add(p.id);
    if (!ACTIVE_PULSE_STAGES.has(p.stage)) continue;
    if (p.expiresTick != null && p.expiresTick <= tick) continue;
    out.push(p);
  }
  out.sort((a, b) => b.updatedTick - a.updatedTick || cmpId(a.id, b.id));
  return out;
}

interface AdmittedPulse {
  id: string;
  tick: number;
  medium: string;
  headline: string;
  summary: string;
  normText: string;
  isPublic: boolean;
  accessOrgIds: Set<Id>;
  accessContactIds: Set<Id>;
  followed: boolean;
}

function collectAdmittedPulses(
  input: CommunityGraphInput,
  idx: WorldIndex,
  tick: number,
  primaryPlayerId: Id | undefined,
): AdmittedPulse[] {
  const lw = input.livingWorld;
  if (!lw || input.livingWorldMode === 'off' || input.nsfwMode) return [];

  const dismissedSet = toStringSet(input.dismissedPulseIds);
  const followedSet = toStringSet(input.followedPulseIds);
  if ('prefs' in lw && lw.prefs) {
    for (const id of lw.prefs.dismissedIds || []) dismissedSet.add(id);
    for (const id of lw.prefs.followedIds || []) followedSet.add(id);
  }

  const active = extractActivePulses(lw, tick, dismissedSet);
  if (!active.length) return [];

  const playerAccess = computePlayerAccess(
    idx,
    primaryPlayerId ?? null,
    input.playerProfile ?? null,
    input.activeGuise ?? null,
  );

  const admitted: AdmittedPulse[] = [];
  for (const p of active) {
    // STRICTLY NEVER reads p.secretTruth, PersonalAgenda, raw p.entityIds, or raw p.orgIds!
    let medium = '';
    let headline = '';
    let summary = '';
    let isPublic = false;
    let ok = false;
    const accessOrgIds = new Set<Id>();
    const accessContactIds = new Set<Id>();

    if (p.circleScoped) {
      const res = evaluateCircleAccess(p.circleScoped, playerAccess, idx, primaryPlayerId ?? null);
      if (res.allowed && !res.covertToActiveGuise) {
        medium = p.circleScoped.medium;
        headline = p.circleScoped.headline;
        summary = p.circleScoped.summary;
        isPublic = false;
        ok = true;
        for (const oid of p.circleScoped.access.orgIds || []) {
          const nid = normId(idx, oid);
          if (nid) accessOrgIds.add(nid);
        }
        for (const cid of p.circleScoped.access.contactIds || []) {
          const nid = normId(idx, cid);
          if (nid) accessContactIds.add(nid);
        }
      }
    }

    if (!ok && p.publicOpen && isValidPublicOpen(p.publicOpen, idx)) {
      medium = p.publicOpen.medium;
      headline = p.publicOpen.headline;
      summary = p.publicOpen.summary;
      isPublic = true;
      ok = true;
    }

    if (!ok) continue;

    const cleanMedium = sanitizeVectorExcerpt(medium);
    const cleanHeadline = sanitizeVectorExcerpt(headline);
    const cleanSummary = sanitizeVectorExcerpt(summary);
    if (!cleanMedium || !cleanHeadline || !cleanSummary) continue;

    const viewer = isPublic ? null : (primaryPlayerId ?? null);
    const rawLine = `${medium} ${headline} ${summary}`;
    const cleanLine = `${cleanMedium} ${cleanHeadline} ${cleanSummary}`;
    if (leaksSecretIdentity(rawLine, idx, viewer) || leaksSecretIdentity(cleanLine, idx, viewer)) {
      continue;
    }

    admitted.push({
      id: p.id,
      tick: p.updatedTick,
      medium: cleanMedium,
      headline: cleanHeadline,
      summary: cleanSummary,
      normText: normalizeName(`${cleanHeadline} ${cleanSummary}`),
      isPublic,
      accessOrgIds,
      accessContactIds,
      followed: followedSet.has(p.id),
    });
  }

  return admitted;
}

// -------------------------------------------------------------------------------------------------
// 12-Slot O(1) Composite LRU Cache

const overviewCache = new Map<string, FactionOverview>();

export function clearFactionOverviewCache(): void {
  overviewCache.clear();
}

function buildCacheKey(input: CommunityGraphInput, tick: number, primaryPlayerId: Id | undefined): string {
  const idx = input.index;
  const s = idx.state;
  const relLen = s.relations.length;
  const lastRel = relLen ? s.relations[relLen - 1] : null;
  const grLen = s.hostility.grudges.length;
  const lastGr = grLen ? s.hostility.grudges[grLen - 1] : null;
  const ilLen = s.identityLinks.length;
  const lastIl = ilLen ? s.identityLinks[ilLen - 1] : null;
  const recLen = s.records.length;
  const lastRecId = recLen ? s.records[recLen - 1].recordId : '';

  const panelRows = extractPanelRows(input.panel);
  const panelSig = panelRows.length
    ? panelRows.map((r) => `${r.name}:${r.affinity}:${r.trust}:${r.bond}`).join(';')
    : '';

  const prevList = input.previous || [];
  const prevSig = prevList.length
    ? prevList.map((r) => `${r.people[0]}|${r.people[1]}:${r.bond}`).join(';')
    : '';

  let lwSig = '';
  const lw = input.livingWorld;
  if (lw && input.livingWorldMode !== 'off' && !input.nsfwMode) {
    if ('revision' in lw && typeof lw.revision === 'string' && lw.revision) {
      lwSig = `rev:${lw.revision}`;
    } else if ('batches' in lw && Array.isArray(lw.batches)) {
      const bl = lw.batches.length;
      const lastB = bl ? lw.batches[bl - 1] : null;
      lwSig = `b:${bl}:${lastB?.id ?? ''}:${lastB?.tick ?? ''}:${lastB?.ops.length ?? 0}`;
      if (lw.prefs) {
        lwSig += `|p:${(lw.prefs.dismissedIds || []).join(',')}|${(lw.prefs.followedIds || []).join(',')}`;
      }
    } else if ('pulses' in lw && Array.isArray(lw.pulses)) {
      lwSig = `ps:${lw.pulses.map((p) => `${p.id}:${p.stage}:${p.updatedTick}`).join(',')}`;
    }
  }
  const disSig = input.dismissedPulseIds ? [...input.dismissedPulseIds].sort(cmpId).join(',') : '';
  const folSig = input.followedPulseIds ? [...input.followedPulseIds].sort(cmpId).join(',') : '';
  const originSig = input.origin ? `${input.origin.y}-${input.origin.m}-${input.origin.d}` : '';

  return [
    idx.pack.hash,
    input.baseStateHash ?? '',
    s.lastSeq,
    recLen,
    lastRecId,
    s.clock.lo,
    tick,
    s.facts.size,
    s.occurrences.size,
    s.dispositions.size,
    `${relLen}:${lastRel?.seq ?? 0}:${lastRel?.recordId ?? ''}:${lastRel?.bond ?? ''}`,
    `${grLen}:${lastGr?.seq ?? 0}:${lastGr?.recordId ?? ''}:${lastGr?.ended ?? ''}`,
    s.runtimeEntities.size,
    `${ilLen}:${lastIl?.seq ?? 0}:${lastIl?.recordId ?? ''}`,
    primaryPlayerId ?? '',
    playerIdentitySource(idx) ?? '',
    input.playerName ?? '',
    input.scope,
    input.spoilers ? '1' : '0',
    input.includeCanonBase ? '1' : '0',
    input.livingWorldMode ?? 'auto',
    input.nsfwMode ? '1' : '0',
    input.lang ?? 'zh',
    originSig,
    panelSig,
    prevSig,
    lwSig,
    disSig,
    folSig,
  ].join('\u001f');
}

function lruGet(key: string): FactionOverview | undefined {
  const hit = overviewCache.get(key);
  if (!hit) return undefined;
  overviewCache.delete(key);
  overviewCache.set(key, hit);
  return hit;
}

function lruSet(key: string, val: FactionOverview): void {
  if (overviewCache.has(key)) overviewCache.delete(key);
  else if (overviewCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = overviewCache.keys().next().value;
    if (oldest !== undefined) overviewCache.delete(oldest);
  }
  overviewCache.set(key, val);
}

// -------------------------------------------------------------------------------------------------
// Main Entry Point: buildFactionOverview(input)

function resolvePersonName(
  idx: WorldIndex,
  id: Id,
  primaryPlayerId: Id | undefined,
  playerName: string | undefined,
  panelNames: ReadonlyMap<Id, string>,
): string {
  if (id.startsWith('panel:')) return panelNames.get(id) || id.slice(6);
  if (primaryPlayerId && id === primaryPlayerId && playerName?.trim()) return playerName.trim();
  return idx.entityName(id);
}

function capBridgeList(
  bridges: readonly CommunityBridge[],
  maxTotal: number,
  quotaPerKind: number,
  maxPerPairKind: number,
): CommunityBridge[] {
  const conflicts = bridges.filter((b) => b.kind === 'conflict');
  const allies = bridges.filter((b) => b.kind === 'ally');
  const pairKindCount = new Map<string, number>();
  const picked = new Set<string>();
  const out: CommunityBridge[] = [];

  const take = (list: readonly CommunityBridge[], limit: number) => {
    let added = 0;
    for (const b of list) {
      if (added >= limit || out.length >= maxTotal) break;
      if (picked.has(b.id)) continue;
      const pk = `${b.communityA}|${b.communityB}|${b.kind}`;
      const cnt = pairKindCount.get(pk) || 0;
      if (cnt >= maxPerPairKind) continue;
      pairKindCount.set(pk, cnt + 1);
      picked.add(b.id);
      out.push(b);
      added++;
    }
  };

  take(conflicts, quotaPerKind);
  take(allies, quotaPerKind);
  // Backfill remaining slots cleanly when one polarity has fewer than quotaPerKind
  if (out.length < maxTotal) take(conflicts, maxTotal - out.length);
  if (out.length < maxTotal) take(allies, maxTotal - out.length);
  return out;
}

export function buildFactionOverview(input: CommunityGraphInput): FactionOverview {
  const idx = input.index;
  const s = idx.state;
  const tick = input.tick ?? s.clock.lo;
  const lang = input.lang ?? 'zh';
  const spoilers = input.spoilers;
  const scope = input.scope;
  const includeCanonBase = !!input.includeCanonBase;
  const origin = input.origin ?? null;
  const primaryPlayerId = input.player
    ? normId(idx, input.player)
    : idx.playerId
      ? normId(idx, idx.playerId)
      : undefined;

  const cacheKey = buildCacheKey(input, tick, primaryPlayerId);
  const cached = lruGet(cacheKey);
  if (cached) return cached;

  // Step 1: Pure deterministic community clustering (physically zero LivingWorld input)
  const graph = buildCommunityGraph({
    index: idx,
    tick,
    scope,
    spoilers,
    includeCanonBase,
    player: primaryPlayerId,
    previous: input.previous,
    panel: input.panel,
  });

  const personName = (id: Id) =>
    resolvePersonName(idx, id, primaryPlayerId, input.playerName, graph.panelNames);

  // Map each clustered member -> deterministic community ID
  const commIdByMember = new Map<Id, string>();
  const commMembersById = new Map<string, Id[]>();
  const clusteredSet = new Set<Id>();

  for (const members of graph.communityMembers) {
    const cid = `comm_${shortHexHash(members.join('|'))}`;
    commMembersById.set(cid, members);
    for (const m of members) {
      commIdByMember.set(m, cid);
      clusteredSet.add(m);
    }
  }

  // Step 2: Single-pass O(|facts|) scan for direct visible place facts + visible role hints
  const memberPlaces = new Map<Id, Set<Id>>();
  const memberRoleHints = new Map<Id, { pred: string; value: string }>();
  const viewerForLeak = primaryPlayerId ?? null;

  if (clusteredSet.size > 0) {
    for (const k of s.facts.keys()) {
      const sep = k.indexOf('|');
      if (sep <= 0) continue;
      const rawEnt = k.slice(0, sep);
      const pred = k.slice(sep + 1);
      const ent = normId(idx, rawEnt);
      if (!clusteredSet.has(ent)) continue;

      const isPlacePred =
        pred === 'location' ||
        (idx.pack.predicates.get(pred)?.value_type === 'entity_ref' &&
          PLACE_PRED_RE.test(`${pred} ${idx.pack.predicates.get(pred)?.description || ''}`));
      const isRolePred = ROLE_HINT_PRED_RE.test(pred);
      if (!isPlacePred && !isRolePred) continue;

      const f = factAt(s, rawEnt, pred, { tick });
      if (!f.known || typeof f.value !== 'string') continue;
      if (!spoilers && !isRecordBlindVisible(idx, f.supportRecordId, primaryPlayerId)) continue;

      if (isPlacePred) {
        const pid = normId(idx, f.value);
        if (pid && idx.entityKind(pid) === 'place' && graph.allowedInBlind(pid)) {
          let set = memberPlaces.get(ent);
          if (!set) {
            set = new Set();
            memberPlaces.set(ent, set);
          }
          set.add(pid);
        }
      } else if (isRolePred) {
        const prevRole = memberRoleHints.get(ent);
        if (!prevRole || cmpId(pred, prevRole.pred) < 0) {
          const cleanRole = truncateClean(sanitizeVectorExcerpt(f.value), 40);
          if (cleanRole && (spoilers || !leaksSecretIdentity(cleanRole, idx, viewerForLeak))) {
            memberRoleHints.set(ent, { pred, value: cleanRole });
          }
        }
      }
    }
  }

  // Step 3: Accumulate intra-community stats, per-member degrees, and raw cross-community bridge candidates
  interface TempComm {
    id: string;
    memberIds: Id[];
    memberSet: Set<Id>;
    hasPlayer: boolean;
    primaryOrgs: CommunityOrgStat[];
    allOrgStats: (CommunityOrgStat & { specificity: number })[];
    coreHubs: CommunityHub[];
    internalBondTendency: BondTendency;
    internalEdgeCount: number;
    internalConflictCount: number;
    cohesion: number;
    baseName: string;
    name: string;
    namingBasis: CommunityNamingBasis;
    namingSource: CommunityBrief['namingSource'];
  }

  const intraDeg = new Map<Id, number>();
  const intraW = new Map<Id, number>();
  const bridgeDeg = new Map<Id, number>();
  const bridgeW = new Map<Id, number>();
  const negDeg = new Map<Id, number>();

  interface IntraStats {
    posEdges: number;
    conflicts: number;
    intimate: number;
    ally: number;
    colleague: number;
    shared: number;
    loose: number;
  }
  const intraByComm = new Map<string, IntraStats>();
  for (const cid of commMembersById.keys()) {
    intraByComm.set(cid, { posEdges: 0, conflicts: 0, intimate: 0, ally: 0, colleague: 0, shared: 0, loose: 0 });
  }

  interface RawBridge {
    kind: BridgeKind;
    cA: string;
    cB: string;
    pA: Id;
    pB: Id;
    label: string;
    strength: number;
    source: CommunityBridge['source'];
  }
  const rawBridges: RawBridge[] = [];

  const incNum = (m: Map<Id, number>, id: Id, d: number) => m.set(id, (m.get(id) || 0) + d);

  const sortedPairKeysForStats = [...graph.pairs.keys()].sort(cmpId);
  for (let i = 0; i < sortedPairKeysForStats.length; i++) {
    const p = graph.pairs.get(sortedPairKeysForStats[i])!;
    const cU = commIdByMember.get(p.u);
    const cV = commIdByMember.get(p.v);
    if (p.neg > 0) {
      incNum(negDeg, p.u, 1);
      incNum(negDeg, p.v, 1);
    }

    const effPos = p.neg > 0 ? (p.directPos > p.neg ? p.directPos - p.neg : 0) : p.directPos + p.orgPos + p.coocPos;

    if (cU && cV && cU === cV) {
      const st = intraByComm.get(cU)!;
      if (p.neg > 0) st.conflicts++;
      if (effPos > EPS) {
        st.posEdges++;
        incNum(intraDeg, p.u, 1);
        incNum(intraDeg, p.v, 1);
        incNum(intraW, p.u, effPos);
        incNum(intraW, p.v, effPos);
        if (p.tendency === 'intimate') st.intimate++;
        else if (p.tendency === 'colleague') st.colleague++;
        else if (p.tendency === 'ally') st.ally++;
        else if (p.tendency === 'shared') st.shared++;
        else st.loose++;
      }
    } else if (cU && cV && cU !== cV) {
      const [cA, cB, pA, pB] = cU < cV ? [cU, cV, p.u, p.v] : [cV, cU, p.v, p.u];
      if (p.neg > 0) {
        incNum(bridgeDeg, p.u, 1);
        incNum(bridgeDeg, p.v, 1);
        incNum(bridgeW, p.u, p.neg);
        incNum(bridgeW, p.v, p.neg);
        const fallback = lang === 'en' ? 'Conflict' : '敌对冲突';
        rawBridges.push({
          kind: 'conflict',
          cA,
          cB,
          pA,
          pB,
          label: p.negLabel || fallback,
          strength: p.neg,
          source: p.negSource,
        });
      } else if (effPos > EPS) {
        incNum(bridgeDeg, p.u, 1);
        incNum(bridgeDeg, p.v, 1);
        incNum(bridgeW, p.u, effPos);
        incNum(bridgeW, p.v, effPos);
        let label = p.posLabel;
        let source: CommunityBridge['source'] = p.posSource;
        if (!label) {
          if (p.sharedOrgName) {
            label = lang === 'en' ? `Org: ${p.sharedOrgName}` : `同属：${p.sharedOrgName}`;
            source = 'relation';
          } else if (p.coocCount > 0) {
            label =
              p.coocTitle ||
              (lang === 'en' ? `Shared (${p.coocCount})` : `同场往来 (${p.coocCount}次)`);
            source = 'shared';
          } else {
            label = lang === 'en' ? 'Connected' : '往来联络';
          }
        }
        rawBridges.push({
          kind: 'ally',
          cA,
          cB,
          pA,
          pB,
          label,
          strength: effPos,
          source,
        });
      }
    }
  }

  // Visible cross-community identity link bridges (ONLY when spoilers === true OR l.secrecy === 'public';
  // NEVER secret/restricted in blind mode! Seal #1)
  for (const l of idx.identityLinksNow()) {
    if (!spoilers && l.secrecy !== 'public') continue;
    if (!identityLinkVisible(idx, l, spoilers, primaryPlayerId)) continue;
    const a = normId(idx, l.a);
    const b = normId(idx, l.b);
    const cU = commIdByMember.get(a);
    const cV = commIdByMember.get(b);
    if (!cU || !cV || cU === cV) continue;
    const [cA, cB, pA, pB] = cU < cV ? [cU, cV, a, b] : [cV, cU, b, a];
    const modeLabel =
      l.mode === 'same_body'
        ? lang === 'en'
          ? 'Same body'
          : '表里同身'
        : lang === 'en'
          ? 'Linked mind'
          : '神念同体';
    rawBridges.push({
      kind: 'ally',
      cA,
      cB,
      pA,
      pB,
      label: l.note?.trim() ? `${modeLabel} · ${l.note.trim()}` : modeLabel,
      strength: 2.5,
      source: 'identity',
    });
  }

  // Step 4: Pre-index org counts per community in O(totalMemberships) and build TempComm objects
  const orgById = new Map<Id, VisibleOrgMembership>();
  const orgMemberSets = new Map<Id, Set<Id>>();
  const orgCountsByComm = new Map<string, Map<Id, number>>();
  for (const org of graph.inScopeOrgs) {
    orgById.set(org.orgId, org);
    orgMemberSets.set(org.orgId, new Set(org.memberIds));
    for (const m of org.memberIds) {
      const cid = commIdByMember.get(m);
      if (!cid) continue;
      let mMap = orgCountsByComm.get(cid);
      if (!mMap) {
        mMap = new Map();
        orgCountsByComm.set(cid, mMap);
      }
      mMap.set(org.orgId, (mMap.get(org.orgId) || 0) + 1);
    }
  }

  const tempComms: TempComm[] = [];
  for (const [cid, memberIds] of commMembersById) {
    const memberSet = new Set<Id>(memberIds);
    const memberCount = memberIds.length;
    const hasPlayer = !!primaryPlayerId && memberSet.has(primaryPlayerId);

    // Org stats inside community
    const allOrgStats: (CommunityOrgStat & { specificity: number })[] = [];
    const leaderIdsInComm = new Set<Id>();
    const commOrgCounts = orgCountsByComm.get(cid);
    if (commOrgCounts) {
      for (const [orgId, count] of commOrgCounts) {
        const org = orgById.get(orgId)!;
        const coverage = Number((count / memberCount).toFixed(4));
        const specificity = count / Math.max(1, org.memberIds.length);
        const visibleLeader =
          org.leaderId && (scope === 'canon' || graph.appearedCast.has(org.leaderId)) ? org.leaderId : undefined;
        if (visibleLeader && memberSet.has(visibleLeader)) leaderIdsInComm.add(visibleLeader);
        allOrgStats.push({
          orgId: org.orgId,
          name: org.orgName,
          count,
          coverage,
          specificity,
          ...(visibleLeader ? { leaderId: visibleLeader, leaderName: personName(visibleLeader) } : {}),
        });
      }
    }
    allOrgStats.sort(
      (a, b) =>
        (Math.abs(b.coverage - a.coverage) > EPS ? b.coverage - a.coverage : 0) ||
        b.count - a.count ||
        (Math.abs(b.specificity - a.specificity) > EPS ? b.specificity - a.specificity : 0) ||
        cmpId(a.orgId, b.orgId),
    );
    const primaryOrgs: CommunityOrgStat[] = allOrgStats.slice(0, 3).map(({ specificity: _sp, ...rest }) => rest);

    // Core hubs (3-5)
    const hubCandidates = memberIds.map((id) => {
      const iDeg = intraDeg.get(id) || 0;
      const bDeg = bridgeDeg.get(id) || 0;
      const score = Number(((intraW.get(id) || 0) + (bridgeW.get(id) || 0)).toFixed(3));
      const isPlayer = !!primaryPlayerId && id === primaryPlayerId;
      const isLeader = leaderIdsInComm.has(id);
      // Prefer highest-ranked primaryOrg that includes this member (O(1) Set lookup)
      let orgHint: string | undefined;
      for (const po of allOrgStats) {
        if (orgMemberSets.get(po.orgId)?.has(id)) {
          orgHint = po.name;
          break;
        }
      }
      if (!orgHint) orgHint = graph.personOrgNames.get(id)?.[0];
      const roleHint = memberRoleHints.get(id)?.value;
      return {
        hub: {
          entityId: id,
          name: personName(id),
          isPlayer,
          intraDegree: iDeg,
          bridgeDegree: bDeg,
          hubScore: score,
          ...(orgHint ? { orgHint } : {}),
          ...(roleHint ? { roleHint } : {}),
        } as CommunityHub,
        isLeader,
      };
    });

    hubCandidates.sort(
      (a, b) =>
        (Math.abs(b.hub.hubScore - a.hub.hubScore) > EPS ? b.hub.hubScore - a.hub.hubScore : 0) ||
        Number(b.isLeader) - Number(a.isLeader) ||
        b.hub.intraDegree - a.hub.intraDegree ||
        b.hub.bridgeDegree - a.hub.bridgeDegree ||
        Number(b.hub.isPlayer) - Number(a.hub.isPlayer) ||
        cmpId(a.hub.entityId, b.hub.entityId),
    );
    const hubCap = Math.min(5, Math.max(3, Math.ceil(memberCount * 0.4)));
    const coreHubs = hubCandidates.slice(0, Math.min(memberCount, hubCap)).map((x) => x.hub);

    // Internal bond tendency & cohesion
    const ist = intraByComm.get(cid)!;
    const maxPossible = (memberCount * (memberCount - 1)) / 2;
    const cohesion = maxPossible > 0 ? Number(Math.min(1, ist.posEdges / maxPossible).toFixed(3)) : 0;

    let tendency: BondTendency = 'loose';
    if (ist.conflicts > 0 && ist.posEdges > 0 && ist.conflicts * 3 >= ist.posEdges) {
      tendency = 'mixed';
    } else if (ist.intimate > 0 && ist.intimate >= ist.ally && ist.intimate >= ist.colleague && ist.intimate * 3 >= ist.posEdges) {
      tendency = 'intimate';
    } else if (ist.ally > 0 && ist.colleague > 0 && ist.intimate > 0) {
      tendency = 'mixed';
    } else if (ist.ally > 0 && ist.ally >= ist.colleague && ist.ally >= ist.shared) {
      tendency = 'ally';
    } else if (ist.colleague > 0 && ist.colleague >= ist.shared) {
      tendency = 'colleague';
    } else if (ist.shared > 0 && ist.shared * 2 >= ist.posEdges) {
      tendency = 'shared';
    } else if (ist.intimate > 0 && (ist.ally > 0 || ist.colleague > 0)) {
      tendency = 'mixed';
    } else if (ist.intimate > 0) {
      tendency = 'intimate';
    } else if (ist.shared > 0) {
      tendency = 'shared';
    }

    tempComms.push({
      id: cid,
      memberIds,
      memberSet,
      hasPlayer,
      primaryOrgs,
      allOrgStats,
      coreHubs,
      internalBondTendency: tendency,
      internalEdgeCount: ist.posEdges,
      internalConflictCount: ist.conflicts,
      cohesion,
      baseName: '',
      name: '',
      namingBasis: 'hub',
      namingSource: { labels: [] },
    });
  }

  // Step 5: Compute global mega-places (>= 85% of >= 3 communities) & run Auto-Naming Ladder
  const megaPlaces = new Set<Id>();
  if (tempComms.length >= 3) {
    const placeCommHits = new Map<Id, number>();
    for (const c of tempComms) {
      const seenInComm = new Set<Id>();
      const counts = new Map<Id, number>();
      for (const m of c.memberIds) {
        const ps = memberPlaces.get(m);
        if (!ps) continue;
        for (const pid of ps) counts.set(pid, (counts.get(pid) || 0) + 1);
      }
      for (const [pid, cnt] of counts) {
        if (cnt >= 2 && cnt / c.memberIds.length >= 0.4) seenInComm.add(pid);
      }
      for (const pid of seenInComm) placeCommHits.set(pid, (placeCommHits.get(pid) || 0) + 1);
    }
    for (const [pid, hits] of placeCommHits) {
      if (hits / tempComms.length >= 0.85) megaPlaces.add(pid);
    }
  }

  const yourCircleLabel = lang === 'en' ? 'Your circle' : '你所在圈子';
  const genericCircleLabel = lang === 'en' ? 'Faction circle' : '关联势力圈';

  const pickSafeHubFallback = (c: TempComm): { name: string; source: CommunityBrief['namingSource'] } => {
    const formatHub = (hubName: string) =>
      lang === 'en' ? `${hubName}'s circle` : `${hubName}周围`;

    if (c.hasPlayer) {
      const playerHub = c.coreHubs.find((h) => h.isPlayer);
      const playerTotalDeg = playerHub ? playerHub.intraDegree + playerHub.bridgeDegree : 0;
      const nonPlayers = c.coreHubs.filter((h) => !h.isPlayer);
      // Prefer a visible non-player hub unless the player is strictly the sole hub (player deg >= 2 and every non-player is a deg <= 1 leaf)
      const hasMultiDegNonPlayer = nonPlayers.some((h) => h.intraDegree + h.bridgeDegree >= 2);
      const playerIsSoleHub = nonPlayers.length === 0 || (playerTotalDeg >= 2 && !hasMultiDegNonPlayer);

      if (!playerIsSoleHub) {
        const orderedNonPlayers = hasMultiDegNonPlayer
          ? nonPlayers.filter((h) => h.intraDegree + h.bridgeDegree >= 2)
          : nonPlayers;
        for (const h of orderedNonPlayers) {
          const cand = formatHub(h.name);
          if (spoilers || !leaksSecretIdentity(cand, idx, viewerForLeak)) {
            return { name: cand, source: { labels: [h.name], hubId: h.entityId } };
          }
        }
      }
      return {
        name: yourCircleLabel,
        source: { labels: [yourCircleLabel], ...(primaryPlayerId ? { hubId: primaryPlayerId } : {}) },
      };
    }

    for (const h of c.coreHubs) {
      const cand = formatHub(h.name);
      if (spoilers || !leaksSecretIdentity(cand, idx, viewerForLeak)) {
        return { name: cand, source: { labels: [h.name], hubId: h.entityId } };
      }
    }
    return { name: genericCircleLabel, source: { labels: [genericCircleLabel] } };
  };

  for (const c of tempComms) {
    // Tier 1: Dominant visible org (hitCount >= 2 && coverage >= 0.40)
    const qualifyingOrgs = c.allOrgStats.filter((o) => o.count >= 2 && o.coverage >= 0.4);
    let named = false;

    if (qualifyingOrgs.length >= 1) {
      const top1 = qualifyingOrgs[0];
      const top2 = qualifyingOrgs[1];
      if (top2 && top1.coverage - top2.coverage <= 0.1 + EPS) {
        const pairName = `${top1.name} / ${top2.name}`;
        if (spoilers || !leaksSecretIdentity(pairName, idx, viewerForLeak)) {
          c.namingBasis = 'org_pair';
          c.baseName = pairName;
          c.namingSource = { labels: [top1.name, top2.name], orgIds: [top1.orgId, top2.orgId] };
          named = true;
        }
      }
      if (!named && (spoilers || !leaksSecretIdentity(top1.name, idx, viewerForLeak))) {
        c.namingBasis = 'org';
        c.baseName = top1.name;
        c.namingSource = { labels: [top1.name], orgIds: [top1.orgId] };
        named = true;
      }
    }

    // Tier 2: Shared direct visible place (>= 40% & >= 2, excluding mega-places)
    if (!named) {
      const placeCounts = new Map<Id, number>();
      for (const m of c.memberIds) {
        const ps = memberPlaces.get(m);
        if (!ps) continue;
        for (const pid of ps) {
          if (!megaPlaces.has(pid)) placeCounts.set(pid, (placeCounts.get(pid) || 0) + 1);
        }
      }
      const placeCands = [...placeCounts.entries()]
        .filter(([, cnt]) => cnt >= 2 && cnt / c.memberIds.length >= 0.4)
        .sort((a, b) => b[1] - a[1] || cmpId(a[0], b[0]));

      for (const [placeId] of placeCands) {
        const placeName = idx.entityName(placeId);
        const cand = lang === 'en' ? `${placeName} circle` : `${placeName}圈`;
        if (spoilers || !leaksSecretIdentity(cand, idx, viewerForLeak)) {
          c.namingBasis = 'location';
          c.baseName = cand;
          c.namingSource = { labels: [placeName], placeId };
          named = true;
          break;
        }
      }
    }

    // Tier 3: Hub fallback (User Refinement #3: clean player naming + leaksSecretIdentity gate)
    if (!named) {
      const fb = pickSafeHubFallback(c);
      c.namingBasis = 'hub';
      c.baseName = fb.name;
      c.namingSource = fb.source;
    }
    c.name = c.baseName;
  }

  // Deterministic pre-sort so collision disambiguation is 100% order-independent
  const tempBridgeCounts = new Map<string, number>();
  for (const rb of rawBridges) {
    tempBridgeCounts.set(rb.cA, (tempBridgeCounts.get(rb.cA) || 0) + 1);
    tempBridgeCounts.set(rb.cB, (tempBridgeCounts.get(rb.cB) || 0) + 1);
  }
  tempComms.sort(
    (a, b) =>
      Number(b.hasPlayer) - Number(a.hasPlayer) ||
      b.memberIds.length - a.memberIds.length ||
      (tempBridgeCounts.get(b.id) || 0) - (tempBridgeCounts.get(a.id) || 0) ||
      cmpId(a.id, b.id),
  );

  // Disambiguate colliding base names cleanly + run blind exit guard
  const byBaseName = new Map<string, TempComm[]>();
  for (const c of tempComms) {
    let arr = byBaseName.get(c.baseName);
    if (!arr) {
      arr = [];
      byBaseName.set(c.baseName, arr);
    }
    arr.push(c);
  }

  for (const [base, group] of byBaseName) {
    if (group.length < 2) continue;
    const usedFinal = new Set<string>();
    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const hubPick =
        c.coreHubs.find((h) => !h.isPlayer && !base.includes(h.name)) ??
        c.coreHubs.find((h) => !h.isPlayer) ??
        c.coreHubs[0];
      let disambig = hubPick
        ? hubPick.isPlayer
          ? lang === 'en'
            ? 'You'
            : '你'
          : hubPick.name
        : `#${i + 1}`;
      let candidate = lang === 'en' ? `${base} (${disambig})` : `${base}（${disambig}侧）`;
      if (!spoilers && leaksSecretIdentity(candidate, idx, viewerForLeak)) {
        disambig = `#${i + 1}`;
        candidate = lang === 'en' ? `${base} (${disambig})` : `${base}（${disambig}）`;
      }
      if (usedFinal.has(candidate)) {
        disambig = `${disambig} #${i + 1}`;
        candidate = lang === 'en' ? `${base} (${disambig})` : `${base}（${disambig}）`;
      }
      usedFinal.add(candidate);
      c.name = candidate;
      c.namingSource = { ...c.namingSource, disambiguator: disambig };
    }
  }

  // Final blind exit guard on every community name (User Refinement #3)
  if (!spoilers) {
    const seenSafe = new Set<string>();
    for (let i = 0; i < tempComms.length; i++) {
      const c = tempComms[i];
      if (leaksSecretIdentity(c.name, idx, viewerForLeak)) {
        const baseFallback = c.hasPlayer ? yourCircleLabel : genericCircleLabel;
        let safeName = baseFallback;
        if (seenSafe.has(safeName)) safeName = `${baseFallback} #${i + 1}`;
        c.name = safeName;
        c.namingBasis = 'hub';
        c.namingSource = { labels: [safeName] };
      }
      seenSafe.add(c.name);
    }
  }

  const commNameById = new Map<string, string>();
  for (const c of tempComms) commNameById.set(c.id, c.name);

  // Step 6: Finalize CommunityBridge items with blind exit guard on labels
  const allBridges: CommunityBridge[] = [];
  const seenBridgeId = new Set<string>();

  for (const rb of rawBridges) {
    const id = `${rb.cA}|${rb.cB}|${rb.pA}|${rb.pB}|${rb.kind}`;
    if (seenBridgeId.has(id)) continue;
    seenBridgeId.add(id);

    let cleanLabel = truncateClean(sanitizeVectorExcerpt(rb.label), 48);
    const genericLabel =
      rb.kind === 'conflict'
        ? lang === 'en'
          ? 'Conflict'
          : '敌对冲突'
        : lang === 'en'
          ? 'Connected'
          : '往来联络';
    if (!cleanLabel) cleanLabel = genericLabel;
    if (!spoilers && leaksSecretIdentity(cleanLabel, idx, viewerForLeak)) {
      cleanLabel = genericLabel;
    }

    allBridges.push({
      id,
      kind: rb.kind,
      communityA: rb.cA,
      communityB: rb.cB,
      communityAName: commNameById.get(rb.cA) || rb.cA,
      communityBName: commNameById.get(rb.cB) || rb.cB,
      personA: rb.pA,
      personB: rb.pB,
      personAName: personName(rb.pA),
      personBName: personName(rb.pB),
      label: cleanLabel,
      strength: Number(rb.strength.toFixed(3)),
      source: rb.source,
    });
  }

  allBridges.sort(
    (a, b) =>
      (a.kind === 'conflict' ? 0 : 1) - (b.kind === 'conflict' ? 0 : 1) ||
      (Math.abs(b.strength - a.strength) > EPS ? b.strength - a.strength : 0) ||
      cmpId(a.id, b.id),
  );

  const bridgesByComm = new Map<string, CommunityBridge[]>();
  for (const c of tempComms) bridgesByComm.set(c.id, []);
  for (const b of allBridges) {
    bridgesByComm.get(b.communityA)?.push(b);
    bridgesByComm.get(b.communityB)?.push(b);
  }

  // Step 7: Dynamic Recent Anchors (1-2 visible occurrences + up to 1 admitted Living World pulse)
  const occAnchorsByComm = new Map<string, CommunityAnchor[]>();
  const pulseAnchorsByComm = new Map<string, CommunityAnchor[]>();
  for (const c of tempComms) {
    occAnchorsByComm.set(c.id, []);
    pulseAnchorsByComm.set(c.id, []);
  }

  if (tempComms.length > 0) {
    // 7a. Occurrence anchors (Seal #5: reuse isOccurrenceVectorEligible in blind mode, NEVER match o.actors when o.anonymous)
    const playerIdSet = buildPlayerIdSet(idx, primaryPlayerId);
    const sortedOccs = [...s.occurrences.values()].sort(
      (a, b) => b.time.lo - a.time.lo || b.seq - a.seq || cmpId(a.occurrenceId, b.occurrenceId),
    );
    let commsNeedingOcc = tempComms.length;

    for (const o of sortedOccs) {
      if (commsNeedingOcc <= 0) break;
      if (o.time.lo > tick) continue;

      let tag = '';
      let text = '';
      let matchedIds: Id[];

      if (!spoilers) {
        const res = isOccurrenceVectorEligible(o, idx, playerIdSet, primaryPlayerId);
        if (!res.ok) continue;
        tag = res.tag;
        const cleanTitle = sanitizeVectorExcerpt(o.title);
        const cleanAccount = sanitizeVectorExcerpt(o.account);
        text = truncateClean(`${cleanTitle} — ${cleanAccount}`, MAX_ANCHOR_TEXT_CHARS);
        if (leaksSecretIdentity(`${tag} ${text}`, idx, viewerForLeak)) continue;
        matchedIds = (o.anonymous ? o.affected : [...o.actors, ...o.affected]).map((id) => normId(idx, id));
      } else {
        if (!['player', 'gm', 'intervention', 'canon'].includes(o.origin)) continue;
        const cleanTitle = sanitizeVectorExcerpt(o.title);
        const cleanAccount = sanitizeVectorExcerpt(o.account);
        if (!cleanTitle || !cleanAccount) continue;
        tag = sanitizeVectorExcerpt(epistemicRecallTag(o));
        text = truncateClean(`${cleanTitle} — ${cleanAccount}`, MAX_ANCHOR_TEXT_CHARS);
        matchedIds = [...o.actors, ...o.affected].map((id) => normId(idx, id));
      }

      const hitComms = new Set<string>();
      for (const id of matchedIds) {
        const cid = commIdByMember.get(id);
        if (cid) hitComms.add(cid);
      }
      for (const cid of hitComms) {
        const arr = occAnchorsByComm.get(cid)!;
        if (arr.length >= 2) continue;
        arr.push({
          kind: 'occurrence',
          id: o.occurrenceId,
          tick: o.time.lo,
          timeLabel: formatTick(o.time.lo, origin),
          tag,
          text,
        });
        if (arr.length === 2) commsNeedingOcc--;
      }
    }

    // 7b. Living World pulse anchors (Seal #6: M20-gated publicOpen / non-covert circleScoped, matched ONLY via admitted text or circle access!)
    const admittedPulses = collectAdmittedPulses(input, idx, tick, primaryPlayerId);
    if (admittedPulses.length > 0) {
      // Pre-build visible match tokens per community (member names len >= 2 + primary org names len >= 2)
      const commMatchData = tempComms.map((c) => {
        const nameTokens: string[] = [];
        const tokenSet = new Set<string>();
        const addName = (raw: string) => {
          const nk = normalizeName(raw);
          if (nk.length >= 2 && !tokenSet.has(nk)) {
            tokenSet.add(nk);
            nameTokens.push(nk);
          }
        };
        for (const m of c.memberIds) addName(personName(m));
        for (const org of c.primaryOrgs) addName(org.name);
        const orgIdSet = new Set<Id>(c.allOrgStats.map((o) => o.orgId));
        return { comm: c, nameTokens, orgIdSet };
      });

      // Sort pulses: followed first, then newest updatedTick, then id
      const orderedPulses = [...admittedPulses].sort(
        (a, b) => Number(b.followed) - Number(a.followed) || b.tick - a.tick || cmpId(a.id, b.id),
      );

      for (const p of orderedPulses) {
        const tag = lang === 'en' ? `[Rumor·${p.medium}]` : `[风闻·${p.medium}]`;
        const text = truncateClean(`${p.headline} — ${p.summary}`, MAX_ANCHOR_TEXT_CHARS);
        if (!spoilers && leaksSecretIdentity(`${tag} ${text}`, idx, viewerForLeak)) continue;

        for (const cm of commMatchData) {
          const arr = pulseAnchorsByComm.get(cm.comm.id)!;
          if (arr.length >= 1) continue;

          let matched = false;
          // Admitted circleScoped access org/contact match
          if (!p.isPublic) {
            for (const oid of p.accessOrgIds) {
              if (cm.orgIdSet.has(oid)) {
                matched = true;
                break;
              }
            }
            if (!matched) {
              for (const cid of p.accessContactIds) {
                if (cm.comm.memberSet.has(cid)) {
                  matched = true;
                  break;
                }
              }
            }
          }
          // Admitted visible text match (headline + summary ONLY)
          if (!matched && p.normText) {
            for (let ti = 0; ti < cm.nameTokens.length; ti++) {
              if (p.normText.includes(cm.nameTokens[ti])) {
                matched = true;
                break;
              }
            }
          }
          if (!matched) continue;

          arr.push({
            kind: 'pulse',
            id: p.id,
            tick: p.tick,
            timeLabel: formatTick(p.tick, origin),
            tag,
            text,
            ...(p.followed ? { followed: true } : {}),
          });
        }
      }
    }
  }

  // Step 8: Assemble final sorted CommunityBrief[]
  const communities: CommunityBrief[] = tempComms.map((c, idxRank) => {
    const touching = bridgesByComm.get(c.id) || [];
    const cappedBridges = capBridgeList(touching, 6, 3, 2);
    const anchors = [
      ...(occAnchorsByComm.get(c.id) || []),
      ...(pulseAnchorsByComm.get(c.id) || []),
    ].sort((a, b) => b.tick - a.tick || cmpId(a.id, b.id));

    return {
      id: c.id,
      name: c.name,
      namingBasis: c.namingBasis,
      namingSource: c.namingSource,
      colorIndex: idxRank % 8,
      memberCount: c.memberIds.length,
      memberIds: c.memberIds,
      hasPlayer: c.hasPlayer,
      primaryOrgs: c.primaryOrgs,
      coreHubs: c.coreHubs,
      internalBondTendency: c.internalBondTendency,
      internalEdgeCount: c.internalEdgeCount,
      internalConflictCount: c.internalConflictCount,
      cohesion: c.cohesion,
      bridges: cappedBridges,
      totalBridgeCount: touching.length,
      recentAnchors: anchors,
    };
  });

  // Step 9: Assemble UnclusteredPerson list, global bridges, stats, and blind-safe revision digest
  const allUnclustered: UnclusteredPerson[] = graph.unclusteredIds.map((id) => {
    const orgHint = graph.personOrgNames.get(id)?.[0];
    return {
      entityId: id,
      name: personName(id),
      isPlayer: !!primaryPlayerId && id === primaryPlayerId,
      ...(orgHint ? { orgHint } : {}),
      negativeEdgeCount: negDeg.get(id) || 0,
    };
  });
  allUnclustered.sort(
    (a, b) =>
      Number(b.isPlayer) - Number(a.isPlayer) ||
      b.negativeEdgeCount - a.negativeEdgeCount ||
      cmpId(a.entityId, b.entityId),
  );

  const globalBridges = capBridgeList(allBridges, 24, 12, 2);
  let allyBridges = 0;
  let conflictBridges = 0;
  for (const b of allBridges) {
    if (b.kind === 'conflict') conflictBridges++;
    else allyBridges++;
  }

  let clusteredPeople = 0;
  for (const c of communities) clusteredPeople += c.memberCount;

  // Compute deterministic revision strictly from visible output so secret pack/state data
  // NEVER causes a side-channel diff in blind mode (bit-for-bit parity!).
  const revPayload = [
    scope,
    spoilers ? '1' : '0',
    includeCanonBase ? '1' : '0',
    lang,
    communities.map((c) => `${c.id}:${c.name}:${c.memberCount}:${c.totalBridgeCount}:${c.recentAnchors.map((a) => a.id).join(',')}`).join(';'),
    globalBridges.map((b) => `${b.id}:${b.label}`).join(';'),
    allUnclustered.map((u) => `${u.entityId}:${u.negativeEdgeCount}`).join(','),
  ].join('|');

  const overview: FactionOverview = {
    scope,
    spoilers,
    includeCanonBase,
    revision: shortHexHash(revPayload),
    communities,
    bridges: globalBridges,
    totalBridgeCount: allBridges.length,
    unclustered: {
      count: allUnclustered.length,
      preview: allUnclustered.slice(0, MAX_UNCLUSTERED_PREVIEW),
    },
    stats: {
      communityCount: communities.length,
      clusteredPeople,
      unclusteredPeople: allUnclustered.length,
      allyBridges,
      conflictBridges,
    },
  };

  lruSet(cacheKey, overview);
  return overview;
}

// -------------------------------------------------------------------------------------------------
// Conditional <= 320-Char Macro Faction Brief Formatter (0-cost, blind-safe, deduplicated)

export function buildMacroFactionBrief(input: MacroFactionBriefInput): MacroFactionBriefResult {
  const empty: MacroFactionBriefResult = { text: '', communityIds: [], bridgeIds: [] };
  const overview = input.overview;
  if (!overview || overview.spoilers || overview.communities.length < 2) return empty;
  if (!input.sceneEntityIds?.length) return empty;

  const lang = input.lang ?? 'zh';
  const maxChars = Math.min(MAX_MACRO_BRIEF_CHARS, Math.max(0, Math.trunc(input.maxChars ?? MAX_MACRO_BRIEF_CHARS)));
  if (maxChars < 24) return empty;

  const idx = input.index;
  const viewerId = input.playerId ?? idx?.playerId ?? null;

  // Canonicalize scene entity IDs
  const sceneSet = new Set<Id>();
  for (const raw of input.sceneEntityIds) {
    if (!raw) continue;
    sceneSet.add(raw);
    if (idx) {
      const mapped = normId(idx, raw);
      if (mapped) sceneSet.add(mapped);
    }
  }
  if (sceneSet.size === 0) return empty;

  // Canonicalize existingRelationPairs (`a|b`) and existingPulseIds
  const existingPairs = new Set<string>();
  if (input.existingRelationPairs) {
    for (const rawPair of input.existingRelationPairs) {
      const sep = rawPair.indexOf('|');
      if (sep <= 0) {
        existingPairs.add(rawPair);
        continue;
      }
      const a = rawPair.slice(0, sep);
      const b = rawPair.slice(sep + 1);
      existingPairs.add(canonPairKey(a, b));
      if (idx) existingPairs.add(canonPairKey(normId(idx, a), normId(idx, b)));
    }
  }
  const existingPulses = toStringSet(input.existingPulseIds);

  const isDupBridge = (b: CommunityBridge): boolean => {
    if (existingPairs.has(canonPairKey(b.personA, b.personB))) return true;
    if (idx && existingPairs.has(canonPairKey(normId(idx, b.personA), normId(idx, b.personB)))) return true;
    return false;
  };

  // Find communities touched by current scene (present U mentioned)
  const commById = new Map<string, CommunityBrief>();
  const sceneHitsByComm = new Map<string, number>();
  const touched: CommunityBrief[] = [];
  for (const c of overview.communities) {
    commById.set(c.id, c);
    let hits = 0;
    for (const m of c.memberIds) {
      if (sceneSet.has(m)) hits++;
    }
    if (hits > 0) {
      sceneHitsByComm.set(c.id, hits);
      touched.push(c);
    }
  }
  if (touched.length === 0) return empty;
  const touchedIds = new Set(touched.map((c) => c.id));

  // Merge all known bridges touching our communities (deduplicated by id)
  const bridgeMap = new Map<string, CommunityBridge>();
  for (const b of overview.bridges) bridgeMap.set(b.id, b);
  for (const c of touched) {
    for (const b of c.bridges) bridgeMap.set(b.id, b);
  }
  const allKnownBridges = [...bridgeMap.values()].sort(
    (a, b) =>
      (a.kind === 'conflict' ? 0 : 1) - (b.kind === 'conflict' ? 0 : 1) ||
      (Math.abs(b.strength - a.strength) > EPS ? b.strength - a.strength : 0) ||
      cmpId(a.id, b.id),
  );

  // Trigger A: scene touches >= 2 distinct communities with >= 1 bridge between them
  const interTouchedBridges = allKnownBridges.filter(
    (b) => touchedIds.has(b.communityA) && touchedIds.has(b.communityB),
  );
  const triggerA = touched.length >= 2 && interTouchedBridges.length > 0;

  // Trigger B: scene touches a community with an active 'conflict' bridge whose pair is NOT in existingRelationPairs
  const nonDupConflictBridges = allKnownBridges.filter(
    (b) =>
      b.kind === 'conflict' &&
      (touchedIds.has(b.communityA) || touchedIds.has(b.communityB)) &&
      !isDupBridge(b),
  );
  const triggerB = nonDupConflictBridges.length > 0;

  if (!triggerA && !triggerB) return empty;

  // Select up to 2 most relevant communities
  const selectedComms: CommunityBrief[] = [];
  const selectedCommIds = new Set<string>();
  const addComm = (c: CommunityBrief | undefined) => {
    if (!c || selectedCommIds.has(c.id) || selectedComms.length >= 2) return;
    selectedCommIds.add(c.id);
    selectedComms.push(c);
  };

  if (triggerB) {
    // Prioritize conflict bridge communities touching the scene
    const topConflict = nonDupConflictBridges[0];
    if (touchedIds.has(topConflict.communityA)) {
      addComm(commById.get(topConflict.communityA));
      addComm(commById.get(topConflict.communityB));
    } else {
      addComm(commById.get(topConflict.communityB));
      addComm(commById.get(topConflict.communityA));
    }
  }
  if (selectedComms.length < 2 && triggerA) {
    const topInter = interTouchedBridges.find((b) => !isDupBridge(b)) ?? interTouchedBridges[0];
    addComm(commById.get(topInter.communityA));
    addComm(commById.get(topInter.communityB));
  }
  if (selectedComms.length < 2) {
    const rankedTouched = [...touched].sort(
      (a, b) => (sceneHitsByComm.get(b.id) || 0) - (sceneHitsByComm.get(a.id) || 0) || b.memberCount - a.memberCount,
    );
    for (const c of rankedTouched) addComm(c);
  }

  // Select up to 2 non-duplicate bridges (conflict first, preferring bridges between the 2 selected communities)
  const candBridges = allKnownBridges.filter(
    (b) =>
      !isDupBridge(b) &&
      ((selectedCommIds.has(b.communityA) && selectedCommIds.has(b.communityB)) ||
        (b.kind === 'conflict' && (selectedCommIds.has(b.communityA) || selectedCommIds.has(b.communityB)))),
  );
  candBridges.sort((a, b) => {
    const aBoth = selectedCommIds.has(a.communityA) && selectedCommIds.has(a.communityB) ? 0 : 1;
    const bBoth = selectedCommIds.has(b.communityA) && selectedCommIds.has(b.communityB) ? 0 : 1;
    return (
      (a.kind === 'conflict' ? 0 : 1) - (b.kind === 'conflict' ? 0 : 1) ||
      aBoth - bBoth ||
      (Math.abs(b.strength - a.strength) > EPS ? b.strength - a.strength : 0) ||
      cmpId(a.id, b.id)
    );
  });
  const selectedBridges = candBridges.slice(0, 2);

  // Select up to 1 non-duplicate anchor from selected communities
  const anchorCands: CommunityAnchor[] = [];
  const seenAnchor = new Set<string>();
  for (const c of selectedComms) {
    for (const a of c.recentAnchors) {
      if (seenAnchor.has(`${a.kind}:${a.id}`)) continue;
      if (a.kind === 'pulse' && existingPulses.has(a.id)) continue;
      if (idx && leaksSecretIdentity(`${a.tag} ${a.text}`, idx, viewerId)) continue;
      seenAnchor.add(`${a.kind}:${a.id}`);
      anchorCands.push(a);
    }
  }
  anchorCands.sort((a, b) => b.tick - a.tick || cmpId(a.id, b.id));
  const topAnchor = anchorCands[0] ?? null;

  // Assemble compact brief within maxChars (<= 320)
  const renderBrief = (redactPeople: boolean): { text: string; usedBridgeIds: string[] } => {
    const sep = lang === 'en' ? '; ' : '；';
    const commDesc = selectedComms
      .map((c) => {
        if (redactPeople) return c.name;
        const hub = c.coreHubs.find((h) => !h.isPlayer) ?? c.coreHubs[0];
        if (!hub || c.name.includes(hub.name)) return c.name;
        return lang === 'en' ? `${c.name}(${hub.name})` : `${c.name}(核心:${hub.name})`;
      })
      .join(' / ');
    let out = lang === 'en' ? `Factions: ${commDesc}` : `势力格局：${commDesc}`;
    if (out.length > maxChars) {
      return { text: truncateClean(out, maxChars), usedBridgeIds: [] };
    }

    const usedBridgeIds: string[] = [];
    for (const b of selectedBridges) {
      const kindTag =
        b.kind === 'conflict'
          ? lang === 'en'
            ? '[conflict]'
            : '[冲突]'
          : lang === 'en'
            ? '[ally]'
            : '[联络]';
      let label = b.label;
      if (idx && leaksSecretIdentity(label, idx, viewerId)) {
        label = b.kind === 'conflict' ? (lang === 'en' ? 'hostile' : '对立') : lang === 'en' ? 'linked' : '联络';
      }
      const pairSeg = redactPeople
        ? `${b.communityAName}×${b.communityBName}:${label}`
        : `${b.communityAName}×${b.communityBName}(${b.personAName}-${b.personBName}:${label})`;
      const piece = `${sep}${kindTag}${pairSeg}`;
      if (out.length + piece.length <= maxChars) {
        out += piece;
        usedBridgeIds.push(b.id);
      } else {
        // Fit trimmed label if room allows
        const avail = maxChars - out.length - sep.length - kindTag.length;
        if (avail >= 16) {
          out += `${sep}${kindTag}${truncateClean(pairSeg, avail)}`;
          usedBridgeIds.push(b.id);
        }
        break;
      }
    }

    if (topAnchor && !redactPeople) {
      const anchorPrefix = lang === 'en' ? `${sep}Recent: ` : `${sep}近况：`;
      const avail = maxChars - out.length - anchorPrefix.length;
      if (avail >= 18) {
        const body = topAnchor.timeLabel ? `${topAnchor.timeLabel} ${topAnchor.text}` : topAnchor.text;
        out += `${anchorPrefix}${truncateClean(body, avail)}`;
      }
    }

    return { text: out.length > maxChars ? truncateClean(out, maxChars) : out, usedBridgeIds };
  };

  let built = renderBrief(false);

  // User Refinement #3: Final `leaksSecretIdentity` exit double-guard!
  if (idx && leaksSecretIdentity(built.text, idx, viewerId)) {
    built = renderBrief(true);
    if (leaksSecretIdentity(built.text, idx, viewerId)) {
      return empty;
    }
  }

  return {
    text: built.text,
    communityIds: selectedComms.map((c) => c.id),
    bridgeIds: built.usedBridgeIds,
  };
}
