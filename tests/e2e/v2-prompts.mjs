// Real prompt center, fake account and no network or LLM.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const pack=readFileSync('examples/demo/demo.canon.json','utf8');
const {outputFiles}=await build({stdin:{contents:`
  export {CanonEngine,DEFAULT_SETTINGS,validatePackText,sha256} from './src/core';
  export {StHost} from './src/hosts/sillytavern/st';
  export {mountUi,refreshUi} from './src/hosts/sillytavern/ui';
  export {accountSettings} from './src/hosts/sillytavern/settings';
  export {observePrompt,forgetPrompts} from './src/hosts/sillytavern/prompt-samples';
`,resolveDir:process.cwd()},write:false,bundle:true,format:'iife',globalName:'Harness'});
const browser=await chromium.launch();
try{
  for(const [width,height] of [[1440,940],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900});
    const errors=[];page.on('pageerror',e=>errors.push(e.stack));
    page.setDefaultTimeout(3500);
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{margin:0;background:#14151a}#sheld{max-width:1040px;margin:auto}</style>
      <main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div>`}));
    await page.goto('http://localhost/synthetic');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:outputFiles[0].text});
    const scope=await page.evaluate(p=>Harness.sha256(JSON.stringify(['demo','s','b',Harness.validatePackText(p).loaded.hash])),pack);
    await page.addScriptTag({content:'var __CANON_CHECKPOINT__='+JSON.stringify(scope)+';'+outputFiles[0].text});
    await page.evaluate(async p=>{
      const context=window.context={chatMetadata:{},chat:[{name:'Demo',mes:'Hello',extra:{}}],extensionSettings:{canonEngine:{}},
        characters:[{avatar:'Harbor.png'}],characterId:0,getCurrentChatId:()=>'demo',saveSettingsDebounced:()=>window.saved++,getRequestHeaders:()=>({})};
      window.saved=0;window.SillyTavern={getContext:()=>context};
      window.fetch=async()=>{throw Error('unexpected network use');};
      const host=window.host=new Harness.StHost({});
      host.save=async()=>{host.getCampaign().saveToken='sv';};
      host.lore.entries=async()=>[];
      const engine=window.engine=new Harness.CanonEngine(host);
      await engine.bind(p,{mode:'new',startTick:2000});
      const c=engine.campaign();c.branchId='b';c.sessionId='s';
      await engine.reconcile('demo',{allowModel:false});
      engine.status={phase:'idle'};c.recoveryState={status:'ok'};
      context.chat[0].mes='<content>看海。</content><player_status>余额 3</player_status>';
      const settings=()=>Harness.accountSettings(context.extensionSettings);
      settings().uiLang='zh';
      host.settings=settings;
      Harness.mountUi(engine,host,settings,()=>null);
      window.unchanged=JSON.stringify(c);
    },pack);
    const pc=page.locator('#ce-prompts'),cmd=k=>pc.locator('[data-cmd="'+k+'"]');
    const shot=async id=>{
      assert.deepEqual(await pc.boundingBox(),{x:0,y:0,width,height});
      const overflow=await pc.evaluate(d=>[d,...d.querySelectorAll('header,footer,.cp-bar,.cp-shell,.cp-main,.cp-heading,.cp-tabs,.cp-editor,pre,button:not([hidden])')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+3).map(n=>n.className||n.localName));
      if(process.env.MONITOR_SNAPSHOTS)await page.screenshot({path:join(process.env.MONITOR_SNAPSHOTS,'prompt-'+width+'-'+id+'.png')});
      assert.deepEqual(overflow,[]);
    };
    const open=async()=>{
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub[open] [data-act=prompts]').click();
    };
    await open();await shot('overview');
    assert.match(await pc.locator('.cp-applied').innerText(),/协作叙事/);
    assert.match(await pc.locator('.cp-alert').textContent(),/面板/);
    await pc.locator('.cp-writing summary').click();
    await pc.locator('#cp-writing').fill('聚焦第一人称。');
    await pc.locator('.cp-writing summary').click();
    await pc.locator('.cp-format summary').click();
    await pc.locator('#cp-scene').fill('content');
    await pc.locator('#cp-status').fill('content');
    assert.equal(await cmd('save').isDisabled(),true);
    await pc.locator('#cp-status').fill('player_status');
    assert.match(await pc.locator('.cp-sample').textContent(),/审核副本/);
    await pc.locator('#cp-note').fill('沿用角色的称呼。');
    await pc.locator('#cp-mode').selectOption('character');
    assert.match(await pc.locator('pre').innerText(),/Stay in the role.*|沿用角色/);
    assert.match(await pc.locator('pre').innerText(),/聚焦第一人称/);
    await cmd('save').click();await shot('confirm');
    assert.equal(await page.evaluate(()=>window.saved),0);
    await cmd('yes').click();
    assert.equal(await page.evaluate(()=>window.saved),1);
    assert.equal(await page.evaluate(()=>host.reviewText(context.chat[0].mes)),'看海。');
    await cmd('close').click();await open();
    assert.equal(await pc.locator('#cp-note').inputValue(),'沿用角色的称呼。');
    const step=async k=>width<900?pc.locator('#cp-mobile').selectOption(k):pc.locator('nav [data-step="'+k+'"]').click();
    await step('evaluate');
    await pc.locator('[data-tab=old]').click();
    const old=(await pc.locator('pre').textContent()).length;
    await pc.locator('[data-tab=next]').click();
    assert.ok((await pc.locator('pre').textContent()).length<old);
    await page.evaluate(()=>Harness.observePrompt('evaluate',[{role:'system',content:'[SAMPLE] password=private-credential'}]));
    await pc.locator('[data-tab=last]').click();
    assert.match(await pc.locator('pre').innerText(),/SAMPLE/);
    assert.doesNotMatch(await pc.locator('pre').innerText(),/private-credential/);
    await step('recall');await pc.locator('#cp-sub').selectOption('3');
    assert.match(await pc.locator('pre').textContent(),/产权/);
    await step('workshop');await pc.locator('#cp-sub').selectOption('1');
    await pc.locator('[data-tab=archive]').click();await shot('archive');
    await cmd('history').click();await pc.locator('.cp-confirm button').first().click();
    await cmd('save').click();await cmd('yes').click();
    assert.equal(await page.evaluate(()=>host.promptPolicy().mode),'guided');
    await pc.locator('#cp-note').fill('未确认的草稿');
    await pc.locator('#cp-scope').selectOption('global');
    await cmd('back').click();
    assert.equal(await pc.locator('#cp-note').inputValue(),'未确认的草稿');
    await cmd('close').click();await cmd('yes').click();
    await page.locator('#canon-engine-settings [data-act=prompts]').click();
    await cmd('close').click();
    assert.equal(await page.evaluate(()=>window.unchanged===JSON.stringify(engine.campaign())),true);
    assert.equal(await page.evaluate(()=>{engine.campaign().branchId='sibling';return host.promptPolicy().mode;}),'legacy');
    assert.deepEqual(errors,[]);
    console.log(width,height,'scope, editing, tags, confirm, history, redaction, isolation OK');
    await page.close();
  }
}finally{await browser.close();}
