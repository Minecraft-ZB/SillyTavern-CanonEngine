import {narrativeIdentity} from './story';
import {panelStore} from './panel-preferences';
import { observePrompt } from './prompt-samples';
import { hasPromptEvidence } from './prompt-evidence';
import { assetRows, sha256, type CanonEngine, type CampaignData } from '../../core';
import { ctx, gen, costOf, deepseekCost, type StHost } from './st';
import { accountSettings } from './settings';
import { normalizeVectorSettings, readEmbedApiKey } from './vector-config';
import { getLastVectorTelemetry, runCollabSemanticLookup, subscribeVectorTelemetry } from './vector-recall';
import { abortable, binding, flashCredentialLabel, parallel, planLanes, recallMessages, termsFor, verifyIndex, laneKey, laneName, shortlist, QUESTION_MS, type LiveInput, type Run, type Lane, type Row } from './live-recall';
import {symbol} from './symbol';
import { MonitorCenter } from './monitor-ui';
import type { Recording } from './monitor-model';

// Only a locally bound bundle can enable this feature. Never identify a save by a substring.
declare const __CANON_CHECKPOINT__: string;
declare const __CANON_FAMILY__: string;
declare const __CANON_CHARACTER__: string;
declare const __CANON_ASSET_RULES__: string;
declare const __CANON_SERVER_RULES__: string | undefined;
const assetRules=typeof __CANON_ASSET_RULES__==='string'?__CANON_ASSET_RULES__:'';
export let liveBuild = typeof __CANON_CHECKPOINT__ === 'string' ? __CANON_CHECKPOINT__ : '';
let family=typeof __CANON_FAMILY__==='string'?__CANON_FAMILY__:'';
let character=typeof __CANON_CHARACTER__==='string'?__CANON_CHARACTER__:'';
// A locally installed sidecar survives a normal Git pull. Never accept user names,
// raw paths, endpoints or credentials here. The server still enforces its own binding.
let probeMemory=false;
export async function loadLocalBinding(url:string){
  if(liveBuild||!url)return;
  try{
    const file=new URL('./checkpoint.local.json',url);
    if(file.origin!==location.origin||!/^https?:$/.test(file.protocol))return;
    const response=await fetch(file,{cache:'no-store',mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(4000)});
    if(response.status===404)return;
    if(!response.ok)throw Error();
    const data=await response.json();
    if(data?.universal===true&&(data.version===1||data.version===2))probeMemory=true;
    if(data?.version===2&&probeMemory)return;
    if(data?.version!==1||![data.scope,data.family,data.character].every(v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)))throw Error();
    liveBuild=data.scope;
    family=data.family;
    character=data.character;
  }catch{
    console.warn('[CanonEngine] 本机绑定文件不可用，保留普通模式。请检查 dist/checkpoint.local.json。');
  }
}
export function rootOf(c:CampaignData,expected=family){
  if(!expected)return;
  return [c.checkpointRoot,c.branchId,c.parentBranch].find(id=>id&&
    sha256(JSON.stringify([c.sessionId,id,c.packHash]))===expected)||undefined;
}
let accountSpace='';
let serverVerify=false;
let serverRules='';
export type MemoryDbMode = '' | 'unix' | 'tcp' | 'tcp+ssl';
let serverDbMode: MemoryDbMode = '';
let boundHost:StHost|undefined;
export function memoryServerRules(){return serverRules;}
export function memoryDbMode(): MemoryDbMode { return serverDbMode; }
export function formatDbModeLabel(mode: MemoryDbMode): string {
  if (mode === 'unix') return 'Socket';
  if (mode === 'tcp') return '本机 TCP';
  if (mode === 'tcp+ssl') return 'TCP+SSL';
  return '';
}
export function serverRulesMismatch():boolean{
  const local=typeof __CANON_SERVER_RULES__==='string'?__CANON_SERVER_RULES__:'';
  const remote=memoryServerRules();
  return Boolean(local&&remote&&local!==remote);
}
function attachVerify(host:StHost){
  host.verifyToken=async(character,file,token)=>{
    if(!serverVerify||!character||!file)return undefined;
    try{
      const resp=await fetch('/api/plugins/canon-memory/verify',{
        method:'POST',signal:AbortSignal.timeout(4000),redirect:'error',credentials:'same-origin',cache:'no-store',
        headers:ctx().getRequestHeaders(),
        body:JSON.stringify({character,file}),
      });
      if(!resp.ok)return undefined;
      const data=await resp.json();
      if(data?.ok===true)return data.saveToken===token?{ok:true,detail:'ok'}:{ok:false,detail:'older engine data on the server'};
      if(data?.ok===false)return {ok:false,detail:typeof data.detail==='string'&&data.detail?data.detail:'verify failed'};
      return undefined;
    }catch{return undefined;}
  };
}
export async function discoverMemory(){
  accountSpace='';
  serverVerify=false;
  serverRules='';
  serverDbMode='';
  if(boundHost)boundHost.verifyToken=undefined;
  if(!probeMemory)return;
  try{
    const result=await post('plugins/canon-memory/capabilities',AbortSignal.timeout(2400),{});
    if(result?.version===2&&typeof result.namespace==='string'&&/^[a-f0-9]{64}$/.test(result.namespace))accountSpace=result.namespace;
    if(result?.verify===true){
      serverVerify=true;
      if(boundHost)attachVerify(boundHost);
    }
    if(typeof result?.serverRules==='string')serverRules=result.serverRules;
    if(result?.dbMode==='unix'||result?.dbMode==='tcp'||result?.dbMode==='tcp+ssl')serverDbMode=result.dbMode;
    if(serverRulesMismatch())console.warn('[CanonEngine] 后端规则版本与前端不一致，请更新服务端。');
  }catch{/* An older or absent service keeps its original behaviour. */}
}
export function memoryBinding(){return liveBuild||accountSpace;}
function folder(){
  if(!character&&!accountSpace)return '';
  const context=ctx();
  return String(context.characters?.[context.characterId]?.avatar||'').replace(/\.[^.]+$/,'');
}
export function checkpointScope(host:StHost,name=host.chatId()){
  const c=host.getCampaign();
  if(!memoryBinding()||host.isGroup()||!name||!c?.enabled||!c.sessionId||!c.branchId||!c.packHash)return '';
  const scope=binding(name,c.sessionId,c.branchId,c.packHash);
  const dir=folder();
  if(scope!==liveBuild&&!rootOf(c)){
    return accountSpace&&dir?sha256(JSON.stringify(['chat-v2',accountSpace,dir,scope])):'';
  }
  return dir&&sha256(JSON.stringify(dir))!==character?sha256(JSON.stringify([dir,scope])):scope;
}
/** Called before the engine replaces a copied chat's branch identity. The parent is never edited. */
export function prepareCheckpoint(host:StHost){
  const c=host.getCampaign(),chat=host.chatId();
  if(!c?.enabled)return null;
  if(!chat||!matches(host))return c.sessionId;
  const root=rootOf(c);
  if(root&&c.chatId!==chat)c.checkpointRoot=root;
  // Stable across the first save of a copy, distinct even if two tabs open it simultaneously.
  return sha256(JSON.stringify([folder(),chat.replace(/\.jsonl$/i,''),c.sessionId]));
}
let enabled = true;
let connection='';
let maxCalls:2|4=2;
let recallPrefs:ReturnType<typeof panelStore>|undefined,recallScope='';
function restoreRecall(scope:string,host:StHost){
  if(!scope||scope===recallScope&&recallPrefs?.sameOwner())return;
  recallScope=scope;
  recallPrefs=panelStore('recall.'+scope);
  const p=recallPrefs.read();
  const legacy=!!liveBuild&&(scope===liveBuild||!!rootOf(host.getCampaign()!));
  enabled=typeof p?.enabled==='boolean'?p.enabled:legacy;
  connection=typeof p?.connection==='string'&&p.connection!=='__no_profile__'?p.connection:'';
  maxCalls=p?.maxCalls===4?4:2;
}
export interface ConnectionProfileSummary {
  id: string;
  name: string;
  model: string;
}
export function isProfileConnection(conn: string): boolean {
  return typeof conn === 'string' && conn.startsWith('profile:') && conn.length > 8;
}
export function profileIdFromConnection(conn: string): string {
  return isProfileConnection(conn) ? conn.slice(8) : '';
}
function normalizeConnectionProfile(raw: unknown, fallbackId = ''): ConnectionProfileSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { id?: unknown; name?: unknown; model?: unknown };
  const rawId = typeof r.id === 'string' ? r.id.trim() : '';
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  const model = typeof r.model === 'string' ? r.model.trim() : '';
  const id = rawId || (fallbackId && (name || model) ? fallbackId : '');
  if (!id) return undefined;
  return { id, name, model };
}
export function listConnectionProfiles(): ConnectionProfileSummary[] {
  try {
    const raw = ctx()?.ConnectionManagerRequestService?.getSupportedProfiles?.();
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: ConnectionProfileSummary[] = [];
    for (const item of raw) {
      const p = normalizeConnectionProfile(item);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    return out;
  } catch {
    return [];
  }
}
export function findConnectionProfile(profileId: string): ConnectionProfileSummary | undefined {
  if (!profileId) return undefined;
  try {
    const svc = ctx()?.ConnectionManagerRequestService;
    if (!svc) return undefined;
    if (typeof svc.getProfile === 'function') {
      try {
        const found = normalizeConnectionProfile(svc.getProfile(profileId), profileId);
        if (found) return found;
      } catch {
        // ST's ConnectionManagerRequestService.getProfile throws for deleted profiles.
      }
    }
    return listConnectionProfiles().find((p) => p.id === profileId);
  } catch {
    return undefined;
  }
}
function formatProfileLabel(profile: ConnectionProfileSummary): string {
  return profile.name
    ? (profile.model ? `${profile.name} (${profile.model})` : profile.name)
    : (profile.model || profile.id);
}
function unwrapProfileSendError(err: unknown): Error {
  const anyErr = err as { message?: unknown; status?: unknown; cause?: { message?: unknown; status?: unknown } } | null | undefined;
  const causeMsg = typeof anyErr?.cause?.message === 'string' && anyErr.cause.message.trim()
    ? anyErr.cause.message.trim()
    : typeof anyErr?.message === 'string' && anyErr.message.trim()
      ? anyErr.message.trim()
      : String(err ?? '');
  const validStatus = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v >= 400 && v <= 599 ? v : undefined;
  const explicitStatus = validStatus(anyErr?.cause?.status) ?? validStatus(anyErr?.status);
  const matchStatus = (text: string): number | undefined => {
    const prefixed = text.match(/\b(?:HTTP(?:\/\d(?:\.\d)?)?[\s:]+|status(?:\s*code)?[\s:=]+)([45]\d\d)\b/i);
    if (prefixed) return Number(prefixed[1]);
    const leading = text.match(/^(?:error\s*:?\s*)?([45]\d\d)(?:\b|[\s:_-])/i);
    if (leading) return Number(leading[1]);
    const known = text.match(/\b(400|401|402|403|404|408|409|413|422|429|500|502|503|504|520|522|524|529)\b(?!\s*(?:ms|s|sec|token|char|字|秒|条))/i);
    return known ? Number(known[1]) : undefined;
  };
  const status = explicitStatus ?? matchStatus(causeMsg);
  if (status) {
    const normalized = new Error('HTTP ' + status) as HttpError;
    normalized.status = status;
    if (causeMsg && causeMsg !== 'HTTP ' + status) normalized.serverMessage = causeMsg;
    return normalized;
  }
  return new Error(causeMsg || '连接失败');
}
type CheckpointRun = Run & { vectorNote?: string; operationId?: string; viaProfile?: boolean; profileLabel?: string };
let latest: CheckpointRun | undefined;
let inflight: AbortController | undefined;
let popup: HTMLDialogElement | undefined;
let paint: (() => void) | undefined;
let unsubVectorTelemetry: (() => void) | undefined;
let openVectorRecallCallback: (() => void) | undefined;
export function setVectorRecallOpener(fn: (() => void) | undefined) {
  openVectorRecallCallback = fn;
}
function readVectorSettings() {
  const es = ctx()?.extensionSettings;
  return normalizeVectorSettings(es ? accountSettings(es).vectorRecall : undefined);
}
let activePlan: {operation:string; plan:NonNullable<ReturnType<NonNullable<StHost['historyPlan']>>>}|undefined;
let dbStatus='等待核对本局索引';
function renderDbStatus(): string {
  const modeLabel = formatDbModeLabel(serverDbMode);
  return modeLabel && dbStatus.startsWith('PostgreSQL 已核对')
    ? `${dbStatus} · ${modeLabel}`
    : dbStatus;
}
let syncTimer:ReturnType<typeof setTimeout>|undefined;
let syncedRevision:number|undefined;
let unsynced:{source:CampaignData;revision:number;reason:string}|undefined;
export function syncWarningFor(c:CampaignData){
  return unsynced?.source===c&&unsynced.revision===c.revision?unsynced.reason:'';
}
let generation=0;
let center:MonitorCenter|undefined;
let centerScope='';
let syncing:string|undefined;
export function monitorCenter(host:StHost){
  const scope=checkpointScope(host);
  if(!scope)return undefined;
  restoreRecall(scope,host);
  if(centerScope!==scope){center?.disconnect();center=undefined;centerScope=scope;}
  return center??=new MonitorCenter(scope,()=>renderDbStatus());
}
export function sourceMoved(){
  unsynced=undefined;
  syncedRevision=undefined;
  if(latest?.mode==='probe')inflight?.abort();
  clearTimeout(syncTimer);
  if(!inflight){latest=undefined;activePlan=undefined;}
  dbStatus='正在核对当前选中的正文';
  paint?.();
}
function manual(host:StHost,op:'local'|'probe'){
  const c=host.getCampaign()!;
  return monitorCenter(host)?.begin({id:op+'-'+Date.now(),op,started:Date.now(),revision:c.revision,messages:c.manifest.length,pack:c.packVersion});
}
function candidates(lanes:Lane[]){
  return lanes.map(l=>(l.actor?'有知情证据的人物经历':laneName(l))+' · '+l.rows.length+' 条\n'+
    l.rows.map((r,i)=>'#'+(i+1)+' · 账本 '+r.seq+' · '+r.cue.split(' ')[0]+' · 相关性 '+r.score.toFixed(1)+' · '+Math.floor(r.age)+' 分钟前').join('\n')).join('\n');
}
export const MASKED_RECALL_TITLE='（非公开/内部记忆已隐藏）';
export function maskRecallTitle(r:Pick<Row,'title'|'isSecret'|'sharedFrom'>, spoilers:boolean):string{
  return !spoilers&&(r.isSecret||r.sharedFrom)?MASKED_RECALL_TITLE:r.title;
}
export function formatRecallTitles(lanes:Lane[], spoilers:boolean):string{
  return lanes.flatMap(l=>l.rows.map(r=>(l.actor||'本局')+' · 账本 '+r.seq+' · '+maskRecallTitle(r,spoilers))).join('\n');
}
export function formatProbePreviewRows(chosen:Lane[], spoilers:boolean):string[]{
  return chosen.flatMap(l=>l.rows.map(r=>laneName(l)+' · '+maskRecallTitle(r,spoilers)));
}
function titles(lanes:Lane[], spoilers=false){
  return formatRecallTitles(lanes,spoilers);
}
export interface AtlasCountSummary {
  entities?: number;
  events?: number;
  settings?: number;
  relations?: number;
  hints?: number;
  total?: number;
}
export interface HttpError extends Error {
  status?: number;
  code?: string;
  serverMessage?: string;
  current?: AtlasCountSummary;
  incoming?: AtlasCountSummary;
  data?: Record<string, unknown>;
}
class AssetIndexError extends Error {}
function dbError(e:unknown){
  const reason=(e as Error)?.message||'';
  if(e instanceof AssetIndexError)return reason;
  if((e as HttpError)?.status===409||/^HTTP 409\b/.test(reason))return '资产规则版本不一致，请同步更新工作台和酒馆服务端插件并重启酒馆（HTTP 409）';
  return reason==='stale'?'分支、存档版本、记录校验或命中集合不一致':(e as Error)?.name==='AbortError'?'等待数据库超过 4 秒或操作被取消':/^HTTP \d+\b/.test(reason)?reason:'数据库连接或核对失败';
}

export function matches(host: StHost) {
  return !!checkpointScope(host);
}

export function leaveCheckpoint() {
  unsynced=undefined;
  center?.disconnect();center=undefined;syncing=undefined;
  generation++;
  clearTimeout(syncTimer);
  syncedRevision=undefined;
  enabled=true;
  connection='';
  maxCalls=2;recallScope='';recallPrefs=undefined;
  activePlan=undefined;
  dbStatus='等待核对本局索引';
  inflight?.abort();
  inflight = undefined;
  latest = undefined;
  unsubVectorTelemetry?.();
  unsubVectorTelemetry = undefined;
  popup?.close();
  popup?.remove();
  popup = undefined;
  paint = undefined;
}

async function lookup(host:StHost,terms:string[],parent?:AbortSignal,readIds:string[]=[]) {
  const c=host.getCampaign();
  if(!matches(host)||!c||c.pendingTransaction||parent?.aborted)throw Error('stale');
  const rev=c.revision, sequence=generation;
  const ac=new AbortController();
  const timer=setTimeout(()=>ac.abort(),4000);
  const abort=()=>ac.abort();
  parent?.addEventListener('abort',abort,{once:true});
  try{
    const scope=checkpointScope(host),file=host.chatId()!.replace(/\.jsonl$/i,'')+'.jsonl';
    const data=await abortable(ac.signal,()=>post('plugins/canon-memory/search',ac.signal,{terms,scope,file,character:folder()||undefined,readIds,assetRules}));
    if(checkpointScope(host)!==scope||host.getCampaign()!==c||sequence!==generation||c.revision!==rev||c.pendingTransaction||ac.signal.aborted)throw Error('stale');
    const db=verifyIndex(data,scope,rev,c.ledgerRecords,terms);
    if(readIds.length&&(!Array.isArray(data.evidence)||readIds.length!==data.evidence.length||
      !readIds.every(id=>data.evidence.includes(id)&&db.indexed.has(id))))throw Error('stale');
    const assets=assetRows(c);
    const counts='存档 '+assets.length+' 条，索引 '+(Number.isSafeInteger(data.assetCount)?data.assetCount:'未知')+' 条（含流水）';
    if(assetRules&&data.assetRules!==assetRules)
      throw new AssetIndexError('服务端资产规则未同步。'+counts+'，请更新服务端插件并重启酒馆');
    if(data.assetCount!==assets.length||data.assetProof!==sha256(JSON.stringify(assets)))
      throw new AssetIndexError('资产内容校验未通过。'+counts);
    syncedRevision=rev;
    unsynced=undefined;
    dbStatus='PostgreSQL 已核对 · '+db.indexed.size+' 个非保密事件 · 资产与流水 '+assets.length+' 条 · 版本 '+rev;
    return db;
  }finally{
    clearTimeout(timer);
    parent?.removeEventListener('abort',abort);
  }
}

// The save has already been read back. A failed index refresh must never retry a write.
export async function syncSavedIndex(host:StHost,c:CampaignData,work?:Recording){
  if(host.getCampaign()!==c||!matches(host)||c.pendingTransaction)return '本局已变化，请重新核对索引';
  const epoch=generation,revision=c.revision,started=Date.now(),id='sync-'+started;
  const own=work?undefined:monitorCenter(host)?.begin({id,op:'db_sync',started,revision,messages:c.manifest.length,pack:c.packVersion});
  const done=(work??own)?.begin('db_sync');
  clearTimeout(syncTimer);
  syncing=id;
  dbStatus='正在核对数据库索引 · 版本 '+revision;
  try{
    await lookup(host,[]);
    done?.('ok',dbStatus);
    own?.finish({outcome:'committed',revision,notes:[]});
    return '';
  }catch(e){
    const moved=epoch!==generation||host.getCampaign()!==c||c.revision!==revision;
    const reason=moved?'对话或版本已变化，旧核对结果已丢弃':dbError(e);
    if(!moved){
      syncedRevision=undefined;
      unsynced={source:c,revision,reason};
      dbStatus='索引待同步 · '+reason+'。保留原上下文';
    }
    done?.(moved?'cancelled':work?'fallback':'failed',reason+(work?'。存档已保存，无需再次写入。':''));
    own?.finish({outcome:moved?'stale':'failed',where:'db_sync',reason,revision,notes:[]});
    return reason;
  }finally{
    if(syncing===id)syncing=undefined;
    center?.refresh();
    paint?.();
  }
}

function scheduleSync(host:StHost,engine:CanonEngine){
  if(syncing||!matches(host)||engine.isBusy()||!engine.current||host.getCampaign()?.revision===syncedRevision)return;
  clearTimeout(syncTimer);
  const epoch=generation;
  syncTimer=setTimeout(async()=>{
    if(epoch!==generation||!matches(host)||engine.isBusy())return;
    const c=host.getCampaign();
    if(c&&!syncing&&c.revision!==syncedRevision)await syncSavedIndex(host,c);
  },500);
}

function fingerprint() {
  return sha256(JSON.stringify(ctx().chat.map((m: {mes:string;swipe_id?:number;is_user:boolean}) =>
    [m.is_user,m.swipe_id,m.is_user?m.mes:narrativeIdentity(String(m.mes||''))])));
}

export async function post(path:string, signal:AbortSignal, body?:unknown,rawTools=false) {
  const response = await fetch('/api/' + path, {
    method:'POST', signal, redirect:'error', credentials:'same-origin', cache:'no-store',
    headers:ctx().getRequestHeaders({omitContentType:body === undefined}),
    body:body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let parsed: Record<string, unknown> | undefined;
    try {
      const raw = await response.text();
      if (raw) {
        const v = JSON.parse(raw);
        if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>;
      }
    } catch { /* non-JSON error body */ }
    const code = typeof parsed?.error === 'string' && parsed.error.trim() ? parsed.error.trim() : undefined;
    const serverMessage = typeof parsed?.message === 'string' && parsed.message.trim() ? parsed.message.trim() : undefined;
    const isCounts = (v: unknown): v is AtlasCountSummary => !!v && typeof v === 'object' && !Array.isArray(v);
    const err = new Error('HTTP ' + response.status + (serverMessage ? ' · ' + serverMessage : '')) as HttpError;
    err.status = response.status;
    if (code) err.code = code;
    if (serverMessage) err.serverMessage = serverMessage;
    if (isCounts(parsed?.current)) err.current = parsed.current;
    if (isCounts(parsed?.incoming)) err.incoming = parsed.incoming;
    if (parsed) err.data = parsed;
    throw err;
  }
  // Explicit workshop tools belong to this request, not to the host's
  // non-streaming story formatter installed on Response.json().
  const data = rawTools ? JSON.parse(await response.text()) : await response.json();
  if (!data || data.error) throw Error('提供方拒绝请求');
  return data;
}

async function recall(host:StHost, engine:CanonEngine, input:LiveInput, mode:Run['mode']) {
  if (!matches(host)||input.signal.aborted)return '';
  restoreRecall(checkpointScope(host),host);
  const available=enabled&&host.getCampaign()?.workshopPanel?.autoRecall!==false;
  if(!input.query.trim()||(mode==='live'&&!available)){
    center?.current?.add('skip','skipped',available?'没有剧情输入':'当前聊天或本局已关闭自动检索');
    return '';
  }
  if (mode==='probe' && (inflight || engine.isBusy())) return '';
  inflight?.abort();
  if(mode==='live')activePlan=undefined;
  const ac = inflight = new AbortController();
  const cancel = () => ac.abort();
  const timer = setTimeout(cancel,QUESTION_MS);
  const epoch=generation,limit=maxCalls,scope=checkpointScope(host);
  input.signal.addEventListener('abort', cancel, {once:true});
  const c = host.getCampaign()!;
  const record=mode==='probe'?manual(host,'probe'):center?.current?.entry.id===input.operationId?center.current:undefined;
  let pending:ReturnType<Recording['begin']>|undefined;
  const run:CheckpointRun = latest = {mode, phase:'筛选本局记忆', lanes:[], elapsed:0, overlap:0, note:'', revision:c.revision, operationId:input.operationId};
  try {
    paint?.();
    const snapshot = fingerprint();
    const valid = () => !ac.signal.aborted && epoch===generation && scope===checkpointScope(host) && matches(host) && host.getCampaign()===c &&
      c.revision===run.revision && fingerprint()===snapshot && (mode==='live'||engine.current?.index===input.index);
    run.phase='核对数据库';
    pending=record?.begin('terms');
    const terms=termsFor(input.index,input.query);
    pending?.('ok',terms.length+' 个检索词 · 已排除单独的人名和常见虚词');
    const vecSettings = readVectorSettings();
    const dbDone = record?.begin('db_read');
    const vecDone = vecSettings.enabled ? record?.begin('vector_recall') : undefined;
    pending = dbDone;
    let problem='';
    const dbTask = lookup(host,terms,ac.signal)
      .then(res=>{
        dbDone?.('ok',dbStatus+' · 命中 '+res.hits.size+' 条');
        return res;
      })
      .catch(e=>{
        problem=dbError(e);
        dbDone?.('fallback',problem+'，已切换到本地检索，本轮不精简');
        return undefined;
      });
    const vecTask = vecSettings.enabled
      ? runCollabSemanticLookup({
          engine,
          index: input.index,
          query: input.query,
          player: input.player,
          excludeOccurrenceIds: input.excludeOccurrenceIds,
          excludePulseIds: input.excludePulseIds,
          settings: vecSettings,
          apiKey: readEmbedApiKey(),
          signal: ac.signal,
        }).then(res=>{
          const vt = res.telemetry;
          const detail = vt.detail ? `${vt.summary} · ${vt.detail}` : vt.summary;
          vecDone?.(vt.state, detail);
          return res;
        })
      : Promise.resolve(undefined);
    const [db, semanticResult] = await Promise.all([dbTask, vecTask]);
    pending=undefined;
    if(!valid())throw Error('stale');
    run.database=db?'本轮数据库命中 '+db.hits.size+' 条候选记录':'本轮索引未对齐 · 本地检索，保留原上下文';
    if(semanticResult) run.vectorNote = semanticResult.telemetry.summary;
    if(!db)dbStatus='数据库暂未对齐 · 自动保留原上下文';
    pending=record?.begin('select');
    const spoilers=host.getCampaign()?.uiPreferences?.spoilers===true;
    const lanes = planLanes(input.index,input.query,input.scene,input.player,db,engine.livingWorldRecallInput?.(),semanticResult?.hints);
    record?.showLocally('select',titles(lanes,spoilers));
    pending?.('ok',candidates(lanes));
    const selectedConnection = connection;
    const usingProfile = isProfileConnection(selectedConnection);
    run.viaProfile = usingProfile;
    run.phase = usingProfile ? '核对酒馆连接配置' : '查找协作专用密钥';
    const {chosen,deferred}=shortlist(lanes,limit),needsAI=!!chosen.length;
    record?.add('lane_plan','ok','并发上限 2 · 模型请求 '+chosen.length+' / '+limit+' · '+chosen.map(l=>l.actor?'人物记忆':laneName(l)).join('、')+
      (deferred.length?' · 受预算限制未派发 '+deferred.length+' 项，保留其原始候选':'')+' · 限时 35 秒');
    pending=record?.begin('credential');
    const policy = host.promptPolicy?.();
    let secretId = '';
    let profileId = '';
    let profileLabel = '';
    let profileSvc: { sendRequest: (...args: unknown[]) => Promise<unknown> } | undefined;
    if (usingProfile) {
      profileId = profileIdFromConnection(selectedConnection);
      const svc = ctx()?.ConnectionManagerRequestService;
      const profile = svc && typeof svc.sendRequest === 'function' ? findConnectionProfile(profileId) : undefined;
      if (needsAI && !profile) {
        run.error = '所选酒馆连接配置已不存在或已停用，请在「记忆协作」中重新选择连接。本次未调用协作模型';
        pending?.('fallback', run.error);
        return '';
      }
      if (profile) {
        profileLabel = formatProfileLabel(profile);
        run.profileLabel = profileLabel;
        profileSvc = svc;
      }
      pending?.(needsAI ? 'ok' : 'skipped', needsAI ? '酒馆连接已就绪 · ' + profileLabel : '没有符合条件的候选');
    } else {
      const store = needsAI?await abortable(ac.signal,()=>post('secrets/read',ac.signal)):{};
      const targetLabel = flashCredentialLabel(ctx().extensionSettings);
      const keys = store.api_key_deepseek?.filter((row:{id?:string;label?:string}) => selectedConnection?row.id===selectedConnection:row.label===targetLabel);
      if (needsAI && (keys?.length!==1 || !keys[0].id)) {
        run.error = '请在记忆协作中选择可用的 DeepSeek 连接。本次未调用协作模型';
        pending?.('fallback',run.error);
        return '';
      }
      secretId = keys?.[0]?.id || '';
      pending?.(needsAI?'ok':'skipped',needsAI?'专用连接已找到':'没有符合条件的候选');
    }
    pending=undefined;
    if (!valid()) throw Error('stale');
    run.phase = '正在并行检索';
    paint?.();
    let activeLane: Lane | undefined;
    const sendProfile = async (body: Parameters<Parameters<typeof parallel>[5]>[0], signal: AbortSignal) => {
      const lane = activeLane;
      activeLane = undefined;
      const msgs = lane
        ? recallMessages(lane, input.query, !!db && !lane.actor, policy)
        : body.messages;
      observePrompt('recall', msgs);
      if (!profileSvc) throw Error('连接失败');
      let data: unknown;
      try {
        data = await profileSvc.sendRequest(
          profileId,
          msgs,
          1024,
          { stream: false, signal, extractData: false, includePreset: false },
          { temperature: 0 },
        );
      } catch (err) {
        throw unwrapProfileSendError(err);
      }
      if (!data) throw Error('提供方拒绝请求');
      if (typeof data === 'string') {
        return { content: data, usd: undefined, estimated: false, model: profileLabel };
      }
      if (typeof data !== 'object') throw Error('提供方拒绝请求');
      if ('error' in data && (data as { error?: unknown }).error) {
        const errVal = (data as { error?: unknown }).error;
        const errText = typeof errVal === 'string'
          ? errVal
          : typeof (errVal as { message?: unknown })?.message === 'string'
            ? `${(errVal as { code?: unknown })?.code ?? ''} ${(errVal as { message: string }).message}`.trim()
            : JSON.stringify(errVal);
        const unwrapped = unwrapProfileSendError(new Error(errText));
        if (/^HTTP \d+$/.test(unwrapped.message)) throw unwrapped;
        throw Error('提供方拒绝请求');
      }
      const quote = costOf(data).usd;
      const usd = typeof quote === 'number' && Number.isFinite(quote) && quote >= 0 ? quote : undefined;
      return {
        ...(data as Record<string, unknown>),
        usd,
        estimated: false,
        model: profileLabel,
      };
    };
    const sendDeepSeek = async (body: Parameters<Parameters<typeof parallel>[5]>[0], signal: AbortSignal) => {
      observePrompt('recall', body.messages);
      const started = new Date();
      const data = await post('backends/chat-completions/generate', signal, body);
      const quote = costOf(data).usd;
      const usd = quote ?? deepseekCost(data.model || body.model, data.usage, started) ?? undefined;
      return { ...data, usd, estimated: quote == null && usd != null };
    };
    await parallel(run, lanes, input.query, secretId, ac.signal,
      usingProfile ? sendProfile : sendDeepSeek,
      lane => {
        activeLane = lane;
        const key=laneKey(lane);
        const done=record?.begin(key);
        const used=lane.rows.length?record?.request(key, usingProfile ? profileLabel : 'deepseek-flash'):undefined;
        return r=>{
          used?.({model:r.model,input:r.input,output:r.output,error:r.error,usd:r.usd,cached:r.cached,estimated:r.estimated});
          record?.showLocally(key,titles([{...lane,rows:r.selected}],spoilers),done);
          done?.(r.error?'fallback':'ok',r.error||('排队 '+r.wait+' ms · 选中 '+r.selected.length+' / '+r.candidates+
            ' 条 · 补查请求 '+(r.requested?.length||0)+' 条 · '+(r.selected.map(v=>'账本 '+v.seq+'（'+v.cue.split(' ')[0]+'）').join('、')||'未选中')));
        };
      },{limit,valid,policy,notify:()=>paint?.(),followStart:()=>{const finish=record?.begin('db_parents');
        return (ok,msg)=>finish?.(ok?'ok':'fallback',msg);},
        lookup:db?{index:input.index,indexed:db.indexed,read:async(ids,signal)=>{
          if(!valid())throw Error('stale');
          await lookup(host,[],signal,ids);
        }}:undefined});
    record?.add('recall',run.error||run.lanes.some(l=>l.error||l.skipped)?'fallback':'ok','专项请求 '+run.calls+' / '+run.cap+
      ' · 协作用时 '+run.elapsed+' ms · 彼此重叠 '+run.overlap+' ms · 补查证据 '+(run.parents?.length||0)+' 条');
    if (!valid()) throw Error('stale');
    if(mode==='live'&&db&&!run.error&&!run.lanes.some(l=>l.error||l.skipped)){
      const keep=new Set(run.lanes.flatMap(l=>l.selected.map(r=>r.id)));
      for(const e of run.parents||[])keep.add(e.id);
      for(const lane of deferred)for(const r of lane.rows)keep.add(r.id);
      const newest=[...input.index.state.occurrences.values()].sort((a,b)=>b.seq-a.seq).slice(0,10);
      for(const e of newest)keep.add(e.occurrenceId);
      run.savings=new Map();
      record?.add('protect','ok','保留近期、明确提及、重要约定、知情限制及候选事件。优先保留 '+keep.size+' 项，继续核对因果和时限。');
      activePlan={operation:input.operationId,plan:{indexed:db.indexed,keep,excerpts:run.excerpts,report:sample=>{
        run.savings?.set(sample.review?'审核':'正文',sample);
        record?.add(sample.review?'review_reduce':'reduce','ok',sample.before+' → '+sample.after+' 字符 · 节省 '+(sample.before-sample.after)+' 字符 · 精简 '+sample.folded+'/'+sample.total+' 组，其中 '+sample.linked+' 条与补充检索共用原文 · 重复规则减少 '+sample.dedup+' 字符');
        paint?.();
      }}};
    }else if(mode==='live')record?.add('reduce','skipped','检索不完整，保留原上下文');
    return mode==='live' ? run.note : '';
  } catch(e) {
    run.note = '';
    run.error = ac.signal.aborted ? '取消或超过 35 秒' : e instanceof Error && e.message==='stale' ?
      '对话已变化，结果作废' : run.phase+'失败'+(e instanceof Error && /^HTTP \d+\b/.test(e.message)?' · '+e.message:'');
    if(pending)pending('fallback',run.error);else record?.add('recall','fallback',run.error);
    return '';
  } finally {
    if(mode==='probe')record?.finish({outcome:run.error||run.lanes.some(l=>l.error)?'failed':'committed',
      reason:run.error||run.lanes.find(l=>l.error)?.error,where:run.error?'recall':run.lanes.some(l=>l.error)?'recall':undefined,revision:run.revision,notes:[]});
    clearTimeout(timer);
    input.signal.removeEventListener('abort',cancel);
    if (inflight===ac) inflight=undefined;
    paint?.();
  }
}

export function isCollabRecallActive(host:StHost):boolean {
  const scope=checkpointScope(host);
  if(!scope)return false;
  restoreRecall(scope,host);
  return enabled&&host.getCampaign()?.workshopPanel?.autoRecall!==false;
}
export function runCollabRecall(host:StHost,engine:CanonEngine,input:LiveInput):Promise<string> {
  return recall(host,engine,input,'live');
}

export function installCheckpoint(host:StHost,engine:CanonEngine) {
  if (!memoryBinding()) return;
  boundHost=host;
  if(serverVerify)attachVerify(host);
  host.observeSave=attempt=>{
    const rec=center?.current;
    if(!rec||rec.entry.ended||!matches(host)||['local','probe'].includes(rec.entry.op))return;
    return rec.begin('verify_save',attempt);
  };
  host.monitor=start=>{
    const rec=monitorCenter(host)?.begin(start);
    if(!rec)return;
    const epoch=generation;
    return {begin:rec.begin.bind(rec),finish:event=>{
      if(event.outcome!=='committed'||!matches(host)||epoch!==generation){rec.finish(event);return;}
      const done=rec.begin('db_sync');
      syncing=start.id;
      clearTimeout(syncTimer);
      void lookup(host,[]).then(()=>done('ok',dbStatus)).catch(e=>{
        if(epoch===generation)dbStatus='数据库暂未对齐 · 自动保留原上下文';
        done('fallback',dbError(e)+'，聊天已保存。下次检索将重新核对。');
      }).finally(()=>{
        if(syncing===start.id)syncing=undefined;
        rec.finish(event);
        paint?.();
      });
    }};
  };
  gen.observeCall=(key,model)=>{
    const rec=center?.current;
    if(!rec||rec.entry.ended||!matches(host))return;
    return rec.request(key==='draft'&&rec.entry.steps.some(s=>s.key==='repair'&&s.state==='pending')?'repair':key,model);
  };
  gen.observeRetry=(task,backup,detail)=>{
    if(center?.current&&!center.current.entry.ended&&matches(host))
      center.current.add(backup?'backup':'empty_retry',backup?'fallback':'retry',task+' · '+detail);
  };
  host.recallForTurn = input => runCollabRecall(host,engine,input);
  host.historyPlan=op=>enabled && matches(host) && activePlan?.operation===op?activePlan.plan:undefined;
  engine.onChange(()=>scheduleSync(host,engine));
  gen.checkRecall = messages => {
    if(!matches(host))return;
    const rec=center?.current;
    const sameOp=!latest?.operationId||!rec?.entry.id||latest.operationId===rec.entry.id;
    if (latest?.mode==='live' && latest.note && sameOp && rec?.entry.steps.some(s=>s.key==='recall')) {
      const found=hasPromptEvidence(messages,latest.note);
      latest.delivered=found;
      rec.add('delivery',found?'ok':'fallback',found?'已核对正文请求中的完整补充记忆':'正文请求中的补充记忆缺失或发生改动，请检查上下文长度及预设。');
      paint?.();
    } else rec?.add('delivery','skipped','本轮没有需要核对的补充记忆。');
  };
}

export function recallLabel() {
  if (!enabled) return '记忆协作 · 已关';
  if (inflight) return '记忆协作 · 检索中';
  if (latest?.error || latest?.lanes.some(l=>l.error)) return '记忆协作 · 请检查';
  return '记忆协作';
}

const seconds=(ms:number)=>(ms/1000).toFixed(2)+' 秒';
function makeOption(
  text: string,
  value: string,
  opts?: { disabled?: boolean; selected?: boolean; missing?: boolean },
): HTMLOptionElement {
  const opt = document.createElement('option');
  opt.textContent = text;
  opt.value = value;
  if (opts?.disabled) {
    opt.disabled = true;
    opt.setAttribute('disabled', '');
  }
  if (opts?.selected) {
    opt.selected = true;
    opt.setAttribute('selected', '');
  }
  if (opts?.missing) {
    opt.dataset.missing = 'true';
    opt.setAttribute('data-missing', 'true');
  }
  return opt;
}
export function showRecall(host:StHost,engine:CanonEngine) {
  if (!matches(host) || popup?.open) return;
  const scope=checkpointScope(host);
  restoreRecall(scope,host);
  const box=popup=document.createElement('dialog');
  box.id='ce-recall';
  box.setAttribute('aria-label','2.0 记忆协作');
  box.innerHTML=`<header><strong>${symbol('recall')}记忆协作</strong><button type="button" data-rc="close" aria-label="关闭" title="关闭">${symbol('close')}</button></header>
    <div class="ce-recall-content">
      <div class="ce-recall-state" role="status"></div>
      <div class="ce-recall-card">
        <h3>自动检索</h3><small data-prefs role="status" hidden></small>
        <label><input type="checkbox">发言、右滑和重新生成时检索记忆</label>
        <label>每轮专项调用上限
          <select aria-label="每轮专项调用上限">
            <option value="2">2 次 · 默认</option><option value="4">4 次 · 可能增加费用</option>
          </select>
        </label>
        <label>协作模型连接
          <select data-connection aria-label="协作模型连接">
            <optgroup label="酒馆连接配置（支持任意模型）" data-group="profiles"></optgroup>
            <optgroup label="DeepSeek 专用密钥（兼容原有 Flash）" data-group="deepseek"></optgroup>
          </select>
        </label>
        <small>每个已启用的单人聊天单独查库。新接入的聊天默认关闭付费协作，开启后才会自动发送候选记忆。连接只记录本账户的连接编号或密钥编号。</small>
        <div data-connection-hint style="font-size:13px;color:var(--ce-muted);margin-top:8px"></div>
        <details><summary>检索范围与费用</summary>
          按需发送世界线、人物经历、关系、场景、约定和物品片段。人物只查有知情依据的往事。最多从 3 件事补查 6 条直接前因，补查到此为止，不再请求模型。
          按所选连接实际用量计费，正文与审核另计。自动检索开关、调用上限与连接选择按当前账户、当前聊天保存，已接通同步的设备可以沿用。
        </details>
      </div>
      <div class="ce-recall-card ce-recall-vector-card">
        <h3>语义向量召回</h3>
        <small data-rc-vector-status role="status"></small>
        <div class="ce-recall-actions">
          <button type="button" data-rc="vector-config">配置语义向量召回 ›</button>
        </div>
      </div>
      <div class="ce-recall-card">
        <h3>试查本局记忆</h3>
        <input type="text" aria-label="试跑问题" maxlength="480" placeholder="输入人物和想查的往事">
        <div class="ce-recall-actions">
          <button type="button" class="ce-lookup" data-rc="local">仅查数据库</button>
          <button type="button" data-rc="probe">试跑专项召回</button>
          <button type="button" class="ce-stop" data-rc="stop" hidden>停止试跑</button>
        </div>
        <small>查库只检索已绑定到当前聊天的事件与历史包（不含世界解析中心里尚未同步的草稿），不调用模型。专项召回会按量计费，两者都不会发送剧情。</small>
        <div data-preview aria-live="polite"></div>
      </div>
      <h3>最近一次检索</h3><section aria-live="polite"></section>
    </div>`;
  const close=box.querySelector<HTMLButtonElement>('[data-rc="close"]')!;
  const local=box.querySelector<HTMLButtonElement>('[data-rc="local"]')!;
  const probe=box.querySelector<HTMLButtonElement>('[data-rc="probe"]')!;
  const stopProbe=box.querySelector<HTMLButtonElement>('[data-rc="stop"]')!;
  const vecConfig=box.querySelector<HTMLButtonElement>('[data-rc="vector-config"]')!;
  const limit=box.querySelector<HTMLSelectElement>('select[aria-label="每轮专项调用上限"]')!;
  function persist(){
    if(scope!==checkpointScope(host)||recallScope!==scope)return;
    const warning=box.querySelector<HTMLElement>('[data-prefs]')!;
    warning.hidden=!!recallPrefs?.write({enabled,maxCalls,connection});
    warning.textContent=warning.hidden?'':'设置仅本次生效，浏览器未能保存。';
  }
  const select=box.querySelector<HTMLSelectElement>('[data-connection]')!;
  const profilesGroup=select.querySelector<HTMLOptGroupElement>('optgroup[data-group="profiles"]')!;
  const deepseekGroup=select.querySelector<HTMLOptGroupElement>('optgroup[data-group="deepseek"]')!;
  const connectionHint=box.querySelector<HTMLElement>('[data-connection-hint]')!;
  const defaultDsLabel=flashCredentialLabel(ctx().extensionSettings);
  const profiles=listConnectionProfiles();
  profilesGroup.replaceChildren();
  if(profiles.length){
    for(const p of profiles){
      const display=p.name?(p.model?`${p.name} · ${p.model}`:p.name):(p.model||p.id);
      profilesGroup.append(makeOption(display,'profile:'+p.id));
    }
  }else{
    profilesGroup.append(makeOption('尚未配置酒馆连接（可在连接管理中添加）','__no_profile__',{disabled:true}));
  }
  if(isProfileConnection(connection)&&!profiles.some(p=>p.id===profileIdFromConnection(connection))){
    profilesGroup.append(makeOption('原酒馆连接已删除或不可用，请重新选择',connection,{disabled:true,selected:true,missing:true}));
  }
  deepseekGroup.replaceChildren(makeOption(`沿用原 DeepSeek Flash 密钥（${defaultDsLabel}）`,'',{selected:!connection}));
  if(connection&&!isProfileConnection(connection)){
    deepseekGroup.append(makeOption('已选择的连接 · 正在核对',connection,{selected:true}));
  }
  select.value=connection;
  const updateConnectionHint=()=>{
    if(isProfileConnection(connection)){
      const pid=profileIdFromConnection(connection);
      const found=findConnectionProfile(pid)??profiles.find(p=>p.id===pid);
      if(found){
        const name=found.name||found.model||found.id;
        connectionHint.textContent=`当前使用酒馆连接「${name}」 · 同时最多 2 路 · 限时 35 秒（按所选连接实际计费，不套用 DeepSeek 单价）`;
        connectionHint.style.color='var(--ce-muted)';
        connectionHint.dataset.state='profile';
      }else{
        connectionHint.textContent='原酒馆连接已不存在，请重新选择连接配置或 DeepSeek 密钥';
        connectionHint.style.color='var(--ce-caution)';
        connectionHint.dataset.state='missing';
      }
      return;
    }
    connectionHint.textContent='当前使用 DeepSeek Flash 直连密钥 · 同时最多 2 路 · 限时 35 秒';
    connectionHint.style.color='var(--ce-muted)';
    connectionHint.dataset.state='deepseek';
  };
  updateConnectionHint();
  select.onchange=()=>{
    if(select.value==='__no_profile__'){select.value=connection;return;}
    connection=select.value;
    for(const old of select.querySelectorAll('option[data-missing]')){
      if((old as HTMLOptionElement).value!==connection)old.remove();
    }
    persist();
    updateConnectionHint();
  };
  void post('secrets/read',AbortSignal.timeout(4500)).then(data=>{
    if(!box.open||scope!==checkpointScope(host))return;
    const dsRows=Array.isArray(data.api_key_deepseek)?data.api_key_deepseek:[];
    deepseekGroup.replaceChildren(makeOption(`沿用原 DeepSeek Flash 密钥（${defaultDsLabel}）`,'',{selected:!connection}));
    for(const [i,row] of dsRows.entries()){
      if(typeof row?.id==='string'&&row.id){
        deepseekGroup.append(makeOption(String(row.label||'DeepSeek '+(i+1)).replace(/sk-[\w-]{8,}/gi,'…'),row.id));
      }
    }
    if(connection&&!isProfileConnection(connection)){
      const hasSecret=[...deepseekGroup.querySelectorAll<HTMLOptionElement>('option')].some(o=>o.value===connection);
      if(!hasSecret)deepseekGroup.append(makeOption('原连接不可用，请重新选择',connection,{disabled:true,selected:true,missing:true}));
    }
    select.value=connection;
    updateConnectionHint();
  }).catch(()=>{select.title='无法读取连接列表，保留原选择';});
  limit.value=String(maxCalls);
  limit.onchange=()=>{if(!inflight){maxCalls=limit.value==='4'?4:2;persist();preview.textContent='';paint?.();}};
  stopProbe.onclick=()=>{if(latest?.mode==='probe')inflight?.abort();};
  vecConfig.onclick=()=>{box.close();openVectorRecallCallback?.();};
  const toggle=box.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const query=box.querySelector<HTMLInputElement>('input[type="text"]')!;
  const results=box.querySelector('section')!;
  toggle.checked=enabled;
  close.onclick=()=>box.close();
  toggle.onchange=()=>{enabled=toggle.checked;persist();paint?.();};
  const preview=box.querySelector('[data-preview]')!;
  let querying=false;
  const controls=()=>{
    local.disabled=probe.disabled=querying||!query.value.trim()||!!inflight||engine.isBusy()||!engine.current;
    select.disabled=limit.disabled=query.disabled=querying||!!inflight;
    stopProbe.style.display=inflight&&latest?.mode==='probe'?'flex':'none';
    stopProbe.hidden=stopProbe.style.display==='none';
  };
  query.oninput=()=>{preview.textContent='';controls();};
  local.onclick=async()=>{
    if (!engine.current || !matches(host) || engine.isBusy() || inflight || querying || !query.value.trim())return;
    const index=engine.current.index, text=query.value;
    const rec=manual(host,'local');
    const revision=host.getCampaign()!.revision;
    let error:string|undefined;
    let pending=rec?.begin('terms');
    querying=true;
    controls();
    preview.textContent='正在核对数据库…';
    try{
      const terms=termsFor(index,text);
      pending?.('ok',terms.length+' 个检索词');
      pending=rec?.begin('db_read');
      const db=await lookup(host,terms);
      pending?.('ok',dbStatus+' · 命中 '+db.hits.size+' 条');
      if(popup!==box||query.value!==text||engine.current?.index!==index||!matches(host)){error='查询条件已变化';return;}
      pending=rec?.begin('select');
      const spoilers=host.getCampaign()?.uiPreferences?.spoilers===true;
      const lanes=planLanes(index,text,[],index.playerId||undefined,db,engine.livingWorldRecallInput?.());
      rec?.showLocally('select',titles(lanes,spoilers));
      pending?.('ok',candidates(lanes));
      rec?.add('skip','skipped','仅查数据库，没有发出模型请求或剧情消息。');
      const {chosen,deferred}=shortlist(lanes,maxCalls);
      const rows=formatProbePreviewRows(chosen,spoilers);
      preview.setAttribute('style','margin-top:10px;white-space:pre-line;overflow-wrap:anywhere;color:var(--ce-ink)');
      preview.textContent=['本地筛选 · '+rows.length+' 条候选 · 未调用模型',
        '预计派发 '+chosen.length+' / '+maxCalls+' · '+chosen.map(laneName).join('、'),
        ...(deferred.length?['受预算限制未派发 · '+deferred.map(laneName).join('、')]:[]),...rows.slice(0,8)].join('\n');
    }catch(e){
      error=dbError(e);
      pending?.('failed',error);
      preview.textContent='数据库未对齐，本次未使用检索结果。';
      dbStatus='数据库暂未对齐 · 自动保留原上下文';
    }finally{
      rec?.finish({outcome:error?'failed':'committed',where:error?'db_read':undefined,reason:error,revision,notes:[]});
      querying=false;controls();paint?.();
    }
  };
  query.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter')e.preventDefault();};
  probe.onclick=()=>{
    if (!engine.current || !matches(host) || engine.isBusy() || inflight || !query.value.trim()) return;
    void recall(host,engine,{index:engine.current.index,query:query.value,scene:[],player:engine.current.index.playerId||undefined,
      signal:new AbortController().signal,operationId:'probe'},'probe');
  };
  paint=()=>{
    const button=document.querySelector('#canon-engine-status [data-act="recall"] span');
    if (button) button.textContent=recallLabel();
    controls();
    const blocked=host.getCampaign()?.workshopPanel?.autoRecall===false;
    toggle.disabled=!!inflight||blocked;
    if(blocked)toggle.checked=false;
    results.replaceChildren();
    const line=(text:string,style='')=>{
      const p=document.createElement('div');p.style.cssText='overflow-wrap:anywhere;margin:4px 0;'+style;
      p.textContent=text;results.append(p);
    };
    const run=latest;
    const status=box.querySelector<HTMLElement>('.ce-recall-state')!;
    status.textContent=renderDbStatus();
    status.dataset.aligned=syncedRevision===host.getCampaign()?.revision?'yes':'no';
    const vecStatus=box.querySelector<HTMLElement>('[data-rc-vector-status]');
    if(vecStatus){
      const vs=readVectorSettings();
      const lastVec=getLastVectorTelemetry();
      vecStatus.textContent=!vs.enabled
        ?'未开启（默认关闭 · 可与记忆协作并行 RRF 融合）'
        :lastVec
          ?`已开启 · ${vs.model||'未选模型'} · ${lastVec.summary}`
          :`已开启 · ${vs.model||'未选模型'} · 并行 RRF 融合就绪`;
    }
    if(blocked)line('本局已在 AI 工作台关闭自动检索。可在工作台的「设置」中重新允许。');
    if (!run) {line(!engine.current?'等待本局记忆加载':engine.isBusy()?'请等当前回合结束':'本页还没有模型检索记录');return;}
    line((run.mode==='probe'?'试跑':'剧情回合')+' · '+(run.error||run.phase),'color:var(--ce-accent);font-weight:bold');
    if(run.database)line(run.database);
    if(run.vectorNote)line(run.vectorNote);
    for(const [role,m] of run.savings||[]){
      line(role+'基础记忆包 '+m.before+' → '+m.after+' 字符 · 节省 '+(m.before-m.after)+' 字符 · 精简 '+m.folded+'/'+m.total+' 组'+(m.linked?' · '+m.linked+' 条与补充检索共用原文':'')+(m.dedup?' · 规则去重 '+m.dedup+' 字符':''));
    }
    if(run.cap)line('已发 '+run.calls+' / '+run.cap+' 次 · 检索 '+seconds(run.elapsed)+' · 并行重叠 '+seconds(run.overlap));
    if(run.deferred?.length)line('预算内未派发 · '+run.deferred.join('、'),'color:var(--ce-caution)');
    if(run.follow)line(run.follow,'color:var(--ce-good)');
    for(const parent of run.parents||[])line('↳ '+parent.title);
    for(const l of run.lanes) {
      const label=laneName(l);
      if(l.skipped||!l.ended&&inflight){line(label+' · '+(l.skipped||'正在检索'));continue;}
      if(!l.candidates){line((l.role==='world'?'本局事件':'人物记忆')+' · 无足够相关的记录，未调用');continue;}
      line(label+' · '+(l.error||('选中 '+l.selected.length+' / '+l.candidates)),'margin-top:10px;border-top:1px solid var(--ce-line);padding-top:10px;font-weight:bold');
      const modelDisplay=l.model||(run.viaProfile?run.profileLabel:'deepseek-flash');
      const tokenDisplay=l.input==null&&l.output==null
        ?'用量未返回'
        :'输入 '+(l.input??'—')+' · 输出 '+(l.output??'—')+' Token';
      const costDisplay=l.usd==null||!Number.isFinite(l.usd)
        ?(run.viaProfile?'费用未知（按所选连接计费）':'费用未返回')
        :(l.estimated?'估算 ':'')+'$'+l.usd.toFixed(6);
      line([modelDisplay,seconds(l.ended-l.started),tokenDisplay,costDisplay].filter(Boolean).join(' · '),'font-size:12px;color:var(--ce-muted)');
      const spoilers=host.getCampaign()?.uiPreferences?.spoilers===true;
      for (const r of l.selected) line('• '+maskRecallTitle(r,spoilers)+'  ·  '+r.cue);
    }
    if (run.mode==='live' && !inflight) line(run.delivered?'已在正文请求中核对到补充记忆':run.note?'尚未确认正文请求包含补充记忆':'本轮没有额外追加记忆','color:var(--ce-good)');
  };
  unsubVectorTelemetry?.();
  unsubVectorTelemetry=subscribeVectorTelemetry(()=>paint?.());
  box.onclose=()=>{unsubVectorTelemetry?.();unsubVectorTelemetry=undefined;box.remove();if(popup===box){if(latest?.mode==='probe')inflight?.abort();popup=undefined;paint=undefined;}};
  document.body.append(box);
  paint();
  box.showModal();
}
