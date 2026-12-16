import type {Stage} from './atlas-run';

export type Effort='default'|'auto'|'off'|'low'|'high'|'max';
export type Channel={isolated:boolean;effort:Effort;prefix:string;tools:boolean};
export type Channels=Record<Stage,Channel>;
export const defaultChannel:Channel={isolated:true,effort:'default',prefix:'',tools:false};
export const modes:Record<Effort,string>={default:'DeepSeek 关闭，其他跟随连接',auto:'跟随连接',off:'关闭推理',low:'低',high:'高',max:'最高'};
// Import text only. Connection metadata, scripts, assistant examples and other
// extensions' tool definitions must never become part of the submitted preset.
export function presetText(raw:string,json:boolean){
  if(!json)return raw.trim();
  let p;
  try{p=JSON.parse(raw);}catch{throw Error('预设文件不是有效的 JSON，请改用纯文本。');}
  if(typeof p==='string')return p.trim();
  const rows=Array.isArray(p?.prompts)?p.prompts:Array.isArray(p)?p:[];
  if(!rows.length&&typeof p?.system_prompt==='string')return p.system_prompt.trim();
  const order=Array.isArray(p?.prompt_order)?p.prompt_order.find((x:any)=>Number(x?.character_id)===100001)??p.prompt_order.at(-1):null;
  const active=Array.isArray(order?.order)?order.order.filter((x:any)=>x?.enabled===true).map((x:any)=>rows.find((r:any)=>r?.identifier===x.identifier)):rows.filter((r:any)=>r?.enabled!==false);
  const result=active.filter((r:any)=>r?.role==='system'&&!r.marker&&typeof r.content==='string')
    .map((r:any)=>r.content.trim()).filter(Boolean).join('\n\n');
  if(!result)throw Error('没有找到启用的系统提示词，请把需要的文字直接粘贴进前置提示词。');
  return result;
}
export function routeInfo(c:any,id:string,options:Channel){
  const profile=id.startsWith('profile:')?c.ConnectionManagerRequestService?.getProfile?.(id.slice(8)):undefined;
  const story=id==='story'&&c.mainApi==='openai'?c.chatCompletionSettings:undefined;
  const ds=id==='flash'||profile?.api==='deepseek'||story?.chat_completion_source==='deepseek';
  const name=String(profile?.model??(story?c.getChatCompletionModel?.():'')??'');
  const thinkingOnly=ds&&/^deepseek-reasoner\b/i.test(name);
  // A scoped sender is only suitable when it can honour the original route in full.
  // Keep proxy, RPM, custom body/header and timeout policies on the host service.
  const plain=profile&&profile.mode!=='tc'&&profile['secret-id']&&name&&
    (!profile.proxy||['None','<None>','无'].includes(profile.proxy))&&
    !Object.entries(profile).some(([k,v])=>v&&v!=='0'&&
      /^(?:base-url|proxy-url|proxy-password|network-proxy.*|rpm-limit|request-timeout.*|custom-(?:include|exclude).*|include-body|exclude-body)$/i.test(k));
  const direct=!!(ds&&options.isolated&&(id==='flash'||plain));
  const controlled=direct||id==='flash'||!!(profile&&profile.mode!=='tc');
  const requested=options.effort==='default'?(ds?'off':'auto'):options.effort;
  const effort=!controlled||thinkingOnly&&requested==='off'?'auto':requested;
  const route=direct?'解析专线':id==='flash'?'协作连接':'酒馆连接';
  const info=route+' · '+(effort==='auto'?'推理跟随连接':effort==='off'?'请求关闭推理':'请求推理「'+modes[effort]+'」')+
    (effort!==requested?'（此连接不支持单独覆盖）':'')+
    (options.tools?' · 允许提交工具':'')+(options.prefix?' · 前置 '+options.prefix.length+' 字符':'');
  return {direct,effort,info,profile,ds,thinkingOnly};
}

const spec={extract:['entries','提交本组逐段提取结果'],scout:['rows','提交本组逐段粗读索引'],review:['reviews','提交本批逐段终审意见']} as const;
export function submission(stage:Stage){
  const [key,description]=spec[stage];
  const properties:Record<string,any>={id:{type:'integer'}};
  const strings={type:'array',items:{type:'string'}};
  const fields=(s:string)=>Object.fromEntries(s.split(' ').map(k=>[k,{type:'string'}]));
  if(stage==='review')properties.issues=strings;
  else if(stage==='scout')Object.assign(properties,fields('kind scope confidence quote why'),{
    core:{type:'boolean'},links:{type:'array',items:{type:'object',properties:{id:{type:'integer'},quote:{type:'string'}}}}});
  else Object.assign(properties,{skip:{type:'string'},items:{type:'array',items:{type:'object',properties:{
    ...fields('kind name text quote place condition time result'),people:strings,keys:strings,day:{type:'integer',nullable:true}
  },required:['kind','name','text','quote']}}});
  const rows={type:'array',items:{type:'object',properties,required:Object.keys(properties)}};
  return {type:'function',function:{name:'canon_atlas_'+stage,description,parameters:{type:'object',properties:{[key]:rows},required:[key]}}};
}
export function reviewOverhead(o:Channel){
  const plain=[{role:'system',content:''}];
  const extra=JSON.stringify(applyChannel(plain,'review',o)).length-JSON.stringify(plain).length;
  return extra+(o.tools?JSON.stringify({tools:[submission('review')],tool_choice:'auto'}).length:0);
}
export function submitResult(stage:Stage,calls:any){
  const f=calls?.[0]?.function;
  if(!Array.isArray(calls)||calls.length!==1||f?.name!=='canon_atlas_'+stage)throw Error('只接受一次当前步骤的资料提交，未执行其他工具');
  let args;
  try{args=typeof f.arguments==='string'?JSON.parse(f.arguments):f.arguments;}catch{/* report below */}
  if(!Array.isArray(args?.[spec[stage][0]]))throw Error('提交工具缺少当前步骤的资料列表');
  return JSON.stringify(args);
}
export function applyChannel(messages:{role:string;content:string}[],stage:Stage,o:Channel){
  return messages.map((m,i)=>i?m:{...m,content:(o.prefix?o.prefix+'\n\n':'')+
    (o.tools?m.content.replace('不要工具、正文或解释','不要正文或解释')+
      '\n可调用一次 '+submission(stage).function.name+' 提交上面的 JSON 对象，或直接返回该对象。禁止调用其他工具。':m.content)});
}
// A single same-origin request, with the host's own session and CSRF headers.
// Never replace window.fetch, install interceptors or modify host generation settings.
export function isolatedPost(body:object,headers:HeadersInit,signal:AbortSignal):Promise<any>{
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST','/api/backends/chat-completions/generate',true);
    new Headers(headers).forEach((v,k)=>xhr.setRequestHeader(k,v));
    function abort(){xhr.abort();reject(signal.reason);}
    function done(){signal.removeEventListener('abort',abort);}
    xhr.onloadend=done;
    xhr.onerror=()=>reject(Error('解析专线网络错误 · network error'));
    xhr.onload=()=>{
      if(xhr.status<200||xhr.status>=300)return reject(Error('解析专线 HTTP '+xhr.status));
      try{resolve(JSON.parse(xhr.responseText));}catch{reject(Error('解析专线未收到有效 JSON，请检查连接和登录状态'));}
    };
    signal.addEventListener('abort',abort,{once:true});
    try{xhr.send(JSON.stringify(body));}catch(e){done();reject(e);}
  });
}
export function usageInfo(data:any){
  const u=data?.usage??data?.usageMetadata;
  const n=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined;
  const input=n(u?.prompt_tokens??u?.input_tokens??u?.promptTokenCount);
  const reasoning=n(u?.completion_tokens_details?.reasoning_tokens??u?.output_tokens_details?.reasoning_tokens??u?.thoughtsTokenCount);
  const answer=n(u?.candidatesTokenCount);
  const out=n(u?.completion_tokens??u?.output_tokens)??(answer==null?undefined:answer+(reasoning??0));
  const visible=answer??(out!=null&&reasoning!=null?Math.max(0,out-reasoning):undefined);
  return {input,reasoning,out,visible,cached:n(u?.prompt_cache_hit_tokens??u?.prompt_tokens_details?.cached_tokens??u?.cachedContentTokenCount)};
}
