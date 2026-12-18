import {newId,sha256} from '../../core';
import {ctx} from './st';
import {routeInfo,type Channel} from './atlas-channel';
import {account} from './world-files';

export const jobPanel=`<div id="at-job" class="at-group">
  <label class="at-tick"><input type="checkbox" id="at-background" checked data-hint="勾选后，下次确认的粗读、提取和终审交给服务器。已有的任务不受影响。">
    <strong>交给酒馆服务器运行</strong></label>
  <small id="at-mode"></small>
  <div id="at-job-info" hidden>
    <b id="at-job-label" role="status"></b>
    <progress aria-label="本轮已结算段数" max="1" value="0"></progress>
    <div id="at-job-summary"></div>
    <small id="at-job-message"></small>
    <div class="ws-pair">
      <button data-job="pause" data-hint="先不发新请求。已经发出的请求仍会结算，结果会保存。" hidden>暂停派发</button>
      <button data-job="resume" data-hint="按原计划继续。遇到不确定是否计费的片段，会先请你核对。" class="ws-primary" hidden>恢复任务</button>
      <button data-job="cancel" data-hint="结束本轮，保留已保存的结果。需要更换模型或预算时可用。" hidden>结束任务</button>
    </div>
    <details><summary>查看请求和异常</summary><small id="at-job-log"></small></details>
  </div>
  <small id="at-job-warning" role="alert" hidden></small>
  <button data-job="status" data-hint="从服务器读取本卡最近一轮任务，不会向模型发送请求。">查看服务器进度</button>
</div>`;
const phases:Record<string,string>={running:'运行中',pausing:'暂停中',paused:'已暂停',cancelling:'结束中',cancelled:'已结束',limited:'已达保护线',done:'本轮完成',failed:'未完成'};
const names:Record<string,string>={line:'原作编排',scout:'粗读',extract:'提取',check:'补查',review:'终审'};
const errors:Record<string,string>={
  stale:'另一台设备的设置或进度已变化，请刷新进度后重新核对。',
  uncertain:'有请求可能已经计费，请先核对回执。',
  model:'服务器找不到相同的模型或密钥。请检查已保存的连接、模型和解析专线。需要浏览器预设或代理的连接请取消勾选后台运行。',
  busy:'本卡已有任务，请查看服务器进度。',
  size:'本轮原文过长，请减少本轮组数。',invalid:'任务内容校验未通过，请刷新进度后重新扫描。',
  credential:'资料中可能包含密钥，请检查前置文字。',budget:'已到保护线，请先核对费用。',
  host_unsupported:'当前为原版 SillyTavern，暂不支持 Luker 服务端后台任务。请取消勾选上方「交给酒馆服务器运行」，改用网页端世界解析中心继续处理。'
};
const offline='无法确认服务器状态。任务可能仍在运行，请先查看服务器进度，避免重复发送。';
export const backgroundNotice='服务器将暂存本轮选中的原文和解析指令，任务结束后移除任务原文，保留结果和引文。收到接单提示后可关闭网页。已发请求可能计费。';
export function jobRoute(id:string,ch:Channel){
  const info=routeInfo(ctx(),id,ch);
  const endpoint:Record<string,unknown>|undefined=info.endpoint??(id==='flash'?{chat_completion_source:'deepseek',model:'deepseek-flash'}:undefined);
  if(!info.direct||!endpoint)throw Error(errors.model);
  const {chat_completion_source:source,model}=endpoint;
  return {id,source,model,fingerprint:sha256(JSON.stringify([source,model,endpoint.base_url,endpoint.custom_url,endpoint.secret_id]))};
}
type Job={
  id:string;epoch:number;title:string;phase:string;kind:string;done:number;total:number;failed:number;
  extracted:number;checks:number;reviewed:number;calls:number;limit:number;spent:number;unknown:number;models:string[];
  peak?:number;peaks?:Record<string,number>;dispatched?:Record<string,number>;refresh?:number;replaced?:number;
  retries?:number;rateLimited?:number;fixedItems?:number;unresolvedItems?:number;
  input:number;output:number;message:string;errors:string[];updated:number;
  active:Record<string,{group:string;model:string;stage:string;at:number}>;
};
type PendingEntry=string|{key?:string;kind?:string;id?:string;at?:number;updated?:number;time?:number};
type Result={job?:Job;pending?:PendingEntry[];rev:string};
type Ask=(title:string,description:string,label:string,fn:()=>unknown)=>void;
export function background(dialog:HTMLDialogElement,owner:string,space:string,valid:()=>boolean,ask:Ask){
  const root=dialog.querySelector<HTMLElement>('#at-job')!;
  const el=(name:string)=>root.querySelector<HTMLElement>('#at-job-'+name)!;
  const mode=root.querySelector<HTMLInputElement>('#at-background')!;
  const button=(op:string)=>root.querySelector<HTMLButtonElement>('button[data-job="'+op+'"]')!;
  const info=el('info'),bar=root.querySelector('progress')!,warning=el('warning');
  let latest:Result|undefined,seq=0,timer=0;
  const describe=()=>root.querySelector('#at-mode')!.textContent=mode.checked?
    '接单后可关网页。电脑或手机用同一账户打开本卡，在这里暂停或恢复。酒馆服务要保持运行。':
    '仅用当前网页处理，请勿关页或切换聊天。切换选项不影响已提交的任务。';
  mode.onchange=describe;describe();
  const show=(data:Result)=>{
    latest=data;warning.hidden=true;
    const j=data.job;
    info.hidden=!j;
    button('status').textContent=j?'查看服务器进度':'本卡暂无后台任务 · 刷新';
    if(!j)return;
    const active=Object.entries(j.active);
    const line=j.kind==='line';
    el('label').textContent=(line?'AI 编排原作线':j.kind==='scout'?'AI 粗读':'解析与终审')+' · '+phases[j.phase]+' · '+j.done+' / '+j.total+(line?' 步':' 段');
    bar.max=j.total;bar.value=j.done;
    const peak=j.peak==null?'':' · 峰值并发 '+Math.max(j.peak,active.length);
    el('summary').textContent=(line?'已编排或复用 '+j.reviewed+' 步':j.kind==='scout'?'已粗读 '+(j.done-j.failed):'已提取 '+j.extracted+' · 补查 '+j.checks+' · 已终审 '+j.reviewed)+
      ' · 失败 '+j.failed+(line?' 步':' 段')+'\n请求 '+j.calls+' / '+j.limit+' 次 · 等待返回 '+active.length+' 次'+peak+
      (j.fixedItems!=null?'\n原文修订已终审 '+(j.replaced||0)+' / '+j.refresh+' 段 · 已修正 '+j.fixedItems+' 项 · 仍需人工核对 '+(j.unresolvedItems||0)+' 项':
        j.refresh?'\n重新精读已替换 '+(j.replaced||0)+' / '+j.refresh+' 段，未通过终审的仍保留旧结果。':'');
    const pending=j.phase==='paused'&&data.pending?.length;
    el('message').textContent=(active.length?j.message+' · 最久已等待 '+Math.max(0,Math.floor((Date.now()-Math.min(...active.map(([,a])=>a.at)))/1000))+' 秒':j.message)+(pending?'。有 '+pending+' 条片段回执需核实。':'')+
      (['done','limited','cancelled'].includes(j.phase)?line?' 点「刷新进度」，再到解析结果点「AI 编排原作线」查看或修改。':' 如结果未更新，点下方「刷新进度」。':'');
    el('log').textContent=[j.title,...j.models,'最近更新 '+new Date(j.updated).toLocaleString(),
      ...Object.entries(j.dispatched||{}).map(([stage,n])=>names[stage]+' · 已派发 '+n+' 次 · 同时处理最多 '+
        Math.max(j.peaks?.[stage]||0,active.filter(([,a])=>a.stage===stage).length)+' 次'),
      ...(j.retries!=null?['接口限流 '+(j.rateLimited||0)+' 次 · 重试 '+j.retries+' 次']:[]),
      '已报输入 '+j.input+' · 输出 '+j.output+' Token','已知或估算 $'+j.spent.toFixed(5)+(j.unknown?' · '+j.unknown+' 次无报价':''),
      ...active.map(([n,a])=>'#'+n+' '+names[a.stage]+' · '+a.model+' · '+a.group+' · '+Math.max(0,Math.floor((Date.now()-a.at)/1000))+' 秒'),
      ...j.errors].join('\n');
    button('pause').hidden=j.phase!=='running';
    button('resume').hidden=j.phase!=='paused';
    button('cancel').hidden=!['running','pausing','paused'].includes(j.phase);
  };
  async function request(action:string,extra:object={}){
    if(!valid()||owner!==account())throw Error('请重新打开当前卡。');
    clearTimeout(timer);const current=++seq;
    let data:any,response;
    try{
      response=await fetch('/api/plugins/canon-memory/jobs',{method:'POST',headers:ctx().getRequestHeaders(),credentials:'same-origin',
        cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000),body:JSON.stringify({space,action,...extra})});
      try{data=await response.json();}catch{data=undefined;}
      if(!response.ok||data?.version!==1)throw Error();
      if(valid()&&current===seq)show(data);
      return data as Result;
    }catch{
      const serverMsg=typeof data?.message==='string'&&data.message.trim()?data.message.trim():'';
      const message=serverMsg||errors[data?.error]||offline;
      if(valid()&&current===seq){warning.hidden=false;warning.textContent=message;}
      throw Error(message);
    }finally{
      if(valid()&&current===seq){
        const active=['running','pausing','cancelling'].includes(latest?.job?.phase||'');
        timer=window.setTimeout(poll,active?3000:60000);
      }
    }
  }
  const poll=()=>{if(valid())void request('status').catch(()=>{});};
  function command(action:string){
    if(action==='status')return request(action);
    const j=latest?.job;
    if(!j)throw Error(errors.stale);
    const args={id:j.id,epoch:j.epoch};
    if(action==='pause')return request(action,args);
    if(action==='cancel')return ask('结束本轮后台任务','停止派发，已发出的请求仍可能计费。等它们返回后保留结果，移除本轮计划。之后可重新选择剩余片段。','结束并保留结果',()=>request(action,args));
    if(action==='resume'){
      const confirm=latest?.pending||[];
      const formatTicket=(entry:PendingEntry)=>{
        if(typeof entry==='string'){
          const [kind='',...rest]=entry.split(':');
          const tail=(rest.join(':')||entry).slice(-10);
          return (names[kind]||kind||'请求')+(tail?' · 编号末位 '+tail:'');
        }
        const kind=entry.kind||entry.key?.split(':')[0]||'';
        const tail=(entry.id||entry.key||'').slice(-10);
        const ts=entry.at??entry.updated??entry.time;
        const when=typeof ts==='number'&&Number.isFinite(ts)?' · '+new Date(ts).toLocaleString():'';
        return (names[kind]||kind||'请求')+(tail?' · 编号末位 '+tail:'')+when;
      };
      const warning=confirm.length?
        '上次中断后，有 '+confirm.length+' 条请求尚未收到完整回执。确认后将重新发送这些请求，并可能产生费用（若服务商已扣费则可能重复计费），请先向服务商核对记录。\n'+
        confirm.map(formatTicket).join('\n')+'\n':'';
      ask('继续后台任务',warning+'沿用提交时的设置和模型（'+j.models.join('、')+'）。只处理未完成部分，已用 '+j.calls+' / '+j.limit+' 次请求。',
        confirm.length?'已核实，允许重新发送':'恢复并继续',()=>request(action,{...args,confirm}));
    }
  }
  return {poll,command,enabled:()=>mode.checked,stop(){clearTimeout(timer);seq++;},
    async start(plan:object,revisions:object){
      const data=await request('start',{...revisions,id:newId('job'),plan});
      if(!data.job)throw Error(offline);
      root.scrollIntoView({block:'start'});
    }};
}
