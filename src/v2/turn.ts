import type { World } from './contracts.ts';
import { ensure, PhaseError } from './contracts.ts';
import { actorView, cuesFor } from './memory.ts';
import { retrieve } from './retrieve.ts';
import type { Query } from './retrieve.ts';
import type { Recollection } from './memory.ts';

type Evidence = ReturnType<typeof retrieve>['facts'];
interface Speech { actor:string; ref:string; text:string }
export type Task =
  | {kind:'world'; question:string; facts:Evidence}
  | {kind:'actor'; actor:string; question:string; memories:Recollection[]}
  | {kind:'draft'; question:string; allowed:Speech[]; attempt:number}
  | {kind:'review'; question:string; facts:Evidence; candidate:Speech[]};

export type Model = (task:Task,signal:AbortSignal)=>Promise<unknown>;
interface Timing { task:string; start:number; end:number; chars:number; status:string }
export interface Trace { calls:Timing[]; elapsed:number; inputChars:number; repairs:number; status:string }
export interface Options {
  actors:string[];
  parallelism?:1|2;
  query?: Omit<Query,'text'>;
  signal?:AbortSignal;
  timeoutMs?:number;
  maxCalls?:number;
  maxChars?:number;
  stillCurrent?:()=>boolean;
}
export function newTrace(): Trace {
  return {calls:[],elapsed:0,inputChars:0,repairs:0,status:'pending'};
}
function stopped(signal:AbortSignal) {
  if (signal.aborted) throw new PhaseError(signal.reason==='timeout' ? 'TIMEOUT' : 'CANCELLED');
}
function object(x:unknown): x is Record<string,unknown> {
  return typeof x==='object' && !!x && !Array.isArray(x);
}
function checkWorld(out:unknown, facts:Evidence) {
  ensure(object(out) && Array.isArray(out.checked),'BAD_WORLD_RESULT');
  const ids=new Set(out.checked);
  ensure(ids.size===facts.length && facts.every(f=>ids.has(f.id)),'NEEDS_EVIDENCE');
}

// The trial writer can assemble authorized lines only. Free narrative review stays on 1.x.
function validateDraft(value:unknown, allowed:Speech[]) {
  if (!object(value) || !Array.isArray(value.lines) || value.lines.length!==allowed.length) return null;
  const result:Speech[]=[];
  for (const item of value.lines) {
    if (!object(item)) return null;
    const match=allowed.find(x=>x.actor===item.actor && x.ref===item.ref && x.text===item.text);
    if(!match || result.includes(match)) return null;
    result.push(match);
  }
  return result;
}

export async function turn(state:World, question:string, model:Model, opts:Options, trace=newTrace()) {
  const start=performance.now(), controller=new AbortController(), signal=controller.signal;
  const cancel=()=>controller.abort('cancelled');
  const timer=setTimeout(()=>controller.abort('timeout'),opts.timeoutMs??10000);
  opts.signal?.addEventListener('abort',cancel,{once:true});
  const guard=()=>{
    if(opts.signal?.aborted) cancel();
    stopped(signal);
    ensure(opts.stillCurrent?.()!==false,'STALE_SNAPSHOT');
  };
  const now=()=>performance.now()-start;
  async function call(task:Task) {
    guard();
    const packet=structuredClone(task);
    const chars=JSON.stringify(packet).length;
    ensure(trace.calls.length < (opts.maxCalls??12) && trace.inputChars+chars <= (opts.maxChars??24000),'BUDGET_EXCEEDED');
    trace.inputChars+=chars;
    const timing={task:task.kind,start:now(),end:0,chars,status:'running'};
    trace.calls.push(timing);
    let abort=()=>{};
    try {
      const cancellation=new Promise<never>((_,reject)=>{
        abort=()=>reject(new PhaseError(signal.reason==='timeout'?'TIMEOUT':'CANCELLED'));
        signal.addEventListener('abort',abort,{once:true});
      });
      const out=await Promise.race([model(packet,signal),cancellation]);
      guard();
      timing.status='received';
      return out;
    } catch(err) {
      timing.status='failed';
      throw err instanceof PhaseError ? err : new PhaseError('MODEL_FAILED');
    } finally {
      timing.end=now();
      signal.removeEventListener('abort',abort);
    }
  }
  try {
    guard();
    // Import previews are private. No provider receives even a title or a question.
    ensure(!state.imported,'REVIEW_ONLY');
    const actors=[...new Set(opts.actors)];
    ensure(actors.length>0 && actors.length<=8 && question.trim(),'BAD_REQUEST');
    ensure(actors.length+3 <= (opts.maxCalls??12),'BUDGET_EXCEEDED');
    const {facts}=retrieve(state,{...opts.query,text:question});
    const jobs:Task[]=[{kind:'world',facts,question}];
    for(const actor of actors) {
      const memories=actorView(state,actor,cuesFor(question)).map((m,i)=>({...m,ref:'r'+i}));
      jobs.push({kind:'actor',actor,question,memories});
    }
    // Bounded fan-out. Completion order cannot change the writer's input.
    const outputs:unknown[]=new Array(jobs.length);
    let cursor=0;
    async function worker() {
      while(cursor<jobs.length) {
        const index=cursor++;
        outputs[index]=await call(jobs[index]);
      }
    }
    if (opts.parallelism===1) await worker();
    else await Promise.all([worker(),worker()]);
    checkWorld(outputs[0],facts);
    const allowed:Speech[]=[];
    for(let i=1;i<jobs.length;i++) {
      const job=jobs[i], answer=outputs[i];
      ensure(job.kind==='actor' && object(answer) && Array.isArray(answer.refs),'BAD_ACTOR_RESULT');
      for(const ref of new Set(answer.refs)) {
        const mem=job.memories.find(x=>x.ref===ref);
        ensure(mem,'SCOPE_DENIED');
        allowed.push({actor:job.actor,ref:mem.ref,text:mem.text});
      }
      if(!answer.refs.length) allowed.push({actor:job.actor,ref:'unknown',text:'这件事我说不准。'});
    }
    for(let attempt=0;attempt<=2;attempt++) {
      trace.repairs=attempt;
      ensure(trace.calls.length+2 <= (opts.maxCalls??12),'BUDGET_EXCEEDED');
      const lines=validateDraft(await call({kind:'draft',question,allowed,attempt}),allowed);
      if (!lines) continue;
      const text=lines.map(x=>x.actor+'说：“'+x.text+'”').join('\n');
      const review=retrieve(state,{...opts.query,text:question+'\n'+text});
      const verdict=await call({kind:'review',question,facts:review.facts,candidate:lines});
      checkWorld(verdict,review.facts);
      if(!object(verdict) || verdict.approved!==true) continue;
      guard();
      trace.status='ok';
      return {text,trace};
    }
    throw new PhaseError('REPAIR_LIMIT');
  } catch (error) {
    trace.status=error instanceof PhaseError ? error.message : 'TURN_FAILED';
    throw new PhaseError(trace.status);
  } finally {
    controller.abort();
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort',cancel);
    trace.elapsed=now();
  }
}

// Offline contract simulator. No provider credentials, no calls to external models.
export function simulate(task:Task): unknown {
  switch(task.kind) {
    case 'actor': return {refs:task.memories.map(m=>m.ref)};
    case 'world': return {checked:task.facts.map(x=>x.id)};
    case 'draft': return {lines:task.allowed};
    case 'review': return {approved:true,checked:task.facts.map(x=>x.id)};
  }
}

export function localAnalysis(port:number): Model {
  ensure(Number.isInteger(port) && port>0 && port<65536,'BAD_PORT');
  return async (task,signal)=>{
    const res=await fetch('http://127.0.0.1:'+port+'/task',{
      method:'POST',body:JSON.stringify(task),headers:{'content-type':'application/json'},signal,redirect:'error',
    });
    ensure(res.ok,'MODEL_FAILED');
    return res.json();
  };
}
