import {ADDRESS_USES} from '../../core';
import {connection} from './atlas-route';
import {kinds,realities,domains,trackKinds,ruleScopes,relationTimings,identityLinkModes,identityLinkSecrecies} from './atlas-pipeline';
import type {Stage} from './atlas-run';

export type Effort='default'|'auto'|'off'|'low'|'high'|'max';
export type Channel={isolated:boolean;effort:Effort;prefix:string;tools:boolean};
export type Channels=Record<Stage,Channel>;
export const defaultChannel:Channel={isolated:true,effort:'default',prefix:'',tools:true};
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
  const endpoint=options.isolated?connection(c,profile,story,name):undefined;
  const direct=!!endpoint||options.isolated&&id==='flash';
  const controlled=direct||id==='flash'||!!(profile&&profile.mode!=='tc');
  const requested=options.effort==='default'?(ds?'off':'auto'):options.effort;
  const effort=!controlled||thinkingOnly&&requested==='off'?'auto':requested;
  const route=direct?'解析专线':id==='flash'?'协作连接':'酒馆连接';
  const tools=options.tools&&(direct|| (id==='story'?c.mainApi==='openai'&&!!c.generateTaskSenders?.sendOpenAIRequest:profile?.mode!=='tc'));
  const info=route+' · '+(effort==='auto'?'推理跟随连接':effort==='off'?'请求关闭推理':'请求推理「'+modes[effort]+'」')+
    (effort!==requested?'（此连接不支持单独覆盖）':'')+
    (tools?' · 允许提交工具':options.tools?' · 此连接只收 JSON 文字':'')+(options.prefix?' · 前置 '+options.prefix.length+' 字符':'');
  return {endpoint,direct,effort,tools,info,profile,ds,thinkingOnly};
}

const spec={extract:['entries','提交本组逐段提取结果'],scout:['rows','提交本组逐段粗读索引'],review:['reviews','提交本批逐段终审意见']} as const;
export function submission(stage:Stage){
  const [key,description]=spec[stage];
  const properties:Record<string,any>={id:{type:'integer',description:'原样复制输入的 id。单段始终填 1，不使用资料项或组号。'}};
  const strings={type:'array',items:{type:'string'}};
  const fields=(s:string)=>Object.fromEntries(s.split(' ').map(k=>[k,{type:'string'}]));
  if(stage==='review')properties.issues={...strings,description:'同一段的所有具体问题放在此列表，无问题填 []。'};
  else if(stage==='scout')Object.assign(properties,fields('kind scope confidence quote why'),{
    core:{type:'boolean'},links:{type:'array',items:{type:'object',properties:{id:{type:'integer'},quote:{type:'string'}}}}});
  else Object.assign(properties,{skip:{type:'string'},items:{type:'array',items:{type:'object',properties:{
    ...fields('text place time result trigger course'),
    name:{type:'string',description:'条目名称或具体标题；person 须为纯人物名或代号，不要把设定分段小标题（如某某（服装与外形）/（能力）/（自我认知与行动方式））拆成独立 person。'},
    people:{...strings,description:'相关人物列表；relation 必须恰好填两个不同的真实人物，不要把组织、阵营或地点填入 people；secret 仅填明确知情者。'},
    keys:strings,
    aliases:{type:'array',maxItems:8,description:'仅 person/org/place 可选：原文明确写出的公开全名、简称、公开代号或外号（单条 <= 40 字、最多 8 条），未提及一律省略；严禁编造、严禁填泛称或裸职务，严禁写入原文明确保密/隐藏/不为人知的表里身份、变身马甲、卧底双身份或神念分身。',items:{type:'string',maxLength:40}},
    identityLinks:{type:'array',maxItems:4,description:'仅 person 可选：仅当原文明确写出此人物拥有表里同身（same_body：同一物理身体、不能同场现身的隐藏/卧底/变身马甲）或神念同体（linked_mind：实时共享同一意识与记忆的分身/远程化身；普通克隆体、双胞胎等独立意识者严禁填写）时填；未提及一律省略，且 target 绝不同时写入 aliases。',items:{type:'object',properties:{
      target:{type:'string',maxLength:80,description:'另一身份的纯人物名或代号（不含泛称或裸职务）。'},
      mode:{type:'string',enum:identityLinkModes,description:'same_body 表里同身 / linked_mind 神念同体。'},
      secrecy:{type:'string',enum:identityLinkSecrecies,description:'默认 secret（仅本人知）；原文明确写出第三方知情人时填 restricted 并列 knowers；公开填 public。'},
      knowers:{type:'array',maxItems:24,description:'仅 secrecy 为 restricted/secret 且原文明确写出第三方知情人物名时填。',items:{type:'string',maxLength:80}},
      note:{type:'string',maxLength:100,description:'简短依据或说明（<= 100 字）；未提及省略。'}
    },required:['target','mode']}},
    beats:strings,stateChanges:strings,locations:strings,
    kind:{type:'string',enum:Object.keys(kinds)},
    reality:{type:'string',enum:realities},
    domain:{type:'string',enum:domains},
    trackKind:{type:'string',enum:trackKinds},
    ruleScope:{type:'string',enum:ruleScopes},
    referencedTimes:{type:'array',items:{type:'object',properties:{
      label:{type:'string'},daysBefore:{type:'integer'},role:{type:'string'}
    },required:['label','role']}},
    relationTiming:{type:'string',enum:relationTimings,description:'仅 relation 可选：initial（开局既有，可省略）或 after_event（前期未相识或某章/某事件后才成立或转折，须同时在 condition 写明触发事件）。'},
    together:{type:'string',description:'仅 relation 可选：双方相处模式与雷区，简洁一句 <= 100 字；原文未提及一律省略，严禁编造数字好感。'},
    views:{type:'array',maxItems:2,description:'仅 relation 可选：最多两方，描述不对称看法与原文明确写出的特殊称呼；原文未提及一律省略，严禁编造数字好感或信任值。',items:{type:'object',properties:{
      who:{type:'string',description:'看法与称呼发出方，须为 people 中人名。'},
      sees:{type:'string',description:'此方对另一方的看法与态度，简洁一句 <= 80 字；未提及省略。'},
      address:{type:'array',maxItems:6,description:'仅填原文明确写出的特殊称呼（外号/敬称/昵称等），不含直呼全名；未提及省略。',items:{type:'object',properties:{
        term:{type:'string',description:'纯称呼词本身，不含引号或解释。'},
        use:{type:'string',enum:[...ADDRESS_USES],description:'always 唯一称呼 / usually 常用 / sometimes 特定场合（须填 when）。'},
        when:{type:'string',description:'仅 use 为 sometimes 时填写使用场合。'}
      },required:['term']}}
    },required:['who']}},
    quote:{type:'string',description:'本段 body 的连续原文，最多 120 字。保留原标点和时间单位。'},
    condition:{type:'string',description:'quest 必填。线性原作使用原作进程·前一场景；其他分支保留原条件。'},
    day:{type:'integer',nullable:true,description:'只填相对第 0 天的明确整数。未知或涉及年、月跨度时用 null。'}
  },required:['kind','name','text','quote']}}});
  const rows={type:'array',minItems:1,description:'每个输入 id 恰好一行。',items:{type:'object',properties,required:Object.keys(properties)}};
  return {type:'function',function:{name:'canon_atlas_'+stage,description,parameters:{type:'object',properties:{[key]:rows},required:[key]}}};
}
export function reviewOverhead(o:Channel){
  const plain=[{role:'system',content:''}];
  const extra=JSON.stringify(applyChannel(plain,'review',o)).length-JSON.stringify(plain).length;
  return extra+(o.tools?JSON.stringify({tools:[submission('review')],tool_choice:'auto'}).length:0);
}
// Prefer the normalized host reply. A provider may also return native blocks
// instead, or alongside the same normalized call. Never execute a host tool.
export function atlasCalls(data:any){
  const first=data?.choices?.[0]?.message;
  const calls=[first?.tool_calls,data?.tool_calls,data?.message?.tool_calls].find(v=>Array.isArray(v)&&v.length);
  if(calls)return calls;
  const legacy=first?.function_call??data?.function_call;
  if(legacy)return [{function:legacy}];
  const parts=data?.candidates?.[0]?.content?.parts;
  if(Array.isArray(parts)&&parts.some(v=>v?.functionCall))return parts.filter(v=>v?.functionCall).map(({functionCall:f})=>({function:{name:f.name,arguments:f.args}}));
  const blocks=first?.content??data?.content;
  if(Array.isArray(blocks)&&blocks.some(v=>v?.type==='tool_use'))return blocks.filter((v:any)=>v?.type==='tool_use')
    .map((v:any)=>({function:{name:v.name,arguments:v.input}}));
  if(Array.isArray(data?.output))return data.output.filter((v:any)=>v?.type==='function_call').map((v:any)=>({function:v}));
  return [];
}
// Some complete chronology responses omit just the closing quote after
// HH:mm. Never infer a field, repair a partial object or treat prose as JSON.
export function repairLineJSON(text:string){
  return text.replace(/("time"\s*:\s*"(?:[01]\d|2[0-3]):[0-5]\d)(?=\s*,\s*"cause"\s*:)/g,'$1"');
}
// Some text transports substitute typographic quotes for JSON delimiters.
// Keep nested quoted speech in the source literal, and reject mixed syntax.
function outerQuotes(text:string){
  if(!/^(?:\[\s*)?\{\s*“/.test(text)||text.includes('"'))return text;
  let depth=0,normalized='';
  for(const c of text){
    if(c==='“'&&depth++===0)normalized+='"';
    else if(c==='”'&&--depth===0)normalized+='"';
    else normalized+=c;
    if(depth<0)return text;
  }
  return depth===0?normalized:text;
}
// Only recover a known malformed wrapper around *complete*, nonempty
// evidence. Never manufacture IDs or an empty review, finish an unterminated
// value, or promote an incomplete chronology response.
function recoverEnvelope(text:string,stage:Stage){
  const key=spec[stage][0];
  if(!text.startsWith('{"'+key+'"'))return;
  let candidate=text;
  if(stage==='review')candidate=text.replace(/"(?:[\]}]\])?\}\]\}\s*$/,'"]}]}');
  if((stage==='extract'||stage==='review')&&text.endsWith('}]'))candidate=text+'}';
  if(candidate===text)return;
  let obj;
  try{obj=JSON.parse(candidate);}catch{return;}
  const rows=obj?.[key],row=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||row?.id!==1||Object.keys(obj).length!==1)return;
  if(stage==='review'&&Array.isArray(row.issues)&&row.issues.length&&
    row.issues.every((s:unknown)=>typeof s==='string'&&s.trim()))return obj;
  if(stage==='extract'&&Array.isArray(row.items)&&row.items.length&&
    row.items.every((x:any)=>['kind','name','text','quote'].every(k=>typeof x?.[k]==='string'&&x[k].trim())))return obj;
}
export function parseSubmission(raw:string,stage:Stage){
  let text=raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1');
  const tag=text.match(/^<function[=:]\s*([\w.-]+)>\s*([\s\S]+?)\s*<\/function>$/);
  if(tag){
    if(tag[1]!=='canon_atlas_'+stage)throw Error('文本中的工具与当前步骤不符，未执行其他工具');
    text=tag[2];
  }
  let where='';
  try{return JSON.parse(text);}catch(e){
    const pos=(e as Error).message.match(/position (\d+)/)?.[1];
    if(pos)where=' · 格式异常位置 '+pos;
  }
  text=outerQuotes(text);
  if(stage==='review')text=repairLineJSON(text);
  const recovered=recoverEnvelope(text,stage);
  if(recovered)return recovered;
  let quoted=false,depth=0,fixed='';
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted&&c==='\\'){fixed+=text.slice(i,i+2);i++;continue;}
    if(c==='"')quoted=!quoted;
    if(quoted&&/[\n\r\t]/.test(c)){fixed+=JSON.stringify(c).slice(1,-1);continue;}
    if(!quoted&&c===','&&/^\s*[\]}]/.test(text.slice(i+1)))continue;
    fixed+=c;
    if(quoted)continue;
    if(c==='{'||c==='[')depth++;
    if((c==='}'||c===']')&&--depth===0){
      if(/^[\s}\]]*$/.test(text.slice(i+1)))try{return JSON.parse(fixed);}catch{/* reject below */}
      break;
    }
  }
  throw Error('模型没有返回完整的 JSON · '+(quoted||depth>0?'存在未闭合内容':'格式不匹配')+where+' · '+raw.length+' 字符');
}
export function submitResult(stage:Stage,calls:any){
  const f=calls?.[0]?.function;
  if(!Array.isArray(calls)||calls.length!==1||f?.name!=='canon_atlas_'+stage)throw Error('只接受一次当前步骤的资料提交，未执行其他工具');
  const args=typeof f.arguments==='string'?parseSubmission(f.arguments,stage):f.arguments;
  if(!Array.isArray(args?.[spec[stage][0]]))throw Error('提交工具缺少当前步骤的资料列表');
  return JSON.stringify(args);
}
// Accept a single unambiguous submission. Never infer a pass from free text,
// hidden reasoning, a missing argument, or a tool outside the current stage.
export function atlasText(data:any){
  const first=data?.choices?.[0];
  const parts=(xs:any)=>Array.isArray(xs)?xs.filter(v=>!v?.thought&&
    (!v?.type||v.type==='text'||v.type==='output_text')&&typeof v?.text==='string').map(v=>v.text).join(''):'';
  for(const v of [data,first?.message?.content,first?.text,data?.content,data?.message?.content,
    data?.results?.[0]?.text,data?.candidates?.[0]?.content?.parts,data?.output_text,
    data?.output?.find?.((v:any)=>v?.type==='message')?.content]){
    const text=typeof v==='string'?v:parts(v);
    if(text.trim())return text.trim();
  }
  return '';
}
export function decodeAtlasText(text:string,stage:Stage,tools:boolean){
  const key=spec[stage][0];
  text=text.trim();
  if(!tools&&/^<(?:function|tool_call|call>|invoke)/.test(text))throw Error('当前步骤没有开启工具提交');
  const wrapper=text.match(/^<tool_call>\s*([\s\S]*?)\s*<\/tool_call>$/);
  const body=wrapper?.[1]??text;
  // Some connections serialize a function as name, argument name, JSON array
  // on separate lines. Only unwrap that exact format. The normal row checks
  // still own source IDs, attribution, field limits and completeness.
  if(body.startsWith('<call>')||body.startsWith('<invoke')){
    const parts=body.startsWith('<call>')?body.match(/^<call>\s+([\w.-]+)\s+([\w.-]+)\s+(\[[\s\S]*\])\s*<\/call>$/):
      body.replace(/(<(?:invoke|parameter)\s+name=)“([\w.-]+)”/g,'$1"$2"')
        .match(/^<invoke\s+name="([\w.-]+)">\s*<parameter\s+name="([\w.-]+)">\s*(\[[\s\S]*\])\s*<\/parameter>\s*<\/invoke>$/);
    if(!parts||parts[1]!=='canon_atlas_'+stage||parts[2]!==key)
      throw Error('文字工具缺少完整列表或与当前步骤不符，未执行其他工具');
    let rows;
    try{rows=parseSubmission(parts[3],stage);}catch{throw Error('文字工具中的资料列表不是完整的 JSON');}
    return submitResult(stage,[{function:{name:parts[1],arguments:{[key]:rows}}}]);
  }
  const parsed=parseSubmission(body,stage);
  if(parsed?.tool_calls||parsed?.function||parsed?.name&&parsed.arguments!==undefined){
    if(!tools)throw Error('当前步骤没有开启工具提交');
    return submitResult(stage,parsed.tool_calls??[parsed.function?parsed:{function:parsed}]);
  }
  return JSON.stringify(Array.isArray(parsed)?{[key]:parsed}:parsed);
}
export function applyChannel(messages:{role:string;content:string}[],stage:Stage,o:Channel){
  return messages.map((m,i)=>i?m:{...m,content:(o.prefix?o.prefix+'\n\n':'')+
    (o.tools?m.content.replace('不要工具、正文或解释','不要正文或解释')+
      '\n可调用一次 '+submission(stage).function.name+' 提交上面的 JSON 对象，或直接返回该对象。禁止调用其他工具。勿用 XML 或文字模拟工具调用。':m.content)});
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
