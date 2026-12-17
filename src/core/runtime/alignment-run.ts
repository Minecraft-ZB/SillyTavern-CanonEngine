import type { CanonEngine } from './engine';
import { reviewSnapshot, type CheckedVerdict, type StoredReview } from './alignment-marks';
import { reviewContext } from './alignment-context';
import type { OverviewData } from '../ui/overview-model';
import type { AlignmentReview, PromptMessage, ReviewBatch, Verdict } from '../ui/alignment-review';
import { planReview, readReview, reviewRows, needsCheck, checkBatch, settle } from '../ui/alignment-judge';
import { redactDiagnostic } from './diagnostics';
import {rankConflict} from '../ui/alignment-candidates';

export interface ReviewConnection {
  books?:Map<string,string>;
  sourceWarning?:string;
  preferred:string;
  models():{id:string;label:string}[];
  open(model:string,signal:AbortSignal):Promise<{
    send(messages:PromptMessage[],pass:'first'|'check'):Promise<string>;
    close(error?:string):void;
  }>;
}
type Lock=(fn:()=>Promise<void>)=>Promise<void>;
const running=new WeakSet<CanonEngine>();

/** A preview is bound to one view and one set of evidence. Never start as a
 * result of opening a graph, changing a filter or resuming a stale page. */
export function prepareReview(engine:CanonEngine,data:OverviewData,provider:ReviewConnection,lock:Lock):AlignmentReview{
  const snap=reviewSnapshot(engine,data);
  const {c,live}=snap;
  const lookahead=(engine.settings as {alignmentLookahead?:number}).alignmentLookahead??2;
  const {context,todo,skipped,recheck,reasons,checks:evidence}=reviewContext(engine,data,snap,provider.books,lookahead);
  const old=c.alignmentReview;
  const models=provider.models(), model=provider.preferred;
  const pending=new Map((old?.pending||[]).filter(p=>p.playStamp&&live.aiPlay(p.playId)===p.playStamp).map(p=>[p.playId,p]));
  const waiting=todo.filter(id=>pending.get(id)?.first);
  const fresh=todo.filter(id=>!pending.get(id)?.first);
  // A completed first pass is not billed twice after a failed second pass.
  const checks=planReview(context,waiting).map(b=>{
    const first=b.ids.map(id=>pending.get(id)!.first!);
    return {batch:checkBatch(context,b,first),first};
  });
  const initial=planReview(context,fresh);
  const jobs=[...checks,...initial.map(batch=>({batch,first:undefined}))].filter(j=>j.batch.references?.length);
  const ids=jobs.flatMap(j=>j.batch.ids);
  const total=ids.length,maximum=jobs.reduce((n,j)=>n+(j.first?1:2),0);
  const characters=jobs.reduce((n,j)=>n+j.batch.messages.reduce((s,m)=>s+m.content.length,0),0);
  const saved=context.played.filter(p=>p.link.ai).length+recheck;
  const cases=new Map(context.played.map(p=>[p.link.play.id,p]));
  const ranks=new Map(context.original.map(r=>[r.id,r.rank]));
  const order=new Map(context.played.map(({link})=>[link.play.id,link.index]));
  const anchors=new Map(context.played.flatMap(({link:l})=>
    l.original?.rank&&l.kind!=='guess'?[[l.index,l.original.rank] as const]:[]));
  let used=false;
  function claim(){
    if(used||running.has(engine)||old!==c.alignmentReview)throw Error('已有任务或核对记录已变化，请重新打开对照。');
    snap.check();
    used=true;running.add(engine);
  }
  function stamp(v:Verdict):CheckedVerdict{
    const playStamp=live.aiPlay(v.playId),originalStamp=v.originalId?live.reference(v.originalId):undefined;
    if(!playStamp||v.originalId&&!originalStamp)throw Error('核对依据已失效。');
    const detail=evidence.get(v.playId)!;
    const result:CheckedVerdict={...v,playStamp,originalStamp,reviewed:detail.reviewed};
    if(v.impactSource==='followup'&&v.impactQuote){
      result.support=detail.relatedIds.filter(id=>cases.get(id)?.link.play.summary.replace(/\s+/g,' ').includes(v.impactQuote!))
        .map(id=>[id,live.aiPlay(id)!]);
      if(!result.support.length&&cases.get(v.playId)?.followup?.split('\n').some(s=>s.startsWith('回复 #')&&s.includes(v.impactQuote!)))
        result.support.push([v.playId,playStamp]);
    }
    return result;
  }
  function ordered(v:Verdict):Verdict{
    const rank=v.originalId&&ranks.get(v.originalId), pos=order.get(v.playId)!;
    if(rank)for(const [index,n] of anchors){
      if(rankConflict(index,n,pos,rank))return {playId:v.playId,kind:'uncertain',reason:'候选第 '+rank+' 幕与第 '+n+' 幕顺序冲突。'+v.reason.slice(0,110)};
    }
    return v;
  }
  return {
    plan:()=>({total,groups:jobs.length,maximum,characters,saved,pending:ids.filter(id=>pending.has(id)).length,
      recheck:ids.filter(id=>old?.rows.some(r=>r.playId===id&&r.playStamp===live.aiPlay(id))).length,reasons,
      sourceCount:context.sources?.size,sourceWarning:provider.sourceWarning,hasRecords:!!(old?.rows.length||old?.pending.length),
      skipped:skipped+todo.length-total,models:models.map(m=>({...m})),model}),
    async undo(){
      claim();
      try{await lock(()=>snap.save(undefined));}finally{running.delete(engine);}
    },
    async deferPending(){
      const stop=new Set(ids.filter(id=>pending.has(id)));
      if(!old||!stop.size)throw Error('未找到本局可保留的中断记录。');
      claim();
      try{
        const rows=old.rows.slice();
        for(const playId of stop){
          const partial=pending.get(playId)!.first;
          const reason=partial?'首轮已返回，独立复核没有可验证的结论。已选择不重发，待人工判断。':
            '没有可验证的首轮结果。已选择不重发，待人工判断。';
          const row=stamp({playId,kind:'uncertain',reason});
          const at=rows.findIndex(r=>r.playId===playId&&r.playStamp===row.playStamp);
          if(at===-1)rows.push(row);else rows[at]=row;
        }
        const rest=old.pending.filter(p=>!stop.has(p.playId)||live.aiPlay(p.playId)!==p.playStamp);
        await lock(()=>snap.save({rows,pending:rest}));
      }finally{running.delete(engine);}
    },
    async run(choice,signal,update){
      if(!total)throw Error('当前没有待核对的经历。');
      const label=models.find(o=>o.id===choice)?.label;
      if(!label||provider.models().find(o=>o.id===choice)?.label!==label)throw Error('连接已变更，请重新确认。');
      signal.throwIfAborted();
      claim();
      let channel:Awaited<ReturnType<ReviewConnection['open']>>|undefined;
      let accepted=0, uncertain=0, requests=0, message='';
      const rows=[...(old?.rows||[])], unresolved=[...(old?.pending||[])];
      const added:CheckedVerdict[]=[];
      function report(stage:string){
        update({stage,total,maximum,requests,done:accepted+uncertain});
      }
      async function persist(){
        const next:StoredReview={rows:[...rows],pending:[...unresolved]};
        await lock(()=>snap.save(next));
      }
      function removePending(id:string){
        const index=unresolved.findIndex(r=>r.playId===id&&r.playStamp===live.aiPlay(id));
        if(index!==-1)unresolved.splice(index,1);
      }
      function add(v:Verdict){
        removePending(v.playId);
        const stamped=stamp(v);
        const index=rows.findIndex(r=>r.playId===v.playId&&r.playStamp===stamped.playStamp);
        if(index<0)rows.push(stamped);
        else rows[index]=stamped;
        added.push(stamped);
        const rank=v.originalId&&ranks.get(v.originalId);
        if(rank)anchors.set(order.get(v.playId)!,rank);
      }
      async function commit(){
        await persist();
        uncertain=added.filter(v=>v.kind==='uncertain').length;
        accepted=added.length-uncertain;
      }
      async function ask(batch:ReviewBatch,pass:'first'|'check'){
        signal.throwIfAborted();snap.check();
        if(requests>=maximum)throw Error('已达到预览中的请求上限。');
        requests++;
        report(pass==='first'?'按场景核对原作和本局':'扩大前后文，独立复核疑点');
        const raw=await channel!.send(batch.messages,pass);
        signal.throwIfAborted();snap.check();
        const issues=new Map<string,string>();
        const result=readReview(batch,raw,issues);
        if(!result.length){
          // A returned verdict with an invalid citation never becomes a
          // match. Isolate the failed evidence instead of stopping every
          // subsequent scene or resending the same independent check.
          const rows=reviewRows(batch,raw);
          if(!rows?.length||!rows.some(r=>r&&typeof r==='object'&&'kind' in r&&typeof r.kind==='string'&&
              ['match','partial','aside','diverged','uncertain'].includes(r.kind))){
            throw Error('模型答复缺少有效结果列表，已停止。可将中断项留待判断，避免重发。');
          }
        }
        // Keep a per-item diagnosis even when its neighbours pass. Never
        // include unverified model text or try to guess a missing ID.
        return [...result,...Array.from(issues,([playId,why]):Verdict=>({playId,kind:'uncertain',
          reason:(pass==='check'?'独立复核':'首轮')+'未通过校验。'+why}))];
      }
      try{
        channel=await provider.open(choice,signal);
        for(const job of jobs){
          signal.throwIfAborted();snap.check();
          let batch=job.batch, first=job.first;
          if(!first){
            // Persist the reservation before sending. An interrupted request
            // remains visible and is never silently submitted again.
            for(const id of batch.ids){
              removePending(id);
              unresolved.push({playId:id,playStamp:live.aiPlay(id)!,reviewed:evidence.get(id)!.reviewed});
            }
            await persist();
            const reply=await ask(batch,'first');
            const byId=new Map(reply.map(v=>[v.playId,v]));
            const verdicts=batch.ids.map(id=>ordered(byId.get(id)||
              {playId:id,kind:'uncertain',reason:'首轮缺少可核实的引文。'}));
            first=[];
            for(const v of verdicts){
              if(!needsCheck(v)){add(v);continue;}
              removePending(v.playId);
              const item=stamp(v);
              first.push(item);
              unresolved.push({playId:item.playId,playStamp:item.playStamp,first:item,reviewed:item.reviewed});
            }
            await commit();
            if(!first.length)continue;
            batch=checkBatch(context,batch,first);
          }
          if(!batch.ids.length)throw Error('无法为疑点整理复核依据。');
          const second=await ask(batch,'check');
          for(const v of first)add(ordered(settle(v,second.find(u=>u.playId===v.playId))));
          await commit();
        }
        report('本局剧情核对完成');
      }catch(e){
        message=signal.aborted?'已停止。已发送的请求仍可能计费。':
          redactDiagnostic(e instanceof Error?e.message:'核对中断，请查看运行监控。').slice(0,200);
      }finally{
        running.delete(engine);
        channel?.close(message||undefined);
      }
      return {saved:accepted,uncertain,failed:total-accepted-uncertain,message:message||'已保存到本局对照图，剧情进度未变。'};
    }
  };
}
