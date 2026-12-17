import {formatTick,sha256} from '../../core';
import {problems,type Cache,type Item} from './atlas-pipeline';
import type {LineBook,LineEntry} from './atlas-sequence';
import type {OriginalLine} from './atlas-original';
import {checkLabel,fillTime,hasEstimate} from './world-time';
import type {Unit} from './atlas-source';
import type {DropRecord} from './atlas-ledger';
import {chronology} from './atlas-chronology';

// Final projection only. A spoken hypothesis may contain “如果” without
// making the surrounding canonical scene an optional player action. Require
// independent agreement from the chapter index, scene header and reviewed
// linear route. Never use this path to reinterpret an unlock condition.
const marker=/<%|%>|\{\{|\}\}|<(?:script|status|UpdateVariable|JSONPatch)|\b(?:mvu|stat_data|getvar|setvar|updatevariable)\b/i;
const option=/分支|支线|番外|外传|选项|可选(?:择|任务)|玩家|好感|达成条件|触发条件|解锁|持有|判定|未完成|变量|选择(?:路线|[AB甲乙一二\d])|路线[一二三四五六甲乙丙ABC\d]|结局[一二三四五六甲乙丙ABC\d]|\b(?:unlock|require[sd]?|branch|choice|player|side\s*(?:story|quest))\b/i;
const conditional=/如果|假如|倘若|否则|若|选择|[><≥≤=!&|{}]|\b(?:if|unless)\b/i;
const startsBranch=/^[ \t>*-]*(?:如果|假如|若|倘若|否则|选择|当.*(?:达成|选择|满足|获得)|(?:if|unless)\b)/im;
const quotedSpeech=/“[^”\r\n]*”|「[^」\r\n]*」|『[^』\r\n]*』|"(?:[^"\\\r\n]|\\.)*"/g;
function sections(u:Unit){
  const index=new Map<string,string>();
  for(const m of u.body.matchAll(/^[ \t]*(\d{1,4})[.、)．][ \t]*(?:主线事件|原作剧情|主线剧情|原作事件)\d*[：:][ \t]*([^\r\n]{1,100})$/gm))
    index.set(m[1],m[2].trim());
  const heads=[...u.body.matchAll(/^[ \t#*:>-]*(?:主线事件|原作剧情|主线剧情|原作事件|事件)[ \t]*(\d{1,4})[ \t]*[：:][ \t]*([^\r\n]{1,110})$/gm)];
  const raw=heads.map((m,i)=>{
    const title=m[2].replace(/[\s:*：]+$/,'').trim();
    const section=u.body.slice(m.index,heads[i+1]?.index);
    return {section,title,number:m[1]};
  });
  const unindexed=index.size===0&&raw.length>=2&&new Set(raw.map(s=>s.number)).size===raw.length;
  return raw.map(s=>({...s,listed:unindexed||index.get(s.number)===s.title,unindexed}));
}
function evidence(item:Item,section:string){
  if(item.exclude||item.kind!=='quest'||!/^原作进程·\S/.test(item.condition)||conditional.test(item.condition)||
    !item.result||item.quote.length<4||!section.includes(item.quote))return false;
  const narrative=section.split(/^[ \t>]*(?:区块目标|执行引导|引导内容|必然触发台词)/m,1)[0];
  if(!/事件概况|事件概述|剧情梗概|事件概要/.test(narrative))return false;
  const text=[item.name,item.condition,item.text,item.result,item.quote,narrative].join('\n');
  const prose=text.replace(quotedSpeech,''),sectionProse=section.replace(quotedSpeech,'');
  return !option.test(text)&&!marker.test(text)&&!startsBranch.test(prose)&&
    !/^[ \t>*-]*(?:条件|前置条件|分支|选项|触发条件|解锁条件)[：:】\]]|(?:如果|若|当)[^。！？\n]{0,30}(?:选择|同意|拒绝|达成|满足|携带|完成|成功|失败|则)/m.test(sectionProse);
}
function near(before?:number,after?:number){
  if(before==null)return after==null?480:after-1;
  if(after==null||after<before)return before+1;
  return before+Math.min(1,after-before);
}

/** Do not alter the staged model inputs, cache fingerprints, or the ordering
 * of existing entries. Recovery supplies no invented causal links. */
export function recoverScenes(book:LineBook,cache:Cache,entries:LineEntry[],omissions:string[]=[],old:OriginalLine=[],onDrop?:(d:DropRecord)=>void):LineEntry[]{
  const out=entries.slice(),prior=new Map(old.map(e=>[e.id,e]));
  const ids=new Set([...omissions,...entries.map(e=>e.row.id)]);
  const threadTick=new Map<string,number>();
  const meta=new Map(book.list.map((c,i)=>[c.row.id,book.timing[i]]));
  for(const e of entries){
    if(e.omit)continue;
    const t=meta.get(e.row.id);
    if(t?.thread&&!t.overview)threadTick.set(t.thread,Math.max(e.row.tick,threadTick.get(t.thread)??-Infinity));
  }
  const drop=(code:string,title:string,detail:string,ref:Unit['refs'][number])=>{
    onDrop?.({stage:'order',code,title,detail,book:ref.book,uid:ref.uid,part:ref.part});
  };
  for(const u of book.safe){
    const b=cache[u.hash],ref=u.refs[0];
    if(u.gate||!b?.reviewed||b.omitted||b.deleted||b.edited||b.approved&&!b.bulkApproved||
      b.items.some(i=>i.exclude)||option.test(ref.title)||marker.test(u.body))continue;
    const scenes=sections(u);
    if(!scenes.length)continue;
    const own=entries.filter(e=>e.cue.hash===u.hash);
    const matches=scenes.map(s=>own.filter(e=>e.cue.row.title===s.title||e.row.title===s.title||
      e.cue.quote.length>=3&&s.section.includes(e.cue.quote)));
    const source=ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段';
    const recoverable=new Map<number,{item:Item;id:string}>();
    for(const [i,{number,title,section,listed}] of scenes.entries()){
      if(matches[i].length||conditional.test(title))continue;
      if(!listed){drop('recovery_unlisted',title,'标题未出现在目录且不满足无目录编号条件',ref);continue;}
      if(scenes.some((s,j)=>j!==i&&s.number===number)){drop('recovery_duplicate_number',title,'场景编号 '+number+' 重复',ref);continue;}
      const found=b.items.filter(r=>r.name===title&&evidence(r,section)&&!problems(r,u).length);
      if(found.length!==1){drop('recovery_no_unique_item',title,'未找到唯一且通过校验的已审条目',ref);continue;}
      const item=found[0];
      const id='ref_'+sha256(JSON.stringify([title,item.text,item.result,item.day,item.time,item.condition])).slice(0,24);
      const outlineId='ref_'+sha256(JSON.stringify(['outline',u.hash,number])).slice(0,24);
      if(ids.has(id)||ids.has(outlineId)||prior.has(outlineId)||old.some(e=>e.source===source&&e.id!==id&&e.title===title))continue;
      recoverable.set(i,{item,id});
    }
    let wholeBase:number|undefined;
    if(recoverable.size>=2){
      const firstItem=recoverable.values().next().value!.item;
      const thread=chronology(u,firstItem,book.origin).thread;
      const prevTick=thread?threadTick.get(thread):undefined;
      wholeBase=prevTick!=null?prevTick+1:480;
    }
    for(const [i,{number,title,unindexed}] of scenes.entries()){
      const rec=recoverable.get(i);
      if(!rec)continue;
      const {item,id}=rec;
      const previous=matches.slice(0,i).flat().reverse().filter(e=>!e.omit);
      const next=matches.slice(i+1).flat().filter(e=>!e.omit);
      let guess:number;
      if(!previous.length&&!next.length){
        if(wholeBase==null){drop('recovery_no_anchor',title,'整章无已入线幕次且可恢复场景不足 2 幕',ref);continue;}
        const rank=Number(number);
        guess=wholeBase+(Number.isFinite(rank)&&rank>0?rank-1:i);
      }else{
        guess=near(previous[0]?.row.tick,next[0]?.row.tick);
      }
      const p={id:u.hash,hash:u.hash,source:ref.book,chapter:ref.title,offset:0,body:u.body,creative:false,status:'done' as const};
      const label=book.origin?formatTick(0,book.origin).split(' ')[0]:'';
      const {when,check}=fillTime({quote:item.quote},p,label);
      const day=check.day==='text'?when.earliest!.day:Math.floor(guess/1440);
      const tick=day*1440+(check.clock==='text'?when.earliest!.minute:(guess%1440+1440)%1440);
      const saved=prior.get(id);
      const defaultReason=unindexed?'无目录但标题编号完整，与已审引文相符。按章节顺序补排，未推定前因。':
        '原文章节目录、主线标题和已审引文相符。按相邻场次补排，未推定前因。';
      const reason=saved?.edited?saved.editNote||'手动修订':defaultReason;
      const row={id,title,source,tick,timeNote:checkLabel(check),editNote:reason,
        summary:'原作参考（'+item.condition+'）\n'+item.text+'\n'+item.result};
      const cue={row,hash:u.hash,index:b.items.indexOf(item),quote:item.quote,issues:b.issues.join('、'),
        confirmed:b.approved,estimated:hasEstimate(check),check,when:formatTick(tick,book.origin)};
      const entry:LineEntry={row:saved?.edited?{...saved}:{...row},cue,state:saved?.edited?'edited':cue.estimated?'fallback':'source',omit:false,reason};
      out.push(entry);ids.add(id);matches[i].push(entry);
    }
  }
  return out;
}
