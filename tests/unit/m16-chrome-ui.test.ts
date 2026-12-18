import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountOverview, type OverviewAssetTarget } from '../../src/hosts/sillytavern/overview';
import { openAtlas } from '../../src/hosts/sillytavern/atlas-ui';
import type { CardBridge } from '../../src/core';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM + IndexedDB harness (matches m11-atlas-ui-stage2.test.ts)
// ---------------------------------------------------------------------------

class MiniClassList {
  private set = new Set<string>();
  add(...tokens: string[]) {
    for (const t of tokens) if (t) this.set.add(t);
  }
  remove(...tokens: string[]) {
    for (const t of tokens) this.set.delete(t);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string) {
    return this.set.has(token);
  }
  toString() {
    return [...this.set].join(' ');
  }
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
  min = '0';
  max = 1;
  checked = false;
  selected = false;
  disabled = false;
  hidden = false;
  inert = false;
  open = false;
  isConnected = true;
  scrollTop = 0;
  clientWidth = 1440;
  validity = { badInput: false };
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
  oncancel: ((ev: any) => void) | null = null;
  private _text = '';
  private _rawHtml = '';
  private _parts: Array<string | MiniEl> = [];

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className() {
    return this.classList.toString();
  }
  set className(v: string) {
    this.classList.setFromString(String(v ?? ''));
  }

  get options(): MiniEl[] {
    return this.children.filter((c) => c.tagName === 'OPTION');
  }
  get selectedOptions(): MiniEl[] {
    const opts = this.options;
    const hit = opts.find((o) => o.value === this.value) || opts.find((o) => o.selected) || opts[0];
    return hit ? [hit] : [];
  }
  get childElementCount(): number {
    return this.children.length;
  }
  get lastElementChild(): MiniEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  get valueAsNumber(): number {
    if (this.validity.badInput || this.value.trim() === '') return Number.NaN;
    return Number(this.value);
  }
  get textContent(): string {
    if (this._parts.length > 0) {
      return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
    }
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._parts = [];
    this._text = String(v ?? '');
    this._rawHtml = this._text;
  }
  get innerHTML(): string {
    return this._rawHtml;
  }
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
    else if (k === 'min') this.min = s;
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
    if (k === 'open') return this.open ? '' : null;
    if (k === 'hidden') return this.hidden ? '' : null;
    if (k.startsWith('data-')) {
      const dk = camelDataKey(k.slice(5));
      return dk in this.dataset ? this.dataset[dk] : null;
    }
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  getAttributeNames(): string[] {
    return [...this.attrs.keys()];
  }
  removeAttribute(name: string) {
    const k = name.toLowerCase();
    this.attrs.delete(k);
    if (k === 'disabled') this.disabled = false;
    if (k === 'hidden') this.hidden = false;
    if (k === 'open') this.open = false;
    if (k.startsWith('data-')) delete this.dataset[camelDataKey(k.slice(5))];
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 300, bottom: 200, width: 300, height: 200 };
  }
  hasPointerCapture() {
    return false;
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  append(...nodes: MiniEl[]) {
    for (const n of nodes) this.appendChild(n);
  }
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
  prepend(...nodes: MiniEl[]) {
    for (const n of [...nodes].reverse()) {
      n.parentElement = this;
      n.isConnected = this.isConnected;
      this.children.unshift(n);
      this._parts.unshift(n);
    }
  }
  replaceChildren(...nodes: MiniEl[]) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [];
    this._text = '';
    this._rawHtml = '';
    this.append(...nodes);
  }
  insertAdjacentElement(pos: string, child: MiniEl): MiniEl {
    if (pos === 'afterend' && this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      child.parentElement = this.parentElement;
      child.isConnected = this.parentElement.isConnected;
      this.parentElement.children.splice(idx + 1, 0, child);
      return child;
    }
    return this.appendChild(child);
  }
  insertAdjacentHTML(_pos: string, html: string) {
    parseHtmlInto(this, html);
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
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.onclose?.();
  }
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
    const ev = {
      type: evName,
      target,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    let cur: MiniEl | null = target;
    while (cur) {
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
    return selector
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => matchCompound(this, part));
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
    const parts = selector
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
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
  if (!rest) return false;
  const tagMatch = rest.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('[')) {
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/);
      if (!m) return false;
      const attrVal = el.getAttribute(m[1]);
      if (attrVal === null) return false;
      const want = m[2] ?? m[3] ?? m[4];
      if (want !== undefined && attrVal !== want) return false;
      rest = rest.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchCompound(el: MiniEl, sel: string): boolean {
  const segs = sel.trim().replace(/\s*>\s*/g, ' ').split(/\s+/).filter(Boolean);
  if (segs.length === 1) return matchSimple(el, segs[0]);
  return matchDescendant(el, segs.join(' '), null);
}

function matchDescendant(el: MiniEl, sel: string, root: MiniEl | null): boolean {
  const segs = sel.trim().replace(/\s*>\s*/g, ' ').split(/\s+/).filter((s) => s && s !== ':scope');
  if (!segs.length) return false;
  if (!matchSimple(el, segs[segs.length - 1])) return false;
  if (segs.length === 1) return true;
  let idx = segs.length - 2;
  let cur = el.parentElement;
  while (cur && cur !== root && idx >= 0) {
    if (matchSimple(cur, segs[idx])) idx--;
    cur = cur.parentElement;
  }
  return idx < 0;
}

function parseHtmlInto(root: MiniEl, html: string) {
  const stack: MiniEl[] = [root];
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(tokenRe)) {
    const parent = stack[stack.length - 1];
    if (m[5] !== undefined) {
      const txt = unescHtml(m[5]);
      if (txt) parent.appendText(txt);
      continue;
    }
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] || '';
    const selfClose = m[4] === '/' || VOID_TAGS.has(tag);
    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === tag.toUpperCase()) {
          if (stack[i].tagName === 'SELECT') {
            const selOpt = stack[i].options.find((o) => o.selected) || stack[i].options[0];
            if (selOpt) stack[i].value = selOpt.value;
          } else if (stack[i].tagName === 'TEXTAREA') {
            stack[i].value = stack[i].textContent;
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = new MiniEl(tag);
    const attrRe = /([a-zA-Z][a-zA-Z0-9_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    for (const am of rawAttrs.matchAll(attrRe)) {
      const name = am[1];
      const val = am[2] ?? am[3] ?? am[4] ?? '';
      el.setAttribute(name, unescHtml(val));
    }
    parent.appendChild(el);
    if (!selfClose) stack.push(el);
  }
}

const RealURL = globalThis.URL;

function installMiniDom() {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const docEl = new MiniEl('html');
  docEl.clientWidth = 1440;
  const doc: any = {
    head,
    body,
    documentElement: docEl,
    hidden: false,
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
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '0' }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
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
  class StubURL extends RealURL {
    static createObjectURL = () => 'blob:mock';
    static revokeObjectURL = () => {};
  }
  vi.stubGlobal('URL', StubURL);
  const flushRaf = () => {
    while (rafQueue.length) {
      const fn = rafQueue.shift()!;
      fn();
    }
  };
  return { doc, head, body, flushRaf };
}

function installMockIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req: any = {};
      const db = {
        createObjectStore: (name: string) => {
          if (!stores.has(name)) stores.set(name, new Map());
          return {};
        },
        transaction: (name: string) => {
          if (!stores.has(name)) stores.set(name, new Map());
          const map = stores.get(name)!;
          const tx: any = {};
          const finish = () => queueMicrotask(() => tx.oncomplete?.());
          return Object.assign(tx, {
            objectStore: () => ({
              get: (key: string) => {
                const op = { result: structuredClone(map.get(key)) };
                finish();
                return op;
              },
              put: (val: unknown, key: string) => {
                map.set(key, structuredClone(val));
                finish();
                return {};
              },
              delete: (key: string) => {
                map.delete(key);
                finish();
                return {};
              },
              getAllKeys: () => {
                const op: any = { result: [...map.keys()] };
                queueMicrotask(() => op.onsuccess?.());
                finish();
                return op;
              },
            }),
          });
        },
        close: () => {},
      };
      req.result = db;
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  });
  return stores;
}

async function waitUntil(cond: () => boolean, timeoutMs = 1500, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const origLocalStorage = (globalThis as any).localStorage;
const origFetch = globalThis.fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  (globalThis as any).localStorage = origLocalStorage;
  globalThis.fetch = origFetch;
});

// ===========================================================================
// 1. Floating Overview HUD: holds, external/internal debts, CardBridge & reset
// ===========================================================================
describe('M16 Chrome UI: Floating Overview HUD holds & debts', () => {
  const anchor = { role: 'gm' as const, messageId: 'm0', variantId: 'v0', contentHash: 'h0', index: 0 };

  function makeEngine(assetJournal: any[] = [], rev = 1) {
    const names: Record<string, string> = {
      p: '林默',
      alice: '爱丽丝',
      bob: '老鲍勃',
    };
    const camp: any = {
      revision: rev,
      binding: { originDate: { y: 2026, m: 5, d: 1 } },
      manifest: [anchor],
      transcriptFingerprint: 'fp-1',
      assetJournal,
    };
    const engine: any = {
      current: {
        index: {
          playerId: 'p',
          entityName: (id: string) => names[id] || id,
          entityKind: () => 'person',
        },
        replay: {
          issue: null,
          fingerprint: 'fp-1',
          applied: [],
          state: { clock: { lo: 600, hi: 600 } },
        },
      },
      campaign: () => camp,
      storyNow: () => 600,
      originalProgress: () => null,
    };
    return { engine, camp };
  }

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

  it('keeps [data-holds] and [data-debts] strictly hidden when empty (zero clutter)', () => {
    const { body, flushRaf } = installMiniDom();
    const { engine } = makeEngine([]);
    const jumped: Array<OverviewAssetTarget | undefined> = [];
    const hud = mountOverview(engine, (t) => jumped.push(t));
    hud.update(makeMonitor());
    hud.open();
    flushRaf();

    const root = body.querySelector('#ce-overview')!;
    expect(root.querySelector('[data-holds]')!.hidden).toBe(true);
    expect(root.querySelector('[data-debts]')!.hidden).toBe(true);
    expect(root.querySelector('.co-holds')!.innerHTML).toBe('');
    expect(root.querySelector('.co-debts')!.innerHTML).toBe('');
    hud.destroy();
  });

  it('renders open holds (capped at 3 + overflow note) and external/internal debts with 200-char terms & jump callbacks', () => {
    const { body, flushRaf } = installMiniDom();
    const longTerms = '每月一日偿还十金币，逾期按日息千分之五计算，以北岸仓库契约及个人信用作为共同担保条款，提前清偿免收违约金，任何延期须经双方书面确认并附公证印记，不可单方面变更还款币种与地点约定。'.slice(0, 198);
    expect(longTerms.length).toBeLessThanOrEqual(200);

    const { engine } = makeEngine([
      {
        id: 'b1',
        at: 1,
        anchor,
        ops: [
          { op: 'open', owner: 'p', name: '随身钱袋', currency: '金币', amount: '500' },
          { op: 'open', owner: 'alice', name: '商铺账房', currency: '金币', amount: '300' },
          { op: 'open', owner: 'bob', name: '酒馆钱匣', currency: '金币', amount: '200' },
          { op: 'register', owner: 'p', name: '青铜罗盘', count: 2, location: '随身' },
          { op: 'register', owner: 'alice', name: '密信', count: 1, location: '随身' },
        ],
      },
      {
        id: 'b2',
        at: 2,
        anchor,
        ops: [
          // 1. Outgoing money hold (player -> alice) -> 冻结 (also tests HTML escaping of & " ' < >)
          { op: 'hold_money', account: 'ab1-0', amount: '50', dest: 'ab1-1', reason: '定制护甲定金 & "加急" < 5天' },
          // 2. Incoming money hold (alice -> player) -> 在途
          { op: 'hold_money', account: 'ab1-1', amount: '30', dest: 'ab1-0', reason: '退还押金' },
          // 3. Outgoing item hold (player -> external) -> 冻结
          { op: 'hold_item', item: 'ib1-3', count: 1, counterparty: '港口行商', reason: '寄售鉴定' },
          // 4. Incoming item hold (alice -> player) -> 在途 (4th hold -> triggers overflow note!)
          { op: 'hold_item', item: 'ib1-4', count: 1, target: 'p', reason: '加急托运' },
          // 5. NPC-only hold (alice -> bob) -> MUST be excluded!
          { op: 'hold_money', account: 'ab1-1', amount: '10', dest: 'ab1-2', reason: 'NPC内部往来' },
          // 6. External lender debt (player owes 王室银行) with 198-char terms
          { op: 'borrow', account: 'ab1-0', amount: '120', counterparty: '王室银行 & "总行"', terms: longTerms },
          // 7. External borrower debt (港口商会 owes player)
          { op: 'loan', account: 'ab1-0', amount: '80', counterparty: '港口商会', terms: '秋收后还清' },
          // 8. NPC-only debt (alice -> bob) -> MUST be excluded!
          { op: 'loan', account: 'ab1-1', dest: 'ab1-2', amount: '15' },
        ],
      },
    ]);

    const jumped: Array<OverviewAssetTarget | undefined> = [];
    const hud = mountOverview(engine, (t) => jumped.push(t));
    hud.update(makeMonitor());
    hud.open();
    flushRaf();

    const root = body.querySelector('#ce-overview')!;

    // Holds assertions
    const holdsSec = root.querySelector('[data-holds]')!;
    const holdsList = root.querySelector('.co-holds')!;
    expect(holdsSec.hidden).toBe(false);
    expect(root.querySelector('[data-holds-count]')!.textContent).toBe('4 项');
    const holdRows = root.querySelectorAll('.co-hold-row');
    expect(holdRows.length).toBe(3); // Capped at 3 visible
    expect(root.querySelector('.co-holds-more')!.textContent).toBe('其余 1 项，点标题处理');
    expect(holdsList.innerHTML).toContain('冻结');
    expect(holdsList.innerHTML).toContain('在途');
    expect(holdsList.innerHTML).toContain('50');
    expect(holdsList.innerHTML).toContain('青铜罗盘 × 1');
    expect(holdsList.innerHTML).toContain('林默 → 港口行商');
    expect(holdsList.innerHTML).toContain('定金 &amp; &quot;加急&quot; &lt; 5天');
    expect(holdsList.innerHTML).not.toContain('NPC内部往来');

    // Debts assertions (resolved via debtParties without crashing on external loans)
    const debtsSec = root.querySelector('[data-debts]')!;
    const debtsList = root.querySelector('.co-debts')!;
    expect(debtsSec.hidden).toBe(false);
    expect(root.querySelector('[data-debts-count]')!.textContent).toBe('2 笔');
    const debtRows = root.querySelectorAll('.co-debts details');
    expect(debtRows.length).toBe(2);
    expect(debtsList.innerHTML).toContain('欠');
    expect(debtsList.innerHTML).toContain('借出');
    expect(debtsList.innerHTML).toContain('外部');
    expect(debtsList.innerHTML).toContain('含条款');
    expect(debtsList.innerHTML).toContain('王室银行 &amp; &quot;总行&quot;');
    expect(debtsList.innerHTML).toContain(longTerms);
    expect(debtsList.innerHTML).toContain('港口商会');
    expect(debtsList.innerHTML).not.toContain('老鲍勃');

    // Deep-link jumps
    root.querySelector('[data-holds-jump]')!.click();
    root.querySelector('[data-debts-jump]')!.click();
    root.querySelector('[data-debt-open]')!.click();
    expect(jumped).toEqual([{ holds: true }, { tab: 3 }, { tab: 3 }]);

    // Reset via update(undefined)
    hud.update(undefined);
    expect(holdsSec.hidden).toBe(true);
    expect(debtsSec.hidden).toBe(true);
    expect(root.querySelector('.co-holds')!.innerHTML).toBe('');
    expect(root.querySelector('.co-debts')!.innerHTML).toBe('');
    expect(root.querySelector('[data-holds-count]')!.textContent).toBe('');
    expect(root.querySelector('[data-debts-count]')!.textContent).toBe('');

    hud.destroy();
  });

  it('masks money holds & debts under bridge.money and masks item holds under bridge.items', () => {
    const { body, flushRaf } = installMiniDom();
    const { engine } = makeEngine([
      {
        id: 'b1',
        at: 1,
        anchor,
        ops: [
          { op: 'open', owner: 'p', name: '钱包', currency: '金币', amount: '200' },
          { op: 'register', owner: 'p', name: '银钥匙', count: 1, location: '随身' },
          { op: 'hold_money', account: 'ab1-0', amount: '20', counterparty: '旅店', reason: '房费押金' },
          { op: 'hold_item', item: 'ib1-1', count: 1, counterparty: '锁匠', reason: '配钥匙' },
          { op: 'borrow', account: 'ab1-0', amount: '50', counterparty: '典当行', terms: '七日赎回' },
        ],
      },
    ]);

    let currentBridge: CardBridge | undefined = {
      stamp: 'money-lock',
      money: true,
      items: false,
      context: '',
      rows: [],
      floor: 0,
      swipe: 0,
    };

    const hud = mountOverview(engine, vi.fn(), () => currentBridge);
    hud.update(makeMonitor());
    hud.open();
    flushRaf();

    const root = body.querySelector('#ce-overview')!;
    // bridge.money=true, bridge.items=false -> debts hidden, holds show ONLY item hold
    expect(root.querySelector('[data-debts]')!.hidden).toBe(true);
    expect(root.querySelector('[data-holds]')!.hidden).toBe(false);
    expect(root.querySelector('[data-holds-count]')!.textContent).toBe('1 项');
    expect(root.querySelector('.co-holds')!.innerHTML).toContain('银钥匙 × 1');
    expect(root.querySelector('.co-holds')!.innerHTML).not.toContain('房费押金');

    // Switch to bridge.money=false, bridge.items=true -> debts visible, holds show ONLY money hold
    currentBridge = { stamp: 'items-lock', money: false, items: true, context: '', rows: [], floor: 0, swipe: 0 };
    hud.open();
    flushRaf();
    expect(root.querySelector('[data-debts]')!.hidden).toBe(false);
    expect(root.querySelector('[data-holds]')!.hidden).toBe(false);
    expect(root.querySelector('[data-holds-count]')!.textContent).toBe('1 项');
    expect(root.querySelector('.co-holds')!.innerHTML).toContain('房费押金');
    expect(root.querySelector('.co-holds')!.innerHTML).not.toContain('银钥匙');

    // Switch to BOTH locked -> BOTH sections hidden
    currentBridge = { stamp: 'both-lock', money: true, items: true, context: '', rows: [], floor: 0, swipe: 0 };
    hud.open();
    flushRaf();
    expect(root.querySelector('[data-debts]')!.hidden).toBe(true);
    expect(root.querySelector('[data-holds]')!.hidden).toBe(true);

    hud.destroy();
  });
});

// ===========================================================================
// 2. Atlas UI: opt-in #at-extract-initvar toggle, summary, stats, filter, badge & editor note
// ===========================================================================
describe('M16 Chrome UI: Atlas UI InitVar opt-in toggle & display', () => {
  function setupAtlasEnv(entries: Record<string, any>, avatar = 'm16-initvar-card.png') {
    const { body } = installMiniDom();
    installMockIndexedDb();
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        characters: [{ name: '银湾角色卡', avatar, data: { extensions: { world: '银湾世界书' } } }],
        characterId: 0,
        chatMetadata: {},
        mainApi: 'openai',
        getChatCompletionModel: () => 'demo-model',
        loadWorldInfo: vi.fn(async () => ({ entries })),
      }),
    });
    return { body };
  }

  it('defaults #at-extract-initvar OFF with skipped hint, and toggles ON cleanly with summary, stats, filter, badge & editor banner', async () => {
    const initVarContent = JSON.stringify({
      玩家: {
        背景: '生于北岸银湾的年轻海图绘制师，曾随商船航行三年，熟悉潮汐暗礁与旧港密道。',
        性格: '谨慎克制，习惯用随身炭笔记下每笔往来与陌生人的口音细节。',
        金币: 120,
      },
      世界观: {
        银湾港: '由三座潮汐石堤围合而成的自由港，夜里灯塔以蓝光指引归船，商船须在钟楼敲响前报关。',
      },
    });
    const entries = {
      0: {
        uid: 1,
        comment: '港口风物',
        content: '银湾港北岸矗立着建于百年前的青石灯塔，每逢雾夜都会响起三声低沉的雾号。',
        key: ['银湾港'],
      },
      1: {
        uid: 2,
        comment: '[InitVar] 开局变量',
        content: `<initvar>\n${initVarContent}\n</initvar>`,
        disable: true,
        key: ['initvar'],
      },
    };
    const { body } = setupAtlasEnv(entries);
    const host: any = {
      chatId: () => 'chat-m16',
      getCampaign: () => null,
      cardBridge: () => undefined,
      isGroup: () => false,
    };
    const engine: any = { campaign: () => null };

    await openAtlas(host, engine, vi.fn());
    const dlg = body.querySelector('#ce-atlas')!;
    expect(dlg).toBeTruthy();

    // Wait for initial rescan to complete (normal unit appears)
    await waitUntil(() => dlg.querySelectorAll('#at-list [data-unit]').length === 1, 2000, 'initial scan');

    // 1. Checkbox exists beneath #at-include-disabled and is default UNCHECKED
    const toggle = dlg.querySelector<MiniEl>('#at-extract-initvar')!;
    expect(toggle).toBeTruthy();
    expect(toggle.checked).toBe(false);
    const disabledIdx = dlg.innerHTML.indexOf('id="at-include-disabled"');
    const initVarIdx = dlg.innerHTML.indexOf('id="at-extract-initvar"');
    expect(disabledIdx).toBeGreaterThan(-1);
    expect(initVarIdx).toBeGreaterThan(disabledIdx);

    // 2. Default OFF: summary has no InitVar suffix; stats reports skipped InitVar hint; no badge/note
    const summaryEl = dlg.querySelector('#at-books-summary')!;
    const statsEl = dlg.querySelector('#at-stats')!;
    expect(summaryEl.textContent).not.toContain('含 InitVar 提炼');
    expect(statsEl.textContent).toContain('检测到 1 条 [InitVar] 条目（默认跳过；可展开书源勾选「InitVar 提炼」提取静态设定）');
    expect(statsEl.textContent).not.toContain('独立缓存键');
    expect(dlg.querySelector('#at-list')!.innerHTML).not.toContain('at-badge-initvar');
    expect(dlg.querySelector('.ws-edit')!.innerHTML).not.toContain('at-initvar-note');
    const normalHashOff = dlg.querySelector('#at-list [data-unit]')!.dataset.unit;

    // 3. Toggle ON -> triggers rescan with includeInitVar: true
    toggle.checked = true;
    toggle.dispatchEvent('change');
    await waitUntil(() => dlg.querySelectorAll('#at-list [data-unit]').length === 2, 2000, 'initvar rescan');

    // Summary appends suffix, stats shows extracted count & isolated cache key, skipped hint disappears
    expect(summaryEl.textContent).toContain(' · 含 InitVar 提炼');
    expect(statsEl.textContent).toContain('含 InitVar 提炼 1 段（独立缓存键）');
    expect(statsEl.textContent).not.toContain('默认跳过');

    // Normal unit hash is strictly invariant!
    const unitButtons = dlg.querySelectorAll<MiniEl>('#at-list [data-unit]');
    expect(unitButtons.some((b) => b.dataset.unit === normalHashOff)).toBe(true);
    const initVarBtn = unitButtons.find((b) => b.dataset.unit !== normalHashOff)!;
    const normalBtn = unitButtons.find((b) => b.dataset.unit === normalHashOff)!;

    // Inline pill badge rendered ONLY on InitVar unit
    expect(initVarBtn.querySelector('span.at-badge-initvar')?.textContent).toBe('InitVar 提炼');
    expect(normalBtn.querySelector('.at-badge-initvar')).toBeNull();
    expect(dlg.querySelector('#at-list')!.innerHTML).toContain('<span class="at-badge-initvar">InitVar 提炼</span>');

    // #at-filter contains <option value="initvar">InitVar 提炼</option> and filters accurately
    const filterEl = dlg.querySelector<MiniEl>('#at-filter')!;
    expect(filterEl.options.some((o) => o.value === 'initvar' && o.textContent === 'InitVar 提炼')).toBe(true);
    filterEl.value = 'initvar';
    filterEl.dispatchEvent('input');
    const filteredButtons = dlg.querySelectorAll<MiniEl>('#at-list [data-unit]');
    expect(filteredButtons.length).toBe(1);
    expect(filteredButtons[0].dataset.unit).toBe(initVarBtn.dataset.unit);

    // Selecting InitVar unit shows .ws-audit.at-initvar-note banner in editor
    filteredButtons[0].click();
    const editor = dlg.querySelector('.ws-edit')!;
    await waitUntil(() => !!editor.querySelector('.ws-audit.at-initvar-note'), 1000, 'initvar editor note');
    expect(editor.innerHTML).toContain('0 费用');
    expect(editor.innerHTML).toContain('独立哈希');

    // Clear filter and select normal unit -> no .at-initvar-note
    filterEl.value = '';
    filterEl.dispatchEvent('input');
    await new Promise((r) => setTimeout(r, 0));
    dlg.querySelectorAll<MiniEl>('#at-list [data-unit]').find((b) => b.dataset.unit === normalHashOff)!.click();
    await waitUntil(() => !editor.querySelector('.at-initvar-note'), 1000, 'normal unit editor');
    expect(editor.querySelector('.at-initvar-note')).toBeNull();

    // Toggle back OFF -> summary suffix removed, skipped hint restored
    toggle.checked = false;
    toggle.dispatchEvent('change');
    await waitUntil(() => dlg.querySelectorAll('#at-list [data-unit]').length === 1, 2000, 'toggle off rescan');
    expect(summaryEl.textContent).not.toContain('含 InitVar 提炼');
    expect(statsEl.textContent).toContain('检测到 1 条 [InitVar] 条目');
  });
});

// ===========================================================================
// 3. Static CSS & safety checks (tokens, breakpoints, no native dialogs)
// ===========================================================================
describe('M16 Chrome UI: CSS rules & safety contracts', () => {
  it('defines responsive HUD holds/debts and Atlas InitVar CSS rules in style.css', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    expect(css).toContain('#ce-overview .co-holds');
    expect(css).toContain('#ce-overview .co-debts');
    expect(css).toMatch(/@container\s*\(max-width:\s*226px\)[\s\S]*?\.co-hold-row/);
    expect(css).toContain('#ce-overview[data-mode=float] .co-debts summary{min-height:44px}');
    expect(css).toContain('#ce-atlas #at-list span.at-badge-initvar');
    expect(css).toContain('#ce-atlas .ws-audit.at-initvar-note');
  });

  it('never uses window.confirm or window.prompt in overview.ts or atlas-ui.ts', () => {
    for (const rel of ['src/hosts/sillytavern/overview.ts', 'src/hosts/sillytavern/atlas-ui.ts']) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(src).not.toMatch(/\b(?:window|globalThis)\.(?:confirm|prompt)\b/);
      expect(src).not.toMatch(/(?<![.\w])(?:confirm|prompt)\s*\(/);
    }
  });
});
