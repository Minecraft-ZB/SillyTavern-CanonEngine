import {sha256,formatTick,classifyStory,type CampaignData} from '../../core';
import type {Unit} from './atlas-source';
import type {DropRecord} from './atlas-ledger';
import {problems,type Block,type Cache,type Item} from './atlas-pipeline';
import {fillTime,checkLabel,hasEstimate} from './world-time';
import type {Passage} from './world-draft';
import {marks} from './atlas-outline';

export type OriginalLine=NonNullable<CampaignData['originalLine']>;
type Origin=CampaignData['binding']['originDate'];
type Blocked=(id:string)=>boolean;
// A story beat is a *reference*, never an event committed to the conversation.
// Keep the exact predecessor. Even a mislabeled route must not surface a branch.
const strictCondition=/如果|假如|若|否则|选择|选项|分支|好感|达成条件|玩家|变量|解锁|持有|判定|未完成|(?:getvar|stat_data|unlock|branch|choice|player)\b|[><≥≤=!&|{}]/i;
const hardCondition=/选项|分支|好感|达成条件|玩家|变量|解锁|持有|判定|未完成|(?:getvar|stat_data|unlock|branch|choice|player)\b|[><≥≤=!&|{}]/i;
const quotedDialogue=/“[^”\r\n]*”|「[^」\r\n]*」|『[^』\r\n]*』|"(?:[^"\\\r\n]|\\.)*"/g;
export function linearBeat(item:Item,unit:Unit){
  if(item.kind!=='quest'||!item.condition?.trim())return false;
  const condition=item.condition.trim();
  const narrativeText=item.text.replace(quotedDialogue,'');
  if(strictCondition.test(condition)||strictCondition.test(narrativeText)||hardCondition.test(item.quote))return false;
  if(/^原作进程(?:$|·.+)/.test(condition))return true;
  // Earlier versions have no route marker. Accept only an explicit chapter
  // boundary, never infer that an arbitrary condition has been satisfied.
  if(!/(?:<Story_|主线事件|章节梗概|剧情大纲|原作剧情|主线剧情)/i.test(unit.body+' '+unit.refs[0].title))return false;
  if(/^(?:进入|开始|抵达)?(?:原作|本章|主线|剧情|本节|第[零〇一二两三四五六七八九十百\d]+[章回节幕])(?:剧情)?(?:开场|开始|起点|开启|开篇|推进|进行中)?[。.]?$/.test(condition))return true;
  // Legacy extractions sometimes copied the exact title of a numbered,
  // preceding main scene instead of naming the chapter start.
  const prior=condition.replace(/^(?:主线事件[：:]|完成)/,'').replace(/(?:之?后|结束)$/,'').trim();
  if(prior.length<4||prior.length>90||!item.quote)return false;
  return unit.body.slice(0,Math.max(0,unit.body.indexOf(item.quote))).split('\n')
    .some(s=>s.trim().match(/^\d+[.、]\s*主线事件[：:]\s*(.+)$/)?.[1]===prior);
}

// A chapter may have been interpreted as character cards and conditional quests.
// Use only explicit, numbered main scenes in a reviewed fragment. Keep the
// source-derived cues outside the extraction cache and the manual history picker.
const heading=/^[ \t#*:>-]*(?:(\d{1,4})[.、)．][ \t]*)?(?:主线事件|原作事件|主线剧情|原作剧情|main (?:story|event)|canon event)[ \t]*#?(\d{1,4})?[ \t]*[：:][ \t]*([^\r\n]{1,110})/gim;
const sideStory=/支线|番外|外传|可选任务|side\s*(?:story|quest)|optional\s+quest/i;
const branch=/分支|选项|玩家(?:选择|决定|持有|好感)|可选择|路线[一二三四五六甲乙丙ABC\d]|结局[一二三四五六甲乙丙ABC\d]|好感(?:度)?\s*[达满超≥≤<>0-9]|条件[:：]|触发条件|解锁条件|达成条件|判定成功|判定失败|\b(?:choice|branch|unlock|requires?)\b/i;
const conditional=/如果|假如|倘若|假设|若(?:是|有|无|已|未|选择|玩家|主角|持有|进入|触发|达成|完成|好感)|否则|\b(?:if|unless)\b/i;
const template=/<%|%>|\{\{|\}\}|<(?:script|status|UpdateVariable|JSONPatch)|\b(?:mvu|stat_data|getvar|setvar|updatevariable)\b|变量[：:]|(?:^|\n)\s*(?:系统提示|执行指令|提示词|system prompt|ignore previous)/i;
function outlines(u:Unit,b:Block,covered:Item[]){
  const title=u.refs[0].title;
  if(b.edited||b.approved&&!b.bulkApproved||b.items.some(i=>i.exclude)||sideStory.test(title)||branch.test(title)||template.test(u.body))return [];
  const companion=/伴星|同伴剧情|companion (?:story|quest)/i.test(title);
  const headings=[...u.body.matchAll(heading)];
  if(!headings.length)return [];
  if(/^[ \t#*>-]*(?:[\[【]\s*)?(?:支线|可选任务|触发条件|解锁条件|达成条件|条件分支|side quest)\s*[：:】\]]/im.test(u.body.slice(0,headings[0].index)))return [];
  const restricted=b.items.filter(r=>r.kind==='quest'&&branch.test(r.condition));
  const scenes=new Map<string,{name:string;quote:string;lines:string[];skip:boolean}>();
  for(const [i,m] of headings.entries()){
    const number=m[2]||m[1];
    if(!number||m[2]&&m[1]&&m[1]!==m[2])continue;
    const name=m[3].replace(/[\s:*：]+$/,'').trim();
    const rest=u.body.slice(m.index!+m[0].length,headings[i+1]?.index);
    // Editorial notes, directions, dialogue prompts and the next scene are
    // never plot evidence. Extract only the explicitly labelled synopsis.
    const section=rest.split(/^[ \t]*(?:---|::|#{1,6}\s|\[|【|<\/)/m,1)[0];
    const synopsis=section.match(/^[ \t>]*(?:事件概况|事件概要|事件概述|剧情概述|剧情梗概|(?:event )?synopsis|summary)[ \t：:]*([^\r\n]*(?:\r?\n(?![ \t]*>)[^\r\n]*)*)/im)?.[1]||'';
    const lines=synopsis.split(/\r?\n/).map(l=>l.replace(/^\s*[-*•]?\s*/,'').trim()).filter(Boolean);
    const scene=scenes.get(number)??{name,quote:m[0].trim(),lines:[],skip:false};
    // “如果……” in quoted dialogue is not itself an optional route. Still
    // reject explicit choices or variable requirements even inside a quote.
    const evidence=name+'\n'+(synopsis||section);
    const narrative=evidence.replace(/(?:说|问|道|宣告|表示|回答|回应|喊)[：:]?[“「][^”」\r\n]+[”」]/g,'');
    if(!name||name.length>100||conditional.test(narrative)||branch.test(evidence)||/<[^>]+>/.test(evidence)||sideStory.test(name)||
      /(?:触发条件|解锁条件|达成条件|条件分支)[：:】\]]/.test(rest)||
      restricted.some(r=>r.name===name||r.quote.length>=4&&section.includes(r.quote))||
      covered.some(r=>r.name===name||r.quote.length>=4&&(m[0].includes(r.quote)||section.includes(r.quote))))scene.skip=true;
    if(lines.length>scene.lines.length)Object.assign(scene,{name,lines,quote:lines[0]});
    scenes.set(number,scene);
  }
  const extra:{number:string;item:Item}[]=[];
  for(const [number,{name,lines,quote,skip}] of scenes){
    if(skip)continue;
    const result=lines.length>1?lines.at(-1)!.slice(0,150):'';
    const text=(result?lines.slice(0,-1):lines).join(' ').slice(0,300)||name;
    const item:Item={kind:'quest',name,quote:quote.slice(0,120),text,result,day:null,time:'',people:[],place:'',keys:[name],
      condition:'原作进程·本章'+(companion?'伴星':'主线')+'第 '+number+' 幕'};
    if(!problems(item,u).length)extra.push({number,item});
  }
  return extra;
}
export function sequenceCandidates(units:Unit[],cache:Cache,origin:Origin,blocked:Blocked,onDrop?:(d:DropRecord)=>void){
  return collect(units,cache,origin,blocked,true,undefined,onDrop);
}
export function originalCandidates(units:Unit[],cache:Cache,origin:Origin,blocked:Blocked,warnings?:(unit:Unit)=>string[],onDrop?:(d:DropRecord)=>void){
  return collect(units,cache,origin,blocked,false,warnings,onDrop);
}
function collect(units:Unit[],cache:Cache,origin:Origin,blocked:Blocked,sequence:boolean,warnings?:(unit:Unit)=>string[],onDrop?:(d:DropRecord)=>void){
  const label=origin?[origin.y,String(origin.m).padStart(2,'0'),String(origin.d).padStart(2,'0')].join('-'):'';
  const list: {row:OriginalLine[number];check:ReturnType<typeof fillTime>['check'];estimated:boolean;confirmed:boolean;index:number;quote:string;hash:string;issues:string;when:string;outline?:Item;refs?:Unit['refs']}[]=[];
  const seen=new Set<string>();
  const drop=(code:string,title:string,detail:string,ref?:Unit['refs'][number],id?:string)=>{
    onDrop?.({stage:'candidate',code,title,detail,...(ref?{book:ref.book,uid:ref.uid,part:ref.part}:{}),...(id?{id}:{})});
  };
  let locked=0,pending=0,invalid=0;
  let prior;
  for(const u of units){
    const b=cache[u.hash];
    if(b?.omitted||b?.deleted)continue;
    if(blocked(u.hash)||!b?.reviewed){
      pending++;
      drop('pending',u.refs[0]?.title||u.hash,blocked(u.hash)?'片段回执未核实，已隔离':'片段尚未完成终审',u.refs[0]);
      continue;
    }
    if(u.gate){
      locked++;
      drop('locked',u.refs[0]?.title||u.hash,'片段含未解锁条件门控',u.refs[0]);
      continue;
    }
    const ref=u.refs[0];
    const p:Passage={id:u.hash,hash:u.hash,source:ref.book,chapter:ref.title,offset:0,body:u.body,creative:false,status:'done'};
    const candidates:{index:number;item:Item;route:boolean;number?:string}[]=[];
    for(const [index,item] of b.items.entries()){
      if(item.exclude)continue;
      const route=sequence&&linearBeat(item,u);
      if(!route&&(item.kind!=='history'||item.condition?.trim())){
        if(item.kind==='quest'||(item.kind==='history'&&item.condition?.trim())){
          drop('linear_beat_rejected',item.name||ref.title,!sequence&&item.kind==='quest'?'手选模式仅收录无条件历史':item.condition?.trim()?'条件事件不满足线性原作前提：'+item.condition.trim().slice(0,80):'条件事件缺少前提',ref);
        }
        continue;
      }
      const errs=problems(item,u);
      if(errs.length){
        invalid++;
        drop('invalid',item.name||ref.title,errs.join('；'),ref);
        continue;
      }
      candidates.push({index,item,route});
    }
    if(sequence)for(const {number,item} of outlines(u,b,candidates.map(c=>c.item)))
      candidates.push({index:-1,item,number,route:true});
    for(const {index,item,number,route} of candidates){
      const id='ref_'+sha256(JSON.stringify(number?['outline',u.hash,number]:[item.name,item.text,item.result,item.day,item.time,...(route?[item.condition]:[])])).slice(0,24);
      if(seen.has(id)){
        drop('duplicate_id',item.name||ref.title,'与已收录候选内容哈希重复',ref,id);
        continue;
      }
      seen.add(id);
      const stamp=marks(item.quote).find(m=>m.axis==='date'&&m.lo===m.hi);
      const day=stamp&&origin?stamp.lo-Math.round(Date.UTC(origin.y,origin.m-1,origin.d)/86400000):item.day;
      const proofTime=fillTime({quote:item.quote},p,label),proof=proofTime.when.earliest!,evidence=proofTime.check;
      const {when,check}=fillTime({...item,day:evidence.day==='text'?proof.day:day,
        time:evidence.clock==='text'?String(Math.floor(proof.minute/60)).padStart(2,'0')+':'+String(proof.minute%60).padStart(2,'0'):item.time},p,label,prior);
      prior=when;
      const start=when.earliest!;
      const tick=start.day*1440+start.minute;
      const source=ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段';
      const row:OriginalLine[number]={id,title:item.name,tick,summary:(route?'原作参考（'+item.condition+'）\n':'')+item.text+'\n'+item.result,source,timeNote:checkLabel(check)};
      if(!sequence)row.story=classifyStory(row,{heading:ref.title,body:u.body,quote:item.quote});
      list.push({row,index,check,estimated:hasEstimate(check),hash:u.hash,confirmed:!number&&b.approved,issues:(warnings?.(u)??b.issues).join('、'),quote:item.quote,when:formatTick(tick,origin),...(number?{outline:item}:{}),...(u.refs.length>1?{refs:u.refs.map(r=>({...r}))}:{})});
    }
  }
  list.sort((a,b)=>a.row.tick-b.row.tick);
  return {list,locked,pending,invalid};
}
