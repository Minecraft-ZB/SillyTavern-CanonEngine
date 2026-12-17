import type { AlignmentReview, ReviewPlan, ReviewProgress } from './alignment-review';
import { safe } from './overview-lane';

const action=(key:string,text:string,disabled=false)=>
  `<button type="button" data-review="${key}"${disabled?' disabled':''}>${text}</button>`;

function preview(plan:ReviewPlan){
  const {total,groups,maximum,saved,skipped,pending,characters,models,model}=plan;
  const {recheck=0,reasons=[],sourceCount=0,sourceWarning}=plan;
  const choices=models.map(m=>
    `<option value="${safe(m.id)}"${m.id===model?' selected':''}>${safe(m.label)}</option>`).join('');
  const hasModel=models.some(m=>m.id===model);
  const canRun=total>0&&groups>0;
  const records=plan.hasRecords||saved>0||pending>0;
  const retained=saved?'当前可见 '+saved+' 条 AI 结果。':records?'本局另有已保存的核对记录。':'';
  const scope=recheck?'仅重查有疑点的旧结果，保留其余结果和手动标记。':saved?'保留已有结果和手动标记。':'保留手动标记。';
  return `<div class="wa-review-body">
    <div class="wa-stats">
      <div><strong>${total}</strong>本次核对</div>
      <div><strong>${total-recheck}</strong>新增核对</div>
      <div><strong>${recheck}</strong>已有疑点</div>
    </div>
    ${sourceWarning?`<p class="wa-warning">${safe(sourceWarning)}</p>`:''}
    ${canRun?`
      <p>${retained}${scope}核对范围不受筛选影响。</p>
      ${reasons.length?'<ul class="wa-reasons">'+reasons.map(r=>'<li>'+safe(r)+'</li>').join('')+'</ul>':''}
      <label>核对模型<select aria-label="核对模型">
        ${hasModel?'':'<option value="" selected disabled>请选择可用模型</option>'}${choices}
      </select></label>
      <div class="wa-charge">
        <b>首轮 ${groups} 次请求 · 含复核最多 ${maximum} 次</b>
        <span>首轮输入约 ${characters.toLocaleString('zh-CN')} 个字符。按所选接口实际用量计费，${recheck?'重查已有结果和':''}复核也可能收费。</span>
      </div>
      <p>将发送候选原作剧情、本局经历摘要、相关玩家消息和回复的正文节选，以及相关前后文。${sourceCount?
        '其中 '+sourceCount+' 条原作候选可附世界书原文节选。':'本次不附世界书原文。'}</p>
      <small>有依据的变化会供后续正文参考。即使对应哪一幕还没定，已记录的能力变化、代办经过仍可被提及。不会改动人物属性或推进剧情。</small>
      ${pending?`<label class="wa-retry"><input type="checkbox"><span>上次有 ${pending} 条未完成，已核对的只补复核。我同意继续，没收到回执的请求可能重复计费。</span></label>`:''}
      ${!models.length?'<p>暂时没有可用模型，请先检查酒馆连接。</p>':''}`
      :`<p>本次 0 次模型请求。没有可发送的经历，已有记录和手动标记保持不变。${retained}${saved?'筛选「待我判断」可查看 AI 拿不准的经历。':''}</p>`}
    ${skipped?`<small>暂不处理 ${skipped} 条，因资料不足或不在核对范围，仍保留原状。</small>`:''}
    ${canRun&&pending?action('defer','不重发，把中断项留待判断…'):''}
    ${records?action('undo','撤销本局 AI 核对…'):''}
  </div>
  <footer>${action('close',canRun?'取消':'返回对照')}
    ${canRun?action('run','确认调用并自动标注',!!pending||!hasModel):''}</footer>`;
}

// The same dialog follows one invocation. Hiding it keeps the running job;
// destroying the comparison view aborts it and never relaunches it on re-open.
export function mountReview(app:HTMLElement,create:()=>AlignmentReview|Promise<AlignmentReview>,finish:(message:string)=>void){
  const trigger=app.querySelector<HTMLButtonElement>('[data-wa=review]')!;
  const dialog=document.createElement('dialog');
  dialog.className='wa-review';
  dialog.setAttribute('aria-label','AI 核对剧情');
  app.append(dialog);
  let reviewer:AlignmentReview|undefined,plan:ReviewPlan|undefined;
  let controller:AbortController|undefined,dead=false,opening=0;
  const get=<T extends HTMLElement=HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  const fail=(e:unknown)=>e instanceof Error?e.message:'请检查连接和本局状态。';
  function screen(title:string,body:string,maximum?:number){
    dialog.innerHTML=`<header>${title}${maximum?'<small>最多 '+maximum+' 次请求，可能收费</small>':''}</header>${body}`;
    if(!dialog.open)dialog.showModal();
    get<HTMLButtonElement>('[data-review=close]')?.focus({preventScroll:true});
    get('.wa-review-body').scrollTop=0;
  }
  async function open(){
    if(dead)return;
    if(controller){if(!dialog.open)dialog.showModal();return}
    const id=++opening;
    const stale=()=>dead||id!==opening||!dialog.open;
    reviewer=undefined;plan=undefined;
    screen('AI 核对剧情',`<div class="wa-review-body" role="status">正在整理本局和世界书资料，尚未调用模型。</div>
      <footer>${action('close','取消')}</footer>`);
    try{
      const ready=await create();
      if(stale())return;
      reviewer=ready;
      plan=reviewer.plan();
      screen('AI 核对剧情',preview(plan),plan.total?plan.maximum:0);
    }catch(e){
      if(stale())return;
      screen('暂时无法核对',`<div class="wa-review-body"><p>${safe(fail(e))}</p></div>
        <footer>${action('close','返回对照')}</footer>`);
    }
  }
  function progress(p:ReviewProgress){
    if(dead||!controller||controller.signal.aborted)return;
    get('b').textContent=p.stage;
    get('span').textContent=`处理 ${p.done} / ${p.total} 条 · 已发 ${p.requests} / ${p.maximum} 次请求`;
    const meter=get<HTMLProgressElement>('progress');
    meter.max=Math.max(1,p.total);meter.value=p.done;
    trigger.textContent='核对 '+Math.floor(p.done/meter.max*100)+'%';
  }
  async function perform(model?:string){
    if(!reviewer||controller||!plan)return;
    controller=new AbortController();
    const {signal}=controller;
    let message='';
    trigger.classList.add('wa-running');
    try{
      if(model){
        screen('正在核对剧情',`<div class="wa-review-body" role="status">
          <b></b><progress aria-label="已核对经历"></progress><span></span>
          <p>收起后可继续浏览对照图。离开此视图、切换聊天或刷新会中断核对。已发出的请求仍可能收费。</p>
        </div><footer>${action('close','收起继续核对')}${action('stop','停止核对')}</footer>`);
        progress({done:0,total:plan.total,requests:0,maximum:plan.maximum,stage:'准备发送'});
        const result=await reviewer.run(model,signal,progress);
        message=`${result.message} · ${plan.recheck?'已核实':'新标注'} ${result.saved} 条 · 待我判断 ${result.uncertain} 条 · 未完成 ${result.failed} 条`;
        if(result.uncertain)message+='。可在「全部剧情」里选「待我判断」。';
      }else{
        get<HTMLButtonElement>('[data-review=clear]').disabled=true;
        await reviewer.undo();
        message='已撤销本局 AI 核对，手动标记和剧情进度未变。';
      }
    }catch(e){
      message=signal.aborted?'核对已停止，已发出的请求仍可能收费。':(model?'核对中断 · ':'撤销失败 · ')+fail(e);
    }finally{
      controller=undefined;
      if(!dead){dialog.close();finish(message)}
    }
  }
  function allowed(){
    const select=get<HTMLSelectElement>('select');
    return !!select.value&&!!plan?.models.some(m=>m.id===select.value)&&
      (!plan.pending||get<HTMLInputElement>('input').checked);
  }
  dialog.onchange=()=>{get<HTMLButtonElement>('[data-review=run]').disabled=!allowed()};
  dialog.onkeydown=e=>{if(e.key==='Escape')e.stopPropagation()};
  dialog.onclick=e=>{
    const button=(e.target as Element).closest<HTMLButtonElement>('[data-review]');
    if(!button||button.disabled)return;
    const cmd=button.dataset.review;
    if(cmd==='close'){dialog.close();return}
    if(controller){
      if(cmd==='stop'){
        button.disabled=true;
        get('b').textContent='正在停止，请稍候';
        trigger.textContent='停止中';
        controller.abort();
      }
      return;
    }
    if(!plan)return;
    if(cmd==='run'&&allowed())void perform(get<HTMLSelectElement>('select').value);
    if(cmd==='defer'&&plan.pending)screen('保留中断项，免重发？',`<div class="wa-review-body">
      <p>将本次预览中 ${plan.pending} 条未完成的核对转到「待我判断」。这些经历先前的 AI 标记和影响将由待判断替代。手动标记和其他记录都保留。</p>
      <p>这一步不调用模型，不会退还已发送请求的费用。其余未发送的经历可重新预览后继续。</p>
      </div><footer>${action('close','取消')}${action('keep','确认留待判断，不重发')}</footer>`);
    if(cmd==='keep'&&reviewer?.deferPending){
      button.disabled=true;
      const n=plan.pending;
      void reviewer.deferPending().then(()=>{
        if(!dead){dialog.close();finish('已将 '+n+' 条中断项留待判断，未发送请求。可再次打开 AI 核对剧情查看剩余范围。');}
      },err=>{if(!dead){dialog.close();finish(fail(err));}});
    }
    if(cmd==='undo')screen('撤销本局 AI 核对？',`<div class="wa-review-body">
      <p>将清除本局全部 AI 核对记录和相关影响说明，包括旧回复、未完成的核对及手动标记下保留的 AI 结果。手动标记和手写影响、聊天、剧情进度都保留。</p>
      <p>撤销不会退款。以后重新核对可能再次收费。</p>
    </div><footer>${action('close','取消')}${action('clear','确认撤销全部')}</footer>`);
    if(cmd==='clear')void perform();
  };
  return {open,busy:()=>!!controller,dispose(){
    dead=true;
    controller?.abort();
    dialog.close();
    dialog.remove();
  }};
}

