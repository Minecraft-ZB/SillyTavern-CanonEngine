import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {lineFields} from '../../src/hosts/sillytavern/atlas-sequence.ts';
import {connection} from '../../src/hosts/sillytavern/atlas-route.ts';
import {applyChannel,submission,submitResult,atlasCalls,atlasText,decodeAtlasText,usageInfo} from '../../src/hosts/sillytavern/atlas-channel.ts';
import {costOf,deepseekCost} from '../../src/hosts/sillytavern/inference-cost.ts';

const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const maxReplyBytes=32*1024*1024;
const host=file=>import(new URL('../../src/'+file,import.meta.url).href);
const sources={deepseek:'DEEPSEEK',custom:'CUSTOM',openai:'OPENAI',makersuite:'MAKERSUITE',claude:'CLAUDE',mistralai:'MISTRALAI',xai:'XAI',groq:'GROQ',cohere:'COHERE',moonshot:'MOONSHOT'};
const reject=()=>{throw Object.assign(Error('模型连接不可用或已改变'),{publicCode:'model',status:409});};

// Resolve from the authenticated user's saved configuration. Never accept URLs,
// API keys, headers, arbitrary tools or raw model requests from the browser.
export async function lukerModels(user,routes,pinned,load=host){
  try{
    const {directories}=user;
    const [s,{SecretManager,SECRET_KEYS},{createDispatchContext},{selectChatCompletionDispatch}]=await Promise.all([
      readFile(join(directories.root,'settings.json'),'utf8').then(JSON.parse),
      load('endpoints/secrets.js'),load('luker-dispatch/context.js'),load('endpoints/backends/chat-completions.js')]);
    const cm=s.extension_settings?.connectionManager,story=s.oai_settings;
    const state=new SecretManager(directories).getSecretState();
    const pins={},senders={};
    for(const [lane,r] of Object.entries(routes)){
      const flash=r.id==='flash',active=r.id==='story';
      const p=cm?.profiles?.find(p=>p.id===(active?cm.selectedProfile:r.id.slice(8)));
      const model=active?story?.[({custom:'custom',makersuite:'google',claude:'claude'})[story?.chat_completion_source]+'_model']||
        story?.[story?.chat_completion_source+'_model']||(p?.api===story?.chat_completion_source?p.model:''):p?.model;
      const endpoint=flash?{chat_completion_source:'deepseek',model:'deepseek-flash'}:
        connection({extensionSettings:s.extension_settings},active?undefined:p,active?story:undefined,model);
      if(!endpoint||active&&s.main_api!=='openai'||!active&&!flash&&!p)reject();
      const source=endpoint.chat_completion_source;
      if(!Object.hasOwn(sources,source)||source!==r.source||r.model!==endpoint.model||
        r.fingerprint!==digest([source,endpoint.model,endpoint.base_url,endpoint.custom_url,endpoint.secret_id]))reject();
      const key=SECRET_KEYS[sources[source]];
      const flashLabel=String(s.extension_settings?.canonEngine?.flashCredentialLabel||'').trim()||'WorldLoom - Flash';
      const slots=(state[key]||[]).filter(k=>flash?k.label===flashLabel:
        endpoint.secret_id?k.id===endpoint.secret_id:k.active);
      if(slots.length!==1||!slots[0].id)reject();
      endpoint.secret_id=slots[0].id;
      pins[lane]=digest(endpoint);
      if(pinned&&pinned[lane]!==pins[lane])reject();
      const dispatch=selectChatCompletionDispatch(endpoint);
      if(typeof createDispatchContext!=='function'||typeof dispatch!=='function')reject();
      senders[lane]=async(body,abortController)=>{
        const request={body:{...endpoint,...body},user};
        const chunks=[];
        let status=0,ended=false,failed=false,sent=false,bytes=0,tooLarge=false;
        const ctx=createDispatchContext({request,abortController,onEmit:e=>{
          if(e.kind==='head')status=e.data.status;
          if(e.kind==='chunk'){
            if(tooLarge)return;
            const buf=Buffer.from(e.data);
            bytes+=buf.length;
            if(bytes>maxReplyBytes){tooLarge=true;chunks.length=0;abortController.abort(Error('模型响应超过 32 MB 上限'));return;}
            chunks.push(buf);
          }
          if(e.kind==='error')failed=true;
          if(e.kind==='end')ended=true;
        }});
        // No browser delivery, generation hooks, request history or fallback to another key.
        const read=ctx.secrets.read.bind(ctx.secrets),fetch=ctx.fetch;
        ctx.secrets.read=k=>{
          if(k!==key)reject();
          const secret=read(k,{secretId:endpoint.secret_id});
          if(!secret)reject();
          return secret;
        };
        ctx.inspection={start(){},attach(){},complete(){},fail(){},abort(){}};
        ctx.fetch=(url,opts)=>{
          if(sent||abortController.signal.aborted)throw Error('请求已关闭');
          sent=true;
          return fetch(url,{...opts,redirect:'error',signal:abortController.signal});
        };
        try{await dispatch(ctx);}catch(e){if(tooLarge)throw Error('模型响应超过 32 MB 上限');throw e;}
        if(tooLarge)throw Error('模型响应超过 32 MB 上限');
        if(failed||!ended||!status)throw Error('未收到完整回执');
        if(status!==200)return {status};
        return {status,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))};
      };
    }
    return {pins,senders};
  }catch{reject();}
}

export function modelRequest(stage,r,settings,messages){
  const ch=settings.channels[stage];
  const effort=ch.effort==='default'?(r.source==='deepseek'?'off':'auto'):ch.effort;
  const limit=stage==='review'?settings.audit:settings.output;
  const input=messages.map(({role,content})=>({role,content:content.replace(/\[CANON_ENGINE_TASK:[a-z_]+\]/gi,'')}));
  const tool=submission(stage);
  if(settings.line){
    tool.function.description='提交原作时间编排和因果建议';
    tool.function.parameters.properties.reviews.items={type:'object',properties:lineFields,required:Object.keys(lineFields)};
  }
  return {type:'quiet',stream:false,messages:applyChannel(input,stage,ch),
    ...(limit?{max_tokens:limit}:{}),
    ...(effort==='auto'||effort==='off'&&/^deepseek-reasoner/i.test(r.model)?{}:{reasoning_effort:effort}),
    ...(ch.tools?{tools:[tool],tool_choice:'auto',function_calling_plain_text:false}:{})};
}
export function modelReply(data,stage,r,settings,run,at){
  const usd=costOf(data).usd??(r.source==='deepseek'?deepseekCost(r.model,data?.usage,at):null);
  run.charge(usd);
  const {input,out}=usageInfo(data);
  run.input+=input||0;run.out+=out||0;
  if(!data||data.error)throw Error('模型返回错误');
  if(/max_tokens|^length$/i.test(data.choices?.[0]?.finish_reason||data.stop_reason||data.candidates?.[0]?.finishReason||''))throw Error('模型答复被截断');
  const calls=atlasCalls(data),tools=settings.channels[stage].tools;
  const finish=String(data.choices?.[0]?.finish_reason||data.stop_reason||data.candidates?.[0]?.finishReason||'');
  try{
  if(calls.length){
    if(!tools)throw Error('未启用原生工具');
    return submitResult(stage,calls);
  }
  const text=atlasText(data);
  if(!text)throw Error('模型没有返回可读取的文字或工具参数');
  return decodeAtlasText(text,stage,tools);
  }catch(e){
    const kind=calls.length?'工具参数':'文字';
    const reason=/^(stop|tool_calls|end_turn|function_call|content_filter)$/i.test(finish)?finish:'未报告';
    throw Error((stage==='review'?'终审':stage==='extract'?'提取':'粗读')+' · '+kind+' · 结束 '+reason+' · 输出 '+(out??'未知')+' Token · '+e.message);
  }
}
