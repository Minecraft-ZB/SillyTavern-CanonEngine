import type {LineBook,LineEntry} from './atlas-sequence';
import type {Cache} from './atlas-pipeline';
import {chronology,type Chronology} from './atlas-chronology';
import {recoverScenes} from './atlas-scene-recovery';
import {arrange,type PartMap} from './atlas-sequence';
import type {OriginalLine} from './atlas-original';

const day=(e:LineEntry)=>Math.floor(e.row.tick/1440);

// In a numbered chapter, distinguish a leap in time between two cited
// passages from a duration inside a memory, a deadline or a future wish.
function elapsed(text:string){
  const m=/(?:已过去整整|已经过去了?)([一二两三四五六七八九十\d])天|([一二两三四五六七八九十\d])天后(?:才|从|抵达|收到|醒来|苏醒|重返|回到|再次)/.exec(text);
  if(!m||/回忆|梦中|如果|将于|计划|约定|倒计时|预[定计]/.test(text.slice(Math.max(0,m.index-35),m.index)))return 0;
  const n=(m[1]||m[2]).replace('两','二');
  return Number(n)||'零一二三四五六七八九十'.indexOf(n);
}

function chapterLags(entries:LineEntry[],order:Map<string,Chronology>,source:(e:LineEntry)=>string){
  const lags=new Map<LineEntry,number>();
  const byUnit=new Map<string,LineEntry[]>();
  for(const e of entries){
    const t=order.get(e.row.id);
    if(!t||t.at<0||!t.thread||t.overview||t.side||t.timing?.after)continue;
    const list=byUnit.get(e.cue.hash)??[];
    list.push(e);byUnit.set(e.cue.hash,list);
  }
  for(const list of byUnit.values()){
    const at=(e:LineEntry)=>order.get(e.row.id)!.at;
    list.sort((a,b)=>at(a)-at(b));
    for(let i=1;i<list.length;i++){
      const a=list[i-1],b=list[i];
      if(day(b)!==day(a)||b.row.tick<a.row.tick||at(b)-at(a)>560)continue;
      const text=source(b).slice(at(a)+a.cue.quote.length,at(b)+b.cue.quote.length);
      const n=elapsed(text);
      if(n>0)lags.set(b,n);
    }
  }
  return lags;
}

// Alignment is local to a playthrough. Never feed offsets back into the
// book's source dates, cache keys, other campaigns or model prompts.
export function alignment(book:LineBook,cache:Cache,entries:LineEntry[]){
  const units=new Map(book.safe.map(u=>[u.hash,u]));
  const order=new Map(book.list.map((c,i)=>[c.row.id,book.timing[i]]));
  function info(e:LineEntry){
    const unit=units.get(e.cue.hash),item=cache[e.cue.hash]?.items[e.cue.index];
    if(!unit)return;
    const t=order.get(e.row.id)??(item&&chronology(unit,item,book.origin));
    if(!t||t.stage==null||!t.plot||/原文时距推定/.test(e.row.timeNote)||
      /保留旧事时间/.test(e.reason)&&!/^[^。；;]{1,80}[。；;]她?他?回忆/.test(e.cue.quote))return;
    return {source:unit.refs[0].book,stage:t.stage,side:t.side,part:t.part};
  }
  const metadata=new Map(entries.map(e=>[e,info(e)]));
  const movable=(e:LineEntry)=>!e.omit&&!e.row.edited&&e.cue.check.day!=='text';
  function canAnchor(e:LineEntry){
    const x=metadata.get(e);
    return !!x&&!x.side&&movable(e);
  }
  function align(anchor:LineEntry,start:number){
    const base=metadata.get(anchor);
    if(!canAnchor(anchor)||!base||!Number.isSafeInteger(start))return 0;
    if(anchor.row.openingDay===start&&day(anchor)===start)return 0;
    const arcs=new Map<number,LineEntry[]>();
    for(const e of entries){
      const m=metadata.get(e);
      if(!m||m.source!==base.source||!movable(e)||(m.stage>=10000)!==(base.stage>=10000))continue;
      const list=arcs.get(m.stage)??[];
      list.push(e);arcs.set(m.stage,list);
    }
    const keys=[...arcs.keys()].sort((a,b)=>a-b);
    const main=keys.map(k=>arcs.get(k)!.filter(e=>!metadata.get(e)!.side));
    const median=main.map(a=>a.map(day).sort((x,y)=>x-y)[Math.floor(a.length/2)]);
    const plan=new Map<LineEntry,number>();
    const clockShift=new Map<LineEntry,number>();
    const delays=chapterLags(main.flat(),order,e=>units.get(e.cue.hash)!.body);
    let last:number|undefined;
    for(const [i,k] of keys.entries()){
      const group=arcs.get(k)!,ends=new Map<string,number>();
      // A stray flashback can displace the rest of a chapter by months.
      // Only correct model-only dates far beyond BOTH adjacent chapters.
      const next=median.slice(i+1).find(Number.isFinite);
      for(const e of group){
        const t=day(e),m=median[i];
        const stray=next!=null&&Number.isFinite(m)&&next>=m&&t>next+30&&t>m+30&&
          !metadata.get(e)!.side&&!/按原文「|原文明示/.test(e.reason);
        plan.set(e,stray?m:t);
        if(stray&&e.cue.check.clock!=='text'){
          const earlier=group.filter(v=>v.cue.hash===e.cue.hash&&day(v)===m);
          const end=ends.get(e.cue.hash)??Math.max(-1,...earlier.map(v=>v.row.tick-m*1440));
          const minute=e.row.tick-t*1440;
          if(end>=minute&&end<1439)clockShift.set(e,end+1-minute);
          ends.set(e.cue.hash,minute+(clockShift.get(e)||0));
        }
      }
      if(!main[i].length)continue;
      let add=0;
      // A rounded clock can occur on both sides of a jump. Only advance
      // at the cited passage, including an explicitly matched synopsis.
      const compare=(a:LineEntry,b:LineEntry)=>a.row.tick-b.row.tick||
        metadata.get(a)!.part-metadata.get(b)!.part||
        (order.get(a.row.id)?.at??0)-(order.get(b.row.id)?.at??0);
      const tied=new Map<number,number>();
      for(const e of main[i].slice().sort(compare)){
        add+=delays.get(e)??0;
        if(delays.has(e))tied.set(e.row.tick,add);
        if(add)plan.set(e,plan.get(e)!+add);
      }
      for(const e of main[i])if(tied.has(e.row.tick)&&order.get(e.row.id)?.overview&&
        e.reason.includes('同一场景的梗概与详章对齐'))plan.set(e,day(e)+tied.get(e.row.tick)!);
      const days=main[i].map(e=>plan.get(e)!);
      const delta=last==null?0:Math.max(0,last+1-Math.min(...days));
      if(delta)for(const e of group)plan.set(e,plan.get(e)!+delta);
      last=Math.max(...days)+delta;
    }
    // Secondary lore is not another main chapter. Follow one unambiguous
    // version hint within the same dated passage, or a matching recap
    // title in another passage on that day. Never let it move the spine.
    const starts=new Map<number,number>();
    main.forEach((group,i)=>{if(group.length)starts.set(keys[i],Math.min(...group.map(e=>plan.get(e)!)));});
    const earliest=Math.min(...median.filter(Number.isFinite));
    const groups=new Map<string,LineEntry[]>();
    for(const e of entries){
      if(plan.has(e)||!movable(e)||units.get(e.cue.hash)?.refs[0].book!==base.source)continue;
      const t=order.get(e.row.id);
      if(!t)continue;
      if(t.stage!=null){
        const earlier=t.timing?.before;
        if(earlier&&earlier<=14&&starts.has(t.stage)&&/原文时距推定/.test(e.row.timeNote)&&
          !/年前|童年|上古|儿时/.test(e.row.title))plan.set(e,starts.get(t.stage)!-earlier);
        continue;
      }
      if(base.stage<10000||t.timing?.before||/保留旧事时间|原文时距推定/.test(e.row.timeNote+e.reason)||
        day(e)<earliest-7)continue;
      const key=e.cue.hash+'/'+day(e);
      const group=groups.get(key)??[];
      group.push(e);groups.set(key,group);
    }
    const titles=new Map<string,Set<number>>();
    const dates=new Map<LineEntry[],number>();
    for(const group of groups.values()){
      const hints=new Set(group.flatMap(e=>[...e.reason.matchAll(/v(\d{1,3})\.(\d{1,3})(?![\d.])/gi)].map(m=>Number(m[1])*10000+Number(m[2]))));
      if(hints.size!==1)continue;
      const stage=[...hints][0];
      if(!starts.has(stage))continue;
      dates.set(group,stage);
      for(const e of group){
        if(e.row.title.length<5)continue;
        const key=e.row.title+'/'+day(e),same=titles.get(key)??new Set<number>();
        same.add(stage);titles.set(key,same);
      }
    }
    for(const group of groups.values()){
      let stage=dates.get(group);
      if(!stage&&!group.some(e=>/v\d+\.\d+/i.test(e.reason))){
        const matches=new Set(group.flatMap(e=>[...(titles.get(e.row.title+'/'+day(e))??[])]));
        if(matches.size===1)stage=[...matches][0];
      }
      if(!stage)continue;
      const start=starts.get(stage)!;
      const spine=main[keys.indexOf(stage)];
      const same=spine.filter(e=>day(e)===day(group[0]));
      const target=same.length?Math.min(...same.map(e=>plan.get(e)!)):start;
      for(const e of group){
        const end=/尾声|收尾|终章|决战后/.test(e.reason);
        plan.set(e,end?Math.max(...spine.map(v=>plan.get(v)!)):target);
      }
    }
    const offset=start-plan.get(anchor)!;
    if([...plan.values()].some(d=>Math.abs(d+offset)>3_000_000))return 0;
    // A former opening may have since been manually edited. Preserve the
    // edit, but it cannot remain a second anchor for the same book.
    for(const [e,m] of metadata)if(m?.source===base.source&&(m.stage>=10000)===(base.stage>=10000))
      delete e.row.openingDay;
    let moved=0;
    for(const [e,d] of plan){
      const r=e.row,shift=d+offset-day(e);
      if(!shift&&!clockShift.has(e)&&e!==anchor)continue;
      if(shift)moved++;
      r.tick+=shift*1440+(clockShift.get(e)||0);
      r.timeNote='日期 · 开场对齐推定　'+(r.timeNote.split('　')[1]||'时刻 · 推定');
      r.editNote=e.reason=e.reason.split(' · 按所选开场日')[0]+' · 按所选开场日及章节顺序对齐，日期仍为推定';
    }
    anchor.row.openingDay=start;
    return moved;
  }
  return {canAnchor,align};
}

export function previewLine(book:LineBook,cache:Cache,saved:PartMap,old:OriginalLine=[],omissions:string[]=[]){
  // Recompute the baseline before overlaying manual changes. A user edit
  // must not be mistaken for an AI date and shift a whole chapter twice.
  const anchors=old.filter(r=>r.openingDay!=null&&!omissions.includes(r.id));
  const prior=anchors.length?[]:old;
  const entries=recoverScenes(book,cache,arrange(book,saved,prior,omissions),omissions,old);
  const controls=alignment(book,cache,entries);
  if(old.length){
    const index=new Map(entries.map(e=>[e.row.id,e]));
    for(const anchor of anchors){
      const scene=index.get(anchor.id);
      if(scene)controls.align(scene,anchor.openingDay!);
    }
    for(const row of old){
      const e=index.get(row.id);
      if(!e)continue;
      if(row.edited){
        if(!anchors.length)continue;
        e.row={...row,...(row.story?{story:{...row.story}}:{})};e.state='edited';e.reason=row.editNote||'手动修改';
        e.omit=omissions.includes(row.id);delete e.merge;
      }else if(row.story){
        e.row={...e.row,story:{...row.story}};
        e.omit=!!e.merge||omissions.includes(row.id);
      }
    }
  }
  entries.sort((a,b)=>a.row.tick-b.row.tick);
  return {entries,controls};
}
