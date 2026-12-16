// Isolated synthetic character, books, chat, two model stages and database transport.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const base='http://localhost/scripts/extensions/third-party/SillyTavern-CanonEngine/dist/';
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:920}}),errors=[];
let saved;
const shot=async name=>{if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/'+name+'.png'});};
try{
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(url===base+'checkpoint.local.json')return r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:bundle});
    if(url.endsWith('/world-info.js'))return r.fulfill({contentType:'text/javascript',body:"export const world_info={charLore:[{name:'Harbor',extraBooks:['航线图']}]},selected_world_info=['不相关全局书']"});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<html><head><meta charset="utf-8"></head><body><main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div></body></html>'});
    if(url.endsWith('/api/plugins/canon-memory/atlas')){
      const {action,card,text}=r.request().postDataJSON();
      assert.match(card,/^[0-9a-f]{64}$/);
      if(action==='read')return r.fulfill({json:{text:saved}});
      saved=text;
      return r.fulfill({json:{digest:createHash('sha256').update(JSON.stringify(text)).digest('hex')}});
    }
    return r.fulfill({json:[]});
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({path:'style.css'});
  await page.evaluate(()=>{
    window.__canonNoInstallCheck=true;window.calls=[];window.books=[];window.failOnce=true;
    const context=window.context={chatMetadata:{world_info:'不相关聊天书'},chat:[],extensionSettings:{},currentUser:{handle:'author'},
      loadWorldInfo:async name=>({entries:name==='船坞'?[
        {uid:1,comment:'人物 · 守灯人',key:['守灯人'],content:'守灯人总戴蓝帽。<%_ if(getvar("stat_data.群岛.声望") >= 30){ _%>他曾是港务长。<%_ } _%>'},
        {uid:2,comment:'城镇 · 海岬',content:'海岬有三处渔港。'},
        {uid:3,comment:'组织 · 船会',content:'船会每周选出领队。'},
        {uid:4,comment:'外层标记',content:'<Harbor>'},
        {uid:5,comment:'未明条件',content:'<% if (hiddenCheck()) { %>不可送出<% } %>'},
        {uid:6,comment:'排版',content:'<status>只在原卡显示</status>'}
      ]:[]}),
      mainApi:'openai',generateTaskSenders:{sendOpenAIRequest:async(kind,prompt)=>{
        const review=prompt[0].content.includes('独立终审');
        const rows=JSON.parse(prompt[1].content);
        calls.push({review,rows});
        return JSON.stringify(review?{reviews:rows.map(({id})=>({id,issues:[]}))}:
          {entries:rows.map(({id,body,title})=>({id,items:[{kind:'person',name:title,text:body,quote:body}]}))});
      }},
      eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(k,fn){if(k==='CHAT_CHANGED')window.changeChat=fn;},makeFirst(){},removeListener(){}},
      characters:[{name:'雾港',avatar:'Harbor.png',data:{extensions:{world:'船坞'}}}],characterId:0,getCurrentChatId:()=>'',saveSettingsDebounced(){},getRequestHeaders:()=>({'Content-Type':'application/json'})};
    window.SillyTavern={getContext:()=>context};
  });
  await page.addScriptTag({url:base+'index.js',type:'module'});
  await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
  await page.locator('#canon-engine-settings [data-act=studio]').click();
  const a=page.locator('#ce-atlas'),s=page.locator('#ce-studio');
  const click=k=>a.locator('[data-do='+k+']').click();
  const count=()=>page.evaluate(()=>calls.length);
  const open=async()=>{await s.locator('[data-do=atlas]').click();await a.locator('footer').getByText(/扫描完成/).waitFor();};
  const check=async()=>{
    const overflow=await a.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#at-list')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };

  await open();await check();
  assert.match(await a.locator('#at-stats').innerText(),/纳入 3 条/);
  assert.equal(await a.locator('#at-merge').inputValue(),'4');
  await a.locator('#at-isolated > summary').click();
  await a.locator('#at-held summary').first().click();
  await a.locator('#at-held').getByText(/不可送出/).waitFor();
  assert.equal(await count(),0);
  await a.locator('#at-isolated > summary').click();
  await a.locator('#at-filter').selectOption('gated');
  await a.locator('#at-list button').first().click();
  assert.match(await a.locator('.ws-edit').innerText(),/当前锁定/);
  assert.match(await a.locator('.ws-edit').innerText(),/群岛 \/ 声望 >= 30/);
  await shot('atlas-gates');
  await click('run');
  assert.match(await a.locator('.ws-message').innerText(),/未解锁/);
  await click('yes');
  await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  const tasks=await page.evaluate(()=>calls);
  assert.equal(tasks.filter(t=>t.review).length,1);
  assert.equal(tasks.filter(t=>!t.review).length,4);
  assert.doesNotMatch(JSON.stringify(tasks),/不可送出|只在原卡显示|hiddenCheck|<%/);
  assert.equal(tasks.find(t=>t.review).rows.length,4);
  await click('report');assert.match(await a.locator('#at-total').innerText(),/已发终审 1 批/);await click('report');
  await click('bulk');await click('yes');await a.locator('footer').getByText(/已在本机确认 3 段/).waitFor();
  assert.equal(await a.locator('[data-do=save]').isDisabled(),true);
  await a.locator('#at-filter').selectOption('gated');await a.locator('#at-list button').first().click();
  for(const [width,height] of [[320,610],[390,844],[740,360]]){
    await page.setViewportSize({width,height});
    await a.locator('nav button').last().click();await check();
    if(width===390)await shot('atlas-gates-mobile');
    await a.locator('nav button').first().click();
    await a.locator('#at-merge').evaluate(el=>el.closest('.at-group').scrollIntoView({block:'center'}));await check();
    if(width===390)await shot('atlas-merge-mobile');
  }
  await page.setViewportSize({width:1440,height:920});
  await click('approve');await click('save');await click('yes');
  await page.waitForFunction(()=>!document.querySelector('#ce-atlas main').inert);
  assert.ok(saved);
  const pack=JSON.parse(saved);
  assert.doesNotMatch(JSON.stringify([pack.entities,pack.events,pack.relations]),/港务长/);
  assert.equal(pack.sandbox.hints[0].keys.length,0);
  assert.doesNotMatch(saved,/不可送出|只在原卡显示|hiddenCheck/);
  assert.match(saved,/港务长/);assert.match(saved,/声望/);
  assert.deepEqual(errors,[]);
  console.log('atlas gates ok · conditional extraction, joint audit, locked until confirmed, private templates, save and 4 viewports');
}catch(e){
  console.log(errors,await page.locator('dialog footer').allTextContents());
  await shot('atlas-failed');throw e;
}finally{await browser.close();}
