import {sha256,validatePackText,gateLabel,classifyStory,storyLabels,cleanAddress,mergeAddress,ADDRESS_USES,normalizeName,packedEntityId,isUnsafePackAlias,type PackEntity,type CanonPack,type AddressForm,type AddressUse,type RelationView,type RelationStage,type PackRelation} from '../../core';
import {aliasesForCanonical,computeSourceAutoAliases,resolveCanonicalName,type AliasEntityKind,type AliasMergeConfig} from './atlas-aliases';
import {blankScene,emptyWorld,encodeWorld,type Passage,type Draft} from './world-draft';
type DraftEvent=Draft['world']['events'][number];
import {fillTime} from './world-time';
import {dateText,marks,type Mark} from './atlas-outline';
import {problems,type Cache,type Item,type ItemRelationAddress,type ItemRelationView} from './atlas-pipeline';
import {linearBeat} from './atlas-original';
import type {Unit} from './atlas-source';

const id=(prefix:string,...values:unknown[])=>prefix+'_'+sha256(JSON.stringify(values)).slice(0,24);
const union=(a:string[],b:string[])=>[...new Set([...a,...b])];
const join=(a:string,b:string)=>a.split('\n').includes(b)?a:a+'\n'+b;

function mergeCompact(existing:string|undefined,next:string|undefined,maxLen=320):string{
  const a=(existing||'').trim(),b=(next||'').trim();
  if(!b)return a;
  if(!a)return b.slice(0,maxLen);
  const parts=a.split(/[；;\n]/).map(s=>s.trim()).filter(Boolean);
  if(parts.includes(b)||a.includes(b))return a;
  const merged=`${a}；${b}`;
  return merged.length<=maxLen?merged:a;
}

function cleanFormsForTarget(list:ItemRelationAddress[]|undefined,otherName:string,selfName:string):AddressForm[]{
  if(!list?.length)return [];
  const pre:{term:string;use:AddressUse;when?:string}[]=[];
  for(const f of list){
    const term=String(f.term||'').trim();
    if(!term)continue;
    const when=String(f.when||'').trim().slice(0,160);
    const rawUse=(f.use||'usually') as AddressUse;
    if(!(ADDRESS_USES as readonly string[]).includes(rawUse))continue;
    const use:AddressUse=rawUse==='sometimes'&&!when?'usually':rawUse;
    pre.push({term,use,...(when?{when}:{})});
  }
  const otherKey=normalizeName(otherName),selfKey=normalizeName(selfName);
  const cleaned=cleanAddress(pre,ADDRESS_USES)
    .filter(f=>{
      const k=normalizeName(f.term);
      return !!k&&k!==otherKey&&k!==selfKey;
    })
    .slice(0,6);
  return cleaned.length>1?cleaned.map(f=>f.use==='always'?{...f,use:'usually' as const}:f):cleaned;
}

function resolveViewWho(
  who:string,
  people:[string,string],
  peopleNames:[string,string],
  resolvePersonId?:(raw:string)=>string,
):string|null{
  const k=normalizeName(who);
  if(!k)return null;
  if(who===people[0]||k===normalizeName(peopleNames[0]))return people[0];
  if(who===people[1]||k===normalizeName(peopleNames[1]))return people[1];
  if(resolvePersonId){
    const mapped=resolvePersonId(who);
    if(mapped===people[0])return people[0];
    if(mapped===people[1])return people[1];
  }
  return null;
}

function mergeStageViews(
  existing:RelationView[],
  incoming:ItemRelationView[]|undefined,
  people:[string,string],
  peopleNames:[string,string],
  resolvePersonId?:(raw:string)=>string,
):RelationView[]{
  const out:RelationView[]=existing.map(v=>({...v,...(v.address?{address:v.address.map(a=>({...a}))}:{})}));
  for(const iv of incoming||[]){
    const whoId=resolveViewWho(iv.who,people,peopleNames,resolvePersonId);
    if(!whoId)continue;
    const otherName=whoId===people[0]?peopleNames[1]:peopleNames[0];
    const selfName=whoId===people[0]?peopleNames[0]:peopleNames[1];
    const addr=cleanFormsForTarget(iv.address,otherName,selfName);
    const seesIn=(iv.sees||'').trim();
    if(!seesIn&&!addr.length)continue;
    const cur=out.find(v=>v.who===whoId);
    if(cur){
      if(seesIn)cur.sees=mergeCompact(cur.sees,seesIn,320);
      if(addr.length){
        const merged=mergeAddress(cur.address,addr)
          .filter(f=>{
            const k=normalizeName(f.term);
            return !!k&&k!==normalizeName(otherName)&&k!==normalizeName(selfName);
          })
          .slice(0,6);
        if(merged.length)cur.address=merged;
      }
    }else{
      // Schema requires RelationView.sees with minLength >= 1
      const seesFinal=seesIn||`称对方为「${addr.map(a=>a.term).join('、')}」`;
      out.push({who:whoId,...(addr.length?{address:addr}:{}),sees:seesFinal});
    }
  }
  return out;
}

function eventLo(ev:DraftEvent):number|null{
  return ev.when.earliest?ev.when.earliest.day*1440+ev.when.earliest.minute:null;
}

function stripEventCue(s:string):string{
  return s
    .trim()
    .replace(/^(?:原作进程|条件|触发|事件|前置)\s*[·:：]\s*/u,'')
    .replace(/^(?:在|于|当|自)?[「『“"'《]?/u,'')
    .replace(/[」』”"'》]?(?:事件|剧情|战役|章节)?(?:发生|结束|完成|触发)?(?:之?后|以后|起|之后发生|后)$/u,'')
    .trim();
}

function formatRelationHintText(r:Item,peopleNames:[string,string]):string{
  const parts:string[]=[r.text.trim()];
  if(r.views?.length){
    for(const v of r.views){
      const vn=normalizeName(v.who);
      const other=vn===normalizeName(peopleNames[0])?peopleNames[1]:vn===normalizeName(peopleNames[1])?peopleNames[0]:'';
      const chunks:string[]=[];
      if(v.sees?.trim())chunks.push(v.sees.trim());
      if(v.address?.length)chunks.push('称呼：'+v.address.map(a=>a.term).join('、'));
      if(chunks.length)parts.push(`${v.who}${other?'→'+other:''}：${chunks.join('；')}`);
    }
  }
  if(r.together?.trim())parts.push(`相处：${r.together.trim()}`);
  return parts.filter(Boolean).join('\n').slice(0,800);
}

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
export function atlasDraft(
  title:string,
  units:Unit[],
  cache:Cache,
  brief:{u:Unit;m:Mark}[]=[],
  origin?:number,
  base?:Draft,
  aliasConfig?:AliasMergeConfig,
){
  const d=base?structuredClone(base):emptyWorld(),w=d.world;
  const sourceAuto=computeSourceAutoAliases(units,cache,aliasConfig);
  const normalizedAliases=sourceAuto.effectiveConfig;
  const aliasKind=(k:PackEntity['kind']):AliasEntityKind|null=>k==='person'||k==='organization'||k==='place'?k:null;
  const canonicalNameFor=(kind:PackEntity['kind'],rawName:string)=>{
    const trimmed=String(rawName||'').trim();
    const ak=aliasKind(kind);
    return ak?resolveCanonicalName(normalizedAliases,ak,trimmed):trimmed;
  };
  const resolvePersonId=(rawName:string)=>packedEntityId('person',canonicalNameFor('person',rawName));
  const hintAliasKeys=(names:string[])=>{
    const extra:string[]=[];
    for(const raw of names){
      const canon=canonicalNameFor('person',raw);
      if(canon&&canon!==raw)extra.push(canon);
      for(const a of aliasesForCanonical(normalizedAliases,'person',canon))extra.push(a);
    }
    return extra;
  };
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
  const sandbox=w.sandbox??(w.sandbox={hints:[]});w.relations??=[];d.checks??={};
  const existing=included(base);
  const entities=new Map<string,PackEntity>(),pairs=new Map<string,NonNullable<CanonPack['relations']>[number]>();
  const pendingAliases=new Map<string,Set<string>>();
  const aliasMergedPairs=new Set<string>();
  for(const ent of w.entities)entities.set(ent.id,ent);
  for(const pair of w.relations)pairs.set([...pair.people].sort().join('/'),pair);
  function entity(kind:PackEntity['kind'],rawName:string,refs:string[],text=''){
    const rawTrim=String(rawName||'').trim();
    const name=canonicalNameFor(kind,rawTrim)||rawTrim;
    const key=packedEntityId(kind,name);
    let ent=entities.get(key);
    if(!ent){
      ent={id:key,kind,name,aliases:[],static_description:text||name,source_refs:refs};
      entities.set(key,ent);w.entities.push(ent);
    }else{
      if(text)ent.static_description=ent.static_description===ent.name?text:join(ent.static_description,text);
      ent.source_refs=union(ent.source_refs,refs);
    }
    if(rawTrim&&normalizeName(rawTrim)!==normalizeName(name)){
      let set=pendingAliases.get(key);
      if(!set){set=new Set();pendingAliases.set(key,set);}
      set.add(rawTrim);
    }
    return key;
  }
  const seen=new Map<string,{source_refs:string[]}>();
  const sourceIds=new Set(w.sources.map(s=>s.id));
  const eventsById=new Map<string,DraftEvent>();
  const eventsByUnitHash=new Map<string,DraftEvent[]>();
  const recordUnitEvent=(hash:string,ev:DraftEvent)=>{
    const arr=eventsByUnitHash.get(hash)||[];
    if(!arr.some(x=>x.id===ev.id))arr.push(ev);
    eventsByUnitHash.set(hash,arr);
  };
  for(const e of w.events){seen.set(e.id,e);eventsById.set(e.id,e);}
  const pendingRelations:{u:Unit;r:Item;refs:string[]}[]=[];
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
          condition:r.condition,keys:[],knowers:kind==='secret'?union([],r.people.map(n=>canonicalNameFor('person',n)).filter(Boolean)).slice(0,24):[],source_refs:[...refs,gateId]};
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
        pendingRelations.push({u,r,refs});
        continue;
      }
      const key=id(kind,r.name,r.text,r.people,r.keys,r.place,r.condition,r.day,r.time,r.result);
      const prior=seen.get(key);
      if(prior){
        prior.source_refs=union(prior.source_refs,refs);
        if(kind==='history'&&eventsById.has(key))recordUnitEvent(u.hash,eventsById.get(key)!);
        continue;
      }
      if(kind==='history'){
        const e=blankScene(refs[0]);
        e.id=key;e.title=r.name;e.summary={course:r.text,result:r.result||r.text};
        e.source_refs=refs;e.entity_ids=union([],r.people.map(n=>entity('person',n,refs)));
        e.location_ids=r.place?union([],[entity('place',r.place,refs)]):[];
        const p:Passage={id:u.hash,hash:u.hash,source:refs[0],chapter:u.refs[0].title,offset:0,body:u.body,creative:false,status:'done'};
        const stamp=marks(r.quote).find(m=>m.axis==='date'&&m.lo===m.hi);
        const day=r.day??(origin!==undefined&&stamp?stamp.lo-origin:null);
        const {when,check}=fillTime({...r,day},p,w.calendar.origin_label,w.events.at(-1)?.when);
        e.when=when;d.checks[e.id]=check;
        w.events.push(e);seen.set(key,e);eventsById.set(e.id,e);recordUnitEvent(u.hash,e);
      }else{
        const hintKeys=union(r.keys,hintAliasKeys(r.people)).filter(Boolean).map(k=>k.slice(0,120)).slice(0,24);
        const hintKnowers=kind==='secret'?union([],r.people.map(n=>canonicalNameFor('person',n)).filter(Boolean)).slice(0,24):[];
        const hint={kind,title:r.name,text:r.text,keys:hintKeys,condition:r.condition,knowers:hintKnowers,source_refs:refs};
        w.sandbox.hints.push(hint);seen.set(key,hint);
      }
    }
  }
  // Pass 2: assemble relations with strict 3-way routing (A: initial, B: unambiguous dual-person event, C: sandbox hint)
  const isAfter=(r:Item)=>r.relationTiming==='after_event'||Boolean(r.condition.trim()||r.trigger?.trim());
  const initialRels=pendingRelations.filter(x=>!isAfter(x.r));
  const afterRels=pendingRelations.filter(x=>isAfter(x.r));

  const pushHintBranchC=(r:Item,people:[string,string],peopleNames:[string,string],refs:string[])=>{
    const condition=(r.condition.trim()||r.trigger?.trim()||'后续剧情触发关系变化').slice(0,240);
    const title=(r.name.trim()||`${peopleNames[0]}与${peopleNames[1]}的关系变化`).slice(0,120);
    const text=formatRelationHintText(r,peopleNames)||title;
    const keys=union(r.keys,[...peopleNames,...hintAliasKeys(peopleNames)]).filter(Boolean).map(k=>k.slice(0,120)).slice(0,24);
    const hintKey=id('rel_hint',people,condition,text);
    const priorHint=seen.get(hintKey);
    if(priorHint){priorHint.source_refs=union(priorHint.source_refs,refs);return;}
    const hint={kind:'quest' as const,title,text,condition,keys,knowers:[],source_refs:refs};
    sandbox.hints.push(hint);seen.set(hintKey,hint);
  };

  // Branch A: initial relations (from_event: null)
  for(const {r,refs} of initialRels){
    const rawAliased=r.people.some(n=>normalizeName(canonicalNameFor('person',n))!==normalizeName(n));
    const mapped=r.people.map(n=>entity('person',n,refs));
    if(mapped.length!==2||mapped[0]===mapped[1])continue;
    const people=mapped as [string,string];
    const peopleNames:[string,string]=[entities.get(people[0])!.name,entities.get(people[1])!.name];
    const pairKeySorted=[...people].sort().join('/');
    if(rawAliased)aliasMergedPairs.add(pairKeySorted);
    const rel=pairs.get(pairKeySorted);
    if(rel){
      rel.source_refs=union(rel.source_refs,refs);
      if(rel.stages[0].from_event===null){
        const st0=rel.stages[0];
        st0.bond=join(st0.bond,r.text);
        st0.views=mergeStageViews(st0.views,r.views,rel.people,[entities.get(rel.people[0])!.name,entities.get(rel.people[1])!.name],resolvePersonId);
        if(r.together?.trim())st0.together=st0.together?mergeCompact(st0.together,r.together.trim(),240):r.together.trim();
      }else if(rel.stages.length<6){
        const st0:RelationStage={
          from_event:null,bond:r.text,
          views:mergeStageViews([],r.views,rel.people,[entities.get(rel.people[0])!.name,entities.get(rel.people[1])!.name],resolvePersonId),
          ...(r.together?.trim()?{together:r.together.trim()}:{}),
        };
        if(!rel.stages[0].why?.trim())rel.stages[0].why=rel.stages[0].bond;
        rel.stages.unshift(st0);
      }else{
        pushHintBranchC(r,people,peopleNames,refs);
      }
    }else{
      const stage:RelationStage={
        from_event:null,
        bond:r.text,
        views:mergeStageViews([],r.views,people,peopleNames,resolvePersonId),
        ...(r.together?.trim()?{together:r.together.trim()}:{}),
      };
      const pair:PackRelation={people,source_refs:refs,stages:[stage]};
      pairs.set(pairKeySorted,pair);w.relations.push(pair);
    }
  }

  // Branch B vs Branch C: strict unambiguous match to an event already containing both people; never mutate ev.entity_ids!
  const matchUniqueDualEvent=(u:Unit,r:Item,people:[string,string]):DraftEvent|null=>{
    const hasBoth=(ev:DraftEvent)=>ev.entity_ids.includes(people[0])&&ev.entity_ids.includes(people[1]);
    const rawCues=[r.condition,r.trigger||''].map(s=>s.trim()).filter(Boolean);
    const cues=[...new Set(rawCues.flatMap(s=>[normalizeName(s),normalizeName(stripEventCue(s))]).filter(Boolean))];
    const matchInPool=(pool:DraftEvent[],allowSingleFallback:boolean):DraftEvent|'ambiguous'|null=>{
      if(!pool.length)return null;
      if(!cues.length)return allowSingleFallback&&pool.length===1?pool[0]:null;
      const exact=pool.filter(ev=>cues.includes(normalizeName(ev.title)));
      if(exact.length===1)return exact[0];
      if(exact.length>1)return 'ambiguous';
      const partial=pool.filter(ev=>{
        const nt=normalizeName(ev.title);
        return nt.length>=2&&cues.some(c=>c.length>=2&&(c.includes(nt)||nt.includes(c)));
      });
      if(partial.length===1)return partial[0];
      if(partial.length>1)return 'ambiguous';
      return null;
    };
    const sameUnit=(eventsByUnitHash.get(u.hash)||[]).filter(hasBoth);
    const unitHit=matchInPool(sameUnit,true);
    if(unitHit==='ambiguous')return null;
    if(unitHit)return unitHit;
    if(!cues.length)return null;
    const allDual=w.events.filter(hasBoth);
    const packHit=matchInPool(allDual,false);
    return packHit==='ambiguous'?null:packHit;
  };

  for(const {u,r,refs} of afterRels){
    const rawAliased=r.people.some(n=>normalizeName(canonicalNameFor('person',n))!==normalizeName(n));
    const mapped=r.people.map(n=>entity('person',n,refs));
    if(mapped.length!==2||mapped[0]===mapped[1])continue;
    const people=mapped as [string,string];
    const peopleNames:[string,string]=[entities.get(people[0])!.name,entities.get(people[1])!.name];
    const matchedEv=matchUniqueDualEvent(u,r,people);
    if(!matchedEv){
      pushHintBranchC(r,people,peopleNames,refs);
      continue;
    }
    const pairKeySorted=[...people].sort().join('/');
    if(rawAliased)aliasMergedPairs.add(pairKeySorted);
    const rel=pairs.get(pairKeySorted);
    if(rel){
      const relNames:[string,string]=[entities.get(rel.people[0])!.name,entities.get(rel.people[1])!.name];
      const why=(r.condition.trim()||r.trigger?.trim()||`${matchedEv.title}后关系变化`).slice(0,240);
      const existingStage=rel.stages.find(s=>s.from_event===matchedEv.id);
      if(existingStage){
        // Two merged aliases reported the same transition event: combine their evidence in place.
        rel.source_refs=union(rel.source_refs,refs);
        existingStage.bond=join(existingStage.bond,r.text);
        if(why)existingStage.why=existingStage.why?mergeCompact(existingStage.why,why,240):why;
        existingStage.views=mergeStageViews(existingStage.views,r.views,rel.people,relNames,resolvePersonId);
        if(r.together?.trim())existingStage.together=existingStage.together?mergeCompact(existingStage.together,r.together.trim(),240):r.together.trim();
        continue;
      }
      const newLo=eventLo(matchedEv);
      let lastLo=-Infinity;
      for(const s of rel.stages){
        const sev=s.from_event?eventsById.get(s.from_event):undefined;
        const lo=sev?eventLo(sev):null;
        if(lo!==null&&lo>lastLo)lastLo=lo;
      }
      const inverted=newLo!==null&&lastLo!==-Infinity&&newLo<lastLo;
      if(rel.stages.length>=6||(inverted&&!aliasMergedPairs.has(pairKeySorted))){
        pushHintBranchC(r,people,peopleNames,refs);
        continue;
      }
      const newStage:RelationStage={
        from_event:matchedEv.id,
        why,
        bond:r.text,
        views:mergeStageViews([],r.views,rel.people,relNames,resolvePersonId),
        ...(r.together?.trim()?{together:r.together.trim()}:{}),
      };
      // For alias-merged pairs arriving from separate entries, insert in chronological order (keeping from_event: null at 0).
      let insertAt=rel.stages.length;
      if(newLo!==null&&inverted){
        for(let idx=0;idx<rel.stages.length;idx++){
          const s=rel.stages[idx];
          if(s.from_event===null)continue;
          const sev=eventsById.get(s.from_event);
          const lo=sev?eventLo(sev):null;
          if(lo!==null&&newLo<lo){insertAt=idx;break;}
        }
      }
      rel.source_refs=union(rel.source_refs,refs);
      rel.stages.splice(insertAt,0,newStage);
    }else{
      const why=(r.condition.trim()||r.trigger?.trim()||`${matchedEv.title}后建立关系`).slice(0,240);
      const stage:RelationStage={
        from_event:matchedEv.id,
        why,
        bond:r.text,
        views:mergeStageViews([],r.views,people,peopleNames,resolvePersonId),
        ...(r.together?.trim()?{together:r.together.trim()}:{}),
      };
      const pair:PackRelation={people,source_refs:refs,stages:[stage]};
      pairs.set(pairKeySorted,pair);w.relations.push(pair);
    }
  }
  // Attach deduplicated, collision-free, non-generic aliases onto canonical entities.
  {
    const primaryNames=new Set(w.entities.map(e=>normalizeName(e.name)).filter(Boolean));
    const perEntityRaw=new Map<string,string[]>();
    const claimOwners=new Map<string,Set<string>>();
    for(const ent of w.entities){
      const ak=aliasKind(ent.kind);
      const configured=ak?aliasesForCanonical(normalizedAliases,ak,ent.name):[];
      const extraFromSource=ak?sourceAuto.entityExtraAliases.get(`${ak}|${normalizeName(ent.name)}`)||[]:[];
      const raw=[...ent.aliases,...(pendingAliases.get(ent.id)||[]),...configured,...extraFromSource];
      const selfNorm=normalizeName(ent.name);
      const seenNorm=new Set<string>();
      const cleaned:string[]=[];
      for(const a of raw){
        const trimmed=String(a||'').trim();
        const nk=normalizeName(trimmed);
        if(!trimmed||!nk||nk===selfNorm||seenNorm.has(nk))continue;
        if(isUnsafePackAlias(trimmed)||primaryNames.has(nk))continue;
        seenNorm.add(nk);
        cleaned.push(trimmed);
        let owners=claimOwners.get(nk);
        if(!owners){owners=new Set();claimOwners.set(nk,owners);}
        owners.add(ent.id);
      }
      perEntityRaw.set(ent.id,cleaned);
    }
    for(const ent of w.entities){
      const list=perEntityRaw.get(ent.id)||[];
      ent.aliases=list.filter(a=>(claimOwners.get(normalizeName(a))?.size||0)===1);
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
