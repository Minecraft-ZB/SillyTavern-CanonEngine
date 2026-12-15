import { ensure } from './contracts.ts';
import type { Event, World } from './contracts.ts';

const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function terms(text:string) {
  const c=Array.from(norm(text));
  return new Set(c.slice(1).map((ch,i)=>c[i]+ch));
}
export interface Query {
  text:string;
  tags?:string[]; // database hits (event ids), supplied only by the controller
  mentioned?:string[];
  constraints?:string[];
  aliases?: Record<string,string[]>;
  at?:number;
  optionalLimit?:number;
}

// For the world reviewer only. Never pass these results or query traces to actors.
export function inspectRetrieval(w: World,q: Query) {
  const missing:string[]=[];
  const at=q.at??w.now;
  ensure(at<=w.now,'BAD_TIME');
  const allowed=new Map(w.events.filter(e=>e.at<=at).map(e=>[e.id,e]));
  const required=new Map<string,Set<string>>();
  const queue: string[]=[];
  function need(id:string, reason:string) {
    ensure(allowed.has(id),'NEEDS_EVIDENCE');
    if (!required.has(id)) { required.set(id,new Set()); queue.push(id); }
    required.get(id)!.add(reason);
  }
  for(const id of [...q.tags??[],...q.mentioned??[]]) need(id,'mentioned');
  for(const id of q.constraints??[]) need(id,'constraint');
  const text=norm(q.text), words=terms(q.text);
  const scores: {event: Event;score:number}[]=[];
  for (const e of allowed.values()) {
    if (e.tags.some(tag=>[tag,...q.aliases?.[tag]??[]].some(t=>norm(t) && text.includes(norm(t))))) need(e.id,'tag');
    if (e.due!==undefined && e.due<=at && (!e.resolvedBy || !allowed.has(e.resolvedBy))) need(e.id,'due');
    const hits=[...terms(e.account)].filter(t=>words.has(t)).length;
    if(hits) scores.push({event:e,score:hits});
  }
  for(let i=0;i<queue.length;i++) {
    const e=allowed.get(queue[i])!;
    if(e.evidence?.missingCauses.length) missing.push(e.id);
    for(const id of e.causes) need(id,'cause');
    if(e.resolvedBy && allowed.has(e.resolvedBy)) need(e.resolvedBy,'outcome');
  }
  const facts=queue.map(id=>({id, at:allowed.get(id)!.at, account:allowed.get(id)!.account, reasons:[...required.get(id)!]}));
  const optional=scores.filter(x=>!required.has(x.event.id)).sort((a,b)=>b.score-a.score || b.event.at-a.event.at)
    .slice(0,q.optionalLimit??6).map(x=>({id:x.event.id,account:x.event.account}));
  return {facts,optional,missing};
}
export function retrieve(w: World,q: Query) {
  const {facts,optional,missing}=inspectRetrieval(w,q);
  ensure(missing.length===0,'NEEDS_EVIDENCE');
  return {facts,optional};
}
