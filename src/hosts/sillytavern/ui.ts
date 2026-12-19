import {modelId,panelStore} from './panel-preferences';
import {reviewChannel,reviewModels} from './alignment-channel';
import {reviewBooks} from './alignment-books';
import { openPrompts, activePrompts } from './prompt-ui';
import { savePage, scopeKeys } from './prompt-book';
import { loadMountedLoreEntries, openLoreManager } from './lore-manager';
import { openCheckup } from './checkup-ui';
import {mountOverview} from './overview';
import {readAssetReference} from './asset-reference';
import { openPlayerIdentity } from './player-identity-ui';
import { openOriginalOrder } from './original-order-ui';
import {openCardBridge} from './card-ui';
import {createGuide,chatSize,guideKey} from './guide';
import {mappedClock,mappingKey,readCard,guardCardText} from './card-map';
// Small persistent UI: status pill near the composer, settings drawer, binding wizard,
// on-demand inspector (spoilers behind a toggle), per-variant banners and conflict markers.
import { VOICE_KINDS, playerVoice, labelForError, formatUsd, interpretationsFor, baseKey, parseTickLabel, parseDateLabel, parseOriginLabel, formatTick, parseLeapTime, DEFAULT_NARRATIVE_PACING, NARRATIVE_PACINGS, normalizePacing, DEFAULT_LIVING_WORLD_MODE, LIVING_WORLD_MODES, normalizeLivingWorldMode, t, setLang, getLang, COPILOT_GUIDE_EN, COPILOT_GUIDE_ZH, GraphPanel, packGraph, currentGraph, createInspector, validatePackText, buildWorldbookBaseline, detectMultiWorldCardHint, sanitizeWorldbookBaseline, type CanonEngine, type EngineSettings, type LivingWorldMode, type LoadedPack, type NarrativePacing, type NextDockResult, type WorldbookBaseline, timelineData } from '../../core';
import type { StHost } from './st';
import { diagnosticReport } from '../../core';
import { ctx, NS, gen } from './st';
import { HoraeAdapter } from './horae';
import type { StSettings } from './settings';
import type { WriterLock } from '../browser/lock';
import { primeNotifications, systemNotificationsAvailable } from './notify';
import { listLibrary, saveToLibrary, loadFromLibrary, removeFromLibrary, type LibraryEntry } from './library';

import { memoryBinding, recallLabel, showRecall, monitorCenter, setVectorRecallOpener } from './checkpoint';
import { openVectorRecallDialog } from './vector-recall-ui';
import { getVectorPreset, normalizeVectorSettings } from './vector-config';
import { getLastVectorTelemetry, subscribeVectorTelemetry } from './vector-recall';
import { openTaskPresetDialog, taskPresetSummary } from './task-preset-ui';
import { normalizeTaskPrePrompt, type TaskPrePromptSettings } from './task-preset';
import {symbol} from './symbol';
import {openWorkshop} from './workshop';
import {openAtlas} from './atlas-ui';
import type {Draft} from './world-draft';
import {openWorldStudio} from './world-studio';
import {applyLocal} from './workshop-session';
import {clearFieldErrors,ensureFeedbackStyle,renderErrorCard,setFieldError} from './ui-feedback';
import {activeWorldProfileId,baseCardKey,cardKey} from './atlas-source';
import {readCardPeriodState,syncWorldProfilesWithFocus,updateCardPeriodState} from './atlas-aliases';
import {openSync} from './atlas-sync';
import {account} from './world-files';
import {
  DEFAULT_WORLD_PROFILE_ID,
  createProfileInRegistry,
  deriveProfileCardKey,
  formatProfileLabel,
  getCardProfileRegistry,
  listCardProfiles,
  registerMissingProfileInRegistry,
  removeProfileFromRegistry,
  renameProfileInRegistry,
  resolveActiveProfileId,
  saveCardProfileRegistry,
  setLastSelectedProfile,
  type CardWorldProfileRegistry,
} from './world-profiles';
export { t };

/* eslint-disable @typescript-eslint/no-explicit-any */
let E: CanonEngine;
let H: StHost;
/** taskProfileId value for "analysis uses the chat's own connection", chosen explicitly ('' = not chosen yet). */
export const CHAT_PROFILE = '__chat__';
let getSettings: () => StSettings;
let getLock: () => WriterLock | null;
let overview:ReturnType<typeof mountOverview>|undefined;
let guide:ReturnType<typeof createGuide>|undefined;
export function leaveGuide(){
  guide?.cancel();
  document.getElementById('ce-binding')?.remove();
  const wp = document.getElementById('ce-world-profiles') as HTMLDialogElement | null;
  wp?.close?.();
  wp?.remove();
}
export function suggestGuide(){guide?.schedule();}
export function stopSuggestion(){guide?.stop();}
let inspector: ReturnType<typeof createInspector> | null = null;
let graphPanel: GraphPanel | null = null;
let unsubVectorTelemetry: (() => void) | undefined;
let resumeStudio: (()=>void) | undefined;
/** A library pack opened for viewing (历史包库 → 查看): shown in the graph without binding it to a chat. */
let packPreview: { label: string; pack: LoadedPack; origin: { y: number; m: number; d: number } | null; text?: string } | null = null;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const PACING_META: Record<NarrativePacing, { zh: string; en: string; descZh: string; descEn: string }> = {
  slow: {
    zh: '细腻慢镜',
    en: 'Slow beat',
    descZh: '逐拍细写动作与对白，保留日常细节与节奏停顿',
    descEn: 'Detailed beat-by-beat pacing with minimal skipping',
  },
  episodic: {
    zh: '剧集节奏',
    en: 'Episodic',
    descZh: '自然走完无后果日常，聚焦关键互动与剧情转折（推荐）',
    descEn: 'Smooth routine inertia to the next hook or decision (recommended)',
  },
  chapter: {
    zh: '章节推进',
    en: 'Chapter',
    descZh: '紧凑衔接多幕与短蒙太奇，更快推进阶段目标',
    descEn: 'Compact montage across uneventful spans toward key beats',
  },
};

function formatDockDelta(deltaMin: number): string {
  const m = Math.max(1, Math.round(deltaMin));
  const days = Math.floor(m / 1440);
  const rem = m % 1440;
  const hours = Math.floor(rem / 60);
  const mins = rem % 60;
  if (days >= 1) return hours > 0 ? `+${days}d ${hours}h` : `+${days}d`;
  if (hours >= 1) return mins > 0 ? `+${hours}h ${mins}m` : `+${hours}h`;
  return `+${mins}m`;
}

function currentPacing(): NarrativePacing {
  return normalizePacing(E?.pacing?.() ?? getSettings?.()?.narrativePacing ?? DEFAULT_NARRATIVE_PACING);
}

function topicBlockCount(): number {
  try {
    return E?.integrationView?.(false)?.topicBlocks?.length ?? 0;
  } catch {
    return 0;
  }
}

function openInspectorTab(tabId: string) {
  if (inspector) {
    inspector.toggle(true, tabId);
  } else {
    toggleInspector(true);
  }
  const tabBtn = document.querySelector<HTMLButtonElement>(`#canon-inspector [data-tab="${tabId}"]`);
  if (tabBtn) {
    if (!tabBtn.classList.contains('ci-on')) tabBtn.click();
    return;
  }
  const chooser = document.querySelector<HTMLSelectElement>('#canon-inspector .ci-chooser');
  if (chooser && chooser.value !== tabId) {
    chooser.value = tabId;
    chooser.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

const LIVING_WORLD_META: Record<LivingWorldMode, { zh: string; en: string; descZh: string; descEn: string }> = {
  auto: {
    zh: '自动',
    en: 'Auto',
    descZh: '剧情推进 ≥12 小时、跨日或时间跳跃时自动演化 1 拍风闻与熟人近况（推荐）',
    descEn: 'Auto-evolve 1 offscreen beat on ≥12h spans, day rollover, or time leaps (recommended)',
  },
  manual: {
    zh: '手动',
    en: 'Manual',
    descZh: '平时不消耗后台调用，仅在世界线「风闻」点击「立即演化一拍」时演化',
    descEn: 'Zero background calls; evolves only when clicking "Evolve 1 beat" in Pulse',
  },
  off: {
    zh: '关闭',
    en: 'Off',
    descZh: '完全关闭活世界后台演化、风闻动态与熟人幕后追平（0 额外开销）',
    descEn: 'Disables Living World evolution, rumors, and offscreen catch-up',
  },
};

function currentLivingWorldMode(): LivingWorldMode {
  return normalizeLivingWorldMode(E?.livingWorldMode?.() ?? getSettings?.()?.livingWorldMode ?? DEFAULT_LIVING_WORLD_MODE);
}

function livingWorldOptionsHtml(selected: LivingWorldMode, isEn: boolean): string {
  return LIVING_WORLD_MODES.map((mode) => {
    const meta = LIVING_WORLD_META[mode];
    const label = isEn
      ? `${meta.en}${mode === 'auto' ? ' (recommended)' : ''}`
      : `${meta.zh}${mode === 'auto' ? '（推荐）' : ''}`;
    return `<option value="${mode}" ${selected === mode ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

function livingWorldUnreadCount(): number {
  try {
    return E?.livingWorldUnreadCount?.() ?? 0;
  } catch {
    return 0;
  }
}

function livingWorldModelHint(): string {
  const isEn = getLang() === 'en';
  const pid = getSettings?.()?.taskProfileId || '';
  if (!pid) return isEn ? 'Analysis model · 1 call' : '分析模型 · 1 次调用';
  if (pid === CHAT_PROFILE) return isEn ? 'Chat connection · 1 call' : '当前聊天连接 · 1 次调用';
  try {
    const profiles: { id: string; name: string; model?: string }[] = (ctx() as any).ConnectionManagerRequestService?.getSupportedProfiles?.() || [];
    const hit = profiles.find((p) => p.id === pid);
    if (hit?.name) {
      const shortName = [...hit.name].length > 16 ? [...hit.name].slice(0, 15).join('') + '…' : hit.name;
      return isEn ? `${shortName} · 1 call` : `${shortName} · 1 次调用`;
    }
  } catch { /* fallback to default hint */ }
  return isEn ? 'Analysis model · 1 call' : '分析模型 · 1 次调用';
}

function pacingOptionsHtml(selected: NarrativePacing, isEn: boolean): string {
  return NARRATIVE_PACINGS.map((tier) => {
    const meta = PACING_META[tier];
    const label = isEn
      ? `${meta.en}${tier === 'episodic' ? ' (recommended)' : ''}`
      : `${meta.zh}${tier === 'episodic' ? '（推荐）' : ''}`;
    return `<option value="${tier}" ${selected === tier ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

let confirmSeq = 0;
export function confirmDialog(message: string, title = '请确认'): Promise<boolean> {
  const fallback = () => Promise.resolve(typeof globalThis.confirm === 'function' ? globalThis.confirm(message) : false);
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) return fallback();
  const dialog = document.createElement('dialog') as HTMLDialogElement;
  if (typeof dialog.showModal !== 'function') return fallback();
  const headingId = `ce-confirm-title-${++confirmSeq}`;
  dialog.className = 'ce-confirm-dialog';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', headingId);
  const heading = document.createElement('h3');
  heading.id = headingId;
  heading.textContent = title;
  const header = document.createElement('header');
  header.append(heading);
  const body = document.createElement('div');
  body.className = 'ce-confirm-body';
  body.textContent = message;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ce-confirm-cancel';
  cancel.textContent = '取消';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'ce-confirm-ok';
  ok.textContent = '确认';
  const footer = document.createElement('footer');
  footer.append(cancel, ok);
  dialog.append(header, body, footer);
  const active = document.activeElement as { focus?: () => void } | null;
  const prior = active && typeof active.focus === 'function' ? active : null;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      dialog.remove?.();
      prior?.focus?.();
      resolve(value);
    };
    cancel.addEventListener('click', () => finish(false));
    ok.addEventListener('click', () => finish(true));
    dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); finish(false); });
    dialog.addEventListener('close', () => finish(false));
    document.body.append(dialog);
    try {
      dialog.showModal();
    } catch {
      settled = true;
      dialog.remove?.();
      resolve(typeof globalThis.confirm === 'function' ? globalThis.confirm(message) : false);
      return;
    }
    cancel.focus?.();
  });
}

export function mountUi(engine: CanonEngine, host: StHost, settings: typeof getSettings, lock: typeof getLock) {
  E = engine; H = host; getSettings = settings; getLock = lock;
  ensureFeedbackStyle();
  host.promptPolicy=()=>activePrompts(host,settings());
  host.cardDate=floor=>{const c=ctx();return mappedClock(c,settings().cardBridges?.[mappingKey(c)],floor);};
  host.cardBridge=entries=>{
    const c=ctx(),profiles=settings().cardBridges;
    return profiles&&readCard(c,profiles[mappingKey(c)],entries);
  };
  host.guardCardText=(before,after)=>guardCardText(settings().cardBridges?.[mappingKey(ctx())],before,after);
  const s = getSettings();
  setLang(s.uiLang === 'en' ? 'en' : 'zh');
  guide?.cancel();
  guide=createGuide(host,engine,{
    settings,refresh:refreshUi,studio,bind:openBindWizard,
    bridge:()=>openCardBridge(host,engine,settings,refreshUi),
    profiles:()=>profileOptions(settings().taskProfileId||'').opts,
    applyProfile(id){
      if(!id)throw Error('请先选择分析用连接。');
      const s=settings();
      if(engine.isBusy()||engine.status.phase==='reconciling')throw Error('请等本轮结束后再修改连接。');
      if(id!==CHAT_PROFILE&&!profileOptions(id).profiles.some(p=>p.id===id))throw Error('找不到这个连接，请在酒馆重新选择可用的连接。');
      const previous=s.taskProfileId;
      s.taskProfileId=id;
      try{ctx().saveSettingsDebounced();}catch(e){s.taskProfileId=previous;throw e;}
      applyLocal(engine,host,s);refreshUi();
    },
  });
  mountSettings();
  mountStatus();
  mountTopButton();
  setVectorRecallOpener(openVectorPanel);
  unsubVectorTelemetry?.();
  unsubVectorTelemetry = subscribeVectorTelemetry(() => refreshUi());
  overview?.destroy();
  overview=memoryBinding()?mountOverview(E,(target?:{account?:boolean;item?:string;tab?:number;holds?:boolean})=>openWorkshop(H,E,getSettings,true,target,()=>openGraph(),workshopOpts()),()=>host.cardBridge?.(),()=>openCardBridge(H,E,getSettings,refreshUi),
    ()=>{const saved=E.campaign();return saved?readAssetReference(ctx(),saved):undefined;},
    {
      graph:opts=>graphPanel?.openAt(opts),
      order:()=>openOriginalOrder(E,q=>graphPanel?.openAt({mode:'pack',panel:'overview',query:q})),
      leap:()=>openLeapDialog(),
      onPacingChange:()=>{refreshUi();const hub=document.querySelector<HTMLDialogElement>('#ce-hub');if(hub?.open)renderHubContent(hub);},
    }):undefined;
  inspector = createInspector({
    engine: () => E, settings: () => getSettings(), saveSettings: () => ctx().saveSettingsDebounced?.(), refreshUi, toast, tip,
    lastDraftPrompt: () => gen.lastDraftPrompt,
    openPlayerIdentity: () => { try { openPlayerIdentity(E); } catch (err) { reportError('player-identity', err); } },
  });
  refreshUi();
}

// ---------------------------------------------------------------------------------------------
// Top-bar button + history graph panel
function mountTopButton() {
  if (graphPanel && document.getElementById('canon-graph-panel')) return;
  graphPanel = new GraphPanel((sp) => {
    void sp;
    if (packPreview) { const pg = packGraph(packPreview.pack, packPreview.origin); return { pack: pg, current: null, spoilers: true, preview: packPreview.label }; }
    return timelineData(E);
  }, (v) => { const camp = E.campaign(); if (camp) camp.uiPreferences.spoilers = v; }, async (act, id, ids) => {
    try {
      if (act === 'force') await E.forceComplete(id);
      else if (act === 'focus') await E.toggleFocus(id);
      else if (act === 'digest') { const r = await E.digestEvents(); toast('info', t('digestDone').replace('{n}', String(r.events)).replace('{g}', String(r.groups))); }
      else if (act === 'undigest') await E.clearDigest();
      else if (act === 'set-frame') { await E.setSceneFrame(id); toast('info', t('frameSet')); }
      else if (act === 'link-occurred' || act === 'link-diverged') { await E.linkEvent(id, ids || [], act === 'link-occurred' ? 'occurred' : 'diverged'); toast('info', t('linkDone')); }
      else if (act === 'conclude') { const r = await E.concludeEvent(id); toast('info', r === 'ongoing' ? t('concludeOngoing') : t('concludeDone').replace('{s}', t(r === 'omitted' ? 'concludeOmitted' : 'reanalyzeStatus_' + r))); }
      else if (act === 'reanalyze' && ids?.length) { const k = await E.reanalyzeOccurrences(ids); toast('info', t('reanalyzeOccDone').replace('{n}', String(k))); }
      else if (act === 'reanalyze') { const st = await E.reanalyzeEvent(id); toast('info', t('reanalyzeDone').replace('{s}', t('reanalyzeStatus_' + st))); }
      else await E.undoForce(id);
    } catch (e) { reportError('graph', e); }
  }, (id) => { try { return E.linkCandidates(id); } catch { return []; } }, (sp) => { try { return E.membershipView(sp); } catch { return null; } }, (sp) => { try { return E.natureView(sp); } catch { return null; } }, (spoilers,scope,includeCanonBase) => E.relationshipMap(scope,spoilers,includeCanonBase));
  const graphPrefs=panelStore('graph');
  graphPanel.alignmentEditor={
    review:async data=>{
      // "graph.model" is part of the existing account sync contract.
      const id=graphPrefs.read()?.model;
      const campaign=E.campaign(),chat=H.chatId();
      const sources=await reviewBooks(data);
      if(E.campaign()!==campaign||H.chatId()!==chat)throw Error('读取原文时切换了聊天，请重新打开对照。');
      return E.reviewAlignment(data,{
        ...sources,
        models:reviewModels, preferred:modelId(id)?id:'flash',
        async open(model,signal){
          const channel=await reviewChannel(model,signal,H);
          if(modelId(model)&&model!==id)graphPrefs.write({model});
          return channel;
        }
      });
    },
    read:data=>E.alignmentMarks(data),
    save:(mark,data)=>E.saveAlignmentMark(mark,data,true),
  };
  graphPanel.overviewEditor={
    preview:(edits,base)=>E.previewOverviewEdit(edits,base),
    save:preview=>E.saveOverviewEdit(preview,true),
  };
  graphPanel.configureView(graphPrefs.read(),view=>graphPrefs.write(view));
  graphPanel.onPreviewEnd = () => {
    packPreview = null;
    const back = resumeStudio;
    resumeStudio = undefined;
    if (back) queueMicrotask(() => { if (graphPanel?.isOpen()) graphPanel.toggle(false); back(); });
  };
  graphPanel.onToggle = (open) => { if(!open)renderInspector(); };
  graphPanel.onJumpFloor = (floor) => {
    graphPanel?.toggle(false);
    const target = document.querySelector<HTMLElement>(`#chat .mes[mesid="${floor}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('ce-floor-flash');
      void target.offsetWidth;
      target.classList.add('ce-floor-flash');
      setTimeout(() => target.classList.remove('ce-floor-flash'), 2400);
    } else {
      toast('info', `第 #${floor} 层尚未加载到当前聊天视图中，可先向上滚动聊天记录后再定位。`);
    }
  };
  graphPanel.onOpenAtlas = (opts) => {
    if (graphPanel?.isOpen()) graphPanel.toggle(false);
    openAtlasPanel(opts?.view ? { initialView: opts.view } : undefined);
  };
  graphPanel.onOpenCheckup = () => {
    if (graphPanel?.isOpen()) graphPanel.toggle(false);
    openCheckupPanel();
  };
  graphPanel.livingWorld = {
    read: (spoilers) => { try { return E.livingWorldView?.(spoilers) ?? null; } catch { return null; } },
    setMode: async (mode) => {
      try {
        await E.setLivingWorldMode(mode);
      } finally {
        const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
        if (hub?.open) renderHubContent(hub);
        refreshUi();
      }
    },
    evolveNow: async () => {
      try {
        return await E.evolveLivingWorld();
      } finally {
        const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
        if (hub?.open) renderHubContent(hub);
        refreshUi();
      }
    },
    toggleWatch: async (id) => {
      try {
        await E.toggleWatchPulse(id);
      } finally {
        refreshUi();
      }
    },
    markRead: async (id) => {
      try {
        await E.markPulseRead(id);
      } finally {
        const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
        if (hub?.open) renderHubContent(hub);
        refreshUi();
      }
    },
    dismiss: async (id) => {
      try {
        await E.dismissPulse(id);
      } finally {
        const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
        if (hub?.open) renderHubContent(hub);
        refreshUi();
      }
    },
    onJumpToTick: (tick, description, title) => {
      graphPanel?.toggle(false);
      openLeapDialog({
        final: tick,
        description,
        title: title ?? (getLang() === 'en' ? 'Time leap · Watch forecast beat' : '时间跳跃 · 跳到预告时刻'),
      });
    },
    modelHint: () => livingWorldModelHint(),
  };
  graphPanel.getCommunities = (spoilers, scope, includeCanonBase) => {
    try {
      if (packPreview) {
        const packText = packPreview.text ?? (packPreview.text = JSON.stringify(packPreview.pack.pack));
        return packText ? (E.packFactions?.(packText, spoilers) ?? null) : null;
      }
      return E.factionOverview?.(scope, spoilers, includeCanonBase) ?? null;
    } catch {
      return null;
    }
  };

}

export function openGraph(opts?: Parameters<GraphPanel['openAt']>[0]) {
  if (opts) graphPanel?.openAt(opts);
  else graphPanel?.toggle(true);
}

function studio(draft?:Draft){
  openWorldStudio(H,E,{refresh:refreshUi,configured:()=>!!getSettings().taskProfileId,start:openBindWizard,preview(pack,back){
    packPreview={label:pack.pack.title,pack,origin:parseOriginLabel(pack.pack.calendar.origin_label)};
    resumeStudio=back;
    openGraph();
  }},draft);
}

function openAtlasPanel(openOpts?: Parameters<typeof openAtlas>[6]){
  void openAtlas(
    H,
    E,
    studio,
    undefined,
    undefined,
    (text,meta)=>void updateOrRelink(text,meta),
    {
      ...openOpts,
      onProfilesChanged:()=>{
        const hub=document.querySelector<HTMLDialogElement>('#ce-hub');
        if(hub?.open)renderHubContent(hub);
        refreshUi();
      },
    },
  ).catch(e=>reportError('atlas',e));
}

function openCheckupPanel(){
  void openCheckup(H,E,{
    settings:getSettings,
    saveSettings:()=>ctx().saveSettingsDebounced?.(),
    openBridge:()=>openCardBridge(H,E,getSettings,refreshUi),
    openLoreManager:()=>openLorePanel(),
    onSyncPack:(text,meta)=>void updateOrRelink(text,meta),
    onChanged:refreshUi,
    openAtlasIncremental:opts=>openAtlasPanel({initialView:opts?.initialView,autoIncremental:opts?.autoIncremental}),
    openProfiles:()=>void openWorldProfilesDialog().catch(e=>reportError('world-profiles',e)),
  }).catch(e=>reportError('checkup',e));
}
function openLorePanel(){
  void openLoreManager(H,E,{onChanged:refreshUi}).catch(e=>reportError('lore-manager',e));
}
function openVectorPanel(){
  void openVectorRecallDialog({
    host:H,
    engine:E,
    settings:getSettings,
    saveSettings:()=>ctx().saveSettingsDebounced?.(),
    onChanged:()=>{
      const hub=document.querySelector<HTMLDialogElement>('#ce-hub');
      if(hub?.open)renderHubContent(hub);
      refreshUi();
    },
  }).catch(e=>reportError('vector-recall',e));
}
function refreshTaskPresetRow(){
  const row=document.querySelector<HTMLElement>('#canon-engine-settings .canon-preset-row');
  if(!row)return;
  const tp=taskPresetSummary(getSettings().taskPrePrompt);
  row.classList.toggle('is-on',tp.enabled);
  const summaryEl=row.querySelector<HTMLElement>('[data-tp-summary]');
  if(summaryEl)summaryEl.textContent=tp.text;
}
function openTaskPresetPanel(){
  openTaskPresetDialog({
    read:()=>normalizeTaskPrePrompt(getSettings().taskPrePrompt),
    write:(next:TaskPrePromptSettings)=>{
      const cur=getSettings();
      const norm=normalizeTaskPrePrompt(next);
      if(!norm.enabled&&!norm.text.trim()){
        delete cur.taskPrePrompt;
      }else{
        cur.taskPrePrompt=norm;
      }
      ctx().saveSettingsDebounced?.();
      refreshTaskPresetRow();
    },
  });
}
function workshopOpts(){
  return {
    openCheckup:openCheckupPanel,
    openLore:openLorePanel,
    onSyncPack:(text:string)=>void updateOrRelink(text),
    applyPromptPatch:(patch:{mode?:'legacy'|'guided'|'character';scene?:string;status?:string;exclude?:string})=>{
      const c=ctx(),card=c.characters?.[c.characterId],camp=H.getCampaign();
      const keys=scopeKeys(H.isGroup()?'':card?.avatar||'',H.isGroup()?null:camp);
      const chatKey=keys.find(k=>k.startsWith('chat-'));
      if(!chatKey)return;
      const s=getSettings();
      const cur=structuredClone(s.promptBook?.[chatKey]?.current??{});
      if(patch.mode!==undefined)cur.mode=patch.mode;
      if(patch.scene!==undefined)cur.scene=patch.scene;
      if(patch.status!==undefined)cur.status=patch.status;
      if(patch.exclude!==undefined)cur.exclude=patch.exclude;
      s.promptBook=savePage(s.promptBook,chatKey,cur);
      c.saveSettingsDebounced?.();
      refreshUi();
    },
  };
}
function renderHubContent(dialog: HTMLDialogElement){
  const camp=E.campaign(),monitor=camp&&monitorCenter(H);
  if(monitor)monitor.onOpenPrompts=()=>openPrompts(H,E,getSettings);
  const pi=camp?.enabled?E.playerIdentityView?.():null;
  const piMatches=pi&&!pi.sourceId?pi.candidates.filter(c=>c.matched&&c.id!==pi.playerId).length:0;
  const nextProg=camp?.enabled&&camp.originalOrder?E.originalProgress():null;
  const nextRank=camp?.originalOrder&&nextProg&&nextProg.at<camp.originalOrder.ids.length?nextProg.at+1:0;
  const orderDesc=camp?.originalOrder?(nextRank?'下一幕 第 '+nextRank+' 幕 · 含剧透':'顺位已走完 · 含剧透'):'按日历参考 · 含剧透';
  const monWarn=!!monitor?.needsAttention;
  const monRun=!!(monitor?.latest&&!monitor.latest.ended);
  const act=(key:Parameters<typeof symbol>[0],label:string,action:string=key,desc='',extra='')=>
    `<button type="button" data-act="${action}" ${extra}>${symbol(key)}<span>${esc(label)}${desc?'<small>'+esc(desc)+'</small>':''}</span></button>`;
  const mutedCount=(camp?.worldSettings?.overrides||[]).filter(o=>o.kind==='lore'&&o.action==='disable').length;
  const isEn=getLang()==='en';
  const activePacing=currentPacing();
  const blockedTopics=camp?.enabled?topicBlockCount():0;
  const lwMode=currentLivingWorldMode();
  const lwNsfw=!!(E.nsfwMode?.()??camp?.nsfwMode);
  const lwUnread=camp?.enabled&&!lwNsfw&&lwMode!=='off'?livingWorldUnreadCount():0;
  const lwModeLabel=isEn?LIVING_WORLD_META[lwMode].en:LIVING_WORLD_META[lwMode].zh;
  const baseCard = baseCardKey();
  const wpReg = baseCard ? getCardProfileRegistry(baseCard, getSettings().worldProfiles) : { version: 1 as const, profiles: [] };
  const wpActiveId = baseCard ? activeWorldProfileId() : DEFAULT_WORLD_PROFILE_ID;
  const wpLabel = baseCard ? formatProfileLabel(baseCard, wpActiveId, getSettings().worldProfiles) : null;
  const profileHint = baseCard && (wpReg.profiles.length > 0 || wpActiveId !== DEFAULT_WORLD_PROFILE_ID) && wpLabel
    ? `<button type="button" class="ch-profile-hint" data-jump="profiles"><span>世界观档案：<b>${esc(wpLabel.name)}</b></span> <span>· 切换 / 管理</span></button>`
    : '';
  const pacingBar=camp?.enabled
    ? `<section class="ch-pacing" aria-label="${isEn?'Narrative pacing':'叙事节奏'}">
        <span class="ch-pacing-lbl">${isEn?'Pacing':'叙事节奏'}</span>
        <div class="ch-pacing-seg" role="group" aria-label="${isEn?'Narrative pacing':'叙事节奏'}">
          ${NARRATIVE_PACINGS.map(tier=>{
            const meta=PACING_META[tier];
            const on=activePacing===tier;
            return `<button type="button" class="ch-pacing-btn${on?' is-on':''}" data-pacing="${tier}" aria-pressed="${on}" title="${esc(isEn?meta.descEn:meta.descZh)}">${esc(isEn?meta.en:meta.zh)}</button>`;
          }).join('')}
        </div>
      </section>`
    : '';
  const pulseHint=camp?.enabled
    ? (!lwNsfw&&lwUnread>0&&lwMode!=='off'
      ? `<button type="button" class="ch-pulse-hint" data-act="pulses"><span>${isEn?`Pulse · <b>${lwUnread}</b> new`:`风闻 · <b>${lwUnread}</b> 条新动态`}</span><span>${esc(lwModeLabel)} · ${isEn?'View ›':'查看 ›'}</span></button>`
      : `<button type="button" class="ch-pulse-hint is-quiet" data-act="pulses"><span>${lwNsfw?(isEn?'World Pulse · NSFW silenced':'风闻动态 · NSFW 静默中'):(isEn?`World Pulse · Living World: ${esc(lwModeLabel)}`:`风闻动态 · 活世界：${esc(lwModeLabel)}`)}</span><span>${isEn?'View ›':'查看 ›'}</span></button>`)
    : '';
  const topicHint=blockedTopics>0
    ? `<button type="button" class="ch-topic-hint" data-act="inspect-decisions"><span>${isEn?`<b>${blockedTopics}</b> blocked topic${blockedTopics>1?'s':''}`:`已屏蔽 <b>${blockedTopics}</b> 个话题`}</span><span>${isEn?'Manage ›':'管理 ›'}</span></button>`
    : '';
  const setupButtons=`${act('graph','解析世界书','atlas','配置 → 解析 → 审核 → 应用入库')}
      ${!camp?.enabled?act('recall','管理世界书条目','lore-manager','分类查看与静默屏蔽（不改原书）'):''}
      ${act('graph','编辑世界线草稿','studio','导入、核对或导出世界线资料包')}
      ${act('workshop',camp?'查看使用教程':'启动本局向导','guide','新手配置流程与分析模型连接')}`;
  const playButtons=camp?`${act('graph',isEn?t('wlTitle'):'查看世界线与因果图','graph','时间轴、因果图、人物档案与关系网')}
    ${camp.enabled?act('inspect','执行本局体检','checkup','查标签、SQL 同步与书源冲突')
      +act('recall','管理世界书屏蔽','lore-manager',mutedCount?`已本局静默屏蔽 ${mutedCount} 条（不改原书）`:'本局静默屏蔽冗余剧情与冲突')
      +act('clock','调整原作顺位','original-order',orderDesc)
      +act('inspect','核对玩家身份','player-identity',piMatches?'有 '+piMatches+' 位同名人物待核对':camp.playerIdentity?'已关联 · 查看或解除绑定':'核对本局与历史同名人物',piMatches?'data-attention="yes"':''):''}
    ${monitor?act('monitor',monWarn?'排查运行异常':monRun?'查看运行监控 · 运行中':'查看运行监控','monitor',monWarn?'查看拦截原因与修复建议':'请求耗时、阶段日志与诊断',monWarn?'data-attention="yes"':'')
      +act('assets','管理角色资产','assets','余额、随身物品与收支流水')
      +act('workshop','打开 AI 工作台','workshop','让 AI 查剧情并提案修改状态')
      +act('recall',isEn?recallLabel():'配置记忆召回','recall',`${recallLabel()} · 测试查库与专项召回`):''}
    ${act('inspect',isEn?t('inspect'):'检查本局状态','inspect',blockedTopics>0?`玩家档案、事实、敌对 · 已屏蔽 ${blockedTopics} 个话题`:'玩家档案、事实、敌对与调试')}
    ${!E.isBusy()&&camp.enabled&&(getLock()?.isOwner()??true)?(E.pendingLeap()?act('leap',isEn?t('leapNext'):'继续时间跳跃','leap-next','继续下一段故事跳跃'):'')+act('leap',isEn?t('leap'):'发起时间跳跃','leap',isEn?'Auto-dock next beat or pick time':'一键停靠下一事件，或手动选时刻'):''}`:'';
  const vecCfg=normalizeVectorSettings(getSettings().vectorRecall);
  const prefsButtons=`${act('prompts','管理提示词与标签','prompts','叙事方案与预设正文/状态标签')}
    ${act('graph','配置变量桥接','bridge','读取原卡状态栏与 MVU 变量')}
    ${act('recall',isEn?'Semantic Vector Recall':'语义向量召回','vector-recall',vecCfg.enabled?(isEn?'Enabled · presets, backfill & cache':`已开启 · ${vecCfg.model||'向量召回与缓存'}`):(isEn?'Optional · SiliconFlow / Ollama semantic recall':'可选 · 硅基流动 / Ollama 语义召回'))}
    ${monitor?act('overview','展开本局速览','overview','查看时间、在场人物与随身背包')
      +act('power',overview?.enabled?'关闭悬浮速览窗':'开启悬浮速览窗','overview-switch',overview?.enabled?'当前已常驻显示在屏幕侧边':'打开常驻侧边悬浮速览'):''}`;
  dialog.innerHTML=`<header><b>世界织机</b><span>${camp?.enabled?'已启用 · 本局':'未启用'}</span><button type="button" data-act="close" aria-label="关闭">${symbol('close')}</button></header>
    ${profileHint}${pacingBar}${pulseHint}${topicHint}
    ${camp?.enabled
      ? `<div class="ch-main">${playButtons}</div><h4>世界书与资料准备</h4><div>${setupButtons}</div><h4>偏好与悬浮工具</h4><div>${prefsButtons}</div>`
      : `<div class="ch-main">${setupButtons}</div>${camp?`<h4>当前本局</h4><div>${playButtons}</div>`:''}<h4>偏好与悬浮工具</h4><div>${prefsButtons}</div>`}`;
  const toggle=dialog.querySelector<HTMLButtonElement>('[data-act=overview-switch]');
  if(toggle){toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(!!overview?.enabled));}
}
function showHub(){
  const folded=document.getElementById('ce-atlas-resume');
  if(folded){folded.click();return;}
  const dialog=document.querySelector<HTMLDialogElement>('#ce-hub')!;
  if(dialog.open)return;
  renderHubContent(dialog);
  dialog.showModal();
}
function mountStatus() {
  if (document.getElementById('canon-engine-status')) return;
  const el = document.createElement('div');
  el.id = 'canon-engine-status';
  el.className = 'canon-status';
  const anchor = document.getElementById('send_form');
  if (anchor?.parentElement) anchor.parentElement.insertBefore(el, anchor);
  else document.body.appendChild(el);
  const hub=document.createElement('dialog');
  hub.id='ce-hub';hub.className='canon-status';hub.setAttribute('aria-label','世界织机');
  document.body.append(hub);
  el.addEventListener('click', handle);
  hub.addEventListener('click', handle);
  function handle(ev:MouseEvent){
    const pacingBtn = (ev.target as HTMLElement).closest('[data-pacing]') as HTMLButtonElement | null;
    if (pacingBtn && hub.contains(pacingBtn)) {
      const tier = normalizePacing(pacingBtn.dataset.pacing);
      if (E.campaign() && typeof E.setPacing === 'function') {
        pacingBtn.disabled = true;
        void E.setPacing(tier)
          .then(() => {
            if (hub.open) renderHubContent(hub);
            refreshUi();
          })
          .catch((err) => reportError('pacing', err))
          .finally(() => { pacingBtn.disabled = false; });
      }
      return;
    }
    const jumpBtn = (ev.target as HTMLElement).closest('[data-jump]') as HTMLElement | null;
    if (jumpBtn) {
      const jump = jumpBtn.dataset.jump;
      if (jump === 'profiles') {
        if (hub.open) hub.close();
        void openWorldProfilesDialog().catch((err) => reportError('world-profiles', err));
        return;
      }
    }
    const b = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!b) return;
    const act = b.dataset.act;
    if(act==='hub'){showHub();return;}
    if(hub.open)hub.close();
    if(act==='inspect-decisions'){openInspectorTab('decisions');return;}
    if(act==='atlas')openAtlasPanel();
    if (act === 'prompts') openPrompts(H,E,getSettings);
    if (act === 'studio') studio();
    if (act === 'guide') guide?.open();
    if (act === 'player-identity') {
      try { openPlayerIdentity(E); } catch (err) { reportError('player-identity',err); }
    }
    if (act === 'original-order') {
      try { openOriginalOrder(E, q => graphPanel?.openAt({ mode: 'pack', panel: 'overview', query: q })); } catch (err) { reportError('original-order',err); }
    }
    if (act === 'checkup') openCheckupPanel();
    if (act === 'lore-manager') openLorePanel();
    if (act === 'bridge') openCardBridge(H,E,getSettings,refreshUi);
    if (act === 'vector-recall') openVectorPanel();
    if (act === 'pulses') { openGraph({ mode: 'current', panel: 'pulses' }); return; }
    if (act === 'graph') openGraph();
    if (act === 'recall') showRecall(H, E);
    if (act === 'workshop') openWorkshop(H,E,getSettings,false,undefined,()=>openGraph(),workshopOpts());
    if (act === 'overview') overview?.open();
    if (act === 'overview-switch') overview?.toggle();
    if (act === 'assets') openWorkshop(H,E,getSettings,true,undefined,()=>openGraph(),workshopOpts());
    if (act === 'monitor') { const m = monitorCenter(H); if (m) { m.onOpenPrompts = () => openPrompts(H, E, getSettings); m.show(); } }
    if (act === 'monitor-copy') void monitorCenter(H)?.quickCopy();
    if (act === 'inspect') toggleInspector(true);
    if (act === 'cancel') E.cancel();
    if (act === 'retry') void E.retry().catch(e => reportError('retry', e)).finally(refreshUi);
    if (act === 'diagnostic') {
      const rs = E.campaign()?.recoveryState;
      const st = E.status;
      const current = rs && rs.status !== 'ok' && (!st.errorKind || !rs.errorKind || st.errorKind === rs.errorKind);
      showFailureReport(diagnosticReport(current ? rs : { status: 'error', reason: st.message, errorKind: st.errorKind }), true);
    }
    if (act === 'details') {
      const rs = E.campaign()?.recoveryState;
      showFailureReport(rs?.status === 'conflict' ? conflictReport(rs) : E.settings.debug && E.lastReport ? E.lastReport : rs?.details);
    }
    if (act === 'copilot') showCopilot();
    if (act === 'goto') gotoConflict();
    if (act === 'branch') void branchFromConflict();
    if (act === 'leap') openLeapDialog();
    if (act === 'leap-next') { const p = E.pendingLeap(); openLeapDialog(p ? { final: p.final, description: p.description } : undefined); }
  }
}

/** 时间跳跃: a target time and what the character does meanwhile, written into the reply box as {{time_leap:…}} plus the
 *  description (the player checks it and sends it as usual; the directive is part of the message). */
export function openLeapDialog(prefill?: { final: number; description: string; title?: string }) {
  const camp = E.campaign();
  const st = E.current?.replay.state;
  if (!camp || !st) return;
  const origin = camp.binding.originDate || null;
  const now = E.storyNow() ?? st.clock.lo;
  const spoilers = !!camp.uiPreferences?.spoilers;
  const label = (tick: number) => formatTick(tick, origin).replace(/ \(D-?\d+\)$/, '');
  const shortTick = (tick: number) => {
    const full = label(tick);
    return Math.floor(tick / 1440) === Math.floor(now / 1440) ? (full.split(' ').pop() || full) : full;
  };
  const shortDockLabel = (s: string) => s.replace(/^下一个自然时段（(.+)）$/, '$1');
  let dock: NextDockResult | null = null;
  try { dock = E.nextDock?.(spoilers) ?? null; } catch { dock = null; }
  const dockHtml = dock ? `<div class="canon-dock-card">
      <div class="canon-dock-head">
        <strong class="canon-dock-title">⏩ 推进到下一件有事发生</strong>
        <span class="canon-dock-badge">${esc(dock.primary.label)}</span>
        <span class="canon-dock-time">${esc(formatTick(dock.primary.tick, origin))}</span>
        <span class="canon-dock-delta">${esc(formatDockDelta(dock.primary.deltaMin))}</span>
      </div>
      <div class="canon-dock-meta">${esc(dock.primary.reason)}</div>
      ${dock.currentActiveHint ? `<div class="canon-dock-hint">${esc(dock.currentActiveHint)}</div>` : ''}
      <div class="canon-dock-actions">
        <button type="button" class="menu_button" data-dock-pick="${dock.primary.tick}">选用此时刻</button>
        <button type="button" class="menu_button canon-dock-fill" data-dock-fill="${dock.primary.tick}">⏩ 一键填入回复框</button>
      </div>
      ${dock.alternatives.length ? `<div class="canon-dock-chips">${dock.alternatives.map((alt) =>
        `<button type="button" class="canon-dock-chip" data-dock-tick="${alt.tick}" aria-pressed="false" title="${esc(alt.reason)}">${esc(shortDockLabel(alt.label))} · ${esc(shortTick(alt.tick))} (${esc(formatDockDelta(alt.deltaMin))})</button>`
      ).join('')}</div>` : ''}
    </div>` : '';
  const heading = prefill?.title ?? t(prefill ? 'leapNextTitle' : 'leapTitle');
  const el = modal(`<h3>${esc(heading)}</h3>
    <div>${t('leapNow')}: <b>${esc(label(now))}</b></div>
    ${dockHtml}
    <label>${t('leapTo')} <input class="text_pole canon-leap-to" value="${esc(label(prefill?.final ?? now))}" placeholder="${esc(t('leapToPh'))}"></label>
    <div class="canon-leap-check canon-hint"></div>
    <div class="canon-leap-chapters"></div>
    <label>${t('leapDesc')} <textarea class="text_pole canon-leap-desc" rows="5" placeholder="${esc(t('leapDescPh'))}">${esc(prefill?.description || '')}</textarea></label>
    <div class="canon-hint">${esc(t('leapHint'))}</div>
    <div class="canon-row"><button class="menu_button canon-leap-ok" disabled>${t('leapInsert')}</button><button class="menu_button" data-close>${t('close')}</button></div>`);
  const to = el.querySelector('.canon-leap-to') as HTMLInputElement;
  const check = el.querySelector('.canon-leap-check') as HTMLElement;
  const ok = el.querySelector('.canon-leap-ok') as HTMLButtonElement;
  const span = (m: number) => { const d = Math.round(m / 1440); return d >= 730 ? `≈${Math.round(d / 365)} ${t('years')}` : d >= 60 ? `≈${Math.round(d / 30)} ${t('months')}` : d >= 1 ? `${d} ${t('days')}` : `${Math.round(m / 60)} ${t('hours')}`; };
  const chEl = el.querySelector('.canon-leap-chapters') as HTMLElement;
  let chapters: { to: number; after: string | null }[] = [];
  const split = () => !!(el.querySelector('.canon-leap-split') as HTMLInputElement | null)?.checked;
  const syncDockChips = (tick: number | null) => {
    for (const chip of Array.from(el.querySelectorAll<HTMLButtonElement>('.canon-dock-chip'))) {
      const on = tick !== null && Number(chip.dataset.dockTick) === tick;
      chip.classList.toggle('is-selected', on);
      chip.setAttribute('aria-pressed', String(on));
    }
  };
  const update = () => {
    const tick = parseLeapTime(to.value, origin);
    const bad = tick === null ? t('leapBad') : tick <= now ? t('leapBack').replace('{now}', label(now)) : '';
    check.textContent = bad || `→ ${formatTick(tick!, origin)} · ${t('leapSpan').replace('{span}', span(tick! - now))}`;
    check.classList.toggle('err', !!bad);
    ok.disabled = !!bad;
    syncDockChips(bad ? null : tick);
    // a leap across a lot of story goes in chapters (one reply each; the next one with 下一章)
    const was = chapters.length > 1 ? split() : true;
    chapters = bad ? [] : E.leapPlan(tick!)?.chapters || [];
    chEl.innerHTML = chapters.length > 1
      ? `<label class="checkbox_label"><input type="checkbox" class="canon-leap-split" ${was ? 'checked' : ''}> ${esc(t('leapSplit').replace('{n}', String(chapters.length)))}</label>
        <ol class="canon-list">${chapters.map((c) => `<li>→ ${esc(label(c.to))}${c.after ? ` <small>（${esc(t('leapAfter').replace('{x}', c.after))}）</small>` : ''}</li>`).join('')}</ol>`
      : '';
  };
  const applyDockTick = (tick: number) => {
    to.value = label(tick);
    update();
    try { to.dispatchEvent(new Event('change', { bubbles: true })); } catch { /* ignore in stub DOM */ }
  };
  const insertDirectiveAndClose = () => {
    const desc = (el.querySelector('.canon-leap-desc') as HTMLTextAreaElement).value.trim();
    const box = document.getElementById('send_textarea') as HTMLTextAreaElement | null;
    const final = parseLeapTime(to.value, origin);
    if (final === null || final <= now) return;
    const head = chapters.length > 1 && split() ? `{{time_leap:${label(chapters[0].to)} → ${label(final)}}}` : `{{time_leap:${to.value.trim()}}}`;
    const text = `${head}${desc ? '\n' + desc : ''}`;
    if (box) {
      // a directive already in the box is replaced; the rest of what is there is kept after the description
      const old = box.value.replace(/\{\{\s*time_leap\s*[:：][^}]*\}\}\s*/i, '').trim();
      box.value = old ? `${text}\n${old}` : text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
    }
    el.remove();
  };
  to.addEventListener('input', update);
  update();
  el.querySelector<HTMLButtonElement>('[data-dock-pick]')?.addEventListener('click', (ev) => {
    const tick = Number((ev.currentTarget as HTMLElement).dataset.dockPick);
    if (Number.isFinite(tick)) applyDockTick(tick);
  });
  el.querySelector<HTMLButtonElement>('[data-dock-fill]')?.addEventListener('click', (ev) => {
    const tick = Number((ev.currentTarget as HTMLElement).dataset.dockFill);
    if (!Number.isFinite(tick)) return;
    applyDockTick(tick);
    insertDirectiveAndClose();
  });
  for (const chip of Array.from(el.querySelectorAll<HTMLButtonElement>('.canon-dock-chip'))) {
    chip.addEventListener('click', () => {
      const tick = Number(chip.dataset.dockTick);
      if (Number.isFinite(tick)) applyDockTick(tick);
    });
  }
  ok.addEventListener('click', insertDirectiveAndClose);
}

/** " · $0.0352" when the provider reported what the turn cost ("+" when some calls reported nothing). */
function costPart(tk: import('../../core').TokenUsage): string {
  if (!tk.costUsd && !tk.diem) return '';
  return ` · ${formatUsd(tk.costUsd || 0)}${tk.costUnreported ? '+' : ''}${tk.diem ? ` · ${tk.diem} DIEM` : ''}`;
}
function costLines(tk: import('../../core').TokenUsage): string[] {
  if (!tk.costUsd && !tk.diem) return tk.calls ? [t('costNone')] : [];
  return [
    `${t('costLabel')} ${formatUsd(tk.costUsd || 0)}${tk.storyCostUsd !== undefined ? ` — ${t('tokStory')} ${formatUsd(tk.storyCostUsd || 0)} · ${t('tokAnalysis')} ${formatUsd((tk.costUsd || 0) - (tk.storyCostUsd || 0))}` : ''}${tk.diem ? ` · ${tk.diem} DIEM` : ''}`,
    ...(tk.costUnreported ? [t('costUnreported').replace('{n}', String(tk.costUnreported))] : []),
  ];
}

function renderStatus() {
  const el = document.getElementById('canon-engine-status');
  if (!el) return;
  const camp = E.campaign();
  const launch=`<button type="button" id="canon-engine-top-button" class="canon-btn canon-top-toggle" data-act="hub" aria-haspopup="dialog" aria-controls="ce-hub">${symbol('graph')}世界织机</button>`;
  if (!camp) {
    overview?.update(undefined);
    el.style.display=guideKey(H)?'':'none';el.dataset.phase='disabled';
    el.innerHTML=launch+'<small class="ce-welcome">世界书解析 · 本局未启用</small>';
    return;
  }
  el.style.display = '';
  const st = E.status;
  const phase = camp.enabled ? (H.isGroup() ? 'disabled' : st.phase) : 'disabled';
  const busy = E.isBusy() || !!st.canCancel || st.phase === 'reconciling';
  const lockOk = getLock()?.isOwner() ?? true;
  const conflict = !busy && camp.recoveryState.status === 'conflict';
  // The previous turn's failure stays in recoveryState until a turn succeeds; while a new operation runs,
  // show its progress, not the old error (live finding: "生成中" next to the last turn's Gateway Timeout).
  const err = phase === 'error' || (!busy && (camp.recoveryState.status === 'error' || camp.recoveryState.status === 'unsaved'));
  let msg = '';
  if (!lockOk) msg = t('notWriter');
  else if (conflict) msg = t('conflictMarker') + (camp.recoveryState.reason ? ` (${camp.recoveryState.reason.slice(0, 160)})` : '');
  else if (err) msg = `${labelForError(camp.recoveryState.errorKind || st.errorKind || '')}: ${(camp.recoveryState.reason || st.message || '').slice(0, 220)}`;
  else if (busy) msg = st.message;
  const tm = E.lastTimings;
  const dur = (ms:number) => {
    if(ms<1000)return Math.max(0,ms)+' ms';
    const seconds=Math.round(ms/1000);
    return seconds>=60?Math.floor(seconds/60)+'m'+seconds%60+'s':seconds+'s';
  };
  const rp = tm?.reply;
  const replyBits = rp ? [
    rp.outputTokens ? `${t('outTokens')} ${rp.outputTokens}${rp.reasoningTokens ? ` (${t('thinking')} ${rp.reasoningTokens})` : ''}${rp.maxTokens ? ` / ${t('limit')} ${rp.maxTokens}` : ''}` : '',
    rp.finish ? `finish_reason: ${rp.finish}` : '',
  ].filter(Boolean).join('\n') : '';
  const replyPart = rp ? ` · <span class="canon-reply${rp.finish === 'length' ? ' cut' : ''}" title="${esc(replyBits)}">${t('replyLen')} ${rp.chars}${t('charsUnit')}${rp.finish === 'length' ? ` ${t('cutOff')}` : ''}</span>` : '';
  const tk = tm?.tokens;
  const tokenPart = tk && tk.calls && tk.input + tk.output > 0 ? ` · <span class="canon-tokens" title="${esc([`${t('tokIn')} ${tk.input.toLocaleString()} · ${t('tokOut')} ${tk.output.toLocaleString()} · ${tk.calls} ${t('tokCalls')}`, ...(tk.storyInput !== undefined ? [`${t('tokStory')} ${((tk.storyInput || 0) + (tk.storyOutput || 0)).toLocaleString()} · ${t('tokAnalysis')} ${(tk.input + tk.output - (tk.storyInput || 0) - (tk.storyOutput || 0)).toLocaleString()}`] : []), ...(tk.unreported ? [t('tokUnreported').replace('{n}', String(tk.unreported))] : []), ...costLines(tk), ...(tk.backup?.length ? [t('backupUsed').replace('{n}', String(tk.backup.length)), ...tk.backup] : []), t('tokNote')].join('\n'))}">${t('tokUsed')} ${(tk.input + tk.output).toLocaleString()} Token${tk.unreported ? '+' : ''}${costPart(tk)}${tk.backup?.length ? ` · ${t('backupShort').replace('{n}', String(tk.backup.length))}` : ''}</span>` : '';
  // answers a game before got for the same question (the pack's memo): not asked again, not paid for
  const memoPart = (tm?.memo ? ` · <span class="canon-memo" title="${esc(t('memoNote'))}">${t('memoUsed').replace('{n}', String(tm.memo))}</span>` : '')
    + (tm?.memoStale?.length ? ` · <span class="canon-memo" title="${esc(t('memoStaleNote'))}">${t('memoStale').replace('{steps}', tm.memoStale.map((s) => t('step_' + s)).join('、'))}</span>` : '');
  const vecEnabled = normalizeVectorSettings(getSettings?.()?.vectorRecall).enabled;
  const vt = vecEnabled ? getLastVectorTelemetry() : null;
  const vecPart = vt
    ? ` · <span class="canon-vector${vt.state === 'fallback' ? ' is-warn' : ''}" title="${esc(vt.detail || vt.summary)}">${esc(vt.summary)}</span>`
    : '';
  const monitor=monitorCenter(H);
  if(monitor)monitor.onOpenPrompts=()=>openPrompts(H,E,getSettings);
  const timing = !busy && !conflict && tm && tm.steps.length
    ? `<span class="canon-timing" title="${esc([...tm.steps.map((s) => `${t('step_' + s.step)}: ${dur(s.ms)}${s.count > 1 ? ` ×${s.count}` : ''}${s.retries ? ` (${t('resent')} ${s.retries})` : ''}`), ...(E.settings.debug && tm.repairs?.length ? tm.repairs.flatMap((v, i) => ['', `${t('repairWhy').replace('{n}', String(i + 1))}:`, ...v.map((x) => `- ${x}`)]) : []), ...(tm.rejects?.length ? ['', `${t('resentWhy')}:`, ...tm.rejects] : []), ...(tm.fixes?.length ? ['', `${t('fixedWhy')}:`, ...tm.fixes] : [])].join('\n'))}"><span class="canon-timing-title">${getLang()==='en'?'By first start · repeated steps combined':'按首次开始排序 · 同一步骤合并显示'}</span>${tm.steps.map((s,i)=>`<span class="canon-time-row"><small>${String(i+1).padStart(2,'0')}</small><span>${esc(t('step_'+s.step))}${s.count>1?' ×'+s.count:''}${s.retries?' · '+esc(t('resent'))+' '+s.retries:''}</span><b>${dur(s.ms)}</b></span>`).join('')}${replyPart}${tokenPart}${memoPart}${vecPart}${monitor?`<div class="canon-timing-foot"><button type="button" class="canon-btn" data-act="monitor">${symbol('monitor')}<span>${monitor.needsAttention?'查看运行监控（有异常）':'查看运行监控详情'}</span></button></div>`:''}</span>`
    : '';
  el.dataset.phase = conflict ? 'conflict' : phase;
  overview?.update(monitor);
  const act=(key:Parameters<typeof symbol>[0],label:string,extra='',action:string=key)=>
    `<button type="button" class="canon-btn" data-act="${action}" ${extra}>${symbol(key)}<span>${esc(label)}</span></button>`;

  let quickPills='';
  if(camp.enabled&&!busy&&!conflict&&!err&&E.current){
    const now=E.storyNow()??E.current.replay.state.clock.lo;
    const clockText=formatTick(now,camp.binding.originDate).split(' ').slice(0,2).join(' ');
    quickPills+=`<button type="button" class="canon-btn canon-quick-pill" data-act="graph" title="打开世界线">${symbol('clock')}<span>${esc(clockText)}</span></button>`;
    if(camp.originalOrder){
      const prog=E.originalProgress();
      const nextIdx=prog&&prog.at<camp.originalOrder.ids.length?prog.at:-1;
      const nextRow=nextIdx>=0?camp.originalLine?.find(r=>r.id===camp.originalOrder!.ids[nextIdx]):undefined;
      if(nextRow){
        const shortTitle=[...nextRow.title].length>11?[...nextRow.title].slice(0,10).join('')+'…':nextRow.title;
        quickPills+=`<button type="button" class="canon-btn canon-quick-pill canon-next-pill" data-act="original-order" title="${esc('下一幕：第 '+(nextIdx+1)+' 幕 '+nextRow.title)}"><span>${esc('第 '+(nextIdx+1)+' 幕 · '+shortTitle)}</span></button>`;
      }
    }
  }
  const actions=`${busy && st.canCancel!==false?act('close',t('cancel'),'','cancel'):''}
    ${!busy&&(err||conflict)?`<button class="canon-btn" data-act="retry">${t('retry')}</button>
      <button class="canon-btn" data-act="diagnostic" title="${esc(t('diagnostic'))}">${t('reportOpen')}</button>`:''}
    ${monitor?`<button class="canon-btn" data-act="monitor-copy" style="display:${monitor.needsAttention?'inline-flex':'none'}">复制诊断</button>`:''}`;
  const focus=el.contains(document.activeElement)?(document.activeElement as HTMLElement).dataset.act:undefined;
  el.innerHTML = `${launch}<div class="canon-line">
    <span class="canon-flag"><span class="canon-dot"></span><span class="canon-phase">${esc(t('phase_' + (conflict ? 'conflict' : phase)))}</span></span>
    ${quickPills}
    <span class="canon-msg" role="status" title="${esc(msg)}"><span data-stage>${esc(monitor?.liveLabel()||'')}</span><span>${esc(msg)}</span></span>
    ${!camp.enabled?'<small class="ce-welcome"></small>':''}
    ${timing && tm ? `<details class="canon-stats" ${el.querySelector('.canon-stats[open]') ? 'open' : ''}><summary title="${t('wlDuration')}">${t('lastTurn')} ${dur(tm.totalMs)}${rp?.finish === 'length' ? ' · ' + t('cutOff') : ''}</summary>${timing}</details>` : ''}
    ${actions}
      ${!busy && ((err && camp.recoveryState.details) || (conflict && camp.recoveryState.reason) || (E.settings.debug && E.lastReport)) ? `<button class="menu_button canon-btn" data-act="details">${t('details')}</button>` : ''}
      ${conflict ? `<button class="menu_button canon-btn" data-act="goto">${t('editIt')}</button><button class="menu_button canon-btn" data-act="branch">${t('branchRegen')}</button>` : ''}
      ${E.copilot.phase !== 'idle' || (!busy && E.stuck()) ? `<button class="menu_button canon-btn${E.copilot.phase === 'pending' ? ' canon-cp-wait' : ''}" data-act="copilot" title="${esc(t('cpTip'))}">${t(E.copilot.phase === 'pending' ? 'cpPendingBtn' : 'cpBtn')}</button>` : ''}
    </div>
    ${monitor?'<div class="canon-track" aria-label="本轮生成阶段">'+monitor.stages()+'</div>':''}
    `;
  if(focus)el.querySelector<HTMLElement>('[data-act="'+focus+'"]')?.focus({preventScroll:true});
}

// ---------------------------------------------------------------------------------------------
function mountSettings() {
  const root = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
  if (!root || document.getElementById('canon-engine-settings')) return;
  const wrap = document.createElement('div');
  wrap.id = 'canon-engine-settings';
  wrap.innerHTML = `<div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header"><b>${t('title')}</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
    <div class="inline-drawer-content"><div class="canon-settings-body"></div></div></div>`;
  root.appendChild(wrap);
  installTips();
  wrap.addEventListener('click', onSettingsClick);
  wrap.addEventListener('change', onSettingsChange);
  // The file input lives outside the re-rendered drawer body: the drawer is redrawn while the
  // OS file dialog is open, which would otherwise detach the input and lose the selection.
  if (!document.getElementById('canon-engine-file')) {
    const fi = document.createElement('input');
    fi.type = 'file'; fi.accept = '.json,application/json'; fi.id = 'canon-engine-file'; fi.style.display = 'none';
    fi.addEventListener('change', () => { void onFileChosen(fi); });
    document.body.appendChild(fi);
  }
}

function renderSettings() {
  const body = document.querySelector('#canon-engine-settings .canon-settings-body') as HTMLElement | null;
  if (!body) return;
  const camp = E.campaign();
  const s = getSettings();
  const hd = HoraeAdapter.diagnose();
  const profileOk = !!s.taskProfileId;
  const out: string[] = [];
  if (H.isGroup()) out.push(`<div class="canon-note warn">${t('groupUnsupported')}</div>`);
  const comp = detectCompetingLore();
  if (comp.books.length) out.push(`<div class="canon-note warn">${t('competing')} ${comp.books.map(esc).join(', ')} ${tip('competingHint')}</div>`);
  if (comp.gmRule) out.push(`<div class="canon-note warn">${t('gmConflictShort')} ${tip('gmConflict')}</div>`);
  if (hd.version && !hd.ok) out.push(`<div class="canon-note warn">${t('unsupportedHorae')}: ${esc(hd.missing.join(', '))}</div>`);

  // ---- this chat
  const lib = listLibrary();
  const libRows = (mode: 'enable' | 'update' | 'none') => lib.map((e, i) => `<div class="canon-lib-row"><span class="canon-lib-name" title="${esc(e.file)}"><b>${esc(e.title)}</b> v${esc(e.version)} · ${Math.round(e.size / 1024)} KB</span>
      <button class="menu_button canon-btn" data-act="lib-view" data-i="${i}" title="${t('libViewTip')}">${t('libView')}</button>
      ${mode === 'update' ? `<button class="menu_button canon-btn" data-act="lib-update" data-i="${i}">${t('libUpdate')}</button>` : ''}
      ${mode === 'enable' ? `<button class="menu_button canon-btn" data-act="lib-enable" data-i="${i}" ${profileOk ? '' : 'disabled'}>${t('libEnable')}</button>` : ''}
      <button class="menu_button canon-btn" data-act="lib-del" data-i="${i}" title="${t('libDelete')}">✕</button></div>`).join('');
  const chat: string[] = [];
  chat.push(`<div class="canon-btns"><button type="button" class="menu_button canon-btn" data-act="guide" ${guideKey(H)?'':'disabled'}>新手教程</button>
    <label><input type="checkbox" data-set="guideOff" ${s.guideOff?'checked':''}> 关闭所有聊天的教程自动提示</label></div>`);
  chat.push('<div class="canon-btns"><button type="button" class="menu_button canon-btn" data-act="studio">世界线工作台</button><button type="button" class="menu_button canon-btn" data-act="bridge">角色卡兼容与变量桥接中心</button></div>');
  const wpBase = baseCardKey();
  if (wpBase) {
    const wpReg = getCardProfileRegistry(wpBase, s.worldProfiles);
    const wpActiveId = activeWorldProfileId();
    const wpLabel = formatProfileLabel(wpBase, wpActiveId, s.worldProfiles);
    const wpMulti = wpReg.profiles.length > 0 || wpActiveId !== DEFAULT_WORLD_PROFILE_ID;
    chat.push(`<div class="canon-frow canon-wp-row${wpMulti ? ' is-multi' : ''}"><span class="canon-lbl">世界观档案：<b class="canon-wp-name">${esc(wpLabel.name)}</b></span><button type="button" class="menu_button canon-btn canon-wp-btn" data-jump="profiles">管理 / 切换档案</button></div>`);
  }
  if (!H.chatId()) {
    chat.push(`<div class="canon-hint">${t('noChat')}</div>`);
    if (lib.length) chat.push(`<details class="canon-lib"><summary>${t('library')} (${lib.length}) ${tip('libraryTip')}</summary>${libRows('none')}</details>`);
  } else if (!camp) {
    chat.push(`<div class="canon-hint">${t('notBound')}</div>`);
    if (!profileOk) chat.push(`<div class="canon-note warn">${t('needProfileFirst')}</div>`);
    chat.push(`<div class="canon-lib"><div class="canon-lib-head">${t('library')} ${tip('libraryTip')}</div>${lib.length ? libRows('enable') : `<div class="canon-hint">${t('libEmpty')}</div>`}</div>`);
    chat.push(`<div class="canon-btns"><button class="menu_button" data-act="enable" ${profileOk ? '' : 'disabled'}>${t('enable')}</button></div>`);
  } else {
    chat.push(`<div class="canon-pack"><b>${esc(E.packInfo()?.title || '')}</b> <span>v${esc(camp.packVersion)}</span>${camp.enabled ? '' : ` <span class="canon-tag">${t('phase_disabled')}</span>`}</div>`);
    if (!profileOk) chat.push(`<div class="canon-note warn">${t('needProfileTurns')}</div>`);
    if (E.packMissing()) chat.push(`<div class="canon-note err">${t('packMissing')}</div><div class="canon-btns"><button class="menu_button" data-act="update">${t('packRelink')}</button></div>`);
    else if (E.packOutdated()) chat.push(`<div class="canon-note err">${t('packOutdated')}</div><div class="canon-btns"><button class="menu_button" data-act="update">${t('updatePack')}</button></div>`);
    const curPacing = currentPacing();
    const curLwMode = currentLivingWorldMode();
    const isEn = getLang() === 'en';
    chat.push(field(
      isEn ? 'Current chat narrative pacing' : '当前局叙事节奏',
      '',
      `<select class="text_pole" data-campaign-pacing aria-label="${isEn ? 'Current chat narrative pacing' : '当前局叙事节奏'}">${pacingOptionsHtml(curPacing, isEn)}</select>`,
      esc(isEn ? PACING_META[curPacing].descEn : PACING_META[curPacing].descZh),
    ));
    chat.push(field(
      isEn ? 'Current chat Living World' : '当前局活世界演化',
      '',
      `<select class="text_pole" data-campaign-living-world aria-label="${isEn ? 'Current chat Living World' : '当前局活世界演化'}">${livingWorldOptionsHtml(curLwMode, isEn)}</select>`,
      esc(isEn ? LIVING_WORLD_META[curLwMode].descEn : LIVING_WORLD_META[curLwMode].descZh),
    ));
    const btn = (act: string, label: string, tipKey: string, cls = '') => `<button class="menu_button ${cls}" data-act="${act}" title="${esc(t(tipKey))}">${label}</button>`;
    chat.push(`<div class="canon-btns">
      ${btn('graph', t('wlTitle'), 'graphCurrentNote')}${btn('inspect', t('inspect'), 'inspectTip')}</div>
      <div class="canon-btns">${btn('retry', t('retry'), 'retryTip')}${btn('rebuild', t('rebuild'), 'rebuildTip')}</div>
      <div class="canon-btns">${btn('export', t('exportBackup'), 'exportTip')}${btn('import', t('importBackup'), 'importTip')}${btn('update', t('updatePack'), 'updateTip')}</div>
      <div class="canon-btns">${btn('toggle', camp.enabled ? t('disable') : t('reenable'), 'toggleTip')}${btn('unbind', t('unbindShort'), 'unbindTip', 'canon-danger')}</div>`);
    if (lib.length) chat.push(`<details class="canon-lib"><summary>${t('library')} (${lib.length}) ${tip('libraryTip')}</summary>${libRows('update')}</details>`);
  }
  out.push(card(t('secChat'), 'secChatTip', chat.join('')));

  const category=(zh:string,en:string)=>out.push('<div class="canon-category">'+(getLang()==='en'?en:zh)+'</div>');
  category('连接与生成','Connection & generation');
  // ---- model and replies
  const defPacing = normalizePacing(s.narrativePacing);
  const defLwMode = normalizeLivingWorldMode(s.livingWorldMode);
  const settingsEn = getLang() === 'en';
  const vecCfg = normalizeVectorSettings(s.vectorRecall);
  const vecModelLabel = vecCfg.model || getVectorPreset(vecCfg.presetId).label;
  const vecRow = `<div class="canon-frow canon-vec-row${vecCfg.enabled ? ' is-on' : ''}"><span class="canon-lbl">${vecCfg.enabled
    ? `语义向量辅助召回：<b class="canon-vec-model">${esc(vecModelLabel)}</b>`
    : '语义向量辅助召回（可选）：<b>已关闭</b>'}</span><button type="button" class="menu_button canon-btn canon-vec-btn" data-act="vector-recall">配置</button></div>`;
  const tp = taskPresetSummary(s.taskPrePrompt);
  const presetRow = `<div class="canon-frow canon-preset-row${tp.enabled ? ' is-on' : ''}"><span class="canon-lbl canon-preset-label">后台分析前置预设（可选）：<b data-tp-summary>${esc(tp.text)}</b></span><button type="button" class="menu_button canon-btn canon-preset-btn" data-act="task-preset">配置</button></div>`;
  out.push(sectionCard('secModel', '', '<div class="canon-btns"><button class="menu_button canon-btn" type="button" data-act="prompts">提示词管理中心</button></div>' + vecRow + presetRow + profileField(s.taskProfileId || '') +
    field(
      settingsEn ? 'Default narrative pacing (new chats)' : '新局默认叙事节奏',
      '',
      `<select class="text_pole" data-set="narrativePacing" aria-label="${settingsEn ? 'Default narrative pacing' : '新局默认叙事节奏'}">${pacingOptionsHtml(defPacing, settingsEn)}</select>`,
      esc(settingsEn ? PACING_META[defPacing].descEn : PACING_META[defPacing].descZh),
    ) +
    field(
      settingsEn ? 'Default Living World mode (new chats)' : '新局默认活世界演化',
      '',
      `<select class="text_pole" data-set="livingWorldMode" aria-label="${settingsEn ? 'Default Living World mode' : '新局默认活世界演化'}">${livingWorldOptionsHtml(defLwMode, settingsEn)}</select>`,
      esc(settingsEn ? LIVING_WORLD_META[defLwMode].descEn : LIVING_WORLD_META[defLwMode].descZh),
    ) +
    check('factionBriefContext', s.factionBriefContext !== false, esc(t('settings.factionBriefContext')), 'settings.factionBriefContextHint') +
    check('mindPlans', (s as any).mindPlans !== false, t('mindPlans'), 'mindPlansTip') + ((s as any).mindPlans !== false ? mindField() : '') +
    field(t('replyLength'), 'replyLengthTip', `<input type="text" class="text_pole" data-set="replyLength" value="${esc(String(s.replyLength || ''))}" placeholder="${esc(t('replyLengthPlaceholder'))}">`, t('replyLengthShort')) +
    field(t('oocKeyword'), 'oocKeywordTip', `<input type="text" class="text_pole" data-set="oocKeyword" value="${esc(String(s.oocKeyword ?? 'OOC'))}" placeholder="OOC">`, t('oocKeywordShort')) +
    check('recordPanelTies',s.recordPanelTies!==false,t('recordPanelTies'),'recordPanelTiesTip') +
    field(t('affinityTags'), 'affinityTagsTip', `<input type="text" class="text_pole" data-set="affinityTags" maxlength="320" value="${esc(String(s.affinityTags ?? ''))}" placeholder="affinity">`, t('affinityTagsShort')) +
    check('notifyDone', s.notifyDone !== false, t('notifyDone'), 'notifyDoneTip') +
    (s.notifyDone !== false ? check('notifySound', s.notifySound !== false, t('notifySound'), 'notifySoundTip') + notifyNote() : '')));

  out.push(sectionCard('cpTitle', 'cpCardTip', copilotFields()));
  category('人物与剧情','Characters & story');
  // ---- the Persona as Canon reads it
  out.push(sectionCard('secPersona', '', check('ignorePersonaSections', !!s.ignorePersonaSections, t('ignorePersonaSections'), 'ignorePersonaSectionsTip') + check('quietDayJobs', s.quietDayJobs !== false, t('quietDayJobs'), 'quietDayJobsTip') + check('dangers', (s as any).dangers !== false, t('hoDangers'), 'hoDangersTip')));

  // ---- what the GM may write for the player character
  const pv = playerVoice((s as any).playerVoice);
  out.push(`<details class="canon-card canon-voice"${(s as any).voiceOpen ? ' open' : ''}><summary class="canon-card-title">${t('secVoice')} ${tip('secVoiceTip')} <span class="canon-sub">${esc(VOICE_KINDS.filter((k) => pv[k]).map((k) => t('voice_' + k)).join('、') || t('voiceNone'))}</span></summary>`
    + VOICE_KINDS.map((k) => check('voice:' + k, pv[k], t('voice_' + k), 'voice_' + k + 'Tip')).join('') + `<div class="canon-hint">${t('voiceHint')}</div>`
    + check('secretsReadable', (s as any).secretsReadable !== false, t('secretsReadable'), 'secretsReadableTip') + `</details>`);

  // ---- event log
  out.push(sectionCard('secEvents', '', check('ignoreFirstMessage', !!s.ignoreFirstMessage, t('ignoreFirstMessage'), 'ignoreFirstMessageTip') + check('sceneGrouping', !!s.sceneGrouping, t('sceneGrouping'), 'sceneGroupingTip') + check('followTrackerTime', s.followTrackerTime !== false, t('followHoraeTime'), 'followHoraeTimeTip')));

  // ---- advanced
  const adv = [num('maxRepairs', s.maxRepairs), num('maxOrdinaryPlanner', s.maxOrdinaryPlanner), check('forcedPlannerAttempt', !!s.forcedPlannerAttempt, t('adv_forcedPlannerAttempt'), 'adv_forcedPlannerAttemptTip'),
    num('budgetChars', s.budgetChars), num('horizonMinutes', s.horizonMinutes), num('taskTimeoutMs', s.taskTimeoutMs), num('draftTimeoutMs', s.draftTimeoutMs), num('taskTemperature', s.taskTemperature),
    `<div class="canon-frow canon-subhead"><b>${t('adv_combat')}</b> ${tip('adv_combatTip')}</div>`,
    num('combatMaxDepth', (s as any).combatMaxDepth ?? 3), num('combatFullDepth', (s as any).combatFullDepth ?? 2), num('combatBudgetChars', (s as any).combatBudgetChars ?? 9000),
    `<div class="canon-frow"><span class="canon-lbl">${t('hoLevel')} ${tip('hoLevelTip')}</span><select class="text_pole canon-small" data-set="dangerLevel">${['low', 'medium', 'high'].map((l) => `<option value="${l}" ${((s as any).dangerLevel || 'medium') === l ? 'selected' : ''}>${t('hoLevel_' + l)}</option>`).join('')}</select></div>`,
    check('debug', !!s.debug, t('debug'), 'debugTip'),
    `<div class="canon-frow"><span class="canon-lbl">${t('uiLang')}</span><select class="text_pole canon-small" data-set="uiLang"><option value="zh" ${s.uiLang !== 'en' ? 'selected' : ''}>中文</option><option value="en" ${s.uiLang === 'en' ? 'selected' : ''}>English</option></select></div>`];
  category('高级设置','Advanced');
  out.push(`<details class="canon-card canon-adv"><summary class="canon-card-title">${t('advanced')} <span class="canon-sub">${t('advancedShort')}</span></summary>${adv.join('')}</details>`);
  const expanded = [...body.querySelectorAll<HTMLDetailsElement>('details[data-section][open]')].map(x => x.dataset.section);
  const advanced = !!body.querySelector('.canon-adv[open]');
  const libOpen = !!body.querySelector('details.canon-lib[open]');
  // The development lab never receives the current chat, settings or credentials.
  if (!memoryBinding() && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    out.push('<details class="canon-note"><summary>世界织机 2.0 · 隔离试验</summary>' +
      '<p>仅供本机开发测试。先运行 npm run v2:lab，再打开码头样例。使用模拟请求，不读取当前聊天。</p>' +
      '<a href="http://127.0.0.1:18762/" target="_blank" rel="noopener noreferrer">打开记忆试验</a></details>');
  }
  body.innerHTML = out.join('');
  for (const section of body.querySelectorAll<HTMLDetailsElement>('details[data-section]')) {
    if (expanded.includes(section.dataset.section) || (section.dataset.section === 'secModel' && !profileOk)) section.open = true;
  }
  if (advanced) body.querySelector('.canon-adv')?.setAttribute('open','');
  if (libOpen) body.querySelector('details.canon-lib')?.setAttribute('open','');
}

/** An (i) icon; its text shows on hover, focus or tap (see installTips). */
function tip(key: string): string {
  return key ? `<span class="canon-info" tabindex="0" role="button" aria-label="${esc(t(key))}" data-tip="${esc(t(key))}"><i class="fa-solid fa-circle-info"></i></span>` : '';
}

function sectionCard(key: string, tipKey: string, inner: string): string {
  return `<details class="canon-card" data-section="${key}"><summary class="canon-card-title">${t(key)} ${tip(tipKey)}</summary>${inner}</details>`;
}

function card(title: string, tipKey: string, inner: string): string {
  return `<div class="canon-card"><div class="canon-card-title">${title} ${tip(tipKey)}</div>${inner}</div>`;
}

function field(label: string, tipKey: string, control: string, hint = ''): string {
  return `<div class="canon-field"><div class="canon-lbl">${label} ${tip(tipKey)}</div>${control}${hint ? `<div class="canon-hint">${hint}</div>` : ''}</div>`;
}

const CHROME_FLAG = 'chrome://flags/#unsafely-treat-insecure-origin-as-secure';

/** Why system notifications will not appear on this page, if they will not. */
function notifyNote(): string {
  if (!systemNotificationsAvailable()) {
    // chrome:// pages cannot be opened from a web page, so both values are one click to copy.
    const row = (label: string, value: string) => `<div class="canon-copyrow"><span>${esc(label)}</span><code>${esc(value)}</code><button class="menu_button canon-btn" data-act="copyValue" data-value="${esc(value)}">${t('copy')}</button></div>`;
    return `<div class="canon-note">${esc(t('notifyInsecure'))}${row(t('notifyFlagPage'), CHROME_FLAG)}${row(t('notifyFlagValue'), location.origin)}</div>`;
  }
  if (Notification.permission === 'denied') return `<div class="canon-note warn">${esc(t('notifyBlocked'))}</div>`;
  return '';
}

function check(key: string, on: boolean, label: string, tipKey: string): string {
  return `<div class="canon-frow"><label class="checkbox_label canon-check"><input type="checkbox" data-set="${key}" ${on ? 'checked' : ''}><span>${label}</span></label>${tip(tipKey)}</div>`;
}

function num(key: string, v: number) {
  return `<div class="canon-frow"><span class="canon-lbl">${t('adv_' + key)} ${tip('adv_' + key + 'Tip')}</span><input type="number" class="text_pole canon-small" data-set="${key}" value="${v}"></div>`;
}

function profileOptions(current:string){
  let profiles: { id: string; name: string; model?: string }[] = [];
  try { profiles = (ctx() as any).ConnectionManagerRequestService?.getSupportedProfiles?.() || []; } catch { profiles = []; }
  const missing = current && current !== CHAT_PROFILE && !profiles.some((p) => p.id === current);
  const opts = [`<option value="" ${current ? '' : 'selected'} disabled>${t('taskProfilePick')}</option>`]
    .concat(profiles.map((p) => `<option value="${esc(p.id)}" ${p.id === current ? 'selected' : ''}>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ''}</option>`))
    .concat(missing ? [`<option value="${esc(current)}" selected>⚠ ${esc(current)}</option>`] : [])
    .concat([`<option value="${CHAT_PROFILE}" ${current === CHAT_PROFILE ? 'selected' : ''}>${t('taskProfileSame')}</option>`]);
  return {profiles,opts:opts.join('')};
}
function profileField(current: string): string {
  const {profiles,opts}=profileOptions(current);
  const hint = !current ? `<div class="canon-hint warn">${profiles.length ? t('taskProfileMissing') : t('taskProfileNone')}</div>`
    : current === CHAT_PROFILE ? `<div class="canon-hint warn">${t('taskProfileSameWarn')}</div>` : `<div class="canon-hint">${t('taskProfileShort')}</div>`;
  const extra = String((getSettings() as any).taskExtraBody || '');
  const profileUsed = current && current !== CHAT_PROFILE;
  return `<div class="canon-field canon-profile${current ? '' : ' canon-required'}"><div class="canon-lbl">${t('taskProfile')} ${tip('taskProfileTip')}</div>
    <select class="text_pole" data-set="taskProfileId">${opts}</select>${hint}</div>
    ${profileUsed ? field(t('taskExtraBody'), 'taskExtraBodyTip', `<textarea class="text_pole canon-extra" rows="1" data-set="taskExtraBody" placeholder="venice_parameters: {disable_thinking: true}">${esc(extra)}</textarea>`, t('taskExtraBodyShort')) : ''}
    ${current ? backupField(profiles, current) : ''}`;
}

/** Connection for 角色盘算 ('' = the analysis connection). */
function mindField(): string {
  const cur = String((getSettings() as any).mindProfileId || '');
  let profiles: { id: string; name: string; model?: string }[] = [];
  try { profiles = (ctx() as any).ConnectionManagerRequestService?.getSupportedProfiles?.() || []; } catch { profiles = []; }
  const missing = cur && !profiles.some((p) => p.id === cur);
  const opts = [`<option value="" ${cur ? '' : 'selected'}>${t('mindProfileSame')}</option>`]
    .concat(profiles.map((p) => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ''}</option>`))
    .concat(missing ? [`<option value="${esc(cur)}" selected>⚠ ${esc(cur)}</option>`] : []);
  return field(t('mindProfile'), 'mindProfileTip', `<select class="text_pole" data-set="mindProfileId">${opts.join('')}</select>`, t('mindProfileShort'));
}

/** Backup analysis connection: answers a task the main connection blocks, refuses or leaves empty. */
function backupField(profiles: { id: string; name: string; model?: string }[], main: string): string {
  const s = getSettings() as any;
  const cur = String(s.taskBackupProfileId || '');
  const missing = cur && !profiles.some((p) => p.id === cur);
  const opts = [`<option value="" ${cur ? '' : 'selected'}>${t('taskBackupNone')}</option>`]
    .concat(profiles.filter((p) => p.id !== main).map((p) => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ''}</option>`))
    .concat(missing ? [`<option value="${esc(cur)}" selected>⚠ ${esc(cur)}</option>`] : []);
  return field(t('taskBackup'), 'taskBackupTip', `<select class="text_pole" data-set="taskBackupProfileId">${opts.join('')}</select>`, t('taskBackupShort')) +
    (cur ? field(t('taskBackupExtraBody'), 'taskExtraBodyTip', `<textarea class="text_pole canon-extra" rows="1" data-set="taskBackupExtraBody" placeholder="venice_parameters: {disable_thinking: true}">${esc(String(s.taskBackupExtraBody || ''))}</textarea>`, t('taskExtraBodyShort')) : '');
}

let tipEl: HTMLElement | null = null;
let tipFor: HTMLElement | null = null;
/** One floating tooltip for every (i) icon: hover or keyboard focus shows it, a tap toggles it. */
function installTips() {
  if (tipEl) return;
  tipEl = document.createElement('div');
  tipEl.className = 'canon-tip';
  tipEl.style.display = 'none';
  document.body.appendChild(tipEl);
  const show = (el: HTMLElement) => {
    tipFor = el;
    tipEl!.textContent = el.dataset.tip || '';
    tipEl!.style.display = 'block';
    const r = el.getBoundingClientRect(), w = tipEl!.offsetWidth, h = tipEl!.offsetHeight;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? r.top - h - 6 : r.bottom + 6;
    tipEl!.style.left = `${left}px`;
    tipEl!.style.top = `${Math.max(8, top)}px`;
  };
  const hide = () => { tipFor = null; tipEl!.style.display = 'none'; };
  const icon = (ev: Event) => (ev.target as HTMLElement | null)?.closest?.('.canon-info') as HTMLElement | null;
  document.addEventListener('mouseover', (ev) => { const el = icon(ev); if (el) show(el); });
  document.addEventListener('mouseout', (ev) => { if (icon(ev) && tipFor && !tipFor.contains(document.activeElement)) hide(); });
  document.addEventListener('focusin', (ev) => { const el = icon(ev); if (el) show(el); });
  document.addEventListener('focusout', (ev) => { if (icon(ev)) hide(); });
  document.addEventListener('click', (ev) => {
    const el = icon(ev);
    if (el) { ev.preventDefault(); ev.stopPropagation(); if (tipFor === el && tipEl!.style.display === 'block') hide(); else show(el); }
    else if (tipFor) hide();
  }, true);
  window.addEventListener('scroll', hide, true);
}

let fileMode: 'enable' | 'import' | 'update' = 'enable';
async function onSettingsClick(ev: Event) {
  const jumpBtn = (ev.target as HTMLElement).closest('[data-jump]') as HTMLElement | null;
  if (jumpBtn) {
    const jump = jumpBtn.dataset.jump;
    if (jump === 'profiles') {
      void openWorldProfilesDialog().catch((err) => reportError('world-profiles', err));
      return;
    }
  }
  const b = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!b) return;
  const act = b.dataset.act;
  const file = document.getElementById('canon-engine-file') as HTMLInputElement;
  const libEntry = (): LibraryEntry | undefined => listLibrary()[Number(b.dataset.i)];
  try {
    if (act === 'prompts') { openPrompts(H,E,getSettings); return; }
    if (act === 'studio') { studio(); return; }
    if (act === 'guide') { guide?.open(); return; }
    if (act === 'bridge') { openCardBridge(H,E,getSettings,refreshUi); return; }
    if (act === 'vector-recall') { openVectorPanel(); return; }
    if (act === 'task-preset') { openTaskPresetPanel(); return; }
    if (act === 'copyValue') { if (await copyText(b.dataset.value || '')) b.textContent = t('copied'); return; }
    if (act === 'copilot-open') { showCopilot(); return; }
    if (act === 'enable' || act === 'import' || act === 'update') {
      if (!H.chatId()) { toast('error', t('noChat')); return; }
      if (H.isGroup()) { toast('error', t('groupUnsupported')); return; }
      fileMode = act as typeof fileMode;
      file.value = '';
      file.click();
    } else if (act === 'lib-enable' || act === 'lib-update') {
      const e = libEntry(); if (!e) return;
      if (!H.chatId()) { toast('error', t('noChat')); return; }
      if (H.isGroup()) { toast('error', t('groupUnsupported')); return; }
      const text = await loadFromLibrary(e);
      if (act === 'lib-enable') openBindWizard(text); else await updateOrRelink(text);
    } else if (act === 'lib-view') {
      const e = libEntry(); if (!e) return;
      const rawText = await loadFromLibrary(e);
      const r = validatePackText(rawText);
      if (!r.ok || !r.loaded) {
        const errors = r.errors.map(x => x.path + ' ' + x.message);
        const at = Date.now();
        toast('error', `${t('validation')}: ${t('failed')} — ${errors.slice(0, 3).join('; ')}`, () =>
          diagnosticReport({ status: 'error', errorKind: 'invalid_pack', reason: errors.join('\n'), at }, 'pack'));
        return;
      }
      packPreview = { label: `${e.title} v${e.version}`, pack: r.loaded, origin: parseOriginLabel(r.loaded.pack.calendar.origin_label), text: rawText };
      openGraph();
    } else if (act === 'lib-del') {
      const e = libEntry(); if (!e) return;
      if (!await confirmDialog(`${t('libDelete')}: ${e.title} v${e.version}?${E.campaign()?.packHash === e.hash ? '\n\n' + t('libDeleteInUse') : '\n\n' + t('libDeleteOther')}`, t('libDelete'))) return;
      await removeFromLibrary(e);
    } else if (act === 'graph') openGraph();
    else if (act === 'inspect') toggleInspector(true);
    else if (act === 'rebuild') { await E.reconcile('manual_rebuild'); toast('info', 'OK'); }
    else if (act === 'retry') await E.retry();
    else if (act === 'export') {
      if (!await confirmDialog(t('backupWarning'), '导出备份')) return;
      download(`canon-backup-${(H.chatId() || 'chat').replace(/[^\w.-]+/g, '_')}.json`, E.exportBackup());
    } else if (act === 'toggle') { const c = E.campaign(); if (c) await E.setEnabled(!c.enabled); }
    else if (act === 'unbind') {
      if (!await confirmDialog(t('unbind') + '?', t('unbind'))) return;
      H.setCampaign(null);
      await H.save();
    }
  } catch (e) {
    reportError('settings', e);
  }
  refreshUi();
}

async function onSettingsChange(ev: Event) {
  const tgt = ev.target as HTMLInputElement;
  if (tgt.dataset.campaignPacing !== undefined) {
    if (!E.campaign() || typeof E.setPacing !== 'function') return;
    const next = normalizePacing(tgt.value);
    tgt.disabled = true;
    try {
      await E.setPacing(next);
    } catch (err) {
      reportError('pacing', err);
    } finally {
      tgt.disabled = false;
    }
    const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
    if (hub?.open) renderHubContent(hub);
    refreshUi();
    return;
  }
  if (tgt.dataset.campaignLivingWorld !== undefined) {
    if (!E.campaign() || typeof E.setLivingWorldMode !== 'function') return;
    const next = normalizeLivingWorldMode(tgt.value);
    tgt.disabled = true;
    try {
      await E.setLivingWorldMode(next);
    } catch (err) {
      reportError('living-world', err);
    } finally {
      tgt.disabled = false;
    }
    const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
    if (hub?.open) renderHubContent(hub);
    refreshUi();
    return;
  }
  const key = tgt.dataset.set;
  if (!key) return;
  const s = getSettings() as any;
  if (key.startsWith('voice:')) {
    s.playerVoice = { ...playerVoice(s.playerVoice), [key.slice(6)]: tgt.checked };
    s.voiceOpen = true;
    applyLocal(E,H,s);
    ctx().saveSettingsDebounced?.();
    refreshUi();
    return;
  }
  s[key] = key === 'narrativePacing'
    ? normalizePacing(tgt.value)
    : key === 'livingWorldMode'
      ? normalizeLivingWorldMode(tgt.value)
      : tgt.type === 'checkbox' ? tgt.checked : tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA' || tgt.type === 'text' ? tgt.value : Number(tgt.value);
  if (key === 'uiLang') setLang(tgt.value === 'en' ? 'en' : 'zh');
  if (key === 'notifyDone' && tgt.checked) primeNotifications(); // the click is the user gesture permission prompts want
  applyLocal(E,H,s);
  ctx().saveSettingsDebounced?.();
  // the first message counts as story again, or no longer: the bound chat is read again
  if (key === 'ignoreFirstMessage' && E.campaign()) { E.sourceChanged('settings'); void E.reconcile('ignore_first_message').catch(() => {}).finally(() => refreshUi()); }
  refreshUi();
}

async function onFileChosen(fi: HTMLInputElement) {
  const f = fi.files?.[0];
  if (!f) return;
  try {
    const text = await f.text();
    if (fileMode === 'import') {
      const r = await E.importBackup(text);
      toast('info', `${r.matchedMessages}/${r.total}`);
    } else {
      // Keep valid packs in the library so later chats can pick them without re-uploading.
      const p = E.previewPack(text);
      if (p.ok && p.summary) {
        try { await saveToLibrary(text, p.summary); } catch (e) { toast('warning', (e as Error).message); }
      }
      if (fileMode === 'enable') openBindWizard(text); else await updateOrRelink(text);
    }
  } catch (e) {
    reportError('pack', e);
  } finally {
    fi.value = '';
    refreshUi();
  }
}

// ---------------------------------------------------------------------------------------------
function modal(html: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'canon-modal-backdrop';
  el.innerHTML = `<div class="canon-modal">${html}</div>`;
  document.body.appendChild(el);
  el.addEventListener('click', (ev) => { if ((ev.target as HTMLElement).closest('[data-close]')) el.remove(); });
  return el;
}

function openBindWizard(text: string) {
  guide?.cancel();
  const intendedChat=H.chatId(),intendedCard=guideKey(H);
  const p = E.previewPack(text);
  const chatLen = chatSize();
  const existing = chatLen > 1;
  const horae = H.sceneTracker?.status().scene;
  if (!p.ok || !p.summary) {
    modal(`<h3>${t('wizardTitle')}</h3><div class="canon-note err">${t('validation')}: ${t('failed')}</div><ul class="canon-list">${p.errors.slice(0, 40).map((e) => `<li><code>${esc(e.path)}</code> ${esc(e.message)}</li>`).join('')}</ul><button class="menu_button" data-close>${t('close')}</button>`);
    return;
  }
  const S = p.summary;
  // Default: the pack's day-0 date (from its calendar label) and day 0 08:00 when covered.
  const origin0 = parseOriginLabel(S.originLabel);
  const covStart = parseCoverageStart(S.coverage);
  const defTick = covStart <= 480 ? 480 : covStart;
  const startDefault = formatTick(defTick, origin0).replace(/ \(D-?\d+\)$/, '');
  const originDefault = origin0 ? `${origin0.y}-${String(origin0.m).padStart(2, '0')}-${String(origin0.d).padStart(2, '0')}` : '';
  const evOptions = E.previewEvents(text).map((e) => `<option value="${e.lo - 1}">${esc(e.title)} (${esc(formatTick(e.lo, origin0))})</option>`).join('');
  const wpBase = baseCardKey();
  const initialReg = wpBase ? getCardProfileRegistry(wpBase, getSettings().worldProfiles) : { version: 1 as const, profiles: [] };
  const initialActiveWpId = wpBase ? activeWorldProfileId() : DEFAULT_WORLD_PROFILE_ID;
  const initialWpLabel = wpBase ? formatProfileLabel(wpBase, initialActiveWpId, getSettings().worldProfiles) : null;
  const showInitialWp = !!wpBase && (initialReg.profiles.length > 0 || initialActiveWpId !== DEFAULT_WORLD_PROFILE_ID);
  const el = modal(`<h3>${t('wizardTitle')}</h3>
    <div><b>${esc(S.title)}</b> v${esc(S.version)} <small>(${esc(S.packId)}, ${esc(S.hash.slice(0, 12))})</small></div>
    <div>${t('validation')}: <b>${t('ok')}</b> · ${t('coverage')}: ${esc(S.coverage)} · ${t('hardCount')}: ${S.hardCount}</div>
    <div class="canon-note canon-bind-profile"${showInitialWp && initialWpLabel ? '' : ' hidden'}>${showInitialWp && initialWpLabel ? `当前世界观档案：<b>${esc(initialWpLabel.name)}</b>` : ''}</div>
    ${p.warnings.length ? `<details><summary>${t('warnings')} (${p.warnings.length})</summary><ul class="canon-list">${p.warnings.map((w) => `<li>${esc(w.path)} ${esc(w.message)}</li>`).join('')}</ul></details>` : ''}
    ${horae && (horae.date || horae.time) ? `<div class="canon-note">${t('horaeDetected')}: ${esc(horae.date || '')} ${esc(horae.time || '')} ${esc(horae.location || '')}</div>` : ''}
    ${existing ? `<div class="canon-note">${t('existingChat')}</div>` : ''}
    <div class="canon-note warn">${esc(intendedChat)} · ${chatLen} 条消息。确认后会写入本局。${existing?'如有玩家人设，将先让模型读取人设，再分析旧消息，可能产生多次模型费用。':''}开局时间按第一段剧情填写。</div>
    <div class="canon-note warn canon-multiworld-hint" hidden></div>
    <label>${t('startTime')} <input class="text_pole canon-start" value="${esc(startDefault)}" placeholder="${esc(t('startPlaceholder'))}"></label>
    <label>${t('startBefore')} <select class="canon-start-ev"><option value="">—</option>${evOptions}</select></label>
    <label>${t('originDate')} <input class="text_pole canon-origin" placeholder="YYYY-MM-DD" value="${esc(originDefault)}"></label>
    ${S.originLabel ? `<div class="canon-note">${t('packOrigin')}: ${esc(S.originLabel)}</div>` : ''}
    <div class="canon-row"><button class="menu_button canon-confirm">${t('confirmBind')}</button><button class="menu_button" data-close>${t('close')}</button></div>
    <div class="canon-wizard-status"></div>`);
  el.id='ce-binding';
  const bindProfileEl = el.querySelector<HTMLElement>('.canon-bind-profile');
  const syncBindProfile = () => {
    if (!bindProfileEl || !el.isConnected) return;
    const baseNow = baseCardKey();
    if (!baseNow) { bindProfileEl.hidden = true; return; }
    const regNow = getCardProfileRegistry(baseNow, getSettings().worldProfiles);
    const activeNow = activeWorldProfileId();
    const labelNow = formatProfileLabel(baseNow, activeNow, getSettings().worldProfiles);
    if (regNow.profiles.length > 0 || activeNow !== DEFAULT_WORLD_PROFILE_ID) {
      bindProfileEl.innerHTML = `当前世界观档案：<b>${esc(labelNow.name)}</b>`;
      bindProfileEl.hidden = false;
    } else {
      bindProfileEl.innerHTML = '';
      bindProfileEl.hidden = true;
    }
  };
  const mwHintEl = el.querySelector<HTMLElement>('.canon-multiworld-hint');
  let cachedMounted: Awaited<ReturnType<typeof loadMountedLoreEntries>> | null = null;
  void (async () => {
    try {
      const loaded = await loadMountedLoreEntries();
      if (!el.isConnected || H.chatId() !== intendedChat || guideKey(H) !== intendedCard) return;
      cachedMounted = loaded;
      const baseNow = baseCardKey();
      const regNow = baseNow ? getCardProfileRegistry(baseNow, getSettings().worldProfiles) : { version: 1 as const, profiles: [] };
      const hint = detectMultiWorldCardHint({
        profileCount: regNow.profiles.length + 1,
        entries: loaded.items.map((item) => ({ title: item.title, enabled: !item.sourceDisabled })),
      });
      if (hint.likelyMultiWorld && mwHintEl) {
        mwHintEl.innerHTML = `<span>检测到此角色卡可能包含多世界观或大量停用分支条目：建议先在开场完成世界/MOD 选择，再确认对应的世界观档案后启用。</span><button type="button" class="menu_button canon-btn" data-jump="profiles">切换 / 管理世界观档案</button>`;
        mwHintEl.hidden = false;
      }
    } catch {
      /* 0-cost hint check must never block binding */
    }
  })();
  el.addEventListener('click', (ev) => {
    const jb = (ev.target as HTMLElement).closest('[data-jump]') as HTMLElement | null;
    if (jb && jb.dataset.jump === 'profiles') {
      void openWorldProfilesDialog({ onChanged: syncBindProfile }).catch((err) => reportError('world-profiles', err));
    }
  });
  el.querySelector('.canon-start-ev')!.addEventListener('change', (ev) => {
    const v = (ev.target as HTMLSelectElement).value;
    if (!v) return;
    const om = (el.querySelector('.canon-origin') as HTMLInputElement).value.trim().match(/^(\d{1,6})-(\d{1,2})-(\d{1,2})$/);
    const og = om ? { y: Number(om[1]), m: Number(om[2]), d: Number(om[3]) } : null;
    (el.querySelector('.canon-start') as HTMLInputElement).value = formatTick(Number(v), og).replace(/ \(D-?\d+\)$/, '');
  });
  el.querySelector('.canon-confirm')!.addEventListener('click', async () => {
    if(!el.isConnected||H.chatId()!==intendedChat||guideKey(H)!==intendedCard||H.getCampaign()){
      el.remove();toast('warning','当前聊天或绑定已变化，请重新打开启用向导。');return;
    }
    const o = (el.querySelector('.canon-origin') as HTMLInputElement).value.trim().match(/^(\d{1,6})-(\d{1,2})-(\d{1,2})$/);
    const startRaw = (el.querySelector('.canon-start') as HTMLInputElement).value;
    if (origin0 && o && (Number(o[1]) !== origin0.y || Number(o[2]) !== origin0.m || Number(o[3]) !== origin0.d) && !await confirmDialog(t('originMismatch'), '确认基准日期')) return;
    const startTick = parseTickLabel(startRaw) ?? parseDateLabel(startRaw, o ? { y: Number(o[1]), m: Number(o[2]), d: Number(o[3]) } : null);
    const status = el.querySelector('.canon-wizard-status') as HTMLElement;
    if (startTick === null) { status.innerHTML = `<div class="canon-note err">${t('startTime')}?</div>`; return; }
    try {
      el.querySelector<HTMLButtonElement>('.canon-confirm')!.disabled=true;
      status.textContent = t('rebuilding');
      const resolvedProfileId = activeWorldProfileId();
      let worldBaseline: WorldbookBaseline | undefined;
      try {
        const owner = account();
        const effKey = cardKey(resolvedProfileId);
        if (owner && effKey) {
          const periodState = await readCardPeriodState(owner, effKey);
          worldBaseline = sanitizeWorldbookBaseline(periodState?.worldBaseline);
        }
      } catch {
        worldBaseline = undefined;
      }
      if (!worldBaseline) {
        try {
          const loaded = cachedMounted ?? (await loadMountedLoreEntries());
          if (loaded.books.length > 0 || loaded.items.length > 0) {
            worldBaseline = buildWorldbookBaseline({
              profileId: resolvedProfileId,
              books: loaded.books.map((b) => b.name),
              includeDisabled: false,
              extractInitVar: false,
              entries: loaded.items.map((item) => ({
                book: item.book,
                uid: item.uid,
                title: item.title,
                keys: item.keys,
                content: item.content,
                enabled: !item.sourceDisabled,
              })),
            });
          }
        } catch {
          worldBaseline = undefined;
        }
      }
      if(!el.isConnected||H.chatId()!==intendedChat||guideKey(H)!==intendedCard||H.getCampaign()){
        el.remove();toast('warning','当前聊天或绑定已变化，请重新打开启用向导。');return;
      }
      const res = await E.bind(text, {
        startTick,
        originDate: o ? { y: Number(o[1]), m: Number(o[2]), d: Number(o[3]) } : null,
        mode: existing ? 'existing' : 'new',
        ...(resolvedProfileId !== DEFAULT_WORLD_PROFILE_ID ? { worldProfileId: resolvedProfileId } : {}),
        ...(worldBaseline ? { worldBaseline } : {}),
      });
      if(H.chatId()!==intendedChat||guideKey(H)!==intendedCard)return;
      getLock()?.setCampaign(E.campaign()!.sessionId);
      await E.reconcile('binding');
      if(H.chatId()!==intendedChat||guideKey(H)!==intendedCard)return;
      const insp = E.inspector(false);
      const camp = E.campaign()!;
      el.querySelector('.canon-modal')!.innerHTML = `<h3>${t('bindingSummary')}</h3>
        <div>${t('startTime')}: ${esc(camp.binding.startLabel)} · ${esc(E.packInfo()?.packId || '')}@${esc(camp.packVersion)}</div>
        <div>${t('examined')}: ${camp.manifest.length} / ${res.examined}</div>
        <div>${t('deviations')}: ${insp?.deviations.length ? insp.deviations.map((d) => esc(`${d.title}: ${d.disposition}`)).join('; ') : '—'}</div>
        <div>${t('unresolved')}: ${[...res.unresolved, camp.recoveryState.status !== 'ok' ? camp.recoveryState.reason : ''].filter(Boolean).map(esc).join('; ') || '—'}</div>
        <div class="canon-row">${E.playerIdentityView()?.candidates.some(p=>p.matched)?'<button class="menu_button canon-identify">核对与玩家同名的人物</button>':''}<button class="menu_button" data-close>${t('keep')}</button><button class="menu_button canon-follow">保留并继续教程</button><button class="menu_button canon-undo">${t('undoBind')}</button></div>`;
      el.querySelector('.canon-identify')?.addEventListener('click',()=>{if(E.campaign()===camp)openPlayerIdentity(E);});
      el.querySelector('.canon-follow')!.addEventListener('click',()=>{el.remove();guide?.open(4);});
      el.querySelector('.canon-undo')!.addEventListener('click', async () => { H.setCampaign(null); await H.save(); el.remove(); refreshUi(); });
    } catch (e) {
      const confirm=el.querySelector<HTMLButtonElement>('.canon-confirm');
      if(confirm&&!H.getCampaign())confirm.disabled=false;
      status.innerHTML = `<div class="canon-note err">${esc((e as Error).message)}</div>`;
    }
    refreshUi();
  });
}

function parseCoverageStart(cov: string): number {
  const m = cov.split('–')[0].trim();
  return parseTickLabel(m) ?? 0;
}

type PackUpdateMeta = { profileId?: string; baseline?: WorldbookBaseline };

function toEnginePackUpdateOpts(meta?: PackUpdateMeta): { worldProfileId?: string; worldBaseline?: WorldbookBaseline } | undefined {
  if (!meta) return undefined;
  const out: { worldProfileId?: string; worldBaseline?: WorldbookBaseline } = {};
  if (meta.profileId !== undefined) out.worldProfileId = meta.profileId === DEFAULT_WORLD_PROFILE_ID ? undefined : meta.profileId;
  if (meta.baseline !== undefined) out.worldBaseline = meta.baseline;
  return Object.keys(out).length ? out : undefined;
}

/** 更新历史包 with the chat's own pack (same hash) while it is missing from the library reconnects it; anything else
 *  is a pack update. */
async function updateOrRelink(text: string, meta?: PackUpdateMeta) {
  const c = E.campaign();
  const p = E.previewPack(text);
  if (c && p.ok && p.summary?.hash === c.packHash) {
    const syncMeta = async () => {
      let updated = false;
      if (meta?.baseline) {
        await E.setWorldBaseline(meta.baseline);
        updated = true;
      }
      if (meta?.profileId !== undefined) {
        const nextPid = meta.profileId === DEFAULT_WORLD_PROFILE_ID ? undefined : meta.profileId;
        if ((c.worldProfileId || undefined) !== nextPid) {
          await E.setWorldProfile(nextPid);
          updated = true;
        }
      }
      return updated;
    };
    if (E.packMissing()) {
      await E.relinkPack(text);
      const updated = await syncMeta();
      toast('info', t('packRelinked'));
      if (updated) refreshUi();
    } else {
      const updated = await syncMeta();
      toast('info', updated ? '资料包内容无变动，已更新本局世界书基线与档案关联。' : t('packSame'));
      if (updated) refreshUi();
    }
    return;
  }
  if (E.packMissing()) { toast('error', t('packMissingOther')); return; }
  openUpdateWizard(text, meta);
}

function openUpdateWizard(text: string, meta?: PackUpdateMeta) {
  const d = E.diffPack(text);
  if (!d.ok) { modal(`<div class="canon-note err">${d.errors.map((e) => esc(e.message)).join('<br>')}</div><button class="menu_button" data-close>${t('close')}</button>`); return; }
  const entityLine = d.entityDelta
    ? `<div>实体：${d.entityDelta.before} → ${d.entityDelta.after}（+${d.entityDelta.added} / -${d.entityDelta.removed}）</div>`
    : '';
  const relationLine = d.relationDelta
    ? `<div>关系：${d.relationDelta.before} → ${d.relationDelta.after}</div>`
    : '';
  const el = modal(`<h3>${t('updatePack')}</h3><div class="canon-note">${t('updatePreview')}</div>
    <div class="canon-note">未变楼层 0 费用命中缓存；仅当改版推翻了已发生楼层引用的事实时可能触发局部定向复核。</div>
    ${entityLine}${relationLine}
    <div>changed: ${esc(d.changed.join(', ') || '—')}</div><div>deleted: ${esc(d.deleted.join(', ') || '—')}</div><div>added: ${esc(d.added.join(', ') || '—')}</div>
    <div><b>HARD contract changes:</b> ${esc(d.hardChanged.join(', ') || '—')}</div>
    <div class="canon-row"><button class="menu_button canon-exp">${t('exportBackup')}</button><button class="menu_button canon-apply" disabled>${t('applyUpdate')}</button><button class="menu_button" data-close>${t('close')}</button></div>`);
  el.querySelector('.canon-exp')!.addEventListener('click', () => {
    download(`canon-backup-before-update-${Date.now()}.json`, E.exportBackup());
    (el.querySelector('.canon-apply') as HTMLButtonElement).disabled = false;
  });
  el.querySelector('.canon-apply')!.addEventListener('click', async () => {
    try { await E.applyPackUpdate(text, toEnginePackUpdateOpts(meta)); el.remove(); } catch (e) { reportError('pack', e); }
    refreshUi();
  });
}

async function hasActiveProfileJob(derivedSpace: string): Promise<boolean> {
  if (!memoryBinding() || !derivedSpace) return false;
  try {
    const resp = await fetch('/api/plugins/canon-memory/jobs', {
      method: 'POST',
      headers: ctx().getRequestHeaders?.() ?? { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ space: derivedSpace, action: 'status' }),
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    const phase = String(data?.job?.phase || '');
    return ['running', 'pausing', 'cancelling', 'paused'].includes(phase);
  } catch {
    return false;
  }
}

async function pushProfilesToBaseFocus(baseCard: string, registry: CardWorldProfileRegistry): Promise<void> {
  const binding = memoryBinding();
  const owner = account();
  if (!binding || !owner || !baseCard) return;
  let sync: Awaited<ReturnType<typeof openSync>> | undefined;
  try {
    sync = await openSync(owner, baseCard, binding);
  } catch {
    sync = undefined;
  }
  try {
    const canSync = !!(sync && !sync.warning && !sync.card.blocked && sync.card.manifest);
    await updateCardPeriodState(
      owner,
      baseCard,
      { worldProfiles: registry.profiles.length > 0 ? registry : null },
      {
        beforeEdit: () => (canSync ? sync!.beforeEdit([]) : Promise.resolve()),
        syncSave: (state) => (canSync ? sync!.save({ focus: state }) : Promise.resolve()),
      },
    );
  } catch {
    /* best-effort focus sync: local settings already persisted */
  } finally {
    sync?.destroy();
  }
}

async function mergeProfilesWithBaseFocus(baseCard: string, localReg: CardWorldProfileRegistry): Promise<{ merged: CardWorldProfileRegistry; changedLocal: boolean }> {
  const binding = memoryBinding();
  const owner = account();
  if (!binding || !owner || !baseCard) return { merged: localReg, changedLocal: false };
  let sync: Awaited<ReturnType<typeof openSync>> | undefined;
  try {
    sync = await openSync(owner, baseCard, binding);
  } catch {
    sync = undefined;
  }
  try {
    const canSync = !!(sync && !sync.warning && !sync.card.blocked && sync.card.manifest);
    const res = await syncWorldProfilesWithFocus({
      owner,
      baseCard,
      localRegistry: localReg,
      beforeEdit: () => (canSync ? sync!.beforeEdit([]) : Promise.resolve()),
      syncSave: (state) => (canSync ? sync!.save({ focus: state }) : Promise.resolve()),
    });
    return { merged: res.merged, changedLocal: res.changedLocal };
  } catch {
    return { merged: localReg, changedLocal: false };
  } finally {
    sync?.destroy();
  }
}

/** Standalone zero-native-dialog World Profile manager for multi-world / MOD character cards. */
export async function openWorldProfilesDialog(opts?: { onChanged?: () => void }): Promise<void> {
  if (document.getElementById('ce-world-profiles')) return;
  ensureFeedbackStyle();
  const baseCard = baseCardKey();
  const intendedChat = H?.chatId?.() || '';
  const ch = ctx()?.characters?.[ctx()?.characterId];
  const cardTitle = String(ch?.name || ctx()?.name2 || '').trim();

  const dialog = document.createElement('dialog');
  dialog.id = 'ce-world-profiles';
  dialog.setAttribute('aria-label', '世界观档案管理');
  dialog.setAttribute('aria-labelledby', 'wp-title');
  dialog.innerHTML = `<header>
    ${symbol('graph')}
    <div class="wp-head-title">
      <b id="wp-title">世界观档案管理</b>
      ${cardTitle ? `<small class="wp-card-sub">${esc(cardTitle)}</small>` : ''}
    </div>
    <button type="button" class="wp-close" data-wp="close" aria-label="关闭世界观档案管理">${symbol('close')}</button>
  </header>
  <main class="wp-main"></main>
  <div class="wp-status" role="status"></div>
  <footer>
    <button type="button" class="wp-btn" data-wp="close">关闭</button>
  </footer>`;

  const main = dialog.querySelector<HTMLElement>('.wp-main')!;
  const statusEl = dialog.querySelector<HTMLElement>('.wp-status')!;

  let busy = false;
  let disposed = false;
  let mutatedLocally = false;
  let editingId: string | null = null;
  let renameDraftName = '';
  let renameDraftNote = '';
  let pendingSwitchId: string | null = null;
  let pendingDeleteId: string | null = null;
  let createDraftName = '';
  let createDraftNote = '';
  let recoverDraftName = '';
  let inlineErr: { scope: 'create' | 'rename' | 'switch' | 'delete' | 'recover'; message: string } | null = null;

  const setStatus = (msg: string, isError = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle('is-error', isError);
  };

  const notifyChanged = () => {
    const hub = document.querySelector<HTMLDialogElement>('#ce-hub');
    if (hub?.open) renderHubContent(hub);
    refreshUi();
    opts?.onChanged?.();
  };

  const closeDialog = () => {
    if (busy) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else {
      disposed = true;
      dialog.remove();
    }
  };

  dialog.oncancel = (ev) => {
    if (busy) ev.preventDefault();
  };
  dialog.onclose = () => {
    disposed = true;
    dialog.remove();
  };
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog && !busy) closeDialog();
  });

  const render = () => {
    if (disposed) return;
    if (!baseCard) {
      main.innerHTML = '<p class="wp-empty">请在单人角色卡中管理世界观档案（群聊或未打开角色卡暂不支持）。</p>';
      return;
    }
    const camp = E?.campaign?.() ?? null;
    const allRegs = getSettings?.()?.worldProfiles;
    const profiles = listCardProfiles(baseCard, allRegs);
    const activeId = resolveActiveProfileId({
      baseCardKey: baseCard,
      boundCampaign: camp,
      registries: allRegs,
    });
    const boundId = camp ? (camp.worldProfileId || DEFAULT_WORLD_PROFILE_ID) : null;
    const rawBoundId = camp?.worldProfileId;
    const boundLabel = rawBoundId ? formatProfileLabel(baseCard, rawBoundId, allRegs) : null;
    if (rawBoundId && boundLabel?.missingFromRegistry && !recoverDraftName) {
      recoverDraftName = boundLabel.name;
    }

    const missingHtml = rawBoundId && boundLabel?.missingFromRegistry
      ? `<section class="wp-missing-banner" role="alert">
          <div class="wp-missing-text">
            <strong>本局绑定了尚未收录的世界观档案</strong>
            <p>档案标识 <code>${esc(rawBoundId)}</code> 未出现在本机档案表（可能来自跨设备同步）。补录后可正常命名、切换与管理。</p>
          </div>
          <div class="wp-missing-form">
            <input type="text" id="wp-recover-name" class="wp-input" maxlength="48" value="${esc(recoverDraftName)}" placeholder="输入补录后的档案名称" aria-label="补录档案名称">
            <button type="button" class="wp-btn wp-primary" data-wp="recover" data-id="${esc(rawBoundId)}" ${busy ? 'disabled' : ''}>补录到本机档案表</button>
          </div>
        </section>`
      : '';

    const listHtml = profiles.map((p) => {
      const isActive = p.id === activeId;
      const isBound = !!boundId && p.id === boundId;
      const isRenaming = !p.isDefault && editingId === p.id;
      const isConfirmSwitch = !!camp && pendingSwitchId === p.id;
      const isConfirmDelete = !p.isDefault && pendingDeleteId === p.id;
      const deleteBlockedBound = isBound;
      const deleteDisabled = p.isDefault || deleteBlockedBound || busy;
      const deleteTitle = p.isDefault
        ? '默认世界观档案不可删除'
        : deleteBlockedBound
          ? '当前本局已绑定此档案，无法删除'
          : '仅从档案列表移除，不会删除 PostgreSQL 资料库数据';

      const renameBox = isRenaming
        ? `<div class="wp-inline-box wp-rename-box">
            <label class="wp-field"><span>新名称</span><input type="text" id="wp-rename-name" class="wp-input wp-rename-name" maxlength="48" value="${esc(renameDraftName)}" autocomplete="off"></label>
            <label class="wp-field"><span>备注（可选）</span><input type="text" id="wp-rename-note" class="wp-input wp-rename-note" maxlength="160" value="${esc(renameDraftNote)}" autocomplete="off"></label>
            <div class="wp-inline-actions">
              <button type="button" class="wp-btn wp-primary" data-wp="rename-save" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>保存</button>
              <button type="button" class="wp-btn" data-wp="rename-cancel" ${busy ? 'disabled' : ''}>取消</button>
            </div>
          </div>`
        : '';

      const switchConfirmBox = isConfirmSwitch
        ? `<div class="wp-inline-box wp-confirm-box" role="alertdialog" aria-label="确认切换世界观档案">
            <p>切换本局关联的世界观档案，不会清空本局剧情记录，确定切换？</p>
            <span class="wp-err" data-wp-err="switch" role="alert"${inlineErr?.scope === 'switch' ? '' : ' hidden'}>${inlineErr?.scope === 'switch' ? esc(inlineErr.message) : ''}</span>
            <div class="wp-inline-actions">
              <button type="button" class="wp-btn wp-primary" data-wp="switch-confirm" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>确认切换</button>
              <button type="button" class="wp-btn" data-wp="switch-cancel" ${busy ? 'disabled' : ''}>取消</button>
            </div>
          </div>`
        : '';

      const deleteConfirmBox = isConfirmDelete
        ? `<div class="wp-inline-box wp-confirm-box is-danger" role="alertdialog" aria-label="确认移除世界观档案">
            <p>仅从本机及同步档案表中移除「${esc(p.name)}」，不会删除 PostgreSQL 资料库中的已解析数据。确定移除？</p>
            <span class="wp-err" data-wp-err="delete" role="alert"${inlineErr?.scope === 'delete' ? '' : ' hidden'}>${inlineErr?.scope === 'delete' ? esc(inlineErr.message) : ''}</span>
            <div class="wp-inline-actions">
              <button type="button" class="wp-btn wp-danger" data-wp="delete-confirm" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>确认移除</button>
              <button type="button" class="wp-btn" data-wp="delete-cancel" ${busy ? 'disabled' : ''}>取消</button>
            </div>
          </div>`
        : '';

      return `<article class="wp-card${isActive ? ' is-active' : ''}${isBound ? ' is-bound' : ''}" data-profile-id="${esc(p.id)}">
        <div class="wp-card-head">
          <div class="wp-card-name">
            <strong>${esc(p.name)}</strong>
            ${isActive ? '<span class="wp-badge is-active">当前使用</span>' : ''}
            ${isBound ? '<span class="wp-badge is-bound">本局已绑定</span>' : ''}
            ${p.isDefault ? '<span class="wp-badge is-default">默认</span>' : ''}
          </div>
          <div class="wp-card-actions">
            ${isActive
              ? '<button type="button" class="wp-btn" disabled>当前使用</button>'
              : `<button type="button" class="wp-btn wp-primary" data-wp="switch" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>切换</button>`}
            ${!p.isDefault ? `<button type="button" class="wp-btn" data-wp="rename-start" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>重命名</button>` : ''}
            <button type="button" class="wp-btn wp-danger" data-wp="delete-start" data-id="${esc(p.id)}" ${deleteDisabled ? 'disabled' : ''} title="${esc(deleteTitle)}">删除</button>
          </div>
        </div>
        ${p.note ? `<p class="wp-note">${esc(p.note)}</p>` : p.isDefault ? '<p class="wp-note">内置默认档案，与单世界观角色卡及历史存档 100% 兼容。</p>' : ''}
        ${!p.isDefault && deleteBlockedBound ? '<small class="wp-hint">当前本局已绑定此档案，暂不可删除；如需移除请先切换本局关联档案。</small>' : ''}
        ${renameBox}${switchConfirmBox}${deleteConfirmBox}
      </article>`;
    }).join('');

    main.innerHTML = `${missingHtml}
      <p class="wp-intro">为多世界观 / MOD 角色卡划分独立的解析资料空间与变量桥接配置。移除档案仅清理列表条目，绝不删除 PostgreSQL 中的已解析数据。</p>
      <form class="wp-create" id="wp-create-form" novalidate>
        <div class="wp-create-head">新建世界观档案</div>
        <div class="wp-create-fields">
          <label class="wp-field">
            <span>档案名称</span>
            <input type="text" id="wp-create-name" class="wp-input" maxlength="48" value="${esc(createDraftName)}" placeholder="例如：冬木篇 / 异世界 MOD" autocomplete="off">
          </label>
          <label class="wp-field">
            <span>备注（可选）</span>
            <input type="text" id="wp-create-note" class="wp-input" maxlength="160" value="${esc(createDraftNote)}" placeholder="选填：对应的世界书组合或分支说明" autocomplete="off">
          </label>
        </div>
        <div class="wp-create-foot">
          <button type="submit" class="wp-btn wp-primary" ${busy ? 'disabled' : ''}>新建档案</button>
        </div>
      </form>
      <section class="wp-list" aria-label="世界观档案列表">${listHtml}</section>`;

    const attachFieldErr = (input: HTMLInputElement | null, msg: string) => {
      if (!input) return;
      setFieldError(input, msg);
      const errNode = input.nextElementSibling as HTMLElement | null;
      if (errNode?.classList?.contains('ce-field-err')) errNode.classList.add('wp-err');
    };
    if (inlineErr?.scope === 'create') {
      const targetSel = inlineErr.message.includes('备注') ? '#wp-create-note' : '#wp-create-name';
      attachFieldErr(main.querySelector<HTMLInputElement>(targetSel), inlineErr.message);
    } else if (inlineErr?.scope === 'rename') {
      const targetSel = inlineErr.message.includes('备注') ? '#wp-rename-note' : '#wp-rename-name';
      attachFieldErr(main.querySelector<HTMLInputElement>(targetSel), inlineErr.message);
    } else if (inlineErr?.scope === 'recover') {
      attachFieldErr(main.querySelector<HTMLInputElement>('#wp-recover-name'), inlineErr.message);
    }
  };

  main.addEventListener('input', (ev) => {
    const tgt = ev.target as HTMLInputElement | null;
    if (!tgt) return;
    if (tgt.id === 'wp-create-name' || tgt.id === 'wp-create-note') {
      if (tgt.id === 'wp-create-name') createDraftName = tgt.value;
      else createDraftNote = tgt.value;
      if (inlineErr?.scope === 'create') {
        inlineErr = null;
        clearFieldErrors(tgt.closest('form') || main);
      }
    } else if (tgt.id === 'wp-rename-name' || tgt.id === 'wp-rename-note') {
      if (tgt.id === 'wp-rename-name') renameDraftName = tgt.value;
      else renameDraftNote = tgt.value;
      if (inlineErr?.scope === 'rename') {
        inlineErr = null;
        clearFieldErrors(tgt.closest('.wp-rename-box') || main);
      }
    } else if (tgt.id === 'wp-recover-name') {
      recoverDraftName = tgt.value;
      if (inlineErr?.scope === 'recover') {
        inlineErr = null;
        clearFieldErrors(tgt.closest('.wp-missing-banner') || main);
      }
    }
  });

  main.addEventListener('submit', async (ev) => {
    const form = (ev.target as HTMLElement | null)?.closest('#wp-create-form');
    if (!form) return;
    ev.preventDefault();
    if (busy || !baseCard) return;
    const nameInput = form.querySelector<HTMLInputElement>('#wp-create-name');
    const noteInput = form.querySelector<HTMLInputElement>('#wp-create-note');
    createDraftName = nameInput?.value ?? createDraftName;
    createDraftNote = noteInput?.value ?? createDraftNote;
    clearFieldErrors(form);
    const curReg = getCardProfileRegistry(baseCard, getSettings().worldProfiles);
    const res = createProfileInRegistry(curReg, baseCard, {
      name: createDraftName,
      note: createDraftNote.trim() ? createDraftNote : undefined,
    });
    if (!res.ok) {
      inlineErr = { scope: 'create', message: res.error };
      render();
      main.querySelector<HTMLInputElement>('#wp-create-name')?.focus();
      return;
    }
    inlineErr = null;
    mutatedLocally = true;
    saveCardProfileRegistry(baseCard, res.registry);
    createDraftName = '';
    createDraftNote = '';
    setStatus(`已新建世界观档案「${res.profile.name}」。`);
    render();
    notifyChanged();
    void pushProfilesToBaseFocus(baseCard, res.registry);
  });

  dialog.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-wp]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.wp;
    const id = btn.dataset.id || '';
    if (act === 'close') {
      closeDialog();
      return;
    }
    if (busy || !baseCard) return;

    if (act === 'recover') {
      const recInput = main.querySelector<HTMLInputElement>('#wp-recover-name');
      recoverDraftName = recInput?.value ?? recoverDraftName;
      const curReg = getCardProfileRegistry(baseCard, getSettings().worldProfiles);
      const res = registerMissingProfileInRegistry(curReg, id, recoverDraftName);
      if (!res.ok) {
        inlineErr = { scope: 'recover', message: res.error };
        render();
        main.querySelector<HTMLInputElement>('#wp-recover-name')?.focus();
        return;
      }
      inlineErr = null;
      mutatedLocally = true;
      saveCardProfileRegistry(baseCard, res.registry);
      recoverDraftName = '';
      setStatus(`已将档案「${res.profile.name}」补录到本机档案表。`);
      render();
      notifyChanged();
      void pushProfilesToBaseFocus(baseCard, res.registry);
      return;
    }

    if (act === 'rename-start') {
      const profiles = listCardProfiles(baseCard, getSettings().worldProfiles);
      const target = profiles.find((p) => p.id === id);
      if (!target || target.isDefault) return;
      editingId = id;
      renameDraftName = target.name;
      renameDraftNote = target.note || '';
      pendingSwitchId = null;
      pendingDeleteId = null;
      inlineErr = null;
      render();
      main.querySelector<HTMLInputElement>('#wp-rename-name')?.focus();
      return;
    }

    if (act === 'rename-cancel') {
      editingId = null;
      inlineErr = null;
      render();
      return;
    }

    if (act === 'rename-save') {
      const nameInput = main.querySelector<HTMLInputElement>('#wp-rename-name');
      const noteInput = main.querySelector<HTMLInputElement>('#wp-rename-note');
      renameDraftName = nameInput?.value ?? renameDraftName;
      renameDraftNote = noteInput?.value ?? renameDraftNote;
      const curReg = getCardProfileRegistry(baseCard, getSettings().worldProfiles);
      const res = renameProfileInRegistry(curReg, id, {
        name: renameDraftName,
        note: renameDraftNote,
      });
      if (!res.ok) {
        inlineErr = { scope: 'rename', message: res.error };
        render();
        main.querySelector<HTMLInputElement>('#wp-rename-name')?.focus();
        return;
      }
      editingId = null;
      inlineErr = null;
      mutatedLocally = true;
      saveCardProfileRegistry(baseCard, res.registry);
      setStatus(`已更新世界观档案「${res.profile.name}」。`);
      render();
      notifyChanged();
      void pushProfilesToBaseFocus(baseCard, res.registry);
      return;
    }

    if (act === 'switch') {
      const camp = E?.campaign?.() ?? null;
      const label = formatProfileLabel(baseCard, id, getSettings().worldProfiles);
      if (!camp) {
        mutatedLocally = true;
        setLastSelectedProfile(baseCard, id);
        pendingSwitchId = null;
        pendingDeleteId = null;
        editingId = null;
        inlineErr = null;
        setStatus(`已切换当前工作档案为「${label.name}」。`);
        render();
        notifyChanged();
        return;
      }
      pendingSwitchId = id;
      pendingDeleteId = null;
      editingId = null;
      inlineErr = null;
      render();
      main.querySelector<HTMLElement>('.wp-confirm-box')?.scrollIntoView({ block: 'nearest' });
      return;
    }

    if (act === 'switch-cancel') {
      pendingSwitchId = null;
      inlineErr = null;
      render();
      return;
    }

    if (act === 'switch-confirm') {
      if (E.isBusy() || E.status.phase === 'reconciling') {
        inlineErr = { scope: 'switch', message: '本局正在生成或整理记录，请等本轮结束后再切换世界观档案。' };
        setStatus(inlineErr.message, true);
        render();
        return;
      }
      if (H.chatId() !== intendedChat || baseCardKey() !== baseCard) {
        inlineErr = { scope: 'switch', message: '当前聊天或角色卡已变化，请关闭后重新打开。' };
        setStatus(inlineErr.message, true);
        render();
        return;
      }
      busy = true;
      inlineErr = null;
      setStatus('正在切换本局关联的世界观档案…');
      render();
      try {
        await E.setWorldProfile(id === DEFAULT_WORLD_PROFILE_ID ? undefined : id);
        const label = formatProfileLabel(baseCard, id, getSettings().worldProfiles);
        pendingSwitchId = null;
        setStatus(`已将本局关联的世界观档案切换为「${label.name}」（本局剧情记录未受影响）。`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        inlineErr = { scope: 'switch', message: msg };
        setStatus(msg, true);
      } finally {
        busy = false;
        render();
        notifyChanged();
      }
      return;
    }

    if (act === 'delete-start') {
      if (!id || id === DEFAULT_WORLD_PROFILE_ID) return;
      pendingDeleteId = id;
      pendingSwitchId = null;
      editingId = null;
      inlineErr = null;
      render();
      main.querySelector<HTMLElement>('.wp-confirm-box')?.scrollIntoView({ block: 'nearest' });
      return;
    }

    if (act === 'delete-cancel') {
      pendingDeleteId = null;
      inlineErr = null;
      render();
      return;
    }

    if (act === 'delete-confirm') {
      const boundProfileId = E?.campaign?.()?.worldProfileId;
      const curReg = getCardProfileRegistry(baseCard, getSettings().worldProfiles);
      const targetName = formatProfileLabel(baseCard, id, getSettings().worldProfiles).name;
      busy = true;
      inlineErr = null;
      setStatus('正在检查该档案的后台解析任务状态…');
      render();
      try {
        const hasActiveJob = await hasActiveProfileJob(deriveProfileCardKey(baseCard, id));
        const res = removeProfileFromRegistry(curReg, id, { boundProfileId, hasActiveJob });
        if (!res.ok) {
          inlineErr = { scope: 'delete', message: res.error };
          setStatus(res.error, true);
          return;
        }
        mutatedLocally = true;
        saveCardProfileRegistry(baseCard, res.registry);
        pendingDeleteId = null;
        setStatus(`已移除世界观档案「${targetName}」（PostgreSQL 资料库中的已解析数据已保留）。`);
        void pushProfilesToBaseFocus(baseCard, res.registry);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        inlineErr = { scope: 'delete', message: msg };
        setStatus(msg, true);
      } finally {
        busy = false;
        render();
        notifyChanged();
      }
    }
  });

  render();
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.open = true;

  if (baseCard && memoryBinding()) {
    const localReg = getCardProfileRegistry(baseCard, getSettings().worldProfiles);
    void mergeProfilesWithBaseFocus(baseCard, localReg).then(({ merged, changedLocal }) => {
      if (disposed || mutatedLocally || !changedLocal) return;
      saveCardProfileRegistry(baseCard, merged);
      setStatus('已同步其他设备的世界观档案列表。');
      render();
      notifyChanged();
    });
  }
}

// ---------------------------------------------------------------------------------------------
export function toggleInspector(open: boolean) { inspector?.toggle(open); }
function renderInspector() { inspector?.render(); }

// ---------------------------------------------------------------------------------------------
/** Banners/conflict markers keyed to the message variant's accepted commit (plugin UI, not prose). */
export function renderMessageDecorations() {
  document.querySelectorAll('.canon-banner, .canon-conflict').forEach((n) => n.remove());
  const camp = E?.campaign();
  if (!camp || !camp.enabled) return;
  const chat: any[] = ctx().chat || [];
  const entries = H.readTranscript();
  for (const e of entries) {
    const el = document.querySelector(`#chat .mes[mesid="${e.index}"] .mes_block`);
    if (!el) continue;
    if (e.role === 'gm') {
      const interp = interpretationsFor(camp.interpretations as any, baseKey(e)).find((x) => x.banner);
      if (interp?.banner) {
        const b = document.createElement('div');
        b.className = 'canon-banner';
        b.textContent = interp.banner.text;
        el.appendChild(b);
      }
    }
    if (camp.recoveryState.status === 'conflict' && camp.recoveryState.messageId === e.messageId) {
      const b = document.createElement('div');
      b.className = 'canon-conflict';
      b.textContent = t('conflictMarker');
      el.appendChild(b);
    }
  }
  void chat;
}

function gotoConflict() {
  const camp = E.campaign();
  const idx = camp?.recoveryState.messageIndex;
  if (idx === undefined) return;
  document.querySelector(`#chat .mes[mesid="${idx}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Native branch at the message before the conflict, then regenerate in the new branch. */
async function branchFromConflict() {
  const camp = E.campaign();
  const idx = camp?.recoveryState.messageIndex;
  if (idx === undefined || idx < 1) return;
  try {
    const bmUrl = '/scripts/bookmarks.js';
    const bookmarks = await import(/* @vite-ignore */ bmUrl);
    const name = await bookmarks.branchChat(idx - 1);
    if (!name) return;
    await new Promise((r) => setTimeout(r, 1500));
    const chat = ctx().chat || [];
    const last = chat[chat.length - 1];
    if (last && last.is_user) await ctx().generate('normal');
    else await ctx().generate('regenerate');
  } catch (e) {
    reportError('branch', e);
  }
}

// ---------------------------------------------------------------------------------------------
function detectCompetingLore(): { books: string[]; gmRule: boolean } {
  const books = new Set<string>();
  try {
    const c = ctx();
    const re = /(历史|時間線|时间线|年表|主线|剧情|章节|history|timeline|chronolog|story|plot|chapter)/i;
    const rawChat = c.chatMetadata?.world_info;
    const sel: string[] = Array.isArray(rawChat) ? rawChat.map(String).filter(Boolean) : rawChat ? [String(rawChat)] : [];
    const global = (c as any).worldInfo?.globalSelect || [];
    const charBook = c.characters?.[c.characterId]?.data?.extensions?.world;
    for (const b of [...sel, ...global, charBook].filter(Boolean)) if (re.test(String(b))) books.add(String(b));
    const ch = c.characters?.[c.characterId];
    const card = `${ch?.description || ''}\n${ch?.data?.system_prompt || ''}\n${ch?.personality || ''}\n${ch?.scenario || ''}`;
    const gmRule = /(世界书|World ?Info|lorebook)[^\n]{0,40}(历史|时间线|history|timeline)|(历史|时间线|history|timeline)[^\n]{0,40}(世界书|World ?Info|lorebook)/i.test(card);
    return { books: [...books], gmRule };
  } catch {
    return { books: [...books], gmRule: false };
  }
}

/** Errors outside a turn (including before a chat has been bound) have no status bar. */
export function reportError(action: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  const kind = (error as { kind?: string } | null)?.kind;
  const at = Date.now();
  try {
    const monitor=H&&monitorCenter(H), c=monitor&&H.getCampaign();
    if(monitor&&c) {
      const running=monitor.current&&!monitor.current.entry.ended;
      const rec=running?monitor.current!:monitor.begin({id:'ui-'+at,op:'ui',started:at,revision:c.revision,messages:c.manifest.length,pack:c.packVersion});
      rec.add(action,'failed',reason);
      if(!running)rec.finish({outcome:'failed',reason,where:action,revision:c.revision,notes:[kind||'界面操作异常']});
    }
  }catch{ /* keep original error handling available even during initialization */ }
  toast('error', reason, () => diagnosticReport({ status: 'error', errorKind: kind, reason, at }, action));
}

function toast(level: 'info' | 'error' | 'warning', msg: string, report?: () => string) {
  const tr = (globalThis as any).toastr;
  const at = Date.now();
  const open = () => showFailureReport(report?.() ?? diagnosticReport({ status: 'error', reason: msg, at }, 'ui'), true);
  // Errors stay until closed (a long turn often fails while nobody is watching); warnings linger longer than info.
  const opts = level === 'error' ? { timeOut: 0, extendedTimeOut: 0, closeButton: true, tapToDismiss: false, onclick: open, escapeHtml: true } : level === 'warning' ? { timeOut: 15000, closeButton: true } : {};
  if (tr) tr[level === 'error' ? 'error' : level === 'warning' ? 'warning' : 'info'](level === 'error' ? msg + '\n' + t('reportHint') : msg, '世界织机', opts);
  else if (level === 'error') open();
  else console.log('[CanonEngine]', msg);
}

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: name.endsWith('.txt') ? 'text/plain;charset=utf-8' : 'application/json' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Copy text. navigator.clipboard only exists on https/localhost; a Tavern on plain http over the LAN
 *  needs the selection + execCommand route. */
async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* try the LAN fallback */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '0'; ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus(); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// ---------------------------------------------------------------------------------------------
// Copilot (许愿): the dialog. What it shows is the engine's copilot state; a proposal shown here has already been
// tried by the engine, and is approved or refused whole.
let copilotSig = '';
let copilotShown = '';
function copilotOpen(): boolean { return !!document.getElementById('canon-copilot'); }
function showCopilot() {
  if (!copilotOpen()) {
    const box = document.createElement('div');
    box.id = 'canon-copilot';
    box.className = 'canon-report';
    box.addEventListener('click', (ev) => { void onCopilotClick(ev, box); });
    document.body.appendChild(box);
    copilotSig = '';
  }
  renderCopilot();
}
function renderCopilot() {
  const box = document.getElementById('canon-copilot');
  if (!box) return;
  const v = E.copilot;
  const st = E.stuck();
  const fixes = E.corrections();
  const sig = JSON.stringify([v, st?.kind, st?.reasons, fixes.map((f) => f.id), E.isBusy()]);
  if (sig === copilotSig) return;
  const wish = (box.querySelector('.canon-wish') as HTMLTextAreaElement | null)?.value ?? '';
  copilotSig = sig;
  const li = (xs: string[]) => `<ul class="canon-cp-list">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const parts: string[] = [];
  if (st) parts.push(`<div class="canon-cp-sec"><b>${t('cpProblem')}</b>${st.kind === 'conflict' ? ` <span class="canon-hint">${t('conflictAt')} #${st.index}</span>` : ''}${li(st.reasons.slice(0, 4).map((x) => x.slice(0, 500)))}</div>`);
  if (v.phase === 'working') {
    parts.push(`<div class="canon-cp-sec"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(v.message || '')}</div><div class="canon-cp-actions"><button class="menu_button canon-btn" data-c="stop">${t('cancel')}</button></div>`);
  } else if (v.phase === 'pending' && v.proposal) {
    const p = v.proposal;
    parts.push(`<div class="canon-cp-sec canon-cp-ok"><b>${t('cpVerified')}</b> <span class="canon-hint">${t(p.kind === 'turn' ? 'cpVerifiedTurn' : 'cpVerifiedCopy')}</span></div>`);
    if (p.diagnosis) parts.push(`<div class="canon-cp-sec"><b>${t('cpDiagnosis')}</b><div>${esc(p.diagnosis)}</div></div>`);
    if (p.lines.length) parts.push(`<div class="canon-cp-sec"><b>${t('cpChanges')}</b>${li(p.lines.map((l) => `${l.name} · ${l.predicate}： ${l.from} → ${l.to}${l.why ? `（${l.why}）` : ''}`))}${p.statement ? `<div class="canon-hint">${t('cpStatement')} ${esc(p.statement)}</div>` : ''}</div>`);
    if (p.accept) parts.push(`<div class="canon-cp-sec"><b>${t(p.kind === 'turn' ? 'cpAcceptTurn' : 'cpAcceptMsg').replace('{n}', String(p.messageIndex ?? ''))}</b>${p.waived.length ? `<div class="canon-hint">${t('cpWaived')}</div>${li(p.waived.map((x) => x.slice(0, 400)))}` : ''}</div>`);
    if (p.reply) parts.push(`<div class="canon-cp-sec"><b>${t('cpReply')}</b><pre class="canon-report-text canon-cp-reply"></pre></div>`);
    parts.push(`<div class="canon-hint">${t('cpWhole')}</div><div class="canon-cp-actions"><button class="menu_button canon-btn" data-c="approve">${t('cpApprove')}</button><button class="menu_button canon-btn" data-c="refuse">${t('cpRefuse')}</button></div>`);
  } else {
    if (v.message) parts.push(`<div class="canon-cp-sec${v.phase === 'failed' ? ' canon-cp-bad' : ''}">${esc(v.message)}${v.refusals?.length ? `<div class="canon-hint">${t('cpRefusals')}</div>${li(v.refusals)}` : ''}</div>`);
    if (st && !E.isBusy()) {
      parts.push(`<div class="canon-cp-sec"><b>${t('cpWish')}</b><textarea class="text_pole canon-wish" rows="3" placeholder="${esc(t('cpWishPlaceholder'))}"></textarea>
        <div class="canon-hint">${t('cpHow')}</div></div>
        <div class="canon-cp-actions"><button class="menu_button canon-btn" data-c="wish">${t('cpAsk')}</button><button class="menu_button canon-btn" data-c="accept" title="${esc(t('cpAcceptTip'))}">${t('cpAcceptOnly')}</button></div>`);
    } else if (!st) parts.push(`<div class="canon-cp-sec canon-hint">${t('cpNotStuck')}</div>`);
  }
  if (fixes.length) parts.push(`<div class="canon-cp-sec"><b>${t('cpDone')}</b>${fixes.map((f) => `<div class="canon-cp-fix"><span>${esc(f.statement || f.changes.join('; '))}<span class="canon-hint"> ${esc(f.changes.join('; '))}</span></span><button class="menu_button canon-btn" data-c="undo" data-id="${esc(f.id)}" ${v.phase === 'working' || v.phase === 'pending' || E.isBusy() ? 'disabled' : ''}>${t('cpUndo')}</button></div>`).join('')}</div>`);
  box.innerHTML = `<div class="canon-report-card canon-cp"><div class="canon-report-head"><b>${t('cpTitle')}</b><span><button class="menu_button canon-btn" data-c="close">${t('close')}</button></span></div><div class="canon-cp-body">${parts.join('')}</div></div>`;
  const ta = box.querySelector('.canon-wish') as HTMLTextAreaElement | null;
  if (ta) ta.value = wish;
  const rp = box.querySelector('.canon-cp-reply') as HTMLElement | null;
  if (rp && v.proposal?.reply) rp.textContent = v.proposal.reply;
}
async function onCopilotClick(ev: Event, box: HTMLElement) {
  const b = (ev.target as HTMLElement).closest('[data-c]') as HTMLElement | null;
  if (ev.target === box || b?.dataset.c === 'close') { box.remove(); return; }
  if (!b) return;
  const act = b.dataset.c;
  try {
    if (act === 'wish' || act === 'accept') {
      const wish = ((box.querySelector('.canon-wish') as HTMLTextAreaElement | null)?.value || '').trim() || t('cpWishDefault');
      void E.copilotWish(wish, { acceptOnly: act === 'accept' }).catch((e) => reportError('copilot', e)).finally(refreshUi);
    } else if (act === 'stop') E.copilotCancel();
    else if (act === 'approve') await E.copilotDecide(true);
    else if (act === 'refuse') await E.copilotDecide(false);
    else if (act === 'undo') await E.undoCorrection(b.dataset.id || '');
  } catch (e) { reportError('copilot', e); }
  refreshUi();
}

/** Connection for the copilot ('' = the analysis connection) and the player's own instructions for it. */
function copilotFields(): string {
  const s = getSettings() as any;
  const cur = String(s.copilotProfileId || '');
  let profiles: { id: string; name: string; model?: string }[] = [];
  try { profiles = (ctx() as any).ConnectionManagerRequestService?.getSupportedProfiles?.() || []; } catch { profiles = []; }
  const missing = cur && !profiles.some((p) => p.id === cur);
  const opts = [`<option value="" ${cur ? '' : 'selected'}>${t('mindProfileSame')}</option>`]
    .concat(profiles.map((p) => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ''}</option>`))
    .concat(missing ? [`<option value="${esc(cur)}" selected>⚠ ${esc(cur)}</option>`] : []);
  return field(t('cpProfile'), 'cpProfileTip', `<select class="text_pole" data-set="copilotProfileId">${opts.join('')}</select>`, t('mindProfileShort')) +
    field(t('cpPrompt'), 'cpPromptTip', `<textarea class="text_pole canon-cp-prompt" rows="5" data-set="copilotPrompt" placeholder="${esc(getLang() === 'en' ? COPILOT_GUIDE_EN : COPILOT_GUIDE_ZH)}">${esc(String(s.copilotPrompt || ''))}</textarea>`, t('cpPromptShort')) +
    `<div class="canon-frow"><button class="menu_button canon-btn" data-act="copilot-open">${t('cpOpen')}</button></div>`;
}

/** What exactly conflicts: the status bar has room for one cut line only (user report: no way to read the rest). */
function conflictReport(rs: { messageIndex?: number; reason?: string; quote?: string }): string {
  const nl = String.fromCharCode(10);
  return [t('conflictMarker'), '', ...(rs.messageIndex !== undefined ? [`${t('conflictAt')} #${rs.messageIndex}`] : []),
    ...(rs.quote ? [`${t('conflictQuote')} ${rs.quote}`] : []), '', `${t('conflictWhy')}`, ...(rs.reason || '').split('; ').map((x) => `- ${x}`)].join(nl);
}

/** Full report of the last failed turn, readable and copyable at any time (it is saved with the chat); in debug
 *  mode the last turn's report with its drafts (in memory only). */
export function showFailureReport(text: string | undefined, diagnostic = false) {
  if (!text) return;
  ensureFeedbackStyle();
  document.getElementById('canon-report')?.remove();
  const box = document.createElement('div');
  box.id = 'canon-report';
  box.className = 'canon-report';
  const canRetry = !!(E && !E.isBusy() && E.campaign()?.enabled);
  box.innerHTML = `<div class="canon-report-card" role="dialog" aria-labelledby="canon-report-title"><div class="canon-report-head"><b id="canon-report-title">${t(diagnostic ? 'diagnostic' : 'details')}</b>
    <span><button class="menu_button canon-btn" data-r="copy">${t(diagnostic ? 'reportCopy' : 'copy')}</button>
      ${diagnostic ? `<button class="menu_button canon-btn" data-r="download">${t('reportDownload')}</button>` : ''}
      <button class="menu_button canon-btn" data-r="close">${t('close')}</button></span></div>
    ${diagnostic ? `<div class="canon-report-note">${t('reportPrivacy')}</div>` : ''}
    <div class="canon-report-feedback" role="status"></div>
    <div class="canon-report-summary"></div>
    <details class="canon-report-raw"><summary>展开完整诊断文本（复制或下载时包含全文）</summary><pre class="canon-report-text" tabindex="0"></pre></details></div>`;
  (box.querySelector('.canon-report-summary') as HTMLElement).innerHTML = renderErrorCard(text, {
    titlePrefix: diagnostic ? '运行诊断' : '异常详情',
    actions: canRetry ? [{ label: '重试上一轮操作', attr: 'data-r="retry"', primary: true }] : [],
  });
  (box.querySelector('.canon-report-text') as HTMLElement).textContent = text;
  const feedback = box.querySelector('.canon-report-feedback')!;
  const prior = document.activeElement as HTMLElement | null;
  const close = () => { box.remove(); prior?.focus?.(); };
  box.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });
  box.addEventListener('click', async (ev) => {
    const r = (ev.target as HTMLElement).closest('[data-r]') as HTMLElement | null;
    if (ev.target === box || r?.dataset.r === 'close') close();
    else if (r?.dataset.r === 'retry') {
      close();
      void E.retry().catch(e => reportError('retry', e)).finally(refreshUi);
    } else if (r?.dataset.r === 'copy') {
      const ok = await copyText(text);
      feedback.textContent = ok ? t('copied') : t('reportCopyFailed');
      r.focus();
    } else if (r?.dataset.r === 'download') {
      try { download('canon-diagnostic-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt', text); }
      catch { feedback.textContent = t('reportSaveFailed'); }
    }
  });
  document.body.appendChild(box);
  box.querySelector<HTMLElement>('[data-r="copy"]')?.focus();
}

// A long turn usually finishes while the user is elsewhere: mark the browser tab until they come back.
let wasBusy = false;
let baseTitle = '';
function markTab() {
  const tm = E.lastTimings;
  if (!tm || tm.totalMs < 30000 || !document.hidden) return;
  baseTitle = baseTitle || document.title;
  document.title = `${tm.ok ? '✔' : '✖'} 世界织机 ${tm.ok ? t('tabDone') : t('tabFailed')} · ${baseTitle}`;
  const restore = () => { if (!document.hidden) { document.title = baseTitle; baseTitle = ''; document.removeEventListener('visibilitychange', restore); } };
  document.addEventListener('visibilitychange', restore);
}

let lastNoticeCount = 0;
export function refreshUi() {
  if (!E) return;
  const busyNow = E.isBusy();
  if (wasBusy && !busyNow) markTab();
  wasBusy = busyNow;
  renderStatus();
  renderSettings();
  renderInspector();
  renderMessageDecorations();
  // a proposal that waits for the player is put in front of them
  if (E.copilot.phase === 'pending' && !copilotOpen() && copilotShown !== E.copilot.proposal?.id) { copilotShown = E.copilot.proposal?.id || ''; showCopilot(); }
  renderCopilot();
  if (graphPanel) { const c = E.campaign(); const st = (() => { try { return E.graphSource()?.state; } catch { return null; } })(); const lwRev = (() => { try { return E.livingWorldRevision?.() ?? ''; } catch { return ''; } })(); graphPanel.refreshIfChanged(`${c?.chatId || ''}|${c?.branchId || ''}|${c?.transcriptFingerprint || ''}|${getSettings().affinityTags || ''}|${c?.packHash || ''}|${st?.lastSeq ?? ''}|${E.storyNow() ?? ''}|${c?.playerIdentity?.sourceId||''}|${c?.originalVersion??c?.originalLine?.length??0}|${c?.alignmentVersion??0}|${c?.uiPreferences.spoilers ? 1 : 0}|${lwRev}`); }
  if (E.noticeSeq > lastNoticeCount) {
    const fresh = Math.min(E.noticeSeq - lastNoticeCount, E.notices.length);
    for (const n of E.notices.slice(-fresh)) {
      // The log is finalized immediately after the error notice. Keep its recovery object,
      // not a lookup into whatever chat happens to be selected when the notice is clicked.
      const rs = E.campaign()?.recoveryState;
      const isTurn = n.level === 'error' && E.isBusy() && rs && rs.status !== 'ok' && E.status.phase === 'error';
      toast(n.level === 'warn' ? 'warning' : n.level, n.text, isTurn ? () => diagnosticReport(rs) : undefined);
    }
  }
  lastNoticeCount = E.noticeSeq;
  void NS;
}
