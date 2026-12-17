import {createHash} from 'node:crypto';
import {lanes} from '../../src/hosts/sillytavern/atlas-source.ts';
import {AtlasRun} from '../../src/hosts/sillytavern/atlas-run.ts';
import {needsCheck} from '../../src/hosts/sillytavern/atlas-pipeline.ts';
import {redactDiagnostic} from '../../src/core/runtime/diagnostics.ts';

export const hex=/^[a-f0-9]{64}$/;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function need(ok,code='invalid'){
  if(!ok)throw Object.assign(Error(code),{publicCode:code,status:code==='invalid'?400:409});
}
function text(s,n){
  need(typeof s==='string'&&s.length<=n&&!s.includes('\0'));return s;
}
const safe=(v,n)=>{
  const s=text(v,n);
  need(!redactDiagnostic(s).includes('[redacted]')&&!/\[凭据已隐藏\]/.test(s),'credential');
  return s;
};
function integer(v,min=1){need(Number.isSafeInteger(v)&&v>=min);return v;}
function unit(u){
  const {hash,body,keys,refs,lane,gate}=u;
  need(hex.test(hash)&&lanes.includes(lane)&&Array.isArray(keys)&&Array.isArray(refs)&&refs.length);
  text(body,64000);keys.forEach(k=>text(k,8192));
  const title=refs[0].title;
  need(hash===digest(gate?[title,keys,body,gate]:[title,keys,body]));
  return {hash,body,keys,lane,...(gate?{gate}:{}),refs:refs.map(r=>({
    book:text(r.book,2048),uid:text(String(r.uid),1024),title:text(r.title,8192),part:integer(r.part)
  }))};
}
function candidate(row){
  const u=unit(row.unit);
  need(Array.isArray(row.anchors)&&row.anchors.length<=3);
  const anchors=row.anchors.map(a=>{
    need(hex.test(a.hash));
    return {unit:{hash:a.hash,refs:[{title:text(a.title,8192)}]},mark:{label:text(a.when,4096),line:text(a.line,8192)}};
  });
  const stamp=digest([u.hash,...anchors.map(a=>[a.unit.hash,{title:a.unit.refs[0].title,when:a.mark.label,text:a.mark.line}])]);
  need(row.stamp===stamp);
  return {unit:u,anchors,stamp};
}
function settings(s,scout,line){
  const {counts,channels,policy}=s;
  const ch={};
  for(const k of scout?['scout']:line?['review']:['review','extract']){
    const v=channels[k];
    need(['default','auto','off','low','high','max'].includes(v.effort)&&v.isolated===true,'model');
    ch[k]={prefix:safe(v.prefix,1000000),tools:v.tools===true,effort:v.effort};
  }
  const result={counts:{extract:integer(counts.extract),review:integer(counts.review),scout:integer(counts.scout)},
    policy:{calls:policy.calls,rpm:policy.rpm,usd:policy.usd,retries:policy.retries,split:policy.split===true,timeout:policy.timeout},
    merge:scout?1:integer(s.merge),reviewChars:scout?1:integer(s.reviewChars),channels:ch,
    fill:s.fill===true,refresh:!scout&&!line&&s.refresh===true,failedOnly:s.failedOnly===true,output:integer(s.output,0),audit:integer(s.audit,0)};
  if(result.failedOnly)need(result.refresh);
  if(s.repairEvidence===true){
    need(result.refresh);
    result.repairEvidence=true;
    result.fill=false;
    result.merge=1;
  }
  if(s.enrich!==undefined)need(typeof s.enrich==='boolean');
  if(s.enrich===true){
    need(!scout&&!line&&!result.repairEvidence);
    result.enrich=true;
    result.refresh=true;
    result.fill=false;
    result.merge=1;
  }
  new AtlasRun(result.policy,new AbortController().signal,result.counts);
  return result;
}
export function normalizePlan(body){
  try{
    need(Buffer.byteLength(JSON.stringify(body))<=64*1024*1024,'size');
    const scout=body.kind==='scout';
    const line=body.kind==='line';
    need(scout||line||body.kind==='read');
    const plan={title:safe(body.title,400),kind:body.kind,settings:settings(body.settings,scout,line),routes:{},peers:[]};
    if(line){
      const o=body.origin;
      need(o===null||Number.isSafeInteger(o?.y)&&Number.isSafeInteger(o.m)&&Number.isSafeInteger(o.d)&&o.m>=1&&o.m<=12&&o.d>=1&&o.d<=31);
      need(hex.test(body.key)&&typeof body.key==='string');
      plan.key=body.key;plan.origin=o&&{y:o.y,m:o.m,d:o.d};
      plan.settings.line=true;
      plan.settings.policy.retries=Math.min(1,plan.settings.policy.retries);
      plan.settings.policy.split=false;
    }
    const ids=new Set();
    need(Array.isArray(body.batches)&&body.batches.length);
    plan.batches=body.batches.map(batch=>{
      need(Array.isArray(batch)&&batch.length&&batch.length<=256);
      if(plan.settings.refresh)need(batch.length===1);
      const rows=batch.map(scout?candidate:unit);
      for(const row of rows){
        const u=scout?row.unit:row;
        need(!ids.has(u.hash)&&ids.size<24000);
        ids.add(u.hash);
        if(line)need(!u.gate);else if(!scout)need(u.lane===rows[0].lane);
      }
      return rows;
    });
    if(!line&&!scout)plan.peers=body.peers.map(({hash,gate})=>{
      need(hex.test(hash));return {hash,...(gate?{gate}:{})};
    });
    for(const [k,r] of Object.entries(body.routes)){
      if(line)need(k==='review');
      need((scout?k==='scout':k==='review'||lanes.includes(k))&&hex.test(r.fingerprint)&&/^(story|flash|profile:[^\s]{1,256})$/.test(r.id));
      plan.routes[k]={id:safe(r.id,270),model:safe(r.model,512),source:safe(r.source,40),fingerprint:r.fingerprint};
    }
    need(Object.hasOwn(plan.routes,scout?'scout':'review'));
    return plan;
  }catch(e){need(false,e.publicCode||'invalid');}
}
export const unitsOf=plan=>plan.batches.flat().map(row=>plan.kind==='scout'?row.unit:row);
export function validateRemaining(plan,cache,notes,finished={}){
  let extracted=0;
  for(const u of unitsOf(plan)){
    if(finished[u.hash])continue;
    const prior=cache[u.hash];
    if(plan.kind==='read'){
      need(!prior?.reviewed&&!prior?.approved&&!prior?.omitted,'stale');
      if(prior)extracted++;
      if(!prior||plan.settings.fill&&needsCheck(u,prior))need(plan.routes[u.lane],'model');
    }
  }
  if(plan.kind==='scout')for(const r of plan.batches.flat()){
    if(!finished[r.unit.hash])need(notes[r.unit.hash]?.stamp!==r.stamp,'stale');
  }
  return extracted;
}
// Rebuild only the unfinished portions of each originally confirmed group.
// An extraction committed just before a pause becomes a review-only group.
export function remaining(plan,cache,finished){
  const todo=u=>!finished[u.hash];
  if(plan.kind==='scout')return plan.batches.map(b=>b.filter(r=>todo(r.unit))).filter(b=>b.length);
  return plan.batches.flatMap(group=>[true,false].map(reviewOnly=>({
    lane:group[0].lane,reviewOnly,units:group.filter(u=>todo(u)&&!!cache[u.hash]===reviewOnly)
  })).filter(b=>b.units.length));
}
