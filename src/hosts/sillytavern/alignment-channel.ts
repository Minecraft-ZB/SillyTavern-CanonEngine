import {newId,sha256} from '../../core';
import {ctx,type StHost} from './st';
import {monitorCenter} from './checkpoint';
import {clean} from './monitor-model';
import {modelChoices,openAI} from './workshop-model';

type Message={role:string;content:string};
type Pass='first'|'check';
export function reviewModels():{id:string;label:string}[]{return modelChoices();}

// A profile can be edited in place while its name and model stay the same.
// Keep only a local fingerprint of connection metadata, never the preset.
function routeStamp(model:string){
  const choices=reviewModels().filter(m=>m.id===model);
  if(choices.length!==1)throw Error('找不到唯一的核对模型，请重新选择。');
  const c=ctx(),story=model==='story';
  if(model==='flash')return model;
  const cm=c.ConnectionManagerRequestService;
  const id=story?c.extensionSettings?.connectionManager?.selectedProfile:model.slice(8);
  const p=story?c.chatCompletionSettings:cm?.getProfile?.(id)??cm?.getSupportedProfiles?.().find((r:any)=>r.id===id);
  return sha256(JSON.stringify([choices[0].label,id,story?c.mainApi:p?.api,p?.mode,p?.model,p?.chat_completion_source,
    p?.base_url,p?.['base-url'],p?.custom_url,p?.responses_url,p?.['api-url'],p?.reverse_proxy,p?.proxy,p?.['secret-id']]));
}

/** One confirmed run, one connection. The caller owns durable batch receipts.
 * Here we also stop duplicate dispatch within a run, including lost replies. */
export async function reviewChannel(model:string,signal:AbortSignal,host?:StHost){
  signal.throwIfAborted();
  const route=routeStamp(model),campaign=host?.getCampaign(),chat=host?.chatId();
  const current=()=>!host||!!(campaign?.enabled&&chat&&host.chatId()===chat&&host.getCampaign()===campaign&&host.isWriter());
  if(!current())throw Error('请在管理本局的页面启动剧情核对。');
  const center=host&&monitorCenter(host);
  if(center?.current&&!center.current.entry.ended)throw Error('运行监控中还有未完成的任务，请稍后再核对。');
  const rec=center?.begin({id:newId('alignment'),op:'alignment',started:Date.now(),
    messages:campaign?.manifest.length??0,revision:campaign?.revision??0,pack:campaign?.packVersion??''});
  const stop=new AbortController(),sent=new Set<string>();
  let closed=false,last='alignment',failure='';
  function close(error?:string){
    if(closed)return;
    closed=true;
    signal.removeEventListener('abort',cancel);
    stop.abort();
    const outcome=signal.aborted?'cancelled':error||failure?'failed':'committed';
    rec?.finish({outcome,revision:campaign?.revision??0,where:outcome==='committed'?undefined:last,
      reason:signal.aborted?'已停止核对。':failure||(error?'本次核对未完成，请查看对照面板。':undefined),
      notes:['只核对剧情对应关系，不推进剧情。已发送的请求仍可能计费，不会自动重发。']});
  }
  function cancel(){close();}
  signal.addEventListener('abort',cancel,{once:true});
  function check(){
    if(closed||signal.aborted)throw Error('剧情核对已停止。');
    if(!current())throw Error('本局或管理页面已切换，剧情核对已停止。');
    if(routeStamp(model)!==route)throw Error('核对模型或连接已切换，请重新确认。');
  }
  let request:Awaited<ReturnType<typeof openAI>>;
  try{
    request=await openAI(stop.signal,rec,{model,mode:'json'});
    check();
  }catch{
    failure=signal.aborted?'剧情核对已停止。':'无法打开核对连接，请检查模型和密钥设置。';
    close(failure);
    throw Error(failure);
  }
  async function send(messages:Message[],pass:Pass){
    check();
    const prompt=messages.map(({role,content})=>({role,content:clean(content)}));
    if(!prompt.length||prompt.some(m=>!['system','user','assistant'].includes(m.role)||!m.content.trim()||
      /\[redacted\]|\[凭据已隐藏\]/i.test(m.content)))throw Error('核对资料为空或可能含凭据，未发送。');
    const key=sha256(JSON.stringify([pass,prompt]));
    if(sent.has(key))throw Error('本轮已发送过这组核对资料，已阻止重复请求。');
    sent.add(key);
    last=pass==='first'?'alignment_first':'alignment_check';
    try{
      const answer=await request(last,prompt,0);
      check();
      return answer;
    }catch(e){
      failure=closed?'剧情核对已停止。':clean((e as Error).message);
      throw Error(failure);
    }
  }
  return {send,close};
}
