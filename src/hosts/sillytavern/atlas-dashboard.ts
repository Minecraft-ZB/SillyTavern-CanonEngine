import {AtlasRun,type Stage,stageName,truncated} from './atlas-run';
import {ENGINE_RELEASE} from '../../core';
import type {options} from './atlas-controls';
import {clean} from './monitor-model';
import {ensureFeedbackStyle,renderErrorCard,renderPartialBanner} from './ui-feedback';
type Config=ReturnType<ReturnType<typeof options>['config']>;
export const panel=`<section id="at-dashboard" hidden>
  <div class="at-live-head"><h3>本轮进度</h3><button data-do="copyLog">复制诊断</button></div>
  <div id="at-partial"></div>
  <p id="at-caption"></p><progress id="at-meter" value="0" max="1"></progress>
  <div id="at-stages"></div>
  <div class="at-grid"><div><div id="at-workers-live"></div><p id="at-total"></p><small id="at-receipt"></small>
  <p id="at-actions">「暂停派发」会等已发请求完成。「停止」会尝试中断请求。两者都保留已缓存结果，已发请求仍可能收费。</p>
  </div><div><div id="at-why" hidden></div>
  <div id="at-track"><h3>正在请求</h3><pre id="at-active"></pre>
  <small>“模型处理中”表示酒馆已接单，可能仍在排队。仅显示请求进度，不读取模型思考内容。</small></div><h3>处理记录</h3>
  <p id="at-last"></p><pre id="at-log"></pre><small>复制前请核对，报错中可能有剧情片段。只列最近 20 条，复制包含本轮全部错误。</small></div></div>
  </section>`;
export function dashboard(d:HTMLDialogElement,valid:()=>boolean){
  ensureFeedbackStyle();
  const find=<T extends HTMLElement=HTMLElement>(s:string)=>d.querySelector<T>(s)!;
  const button=(op:string)=>find<HTMLButtonElement>('[data-do='+op+']');
  const view=find('#at-dashboard');
  const meter=find<HTMLProgressElement>('#at-meter');
  const bubble=document.createElement('button');
  bubble.id='ce-atlas-resume';bubble.type='button';
  let queue:AtlasRun|undefined,running=false,folded=false,parents:HTMLDialogElement[]=[];
  let total=0,passed=0,failed=0,extracted=0,skipped=0,scouting=false,latest='',summary='',result='',groups=0;
  const outcomes=new Map<number,{done:number;bad:boolean}>();
  let sizes:number[]=[];
  let timer:ReturnType<typeof setInterval>|undefined,readyCount=0;
  let framePending=false,frameId:number|undefined;
  let lastPartialHtml='',lastWhyHtml='';
  function scheduleUpdate(){
    if(typeof requestAnimationFrame!=='function'){update();return;}
    if(framePending)return;
    framePending=true;
    frameId=requestAnimationFrame(()=>{framePending=false;frameId=undefined;update();});
  }
  function cancelScheduled(){
    if(!framePending)return;
    framePending=false;
    if(frameId!==undefined&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frameId);
    frameId=undefined;
  }
  function activity(){
    if(!queue)return;
    const active=queue.activity();
    if(running&&queue.merging)active.unshift(queue.merging);
    find('#at-track').hidden=!active.length;
    find('#at-active').textContent=active.join('\n');
  }
  function stageBars(q:AtlasRun){
    const box=find('#at-stages');
    box.hidden=scouting;
    if(scouting)return;
    const bar=(label:string,ok:number,bad:number,n:number,note:string)=>
      `<div><strong>${label}</strong><b>${ok} / ${n} 段</b>
        <progress aria-label="${label}" max="${n||1}" value="${ok}"></progress>
        <small>${bad?'失败 '+bad+' 段 · ':''}${note}</small></div>`;
    box.innerHTML=bar('提取',extracted,skipped,total,readyCount?'含已有结果 '+readyCount+' 段':skipped?'失败片段未送审':extracted===total?'已全部提取':'正在整理原文')+
      bar('补查',q.checkDone-q.checkFailed,q.checkFailed,q.checkTotal,q.checkTotal?'按提取结果追加，失败保留初稿':'目前没有补查任务')+
      bar('终审',passed,failed-skipped,total-skipped,(running&&q.merging?'等待合并 · ':'')+'已送审 '+q.audits.length+' 批'+(skipped?' · 跳过 '+skipped+' 段':''));
  }
  function show(on:boolean){
    view.hidden=!on;d.classList.toggle('at-view',on);
    button('report').textContent=on?'返回结果':'本轮报告';
    if(on)view.scrollTop=0;
  }
  function info(){
    const q=queue!;
    const done=[...outcomes].filter(([i,x])=>!x.bad&&x.done===sizes[i-1]).length;
    const bad=[...outcomes.values()].filter(x=>x.bad).length;
    return '成功 '+done+' 组 · 有失败 '+bad+' 组 · 未结 '+(groups-done-bad)+' 组'+
      (scouting?'':'\n已发终审 '+q.audits.length+' 批'+(q.audits.length?' · '+q.audits.at(-1):''))+
      '\n已尝试 '+q.attempted+' / '+q.policy.calls+' 次请求 · 异常 '+q.errors+' 次 · 拆分 '+q.splits+' 次 · 重试 '+q.retries+' 次'+
      '\n'+(q.unknown&&q.unknown>=q.receipts.length&&q.spent===0?'费用未知，未收到报价':!q.receipts.length&&!q.spent?'等待用量回报':'已知费用或估算 $'+q.spent.toFixed(5))+(q.unknown?' · '+q.unknown+' 次无报价':'')+'\n'+q.usage();
  }
  const counts=()=>scouting?'粗读通过 '+passed+' 段 · 失败 '+failed+' 段':
    '已提取 '+extracted+' 段 · 提取失败 '+skipped+' 段（未送审）'+
    '\n补查完成 '+((queue?.checkDone??0)-(queue?.checkFailed??0))+' 段 · 补查失败 '+(queue?.checkFailed??0)+' 段'+
    '\n终审完成 '+passed+' 段 · 终审失败 '+(failed-skipped)+' 段 · 待终审 '+(extracted-passed-failed+skipped)+' 段'+
    (queue?.partial?'\n终审部分答复异常累计 '+queue.partial+' 段次，补审通过后不再算失败。':'');
  const stamp=()=> (running?(queue?.reason?'正在暂停':'正在处理'):(result||'本轮结束'))+' · 已结算 '+(passed+failed)+' / '+total+' 段'+(failed?'（含失败）':'');
  function update(){
    if(!queue||!d.isConnected)return;
    const q=queue;
    const partial=d.querySelector<HTMLElement>('#at-partial');
    if(partial){
      const nextPartial=renderPartialBanner({
        label:scouting?'本轮 AI 粗读结果':'本轮解析与终审结果',
        ok:passed,
        failed,
        total,
        running,
        retryAttr:!running&&failed>0&&!scouting?'data-do="retryFailed"':undefined,
        retryLabel:failed>0?`仅重试失败片段（${failed} 段）`:'仅重试失败片段',
      });
      if(nextPartial!==lastPartialHtml){partial.innerHTML=nextPartial;lastPartialHtml=nextPartial;}
    }
    find('#at-caption').textContent=stamp()+'。'+(running?'收起后可留在当前聊天。刷新、关页或切换聊天会中断。':'回到结果页可核对原文、调整设置后继续。');
    meter.value=passed+failed;
    stageBars(q);activity();
    find('#at-total').textContent=counts()+'\n'+info();
    const stages:Stage[]=scouting?['scout']:['extract','review'];
    find('#at-workers-live').innerHTML=stages.map(k=>{
      const l=q.lanes[k];
      return `<div><strong>${stageName[k]}</strong><b>${l.active} / ${l.limit}</b><small>${l.limit<l.max?'已限速，原设 '+l.max+' 组':'正在请求 / 可同时处理'}</small></div>`;
    }).join('');
    const why=find('#at-why');
    const reason=q.reason||(q.log.length?'有请求出错，请核对下方记录。自动补救成功的段落仍计为成功。':'');
    const tip=reason&&q.log.some(truncated)?(scouting?'粗读没写完，请核对粗读输出上限。':(q.thinking>q.visible?'内部推理占用较多，请先检查推理开关。':'请检查连接默认输出限制与组大小。')+'保留缓存，先试 1 组。'):'';
    find('#at-actions').hidden=!running;
    find('#at-receipt').textContent=q.receipts.length?clean(q.receipts.at(-1)!):'';
    why.hidden=!reason;
    if(reason){
      const rawSignal=[q.log.at(-1),q.reason,tip,...q.log.slice(-5,-1)].filter(Boolean).join('\n');
      const nextWhy=renderErrorCard(rawSignal||reason,{
        titlePrefix:q.reason?'本轮已暂停':failed?`本轮 ${failed} 段失败`:'本轮出现异常',
        compact:true,
      });
      if(nextWhy!==lastWhyHtml){why.innerHTML=nextWhy;lastWhyHtml=nextWhy;}
    }else if(lastWhyHtml){
      why.innerHTML='';lastWhyHtml='';
    }
    find('#at-last').textContent=latest||(q.attempted?'正在等模型返回第一批结果…':'正在准备模型连接…');
    find('#at-log').textContent=clean(q.log.slice(-20).reverse().join('\n'))||'目前没有错误。';
    button('pause').disabled=!!q.reason;
    bubble.textContent='世界解析 · '+stamp().slice(0,95)+'　查看';
  }
  function start(c:Config,signal:AbortSignal,batches:number[],scout=false,ready=0){
    sizes=batches;groups=sizes.length;total=sizes.reduce((a,b)=>a+b,0);
    summary=c.summary;outcomes.clear();scouting=scout;passed=failed=skipped=0;extracted=ready;latest=result='';
    lastPartialHtml='';lastWhyHtml='';
    // Several worker events may fire in one tick. Render one frame, even
    // with a large queue, and flush final states synchronously below.
    cancelScheduled();
    queue=new AtlasRun(c.policy,signal,c.counts,scheduleUpdate);
    readyCount=ready;
    timer=setInterval(()=>{if(!d.isConnected)clearInterval(timer);else activity();},1000);
    running=true;meter.max=Math.max(1,total);button('report').hidden=true;button('copyLog').textContent='复制诊断';
    for(const op of ['fold','pause','stop'])button(op).hidden=false;
    d.querySelector('header')!.inert=false;
    d.classList.add('at-live');button('close').setAttribute('aria-label','收起并继续处理');show(true);update();
    return queue;
  }
  function record(group:number,phase:Stage,n:number,bad:number,stage:string,error=''){
    latest=stage+(bad?' · 失败 '+bad+' 段':' · 完成 '+n+' 段');
    const row=outcomes.get(group)||{done:0,bad:false};
    if(phase==='extract'){extracted+=n-bad;skipped+=bad;row.done+=bad;}
    else{passed+=n-bad;row.done+=n;}
    if(bad){
      failed+=bad;row.bad=true;
      if(error&&!queue!.log.some(x=>x.includes('第 '+group+' 组')&&x.includes(error.slice(0,36))))queue!.log.push(stage+' · '+clean(error));
    }
    outcomes.set(group,row);scheduleUpdate();
  }
  function finish(status:string){
    if(!running)return;
    clearInterval(timer);cancelScheduled();
    running=false;result=queue?.reason?'已暂停':status.includes('已停止')?'已停止':failed?'有失败':passed===total?'已完成':'已中断';
    if(result!=='已完成')latest=status;
    d.classList.remove('at-live');button('close').setAttribute('aria-label','关闭');
    button('report').hidden=false;button('fold').hidden=button('pause').hidden=true;show(false);update();
  }
  function fold(){
    if(!running||folded)return;
    parents=['#ce-guide','#ce-studio'].flatMap(sel=>Array.from(document.querySelectorAll<HTMLDialogElement>(sel+'[open]')));
    folded=true;d.close();for(const p of [...parents].reverse())p.close();
    document.body.appendChild(bubble);update();
  }
  bubble.onclick=()=>{
    if(!valid()||!folded)return;
    for(const p of parents)if(p.isConnected&&!p.open)p.showModal();
    folded=false;bubble.remove();d.showModal();
  };
  async function copy(){
    if(!queue)return;
    const report=clean(['世界织机 '+ENGINE_RELEASE+' · 世界解析中心 · '+new Date().toISOString(),stamp(),summary,counts(),info(),queue.reason,latest,running?queue.merging:'',...queue.activity(),...queue.log,...(queue.receipts.length?['逐次返回（按完成顺序，? 表示未报告）',...queue.receipts]:[]),...(queue.audits.length?['终审分批记录',...queue.audits]:[])].filter(Boolean).join('\n'));
    try{await navigator.clipboard.writeText(report);button('copyLog').textContent='已复制';}
    catch{find('#at-log').textContent=report;button('copyLog').textContent='请选中记录复制';}
  }
  function handle(op?:string){
    if(op==='fold'||op==='close'&&running)fold();
    else if(op==='pause')queue?.pause('已按要求暂停，调整参数后可继续');
    else if(op==='report')show(!!view.hidden);
    else if(op==='copyLog')void copy();
    else if(op==='retryFailed'){show(false);return false;}
    else return false;
    return true;
  }
  return {start,record,finish,handle,fold,get running(){return running;},get folded(){return folded;}};
}
