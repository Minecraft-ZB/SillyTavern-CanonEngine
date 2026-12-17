// Exercise the published module against a synthetic host. No outgoing requests.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const base='http://localhost/scripts/extensions/third-party/SillyTavern-CanonEngine/dist/';
const pack=readFileSync('examples/demo/demo.canon.json','utf8');
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1280,height:860}}),errors=[],posts=[];
const guide=page.locator('#ce-guide'),go=name=>guide.locator('[data-guide="'+name+'"]').last().click();
const step=i=>guide.locator('[data-step="'+i+'"]').click();
const shot=async name=>{if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/'+name+'.png'});};
const open=()=>page.locator('#canon-engine-settings [data-act=guide]').click();
const hint=page.locator('#canon-engine-status .ce-welcome').filter({hasText:'教程'});
const absent=async()=>{
  await page.waitForTimeout(1120);
  assert.equal(await guide.count(),0);assert.equal(await hint.isVisible(),false);
};
const prompted=async()=>{
  await hint.waitFor();
  assert.equal(await guide.count(),0); // The suggestion must not interrupt play.
  await page.locator('#canon-engine-top-button').click();
  await page.locator('#ce-hub[open] [data-act=guide]').click();
  await guide.waitFor();
};
const switchChat=(name,mode='new')=>page.evaluate(([n,m])=>window.switchTo(n,m),[name,mode]);
try{
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(r.request().method()==='POST')posts.push(url);
    if(url===base+'checkpoint.local.json')return r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:readFileSync(process.argv[2]||'dist/index.js','utf8')});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<html><meta charset="utf-8"><body style="background:#222439"><main id="sheld"><div id="send_form"><textarea id="send_textarea"></textarea></div></main><div id="extensions_settings"></div></body></html>'});
    if(url.endsWith('/demo.json'))return r.fulfill({body:pack});
    return r.fulfill({json:[]});
  });
  async function load(state={}){
    await page.goto('http://localhost/');
    await page.addStyleTag({content:readFileSync('style.css','utf8')});
    await page.evaluate(state=>{
      window.__canonNoInstallCheck=true;
      const callbacks=new Map();
      const on=(e,f)=>callbacks.set(e,[...callbacks.get(e)||[],f]);
      window.emit=async e=>{for(const f of callbacks.get(e)||[])await f();};
      window.chatName='old';
      const context=window.context={chatMetadata:{integrity:'old'},extensionSettings:state,
        chat:Array.from({length:310},(_,i)=>({mes:'test',is_user:!!(i%2)})),characterId:0,
        characters:[{name:'群星航路 · 雾港纪事',avatar:'harbor.png'}],currentUser:{handle:'test'},
        getCurrentChatId:()=>window.chatName,eventTypes:new Proxy({},{get:(_,k)=>k}),
        eventSource:{on,makeFirst:on,removeListener(){}},getRequestHeaders:()=>({}),
        saveSettingsDebounced:()=>window.saved=structuredClone(context.extensionSettings)};
      window.original=JSON.stringify([context.chat,context.chatMetadata]);
      window.SillyTavern={getContext:()=>context};
    },state);
    await page.addScriptTag({url:base+'index.js',type:'module'});
    await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
    await page.evaluate(()=>{
      const {host}=CanonEngine;
      host.packStore=undefined;host.memo=undefined;
      host.save=async()=>{if(host.getCampaign())host.getCampaign().saveToken='test';};
      host.lore.entries=async()=>[];
      window.switchTo=async(name,mode)=>{
        window.chatName=name;
        context.chatMetadata={integrity:name};
        context.chat=[];
        context.groupId=mode==='group'?'group':null;
        if(mode==='active'||mode==='paused'){
          const c=structuredClone(window.bound);
          c.enabled=mode==='active';c.chatId=name;c.integrity=name;
          context.chatMetadata.canonEngine=c;
        }
        await emit('CHAT_CHANGED');
      };
    });
  }
  const unchanged=async()=>assert.ok(await page.evaluate(()=>original===JSON.stringify([context.chat,context.chatMetadata])));
  await load();await prompted();await unchanged();
  assert.match(await guide.innerText(),/310 条消息/);
  assert.equal(await page.evaluate(()=>window.saved),undefined);
  for(const [width,height] of [[2560,1440],[1280,860],[701,660],[390,844],[320,568],[568,320],[844,390]]){
    await page.setViewportSize({width,height});
    const box=await guide.boundingBox();
    assert.ok(box.x>=7.9&&box.y>=7.9&&box.width<=890&&box.height<=690,JSON.stringify(box));
    assert.ok(Math.abs(box.x*2+box.width-width)<1&&Math.abs(box.y*2+box.height-height)<1);
    if(width>=1280)assert.deepEqual([box.width,box.height],[890,690]);
    for(let i=0;i<6;i++){
      await step(i);
      const bad=await guide.evaluate(d=>[d,...d.querySelectorAll('main,section,footer,nav,.cg-bar,.cg-controls,header')].filter(x=>x.scrollWidth>x.clientWidth+1||x===d&&x.scrollHeight>x.clientHeight+1).map(x=>x.className||x.tagName));
      assert.deepEqual(bad,[],[width,height,i,bad].join(' '));
      const clipped=await guide.evaluate(d=>{
        const r=d.getBoundingClientRect();
        return [...d.querySelectorAll('header button,footer button')].filter(b=>{
          const p=b.getBoundingClientRect();
          return p.left<r.left||p.top<r.top||p.bottom>r.bottom||p.right>r.right||!p.width;
        }).map(b=>b.dataset.guide);
      });
      assert.deepEqual(clipped,[],[width,height,i,clipped].join(' '));
      if(width===844&&i===0)await shot('guide-landscape');
      if(width===1280&&i===0)await shot('guide-desktop');
      if(width===390&&i===2)await shot('guide-mobile');
      if(width===320&&i===0)await shot('guide-small');
    }
  }
  await step(4);await go('bridge');await page.locator('#ce-bridge [data-do=close]').click();
  await step(2);await go('studio');
  assert.deepEqual(await page.locator('#ce-studio').boundingBox(),{x:0,y:0,width:844,height:390});
  await page.locator('#ce-studio [data-do=close]').click();
  await guide.waitFor();await step(3);await go('file');
  assert.match(await guide.innerText(),/请先去第 2 步/);
  await step(1);await guide.locator('#cg-model').selectOption('__chat__');
  assert.equal(await page.evaluate(()=>window.saved),undefined);
  await go('next');assert.match(await guide.innerText(),/还没保存/);
  assert.equal(await page.evaluate(()=>window.saved),undefined);
  await go('apply');assert.equal(await page.evaluate(()=>saved.canonEngine.taskProfileId),'__chat__');
  await step(3);await guide.locator('input[type=file]').setInputFiles({name:'demo.canon.json',mimeType:'application/json',buffer:Buffer.from(pack)});
  await page.locator('#ce-binding').waitFor();await unchanged();
  await page.locator('#ce-binding [data-close]').click();
  assert.equal(posts.length,0);
  await page.setViewportSize({width:1280,height:860});
  await switchChat('race');await switchChat('group','group');await absent();
  await switchChat('');await absent();
  await switchChat('old');await absent();
  await switchChat('new');await prompted();assert.match(await guide.innerText(),/新聊天/);
  await go('mute');const muted=await page.evaluate(()=>saved);
  assert.equal(muted.canonEngine.guideMuted.length,1);
  assert.match(muted.canonEngine.guideMuted[0],/^[a-f0-9]{64}$/);
  await load(muted);await switchChat('new');await absent();
  await open();assert.equal((await guide.boundingBox()).width,890);await go('mute');await go('close');
  await switchChat('other');await prompted();await go('off');
  const off=await page.evaluate(()=>saved);assert.equal(off.canonEngine.guideOff,true);
  await load(off);await absent();await open();await go('off');await go('close');
  await switchChat('active');await prompted();await go('close');
  await page.evaluate(async text=>{
    await CanonEngine.engine.bind(text,{startTick:2000,mode:'new'});
    window.bound=structuredClone(CanonEngine.host.getCampaign());
  },pack);
  await switchChat('enabled','active');await absent();
  await switchChat('paused','paused');await prompted();assert.match(await guide.innerText(),/已暂停/);
  await step(3);assert.match(await guide.innerText(),/恢复引擎/);
  assert.equal(await page.evaluate(()=>CanonEngine.host.getCampaign().enabled),false);
  await switchChat('write');await page.fill('#send_textarea','typing');await absent();
  await page.fill('#send_textarea','');await prompted();
  await page.keyboard.press('Escape');assert.equal(await guide.count(),0);
  await switchChat('gen');await page.evaluate(()=>emit('GENERATION_STARTED'));await absent();
  await switchChat('setup');
  await page.evaluate(()=>context.extensionSettings.canonEngine.library=[{title:'Demo',version:'1',file:'demo.json',hash:'demo'}]);
  await prompted();await step(3);await guide.locator('#cg-pack').selectOption('demo');await go('pack');
  await page.locator('#ce-binding .canon-confirm').click();
  await page.locator('#ce-binding .canon-follow').click();await guide.waitFor();
  assert.equal(await guide.locator('[aria-current=step]').getAttribute('data-step'),'4');
  assert.equal(await page.evaluate(()=>CanonEngine.host.getCampaign().enabled),true);
  await go('next');await go('next');assert.equal(await guide.count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);
  console.log('Guide OK: nonblocking hint & manual entry, old/new/paused/active, races, per-chat and global preferences, isolated preview, binding, desktop & mobile');
}catch(e){await shot('guide-failure');throw e;}finally{await browser.close();}
