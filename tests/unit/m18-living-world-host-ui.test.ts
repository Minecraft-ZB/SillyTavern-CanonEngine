import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  GraphPanel,
  type EngineLivingWorldView,
  type LivingWorldMode,
  type NarrativePacing,
  type NextDockResult,
} from '../../src/core';
import { mountOverview } from '../../src/hosts/sillytavern/overview';
import { mountUi, openGraph, openLeapDialog, refreshUi } from '../../src/hosts/sillytavern/ui';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM harness (matching m17-host-ui.test.ts)
// ---------------------------------------------------------------------------

class MiniClassList {
  private set = new Set<string>();
  add(...tokens: string[]) { for (const t of tokens) if (t) this.set.add(t); }
  remove(...tokens: string[]) { for (const t of tokens) this.set.delete(t); }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) { this.set.delete(token); return false; }
      this.set.add(token); return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string) { return this.set.has(token); }
  toString() { return [...this.set].join(' '); }
  setFromString(raw: string) {
    this.set.clear();
    for (const t of raw.split(/\s+/).filter(Boolean)) this.set.add(t);
  }
}

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'source']);

function unescHtml(s: string): string {
  return s
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function camelDataKey(raw: string): string {
  return raw.replace(/-([a-z0-9])/gi, (_, ch: string) => ch.toUpperCase());
}

class MiniEl {
  tagName: string;
  id = '';
  type = '';
  value = '';
  title = '';
  checked = false;
  selected = false;
  disabled = false;
  hidden = false;
  open = false;
  tabIndex = 0;
  isConnected = true;
  scrollTop = 0;
  clientWidth = 1440;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classList = new MiniClassList();
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  listeners = new Map<string, Array<(ev: any) => void>>();
  onclick: ((ev: any) => void) | null = null;
  onchange: ((ev: any) => void) | null = null;
  oninput: ((ev: any) => void) | null = null;
  onkeydown: ((ev: any) => void) | null = null;
  onclose: (() => void) | null = null;
  private _text = '';
  private _rawHtml = '';
  private _parts: Array<string | MiniEl> = [];

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className() { return this.classList.toString(); }
  set className(v: string) { this.classList.setFromString(String(v ?? '')); }
  get options(): MiniEl[] { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get textContent(): string {
    if (this._parts.length > 0) return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._parts = [];
    this._text = String(v ?? '');
    this._rawHtml = this._text;
  }
  get innerHTML(): string { return this._rawHtml; }
  set innerHTML(html: string) {
    this._rawHtml = String(html ?? '');
    this._text = '';
    this.children = [];
    this._parts = [];
    parseHtmlInto(this, this._rawHtml);
    if (this.tagName === 'SELECT') {
      const sel = this.options.find((o) => o.selected) || this.options[0];
      if (sel && !this.value) this.value = sel.value;
    }
  }
  appendText(txt: string) {
    if (!txt) return;
    this._parts.push(txt);
    if (this.children.length === 0) this._text += txt;
  }
  setAttribute(name: string, val: string) {
    const k = name.toLowerCase();
    const s = String(val ?? '');
    this.attrs.set(k, s);
    if (k === 'id') this.id = s;
    else if (k === 'class') this.className = s;
    else if (k === 'type') this.type = s;
    else if (k === 'value') this.value = s;
    else if (k === 'title') this.title = s;
    else if (k === 'disabled') this.disabled = true;
    else if (k === 'hidden') this.hidden = true;
    else if (k === 'open') this.open = true;
    else if (k === 'checked') this.checked = true;
    else if (k === 'selected') this.selected = true;
    else if (k.startsWith('data-')) this.dataset[camelDataKey(k.slice(5))] = s;
  }
  getAttribute(name: string): string | null {
    const k = name.toLowerCase();
    if (k === 'id') return this.id || null;
    if (k === 'class') return this.className || null;
    if (k === 'title') return this.title || null;
    if (k === 'open') return this.open ? '' : null;
    if (k === 'hidden') return this.hidden ? '' : null;
    if (k.startsWith('data-')) {
      const dk = camelDataKey(k.slice(5));
      return dk in this.dataset ? this.dataset[dk] : null;
    }
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  removeAttribute(name: string) {
    const k = name.toLowerCase();
    this.attrs.delete(k);
    if (k === 'disabled') this.disabled = false;
    if (k === 'hidden') this.hidden = false;
    if (k === 'open') this.open = false;
    if (k.startsWith('data-')) delete this.dataset[camelDataKey(k.slice(5))];
  }
  toggleAttribute(name: string, force?: boolean): boolean {
    const has = this.getAttribute(name) !== null;
    const next = force === undefined ? !has : !!force;
    if (next) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return next;
  }
  getBoundingClientRect() { return { top: 0, left: 0, right: 300, bottom: 200, width: 300, height: 200 }; }
  append(...nodes: MiniEl[]) { for (const n of nodes) this.appendChild(n); }
  appendChild(child: MiniEl): MiniEl {
    if (child.parentElement) {
      const idx = child.parentElement.children.indexOf(child);
      if (idx >= 0) child.parentElement.children.splice(idx, 1);
      const pidx = child.parentElement._parts.indexOf(child);
      if (pidx >= 0) child.parentElement._parts.splice(pidx, 1);
    }
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    this._parts.push(child);
    return child;
  }
  insertBefore(child: MiniEl, ref: MiniEl | null): MiniEl {
    if (!ref) return this.appendChild(child);
    const idx = this.children.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.splice(idx, 0, child);
    this._parts.splice(idx, 0, child);
    return child;
  }
  replaceChildren(...nodes: MiniEl[]) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [];
    this._text = '';
    this._rawHtml = '';
    this.append(...nodes);
  }
  contains(other: MiniEl | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  remove() {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      const pidx = this.parentElement._parts.indexOf(this);
      if (pidx >= 0) this.parentElement._parts.splice(pidx, 1);
      this.parentElement = null;
    }
    this.isConnected = false;
  }
  focus() {}
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
  addEventListener(ev: string, fn: (e: any) => void) {
    const arr = this.listeners.get(ev) ?? [];
    arr.push(fn);
    this.listeners.set(ev, arr);
  }
  removeEventListener(ev: string, fn: (e: any) => void) {
    const arr = this.listeners.get(ev);
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatchEvent(evOrName: string | Event, target: MiniEl = this) {
    const evName = typeof evOrName === 'string' ? evOrName : evOrName.type;
    const ev: any = {
      type: evName,
      target,
      currentTarget: target,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
    };
    let cur: MiniEl | null = target;
    while (cur) {
      ev.currentTarget = cur;
      if (evName === 'click') cur.onclick?.(ev);
      if (evName === 'change') cur.onchange?.(ev);
      if (evName === 'input') cur.oninput?.(ev);
      for (const fn of [...(cur.listeners.get(evName) ?? [])]) fn(ev);
      cur = cur.parentElement;
    }
    return true;
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent('click', this);
  }
  matches(selector: string): boolean {
    return selector.split(',').map((s) => s.trim()).filter(Boolean).some((part) => matchCompound(this, part));
  }
  closest<T = MiniEl>(selector: string): T | null {
    let cur: MiniEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur as unknown as T;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll<T = MiniEl>(selector: string): T[] {
    const out: MiniEl[] = [];
    const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
    const walk = (node: MiniEl) => {
      for (const ch of node.children) {
        if (parts.some((p) => matchDescendant(ch, p, this))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out as unknown as T[];
  }
  querySelector<T = MiniEl>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null;
  }
}

function matchSimple(el: MiniEl, token: string): boolean {
  let rest = token.trim().replace(/^:scope/, '');
  if (!rest) return true;
  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('[')) {
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (!m) return false;
      const attr = m[1];
      const expected = m[2] ?? m[3] ?? m[4];
      const actual = el.getAttribute(attr);
      if (expected === undefined) {
        if (actual === null) return false;
      } else if (actual !== expected) {
        return false;
      }
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith(':not(')) {
      const end = rest.indexOf(')');
      if (end < 0) return false;
      const inner = rest.slice(5, end);
      if (matchSimple(el, inner)) return false;
      rest = rest.slice(end + 1);
    } else {
      return false;
    }
  }
  return true;
}

function matchCompound(el: MiniEl, sel: string): boolean {
  return matchDescendant(el, sel, null);
}

function matchDescendant(el: MiniEl, sel: string, root: MiniEl | null): boolean {
  const parts = sel.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  if (!matchSimple(el, parts[parts.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] === '>') {
      i -= 1;
      if (!cur || !matchSimple(cur, parts[i])) return false;
      cur = cur.parentElement;
      continue;
    }
    let found = false;
    while (cur && cur !== root) {
      if (matchSimple(cur, parts[i])) { found = true; cur = cur.parentElement; break; }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

function parseHtmlInto(root: MiniEl, html: string) {
  const stack: MiniEl[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[5] !== undefined) {
      parent.appendText(unescHtml(m[5]));
      continue;
    }
    if (m[1]) {
      const closing = m[1].toUpperCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === closing) {
          if (closing === 'SELECT') {
            const sel = stack[i].options.find((o) => o.selected) || stack[i].options[0];
            if (sel && !stack[i].value) stack[i].value = sel.value;
          } else if (closing === 'TEXTAREA' && !stack[i].value) {
            stack[i].value = stack[i].textContent;
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = new MiniEl(tag);
      const attrStr = m[3] || '';
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const val = am[2] ?? am[3] ?? am[4] ?? '';
        el.setAttribute(am[1], unescHtml(val));
      }
      parent.appendChild(el);
      if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
    }
  }
}

function installMiniDom() {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const docEl = new MiniEl('html');
  docEl.append(head, body);
  const sendForm = new MiniEl('form');
  sendForm.id = 'send_form';
  const sendTextarea = new MiniEl('textarea');
  sendTextarea.id = 'send_textarea';
  sendForm.append(sendTextarea);
  const extSettings = new MiniEl('div');
  extSettings.id = 'extensions_settings';
  body.append(sendForm, extSettings);

  const doc: any = {
    head,
    body,
    documentElement: docEl,
    hidden: false,
    activeElement: null,
    createElement: (tag: string) => new MiniEl(tag),
    getElementById: (id: string) => head.querySelector('#' + id) ?? body.querySelector('#' + id),
    querySelector: (sel: string) => body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [...body.querySelectorAll(sel), ...head.querySelectorAll(sel)],
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const rafQueue: Array<() => void> = [];
  const win: any = {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
  };
  const store = new Map<string, string>();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('location', { hostname: 'example.test', origin: 'https://example.test' });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '0' }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('clearInterval', vi.fn());
  vi.stubGlobal('Element', MiniEl);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);
  vi.stubGlobal('HTMLDetailsElement', MiniEl);
  vi.stubGlobal('Event', class MockEvent {
    type: string;
    bubbles: boolean;
    constructor(type: string, opts?: { bubbles?: boolean }) { this.type = type; this.bubbles = !!opts?.bubbles; }
  });
  const confirmSpy = vi.fn(() => { throw new Error('native confirm forbidden'); });
  const promptSpy = vi.fn(() => { throw new Error('native prompt forbidden'); });
  const alertSpy = vi.fn(() => { throw new Error('native alert forbidden'); });
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('prompt', promptSpy);
  vi.stubGlobal('alert', alertSpy);
  const flushRaf = () => { while (rafQueue.length) rafQueue.shift()!(); };
  return { doc, body, sendTextarea, flushRaf, confirmSpy, promptSpy, alertSpy };
}

function makeMockStContext(profiles: Array<{ id: string; name: string; model?: string }> = [{ id: 'prof-1', name: 'DeepSeek-V3', model: 'deepseek-chat' }]) {
  const saveSettingsDebounced = vi.fn();
  const context = {
    chatId: 'chat-m18',
    chat: [],
    chatMetadata: {},
    characters: [],
    characterId: 0,
    extensionSettings: { canonEngine: {} },
    ConnectionManagerRequestService: {
      getSupportedProfiles: () => profiles,
    },
    saveSettingsDebounced,
  };
  vi.stubGlobal('SillyTavern', { getContext: () => context });
  return { context, saveSettingsDebounced };
}

const origLocalStorage = (globalThis as any).localStorage;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  (globalThis as any).localStorage = origLocalStorage;
});

function createHarness(opts?: {
  enabled?: boolean;
  spoilers?: boolean;
  pacing?: NarrativePacing;
  livingWorldMode?: LivingWorldMode;
  unread?: number;
  nsfwMode?: boolean;
  topicBlocks?: any[];
  revisionSeed?: number;
}) {
  const now = 2 * 1440 + 600; // 2026-12-03 10:00
  const originDate = { y: 2026, m: 12, d: 1 };
  let activePacing: NarrativePacing = opts?.pacing ?? 'episodic';
  let activeLwMode: LivingWorldMode = opts?.livingWorldMode ?? 'auto';
  let activeUnread = opts?.unread ?? 2;
  let activeNsfw = !!opts?.nsfwMode;
  let lwRevSeq = opts?.revisionSeed ?? 1;

  const camp: any = {
    chatId: 'chat-m18',
    sessionId: 'sess-m18',
    branchId: 'br-1',
    packHash: 'hash-m18',
    packVersion: '1.0.0',
    enabled: opts?.enabled ?? true,
    revision: 1,
    pacing: activePacing,
    livingWorldMode: activeLwMode,
    nsfwMode: activeNsfw,
    binding: { originDate, startTick: now, startLabel: '2026-12-03 10:00' },
    uiPreferences: { spoilers: !!opts?.spoilers, inspectorOpen: false },
    recoveryState: { status: 'ok' },
    manifest: [{ role: 'gm', messageId: 'm0', variantId: 'v0', contentHash: 'h0', index: 0 }],
    transcriptFingerprint: 'fp-m18',
    integration: true,
    interpretations: [],
    ledgerRecords: [],
    assetJournal: [],
    worldSettings: { overrides: [], additions: [] },
  };

  const dock: NextDockResult = {
    now,
    primary: {
      tick: now + 90,
      kind: 'world_beat',
      label: '下一处剧情活跃时段',
      reason: '推进至下一件有事发生的时段（具体内容保持悬念）',
      deltaMin: 90,
    },
    alternatives: [],
    currentActiveHint: undefined,
  };

  const settings: any = {
    ...DEFAULT_SETTINGS,
    uiLang: 'zh',
    taskProfileId: 'prof-1',
    inspectorOpen: false,
    livingWorldMode: 'auto' as LivingWorldMode,
  };

  const setPacing = vi.fn(async (mode: NarrativePacing) => {
    activePacing = mode;
    camp.pacing = mode;
    camp.revision += 1;
  });
  const setLivingWorldMode = vi.fn(async (mode: LivingWorldMode) => {
    activeLwMode = mode;
    camp.livingWorldMode = mode;
    lwRevSeq += 1;
  });
  const evolveLivingWorld = vi.fn(async () => {
    activeUnread += 1;
    lwRevSeq += 1;
    return { ok: true, addedOps: 2 };
  });
  const toggleWatchPulse = vi.fn(async (_id: string) => {
    lwRevSeq += 1;
  });
  const markPulseRead = vi.fn(async (id: string | 'all') => {
    activeUnread = id === 'all' ? 0 : Math.max(0, activeUnread - 1);
    lwRevSeq += 1;
  });
  const dismissPulse = vi.fn(async (_id: string) => {
    activeUnread = Math.max(0, activeUnread - 1);
    lwRevSeq += 1;
  });
  const livingWorldView = vi.fn((spoilers = false): EngineLivingWorldView => ({
    mode: activeLwMode,
    revision: `lw:${activeLwMode}:${activeNsfw ? 1 : 0}:${activeUnread}:${lwRevSeq}`,
    lastTick: now,
    unreadCount: activeNsfw || activeLwMode === 'off' ? 0 : activeUnread,
    pulses: [],
    archivedPulses: [],
    agendas: [],
    nsfwMode: activeNsfw,
    busy: false,
    nowTick: now,
    originDate,
    ...(spoilers ? {} : {}),
  }));

  const topicBlocks = opts?.topicBlocks ?? [];
  const integrationView = vi.fn(() => ({
    profile: null,
    personaChanged: false,
    profileOld: false,
    decisions: [],
    topicBlocks,
    contacts: [],
    unanswered: [],
    preferred: [],
    avoided: [],
    pending: [],
    rules: [],
  }));

  const engine: any = {
    settings,
    status: { phase: 'idle', message: '' },
    copilot: { phase: 'idle' },
    notices: [],
    noticeSeq: 0,
    current: {
      index: { playerId: 'p1', entityName: (id: string) => id, entityKind: () => 'person' },
      replay: { issue: null, fingerprint: 'fp-m18', applied: [], state: { clock: { lo: now, hi: now } } },
    },
    campaign: () => camp,
    storyNow: () => now,
    isBusy: () => false,
    stuck: () => null,
    corrections: () => [],
    packInfo: () => ({ title: '雾港测试包', packId: 'demo' }),
    packMissing: () => false,
    packOutdated: () => false,
    originalProgress: () => null,
    pendingLeap: () => null,
    pacing: () => activePacing,
    setPacing,
    nextDock: vi.fn(() => dock),
    leapPlan: vi.fn((tick: number) => ({ chapters: [{ to: tick, after: null }] })),
    integrationView,
    worldView: () => ({ unchecked: [], overrides: [], additions: [], manual: [] }),
    inspector: () => ({
      time: '2026-12-03 10:00',
      title: '雾港测试包',
      packHash: 'abcdef123456',
      revision: camp.revision,
      branchId: 'br-12345678',
      occurrences: [],
      facts: [],
      deviations: [],
      notices: [],
      recovery: { status: 'ok' },
      integration: integrationView(),
    }),
    nsfwMode: () => activeNsfw,
    livingWorldMode: () => activeLwMode,
    setLivingWorldMode,
    livingWorldRevision: () => `lw:${activeLwMode}:${activeNsfw ? 1 : 0}:${activeUnread}:${lwRevSeq}`,
    livingWorldUnreadCount: () => (!camp.enabled || activeNsfw || activeLwMode === 'off' ? 0 : activeUnread),
    livingWorldView,
    toggleWatchPulse,
    markPulseRead,
    dismissPulse,
    evolveLivingWorld,
    graphSource: () => null,
    fighting: () => 0,
    hostilityView: () => null,
    namesView: () => ({ now: [], past: [] }),
    combatView: () => null,
    lastReport: '',
  };

  const host: any = {
    chatId: () => 'chat-m18',
    isGroup: () => false,
    getCampaign: () => camp,
    setCampaign: vi.fn(),
    save: vi.fn(async () => {}),
    readTranscript: () => [],
  };

  return {
    now,
    engine,
    host,
    camp,
    settings,
    setLivingWorldMode,
    evolveLivingWorld,
    toggleWatchPulse,
    markPulseRead,
    dismissPulse,
    livingWorldView,
    setState: (patch: { unread?: number; nsfwMode?: boolean; mode?: LivingWorldMode; enabled?: boolean }) => {
      if (patch.unread !== undefined) activeUnread = patch.unread;
      if (patch.nsfwMode !== undefined) { activeNsfw = patch.nsfwMode; camp.nsfwMode = patch.nsfwMode; }
      if (patch.mode !== undefined) { activeLwMode = patch.mode; camp.livingWorldMode = patch.mode; }
      if (patch.enabled !== undefined) camp.enabled = patch.enabled;
      lwRevSeq += 1;
    },
  };
}

function captureMountedGraphPanel() {
  let panel: GraphPanel | null = null;
  const orig = GraphPanel.prototype.configureView;
  vi.spyOn(GraphPanel.prototype, 'configureView').mockImplementation(function (this: GraphPanel, ...args) {
    panel = this;
    return orig.apply(this, args);
  });
  return () => panel;
}

// ===========================================================================
// 1. openLeapDialog Custom Title, z-index Handoff & GraphPanel Living World Wiring
// ===========================================================================
describe('M18 Host UI: openLeapDialog custom title & GraphPanel Living World controller', () => {
  it('supports custom prefill title without breaking .canon-leap-* / .canon-dock-* or auto-sending', () => {
    const { body, sendTextarea, confirmSpy, promptSpy, alertSpy } = installMiniDom();
    makeMockStContext();
    const { now, engine, host, settings } = createHarness();
    mountUi(engine, host, () => settings, () => null);

    // 1) Pulse jump with custom title
    openLeapDialog({
      final: now + 180, // 2026-12-03 13:00
      description: '前往港口钟楼围观「潮汐拍卖」',
      title: '时间跳跃 · 跳到预告时刻',
    });

    const modalEl = body.querySelector('.canon-modal')!;
    expect(modalEl).toBeTruthy();
    expect(modalEl.querySelector('h3')!.textContent).toBe('时间跳跃 · 跳到预告时刻');
    expect(modalEl.querySelector('.canon-dock-card')).toBeTruthy();
    expect(modalEl.querySelector('.canon-leap-to')!.value).toBe('2026-12-03 13:00');
    expect(modalEl.querySelector('.canon-leap-desc')!.value).toBe('前往港口钟楼围观「潮汐拍卖」');
    const okBtn = modalEl.querySelector('.canon-leap-ok')!;
    expect(okBtn.disabled).toBe(false);
    // Never auto-sends before user clicks insert
    expect(sendTextarea.value).toBe('');

    okBtn.click();
    expect(sendTextarea.value).toBe('{{time_leap:2026-12-03 13:00}}\n前往港口钟楼围观「潮汐拍卖」');
    expect(body.querySelector('.canon-modal')).toBeNull();

    // 2) Legacy prefill without title keeps leapNextTitle ("时间跳跃：下一章")
    openLeapDialog({ final: now + 240, description: '继续下一章' });
    expect(body.querySelector('.canon-modal h3')!.textContent).toBe('时间跳跃：下一章');
    body.querySelector('.canon-modal [data-close]')!.click();

    // 3) No prefill keeps leapTitle ("时间跳跃")
    openLeapDialog();
    expect(body.querySelector('.canon-modal h3')!.textContent).toBe('时间跳跃');
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('closes GraphPanel (z-index 10000) BEFORE opening openLeapDialog (z-index 9999) and wires all Living World callbacks + memoization', async () => {
    const { body } = installMiniDom();
    makeMockStContext();
    const getPanel = captureMountedGraphPanel();
    const openAtSpy = vi.spyOn(GraphPanel.prototype, 'openAt').mockImplementation(function (this: any) {
      this.el.style.display = '';
    });
    const refreshSpy = vi.spyOn(GraphPanel.prototype, 'refreshIfChanged');
    const {
      now, engine, host, settings,
      setLivingWorldMode, evolveLivingWorld, toggleWatchPulse, markPulseRead, dismissPulse, livingWorldView, setState,
    } = createHarness();

    mountUi(engine, host, () => settings, () => null);
    const panel = getPanel()!;
    expect(panel).toBeTruthy();
    expect(panel.livingWorld).toBeTruthy();

    // openGraph(opts) routes to openAt(opts); openGraph() routes to toggle(true)
    const toggleSpy = vi.spyOn(panel, 'toggle');
    openGraph({ mode: 'current', panel: 'pulses' });
    expect(openAtSpy).toHaveBeenCalledWith({ mode: 'current', panel: 'pulses' });
    expect(panel.isOpen()).toBe(true);

    // Record exact call order: toggle(false) MUST happen BEFORE modal appears in body
    const events: string[] = [];
    toggleSpy.mockImplementationOnce((open?: boolean) => {
      events.push(`toggle:${open}`);
      (panel as any).el.style.display = open ? '' : 'none';
      expect(body.querySelector('.canon-modal')).toBeNull();
    });

    panel.livingWorld!.onJumpToTick!(now + 120, '前往集市围观', '时间跳跃 · 跳到预告时刻');
    events.push(body.querySelector('.canon-modal') ? 'modal-open' : 'modal-missing');

    expect(events).toEqual(['toggle:false', 'modal-open']);
    expect(panel.isOpen()).toBe(false);
    expect(body.querySelector('.canon-modal h3')!.textContent).toBe('时间跳跃 · 跳到预告时刻');
    expect(body.querySelector('.canon-leap-to')!.value).toBe('2026-12-03 12:00');
    expect(body.querySelector('.canon-leap-desc')!.value).toBe('前往集市围观');
    body.querySelector('.canon-modal [data-close]')!.click();

    // Verify all controller hooks delegate properly
    expect(panel.livingWorld!.read(false)?.unreadCount).toBe(2);
    expect(livingWorldView).toHaveBeenCalledWith(false);
    expect(panel.livingWorld!.modelHint?.()).toContain('DeepSeek-V3');
    expect(panel.livingWorld!.modelHint?.()).toContain('1 次调用');

    await panel.livingWorld!.setMode('manual');
    expect(setLivingWorldMode).toHaveBeenCalledWith('manual');

    const evoRes = await panel.livingWorld!.evolveNow();
    expect(evolveLivingWorld).toHaveBeenCalledTimes(1);
    expect(evoRes).toEqual({ ok: true, addedOps: 2 });

    await panel.livingWorld!.toggleWatch('pulse-1');
    expect(toggleWatchPulse).toHaveBeenCalledWith('pulse-1');

    await panel.livingWorld!.markRead('pulse-1');
    expect(markPulseRead).toHaveBeenCalledWith('pulse-1');

    await panel.livingWorld!.dismiss!('pulse-2');
    expect(dismissPulse).toHaveBeenCalledWith('pulse-2');

    // Memoization key in refreshIfChanged MUST include engine.livingWorldRevision()
    refreshSpy.mockClear();
    refreshUi();
    const sig1 = refreshSpy.mock.calls[0]?.[0];
    setState({ unread: 5 });
    refreshUi();
    const sig2 = refreshSpy.mock.calls[1]?.[0];
    expect(sig1).toContain(engine.livingWorldRevision().replace(':5:', ':').slice(0, 8));
    expect(sig2).toContain(engine.livingWorldRevision());
    expect(sig2).not.toBe(sig1);
  });

  it('syncs Hub & Overview unread badges when dismissing a pulse via mounted GraphPanel with ZERO native dialogs', async () => {
    const { body, flushRaf, confirmSpy, promptSpy, alertSpy } = installMiniDom();
    makeMockStContext();
    const getPanel = captureMountedGraphPanel();
    const { engine, host, settings, dismissPulse } = createHarness({ livingWorldMode: 'auto', unread: 2 });

    mountUi(engine, host, () => settings, () => null);
    const panel = getPanel()!;

    // Open Hub so live refresh during dismiss is verified
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const hub = body.querySelector('#ce-hub')!;
    expect(hub.querySelector('.ch-pulse-hint')!.textContent).toContain('风闻 · 2 条新动态');

    // Also mount Overview HUD observing the same engine
    const hud = mountOverview(engine, vi.fn(), undefined, undefined, undefined, { graph: vi.fn() });
    const monitor: any = { latest: null, needsAttention: false, liveLabel: () => '', stages: () => '', observe: () => () => {}, show: vi.fn() };
    hud.update(monitor);
    hud.open();
    flushRaf();
    expect(body.querySelector('#ce-overview .co-pulse-text')!.textContent).toBe('2 条新风闻');

    // Dismiss 1st pulse -> unread 2 -> 1
    await panel.livingWorld!.dismiss!('pulse-a');
    expect(dismissPulse).toHaveBeenCalledWith('pulse-a');
    expect(hub.querySelector('.ch-pulse-hint')!.textContent).toContain('风闻 · 1 条新动态');
    hud.update(monitor);
    flushRaf();
    expect(body.querySelector('#ce-overview .co-pulse-text')!.textContent).toBe('1 条新风闻');

    // Dismiss 2nd pulse -> unread 1 -> 0 (Hub switches to quiet, Overview pill hides)
    await panel.livingWorld!.dismiss!('pulse-b');
    expect(dismissPulse).toHaveBeenCalledWith('pulse-b');
    expect(hub.querySelector('.ch-pulse-hint')!.classList.contains('is-quiet')).toBe(true);
    hud.update(monitor);
    flushRaf();
    expect(body.querySelector('#ce-overview [data-pulses-pill]')!.hidden).toBe(true);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    hud.destroy();
  });
});

// ===========================================================================
// 2. #ce-hub .ch-pulse-hint & #canon-engine-status Button Count Invariant
// ===========================================================================
describe('M18 Host UI: #ce-hub .ch-pulse-hint & status bar invariant', () => {
  it('places .ch-pulse-hint strictly between .ch-pacing and .ch-topic-hint, deep-links to pulses, and adds ZERO status-bar buttons', () => {
    const { body } = installMiniDom();
    makeMockStContext();
    const openAtSpy = vi.spyOn(GraphPanel.prototype, 'openAt').mockImplementation(() => {});
    const { engine, host, settings, setState } = createHarness({
      livingWorldMode: 'auto',
      unread: 3,
      topicBlocks: [{ topicKey: 't1', topicLabel: '港口委托' }],
    });
    mountUi(engine, host, () => settings, () => null);

    // Status bar invariant: ZERO new buttons in #canon-engine-status
    expect(body.querySelectorAll('#canon-engine-status button:not(.canon-quick-pill)').length).toBe(1);

    // Open Hub -> active unread state
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const hub = body.querySelector('#ce-hub')!;
    expect(hub.open).toBe(true);

    // .ch-pulse-hint MUST be between .ch-pacing and .ch-topic-hint (NOT inside .ch-main!)
    const pacingIdx = hub.children.findIndex((c) => c.classList.contains('ch-pacing'));
    const pulseIdx = hub.children.findIndex((c) => c.classList.contains('ch-pulse-hint'));
    const topicIdx = hub.children.findIndex((c) => c.classList.contains('ch-topic-hint'));
    expect(pacingIdx).toBeGreaterThanOrEqual(0);
    expect(pulseIdx).toBe(pacingIdx + 1);
    expect(topicIdx).toBe(pulseIdx + 1);

    // .ch-main button:first-child remains Worldline hero
    const firstMainBtn = hub.querySelector('.ch-main')!.children[0];
    expect(firstMainBtn.dataset.act).toBe('graph');

    const hint = hub.querySelector('.ch-pulse-hint')!;
    expect(hint.classList.contains('is-quiet')).toBe(false);
    expect(hint.dataset.act).toBe('pulses');
    expect(hint.textContent).toContain('风闻 · 3 条新动态');
    expect(hint.textContent).toContain('自动');
    expect(hint.textContent).toContain('查看 ›');

    // Clicking .ch-pulse-hint closes hub and deep-links to Worldline -> pulses
    hint.click();
    expect(hub.open).toBe(false);
    expect(openAtSpy).toHaveBeenCalledWith({ mode: 'current', panel: 'pulses' });

    // Quiet state: unread === 0 (manual mode)
    setState({ unread: 0, mode: 'manual' });
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const quietHint = hub.querySelector('.ch-pulse-hint')!;
    expect(quietHint.classList.contains('is-quiet')).toBe(true);
    expect(quietHint.textContent).toContain('风闻动态 · 活世界：手动');
    hub.close();

    // Quiet state: NSFW silenced (even with unread > 0)
    setState({ unread: 4, mode: 'auto', nsfwMode: true });
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const nsfwHint = hub.querySelector('.ch-pulse-hint')!;
    expect(nsfwHint.classList.contains('is-quiet')).toBe(true);
    expect(nsfwHint.textContent).toContain('NSFW 静默中');
    hub.close();

    // Quiet state: mode === 'off'
    setState({ unread: 4, mode: 'off', nsfwMode: false });
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const offHint = hub.querySelector('.ch-pulse-hint')!;
    expect(offHint.classList.contains('is-quiet')).toBe(true);
    expect(offHint.textContent).toContain('活世界：关闭');
    hub.close();

    // Disabled campaign: hidden completely
    setState({ enabled: false });
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    expect(hub.querySelector('.ch-pulse-hint')).toBeNull();
  });
});

// ===========================================================================
// 3. #ce-overview Conditional Unread Pill (.co-pulse-wrap / .co-pulse-pill)
// ===========================================================================
describe('M18 Host UI: #ce-overview unread pulse pill', () => {
  function makeMonitor(): any {
    return {
      latest: null,
      needsAttention: false,
      liveLabel: () => '',
      stages: () => '',
      observe: () => () => {},
      show: vi.fn(),
    };
  }

  it('places .co-pulse-wrap strictly after .co-quick-bar, hides on 0 unread/NSFW/off, deep-links to pulses, and clears on update(undefined)', () => {
    const { body, flushRaf } = installMiniDom();
    const { engine, setState } = createHarness({ livingWorldMode: 'auto', unread: 3, nsfwMode: false });
    const onGraph = vi.fn();

    const hud = mountOverview(engine, vi.fn(), undefined, undefined, undefined, {
      graph: onGraph,
    });
    const monitor = makeMonitor();
    hud.update(monitor);
    hud.open();
    flushRaf();

    const root = body.querySelector('#ce-overview')!;
    const scroll = root.querySelector('.co-scroll')!;
    const clockIdx = scroll.children.findIndex((c) => c.classList.contains('co-clock'));
    const quickBarIdx = scroll.children.findIndex((c) => c.classList.contains('co-quick-bar'));
    const pulseWrapIdx = scroll.children.findIndex((c) => c.classList.contains('co-pulse-wrap'));

    // Preserves m17-host-ui.test.ts:855-858 invariant AND places pulse wrap right after quick-bar
    expect(clockIdx).toBeGreaterThanOrEqual(0);
    expect(quickBarIdx).toBe(clockIdx + 1);
    expect(pulseWrapIdx).toBe(quickBarIdx + 1);

    // Active unread -> visible pill + click deep-links to pulses
    const wrap = root.querySelector('[data-pulses-pill]')!;
    const pillBtn = root.querySelector('[data-act="open-pulses"]')!;
    const textEl = root.querySelector('.co-pulse-text')!;
    expect(wrap.hidden).toBe(false);
    expect(textEl.textContent).toBe('3 条新风闻');

    pillBtn.click();
    expect(onGraph).toHaveBeenCalledWith({ mode: 'current', panel: 'pulses' });

    // unread === 0 -> hidden (0px height)
    setState({ unread: 0 });
    hud.update(monitor);
    flushRaf();
    expect(wrap.hidden).toBe(true);
    expect(textEl.textContent).toBe('');

    // nsfwMode === true with unread > 0 -> hidden
    setState({ unread: 2, nsfwMode: true });
    hud.update(monitor);
    flushRaf();
    expect(wrap.hidden).toBe(true);
    expect(textEl.textContent).toBe('');

    // mode === 'off' with unread > 0 -> hidden
    setState({ unread: 2, nsfwMode: false, mode: 'off' });
    hud.update(monitor);
    flushRaf();
    expect(wrap.hidden).toBe(true);
    expect(textEl.textContent).toBe('');

    // Re-enable manual mode with unread -> visible again
    setState({ unread: 1, mode: 'manual' });
    hud.update(monitor);
    flushRaf();
    expect(wrap.hidden).toBe(false);
    expect(textEl.textContent).toBe('1 条新风闻');

    // Cleanup on update(undefined) hides & clears text (v2-composer.mjs:248-250)
    hud.update(undefined);
    expect(wrap.hidden).toBe(true);
    expect(textEl.textContent).toBe('');

    hud.destroy();
  });
});

// ===========================================================================
// 4. #canon-engine-settings Dual Living World Mode Selects
// ===========================================================================
describe('M18 Host UI: #canon-engine-settings default vs campaign Living World selects', () => {
  it('updates global default and active campaign Living World mode independently and refreshes open Hub', async () => {
    const { body } = installMiniDom();
    const { saveSettingsDebounced } = makeMockStContext();
    const { engine, host, settings, setLivingWorldMode } = createHarness({ livingWorldMode: 'auto', unread: 2 });
    mountUi(engine, host, () => settings, () => null);

    const campSel = body.querySelector('#canon-engine-settings [data-campaign-living-world]')!;
    const defSel = body.querySelector('#canon-engine-settings [data-set="livingWorldMode"]')!;
    expect(campSel).toBeTruthy();
    expect(defSel).toBeTruthy();
    expect(campSel.value).toBe('auto');
    expect(defSel.value).toBe('auto');
    expect(campSel.options.map((o) => o.value)).toEqual(['auto', 'manual', 'off']);
    expect(defSel.options.map((o) => o.value)).toEqual(['auto', 'manual', 'off']);

    // Verify placement right after pacing selects in secChat & secModel
    const campPacingField = body.querySelector('#canon-engine-settings [data-campaign-pacing]')!.parentElement!;
    const campLwField = campSel.parentElement!;
    const chatCard = campPacingField.parentElement!;
    expect(chatCard.children.indexOf(campLwField)).toBe(chatCard.children.indexOf(campPacingField) + 1);

    const defPacingField = body.querySelector('#canon-engine-settings [data-set="narrativePacing"]')!.parentElement!;
    const defLwField = defSel.parentElement!;
    const modelCard = defPacingField.parentElement!;
    expect(modelCard.children.indexOf(defLwField)).toBe(modelCard.children.indexOf(defPacingField) + 1);

    // 1) Change global default -> persists via saveSettingsDebounced, does NOT mutate active campaign
    defSel.value = 'manual';
    defSel.dispatchEvent('change');
    await Promise.resolve();
    expect(settings.livingWorldMode).toBe('manual');
    expect(saveSettingsDebounced).toHaveBeenCalled();
    expect(setLivingWorldMode).not.toHaveBeenCalled();

    // Open Hub before changing campaign mode to verify live sync
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const hub = body.querySelector('#ce-hub')!;
    expect(hub.querySelector('.ch-pulse-hint')!.textContent).toContain('自动');

    // 2) Change active campaign mode -> calls 0-cost setLivingWorldMode('off'), keeps global default 'manual', syncs Hub
    const campSelAfter = body.querySelector('#canon-engine-settings [data-campaign-living-world]')!;
    campSelAfter.value = 'off';
    campSelAfter.dispatchEvent('change');
    await Promise.resolve();
    await Promise.resolve();

    expect(setLivingWorldMode).toHaveBeenCalledWith('off');
    expect(settings.livingWorldMode).toBe('manual');
    expect(body.querySelector('#canon-engine-settings [data-campaign-living-world]')!.value).toBe('off');
    expect(hub.querySelector('.ch-pulse-hint')!.classList.contains('is-quiet')).toBe(true);
    expect(hub.querySelector('.ch-pulse-hint')!.textContent).toContain('关闭');
  });
});

// ===========================================================================
// 5. style.css M18 Contract (Tokens, Hover Override, 320px 7-Tab Cascade Order)
// ===========================================================================
describe('M18 Host UI: style.css selectors, token discipline & 320px 7-tab cascade', () => {
  it('defines all frozen M18 classes, overrides legacy hover, uses zero hardcoded hex, and places 320px 7-tab fix after L1995', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    const lines = css.split(/\r?\n/);

    const required = [
      '.canon-graph-panel .cg-pulses-btn',
      '.canon-graph-panel .cg-tab-dot',
      '.canon-graph-panel .cg-pulses-wrap :is(button,summary):hover',
      '.cg-pulses-wrap', '.cg-pulses-ctrl', '.cg-pulses-mode', '.cg-pulses-mode-btn', '.cg-pulses-mode-btn.is-on',
      '.cg-pulses-evolve', '.cg-pulses-evolve-hint', '.cg-pulses-readall', '.cg-pulses-banner',
      '.cg-pulses-filters', '.cg-pulses-filter', '.cg-pulses-filter.is-on',
      '.cg-pulses-list', '.cg-pulse-card', '.cg-pulse-card.is-unread', '.cg-pulse-card.is-followed', '.cg-pulse-card.is-silent',
      '.cg-pulse-head', '.cg-pulse-medium', '.cg-pulse-stage',
      '[data-stage="brewing"]', '[data-stage="foreshadowed"]', '[data-stage="escalating"]', '[data-stage="resolved"]', '[data-stage="archived"]',
      '.cg-pulse-time', '.cg-pulse-unread-dot', '.cg-pulse-access', '.cg-pulse-badge-silent', '.cg-pulse-badge-locked',
      '.cg-pulse-title', '.cg-pulse-body', '.cg-pulse-tags', '.cg-pulse-tag', '.cg-pulse-expiry',
      '.cg-pulse-secret', '.cg-pulse-secret-label',
      '.cg-spoiler-mask', '.cg-spoiler-mask.is-revealed', '.cg-spoiler-text', '.cg-spoiler-veil', '.cg-spoiler-rehide',
      '.cg-pulse-actions', '.cg-pulse-btn', '.cg-pulse-btn.is-on', '.cg-pulse-dismiss',
      '.cg-pulses-empty', '.cg-pulses-archived', '[data-banner="error"]',
      '.cg-agendas-sec', '.cg-agendas-head', '.cg-agendas-list', '.cg-agenda-card', '.cg-agenda-head',
      '.cg-agenda-name', '.cg-agenda-badge-catchup', '.cg-agenda-public',
      '.cg-agenda-grid', '.cg-agenda-row', '.cg-agenda-label', '.cg-agenda-private',
      '.ch-pulse-hint', '.ch-pulse-hint.is-quiet',
      '.co-pulse-wrap', '.co-pulse-pill', '.co-pulse-dot', '.co-pulse-text',
      '#ce-overview [hidden]',
    ];
    for (const token of required) {
      expect(css, `missing ${token} in style.css`).toContain(token);
    }

    // Critical 320px 7-tab rule MUST appear AFTER line 1995 (@media(max-width:480px))
    const m18StartLine = lines.findIndex((l) => l.includes('M18 Living World')) + 1;
    expect(m18StartLine).toBeGreaterThan(1995);

    const m18Section = lines.slice(m18StartLine - 1).join('\n');
    expect(m18Section).toMatch(/@media\s*\(\s*max-width\s*:\s*380px\s*\)/);
    expect(m18Section).toContain('.canon-graph-panel .cg-pages');
    expect(m18Section).toContain('font-size: 11.5px');
    expect(m18Section).toContain('padding-inline: 2px');
    expect(m18Section).toContain('flex: 1 1 auto');
    expect(m18Section).toMatch(/@container\s*\(\s*max-width\s*:\s*226px\s*\)[\s\S]*?\.co-pulse-pill/);

    // Strip CSS comments and verify ZERO hardcoded hex colors in the entire M18 block
    const m18NoComments = m18Section.replace(/\/\*[\s\S]*?\*\//g, '');
    const hexMatches = m18NoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexMatches, `hardcoded hex found in M18 CSS: ${hexMatches.join(', ')}`).toEqual([]);
  });
});
