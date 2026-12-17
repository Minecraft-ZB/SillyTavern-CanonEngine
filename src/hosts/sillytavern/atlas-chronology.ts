// Author-side chronology constraints. None of these markers are player facts.
import type {CampaignData} from '../../core';
import type {Item} from './atlas-pipeline';
import type {Unit} from './atlas-source';

type Origin=CampaignData['binding']['originDate'];
const cn='零一二三四五六七八九';
function amount(word:string){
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
type Interval={before?:number;after?:number;minimum?:boolean;label:string};
function relative(item:Item,body:string,at:number,origin:Origin):Interval|undefined{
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
    if(/(?:次日|翌日|隔天|第二天)/.test(text)&&/(?:次日|翌日|隔天|第二天)/.test(paragraph))
      return {after:1,label:'次日'};
    return;
  }
  if(!anchor&&/提及|追忆|回想|询问|查阅|讲述|调查|坦白|听闻|回忆起|忆起|谈起|获悉|目睹.*回忆/.test(item.name))return;
  const days=offset(time,origin);
  if(!Number.isSafeInteger(days)||days<=0||days>3000000)return;
  return time.past?{before:days,label:time.label,...(time.minimum?{minimum:true}:{})}:{after:days,label:time.label};
}

export function storySection(u:Unit){
  return /<Story_|主线事件|主线任务|章节梗概|剧情大纲|原作剧情|主线剧情|メインストーリー|\bmain (?:quest|story|event|plot)\b|(?:chapter|episode|act)\s*\d+|第[零〇一二两三四五六七八九十百千万\d]+[章回幕]/i.test(u.refs[0].title+' '+u.body);
}

/** Metadata comes only from the already eligible source fragment. Adjacent
 * parts in a release outrank object keys, world-book UID and network order. */
export function chronology(u:Unit,item:Item,origin:Origin){
  const ref=u.refs[0],name=ref.title.normalize('NFKC'),at=u.body.indexOf(item.quote);
  const chapter=/(?:第([零〇一二两三四五六七八九十百千万\d]+)[章回幕]|(?:chapter|episode|act)\s*(\d+))/i.exec(name);
  const version=/(?:^|[^\d])v?(\d{1,3})\.(\d{1,3})(?![\d.])/i.exec(name);
  const segment=/\b(?:P|Part)\s*(\d+)\b/i.exec(name);
  const plot=!!(chapter||segment||/<Story_|主线事件|章节梗概|剧情大纲|原作剧情|主线剧情/i.test(u.body)||item.kind==='quest');
  const release=plot&&version?Number(version[1])*10000+Number(version[2]):null;
  const stage=release??(chapter?amount(chapter[1]||chapter[2]):null);
  const part=segment?Number(segment[1]):chapter&&release!=null?amount(chapter[1]||chapter[2]):0;
  const side=/支线|伴星|番外|外传|side\s*(?:story|quest)/i.test(name);
  const thread=stage!=null?JSON.stringify([ref.book,release!=null,stage,side]):'';
  const overview=/(?:梗概|提要|概述|大纲|摘要|summary)/i.test(name)||/^\s*梗概[：:]/m.test(u.body);
  const timing=relative(item,u.body,at,origin);
  const memory=/回忆|追忆|记忆中|回溯|幻象|梦境|预言|幻影|幻梦|昔日|往事|追溯|倒叙|讲述.*过去/.test(item.name+' '+item.text+' '+item.quote);
  return {stage,part,thread,side,overview,plot,memory,timing,at};
}
export type Chronology=ReturnType<typeof chronology>;
