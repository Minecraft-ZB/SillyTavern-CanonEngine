import {lineEditor,referenceDraft} from './atlas-line-editor';
import {chapterOrder,classifyEntries,preserveApplied} from './atlas-order';
import {lineBook,linePrompt,linePending,lineAudit,type PartMap} from './atlas-sequence';
import {previewLine} from './atlas-alignment';
import {originalCandidates,sequenceCandidates} from './atlas-original';
import {background,backgroundNotice,jobPanel,jobRoute} from './atlas-background';
import {legacyFailure,Mirror} from './sync-store';
import {openSync,syncPanel} from './atlas-sync';
import {parseOriginLabel,gateLabel,unlocked,storyLabels,normalizeName} from '../../core';
import {ctx} from './st';
import {routeInfo,presetText} from './atlas-channel';
import {options,help,limits,safeguards,channelPanel,attachInlineValidation,type ChannelPrefs} from './atlas-controls';
import {ensureFeedbackStyle,classifyError,renderErrorCard,renderEmptyState,renderPartialBanner,setFieldError,clearFieldErrors,type FeedbackAction} from './ui-feedback';
import {atlasPreferences,preferencePanel} from './atlas-preferences';
import {dashboard,panel} from './atlas-dashboard';
import {newId,sha256,validatePackText,buildWorldbookBaseline,sanitizeWorldbookBaseline,diffWorldbookBaseline,computeBaselineRestorePlan,entryCompositeKey,type CanonEngine,type WorldbookBaseline,type WorldbookDiff,type BaselineRestorePlan} from '../../core';
import type {StHost} from './st';
import {symbol} from './symbol';
import {memoryBinding,monitorCenter,post,serverRulesMismatch} from './checkpoint';
import {buildCoverageLedger,summarizeLedger,type DropRecord,type LedgerCandidate} from './atlas-ledger';
import {deepseekCost} from './inference-cost';
import {clean} from './monitor-model';
import {modelChoices,openAI} from './workshop-model';
import {names,loadWorld,encodeWorld,type Draft} from './world-draft';
import {account,localRecord,timeIndex} from './world-files';
import {baseCardKey,booksForCard,cardKey,scanBooks,lanes,type Scan,type Unit,type Lane} from './atlas-source';
import {plan,possibleRevisions,execute,needsCheck,crossIndex,peers,kinds,item,problems,requestCount,type Size,type Cache,type Item,type Batch,type Block} from './atlas-pipeline';
import {axes,customRange,formatRange,readOutline,periods,chooseDetail,emptyFocus,overviewRows,matches,possible,dateText,type Axis,type Focus,type Range} from './atlas-outline';
import {atlasDraft,blockingProblems,included} from './atlas-pack';
import {addAliasMerge,computeSourceAutoAliases,dismissAliasPair,emptyAliasConfig,findDuplicatePersonCandidates,isHighConfidenceAliasCandidate,mergeHighConfidenceCandidates,normalizeAliasConfig,readCardPeriodState,removeAliasMerge,removeAllAutoAliasRules,removeAutoIdentityLinks,removeIdentityLink,removeRejectedIdentityLink,resolveCanonicalName,syncWorldProfilesWithFocus,undismissAliasPair,updateCardPeriodState,upsertIdentityLink,type AliasIdentityLink,type AliasMergeConfig,type CardPeriodState,type DuplicateScanResult,type IdentityLinkMode,type IdentityLinkSecrecy,type SourceAutoAliasResult} from './atlas-aliases';
import {aliasReviewMessages,applyAliasReviewDecisions,buildAliasReviewBatches,formatAliasAiSummary,parseAliasReviewResponse,type AliasReviewDecision,type AliasReviewPlan} from './atlas-alias-ai';
import {candidates,hintFor,recommend,scopes,strengths,scoutPlan,scout,type Candidate,type Notebook} from './atlas-triage';
import {DEFAULT_WORLD_PROFILE_ID,createProfileInRegistry,deriveProfileCardKey,formatProfileLabel,getCardProfileRegistry,listCardProfiles,normalizeWorldProfileId,registerMissingProfileInRegistry,removeProfileFromRegistry,renameProfileInRegistry,saveCardProfileRegistry,setLastSelectedProfile,type CardWorldProfileRegistry} from './world-profiles';
import {groupWorldbookEntries,type GroupableEntry,type WorldbookGroupSummary} from './atlas-groups';
import {restoreBooksFromBaselinePlan} from './lore-manager';

const esc=(v:unknown)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const OFF_PEAK_UTC=new Date('2026-01-04T00:00:00Z');
const PEAK_UTC=new Date('2026-01-05T02:00:00Z');
export interface RunCostEstimate {
  model:string;
  inputTokens:[number,number];
  outputTokens:[number,number];
  usd:[number,number]|null;
  note:string;
}
/** Rough pre-run token and USD range estimate reusing ./inference-cost DeepSeek pricing. */
export function estimateRunCost(modelName:string,chars:number,rounds:number):RunCostEstimate{
  const model=String(modelName||'').trim();
  const c=Math.max(0,Number.isFinite(chars)?chars:0);
  const r=Math.max(0,Number.isFinite(rounds)?Math.floor(rounds):0);
  const baseInLow=Math.round(c/2.2);
  const baseInHigh=Math.round(c*1.5);
  const inLow=baseInLow+r*200;
  const inHigh=Math.max(inLow,baseInHigh+r*500);
  const outLow=Math.round(baseInLow*0.25)+r*120;
  const outHigh=Math.max(outLow,Math.round(baseInHigh*0.6)+r*300);
  const isDeepSeek=/deepseek/i.test(model)||model.toLowerCase()==='flash';
  let usd:[number,number]|null=null;
  if(isDeepSeek){
    const low=deepseekCost(model,{prompt_tokens:inLow,prompt_cache_hit_tokens:0,prompt_cache_miss_tokens:inLow,completion_tokens:outLow},OFF_PEAK_UTC);
    const high=deepseekCost(model,{prompt_tokens:inHigh,prompt_cache_hit_tokens:0,prompt_cache_miss_tokens:inHigh,completion_tokens:outHigh},PEAK_UTC);
    if(low!==null&&high!==null)usd=[Math.min(low,high),Math.max(low,high)];
  }
  const fmt=(n:number)=>n.toLocaleString('en-US');
  const suffix='粗略估算，不含思考过程、重试或第三方中转差价；DeepSeek 峰/谷段价格不同';
  const note=usd
    ?`费用粗估：输入约 ${fmt(inLow)}–${fmt(inHigh)} Token、输出约 ${fmt(outLow)}–${fmt(outHigh)} Token，参考约 $${usd[0].toFixed(4)}–$${usd[1].toFixed(4)}（${suffix}）。`
    :`费用粗估：输入约 ${fmt(inLow)}–${fmt(inHigh)} Token、输出约 ${fmt(outLow)}–${fmt(outHigh)} Token（该模型无内置单价表；${suffix}）。`;
  return {model,inputTokens:[inLow,inHigh],outputTokens:[outLow,outHigh],usd,note};
}
export const FAST_MODE_SAFE_CONCURRENCY=12;
export const FAST_MODE_SAFE_RPM=120;
export const FAST_MODE_MAX_CONCURRENCY=32;
export const FAST_MODE_MAX_RPM=300;
/** Backward-compatible alias for the bounded fast-mode ceiling (never 2500). */
export const FAST_MODE_FULL_CONCURRENCY=FAST_MODE_MAX_CONCURRENCY;
export interface FastModePlan {
  concurrency:number;
  rpm:number;
  cappedByNoUsdLimit:boolean;
  extractModel:string;
  reviewModel:string;
  modelSummary:string;
  statusMessage:string;
}
export interface AtlasPackCounts {
  entities?:number;
  relations?:number;
  events?:number;
  identityLinks?:number;
  identity_links?:number;
  settings?:number;
  hints?:number;
  total?:number;
}
export interface AtlasDowngradeError extends Error {
  status:number;
  code:'atlas_downgrade';
  serverMessage?:string;
  current?:AtlasPackCounts;
  incoming?:AtlasPackCounts;
  data?:Record<string,unknown>;
}
/** Detect structured HTTP 409 atlas_downgrade responses from checkpoint.ts:post(). */
export function isAtlasDowngradeError(err:unknown):err is AtlasDowngradeError{
  if(!err||typeof err!=='object')return false;
  const e=err as Record<string,unknown>;
  const data=e.data&&typeof e.data==='object'?(e.data as Record<string,unknown>):undefined;
  const code=e.code??data?.error;
  return e.status===409&&code==='atlas_downgrade';
}
export function formatPackCounts(label:string,c?:AtlasPackCounts):string{
  if(!c)return `${label}：未知`;
  const parts:string[]=[];
  if(typeof c.entities==='number')parts.push(`实体 ${c.entities}`);
  if(typeof c.relations==='number')parts.push(`关系 ${c.relations}`);
  if(typeof c.events==='number')parts.push(`事件 ${c.events}`);
  const linkCount=typeof c.identityLinks==='number'?c.identityLinks:c.identity_links;
  if(typeof linkCount==='number'&&linkCount>0)parts.push(`身份连线 ${linkCount}`);
  const settingsCount=typeof c.settings==='number'?c.settings:c.hints;
  if(typeof settingsCount==='number')parts.push(`设定 ${settingsCount}`);
  if(typeof c.total==='number')parts.push(`总计 ${c.total}`);
  return `${label}：${parts.length?parts.join(' · '):'未知'}`;
}
/** Compute bounded budget-tiered concurrency & RPM for temporary fast mode (never 2500, never rpm=0). */
export function computeFastModePlan(opts:{usdLimit:number;extractModel:string;reviewModel:string}):FastModePlan{
  const usdLimit=Number.isFinite(opts.usdLimit)&&opts.usdLimit>0?opts.usdLimit:0;
  const hasCap=usdLimit>0;
  let concurrency=FAST_MODE_SAFE_CONCURRENCY;
  let rpm=FAST_MODE_SAFE_RPM;
  if(usdLimit>=5){
    concurrency=FAST_MODE_MAX_CONCURRENCY;
    rpm=FAST_MODE_MAX_RPM;
  }else if(usdLimit>=2){
    concurrency=24;
    rpm=240;
  }else if(usdLimit>0){
    concurrency=16;
    rpm=180;
  }
  const extractModel=String(opts.extractModel||'').trim()||'未选择';
  const reviewModel=String(opts.reviewModel||'').trim()||'未选择';
  const modelSummary=extractModel===reviewModel?`提取/终审「${extractModel}」`:`提取「${extractModel}」 / 终审「${reviewModel}」`;
  const statusMessage=hasCap
    ?`已开启临时全速模式（预算分级上限：提取/终审各 ${concurrency} 路 · 限速 ${rpm} 次/分 · 费用暂停线 $${usdLimit} · 当前实际模型：${modelSummary}）。请核对模型与请求量后启动。`
    :`未设费用暂停线，已按安全并发运行（提取/终审各 ${concurrency} 路 · 限速 ${rpm} 次/分 · 当前实际模型：${modelSummary}）；如需更高并发（最高 ${FAST_MODE_MAX_CONCURRENCY} 路）请先在步骤 5 填写费用暂停线（USD）。`;
  return {concurrency,rpm,cappedByNoUsdLimit:!hasCap,extractModel,reviewModel,modelSummary,statusMessage};
}
/** Truthful protection notice based on actual current USD cap and live concurrency input values. */
export function describeFastProtectionNotice(opts:{usdLimit:number;parallel:number;audit:number;isOnceScope:boolean}):string{
  const hasCap=Number.isFinite(opts.usdLimit)&&opts.usdLimit>0;
  if(hasCap)return '';
  const maxConc=Math.max(
    Number.isFinite(opts.parallel)?Math.max(0,opts.parallel):0,
    Number.isFinite(opts.audit)?Math.max(0,opts.audit):0,
  );
  if(maxConc>FAST_MODE_SAFE_CONCURRENCY){
    return `（警告：未设费用暂停线且当前并发为 ${maxConc} 路，未处于安全并发保护）`;
  }
  if(opts.isOnceScope){
    return `（未设费用上限，已按安全并发保护：≤ ${FAST_MODE_SAFE_CONCURRENCY} 路）`;
  }
  return '';
}
export interface BulkAutoPlan {
  clean:Unit[];
  soft:Unit[];
  partial:Unit[];
  emptySkip:Unit[];
  reviewIssues:Unit[];
  allBad:Unit[];
  gated:Unit[];
  toApprove:Unit[];
  touched:Unit[];
  keptItems:number;
  droppedItems:number;
  softHistoryFilled:number;
}
/** True when independent AI review recorded any non-blank objection in `block.issues`. */
export function hasReviewIssues(b:Block|undefined):boolean{
  return !!b?.issues?.some(msg=>typeof msg==='string'&&msg.trim().length>0);
}
/**
 * Partition reviewed fragments for one-click bulk approval.
 * Fragments with any `b.issues.length > 0` are strictly excluded from both auto-approval and empty-skip omission
 * and must remain pending for human review.
 */
export function planBulkAuto(
  units:readonly Unit[],
  cache:Cache,
  opts:{hasError?:(hash:string)=>boolean;isBlocked?:(hash:string)=>boolean;isFlagged?:(u:Unit)=>boolean}={},
):BulkAutoPlan{
  const clean:Unit[]=[],soft:Unit[]=[],partial:Unit[]=[],emptySkip:Unit[]=[],reviewIssues:Unit[]=[],allBad:Unit[]=[],gated:Unit[]=[];
  let keptItems=0,droppedItems=0,softHistoryFilled=0;
  for(const u of units){
    const b=cache[u.hash];
    if(!b?.reviewed||b.omitted||b.approved)continue;
    if(opts.hasError?.(u.hash)||opts.isBlocked?.(u.hash))continue;
    if(u.gate){gated.push(u);continue;}
    if(hasReviewIssues(b)){reviewIssues.push(u);continue;}
    const active=b.items.filter(i=>!i.exclude);
    if(!active.length){if(b.skip)emptySkip.push(u);continue;}
    let bad=0,unitKept=0,unitSoftHistory=0;
    for(const i of active){
      if(blockingProblems(i,u).length)bad++;
      else{
        unitKept++;
        if(i.kind==='history'&&!i.result&&i.text.trim())unitSoftHistory++;
      }
    }
    if(!bad){
      keptItems+=unitKept;
      softHistoryFilled+=unitSoftHistory;
      if(opts.isFlagged?.(u))soft.push(u);else clean.push(u);
    }else if(bad<active.length){
      keptItems+=unitKept;
      softHistoryFilled+=unitSoftHistory;
      partial.push(u);
      droppedItems+=bad;
    }else{
      allBad.push(u);
    }
  }
  const toApprove=[...clean,...soft,...partial];
  const touched=[...toApprove,...emptySkip];
  return {clean,soft,partial,emptySkip,reviewIssues,allBad,gated,toApprove,touched,keptItems,droppedItems,softHistoryFilled};
}
const opt=(id:string,title:string,active='')=>`<option value="${esc(id)}"${id===active?' selected':''}>${esc(title)}</option>`;
const choices=(active='')=>Object.entries(kinds).map(([k,v])=>opt(k,v,active)).join('');
const selectModel=(label:string,key:string,optional=false)=>`<label>${label}<select id="at-${key}">
${optional?opt('','使用提取模型'):''}${modelChoices().map(m=>opt(m.id,m.label)).join('')}</select></label>`;
const ADDR_USE_LABELS:Record<string,string>={always:'总是',usually:'通常',sometimes:'有时'};
const RELATION_TIMING_LABELS:Record<string,string>={initial:'开局既有',after_event:'某事件后转折'};

export function isPeopleOrgUnit(u:Unit,b?:Block):boolean{
  if(b?.deleted)return false;
  if(u.lane==='人物关系'||u.lane==='地理组织')return true;
  return !!b?.items.some(r=>r.kind==='person'||r.kind==='org'||r.kind==='relation');
}

export function renderRelationMeta(r:Item):string{
  if(r.kind!=='relation')return '';
  const timing=r.relationTiming==='initial'||r.relationTiming==='after_event'?r.relationTiming:undefined;
  const rawViews=Array.isArray(r.views)?r.views:[];
  const views=rawViews.filter(v=>{
    if(!v||typeof v!=='object')return false;
    const who=String(v.who||'').trim();
    const sees=String(v.sees||'').trim();
    const hasAddr=Array.isArray(v.address)&&v.address.some(a=>!!String(a?.term||'').trim());
    return !!who&&(!!sees||hasAddr);
  });
  const together=typeof r.together==='string'?r.together.trim():'';
  if(!timing&&!views.length&&!together)return '';
  const people=Array.isArray(r.people)?r.people.map(p=>String(p||'').trim()).filter(Boolean):[];
  const normPeople=people.map(normalizeName);
  const timingBadge=timing
    ?`<span class="at-rel-timing ${timing==='after_event'?'is-after':'is-initial'}">${esc(RELATION_TIMING_LABELS[timing])}</span>`
    :'';
  const viewRows=views.map(v=>{
    const who=String(v.who||'').trim();
    const whoNorm=normalizeName(who);
    const other=people.length===2?(whoNorm===normPeople[0]?people[1]:whoNorm===normPeople[1]?people[0]:''):'';
    const dir=other?`${who} → ${other}`:who;
    const addrs=(Array.isArray(v.address)?v.address:[])
      .map(a=>{
        const term=String(a?.term||'').trim();
        if(!term)return '';
        const useLabel=a?.use?(ADDR_USE_LABELS[a.use]||String(a.use)):'';
        const when=String(a?.when||'').trim();
        const detail=[useLabel,when].filter(Boolean).join('：');
        return detail?`「${term}」（${detail}）`:`「${term}」`;
      })
      .filter(Boolean);
    const sees=String(v.sees||'').trim();
    return `<div class="at-rel-view"><strong class="at-rel-who">${esc(dir)}</strong>`
      +(addrs.length?`<span class="at-rel-addr">称呼：${esc(addrs.join('；'))}</span>`:'')
      +(sees?`<span class="at-rel-sees">${esc(sees)}</span>`:'')
      +'</div>';
  }).join('');
  const togetherRow=together
    ?`<div class="at-rel-together"><b>相处模式：</b><span>${esc(together)}</span></div>`
    :'';
  return `<div class="at-rel-meta" role="region" aria-label="立体关系细节">`
    +`<div class="at-rel-meta-head"><span class="at-rel-meta-title">立体关系细节</span>${timingBadge}</div>`
    +(viewRows?`<div class="at-rel-views">${viewRows}</div>`:'')
    +togetherRow
    +`<small class="at-rel-note">编辑上方名称、内容或引文并保存时，会自动保留以上立体关系细节。</small></div>`;
}

export function withPreservedRelationMeta(raw:Record<string,unknown>,orig?:Item):Record<string,unknown>{
  if(raw.kind!=='relation'||!orig)return raw;
  const next:Record<string,unknown>={...raw};
  if(orig.views!==undefined){
    const views=structuredClone(orig.views);
    const newPeople=Array.isArray(raw.people)?raw.people.map(p=>String(p||'').trim()).filter(Boolean):[];
    const oldPeople=Array.isArray(orig.people)?orig.people.map(p=>String(p||'').trim()).filter(Boolean):[];
    if(newPeople.length===2&&oldPeople.length===2){
      const newNorm=newPeople.map(normalizeName);
      const oldNorm=oldPeople.map(normalizeName);
      for(const v of views){
        const wn=normalizeName(v.who);
        if(newNorm.includes(wn))continue;
        if(wn===oldNorm[0]&&!newNorm.includes(oldNorm[0]))v.who=newPeople[0];
        else if(wn===oldNorm[1]&&!newNorm.includes(oldNorm[1]))v.who=newPeople[1];
      }
    }
    next.views=views;
  }
  if(orig.together!==undefined)next.together=orig.together;
  if(orig.relationTiming!==undefined)next.relationTiming=orig.relationTiming;
  return next;
}

export function renderAliasesField(r:Item):string{
  if((r.kind!=='person'&&r.kind!=='org'&&r.kind!=='place')||!r.aliases?.length)return '';
  const v=esc(r.aliases.join('、'));
  return `<label class="at-alias-field"><span>公开别名 · 顿号分隔（不含保密身份，清空可移除）</span><input data-key="aliases" value="${v}" placeholder="例如：简称、公开代号"></label>`;
}

export function withPreservedItemMeta(raw:Record<string,unknown>,orig?:Item):Record<string,unknown>{
  const next:Record<string,unknown>={...withPreservedRelationMeta(raw,orig)};
  const kind=String(next.kind||'');
  if(kind==='person'||kind==='org'||kind==='place'){
    if(next.aliases===undefined){
      if(orig?.aliases?.length)next.aliases=[...orig.aliases];
    }else if(Array.isArray(next.aliases)&&!next.aliases.length){
      delete next.aliases;
    }
  }else if('aliases' in next){
    delete next.aliases;
  }
  const origLinks=(orig as {identityLinks?:unknown[]}|undefined)?.identityLinks;
  if(kind==='person'){
    if(next.identityLinks===undefined){
      if(Array.isArray(origLinks)&&origLinks.length)next.identityLinks=structuredClone(origLinks);
    }else if(Array.isArray(next.identityLinks)&&!next.identityLinks.length){
      delete next.identityLinks;
    }
  }else if('identityLinks' in next){
    delete next.identityLinks;
  }
  return next;
}

export type SourceIdentityLinkRow = AliasIdentityLink & { origin: 'source' };

function idPairKey(a:string,b:string):string{
  const na=normalizeName(a),nb=normalizeName(b);
  return na<nb?`${na}|${nb}`:`${nb}|${na}`;
}

export function splitKnowersInput(raw:string):string[]{
  return String(raw||'').split(/[、,，;；]+/).map(s=>s.trim()).filter(Boolean);
}

/** Cache signature for alias/identity-link scans; sensitive to merges, dismissals, identityLinks & rejectedIdentityLinks. */
export function aliasScanSignature(units:readonly Unit[],cache:Cache,aliases:AliasMergeConfig):string{
  const idLinks=(aliases.identityLinks||[]).map(l=>`${l.a}<->${l.b}:${l.mode}:${l.secrecy}:${(l.knowers||[]).join(',')}:${l.note||''}:${l.auto?1:0}`);
  const rejLinks=(aliases.rejectedIdentityLinks||[]).map(r=>`${r.a}<!>${r.b}:${r.reason||''}`);
  return [
    units.length,
    units[0]?.hash||'',
    units[units.length-1]?.hash||'',
    Object.keys(cache).length,
    aliases.merges.length,
    aliases.dismissed.length,
    idLinks.length,
    rejLinks.length,
    JSON.stringify(aliases.merges.map(m=>m.from+'->'+m.to)),
    JSON.stringify(aliases.dismissed.map(d=>d.a+'!='+d.b)),
    JSON.stringify(idLinks),
    JSON.stringify(rejLinks),
  ].join(':');
}

/** Counts-only label for the Atlas alias/identity button (anti-spoiler: NEVER prints linked character names). */
export function formatAliasButtonLabel(counts:{
  candidateCount:number;
  mergeCount:number;
  sourceAutoCount:number;
  identityLinkCount:number;
}):string{
  const parts:string[]=[];
  if(counts.candidateCount)parts.push('发现 '+counts.candidateCount+' 组疑似');
  if(counts.mergeCount)parts.push('已合并 '+counts.mergeCount+' 条');
  if(counts.sourceAutoCount)parts.push('源头自动 '+counts.sourceAutoCount+' 条');
  if(counts.identityLinkCount)parts.push('身份连线 '+counts.identityLinkCount+' 条');
  return parts.length?'整理重名与别名（'+parts.join(' · ')+'）':'整理重名与别名';
}

/** Collect source-extracted person identityLinks not already overridden by saved or rejected rules. */
export function collectSourceIdentityLinks(
  units:readonly Unit[],
  cache:Cache,
  aliases:AliasMergeConfig,
):SourceIdentityLinkRow[]{
  const covered=new Set<string>();
  for(const l of aliases.identityLinks||[]) covered.add(idPairKey(l.a,l.b));
  for(const r of aliases.rejectedIdentityLinks||[]) covered.add(idPairKey(r.a,r.b));
  const out:SourceIdentityLinkRow[]=[];
  const seen=new Set<string>();
  for(const u of units){
    if(u.gate)continue;
    const b=cache[u.hash];
    if(!b||b.deleted||b.omitted)continue;
    for(const r of b.items||[]){
      if(r.exclude||r.kind!=='person')continue;
      const links=(r as {identityLinks?:Array<{target?:string;mode?:string;secrecy?:string;knowers?:string[];note?:string}>}).identityLinks;
      if(!Array.isArray(links)||!links.length)continue;
      const fromName=resolveCanonicalName(aliases,'person',r.name||'');
      if(!normalizeName(fromName))continue;
      for(const raw of links){
        if(!raw||typeof raw!=='object')continue;
        const target=resolveCanonicalName(aliases,'person',String(raw.target||''));
        if(!normalizeName(target)||normalizeName(target)===normalizeName(fromName))continue;
        const mode:IdentityLinkMode=raw.mode==='linked_mind'?'linked_mind':'same_body';
        const pk=idPairKey(fromName,target);
        if(covered.has(pk)||seen.has(pk))continue;
        seen.add(pk);
        const rawSecrecy=raw.secrecy==='public'||raw.secrecy==='restricted'||raw.secrecy==='secret'?raw.secrecy:'secret';
        const knowers=rawSecrecy==='public'?[]:(Array.isArray(raw.knowers)?raw.knowers.map(k=>resolveCanonicalName(aliases,'person',String(k||''))).filter(k=>normalizeName(k)&&normalizeName(k)!==normalizeName(fromName)&&normalizeName(k)!==normalizeName(target)):[]);
        const secrecy:IdentityLinkSecrecy=rawSecrecy==='restricted'&&!knowers.length?'secret':rawSecrecy;
        const note=typeof raw.note==='string'&&raw.note.trim()?raw.note.trim().slice(0,100):undefined;
        out.push({
          a:fromName,
          b:target,
          mode,
          secrecy,
          ...(knowers.length?{knowers}:{}),
          ...(note?{note}:{}),
          origin:'source',
        });
      }
    }
  }
  return out;
}

const fields=(r:Item,i:number)=>{
  const control=(key:keyof Item,label:string,area=false,required=false)=>{
    const val=r[key];
    const v=esc(Array.isArray(val)?val.join('、'):val);
    const req=required?'<span class="at-req" aria-hidden="true">*</span>':'';
    return `<label><span>${label}${req}</span>${area?`<textarea data-key="${key}" rows="3"${required?' required':''}>${v}</textarea>`:`<input data-key="${key}" value="${v}"${required?' required':''}>`}</label>`;
  };
  return `<div class="at-entry" data-index="${i}">
  <div class="ws-row"><strong>资料 ${i+1}</strong><label class="at-tick"><input type="checkbox" data-key="exclude" ${r.exclude?'checked':''}>排除这项</label></div>
  <label>分类<select data-key="kind">${choices(r.kind)}</select></label>
  ${control('name','名称或标题',false,true)}${renderAliasesField(r)}${control('text','具体内容',true,true)}${control('quote','逐字引文 · 最多 120 字',true,true)}
  ${control('people','人物 · 关系填双方，秘密只填知情人')}
  ${renderRelationMeta(r)}
  ${control('keys','触发词 · 顿号分隔')}${control('condition','触发条件 · 历史填此项将转为条件事件')}
  <details ${r.kind==='history'?'open':''}><summary>历史事件的结果、地点和时间</summary>
  ${control('result','实际结果')}${control('place','地点')}<div class="ws-pair">${control('day','相对日')}${control('time','时间 HH:MM')}</div>
  <small>缺失的时间在生成草稿时补全，只在工作台内标记来源。</small></details></div>`;
};

export async function openAtlas(host:StHost,engine:CanonEngine,receive:(d:Draft)=>void,supplement?:{hash:string;base:Draft},preserveBooks?:Set<string>,onSavedToDb?:(text:string,meta?:{profileId?:string;baseline?:WorldbookBaseline})=>void,openOpts?:{initialView?:'aliases'|'profiles';profileId?:string;autoIncremental?:boolean;onProfilesChanged?:()=>void}){
  if(document.getElementById('ce-atlas'))return;
  const owner=account(),chat=host.chatId(),set=await booksForCard(openOpts?.profileId);
  const activeProfileId=normalizeWorldProfileId(set.profileId||openOpts?.profileId||DEFAULT_WORLD_PROFILE_ID);
  const baseCard=set.baseCard||baseCardKey();
  if(preserveBooks)for(const b of set.books)b.selected=preserveBooks.has(b.name);
  const sync=await openSync(owner,set.card,memoryBinding());
  const key='atlas-v1:'+owner+':'+set.card;
  const cache=await localRecord<Cache>(owner,key,'read')||{};
  const failedKey='atlas-failed:'+key;
  const prior=await localRecord<string[]>(owner,failedKey,'read');
  const priorMessages=await localRecord<Record<string,string>>(owner,'sync-errors:'+key,'read');
  const priorScout=await localRecord<Record<string,string>>(owner,'sync-doubt:'+key,'read');
  const scoutKey='scout-v1:'+key;
  const notes=await localRecord<Notebook>(owner,scoutKey,'read')||{};
  const channelKey='atlas-channels:'+key;
  const channels=await localRecord<ChannelPrefs>(owner,channelKey,'read');
  const prefs=await readCardPeriodState(owner,set.card);
  let focus=supplement?{...emptyFocus(),enabled:true}:prefs?.focus??emptyFocus();
  let aliases:AliasMergeConfig=normalizeAliasConfig(prefs?.aliases);
  let currentWorldBaseline:WorldbookBaseline|undefined=sanitizeWorldbookBaseline(prefs?.worldBaseline);
  let lastAliasScan:DuplicateScanResult={candidates:[],persons:[],directRelations:{}};
  let lastSourceAuto:SourceAutoAliasResult={autoMerges:[],effectiveConfig:emptyAliasConfig(),entityExtraAliases:new Map(),skippedConflicts:[],unmergedPersonPairs:new Map()};
  let lastSourceIdLinks:SourceIdentityLinkRow[]=[];
  let lastAliasScanSig='';
  const existing=included(supplement?.base);
  let expand=supplement?.hash;
  if(owner!==account()||chat!==host.chatId()||set.card!==cardKey(openOpts?.profileId))return;
  ensureFeedbackStyle();
  const dialog=document.createElement('dialog');
  dialog.id='ce-atlas';dialog.setAttribute('aria-label','世界解析中心');
  const noBooksHtml=renderEmptyState({
    title:'没有找到可读取的世界书',
    desc:'请先在角色卡绑定世界书，或从资料库载入后重新扫描。',
    icon:'recall',
  });
  dialog.innerHTML=`<header><b>${symbol('graph')} 世界解析中心</b>
  <span id="at-scope-label">${esc(set.title)}</span><button type="button" id="at-profile-btn" class="at-profile-btn" data-do="profiles" data-multi-profile="0">档案：默认 ▾</button><button data-do="help" aria-pressed="false">用法说明</button>
  <button data-do="close" aria-label="关闭">${symbol('close')}</button></header>
  <div id="at-rules-mismatch" class="ws-audit ws-error" role="alert"${serverRulesMismatch()?'':' hidden'}>提示：后台解析插件与当前网页插件版本不一致，请同步重新打包后台插件并重启酒馆后再运行后台任务。</div>
  <div id="at-help-text" hidden role="status"></div>
  <nav aria-label="解析步骤">
    <button data-pane="0"><span class="at-nav-num">1</span><span>配置</span></button>
    <button data-step="run"><span class="at-nav-num">2</span><span>执行</span></button>
    <button data-pane="1"><span class="at-nav-num">3</span><span>审核<span class="at-nav-long">与批量</span></span></button>
    <button data-step="apply"><span class="at-nav-num">4</span><span>应用<span class="at-nav-long">与入库</span></span></button>
    <button data-step="advanced"><span class="at-nav-num">5</span><span>高级<span class="at-nav-long">设置</span></span></button>
    <button class="at-proof-tab" data-pane="2">原文</button>
  </nav>
  <div id="at-error-banner" hidden></div>
  <main><section class="ws-input">
  <section id="at-setup" class="at-step-card">
    <div class="at-step-head"><span class="at-step-num">1</span><div><h3>来源与模型</h3><small>选好书源、阅读范围和模型，即可开始解析</small></div></div>
    <div id="at-glance"></div>
    <div id="at-diff-banner" class="at-diff-banner" hidden></div>
    <div id="at-ejs-bar" class="at-ejs-bar" hidden></div>
    <details id="at-groups-wrap" class="at-groups" hidden><summary id="at-groups-summary">按标题分组筛选</summary><div class="at-groups-actions"><button type="button" data-do="groupsAll">全选分组</button><button type="button" data-do="groupsNone">清空分组</button><button type="button" id="at-groups-more" data-do="groupsMore" hidden></button></div><div id="at-groups-chips" class="at-group-chips"></div></details>
    <details class="at-books"><summary id="at-books-summary">选择来源与扫描详情</summary>
    <small>只在本机扫描。额外勾选的来源也会进入本次解析。</small>
    <details><summary>第一次用大世界卡？按这三步试读</summary>
      <p>① 先点下方「粗读世界书」。选一个想玩的时间段，再点「加入精读范围」。如果没有合适日期，切回「全书精读」，先别点「开始解析并终审」。</p>
      <p>② 在「审核与批量」里选一段剧情，打开「核对原文」，点「仅处理此段」。看清发送内容、模型和请求次数再确认。这一步可能收费。</p>
      <p>③ 对照引文，点「保存并确认本段」。满意后再逐组处理。所选范围处理完后，点「生成世界线草稿」，返回工作台检查并导出。</p>
    </details>
    ${set.books.map((b,i)=>`<label class="at-tick"><input type="checkbox" data-book="${i}" ${b.selected?'checked':''}><span>${esc(b.name)}<small>${esc(b.role)}</small></span></label>`).join('')||noBooksHtml}
    <label class="at-tick"><input type="checkbox" id="at-include-disabled"><span>扫描时临时包含已停用条目<small>只读原书内容，不改原世界书开关</small></span></label>
    <label class="at-tick"><input type="checkbox" id="at-extract-initvar"><span>从 [InitVar] 提炼静态设定（仅读纯文本）<small>只提取人物/世界描述，自动跳过数值、代码与脚本；独立标识，不影响常规世界书缓存</small></span></label>
    <label class="at-tick"><input type="checkbox" id="at-include-ejs"><span>扫描时包含脚本引用的停用条目<small>静态识别 getwi 等引用，不执行脚本、不影响常规条目缓存哈希</small></span></label>
    <button data-do="scan">扫描所选世界书</button><div id="at-stats" class="ws-audit"></div>
    <details id="at-isolated" hidden><summary></summary>
      <small>只在本机显示。不会执行原卡脚本，也不会把这里暂存的片段发给模型或写入资料包。请对照原书检查条件。</small>
      <div id="at-warnings"></div><div id="at-held"></div>
    </details>
    <details><summary>世界设定存在哪？原世界书要关吗？</summary>
      <p>建议先保持原书开启。人设、地点和组织收进实体档案，世界法则归入规则，条件剧情和秘密单独保存。核对后生成草稿或手动保存到数据库，启用资料包后才参与本局检索。规则依赖触发词和可用篇幅，必守规则请保留原卡常驻条目。</p>
      <p>带 MVU 的卡请保留变量初始化、更新规则、脚本和状态栏正则。可在「变量桥接中心」读取选定的变量，并把原卡已管理的资产交给原卡维护，避免重复记账。只有在副本验证过后，再考虑停用重复的纯剧情条目。</p>
      <small>在「有解锁条件」检查动态设定。未识别的条件请到「本机核对」逐条查看。原卡自己的世界书注入仍由原卡控制。</small>
    </details>
    </details>
    <div id="at-chat-books-hint" class="ws-audit" hidden></div>
    <div class="at-subblock">
      <span class="at-sub-label">阅读范围</span>
      <div class="ws-pair"><button data-do="full">全书精读</button><button data-do="rough">粗读世界书</button></div>
    </div>
    <div id="at-range" hidden>
      <small>本机按原文时间整理简线，跨期片段命中任一日期就整段精读。下方可另选 AI 粗读。</small>
      <label>按原文选时段<select id="at-period"></select></label>
      <button data-do="period">加入精读范围</button>
      <details><summary>自定起止范围</summary>
        <label>时间类型<select id="at-axis">${Object.entries(axes).filter(([a])=>a!=='unknown').map(([a,t])=>opt(a,t)).join('')}</select></label>
        <label>开始<input id="at-start" placeholder="2020-08-01"></label><label>结束 · 可留空<input id="at-end" placeholder="2020-08-31"></label>
        <button data-do="custom">加入自定范围</button>
      </details>
      <div id="at-ranges"></div>
      <label class="at-tick"><input id="at-uncertain" type="checkbox">补查同期只写月日的线索</label>
      <label class="at-tick"><input id="at-important" type="checkbox">一起精读无日期的常驻与关键设定</label>
      <label class="at-tick"><input id="at-linked" type="checkbox">带上原文直接提及的无日期资料</label>
      <label class="at-tick"><input id="at-brief" type="checkbox" checked>成品附带范围外简线短摘</label>
      <div id="at-map" class="ws-audit"></div>
      <div class="ws-pair"><button data-do="outside">查看简略时间线</button><button data-do="unknown">查看未定时间</button></div>
      <div id="at-scout" class="ws-audit">
        <strong>AI 粗读未定资料 · 可选</strong>
        <small>只查尚未进入精读的无日期资料，结合书内剧情短摘推测关联。建议仅供核对，采纳后才加入精读。</small>
        ${limits(true)}
        ${selectModel('粗读模型','scout-model')}
        <button data-do="scout">开始 AI 粗读</button>
        <div class="ws-pair"><button data-do="suggest">查看精读建议</button><button data-do="doubt">查看存疑资料</button></div>
        <button data-do="core">核对未入选的关键资料</button>
        <button data-do="adopt" class="ws-primary">采纳精读建议</button>
      </div>
    </div>
    <div class="at-models">
      ${selectModel('提取模型','model')}
      ${selectModel('独立终审模型','review')}
      <button id="at-fast" data-do="fast" data-hint="临时启用本轮提速/全速配置，直接使用当前所选提取与终审模型（不会切换模型）。按费用暂停线分级设定有界并发与 RPM 限速（未设上限按 12 路 / 120 RPM 安全并发，最高封顶 32 路 / 300 RPM）；不会改动已保存的模型和设置。">临时全速模式（使用当前所选模型）</button>
      <small id="at-speed"></small>
    </div>
  </section>
  <section id="at-execute" class="at-step-card">
    <div class="at-step-head"><span class="at-step-num">2</span><div><h3>执行与容错</h3><small>核对费用估算后启动；有失败片段时可单独重跑</small></div></div>
    <button class="ws-primary at-btn-main" data-do="run">开始解析并终审</button>
    <div id="at-fail-callout" hidden></div>
    <div id="at-estimate" class="ws-audit"></div>
    ${sync?.card.manifest?.jobs?`<button data-do="refreshRead" data-hint="逐段重新提取未确认的旧结果，已有的待终审片段直接核对。旧结果在新终审成功前保留。">逐段重读未确认资料</button>`:""}
    ${sync?.card.manifest?.jobs?'<button data-do="recoverRead" class="at-rescue" hidden></button>':""}
    ${sync?.card.manifest?.jobs?jobPanel:""}
    ${sync?syncPanel:""}
    ${sync?.card.manifest?.jobs?'<button data-do="fixProof" hidden></button>':""}
  </section>
  <section id="at-apply" class="at-step-card">
    <div class="at-step-head"><span class="at-step-num">4</span><div><h3>应用与入库</h3><small>审核完毕后编排原作线、保存到数据库或导出草稿</small></div></div>
    <small>资料库保存已核对的版本。本局原作线单独确认，不会改变已发生的剧情。</small>
    ${sync?.card.manifest?.jobs?`<label>原作剧情怎么推进<select id="at-story-mode" ${host.getCampaign()?'':'disabled'}>
      <option value="calendar">按日期 · 跟随本局时间</option>
      <option value="order" ${host.getCampaign()?.originalOrder?'selected':''}>按顺位 · 等当前剧情发生再往后走</option>
    </select></label>
    <small>${host.getCampaign()?'顺位适合没写日期的主线。明示日期仍按日历走，离开主线不会自动跳章。可在编排预览里选起点，确认后只对本局生效。':'独立草稿只保存日历时间。在聊天里启用世界织机后，可用原作线编排选择顺位和起点。'}</small>`:''}
    <button class="ws-primary" data-do="sequence" title="按全书目录梳理时间和前因，查看及修改草稿后再应用。">AI 编排原作线</button>
    <button data-do="original">手选原作时间线</button>
    <button data-do="partialSave" hidden>仅保存已确认片段到 SQL 数据库</button>
    <button data-do="partialDraft" hidden>仅用已确认片段生成草稿</button>
    <button type="button" id="at-aliases-btn" data-do="aliases" data-hint="0 费用本地扫描同人全名与简称/代号，勾选确认后在保存到数据库或生成草稿时自动合并人物、事件与关系；不改动原解析缓存，可随时撤销。">整理重名与别名</button>
    <button class="${sync?.card.manifest?.jobs?'at-accent-btn':'ws-primary'}" data-do="save">保存到 SQL 数据库</button>
    <button data-do="draft">生成世界线草稿</button>
    <button data-do="read">载入已有资料库</button>
  </section>
  <section id="at-advanced" class="at-step-card at-step-advanced">
    <div class="at-step-head"><span class="at-step-num">5</span><div><h3>高级设置（通常保持默认即可）</h3><small>按需调整分组并发、专项模型、限速策略或清理缓存</small></div></div>
    <details class="at-config"><summary>分组、并发、输出与限速</summary>
      <label>每组处理量<select id="at-size">
      <option value="quality" selected>逐段精读 · 每次 1 段</option><option value="small">小组 · 最多 5 段</option><option value="balanced">均衡 · 最多 14 段</option><option value="wide">大组 · 最多 20 段</option></select></label>
      <small>单段最多 7600 字符。不同解锁条件分开读，旧分段沿用缓存。</small>
      ${limits()}
      ${safeguards}
    </details>
    <details class="at-config"><summary>专项模型、工具与偏好</summary>
      ${preferencePanel}
      <details><summary>按专项指定模型</summary>${lanes.map((l,i)=>selectModel(l,'lane'+i,true)).join('')}</details>
      ${channelPanel}
    </details>
    <details class="at-config"><summary>补审、重试与清除缓存</summary>
      <div class="at-recover">
        <button data-do="reviewOnly" data-hint="只发已有提取结果、尚未终审的片段。不重新提取，也不补查。">仅补做终审</button>
        <button data-do="auditFailed" data-hint="只补审终审失败且已有提取结果的片段。小组单独送审，不重提、不补查、不合并。会在发送前显示预计请求数。">只补失败终审</button>
        <button data-do="failedOnly" data-hint="只重试精读范围内失败的片段。已有提取结果的直接补审。未开始或已有核对意见的不会重跑。">仅重试失败片段</button>
      </div>
      <small id="at-recovery"></small>
      <button class="ws-danger" data-do="clear">清除本卡解析缓存</button>
    </details>
  </section></section>
  <section class="ws-timeline">
  <div class="ws-row at-timeline-head"><div class="at-step-inline"><span class="at-step-num">3</span><h3 id="at-heading">审核与批量</h3></div><div class="at-bulk-btns"><button data-do="bulk">确认无疑点片段</button><button data-do="bulkAuto" class="ws-primary" data-hint="一次通过全部已终审且无终审异议的有效片段：允许同名提醒与历史结果自动补全，自动排除无异议的纯指令空段和少数缺引文/缺必填项的单项（可随时恢复），严格跳过含 AI 终审异议、锁定条件和失败的片段。">一键通过已终审</button></div></div>
  <div class="ws-row at-search-row"><input id="at-find" type="search" aria-label="搜索资料" placeholder="搜索人物、条目或原文"><select id="at-filter" aria-label="筛选资料">
  <option value="">精读片段</option><option value="people_org">人物与组织条目</option><option value="initvar">InitVar 提炼</option><option value="ejs_ref">脚本引用条目</option><option value="outside">简略时间线</option><option value="unknown">时间未明</option>
  <option value="suggest">AI 建议精读</option><option value="doubt">AI 存疑或失败</option><option value="core">未入选的关键资料</option>
  <option value="read">全部粗读结果</option><option value="pending">待粗读</option><option value="all">整本资料</option>
  <option value="valid">可批量通过</option><option value="invalid">引文或必填项不符</option><option value="removed">已删除</option><option value="failed">失败</option><option value="gated">有解锁条件</option><option value="issue">需要核对</option><option value="todo">尚未确认</option><option value="done">已确认</option>${choices()}</select></div>
  <small id="at-result"></small>
  <div id="at-batch"><div class="at-batch-row"><button data-do="selectAll">全选筛选结果</button><button data-do="reverse">反选</button><button data-do="selectNone">清空选择</button><button type="button" data-do="selectPeopleOrg" data-hint="仅筛选人物、关系和组织相关条目并全选可批量操作片段，便于老卡按需补抽立体关系，无需重跑整本书。">仅选人物与组织</button><span id="at-picked" role="status"></span></div>
  <div class="at-batch-row" id="at-batch-actions" hidden>
  <button data-do="acceptMany" class="ws-primary">批量通过所选</button><button data-do="writeMany">批量写入数据库</button>
  <button data-do="restoreMany" hidden>恢复所选片段</button><button data-do="deleteMany" class="ws-danger">批量删除所选</button></div></div>
  <div id="at-list"></div>
  <div class="ws-row at-pages"><button data-do="prev">上一页</button><small id="at-page"></small><button data-do="next">下一页</button></div>
  </section><section class="ws-edit"></section></main>
  ${panel}
  <footer><progress max="1" value="0" hidden></progress><span role="status"></span>
    <button data-do="report" hidden>本轮报告</button><button class="ws-primary" data-do="fold" hidden>收起继续跑</button>
    <button data-do="pause" hidden>暂停派发</button><button data-do="stop" hidden>停止</button></footer>
  <div class="ws-layer" hidden><article><h3></h3><div class="ws-message"></div><div class="ws-options"><button data-do="back">返回</button><button class="ws-primary" data-do="yes"></button></div></article></div>`;
  const find=<T extends HTMLElement=HTMLElement>(sel:string)=>dialog.querySelector<T>(sel)!;
  const value=(name:string)=>find<HTMLInputElement>('#at-'+name).value;
  const btn=(name:string)=>find<HTMLButtonElement>('[data-do="'+name+'"]');
  const layer=find('.ws-layer'),editor=find('.ws-edit'),list=find('#at-list'),bar=find<HTMLProgressElement>('footer progress'),errBanner=find('#at-error-banner');
  const config=options(dialog);
  const preset=atlasPreferences(dialog,set.card,channels,prefs?.size);
  help(dialog);
  attachInlineValidation(dialog);
  let scan:Scan|undefined,units:Unit[]=[],index=crossIndex([],cache),page=0,selected:Unit|undefined;
  let outline=readOutline([]),groups=periods(outline),reasons=new Map<string,string>(),brief=overviewRows([],outline,reasons,cache);
  let origin:number|undefined;
  const size=()=>value('size') as Size;
  const tick=(k:string)=>find<HTMLInputElement>('#at-'+k);
  const remember=async()=>{
    if(supplement)return;
    const saved=await updateCardPeriodState(owner,set.card,{focus,size:prefs?.size},{
      beforeEdit:()=>sync?sync.beforeEdit([]):Promise.resolve(),
      syncSave:state=>sync?sync.save({focus:state}):Promise.resolve(),
    });
    if(saved.aliases)aliases=normalizeAliasConfig(saved.aliases);
  };
  const saveAliases=async(nextAliases:AliasMergeConfig)=>{
    const saved=await updateCardPeriodState(owner,set.card,{aliases:nextAliases},{
      beforeEdit:()=>sync?sync.beforeEdit([]):Promise.resolve(),
      syncSave:state=>sync?sync.save({focus:state}):Promise.resolve(),
    });
    aliases=normalizeAliasConfig(saved.aliases);
    updateAliasButton();
  };
  function updateAliasButton(forceRescan=false){
    const aliasBtn=dialog.querySelector<HTMLButtonElement>('#at-aliases-btn');
    if(!aliasBtn)return;
    const sig=aliasScanSignature(units,cache,aliases);
    if(forceRescan||sig!==lastAliasScanSig){
      lastSourceAuto=units.length?computeSourceAutoAliases(units,cache,aliases):{autoMerges:[],effectiveConfig:aliases,entityExtraAliases:new Map(),skippedConflicts:[],unmergedPersonPairs:new Map()};
      lastAliasScan=units.length?findDuplicatePersonCandidates(units,cache,aliases):{candidates:[],persons:[],directRelations:{}};
      lastSourceIdLinks=units.length?collectSourceIdentityLinks(units,cache,aliases):[];
      lastAliasScanSig=sig;
    }
    const cCount=lastAliasScan.candidates.length;
    const mCount=aliases.merges.length;
    const sCount=lastSourceAuto.autoMerges.length;
    const idCount=(aliases.identityLinks?.length||0)+lastSourceIdLinks.length;
    aliasBtn.textContent=formatAliasButtonLabel({
      candidateCount:cCount,
      mergeCount:mCount,
      sourceAutoCount:sCount,
      identityLinkCount:idCount,
    });
    aliasBtn.classList.toggle('at-alias-badge-hit',cCount>0);
  }
  if(supplement){
    btn('read').hidden=btn('save').hidden=true;
    btn('draft').textContent='补入原草稿';
    tick('brief').parentElement!.hidden=true;
    find('header b').textContent='补全简线 · 保留原草稿';
  }
  const inside=(u:Unit)=>!focus.enabled||reasons.has(u.hash);
  let ac:AbortController|undefined,dirty=false,action:(()=>unknown)|undefined,findTimer:ReturnType<typeof setTimeout>|undefined;
  const errors=new Map<string,string>();
  if(Array.isArray(prior))for(const hash of prior)if(typeof hash==='string'&&(!cache[hash]?.reviewed||priorMessages?.[hash]))
    errors.set(hash,priorMessages?.[hash]||legacyFailure(cache[hash]));
  const scoutErrors=new Map<string,string>(Object.entries(priorScout||{}));
  let pool:Map<string,Candidate>|undefined;
  let queue:Candidate[]=[];
  const suggested=new Set<string>(),doubt=new Set<string>(),core=new Set<string>();
  const scoutFilters=['suggest','doubt','core','read','pending'];
  const note=(u:Unit)=>hintFor(pool?.get(u.hash),notes);
  const valid=()=>dialog.isConnected&&account()===owner&&host.chatId()===chat&&cardKey(activeProfileId)===set.card;
  const task=dashboard(dialog,valid);
  const live=()=>valid()&&(dialog.open||task.folded);
  const status=(s:string,bad=false)=>{const msg=find('footer span');msg.textContent=s;msg.classList.toggle('ws-error',bad);};
  const job=sync?.card.manifest?.jobs?background(dialog,owner,set.card,valid,ask):undefined;
  async function submit(plan:object){
    const revisions=await sync!.backgroundReady();check();
    await job!.start({title:set.title,...plan},revisions);
    step('run');
    status('服务器已接单，可以关闭网页。切换设备后打开同一张卡查看进度。');
  }
  const persist=async(hashes:string[],stage?:'extract'|'review'|'check',failed=false)=>{
    if(!failed)await localRecord(owner,key,'write',cache);
    await localRecord(owner,failedKey,'write',[...errors.keys()]);
    await localRecord(owner,'sync-errors:'+key,'write',Object.fromEntries(errors));
    if(sync){
      const changes:Record<string,unknown>={};
      for(const id of hashes){
        changes['cache.'+id]=cache[id]??null;
        changes['failed.'+id]=errors.get(id)??null;
      }
      await sync.save(changes,stage,hashes,failed||stage==='review'?hashes.length:0);
    }
  };
  function lock(){
    for(const el of dialog.querySelectorAll<HTMLElement>('header,nav,main'))el.inert=!!ac||!layer.hidden;
    btn('stop').hidden=!ac;layer.inert=!!ac;
  }
  function pane(n:number){
    dialog.dataset.pane=String(n);
    dialog.querySelectorAll<HTMLElement>('nav button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.pane===String(n))));
    if(n===0)find('.ws-input').scrollTop=0;
    else if(n===1)find('.ws-timeline').scrollTop=0;
  }
  function clearErrorBanner(){
    errBanner.hidden=true;
    errBanner.replaceChildren();
  }
  function showErrorBanner(err:unknown,titlePrefix='操作失败',extraActions:FeedbackAction[]=[]){
    const fe=classifyError(err);
    const listActions:FeedbackAction[]=[...extraActions];
    if(!listActions.length&&fe.actionHint==='check_model'){
      listActions.push({label:'去第 1 步检查模型',attr:'data-do="gotoStep1"',primary:true});
    }
    listActions.push({label:'关闭提示',attr:'data-do="dismissError"'});
    errBanner.innerHTML=renderErrorCard(err,{titlePrefix,actions:listActions,compact:true});
    errBanner.hidden=false;
  }
  function formatFooterError(err:unknown){
    const raw=clean((err as Error)?.message||String(err||'操作失败')).trim();
    const fe=classifyError(err);
    const looksTechnical=/^[\[{]|HTTP\s*[45]\d\d|failed to fetch|networkerror|timeout|timed out|ECONN|ETIMEDOUT|rate[\s_-]*limit|too many requests|insufficient[_\s-]*(?:quota|balance)|invalid[_\s-]*api[_\s-]*key|unauthorized|bad gateway|service unavailable/i.test(raw);
    if(looksTechnical&&fe.kind!=='generic'&&fe.kind!=='validation')return fe.title+' · '+fe.reason.replace(/。$/,'')+'（详情见上方提示卡）';
    return raw.length>150?raw.slice(0,150)+'…':raw;
  }
  function friendlyStageSummary(rawMsg:string){
    const fe=classifyError(rawMsg);
    if(fe.kind!=='generic'&&fe.kind!=='validation')return fe.title+'（详情见上方报错卡）';
    return clean(rawMsg).replace(/[。！]+$/,'');
  }
  function validateEditorEntry(el:HTMLElement,u:Unit,fullCheck=false):{ok:boolean;firstBad?:HTMLElement}{
    const excluded=!!el.querySelector<HTMLInputElement>('[data-key=exclude]')?.checked;
    if(excluded){clearFieldErrors(el);return {ok:true};}
    let firstBad:HTMLElement|undefined;
    const mark=(node:HTMLElement|null,msg:string)=>{
      if(!node)return;
      setFieldError(node,msg);
      if(msg&&!firstBad)firstBad=node;
    };
    const nameEl=el.querySelector<HTMLInputElement>('[data-key=name]');
    const textEl=el.querySelector<HTMLTextAreaElement>('[data-key=text]');
    const quoteEl=el.querySelector<HTMLTextAreaElement>('[data-key=quote]');
    const nameVal=(nameEl?.value||'').trim();
    const textVal=(textEl?.value||'').trim();
    const quoteVal=(quoteEl?.value||'').trim();
    mark(nameEl,nameVal?'':'请填写名称或标题（必填）。');
    mark(textEl,textVal?'':'请填写具体内容，说明人物、设定或事件经过（必填）。');
    if(!quoteVal){
      mark(quoteEl,'请从上方原文复制连续片段作为逐字引文（必填）。');
    }else if(quoteVal.length>120){
      mark(quoteEl,'逐字引文不能超过 120 字，请精简为最关键的原句。');
    }else{
      const probe=problems(item({kind:'person',name:nameVal||'占位',text:textVal||'占位',quote:quoteVal}),u);
      const quoteBad=probe.find(p=>/引文/.test(p));
      mark(quoteEl,quoteBad?'逐字引文须与上方原文逐字一致，请直接从原文复制。':'');
    }
    if(fullCheck){
      const raw:Record<string,unknown>={};
      for(const f of el.querySelectorAll<HTMLInputElement>('[data-key]')){
        const k=f.dataset.key!;
        raw[k]=k==='day'?f.value.trim()?Number(f.value):null:k==='keys'||k==='people'||k==='aliases'?names(f.value):f.value;
      }
      const r=item(raw),allIssues=problems(r,u);
      const dayEl=el.querySelector<HTMLInputElement>('[data-key=day]');
      const timeEl=el.querySelector<HTMLInputElement>('[data-key=time]');
      const resultEl=el.querySelector<HTMLInputElement>('[data-key=result]');
      const dayMsg=allIssues.find(p=>/相对日|天数|整数/.test(p))||'';
      const timeMsg=allIssues.find(p=>/时间|HH:MM/.test(p))||'';
      const resultMsg=allIssues.find(p=>/结果/.test(p))||'';
      mark(dayEl,dayMsg);
      mark(timeEl,timeMsg);
      mark(resultEl,resultMsg);
    }
    return {ok:!firstBad,firstBad};
  }
  function step(where:string){
    pane(0);
    const box=find('.ws-input'),target=find(where==='run'?'#at-execute':where==='advanced'?'#at-advanced':'#at-apply');
    if(where==='advanced'){
      const configs=[...target.querySelectorAll<HTMLDetailsElement>(':scope > details.at-config')];
      if(configs.length&&!configs.some(d=>d.open))configs[0].open=true;
    }
    box.scrollTop+=target.getBoundingClientRect().top-box.getBoundingClientRect().top-12;
    dialog.querySelectorAll<HTMLElement>('nav button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.step===where)));
  }
  const selectedModelLabel=(k:string)=>{
    const el=find<HTMLSelectElement>('#at-'+k);
    const v=el?.value||'';
    return modelChoices().find(o=>o.id===v)?.label||el?.selectedOptions?.[0]?.textContent?.trim()||'未选择';
  };
  const currentModelSummary=()=>{
    const em=selectedModelLabel('model'),rm=selectedModelLabel('review');
    return em===rm?`提取/终审「${em}」`:`提取「${em}」 / 终审「${rm}」`;
  };
  function fast(){
    tick('pref-scope').value='once';preset.changeScope();
    const fastPlan=computeFastModePlan({
      usdLimit:Number(value('usd')),
      extractModel:selectedModelLabel('model'),
      reviewModel:selectedModelLabel('review'),
    });
    const conc=fastPlan.concurrency;
    for(const [id,v] of Object.entries({size:'quality',parallel:conc,audit:conc,workers:conc,merge:1,reviewChars:128000,
      output:0,reviewOutput:0,rpm:fastPlan.rpm,calls:0,retries:3,timeout:Math.max(600,Number(value('timeout'))||0)}))tick(id).value=String(v);
    for(const id of ['limitAll','roundAll','fill','split'])tick(id).checked=true;
    tick('limit').disabled=tick('round').disabled=true;
    clearFieldErrors(find('#at-advanced'));
    schedule();coverage();step('run');
    status(fastPlan.statusMessage,fastPlan.cappedByNoUsdLimit);
  }
  let onLayerDismiss:(()=>void)|undefined;
  function ask(title:string,message:string,label:string,fn:()=>unknown){
    const prev=onLayerDismiss;onLayerDismiss=undefined;prev?.();
    action=fn;layer.hidden=false;find('article h3').textContent=title;find('.ws-message').textContent=message;
    btn('yes').hidden=false;btn('yes').disabled=false;btn('yes').textContent=label;lock();btn('back').focus();
  }
  function dismiss(){
    const cb=onLayerDismiss;onLayerDismiss=undefined;cb?.();
    layer.hidden=true;action=undefined;btn('yes').hidden=false;layer.querySelector('.ws-options [role=alert]')?.remove();layer.querySelector('.at-line')?.remove();layer.querySelector('.at-coverage-panel')?.remove();layer.querySelector('.at-alias-panel')?.remove();layer.querySelector('.at-profiles-layer')?.remove();lock();
  }
  function guard(fn:()=>unknown){
    if(!dirty)return fn();
    ask('核对内容尚未保存','请返回点击「保存并确认本段」，或放弃未保存的编辑。','放弃编辑',()=>{dirty=false;drawEditor();return fn();});
  }
  async function run(fn:()=>unknown){
    if(ac||!live())return;
    try{
      ac=new AbortController();lock();await fn();
    }catch(e){
      if(ac?.signal.aborted){
        clearErrorBanner();
        status('已停止 · 已完成的进度保留，可继续解析。',true);
      }else{
        showErrorBanner(e,'操作未能完成');
        status(formatFooterError(e),true);
      }
    }finally{
      const ran=task.running;
      if(sync)await sync.end();
      task.finish(find('footer span').textContent||'');ac=undefined;bar.hidden=true;lock();
      if(ran&&live()&&preset.finish()){schedule();coverage();}
    }
  }
  function check(){
    ac!.signal.throwIfAborted();
    if(!live())throw Error('请重新打开当前角色的解析中心。');
  }
  let revised=new Set<string>();
  let currentDiff:WorldbookDiff|undefined;
  let swapConfirmed=false;
  let swapRestorePlan:BaselineRestorePlan|null=null;
  let modifiedBypassHashes=new Set<string>();
  let groupSummary:WorldbookGroupSummary|undefined;
  let groupSelectedKeys:Set<string>|null=null;
  let groupsExpanded=false;
  const isGroupFilterActive=()=>!!groupSummary?.shouldShowBar&&groupSelectedKeys!==null;
  const scopedScanUnits=():Unit[]=>{
    const all=scan?.units||[];
    if(!isGroupFilterActive())return all;
    return all.filter(u=>{
      const gk=groupSummary?.entryToGroup.get(u.hash);
      return !!gk&&groupSelectedKeys!.has(gk);
    });
  };
  const heldBack=(u:Unit)=>!cache[u.hash]&&revised.has(u.hash)&&!modifiedBypassHashes.has(u.hash);
  function updateProfileButton(){
    const pBtn=dialog.querySelector<HTMLButtonElement>('#at-profile-btn');
    if(!pBtn)return;
    const reg=getCardProfileRegistry(baseCard);
    const lbl=formatProfileLabel(baseCard,activeProfileId);
    const isSingleDefault=reg.profiles.length===0&&activeProfileId===DEFAULT_WORLD_PROFILE_ID;
    pBtn.dataset.multiProfile=isSingleDefault?'0':'1';
    pBtn.textContent=isSingleDefault?'档案：默认 ▾':`档案：${lbl.name} ▾`;
    pBtn.title=isSingleDefault
      ?'世界观档案（当前为默认档案；多世界观/MOD 卡可在此新建独立档案隔离解析数据）'
      :`当前世界观档案：${lbl.name}（点击管理或切换档案）`;
  }
  updateProfileButton();
  function resolveActiveBaseline():WorldbookBaseline|undefined{
    const camp=engine.campaign?.()??host.getCampaign?.();
    if(camp&&normalizeWorldProfileId(camp.worldProfileId)===activeProfileId&&camp.worldBaseline){
      const cleanCamp=sanitizeWorldbookBaseline(camp.worldBaseline);
      if(cleanCamp)return cleanCamp;
    }
    return sanitizeWorldbookBaseline(currentWorldBaseline);
  }
  function buildCurrentBaseline(includedUnits:readonly Unit[]):WorldbookBaseline|undefined{
    if(!scan)return undefined;
    const selectedBookNames=set.books.filter(b=>b.selected).map(b=>b.name);
    const includeDisabled=!!dialog.querySelector<HTMLInputElement>('#at-include-disabled')?.checked;
    const extractInitVar=!!dialog.querySelector<HTMLInputElement>('#at-extract-initvar')?.checked;
    const ejsIncludeReferenced=!!dialog.querySelector<HTMLInputElement>('#at-include-ejs')?.checked;
    const unitHashes=(includedUnits.length?includedUnits:scan.units).map(u=>u.hash);
    return buildWorldbookBaseline({
      profileId:activeProfileId,
      books:selectedBookNames,
      includeDisabled,
      extractInitVar,
      ejsIncludeReferenced,
      entries:scan.rawEntries??[],
      unitHashes,
    });
  }
  async function persistBaselineToPeriod(nextBaseline:WorldbookBaseline):Promise<WorldbookBaseline>{
    const canRemote=!!sync&&!sync.warning&&!sync.card.blocked;
    let saved:CardPeriodState;
    try{
      saved=await updateCardPeriodState(owner,set.card,{worldBaseline:nextBaseline},canRemote?{
        beforeEdit:()=>sync!.beforeEdit([]),
        syncSave:state=>sync!.save({focus:state}),
      }:{});
    }catch{
      saved=await updateCardPeriodState(owner,set.card,{worldBaseline:nextBaseline});
    }
    currentWorldBaseline=sanitizeWorldbookBaseline(saved.worldBaseline)??nextBaseline;
    return currentWorldBaseline;
  }
  function recomputeModifiedBypass(){
    modifiedBypassHashes=new Set<string>();
    if(!scan||!currentDiff?.hasBaseline||!currentDiff.modified.length)return;
    const modKeys=new Set(currentDiff.modified.map(m=>m.key));
    for(const u of scan.units){
      if(u.refs.some(r=>modKeys.has(entryCompositeKey(r.book,r.uid)))){
        modifiedBypassHashes.add(u.hash);
      }
    }
    for(const m of currentDiff.modified){
      for(const h of m.current?.unitHashes||[])modifiedBypassHashes.add(h);
    }
  }
  function computeDiffForCurrentScan(baselineOverride?:WorldbookBaseline){
    if(!scan){
      currentDiff=undefined;
      modifiedBypassHashes=new Set();
      return;
    }
    const activeBase=baselineOverride!==undefined?baselineOverride:resolveActiveBaseline();
    const selectedBookNames=set.books.filter(b=>b.selected).map(b=>b.name);
    currentDiff=diffWorldbookBaseline(activeBase,scan.rawEntries??[],{
      currentBooks:selectedBookNames,
      unreadableBooks:scan.errors,
      currentActiveUnitHashes:scan.units.map(u=>u.hash),
    });
    recomputeModifiedBypass();
  }
  function computeIncrementalDelta(){
    if(!currentDiff?.hasBaseline)return {changedKeys:new Set<string>(),modifiedKeys:new Set<string>(),deltaUnits:[] as Unit[],unapprovedDelta:[] as Unit[]};
    const changedKeys=new Set<string>([
      ...currentDiff.addedOrEnabled.map(i=>i.key),
      ...currentDiff.modified.map(i=>i.key),
    ]);
    const modifiedKeys=new Set<string>(currentDiff.modified.map(i=>i.key));
    const touchesChanged=(u:Unit)=>u.refs.some(r=>changedKeys.has(entryCompositeKey(r.book,r.uid)));
    const deltaUnits=units.filter(u=>touchesChanged(u)&&!cache[u.hash]?.reviewed&&!sync?.blocked(u.hash));
    const unapprovedDelta=units.filter(u=>touchesChanged(u)&&!!cache[u.hash]?.reviewed&&!cache[u.hash]?.approved&&!cache[u.hash]?.omitted&&!sync?.blocked(u.hash));
    return {changedKeys,modifiedKeys,deltaUnits,unapprovedDelta};
  }
  function renderDiffBanner(){
    const banner=dialog.querySelector<HTMLElement>('#at-diff-banner');
    if(!banner)return;
    if(!scan||!currentDiff||!currentDiff.hasBaseline||(currentDiff.changeCount===0&&currentDiff.missingBooks.length===0)){
      banner.hidden=true;
      banner.classList.remove('at-diff-swap','is-highlighted');
      banner.replaceChildren();
      return;
    }
    banner.hidden=false;
    const addedN=currentDiff.addedOrEnabled.length;
    const modN=currentDiff.modified.length;
    const remN=currentDiff.disabledOrRemoved.length;
    const summaryLine=`+${addedN} 新增/新开启 · ~${modN} 内容修改 · -${remN} 停用/移除`;
    const missingLine=currentDiff.missingBooks.length
      ?`<small class="at-diff-warn">缺失原基线世界书：${esc(currentDiff.missingBooks.join('、'))}</small>`
      :'';
    const unreadableLine=currentDiff.unreadableBooks.length
      ?`<small class="at-diff-warn">暂未读到：${esc(currentDiff.unreadableBooks.join('、'))}</small>`
      :'';
    if(currentDiff.suspectedWorldSwap&&!swapConfirmed){
      banner.classList.add('at-diff-swap');
      const pct=Math.min(100,Math.round(currentDiff.changeRatio*100));
      const restoreHtml=swapRestorePlan?`<div class="at-swap-restore-dialog" role="alertdialog" aria-label="确认恢复本局世界书开关">
        <strong>确认恢复本局世界书开关（写入前自动导出原书 JSON 备份）</strong>
        <p class="at-diff-summary">将开启 ${swapRestorePlan.totalEnable} 条 · 将关闭 ${swapRestorePlan.totalDisable} 条 · 保持停用 ${swapRestorePlan.totalKeptDisabled} 条 · 跳过未记录 ${swapRestorePlan.totalSkippedUnrecorded} 条</p>
        ${swapRestorePlan.editableBooks.length?`<small>涉及可编辑世界书：${esc(swapRestorePlan.editableBooks.map(b=>`${b.book}（+${b.enableCount}/-${b.disableCount}）`).join('、'))}</small>`:''}
        ${swapRestorePlan.uneditableBooks.length?`<small class="ws-error">只读内嵌书无法自动改写：${esc(swapRestorePlan.uneditableBooks.map(b=>`${b.book}（${b.changeCount} 项）`).join('、'))}</small>`:''}
        ${swapRestorePlan.missingBooks.length?`<small class="ws-error">未挂载的基线世界书：${esc(swapRestorePlan.missingBooks.join('、'))}</small>`:''}
        ${!swapRestorePlan.hasChanges?'<small>可编辑世界书中没有需要切换的条目开关。</small>':''}
        <div class="at-diff-actions">
          <button type="button" class="ws-primary" data-do="swapRestoreConfirm"${swapRestorePlan.hasChanges?'':' disabled'}>导出备份并确认恢复</button>
          <button type="button" data-do="swapRestoreCancel">取消</button>
        </div>
      </div>`:'';
      banner.innerHTML=`<div class="at-diff-head"><strong>⚠ 疑似切换了其他世界观或世界书开关（已暂停直接增量同步）</strong></div>
        <div class="at-diff-summary">相对基线（${currentDiff.baselineActiveCount} 条启用）检测到 ${esc(summaryLine)}（约 ${pct}% 变动）。为防止误混入另一套世界观，请先选择：</div>
        ${missingLine}${unreadableLine}
        <div class="at-diff-actions">
          <button type="button" class="ws-primary" data-do="swapRestore">一键恢复本局世界书开关</button>
          <button type="button" data-do="swapProfile">新建 / 切换独立世界观档案</button>
          <button type="button" data-do="swapContinue">确认本局有意大改，继续增量同步</button>
        </div>
        ${restoreHtml}`;
      return;
    }
    banner.classList.remove('at-diff-swap');
    const {deltaUnits,unapprovedDelta}=computeIncrementalDelta();
    const costHint=deltaUnits.length>0
      ?`仅增量解析 ${deltaUnits.length} 段新增/修改片段（未变条目 0 费用命中缓存）。`
      :unapprovedDelta.length>0
        ?`新增/修改的 ${unapprovedDelta.length} 段已终审，请确认后即可 0 费用完成入库与热更新。`
        :'未变条目 0 费用命中缓存（无需调用模型），可直接清理移除项并热更新本局。';
    banner.innerHTML=`<div class="at-diff-head"><strong>世界书变动检测（0 费用基线对比）</strong><span>${esc(summaryLine)}</span></div>
      <small class="at-diff-summary">${esc(costHint)}</small>
      ${missingLine}${unreadableLine}
      <div class="at-diff-actions"><button type="button" class="ws-primary" data-do="incrementalSync">仅解析变动并热更新本局</button></div>`;
  }
  function renderEjsBar(){
    const barEl=dialog.querySelector<HTMLElement>('#at-ejs-bar');
    if(!barEl)return;
    const ejsRefs=scan?.ejsRefs;
    if(!scan||!ejsRefs||(ejsRefs.count===0&&!ejsRefs.hasDynamicRefs&&ejsRefs.unselectedBooks.length===0)){
      barEl.hidden=true;
      barEl.replaceChildren();
      return;
    }
    barEl.hidden=false;
    const included=!!dialog.querySelector<HTMLInputElement>('#at-include-ejs')?.checked;
    const includeDisabled=!!dialog.querySelector<HTMLInputElement>('#at-include-disabled')?.checked;
    const headText=ejsRefs.count>0
      ?`发现 <b>${ejsRefs.count}</b> 条脚本引用的停用条目${included?'（已纳入本次扫描）':includeDisabled?'（已随「临时包含已停用条目」纳入）':'（当前未纳入）'}`
      :'检测到脚本动态引用世界书条目';
    const actionsHtml=ejsRefs.count>0
      ?`<div class="at-ejs-actions"><button type="button" data-do="toggleEjsInclude">${included?'关闭脚本引用包含':'一键包含脚本引用条目'}</button><button type="button" data-do="selectEjsOnly">仅选脚本引用条目</button></div>`
      :'';
    const unselectedHint=ejsRefs.unselectedBooks.length
      ?`<small class="at-ejs-hint">提示：脚本还引用了未勾选的世界书（${esc(ejsRefs.unselectedBooks.join('、'))}），如需解析请在书源中勾选并重扫。</small>`
      :'';
    const dynamicHint=ejsRefs.hasDynamicRefs
      ?`<small class="at-ejs-hint">提示：检测到动态表达式引用${ejsRefs.dynamicCallers.length?'（'+esc(ejsRefs.dynamicCallers.join('、'))+'）':''}，静态扫描不执行脚本、无法穷举运行时变量值，必要时可勾选「临时包含已停用条目」。</small>`
      :'';
    barEl.innerHTML=`<div class="at-ejs-head"><span>${headText}</span>${actionsHtml}</div>${unselectedHint}${dynamicHint}`;
  }
  function renderGroupsBar(){
    const wrapEl=dialog.querySelector<HTMLDetailsElement>('#at-groups-wrap');
    const summaryEl=dialog.querySelector<HTMLElement>('#at-groups-summary');
    const chipsEl=dialog.querySelector<HTMLElement>('#at-groups-chips');
    const moreBtn=dialog.querySelector<HTMLButtonElement>('#at-groups-more');
    if(!wrapEl||!summaryEl||!chipsEl||!moreBtn)return;
    if(!scan||!groupSummary||!groupSummary.shouldShowBar){
      wrapEl.hidden=true;
      chipsEl.replaceChildren();
      return;
    }
    wrapEl.hidden=false;
    const totalGroups=groupSummary.groups.length;
    summaryEl.textContent=groupSelectedKeys===null
      ?`按标题分组筛选（共 ${totalGroups} 组 · 已全选）`
      :`按标题分组筛选（已选 ${groupSelectedKeys.size} / ${totalGroups} 组 · ${units.length} 段）`;
    const MAX_CHIPS=8;
    const visible=groupsExpanded?groupSummary.groups:groupSummary.groups.slice(0,MAX_CHIPS);
    const hiddenCount=totalGroups-visible.length;
    if(totalGroups<=MAX_CHIPS){
      moreBtn.hidden=true;
      moreBtn.textContent='';
    }else{
      moreBtn.hidden=false;
      moreBtn.textContent=groupsExpanded?'收起更多分组':`+${hiddenCount} 更多分组`;
    }
    chipsEl.innerHTML=visible.map(g=>{
      const isSel=groupSelectedKeys===null||groupSelectedKeys.has(g.key);
      return `<button type="button" class="at-group-chip" data-do="toggleGroup" data-group-key="${esc(g.key)}" aria-pressed="${isSel?'true':'false'}">${esc(g.label)} (${g.enabled}/${g.total})</button>`;
    }).join('');
    btn('groupsAll').disabled=groupSelectedKeys===null;
    btn('groupsNone').disabled=groupSelectedKeys!==null&&groupSelectedKeys.size===0;
  }
  function applyGroupSelection(){
    picked.clear();
    pool=undefined;
    showRange();
    if(selected&&!units.includes(selected))selected=units[0];
    page=0;
    draw();
  }
  function toggleGroupFilter(gKey:string){
    if(!groupSummary?.shouldShowBar)return;
    const validKeys=new Set(groupSummary.groups.map(g=>g.key));
    if(!validKeys.has(gKey))return;
    if(groupSelectedKeys===null){
      groupSelectedKeys=new Set(validKeys);
      groupSelectedKeys.delete(gKey);
    }else if(groupSelectedKeys.has(gKey)){
      groupSelectedKeys.delete(gKey);
    }else{
      groupSelectedKeys.add(gKey);
    }
    if(groupSelectedKeys.size>=validKeys.size)groupSelectedKeys=null;
    applyGroupSelection();
    status(groupSelectedKeys===null
      ?'已恢复全部分组（共 '+units.length+' 段）。'
      :'已按标题分组筛选：选中 '+groupSelectedKeys.size+' / '+validKeys.size+' 组（'+units.length+' 段，不改动缓存哈希）。');
  }
  const refreshable=(u:Unit)=>{
    const b=cache[u.hash];
    return !heldBack(u)&&!sync?.blocked(u.hash)&&!b?.edited&&!b?.approved&&!b?.omitted&&!b?.items.some(i=>i.exclude);
  };
  function schedule(){
    const pending=plan(units.filter(u=>refreshable(u)),cache,size(),errors);
    const merge=config.merge(),total=requestCount(pending,merge),current=pending.slice(0,config.limit('limit')),now=requestCount(current,merge);
    const fresh=current.filter(b=>!b.reviewOnly).length;
    find('#at-cost').textContent='剩余约 '+total+' 次请求 · 本轮 '+current.length+' 组\n提取 '+fresh+' 次 + 终审约 '+(now-fresh)+' 批，预计 '+now+' 次。按每批装满估算，长资料、拆分和重试会增加次数。'+(tick('fill').checked?'缺失剧情、长段无结果和写满后的补查另计。':'')+(pending.some(b=>b.units.some(u=>errors.has(u.hash)))?'失败片段会改用小组。':'');
    const speedEl=find('#at-speed');
    const curUsd=Number(value('usd'));
    const curParallel=Number(value('parallel'))||0;
    const curAudit=Number(value('audit'))||0;
    const curRpm=Number(value('rpm'))||0;
    const speedBase=preset.label()+' · '+(find<HTMLSelectElement>('#at-size').selectedOptions?.[0]?.textContent||'')+' · 提取 '+value('parallel')+' 路 · 终审 '+value('audit')+' 路'+(curRpm>0?' · 限速 '+curRpm+' 次/分':'');
    const protectNotice=describeFastProtectionNotice({usdLimit:curUsd,parallel:curParallel,audit:curAudit,isOnceScope:preset.label()==='仅本轮'});
    speedEl.innerHTML=`<span>${esc(speedBase)}</span> · <strong class="at-model-badge">当前模型：${esc(currentModelSummary())}</strong>`+(protectNotice?` <span class="ws-error">${esc(protectNotice)}</span>`:'');
    find('#at-estimate').textContent=(current.length?'常规续跑 · '+find('#at-cost').textContent:'常规解析已完成。可以审核结果或应用到本局。')+
      (job?'\n重读另计 · 最多 '+Math.min(units.filter(refreshable).length,config.limit('limit'))+' 段。未确认的旧结果会重新提取。':'');
    return pending;
  }
  function showRange(){
    const all=scopedScanUnits();
    ({units,reasons}=chooseDetail(all,outline,focus,supplement?{}:cache));
    brief=focus.enabled?overviewRows(all,outline,reasons,cache):[];
    btn('full').setAttribute('aria-pressed',String(!focus.enabled));
    btn('rough').setAttribute('aria-pressed',String(focus.enabled));
    find('#at-range').hidden=!focus.enabled;
    tick('linked').checked=focus.linked;tick('important').checked=focus.important;tick('uncertain').checked=focus.uncertain;
    find('#at-ranges').innerHTML=focus.ranges.map((r,i)=>`<button data-drop="${i}">${esc(formatRange(r))}　×</button>`).join('')+
      (focus.pins.length?`<button data-do="unpin">取消手动指定的 ${focus.pins.length} 段</button>`:'')+
      (focus.adopted?.length?`<button data-do="unadopt">取消采纳的 ${focus.adopted.length} 段</button>`:'');
    const counts=new Map<string,number>();
    for(const v of reasons.values())counts.set(v,(counts.get(v)||0)+1);
    const unknown=all.filter(u=>!outline.get(u.hash)?.length&&!inside(u)&&!cache[u.hash]?.omitted).length;
    find('#at-map').textContent=[
      ...[...counts].map(([k,n])=>k+' '+n+' 段'),
      '共精读 '+units.length+' 段 · 简线 '+brief.length+' 条 · 未定时间另有 '+unknown+' 段',
      origin!==undefined?'公历第 0 天 · '+dateText(origin):'',
      '时间来自原文提及，可能是回忆、假设或计划。未定资料可逐段指定。'
    ].filter(Boolean).join('\n');
  }
  function coverage(){
    if(!pool&&scan&&(focus.enabled||Object.keys(notes).length))pool=candidates(scopedScanUnits(),outline,cache);
    queue=[];suggested.clear();doubt.clear();core.clear();
    let read=0,global=0,failed=0;
    if(focus.enabled&&pool)for(const [hash,c] of pool){
      if(inside(c.unit))continue;
      const h=hintFor(c,notes);
      if(!h){
        if(!heldBack(c.unit)&&!sync?.blocked(hash,true))queue.push(c);
        if(scoutErrors.has(hash)){doubt.add(hash);failed++;}
        continue;
      }
      read++;
      if(recommend(c,h,focus)){suggested.add(hash);if(h.scope==='global')global++;}
      else{
        if(h.scope==='unknown'||h.confidence==='low')doubt.add(hash);
        if(h.core)core.add(hash);
      }
    }
    const remaining=scoutPlan(queue,scoutErrors).length;
    const next=Math.min(remaining,config.limit('round'));
    find('#at-coverage').textContent=[
      '范围外已粗读 '+read+' 段 · 待查 '+queue.length+' 段'+(failed?'（含失败 '+failed+' 段）':''),
      '建议精读 '+suggested.size+' 段（同期 '+(suggested.size-global)+' · 跨期关键 '+global+'）',
      '存疑或失败 '+doubt.size+' 段 · 其他 '+(read-suggested.size-doubt.size+failed)+' 段',
      '剩余约 '+remaining+' 次请求 · 这轮 '+next+' 组，拆分与重试另计'
    ].join('\n');
    btn('scout').disabled=!next||!!scan?.errors.length||!!expand;
    btn('adopt').disabled=btn('suggest').disabled=!suggested.size;
    btn('doubt').disabled=!doubt.size;
    btn('core').disabled=!core.size;
    btn('core').textContent='核对未入选的关键资料 · '+core.size+' 段';
  }
  function summary(u:Unit){
    const h=note(u),c=pool?.get(u.hash);
    if(!h||!c)return '';
    const times=h.links.map(l=>c.anchors[l.id-1].mark.label);
    return ['AI 推测',h.kind==='other'?'其他':kinds[h.kind],h.core?'关键':'',scopes[h.scope],...times,'依据'+strengths[h.confidence]].filter(Boolean).join(' · ');
  }
  function annotations(u:Unit){
    const h=note(u),c=pool?.get(u.hash);
    if(!h||!c)return scoutErrors.has(u.hash)?renderErrorCard(scoutErrors.get(u.hash),{titlePrefix:'粗读本段失败',compact:true}):'';
    return `<div class="ws-audit"><strong>${esc(summary(u))}</strong>
      <span>${esc(h.why)}</span><small>本段引文「${esc(h.quote)}」</small>
      ${h.links.map(l=>{
        const {unit,mark}=c.anchors[l.id-1],ref=unit.refs[0];
        return `<button data-unit="${unit.hash}">关联原文 · ${esc(mark.label)} · ${esc(ref.title||ref.book)} #${esc(ref.uid)}<br>「${esc(l.quote)}」</button>`;
      }).join('')}
      <small>${esc(h.model)} · 仅作选段依据，不作为事件日期。</small></div>`;
  }
  function showFilter(k:string){
    picked.clear();find<HTMLSelectElement>('#at-filter').value=k;tick('find').value='';page=0;drawList();list.scrollTop=0;pane(1);
  }
  async function applyFocus(filter=''){
    picked.clear();showRange();selected=units[0];page=0;tick('find').value='';find<HTMLSelectElement>('#at-filter').value=filter;
    draw();list.scrollTop=0;
    status(focus.enabled?'已按范围重新排队 · 选择更多时段可接着补全。':'全书精读 · 复用已完成的片段。');
    await remember();
  }
  async function addRange(r:Range){
    if(!r||![...outline.values()].some(ms=>matches(ms,r)||focus.uncertain&&possible(ms,r)))throw Error('当前来源没有匹配的时间线索。可以查看未定时间或手动指定片段。');
    if(!focus.ranges.some(x=>x.axis===r.axis&&x.lo===r.lo&&x.hi===r.hi)){
      focus.ranges.push({axis:r.axis,lo:r.lo,hi:r.hi});
    }
    await applyFocus();
  }
  async function pin(u:Unit){
    focus.enabled=true;
    if(focus.adopted?.includes(u.hash))focus.adopted=focus.adopted.filter(h=>h!==u.hash);
    else if(note(u)&&!inside(u))focus.adopted=[...focus.adopted||[],u.hash];
    else focus.pins=focus.pins.includes(u.hash)?focus.pins.filter(h=>h!==u.hash):[...focus.pins,u.hash];
    await applyFocus();selected=u;drawEditor();drawList();
  }
  const issues=(u:Unit)=>{
    const b=cache[u.hash];
    if(!b)return [];
    return [...(u.gate?['请核对引文和解锁范围。本段需逐段确认。']:[]),...b.issues,...(b.skip?[b.skip]:[]),...b.items.filter(r=>!r.exclude).flatMap(r=>problems(r,u)),
      ...peers(u,b,index).map(x=>'同名或同一组关系，请核对 · '+x)];
  };
  const flagged=(u:Unit)=>heldBack(u)||!!errors.get(u.hash)||!!cache[u.hash]?.reviewed&&!cache[u.hash].approved&&!!issues(u).length;
  // Selection spans pages, never a hidden filter or a different reading scope.
  const picked=new Set<string>();
  let filtered:Unit[]=[],lastShownCount=0;
  const proofFailed=(u:Unit)=>errors.get(u.hash)?.startsWith('原文修订');
  const retryable=(u:Unit)=>refreshable(u)&&errors.has(u.hash)&&!proofFailed(u);
  const evidenceIssue=(u:Unit)=>{
    const b=cache[u.hash];
    return !!b?.reviewed&&!b.omitted&&b.items.some(i=>!i.exclude&&blockingProblems(i,u).length>0);
  };
  const canPass=(u:Unit)=>{
    const b=cache[u.hash];
    return !!b?.reviewed&&!b.omitted&&!b.approved&&!errors.has(u.hash)&&!sync?.blocked(u.hash)&&!hasReviewIssues(b)&&
      b.items.some(i=>!i.exclude)&&b.items.every(i=>i.exclude||!blockingProblems(i,u).length);
  };
  function bulkAutoCount(){
    return planBulkAuto(units,cache,{
      hasError:h=>errors.has(h),
      isBlocked:h=>!!sync?.blocked(h),
      isFlagged:flagged,
    }).touched.length;
  }
  function tally(){
    const chosen=filtered.filter(u=>picked.has(u.hash));
    const n=chosen.length;
    const hasTrash=n&&chosen.every(u=>cache[u.hash]?.deleted);
    btn('acceptMany').hidden=!!hasTrash;
    find('#at-picked').textContent=!filtered.length&&lastShownCount>0
      ?'解析后可批量选择（当前 '+lastShownCount+' 段）'
      :'已选 '+n+' / '+filtered.length+' 段 · 跨页';
    find('#at-batch-actions').hidden=!n;
    btn('selectAll').disabled=n===filtered.length;
    btn('reverse').disabled=!filtered.length;
    btn('selectNone').disabled=!n;
    btn('acceptMany').disabled=!chosen.some(canPass);
    btn('writeMany').disabled=!chosen.some(u=>cache[u.hash]?.approved&&!cache[u.hash].omitted);
    btn('writeMany').hidden=!!supplement||!!hasTrash;
    btn('restoreMany').hidden=!chosen.some(u=>cache[u.hash]?.deleted);
    btn('deleteMany').hidden=!chosen.some(u=>!cache[u.hash]?.omitted);
    if(job){
      const ready=job.enabled()&&!scan?.errors.length&&!expand;
      const redo=(n?chosen:units).filter(refreshable);
      btn('refreshRead').disabled=!ready||!redo.length;
      btn('refreshRead').title='需要重新调用模型，原来的已确认记录不变。';
      btn('refreshRead').textContent=n?'逐段重读所选 · '+redo.length+' 段':'逐段重读未确认资料';
      const repair=redo.filter(u=>evidenceIssue(u)&&!retryable(u)).length;
      btn('fixProof').hidden=!ready||!repair;
      btn('fixProof').textContent=(n?'修正所选引文和缺项 · ':'修正引文和缺项 · ')+repair+' 段';
      btn('fixProof').title='只请模型修正引文对不上或缺少必填内容的记录。每段单独核对，保留其他资料。';
      const failed=units.filter(retryable).length;
      btn('recoverRead').hidden=!ready||failed===0;
      btn('recoverRead').textContent='仅补上次失败 · '+failed+' 段';
      btn('recoverRead').title='包括重读时保留旧结果的片段。复用服务器有效草稿，只重试出错的步骤。';
    }
  }
  function syncBookSummary(){
    const sum=dialog.querySelector<HTMLElement>('#at-books-summary');
    const selected=set.books.filter(b=>b.selected).length;
    const withInitVar=!!dialog.querySelector<HTMLInputElement>('#at-extract-initvar')?.checked;
    const withEjs=!!dialog.querySelector<HTMLInputElement>('#at-include-ejs')?.checked;
    if(sum)sum.textContent='选择来源与扫描详情 · 已选 '+selected+' / '+set.books.length+(withInitVar?' · 含 InitVar 提炼':'')+(withEjs?' · 含脚本引用':'');
    const hint=dialog.querySelector<HTMLElement>('#at-chat-books-hint');
    if(!hint)return;
    const uncheckedChat=set.books.filter(b=>b.role==='本聊天'&&!b.selected);
    if(!uncheckedChat.length){hint.hidden=true;hint.replaceChildren();return;}
    const names=uncheckedChat.map(b=>b.name).slice(0,3).join('、')+(uncheckedChat.length>3?' 等 '+uncheckedChat.length+' 本':'');
    hint.hidden=false;
    hint.innerHTML='<span>'+esc('提示：当前聊天另有 '+uncheckedChat.length+' 本世界书未勾选（'+names+'），勾选后会一并纳入解析。')+'</span> <button type="button" data-do="includeChatBooks">勾选并重扫</button>';
  }
  function flushFind(){
    if(findTimer===undefined)return;
    clearTimeout(findTimer);findTimer=undefined;
    if(!live())return;
    picked.clear();page=0;drawList();list.scrollTop=0;
  }
  function select(mode:'all'|'reverse'|'clear'){
    flushFind();
    for(const {hash} of filtered)if(mode==='clear'||mode==='reverse'&&picked.has(hash))picked.delete(hash);else picked.add(hash);
    for(const el of list.querySelectorAll<HTMLInputElement>('input[data-pick]'))el.checked=picked.has(el.dataset.pick!);
    tally();
  }
  function selectPeopleOrg(){
    if(findTimer!==undefined){clearTimeout(findTimer);findTimer=undefined;}
    picked.clear();
    find<HTMLSelectElement>('#at-filter').value='people_org';
    tick('find').value='';
    page=0;
    drawList();
    select('all');
    list.scrollTop=0;
    if(!lastShownCount){
      status('当前精读范围内暂无人物或组织条目。');
    }else if(!filtered.length){
      status('已筛选人物与组织条目（共 '+lastShownCount+' 段）；请先完成解析后再批量勾选或重读。');
    }else{
      status('已筛选人物与组织条目（共 '+lastShownCount+' 段），已选中 '+filtered.length+' 段可批量操作片段。');
    }
  }
  function batchEdit(op:'accept'|'delete'|'restore'){
    flushFind();
    const chosen=filtered.filter(u=>picked.has(u.hash));
    const affected=chosen.filter(u=>op==='accept'?canPass(u):op==='restore'?cache[u.hash]?.deleted:!cache[u.hash]?.omitted);
    const skippedReviewIssues=op==='accept'
      ?chosen.filter(u=>!canPass(u)&&!!cache[u.hash]?.reviewed&&!cache[u.hash]?.omitted&&!cache[u.hash]?.approved&&hasReviewIssues(cache[u.hash])).length
      :0;
    const title=op==='accept'?'批量通过':op==='restore'?'恢复选中':'批量删除';
    const warn=affected.filter(flagged).length;
    if(!affected.length){
      throw Error(
        skippedReviewIssues
          ?`所选片段含 ${skippedReviewIssues} 段「待复核终审异议」，批量通过已自动跳过，请在右侧核对原文后逐段人工确认。`
          :'没有适用的片段。通过前须完成终审、引文与格式检查。',
      );
    }
    ask(title+' '+affected.length+' 段',[
      '已选 '+chosen.length+' 段，本次处理 '+affected.length+' 段，跳过 '+(chosen.length-affected.length)+' 段'+(skippedReviewIssues?'（其中 '+skippedReviewIssues+' 段含「待复核终审异议」，已跳过留待人工复核）':'')+'。',
      op==='delete'?'移至「已删除」。会排除这些解析结果，保留原文、已有资料包和本局，可批量恢复。':
      op==='restore'?'恢复原来的结果及确认状态。不会调用模型。':
      '只通过无终审异议、有资料且引文和格式有效的终审结果。保留原有解锁条件，不直接写入剧情。'+(warn?'其中 '+warn+' 段含纯程序软提醒，请确认能接受。':''),
      '操作覆盖筛选结果的所有页。'
    ].join('\n'),'确认'+title,async()=>{
      const ids=affected.map(u=>u.hash);
      await sync?.beforeEdit(ids);check();
      const old=ids.map(id=>cache[id]);
      for(const id of ids){
        const block=cache[id];
        if(op==='accept')cache[id]={...block,approved:true,bulkApproved:true};
        else if(op==='delete')cache[id]={...block,deleted:true,omitted:true};
        else{cache[id]={...block};delete cache[id].deleted;delete cache[id].omitted;}
      }
      try{await persist(ids);}catch(e){
        ids.forEach((id,i)=>{cache[id]=old[i];});
        await localRecord(owner,key,'write',cache);throw e;
      }
      if(op!=='accept')picked.clear();
      else if(value('filter')==='valid'||value('filter')==='todo'){
        tick('filter').value='done';page=0;
      }
      selected=affected[0];pool=undefined;showRange();draw();
      status('已'+title+' '+ids.length+' 段'+(skippedReviewIssues?'（跳过 '+skippedReviewIssues+' 段待复核终审异议）':'')+'。'+(op==='delete'?'可在「已删除」筛选中恢复。':''));
    });
  }
  function drawList(){
    const q=value('find').trim().toLowerCase(),filter=value('filter');
    const scoutFilter=scoutFilters.includes(filter);
    find('#at-result').textContent=scoutFilter?'仅供选段 · '+suggested.size+' 段建议精读 · '+doubt.size+' 段存疑或失败 · '+queue.length+' 段待查':detailStatus;
    find('#at-heading').textContent=scoutFilter?'AI 粗读':filter==='outside'?'简略时间线':filter==='unknown'?'时间未明':'审核与批量';
    btn('bulk').hidden=btn('bulkAuto').hidden=scoutFilter||filter==='outside'||filter==='unknown';
    const all=scopedScanUnits();
    const source=filter==='pending'?queue.map(c=>c.unit):scoutFilter||filter==='all'||filter==='unknown'?all:units;
    const shown=filter==='outside'?brief.filter(({u,m})=>!q||[m.label,m.line,u.refs[0].title,u.body].join(' ').toLowerCase().includes(q)):source.filter(u=>{
      const b=cache[u.hash];
      const match=scoutFilter?(filter==='suggest'?suggested.has(u.hash):filter==='doubt'?doubt.has(u.hash):filter==='core'?core.has(u.hash):filter==='read'?!!note(u):true):
        (filter==='removed'?!!b?.deleted:filter==='valid'?canPass(u):filter==='invalid'?evidenceIssue(u):filter==='failed'?!b?.omitted&&errors.has(u.hash):filter==='people_org'?isPeopleOrgUnit(u,b):!b?.deleted&&(!filter||filter==='all'||(filter==='gated'?!!u.gate:filter==='initvar'?u.initVar===true:filter==='ejs_ref'?!!u.ejsReferencedBy?.length:filter==='unknown'?!outline.get(u.hash)?.length:filter==='issue'?flagged(u):filter==='todo'?!b?.approved:filter==='done'?b?.approved:b?.items.some(r=>r.kind===filter))));
      return match&&(!q||[u.refs[0].title,u.body,summary(u),note(u)?.why,...(b?.items||[]).map(r=>r.name+r.text)].join(' ').toLowerCase().includes(q));
    }).map(u=>({u,m:undefined}));
    lastShownCount=shown.length;
    filtered=scoutFilter||filter==='outside'?[]:shown.map(s=>s.u).filter(u=>inside(u)&&!sync?.blocked(u.hash)&&!heldBack(u)&&!!cache[u.hash]&&(!cache[u.hash].omitted||cache[u.hash].deleted));
    const choices=new Set(filtered.map(u=>u.hash));
    for(const id of picked)if(!choices.has(id))picked.delete(id);
    find('#at-batch').hidden=scoutFilter||filter==='outside';
    tally();
    const pages=Math.max(1,Math.ceil(shown.length/50));page=Math.max(0,Math.min(pages-1,page));
    find('#at-page').textContent=(page+1)+' / '+pages+' 页 · '+shown.length+(filter==='outside'?' 条':' 段');
    btn('prev').disabled=!page;btn('next').disabled=page+1>=pages;
    const renderListEmpty=()=>{
      if(scan&&scan.units.length>0&&isGroupFilterActive()&&!all.length){
        return renderEmptyState({
          title:'当前未选中任何标题分组',
          desc:'你在第 1 步清空了标题分组筛选。点击下方按钮可恢复全部分组。',
          icon:'inspect',
          actions:[{label:'全选分组',attr:'data-do="groupsAll"',primary:true}],
        });
      }
      if(!scan||!all.length){
        return renderEmptyState({
          title:set.books.length?'尚未扫描到世界书片段':'没有找到可读取的世界书',
          desc:set.books.length?'请在第 1 步勾选要解析的世界书（如需读停用条目可勾选对应开关），再点击扫描世界书。':'请先为角色卡绑定世界书，或勾选本聊天附带的世界书后重新扫描。',
          icon:'recall',
          actions:set.books.some(b=>b.selected)
            ?[{label:'立即扫描所选世界书',attr:'data-do="rescanQuick"',primary:true},{label:'去第 1 步配置书源',attr:'data-do="gotoStep1"'}]
            :[{label:'去第 1 步勾选世界书',attr:'data-do="gotoStep1"',primary:true}],
        });
      }
      if(focus.enabled&&!units.length&&!scoutFilter&&filter!=='outside'&&filter!=='unknown'&&filter!=='all'){
        return renderEmptyState({
          title:'精读范围尚未加入片段',
          desc:'当前处于「粗读世界书」模式，请在第 1 步选择时间段加入精读范围，或直接切回全书精读。',
          icon:'clock',
          actions:[{label:'切回全书精读',attr:'data-do="fullQuick"',primary:true},{label:'查看简略时间线',attr:'data-do="outside"'}],
        });
      }
      const allDone=units.length>0&&units.every(u=>cache[u.hash]?.approved||cache[u.hash]?.omitted);
      if(!q&&allDone&&(filter==='todo'||filter==='issue'||filter==='valid')){
        return renderEmptyState({
          title:'全部片段已审核完毕',
          desc:'当前精读范围共 '+units.length+' 段均已确认或排除。现在可以跳到第 4 步编排原作线、保存到 SQL 数据库或生成世界线草稿。',
          icon:'graph',
          actions:[
            {label:'跳到第 4 步应用入库',attr:'data-do="gotoApply"',primary:true},
            {label:'查看已确认片段',attr:'data-do="showDone"'},
          ],
        });
      }
      if(!q&&filter==='failed'){
        return renderEmptyState({
          title:'没有失败片段',
          desc:'当前精读范围内暂无失败记录。可以清空筛选条件浏览全部片段。',
          icon:'inspect',
          actions:[{label:'清空筛选条件',attr:'data-do="clearFilter"',primary:true}],
        });
      }
      if(!q&&filter==='removed'){
        return renderEmptyState({
          title:'已删除列表为空',
          desc:'目前没有被批量删除的片段。',
          icon:'inspect',
          actions:[{label:'清空筛选条件',attr:'data-do="clearFilter"',primary:true}],
        });
      }
      return renderEmptyState({
        title:q?'未搜索到匹配的片段':'当前筛选下没有匹配片段',
        desc:q?'搜索词「'+q+'」与当前筛选条件没有命中结果。可以清空筛选条件重新查看。':'可以切换其他筛选条件，或一键清空筛选条件查看全部片段。',
        icon:'inspect',
        actions:[{label:'清空筛选条件',attr:'data-do="clearFilter"',primary:true}],
      });
    };
    list.innerHTML=shown.slice(page*50,page*50+50).map(({u,m})=>{
      const b=cache[u.hash],ref=u.refs[0],bad=flagged(u);
      const initVarBadge=u.initVar?'<span class="at-badge-initvar">InitVar 提炼</span>':'';
      const ejsBadge=u.ejsReferencedBy?.length?'<span class="at-badge-ejs">脚本引用</span>':'';
      if(m)return `<button data-unit="${u.hash}" aria-pressed="${selected===u}"><small>${initVarBadge}${ejsBadge}${esc(m.label)}<em>简线 · 可补全</em></small>
        <strong>${esc(ref.title||ref.book)}</strong><span>${esc(m.line)}</span></button>`;
      const state=heldBack(u)?'疑似改版 · 暂停':b?.omitted?'已排除':!inside(u)?'范围外':errors.has(u.hash)?'失败':b?.approved?'已确认':bad?'需要核对':b?.reviewed?'待确认':b?'待终审':'待提取';
      return `<div class="at-select"><label><input type="checkbox" data-pick="${u.hash}" aria-label="选择 #${esc(ref.uid)} 第 ${ref.part} 段" ${choices.has(u.hash)?'':'disabled'} ${picked.has(u.hash)?'checked':''}></label><button data-unit="${u.hash}" aria-pressed="${selected===u}"><small>${initVarBadge}${ejsBadge}${esc(reasons.get(u.hash)||u.lane)}  · #${esc(ref.uid)} / ${ref.part}<em class="${bad?'ws-error':''}">${state}</em></small>
      <strong>${esc(ref.title||ref.book)}</strong>${u.gate?`<small class="at-gate">解锁条件 · ${esc(gateLabel(u.gate))}</small>`:""}${note(u)?`<small>${esc(summary(u))}</small>`:scoutErrors.has(u.hash)?'<small class="ws-error">粗读失败 · 可重试</small>':''}
      <span>${esc((scoutFilter&&note(u)?.why)||b?.items.map(r=>(r.exclude?'已排除 · ':'')+kinds[r.kind]+' '+r.name).join(' / ')||b?.skip||u.body.slice(0,90))}</span></button></div>`;
    }).join('')||renderListEmpty();
  }
  function drawEditor(){
    dirty=false;editor.scrollTop=0;
    if(!selected){
      editor.innerHTML=`<h3>核对原文</h3>${renderEmptyState({
        title:'选择一段资料开始核对',
        desc:'在中栏点击任意片段，即可对照原文查看提取依据和终审意见。确认后才可保存到数据库或生成草稿。',
        icon:'inspect',
      })}`;
      return;
    }
    const u=selected,b=cache[u.hash];
    let open=false;
    if(u.gate)try{open=unlocked(u.gate,host.cardBridge?.()?.sharedMvu);}catch{/* Missing or invalid mapping remains locked. */}
    editor.innerHTML=`<h3>核对原文</h3>
    ${u.gate?`<div class="ws-audit at-gate"><strong>${open?'当前回复满足条件':'当前锁定 · 未满足或缺少共享变量'}</strong><p>${esc(gateLabel(u.gate))}</p>这是作者核对页。游玩时只使用「变量桥接中心」已共享的 MVU 字段判断，满足条件且命中关键词才可能引用，不写入常驻人设和已发生事件。</div>`:''}
    ${u.initVar?`<div class="ws-audit at-initvar-note"><strong>InitVar 静态设定提炼（0 费用本地提取）</strong><p>本段从 [InitVar] 条目本地纯文本白名单提炼，已自动跳过数值、代码与脚本；使用独立哈希与缓存键，不影响常规世界书的既有解析缓存。</p></div>`:''}
    ${u.ejsReferencedBy?.length?`<div class="ws-audit at-ejs-note"><strong>由脚本引用：${esc(u.ejsReferencedBy.join('、'))}</strong><p>本段在原世界书中为停用状态，由静态扫描发现被脚本引用而纳入；未执行任何脚本，不影响常规条目的缓存哈希。</p></div>`:''}
    <small>${u.refs.map(x=>esc(x.book+' · #'+x.uid+' · '+x.title+' · 第 '+x.part+' 段')).join('<br>')}</small>
    ${focus.enabled?`<div class="ws-audit">${esc(outline.get(u.hash)?.map(m=>m.label).join('、')||'时间未明')}
    ${focus.adopted?.includes(u.hash)?'<button data-do="pin">取消采纳此段</button>':focus.pins.includes(u.hash)?'<button data-do="pin">取消指定此段</button>':!inside(u)?'<button class="ws-primary" data-do="pin">加入精读并补全</button>':esc(reasons.get(u.hash))}</div>`:''}
    ${annotations(u)}
    ${heldBack(u)?'<div class="ws-audit">多条引文与旧缓存相同，但本段标识已变化。批量解析会跳过此段。请先核对原文，确需重做时点「仅处理此段」，会重新计费。旧缓存保留。</div>':''}
    <div class="at-source">${esc(u.body)}</div>
    ${errors.has(u.hash)?renderErrorCard(errors.get(u.hash),{titlePrefix:'本段解析异常',compact:true,actions:inside(u)&&!scan?.errors.length?[{label:'重新解析本段',attr:'data-do="singleRetry"',primary:true}]:[]}):''}
    ${!inside(u)?'<small>本段未进入精读，可单独加入后继续。</small>':b?`<small>提取 · ${esc(b.model)}<br>终审 · ${esc(b.reviewer||'未完成')}</small>
    ${b.omitted?'<p>已排除此段，不会写入资料。</p>':b.reviewed?`${b.approved?`<details class="ws-audit-fold"><summary>展开查看终审意见（本段已确认${issues(u).length?' · '+issues(u).length+' 条说明':''}）</summary><div class="ws-audit">${issues(u).map(esc).join('<br>')||'引文与格式通过检查，终审未报告疑点。'}</div></details>`:`<div class="ws-audit">${issues(u).map(esc).join('<br>')||'引文与格式通过检查，终审未报告疑点。'}</div>`}
    <div id="at-items">${b.items.map(fields).join('')}</div>
    <button data-do="add">＋ 手动补充资料</button>
    <button class="ws-primary" data-do="approve">保存并确认本段</button>`:'<p>请继续解析，补做终审。</p>'}
    <button data-do="retry">清除此段结果，重新排队</button>`:errors.has(u.hash)?'':'<p>尚未解析本段。请在第 1 步确认模型后启动解析，或点击下方单独处理此段。</p>'}
    ${inside(u)&&!b?.reviewed&&!scan?.errors.length?'<button data-do="single">仅处理此段</button><button data-do="omit">本段不纳入资料</button>':''}`;
  }

  let detailStatus='';
  function draw(){
    coverage();
    index=crossIndex(units,cache);
    const blocks=units.map(u=>cache[u.hash]),pending=schedule(),ok=blocks.filter(b=>b?.approved&&!b.omitted).length;
    const reviewedCount=blocks.filter(b=>b?.reviewed&&!b.omitted).length;
    const ready=!!units.length&&!scan?.errors.length&&!expand;
    btn('run').disabled=!ready||!pending.length;
    const todo=pending.flatMap(b=>b.units),bad=todo.filter(u=>errors.has(u.hash)).length;
    const failures=units.filter(u=>!cache[u.hash]?.omitted&&errors.has(u.hash)).length;
    const readyForReview=todo.filter(u=>cache[u.hash]).length;
    btn('reviewOnly').disabled=!ready||!readyForReview;
    const failedReviews=todo.filter(u=>cache[u.hash]&&errors.has(u.hash)).length;
    btn('auditFailed').disabled=!ready||!failedReviews;
    btn('auditFailed').textContent='只补失败终审（'+failedReviews+' 段）';
    btn('failedOnly').disabled=!ready||!bad;
    btn('failedOnly').textContent=bad?'仅重试失败片段（'+bad+' 段）':'仅重试失败片段';
    const failCallout=find('#at-fail-callout');
    if(ready&&(bad>0||failedReviews>0||failures>0)){
      failCallout.hidden=false;
      failCallout.innerHTML=renderPartialBanner({
        label:'检测到失败片段，可单独补跑',
        ok:reviewedCount,
        failed:Math.max(failures,bad),
        total:units.length,
        retryAttr:bad>0?'data-do="retryFailedQuick"':undefined,
        retryLabel:'仅重试失败片段（'+bad+' 段）',
      })+(failedReviews>0?`<button type="button" class="at-warn-btn" data-do="auditFailedQuick">只补失败终审（${failedReviews} 段）</button>`:'');
    }else{
      failCallout.hidden=true;
      failCallout.replaceChildren();
    }
    find('#at-recovery').textContent='待终审 '+readyForReview+' 段，含终审失败。仅重试可选 '+bad+' 段，含提取失败。都按本轮组数上限处理。';
    btn('bulk').disabled=!blocks.some(b=>b?.reviewed&&!b.approved);
    const autoReady=ready?bulkAutoCount():0;
    btn('bulkAuto').disabled=!autoReady;
    btn('bulkAuto').textContent=autoReady?'一键通过已终审（'+autoReady+' 段）':'一键通过已终审';
    const count=ready?originalCandidates(units,cache,host.getCampaign()?.binding.originDate??null,id=>!!sync?.blocked(id)).list.length:0;
    btn('sequence').hidden=!job;
    const candidates=ready&&job?sequenceCandidates(units,cache,host.getCampaign()?.binding.originDate??null,id=>!!sync?.blocked(id)).list.length:0;
    btn('sequence').disabled=!ready||!candidates;
    btn('sequence').textContent='AI 编排原作线'+(candidates?' · '+candidates+' 条':'');
    btn('original').disabled=!ready;
    btn('original').textContent='手选原作时间线 · '+count+' 条候选';
    const accepted=approvedUnits();
    const canExport=ready&&accepted.some(u=>cache[u.hash].items.some(r=>!r.exclude));
    const full=accepted.length+blocks.filter(b=>b?.omitted).length===units.length;
    btn('draft').disabled=btn('save').disabled=!canExport||!full;
    btn('draft').hidden=canExport&&!full;
    btn('save').hidden=!!supplement||canExport&&!full;
    const mismatchBanner=dialog.querySelector<HTMLElement>('#at-rules-mismatch');
    if(mismatchBanner)mismatchBanner.hidden=!serverRulesMismatch();
    syncBookSummary();
    const glance=find('#at-glance');
    if(scan){
      const pct=scan.total?Math.round(scan.accepted/scan.total*100):0;
      glance.innerHTML='<span>'+esc('总 '+scan.total+' → 纳入 '+scan.accepted+'（'+pct+'%）→ 终审 '+reviewedCount+' → 确认 '+ok)+'</span> <button type="button" data-do="coverageCheck">覆盖检查</button>';
    }else{
      glance.textContent='请先扫描所选世界书';
    }
    if(job)btn('refreshRead').disabled=!ready||!job.enabled()||!units.some(refreshable);
    btn('partialDraft').hidden=!canExport||full;
    btn('partialSave').hidden=!canExport||full||!!supplement;
    btn('partialDraft').textContent='仅用已确认的 '+accepted.length+' 段'+(supplement?'补入原草稿':'生成草稿');
    const includeInitVar=!!dialog.querySelector<HTMLInputElement>('#at-extract-initvar')?.checked;
    const initVarUnits=scan?scan.units.filter(u=>u.initVar).length:0;
    find('#at-stats').textContent=scan?[
      '原书 '+scan.total+' 条 − 停用 '+scan.disabled+' − 跳过 '+scan.skipped+' ＝ 纳入 '+scan.accepted+' 条',
      '跳过中含机制 '+scan.mechanisms+' 条、纯排版 '+scan.format+' 条。已分离动态内容 '+scan.mixed+' 条。',
      '长文和条件分支多出 '+scan.expanded+' 段，去重 '+scan.duplicates+' 段。共 '+(scan.accepted+scan.expanded-scan.duplicates)+' 段，其中 '+scan.gated+' 段有解锁条件。',
      '本次选中 '+units.length+' 段 · 精读剩余 '+pending.length+' 组 · 范围外缓存 '+(Object.keys(cache).length-blocks.filter(Boolean).length)+' 段',
      !includeInitVar&&(scan.initVarSkipped||0)>0?'检测到 '+scan.initVarSkipped+' 条 [InitVar] 条目（默认跳过；可展开书源勾选「InitVar 提炼」提取静态设定）':'',
      includeInitVar&&(scan.initVarExtracted||0)>0?'含 InitVar 提炼 '+(initVarUnits||scan.initVarExtracted)+' 段（独立缓存键）':'',
      units.some(heldBack)?'疑似改版 '+units.filter(heldBack).length+' 段，批量跳过以免重复付费。可在「需要核对」查看。':'',
      scan.errors.length?'未读到 '+scan.errors.join('、')+'。请重试或取消勾选后再扫描。':''
    ].filter(Boolean).join('\n'):'请勾选来源后扫描世界书。';
    const repeats=[...index.values()].filter(matches=>matches.some(v=>v.hash!==matches[0].hash)).length;
    detailStatus='终审 '+reviewedCount+' / '+units.length+' · 排除 '+blocks.filter(b=>b?.omitted).length+' 段 · 待核对 '+units.filter(u=>!errors.has(u.hash)&&flagged(u)).length+' 段 · 失败 '+failures+' 段 · 已确认 '+ok+' · 保留 '+blocks.reduce((n,b)=>n+(b&&!b.omitted?b.items.filter(r=>!r.exclude).length:0),0)+' 项'+(repeats?' · 本机查到 '+repeats+' 处跨段同名或同一关系，请核对':'');
    updateProfileButton();
    renderDiffBanner();
    renderEjsBar();
    renderGroupsBar();
    updateAliasButton(true);
    drawList();drawEditor();
  }
  function reset(){
    find('#at-isolated').hidden=true;find('#at-held').replaceChildren();find('#at-warnings').textContent='';
    currentDiff=undefined;swapConfirmed=false;swapRestorePlan=null;modifiedBypassHashes=new Set();
    groupSummary=undefined;groupSelectedKeys=null;groupsExpanded=false;
    picked.clear();scan=undefined;selected=undefined;units=[];page=0;pool=undefined;scoutErrors.clear();
    outline.clear();groups=[];origin=undefined;find('#at-period').innerHTML='';showRange();
    find<HTMLInputElement>('#at-find').value=find<HTMLSelectElement>('#at-filter').value='';
    draw();
  }
  async function rescan(){
    reset();status('正在本机扫描所选世界书…');
    const includeDisabled=!!dialog.querySelector<HTMLInputElement>('#at-include-disabled')?.checked;
    const includeInitVar=!!dialog.querySelector<HTMLInputElement>('#at-extract-initvar')?.checked;
    const includeEjsReferenced=!!dialog.querySelector<HTMLInputElement>('#at-include-ejs')?.checked;
    scan=await scanBooks(set,ac!.signal,new Set([...Object.keys(cache),...Object.keys(notes),...focus.pins,...(focus.adopted||[])]),undefined,{includeDisabled,includeInitVar,includeEjsReferenced});check();
    revised=possibleRevisions(scan.units,cache);
    const isolated=find<HTMLDetailsElement>('#at-isolated');
    isolated.hidden=!scan.warnings.length&&!scan.held.length;
    find('#at-isolated summary').textContent='本机核对 · '+scan.held.length+' 段暂存，'+scan.warnings.length+' 条提示';
    find('#at-warnings').textContent=scan.warnings.join('\n');
    find('#at-held').replaceChildren(...scan.held.map(h=>{
      const row=document.createElement('details'),title=document.createElement('summary'),text=document.createElement('pre');
      title.textContent=h.label;row.append(title,text);row.ontoggle=()=>{text.textContent=row.open?h.condition+'\n'+h.body:'';};return row;
    }));
    if(supplement)scan.units=scan.units.filter(u=>!existing(u));
    const rawEnabledByKey=new Map<string,boolean>();
    for(const r of scan.rawEntries??[])rawEnabledByKey.set(entryCompositeKey(r.book,r.uid),r.enabled);
    const groupEntries:GroupableEntry[]=scan.units.map(u=>({
      key:u.hash,
      title:u.refs[0]?.title||u.refs[0]?.book||'',
      enabled:u.refs.some(r=>rawEnabledByKey.get(entryCompositeKey(r.book,r.uid))!==false),
      ejsReferenced:!!u.ejsReferencedBy?.length,
      unitId:u.hash,
    }));
    groupSummary=groupWorldbookEntries(groupEntries);
    groupSelectedKeys=null;
    groupsExpanded=false;
    swapConfirmed=false;
    swapRestorePlan=null;
    computeDiffForCurrentScan();
    outline=readOutline(scan.units);groups=periods(outline);
    const days=[...outline.values()].flat().filter(m=>m.axis==='date'&&m.lo===m.hi);
    origin=days.reduce<number|undefined>((a,m)=>a===undefined||m.lo<a?m.lo:a,undefined);
    find('#at-period').innerHTML=groups.map((g,i)=>opt(String(i),g.label+' · '+g.count+' 段')).join('');
    const target=expand&&scan.units.find(u=>u.hash.startsWith(expand!));
    if(target){
      focus.enabled=true;
      if(!focus.pins.includes(target.hash))focus.pins.push(target.hash);
      expand=undefined;await remember();
    }
    showRange();selected=target||units[0];
    if(focus.enabled&&!units.length)find<HTMLSelectElement>('#at-filter').value=brief.length?'outside':'unknown';
    if(scan.errors.length){
      showErrorBanner('未读到世界书：'+scan.errors.join('、')+'。请检查书源或取消勾选后重新扫描。','世界书扫描失败',[
        {label:'重新扫描世界书',attr:'data-do="rescanQuick"',primary:true},
        {label:'去第 1 步检查书源',attr:'data-do="gotoStep1"'},
      ]);
    }else{
      clearErrorBanner();
    }
    draw();status(scan.errors.length?'有来源读取失败，详见上方提示卡与来源栏。':sync?'本机扫描完成 · 未请求模型，跨设备进度见同步栏。':'本机扫描完成 · 未请求模型或写入数据库。',!!scan.errors.length);
    if(target){pane(2);status('已定位并加入精读。请核对原文，再按需解析。');}
    else if(expand)status('未找到原片段。请检查所选来源或原文版本，重新扫描。',true);
  }
  const route=(lane:Lane)=>value('lane'+lanes.indexOf(lane))||value('model');
  const label=(model:string)=>modelChoices().find(o=>o.id===model)?.label||'';
  function prepareScout(){
    const batches=scoutPlan(queue,scoutErrors).slice(0,config.limit('round',true));
    if(!batches.length||scan?.errors.length||expand||!focus.enabled)return;
    const model=value('scout-model'),name=label(model),settings=config.config(batches.length,true),parallel=settings.counts.scout;
    if(!name)throw Error('请重新选择粗读模型。');
    const rows=batches.flat(),refs=rows.reduce((n,c)=>n+c.anchors.length,0);
    const remote=job?.enabled()?{scout:jobRoute(model,settings.channels.scout)}:undefined;
    ask(remote?'确认交给服务器粗读':'确认 AI 粗读范围',[
      ...(remote?[backgroundNotice]:[]),
      '使用设置 · '+preset.label(),
      name+' · '+batches.length+' 组。',routeInfo(ctx(),model,settings.channels.scout).info,settings.summary,
      ...(rows.some(c=>c.unit.gate)?['含解锁条件及对应剧情，仅交给粗读模型分析，不含当前变量值。']:[]),
      '发送 '+rows.length+' 段未定原文（'+rows.reduce((n,c)=>n+c.unit.body.length,0)+' 字符）、标题、关键词及 '+refs+' 条候选剧情短摘（含重复）。',
      estimateRunCost(name,rows.reduce((n,c)=>n+c.unit.body.length,0),batches.length).note,
      '短摘来自勾选的来源，可能包含精读范围外的剧情与剧透。只找时间线索，不会自动发起精读。',
      (sync?'粗读建议与引文会同步到本账户的私人解析进度。':'')+'建议仅供选段。请核对引文，采纳后仍需单独精读、审查和确认。'
    ].join('\n'),'开始 AI 粗读',async()=>{
      const center=monitorCenter(host),camp=host.getCampaign(),signal=ac!.signal;
      if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
      if(label(model)!==name)throw Error('粗读模型已切换，请重新确认。');
      if(remote)return submit({kind:'scout',routes:remote,settings:{...settings,channels:{scout:settings.channels.scout}},
        batches:batches.map(b=>b.map(({unit,stamp,anchors})=>({unit,stamp,anchors:anchors.map(a=>({
          hash:a.unit.hash,title:a.unit.refs[0].title,when:a.mark.label,line:a.mark.line
        }))})))});
      await sync?.begin('scout',rows.length,rows.map(c=>c.unit.hash),signal);check();
      const revision=camp?.revision??0;
      const rec=center?.begin({id:newId('atlas'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision,pack:camp?.packVersion??''});
      let done=0,failed=0,reason='',saving=Promise.resolve();
      const run=task.start({...settings,summary:'粗读模型 · '+name+'\n'+settings.summary},signal,batches.map(b=>b.length),true);
      bar.hidden=false;bar.max=rows.length;bar.value=0;status('正在准备 AI 粗读…');
      try{
        const send=await openAI(signal,rec,{model,mode:'json'},false,{timeout:settings.policy.timeout,charge:run.charge,record:run.record,channels:settings.channels});
        await scout({batches,parallel,model:name,signal,run,
          send:async(messages,notify)=>{
            const call=()=>{check();return send('atlas_scout',messages,settings.output,undefined,notify);};
            const raw=await (sync?sync.send('scout',notify,run,call):call());check();return raw;
          },
          record:async(batch,hints,error,group)=>{
            check();
            const stage='AI 粗读 · 第 '+group+' 组';
            const issue=error?stage+' · '+clean(error):'';
            if(issue&&!reason)reason=issue;
            rec?.add('atlas_check',issue?'failed':'ok',issue||stage);
            const valid:Notebook={};
            batch.forEach(({unit},i)=>{
              const h=hints[i];
              if(h)valid[unit.hash]=h;
              else scoutErrors.set(unit.hash,issue);
            });
            saving=saving.then(async()=>{
              if(Object.keys(valid).length){
                const updated={...notes,...valid};
                await localRecord(owner,scoutKey,'write',updated);
                Object.assign(notes,valid);
                for(const k of Object.keys(valid))scoutErrors.delete(k);
              }
              const hashes=batch.map(c=>c.unit.hash);
              await localRecord(owner,'sync-doubt:'+key,'write',Object.fromEntries(scoutErrors));
              if(sync){
                const changes:Record<string,unknown>={};
                for(const id of hashes){
                  changes['scout.'+id]=notes[id]??null;
                  changes['doubt.'+id]=scoutErrors.get(id)??null;
                }
                await sync.save(changes,'scout',hashes,hashes.length);
              }
              const lost=batch.length-Object.keys(valid).length;
              task.record(group,'scout',batch.length,lost,stage,error);
              done+=batch.length;failed+=lost;bar.value=done;
              status('粗读通过 '+(done-failed)+' 段 · 失败 '+failed+' 段');
            });
            await saving;
          }
        });
        check();
        rec?.finish({outcome:failed?'failed':'committed',where:failed?'atlas_check':undefined,reason:reason||undefined,notes:['AI 粗读 · 未改动本局'],revision});
        if(failed){
          showErrorBanner(reason||'AI 粗读部分失败（'+failed+' 段）','AI 粗读部分失败（'+failed+' 段）',[
            {label:'查看存疑或失败资料',attr:'data-do="doubtQuick"',primary:true},
          ]);
        }else{
          clearErrorBanner();
        }
        status('AI 粗读成功 '+(rows.length-failed)+' 段'+(failed?' · 失败 '+failed+' 段，可重试 · '+reason:' · 请核对建议，尚未加入精读。'),!!failed);
      }catch(e){
        rec?.finish({outcome:signal.aborted?'cancelled':'failed',where:'atlas_scout',reason:clean((e as Error).message),notes:[],revision});throw e;
      }finally{
        if(live()){
          coverage();
          const filter=failed?'doubt':suggested.size?'suggest':doubt.size?'doubt':'read';
          selected=scan?.units.find(u=>filter==='read'?note(u):filter==='suggest'?suggested.has(u.hash):doubt.has(u.hash));
          drawEditor();showFilter(filter);
        }
      }
    });
  }
  function adopt(){
    if(!suggested.size)return;
    const added=[...suggested];
    const after=scan!.units.filter(u=>inside(u)||suggested.has(u.hash));
    const count=requestCount(plan(after,cache,size(),errors));
    ask('将 '+added.length+' 段加入精读',[
      '包括当前时段的关联线索和跨时期关键设定，覆盖所有分页，不受搜索条件限制。存疑、证据弱和仅涉及其他时段的资料仍可手动加入。',
      '加入后共 '+after.length+' 段，剩余精读和终审约 '+count+' 次请求。此步不请求模型。切换时段后仍保留，可随时取消采纳。'
    ].join('\n'),'加入精读队列',async()=>{
      focus.adopted=[...new Set([...(focus.adopted||[]),...added])];
      await applyFocus();status('已加入 '+added.length+' 段 · 请选择解析并终审。');
    });
  }
  function prepare(one?:Unit,mode:'normal'|'review'|'failed'|'auditFailed'|'refresh'|'recover'|'evidence'='normal',customSource?:Unit[],extraOpts?:{incremental?:boolean}){
    if(expand)throw Error('请先找到原片段，再进行补全。');
    const proof=mode==='evidence',recover=mode==='recover',refresh=mode==='refresh'||recover||proof,targeted=mode==='auditFailed'||refresh;
    if(refresh&&!job?.enabled())throw Error('请先启用服务器后台任务。');
    const source=customSource?customSource:refresh?units.filter(u=>refreshable(u)&&(!proof||evidenceIssue(u)&&!retryable(u))&&(recover?retryable(u):!picked.size||picked.has(u.hash))):one?[one]:targeted?units.filter(u=>cache[u.hash]&&errors.has(u.hash)):mode==='review'?units.filter(u=>cache[u.hash]):mode==='failed'?units.filter(u=>errors.has(u.hash)):units;
    const prior=refresh?Object.fromEntries(Object.entries(cache).filter(([,b])=>!b.reviewed)):cache;
    const batches=plan(source.filter(u=>(!!one||!heldBack(u))&&!sync?.blocked(u.hash)),prior,refresh?'quality':size(),errors).slice(0,config.limit('limit',true));
    if(!batches.length||scan?.errors.length)throw Error('没有可处理的片段，请检查勾选范围、来源和隔离状态。');
    const fresh=batches.filter(b=>!b.reviewOnly),review=value('review');
    const fill=!proof&&(refresh||mode==='normal')&&tick('fill').checked;
    const work=batches.filter(b=>!b.reviewOnly||fill&&b.units.some(u=>needsCheck(u,cache[u.hash])));
    const routes=new Map(work.map(b=>[b.lane,route(b.lane)]));
    const models=new Map([...routes.values(),review].map(m=>[m,label(m)]));
    if([...models.values()].includes(''))throw Error('请重新选择有效连接。');
    const count=batches.reduce((n,b)=>n+b.units.length,0),chars=batches.flatMap(b=>b.units).reduce((n,u)=>n+u.body.length,0);
    const settings=config.config(requestCount(batches,targeted?1:config.merge()),false,requestCount(batches),proof?0:work.length,targeted);
    settings.fill=fill;
    const purpose=extraOpts?.incremental?'增量解析模式 · 仅发送新增或修改的 '+count+' 段（未变片段 0 费用命中缓存）；终审并确认后，再点第 1 步「仅解析变动并热更新本局」或第 4 步保存即可完成入库与热更新。':proof?'只修正引文或必填内容不合格的资料 · 发送对应原文和待核对项。原有合格项保留，无法确认的留待核对。':recover?'仅重试失败的片段 · 复用上次有效提取，直接补审。无可复用结果时才重新提取。以下为最大范围。':refresh?'逐段重读'+(picked.size?'所选片段':'精读范围')+' · 重新提取未确认的旧终审结果，会重新计费。待终审的直接补审。新结果通过终审前保留旧结果。':targeted?'只补失败终审 · 复用提取，按小组单独审，不重做已通过的片段。':mode==='review'?'仅补做终审 · 不提取，不补查。':mode==='failed'?'仅重试失败片段 · 已提取的直接补审，不补查。':'';
    const details=settings.summary;
    if(purpose)settings.summary=purpose+'\n'+details;
    const remote=job?.enabled()?{
      ...Object.fromEntries([...routes].map(([l,m])=>[l,jobRoute(m,settings.channels.extract)])),
      review:jobRoute(review,settings.channels.review)
    }:undefined;
    const extractNames=[...new Set([...routes.values()].map(m=>models.get(m)||''))].filter(Boolean);
    const reviewName=models.get(review)||'';
    const activeModelLine=extractNames.length
      ?`实际使用模型 · 提取「${extractNames.join('、')}」 / 终审「${reviewName}」`
      :`实际使用模型 · 终审「${reviewName}」`;
    ask(remote?'确认交给服务器解析与终审':'确认发送给所选模型',[
      ...(remote?[backgroundNotice]:[]),
      '使用设置 · '+preset.label(),
      activeModelLine,
      ...(one&&heldBack(one)?['本段与旧缓存引文重复，仍将重新提取并计费。']:[]),
      ...(purpose?[purpose]:[]),
      focus.enabled?'本轮只发精读范围内的片段。范围外简线不会提供给模型。':'全书精读 · 按本轮组数上限发送。',
      count+' 段原文，共 '+chars+' 字符。提取 '+fresh.length+' 组，终审 '+batches.length+' 组，预计 '+(requestCount(batches,settings.merge)-fresh.length)+' 批。',details,
      (()=>{const totalReq=requestCount(batches,settings.merge),namesList=[...new Set(models.values())],estModel=namesList.find(n=>/pro/i.test(n))||namesList[0]||'';return estimateRunCost(estModel,chars*(fresh.length&&totalReq>fresh.length?2:1),totalReq).note;})(),
      ...(batches.some(b=>b.units.some(u=>u.gate))?['包含尚未解锁的作者资料及条件，确认后会发给解析模型。不会发送当前变量值。']:[]),
      ...[...routes].map(([l,m])=>l+' · '+models.get(m)+' · '+routeInfo(ctx(),m,settings.channels.extract).info),
      '终审 · '+models.get(review)+' · '+routeInfo(ctx(),review,settings.channels.review).info,
      (work.length?'提取模型会收到对应片段、标题和关键词。终审还会收到':'终审会收到对应片段、标题、关键词、')+'候选资料和所选来源中的同名摘要。'+(sync?'结果、引文与审查意见会同步到本账户的私人解析进度。未确认的内容不会进入成品资料库或剧情检索。':'结果与引文缓存在本机，未确认的内容不会存入数据库。')
    ].join('\n'),'开始解析',()=> {
      if(!remote)return analyze(batches,models,settings,!!extraOpts?.incremental);
      const center=monitorCenter(host);
      if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
      return submit({kind:'read',routes:remote,batches:batches.map(b=>b.units),peers:units.map(({hash,gate})=>({hash,gate})),
        settings:{...settings,...(refresh?{refresh:true,...(recover?{failedOnly:true}:{}),...(proof?{repairEvidence:true}:{})}:{}),channels:{extract:settings.channels.extract,review:settings.channels.review}}});
    });
  }
  async function analyze(batches:Batch[],models:Map<string,string>,settings:ReturnType<typeof config.config>,incrementalRun=false){
    const center=monitorCenter(host),camp=host.getCampaign(),signal=ac!.signal;
    if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
    const hashes=batches.flatMap(b=>b.units.map(u=>u.hash));
    await sync?.begin('read',hashes.length,hashes,signal);check();
    const rec=center?.begin({id:newId('atlas'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision:camp?.revision??0,pack:camp?.packVersion??''});
    const revision=camp?.revision??0;
    const senders=new Map<string,ReturnType<typeof openAI>>();
    let done=0,first='';
    const reviewer=value('review');
    const total=batches.reduce((n,b)=>n+b.units.length,0);
    const modelInfo=[...new Set(batches.filter(b=>!b.reviewOnly||settings.fill&&b.units.some(u=>needsCheck(u,cache[u.hash]))).map(b=>b.lane+' · '+models.get(route(b.lane))))];
    const summary=[...modelInfo,'终审 · '+models.get(reviewer),settings.summary].join('\n');
    const run=task.start({...settings,summary},signal,batches.map(b=>b.units.length),false,batches.filter(b=>b.reviewOnly).reduce((n,b)=>n+b.units.length,0));
    bar.hidden=false;bar.max=total;bar.value=0;status('已开始处理，可收起查看进度。');
    let saving=Promise.resolve();
    try{
      const failed=await execute({batches,cache,all:units,fill:settings.fill,
        checkpoint:async targets=>{check();saving=saving.then(()=>persist(targets.map(u=>u.hash),'check'));await saving;},
        parallel:settings.counts.extract,reviewParallel:settings.counts.review,merge:settings.merge,reviewChars:settings.reviewChars,signal,run,
        model:l=>models.get(route(l))!,reviewer:models.get(reviewer)!,
        send:async(stage,lane,messages,notify)=>{
          check();
          const m=stage==='atlas_extract'?route(lane):reviewer;
          if(models.get(m)!==label(m))throw Error('模型已切换，请重新确认。');
          if(!senders.has(m))senders.set(m,openAI(signal,rec,{model:m,mode:'json'},false,{timeout:settings.policy.timeout,charge:run.charge,record:run.record,channels:settings.channels}));
          const send=await senders.get(m)!;
          check();
          const call=()=>{check();return send(stage,messages,stage==='atlas_extract'?settings.output:settings.audit,undefined,notify);};
          const kind=stage==='atlas_review'?'review':notify?.check?'check':'extract';
          const raw=await (sync?sync.send(kind,notify,run,call):call());
          check();return raw;
        },
        progress:async(b,phase,error,root)=>{
          check();
          const group=batches.indexOf(root||b)+1;
          const stage=(phase==='extract'?'专项提取':'独立终审')+' · '+b.lane+' · 第 '+group+' 组';
          if(error&&!first)first=stage+' · '+error;
          for(const u of b.units)if(error)errors.set(u.hash,clean(error));else errors.delete(u.hash);
          rec?.add('atlas_check',error?'failed':'ok',stage+(error?' · '+clean(error):''));
          saving=saving.then(async()=>{await persist(b.units.map(u=>u.hash),phase,!!error);});await saving;
          task.record(group,phase,b.units.length,error?b.units.length:0,stage,error);
          if(error||phase==='review')done+=b.units.length;
          bar.value=done;status(stage+' · '+(error?'失败':'完成')+' '+b.units.length+' 段');
        }
      });
      rec?.finish({outcome:failed?'failed':'committed',where:failed?'atlas_check':undefined,reason:first||undefined,notes:['世界书解析 · 未改动聊天'],revision});
      if(failed){
        showErrorBanner(first||'有 '+failed+' 组解析失败','本轮解析部分失败（'+failed+' 组）',[
          {label:'仅重试失败片段',attr:'data-do="retryFailedQuick"',primary:true},
          {label:'查看本轮报告',attr:'data-do="reportQuick"'},
        ]);
      }else{
        clearErrorBanner();
      }
      status(failed?'失败 '+failed+' 组 · '+friendlyStageSummary(first)+'。可选「仅重试失败片段」。':incrementalRun?'增量解析终审完成 · 请确认变动片段，再点第 1 步「仅解析变动并热更新本局」完成热更新。':'本轮终审完成 · 请查看解析结果并确认。',!!failed);
    }catch(e){
      rec?.finish({outcome:signal.aborted?'cancelled':'failed',where:'atlas_check',reason:clean((e as Error).message),notes:[],revision});throw e;
    }finally{
      if(live()){
        const active=batches.flatMap(b=>b.units);
        selected=active.find(u=>flagged(u))||active.find(u=>!cache[u.hash]?.approved)||units[0];
        find<HTMLSelectElement>('#at-filter').value='';tick('find').value='';
        page=Math.max(0,Math.floor(units.indexOf(selected)/50));draw();pane(1);
        list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
      }
    }
  }
  async function approve(){
    if(!selected)return;
    const u=selected,b=cache[u.hash];
    if(!b?.reviewed||b.omitted)return;
    clearFieldErrors(editor);
    const entryEls=[...editor.querySelectorAll<HTMLElement>('.at-entry')];
    let firstInvalid:HTMLElement|undefined;
    for(const el of entryEls){
      const res=validateEditorEntry(el,u,true);
      if(!res.ok&&!firstInvalid)firstInvalid=res.firstBad;
    }
    if(firstInvalid){
      clearErrorBanner();
      firstInvalid.scrollIntoView({block:'center',behavior:'smooth'});
      firstInvalid.focus();
      status('请先修正右侧标红的必填项或逐字引文后再保存确认。',true);
      return;
    }
    const rows=entryEls.map(el=>{
      const origIdx=Number(el.dataset.index);
      const orig=Number.isInteger(origIdx)&&origIdx>=0&&origIdx<b.items.length?b.items[origIdx]:undefined;
      const raw:Record<string,unknown>={};
      for(const f of el.querySelectorAll<HTMLInputElement>('[data-key]')){
        const k=f.dataset.key!;
        raw[k]=k==='day'?f.value.trim()?Number(f.value):null:k==='keys'||k==='people'||k==='aliases'?names(f.value):f.value;
      }
      if(el.querySelector<HTMLInputElement>('[data-key=exclude]')!.checked)return {...orig||item({kind:'person'}),exclude:true};
      const r=item(withPreservedItemMeta(raw,orig)),issues=problems(r,u);
      if(issues.length)throw Error((r.name||'本项')+' · '+issues.join('，'));
      return r;
    });
    await sync?.beforeEdit([u.hash]);check();
    const before={...b},failure=errors.get(u.hash);
    cache[u.hash]={...b,items:rows,approved:true,edited:true};delete cache[u.hash].bulkApproved;
    errors.delete(u.hash);
    try{await persist([u.hash]);}catch(e){
      cache[u.hash]=before;if(failure)errors.set(u.hash,failure);await localRecord(owner,key,'write',cache);throw e;
    }
    clearErrorBanner();
    draw();status('已在本机确认 · 保留 '+rows.filter(r=>!r.exclude).length+' 项。');pane(1);
  }
  function bulk(){
    const cleanUnits=units.filter(u=>canPass(u)&&!flagged(u));
    if(!cleanUnits.length)throw Error('剩余片段有疑点或尚未终审，请逐段核对。');
    ask('批量确认 '+cleanUnits.length+' 段','将确认所选来源中已通过引文检查和终审、没有同名疑点的片段，包含其他分页和筛选之外的结果。AI 仍可能出错，可返回逐段检查。','确认这些片段',async()=>{
      await sync?.beforeEdit(cleanUnits.map(u=>u.hash));check();
      const old=cleanUnits.map(u=>cache[u.hash]);
      for(const u of cleanUnits)cache[u.hash]={...cache[u.hash],approved:true,bulkApproved:true};
      try{await persist(cleanUnits.map(u=>u.hash));}catch(e){
        cleanUnits.forEach((u,i)=>{cache[u.hash]=old[i];});await localRecord(owner,key,'write',cache);throw e;
      }
      draw();status('已在本机确认 '+cleanUnits.length+' 段。');
    });
  }
  function bulkAuto(){
    const autoPlan=planBulkAuto(units,cache,{
      hasError:h=>errors.has(h),
      isBlocked:h=>!!sync?.blocked(h),
      isFlagged:flagged,
    });
    const {clean,soft,partial,emptySkip,reviewIssues,allBad,gated,toApprove,touched,keptItems,droppedItems,softHistoryFilled}=autoPlan;
    if(!touched.length){
      const skipNotes:string[]=[];
      if(reviewIssues.length)skipNotes.push(reviewIssues.length+' 段含待复核终审异议');
      if(allBad.length)skipNotes.push(allBad.length+' 段全部条目均缺引文或必填项');
      if(gated.length)skipNotes.push(gated.length+' 段带解锁条件');
      throw Error('没有可一键通过的已终审片段'+(skipNotes.length?'（另有 '+skipNotes.join('、')+'，请人工核对）。':'。'));
    }
    ask('一键通过 '+toApprove.length+' 段'+(emptySkip.length?' · 排除 '+emptySkip.length+' 段空段':''),[
      '将自动通过 '+toApprove.length+' 段无终审异议的已终审片段，保留 '+keptItems+' 条有效资料：',
      '· 无硬伤直接通过：'+clean.length+' 段',
      ...(soft.length?['· 含纯程序软提醒通过（同名/同关系提醒或历史结果自动补全）：'+soft.length+' 段']:[]),
      ...(partial.length?['· 部分剔除后通过：'+partial.length+' 段（仅勾选排除 '+droppedItems+' 条缺引文/缺必填项的单项，其余好资料全部保留）']:[]),
      ...(softHistoryFilled?['· 其中 '+softHistoryFilled+' 条历史资料原文未单列结果栏，入库时会自动复用其经过描述，不改动缓存。']:[]),
      ...(emptySkip.length?['· 自动排除无终审异议的纯指令空段：'+emptySkip.length+' 段']:[]),
      ...(reviewIssues.length?['· 跳过 '+reviewIssues.length+' 段「待复核终审异议」（终审报告了错漏或疑点，严禁一键放行或自动排除，请人工复核）。']:[]),
      ...(gated.length?['· 跳过 '+gated.length+' 段带解锁条件的片段（保留待单独确认）。']:[]),
      ...(allBad.length?['· 跳过 '+allBad.length+' 段全部条目均缺引文/缺必填项的片段。']:[]),
      '以上改动均可随时在「核对原文」里撤销或恢复，不会调用模型。'
    ].join('\n'),'确认一键通过',async()=>{
      const ids=touched.map(u=>u.hash);
      await sync?.beforeEdit(ids);check();
      const old=ids.map(id=>cache[id]);
      const partialSet=new Set(partial.map(u=>u.hash));
      const skipSet=new Set(emptySkip.map(u=>u.hash));
      for(const u of touched){
        const b=cache[u.hash];
        if(skipSet.has(u.hash)){
          cache[u.hash]={...b,omitted:true,approved:true};
        }else if(partialSet.has(u.hash)){
          cache[u.hash]={...b,approved:true,bulkApproved:true,items:b.items.map(i=>!i.exclude&&blockingProblems(i,u).length?{...i,exclude:true}:i)};
        }else{
          cache[u.hash]={...b,approved:true,bulkApproved:true};
        }
      }
      try{await persist(ids);}catch(e){
        ids.forEach((id,i)=>{cache[id]=old[i];});await localRecord(owner,key,'write',cache);throw e;
      }
      picked.clear();pool=undefined;showRange();draw();
      status('已一键通过 '+toApprove.length+' 段（保留 '+keptItems+' 条'+(droppedItems?'，排除 '+droppedItems+' 条缺陷单项':'')+(emptySkip.length?'，排除 '+emptySkip.length+' 段空段':'')+(reviewIssues.length?'，跳过 '+reviewIssues.length+' 段待复核终审异议':'')+'）。');
    });
  }
  function close(){if(findTimer!==undefined){clearTimeout(findTimer);findTimer=undefined;}job?.stop();sync?.destroy();dialog.close();dialog.remove();}
  async function reopen(targetProfileId?:string){
    const switchTo=typeof targetProfileId==='string'?targetProfileId:undefined;
    const selectedNames=switchTo&&switchTo!==activeProfileId?undefined:new Set(set.books.filter(b=>b.selected).map(b=>b.name));
    const nextProfileId=switchTo??openOpts?.profileId??(activeProfileId!==DEFAULT_WORLD_PROFILE_ID?activeProfileId:undefined);
    const nextOpts=openOpts||nextProfileId!==undefined
      ?{...openOpts,profileId:nextProfileId,initialView:undefined,autoIncremental:undefined}
      :undefined;
    close();await openAtlas(host,engine,receive,supplement,selectedNames,onSavedToDb,nextOpts);
  }
  async function syncBaseProfilesRecord(nextReg:CardWorldProfileRegistry){
    saveCardProfileRegistry(baseCard,nextReg);
    updateProfileButton();
    openOpts?.onProfilesChanged?.();
    const patchVal=nextReg.profiles.length?nextReg:null;
    try{
      if(set.card===baseCard&&sync&&!sync.warning&&!sync.card.blocked){
        await updateCardPeriodState(owner,baseCard,{worldProfiles:patchVal},{
          beforeEdit:()=>sync.beforeEdit([]),
          syncSave:state=>sync.save({focus:state}),
        });
        return;
      }
      if(memoryBinding()){
        const baseMirror=new Mirror(owner,baseCard);
        await baseMirror.inspect();
        if(!baseMirror.blocked&&baseMirror.manifest&&!baseMirror.manifest.busy){
          await updateCardPeriodState(owner,baseCard,{worldProfiles:patchVal},{
            syncSave:async state=>{await baseMirror.patch([{name:'focus',value:state}]);},
          });
          return;
        }
      }
    }catch{
      // Fall back to local IDB persistence when PG is offline/busy/conflicted.
    }
    try{await updateCardPeriodState(owner,baseCard,{worldProfiles:patchVal});}catch{/* local ST settings already saved */}
  }
  async function checkProfileActiveJob(targetProfileId:string):Promise<boolean>{
    if(!memoryBinding())return false;
    try{
      const resp=await fetch('/api/plugins/canon-memory/jobs',{
        method:'POST',
        headers:ctx().getRequestHeaders(),
        credentials:'same-origin',
        cache:'no-store',
        redirect:'error',
        signal:AbortSignal.timeout(8000),
        body:JSON.stringify({space:deriveProfileCardKey(baseCard,targetProfileId),action:'status'}),
      });
      if(!resp.ok)return false;
      const data=await resp.json();
      const phase=String(data?.job?.phase||'');
      return phase==='running'||phase==='pausing'||phase==='cancelling'||phase==='paused';
    }catch{
      return false;
    }
  }
  function openProfilesModal(){
    ask('世界观档案管理 · 隔离多世界与 MOD 资料','','',()=>{});
    btn('yes').hidden=true;
    const wrap=document.createElement('div');
    wrap.className='at-profiles-layer';
    find('.ws-message').replaceChildren(wrap);
    let disposed=false;
    let profBusy=false;
    let renamingId:string|null=null;
    let confirmDeleteId:string|null=null;
    let feedbackText='';
    let feedbackErr=false;

    onLayerDismiss=()=>{disposed=true;};

    const renderPanel=()=>{
      const camp=engine.campaign?.()??host.getCampaign?.();
      const isBound=!!(camp&&camp.storageVersion>0);
      const boundProfileId=isBound?normalizeWorldProfileId(camp.worldProfileId):undefined;
      const boundLabel=boundProfileId?formatProfileLabel(baseCard,boundProfileId):undefined;
      const activeLabel=formatProfileLabel(baseCard,activeProfileId);
      const profiles=listCardProfiles(baseCard);
      const dis=profBusy?' disabled':'';

      const missingCandidates:{id:string;source:string}[]=[];
      if(activeLabel.missingFromRegistry)missingCandidates.push({id:activeProfileId,source:'当前工作区'});
      if(boundProfileId&&boundLabel?.missingFromRegistry&&boundProfileId!==activeProfileId){
        missingCandidates.push({id:boundProfileId,source:'本局已绑定'});
      }

      const missingHtml=missingCandidates.map(mc=>`
        <div class="at-prof-missing ws-audit" data-missing-id="${esc(mc.id)}">
          <strong>检测到未登记的世界观档案（${esc(mc.source)}：${esc(mc.id)}）</strong>
          <small>可能是从其他设备同步或历史存档带入的档案标识。可一键补录到本机注册表并为其命名（不改变原标识与数据库空间）。</small>
          <div class="at-prof-missing-row">
            <input type="text" class="at-prof-missing-name" maxlength="48" value="${esc(`世界观 ${mc.id.slice(0,8)}`)}" placeholder="填写档案名称"${dis}>
            <button type="button" class="ws-primary" data-prof-act="registerMissing" data-prof-id="${esc(mc.id)}"${dis}>补录到注册表</button>
          </div>
        </div>`).join('');

      const boundNoteHtml=isBound
        ?`<div class="ws-audit at-prof-bound-note">当前聊天已绑定档案「<b>${esc(boundLabel?.name||'默认世界观')}</b>」。在此点击「切换工作区」仅打开对应档案的解析工作区，<b>不会静默修改当前聊天的绑定档案</b>；保存入库后在同步确认中可明确更新本局。</div>`
        :'<div class="ws-audit at-prof-bound-note">同一张多世界观或 MOD 角色卡可建立多个独立档案，各档案的解析缓存、别名规则、基线快照与 PostgreSQL 资料库互不干扰。</div>';

      const listHtml=profiles.map(p=>{
        const isActive=p.id===activeProfileId;
        const isChatBound=isBound&&boundProfileId===p.id;
        const badges=[
          isActive?'<span class="at-prof-badge is-active">当前工作区</span>':'',
          isChatBound?'<span class="at-prof-badge is-bound">本局已绑定</span>':'',
          p.isDefault?'<span class="at-prof-badge">默认</span>':'',
        ].filter(Boolean).join('');

        if(renamingId===p.id&&!p.isDefault){
          return `<div class="at-prof-card is-editing" data-prof-row="${esc(p.id)}">
            <div class="at-prof-rename">
              <label><span>档案名称</span><input type="text" class="at-prof-rename-name" maxlength="48" value="${esc(p.name)}" placeholder="输入新名称"${dis}></label>
              <label><span>备注（可选）</span><input type="text" class="at-prof-rename-note" maxlength="160" value="${esc(p.note||'')}" placeholder="可选说明"${dis}></label>
            </div>
            <div class="at-prof-actions">
              <button type="button" class="ws-primary" data-prof-act="saveRename" data-prof-id="${esc(p.id)}"${dis}>保存名称</button>
              <button type="button" data-prof-act="cancelRename"${dis}>取消</button>
            </div>
          </div>`;
        }

        const deleteBlockedReason=p.isDefault
          ?'默认世界观档案不可删除'
          :isChatBound
            ?'当前对话已绑定此档案，不可删除'
            :'';
        const deleteConfirmHtml=confirmDeleteId===p.id&&!deleteBlockedReason?`
          <div class="at-prof-confirm" role="alertdialog" aria-label="确认移除世界观档案">
            <small>确定从档案列表移除「<b>${esc(p.name)}</b>」？仅移除注册表记录，<b>不会删除</b> PostgreSQL 中已保存的历史包与解析缓存。</small>
            <div class="at-prof-actions">
              <button type="button" class="ws-danger" data-prof-act="confirmDelete" data-prof-id="${esc(p.id)}"${dis}>确认移除档案</button>
              <button type="button" data-prof-act="cancelDelete"${dis}>取消</button>
            </div>
          </div>`:'';

        return `<div class="at-prof-card${isActive?' is-active':''}" data-prof-row="${esc(p.id)}">
          <div class="at-prof-head">
            <div class="at-prof-title"><strong>${esc(p.name)}</strong>${badges}</div>
            ${p.note?`<small class="at-prof-note">${esc(p.note)}</small>`:''}
          </div>
          <div class="at-prof-actions">
            ${isActive?'':`<button type="button" class="ws-primary" data-prof-act="switch" data-prof-id="${esc(p.id)}"${dis}>${isBound?'切换工作区':'切换至此档案'}</button>`}
            ${p.isDefault?'':`<button type="button" data-prof-act="startRename" data-prof-id="${esc(p.id)}"${dis}>重命名</button>`}
            <button type="button" class="ws-danger" data-prof-act="armDelete" data-prof-id="${esc(p.id)}"${deleteBlockedReason?` disabled title="${esc(deleteBlockedReason)}"`:dis}>删除</button>
          </div>
          ${deleteConfirmHtml}
        </div>`;
      }).join('');

      wrap.innerHTML=`
        ${boundNoteHtml}
        <div id="at-prof-feedback" class="at-prof-feedback${feedbackErr?' ws-error':''}" role="status"${feedbackText?'':' hidden'}>${esc(feedbackText)}</div>
        ${missingHtml}
        <section class="at-prof-create">
          <h4>新建独立世界观档案</h4>
          <div class="at-prof-create-fields">
            <label><span>档案名称（必填，≤48 字）</span><input type="text" id="at-prof-new-name" maxlength="48" placeholder="例如：现代都市线 / 仙侠 MOD"${dis}></label>
            <label><span>备注（可选，≤160 字）</span><input type="text" id="at-prof-new-note" maxlength="160" placeholder="说明对应的世界书开关或分支路线"${dis}></label>
          </div>
          <div class="at-prof-actions">
            <button type="button" class="ws-primary" data-prof-act="create"${dis}>新建世界观档案</button>
          </div>
        </section>
        <section class="at-prof-list-wrap">
          <h4>已有世界观档案（${profiles.length} 个）</h4>
          <div class="at-prof-list">${listHtml}</div>
        </section>`;
    };

    wrap.oninput=ev=>{
      const target=ev.target as HTMLElement|null;
      if(target)setFieldError(target,'');
    };

    wrap.onclick=ev=>{
      const el=(ev.target as HTMLElement).closest<HTMLButtonElement>('[data-prof-act]');
      if(!el||el.disabled||profBusy)return;
      const act=el.dataset.profAct||'';
      const targetId=el.dataset.profId||'';

      if(act==='startRename'){
        renamingId=targetId;confirmDeleteId=null;feedbackText='';feedbackErr=false;
        renderPanel();
        wrap.querySelector<HTMLInputElement>('.at-prof-rename-name')?.focus();
        return;
      }
      if(act==='cancelRename'){
        renamingId=null;renderPanel();return;
      }
      if(act==='armDelete'){
        confirmDeleteId=targetId;renamingId=null;feedbackText='';feedbackErr=false;
        renderPanel();return;
      }
      if(act==='cancelDelete'){
        confirmDeleteId=null;renderPanel();return;
      }

      if(act==='create'){
        const createSec=wrap.querySelector<HTMLElement>('.at-prof-create');
        const nameInput=wrap.querySelector<HTMLInputElement>('#at-prof-new-name');
        const noteInput=wrap.querySelector<HTMLInputElement>('#at-prof-new-note');
        if(createSec)clearFieldErrors(createSec);
        const name=nameInput?.value||'';
        const note=noteInput?.value||'';
        const reg=getCardProfileRegistry(baseCard);
        const res=createProfileInRegistry(reg,baseCard,{name,note:note.trim()?note:undefined});
        if(!res.ok){
          const targetInput=/备注/.test(res.error)?noteInput:nameInput;
          setFieldError(targetInput,res.error);
          targetInput?.focus();
          return;
        }
        profBusy=true;feedbackErr=false;feedbackText='';renderPanel();
        void (async()=>{
          try{
            await syncBaseProfilesRecord(res.registry);
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=false;
            feedbackText=`已新建世界观档案「${res.profile.name}」，可立即点击「切换」进入其独立解析工作区。`;
          }catch(err){
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=true;
            feedbackText=clean((err as Error)?.message||'新建档案失败');
          }finally{
            profBusy=false;
            if(!disposed&&live()&&!layer.hidden)renderPanel();
          }
        })();
        return;
      }

      if(act==='saveRename'){
        const row=el.closest<HTMLElement>('.at-prof-card');
        const nameInput=row?.querySelector<HTMLInputElement>('.at-prof-rename-name');
        const noteInput=row?.querySelector<HTMLInputElement>('.at-prof-rename-note');
        if(row)clearFieldErrors(row);
        const reg=getCardProfileRegistry(baseCard);
        const res=renameProfileInRegistry(reg,targetId,{name:nameInput?.value||'',note:noteInput?.value??''});
        if(!res.ok){
          const targetInput=/备注/.test(res.error)?noteInput:nameInput;
          setFieldError(targetInput,res.error);
          targetInput?.focus();
          return;
        }
        profBusy=true;feedbackErr=false;feedbackText='';renderPanel();
        void (async()=>{
          try{
            await syncBaseProfilesRecord(res.registry);
            if(disposed||!live()||layer.hidden)return;
            renamingId=null;
            feedbackErr=false;
            feedbackText=`已更新档案名称为「${res.profile.name}」。`;
          }catch(err){
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=true;
            feedbackText=clean((err as Error)?.message||'重命名失败');
          }finally{
            profBusy=false;
            if(!disposed&&live()&&!layer.hidden)renderPanel();
          }
        })();
        return;
      }

      if(act==='registerMissing'){
        const box=el.closest<HTMLElement>('.at-prof-missing');
        const nameInput=box?.querySelector<HTMLInputElement>('.at-prof-missing-name');
        if(box)clearFieldErrors(box);
        const reg=getCardProfileRegistry(baseCard);
        const res=registerMissingProfileInRegistry(reg,targetId,nameInput?.value||'');
        if(!res.ok){
          setFieldError(nameInput,res.error);
          nameInput?.focus();
          return;
        }
        profBusy=true;feedbackErr=false;feedbackText='';renderPanel();
        void (async()=>{
          try{
            await syncBaseProfilesRecord(res.registry);
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=false;
            feedbackText=`已将档案「${res.profile.name}」补录到注册表。`;
          }catch(err){
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=true;
            feedbackText=clean((err as Error)?.message||'补录档案失败');
          }finally{
            profBusy=false;
            if(!disposed&&live()&&!layer.hidden)renderPanel();
          }
        })();
        return;
      }

      if(act==='switch'){
        if(ac){
          feedbackErr=true;
          feedbackText='当前有正在运行的解析任务，请先停止或等待完成后再切换档案。';
          renderPanel();return;
        }
        if(dirty){
          feedbackErr=true;
          feedbackText='右侧核对原文有未保存的编辑，请先返回保存或放弃编辑后再切换档案。';
          renderPanel();return;
        }
        const camp=engine.campaign?.()??host.getCampaign?.();
        const isBound=!!(camp&&camp.storageVersion>0);
        if(!isBound){
          setLastSelectedProfile(baseCard,targetId);
          openOpts?.onProfilesChanged?.();
        }
        disposed=true;
        dismiss();
        void reopen(targetId);
        return;
      }

      if(act==='confirmDelete'){
        profBusy=true;feedbackErr=false;feedbackText='';renderPanel();
        void (async()=>{
          try{
            const camp=engine.campaign?.()??host.getCampaign?.();
            const isBound=!!(camp&&camp.storageVersion>0);
            const boundProfileId=isBound?normalizeWorldProfileId(camp.worldProfileId):undefined;
            const hasActiveJob=await checkProfileActiveJob(targetId);
            if(disposed||!live()||layer.hidden)return;
            const reg=getCardProfileRegistry(baseCard);
            const oldName=reg.profiles.find(p=>p.id===targetId)?.name||targetId;
            const res=removeProfileFromRegistry(reg,targetId,{boundProfileId,hasActiveJob});
            if(!res.ok){
              confirmDeleteId=null;
              feedbackErr=true;
              feedbackText=res.error;
              return;
            }
            await syncBaseProfilesRecord(res.registry);
            if(disposed||!live()||layer.hidden)return;
            confirmDeleteId=null;
            if(targetId===activeProfileId&&!isBound){
              disposed=true;
              dismiss();
              await reopen(DEFAULT_WORLD_PROFILE_ID);
              return;
            }
            feedbackErr=false;
            feedbackText=`已从注册表移除世界观档案「${oldName}」（未删除 PostgreSQL 历史包与解析缓存）。`;
          }catch(err){
            if(disposed||!live()||layer.hidden)return;
            feedbackErr=true;
            feedbackText=clean((err as Error)?.message||'删除档案失败');
          }finally{
            profBusy=false;
            if(!disposed&&live()&&!layer.hidden)renderPanel();
          }
        })();
      }
    };

    renderPanel();

    // Best-effort non-blocking union merge with PG/local baseCard focus on open.
    void (async()=>{
      let syncOpts:{beforeEdit?:()=>Promise<void>;syncSave?:(state:CardPeriodState)=>Promise<void>}={};
      try{
        if(set.card===baseCard&&sync&&!sync.warning&&!sync.card.blocked){
          syncOpts={
            beforeEdit:()=>sync.beforeEdit([]),
            syncSave:state=>sync.save({focus:state}),
          };
        }else if(memoryBinding()){
          const baseMirror=new Mirror(owner,baseCard);
          await baseMirror.inspect();
          if(!baseMirror.blocked&&baseMirror.manifest&&!baseMirror.manifest.busy){
            syncOpts={
              syncSave:async state=>{await baseMirror.patch([{name:'focus',value:state}]);},
            };
          }
        }
      }catch{
        // Offline or PG unavailable: continue with local union merge cleanly.
      }
      if(disposed||!live()||layer.hidden)return;
      try{
        let res;
        try{
          res=await syncWorldProfilesWithFocus({owner,baseCard,localRegistry:getCardProfileRegistry(baseCard),...syncOpts});
        }catch{
          res=await syncWorldProfilesWithFocus({owner,baseCard,localRegistry:getCardProfileRegistry(baseCard)});
        }
        if(disposed||!live()||layer.hidden)return;
        if(res.changedLocal){
          saveCardProfileRegistry(baseCard,res.merged);
          updateProfileButton();
          openOpts?.onProfilesChanged?.();
          if(!feedbackText){
            feedbackErr=false;
            feedbackText='已从跨设备同步记录合并世界观档案。';
          }
          renderPanel();
        }
      }catch{
        // Non-blocking: ignore sync errors while keeping local profiles usable.
      }
    })();
  }
  function prepareSwapRestore(){
    const activeBase=resolveActiveBaseline();
    if(!activeBase||!scan)return;
    const editableBookSet=new Set(set.books.filter(b=>b.selected&&!b.embedded&&b.role!=='角色卡').map(b=>b.name));
    const selectedBookNames=set.books.filter(b=>b.selected).map(b=>b.name);
    swapRestorePlan=computeBaselineRestorePlan(activeBase,scan.rawEntries??[],editableBookSet,{currentBooks:selectedBookNames});
    renderDiffBanner();
    const dlg=dialog.querySelector<HTMLElement>('.at-swap-restore-dialog');
    dlg?.scrollIntoView({block:'nearest'});
    dlg?.querySelector<HTMLButtonElement>('[data-do="swapRestoreCancel"]')?.focus();
  }
  async function confirmSwapRestore(){
    if(!swapRestorePlan||!swapRestorePlan.hasChanges)return;
    const planToRun=swapRestorePlan;
    const res=await restoreBooksFromBaselinePlan(planToRun);
    check();
    swapRestorePlan=null;
    await rescan();
    status(`已自动导出备份并恢复 ${res.restoredBooks.length} 本世界书（共调整 ${res.totalUpdated} 条开关），已重新扫描校验。`);
  }
  async function finalizeIncrementalSync(force=false){
    if(!scan||!currentDiff?.hasBaseline)return;
    if(scan.errors.length)throw Error('有世界书读取失败，请先修复或取消勾选失败书源后再同步。');
    const approvedActiveUnits=approvedUnits();
    if(!approvedActiveUnits.length){
      throw Error('当前启用范围没有已确认的有效片段，无法热更新资料包。请先确认片段或恢复世界书开关。');
    }
    // Step B: Ghost eviction — prune stale unit hashes from focus pins/adopted while keeping cache warm and never deleting line.*.
    const staleSet=new Set(currentDiff.staleUnitHashes);
    if(staleSet.size>0){
      const nextPins=focus.pins.filter(h=>!staleSet.has(h));
      const nextAdopted=(focus.adopted||[]).filter(h=>!staleSet.has(h));
      if(nextPins.length!==focus.pins.length||nextAdopted.length!==(focus.adopted||[]).length){
        focus.pins=nextPins;
        focus.adopted=nextAdopted;
        await remember();
        check();
      }
    }
    // Step C: Fresh pack from active approved units -> validate -> PG /atlas -> persist refreshed baseline -> hot-update chat.
    const include=!supplement&&focus.enabled&&tick('brief').checked?brief:[];
    const d=buildPackDraft(approvedActiveUnits,include,undefined);
    const text=encodeWorld(d);
    const checkedPack=validatePackText(text);
    if(!checkedPack.ok){
      throw Error('资料包校验未通过 · '+checkedPack.errors.slice(0,3).map(e=>e.path+' '+e.message).join(' / '));
    }
    const pgConnected=!!sync||!!memoryBinding();
    let savedToPg=false;
    try{
      await sync?.beforeEdit(approvedActiveUnits.map(u=>u.hash));check();
      if(new Blob([text]).size>64*1024*1024)throw Error('资料包超过 64 MiB，请缩小来源后再保存。');
      const res=await database(force?{action:'save',text,force:true}:{action:'save',text});
      if(res.digest!==sha256(JSON.stringify(text)))throw Error('数据库返回的校验值不一致，请重新载入核对。');
      try{await timeIndex(owner,text,d.checks);}catch{/* timeIndex failure should not block baseline/hot-update */}
      savedToPg=true;
    }catch(e){
      if(!force&&isAtlasDowngradeError(e)){
        const cur:AtlasPackCounts|undefined=e.current??(e.data?.current as AtlasPackCounts|undefined);
        const inc:AtlasPackCounts|undefined=e.incoming??(e.data?.incoming as AtlasPackCounts|undefined);
        const reasonText=e.serverMessage||(typeof e.data?.message==='string'&&e.data.message)||'新资料包比当前数据库版本明显更小，已触发防降级保护。';
        status('增量同步已暂停：检测到资料库降级风险，请核对新旧条数后确认是否强制覆盖。',true);
        ask('检测到资料库降级风险 · 确认覆盖？',[
          reasonText,
          formatPackCounts('当前数据库版本',cur),
          formatPackCounts('本次准备写入',inc),
          '如确系有意精简世界书或停用部分条目，可点击下方按钮强制覆盖并继续热更新；否则请返回取消，数据库保持原完整版本。'
        ].join('\n'),'确认强制覆盖数据库',()=>finalizeIncrementalSync(true));
        return;
      }
      if(pgConnected){
        showErrorBanner(e,'增量同步保存到数据库失败',[{label:'改为生成本地草稿',attr:'data-do="draftQuick"',primary:true}]);
        status(formatFooterError(e),true);
        return;
      }
    }
    const nextBaseline=buildCurrentBaseline(approvedActiveUnits);
    let savedBaseline=nextBaseline;
    if(nextBaseline){
      savedBaseline=await persistBaselineToPeriod(nextBaseline);
      swapConfirmed=false;
      swapRestorePlan=null;
      computeDiffForCurrentScan(savedBaseline);
      draw();
    }
    clearErrorBanner();
    if(host.getCampaign()?.enabled&&onSavedToDb){
      close();
      onSavedToDb(text,{profileId:activeProfileId,baseline:savedBaseline});
      return;
    }
    status(savedToPg
      ?`增量同步已完成（0 费用热更新）并保存至数据库 · 共 ${d.world.entities.length-1} 个实体、${d.world.events.length} 个事件，基线已刷新。`
      :`增量同步已完成（0 费用打包）并刷新世界书基线 · 共 ${d.world.entities.length-1} 个实体、${d.world.events.length} 个事件。`);
  }
  async function runIncrementalSync(){
    if(!scan||!currentDiff?.hasBaseline)return;
    if(scan.errors.length)throw Error('有世界书读取失败，请先修复或取消勾选失败书源后再同步。');
    if(currentDiff.suspectedWorldSwap&&!swapConfirmed){
      pane(0);
      const banner=dialog.querySelector<HTMLElement>('#at-diff-banner');
      banner?.scrollIntoView({block:'nearest',behavior:'smooth'});
      banner?.querySelector<HTMLButtonElement>('[data-do="swapRestore"]')?.focus();
      status('检测到疑似切换世界观，已拦截直接增量同步，请先在上方横幅中选择处理方式。',true);
      return;
    }
    recomputeModifiedBypass();
    const {deltaUnits,unapprovedDelta}=computeIncrementalDelta();
    if(deltaUnits.length>0){
      prepare(undefined,'normal',deltaUnits,{incremental:true});
      return;
    }
    if(unapprovedDelta.length>0){
      showFilter('todo');
      selected=unapprovedDelta[0];
      drawList();drawEditor();
      status(`变动片段中有 ${unapprovedDelta.length} 段已完成终审但尚未确认，请点击「一键通过已终审」或逐段确认后再热更新。`);
      return;
    }
    await finalizeIncrementalSync(false);
  }
  async function database(body:{action:'read'|'save';text?:string;force?:boolean}){
    check();status('正在连接本机资料库…');
    try{
      const result=await post('plugins/canon-memory/atlas',ac!.signal,{...body,card:set.card});
      check();return result;
    }catch(e){
      if(isAtlasDowngradeError(e))throw e;
      throw Error('资料库请求失败 · '+(e as Error).message+'。请检查本机服务端版本和账户授权，仍可直接生成草稿。');
    }
  }
  function approvedUnits(){
    return units.filter(u=>!sync?.blocked(u.hash)&&cache[u.hash]?.approved&&cache[u.hash]?.reviewed&&!cache[u.hash].omitted);
  }
  async function sequence(){
    if(!sync||!job)throw Error('AI 编排需要连接本版酒馆后台服务。手动原作时间线仍可使用。');
    const camp=host.getCampaign(),old=camp?.originalLine||[],revision=camp?.revision,version=camp?.originalVersion;
    const mode=tick('story-mode'),ordered=!!camp&&mode.value==='order';
    if(camp&&(!camp.enabled||!engine.current))throw Error('请先等本局就绪。');
    const start=camp?camp.binding.originDate:origin===undefined?null:parseOriginLabel(dateText(origin));
    const book=lineBook(units,cache,start,k=>sync.blocked(k));
    if(!book.list.length)throw Error('没有可编排的历史或原作剧情。请先完成精读和终审，或扩大范围。受条件保护的内容不会加入原作线。');
    const assertCurrent=()=>{
      check();
      if(host.getCampaign()!==camp||camp?.revision!==revision||camp?.originalVersion!==version||camp?.originalLine&&camp.originalLine!==old||
        engine.isBusy()||engine.status.phase==='reconciling')throw Error('聊天正在变化，请稍后重新打开编排。');
    };
    const all=book.safe.map(u=>u.hash);
    await sync.beforeEdit(all);assertCurrent();
    const names=new Set(sync.card.manifest.parts.map(p=>p.name));
    const existing=book.parts.map(k=>'line.'+k).filter(name=>names.has(name));
    const saved:PartMap={};
    for(let i=0;i<existing.length;i+=100){
      const batch=existing.slice(i,i+100);
      const {parts}=await sync.card.call('get',{names:batch});assertCurrent();
      if(parts.length!==batch.length)throw Error('进度已更新，请点击刷新进度。');
      for(const part of parts)saved[part.name.slice(5)]=JSON.parse(part.body);
    }
    const pending=book.parts.map((k,i)=>linePending(book,i,saved[k],saved[book.parts[0]]));
    const todo=book.parts.filter((_,i)=>pending[i].length);
    const partial=book.parts.reduce((n,k,i)=>n+(pending[i].length&&saved[k]?.rows.length?pending[i].length:0),0);
    const summary='共 '+book.list.length+' 条原作候选，另有 '+book.locked+' 段条件资料、'+book.pending+' 段待处理或隔离、'+book.invalid+' 条依据不足的事件未编入。';
    const view=()=>{
      const {entries,controls}=previewLine(book,cache,saved,old,camp?.originalOmissions);
      if(ordered&&old.length&&todo.length)
        preserveApplied(entries,old,new Set(pending.slice(1).flat().map(id=>book.list[id-1].row.id)));
      classifyEntries(book,entries);
      const ids=new Set(entries.map(e=>e.row.id));
      const retained=old.filter(r=>!ids.has(r.id));
      const counts=entries.filter(e=>e.row.causeId).length+' 条因果连接 · '+entries.filter(e=>e.state==='ai').length+' 条 AI 推定 · '+entries.filter(e=>e.state==='fallback').length+' 条自动补排';
      ask('原作时间线 · 检查与修改（含剧透）',counts+'。\n'+lineAudit(book,entries)+'\n'+(camp?'本次只应用到这段聊天，保留范围外 '+retained.length+' 条。':'将作为独立草稿交给工作台。')+'内容来自已终审的历史和原作剧情，日期、时刻和因果各自标明来源。返回会放弃本次手动修改。','应用',async()=>{
        const {selected,order}=collect();
        if(!selected.length)throw Error('至少保留一条事件。');
        await sync.beforeEdit(all);assertCurrent();
        if(!camp){const d=referenceDraft(set.title,book,selected);close();receive(d);return;}
        const rows=[...retained,...selected.map(e=>e.row)].sort((a,b)=>a.tick-b.tick);
        const omitted=[...(camp.originalOmissions||[]).filter(id=>!ids.has(id)),...entries.filter(e=>e.omit).map(e=>e.row.id)];
        if(order&&order.startId!==camp.originalOrder?.startId&&engine.originalProgress()?.done.has(order.startId))
          order.restart=newId('order');
        await engine.setOriginalLine(rows,camp,omitted,order);
        mode.value=order?'order':'calendar';
        status('已采用 '+selected.length+' 条原作事件。'+(order?'按顺位推进 '+order.ids.length+' 幕。':'按日期推进。')+'打开世界线 → 两线对照或原作因果图。');
      });
      const collect=lineEditor(find('.ws-message'),btn('yes'),book,entries,!!camp,camp?{...controls,start:Math.floor(camp.binding.startTick/1440)}:undefined,
        camp?{enabled:ordered,previous:camp.originalOrder,retained,preferred:chapterOrder(book,cache,entries),reclassify:()=>chapterOrder(book,cache,entries),done:engine.originalProgress()?.done}:undefined);
    };
    if(!todo.length){view();return;}
    if(todo.some(k=>sync.blocked(k))){
      ask('有编排请求的回执未核实','请先查看后台任务，核对已计费的请求。你也可以使用现有结果，其余时间自动补排，无需再次发送。','只看现有结果',view);
      return;
    }
    try{
      requestMissing();
    }catch(e){
      if(!existing.length&&!ordered)throw e;
      ask('暂时不能发送新的编排请求',clean((e as Error).message)+'。可直接查看已保存的结果，未完成的部分会标为自动补排。','查看已有结果',view);
    }
    function requestMissing(){
      const reviewer=value('review'),name=label(reviewer);
      if(!name)throw Error('请先选择独立终审模型。');
      const settings=config.config(todo.length,false,todo.length,0,true);
      const remote=jobRoute(reviewer,settings.channels.review);
      if(settings.channels.review.tools)settings.reviewChars-=320;
      settings.policy.calls=Math.min(todo.length,settings.policy.calls);
      settings.policy.retries=0;
      settings.policy.split=false;
      settings.fill=false;
      const stub={rows:book.groups.map((_,i)=>({id:i+1,day:0,time:'08:00',cause:0,why:'摘'.repeat(100),merge:0})),missing:0};
      for(const [step,k] of book.parts.entries())if(pending[step].length)
        linePrompt(book,step,!step?saved[k]:saved[book.parts[0]]?.error?stub:saved[book.parts[0]]||stub,settings.reviewChars,saved[k]?pending[step]:undefined);
      const source:Unit[][]=[];
      for(let i=0;i<book.safe.length;i+=64)source.push(book.safe.slice(i,i+64));
      const p=settings.policy;
      ask('AI 编排原作线 · 确认发送',[
        summary,...(partial?['部分批次已收到有效回答，本次只补其中遗漏或无效的 '+partial+' 个编号。']:[]),
        '旧版疑点可能针对整段，不要求逐条确认。编排会保留引文，缺少依据的时间会给出估计并标记。编排结果需要你最后确认一次。',
        ...(ordered?['选择了按顺位推进。模型估计的日期只供日历对照。完成后打开编排预览，确认推进方式和起点。']:[]),
        '先看全书历史目录和可容纳的剧情摘录，再分 '+book.groups.length+' 批结合相关人物、设定和引文梳理先后与因果。按关联剧情分组。不会重做提取和终审。',
        '使用独立终审模型 · '+name+'，沿用终审前置提示和工具设置。将发送选中范围内的事件、引文和关联资料，不发送聊天或变量值。'+(focus.enabled?'当前只编排精读范围。':''),
        '共 '+book.parts.length+' 步，复用 '+(book.parts.length-todo.length)+' 步。本轮最多 '+p.calls+' 次请求，同时最多 '+settings.counts.review+' 批。不会自动重试。'+(p.calls<todo.length?'超过本轮上限的部分可稍后接续。':''),
        (p.usd?'累计到 $'+p.usd+' 或无法计价会暂停，已派发请求仍可能收费。':'按连接实际用量计费，未设置金额上限。'),
        '此功能使用服务器后台。接单后可关闭网页。完成后点「刷新进度」，再点「AI 编排原作线」打开草稿。应用前不会改变剧情。'
      ].join('\n'),'确认并开始编排',async()=>{
        assertCurrent();
        await submit({kind:'line',routes:{review:remote},settings:{...settings,channels:{review:settings.channels.review}},origin:start,key:book.key,batches:source});
      });
      if(existing.length||ordered){
        const preview=document.createElement('button');preview.type='button';preview.textContent='只看已有结果 · 缺失处自动补排，不付费';
        preview.onclick=view;find('.ws-message').append(preview);
      }
    }
  }
  function showCoverage(){
    if(!scan)throw Error('请先扫描世界书。');
    const camp=host.getCampaign();
    const originDate=camp?camp.binding.originDate:origin===undefined?null:parseOriginLabel(dateText(origin));
    const cands=originalCandidates(units,cache,originDate,id=>!!sync?.blocked(id));
    const savedLine=camp?.originalLine||[];
    const orderedIds=new Set(camp?.originalOrder?.ids||[]);
    const sideIds=new Set(savedLine.filter(r=>r.story?.kind==='side').map(r=>r.id));
    const candIds=new Set(cands.list.map(c=>c.row.id));
    const ledgerCands:LedgerCandidate[]=[
      ...cands.list.map(c=>({id:c.row.id,hash:c.hash,source:c.row.source,row:c.row})),
      ...savedLine.filter(r=>!candIds.has(r.id)).map(r=>({id:r.id,source:r.source,row:r})),
    ];
    const ledger=buildCoverageLedger({scan,candidates:ledgerCands,orderedIds,sideIds});
    const sum=summarizeLedger(ledger);
    const entryByKey=new Map(ledger.entries.map(e=>[JSON.stringify([e.book,e.uid]),e]));
    const dropCodes=['','disabled','mechanism','format','empty','unsafe','held_all','held_portion','duplicate'];
    const dropLabels:Record<string,string>={'':'全部原因',disabled:'已停用',mechanism:'机制/脚本',format:'纯排版',empty:'空条目',unsafe:'含不安全宏/脚本',held_all:'整条暂存',held_portion:'部分暂存',duplicate:'重复条目'};
    ask('覆盖检查 · 零模型调用','','',()=>{});
    btn('yes').hidden=true;
    const wrap=document.createElement('div');
    wrap.className='at-coverage-panel';
    wrap.innerHTML=
      '<div class="ws-audit" style="display:flex;flex-wrap:wrap;gap:8px">'+
        '<span>总启用 <b>'+sum.totalEntries+'</b></span>'+
        '<span>剧情条目 <b>'+sum.storyEntries+'</b></span>'+
        '<span>已入顺位 <b>'+sum.ordered+'</b></span>'+
        '<span>已入支线 <b>'+sum.side+'</b></span>'+
        (sum.pending>0
          ?'<span>待解析 <b>'+sum.pending+'</b></span><span>条件暂存 <b>'+(sum.held-sum.pending)+'</b></span>'
          :'<span>暂存 <b>'+sum.held+'</b></span>')+
        '<span>跳过 <b>'+sum.dropped+'</b></span>'+
        '<span>告警 <b>'+sum.warningCount+'</b></span>'+
      '</div>'+
      '<label class="at-tick" style="margin:8px 0"><input type="checkbox" id="at-cov-story-only" checked>仅看剧情章节告警（隐藏纯地点/短条目）</label>'+
      '<div id="at-cov-warnings"></div>'+
      '<hr style="margin:10px 0">'+
      '<div class="ws-row"><strong>跳过/暂存清单（'+sum.totalDrops+' 条）</strong>'+
        '<select id="at-cov-drop-filter" aria-label="按跳过原因筛选">'+
          dropCodes.map(c=>'<option value="'+esc(c)+'">'+esc(dropLabels[c]||c)+'</option>').join('')+
        '</select></div>'+
      '<small>仅显示条目标题与原因，不展示正文。</small>'+
      '<div id="at-cov-drops"></div>'+
      '<div class="ws-row" id="at-cov-pages"><button type="button" data-cnav="-1">上一页</button><small id="at-cov-page"></small><button type="button" data-cnav="1">下一页</button></div>';
    find('.ws-message').replaceChildren(wrap);
    const storyOnly=wrap.querySelector<HTMLInputElement>('#at-cov-story-only')!;
    const dropFilter=wrap.querySelector<HTMLSelectElement>('#at-cov-drop-filter')!;
    const warnBox=wrap.querySelector<HTMLElement>('#at-cov-warnings')!;
    const dropBox=wrap.querySelector<HTMLElement>('#at-cov-drops')!;
    const pageLabel=wrap.querySelector<HTMLElement>('#at-cov-page')!;
    const [prevBtn,nextBtn]=wrap.querySelectorAll<HTMLButtonElement>('#at-cov-pages button');
    let dPage=0;
    const renderWarnings=()=>{
      const shown=storyOnly.checked?sum.warnings.filter(w=>{
        const e=entryByKey.get(JSON.stringify([w.book,w.uid]));
        return !!e&&e.storyLike&&e.chars>=1500;
      }):sum.warnings;
      warnBox.innerHTML=shown.length
        ?shown.slice(0,200).map(w=>'<div class="ws-audit" style="margin:4px 0"><b>'+esc(w.title||'#'+w.uid)+'</b><small>'+esc(w.detail)+'</small></div>').join('')
        :'<small>当前筛选下无 0 入顺位告警。</small>';
    };
    const renderDrops=(reset=false)=>{
      if(reset)dPage=0;
      const code=dropFilter.value;
      const records:DropRecord[]=code?ledger.drops.filter(d=>d.code===code):ledger.drops;
      const pages=Math.max(1,Math.ceil(records.length/40));
      dPage=Math.max(0,Math.min(dPage,pages-1));
      const slice=records.slice(dPage*40,dPage*40+40);
      dropBox.innerHTML=slice.length
        ?slice.map(d=>'<div style="padding:3px 0;border-bottom:1px solid rgba(255,255,255,.08)"><b>'+esc(d.title||(d.uid?'#'+d.uid:'未命名条目'))+'</b> <small>['+esc(dropLabels[d.code]||d.code)+'] '+esc(d.detail)+'</small></div>').join('')
        :'<small>当前筛选下无跳过/暂存记录。</small>';
      pageLabel.textContent=(dPage+1)+' / '+pages+' 页 · '+records.length+' 条';
      prevBtn.disabled=dPage<=0;
      nextBtn.disabled=dPage+1>=pages;
    };
    storyOnly.onchange=renderWarnings;
    dropFilter.onchange=()=>renderDrops(true);
    prevBtn.onclick=()=>{dPage--;renderDrops();};
    nextBtn.onclick=()=>{dPage++;renderDrops();};
    renderWarnings();
    renderDrops(true);
  }
  function openAliasesModal(){
    ask('整理重名与别名 · 可随时撤销','','',()=>{});
    btn('yes').hidden=true;
    const wrap=document.createElement('div');
    wrap.className='at-alias-panel';
    find('.ws-message').replaceChildren(wrap);
    const swapped=new Set<string>();
    const kindLabels:Record<string,string>={person:'人物',organization:'组织',place:'地点'};
    const modeLabels:Record<IdentityLinkMode,string>={same_body:'表里同身',linked_mind:'神念同体'};
    const secrecyLabels:Record<IdentityLinkSecrecy,string>={secret:'隐秘',restricted:'限知',public:'公开'};
    let feedbackText='',feedbackErr=false,aiJustFinished=false;
    let aiPending:{modelId:string;modelLabel:string;modelSource:string;plan:AliasReviewPlan}|null=null;
    let aiAc:AbortController|undefined;
    let aiProgress:{step:number;total:number;text:string}|null=null;
    // Closed by default so blind players never see spoiler identity links unless explicitly expanded.
    let idLinkPanelOpen=false;
    let editingLinkKey:string|null=null;

    onLayerDismiss=()=>{
      aiAc?.abort();
      aiAc=undefined;
      aiProgress=null;
      aiPending=null;
    };

    const resolveAliasAiModel=()=>{
      const reviewId=value('review'),reviewName=label(reviewId);
      if(reviewId&&reviewName)return {id:reviewId,label:reviewName,source:'独立终审模型'};
      const extractId=value('model'),extractName=label(extractId);
      if(extractId&&extractName)return {id:extractId,label:extractName,source:'提取模型'};
      return null;
    };

    const renderPanel=(forceIdLinkOpen?:boolean)=>{
      const existingPanel=wrap.querySelector<HTMLDetailsElement>('.at-idlink-panel');
      if(forceIdLinkOpen!==undefined)idLinkPanelOpen=forceIdLinkOpen;
      else if(existingPanel)idLinkPanelOpen=existingPanel.open;
      updateAliasButton();
      const scanRes=lastAliasScan;
      const aiRunning=!!aiAc;
      const chosenModel=resolveAliasAiModel();
      const highConfList=scanRes.candidates.filter(isHighConfidenceAliasCandidate);
      const autoMergeCount=aliases.merges.filter(m=>m.auto).length;
      const autoDismissCount=aliases.dismissed.filter(d=>d.auto).length;
      const savedIdLinks=aliases.identityLinks||[];
      const sourceIdLinks=lastSourceIdLinks;
      const autoLinkCount=savedIdLinks.filter(l=>l.auto).length;
      const totalEffectiveIdentityLinks=savedIdLinks.length+sourceIdLinks.length;
      const rejectedIdLinks=aliases.rejectedIdentityLinks||[];
      const dis=aiRunning?' disabled':'';

      const heroModelText=chosenModel
        ?`复用${chosenModel.source}：${chosenModel.label}（发送前先确认，绝不静默扣费）`
        :'尚未配置可用模型，请先在第 1 步选择「独立终审模型」或「提取模型」';

      const confirmHtml=aiPending&&!aiRunning?`
        <div class="at-alias-confirm" role="region" aria-label="确认 AI 重名整理">
          <strong>确认发送人物清单给 AI 自动整理重名</strong>
          <ul class="at-alias-confirm-meta">
            <li><span>实际调用模型：</span><b>${esc(aiPending.modelLabel)}</b>（${esc(aiPending.modelSource)}）</li>
            <li><span>待审人物总数：</span><b>${aiPending.plan.personCount} 位</b>（仅发送人名、精简简介 ≤80 字与前 5 位关系对象）</li>
            <li><span>预计请求次数：</span><b>${aiPending.plan.batchCount} 次</b>（共约 ${aiPending.plan.totalChars.toLocaleString('en-US')} 字）</li>
          </ul>
          <small class="at-alias-confirm-cost">${esc(estimateRunCost(aiPending.modelLabel,aiPending.plan.totalChars,aiPending.plan.batchCount).note)}</small>
          <small class="at-alias-confirm-note">安全护栏：仅自动合并高置信公开重名/代号；原文标明的保密表里身份、亲属与直接关系会自动跳过或拦截，绝不覆盖你的手动规则，完成后可一键撤销。</small>
          <div class="at-alias-actions">
            <button type="button" class="ws-primary" data-alias-act="aiConfirm">确认开始 AI 整理</button>
            <button type="button" data-alias-act="aiCancelConfirm">取消</button>
          </div>
        </div>`
        :'';

      const progressHtml=aiRunning&&aiProgress?`
        <div class="at-alias-progress" role="status">
          <div class="at-alias-progress-top">
            <span>${esc(aiProgress.text)}</span>
            <button type="button" class="ws-danger" data-alias-act="aiAbort">取消分析</button>
          </div>
          <progress max="${Math.max(1,aiProgress.total)}" value="${Math.min(aiProgress.step,aiProgress.total)}"></progress>
        </div>`
        :'';

      const candHtml=scanRes.candidates.length
        ?scanRes.candidates.map((c,idx)=>{
          const pairId=JSON.stringify([c.from,c.to]);
          const flip=swapped.has(pairId);
          const fromName=flip?c.to:c.from;
          const toName=flip?c.from:c.to;
          const fromDesc=flip?c.toDesc:c.fromDesc;
          const toDesc=flip?c.fromDesc:c.toDesc;
          const isHigh=isHighConfidenceAliasCandidate(c);
          return `<div class="at-alias-card${c.directRelationWarning?' has-warn':''}" data-cand-idx="${idx}">
            <div class="at-alias-card-head">
              <div class="at-alias-pair">${isHigh?'<small class="at-alias-high-tag">高置信</small> ':''}将 <b>${esc(fromName)}</b> 合并为 <b>${esc(toName)}</b> 的别名</div>
              <button type="button" class="at-alias-swap" data-alias-act="swap" data-pair-id="${esc(pairId)}"${dis}>对调主副</button>
            </div>
            ${c.directRelationWarning?`<div class="at-alias-warn" role="alert">⚠ ${esc(c.directRelationWarning)}</div>`:''}
            <div class="at-alias-reasons">${c.reasons.map(r=>`<span>${esc(r)}</span>`).join('')}</div>
            ${c.evidenceQuote?`<div class="at-alias-quote">原文依据：${esc(c.evidenceQuote)}</div>`:''}
            <div class="at-alias-descs">
              <div><small>保留主名 · ${esc(toName)}</small><p>${esc(toDesc||'（暂无独立简介，来自事件或关系引用）')}</p></div>
              <div><small>并入别名 · ${esc(fromName)}</small><p>${esc(fromDesc||'（暂无独立简介，来自事件或关系引用）')}</p></div>
            </div>
            <div class="at-alias-actions">
              <button type="button" class="ws-primary" data-alias-act="mergeCand" data-from="${esc(fromName)}" data-to="${esc(toName)}"${dis}>确认合并</button>
              <button type="button" data-alias-act="dismissCand" data-a="${esc(c.from)}" data-b="${esc(c.to)}"${dis}>不是同一人</button>
            </div>
          </div>`;
        }).join('')
        :'<div class="at-alias-empty">当前未发现本地高疑似重复人物。如需排查字面完全不同的代号与真名，可使用上方「AI 一键自动整理重名」或下方「手动合并」。</div>';

      const personOptions=scanRes.persons.map(p=>`<option value="${esc(p.name)}">${esc(p.name)}${p.relations?' · 关系 '+p.relations:''}</option>`).join('');
      const sourceAutoMerges=lastSourceAuto.autoMerges;
      const savedRulesRows=aliases.merges.map(m=>`<div class="at-alias-rule-row">
            <div class="at-alias-rule-main">
              <span><small class="at-alias-kind">${esc(kindLabels[m.kind]||m.kind)}</small>${m.auto?'<small class="at-alias-auto-badge">AI 自动</small>':''} <b>${esc(m.from)}</b> → <b>${esc(m.to)}</b></span>
              ${m.reason?`<small class="at-alias-reason">${esc(m.reason)}</small>`:''}
            </div>
            <button type="button" data-alias-act="undoMerge" data-kind="${esc(m.kind)}" data-from="${esc(m.from)}"${dis}>撤销拆分</button>
          </div>`);
      const sourceAutoRows=sourceAutoMerges.map(m=>`<div class="at-alias-rule-row">
            <div class="at-alias-rule-main">
              <span><small class="at-alias-kind">${esc(kindLabels[m.kind]||m.kind)}</small><small class="at-alias-source-badge">源头自动</small> <b>${esc(m.from)}</b> → <b>${esc(m.to)}</b></span>
              <small class="at-alias-reason">源头提取公开别名（唯一归属、无直接关系冲突）${m.sourceQuote?' · 引文：'+esc(m.sourceQuote.slice(0,48)):''}</small>
            </div>
            <button type="button" data-alias-act="dismissSourceAuto" data-kind="${esc(m.kind)}" data-from="${esc(m.from)}" data-to="${esc(m.to)}"${dis}>拆回并忽略</button>
          </div>`);
      const totalEffectiveMerges=aliases.merges.length+sourceAutoMerges.length;
      const rulesHtml=totalEffectiveMerges
        ?[...savedRulesRows,...sourceAutoRows].join('')
        :'<div class="at-alias-empty">尚未添加任何合并规则。</div>';

      type DisplayIdLink = AliasIdentityLink & { origin: 'auto' | 'manual' | 'source' };
      const allIdLinks:DisplayIdLink[]=[
        ...savedIdLinks.map(l=>({...l,origin:(l.auto?'auto':'manual') as 'auto'|'manual'})),
        ...sourceIdLinks.map(l=>({...l,origin:'source' as const})),
      ];
      const idLinkRowsHtml=allIdLinks.length
        ?allIdLinks.map(l=>{
          const pk=idPairKey(l.a,l.b);
          const modeTag=`<small class="at-idlink-badge at-idlink-mode-${l.mode}">${esc(modeLabels[l.mode])}</small>`;
          const secTag=`<small class="at-idlink-badge at-idlink-sec-${l.secrecy}">${esc(secrecyLabels[l.secrecy])}</small>`;
          const originTag=l.origin==='auto'
            ?'<small class="at-alias-auto-badge">AI 自动</small>'
            :l.origin==='source'
              ?'<small class="at-alias-source-badge">源头提取</small>'
              :'<small class="at-idlink-badge at-idlink-manual-badge">手动</small>';
          if(editingLinkKey===pk){
            const isPub=l.secrecy==='public';
            return `<div class="at-idlink-row is-editing" data-pair-key="${esc(pk)}">
              <div class="at-idlink-edit-head"><span>${originTag}<b>${esc(l.a)}</b> ⇄ <b>${esc(l.b)}</b></span></div>
              <div class="at-idlink-edit-grid">
                <label><span>模式</span><select class="at-idlink-edit-mode"${dis}>
                  <option value="same_body"${l.mode==='same_body'?' selected':''}>表里同身（同肉身切换）</option>
                  <option value="linked_mind"${l.mode==='linked_mind'?' selected':''}>神念同体（多躯体同意识）</option>
                </select></label>
                <label><span>保密级别</span><select class="at-idlink-edit-secrecy"${dis}>
                  <option value="secret"${l.secrecy==='secret'?' selected':''}>隐秘（仅当事人）</option>
                  <option value="restricted"${l.secrecy==='restricted'?' selected':''}>限知（指定知情人）</option>
                  <option value="public"${l.secrecy==='public'?' selected':''}>公开（周知）</option>
                </select></label>
                <label><span>知情人（顿号分隔）</span><input type="text" class="at-idlink-edit-knowers" list="at-alias-persons" value="${esc((l.knowers||[]).join('、'))}" placeholder="${isPub?'公开时无需填写知情人':'例如：甲、乙（仅限知/隐秘可填）'}"${isPub||aiRunning?' disabled':''}></label>
                <label><span>简短备注（≤100 字）</span><input type="text" class="at-idlink-edit-note" maxlength="100" value="${esc(l.note||'')}" placeholder="可选说明"${dis}></label>
              </div>
              <div class="at-idlink-edit-actions">
                <button type="button" class="ws-primary" data-alias-act="saveEditIdLink" data-a="${esc(l.a)}" data-b="${esc(l.b)}"${dis}>保存修改</button>
                <button type="button" data-alias-act="cancelEditIdLink"${dis}>取消</button>
              </div>
            </div>`;
          }
          const knowerSummary=l.secrecy==='public'
            ?'公开周知'
            :l.knowers?.length
              ?'知情人：'+l.knowers.join('、')
              :'仅当事人知晓';
          const metaParts=[knowerSummary,l.note?'备注：'+l.note:''].filter(Boolean).join(' · ');
          const rmBtn=l.origin==='manual'
            ?`<button type="button" data-alias-act="deleteIdLink" data-a="${esc(l.a)}" data-b="${esc(l.b)}"${dis}>删除</button>`
            :`<button type="button" data-alias-act="rejectIdLink" data-origin="${esc(l.origin)}" data-a="${esc(l.a)}" data-b="${esc(l.b)}"${dis}>拆回并忽略</button>`;
          return `<div class="at-idlink-row" data-pair-key="${esc(pk)}">
            <div class="at-alias-rule-main">
              <span class="at-idlink-pair">${modeTag}${secTag}${originTag}<b>${esc(l.a)}</b> ⇄ <b>${esc(l.b)}</b></span>
              <small class="at-alias-reason">${esc(metaParts)}</small>
            </div>
            <div class="at-idlink-row-btns">
              <button type="button" data-alias-act="editIdLink" data-pair-key="${esc(pk)}"${dis}>编辑</button>
              ${rmBtn}
            </div>
          </div>`;
        }).join('')
        :'<div class="at-alias-empty">暂无身份连线。运行上方 AI 整理或手动添加后，将在此集中管理。</div>';

      const rejectedIdLinksHtml=rejectedIdLinks.length
        ?`<div class="at-idlink-rejected">
            <small class="at-alias-reason">已忽略的身份连线（${rejectedIdLinks.length} 组 · AI 与源头提取将自动跳过）：</small>
            ${rejectedIdLinks.map(r=>`<div class="at-alias-rule-row">
              <div class="at-alias-rule-main">
                <span>${esc(r.a)} ⇎ ${esc(r.b)}</span>
                ${r.reason?`<small class="at-alias-reason">${esc(r.reason)}</small>`:''}
              </div>
              <button type="button" data-alias-act="unrejectIdLink" data-a="${esc(r.a)}" data-b="${esc(r.b)}"${dis}>恢复检测</button>
            </div>`).join('')}
          </div>`
        :'';

      const idLinksPanelHtml=`
        <details class="at-idlink-panel"${idLinkPanelOpen?' open':''}>
          <summary class="at-idlink-summary">
            <span class="at-idlink-title">身份连线管理（共 ${totalEffectiveIdentityLinks} 条 · 默认自动生效，展开可能含原作身份剧透）</span>
            <span class="at-idlink-shield">防剧透折叠</span>
          </summary>
          <div class="at-idlink-body">
            <div class="at-idlink-head">
              <small class="at-idlink-explain">「表里同身」= 同一肉身的双重身份（互斥在场、记忆互通）；「神念同体」= 多躯体实时同意识（可同时在场）。</small>
              ${autoLinkCount>0?`<button type="button" class="at-alias-undo-auto" data-alias-act="undoAutoIdLinks"${dis}>一键撤销 AI 识别连线（${autoLinkCount}）</button>`:''}
            </div>
            <div class="at-idlink-list">${idLinkRowsHtml}</div>
            ${rejectedIdLinksHtml}
            <div class="at-idlink-manual">
              <label><span>身份 A</span><input type="text" id="at-idlink-a" list="at-alias-persons" placeholder="输入或选择人物 A"${dis}></label>
              <label><span>身份 B</span><input type="text" id="at-idlink-b" list="at-alias-persons" placeholder="输入或选择人物 B"${dis}></label>
              <label><span>模式</span><select id="at-idlink-mode"${dis}>
                <option value="same_body">表里同身</option>
                <option value="linked_mind">神念同体</option>
              </select></label>
              <label><span>保密级别</span><select id="at-idlink-secrecy"${dis}>
                <option value="secret">隐秘</option>
                <option value="restricted">限知</option>
                <option value="public">公开</option>
              </select></label>
              <label><span>知情人（顿号分隔）</span><input type="text" id="at-idlink-knowers" list="at-alias-persons" placeholder="限知/隐秘可填，公开留空"${dis}></label>
              <label><span>简短备注（可选）</span><input type="text" id="at-idlink-note" maxlength="100" placeholder="例如：暗中扮演的化名"${dis}></label>
              <button type="button" class="ws-primary" data-alias-act="addIdLink"${dis}>添加身份连线</button>
            </div>
          </div>
        </details>`;

      const dismissedHtml=aliases.dismissed.length
        ?`<details class="at-alias-dismissed"><summary>已忽略的非同人/保密身份配对（${aliases.dismissed.length} 组${autoDismissCount?' · 含 AI 自动 '+autoDismissCount+' 组':''}）</summary>
            ${aliases.dismissed.map(d=>`<div class="at-alias-rule-row">
              <div class="at-alias-rule-main">
                <span>${d.auto?'<small class="at-alias-auto-badge">AI 自动</small> ':''}${esc(d.a)} ≠ ${esc(d.b)}</span>
                ${d.reason?`<small class="at-alias-reason">${esc(d.reason)}</small>`:''}
              </div>
              <button type="button" data-alias-act="undismiss" data-kind="${esc(d.kind)}" data-a="${esc(d.a)}" data-b="${esc(d.b)}"${dis}>恢复检测</button>
            </div>`).join('')}
          </details>`
        :'';

      const canSaveNow=!supplement&&(totalEffectiveMerges>0||totalEffectiveIdentityLinks>0)&&approvedUnits().length>0;
      const hasAutoRules=autoMergeCount>0||autoDismissCount>0||autoLinkCount>0;
      const undoAutoParts=[
        autoMergeCount?`合并 ${autoMergeCount}`:'',
        autoLinkCount?`连线 ${autoLinkCount}`:'',
        autoDismissCount?`跳过 ${autoDismissCount}`:'',
      ].filter(Boolean);
      const undoAutoLabel=autoMergeCount>0&&!autoLinkCount&&!autoDismissCount
        ?`一键撤销全部 AI 合并（${autoMergeCount}）`
        :autoDismissCount>0&&!autoMergeCount&&!autoLinkCount
          ?`一键撤销 AI 自动跳过（${autoDismissCount}）`
          :`一键撤销全部 AI 规则（${undoAutoParts.join(' · ')}）`;

      wrap.innerHTML=`
        <div class="at-alias-hero">
          <div class="at-alias-hero-text">
            <strong>AI 一键自动整理全卡重名与代号</strong>
            <small>${esc(heroModelText)}</small>
          </div>
          <button type="button" class="ws-primary at-alias-ai-btn" data-alias-act="aiAuto"${dis}>${aiRunning?'AI 整理进行中…':'AI 一键自动整理重名'}</button>
        </div>
        ${confirmHtml}
        ${progressHtml}
        <div id="at-alias-feedback" class="at-alias-feedback${feedbackErr?' ws-error':''}" role="status"${feedbackText?'':' hidden'}>
          <span>${esc(feedbackText)}</span>
          ${aiJustFinished&&canSaveNow&&!feedbackErr?'<button type="button" class="ws-primary at-alias-inline-cta" data-alias-act="gotoSave">规则已就绪 · 关闭并去保存入库</button>':''}
        </div>
        <div class="ws-audit at-alias-intro">
          仅扫描<b>人物</b>；规则按卡片保存并支持跨设备同步，不改动原始解析缓存，可随时撤销；保存规则后请点「保存到 SQL 数据库」或「生成世界线草稿」生效。
        </div>
        <section class="at-alias-section">
          <div class="at-alias-sec-head">
            <h4>疑似重复人物（${scanRes.candidates.length} 组 · 0 费用本地扫描）</h4>
            ${highConfList.length?`<button type="button" class="at-alias-high-btn" data-alias-act="mergeHighConf"${dis}>一键合并高置信项（${highConfList.length} 组 · 0 费用）</button>`:''}
          </div>
          <div class="at-alias-list">${candHtml}</div>
        </section>
        <section class="at-alias-section">
          <h4>手动合并任意两位人物</h4>
          <datalist id="at-alias-persons">${personOptions}</datalist>
          <div class="at-alias-manual">
            <label><span>被合并人物（作为别名）</span><input type="text" id="at-alias-from" list="at-alias-persons" placeholder="输入或选择简称/代号"${dis}></label>
            <label><span>保留主人物（主名称）</span><input type="text" id="at-alias-to" list="at-alias-persons" placeholder="输入或选择完整主名"${dis}></label>
            <button type="button" class="ws-primary" data-alias-act="manualMerge"${dis}>添加合并规则</button>
          </div>
        </section>
        <section class="at-alias-section">
          <div class="at-alias-sec-head">
            <h4>已生效的合并规则（${totalEffectiveMerges} 条${autoMergeCount?' · AI 自动 '+autoMergeCount+' 条':''}${sourceAutoMerges.length?' · 源头自动 '+sourceAutoMerges.length+' 条':''}）</h4>
            ${hasAutoRules?`<button type="button" class="at-alias-undo-auto" data-alias-act="undoAllAuto" title="仅撤销带「AI 自动」标记的合并、身份连线与自动跳过，完整保留你手动添加的规则与忽略项。"${dis}>${esc(undoAutoLabel)}</button>`:''}
          </div>
          <div class="at-alias-rules">${rulesHtml}</div>
          ${idLinksPanelHtml}
          ${dismissedHtml}
        </section>
        ${canSaveNow?'<div class="at-alias-footer-cta"><button type="button" class="ws-primary" data-alias-act="gotoSave"'+dis+'>规则已就绪 · 关闭并去保存入库</button></div>':''}
      `;
    };

    const runAiReview=async(pending:{modelId:string;modelLabel:string;modelSource:string;plan:AliasReviewPlan})=>{
      if(aiAc||ac||!live())return;
      const center=monitorCenter(host),camp=host.getCampaign();
      if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended){
        feedbackErr=true;feedbackText='当前已有正在执行的任务，请等待完成后再运行 AI 重名整理。';renderPanel();return;
      }
      if(label(pending.modelId)!==pending.modelLabel){
        feedbackErr=true;feedbackText='所选模型连接已发生变化，请重新点击「AI 一键自动整理重名」确认。';aiPending=null;renderPanel();return;
      }
      aiPending=null;
      aiJustFinished=false;
      feedbackText='';feedbackErr=false;
      const controller=new AbortController();
      aiAc=controller;
      const total=pending.plan.batchCount;
      aiProgress={step:0,total,text:`正在准备调用「${pending.modelLabel}」分析 ${pending.plan.personCount} 位人物…`};
      renderPanel();

      const revision=camp?.revision??0;
      const rec=center?.begin({id:newId('alias'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision,pack:camp?.packVersion??''});
      try{
        const send=await openAI(controller.signal,rec,{model:pending.modelId,mode:'json'});
        const allDecisions:AliasReviewDecision[]=[];
        for(const batch of pending.plan.batches){
          controller.signal.throwIfAborted();
          if(!live()||layer.hidden)return;
          aiProgress={step:batch.index-1,total,text:`正在调用「${pending.modelLabel}」分析第 ${batch.index} / ${total} 批人物（共 ${pending.plan.personCount} 位）…`};
          renderPanel();
          const raw=await send('atlas_alias',aliasReviewMessages(batch),0,controller.signal);
          controller.signal.throwIfAborted();
          if(!live()||layer.hidden)return;
          const parsed=parseAliasReviewResponse(raw);
          allDecisions.push(...parsed);
          aiProgress={step:batch.index,total,text:`已完成第 ${batch.index} / ${total} 批人物分析…`};
        }
        controller.signal.throwIfAborted();
        if(!live()||layer.hidden)return;
        const applied=applyAliasReviewDecisions(aliases,allDecisions,{
          allowedNames:pending.plan.allowedNames,
          directRelations:pending.plan.directRelations,
          explicitSafePairs:pending.plan.explicitSafePairs,
        });
        await saveAliases(applied.config);
        const addedLinksCount=Array.isArray((applied as {addedIdentityLinks?:unknown[]}).addedIdentityLinks)
          ?(applied as {addedIdentityLinks:unknown[]}).addedIdentityLinks.length
          :Number((applied as {sameBodyCount?:number}).sameBodyCount||0)+Number((applied as {linkedMindCount?:number}).linkedMindCount||0);
        const recNotes=[`AI 重名整理 · 合并 ${applied.stats.merged}${addedLinksCount?` · 身份连线 ${addedLinksCount}`:''} · 跳过 ${applied.stats.distinct+(addedLinksCount?0:applied.stats.secretGuise)}`];
        rec?.finish({outcome:'committed',notes:recNotes,revision});
        aiJustFinished=true;
        feedbackErr=false;
        feedbackText=formatAliasAiSummary(applied.stats);
        status(feedbackText);
      }catch(err){
        const aborted=controller.signal.aborted;
        rec?.finish({outcome:aborted?'cancelled':'failed',where:'atlas_alias',reason:clean((err as Error)?.message||''),notes:[],revision});
        if(aborted){
          feedbackErr=false;
          feedbackText='已取消 AI 重名整理，未改动已有规则。';
        }else{
          feedbackErr=true;
          feedbackText='AI 重名整理失败：'+formatFooterError(err);
        }
      }finally{
        if(aiAc===controller){aiAc=undefined;aiProgress=null;}
        if(live()&&!layer.hidden){renderPanel();find('.ws-message').scrollTop=0;}
      }
    };

    wrap.onchange=ev=>{
      const target=ev.target as HTMLElement|null;
      if(!target)return;
      if(target.id==='at-idlink-secrecy'){
        const sel=target as HTMLSelectElement;
        const kn=wrap.querySelector<HTMLInputElement>('#at-idlink-knowers');
        if(kn){
          const pub=sel.value==='public';
          kn.disabled=pub;
          kn.placeholder=pub?'公开时无需填写知情人':'限知/隐秘可填，公开留空';
          if(pub)kn.value='';
        }
      }else if(target.classList.contains('at-idlink-edit-secrecy')){
        const sel=target as HTMLSelectElement;
        const row=sel.closest('.at-idlink-row');
        const kn=row?.querySelector<HTMLInputElement>('.at-idlink-edit-knowers');
        if(kn){
          const pub=sel.value==='public';
          kn.disabled=pub;
          kn.placeholder=pub?'公开时无需填写知情人':'例如：甲、乙（仅限知/隐秘可填）';
          if(pub)kn.value='';
        }
      }
    };

    wrap.oninput=ev=>{
      const target=ev.target as HTMLElement|null;
      if(target)setFieldError(target,'');
    };

    wrap.onclick=ev=>{
      const el=(ev.target as HTMLElement).closest<HTMLButtonElement>('[data-alias-act]');
      if(!el)return;
      const act=el.dataset.aliasAct;
      if(act==='aiAbort'){
        aiAc?.abort();
        return;
      }
      if(aiAc)return;
      if(act==='swap'){
        const pid=el.dataset.pairId||'';
        if(swapped.has(pid))swapped.delete(pid);else swapped.add(pid);
        renderPanel();return;
      }
      if(act==='gotoSave'){
        dismiss();step('apply');
        status('别名规则已保存，点击「保存到 SQL 数据库」并同步到当前聊天即可生效。');
        return;
      }
      if(act==='aiAuto'){
        aiJustFinished=false;
        const m=resolveAliasAiModel();
        if(!m){
          aiPending=null;feedbackErr=true;
          feedbackText='请先在第 1 步「来源与模型」中选择可用的独立终审模型或提取模型，再使用 AI 自动整理。';
          renderPanel();return;
        }
        const planRes=buildAliasReviewBatches(units,cache,aliases,{scanResult:lastAliasScan});
        if(planRes.personCount<2||!planRes.batchCount){
          aiPending=null;feedbackErr=false;
          feedbackText='当前已解析的人物不足 2 位，无需 AI 整理重名。';
          renderPanel();return;
        }
        feedbackErr=false;feedbackText='';
        aiPending={modelId:m.id,modelLabel:m.label,modelSource:m.source,plan:planRes};
        renderPanel();find('.ws-message').scrollTop=0;return;
      }
      if(act==='aiCancelConfirm'){
        aiPending=null;renderPanel();return;
      }
      if(act==='aiConfirm'){
        if(!aiPending)return;
        void runAiReview(aiPending);
        return;
      }
      if(act==='editIdLink'){
        editingLinkKey=el.dataset.pairKey||null;
        renderPanel(true);return;
      }
      if(act==='cancelEditIdLink'){
        editingLinkKey=null;
        renderPanel(true);return;
      }
      void run(async()=>{
        let keepIdLinkOpen:boolean|undefined;
        aiPending=null;
        aiJustFinished=false;
        feedbackErr=false;
        try{
          if(act==='mergeHighConf'){
            const res=mergeHighConfidenceCandidates(aliases,lastAliasScan.candidates);
            if(!res.mergedCount){
              feedbackText='当前没有可直接合并的高置信原文别名项（已跳过含直接关系警告或保密表里身份的配对）。';
            }else{
              await saveAliases(res.config);
              feedbackText=`已 0 费用一键合并 ${res.mergedCount} 组高置信原文别名（自动跳过含关系警告或保密身份项，可随时撤销）。`;
            }
          }else if(act==='undoAllAuto'){
            const res=removeAllAutoAliasRules(aliases);
            if(!res.removedMerges&&!res.removedDismissed&&!res.removedIdentityLinks){
              feedbackText='当前没有可撤销的 AI 自动规则。';
            }else{
              editingLinkKey=null;
              await saveAliases(res.config);
              const detail=[
                res.removedMerges?`${res.removedMerges} 条 AI 自动合并`:'',
                res.removedIdentityLinks?`${res.removedIdentityLinks} 条 AI 身份连线`:'',
                res.removedDismissed?`${res.removedDismissed} 组 AI 自动跳过`:'',
              ].filter(Boolean).join('、');
              feedbackText=`已撤销 ${detail}，全部手动规则与手动忽略项均已保留。`;
            }
          }else if(act==='undoAutoIdLinks'){
            keepIdLinkOpen=true;
            const res=removeAutoIdentityLinks(aliases);
            if(!res.removed){
              feedbackText='当前没有可撤销的 AI 识别身份连线。';
            }else{
              editingLinkKey=null;
              await saveAliases(res.config);
              feedbackText=`已撤销 ${res.removed} 条 AI 识别身份连线，手动连线与忽略项均已保留。`;
            }
          }else if(act==='addIdLink'){
            keepIdLinkOpen=true;
            const a=(wrap.querySelector<HTMLInputElement>('#at-idlink-a')?.value||'').trim();
            const b=(wrap.querySelector<HTMLInputElement>('#at-idlink-b')?.value||'').trim();
            if(!a||!b)throw Error('请填写要建立身份连线的两位人物名称。');
            const mode=(wrap.querySelector<HTMLSelectElement>('#at-idlink-mode')?.value==='linked_mind'?'linked_mind':'same_body') as IdentityLinkMode;
            const secrecyVal=wrap.querySelector<HTMLSelectElement>('#at-idlink-secrecy')?.value||'secret';
            const secrecy=(secrecyVal==='public'||secrecyVal==='restricted'?secrecyVal:'secret') as IdentityLinkSecrecy;
            const knowers=secrecy==='public'?[]:splitKnowersInput(wrap.querySelector<HTMLInputElement>('#at-idlink-knowers')?.value||'');
            const note=(wrap.querySelector<HTMLInputElement>('#at-idlink-note')?.value||'').trim();
            const next=upsertIdentityLink(aliases,{a,b,mode,secrecy,...(knowers.length?{knowers}:{}),...(note?{note}:{})});
            await saveAliases(next);
            feedbackText='已添加手动身份连线（保存入库或生成草稿后生效，可随时编辑或删除）。';
          }else if(act==='saveEditIdLink'){
            keepIdLinkOpen=true;
            const row=el.closest('.at-idlink-row');
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const mode=(row?.querySelector<HTMLSelectElement>('.at-idlink-edit-mode')?.value==='linked_mind'?'linked_mind':'same_body') as IdentityLinkMode;
            const secRaw=row?.querySelector<HTMLSelectElement>('.at-idlink-edit-secrecy')?.value||'secret';
            const secrecy=(secRaw==='public'||secRaw==='restricted'?secRaw:'secret') as IdentityLinkSecrecy;
            const knowers=secrecy==='public'?[]:splitKnowersInput(row?.querySelector<HTMLInputElement>('.at-idlink-edit-knowers')?.value||'');
            const note=(row?.querySelector<HTMLInputElement>('.at-idlink-edit-note')?.value||'').trim();
            const next=upsertIdentityLink(aliases,{a,b,mode,secrecy,...(knowers.length?{knowers}:{}),...(note?{note}:{})});
            editingLinkKey=null;
            await saveAliases(next);
            feedbackText='已更新该条身份连线配置。';
          }else if(act==='deleteIdLink'){
            keepIdLinkOpen=true;
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const next=removeIdentityLink(aliases,a,b);
            editingLinkKey=null;
            await saveAliases(next);
            feedbackText='已删除该条手动身份连线。';
          }else if(act==='rejectIdLink'){
            keepIdLinkOpen=true;
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const reason=el.dataset.origin==='source'?'手动拆回源头身份连线':'手动拆回 AI 身份连线';
            const next=removeIdentityLink(aliases,a,b,{reject:true,reason});
            editingLinkKey=null;
            await saveAliases(next);
            feedbackText='已拆回并忽略该条身份连线，打包与后续识别将保持为独立人物。';
          }else if(act==='unrejectIdLink'){
            keepIdLinkOpen=true;
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const next=removeRejectedIdentityLink(aliases,a,b);
            await saveAliases(next);
            feedbackText='已恢复该配对的身份连线检测。';
          }else if(act==='mergeCand'){
            const from=el.dataset.from||'',to=el.dataset.to||'';
            const next=addAliasMerge(aliases,{kind:'person',from,to});
            await saveAliases(next);
            feedbackText=`已保存规则：将「${from}」归并入「${to}」（保存入库后生效，可随时撤销）。`;
          }else if(act==='dismissCand'){
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const next=dismissAliasPair(aliases,'person',a,b);
            await saveAliases(next);
            feedbackText=`已将「${a}」与「${b}」标记为不同人物，不再提示。`;
          }else if(act==='manualMerge'){
            const from=wrap.querySelector<HTMLInputElement>('#at-alias-from')?.value||'';
            const to=wrap.querySelector<HTMLInputElement>('#at-alias-to')?.value||'';
            const next=addAliasMerge(aliases,{kind:'person',from,to});
            await saveAliases(next);
            feedbackText=`已添加手动合并规则：「${from.trim()}」→「${to.trim()}」。`;
          }else if(act==='undoMerge'){
            const kind=(el.dataset.kind||'person') as 'person'|'organization'|'place';
            const from=el.dataset.from||'';
            const next=removeAliasMerge(aliases,kind,from);
            await saveAliases(next);
            feedbackText=`已撤销「${from}」的合并规则，下次保存入库或生成草稿时将恢复独立节点。`;
          }else if(act==='dismissSourceAuto'){
            const kind=(el.dataset.kind||'person') as 'person'|'organization'|'place';
            const from=el.dataset.from||'',to=el.dataset.to||'';
            const next=dismissAliasPair(aliases,kind,from,to,{reason:'手动拆回源头自动归并'});
            await saveAliases(next);
            feedbackText=`已拆回并忽略源头自动归并「${from}」≠「${to}」，打包与入库时将保持为两个独立节点。`;
          }else if(act==='undismiss'){
            const kind=(el.dataset.kind||'person') as 'person'|'organization'|'place';
            const a=el.dataset.a||'',b=el.dataset.b||'';
            const next=undismissAliasPair(aliases,kind,a,b);
            await saveAliases(next);
            feedbackText=`已恢复对「${a}」与「${b}」的重复检测。`;
          }
        }catch(err){
          feedbackErr=true;
          feedbackText=(err as Error)?.message||'操作失败，请检查输入。';
        }
        renderPanel(keepIdLinkOpen);
        if(act==='mergeHighConf'||act==='undoAllAuto'||feedbackErr)find('.ws-message').scrollTop=0;
      });
    };
    renderPanel();
  }
  function original(){
    const camp=host.getCampaign();
    if(camp&&(!camp.enabled||!engine.current))throw Error('请等本局就绪后再补入原作线。');
    const saved=camp?.originalLine,old=saved||[],version=camp?.originalVersion;
    const checkOriginal=()=>{
      check();
      if(host.getCampaign()!==camp||saved!==camp?.originalLine||version!==camp?.originalVersion)
        throw Error('原作线已变化，请重新核对。');
    };
    const {list,locked,pending,invalid}=originalCandidates(units,cache,camp?camp.binding.originDate:origin===undefined?null:parseOriginLabel(dateText(origin)),id=>!!sync?.blocked(id),u=>issues(u));
    const prior=new Set(old.map(row=>row.id));
    const ids=new Set(list.map(x=>x.row.id));
    const retained=old.filter(row=>!ids.has(row.id));
    const head='已整理 '+list.length+' 个有引文的历史事件。跳过 '+locked+' 个条件片段、'+pending+' 个待处理或隔离片段、'+invalid+' 个缺少依据的事件。';
    const linked=new Set([...(camp?.originalOrder?.ids??[]),...old.flatMap(r=>r.causeId?[r.causeId,r.id]:[])]);
    const selectedIds=new Set<string>();
    const lockedIds=new Set<string>();
    for(const {row,confirmed} of list){
      if(prior.has(row.id)||confirmed&&!camp?.originalOmissions?.includes(row.id))selectedIds.add(row.id);
      if(prior.has(row.id)&&linked.has(row.id))lockedIds.add(row.id);
    }
    ask('核对原作时间线（含剧透）',head+(camp?'\n这里只增减历史参考，不切换推进方式。已有顺位和因果连接的事件请在「AI 编排原作线」中调整。取消勾选会移除对应参考，范围外保留 '+retained.length+' 条。不重读旧消息、不调用模型、不改原书。':'\n请核对后勾选。将所选历史事件送到工作台成为独立草稿，不自动确认其他资料，不启用聊天。'),camp?'保存选中的参考':'用所选事件生成草稿',async()=>{
      const chosen=list.filter(x=>selectedIds.has(x.row.id));
      const rows=[...retained,...chosen.map(x=>old.find(r=>r.id===x.row.id)??x.row)].sort((a,b)=>a.tick-b.tick);
      await sync?.beforeEdit(chosen.map(x=>x.hash));check();
      if(!camp){
        if(!chosen.length||host.getCampaign())throw Error('请选择事件并检查聊天状态。');
        const subset:Cache={};
        for(const {hash,index} of chosen){
          subset[hash]??={...cache[hash],approved:true,items:[]};
          subset[hash].items.push(cache[hash].items[index]);
        }
        const draft=atlasDraft(set.title,units.filter(u=>subset[u.hash]),subset,[],origin,undefined,aliases);
        close();receive(draft);return;
      }
      checkOriginal();
      await engine.setOriginalLine(rows,camp,(camp.originalOmissions||[]).filter(id=>!rows.some(r=>r.id===id)));
      status('本局原作参考已保存 '+rows.length+' 条。请打开世界线查看两线对照。');
    });
    const text=find('.ws-message');
    const items=document.createElement('div');items.className='at-original';
    if(list.length){
      const tools=document.createElement('div');tools.className='ws-row at-choose';
      tools.innerHTML='<input type="search" aria-label="查找原作事件" placeholder="搜索人名、日期、原文"><select aria-label="筛选原作事件"><option value="">全部候选</option><option value="clear">没有疑点</option><option value="estimated">含推定时间</option><option value="issues">有疑点</option><option value="chosen">已选中</option></select><button type="button">勾选筛选中无疑点的事件</button><button type="button">取消勾选筛选结果</button><small></small>';
      const search=tools.querySelector('input')!,filter=tools.querySelector('select')!;
      const words=list.map(({row,quote,when,issues})=>[row.story?storyLabels[row.story.kind]:'',when,row.title,row.timeNote,row.source,row.summary,quote,issues||''].join(' ').toLowerCase());
      const pager=document.createElement('div');pager.className='ws-row at-orig-pages';
      pager.innerHTML='<button type="button" data-onav="-1">上一页</button><small></small><button type="button" data-onav="1">下一页</button>';
      const [prevBtn,nextBtn]=pager.querySelectorAll('button');
      const pageInfo=pager.querySelector('small')!;
      const counter=tools.querySelector('small')!;
      let origPage=0,matchedIdx:number[]=[],origTimer:ReturnType<typeof setTimeout>|undefined;
      const syncCounter=()=>{counter.textContent='当前显示 '+matchedIdx.length+' 条 · 共勾选 '+selectedIds.size+' 条（含筛选外）';};
      const renderOrig=(reset=false)=>{
        if(origTimer!==undefined){clearTimeout(origTimer);origTimer=undefined;}
        const q=search.value.trim().toLowerCase(),mode=filter.value;
        matchedIdx=[];
        for(const [i,entry] of list.entries()){
          const match=mode==='clear'?!entry.issues:mode==='estimated'?entry.estimated:mode==='issues'?!!entry.issues:mode==='chosen'?selectedIds.has(entry.row.id):true;
          if(match&&words[i].includes(q))matchedIdx.push(i);
        }
        if(reset)origPage=0;
        const pages=Math.max(1,Math.ceil(matchedIdx.length/50));
        origPage=Math.max(0,Math.min(origPage,pages-1));
        const slice=matchedIdx.slice(origPage*50,origPage*50+50);
        items.innerHTML=slice.map(i=>{
          const {row,quote,when,issues}=list[i],id=row.id;
          return '<label><input type="checkbox" data-oid="'+esc(id)+'"'+(selectedIds.has(id)?' checked':'')+(lockedIds.has(id)?' disabled':'')+'><span><b>'+(row.story?storyLabels[row.story.kind]+' · ':'')+esc(when)+' · '+esc(row.title)+'</b><small>'+esc(row.timeNote)+' · '+esc(row.source)+'</small>'+esc(row.summary)+'<small>原文 · '+esc(quote)+'</small>'+(issues?'<strong>待核对 · '+esc(issues)+'</strong>':'')+'</span></label>';
        }).join('')||'<small>当前筛选下没有匹配的原作事件。</small>';
        syncCounter();
        pageInfo.textContent=(origPage+1)+' / '+pages+' 页 · '+matchedIdx.length+' 条';
        pager.hidden=pages<=1;
        prevBtn.disabled=origPage<=0;
        nextBtn.disabled=origPage+1>=pages;
      };
      search.oninput=()=>{if(origTimer!==undefined)clearTimeout(origTimer);origTimer=setTimeout(()=>renderOrig(true),180);};
      filter.onchange=()=>renderOrig(true);
      items.onchange=ev=>{
        const cb=ev.target as HTMLInputElement,id=cb.dataset?.oid;
        if(!id||lockedIds.has(id))return;
        if(cb.checked)selectedIds.add(id);else selectedIds.delete(id);
        if(filter.value==='chosen')renderOrig();else syncCounter();
      };
      tools.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>{
        if(origTimer!==undefined)renderOrig(true);
        for(const j of matchedIdx){
          const id=list[j].row.id;
          if(lockedIds.has(id))continue;
          if(i===0){if(!list[j].issues)selectedIds.add(id);}
          else selectedIds.delete(id);
        }
        renderOrig();
      });
      prevBtn.onclick=()=>{origPage--;renderOrig();};
      nextBtn.onclick=()=>{origPage++;renderOrig();};
      renderOrig(true);
      text.append(tools,items,pager);
    }else{
      text.append(items);
    }
    if(old.length&&camp){
      const remove=document.createElement('button');remove.textContent='移除本局全部附加参考';
      remove.onclick=()=>ask('移除附加参考','移除本局 '+old.length+' 条参考及其顺位和因果连接，保留历史包、解析缓存和本局经历。','确认移除',async()=>{
        checkOriginal();await engine.setOriginalLine([],camp,undefined,null);status('已移除附加参考。');
      });
      text.append(remove);
    }
  }
  function buildPackDraft(selectedUnits:Unit[],includeBrief:typeof brief,baseDraft?:Draft){
    return atlasDraft(set.title,selectedUnits,cache,includeBrief,origin,baseDraft,aliases);
  }
  function compile(save:boolean,subset?:Unit[]){
    if(!units.length||scan?.errors.length)return;
    const include=!subset&&!supplement&&focus.enabled&&tick('brief').checked?brief:[];
    const selectedUnits=subset||approvedUnits();
    if(!selectedUnits.length)throw Error('请先确认要使用的片段。');
    const d=buildPackDraft(selectedUnits,include,supplement?.base),w=d.world,text=encodeWorld(d);
    const performSave=async(force=false)=>{
      await sync?.beforeEdit(selectedUnits.map(u=>u.hash));check();
      if(new Blob([text]).size>64*1024*1024)throw Error('资料包超过 64 MiB，请缩小来源后再保存。');
      let res;
      try{
        res=await database(force?{action:'save',text,force:true}:{action:'save',text});
      }catch(e){
        if(!force&&isAtlasDowngradeError(e)){
          const cur:AtlasPackCounts|undefined=e.current??(e.data?.current as AtlasPackCounts|undefined);
          const inc:AtlasPackCounts|undefined=e.incoming??(e.data?.incoming as AtlasPackCounts|undefined);
          const reasonText=e.serverMessage||(typeof e.data?.message==='string'&&e.data.message)||'新资料包比当前数据库版本明显更小，已触发防降级保护。';
          status('保存已暂停：检测到资料库降级风险，请核对新旧条数后确认是否强制覆盖。',true);
          ask('检测到资料库降级风险 · 确认覆盖？',[
            reasonText,
            formatPackCounts('当前数据库版本',cur),
            formatPackCounts('本次准备写入',inc),
            '如确系有意精简世界书或仅保留所选内容，可点击下方按钮强制覆盖；否则请返回取消，数据库保持原完整版本。'
          ].join('\n'),'确认强制覆盖数据库',()=>performSave(true));
          return;
        }
        showErrorBanner(e,'保存到数据库失败',[{label:'改为生成本地草稿',attr:'data-do="draftQuick"',primary:true}]);
        status(formatFooterError(e),true);return;
      }
      if(res.digest!==sha256(JSON.stringify(text)))throw Error('数据库返回的校验值不一致，请重新载入核对。');
      try{await timeIndex(owner,text,d.checks);}catch{status('资料已入库，本机未能保存时间来源标记。',true);return;}
      let savedBaseline:WorldbookBaseline|undefined;
      if(!supplement){
        const nextBaseline=buildCurrentBaseline(selectedUnits);
        if(nextBaseline){
          try{
            savedBaseline=await persistBaselineToPeriod(nextBaseline);
            swapConfirmed=false;swapRestorePlan=null;
            computeDiffForCurrentScan(savedBaseline);
            renderDiffBanner();
          }catch{/* non-blocking baseline persistence */}
        }
      }
      clearErrorBanner();
      status('资料已保存到数据库 · 可在本角色卡点击「载入已有资料库」，或同步到当前聊天。');
      if(host.getCampaign()?.enabled&&onSavedToDb){
        ask('已保存到数据库 · 是否同步到当前聊天？',[
          '本次共保存 '+(w.entities.length-1)+' 个实体、'+(w.relations?.length||0)+' 组关系、'+w.events.length+' 个历史事件到 PostgreSQL 资料库。',
          '当前聊天绑定的仍是旧历史包，所以世界线里的原作人物/关系和查库结果还看不到新保存的设定。',
          '点击「同步设定与人物到当前聊天」将打开安全差异预览并先导出备份，不会覆盖已游玩的聊天记录或原作顺位。不点则仅保留在数据库中。'
        ].join('\n'),'同步设定与人物到当前聊天',()=>{close();onSavedToDb(text,{profileId:activeProfileId,baseline:savedBaseline});});
      }
    };
    ask(save?'保存此卡资料到 PostgreSQL':'送入世界线工作台',[
      ...(subset?['仅写入选中且已通过的片段，跳过 '+(picked.size-selectedUnits.length)+' 段。将成为此卡最新资料包。']:[]),
      '仅采用已确认的 '+selectedUnits.length+' / '+units.length+' 段，未选入 '+(units.length-selectedUnits.length)+' 段。'+(!w.events.length?'本包没有定时事件，启用后原作线将为空。':''),
      (w.entities.length-1)+' 个实体，'+w.relations?.length+' 组关系，'+w.events.length+' 个历史事件，'+w.sandbox?.hints.length+' 条条件与设定。',
      '其中条件锁定资料 '+w.sources.filter(s=>s.id.startsWith('gate_')).length+' 项。暂存核对区的内容不进入成品。',
      ...(focus.enabled&&suggested.size+doubt.size+queue.length?['仍有 '+suggested.size+' 段建议未采纳、'+(doubt.size-queue.filter(c=>scoutErrors.has(c.unit.hash)).length)+' 段存疑、'+queue.length+' 段待粗读（含失败）。这些资料未纳入成品。']:[]),
      ...(core.size?['另请核对未入选的关键资料 '+core.size+' 段，包含存疑和其他时期的关键线索。']:[]),
      supplement?'将补入当前草稿，保留已有编辑和其余简线。需要重新导出或保存新版本。':include.length?'附带 '+include.length+' 条简线，包括范围外的标题、时间和原文短摘。仅供作者浏览，不作为已发生事实。请先用「看简略时间线」核对，或取消勾选附带简线。':'不附带范围外内容。',
      save?'成品只包含已确认的资料和来源。引文、审查意见和时间标记单独用于作者核对。':'将创建独立草稿。请在工作台核对推定时间，检查与导出后再按需启用。',
      '不会替换当前聊天、改写角色卡或原世界书。'
    ].join('\n'),supplement?'确认补入':include.length?(save?'确认含简线保存':'生成含简线草稿'):save?'确认保存':'生成草稿',()=>{
      if(!save){
        if(!supplement){
          const nextBaseline=buildCurrentBaseline(selectedUnits);
          if(nextBaseline)void persistBaselineToPeriod(nextBaseline).catch(()=>{/* non-blocking */});
        }
        close();receive(d);return;
      }
      return performSave(false);
    });
  }
  function resolveConflict(local:boolean){
    if(!sync)return;
    const choice=sync.conflict(Number(value('conflict')),local);
    ask('确认处理一项冲突',choice.message,local?'确认采用本机':'确认采用数据库',async()=>{
      await choice.confirm();check();await reopen();
    });
  }
  const actions:Record<string,()=>unknown>={
    keepRemote:()=>resolveConflict(false),keepLocal:()=>resolveConflict(true),
    sync:reopen,
    migrate:async()=>{
      if(!sync)return;
      const data=await sync.preview();check();
      ask('迁移预览 · 本浏览器 → PostgreSQL',data.message,'只迁移无冲突项',async()=>{
        await data.confirm();check();await reopen();
      });
    },
    uncertain:()=>{
      if(!sync)return;
      const data=sync.resolve(new Map(scan?.units.map(u=>[u.hash,u.refs[0]?.title+' · 第 '+u.refs[0]?.part+' 段'])));
      ask('核对可能已计费的片段',data.message,data.lines?'我已核实全部，允许全部重试':'我已核实，允许下次重试',async()=>{
        await data.confirm();check();await reopen();
      });
      if(data.lines){
        const only=document.createElement('button');only.type='button';
        only.textContent='我只核实了原作编排 · 仅允许这 '+data.lines+' 次下次重试，其他保持隔离';
        only.onclick=()=>{dismiss();void run(async()=>{await data.confirm(true);check();await reopen();});};
        find('.ws-message').append(only);
      }
    },
    full:()=>{focus.enabled=false;return applyFocus();},
    rough:()=>{focus.enabled=true;return applyFocus(outline.size&&groups.every(g=>g.axis==='unknown')?'unknown':'outside');},
    period:()=>addRange(groups[Number(value('period'))]),
    custom:()=>addRange(customRange(value('axis') as Axis,value('start'),value('end'))),
    outside:()=>showFilter('outside'),unknown:()=>showFilter('unknown'),
    scout:prepareScout,suggest:()=>showFilter('suggest'),doubt:()=>showFilter('doubt'),core:()=>showFilter('core'),adopt,
    unadopt:()=>{focus.adopted=[];return applyFocus();},
    pin:()=>selected&&pin(selected),unpin:()=>{focus.pins=[];return applyFocus();},
    selectAll:()=>select('all'),reverse:()=>select('reverse'),selectNone:()=>select('clear'),selectPeopleOrg,
    acceptMany:()=>batchEdit('accept'),deleteMany:()=>batchEdit('delete'),restoreMany:()=>batchEdit('restore'),
    writeMany:()=>{flushFind();return compile(true,approvedUnits().filter(u=>picked.has(u.hash)));},
    fast,coverageCheck:showCoverage,aliases:openAliasesModal,profiles:openProfilesModal,
    incrementalSync:runIncrementalSync,
    swapRestore:prepareSwapRestore,
    swapRestoreConfirm:confirmSwapRestore,
    swapRestoreCancel:()=>{swapRestorePlan=null;renderDiffBanner();},
    swapProfile:openProfilesModal,
    swapContinue:async()=>{swapConfirmed=true;swapRestorePlan=null;renderDiffBanner();await runIncrementalSync();},
    toggleEjsInclude:async()=>{
      const box=dialog.querySelector<HTMLInputElement>('#at-include-ejs');
      if(!box)return;
      box.checked=!box.checked;
      syncBookSummary();reset();await rescan();
    },
    selectEjsOnly:async()=>{
      const box=dialog.querySelector<HTMLInputElement>('#at-include-ejs');
      const disBox=dialog.querySelector<HTMLInputElement>('#at-include-disabled');
      if(box&&!box.checked&&!disBox?.checked){
        box.checked=true;
        syncBookSummary();reset();await rescan();
      }
      if(!live())return;
      if(findTimer!==undefined){clearTimeout(findTimer);findTimer=undefined;}
      picked.clear();
      find<HTMLSelectElement>('#at-filter').value='ejs_ref';
      tick('find').value='';
      page=0;
      drawList();
      select('all');
      list.scrollTop=0;
      pane(1);
      status(lastShownCount
        ?`已筛选脚本引用条目（共 ${lastShownCount} 段${filtered.length?'，已勾选 '+filtered.length+' 段可批量操作片段':''}）。`
        :disBox?.checked&&scan?.ejsRefs?.count
          ?'当前已勾选「临时包含已停用条目」，脚本引用条目已全部并入常规列表；如需单独筛选，请先取消勾选「临时包含已停用条目」。'
          :'当前扫描结果中没有标记为脚本引用的停用条目。');
    },
    groupsAll:()=>{
      if(!groupSummary?.shouldShowBar)return;
      groupSelectedKeys=null;
      applyGroupSelection();
      status('已全选全部 '+groupSummary.groups.length+' 个标题分组（共 '+units.length+' 段）。');
    },
    groupsNone:()=>{
      if(!groupSummary?.shouldShowBar)return;
      groupSelectedKeys=new Set();
      applyGroupSelection();
      status('已清空标题分组选择；点选任意分组芯片即可按组解析。');
    },
    groupsMore:()=>{
      groupsExpanded=!groupsExpanded;
      renderGroupsBar();
    },
    includeChatBooks:()=>guard(async()=>{
      let changed=false;
      set.books.forEach((b,i)=>{
        if(b.role==='本聊天'&&!b.selected){
          b.selected=true;changed=true;
          const cb=dialog.querySelector<HTMLInputElement>(`input[data-book="${i}"]`);
          if(cb)cb.checked=true;
        }
      });
      if(!changed)return;
      syncBookSummary();reset();await rescan();
    }),fixProof:()=>prepare(undefined,'evidence'),recoverRead:()=>prepare(undefined,'recover'),refreshRead:()=>prepare(undefined,'refresh'),sequence,original,close,scan:rescan,rescanQuick:rescan,run:prepare,reviewOnly:()=>prepare(undefined,'review'),failedOnly:()=>prepare(undefined,'failed'),retryFailed:()=>prepare(undefined,'failed'),retryFailedQuick:()=>prepare(undefined,'failed'),auditFailed:()=>prepare(undefined,'auditFailed'),auditFailedQuick:()=>prepare(undefined,'auditFailed'),single:()=>prepare(selected),singleRetry:()=>prepare(selected),bulk,bulkAuto,approve,partialDraft:()=>compile(false),partialSave:()=>compile(true),draft:()=>compile(false),draftQuick:()=>compile(false),save:()=>compile(true),
    dismissError:clearErrorBanner,
    doubtQuick:()=>showFilter('doubt'),
    reportQuick:()=>{task.handle('report');},
    readQuick:()=>actions.read(),
    clearFilter:()=>{
      if(findTimer!==undefined){clearTimeout(findTimer);findTimer=undefined;}
      tick('find').value='';find<HTMLSelectElement>('#at-filter').value='';
      picked.clear();page=0;drawList();list.scrollTop=0;tick('find').focus();
    },
    gotoApply:()=>step('apply'),
    gotoStep1:()=>{
      pane(0);
      const books=dialog.querySelector<HTMLDetailsElement>('.at-books');
      if(books)books.open=true;
      find('.ws-input').scrollTop=0;
    },
    showDone:()=>showFilter('done'),
    fullQuick:()=>{focus.enabled=false;return applyFocus();},
    omit:()=>ask('排除当前片段','本段不会参加后续提取或终审，也不会写入资料包。可清除此段结果重新排队。','排除此段',async()=>{
      await sync?.beforeEdit([selected!.hash]);check();
      const hash=selected!.hash;
      cache[hash]={items:[],skip:'已由你手动排除',reviewed:true,approved:true,issues:[],model:'跳过',reviewer:'跳过',omitted:true};
      errors.delete(hash);await persist([hash]);pool=undefined;showRange();draw();status('本段已排除。');
    }),
    prev:()=>{page--;drawList();list.scrollTop=0;},next:()=>{page++;drawList();list.scrollTop=0;},
    add:()=>{
      const box=find('#at-items');
      box.insertAdjacentHTML('beforeend',fields(item({kind:'person'}),box.childElementCount));dirty=true;
      box.lastElementChild?.scrollIntoView({block:'start'});
    },
    retry:()=>ask('重新排队', (sync?'本机和数据库中这段的解析进度与人工修订都会清除，其他设备刷新后也会生效。':'本段的本机结果和人工修订会被清除。')+'下次解析将重新提取，可能再次收费。','清除此段',async()=>{
      await sync?.beforeEdit([selected!.hash]);check();
      delete cache[selected!.hash];errors.delete(selected!.hash);await persist([selected!.hash]);pool=undefined;showRange();draw();status('本段已重新排队。');
    }),
    saveChannel:()=>{preset.save();status('已在本机保存整套解析设置。没有更改正文或清除解析结果。');},
    exportPrefs:preset.exportFile,
    resetPrefs:()=>ask('恢复解析设置',preset.resetText()+'不会删除缓存、已确认资料或时间范围。','确认恢复',()=>{
      preset.reset();schedule();coverage();status('已恢复解析设置。');
    }),
    clear:()=>ask('清除本卡的本机缓存','将删除这张卡在本账户的全部粗读建议、采纳记录、解析结果和人工修订。不会删除解析设置、数据库、世界书、工作台草稿和聊天。'+(sync?'数据库中已有的进度会重新载入。':''),'清除本机缓存',async()=>{
      await sync?.beforeEdit();check();
      await localRecord(owner,'sync-errors:'+key,'delete');await localRecord(owner,'sync-doubt:'+key,'delete');
      await localRecord(owner,scoutKey,'delete');for(const k of Object.keys(notes))delete notes[k];
      scoutErrors.clear();pool=undefined;focus.adopted=[];
      await localRecord(owner,failedKey,'delete');
      await localRecord(owner,key,'delete');for(const k of Object.keys(cache))delete cache[k];errors.clear();
      if(sync){await reopen();return;}
      await applyFocus();status('本机解析缓存已清除。');
    }),
    read:async()=>{
      let data;
      try{data=await database({action:'read'});}catch(e){
        showErrorBanner(e,'载入资料库失败',[{label:'重试载入资料库',attr:'data-do="readQuick"',primary:true}]);
        status(formatFooterError(e),true);return;
      }
      const {text}=data;
      if(!text)throw Error('当前账户在这张卡下没有已保存的资料。');
      const d=loadWorld(text);
      if(!d.world.sandbox)throw Error('资料库返回的内容不属于沙盒世界。');
      d.checks=await timeIndex(owner,text);check();
      ask('载入最新资料',d.world.title+' · '+d.world.events.length+' 个历史事件。以独立草稿打开，不替换本局。'+(d.checks?'':'本机无对应的时间来源标记。'),'载入草稿',()=>{close();receive(d);});
    }
  };
  function rememberField(el:HTMLElement){
    const feedback=preset.update(el);
    if(feedback)status(feedback.message+(sync&&!feedback.error&&preset.label()!=='仅本轮'?' 跨设备状态请看上方同步栏。':''),feedback.error);
  }
  dialog.oninput=e=>{
    const el=e.target as HTMLElement;
    if(live()){
      rememberField(el);
      if(['at-parallel','at-audit','at-usd','at-rpm'].includes(el.id))schedule();
    }
    if(editor.contains(el)){
      dirty=true;
      const entryEl=el.closest<HTMLElement>('.at-entry');
      if(entryEl&&selected)validateEditorEntry(entryEl,selected,false);
    }
    if(el.id==='at-find'){
      if(findTimer!==undefined)clearTimeout(findTimer);
      findTimer=setTimeout(flushFind,180);
    }else if(el.id==='at-filter'){
      if(findTimer!==undefined){clearTimeout(findTimer);findTimer=undefined;}
      picked.clear();page=0;drawList();list.scrollTop=0;
    }
  };
  dialog.onchange=e=>{
    const el=e.target as HTMLInputElement;
    if(!live())return;
    if(editor.contains(el)){
      const entryEl=el.closest<HTMLElement>('.at-entry');
      if(entryEl&&selected)validateEditorEntry(entryEl,selected,false);
    }
    if(el.dataset.pick){
      if(el.checked)picked.add(el.dataset.pick);else picked.delete(el.dataset.pick);
      tally();return;
    }
    if(el.id==='at-pref-scope'){preset.changeScope();schedule();coverage();status('当前使用'+preset.label()+'。');return;}
    if(el.id==='at-pref-file'){
      const file=el.files?.[0];el.value='';
      if(file)void run(async()=>{
        const data=await preset.parse(file);check();
        ask('确认导入整套解析设置',data.preview,'应用设置',()=>{
          data.confirm();schedule();coverage();status('已导入解析设置，未发送请求。');
        });
      });
      return;
    }
    rememberField(el);
    if(el.dataset.import){
      const file=el.files?.[0],target=tick('prefix-'+el.dataset.import);
      el.value='';
      if(file)void run(async()=>{
        const raw=await file.text();check();
        const text=presetText(raw,/\.json$/i.test(file.name));
        if(!text)throw Error('预设文件为空。');
        if(/\[redacted\]|\[凭据已隐藏\]/i.test(clean(text)))throw Error('文件疑似含凭据，请改用不含凭据的提示词。');
        target.value=[target.value.trim(),text].filter(Boolean).join('\n\n');
        const feedback=preset.update(target);
        status('已追加 '+text.length+' 字符。'+(feedback?.message||'')+'请先核对，尚未发送。',feedback?.error);
      });
      return;
    }
    if(el.id==='at-axis'){
      const [a,b]=el.value==='date'?['2020-08-01','2020-08-31']:el.value==='month'?['08-01','08-31']:['1','10'];
      tick('start').placeholder=a;tick('end').placeholder=b;tick('start').value=tick('end').value='';return;
    }
    if(el.closest('#at-job')){tally();return;}
    if(el.id==='at-roundAll'||el.id==='at-limitAll'){
      const name=el.id==='at-roundAll'?'round':'limit';
      tick(name).disabled=el.checked;
      if(name==='limit')schedule();else coverage();return;
    }
    if(el.id==='at-round'){coverage();return;}
    if(['at-merge','at-fill','at-parallel','at-audit','at-model','at-review','at-usd','at-rpm'].includes(el.id)||el.id.startsWith('at-lane')){schedule();return;}
    if(el.id==='at-size'||el.id==='at-limit'){schedule();return;}
    if(el.id==='at-important'||el.id==='at-linked'||el.id==='at-uncertain'){
      const k=el.id==='at-linked'?'linked':el.id==='at-important'?'important':'uncertain',checked=el.checked;
      el.checked=focus[k];
      void run(()=>guard(()=>{focus[k]=checked;return applyFocus();}));return;
    }
    if(el.id==='at-include-disabled'||el.id==='at-extract-initvar'||el.id==='at-include-ejs'){
      void run(()=>guard(async()=>{reset();await rescan();}));return;
    }
    if(!el.hasAttribute('data-book'))return;
    const b=set.books[Number(el.dataset.book)],checked=el.checked;el.checked=b.selected;
    void run(()=>guard(()=>{b.selected=el.checked=checked;syncBookSummary();reset();status('来源已变化，请重新扫描。');}));
  };
  dialog.onclick=e=>{
    const el=(e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!el)return;
    const {do:op,pane:n,unit}=el.dataset;
    if(el.dataset.job){void run(()=>job?.command(el.dataset.job!));return;}
    if(op==='stop'){ac?.abort();status('正在停止，等待已完成的结果保存…');return;}
    if(op==='dismissError'){clearErrorBanner();return;}
    if(op==='help'||task.handle(op))return;
    if(op==='back'){dismiss();return;}
    if(op==='yes'){
      const fn=action;
      if(fn&&layer.querySelector('.at-line')){
        void run(async()=>{
          try{await fn();dismiss();}
          catch(err){
            let notice=layer.querySelector<HTMLElement>('.ws-options [role=alert]');
            if(!notice){notice=document.createElement('div');notice.className='at-layer-err';notice.setAttribute('role','alert');find('.ws-options').prepend(notice);}
            notice.innerHTML=renderErrorCard(err,{titlePrefix:'应用原作线失败',compact:true});
          }
        });return;
      }
      dismiss();if(fn)void run(fn);return;
    }
    if(el.dataset.step){step(el.dataset.step);return;}
    if(n!==undefined){pane(+n);return;}
    if(el.dataset.drop!==undefined){void run(()=>guard(()=>{focus.ranges.splice(Number(el.dataset.drop),1);return applyFocus();}));return;}
    if(unit){void run(()=>guard(()=>{selected=scan?.units.find(u=>u.hash===unit);drawList();drawEditor();pane(2);}));return;}
    if(op==='toggleGroup'){
      const gKey=el.dataset.groupKey||'';
      if(gKey)void run(()=>guard(()=>toggleGroupFilter(gKey)));
      return;
    }
    if(op&&actions[op])void run(()=>['approve','add','next','prev','saveChannel','exportPrefs','resetPrefs','coverageCheck','aliases','profiles','swapProfile','swapRestore','swapRestoreCancel','groupsMore','dismissError','clearFilter','selectPeopleOrg','gotoApply','gotoStep1','showDone','reportQuick'].includes(op)?actions[op]():guard(actions[op]));
  };
  dialog.oncancel=e=>{e.preventDefault();if(task.running)task.fold();else if(ac)ac.abort();else if(!layer.hidden)dismiss();else void run(()=>guard(close));};
  dialog.onclose=()=>{if(!task.folded&&!dialog.open){onLayerDismiss?.();onLayerDismiss=undefined;ac?.abort();}};
  dialog.addEventListener('ce-leave',()=>{onLayerDismiss?.();onLayerDismiss=undefined;ac?.abort();});
  document.body.append(dialog);dialog.showModal();pane(0);await run(rescan);
  if(openOpts?.initialView==='aliases'&&live()){step('apply');openAliasesModal();}
  else if(openOpts?.initialView==='profiles'&&live()){openProfilesModal();}
  else if(openOpts?.autoIncremental&&live()){
    pane(0);
    const diffEl=dialog.querySelector<HTMLElement>('#at-diff-banner');
    if(diffEl&&!diffEl.hidden){
      diffEl.classList.add('is-highlighted');
      diffEl.scrollIntoView({block:'nearest',behavior:'smooth'});
      diffEl.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }
  let interacted=false;
  dialog.addEventListener('input',()=>{interacted=true;});
  job?.poll();
  sync?.attach(dialog,()=>live()&&!ac&&!dirty&&!interacted&&!!layer.hidden,()=>void run(reopen));
}
