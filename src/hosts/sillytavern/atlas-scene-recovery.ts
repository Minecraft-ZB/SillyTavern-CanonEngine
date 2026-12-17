import {formatTick,sha256} from '../../core';
import {problems,type Cache,type Item} from './atlas-pipeline';
import type {LineBook,LineEntry} from './atlas-sequence';
import type {OriginalLine} from './atlas-original';
import {checkLabel,fillTime,hasEstimate} from './world-time';
import type {Unit} from './atlas-source';

// Final projection only. A spoken hypothesis may contain “如果” without
// making the surrounding canonical scene an optional player action. Require
// independent agreement from the chapter index, scene header and reviewed
// linear route. Never use this path to reinterpret an unlock condition.
const marker=/<%|%>|\{\{|\}\}|<(?:script|status|UpdateVariable|JSONPatch)|\b(?:mvu|stat_data|getvar|setvar|updatevariable)\b/i;
const option=/分支|支线|番外|外传|选项|可选(?:择|任务)|玩家|好感|达成条件|触发条件|解锁|持有|判定|未完成|变量|选择(?:路线|[AB甲乙一二\d])|路线[一二三四五六甲乙丙ABC\d]|结局[一二三四五六甲乙丙ABC\d]|\b(?:unlock|require[sd]?|branch|choice|player|side\s*(?:story|quest))\b/i;
const conditional=/如果|假如|倘若|否则|若|选择|[><≥≤=!&|{}]|\b(?:if|unless)\b/i;
const startsBranch=/^[ \t>*-]*(?:如果|假如|若|倘若|否则|选择|当.*(?:达成|选择|满足|获得)|(?:if|unless)\b)/im;
function sections(u:Unit){
  const index=new Map<string,string>();
  for(const m of u.body.matchAll(/^[ \t]*(\d{1,4})[.、)．][ \t]*(?:主线事件|原作剧情|主线剧情|原作事件)\d*[：:][ \t]*([^\r\n]{1,100})$/gm))
    index.set(m[1],m[2].trim());
  const heads=[...u.body.matchAll(/^[ \t#*:>-]*(?:主线事件|原作剧情|主线剧情|原作事件)[ \t]*(\d{1,4})[：:][ \t]*([^\r\n]{1,110})$/gm)];
  return heads.map((m,i)=>{
    const title=m[2].replace(/[\s:*：]+$/,'').trim();
    const section=u.body.slice(m.index,heads[i+1]?.index);
    return {section,title,number:m[1],listed:index.get(m[1])===title};
  });
}
function evidence(item:Item,section:string){
  if(item.exclude||item.kind!=='quest'||!/^原作进程·\S/.test(item.condition)||conditional.test(item.condition)||
    !item.result||item.quote.length<4||!section.includes(item.quote))return false;
  const narrative=section.split(/^[ \t>]*(?:区块目标|执行引导|引导内容|必然触发台词)/m,1)[0];
  if(!/事件概况|事件概述|剧情梗概|事件概要/.test(narrative))return false;
  const text=[item.name,item.condition,item.text,item.result,item.quote,narrative].join('\n');
  return !option.test(text)&&!marker.test(text)&&!startsBranch.test(text)&&
    !/^[ \t>*-]*(?:条件|前置条件|分支|选项|触发条件|解锁条件)[：:】\]]|(?:如果|若|当)[^。！？\n]{0,30}(?:选择|同意|拒绝|达成|满足|携带|完成|成功|失败|则)/m.test(section);
}
function near(before?:number,after?:number){
  if(before==null)return after==null?480:after-1;
  if(after==null||after<before)return before+1;
  return before+Math.min(1,after-before);
}

/** Do not alter the staged model inputs, cache fingerprints, or the ordering
 * of existing entries. Recovery supplies no invented causal links. */
export function recoverScenes(book:LineBook,cache:Cache,entries:LineEntry[],omissions:string[]=[],old:OriginalLine=[]):LineEntry[]{
  const out=entries.slice(),prior=new Map(old.map(e=>[e.id,e]));
  const ids=new Set([...omissions,...entries.map(e=>e.row.id)]);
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
    for(const [i,{number,title,section,listed}] of scenes.entries()){
      if(!listed||matches[i].length||conditional.test(title)||scenes.some((s,j)=>j!==i&&s.number===number))continue;
      const found=b.items.filter(r=>r.name===title&&evidence(r,section)&&!problems(r,u).length);
      if(found.length!==1)continue;
      const item=found[0];
      const id='ref_'+sha256(JSON.stringify([title,item.text,item.result,item.day,item.time,item.condition])).slice(0,24);
      const outlineId='ref_'+sha256(JSON.stringify(['outline',u.hash,number])).slice(0,24);
      if(ids.has(id)||ids.has(outlineId)||prior.has(outlineId)||old.some(e=>e.source===source&&e.id!==id&&e.title===title))continue;
      const previous=matches.slice(0,i).flat().reverse().filter(e=>!e.omit);
      const next=matches.slice(i+1).flat().filter(e=>!e.omit);
      if(!previous.length&&!next.length)continue;
      const guess=near(previous[0]?.row.tick,next[0]?.row.tick);
      const p={id:u.hash,hash:u.hash,source:ref.book,chapter:ref.title,offset:0,body:u.body,creative:false,status:'done' as const};
      const label=book.origin?formatTick(0,book.origin).split(' ')[0]:'';
      const {when,check}=fillTime({quote:item.quote},p,label);
      const day=check.day==='text'?when.earliest!.day:Math.floor(guess/1440);
      const tick=day*1440+(check.clock==='text'?when.earliest!.minute:(guess%1440+1440)%1440);
      const saved=prior.get(id);
      const reason=saved?.edited?saved.editNote||'手动修订':'原文章节目录、主线标题和已审引文相符。按相邻场次补排，未推定前因。';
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
