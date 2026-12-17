// Run with local images only, no network, host mounts, existing DB, user data or paid calls.
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true}).trim();
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const old=readFileSync(process.env.CANON_PREVIOUS_BUNDLE||'dist/index.js','utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const binding={version:1,scope:sha('chat'),family:sha('family'),character:sha('character')};
const card=sha('card/Test.png');
const browser=await chromium.launch();
const pg=docker('run','--pull=never','--rm','-d','--network','none','--tmpfs','/var/lib/postgresql/data',
  '-v','/var/run/postgresql','-e','POSTGRES_HOST_AUTH_METHOD=trust',process.env.CE_TEST_PG_IMAGE||'pgvector/pgvector:0.8.0-pg15-trixie');
assert.match(pg,/^[0-9a-f]{64}$/);
let runner;
const errors=[],pages=[];
try{
  for(let n=0;n<80;n++){
    if(docker('exec',pg,'cat','/proc/1/comm')==='postgres'&&docker('exec',pg,'pg_isready','-U','postgres').includes('accepting'))break;
    await delay(200);
  }
  const jobs=process.env.CE_BACKGROUND_TEST==='1';
  const source=jobs?(await build({entryPoints:['tests/e2e/background-server.mjs'],bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text:readFileSync('server/canon-memory/sync.mjs','utf8');
  const harness=`
    import pg from 'pg';
    import {createInterface} from 'node:readline';
    let handler;
    const db=new pg.Pool({host:'/var/run/postgresql',user:'postgres',database:'postgres',max:4});
    await db.query('CREATE SCHEMA ce');
    for await(const line of createInterface({input:process.stdin})){
      if(!handler){
        const {testService,registerSync}=await import('data:text/javascript;base64,'+line);
        if(testService)handler=testService(db);
        else registerSync({post:(_,fn)=>handler=fn},db,{owner:'reader'});
        continue;
      }
      const {id,body,handle}=JSON.parse(line);
      const result={id,status:200};
      const res={set(){},status(s){result.status=s;return res;},sendStatus(s){res.status(s);res.json({});},json(json){console.log(JSON.stringify({...result,json}));}};
      if(body.action==='simulateLostBrowser'){
        await db.query("UPDATE ce.sync_head SET expires=clock_timestamp()-interval '1 minute' WHERE space=$1",[body.space]);res.json({});continue;
      }
      handler({body,user:{profile:{handle},directories:{chats:'fake'}}},res);
    }
    await db.end();`;
  const js=harness;
  runner=spawn('docker',['run','--rm','--network','none','--volumes-from',pg,'-i','--pull=never','--entrypoint','node',
    process.env.CE_TEST_LUKER_IMAGE||'ghcr.io/funnycups/luker:dev','--input-type=module','-e',js],{windowsHide:true});
  runner.stdin.write(Buffer.from(source).toString('base64')+'\n');
  runner.stderr.on('data',b=>process.stderr.write(b.toString().slice(-1200)));
  let seq=0;const pending=new Map();
  createInterface({input:runner.stdout}).on('line',l=>{const r=JSON.parse(l);pending.get(r.id)?.(r);pending.delete(r.id);});
  function rpc(body,handle='reader'){
    return new Promise((resolve,reject)=>{
      const id=++seq,t=setTimeout(()=>reject(Error('sync test timed out '+id)),9000);
      pending.set(id,r=>{clearTimeout(t);resolve(r);});
      runner.stdin.write(JSON.stringify({id,body,handle})+'\n');
    });
  }
  const space=sha('test'),progress={stage:'read',total:2,done:0},keys=['extract:'+sha('x')];
  const call=(action,more={})=>rpc({action,space,rev:'0',...more});
  assert.equal((await rpc({space,action:'list'},'intruder')).status,403);
  const firstJob=jobs?rpc({jobs:true,action:'list'}):null;
  const pair=await Promise.all([call('claim',{progress}),call('claim',{progress})]);
  if(firstJob)assert.equal((await firstJob).status,200);
  assert.deepEqual(pair.map(p=>p.status).sort(),[200,409]);
  const {token}=pair.find(r=>r.status===200).json;
  assert.equal((await call('reserve',{token,keys})).status,200);
  assert.equal((await call('patch',{changes:[]})).status,409);
  await call('simulateLostBrowser');
  const fence=(await call('list')).json;
  assert.deepEqual(fence.pending,keys);
  const takeover=(await call('claim',{progress})).json;
  assert.equal((await call('renew',{token})).status,409);
  assert.equal((await call('reserve',{token:takeover.token,keys})).status,409);
  assert.equal((await call('patch',{token,changes:[]})).status,409);
  assert.equal((await call('release',{token:takeover.token})).status,200);
  assert.equal((await call('ack',{keys,fences:fence.fences})).status,200);
  assert.equal((await call('claim',{progress})).status,409);
  assert.equal((await rpc({action:'patch',rev:'0',space:'user',changes:[{name:'atlas.global',value:{apiKey:'invalid'}}]})).status,400);
  console.log('SQL · owner, concurrent claim, abandoned reservation, expired writer, manual acknowledgement, stale plan OK');
  async function device(width,legacy=false){
    const page=await browser.newPage({viewport:{width,height:900}});pages.push(page);
    page.setDefaultTimeout(6500);page.on('pageerror',e=>errors.push(e.message));
    let bound=!legacy,fail=false;
    await page.route('**/*',async r=>{
      const url=r.request().url();
      if(url.endsWith('/sync')||url.endsWith('/jobs')){
        if(fail)return r.abort();
        const {json,status}=await rpc({...r.request().postDataJSON(),jobs:url.endsWith('/jobs')});return r.fulfill({status,json});
      }
      if(url.endsWith('/checkpoint.local.json'))return bound?r.fulfill({json:binding}):r.fulfill({status:404});
      if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:url.endsWith('/index.js')?(bound?bundle:old):'export {}'});
      if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div>'});
      return r.fulfill({status:404});
    });
    const a=page.locator('#ce-atlas'),field=k=>a.locator('#at-'+k);
    const click=k=>a.locator('[data-do='+k+']').click();
    const wait=re=>a.locator('footer span').filter({hasText:re}).waitFor();
    const settings=async()=>{
      await wait(/扫描完成/);
      // A legacy bundle used for the migration test has no collapsible settings.
      if(bound||await a.locator('.at-config').count()){
        await a.locator('.at-config:has(#at-size) > summary').click();
        await a.locator('.at-config:has(#at-recovery) > summary').click();
      }
    };
    const boot=async()=>{
      if(page.url()==='about:blank')await page.goto('http://localhost/');else await page.reload();
      await page.addStyleTag({path:'style.css'});
      await page.evaluate(jobs=>{
        window.__canonNoInstallCheck=true;window.calls=[];
        const c={currentUser:{handle:'reader'},chat:[],extensionSettings:{},chatMetadata:{},characterId:0,mainApi:'openai',
          characters:[{avatar:'Test.png',name:'雾港',data:{extensions:{world:'港口'}}}],
          loadWorldInfo:async()=>({entries:Array.from({length:12},(_,i)=>({
            uid:i+1,comment:'人物 · 船主'+i,
            // Background test proposes a chain. Give each link an explicit, verifiable cause.
            content:(jobs&&i?'因为人物 · 船主'+(i-1)+'介绍，':'')+'船主'+i+'在雾港登记了新船。'
          }))}),
          getRequestHeaders:()=>({'Content-Type':'application/json'}),saveSettingsDebounced(){},getCurrentChatId:()=>'',
          eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(){},makeFirst(){},removeListener(){}},
          generateTaskSenders:{sendOpenAIRequest:async(kind,prompt)=>{
            const rows=JSON.parse(prompt[1].content),review=prompt[0].content.includes('独立终审');
            window.calls.push([review?'review':'extract',rows.length]);
            if(window.hold&&review)await new Promise(resolve=>window.release=resolve);
            return JSON.stringify(review?{reviews:rows.map(({id})=>({id,issues:[]}))}:
              {entries:rows.map(({id,title,body})=>({id,items:[{kind:'person',name:title,text:body,quote:body}]}))});
          }}};
        if(jobs)Object.assign(c,{chatCompletionSettings:{chat_completion_source:'openai'},getChatCompletionModel:()=> 'sim'});
        window.SillyTavern={getContext:()=>c};
      },jobs);
      await page.addScriptTag({url:'http://localhost/dist/index.js',type:'module'});
      await page.locator('#canon-engine-settings [data-act=studio]').click();
      await page.locator('#ce-studio [data-do=atlas]').click();await settings();
    };
    const refresh=async()=>{if(await a.locator('nav').isVisible())await a.locator('[data-pane="0"]').click();const el=await a.elementHandle();await click('sync');await el.waitForElementState('hidden');await settings();};
    const confirm=async()=>{const el=await a.elementHandle();await click('yes');await el.waitForElementState('hidden');await settings();};
    await boot();
    return {page,a,field,click,wait,boot,refresh,confirm,calls:()=>page.evaluate(()=>calls),offline:()=>fail=true,upgrade:()=>{bound=true;return boot();}};
  }
  if(jobs){
    await (await import('./v2-background.mjs')).exercise({device,rpc,space:card,sha});
    assert.deepEqual(errors,[]);
  }else{
  const pc=await device(1440,true);
  await pc.field('size').selectOption('small');await pc.field('parallel').fill('32');await pc.field('limit').fill('1');
  await pc.click('omit');await pc.click('yes');await pc.wait(/已排除/);
  await pc.page.evaluate(()=>{localStorage.setItem(Object.keys(localStorage).find(k=>k.includes('atlas.card.')).split('atlas.card.')[0]+'graph',JSON.stringify({light:false}));});
  const legacyKeys=await pc.page.evaluate(async()=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('canon-world-studio-v1');r.onsuccess=()=>resolve(r.result);});
    const tx=db.transaction('drafts','readwrite'),store=tx.objectStore('drafts');
    const keys=await new Promise(resolve=>{const r=store.getAllKeys();r.onsuccess=()=>resolve(r.result);});
    const key=keys.find(k=>k.startsWith('atlas-v1:')),id='a'.repeat(64);
    const old={['scout-v1:'+key]:{[id]:{stamp:'s',links:[],quote:'曾经的引文'}},['atlas-failed:'+key]:[id],
      ['dates:'+key.split(':')[1]+':'+id]:{ev:{day:'manual',clock:'inferred'}}};
    for(const [k,v] of Object.entries(old))store.put(v,k);
    await new Promise(resolve=>tx.oncomplete=resolve);db.close();return old;
  });
  await pc.upgrade();
  await pc.click('clear');await pc.click('yes');await pc.wait(/本机还有未核对/);
  assert.match(await pc.field('result').textContent(),/排除 1 段/);
  await pc.click('migrate');await pc.a.locator('.ws-message').waitFor();
  assert.match(await pc.a.locator('.ws-message').innerText(),/提取 1 段/);
  assert.match(await pc.a.locator('.ws-message').innerText(),/粗读 1 段 · 失败 1 段/);
  assert.match(await pc.a.locator('.ws-message').innerText(),/时间标记 1 份/);
  assert.equal((await rpc({action:'list',space:card})).json.parts.length,0);
  await pc.confirm();
  assert.equal(await pc.field('parallel').inputValue(),'32');
  const phone=await device(390);
  assert.equal(await phone.field('parallel').inputValue(),'32');
  const recovered=await phone.page.evaluate(async keys=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('canon-world-studio-v1');r.onsuccess=()=>resolve(r.result);});
    const store=db.transaction('drafts').objectStore('drafts'),out={};
    await Promise.all(keys.map(k=>new Promise(resolve=>{const r=store.get(k);r.onsuccess=()=>{out[k]=r.result;resolve();};})));
    db.close();return out;
  },Object.keys(legacyKeys));
  assert.deepEqual(recovered,legacyKeys);
  assert.match(await phone.field('result').textContent(),/排除 1 段/);
  assert.equal(await phone.a.locator('.ws-input').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  await pc.page.evaluate(()=>window.hold=true);
  await pc.click('run');await pc.click('yes');await pc.page.waitForFunction(()=>!!window.release);
  await phone.click('run');await phone.click('yes');await phone.wait(/另|更新/);
  assert.deepEqual(await phone.calls(),[]);
  await phone.refresh();assert.match(await phone.field('sync-text').innerText(),/其他设备/);
  await pc.page.evaluate(()=>window.release());await pc.wait(/本轮终审完成/);
  await phone.refresh();
  assert.match(await phone.field('result').textContent(),/终审 5/);
  await phone.click('run');await phone.click('yes');await phone.wait(/本轮终审完成/);
  assert.deepEqual(await phone.calls(),[['extract',5],['review',5]]);
  await pc.refresh();assert.match(await pc.field('result').textContent(),/终审 10/);
  await pc.page.evaluate(()=>{window.hold=true;window.release=null;});
  await pc.click('run');await pc.click('yes');await pc.page.waitForFunction(()=>!!window.release);
  await pc.page.close();await rpc({action:'simulateLostBrowser',space:card});
  await phone.refresh();assert.match(await phone.field('sync-text').innerText(),/隔离/);
  assert.equal(await phone.a.locator('[data-do=run]').isDisabled(),true);
  await phone.click('uncertain');await phone.confirm();
  await phone.click('run');await phone.click('yes');await phone.wait(/本轮终审完成/);
  assert.deepEqual(await phone.calls(),[['extract',5],['review',5],['review',1]]);
  await phone.a.locator('[data-pane="0"]').click();await phone.field('parallel').fill('7');await phone.page.waitForTimeout(200);
  const next=await device(1440);
  assert.equal(await next.field('parallel').inputValue(),'7');
  await phone.field('parallel').fill('9');
  await phone.page.waitForTimeout(250);
  await next.field('parallel').fill('8');await next.page.waitForTimeout(250);await next.refresh();
  assert.match(await next.field('sync-text').innerText(),/冲突/);
  assert.equal(await next.field('parallel').inputValue(),'8');
  await next.click('keepRemote');await next.confirm();
  assert.equal(await next.field('parallel').inputValue(),'9');
  await next.click('retry');await next.click('yes');await next.wait(/重新排队/);
  next.offline();await next.click('run');await next.click('yes');await next.wait(/无法核对/);
  assert.deepEqual(await next.calls(),[]);assert.deepEqual(errors,[]);
  console.log('PASS real PostgreSQL · desktop → phone → desktop, interrupted review quarantine, no duplicate sends, offline block');
  }
}catch(e){
  for(const p of pages)if(!p.isClosed())console.log(await p.locator('#at-sync-text,#at-job-warning,#at-job-label,#at-job-message,#at-job-log,#at-result,#ce-atlas footer span').allTextContents());
  console.log(errors);throw e;
}finally{
  await browser.close();
  if(runner&&runner.exitCode===null){const done=once(runner,'close');runner.stdin.end();await done;}
  docker('stop','-t','1',pg);
}
