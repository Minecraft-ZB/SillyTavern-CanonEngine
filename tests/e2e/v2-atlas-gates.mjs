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
      characters:[{name:'雾港',avatar:'Harbor.png',data:{extensions:{world:'船坞'}}}],characterId:0,getCurrentChatId:()=>'船坞演示',saveSettingsDebounced(){},getRequestHeaders:()=>({'Content-Type':'application/json'})};
    window.SillyTavern={getContext:()=>context};
  });
  await page.addScriptTag({url:base+'index.js',type:'module'});
  await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
  const a=page.locator('#ce-atlas');
  const click=k=>a.locator('[data-do='+k+']').click();
  const count=()=>page.evaluate(()=>calls.length);
  const open=async()=>{
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub[open] [data-act=atlas]').click();
    await a.locator('footer').getByText(/扫描完成/).waitFor();
  };
  const check=async()=>{
    const overflow=await a.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#at-list')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };

  await open();await check();
  await a.locator('.at-books > summary').click();
  assert.match(await a.locator('#at-stats').innerText(),/纳入 3 条/);
  await a.locator('.at-config:has(#at-size) > summary').click();
  assert.equal(await a.locator('#at-size').inputValue(),'quality');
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
  await a.locator('nav [data-step=run]').click();await click('run');
  assert.match(await a.locator('.ws-message').innerText(),/未解锁/);
  await click('yes');
  await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  const tasks=await page.evaluate(()=>calls);
  const reviews=tasks.filter(t=>t.review);
  assert.equal(reviews.length,2); // Locked and unlocked material can never share a review context.
  assert.equal(tasks.filter(t=>!t.review).length,4);
  assert.doesNotMatch(JSON.stringify(tasks),/不可送出|只在原卡显示|hiddenCheck|<%/);
  assert.equal(reviews.find(t=>t.rows[0].unlock).rows.length,1);
  const unlocked=reviews.find(t=>!t.rows[0].unlock);
  assert.equal(unlocked.rows.length,3);
  assert.doesNotMatch(JSON.stringify(unlocked),/港务长|声望/);
  await click('report');assert.match(await a.locator('#at-total').innerText(),/已发终审 2 批/);await click('report');
  await a.locator('nav [data-pane="1"]').click();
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
  await click('approve');await a.locator('nav [data-step=apply]').click();await click('save');await click('yes');
  await page.waitForFunction(()=>!document.querySelector('#ce-atlas main').inert);
  assert.ok(saved);
  const pack=JSON.parse(saved);
  assert.doesNotMatch(JSON.stringify([pack.entities,pack.events,pack.relations]),/港务长/);
  assert.equal(pack.sandbox.hints[0].keys.length,0);
  assert.doesNotMatch(saved,/不可送出|只在原卡显示|hiddenCheck/);
  assert.match(saved,/港务长/);assert.match(saved,/声望/);
  await a.locator('nav [data-pane="1"]').click();
  await a.locator('#at-filter').selectOption('done');
  const ticks=a.locator('#at-list [data-pick]');
  assert.equal(await ticks.count(),4);
  await ticks.first().check();await click('reverse');
  assert.equal(await ticks.first().isChecked(),false);
  assert.match(await a.locator('#at-picked').innerText(),/已选 3 \/ 4/);
  await click('deleteMany');await click('back');
  assert.equal(await ticks.count(),4);
  await click('deleteMany');await click('yes');
  await a.locator('footer').getByText(/已批量删除 3 段/).waitFor();
  assert.equal(await ticks.count(),1);
  await a.locator('#at-filter').selectOption('removed');
  await click('selectAll');await click('restoreMany');await click('yes');
  await a.locator('footer').getByText(/已恢复选中 3 段/).waitFor();
  assert.equal(await ticks.count(),0);
  await a.locator('#at-filter').selectOption('done');assert.equal(await ticks.count(),4);
  await click('selectAll');await click('selectNone');
  assert.match(await a.locator('#at-picked').innerText(),/已选 0 \/ 4/);
  await a.locator('#at-find').fill('海岬');
  await click('selectAll');await click('writeMany');
  assert.match(await a.locator('.ws-message').innerText(),/仅采用已确认的 1 \/ 4 段/);
  await click('yes');await a.locator('footer').getByText(/资料已保存/).waitFor();
  assert.match(saved,/海岬/);assert.doesNotMatch(saved,/港务长|守灯人|船会/);
  assert.equal(await count(),tasks.length);
  assert.deepEqual(errors,[]);
  console.log('atlas gates ok · conditional extraction, joint audit, locked until confirmed, private templates, save and 4 viewports');
  // A book larger than one page must never apply "all" only to the visible 50 rows.
  await click('close');
  const n=603;
  await page.evaluate(n=>{
    context.characters[0]={name:'星港船坞',avatar:'Ships.png',data:{extensions:{world:'船主名册'}}};
    context.chatMetadata={};
    context.loadWorldInfo=async()=>({entries:Array.from({length:n},(_,i)=>({
      uid:i+1,comment:'人物 · 船主'+i,content:'船主'+i+'登记了一只小船。'
    }))});
    calls.length=0;
  },n);
  await open();
  assert.doesNotMatch(await a.locator('#at-fast').innerText(),/DeepSeek Flash/i);
  // Path 1: without a USD cap (default usd=0), temporary fast mode clamps to safe concurrency (12) & RPM (120).
  await click('fast');
  assert.equal(await a.locator('#at-pref-scope').inputValue(),'once');
  for(const id of ['parallel','audit','workers'])assert.equal(await a.locator('#at-'+id).inputValue(),'12');
  assert.equal(await a.locator('#at-rpm').inputValue(),'120');
  assert.match(await a.locator('footer span').innerText(),/未设费用暂停线|安全并发/);
  // Path 2: small USD cap ($1) steps up to bounded tier (16 concurrency / 180 RPM).
  await a.locator('.at-config:has(#at-usd) > summary').click();
  await a.locator('.at-safety:has(#at-usd) > summary').click();
  await a.locator('#at-usd').fill('1');
  await a.locator('#at-usd').dispatchEvent('change');
  await click('fast');
  for(const id of ['parallel','audit','workers'])assert.equal(await a.locator('#at-'+id).inputValue(),'16');
  assert.equal(await a.locator('#at-rpm').inputValue(),'180');
  // Path 3: higher USD cap ($5) unlocks bounded ceiling (32 concurrency / 300 RPM; never 2500 or rpm=0).
  await a.locator('#at-usd').fill('5');
  await a.locator('#at-usd').dispatchEvent('change');
  await click('fast');
  for(const id of ['parallel','audit','workers'])assert.equal(await a.locator('#at-'+id).inputValue(),'32');
  assert.equal(await a.locator('#at-rpm').inputValue(),'300');
  assert.match(await a.locator('footer span').innerText(),/费用暂停线 \$5/);
  // Clearing usd back to 0 while concurrency remains 32 must warn truthfully instead of claiming safe protection.
  await a.locator('#at-usd').fill('0');
  await a.locator('#at-usd').dispatchEvent('change');
  assert.match(await a.locator('#at-speed').innerText(),/未处于安全并发保护/);
  // Clear rpm throttle before running the synthetic 603-unit (1,206-call) in-memory mock batch.
  await a.locator('#at-rpm').fill('0');
  await a.locator('#at-rpm').dispatchEvent('change');
  await click('run');assert.equal(await count(),0);
  assert.match(await a.locator('.ws-message').innerText(),/提取 603 组，终审 603 组/);
  await click('yes');
  await a.locator('footer').getByText(/本轮终审完成/).waitFor({timeout:90000});
  const summary=await page.evaluate(()=>[false,true].map(review=>{
    const requests=calls.filter(c=>c.review===review);
    return [requests.length,requests.every(c=>c.rows.length===1),new Set(requests.map(c=>c.rows[0].title)).size];
  }));
  assert.deepEqual(summary,[[n,true,n],[n,true,n]]);
  await page.setViewportSize({width:390,height:844});
  await a.locator('nav [data-pane="1"]').click();
  await a.locator('#at-filter').selectOption('valid');
  await click('selectAll');await check();
  assert.match(await a.locator('#at-picked').innerText(),/已选 603 \/ 603/);
  await click('next');
  assert.equal(await a.locator('#at-list [data-pick]:checked').count(),50);
  await ticks.first().uncheck();await click('reverse');
  assert.match(await a.locator('#at-picked').innerText(),/已选 1 \/ 603/);
  await click('prev');assert.equal(await a.locator('#at-list [data-pick]:checked').count(),0);
  await click('selectAll');await click('acceptMany');
  assert.match(await a.locator('.ws-message').innerText(),/本次处理 603 段，跳过 0 段/);
  await click('yes');await a.locator('footer').getByText(/已批量通过 603 段/).waitFor();
  assert.equal(await a.locator('#at-filter').inputValue(),'done');
  await click('writeMany');await click('yes');await a.locator('footer').getByText(/资料已保存/).waitFor();
  assert.equal(JSON.parse(saved).entities.length,n+1);
  assert.equal(await count(),2*n);
  assert.deepEqual(errors,[]);
  console.log('atlas batch ok · 603 individual reads and reviews, cross-page selection, reversal, approval and write on mobile');
}catch(e){
  console.log(errors,await page.locator('dialog footer').allTextContents());
  await shot('atlas-failed');throw e;
}finally{await browser.close();}
