// No account, host, model or live requests. In-memory public card variables only.
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  export {renderAssets} from './src/hosts/sillytavern/asset-ui';
  export {mountOverview} from './src/hosts/sillytavern/overview';
  export {readAssetReference} from './src/hosts/sillytavern/asset-reference';
  export {workshopStyle} from './src/hosts/sillytavern/workshop-style';
  export {assetStyle} from './src/hosts/sillytavern/asset-style';
`},bundle:true,globalName:'desk',format:'iife',write:false}).outputFiles[0].text;
const browser=await chromium.launch();
try{
  for(const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<1000,isMobile:width<1000});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(3000);
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><dialog id="ce-workshop" data-assets="yes"><div class="as-root"><div data-book></div></div></dialog>');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:bundle});
    await page.evaluate(()=>{
      const dialog=document.querySelector('dialog'),book=dialog.querySelector('[data-book]');
      const style=document.createElement('style');
      style.textContent=desk.workshopStyle+desk.assetStyle;
      dialog.prepend(style);
      dialog.showModal();
      const entry={role:'gm',messageId:'m',variantId:'v',contentHash:'h',index:0};
      const data={chatId:'demo',sessionId:'s',branchId:'b',enabled:true,manifest:[entry]};
      const player={常用武器:'木剑',贝币:200000,物品栏:{岛屿地图:{数量:2,描述:'从船长手中借来的地图'},古书:{数量:1}},债务:{}};
      const chat=[{mes:'正文',extra:{canonEngine:{mid:'m',vid:'v'}},variables:[{stat_data:{玩家:player}}]}];
      window.SillyTavern={getContext:()=>({chat,getCurrentChatId:()=>data.chatId,chatMetadata:{canonEngine:data}})};
      const actors=[{id:'p',name:'旅人',kind:'person',local:true,player:true},{id:'n',name:'向导',kind:'person',local:true},
        {id:'org',name:'远航公会',kind:'organization'},{id:'place',name:'港口',kind:'place'}];
      const refuse=()=>{throw Error('did not ask for a mutation or a model call')};
      const draft={actors,data,entries:[entry]};
      window.openPreview=()=>{
        dialog.close();
        data.binding={originDate:{y:602,m:1,d:1}};
        data.assetJournal=[];
        const engine={current:{index:{playerId:'p',entityName:()=> '旅人'},replay:{applied:[],state:{clock:{lo:25,hi:25}}}},
          campaign:()=>data,storyNow:()=>25};
        const overview=desk.mountOverview(engine,refuse,undefined,undefined,()=>desk.readAssetReference(window.SillyTavern.getContext(),data));
        overview.update({observe:()=>()=>{},stages:()=>''});
        overview.open();
        window.detach=()=>{chat[0].swipe_id=1;};
      };
      window.show=()=>desk.renderAssets(book,draft,{actor:'p',tab:0},false,refuse,refuse,refuse);
      window.register=()=>{
        data.assetJournal=[{id:'b',at:1,anchor:entry,ops:[{op:'register',owner:'p',name:'岛屿地图',count:1}]}];
        window.show();
      };
      window.show();
    });
    const select=page.locator('aside select'),text=()=>page.locator('.as-scroll').innerText();
    const tab=i=>page.locator('[data-asset="tab:'+i+'"]').click();
    assert.equal(await select.locator('option').count(),4);
    assert.equal(await select.locator('optgroup').count(),3);
    assert.match(await text(),/从船长手中借来的地图/);
    assert.match(await text(),/只读/);
    assert.equal(await page.locator('.as-line button').count(),0);
    await tab(1);assert.match(await text(),/木剑/);
    await tab(2);assert.match(await text(),/200,000/);
    await tab(3);assert.match(await text(),/未结借贷/);
    await tab(2);
    await page.locator('[data-kind="organization"]').click();
    assert.equal(await select.inputValue(),'org');
    assert.doesNotMatch(await text(),/200,000/);
    await page.locator('[data-kind=""]').click();
    await page.getByLabel('查找资产主体').fill('向导');
    assert.equal(await select.inputValue(),'n');
    assert.doesNotMatch(await text(),/200,000/);
    await page.getByLabel('查找资产主体').fill('未录入');
    assert.ok(await page.locator('[data-as-body]').isHidden());
    await page.evaluate(()=>window.register());
    assert.match(await text(),/插件账本 · 1 条/);
    assert.equal(await page.locator('.as-line:visible').count(),1);
    await page.locator('.as-compare summary').click();
    assert.equal(await page.locator('.as-line:visible').count(),3);
    assert.equal(await page.evaluate(()=>SillyTavern.getContext().chatMetadata.canonEngine.assetJournal.length),1);
    assert.equal(await page.evaluate(()=>document.querySelector('dialog').scrollWidth<=innerWidth&&
      document.querySelector('.as-root').scrollWidth<=innerWidth),true);
    await page.evaluate(()=>window.openPreview());
    const co=page.locator('#ce-overview');
    await co.locator('.co-bag summary').first().waitFor();
    assert.match(await co.locator('.co-money').innerText(),/200,000/);
    await co.locator('.co-bag summary').first().click();
    assert.match(await co.locator('.co-bag').innerText(),/从船长/);
    await page.evaluate(()=>window.detach());
    await co.locator('.co-bag summary').first().waitFor({state:'detached'});
    assert.doesNotMatch(await co.innerText(),/200,000/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('asset reference ok',width,height);
  }
}finally{await browser.close()}
