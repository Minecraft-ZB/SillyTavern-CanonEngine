import { redactDiagnostic } from '../runtime/diagnostics';
import type { ReviewBatch, StoryContext, Verdict } from './alignment-review';
import { candidateIndex, rankConflict } from './alignment-candidates';
import { makeBatch, type EvidenceBody } from './alignment-prompt';
import { alignmentImpact } from './alignment-impact';

/** Keep close events in the same request; don't bundle different chapters or
 * widely separated parts of a partially cached run just to fill a batch. */
export function planReview(context:StoryContext,ids:string[]):ReviewBatch[]{
  const index=candidateIndex(context),target=new Set(ids),batches:ReviewBatch[]=[];
  let group:number[]=[];
  for(let i=0;i<context.played.length;i++){
    const {link:l}=context.played[i];
    if(!target.delete(l.play.id)||l.manual||l.ai||(l.kind!=='unknown'&&l.kind!=='guess')) continue;
    const prev=group.at(-1);
    if(prev!=null){
      const p=context.played[prev].link.play;
      if(group.length>=12||i-prev>4||p.chapter!==l.play.chapter||group.length>=10&&p.caption!==l.play.caption){
        batches.push(makeBatch(context,index,group));
        group=[];
      }
    }
    group.push(i);
  }
  if(group.length)batches.push(makeBatch(context,index,group));
  return batches;
}

const changed=(v:Verdict)=>v.kind==='diverged'||v.kind==='partial';
export function needsCheck(v:Verdict){return changed(v)||v.kind==='uncertain';}

/** Blind second opinion. Include the first candidate among the alternatives
 * without disclosing the initial class, rationale or model-written wording. */
export function checkBatch(context:StoryContext,batch:ReviewBatch,first:Verdict[]):ReviewBatch{
  const check=first.filter(v=>batch.ids.includes(v.playId)&&needsCheck(v));
  const ids=new Set(check.map(v=>v.playId));
  const positions=context.played.flatMap(({link},i)=>ids.delete(link.play.id)?[i]:[]);
  if(!positions.length)return {ids:[],messages:[]};
  return makeBatch(context,candidateIndex(context),positions,true,check.flatMap(v=>v.originalId?[v.originalId]:[]));
}

// Do not accept a floor label, a join across two replies, or our own clipping
// marker as an extract. Provenance is computed here, not taken from the model.
function contains(text:string|undefined,q:string){
  return text?.split('\n').some(row=>row.replace(/^(?:回复|经历|玩家)\s*#\d+\s*「/,'').includes(q));
}
function quote(s:unknown,...fields:(string|undefined)[]){
  if(typeof s!=='string')return;
  const q=s.replace(/\s+/g,' ').trim();
  if(q.length>80||q.replace(/[^\p{L}\p{N}]/gu,'').length<4||/〔节选〕|\[(?:redacted|URL|path)\]/i.test(q)||
    !fields.some(f=>contains(f,q)))return;
  return q;
}
const delay=/尚未触发|暂未|仍未|暂缓|延(?:后|迟)|改天|稍后再|尚未发生|还没发生|尚未完成|\b(?:postponed|delayed|not yet)\b/i;
const speculation=/可能|也许|或许|似乎|推测|猜测|大概|预计|如果|假如|一旦|打算|计划|将(?:要|会|成为|担任)|有望|不确定|尚不明确|暂无证据|\b(?:maybe|might|perhaps|possibly|would|if)\b/i;
function effect(p:EvidenceBody['events'][number],claim:unknown,evidence:unknown,playQuote:string){
  const impact=alignmentImpact(claim);
  if(!impact||impact.length<4)return;
  const impactQuote=quote(evidence==null||evidence===''?playQuote:evidence,p.excerpt,p.summary,p.followup);
  if(!impactQuote||speculation.test(impact)||speculation.test(impactQuote)||
    delay.test(impactQuote)||/无(?:明显|持久|后续|实际|直接|持续|重大|实质)?影响|纯日常|没有(?:后续)?影响|暂不清楚|\[redacted\]/i.test(impact))return;
  // Require a shared name or action fragment in addition to the exact quote.
  // A separate follow-up can ground the effect, never the event itself.
  const terms=impactQuote.matchAll(/(?=([\p{L}\p{N}]{2}))/gu);
  if(![...terms].some(t=>impact.includes(t[1])))return;
  const impactSource:Verdict['impactSource']=contains(p.excerpt,impactQuote)?'reply':
    contains(p.summary,impactQuote)?'summary':'followup';
  return {impact,impactQuote,impactSource};
}
const validId=(n:unknown,last:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=last;
const doubt=(playId:string,reason:string):Verdict=>({playId,kind:'uncertain',reason});

// Some JSON-object transports unwrap a single result. Recover only the
// container. The model must still supply its exact local IDs and quotes.
export function reviewRows(batch:ReviewBatch,raw:string):unknown[]|undefined{
  try{
    if(raw.length>160000||!batch.ids.length)return;
    const text=raw.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i,'$1');
    const data=JSON.parse(text);
    const rows=Array.isArray(data)?data:data?.results!==undefined?data.results:data?.result??data;
    if(Array.isArray(rows))return rows.length<=batch.ids.length+32?rows:undefined;
    if(batch.ids.length===1&&rows&&typeof rows.kind==='string'&&rows.play!=null)return [rows];
  }catch{/* no reliable envelope */}
}

/** Reject forged references and cross-event quotes locally. A malformed or
 * duplicated item cannot suppress the other well-formed items in its batch. */
export function readReview(batch:ReviewBatch,raw:string,issues?:Map<string,string>):Verdict[]{
  let body:EvidenceBody;
  const rows=reviewRows(batch,raw);
  try{
    body=JSON.parse(batch.messages[1].content);
  }catch{return [];}
  if(!rows)return [];
  const seen=new Set<number>(),out=new Map<number,Verdict>();
  let stray=false;
  for(const value of rows){
    if(!value||typeof value!=='object')continue;
    const row=value as Record<string,unknown>;
    const id=row?.play;
    if(!validId(id,batch.ids.length)){stray=true;continue;}
    const playId=batch.ids[id-1],p=body.events[id-1];
    if(seen.has(id)){
      out.delete(id);
      issues?.set(playId,'同一条本局经历返回了多个判断，无法确定应采用哪一个。');
      continue;
    }
    seen.add(id);
    const {reason,kind,ref}=row;
    if(typeof reason!=='string'||reason.trim().length<3||reason.length>200){
      issues?.set(playId,'判断理由缺失或长度不合要求。');continue;
    }
    const why=redactDiagnostic(reason).replace(/\s+/g,' ').trim().slice(0,160);
    if(kind==='uncertain'&&ref==null){
      out.set(id,doubt(playId,why));
      continue;
    }
    const playQuote=quote(row.playQuote,p.summary,p.excerpt);
    if(!playQuote){issues?.set(playId,'无法核实本局引文，请对照这条经历的正文和摘要。');continue;}
    const playSource=contains(p.excerpt,playQuote)?'reply':'summary';
    const change=effect(p,row.impact,row.impactQuote,playQuote);
    if(kind==='aside'&&ref==null&&!row.originalQuote){
      if(!body.originals.length||/^(?:未找到|没有(?!改变|影响)|暂无|原作中?未(?:提|收录|出现)|不确定|无法确定)/.test(why))
        out.set(id,doubt(playId,'缺少足以确认本局插曲的正面证据。'));
      else out.set(id,{playId,kind,reason:why,playQuote,playSource,...change});
      continue;
    }
    if(kind!=='match'&&kind!=='partial'&&kind!=='diverged'){
      issues?.set(playId,'分类不明，或分类与原作引用互相矛盾。');continue;
    }
    if(!validId(ref,body.originals.length)){
      issues?.set(playId,'无法核实原作编号，未指向本批候选。');continue;
    }
    const r=body.originals[ref-1],originalId=batch.references?.[ref-1];
    const originalQuote=quote(row.originalQuote,r.summary,r.source);
    if(!originalId||!originalQuote){
      issues?.set(playId,'无法核实'+(r.rank?'第 '+r.rank+' 幕的':'')+'原作引文，请对照这幕的摘要和来源。');continue;
    }
    if(kind==='partial'&&!change){
      out.set(id,doubt(playId,'缺少能证实局部改写及其具体影响的本局依据。'));
      continue;
    }
    if((kind==='diverged'||kind==='partial')&&(
      delay.test(playQuote)||
      /仅(?:仅)?(?:是|因)?(?:时间|顺序|推迟|延后)|尚未触发|暂无证据|不能确定|可能偏离/.test(why)||
      playQuote===originalQuote)){
      out.set(id,doubt(playId,'未证实本局已经改变这一幕的人物或结果。'));
      continue;
    }
    if(r.rank&&((p.minRank&&r.rank<p.minRank)||(p.maxRank&&r.rank>p.maxRank))){
      out.set(id,doubt(playId,'候选幕次与前后已有对应冲突。'));
      continue;
    }
    out.set(id,{playId,kind,originalId,reason:why,playQuote,playSource,originalQuote,
      ...(contains(r.source,originalQuote)?{originalSource:'source'}:{}),...change});
  }
  if(issues)batch.ids.forEach((id,i)=>{
    if(!seen.has(i+1))issues.set(id,stray?'缺少这条经历的判断，另有返回的本局编号无效。':'同批答复遗漏了这条经历。');
  });
  const list=[...out].sort(([a],[b])=>a-b).map(([,v])=>v);
  const rank=new Map(body.originals.map((r,i)=>[batch.references?.[i],r.rank]));
  return list.map((v,i)=>{
    const n=rank.get(v.originalId);
    return n&&list.some((u,j)=>{
      const m=rank.get(u.originalId);
      return m&&rankConflict(i,n,j,m);
    })?doubt(v.playId,'这组中的原作顺序有冲突，需要更多前后文。'):v;
  });
}

/** A change of outcome requires two grounded, independent judgements for
 * the same original. Disagreement is never converted into a deviation. */
export function settle(first:Verdict,second?:Verdict):Verdict{
  if(!needsCheck(first))return first;
  const id=first.playId;
  if(!second||second.playId!==id)return doubt(id,'尚未取得可核实的复核结果。');
  if(second.kind==='uncertain')return second;
  if(changed(first)||changed(second)){
    if(first.originalId&&second.originalId&&first.originalId!==second.originalId)
      return doubt(id,'两轮指向了不同的原作事件，无法确定对应哪一幕。');
    if(first.kind===second.kind&&first.originalId&&first.originalId===second.originalId)return second;
    const label={match:'已对应',partial:'局部改写',diverged:'偏离原作',aside:'本局插曲',uncertain:'待判断'};
    return doubt(id,'首轮为「'+label[first.kind]+'」，复核为「'+label[second.kind]+'」，未能一致确认同一幕的改写程度。');
  }
  return second;
}
