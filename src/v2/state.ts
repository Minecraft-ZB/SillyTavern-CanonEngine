import { createHash } from 'node:crypto';
import { canonical, ensure } from './contracts.ts';
import type { World, Message } from './contracts.ts';

export function digest(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function commonPrefix(a: Message[], b: Message[]) {
  let i = 0;
  while (i < a.length && i < b.length && digest(a[i]) === digest(b[i])) i++;
  return i;
}

// A preflight, deliberately not a factual import from a possibly stale 1.x ledger.
export function preflight(old: {
  storageVersion: number; pendingTransaction: unknown; packHash: string;
  manifest: {messageId:string; variantId:string; contentHash:string; role:string}[];
}, packHash: string, selected: typeof old.manifest) {
  ensure(old.storageVersion === 1, 'UNSUPPORTED_VERSION');
  ensure(!old.pendingTransaction, 'SAVE_UNCERTAIN');
  ensure(packHash && old.packHash === packHash, 'PACK_MISMATCH');
  ensure(Array.isArray(selected) && selected.length && selected.every(row =>
    row.messageId && row.variantId && row.contentHash && row.role) &&
    digest(old.manifest) === digest(selected), 'STALE_SNAPSHOT');
  return { messages: selected.length, packHash, readOnly: true };
}

export function validate(w: World) {
  ensure(w.schemaVersion === 1 && w.pack && Number.isSafeInteger(w.now), 'UNSUPPORTED_VERSION');
  const messages = new Set(w.messages.map(m => m.id));
  ensure(messages.size === w.messages.length && w.messages.every(m => m.id && m.variant &&
    ['gm','user'].includes(m.role) && typeof m.text === 'string'), 'BAD_MESSAGE');
  for (const history of Object.values(w.profiles)) {
    ensure(history.length && history.every((p,i) => Number.isSafeInteger(p.from) &&
      (!i || p.from > history[i-1].from) &&
      ['ordinary','perfect','specialist','forgetful'].includes(p.ability)), 'BAD_PROFILE');
  }
  const events = new Map(w.events.map(e => [e.id,e]));
  ensure(events.size === w.events.length, 'DUPLICATE_EVENT');
  const records=new Map(w.imported?.records.map(r=>[r.id,r]));
  if(w.imported) {
    ensure(w.imported.mode==='review-only' && records.size===w.imported.records.length,'BAD_IMPORT');
    for(const r of records.values()) ensure(r.refs.every(id=>messages.has(id)), 'NEEDS_EVIDENCE');
  }
  for (const e of w.events) {
    const p=e.evidence, record=p && records.get(p.recordId);
    const bootstrap=!!(p?.bootstrapPackId && record?.bootstrap && p.origin==='bootstrap' &&
      record.packEvent===p.bootstrapPackId && e.source===record.id && !record.refs.length);
    if(w.imported || p) ensure(p && record && (bootstrap || record.refs.includes(e.source)) &&
      Number.isSafeInteger(p.hi) && p.hi>=e.at,'BAD_PROVENANCE');
    ensure(e.id && e.account && (bootstrap || messages.has(e.source)) && Number.isSafeInteger(e.at) && e.at <= w.now &&
      e.causes.every(c => c !== e.id && events.has(c) && events.get(c)!.at <= (p?.hi??e.at)) &&
      (!e.resolvedBy || events.has(e.resolvedBy)), 'NEEDS_EVIDENCE');
  }
  ensure(new Set(w.memories.map(m => m.id)).size === w.memories.length, 'DUPLICATE_MEMORY');
  for (const m of w.memories) {
    if(w.imported) ensure(m.private && m.origin==='recorded' && m.owner!==w.imported.player &&
      events.get(m.source)?.evidence?.knowers.includes(m.owner),'SCOPE_DENIED');
    ensure(m.id && m.detail && Object.hasOwn(w.profiles,m.owner) && events.has(m.source) &&
      Number.isSafeInteger(m.learned) && events.get(m.source)!.at <= m.learned && m.learned <= w.now, 'NEEDS_EVIDENCE');
    for (const c of m.changes) {
      ensure(events.has(c.source) && c.at === events.get(c.source)!.at && c.at >= m.learned, 'NEEDS_EVIDENCE');
    }
  }
}

export function backup(state: World) {
  validate(state);
  return JSON.stringify({ version: 1, hash: digest(state), state });
}

export function restore(text: string): World {
  const copy = JSON.parse(text);
  ensure(copy.version === 1 && copy.state && copy.hash === digest(copy.state), 'BAD_BACKUP');
  validate(copy.state);
  return copy.state;
}
