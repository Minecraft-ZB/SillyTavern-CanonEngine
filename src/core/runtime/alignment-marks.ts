import { hashObject } from '../domain/util';
import type { LedgerRecord } from '../domain/types';
import { buildOverview, type OverviewData, type OverviewNode } from '../ui/overview-model';
import { timelineData } from '../ui/timeline';
import type { CanonEngine } from './engine';
import { alignmentImpact } from '../ui/alignment-impact';
import { earliestChange } from './replay';
import type { CampaignData } from './types';

import type { Verdict } from '../ui/alignment-review';
type Manual = {playId:string; originalId?:string; kind:'match'|'partial'|'diverged'|'aside'; impact?:string};
type AiMark = Pick<Verdict,'playId'|'originalId'|'kind'|'impact'|'impactQuote'|'impactSource'> & {aiReason:string};
export type AlignmentMark = Manual | AiMark;
export type AlignmentChange = Manual | {playId:string; kind:'clear'};
export type StoredAlignmentMark = Manual & {playStamp:string; originalStamp?:string};
export type CheckedVerdict = Verdict & {
  playStamp:string; originalStamp?:string; reviewed?:string;
  support?:[string,string][];
};
export type StoredReview = {
  rows:CheckedVerdict[];
  pending:{playId:string;playStamp:string;first?:CheckedVerdict;reviewed?:string}[];
};

export { alignmentImpact };

const stale='本局、回复或剧情对照已变化，请重新打开总览。';
const views=new WeakMap<OverviewData,{
  engine:CanonEngine; campaign:CampaignData; current:CanonEngine['current']; stamp:string; lanes:string;
}>();

function stamp(engine:CanonEngine,c:CampaignData){
  return JSON.stringify([c.chatId,c.sessionId,c.branchId,c.packHash,c.revision,c.transcriptFingerprint,
    engine.epoch,engine.host.integrity(),c.originalVersion,c.alignmentVersion,c.alignmentMarks,c.alignmentReview]);
}

function active(engine:CanonEngine){
  const c=engine.campaign(), current=engine.current;
  if(!c?.enabled || !c.chatId || c.chatId!==engine.host.chatId() || engine.host.isGroup() || !current ||
    current.replay.issue || current.replay.fingerprint!==c.transcriptFingerprint || current.index.pack.hash!==c.packHash) return;
  return c;
}

/** Use only settled, visible endpoints. Match the displayed box to all its actual
 * occurrences (or the disposition for a pack event), including selected reply IDs.
 * Unrelated later turns, rank, focus and the moving "now" label are not identity. */
export function endpoints(engine:CanonEngine,c:CampaignData,lanes:string){
  const {pack,current}=timelineData(engine);
  if(!pack || !current) return;
  const live=buildOverview(pack,current,'compare');
  if(JSON.stringify(live.lanes)!==lanes) return;
  const replay=engine.current!.replay;
  const byRecord=new Map<string,LedgerRecord>(), byOccurrence=new Map<string,LedgerRecord>();
  for(const r of replay.ledger){
    byRecord.set(r.recordId,r);
    for(const o of r.occurrences||[]) byOccurrence.set(o.occurrenceId,r);
  }
  const boxes=new Map(current.nodes.map(n=>[n.id,n]));
  const original=new Map<string,OverviewNode>(), played=new Map<string,OverviewNode>();
  for(const lane of live.lanes){
    const map=lane.side==='current'?played:original;
    for(const node of lane.nodes){
      if(map.has(node.id)) return;
      map.set(node.id,node);
    }
  }
  function play(id:string){
    const n=played.get(id);
    if(!n || !id.startsWith('play:')) return;
    const key=id.slice(5), box=boxes.get(key);
    if(!box || box.masked || box.inProgress) return;
    const result=replay.state.dispositions.get(key);
    const evidence=box.members?.map(m=>byOccurrence.get(m)) ?? (result?[byRecord.get(result.recordId)]:[]);
    if(!evidence.length || evidence.some(r=>!r)) return;
    return hashObject([c.chatId,c.sessionId,c.branchId,c.packHash,id,n.title,n.summary,box.members,box.status,
      evidence.map(r=>[r!.recordId,r!.commitId,r!.sourceRefs])]);
  }
  function reference(id:string){
    const n=original.get(id);
    if(n && (id.startsWith('ref:') || id.startsWith('pack:')))
      return hashObject([id,n.title,n.summary,n.source]);
  }
  const stamps=new Map<string,string>();
  const players=new Map(c.manifest.map((m,i)=>{
    const before=c.manifest[i-1];
    return [m.messageId,before?.role==='user'?[before.messageId,before.variantId,before.contentHash]:null];
  }));
  function aiPlay(id:string){
    if(stamps.has(id))return stamps.get(id);
    const key=play(id);
    if(!key)return;
    const context=boxes.get(id.slice(5))?.members?.flatMap(m=>
      byOccurrence.get(m)?.sourceRefs.map(r=>players.get(r.messageId))||[]);
    const result=hashObject([key,c.originalReviewVersion??c.originalVersion,c.originalOrder?.startId,context]);
    stamps.set(id,result);
    return result;
  }
  return {play,reference,aiPlay,byOccurrence,boxes,pack,current};
}

export function readAlignmentMarks(engine:CanonEngine,data:OverviewData):AlignmentMark[]{
  const c=active(engine);
  if(!c) return [];
  const lanes=JSON.stringify(data.lanes);
  const prior=views.get(data);
  if(prior && (prior.engine!==engine || prior.campaign!==c || prior.current!==engine.current || prior.lanes!==lanes)) return [];
  if(!prior) views.set(data,{engine,campaign:c,current:engine.current,stamp:stamp(engine,c),lanes});
  if((!c.alignmentMarks?.length&&!c.alignmentReview?.rows.length) || earliestChange(c.manifest,engine.host.readTranscript())!==-1) return [];
  const live=endpoints(engine,c,lanes);
  if(!live) return [];
  const out:AlignmentMark[]=[];
  for(const {playId,originalId,kind,playStamp,originalStamp,impact} of c.alignmentMarks||[]){
    if(!playStamp || live.play(playId)!==playStamp) continue;
    const note=kind!=='match'&&alignmentImpact(impact);
    const mark:Manual={playId,kind,...(note?{impact:note}:{})};
    if(kind==='aside') out.push(mark);
    else if((kind==='match'||kind==='partial'||kind==='diverged') && originalId && originalStamp && live.reference(originalId)===originalStamp)
      out.push({...mark,originalId});
  }
  for(const r of c.alignmentReview?.rows||[]){
    if(!r.playStamp||live.aiPlay(r.playId)!==r.playStamp)continue;
    const {kind,playId,originalId}=r;
    if(kind==='match'||kind==='partial'||kind==='diverged'){
      if(!originalId||!r.originalStamp||live.reference(originalId)!==r.originalStamp)continue;
      if(kind==='partial'&&(!r.playQuote||!r.originalQuote))continue;
    }else if((kind!=='aside'&&kind!=='uncertain')||originalId)continue;
    const playLabel=r.playSource==='reply'?'本局正文':r.playSource==='summary'?'本局摘要':'本局';
    const originalLabel=r.originalSource==='source'?'世界书原文':'原作摘要';
    const intact=!r.support?.length?r.impactSource!=='followup':
      Array.isArray(r.support)&&r.support.every(pair=>Array.isArray(pair)&&!!pair[1]&&live.aiPlay(pair[0])===pair[1]);
    const impact=kind!=='uncertain'&&intact&&typeof r.impactQuote==='string'&&r.impactQuote.trim()&&alignmentImpact(r.impact);
    const quote=impact&&r.impactQuote;
    const source=r.impactSource==='followup'?'后续记录':r.impactSource==='summary'?'本局摘要':'本局正文';
    const reason=intact?r.reason:'后续记录已改变，原有影响待重新核实。';
    const aiReason=['AI 核对 · '+reason,r.playQuote&&playLabel+'「'+r.playQuote+'」',
      r.originalQuote&&originalLabel+'「'+r.originalQuote+'」',
      quote&&quote!==r.playQuote&&'影响依据 · '+source+'「'+quote+'」'].filter(Boolean).join('\n');
    out.push({playId,kind,originalId,aiReason,...(impact?{impact,impactQuote:r.impactQuote,impactSource:r.impactSource}:{})});
  }
  return out;
}

/** Check the same view before disclosure and before every incremental save. */
export function reviewSnapshot(engine:CanonEngine,data:OverviewData){
  const view=views.get(data), c=active(engine), host=engine.host;
  if(!view||!c||view.engine!==engine||view.campaign!==c||view.current!==engine.current||
    view.stamp!==stamp(engine,c)||view.lanes!==JSON.stringify(data.lanes)) throw Error(stale);
  const live=endpoints(engine,c,view.lanes);
  if(!live)throw Error(stale);
  const entries=host.readTranscript();
  const check=()=>{
    if(active(engine)!==c||view.stamp!==stamp(engine,c)||view.current!==engine.current||
      earliestChange(c.manifest,host.readTranscript())!==-1)throw Error(stale);
    if(host.isWriter&&!host.isWriter())throw Error('请在管理本局的页面核对。');
    if(c.pendingTransaction||c.recoveryState.status==='unsaved'||engine.status.phase==='reconciling'||engine.isBusy())
      throw Error('请等待本轮结束并保存后再核对。');
  };
  check();
  async function save(next?:StoredReview){
    check();
    const old=c!.alignmentReview;
    if(next)c!.alignmentReview=next;else delete c!.alignmentReview;
    try{
      await host.save();
    }catch(e){
      if(c!.alignmentReview===next){
        if(old)c!.alignmentReview=old;else delete c!.alignmentReview;
      }
      throw e;
    }
    if(c!.alignmentReview!==next||view!.current!==engine.current||active(engine)!==c)throw Error(stale);
    view!.stamp=stamp(engine,c!);
  }
  return {c,entries,live,check,save};
}

/** Called under the engine mutex, only after explicit confirmation. */
export async function writeAlignmentMark(engine:CanonEngine,mark:AlignmentChange,data:OverviewData){
  const view=views.get(data), c=active(engine), host=engine.host;
  if(!view || !c || view.engine!==engine || view.campaign!==c || view.current!==engine.current ||
    view.stamp!==stamp(engine,c) || view.lanes!==JSON.stringify(data.lanes)) throw Error(stale);
  if(host.isWriter && !host.isWriter()) throw Error('本页只读，请在管理本局的页面修改。');
  if(c.pendingTransaction || c.recoveryState.status==='unsaved' || engine.status.phase==='reconciling')
    throw Error('请等待本局处理和保存完毕。');
  if(earliestChange(c.manifest,host.readTranscript())!==-1) throw Error(stale);
  const live=endpoints(engine,c,view.lanes);
  const {playId,kind}=mark, playStamp=live?.play(playId);
  if(!live || !playStamp) throw Error('本局剧情已变化或不可见，请重新选择。');
  const previous=c.alignmentMarks, version=c.alignmentVersion;
  const next=(previous||[]).filter(r=>r.playId!==playId || r.playStamp!==playStamp);
  const raw='impact' in mark?mark.impact:undefined;
  const impact=alignmentImpact(raw);
  if(raw!==undefined&&(typeof raw!=='string'||raw.trim()&&(!impact||kind==='match'||kind==='clear')))
    throw Error('影响只填写已发生的变化，请用 120 字以内的纯文字，去掉标签、宏、链接或密钥。');
  const note=impact?{impact}:{};
  if(kind==='match'||kind==='partial'||kind==='diverged'){
    const originalId=mark.originalId, originalStamp=originalId && live.reference(originalId);
    if(!originalId || !originalStamp) throw Error('请从当前可见的原作中选择一幕。');
    next.push({playId,playStamp,kind,originalId,originalStamp,...note});
  }else if(kind==='aside' && mark.originalId===undefined){
    next.push({playId,playStamp,kind,...note});
  }else if(kind!=='clear' || 'originalId' in mark) throw Error('无法识别本次对照修改。');
  if(JSON.stringify(next)===JSON.stringify(previous||[])) return;
  const revision=(version||0)+1;
  if(next.length)c.alignmentMarks=next;else delete c.alignmentMarks;
  c.alignmentVersion=revision;
  const owns=()=>c.alignmentVersion===revision && c.alignmentMarks===(next.length?next:undefined);
  try{
    await host.save();
    if(!owns() || engine.campaign()!==c || host.chatId()!==c.chatId) throw Error('保存期间聊天或对照已变化，请回到原聊天核对。');
  }catch(e){
    if(owns()){
      if(previous)c.alignmentMarks=previous;else delete c.alignmentMarks;
      if(version!==undefined)c.alignmentVersion=version;else delete c.alignmentVersion;
    }
    throw e;
  }
}
