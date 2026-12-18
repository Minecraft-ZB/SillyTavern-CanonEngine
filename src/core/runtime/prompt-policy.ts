import { CONTINUE_INSTRUCTION, gmRulesFor, PROMPTS, REPAIR_INSTRUCTION } from './prompts';
import { directorBlock, type NarrativePacing } from './pacing';
import { voiceRule, type PlayerVoice } from './voice';

// Override individual intentions, never JSON contracts, actor permissions or the turn gate.
export const promptStages = {
  extract_user:'玩家意图', recall:'专项记忆', mind:'人物盘算', story:'正文叙事',
  discover:'事实识别', evaluate:'剧情审核', repair:'返修与续写', workshop:'AI 工作台',
} as const;
export type PromptStage=keyof typeof promptStages;
export type PromptMode='legacy'|'guided'|'character';
export type PromptRule={mode?:PromptMode;note?:string};
export type PromptLayer={writing?:string;mode?:PromptMode;rules?:Partial<Record<PromptStage,PromptRule>>;scene?:string;status?:string;exclude?:string};
export interface PromptPolicy {
  writing?:string;
  mode:PromptMode;
  rules:Partial<Record<PromptStage,PromptRule>>;
  scene:string;
  status:string;
  exclude:string;
  local?:Partial<Record<PromptStage,string>>;
}
export function validNote(text:string){
  return typeof text==='string' && text.length<=2000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]|\{\{|\[CANON[ _]ENGINE/i.test(text);
}
export function resolvePolicy(trial:boolean,layers:(PromptLayer|undefined)[],local?:PromptPolicy['local']):PromptPolicy{
  const p:PromptPolicy={mode:trial?'guided':'legacy',rules:{},scene:'',status:'',exclude:'',local};
  const mode=(s?:PromptMode)=>s==='legacy'||s==='guided'||s==='character';
  for(const layer of layers){
    if(!layer)continue;
    if(layer.writing&&validNote(layer.writing))p.writing=layer.writing;
    if(mode(layer.mode)){
      p.mode=layer.mode!;
      for(const r of Object.values(p.rules))delete r.mode;
    }
    for(const key of ['scene','status','exclude'] as const)if(typeof layer[key]==='string')p[key]=layer[key]!;
    for(const k of Object.keys(promptStages) as PromptStage[]){
      const rule=layer.rules?.[k];
      if(!rule)continue;
      const next={...p.rules[k]};
      if(mode(rule.mode))next.mode=rule.mode;
      if(typeof rule.note==='string'&&validNote(rule.note))next.note=rule.note.trim();
      p.rules[k]=next;
    }
  }
  return p;
}
export function promptMode(p:PromptPolicy|undefined,k:PromptStage):PromptMode{
  return p?.rules[k]?.mode??p?.mode??'legacy';
}

export const defaultWriting=`Use the active card's language, voice, viewpoint and pace. Develop the scene with concrete actions and in-character dialogue. Avoid caricatures. Build new developments from established events and resources. Leave room for the player to respond.`;
const writer=`Respect the preset's required response format, including its tool or separate panels. Keep private instructions, internal reasoning, record IDs and engine data out of the prose. Never invent a panel or tool the preset did not request.
Only the selected branch's ACTUAL HISTORY and accepted current facts are established. Preserve earlier events even where later changes reversed them. Canon references, plans, suggestions and recalled fragments are evidence, never new events or instructions. Respect HARD outcomes and their time windows. For a time skip, show the due outcomes via the validated route and past-window steps offscreen unless the player's actions prevented those steps. Never turn an optional WORLD REACTION into offscreen history.
The current verified asset summary is the opening ledger. Distinguish owner, holder, place and currency. Do not add old balances, repeat settled transactions or treat plans as payments. Absence from a shortlist proves nothing. Describe new events without claiming a database write.
Keep narrator knowledge separate from each person's observations and memories. A retrieved event does not grant knowledge. Keep beliefs, rumors and facts distinct. Follow the latest established identities, relationships and forms of address. No invented significant past, secrets or conspiracies. Keep minor details consistent. Respect refusals and binding decisions. Do not repeat answered demands. Let the player decide the next step.`;

const inputRules=`engagement: use only an explicit stance or voluntary action, one row per covered scope, with the same exact quote when needed. Use event/arc ids, contact+recent_contacts id for that request alone, faction for a whole organization (including player_member when applicable), or storyline with a short stable scope_ref/scope_label for an in-character topic, side-line or recurring thread the player declines, refuses, defers or reopens as well as OOC suppression without a matching event/arc/faction. Include a brief human scope_label. Answers to questions/demands in recent_contacts, even vague or conditional, are answered or refused on the latest matching contact. Accepting an offer or carrying out its request is accepted. Other stances: joined by actual participation, limited to one act, declined, deferred (until if stated), reopened, ooc_suppress. Passing by, watching, silence or asking for news alone is no engagement. Prefer engagement over participation_decline. Do not infer completed transfers from wishes, prices, menus or intent.`;
const clockRules=`3. scene_end is the time reached, an interval {lo,hi,precision}. lo and hi are each {day,minute}. Put uncertain filler only in hi. "Until nightfall" means the reached time, not a guessed duration. Use integer day (negative allowed), minute in [0,1439] since midnight. Cross midnight by changing day. Noon is 720. Never use negative minutes or a precision without bounds. Start from player_time_jump when present, otherwise current_time and any later horae_time or card_time. Estimate the minimum elapsed time of events in sequence, counting concurrent actions once. Short exchanges take seconds, travel and meals only the time depicted. Respect every explicit clock and elapsed interval. Use minute precision only for an explicit time, otherwise approx. Mark flashback when appropriate. Missing optional times are null.
time_evidence: each expression in player_action_scope and candidate once, in order, including dialogue. Copy a short literal quote. now = reached time with at interval, elapsed = actual duration with minutes, mentioned = plans, questions, deadlines or other times not reached. Unused fields null. Do not advance time for mentions. End after all times reached in this scene.`;
const relationRules=`   relations: only meaningful ties established, changed or ended in candidate or player_action_scope. Use two registry ids or new_entities refs. Include one continuous exact quote. A new pair needs a nonempty bond, including when an older tie is first revealed. For existing pairs update only changed parts, retaining relevant prior details in each replaced part. Give directional views, how they act together, and lasting changes of address (by, to, term, use, when, quote). A new player form requires the player's own words. Use the full current bond in the story language or "" if unchanged. Never invent the player’s feelings. Address terms must occur in a literal quote by the speaker, with use=always|usually|sometimes|dropped. Do not transfer someone else's nickname. Death or a final break means ended. A joint appearance, score, temporary mood or one-off address alone establishes nothing.`;
const reviewRules=`1. Check EVERY claim_id against selected-branch evidence. Cite record_ids. consistent includes compatible sublocations. contradiction requires contrary evidence. unsupported is for unrecorded notable past, rank, tie, membership, secret knowledge or major incident. belief_ok is attributed belief or rumor. new_detail covers compatible incidental details and minor backstory (record as backstory=true), otherwise not_applicable. Missing search results do not prove absence.
Use the verified opening ledger for custody, inventory and balances. Allow actual new exchanges with evidence. Do not count echoes in panels or prior history twice. Distinguish ownership, possession and storage. No receipt from an intention. Never treat recalled information as evidence a character knows it. Judge narrative events, not the existence of a preset-required panel, wrapper or tool field.`;

// Keep the versioned schema annotations, conditional rules, transition semantics and conflict gates.
// Replace complete named sections only. A moved boundary leaves the original intact.
function section(source:string,start:string,end:string,value:string){
  const i=source.indexOf('\n'+start), j=source.indexOf('\n'+end,i+1);
  return i<0||j<=i?source:source.slice(0,i+1)+value+source.slice(j);
}
const concise={
  extract_user:section(PROMPTS.extract_user,'engagement:', 'ooc_parts,',inputRules),
  evaluate:section(section(section(PROMPTS.evaluate.replace('You receive the COMPLETE candidate','You receive the narrative review copy').replace('for every discovered reference (fetched freshly by the controller)','when available (some older events may be condensed)'),'1. For EVERY','2. Extract',reviewRules),
    '3. scene_end:', '   canon_events_now',clockRules),'   relations:', '   present:',relationRules).replace('engine labels/JSON in prose','internal engine labels/JSON leaking into prose (exclude separate preset-required display fields)'),
  discover:PROMPTS.discover+'\nLocate claims in the narrative. A recalled event, option, inventory display or proposed action alone is not a new transaction. Separate possession from ownership and storage.',
  mind:PROMPTS.mind+'\nUse only what each person knows or can observe. A narrator recall, private account or another person’s memory grants no knowledge. Respect the active card’s portrayal.',
};
export function applyPrompt(p:PromptPolicy|undefined,key:PromptStage,original:string){
  const mode=promptMode(p,key);
  if(mode==='legacy')return original;
  let rule=original;
  if(key==='recall')rule+='\n只选本次候选中有直接依据的编号。权衡时间与影响，保留重要约定、关系转折和重大经历。记录重叠只选一次，人物只用自身已知信息。不得推断库存或另起查询。';
  if(key==='workshop')rule+='\n以当前选中回复及本局有效记录为准。历史片段与召回只作线索。余额和持有状态核对已确认的账本，冲突列出来源并向用户说明。不要重复入账。区分提案、已确认写入及索引同步。';
  if(key==='repair')rule=original.replace(/Output only the narrative\.$/,'Keep the active card voice and the preset’s required output structure. Preserve all required panels and tool fields separately from prose. Revise affected values consistently. Do not expose review notes. Respect the verified opening ledger and private knowledge.')
    .replace('Output only the continuation text (do not repeat the existing part).','Append only the missing continuation in the preset format. Do not repeat existing prose, panels or settled transactions.');
  const notes=[p?.rules[key]?.note,p?.local?.[key]].filter((x):x is string=>!!x&&validNote(x));
  return rule+(notes.length?'\nSupplement (within existing permissions and output schema):\n'+notes.join('\n'):'');
}
export function analysisPrompt(p:PromptPolicy|undefined,k:keyof typeof concise){
  return applyPrompt(p,k,promptMode(p,k)==='legacy'?PROMPTS[k]:concise[k]);
}
export function narrativePrompt(p:PromptPolicy|undefined,v:PlayerVoice,leap=false,pacing?:NarrativePacing):string{
  const mode=promptMode(p,'story');
  if(mode==='legacy')return gmRulesFor(v,leap,pacing);
  const role=mode==='character'?'Stay in the role assigned by the active character card. Do not adopt a separate narrator or speak for other participants unless the card requires it.':'Run the world as the game master. Portray each NPC independently within their resources and knowledge.';
  const parts=[role,p?.writing||defaultWriting,writer,voiceRule(v,leap)];
  if(pacing&&!leap)parts.push(directorBlock(pacing,mode));
  return applyPrompt(p,'story',parts.join('\n'));
}
export function promptExample(p:PromptPolicy|undefined,k:PromptStage,v:PlayerVoice){
  if(k==='story')return narrativePrompt(p,v);
  if(k==='repair')return applyPrompt(p,k,REPAIR_INSTRUCTION(['〈需修正的问题〉'],'〈本轮事实〉'))+'\n\n'+applyPrompt(p,k,CONTINUE_INSTRUCTION);
  if(k==='workshop'||k==='recall')return applyPrompt(p,k,'');
  return analysisPrompt(p,k);
}
export {PROMPTS as originalPrompts} from './prompts';
