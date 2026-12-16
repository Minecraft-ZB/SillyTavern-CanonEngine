import {sha256} from '../../core';
import {ctx} from './st';

export interface Book {
  name:string; role:string; selected:boolean; embedded?:Record<string,unknown>[];
}
export interface BookSet {
  card:string; title:string; books:Book[];
  load:(name:string)=>Promise<{entries?:unknown}>;
}
export function cardKey(){
  const c=ctx(),ch=c.characters?.[c.characterId];
  return !c.groupId&&ch?.avatar?sha256('card/'+ch.avatar):'';
}
export async function booksForCard():Promise<BookSet>{
  const c=ctx(),ch=c.characters?.[c.characterId],card=cardKey();
  if(!card)throw Error('请在单人角色卡中打开世界解析中心。');
  let wi:any={};
  const url='/scripts/world-info.js';
  try{wi=await import(/* @vite-ignore */ url);}catch{/* older hosts may expose only loadWorldInfo */}
  const books:Book[]=[];
  const add=(name:unknown,role:string,selected=false,embedded?:Book['embedded'])=>{
    if(typeof name==='string'&&name.trim()&&!books.some(b=>b.name===name))books.push({name,role,selected,embedded});
  };
  const data=ch.data||{};
  const main=data.extensions?.world;
  const embedded=data.character_book?.entries;
  if(main)add(main,'角色主书',true);
  if(Array.isArray(embedded)&&embedded.length)add('〔卡内世界书〕','内嵌',!main,embedded);
  const extra=(wi.world_info?.charLore||[]).find((x:any)=>x.name===ch.avatar||x.name===ch.avatar.replace(/\.[^.]+$/,''))?.extraBooks||[];
  for(const name of extra)add(name,'角色附加',true);
  const fields=[['角色描述',data.description??ch.description],['性格',data.personality??ch.personality],['场景',data.scenario??ch.scenario]]
    .filter(([,content])=>typeof content==='string'&&content.trim()).map(([comment,content],uid)=>({uid,comment,content}));
  if(fields.length)add('〔角色卡正文〕','角色卡',false,fields);
  add(c.chatMetadata?.world_info,'本聊天');
  for(const name of wi.selected_world_info||[])add(name,'全局');
  add(c.powerUserSettings?.persona_description_lorebook,'玩家身份');
  return {card,title:String(ch.name||c.name2||'当前角色'),books,load:async name=>{
    const read=c.loadWorldInfo||wi.loadWorldInfo;
    if(!read)throw Error('当前酒馆未提供世界书读取接口。');
    return read(name);
  }};
}
export type Lane='人物关系'|'地理组织'|'历史任务'|'规则物品'|'综合';
export const lanes:Lane[]=['人物关系','地理组织','历史任务','规则物品','综合'];
export type Ref={book:string;uid:string;title:string;part:number};
export type Unit={hash:string;refs:Ref[];lane:Lane;keys:string[];body:string;important?:boolean};
export interface Scan {
  units:Unit[]; total:number; skipped:number; mechanisms:number; disabled:number; duplicates:number; errors:string[];
}
const terms=(xs:unknown)=>Array.isArray(xs)?xs.filter((v):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=60&&!/\{\{|<%|(?:sk-|ghp_)[\w-]{16,}/i.test(v)).slice(0,12):[];
function lane(text:string):Lane{
  if(/任务|主线|剧情|支线|事件|历史|年表|quest|history/i.test(text))return '历史任务';
  if(/人物|角色|人设|关系|档案|同伴|character|profile/i.test(text))return '人物关系';
  if(/城市|地点|地理|地图|机构|势力|组织|阵营|location|faction/i.test(text))return '地理组织';
  if(/设定|道具|物品|装备|货币|规则|体系|item|rule/i.test(text))return '规则物品';
  return '综合';
}
function parts(content:string){
  const result:string[]=[];
  let start=0;
  while(start<content.length){
    let end=Math.min(content.length,start+2000);
    if(end<content.length){
      const range=content.slice(start,end);
      const split=Math.max(range.lastIndexOf('\n'),range.lastIndexOf('。'),range.lastIndexOf('. '));
      if(split>1050)end=start+split+1;
      if(/[\uD800-\uDBFF]/.test(content[end-1]))end--;
    }
    const body=content.slice(start,end).trim();
    if(body)result.push(body);
    start=end;
  }
  return result;
}
export async function scanBooks(set:BookSet,signal:AbortSignal):Promise<Scan>{
  const map=new Map<string,Unit>();
  const scan:Scan={units:[],total:0,skipped:0,mechanisms:0,disabled:0,duplicates:0,errors:[]};
  let chars=0;
  for(const book of set.books.filter(b=>b.selected)){
    signal.throwIfAborted();
    let entries;
    try{
      entries=book.embedded??(await set.load(book.name))?.entries;
      if(!entries||typeof entries!=='object')throw Error();
    }catch{scan.errors.push(book.name);continue;}
    for(const [key,v] of Object.entries(entries)){
      if(++scan.total%80===0){await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();}
      const e=v as any;
      if(e?.disable||e?.enabled===false){scan.disabled++;continue;}
      const body=typeof e?.content==='string'?e.content.replace(/\r\n?/g,'\n').trim():'';
      const title=String(e?.comment||e?.name||'').slice(0,100);
      // Variable and rendering instructions remain in the host. Never run them
      // or turn them into author lore. Count only recognized markers.
      if(/initvar|mvu[_ -]?update|变量更新|变量列表|变量初始化|变量结构|状态栏/i.test(title)||
         /<\s*\/?\s*(?:UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status)\b|\bstat_data\b|\bgetMvuData\b|\[InitVar\]/i.test(body+' '+title)){
        scan.mechanisms++;scan.skipped++;continue;
      }
      if(!body||/输出格式|提示词|系统指令|排版规则/i.test(title)||
         /<%|<\s*(?:script|iframe|style)\b|\{\{(?!user\}\}|char\}\})|data:\w+\/[^,]+;base64,|(?:sk-|ghp_)[a-z0-9_-]{16,}/i.test(body+' '+title)){
        scan.skipped++;continue;
      }
      chars+=body.length;
      if(chars>12_000_000||map.size>24000)throw Error('单次最多 1200 万字符、24000 个片段，请分书处理。');
      const keys=terms(e?.key??e?.keys);
      const text=body.replace(/\{\{char\}\}/gi,set.title).replace(/\{\{user\}\}/gi,'玩家');
      const fragments=parts(text);
      for(const [i,chunk] of fragments.entries()){
        const ref={book:book.name,uid:String(e?.uid??e?.id??key),part:i+1,title};
        // Titles can disambiguate e.g. two different people with the same short bio.
        const hash=sha256(JSON.stringify([title,keys,chunk]));
        const existing=map.get(hash);
        if(existing){existing.refs.push(ref);existing.important||=e.constant===true;scan.duplicates++;continue;}
        map.set(hash,{hash,body:chunk,keys,refs:[ref],lane:lane(title+' '+keys.join(' ')),important:e.constant===true});
      }
    }
  }
  signal.throwIfAborted();
  scan.units=[...map.values()];
  return scan;
}
