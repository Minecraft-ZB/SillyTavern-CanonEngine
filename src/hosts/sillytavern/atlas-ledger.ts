// Pure coverage and drop ledger for world-book scanning and ordering (zero DOM).
import {storySection} from './atlas-chronology';
import type {Lane,Ref,Scan,Unit} from './atlas-source';

export type DropStage='scan'|'candidate'|'reconcile'|'order';
export interface DropRecord {
  stage:DropStage;
  code:string;
  title:string;
  detail:string;
  book?:string;
  uid?:string;
  part?:number;
  id?:string;
}
export interface ChapterCoverageWarning {
  code:'chapter_zero_ordered';
  book:string;
  uid:string;
  title:string;
  candidateCount:number;
  dropCodes:string[];
  detail:string;
}
export type CoverageStatus='ordered'|'side'|'dropped'|'held';
export interface CoverageEntry {
  book:string;
  uid:string;
  title:string;
  lane?:Lane;
  storyLike:boolean;
  chars:number;
  unitCount:number;
  heldCount:number;
  candidateCount:number;
  orderedCount:number;
  sideCount:number;
  orderedIds:string[];
  sideIds:string[];
  dropCodes:string[];
  status:CoverageStatus;
}
export interface CoverageLedger {
  entries:CoverageEntry[];
  drops:DropRecord[];
  warnings:ChapterCoverageWarning[];
}
export interface LedgerCandidate {
  id?:string;
  hash?:string;
  book?:string;
  uid?:string;
  source?:string;
  refs?:Ref[];
  row?:{id:string;title?:string;source?:string;refs?:Ref[];unitHash?:string};
}
export interface CoverageInput {
  scan:Scan;
  candidates:readonly LedgerCandidate[];
  orderedIds:Iterable<string>;
  sideIds?:Iterable<string>;
  entryChars?:Map<string,number>|Readonly<Record<string,number>>;
  drops?:readonly DropRecord[];
}
export interface LedgerSummary {
  totalEntries:number;
  storyEntries:number;
  ordered:number;
  side:number;
  held:number;
  pending:number;
  dropped:number;
  totalUnits:number;
  totalCandidates:number;
  totalDrops:number;
  dropsByStage:Record<DropStage,number>;
  dropsByCode:Record<string,number>;
  warningCount:number;
  warnings:ChapterCoverageWarning[];
}

export const entryKey=(book:string,uid:string)=>JSON.stringify([book,uid]);

const lanePriority:Record<Lane,number>={历史任务:4,人物关系:3,地理组织:2,规则物品:1,综合:0};
const sourcePattern=/^(.+) · #([^·]+?) · 第 \d+ 段$/;
const heldLabelPattern=/^(.+) #([^#·]+?) · (.*)$/;
const boilerplateCodes=new Set(['empty','format','mechanism']);

function lookupChars(chars:CoverageInput['entryChars'],book:string,uid:string):number|undefined{
  if(!chars)return undefined;
  const keys=[entryKey(book,uid),book+'\0'+uid,book+'#'+uid,book+' #'+uid];
  if(chars instanceof Map){
    for(const k of keys){const v=chars.get(k);if(typeof v==='number'&&Number.isFinite(v))return v;}
    return undefined;
  }
  for(const k of keys){const v=chars[k];if(typeof v==='number'&&Number.isFinite(v))return v;}
  return undefined;
}

function parseSource(source?:string):{book:string;uid:string}|undefined{
  if(!source)return undefined;
  const m=sourcePattern.exec(source.trim());
  return m?{book:m[1],uid:m[2].trim()}:undefined;
}

function parseHeldLabel(label:string):{book:string;uid:string;title:string}|undefined{
  const m=heldLabelPattern.exec(label);
  return m?{book:m[1],uid:m[2].trim(),title:m[3]}:undefined;
}

interface MutableEntry {
  book:string;
  uid:string;
  title:string;
  lane?:Lane;
  hitsStory:boolean;
  chars:number;
  unitParts:Set<number>;
  unitCount:number;
  heldCount:number;
  candidateIds:Set<string>;
  orderedIds:Set<string>;
  sideIds:Set<string>;
  dropCodes:Set<string>;
  order:number;
}

export function buildCoverageLedger(input:CoverageInput):CoverageLedger{
  const {scan,candidates,entryChars}=input;
  const orderedSet=new Set(input.orderedIds);
  const sideSet=new Set(input.sideIds??[]);
  const allDrops:DropRecord[]=[...(scan.dropped??[]),...(input.drops??[])];
  const entries=new Map<string,MutableEntry>();
  const unitsByHash=new Map<string,Unit>();
  const idToKeys=new Map<string,Set<string>>();
  let seq=0;

  function ensure(book:string,uid:string,title=''):MutableEntry{
    const k=entryKey(book,uid);
    let e=entries.get(k);
    if(!e){
      e={book,uid,title,hitsStory:false,chars:0,unitParts:new Set(),unitCount:0,heldCount:0,
        candidateIds:new Set(),orderedIds:new Set(),sideIds:new Set(),dropCodes:new Set(),order:seq++};
      entries.set(k,e);
    }else if(title&&!e.title){
      e.title=title;
    }
    return e;
  }

  for(const u of scan.units){
    unitsByHash.set(u.hash,u);
    for(const ref of u.refs){
      const e=ensure(ref.book,ref.uid,ref.title);
      if(!e.unitParts.has(ref.part)){
        e.unitParts.add(ref.part);
        e.unitCount++;
        e.chars+=u.body.length;
      }
      if(!e.lane||lanePriority[u.lane]>lanePriority[e.lane])e.lane=u.lane;
      if(!e.hitsStory&&storySection(ref===u.refs[0]?u:{...u,refs:[ref]}))e.hitsStory=true;
    }
  }

  for(const h of scan.held){
    const parsed=parseHeldLabel(h.label);
    if(!parsed)continue;
    const e=ensure(parsed.book,parsed.uid,parsed.title);
    e.heldCount++;
    e.chars+=h.body.length;
    if(!e.hitsStory&&storySection({hash:'',keys:[],lane:'综合',body:h.body,refs:[{book:parsed.book,uid:parsed.uid,title:e.title||parsed.title,part:1}]}))
      e.hitsStory=true;
  }

  for(const d of allDrops){
    if(d.stage==='scan'&&d.code==='disabled')continue;
    if(d.book!==undefined&&d.uid!==undefined){
      const e=ensure(d.book,d.uid,d.title);
      e.dropCodes.add(d.code);
      if(!e.hitsStory&&e.title&&storySection({hash:'',keys:[],lane:'综合',body:'',refs:[{book:d.book,uid:d.uid,title:e.title,part:1}]}))
        e.hitsStory=true;
    }
  }

  let anon=0;
  for(const c of candidates){
    const cid=c.row?.id??c.id??`__anon_${++anon}`;
    const targets=new Map<string,{book:string;uid:string;title?:string}>();
    const pushTarget=(book:string,uid:string,title?:string)=>{
      const k=entryKey(book,uid);
      if(!targets.has(k))targets.set(k,{book,uid,title});
    };
    if(c.book!==undefined&&c.uid!==undefined){
      pushTarget(c.book,c.uid);
    }else if(c.refs?.length){
      for(const r of c.refs)pushTarget(r.book,r.uid,r.title);
    }else if(c.row?.refs?.length){
      for(const r of c.row.refs)pushTarget(r.book,r.uid,r.title);
    }else{
      const hash=c.hash??c.row?.unitHash;
      const unit=hash?unitsByHash.get(hash):undefined;
      if(unit){
        for(const r of unit.refs)pushTarget(r.book,r.uid,r.title);
      }else{
        const parsed=parseSource(c.row?.source??c.source);
        if(parsed)pushTarget(parsed.book,parsed.uid);
      }
    }
    for(const [k,t] of targets){
      const e=ensure(t.book,t.uid,t.title??'');
      e.candidateIds.add(cid);
      if(orderedSet.has(cid))e.orderedIds.add(cid);
      if(sideSet.has(cid))e.sideIds.add(cid);
      let set=idToKeys.get(cid);
      if(!set){set=new Set();idToKeys.set(cid,set);}
      set.add(k);
    }
  }

  for(const d of allDrops){
    if(d.book===undefined&&d.uid===undefined&&d.id){
      const keys=idToKeys.get(d.id);
      if(keys)for(const k of keys)entries.get(k)?.dropCodes.add(d.code);
    }
  }

  const out:CoverageEntry[]=[];
  const warnings:ChapterCoverageWarning[]=[];
  for(const m of [...entries.values()].sort((a,b)=>a.order-b.order)){
    const override=lookupChars(entryChars,m.book,m.uid);
    const chars=override!==undefined?Math.max(0,override):m.chars;
    const candidateCount=m.candidateIds.size;
    const orderedCount=m.orderedIds.size;
    const sideCount=m.sideIds.size;
    const dropCodes=[...m.dropCodes];
    const onlyBoilerplate=m.unitCount===0&&m.heldCount===0&&candidateCount===0&&dropCodes.length>0&&dropCodes.every(c=>boilerplateCodes.has(c));
    const nonChapterTitle=/(?:年表|新历|历法|编年史|大事记|世界历史|背景设定|人物档案|角色档案|小传|传记|生平|词条|术语|设定集|地理|地图|目录|索引|规则|制度|glossary|timeline|chronology|dossier|profile|biography)/i.test(m.title);
    const storyLike=!onlyBoilerplate&&!nonChapterTitle&&(((m.hitsStory||m.lane==='历史任务')&&chars>=1500)||candidateCount>=2);
    const status:CoverageStatus=orderedCount>0?'ordered':sideCount>0?'side':
      (m.heldCount>0&&dropCodes.every(c=>c==='held_all'||c==='held_portion'))||
      (m.unitCount>0&&candidateCount===0&&dropCodes.length===0)?'held':'dropped';
    out.push({
      book:m.book,uid:m.uid,title:m.title,
      ...(m.lane?{lane:m.lane}:{}),
      storyLike,chars,unitCount:m.unitCount,heldCount:m.heldCount,
      candidateCount,orderedCount,sideCount,
      orderedIds:[...m.orderedIds],sideIds:[...m.sideIds],
      dropCodes,status
    });
    if(storyLike&&orderedCount===0&&sideCount===0){
      const reasonText=dropCodes.length?'丢弃/跳过原因：'+dropCodes.join('、'):m.heldCount?'内容全部暂存核对区':'无显式丢弃记录';
      warnings.push({
        code:'chapter_zero_ordered',
        book:m.book,uid:m.uid,title:m.title,
        candidateCount,dropCodes,
        detail:`剧情条目「${m.title||'#'+m.uid}」（${m.book} #${m.uid}，${chars} 字，${candidateCount} 条候选）最终无事件进入主线或支线顺位。${reasonText}。`
      });
    }
  }
  return {entries:out,drops:allDrops,warnings};
}

export function summarizeLedger(ledger:CoverageLedger):LedgerSummary{
  const dropsByStage:Record<DropStage,number>={scan:0,candidate:0,reconcile:0,order:0};
  const dropsByCode:Record<string,number>={};
  for(const d of ledger.drops){
    dropsByStage[d.stage]=(dropsByStage[d.stage]??0)+1;
    dropsByCode[d.code]=(dropsByCode[d.code]??0)+1;
  }
  let storyEntries=0,ordered=0,side=0,held=0,pending=0,dropped=0,totalUnits=0,totalCandidates=0;
  for(const e of ledger.entries){
    if(e.storyLike)storyEntries++;
    if(e.status==='ordered')ordered++;
    else if(e.status==='side')side++;
    else if(e.status==='held'){held++;if(e.heldCount===0)pending++;}
    else dropped++;
    totalUnits+=e.unitCount;
    totalCandidates+=e.candidateCount;
  }
  return {
    totalEntries:ledger.entries.length,storyEntries,
    ordered,side,held,pending,dropped,totalUnits,totalCandidates,
    totalDrops:ledger.drops.length,dropsByStage,dropsByCode,
    warningCount:ledger.warnings.length,warnings:ledger.warnings
  };
}
