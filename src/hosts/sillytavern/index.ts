import {bootSync} from './atlas-sync';
import { forgetPrompts } from './prompt-samples';
import { inheritCopy, rememberCopy, type NativeCopy, type PromptBook } from './prompt-book';
// Canon Engine — SillyTavern extension entry point.
import { CanonEngine, ENGINE_RELEASE, deepClone, storyOnly, type HostPort, type OpType } from '../../core';
import { accountSettings, type StSettings } from './settings';
import { StHost, StModel, ctx, gen, promptReadyFirst, promptReadyLast, loadStModule, NS } from './st';
import { publicClock, installClockEvents } from './api';
import { HoraeAdapter } from './horae';
import { WriterLock } from '../browser/lock';
import { CHAT_PROFILE, mountUi, refreshUi, renderMessageDecorations, reportError, t, leaveGuide, suggestGuide, stopSuggestion } from './ui';
import { notifyDone, primeNotifications } from './notify';
import { listLibrary, loadFromLibrary, libraryMemoStore, libraryPackStore } from './library';
import { applyLoreScan } from './lorescan';
import { warnIfMain } from './channel';
import { installCheckpoint, isCollabRecallActive, leaveCheckpoint, matches, monitorCenter, prepareCheckpoint, runCollabRecall, sourceMoved, discoverMemory, memoryBinding, liveBuild, checkpointScope, loadLocalBinding } from './checkpoint';
import { normalizeVectorSettings, readEmbedApiKey } from './vector-config';
import { abortBackfillIfFenceChanged, cancelVectorRecallActivity, getLastVectorTelemetry, runStandaloneSemanticRecall, schedulePostCommitVectorIndex } from './vector-recall';
import { leaveWorkshop } from './workshop';
import { applyLocal } from './workshop-session';
import { leaveCheckup } from './checkup-ui';
import { leaveLoreManager } from './lore-manager';
import { leaveTaskPreset } from './task-preset-ui';
import { normalizeTaskPrePrompt } from './task-preset';

/* eslint-disable @typescript-eslint/no-explicit-any */

let engine: CanonEngine | null = null;
let host: StHost | null = null;
let lock: WriterLock | null = null;
let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
let swipeHandoff: object | undefined;
let lastGenStart: { type: string; params: any; prior: any } | null = null;

export function globalSettings(): StSettings {
  return accountSettings(ctx().extensionSettings);
}

export function getEngine(): CanonEngine | null { return engine; }
export function getLock(): WriterLock | null { return lock; }

/** Close and remove all chat-scoped modal dialogs and transient state on chat switch. */
export function closeChatDialogs() {
  document.querySelector<HTMLDialogElement>('#ce-hub')?.close();
  document.getElementById('ce-prompts')?.remove();
  document.querySelector<HTMLDialogElement>('#ce-bridge')?.close();
  const atlas = document.querySelector<HTMLDialogElement>('#ce-atlas');
  atlas?.dispatchEvent(new Event('ce-leave'));
  document.getElementById('ce-atlas-resume')?.remove();
  atlas?.close?.();
  atlas?.remove();
  const studio = document.querySelector<HTMLDialogElement>('#ce-studio');
  studio?.close?.();
  studio?.remove();
  leaveCheckup();
  const checkup = document.querySelector<HTMLDialogElement>('#ce-checkup');
  checkup?.dispatchEvent(new Event('ce-leave'));
  checkup?.close?.();
  checkup?.remove();
  leaveLoreManager();
  const loreMgr = document.querySelector<HTMLDialogElement>('#ce-lore-manager');
  loreMgr?.dispatchEvent(new Event('ce-leave'));
  loreMgr?.close?.();
  loreMgr?.remove();
  const origOrder = document.querySelector<HTMLDialogElement>('#ce-original-order');
  origOrder?.close?.();
  origOrder?.remove();
  const playerIdentity = document.querySelector<HTMLDialogElement>('#ce-player-identity');
  playerIdentity?.close?.();
  playerIdentity?.remove();
  cancelVectorRecallActivity();
  const vectorRecall = document.querySelector<HTMLDialogElement>('#ce-vector-recall');
  vectorRecall?.dispatchEvent(new Event('ce-leave'));
  vectorRecall?.close?.();
  vectorRecall?.remove();
  leaveTaskPreset();
  leaveWorkshop();
  leaveCheckpoint();
}

function scheduleReconcile(reason: string) {
  if (!engine) return;
  abortBackfillIfFenceChanged(host?.chatId() ?? null, engine.campaign()?.branchId ?? null);
  if(host&&matches(host)&&!engine.isBusy())sourceMoved();
  engine.sourceChanged(reason);
  if (reconcileTimer) clearTimeout(reconcileTimer);
  reconcileTimer = setTimeout(() => {
    reconcileTimer = null;
    if (!engine?.isActive()) { refreshUi(); return; }
    engine.reconcile(reason).catch((e) => console.warn('[CanonEngine] reconcile failed', e)).finally(() => {
      abortBackfillIfFenceChanged(host?.chatId() ?? null, engine?.campaign()?.branchId ?? null);
      refreshUi();
    });
  }, 400);
}

/**
 * generate_interceptor (manifest). Runs after ST added the user's message and before prompt
 * assembly. For a bound chat, native story turns are aborted and replaced by the managed op.
 */
async function interceptor(chat: any[], _contextSize: number, abort: (immediate: boolean) => void, type: string) {
  try {
    if (gen.draft) {
      // Our private draft: operation-scoped projection (the replaced swipe is not established history).
      if (gen.draft.excludeLastAssistant && chat.length && !chat[chat.length - 1].is_user) chat.pop();
      // OOC parts of the player's messages are not story text: the story model gets this turn's as a hidden note
      // (engine context) and never sees them in the history (the chat items here are copies; the saved chat is unchanged)
      const kw = engine?.settings.oocKeyword || '';
      if (kw) for (const m of chat) if (m?.is_user && typeof m.mes === 'string') m.mes = storyOnly(m.mes, kw);
      return;
    }
    if (!engine || !engine.isActive()) return;
    if (type === 'impersonate') return;
    if (type === 'quiet') {
      if (lastGenStart?.params?.quietToLoud) {
        abort(true);
        engine.notice('warn', t('blockedLoud'));
      }
      return; // other extensions' background work is not a story turn
    }
    abort(true);
    const op: OpType = type === 'regenerate' ? 'regenerate' : type === 'swipe' ? 'swipe' : type === 'continue' ? 'continue' : 'normal';
    const prior = lastGenStart && lastGenStart.type === type ? lastGenStart.prior : undefined;
    if (lock && !lock.isOwner()) {
      engine.notice('error', t('notWriter'));
      if (prior) setTimeout(() => host?.restorePrior(op, prior), 0);
      return;
    }
    if (engine.isBusy()||swipeHandoff) {
      engine.notice('warn', t('busy'));
      if (prior) setTimeout(() => host?.restorePrior(op, prior), 0);
      return;
    }
    // Luker first selects an empty slot, then clamps it back after the intercepted Generate
    // returns. Wait for that final MESSAGE_UPDATED before capturing the prefix and its fences.
    const campaign=engine.campaign(),chatId=host?.chatId();
    const handoff=op==='swipe'?(swipeHandoff={}):undefined;
    if(reconcileTimer)clearTimeout(reconcileTimer);
    setTimeout(async () => {
      if(handoff){
        await host?.settleSwipe();
        if(swipeHandoff!==handoff)return;
        swipeHandoff=undefined;
        if(reconcileTimer)clearTimeout(reconcileTimer);
      }
      if(host?.chatId()!==chatId||engine?.campaign()!==campaign)return;
      if(handoff&&ctx().swipe?.state?.()==='swiping'){
        engine!.notice('warn','酒馆尚未完成切换，未生成新回复。请待切换结束后重试。');
        scheduleReconcile('swipe_timeout');
        return;
      }
      ctx().deactivateSendButtons?.();
      if (globalSettings().notifyDone) primeNotifications();
      engine!.runOperation(op, prior).then((ok) => announceDone(ok)).catch(e => reportError('interceptor', e)).finally(() => {
        try { ctx().activateSendButtons?.(); } catch { /* ignore */ }
        refreshUi();
      });
    }, 0);
  } catch (e) {
    console.error('[CanonEngine] interceptor error', e);
    reportError('interceptor', e);
  }
}

/** Slow turns: tell the player the reply is ready (or the turn failed) when the tab is in the background. */
function announceDone(ok: boolean) {
  try {
    const e = engine!;
    if (!globalSettings().notifyDone) return;
    const rec = e.campaign()?.recoveryState;
    if (!ok && (rec?.errorKind === 'cancelled' || rec?.status === 'ok')) return; // cancelled, or nothing ran
    const tm = e.lastTimings;
    const secs = tm ? Math.round(tm.totalMs / 1000) : 0;
    const took = secs >= 60 ? `${Math.floor(secs / 60)}m${secs % 60}s` : `${secs}s`;
    const who = String(ctx().name2 || '世界织机');
    const body = ok
      ? t('notifyBodyOk').replace('{name}', who).replace('{n}', String(tm?.reply?.chars ?? '?')).replace('{t}', took)
      : `${who}: ${String(rec?.reason || '').slice(0, 140)}`;
    notifyDone({ ok, title: t(ok ? 'notifyTitleOk' : 'notifyTitleFail'), body }, { sound: !!globalSettings().notifySound, titleMark: t(ok ? 'notifyMarkOk' : 'notifyMarkFail') });
  } catch { /* an alert must never break a turn */ }
}

function captureGenerationStart(type: string, params: any, dryRun: boolean) {
  if (dryRun || gen.draft || !engine?.isActive()) return;
  const chat = ctx().chat || [];
  let prior: any;
  if (type === 'regenerate') {
    const last = chat[chat.length - 1];
    if (last && !last.is_user && !last.is_system) prior = { message: deepClone(last) };
  } else if (type === 'swipe') {
    const mesId = chat.length - 1;
    const m = chat[mesId];
    if (m && Array.isArray(m.swipes)) prior = { mesId, swipeId: Math.max(0, m.swipes.length - 1) };
  }
  lastGenStart = { type, params, prior };
}

/** Block generation triggers in the UI while an operation runs (interceptor is the fallback). */
function installUiGuards() {
  const busy = () => !!engine?.isBusy()||!!swipeHandoff;
  document.addEventListener('click', (ev) => {
    if (!busy()) return;
    const tgt = ev.target as HTMLElement | null;
    if (!tgt) return;
    if (tgt.closest('#send_but, #option_regenerate, #option_continue, .swipe_right, #mes_continue, #mes_impersonate')) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      engine?.notice('warn', t('busy'));
      refreshUi();
    }
    if (tgt.closest('#mes_stop')) engine?.cancel();
  }, true);
  document.addEventListener('keydown', (ev) => {
    if (!busy()) return;
    const tgt = ev.target as HTMLElement | null;
    if (ev.key === 'Enter' && !ev.shiftKey && tgt?.id === 'send_textarea') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      engine?.notice('warn', t('busy'));
    }
  }, true);
}

async function init() {
  const c = ctx();
  await Promise.all([loadStModule(),loadLocalBinding(import.meta.url)]);
  await discoverMemory();
  await bootSync(memoryBinding());
  const model = new StModel();
  host = new StHost(model);
  host.packStore = libraryPackStore;
  host.memo = libraryMemoStore;
  host.settings = () => {
    const defaults=globalSettings();
    const local=host&&matches(host)?host.getCampaign()?.workshopPanel:undefined;
    return local?{...defaults,affinityTags:local.affinityTags??defaults.affinityTags,recordPanelTies:local.recordPanelTies??defaults.recordPanelTies}:defaults;
  };
  model.horaePresent = !!HoraeAdapter.detect();
  model.taskProfileId = () => { const id = String(globalSettings().taskProfileId || ''); return id === CHAT_PROFILE ? '' : id; };
  model.taskExtraBody = () => String(globalSettings().taskExtraBody || '');
  model.taskBackupProfileId = () => String(globalSettings().taskBackupProfileId || '');
  model.mindProfileId = () => { const id = String(globalSettings().mindProfileId || ''); return id === CHAT_PROFILE ? '' : id; };
  model.copilotProfileId = () => { const id = String(globalSettings().copilotProfileId || ''); return id === CHAT_PROFILE ? '' : id; };
  model.taskBackupExtraBody = () => String(globalSettings().taskBackupExtraBody || '');
  model.taskTemperature = () => { const t = Number(globalSettings().taskTemperature); return Number.isFinite(t) ? t : 0.2; };
  model.taskPrePrompt = () => normalizeTaskPrePrompt(globalSettings().taskPrePrompt);
  engine = new CanonEngine(host, globalSettings());
  installCheckpoint(host, engine);
  host.recallForTurn = async (input) => {
    if (isCollabRecallActive(host!)) {
      return runCollabRecall(host!, engine!, input);
    }
    const vecCfg = normalizeVectorSettings(globalSettings().vectorRecall);
    if (!vecCfg.enabled) {
      return matches(host!) ? runCollabRecall(host!, engine!, input) : '';
    }
    const rec = matches(host!) ? monitorCenter(host!)?.current : undefined;
    const vecDone = rec?.entry.id === input.operationId ? rec.begin('vector_recall') : undefined;
    try {
      const note = await runStandaloneSemanticRecall({
        engine: engine!,
        host: host!,
        input,
        settings: vecCfg,
        apiKey: readEmbedApiKey(),
      });
      if (vecDone) {
        const vt = getLastVectorTelemetry();
        if (vt) vecDone(vt.state, vt.detail ? `${vt.summary} · ${vt.detail}` : vt.summary);
        else vecDone('skipped', '向量召回未命中');
      }
      return note;
    } catch {
      vecDone?.('fallback', '向量降级：内部异常（已自动退回常规召回）');
      return '';
    }
  };
  (host as HostPort).onTurnCommitted = (ev) => {
    try {
      const vecCfg = normalizeVectorSettings(globalSettings().vectorRecall);
      if (!vecCfg.enabled) return;
      void schedulePostCommitVectorIndex({
        engine: engine!,
        host: host!,
        chatId: ev.chatId,
        branchId: ev.branchId,
        index: ev.index,
        newOccurrenceIds: ev.newOccurrenceIds,
        newPulseIds: ev.newPulseIds,
        player: ev.player,
        settings: vecCfg,
        apiKey: readEmbedApiKey(),
      });
    } catch {
      /* post-commit vector indexing must never throw */
    }
  };
  lock = new WriterLock(engine.instanceId);
  host.writerCheck = () => lock!.isOwner();
  (globalThis as any).canonEngineGenerateInterceptor = interceptor;
  (globalThis as any).CanonEngine = { engine, host, gen, lock, diagnoseHorae: () => HoraeAdapter.diagnose(), previewLore: async () => { const lib = engine!.campaign() ? [] : listLibrary(); return engine!.previewProfileLore(lib.length ? await loadFromLibrary(lib[0]) : undefined); }, version: ENGINE_RELEASE, api: { getClock: () => publicClock(engine!) } };
  installClockEvents(engine);

  const es = c.eventSource;
  const et = c.eventTypes || c.event_types;
  const avatar=()=>{
    const current=ctx();
    return host!.isGroup()?'':String(current.characters?.[current.characterId]?.avatar||'');
  };
  function changePrompts(update:(book:PromptBook|undefined)=>PromptBook|undefined){
    try{
      const settings=globalSettings(),next=update(settings.promptBook);
      if(next===settings.promptBook)return;
      settings.promptBook=next;
      ctx().saveSettingsDebounced();
    }catch{
      engine?.notice('warn','未能保存新副本的提示词，请在提示词管理中核对本局方案。');
    }
  }
  if(et.CHAT_BRANCH_CREATED)es.on(et.CHAT_BRANCH_CREATED,(event:NativeCopy)=>{
    const source=host!.getCampaign();
    if(!source)return;
    changePrompts(book=>rememberCopy(book,avatar(),source,!!liveBuild&&checkpointScope(host!)===liveBuild,event));
  });
  host.inheritPrompts=(source,target,id)=>changePrompts(book=>inheritCopy(book,avatar(),source,target,id,
    !!liveBuild&&checkpointScope(host!,source.chatId)===liveBuild,!!et.CHAT_BRANCH_CREATED));
  const first = (ev: string, fn: (...a: any[]) => any) => (typeof es.makeFirst === 'function' ? es.makeFirst(ev, fn) : es.on(ev, fn));
  first(et.GENERATION_STARTED, captureGenerationStart);
  es.on(et.GENERATION_STARTED,(_type:unknown,_params:unknown,dryRun?:boolean)=>{if(!dryRun)stopSuggestion();});
  first(et.MESSAGE_RECEIVED, (id: number) => host?.stampReceived(id));
  first(et.CHAT_COMPLETION_PROMPT_READY, promptReadyFirst);
  // last listener: re-append on app ready so it runs after other extensions' prompt hooks
  const registerLast = () => { try { es.removeListener(et.CHAT_COMPLETION_PROMPT_READY, promptReadyLast); } catch { /* ignore */ } es.on(et.CHAT_COMPLETION_PROMPT_READY, promptReadyLast); };
  registerLast();
  es.on(et.APP_READY, registerLast);
  es.on(et.GENERATION_STOPPED, () => { if (engine?.isBusy() && !gen.draft) engine.cancel(); });
  // 本局设定: this game's rewritten lorebook entries take the originals' place in SillyTavern's own scan (the event
  // hands over per-scan copies: the lorebook files and other chats are untouched)
  if (et.WORLDINFO_ENTRIES_LOADED) {
    host.loreAppliesOverrides = true;
    let template: Record<string, unknown> = { key: [], keysecondary: [], comment: '', content: '', constant: false, selective: false, selectiveLogic: 0, order: 100, position: 0, disable: false, probability: 100, useProbability: true, depth: 4, group: '', groupOverride: false, groupWeight: 100, excludeRecursion: false, preventRecursion: false, role: 0 };
    const wiUrl = '/scripts/world-info.js';
    import(/* @vite-ignore */ wiUrl).then((wi: any) => { if (wi?.newWorldInfoEntryTemplate) template = { ...wi.newWorldInfoEntryTemplate, selective: false }; }).catch(() => undefined);
    es.on(et.WORLDINFO_ENTRIES_LOADED, (lists: Record<string, any[]>) => {
      const scan = engine?.loreScan();
      if (!engine || !scan) return;
      engine.loreApplied = { ...applyLoreScan(lists, scan, template), at: Date.now() };
    });
  }
  let loading=0;
  const loadChat=async () => {
    const ticket=++loading;
    leaveGuide();
    swipeHandoff=undefined;
    lastGenStart=null;
    if(reconcileTimer)clearTimeout(reconcileTimer);
    reconcileTimer=null;
    forgetPrompts();
    gen.lastDraftPrompt=null;
    closeChatDialogs();
    if (!engine) return;
    document.getElementById('canon-report')?.remove();
    engine.sourceChanged('chat_changed');
    host!.sceneTracker = HoraeAdapter.detect();
    model.horaePresent = !!host!.sceneTracker;
    const key=prepareCheckpoint(host!);
    applyLocal(engine,host!,globalSettings());
    if(key)await lock?.acquire(key);
    else lock?.setCampaign(null);
    if(ticket!==loading)return;
    try { await engine.onChatLoaded(); } catch (e) { console.warn('[CanonEngine] chat load reconcile failed', e); }
    if(ticket!==loading)return;
    abortBackfillIfFenceChanged(host?.chatId() ?? null, engine.campaign()?.branchId ?? null);
    refreshUi();
    suggestGuide();
  };
  es.on(et.CHAT_CHANGED,loadChat);
  if(et.CHAT_RENAMED)es.on(et.CHAT_RENAMED,async({newFileName}: {newFileName?:string}={})=>{
    const name=host?.chatId();
    if(name&&host&&matches(host)&&host.getCampaign()?.chatId!==name&&
      name.replace(/\.jsonl$/i,'')===newFileName?.replace(/\.jsonl$/i,''))await loadChat();
  });
  for (const ev of [et.MESSAGE_EDITED, et.MESSAGE_DELETED, et.MESSAGE_SWIPED, et.MESSAGE_SWIPE_DELETED, et.MESSAGE_UPDATED]) {
    if (ev) es.on(ev, (_id:unknown,detail?:{pendingGeneration?:boolean}) => {
      if(ev===et.MESSAGE_SWIPED&&detail?.pendingGeneration)return;
      if(swipeHandoff&&ev===et.MESSAGE_UPDATED)return;
      scheduleReconcile(String(ev));
    });
  }
  for (const ev of [et.CHARACTER_MESSAGE_RENDERED, et.USER_MESSAGE_RENDERED, et.MORE_MESSAGES_LOADED, et.MESSAGE_SWIPED]) {
    if (ev) es.on(ev, () => setTimeout(renderMessageDecorations, 50));
  }
  engine.onChange(() => {
    abortBackfillIfFenceChanged(host?.chatId() ?? null, engine?.campaign()?.branchId ?? null);
    refreshUi();
  });
  installUiGuards();
  mountUi(engine, host, () => globalSettings(), () => lock);
  if (c.getCurrentChatId?.()) void loadChat();
  console.log(`[CanonEngine] ${ENGINE_RELEASE} loaded`);
  // installed from main, not a release: say so once per commit (after the page has settled)
  setTimeout(() => { warnIfMain(() => globalSettings()).catch((e) => console.warn('[CanonEngine] install check failed', e)); }, 6000);
}

// ST loads extension modules after the app initializes; init immediately when possible.
(async () => {
  try {
    const c = ctx();
    if (c?.eventSource) await init();
  } catch (e) {
    console.error('[CanonEngine] failed to initialize', e);
    reportError('initialize', e);
  }
})();

export { NS };
