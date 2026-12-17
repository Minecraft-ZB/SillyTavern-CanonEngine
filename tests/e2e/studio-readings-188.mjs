// In-memory drafts only. No SillyTavern, user data, model or server.
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  export {openWorldStudio} from './src/hosts/sillytavern/world-studio';
  export {atlasDraft} from './src/hosts/sillytavern/atlas-pack';
  export {item} from './src/hosts/sillytavern/atlas-pipeline';
  export {referenceDraft} from './src/hosts/sillytavern/atlas-line-editor';
`},bundle:true,globalName:'studio',format:'iife',write:false,define:{'import.meta.url':'""'}}).outputFiles[0].text;
const browser=await chromium.launch();
try{
  for(const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:width<1000,hasTouch:width<1000});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',r=>{errors.push('unexpected request');return r.abort();});
    page.setDefaultTimeout(3000);
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body></body>');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:bundle});
    await page.evaluate(()=>{
      const refuse=()=>{throw Error('unexpected host operation');};
      window.SillyTavern={getContext:()=>({currentUser:{handle:'mock'},generateTaskSenders:{sendOpenAIRequest:refuse}})};
      const unit={hash:'book',refs:[{book:'北港',title:'馆藏《海鸟》',part:1,uid:'5'}],body:'类型：小说\n飞鸟归巢。',keys:[],lane:'综合'};
      const plot=studio.item({kind:'history',name:'小说里的海鸟',text:'飞鸟归巢。',quote:'飞鸟归巢',result:'找到岛屿。'});
      const approved=(...items)=>({reviewed:true,approved:true,items});
      const hidden={...unit,hash:'locked',gate:{path:['进度'],op:'>=',value:2}};
      const conditional={...plot,kind:'quest',condition:'借阅许可',keys:['书架'],text:'不可显示的条件内容'};
      const secret={...conditional,kind:'secret',condition:'',text:'不可显示的秘密'};
      const branch={...conditional,condition:'原作进程·好感达到10后解锁'};
      const atlas=studio.atlasDraft('港口',[unit,hidden],{book:approved(plot,conditional,secret,branch),
        locked:approved({...plot,text:'不可显示的变量内容'})});
      const entries=Array.from({length:82},(_,i)=>({
        row:{id:'ref_'+i,tick:i,title:i?'航行记录'+i:'收到邀请',source:'航海史卷'+i,
          summary:'仅供查看 <img src="bad"> '+('a'.repeat(240))+'\n后续记录'+i,
          story:{kind:i?['side','past','unknown','fiction'][i%4]:'main'}},
        cue:{row:{tick:i},quote:'',hash:'u',check:{day:'text',clock:'text'}},state:'source'
      }));
      const d=studio.referenceDraft('港口',{safe:[]},entries);
      d.world.sources.push(...atlas.world.sources.filter(x=>x.kind==='editorial'));
      const source=d.world.sources.find(x=>x.id.startsWith('fiction_'));
      d.world.sources.push({...source,id:'fiction_'+'a'.repeat(24),notes:'不可显示的损坏记录'},
        {...source,id:'fiction_'+'b'.repeat(24),notes:JSON.stringify({...JSON.parse(source.notes),gate:{}})},
        {...source,id:'brief_'+'c'.repeat(24)+'_0',title:'可补全资料',notes:'简略线索'},
        {...source,id:'story_future',title:'条件资料',notes:'不可显示的标题'},
        {...source,id:'story_other',kind:'primary',notes:'不可显示的原文'});
      const before=JSON.stringify(d);
      window.unchanged=()=>before===JSON.stringify(d);
      const open=draft=>studio.openWorldStudio({chatId:()=>'dummy'}, {},{refresh:refuse,configured:refuse,preview:refuse,start:refuse},draft);
      window.openLocked=()=>{
        document.querySelector('#ce-studio').remove();
        const locked=structuredClone(d);
        locked.world.sources=locked.world.sources.filter(s=>!s.id.startsWith('story_')&&s.id!==source.id);
        open(locked);
      };
      open(d);
    });
    const list=page.locator('#ws-events'),filter=page.locator('#ws-filter'),search=page.locator('#ws-find');
    assert.equal(await list.locator('[data-id]').count(),1);
    if(width<1000)await page.click('[data-pane="0"]');
    await page.click('[data-do=readings]');
    assert.equal(await filter.inputValue(),'readings');
    assert.equal(await list.locator('details').count(),80);
    assert.equal(await list.locator('[data-id],[data-expand],img,input').count(),0);
    assert.ok(await page.locator('[data-do=review]').isHidden());
    assert.match(await page.locator('#ws-stats').textContent(),/^82 条只读资料/);
    for(const label of ['支线','人物往事','虚构作品','待确认'])assert.ok((await list.textContent()).includes(label));
    await list.locator('summary').first().click();
    assert.match(await list.locator('details[open]').innerText(),/仅供查看 <img/);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#ce-studio,main,section,.ws-row,#ws-events,details[open]')]
      .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.id||e.className)),[]);
    await list.locator('[data-do=next]').click();
    assert.equal(await list.locator('details').count(),2);
    await search.fill('航海史卷80');
    assert.equal(await list.locator('details').count(),1);
    await search.fill('不可显示');
    assert.equal(await list.locator('details').count(),0);
    await search.fill('找到岛屿');
    assert.equal(await list.locator('details').count(),1);
    await list.locator('summary').click();
    assert.match(await list.innerText(),/飞鸟归巢/);
    assert.doesNotMatch(await list.innerText(),/record|gate|quote|keys/);
    await search.fill('');
    await filter.selectOption('brief');
    assert.equal(await list.locator('[data-expand]').count(),1);
    assert.doesNotMatch(await list.textContent(),/航行记录|海鸟/);
    await filter.selectOption('all');
    assert.equal(await list.locator('[data-id]').count(),1);
    assert.ok(await page.evaluate(()=>unchanged()));
    await page.evaluate(()=>openLocked());
    assert.ok(await page.locator('[data-do=readings]').isHidden());
    assert.ok(await filter.locator('option[value=readings]').evaluate(el=>el.hidden));
    assert.doesNotMatch(await page.locator('#ce-studio').textContent(),/不可显示/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Studio read-only references passed',width,height);
  }
}finally{await browser.close();}
