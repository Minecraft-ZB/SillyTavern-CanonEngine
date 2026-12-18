import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type NarrativePacing, type NextDockResult } from '../../src/core';
import { mountOverview } from '../../src/hosts/sillytavern/overview';
import { mountUi, openLeapDialog, refreshUi } from '../../src/hosts/sillytavern/ui';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM harness (matching m16-chrome-ui.test.ts, with currentTarget support)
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
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('prompt', promptSpy);
  const flushRaf = () => { while (rafQueue.length) rafQueue.shift()!(); };
  return { doc, body, sendTextarea, flushRaf, confirmSpy, promptSpy };
}

function makeMockStContext() {
  const saveSettingsDebounced = vi.fn();
  const context = {
    chatId: 'chat-m17',
    chat: [],
    chatMetadata: {},
    characters: [],
    characterId: 0,
    extensionSettings: { canonEngine: {} },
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
  spoilers?: boolean;
  pacing?: NarrativePacing;
  topicBlocks?: any[];
  dock?: NextDockResult;
  chapters?: Array<{ to: number; after: string | null }>;
}) {
  const now = 2 * 1440 + 600; // 2026-12-03 10:00
  const originDate = { y: 2026, m: 12, d: 1 };
  let activePacing: NarrativePacing = opts?.pacing ?? 'episodic';
  const camp: any = {
    chatId: 'chat-m17',
    sessionId: 'sess-1',
    branchId: 'br-1',
    packHash: 'hash-1',
    packVersion: '1.0.0',
    enabled: true,
    revision: 1,
    pacing: activePacing,
    binding: { originDate, startTick: now, startLabel: '2026-12-03 10:00' },
    uiPreferences: { spoilers: !!opts?.spoilers, inspectorOpen: false },
    recoveryState: { status: 'ok' },
    manifest: [{ role: 'gm', messageId: 'm0', variantId: 'v0', contentHash: 'h0', index: 0 }],
    transcriptFingerprint: 'fp-1',
    integration: true,
    interpretations: [],
    ledgerRecords: [],
    assetJournal: [],
    worldSettings: { overrides: [], additions: [] },
  };
  const dock: NextDockResult = opts?.dock ?? {
    now,
    primary: {
      tick: now + 90, // +1h 30m -> 2026-12-03 11:30
      kind: 'world_beat',
      label: '下一处剧情活跃时段',
      reason: '推进至下一件有事发生的时段（具体内容保持悬念）',
      deltaMin: 90,
    },
    alternatives: [
      {
        tick: 2 * 1440 + 720, // 12:00 (+2h)
        kind: 'segment',
        label: '下一个自然时段（正午）',
        reason: '近期暂无临近日程，推进至下一自然时段继续',
        deltaMin: 120,
      },
      {
        tick: 3 * 1440 + 480, // next day 08:00 (+22h)
        kind: 'segment',
        label: '下一个自然时段（次日清晨）',
        reason: '近期暂无临近日程，推进至下一自然时段继续',
        deltaMin: 1320,
      },
    ],
    currentActiveHint: '当前时段仍有未回应接触，也可直接发消息继续',
  };
  const topicBlocks = opts?.topicBlocks ?? [];
  const settings: any = { ...DEFAULT_SETTINGS, uiLang: 'zh', taskProfileId: 'prof-1', inspectorOpen: false };
  const nextDock = vi.fn((sp?: boolean) => ({
    ...dock,
    primary: sp ? { ...dock.primary, label: '港口集会 [HARD]', reason: '原作事件「港口集会」（HARD）' } : dock.primary,
  }));
  const setPacing = vi.fn(async (mode: NarrativePacing) => {
    activePacing = mode;
    camp.pacing = mode;
    camp.revision += 1;
  });
  const integrationView = vi.fn((_sp: boolean) => ({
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
      replay: { issue: null, fingerprint: 'fp-1', applied: [], state: { clock: { lo: now, hi: now } } },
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
    narrativePacing: () => activePacing,
    setPacing,
    nextDock,
    leapPlan: vi.fn((tick: number) => ({ chapters: opts?.chapters ?? [{ to: tick, after: null }] })),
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
      integration: integrationView(false),
    }),
    nsfwMode: () => false,
    fighting: () => 0,
    hostilityView: () => null,
    namesView: () => ({ now: [], past: [] }),
    combatView: () => null,
    lastReport: '',
  };
  const host: any = {
    chatId: () => 'chat-m17',
    isGroup: () => false,
    getCampaign: () => camp,
    setCampaign: vi.fn(),
    save: vi.fn(async () => {}),
    readTranscript: () => [],
  };
  return { engine, host, camp, settings, nextDock, setPacing, integrationView };
}

// ===========================================================================
// 1. openLeapDialog() Auto-Docking + Manual Fallback Preservation
// ===========================================================================
describe('M17 Host UI: openLeapDialog() Auto-Docking', () => {
  it('renders blind-safe .canon-dock-card above .canon-leap-to and supports pick, chip select, and 1-click fill without native dialogs', () => {
    const { body, sendTextarea, confirmSpy, promptSpy } = installMiniDom();
    makeMockStContext();
    const { engine, host, settings, nextDock } = createHarness({ spoilers: false });
    mountUi(engine, host, () => settings, () => null);

    openLeapDialog();
    expect(nextDock).toHaveBeenCalledWith(false);

    const modalEl = body.querySelector('.canon-modal')!;
    expect(modalEl).toBeTruthy();
    const dockCard = modalEl.querySelector('.canon-dock-card')!;
    const manualTo = modalEl.querySelector('.canon-leap-to')!;
    expect(dockCard).toBeTruthy();
    expect(manualTo).toBeTruthy();
    // Dock card renders ABOVE manual date/time input
    const dockIdx = modalEl.children.indexOf(dockCard);
    const manualLabelIdx = modalEl.children.findIndex((c) => c.contains(manualTo));
    expect(dockIdx).toBeGreaterThanOrEqual(0);
    expect(manualLabelIdx).toBeGreaterThan(dockIdx);

    expect(dockCard.querySelector('.canon-dock-head')!.textContent).toContain('推进到下一件有事发生');
    expect(dockCard.querySelector('.canon-dock-head')!.textContent).toContain('下一处剧情活跃时段');
    expect(dockCard.querySelector('.canon-dock-head')!.textContent).toContain('2026-12-03 11:30');
    expect(dockCard.querySelector('.canon-dock-head')!.textContent).toContain('+1h 30m');
    expect(dockCard.querySelector('.canon-dock-meta')!.textContent).toContain('具体内容保持悬念');
    expect(dockCard.querySelector('.canon-dock-hint')!.textContent).toContain('未回应接触');

    // Click [选用此时刻] -> fills .canon-leap-to & enables .canon-leap-ok
    const pickBtn = dockCard.querySelector('[data-dock-pick]')!;
    pickBtn.click();
    expect(manualTo.value).toBe('2026-12-03 11:30');
    expect(modalEl.querySelector('.canon-leap-ok')!.disabled).toBe(false);
    expect(modalEl.querySelector('.canon-leap-check')!.textContent).toContain('2026-12-03 11:30');

    // Click alternative chip -> updates .canon-leap-to & marks selected
    const chips = dockCard.querySelectorAll('.canon-dock-chip');
    expect(chips.length).toBe(2);
    chips[1].click();
    expect(manualTo.value).toBe('2026-12-04 08:00');
    expect(chips[1].classList.contains('is-selected')).toBe(true);
    expect(chips[1].getAttribute('aria-pressed')).toBe('true');
    expect(chips[0].classList.contains('is-selected')).toBe(false);

    // Click [⏩ 一键填入回复框] -> replaces old directive, preserves draft, closes modal, ZERO confirm/prompt
    sendTextarea.value = '{{time_leap:2026-12-02 08:00}} 保留这段草稿';
    const desc = modalEl.querySelector('.canon-leap-desc')!;
    desc.value = '在码头整理行囊';
    const fillBtn = dockCard.querySelector('[data-dock-fill]')!;
    fillBtn.click();

    expect(sendTextarea.value).toBe('{{time_leap:2026-12-03 11:30}}\n在码头整理行囊\n保留这段草稿');
    expect(body.querySelector('.canon-modal')).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('respects spoilers=true and preserves manual input + multi-chapter split preview', () => {
    const { body } = installMiniDom();
    makeMockStContext();
    const { engine, host, settings, nextDock } = createHarness({
      spoilers: true,
      chapters: [
        { to: 10 * 1440 + 480, after: '第一章' },
        { to: 20 * 1440 + 480, after: null },
      ],
    });
    mountUi(engine, host, () => settings, () => null);

    openLeapDialog();
    expect(nextDock).toHaveBeenCalledWith(true);
    const modalEl = body.querySelector('.canon-modal')!;
    expect(modalEl.querySelector('.canon-dock-head')!.textContent).toContain('港口集会 [HARD]');

    // Picking primary triggers chapter split rendering (.canon-leap-chapters + .canon-leap-split)
    modalEl.querySelector('[data-dock-pick]')!.click();
    expect(modalEl.querySelector('.canon-leap-split')).toBeTruthy();
    expect(modalEl.querySelector('.canon-leap-chapters')!.textContent).toContain('第一章');

    // Manual input still works cleanly
    const manualTo = modalEl.querySelector('.canon-leap-to')!;
    manualTo.value = '2026-12-21 08:00';
    manualTo.dispatchEvent('input');
    expect(modalEl.querySelector('.canon-leap-ok')!.disabled).toBe(false);
  });
});

// ===========================================================================
// 2. #ce-hub Pacing Control + Topic-Block Hint + #canon-engine-status Invariant
// ===========================================================================
describe('M17 Host UI: #ce-hub pacing, topic-block hint & status bar invariant', () => {
  it('switches pacing in-place without closing #ce-hub and keeps #canon-engine-status button count intact', async () => {
    const { body } = installMiniDom();
    makeMockStContext();
    const { engine, host, settings, setPacing } = createHarness({ pacing: 'episodic', topicBlocks: [] });
    mountUi(engine, host, () => settings, () => null);

    // Status bar invariant: still 1 non-quick-pill button (launcher)
    const statusButtons = body.querySelectorAll('#canon-engine-status button:not(.canon-quick-pill)');
    expect(statusButtons.length).toBe(1);

    // Open Hub
    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const hub = body.querySelector('#ce-hub')!;
    expect(hub.open).toBe(true);
    expect(hub.querySelector('.ch-topic-hint')).toBeNull();

    const pacingBtns = hub.querySelectorAll('.ch-pacing-btn');
    expect(pacingBtns.map((b) => b.dataset.pacing)).toEqual(['slow', 'episodic', 'chapter']);
    expect(pacingBtns[1].classList.contains('is-on')).toBe(true);

    // Click 'chapter' pacing button
    pacingBtns[2].click();
    await Promise.resolve();
    await Promise.resolve();
    expect(setPacing).toHaveBeenCalledWith('chapter');
    expect(hub.open).toBe(true);
    expect(hub.querySelector('[data-pacing="chapter"]')!.classList.contains('is-on')).toBe(true);
    expect(hub.querySelector('[data-pacing="episodic"]')!.classList.contains('is-on')).toBe(false);
  });

  it('renders .ch-topic-hint when topicBlocks > 0 and opens Inspector on decisions tab', () => {
    const { body } = installMiniDom();
    makeMockStContext();
    const { engine, host, settings } = createHarness({
      topicBlocks: [
        {
          topicKey: 'storyline:harbor',
          topicLabel: '港口委托',
          scopeKind: 'storyline',
          scopeRef: 'harbor',
          stance: 'declined',
          bindingReason: 'strong_dismissal',
          rejectionCount: 1,
          recordId: 'r1',
          quote: '我绝对不去',
          time: '2026-12-03 10:00',
          untilLabel: null,
          linkedEntityNames: ['米拉'],
          linkedEventCount: 1,
        },
      ],
    });
    mountUi(engine, host, () => settings, () => null);

    body.querySelector('#canon-engine-status [data-act="hub"]')!.click();
    const hub = body.querySelector('#ce-hub')!;
    const hintBtn = hub.querySelector('.ch-topic-hint')!;
    expect(hintBtn).toBeTruthy();
    expect(hintBtn.textContent).toContain('已屏蔽 1 个话题');

    hintBtn.click();
    expect(hub.open).toBe(false);
    const insp = body.querySelector('#canon-inspector')!;
    expect(insp).toBeTruthy();
    const decisionsNav = insp.querySelector('[data-tab="decisions"]')!;
    expect(decisionsNav.classList.contains('ci-on')).toBe(true);
  });
});

// ===========================================================================
// 3. #canon-engine-settings Default & Per-Campaign Pacing
// ===========================================================================
describe('M17 Host UI: #canon-engine-settings pacing controls', () => {
  it('persists new-chat default pacing and updates bound campaign pacing independently', async () => {
    const { body } = installMiniDom();
    const { saveSettingsDebounced } = makeMockStContext();
    const { engine, host, settings, setPacing } = createHarness({ pacing: 'episodic' });
    mountUi(engine, host, () => settings, () => null);

    const defSel = body.querySelector('#canon-engine-settings [data-set="narrativePacing"]')!;
    const campSel = body.querySelector('#canon-engine-settings [data-campaign-pacing]')!;
    expect(defSel).toBeTruthy();
    expect(campSel).toBeTruthy();
    expect(defSel.value).toBe('episodic');
    expect(campSel.value).toBe('episodic');

    // Change default pacing for new chats -> persists settings, does NOT call setPacing
    defSel.value = 'slow';
    defSel.dispatchEvent('change');
    await Promise.resolve();
    expect(settings.narrativePacing).toBe('slow');
    expect(saveSettingsDebounced).toHaveBeenCalled();
    expect(setPacing).not.toHaveBeenCalled();

    // Change current campaign pacing -> calls setPacing('chapter'), leaves settings.narrativePacing='slow'
    const campSelAfter = body.querySelector('#canon-engine-settings [data-campaign-pacing]')!;
    campSelAfter.value = 'chapter';
    campSelAfter.dispatchEvent('change');
    await Promise.resolve();
    await Promise.resolve();
    expect(setPacing).toHaveBeenCalledWith('chapter');
    expect(settings.narrativePacing).toBe('slow');
    refreshUi();
    expect(body.querySelector('#canon-engine-settings [data-campaign-pacing]')!.value).toBe('chapter');
  });
});

// ===========================================================================
// 4. #ce-overview Quick-Bar (.co-quick-bar)
// ===========================================================================
describe('M17 Host UI: #ce-overview quick-bar', () => {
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

  it('renders .co-quick-bar below .co-clock, wires quick-dock -> nav.leap and pacing-select -> setPacing while keeping .co-clock intact', async () => {
    const { body, flushRaf } = installMiniDom();
    const { engine, setPacing } = createHarness({ pacing: 'episodic' });
    const onGraph = vi.fn();
    const onLeap = vi.fn();
    const onPacingChange = vi.fn();

    const hud = mountOverview(engine, vi.fn(), undefined, undefined, undefined, {
      graph: onGraph,
      leap: onLeap,
      onPacingChange,
    });
    hud.update(makeMonitor());
    hud.open();
    flushRaf();

    const root = body.querySelector('#ce-overview')!;
    const scroll = root.querySelector('.co-scroll')!;
    const clockIdx = scroll.children.findIndex((c) => c.classList.contains('co-clock'));
    const quickBarIdx = scroll.children.findIndex((c) => c.classList.contains('co-quick-bar'));
    expect(clockIdx).toBeGreaterThanOrEqual(0);
    expect(quickBarIdx).toBe(clockIdx + 1);

    // .co-clock still opens Worldline graph
    root.querySelector('[data-clock-jump]')!.click();
    expect(onGraph).toHaveBeenCalledTimes(1);

    // .co-dock-btn tooltip has blind-safe label + clock, and calls nav.leap
    const dockBtn = root.querySelector('.co-dock-btn')!;
    expect(dockBtn.getAttribute('data-act')).toBe('quick-dock');
    expect(dockBtn.title).toContain('下一处剧情活跃时段');
    expect(dockBtn.title).toContain('2026-12-03 11:30');
    dockBtn.click();
    expect(onLeap).toHaveBeenCalledTimes(1);

    // .co-pacing-sel syncs to engine.pacing() and calls setPacing + onPacingChange
    const pacingSel = root.querySelector('.co-pacing-sel')!;
    expect(pacingSel.getAttribute('data-act')).toBe('pacing-select');
    expect(pacingSel.value).toBe('episodic');
    pacingSel.value = 'slow';
    pacingSel.dispatchEvent('change');
    await Promise.resolve();
    await Promise.resolve();
    expect(setPacing).toHaveBeenCalledWith('slow');
    expect(onPacingChange).toHaveBeenCalledWith('slow');

    hud.destroy();
  });
});

// ===========================================================================
// 5. style.css M17 class & responsive contract
// ===========================================================================
describe('M17 Host UI: style.css selectors & responsive breakpoints', () => {
  it('defines all M17 host, inspector, and prompt-center classes plus narrow/mobile breakpoints', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    const required = [
      '.canon-dock-card', '.canon-dock-head', '.canon-dock-meta', '.canon-dock-hint',
      '.canon-dock-actions', '.canon-dock-chips', '.canon-dock-chip',
      '.co-quick-bar', '.co-dock-btn', '.co-pacing-sel',
      '.ch-pacing', '.ch-pacing-seg', '.ch-pacing-btn', '.ch-topic-hint',
      '.ci-item-binding', '.ci-tag-binding', '.ci-binding-meta', '.ci-binding-meta .ci-meta', '.ci-binding-meta .ci-chip', '.ci-binding-actions',
      '.ci-sec-head', '.ci-jump-note',
      '.cp-pacing', '.cp-pacing-head', '.cp-pacing-grid', '.cp-pacing-card',
      '.cp-pacing-card.is-on', '.cp-pacing-title', '.cp-pacing-desc',
      '@container (max-width:226px)', '@media (max-width:600px)', '@media (max-width:420px)',
    ];
    for (const token of required) {
      expect(css, `missing ${token} in style.css`).toContain(token);
    }
  });
});
