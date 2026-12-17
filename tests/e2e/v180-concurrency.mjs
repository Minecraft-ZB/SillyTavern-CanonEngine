// No host volumes, external networking or live credentials. The queue, SQL
// and worker are real. Only the model sender is replaced by a deterministic
// response so that admission and completion can be observed independently.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

async function exercise(registerJobs,registerSync,db,sha){
  const owner='reader',space=sha('queue-test');
  const routes={},server={post:(name,handler)=>routes[name]=handler};
  const units=Array.from({length:720},(_,i)=>{
    const title='雾港'+i,body='船长'+i+'在雾港收到返程证明。';
    return {hash:sha(JSON.stringify([title,[],body])),lane:'综合',keys:[],body,refs:[{uid:i,book:'航线',title,part:1}]};
  });
  const route={id:'flash',model:'deepseek-flash',source:'deepseek',fingerprint:sha('model')};
  const channel={effort:'off',tools:true,prefix:'',isolated:true};
  const settings={counts:{scout:2500,extract:2500,review:2500},channels:{extract:channel,review:channel},
    policy:{calls:3000,usd:0,timeout:15,rpm:0,retries:1,split:true},merge:1,reviewChars:48000,output:0,audit:0,fill:false};
  const plan={kind:'read',title:'航线',settings,routes:{review:route,综合:route},batches:units.map(u=>[u]),peers:units.map(u=>({hash:u.hash}))};
  let seq=0,revision=1,invalid=false,hold=false,accept,gated;
  const calls=[],active={extract:0,review:0},peak={extract:0,review:0};
  const models=async()=>({pins:{},senders:Object.fromEntries(['review','综合'].map(k=>[k,async body=>{
    const review=k==='review',kind=review?'review':'extract';
    const payload=JSON.parse(body.messages.at(-1).content);
    if(revision===6&&!review){
      const {targets,body:source}=payload;
      assert.deepEqual(targets.map(t=>t.id),[2,3,4]);
      assert.deepEqual(targets.map(t=>t.fields),[['quote'],['result'],['people']]);
      assert.ok(targets.every(t=>t.old.name&&t.errors.length>0));
      assert.ok(!JSON.stringify(body.messages).includes('保留的原有字段'));
      assert.equal(body.tools[0].function.parameters.properties.entries.items.properties.id.type,'integer');
      const entries=[{id:4,unresolved:true},{id:2,quote:source,text:'禁止写入',name:'别名'},
        {id:3,result:'收到返程证明'},{id:1,quote:'替换有效引文',name:'替换原名'}];
      return {status:200,data:{choices:[{message:{tool_calls:[{function:{name:'canon_atlas_extract',arguments:JSON.stringify({entries})}}]}}]}};
    }
    const [row]=payload;
    if(revision===6&&review){
      assert.equal(row.items.length,4);
      assert.equal(row.items[0].name,'保留的原有字段');
      assert.equal(row.items[1].quote,row.body);
    }
    peak[kind]=Math.max(peak[kind],++active[kind]);
    calls.push([kind,row.title,revision]);
    if(hold&&review)await gated;
    await delay(10);active[kind]--;
    const reply=review?{reviews:invalid?[]:[{id:1,issues:[]}]}:{entries:[{id:1,items:[
      {kind:'history',name:row.title+' · '+revision,text:row.body,quote:row.body,result:'收到证明'}
    ]}]};
    const attempt=calls.filter(([k,t,v])=>k===kind&&t===row.title&&v===revision).length;
    if(revision===3&&!review){
      if(row.title==='雾港0'&&attempt===1)
        return {status:200,data:{choices:[{message:{tool_calls:[{function:{name:'canon_atlas_extract',arguments:'{"entries":['}}]}}]}};
      if(attempt>1)assert.deepEqual(row.verifyQuotes,[row.body]);
      if(row.title==='雾港1')reply.entries=[{id:1,items:[],skip:'没有资料'}];
    }
    if(revision===4&&!review){
      assert.equal(row.title,'雾港1');
      assert.deepEqual(row.verifyQuotes,[row.body]);
      if(attempt===1)reply.entries[0].id=7;
    }
    if(revision===5&&!review&&attempt===1)reply.entries[0].items[0].kind='unknown';
    return {status:200,data:{choices:[{message:{content:JSON.stringify(reply)}}],usage:{prompt_tokens:10,completion_tokens:5}}};
  }]))});
  registerSync(server,db,{owner},true);
  const shutdown=registerJobs(server,db,{owner},models);
  async function send(body,sync=false){
    const r={status:200},res={set(){},status(s){r.status=s;return res;},json(value){r.data=value;}};
    await routes[sync?'/sync':'/jobs']({user:{profile:{handle:owner},directories:{chats:'fake'}},body:{space,...body}},res);
    return r;
  }
  const wait=async condition=>{
    let last;
    for(let n=0;n<300;n++){
      last=(await send({action:'status'})).data;
      if(condition(last))return last;
      await delay(20);
    }
    throw Error('timeout '+JSON.stringify({phase:last?.job?.phase,message:last?.job?.message,calls:last?.job?.calls,done:last?.job?.done}));
  };
  const done=async()=>{
    const r=await wait(x=>x.job?.phase==='done');
    assert.equal(r.pending.length,0);
    return r;
  };
  const start=(rev='0',p=plan)=>send({action:'start',id:'job_'+sha(String(++seq)).slice(0,24),rev,prefsRev:'0',plan:p});
  const read=async rev=>{
    const names=units.slice(0,2).map(u=>'cache.'+u.hash);
    const parts=(await send({action:'get',rev,names},true)).data.parts;
    return names.map(k=>JSON.parse(parts.find(r=>r.name===k).body));
  };
  await send({space:'user',action:'list'},true);
  const before=Date.now();
  assert.equal((await start()).status,200);
  const first=await done();
  assert.equal(first.job.calls,1440);
  assert.equal(first.job.reviewed,720);assert.equal(first.job.failed,0);
  assert.equal(first.job.input,14400);assert.equal(first.job.output,7200);
  assert.equal(new Set(calls.map(r=>r.join('/'))).size,1440);
  assert.deepEqual(first.job.peaks,peak);assert.equal(peak.extract,720);assert.ok(peak.review>=600);
  assert.equal((await send({action:'list'},true)).data.parts.filter(x=>x.name.startsWith('cache.')).length,720);
  assert.ok(+first.rev<60);
  console.log('PASS 720 extracts & 720 reviews with exactly one response per phase',peak,'writes',first.rev,'ms',Date.now()-before);
  assert.equal((await start(first.rev)).status,409);
  const refresh={...plan,settings:{...settings,refresh:true},batches:plan.batches.slice(0,2)};
  const old=await read(first.rev);
  revision=2;hold=true;invalid=true;gated=new Promise(resolve=>{accept=resolve;});
  assert.equal((await start(first.rev,refresh)).status,200);
  const waiting=await wait(()=>active.review===2);
  assert.deepEqual(await read(waiting.rev),old);
  hold=false;accept();
  const bad=await done();
  assert.equal(bad.job.failed,2);assert.equal(bad.job.replaced,0);
  assert.equal(bad.job.calls,6);assert.equal(bad.job.retries,2);
  assert.deepEqual(await read(bad.rev),old);
  assert.equal((await db.query('SELECT count(*)::int n FROM ce.atlas_draft')).rows[0].n,2);
  invalid=false;
  assert.equal((await start(bad.rev,refresh)).status,200);
  const good=await done();
  assert.equal(good.job.calls,2);assert.equal(good.job.replaced,2);
  assert.equal(good.job.dispatched.extract,undefined);
  assert.equal((await db.query('SELECT count(*)::int n FROM ce.atlas_draft')).rows[0].n,0);
  const result=await read(good.rev);
  assert.ok(result.every(r=>r.reviewed&&!r.approved&&r.items[0].name.endsWith(' · 2')));
  const retry={...refresh,settings:{...refresh.settings,failedOnly:true}};
  assert.equal((await start(good.rev,retry)).status,409);
  revision=3;invalid=true;
  assert.equal((await start(good.rev,refresh)).status,200);
  const malformed=await done();
  assert.equal(malformed.job.failed,2);assert.equal(malformed.job.retries,3);
  assert.equal(malformed.job.dispatched.extract,4);assert.equal(malformed.job.dispatched.review,2);
  assert.deepEqual(await read(malformed.rev),result);
  assert.equal((await db.query('SELECT count(*)::int n FROM ce.atlas_draft')).rows[0].n,1);
  invalid=false;revision=4;
  assert.equal((await start(malformed.rev,retry)).status,200);
  const corrected=await done();
  assert.equal(corrected.job.calls,4);assert.equal(corrected.job.retries,1);
  assert.equal(corrected.job.failed,0);assert.equal(corrected.job.replaced,2);
  const afterRetry=await read(corrected.rev);
  assert.ok(afterRetry[0].items[0].name.endsWith(' · 3'));
  assert.ok(afterRetry[1].items[0].name.endsWith(' · 4'));
  assert.equal((await start(corrected.rev,retry)).status,409);
  revision=5;
  const one={...refresh,batches:[refresh.batches[0]]};
  const capped={...one,settings:{...one.settings,policy:{...settings.policy,calls:1}}};
  assert.equal((await start(corrected.rev,capped)).status,200);
  const noBudget=await done();
  assert.equal(noBudget.job.calls,1);assert.equal(noBudget.job.retries,0);assert.equal(noBudget.job.failed,1);
  assert.deepEqual(await read(noBudget.rev),afterRetry);
  assert.equal((await start(noBudget.rev,{...refresh,batches:[refresh.batches[1]]})).status,200);
  const repaired=await done();
  assert.equal(repaired.job.calls,3);assert.equal(repaired.job.retries,1);assert.equal(repaired.job.replaced,1);
  assert.equal(repaired.job.failed,0);
  assert.ok((await read(repaired.rev))[1].items[0].name.endsWith(' · 5'));
  console.log('PASS bounded format corrections, empty replacement protection and retrying only failed fragments');
  const approved={...afterRetry[0],approved:true};
  const patch=await send({action:'patch',rev:repaired.rev,changes:[{name:'cache.'+units[0].hash,value:approved}]},true);
  assert.equal((await start(patch.data.rev,refresh)).status,409);
  assert.deepEqual((await read(patch.data.rev))[0],approved);
  console.log('PASS fresh audit protected original, preserved paid extractions on failure, then replaced atomically and blocked manual overwrite');
  const list=(await send({action:'list'},true)).data;
  assert.equal(list.bulkMarks,true);
  const cache=(await db.query("SELECT name,body FROM ce.sync_part WHERE name LIKE 'cache.%'")).rows
    .map(r=>({name:r.name,value:JSON.parse(r.body)}));
  let rev=list.rev;
  for(const edit of ['approve','delete','restore']){
    const marks=[];
    for(const {name,value} of cache){
      if(edit==='approve'&&value.approved)continue;
      if(edit==='approve')value.approved=true;
      if(edit==='delete'){value.deleted=true;value.omitted=true;}
      if(edit==='restore'){delete value.deleted;delete value.omitted;}
      const bulk=edit==='approve'&&marks.length>0;
      if(bulk)value.bulkApproved=true;
      marks.push({name,edit:bulk?'bulkApprove':edit,digest:sha(JSON.stringify(value))});
    }
    const rejected=marks.slice();
    rejected[marks.length-1]={...marks.at(-1),digest:sha('stale')};
    assert.equal((await send({action:'patch',changes:[],rev,marks:rejected},true)).status,409);
    const ok=await send({action:'patch',changes:[],rev,marks},true);
    assert.equal(ok.status,200);
    assert.equal(+ok.data.rev,+rev+1);
    assert.equal(Object.keys(ok.data.digests).length,marks.length);
    rev=ok.data.rev;
    const after=(await db.query("SELECT body FROM ce.sync_part WHERE name LIKE 'cache.%'")).rows.map(r=>JSON.parse(r.body));
    assert.equal(after.length,720);
    assert.equal(after.filter(r=>r.bulkApproved).length,718);
    assert.ok(after.every(r=>r.approved&&r.items.length===1&&!!r.deleted===(edit==='delete')&&!!r.omitted===!!r.deleted));
  }
  console.log('PASS 720 cache blocks across atomic approve, delete, restore and rollback on stale edits');
  revision=6;
  const evidence={...one,settings:{...one.settings,repairEvidence:true,fill:true}};
  assert.equal((await start(rev,evidence)).status,409);
  const clean={...afterRetry[0],approved:false};
  const write=async block=>{
    const out=await send({action:'patch',rev,changes:[{name:'cache.'+units[0].hash,value:block}]},true);
    assert.equal(out.status,200);
    rev=out.data.rev;
  };
  await write(clean);
  assert.equal((await start(rev,evidence)).status,409);
  const original=clean.items[0];
  const damaged={...clean,items:[{...original,name:'保留的原有字段',legacy:'opaque original'},
    {...original,name:'引文偏差',quote:'不在原文'},
    {...original,name:'未填结果',result:''},
    {...original,kind:'relation',people:['甲'],name:'待考关系'}]};
  await write({...damaged,edited:true});
  assert.equal((await start(rev,evidence)).status,409);
  await write({...damaged,reviewed:false});
  assert.equal((await start(rev,evidence)).status,409);
  await write(damaged);
  invalid=true;
  assert.equal((await start(rev,evidence)).status,200);
  const badAudit=await done();
  assert.equal(badAudit.job.failed,1);
  assert.deepEqual((await read(badAudit.rev))[0],damaged);
  invalid=false;
  assert.equal((await start(badAudit.rev,evidence)).status,200);
  const audited=await done();
  assert.equal(audited.job.calls,1);assert.equal(audited.job.dispatched.extract,undefined);
  assert.equal(audited.job.fixedItems,2);assert.equal(audited.job.unresolvedItems,1);
  const repairedBlock=(await read(audited.rev))[0];
  assert.equal(repairedBlock.items.length,damaged.items.length);
  assert.equal(repairedBlock.approved,false);
  assert.deepEqual(repairedBlock.items[0],damaged.items[0]);
  assert.deepEqual(repairedBlock.items[1],{...damaged.items[1],quote:units[0].body});
  assert.deepEqual(repairedBlock.items[2],{...damaged.items[2],result:'收到返程证明'});
  assert.deepEqual(repairedBlock.items[3],damaged.items[3]);
  assert.deepEqual(repairedBlock.evidenceRepair.unresolved,[4]);
  assert.match(repairedBlock.issues.join(' '),/手动核对/);
  console.log('PASS targeted evidence repair, preserved valid and unresolved items, staged draft reused on a failed review');
  await shutdown();
}
const docker=(...args)=>execFileSync('docker',args,{windowsHide:true,encoding:'utf8'}).trim();
const source=`
  import {registerSync} from './server/canon-memory/sync.mjs';
  import {registerJobs} from './server/canon-memory/jobs.mjs';
  import {createHash} from 'node:crypto';
  import {setTimeout as delay} from 'node:timers/promises';
  import pg from 'pg';
  import assert from 'node:assert/strict';
  const db=new pg.Pool({host:'/var/run/postgresql',user:'postgres',database:'postgres',max:4});
  const sha=x=>createHash('sha256').update(x).digest('hex');
  await db.query('CREATE SCHEMA ce');
  try{await (${exercise.toString()})(registerJobs,registerSync,db,sha);}
  finally{await db.end();}`;
const bundle=(await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',external:['pg'],write:false})).outputFiles[0].text;
const pg=docker('run','--pull=never','--rm','-d','--network','none','--tmpfs','/var/lib/postgresql/data',
  '-v','/var/run/postgresql','-e','POSTGRES_HOST_AUTH_METHOD=trust',process.env.CE_TEST_PG_IMAGE||'pgvector/pgvector:0.8.0-pg15-trixie');
assert.match(pg,/^[0-9a-f]{64}$/);
try{
  for(let i=0;i<80;i++){
    if(docker('exec',pg,'cat','/proc/1/comm')==='postgres'&&docker('exec',pg,'pg_isready','-U','postgres').includes('accepting'))break;
    await delay(200);
  }
  const result=execFileSync('docker',['run','--rm','--network','none','--volumes-from',pg,'-i','--pull=never','--entrypoint','node',
    process.env.CE_TEST_LUKER_IMAGE||'ghcr.io/funnycups/luker:dev','--input-type=module','-'],{encoding:'utf8',windowsHide:true,timeout:55000,input:bundle});
  console.log(result.trim());
}finally{docker('stop','-t','1',pg);}
