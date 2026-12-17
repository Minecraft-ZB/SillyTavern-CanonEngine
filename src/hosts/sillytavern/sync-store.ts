import {sha256} from '../../core';
import {ctx} from './st';
import {account,localRecord} from './world-files';
import {clean} from './monitor-model';

export type Parts=Record<string,any>;
export type Manifest={jobs?:boolean;bulkMarks?:boolean;backgroundBusy?:boolean;rev:string;busy:boolean;seconds:number;pending:string[];fences?:Record<string,string>;
  progress:{stage?:string;total?:number;done?:number};parts:{name:string;digest:string;bytes:number}[]};
type Row={name:string;value:any};
const cardId=/^[a-f0-9]{64}$/;
const digest=(v:unknown)=>sha256(JSON.stringify(v));
const size=(v:unknown)=>new TextEncoder().encode(JSON.stringify(v)).length;
export const stale='另一台设备已更新进度，请重新打开解析中心同步。没有覆盖任何版本。';
export const offline='无法核对数据库进度。已停止派发，请检查酒馆连接后重新同步。';
const messages:Record<string,string>={stale,busy:'另一台设备正在解析这张卡，请等待任务结束。',expired:'本机的任务锁已失效，停止派发。请重新同步。',uncertain:'有上次未收到回执的请求，请先核实。',credential:'设置中可能有密钥，已停止上传。请移除后再试。',size:'单个同步项目过大，已保留本机数据。',invalid:'数据库未接受这一项，原件仍在本机。'};
function check(owner:string){
  if(!owner||owner!==account())throw Error('账户已切换，请重新打开。');
}
export async function remote(owner:string,space:string,body:Parts){
  check(owner);
  let response:Response,data;
  try{
    response=await fetch('/api/plugins/canon-memory/sync',{method:'POST',headers:ctx().getRequestHeaders(),credentials:'same-origin',
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(body.marks?45000:12000),body:JSON.stringify({space,...body})});
    data=JSON.parse(await response.text());
  }catch{throw Error(offline);}
  check(owner);
  if(!response.ok||data?.version!==1)throw Error(messages[data?.error]||offline);
  return data;
}
export function prefix(owner:string){return 'canon-panel.v1.'+owner+'.';}
function panelKey(owner:string,name:string){
  return prefix(owner)+name;
}
async function keys(owner:string):Promise<string[]>{
  check(owner);
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('canon-world-studio-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('drafts');
    req.onerror=()=>reject(Error('无法检查本机资料。'));
    req.onsuccess=()=>{
      const db=req.result;
      const list=db.transaction('drafts').objectStore('drafts').getAllKeys();
      list.onsuccess=()=>resolve(list.result.filter((x):x is string=>typeof x==='string'));
      list.onerror=()=>reject(Error('无法列出本机资料。'));db.close();
    };
  });
}
export async function localCards(owner:string){
  const cards=new Set<string>();
  for(const k of await keys(owner)){
    const suffix=k.split('atlas-v1:'+owner+':')[1];
    if(cardId.test(suffix))cards.add(suffix);
  }
  return [...cards];
}
const panelPattern=/^(graph|monitor|atlas\.global|atlas\.card\.[a-f0-9]{64}|studio\.(unbound|[a-f0-9]{64})|(recall|workshop)\.[a-f0-9]{64})$/;
const dateKey=(owner:string)=>'dates:'+owner+':';
const groups=['cache','scout','failed','doubt','focus','channels'];
function groupKey(owner:string,space:string,k:string){
  return ['','scout-v1:','atlas-failed:','sync-doubt:','periods:','atlas-channels:'][groups.indexOf(k)]+'atlas-v1:'+owner+':'+space;
}
export const legacyFailure=(cached:unknown)=>cached?'上次终审失败，已保留提取结果。':'上次提取失败，可以单独重试。';
export async function collect(owner:string,space:string,workshop:string):Promise<Parts>{
  check(owner);
  const data:Parts={};
  if(space==='user'){
    const names=Object.keys(localStorage).filter(k=>k.startsWith(prefix(owner))).map(k=>k.slice(prefix(owner).length)).filter(k=>panelPattern.test(k));
    // Legacy workshop choices do not include an owner. Only the verified checkpoint can claim one.
    if(cardId.test(workshop)&&!names.includes('workshop.'+workshop))names.push('workshop.'+workshop);
    for(const k of names){
      const raw=localStorage.getItem(panelKey(owner,k))??(k==='workshop.'+workshop?localStorage.getItem('canon-workshop.model.'+workshop):null);
      if(raw!==null)data[k]=JSON.parse(raw);
    }
    for(const k of await keys(owner))if(k.startsWith(dateKey(owner))&&cardId.test(k.slice(-64))){
      data['dates.'+k.slice(-64)]=await localRecord(owner,k,'read');
    }
  }else for(const k of groups){
    const value=await localRecord<any>(owner,groupKey(owner,space,k),'read');
    if(!value)continue;
    if(k==='channels'||k==='focus')data[k]=value;
    else if(k==='failed'){
      const errors=await localRecord<Parts>(owner,'sync-errors:'+groupKey(owner,space,'cache'),'read');
      // Use the same legacy placeholder as the UI. Persisting an unrelated group
      // must not turn every old failure into a newly edited record.
      for(const id of value)data['failed.'+id]=errors?.[id]||legacyFailure(data['cache.'+id]);
    }
    else for(const [id,obj] of Object.entries(value))data[k+'.'+id]=obj;
  }
  return data;
}
async function apply(owner:string,space:string,data:Parts,names:string[]){
  check(owner);
  if(space==='user'){
    for(const k of names){
      check(owner);
      if(k.startsWith('dates.'))await localRecord(owner,dateKey(owner)+k.slice(6),'write',data[k]);
      else if(data[k]!==undefined)localStorage.setItem(panelKey(owner,k),JSON.stringify(data[k]));
    }
    return;
  }
  for(const k of groups){
    if(!names.some(n=>n===k||n.startsWith(k+'.')))continue;
    let value=data[k];
    if(k!=='focus'&&k!=='channels'){
      const items=Object.entries(data).filter(([name])=>name.startsWith(k+'.')).map(([name,v])=>[name.slice(k.length+1),v]);
      if(k==='failed')await localRecord(owner,'sync-errors:'+groupKey(owner,space,'cache'),'write',Object.fromEntries(items));
      value=k==='failed'?items.map(([id])=>id):Object.fromEntries(items);
    }
    await localRecord(owner,groupKey(owner,space,k),value===undefined?'delete':'write',value);
  }
}

const cap=3500000;
function batches<T>(items:T[],measure:(item:T)=>number){
  const result:T[][]=[];let current:T[]=[],bytes=0;
  for(const item of items){
    const n=measure(item);
    if(current.length&&(current.length>=400||bytes+n>cap)){result.push(current);current=[];bytes=0;}
    current.push(item);bytes+=n;
  }
  if(current.length)result.push(current);
  return result;
}
export class Mirror {
  rev='';
  base:Record<string,string>={};
  pending:Row[]=[];
  conflicts:string[]=[];
  unsafe:string[]=[];
  manifest!:Manifest;
  private data:Parts={};
  restored=0;
  private baseline:string;
  constructor(readonly owner:string,readonly space:string,readonly workshop=''){
    this.baseline='sync-v1:'+owner+':'+space;
  }
  call(action:string,extra:Parts={}){
    return remote(this.owner,this.space,{action,rev:this.rev,...extra});
  }
  async inspect(){
    const {owner,space}=this;
    const [head,base,local]=await Promise.all([this.call('list'),localRecord<Record<string,string>>(owner,this.baseline,'read'),collect(owner,space,this.workshop)]);
    this.base={...base};this.manifest=head;this.rev=head.rev;this.data=local;
    // Worker-only results are loaded on demand. Never treat them as editable local fragments.
    const server=new Map(this.manifest.parts.filter(p=>!p.name.startsWith('line.')).map(p=>[p.name,p]));
    const pull:string[]=[],restore:string[]=[];
    this.pending=[];this.conflicts=[];this.unsafe=[];
    for(const name of new Set([...Object.keys(local),...server.keys()])){
      const row=server.get(name),v=local[name],before=this.base[name],here=v===undefined?undefined:digest(v);
      if(row&&row.digest===here){this.base[name]=here!;continue;}
      if(v!==undefined&&(space==='user'&&!name.startsWith('dates.')||name==='channels')&&/\[redacted\]|\[凭据已隐藏\]/i.test(clean(JSON.stringify(v)))){
        this.unsafe.push(name);continue;
      }
      if(row&&(here===undefined||before===here)){pull.push(name);continue;}
      if(row?before!==row.digest:!!before&&before!==here){this.conflicts.push(name);continue;}
      if(!row&&before&&before===here){
        // Remote deletion of a previously synced part. Preserve the old local value before applying.
        if(space!=='user'){delete local[name];delete this.base[name];restore.push(name);}
        continue;
      }
      if(v!==undefined)this.pending.push({name,value:v});
    }
    for(const batch of batches(pull,k=>server.get(k)!.bytes)){
      const {parts}=await this.call('get',{names:batch});
      if(parts.length!==batch.length)throw Error(stale);
      for(const {name,body} of parts){
        const v=JSON.parse(body),hash=digest(v);
        if(server.get(name)?.digest!==hash)throw Error(stale);
        local[name]=v;this.base[name]=hash;restore.push(name);
      }
    }
    this.restored=restore.length;
    if(restore.length){
      // Do not overwrite changes made during the network round-trip.
      const current=await collect(owner,space,this.workshop);
      for(const k of restore)if(current[k]!==undefined&&digest(current[k])!==base?.[k]&&digest(current[k])!==this.base[k])throw Error(stale);
      if(space!=='user'){
        const changed=new Set(restore);
        for(const k of new Set([...Object.keys(current),...Object.keys(local)])){
          if(!changed.has(k)&&JSON.stringify(current[k])!==JSON.stringify(local[k]))throw Error(stale);
        }
      }
      await this.backup(current);
      await apply(owner,space,local,restore);
    }
    if(restore.length||Object.keys(this.base).length)await this.remember();
    return this;
  }
  async choose(name:string,local:boolean){
    if(!this.conflicts.includes(name)||this.manifest.busy)throw Error(stale);
    const current=await collect(this.owner,this.space,this.workshop);
    const ours=current[name];
    if(!ours||digest(ours)!==digest(this.data[name]))throw Error(stale);
    const row=this.manifest.parts.find(x=>x.name===name);
    const other=row?(await this.call('get',{names:[name]})).parts[0]:undefined;
    const theirs=other?JSON.parse(other.body):undefined;
    if(row&&(!theirs||row.digest!==digest(theirs)))throw Error(stale);
    // Both sides remain available on the resolving device even after explicit resolution.
    await localRecord(this.owner,'conflict:'+this.baseline+':'+this.rev+':'+name,'write',{ours,theirs});
    if(local)await this.patch([{name,value:ours}]);
    else{
      if((await this.call('status')).rev!==this.rev)throw Error(stale);
      if(theirs===undefined){delete current[name];delete this.base[name];}
      else{current[name]=theirs;this.base[name]=row!.digest;}
      await apply(this.owner,this.space,current,[name]);await this.remember();
    }
  }
  private async backup(data:Parts){
    if(!Object.keys(data).length)return;
    const key='original:'+this.baseline;
    if(!await localRecord(this.owner,key,'read'))await localRecord(this.owner,key,'write',data);
  }
  private async remember(){await localRecord(this.owner,this.baseline,'write',this.base);}
  async migrate(){
    if(!this.pending.length)return;
    const current=await collect(this.owner,this.space,this.workshop);
    for(const r of this.pending)if(current[r.name]===undefined||digest(current[r.name])!==digest(r.value))throw Error(stale);
    await this.backup(this.data);
    await this.patch(this.pending);this.pending=[];
  }
  // Approval, soft deletion and restore do not alter the underlying evidence.
  // Avoid re-uploading hundreds of texts or committing half of a selection.
  // Any other edit goes through the existing full-row sync protocol.
  private async mark(rows:Row[]){
    if(!this.manifest?.bulkMarks||rows.length<2)return false;
    const marks:{edit:string;name:string;digest:string}[]=[],values:Parts={};
    for(const {name,value} of rows){
      const old=this.data[name];
      if(name.startsWith('failed.')&&(old??null)===value)continue;
      if(!name.startsWith('cache.')||!old||!value||!this.base[name])return false;
      const next={...old};
      let edit;
      if(old.deleted&&old.omitted&&!value.omitted&&!value.deleted){
        delete next.deleted;delete next.omitted;edit='restore';
      }else if(!old.omitted&&value.deleted&&value.omitted){
        next.deleted=true;next.omitted=true;edit='delete';
      }else if(old.reviewed&&!old.omitted&&!old.approved&&value.approved){
        next.approved=true;edit='approve';
        if(value.bulkApproved===true){next.bulkApproved=true;edit='bulkApprove';}
      }else return false;
      if(JSON.stringify(next)!==JSON.stringify(value))return false;
      marks.push({name,edit,digest:digest(value)});values[name]=next;
    }
    if(!marks.length||marks.length>24000)return false;
    const result=await this.call('patch',{changes:[],marks});
    if(marks.some(r=>result.digests?.[r.name]!==r.digest))throw Error(stale);
    this.rev=result.rev;
    for(const r of marks){this.base[r.name]=r.digest;this.data[r.name]=values[r.name];}
    await this.remember();
    return true;
  }
  async patch(rows:Row[],token?:string,settled:string[]=[],progress?:Parts){
    if(!token&&!settled.length&&await this.mark(rows))return;
    const chunks=batches(rows,r=>size(r));
    for(const chunk of chunks){
      const names=new Set(chunk.map(r=>r.name));
      const finished=settled.filter(k=>{
        const [kind,id]=k.split(':');
        const valid=(kind==='scout'?'scout.':'cache.')+id;
        const failed=(kind==='scout'?'doubt.':'failed.')+id;
        return names.has(valid)||!rows.some(r=>r.name===valid)&&names.has(failed);
      });
      const result=await this.call('patch',{changes:chunk,token,settled:finished,progress});
      this.rev=result.rev;
      for(const r of chunk){
        if(r.value===null){delete this.base[r.name];delete this.data[r.name];}
        else{
          const hash=digest(r.value);
          if(result.digests?.[r.name]!==hash)throw Error('同步校验未通过，保留本机原件。');
          this.base[r.name]=hash;
          if(r.name.startsWith('cache.')||r.name.startsWith('failed.'))this.data[r.name]=structuredClone(r.value);
        }
      }
      await this.remember();
    }
  }
  get blocked(){return !!(this.pending.length||this.conflicts.length||this.unsafe.length);}
  summary(){
    const count=(prefix:string)=>this.pending.filter(r=>r.name.startsWith(prefix)).length;
    return this.space==='user'?'设置 '+(this.pending.length-count('dates.'))+' 份 · 时间标记 '+count('dates.')+' 份':
      '提取 '+count('cache.')+' 段（已终审 '+this.pending.filter(r=>r.name.startsWith('cache.')&&r.value.reviewed).length+'，已确认 '+this.pending.filter(r=>r.name.startsWith('cache.')&&r.value.approved).length+'） · 粗读 '+count('scout.')+' 段 · 失败 '+(count('failed.')+count('doubt.'))+' 段 · 范围及旧预设 '+(count('focus')+count('channels'))+' 份';
  }
}
