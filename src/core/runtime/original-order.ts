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

export function makeOrder(rows:OriginalEvent[],preferred?:string[]):OriginalOrder|null {
  const floating=rows.filter(r=>!fixedDate(r)&&(!r.story||r.story.kind==='main'));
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
  const selected=Array.isArray(order.ids)&&makeOrder(rows,order.ids);
  if(order.version!==1||!selected||selected.ids.length!==order.ids.length||!selected.ids.includes(order.startId)
    ||new Set(rows.map(r=>r.id)).size!==rows.length)
    throw Error('顺位包含重复、缺失或日期固定的事件。请重新预览并选择起点。');
}

export function stepKey(row:OriginalEvent,order:OriginalOrder){
  // A title/plot edit invalidates old evidence. Re-timing alone does not.
  return 'order:'+sha256(JSON.stringify([order.restart||'',row.id,row.title,row.summary])).slice(0,24);
}

type Applied={interp:Pick<Interpretation,'role'|'flashback'|'records'>};
export function orderProgress(rows:OriginalEvent[],order:OriginalOrder,applied:Applied[]){
  const byId=new Map(rows.map(r=>[r.id,r]));
  const start=order.ids.indexOf(order.startId);
  let at=start;
  let next=start<0?undefined:byId.get(order.ids[at]);
  const done=new Set<string>();
  let key=next&&stepKey(next,order);
  // Read only the selected transcript prefix. No clock/timestamp, global
  // cursor, archived variant, or background adjudication can move it.
  for(const {interp} of applied){
    if(!next||!key)break;
    if(interp.role!=='gm'||interp.flashback)continue;
    if(!interp.records.some(r=>r.evidenceKind==='direct'&&!r.triggerCommitId&&r.orderStepIds?.includes(key!)
      &&r.occurrences?.some(o=>!o.undated&&!o.inProgressOf&&(o.origin==='gm'||o.origin==='player'))))continue;
    done.add(next.id);
    next=byId.get(order.ids[++at]);
    key=next&&stepKey(next,order);
  }
  return {done,next,at,start};
}

export interface OrderStep { step_id:string; action:string; actors:string[] }
export interface Cue {note:string;step?:OrderStep;reason:string}
function sharesTopic(text:string,story:string){
  // A distinctive Chinese phrase or word; exclude routine pronouns, verbs
  // and campaign metadata. Named scene participants are matched separately.
  const terms=text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]{3,}|[\p{L}\p{N}]{4,}/gu)||[];
  return terms.some(word=>{
    if(!/[\p{Script=Han}]/u.test(word))return story.includes(word);
    for(let i=0;i+3<=word.length;i++){
      const part=word.slice(i,i+3);
      if(!/然后|我们|自己|他们|这个|那个|继续|一起|准备|已经|一个|这里|那边|没有|什么/.test(part)&&story.includes(part))return true;
    }
    return false;
  });
}

export function orderCue(rows:OriginalEvent[],order:OriginalOrder,progress:ReturnType<typeof orderProgress>,
  scene:{tick:number;player:string;recent:string;names:string[];justAdvanced?:boolean}):Cue{
  const r=progress.next;
  if(!r)return {note:'',reason:'本段顺位已走完'};
  const hold=(reason:string)=>({note:'',reason:'顺位 '+(progress.at+1)+' · '+reason});
  if(!drivesStory(r))return hold('此条仅作资料，请核对原作顺位。');
  const parent=r.causeId&&rows.find(x=>x.id===r.causeId&&drivesStory(x));
  if(parent&&fixedDate(parent)&&parent.tick>scene.tick)return hold('等待有明确日期的前因');
  if(/(?:先不|暂不|不再|不想|改天|另找时间|推迟|延后|暂缓|绕道|改道|暂时离开|先去别处|先回|先睡|先休息|先吃|先逛|稍后再|later instead|put (?:it|this) off|take a detour)/i.test(scene.player))
    return hold('本轮另有安排，保留进度');
  const story=(r.title+' '+r.summary).normalize('NFKC').toLowerCase();
  const carry=scene.justAdvanced&&r.causeId===order.ids[progress.at-1]&&
    /^(?:继续|接着|然后呢|出发|前进|走吧|跟上|continue|go on|next)?[。!?！？…\s]*$/i.test(scene.player.trim());
  if(!carry&&!scene.names.some(n=>n.length>1&&story.includes(n.normalize('NFKC').toLowerCase()))&&
      !sharesTopic(scene.player+' '+scene.recent,story))
    return hold('未遇到相关人物、地点或线索');
  const time=clockOnly(r);
  const content=[r.title.slice(0,100),r.summary.slice(0,460),...(time?['场景时刻 '+time+'，日期随剧情']:[])];
  return {reason:'顺位 '+(progress.at+1)+' · 已送入正文参考，等待实际发生',
    note:'\n原作下一幕（背景资料，未发生）。仅在前提已成立、人物地点和玩家当前行动合适时自然引出。玩家有别的安排就等待，不追赶日历、不擅自跳时、代替玩家决定或提前写出结果。尊重本局的变化和人物知情范围，不透露后续。\n'+JSON.stringify(content)+'\n',
    step:{step_id:stepKey(r,order),action:JSON.stringify(content),actors:[]}};
}
