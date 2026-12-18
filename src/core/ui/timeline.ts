// What the timeline window shows for the game in play: the pack's canon and this game's actual history, with "now",
// the scene's frame, the events the player focused and what can be re-analysed. Every host's timeline window reads it.
import {fixedDate} from '../runtime/original-order';
import {playerIdentitySource} from '../runtime/player-identity';
import {storyLabels} from '../runtime/story-class';
import {formatTick} from '../domain/time';
import type { WorldState } from '../domain/reducer';
import type { CanonEngine } from '../runtime/engine';
import type { CampaignData } from '../runtime/types';
import { currentGraph, packGraph, type GraphData } from './graph';
import { enactedEdges, packOverview } from './overview-model';

/** A card's clock describes the reply, not a remembered scene. Keep this
 * overlay on the display graph and preserve the ledger's chronological order. */
function historicalClocks(cur:GraphData,engine:CanonEngine,camp:CampaignData,state:WorldState){
  const floors=new Map(camp.manifest.map((m,i)=>[m.messageId,i]));
  const flashbacks=new Set(engine.current?.replay.applied.filter(a=>a.interp.flashback).map(a=>a.index));
  const times=new Map<number,number|null>(),byOccurrence=new Map<string,number>();
  for(const r of camp.ledgerRecords){
    if(!r.occurrences?.length)continue;
    const ref=r.sourceRefs.find(x=>camp.manifest[floors.get(x.messageId)??-1]?.role==='gm');
    if(!ref)continue;
    const i=floors.get(ref.messageId)!,m=camp.manifest[i];
    if(flashbacks.has(i)||ref.variantId!==m.variantId||ref.contentHash!==m.contentHash)continue;
    if(!times.has(i))times.set(i,engine.cardTick(i));
    const t=times.get(i);
    if(t==null)continue;
    for(const o of r.occurrences)if(!o.undated&&['gm','player'].includes(o.origin)&&
      Math.abs(t-o.time.lo)<=180&&Math.abs(t-o.time.hi)<=180)byOccurrence.set(o.occurrenceId,t);
  }
  if(!byOccurrence.size)return;
  const rows=cur.nodes.filter(n=>{
    if(n.masked||n.frame)return false;
    // Settled pack events are fixed at their actual time on the play track.
    if(n.lane!=='RUNTIME')return !!n.actual&&(n.status==='occurred'||n.status==='diverged');
    return n.members?.length&&n.members.every(id=>{
      const o=state.occurrences.get(id);
      return o&&!o.undated&&(o.origin==='gm'||o.origin==='player');
    });
  }).map(n=>{
    const base=n.actual?.tick??n.tick;
    const ticks=n.members?.map(id=>byOccurrence.get(id));
    const card=ticks?.length&&ticks.every(t=>t!=null)?{lo:Math.min(...ticks),hi:Math.max(...ticks)}:undefined;
    return {n,base,card,tick:card?.lo??base};
  }).sort((a,b)=>a.base-b.base);
  if(!rows.some(r=>r.card))return;

  // Resolve early overrides left to right, then late ones right to left.
  // Each rollback can invalidate its neighbour in the same direction. Keep
  // consistent blocks shifted together, even if they pass an old estimate.
  for(let i=1;i<rows.length;i++){
    const r=rows[i];
    if(r.tick<r.base&&r.tick<rows[i-1].tick)r.tick=r.base;
  }
  for(let i=rows.length-2;i>=0;i--){
    const r=rows[i];
    if(r.tick>r.base&&r.tick>rows[i+1].tick)r.tick=r.base;
  }
  for(const {n,card,tick} of rows){
    if(n.lane!=='RUNTIME')continue;
    const estimate='编年史估计 '+n.when;
    if(!card||tick!==card.lo){
      const why=card?'原卡回合时刻 '+formatTick(card.lo,cur.origin)+' 会使经历倒序，沿用':'';
      n.detail=[...(n.detail||[]),why+estimate];
      continue;
    }
    n.detail=[...(n.detail||[]),'原卡回合时刻 · '+estimate];
    n.tick=tick;n.tickHi=card.hi;
    n.short=n.when=formatTick(tick,cur.origin)+(card.hi===tick?'':' – '+formatTick(card.hi,cur.origin));
  }
}

export function timelineData(engine: CanonEngine): { pack: GraphData | null; current: GraphData | null; spoilers: boolean; digested?: boolean } {
  const src = (() => { try { return engine.graphSource(); } catch { return null; } })();
  const camp = engine.campaign();
  const spoilers = !!camp?.uiPreferences.spoilers;
  if (!src) return { pack: null, current: null, spoilers };
  const now = src.state ? (engine.storyNow() ?? src.state.clock.lo) : null;
  const pg = packGraph(src.pack, src.origin); pg.nowTick = now;
  const original=new Map(camp?.originalLine?.map(r=>[r.id,r]));
  if(camp?.originalOrder){
    const {ids,startId}=camp.originalOrder, progress=engine.originalProgress();
    // An inferred date in the reversible calendar isn't a deadline. A separate
    // horizontal strip keeps order visible without inventing points on the clock.
    pg.order={start:ids.indexOf(startId),at:progress?.at??ids.indexOf(startId),
      scenes:ids.map(id=>{
        const row=original.get(id);
        return {title:row?.title||'缺少原作参考',summary:row?.summary||'',source:row?.source||'',
          cause:row?.causeId?original.get(row.causeId)?.title:undefined};
      })};
  }
  if(original.size)pg.overview=packOverview(pg,original,camp?.originalOrder,camp?.originalEdges);
  for(const r of original.values()){
    if(r.story?.kind==='fiction'||pg.order&&(!fixedDate(r)||r.story&&r.story.kind!=='main'))continue;
    const when=formatTick(r.tick,src.origin);
    const cause=r.causeId?original.get(r.causeId):undefined;
    const linked=cause&&(!cause.story||cause.story.kind==='main')&&(!pg.order||fixedDate(cause))&&cause.tick<r.tick&&cause.id!==r.id;
    if(linked)pg.edges.push({from:cause.id,to:r.id,kind:'enables',note:r.causeNote});
    const label=r.story&&r.story.kind!=='main'?storyLabels[r.story.kind]+' · 仅供参考 · ':'';
    pg.nodes.push({id:r.id,title:r.title,lane:'FREE',tick:r.tick,when,short:label+when,summary:r.summary,
      detail:['世界书原作参考 · 不代表本局已发生',r.source,r.timeNote,...(r.editNote?[r.editNote]:[]),...(linked?['前因 · '+cause.title+' · '+(r.causeNote||'')]:[])]});
  }
  const idx = engine.current?.index;
  const player = idx?.playerId ?? (typeof engine.playerProfile === 'function' ? engine.playerProfile()?.profile.playerId : null) ?? null;
  const viewer = idx || player ? { index: idx, player, playerSource: idx ? playerIdentitySource(idx) : null } : undefined;
  const cur = src.state ? currentGraph(src.pack, src.state, src.origin, spoilers, engine.digestGroups(), viewer) : null;
  if(cur&&pg.overview&&pg.order&&camp?.originalOrder&&engine.current){
    const groups: {from:string;to:string[]}[]=[];
    pg.overview.edges.push(...enactedEdges(original,camp.originalOrder,pg.order,engine.current.replay,cur,groups));
    if(groups.length)pg.overview.enactedGroups=groups;
  }
  if (cur && now !== null) cur.nowTick = now;
  if(cur&&camp&&src.state&&typeof engine.cardTick==='function')historicalClocks(cur,engine,camp,src.state);
  if (cur && camp) {
    const floorOfMsg = new Map(camp.manifest.map((m, i) => [m.messageId, i]));
    const occFloor = new Map<string, number>();
    const packFloor = new Map<string, number>();
    for (const r of camp.ledgerRecords) {
      const ref = r.sourceRefs.find(x => floorOfMsg.has(x.messageId));
      const fl = ref ? floorOfMsg.get(ref.messageId) : undefined;
      if (fl === undefined) continue;
      for (const o of r.occurrences || []) {
        if (!occFloor.has(o.occurrenceId)) occFloor.set(o.occurrenceId, fl);
        if (o.packEventId && !packFloor.has(o.packEventId)) packFloor.set(o.packEventId, fl);
      }
      for (const id of r.eventOccurrenceIds || []) if (!occFloor.has(id)) occFloor.set(id, fl);
      if (r.packEventId && !packFloor.has(r.packEventId)) packFloor.set(r.packEventId, fl);
    }
    for (const n of cur.nodes) {
      const fl = n.members?.map(id => occFloor.get(id)).find(x => x !== undefined) ?? occFloor.get(n.id) ?? packFloor.get(n.id);
      if (fl !== undefined) n.floor = fl;
    }
  }
  const frameNow = (() => { try { return engine.sceneFrameNow(); } catch { return null; } })();
  if (cur?.frames && frameNow) cur.frames.now = frameNow;
  if (cur) { const f = engine.focusEvents(); for (const n of cur.nodes) if (f.has(n.id) && (n.status === 'future' || n.status === 'pending')) { n.focused = true; n.title = '★ ' + n.title; } }
  if (cur) for (const n of cur.nodes) if (n.members && engine.occurrenceSources(n.members).length) n.reanalyzable = true;
  if (cur) for (const n of cur.nodes) if ((n.status === 'occurred' || n.status === 'diverged' || n.status === 'omitted') && (n.afterStory || engine.reanalyzableSource(n.id))) n.reanalyzable = true;
  return { pack: pg, current: cur, spoilers, digested: !!camp?.eventDigest };
}
