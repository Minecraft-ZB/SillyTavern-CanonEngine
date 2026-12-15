import { randomUUID } from 'node:crypto';
import { ensure, PhaseError } from './contracts.ts';
import type { Ability, Message, Receipt } from './contracts.ts';
import { harbour, DAY } from './harbour.ts';
import { digest } from './state.ts';
import type { PgWorldStore } from './postgres.ts';
import { newTrace, turn } from './turn.ts';
import type { Model, Trace } from './turn.ts';
import { recall } from './memory.ts';

export interface TrialHost {
  save(key:string, operation:string, messages:Message[]):Promise<void>;
  read(key:string):Promise<{operation:string;messages:Message[]} | null>;
}
export interface Selection {
  rescuer:'玩家'|'船主'; ability:Ability; days:number; blocked:boolean;
}
export function trialState(s:Selection) {
  ensure(['玩家','船主'].includes(s.rescuer) && ['ordinary','specialist','perfect','forgetful'].includes(s.ability) &&
    typeof s.blocked==='boolean' && Number.isSafeInteger(s.days) && s.days>=1 && s.days<=36500,'BAD_SELECTION');
  const w=harbour(s.rescuer,s.ability);
  w.now=s.days*DAY;
  if (s.blocked) {
    w.messages.push({id:'seal',variant:'a',role:'gm',text:'岚对获救经过的记忆被封印。'});
    w.events.push({id:'seal',source:'seal',account:'岚暂时无法回忆获救经过。',tags:['封印'],at:120,causes:['rescue']});
    w.memories[2].changes.push({source:'seal',at:120,action:'block'});
  }
  return w;
}

export async function trial(store:PgWorldStore, host:TrialHost, model:Model, selection:Selection,
  action:'view'|'ask'|'interrupt'|'recover', question:string, trace:Trace=newTrace(), signal?:AbortSignal) {
  const seed=trialState(selection);
  const k={world:'harbour',branch:digest(seed)};
  let snap;
  try { snap=await store.read(k); }
  catch(e) {
    if(!(e instanceof Error) || e.message!=='SCOPE_DENIED') throw e;
    snap=await store.create(k,seed);
  }
  const prior=await store.pending(k);
  async function reconcile(operation:string) {
    const saved=await host.read(k.branch);
    ensure(saved && saved.operation===operation,'SAVE_UNCERTAIN');
    const receipt: Receipt={...k,operation,fingerprint:digest(saved.messages)};
    return store.confirm(receipt);
  }
  if(action==='recover') {
    if (prior) snap=await reconcile(prior);
  } else if(action==='ask' || action==='interrupt') {
    ensure(!prior,'SAVE_UNCERTAIN');
    ensure(question.trim() && question.length<=200,'BAD_REQUEST');
    const tags=snap.state.events.flatMap(e=>e.tags).filter(t=>question.includes(t));
    const ids=await store.searchTags(snap,tags);
    const actors=['岚','舟',...(/听说|传言/.test(question)?['学徒']:[])];
    const reply=await turn(snap.state,question,model,{actors,signal,query:{tags:ids,aliases:{早餐:['早饭']}}},trace);
    const operation=randomUUID();
    const next=structuredClone(snap.state);
    next.messages.push({id:operation+'-q',variant:'a',role:'user',text:question},
      {id:operation+'-a',variant:'a',role:'gm',text:reply.text});
    ensure(!signal?.aborted,'CANCELLED');
    await store.prepare({base:snap,next,operation});
    try {
      await host.save(k.branch,operation,next.messages);
    } catch {
      // Only a reliable negative readback permits cancellation.
      const check=await host.read(k.branch).catch(()=>{ throw new PhaseError('SAVE_UNCERTAIN'); });
      if (check?.operation!==operation && (!check || digest(check.messages)===snap.fingerprint)) {
        await store.cancel(k,operation);
        throw new PhaseError('SAVE_FAILED');
      }
      throw new PhaseError('SAVE_UNCERTAIN');
    }
    if(action==='ask') snap=await reconcile(operation);
  }
  const m=snap.state.memories[0], score=recall(m,snap.state.profiles['岚'],snap.state.now,1)!;
  return {
    revision:snap.revision, pending:!!(await store.pending(k)), trace:trace.calls.length? trace:null,
    history:snap.state.messages.slice(seed.messages.length).map(({role,text})=>({role,text})),
    food:{clarity:score.r, prompted:score.a, level:score.level},
  };
}
