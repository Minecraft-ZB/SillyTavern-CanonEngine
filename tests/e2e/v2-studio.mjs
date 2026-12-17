// Exercise the subscription bundle without using a real chat, server, book or model.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const base='http://localhost/scripts/extensions/third-party/SillyTavern-CanonEngine/dist/';
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:920}}),errors=[],uploaded=[];
const shot=async name=>{if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/'+name+'.png'});};
try{
  page.setDefaultTimeout(4500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(url===base+'checkpoint.local.json')return r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:bundle});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<html><head><meta charset="utf-8"></head><body><main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div></body></html>'});
    if(url.endsWith('/api/files/upload')){
      const {data,name}=r.request().postDataJSON();
      uploaded.push(Buffer.from(data,'base64').toString());
      return r.fulfill({json:{path:'user/files/'+name}});
    }
    return r.fulfill({json:[]});
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({path:'style.css'});
  await page.evaluate(()=>{
    window.__canonNoInstallCheck=true;
    window.calls=[];
    const context=window.context={chatMetadata:{},chat:[],extensionSettings:{},currentUser:{handle:'author'},
      mainApi:'openai',generateTaskSenders:{sendOpenAIRequest:async(kind,prompt,signal,opts)=>{
        calls.push({kind,prompt,opts});
        if(JSON.parse(prompt[1].content).timeReview)return JSON.stringify({day:10,time:'08:45',reason:'private-time-review'});
        if(window.failOnce){window.failOnce=false;return 'broken';}
        const creative=prompt[0].content.includes('根据用户的故事设想');
        return {choices:[{message:{content:JSON.stringify({events:[{
          title:creative?'修好航标灯':'阿久收到来信',day:creative?2:0,time:'08:30',when:creative?'':'第0天清晨',dayExact:!creative,timeExact:false,people:['阿久'],places:['港口'],
          course:creative?'阿久换下旧灯泡。':'阿久从信使手中接过信封。',result:creative?'灯塔重新亮起。':'阿久得知航标灯熄灭了。',quote:creative?'':'阿久收到了信'
        }]})}}]};
      }},
      eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(){},makeFirst(){},removeListener(){}},
      characters:[{avatar:'Harbor.png'}],characterId:0,getCurrentChatId:()=>window.chatName||'',
      saveSettingsDebounced(){},getRequestHeaders:()=>({})};
    window.SillyTavern={getContext:()=>context};
  });
  await page.addScriptTag({url:base+'index.js',type:'module'});
  await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
  const open=()=>page.locator('#canon-engine-settings [data-act=studio]').click();
  const dialog=page.locator('#ce-studio');
  const click=key=>dialog.locator('[data-do='+key+']').first().click();
  const confirm=name=>dialog.locator('.ws-layer').getByRole('button',{name,exact:true}).click();
  const pane=n=>dialog.locator('nav button[data-pane="'+n+'"]').click();
  const check=async()=>{
    const bad=await dialog.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#ws-events')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(bad,[]);
  };
  const modelCount=()=>page.evaluate(()=>calls.length);
  await open();await check();
  await page.fill('#ws-title','雾港来信');
  await click('add');
  await page.fill('#ws-event','码头封航');await page.fill('#ws-day','1');
  await page.fill('#ws-people','阿久、老船长');await page.fill('#ws-places','港口');
  await page.fill('#ws-course','老船长在码头挂出了停航的旗子。');await page.fill('#ws-result','船只留港。');
  await click('apply');await click('publish');await confirm('返回');
  await page.setInputFiles('#ws-file',{name:'雾港.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 海雾\n第0天清晨，港口起雾了。\n阿久收到了信。')});
  await click('extract');assert.equal(await modelCount(),0);
  await confirm('开始整理');
  await dialog.locator('.ws-node em').waitFor();
  await click('publish');assert.match(await dialog.locator('footer').innerText(),/待核对/);
  await dialog.locator('.ws-node').first().click();await check();await shot('proof');
  assert.match(await dialog.locator('.ws-audit').innerText(),/日期 · 原文.*时刻 · AI 推定/);
  await click('audit');assert.equal(await modelCount(),1);await confirm('开始检修');
  await dialog.getByText(/private-time-review/).waitFor();
  assert.equal(await page.inputValue('#ws-time'),'08:30');
  await confirm('采纳到草稿');
  assert.equal(await page.inputValue('#ws-time'),'08:45');
  await click('source');await confirm('返回');await click('review');await confirm('确认这 1 条');
  await page.selectOption('#ws-method','write');
  await page.fill('#ws-text','第二天修复航标灯');await click('paste');
  await page.evaluate(()=>window.failOnce=true);
  await click('extract');await confirm('开始整理');await click('retry');await confirm('开始整理');
  await dialog.locator('.ws-node em').click();await click('apply');
  assert.equal(await dialog.locator('.ws-node').count(),3);
  assert.deepEqual(await page.evaluate(()=>calls.map(c=>JSON.parse(c.prompt[1].content).body??'review')),['第一章 海雾\n第0天清晨，港口起雾了。\n阿久收到了信。','review','第二天修复航标灯','第二天修复航标灯']);
  assert.deepEqual(await page.evaluate(()=>calls.map(c=>!!JSON.parse(c.prompt[1].content).timeReview)),[false,true,false,false]);
  await page.selectOption('#ws-rel','motivates');await click('link');
  await click('publish');await confirm('预览世界线');
  await page.locator('.canon-graph-panel [data-act=preview-exit]').click();
  await page.waitForSelector('#ce-studio[open]');
  assert.equal(await dialog.locator('.ws-node').count(),3);
  await page.selectOption('#ws-model','flash');await page.selectOption('#ws-count','16');
  await click('save');await confirm('确认保存');await click('close');
  await open();await click('load');await confirm('本机草稿');await confirm('继续编辑');
  assert.equal(await page.inputValue('#ws-model'),'flash');
  assert.equal(await page.inputValue('#ws-count'),'16');
  assert.equal(await page.inputValue('#ws-method'),'write');
  await page.selectOption('#ws-model','story');
  await page.selectOption('#ws-filter','estimate');assert.equal(await dialog.locator('.ws-node').count(),2);
  await page.selectOption('#ws-filter','all');
  await check();await shot('desktop');
  for(const [width,height] of [[390,844],[320,568],[844,390]]){
    await page.setViewportSize({width,height});
    for(const n of [0,1,2]){
      await pane(n);await check();
      if(width===390)await shot('phone'+n);
    }
  }
  await page.setViewportSize({width:390,height:844});await pane(1);
  await dialog.locator('.ws-node').first().click();
  await page.fill('#ws-event','晨雾中的信');await click('apply');await click('publish');await check();
  await confirm('存入历史包库');await confirm('返回');
  assert.equal(uploaded.length,1);
  const pack=JSON.parse(uploaded[0]);
  assert.equal(pack.title,'雾港来信');assert.equal(pack.events.length,3);
  assert.equal(pack.edges.length,1);assert.equal(pack.entities.length,4);
  assert.ok(pack.events.some(e=>e.title==='晨雾中的信'));assert.ok(!uploaded[0].includes('港口起雾了'));
  assert.deepEqual(await page.evaluate(()=>context.chatMetadata),{});
  assert.equal(await modelCount(),4);
  assert.doesNotMatch(uploaded[0],/private-time-review|AI 推定|timeReview|checks|自动补时/);
  assert.deepEqual(pack.events.find(e=>e.title==='晨雾中的信').when.earliest,{day:0,minute:525});
  await click('close');await confirm('放弃并继续');
  const reopen=async()=>{
    await open();
    await page.setInputFiles('#ws-file',{name:'demo.canon.json',mimeType:'application/json',buffer:Buffer.from(uploaded[0])});
    await dialog.locator('.ws-node').first().waitFor({state:'attached'});
  };
  await reopen();await pane(1);
  assert.equal(await dialog.locator('.ws-node .ws-clock').count(),2);
  await click('close');
  await page.evaluate(()=>context.currentUser.handle='other-author');
  await reopen();await pane(1);
  assert.equal(await dialog.locator('.ws-node .ws-clock').count(),0);
  await click('close');
  await page.evaluate(()=>context.currentUser.handle='author');
  const bound=await page.evaluate(async text=>{
    window.chatName='test';context.chatMetadata.integrity='test';
    const {engine,host}=CanonEngine;
    host.packStore=undefined;host.memo=undefined;
    host.save=async()=>{host.getCampaign().saveToken='test';};
    host.lore.entries=async()=>[];
    await engine.bind(text,{mode:'new',startTick:0});
    return host.getCampaign()?.packVersion;
  },uploaded[0]);
  assert.equal(bound,'1.0.0');
  assert.deepEqual(errors,[]);
  console.log('PASS studio: manual, TXT, AI review, retry, creative, link, preview, resume, phone edit, upload and bind with no lore');
}catch(e){
  console.error(errors,await page.locator('#ce-studio footer,.ws-layer:not([hidden])').allTextContents());
  await shot('error');throw e;
}finally{await browser.close();}
