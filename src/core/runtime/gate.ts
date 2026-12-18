// Deterministic gate over evaluator output: evidence, references, time, Hard invariants,
// player agency, plan transitions, state contradictions, containment and coverage.
// The evaluator's own verdicts never bypass these checks.
import type { ContactInfo, FactDelta, FactValue, Id, IdentityLinkChange, IdentityLinkMode, IdentityLinkSecrecy, NameBinding, Occurrence, OccurrenceChannel, RuntimeEntity, ScopeKind, SourceRef, StoryTime, Until } from '../domain/types';
import { bodyClusterOf, identityLinkPairKey, mindClusterOf, resolveIdentityLinks, sameBodyPeers, type ResolvedIdentityLink } from '../domain/identity-links';
import { NAMED_KINDS, bindingFrom, describes } from '../domain/names';
import type { LoadedPack } from '../domain/pack';
import { claimComparable, claimMatches, valuesEqual, coerceClaimValue } from '../domain/pack';
import { cleanForms, cleanViews } from '../domain/address';
import { HOLDER, factAt } from '../domain/reducer';
/** A holder recorded longer ago than this (story minutes) yields to what a reply takes for granted. */
const STALE_HOLDER_MINUTES = 1440;
import { applyChange, deltaMeets, deltaText, outcomeDelta, withPackEnd } from '../domain/delta';
import type { WorldIndex } from '../domain/world-query';
import { toTick, formatTick } from '../domain/time';
import type { TimeEvidence } from './scenetime';
import { gateCombat, holderOf, type CombatEvalOut, type CombatReview } from '../combat';
import { gateHostility, type HostilityEvalOut, type HostilityReview } from '../hostility';
import { isDue, nearHard, pendingHard } from '../domain/schedule';
import { breaksSceneBox, newId, normalizeText, quoteInText, sceneRoot, uniq } from '../domain/util';
import type { ClaimInput, Retrieval } from './context';
import { withUntil } from './ends';
import { opportunityBy, reached } from './integration';
import { voiceAllows, type PlayerVoice } from './voice';
import { DEFAULT_NARRATIVE_PACING, voiceAllowsForPacing, type NarrativePacing } from './pacing';
import { MAIN_FRAME } from '../domain/frames';
import { normalizeName } from '../domain/pack';
import type { CoverageEntry, Opportunity, PlanRevision, PlayerAction, RecordDraft, StateClaim } from './types';

export interface EvalOutput extends CombatEvalOut, HostilityEvalOut {
  decision: 'retain' | 'repair' | 'conflict';
  scene_end: { lo: { day: number; minute: number }; hi: { day: number; minute: number }; precision: StoryTime['precision'] } | null;
  flashback?: boolean;
  /** the time expressions of the reply and the player's message, read by the reviewer (scenetime.ts) */
  time_evidence?: TimeEvidence[];
  claim_checks: { claim_id: string; verdict: string; record_ids?: string[]; note?: string }[];
  /** until: how long a set value holds — the analysis's answer, read into an Until by the engine before the gate (ends.ts) */
  transitions: { op: 'set' | 'unset'; entity_id: string; predicate: string; value?: FactValue; quote?: string; occurrence_ref?: string | null; until?: unknown }[];
  occurrences: {
    ref: string; title: string; account: string; actors: string[]; affected?: string[]; locations?: string[];
    time?: EvalOutput['scene_end']; causes?: string[]; quote: string; pack_event_id?: string | null; disposition?: 'occurred' | 'diverged' | 'ongoing' | null;
    ref_phrases?: string[]; continues?: string | null; backstory?: boolean; visibility?: 'public' | 'restricted' | 'secret' | null; knowers?: string[];
    channel?: OccurrenceChannel | null; channel_note?: string | null; anonymous?: boolean | null; unverified?: boolean | null; origin?: 'player' | 'gm' | 'intervention';
  }[];
  state_claims: { entity_id: string; predicate: string; value: FactValue; quote: string; at?: { day: number; minute: number } | null }[];
  player_actions: { quote: string; authorized_by_quote: string | null; category?: string | null }[];
  step_enactments?: { step_id: string; occurrence_ref: string; quote: string }[];
  new_entities?: { ref: string; name: string; kind: RuntimeEntity['kind']; description: string; quote: string; same_as?: string | null }[];
  violations: { code: string; quote?: string; detail: string; blocking?: boolean }[];
  hard_checks: { event_id: string; status: 'fulfilled' | 'not_due' | 'missing' | 'contradicted'; occurrence_ref?: string | null; quote?: string | null }[];
  scene_entities?: string[];
  scene_groups?: string[];
  /** Time frames (only asked when the pack has frames): the frame the scene is in at the reply's end, or null. */
  scene_frame?: string | null;
  summary?: string;
  /** Narrative integration: contacts from the world that reached the player in this reply. */
  contacts?: { quote: string; actors?: string[]; kind: ContactInfo['contactKind']; scope_kind: ScopeKind; scope_ref: string; scope_label?: string; opportunity_id?: string | null }[];
  /** Relations between two people (the player character like anyone) that this reply begins, changes or ends. */
  relations?: { people: string[]; bond: string; views?: { who: string; sees: string }[]; address?: { by: string; to: string; term: string; use: string; when?: string; quote: string }[]; together?: string; ended?: boolean; quote: string }[];
  /** The people physically with the player character where the reply ends. */
  present?: string[];
  /** Narrative integration: what people know about the player character, changed. */
  player_knowers?: { who: string; existing_id?: string | null; level?: 'exists' | 'identity' | 'secrets'; about?: string; quote: string }[];
  /** Multi-identity links (same_body / linked_mind) revealed or newly established in this reply. */
  identity_links?: {
    action: 'reveal' | 'create';
    people: string[];
    link_mode?: IdentityLinkMode | null;
    secrecy?: IdentityLinkSecrecy | null;
    knowers?: string[];
    note?: string | null;
    quote: string;
  }[];
}

/** A quote that is a line of speech: a quoted span (“…” 「…」 『…』 "…" ‘…’) with at most a short attribution around it. */
export function spokenLine(q: string): boolean {
  const s = q.trim();
  const m = /^(.{0,12}?)(“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’)(.{0,12})$/su.exec(s);
  return !!m && m[2].length > 2;
}

/** The pack event or arc (or an earlier contact's matter) a free contact label names, when exactly one fits: the
 *  same title, or the title without its storyline prefix ("使徒十字篇：追击欧莉安娜" for "追击欧莉安娜"). */
export function matchScope(pack: LoadedPack, contacts: { scopeKind: ScopeKind; scopeRef: string; scopeLabel: string }[], label: string): { scopeKind: ScopeKind; scopeRef: string; label: string } | null {
  const norm = (x: string) => x.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const want = norm(label);
  if (want.length < 2) return null;
  const tail = (title: string) => title.split(/[：:]/).slice(-1)[0];
  const fits = (title: string) => norm(title) === want || norm(tail(title)) === want;
  const hits: { scopeKind: ScopeKind; scopeRef: string; label: string }[] = [];
  for (const e of pack.events.values()) if (fits(e.title)) hits.push({ scopeKind: 'event', scopeRef: e.id, label: e.title });
  for (const a of pack.pack.arcs) if (fits(a.title)) hits.push({ scopeKind: 'arc', scopeRef: a.id, label: a.title });
  if (hits.length === 1) return hits[0];
  if (hits.length) return null;
  const earlier = uniq(contacts.filter((c) => c.scopeKind !== 'storyline' && fits(c.scopeLabel)).map((c) => `${c.scopeKind}\u0000${c.scopeRef}\u0000${c.scopeLabel}`));
  if (earlier.length !== 1) return null;
  const [scopeKind, scopeRef, l] = earlier[0].split('\u0000');
  return { scopeKind: scopeKind as ScopeKind, scopeRef, label: l };
}

export interface GateInput {
  pack: LoadedPack;
  index: WorldIndex; // committed prefix + staged overlay
  text: string; // complete candidate (or complete revised reply)
  userText: string;
  userSource: { messageId: string; contentHash: string } | null;
  evaluation: EvalOutput;
  retrieval: Retrieval;
  claims: ClaimInput[];
  plan: PlanRevision | null;
  /** Only the untimed milestones offered to this reviewer, never a list supplied by the model. */
  orderStepIds?: string[];
  /** Only the optional side-line steps offered to this reviewer, never a list supplied by the model. */
  sideStepIds?: string[];
  clockTick: number;
  /** Staged offscreen occurrences for HARD events crossed in this operation (eventId -> occurrence). */
  stagedHard: Map<Id, Occurrence>;
  /** What the GM may write for the player character without the player writing it (settings). */
  voice: PlayerVoice;
  /** Director narrative pacing mode ('slow' | 'episodic' | 'chapter'). Defaults to DEFAULT_NARRATIVE_PACING. */
  pacing?: NarrativePacing;
  /** How many refusals in force are binding (强烈拒绝 or out of character); with none, pressure is only a note. */
  /** Decisions enforced as rules: binding refusals and the questions the player answered lately. */
  bindingDecisions?: number;
  /** The player's message carries out-of-character directions (OOC keyword) this turn. */
  hasOoc?: boolean;
  mode: 'draft' | 'retained';
  forced: boolean;
  /** Narrative integration: the player character's entity and the suggestion offered to the GM this turn. */
  playerId?: Id | null;
  /** The player's Persona name (the analysis may name the player character by it). */
  personaName?: string;
  offered?: Opportunity | null;
  /** Contacts this reply must make (the player's own position binds them to the matter): a draft without one is
   *  sent back. */
  required?: Opportunity[];
  /** Companions' events that come without warning (judged not known in advance, not declined): with the person
   *  still beside the player when the reply passes the start, the event happens to both of them (user design). */
  chanceCompanions?: { eventId: Id; personId: Id; lo: number; title: string; who: string; loose?: boolean }[];
  /** Whether skipping such an event sends the reply back: only the first draft of a turn. It may already have been
   *  shown without being recognised as the event (live: an unnamed girl's phone question), so a repair that still
   *  does not show it is kept with a note; the turn never fails over it. */
  chanceBlocking?: boolean;
  /** A time leap reply: the GM writes the player character's life in it (any kind of act; contradicting the player's
   *  message is still the reviewer's violation). */
  leap?: boolean;
  /** 战斗: how the reply is reviewed for combat (combat/review.ts); null: not at all. */
  combat?: CombatReview | null;
  /** 主动敌对: what was due in this reply (hostility/review.ts). */
  hostility?: HostilityReview | null;
  /** 称呼 the reading of this reply found (discovery: references with one candidate), whom its words mean. */
  names?: NameBinding[];
  /** The player takes this text as it stands (copilot / 按原样接受): nothing sends it back. Where it takes a recorded
   *  fact to be otherwise, its version is recorded; everything else held against it is returned in `waived`. */
  accept?: boolean;
}

export interface GateResult {
  violations: string[];
  warnings: string[];
  records: RecordDraft[];
  stateClaims: StateClaim[];
  playerActions: PlayerAction[];
  sceneEnd: StoryTime | null;
  /** set by the engine: the latest end the reply's own text accounts for, when it reaches a time (scenetime.ts) */
  timeBound?: number | null;
  flashback: boolean;
  sceneEntities: Id[];
  /** The people with the player character where the reply ends (the reviewer's present). */
  present: Id[];
  /** Where the player character is at the end (most specific first). */
  places: Id[];
  /** The frame the scene moved to in this reply (a known frame id or MAIN_FRAME), or null when it stays. */
  sceneFrame: Id | null;
  enactedSteps: string[];
  hardFulfilled: Id[];
  coverage: CoverageEntry[];
  coverageGaps: string[];
  runtimeEntities: RuntimeEntity[];
  /** With GateInput.accept: what was held against the text and waived. */
  waived?: string[];
}

/** How far an estimated (not stated) time may lie before a canonical event's start and still be moved up to it. */
export const EARLY_SHIFT_MAX = 3 * 60;
const DESTRUCTIVE = /(destroy|ruin|demolish|collaps|dead|dissolv|gone|burn|毁|废|塌|灭|亡|解散)/i;
const GUISE_SWITCH_CUE_RE = /换装|变身|易容|卸妆|摘下(?:面具|兜帽|假发|眼镜)|戴上(?:面具|兜帽|假发|眼镜)|切换(?:身份|马甲|形态)|现出真身|显露真身|揭开身份|暴露身份|撕下面具|卸下伪装|disguis|transform|unmask|switch\w*\s+(?:identit|guise|persona|form)|shed\w*\s+(?:the\s+|their\s+|his\s+|her\s+)?(?:guise|disguise|mask)|reveal\w*\s+(?:their\s+|his\s+|her\s+|true\s+)?identit/i;
const ILLUSION_IMPOSTOR_CUE_RE = /幻象|幻影|投影|全息|替身|假扮|冒充|傀儡|镜像|假货|伪造|仿造|illusion|hologram|projection|impostor|imposter|body\s+double|decoy|fake|doppelganger|mirage/i;
const SECRECY_RANK: Record<IdentityLinkSecrecy, number> = { secret: 0, restricted: 1, public: 2 };
const REDLINE_VIOLATION_CODE_RE = /identity[_ ]?leak|same[_ ]?body|secret|knowledge[_ ]?leak|contradict|unsupported|dead|unavailable|rumor|unverified|ooc|engagement[_ ]?pressure|scaffold|engine[_ ]?leak|combat|ruling|\bhard\b|hard[_ ]/i;
const STRAY_TIME_CODE_RE = /(?:^|[_ -])(time|clock|pacing|duration|skip|timeskip|timejump|scene[_ -]?end)(?:$|[_ -])/i;
const STRAY_FORMAT_CODE_RE = /(?:^|[_ -])(format|formatting|panel|length|word[_ -]?count|style|tone|prose|verbosity)(?:$|[_ -])/i;
const RED_AGENCY_DETAIL_RE = /决定|决策|承诺|答应|接受|拒绝|战斗|攻击|秘密|重要物品|大额|技能|能力|施法|干预|打断|\b(?:decision|commit|combat|weapon|secret|skill|ability|intervention)\b/i;

/** Does a reviewer's text refer to this HARD event (id, title, or a run of its required description)? */
export function refersToHard(text: string, id: string, title: string, required: string): boolean {
  if (text.includes(id) || (title && text.includes(title))) return true;
  // a copied phrase of the description: 6+ consecutive CJK characters, or 4+ consecutive words
  const t = text.replace(/\s+/g, ' ');
  const cjk = required.match(/[\u3400-\u9fff]+/g) || [];
  for (const run of cjk) for (let i = 0; i + 6 <= run.length; i++) if (t.includes(run.slice(i, i + 6))) return true;
  const words = required.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i + 4 <= words.length; i++) if (t.toLowerCase().includes(words.slice(i, i + 4).join(' '))) return true;
  return false;
}

export function toStoryTime(t: EvalOutput['scene_end'] | undefined | null): StoryTime | null {
  if (!t) return null;
  const lo = toTick(t.lo), hi = toTick(t.hi);
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi), precision: t.precision };
}

function slug(s: string): string {
  return (String(s).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'entity').slice(0, 24);
}

/** A model's thinking marker left in a reply's text (<think>, <thinking>, DeepSeek's <｜begin▁of▁thinking｜>). */
export const THINKING_MARK = /<[｜|]\s*(begin|end)[▁_ ]of[▁_ ]thinking\s*[｜|]>|<\/?think(ing)?>/i;

/** The record of the 称呼 a step found (names.ts), or none: each words once (the latest). */
export function namingRecord(names: readonly NameBinding[], st: StoryTime, src: SourceRef[], name: (id: Id) => string, kind: (id: Id) => string): RecordDraft | null {
  const one = [...new Map(names.filter((n) => NAMED_KINDS.has(kind(n.id))).map((n) => [normalizeName(n.words), n])).values()];
  if (!one.length) return null;
  return { recordId: newId('rec'), kind: 'naming', storyTime: { ...st }, sourceRefs: src, factsSetOrUnset: [], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] },
    summary: `Names: ${one.map((n) => `「${n.words}」 = ${name(n.id)}`).join('; ').slice(0, 300)}`, evidenceKind: 'direct', names: one };
}

export function runGate(g: GateInput): GateResult {
  const { pack, index, text, evaluation: ev } = g;
  const violations: string[] = [];
  const warnings: string[] = [];
  const records: RecordDraft[] = [];
  const hasQuote = (q?: string | null) => !!q && quoteInText(q, text);
  // live (DeepSeek): the model's own reasoning written into the reply, opened by its thinking marker and never closed,
  // so neither SillyTavern nor the host split it off. Not story: written again.
  if (g.mode === 'draft' && THINKING_MARK.test(text)) violations.push('The reply contains the own reasoning of its writer (a thinking marker and the planning after it). Write only the story.');

  // ---- runtime entities (code-assigned ids) ---------------------------------------------------
  const runtimeEntities: RuntimeEntity[] = [];
  const refToId = new Map<string, Id>();
  const renames: { id: Id; name: string }[] = [];
  // 称呼 (names.ts): whom this reply's words mean — what its reading found, what the steps before found (the player's
  // message, the fight: in the index), and what the review below finds of someone known under other words
  const names: NameBinding[] = [...(g.names || [])];
  // (at the time the reply ends: words unused for hours by then are over)
  const at = ev.flashback ? g.clockTick : Math.max(g.clockTick, toStoryTime(ev.scene_end)?.lo ?? g.clockTick);
  for (const ne of ev.new_entities || []) {
    if (!hasQuote(ne.quote)) { warnings.push(`new entity "${ne.name}" dropped: evidence not found in text`); continue; }
    // someone already known under a description or another name, now named (live: 「初中男生」 and 「小仓航」 became two people)
    const same = ne.same_as ? String(ne.same_as).trim() : '';
    if (same && index.entityExists(same) && index.entityKind(same) === ne.kind) {
      // Never collapse an official name/alias of a linked peer onto `same` via same_as.
      const linkedPeer = index.sameMindPeers(same).find((peer) =>
        index.allNames(peer).some((an) => normalizeName(an) === normalizeName(ne.name)),
      );
      const targetId = linkedPeer || same;
      refToId.set(ne.ref, targetId);
      refToId.set(ne.name, targetId);
      if (linkedPeer) {
        warnings.push(`new_entities.same_as "${ne.name}" -> "${same}" redirected to linked identity "${index.entityName(linkedPeer)}" (${linkedPeer})`);
      } else if (index.state.runtimeEntities.has(same) && index.entityName(same) !== ne.name) renames.push({ id: same, name: ne.name.slice(0, 80) });
      else if (!index.isNameOf(ne.name, same) && describes(ne.name)) { const b = bindingFrom(ne.name, same, ne.quote, 'reply', 'the review: the same one'); if (b) names.push(b); }
      continue;
    }
    // someone the words already mean is not new (live: the blond thug the fight knew as 滨面 became a new person
    // 「金发混混」 of the reply): renaming or duplicating a known identity cannot bypass its history (W17)
    // (of the same kind: a newcomer 「扎着双马尾的风纪委员少女」 is not the organization her words have in them)
    const existing = index.whoIs(ne.name, { text, extra: names, at }).find((id) => index.entityKind(id) === ne.kind || (!index.entityExists(id) && ne.kind === 'person'));
    if (existing) {
      refToId.set(ne.ref, existing);
      refToId.set(ne.name, existing);
      warnings.push(`"${ne.name}" is ${index.entityName(existing)} (${existing}); not registered as new`);
      continue;
    }
    // someone new with an object in hand that the world says someone holds now is that one, unless the reply names
    // them besides (live: the thug with the gun 滨面 held was a new person 「金发刺猬头混混」, and the gun then in
    // nobody's hands as the story had it)
    if (ne.kind === 'person') {
      const words = `${ne.name} ${ne.quote} ${ne.description || ''}`;
      // (not an object that changes hands in this reply: someone taking it is not who held it)
      const moving = new Set((ev.transitions || []).filter((t) => t.predicate === 'holder').map((t) => index.whoOne(t.entity_id) || String(t.entity_id)));
      const by = uniq(index.scanEntities(words).filter((m) => index.entityKind(m.id) === 'object' && !moving.has(m.id)).map((m) => holderOf(pack, index.state, m.id))
        .filter((h): h is Id => !!h && h !== g.playerId && index.entityKind(h) === 'person'));
      const plain = normalizeName(text);
      if (by.length === 1 && !index.allNames(by[0]).some((n) => normalizeName(n).length >= 2 && plain.includes(normalizeName(n)))) {
        refToId.set(ne.ref, by[0]);
        refToId.set(ne.name, by[0]);
        const b = describes(ne.name) ? bindingFrom(ne.name, by[0], ne.quote, 'reply', `holds what ${index.entityName(by[0])} holds now`) : null;
        if (b) names.push(b);
        warnings.push(`"${ne.name}" is ${index.entityName(by[0])}: holds what they hold now; not registered as new`);
        continue;
      }
    }
    const id = `rt.${slug(ne.name)}.${newId('e').slice(2, 8)}`;
    runtimeEntities.push({ id, name: ne.name, aliases: [], kind: ne.kind, description: ne.description });
    refToId.set(ne.ref, id);
    refToId.set(ne.name, id);
  }
  // what the review writes for someone (an id, a new_entities ref, a name) is whom the reply's words mean (whoIs: an
  // id the review gave for someone who shares a name with the player character is read like the name, live: 「爱丽丝低
  // 头看了看手里的枪」 was filed on 爱丽丝·异典 by id)
  const resolveId = (x: string): Id | null => {
    if (refToId.has(x)) return refToId.get(x)!;
    if (runtimeEntities.some((r) => r.id === x)) return x;
    return index.whoOne(x, { text, extra: names, readIds: true, at });
  };
  const entityKnown = (id: Id) => index.entityExists(id) || runtimeEntities.some((r) => r.id === id);

  // ---- typed delta validation ------------------------------------------------------------------
  /** A model's fact change, typed. An entity set changes by who joins (add) or leaves (remove); a whole list the
   *  model gives is read as that difference from the list as it stands, so nobody it forgot is dropped silently
   *  only when the list really omits them (the difference is reported). */
  const checkDelta = (d: { op: 'set' | 'unset' | 'add' | 'remove'; entity_id: string; predicate: string; value?: FactValue; until?: unknown }, where: string): FactDelta[] | null => {
    const eid = resolveId(d.entity_id);
    if (!eid || !entityKnown(eid)) { warnings.push(`${where}: unknown entity "${d.entity_id}" (kept as narrative detail only)`); return null; }
    const p = pack.predicates.get(d.predicate);
    if (!p) { warnings.push(`${where}: undeclared predicate "${d.predicate}" (kept as narrative detail only)`); return null; }
    if (d.op === 'unset') return [{ op: 'unset', entity_id: eid, predicate: p.id }];
    let v = d.value as FactValue;
    if (p.value_type === 'entity_set') {
      const arr = (Array.isArray(v) ? v : typeof v === 'string' ? [v] : null)?.map((x) => resolveId(String(x)));
      if (!arr || arr.some((x) => !x)) { warnings.push(`${where}: unknown entity in set ${JSON.stringify(v)}`); return null; }
      const ids = [...new Set(arr as Id[])];
      if (d.op === 'add' || d.op === 'remove') return ids.length ? [{ op: d.op, entity_id: eid, predicate: p.id, value: ids }] : null;
      const cur = factAt(index.state, eid, p.id, { tick: g.clockTick });
      const had: Id[] = cur.known && Array.isArray(cur.value) ? cur.value : [];
      const joins = ids.filter((x) => !had.includes(x)), leaves = had.filter((x) => !ids.includes(x));
      if (leaves.length || joins.length) warnings.push(`${where}: ${eid}.${p.id} given as a whole list, read as ${joins.length ? `+[${joins.join(', ')}]` : ''}${leaves.length ? ` −[${leaves.join(', ')}]` : ''}`);
      return [...(joins.length ? [{ op: 'add' as const, entity_id: eid, predicate: p.id, value: joins }] : []), ...(leaves.length ? [{ op: 'remove' as const, entity_id: eid, predicate: p.id, value: leaves }] : [])];
    }
    const okType =
      (p.value_type === 'boolean' && typeof v === 'boolean') ||
      (p.value_type === 'number' && typeof v === 'number' && Number.isFinite(v)) ||
      (p.value_type === 'string' && typeof v === 'string') ||
      (p.value_type === 'entity_ref' && typeof v === 'string');
    if (!okType) { warnings.push(`${where}: value ${JSON.stringify(v)} has the wrong type for ${p.id}`); return null; }
    if (p.value_type === 'entity_ref') { const r = resolveId(String(v)); if (!r) { warnings.push(`${where}: unknown entity value ${v}`); return null; } v = r; }
    if (p.allowed_values && !p.allowed_values.some((a) => valuesEqual(a, v))) { warnings.push(`${where}: ${JSON.stringify(v)} not allowed for ${p.id}`); return null; }
    // add/remove of a single value: filled when vacant / emptied when it holds that value; a set value holds as long
    // as its until says (read by the engine before the gate; anything else here is no end)
    const u = d.until;
    return [withUntil({ op: d.op, entity_id: eid, predicate: p.id, value: v }, u === 'lasting' || (u && typeof u === 'object' && ('minutes' in u || 'event' in u)) ? u as Until : null)];
  };

  // ---- time --------------------------------------------------------------------------------
  let sceneEnd = toStoryTime(ev.scene_end);
  const flashback = !!ev.flashback;
  if (sceneEnd && !flashback && sceneEnd.hi < g.clockTick) {
    const drift = g.clockTick - sceneEnd.hi;
    const hasExplicitEarlierTime = (ev.time_evidence || []).some((te) => {
      if (!te || te.kind !== 'now' || !te.at?.hi || !hasQuote(te.quote)) return false;
      const hiTick = toTick(te.at.hi);
      return Number.isFinite(hiTick) && hiTick < g.clockTick;
    });
    const minorDrift = drift <= 30 || (sceneEnd.precision !== 'minute' && drift <= 60 && !hasExplicitEarlierTime);
    if (minorDrift) {
      warnings.push(`Story time minor backwards drift (${formatTick(sceneEnd.hi)} vs committed ${formatTick(g.clockTick)}, -${drift}m) auto-calibrated to ${formatTick(g.clockTick)}.`);
      sceneEnd = { lo: g.clockTick, hi: g.clockTick, precision: sceneEnd.precision };
    } else {
      violations.push(`Story time moves backwards (ends ${formatTick(sceneEnd.hi)} before the committed ${formatTick(g.clockTick)}) without a flashback frame or recorded intervention.`);
    }
  }
  if (!sceneEnd) sceneEnd = { lo: g.clockTick, hi: g.clockTick, precision: 'approx' };

  // ---- HARD invariants ------------------------------------------------------------------------
  const pendingHardMap = new Map(pendingHard(pack, index.state).map((c) => [c.event.id, c]));
  const hardOutcomeKeys = new Map<string, Id[]>();
  for (const [id, c] of pendingHardMap) for (const o of c.event.outcomes) { const k = `${o.entity_id}|${o.predicate}`; hardOutcomeKeys.set(k, [...(hardOutcomeKeys.get(k) || []), id]); }
  /** A change pre-empts a pending HARD event only when it establishes that event's exact required value
   *  (as a change, not the value already holding) while the event is near (one of the next two pending HARD
   *  events, or its window opens within 2 days of the scene). Other values of the same fact are ordinary story (e.g. someone's whereabouts changes long
   *  before a HARD event that later requires a particular whereabouts). */
  const preempted = (d: FactDelta, at: number): Id | undefined => {
    if (d.op === 'unset') return undefined;
    const cur = factAt(index.state, d.entity_id, d.predicate, { tick: Number.MAX_SAFE_INTEGER });
    if (applyChange(cur.known ? cur.value : undefined, d) === 'same') return undefined;
    const near = new Set(nearHard([...pendingHardMap.values()], at).map((c) => c.event.id));
    return (hardOutcomeKeys.get(`${d.entity_id}|${d.predicate}`) || []).find((id) => near.has(id) && pendingHardMap.get(id)!.event.outcomes.some((o) => deltaMeets(d, o)));
  };

  // occurrences
  const occByRef = new Map<string, Occurrence>();
  const acceptedOccs: { raw: EvalOutput['occurrences'][number]; occ: Occurrence }[] = [];
  const occRecords: RecordDraft[] = [];
  const hardFulfilled: Id[] = [];
  const transitionsByRef = new Map<string, FactDelta[]>();
  const looseDeltas: { d: FactDelta; quote: string }[] = [];
  // Reviewer bookkeeping slips around HARD events (real-model finding): the HARD check names the
  // occurrence that fulfils it but that occurrence lacks pack_event_id, or a required outcome fact with
  // exactly the required value is filed under a sibling occurrence (or none). Re-file them; a different
  // value is still a violation below.
  for (const h of ev.hard_checks) {
    if (h.status !== 'fulfilled' || !h.occurrence_ref || !pendingHardMap.has(h.event_id) || ev.occurrences.some((x) => x.pack_event_id === h.event_id)) continue;
    const o = ev.occurrences.find((x) => x.ref === h.occurrence_ref && !x.pack_event_id);
    if (o) { o.pack_event_id = h.event_id; o.disposition = 'occurred'; warnings.push(`occurrence "${o.title}" linked to HARD ${h.event_id} from the reviewer's HARD check`); }
  }
  const hardOccRef = new Map<Id, string>();
  for (const o of ev.occurrences) if (o.pack_event_id && pendingHardMap.has(o.pack_event_id)) hardOccRef.set(o.pack_event_id, o.ref);
  for (const t of ev.transitions) {
    if (!hasQuote(t.quote)) { warnings.push(`transition ${t.entity_id}.${t.predicate} dropped: evidence quote not found`); continue; }
    const ds = checkDelta(t, 'transition');
    if (!ds) continue;
    for (const d of ds) {
      // (a fact can be a required outcome of several HARD events, e.g. a conflict starting and ending)
      const hardRef = [...hardOccRef].find(([hid]) => pendingHardMap.get(hid)!.event.outcomes.some((r) => deltaMeets(d, r)))?.[1];
      let ref = t.occurrence_ref;
      if (hardRef && ref !== hardRef) {
        warnings.push(`transition ${d.entity_id}.${d.predicate} re-filed under the HARD occurrence ${hardRef} (was ${ref || 'none'})`);
        ref = hardRef;
      }
      if (ref) transitionsByRef.set(ref, [...(transitionsByRef.get(ref) || []), d]);
      else looseDeltas.push({ d, quote: t.quote! });
    }
  }
  // live: a reply announced the opening ceremony at its authored time ("开幕式现在开始！"); the reviewer filed it as a story
  // event setting the HARD outcome (大霸星祭 进行中) but neither linked it nor confirmed the HARD check, and the draft was sent
  // back as setting the outcome "without that event occurring". An occurrence whose facts are all the required outcomes of
  // a pending HARD event, exactly and with no other value of them, at a time within its window, is that event occurring.
  for (const o of ev.occurrences) {
    if (o.pack_event_id || o.backstory || !hasQuote(o.quote)) continue;
    const ds = transitionsByRef.get(o.ref) || [];
    if (!ds.length) continue;
    const given = toStoryTime(o.time);
    const when = given || (g.leap && sceneEnd.lo > g.clockTick ? { lo: g.clockTick, hi: sceneEnd.lo, precision: 'range' as const } : sceneEnd);
    const early = !flashback && when.precision !== 'minute' ? EARLY_SHIFT_MAX : 0;
    const hid = [...pendingHardMap.values()].find((c) => !hardOccRef.has(c.event.id)
      && !ev.hard_checks.some((h) => h.event_id === c.event.id && h.status === 'contradicted')
      && when.hi >= c.lo - early && when.lo <= c.hi
      && c.event.outcomes.every((r) => ds.some((d) => deltaMeets(d, r)))
      && !ds.some((d) => c.event.outcomes.some((r) => r.entity_id === d.entity_id && r.predicate === d.predicate && !deltaMeets(d, r))))?.event.id;
    if (!hid) continue;
    o.pack_event_id = hid; o.disposition = 'occurred'; hardOccRef.set(hid, o.ref);
    const hc = ev.hard_checks.find((h) => h.event_id === hid);
    if (hc) { hc.status = 'fulfilled'; hc.occurrence_ref = o.ref; } else ev.hard_checks.push({ event_id: hid, status: 'fulfilled', occurrence_ref: o.ref, quote: o.quote });
    warnings.push(`occurrence "${o.title}" sets the required outcome of HARD "${pendingHardMap.get(hid)!.event.title}" within its window: taken as that event occurring`);
  }
  const isPerson = (id: Id) => (index.entityExists(id) ? index.entityKind(id) : runtimeEntities.find((r) => r.id === id)?.kind) === 'person';
  const cleanChannel = (raw?: string | null): OccurrenceChannel | undefined =>
    raw === 'direct_message' || raw === 'group_channel' || raw === 'public_media' ? raw : undefined;
  const cleanChannelNote = (raw?: string | null): string | undefined => {
    const s = String(raw || '').replace(/[\x00-\x1f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
    return !s || /^(?:in_person|面对面|面谈)$/i.test(s) ? undefined : s;
  };
  for (const o of ev.occurrences) {
    if (!hasQuote(o.quote)) { warnings.push(`occurrence "${o.title}" dropped: evidence quote not found in text`); continue; }
    const actors = uniq(o.actors.map(resolveId).filter(Boolean) as Id[]);
    const affected = uniq((o.affected || []).map(resolveId).filter(Boolean) as Id[]);
    const locations = uniq((o.locations || []).map(resolveId).filter(Boolean) as Id[]);
    const causes = (o.causes || []).filter((c) => index.state.occurrences.has(c) || occByRef.has(c));
    const channel = cleanChannel(o.channel);
    const anonymous = o.anonymous === true ? (true as const) : undefined;
    const unverified = o.unverified === true ? (true as const) : undefined;
    const channelNote = (channel || anonymous || unverified) ? cleanChannelNote(o.channel_note) : undefined;
    // Backstory: a small past the reply invents (an anecdote, a minor earlier incident) that nothing contradicts. It is
    // recorded at its past time so later replies can rely on it; it never links a canonical event, joins a scene box
    // or changes current facts.
    if (o.backstory) {
      if (o.pack_event_id || transitionsByRef.has(o.ref)) warnings.push(`backstory "${o.title}": canonical link / fact changes ignored`);
      o.pack_event_id = null; o.disposition = null; o.continues = null;
      transitionsByRef.delete(o.ref);
    }
    // Unverified rumors, anonymous tips and public-media claims cannot establish objective world facts or settle canon events.
    if (unverified) {
      if (o.pack_event_id || transitionsByRef.has(o.ref)) {
        const dropped = transitionsByRef.get(o.ref) || [];
        warnings.push(`unverified occurrence "${o.title}": ${[dropped.length ? `${dropped.length} transition(s)` : '', o.pack_event_id ? 'canonical link' : ''].filter(Boolean).join(' & ')} ignored (unverified claims/rumors cannot establish world facts)`);
      }
      o.pack_event_id = null; o.disposition = null;
      transitionsByRef.delete(o.ref);
    }
    const deltas = transitionsByRef.get(o.ref) || [];
    const given = toStoryTime(o.time);
    // a beat of a time leap without a usable time happened somewhere in the leap, not at its landing (live: four
    // episodes of a 33-day leap all recorded at the landing time)
    // a backstory without a usable time is undated: some time in the year before now (story time may be before day 0)
    const undated = o.backstory && !(given && given.hi < g.clockTick);
    let time = o.backstory ? (!undated ? given! : { lo: g.clockTick - 365 * 1440, hi: g.clockTick - 1, precision: 'range' as const })
      : given || (g.leap && sceneEnd.lo > g.clockTick ? { lo: g.clockTick, hi: sceneEnd.lo, precision: 'range' as const } : { ...sceneEnd });
    const origin: Occurrence['origin'] = o.origin === 'player' ? 'player' : o.origin === 'intervention' ? 'intervention' : 'gm';
    let visMode: Occurrence['visibility']['mode'] = o.visibility === 'secret' || o.visibility === 'restricted' || o.visibility === 'public' ? o.visibility : 'public';
    if ((channel === 'direct_message' || channel === 'group_channel') && visMode === 'public') visMode = 'restricted';
    let knowerIds = uniq((o.knowers || []).map(resolveId).filter(Boolean) as Id[]);
    if (visMode === 'restricted') {
      if (!knowerIds.length) {
        knowerIds = anonymous
          ? uniq([...affected.filter(isPerson), ...(g.playerId && (origin === 'player' || actors.includes(g.playerId) || affected.includes(g.playerId)) ? [g.playerId] : [])])
          : uniq([...actors.filter(isPerson), ...affected.filter(isPerson), ...(g.playerId && origin === 'player' ? [g.playerId] : [])]);
      } else if (channel === 'direct_message' && g.playerId && (origin === 'player' || actors.includes(g.playerId) || affected.includes(g.playerId)) && !knowerIds.includes(g.playerId)) {
        knowerIds = uniq([...knowerIds, g.playerId]);
      }
    } else if (visMode === 'secret' && !knowerIds.length) {
      knowerIds = uniq([...actors.filter(isPerson), ...(g.playerId && origin === 'player' ? [g.playerId] : [])]);
    }
    const occ: Occurrence = {
      occurrenceId: newId('occ'), title: o.title, account: o.account, actors, affected, locations, time, outcome: deltas,
      causes: causes.map((c) => occByRef.get(c)?.occurrenceId || c), refPhrases: uniq([o.title, ...(o.ref_phrases || [])]),
      origin,
      visibility: { mode: visMode, knower_ids: knowerIds },
      ...(channel ? { channel } : {}),
      ...(channelNote ? { channelNote } : {}),
      ...(anonymous ? { anonymous } : {}),
      ...(unverified ? { unverified } : {}),
      ...(undated ? { undated: true as const } : {}),
    };
    let kind: RecordDraft['kind'] = occ.origin === 'player' ? 'enacted_action' : occ.origin === 'intervention' ? 'authored_intervention' : 'world_event';
    let packEventId: Id | undefined;
    let disposition: 'occurred' | 'diverged' | undefined;
    if (o.pack_event_id && !pack.events.has(o.pack_event_id)) {
      const m = matchScope(pack, [], o.title) || matchScope(pack, [], o.pack_event_id);
      if (m && m.scopeKind === 'event' && pack.events.has(m.scopeRef)) {
        warnings.push(`occurrence "${o.title}": unknown pack_event_id "${o.pack_event_id}" matched canonical event "${pack.events.get(m.scopeRef)!.title}" (${m.scopeRef}) by title`);
        o.pack_event_id = m.scopeRef;
      } else {
        warnings.push(`occurrence "${o.title}": unknown canonical event "${o.pack_event_id}" cleared (kept as ordinary occurrence)`);
        o.pack_event_id = null;
        o.disposition = null;
      }
    }
    if (o.pack_event_id && index.state.dispositions.has(o.pack_event_id) && pack.events.has(o.pack_event_id)) {
      // The event is closed (its window passed or it was settled): what the story shows of it now is its after story,
      // an ordinary beat kept with the event; 重新分析 merges it into the result.
      occ.afterOf = o.pack_event_id;
      warnings.push(`occurrence "${o.title}": after story of "${pack.events.get(o.pack_event_id)!.title}" (the event already has its result)`);
    } else if (o.pack_event_id && o.disposition === 'ongoing') {
      // Under way, result not settled: an ordinary beat linked to the event; the event is closed when its window passes.
      if (pack.events.has(o.pack_event_id)) occ.inProgressOf = o.pack_event_id;
    } else if (o.pack_event_id) {
      const pe = pack.events.get(o.pack_event_id);
      if (!pe) {
        warnings.push(`occurrence "${o.title}": unknown canonical event "${o.pack_event_id}" cleared (kept as ordinary occurrence)`);
      } else {
        packEventId = pe.id;
        occ.packEventId = pe.id;
        disposition = o.disposition === 'diverged' ? 'diverged' : 'occurred';
        kind = 'canon_occurrence';
        // a result that is the event's own effect holds as the pack says, whatever the analysis guessed
        deltas.forEach((d, i) => { deltas[i] = withPackEnd(pe, d); });
        const st = pack.timeIndex.find((x) => x.id === pe.id);
        if (st) {
          // clamp to the authored bounds; outside them is a violation for HARD
          // live: a morning reply walked to the opening ceremony (08:00) and the reviewer's minimum estimate of the
          // whole reply ended at 07:40; three rewrites were sent back over it. The pack knows when the event starts:
          // an estimated time a little before it is moved up to its start, and the scene ends no earlier.
          const early = time.hi < st.lo && !flashback && time.precision !== 'minute' && st.lo - time.hi <= EARLY_SHIFT_MAX;
          if (early) {
            warnings.push(`"${pe.title}" estimated at ${formatTick(time.lo)}, before its authored start ${formatTick(st.lo)}: moved to its start`);
            time = { lo: st.lo, hi: Math.max(st.lo, Math.min(st.hi, time.hi)), precision: 'range' };
            if (sceneEnd.hi < st.lo) sceneEnd = { lo: Math.max(sceneEnd.lo, st.lo), hi: st.lo, precision: sceneEnd.precision };
            else if (sceneEnd.lo < st.lo) sceneEnd = { ...sceneEnd, lo: st.lo };
          } else if (time.hi < st.lo || time.lo > st.hi) {
            if (pe.classification === 'HARD') violations.push(`HARD "${pe.title}" is depicted at ${formatTick(time.lo)}, outside its authored bounds ${formatTick(st.lo)}–${formatTick(st.hi)}.`);
            time = { lo: Math.max(st.lo, Math.min(time.lo, st.hi)), hi: Math.min(st.hi, Math.max(time.hi, st.lo)), precision: 'range' };
          }
          occ.time = { lo: Math.max(time.lo, st.lo), hi: Math.min(time.hi, st.hi), precision: time.precision };
        }
        if (pe.classification === 'HARD') {
          let missing = pe.outcomes.filter((req) => !deltas.some((d) => deltaMeets(d, req)));
          // a change of the same fact that is not the required one (for who joins or leaves: one the other way)
          // (a free text set in other words is no other value: live, 「肩膀与侧腹被金属钉贯穿」 for 「肩部与身体多处被螺丝钉、
          // 针贯穿」 sent three replies back; the reviewer's check says whether it is the required content)
          const wording = (d: FactDelta, req: { op?: string }) => d.op === 'set' && (!req.op || req.op === 'set') && pack.predicates.get(d.predicate)?.value_type === 'string';
          const wrong = deltas.filter((d) => pe.outcomes.some((req) => req.entity_id === d.entity_id && req.predicate === d.predicate && !deltaMeets(d, req) && !wording(d, req)
            && (!req.op || d.op === 'unset' || (d.op !== 'set' && d.op !== req.op && [d.value].flat().some((x) => [req.value].flat().includes(x))))));
          // live: the reviewer confirmed the HARD content depicted (an off-screen abduction reported by text message)
          // but left out the outcome fact, whose exact pack wording it never reproduces ("被秘密带离并藏匿"); three
          // rewrites were sent back over it. Its own confirmation stands for the required facts; a different value is
          // still a violation.
          const hc0 = ev.hard_checks.find((h) => h.event_id === pe.id);
          if (missing.length && !wrong.length && disposition === 'occurred' && hc0?.status === 'fulfilled') {
            for (const m of missing) deltas.push(withPackEnd(pe, outcomeDelta(m)));
            warnings.push(`HARD "${pe.title}": required outcome ${missing.map((m) => `${m.entity_id}.${m.predicate}`).join(', ')} taken from the pack (the reviewer confirmed it depicted)`);
            missing = [];
          }
          if (disposition !== 'occurred' || missing.length || wrong.length) {
            violations.push(`HARD "${pe.title}" must occur with its exact required outcome (${pe.required_description}). Depicted result differs: missing ${missing.map((m) => deltaText(outcomeDelta(m))).join(', ') || 'none'}${wrong.length ? `; conflicting ${wrong.map((w) => deltaText(w)).join(', ')}` : ''}.`);
          } else {
            const hc = ev.hard_checks.find((h) => h.event_id === pe.id);
            if (!hc) {
              warnings.push(`HARD "${pe.title}": occurrence and required outcome facts are evidenced but hard_checks row was omitted; auto-confirmed as fulfilled.`);
              hardFulfilled.push(pe.id);
            } else if (hc.status !== 'fulfilled') {
              violations.push(`HARD "${pe.title}" outcome facts are claimed but the reviewer did not confirm the required content is depicted (${hc.status}).`);
            } else {
              hardFulfilled.push(pe.id);
            }
          }
        }
      }
    }
    if (o.continues && !packEventId) {
      const prev = occByRef.get(o.continues) || index.state.occurrences.get(o.continues);
      if (prev && !prev.packEventId && prev.occurrenceId !== occ.occurrenceId) {
        // the box the previous beat belongs to (committed members plus earlier beats of this reply)
        const all = new Map<string, Occurrence>([...index.state.occurrences, ...[...occByRef.values()].map((x) => [x.occurrenceId, x] as [string, Occurrence])]);
        const root = sceneRoot(all, prev.occurrenceId);
        const members = [...all.values()].filter((m) => !m.packEventId && sceneRoot(all, m.occurrenceId) === root);
        if (breaksSceneBox(members, occ)) warnings.push(`occurrence "${o.title}": starts a new box (the scene box would exceed its time/place/size limits)`);
        else occ.continues = prev.occurrenceId;
      } else warnings.push(`occurrence "${o.title}": continues=${o.continues} ignored (unknown or canonical box)`);
    }
    occByRef.set(o.ref, occ);
    acceptedOccs.push({ raw: o, occ });
    occRecords.push({
      recordId: newId('rec'), kind, storyTime: occ.time, sourceRefs: [], factsSetOrUnset: deltas, eventOccurrenceIds: [occ.occurrenceId],
      occurrences: [occ], visibility: occ.visibility, summary: `${o.backstory ? 'backstory: ' : ''}${occ.title}${packEventId ? ` (${disposition} ${packEventId})` : ''}`,
      evidenceKind: 'direct', packEventId, disposition, dispositionReason: packEventId ? `depicted in accepted reply: "${o.quote.slice(0, 120)}"` : undefined,
    });
  }
  // transitions referencing a missing occurrence ref become loose
  for (const [ref, ds] of transitionsByRef) if (!occByRef.has(ref)) ds.forEach((d) => looseDeltas.push({ d, quote: '' }));

  // C17: HARD outcome facts can only be produced by the HARD occurrence itself
  for (const { d } of looseDeltas) {
    const hid = preempted(d, sceneEnd.hi);
    if (hid) violations.push(`Fact ${d.entity_id}.${d.predicate} is a required outcome of pending HARD "${pack.events.get(hid)!.title}"; it can only be established by depicting that event occurring at its authored time.`);
  }
  for (const r of occRecords) {
    if (r.packEventId && pack.events.get(r.packEventId)?.classification === 'HARD') continue;
    for (const d of r.factsSetOrUnset) {
      const hid = preempted(d, r.storyTime.hi);
      if (hid) violations.push(`"${r.summary}" sets ${d.entity_id}.${d.predicate}, a required outcome of pending HARD "${pack.events.get(hid)!.title}", without that event occurring.`);
    }
  }

  // HARD deadlines crossed by this reply must be realized (onscreen or by staged offscreen adjudication).
  for (const [id, c] of pendingHardMap) {
    if (hardFulfilled.includes(id) || g.stagedHard.has(id)) continue;
    if (isDue(c, sceneEnd.lo) || isDue(c, g.clockTick)) {
      violations.push(`HARD "${c.event.title}" is due by ${formatTick(c.hi)} and this reply reaches ${formatTick(Math.max(sceneEnd.lo, g.clockTick))}, but the event is not realized: ${c.event.required_description}`);
    } else if (!flashback && c.hi <= sceneEnd.hi) {
      // The end time's range reaches a HARD checkpoint the reply does not depict. lo is the least time the depicted events
      // need and the clock moves to lo; the rest of the range is unstated slack. So the scene ends before the checkpoint,
      // and the event stays due (staged offscreen once time passes it). Decided here, not by rewriting the reply (live:
      // two repairs of a quiet waiting scene, 15:35–16:00 around the 16:00 checkpoint).
      warnings.push(`scene end ${formatTick(sceneEnd.lo)}–${formatTick(sceneEnd.hi)} reaches the HARD checkpoint "${c.event.title}" at ${formatTick(c.hi)} without depicting it: taken as ending before it`);
      sceneEnd = { ...sceneEnd, hi: Math.max(sceneEnd.lo, c.hi - 1) };
    }
  }
  // Reviewer-reported contradictions of HARD contracts
  // HARD events not yet due at the end of this reply (and not depicted in it): see the reviewer-violation filter below.
  const depicted = new Set(ev.occurrences.map((o) => o.pack_event_id).filter(Boolean));
  const notDue = [...pendingHardMap.values()].filter((c) => !depicted.has(c.event.id) && !hardFulfilled.includes(c.event.id) && !g.stagedHard.has(c.event.id) && c.hi > Math.max(sceneEnd.lo, g.clockTick) && !(!flashback && c.hi <= sceneEnd.hi));
  for (const h of ev.hard_checks) {
    if (h.status !== 'contradicted') continue;
    // Not yet due: confinement, distance or obstacles do not contradict it (the world can still bring it
    // about, and the deadline rule forces it). A typed fact that rules out the outcome is caught above.
    const nd = notDue.find((c) => c.event.id === h.event_id);
    if (nd) { warnings.push(`reviewer "contradicted" for not-yet-due HARD "${nd.event.title}" ignored (deadline ${formatTick(nd.hi)}): ${h.quote || ''}`); continue; }
    violations.push(`Reviewer: text contradicts HARD "${pack.events.get(h.event_id)?.title || h.event_id}" (${h.quote || ''}).`);
  }

  // ---- player agency ---------------------------------------------------------------------------
  const pacing: NarrativePacing = g.pacing ?? DEFAULT_NARRATIVE_PACING;
  const inCombat = Boolean(g.combat?.ruled || ev.fight?.starts);
  const playerActions: PlayerAction[] = [];
  let playerActionViolations = 0;
  for (const a of ev.player_actions) {
    if (!hasQuote(a.quote)) continue;
    const auth = a.authorized_by_quote && g.userSource && quoteInText(a.authorized_by_quote, g.userText) ? { messageId: g.userSource.messageId, quote: a.authorized_by_quote } : null;
    // live: the reviewer left category out (its answer format lacked it) and the player character's own lines were
    // sent back as unlabelled acts; a quote that is plainly a spoken line is dialogue
    if (!a.category && spokenLine(a.quote)) a.category = 'dialogue';
    const strictAllowed = !!g.leap || voiceAllows(g.voice, a.category);
    const pacingAllowed = strictAllowed || voiceAllowsForPacing(g.voice, a.category, pacing, inCombat, a.quote);
    if (!auth && !pacingAllowed && g.mode === 'draft') {
      playerActionViolations++;
      violations.push(`The reply has the player character do something the player did not write and leaves to themselves${a.category ? ` (${a.category})` : ''}: "${a.quote}". Leave it to the player.`);
    } else if (!auth && !strictAllowed && pacingAllowed && g.mode === 'draft') {
      warnings.push(`Director pacing (${pacing}) routine-inertia exemption: allowed non-combat player act${a.category ? ` (${a.category})` : ''}: "${a.quote.slice(0, 120)}".`);
    }
    playerActions.push({ quote: a.quote, authorizedBy: auth, category: a.category ?? null });
  }

  // ---- state claims vs actual state (+ staged overlay, containment) -----------------------------
  const stateClaims: StateClaim[] = [];
  const cp = { tick: Math.max(sceneEnd.lo, g.clockTick) };
  const setInReply = (eid: Id, pred: Id, v: FactValue) =>
    occRecords.some((r) => r.factsSetOrUnset.some((d) => d.entity_id === eid && d.predicate === pred && (d.op === 'set' ? valuesEqual(d.value, v) : d.op === 'add' && claimMatches(d.value, v))));
  // A name or alias, or one of its words ("the market" for Old Market).
  const mentionsPlace = (eid: Id) => index.allNames(eid).some((n) => !!n && (text.includes(n)
    || n.split(/\s+/).some((w) => w.length >= 4 && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text))));
  // The clause of the reply a quote stands in (splitting on commas/semicolons as well as sentence breaks so an
  // unrelated name or pronoun in another clause of a long sentence does not trigger a false holder claim).
  const clauseOf = (quote: string) => {
    const at = text.indexOf(quote);
    if (at < 0) return quote;
    const stop = /[，,；;。！？!?.\n]/;
    let a = at, b = at + quote.length;
    while (a > 0 && !stop.test(text[a - 1])) a--;
    while (b < text.length && !stop.test(text[b])) b++;
    return text.slice(a, b);
  };
  // Does the clause speak of this person at all: by a name, or of someone by a pronoun (whom, code cannot tell: the
  // claim is then left to the check)?
  const speaksOf = (s: string, who: Id) => index.scanEntities(s).some((m) => m.id === who) || index.allNames(who).some((n) => !!n && s.includes(n))
    || /[你您我他她]|\b(you|your|yours|I|my|me|he|him|his|she|her|hers|they|them|their)\b/i.test(s);
  const checkClaim = (eid: Id, pred: Id, value0: FactValue, quote: string, label: string, atTick?: number) => {
    const value = coerceClaimValue(pack, pred, value0);
    // Each claim is checked at its own story checkpoint (flashbacks use then-valid facts).
    const claimCp = atTick !== undefined ? { tick: atTick } : cp;
    const f = factAt(index.state, eid, pred, claimCp);
    if (f.known && !claimMatches(f.value!, value) && claimComparable(pack, pred, value)) {
      if (atTick === undefined && setInReply(eid, pred, value)) return; // a genuine staged change with its own occurrence
      // A place's state is presupposed only by a reply that mentions the place: a door blasted open in a building
      // the registry does not know is not a claim about its district (live finding: 紫阳花庄's door filed as 第七学区.condition).
      if (index.entityKind(eid) === 'place' && !mentionsPlace(eid)) {
        warnings.push(`state claim "${quote.slice(0, 60)}" filed on ${index.entityName(eid)}.${pred} ignored: the reply does not mention that place`);
        return;
      }
      // Who holds an object is presupposed only by words about that person: where a thing stands or lies says
      // nothing of who has it (live finding: "the silver box standing by the shoe cabinet" filed as held by the
      // player a few hours after the player gave it away, and the game stopped at that message).
      if (pred === HOLDER && typeof value === 'string' && !speaksOf(clauseOf(quote), value)) {
        warnings.push(`state claim "${quote.slice(0, 60)}" filed as ${index.entityName(eid)}.${pred}=${JSON.stringify(value)} ignored: the clause does not speak of that holder`);
        return;
      }
      // The reply shows the change happening (the dog is hit and collapses) but the reviewer filed the new
      // state as a presupposition (live finding: three repairs of a correct reply). When an event of this
      // reply involves the entity, take the claim as that event's result. Never for coming back to life.
      const revival = typeof f.value === 'boolean' && f.value === false && value === true && /alive|living|存活|生存/i.test(pred);
      const host = atTick === undefined && !revival ? occRecords.find((r) => (r.occurrences || []).some((o) => o.affected.includes(eid) || o.actors.includes(eid))) : undefined;
      if (host) {
        const d: FactDelta = { op: pack.predicates.get(pred)?.value_type === 'entity_set' ? 'add' : 'set', entity_id: eid, predicate: pred, value };
        host.factsSetOrUnset.push(d);
        host.occurrences?.[0]?.outcome.push(d);
        warnings.push(`state claim "${quote.slice(0, 60)}" taken as a change this reply depicts: ${eid}.${pred}=${JSON.stringify(value)}`);
        return;
      }
      // An object the reply takes to be with someone else than the books say, where the books' holder was set more
      // than a day of the story ago: things change hands off the page, and a holder recorded long ago is as likely
      // wrong as the reply (live finding: a box filed with the player by a misread record failed every reply that
      // mentioned it a month later, with nothing the player could do). The reply's holder is taken, and said so.
      if (pred === HOLDER && atTick === undefined && f.validFrom !== undefined && cp.tick - f.validFrom > STALE_HOLDER_MINUTES
        && !preempted({ op: 'set', entity_id: eid, predicate: pred, value }, sceneEnd.hi)) {
        looseDeltas.push({ d: { op: 'set', entity_id: eid, predicate: pred, value, until: 'lasting' }, quote });
        warnings.push(`state claim "${quote.slice(0, 60)}": ${index.entityName(eid)} was last recorded with ${JSON.stringify(f.value)} over a day ago; the reply's holder ${JSON.stringify(value)} is taken`);
        return;
      }
      const rec = f.supportRecordId ? index.state.recordById.get(f.supportRecordId) : undefined;
      // taken as it stands by the player: the text's version becomes the record (else the next reply meets the same wall)
      if (g.accept && atTick === undefined && !preempted({ op: 'set', entity_id: eid, predicate: pred, value }, sceneEnd.hi)) {
        looseDeltas.push({ d: { op: 'set', entity_id: eid, predicate: pred, value, until: 'lasting' }, quote });
        warnings.push(`state claim "${quote.slice(0, 60)}": ${index.entityName(eid)}.${pred} was recorded as ${JSON.stringify(f.value)}; the accepted text's ${JSON.stringify(value)} is taken`);
        return;
      }
      violations.push(`${label} "${quote}" presupposes ${index.entityName(eid)}.${pred}=${JSON.stringify(value)}, but the actual state is ${JSON.stringify(f.value)} (established by: ${rec?.summary || 'record'}). No supported change is recorded through this scene.`);
      return;
    }
    if (!f.known) {
      // containment: an unknown own state inside a destroyed parent
      const st = index.entityState(eid, claimCp);
      for (const p of st.parents) {
        const pf = factAt(index.state, p.parentId, pred, claimCp);
        if (pf.known && typeof pf.value === 'string' && DESTRUCTIVE.test(pf.value) && !valuesEqual(pf.value, value)) {
          violations.push(`${label} "${quote}" presents ${index.entityName(eid)} as ${pred}=${JSON.stringify(value)}, but it lies inside ${p.parentName}, whose ${pred} is ${JSON.stringify(pf.value)}, and no supported exception is recorded.`);
        }
      }
    }
  };
  // the people or things a claimed value names are those entities, by id or by name (live: 食蜂派阀.members claimed as
  // ["帆风润子","口囃子早鸟","食蜂操祈"] against the state's ["hokaze-junko","kobayashi-satori","shokuhou-misaki"] failed a
  // reply); null: one of them is no known entity (nothing to compare)
  const claimValue = (pred: Id, v: FactValue): FactValue | null => {
    const type = pack.predicates.get(pred)?.value_type;
    const one = (x: unknown) => (typeof x === 'string' && x.trim() ? resolveId(x.trim()) : null);
    if (type === 'entity_ref') return one(v);
    if (type === 'entity_set') { const ids = (Array.isArray(v) ? v : [v]).map(one); return ids.length && ids.every(Boolean) ? [...new Set(ids as Id[])] : null; }
    return v;
  };
  for (const c of ev.state_claims) {
    if (!hasQuote(c.quote)) continue;
    const eid = resolveId(c.entity_id);
    if (!eid || !pack.predicates.has(c.predicate)) continue;
    const value = claimValue(c.predicate, c.value);
    if (value === null) { warnings.push(`state claim "${c.quote.slice(0, 60)}" on ${index.entityName(eid)}.${c.predicate} not checked: ${JSON.stringify(c.value)} names no known entity`); continue; }
    stateClaims.push({ entity_id: eid, predicate: c.predicate, value, quote: c.quote });
    if (flashback && !c.at) continue; // a flashback claim without its time cannot be checked against the present
    checkClaim(eid, c.predicate, value, c.quote, c.at ? 'Flashback' : 'Narration', c.at ? toTick(c.at) : undefined);
  }
  // discovery "expected" facts on narrator-asserted claims are checked deterministically too
  for (const c of g.claims) {
    if (!c.expected || !['narrator', 'new_event'].includes(c.assertion) || flashback) continue;
    if (!quoteInText(c.quote, text)) continue;
    const eid = resolveId(c.expected.entity_id);
    if (!eid || !pack.predicates.has(c.expected.predicate)) continue;
    const value = claimValue(c.expected.predicate, c.expected.value as FactValue);
    if (value !== null) checkClaim(eid, c.expected.predicate, value, c.quote, 'Claim');
  }

  // ---- coverage: every discovered claim needs a verdict; contradictions block --------------------
  const coverage = g.retrieval.entries.map((e) => ({ ...e }));
  const coverageGaps: string[] = [];
  const checks = new Map(ev.claim_checks.map((c) => [c.claim_id, c]));
  for (const c of g.claims) {
    const chk = checks.get(c.id);
    if (!chk) {
      const realNarrativeGap = !c.synthetic
        && ['narrator', 'new_event'].includes(c.assertion)
        && ['recollection', 'causal'].includes(c.kind);
      if (realNarrativeGap) coverageGaps.push(`claim ${c.id} ("${c.quote.slice(0, 80)}") was not reviewed`);
      else warnings.push(`unreviewed ${c.synthetic ? 'synthetic' : `${c.assertion}/${c.kind}`} claim ${c.id} ("${c.quote.slice(0, 80)}") downgraded to warning`);
      continue;
    }
    if (chk.verdict === 'contradiction') violations.push(`Contradiction with actual history/state: "${c.quote}"${chk.note ? ` — ${chk.note}` : ''}`);
    // Only claims about what HAPPENED (recollections, causes) need an actual record. Present-scene
    // details without a record are compatible new details unless they contradict something.
    if (chk.verdict === 'unsupported' && ['recollection', 'causal'].includes(c.kind) && ['narrator', 'new_event'].includes(c.assertion)) {
      violations.push(`Unsupported historical claim (no actual record): "${c.quote}"${chk.note ? ` — ${chk.note}` : ''}`);
    } else if (chk.verdict === 'unsupported' && ['narrator', 'new_event'].includes(c.assertion)) {
      warnings.push(`present-state detail without a record (accepted as new detail): "${c.quote.slice(0, 80)}"`);
    }
    if (chk.verdict === 'unsupported' && c.kind === 'recollection' && c.assertion === 'dialogue') warnings.push(`character recollection without record (kept as a belief): "${c.quote.slice(0, 80)}"`);
  }
  for (const e of coverage) {
    const looked = e.lookups.entityIds.length + e.lookups.occurrenceIds.length + e.lookups.canonEventIds.length > 0 || e.disposition === 'new' || e.disposition === 'unresolved';
    e.checked = looked;
    if (!looked) coverageGaps.push(`reference ${e.refId} has no lookup`);
    if (e.disposition === 'unresolved' && e.kind === 'event' && ['narrator'].includes(e.assertion) && e.quote && quoteInText(e.quote, text)) {
      // an asserted past event with no actual record must be reviewed explicitly
      const chk = [...checks.values()].find((c) => c.claim_id === e.refId);
      if (chk && chk.verdict === 'unsupported') violations.push(`The reply asserts a past event with no actual record: "${e.quote}"`);
    }
  }
  // A HARD event that is not yet due is never a violation: the scene may end before it, and the world
  // can still bring it about offscreen (adjudicated when story time passes it). Deadlines are enforced
  // above; an explicit contradiction comes through hard_checks. Reviewer complaints about such an event
  // ("no escape route yet", "the meeting is not depicted") are therefore ignored.
  for (const v of ev.violations) {
    // the reviewer itself marked it non-blocking (minor/acceptable); a missing flag counts as blocking
    if (v.blocking === false) { warnings.push(`non-blocking reviewer note: ${v.detail.slice(0, 160)}`); continue; }
    // A message already in the chat cannot be repaired: whether it can stay is the reviewer's decision
    // (retain / conflict). A complaint about a message it keeps — e.g. a card greeting that is a setup
    // instruction rather than a story scene (live finding) — is a note, not an editorial conflict.
    if (g.mode === 'retained' && ev.decision === 'retain') { warnings.push(`reviewer note on a retained message: ${v.detail.slice(0, 160)}`); continue; }
    if (v.quote && !quoteInText(v.quote, text)) { warnings.push(`reviewer violation without valid evidence ignored: ${v.detail}`); continue; }
    // Pulling the player toward something they declined is its own problem, never "restating a HARD event"
    // (it may name one): it bypasses the HARD-noise filter below.
    if (/engagement[_ ]pressure/i.test(v.code) && !g.bindingDecisions) { warnings.push(`touches a decision the player left as a wish (not enforced): ${v.detail.slice(0, 200)}${v.quote ? ` ("${v.quote}")` : ''}`); continue; }
    // live: the reviewer also sent back the player character's lines as a free-text violation ("the reply writes
    // dialogue for the player character") although the player lets the GM write dialogue
    // live: with no OOC directions this turn, the reviewer called the user's preset preamble ("好的，这是你需求的最终输出：",
    // hidden by the user's own regex) an OOC leak
    if (/ooc[_ ]?leak/i.test(v.code) && !g.hasOoc) { warnings.push(`reviewer "ooc_leak" ignored: the player gave no out-of-character directions this turn: ${v.detail.slice(0, 160)}`); continue; }
    if (/ooc[_ ]?leak/i.test(v.code)) { violations.push(`The reply gives away the player's out-of-character instructions: ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}. Apply them silently — no thoughts, plans or narration about them.`); continue; }
    const agency = /agency|player[_ ]?(act|voice|dialogue|speech|line)|godmod|puppet/i.test(v.code) || (/玩家|player/i.test(v.detail) && /代写|替玩家|台词|player_only|on (the )?player'?s? behalf|for the player/i.test(v.detail));
    if (agency) {
      if (!v.quote && playerActionViolations === 0) {
        warnings.push(`vague agency complaint without verbatim quote (no player_actions violations) downgraded to warning: ${v.detail.slice(0, 160)}`);
        continue;
      }
      const act = v.quote ? playerActions.find((a) => quoteInText(v.quote!, a.quote) || quoteInText(a.quote, v.quote!)) : undefined;
      const kind = act?.category ?? (v.quote && spokenLine(v.quote) ? 'dialogue' : null);
      const redDetail = !kind && RED_AGENCY_DETAIL_RE.test(v.detail);
      if (!!g.leap || (!redDetail && voiceAllowsForPacing(g.voice, kind, pacing, inCombat, v.quote))) { warnings.push(`reviewer complaint about a player-character act the settings/pacing let the GM write (${kind || 'routine'}) ignored: ${v.detail.slice(0, 160)}`); continue; }
      if (!inCombat && pacing !== 'slow' && (g.voice.actions || g.voice.trivial) && !redDetail && !act && /movement|移动|走[过出进到回]|前往|离开|路过|推门|结账|walk|step|move|transit/i.test(`${v.code} ${v.detail}`)) {
        warnings.push(`reviewer complaint about routine movement under ${pacing} pacing downgraded to warning: ${v.detail.slice(0, 160)}`);
        continue;
      }
      // live: "走一路烧一路魔法陷阱" — the reviewer authorized the burning in player_actions, then still sent back the
      // incantation and the fire as player-only skills the player had not spelled out
      if (act?.authorizedBy) { warnings.push(`reviewer complaint about a player-character act the player's message authorizes ("${act.authorizedBy.quote}") ignored: ${v.detail.slice(0, 160)}`); continue; }
      // live: "the reply has 美铃 and 刀夜 go along without the player agreeing", quoting 美铃's own request, in a reply
      // that ended on 食蜂 asking the player what she would do. A player-character act is in the reviewer's
      // player_actions (checked above) or at least names the player character; evidence that does neither is
      // someone else's line.
      if (!act && v.quote && g.playerId) {
        const playerBodyIds = g.index.bodyClusterOf(g.playerId);
        const playerBodySet = new Set(playerBodyIds);
        const names = uniq(playerBodyIds.flatMap((pid) => g.index.allNames(pid)).flatMap((n) => [n, ...n.split(/[·・\s]/)]).filter((n) => n.length >= 2));
        // (by a name, or by words the story uses for them: 称呼)
        if (names.length && !names.some((n) => v.quote!.includes(n)) && !g.index.scanEntities(v.quote).some((m) => playerBodySet.has(m.id))) { warnings.push(`reviewer complaint about the player character ignored: its evidence is not something the player character does ("${v.quote.slice(0, 80)}"): ${v.detail.slice(0, 160)}`); continue; }
      }
    }
    // Style/portrayal polish note: never triggers a full rewrite.
    if (/caricature/i.test(v.code)) { warnings.push(`A character acts as a caricature of themselves: ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}. Write them as the person the story shows, with the common sense of their age and situation.`); continue; }
    if (/engagement[_ ]pressure/i.test(v.code)) { violations.push(`The reply pulls the player toward something they declined or deferred: ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}. Do not press it again through anyone or anything; let the world go on without it.`); continue; }
    if (/wrong[_ -]?address/i.test(v.code)) { warnings.push(`reviewer form-of-address note (non-blocking): ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}`); continue; }
    // Recognition: give 1 repair chance (attempt === 0 / chanceBlocking !== false), then downgrade to warning so it never stalls.
    if (/^recognition$/i.test(v.code.trim())) { (g.chanceBlocking === false ? warnings : violations).push(`Reviewer: ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}`); continue; }
    if (!REDLINE_VIOLATION_CODE_RE.test(v.code) && (STRAY_TIME_CODE_RE.test(v.code) || STRAY_FORMAT_CODE_RE.test(v.code))) {
      warnings.push(`stray reviewer ${STRAY_TIME_CODE_RE.test(v.code) ? 'timing/pacing' : 'format/style'} note (non-blocking): ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}`);
      continue;
    }
    // HARD conformance is decided by the structured HARD checks and deadlines above. A free-text
    // complaint that only restates a HARD event (live finding: the reviewer treated the canonical ROUTE
    // in the description as actual history and called the player's own actions a contradiction) is
    // ignored when that event is not yet due or is confirmed fulfilled in this reply.
    const about = [...pendingHardMap.values()].find((c) => (notDue.includes(c) || hardFulfilled.includes(c.event.id)) && refersToHard(`${v.code} ${v.detail}`, c.event.id, c.event.title, c.event.required_description || ''));
    if (about && !/without a credible cause/.test(v.detail)) { warnings.push(`reviewer violation restating HARD "${about.event.title}" ignored (${hardFulfilled.includes(about.event.id) ? 'fulfilled in this reply' : 'not yet due'}): ${v.detail.slice(0, 160)}`); continue; }
    violations.push(`Reviewer: ${v.detail}${v.quote ? ` ("${v.quote}")` : ''}`);
  }
  if (/\[CANON[ _]ENGINE|ACTUAL HISTORY|FUTURE OBLIGATIONS|"entity_id"|<\/?canon/i.test(text)) violations.push('The reply leaks internal engine labels/JSON into the narrative.');

  // ---- plan transitions ------------------------------------------------------------------------
  const enactedSteps: string[] = [];
  const eligibleOrder = g.orderStepIds?.length ? new Set(g.orderStepIds) : null;
  const eligibleSide = g.sideStepIds?.length ? new Set(g.sideStepIds) : null;
  for (const s of ev.step_enactments || []) {
    const step = g.plan?.steps.find((x) => x.step_id === s.step_id);
    const occ = occByRef.get(s.occurrence_ref);
    if (!step && eligibleOrder && s.step_id.startsWith('order:')) {
      if (!eligibleOrder.has(s.step_id)) continue;
      // A reference is not a planner step. Attach it strictly to an evidenced beat of the active reply,
      // while aligning with side: steps by allowing diverged/player-driven completions and any contiguous
      // verbatim quote present in the candidate text. Replaying a different swipe removes it with the beat.
      const matches = ev.occurrences.filter(o => o.ref === s.occurrence_ref);
      const source = matches[0];
      const rec = occ && occRecords.find(r => r.eventOccurrenceIds.includes(occ.occurrenceId));
      const quote = normalizeText(s.quote);
      if (!occ || !rec || matches.length !== 1 || ev.decision !== 'retain' || flashback ||
          source.backstory || source.disposition === 'ongoing' ||
          occ.inProgressOf || occ.undated || occ.time.hi < g.clockTick || occ.time.lo > sceneEnd.hi ||
          (occ.origin !== 'gm' && occ.origin !== 'player') || rec.evidenceKind !== 'direct' ||
          quote.length < 2 || !/[\p{L}\p{N}]/u.test(quote) || !quoteInText(quote, text, { allowEllipsis: false })) {
        warnings.push('顺位剧情缺少本轮完成的直接证据，已保留当前进度。');
        continue;
      }
      (rec.orderStepIds ??= []).push(s.step_id);
      eligibleOrder.delete(s.step_id);
      continue;
    }
    if (!step && eligibleSide && s.step_id.startsWith('side:')) {
      if (!eligibleSide.has(s.step_id)) continue;
      // Side-line objectives remain strictly bound to the active reply, while permitting diverged
      // outcomes and any verbatim quote present in the candidate text (not necessarily identical to source.quote).
      const matches = ev.occurrences.filter(o => o.ref === s.occurrence_ref);
      const source = matches[0];
      const rec = occ && occRecords.find(r => r.eventOccurrenceIds.includes(occ.occurrenceId));
      const quote = normalizeText(s.quote);
      if (!occ || !rec || matches.length !== 1 || ev.decision !== 'retain' || flashback ||
          source.backstory || source.disposition === 'ongoing' ||
          occ.inProgressOf || occ.undated || occ.time.hi < g.clockTick || occ.time.lo > sceneEnd.hi ||
          (occ.origin !== 'gm' && occ.origin !== 'player') || rec.evidenceKind !== 'direct' ||
          quote.length < 2 || !/[\p{L}\p{N}]/u.test(quote) || !quoteInText(quote, text, { allowEllipsis: false })) {
        warnings.push('支线剧情缺少本轮完成的直接证据，已保留当前进度。');
        continue;
      }
      (rec.sideStepIds ??= []).push(s.step_id);
      eligibleSide.delete(s.step_id);
      continue;
    }
    if (!step || !occ || !hasQuote(s.quote)) { warnings.push(`step enactment ${s.step_id} ignored (unknown step/occurrence or invalid evidence)`); continue; }
    enactedSteps.push(step.step_id);
    const rec = occRecords.find((r) => r.eventOccurrenceIds.includes(occ.occurrenceId));
    if (rec) rec.enactedStepIds = [...(rec.enactedStepIds || []), step.step_id];
  }

  // ---- assemble records --------------------------------------------------------------------------
  if (runtimeEntities.length) {
    records.push({
      recordId: newId('rec'), kind: 'runtime_entity', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Introduced: ${runtimeEntities.map((r) => r.name).join(', ')}`, evidenceKind: 'direct', runtimeEntities,
    });
  }
  // chronological order of occurrences
  occRecords.sort((a, b) => a.storyTime.lo - b.storyTime.lo);
  records.push(...occRecords);
  if (looseDeltas.length) {
    records.push({
      recordId: newId('rec'), kind: 'world_event', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: looseDeltas.map((x) => x.d), eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Facts established in reply: ${looseDeltas.map((x) => `${x.d.entity_id}.${x.d.predicate}`).join(', ')}`, evidenceKind: 'direct',
    });
  }
  // ---- contacts that reached the player (narrative integration) ---------------------------------------
  for (const k of ev.contacts || []) {
    if (!hasQuote(k.quote)) { warnings.push(`contact "${(k.quote || '').slice(0, 40)}" ignored: evidence not found in text`); continue; }
    const actors = uniq((k.actors || []).map(resolveId).filter(Boolean) as Id[]).filter((a) => a !== g.playerId);
    let scopeKind = k.scope_kind, scopeRef = String(k.scope_ref || '').trim(), label = (k.scope_label || '').trim();
    if (scopeKind === 'event') { if (!pack.events.has(scopeRef)) { warnings.push(`contact "${k.quote.slice(0, 40)}": unknown event ${scopeRef}, kept as a storyline`); scopeKind = 'storyline'; label ||= scopeRef; } else label ||= pack.events.get(scopeRef)!.title; }
    else if (scopeKind === 'arc') { const a = pack.pack.arcs.find((x) => x.id === scopeRef); if (!a) { scopeKind = 'storyline'; label ||= scopeRef; } else label ||= a.title; }
    else if (scopeKind === 'faction') { const id = resolveId(scopeRef); if (!id) { scopeKind = 'storyline'; label ||= scopeRef; } else { scopeRef = id; label ||= index.entityName(id); } }
    else if (scopeKind === 'contact') { const c = index.state.contacts.find((x) => x.recordId === scopeRef); if (c) { scopeKind = c.scopeKind; scopeRef = c.scopeRef; label ||= c.scopeLabel; } else { scopeKind = 'storyline'; label ||= scopeRef; } }
    // live: the same matter filed once under its event and once as a free storyline ("追击欧莉安娜" for the event
    // "使徒十字篇：追击欧莉安娜"): a label naming one pack event or arc, or an earlier contact's matter, is filed there
    // a storyline ref an earlier contact already uses (the reviewer repeating its scope) stays that matter
    const same = scopeKind === 'storyline' ? index.state.contacts.find((c) => c.scopeKind === 'storyline' && c.scopeRef === scopeRef) : undefined;
    if (same) label = same.scopeLabel;
    else if (scopeKind === 'storyline') { const m = matchScope(pack, index.state.contacts, label || scopeRef); if (m) ({ scopeKind, scopeRef, label } = m); }
    if (scopeKind === 'storyline' && !same) { label ||= scopeRef || k.quote.slice(0, 40); scopeRef = String(label).normalize('NFKC').toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'storyline'; }
    // the offered suggestion is credited only when the contact is about the same thing
    const req = (g.required || []).find((o) => k.opportunity_id === o.id || reached(index.state, o, [{ scopeKind, scopeRef, actors }]));
    const opp = req ? req.id : g.offered && k.opportunity_id === g.offered.id && g.offered.scopeKind === scopeKind && g.offered.scopeRef === scopeRef ? g.offered.id : null;
    // the offered small job, delivered (about the same matter): it lapses at the start of the next day unless taken
    const job = !!g.offered?.sideJob && g.offered.scopeKind === scopeKind && g.offered.scopeRef === scopeRef;
    records.push({
      recordId: newId('rec'), kind: 'world_contact', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Contact (${k.kind}) about ${label}: ${k.quote.slice(0, 120)}`, evidenceKind: 'direct',
      contact: { scopeKind, scopeRef, scopeLabel: label.slice(0, 300), opportunityId: opp ?? (job ? g.offered!.id : null), contactKind: k.kind, actors, quote: k.quote.slice(0, 300), ...(job ? { sideJob: true, expires: Math.floor(sceneEnd.lo / 1440) * 1440 + 1440, job: g.offered!.contact.slice(0, 300) } : {}) },
    });
  }
  // ---- relations between two people (the player character like anyone), as this reply changes them --------------
  const evidence = (q?: string | null) => hasQuote(q) || quoteInText(q || '', g.userText || '');
  const relationDrafts: RecordDraft[] = [];
  // an id, a new_entities ref, or a name as written (a looser match would tie someone new to a known person)
  // (the player character by any of their names or by their id cut short, live "rt.player.神光爱丽丝" for
  // rt.player.神光爱丽丝.bc6a3c: whoIs)
  const relationRef = (x: string): Id | null => {
    if (refToId.has(x) || runtimeEntities.some((r) => r.id === x)) return resolveId(x);
    return index.whoOne(x, { text, extra: names, exact: true, readIds: true, at });
  };
  const said = (t: string) => normalizeName(g.userText || '').includes(normalizeName(t));
  /** The forms of address the review gives for a pair that the text bears out, each on the side of the one who uses
   *  it. A form is someone's own (live: the review put the player's 「电电」 for 美琴 on 美琴's side, from 美琴 putting up
   *  with the name):
   *  - its quote has the term, and is in the text: the reply for anyone else's form; the player character's forms are
   *    the player's own words, never the reply's (user: the GM once had the player call 美琴 姐姐大人 — 黑子's form —
   *    and must not make that a fact), so the player's message has the term;
   *  - a term is one side's: the same term the other way round — in this review, or as the other's form in the
   *    relation as it is — is a side misread; the player's own word for it is kept, any other is left out. */
  const formsShown = (list: unknown, people: [Id, Id], label: string, name: (id: Id) => string) => {
    const now = index.relationNow(people[0], people[1]);
    const all = cleanForms(list, people, relationRef);
    const key = (t: string) => normalizeName(t);
    const out: typeof all = [];
    for (const f of all) {
      const where = `relation "${label}": form of address 「${f.term}」 (${name(f.by)} → ${name(f.to)}, ${f.use})`;
      const isPlayer = f.by === g.playerId;
      if (f.use !== 'dropped' && !key(f.quote).includes(key(f.term))) { warnings.push(`${where} ignored: its quote does not have the term`); continue; }
      if (isPlayer ? !(said(f.term) || (f.use === 'dropped' && quoteInText(f.quote, g.userText || ''))) : !hasQuote(f.quote)) {
        warnings.push(`${where} ignored: ${isPlayer ? "the player's message does not have it (the player character's forms are the player's own words)" : 'its quote is not in the reply'}`);
        continue;
      }
      const otherWay = f.use !== 'dropped' && (all.some((x) => x !== f && x.by === f.to && x.use !== 'dropped' && key(x.term) === key(f.term))
        || !!now?.views.find((v) => v.who === f.to)?.address?.some((a) => key(a.term) === key(f.term)));
      if (otherWay && !(isPlayer && said(f.term))) { warnings.push(`${where} ignored: 「${f.term}」 is ${name(f.to)}'s for ${name(f.by)} — a form belongs to the one who uses it`); continue; }
      out.push(f);
    }
    return out;
  };
  for (const r of ev.relations || []) {
    let bond = String(r.bond || '').trim().slice(0, 400);
    const label = (r.people || []).join(' / ');
    if ((r.people || []).length !== 2) continue;
    if (!evidence(r.quote)) { warnings.push(`relation "${label}" ignored: evidence not found in text`); continue; }
    // someone who now has a relation that matters becomes a person of the chat (like the Persona's own people)
    const ids = r.people.map((x) => {
      const id = relationRef(String(x || '').trim());
      // (someone new is introduced only with what they are to the other)
      if (id || !bond || !String(x || '').trim() || /^rt\.|^[a-z][a-z0-9_.-]*$/.test(String(x).trim())) return id;
      const nid = `rt.person.${slug(String(x).trim())}.${newId('e').slice(2, 8)}`;
      runtimeEntities.push({ id: nid, name: String(x).trim().slice(0, 100), aliases: [], kind: 'person', description: bond });
      refToId.set(String(x).trim(), nid);
      return nid;
    });
    if (!ids[0] || !ids[1] || ids[0] === ids[1] || !ids.every((id) => isPerson(id!))) { warnings.push(`relation "${label}" ignored: not two known people`); continue; }
    const people = ids as [Id, Id];
    // what they are to each other is given anew when it changes; a change of another part only (a nickname taken up)
    // keeps the bond the relation has. Two with no relation yet need it.
    if (!bond && !index.relationNow(people[0], people[1])) { warnings.push(`relation "${label}" ignored: two with no relation yet need what they are to each other (bond)`); continue; }
    const name = (id: Id) => (index.entityExists(id) ? index.entityName(id) : runtimeEntities.find((x) => x.id === id)?.name || id);
    const forms = formsShown(r.address, people, label, name);
    // A bond never carries forms of address (live, twice, though the review is told so: 「刚互定「小黑」「小光」的称呼」,
    // 「色鬼同好，刚约定互称「小光」与「小黑子」」): a new bond that writes out a form of this change in quotation marks keeps
    // the bond the relation has (two with no relation yet keep theirs: they need one).
    const quotes = ['「」', '『』', '“”', '""', '‘’', "''"];
    if (bond && index.relationNow(people[0], people[1]) && forms.some((f) => quotes.some((q) => bond.includes(q[0] + f.term + q[1])))) {
      warnings.push(`relation "${label}": bond 「${bond}」 not taken: it writes out a form of address, which goes in address; the bond stays as it was`);
      bond = '';
    }
    // (a side whose forms of address alone change gives those only: merged into the relation, the rest stays)
    const views = people.map((who) => {
      const v = cleanViews(r.views, people, relationRef).find((x) => x.who === who);
      const address = forms.filter((f) => f.by === who).map((f) => ({ term: f.term, use: f.use, ...(f.when ? { when: f.when } : {}) }));
      return { who, ...(address.length ? { address } : {}), sees: v?.sees || '' };
    }).filter((v) => v.sees || v.address?.length);
    const together = String(r.together || '').trim().slice(0, 400);
    if (!bond && !views.length && !together && !r.ended) continue;
    relationDrafts.push({
      recordId: newId('rec'), kind: 'relation', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `Relation: ${name(people[0])} – ${name(people[1])}: ${r.ended ? 'ENDED: ' : ''}${bond || '(as before)'}`.slice(0, 300), evidenceKind: 'direct',
      relations: [{ people, bond, views, ...(together ? { together } : {}), ...(r.ended ? { ended: true } : {}), quote: String(r.quote).slice(0, 300), source: 'play' }],
    });
  }
  // people first met here: introduced before their relations (when no other new entity made the record above)
  if (runtimeEntities.length && !records.some((r) => r.kind === 'runtime_entity')) records.push({
    recordId: newId('rec'), kind: 'runtime_entity', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] }, summary: `Introduced: ${runtimeEntities.map((r) => r.name).join(', ')}`, evidenceKind: 'direct', runtimeEntities,
  });
  if (renames.length) records.push({
    recordId: newId('rec'), kind: 'runtime_entity', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] }, summary: `Named: ${renames.map((r) => `${index.entityName(r.id)} is ${r.name}`).join(', ')}`, evidenceKind: 'direct', renames,
  });
  records.push(...relationDrafts);
  // ---- 战斗: states this reply changes, a fight it starts, and the reply held to the ruling (combat/review.ts) ----
  if (g.combat) {
    // the people a canon event brings into this reply (one it must show, or one it shows), who are not in the fight
    const storyPeople = uniq([...(g.chanceCompanions || []).map((c) => c.eventId), ...ev.occurrences.map((o) => o.pack_event_id).filter((x): x is Id => !!x)]
      .flatMap((e) => pack.events.get(e)?.entity_ids || [])).filter((id) => pack.entities.get(id)?.kind === 'person' && !g.combat!.fighters.includes(id) && id !== g.playerId);
    const cb = gateCombat(g.combat, ev, text, g.userText, (x) => relationRef(String(x)), sceneEnd, (w) => !!storyPeople.length && index.scanEntities(w).some((m) => storyPeople.includes(m.id)));
    records.push(...cb.records);
    violations.push(...cb.violations);
    warnings.push(...cb.warnings);
  }
  // ---- 主动敌对: grudges taken up and settled, a grudge acted on, and what was due came (hostility/review.ts) ----
  if (g.hostility) {
    const hs = gateHostility(g.hostility, ev, { index, text, userText: g.userText, resolve: (x) => relationRef(String(x)), isPerson, records, sceneEnd, draft: g.mode === 'draft' && !g.leap, chanceBlocking: g.chanceBlocking });
    records.push(...hs.records);
    violations.push(...hs.violations);
    warnings.push(...hs.warnings);
  }
  // ---- what people know about the player character, as this reply changes it --------------
  if (g.playerId) {
    for (const t of ev.player_knowers || []) {
      const name = String(t.who || '').trim();
      if (!name || !evidence(t.quote)) { warnings.push(`knower "${name || (t.quote || '').slice(0, 40)}" ignored: evidence not found in text`); continue; }
      const id = (t.existing_id ? resolveId(t.existing_id) : null) || resolveId(name);
      if (id === g.playerId) continue;
      const about = String(t.about || '').trim().slice(0, 400);
      if (!about && !t.level) continue;
      const label = (id && index.entityExists(id) ? index.entityName(id) : runtimeEntities.find((r) => r.id === id)?.name) || name;
      records.push({
        recordId: newId('rec'), kind: 'player_tie', storyTime: { ...sceneEnd }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] }, summary: `Who knows: ${label} — ${about}`.slice(0, 300), evidenceKind: 'direct',
        tie: { who: id, name: label, level: t.level || 'identity', about, quote: t.quote.slice(0, 300), source: 'play' },
      });
    }
  }
  // a required contact the reply leaves out (it may also show the player already in the event itself)
  if (g.mode === 'draft' && !g.leap) {
    const made = records.filter((r) => r.contact).map((r) => r.contact!);
    const inEvent = new Set(ev.occurrences.filter((o) => o.pack_event_id).map((o) => o.pack_event_id));
    for (const o of g.required || []) {
      if (made.some((m) => m.opportunityId === o.id) || reached(index.state, o, made) || (o.targetEventId && inEvent.has(o.targetEventId))) continue;
      const windowClosing = o.latest != null && sceneEnd.lo >= o.latest;
      (windowClosing || g.chanceBlocking !== false ? violations : warnings).push(`The world must reach the player character in this reply about "${o.scopeLabel}" (${o.requiredBasis || o.motivation}), but the reply does not show it: ${opportunityBy(index, o).join(', ')} reach them — ${o.contact} Wherever they are and whatever they are doing: after what the player does in this reply, or interrupting it when the matter begins first. Leave their answer to the player.`);
    }
  }
  const sceneEntities = uniq((ev.scene_entities || []).map(resolveId).filter(Boolean) as Id[]);
  const entityLabel = (id: Id) => (index.entityExists(id) ? index.entityName(id) : runtimeEntities.find((r) => r.id === id)?.name || id);
  const rawPresent = uniq((ev.present || []).map((x) => resolveId(String(x || '').trim())).filter((x): x is Id => !!x && (index.entityExists(x) ? index.entityKind(x) === 'person' : runtimeEntities.some((r) => r.id === x && r.kind === 'person'))));
  // Strip remote-only entities from reply-end physical `present` (only appearing in remote channel occurrences in this reply).
  const nonBackstoryOccs = acceptedOccs.filter(({ raw, occ }) => !raw.backstory && !occ.undated);
  const inPersonActors = new Set<Id>(nonBackstoryOccs.filter(({ occ }) => !occ.unverified && (!occ.channel || occ.channel === 'in_person')).flatMap(({ occ }) => occ.actors));
  const remoteOnlyCandidates = new Set<Id>(nonBackstoryOccs.filter(({ occ }) => occ.channel === 'direct_message' || occ.channel === 'group_channel' || occ.channel === 'public_media').flatMap(({ occ }) => [...occ.actors, ...occ.affected]));
  const present: Id[] = [];
  for (const id of rawPresent) {
    if (id !== g.playerId && remoteOnlyCandidates.has(id) && !inPersonActors.has(id)) {
      warnings.push(`present: "${entityLabel(id)}" only appeared in remote channel occurrences in this reply (stripped from physical present)`);
      continue;
    }
    present.push(id);
  }

  // ---- dynamic identity_links validation (reveal & create) -------------------------------------
  const baseLinks = index.identityLinksNow();
  const basePackStyle = baseLinks.map((l) => ({
    people: [l.a, l.b] as [Id, Id],
    mode: l.mode,
    secrecy: l.secrecy,
    knower_ids: l.knowerIds,
    ...(l.note ? { note: l.note } : {}),
    ...(l.sourceRefs ? { source_refs: l.sourceRefs } : {}),
  }));
  const identityLinkChanges: IdentityLinkChange[] = [];
  const validatedLinkPairs = new Set<string>();
  const currentLinks = (): ResolvedIdentityLink[] => (
    identityLinkChanges.length ? resolveIdentityLinks(basePackStyle, identityLinkChanges) : baseLinks
  );
  const overlapsSpan = (aQuote: string, bQuote: string): boolean => {
    if (quoteInText(aQuote, bQuote) || quoteInText(bQuote, aQuote)) return true;
    const ia = text.indexOf(aQuote), ib = text.indexOf(bQuote);
    return ia >= 0 && ib >= 0 && ia < ib + bQuote.length && ib < ia + aQuote.length;
  };
  const unverifiedOccQuotes = (ev.occurrences || []).filter((o) => o.unverified === true && hasQuote(o.quote)).map((o) => o.quote);
  const effectivePresentSet = new Set<Id>([...present, ...(g.playerId ? [g.playerId] : [])]);
  for (const item of ev.identity_links || []) {
    const label = (item.people || []).join(' / ');
    if (flashback) { warnings.push(`identity_link "${label}" ignored: flashback reply`); continue; }
    const quote = String(item.quote || '').trim();
    if (!quote || !evidence(quote)) { warnings.push(`identity_link "${label}" ignored: verbatim evidence not found in text`); continue; }
    const fromUnverifiedOcc = unverifiedOccQuotes.some((uq) => overlapsSpan(quote, uq));
    const matchingClaims = (g.claims || []).filter((c) => c.quote && overlapsSpan(quote, c.quote));
    const onlyRumorClaim = matchingClaims.length > 0 && matchingClaims.every((c) => ['belief', 'rumor', 'lie'].includes(c.assertion)) && !quoteInText(quote, g.userText || '');
    if (fromUnverifiedOcc || onlyRumorClaim) {
      warnings.push(`identity_link "${label}" dropped: quote comes from an unverified occurrence or rumor/belief claim`);
      continue;
    }
    if (!Array.isArray(item.people) || item.people.length !== 2) continue;
    const a = relationRef(String(item.people[0] || '').trim());
    const b = relationRef(String(item.people[1] || '').trim());
    if (!a || !b || a === b || !isPerson(a) || !isPerson(b)) {
      warnings.push(`identity_link "${label}" ignored: must resolve to two distinct known people`);
      continue;
    }
    const curLinks = currentLinks();
    const pairKeyStr = identityLinkPairKey(a, b);
    const directLink = curLinks.find((l) => identityLinkPairKey(l.a, l.b) === pairKeyStr);
    const inSameMind = mindClusterOf(curLinks, a).includes(b);
    const inSameBody = bodyClusterOf(curLinks, a).includes(b);
    const abMind = new Set<Id>([...mindClusterOf(curLinks, a), ...mindClusterOf(curLinks, b)]);
    const rawKnowers = uniq((item.knowers || []).map((x) => relationRef(String(x || '').trim())).filter((id): id is Id => !!id && isPerson(id) && !abMind.has(id)));
    const abOccs = nonBackstoryOccs
      .map(({ occ }) => occ)
      .filter((o) => !o.unverified && (o.actors.includes(a) || o.actors.includes(b) || o.affected.includes(a) || o.affected.includes(b)));
    const allSecretOrRestrictedRemote = abOccs.length > 0 && abOccs.every((o) =>
      o.visibility.mode !== 'public' && (o.channel === 'direct_message' || o.channel === 'group_channel' || o.channel === 'public_media'));
    const hasVerifiedPublicOcc = abOccs.some((o) => o.visibility.mode === 'public' && !o.unverified);
    const [oa, ob] = a < b ? [a, b] : [b, a];
    const note = item.note ? String(item.note).trim().slice(0, 200) : undefined;

    if (item.action === 'reveal' || (item.action === 'create' && directLink)) {
      if (item.action === 'create' && directLink && item.link_mode === 'linked_mind' && inSameBody) {
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}" rejected: already in the same same_body cluster`);
        continue;
      }
      if (!inSameMind) {
        warnings.push(`identity_link reveal "${entityLabel(a)} / ${entityLabel(b)}" ignored: no existing identity link between them`);
        continue;
      }
      let targetSecrecy: IdentityLinkSecrecy | undefined = item.secrecy ?? undefined;
      if (targetSecrecy === 'public' && allSecretOrRestrictedRemote) {
        targetSecrecy = 'restricted';
        warnings.push(`identity_link reveal "${entityLabel(a)} / ${entityLabel(b)}": downgraded public -> restricted (only secret/restricted remote occurrences)`);
      }
      const curSecrecy: IdentityLinkSecrecy = directLink?.secrecy ?? 'secret';
      const curKnowers = new Set(directLink?.knowerIds || []);
      const newKnowers = rawKnowers.filter((k) => !curKnowers.has(k));
      let nextSecrecy: IdentityLinkSecrecy = curSecrecy;
      if (targetSecrecy && SECRECY_RANK[targetSecrecy] > SECRECY_RANK[nextSecrecy]) nextSecrecy = targetSecrecy;
      if (nextSecrecy === 'secret' && (curKnowers.size + newKnowers.length) > 0) nextSecrecy = 'restricted';
      const secrecyUpgraded = SECRECY_RANK[nextSecrecy] > SECRECY_RANK[curSecrecy];
      const knowersAdded = nextSecrecy !== 'public' && newKnowers.length > 0;
      validatedLinkPairs.add(pairKeyStr);
      if (!secrecyUpgraded && !knowersAdded && directLink) continue;
      identityLinkChanges.push({
        a: oa,
        b: ob,
        ...(!directLink ? { mode: inSameBody ? 'same_body' : 'linked_mind' } : {}),
        secrecy: nextSecrecy,
        ...(knowersAdded ? { addKnowers: newKnowers } : {}),
        ...(note ? { note } : {}),
        quote: quote.slice(0, 300),
        source: 'play',
      });
    } else if (item.action === 'create') {
      const linkMode = item.link_mode;
      if (linkMode !== 'same_body' && linkMode !== 'linked_mind') {
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}" ignored: missing valid link_mode`);
        continue;
      }
      if (linkMode === 'linked_mind' && inSameBody) {
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}" rejected: already in the same same_body cluster`);
        continue;
      }
      const coPresent = effectivePresentSet.has(a) && effectivePresentSet.has(b);
      const hasGuiseSwitch = GUISE_SWITCH_CUE_RE.test(quote) || abOccs.some((o) => GUISE_SWITCH_CUE_RE.test(`${o.title} ${o.account}`));
      if (linkMode === 'same_body' && coPresent && !hasGuiseSwitch) {
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}" rejected: co-present in scene without guise-switch`);
        continue;
      }
      const authoritative = quoteInText(quote, g.userText || '') || !spokenLine(quote);
      if (!authoritative) {
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}" rejected: pure NPC dialogue/bluff without authoritative narration or user statement`);
        continue;
      }
      let createSecrecy: IdentityLinkSecrecy = item.secrecy ?? (rawKnowers.length ? 'restricted' : 'secret');
      if (createSecrecy === 'public' && !hasVerifiedPublicOcc) {
        createSecrecy = rawKnowers.length ? 'restricted' : 'secret';
        warnings.push(`identity_link create "${entityLabel(a)} / ${entityLabel(b)}": downgraded public -> ${createSecrecy} (no verified public occurrence)`);
      }
      if (createSecrecy === 'secret' && rawKnowers.length > 0) createSecrecy = 'restricted';
      identityLinkChanges.push({
        a: oa,
        b: ob,
        mode: linkMode,
        secrecy: createSecrecy,
        ...(rawKnowers.length && createSecrecy !== 'public' ? { addKnowers: rawKnowers } : {}),
        ...(note ? { note } : {}),
        quote: quote.slice(0, 300),
        source: 'play',
      });
      validatedLinkPairs.add(pairKeyStr);
    }
  }
  for (const change of identityLinkChanges) {
    const modeVis = change.secrecy ?? 'secret';
    const knowerVis = modeVis === 'public' ? [] : uniq([change.a, change.b, ...(change.addKnowers || [])]);
    records.push({
      recordId: newId('rec'),
      kind: 'identity_link',
      storyTime: { ...sceneEnd },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: modeVis, knower_ids: knowerVis },
      summary: `Identity link (${change.mode || 'reveal'}): ${entityLabel(change.a)} ↔ ${entityLabel(change.b)} [${modeVis}]`.slice(0, 300),
      evidenceKind: 'direct',
      identityLinks: [change],
    });
  }

  // ---- same_body physical mutual-exclusion hard gate (Checks 1, 2, 3) --------------------------
  const allLinks = currentLinks();
  const hasIllusionCueNear = (x: Id, y: Id): boolean => {
    const namesOf = (id: Id) => uniq([
      ...(index.entityExists(id) ? index.allNames(id) : []),
      ...(runtimeEntities.find((r) => r.id === id) ? [runtimeEntities.find((r) => r.id === id)!.name] : []),
    ]).filter((n) => n && n.length >= 2);
    const terms = [...namesOf(x), ...namesOf(y)];
    if (!terms.length) return ILLUSION_IMPOSTOR_CUE_RE.test(text);
    for (const t of terms) {
      let pos = 0;
      while ((pos = text.indexOf(t, pos)) >= 0) {
        const win = text.slice(Math.max(0, pos - 120), Math.min(text.length, pos + t.length + 120));
        if (ILLUSION_IMPOSTOR_CUE_RE.test(win)) return true;
        pos += t.length;
      }
    }
    return false;
  };
  const emitSameBody = (msg: string, forceWarn = false) => {
    if (g.mode === 'draft' && !flashback && !forceWarn) violations.push(msg);
    else warnings.push(msg);
  };
  if (!flashback && allLinks.some((l) => l.mode === 'same_body')) {
    // Check 1: reply-end effectivePresent
    const effectivePresent = uniq([...present, ...(g.playerId ? [g.playerId] : [])]);
    for (let i = 0; i < effectivePresent.length; i++) {
      const x = effectivePresent[i];
      const peersX = sameBodyPeers(allLinks, x);
      if (!peersX.length) continue;
      for (let j = i + 1; j < effectivePresent.length; j++) {
        const y = effectivePresent[j];
        if (!peersX.includes(y)) continue;
        const illusion = hasIllusionCueNear(x, y);
        emitSameBody(
          `${entityLabel(x)} [${x}] and ${entityLabel(y)} [${y}] share the same physical body (same_body) and cannot both be physically present in the scene at the end of the reply. Keep only one guise physically present.`,
          illusion,
        );
      }
    }
    // Check 2: single in_person occurrence (inspect ONLY o.actors, NEVER o.affected)
    for (const { raw, occ } of acceptedOccs) {
      if (raw.backstory || occ.undated || occ.unverified || (occ.channel && occ.channel !== 'in_person')) continue;
      for (let i = 0; i < occ.actors.length; i++) {
        const x = occ.actors[i];
        const peersX = sameBodyPeers(allLinks, x);
        if (!peersX.length) continue;
        for (let j = i + 1; j < occ.actors.length; j++) {
          const y = occ.actors[j];
          if (!peersX.includes(y)) continue;
          const cueText = `${raw.title || ''} ${raw.account || ''} ${raw.quote || ''}`;
          const exempt = validatedLinkPairs.has(identityLinkPairKey(x, y))
            || GUISE_SWITCH_CUE_RE.test(cueText)
            || ILLUSION_IMPOSTOR_CUE_RE.test(cueText)
            || hasIllusionCueNear(x, y);
          emitSameBody(
            `Occurrence "${raw.title}" puts ${entityLabel(x)} [${x}] and ${entityLabel(y)} [${y}] together as face-to-face actors, but they share the same physical body (same_body) and cannot both appear in the same face-to-face scene.`,
            exempt,
          );
        }
      }
    }
    // Check 3: newly started fights whose participants include two same_body peers
    for (let idx = records.length - 1; idx >= 0; idx--) {
      const r = records[idx];
      if (!r.fight?.ongoing) continue;
      const ps = r.fight.participants;
      let conflictPair: [Id, Id] | null = null;
      for (let i = 0; i < ps.length && !conflictPair; i++) {
        const peersI = sameBodyPeers(allLinks, ps[i]);
        if (!peersI.length) continue;
        for (let j = i + 1; j < ps.length; j++) {
          if (peersI.includes(ps[j])) { conflictPair = [ps[i], ps[j]]; break; }
        }
      }
      if (conflictPair) {
        const [x, y] = conflictPair;
        delete r.fight;
        if (!r.statuses?.length && !r.combatLinks?.length && !r.styles?.length && !r.witnessed?.length && !r.grudges?.length && !r.danger && !r.occurrences?.length && !r.factsSetOrUnset.length) {
          records.splice(idx, 1);
        }
        emitSameBody(
          `Fight participants include both ${entityLabel(x)} [${x}] and ${entityLabel(y)} [${y}], who share the same physical body (same_body) and cannot both participate in the same fight.`,
        );
      }
    }
  }
  const isPlace = (x: Id) => (index.entityExists(x) ? index.entityKind(x) === 'place' : runtimeEntities.some((r) => r.id === x && r.kind === 'place'));
  const places = uniq((ev.player_places || []).map((x) => resolveId(String(x || '').trim())).filter((x): x is Id => !!x && isPlace(x))).slice(0, 4);
  // live: 佐天 walked with the player from 08:35 to 09:20 and the reply went past 索绮特's 09:00 chance encounter
  // without it; it was then settled offscreen as if she had been elsewhere.
  if (g.mode === 'draft' && !flashback) {
    const shown = new Set(ev.occurrences.map((o) => o.pack_event_id).filter(Boolean));
    for (const c of g.chanceCompanions || []) {
      if (shown.has(c.eventId) || sceneEnd.lo < c.lo || !present.includes(c.personId)) continue;
      const soft = c.loose === true || sceneEnd.lo < c.lo + 15 || g.chanceBlocking === false;
      (soft ? warnings : violations).push(`"${c.title}" comes to ${c.who} without warning ${c.loose ? `by ${formatTick(c.lo)} (its exact time is not known)` : `at ${formatTick(c.lo)}`}, and ${c.who} is still with the player when this reply passes that time, but the reply does not show it: show it happening to both of them where they are, or end the reply before ${formatTick(c.lo)}.`);
    }
  }
  // Time frames: the frame the scene is in after this reply, when the reviewer names a known one (by id or name)
  // and it is not the current one. Without one, the place of the last beat the player character takes part in, when
  // that place belongs to a frame (or is a known place of the main frame). A flashback does not move the scene.
  let sceneFrame = flashback ? null : frameRef(g.pack, ev.scene_frame);
  if (!sceneFrame && !flashback && g.playerId && g.pack.frames.frames.size) {
    const fx = g.pack.frames;
    for (const o of ev.occurrences) {
      if (o.backstory || !hasQuote(o.quote) || !o.actors.map(resolveId).includes(g.playerId)) continue;
      const fr = (o.locations || []).map(resolveId).map((l) => (!l ? null : fx.placeFrame.get(l) || (g.pack.entities.get(l)?.kind === 'place' ? MAIN_FRAME : null))).find(Boolean);
      if (fr) sceneFrame = fr;
    }
  }
  // what the reading of the reply found is written down only of someone the review finds in the scene (here, part of
  // it, or in what happens in it): live, the reading took the reply's 「御坂美琴的妹妹」 — the goggled sister right there
  // — for 最后之作, who was nowhere near; the review's own finding (a newcomer who is someone known) always stands
  const inScene = new Set<Id>([...sceneEntities, ...present, ...places, ...records.flatMap((r) => (r.occurrences || []).flatMap((o) => [...o.actors, ...o.affected, ...o.locations])),
    ...stateClaims.map((c) => c.entity_id), ...[...refToId.values()]]);
  const fromReading = new Set(g.names || []);
  const isLinkedPeerOfficialName = (n: NameBinding): boolean => {
    const w = normalizeName(n.words);
    if (!w) return false;
    const peers = mindClusterOf(allLinks, n.id).filter((id) => id !== n.id);
    for (const peer of peers) {
      const peerNames = uniq([
        ...(index.entityExists(peer) ? index.allNames(peer) : []),
        ...(runtimeEntities.find((r) => r.id === peer) ? [runtimeEntities.find((r) => r.id === peer)!.name] : []),
      ]);
      if (peerNames.some((pn) => normalizeName(pn) === w)) return true;
    }
    return false;
  };
  const filteredNames = names.filter((n) => {
    if (!entityKnown(n.id) || (fromReading.has(n) && !inScene.has(n.id))) return false;
    if (isLinkedPeerOfficialName(n)) {
      warnings.push(`NameBinding "${n.words}" -> ${entityLabel(n.id)} dropped: matches official name/alias of a linked identity`);
      return false;
    }
    return true;
  });
  const named = namingRecord(filteredNames, { lo: sceneEnd.lo, hi: sceneEnd.lo, precision: sceneEnd.precision }, [], (id) => index.entityName(id), (id) => index.entityKind(id));
  if (named) records.push(named);
  const frameNow = g.index.state.sceneFrame?.frameId || MAIN_FRAME;
  if (sceneFrame && sceneFrame !== frameNow) {
    records.push({
      recordId: newId('rec'), kind: 'scene_frame', storyTime: { lo: sceneEnd.lo, hi: sceneEnd.lo, precision: sceneEnd.precision }, sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] }, summary: `The scene is now in ${sceneFrame === MAIN_FRAME ? 'the main frame' : g.pack.frames.frames.get(sceneFrame)!.name}`, evidenceKind: 'direct', frameId: sceneFrame,
    });
  }
  const held = uniq(violations);
  return { violations: g.accept ? [] : held, ...(g.accept ? { waived: [...held, ...coverageGaps.map((x) => `Coverage gap: ${x}`)] } : {}), warnings, records, stateClaims: g.accept ? [] : stateClaims, playerActions, sceneEnd, flashback, sceneEntities, present, places, sceneFrame: sceneFrame && sceneFrame !== frameNow ? sceneFrame : null, enactedSteps, hardFulfilled, coverage, coverageGaps: g.accept ? [] : coverageGaps, runtimeEntities };
}

/** A frame named by a model: its id, MAIN_FRAME, or its name (also the main frame's name); null for anything else. */
export function frameRef(pack: LoadedPack, ref: unknown): Id | null {
  if (typeof ref !== 'string' || !ref.trim() || !pack.frames.frames.size) return null;
  const r = ref.trim();
  if (r === MAIN_FRAME || pack.frames.frames.has(r)) return r;
  const n = normalizeName(r);
  if (pack.frames.mainName && normalizeName(pack.frames.mainName) === n) return MAIN_FRAME;
  for (const f of pack.frames.frames.values()) if (normalizeName(f.name) === n) return f.id;
  return null;
}
