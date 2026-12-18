import { alignStory, tag } from './alignment';
import { comparisonData } from './comparison';
import { alignmentEvidence, buildOverview, type OverviewData } from './overview-model';
import type { AlignmentMark } from '../runtime/alignment-marks';
import type { GEdge, GNode, GraphData } from './graph';

export interface Projection {
  originalId:string;
  rank?:number;
  kind:'match'|'partial'|'diverged'|'guess';
  guess?:boolean;
  label:string;
  reason:string;
  impact?:string;
}

export function causeLabel(note?:string){
  if(/^AI\s*推定/u.test(note||''))return 'AI 推定前因';
  if(/^手动/u.test(note||''))return '手动前因';
  return '资料前因';
}

/** A scene may line up with many actual occurrences. Choose one visible
 * representative for each end of a saved reference, never a cross product.
 * The direction of an original reference survives a reordering in play. */
export function originalLinks(track:GraphData,data:OverviewData){
  const byRef=new Map<string,GNode[]>();
  const byId=new Map(track.nodes.map(n=>[n.id,n]));
  for(const n of track.nodes){
    if(!n.projection||n.projection.kind==='guess')continue;
    const {originalId}=n.projection;
    if(!byRef.has(originalId))byRef.set(originalId,[]);
    byRef.get(originalId)!.push(n);
  }
  for(const lane of data.lanes)if(lane.id==='fixed'){
    for(const ref of lane.nodes){
      if(!ref.originalId&&!ref.id.startsWith('ref:'))continue;
      const n=byId.get('pack:'+(ref.originalId??ref.id.slice(4)));
      if(n&&!n.projection)byRef.set(ref.id,[n]);
    }
  }
  for(const nodes of byRef.values())nodes.sort((a,b)=>a.tick-b.tick);
  const key=(e:GEdge)=>JSON.stringify([e.from,e.to]);
  const seen=new Set(track.edges.map(key));
  for(const e of data.edges){
    if(e.kind!=='enables'||e.from===e.to)continue;
    const left=byRef.get(e.from),right=byRef.get(e.to);
    if(!left||!right)continue;
    const b=right.find(n=>n.tick>=left[0].tick)??right[0];
    let a=left[0];
    for(const n of left)if(n.tick<=b.tick)a=n;
    if(!a.projection&&!b.projection)continue;
    const edge={...e,from:a.id,to:b.id};
    if(!seen.has(key(edge))){
      seen.add(key(edge));
      track.edges.push(edge);
    }
  }
}

/** Only a visual guide. These lines never enter GraphData.edges, selection
 * evidence or the game's causal graph. Do not bridge a missing rank. */
export function sequenceGuides(track:GraphData):GEdge[]{
  const first=new Map<number,GNode>();
  for(const n of track.nodes){
    if(n.projection?.kind==='guess')continue;
    const rank=n.projection?.rank;
    if(rank&&(!first.has(rank)||n.tick<first.get(rank)!.tick))first.set(rank,n);
  }
  const ranked=new Map(track.nodes.map(n=>[n.id,n.projection?.kind==='guess'?undefined:n.projection?.rank]));
  const linked=new Set<number>();
  for(const e of track.edges){
    const a=ranked.get(e.from),b=ranked.get(e.to);
    if(a&&b&&Math.abs(a-b)===1)linked.add(Math.min(a,b));
  }
  const guides:GEdge[]=[];
  for(const [rank,n] of first){
    const next=first.get(rank+1);
    if(next&&!linked.has(rank))guides.push({from:n.id,to:next.id,kind:'precedes'});
  }
  return guides;
}

/** Read-only count of 0-cost local guesses available for the current comparison snapshot. */
export function countLocalGuesses(pack:GraphData,current:GraphData,read?:(data:OverviewData)=>AlignmentMark[]):number{
  if(!pack.order&&!pack.overview?.lanes.some(l=>l.id==='order'))return 0;
  const [,below]=comparisonData(pack,current,'');
  const data=buildOverview(pack,current,'compare');
  const {columns}=alignStory(data,alignmentEvidence(pack,current,data),read?.(data)||[],true);
  const played=new Map(below.nodes.map(n=>[n.id,n]));
  const fixed=new Set(data.lanes.filter(l=>l.side==='pack'&&l.id==='fixed').flatMap(l=>l.nodes.map(n=>n.id)));
  const seen=new Set<string>();
  for(const {original,links} of columns){
    if(!original || fixed.has(original.id) || (!original.rank&&!original.id.startsWith('ref:')))continue;
    for(const link of links){
      if(link.unclear || link.kind!=='guess')continue;
      const play=played.get(link.play.id);
      if(!play || play.inProgress)continue;
      seen.add(JSON.stringify([original.id,play.id]));
    }
  }
  return seen.size;
}

/** The graph borrows coordinates, never dates. Build once per panel snapshot.
 * Use columns (not just the preferred link) to retain multi-scene digests.
 * No projection enters the calendar, story progress, or either causal graph. */
export function projectedTracks(pack:GraphData,current:GraphData,read?:(data:OverviewData)=>AlignmentMark[],includeGuesses=false){
  const tracks=comparisonData(pack,current,'');
  if(!pack.order&&!pack.overview?.lanes.some(l=>l.id==='order'))return tracks;
  const [above,below]=tracks;
  const data=buildOverview(pack,current,'compare');
  const {columns}=alignStory(data,alignmentEvidence(pack,current,data),read?.(data)||[],includeGuesses);
  const played=new Map(below.nodes.map(n=>[n.id,n]));
  const fixed=new Set(data.lanes.filter(l=>l.side==='pack'&&l.id==='fixed').flatMap(l=>l.nodes.map(n=>n.id)));
  const phases={done:'已推进',before:'起点前',next:'下一幕',pending:'待推进'};
  const seen=new Set<string>();
  for(const {original,links} of columns){
    if(!original || fixed.has(original.id) || (!original.rank&&!original.id.startsWith('ref:')))continue;
    for(const link of links){
      const {kind,reason,impact}=link;
      const isGuess=includeGuesses&&kind==='guess';
      if(link.unclear || (!isGuess && kind!=='match'&&kind!=='partial'&&kind!=='diverged'))continue;
      const play=played.get(link.play.id);
      if(!play || play.inProgress)continue;
      // Use a third namespace. Neither a raw pack ID nor a title identifies a match.
      const id='projection:'+JSON.stringify([original.id,play.id]);
      if(seen.has(id))continue;
      seen.add(id);
      const {rank,phase,title,summary,source}=original;
      const state=phase?phases[phase]:'补充资料';
      const label=isGuess?'本地推测 · 推测对应':(link.manual?'手动':link.ai?'AI':'本局记录')+' · '+tag[kind];
      const short=isGuess?'本地推测 · 借本局时间':label+' · 借本局时间';
      const when=isGuess
        ? state+' · 本地免费推测（0 费用，未经 AI 核实）。借用本局时间定位 · '+play.when
        : state+' · 原作日期未定。借用本局时间定位 · '+play.when;
      above.nodes.push({
        id,title:(rank?'第 '+rank+' 幕':'补充')+' · '+title,summary,lane:'FREE',
        tick:play.tick,tickHi:play.tickHi,
        short,
        when,
        detail:source?[source]:[],
        projection:isGuess
          ? {originalId:original.id,rank,kind:'guess',guess:true,label,reason,impact}
          : {originalId:original.id,rank,kind,label,reason,impact},
        paired:[play.id],
      });
      (play.paired??=[]).push(id);
    }
  }
  originalLinks(above,data);
  return tracks;
}
