import { promptStages,type PromptStage } from '../../core';
import { clean } from './monitor-model';

// One local, redacted request per stage. Never put message bodies in reports or settings.
const samples=new Map<PromptStage,{text:string;size:number;at:number}>();
export function forgetPrompts(){samples.clear();}
export function lastPrompt(key:PromptStage){return samples.get(key);}
export function observePrompt(key:string,messages:{role:string;content:unknown}[]){
  if(!Object.hasOwn(promptStages,key))return;
  try{
    const text=messages.map(m=>'['+m.role+']\n'+(typeof m.content==='string'?m.content:'[非文字内容]')).join('\n\n');
    const shown=text.length>240000?text.slice(0,120000)+'\n… 中间内容省略 …\n'+text.slice(-120000):text;
    samples.set(key as PromptStage,{text:clean(shown),size:text.length,at:Date.now()});
  }catch{/* a preview must never interrupt a turn */}
}
