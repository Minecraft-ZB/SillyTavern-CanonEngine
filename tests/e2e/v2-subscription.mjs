// Published module with a simulated Luker host. No live credentials, chat saves or provider calls.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const pack=readFileSync('examples/demo/demo.canon.json','utf8');
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const folder=process.argv[3] || 'SillyTavern-WorldLoom';
const base='http://localhost/scripts/extensions/third-party/'+folder+'/dist/';
const browser=await chromium.launch();
try{
  const page=await browser.newPage(),errors=[];
  let binding;
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text().slice(0,160));});
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(url===base+'checkpoint.local.json')return binding?r.fulfill({json:binding}):r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:bundle});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div>'});
    return r.fulfill({json:[]});
  });
  async function load(state){
    await page.goto('http://localhost/');
    await page.evaluate(s=>{
      window.__canonNoInstallCheck=true;
      const callbacks=new Map();
      const on=(ev,fn)=>{if(!callbacks.has(ev))callbacks.set(ev,[]);callbacks.get(ev).push(fn);};
      window.emit=async(key,data)=>{for(const fn of callbacks.get(key)||[])await fn(data);};
      window.chatName='';
      const context=window.context={chatMetadata:{},chat:[{name:'Demo',mes:'Hello',extra:{}}],extensionSettings:s||{},
        eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on,makeFirst:on,removeListener(){}},
        characters:[{avatar:'Harbor.png'}],characterId:0,getCurrentChatId:()=>window.chatName,
        saveSettingsDebounced:()=>{window.persisted=JSON.parse(JSON.stringify(context.extensionSettings));},getRequestHeaders:()=>({})};
      window.SillyTavern={getContext:()=>context};
    },state);
    await page.addScriptTag({url:base+'index.js',type:'module'});
    await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
    await page.evaluate(()=>{
      const {host}=window.CanonEngine;
      host.packStore=undefined;host.memo=undefined;
      host.save=async()=>{host.getCampaign().saveToken='test';};
      host.lore.entries=async()=>[];
      window.openCopy=async(name,campaign,integrity)=>{
        window.chatName=name;
        context.chatMetadata={canonEngine:structuredClone(campaign),integrity};
        await emit('CHAT_CHANGED');
        return host.promptPolicy();
      };
      window.copy=async(name)=>{
        const target=file_name=>({avatar_url:'Harbor.png',file_name,is_group:false});
        await emit('CHAT_BRANCH_CREATED',{sourceTarget:target(chatName),targetTarget:target(name),branchName:name,mesId:0});
        return structuredClone(host.getCampaign());
      };
    });
  }
  await load();
  const root=await page.evaluate(async text=>{
    window.chatName='root';
    context.chatMetadata.integrity='first';
    await CanonEngine.engine.bind(text,{mode:'new',startTick:2000});
    return CanonEngine.host.getCampaign();
  },pack);
  assert.equal(await page.evaluate(()=>CanonEngine.host.promptPolicy().mode),'legacy');
  binding={version:1,scope:hash(['root',root.sessionId,root.branchId,root.packHash]),
    family:hash([root.sessionId,root.branchId,root.packHash]),character:hash('Harbor')};
  await load();
  assert.equal((await page.evaluate(c=>openCopy('root',c,'first'),root)).mode,'guided');
  const delayed=await page.evaluate(()=>copy('checkpoint'));
  await page.locator('#canon-engine-settings [data-act=prompts]').click();
  await page.selectOption('#cp-mode','character');
  await page.fill('#cp-note','keep the bell');
  await page.click('#ce-prompts [data-cmd=save]');
  await page.click('#ce-prompts [data-cmd=yes]');
  assert.equal(await page.evaluate(()=>CanonEngine.host.promptPolicy().mode),'character');
  const immediate=await page.evaluate(()=>copy('branch'));
  const saved=await page.evaluate(()=>window.persisted);
  await load(saved);
  const child=await page.evaluate(c=>openCopy('branch',c,'second'),immediate);
  assert.equal(child.mode,'character');
  assert.equal(child.rules.story.note,'keep the bell');
  const nested=await page.evaluate(()=>copy('nested'));
  assert.equal((await page.evaluate(c=>openCopy('nested',c,'third'),nested)).mode,'character');
  assert.equal((await page.evaluate(c=>openCopy('checkpoint',c,'fourth'),delayed)).mode,'guided');
  assert.equal((await page.evaluate(c=>openCopy('old',c,'fifth'),root)).mode,'legacy');
  assert.equal((await page.evaluate(c=>openCopy('root',c,'first'),root)).mode,'character');
  assert.deepEqual(errors,[]);
  console.log('Subscription bundle: optional local binding, settings reload, native branch, delayed checkpoint, nested branch, existing save and parent OK');
}finally{await browser.close();}
