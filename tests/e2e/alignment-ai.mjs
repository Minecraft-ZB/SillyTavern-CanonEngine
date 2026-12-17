// No model or host. Exercise the confirmation, progress and result states on the real graph.
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const script=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  import { GraphPanel } from './src/core/ui/graph';
  const scene=(id,title,tick)=>({id,title,tick,lane:'RUNTIME',when:'第一天',summary:'港口的傍晚'});
  const pack={nodes:[],edges:[],arcs:[],nowTick:90,overview:{
    lanes:[{id:'order',side:'pack',title:'原作顺位',nodes:[
      {id:'ref:1',title:'驳船入港',summary:'船只在日暮时靠岸。',caption:'第 1 幕',phase:'before',rank:1},
      {id:'ref:2',title:'码头交货',summary:'船员交付货箱。',caption:'第 2 幕',phase:'next',rank:2},
    ]}],edges:[]}};
  const current={nodes:[scene('landing','船员抛锚',20),scene('meeting','船长缺席',30),
    scene('market','到集市交货',40),scene('coin','买糖糕',50)],edges:[],arcs:[],nowTick:90};
  const panel=new GraphPanel(()=>({pack,current,spoilers:false}),()=>{});
  let marks=[{kind:'aside',playId:'play:coin'}];
  window.historyLog=[];
  window.writes=[];
  window.pending=0;
  panel.alignmentEditor={
    read:()=>marks,
    save:async mark=>{
      if(mark.playId!=='play:market')throw Error('不应改变其他手动标记');
      window.writes.push(mark);
      marks=marks.filter(m=>m.aiReason||m.playId!==mark.playId);
      if(mark.kind!=='clear')marks.push(mark);
    },
    review:()=>({
      plan(){
        const saved=marks.filter(m=>m.aiReason).length;
        return {total:3-saved,pending:window.pending,groups:saved?0:2,maximum:4,characters:12508,saved,skipped:0,
          models:[{id:'assist',label:'协作连接 · 测试'},{id:'other',label:'备选模型 · <img src=x>'}],model:'assist'};
      },
      run(model,signal,update){
        window.historyLog.push(model);
        update({done:1,total:3,requests:1,maximum:4,stage:'核对港口场景'});
        return new Promise((resolve,reject)=>{
          signal.addEventListener('abort',()=>{window.historyLog.push('abort');reject(signal.reason)});
          window.fail=()=>reject(Error('模拟失败 <img src=x>'));
          window.complete=()=>{
            marks.push({kind:'match',playId:'play:landing',originalId:'ref:1',aiReason:'靠岸证据 <img src=x>'},
              {kind:'uncertain',playId:'play:meeting',aiReason:'还未交代船长去向'},
              {kind:'partial',playId:'play:market',originalId:'ref:2',aiReason:'交货地点改在集市',impact:'货款由商人代收'});
            window.pending=0;
            resolve({message:'核对完成',saved:2,uncertain:1,failed:0});
          };
        });
      },
      async undo(){window.historyLog.push('undo');marks=marks.filter(m=>!m.aiReason)}
    })
  };
  const task=panel.alignmentEditor.review;
  panel.alignmentEditor.review=async()=>{
    const item=task(),extra=window.extra;
    if(window.defer)await new Promise(resolve=>window.release=resolve);
    return {...item,plan:()=>({...item.plan(),...extra})};
  };
  panel.toggle(true);
`},bundle:true,platform:'browser',write:false}).outputFiles[0].text;
const browser=await chromium.launch({headless:true});
try {
  for(const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(3500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.abort());
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:15px Microsoft YaHei,sans-serif}</style>');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:script});
    const $=s=>page.locator(s);
    const open=()=>$('[data-wa=review]').tap();
    const act=id=>$('[data-review="'+id+'"]').tap();
    const screenshot=name=>process.env.ALIGNMENT_AI_PREVIEW&&page.screenshot({path:process.env.ALIGNMENT_AI_PREVIEW+'/'+name+'-'+width+'.png'});
    const log=()=>page.evaluate(()=>window.historyLog);
    const dialog=$('.wa-review'),submit=$('[data-review=run]'),filter=$('.wa-options select');
    const fits=async(selector)=>assert.ok(await $(selector).evaluateAll(nodes=>nodes.length&&nodes.every(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&r.top>=-1&&r.width>0&&r.height>0;
    })),selector+' fits '+width);
    await $('[data-act=compare]').tap();
    await fits('.wa-tools button, .wa-options select, .wa-stage');
    // An old book lookup must not reopen or replace a newer preview.
    await page.evaluate(()=>window.defer=true);
    await open();
    assert.equal(await submit.count(),0);
    await act('close');
    await page.evaluate(()=>{
      window.defer=false;
      window.extra={saved:2,recheck:1,reasons:['已有疑点 1 条 <img src=x>'],sourceCount:2,sourceWarning:'部分条目缺失 <img src=x>'};
    });
    await open();
    await page.evaluate(()=>window.release());
    assert.match(await dialog.innerText(),/已有疑点 1 条/);
    assert.match(await dialog.innerText(),/2 条原作候选可附世界书原文节选/);
    assert.match(await dialog.innerText(),/部分条目缺失/);
    assert.equal(await dialog.locator('img').count(),0);
    await act('close');
    await page.evaluate(()=>window.extra=undefined);
    await open();
    await fits('.wa-review, .wa-review footer button');
    assert.match(await dialog.innerText(),/最多 4 次/);
    assert.match(await dialog.innerText(),/计费/);
    assert.match(await dialog.innerText(),/不附世界书原文/);
    assert.equal(await dialog.locator('select').inputValue(),'assist');
    assert.equal(await dialog.locator('img').count(),0);
    await screenshot('preview');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await log(),[]);
    await open();
    await act('run');
    assert.match(await dialog.innerText(),/核对港口场景/);
    await act('close');
    await open();
    assert.deepEqual(await log(),['assist']);
    await act('stop');
    await dialog.waitFor({state:'hidden'});
    assert.match(await $('.wo-feedback').innerText(),/停止/);
    await page.evaluate(()=>window.pending=2);
    await open();
    assert.equal(await submit.isEnabled(),false);
    await dialog.locator('select').selectOption('other');
    assert.equal(await submit.isEnabled(),false);
    await dialog.locator('input').check();
    await act('run');
    await page.evaluate(()=>window.fail());
    await dialog.waitFor({state:'hidden'});
    assert.match(await $('.wo-feedback').innerText(),/模拟失败/);
    assert.equal(await $('.wa-app img').count(),0);
    await open();
    assert.equal(await submit.isEnabled(),false);
    await dialog.locator('input').check();
    await act('run');
    await page.evaluate(()=>window.complete());
    await dialog.waitFor({state:'hidden'});
    assert.match(await $('.wo-feedback').innerText(),/新标注 2 条 · 待我判断 1 条/);
    await filter.selectOption('unclear');
    assert.equal(await $('.wa-cell').count(),1);
    assert.match(await $('.wa-mid').innerText(),/待我判断/);
    await $('.wa-row').tap();
    assert.match(await $('.wa-reason').innerText(),/船长去向/);
    await $('[data-wa=close]').tap();
    await filter.selectOption('match');
    assert.match(await $('.wa-mid').innerText(),/AI · 已对应/);
    await $('.wa-row').tap();
    assert.match(await $('.wa-reason').innerText(),/靠岸证据/);
    assert.equal(await $('.wa-app img').count(),0);
    await filter.selectOption('impact');
    await $('.cg-q').fill('商人代收');
    assert.equal(await $('.wa-cell').count(),1);
    assert.match(await $('.wa-mid').innerText(),/AI · 局部改写/);
    await $('.cg-q').fill('');
    await $('.wa-mid button').tap();
    assert.match(await $('.wa-impact').innerText(),/货款由商人代收/);
    await screenshot('partial');
    const cmd=id=>$('[data-wa='+id+']').tap();
    const note=$('.wa-note textarea'),writes=()=>page.evaluate(()=>window.writes);
    await cmd('confirm-change');
    assert.equal(await note.inputValue(),'货款由商人代收');
    await screenshot('manual');
    await note.fill('{{user}}');
    await cmd('save');
    assert.match(await note.evaluate(t=>t.validationMessage),/纯文字/);
    assert.deepEqual(await writes(),[]);
    await note.fill('货款由信使代收');
    assert.deepEqual(await writes(),[]);
    await cmd('save');
    const mark={playId:'play:market',kind:'partial',originalId:'ref:2'};
    assert.deepEqual(await writes(),[{...mark,impact:'货款由信使代收'}]);
    await filter.selectOption('partial');
    await $('.wa-mid button').tap();
    assert.match(await $('.wa-impact').innerText(),/信使代收/);
    await cmd('confirm-change');
    await note.fill('');
    await cmd('save');
    assert.deepEqual((await writes())[1],mark);
    await filter.selectOption('impact');
    assert.equal(await $('.wa-cell').count(),0);
    await filter.selectOption('partial');
    await $('.wa-mid button').tap();
    await cmd('clear');
    await cmd('save');
    await filter.selectOption('impact');
    await $('.wa-mid button').tap();
    assert.match(await $('.wa-impact').innerText(),/商人代收/);
    await open();
    assert.equal(await submit.count(),0);
    assert.match(await dialog.innerText(),/0 次模型请求/);
    await act('undo');
    await act('close');
    assert.deepEqual(await log(),['assist','abort','other','assist']);
    await page.evaluate(()=>window.extra={saved:0,hasRecords:true});
    await open();
    assert.match(await dialog.innerText(),/另有已保存的核对记录/);
    await act('undo');
    assert.match(await dialog.innerText(),/手动标记下保留的 AI 结果/);
    await act('clear');
    await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.extra=undefined);
    assert.match(await $('.wo-feedback').innerText(),/撤销本局 AI 核对/);
    await filter.selectOption('aside');
    assert.equal(await $('.wa-cell').count(),1);
    assert.match(await $('.wa-cell').innerText(),/买糖糕/);
    await open();
    await act('run');
    await act('close');
    await $('[data-act=alignment-toggle]').tap();
    assert.deepEqual(await log(),['assist','abort','other','assist','undo','assist','abort']);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('AI alignment ok',width,height);
  }
}finally{await browser.close()}

