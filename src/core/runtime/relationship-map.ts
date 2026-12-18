import { playerIdentityId, playerIdentitySource } from './player-identity';
import { canonicalEntityId } from './canonical-entities';
import { normalizeName, pairKey } from '../domain/pack';
import { mergeRelation, type RelationBody, type WorldIndex } from '../domain/world-query';
import type { RelationChange, RelationView, Id, IdentityLinkMode, IdentityLinkSecrecy } from '../domain/types';
import { formatTick } from '../domain/time';
import type { HostPort, PanelRelation } from './host';
import type { ReplayResult } from './replay';
import type { Interpretation } from './types';
import { identityLinksView, playerVisible, relationsView, type IdentityLinkViewRow, type RelationSide, type RelationsViewData } from './views';
import { newId } from '../domain/util';

type Origin = Parameters<typeof relationsView>[3];
type OriginalRow = RelationsViewData['rows'][number];
export type RelationshipScope = 'story' | 'shared' | 'canon';
type Evidence = { count:number; recent:string[] };
export interface RelationHistoryStep {
  phase: 'past' | 'now' | 'later';
  source: 'pack' | 'persona' | 'play' | 'ui' | 'event' | 'panel';
  when: string | null;
  bond: string;
  why?: string;
  ended?: boolean;
  ab?: RelationSide;
  ba?: RelationSide;
  together?: string;
}
export interface IdentityLinkMeta {
  mode: IdentityLinkMode;
  secrecy: IdentityLinkSecrecy;
  knowerNames: string[];
  knowerRedacted?: boolean;
  note?: string;
  source: 'pack' | 'play' | 'ui' | 'persona';
}
export type MapRow = Omit<OriginalRow,'source'> & {
  source?:string;
  playerId?:Id;
  panel?:Omit<PanelRelation,'quote'> & { floor:number };
  shared?:Evidence;
  overlay?:boolean;
  history?:RelationHistoryStep[];
  identityLink?:IdentityLinkMeta;
};
export type RelationshipMap = { rows:MapRow[]; hidden:number };
type Snapshot = { floor:number; rows:PanelRelation[] };

/** Only the most recent complete snapshot in the currently replayed branch. No inactive swipes or pending drafts. */
export function latestPanel(host:HostPort, replay:ReplayResult):Snapshot | undefined {
  if(!host.selectedReply || !host.panelRelations) return;
  for(let i=replay.applied.length-1; i>=0; i--){
    const {index,interp}=replay.applied[i];
    if(interp.role!=='gm') continue;
    const text=host.selectedReply(index,interp);
    if(text===null) return; // wait for reconciliation instead of using a different variant
    const rows=host.panelRelations(text);
    if(rows.length) return {floor:index+1,rows};
  }
}

export function neutralBond(bond:string) {
  return /^(路人|陌生人?|未相识|不认识|无|未知|暂无|普通|无关系|无交集|未认识|none|unknown|strangers?|n\/?a|[-—?？]+)$/i.test(bond.trim());
}

function lastChanges(idx:WorldIndex) {
  const changes=new Map<string,RelationChange>();
  for(const c of idx.state.relations){
    if(c.event && idx.state.dispositions.get(c.event)?.recordId!==c.eventRecord) continue;
    changes.set(pairKey(...c.people),c);
  }
  return changes;
}

/** A shared record is evidence of involvement only. Avoid creating a clique from a large crowd. */
function sharedRecords(idx:WorldIndex,player:Id|undefined,origin:Origin,spoilers:boolean) {
  const shared=new Map<string,{ids:[Id,Id]; evidence:Evidence}>();
  const events=[...idx.state.occurrences.values()].filter(o=>o.origin==='player'||o.origin==='gm')
    .sort((a,b)=>b.time.lo-a.time.lo||b.seq-a.seq);
  for(const o of events){
    if(!spoilers){
      if(!playerVisible(idx,o.visibility,player)) continue;
      const record=idx.state.recordById.get(o.recordId);
      if(record && !playerVisible(idx,record.visibility,player)) continue;
    }
    const participants=!spoilers && o.anonymous ? o.affected : [...o.actors,...o.affected];
    const ids=[...new Set(participants)].filter(id=>idx.entityKind(id)==='person');
    if(ids.length<2) continue;
    const title=formatTick(o.time.lo,origin)+' · '+o.title;
    const add=(a:Id,b:Id)=>{
      const key=pairKey(a,b);
      let item=shared.get(key);
      if(!item) shared.set(key,item={ids:[a,b],evidence:{count:0,recent:[]}});
      item.evidence.count++;
      if(item.evidence.recent.length<3) item.evidence.recent.push(title);
    };
    if(ids.length>24){
      if(player && ids.includes(player)) for(const id of ids) if(id!==player) add(player,id);
    } else ids.forEach((a,i)=>ids.slice(i+1).forEach(b=>add(a,b)));
  }
  return shared;
}

function sidesOf(first:Id, views:RelationView[]) {
  const one=(v?:RelationView):RelationSide|undefined=>v ? { ...(v.address?.length ? { address:v.address } : {}), sees:v.sees } : undefined;
  const ab=one(views.find(v=>v.who===first)), ba=one(views.find(v=>v.who!==first));
  return { ...(ab ? { ab } : {}), ...(ba ? { ba } : {}) };
}

function sameSide(a?:RelationSide, b?:RelationSide) {
  return (a?.sees || '')===(b?.sees || '') && JSON.stringify(a?.address || [])===JSON.stringify(b?.address || []);
}

function sameHistoryStep(a:RelationHistoryStep, b:RelationHistoryStep) {
  return a.bond===b.bond
    && !!a.ended===!!b.ended
    && (a.together || '')===(b.together || '')
    && (a.why || '')===(b.why || '')
    && sameSide(a.ab,b.ab)
    && sameSide(a.ba,b.ba);
}

function dedupeSteps(steps:RelationHistoryStep[]) {
  const out:RelationHistoryStep[]=[];
  for(const step of steps){
    const prev=out[out.length-1];
    if(prev && sameHistoryStep(prev,step)) continue;
    out.push(step);
  }
  return out;
}

function hasUsefulHistory(steps:RelationHistoryStep[]) {
  return steps.length>1 || steps.some(s=>s.when!==null || s.phase==='later' || !!s.why);
}

/** Build the chronological evolution steps of a pair. Never leaks future canon stages when spoilers=false. */
export function buildRelationHistory(
  idx:WorldIndex,
  a:Id,
  b:Id,
  origin:Origin,
  spoilers:boolean,
  canonOnly:boolean,
):RelationHistoryStep[] {
  const key=pairKey(a,b);
  const packRel=idx.pack.relations.get(key);
  const eventTitle=(evId?:Id|null)=>evId ? idx.pack.events.get(evId)?.title || evId : null;
  const stageBody=(st:{ bond:string; views:RelationView[]; together?:string }):RelationBody=>({
    bond:st.bond,
    views:st.views,
    ...(st.together ? { together:st.together } : {}),
  });

  if(canonOnly){
    if(!packRel) return [];
    let current=-1;
    packRel.stages.forEach((st,i)=>{
      if(st.from_event===null ? i===0 : idx.state.dispositions.get(st.from_event)?.disposition==='occurred') current=i;
    });
    const reached:RelationHistoryStep[]=[];
    const later:RelationHistoryStep[]=[];
    packRel.stages.forEach((st,i)=>{
      if(i<=current){
        if(st.from_event===null){
          if(i!==0) return;
          reached.push({
            phase:'past',source:'pack',when:null,bond:st.bond,
            ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
            ...(st.together ? { together:st.together } : {}),
          });
        } else {
          const d=idx.state.dispositions.get(st.from_event);
          if(d?.disposition!=='occurred') return;
          const title=eventTitle(st.from_event);
          const when=title ? `${formatTick(d.tick,origin)} · ${title}` : formatTick(d.tick,origin);
          reached.push({
            phase:'past',source:'pack',when,bond:st.bond,
            ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
            ...(st.together ? { together:st.together } : {}),
          });
        }
      } else if(spoilers){
        later.push({
          phase:'later',source:'pack',when:eventTitle(st.from_event),bond:st.bond,
          ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
          ...(st.together ? { together:st.together } : {}),
        });
      }
    });
    const pastNow=dedupeSteps(reached);
    if(pastNow.length) pastNow[pastNow.length-1].phase='now';
    return [...pastNow,...dedupeSteps(later)];
  }

  const changes=idx.state.relations.filter(c=>pairKey(c.people[0],c.people[1])===key
    && (!c.event || idx.state.dispositions.get(c.event)?.recordId===c.eventRecord));
  const firstChangeSeq=changes.length ? changes[0].seq : Infinity;
  let body:RelationBody|null=null;
  const reached:RelationHistoryStep[]=[];

  if(packRel){
    for(let i=0; i<packRel.stages.length; i++){
      const st=packRel.stages[i];
      if(st.from_event===null){
        if(i===0){
          body=stageBody(st);
          reached.push({
            phase:'past',source:'pack',when:null,bond:st.bond,
            ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
            ...(st.together ? { together:st.together } : {}),
          });
        }
        continue;
      }
      const d=idx.state.dispositions.get(st.from_event);
      if(!d || d.seq>=firstChangeSeq) continue;
      if(d.disposition!=='occurred') break;
      body=stageBody(st);
      const title=eventTitle(st.from_event);
      const when=title ? `${formatTick(d.tick,origin)} · ${title}` : formatTick(d.tick,origin);
      reached.push({
        phase:'past',source:'pack',when,bond:st.bond,
        ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
        ...(st.together ? { together:st.together } : {}),
      });
    }
  }

  for(const c of changes){
    body=mergeRelation(body,c);
    if(c.removed || !body) continue;
    const source:RelationHistoryStep['source']=c.fromPanel ? 'panel' : c.source;
    const tickStr=formatTick(c.tick,origin);
    const evTitle=c.event ? eventTitle(c.event) : null;
    const when=evTitle ? `${tickStr} · ${evTitle}` : tickStr;
    const stageWhy=c.event ? packRel?.stages.find(s=>s.from_event===c.event)?.why?.trim() : undefined;
    const why=c.quote?.trim() || stageWhy || undefined;
    reached.push({
      phase:'past',source,when,bond:body.bond,
      ...(why ? { why } : {}),
      ...(body.ended ? { ended:true } : {}),
      ...sidesOf(a,body.views),
      ...(body.together ? { together:body.together } : {}),
    });
  }

  const pastNow=dedupeSteps(reached);
  if(pastNow.length && body) pastNow[pastNow.length-1].phase='now';

  const later:RelationHistoryStep[]=[];
  if(spoilers && packRel){
    for(let i=0; i<packRel.stages.length; i++){
      const st=packRel.stages[i];
      if(st.from_event===null ? i===0 : idx.state.dispositions.has(st.from_event)) continue;
      later.push({
        phase:'later',source:'pack',when:eventTitle(st.from_event),bond:st.bond,
        ...(st.why ? { why:st.why } : {}),...sidesOf(a,st.views),
        ...(st.together ? { together:st.together } : {}),
      });
    }
  }
  return [...pastNow,...dedupeSteps(later)];
}

export function relationshipMap(
  idx:WorldIndex,
  scope:RelationshipScope,
  spoilers:boolean,
  player?:Id,
  origin:Origin=null,
  snapshot?:Snapshot,
  previous:RelationChange[]=[],
  includeCanonBase=false,
):RelationshipMap {
  const makeIdLinkRow=(l:IdentityLinkViewRow):MapRow=>{
    const flip=!!player && l.b===player && l.a!==player;
    const ids:[Id,Id]=flip ? [l.b,l.a] : [l.a,l.b];
    const aName=flip ? l.bName : l.aName;
    const bName=flip ? l.aName : l.bName;
    const isDirectPlayer=!!player && (ids[0]===player || ids[1]===player);
    return {
      ids,
      a:aName,
      b:bName,
      ...(isDirectPlayer ? { player:true } : {}),
      playerId:player,
      state:'now',
      when:null,
      source:l.source,
      bond:l.note || '',
      identityLink:{
        mode:l.mode,
        secrecy:l.secrecy,
        knowerNames:l.knowerNames,
        ...(l.knowerRedacted ? { knowerRedacted:true } : {}),
        ...(l.note ? { note:l.note } : {}),
        source:l.source,
      },
    };
  };
  if(scope==='canon'){
    const view=relationsView(idx,spoilers,player,origin,true);
    const historyCache=new Map<string,RelationHistoryStep[]>();
    const rows:MapRow[]=view.rows.map(row=>{
      if(!row.ids) return row;
      const key=pairKey(...row.ids);
      let hist=historyCache.get(key);
      if(!hist){
        hist=buildRelationHistory(idx,row.ids[0],row.ids[1],origin,spoilers,true);
        historyCache.set(key,hist);
      }
      return hasUsefulHistory(hist) ? { ...row, history:hist } : row;
    });
    const seenLinks=new Set<string>();
    for(const l of identityLinksView(idx,spoilers,player)){
      const lk='idlink:'+pairKey(l.a,l.b);
      if(seenLinks.has(lk)) continue;
      seenLinks.add(lk);
      rows.push(makeIdLinkRow(l));
    }
    return { rows, hidden:view.hidden };
  }
  const shared=sharedRecords(idx,player,origin,spoilers);
  const rows=new Map<string,MapRow>();
  const base=(ids:[Id,Id])=>({ids,a:idx.entityName(ids[0]),b:idx.entityName(ids[1]),player:!!player&&ids.includes(player),playerId:player,state:'now' as const,when:null});
  if(scope==='shared'){
    for(const [key,{ids,evidence}] of shared) rows.set(key,{...base(ids),source:'shared',bond:'',shared:evidence});
  } else {
    const changes=lastChanges(idx);
    const allViewRows=relationsView(idx,false,player,origin).rows;
    for(const row of allViewRows){
      if(!row.ids || row.source==='pack') continue;
      const key=pairKey(...row.ids);
      rows.set(key,{...row,playerId:player,source:changes.get(key)?.fromPanel?'panel':row.source,shared:shared.get(key)?.evidence});
    }
    for(const {people:raw,bond} of previous.slice().reverse()){
      const people:[Id,Id]=[
        playerIdentityId(idx,canonicalEntityId(idx,raw[0])),
        playerIdentityId(idx,canonicalEntityId(idx,raw[1])),
      ];
      if(people[0]===people[1])continue;
      const key=pairKey(...people);
      if(!bond||rows.has(key)||changes.has(key)||!people.every(id=>idx.entityKind(id)==='person'))continue;
      rows.set(key,{...base(people),source:'play',bond:'原回复记录 · '+bond,shared:shared.get(key)?.evidence});
    }
    if(player && snapshot) for(const item of snapshot.rows){
      const {name,affinity,trust,bond}=item;
      const id=idx.whoOne(name,{exact:true,kind:'person'}) ?? 'panel:'+normalizeName(name);
      if(id===player || !normalizeName(name)) continue;
      const key=pairKey(player,id);
      if(changes.get(key)?.removed) continue;
      const panel={name,affinity,trust,bond,floor:snapshot.floor};
      const current=rows.get(key);
      if(current){
        current.panel=panel;
        if(current.source==='panel') current.bond=bond;
      } else {
        rows.set(key,{...base([player,id]),b:idx.entityExists(id)?idx.entityName(id):name,
          source:'panel',bond,panel,shared:shared.get(key)?.evidence});
      }
    }
    const appeared=new Set<Id>();
    for(const row of rows.values()){
      for(const id of row.ids || []){
        if(!id.startsWith('panel:') && idx.entityExists(id)) appeared.add(id);
      }
    }
    if(includeCanonBase){
      for(const row of allViewRows){
        if(!row.ids || row.source!=='pack' || row.state!=='now' || row.ended) continue;
        const [a,b]=row.ids;
        const key=pairKey(a,b);
        if(!appeared.has(a) || !appeared.has(b) || rows.has(key) || changes.get(key)?.removed) continue;
        const hist=buildRelationHistory(idx,a,b,origin,false,true);
        rows.set(key,{
          ...row,
          playerId:player,
          source:'pack',
          overlay:true,
          shared:shared.get(key)?.evidence,
          ...(hasUsefulHistory(hist) ? { history:hist } : {}),
        });
      }
    }
    const pset=new Set<Id>();
    for(const raw of [player ?? idx.playerId, playerIdentitySource(idx)]){
      if(!raw) continue;
      pset.add(raw);
      const canon=canonicalEntityId(idx,raw);
      pset.add(canon);
      pset.add(playerIdentityId(idx,canon));
    }
    const playerMind=new Set<Id>(pset);
    for(const pid of pset){
      for(const m of idx.mindClusterOf(pid)){
        playerMind.add(m);
        playerMind.add(playerIdentityId(idx,canonicalEntityId(idx,m)));
      }
    }
    const inPlayerMind=(id:Id)=>playerMind.has(id) || playerMind.has(canonicalEntityId(idx,id)) || playerMind.has(playerIdentityId(idx,canonicalEntityId(idx,id)));
    for(const l of identityLinksView(idx,spoilers,player)){
      const involvesPlayer=!!l.player || inPlayerMind(l.a) || inPlayerMind(l.b);
      const playerKnows=l.knowerIds.some(inPlayerMind);
      const bothAppeared=appeared.has(l.a) && appeared.has(l.b);
      if(l.source!=='pack' || involvesPlayer || playerKnows || bothAppeared){
        rows.set('idlink:'+pairKey(l.a,l.b),makeIdLinkRow(l));
      }
    }
    for(const row of rows.values()){
      if(row.overlay || row.identityLink || !row.ids || row.ids.some(id=>id.startsWith('panel:'))) continue;
      const hist=buildRelationHistory(idx,row.ids[0],row.ids[1],origin,spoilers,false);
      if(hasUsefulHistory(hist)) row.history=hist;
    }
  }
  return {rows:[...rows.values()].sort((a,b)=>Number(!a.player)-Number(!b.player)
    ||Number(!!a.overlay)-Number(!!b.overlay)
    ||Number(neutralBond(a.bond))-Number(neutralBond(b.bond))||(b.shared?.count||0)-(a.shared?.count||0)),hidden:0};
}

/** Supplement a newly accepted reply only. Never back-write old saves, scores, speculative ties or crowd membership. */
export function recordPanelRelations(idx:WorldIndex, interp:Interpretation, player:Id, panel:PanelRelation[]) {
  if(!panel.length || interp.flashback || interp.origin!=='engine_commit') return;
  const changes=lastChanges(idx);
  const explicit=new Set(interp.records.flatMap(r=>r.relations||[]).map(r=>pairKey(...r.people)));
  const here=new Set([...(interp.present||[]),...interp.records.flatMap(r=>r.occurrences||[])
    .filter(o=>o.origin==='gm'&&o.actors.concat(o.affected).includes(player)).flatMap(o=>[...o.actors,...o.affected])]);
  for(const r of panel){
    const id=idx.whoOne(r.name,{exact:true,kind:'person'});
    if(!id || id===player || !here.has(id)) continue;
    const key=pairKey(player,id), last=changes.get(key);
    if(explicit.has(key) || (last && !last.fromPanel) || last?.removed || last?.ended || last?.bond===r.bond) continue;
    if(!last && (neutralBond(r.bond) || idx.relationNow(player,id))) continue;
    if(!/^[\p{L}\d ·、（）()\-]{1,32}$/u.test(r.bond)) continue;
    const {messageId,variantId,contentHash}=interp;
    interp.records.push({
      recordId:newId('rec'),kind:'relation',storyTime:interp.sceneEnd||idx.state.clock,
      sourceRefs:[{messageId,variantId,contentHash,spans:[{quote:r.quote}]}],factsSetOrUnset:[],eventOccurrenceIds:[],
      visibility:{mode:'public',knower_ids:[]},summary:`Relation: ${idx.entityName(player)} – ${idx.entityName(id)}: ${r.bond}`,
      evidenceKind:'direct',relations:[{people:[player,id],bond:r.bond,views:[],quote:r.quote,source:'play',fromPanel:true}],
    });
    explicit.add(key);
  }
}
