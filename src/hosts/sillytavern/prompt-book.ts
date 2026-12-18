import { resolvePolicy, sha256, validNote, promptStages, type PromptLayer, type PromptStage, type PromptPolicy, type CampaignData } from '../../core';
import { formatAliases, parseExcludeTags } from './story';

export interface PromptPage { current:PromptLayer; prior:{at:number;layer:PromptLayer}[] }
export type PromptBook=Record<string,PromptPage>;
export const stages=Object.keys(promptStages) as PromptStage[];
export const modeNames={legacy:'原版',guided:'协作叙事',character:'角色视角'};
type Source=Pick<CampaignData,'sessionId'|'branchId'>;
export function scopeKeys<T extends Source>(avatar:string,c:T|null){
  // A rename keeps its key. A native copy gets a separate one, even on the same card.
  const card=avatar?'card-'+sha256(avatar):'';
  const chat=c?.sessionId&&c.branchId?'chat-'+sha256(JSON.stringify([avatar,c.sessionId,c.branchId])):'';
  return ['global',card,chat].filter(Boolean);
}
export function policyFor(book:PromptBook|undefined,keys:string[],trial:boolean,local?:PromptPolicy['local']){
  return resolvePolicy(trial,keys.map(key=>book?.[key]?.current),local);
}

// Luker saves a checkpoint before it is opened, sometimes days before Canon assigns a new branch id.
// Stage only the resolved account rules. The host already copies approved workbench notes in the save.
const stem=(file:string)=>file.replace(/\.jsonl$/i,'');
function copyKey(avatar:string,c:Source,target:string){
  return 'copy-'+sha256(JSON.stringify([avatar,c.sessionId,c.branchId,stem(target)]));
}
function snapshot(book:PromptBook|undefined,avatar:string,c:Source,trial:boolean):PromptPage{
  const {mode,rules,writing,scene,status,exclude}=policyFor(book,scopeKeys(avatar,c),trial);
  return {current:{mode,rules,...(writing?{writing}:{}),...(scene?{scene}:{}),...(status?{status}:{}),...(exclude?{exclude}:{})},prior:[]};
}
type Target={is_group?:boolean;avatar_url?:string;file_name?:string};
export type NativeCopy={sourceTarget?:Target;targetTarget?:Target;branchName?:string};
export function rememberCopy(book:PromptBook|undefined,avatar:string,c:CampaignData,trial:boolean,event:NativeCopy){
  const from=event?.sourceTarget,to=event?.targetTarget;
  if(!avatar||!c.sessionId||!c.branchId||!c.chatId||from?.is_group||to?.is_group||
    from?.avatar_url!==avatar||to?.avatar_url!==avatar||
    !from.file_name||stem(from.file_name)!==stem(c.chatId)||!to.file_name||
    stem(to.file_name)===stem(c.chatId)||!stem(to.file_name)||
    (event.branchName&&stem(event.branchName)!==stem(to.file_name)))return book;
  return {...book,[copyKey(avatar,c,to.file_name)]:snapshot(book,avatar,c,trial)};
}
export function inheritCopy(book:PromptBook|undefined,avatar:string,c:CampaignData,target:string,branchId:string,
  trial:boolean,hasCreationEvent:boolean){
  if(!avatar||!c.sessionId||!c.branchId||!branchId||!target||!c.chatId||branchId===c.branchId)return book;
  const pending=copyKey(avatar,c,target);
  const child=scopeKeys(avatar,{sessionId:c.sessionId,branchId}).at(-1)!;
  // Never upgrade an existing sibling just because it has the same family or parent.
  if(book?.[child]||(!book?.[pending]&&hasCreationEvent))return book;
  const result={...book,[child]:book?.[pending]??snapshot(book,avatar,c,trial)};
  delete result[pending];
  return result;
}
export function savePage(book:PromptBook|undefined,key:string,layer:PromptLayer){
  if(!/^(global|(?:chat|card)-[0-9a-f]{64})$/.test(key))throw Error('设置范围已失效');
  if(layer.writing&&!validNote(layer.writing))throw Error('请检查正文写作规则，限 2000 字并禁用宏和内部标记。');
  for(const k of stages){
    const note=layer.rules?.[k]?.note;
    if(note!==undefined && !validNote(note))throw Error('请检查「'+promptStages[k]+'」补充规则，限 2000 字并禁用宏和内部标记。');
  }
  const page=book?.[key];
  const prior=[{at:Date.now(),layer:page?.current??{}},...(page?.prior||[])].slice(0,5);
  return {...book,[key]:{current:structuredClone(layer),prior}};
}
export function checkFormat(p:PromptPolicy,affinity=''){
  const safe=formatAliases(p,affinity);
  if(safe.scene!==p.scene.toLowerCase()||safe.status!==p.status.toLowerCase())
    return '别名应为不同的短标签名，不带尖括号或空格，不能占用默认字段、推理及关系标签。';
  const extra=parseExcludeTags(p.exclude,affinity,safe.scene,safe.status);
  if(extra.invalid.length)
    return '额外忽略标签含无效项（'+extra.invalid.slice(0,3).join('、')+'）：请填不带尖括号的短标签名，用逗号或空格分隔，不能占用默认字段或推理标签。';
  return '';
}
export function conflicts(p:PromptPolicy,sample:string,card:string){
  const warnings:string[]=[];
  const story=p.rules.story?.mode??p.mode;
  const repair=p.rules.repair?.mode??p.mode;
  const structured=/<(?:story_scene|status|selection|affinity|story_driver|player_status|UpdateVariable)\b/i.test(sample);
  if(structured&&(story==='legacy'||repair==='legacy'))warnings.push('最近回复含结构化标签。原版正文或返修要求仅输出叙事，可能丢失面板。');
  if(story!=='character'&&/只扮演|只能扮演|仅扮演|stay in character|never narrate/i.test(card))warnings.push('卡中可能限制扮演范围。建议试用角色视角。');
  if(story==='character'&&/主持人|game master|地下城主/i.test(card))warnings.push('角色卡可能要求主持世界。请核对角色视角是否合适。');
  if(/<UpdateVariable\b|<JSONPatch\b/i.test(sample))warnings.push('发现变量更新。当前不会自动合并外部变量与资产账本。');
  for(const k of stages)if((p.rules[k]?.mode??p.mode)==='legacy'&&(p.rules[k]?.note||p.local?.[k]))
    warnings.push(promptStages[k]+' 使用原版，本项补充暂停生效。');
  return warnings;
}
export function estimate(text:string){
  // Local estimate, not a provider tokenizer. No prompt is uploaded to count tokens.
  let plain=0,wide=0;
  for(const ch of text)if(ch.charCodeAt(0)<128)plain++;else wide++;
  return Math.ceil(plain/4+wide*0.85);
}
