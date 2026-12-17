import {classifyStory,makeOrder,type OriginalEvent,type StoryClass} from '../../core';
import {booksForCard,scanBooks,type Unit} from './atlas-source';
import {storySection,chronology} from './atlas-chronology';
import {orderChapters} from './atlas-order';

// Older authored lines retain source labels but not chapter metadata. Read only
// the books cited by this line, and resolve labels against visible fragments.
// Do not enqueue extraction, re-evaluate variable gates, or write any cache.
function sourceIndex(units:Unit[]){
  const byLabel=new Map<string,Unit>();
  const ambiguous=new Set<string>();
  for(const unit of units)for(const ref of unit.refs){
    const key=ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段';
    if(ambiguous.has(key))continue;
    if(unit.gate||byLabel.has(key)&&byLabel.get(key)!.hash!==unit.hash){
      ambiguous.add(key);byLabel.delete(key);continue;
    }
    byLabel.set(key,{...unit,refs:[ref]});
  }
  return byLabel;
}
export function inspectRows(rows:OriginalEvent[],units:Unit[]){
  const index=sourceIndex(units);
  const classes=new Map<string,StoryClass>();
  for(const row of rows){
    const unit=index.get(row.source);
    const result=classifyStory(row,unit&&{heading:unit.refs[0].title,body:unit.body});
    classes.set(row.id,unit||row.story?result:{kind:result.kind,reason:'仅据已有摘要，未匹配到可用原文。'+result.reason});
  }
  return classes;
}
export function legacyOrder(rows:OriginalEvent[],units:Unit[]){
  const byLabel=sourceIndex(units);
  const scenes=rows.flatMap((row,index)=>{
    const unit=byLabel.get(row.source);
    if(!unit||unit.gate||/原文时距推定/.test(row.timeNote)||/保留旧事时间/.test(row.editNote||''))return [];
    const route=/^原作参考（原作进程/.test(row.summary);
    if(!storySection(unit)&&!route)return [];
    const t=chronology(unit,{kind:route?'quest':'history',name:row.title,text:row.summary,quote:row.title,
      condition:'',place:'',result:'',keys:[],people:[],day:null,time:''},null);
    if(t.timing?.before||(!storySection(unit)&&t.stage==null))return [];
    // The old save lacks offsets. Preserve the editor order inside a fragment.
    return [{row,u:unit,i:index,index,t:{...t,at:index},route,reason:row.editNote||''}];
  });
  return makeOrder(rows,orderChapters(scenes));
}

async function referencedUnits(rows:OriginalEvent[]){
  try{
    const set=await booksForCard();
    const books=set.books.filter(b=>rows.some(r=>r.source.startsWith(b.name+' · #'))).map(b=>({...b,selected:true}));
    if(books.length){
      const scan=await scanBooks({...set,books},new AbortController().signal);
      if(scan.units.length)return scan.units;
    }
  }catch{/* Offline, missing source file or group chat. The saved line remains available. */}
  return [];
}
export async function inspectStories(rows:OriginalEvent[]):Promise<Map<string,StoryClass>>{
  return inspectRows(rows,await referencedUnits(rows));
}
export async function orderFromBooks(rows:OriginalEvent[]){
  const units=await referencedUnits(rows);
  return units.length?legacyOrder(rows,units):makeOrder(rows);
}
