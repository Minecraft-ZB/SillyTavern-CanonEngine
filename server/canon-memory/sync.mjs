import {createHash,randomUUID} from 'node:crypto';
import {ensureSchema} from './db-config.mjs';

export function ownerOf(req){
  const h=req?.user?.profile?.handle;
  if(typeof h==='string'&&h.trim())return h.trim();
  const u=req?.user?.handle;
  return typeof u==='string'&&u.trim()?u.trim():'';
}

// Author-only data, deliberately separate from both the searchable game index
// and the confirmed world library. No client can choose the account.
export const syncDDL=`CREATE TABLE IF NOT EXISTS ce.sync_head(
  owner text NOT NULL, space text NOT NULL, rev bigint NOT NULL DEFAULT 0,
  holder text, expires timestamptz, pending jsonb NOT NULL DEFAULT '{}',
  progress jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(owner,space));
CREATE TABLE IF NOT EXISTS ce.sync_part(
  owner text NOT NULL, space text NOT NULL, name text NOT NULL, digest text NOT NULL,
  body text NOT NULL, PRIMARY KEY(owner,space,name),
  FOREIGN KEY(owner,space) REFERENCES ce.sync_head(owner,space));`;
const sha=text=>createHash('sha256').update(text).digest('hex');
const card=/^[a-f0-9]{64}$/;
const ticket=/^(extract|review|check|scout|line):[a-f0-9]{64}$/;
const userField=/^(graph|monitor|atlas\.global|atlas\.card\.[a-f0-9]{64}|studio\.(unbound|[a-f0-9]{64})|(recall|workshop|dates)\.[a-f0-9]{64})$/;
const part=/^(focus|channels|(cache|scout|failed|doubt|line)\.[a-f0-9]{64})$/;
const leaseSeconds=90;
const liveJobPhases=new Set(['running','pausing','cancelling','paused']);
const aliasKinds=new Set(['person','organization','place']);
const aliasConfigKeys=new Set(['version','merges','dismissed','identityLinks','rejectedIdentityLinks']);
const aliasMergeKeys=new Set(['kind','from','to','auto','reason']);
const aliasDismissKeys=new Set(['kind','a','b','auto','reason']);
const identityLinkModes=new Set(['same_body','linked_mind']);
const identityLinkSecrecies=new Set(['secret','restricted','public']);
const aliasIdentityLinkKeys=new Set(['a','b','mode','secrecy','knowers','note','auto']);
const aliasRejectedLinkKeys=new Set(['a','b','reason']);
const unsafeAliasText=/<\s*\/?\s*(?:script|iframe|style)\b|<%|\{\{|\[CANON_ENGINE_TASK|[\r\n\x00-\x1f]/i;
function hasCredential(raw){
  return /(?:\b(?:sk-|xai-)[a-z0-9_-]{16,}|\b(?:gsk_|ghp_)[a-z0-9_-]{16,}|\bxoxb-[a-z0-9-]{6,}|\bbearer\s+[^\s"]{10,}|"(?:api_?key|secret_id|access_token|authorization|proxy_password|password)"\s*:)/i.test(raw)||
    /(?:\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/.test(raw);
}
function requireValue(ok,code='invalid',status=400){
  if(!ok)throw Object.assign(Error(code),{publicCode:code,status});
}
function validAliasStr(v,max){
  requireValue(typeof v==='string'&&!unsafeAliasText.test(v));
  const t=v.trim();
  requireValue(t.length>0&&t.length<=max);
}
function validAliasMeta(entry){
  if(entry.auto!==undefined)requireValue(typeof entry.auto==='boolean');
  if(entry.reason!==undefined){
    requireValue(typeof entry.reason==='string'&&!unsafeAliasText.test(entry.reason));
    const t=entry.reason.trim();
    requireValue(t.length<=100);
  }
}
function validFocusAliases(aliases){
  if(aliases===undefined)return;
  requireValue(aliases&&typeof aliases==='object'&&!Array.isArray(aliases));
  requireValue(Object.keys(aliases).every(k=>aliasConfigKeys.has(k)));
  requireValue(aliases.version===1);
  requireValue(Array.isArray(aliases.merges)&&aliases.merges.length<=2000);
  requireValue(Array.isArray(aliases.dismissed)&&aliases.dismissed.length<=4000);
  for(const m of aliases.merges){
    requireValue(m&&typeof m==='object'&&!Array.isArray(m));
    requireValue(Object.keys(m).every(k=>aliasMergeKeys.has(k)));
    requireValue(aliasKinds.has(m.kind));
    validAliasStr(m.from,80);
    validAliasStr(m.to,80);
    validAliasMeta(m);
  }
  for(const d of aliases.dismissed){
    requireValue(d&&typeof d==='object'&&!Array.isArray(d));
    requireValue(Object.keys(d).every(k=>aliasDismissKeys.has(k)));
    requireValue(aliasKinds.has(d.kind));
    validAliasStr(d.a,80);
    validAliasStr(d.b,80);
    validAliasMeta(d);
  }
  if(aliases.identityLinks!==undefined){
    requireValue(Array.isArray(aliases.identityLinks)&&aliases.identityLinks.length<=1000);
    for(const l of aliases.identityLinks){
      requireValue(l&&typeof l==='object'&&!Array.isArray(l));
      requireValue(Object.keys(l).every(k=>aliasIdentityLinkKeys.has(k)));
      validAliasStr(l.a,80);
      validAliasStr(l.b,80);
      requireValue(identityLinkModes.has(l.mode));
      requireValue(identityLinkSecrecies.has(l.secrecy));
      if(l.knowers!==undefined){
        requireValue(Array.isArray(l.knowers)&&l.knowers.length<=24);
        for(const k of l.knowers)validAliasStr(k,80);
      }
      if(l.note!==undefined){
        requireValue(typeof l.note==='string'&&!unsafeAliasText.test(l.note));
        requireValue(l.note.trim().length<=100);
      }
      if(l.auto!==undefined)requireValue(typeof l.auto==='boolean');
    }
  }
  if(aliases.rejectedIdentityLinks!==undefined){
    requireValue(Array.isArray(aliases.rejectedIdentityLinks)&&aliases.rejectedIdentityLinks.length<=2000);
    for(const r of aliases.rejectedIdentityLinks){
      requireValue(r&&typeof r==='object'&&!Array.isArray(r));
      requireValue(Object.keys(r).every(k=>aliasRejectedLinkKeys.has(k)));
      validAliasStr(r.a,80);
      validAliasStr(r.b,80);
      if(r.reason!==undefined){
        requireValue(typeof r.reason==='string'&&!unsafeAliasText.test(r.reason));
        requireValue(r.reason.trim().length<=100);
      }
    }
  }
  const raw=JSON.stringify(aliases);
  requireValue(Buffer.byteLength(raw)<=512*1024,'size',413);
  requireValue(!hasCredential(raw),'credential');
}
function validRow(user,name,value){
  requireValue(typeof name==='string'&&(user?userField:part).test(name));
  if(value===null)return;
  if(/^(failed|doubt)\./.test(name)){requireValue(typeof value==='string'&&value.length<=8192);return;}
  requireValue(value&&typeof value==='object'&&!Array.isArray(value));
  if(name.startsWith('cache.'))requireValue(Array.isArray(value.items)&&Array.isArray(value.issues)&&typeof value.reviewed==='boolean');
  if(name.startsWith('scout.'))requireValue(typeof value.stamp==='string'&&Array.isArray(value.links));
  if(name==='focus'){
    requireValue(Array.isArray(value.focus?.pins)&&Array.isArray(value.focus?.ranges));
    validFocusAliases(value.aliases);
  }
  if(user&&!name.startsWith('dates.')||name==='channels'){
    // Deliberately exclude connection bodies, authorization headers and keys.
    const allowed=/^(?:model|mode|order|temporal|table|labels|light|enabled|maxCalls|connection|count|method|review|scout-model|lane[0-4]|parallel|audit|merge|reviewChars|workers|limit|round|output|reviewOutput|scoutOutput|timeout|retries|rpm|calls|usd|size|brief|limitAll|roundAll|split|isolate|fill|(?:effort|prefix|tools)-(?:extract|review|scout))$/;
    if(user)requireValue(Object.entries(value).every(([k,v])=>allowed.test(k)&&['string','boolean','number'].includes(typeof v)));
    const raw=JSON.stringify(value);
    requireValue(!hasCredential(raw),'credential');
  }
}
function progress(v){
  const {total,done,stage}=v||{};
  requireValue([total,done].every(n=>Number.isSafeInteger(n)&&n>=0)&&done<=total&&['read','scout','line'].includes(stage));
  return {total,done,stage};
}
const ids=(v,re,max=20000)=>Array.isArray(v)&&v.length>0&&v.length<=max&&v.every(x=>typeof x==='string'&&re.test(x));
// A bulk author edit sends only the operation and expected resulting hash.
// Read and modify the server's exact cache rows under the revision lock.
// Do not rely on PostgreSQL jsonb key order for the client-side digest.
async function markRows(c,args,marks,pending){
  requireValue(Array.isArray(marks)&&marks.length>0&&marks.length<=24000);
  const names=marks.map(r=>r?.name);
  requireValue(ids(names,/^cache\.[a-f0-9]{64}$/,24000)&&new Set(names).size===names.length);
  const records=[];
  let bytes=0;
  for(let i=0;i<names.length;i+=400){
    const slice=names.slice(i,i+400);
    const {rows}=await c.query('SELECT name,body FROM ce.sync_part WHERE owner=$1 AND space=$2 AND name=ANY($3::text[])',[...args,slice]);
    requireValue(rows.length===slice.length,'stale',409);
    const raw=new Map(rows.map(r=>[r.name,r.body]));
    for(const {name,edit,digest} of marks.slice(i,i+400)){
      requireValue(!pending.has(name.slice(6)),'uncertain',409);
      const block=JSON.parse(raw.get(name));
      if(edit==='approve'||edit==='bulkApprove'){
        requireValue(block.reviewed&&!block.omitted&&!block.approved,'stale',409);
        block.approved=true;
        if(edit==='bulkApprove')block.bulkApproved=true;
      }else if(edit==='delete'){
        requireValue(!block.omitted,'stale',409);
        block.deleted=true;block.omitted=true;
      }else if(edit==='restore'){
        requireValue(block.deleted&&block.omitted,'stale',409);
        delete block.deleted;delete block.omitted;
      }else requireValue(false);
      const body=JSON.stringify(block);
      requireValue(sha(body)===digest,'stale',409);
      bytes+=Buffer.byteLength(body);
      requireValue(bytes<=64*1024*1024,'size',413);
      records.push({name,digest,body});
    }
  }
  return records;
}
export async function syncOperation(db,owner,body,inside){
  const {space,action,rev,token}=body||{};
  const user=space==='user';
  requireValue(user||typeof space==='string'&&card.test(space));
  const c=await db.connect();
  const args=[owner,space];
  try{
    await c.query('BEGIN');
    await c.query('INSERT INTO ce.sync_head(owner,space) VALUES($1,$2) ON CONFLICT DO NOTHING',args);
    const h=(await c.query(`SELECT rev::text,holder,coalesce(holder LIKE 'job:%' OR expires>clock_timestamp(),false) AS busy,
      greatest(0,ceil(extract(epoch from expires-clock_timestamp())))::int AS seconds,pending,progress
      FROM ce.sync_head WHERE owner=$1 AND space=$2 FOR UPDATE`,args)).rows[0];
    if(h.holder?.startsWith('job:')){
      const reg=(await c.query(`SELECT to_regclass('ce.atlas_job') AS tbl`)).rows[0]?.tbl;
      const job=reg?(await c.query('SELECT state FROM ce.atlas_job WHERE owner=$1 AND space=$2',args)).rows[0]:undefined;
      if(!job||!liveJobPhases.has(job.state?.phase)){
        await c.query('UPDATE ce.sync_head SET holder=NULL,expires=NULL WHERE owner=$1 AND space=$2',args);
        h.holder=null;h.busy=false;h.seconds=0;
      }
    }
    const active=h.busy&&h.holder===token&&(!h.holder.startsWith('job:')||!!inside);
    const out={version:1,rev:h.rev};
    // Internal hooks are supplied only by the server worker. They run under
    // the same row lock as browser changes and roll back with a failed write.
    if(inside)await inside({c,h,args,out});
    if(action==='worker'&&inside){/* state transition handled by the hook */}
    else if(action==='list'||action==='status'){
      out.backgroundBusy=!!h.holder?.startsWith('job:');
      Object.assign(out,{busy:h.busy,seconds:h.seconds,progress:h.progress,pending:Object.keys(h.pending)});
      if(action==='list'){
        const {rows}=await c.query('SELECT name,digest,octet_length(body) AS bytes FROM ce.sync_part WHERE owner=$1 AND space=$2',args);
        out.parts=rows;out.bulkMarks=!user;
      }
    }else{
      requireValue(rev===h.rev,'stale',409);
      if(action==='get'){
        requireValue(ids(body.names,user?userField:part,512));
        const rows=await c.query(`SELECT name,body FROM ce.sync_part WHERE owner=$1 AND space=$2 AND name=ANY($3::text[])`,[...args,body.names]);
        out.parts=rows.rows;
      }else if(action==='claim'){
        requireValue(!user);
        requireValue(!h.busy,'busy',409);
        const holder=randomUUID();
        await c.query(`UPDATE ce.sync_head SET holder=$3,expires=clock_timestamp()+interval '90 seconds',progress=$4
          WHERE owner=$1 AND space=$2`,[...args,holder,progress(body.progress)]);
        out.token=holder;out.pending=Object.keys(h.pending);out.seconds=leaseSeconds;
      }else if(action==='patch'){
        requireValue(token?active:!h.busy,token?'expired':'busy',409);
        const changes=body.changes;
        requireValue(Array.isArray(changes)&&changes.length<=20000);
        const pending=new Set(Object.keys(h.pending).map(k=>k.split(':')[1]));
        if(body.marks)requireValue(!user&&!token&&!inside&&!changes.length);
        const records=body.marks?await markRows(c,args,body.marks,pending):[],remove=[],names=new Set();
        for(const row of changes){
          const {name,value}=row||{};
          validRow(user,name,value);
          if(name.startsWith('line.'))requireValue(active&&inside&&Array.isArray(value?.rows),'invalid');
          // Quarantine only the affected fragment, not every unrelated edit.
          if(!active&&!user&&/^(cache|failed|scout|doubt)\./.test(name)){
            const id=name.split('.')[1];
            requireValue(!pending.has(id),'uncertain',409);
          }
          requireValue(!names.has(name));names.add(name);
          if(value===null){remove.push(name);continue;}
          const text=JSON.stringify(value);
          records.push({name,body:text,digest:sha(text)});
        }
        requireValue(Buffer.byteLength(JSON.stringify(changes))<=8*1024*1024,'size',413);
        if(records.length)await c.query(`INSERT INTO ce.sync_part(owner,space,name,body,digest)
          SELECT $1,$2,name,body,digest FROM jsonb_to_recordset($3::jsonb) AS x(name text,body text,digest text)
          ON CONFLICT(owner,space,name) DO UPDATE SET body=excluded.body,digest=excluded.digest`,[...args,JSON.stringify(records)]);
        if(remove.length)await c.query('DELETE FROM ce.sync_part WHERE owner=$1 AND space=$2 AND name=ANY($3::text[])',[...args,remove]);
        const settled=body.settled||[];
        if(settled.length){
          requireValue(active&&ids(settled,ticket));
          for(const key of settled){
            requireValue(h.pending[key]===token,'expired',409);
            const [kind,id]=key.split(':');
            requireValue(kind==='line'?names.has('line.'+id):names.has((kind==='scout'?'scout.':'cache.')+id)||names.has((kind==='scout'?'doubt.':'failed.')+id));
            delete h.pending[key];
          }
        }
        const p=active&&body.progress?progress(body.progress):h.progress;
        out.rev=(await c.query(`UPDATE ce.sync_head SET rev=rev+1,pending=$3,progress=$4
          WHERE owner=$1 AND space=$2 RETURNING rev::text`,[...args,h.pending,p])).rows[0].rev;
        out.digests=Object.fromEntries(records.map(r=>[r.name,r.digest]));
      }else if(action==='ack'){
        requireValue(!user&&!h.busy,'busy',409);
        requireValue(ids(body.keys,ticket)&&body.keys.every(k=>Object.hasOwn(h.pending,k)&&h.pending[k]===body.fences?.[k]),'stale',409);
        for(const key of body.keys)delete h.pending[key];
        out.rev=(await c.query('UPDATE ce.sync_head SET rev=rev+1,pending=$3 WHERE owner=$1 AND space=$2 RETURNING rev::text',[...args,h.pending])).rows[0].rev;
      }else{
        requireValue(!user&&active,'expired',409);
        if(action==='release'){
          await c.query('UPDATE ce.sync_head SET holder=NULL,expires=NULL WHERE owner=$1 AND space=$2',args);
        }else{
          requireValue(action==='reserve'||action==='renew');
          if(action==='reserve'){
            requireValue(ids(body.keys,ticket));
            for(const key of body.keys){
              requireValue(!h.pending[key]||h.pending[key]===token,'uncertain',409);
              h.pending[key]=token;
            }
          }
          await c.query(`UPDATE ce.sync_head SET pending=$3,expires=clock_timestamp()+interval '90 seconds'
            WHERE owner=$1 AND space=$2`,[...args,h.pending]);
        }
      }
    }
    if(action==='list'&&!h.busy)out.fences=h.pending;
    await c.query('COMMIT');
    return out;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
  finally{c.release();}
}
// /sync and /jobs can arrive together from different devices on first boot.
// Wait for the shared DDL to commit before acquiring a second pool client.
const initialized=new WeakMap();
export function ensureSync(db){
  if(!initialized.has(db))initialized.set(db,(async()=>{await ensureSchema(db);await db.query(syncDDL);})().catch(e=>{initialized.delete(db);throw e;}));
  return initialized.get(db);
}
export function registerSync(router,db,config,jobs=false){
  router.post('/sync',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const owner=ownerOf(req);
    if(!owner||owner!==config.owner||!req.user?.directories?.chats)return res.sendStatus(403);
    try{
      await ensureSync(db);
      res.json({...await syncOperation(db,owner,req.body),jobs});
    }catch(e){res.status(e.publicCode?e.status:503).json({error:e.publicCode||'offline'});}
  });
}
