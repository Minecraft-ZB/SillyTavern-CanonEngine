// Synthetic browser only. Optional real previous bundle exercises a two-version upgrade.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const previous=process.env.CANON_PREVIOUS_BUNDLE;
let code=previous?readFileSync(previous,'utf8'):bundle;
const browser=await chromium.launch(),page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[],requests=[];
try{
  page.setDefaultTimeout(4500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div>'});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:url.endsWith('/index.js')?code:'export {}'});
    if(url.includes('/generate')||url.includes('canon-memory'))requests.push(url);
    return r.fulfill({status:404});
  });
  const a=page.locator('#ce-atlas'),field=k=>a.locator('#at-'+k),click=k=>a.locator('[data-do='+k+']').click();
  const scope=v=>field('pref-scope').selectOption(v);
  const open=async()=>{
    await page.locator('#ce-studio [data-do=atlas]').click();
    await a.locator('footer').getByText(/扫描完成/).waitFor();
    if(code===bundle){
      await a.locator('.at-config:has(#at-size) > summary').click();
      await a.locator('.at-config:has(#at-pref-scope) > summary').click();
    }
  };
  const boot=async(avatar='A.png',handle='author',connected=true)=>{
    if(page.url()==='about:blank')await page.goto('http://localhost/');else await page.reload();
    await page.addStyleTag({path:'style.css'});
    await page.evaluate(({avatar,handle,connected})=>{
      window.__canonNoInstallCheck=true;
      const context={currentUser:{handle},chatMetadata:{},chat:[],extensionSettings:{},characterId:0,mainApi:'openai',
        characters:[{avatar,name:'雾港',data:{extensions:{world:'港口'}}}],
        loadWorldInfo:async()=>({entries:[1,2].map(uid=>({uid,comment:'船主'+uid,content:'船主'+uid+'在雾港登记了新船。'}))}),
        ConnectionManagerRequestService:{getSupportedProfiles:()=>connected?[{id:'one',api:'deepseek',mode:'cc',model:'deepseek-flash',name:'演示'}]:[]},
        eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(){},makeFirst(){},removeListener(){}},
        getCurrentChatId:()=>'',saveSettingsDebounced(){},getRequestHeaders:()=>({})};
      window.SillyTavern={getContext:()=>context};
    },{avatar,handle,connected});
    await page.addScriptTag({url:'http://localhost/extension/dist/index.js',type:'module'});
    await page.locator('#canon-engine-settings [data-act=studio]').click();await open();
  };
  const db=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
    const q=indexedDB.open('canon-world-studio-v1',1);
    q.onerror=()=>reject(q.error);
    q.onsuccess=()=>{
      const store=q.result.transaction('drafts').objectStore('drafts'),keys=store.getAllKeys(),values=store.getAll();
      store.transaction.oncomplete=()=>{q.result.close();resolve(JSON.stringify([keys.result,values.result]));};
    };
  }));
  const values=async expected=>{
    for(const [k,v] of Object.entries(expected))
      assert.equal(typeof v==='boolean'?await field(k).isChecked():await field(k).inputValue(),typeof v==='boolean'?v:String(v),k);
  };
  await boot();
  await field('size').selectOption('wide');
  await a.locator('.at-channel summary').click();
  await field('tools-scout').uncheck();
  await field('effort-review').selectOption('high');
  await field('prefix-extract').fill('逐段对照');
  if(previous){await click('saveChannel');await a.locator('footer').getByText(/已在本机保存/).waitFor();}
  await click('omit');await click('yes');await a.locator('footer').getByText(/本段已排除/).waitFor();
  const before=await db();
  assert.match(before,/已由你手动排除/);
  if(previous)assert.match(before,/atlas-channels:/);
  code=bundle;
  await boot();
  const old={size:'wide','tools-scout':false,'effort-review':'high','prefix-extract':'逐段对照'};
  await values(old);
  await scope('global');
  await field('model').selectOption('profile:one');await field('parallel').fill('8');
  await field('limit').fill('64');await field('audit').fill('1');await field('merge').fill('16');
  await scope('card');await values({...old,model:'profile:one',parallel:8,limit:64});
  await field('parallel').fill('32');await field('limit').fill('48');await field('review').selectOption('flash');
  await a.locator('.at-safety summary').click();
  await field('usd').fill('0.35');await field('timeout').fill('650');await field('retries').fill('0');
  await field('split').uncheck();await field('limitAll').check();
  const current={...old,model:'profile:one',review:'flash',parallel:32,limit:48,audit:1,merge:16,usd:0.35,timeout:650,retries:0,split:false,limitAll:true};
  await boot();await values(current);assert.equal(await field('limit').isDisabled(),true);
  await scope('once');await field('parallel').fill('71');await field('size').selectOption('small');
  await click('close');await open();await values(current);
  await field('parallel').fill('0');assert.match(await field('pref-note').innerText(),/未保存/);
  await boot();await values(current);
  await a.locator('.at-prefs summary').click();
  const download=page.waitForEvent('download');await click('exportPrefs');
  const file=readFileSync(await (await download).path(),'utf8'),payload=JSON.parse(file);
  assert.doesNotMatch(file,/船主|author|A\.png|secret_id|已由你手动排除/);
  assert.equal(payload.settings.parallel,32);
  await boot('B.png');await values({model:'profile:one',parallel:8,limit:64,review:'story',size:'quality','prefix-extract':''});
  await a.locator('.at-prefs summary').click();
  const upload=obj=>field('pref-file').setInputFiles({name:'settings.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))});
  await upload({...payload,settings:{...payload.settings,retries:6}});
  await a.locator('footer').getByText(/未导入/).waitFor();await values({parallel:8});
  await upload(payload);await click('back');await values({parallel:8});
  await upload(payload);await click('yes');await values(current);
  await click('resetPrefs');await click('yes');await values({parallel:8,limit:64});
  await boot('A.png','guest');await values({model:'story',parallel:3,limit:12});
  await boot('A.png','author',false);await values(current);
  assert.match(await field('pref-note').innerText(),/连接不可用/);
  await click('run');await a.locator('footer').getByText(/有效连接/).waitFor();
  await boot();await values(current);assert.equal(await db(),before);
  await a.locator('.at-prefs summary').click();
  for(const [width,height] of [[320,568],[390,844],[1440,900]]){
    await page.setViewportSize({width,height});
    await a.locator('.at-prefs').evaluate(e=>e.scrollIntoView({block:'start'}));
    assert.ok(await a.locator('.ws-input').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/prefs-'+width+'.png'});
  }
  await click('resetPrefs');await click('yes');
  await boot();await values({model:'profile:one',parallel:8,size:'quality','prefix-extract':''});
  assert.equal(await db(),before);
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw Error('quota');};});
  await field('parallel').fill('20');assert.match(await field('pref-note').innerText(),/无法保存/);
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  console.log('PASS settings · '+(previous?'previous bundle → new bundle':'reload')+' · cache identical, profiles, scopes, users, export, import, reset, quota, mobile');
}catch(e){console.log(errors,await aFooter());throw e;}finally{await browser.close();}
async function aFooter(){return page.locator('dialog footer').allTextContents();}
