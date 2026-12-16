import { createRequire } from 'node:module';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const {outputFiles}=await build({
  stdin:{contents:"export {MonitorCenter} from './src/hosts/sillytavern/monitor-ui';export {setLang} from './src/core';",resolveDir:process.cwd()},
  write:false,format:'iife',globalName:'Harness',bundle:true,
});
const browser=await chromium.launch({headless:true});
try {
  for(const [width,height] of [[390,844],[320,568],[844,390],[1440,940]]){
    const mobile=width<900;
    const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
    const errors=[];
    page.setDefaultTimeout(4000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#1e2833"><div id="canon-engine-status"><button data-act="monitor"></button><button data-act="monitor-copy"></button></div></body>'}));
    await page.goto('http://localhost/test');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:outputFiles[0].text});
    const shot=async name=>{
      if(process.env.MONITOR_SNAPSHOTS)await page.screenshot({path:join(process.env.MONITOR_SNAPSHOTS,'test-'+width+'-'+name+'.png')});
      assert.deepEqual(await page.locator('#ce-monitor').boundingBox(),{x:0,y:0,width,height});
      const problems=await page.evaluate(()=>[...document.querySelectorAll('#ce-monitor,.body,header,footer,nav,.summary,#ce-monitor button')].filter(e=>e.scrollWidth>e.clientWidth+2||e.getBoundingClientRect().right>innerWidth+1||e.getBoundingClientRect().left< -1).map(e=>e.className||e.tagName));
      assert.deepEqual(problems,[]);
      assert.ok(await page.locator('[data-do=copy]').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight+1));
    };
    await page.evaluate(()=>{
      Harness.setLang('zh');
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.copied=value;}}});
      window.openTest=()=>{window.center=new Harness.MonitorCenter('sample',()=> '已连接本局索引');center.show();};
      openTest();
      const start={op:'normal',revision:410,started:Date.now()-48230,messages:230,pack:'1.6'};
      center.begin({...start,id:'previous',op:'local'}).finish({outcome:'committed',revision:410,notes:[]});
      const r=window.active=center.begin({...start,id:'current'});
      r.add('settle','ok'); r.add('extract_user','ok'); r.add('terms','ok','识别到 6 个关键词');
      r.add('db_read','ok','命中 12 条');
      const select=r.begin('select');
      r.showLocally('select','本局 · 账本 12 · 私密标题样例');
      select('ok','公开事件 8 条，人物记忆 4 条');
      r.add('lane_world','ok','选中 3 条');
      r.request('lane_world','example')({input:322,output:9,cached:155});
      window.pending=r.begin('lane_memory');
      window.use=r.request('lane_memory','example');
    });
    await page.locator('.step[data-state=pending]').waitFor();
    const firstIndex=()=>page.locator('.step').first().getAttribute('data-index');
    assert.equal(await firstIndex(),'6');
    const order=page.getByLabel('步骤排序');
    await order.selectOption('start');assert.equal(await firstIndex(),'0');
    await order.selectOption('duration');
    await order.selectOption('focus');assert.equal(await firstIndex(),'6');
    await shot('live');
    await page.evaluate(()=>{
      pending('fallback','HTTP 429 · 请求过于频繁，已保留原上下文');use({error:'HTTP 429'});
      active.add('reduce','skipped','本轮保留完整上下文');
      active.add('draft','ok');
      active.add('save','failed','存档读回不一致');
      active.finish({outcome:'failed',where:'save',reason:'存档读回不一致。请保留当前页面，重试保存。',revision:411,notes:['apiKey=secret-sample','<img src=secret onerror="window.injection=true">']});
    });
    await page.locator('[data-do=jump]').waitFor();
    await page.locator('.body').evaluate(e=>e.scrollTop=0);
    await shot('failure');
    const click=async selector=>page.locator(selector).click();
    await click('[data-do=jump]');
    assert.equal(await page.locator('[data-index="6"]').evaluate(e=>e.open),true);
    await click('[data-do=filter]');
    assert.equal(await page.locator('.step').count(),2);
    await click('[data-tab="1"]');
    assert.match(await page.locator('.body').innerText(),/缓存 155/);
    await click('[data-tab="2"]');
    assert.match(await page.locator('.body').innerText(),/命中 12/);
    assert.match(await page.locator('.body').innerText(),/私密标题样例/);
    await click('[data-do=copy]');
    const report=await page.evaluate(()=>window.copied);
    assert.match(report,/HTTP 429/);assert.match(report,/存档读回不一致/);
    assert.doesNotMatch(report,/secret-sample|私密标题样例/);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('私密标题样例')),false);
    await click('[data-do=close]');
    await page.evaluate(async()=>{window.copied='';await center.quickCopy();});
    assert.equal(await page.evaluate(()=>window.copied),report);
    await page.evaluate(()=>center.show());
    const download=page.waitForEvent('download');
    await click('[data-do=download]');
    assert.match((await download).suggestedFilename(),/\.txt$/);
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied')};document.execCommand=()=>false;});
    await click('[data-do=copy]');
    assert.equal(await page.locator('.preview').inputValue(),report);
    await shot('copy');
    await click('[data-do=close]');
    await page.evaluate(()=>openTest());
    await click('[data-tab="3"]');
    await click('[data-kind="剧情"]');
    assert.equal(await page.locator('[data-history]').count(),1);
    await click('[data-kind="检索"]');
    assert.equal(await page.locator('[data-history]').count(),1);
    await click('[data-history="1"]');
    assert.match(await page.locator('.bar').innerText(),/本地查库/);
    await click('[data-do=preview]');
    assert.doesNotMatch(await page.locator('.preview').inputValue(),/429/);
    await click('[data-do=close]');
    assert.equal(await page.evaluate(()=>!!window.injection),false);
    assert.deepEqual(errors,[]);
    console.log(width,height,'layout, progress, drill-down, reports, copy fallback, history OK');
    await page.close();
  }
} finally {await browser.close();}
