import type {Unit} from './atlas-source';
import type {Cache} from './atlas-pipeline';

export const axes={date:'公历',day:'相对日',month:'月日 · 年份未明',chapter:'章节',volume:'卷',unknown:'时间未明'};
export type Axis=keyof typeof axes;
export type Range={axis:Axis;lo:number;hi:number};
export type Mark=Range & {label:string;line:string};
export type Outline=Map<string,Mark[]>;
export type Period=Range & {label:string;count:number};
export type Focus={enabled:boolean;ranges:Range[];pins:string[];adopted?:string[];linked:boolean;important:boolean;uncertain:boolean};
export const emptyFocus=():Focus=>({enabled:false,ranges:[],pins:[],linked:true,important:true,uncertain:true});
const pad=(n:number)=>String(n).padStart(2,'0');
const epoch=(y:number,m:number,d:number)=>Date.UTC(y,m-1,d)/86400000;
export function dateText(day:number){
  const d=new Date(day*86400000);
  return [String(d.getUTCFullYear()).padStart(4,'0'),pad(d.getUTCMonth()+1),pad(d.getUTCDate())].join('-');
}
function date(y:number,m:number,d:number){
  if(y<100||y>9999||m<1||m>12||d<1||d>31)return;
  const t=epoch(y,m,d);
  if(dateText(t)===String(y).padStart(4,'0')+'-'+pad(m)+'-'+pad(d))return t;
}
const num='[零〇一二三四五六七八九十百千万两0-9]';
function number(s:string){
  if(/^-?\d+$/.test(s))return Number(s);
  const digits='零一二三四五六七八九';
  s=s.replaceAll('两','二').replaceAll('〇','零');
  if(!/[十百千万]/.test(s))return Number([...s].map(c=>digits.indexOf(c)).join(''));
  let total=0,cur=0;
  for(const c of s){
    const at=digits.indexOf(c);
    if(at!==-1)cur=at;
    else{total+=(cur||1)*10**' 十百千万'.indexOf(c);cur=0;}
  }
  return total+cur;
}
const dates=new RegExp([
  '(?<![0-9])([0-9]{3,4})\\s*(?:年\\s*('+num+'{1,3})\\s*月(?:\\s*('+num+'{1,3})\\s*[日号])?|[-/](\\d{1,2})[-/](\\d{1,2})(?!\\d)|年(?!前|后|间|来|代))',
  '(?<![0-9])('+num+'{1,3})\\s*月\\s*('+num+'{1,3})\\s*[日号]',
  '第\\s*(-?'+num+'{1,7})\\s*([天日章回卷])',
  '(?:\\bD\\s*([+-]?\\d{1,6})\\b|\\b(chapter|day|volume)\\s+(\\d{1,6})\\b)'
].join('|'),'gi');
function clip(s:string,at:number){
  const start=Math.max(s.lastIndexOf('。',at),s.lastIndexOf('\n',at),s.lastIndexOf('！',at),s.lastIndexOf('？',at),at-15)+1;
  const body=s.slice(start).split(/[。！？\n]/,1)[0].trim();
  return body.length>68?body.slice(0,67).replace(/[\uD800-\uDBFF]$/,'')+'…':body;
}
// Time mentions are navigation aids. They do not prove that an event took place.
export function marks(input:string):Mark[]{
  const s=input.normalize('NFKC'),items:Mark[]=[];
  let end=-1;
  for(const hit of s.matchAll(dates)){
    const [raw,y,m,d,mo,dd,month,day,n,kind,relative,eng,en]=hit;
    let axis:Axis,lo:number|undefined,hi:number|undefined;
    if(y){
      axis='date';
      const a=number(m||mo||'1'),b=number(d||dd||'1');
      lo=date(+y,a,b);
      if(!d&&!dd)hi=epoch(+y,m?a+1:13,1)-1;
    }else if(month){
      axis='month';lo=date(2000,number(month),number(day));
    }else{
      axis=kind==='卷'||eng?.toLowerCase()==='volume'?'volume':kind==='章'||kind==='回'||eng?.toLowerCase()==='chapter'?'chapter':'day';
      lo=n?number(n):Number(relative??en);
    }
    if(lo===undefined||!Number.isFinite(lo)||Math.abs(lo)>3000000)continue;
    const pos=hit.index!,last=items.at(-1),between=s.slice(end,pos);
    const line=clip(s,pos);
    if(last&&/^\s*(?:到|至|[-–—~]{1,2})\s*$/.test(between)){
      if(axis==='month'&&last.axis==='date'){
        const yr=new Date(last.lo*86400000).getUTCFullYear();
        const x=date(yr,number(month),number(day));
        if(x!==undefined){axis='date';lo=x<last.lo?date(yr+1,number(month),number(day))??x:x;}
      }
      if(last.axis===axis&&last.lo<=lo){
        last.hi=hi??lo;last.label+=' 至 '+raw;last.line=line;end=pos+raw.length;continue;
      }
    }
    items.push({axis,lo,hi:hi??lo,label:raw,line});
    end=pos+raw.length;
  }
  return items;
}
export function readOutline(units:Unit[]):Outline{
  const map:Outline=new Map();
  for(const u of units){
    const title=u.refs[0].title;
    const body=marks(u.body);
    const extra=marks(title).filter(x=>!body.some(y=>y.axis===x.axis&&y.lo===x.lo&&y.hi===x.hi));
    map.set(u.hash,[...body,...extra.map(x=>({...x,line:clip(u.body,0)}))]);
  }
  return map;
}
export function formatRange(r:Range){
  if(r.axis==='unknown')return axes.unknown;
  const text=(n:number)=>r.axis==='date'?dateText(n):r.axis==='month'?dateText(n).slice(5):String(n);
  return axes[r.axis]+' '+text(r.lo)+(r.hi===r.lo?'':' 至 '+text(r.hi));
}
export function customRange(axis:Axis,start:string,stop:string):Range{
  if(axis==='unknown')return {axis,lo:0,hi:0};
  function parse(s:string){
    if(axis==='date'||axis==='month'){
      const m=(axis==='month'?'2000-'+s:s).match(/^(\d{3,4})[-/](\d{1,2})[-/](\d{1,2})$/);
      if(m)return date(+m[1],+m[2],+m[3]);
    }else if(/^-?\d{1,6}$/.test(s))return Number(s);
  }
  const lo=parse(start.trim()),hi=parse(stop.trim()||start.trim());
  if(lo===undefined||hi===undefined||lo>hi)throw Error('请按示例填写有效范围，结束不能早于开始。');
  return {axis,lo,hi};
}
export function periods(map:Outline){
  const groups=new Map<string,Period>();
  for(const list of map.values()){
    for(const mark of list.length?list:[{axis:'unknown' as const,lo:0,hi:0}]){
      let {axis,lo,hi}=mark;
      let label=formatRange(mark);
      if((axis==='date'||axis==='month')&&hi-lo<31&&dateText(lo).slice(0,7)===dateText(hi).slice(0,7)){
        const [y,m]=dateText(lo).split('-').map(Number);
        lo=epoch(y,m,1);hi=epoch(y,m+1,1)-1;
        label=axis==='date'?y+' 年 '+m+' 月':m+' 月 · 年份未明';
      }
      const k=axis+'/'+lo+'/'+hi;
      if(!groups.has(k))groups.set(k,{axis,lo,hi,label,count:0});
    }
  }
  const sort=Object.keys(axes);
  const result=[...groups.values()].sort((a,b)=>sort.indexOf(a.axis)-sort.indexOf(b.axis)||a.lo-b.lo||a.hi-b.hi);
  // Count distinct fragments intersecting the actual selection, including longer
  // intervals. A prefix of end dates lets us skip earlier, disjoint periods.
  for(const axis of sort){
    const rows=result.filter(r=>r.axis===axis);
    if(!rows.length)continue;
    let last=-Infinity;
    const ends=rows.map(r=>last=Math.max(last,r.hi));
    for(const list of map.values()){
      if(axis==='unknown'){if(!list.length)rows[0].count++;continue;}
      const seen=new Set<Period>();
      for(const m of list){
        if(m.axis!==axis)continue;
        let lo=0,hi=ends.length;
        while(lo<hi){
          const mid=Math.floor((lo+hi)/2);
          if(ends[mid]<m.lo)lo=mid+1;else hi=mid;
        }
        for(let i=lo;i<rows.length&&rows[i].lo<=m.hi;i++)if(overlaps(m,rows[i]))seen.add(rows[i]);
      }
      for(const p of seen)p.count++;
    }
  }
  return result;
}
export function overlaps(a:Range,b:Range){
  return a.axis===b.axis&&a.lo<=b.hi&&a.hi>=b.lo;
}
export function matches(list:Mark[],r:Range){
  return r.axis==='unknown'?!list.length:list.some(m=>overlaps(m,r));
}
// Month/day mentions may belong to the selected year. Include as candidates only,
// without upgrading their evidence or assigning that year to the event.
export function possible(list:Mark[],r:Range){
  if(r.axis!=='date')return false;
  const first=new Date(r.lo*86400000).getUTCFullYear(),last=new Date(r.hi*86400000).getUTCFullYear();
  const fold=(t:number)=>{const d=new Date(t*86400000);return epoch(2000,d.getUTCMonth()+1,d.getUTCDate());};
  return list.some(m=>m.axis==='month'&&(last-first>1||(first===last?
    m.hi>=fold(r.lo)&&m.lo<=fold(r.hi):m.hi>=fold(r.lo)||m.lo<=fold(r.hi))));
}
export function chooseDetail(all:Unit[],outline:Outline,focus:Focus,cache:Cache){
  const reasons=new Map<string,string>(),pins=new Set(focus.pins);
  if(!focus.enabled)return {units:all,reasons};
  const picked:Unit[]=[];
  for(const u of all){
    const ms=outline.get(u.hash)||[];
    const why=pins.has(u.hash)?'指定精读':focus.ranges.some(r=>matches(ms,r))?'时段命中':
      focus.uncertain&&focus.ranges.some(r=>possible(ms,r))?'同月日 · 年份未明':'';
    if(why){reasons.set(u.hash,why);picked.push(u);}
    else if(cache[u.hash]?.approved&&!cache[u.hash]?.omitted)reasons.set(u.hash,'保留已确认');
  }
  if(picked.length){
    // Only direct references from selected passages. Newly added context cannot expand the search.
    const text=focus.linked?picked.map(u=>u.refs[0].title+'\n'+u.body).join('\n'):'';
    const tokens=new Set<string>();
    if(text){
      const needles=new Set<string>();
      for(const u of all)if(!reasons.has(u.hash)&&!outline.get(u.hash)?.length){
        for(const k of [u.refs[0].title,...u.keys])if(k.length>=2&&k.length<=36)needles.add(k);
      }
      // Index candidate prefixes to avoid one full-book scan per term.
      const starts=new Map<string,string[]>();
      for(const word of needles){
        const k=word.slice(0,2),a=starts.get(k)||[];
        a.push(word);starts.set(k,a);
      }
      for(let i=0;i<text.length-1;i++){
        const words=starts.get(text.slice(i,i+2));
        if(words)for(const word of words)if(text.startsWith(word,i))tokens.add(word);
      }
    }
    for(const u of all)if(!reasons.has(u.hash)&&!outline.get(u.hash)?.length){
      if(focus.important&&(u.important||/主线|关键|核心规则|世界法则|不可逆|必读|重要|前置条件|永久/.test(u.refs[0].title+' '+u.keys.join(' '))))reasons.set(u.hash,'关键设定');
      else if([u.refs[0].title,...u.keys].some(k=>tokens.has(k)))reasons.set(u.hash,'直接关联');
    }
  }
  // Approved reading choices don't recursively pull in another set of links.
  const adopted=new Set(focus.adopted);
  for(const u of all)if(adopted.has(u.hash)&&!reasons.has(u.hash))reasons.set(u.hash,'采纳粗读建议');
  return {units:all.filter(u=>reasons.has(u.hash)),reasons};
}
export function overviewRows(all:Unit[],map:Outline,reasons:Map<string,string>,cache:Cache){
  const axesOrder=Object.keys(axes);
  return all.flatMap(u=>u.gate||reasons.has(u.hash)||cache[u.hash]?.omitted?[]:
    (map.get(u.hash)||[]).map(m=>({u,m}))).sort((a,b)=>axesOrder.indexOf(a.m.axis)-axesOrder.indexOf(b.m.axis)||a.m.lo-b.m.lo);
}
