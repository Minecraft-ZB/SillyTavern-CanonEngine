// Offline browser coverage. No host, user data or model connection required.
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const script = buildSync({ stdin: { contents: `
import { GraphPanel } from './src/core/ui/graph';
import { setLang } from './src/core/ui/i18n';
window.setLang = setLang;
const points = [
  ['信使抵达旧港','来自北方的信使带来一封密封的信。','occurred'],
  ['灯塔熄灭','守塔人没有按时点灯，远洋船队被迫在港外停泊。','diverged'],
  ['在钟楼发现线索','一张潮汐表夹在值班记录里，上面的时间被人改过。','runtime'],
  ['潮水退去，旧航道重新开放','巡逻队确认退潮时间，比原定计划提前打开了东侧闸门。','diverged'],
  ['码头上的会面','傍晚的雾散了，船长带来一份新的航线图。','runtime'],
  ['议会表决','各方仍在讨论港口的开放方案。','pending'],
];
const nodes = points.map(([title,summary,status],i) => ({
  title,summary:i===3?'议会要求巡逻队等到天亮再打开闸门。':summary,account:i===3?summary:undefined,status,id:'e'+i,arc:'a',lane:status==='runtime'?'RUNTIME':'SOFT',
  refs: [{name:i%2?'信使':'船长',type:'Person',id:i%2?'p1':'p2',kind:'Actor'},
    {name:i%3?'防波堤':'码头',type:'Place',id:i%3?'l1':'l2',kind:'At'},
    ...(i<3?[{name:'守塔人',type:'Person',id:'p3',kind:'Actor'}]:[])],
  tick: i < 2 ? -1200+i*180 : i*180, when:'旧港 · 第七区', detail:['目击记录已归档。'], focused:i===5
}));
nodes.push({id:'secret',tick:1860, title:'隐藏的船队',summary:'港湾',lane:'HARD',status:'future',when:'明天'});
const data = { nodes, arcs:[{id:'a', title:'旧港纪事'}],origin:{y:2026,m:6,d:4}, nowTick:795,
 edges: [{from:'e2',to:'e3',kind:'cause'},{from:'e3',to:'e4',kind:'enables'}] };
let sp = false;
const panel = new GraphPanel(()=>({current: sp ? data : {...data,nodes:nodes.map(n=>n.id==='secret'?{...n,title:'???',summary:'',masked:true}:n)},
  pack:{...data,order:window.testOrder,nodes:nodes.filter(n=>n.lane!=='RUNTIME').map(n=>({...n,status:undefined,account:undefined}))},spoilers:sp}),v=>sp=v,
  async(action,id)=>window.actions.push([action,id]),()=>[],
  ()=>({now:[{name:'商船队',leader:'信使',members:['船长','守塔人'],status:'巡航'}],changes:[],hidden:0}),
  ()=>({people:[{name:'信使',versions:[]}],hidden:0}),
  (spoilers,scope)=>scope==='canon' ? {rows:[{a:'先代船长',b:'镇长',source:'pack',bond:'原作邻居',state:'now'}],hidden:0}
    : scope==='shared' ? {rows:[{a:'船长',b:'守塔人',source:'shared',state:'now',bond:'',shared:{count:2,recent:['昨日 · 灯塔熄灭']}}],hidden:0}
    : ({rows:[{a:'船长',b:'信使',ids:['p2','p1'],playerId:'p2',player:true,source:'panel',panel:{affinity:52,trust:80,bond:'旧识',floor:15},bond:'旧识',state:'now',ab:{sees:'可靠的同伴',address:[{term:'老朋友',use:'always'}]},ba:{sees:'对港口很熟悉。'},together:'两人共同调查了潮汐记录。'.repeat(10)}],hidden:0}));
window.preferences={};
panel.configureView({light:false},value=>Object.assign(window.preferences,value));
window.actions=[];window.panel=panel;window.data=data;panel.toggle(true);
`,resolveDir:process.cwd() },write:false,platform:'browser',bundle:true}).outputFiles[0].text;
const browser=await chromium.launch({headless:true});
const failures=[];
try {
  for (const [width,height] of [[390,844],[1366,850],[2514,1326],[320,568],[360,740],[768,1024],[844,390],[1024,768],[1280,720]]) {
    const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(2400);
    page.on('pageerror',e=>failures.push(String(e)));
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#090f18;color:#eee;font-family:"Microsoft YaHei",sans-serif}</style>');
    await page.addStyleTag({path:resolve('style.css')});
    await page.addScriptTag({content:script});
    const $=s=>page.locator(s);
    const click=a=>$('[data-act="'+a+'"]').filter({visible:true}).first().click();
    const shot = async name=>{
      if(process.env.CANON_PREVIEW && [390,1366,320,844,2514].includes(width))await page.screenshot({path:resolve(process.env.CANON_PREVIEW,name+'-'+width+'.png')});
    };
    assert.ok(await $('.wo-app').isVisible());
    await click('list');
    await shot('events');
    await click('compare');
    await click('alignment-toggle');
    assert.ok(await $('.wo-double').isVisible());
    await click('map');
    const tracks=$('.cg-track .cg-svg');
    assert.equal(await tracks.count(),2);
    const aligned=async()=>{
      const boxes=await tracks.evaluateAll(ss=>ss.map(s=>[s.viewBox.baseVal.x,s.viewBox.baseVal.width,s.querySelector('.cg-now').getAttribute('x1')]));
      assert.deepEqual(boxes[0],boxes[1]);
      return boxes[0];
    };
    const initial=await aligned();
    assert.equal(await $('.cg-track[data-track=play] .cg-node[data-id="play:secret"]').count(),0);
    assert.equal(await $('.cg-track[data-track=play] .cg-edge-enables').count(),0);
    await shot('compare-plot');
    await click('in');
    assert.ok((await aligned())[1]<initial[1]);
    await click('now');
    await click('list');
    assert.equal(await $('.cg-comparison').count(),1);
    assert.equal(await $('.cg-comparison article section').count()%2,0);
    assert.equal(await $('.cg-comparison').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await shot('compare');
    await click('map');
    assert.equal(await tracks.count(),2);
    await $('.cg-q').fill('旧航道');
    await page.waitForTimeout(250);
    await $('.cg-node[data-id="play:e3"]').tap();
    assert.match(await $('.cg-detail').innerText(),/本局经历/);
    assert.match(await $('.cg-detail').innerText(),/提前打开/);
    assert.doesNotMatch(await $('.cg-detail').innerText(),/等到天亮/);
    assert.equal(await $('.cg-detail [data-act=force]').count(),0);
    await click('back');
    await $('.cg-node[data-id="pack:e3"]').tap();
    assert.match(await $('.cg-detail').innerText(),/原作参考/);
    assert.match(await $('.cg-detail').innerText(),/等到天亮/);
    assert.doesNotMatch(await $('.cg-detail').innerText(),/提前打开/);
    await click('back');
    await $('[data-mode=current]').click();
    const bounds=async sel=>page.locator(sel).evaluateAll(xs=>xs.filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect()).every(r=>r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1));
    const layout='.cg-pages button,.cg-head > button,.cg-source,.cg-bar > *, .cg-body';
    assert.ok(await bounds(layout), 'layout '+width);
    assert.equal(await $('.cg-stream').getByText('隐藏的船队').count(),0);
    const stickyCheck=async (selector,header)=>assert.ok(await $(selector).evaluate((port,sel)=>{
      const h=port.querySelector(sel),prev=port.scrollTop;
      port.style.overflowAnchor='none';port.scrollTop=0;
      const spacer=document.createElement('div');
      spacer.style.height='1600px';h.after(spacer);
      port.scrollTop+=h.getBoundingClientRect().top-port.getBoundingClientRect().top+250;
      const r=h.getBoundingClientRect(),y=port.getBoundingClientRect().top;
      const ok=port.scrollTop>0&&Math.abs(r.top-y)<=1&&h.contains(document.elementFromPoint(r.left+8,y+3));
      spacer.remove();port.scrollTop=prev;port.style.removeProperty('overflow-anchor');
      return ok;
    },header),header+' covers scrolled content '+width);
    await stickyCheck('.cg-stream','.cg-day');
    const pos=()=>$('.cg-stream').evaluate(el=>el.scrollTop);
    const row=$('.cg-event[data-index="3"]');
    await row.scrollIntoViewIfNeeded();
    const before=await pos();
    await row.tap();
    await shot('detail');
    assert.match(await $('.cg-detail h3').innerText(),/旧航道/);
    await stickyCheck('.cg-detail','.cg-detailbar');
    assert.match(await $('.cg-account').innerText(),/提前/);
    assert.match(await $('.cg-original').innerText(),/天亮/);
    await click('back');
    assert.ok(Math.abs(await pos()-before)<2,'restore scroll '+width);
    await row.tap();await $('[data-related="e4"]').click();
    assert.match(await $('.cg-detail h3').innerText(),/会面/);
    await click('back');
    await $('.cg-q').fill('不存在的事件');
    await page.waitForTimeout(250);
    await click('reset');
    await $('.cg-filters summary').click();
    await shot('filter');
    assert.ok(await bounds('.cg-filters .cg-options'),'filters '+width);
    await $('[data-scope=diverged]').click();
    assert.equal(await $('.cg-event').count(),2);
    await click('now');
    await $('.cg-date').selectOption('0');
    await click('relations');
    assert.equal(await $('.cn-node.cn-Person').count(),2);
    await $('.cn-node.cn-Person').first().tap();
    assert.match(await $('.cg-detail').innerText(),/旧识/);
    assert.match(await $('.cn-scores').innerText(),/信任\s*80/);
    if(width<=760){
      assert.equal(await $('.cn-bar').isVisible(),false);
      assert.equal((await $('.cg-detail').boundingBox()).width,width);
    }
    await click('back');
    assert.equal(await $('.cg-spoil').count(),0);
    await $('.cn-scope').selectOption('shared');
    await $('.cn-node.cn-Person').first().tap();
    await $('.cn-recent summary').click();
    assert.match(await $('.cn-recent').innerText(),/灯塔熄灭/);
    assert.doesNotMatch(await $('.cg-detail').innerText(),/旧识/);
    await click('back');
    await $('[data-mode=pack]').click();
    assert.ok(await $('.cn-node').filter({hasText:'镇长'}).count());
    await click('classic');
    assert.equal(await page.evaluate(()=>preferences.table),true);
    assert.match(await $('.cg-relations').innerText(),/原作邻居/);
    await $('[data-mode=current]').click();
    await $('.cn-scope').selectOption('story');
    assert.match(await $('.cg-relations').innerText(),/好感\s*52/);
    assert.doesNotMatch(await $('.cg-relations').innerText(),/原作邻居/);
    await shot('relations');
    assert.ok(await $('.cg-memberswrap').evaluate(e=>{
      const bar=document.querySelector('.cg-pager'),row=e.querySelector('tr:last-child');
      for(let i=0;i<22;i++)row.after(row.cloneNode(true));
      e.scrollTop=240;
      return e.scrollTop>0&&bar.getBoundingClientRect().bottom<=e.getBoundingClientRect().top+1;
    }),'pagination must stay outside the scrolling list '+width);
    assert.ok(await $('.cg-memberswrap').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'no horizontal table '+width);
    await click('nature');
    // A launcher added later by the host must not intercept taps on the last tab.
    await $('.cg-members-btn').evaluate(el=>{
      const b=el.getBoundingClientRect(),ball=document.createElement('div');
      ball.id='test-floating-launcher';
      ball.style.cssText='position:fixed;z-index:9999;width:52px;height:52px;left:'+(b.left+b.width/2-26)+'px;top:'+(b.top+b.height/2-26)+'px';
      document.body.append(ball);
    });
    await click('members');
    await $('#test-floating-launcher').evaluate(el=>el.remove());
    await $('.cg-q').fill('商船');
    await page.waitForTimeout(250);
    assert.match(await $('.cg-memberswrap').innerText(),/商船队/);
    await click('list');
    await $('.cg-spoil').check();
    assert.ok(await $('.cg-event').getByText('隐藏的船队').count());
    await $('.cg-spoil').uncheck();
    await click('map');
    await shot('network');
    assert.equal(await $('.cn-node.cn-Event').count(),7);
    assert.equal(await $('.cn-node.cn-Person').count(),3);
    assert.equal(await $('.cn-node.cn-Place').count(),2);
    assert.equal(await $('.cn-node.cn-Arc').count(),1);
    assert.equal(await $('.cg-detail').isVisible(),false);
    assert.ok(await $('.canon-graph-panel').evaluate(el=>el.clientWidth===innerWidth && el.clientHeight===innerHeight),'full screen '+width);
    const node=$('.cn-node.cn-Person').first();
    const hit=await node.locator('.cn-hit').boundingBox();
    const x=hit.x+hit.width/2,y=hit.y+hit.height/2;
    const transform=await node.getAttribute('transform');
    const wires=()=>$('.cn-wire').evaluateAll(xs=>xs.map(e=>e.getAttribute('d')).join(','));
    const original=await wires();
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+16,y+12,{steps:4});
    await page.mouse.up();
    assert.notEqual(await node.getAttribute('transform'),transform);
    assert.notEqual(await wires(),original);
    assert.equal(await $('.cg-detail').isVisible(),false);
    if(width<=760){
      const moved=await node.getAttribute('transform');
      await node.tap();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await page.keyboard.press('Escape');
      assert.equal(await $('.cg-detail').isVisible(),false);
      assert.equal(await node.getAttribute('transform'),moved);
    }
    await click('net-focus');
    assert.equal(await $('.cn-sidebar').isVisible(),false);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await shot('focus');
    await $('.cn-node.cn-Person').first().tap();
    assert.ok(await $('.cg-detail').isVisible());
    await click('net-center');
    await click('net-focus');
    if(!await $('.cn-sidebar').isVisible())await click('layers');
    assert.equal(await $('[data-layer=light]').isChecked(),false);
    await $('[data-layer=light]').check();await $('[data-layer=labels]').uncheck();
    assert.deepEqual(await page.evaluate(()=>[preferences.light,preferences.labels]),[true,false]);
    await $('[data-layer=labels]').check();
    await $('[data-layer=Place]').uncheck();
    assert.equal(await $('.cn-node.cn-Place').count(),0);
    await click('all-layers');
    await click('layers');
    const box=()=>$('.cg-svg').getAttribute('viewBox');
    const b=await box();
    await click('in');assert.notEqual(await box(),b);
    await click('fit');
    await shot('map');
    await click('now');
    const c=await box(),r=await $('.cg-svg').boundingBox();
    const cdp=await page.context().newCDPSession(page);
    const point=(x,y)=>({x:r.x+x,y:r.y+y});
    const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const gap=await $('.cg-svg').evaluate(svg=>{
      const r=svg.getBoundingClientRect();
      for(let y=10;y<r.height-5;y+=10)for(let x=75;x<r.width-5;x+=15){
        if(!document.elementFromPoint(r.x+x,r.y+y)?.closest('.cn-node')) return [x,y];
      }
    });
    await touch('touchStart',point(...gap)); await touch('touchMove',point(gap[0]-50,gap[1]+2)); await touch('touchEnd');
    assert.notEqual(await box(),c);
    const d=await box();
    await touch('touchStart',point(40,50),point(105,50));await touch('touchMove',point(20,50),point(155,50));await touch('touchEnd');
    assert.notEqual((await box()).split(' ')[2],d.split(' ')[2]);
    await click('classic');
    assert.ok(await $('.cg-node').count()>0);
    await click('compare');
    await click('map');
    assert.equal(await tracks.count(),2);
    await click('net-focus');
    assert.equal(await $('.cg-source').isVisible(),false);
    await click('net-focus');
    await $('[data-mode=current]').click();
    assert.equal(await $('.cg-svg').count(),1);
    await click('list');
    await $('[data-mode=pack]').click();
    assert.equal(await $('.cg-event').count(),5);
    assert.equal(await $('[data-act=force]').count(),0);
    await $('[data-mode=current]').click();
    assert.deepEqual(await page.evaluate(()=>window.actions),[]);
    if (width === 390 || width === 1366) {
      await page.evaluate(()=>{
        const g = window.data;
        for(let i=0;i<240;i++)g.nodes.unshift({...g.nodes[0], id:'new'+i, title:'较早的事件', tick:-3000-i});
        window.panel.refresh();
      });
      assert.ok(await $('.cg-event').count() <= 110);
      await click('earlier');
      assert.ok(await $('.cg-event').count() > 110);
      await $('.cg-date').selectOption('0');
      await click('later');
      await click('now');
      assert.ok(await $('.cg-marker').isVisible());
      await $('.cg-tools summary').click();
      assert.ok(await bounds('.cg-tools .cg-options'));
      await page.keyboard.press('Escape');
      assert.equal(await $('.cg-tools .cg-options').isVisible(),false);
      await click('map');
      await click('web');
      await click('net-next');
      assert.ok(await $('.cn-pagination button').first().isEnabled());
      await click('net-prev');
      await $('.cg-q').fill('防波堤');
      await page.waitForTimeout(250);
      assert.ok(await $('.cn-Place.cn-node').count()>0);
      await click('now');
      await click('list');
      await $('.cg-q').fill('议会表决');
      await page.waitForTimeout(250);
      await $('.cg-event').tap();
      await click('force');
      assert.deepEqual(await page.evaluate(()=>window.actions),[]);
      await click('force');
      assert.deepEqual(await page.evaluate(()=>window.actions),[['force','e5']]);
      await click('back');
      await page.evaluate(()=>{
        const g=window.data;
        // Large reference set, a far past prologue, several dozen events at once.
        for(let i=0;i<1804;i++)g.nodes.push({...g.nodes[0],id:'past'+i,status:'pending',lane:'FREE',tick:i?i*720:-1e9});
        for(let i=0;i<90;i++)g.nodes.push({...g.nodes[0],id:'active'+i,status:'runtime',lane:'RUNTIME',tick:795});
        window.panel.refresh();
      });
      await click('compare');
      await click('map');
      const start=await aligned();
      assert.ok(await $('.cg-node').count()<250);
      const upper=await tracks.first().getAttribute('viewBox');
      const lower=await tracks.last().getAttribute('viewBox');
      await tracks.last().press('ArrowDown');
      assert.notEqual(lower,await tracks.last().getAttribute('viewBox'));
      assert.equal(upper,await tracks.first().getAttribute('viewBox'));
      const pane=await tracks.last().boundingBox();
      const anchor={x:pane.x+100,y:pane.y+50};
      await touch('touchStart',anchor);
      await touch('touchMove',{...anchor,x:anchor.x-65});
      await touch('touchEnd');
      assert.notEqual((await aligned())[0],start[0]);
      await click('fit');
      assert.ok(await $('.cg-far').count()>0);
      await click('now');
      assert.equal((await aligned())[1],start[1]);
      assert.ok(await $('.cg-track[data-track=play] .cg-node').count()>0);
      assert.deepEqual(await page.evaluate(()=>window.actions),[['force','e5']]);
    }
    await click('close');
    assert.equal(await $('.canon-graph-panel').isVisible(),false);
    assert.equal(await page.evaluate(()=>typeof preferences.temporal),'boolean');
    await page.evaluate(()=>{ window.setLang('en');window.panel.toggle(true); });
    await click('list');
    assert.ok(await bounds(layout), 'English layout '+width);
    await $('.cg-filters summary').click();
    assert.ok(await bounds('.cg-filters .cg-options'),'English filters '+width);
    await click('close');
    await page.evaluate(()=>{
      window.setLang('zh');
      window.testOrder={start:5,at:9,scenes:Array.from({length:28},(_,i)=>({
        title:'序幕'+i,summary:'密约'+i+'<img src=x onerror=bad()>',source:'剧本',
      }))};
      window.panel.toggle(true);
    });
    assert.equal(await $('.cg-story-strip').count(),0);
    await click('compare');
    await click('alignment-toggle');
    assert.ok(await $('[data-track-id=order]').isVisible());
    await click('map');
    await $('.cg-story-strip').waitFor();
    if(await $('.cg-story-strip.is-collapsed').count())await $('[data-story-toggle]').click();
    assert.equal(await $('.cg-story-scene').count(),6);
    assert.match(await $('.cg-story-steps [aria-current]').textContent(),/序幕9/);
    await $('.cg-story-steps [aria-current]').click();
    assert.equal(await $('.cg-detail img').count(),0);
    assert.match(await $('.cg-detail').innerText(),/密约9/);
    await click('back');
    assert.ok(await bounds('.cg-story-strip,.cg-story-stack,.cg-body'),'ordered comparison '+width);
    await $('.cg-story-strip header button:not(.cg-story-toggle)').last().click();
    assert.match(await $('.cg-story-steps').textContent(),/序幕14/);
    await $('.cg-q').fill('密约27');
    await page.waitForTimeout(250);
    assert.equal(await $('.cg-story-scene').count(),1);
    assert.match(await $('.cg-story-steps').textContent(),/序幕27/);
    await $('.cg-q').fill('');
    await page.waitForTimeout(250);
    await shot('order');
    await click('close');
    await page.close();
    console.log('ok',width,height);
  }
  assert.deepEqual(failures,[]);
} finally { await browser.close(); }
