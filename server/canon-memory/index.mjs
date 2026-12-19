import {registerJobs} from './jobs.mjs';
import {lukerModels} from './job-models.mjs';
import {registerSync,ownerOf} from './sync.mjs';
import {resolveDbConfig,ensureSchema,redactDbError} from './db-config.mjs';
import { createHash } from 'node:crypto';
import { open, readFile, realpath } from 'node:fs/promises';
import { resolve, posix, win32, basename } from 'node:path';
import pg from 'pg';
import { searchRows } from '../../src/v2/search-index.ts';
import { assetRows } from '../../src/core/runtime/assets.ts';
import { validatePackText } from '../../src/core/domain/pack.ts';

export { ownerOf };
export function normalizeForCompare(p,platform=process.platform){
  if(typeof p!=='string'||!p||p.includes('\0'))return '';
  const mod=platform==='win32'?win32:posix;
  const resolved=mod.resolve(p);
  return platform==='win32'?resolved.toLowerCase():resolved;
}
export function isWithinRoot(root,candidate,platform=process.platform){
  const r=normalizeForCompare(root,platform);
  const c=normalizeForCompare(candidate,platform);
  if(!r||!c||c===r)return false;
  const s=platform==='win32'?'\\':'/';
  const prefix=r.endsWith(s)?r:r+s;
  return c.startsWith(prefix);
}
export function sameCanonicalPath(a,b,platform=process.platform){
  const na=normalizeForCompare(a,platform);
  const nb=normalizeForCompare(b,platform);
  return Boolean(na&&nb&&na===nb);
}

export const info={id:'canon-memory',name:'Canon local memory',description:'Private PostgreSQL store (7 tables in ce schema, including non-rebuildable world_atlas and sync_part paid caches; do not drop)'};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const assetRules=typeof __CANON_ASSET_RULES__==='string'?__CANON_ASSET_RULES__:'';
const serverRules=typeof __CANON_SERVER_RULES__==='string'?__CANON_SERVER_RULES__:'';
let pool,stopJobs;
export async function readFirstLine(file,maxBytes=64*1024*1024){
  const fh=await open(file,'r');
  try{
    const chunks=[];
    let total=0,offset=0;
    while(true){
      const size=Math.min(65536,maxBytes-total+1);
      const buf=Buffer.allocUnsafe(size);
      const {bytesRead}=await fh.read(buf,0,size,offset);
      if(!bytesRead)break;
      const slice=buf.subarray(0,bytesRead);
      const nl=slice.indexOf(0x0a);
      if(nl!==-1){
        if(total+nl>maxBytes)throw Error('header too large');
        chunks.push(slice.subarray(0,nl));
        break;
      }
      total+=bytesRead;
      if(total>maxBytes)throw Error('header too large');
      chunks.push(slice);
      offset+=bytesRead;
    }
    return Buffer.concat(chunks).toString('utf8').replace(/\r$/,'');
  }finally{await fh.close();}
}
const ddl=`CREATE TABLE IF NOT EXISTS ce.checkpoint_event(
  scope text NOT NULL, id text NOT NULL, seq integer NOT NULL, source text NOT NULL, body text NOT NULL,
  keys text[] NOT NULL, PRIMARY KEY(scope,id));
CREATE INDEX IF NOT EXISTS ce_event_terms ON ce.checkpoint_event USING gin(keys);
CREATE TABLE IF NOT EXISTS ce.checkpoint_asset(
  scope text NOT NULL, id text NOT NULL, kind text NOT NULL, body text NOT NULL, PRIMARY KEY(scope,id));`;
const component=s=>typeof s==='string'&&s!=='.'&&s!=='..'&&s.length>0&&s.length<=255&&!/[\\/:\x00-\x1f]/.test(s);
export function target(config,request){
  const {scope,file=config.file,character=config.character}=request;
  if(!component(file)||!file.endsWith('.jsonl')||!component(character)||typeof scope!=='string'||!/^[0-9a-f]{64}$/.test(scope))throw Error('scope');
  if(!config.universal&&!config.family&&(scope!==config.scope||file!==config.file||character!==config.character))throw Error('scope');
  return {scope,file,character};
}
export function verifyFamily(config,t,c){
  const chat=basename(t.file,'.jsonl');
  if(!c?.enabled||!c.sessionId||!c.branchId||!c.packHash||c.pendingTransaction||
    c.chatId?.replace(/\.jsonl$/i,'')!==chat||!Array.isArray(c.ledgerRecords))throw Error('stale');
  const digest=hash([chat,c.sessionId,c.branchId,c.packHash]);
  // Only a server-approved account can opt into general indexing. Recompute
  // the entire key from the on-disk header, never from submitted ledger data.
  if(config.universal===true&&config.owner&&t.scope===hash(['chat-v2',hash(['owner',config.owner]),t.character,digest]))return;
  const scope=t.character===config.character?digest:hash([t.character,digest]);
  if(scope!==t.scope)throw Error('scope');
  if(!config.scope)throw Error('scope');
  if(scope===config.scope&&t.character===config.character&&t.file===config.file)return;
  // The file on disk, not a client-supplied record, must establish lineage.
  if(!config.family||![c.checkpointRoot,c.branchId,c.parentBranch].some(id=>id&&hash([c.sessionId,id,c.packHash])===config.family))throw Error('scope');
}
// A single bounded read of public evidence. No SQL, predicates, pagination or cursors from the model.
export function verifyRead(ids){
  if(!Array.isArray(ids)||ids.length>6||new Set(ids).size!==ids.length||
    ids.some(id=>typeof id!=='string'||id.length<1||id.length>200||/[\x00-\x1f]/.test(id)))throw Error('invalid read');
}
export async function search(pool, config, directory, terms,request=config,readIds=[]) {
  verifyRead(readIds);
  const t=target(config,request),scope=t.scope;
  const root=await realpath(directory);
  const file=resolve(root,t.character,t.file);
  if(!isWithinRoot(root,file))throw Error('scope');
  const real=await realpath(file);
  if(!isWithinRoot(root,real)||!sameCanonicalPath(real,file))throw Error('scope');
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[scope]);
    const first=await readFirstLine(file);
    const c=JSON.parse(first.replace(/^\uFEFF/,'')).chat_metadata?.canonEngine;
    verifyFamily(config,t,c);
    const rows=searchRows(c.ledgerRecords);
    const proof=hash(rows);
    const read=async()=>hash((await client.query('SELECT id,seq,source,body,keys FROM ce.checkpoint_event WHERE scope=$1 ORDER BY id COLLATE "C"',[scope])).rows);
    if(await read()!==proof){
      await client.query('DELETE FROM ce.checkpoint_event WHERE scope=$1',[scope]);
      await client.query(`INSERT INTO ce.checkpoint_event(scope,id,seq,source,body,keys)
        SELECT $1,id,seq,source,body,keys FROM jsonb_to_recordset($2::jsonb)
        AS src(id text,seq integer,source text,body text,keys text[])`,[scope,JSON.stringify(rows)]);
      if(await read()!==proof)throw Error('index verification');
    }
    const assets=assetRows(c),assetProof=hash(assets);
    const readAssets=async()=>hash((await client.query('SELECT id,kind,body FROM ce.checkpoint_asset WHERE scope=$1 ORDER BY id COLLATE "C"',[scope])).rows);
    if(await readAssets()!==assetProof){
      await client.query('DELETE FROM ce.checkpoint_asset WHERE scope=$1',[scope]);
      await client.query(`INSERT INTO ce.checkpoint_asset(scope,id,kind,body)
        SELECT $1,id,kind,body FROM jsonb_to_recordset($2::jsonb)
        AS src(id text,kind text,body text)`,[scope,JSON.stringify(assets)]);
      if(await readAssets()!==assetProof)throw Error('asset verification');
    }
    const {rows:matches}=await client.query(`SELECT id FROM ce.checkpoint_event WHERE scope=$1 AND keys && $2::text[]
      ORDER BY seq DESC, id`,[scope,terms]);
    const evidence=readIds.length?(await client.query(`SELECT id FROM ce.checkpoint_event
      WHERE scope=$1 AND id=ANY($2::text[]) AND body::jsonb->>8='public'
      AND body::jsonb->>2 IN ('player','gm') LIMIT 6`,[scope,readIds])).rows.map(r=>r.id):[];
    await client.query('COMMIT');
    return {scope,proof,count:rows.length,assetRules,assetProof,assetCount:assets.length,revision:c.revision,hits:matches.map(r=>r.id),evidence};
  } catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    throw e;
  } finally {client.release();}
}
export function makePool(scopeConfig={},env=process.env){
  let resolved;
  try{resolved=resolveDbConfig(scopeConfig,env);}
  catch(e){throw Error('[canon-memory] invalid database configuration: '+redactDbError(e));}
  for(const w of resolved.warnings||[])console.warn('[canon-memory]',w);
  const db=new pg.Pool(resolved.poolConfig);
  db._canonDbMode=resolved.mode;
  db.on('error',()=>console.warn('[canon-memory] connection unavailable ('+resolved.mode+')'));
  return db;
}
// This library is user-authored data, not a rebuildable conversation index.
export const atlasDDL=`CREATE TABLE IF NOT EXISTS ce.world_atlas(
  owner text NOT NULL, card text NOT NULL, digest text NOT NULL, body text NOT NULL,
  updated timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(owner,card,digest))`;
export function atlasStats(pack){
  const entities=Array.isArray(pack?.entities)?pack.entities.filter(e=>e&&e.id!=='world').length:0;
  const events=Array.isArray(pack?.events)?pack.events.length:0;
  const relations=Array.isArray(pack?.relations)?pack.relations.length:0;
  const identityLinks=Array.isArray(pack?.identity_links)?pack.identity_links.length:0;
  const hints=Array.isArray(pack?.sandbox?.hints)?pack.sandbox.hints.length:0;
  return {entities,events,relations,identityLinks,hints,total:entities+events+relations+identityLinks+hints};
}
export function isAtlasDowngrade(current,incoming,staleStored=false){
  if(!current||current.total<=0)return false;
  if(!incoming||incoming.total<=0)return true;
  const curLinks=current.identityLinks||0;
  const incLinks=incoming.identityLinks||0;
  const noGrowth=incoming.entities<=current.entities&&incoming.events<=current.events&&
    incoming.relations<=current.relations&&incLinks<=curLinks&&incoming.hints<=current.hints;
  if(staleStored&&noGrowth&&incoming.total<current.total)return true;
  if(current.entities>=5&&incoming.entities===0)return true;
  if(current.events>=5&&incoming.events===0)return true;
  if(current.total>=4&&incoming.total*2<current.total)return true;
  return false;
}
export function registerAtlas(router,db,config){
  let ready;
  router.post('/atlas',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const owner=ownerOf(req);
    if(!owner||owner!==config.owner||!req.user?.directories?.chats)return res.sendStatus(403);
    const {action,card,text,force}=req.body||{};
    if(typeof card!=='string'||!/^[a-f0-9]{64}$/.test(card)||!['save','read'].includes(action)||
      Object.keys(req.body).some(k=>!['action','card','text','force'].includes(k))||
      force!==undefined&&(action!=='save'||typeof force!=='boolean'))return res.sendStatus(400);
    let incoming;
    if(action==='save'){
      if(typeof text!=='string'||Buffer.byteLength(text)>64*1024*1024)return res.sendStatus(413);
      try{
        const check=validatePackText(text);
        if(!check.ok||!check.loaded?.pack.sandbox)return res.sendStatus(422);
        incoming=atlasStats(check.loaded.pack);
      }catch{return res.sendStatus(422);}
    }
    try{
      ready??=(async()=>{await ensureSchema(db);await db.query(atlasDDL);})().catch(e=>{ready=undefined;throw e;});
      await ready;
      if(action==='read'){
        const {rows}=await db.query(`SELECT body, digest FROM ce.world_atlas WHERE owner=$1 AND card=$2
          ORDER BY updated DESC,digest LIMIT 1`,[owner,card]);
        if(!rows.length)return res.json({text:null});
        if(hash(rows[0].body)!==rows[0].digest)throw Error('invalid content');
        return res.json({text:rows[0].body});
      }
      const digest=hash(text);
      if(!force){
        const latest=(await db.query(`SELECT body, digest FROM ce.world_atlas WHERE owner=$1 AND card=$2
          ORDER BY updated DESC,digest LIMIT 1`,[owner,card])).rows[0];
        if(latest&&latest.digest!==digest){
          let current=null;
          try{current=atlasStats(JSON.parse(latest.body));}catch{/* ignore malformed legacy row */}
          if(current){
            let staleStored=false;
            if(!isAtlasDowngrade(current,incoming,false)&&incoming.total<current.total){
              const seen=await db.query(`SELECT 1 FROM ce.world_atlas WHERE owner=$1 AND card=$2 AND digest=$3 LIMIT 1`,[owner,card,digest]);
              staleStored=seen.rows.length>0;
            }
            if(isAtlasDowngrade(current,incoming,staleStored)){
              return res.status(409).json({
                error:'atlas_downgrade',
                message:'检测到待保存的资料包明显少于或早于 PostgreSQL 已有版本，已阻止覆盖以防资料降级；如确认替换请显式携带 force: true。',
                current,
                incoming,
              });
            }
          }
        }
      }
      await db.query(`INSERT INTO ce.world_atlas(owner,card,digest,body) VALUES($1,$2,$3,$4)
        ON CONFLICT(owner,card,digest) DO UPDATE SET updated=clock_timestamp()`,[owner,card,digest,text]);
      return res.json({digest});
    }catch{return res.status(503).json({error:'atlas_unavailable'});}
  });
}
export function registerVerify(router,config){
  router.post('/verify',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const owner=ownerOf(req);
    if(!owner||owner!==config.owner||!req.user?.directories?.chats||!req.body)return res.sendStatus(403);
    const {character,file}=req.body;
    if(typeof character!=='string'||typeof file!=='string')return res.sendStatus(400);
    let chat;
    try{
      const verifyScope=typeof config.scope==='string'&&/^[0-9a-f]{64}$/.test(config.scope)?config.scope:'0'.repeat(64);
      chat=target(config,{character,file,scope:verifyScope});
    }catch{return res.sendStatus(403);}
    try{
      const root=await realpath(req.user.directories.chats);
      const filePath=resolve(root,chat.character,chat.file);
      if(!isWithinRoot(root,filePath))return res.sendStatus(403);
      let real;
      try{real=await realpath(filePath);}catch(e){
        if(e?.code==='ENOENT'||e?.code==='ENOTDIR')return res.json({ok:false,detail:'chat not found on the server'});
        throw e;
      }
      if(!isWithinRoot(root,real)||!sameCanonicalPath(real,filePath))return res.sendStatus(403);
      let header;
      try{
        const first=await readFirstLine(filePath);
        header=JSON.parse(first.replace(/^\uFEFF/,''));
      }catch{return res.json({ok:false,detail:'invalid chat header'});}
      const c=header?.chat_metadata?.canonEngine;
      if(!c||typeof c!=='object')return res.json({ok:false,detail:'chat has no engine data'});
      if(config.universal!==true&&config.family&&(chat.character!==config.character||chat.file!==config.file)){
        if(![c.checkpointRoot,c.branchId,c.parentBranch].some(id=>id&&hash([c.sessionId,id,c.packHash])===config.family))return res.sendStatus(403);
      }
      return res.json({ok:true,saveToken:typeof c.saveToken==='string'?c.saveToken:null});
    }catch(e){
      if(e?.code==='ENOENT'||e?.code==='ENOTDIR')return res.json({ok:false,detail:'chat not found on the server'});
      return res.status(503).json({error:'verify_unavailable'});
    }
  });
}
export async function init(router) {
  const config=JSON.parse(await readFile(new URL('./scope.json',import.meta.url),'utf8'));
  if(typeof config.owner!=='string'||!config.owner.trim())throw Error('Missing account');
  pool=makePool(config);
  const dbMode=pool._canonDbMode||'unix';
  router.post('/capabilities',(req,res)=>{
    res.set('Cache-Control','no-store');
    const owner=ownerOf(req);
    if(!req.user?.directories?.chats||!owner||owner!==config.owner)return res.sendStatus(403);
    return res.json({version:2,namespace:config.universal===true?hash(['owner',config.owner]):null,verify:true,serverRules,dbMode});
  });
  registerVerify(router,config);
  registerAtlas(router,pool,config);
  stopJobs=registerJobs(router,pool,config,lukerModels);
  registerSync(router,pool,config,true);
  let searchReady;
  router.post('/search',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const owner=ownerOf(req);
    if(!req.user?.directories?.chats || !owner || owner!==config.owner || !req.body)
      return res.sendStatus(403);
    let chat;
    try{chat=target(config,req.body);}catch{return res.sendStatus(403);}
    // Stop an incompatible bundle before it can replace a valid index.
    if(req.body.assetRules && req.body.assetRules!==assetRules)return res.sendStatus(409);
    const {terms,readIds=[]}=req.body;
    try{verifyRead(readIds);}catch{return res.sendStatus(400);}
    if(!Array.isArray(terms)||terms.length>160||terms.some(t=>typeof t!=='string'||t.length>6))return res.sendStatus(400);
    try{
      searchReady??=(async()=>{await ensureSchema(pool);await pool.query(ddl);})().catch(e=>{searchReady=undefined;throw e;});
      await searchReady;
      const result=await search(pool,config,req.user.directories.chats,terms,chat,readIds);
      return res.json(result);
    }catch(e){
      if(e.message==='scope'||e.code==='ENOENT'||e.code==='ENOTDIR')return res.sendStatus(403);
      return res.status(503).json({error:'index_unavailable'});
    }
  });
}
export async function exit(){await stopJobs?.();await pool?.end();}
