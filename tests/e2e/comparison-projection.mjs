// Synthetic 514-scene save. No model, live host, network or persistent marks.
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const { chromium }=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const script=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  import { GraphPanel } from './src/core/ui/graph';
  const scenes=Array.from({length:514},(_,i)=>({
    id:'ref:'+i,rank:i+1,title:['灯塔复明','渡船出港','船队停泊','码头接应'][i-115]||'港口旧事 '+(i+1),
    phase:i<119?'done':i===119?'next':'pending',caption:'第 '+(i+1)+' 幕',
    summary:'原作对照内容 <img src=x onerror=bad()>',source:'卷宗 '+(i+1),
  }));
  const pack={arcs:[],nowTick:690,origin:{y:2032,m:10,d:18},
    nodes:[-100000,30,180,560,20000].map((tick,i)=>({
      tick,id:'date'+i,when:'D0',title:'定期巡航'+i,summary:'海岸例行巡航',lane:'FREE',
    })),
    edges:[{from:'date1',to:'date2',kind:'enables'}],
    order:{start:1,at:119,scenes},overview:{
      lanes:[{side:'pack',id:'order',title:'顺位',nodes:scenes},
        {side:'pack',id:'history',title:'历史',nodes:[{id:'ref:port',title:'港口旧约',summary:'补充资料',caption:'日期未定'}]}],
      edges:[{from:'ref:115',to:'play:ab',kind:'enacted'},{from:'ref:116',to:'play:ab',kind:'enacted'},
        {from:'ref:116',to:'ref:117',kind:'enables',note:'AI 推定因果 · 停泊'},
        {from:'ref:117',to:'ref:118',kind:'enables',note:'手动指定前因 · 码头'},
        {from:'ref:118',to:'ref:119',kind:'enables',note:'AI 推定因果 · 海岸'},
      ],
    },
  };
  const play=(id,title,tick)=>({id,tick,when:'本局 '+tick,summary:'本局所见',title,lane:'RUNTIME',status:'runtime'});
  const current={nodes:[
      play('prologue','听说旧约',50),play('ab','重新点亮航灯',280),
      play('b','南下的船驶离港区',480),play('c','在港外停留一夜',605),
      play('d','水手带回物资',690),play('aside','船长过生日',700),
    ],edges:[{from:'c',to:'d',kind:'cause'}],arcs:[],nowTick:690,origin:pack.origin};
  const marks=[
    {playId:'play:prologue',originalId:'ref:port',kind:'match'},
    {playId:'play:b',originalId:'ref:116',kind:'match',aiReason:'船离开港湾'},
    {playId:'play:c',originalId:'ref:117',kind:'diverged',impact:'船员未能登岸'},
    {playId:'play:d',originalId:'ref:118',kind:'partial',aiReason:'人员不同 <img src=x onerror=bad()>',impact:'保留了船上物资'},
    {playId:'play:aside',kind:'uncertain',aiReason:'未核实'},
  ];
  window.calls=[];
  window.reads=0;
  const panel=new GraphPanel(()=>({pack,current,spoilers:false}),()=>{},async(...args)=>window.calls.push(args));
  panel.alignmentEditor={read:()=>{window.reads++;return marks},save:async(...args)=>window.calls.push(args)};
  window.snapshot=()=>JSON.stringify([pack,current,marks]);
  panel.toggle(true);
`},write:false,bundle:true,platform:'browser'}).outputFiles[0].text;
const browser=await chromium.launch({headless:true});
try {
  for(const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]){
    const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
    const errors=[];
    page.setDefaultTimeout(3000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Microsoft YaHei,sans-serif}</style>'}));
    await page.goto('http://comparison.invalid/');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:script});
    const $=s=>page.locator(s);
    const step=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const act=async id=>{await $('[data-act="'+id+'"]').first().tap();await step()};
    const search=async q=>{await $('.cg-q').fill(q);await page.waitForTimeout(250);await step()};
    const shot=async name=>{
      if(process.env.CE_PREVIEW_DIR)await page.screenshot({path:resolve(process.env.CE_PREVIEW_DIR,'pairs-'+name+'-'+width+'.png')});
    };
    const top=$('.cg-node.cg-projected-partial'),bottom=$('.cg-node[data-id="play:d"]');
    const assertAligned=async(a,b)=>{
      const [left,right]=await Promise.all([a.boundingBox(),b.boundingBox()]);
      assert.ok(left&&right&&Math.abs(left.x-right.x)<1,'same horizontal position '+width);
      for(const node of [a,b])assert.ok(await node.evaluate(el=>{
        const bounds=el.closest('svg').getBoundingClientRect();
        return [...el.querySelectorAll('text')].every(text=>{
          const rect=text.getBoundingClientRect();
          return rect.left>=bounds.left-1&&rect.right<=bounds.right+1&&rect.top>=bounds.top-1&&rect.bottom<=bounds.bottom+1;
        });
      }),'titles and captions visible '+width);
    };
    const source=await page.evaluate(()=>window.snapshot());
    await act('compare');
    await act('map');
    if(await $('.cg-story-strip.is-collapsed').count()){await $('[data-story-toggle]').tap();await step();}
    const reads=await page.evaluate(()=>window.reads);
    await shot('initial');
    assert.ok(await $('.cg-story-key').isVisible());
    assert.equal(await $('.cg-story-steps .cg-story-arrow.inferred').count(),1);
    assert.equal(await $('.cg-story-steps .cg-story-arrow.sequence').count(),4);
    assert.ok(await $('.cg-story-strip').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'header fits '+width);
    assert.match(await $('[data-track=pack] .cg-track-title').innerText(),/固定日期 5 件/);
    assert.match(await $('.cg-pair-jump').innerText(),/借本局时间 4幕.*补充1条.*6处/);
    assert.ok(await $('.cg-track-title').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await assertAligned(top,bottom);
    if(width===1366){
      await top.hover();
      assert.equal(await $('.cg-node.cg-pair-lit').count(),2);
      await page.mouse.move(12,12);
      assert.equal(await $('.cg-node.cg-pair-lit').count(),0);
    }
    await $('.cg-pair-jump').tap();
    await step();
    assert.equal(await $('.cg-pair-lit').count(),2);
    await search('第119幕');
    await assertAligned(top,bottom);
    assert.equal(await $('.cg-node').count(),2);
    assert.equal(await $('.cg-edge').count(),0);
    await shot('paired');
    await act('in');
    await assertAligned(top,bottom);
    await act('out');
    await bottom.tap();
    await step();
    const detail=$('.cg-detail');
    assert.match(await detail.innerText(),/AI · 局部改写/);
    assert.match(await detail.innerText(),/保留了船上物资/);
    assert.equal(await detail.locator('img').count(),0);
    await $('.cg-pair-info [data-related]').first().tap();
    assert.match(await detail.innerText(),/原作日期未定。借用本局时间定位/);
    assert.match(await detail.innerText(),/码头接应/);
    assert.equal(await detail.locator('img').count(),0);
    await shot('detail');
    await act('back');
    await assertAligned(top,bottom);
    assert.equal(await $('.cg-node.cg-pair-lit').count(),2);
    await search('重新点亮航灯');
    assert.equal(await $('.cg-node.cg-projected').count(),2);
    await $('.cg-node[data-id="play:ab"]').tap();
    assert.equal(await $('.cg-pair-info button').count(),2);
    await act('back');
    await search('第117幕');
    assert.equal(await $('.cg-node.cg-projected').count(),2);
    await $('.cg-node.cg-projected').first().tap();
    assert.match(await detail.innerText(),/同一条原作的其他对应/);
    await $('.cg-pair-info button').last().tap();
    await act('back');
    assert.ok(await $('.cg-node[data-id="play:b"]').evaluate(el=>el.classList.contains('cg-pair-lit')));
    await search('旧约');
    assert.match(await $('.cg-node.cg-projected').textContent(),/补充/);
    await search('第514幕');
    assert.equal(await $('.cg-node').count(),0);
    assert.match(await $('.cg-story-steps').innerText(),/第 514 幕/);
    await search('船长过生日');
    assert.equal(await $('.cg-node.cg-projected').count(),0);
    await search('');
    await $('.cg-story-steps [data-story-target="120"]').tap();
    await step();
    assert.match(await detail.innerText(),/等待剧情触发/);
    assert.match(await detail.innerText(),/前因 · AI 推定/);
    assert.equal(await detail.locator('img').count(),0);
    await shot('future');
    await $('.cg-story-nav [data-story-target="119"]').first().tap();
    await step();
    assert.match(await detail.innerText(),/AI · 局部改写/);
    assert.match(await detail.innerText(),/前因 · 手动/);
    await act('back');
    await assertAligned(top,bottom);
    await act('net-focus');
    await $('.cg-story-goto input').fill('514');
    await $('[data-story-jump]').tap();
    await step();
    assert.match(await detail.innerText(),/第 514 幕/);
    assert.ok(await $('.cg-story-nav [data-story-target="515"]').isDisabled());
    await act('back');
    assert.equal(await $('.cg-story-steps [data-story-target="514"]').count(),1);
    await $('[data-story-next]').tap();
    assert.match(await detail.innerText(),/第 120 幕/);
    await act('back');
    await act('net-focus');
    await act('fit');
    await act('now');
    assert.equal(await page.evaluate(()=>window.snapshot()),source);
    assert.deepEqual(await page.evaluate(()=>window.calls),[]);
    assert.equal(await page.evaluate(()=>window.reads),reads+1);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('ok',width,height);
  }
} finally {await browser.close()}
