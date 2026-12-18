// Exercise the installed UI entry points with synthetic records and no network.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const pack=readFileSync('examples/demo/demo.canon.json','utf8');
const {outputFiles}=await build({stdin:{contents:`
  export {CanonEngine,DEFAULT_SETTINGS,validatePackText,sha256,baseKey} from './src/core';
  export {StHost} from './src/hosts/sillytavern/st';
  export {mountUi,refreshUi} from './src/hosts/sillytavern/ui';
  export {monitorCenter} from './src/hosts/sillytavern/checkpoint';
`,resolveDir:process.cwd()},write:false,bundle:true,format:'iife',globalName:'Harness'});
const browser=await chromium.launch();
try{
  for(const [width,height] of [[1920,1080],[320,568],[390,844],[844,390],[1440,940],[1680,1088]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.stack));
    page.setDefaultTimeout(3500);
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{margin:0;background:#14151a}main{max-width:1100px;margin:auto}#extensions_settings{width:min(390px,100%);margin:0 auto}</style>
      <main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div>`}));
    await page.goto('http://localhost/synthetic');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:outputFiles[0].text});
    const scope=await page.evaluate(p=>Harness.sha256(JSON.stringify(['demo','s','b',Harness.validatePackText(p).loaded.hash])),pack);
    await page.addScriptTag({content:'var __CANON_CHECKPOINT__='+JSON.stringify(scope)+';'+outputFiles[0].text});
    await page.evaluate(async p=>{
      const context={chatMetadata:{},chat:[{name:'Demo',mes:'Hello',extra:{}}],extensionSettings:{canonEngine:{}},getCurrentChatId:()=>'demo',getRequestHeaders:()=>({})};
      window.SillyTavern={getContext:()=>context};
      window.fetch=async()=>{throw Error('unexpected request');};
      const host=window.host=new Harness.StHost({});
      host.save=async()=>{host.getCampaign().saveToken='sv';};
      host.lore.entries=async()=>[];
      const engine=window.engine=new Harness.CanonEngine(host);
      await engine.bind(p,{mode:'new',startTick:2000});
      const c=engine.campaign();c.branchId='b';c.sessionId='s';
      await engine.reconcile('demo',{allowModel:false});
      engine.status={phase:'idle'};c.recoveryState={status:'ok'};
      engine.lastTimings={op:'normal',ok:true,totalMs:13456,steps:[
        {step:'extract_user',ms:200,count:1},{step:'draft',ms:11100,count:1},{step:'evaluate',ms:2156,count:2}]};
      const owner='user',anchor={messageId:'demo',variantId:'demo',role:'gm',contentHash:'demo'};
      c.manifest=[anchor];c.transcriptFingerprint=engine.current.replay.fingerprint;engine.current.replay.issue=null;
      c.playerProfiles=[{rev:1,profile:{playerId:owner,personaName:'旅行者',personaText:'',personaHash:'',source:'standard_persona',
        summary:'',publicIdentity:'',relationships:[],knowers:[],affiliations:[],resources:[],places:[],goals:[],uncertain:[],notes:[]}}];
      c.binding.originDate={y:2026,m:12,d:1};
      c.assetJournal=[{id:'sample',anchor:{...anchor},at:1,ops:[
        {op:'register',owner,name:'帆布挎包',kind:'container',slot:'左肩'},
        {op:'register',owner,name:'小册子',count:2,condition:'港口旅客指南',note:'在港口购买'},
        {op:'move',item:'isample-1',inside:'isample-0'},
        {op:'register',owner,name:'旧箱子',kind:'container',location:'宿舍'},
        {op:'register',owner,name:'箱中物品'},
        {op:'move',item:'isample-4',inside:'isample-3'},
        {op:'register',owner:'mira',name:'他人物品'},
        {op:'register',owner,name:'外借的笔'},
        {op:'lend',item:'isample-7',target:'mira'},
        {op:'register',owner,name:'港口通行证',slot:'胸前'},
        {op:'register',owner,name:'水壶'},
        {op:'register',owner,name:'糕点',count:3},
        {op:'open',owner,name:'日元现金',currency:'JPY',amount:'1234567890'},
        {op:'open',owner,name:'存款',currency:'USD',amount:'3.25'},
        {op:'open',owner:'mira',name:'他人的钱',currency:'GBP',amount:'8800'},
        {op:'expense',account:'asample-13',amount:'0.15'},
      ]}];
      engine.current.replay.applied=[{index:0,key:Harness.baseKey(anchor),interp:{records:[],sceneEntities:[],warnings:[],present:['mira',owner,'mira','harbor']}}];
      Harness.mountUi(engine,host,()=>({...Harness.DEFAULT_SETTINGS,uiLang:'zh'}),()=>null);
      window.center=Harness.monitorCenter(host);
    },pack);
    const action=k=>page.locator('#canon-engine-status [data-act="'+k+'"]');
    const hub=k=>page.locator('#ce-hub[open] [data-act="'+k+'"]');
    const openHub=()=>action('hub').click();
    const shot=async id=>{
      const overflow=await page.evaluate(()=>[...document.querySelectorAll('#canon-engine-status,#ce-hub,#ce-hub button,.canon-settings-body,.canon-actions,.ci-nav,.ci-main,.canon-modal,.canon-line,.canon-btn,.canon-card,#ce-overview,.co-scroll,.co-head,.co-link,.co-run')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+3).map(n=>n.id||n.className));
      if(process.env.MONITOR_SNAPSHOTS)await page.screenshot({path:join(process.env.MONITOR_SNAPSHOTS,'composer-'+width+'-'+id+'.png')});
      assert.deepEqual(overflow,[]);
    };
    const launcher=await action('hub').boundingBox(),form=await page.locator('#send_form').boundingBox();
    assert.ok(launcher&&launcher.x>=0&&launcher.x+launcher.width<=width&&launcher.y+launcher.height<=form.y+1);
    assert.equal(await page.locator('#canon-engine-status button:not(.canon-quick-pill):visible').count(),1);
    assert.equal(await page.locator('#canon-engine-status .canon-quick-pill:visible').count(),width<700?0:1);
    assert.equal(await page.locator('#ce-overview').isVisible(),false);
    await openHub();await shot('hub');
    for(const k of ['graph','workshop','monitor','assets','atlas','studio','prompts','bridge','guide','overview-switch']){
      const r=await hub(k).boundingBox();
      assert.ok(r&&r.x>=0&&r.x+r.width<=width&&r.height>=(width<900?44:34),k);
    }
    const toggle=hub('overview-switch');
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.click();
    const dock=page.locator('#ce-overview'),wide=width>=1680;
    const mode=m=>page.waitForSelector('#ce-overview[data-mode='+m+']:visible');
    const readBag=async()=>{
      await dock.locator('.co-bag').filter({hasText:'小册子'}).waitFor();
      assert.equal(await dock.locator('.co-cast').innerText(),'Mira');
      assert.equal(await dock.locator('[data-time]').textContent(),'09:20');
      assert.equal(await dock.locator('.co-bag details').count(),5);
      assert.match(await dock.locator('.co-money').textContent(),/1,234,567,890 JPY.*3\.10 USD/);
      assert.doesNotMatch(await dock.locator('.co-money').textContent(),/他人的钱|GBP/);
      assert.doesNotMatch(await dock.locator('.co-bag').innerText(),/箱中物品|外借的笔|他人物品/);
    };
    if(wide){
      await mode('dock');await readBag();
      await page.evaluate(()=>{
        window.originalBridge=host.cardBridge;
        host.cardBridge=()=>({stamp:'first',money:true,items:true,context:'',rows:[
          {label:'钱包',value:'800 银币',shared:false,group:'money'},
          {label:'行囊',value:'怀表',shared:false,group:'items'}],floor:2,swipe:0});
        Harness.refreshUi();
      });
      await dock.locator('.co-variables').filter({hasText:'800 银币'}).waitFor();
      assert.doesNotMatch(await dock.innerText(),/1,234,567,890|小册子/);
      await page.evaluate(()=>{
        host.cardBridge=()=>({stamp:'second',money:true,items:false,context:'',rows:[
          {label:'钱包',value:'220 银币',shared:false,group:'money'}],floor:2,swipe:1});
      });
      await dock.locator('.co-variables').filter({hasText:'220 银币'}).waitFor();
      assert.match(await dock.innerText(),/小册子/);
      assert.doesNotMatch(await dock.innerText(),/800 银币|怀表|1,234,567,890/);
      await page.evaluate(()=>{host.cardBridge=window.originalBridge;Harness.refreshUi();});
      await readBag();
      const right=await page.locator('#sheld').boundingBox(),side=await dock.boundingBox();
      assert.ok(side.x>=right.x+right.width+14&&side.x+side.width<=width);
      await dock.locator('[data-hide]').click();await mode('tab');
      await page.evaluate(()=>Harness.refreshUi());await mode('tab');
      await dock.locator('[data-open]').click();await mode('dock');
      await page.evaluate(()=>document.querySelector('main').style.maxWidth='none');
      await mode('tab');
      await page.evaluate(()=>document.querySelector('main').style.maxWidth='1100px');
      await mode('dock');
    }else{
      await mode('float');await readBag();
      await dock.locator('[data-hide]').click();await mode('tab');
    }
    await shot('ready');
    await page.locator('.canon-stats summary').click();
    const timings=await page.locator('.canon-time-row b').allTextContents();
    assert.deepEqual(timings,['200 ms','11s','2s']);
    await openHub();await shot('more');
    const remount=()=>page.evaluate(()=>Harness.mountUi(engine,host,()=>({...Harness.DEFAULT_SETTINGS,uiLang:'zh'}),()=>null));
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    await toggle.click();await dock.waitFor({state:'hidden'});
    await openHub();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.click();await mode(wide?'dock':'float');await readBag();
    await shot('overview');
    const details=dock.locator('details[data-item="isample-1"]');
    await details.locator('summary').click();
    assert.match(await details.innerText(),/港口旅客指南[\s\S]*帆布挎包[\s\S]*在港口购买/);
    if(height>=568)await page.waitForFunction(()=>{
      const detail=document.querySelector('.co-bag details[open]'),list=document.querySelector('.co-scroll');
      return detail.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
    });
    await shot('item');await details.locator('summary').click();
    const cdp=width<900?await page.context().newCDPSession(page):null;
    const inBounds=async()=>{
      const b=await dock.boundingBox(),v=page.viewportSize();
      assert.ok(b&&b.x>=6&&b.y>=6&&b.x+b.width<=v.width-6&&b.y+b.height<=v.height-6,JSON.stringify({b,v}));
      return b;
    };
    const drag=async(handle,tx,ty)=>{
      const r=await dock.locator(handle).boundingBox(),x=r.x+16,y=r.y+r.height/2;
      if(cdp){
        const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
        await touch('touchStart',[{x,y}]);
        await touch('touchMove',[{x:tx,y:ty}]);
        await touch('touchEnd',[]);
      }else{
        await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(tx,ty,{steps:5});await page.mouse.up();
      }
      return inBounds();
    };
    const panel='.co-head b',tab='.co-tab';
    for(const [x,y] of [[1,1],[width-1,1],[1,height-1],[width-1,height-1]]){
      const b=await drag(panel,x,y);
      assert.ok((x===1?b.x<10:b.x+b.width>width-10)&&(y===1?b.y<10:b.y+b.height>height-10),JSON.stringify(b));
    }
    await dock.locator('[data-hide]').click();await mode('tab');
    const small=await drag(tab,1,1);
    assert.ok(small.x<10&&small.y<10);
    await mode('tab');
    await remount();await mode('tab');
    assert.ok((await inBounds()).x<10);
    await dock.locator('[data-open]').click();await mode(wide?'dock':'float');
    assert.ok((await inBounds()).x>10);
    if(width===390){
      for(const [w,h] of [[390,362],[844,390],[390,844]]){
        await page.setViewportSize({width:w,height:h});
        await page.waitForFunction(()=>{const r=document.querySelector('#ce-overview').getBoundingClientRect();return r.bottom<=innerHeight-6&&r.right<=innerWidth-6;});
        await inBounds();
      }
    }
    await dock.locator('[data-reset]').click();await inBounds();
    await dock.locator('[data-off]').click();await remount();await dock.waitFor({state:'hidden'});
    await openHub();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await hub('overview').click();await mode(wide?'dock':'float');
    await readBag();
    if(!wide){await page.keyboard.press('Escape');await mode('tab');}
    await openHub();await hub('inspect').click();assert.deepEqual(errors,[]);await page.locator('.ci-nav').waitFor();await shot('inspect');
    await page.locator('.ci-scroll').evaluate(port=>{
      const section=port.querySelector('.ci-sec')||port.querySelector('.ci-page').appendChild(document.createElement('section'));
      section.className='ci-sec';
      const header=section.querySelector('h4')||section.appendChild(document.createElement('h4'));
      header.className='ci-sec-h';header.textContent='滚动核对';
      const spacer=document.createElement('div');spacer.style.height='1600px';section.append(spacer);
      port.scrollTop+=header.getBoundingClientRect().top-port.getBoundingClientRect().top+120;
      const top=port.getBoundingClientRect().top;
      if(port.scrollTop<1||Math.abs(header.getBoundingClientRect().top-top)>1||
         !header.contains(document.elementFromPoint(header.getBoundingClientRect().left+10,top+3)))throw Error('检查面板滚动遮挡');
    });
    await page.locator('.ci-headbar [data-act="close"]').click();
    await page.evaluate(()=>{
      engine.status={phase:'generating',canCancel:true,message:'正在分析本轮消息'};
      Harness.refreshUi();
      const r=center.begin({op:'normal',started:Date.now(),revision:1,messages:1,id:'test',pack:'1'});
      r.add('terms','ok');r.begin('lane_world');r.begin('lane_memory');
      window.finishA=r.request('lane_world','demo');window.finishB=r.request('lane_memory','demo');
    });
    await action('cancel').waitFor();
    assert.match(await page.locator('[data-stage]').textContent(),/2 项进行中/);
    assert.equal(await page.locator('.canon-track [aria-current]').textContent(),'检索');
    if(!wide){await openHub();await hub('overview').click();}
    const calls=txt=>dock.locator('.co-calls').filter({hasText:txt}).waitFor();
    await calls('2 路进行中');
    assert.equal(await dock.locator('.co-phases [aria-current]').textContent(),'检索');
    await shot('busy');
    await page.evaluate(()=>finishA({}));
    await calls('1 路进行中');
    await page.evaluate(()=>finishB({}));
    await calls('已发出 2 次请求');
    await page.waitForFunction(()=>!document.querySelector('.co-calls').textContent.includes('进行中'));
    await dock.locator('[data-monitor]').click();await page.locator('#ce-monitor').waitFor();
    assert.equal(await page.locator('.step[data-state=pending]').count(),2);
    await page.evaluate(()=>{
      center.current.finish({outcome:'failed',where:'lane_world',revision:1,notes:[]});
      engine.campaign().assetJournal=[];engine.campaign().revision++;
      engine.current.replay.applied[0].interp.present=undefined;
      Harness.refreshUi();
    });
    if(wide){
      await dock.locator('[data-state=failed]').waitFor();
      assert.match(await dock.locator('.co-cast').textContent(),/尚未确认/);
      assert.doesNotMatch(await dock.textContent(),/小册子|Mira/);
    }
    await page.evaluate(()=>{engine.campaign().enabled=false;Harness.refreshUi();});
    await dock.waitFor({state:'hidden'});
    assert.doesNotMatch(await dock.textContent(),/小册子|Mira|旅行者|日元现金/);
    assert.deepEqual(errors,[]);
    console.log(width,height,'drag, bounds, visibility, wallet, item details, inspector and progress OK');
    await page.close();
  }
}finally{await browser.close();}
