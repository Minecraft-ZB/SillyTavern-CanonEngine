// Read only the selected transcript and its validated, active projection.
// No settings, raw message extras, other swipes, model reasoning or future pack stories.
import { validatePackText } from '../core/domain/pack';
import { sha256 } from '../core/domain/util';
import { replay } from '../core/runtime/replay';
import type { CampaignData, SourceEntry } from '../core/runtime/types';
import { storyForReview } from '../hosts/sillytavern/story';
import { parseAffinity } from '../hosts/sillytavern/affinity';
import { ensure } from './contracts.ts';
import type { Event, ImportedHistory, World } from './contracts.ts';
import { digest, preflight, validate } from './state.ts';

export interface OldMessage {
  name?:string; mes:string; is_user?:boolean; swipe_id?:number; swipes?:string[];
  extra?:{canonEngine?:{mid:string;vid?:string};file?:Attachment;files?:Attachment[];media?:Attachment[]};
}
interface Attachment {url?:string;name?:string}

export function selected(m:OldMessage,index:number):SourceEntry {
  const x=m.extra, id=x?.canonEngine;
  ensure(id?.mid && typeof m.mes==='string','MISSING_ID');
  if(m.swipes?.length) ensure(m.swipes[m.swipe_id??0]===m.mes,'STALE_SWIPE');
  const files=x?.files??(x?.file?[x.file]:[]);
  const attachments=[...files.map(f=>f.url||f.name||''),...(x?.media??[]).map(f=>f.url||'')].join('|');
  const role=m.is_user?'user':'gm', name=m.name||'';
  const contentHash=sha256([role,name,m.mes,attachments].join('\u0000'));
  return {index,role,name,text:m.mes,messageId:id.mid,variantId:id.vid||'v0',contentHash};
}

export function prose(text:string) {
  const result=storyForReview(text)
    .replace(/<(SUOT|think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').trim();
  ensure(!/<\/?(?:SUOT|think|thinking|analysis|reasoning|story_scene|combat_driver|story_driver|status|affinity|wlog|memory_log|selection|bbi_image)\b/i.test(result),'UNRESOLVED_MARKUP');
  return result;
}

export function convert(c:CampaignData, rows:OldMessage[], packText:string):World {
  ensure(c?.enabled && c.recoveryState?.status==='ok','SAVE_UNCERTAIN');
  const pack=validatePackText(packText).loaded;
  ensure(pack,'BAD_PACK');
  const entries=rows.map(selected);
  preflight(c,pack.hash,entries.map(({role,messageId,variantId,contentHash})=>({role,messageId,variantId,contentHash})));
  const run=replay({pack,branchId:c.branchId,bootstrap:c.bootstrapRecords,manual:c.manualRecords,entries,store:c.interpretations});
  ensure(!run.issue && run.fingerprint===c.transcriptFingerprint && run.applied.length===entries.length,'REPLAY_CONFLICT');
  ensure(digest(run.ledger)===digest(c.ledgerRecords),'LEDGER_MISMATCH');
  const source=new Map(entries.map(e=>[e.messageId,e]));
  const boot=new Set(c.bootstrapRecords.map(r=>r.recordId));
  const {state:s}=run, now=s.clock.lo;
  const player=c.playerProfiles?.at(-1)?.profile.playerId;
  const imported:ImportedHistory={
    mode:'review-only',version:c.engineVersion,branch:c.branchId,revision:c.revision,
    fingerprint:run.fingerprint,originDate:c.binding.originDate,player,
    facts:[...s.facts], panels:[], entities:[],
    records:run.ledger.map(r=>{
      ensure(r.branchId===c.branchId,'BRANCH_CONFLICT');
      const refs=r.sourceRefs.map(ref=>{
        const m=source.get(ref.messageId);
        ensure(m && ref.contentHash===m.contentHash && m.variantId===ref.variantId,'STALE_SOURCE');
        return m.messageId;
      });
      return {id:r.recordId,kind:r.kind,seq:r.sequence,refs,bootstrap:boot.has(r.recordId),
        packEvent:r.packEventId,disposition:r.disposition,changes:r.factsSetOrUnset};
    }),
  };
  const messages=entries.map(e=>{
    if(e.role==='gm') {
      const panel=parseAffinity(e.text);
      if(panel.length) imported.panels.push({floor:e.index+1,rows:panel.map(({name,affinity,trust,bond})=>({name,affinity,trust,bond}))});
    }
    return {id:e.messageId,variant:e.variantId,originalHash:e.contentHash,role:e.role==='gm'?'gm' as const:'user' as const,
      text:e.role==='gm'?prose(e.text):e.text};
  });
  const entities=pack.entities;
  const people=new Map<string,ImportedHistory['entities'][number]>();
  function resolve(id:string) {
    const data=s.runtimeEntities.get(id)??entities.get(id);
    if(!data) return [];
    if(!people.has(id)) {
      const aliases=[...new Set([...data.aliases,...s.names.filter(n=>n.id===id).map(n=>n.words)])].filter(Boolean);
      people.set(id,{id,name:data.name,kind:data.kind,aliases});
    }
    return [data.name,...people.get(id)!.aliases];
  }
  if(player) resolve(player);
  const events:Event[]=[];
  for(const e of s.occurrences.values()) {
    const ids=[...e.actors,...e.affected,...e.locations];
    const tags=[...new Set([e.title,...e.refPhrases,...ids.flatMap(resolve)])].filter(t=>t.trim());
    const knowers=[...new Set(e.visibility.knower_ids)];
    for(const id of knowers) resolve(id);
    const bootstrapPackId=e.origin==='bootstrap'?e.packEventId:undefined;
    if(e.origin==='bootstrap') ensure(bootstrapPackId && pack.events.has(bootstrapPackId),'BAD_BOOTSTRAP');
    const causes=e.causes.filter(id=>s.occurrences.has(id));
    const missingCauses=e.causes.filter(id=>!s.occurrences.has(id));
    events.push({id:e.occurrenceId,at:e.time.lo,account:e.account,tags,causes,source:e.sourceMessageIds[0]??e.recordId,
      evidence:{title:e.title,origin:e.origin,recordId:e.recordId,hi:e.time.hi,precision:e.time.precision,
        actors:e.actors,affected:e.affected,places:e.locations,visibility:e.visibility.mode,knowers,
        ...(e.channel ? { channel: e.channel } : {}),
        ...(e.channelNote ? { channelNote: e.channelNote } : {}),
        ...(e.anonymous ? { anonymous: true as const } : {}),
        ...(e.unverified ? { unverified: true as const } : {}),
        bootstrapPackId,missingCauses,outcome:e.outcome}});
  }
  imported.entities=[...people.values()];
  const w:World={schemaVersion:1,pack:pack.hash,now,messages,events,profiles:{},memories:[],imported};
  for(const e of events) {
    const p=e.evidence!;
    for(const owner of p.knowers) {
      if(owner===player || people.get(owner)?.kind!=='person') continue;
      const learned=Math.min(p.hi,now);
      if(!Object.hasOwn(w.profiles,owner)) {
        Object.defineProperty(w.profiles,owner,{enumerable:true,value:[{from:learned,ability:'ordinary'}]});
      }
      w.profiles[owner][0].from=Math.min(w.profiles[owner][0].from,learned);
      // The 1.x record proves knowledge, not personal perspective, level of
      // detail, importance or exact acquisition time. Use a title-only trial.
      w.memories.push({id:digest([owner,e.id]),owner,source:e.id,origin:'recorded',category:'conversation',
        detail:p.title,learned,changes:[],private:true});
    }
  }
  validate(w);
  return w;
}
