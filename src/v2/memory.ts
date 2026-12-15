import { ensure } from './contracts.ts';
import type { Category, Fragment, Profile, World } from './contracts.ts';

const parameters: Record<Category,[number,number]> = {
  food: [0.1,0.5], conversation: [0.3,3], joke: [0.35,7],
  promise: [0.75,90], major: [0.9,180], rescue: [1,180],
};
export type Cue = 0 | 0.5 | 1;
export function precision(score: number): 'detail' | 'gist' | 'none' {
  return score >= .6 ? 'detail' : score >= .15 ? 'gist' : 'none';
}

// Never mutate the ledger on a read. Changes have their own story time and evidence.
export function recall(m: Fragment, profiles: Profile[], now: number, cue: Cue) {
  ensure(Number.isSafeInteger(now) && now >= m.learned && [0,.5,1].includes(cue), 'BAD_TIME');
  const [importance, days] = parameters[m.category];
  let r=1, last=m.learned, permanent=Boolean(m.protected);
  const blocks = new Set<string>(), applied = new Set<string>();
  const changes = m.changes.filter(c=>c.at<=now);
  const points = [...new Set([m.learned, now, ...profiles.map(p=>p.from), ...changes.map(c=>c.at)])]
    .filter(t=>t>=m.learned && t<=now).sort((a,b)=>a-b);
  for (const t of points) {
    const p = profiles.filter(item=>item.from<=last).at(-1);
    ensure(p, 'BAD_PROFILE');
    const k = p.ability === 'specialist' && p.specialty === m.category ? 4 :
      p.ability === 'forgetful' && ['food','conversation','joke'].includes(m.category) ? .5 : 1;
    if (!permanent && p.ability !== 'perfect') r *= 2 ** (-(t-last)/(1440*days*k));
    last=t;
    for (const c of changes.filter(item=>item.at===t)) {
      const key = JSON.stringify([c.source,c.action,c.target]);
      if (applied.has(key)) continue;
      applied.add(key);
      switch (c.action) {
        case 'erase': return null;
        case 'block': blocks.add(c.source); break;
        case 'release': if (c.target) blocks.delete(c.target); break;
        case 'protect': permanent=true; break;
        case 'unprotect': permanent=false; break;
        // A gist cannot rebuild lost detail. Explicit rehearsal only for known details.
        case 'reinforce': if (!blocks.size && precision(r)==='detail') r+=.25*(1-r); break;
      }
    }
  }
  if (blocks.size) return null;
  const a=Math.min(1,r*(1+cue));
  const level=precision(a);
  return {r, effective:importance*r, a, level, text: level==='detail' ? m.detail : level==='gist' ? m.gist : undefined};
}

export interface Recollection {
  ref: string; text: string; origin: Fragment['origin']; precision: 'detail'|'gist';
}
// Intervals that span a block or an ability change are evaluated at each boundary.
export function recallRange(m: Fragment, profiles: Profile[], lo: number, hi: number, cue: Cue) {
  ensure(lo <= hi && lo >= m.learned, 'BAD_TIME');
  const times = [lo, hi, ...m.changes.map(c=>c.at), ...profiles.map(p=>p.from)]
    .flatMap(t=>[t-1,t]).filter(t=>t>=lo && t<=hi);
  const results=times.map(t=>recall(m,profiles,t,cue));
  if(results.some(r=>!r)) return null;
  return results.sort((a,b)=>a!.a-b!.a)[0];
}
export function actorView(w: World, owner: string, cues: Partial<Record<Category,Cue>>, at=w.now): Recollection[] {
  ensure(Object.hasOwn(w.profiles,owner) && at<=w.now,'SCOPE_DENIED');
  const ranked: {weight:number; item:Recollection}[]=[];
  for (const m of w.memories) {
    if (m.owner!==owner || m.learned>at || m.private) continue;
    const cue=cues[m.category];
    if (cue===undefined) continue; // Unrelated memories, even permanent ones, are not a prompt.
    const a=recall(m,w.profiles[owner],at,cue);
    if (!a?.text || a.level==='none') continue;
    ranked.push({ weight:cue+a.effective*.3,
      item:{ref:m.id,text:a.text,origin:m.origin,precision:a.level} });
  }
  return ranked.sort((a,b)=>b.weight-a.weight || a.item.ref.localeCompare(b.item.ref)).map(x=>x.item);
}

export function cuesFor(text: string): Partial<Record<Category,Cue>> {
  const cues: Partial<Record<Category,Cue>>={};
  if (/早餐|早饭|点心|吃|菜|糕/.test(text)) cues.food=1;
  if (/码头|岸边/.test(text)) { cues.food ??= .5; cues.rescue=.5; }
  if (/救|落水|恩人|拉上岸/.test(text)) cues.rescue=1;
  if (/玩笑|约定|答应/.test(text)) cues.joke=cues.promise=1;
  if (/听说|传言|交谈|说了/.test(text)) cues.conversation=1;
  if (/重大|重逢/.test(text)) cues.major=1;
  return cues;
}
