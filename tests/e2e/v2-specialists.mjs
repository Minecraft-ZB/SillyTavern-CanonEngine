import {createRequire} from 'node:module';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const scope=createHash('sha256').update(JSON.stringify(['demo','s','b','h'])).digest('hex');
const lib=await build({stdin:{contents:"export {sha256} from './src/core';export {searchRows} from './src/v2/search-index'; export {showRecall,monitorCenter} from './src/hosts/sillytavern/checkpoint';export {credentialLabel} from './src/hosts/sillytavern/live-recall';",resolveDir:process.cwd()},
  define:{__CANON_CHECKPOINT__:JSON.stringify(scope)},format:'iife',globalName:'Desk',bundle:true,write:false});
const browser=await chromium.launch();
try{
  for(const [width,height] of [[320,568],[390,844],[844,390],[1440,940]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:width<1000,hasTouch:width<1000});
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    page.setDefaultTimeout(3500);
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#192434">'}));
    await page.goto('http://localhost/synthetic');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:lib.outputFiles[0].text});
    await page.evaluate(scope=>{
      const occurrences=['约定','商场','礼物','关系','清晨见面','未公开'].map((title,i)=>({
        seq:i,occurrenceId:'evt'+i,actors:['p'],affected:[],locations:[],time:{lo:1,hi:4},visibility:{mode:i===5?'secret':'public',knower_ids:[]},
        origin:'gm',title,account:title+'的记录',outcome:[],causes:i===4?['evt2']:['evt4','evt5'],refPhrases:[]}));
      const ledgerRecords=[{sequence:1,recordId:'r',occurrences}];
      const c={enabled:true,revision:1,sessionId:'s',branchId:'b',packHash:'h',manifest:[],ledgerRecords};
      const ctx={chat:[],getRequestHeaders:()=>({})};window.SillyTavern={getContext:()=>ctx};
      const host={getCampaign:()=>c,chatId:()=>'demo',isGroup:()=>false};
      const index={state:{clock:{lo:5},occurrences:new Map(occurrences.map(e=>[e.occurrenceId,e]))},
        scanEntities:()=>[{id:'p',phrase:'阿甲'}],entityKind:()=> 'person',entityName:()=> '阿甲'};
      const engine={current:{index},isBusy:()=>false};
      const rows=Desk.searchRows(ledgerRecords);
      window.stats={calls:0,db:0,read:[],peak:0,active:0,blocked:false};
      window.fetch=async(url,init)=>{
        if(url==='/api/plugins/canon-memory/search'){
          const {terms,readIds}=JSON.parse(init.body);
          stats.db++;if(readIds.length)stats.read.push(readIds);
          return Response.json({scope,revision:1,count:rows.length,proof:Desk.sha256(JSON.stringify(rows)),assetCount:0,assetProof:Desk.sha256('[]'),
            hits:rows.filter(r=>r.keys.some(k=>terms.includes(k))).map(r=>r.id),evidence:readIds});
        }
        if(url==='/api/secrets/read')return Response.json({api_key_deepseek:[{label:Desk.credentialLabel,id:'demo'}]});
        if(url!=='/api/backends/chat-completions/generate')throw Error('unexpected transport');
        if(init.body.includes('未公开'))throw Error('private record');
        stats.calls++;stats.active++;stats.peak=Math.max(stats.peak,stats.active);
        if(stats.blocked)return new Promise(()=>{});
        await new Promise(ok=>setTimeout(ok,30));stats.active--;
        return Response.json({choices:[{message:{content:'{"ids":[1],"parents":[1]}'}}],usage:{prompt_tokens:120,completion_tokens:12}});
      };
      window.mon=()=>Desk.monitorCenter(host).latest;
      Desk.showRecall(host,engine);
    },scope);
    const click=async name=>page.getByRole('button',{name,exact:true}).click();
    const wait=async text=>{try{await page.getByText(text,{exact:false}).first().waitFor();}catch{throw Error((await page.locator('dialog').innerText())+' '+errors.join(','));}};
    const sizing=async()=>assert.ok(await page.locator('dialog').evaluate(e=>e.scrollWidth-e.clientWidth<3&&e.getBoundingClientRect().right<=window.innerWidth+1));
    const limit=page.getByLabel('每轮专项调用上限');
    assert.equal(await limit.inputValue(),'2');
    await page.getByPlaceholder('输入人物和想查的往事').fill('阿甲回忆商场礼物、关系和约定');
    await click('仅查数据库');await wait('预计派发 2 / 2');
    assert.equal(await page.evaluate(()=>stats.calls),0);await sizing();
    await limit.selectOption('4');await click('试跑专项召回');await wait('到第 1 层停止');
    const stats=await page.evaluate(()=>window.stats);
    assert.equal(stats.calls,4);assert.equal(stats.peak,2);assert.equal(stats.db,3);
    assert.deepEqual(stats.read,[['evt4']]);
    assert.deepEqual(await page.evaluate(()=>mon().calls.map(c=>c.input)),[120,120,120,120]);
    assert.doesNotMatch(JSON.stringify(await page.evaluate(()=>mon())),/清晨见面|礼物的记录|secret_id/);
    await sizing();
    if(process.env.MONITOR_SNAPSHOTS)await page.screenshot({path:join(process.env.MONITOR_SNAPSHOTS,'specialists-'+width+'.png')});
    await page.evaluate(()=>window.stats.blocked=true);
    await click('试跑专项召回');await wait('正在检索');await click('停止试跑');await wait('取消或超过');
    assert.equal(await page.evaluate(()=>window.stats.calls),6);
    if(width===390){
      await page.clock.install();
      await click('试跑专项召回');await wait('正在检索');
      await page.clock.fastForward(36000);
      await wait('取消或超过 35 秒');
      assert.equal(await page.evaluate(()=>window.stats.calls),8);
      assert.equal(await page.evaluate(()=>window.stats.read.length),1);
    }
    assert.deepEqual(errors,[]);await page.close();
    console.log(width,height,'dispatch, local-only, 4 calls / peak 2, 1 scoped lookup, stop OK');
  }
}finally{await browser.close();}
