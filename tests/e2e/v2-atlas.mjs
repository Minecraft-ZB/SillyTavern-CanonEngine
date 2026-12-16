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
  const open=async()=>{await s.locator('[data-do=atlas]').click();await a.locator('footer').getByText(/扫描完成/).waitFor();};
  const check=async()=>{
    const overflow=await a.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#at-list')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };
  await open();await check();assert.equal(await count(),0);
  assert.deepEqual(await page.evaluate(()=>books),['船坞','航线图']);
  await click('run');assert.equal(await count(),0);await click('yes');
  await a.locator('footer').getByText(/失败 1 组/).waitFor();
  assert.equal(await count(),6);await click('close');await open();
  await click('run');await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  assert.equal(await count(),7);
  await click('bulk');await click('yes');
  await a.locator('#at-list button').filter({hasText:'大雾'}).click();
  assert.equal(await a.locator('[data-do=draft]').isDisabled(),true);
  await shot('atlas-desktop');
  for(const [width,height] of [[390,844],[320,640],[844,390]]){
    await page.setViewportSize({width,height});
    for(const i of [0,1,2]){
      await a.locator('nav button').nth(i).click();await check();
      if(width===390)await shot('atlas-mobile-'+i);
    }
  }
  await a.locator('[data-key=condition]').fill('商船在海上遭遇浓雾');
  await click('approve');await click('save');assert.equal(saved,undefined);await click('yes');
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
}catch(e){
  console.log(errors,await page.locator('dialog footer').allTextContents());
  await shot('atlas-failed');throw e;
}finally{await browser.close();}
