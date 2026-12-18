// Self-contained: intercept only the source lookup, leave the real editor and filters in place.
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=await build({entryPoints:['src/hosts/sillytavern/original-order-ui.ts'],globalName:'editor',
  format:'iife',bundle:true,write:false,plugins:[{name:'mock-book',setup(b){
    b.onResolve({filter:/^\.\/original-order-source$/},()=>({path:'books',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const inspectStories=rows=>window.inspect(rows);
      export const orderFromBooks=async()=>null;
    `}));
  }}]});
const browser=await chromium.launch();
try{
  for(const [width,height] of [[1366,850],[390,844],[320,568],[844,390],[568,320]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(3000);
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.evaluate(()=>{
      const rows=Array.from({length:515},(_,i)=>({id:'r'+i,title:'港口旧事 '+(i+1),
        source:'地图集 · #'+i+' · <img src=x>',summary:'泊位的故事 <img src=x>',tick:12,timeNote:'日期 · 推定'}));
      rows[514].story={kind:'fiction',reason:'书中虚构'};
      const saved=rows.slice(0,514).map(row=>row.id);
      const data={enabled:true,chatId:'a',binding:{originDate:{y:2000,m:2,d:1}},
        originalLine:rows.reverse(),originalOrder:{version:1,ids:saved,startId:saved[10]}};
      const before=JSON.stringify(data);
      window.reads=0;
      window.inspect=rows=>{
        window.reads++;
        return new Promise(resolve=>{
          window.finish=()=>resolve(new Map(rows.map(row=>[row.id,{kind:row.story?.kind||
            ({r513:'fiction',r0:'past',r1:'side',r2:'unknown'})[row.id]||'main',reason:'本地依据 <img src=x>'}])));
        });
      };
      let chat='a';
      window.switchChat=()=>{chat='b'};
      window.unchanged=()=>before===JSON.stringify(data);
      window.openOrder=()=>editor.openOriginalOrder({campaign:()=>data,host:{chatId:()=>chat},
        originalProgress:()=>({done:new Set()}),setOriginalOrder:()=>{throw Error('must not save')}});
      window.openOrder();
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const $=selector=>page.locator('#ce-original-order '+selector);
    await page.getByLabel('按进度筛选').selectOption('reference');
    assert.match(await $('.oo-list').innerText(),/不参与主线推进/);
    assert.equal(await $('.oo-list button').count(),0);
    await page.getByLabel('按进度筛选').selectOption('pending');
    await $('.oo-list [data-start]').first().click();
    assert.match(await $('.oo-first').innerText(),/港口旧事 12$/);
    await click('全部分类总览（只读）');
    await page.evaluate(()=>window.finish());
    const count=kind=>$('.oo-kinds [data-kind="'+kind+'"] b').innerText();
    assert.deepEqual(await Promise.all(['all','main','side','past','fiction','unknown'].map(count)),['514','510','1','1','1','1']);
    assert.equal(await $('footer').isVisible(),false);
    const noOverflow=()=>page.evaluate(()=>['dialog','main','.oo-list','.oo-kinds','.oo-tools'].every(s=>{
      const el=document.querySelector(s);return el.scrollWidth<=el.clientWidth+1;
    }));
    assert.ok(await noOverflow());
    await click('下一页');
    assert.match(await $('nav').innerText(),/2 \/ 37/);
    await page.getByLabel('搜索剧情分类').fill('第 ５１４ 幕');
    await page.waitForTimeout(250);
    assert.equal(await $('article').count(),1);
    assert.match(await $('article').innerText(),/港口旧事 514/);
    assert.match(await $('article').innerText(),/本地依据/);
    assert.match(await $('article').innerText(),/地图集/);
    await $('article summary').click();
    assert.match(await $('article').innerText(),/泊位的故事/);
    assert.equal(await $('img').count(),0);
    await page.getByLabel('搜索剧情分类').fill('');
    await page.waitForTimeout(250);
    await $('.oo-kinds [data-kind=fiction]').click();
    assert.equal(await $('article').count(),1);
    await page.getByLabel('查看分类范围').selectOption('all');
    assert.equal(await $('article').count(),2);
    assert.ok(await noOverflow());
    await click('返回生效队列');
    assert.match(await $('.oo-first').innerText(),/港口旧事 12$/);
    await click('全部分类总览（只读）');
    await $('.oo-kinds').waitFor();
    await page.keyboard.press('Escape');
    await $('.oo-first').waitFor();
    assert.equal(await page.evaluate(()=>window.reads),1);
    await click('核对并保存更改');
    assert.match(await $('.oo-review').innerText(),/港口旧事 12/);
    await click('关闭原作顺位');
    await page.locator('dialog').waitFor({state:'detached'});
    await page.evaluate(()=>window.openOrder());
    await click('全部分类总览（只读）');
    await page.evaluate(()=>{window.switchChat();window.finish()});
    assert.match(await $('main').innerText(),/聊天或原作线已变化/);
    assert.equal(await $('article').count(),0);
    assert.equal(await page.evaluate(()=>window.unchanged()),true);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('original classification preview ok',width,height);
  }
}finally{await browser.close()}
