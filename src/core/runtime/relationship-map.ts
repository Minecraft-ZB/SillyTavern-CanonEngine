import { playerIdentityId } from './player-identity';
import { normalizeName, pairKey } from '../domain/pack';
import type { WorldIndex } from '../domain/world-query';
import type { RelationChange, Id } from '../domain/types';
import { formatTick } from '../domain/time';
import type { HostPort, PanelRelation } from './host';
import type { ReplayResult } from './replay';
import type { Interpretation } from './types';
import { relationsView, type RelationsViewData } from './views';
import { newId } from '../domain/util';

type Origin = Parameters<typeof relationsView>[3];
type OriginalRow = RelationsViewData['rows'][number];
export type RelationshipScope = 'story' | 'shared' | 'canon';
type Evidence = { count:number; recent:string[] };
export type MapRow = Omit<OriginalRow,'source'> & {
  source?:string;
  playerId?:Id;
  panel?:Omit<PanelRelation,'quote'> & { floor:number };
  shared?:Evidence;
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
function sharedRecords(idx:WorldIndex,player:Id|undefined,origin:Origin) {
  const shared=new Map<string,{ids:[Id,Id]; evidence:Evidence}>();
  const events=[...idx.state.occurrences.values()].filter(o=>o.origin==='player'||o.origin==='gm')
    .sort((a,b)=>b.time.lo-a.time.lo||b.seq-a.seq);
  for(const o of events){
    const ids=[...new Set([...o.actors,...o.affected])].filter(id=>idx.entityKind(id)==='person');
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

export function relationshipMap(idx:WorldIndex,scope:RelationshipScope,spoilers:boolean,player?:Id,origin:Origin=null,snapshot?:Snapshot,previous:RelationChange[]=[]):RelationshipMap {
  if(scope==='canon') return relationsView(idx,spoilers,player,origin,true);
  const shared=sharedRecords(idx,player,origin);
  const rows=new Map<string,MapRow>();
  const base=(ids:[Id,Id])=>({ids,a:idx.entityName(ids[0]),b:idx.entityName(ids[1]),player:!!player&&ids.includes(player),playerId:player,state:'now' as const,when:null});
  if(scope==='shared'){
    for(const [key,{ids,evidence}] of shared) rows.set(key,{...base(ids),source:'shared',bond:'',shared:evidence});
  } else {
    const changes=lastChanges(idx);
    for(const row of relationsView(idx,false,player,origin).rows){
      if(!row.ids || row.source==='pack') continue;
      const key=pairKey(...row.ids);
      rows.set(key,{...row,playerId:player,source:changes.get(key)?.fromPanel?'panel':row.source,shared:shared.get(key)?.evidence});
    }
    for(const {people:raw,bond} of previous.slice().reverse()){
      const people:[Id,Id]=[playerIdentityId(idx,raw[0]),playerIdentityId(idx,raw[1])];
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
  }
  return {rows:[...rows.values()].sort((a,b)=>Number(!a.player)-Number(!b.player)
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
