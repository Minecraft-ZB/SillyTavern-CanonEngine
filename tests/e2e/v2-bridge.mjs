// Isolated browser with fake message variables and no model or database transport.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const base='http://localhost/scripts/extensions/third-party/SillyTavern-CanonEngine/dist/';
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:940}}),errors=[],writes=[];
const shot=async name=>{if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/'+name+'.png'});};
try{
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(r.request().method()==='POST')writes.push(url);
    if(url===base+'checkpoint.local.json')return r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:readFileSync(process.argv[2]||'dist/index.js','utf8')});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<html><head><meta charset="utf-8"></head><body><main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div></body></html>'});
    return r.fulfill({json:[]});
  });
  async function load(state){
    await page.goto('http://localhost/');
    await page.addStyleTag({content:readFileSync('style.css','utf8')});
    await page.evaluate(saved=>{
      window.__canonNoInstallCheck=true;
      window.nameOfChat='';
      const events=new Map();
      const on=(k,f)=>events.set(k,[...events.get(k)||[],f]);
      window.emit=async k=>{for(const f of events.get(k)||[])await f();};
      const mes='<status>💰持有金钱: 63 枚银币\n💼行囊: 旧地图、护符\n⚡️体力: 77%</status><航海日志>地点：避风港</航海日志>';
      const context=window.context={chatMetadata:{},chat:[{name:'守塔人',mes,swipe_id:0,swipes:[mes,'港口的晨雾。'],extra:{},
        variables:[{stat_data:{旅人:{钱包:726,体力:[81,'每晚恢复'],物品:{钥匙:{数量:2},旧书:{数量:1}}},密码:'private-password'},天气:'晴朗'},
          {stat_data:{旅人:{钱包:518}}}]}],extensionSettings:saved||{},
        eventTypes:new Proxy({},{get:(_,k)=>k}),eventSource:{on,makeFirst:on,removeListener(){}},
        characters:[{name:'雾港航海记',avatar:'harbor.png'}],characterId:0,getCurrentChatId:()=>nameOfChat,
        saveSettingsDebounced:()=>window.saved=structuredClone(context.extensionSettings),getRequestHeaders:()=>({})};
      window.SillyTavern={getContext:()=>context};
    },state);
    await page.addScriptTag({url:base+'index.js',type:'module'});
    await page.waitForFunction(()=>window.CanonEngine?.host?.cardBridge);
    await page.evaluate(()=>window.nameOfChat='Harbor');
  }
  const d=page.locator('#ce-bridge');
  const open=()=>page.locator('#canon-engine-settings [data-act=bridge]').click();
  const op=k=>d.locator('[data-do='+k+']').click();
  const select=key=>d.locator('#cb-list button').filter({hasText:key}).first().click();
  const read=()=>page.evaluate(()=>window.CanonEngine.host.cardBridge());
  const check=async()=>{
    assert.deepEqual(await d.boundingBox(),{x:0,y:0,...page.viewportSize()});
    const bad=await d.evaluate(x=>[x,...x.querySelectorAll('header,main,section,nav,.cb-id,footer,.cb-two,article,.cb-layer')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(bad,[]);
  };
  await load();
  const original=await page.evaluate(()=>JSON.stringify(context.chat));
  await open();assert.equal(await read(),undefined);
  assert.doesNotMatch(await d.innerText(),/private-password/);
  await d.locator('summary').click();await d.locator('#cb-tag').fill('航海日志');await op('detect');await d.locator('summary').click();
  await select('/地点');await select('/旅人/钱包');await select('/行囊');await select('/旅人/体力/0');
  await d.locator('[data-owner=money]').selectOption('card');
  await d.locator('[data-row="1"] [data-key=share]').check();
  await d.locator('[data-row="3"] [data-key=label]').fill('体力');
  await d.locator('#cb-enable').check();
  const top=()=>d.locator('section').evaluateAll(async xs=>{
    xs.forEach(x=>x.scrollTop=0);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  await top();await check();await shot('bridge-desktop');
  await op('save');assert.equal(await read(),undefined);
  assert.match(await d.locator('.cb-check').innerText(),/模型共享 1 项/);await op('back');
  for(const [width,height] of [[320,568],[844,390],[390,844]]){
    await page.setViewportSize({width,height});
    for(const i of [0,1]){
      await d.locator('nav button').nth(i).click();await top();await check();
      if(width===390)await shot('bridge-mobile-'+i);
    }
    await op('save');await check();await op('back');
  }
  await op('save');await op('confirm');
  const b=await read();assert.equal(b.money,true);assert.equal(b.items,false);
  assert.match(b.context,/726/);assert.doesNotMatch(b.context,/体力|旧地图|避风港/);
  assert.equal(original,await page.evaluate(()=>JSON.stringify(context.chat)));
  const state=await page.evaluate(()=>window.saved);
  assert.doesNotMatch(JSON.stringify(state),/private-password|726|旧地图|避风港/);
  await op('close');await load(state);
  assert.deepEqual(await read(),b);
  await open();await page.evaluate(()=>{const m=context.chat[0];m.swipe_id=1;m.mes=m.swipes[1];});
  await op('refresh');assert.match(await d.innerText(),/第 2 个回复/);
  const other=await read();assert.match(other.context,/518/);
  assert.doesNotMatch(JSON.stringify(other),/旧地图|726|避风港/);
  await op('save');await page.evaluate(()=>context.chat[0].variables[1].stat_data.旅人.钱包=519);
  await op('confirm');assert.match(await d.locator('[role=status]').innerText(),/变化/);
  await page.evaluate(async()=>{window.nameOfChat='Harbor - Branch';await emit('CHAT_CHANGED');});
  await d.waitFor({state:'detached'});
  assert.match((await read()).context,/519/);
  await page.evaluate(()=>context.characters[0].avatar='other.png');
  assert.equal(await read(),undefined);
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
  console.log('bridge ok · scoped settings, dual sources, opt-in sharing, stale preview, branch, swipe, reload, 4 viewports');
}catch(e){
  console.log(errors,await page.locator('dialog [role=status]').allTextContents());
  await shot('bridge-failed');throw e;
}finally{await browser.close();}
