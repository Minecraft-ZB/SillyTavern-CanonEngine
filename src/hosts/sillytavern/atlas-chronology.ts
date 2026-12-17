// Author-side chronology constraints. None of these markers are player facts.
import type {CampaignData} from '../../core';
import type {Item} from './atlas-pipeline';
import type {Unit} from './atlas-source';

type Origin=CampaignData['binding']['originDate'];
const cn='零一二三四五六七八九';
export function amount(word:string){
  if(/^\d+$/.test(word))return Number(word);
  word=word.replaceAll('两','二').replaceAll('〇','零');
  if(!/[十百千万]/.test(word))return Number([...word].map(d=>cn.indexOf(d)).join(''));
  let n=0,t=0,hi=0;
  for(const c of word){
    const d=cn.indexOf(c);
    if(d>=0)t=d;
    else if(c==='万'){hi=(n+t||1)*10000;t=n=0;}
    else{n+=(t||1)*10**' 十百千'.indexOf(c);t=0;}
  }
  return hi+n+t;
}
const elapsed=/(?:^|[^零〇一二两三四五六七八九十百千万\d数几])([零〇一二两三四五六七八九十百千万]{1,10}|\d{1,7})(?:余|多)?\s*(年|个?月|周|天|日)(之)?(前|后)/;
const english=/\b(\d{1,7})\s+(years?|months?|weeks?|days?)\s+(ago|later)\b/i;
function interval(line:string){
  const s=line.normalize('NFKC');
  const rough=/(?:数|几)([十百千万])年前/.exec(s);
  if(rough)return {n:amount(rough[1])*2,unit:'year',past:true,label:rough[0],minimum:true};
  const zh=elapsed.exec(s),en=english.exec(s);
  if(!zh&&!en)return;
  const n=amount(zh?.[1]??en![1]);
  if(!n)return;
  const u=zh?.[2]??en![2].toLowerCase();
  const unit=/年|year/.test(u)?'year':/月|month/.test(u)?'month':/周|week/.test(u)?'week':'day';
  const past=zh?zh[4]==='前':en![3].toLowerCase()==='ago';
  return {n,unit,past,label:(zh??en)![0].replace(/^[^零〇一二两三四五六七八九十百千万\d]/,'').trim(),minimum:false};
}
function epoch(year:number,month:number,day:number){
  const time=new Date(0);
  time.setUTCFullYear(year,month,day);
  return time.valueOf()/86400000;
}
function offset(period:NonNullable<ReturnType<typeof interval>>,origin:Origin){
  const {unit,n}=period;
  if(unit==='day')return n;
  if(unit==='week')return n*7;
  if(!origin)return n*(unit==='year'?365:30);
  const {y,m,d}=origin;
  const months=(period.past?-n:n)*(unit==='year'?12:1);
  const year=y+Math.floor((m-1+months)/12),month=(m-1+months)%12;
  const targetMonth=(month+12)%12;
  const endDay=epoch(year,targetMonth+1,0)-epoch(year,targetMonth,0);
  return Math.abs(epoch(year,targetMonth,Math.min(d,endDay))-epoch(y,m-1,d));
}

/** Get a date from the source adjacent to the quote. Never turn a model-only
 * age, a date mentioned in passing or an unrelated header into a hard anchor. */
export interface ReferencedTime {
  label:string;
  daysBefore?:number;
  role:'flashback_content'|'artifact_age'|'mentioned'|'deadline';
}
type Interval={before?:number;after?:number;minimum?:boolean;label:string};
const framing=/提及|追忆|回想|询问|查阅|讲述|调查|坦白|听闻|回忆起|忆起|谈起|获悉|目睹|进入.{0,8}(?:回忆|记忆)|阅读.{0,8}(?:档案|记录|日记)|据载|传说|传闻|曾听说|回溯|看到.{0,6}往事/;
const flashbackCue=/回忆|记忆|追忆|回想|忆起|回溯|往事|幻境|幻象|梦境/;
const artifactCue=/封条|遗物|古籍|石碑|档案|记录|日记|账本|遗迹|建造|铸造|留下|文物|器物|残骸|老旧|诞生/;
const deadlineCue=/将于|计划|约定|倒计时|期限|截止|预计/;
function windowHasFraming(source:string,label:string){
  const s=source.normalize('NFKC'),target=label.normalize('NFKC');
  if(!target)return;
  for(let i=s.indexOf(target);i>=0;i=s.indexOf(target,i+target.length)){
    const win=s.slice(Math.max(0,i-40),i+target.length+40);
    if(framing.test(win))return win;
  }
}
function recordRef(refs:ReferencedTime[],period:NonNullable<ReturnType<typeof interval>>,origin:Origin,ctx:string){
  const days=offset(period,origin);
  const daysBefore=period.past&&Number.isSafeInteger(days)&&days>0&&days<=3000000?days:undefined;
  const role:ReferencedTime['role']=!period.past?(deadlineCue.test(ctx)?'deadline':'mentioned'):
    flashbackCue.test(ctx)?'flashback_content':artifactCue.test(ctx)?'artifact_age':'mentioned';
  if(!refs.some(r=>r.label===period.label&&r.role===role))refs.push({label:period.label,...(daysBefore!=null?{daysBefore}:{}),role});
}
function relative(item:Item,body:string,at:number,origin:Origin,refs:ReferencedTime[]):Interval|undefined{
  const before=body.slice(Math.max(0,at-700),at),after=body.slice(at,at+item.quote.length);
  const paragraph=before.split(/[。！？\n]/).at(-1)!.slice(-110)+after;
  const title=before.split('\n').reverse().find(x=>/^\s*(?:#{1,6}\s|[\d一二三四五六七八九十]+[.、])/.test(x))??'';
  const anchor=title&&item.name.length>=2&&title.includes(item.name)?title:'';
  const text=item.name+' '+item.text;
  const hint=interval(item.name)??interval(item.text);
  const fromQuote=interval(paragraph)??(hint?interval(before.slice(-150)):undefined);
  // A number reported by a model must also occur at this location in the text.
  let time=interval(anchor);
  if(!time&&fromQuote&&hint&&fromQuote.n===hint.n&&fromQuote.past===hint.past&&fromQuote.unit===hint.unit)time=fromQuote;
  if(!time&&/^(?:[-*>\s]*)(?:约|大约)?(?:[零〇一二两三四五六七八九十百千万\d]+)/.test(paragraph))time=fromQuote;
  if(!time){
    if(hint){
      const win=framing.test(item.name)?text:windowHasFraming(item.text,hint.label);
      if(win)recordRef(refs,hint,origin,win);
    }
    if(/(?:次日|翌日|隔天|第二天)/.test(text)&&/(?:次日|翌日|隔天|第二天)/.test(paragraph))
      return {after:1,label:'次日'};
    return;
  }
  if(!anchor){
    const win=framing.test(item.name)?text:
      windowHasFraming(item.text,time.label)??
      (!item.text.normalize('NFKC').includes(time.label)?windowHasFraming(paragraph,time.label):undefined);
    if(win){recordRef(refs,time,origin,win);return;}
  }
  const days=offset(time,origin);
  if(!Number.isSafeInteger(days)||days<=0||days>3000000)return;
  return time.past?{before:days,label:time.label,...(time.minimum?{minimum:true}:{})}:{after:days,label:time.label};
}

export function storySection(u:Unit){
  return /<Story_|主线事件|主线任务|章节梗概|剧情大纲|原作剧情|主线剧情|メインストーリー|\bmain (?:quest|story|event|plot)\b|(?:chapter|episode|act)\s*\d+|第[零〇一二两三四五六七八九十百千万\d]+[章回幕]|[上中下前后][篇卷]|\b(?:prologue|epilogue)\b/i.test(u.refs[0].title+' '+u.body);
}

const subPartRank:Record<string,number>={前:1,上:1,中:2,后:3,下:3};
/** Metadata comes only from the already eligible source fragment. Adjacent
 * parts in a release outrank object keys, world-book UID and network order. */
export function chronology(u:Unit,item:Item,origin:Origin){
  const ref=u.refs[0],name=ref.title.normalize('NFKC'),at=u.body.indexOf(item.quote);
  const chapter=/(?:第([零〇一二两三四五六七八九十百千万\d]+)[章回幕]|(?:chapter|episode|act)\s*(\d+))/i.exec(name);
  const version=/(?:^|[^\d])v?(\d{1,3})\.(\d{1,3})(?![\d.])/i.exec(name);
  const segment=/\b(?:P|Part)\s*(\d+)\b/i.exec(name);
  const subPart=/([上中下前后])[篇卷]/.exec(name);
  const subRank=subPart?subPartRank[subPart[1]]??0:0;
  const prologue=/\bprologue\b/i.test(name),epilogue=/\bepilogue\b/i.test(name);
  const plot=!!(chapter||segment||subRank||prologue||epilogue||/<Story_|主线事件|章节梗概|剧情大纲|原作剧情|主线剧情/i.test(u.body)||item.kind==='quest');
  const release=plot&&version?Number(version[1])*10000+Number(version[2]):null;
  const stage=release??(chapter?amount(chapter[1]||chapter[2]):prologue?0:epilogue?9999:null);
  const basePart=segment?Number(segment[1]):chapter&&release!=null?amount(chapter[1]||chapter[2]):0;
  const part=subRank?(basePart?basePart+subRank*0.1:subRank):basePart;
  const side=/支线|伴星|番外|外传|side\s*(?:story|quest)/i.test(name);
  const thread=stage!=null?JSON.stringify([ref.book,release!=null,stage,side]):'';
  const overview=/(?:梗概|提要|概述|大纲|摘要|summary)/i.test(name)||/^\s*梗概[：:]/m.test(u.body);
  const referencedTimes:ReferencedTime[]=[];
  const timing=relative(item,u.body,at,origin,referencedTimes);
  const memory=/回忆|追忆|记忆中|回溯|幻象|梦境|预言|幻影|幻梦|昔日|往事|追溯|倒叙|讲述.*过去/.test(item.name+' '+item.text+' '+item.quote);
  return {stage,part,thread,side,overview,plot,memory,timing,referencedTimes,at};
}
export type Chronology=ReturnType<typeof chronology>;
