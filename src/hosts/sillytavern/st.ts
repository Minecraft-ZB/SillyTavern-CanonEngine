import { observePrompt } from './prompt-samples';
import { hasPromptEvidence } from './prompt-evidence';
// SillyTavern adapter (verified against ST 1.19.0 @ 06bde939, see COMPATIBILITY.md).
// - managed generation: native Generate is intercepted for bound chats and aborted; the engine
//   then generates a PRIVATE draft with Generate('quiet') (full native prompt assembly, never
//   streamed into the chat, no MESSAGE_RECEIVED/CHARACTER_MESSAGE_RENDERED) and publishes only accepted text
//   through ST's own saveReply.
// - isolation: internal structured tasks use generateRaw; prompt hooks of other extensions are
//   neutralized by restoring the exact task messages at CHAT_COMPLETION_PROMPT_READY.
import { TASK_TAG, isTransient, newId, sha256, deepClone, EngineError, type HostPort, type Persona, type PublishRequest, type LoreEntry, type CampaignData, type Interpretation, type OpType, type SourceEntry, type ChatMsg, type DraftRequest, type ModelPort, type TaskName } from '../../core';
import { HoraeAdapter } from './horae';
import { narrativeIdentity, storyForRetainedReview, storyForReview } from './story';
import { parseAffinity } from './affinity';
import {
  extractUsage,
  parseResponsePayload,
  sseToCompletion,
  stripInlineThinking,
  toolCallReply,
  unpackDraftReply,
  unpackJsonTaskReply,
} from './protocol-unpack';
import { applyTaskPrePrompt, type TaskPrePromptSettings } from './task-preset';
export { sseToCompletion, toolCallReply } from './protocol-unpack';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const SillyTavern: { getContext(): any };

export const NS = 'canonEngine';
const EXT_PROMPT_KEY = 'canon_engine_context';
const EXT_LENGTH_KEY = 'canon_engine_length';
// Sorts before EXT_LENGTH_KEY (ST orders injections by key), so the length note stays last at depth 0.
const EXT_INSTRUCTION_KEY = 'canon_engine_instruction';
// The only Canon Engine injection that ST scans for World Info keys: a short list of this turn's relevant names.
const EXT_LORE_KEY = 'canon_engine_lore';

export interface StModule {
  saveChat: (o?: any) => Promise<void>;
  extension_prompt_types: { IN_PROMPT: number; IN_CHAT: number; BEFORE_PROMPT: number; NONE: number };
  extension_prompt_roles: { SYSTEM: number; USER: number; ASSISTANT: number };
  addOneMessage: (mes: any, opts?: any) => void;
  syncSwipeToMes?: (messageId?: number | null, swipeId?: number | null) => boolean;
  chat: any[];
}

let stModule: StModule | null = null;
export async function loadStModule(): Promise<StModule> {
  if (stModule) return stModule;
  // Same URL as ST's own module graph -> same module instance (versioned adapter dependency).
  const url = '/script.js';
  try {
    stModule = (await import(/* @vite-ignore */ url)) as StModule;
    return stModule;
  } catch (e) {
    const c = ctx();
    if (c?.extension_prompt_types && c?.extension_prompt_roles) return c as StModule;
    throw e;
  }
}

let reasoningModule: any = null;
/** ST's reasoning helpers (same module instance as ST's own). Optional: missing exports mean no reasoning. */
async function loadReasoningModule(): Promise<any> {
  if (reasoningModule) return reasoningModule;
  const url = '/scripts/reasoning.js';
  try { reasoningModule = await import(/* @vite-ignore */ url); } catch { reasoningModule = {}; }
  return reasoningModule;
}

/** Persona Library keeps a Persona as a core text plus toggleable Additional Sections and writes core + enabled
 *  sections ("[Title: content]") into the Persona description. The core, when this Persona has enabled sections and
 *  the description still starts with it (edited in ST's own panel since, or replaced by a variant: null). */
export function personaLibraryCore(entry: any, description: string): string | null {
  const core = typeof entry?.core === 'string' ? entry.core.trim() : '';
  const sections = Array.isArray(entry?.sections) ? entry.sections.filter((s: any) => s?.enabled && String(s.content ?? '').trim()) : [];
  if (!core || !sections.length) return null;
  return description.trim().startsWith(core) ? core : null;
}

/** The Persona as SillyTavern sends it: the names in for {{user}} and {{char}} (and the old <USER>, <BOT>). Only
 *  these: the other macros ({{random}}, {{time}}) would make the same Persona read as a changed one. A name not
 *  known leaves the macro as it is. */
export function withNames(text: string, user: string, char: string): string {
  return text.replace(/\{\{\s*user\s*\}\}|<USER>/gi, (m) => user || m).replace(/\{\{\s*char\s*\}\}|<BOT>/gi, (m) => char || m);
}

/** World Info's secondary-key logic (selective + selectiveLogic: 0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL). */
export function stLogic(e: any): LoreEntry['secondaryLogic'] {
  if (!e?.selective) return null;
  return (['any', 'not_all', 'not_any', 'all'] as const)[Number(e.selectiveLogic) || 0] || 'any';
}

export function ctx(): any {
  return SillyTavern.getContext();
}

/** Operation-scoped flags read by the interceptor and the prompt hooks. */
export const gen = {
  observeRetry: undefined as undefined | ((task:string,backup:boolean,detail:string)=>void),
  observeCall: undefined as undefined | ((key:string,model?:string)=>((usage:import('./monitor-model').Usage)=>void)|undefined),
  checkRecall: undefined as undefined | ((messages: {content: unknown}[]) => void),
  draft: null as null | { preview?: (messages:any[])=>void; token: string; excludeLastAssistant: boolean; captured: any[] | null; before: Set<any> | null; injectedRemoved: number },
  raw: null as null | { token: string; messages: ChatMsg[] },
  lastDraftPrompt: null as null | any[],
  /** Reasoning of the most recent private draft. ST's quiet generation drops it, so it is captured here
   * and attached when that draft is published (the accepted draft is always the latest one). */
  lastDraftReasoning: '',
  lastDraftInfo: null as null | import('../../core').DraftInfo,
};

function attachmentIdentity(m: any): string {
  // ST >= 1.19 stores attachments in extra.files; extra.file is a deprecated getter that logs a
  // console trace when read, so only read it when it is a plain (pre-1.19) data property.
  const legacy = m?.extra ? Object.getOwnPropertyDescriptor(m.extra, 'file') : undefined;
  const files = Array.isArray(m?.extra?.files) ? m.extra.files : legacy && 'value' in legacy && legacy.value ? [legacy.value] : [];
  const media = Array.isArray(m?.extra?.media) ? m.extra.media : [];
  return [...files.map((f: any) => f?.url || f?.name || ''), ...media.map((x: any) => x?.url || '')].join('|');
}

/** A real system message (help, comment, narrator /sys, tool calls), as opposed to a player or GM
 *  message the user hid. ST's hide (eye icon, /hide, extensions that hide summarized messages) only
 *  sets is_system on the message; hiding keeps it out of the prompt but does not erase it from the story. */
export function isGenuineSystem(m: any): boolean {
  if (!m?.is_system) return false;
  if (m.is_user) return false;
  const x = m.extra || {};
  if (x.type || x.tool_invocations || x.isSmallSys) return true;
  if (m.name === 'SillyTavern System') return true;
  // a message Canon Engine already registered as a GM reply stays one when hidden
  if (x[NS]?.mid) return false;
  return !x.api && !x.model && !Array.isArray(m.swipes);
}

export function contentHashOf(role: string, name: string, text: string, attach: string): string {
  return sha256(`${role}\u0000${name}\u0000${text}\u0000${attach}`);
}

// Old manifests were hashed with illustration text. Preserve their exact
// identity for the same swipe; only a byte-identical legacy record can seed it.
export function transcriptHash(role:string,name:string,text:string,attach:string,id:any,expected?:string){
  if(role!=='gm')return contentHashOf(role,name,text,attach);
  const body=narrativeIdentity(text);
  const key=contentHashOf(role,name,body,attach);
  if(expected&&body!==text&&expected===contentHashOf(role,name,text,attach)&&expected!==key){
    id.displayBase={key,legacy:expected,vid:id.vid};
  }
  const old=id.displayBase;
  return old?.key===key&&old.vid===id.vid&&expected&&old.legacy===expected?old.legacy:key;
}

export class StHost implements HostPort {
  promptPolicy?: HostPort['promptPolicy'];
  cardBridge?: HostPort['cardBridge'];
  cardDate?: HostPort['cardDate'];
  guardCardText?:(before:string,after:string)=>void;
  inheritPrompts?: HostPort['inheritPrompts'];
  recallForTurn?: HostPort['recallForTurn'];
  historyPlan?: HostPort['historyPlan'];
  monitor?: HostPort['monitor'];
  observeSave?: (attempt:number)=>ReturnType<import('../../core').MonitorSink['begin']>|undefined;
  verifyToken?: (character: string, file: string, token: string) => Promise<{ ok: boolean; detail: string } | undefined>;
  reviewText(text: string, mode?: 'draft' | 'retained'): string {
    const aliases = this.settings?.()?.affinityTags, policy = this.promptPolicy?.();
    return mode === 'retained' ? storyForRetainedReview(text, aliases, policy) : storyForReview(text, aliases, policy);
  }
  panelRelations(text:string, forRecord=false) {
    const settings=this.settings?.();
    return forRecord && settings?.recordPanelTies===false ? [] : parseAffinity(text,settings?.affinityTags);
  }
  originalHash(index:number,applied:Pick<SourceEntry,'messageId'|'variantId'|'contentHash'>){
    const m=ctx().chat?.[index];
    if(!m?.mes?.includes?.('<bbi_image')||m.is_user)return;
    const text=this.selectedReply(index,applied);
    if(text==null)return;
    const clean=narrativeIdentity(text);
    return clean===text?undefined:contentHashOf('gm',String(m.name||''),clean,attachmentIdentity(m));
  }
  selectedReply(index:number, applied:Pick<SourceEntry,'messageId'|'variantId'|'contentHash'>) {
    const m=ctx().chat?.[index], id=m?.extra?.[NS];
    if (!id || id.mid!==applied.messageId || (id.vid || 'v0')!==applied.variantId || m.is_user || isGenuineSystem(m)) return null;
    const text=String(m.mes ?? '');
    return transcriptHash('gm',String(m.name || ''),text,attachmentIdentity(m),id,applied.contentHash)===applied.contentHash ? text : null;
  }
  sceneTracker: HoraeAdapter | null;
  /** Set when SillyTavern hands its World Info scan to extensions (本局设定 then rewrites the scan itself). */
  loreAppliesOverrides = false;
  lore: NonNullable<HostPort['lore']>;
  /** Reads the host's own settings (Persona Library sections). */
  settings: () => { ignorePersonaSections?: boolean; affinityTags?: string; recordPanelTies?: boolean } = () => ({});
  packStore?: HostPort['packStore'];
  memo?: HostPort['memo'];
  model: ModelPort;
  private saving: Promise<void> = Promise.resolve();
  pendingStamp: null | { messageId: string; variantId: string; commitId: string } = null;
  writerCheck: (() => boolean) | null = null;

  isWriter(): boolean { return this.writerCheck ? this.writerCheck() : true; }

  constructor(model: ModelPort) {
    this.model = model;
    this.sceneTracker = HoraeAdapter.detect();
    const self = this;
    this.lore = { entries: () => this.loreEntries(), get appliesOverrides() { return self.loreAppliesOverrides; } };
  }

  chatId(): string | null {
    try { return ctx().getCurrentChatId?.() || null; } catch { return null; }
  }
  isGroup(): boolean { return !!ctx().groupId; }
  integrity(): string | null { return ctx().chatMetadata?.integrity || null; }

  /** Stable ids live in message.extra.canonEngine (per swipe via swipe_info[i].extra). */
  readTranscript(): SourceEntry[] {
    const c = ctx();
    const chat: any[] = c.chat || [];
    const out: SourceEntry[] = [];
    const saved=this.getCampaign();
    const previous=new Map(saved?.manifest?.map(m=>[m.messageId,m]));
    const seen = new Set<string>();
    // setting: the first message, when it is the character's (a greeting), is not story for Canon
    const skipGreeting = !!c.extensionSettings?.[NS]?.ignoreFirstMessage;
    chat.forEach((m, index) => {
      if (!m) return;
      const kind: SourceEntry['role'] = isGenuineSystem(m) ? 'system' : m.is_user ? 'user' : 'gm';
      const role: SourceEntry['role'] = skipGreeting && index === 0 && kind === 'gm' ? 'system' : kind;
      if (!m.extra || typeof m.extra !== 'object') m.extra = {};
      let id = m.extra[NS];
      if (!id || typeof id !== 'object' || !id.mid) {
        id = { mid: newId('msg'), vid: kind === 'gm' ? newId('var') : 'v0' };
        m.extra[NS] = id;
        this.syncSwipeExtra(m);
      }
      if (seen.has(id.mid)) {
        // a native copy duplicated our identity: the later message gets a fresh identity
        id = { mid: newId('msg'), vid: kind === 'gm' ? newId('var') : 'v0' };
        m.extra[NS] = id;
        this.syncSwipeExtra(m);
      }
      seen.add(id.mid);
      const text = String(m.mes ?? '');
      const old=previous.get(id.mid);
      let expected=old?.variantId===(id.vid||'v0')?old?.contentHash:undefined;
      if(!expected&&role==='gm'&&saved?.interpretations&&(id.displayBase||/<bbi_image\b/i.test(text))){
        const raw=contentHashOf(role,String(m.name||''),text,attachmentIdentity(m));
        const prefix=id.mid+':'+(id.vid||'v0')+':';
        if(saved.interpretations[prefix+raw]?.length)expected=raw;
        else if(id.displayBase&&saved.interpretations[prefix+id.displayBase.legacy]?.length)expected=id.displayBase.legacy;
      }
      out.push({ index, messageId: id.mid, variantId: id.vid || 'v0', contentHash: transcriptHash(role,String(m.name || ''),text,attachmentIdentity(m),id,expected), role, name: String(m.name || ''), text });
    });
    return out;
  }

  private syncSwipeExtra(m: any) {
    if (typeof m.swipe_id === 'number' && Array.isArray(m.swipe_info) && m.swipe_info[m.swipe_id]) {
      const si = m.swipe_info[m.swipe_id];
      si.extra = si.extra && typeof si.extra === 'object' ? si.extra : {};
      si.extra[NS] = deepClone(m.extra[NS]);
    }
  }

  hashAssistant(text: string): string {
    return contentHashOf('gm', String(ctx().name2 || ''), narrativeIdentity(text), '');
  }

  getCampaign(): CampaignData | null {
    if (!this.chatId()) return null; // ST keeps placeholder metadata while no chat is open
    const md = ctx().chatMetadata;
    return (md && md[NS]) || null;
  }
  setCampaign(data: CampaignData | null): void {
    const md = ctx().chatMetadata;
    if (!md || (data && !this.chatId())) return;
    if (data) md[NS] = data; else delete md[NS];
  }

  /**
   * Durable save. Uses ST's own serialized save path (saveChatConditional, which coordinates with
   * ST's and other extensions' saves - concurrent direct saves fail on Windows with EPERM during
   * the atomic rename) and then VERIFIES the result by reading the chat file back, because that
   * path swallows errors. Throws when the save cannot be verified.
   */
  async save(): Promise<void> {
    const run = async () => {
      if (this.isGroup()) throw new Error('group chats are not supported');
      const c = ctx();
      const camp = this.getCampaign();
      const token = newId('sv');
      if (camp) camp.saveToken = token;
      const seen: string[] = [];
      // A slow server (e.g. Docker on a NAS) or another extension's save can keep ST busy; ST then
      // silently skips our save. Retry with growing back-off (~10 s total) before reporting.
      const delays = [500, 1000, 2000, 3000, 4000];
      for (let attempt = 1; attempt <= delays.length + 1; attempt++) {
        if(camp&&this.getCampaign()!==camp)throw Error('保存时已切换对话，停止重试');
        const observed=this.observeSave?.(attempt);
        const req = await this.watchSaveRequest(() => c.saveChat());
        if (!camp) {observed?.('skipped');return;}
        const v = await this.verifySaved(token);
        if (v.ok) {observed?.('ok','读回结果与当前存档一致');return;}
        observed?.(attempt>delays.length?'failed':'retry',req+' · '+v.detail+(attempt<=delays.length?' · '+delays[attempt - 1]+' ms 后再试':''));
        seen.push(`attempt ${attempt}: ${req}; read-back: ${v.detail}`);
        console.warn('[CanonEngine] save not verified', seen[seen.length - 1]);
        if (attempt > delays.length) break;
        await new Promise((r) => setTimeout(r, delays[attempt - 1]));
      }
      throw new Error(`the chat file could not be saved (server did not persist the engine state). ${saveHint(seen)} Details (${seen.length} attempts): ${[...new Set(seen.map((x) => x.replace(/^attempt \d+: /, '')))].join(' | ')}`);
    };
    const p = this.saving.then(run, run);
    this.saving = p.catch(() => undefined);
    return p;
  }

  /** Runs ST's save while recording what happened to its /api/chats/save request (ST swallows errors). */
  private async watchSaveRequest(run: () => Promise<unknown>): Promise<string> {
    let info = 'SillyTavern sent no save request (save skipped: another save still running, or no chat file)';
    let pending: Promise<void> | undefined;
    let seq = 0;
    const stop = observeFetch((url, init, r, err) => {
      if (!/\/api\/chats\/save/.test(url)) return;
      const id = ++seq;
      if (err !== undefined) {
        info = `save request failed: ${(err as Error)?.message ?? String(err)}`;
        return;
      }
      if (!r) return;
      const size = typeof init?.body === 'string' ? init.body.length : (init?.body as Blob | undefined)?.size ?? 0;
      const head = `save request HTTP ${r.status}${r.statusText ? ' ' + r.statusText : ''} (${Math.round(size / 1024)} KB${(init?.headers as any)?.['Content-Encoding'] ? ', compressed' : ''})`;
      info = head;
      if (!r.ok) {
        const clone = r.clone();
        pending = clone.text().then((txt) => {
          if (id !== seq) return;
          const body = txt.slice(0, 160);
          if (body) info = `${head}: ${body}`;
        }, () => { /* ignore */ });
      }
    });
    try { await run(); } finally { stop(); }
    await pending;
    return info;
  }

  async verifySaved(token: string, expected?:SourceEntry[]): Promise<{ ok: boolean; detail: string }> {
    const c = ctx();
    const ch = c.characters?.[c.characterId];
    if (!ch) return { ok: false, detail: 'no current character' };
    const fileName = String(ch.chat || '').replace(/\.jsonl$/i, '');
    if (!expected && this.verifyToken && fileName) {
      const character = String(ch.avatar || '').replace(/\.[^.]+$/, '') || String(ch.name || '');
      if (character) {
        try {
          const fast = await this.verifyToken(character, `${fileName}.jsonl`, token);
          if (fast) return fast;
        } catch { /* fall back to full read-back */ }
      }
    }
    try {
      const resp = await fetch('/api/chats/get', { method: 'POST', headers: c.getRequestHeaders(), cache: 'no-cache', body: JSON.stringify({ ch_name: ch.name, file_name: fileName, avatar_url: ch.avatar }) });
      if (!resp.ok) return { ok: false, detail: `HTTP ${resp.status} reading chat "${ch.chat}"` };
      const data = await resp.json();
      if (!Array.isArray(data) || !data.length) return { ok: false, detail: `chat "${ch.chat}" not found on the server` };
      const saved = data[0]?.chat_metadata?.[NS];
      if (!saved) return { ok: false, detail: `chat "${ch.chat}" has no engine data` };
      if(expected&&(data.length!==expected.length+1||expected.some(m=>{
        const row=data[m.index+1],id=row?.extra?.[NS];
        return row?.mes!==m.text||id?.mid!==m.messageId||(id?.vid||'v0')!==m.variantId;
      })))return {ok:false,detail:'聊天楼层、正文或版本与预期不一致'};
      return saved.saveToken === token ? { ok: true, detail: 'ok' } : { ok: false, detail: 'older engine data on the server' };
    } catch (e) {
      return { ok: false, detail: `read-back failed: ${(e as Error).message}` };
    }
  }

  workshopHash(e:SourceEntry,text:string){
    const m=ctx().chat[e.index];
    return transcriptHash(e.role,e.name,text,attachmentIdentity(m),m.extra?.[NS]||{},e.contentHash);
  }

  async publish(req: PublishRequest, _interp: Interpretation): Promise<void> {
    const c = ctx();
    const chat: any[] = c.chat;
    this.pendingStamp = { messageId: req.messageId, variantId: req.variantId, commitId: req.commitId };
    const reasoning = gen.lastDraftReasoning;
    gen.lastDraftReasoning = '';
    try {
      if (req.op === 'swipe') {
        // ST reverts its own slot after the aborted native overswipe (endSwipe clamp), so the
        // managed swipe opens the new native slot itself, exactly as swipe() does before Generate.
        const last = chat[chat.length - 1];
        if (!last || last.is_user || last.is_system) throw new Error('the swiped reply is no longer the last message');
        if (!Array.isArray(last.swipes)) { last.swipes = [last.mes]; last.swipe_info = [{ send_date: last.send_date, gen_started: last.gen_started, gen_finished: last.gen_finished, extra: structuredClone(last.extra || {}) }]; last.swipe_id = 0; }
        await this.settleSwipe();
        try { (await loadStModule() as any).syncMesToSwipe?.(chat.length - 1); } catch { /* optional */ }
        last.swipe_id = last.swipes.length;
        await c.saveReply({ type: 'swipe', getMessage: req.text, reasoning });
      } else if (req.op === 'continue') {
        await c.saveReply({ type: 'appendFinal', getMessage: req.text });
      } else {
        await c.saveReply({ type: 'normal', getMessage: req.text, reasoning });
      }
      // Ensure the stamp landed (MESSAGE_RECEIVED hook) even if another listener replaced extra.
      const m = chat[chat.length - 1];
      if (m && !m.is_user) {
        m.extra = m.extra || {};
        m.extra[NS] = { mid: req.messageId, vid: req.variantId, commitId: req.commitId };
        this.syncSwipeExtra(m);
      }
    } finally {
      this.pendingStamp = null;
    }
    await this.save();
  }

  /** Wait (bounded) until ST's native swipe animation/revert has finished. */
  async settleSwipe(): Promise<void> {
    const c = ctx();
    for (let i = 0; i < 40; i++) {
      let st: unknown = 'none';
      try { st = c.swipe?.state?.(); } catch { /* ignore */ }
      if (!st || st === 'none' || st === 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** MESSAGE_RECEIVED (first listener): stamp identity before render/other extensions run. */
  stampReceived(messageId: number) {
    if (!this.pendingStamp) return;
    const m = ctx().chat?.[messageId];
    if (!m || m.is_user) return;
    m.extra = m.extra || {};
    m.extra[NS] = { mid: this.pendingStamp.messageId, vid: this.pendingStamp.variantId, commitId: this.pendingStamp.commitId };
  }

  /** The last reply out of the chat, as SillyTavern's own Regenerate does before it generates. */
  async removeLastReply(): Promise<unknown | null> {
    const c = ctx();
    const chat: any[] = c.chat;
    const last = chat[chat.length - 1];
    if (!last || last.is_user || last.is_system || typeof c.deleteLastMessage !== 'function') return null;
    const prior = { message: structuredClone(last) };
    await c.deleteLastMessage();
    return prior;
  }

  async restorePrior(op: OpType, prior: any): Promise<void> {
    const c = ctx();
    const mod = await loadStModule();
    const chat: any[] = c.chat;
    if (op === 'regenerate' && prior?.message) {
      const last = chat[chat.length - 1];
      const lastId = last?.extra?.[NS]?.mid;
      if (lastId && lastId === prior.message?.extra?.[NS]?.mid) return; // already present
      chat.push(prior.message);
      mod.addOneMessage(prior.message);
      await this.save();
    } else if (op === 'swipe' && prior && typeof prior.mesId === 'number') {
      const m = chat[prior.mesId];
      if (!m) return;
      if (typeof m.swipe_id === 'number' && m.swipe_id >= (m.swipes?.length ?? 0)) {
        m.swipe_id = prior.swipeId;
        if (mod.syncSwipeToMes) mod.syncSwipeToMes(prior.mesId, prior.swipeId);
        else { m.mes = m.swipes[prior.swipeId]; m.extra = structuredClone(m.swipe_info?.[prior.swipeId]?.extra || m.extra); }
        mod.addOneMessage(m, { type: 'swipe', forceId: prior.mesId, scroll: true });
        try { c.swipe?.refresh?.(); } catch { /* cosmetic */ }
        await this.save();
      }
    }
  }

  async settle(): Promise<void> { await this.settleSwipe(); }

  async loreEntries(): Promise<LoreEntry[]> {
    const c = ctx();
    let wi: any = {};
    const url = '/scripts/world-info.js';
    try { wi = await import(/* @vite-ignore */ url); } catch { /* older ST: global books unknown */ }
    const ch = c.characters?.[c.characterId];
    const avatar = String(ch?.avatar || '').trim();
    const stem = avatar.replace(/\.[^.]+$/, '');
    const chName = String(ch?.name || '').trim();
    const extra: string[] = [];
    const pushName = (list: string[], v: unknown) => { if (typeof v === 'string' && v.trim() && !list.includes(v.trim())) list.push(v.trim()); };
    for (const k of [avatar, stem]) {
      if (!k) continue;
      try { for (const n of wi.getCharaAuxWorlds?.(k) || []) pushName(extra, n); } catch { /* older ST */ }
    }
    for (const x of wi.world_info?.charLore || []) {
      const en = String(x?.name || '').trim();
      if (en && (en === avatar || (stem && en === stem) || (chName && en === chName))) {
        for (const n of x?.extraBooks || []) pushName(extra, n);
      }
    }
    const chatBooks: string[] = [];
    try { for (const n of wi.getChatWorldInfoNames?.(c.chatMetadata) || []) pushName(chatBooks, n); } catch { /* older ST */ }
    const rawChat = c.chatMetadata?.world_info;
    if (Array.isArray(rawChat)) for (const n of rawChat) pushName(chatBooks, n);
    else pushName(chatBooks, rawChat);
    const names = [...new Set<string>([...(wi.selected_world_info || []), ch?.data?.extensions?.world, ...extra, ...chatBooks, c.powerUserSettings?.persona_description_lorebook].filter(Boolean))];
    const load = c.loadWorldInfo || wi.loadWorldInfo;
    if (!load) return [];
    const out: LoreEntry[] = [];
    for (const book of names) {
      let d: any = null;
      try { d = await load(book); } catch { continue; }
      for (const e of Object.values<any>(d?.entries || {})) {
        out.push({
          book, uid: e.uid, title: String(e.comment || ''), keys: (e.key || []).map(String), secondary: (e.keysecondary || []).map(String),
          secondaryLogic: stLogic(e), constant: !!e.constant, disabled: !!e.disable,
          caseSensitive: e.caseSensitive ?? null, wholeWords: e.matchWholeWords ?? null, content: String(e.content || ''),
        });
      }
    }
    return out;
  }

  persona(): Persona {
    const opts = { ignoreSections: !!this.settings().ignorePersonaSections };
    const c = ctx();
    const name = String(c.name1 || '');
    const raw = String(c.powerUserSettings?.persona_description || '');
    const rawCore = personaLibraryCore(c.extensionSettings?.personaLibrarySections?.[(stModule as any)?.user_avatar], raw);
    const description = withNames(raw, name, String(c.name2 || '')), core = rawCore === null ? null : withNames(rawCore, name, String(c.name2 || ''));
    if (core === null) return { name, description };
    return opts?.ignoreSections ? { name, description: core, alt: description, source: 'persona_core' } : { name, description, alt: core };
  }

  now(): number { return Date.now(); }

  log(level: 'info' | 'warn' | 'error' | 'debug', msg: string, data?: unknown) {
    const f = level === 'error' ? console.error : level === 'warn' ? console.warn : level === 'debug' ? console.debug : console.log;
    f(`[CanonEngine] ${msg}`, data === undefined ? '' : data);
  }
}

// -------------------------------------------------------------------------------------------------
// Model port over ST's configured connection

/** Provider-reported token use of Canon Engine's own requests (story drafts carry the engine context,
 *  analysis calls carry a task tag); other extensions' requests are not counted. */
const usage: import('../../core').TokenUsage = { input: 0, output: 0, calls: 0, unreported: 0, storyInput: 0, storyOutput: 0, costUsd: 0, storyCostUsd: 0, costUnreported: 0, diem: 0, byTask: {} };
let usageTapped = false;
type FetchObserver = (url: string, init: RequestInit | undefined, res?: Response, err?: unknown) => void;
const fetchObservers = new Set<FetchObserver>();
function notifyFetch(url: string, init: RequestInit | undefined, res?: Response, err?: unknown) {
  for (const obs of [...fetchObservers]) {
    try { obs(url, init, res, err); } catch { /* observer errors must never break fetch */ }
  }
}
function observeFetch(obs: FetchObserver): () => void {
  tapUsage();
  fetchObservers.add(obs);
  return () => { fetchObservers.delete(obs); };
}
function isStreamUnsupported(text: string): boolean {
  return /stream|sse|text\/event-stream/i.test(text) &&
    /unsupported|not\s+(?:supported|allowed)|does\s+not\s+support|invalid|unknown|unrecognized|disallowed/i.test(text);
}

const EMPTY_CONTENT_ERR_RE = /no message generated|empty response|empty content/i;
const HTTP_OR_NETWORK_ERR_RE = /\b(?:http\s*[45]\d\d|[45]\d\d)\b|status\s*[45]\d\d|failed to fetch|networkerror|network error|fetch failed|econnreset|etimedout|socket hang up|enotfound|econnrefused/i;

function isEmptyContentError(err: unknown): boolean {
  const e = err as { message?: unknown; cause?: { message?: unknown } } | null | undefined;
  const parts: string[] = [];
  if (typeof e?.message === 'string' && e.message) parts.push(e.message);
  if (typeof e?.cause?.message === 'string' && e.cause.message) parts.push(e.cause.message);
  const msg = parts.length ? parts.join(' ') : String(err ?? '');
  return EMPTY_CONTENT_ERR_RE.test(msg) && !HTTP_OR_NETWORK_ERR_RE.test(msg) && !isTransient(msg);
}

function extractRequestMessagesText(reqBody: any): string | null {
  if (!reqBody || typeof reqBody !== 'object' || !Array.isArray(reqBody.messages)) return null;
  const msgTexts: string[] = [];
  for (const m of reqBody.messages) {
    if (!m || typeof m !== 'object') continue;
    if (typeof m.content === 'string') {
      msgTexts.push(m.content);
    } else if (Array.isArray(m.content)) {
      let acc = '';
      for (const p of m.content) {
        if (typeof p === 'string') acc += p;
        else if (p && typeof p === 'object') {
          if (typeof p.text === 'string') acc += p.text;
          else if (p.text && typeof p.text === 'object' && typeof p.text.value === 'string') acc += p.text.value;
          else if (typeof p.content === 'string') acc += p.content;
        }
      }
      if (acc) msgTexts.push(acc);
    } else if (Array.isArray(m.parts)) {
      let acc = '';
      for (const p of m.parts) {
        if (typeof p === 'string') acc += p;
        else if (p && typeof p === 'object' && typeof p.text === 'string') acc += p.text;
      }
      if (acc) msgTexts.push(acc);
    }
  }
  return msgTexts.join('\n');
}

/** The request's cost as the provider reports it in the response, in USD (null when it reports none). */
import {costOf,deepseekCost,isDeepSeekOfficial} from './inference-cost';
export {costOf,deepseekCost,isDeepSeekOfficial,deepseekPeak} from './inference-cost';
/** Request body for streaming a non-streamed Canon request to a custom (OpenAI-compatible) endpoint, or null. */
export function streamedBody(body: string): string | null {
  let b: any;
  try { b = JSON.parse(body); } catch { return null; }
  if (b?.stream !== false || b.chat_completion_source !== 'custom') return null;
  // The usage chunk is opt-in for streams; ST forwards "Include Body Parameters" (YAML) to the provider.
  const yaml = String(b.custom_include_body || '');
  const t = yaml.trim();
  if (!/stream_options/.test(yaml) && !t.startsWith('{') && !t.startsWith('-')) b.custom_include_body = (t ? yaml.replace(/\s*$/, '\n') : '') + 'stream_options:\n  include_usage: true';
  b.stream = true;
  return JSON.stringify(b);
}

/** No data at all from the provider for this long ends a streamed request (see tapUsage). */
export const STREAM_STALL_MS = 300000;

class StreamStall extends Error {}
/** Set when the story draft's stream stalled (SillyTavern's quiet generation may swallow the fetch error). */
let lastDraftStall: string | null = null;

function stallError(ms: number, what: string) {
  return new StreamStall(`the provider sent nothing for ${Math.round(ms / 1000)}s (${what}); the connection stalled, so 世界织机 stopped waiting. Check the provider's status or request log; try again.`);
}

/** Resolve p, or abort and reject when it takes longer than ms. */
async function withStall<T>(p: Promise<T>, ctrl: AbortController, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // reject first: aborting also rejects the pending read
  const t = new Promise<never>((_, rej) => { timer = setTimeout(() => { rej(stallError(ms, what)); ctrl.abort(); }, ms); });
  try { return await Promise.race([p, t]); } finally { clearTimeout(timer); }
}

/** Read a streamed body to the end; any bytes (tokens or keep-alive comments) reset the stall timer. */
export async function readStream(r: Response, ctrl: AbortController, ms: number): Promise<string> {
  if (!r.body) return r.text();
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await withStall(reader.read(), ctrl, ms, 'in the middle of the reply');
    if (done) break;
    text += dec.decode(value, { stream: true });
  }
  return text + dec.decode();
}

function tapUsage() {
  if (usageTapped || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  usageTapped = true;
  const orig = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let res: Response | null = null;
    const url0 = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body0 = typeof init?.body === 'string' ? init.body : '';
    const tracked = /\/api\/backends\/(chat|text)-completions\/generate/.test(url0) && (body0.includes('[CANON ENGINE CONTEXT') || body0.includes('[CANON_ENGINE_TASK:'));
    const observe = () => {
      if (!tracked || !gen.observeCall) return;
      try {
        const task = /\[CANON_ENGINE_TASK:([A-Za-z_]+)\]/.exec(body0)?.[1] || 'draft';
        const model = JSON.parse(body0)?.model;
        return gen.observeCall(task,typeof model==='string'?model:undefined);
      } catch { return; }
    };
    let complete = observe();
    // Canon's requests are not streamed to ST (drafts are private), but a long non-streamed request
    // sits silent until the whole reply exists, and provider gateways close it (live finding: a
    // reasoning model behind a custom endpoint answered "504 Gateway Timeout" after ~90s). Stream it
    // to the provider so tokens keep the connection alive, then hand ST one ordinary completion.
    const sb = url0.includes('/api/backends/chat-completions/generate') && (body0.includes('[CANON ENGINE CONTEXT') || body0.includes('[CANON_ENGINE_TASK:')) ? streamedBody(body0) : null;
    if (sb) {
      // A stream that goes silent without closing would otherwise be waited on until the reply timeout
      // (live: 33 minutes with no reply and no error). Thinking models keep sending tokens, so total
      // silence for this long means the connection is dead.
      const ctrl = new AbortController();
      const outer = init?.signal;
      if (outer?.aborted) ctrl.abort(); else outer?.addEventListener('abort', () => ctrl.abort(), { once: true });
      const stallMs = Number((globalThis as any).__canonStreamStallMs) || STREAM_STALL_MS;
      try {
        const r = await withStall(orig(input, { ...init, body: sb, signal: ctrl.signal }), ctrl, stallMs, 'waiting for the provider to start the reply');
        if (r.ok) {
          const text = await readStream(r, ctrl, stallMs);
          const done = sseToCompletion(text);
          res = done ? new Response(JSON.stringify(done), { status: 200, headers: { 'Content-Type': 'application/json' } }) : new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers });
        } else if (r.status === 400) {
          // Only fall back to non-streamed when the provider explicitly rejects streaming parameters before readStream.
          const errText = await r.clone().text().catch(() => '');
          if (isStreamUnsupported(errText)) complete?.({error:'HTTP 400 · 转普通请求'});
          else res = r;
        } else {
          res = r;
        }
      } catch (e) {
        complete?.({error:e instanceof StreamStall?'流式响应超时':ctrl.signal.aborted?'请求中止':'流式请求失败'});
        if (e instanceof StreamStall && body0.includes('[CANON ENGINE CONTEXT') && !body0.includes('[CANON_ENGINE_TASK:')) lastDraftStall = e.message;
        notifyFetch(url0, init, undefined, e);
        throw e;
      }
      if (!res) complete = observe();
    }
    const startedAt = new Date();
    if (!res) {
      try { res = await orig(input, init); }
      catch (err) { complete?.({error:init?.signal?.aborted?'请求中止':'网络请求失败'}); notifyFetch(url0, init, undefined, err); throw err; }
    }
    try {
      const body = body0;
      if (tracked) {
        usage.calls++;
        const resp = res;
        const ct = resp.headers?.get?.('content-type') || '';
        resp.clone().text().then((raw) => {
          const d = parseResponsePayload(raw, ct);
          if (!d || typeof d !== 'object') throw new Error('unparseable');
          const u = d.usage;
          const nu = extractUsage(d);
          const inp = nu.input, out = nu.output;
          const story = !body.includes('[CANON_ENGINE_TASK:');
          const i = inp ?? 0, o = out ?? 0;
          if (inp !== undefined || out !== undefined) { usage.input += i; usage.output += o; if (story) { usage.storyInput! += i; usage.storyOutput! += o; } } else usage.unreported++;
          const c = costOf(d);
          const estimated=c.usd===null;
          if (c.usd === null) {
            let b: any = null;
            try { b = JSON.parse(body); } catch { /* not JSON */ }
            if (isDeepSeekOfficial(b)) c.usd = deepseekCost(String(nu.model || b?.model || ''), u, startedAt);
          }
          if (c.usd !== null) { usage.costUsd! += c.usd; if (story) usage.storyCostUsd! += c.usd; } else usage.costUnreported!++;
          usage.diem! += c.diem;
          // per task, with the part of the input the provider's prompt cache served (OpenAI, DeepSeek, Claude, Gemini, Responses)
          const task = story ? 'draft' : (/\[CANON_ENGINE_TASK:([A-Za-z_]+)\]/.exec(body)?.[1] || 'task');
          const tu = (usage.byTask![task] ||= { calls: 0, input: 0, cached: 0, output: 0, usd: 0 });
          tu.calls++; tu.input += i; tu.output += o; tu.usd += c.usd ?? 0;
          const cached = nu.cached;
          tu.cached += cached ?? 0;
          complete?.({model:nu.model,input:inp,output:out,cached,usd:c.usd??undefined,estimated,
            error:!resp?.ok?'HTTP '+resp?.status:d?.error?'服务商返回错误':undefined});
        }).catch(() => { usage.unreported++; usage.costUnreported!++; complete?.({error:resp?.ok?'响应无法解析':'HTTP '+resp?.status}); });
      }
    } catch { complete?.({error:'无法读取响应统计'}); }
    notifyFetch(url0, init, res);
    return res;
  }) as typeof fetch;
}

/** An analysis answer that is a refusal rather than the JSON every task asks for: no JSON object or list at all. */
export const looksRefused = (out: string) => !/[{[]/.test(out);

export class StModel implements ModelPort {
  constructor() { tapUsage(); }
  lastDraftInfo() { return gen.lastDraftInfo; }
  takeUsage() { const u: import('../../core').TokenUsage = { ...usage, ...(this.backupUses.length ? { backup: this.backupUses.splice(0) } : {}) }; usage.input = usage.output = usage.calls = usage.unreported = usage.storyInput = usage.storyOutput = usage.costUsd = usage.storyCostUsd = usage.costUnreported = usage.diem = 0; usage.byTask = {}; return u; }
  private queue: Promise<unknown> = Promise.resolve();
  horaePresent = false;
  /** Read at call time so the drawer setting applies immediately. */
  taskTemperature: () => number = () => 0.2;
  /** Connection profile for internal analysis tasks ('' = the chat's own connection). Story drafts never use it. */
  taskProfileId: () => string = () => '';
  /** Extra body parameters (YAML) for profile requests; overrides what the active chat settings would add. */
  taskExtraBody: () => string = () => '';
  /** Backup connection profile ('' = none): takes over one analysis task when the main connection blocks it,
   *  refuses it (an answer with no JSON at all) or returns nothing. Its own extra body parameters. */
  taskBackupProfileId: () => string = () => '';
  taskBackupExtraBody: () => string = () => '';
  /** Connection profile for 角色盘算 (the mind task; '' = the analysis connection). Its own preset's body parameters. */
  mindProfileId: () => string = () => '';
  copilotProfileId: () => string = () => '';
  /** Optional custom pre-prompt injected into background tasks (never applied to story drafts). */
  taskPrePrompt?: () => TaskPrePromptSettings | null | undefined;
  /** Tasks the backup answered since the last takeUsage(), with why. */
  private backupUses: string[] = [];

  /** Human-readable name of the connection internal tasks use (for error messages). */
  describeTaskConnection(): string {
    const id = this.taskProfileId();
    const backup = this.taskBackupProfileId() ? ` (backup: ${this.profileLabel(this.taskBackupProfileId(), 'backup profile')})` : '';
    if (!id) {
      const cs = (ctx().chatCompletionSettings || {}) as Record<string, unknown>;
      return `the chat's own connection (${cs.custom_model || cs.openai_model || 'current model'})${backup}`;
    }
    return this.profileLabel(id, 'analysis profile') + backup;
  }

  private profileLabel(id: string, what: string): string {
    try { const p = (ctx() as any).ConnectionManagerRequestService.getProfile(id); return `${what} "${p.name}" (${p.model || 'model not set'})`; } catch { return `a missing ${what}`; }
  }

  /** One internal-task completion, through the task profile when one is configured. */
  private async complete(
    msgs: ChatMsg[],
    budget: number,
    signal?: AbortSignal,
    profileId = this.taskProfileId(),
    extraBody = this.taskExtraBody(),
    task?: TaskName,
  ): Promise<string> {
    const c = ctx();
    const taskTag = /\[CANON_ENGINE_TASK:[A-Za-z_]+\]/.exec(String(msgs[0]?.content ?? ''))?.[0] || '';
    const lastContent = String(msgs[msgs.length - 1]?.content ?? '').trim();
    const anchorHead = lastContent.slice(0, 80).trim();
    const anchorTail = lastContent.slice(-80).trim();
    const keepKeys = task === 'combat' ? new Set(['reasoning']) : undefined;
    let capturedPayload: Promise<unknown> | null = null;
    const stopObserve = observeFetch((url, init, res) => {
      // Gate 1: OK response from chat-completions endpoint
      if (!res || !res.ok || !url.includes('/api/backends/chat-completions/generate')) return;
      // Gate 2: string body excluding story draft context
      if (typeof init?.body !== 'string' || init.body.includes('[CANON ENGINE CONTEXT')) return;
      // Gate 3: exact task tag gate (excludes live-recall, drafts, workshop-model, Horae)
      if (taskTag && !init.body.includes(taskTag)) return;
      if (!taskTag && !anchorHead && !anchorTail) return;
      // Gate 4: payload anchor gate against parsed reqBody.messages text
      let reqBody: any;
      try { reqBody = JSON.parse(init.body); } catch { return; }
      const combinedText = extractRequestMessagesText(reqBody);
      if (combinedText === null) return;
      if (anchorHead && !combinedText.includes(anchorHead)) return;
      if (anchorTail && !combinedText.includes(anchorTail)) return;
      const ct = res.headers?.get?.('content-type') || '';
      try {
        capturedPayload = res
          .clone()
          .text()
          .then((raw) => parseResponsePayload(raw, ct))
          .catch(() => null);
      } catch { /* ignore clone failures */ }
    });
    let attemptedRecovery = false;
    const recoverFromCaptured = async (): Promise<string | null> => {
      if (attemptedRecovery || !capturedPayload || signal?.aborted) return null;
      attemptedRecovery = true;
      const payload = await capturedPayload;
      if (!payload) return null;
      return unpackJsonTaskReply(payload, keepKeys ? { keepKeys } : undefined);
    };
    try {
      if (profileId) {
        const svc = (c as any).ConnectionManagerRequestService;
        if (!svc) throw new Error('the analysis connection profile needs the SillyTavern Connection Manager (Connection Profiles), which is not available');
        let profile: any;
        try { profile = svc.getProfile(profileId); } catch { throw new Error('the connection profile chosen for 世界织机 analysis no longer exists; pick another one in the 世界织机 settings'); }
        try {
          // SillyTavern builds profile requests from the ACTIVE chat settings overlaid with the profile's
          // preset, so "Include Body Parameters" (e.g. Venice's disable_thinking) would otherwise come
          // from the story connection. taskExtraBody pins them for analysis requests.
          const extra = extraBody.trim();
          const res = await svc.sendRequest(profileId, msgs, budget, { stream: false, signal: signal || null, extractData: true, includePreset: true }, { temperature: this.taskTemperature(), ...(extra ? { custom_include_body: extra } : {}) });
          const out = String((res as { content?: string })?.content ?? '').trim();
          if (stripInlineThinking(out).text.trim()) return out;
          const recovered = await recoverFromCaptured();
          if (recovered !== null) return recovered;
          if (out) return out;
          throw new Error('No message generated');
        } catch (e) {
          if (!signal?.aborted && isEmptyContentError(e) && capturedPayload) {
            const recovered = await recoverFromCaptured();
            if (recovered !== null) return recovered;
          }
          const err = e as Error & { cause?: Error };
          if (/No message generated/.test(err.message)) throw err;
          throw new Error(`analysis profile "${profile?.name || profileId}": ${err.cause?.message || err.message}`);
        }
      }
      // Same connection as the chat: ST's generateRaw, at a temporarily lowered temperature.
      const cs = c.chatCompletionSettings as Record<string, unknown> | undefined;
      const savedTemp = cs?.temp_openai;
      if (cs && savedTemp !== undefined) cs.temp_openai = Math.min(Number(savedTemp), this.taskTemperature());
      try {
        const out = String((await c.generateRaw({ prompt: msgs, responseLength: budget, trimNames: false })) ?? '');
        if (stripInlineThinking(out).text.trim()) return out;
        const recovered = await recoverFromCaptured();
        if (recovered !== null) return recovered;
        return out;
      } catch (e) {
        if (!signal?.aborted && isEmptyContentError(e) && capturedPayload) {
          const recovered = await recoverFromCaptured();
          if (recovered !== null) return recovered;
        }
        throw e;
      } finally {
        if (cs && savedTemp !== undefined) cs.temp_openai = savedTemp;
      }
    } finally {
      stopObserve();
    }
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** Calls go out one at a time (serialize): a call's time limit counts from when it is sent (onStart). */
  readonly reportsStart = true;
  runTask(task: TaskName, messages: ChatMsg[], opts: { signal?: AbortSignal; maxTokens?: number; onStart?: () => void }): Promise<string> {
    return this.serialize(async () => {
      if (opts.signal?.aborted) throw new Error('aborted');
      opts.onStart?.();
      const c = ctx();
      const baseMsgs = applyTaskPrePrompt(task, messages, this.taskPrePrompt?.()) as ChatMsg[];
      observePrompt(task, baseMsgs);
      const msgs = baseMsgs.map((m) => ({ ...m }));
      // Horae fork convention: skip its context injection / vector recall for this internal request.
      if (this.horaePresent && msgs.length) msgs[0].content += `\n[HORAE_INTERNAL:NO_CONTEXT_INJECTION:canon]\n[HORAE_INTERNAL:NO_VECTOR_RECALL:canon]`;
      const token = newId('raw');
      gen.raw = { token, messages: baseMsgs.map((m) => ({ ...m })) };
      // generateRaw has no signal parameter; ST aborts raw generations on GENERATION_STOPPED.
      const stopRaw = () => { if (!this.taskProfileId()) try { (c as any).eventSource?.emit((c as any).eventTypes?.GENERATION_STOPPED ?? 'generation_stopped'); } catch { /* ignore */ } };
      opts.signal?.addEventListener('abort', stopRaw, { once: true });
      try {
        // Empty replies are common with reasoning models (thinking uses up the budget) and with
        // provider content filters. Retry with a larger budget before giving up.
        let budget = opts.maxTokens || 4096;
        const backupId = this.taskBackupProfileId();
        const hasBackup = !!backupId && backupId !== this.taskProfileId();
        // Internal analysis runs near-deterministically (taskTemperature): at a story temperature
        // such as 1.0, models drift and emit broken or truncated JSON.
        let why: string;
        for (let attempt = 1; ; attempt++) {
          try {
            const own = task === 'mind' ? this.mindProfileId() : task === 'copilot' ? this.copilotProfileId() : '';
            const out = own
              ? await this.complete(msgs, budget, opts.signal, own, '', task)
              : await this.complete(msgs, budget, opts.signal, undefined, undefined, task);
            if (!hasBackup || !looksRefused(out)) return out;
            why = `refused: "${out.replace(/\s+/g, ' ').slice(0, 120)}"`;
            break;
          } catch (e) {
            const msg = (e as Error).message;
            if (opts.signal?.aborted) throw e;
            const empty = /No message generated/i.test(msg);
            // Temporary trouble (busy, rate limit, gateway) is retried on the same connection by the caller.
            if (hasBackup && !empty && !isTransient(msg)) { why = `error: ${msg.slice(0, 200)}`; break; }
            if (!empty) throw e;
            // A content filter often answers with nothing: with a backup, one larger try is enough.
            if (hasBackup && attempt >= 2) { why = `empty reply ${attempt} times`; break; }
            if (attempt >= 3) throw new Error(`the model returned an empty reply ${attempt} times (last budget ${budget} tokens). Usual causes: a reasoning/thinking model spending the whole budget on reasoning (lower its reasoning effort, or choose a fast non-reasoning model as the analysis connection in the 世界织机 settings), a provider content filter blocking the request, or a very small max response length.`);
            budget = Math.min(budget * 2, 16384);
            gen.observeRetry?.(task,false,'服务商返回空内容，调整输出上限为 '+budget+' Token');
          }
        }
        if (opts.signal?.aborted) throw new Error('aborted');
        try {
          gen.observeRetry?.(task,true,why);
          const out = await this.complete(msgs, opts.maxTokens || 4096, opts.signal, backupId, this.taskBackupExtraBody(), task);
          this.backupUses.push(`${task}: ${why}`);
          return out;
        } catch (e) {
          throw new Error(`main analysis connection failed (${why}); the backup failed too: ${(e as Error).message}`);
        }
      } finally {
        opts.signal?.removeEventListener('abort', stopRaw);
        if (gen.raw?.token === token) gen.raw = null;
      }
    });
  }

  generateDraft(req: DraftRequest): Promise<string> {
    return this.serialize(async () => {
      if (req.signal?.aborted) throw new Error('aborted');
      const c = ctx();
      const mod = await loadStModule();
      const token = newId('draft');
      gen.draft = { token, preview:messages=>{if(!req.signal?.aborted)observePrompt(req.instruction?'repair':'story',messages);}, excludeLastAssistant: req.excludeLastAssistant, captured: null, before: null, injectedRemoved: 0 };
      const rmod = await loadReasoningModule();
      gen.lastDraftReasoning = '';
      gen.lastDraftInfo = null;
      // Quiet generations return only the text. Read the API's reasoning & tool-call payload from our own draft
      // request's response (identified by the engine context in its body, excluding internal tasks), as ST does for normal replies.
      const capturedDraft: { payload?: Promise<unknown>; hostReasoning?: Promise<string> } = {};
      c.setExtensionPrompt(EXT_PROMPT_KEY, req.engineContext, mod.extension_prompt_types.IN_CHAT, 1, false, mod.extension_prompt_roles.SYSTEM);
      // Depth 0: after the latest message, so nothing sits between the length instruction and the reply.
      c.setExtensionPrompt(EXT_LENGTH_KEY, req.lengthNote || '', mod.extension_prompt_types.IN_CHAT, 0, false, mod.extension_prompt_roles.SYSTEM);
      // Continue/repair instructions go in as an unscanned injection, not as the quiet prompt: ST scans the
      // quiet prompt for World Info keys, and a repair's facts list names every pack entity (live finding:
      // a 1373-entry lorebook added ~50k tokens to one repair).
      c.setExtensionPrompt(EXT_INSTRUCTION_KEY, req.instruction || '', mod.extension_prompt_types.IN_CHAT, 0, false, mod.extension_prompt_roles.SYSTEM);
      // Lore for the characters the engine brings into play (e.g. a planned pursuer nobody named in the
      // last messages) comes from the user's lorebooks through this scanned line.
      const lore = (req.loreNames || []).length ? `[Canon Engine: relevant to this turn: ${req.loreNames!.join(', ')}]` : '';
      c.setExtensionPrompt(EXT_LORE_KEY, lore, mod.extension_prompt_types.IN_CHAT, 1, true, mod.extension_prompt_roles.SYSTEM);
      const onAbort = () => { try { c.stopGeneration?.(); } catch { /* ignore */ } };
      req.signal?.addEventListener('abort', onAbort, { once: true });
      const stopTap = observeFetch((url, init, res) => {
        if (
          !res
          || !res.ok
          || !url.includes('/api/backends/chat-completions/generate')
          || typeof init?.body !== 'string'
          || !init.body.includes('[CANON ENGINE CONTEXT')
          || init.body.includes('[CANON_ENGINE_TASK:')
        ) return;
        let maxTokens: number | undefined;
        try { const b = JSON.parse(init.body); maxTokens = Number(b.max_tokens ?? b.max_completion_tokens ?? b.maxOutputTokens) || undefined; } catch { /* stats are optional */ }
        const ct = res.headers?.get?.('content-type') || '';
        const body = res
          .clone()
          .text()
          .then((raw) => parseResponsePayload(raw, ct))
          .catch(() => null);
        capturedDraft.payload = body;
        capturedDraft.hostReasoning = body.then((d) => {
          if (d && typeof d === 'object') {
            const u = extractUsage(d);
            gen.lastDraftInfo = {
              finish: u.finish,
              outputTokens: u.output,
              reasoningTokens: u.reasoning,
              maxTokens,
            };
            return String(rmod.extractReasoningFromData?.(d) || '');
          }
          return '';
        }).catch(() => '');
      });
      try {
        lastDraftStall = null;
        let out: unknown;
        try { out = await c.generateQuietPrompt({ quietPrompt: '', removeReasoning: false, skipWIAN: false }); } catch (e) { if (lastDraftStall) throw new Error(lastDraftStall); throw e; }
        if (req.signal?.aborted) throw new Error('aborted');
        if (lastDraftStall) throw new Error(lastDraftStall);
        // ST trims in-chat injections that do not fit the model's context size. Never accept a
        // draft whose final prompt lost the engine context.
        const captured = gen.draft?.token === token ? gen.draft.captured : null;
        if(captured&&req.requiredEvidence&&!hasPromptEvidence(captured,req.requiredEvidence)){
          throw new EngineError('capacity','正文请求中的补充记忆、资产或原作参考缺失或发生改动，已停止采纳这份草稿。请检查上下文长度和预设。');
        }
        if (captured && !captured.some((m: any) => typeof m.content === 'string' && m.content.includes('[CANON ENGINE CONTEXT'))) {
          throw new EngineError('capacity', 'SillyTavern dropped the 世界织机 context from the prompt because it did not fit the configured context size. Increase “Context Size (tokens)” in the API settings, or lower budgetChars in 世界织机 advanced settings.');
        }
        // Unpack draft across OpenAI / Responses / Gemini / Claude while preventing double-unpacking and
        // recovering tool-call stories even when content holds only <think>...</think>.
        const draftPayload = capturedDraft.payload ? await capturedDraft.payload : null;
        const hostReasoning = capturedDraft.hostReasoning ? (await capturedDraft.hostReasoning).trim() : '';
        const stripFn = (s: string): { text: string; reasoning: string } => {
          let cur = s;
          let stReason = '';
          if (typeof rmod.removeReasoningFromString === 'function') {
            const stripped = String(rmod.removeReasoningFromString(cur) ?? '');
            if (stripped !== cur) {
              stReason = String(rmod.parseReasoningFromString?.(cur)?.reasoning || '').trim();
              cur = stripped;
            }
          }
          const inline = stripInlineThinking(cur);
          const reasoning = stReason && inline.reasoning && stReason !== inline.reasoning
            ? `${stReason}\n\n${inline.reasoning}`
            : (stReason || inline.reasoning);
          return { text: inline.text, reasoning };
        };
        const unpacked = unpackDraftReply(draftPayload, String(out ?? ''), stripFn);
        const unpackedReasoning = unpacked.reasoning.trim();
        if (!hostReasoning) {
          gen.lastDraftReasoning = unpackedReasoning;
        } else if (!unpackedReasoning || hostReasoning.includes(unpackedReasoning)) {
          gen.lastDraftReasoning = hostReasoning;
        } else if (unpackedReasoning.includes(hostReasoning)) {
          gen.lastDraftReasoning = unpackedReasoning;
        } else {
          gen.lastDraftReasoning = `${hostReasoning}\n\n${unpackedReasoning}`;
        }
        return unpacked.text;
      } finally {
        stopTap();
        req.signal?.removeEventListener('abort', onAbort);
        c.setExtensionPrompt(EXT_PROMPT_KEY, '', mod.extension_prompt_types.IN_CHAT, 1, false, mod.extension_prompt_roles.SYSTEM);
        c.setExtensionPrompt(EXT_LENGTH_KEY, '', mod.extension_prompt_types.IN_CHAT, 0, false, mod.extension_prompt_roles.SYSTEM);
        c.setExtensionPrompt(EXT_INSTRUCTION_KEY, '', mod.extension_prompt_types.IN_CHAT, 0, false, mod.extension_prompt_roles.SYSTEM);
        c.setExtensionPrompt(EXT_LORE_KEY, '', mod.extension_prompt_types.IN_CHAT, 1, false, mod.extension_prompt_roles.SYSTEM);
        if (gen.draft?.token === token) {
          gen.lastDraftPrompt = gen.draft.captured;
          gen.draft = null;
        }
      }
    });
  }
}

// -------------------------------------------------------------------------------------------------
// Prompt hooks (registered once): first + last CHAT_COMPLETION_PROMPT_READY listeners.

export function promptReadyFirst(eventData: any) {
  if (eventData?.dryRun) return;
  if (gen.draft && Array.isArray(eventData?.chat)) gen.draft.before = new Set(eventData.chat);
}

export function promptReadyLast(eventData: any) {
  if (eventData?.dryRun || !Array.isArray(eventData?.chat)) return;
  if (gen.raw && eventData.chat.some((m: any) => typeof m?.content === 'string' && m.content.includes('[CANON_ENGINE_TASK:'))) {
    // Exact task messages only: no lore/persona/memory injected by other extensions.
    eventData.chat.splice(0, eventData.chat.length, ...gen.raw.messages.map((m) => ({ role: m.role, content: m.content })));
    return;
  }
  if (gen.draft) {
    if (HoraeAdapter.excluded && gen.draft.before) {
      // Stale Horae memory after edits: drop messages other extensions injected at prompt-ready time.
      // Retained as a diff because Horae has no guaranteed marker across vector recall / custom templates (locked by I04).
      const before = gen.draft.before;
      for (let i = eventData.chat.length - 1; i >= 0; i--) {
        const m = eventData.chat[i];
        if (!before.has(m) && m?.role === 'system' && typeof m.content === 'string' && !m.content.includes('[CANON ENGINE')) {
          eventData.chat.splice(i, 1);
          gen.draft.injectedRemoved++;
        }
      }
    }
    gen.draft.captured = eventData.chat.map((m: any) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }));
    gen.draft.preview?.(gen.draft.captured!);
    gen.checkRecall?.(gen.draft.captured!);
  }
}

/** True when a message list is one of our internal task prompts. */
export function isTaskPrompt(messages: ChatMsg[]): boolean {
  return messages.some((m) => m.content.includes(TASK_TAG('evaluate').slice(0, 19)));
}

function saveHint(seen: string[]): string {
  const all = seen.join(' ');
  if (/HTTP 413/.test(all)) return 'The request was too large for something between the browser and SillyTavern (usually a reverse proxy such as nginx: raise client_max_body_size, e.g. to 50m).';
  if (/HTTP 400/.test(all) && /integrity/i.test(all)) return 'SillyTavern refused the save because the chat file changed elsewhere (another browser/device has this chat open). Close other tabs/devices and reload.';
  if (/HTTP 403|HTTP 401/.test(all)) return 'SillyTavern refused the save (session/CSRF expired). Reload the page.';
  if (/no save request/.test(all)) return 'SillyTavern skipped the save. Wait a moment and press Retry.';
  return 'Press Retry; if it keeps failing, reload the page and send these details.';
}
