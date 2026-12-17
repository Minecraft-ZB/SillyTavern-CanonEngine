// Offline cross-source canonical event reconciliation. Pure functions, zero model calls.
import {classifyStory,type OriginalEvent} from '../../core';
import type {DropRecord} from './atlas-ledger';

export interface CanonicalEvent {
  id:string;
  primary:OriginalEvent;
  sources:OriginalEvent[];
  corroboratingRefs:{id:string;source:string;title:string;kind?:string}[];
  conflicts:{field:string;values:string[];note:string}[];
  linkedProfileIds:string[];
  eligible:boolean;
}

const STOP_BIGRAMS=new Set([
  '我们','你们','他们','她们','它们','这个','那个','这些','那些','然后','之后','之前','已经',
  '因为','所以','可以','没有','自己','一个','什么','进行','发生','完成','原作','参考','进程',
  '本章','事件','剧情','开始','结束','以及','但是','如果','或者','时候','其中','由于','通过',
]);
const PROFILE_RE=/(?:人物|角色)(?:档案|资料|小传|传记|生平)|<Character[\s_>:-]|\b(?:character[ _-](?:profile|bio|sheet)|biography|dossier)\b/i;
const PROFILE_REASON_RE=/人物生平|人物档案|过往档案/;
const PROFILE_HEAD_RE=/^\s*(?:<Character[\s_>:-]|(?:人物|角色)(?:档案|资料|小传|传记|生平))/i;
const OVERVIEW_RE=/(?:梗概|提要|概述|大纲|摘要|summary|_Brief\b)/i;
const CN_NUM:Record<string,string>={零:'0',〇:'0',一:'1',初:'1',首:'1',二:'2',两:'2',三:'3',四:'4',五:'5',六:'6',七:'7',八:'8',九:'9',十:'10'};
const POS_RESULT=/(?:成功|胜利|获胜|击退|击溃|存活|获救|救下|达成|守住|解开|解除)/;
const NEG_RESULT=/(?:失败|战败|落败|阵亡|死亡|牺牲|毁灭|失守|坠毁|覆灭|被俘)/;

const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const stripRoute=(s:string)=>s.replace(/^原作参考（[^\n]*\n/u,'').trim();

function bigrams(text:string,filterStop=false){
  const s=norm(text),out=new Map<string,number>();
  for(let i=0;i<s.length-1;i++){
    const g=s.slice(i,i+2);
    if(filterStop&&STOP_BIGRAMS.has(g))continue;
    out.set(g,(out.get(g)||0)+1);
  }
  return out;
}
function mapTotal(m:Map<string,number>){
  let n=0;for(const v of m.values())n+=v;return n;
}
function dice(a:Map<string,number>,b:Map<string,number>){
  const ta=mapTotal(a),tb=mapTotal(b);
  if(!ta||!tb)return 0;
  let hit=0;
  for(const [k,v] of a)hit+=Math.min(v,b.get(k)||0);
  return 2*hit/(ta+tb);
}
function overlapStats(a:Map<string,number>,b:Map<string,number>){
  const ta=mapTotal(a),tb=mapTotal(b);
  if(!ta||!tb)return {hit:0,dice:0,containment:0};
  let hit=0;
  for(const [k,v] of a)hit+=Math.min(v,b.get(k)||0);
  return {hit,dice:2*hit/(ta+tb),containment:hit/Math.min(ta,tb)};
}
function titleSimilarity(a:string,b:string){
  const x=norm(a),y=norm(b);
  if(!x||!y)return 0;
  if(x===y)return 1;
  return dice(bigrams(a),bigrams(b));
}
function normOrd(raw:string){
  if(/^\d+$/.test(raw))return String(Number(raw));
  return raw.split('').map(c=>CN_NUM[c]??c).join('');
}
function extractOrdinals(text:string){
  const s=text.normalize('NFKC'),out=new Map<string,string>();
  const ord=/第([零〇一二两三四五六七八九十\d]+)([次轮场回合])/i.exec(s);
  if(ord)out.set('seq:'+ord[2],'第'+normOrd(ord[1])+ord[2]);
  const battle=/([初首一二三四五六七八九十])战/.exec(s);
  if(battle)out.set('battle',normOrd(battle[1])+'战');
  const part=/\b(?:part|p)\s*(\d+)\b/i.exec(s);
  if(part)out.set('part','Part '+Number(part[1]));
  const half=/([上中下前后])[篇卷部]/.exec(s);
  if(half)out.set('half',half[1]+half[0].slice(-1));
  return out;
}
function extractStage(r:OriginalEvent){
  const s=(r.source+' '+r.title).normalize('NFKC');
  const v=/(?:^|[^\d])v?(\d{1,3})\.(\d{1,3})(?![\d.])/i.exec(s);
  if(v)return 'v'+Number(v[1])+'.'+Number(v[2]);
  const ch=/(?:第([零〇一二两三四五六七八九十百千万\d]+)[章回幕]|(?:chapter|episode|act)\s*(\d+))/i.exec(s);
  if(ch)return 'ch'+normOrd(ch[1]||ch[2]);
  return '';
}
function extractLocation(r:OriginalEvent){
  const s=stripRoute(r.summary).normalize('NFKC');
  const labeled=/(?:地点|位置|location)[：:]\s*([^\s，。；,;\n]{2,16})/i.exec(s);
  if(labeled)return labeled[1];
  const phrase=/(?:于|在)([\p{Script=Han}]{2,8})(?:爆发|发生|举行|开战|决战|相遇|落成)/u.exec(s);
  return phrase?.[1]||'';
}
function outcomePolarity(r:OriginalEvent){
  const lines=stripRoute(r.summary).split('\n').filter(Boolean);
  const tail=(lines.at(-1)||'').slice(-80);
  const pos=POS_RESULT.test(tail),neg=NEG_RESULT.test(tail);
  return pos&&!neg?'pos':neg&&!pos?'neg':'';
}
function detectConflict(a:OriginalEvent,b:OriginalEvent,stageA:string,stageB:string):CanonicalEvent['conflicts'][number]|null{
  if(stageA&&stageB&&stageA!==stageB){
    return {field:'stage',values:[stageA,stageB],note:'所属章节或阶段不同，未合并'};
  }
  const oa=extractOrdinals(a.title),ob=extractOrdinals(b.title);
  for(const [k,va] of oa){
    const vb=ob.get(k);
    if(vb&&vb!==va)return {field:'ordinal',values:[va,vb],note:'序号或分篇标记不同，未合并'};
  }
  const la=extractLocation(a),lb=extractLocation(b);
  if(la&&lb&&la!==lb)return {field:'location',values:[la,lb],note:'事件地点不同，未合并'};
  const pa=outcomePolarity(a),pb=outcomePolarity(b);
  if(pa&&pb&&pa!==pb){
    return {field:'result',values:[stripRoute(a.summary).slice(-40),stripRoute(b.summary).slice(-40)],note:'事件结果存在互斥表述，未合并'};
  }
  return null;
}
function isProfileRow(r:OriginalEvent,heading=''){
  const k=r.story?.kind;
  if(k!=='past'&&k!=='unknown')return false;
  if(PROFILE_RE.test(r.source+' '+heading+' '+r.title))return true;
  if(r.story?.reason&&PROFILE_REASON_RE.test(r.story.reason))return true;
  return PROFILE_HEAD_RE.test(stripRoute(r.summary).slice(0,160));
}
function parseSource(source:string){
  const m=/^(.+?)\s*·\s*#([^\s·]+)(?:\s*·\s*第\s*(\d+)\s*段)?$/.exec(source||'');
  if(!m)return {};
  return {book:m[1],uid:m[2],...(m[3]?{part:Number(m[3])}:{})};
}
function primaryScore(r:OriginalEvent,heading=''){
  let score=0;
  if(r.story?.kind==='main')score+=1000;
  if(r.story?.manual)score+=200;
  if(!OVERVIEW_RE.test(r.source+' '+heading+' '+r.title))score+=500;
  if(!isProfileRow(r,heading))score+=300;
  score+=Math.min(stripRoute(r.summary).length,4000)/10;
  return score;
}
function nameTokens(text:string){
  const s=text.normalize('NFKC').replace(PROFILE_RE,' ');
  const tokens=s.match(/[\p{Script=Han}]{2,6}|[A-Za-z]{3,16}/gu)||[];
  return tokens.filter(t=>!STOP_BIGRAMS.has(t)&&!/^(?:第.+段|主线|支线|往事|人物|角色|档案|世界书)$/.test(t));
}

export function reconcileEvents(rows:OriginalEvent[],opts?:{onDrop?:(d:DropRecord)=>void;headings?:ReadonlyMap<string,string>}):CanonicalEvent[]{
  const n=rows.length;
  const profiles=new Set<number>();
  const headings=rows.map(r=>opts?.headings?.get(r.id)||'');
  const isFiction=rows.map(r=>(r.story?r.story.kind:classifyStory(r).kind)==='fiction');
  const normTitles=rows.map(r=>norm(r.title));
  const titleGrams=rows.map(r=>bigrams(r.title));
  const stages=rows.map(extractStage);
  const sumGrams=rows.map(r=>bigrams(stripRoute(r.summary),true));
  const fullGrams=rows.map(r=>bigrams(r.title+' '+stripRoute(r.summary),true));
  const fullTotals=fullGrams.map(mapTotal);
  const parent=rows.map((_,i)=>i);
  const find=(x:number):number=>parent[x]===x?x:(parent[x]=find(parent[x]));
  const unite=(a:number,b:number)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent[rb]=ra;};
  const conflictMap=new Map<number,CanonicalEvent['conflicts']>();
  const addConflict=(i:number,c:CanonicalEvent['conflicts'][number])=>{
    const list=conflictMap.get(i)||[];
    if(!list.some(x=>x.field===c.field&&x.values.join('|')===c.values.join('|')))list.push(c);
    conflictMap.set(i,list);
  };

  for(let i=0;i<n;i++)if(isProfileRow(rows[i],headings[i]))profiles.add(i);

  // Inverted index on title bigrams (and exact normalized 1-char titles) to avoid O(N^2) scans.
  const titleIndex=new Map<string,number[]>();
  const exactIndex=new Map<string,number[]>();
  for(let i=0;i<n;i++){
    if(profiles.has(i))continue;
    const nt=normTitles[i];
    if(!nt)continue;
    if(nt.length===1){
      const list=exactIndex.get(nt)||[];list.push(i);exactIndex.set(nt,list);
      continue;
    }
    for(const g of titleGrams[i].keys()){
      const list=titleIndex.get(g)||[];list.push(i);titleIndex.set(g,list);
    }
  }
  const seenPairs=new Set<number>();
  const comparePair=(i:number,j:number)=>{
    if(i>j){const t=i;i=j;j=t;}
    if(i===j||rows[i].id===rows[j].id||isFiction[i]!==isFiction[j])return;
    const key=i*n+j;
    if(seenPairs.has(key))return;
    seenPairs.add(key);
    const tSim=normTitles[i]===normTitles[j]?1:dice(titleGrams[i],titleGrams[j]);
    if(tSim<0.72)return;
    const conflict=detectConflict(rows[i],rows[j],stages[i],stages[j]);
    if(conflict){
      addConflict(i,conflict);
      addConflict(j,conflict);
      return;
    }
    const sameStage=!!stages[i]&&stages[i]===stages[j];
    const sStats=overlapStats(sumGrams[i],sumGrams[j]);
    if(!sameStage&&sStats.dice<0.25)return;
    unite(i,j);
  };
  for(const bucket of exactIndex.values()){
    for(let a=0;a<bucket.length;a++)for(let b=a+1;b<bucket.length;b++)comparePair(bucket[a],bucket[b]);
  }
  for(const bucket of titleIndex.values()){
    if(bucket.length<2)continue;
    for(let a=0;a<bucket.length;a++)for(let b=a+1;b<bucket.length;b++)comparePair(bucket[a],bucket[b]);
  }

  const groups=new Map<number,number[]>();
  for(let i=0;i<n;i++){
    const root=profiles.has(i)?i:find(i);
    const list=groups.get(root)||[];
    list.push(i);
    groups.set(root,list);
  }

  const canonical:CanonicalEvent[]=[];
  const canonicalRoots:number[]=[];
  const primaryIndices:number[]=[];
  for(const [root,members] of groups){
    const ranked=members.slice().sort((a,b)=>primaryScore(rows[b],headings[b])-primaryScore(rows[a],headings[a])||a-b);
    const primaryIdx=ranked[0],primary=rows[primaryIdx];
    const sources=ranked.map(i=>rows[i]);
    const corroboratingRefs:CanonicalEvent['corroboratingRefs']=[];
    const conflicts:CanonicalEvent['conflicts']=[];
    for(const i of ranked){
      for(const c of conflictMap.get(i)||[]){
        if(!conflicts.some(x=>x.field===c.field&&x.values.join('|')===c.values.join('|')))conflicts.push(c);
      }
      if(i===primaryIdx)continue;
      const r=rows[i];
      corroboratingRefs.push({id:r.id,source:r.source,title:r.title,...(r.story?.kind?{kind:r.story.kind}:{})});
      opts?.onDrop?.({
        stage:'reconcile',code:'reconciled_duplicate',title:r.title,
        detail:'与「'+primary.title+'」('+primary.id+') 归并为同一规范事件',
        id:r.id,...parseSource(r.source),
      });
    }
    const eligible=primary.story?primary.story.kind==='main':!isFiction[primaryIdx];
    canonical.push({id:primary.id,primary,sources,corroboratingRefs,conflicts,linkedProfileIds:[],eligible});
    canonicalRoots.push(root);
    primaryIndices.push(primaryIdx);
  }

  // Link character profile clues to matching main canonical events without pulling profiles into main order.
  if(profiles.size){
    const mainGramIndex=new Map<string,number[]>();
    const mainTexts=new Map<number,string>();
    const mainTitleTokens=new Map<number,string[]>();
    for(let k=0;k<canonical.length;k++){
      if(profiles.has(canonicalRoots[k])||canonical[k].primary.story?.kind!=='main')continue;
      const pMain=primaryIndices[k];
      mainTexts.set(k,norm(canonical[k].primary.title+stripRoute(canonical[k].primary.summary)));
      mainTitleTokens.set(k,nameTokens(canonical[k].primary.title));
      for(const g of fullGrams[pMain].keys()){
        const list=mainGramIndex.get(g)||[];list.push(k);mainGramIndex.set(g,list);
      }
    }
    for(const pIdx of profiles){
      const p=rows[pIdx];
      const pText=norm(p.title+stripRoute(p.summary));
      const pHead=stripRoute(p.summary).slice(0,160);
      const pNames=nameTokens(p.source+' '+headings[pIdx]+' '+p.title+(PROFILE_HEAD_RE.test(pHead)?' '+pHead.split('\n')[0]:''));
      const counts=new Map<number,number>();
      for(const [g,pv] of fullGrams[pIdx]){
        const bucket=mainGramIndex.get(g);
        if(!bucket)continue;
        for(const k of bucket){
          const mv=fullGrams[primaryIndices[k]].get(g)||0;
          counts.set(k,(counts.get(k)||0)+Math.min(pv,mv));
        }
      }
      for(const [k,hit] of counts){
        if(hit<3)continue;
        const ev=canonical[k];
        const pMain=primaryIndices[k];
        if(isFiction[pIdx]!==isFiction[pMain])continue;
        const ta=fullTotals[pIdx],tb=fullTotals[pMain];
        if(!ta||!tb)continue;
        const score=Math.max(2*hit/(ta+tb),Math.min(ta,tb)>=6?hit/Math.min(ta,tb):0);
        if(score<0.25)continue;
        const mainText=mainTexts.get(k)!;
        const tSim=normTitles[pIdx]===normTitles[pMain]?1:dice(titleGrams[pIdx],titleGrams[pMain]);
        const mTitles=mainTitleTokens.get(k)!;
        const titleLinked=tSim>=0.3||mTitles.some(t=>t.length>=2&&pText.includes(norm(t)))||pNames.some(t=>t.length>=2&&mainText.includes(norm(t)));
        if(!titleLinked)continue;
        if(!ev.linkedProfileIds.includes(p.id))ev.linkedProfileIds.push(p.id);
        if(!ev.corroboratingRefs.some(c=>c.id===p.id))
          ev.corroboratingRefs.push({id:p.id,source:p.source,title:p.title,kind:'profile_clue'});
      }
    }
  }
  return canonical;
}
