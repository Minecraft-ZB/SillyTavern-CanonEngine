import {newId,sha256,validatePackText,type CanonPack,type PackEvent,type PackWhen,type EventSummary,type PackEntity,type PackEdge} from '../../core';
import type {TimeCheck} from './world-time';

// Store the wire format. Runtime-normalized events contain derived fields that cannot be exported.
export type Scene=Omit<PackEvent,'summary'|'sections'> & {summary:EventSummary|string};
export type World=Omit<CanonPack,'events'> & {events:Scene[]};
export interface Passage {
  id:string; source:string; chapter:string; offset:number; body:string; hash:string;
  creative:boolean; status:'ready'|'done'|'failed'; error?:string; count?:number;
}
export interface Draft {
  world:World; passages:Passage[]; pending:string[]; fresh:boolean; expand?:boolean;
  proof:Record<string,{quote:string;offset:number;hash:string;creative:boolean;editorial?:string}>;
  // Author-only material. Never attach this map to World, Scene, source notes or chat metadata.
  checks?:Record<string,TimeCheck>;
}
export function emptyWorld():Draft{
  const start={day:-1,minute:1439};
  return {passages:[],pending:[],proof:{},fresh:true,world:{
    schema_version:'2.0.0',pack_id:newId('world'),pack_version:'1.0.0',title:'未命名世界线',language:'zh',description:'世界线工作台创作的故事时间线。',
    calendar:{system:'relative_day',origin_label:'故事起点',day_length_minutes:1440,time_zone_label:'故事当地时间',notes:'第 0 天为基准日'},
    coverage:{start,end:{day:1,minute:1439},notes:''},
    sources:[{id:'author',title:'工作台手稿',locator:'手动编写',kind:'editorial',notes:''}],
    predicates:[{id:'exists',description:'是否存在',value_type:'boolean'}],
    entities:[{id:'world',kind:'world',name:'故事世界',aliases:[],static_description:'本故事的世界',source_refs:['author']}],
    initial_state:{at:start,facts:[{fact:{entity_id:'world',predicate:'exists',value:true},source_refs:['author'],note:''}]},
    events:[],arcs:[],edges:[],combat:{none:'此世界线只记录叙事事件，未设置专用对抗规则。'}
  }};
}
/** A stable empty baseline. Account, card, session, branch and chat still scope every index. */
export function chatOnlyWorld(){
  const d=emptyWorld();
  d.fresh=false;
  d.world.pack_id='ce_chat_only_v1';
  d.world.title='本局自由探索';
  d.world.description='只记录本局实际经历。可从世界解析中心附加原作时间线。';
  d.world.sandbox={hints:[]};
  d.world.coverage.end.day=3650;
  return encodeWorld(d);
}
export function loadWorld(text:string):Draft{
  const result=validatePackText(text);
  if(!result.ok)throw Error('历史包未通过校验 · '+result.errors.slice(0,3).map(e=>e.path+' '+e.message).join(' / '));
  const world:World=JSON.parse(text.replace(/^\uFEFF/,''));
  for(const event of world.events){
    const raw=event as Scene & {sections?:EventSummary|null};
    if(raw.sections)event.summary=raw.sections;
    delete raw.sections;
  }
  return {world,passages:[],proof:{},pending:[],fresh:false};
}
export function encodeWorld(d:Draft){
  const p=structuredClone(d.world);
  if(d.fresh||d.expand){
    let lo=d.fresh?0:Infinity,hi=d.fresh?1:-Infinity;
    for(const e of p.events){
      const a=e.when.earliest,b=e.when.latest,start=p.coverage.start,end=p.coverage.end;
      if(a&&(d.fresh||a.day<start.day||a.day===start.day&&a.minute<=start.minute))lo=Math.min(lo,a.day);
      if(b&&(d.fresh||b.day>end.day||b.day===end.day&&b.minute>end.minute))hi=Math.max(hi,b.day);
    }
    if(d.fresh||lo<=p.coverage.start.day)p.initial_state.at=p.coverage.start={day:lo-1,minute:1439};
    if(d.fresh||hi>=p.coverage.end.day)p.coverage.end={day:hi,minute:1439};
  }
  if(d.fresh&&!p.sandbox){
    // Remove abandoned names and citations only from new, studio-created worlds,
    // while keeping entities and sources referenced by valid identity_links intact.
    const existingPeople=new Set(p.entities.filter(e=>e.kind==='person').map(e=>e.id));
    const existingSources=new Set(p.sources.map(s=>s.id));
    if(p.identity_links?.length){
      p.identity_links=p.identity_links
        .filter(l=>l.people.length===2&&l.people[0]!==l.people[1]&&existingPeople.has(l.people[0])&&existingPeople.has(l.people[1]))
        .map(l=>{
          const knower_ids=l.secrecy==='public'?[]:l.knower_ids.filter(id=>existingPeople.has(id)&&id!==l.people[0]&&id!==l.people[1]);
          const secrecy=l.secrecy==='restricted'&&!knower_ids.length?'secret':l.secrecy;
          const source_refs=l.source_refs?.filter(id=>existingSources.has(id));
          const next={...l,secrecy,knower_ids};
          if(source_refs?.length)next.source_refs=source_refs;else delete next.source_refs;
          return next;
        });
      if(!p.identity_links.length)delete p.identity_links;
    }
    const used=new Set([
      'world',
      ...p.events.flatMap(e=>[...e.entity_ids,...e.location_ids,...e.visibility.knower_ids]),
      ...(p.identity_links||[]).flatMap(l=>[...l.people,...l.knower_ids]),
    ]);
    p.entities=p.entities.filter(e=>used.has(e.id));
    const refs=new Set([
      'author',
      ...p.events.flatMap(e=>e.source_refs),
      ...p.edges.flatMap(e=>e.source_refs),
      ...(p.identity_links||[]).flatMap(l=>l.source_refs||[]),
    ]);
    for(const entity of p.entities){
      entity.source_refs=entity.source_refs.filter(id=>refs.has(id));
      if(!entity.source_refs.length){
        const event=p.events.find(e=>[...e.entity_ids,...e.location_ids,...e.visibility.knower_ids].includes(entity.id));
        const link=p.identity_links?.find(l=>l.people.includes(entity.id)||l.knower_ids.includes(entity.id));
        entity.source_refs=event?.source_refs||link?.source_refs||['author'];
      }
    }
    p.sources=p.sources.filter(s=>refs.has(s.id));
  }
  return JSON.stringify(p,null,2);
}
export function timing(day:number|null,clock='',label='',lastDay?:number|null,lastClock=''):PackWhen{
  if(day===null){
    if(clock||lastDay!=null||lastClock)throw Error('请先填写起始日。');
    return {earliest:null,latest:null,precision:'unknown',label:label||'时间待定',basis:'unknown',notes:''};
  }
  const end=lastDay??day;
  if(![day,end].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=3000000))throw Error('相对日请填整数，可用负数表示前传。');
  const minute=(s:string)=>{
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))throw Error('时刻应在 00:00 至 23:59 之间。');
    return Number(s.slice(0,2))*60+Number(s.slice(3));
  };
  const a=clock?minute(clock):0,b=lastClock?minute(lastClock):clock&&lastDay==null?a:1439;
  if(day>end||day===end&&b<a)throw Error('结束时间早于开始时间。');
  // Exact endpoints describe a duration even if midnight falls in between.
  // A date-only window conveys uncertainty about the moment, not a fixed duration.
  const span=(end-day)*1440+b-a;
  const precision=span===0?'minute':clock&&lastClock?'range':
    day===end&&a===0&&b===1439?'day':span>=1440?'days':'part_of_day';
  return {earliest:{day,minute:a},latest:{day:end,minute:b},precision,label:label||('第 '+day+' 天 '+clock).trim(),basis:'editorial',notes:'工作台编排'};
}
export const timeText=(m:number)=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
export function sceneTime(e:Scene){
  const {earliest:a,latest:b,precision}=e.when;
  if(!a||!b)return '时间待定';
  const day=(n:number)=>'D'+(n>=0?'+':'')+n;
  return day(a.day)+(precision==='day'?'':' '+timeText(a.minute)+(precision==='minute'?'':' – '+(a.day===b.day?'':day(b.day)+' ')+timeText(b.minute)));
}
export function sortedEvents(world:World){
  const t=(s:Scene)=>s.when.earliest?s.when.earliest.day*1440+s.when.earliest.minute:Infinity;
  return [...world.events].sort((a,b)=>t(a)-t(b));
}
export function blankScene(source:string):Scene{
  return {id:newId('event'),title:'',summary:{},when:timing(null),classification:'FREE',required_description:null,entity_ids:[],location_ids:[],
    arc_id:null,canonical_preconditions:{all:[]},outcomes:[],canonical_effects:[],visibility:{mode:'secret',knower_ids:[]},
    participation:{offer:'when_relevant',hook:''},source_refs:[source],author_note:''};
}
export function names(s:string){return [...new Set(s.split(/[,，、\n;；]/).map(n=>n.trim()).filter(Boolean))];}
export function resolveNames(world:World,titles:string[],kind:PackEntity['kind'],source:string){
  return [...new Set(titles.map(name=>{
    const matches=world.entities.filter(e=>e.kind===kind&&(e.name===name||e.aliases.includes(name)));
    if(matches.length>1)throw Error('名称有歧义，请使用唯一名称 · '+name);
    if(matches.length===1)return matches[0].id;
    const id=newId(kind);
    world.entities.push({id,name,kind,aliases:[],source_refs:[source],static_description:name});
    return id;
  }))];
}
export function removeScene(d:Draft,id:string){
  const w=d.world;
  w.events=w.events.filter(e=>e.id!==id);
  w.edges=w.edges.filter(e=>e.from!==id&&e.to!==id);
  for(const a of w.arcs)a.event_ids=a.event_ids.filter(x=>x!==id);
  d.pending=d.pending.filter(x=>x!==id);
  delete d.proof[id];
  if(d.checks)delete d.checks[id];
}
export function connect(world:World,from:string,to:string,relation:PackEdge['relation'],note:string){
  if(from===to||![from,to].every(x=>world.events.some(e=>e.id===x)))throw Error('请选择两个不同的事件。');
  if(world.edges.some(e=>e.from===from&&e.to===to&&e.relation===relation))throw Error('这条联系已存在。');
  const next={id:newId('link'),from,to,relation,basis:'editorial',source_refs:world.events.find(e=>e.id===to)!.source_refs,note:note.trim()||'工作台手动关联'};
  world.edges.push(next);
}
export function splitBook(raw:string,source:string,creative=false):Passage[]{
  const text=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if(!text.trim())throw Error('未读到文字，扫描件请先识别为文字。');
  if(text.length>5_000_000)throw Error('单次支持 500 万字符，请分卷导入。');
  const hash=sha256(text),out:Passage[]=[];
  const heads=[...text.matchAll(/^(?:[ \t]*#{1,5}[ \t]+|[ \t]*第[零一二三四五六七八九十百千万两〇0-9０-９]+[卷章回节部]|[ \t]*(?:chapter|part)\s+[\divxlc]+).*$/gim)];
  if(heads.length>15000)throw Error('章节过多，请按卷拆分。');
  const marks=[{pos:0,name:creative?'故事设想':'正文'},...heads.map(m=>({pos:m.index!,name:m[0].trim().slice(0,72)}))];
  for(let i=0;i<marks.length;i++){
    const end=marks[i+1]?.pos??text.length;
    let start=marks[i].pos,part=0;
    while(start<end){
      let stop=Math.min(start+3000,end);
      if(stop<end){
        const body=text.slice(start,stop);
        const split=Math.max(...['\n','。','！','？','. '].map(x=>body.lastIndexOf(x)));
        if(split>=1600)stop=start+split+1;
        if(/[\uD800-\uDBFF]/.test(text[stop-1]))stop--;
      }
      const body=text.slice(start,stop);
      if(body.trim())out.push({id:sha256([hash,start,creative].join('/')),source,hash,chapter:marks[i].name+(part?' · '+(part+1):''),offset:start,body,creative,status:'ready'});
      start=stop;part++;
    }
  }
  return out;
}
