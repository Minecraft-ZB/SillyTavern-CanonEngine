import {sha256,validatePackText,type PackEntity,type CanonPack} from '../../core';
import {blankScene,emptyWorld,encodeWorld,type Passage} from './world-draft';
import {fillTime} from './world-time';
import {problems,type Cache} from './atlas-pipeline';
import type {Unit} from './atlas-source';

const id=(prefix:string,...values:unknown[])=>prefix+'_'+sha256(JSON.stringify(values)).slice(0,24);
const union=(a:string[],b:string[])=>[...new Set([...a,...b])];
const join=(a:string,b:string)=>a.split('\n').includes(b)?a:a+'\n'+b;

// Always compile the active scan, never append a stale cache or mutate a live campaign.
export function atlasDraft(title:string,units:Unit[],cache:Cache){
  const d=emptyWorld(),w=d.world;
  w.sandbox={hints:[]};w.relations=[];d.checks={};
  w.title=title+' · 沙盒世界';
  w.description='依据角色卡资料整理的独立世界线。条件事件仅作候选，实际经历以本局为准。';
  const entities=new Map<string,PackEntity>(),pairs=new Map<string,NonNullable<CanonPack['relations']>[number]>();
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
  for(const u of units){
    const b=cache[u.hash];
    if(!b?.reviewed||!b.approved)throw Error('请先完成所有片段的终审与确认。');
    if(b.omitted)continue;
    const rows=b.items.filter(r=>!r.exclude);
    if(!rows.length)continue;
    const refs=u.refs.map(ref=>{
      const key=id('src',ref,u.hash);
      w.sources.push({id:key,title:ref.book,kind:'primary',locator:'条目 #'+ref.uid+' · '+ref.title+' · 第 '+ref.part+' 段',notes:''});
      return key;
    });
    for(const r of rows){
      const issues=problems(r,u);
      if(issues.length)throw Error(r.name+' · '+issues.join('、'));
      const kind=r.kind;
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
        e.id=key;e.title=r.name;e.summary={course:r.text,result:r.result};
        e.source_refs=refs;e.entity_ids=r.people.map(n=>entity('person',n,refs));
        e.location_ids=r.place?[entity('place',r.place,refs)]:[];
        const p:Passage={id:u.hash,hash:u.hash,source:refs[0],chapter:u.refs[0].title,offset:0,body:u.body,creative:false,status:'done'};
        const {when,check}=fillTime({...r},p,w.calendar.origin_label,w.events.at(-1)?.when);
        e.when=when;d.checks[e.id]=check;
        w.events.push(e);seen.set(key,e);
      }else{
        const hint={kind,title:r.name,text:r.text,keys:r.keys,condition:r.condition,knowers:kind==='secret'?r.people:[],source_refs:refs};
        w.sandbox.hints.push(hint);seen.set(key,hint);
      }
    }
  }
  w.pack_id=id('world',title,w.sources,w.entities,w.events,w.relations,w.sandbox);
  const result=validatePackText(encodeWorld(d));
  if(!result.ok)throw Error('无法生成世界线 · '+result.errors.slice(0,3).map(e=>e.path+' '+e.message).join(' / '));
  return d;
}
