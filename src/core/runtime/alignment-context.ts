import type { SourceEntry, CampaignData } from './types';
import type { SourceRef } from '../domain/types';
import type { CanonEngine } from './engine';
import type { reviewSnapshot } from './alignment-marks';
import type { OverviewData } from '../ui/overview-model';
import { alignmentEvidence } from '../ui/overview-model';
import { alignStory } from '../ui/alignment';
import type { StoryContext } from '../ui/alignment-review';
import {reviewEvidence,type CaseInfo} from './alignment-evidence';

// Only take excerpts around the cited story text. In particular a malformed
// variable/driver footer must not turn the fallback into an unfiltered reply.
function prose(raw:string){
  const clean=raw.replace(/<(think|thinking|reasoning|analysis|script|style|story_driver|combat_driver|memory_log|wlog|status|selection|options|bbi_image|updatevariable|jsonpatch|pic|extra)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<statusplaceholderimpl\s*\/>/gi,'').replace(/<\/?(?:b|i|em|strong|br|p|font|span|div|story_scene|locator)(?:\s[^<>]*)?\/?>/gi,' ');
  if(/<\s*\/?\s*[\p{L}_!]|\{\{|<%|\x60\x60\x60|(?:bearer\s+|sk-)[a-z0-9_-]{12}/iu.test(clean))return '';
  return clean.trim();
}
function sliceQuote(text:string,ref:SourceRef){
  const quote=ref.spans.find(s=>s.quote.trim()&&text.includes(s.quote))?.quote;
  if(text.length<=380)return text;
  if(!quote)return '';
  const pos=Math.max(0,Math.min(text.indexOf(quote)-100,text.length-380));
  return text.slice(pos,pos+380);
}
function excerpts(entries:SourceEntry[],campaign:CampaignData,engine:CanonEngine){
  const byId=new Map(entries.map((e,i)=>[e.messageId,i]));
  const known=new Map<number,string>();
  function body(i:number){
    if(!known.has(i)){
      const e=entries[i];
      let text='';
      try{ text=prose(e.role==='gm'?engine.host.reviewText?.(e.text)??e.text:e.text); }catch{/* use the saved summary */}
      known.set(i,text);
    }
    return known.get(i)!;
  }
  return (refs:SourceRef[])=>{
    const blocks:string[]=[], intents:string[]=[], facts:string[]=[];
    let floor=Infinity;
    for(const ref of refs){
      const i=byId.get(ref.messageId);
      if(i===undefined)continue;
      const e=entries[i];
      if(e.role!=='gm'||campaign.manifest[i]?.role!=='gm'||ref.contentHash!==e.contentHash||ref.variantId!==e.variantId)continue;
      floor=Math.min(floor,e.index);
      const story=sliceQuote(body(i),ref);
      if(!story)continue;
      // An agreement can fail later in this very reply, outside the saved
      // quote. Keep a short, verbatim consequence, never the complete turn.
      if(!facts.length){
        const result=body(i).split(/[\n。!?！？]+/u).filter(s=>s.length>=6&&s.length<=138&&!story.includes(s))
          .find(s=>/错过|等了.{0,15}没(?:来|到)|没有赴约|改由|代替|无法再|再也无法|已(?:经)?失去|no longer|instead of|never arrived/iu.test(s));
        if(result)facts.push(result.trim());
      }
      const user=i>0&&entries[i-1].role==='user'?body(i-1).slice(-120):'';
      blocks.push('回复 #'+e.index+'「'+story+'」');
      if(user)intents.push('玩家 #'+entries[i-1].index+'「'+user+'」');
      if(blocks.length>=2)break;
    }
    return {excerpt:blocks.join('\n'),intent:intents.join('\n'),floor,facts};
  };
}
export function reviewContext(engine:CanonEngine,data:OverviewData,snapshot:ReturnType<typeof reviewSnapshot>,books?:Map<string,string>,lookahead?:number){
  const {live,c,entries}=snapshot;
  const evidence=alignmentEvidence(live.pack,live.current,data);
  const mapped=alignStory(data,evidence,engine.alignmentMarks(data));
  const blocked=new Set(evidence.filter(e=>e.kind==='omitted').map(e=>e.originalId));
  const original=mapped.originals.filter(n=>!blocked.has(n.id)&&!!live.reference(n.id)&&
    (!n.storyKind||n.storyKind==='main'||n.storyKind==='side'));
  const text=excerpts(entries,c,engine);
  const todo:string[]=[];
  let skipped=0,recheck=0;
  const info=new Map<string,CaseInfo>();
  const checks=new Map<string,{reviewed:string;relatedIds:string[]}>();
  const counts=new Map<string,number>();
  const played:StoryContext['played']=[];
  const candidates=new Set(data.lanes.find(l=>l.id==='play')?.nodes.map(n=>n.id));
  for(const link of mapped.links){
    const id=link.play.id;
    if(!candidates.has(id))continue;
    if(!live.aiPlay(id)){skipped++;continue;}
    const members=live.boxes.get(id.slice(5))?.members||[];
    const refs=members.flatMap(m=>live.byOccurrence.get(m)?.sourceRefs||[]);
    const {floor,facts,...excerpts}=text(refs);
    const actors=new Set<string>();
    let ordinal=Infinity;
    for(const member of members){
      const record=live.byOccurrence.get(member);
      const at=record?.occurrences?.findIndex(o=>o.occurrenceId===member)??-1;
      if(!record||at<0)continue;
      const item=record.occurrences![at];
      for(const actor of [...item.actors,...item.affected])actors.add(actor);
      ordinal=Math.min(ordinal,record.sequence*100000+at);
    }
    info.set(id,{floor,ordinal,actors:[...actors],facts});
    played.push({link:{...link},...excerpts});
  }
  // Compare in narrated order. A flashback or a missing card clock must
  // never put a later reply in front of the question that prompted it.
  played.sort((a,b)=>{
    const left=info.get(a.link.play.id)!,right=info.get(b.link.play.id)!;
    return left.floor-right.floor||left.ordinal-right.ordinal||a.link.index-b.link.index;
  });
  played.forEach((p,i)=>p.link.index=i+1);
  const ev=reviewEvidence(original,played,info,books);
  const previous=new Map((c.alignmentReview?.rows||[]).filter(r=>r.playStamp&&live.aiPlay(r.playId)===r.playStamp).map(r=>[r.playId,r]));
  const reserved=new Set((c.alignmentReview?.pending||[]).filter(r=>r.playStamp&&live.aiPlay(r.playId)===r.playStamp).map(r=>r.playId));
  played.forEach((p,i)=>{
    const l=p.link,id=l.play.id;
    if(l.manual||!l.ai&&l.kind!=='unknown'&&l.kind!=='guess')return;
    const prior=previous.get(id);
    const {select,reviewed,relatedIds,hints}=ev.inspect(i,prior);
    if(l.ai&&!reserved.has(id)&&(!hints.length||prior?.reviewed===reviewed))return;
    if(l.ai){
      recheck++;
      for(const h of hints)counts.set(h,(counts.get(h)||0)+1);
      p.link={play:l.play,index:l.index,reason:'',kind:'unknown'};
    }
    todo.push(id);
    checks.set(id,{reviewed,relatedIds});
    select();
  });
  const context:StoryContext={original,played,causes:data.edges.filter(e=>e.kind!=='enacted'),sources:ev.finish(),
    ...(lookahead&&lookahead>0?{lookahead}:{})};
  const reasons=[...counts].map(([why,n])=>why+' '+n+' 条');
  return {context,todo,skipped,recheck,reasons,checks};
}
