import {panelStore} from './panel-preferences';
import { type MonitorStart } from '../../core';
import { Recording, progressRows, historyKind, generationStage, type ProgressOrder, type Entry, type Step, label, states, report, duration, firstIssue, issue, reasonHelp, humanizeDetail, isTagOrThinkingIssue, describeCall, stopped, outcome, opName, amount, money, caption } from './monitor-model';
import {symbol} from './symbol';
import { style } from './monitor-style';

const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const stamp=(ms:number)=>new Date(ms).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const memory=/^(db_|lane_|vector_|assets|reduce|review_reduce|delivery|protect|select|terms|retrieve|review_lookup|assemble|recall|skip)/;
export const isMemoryStep=(key:string)=>memory.test(key);
const pending=(e:Entry)=>e.steps.filter(s=>s.state==='pending');
const headings=['执行进度','模型调用','记忆检索','历史记录'];
function stepRow(s:Step,i:number,e:Entry,opened:boolean){
  const detail=[label(s.key)+' · '+s.key,'开始于 +'+s.at+' ms'+(s.ms!=null?' · 耗时 '+s.ms+' ms':''),
    s.budget?'输出上限 '+s.budget+' Token':'',issue(s)?humanizeDetail(s.detail):s.detail,issue(s)?reasonHelp(s):'',
    caption(s)?'\n事件标题（只在本页显示，不写入报告）\n'+caption(s):''].filter(Boolean).join('\n');
  return `<details class="step" data-state="${s.state}" data-index="${i}" ${opened?'open':''}>
    <summary class="summary"><span class="num">${String(i+1).padStart(2,'0')}</span><span>${esc(label(s.key))}${s.attempt?' · 第'+s.attempt+'次':''}</span>
    <span class="state">${states[s.state]}</span><span class="time" ${s.ms==null?'data-since="'+(e.started+s.at)+'"':''}>${duration(s.ms??Date.now()-e.started-s.at)}</span></summary>
    <div class="sub">${esc(detail)}</div></details>`;
}
function calls(e:Entry){
  const count=(k:'input'|'output'|'usd')=>e.calls.reduce((n,c)=>n+(c[k]??0),0);
  const missing=e.calls.filter(c=>c.input==null||c.output==null).length;
  const prices=e.calls.filter(c=>c.usd==null).length;
  const total=`<div class="box"><b>已观察到 ${e.calls.length} 次请求</b>
输入 ${amount(e.calls.some(c=>c.input!=null)?count('input'):undefined)} · 输出 ${amount(e.calls.some(c=>c.output!=null)?count('output'):undefined)} Token
${prices===e.calls.length?'费用未返回':'已知费用 '+money(count('usd'))+(e.calls.some(c=>c.estimated)?'（含估算）':'')+' · '+prices+' 次未报价'} · ${missing} 次用量未返回</div>`;
  return (e.calls.length?total:'<div class="box">暂无模型请求记录</div>')+e.calls.map((c,i)=>
    `<div class="box"><b>${i+1}　${esc(label(c.key))}</b> <span class="small">+${c.at} ms</span>${c.ms==null&&!e.ended?' · <span data-since="'+(e.started+c.at)+'">'+duration(Date.now()-e.started-c.at)+'</span>':''}
${esc(describeCall(c))}</div>`).join('')+(e.metrics?'<div class="small">'+esc(e.metrics)+'</div>':'');
}
async function clipboard(text:string,parent:HTMLElement){
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return true;}}catch{ /* LAN */ }
  const field=document.createElement('textarea');
  field.readOnly=true;field.value=text;
  field.style.cssText='position:fixed;top:0;left:0;opacity:0;width:10px;height:20px;font-size:16px;';
  parent.append(field);
  try{field.focus();field.select();field.setSelectionRange(0,text.length);return document.execCommand('copy');}
  catch{return false;}finally{field.remove();}
}
function download(e:Entry){
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob(['\uFEFF',report(e)],{type:'text/plain;charset=utf-8'}));
  link.href=url;link.download='canon-monitor-'+e.started+'.txt';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export class MonitorCenter {
  private entries:Entry[]=[];
  private storage:string;
  private storageFailed=false;
  private dialog?:HTMLDialogElement;
  private tab=0;
  private selected?:string;
  private order:ProgressOrder='focus';
  private prefs=panelStore('monitor');
  private historyFilter='全部';
  private problemsOnly=false;
  private preview=false;
  private timer?:ReturnType<typeof setInterval>;
  private frame?:number;
  private lastKey='';
  private epoch=0;
  current?:Recording;
  onOpenPrompts?:()=>void;
  constructor(scope:string,private status:()=>string){
    const order=this.prefs.read()?.order;
    if(order==='start'||order==='duration')this.order=order;
    this.storage='canon-monitor.v2.'+scope;
    try{
      const raw=JSON.parse(localStorage.getItem(this.storage)||'[]');
      if(Array.isArray(raw))this.entries=raw.filter((e:Entry)=>e&&Number.isFinite(e.ended)&&Number.isFinite(e.started)&&
        typeof e.id==='string'&&Array.isArray(e.notes)&&Array.isArray(e.calls)&&Array.isArray(e.steps)&&
        e.steps.every(s=>s&&typeof s.key==='string'&&Object.hasOwn(states,s.state)&&[s.at,s.attempt,s.budget].every(x=>x==null||Number.isFinite(x)))&&
        e.calls.every(c=>c&&typeof c.key==='string'&&Number.isFinite(c.at)&&(c.usd==null||Number.isFinite(c.usd)))).slice(0,20);
    }catch{this.storageFailed=true;}
  }
  private save(){
    try{localStorage.setItem(this.storage,JSON.stringify(this.entries.filter(e=>e.ended).slice(0,20)));this.storageFailed=false;}
    catch{this.storageFailed=true;}
  }
  get latest(){
    const first=this.entries[0];
    // A successful housekeeping sync is still in history, but should not cover a turn.
    if(first?.op==='db_sync'&&first.ended&&!stopped(first)){
      const prior=this.entries.find(e=>e.op!=='db_sync');
      if(prior&&prior.revisionAfter===first.revision&&['剧情','工作台'].includes(historyKind(prior.op)))return prior;
    }
    return first;
  }
  get needsAttention(){return this.latest && (stopped(this.latest)||this.latest.steps.some(issue));}
  stages(){
    const stage=generationStage(this.latest);
    return stage==null?'':['准备','检索','正文','审核','保存'].map((s,i)=>
      '<span'+(stage===i?' aria-current="step"':'')+'>'+s+'</span>').join('');
  }
  liveLabel(){
    const e=this.latest;
    if(!e||e.ended||e.op==='db_sync')return '';
    const live=pending(e),step=live.at(-1);
    if(!step)return '';
    const lanes=live.filter(s=>s.key.startsWith('lane_')&&s.key!=='lane_plan');
    const current=lanes.at(-1)??step;
    return label(current.key)+(current.attempt&&current.attempt>1?' · 第'+current.attempt+'次':'')+(lanes.length>1?' · '+lanes.length+' 项进行中':'');
  }
  buttonLabel(){
    const e=this.latest;
    if(e&&!e.ended)return '运行监控 · '+(label(pending(e).at(-1)?.key||'')||'运行中');
    return this.needsAttention?'运行监控 · 有异常':'运行监控';
  }
  begin(start:MonitorStart){
    const generation=this.epoch;
    const recording=new Recording(start,()=>{
      if(generation!==this.epoch)return;
      if(recording.entry.ended)this.save();
      this.refresh();
    });
    this.current=recording;
    this.entries=[recording.entry,...this.entries.filter(e=>e.id!==start.id)].slice(0,20);
    this.refresh();
    return recording;
  }
  private observers=new Set<(disconnected:boolean)=>void>();
  observe(fn:(disconnected:boolean)=>void){
    this.observers.add(fn);
    return ()=>this.observers.delete(fn);
  }
  disconnect(){
    for(const fn of this.observers)fn(true);
    this.observers.clear();
    this.epoch++;
    this.current=undefined;
    this.close();
  }
  refresh(){
    for(const fn of this.observers)fn(false);
    if(typeof document==='undefined')return;
    const b=document.querySelector<HTMLElement>('#ce-hub [data-act="monitor"]');
    if(b){
      b.title=this.buttonLabel();
      b.dataset.state=!this.latest?.ended&&this.latest?'running':this.needsAttention?'issue':'idle';
    }
    const track=document.querySelector<HTMLElement>('#canon-engine-status .canon-track');
    const stages=this.stages();
    if(track&&track.innerHTML!==stages)track.innerHTML=stages;
    const stage=document.querySelector<HTMLElement>('#canon-engine-status [data-stage]');
    if(stage)stage.textContent=this.liveLabel();
    const copy=document.querySelector<HTMLElement>('#canon-engine-status [data-act="monitor-copy"]');
    if(copy)copy.style.display=this.needsAttention?'inline-flex':'none';
    if(this.dialog && this.frame===undefined)this.frame=requestAnimationFrame(()=>{this.frame=undefined;this.render();});
  }
  private get entry(){return this.entries.find(e=>e.id===this.selected)||this.latest;}
  private close(){
    clearInterval(this.timer);
    if(this.frame!==undefined)cancelAnimationFrame(this.frame);
    this.frame=undefined;
    const box=this.dialog;this.dialog=undefined;
    box?.close();box?.remove();
  }
  async quickCopy(){
    if(!this.latest)return;
    const ok=await clipboard(report(this.latest),document.body);
    if(!ok){this.show();this.preview=true;this.render();this.feedback('复制受限，请长按报告复制或下载 TXT');return;}
    const button=document.querySelector<HTMLButtonElement>('#canon-engine-status [data-act="monitor-copy"]');
    if(button){button.textContent='已复制';setTimeout(()=>{button.textContent='复制诊断';},2200);}
  }
  private feedback(s:string){
    const f=this.dialog?.querySelector('.feedback');
    if(f)f.textContent=s;
  }
  show(){
    if(this.dialog?.open)return;
    this.selected=undefined;this.tab=0;this.preview=false;this.problemsOnly=false;this.lastKey='';this.historyFilter='全部';
    const d=this.dialog=document.createElement('dialog');
    d.id='ce-monitor';d.setAttribute('aria-label','运行监控中心');
    d.innerHTML=`<style>${style}</style>
      <header><div><div class="title">${symbol('monitor')}运行监控中心</div>
        <div class="small">当前检查点 · 本机记录</div></div>
        <button class="close" data-do="close" aria-label="关闭监控">${symbol("close")}</button></header>
      <div class="bar" role="status"></div>
      <nav aria-label="监控视图">${headings.map((name,i)=>'<button data-tab="'+i+'">'+name+'</button>').join('')}</nav>
      <div class="tool">
        <select aria-label="步骤排序"><option value="focus">当前优先</option><option value="start">执行顺序</option><option value="duration">耗时最长</option></select>
        <button data-do="filter" aria-pressed="false">只看异常与修正</button>
      </div>
      <div class="kinds" aria-label="操作分类">${['全部','剧情','工作台','检索','维护'].map(k=>'<button data-kind="'+k+'">'+k+'</button>').join('')}</div>
      <div class="body" tabindex="0"></div>
      <footer><div class="small feedback" role="status">已过滤常见凭据，错误引文可能含剧情。</div>
      <button data-do="preview">预览</button><button data-do="download">下载 TXT</button><button class="primary" data-do="copy">${symbol("copy")}复制完整诊断</button></footer>`;
    const sort=d.querySelector('select')!;
    sort.value=this.order;
    sort.onchange=()=>{this.order=sort.value as ProgressOrder;
      if(!this.prefs.write({order:this.order}))sort.title='浏览器未能保存排序，下次打开时可能恢复默认。';
      this.render();d.querySelector('.body')!.scrollTop=0;};
    d.addEventListener('click',evt=>{
      const b=(evt.target as Element)?.closest('button');
      if(b)void this.click(b);
    });
    d.addEventListener('keydown',e=>e.stopPropagation());
    d.addEventListener('close',()=>{if(this.dialog===d)this.close();});
    document.body.appendChild(d);
    this.render();d.showModal();
    this.timer=setInterval(()=>{
      if(!d.isConnected){this.close();return;}
      d.querySelectorAll<HTMLElement>('[data-since]').forEach(n=>{n.textContent=duration(Date.now()-Number(n.dataset.since));});
    },250);
  }
  private async click(b:HTMLButtonElement){
    const act=b.dataset.do;
    if(act==='close'){this.close();return;}
    if(act==='open-prompts'){this.close();this.onOpenPrompts?.();return;}
    const e=this.entry;
    if(act==='copy'&&e){
      const ok=await clipboard(report(e),this.dialog!);
      if(!ok){this.preview=true;this.render();this.dialog?.querySelector('textarea')?.select();}
      this.feedback(ok?'完整诊断已复制，请核对引文后再分享。':'复制受限，请长按报告复制或下载 TXT');return;
    }
    if(act==='download'&&e){try{download(e);this.feedback('已生成诊断 TXT');}catch{this.feedback('下载失败，可改用复制。');}return;}
    if(b.dataset.tab!=null){this.tab=Number(b.dataset.tab);this.preview=false;this.problemsOnly=false;}
    if(b.dataset.kind)this.historyFilter=b.dataset.kind;
    if(b.dataset.history!=null){this.selected=b.dataset.entry;this.tab=0;this.problemsOnly=false;this.preview=false;}
    if(act==='latest'){this.selected=undefined;this.tab=0;this.problemsOnly=false;this.preview=false;}
    if(act==='preview')this.preview=!this.preview;
    if(act==='filter')this.problemsOnly=!this.problemsOnly;
    if(act==='jump'){this.tab=0;this.problemsOnly=false;this.preview=false;}
    this.feedback('已过滤常见凭据，错误引文可能含剧情。');
    this.render();
    if(act==='jump'&&e){
      const row=this.dialog?.querySelector<HTMLDetailsElement>('[data-index="'+firstIssue(e)+'"]');
      if(row){row.open=true;row.scrollIntoView({block:'center'});row.querySelector('summary')?.focus({preventScroll:true});}
    }
  }
  private render(){
    const d=this.dialog;
    if(!d)return;
    const e=this.entry;
    const body=d.querySelector<HTMLElement>('.body')!;
    const key=[this.tab===3&&!this.preview?'history':e?.id,this.tab,this.problemsOnly,this.preview,this.historyFilter].join('_');
    const same=key===this.lastKey;
    this.lastKey=key;
    const top=body.scrollTop,follow=same&&this.order==='start'&&this.tab!==3&&body.scrollHeight-top-body.clientHeight<50&&!!e&&!e.ended;
    const focus=d.querySelector<HTMLElement>('details:has(summary:focus)')?.dataset.index;
    const tool=d.querySelector<HTMLElement>('.tool')!,filter=tool.querySelector('button')!;
    tool.hidden=!e||this.preview||![0,2].includes(this.tab);
    filter.textContent=this.problemsOnly?'显示全部步骤':'只看异常与修正';
    filter.setAttribute('aria-pressed',String(this.problemsOnly));
    const kinds=d.querySelector<HTMLElement>('.kinds')!;
    kinds.hidden=this.preview||this.tab!==3;
    kinds.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kind===this.historyFilter)));
    const expanded=new Map(same?[...body.querySelectorAll<HTMLDetailsElement>('details[data-index]')].map(n=>[Number(n.dataset.index),n.open]):[]);
    const wasRunning=!!d.querySelector('.bar [data-since]');
    const nav=d.querySelectorAll('nav button');
    nav.forEach((b,i)=>b.setAttribute('aria-pressed',String(this.tab===i&&!this.preview)));
    d.querySelectorAll<HTMLButtonElement>('footer button').forEach(b=>{b.disabled=!e;});
    d.querySelector('[data-do="preview"]')!.textContent=this.preview?'返回':'预览';
    const bar=d.querySelector<HTMLElement>('.bar')!;
    if(!e){
      bar.innerHTML='<div><div class="headline ok">等待第一条记录</div><div class="small">'+esc(this.status())+'</div></div>';
      body.innerHTML='<div class="box"><b>发消息后，点这里看实时进度</b>\n从读取输入到保存回复，每个实际执行的步骤都会显示在这里。也可以先在「世界织机 → 记忆协作」里点「仅查数据库」，查看一次不调用模型的检索。</div><div class="small">监控从本版启用后开始记录。'+(this.storageFailed?'浏览器暂时无法保存历史。':'本浏览器最多保留 20 次记录。')+'</div>';return;
    }
    const live=pending(e),primary=live.at(-1),issues=e.steps.filter(issue).length;
    const state=stopped(e)?'failed':e.ended?e.steps.some(issue)?'fallback':'ok':'pending';
    bar.dataset.state=state;
    bar.innerHTML=`<div data-state="${state}"><div class="headline tone">${esc(outcome(e))}${primary?' · '+esc(label(primary.key)):stopped(e)&&e.stop?' · '+esc(label(e.stop)):''}</div>
      <div class="small"><span>${esc(opName(e.op))}</span><span> · ${esc(stamp(e.started))} · ${e.steps.length} 步${live.length?' · '+live.length+' 项进行中':''}${issues?' · '+issues+' 项异常':''}</span></div></div>
      ${this.selected&&this.latest!==e?'<button data-do="latest">回到最新</button>':''}
      <div class="bigtime" ${e.ended?'':'data-since="'+e.started+'"'}>${duration((e.ended??Date.now())-e.started)}</div>`;
    if(this.preview){
      if(!same||!body.querySelector('textarea'))body.innerHTML='<textarea class="preview" aria-label="完整诊断预览" readonly></textarea>';
      const el=body.querySelector('textarea')!;if(el!==document.activeElement)el.value=report(e);return;
    }
    let html='';
    if(this.tab===3){
      html='<div class="box small">'+(this.storageFailed?'当前浏览器存储不可用，只能查看本页记录。':'此浏览器保留最近 20 次操作。切换记录后，底部按钮导出选中的操作。')+'</div>';
      const history=this.entries.map((r,i)=>this.historyFilter!=='全部'&&historyKind(r.op)!==this.historyFilter?'':`<button class="history" data-history="${i}" data-entry="${esc(r.id)}">${r.id===this.entry?.id?'<i aria-label="当前记录"></i>':''}<span><b>${esc(opName(r.op))} · ${esc(stamp(r.started))}</b>
        <span class="small">${r.steps.length} 步 · 版本 ${esc(r.revision)} · ${duration((r.ended??Date.now())-r.started)}</span></span>
        <span class="tone" style="color:${stopped(r)?'var(--red)':r.steps.some(issue)?'var(--gold)':'var(--mint)'}">${esc(outcome(r))} ›</span></button>`).join('');
      html+=history||'<div class="box small">尚无这类记录</div>';
    }else if(this.tab===1)html=calls(e);
    else {
      const first=firstIssue(e),problem=e.steps[first];
      if(this.tab===0){
        if(problem||e.reason){
          const tagHint=isTagOrThinkingIssue(e)&&this.onOpenPrompts?' <button class="jump" data-do="open-prompts">去提示词管理调整标签 ›</button>':'';
          html+=`<div class="box ${stopped(e)?'problem':'warn'}">${e.reason?'<b>停止位置 · '+esc(label(e.stop||'operation'))+'</b>\n'+esc(humanizeDetail(e.reason).slice(0,360))+'\n':''}${problem?'<b>'+(problem.state==='fixed'?'首次修正':'首次异常')+' · #'+(first+1)+' '+esc(label(problem.key))+'</b>\n'+esc(humanizeDetail(problem.detail||'').slice(0,260))+'\n<button class="jump" data-do="jump">定位这一步 ↓</button>'+tagHint:''}</div>`;
        }
      }else html+='<div class="box small">当前连接 · '+esc(this.status())+'\n以下为所选操作当时的筛选和精简记录。</div>';
      const groups=['进行中','需要处理','重试、回退与修正','已结束'];
      let last=-1;
      const rows=progressRows(e,this.order).map(({s,i,group})=>{
        if((this.tab===2&&!memory.test(s.key))||(this.problemsOnly&&!issue(s)&&s.state!=='fixed'))return '';
        const heading=this.order==='focus'&&last!==group?'<div class="group-title" data-group="'+group+'">'+groups[group]+'</div>':'';
        last=group;
        return heading+stepRow(s,i,e,expanded.get(i)??(this.tab===2||this.problemsOnly));
      }).join('');
      html+=rows||'<div class="box">当前没有符合条件的步骤</div>';
      if(this.tab===0&&e.notes.length)html+='<div class="box small">'+esc(e.notes.join('\n'))+'</div>';
    }
    body.innerHTML=html;
    if(same&&focus)body.querySelector<HTMLElement>('[data-index="'+focus+'"] summary')?.focus({preventScroll:true});
    body.scrollTop=wasRunning&&stopped(e)&&this.tab===0?0:follow?body.scrollHeight:same?top:0;
  }
}
