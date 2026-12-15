// Local conversion only. Fixed filenames INSIDE a caller-selected private output folder.
// Never pass chat data through command arguments, network requests or console logs.
import {readFile, writeFile, mkdir, realpath, rename, stat} from 'node:fs/promises';
import {resolve, basename, dirname, sep, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import {backup,restore,digest} from '../src/v2/state.ts';
import {ensure,PhaseError} from '../src/v2/contracts.ts';
import {temporary} from './v2-postgres.mjs';
import {PgWorldStore} from '../src/v2/postgres.ts';

const root=fileURLToPath(new URL('../',import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
function code(file,platform) {
  return buildSync({entryPoints:[join(root,'src/v2',file)],platform,bundle:true,
    format:platform==='node'?'cjs':'iife',write:false,minify:true,logLevel:'silent'}).outputFiles[0].text;
}
function converter(){
  const module={exports:{}};
  // Bundle only the trusted source tree. The transcript is parsed as JSON after loading.
  new Function('module','exports','require',code('import-v1.ts','node'))(module,module.exports,createRequire(import.meta.url));
  return module.exports.convert;
}
export async function viewer(state,label) {
  const body=code('viewer.ts','browser').replace(/<\/script/gi,'<\\/script');
  const page=await readFile(join(root,'src/v2/viewer.html'),'utf8');
  const hash=createHash('sha256').update(body).digest('base64');
  const data=state?Buffer.from(JSON.stringify({state,label})).toString('base64'):'';
  return page.replace('VIEWER_HASH',hash).replace('SNAPSHOT_DATA',data).replace('VIEWER_CODE',()=>body);
}

export async function verifyPg(state) {
  await temporary(async sql=>{
    const store=new PgWorldStore('private-preview',sql);
    await store.migrate();
    const key={world:digest(state.pack),branch:state.imported.branch};
    const snapshot=await store.create(key,state);
    ensure(digest(snapshot.state)===digest(state),'PG_ROUNDTRIP_FAILED');
    const tags=[...new Set(state.events.flatMap(e=>e.tags))];
    const count=await store.searchTags(snapshot,tags);
    ensure(count.length===state.events.filter(e=>e.tags.length).length,'PG_INDEX_MISMATCH');
    await store.reindex(snapshot);
    ensure(digest(await store.searchTags(snapshot,tags))===digest(count),'PG_REINDEX_MISMATCH');
    console.log('PostgreSQL OK · indexed '+count.length+' events · temporary database');
  });
}

async function run(){
  const [src,packs,out,...flags]=process.argv.slice(2);
  ensure(src && packs && out && src.endsWith('.jsonl'),'USAGE');
  const chat=await realpath(src), library=await realpath(packs);
  const bytes=await readFile(chat);
  const [header,...rows]=bytes.toString('utf8').replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/).map(line=>JSON.parse(line));
  const c=header?.chat_metadata?.canonEngine;
  ensure(c && (c.packSnapshot || c.packRef?.file),'MISSING_PACK');
  const pack=c.packSnapshot ? null : await realpath(join(library,basename(c.packRef.file)));
  ensure(!pack || dirname(pack)===library,'BAD_PACK_PATH');
  const packText=pack?await readFile(pack,'utf8'):JSON.stringify(c.packSnapshot);
  const result=converter()(c,rows,packText);
  const raw=backup(result), state=restore(raw);
  ensure(!/sk-[a-z0-9_-]{28,}|ghp_[a-z0-9]{25}|Bearer\s+\S{15,}|github_pat_[a-z0-9]{25}|-----BEGIN [A-Z ]*PRIVATE KEY|reasoning_signature/i.test(raw),'CHECK_PRIVATE_FIELDS');
  const audit={
    schemaVersion:1,sourceHash:sha(bytes),backupHash:sha(raw),branchHash:digest(c.branchId),
    packHash:state.pack,selectionHash:c.transcriptFingerprint,
    messages:state.messages.length,records:state.imported.records.length,
    events:state.events.length,background:state.events.filter(e=>e.evidence.origin==='bootstrap').length,
    intervals:state.events.filter(e=>e.at!==e.evidence.hi).length,
    supportedCauses:state.events.reduce((n,e)=>n+e.causes.length,0),
    missingCauseFloors:state.events.filter(e=>e.evidence.missingCauses.length).map(e=>state.messages.findIndex(m=>m.id===e.source)+1),
    stateKeys:state.imported.facts.length,panels:state.imported.panels.length,latestRelations:state.imported.panels.at(-1)?.rows.length??0,
    knowledge:state.memories.length,npcs:Object.keys(state.profiles).length,
  };
  if(flags.includes('--postgres-test')) await verifyPg(state);
  const html=await viewer(state,basename(chat,'.jsonl'));
  ensure(sha(await readFile(chat))===audit.sourceHash && (!pack||sha(await readFile(pack))===sha(packText)),'SOURCE_CHANGED');
  const dest=resolve(out);
  const allowed=dir=>![root,dirname(chat),library].some(base=>(dir+sep).toLowerCase().startsWith((resolve(base)+sep).toLowerCase()));
  ensure(allowed(dest),'PRIVATE_OUTPUT_REQUIRED');
  await mkdir(dest,{recursive:true});
  const folder=await realpath(dest);
  ensure(allowed(folder),'PRIVATE_OUTPUT_REQUIRED');
  const bound=join(folder,'local-branch.json');
  if(flags.includes('--local-link')) {
    // Pin the link to one campaign/branch even if a chat filename is reused.
    const identity={session:digest(c.sessionId),branch:audit.branchHash,pack:state.pack};
    const prior=await readFile(bound,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(prior===undefined) await writeFile(bound,JSON.stringify(identity),{flag:'wx'});
    else ensure(digest(JSON.parse(prior))===digest(identity),'BRANCH_CONFLICT');
  }
  const target=join(folder,audit.sourceHash.slice(0,16)+'-'+audit.backupHash.slice(0,12));
  const existing=await stat(target).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(existing){
    ensure(sha(await readFile(join(target,'world.ce2.json')))===audit.backupHash,'BACKUP_CONFLICT');
    restore(await readFile(join(target,'world.ce2.json'),'utf8'));
    const preview=join(target,'preview-'+randomUUID()+'.tmp');
    await writeFile(preview,html,{flag:'wx'});
    await rename(preview,join(target,'index.html'));
  } else {
    const staging=join(folder,'.import-'+randomUUID());
    await mkdir(staging);
    await writeFile(join(staging,'world.ce2.json'),raw,{flag:'wx'});
    await writeFile(join(staging,'check.json'),JSON.stringify(audit,null,2),{flag:'wx'});
    await writeFile(join(staging,'index.html'),html,{flag:'wx'});
    ensure(digest(restore(await readFile(join(staging,'world.ce2.json'),'utf8')))===digest(state),'WRITE_FAILED');
    await rename(staging,target);
  }
  if(flags.includes('--local-link')) {
    const link=join(folder,'.link-'+randomUUID()+'.tmp');
    const path=basename(target)+'/index.html';
    await writeFile(link,'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url='+path+'"><a href="'+path+'">打开最近一次成功转换的副本</a>',{flag:'wx'});
    await rename(link,join(folder,'open-latest.html'));
  }
  console.log(JSON.stringify(audit));
  console.log(join(target,'index.html'));
}
if(import.meta.main) run().catch(err=>{
  const code=err instanceof PhaseError?err.message:err.code??'IMPORT_FAILED';
  console.error('Import stopped · '+code);
  process.exitCode=1;
});
