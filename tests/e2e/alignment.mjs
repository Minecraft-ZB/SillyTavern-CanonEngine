// Synthetic alignment editor. All marks live in this page's memory, never in a host or save.
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const script = buildSync({ stdin: { resolveDir: process.cwd(), contents: `
  import { GraphPanel } from './src/core/ui/graph';
  const order = Array.from({length:260}, (_,i) => ({
    id:'ref:'+i, originalId:String(i), rank:i+1, caption:'第 '+(i+1)+' 幕',
    title:i===116?'驳船入港':i===117?'查清货单':'旧城档案 '+(i+1),
    summary:'序幕中的航程 <img src=x onerror="bad()">', source:'港口卷宗 '+i,
    phase:i<117?'done':i===117?'next':'pending',
  }));
  const historical = (id,title,tick) => ({id,title,tick,lane:'SOFT',when:'D0',summary:'原作计划'});
  const legacy = [historical('delay','航班延误',10),historical('storm','遭遇风暴',20)];
  const pack = {nodes:legacy,edges:[],arcs:[],nowTick:90,overview:{
    lanes:[{id:'order',side:'pack',title:'原作顺位',nodes:order},
      {id:'SOFT',side:'pack',title:'历史包',nodes:legacy.map(n=>({...n,id:'pack:'+n.id,caption:n.when}))}],
    edges:[{from:'ref:116',to:'play:landing',kind:'enacted'}],
  }};
  const current = {nodes:[
    {...legacy[0],status:'diverged',account:'实际改乘铁路'},
    {...legacy[1],status:'omitted'},
    {id:'extra',lane:'RUNTIME',title:'桥下拾得铜币',summary:'一枚未刻字的铜币。',when:'D0',tick:50},
    {id:'landing',lane:'RUNTIME',title:'船员靠岸',summary:'水手们收起缆绳。',when:'D0',tick:90,members:['o1']},
    {id:'hidden',lane:'RUNTIME',title:'不可见的消息',summary:'不应出现',when:'D0',tick:92,masked:true},
  ],edges:[],arcs:[],nowTick:90};
  const panel = new GraphPanel(()=>({pack,current,spoilers:false}),()=>{});
  let marks=[];
  window.calls=[];
  panel.alignmentEditor={
    read:()=>marks,
    save:async mark=>{
      window.calls.push({...mark});
      marks=marks.filter(m=>m.playId!==mark.playId);
      if(mark.kind!=='clear')marks.push({...mark});
    }
  };
  window.snapshot=()=>JSON.stringify({pack,current});
  window.reopen=()=>panel.toggle(true);
  panel.toggle(true);
` }, bundle:true, platform:'browser', write:false }).outputFiles[0].text;

const browser = await chromium.launch({ headless:true });
try {
  for (const [width,height] of [[1366,850],[390,844],[320,568],[844,390]]) {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:true, hasTouch:true });
    page.setDefaultTimeout(3000);
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*', route=>route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Microsoft YaHei,sans-serif}</style>'}));
    await page.goto('http://alignment.invalid/');
    await page.addStyleTag({path:'style.css'});
    await page.addScriptTag({content:script});
    const $ = s=>page.locator(s);
    const act = id=>$('[data-act="'+id+'"]').tap();
    const cmd = id=>$('[data-wa="'+id+'"]').first().tap();
    const frame = ()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const writes = ()=>page.evaluate(()=>window.calls);
    const source = await page.evaluate(()=>window.snapshot());
    const stage = $('.wa-port'), hot = $('.wa-here'), side = $('.wo-side');
    const played = hot.locator('.wa-row').filter({hasText:'船员靠岸'});
    const cdp = await page.context().newCDPSession(page);
    const touchDrag = async (el,dx,dy)=>{
      const b=await el.boundingBox(), x=b.x+b.width/2, y=b.y+b.height/2;
      const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      await touch('touchStart',[{x,y}]);
      for(let i=1;i<=5;i++)await touch('touchMove',[{x:x+dx*i/5,y:y+dy*i/5}]);
      await touch('touchEnd',[]);
      await frame();
    };
    const aligned = async () => {
      await frame();
      const upper = await hot.locator('.wa-ref').boundingBox(), lower = await played.boundingBox();
      const port = await stage.boundingBox();
      assert.ok(upper && lower && upper.y+upper.height<=lower.y, 'original above play '+width);
      const center = b=>b.x+b.width/2;
      assert.ok(Math.abs(center(upper)-center(lower))<3 && Math.abs(center(upper)-center(port))<3,'aligned and centered '+width);
    };
    assert.equal(await $('.wa-app').count(),0);
    await act('compare');
    await aligned();
    assert.match(await hot.innerText(),/驳船入港/);
    assert.match(await $('.wa-summary').innerText(),/第 117 幕.*第 118 幕/);
    assert.equal(await $('.wa-app img').count(),0);
    assert.ok(await $('.wa-cell').count()<30,'bounded rendering');
    assert.ok(await $('.wa-tools,.wa-options,.wa-stage,.wa-rail,.wa-grip').evaluateAll(els=>els.every(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=-1 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1;
    })), 'viewport '+width);
    const divider=$('.wa-grip'), start=(await divider.boundingBox()).y;
    await touchDrag(divider,0,16);
    assert.ok((await divider.boundingBox()).y>start+4,'touch changes the split '+width);
    await divider.press('Enter');
    const before=await stage.evaluate(el=>el.scrollLeft);
    await touchDrag(played,-82,0);
    assert.ok(await stage.evaluate(el=>el.scrollLeft)>before+20,'swipe moves both tracks '+width);
    assert.equal(await side.isVisible(),false);
    await act('overview-now');
    await stage.press('Home');
    assert.equal(await $('.wa-rail input').inputValue(),'0');
    await stage.press('End');
    assert.ok(Number(await $('.wa-rail input').inputValue())>=259);
    await act('overview-now'); await aligned();
    await $('.wa-options select').selectOption('diverged');
    assert.equal(await $('.wa-diverged').count(),1);
    assert.match(await $('.wa-omitted').innerText(),/未发生/);
    assert.equal(await $('.wa-omitted .wa-row').count(),0);
    await $('.cg-q').fill('不可见的消息');
    await page.waitForTimeout(250);
    assert.equal(await $('.wa-cell').count(),0);
    await act('overview-now'); await aligned();
    await played.tap();
    assert.match(await side.locator('.wa-reason').innerText(),/直接证据/);
    const dim=width<=760?'height':'width', initial=(await side.boundingBox())[dim];
    const detailGrip=$('.wo-detail-grip');
    await touchDrag(detailGrip,width<=760?0:-32,width<=760?-20:0);
    assert.ok((await side.boundingBox())[dim]>initial+8,'resize detail '+width);
    await detailGrip.press('Enter');
    await cmd('diverge');
    await $('.wa-find').fill('118');
    await cmd('target');
    assert.match(await side.innerText(),/查清货单/);
    assert.equal(await $('.cg-q').evaluate(el=>el.readOnly),true);
    assert.deepEqual(await writes(),[]);
    await cmd('return');
    assert.equal(await $('.cg-q').evaluate(el=>el.readOnly),false);
    await cmd('diverge');
    await $('.wa-find').fill('查清货单');
    await cmd('target'); await cmd('save'); await aligned();
    const mark={playId:'play:landing',originalId:'ref:117',kind:'diverged'};
    assert.deepEqual(await writes(),[mark]);
    // Short rows hide the secondary label. The full record remains in the detail sheet.
    assert.match(await hot.innerText(),/偏离原作/);
    await act('close');
    await page.evaluate(()=>window.reopen());
    await act('compare'); await aligned();
    assert.match(await hot.innerText(),/查清货单/);
    await played.tap();
    assert.match(await side.locator('.wa-reason').innerText(),/手动/);
    await cmd('clear');
    assert.deepEqual(await writes(),[mark]);
    await cmd('save'); await aligned();
    assert.deepEqual(await writes(),[mark,{playId:'play:landing',kind:'clear'}]);
    assert.match(await hot.innerText(),/驳船入港/);
    await act('alignment-toggle');
    assert.ok(await $('.wo-double').isVisible());
    await act('alignment-toggle'); await aligned();
    assert.equal(await page.evaluate(()=>window.snapshot()),source);
    assert.deepEqual(errors,[]);
    await cdp.detach();
    await page.close();
    console.log('alignment ok',width,height);
  }
} finally { await browser.close(); }
