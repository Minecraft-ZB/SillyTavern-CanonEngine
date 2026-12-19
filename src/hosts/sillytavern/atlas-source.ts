import {manualOnly,preprocess,preprocessLegacy,type PreprocessOptions,type Result} from './atlas-preprocess';
import {extractInitVarLore,isInitVarEntry,type InitVarRawEntry} from './atlas-initvar';
import {scanEjsWorldInfoRefs,type EjsRefScanResult,type EjsScanEntry,type EjsSeedText} from './atlas-ejs-refs';
import type {DropRecord} from './atlas-ledger';
import {sha256,gateLabel,type Gate,type WorldbookRawEntryInput} from '../../core';
import {deriveProfileCardKey,resolveActiveProfileId,type CardWorldProfileRegistry} from './world-profiles';
import {ctx,NS} from './st';

export interface Book {
  name:string; role:string; selected:boolean; embedded?:Record<string,unknown>[];
}
export interface BookSet {
  card:string;
  baseCard?:string;
  profileId?:string;
  title:string;
  books:Book[];
  seedTexts?:EjsSeedText[];
  load:(name:string)=>Promise<{entries?:unknown}>;
}
function readBoundCampaign(c:any):{storageVersion?:number;worldProfileId?:string}|null{
  if(!c||typeof c!=='object')return null;
  if(typeof c.getCurrentChatId==='function'&&!c.getCurrentChatId())return null;
  const raw=c.chatMetadata?.[NS];
  return raw&&typeof raw==='object'?raw:null;
}
export function baseCardKey(c?:any):string{
  const context=c??ctx();
  if(!context||typeof context!=='object')return '';
  const ch=context.characters?.[context.characterId];
  return !context.groupId&&typeof ch?.avatar==='string'&&ch.avatar?sha256('card/'+ch.avatar):'';
}
export function activeWorldProfileId(c?:any,explicitProfileId?:string|null):string{
  const context=c??ctx();
  const base=baseCardKey(context);
  const boundCampaign=readBoundCampaign(context);
  const rawRegistries=context?.extensionSettings?.[NS]?.worldProfiles;
  const registries:Record<string,CardWorldProfileRegistry>=
    rawRegistries&&typeof rawRegistries==='object'?rawRegistries:{};
  return resolveActiveProfileId({
    baseCardKey:base,
    boundCampaign,
    registries,
    explicitProfileId,
  });
}
export function cardKey(profileId?:string):string{
  const c=ctx();
  const base=baseCardKey(c);
  if(!base)return '';
  return deriveProfileCardKey(base,activeWorldProfileId(c,profileId));
}
export function collectExtraWorldNames(ch:any,wi:any):string[]{
  const avatar=String(ch?.avatar||'').trim();
  const stem=avatar.replace(/\.[^.]+$/,'');
  const chName=String(ch?.name||'').trim();
  const out:string[]=[];
  const push=(v:unknown)=>{if(typeof v==='string'&&v.trim()&&!out.includes(v.trim()))out.push(v.trim());};
  for(const key of [avatar,stem]){
    if(!key)continue;
    try{
      const aux=wi?.getCharaAuxWorlds?.(key);
      if(Array.isArray(aux))for(const n of aux)push(n);
    }catch{/* older host without getCharaAuxWorlds */}
  }
  for(const entry of wi?.world_info?.charLore||[]){
    const en=String(entry?.name||'').trim();
    if(!en)continue;
    if(en===avatar||(stem&&en===stem)||(chName&&en===chName)){
      for(const n of entry?.extraBooks||[])push(n);
    }
  }
  return out;
}
export function collectChatWorldNames(c:any,wi:any):string[]{
  const out:string[]=[];
  const push=(v:unknown)=>{if(typeof v==='string'&&v.trim()&&!out.includes(v.trim()))out.push(v.trim());};
  try{
    const list=wi?.getChatWorldInfoNames?.(c?.chatMetadata);
    if(Array.isArray(list))for(const n of list)push(n);
  }catch{/* older host without getChatWorldInfoNames */}
  const raw=c?.chatMetadata?.world_info;
  if(Array.isArray(raw))for(const n of raw)push(n);
  else push(raw);
  return out;
}
export async function booksForCard(profileId?:string):Promise<BookSet & {baseCard:string; profileId:string}>{
  const c=ctx(),ch=c.characters?.[c.characterId];
  const baseCard=baseCardKey(c);
  const resolvedProfileId=activeWorldProfileId(c,profileId);
  const card=deriveProfileCardKey(baseCard,resolvedProfileId);
  if(!card)throw Error('请在单人角色卡中打开世界解析中心。');
  let wi:any={};
  const url='/scripts/world-info.js';
  try{wi=await import(/* @vite-ignore */ url);}catch{/* older hosts may expose only loadWorldInfo */}
  const books:Book[]=[];
  const add=(name:unknown,role:string,selected=false,embedded?:Book['embedded'])=>{
    if(typeof name==='string'&&name.trim()&&!/^__[^_].*__$/.test(name.trim())&&!books.some(b=>b.name===name))books.push({name,role,selected,embedded});
  };
  const data=ch.data||{};
  const main=data.extensions?.world;
  const embedded=data.character_book?.entries;
  if(main)add(main,'角色主书',true);
  if(Array.isArray(embedded)&&embedded.length)add('〔卡内世界书〕','内嵌',!main,embedded);
  for(const name of collectExtraWorldNames(ch,wi))add(name,'角色附加',true);
  const fields=[['角色描述',data.description??ch.description],['性格',data.personality??ch.personality],['场景',data.scenario??ch.scenario]]
    .filter(([,content])=>typeof content==='string'&&content.trim()).map(([comment,content],uid)=>({uid,comment,content}));
  if(fields.length)add('〔角色卡正文〕','角色卡',false,fields);
  for(const name of collectChatWorldNames(c,wi))add(name,'本聊天',true);
  for(const name of wi.selected_world_info||[])add(name,'全局');
  try{
    const ext=c.chatCompletionSettings?.extensions;
    const presetBook=wi.getPresetLinkedLorebookFromExtensions?.(ext)??(wi.PRESET_LINKED_LOREBOOK_KEY?ext?.[wi.PRESET_LINKED_LOREBOOK_KEY]:null);
    if(typeof presetBook==='string')add(presetBook,'预设绑定');
    else if(presetBook&&typeof presetBook==='object'&&typeof presetBook.name==='string'){
      const pEntries=Array.isArray(presetBook.entries)?presetBook.entries:undefined;
      add(presetBook.name,'预设绑定',false,pEntries);
    }
  }catch{/* optional preset lorebook */}
  add(c.powerUserSettings?.persona_description_lorebook,'玩家身份');
  const seedTexts:EjsSeedText[]=[];
  const pushSeed=(label:string,raw:unknown)=>{
    if(typeof raw==='string'&&raw.trim())seedTexts.push({label,content:raw});
  };
  pushSeed('开场白',data.first_mes??ch.first_mes);
  const altGreetings=data.alternate_greetings??ch.alternate_greetings;
  if(Array.isArray(altGreetings)){
    altGreetings.forEach((g:unknown,idx:number)=>pushSeed(`备选开场白 #${idx+1}`,g));
  }
  pushSeed('系统提示词',data.system_prompt??ch.system_prompt);
  pushSeed('后置指令',data.post_history_instructions??ch.post_history_instructions);
  return {card,baseCard,profileId:resolvedProfileId,title:String(ch.name||c.name2||'当前角色'),books,seedTexts,load:async name=>{
    const read=c.loadWorldInfo||wi.loadWorldInfo;
    if(!read)throw Error('当前酒馆未提供世界书读取接口。');
    return read(name);
  }};
}
export type Lane='人物关系'|'地理组织'|'历史任务'|'规则物品'|'综合';
export const lanes:Lane[]=['人物关系','地理组织','历史任务','规则物品','综合'];
export type Ref={book:string;uid:string;title:string;part:number};
export type Unit={hash:string;refs:Ref[];lane:Lane;keys:string[];body:string;important?:boolean;gate?:Gate;unlockHints?:string[];initVar?:true;ejsReferencedBy?:string[]};
export interface ScanOptions {
  includeDisabled?:boolean;
  includeInitVar?:boolean;
  includeEjsReferenced?:boolean;
}
export interface Scan {
  held:{label:string;condition:string;body:string}[];
  accepted:number;mixed:number;gated:number;expanded:number;format:number;warnings:string[];
  units:Unit[]; total:number; skipped:number; mechanisms:number; disabled:number; duplicates:number; errors:string[];
  dropped?:DropRecord[]; unsafe?:number; empty?:number; heldAll?:number;
  initVarExtracted?:number; initVarSkipped?:number;
  ejsRefs?:EjsRefScanResult;
  rawEntries?:WorldbookRawEntryInput[];
}
const terms=(xs:unknown)=>Array.isArray(xs)?xs.filter((v):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=60&&!/\{\{|<%|(?:sk-|ghp_)[\w-]{16,}/i.test(v)).slice(0,12):[];
const STORY_LANE_RE=/任务|主线|剧情|支线|事件|历史|年表|序章|终章|尾声|间章|番外|外传|幕间|第\s*[零一二三四五六七八九十百千万两\d]+\s*(?:幕|章|回|卷|篇|节|话)|\b(?:quest|history|chapter|act|episode|prologue|epilogue|interlude|main[ _-]?story|side[ _-]?story)\b/i;
function lane(text:string):Lane{
  if(STORY_LANE_RE.test(text))return '历史任务';
  if(/人物|角色|人设|关系|档案|同伴|character|profile/i.test(text))return '人物关系';
  if(/城市|地点|地理|地图|机构|势力|组织|阵营|location|faction/i.test(text))return '地理组织';
  if(/设定|道具|物品|装备|货币|规则|体系|item|rule/i.test(text))return '规则物品';
  return '综合';
}
function parts(content:string,max=7600){
  const result:string[]=[];
  let start=0;
  while(start<content.length){
    let end=Math.min(content.length,start+max);
    if(end<content.length){
      const range=content.slice(start,end);
      const split=Math.max(range.lastIndexOf('\n'),range.lastIndexOf('。'),range.lastIndexOf('. '));
      if(split>max*0.525)end=start+split+1;
      if(/[\uD800-\uDBFF]/.test(content[end-1]))end--;
    }
    const body=content.slice(start,end).trim();
    if(body)result.push(body);
    start=end;
  }
  return result;
}
const skipDetails:Record<'empty'|'unsafe'|'mechanism'|'format',string>={
  empty:'条目内容为空',
  unsafe:'含敏感字串或无法安全解析的动态结构',
  mechanism:'识别为机制、指令或状态栏条目',
  format:'仅含排版或占位标签'
};
interface LoadedScanEntry {
  bookName:string;
  uid:string;
  compKey:string;
  rawTitle:string;
  title:string;
  body:string;
  isDisabled:boolean;
  constant:boolean;
  keys:string[];
  rawEntry:WorldbookRawEntryInput;
}
export async function scanBooks(set:BookSet,signal:AbortSignal,preserve=new Set<string>(),options?:PreprocessOptions,scanOpts?:ScanOptions):Promise<Scan>{
  const map=new Map<string,Unit>();
  const scan:Scan={held:[],accepted:0,mixed:0,gated:0,expanded:0,format:0,warnings:[],units:[],total:0,skipped:0,mechanisms:0,disabled:0,duplicates:0,errors:[],dropped:[],unsafe:0,empty:0,heldAll:0,initVarExtracted:0,initVarSkipped:0};
  const dropped=scan.dropped!;
  const expand=(piece:string)=>piece.replace(/\{\{char\}\}/gi,()=>set.title).replace(/\{\{user\}\}/gi,'玩家');
  const includeInitVar=scanOpts?.includeInitVar===true;
  const includeDisabled=scanOpts?.includeDisabled===true;
  const includeEjsReferenced=scanOpts?.includeEjsReferenced===true;
  const selectedBooksList=set.books.filter(b=>b.selected);
  const selectedBookNames=new Set(selectedBooksList.map(b=>b.name));
  const allBookNames=new Set(set.books.map(b=>b.name));
  const defaultBook=selectedBooksList.find(b=>b.role==='角色主书')?.name
    ??selectedBooksList.find(b=>b.role==='内嵌')?.name
    ??selectedBooksList[0]?.name;

  // Pass 1: Load all entries of selected books in exact order, collect raw entries & static EJS refs.
  const loaded:LoadedScanEntry[]=[];
  const rawEntries:WorldbookRawEntryInput[]=[];
  const ejsEntries:EjsScanEntry[]=[];
  for(const book of selectedBooksList){
    signal.throwIfAborted();
    let entries;
    try{
      entries=book.embedded??(await set.load(book.name))?.entries;
      if(!entries||typeof entries!=='object')throw Error();
    }catch{scan.errors.push(book.name);continue;}
    for(const [key,v] of Object.entries(entries)){
      if(++scan.total%80===0){await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();}
      const e=v as any;
      const uid=String(e?.uid??e?.id??key);
      const rawTitle=String(e?.comment||e?.name||'');
      const title=rawTitle.slice(0,100);
      const rawContent=typeof e?.content==='string'?e.content:'';
      const body=rawContent.replace(/\r\n?/g,'\n').trim();
      const isDisabled=!!(e?.disable||e?.enabled===false);
      const rawKeyList=e?.key??e?.keys;
      const rawKeys=Array.isArray(rawKeyList)?rawKeyList.filter((x):x is string=>typeof x==='string'):[];
      const keys=terms(rawKeyList);
      const compKey=`${book.name}\0${uid}`;
      const rawEntry:WorldbookRawEntryInput={
        book:book.name,
        uid,
        title:rawTitle,
        keys:rawKeys,
        content:rawContent,
        enabled:!isDisabled,
      };
      rawEntries.push(rawEntry);
      ejsEntries.push({book:book.name,uid,title:rawTitle,content:rawContent,enabled:!isDisabled});
      loaded.push({
        bookName:book.name,
        uid,
        compKey,
        rawTitle,
        title,
        body,
        isDisabled,
        constant:e?.constant===true,
        keys,
        rawEntry,
      });
    }
  }

  signal.throwIfAborted();
  const ejsRefs=scanEjsWorldInfoRefs({
    entries:ejsEntries,
    seedTexts:set.seedTexts,
    selectedBooks:selectedBookNames,
    allBookNames,
    defaultBook,
  });
  scan.ejsRefs=ejsRefs;
  scan.rawEntries=rawEntries;

  let chars=0;
  const recordRawHash=(rawEntry:WorldbookRawEntryInput,hash:string)=>{
    if(!rawEntry.unitHashes)rawEntry.unitHashes=[hash];
    else if(!rawEntry.unitHashes.includes(hash))rawEntry.unitHashes.push(hash);
  };
  const mergeCallers=(existing:Unit,callers?:readonly string[])=>{
    if(!callers?.length||!existing.ejsReferencedBy)return;
    for(const caller of callers){
      if(existing.ejsReferencedBy.length>=6)break;
      if(!existing.ejsReferencedBy.includes(caller))existing.ejsReferencedBy.push(caller);
    }
  };

  const processEntry=(item:LoadedScanEntry,ejsCallers?:readonly string[])=>{
    const {bookName,uid,title,body,constant,keys,rawEntry}=item;
    const initVarMatch=isInitVarEntry(title,body);

    const emitInitVar=(lore:NonNullable<ReturnType<typeof extractInitVarLore>>,startPart:number)=>{
      let p=startPart;
      const text=expand(lore.body);
      const digest=(chunk:string)=>sha256(JSON.stringify([title,keys,chunk]));
      for(const chunk of parts(text)){
        const ref={book:bookName,uid,part:++p,title};
        const hash=digest(chunk);
        recordRawHash(rawEntry,hash);
        const existing=map.get(hash);
        if(existing){
          existing.refs.push(ref);existing.important||=constant;mergeCallers(existing,ejsCallers);scan.duplicates++;
          dropped.push({stage:'scan',code:'duplicate',book:bookName,uid,title,part:p,detail:'与已有片段内容重复（已合并引用）'});
          continue;
        }
        if(map.size>=24000)throw Error('单次最多 24000 个片段，请分书处理。');
        map.set(hash,{hash,body:chunk,keys,refs:[ref],lane:lore.lane,important:constant,initVar:true,...(ejsCallers?.length?{ejsReferencedBy:[...ejsCallers]}:{})});
      }
      return p;
    };

    if(!includeInitVar&&initVarMatch){
      scan.initVarSkipped=(scan.initVarSkipped??0)+1;
    }

    let result:Result;
    if(preserve.size>0){
      const legacy=preprocessLegacy(title,body);
      const hitsLegacy=legacy.portions.some(({body:piece,gate})=>{
        if(gate&&manualOnly(gate))return false;
        const text=expand(piece);
        const digest=(chunk:string)=>sha256(JSON.stringify(gate?[title,keys,chunk,gate]:[title,keys,chunk]));
        const old=!legacy.changed&&text.length>2000?parts(text,2000):[];
        return old.some(s=>preserve.has(digest(s)))||parts(text).some(s=>preserve.has(digest(s)));
      });
      result=hitsLegacy?legacy:preprocess(title,body,options);
    }else{
      result=preprocess(title,body,options);
    }
    const lore=includeInitVar&&initVarMatch?extractInitVarLore(title,body):null;
    if(result.warning&&(result.portions.length>0||!lore))scan.warnings.push(bookName+' #'+uid+' · '+result.warning);
    if(!result.portions.length&&!lore){
      const reason=result.reason??'empty';
      if(reason==='mechanism')scan.mechanisms++;
      else if(reason==='format')scan.format++;
      else if(reason==='unsafe')scan.unsafe=(scan.unsafe??0)+1;
      else scan.empty=(scan.empty??0)+1;
      dropped.push({stage:'scan',code:reason,book:bookName,uid,title,detail:result.warning||skipDetails[reason]});
      scan.skipped++;return;
    }
    chars+=body.length;
    if(chars>12_000_000)throw Error('单次最多 1200 万字符，请分书处理。');
    let part=0;
    const heldConditions:string[]=[];
    for(const {body:piece,gate} of result.portions){
      if(gate&&manualOnly(gate)){
        const label=gateLabel(gate);
        scan.held.push({label:bookName+' #'+uid+' · '+title,condition:label,body:piece});
        heldConditions.push(label);
        continue;
      }
      const text=expand(piece);
      const digest=(chunk:string)=>sha256(JSON.stringify(gate?[title,keys,chunk,gate]:[title,keys,chunk]));
      // Keep the old fragment boundaries for an entry that has saved work.
      const old=!result.changed&&text.length>2000&&preserve.size?parts(text,2000):[];
      const fragments=old.some(s=>preserve.has(digest(s)))?old:parts(text);
      for(const chunk of fragments){
        const ref={book:bookName,uid,part:++part,title};
        const hash=digest(chunk);
        recordRawHash(rawEntry,hash);
        const existing=map.get(hash);
        if(existing){
          existing.refs.push(ref);existing.important||=constant;mergeCallers(existing,ejsCallers);scan.duplicates++;
          dropped.push({stage:'scan',code:'duplicate',book:bookName,uid,title,part,detail:'与已有片段内容重复（已合并引用）'});
          continue;
        }
        if(map.size>=24000)throw Error('单次最多 24000 个片段，请分书处理。');
        if(gate)scan.gated++;
        const heading=text.slice(0,140);
        const category=lane(title+' '+keys.join(' '));
        const route=category!=='综合'?category:
          STORY_LANE_RE.test(heading.split('\n',1)[0])?'历史任务':
          /(?:角色档案|人物档案|character[_ :]|<npc_)/i.test(heading)?'人物关系':'综合';
        map.set(hash,{hash,body:chunk,keys,refs:[ref],lane:route,important:constant,...(gate?{gate}:{}),...(result.unlockHints?.length?{unlockHints:result.unlockHints}:{}),...(ejsCallers?.length?{ejsReferencedBy:[...ejsCallers]}:{})});
      }
    }
    if(lore){
      const beforePart=part;
      part=emitInitVar(lore,part);
      if(part>beforePart)scan.initVarExtracted=(scan.initVarExtracted??0)+1;
    }
    if(!part){
      if(heldConditions.length){
        scan.heldAll=(scan.heldAll??0)+1;
        dropped.push({stage:'scan',code:'held_all',book:bookName,uid,title,detail:'整条内容因未识别条件或动态结构暂存核对（'+heldConditions.length+' 段）'});
      }else{
        scan.empty=(scan.empty??0)+1;
        dropped.push({stage:'scan',code:'empty',book:bookName,uid,title,detail:skipDetails.empty});
      }
      scan.skipped++;return;
    }
    for(const cond of heldConditions){
      dropped.push({stage:'scan',code:'held_portion',book:bookName,uid,title,detail:'部分片段因未识别条件暂存核对：'+cond.slice(0,120)});
    }
    scan.accepted++;
    if(result.changed)scan.mixed++;
    if(part>1)scan.expanded+=part-1;
  };

  // Pass 2a: Process all enabled entries (and disabled entries when includeDisabled is true) in exact original order.
  const deferredEjs:LoadedScanEntry[]=[];
  let processed=0;
  for(const item of loaded){
    if(++processed%80===0){await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();}
    if(!includeDisabled&&item.isDisabled){
      if(includeEjsReferenced&&ejsRefs.referencedDisabled.has(item.compKey)){
        deferredEjs.push(item);
        continue;
      }
      const initVarMatch=isInitVarEntry(item.title,item.body);
      if(includeInitVar&&initVarMatch){
        const lore=extractInitVarLore(item.title,item.body);
        if(lore){
          chars+=item.body.length;
          if(chars>12_000_000)throw Error('单次最多 1200 万字符，请分书处理。');
          let part=0;
          const text=expand(lore.body);
          const digest=(chunk:string)=>sha256(JSON.stringify([item.title,item.keys,chunk]));
          for(const chunk of parts(text)){
            const ref={book:item.bookName,uid:item.uid,part:++part,title:item.title};
            const hash=digest(chunk);
            recordRawHash(item.rawEntry,hash);
            const existing=map.get(hash);
            if(existing){
              existing.refs.push(ref);existing.important||=item.constant;scan.duplicates++;
              dropped.push({stage:'scan',code:'duplicate',book:item.bookName,uid:item.uid,title:item.title,part,detail:'与已有片段内容重复（已合并引用）'});
              continue;
            }
            if(map.size>=24000)throw Error('单次最多 24000 个片段，请分书处理。');
            map.set(hash,{hash,body:chunk,keys:item.keys,refs:[ref],lane:lore.lane,important:item.constant,initVar:true});
          }
          if(part>0){
            scan.accepted++;
            scan.initVarExtracted=(scan.initVarExtracted??0)+1;
            if(part>1)scan.expanded+=part-1;
            continue;
          }
        }
      }else if(!includeInitVar&&initVarMatch){
        scan.initVarSkipped=(scan.initVarSkipped??0)+1;
      }
      scan.disabled++;
      dropped.push({stage:'scan',code:'disabled',book:item.bookName,uid:item.uid,title:item.title,detail:'条目已停用'});
      continue;
    }
    processEntry(item);
  }

  // Pass 2b: ONLY when includeEjsReferenced && !includeDisabled, admit EJS-referenced disabled entries.
  // Running after Pass 2a guarantees existing.refs[0] stays anchored to enabled entries on duplicates.
  if(includeEjsReferenced&&!includeDisabled&&deferredEjs.length){
    for(const item of deferredEjs){
      if(++processed%80===0){await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();}
      const callers=ejsRefs.referencedDisabled.get(item.compKey);
      if(!callers?.length)continue;
      processEntry(item,callers);
    }
  }

  signal.throwIfAborted();
  scan.units=[...map.values()];
  return scan;
}

export interface InitVarCollection {
  entries:InitVarRawEntry[];
  books:string[];
  errors:string[];
}

/** Collect all enabled and disabled [InitVar] entries from selected books (falling back to embedded book if none found). */
export async function collectInitVarEntries(set:BookSet,signal?:AbortSignal):Promise<InitVarCollection>{
  const entries:InitVarRawEntry[]=[];
  const books:string[]=[];
  const errors:string[]=[];
  const seenHash=new Set<string>();

  const scanList=async(list:Book[])=>{
    for(const book of list){
      signal?.throwIfAborted();
      let raw:unknown;
      try{
        raw=book.embedded??(await set.load(book.name))?.entries;
        if(!raw||typeof raw!=='object')throw Error();
      }catch{errors.push(book.name);continue;}
      let hit=false;
      for(const [k,v] of Object.entries(raw)){
        const e=v as any;
        if(!e||typeof e!=='object')continue;
        const uid=String(e.uid??e.id??k);
        const title=String(e.comment||e.name||'').slice(0,100);
        const content=typeof e.content==='string'?e.content.replace(/\r\n?/g,'\n').trim():'';
        if(!content||!isInitVarEntry(title,content))continue;
        const h=sha256(content);
        if(seenHash.has(h))continue;
        seenHash.add(h);
        hit=true;
        entries.push({book:book.name,uid,title,content,disabled:!!(e.disable||e.enabled===false)});
      }
      if(hit&&!books.includes(book.name))books.push(book.name);
    }
  };

  await scanList(set.books.filter(b=>b.selected&&b.role!=='角色卡'));
  if(!entries.length){
    await scanList(set.books.filter(b=>!b.selected&&!!b.embedded&&b.role==='内嵌'));
  }
  return {entries,books,errors};
}
