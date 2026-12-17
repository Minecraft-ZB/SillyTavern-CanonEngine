import {classifyStory,compactScenes,fixedDate,makeOrder,type OriginalOrder} from '../../core';
import type {Unit} from './atlas-source';
import type {DropRecord} from './atlas-ledger';
import {amount,chronology,storySection,type Chronology} from './atlas-chronology';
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
const storyTag=/<Story_v?(\d{1,3})\.(\d{1,3})_(Brief|Part_(\d{1,4}))(?:\s*\/?>)?/i;
const briefTag=/<Story_[^>\n]*_Brief(?:\s*\/?>)?/i;
const subPartRank:Record<string,number>={前:1,上:1,中:2,后:3,下:3};
export interface ChapterTag {stage:number|null;part:number;release:boolean;overview:boolean}
export function extractChapterTag(text:string):ChapterTag|null{
  const s=text.normalize('NFKC');
  const tag=storyTag.exec(s);
  const overview=!!tag&&/^brief$/i.test(tag[3])||briefTag.test(s);
  const sub=/([上中下前后])[篇卷]/.exec(s);
  const subRank=sub?subPartRank[sub[1]]??0:0;
  if(tag){
    const stage=Number(tag[1])*10000+Number(tag[2]);
    const base=tag[4]?Number(tag[4]):0;
    return {stage,part:base?(subRank?base+subRank*0.1:base):subRank,release:true,overview};
  }
  const ch=/(?:第([零〇一二两三四五六七八九十百千万\d]+)[章回幕]|(?:chapter|episode|act)\s*(\d+))/i.exec(s);
  const partMatch=/\bpart\s*(\d+)\b/i.exec(s);
  if(!ch&&!partMatch&&!subRank&&!overview)return null;
  const stage=ch?amount(ch[1]||ch[2]):null;
  const base=partMatch?Number(partMatch[1]):0;
  return {stage,part:base?(subRank?base+subRank*0.1:base):subRank,release:false,overview};
}
function normTitle(s:string){return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');}
function titleDice(a:string,b:string){
  const x=normTitle(a),y=normTitle(b);
  if(!x||!y)return 0;
  if(x===y)return 1;
  if(Math.min(x.length,y.length)>=3&&(x.includes(y)||y.includes(x)))return 0.85;
  if(x.length<2||y.length<2)return 0;
  const grams=(s:string)=>{const m=new Map<string,number>();for(let i=0;i<s.length-1;i++){const g=s.slice(i,i+2);m.set(g,(m.get(g)||0)+1);}return m;};
  const ga=grams(x),gb=grams(y);
  let hit=0;
  for(const [g,c] of ga)hit+=Math.min(c,gb.get(g)||0);
  return 2*hit/((x.length-1)+(y.length-1));
}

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
export function chapterOrder(book:LineBook,cache:Cache,entries:LineEntry[],baseline?:ReadonlySet<string>,onDrop?:(d:DropRecord)=>void){
  const units=new Map(book.safe.map((u,i)=>[u.hash,{u,i}]));

  const meta=new Map(book.list.map((cue,i)=>[cue.row.id,book.timing[i]]));
  const scenes=entries.flatMap(e=>{
    if(e.omit)return [];
    const unit=units.get(e.cue.hash);
    if(!unit)return [];
    if(unit.u.gate){
      const ref=unit.u.refs[0];
      onDrop?.({stage:'order',code:'gated',title:e.row.title,detail:'片段含未解锁条件门控',...(ref?{book:ref.book,uid:ref.uid,part:ref.part}:{}),id:e.row.id});
      return [];
    }
    const {u,i}=unit;
    // A scene recovered from a numbered outline is absent from book.list.
    const item=e.cue.outline??cache[u.hash]?.items[e.cue.index];
    const t=meta.get(e.row.id)??(item&&chronology(u,item,book.origin));
    if(!t)return [];
    return [{row:e.row,u,i,t,route:item?.kind==='quest',index:e.cue.index,reason:e.reason}];
  });
  return orderChapters(scenes,baseline,onDrop);
}

function isVerifiedMain(row:OriginalLine[number],story:ReturnType<typeof classifyStory>,baseline?:ReadonlySet<string>){
  return story.kind==='main'&&!!(story.manual||row.story?.kind==='main'&&(/核对/.test(row.story.reason||'')||baseline?.has(row.id)));
}

/** Both a newly compiled line and an old save resolve duplicates and explicit
 * predecessors in the same order, before assigning plot ranks. */
export function orderChapters(input:{row:OriginalLine[number];u:Unit;i:number;t:Chronology;route:boolean;index:number;reason:string}[],baseline?:ReadonlySet<string>,onDrop?:(d:DropRecord)=>void){
  const drop=(code:string,title:string,detail:string,ref?:Unit['refs'][number],id?:string)=>{
    onDrop?.({stage:'order',code,title,detail,...(ref?{book:ref.book,uid:ref.uid,part:ref.part}:{}),...(id?{id}:{})});
  };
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
    if(u.gate){drop('gated',row.title,'片段含未解锁条件门控',ref,row.id);return [];}
    const story=classifyStory(row,{heading:ref.title,body:u.body,route});
    if(story.kind!=='main'){drop('non_main',row.title,'分类为 '+story.kind+' · '+(story.reason||''),ref,row.id);return [];}
    const verified=isVerifiedMain(row,story,baseline);
    if(!verified){
      if(row.timeNote.includes('原文时距推定')){drop('relative_time_estimate',row.title,'日期来自原文时距推定，未入主线顺位',ref,row.id);return [];}
      if(reason.includes('保留旧事时间')){drop('detached_past',row.title,'标记为保留旧事时间，未入主线顺位',ref,row.id);return [];}
      if(!route&&!storySection(u)&&!(t.plot&&t.stage!=null)){drop('not_story_section',row.title,'缺少剧情章节或线性原作标记',ref,row.id);return [];}
    }
    // Some cards encode version, part and synopsis only in a section tag.
    // Decode it here, without changing the fingerprints of the paid batches.
    const rawTag=storyTag.exec(u.body)?.[0]??storyTag.exec(ref.title)?.[0];
    const tag=rawTag?extractChapterTag(rawTag):extractChapterTag(ref.title);
    // Template authors sometimes copy a previous release's tag verbatim.
    // Use the actual entry heading first and only fill missing fields from the tag.
    const stage=t.stage??tag?.stage??null;
    const part=t.part||(tag?.part||0);
    const overview=t.overview||!!tag?.overview||briefTag.test(u.body+' '+ref.title);
    const thread=t.thread||(tag&&stage!=null?JSON.stringify([ref.book,tag.release,stage,false]):'');
    const key=JSON.stringify([ref.book,ref.uid]);
    first.set(key,Math.min(i,first.get(key)??i));
    return [{cue:{hash:u.hash,row,index},beat:explicitBeat(u,row.title),at:t.at,ref,key,book:books.get(ref.book)!,stage,part,overview,thread,route:route||verified}];
  });
  // Never make a chapter synopsis another prerequisite for its detailed scenes,
  // but require >= 2 detailed beats or a title overlap so one isolated beat cannot wipe a synopsis.
  const detailedByThread=new Map<string,typeof scenes>();
  for(const s of scenes)if(!s.overview&&s.thread){
    const arr=detailedByThread.get(s.thread)||[];
    arr.push(s);detailedByThread.set(s.thread,arr);
  }
  const candidates=scenes.filter(s=>{
    if(!s.overview||!s.thread)return true;
    const details=detailedByThread.get(s.thread)||[];
    const covered=details.length>=2||details.some(d=>titleDice(d.cue.row.title,s.cue.row.title)>=0.55);
    if(covered){
      drop('overview_covered',s.cue.row.title,details.length>=2?'同章已有 '+details.length+' 条详章幕次覆盖梗概':'同章详章已有重合标题幕次覆盖',s.ref,s.cue.row.id);
      return false;
    }
    return true;
  });
  const distinct=new Set(compactScenes(candidates.map(s=>s.cue.row),candidates.map(s=>s.cue.row.id)));
  // A numbered outline and its detailed rendition may have different
  // summaries. Only fold them if the source also agrees on number and title.
  const numbered=new Map<string,typeof candidates[number]>();
  const lines=candidates.filter(s=>{
    if(!distinct.has(s.cue.row.id)){
      drop('duplicate_compact',s.cue.row.title,'同源标题与摘要前段重复，已折叠',s.ref,s.cue.row.id);
      return false;
    }
    if(s.beat<0)return true;
    const key=JSON.stringify([s.cue.hash,s.beat,s.cue.row.title]);
    if(numbered.has(key)){
      drop('duplicate_numbered',s.cue.row.title,'同源编号与标题重复，已折叠',s.ref,s.cue.row.id);
      return false;
    }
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
  const routedByScope=new Map<string,typeof lines>();
  const historyCountByScope=new Map<string,number>();
  for(const s of lines){
    const scope=s.thread||s.key;
    if(s.route){
      const arr=routedByScope.get(scope)||[];
      arr.push(s);routedByScope.set(scope,arr);
    }else historyCountByScope.set(scope,(historyCountByScope.get(scope)||0)+1);
  }
  const named=new Set(previous.values());
  const ids=sorted.filter(i=>{
    const s=lines[i];
    if(s.route||named.has(i))return true;
    const scope=s.thread||s.key;
    const peers=routedByScope.get(scope)||[];
    if(!peers.length)return true;
    const overlap=peers.some(r=>titleDice(r.cue.row.title,s.cue.row.title)>=0.72);
    // Keep legacy compatibility when a chapter already has a strict majority (>= 2) of
    // routed beats and an unnumbered unnamed history snippet appears beside them.
    const majority=s.beat<0&&peers.length>=2&&peers.length>(historyCountByScope.get(scope)||0);
    if(overlap||majority){
      drop('routed_superseded',s.cue.row.title,overlap?'与同章线性原作幕次标题高度重合，已被替代':'同章已由多数线性原作幕次覆盖（无编号未点名历史）',s.ref,s.cue.row.id);
      return false;
    }
    return true;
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
