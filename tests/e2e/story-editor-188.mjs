// Offline editor regression. No host connection, mutable save or model.
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const js=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  export {lineEditor} from './src/hosts/sillytavern/atlas-line-editor';
  export {chapterOrder,classifyEntries} from './src/hosts/sillytavern/atlas-order';
`},bundle:true,write:false,globalName:'desk',format:'iife'}).outputFiles[0].text;
const browser=await chromium.launch();
try{
  for (const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(3000);
    await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <dialog id="ce-atlas"><div class="ws-layer"><article>
      <h3>原作时间线 · 检查与修改（含剧透）</h3><div class="ws-message">使用已有资料。</div>
      <div class="ws-options"><button>返回</button><button class="ws-primary"></button></div>
      </article></div></dialog>`);
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:js});
    await page.evaluate(()=>{
      document.querySelector('dialog').showModal();
      const scenes=[['主线剧情','港口封锁'],['主线剧情','航灯修复'],['支线任务','采购药材'],
        ['人物往事','童年失散'],['剧中剧','国王登基'],['物品档案','蓝色钥匙']];
      const safe=scenes.map(([title,body],i)=>({hash:'unit'+i,body,refs:[{title,uid:i,book:'港口',part:1}]}));
      const list=scenes.map(([,title],i)=>({hash:safe[i].hash,index:0,quote:title,
        row:{id:'r'+i,title,source:'港口 · #'+i,summary:title+'的场景',tick:100+i*60,timeNote:'日期 · AI 推定　时刻 · AI 推定'}}));
      const book={safe,list,timing:list.map((_,at)=>({at})),origin:{y:2026,m:3,d:4}};
      const entries=list.map(cue=>({cue,row:{...cue.row},reason:'本地计划',state:'ai'}));
      entries[1].row.causeId='r0';
      const before=JSON.stringify(book);
      desk.classifyEntries(book,entries);
      const reclassify=()=>desk.chapterOrder(book,{},entries);
      const collect=desk.lineEditor(document.querySelector('.ws-message'),document.querySelector('.ws-primary'),
        book,entries,true,undefined,{enabled:true,retained:[],preferred:reclassify(),reclassify});
      window.read=()=>{
        const {selected,order}=collect();
        return {ids:order?.ids,start:order?.startId,count:selected.length,
          story:selected[0].row.story,cause:selected[1].row.causeId,unchanged:before===JSON.stringify(book)};
      };
    });
    const read=()=>page.evaluate(()=>window.read());
    const $=s=>page.locator(s);
    const filter=page.getByLabel('按编排依据筛选'),kind=$('[data-f=kind]'),apply=$('.ws-primary');
    const back=async()=>{if(await $('.al-return').isVisible())await $('.al-return').click()};
    const fit=()=>page.evaluate(()=>[...document.querySelectorAll('dialog,article,.at-line,.al-tools,.al-list,.al-edit')].every(
      el=>!el.clientWidth||el.scrollWidth<=el.clientWidth+1));
    const original=await read();
    assert.deepEqual(original.ids,['r0','r1']);
    assert.equal(original.count,6);
    assert.ok(original.unchanged);
    assert.ok(await fit());
    for(const [name,size] of [['side',1],['past',1],['fiction',1],['unknown',1],['main',2]]){
      await filter.selectOption('story-'+name);
      assert.equal(await $('.al-list [data-entry]').count(),size,name);
      assert.match(await filter.locator('option:checked').innerText(),new RegExp(' · '+size+'$'));
      assert.deepEqual(await read(),original);
    }
    await $('[data-entry=r0]').click();
    assert.ok(await fit());
    assert.equal(await kind.inputValue(),'main');
    await kind.selectOption('fiction');
    const changed=await read();
    assert.equal(changed.story.kind,'fiction');
    assert.equal(changed.story.manual,true);
    assert.equal(changed.count,6);
    assert.equal(changed.cause,undefined);
    assert.deepEqual(changed.ids,['r1']);
    assert.ok(changed.unchanged);
    assert.ok(await apply.isDisabled(),'changing the start requires a fresh choice');
    await $('.al-reset').click();
    assert.deepEqual(await read(),original);
    assert.ok(await apply.isEnabled());
    await back();
    await $('[data-entry=r1]').click();
    await kind.selectOption('side');
    assert.deepEqual((await read()).ids,['r0']);
    assert.ok(await apply.isEnabled());
    await back();
    await filter.selectOption('story-side');
    assert.equal(await $('.al-list [data-entry]').count(),2);
    await $('[data-entry=r1]').click();
    await $('.al-reset').click();
    assert.deepEqual(await read(),original);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('story editor ok',width,height);
  }
}finally{await browser.close()}
