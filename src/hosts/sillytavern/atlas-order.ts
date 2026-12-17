import {classifyStory,compactScenes,fixedDate,makeOrder,type OriginalOrder} from '../../core';
import type {Unit} from './atlas-source';
import {chronology,storySection,type Chronology} from './atlas-chronology';
import type {OriginalLine} from './atlas-original';
import type {Cache} from './atlas-pipeline';
import {sceneOrder,type LineBook,type LineEntry} from './atlas-sequence';

// Classify editable copies only, after the worker results and any prior edits
// have been applied. Never change the line book or the paid batch fingerprints.
export function classifyEntries(book:LineBook,entries:LineEntry[]){
  const units=new Map(book.safe.map(u=>[u.hash,u]));
  for(const e of entries){
    if(e.row.story)continue;
    const u=units.get(e.cue.hash);
    if(!u||u.gate)continue;
    const story=classifyStory(e.row,{heading:u.refs[0].title,body:u.body,quote:e.cue.quote});
    e.row={...e.row,story};
  }
}
const storyTag=/<Story_v?(\d{1,3})\.(\d{1,3})_(?:Brief|Part_(\d{1,4}))\s*>/i;

/** A partial local preview must not replace an already applied scene with a
 * generated placeholder merely because the corresponding AI batch is absent. */
export function preserveApplied(entries:LineEntry[],old:OriginalLine,missing:Set<string>){
  const saved=new Map(old.map(r=>[r.id,r]));
  for(const e of entries){
    const prior=saved.get(e.row.id);
    if(!prior||!missing.has(e.row.id)||e.omit||e.row.edited||prior.source!==e.row.source||
       prior.title!==e.row.title||prior.summary!==e.row.summary)continue;
    if(e.cue.check.day==='text'&&Math.floor(prior.tick/1440)!==Math.floor(e.row.tick/1440)||
       e.cue.check.clock==='text'&&(prior.tick-e.row.tick)%1440!==0)continue;
    e.row={...prior,...(prior.story?{story:{...prior.story}}:{})};
    e.reason='本批缺少编排结果，保留本局已应用的日期和前因。'+(prior.editNote??'');
    if(e.state==='fallback'&&prior.timeNote.includes('AI 推定'))e.state='ai';
  }
}

/** Project the already reviewed scenes. Never use a guessed date, a numeric
 * world-book UID or a request batch number as evidence of a chapter order. */
export function chapterOrder(book:LineBook,cache:Cache,entries:LineEntry[],baseline?:ReadonlySet<string>){
  const units=new Map(book.safe.map((u,i)=>[u.hash,{u,i}]));

  const meta=new Map(book.list.map((cue,i)=>[cue.row.id,book.timing[i]]));
  const scenes=entries.flatMap(e=>{
    if(e.omit)return [];
    const unit=units.get(e.cue.hash);
    if(!unit||unit.u.gate)return [];
    const {u,i}=unit;
    // A scene recovered from a numbered outline is absent from book.list.
    const item=e.cue.outline??cache[u.hash]?.items[e.cue.index];
    const t=meta.get(e.row.id)??(item&&chronology(u,item,book.origin));
    if(!t)return [];
    return [{row:e.row,u,i,t,route:item?.kind==='quest',index:e.cue.index,reason:e.reason}];
  });
  return orderChapters(scenes,baseline);
}

function isVerifiedMain(row:OriginalLine[number],story:ReturnType<typeof classifyStory>,baseline?:ReadonlySet<string>){
  return story.kind==='main'&&!!(story.manual||row.story?.kind==='main'&&(/核对/.test(row.story.reason||'')||baseline?.has(row.id)));
}

/** Both a newly compiled line and an old save resolve duplicates and explicit
 * predecessors in the same order, before assigning plot ranks. */
export function orderChapters(input:{row:OriginalLine[number];u:Unit;i:number;t:Chronology;route:boolean;index:number;reason:string}[],baseline?:ReadonlySet<string>){
  const books=new Map([...new Set(input.map(s=>s.u.refs[0].book))].map((name,i)=>[name,i]));
  const first=new Map<string,number>();
  const headings=new Map<string,Map<string,number>>();
  function explicitBeat(u:Unit,title:string){
    if(!headings.has(u.hash)){
      const byTitle=new Map<string,number>();
      for(const match of u.body.matchAll(/^[ \t:#*>-]*(?:(\d{1,4})[.、)．]\s*)?(?:主线事件|原作事件|主线剧情|原作剧情|main (?:story|event)|canon event)\s*#?(\d{1,4})?\s*[：:]\s*([^\r\n]{1,110})/gim)){
        const key=match[3].replace(/[\s:*#：]+$/g,'').trim();
        const n=Number(match[1]||match[2]);
        if(n)byTitle.set(key,byTitle.has(key)&&byTitle.get(key)!==n?-1:n);
      }
      headings.set(u.hash,byTitle);
    }
    return headings.get(u.hash)!.get(title.trim())??-1;
  }
  const scenes=input.flatMap(({row,u,i,t,route,index,reason})=>{
    const ref=u.refs[0];
    if(u.gate)return [];
    const story=classifyStory(row,{heading:ref.title,body:u.body,route});
    if(story.kind!=='main')return [];
    const verified=isVerifiedMain(row,story,baseline);
    if(!verified&&(row.timeNote.includes('原文时距推定')||reason.includes('保留旧事时间')||
      !route&&!storySection(u)&&!(t.plot&&t.stage!=null)))return [];
    // Some cards encode version, part and synopsis only in a section tag.
    // Decode it here, without changing the fingerprints of the paid batches.
    const tag=storyTag.exec(u.body)??storyTag.exec(ref.title);
    // Template authors sometimes copy a previous release's tag verbatim.
    // Use the actual entry heading first and only fill missing fields from the tag.
    const stage=t.stage??(tag?Number(tag[1])*10000+Number(tag[2]):null);
    const part=t.part||(tag?.[3]?Number(tag[3]):0);
    const overview=t.overview||/<Story_[^>\n]*_Brief\s*>/i.test(u.body+' '+ref.title);
    const thread=t.thread||(tag?JSON.stringify([ref.book,true,stage,false]):'');
    const key=JSON.stringify([ref.book,ref.uid]);
    first.set(key,Math.min(i,first.get(key)??i));
    return [{cue:{hash:u.hash,row,index},beat:explicitBeat(u,row.title),at:t.at,ref,key,book:books.get(ref.book)!,stage,part,overview,thread,route:route||verified}];
  });
  // Never make a chapter synopsis another prerequisite for its detailed scenes.
  const detailed=new Set(scenes.filter(s=>!s.overview).map(s=>s.thread).filter(Boolean));
  const candidates=scenes.filter(s=>!s.overview||!s.thread||!detailed.has(s.thread));
  const distinct=new Set(compactScenes(candidates.map(s=>s.cue.row),candidates.map(s=>s.cue.row.id)));
  // A numbered outline and its detailed rendition may have different
  // summaries. Only fold them if the source also agrees on number and title.
  const numbered=new Map<string,typeof candidates[number]>();
  const lines=candidates.filter(s=>{
    if(!distinct.has(s.cue.row.id))return false;
    if(s.beat<0)return true;
    const key=JSON.stringify([s.cue.hash,s.beat,s.cue.row.title]);
    if(numbered.has(key))return false;
    numbered.set(key,s);
    return true;
  });
  // Assign explicit numeric headings to their source slots, avoiding a
  // non-transitive sort when unnumbered scenes occur in the same fragment.
  lines.sort((a,b)=>a.book-b.book||
    (a.stage??Infinity)-(b.stage??Infinity)||a.part-b.part||
    first.get(a.key)!-first.get(b.key)!||a.ref.part-b.ref.part||
    a.at-b.at||a.cue.index-b.cue.index);

  const slots=new Map<string,number[]>();
  lines.forEach((s,i)=>{
    if(s.beat<0)return;
    if(!slots.has(s.cue.hash))slots.set(s.cue.hash,[]);
    slots.get(s.cue.hash)!.push(i);
  });
  for(const indices of slots.values()){
    const ranked=indices.map(i=>lines[i]).sort((a,b)=>a.beat-b.beat);
    indices.forEach((i,k)=>lines[i]=ranked[k]);
  }

  // An exact, unambiguous earlier scene named by this very fragment takes
  // precedence over the quote offsets. That relationship isn't a causal link.
  const {sorted,previous}=sceneOrder(lines.map(s=>s.cue));
  const routed=new Set(lines.filter(s=>s.route).map(s=>s.thread||s.key));
  const named=new Set(previous.values());
  const ids=sorted.filter(i=>{
    const s=lines[i];
    return s.route||named.has(i)||!routed.has(s.thread||s.key);
  }).map(i=>lines[i].cue.row.id);
  return ids;
}

export interface OrderPreview {
  enabled:boolean;
  previous?:OriginalOrder;
  done?:ReadonlySet<string>;
  retained:OriginalLine;
  preferred:string[];
  reclassify?:()=>string[];
}

/** When editing a smaller selection, keep adjacent out-of-scope scenes in
 * place and preserve the user's start. Do not silently restart the story. */
export function previewOrder(options:OrderPreview,entries:LineEntry[],start=options.previous?.startId){
  const {preferred,previous,retained}=options;
  const rows=[...retained,...entries.filter(e=>!e.omit).map(e=>e.row)];
  const keep=new Set(retained.map(r=>r.id)),chosen=new Set(preferred);
  for(const e of entries)if(!e.omit&&!chosen.has(e.row.id)&&e.row.story?.kind==='main')keep.add(e.row.id);
  const preceding=new Map<string,string[]>();
  let rest:string[]=[];
  for(const id of previous?.ids??[]){
    if(keep.has(id))rest.push(id);
    else if(chosen.has(id)&&rest.length){preceding.set(id,rest);rest=[];}
  }
  const ids=preferred.flatMap(id=>[...(preceding.get(id)??[]),id]).concat(rest);
  const order=makeOrder(rows,ids);
  if(order&&start&&order.ids.includes(start))order.startId=start;
  if(order&&previous?.restart)order.restart=previous.restart;
  return order;
}

export function sceneLabel(entry:LineEntry,rank:Map<string,number>,calendar:string){
  const n=rank.get(entry.row.id);
  return n?'第 '+n+' 幕':fixedDate(entry.row)?'固定日期 · '+calendar:'背景参考';
}
