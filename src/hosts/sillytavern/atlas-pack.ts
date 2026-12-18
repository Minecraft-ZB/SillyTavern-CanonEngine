import {sha256,validatePackText,gateLabel,classifyStory,storyLabels,type PackEntity,type CanonPack} from '../../core';
import {blankScene,emptyWorld,encodeWorld,type Passage,type Draft} from './world-draft';
import {fillTime} from './world-time';
import {dateText,marks,type Mark} from './atlas-outline';
import {problems,type Cache,type Item} from './atlas-pipeline';
import {linearBeat} from './atlas-original';
import type {Unit} from './atlas-source';

const id=(prefix:string,...values:unknown[])=>prefix+'_'+sha256(JSON.stringify(values)).slice(0,24);
const union=(a:string[],b:string[])=>[...new Set([...a,...b])];
const join=(a:string,b:string)=>a.split('\n').includes(b)?a:a+'\n'+b;

// Only a public work's own name may become a world object. Never create an
// actor, place, inventory item or relationship from the contents of the work.
function workName(u:Unit,r:Item){
  const heading=u.refs[0].title;
  const quoted=r.name.match(/^《[^《》\r\n]{1,98}》/)?.[0];
  const title=heading.match(/《[^《》\r\n]{1,98}》/)?.[0]??
    (quoted&&u.body.includes(quoted)?quoted:undefined)??
    (r.kind==='item'&&heading.split(/[:：]/).at(-1)?.trim()===r.name?r.name:undefined);
  if(title&&!/[<>{}]|(?:sk-|ghp_)[\w-]{16,}/i.test(title))return title;
}

export function included(d:Draft|undefined){
  if(!d)return ()=>false;
  const ids=new Set(d.world.sources.map(s=>s.id));
  return (u:Unit)=>u.refs.some(r=>ids.has(id('src',r,u.hash)));
}
export const briefId=(s:CanonPack['sources'][number])=>s.kind==='editorial'?s.id.match(/^brief_([a-f0-9]{24})_\d+$/)?.[1]:undefined;
/** Hard validation errors that block packing a single item. Empty `history.result` is tolerated when `text` already describes the event (filled at pack time so `line.*` cache hashes stay intact). */
export function blockingProblems(r:Item,u:Unit){
  return problems(r,u).filter(p=>!(r.kind==='history'&&r.text.trim()&&p==='历史缺少实际结果'));
}
// Supplement only a copy of the author's draft. Keep its manual edits, origin and links.
export function atlasDraft(title:string,units:Unit[],cache:Cache,brief:{u:Unit;m:Mark}[]=[],origin?:number,base?:Draft){
  const d=base?structuredClone(base):emptyWorld(),w=d.world;
  if(base){
    if(!w.sandbox)throw Error('只支持补全世界解析中心的草稿。');
    d.expand=true;
    const fixed=marks(w.calendar.origin_label).find(m=>m.axis==='date'&&m.lo===m.hi);
    origin=fixed?.lo;
    const replaced=new Set(units.filter(u=>!cache[u.hash]?.omitted&&!cache[u.hash]?.deleted&&cache[u.hash]?.items.some(i=>!i.exclude)).map(u=>u.hash.slice(0,24)));
    w.sources=w.sources.filter(s=>!replaced.has(briefId(s)||''));
  }else{
    if(origin!==undefined)w.calendar.origin_label=dateText(origin);
    w.title=title+' · 沙盒世界';
    w.description='依据角色卡资料整理的独立世界线。条件事件仅作候选，实际经历以本局为准。';
  }
  w.sandbox??={hints:[]};w.relations??=[];d.checks??={};
  const existing=included(base);
  const entities=new Map<string,PackEntity>(),pairs=new Map<string,NonNullable<CanonPack['relations']>[number]>();
  for(const ent of w.entities)entities.set(ent.id,ent);
  for(const pair of w.relations)pairs.set([...pair.people].sort().join('/'),pair);
  function entity(kind:PackEntity['kind'],name:string,refs:string[],text=''){
    const key=id(kind,name);
    let ent=entities.get(key);
    if(!ent){
      ent={id:key,kind,name,aliases:[],static_description:text||name,source_refs:refs};
      entities.set(key,ent);w.entities.push(ent);
    }else{
      if(text)ent.static_description=ent.static_description===name?text:join(ent.static_description,text);
      ent.source_refs=union(ent.source_refs,refs);
    }
    return key;
  }
  const seen=new Map<string,{source_refs:string[]}>();
  const sourceIds=new Set(w.sources.map(s=>s.id));
  for(const e of w.events)seen.set(e.id,e);
  for(const u of units){
    if(existing(u))continue;
    const b=cache[u.hash];
    if(b?.omitted||b?.deleted)continue;
    if(!b?.reviewed||!b.approved)throw Error('请先完成所有片段的终审与确认。');
    const rows=b.items.filter(r=>!r.exclude);
    if(!rows.length)continue;
    const refs=union([],u.refs.map(ref=>{
      const key=id('src',ref,u.hash);
      if(!sourceIds.has(key)){
        w.sources.push({id:key,title:ref.book,kind:'primary',locator:'条目 #'+ref.uid+' · '+ref.title+' · 第 '+ref.part+' 段',notes:''});
        sourceIds.add(key);
      }
      return key;
    }));
    for(const r of rows){
      const issues=blockingProblems(r,u);
      if(issues.length)throw Error(r.name+' · '+issues.join('、'));
      const kind=r.kind;
      const ref=u.refs[0],route=/^原作进程(?:$|·)/.test(r.condition)&&linearBeat(r,u);
      const story=classifyStory({title:r.name,summary:r.text+'\n'+r.result},
        {heading:ref.title,body:u.body,quote:r.quote,route,itemKind:kind});
      const reality=story.reality??r.reality;
      const isDream=reality==='dream_vision';
      const isFiction=story.kind==='fiction'||reality==='in_world_fiction';
      if(isFiction||isDream){
        // Keep the approved reading in the editor, outside the playable
        // graph and sandbox hints. Even a matching gate must not turn a
        // fictional or dream/vision action into a real quest on a later turn.
        const {quote,exclude,...record}=r;
        const key=id(isDream?'dream':'fiction',u.hash,record);
        if(sourceIds.has(key))continue;
        sourceIds.add(key);
        const restricted=u.gate||kind==='secret'||r.condition&&!route;
        if(!isDream){
          const name=!restricted&&workName(u,r);
          if(name)entity('object',name,refs,'世界内的虚构作品。');
        }
        w.sources.push({id:key,kind:'editorial',
          title:restricted?'条件资料':(isDream?'梦境幻象 · ':'虚构作品 · ')+r.name,
          locator:ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段',
          notes:JSON.stringify({version:1,...(isDream?{reality:'dream_vision'}:{}),gate:u.gate,record})});
        continue;
      }
      if(u.gate){
        // Do not materialise locked text as a static entity, event, relationship
        // or a keyword-searchable hint. Old readers cannot trigger an empty key list.
        const gateId=id('gate',u.hash,r);
        if(seen.has(gateId))continue;
        const keys=union(r.keys,[...r.people,r.name,...u.keys]).filter(Boolean).slice(0,64);
        const {quote,exclude,...record}=r;
        const notes=JSON.stringify({version:1,gate:u.gate,keys,record});
        w.sources.push({id:gateId,kind:'editorial',title:'条件资料',locator:gateLabel(u.gate),notes});
        const hint={kind:kind==='secret'?'secret' as const:'rule' as const,title:r.name,text:r.text,
          condition:r.condition,keys:[],knowers:kind==='secret'?r.people:[],source_refs:[...refs,gateId]};
        w.sandbox.hints.push(hint);seen.set(gateId,hint);continue;
      }
      // An optional gated quest still needs its original activation conditions.
      // A public biography or optional chapter must not become a scheduled scene.
      if((story.kind==='side'||story.kind==='past')&&
         (kind==='history'&&!r.condition||route)){
        const key=id('story',u.hash,story.kind,r.name,r.text,r.result);
        if(!sourceIds.has(key)){
          sourceIds.add(key);
          w.sources.push({id:key,kind:'editorial',title:storyLabels[story.kind]+' · '+r.name,
            locator:ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段',
            notes:[r.text,r.result].filter(Boolean).join('\n')});
        }
        continue;
      }
      // World rules mis-tagged as history or linear route quests belong in sandbox hints, not the timeline.
      if((story.kind==='rule'||r.domain==='world_rule')&&
         (kind==='history'||kind==='quest'&&(!r.condition.trim()||route))){
        const ruleSrcId=id('story',u.hash,'rule',r.name,r.text,r.result);
        if(!sourceIds.has(ruleSrcId)){
          sourceIds.add(ruleSrcId);
          w.sources.push({id:ruleSrcId,kind:'editorial',title:storyLabels.rule+' · '+r.name,
            locator:ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段',
            notes:[r.text,r.result,r.condition?'条件：'+r.condition:'',story.reason?'依据：'+story.reason:''].filter(Boolean).join('\n')});
        }
        const hintRefs=[...refs,ruleSrcId];
        const hintKey=id('rule',r.name,r.text,r.result,r.keys,r.condition);
        const priorHint=seen.get(hintKey);
        if(priorHint){priorHint.source_refs=union(priorHint.source_refs,hintRefs);continue;}
        const hintKeys=union(r.keys,r.ruleScope==='global'||!r.name?[]:[r.name])
          .filter(Boolean).map(k=>k.slice(0,120)).slice(0,24);
        const hint={kind:'rule' as const,title:r.name.slice(0,120),
          text:[r.text,r.result].filter(Boolean).join('\n').slice(0,800)||r.name.slice(0,800),
          keys:hintKeys,condition:r.condition.slice(0,240),knowers:[],source_refs:hintRefs};
        w.sandbox.hints.push(hint);seen.set(hintKey,hint);continue;
      }
      if(kind==='person'||kind==='place'||kind==='org'||kind==='item'){
        entity(kind==='org'?'organization':kind==='item'?'object':kind,r.name,refs,r.text);continue;
      }
      if(kind==='relation'){
        const people=r.people.map(n=>entity('person',n,refs)) as [string,string];
        const key=[...people].sort().join('/');
        const rel=pairs.get(key);
        if(rel){
          rel.source_refs=union(rel.source_refs,refs);
          rel.stages[0].bond=join(rel.stages[0].bond,r.text);
        }else{
          const pair={people,source_refs:refs,stages:[{from_event:null,bond:r.text,views:[]}]};
          pairs.set(key,pair);w.relations.push(pair);
        }
        continue;
      }
      const key=id(kind,r.name,r.text,r.people,r.keys,r.place,r.condition,r.day,r.time,r.result);
      const prior=seen.get(key);
      if(prior){prior.source_refs=union(prior.source_refs,refs);continue;}
      if(kind==='history'){
        const e=blankScene(refs[0]);
        e.id=key;e.title=r.name;e.summary={course:r.text,result:r.result||r.text};
        e.source_refs=refs;e.entity_ids=r.people.map(n=>entity('person',n,refs));
        e.location_ids=r.place?[entity('place',r.place,refs)]:[];
        const p:Passage={id:u.hash,hash:u.hash,source:refs[0],chapter:u.refs[0].title,offset:0,body:u.body,creative:false,status:'done'};
        const stamp=marks(r.quote).find(m=>m.axis==='date'&&m.lo===m.hi);
        const day=r.day??(origin!==undefined&&stamp?stamp.lo-origin:null);
        const {when,check}=fillTime({...r,day},p,w.calendar.origin_label,w.events.at(-1)?.when);
        e.when=when;d.checks[e.id]=check;
        w.events.push(e);seen.set(key,e);
      }else{
        const hint={kind,title:r.name,text:r.text,keys:r.keys,condition:r.condition,knowers:kind==='secret'?r.people:[],source_refs:refs};
        w.sandbox.hints.push(hint);seen.set(key,hint);
      }
    }
  }
  // Outside the play range, keep author-approved navigation notes separate from facts.
  // Editorial sources survive normal pack import, library storage and the existing server.
  for(const [i,{u,m}] of brief.entries()){
    if(u.gate)continue;
    const ref=u.refs[0];
    w.sources.push({kind:'editorial',id:'brief_'+u.hash.slice(0,24)+'_'+i,
      title:m.label+' · '+(ref.title||ref.book),locator:ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段',notes:m.line});
  }
  if(!w.events.length&&!w.sandbox.hints.length&&!w.entities.some(e=>e.kind!=='world')&&
    w.sources.some(s=>/^(?:fiction|dream|story)_/.test(s.id)))
    throw Error('所选片段只有参考资料，无法单独作为可游玩的世界。请一并选择主线或其他世界资料。');
  if(!base)w.pack_id=id('world',title,w.sources,w.entities,w.events,w.relations,w.sandbox);
  const result=validatePackText(encodeWorld(d));
  if(!result.ok)throw Error('无法生成世界线 · '+result.errors.slice(0,3).map(e=>e.path+' '+e.message).join(' / '));
  return d;
}
