import type { OriginalEvent, OriginalOrder, Interpretation } from './types';
import { sha256 } from '../domain/util';
import { fromTick } from '../domain/time';
import { classifyStory, drivesStory } from './story-class';

// Dates and order have different authority. In particular "原文时距推定"
// is an interval, and editing a title alone also sets row.edited.
export function fixedDate(row:OriginalEvent){
  return /^日期\s*·\s*(?:原文|手动修改)(?:\s|$)/.test(row.timeNote);
}
function clockOnly(row:OriginalEvent){
  if(!/时刻\s*·\s*(?:原文|手动修改)(?:\s|$)/.test(row.timeNote))return '';
  const {minute}=fromTick(row.tick);
  return [Math.floor(minute/60),minute%60].map(n=>String(n).padStart(2,'0')).join(':');
}

export function makeOrder(rows:OriginalEvent[],preferred?:string[],allowSide=false):OriginalOrder|null {
  const floating=rows.filter(r=>!fixedDate(r)&&(!r.story||r.story.kind==='main'||(allowSide&&r.story.kind==='side')));
  const eligible=new Set(floating.map(r=>r.id));
  // Old saves don't have the book's chapter metadata. Prefer explicit
  // route markers and an aligned opening over unrelated historical facts.
  const marked=floating.filter(r=>/^原作参考（原作进程/.test(r.summary));
  const aligned=marked.filter(r=>/开场对齐推定/.test(r.timeNote));
  const fallback=(aligned.length?aligned:marked.length?marked:floating)
    .filter(r=>!/原文时距推定|保留旧事时间/.test(r.timeNote+' '+(r.editNote||''))&&
      !['side','past','fiction','rule'].includes(classifyStory(r).kind));
  const ids=Array.from(new Set(preferred??fallback.map(r=>r.id))).filter(id=>eligible.has(id));
  return ids.length?{version:1,ids,startId:ids[0]}:null;
}

/** Collapse duplicate extractions, not merely events with the same title.
 * The unused reference stays in the authoring data and can be selected again. */
export function compactScenes(rows:OriginalEvent[],ids:string[]){
  const byId=new Map(rows.map(row=>[row.id,row]));
  const seen=new Set<string>();
  return ids.filter(id=>{
    const row=byId.get(id);
    if(!row?.source)return true;
    const start=row.summary.replace(/^原作参考（[^\n]*\n/,'').replace(/\s+/g,'').slice(0,24);
    const key=JSON.stringify([row.source,row.title,start]);
    if(start.length<18)return true;
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
}

export function validateOrder(rows:OriginalEvent[],order:OriginalOrder){
  const selected=Array.isArray(order.ids)&&makeOrder(rows,order.ids,true);
  if(order.version!==1||!selected||selected.ids.length!==order.ids.length||!selected.ids.includes(order.startId)
    ||new Set(rows.map(r=>r.id)).size!==rows.length)
    throw Error('顺位包含重复、缺失或日期固定的事件。请重新预览并选择起点。');
}

export function stepKey(row:OriginalEvent,order:OriginalOrder){
  // A title/plot edit invalidates old evidence. Re-timing alone does not.
  return 'order:'+sha256(JSON.stringify([order.restart||'',row.id,row.title,row.summary])).slice(0,24);
}

type Applied={interp:Pick<Interpretation,'role'|'flashback'|'records'>};
export interface OrderProgress {
  done:Set<string>;
  next:OriginalEvent|undefined;
  at:number;
  start:number;
  skipped?:Set<string>;
  window?:OriginalEvent[];
}
export function orderProgress(rows:OriginalEvent[],order:OriginalOrder,applied:Applied[],lookahead=0){
  const byId=new Map(rows.map(r=>[r.id,r]));
  const start=order.ids.indexOf(order.startId);
  if(start<0)return {done:new Set<string>(),next:undefined as OriginalEvent|undefined,at:-1,start:-1,skipped:new Set<string>(),window:[] as OriginalEvent[]};
  const span=1+Math.max(0,Math.floor(lookahead||0));
  let at=start;
  const done=new Set<string>();
  const manualSkipped=new Set<string>();
  const activeIds=new Set(order.ids.slice(start));
  for(const id of order.manualDone||[])if(activeIds.has(id))done.add(id);
  for(const id of order.manualSkipped||[])if(activeIds.has(id)&&!done.has(id))manualSkipped.add(id);
  const passed=(id:string)=>done.has(id)||manualSkipped.has(id);
  while(at<order.ids.length&&passed(order.ids[at]))at++;
  const keys=new Map<string,string>();
  const keyOf=(row:OriginalEvent)=>{
    let k=keys.get(row.id);
    if(!k){k=stepKey(row,order);keys.set(row.id,k);}
    return k;
  };
  const collect=(from:number)=>{
    const list:{idx:number;row:OriginalEvent;key:string}[]=[];
    for(let i=from;i<order.ids.length&&list.length<span;i++){
      const id=order.ids[i];
      if(passed(id))continue;
      const row=byId.get(id);
      if(!row){
        if(span===1)break;
        continue;
      }
      list.push({idx:i,row,key:keyOf(row)});
    }
    return list;
  };
  // Read only the selected transcript prefix. No clock/timestamp, global
  // cursor, archived variant, or background adjudication can move it.
  let win=collect(at);
  for(const {interp} of applied){
    if(!win.length)break;
    if(interp.role!=='gm'||interp.flashback)continue;
    const direct=interp.records.filter(r=>r.evidenceKind==='direct'&&!r.triggerCommitId&&r.orderStepIds?.length
      &&r.occurrences?.some(o=>!o.undated&&!o.inProgressOf&&(o.origin==='gm'||o.origin==='player')));
    if(!direct.length)continue;
    let hit=false;
    for(const entry of win){
      if(direct.some(r=>r.orderStepIds!.includes(entry.key))){
        done.add(entry.row.id);
        hit=true;
      }
    }
    if(!hit)continue;
    while(at<order.ids.length&&passed(order.ids[at]))at++;
    win=collect(at);
  }
  const next=at>=0?byId.get(order.ids[at]):undefined;
  let maxDone=-1;
  for(let i=order.ids.length-1;i>=start;i--){
    if(done.has(order.ids[i])){maxDone=i;break;}
  }
  const skipped=new Set<string>(manualSkipped);
  for(let i=at;i<maxDone;i++){
    if(!done.has(order.ids[i]))skipped.add(order.ids[i]);
  }
  return {done,next,at,start,skipped,window:win.map(entry=>entry.row)};
}

export interface OrderStep { step_id:string; action:string; actors:string[] }
export interface BlockedStep { id:string; reason:string }
export interface Cue {note:string;step?:OrderStep;steps?:OrderStep[];blocked?:BlockedStep[];reason:string}
export interface OrderScene {
  tick:number;
  player:string;
  recent:string;
  names:string[];
  justAdvanced?:boolean;
  lookahead?:number;
  checkBlocked?:(row:OriginalEvent)=>{blocked:boolean;reason?:string;deadParticipants?:string[]};
}
const STOP_ZH_2=[
  '我们','你们','他们','她们','它们','这个','那个','这些','那些','这座','那座','这把','那把',
  '这儿','那儿','继续','一起','准备','已经','一个','这里','那边','那里','这边','没有','什么',
  '时候','因为','所以','可以','但是','可是','不过','而且','虽然','如果','于是','因此','然后',
  '接着','随后','之后','之前','以后','以前','自己','现在','如今','此时','当时','今天','明天',
  '昨天','突然','忽然','直接','开始','结束','完成','进行','发生','出现','成为','变成','觉得',
  '认为','以为','知道','明白','看到','看见','听到','听见','发现','遇到','找到','看看','说道',
  '问道','回应','回答','告诉','询问','确认','检查','说话','一下','一些','一点','一样','一直',
  '就是','不是','都是','也是','只是','还是','是在','也在','都在','还在','只在','就在','也有',
  '都有','还有','只有','就有','或者','应该','能够','可能','必须','需要','其实','非常','十分',
  '怎么','怎样','这样','那样','进去','出去','出来','回来','回去','过去','过来','起来','下来',
  '正在','即将','决定','前往','来到','回到','离开','进入','转身','点头','摇头','看向','走去',
  '走来','地方','事情','问题','时间','东西','样子','办法','剧情','故事','参考','原作','进程',
  '本章','场景','事件',
];
const STOP_ZH_SPLIT_RE=new RegExp('(?:'+STOP_ZH_2.join('|')+')|[的了着得地吗呢吧啊嘛呀哦嗯我你他她它]','gu');
function sharesTopic(text:string,story:string){
  // A distinctive Chinese phrase or word; split on routine stop-words, pronouns
  // and particles first so adjacent stop-words never form false cross-word n-grams.
  // Named scene participants are matched separately.
  const norm=text.normalize('NFKC').toLowerCase().replace(STOP_ZH_SPLIT_RE,' ');
  const terms=norm.match(/[\p{Script=Han}]{2,}|[\p{L}\p{N}]{4,}/gu)||[];
  return terms.some(word=>{
    if(!/[\p{Script=Han}]/u.test(word))return story.includes(word);
    for(let i=0;i+3<=word.length;i++){
      if(story.includes(word.slice(i,i+3)))return true;
    }
    for(let i=0;i+2<=word.length;i++){
      if(story.includes(word.slice(i,i+2)))return true;
    }
    return false;
  });
}

function formatSummary(r:OriginalEvent){
  const trigger=r.trigger?.trim();
  const beats=r.beats?.map(s=>s.trim()).filter(Boolean)||[];
  const stateChanges=r.stateChanges?.map(s=>s.trim()).filter(Boolean)||[];
  const locations=r.locations?.map(s=>s.trim()).filter(Boolean)||[];
  if(!trigger&&!beats.length&&!stateChanges.length&&!locations.length)return r.summary.slice(0,1200);
  const head=trigger?['触发：'+trigger]:[];
  const tail=[
    ...(beats.length?['关键节点：'+beats.join('；')]:[]),
    ...(stateChanges.length?['状态变化：'+stateChanges.join('；')]:[]),
    ...(locations.length?['地点：'+locations.join('、')]:[]),
  ];
  const body=r.summary.trim();
  const full=[...head,...(body?[body]:[]),...tail].join('\n');
  if(full.length<=1200)return full;
  const metaLen=[...head,...tail].join('\n').length+(body&&head.length+tail.length?2:0);
  const bodyBudget=Math.max(300,1200-Math.min(metaLen,700));
  return [...head,...(body?[body.slice(0,bodyBudget)]:[]),...tail].join('\n').slice(0,1200);
}

function resolveActors(r:OriginalEvent,names:string[]){
  const participants=(r as OriginalEvent&{participants?:string[]}).participants;
  const explicit=[...(r.actors||[]),...(participants||[])].map(s=>s.trim()).filter(Boolean);
  if(explicit.length)return Array.from(new Set(explicit));
  const hay=(r.title+' '+r.summary).normalize('NFKC').toLowerCase();
  return Array.from(new Set(
    names.map(s=>s.trim()).filter(n=>n.length>1&&hay.includes(n.normalize('NFKC').toLowerCase()))
  ));
}

const DEFER_RE=/(?:先不|暂不|不再|不想|改天|另找时间|推迟|延后|暂缓|绕道|改道|暂时离开|先去别处|先回|先睡|先休息|先吃|先逛|稍后再|later instead|put (?:it|this) off|take a detour)/i;
const CONTINUE_RE=/^(?:继续|接着|然后呢|出发|前进|走吧|跟上|continue|go on|next)?[。!?！？…\s]*$/i;

export function orderCue(rows:OriginalEvent[],order:OriginalOrder,progress:OrderProgress,scene:OrderScene):Cue{
  const la=Math.max(0,Math.floor(scene.lookahead||0));
  const span=1+la;
  const byId=new Map(rows.map(x=>[x.id,x]));
  const idxOf=new Map(order.ids.map((id,i)=>[id,i]));
  const manualSkipped=new Set(order.manualSkipped||[]);
  let maxDone=-1;
  if(progress.skipped?.size){
    for(let i=order.ids.length-1;i>=Math.max(0,progress.start);i--){
      if(progress.done.has(order.ids[i])){maxDone=i;break;}
    }
  }
  // Distinguish manual skips (never re-offered) from out-of-order bypassed beats before maxDone
  // (which stay eligible in the lookahead window unless manually skipped).
  const skippedOut=(id:string,idx:number)=>progress.done.has(id)||manualSkipped.has(id)
    ||(!!progress.skipped?.has(id)&&!(idx>=progress.at&&idx<maxDone));
  let candidates:{row:OriginalEvent;idx:number}[]=[];
  if(la>0){
    if(progress.window&&(progress.window.length>=span||progress.at<0)){
      candidates=progress.window
        .filter(x=>!skippedOut(x.id,idxOf.get(x.id)??progress.at))
        .slice(0,span)
        .map(row=>({row,idx:idxOf.get(row.id)??progress.at}));
    }else if(progress.at>=0){
      for(let i=progress.at;i<order.ids.length&&candidates.length<span;i++){
        const id=order.ids[i];
        if(skippedOut(id,i))continue;
        const row=byId.get(id);
        if(row)candidates.push({row,idx:i});
      }
    }
  }else if(progress.next&&!skippedOut(progress.next.id,progress.at)){
    candidates=[{row:progress.next,idx:progress.at}];
  }
  if(!candidates.length)return {note:'',reason:'本段顺位已走完'};
  const hold=(reason:string,idx=progress.at,blocked?:BlockedStep[]):Cue=>({
    note:'',reason:'顺位 '+(idx+1)+' · '+reason,...(blocked?.length?{blocked}:{}),
  });
  const blocked:BlockedStep[]=[];
  const available:{row:OriginalEvent;idx:number}[]=[];
  for(const cand of candidates){
    const r=cand.row;
    if(!drivesStory(r)&&r.story?.kind!=='side'){
      if(la===0)return hold('此条仅作资料，请核对原作顺位。');
      blocked.push({id:r.id,reason:'此条仅作资料，请核对原作顺位。'});
      continue;
    }
    const parent=r.causeId&&rows.find(x=>x.id===r.causeId&&drivesStory(x));
    if(parent&&fixedDate(parent)&&parent.tick>scene.tick){
      if(la===0)return hold('等待有明确日期的前因');
      blocked.push({id:r.id,reason:'等待有明确日期的前因'});
      continue;
    }
    const chk=scene.checkBlocked?.(r);
    if(chk?.blocked){
      blocked.push({id:r.id,reason:chk.reason||'前因或人物状态阻断'});
      continue;
    }
    available.push(cand);
  }
  if(!available.length){
    return hold('顺位前瞻内幕次均被前因或人物状态阻断：'+blocked.map(b=>b.reason).join('；'),progress.at,blocked);
  }
  if(DEFER_RE.test(scene.player))return hold('本轮另有安排，保留进度',available[0].idx,blocked);
  const recentText=scene.player+' '+scene.recent;
  const isContinue=CONTINUE_RE.test(scene.player.trim());
  const matched=available.filter(cand=>{
    const r=cand.row;
    const cleanSummary=r.summary.replace(/^原作参考（[^\n]*\n/,'');
    const story=(r.title+' '+cleanSummary).normalize('NFKC').toLowerCase();
    const carry=cand.idx===progress.at&&!!scene.justAdvanced&&r.causeId===order.ids[progress.at-1]&&isContinue;
    return carry
      ||scene.names.some(n=>n.length>1&&story.includes(n.normalize('NFKC').toLowerCase()))
      ||sharesTopic(recentText,story);
  });
  if(!matched.length)return hold('未遇到相关人物、地点或线索',available[0].idx,blocked);
  const build=(r:OriginalEvent)=>{
    const time=clockOnly(r);
    const content=[r.title.slice(0,100),formatSummary(r),...(time?['场景时刻 '+time+'，日期随剧情']:[])];
    const step:OrderStep={step_id:stepKey(r,order),action:JSON.stringify(content),actors:resolveActors(r,scene.names)};
    return {content,step};
  };
  const primary=matched[0];
  const {content,step}=build(primary.row);
  return {
    reason:'顺位 '+(primary.idx+1)+' · 已送入正文参考，等待实际发生',
    note:'\n原作下一幕（背景资料，未发生）。仅在前提已成立、人物地点和玩家当前行动合适时自然引出。玩家有别的安排就等待，不追赶日历、不擅自跳时、代替玩家决定或提前写出结果。尊重本局的变化和人物知情范围，不透露后续。\n'+JSON.stringify(content)+'\n',
    step,
    ...(la>0?{steps:matched.slice(0,span).map(c=>build(c.row).step)}:{}),
    ...(blocked.length?{blocked}:{}),
  };
}
