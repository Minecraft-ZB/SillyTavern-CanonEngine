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
      loadWorldInfo:async name=>{
        books.push(name);
        return {entries:name==='船坞'?[
          {uid:1,comment:'人物 · 守塔人',content:'阿久负责看守雾港的灯塔。只在暴风雨中点灯。'},
          {uid:2,comment:'剧情 · 大雾',content:'若海上出现浓雾，商船可以申请护航。'},
          {uid:3,comment:'排版规则',content:'<script>doNotRead</script>'}
        ]:[{uid:4,comment:'地点 · 雾港',content:'雾港坐落在北岸。'}]};
      },
      mainApi:'openai',generateTaskSenders:{sendOpenAIRequest:async(kind,prompt)=>{
        calls.push(prompt);
        const rows=JSON.parse(prompt[1].content);
        if(prompt[0].content.includes('独立终审')){
          if(window.failOnce){window.failOnce=false;return 'broken';}
          return JSON.stringify({reviews:rows.map(({id,title})=>({id,issues:title.includes('大雾')?['核对能否申请护航。']:[]}))});
        }
        return JSON.stringify({entries:rows.map(({id,body,title})=>({id,items:[
          title.includes('人物')?{kind:'person',name:'阿久',text:'阿久守塔。',quote:'阿久负责看守雾港的灯塔。'}:
          title.includes('地点')?{kind:'place',name:'雾港',text:body,quote:body}:
          {kind:'quest',name:'申请护航',condition:'浓雾',keys:['商船'],text:body,quote:body}
        ]}))});
      }},
      eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(){},makeFirst(){},removeListener(){}},
      characters:[{name:'雾港',avatar:'Harbor.png',data:{extensions:{world:'船坞'}}}],characterId:0,getCurrentChatId:()=>'',saveSettingsDebounced(){},getRequestHeaders:()=>({'Content-Type':'application/json'})};
    window.SillyTavern={getContext:()=>context};
  });
  await page.addScriptTag({url:base+'index.js',type:'module'});
  await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
  await page.locator('#canon-engine-settings [data-act=studio]').click();
  const a=page.locator('#ce-atlas'),s=page.locator('#ce-studio');
  const click=k=>a.locator('[data-do='+k+']').click();
  const count=()=>page.evaluate(()=>calls.length);
  const open=async()=>{
    await s.locator('[data-do=atlas]').click();await a.locator('footer').getByText(/扫描完成/).waitFor();
    await a.locator('.at-config:has(#at-size) > summary').click();
  };
  const check=async()=>{
    const overflow=await a.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#at-list')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };
  await open();await check();assert.equal(await count(),0);
  assert.deepEqual(await page.evaluate(()=>books),['船坞','航线图','不相关聊天书']);
  await a.locator('#at-merge').fill('1'); // legacy single-group review and retry
  await click('run');assert.equal(await count(),0);await click('yes');
  await a.locator('footer').getByText(/失败 1 组/).waitFor();
  assert.equal(await count(),6);await click('close');await open();
  await click('run');await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  assert.equal(await count(),7);
  await click('bulk');await click('yes');
  await a.locator('#at-list button').filter({hasText:'大雾'}).click();
  assert.equal(await a.locator('[data-do=draft]').isDisabled(),true);
  await click('partialDraft');await a.locator('.ws-message').getByText(/仅采用已确认/).waitFor();await click('back');
  await shot('atlas-desktop');
  for(const [width,height] of [[390,844],[320,640],[844,390]]){
    await page.setViewportSize({width,height});
    for(const i of [0,1,2]){
      await a.locator('nav [data-pane="'+i+'"]').click();await check();
      if(width===390)await shot('atlas-mobile-'+i);
    }
  }
  await a.locator('[data-key=condition]').fill('商船在海上遭遇浓雾');
  await click('approve');await a.locator('nav [data-step=apply]').click();
  await click('save');assert.equal(saved,undefined);await click('yes');
  await a.locator('footer').getByText(/资料已保存/).waitFor();
  const w=JSON.parse(saved);
  assert.equal(w.sandbox.hints[0].condition,'商船在海上遭遇浓雾');
  assert.doesNotMatch(saved,/只在暴风雨|核对能否|doNotRead|issues|quote/);
  await click('draft');await click('yes');
  assert.match(await s.locator('#ws-sandbox').textContent(),/2 个实体/);
  await s.locator('[data-do=publish]').click();await s.getByText('通过校验').waitFor();
  await s.locator('[data-action=back]').click();
  await open();await click('read');await click('yes');
  await s.locator('.ws-layer').getByText('放弃并继续').click();
  assert.match(await s.locator('#ws-sandbox').textContent(),/1 条条件/);
  assert.equal(await count(),7);assert.deepEqual(errors,[]);
  console.log('atlas ok · selected books, separate review, resume, corrections, database roundtrip, native export, 4 viewports');
  await page.setViewportSize({width:1440,height:920});
  await s.locator('[data-do=reset]').click();
  await s.locator('.ws-layer').getByText('放弃并继续').click();
  await page.evaluate(()=>{
    context.characters[0]={name:'潮汐港',avatar:'Tides.png',data:{extensions:{world:'港口纪事'}}};
    context.loadWorldInfo=async()=>({entries:[
      {uid:1,comment:'初次出航',content:'2020年7月30日，渡船离港。'},
      {uid:2,comment:'白帆入港',content:'2020年8月2日，白帆回到港口。'},
      {uid:3,comment:'秋季修缮',content:'2020年9月1日，码头开始翻修。'},
      {uid:4,comment:'灯塔结构',content:'灯塔有三层。'}
    ]});
    context.generateTaskSenders.sendOpenAIRequest=async(kind,prompt)=>{
      const data=JSON.parse(prompt[1].content);
      calls.push(data);
      return JSON.stringify(prompt[0].content.includes('独立终审')?
        {reviews:data.map(({id})=>({id,issues:[]}))}:
        {entries:data.map(({id,title,body})=>({id,items:[{kind:'history',name:title,quote:body,text:body,result:'船队完成航行。'}]}))});
    };
  });
  await open();await click('rough');
  assert.equal(await count(),7);assert.equal(await a.locator('[data-do=run]').isDisabled(),true);
  assert.equal(await a.locator('#at-list button').count(),3);
  await a.locator('#at-period').selectOption({label:'2020 年 8 月 · 1 段'});
  await click('period');await click('outside');
  assert.equal(await a.locator('#at-list button').count(),2);
  await a.locator('#at-list button').filter({hasText:'初次出航'}).click();
  await a.locator('#at-range').evaluate(el=>el.scrollIntoView({block:'start'}));
  await check();await shot('periods-desktop');
  for(const [width,height] of [[320,640],[844,390],[390,844]]){
    await page.setViewportSize({width,height});
    for(const i of [0,1,2]){
      await a.locator('nav [data-pane="'+i+'"]').click();await check();
      if(width===390&&i===1)await shot('periods-mobile');
    }
  }
  await page.setViewportSize({width:1440,height:920});
  await click('close');await open();
  assert.match(await a.locator('#at-cost').innerText(),/剩余约 2 次/);
  await click('run');await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  assert.equal(await count(),9);
  await click('original');
  const ref=a.locator('.at-original');
  assert.equal(await ref.locator('label').count(),1);
  await a.locator('.at-choose input').fill('不存在');
  await page.waitForTimeout(250);
  assert.equal(await ref.locator('label:visible').count(),0);
  await a.locator('.at-choose input').fill('白帆');
  await page.waitForTimeout(250);
  await a.locator('.at-choose button').first().click();
  assert.equal(await ref.locator('input').isChecked(),true);
  for(const [width,height] of [[320,640],[844,390],[390,844]]){
    await page.setViewportSize({width,height});await check();
    assert.ok(await ref.locator('label span').evaluate(el=>el.clientWidth>=170&&el.parentElement.scrollWidth<=el.parentElement.clientWidth+1));
    assert.ok(await a.locator('[data-do=yes]').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
  }
  await shot('original-mobile');
  await page.setViewportSize({width:1440,height:920});await click('back');
  assert.equal(await count(),9);
  assert.equal(await page.evaluate(()=>calls.slice(7).some(x=>JSON.stringify(x).includes('渡船离港'))),false);
  await click('bulk');await click('yes');await click('save');await click('yes');
  await a.locator('footer').getByText(/资料已保存/).waitFor();
  assert.equal(JSON.parse(saved).events.length,1);
  assert.equal(JSON.parse(saved).sources.filter(x=>x.id.startsWith('brief_')).length,2);
  await click('read');await click('yes');
  await s.locator('[data-do=brief]').click();await s.locator('[data-expand]').filter({hasText:'初次出航'}).click();
  await a.getByText(/已定位并加入精读/).waitFor();await click('single');await click('yes');
  await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  await click('bulk');await click('yes');await click('draft');await click('yes');
  await s.getByText(/补全已加入草稿/).waitFor();
  assert.match(await s.locator('#ws-stats').innerText(),/2 个事件/);
  assert.match(await s.locator('[data-do=brief]').innerText(),/1 条可补全/);
  assert.equal(await count(),11);
  assert.deepEqual(errors,[]);
  console.log('periods ok · zero-call overview, focus, remembered range, portable brief, add one missing scene');
  await s.locator('[data-do=reset]').click();
  await s.locator('.ws-layer').getByText('放弃并继续').click();
  await page.evaluate(()=>{
    context.characters[0]={name:'北岸群岛',avatar:'Isles.png',data:{extensions:{world:'灯塔手记'}}};
    context.chatMetadata={};
    context.loadWorldInfo=async()=>({entries:[
      {uid:1,comment:'雾中来船',content:'2020年8月2日，白帆船队驶入雾港。'},
      {uid:2,comment:'船长的手记',content:'白帆船队的船长受命寻找银铃。'},
      {uid:3,comment:'潮汐法则',content:'银铃一旦碰水就会失去声音。'},
      {uid:4,comment:'失踪的旅客',content:'旅客在松林中失踪。'},
      {uid:5,comment:'变量初始化',content:'stat_data: 1000'},
      {uid:6,comment:'维护界面',content:'<status>doNotRead</status>'}
    ]});
    window.retry=true;
    context.generateTaskSenders.sendOpenAIRequest=async(kind,prompt)=>{
      const data=JSON.parse(prompt[1].content);
      calls.push(data);
      if(prompt[0].content.includes('世界书索引员')){
        const retry=window.retry;window.retry=false;
        return JSON.stringify({rows:data.map(({id,body,title})=>({
          id,kind:title==='潮汐法则'?'rule':'person',confidence:'high',core:true,
          quote:retry&&title==='失踪的旅客'?'不存在的引文':body,
          scope:title==='潮汐法则'?'global':title==='船长的手记'?'linked':'unknown',
          links:title==='船长的手记'?[{id:1,quote:'白帆船队驶入雾港'}]:[],
          why:title==='潮汐法则'?'潮汐法则对各个时期都有效':title==='船长的手记'?'手记提到的船队在雾港出现，任务进度仍待核对':'没有明确时间线索'
        }))});
      }
      return JSON.stringify(prompt[0].content.includes('独立终审')?{reviews:data.map(({id})=>({id,issues:[]}))}:
        {entries:data.map(({id,title,body})=>({id,items:[{kind:title==='潮汐法则'?'rule':'person',name:title,text:body,keys:['银铃'],quote:body}]}))});
    };
  });
  await open();await click('rough');
  await a.locator('#at-period').selectOption({label:'2020 年 8 月 · 1 段'});await click('period');
  await a.locator('.at-books > summary').click();
  assert.match(await a.locator('#at-stats').innerText(),/机制 2 条、纯排版 0 条/);
  await click('scout');assert.equal(await count(),11);
  assert.match(await a.locator('.ws-message').innerText(),/3 段未定原文/);
  await click('back');assert.equal(await count(),11);
  await click('scout');await click('yes');
  await a.locator('footer').getByText(/失败 1 段/).waitFor();
  assert.equal(await count(),12);
  assert.match(await a.locator('#at-coverage').innerText(),/同期 1 · 跨期关键 1/);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(calls.at(-1))),/stat_data|doNotRead/);
  await click('scout');await click('yes');
  await a.locator('footer').getByText(/AI 粗读成功 1 段/).waitFor();
  assert.equal(await page.evaluate(()=>calls.at(-1).length),1);
  await click('close');await open();
  assert.equal(await count(),13);assert.equal(await a.locator('[data-do=scout]').isDisabled(),true);
  await click('doubt');assert.match(await a.locator('#at-list').innerText(),/失踪的旅客/);
  await click('core');assert.equal(await a.locator('#at-list button').count(),1);
  assert.match(await a.locator('#at-list').innerText(),/失踪的旅客/);
  await click('suggest');assert.equal(await a.locator('#at-list button').count(),2);
  await a.locator('#at-list button').first().click();
  assert.match(await a.locator('.ws-edit').innerText(),/2020年8月2日/);
  await a.locator('#at-scout').evaluate(el=>el.scrollIntoView({block:'start'}));
  await check();await shot('scout-desktop');
  for(const [width,height] of [[320,640],[844,390],[390,844]]){
    await page.setViewportSize({width,height});
    for(const i of [0,1,2]){
      await a.locator('nav [data-pane="'+i+'"]').click();
      if(i===0)await a.locator('#at-scout').evaluate(el=>el.scrollIntoView({block:'start'}));
      await check();
      if(width===390)await shot('scout-mobile-'+i);
    }
  }
  await page.setViewportSize({width:1440,height:920});
  await a.locator('.ws-edit [data-unit]').click();assert.match(await a.locator('.at-source').innerText(),/驶入雾港/);
  await click('adopt');assert.match(await a.locator('.ws-message').innerText(),/加入后共 3 段/);
  await click('yes');assert.equal(await count(),13);
  await click('close');await open();
  assert.match(await a.locator('#at-map').innerText(),/采纳粗读建议 2 段/);
  await click('run');await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  await click('bulk');await click('yes');await click('save');
  assert.match(await a.locator('.ws-message').innerText(),/1 段存疑/);
  await click('yes');await a.locator('footer').getByText(/资料已保存/).waitFor();
  assert.doesNotMatch(saved,/任务进度仍待核对|各个时期|旅客|stat_data|doNotRead/);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(calls.slice(13))),/任务进度仍待核对|各个时期|旅客|stat_data|doNotRead/);
  assert.equal(JSON.parse(saved).sandbox.hints[0].kind,'rule');
  await a.locator('.at-config:has(#at-recovery) > summary').click();
  await click('clear');await click('yes');await a.locator('footer').getByText(/本机解析缓存已清除/).waitFor();
  assert.match(await a.locator('#at-coverage').innerText(),/待查 3 段/);
  assert.deepEqual(errors,[]);
  console.log('scout ok · consent, retries, cache, coverage, evidence, no guess in extraction or database, 4 viewports');
}catch(e){
  console.log(errors,await page.locator('dialog footer').allTextContents());
  await shot('atlas-failed');throw e;
}finally{await browser.close();}
