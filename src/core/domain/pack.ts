// Pack loading: JSON Schema validation, semantic lint, immutable Graph A with indexes.
import * as V from '../generated/validators.js';
import type { CanonPack, Condition, Effect, Fact, FactValue, Id, PackEvent, PackIdentityLink, PackPredicate, PackRelation } from './types';
import { EXACT_PRECISIONS } from './types';
import { applyChange, effectTarget, effectToDelta } from './delta';
import { toTick, whenToStoryTime } from './time';
import { SUMMARY_LABELS, renderSummary, type EventSummary } from './summary';
import { deepClone, hashObject, stableStringify } from './util';
import { MAIN_FRAME, indexFrames, parseLocal, type FrameIndex } from './frames';
import { ADDRESS_USES, cleanAddress } from './address';
import { indexCombat, lintCombat, type CombatIndex } from '../combat/graph';
import { lintAspects } from './aspects';
import { GENERIC_ALIASES, isGenericOrShortAlias, normalizeEntityName } from './entity-id';

export interface LintIssue { level: 'error' | 'warning'; path: string; message: string }

export interface LoadedPack {
  pack: CanonPack;
  hash: string;
  predicates: Map<Id, PackPredicate>;
  entities: Map<Id, CanonPack['entities'][number]>;
  events: Map<Id, PackEvent>;
  /** Events with finite bounds sorted by (lo, hi, id). Unknown-time events are excluded. */
  /** exact: the window gives the event's time ("minute"/"range"); otherwise only when it falls (some time then). */
  timeIndex: { id: Id; lo: number; hi: number; exact: boolean }[];
  unknownTimeEvents: Id[];
  hardEvents: Id[];
  edgesFrom: Map<Id, CanonPack['edges']>;
  edgesTo: Map<Id, CanonPack['edges']>;
  /** Normalized alias/name -> entity ids (identity aid, not a keyword trigger). */
  aliasIndex: Map<string, Id[]>;
  /** Event title -> event id (exact identity aid). */
  eventTitleIndex: Map<string, Id[]>;
  coverage: { start: number; end: number };
  /** Time frames (empty for a pack without them). */
  frames: FrameIndex;
  /** The pack's relations by pair (pairKey), the pairs of each person, and the pairs with a stage starting at each
   *  event. */
  relations: Map<string, PackRelation>;
  relationsOf: Map<Id, string[]>;
  relationsAt: Map<Id, string[]>;
  /** The pack's identity links (same_body / linked_mind) by pair (pairKey) and by person. */
  identityLinks: Map<string, PackIdentityLink>;
  identityLinksOf: Map<Id, string[]>;
  /** 战斗: the combat graph (combat/graph.ts). */
  combat: CombatIndex;
  warnings: LintIssue[];
}

/** One key for a pair of people, whichever comes first. */
export const pairKey = (a: Id, b: Id) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function normalizeName(s: string): string {
  return normalizeEntityName(s);
}

/** Entity sets compare and hash order-independently. */
export function normalizeValue(v: FactValue): FactValue {
  return Array.isArray(v) ? [...v].sort() : v;
}

export function valuesEqual(a: FactValue, b: FactValue): boolean {
  return stableStringify(normalizeValue(a)) === stableStringify(normalizeValue(b));
}

function looksLikeWorldInfo(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  if (o.entries && typeof o.entries === 'object') {
    const first = Object.values(o.entries as Record<string, unknown>)[0] as Record<string, unknown> | undefined;
    if (!first || 'uid' in first || 'key' in first || 'keys' in first || 'content' in first) return true;
  }
  return false;
}

export const WORLD_INFO_ERROR =
  'This is a SillyTavern World Info (lorebook) export. Link it to a character, then use Worldline Studio → 世界解析中心 to build a .canon.json history pack (schema_version 2.0.0).';

export const OLD_PACK_ERROR =
  'This pack is in the old format (schema_version 1.0.0): what an entity has (常态, 思考方式, 对抗倾向, abilities) now lives in its aspects, and the combat section holds only the setting. Rebuild it with the pack builder.';

export interface PackValidationResult {
  ok: boolean;
  errors: LintIssue[];
  warnings: LintIssue[];
  loaded?: LoadedPack;
}

/** Parse + validate + lint. Never converts any other format. */
export function validatePackText(text: string): PackValidationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    return { ok: false, errors: [{ level: 'error', path: '', message: 'Not valid UTF-8 JSON: ' + (e as Error).message }], warnings: [] };
  }
  return validatePack(raw);
}

export function validatePack(raw: unknown): PackValidationResult {
  if (looksLikeWorldInfo(raw)) {
    return { ok: false, errors: [{ level: 'error', path: '', message: WORLD_INFO_ERROR }], warnings: [] };
  }
  if (raw && typeof raw === 'object' && (raw as { schema_version?: unknown }).schema_version === '1.0.0') {
    return { ok: false, errors: [{ level: 'error', path: '/schema_version', message: OLD_PACK_ERROR }], warnings: [] };
  }
  // a pack Canon already loaded (a pinned snapshot) carries its structured summary as `sections`: back to the authored form
  if (raw && typeof raw === 'object' && Array.isArray((raw as { events?: unknown[] }).events)) {
    const evs = (raw as { events: Record<string, unknown>[] }).events;
    if (evs.some((e) => e && 'sections' in e)) {
      raw = { ...(raw as object), events: evs.map((e) => { const { sections, ...rest } = e; return sections ? { ...rest, summary: sections } : rest; }) };
    }
  }
  const validate = V.pack;
  if (!validate(raw)) {
    const errors = (validate.errors || []).map((e) => ({ level: 'error' as const, path: e.instancePath || '/', message: `schema: ${e.message ?? e.keyword}` }));
    return { ok: false, errors: dedupeIssues(errors), warnings: [] };
  }
  const pack = deepClone(raw as CanonPack);
  normalizeSummaries(pack);
  const { errors, warnings } = lintPack(pack);
  if (errors.length) return { ok: false, errors, warnings };
  return { ok: true, errors: [], warnings, loaded: buildLoaded(pack, warnings) };
}

function dedupeIssues(list: LintIssue[]): LintIssue[] {
  const seen = new Set<string>();
  return list.filter((i) => {
    const k = i.path + '|' + i.message;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export { GENERIC_ALIASES };
const TEMPORAL_CLAIM_RE = /\b(is dead|died|was killed|currently|has become|now leads|imprisoned)\b|已死|死亡|已经|现在是|目前|成为了|被杀/i;

/** A structured summary is kept as `sections` and rendered into `summary`, the text every reader uses (idempotent). */
export function normalizeSummaries(pack: CanonPack) {
  const zh = /^zh/i.test(pack.language);
  for (const ev of pack.events) {
    const s = ev.summary as unknown;
    if (s && typeof s === 'object') { ev.sections = s as EventSummary; ev.summary = renderSummary(ev.sections, zh); } else if (ev.sections === undefined) ev.sections = null;
  }
}

/** Lints a schema-valid pack (the caller's object is left as it is). */
export function lintPack(input: CanonPack): { errors: LintIssue[]; warnings: LintIssue[] } {
  const pack = deepClone(input);
  normalizeSummaries(pack);
  const errors: LintIssue[] = [];
  const warnings: LintIssue[] = [];
  const err = (path: string, message: string) => errors.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => warnings.push({ level: 'warning', path, message });

  const ns = <T extends { id: string }>(arr: T[], name: string) => {
    const m = new Map<string, T>();
    arr.forEach((x, i) => {
      if (m.has(x.id)) err(`/${name}/${i}/id`, `duplicate ${name} id "${x.id}"`);
      else m.set(x.id, x);
    });
    return m;
  };
  const sources = ns(pack.sources, 'sources');
  const predicates = ns(pack.predicates, 'predicates');
  const entities = ns(pack.entities, 'entities');
  const events = ns(pack.events, 'events');
  const arcs = ns(pack.arcs, 'arcs');
  ns(pack.edges, 'edges');

  const checkSources = (refs: string[], path: string) =>
    refs.forEach((r, i) => { if (!sources.has(r)) err(`${path}/${i}`, `unknown source "${r}"`); });
  const checkEntity = (id: string, path: string) => { if (!entities.has(id)) err(path, `unknown entity "${id}"`); };

  const checkValue = (pred: PackPredicate, v: FactValue, path: string) => {
    switch (pred.value_type) {
      case 'boolean': if (typeof v !== 'boolean') err(path, `predicate "${pred.id}" expects boolean`); break;
      case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) err(path, `predicate "${pred.id}" expects finite number`); break;
      case 'string': if (typeof v !== 'string') err(path, `predicate "${pred.id}" expects string`); break;
      case 'entity_ref': if (typeof v !== 'string') err(path, `predicate "${pred.id}" expects entity id`); else checkEntity(v, path); break;
      case 'entity_set':
        if (!Array.isArray(v)) err(path, `predicate "${pred.id}" expects entity id array`);
        else {
          if (new Set(v).size !== v.length) err(path, `entity set has duplicates`);
          v.forEach((x, i) => checkEntity(x, `${path}/${i}`));
        }
        break;
    }
    if (pred.allowed_values && !pred.allowed_values.some((a) => valuesEqual(a, v))) err(path, `value ${JSON.stringify(v)} not in allowed_values of "${pred.id}"`);
  };
  const checkFact = (f: Fact, path: string) => {
    checkEntity(f.entity_id, `${path}/entity_id`);
    const p = predicates.get(f.predicate);
    if (!p) err(`${path}/predicate`, `unknown predicate "${f.predicate}"`);
    else checkValue(p, f.value, `${path}/value`);
  };
  /** A set, add or remove of a fact in an event. An entity set changes only by who joins (add) or leaves (remove) it
   *  (a whole list is for the initial state). add/remove of a single value names that value. */
  const checkChange = (op: 'set' | 'add' | 'remove', f: Fact, path: string) => {
    if (op === 'set') {
      checkFact(f, path);
      if (predicates.get(f.predicate)?.value_type === 'entity_set') err(path, `${f.entity_id}.${f.predicate} is an entity set: an event writes who joins (op "add") and who leaves (op "remove"), never the whole list`);
      return;
    }
    checkEntity(f.entity_id, `${path}/entity_id`);
    const p = predicates.get(f.predicate);
    if (!p) { err(`${path}/predicate`, `unknown predicate "${f.predicate}"`); return; }
    if (p.value_type === 'entity_set') {
      if (!Array.isArray(f.value) || !f.value.length) err(`${path}/value`, `${op} on "${p.id}" expects a nonempty entity id array`);
      else f.value.forEach((x, i) => checkEntity(String(x), `${path}/value/${i}`));
    } else if (Array.isArray(f.value)) err(`${path}/value`, `${op} on "${p.id}" expects a single value`);
    else checkValue(p, f.value, `${path}/value`);
  };
  const checkCondition = (c: Condition, path: string, selfId?: string) => {
    if ('all' in c) c.all.forEach((x, i) => checkCondition(x, `${path}/all/${i}`, selfId));
    else if ('any' in c) c.any.forEach((x, i) => checkCondition(x, `${path}/any/${i}`, selfId));
    else if ('not' in c) checkCondition(c.not, `${path}/not`, selfId);
    else if ('fact' in c) checkFact(c.fact, `${path}/fact`);
    else if ('occurred' in c) {
      if (!events.has(c.occurred)) err(`${path}/occurred`, `unknown event "${c.occurred}"`);
      if (selfId && c.occurred === selfId) err(`${path}/occurred`, `event "${selfId}" requires its own occurrence (self-satisfying prerequisite)`);
    }
  };

  // predicates
  pack.predicates.forEach((p, i) => {
    if (p.allowed_values) {
      p.allowed_values.forEach((v, j) => {
        const tmp: PackPredicate = { ...p, allowed_values: undefined };
        checkValue(tmp, v, `/predicates/${i}/allowed_values/${j}`);
      });
    }
  });

  // entities
  const aliasOwners = new Map<string, string[]>();
  pack.entities.forEach((e, i) => {
    checkSources(e.source_refs, `/entities/${i}/source_refs`);
    for (const a of [e.name, ...e.aliases]) {
      const k = normalizeName(a);
      if (!k) continue;
      // a name in capitals is a proper name (the organization SCHOOL), not the word "school"
      if (isGenericOrShortAlias(a)) warn(`/entities/${i}`, `generic or very short alias "${a}"`);
      const owners = aliasOwners.get(k) || [];
      if (!owners.includes(e.id)) owners.push(e.id);
      aliasOwners.set(k, owners);
    }
    if (TEMPORAL_CLAIM_RE.test(e.static_description)) warn(`/entities/${i}/static_description`, 'static description may contain a mutable/temporal claim; move it to facts/events');
  });
  for (const [k, owners] of aliasOwners) if (owners.length > 1) warn('/entities', `alias collision "${k}" shared by ${owners.join(', ')}; runtime will treat it as ambiguous`);

  // coverage / baseline
  const covStart = toTick(pack.coverage.start);
  if(pack.sandbox){
    if(pack.pack_id!=='ce_chat_only_v1'&&!pack.events.length&&!pack.sandbox.hints.length&&!pack.entities.some(e=>e.kind!=='world'))err('/sandbox','empty sandbox');
    pack.sandbox.hints.forEach((h,i)=>{
      checkSources(h.source_refs,'/sandbox/hints/'+i+'/source_refs');
      if(h.kind==='quest'&&(!h.condition.trim()||!h.keys.some(k=>k.trim())))err('/sandbox/hints/'+i,'a quest requires a condition and trigger terms');
    });
  }
  const covEnd = toTick(pack.coverage.end);
  if (covEnd < covStart) err('/coverage', 'coverage.end precedes coverage.start');
  if (toTick(pack.initial_state.at) !== covStart) err('/initial_state/at', 'initial_state.at must equal coverage.start');
  const baseline = new Map<string, number>();
  pack.initial_state.facts.forEach((f, i) => {
    checkFact(f.fact, `/initial_state/facts/${i}/fact`);
    checkSources(f.source_refs, `/initial_state/facts/${i}/source_refs`);
    const key = `${f.fact.entity_id}|${f.fact.predicate}`;
    if (baseline.has(key)) err(`/initial_state/facts/${i}`, `baseline has more than one value for ${key} (first at index ${baseline.get(key)}); no last-entry-wins`);
    else baseline.set(key, i);
  });

  // events
  const arcOf = new Map<string, string>();
  pack.arcs.forEach((a, i) => {
    a.event_ids.forEach((eid, j) => {
      if (!events.has(eid)) err(`/arcs/${i}/event_ids/${j}`, `unknown event "${eid}"`);
      else {
        if (arcOf.has(eid) && arcOf.get(eid) !== a.id) err(`/arcs/${i}/event_ids/${j}`, `event "${eid}" listed in more than one arc`);
        arcOf.set(eid, a.id);
        if (events.get(eid)!.arc_id !== a.id) err(`/arcs/${i}/event_ids/${j}`, `event "${eid}" listed in arc "${a.id}" but its arc_id is ${JSON.stringify(events.get(eid)!.arc_id)}`);
      }
    });
  });
  let unknownCount = 0;
  const titles = new Map<string, string>();
  pack.events.forEach((ev, i) => {
    const P = `/events/${i}`;
    if (ev.sections) {
      // structured summary: SOFT/HARD need trigger, course and result; FREE course and result; motives name known entities
      const sec = ev.sections;
      const need: (keyof EventSummary)[] = ev.classification === 'FREE' ? ['course', 'result'] : ['trigger', 'course', 'result'];
      const missing = need.filter((k) => !sec[k]);
      if (missing.length) err(`${P}/summary`, `${ev.classification} summary lacks ${missing.join(', ')}`);
      (sec.motives || []).forEach((m, j) => {
        m.entity_ids.forEach((x, k) => checkEntity(x, `${P}/summary/motives/${j}/entity_ids/${k}`));
        const outside = m.entity_ids.filter((x) => entities.has(x) && !ev.entity_ids.includes(x));
        if (outside.length) warn(`${P}/summary/motives/${j}`, `motive of ${outside.join(', ')}, who ${outside.length > 1 ? 'are' : 'is'} not in the event's entity_ids`);
      });
      // a reference to another event by title (见“…”) names an event that exists
      for (const [, ref] of renderSummary(sec, true).matchAll(/(?:见|see )“([^”]+)”/g)) {
        if (!pack.events.some((x) => x.title.includes(ref))) warn(`${P}/summary`, `reference “${ref}” matches no event title`);
      }
    }
    // an older plain-text summary in labelled sections: the known labels, in order; SOFT/HARD need 起因, 经过, 结果
    const labels = ev.sections ? [] : [...ev.summary.matchAll(new RegExp(`(${SUMMARY_LABELS.join('|')})：`, 'g'))].map((m) => m[1] as string);
    if (!ev.sections) warn(`${P}/summary`, 'plain-text summary; give a structured summary (sections and motives) instead');
    if (labels.length) {
      const order = labels.map((l) => SUMMARY_LABELS.indexOf(l as (typeof SUMMARY_LABELS)[number]));
      if (order.some((o, j) => j > 0 && o <= order[j - 1])) warn(`${P}/summary`, `summary sections out of order or repeated (${labels.join('/')}); order: ${SUMMARY_LABELS.join('/')}`);
      const need = ev.classification === 'FREE' ? [] : ['起因', '经过', '结果'];
      const missing = need.filter((l) => !labels.includes(l));
      if (missing.length) warn(`${P}/summary`, `${ev.classification} summary lacks ${missing.join(', ')}`);
    }
    // an entity the event changes is one of its entities (retrieval finds the event through it)
    const changed = [...new Set([...ev.outcomes.map((o) => o.entity_id), ...ev.canonical_effects.map((x) => effectTarget(x).entity_id)])].filter((x) => x && !ev.entity_ids.includes(x));
    if (changed.length) warn(`${P}/entity_ids`, `the event changes ${changed.join(', ')} but does not list ${changed.length > 1 ? 'them' : 'it'} in entity_ids`);
    ev.entity_ids.forEach((x, j) => checkEntity(x, `${P}/entity_ids/${j}`));
    ev.location_ids.forEach((x, j) => {
      checkEntity(x, `${P}/location_ids/${j}`);
      const ent = entities.get(x);
      if (ent && ent.kind !== 'place') err(`${P}/location_ids/${j}`, `location "${x}" is not a place entity`);
    });
    if (ev.arc_id !== null) {
      if (!arcs.has(ev.arc_id)) err(`${P}/arc_id`, `unknown arc "${ev.arc_id}"`);
      else if (!arcs.get(ev.arc_id)!.event_ids.includes(ev.id)) err(`${P}/arc_id`, `arc "${ev.arc_id}" does not list event "${ev.id}"`);
    }
    checkSources(ev.source_refs, `${P}/source_refs`);
    const castIds = new Set<string>();
    (ev.cast || []).forEach((c, j) => {
      checkEntity(c.entity_id, `${P}/cast/${j}/entity_id`);
      if (castIds.has(c.entity_id)) err(`${P}/cast/${j}`, `"${c.entity_id}" is listed in the cast more than once`);
      castIds.add(c.entity_id);
      if (!ev.entity_ids.includes(c.entity_id)) err(`${P}/cast/${j}/entity_id`, `cast member "${c.entity_id}" is not in the event's entity_ids`);
      if (ev.when.earliest && ev.when.latest && (toTick(c.at) < toTick(ev.when.earliest) || toTick(c.at) > toTick(ev.when.latest))) err(`${P}/cast/${j}/at`, 'cast time lies outside the event window');
    });
    ev.visibility.knower_ids.forEach((x, j) => checkEntity(x, `${P}/visibility/knower_ids/${j}`));
    checkCondition(ev.canonical_preconditions, `${P}/canonical_preconditions`, ev.id);
    ev.outcomes.forEach((f, j) => checkChange(f.op || 'set', f, `${P}/outcomes/${j}`));
    // one write per fact and kind of change (a leader handed over: remove the old one, add the new one)
    const writes = new Map<string, Effect>();
    ev.canonical_effects.forEach((ef, j) => {
      const t = effectTarget(ef);
      const key = `${t.entity_id}|${t.predicate}|${ef.op === 'unset' ? 'remove' : ef.op}`;
      if (ef.op === 'set') checkChange('set', ef.fact, `${P}/canonical_effects/${j}/fact`);
      else if (ef.op === 'unset') {
        checkEntity(ef.entity_id, `${P}/canonical_effects/${j}/entity_id`);
        if (!predicates.has(ef.predicate)) err(`${P}/canonical_effects/${j}/predicate`, `unknown predicate "${ef.predicate}"`);
      } else checkChange(ef.op, ef, `${P}/canonical_effects/${j}`);
      // every effect says how long what it writes holds (no state of a moment left over for good)
      if (ef.op !== 'unset') {
        const u = ef.until;
        if (u === undefined) err(`${P}/canonical_effects/${j}/until`, 'an effect must say how long it holds: "lasting", {"minutes": n} or {"event": id}');
        else if (u !== 'lasting') {
          if (ef.op !== 'set') err(`${P}/canonical_effects/${j}/until`, 'a change of who belongs (add/remove) lasts: "lasting"');
          else if ('minutes' in u) { if (!(Number.isInteger(u.minutes) && u.minutes > 0)) err(`${P}/canonical_effects/${j}/until/minutes`, 'minutes must be a positive whole number'); }
          else if ('event' in u) {
            if (!pack.events.some((x) => x.id === u.event)) err(`${P}/canonical_effects/${j}/until/event`, `unknown event "${u.event}"`);
            else if (u.event === ev.id) err(`${P}/canonical_effects/${j}/until/event`, 'an effect cannot last until its own event');
            else {
              const a = whenToStoryTime(ev.when), b = whenToStoryTime(pack.events.find((x) => x.id === u.event)!.when);
              if (a && b && b.hi < a.lo) err(`${P}/canonical_effects/${j}/until/event`, `"${u.event}" is over before this event begins`);
            }
          } else err(`${P}/canonical_effects/${j}/until`, 'until must be "lasting", {"minutes": n} or {"event": id}');
        }
      }
      const clash = writes.has(key) || writes.has(`${t.entity_id}|${t.predicate}|set`) || (ef.op === 'set' && [...writes.keys()].some((k) => k.startsWith(`${t.entity_id}|${t.predicate}|`)));
      if (clash) err(`${P}/canonical_effects/${j}`, `multiple writes to ${t.entity_id}|${t.predicate} within one event`);
      writes.set(key, ef);
    });
    ev.outcomes.forEach((o, j) => {
      const w = writes.get(`${o.entity_id}|${o.predicate}|${o.op || 'set'}`);
      const v = !w ? undefined : w.op === 'set' ? w.fact.value : w.op === 'unset' ? undefined : w.value;
      const list = (x: FactValue) => (Array.isArray(x) ? x : [x]);
      const ok = v !== undefined && (o.op ? list(o.value).every((x) => list(v).some((y) => valuesEqual(x, y))) : valuesEqual(v, o.value));
      if (!ok) err(`${P}/outcomes/${j}`, `outcome ${o.entity_id}.${o.predicate}${o.op ? ` ${o.op} ` : '='}${JSON.stringify(o.value)} has no matching canonical effect`);
    });
    if (ev.review !== undefined) err(`${P}/review`, `needs review: ${ev.review}`);
    // time
    const w = ev.when;
    if (w.precision === 'unknown') {
      unknownCount++;
      if (w.earliest !== null || w.latest !== null) err(`${P}/when`, 'unknown precision requires null bounds');
      if (w.basis !== 'unknown') err(`${P}/when/basis`, 'unknown-time events must use basis "unknown"');
      if (ev.classification === 'HARD') err(`${P}/when`, 'HARD events require finite resolved bounds');
    } else {
      if (!w.earliest || !w.latest) err(`${P}/when`, `precision "${w.precision}" requires finite bounds`);
      else {
        const lo = toTick(w.earliest), hi = toTick(w.latest);
        if (hi < lo) err(`${P}/when`, 'latest precedes earliest (reversed interval)');
        if (w.precision === 'minute' && lo !== hi) err(`${P}/when`, 'minute precision requires equal earliest/latest');
        if (w.precision === 'day' && (w.earliest.day !== w.latest.day || w.earliest.minute !== 0 || w.latest.minute !== 1439)) err(`${P}/when`, 'day precision must span one day from minute 0 through 1439');
        if (w.precision === 'part_of_day' && !(hi > lo && hi - lo < 1440)) err(`${P}/when`, 'part_of_day precision spans part of one day');
        if (w.precision === 'days' && !(hi - lo >= 1440)) err(`${P}/when`, 'days precision spans more than a day');
        if (w.precision === 'month' && !(hi - lo >= 27 * 1440)) err(`${P}/when`, 'month precision spans a month');
        if (w.precision === 'year' && !(hi - lo >= 364 * 1440)) err(`${P}/when`, 'year precision spans a year');
        if (w.precision === 'range' && !(hi > lo)) err(`${P}/when`, 'range precision requires an interval wider than one minute');
        if (w.basis === 'unknown') err(`${P}/when/basis`, 'finite bounds cannot use basis "unknown"');
        if (lo <= covStart || hi > covEnd) err(`${P}/when`, `event bounds must lie within coverage and strictly after the initial baseline checkpoint`);
      }
    }
    if (ev.classification === 'HARD') {
      if (!ev.required_description || !ev.required_description.trim()) err(`${P}/required_description`, 'HARD requires a nonempty required_description');
      if (!ev.outcomes.length) err(`${P}/outcomes`, 'HARD requires at least one outcome');
    }
    const t = ev.title.trim().toLowerCase();
    if (titles.has(t)) warn(`${P}/title`, `duplicate event title also used by "${titles.get(t)}"`);
    titles.set(t, ev.id);
  });
  if (unknownCount > Math.max(5, pack.events.length / 3)) warn('/events', `${unknownCount} unknown-time events; they are background reference only`);

  // edges
  const precedes = new Map<string, string[]>();
  pack.edges.forEach((e, i) => {
    if (!events.has(e.from)) err(`/edges/${i}/from`, `unknown event "${e.from}"`);
    if (!events.has(e.to)) err(`/edges/${i}/to`, `unknown event "${e.to}"`);
    if (!e.note.trim()) err(`/edges/${i}/note`, 'edge note must explain the relation');
    checkSources(e.source_refs, `/edges/${i}/source_refs`);
    if (e.relation === 'precedes' && events.has(e.from) && events.has(e.to)) {
      precedes.set(e.from, [...(precedes.get(e.from) || []), e.to]);
      const a = whenToStoryTime(events.get(e.from)!.when);
      const b = whenToStoryTime(events.get(e.to)!.when);
      if (a && b && a.lo > b.hi) err(`/edges/${i}`, `precedence ${e.from} -> ${e.to} is temporally impossible`);
    }
  });
  // precedence cycle detection (only the precedes subgraph)
  const state = new Map<string, number>();
  const visit = (n: string, stack: string[]): void => {
    state.set(n, 1);
    for (const m of precedes.get(n) || []) {
      if (state.get(m) === 1) err('/edges', `precedence cycle: ${[...stack, n, m].join(' -> ')}`);
      else if (!state.get(m)) visit(m, [...stack, n]);
    }
    state.set(n, 2);
  };
  for (const n of precedes.keys()) if (!state.get(n)) visit(n, []);

  // forward canonical dependency (review flag)
  pack.events.forEach((ev, i) => {
    const me = whenToStoryTime(ev.when);
    const deps: string[] = [];
    const collect = (c: Condition) => {
      if ('all' in c) c.all.forEach(collect);
      else if ('any' in c) c.any.forEach(collect);
      else if ('not' in c) collect(c.not);
      else if ('occurred' in c) deps.push(c.occurred);
    };
    collect(ev.canonical_preconditions);
    for (const d of deps) {
      const de = events.get(d);
      const dt = de ? whenToStoryTime(de.when) : null;
      if (me && dt && dt.lo > me.hi) warn(`/events/${i}/canonical_preconditions`, `requires occurrence of later event "${d}" (forward dependency; review)`);
    }
  });

  // Events that depend on each other (a precondition "occurred", or an enables/precedes link) must not overlap:
  // the dependent one starts when its prerequisite is over (live finding: 美琴追查10032号 07:00–12:00 and the
  // attack on 婚后, which needs 美琴's request, 10:00–14:00; the attack showed as under way before the request).
  // Simultaneous events without a dependency may overlap freely. Review flag, one per pair.
  {
    const occurredIn = (c: Condition): Id[] => ('all' in c ? c.all.flatMap(occurredIn) : 'any' in c ? c.any.flatMap(occurredIn) : 'not' in c ? [] : 'occurred' in c ? [c.occurred] : []);
    const deps = new Map<string, { a: Id; b: Id; how: Set<string> }>();
    const add = (a: Id, b: Id, how: string) => { const k = `${a}>${b}`; const d = deps.get(k) || { a, b, how: new Set<string>() }; d.how.add(how); deps.set(k, d); };
    pack.events.forEach((ev) => occurredIn(ev.canonical_preconditions).forEach((a) => add(a, ev.id, 'requires')));
    pack.edges.forEach((e) => { if (e.relation === 'enables' || e.relation === 'precedes') add(e.from, e.to, e.relation); });
    for (const { a, b, how } of deps.values()) {
      const ea = events.get(a), eb = events.get(b);
      const ta = ea ? whenToStoryTime(ea.when) : null, tb = eb ? whenToStoryTime(eb.when) : null;
      if (!ta || !tb || tb.lo >= ta.hi) continue;
      // a window whose time is not known says only "some time then": it cannot be narrowed, and the order can hold
      // inside it (a dependency that cannot hold at all is the precedence error above), so only two known times are held to it
      if (!EXACT_PRECISIONS.includes(ea!.when.precision) || !EXACT_PRECISIONS.includes(eb!.when.precision)) continue;
      const i = pack.events.indexOf(eb!);
      warn(`/events/${i}/when`, `"${b}" depends on "${a}" (${[...how].join('/')}) but its window ${tb.lo < ta.lo || tb.hi < ta.hi ? 'can begin or end before' : 'overlaps'} that event's window; a dependent event should start when its prerequisite is over (narrow one of the windows, or use a "related" link for events that run in parallel)`);
    }
  }

  const timed = pack.events.map((ev, i) => ({ ev, i, t: whenToStoryTime(ev.when) })).filter((x) => x.t).sort((a, b) => a.t!.lo - b.t!.lo);
  // Organization members who die (review flag): an event records a death, but a `members` set still lists that
  // person after it (the initial set with every change up to that event applied), so the death event (or a later
  // one) should remove them.
  if (predicates.get('members')?.value_type === 'entity_set') {
    const changes = timed.flatMap((a) => a.ev.canonical_effects.map((ef) => ({ a, ef }))).filter(({ ef }) => effectTarget(ef).predicate === 'members');
    for (const a of timed) {
      a.ev.canonical_effects.forEach((ef, j) => {
        if (ef.op !== 'set' || ef.fact.predicate !== 'alive' || ef.fact.value !== false) return;
        const who = ef.fact.entity_id;
        // the sets as they stand once this event is over (later events of the same start time included)
        const now = new Map<Id, FactValue | undefined>();
        for (const f of pack.initial_state.facts) if (f.fact.predicate === 'members') now.set(f.fact.entity_id, f.fact.value);
        for (const c of changes) {
          if (c.a.t!.lo > a.t!.lo) break;
          const org = effectTarget(c.ef).entity_id;
          const r = applyChange(now.get(org), effectToDelta(c.ef));
          if (r !== 'same') now.set(org, r.value);
        }
        const still = [...now].filter(([, v]) => Array.isArray(v) && v.includes(who)).map(([org]) => org);
        if (still.length) warn(`/events/${a.i}/canonical_effects/${j}`, `${who} dies in this event but is still listed in members of ${still.join(', ')}; remove them from those members in this event`);
      });
    }
  }

  // Exact-checkpoint HARD contradictions
  const hard = pack.events.filter((e) => e.classification === 'HARD' && e.when.earliest && e.when.latest);
  for (let i = 0; i < hard.length; i++) {
    for (let j = i + 1; j < hard.length; j++) {
      const a = hard[i], b = hard[j];
      const ta = whenToStoryTime(a.when)!, tb = whenToStoryTime(b.when)!;
      if (!(ta.lo === ta.hi && tb.lo === tb.hi && ta.lo === tb.lo)) continue;
      for (const oa of a.outcomes) for (const ob of b.outcomes) {
        if (oa.entity_id === ob.entity_id && oa.predicate === ob.predicate && !valuesEqual(oa.value, ob.value)) {
          const linked = pack.edges.some((e) => e.relation === 'precedes' && ((e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id)));
          if (!linked) err('/events', `HARD events "${a.id}" and "${b.id}" require incompatible values for ${oa.entity_id}.${oa.predicate} at the same logical checkpoint`);
        }
      }
    }
  }
  if (!pack.events.some((e) => e.when.earliest)) warn('/coverage', 'coverage promises scheduled play but no finite-time events exist');
  lintFrames(pack, entities, err, warn);
  lintAspects(pack, err, warn);
  lintRelations(pack, err, warn);
  lintIdentityLinks(pack, sources, entities, err, warn);
  lintCombat(pack, err, warn);
  return { errors: dedupeIssues(errors), warnings: dedupeIssues(warnings) };
}

/** Identity links: two distinct person entities, unique pair, valid knowers/sources, no same_body vs linked_mind contradiction. */
function lintIdentityLinks(
  pack: CanonPack,
  sources: Map<string, CanonPack['sources'][number]>,
  entities: Map<string, CanonPack['entities'][number]>,
  err: (p: string, m: string) => void,
  warn: (p: string, m: string) => void,
) {
  const seen = new Set<string>();
  const parent = new Map<Id, Id>();
  const find = (x: Id): Id => {
    let cur = x;
    while (parent.has(cur) && parent.get(cur) !== cur) cur = parent.get(cur)!;
    return cur;
  };
  const union = (x: Id, y: Id) => {
    const rx = find(x), ry = find(y);
    if (rx !== ry) parent.set(rx, ry);
  };
  const validLinkedMind: { idx: number; a: Id; b: Id }[] = [];

  (pack.identity_links || []).forEach((l, i) => {
    const at = `/identity_links/${i}`;
    const [a, b] = l.people;
    let endpointsOk = true;
    for (const [j, id] of l.people.entries()) {
      const ent = entities.get(id);
      if (!ent) { err(`${at}/people/${j}`, `unknown entity "${id}"`); endpointsOk = false; }
      else if (ent.kind !== 'person') { err(`${at}/people/${j}`, `"${id}" is a ${ent.kind}: identity_links must connect two person entities`); endpointsOk = false; }
    }
    if (a === b) { err(`${at}/people`, `identity link cannot link "${a}" to itself`); endpointsOk = false; }
    if (endpointsOk) {
      const k = pairKey(a, b);
      if (seen.has(k)) err(`${at}/people`, `duplicate identity_link for ${a} and ${b}: one entry per pair`);
      else {
        seen.add(k);
        if (l.mode === 'same_body') union(a, b);
        else validLinkedMind.push({ idx: i, a, b });
      }
    }
    if (l.source_refs) {
      l.source_refs.forEach((r, j) => {
        if (!sources.has(r)) err(`${at}/source_refs/${j}`, `unknown source "${r}"`);
      });
    }
    l.knower_ids.forEach((k, j) => {
      const ent = entities.get(k);
      if (!ent) err(`${at}/knower_ids/${j}`, `unknown entity "${k}"`);
      else if (k === a || k === b) warn(`${at}/knower_ids/${j}`, `"${k}" is one of the linked identities and inherently knows the link`);
      else if (ent.kind !== 'person') warn(`${at}/knower_ids/${j}`, `"${k}" is a ${ent.kind}: knower_ids normally lists person entities`);
    });
    if (l.secrecy === 'public' && l.knower_ids.length) {
      warn(`${at}/knower_ids`, 'public identity_link ignores knower_ids; leave knower_ids empty');
    }
    if (l.secrecy === 'restricted' && !l.knower_ids.length) {
      warn(`${at}/secrecy`, 'restricted identity_link has no knower_ids; use "secret" or list knowers');
    }
  });

  for (const { idx, a, b } of validLinkedMind) {
    if (find(a) === find(b)) {
      err(`/identity_links/${idx}/mode`, `linked_mind between "${a}" and "${b}" contradicts an existing same_body chain connecting them`);
    }
  }
}

/** Relations: two people of the pack, one entry per pair, stages at known events in story order, each side one of
 *  the two. */
function lintRelations(pack: CanonPack, err: (p: string, m: string) => void, warn: (p: string, m: string) => void) {
  const ents = new Map(pack.entities.map((e) => [e.id, e]));
  const evs = new Map(pack.events.map((e) => [e.id, e]));
  const seen = new Set<string>();
  (pack.relations || []).forEach((r, i) => {
    const at = `/relations/${i}`;
    for (const id of r.people) {
      if (!ents.has(id)) err(`${at}/people`, `unknown entity "${id}"`);
      else if (ents.get(id)!.kind !== 'person') warn(`${at}/people`, `"${id}" is a ${ents.get(id)!.kind}: relations are between people`);
    }
    const k = pairKey(r.people[0], r.people[1]);
    if (seen.has(k)) err(`${at}/people`, `a second relation for ${r.people.join(' and ')}: one entry per pair`);
    seen.add(k);
    let last = -Infinity;
    r.stages.forEach((s, j) => {
      const sp = `${at}/stages/${j}`;
      if (j > 0 && s.from_event === null) err(`${sp}/from_event`, 'only the first stage can hold from the story start (from_event null)');
      if (s.from_event && !evs.has(s.from_event)) err(`${sp}/from_event`, `unknown event "${s.from_event}"`);
      // A relation changes only through an event both are in: in play that event can go otherwise, and the stage then
      // does not simply come (user: a relation changed without an event is written in stone, against what the engine
      // is for). A change at no such event is a gap of the pack: the event is missing, or one of them is missing from it.
      const startEv = s.from_event ? evs.get(s.from_event) : undefined;
      const missing = startEv ? r.people.filter((id) => !startEv.entity_ids.includes(id)) : [];
      if (missing.length) err(`${sp}/from_event`, `"${s.from_event}" is not an event of ${missing.join(' and ')}: a stage starts at an event both are in (add them to the event, or add the event where the change happens)`);
      if (j > 0 && !s.why?.trim()) warn(`${sp}/why`, 'a later stage says what changes there (why): a game where this pair already went otherwise applies that change to the relation it has');
      const ev = s.from_event ? evs.get(s.from_event) : undefined;
      const lo = ev?.when.earliest ? toTick(ev.when.earliest) : null;
      if (lo !== null) { if (lo < last) warn(`${sp}/from_event`, `starts at "${s.from_event}", before the stage above it: stages go in story order`); last = lo; }
      const who = s.views.map((v) => v.who);
      if (who.some((w) => !r.people.includes(w))) err(`${sp}/views`, `a view of someone not in this pair (${who.filter((w) => !r.people.includes(w)).join(', ')})`);
      if (new Set(who).size < who.length) err(`${sp}/views`, 'two views of the same side');
      s.views.forEach((v, n) => {
        const forms = v.address || [];
        const other = ents.get(r.people.find((x) => x !== v.who) || '');
        const terms = forms.map((f) => normalizeName(f.term));
        if (new Set(terms).size < terms.length) err(`${sp}/views/${n}/address`, 'the same term twice: one form a term');
        if (forms.length > 1 && forms.some((f) => f.use === 'always')) err(`${sp}/views/${n}/address`, '"always" is the only form a side uses: beside other forms it is "usually"');
        forms.forEach((f, m) => {
          if (f.term !== cleanAddress([f], ADDRESS_USES)[0]?.term) warn(`${sp}/views/${n}/address/${m}/term`, `"${f.term}": the term alone, one a form (no brackets, quotes or "或")`);
          if (other && normalizeName(f.term) === normalizeName(other.name)) warn(`${sp}/views/${n}/address/${m}/term`, `"${f.term}" is the other's full name: the plain name is not a form of address to give`);
          if (f.use === 'sometimes' && !f.when?.trim()) warn(`${sp}/views/${n}/address/${m}/when`, 'a form used sometimes says when (in what situation)');
        });
      });
    });
  });
}

/** Time frames: ids unique and not "main", linked clocks readable, references known, places' frames consistent. */
function lintFrames(pack: CanonPack, entities: Map<string, CanonPack['entities'][number]>, err: (p: string, m: string) => void, warn: (p: string, m: string) => void) {
  const frames = new Map<string, NonNullable<CanonPack['frames']>[number]>();
  (pack.frames || []).forEach((f, i) => {
    if (f.id === MAIN_FRAME) err(`/frames/${i}/id`, `"${MAIN_FRAME}" is the main frame's id; give this frame another id`);
    else if (frames.has(f.id)) err(`/frames/${i}/id`, `duplicate frame id "${f.id}"`);
    else frames.set(f.id, f);
    if (f.clock.kind === 'linked' && parseLocal(f.clock.local, f.clock.at.minute) === null) err(`/frames/${i}/clock/local`, `"${f.clock.local}" is not a calendar date ("YYYY-MM-DD" or "YYYY-MM-DD HH:MM", year 0 = 1 BC, negative before that)`);
  });
  const known = (id: string) => id === MAIN_FRAME || frames.has(id);
  pack.entities.forEach((e, i) => {
    if (e.frame_id === undefined) return;
    if (!frames.has(e.frame_id)) err(`/entities/${i}/frame_id`, `unknown frame "${e.frame_id}"`);
    else if (e.kind !== 'place') warn(`/entities/${i}/frame_id`, `frame_id on a ${e.kind}: only places belong to a frame (people move between frames)`);
  });
  pack.events.forEach((ev, i) => {
    if (ev.frame_id !== undefined && !known(ev.frame_id)) { err(`/events/${i}/frame_id`, `unknown frame "${ev.frame_id}"`); return; }
    const placeFrames = [...new Set(ev.location_ids.map((l) => entities.get(l)?.frame_id).filter((x): x is string => !!x && frames.has(x)))];
    if (placeFrames.length > 1 && ev.frame_id === undefined) warn(`/events/${i}/location_ids`, `places in different frames (${placeFrames.join(', ')}): set the event's frame_id`);
    else if (ev.frame_id !== undefined && ev.frame_id !== MAIN_FRAME && placeFrames.length && !placeFrames.includes(ev.frame_id)) warn(`/events/${i}/frame_id`, `frame "${ev.frame_id}" but its places are in ${placeFrames.join(', ')}`);
  });
}

function buildLoaded(pack: CanonPack, warnings: LintIssue[]): LoadedPack {
  const predicates = new Map(pack.predicates.map((p) => [p.id, p]));
  const entities = new Map(pack.entities.map((e) => [e.id, e]));
  const events = new Map(pack.events.map((e) => [e.id, e]));
  const timeIndex: LoadedPack['timeIndex'] = [];
  const unknownTimeEvents: Id[] = [];
  for (const ev of pack.events) {
    const st = whenToStoryTime(ev.when);
    if (st) timeIndex.push({ id: ev.id, lo: st.lo, hi: st.hi, exact: EXACT_PRECISIONS.includes(ev.when.precision) });
    else unknownTimeEvents.push(ev.id);
  }
  // same start: the pack's own order (a builder writes a story's events in the order they happen; events of one day
  // whose time is not known all start at the day's beginning)
  const order = new Map(pack.events.map((e, i) => [e.id, i]));
  timeIndex.sort((a, b) => a.lo - b.lo || order.get(a.id)! - order.get(b.id)!);
  const edgesFrom = new Map<Id, CanonPack['edges']>();
  const edgesTo = new Map<Id, CanonPack['edges']>();
  for (const e of pack.edges) {
    edgesFrom.set(e.from, [...(edgesFrom.get(e.from) || []), e]);
    edgesTo.set(e.to, [...(edgesTo.get(e.to) || []), e]);
  }
  const aliasIndex = new Map<string, Id[]>();
  for (const e of pack.entities) {
    for (const a of [e.name, e.id, ...e.aliases]) {
      const k = normalizeName(a);
      if (!k) continue;
      const list = aliasIndex.get(k) || [];
      if (!list.includes(e.id)) list.push(e.id);
      aliasIndex.set(k, list);
    }
  }
  const eventTitleIndex = new Map<string, Id[]>();
  for (const e of pack.events) {
    for (const t of [e.title, e.id]) {
      const k = normalizeName(t);
      eventTitleIndex.set(k, [...(eventTitleIndex.get(k) || []), e.id]);
    }
  }
  // Hash is computed over a normalized copy so array order of entity sets does not matter.
  const normalized = deepClone(pack);
  const normFact = (f: { value: FactValue }) => { f.value = normalizeValue(f.value); };
  normalized.initial_state.facts.forEach((f) => normFact(f.fact));
  normalized.events.forEach((e) => {
    e.outcomes.forEach(normFact);
    e.canonical_effects.forEach((ef) => { if (ef.op === 'set') normFact(ef.fact); else if (ef.op !== 'unset') normFact(ef); });
  });
  if (normalized.identity_links?.length) {
    normalized.identity_links = normalized.identity_links
      .map((l) => {
        const people: [Id, Id] = l.people[0] < l.people[1] ? [l.people[0], l.people[1]] : [l.people[1], l.people[0]];
        return {
          ...l,
          people,
          knower_ids: [...new Set(l.knower_ids)].sort(),
          ...(l.source_refs ? { source_refs: [...new Set(l.source_refs)].sort() } : {}),
        };
      })
      .sort((x, y) => pairKey(x.people[0], x.people[1]).localeCompare(pairKey(y.people[0], y.people[1])));
  }
  return {
    pack,
    hash: hashObject(normalized),
    predicates,
    entities,
    events,
    timeIndex,
    unknownTimeEvents,
    hardEvents: pack.events.filter((e) => e.classification === 'HARD').map((e) => e.id),
    edgesFrom,
    edgesTo,
    aliasIndex,
    eventTitleIndex,
    coverage: { start: toTick(pack.coverage.start), end: toTick(pack.coverage.end) },
    frames: indexFrames(pack),
    ...indexRelations(pack),
    ...indexIdentityLinks(pack),
    combat: indexCombat(pack),
    warnings,
  };
}

function indexIdentityLinks(pack: CanonPack): Pick<LoadedPack, 'identityLinks' | 'identityLinksOf'> {
  const identityLinks = new Map<string, PackIdentityLink>();
  const identityLinksOf = new Map<Id, string[]>();
  for (const l of pack.identity_links || []) {
    const k = pairKey(l.people[0], l.people[1]);
    identityLinks.set(k, l);
    for (const id of l.people) identityLinksOf.set(id, [...(identityLinksOf.get(id) || []), k]);
  }
  return { identityLinks, identityLinksOf };
}

function indexRelations(pack: CanonPack): Pick<LoadedPack, 'relations' | 'relationsOf' | 'relationsAt'> {
  const relations = new Map<string, PackRelation>();
  const relationsOf = new Map<Id, string[]>();
  const relationsAt = new Map<Id, string[]>();
  for (const r of pack.relations || []) {
    const k = pairKey(r.people[0], r.people[1]);
    relations.set(k, r);
    for (const id of r.people) relationsOf.set(id, [...(relationsOf.get(id) || []), k]);
    for (const s of r.stages) if (s.from_event) relationsAt.set(s.from_event, [...(relationsAt.get(s.from_event) || []), k]);
  }
  return { relations, relationsOf, relationsAt };
}

/** Reload a pinned snapshot (already validated at bind time). Throws if it no longer validates. */
/** An event's window as the time index has it (with whether it gives the time); null for one without a time. */
export function eventTime(pack: LoadedPack, id: Id): { lo: number; hi: number; exact: boolean } | null {
  return pack.timeIndex.find((t) => t.id === id) || null;
}

export function loadPinnedPack(pack: CanonPack): LoadedPack {
  const r = validatePack(pack);
  if (!r.ok || !r.loaded) throw new Error('Pinned pack snapshot failed validation: ' + r.errors.map((e) => `${e.path} ${e.message}`).join('; '));
  return r.loaded;
}

/**
 * Whether a model-reported value for a typed predicate can be compared deterministically with the
 * stored fact. Booleans, numbers and entity references can; strings only when the predicate has a
 * closed vocabulary that contains the claimed value. Free-text values ("正常运转" vs "active") are
 * paraphrases, not contradictions, and are left to the semantic reviewer.
 */
/** A claimed value in the predicate's own type: models sometimes write a boolean or number as text
 *  (live finding: "true" compared with true was reported as a contradiction). */
export function coerceClaimValue(pack: LoadedPack, predicate: Id, value: FactValue): FactValue {
  const p = pack.predicates.get(predicate);
  if (!p || typeof value !== 'string') return value;
  const t = value.trim().toLowerCase();
  if (p.value_type === 'boolean' && (t === 'true' || t === 'false')) return t === 'true';
  if (p.value_type === 'number' && t !== '' && Number.isFinite(Number(t))) return Number(t);
  return value;
}

/** A claimed value agrees with the actual one: equal, the same free-text value with a detail added
 *  (claim "受损", actual "受损（公园被火雨砸出坑）"), or for a set, everyone the claim names is in it (narration that
 *  names some members does not say there are no others). */
export function claimMatches(actual: FactValue, claimed: FactValue): boolean {
  if (valuesEqual(actual, claimed)) return true;
  if (Array.isArray(actual) && Array.isArray(claimed)) return claimed.every((x) => actual.some((y) => valuesEqual(y as FactValue, x as FactValue)));
  if (typeof actual !== 'string' || typeof claimed !== 'string') return false;
  const base = (s: string) => s.replace(/[（(][^）)]*[）)]/g, '').split(/[，,；;：:]/)[0].trim();
  return base(actual) !== '' && base(actual) === base(claimed);
}

export function claimComparable(pack: LoadedPack, predicate: Id, value: unknown): boolean {
  const p = pack.predicates.get(predicate);
  if (!p) return false;
  if (p.value_type !== 'string') return true;
  return Array.isArray(p.allowed_values) && p.allowed_values.length > 0 && (p.allowed_values as unknown[]).includes(value);
}
