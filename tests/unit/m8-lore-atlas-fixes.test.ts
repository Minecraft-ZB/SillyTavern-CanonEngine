import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_LORE_MUTE_REASON, textHash, type OriginalEvent } from '../../src/core';
import { applyLoreScan } from '../../src/hosts/sillytavern/lorescan';
import {
  EMBEDDED_BOOK_NAME,
  buildLoreMutePreset,
  classifyLoreEntries,
  computeSourceBookTogglePlan,
  extractOriginalSources,
  extractPackSources,
  isMechanismEntry,
  isTrackerConflictEntry,
  openLoreManager,
  supportsLocalMute,
  type RawLoreItem,
} from '../../src/hosts/sillytavern/lore-manager';
import {
  FAST_MODE_MAX_CONCURRENCY,
  FAST_MODE_MAX_RPM,
  FAST_MODE_SAFE_CONCURRENCY,
  FAST_MODE_SAFE_RPM,
  computeFastModePlan,
  describeFastProtectionNotice,
  formatPackCounts,
  hasReviewIssues,
  isAtlasDowngradeError,
  openAtlas,
  planBulkAuto,
} from '../../src/hosts/sillytavern/atlas-ui';
import { background, jobPanel } from '../../src/hosts/sillytavern/atlas-background';
import { item, type Cache } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { collectCheckupItems, openCheckup } from '../../src/hosts/sillytavern/checkup-ui';
import { sha256 } from '../../src/core';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM harness for runtime verification of lore-manager, checkup-ui,
// atlas-ui, and index.ts chat-switch dialog cleanup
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

  get nextElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i >= 0 ? (this.parentElement.children[i + 1] ?? null) : null;
  }
  get nextSibling(): MiniEl | null {
    return this.nextElementSibling;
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
    else if (k === 'checked') this.checked = true;
    else if (k === 'selected') this.selected = true;
    else if (k.startsWith('data-')) this.dataset[camelDataKey(k.slice(5))] = s;
  }
  getAttribute(name: string): string | null {
    const k = name.toLowerCase();
    if (k === 'id') return this.id || null;
    if (k === 'class') return this.className || null;
    if (k.startsWith('data-')) {
      const dk = camelDataKey(k.slice(5));
      return dk in this.dataset ? this.dataset[dk] : null;
    }
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  removeAttribute(name: string) {
    const k = name.toLowerCase();
    this.attrs.delete(k);
    if (k === 'disabled') this.disabled = false;
    if (k === 'hidden') this.hidden = false;
    if (k.startsWith('data-')) delete this.dataset[camelDataKey(k.slice(5))];
  }

  cloneNode(): MiniEl {
    const c = new MiniEl(this.tagName);
    c.id = this.id;
    c.type = this.type;
    c.value = this.value;
    c.min = this.min;
    c.checked = this.checked;
    c.disabled = this.disabled;
    return c;
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 };
  }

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
  insertBefore(child: MiniEl, ref: MiniEl | null): MiniEl {
    child.parentElement = this;
    child.isConnected = this.isConnected;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    const pidx = ref ? this._parts.indexOf(ref) : -1;
    if (pidx >= 0) this._parts.splice(pidx, 0, child);
    else this._parts.push(child);
    return child;
  }
  insertAdjacentElement(pos: string, child: MiniEl): MiniEl {
    if (pos === 'afterend' && this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      child.parentElement = this.parentElement;
      child.isConnected = this.parentElement.isConnected;
      this.parentElement.children.splice(idx + 1, 0, child);
      const pidx = this.parentElement._parts.indexOf(this);
      if (pidx >= 0) this.parentElement._parts.splice(pidx + 1, 0, child);
      else this.parentElement._parts.push(child);
      return child;
    }
    return this.appendChild(child);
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
  const doc: any = {
    head,
    body,
    createElement: (tag: string) => new MiniEl(tag),
    getElementById: (id: string) => head.querySelector('#' + id) ?? body.querySelector('#' + id),
    querySelector: (sel: string) => body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [...body.querySelectorAll(sel), ...head.querySelectorAll(sel)],
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);
  class StubURL extends RealURL {
    static createObjectURL = () => 'blob:mock';
    static revokeObjectURL = () => {};
  }
  vi.stubGlobal('URL', StubURL);
  return { doc, head, body };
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
// Item 1: Source-book toggles must NEVER resurrect originally disabled entries
// ===========================================================================
describe('M8 Fix #1: source-book toggle never resurrects originally disabled entries', () => {
  it('computeSourceBookTogglePlan skips all sourceDisabled entries and yields enableCount === 0', () => {
    const raw: RawLoreItem[] = [
      { book: '主世界书', role: '角色主书', uid: 1, title: '活跃条目 A', content: 'A', keys: [], constant: false, sourceDisabled: false, editableSource: true },
      { book: '主世界书', role: '角色主书', uid: 2, title: '活跃条目 B', content: 'B', keys: [], constant: false, sourceDisabled: false, editableSource: true },
      { book: '主世界书', role: '角色主书', uid: 3, title: '原书停用 1', content: 'C', keys: [], constant: false, sourceDisabled: true, editableSource: true },
      { book: '主世界书', role: '角色主书', uid: 4, title: '原书停用 2', content: 'D', keys: [], constant: false, sourceDisabled: true, editableSource: true },
      { book: '主世界书', role: '角色主书', uid: 5, title: '原书停用 3', content: 'E', keys: [], constant: false, sourceDisabled: true, editableSource: true },
    ];
    const rows = classifyLoreEntries(raw);

    // Nothing checked -> zero affected books, zero re-enables
    const noneDraft = new Map(rows.map((r) => [r.key, false]));
    const emptyPlan = computeSourceBookTogglePlan(rows, noneDraft);
    expect(emptyPlan.affectedBooks).toEqual([]);
    expect(emptyPlan.disableCount).toBe(0);
    expect(emptyPlan.enableCount).toBe(0);

    // Only 1 active entry checked -> only that 1 entry disabled, enableCount === 0, 3 disabled entries untouched
    const oneDraft = new Map(rows.map((r) => [r.key, r.uid === 1]));
    const plan = computeSourceBookTogglePlan(rows, oneDraft);
    expect(plan.affectedBooks).toEqual(['主世界书']);
    expect(plan.disableCount).toBe(1);
    expect(plan.enableCount).toBe(0);
    expect([...plan.byBook.get('主世界书')!.entries()]).toEqual([['1', true]]);
  });

  it('runtime #ce-lore-manager write-source keeps originally disabled entries disable: true when muting 1 active entry', async () => {
    const { body } = installMiniDom();
    let savedBook: any = null;
    const bookData = {
      entries: {
        0: { uid: 10, comment: '活跃剧情一', content: '第一幕剧情正文。', key: ['第一幕'], disable: false },
        1: { uid: 11, comment: '活跃背景二', content: '港口背景说明。', key: ['港口'], disable: false },
        2: { uid: 12, comment: '原书已停用草稿', content: '停用的旧草稿。', key: [], disable: true },
        3: { uid: 13, comment: '原书已停用草稿2', content: '另一条停用草稿。', key: [], disable: true, enabled: false },
      },
    };
    const mockCtx: any = {
      characters: [{ name: '测试角色', avatar: 'hero.png', data: { extensions: { world: '主世界书' } } }],
      characterId: 0,
      chatMetadata: {},
      loadWorldInfo: vi.fn(async (name: string) => (name === '主世界书' ? structuredClone(bookData) : null)),
      saveWorldInfo: vi.fn(async (_name: string, data: any) => {
        savedBook = structuredClone(data);
      }),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const camp: any = {
      enabled: true,
      originalLine: [{ id: 'ev1', tick: 10, title: '第一幕', summary: '遇袭', timeNote: '顺位', source: '主世界书 · #10 · 第 1 段' }],
      worldSettings: { overrides: [] },
    };
    const host: any = { chatId: () => 'chat-1', getCampaign: () => camp, loreAppliesOverrides: true };
    const engine: any = { pack: () => ({ pack: { sources: [] } }), setLocalLoreDisables: vi.fn() };

    await openLoreManager(host, engine);
    const dlg = body.querySelector('#ce-lore-manager')!;

    // Before checking anything, backup-source should detect NO changes (must not flag disabled entries!)
    dlg.querySelector<MiniEl>('[data-lm="backup-source"]')!.click();
    expect(dlg.querySelector<MiniEl>('[data-lm="write-source"]')!.disabled).toBe(true);
    expect(dlg.querySelector('#ce-lm-danger-status')!.textContent).toContain('原书原本已停用的条目不会被开启');

    // Check only the 1 story_in_order active entry (#10)
    dlg.querySelector<MiniEl>('[data-preset="story_in_order"]')!.click();
    dlg.querySelector<MiniEl>('[data-lm="backup-source"]')!.click();
    const writeBtn = dlg.querySelector<MiniEl>('[data-lm="write-source"]')!;
    await waitUntil(() => !writeBtn.disabled, 1500, 'write-source unlocked');
    writeBtn.click();

    const confirmStats = dlg.querySelector('#ce-lm-confirm-stats')!.textContent;
    expect(confirmStats).toContain('共 1 条');
    expect(confirmStats).toContain('关 1 · 开 0');

    dlg.querySelector<MiniEl>('[data-lm="confirm-write"]')!.click();
    await waitUntil(() => savedBook !== null, 1500, 'saveWorldInfo invoked');

    // Active entry #10 disabled, active entry #11 unchanged, BOTH disabled entries #12 & #13 remain disabled!
    expect(savedBook.entries['0'].disable).toBe(true);
    expect(savedBook.entries['1'].disable).toBe(false);
    expect(savedBook.entries['2'].disable).toBe(true);
    expect(savedBook.entries['3'].disable).toBe(true);
    expect(savedBook.entries['3'].enabled).toBe(false);

    dlg.querySelector<MiniEl>('[data-lm="close"]')!.click();
  });
});

// ===========================================================================
// Item 2: Safe non_mechanism preset & tightened English/Chinese title matching
// ===========================================================================
describe('M8 Fix #2: safe non_mechanism preset & English/Chinese mechanism title boundaries', () => {
  it('converges non_mechanism to covered/conflicting entries only and never wipes unparsed normal settings', () => {
    const raw: RawLoreItem[] = [
      { book: '主书', role: '角色主书', uid: 1, title: '[InitVar] 变量初始化', content: 'stat_data.hp = 100', keys: [], constant: true, sourceDisabled: false, editableSource: true },
      { book: '主书', role: '角色主书', uid: 2, title: '北方城邦设定', content: '北方城邦以采矿和铁路运输闻名。', keys: ['北方城邦'], constant: false, sourceDisabled: false, editableSource: true },
      { book: '主书', role: '角色主书', uid: 3, title: 'Status Quo', content: 'The political status quo between the two kingdoms has lasted fifty years.', keys: ['kingdom'], constant: false, sourceDisabled: false, editableSource: true },
      { book: '主书', role: '角色主书', uid: 4, title: 'Natural Selection', content: 'Harsh winters enforce natural selection across the northern plateau.', keys: ['plateau'], constant: false, sourceDisabled: false, editableSource: true },
    ];

    // Unparsed card (no originalLine, no packSources, no tracker_conflict): non_mechanism must mute 0 entries!
    const unparsedRows = classifyLoreEntries(raw);
    expect(buildLoreMutePreset(unparsedRows, 'non_mechanism')).toEqual([]);

    // Parsed card: mutes ONLY story_in_order, tracker_conflict, in_pack; preserves normal setting & mechanism!
    const originalLine: OriginalEvent[] = [
      { id: 'ev1', tick: 10, title: '序幕', summary: '开局', timeNote: '顺位', source: '主书 · #10 · 第 1 段' },
    ];
    const parsedRows = classifyLoreEntries(
      [
        ...raw,
        { book: '主书', role: '角色主书', uid: 10, title: '第一幕：序幕', content: '主角抵达港口。', keys: [], constant: false, sourceDisabled: false, editableSource: true },
        { book: '主书', role: '角色主书', uid: 11, title: '思路与位置', content: '每次回复输出 <silu>节点</silu>', keys: [], constant: true, sourceDisabled: false, editableSource: true },
        { book: '主书', role: '角色主书', uid: 12, title: '已入库地点设定', content: '港务厅坐落于南码头。', keys: ['港务厅'], constant: false, sourceDisabled: false, editableSource: true },
      ],
      {
        originalSources: extractOriginalSources(originalLine),
        packSources: extractPackSources([{ title: '主书 · #12 · 第 1 段' }]),
      },
    );
    const patch = buildLoreMutePreset(parsedRows, 'non_mechanism');
    expect(patch.map((x) => x.uid)).toEqual([10, 11, 12]);
    // Normal setting entries (2, 3, 4) and mechanism entry (1) are all preserved
    expect(patch.some((x) => [1, 2, 3, 4].includes(Number(x.uid)))).toBe(false);
  });

  it('distinguishes English/Chinese lore titles from true mechanism titles', () => {
    // Must NOT be misclassified as mechanism
    const normalLore: [string, string][] = [
      ['Status Quo', 'The treaty preserves the status quo along the border.'],
      ['Natural Selection', 'Predators evolve quickly through natural selection.'],
      ['Social Status', 'Nobles enjoy higher social status than guild merchants.'],
      ['Royal Selection', 'Five candidates compete in the Royal Selection.'],
      ['Legal Status of Mages', 'Mages must register with the tower.'],
      ['Status', 'The duchy maintains neutral diplomatic status.'],
      ['Selection', 'The academy selection takes place every autumn.'],
      ['世界观与城邦地位', '北境七城邦各自保持独立自治地位。'],
    ];
    for (const [title, content] of normalLore) {
      expect(isMechanismEntry(title, content), `expected normal lore for "${title}"`).toBe(false);
    }

    // MUST be classified as mechanism
    const trueMechanism: [string, string][] = [
      ['[InitVar] Init', 'Initialize base values.'],
      ['MVU_Update', 'Update variables after each turn.'],
      ['Status Bar', 'Display HP, MP, location, and time.'],
      ['Player Status', 'Show current player HP and coins.'],
      ['Action Selection', 'Offer three action choices at the end.'],
      ['Selection Menu', 'Present choices A, B, C.'],
      ['Writing Style', 'Use vivid third-person prose.'],
      ['Output Format', 'Structure replies with narrative paragraphs.'],
      ['Status', 'At the end of every reply, append <status>HP: 100</status>.'],
      ['Selection', 'Always include 3 choices inside <selection>...</selection>.'],
      ['写作风格与状态栏', '保持克制细腻的叙事文风，末尾附状态栏。'],
      ['行动选项', '每回合提供 3 个行动建议。'],
    ];
    for (const [title, content] of trueMechanism) {
      expect(isMechanismEntry(title, content), `expected mechanism for "${title}"`).toBe(true);
    }

    // Competing trackers remain tracker_conflict, never mechanism
    expect(isTrackerConflictEntry('思路与位置', '输出 <silu>当前节点</silu>')).toBe(true);
    expect(isMechanismEntry('思路与位置', '输出 <silu>当前节点</silu>')).toBe(false);
    expect(isTrackerConflictEntry('plot_tracker', 'Track current plot node.')).toBe(true);
    expect(isMechanismEntry('plot_tracker', 'Track current plot node.')).toBe(false);
  });
});

// ===========================================================================
// Item 3: CRLF hash compatibility, legacy hash, embedded books & old ST guard
// ===========================================================================
describe('M8 Fix #3: CRLF lorescan, embedded character_book & old host loreAppliesOverrides === false', () => {
  it('applyLoreScan matches both LF-normalized hashes on CRLF/CR entries and legacy raw CRLF hashes, while flagging real edits stale', () => {
    const crlf = '第一幕：港口遇袭。\r\n守塔人点燃主灯。';
    const lf = '第一幕：港口遇袭。\n守塔人点燃主灯。';
    const crOnly = '第一幕：港口遇袭。\r守塔人点燃主灯。';

    // Case 1: Override stored LF-normalized originalHash (as lore-manager does), ST emits CRLF entry
    const entryCrlf = { world: '主线书', uid: 1, content: crlf, disable: false };
    const r1 = applyLoreScan(
      { characterLore: [entryCrlf] },
      {
        overrides: new Map([
          ['主线书|1', { id: 'o1', kind: 'lore', book: '主线书', uid: 1, title: '第一幕', action: 'disable', original: lf, originalHash: textHash(lf), content: '', reason: LOCAL_LORE_MUTE_REASON }],
        ]),
        additions: [],
      },
      {},
    );
    expect(r1).toEqual({ applied: 1, stale: [] });
    expect(entryCrlf.disable).toBe(true);

    // Case 2: CR-only entry against LF-normalized originalHash
    const entryCr = { world: '主线书', uid: 2, content: crOnly, disable: false };
    const r2 = applyLoreScan(
      { globalLore: [entryCr] },
      {
        overrides: new Map([
          ['主线书|2', { id: 'o2', kind: 'lore', book: '主线书', uid: 2, title: '第一幕CR', action: 'disable', original: lf, originalHash: textHash(lf), content: '', reason: LOCAL_LORE_MUTE_REASON }],
        ]),
        additions: [],
      },
      {},
    );
    expect(r2).toEqual({ applied: 1, stale: [] });
    expect(entryCr.disable).toBe(true);

    // Case 3: Legacy save with raw CRLF originalHash still matches CRLF entry (100% backward compatible)
    const entryLegacy = { world: '主线书', uid: 3, content: crlf, disable: false };
    const r3 = applyLoreScan(
      { chatLore: [entryLegacy] },
      {
        overrides: new Map([
          ['主线书|3', { id: 'o3', kind: 'lore', book: '主线书', uid: 3, title: '旧存档条目', action: 'disable', original: crlf, originalHash: textHash(crlf), content: '', reason: LOCAL_LORE_MUTE_REASON }],
        ]),
        additions: [],
      },
      {},
    );
    expect(r3).toEqual({ applied: 1, stale: [] });
    expect(entryLegacy.disable).toBe(true);

    // Case 4: Genuinely edited entry still detected as stale and NOT disabled
    const entryEdited = { world: '主线书', uid: 4, content: '用户已修改过的正文内容。\r\n新增段落。', disable: false };
    const r4 = applyLoreScan(
      { characterLore: [entryEdited] },
      {
        overrides: new Map([
          ['主线书|4', { id: 'o4', kind: 'lore', book: '主线书', uid: 4, title: '已编辑条目', action: 'disable', original: lf, originalHash: textHash(lf), content: '', reason: LOCAL_LORE_MUTE_REASON }],
        ]),
        additions: [],
      },
      {},
    );
    expect(r4).toEqual({ applied: 0, stale: ['已编辑条目'] });
    expect(entryEdited.disable).toBe(false);
  });

  it('marks embedded character_book entries as unsupported for silent mute and prevents false checks/saves in #ce-lore-manager', async () => {
    const { body } = installMiniDom();
    const embeddedItem: RawLoreItem = {
      book: EMBEDDED_BOOK_NAME,
      role: '内嵌',
      uid: 1,
      title: '思路与位置',
      content: '每次回复输出 <silu>节点</silu>',
      keys: [],
      constant: true,
      sourceDisabled: false,
      editableSource: false,
      embedded: true,
    };
    expect(supportsLocalMute(embeddedItem)).toBe(false);
    const classified = classifyLoreEntries([embeddedItem]);
    expect(classified[0].localMuteSupported).toBe(false);
    expect(buildLoreMutePreset(classified, 'tracker_conflict')).toEqual([]);
    expect(buildLoreMutePreset(classified, 'non_mechanism')).toEqual([]);

    const mockCtx: any = {
      characters: [
        {
          name: '纯内嵌卡',
          avatar: 'embedded-card.png',
          data: {
            character_book: {
              name: 'CardBook',
              entries: [
                { id: 1, comment: '思路与位置', content: '输出 <silu>节点</silu>', keys: [], constant: true, enabled: true },
              ],
            },
          },
        },
      ],
      characterId: 0,
      chatMetadata: {},
      loadWorldInfo: vi.fn(async () => null),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const setLocalLoreDisables = vi.fn(async () => ({ added: 0, removed: 0, total: 0 }));
    const camp: any = { enabled: true, worldSettings: { overrides: [] } };
    const host: any = { chatId: () => 'chat-emb', getCampaign: () => camp, loreAppliesOverrides: true };
    const engine: any = { pack: () => ({ pack: { sources: [] } }), setLocalLoreDisables };

    await openLoreManager(host, engine);
    const dlg = body.querySelector('#ce-lore-manager')!;
    expect(dlg.querySelector('#ce-lm-list')!.textContent).toContain('卡内嵌书暂不支持静默屏蔽');
    expect(dlg.querySelector('#ce-lm-summary')!.textContent).toContain('卡内嵌书');

    const cb = dlg.querySelector<MiniEl>('input[type="checkbox"][data-key]')!;
    expect(cb.disabled).toBe(true);
    // Even if someone forces a change event, it reverts and does not enable save
    cb.checked = true;
    cb.dispatchEvent('change');
    expect(cb.checked).toBe(false);
    expect(dlg.querySelector<MiniEl>('[data-lm="save"]')!.disabled).toBe(true);
    expect(setLocalLoreDisables).not.toHaveBeenCalled();

    dlg.querySelector<MiniEl>('[data-lm="close"]')!.click();
  });

  it('disables save button and shows explicit version warning when host.loreAppliesOverrides === false', async () => {
    const { body } = installMiniDom();
    const mockCtx: any = {
      characters: [{ name: '测试角色', avatar: 'old-st.png', data: { extensions: { world: '主世界书' } } }],
      characterId: 0,
      chatMetadata: {},
      loadWorldInfo: vi.fn(async () => ({
        entries: {
          0: { uid: 1, comment: '第一幕', content: '剧情正文', key: ['第一幕'], disable: false },
        },
      })),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const setLocalLoreDisables = vi.fn(async () => ({ added: 1, removed: 0, total: 1 }));
    const camp: any = {
      enabled: true,
      originalLine: [{ id: 'ev1', tick: 10, title: '第一幕', summary: '开局', timeNote: '顺位', source: '主世界书 · #1 · 第 1 段' }],
      worldSettings: { overrides: [] },
    };
    const host: any = { chatId: () => 'chat-old', getCampaign: () => camp, loreAppliesOverrides: false };
    const engine: any = { pack: () => ({ pack: { sources: [] } }), setLocalLoreDisables };

    await openLoreManager(host, engine);
    const dlg = body.querySelector('#ce-lore-manager')!;
    const expectedMsg = '当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆';

    expect(dlg.querySelector('.ce-lm-banner')!.textContent).toContain(expectedMsg);
    expect(dlg.querySelector('#ce-lm-status')!.textContent).toContain(expectedMsg);
    const saveBtn = dlg.querySelector<MiniEl>('[data-lm="save"]')!;
    expect(saveBtn.disabled).toBe(true);

    // Selecting a preset still keeps save disabled and refuses forced click
    dlg.querySelector<MiniEl>('[data-preset="story_in_order"]')!.click();
    expect(saveBtn.disabled).toBe(true);
    saveBtn.dispatchEvent('click');
    expect(setLocalLoreDisables).not.toHaveBeenCalled();

    dlg.querySelector<MiniEl>('[data-lm="close"]')!.click();
  });
});

// ===========================================================================
// Item 4: Fast mode copy, actual model highlight & safe concurrency when usd=0
// ===========================================================================
describe('M8 Fix #4 & Round 2 #3b: atlas fast mode truthful copy, budget-tiered bounded concurrency/RPM & truthful #at-speed warning', () => {
  it('removes misleading DeepSeek Flash copy and computes budget-tiered bounded concurrency & RPM (never 2500, never rpm=0)', () => {
    const atlasSrc = readFileSync(join(ROOT, 'src', 'hosts', 'sillytavern', 'atlas-ui.ts'), 'utf8');
    expect(atlasSrc).toContain('临时全速模式（使用当前所选模型）');
    expect(atlasSrc).not.toContain('DeepSeek Flash');

    const t0 = computeFastModePlan({ usdLimit: 0, extractModel: 'Claude Opus 4', reviewModel: 'GPT-4o' });
    expect(t0.cappedByNoUsdLimit).toBe(true);
    expect(t0.concurrency).toBe(FAST_MODE_SAFE_CONCURRENCY);
    expect(t0.rpm).toBe(FAST_MODE_SAFE_RPM);
    expect(t0.statusMessage).toContain('Claude Opus 4');
    expect(t0.statusMessage).toContain('GPT-4o');
    expect(t0.statusMessage).toContain('费用暂停线');

    const t1 = computeFastModePlan({ usdLimit: 1, extractModel: 'DeepSeek V3', reviewModel: 'DeepSeek V3' });
    expect(t1.cappedByNoUsdLimit).toBe(false);
    expect(t1.concurrency).toBe(16);
    expect(t1.rpm).toBe(180);
    expect(t1.statusMessage).toContain('$1');

    const t2 = computeFastModePlan({ usdLimit: 3.5, extractModel: 'DeepSeek V3', reviewModel: 'DeepSeek V3' });
    expect(t2.cappedByNoUsdLimit).toBe(false);
    expect(t2.concurrency).toBe(24);
    expect(t2.rpm).toBe(240);
    expect(t2.statusMessage).toContain('$3.5');

    const t3 = computeFastModePlan({ usdLimit: 10, extractModel: 'DeepSeek V3', reviewModel: 'DeepSeek V3' });
    expect(t3.cappedByNoUsdLimit).toBe(false);
    expect(t3.concurrency).toBe(FAST_MODE_MAX_CONCURRENCY);
    expect(t3.rpm).toBe(FAST_MODE_MAX_RPM);
    expect(t3.concurrency).toBeLessThanOrEqual(32);
    expect(t3.rpm).toBeGreaterThan(0);

    // Truthful protection notice based on actual live concurrency
    expect(describeFastProtectionNotice({ usdLimit: 0, parallel: 12, audit: 12, isOnceScope: true })).toContain('已按安全并发保护');
    const warnHigh = describeFastProtectionNotice({ usdLimit: 0, parallel: 32, audit: 12, isOnceScope: true });
    expect(warnHigh).toContain('32 路');
    expect(warnHigh).toContain('未处于安全并发保护');
    expect(warnHigh).not.toContain('已按安全并发保护');
    expect(describeFastProtectionNotice({ usdLimit: 2, parallel: 24, audit: 24, isOnceScope: true })).toBe('');
  });

  it('runtime #ce-atlas applies budget-tiered concurrency/RPM and warns truthfully when usd drops back to 0 at high concurrency', async () => {
    const { body } = installMiniDom();
    installMockIndexedDb();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const mockCtx: any = {
      currentUser: { handle: 'tester' },
      characters: [{ name: '测试角色', avatar: 'fast-test.png', data: { extensions: { world: '主书' } } }],
      characterId: 0,
      chatMetadata: {},
      mainApi: 'openai',
      getChatCompletionModel: () => 'claude-opus-4',
      ConnectionManagerRequestService: {
        getSupportedProfiles: () => [{ id: 'p-gpt', name: '高价终审', model: 'gpt-4o' }],
        getProfile: () => ({ id: 'p-gpt', name: '高价终审', model: 'gpt-4o' }),
      },
      loadWorldInfo: vi.fn(async () => ({
        entries: {
          0: { uid: 1, comment: '人物 · 守塔人', content: '阿久看守北岸灯塔多年。', key: ['阿久'] },
        },
      })),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const host: any = { chatId: () => 'chat-fast', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };

    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;
    const fastBtn = dlg.querySelector<MiniEl>('#at-fast')!;
    expect(fastBtn.textContent).toBe('临时全速模式（使用当前所选模型）');
    expect(fastBtn.textContent).not.toContain('DeepSeek Flash');

    // Select a separate review profile so extract=claude-opus-4 and review=gpt-4o
    const reviewSel = dlg.querySelector<MiniEl>('#at-review')!;
    reviewSel.value = 'profile:p-gpt';
    reviewSel.dispatchEvent('change');

    // Tier 0: usd = 0 -> 12 concurrency, 120 RPM
    expect(dlg.querySelector<MiniEl>('#at-usd')!.value).toBe('0');
    fastBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(dlg.querySelector<MiniEl>('#at-parallel')!.value).toBe('12');
    expect(dlg.querySelector<MiniEl>('#at-audit')!.value).toBe('12');
    expect(dlg.querySelector<MiniEl>('#at-workers')!.value).toBe('12');
    expect(dlg.querySelector<MiniEl>('#at-rpm')!.value).toBe('120');
    expect(dlg.querySelector('#at-speed')!.textContent).toContain('claude-opus-4');
    expect(dlg.querySelector('#at-speed')!.textContent).toContain('gpt-4o');
    expect(dlg.querySelector('#at-speed')!.textContent).toContain('已按安全并发保护');

    // Tier 1: usd = 1 -> 16 concurrency, 180 RPM (NEVER 2500, NEVER rpm=0!)
    dlg.querySelector<MiniEl>('#at-usd')!.value = '1';
    fastBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(dlg.querySelector<MiniEl>('#at-parallel')!.value).toBe('16');
    expect(dlg.querySelector<MiniEl>('#at-audit')!.value).toBe('16');
    expect(dlg.querySelector<MiniEl>('#at-rpm')!.value).toBe('180');

    // Tier 3: usd = 5 -> bounded ceiling 32 concurrency, 300 RPM
    dlg.querySelector<MiniEl>('#at-usd')!.value = '5';
    fastBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(dlg.querySelector<MiniEl>('#at-parallel')!.value).toBe('32');
    expect(dlg.querySelector<MiniEl>('#at-audit')!.value).toBe('32');
    expect(dlg.querySelector<MiniEl>('#at-workers')!.value).toBe('32');
    expect(dlg.querySelector<MiniEl>('#at-rpm')!.value).toBe('300');

    // Now lower usd back to 0 while concurrency is still 32 -> #at-speed MUST warn truthfully, NOT claim safe protection!
    const usdEl = dlg.querySelector<MiniEl>('#at-usd')!;
    usdEl.value = '0';
    usdEl.dispatchEvent('change');
    const speedText = dlg.querySelector('#at-speed')!.textContent;
    expect(speedText).toContain('32 路');
    expect(speedText).toContain('未处于安全并发保护');
    expect(speedText).not.toContain('已按安全并发保护');

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });
});

// ===========================================================================
// Item 5: bulkAuto strictly excludes any fragment with b.issues.length > 0
// ===========================================================================
describe('M8 Fix #5: bulkAuto never auto-approves or auto-omits fragments with b.issues', () => {
  const makeUnit = (hash: string, body: string, title = '测试段'): Unit => ({
    hash,
    body,
    keys: ['测试'],
    lane: '历史任务',
    refs: [{ book: '主书', uid: hash, title, part: 1 }],
  });

  it('planBulkAuto blocks both non-empty and empty fragments carrying b.issues while allowing clean/soft/clean-empty', () => {
    const uClean = makeUnit('u-clean', '阿久负责看守雾港北岸的灯塔。');
    const uSoft = makeUnit('u-soft', '1090年众人建城，确立了自治规约。');
    const uEmptyClean = makeUnit('u-empty-clean', '仅包含章节分隔线。');
    const uIssueNonEmpty = makeUnit('u-issue-nonempty', '主角在小说里读到帝国灭亡的虚构传说。');
    const uIssueEmpty = makeUnit('u-issue-empty', '第三幕：暴风夜里守塔人牺牲自己守住航道。');
    const uIssuePartial = makeUnit('u-issue-partial', '商船进港后由港务官登记并查验货物。');

    const cache: Cache = {
      'u-clean': {
        items: [item({ kind: 'person', name: '阿久', text: '看守北岸灯塔', quote: '阿久负责看守雾港北岸的灯塔。' })],
        skip: '', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
      'u-soft': {
        // history missing result is a soft non-blocking notice (auto-filled at pack time)
        items: [item({ kind: 'history', name: '建城', text: '1090年众人建城，确立了自治规约。', result: '', quote: '1090年众人建城，确立了自治规约。' })],
        skip: '', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
      'u-empty-clean': {
        items: [], skip: '纯排版分隔，无设定资料', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
      'u-issue-nonempty': {
        items: [item({ kind: 'history', name: '帝国灭亡', text: '帝国灭亡', result: '覆灭', quote: '帝国灭亡的虚构传说' })],
        skip: '', reviewed: true, approved: false, issues: ['把世界观内的虚构小说传说误当成真实历史事件，请改为虚构设定。'], model: 'm', reviewer: 'r',
      },
      'u-issue-empty': {
        items: [], skip: '无资料', reviewed: true, approved: false, issues: ['漏提第三幕守塔人牺牲的关键主线剧情，不能跳过。'], model: 'm', reviewer: 'r',
      },
      'u-issue-partial': {
        items: [
          item({ kind: 'place', name: '港口', text: '商船进港登记', quote: '商船进港后由港务官登记' }),
          item({ kind: 'person', name: '缺引文人物', text: '介绍', quote: '原文不存在的引文' }),
        ],
        skip: '', reviewed: true, approved: false, issues: ['遗漏查验货物环节的后果。'], model: 'm', reviewer: 'r',
      },
    };

    expect(hasReviewIssues(cache['u-clean'])).toBe(false);
    expect(hasReviewIssues(cache['u-issue-nonempty'])).toBe(true);
    expect(hasReviewIssues(cache['u-issue-empty'])).toBe(true);

    const plan = planBulkAuto(
      [uClean, uSoft, uEmptyClean, uIssueNonEmpty, uIssueEmpty, uIssuePartial],
      cache,
      { isFlagged: (u) => u.hash === 'u-soft' || hasReviewIssues(cache[u.hash]) },
    );

    expect(plan.clean.map((u) => u.hash)).toEqual(['u-clean']);
    expect(plan.soft.map((u) => u.hash)).toEqual(['u-soft']);
    expect(plan.emptySkip.map((u) => u.hash)).toEqual(['u-empty-clean']);
    expect(plan.reviewIssues.map((u) => u.hash)).toEqual(['u-issue-nonempty', 'u-issue-empty', 'u-issue-partial']);
    expect(plan.toApprove.map((u) => u.hash)).toEqual(['u-clean', 'u-soft']);
    expect(plan.touched.map((u) => u.hash)).toEqual(['u-clean', 'u-soft', 'u-empty-clean']);
    // Strictly none of the b.issues units may enter touched
    for (const badHash of ['u-issue-nonempty', 'u-issue-empty', 'u-issue-partial']) {
      expect(plan.touched.some((u) => u.hash === badHash)).toBe(false);
    }
  });

  it('runtime #ce-atlas bulkAuto reports skipped 待复核终审异议 and leaves b.issues blocks unapproved and un-omitted', async () => {
    const { body } = installMiniDom();
    installMockIndexedDb();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const entries = {
      0: { uid: 1, comment: '干净条目', content: '守塔人阿久负责看守雾港北岸灯塔。', key: ['阿久'] },
      1: { uid: 2, comment: '带异议非空条目', content: '主角在书里读到帝国灭亡的虚构故事。', key: ['帝国'] },
      2: { uid: 3, comment: '带异议空条目', content: '终章：决战中主塔坍塌，众人撤离港口。', key: ['终章'] },
      3: { uid: 4, comment: '无异议空条目', content: '作者感谢大家游玩本角色卡。', key: [] },
    };

    const mockCtx: any = {
      currentUser: { handle: 'tester' },
      characters: [{ name: '测试角色', avatar: 'bulk-test.png', data: { extensions: { world: '主书' } } }],
      characterId: 0,
      chatMetadata: {},
      mainApi: 'openai',
      getChatCompletionModel: () => 'demo-model',
      loadWorldInfo: vi.fn(async () => ({ entries })),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    // Pre-populate local cache via world-files? Use scanBooks hashes directly!
    const { scanBooks, booksForCard } = await import('../../src/hosts/sillytavern/atlas-source');
    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const byTitle = new Map(scanned.units.map((u) => [u.refs[0].title, u]));

    const seededCache: Cache = {
      [byTitle.get('干净条目')!.hash]: {
        items: [item({ kind: 'person', name: '阿久', text: '看守北岸灯塔', quote: '守塔人阿久负责看守雾港北岸灯塔。' })],
        skip: '', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
      [byTitle.get('带异议非空条目')!.hash]: {
        items: [item({ kind: 'history', name: '帝国灭亡', text: '帝国灭亡', result: '覆灭', quote: '帝国灭亡的虚构故事' })],
        skip: '', reviewed: true, approved: false, issues: ['将虚构故事误判为真实历史'], model: 'm', reviewer: 'r',
      },
      [byTitle.get('带异议空条目')!.hash]: {
        items: [], skip: '无资料', reviewed: true, approved: false, issues: ['漏提终章决战主线事件'], model: 'm', reviewer: 'r',
      },
      [byTitle.get('无异议空条目')!.hash]: {
        items: [], skip: '作者鸣谢，无设定内容', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
    };

    const { localRecord, account } = await import('../../src/hosts/sillytavern/world-files');
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    await localRecord(account(), cacheKey, 'write', seededCache);

    const host: any = { chatId: () => 'chat-bulk', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };

    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;
    const bulkAutoBtn = dlg.querySelector<MiniEl>('[data-do="bulkAuto"]')!;
    // Only 2 eligible (干净条目 + 无异议空条目), NOT the 2 with b.issues!
    expect(bulkAutoBtn.disabled).toBe(false);
    expect(bulkAutoBtn.textContent).toBe('一键通过已终审（2 段）');

    bulkAutoBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    const modalText = dlg.querySelector('.ws-layer .ws-message')!.textContent;
    expect(modalText).toContain('跳过 2 段「待复核终审异议」');

    // Confirm bulkAuto
    dlg.querySelector<MiniEl>('.ws-layer [data-do="yes"]')!.click();
    await waitUntil(
      () => dlg.querySelector('footer span')!.textContent.includes('跳过 2 段待复核终审异议'),
      1500,
      'bulkAuto completes with review-issue skip summary',
    );

    const after = (await localRecord<Cache>(account(), cacheKey, 'read'))!;
    expect(after[byTitle.get('干净条目')!.hash].approved).toBe(true);
    expect(after[byTitle.get('无异议空条目')!.hash].omitted).toBe(true);
    // Both b.issues blocks MUST remain untouched (neither approved nor omitted)
    expect(after[byTitle.get('带异议非空条目')!.hash].approved).toBe(false);
    expect(after[byTitle.get('带异议非空条目')!.hash].omitted).toBeUndefined();
    expect(after[byTitle.get('带异议空条目')!.hash].approved).toBe(false);
    expect(after[byTitle.get('带异议空条目')!.hash].omitted).toBeUndefined();

    // Button is now disabled since only b.issues blocks remain
    expect(dlg.querySelector<MiniEl>('[data-do="bulkAuto"]')!.disabled).toBe(true);

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });
});

// ===========================================================================
// Item 6: Chat-switch dialog cleanup & checkup cross-chat sync guard
// ===========================================================================
describe('M8 Fix #6: chat-switch cleanup of #ce-checkup / #ce-lore-manager and cross-chat sync guard', () => {
  it('closeChatDialogs closes and removes both #ce-checkup and #ce-lore-manager on chat switch', async () => {
    const { body } = installMiniDom();
    const mockCtx: any = {
      characters: [{ name: '测试卡', avatar: 'life.png', data: { extensions: { world: '' } } }],
      characterId: 0,
      chat: [],
      chatMetadata: {},
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const camp: any = { enabled: true, packHash: 'h1', worldSettings: { overrides: [] } };
    const host: any = {
      chatId: () => 'chat-A',
      isGroup: () => false,
      getCampaign: () => camp,
      cardBridge: () => undefined,
      loreAppliesOverrides: true,
    };
    const engine: any = {
      playerIdentityView: () => ({ sourceId: 'p1', candidates: [] }),
      pack: () => ({ pack: { entities: [{ id: 'p1' }, { id: 'e2' }], sources: [] } }),
      setPlayerIdentity: vi.fn(),
      setLocalLoreDisables: vi.fn(),
    };
    const deps: any = {
      settings: () => ({ promptBook: {}, affinityTags: '' }),
      saveSettings: vi.fn(),
      openBridge: vi.fn(),
      openLoreManager: vi.fn(),
      onSyncPack: vi.fn(),
      onChanged: vi.fn(),
    };

    await openCheckup(host, engine, deps);
    await openLoreManager(host, engine);
    const ck = body.querySelector('#ce-checkup')!;
    const lm = body.querySelector('#ce-lore-manager')!;
    expect(ck).toBeTruthy();
    expect(lm).toBeTruthy();
    expect(ck.open).toBe(true);
    expect(lm.open).toBe(true);

    let ckLeft = false;
    let lmLeft = false;
    ck.addEventListener('ce-leave', () => { ckLeft = true; });
    lm.addEventListener('ce-leave', () => { lmLeft = true; });

    // Simulate CHAT_CHANGED -> loadChat -> closeChatDialogs()
    const { closeChatDialogs } = await import('../../src/hosts/sillytavern/index');
    closeChatDialogs();

    expect(body.querySelector('#ce-checkup')).toBeNull();
    expect(body.querySelector('#ce-lore-manager')).toBeNull();
    expect(ck.open).toBe(false);
    expect(lm.open).toBe(false);
    expect(ck.isConnected).toBe(false);
    expect(lm.isConnected).toBe(false);
    expect(ckLeft || !ck.isConnected).toBe(true);
    expect(lmLeft || !lm.isConnected).toBe(true);
  });

  it('checkup-ui aborts SQL atlas sync when host.chatId() switched to another chat, and syncs normally on matching chat', async () => {
    const { body } = installMiniDom();
    const demoPackText = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
    const mockCtx: any = {
      characters: [{ name: '测试卡', avatar: 'sync-card.png', data: { extensions: { world: '' } } }],
      characterId: 0,
      chat: [],
      chatMetadata: {},
      getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });
    vi.stubGlobal('location', { origin: 'http://localhost' });

    // Enable memoryBinding() via loadLocalBinding + discoverMemory + /api/plugins/canon-memory/atlas read
    globalThis.fetch = vi.fn(async (url: any) => {
      const s = String(url);
      if (s.includes('checkpoint.local.json')) {
        return { ok: true, status: 200, json: async () => ({ universal: true, version: 2 }) } as any;
      }
      if (s.includes('canon-memory/capabilities')) {
        return { ok: true, status: 200, json: async () => ({ version: 2, namespace: 'a'.repeat(64) }) } as any;
      }
      if (s.includes('canon-memory/atlas')) {
        return { ok: true, status: 200, json: async () => ({ text: demoPackText }) } as any;
      }
      return { ok: false, status: 404, json: async () => ({}) } as any;
    }) as any;

    const { loadLocalBinding, discoverMemory } = await import('../../src/hosts/sillytavern/checkpoint');
    await loadLocalBinding('http://localhost/dist/index.js');
    await discoverMemory();

    let currentChat = 'chat-A';
    const camp: any = { enabled: true, packHash: 'old_different_hash', worldSettings: { overrides: [] } };
    const host: any = {
      chatId: () => currentChat,
      isGroup: () => false,
      getCampaign: () => camp,
      cardBridge: () => undefined,
    };
    const engine: any = {
      playerIdentityView: () => ({ sourceId: 'p1', candidates: [] }),
      pack: () => ({ pack: { entities: [{ id: 'p1' }], sources: [] } }),
      setPlayerIdentity: vi.fn(),
      setLocalLoreDisables: vi.fn(),
    };
    const onSyncPack = vi.fn();
    const deps: any = {
      settings: () => ({ promptBook: {}, affinityTags: '' }),
      saveSettings: vi.fn(),
      openBridge: vi.fn(),
      openLoreManager: vi.fn(),
      onSyncPack,
      onChanged: vi.fn(),
    };

    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;
    const syncBtn = dlg.querySelector<MiniEl>('[data-jump="sync"]')!;
    expect(syncBtn).toBeTruthy();

    // Switch chat before clicking sync -> MUST abort & warn without calling onSyncPack!
    currentChat = 'chat-B';
    syncBtn.click();
    expect(onSyncPack).not.toHaveBeenCalled();
    expect(dlg.querySelector('#ce-ck-status')!.textContent).toContain('当前聊天已切换');
    expect(body.querySelector('#ce-checkup')).not.toBeNull();

    // Switch back to chat-A -> clicking sync succeeds cleanly
    currentChat = 'chat-A';
    syncBtn.click();
    expect(onSyncPack).toHaveBeenCalledTimes(1);
    expect(onSyncPack).toHaveBeenCalledWith(demoPackText);
    expect(body.querySelector('#ce-checkup')).toBeNull();

    // Reset memoryBinding() so subsequent tests do not inherit stale server sync state
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404, text: async () => '{}', json: async () => ({}) })) as any;
    await discoverMemory();
  });
});

// ===========================================================================
// Round 2: Tasks 1a, 1b-atlas, 3a, 4c-ui
// ===========================================================================
describe('M8 Round 2: atlas-background host_unsupported, atlas_downgrade force flow, acceptMany gate & checkup/closeChatDialogs edge cases', () => {
  it('Task 1a: atlas-background prioritizes server data.message and errors.host_unsupported over misleading offline fallback', async () => {
    const { body } = installMiniDom();
    vi.stubGlobal('window', { setTimeout: () => 1 });
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
      }),
    });
    const dialog = new MiniEl('dialog');
    dialog.innerHTML = jobPanel;
    body.appendChild(dialog);
    const { account } = await import('../../src/hosts/sillytavern/world-files');

    // 1. Backend 501 with explicit data.message -> displays exact backend message, NOT offline!
    const backendMsg = '当前为原版 SillyTavern，暂不支持 Luker 服务端后台任务，请取消勾选后台运行。';
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 501,
      json: async () => ({ error: 'host_unsupported', message: backendMsg }),
    })) as any;
    const bg = background(dialog as any, account(), 'space-1', () => true, vi.fn());
    await expect(bg.command('status')).rejects.toThrow(backendMsg);
    expect(dialog.querySelector('#at-job-warning')!.textContent).toBe(backendMsg);
    expect(dialog.querySelector('#at-job-warning')!.textContent).not.toContain('任务可能仍在运行');

    // 2. Backend 501 with { error: 'host_unsupported' } and no message -> uses errors.host_unsupported
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 501,
      json: async () => ({ error: 'host_unsupported' }),
    })) as any;
    await expect(bg.command('status')).rejects.toThrow(/原版 SillyTavern/);
    expect(dialog.querySelector('#at-job-warning')!.textContent).toContain('原版 SillyTavern');
    expect(dialog.querySelector('#at-job-warning')!.textContent).not.toContain('任务可能仍在运行');

    // 3. Real network failure still falls back to offline
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    await expect(bg.command('status')).rejects.toThrow(/无法确认服务器状态/);
    bg.stop();
  });

  it('Task 3a: acceptMany & canPass skip fragments with b.issues and report skipped 待复核终审异议', async () => {
    const { body } = installMiniDom();
    installMockIndexedDb();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const entries = {
      0: { uid: 1, comment: '干净条目A', content: '守塔人阿久负责看守雾港北岸灯塔。', key: ['阿久'] },
      1: { uid: 2, comment: '带异议条目B', content: '主角在书里读到帝国灭亡的虚构故事。', key: ['帝国'] },
    };
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        characters: [{ name: '测试角色', avatar: 'accept-many.png', data: { extensions: { world: '主书' } } }],
        characterId: 0,
        chatMetadata: {},
        mainApi: 'openai',
        getChatCompletionModel: () => 'demo-model',
        loadWorldInfo: vi.fn(async () => ({ entries })),
      }),
    });

    const { scanBooks, booksForCard } = await import('../../src/hosts/sillytavern/atlas-source');
    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const byTitle = new Map(scanned.units.map((u) => [u.refs[0].title, u]));
    const { localRecord, account } = await import('../../src/hosts/sillytavern/world-files');
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    await localRecord(account(), cacheKey, 'write', {
      [byTitle.get('干净条目A')!.hash]: {
        items: [item({ kind: 'person', name: '阿久', text: '看守灯塔', quote: '守塔人阿久负责看守雾港北岸灯塔。' })],
        skip: '', reviewed: true, approved: false, issues: [], model: 'm', reviewer: 'r',
      },
      [byTitle.get('带异议条目B')!.hash]: {
        items: [item({ kind: 'history', name: '帝国灭亡', text: '帝国灭亡', result: '覆灭', quote: '帝国灭亡的虚构故事' })],
        skip: '', reviewed: true, approved: false, issues: ['将虚构故事误判为真实历史'], model: 'm', reviewer: 'r',
      },
    } satisfies Cache);

    const host: any = { chatId: () => 'chat-am', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;

    // Select all (both clean A and issue-bearing B) then click acceptMany
    dlg.querySelector<MiniEl>('[data-do="selectAll"]')!.click();
    await new Promise((r) => setTimeout(r, 15));
    const acceptManyBtn = dlg.querySelector<MiniEl>('[data-do="acceptMany"]')!;
    expect(acceptManyBtn.disabled).toBe(false);
    acceptManyBtn.click();
    await new Promise((r) => setTimeout(r, 15));

    const modalText = dlg.querySelector('.ws-layer .ws-message')!.textContent;
    expect(modalText).toContain('本次处理 1 段，跳过 1 段');
    expect(modalText).toContain('待复核终审异议');

    dlg.querySelector<MiniEl>('.ws-layer [data-do="yes"]')!.click();
    await waitUntil(
      () => dlg.querySelector('footer span')!.textContent.includes('跳过 1 段待复核终审异议'),
      1500,
      'acceptMany completes skipping review-issue fragment',
    );

    const after = (await localRecord<Cache>(account(), cacheKey, 'read'))!;
    expect(after[byTitle.get('干净条目A')!.hash].approved).toBe(true);
    expect(after[byTitle.get('带异议条目B')!.hash].approved).toBe(false);

    // Now only the issue-bearing fragment remains unapproved -> selecting it keeps acceptMany disabled!
    dlg.querySelector<MiniEl>('[data-do="selectNone"]')!.click();
    await new Promise((r) => setTimeout(r, 10));
    const cbB = dlg.querySelector<MiniEl>(`input[data-pick="${byTitle.get('带异议条目B')!.hash}"]`)!;
    cbB.checked = true;
    cbB.dispatchEvent('change');
    expect(dlg.querySelector<MiniEl>('[data-do="acceptMany"]')!.disabled).toBe(true);

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });

  it('Task 1b-atlas: detects 409 atlas_downgrade, prompts with current vs incoming counts (including relations & hints), and retries with force: true upon confirmation', async () => {
    expect(isAtlasDowngradeError(Object.assign(new Error('HTTP 409'), { status: 409, code: 'atlas_downgrade' }))).toBe(true);
    expect(isAtlasDowngradeError(Object.assign(new Error('HTTP 500'), { status: 500, code: 'atlas_downgrade' }))).toBe(false);
    expect(formatPackCounts('当前数据库版本', { entities: 120, relations: 18, events: 45, hints: 30, total: 213 })).toBe(
      '当前数据库版本：实体 120 · 关系 18 · 事件 45 · 设定 30 · 总计 213',
    );

    const { body } = installMiniDom();
    installMockIndexedDb();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const entries = {
      0: { uid: 1, comment: '精简条目', content: '守塔人阿久负责看守雾港北岸灯塔。', key: ['阿久'] },
    };
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        characters: [{ name: '精简卡', avatar: 'downgrade-test.png', data: { extensions: { world: '主书' } } }],
        characterId: 0,
        chatMetadata: {},
        mainApi: 'openai',
        getChatCompletionModel: () => 'demo-model',
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        loadWorldInfo: vi.fn(async () => ({ entries })),
      }),
    });

    const { scanBooks, booksForCard } = await import('../../src/hosts/sillytavern/atlas-source');
    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const u0 = scanned.units[0];
    const { localRecord, account } = await import('../../src/hosts/sillytavern/world-files');
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    await localRecord(account(), cacheKey, 'write', {
      [u0.hash]: {
        items: [item({ kind: 'person', name: '阿久', text: '看守北岸灯塔', quote: '守塔人阿久负责看守雾港北岸灯塔。' })],
        skip: '', reviewed: true, approved: true, issues: [], model: 'm', reviewer: 'r',
      },
    } satisfies Cache);

    const savePayloads: any[] = [];
    globalThis.fetch = vi.fn(async (url: any, init?: any) => {
      const s = String(url);
      if (s.includes('/api/plugins/canon-memory/atlas')) {
        const reqBody = JSON.parse(String(init?.body || '{}'));
        savePayloads.push(reqBody);
        if (!reqBody.force) {
          const payload = {
            error: 'atlas_downgrade',
            message: '检测到新资料包比当前数据库版本大幅缩水，已拦截覆盖。',
            current: { entities: 120, relations: 18, events: 45, hints: 30, total: 213 },
            incoming: { entities: 1, relations: 0, events: 0, hints: 0, total: 1 },
          };
          return {
            ok: false,
            status: 409,
            text: async () => JSON.stringify(payload),
            json: async () => payload,
          } as any;
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ digest: sha256(JSON.stringify(reqBody.text)) }),
          json: async () => ({ digest: sha256(JSON.stringify(reqBody.text)) }),
        } as any;
      }
      return { ok: false, status: 404, text: async () => '{}', json: async () => ({}) } as any;
    }) as any;

    const host: any = { chatId: () => 'chat-dg', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;

    // Click Save -> confirm first modal
    dlg.querySelector<MiniEl>('[data-do="save"]')!.click();
    await new Promise((r) => setTimeout(r, 15));
    dlg.querySelector<MiniEl>('.ws-layer [data-do="yes"]')!.click();

    // Wait for downgrade confirmation modal comparing current vs incoming counts
    await waitUntil(
      () => !dlg.querySelector('.ws-layer')!.hidden && dlg.querySelector('.ws-layer h3')!.textContent.includes('降级'),
      1500,
      'downgrade confirmation modal appears',
    );
    const dgMsg = dlg.querySelector('.ws-layer .ws-message')!.textContent;
    expect(dgMsg).toContain('实体 120');
    expect(dgMsg).toContain('关系 18');
    expect(dgMsg).toContain('事件 45');
    expect(dgMsg).toContain('设定 30');
    expect(dgMsg).toContain('总计 213');
    expect(dgMsg).toContain('实体 1');
    expect(dgMsg).toContain('总计 1');
    expect(savePayloads).toHaveLength(1);
    expect(savePayloads[0].force).toBeUndefined();

    // Confirm force overwrite -> retries with force: true and succeeds!
    dlg.querySelector<MiniEl>('.ws-layer [data-do="yes"]')!.click();
    await waitUntil(
      () => dlg.querySelector('footer span')!.textContent.includes('资料已保存到数据库'),
      1500,
      'force overwrite completes',
    );
    expect(savePayloads).toHaveLength(2);
    expect(savePayloads[1].force).toBe(true);

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });

  it('Task 4c-ui: checkup warns on embedded-only conflicts (no green all-pass), blocks old-host lore_mute, aborts mid-apply chat switch, and closeChatDialogs removes #ce-original-order/#ce-player-identity', async () => {
    // 1. Embedded-only conflict must NOT produce ok / all-pass
    const embRows = classifyLoreEntries([
      {
        book: EMBEDDED_BOOK_NAME, role: '内嵌', uid: 1, title: '思路与位置',
        content: '输出 <silu>当前节点</silu>', keys: [], constant: true,
        sourceDisabled: false, editableSource: false, embedded: true,
      },
    ]);
    const embItems = collectCheckupItems({
      promptMode: 'guided', hasStructuredTags: false, extraWrapperTags: [],
      playerBound: true, hasStatusFields: false, bridgeConfigured: false,
      loreRows: embRows, loreAppliesOverrides: true,
    });
    const embLore = embItems.find((i) => i.id === 'lore_mute')!;
    expect(embLore.severity).toBe('warn');
    expect(embLore.autoFixable).toBe(false);
    expect(embLore.title).toContain('卡内嵌书');
    expect(embLore.title).toContain('导入为独立世界书');

    // 2. Old host (loreAppliesOverrides === false) with external conflict -> warn, NOT autoFixable / defaultSelected
    const extRows = classifyLoreEntries([
      {
        book: '主书', role: '角色主书', uid: 13, title: '思路与位置',
        content: '输出 <silu>当前节点</silu>', keys: [], constant: true,
        sourceDisabled: false, editableSource: true,
      },
    ]);
    const oldHostItems = collectCheckupItems({
      promptMode: 'guided', hasStructuredTags: false, extraWrapperTags: [],
      playerBound: true, hasStatusFields: false, bridgeConfigured: false,
      loreRows: extRows, loreAppliesOverrides: false,
    });
    const oldLore = oldHostItems.find((i) => i.id === 'lore_mute')!;
    expect(oldLore.severity).toBe('warn');
    expect(oldLore.autoFixable).toBe(false);
    expect(oldLore.defaultSelected).toBe(false);
    expect(oldLore.title).toContain('版本过旧');

    // 3. Mid-apply chat switch between setPlayerIdentity and setLocalLoreDisables aborts before writing lore disables!
    const { body } = installMiniDom();
    let currentChat = 'chat-apply-A';
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        characters: [{ name: '测试卡', avatar: 'mid-apply.png', data: { extensions: { world: '主书' } } }],
        characterId: 0,
        chat: [],
        chatMetadata: {},
        loadWorldInfo: vi.fn(async () => ({
          entries: { 0: { uid: 13, comment: '思路与位置', content: '输出 <silu>节点</silu>', key: [], constant: true, disable: false } },
        })),
      }),
    });
    let resolveIdentity!: () => void;
    const setPlayerIdentity = vi.fn(() => new Promise<void>((res) => { resolveIdentity = res; }));
    const setLocalLoreDisables = vi.fn(async () => ({ added: 1, removed: 0, total: 1 }));
    const camp: any = { enabled: true, packHash: 'h1', worldSettings: { overrides: [] } };
    const host: any = {
      chatId: () => currentChat,
      isGroup: () => false,
      getCampaign: () => camp,
      cardBridge: () => undefined,
      loreAppliesOverrides: true,
    };
    const engine: any = {
      playerIdentityView: () => ({ sourceId: '', candidates: [{ id: 'p_doc', name: '博士', matched: true }] }),
      pack: () => ({ pack: { entities: [{ id: 'p1' }, { id: 'e2' }], sources: [] } }),
      setPlayerIdentity,
      setLocalLoreDisables,
    };
    const deps: any = {
      settings: () => ({ promptBook: {}, affinityTags: '' }),
      saveSettings: vi.fn(),
      openBridge: vi.fn(),
      openLoreManager: vi.fn(),
      onSyncPack: vi.fn(),
      onChanged: vi.fn(),
    };
    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;
    dlg.querySelector<MiniEl>('[data-ck="apply"]')!.click();
    await waitUntil(() => setPlayerIdentity.mock.calls.length === 1, 1500, 'setPlayerIdentity started');
    // Switch chat while setPlayerIdentity is still in-flight!
    currentChat = 'chat-apply-B';
    resolveIdentity();
    await new Promise((r) => setTimeout(r, 30));
    expect(setLocalLoreDisables).not.toHaveBeenCalled();
    expect(deps.onChanged).not.toHaveBeenCalled();
    dlg.querySelector<MiniEl>('[data-ck="close"]')!.click();

    // 4. closeChatDialogs closes and removes #ce-original-order and #ce-player-identity too
    const origOrder = new MiniEl('dialog');
    origOrder.id = 'ce-original-order';
    origOrder.open = true;
    let origClosed = false;
    origOrder.onclose = () => { origClosed = true; };
    const playerId = new MiniEl('dialog');
    playerId.id = 'ce-player-identity';
    playerId.open = true;
    let playerClosed = false;
    playerId.onclose = () => { playerClosed = true; };
    body.append(origOrder, playerId);

    const { closeChatDialogs } = await import('../../src/hosts/sillytavern/index');
    closeChatDialogs();
    expect(origClosed).toBe(true);
    expect(playerClosed).toBe(true);
    expect(body.querySelector('#ce-original-order')).toBeNull();
    expect(body.querySelector('#ce-player-identity')).toBeNull();
  });
});
