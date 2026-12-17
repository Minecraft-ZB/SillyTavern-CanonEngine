import type { OverviewData, OverviewNode } from './overview-model';
import type { AlignmentMark } from '../runtime/alignment-marks';
import { suggestAlignments } from './alignment-suggest';

export type Evidence={originalId:string;playId?:string;kind:'match'|'diverged'|'omitted';reason:string};
export type LinkKind='match'|'partial'|'diverged'|'guess'|'aside'|'unknown';
export interface PlayLink {
  play: OverviewNode;
  original?: OverviewNode;
  index: number;
  kind: LinkKind;
  reason: string;
  impact?:string;
  manual?: boolean;
  ai?:boolean;
  unclear?:boolean;
}
export interface Column {
  original?:OverviewNode;
  links:PlayLink[];
  kind:LinkKind|'omitted'|'empty';
  omitted?:string;
}
export const nameOf=(n:OverviewNode)=>n.rank?'第 '+n.rank+' 幕':n.title;
export const tag={match:'已对应',partial:'局部改写',diverged:'偏离原作',omitted:'未发生',guess:'推测对应',aside:'本局插曲',unknown:'待核对',empty:'暂无对应'};

/** Independent of the model/clock. Never advance a step, even on a verified match.
 * Consolidate the events of a scene; gaps occupy their own space, not an invented match. */
export function alignStory(data:OverviewData,evidence:Evidence[],manual:AlignmentMark[],includeGuesses=true){
  const packs=data.lanes.filter(l=>l.side==='pack');
  const originals=packs.flatMap(l=>l.nodes);
  const refs=new Map(originals.map(n=>[n.id,n]));
  const order=packs.find(l=>l.id==='order')?.nodes||[];
  const next=order.find(n=>n.phase==='next');
  const played=data.lanes.filter(l=>l.side==='current').flatMap(l=>l.nodes);
  const byPlay=new Map(played.map(n=>[n.id,n]));
  const fixed=new Map<string,PlayLink>();
  const also=new Map<string,PlayLink[]>();
  const omitted=new Map<string,string>();
  const indices=new Map(played.map((n,i)=>[n.id,i+1]));
  function set(id:string,kind:LinkKind,reason:string,originalId?:string,hand=false,impact?:string){
    const play=byPlay.get(id),original=originalId?refs.get(originalId):undefined;
    if(!play||(originalId&&!original))return;
    const link={play,original,index:indices.get(id)!,reason,kind,manual:hand,impact};
    const prev=fixed.get(id);
    if(hand)also.delete(id);
    else if(prev&&prev.original!==original){
      // A digest can provide evidence for two distinct scenes. Present both
      // associations without multiplying actual events or swallowing a divergence.
      const extra=also.get(id)||[];
      const prefer=kind==='diverged'||prev.kind!=='diverged'&&!!original?.rank;
      const other=prefer?prev:link;
      if(!extra.some(l=>l.original===other.original))extra.push(other);
      also.set(id,extra);
      if(!prefer)return;
    }
    fixed.set(id,link);
  }
  for(const e of evidence){
    if(e.kind==='omitted')omitted.set(e.originalId,e.reason);
    else if(e.playId)set(e.playId,e.kind,e.reason,e.originalId);
  }
  // Never override primary evidence with model output. An explicit player
  // correction takes precedence, including after a new AI check.
  for(const m of manual){
    if(!('aiReason' in m))continue;
    const play=byPlay.get(m.playId);
    if(!play || fixed.has(m.playId))continue;
    const unclear=m.kind==='uncertain';
    const original=m.originalId?refs.get(m.originalId):undefined;
    if(!unclear&&m.kind!=='aside'&&!original)continue;
    fixed.set(m.playId,{play,index:indices.get(m.playId)!,original,kind:m.kind==='uncertain'?'unknown':m.kind,
      reason:m.aiReason,ai:true,unclear,impact:m.impact});
  }
  for(const m of manual)if(!('aiReason' in m))set(m.playId,m.kind,'本局手动标记 · '+tag[m.kind],m.originalId,true,m.impact);
  const past=order.filter(n=>n.phase==='before'||n.phase==='done');
  const pool=(data.lanes.find(l=>l.id==='play')?.nodes||[]).filter(n=>!fixed.has(n.id));
  if(includeGuesses&&past.length&&pool.length){
    const limit=new Map<string,number>();
    let high=Infinity,low=0;
    for(const n of played.slice().reverse()){
      high=fixed.get(n.id)?.original?.rank??high;
      limit.set(n.id,high);
    }
    const guesses=new Map(suggestAlignments(past,pool).map(g=>[g.playId,g]));
    for(const n of played){
      low=fixed.get(n.id)?.original?.rank??low;
      const g=guesses.get(n.id),rank=g&&refs.get(g.originalId)?.rank;
      if(g&&rank&&rank>=low&&rank<=limit.get(n.id)!&&!fixed.has(n.id))set(n.id,'guess',g.reason,g.originalId);
    }
  }
  const groups=new Map<string,PlayLink[]>();
  const before=new Map<string,PlayLink[]>();
  const links=played.map((n,i):PlayLink=>fixed.get(n.id)||
    {play:n,index:i+1,kind:'unknown',reason:'暂无可靠对应。可能是本局补充，也可能是尚未识别的原作剧情。'});
  const put=(m:Map<string,PlayLink[]>,id:string,l:PlayLink)=>{
    if(!m.has(id))m.set(id,[]);
    m.get(id)!.push(l);
  };
  // Attach a gap to its following match. Tail gaps are placed at the
  // boundary of the current story, without treating it as a completed step.
  let latest:PlayLink|undefined;
  for(const l of links)if(l.original)latest=l;
  const lastRank=latest?.original?.rank;
  const main=order.length?order:originals;
  const anchor=next&&(!lastRank||lastRank<next.rank!)?next.id:
    latest?.original&&main.includes(latest.original)?main[main.indexOf(latest.original)+1]?.id||'':'';
  let upcoming=anchor;
  for(let i=links.length-1;i>=0;i--){
    const l=links[i];
    if(l.original)upcoming=l.original.id;
    else put(before,upcoming,l);
  }
  for(const l of links)if(l.original){
    const set=[l,...(also.get(l.play.id)||[])];
    for(const item of set){
      if(set.length>1)item.reason+=' 同一条本局记录还涉及'+set.filter(x=>x!==item).map(x=>nameOf(x.original!)).join('、')+'。';
      put(groups,item.original!.id,item);
    }
  }
  const columns:Column[]=[];
  function gap(id:string){
    const items=before.get(id);
    if(!items)return;
    let prev:Column|undefined;
    for(const l of items.reverse()){
      if(!prev||prev.kind!==l.kind||!!prev.links[0].unclear!==!!l.unclear){prev={kind:l.kind,links:[]};columns.push(prev)}
      prev.links.push(l);
    }
  }
  function add(n:OverviewNode){
    gap(n.id);
    const list=groups.get(n.id)||[];
    const kind=list.some(x=>x.kind==='diverged')?'diverged':list.some(x=>x.kind==='partial')?'partial':list.some(x=>x.kind==='match')?'match':
      list.length?'guess':omitted.has(n.id)?'omitted':'empty';
    columns.push({original:n,links:list,kind,omitted:omitted.get(n.id)});
  }
  // In order mode keep supplementary references off the main axis unless
  // explicitly linked. They remain available in the picker and independent view.
  if(!latest&&!next)gap('');
  for(const n of main)add(n);
  if(latest||next)gap('');
  if(order.length)for(const n of originals)if(!n.rank&&(groups.has(n.id)||omitted.has(n.id)))add(n);
  const now=links.find(x=>x.play.now)||links.at(-1);
  const position=columns.findIndex(c=>!!now&&c.links.includes(now));
  const target=position>=0?position:Math.max(0,columns.findIndex(c=>c.original===next));
  const nearest=links.slice(0,now?.index).reverse().find(x=>x.original);
  const recent=nearest?columns.findIndex(c=>c.links.includes(nearest)):target;
  return {columns,originals,links,order,next,now,nearest,target,recent};
}
function hit(n:OverviewNode|undefined,q:string){
  return !!n&&[n.title,n.summary,n.source,n.caption,n.chapter,n.rank?'第'+n.rank+'幕':''].join(' ').toLowerCase().includes(q);
}
// A text hit and a change filter must refer to the same record in a mixed group.
export function matchingLink(c:Column,query:string,mode:string){
  const q=query.trim().toLowerCase();
  const eligible=(l:PlayLink)=>mode==='all'||l.kind===mode||mode==='unclear'&&l.unclear||mode==='impact'&&l.impact;
  if(!q)return c.links.find(eligible);
  return c.links.find(l=>eligible(l)&&(hit(l.play,q)||l.impact?.toLowerCase().includes(q)||l.reason.toLowerCase().includes(q)))||
    (hit(c.original,q)?c.links.find(eligible):undefined);
}
export function filterColumns(cols:Column[],query:string,mode:string){
  const q=query.trim().toLowerCase();
  if(!q&&mode==='all')return cols;
  return cols.filter(c=>c.links.length?matchingLink(c,q,mode):
    (mode==='all'||c.kind===mode||mode==='diverged'&&c.kind==='omitted')&&(!q||hit(c.original,q)));
}

