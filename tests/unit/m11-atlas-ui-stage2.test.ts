import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isPeopleOrgUnit,
  openAtlas,
  renderRelationMeta,
  withPreservedRelationMeta,
} from '../../src/hosts/sillytavern/atlas-ui';
import { item, type Block, type Cache, type Item } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM + IndexedDB harness for runtime openAtlas verification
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

function makeUnit(overrides: Partial<Unit> = {}): Unit {
  return {
    hash: 'h-1',
    refs: [{ book: '主书', uid: '1', title: '测试条目', part: 1 }],
    lane: '综合',
    keys: [],
    body: '测试正文内容。',
    ...overrides,
  };
}

function makeBlock(items: Item[], overrides: Partial<Block> = {}): Block {
  return {
    items,
    skip: '',
    issues: [],
    reviewed: true,
    approved: false,
    model: 'demo',
    reviewer: 'demo',
    ...overrides,
  };
}

// ===========================================================================
// 1. Pure helpers: isPeopleOrgUnit, renderRelationMeta, withPreservedRelationMeta
// ===========================================================================
describe('M11 Stage 2 Atlas UI helpers', () => {
  it('isPeopleOrgUnit matches 人物关系/地理组织 lanes or person/org/relation items, while excluding deleted & unrelated entries', () => {
    expect(isPeopleOrgUnit(makeUnit({ lane: '人物关系' }))).toBe(true);
    expect(isPeopleOrgUnit(makeUnit({ lane: '地理组织' }))).toBe(true);
    expect(isPeopleOrgUnit(makeUnit({ lane: '历史任务' }))).toBe(false);
    expect(isPeopleOrgUnit(makeUnit({ lane: '规则物品' }))).toBe(false);

    // Extracted person/org/relation inside a 历史任务 or 综合 unit still matches
    const personBlock = makeBlock([item({ kind: 'person', name: '阿久', text: '守塔人', quote: '阿久' })]);
    const orgBlock = makeBlock([item({ kind: 'org', name: '船会', text: '商船组织', quote: '船会' })]);
    const relBlock = makeBlock([
      item({ kind: 'relation', name: '搭档', text: '多年合作', quote: '搭档', people: ['阿久', '船长'] }),
    ]);
    const historyOnly = makeBlock([
      item({ kind: 'history', name: '翻修码头', text: '港口翻修', result: '完工', quote: '翻修' }),
    ]);

    expect(isPeopleOrgUnit(makeUnit({ lane: '历史任务' }), personBlock)).toBe(true);
    expect(isPeopleOrgUnit(makeUnit({ lane: '综合' }), orgBlock)).toBe(true);
    expect(isPeopleOrgUnit(makeUnit({ lane: '历史任务' }), relBlock)).toBe(true);
    expect(isPeopleOrgUnit(makeUnit({ lane: '历史任务' }), historyOnly)).toBe(false);

    // Deleted blocks are strictly excluded even when lane is 人物关系
    expect(isPeopleOrgUnit(makeUnit({ lane: '人物关系' }), makeBlock(personBlock.items, { deleted: true }))).toBe(
      false,
    );
  });

  it('renderRelationMeta omits markup for non-relation and legacy relation items, and renders structured details compactly & safely', () => {
    const person = item({ kind: 'person', name: '阿久', text: '守塔人', quote: '阿久' });
    expect(renderRelationMeta(person)).toBe('');

    const legacyRelation = item({
      kind: 'relation',
      name: '旧缓存关系',
      text: '师徒',
      quote: '师徒',
      people: ['阿久', '船长'],
    });
    expect(renderRelationMeta(legacyRelation)).toBe('');

    const initialRel = item({
      kind: 'relation',
      name: '灯塔搭档',
      text: '长期驻守北岸灯塔的搭档',
      quote: '长期驻守北岸灯塔',
      people: ['阿久', '船长'],
      relationTiming: 'initial',
      views: [
        {
          who: '阿久',
          sees: '敬重对方经验，但嫌他爱喝酒',
          address: [{ term: '老舵手', use: 'always' }],
        },
        {
          who: '船长',
          sees: '把阿久当晚辈照看',
          address: [
            { term: '小子', use: 'usually' },
            { term: '小灯芯', use: 'sometimes', when: '喝醉打趣时' },
          ],
        },
      ],
      together: '值夜班时轮流煮热茶，遇暴风雨必并肩登塔。',
    });

    const htmlInitial = renderRelationMeta(initialRel);
    expect(htmlInitial).toContain('class="at-rel-meta"');
    expect(htmlInitial).toContain('开局既有');
    expect(htmlInitial).toContain('is-initial');
    expect(htmlInitial).toContain('阿久 → 船长');
    expect(htmlInitial).toContain('船长 → 阿久');
    expect(htmlInitial).toContain('「老舵手」（总是）');
    expect(htmlInitial).toContain('「小子」（通常）；「小灯芯」（有时：喝醉打趣时）');
    expect(htmlInitial).toContain('敬重对方经验，但嫌他爱喝酒');
    expect(htmlInitial).toContain('相处模式：');
    expect(htmlInitial).toContain('值夜班时轮流煮热茶，遇暴风雨必并肩登塔。');

    // Escapes XSS payloads safely and renders after_event badge
    const afterRel = item({
      kind: 'relation',
      name: '雾夜反目',
      text: '雾夜后彼此戒备',
      quote: '雾夜反目',
      people: ['阿久', '黑帆'],
      relationTiming: 'after_event',
      together: '见面先按住腰间短刀 <img src=x>',
    });
    const htmlAfter = renderRelationMeta(afterRel);
    expect(htmlAfter).toContain('某事件后转折');
    expect(htmlAfter).toContain('is-after');
    expect(htmlAfter).not.toContain('<img');
    expect(htmlAfter).toContain('&lt;img src=x&gt;');
  });

  it('withPreservedRelationMeta keeps views, together, relationTiming across edits, remaps renamed people, and drops on kind switch', () => {
    const orig = item({
      kind: 'relation',
      name: '原关系',
      text: '原描述',
      quote: '原文引文',
      people: ['阿久', '船长'],
      relationTiming: 'after_event',
      together: '彼此试探',
      views: [{ who: '阿久', sees: '戒备对方', address: [{ term: '船老大', use: 'usually' }] }],
    });

    // Editing name/text/quote keeps full relation metadata deep-cloned
    const kept = withPreservedRelationMeta(
      { kind: 'relation', name: '修改后关系', text: '修改后描述', quote: '原文引文', people: ['阿久', '船长'] },
      orig,
    );
    expect(kept.relationTiming).toBe('after_event');
    expect(kept.together).toBe('彼此试探');
    expect(kept.views).toEqual(orig.views);
    expect(kept.views).not.toBe(orig.views);

    // Fixing a typo in people remaps views.who cleanly so problems() will not deadlock
    const remapped = withPreservedRelationMeta(
      { kind: 'relation', name: '原关系', text: '原描述', quote: '原文引文', people: ['阿久·改', '船长'] },
      orig,
    );
    expect((remapped.views as any)[0].who).toBe('阿久·改');

    // Switching kind away from relation drops relation-only fields
    const switched = withPreservedRelationMeta(
      { kind: 'person', name: '阿久', text: '改成人物', quote: '原文引文', people: ['阿久'] },
      orig,
    );
    expect(switched.views).toBeUndefined();
    expect(switched.together).toBeUndefined();
    expect(switched.relationTiming).toBeUndefined();
  });
});

// ===========================================================================
// 2. Runtime openAtlas tests: people_org filter, selectPeopleOrg, editor & approve
// ===========================================================================
describe('M11 Stage 2 Atlas UI runtime integration', () => {
  function setupAtlasEnv(entries: Record<string, any>, avatar = 'stage2-card.png') {
    const { body } = installMiniDom();
    installMockIndexedDb();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        characters: [{ name: '雾港角色卡', avatar, data: { extensions: { world: '雾港设定集' } } }],
        characterId: 0,
        chatMetadata: {},
        mainApi: 'openai',
        getChatCompletionModel: () => 'demo-model',
        loadWorldInfo: vi.fn(async () => ({ entries })),
      }),
    });
    return { body };
  }

  it('filters people_org accurately and selectPeopleOrg one-click switches filter, selects all actionable units, and reports count', async () => {
    const entries = {
      0: { uid: 1, comment: '人物 · 守塔人阿久', content: '阿久是北岸灯塔的守塔人，与老船长相识十年。', key: ['阿久'] },
      1: { uid: 2, comment: '组织 · 北岸船会', content: '北岸船会统筹雾港商船的护航与补给。', key: ['船会'] },
      2: {
        uid: 3,
        comment: '历史 · 雾夜盟约',
        content: '那年冬天的大雾夜，阿久与船长在灯塔下立下互助之约。',
        key: ['雾夜'],
      },
      3: { uid: 4, comment: '历史 · 码头翻修', content: '秋季港口重修了北岸石阶与仓库屋顶。', key: ['码头'] },
      4: { uid: 5, comment: '规则 · 潮汐法则', content: '银铃碰水便会失去回声。', key: ['银铃'] },
      5: { uid: 6, comment: '人物 · 废弃草稿', content: '早年废弃的配角设定草稿。', key: ['废弃'] },
    };
    const { body } = setupAtlasEnv(entries, 'stage2-filter.png');

    const { scanBooks, booksForCard } = await import('../../src/hosts/sillytavern/atlas-source');
    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const byTitle = new Map(scanned.units.map((u) => [u.refs[0].title, u]));

    const { localRecord, account } = await import('../../src/hosts/sillytavern/world-files');
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    await localRecord(account(), cacheKey, 'write', {
      [byTitle.get('人物 · 守塔人阿久')!.hash]: makeBlock([
        item({ kind: 'person', name: '阿久', text: '北岸守塔人', quote: '阿久是北岸灯塔的守塔人' }),
      ]),
      [byTitle.get('组织 · 北岸船会')!.hash]: makeBlock([
        item({ kind: 'org', name: '北岸船会', text: '商船护航组织', quote: '北岸船会统筹雾港商船' }),
      ]),
      // Lane is 历史任务, but extracted items contain a relation -> must match people_org!
      [byTitle.get('历史 · 雾夜盟约')!.hash]: makeBlock([
        item({
          kind: 'history',
          name: '雾夜立约',
          text: '大雾夜立下互助之约',
          result: '结成互助盟约',
          quote: '在灯塔下立下互助之约',
        }),
        item({
          kind: 'relation',
          name: '雾夜互助之约',
          text: '生死相托的盟友',
          quote: '阿久与船长在灯塔下立下互助之约',
          people: ['阿久', '船长'],
          relationTiming: 'after_event',
        }),
      ]),
      [byTitle.get('历史 · 码头翻修')!.hash]: makeBlock([
        item({
          kind: 'history',
          name: '码头翻修',
          text: '港口重修石阶与仓库',
          result: '恢复通航',
          quote: '秋季港口重修了北岸石阶',
        }),
      ]),
      [byTitle.get('规则 · 潮汐法则')!.hash]: makeBlock([
        item({ kind: 'rule', name: '潮汐法则', text: '银铃碰水失声', quote: '银铃碰水便会失去回声', keys: ['银铃'] }),
      ]),
      [byTitle.get('人物 · 废弃草稿')!.hash]: makeBlock(
        [item({ kind: 'person', name: '废弃配角', text: '废弃草稿', quote: '早年废弃的配角设定草稿' })],
        { deleted: true, omitted: true },
      ),
    } satisfies Cache);

    const host: any = { chatId: () => 'chat-stage2', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;

    // Verify option and quick-select button exist
    const filterEl = dlg.querySelector<MiniEl>('#at-filter')!;
    expect(filterEl.options.some((o) => o.value === 'people_org' && o.textContent === '人物与组织条目')).toBe(true);
    const peopleOrgBtn = dlg.querySelector<MiniEl>('[data-do="selectPeopleOrg"]')!;
    expect(peopleOrgBtn).toBeTruthy();
    expect(peopleOrgBtn.textContent).toBe('仅选人物与组织');

    // Simulate stale search + unrelated selection before clicking one-click button
    const findEl = dlg.querySelector<MiniEl>('#at-find')!;
    findEl.value = '翻修';
    const dockCb = dlg.querySelector<MiniEl>(`input[data-pick="${byTitle.get('历史 · 码头翻修')!.hash}"]`)!;
    dockCb.checked = true;
    dockCb.dispatchEvent('change');

    // Click 仅选人物与组织
    peopleOrgBtn.click();
    await waitUntil(() => filterEl.value === 'people_org', 1000, 'filter switched to people_org');
    await new Promise((r) => setTimeout(r, 15));

    expect(findEl.value).toBe('');
    const listButtons = dlg.querySelectorAll<MiniEl>('#at-list button[data-unit]');
    const shownHashes = listButtons.map((b) => b.dataset.unit);
    expect(shownHashes).toHaveLength(3);
    expect(shownHashes).toContain(byTitle.get('人物 · 守塔人阿久')!.hash);
    expect(shownHashes).toContain(byTitle.get('组织 · 北岸船会')!.hash);
    expect(shownHashes).toContain(byTitle.get('历史 · 雾夜盟约')!.hash);
    expect(shownHashes).not.toContain(byTitle.get('历史 · 码头翻修')!.hash);
    expect(shownHashes).not.toContain(byTitle.get('规则 · 潮汐法则')!.hash);
    expect(shownHashes).not.toContain(byTitle.get('人物 · 废弃草稿')!.hash);

    // Every actionable checkbox is checked, batch bar visible, tally & footer status accurate
    const picks = dlg.querySelectorAll<MiniEl>('#at-list input[data-pick]');
    expect(picks).toHaveLength(3);
    expect(picks.every((cb) => cb.checked && !cb.disabled)).toBe(true);
    expect(dlg.querySelector('#at-picked')!.textContent).toContain('已选 3 / 3 段');
    expect(dlg.querySelector('#at-batch-actions')!.hidden).toBe(false);
    expect(dlg.querySelector('footer span')!.textContent).toContain('已筛选人物与组织条目（共 3 段），已选中 3 段');

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });

  it('selectPeopleOrg handles unparsed cards gracefully by filtering matched lanes and explaining parse-first requirement', async () => {
    const entries = {
      0: { uid: 1, comment: '人物 · 守塔人阿久', content: '阿久看守北岸灯塔。', key: ['阿久'] },
      1: { uid: 2, comment: '组织 · 船会', content: '船会负责港口航运。', key: ['船会'] },
      2: { uid: 3, comment: '规则 · 潮汐法则', content: '银铃碰水失声。', key: ['银铃'] },
    };
    const { body } = setupAtlasEnv(entries, 'stage2-unparsed.png');
    const host: any = { chatId: () => 'chat-unparsed', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;

    dlg.querySelector<MiniEl>('[data-do="selectPeopleOrg"]')!.click();
    await new Promise((r) => setTimeout(r, 15));

    expect(dlg.querySelector<MiniEl>('#at-filter')!.value).toBe('people_org');
    expect(dlg.querySelectorAll('#at-list button[data-unit]')).toHaveLength(2);
    expect(dlg.querySelector('footer span')!.textContent).toContain('已筛选人物与组织条目（共 2 段）；请先完成解析后再批量勾选或重读');

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });

  it('displays relation meta in editor, omits it for legacy relations, and preserves views/together/relationTiming on approve()', async () => {
    const bodyText =
      '那年冬夜大雾弥漫，守塔人阿久与老船长在灯塔顶层联手点燃备用主灯，两人从此彼此托付后背；灯塔旧徒小陆仍按旧礼称呼老船长。';
    const entries = {
      0: { uid: 10, comment: '人物关系 · 雾夜搭档', content: bodyText, key: ['阿久', '船长'] },
    };
    const { body } = setupAtlasEnv(entries, 'stage2-editor.png');

    const { scanBooks, booksForCard } = await import('../../src/hosts/sillytavern/atlas-source');
    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const unit = scanned.units[0];

    const originalViews = [
      {
        who: '阿久',
        sees: '视老船长为生死之交',
        address: [{ term: '老舵手', use: 'always' as const }],
      },
      {
        who: '老船长',
        sees: '极其信任阿久的沉稳判断',
        address: [{ term: '小灯芯', use: 'sometimes' as const, when: '私下调侃时' }],
      },
    ];
    const richRelation = item({
      kind: 'relation',
      name: '灯塔生死搭档',
      text: '冬夜点亮主灯后结成的生死搭档',
      quote: '守塔人阿久与老船长在灯塔顶层联手点燃备用主灯',
      people: ['阿久', '老船长'],
      relationTiming: 'after_event',
      together: '默契极深，值守时不必多言就能补位',
      views: originalViews,
    });
    const legacyRelation = item({
      kind: 'relation',
      name: '旧礼师徒',
      text: '小陆仍按旧礼对待老船长',
      quote: '灯塔旧徒小陆仍按旧礼称呼老船长',
      people: ['小陆', '老船长'],
    });

    const { localRecord, account } = await import('../../src/hosts/sillytavern/world-files');
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    await localRecord(account(), cacheKey, 'write', {
      [unit.hash]: makeBlock([richRelation, legacyRelation]),
    } satisfies Cache);

    const host: any = { chatId: () => 'chat-editor', getCampaign: () => null };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(host, engine, () => {});
    const dlg = body.querySelector('#ce-atlas')!;

    // Verify rich relation renders .at-rel-meta while legacy relation renders zero .at-rel-meta
    const entryEls = dlg.querySelectorAll<MiniEl>('.ws-edit .at-entry');
    expect(entryEls).toHaveLength(2);

    const meta0 = entryEls[0].querySelector('.at-rel-meta');
    expect(meta0).not.toBeNull();
    expect(meta0!.textContent).toContain('某事件后转折');
    expect(meta0!.textContent).toContain('阿久 → 老船长');
    expect(meta0!.textContent).toContain('老船长 → 阿久');
    expect(meta0!.textContent).toContain('「老舵手」（总是）');
    expect(meta0!.textContent).toContain('「小灯芯」（有时：私下调侃时）');
    expect(meta0!.textContent).toContain('视老船长为生死之交');
    expect(meta0!.textContent).toContain('默契极深，值守时不必多言就能补位');

    expect(entryEls[1].querySelector('.at-rel-meta')).toBeNull();

    // Edit name, text, and quote of the rich relation, then save & approve!
    entryEls[0].querySelector<MiniEl>('[data-key="name"]')!.value = '雾夜托付搭档（人工修订）';
    entryEls[0].querySelector<MiniEl>('[data-key="text"]')!.value = '经过冬夜联手点灯后，两人成为彼此托付后背的搭档。';
    entryEls[0].querySelector<MiniEl>('[data-key="quote"]')!.value = '两人从此彼此托付后背';

    dlg.querySelector<MiniEl>('[data-do="approve"]')!.click();
    await waitUntil(
      () => dlg.querySelector('footer span')!.textContent.includes('已在本机确认'),
      1500,
      'approve saves edited relation',
    );

    const savedCache = (await localRecord<Cache>(account(), cacheKey, 'read'))!;
    const savedBlock = savedCache[unit.hash];
    expect(savedBlock.approved).toBe(true);
    expect(savedBlock.edited).toBe(true);
    expect(savedBlock.items).toHaveLength(2);

    // Rich relation keeps edited fields AND 100% of original views, together, relationTiming!
    const savedRich = savedBlock.items[0];
    expect(savedRich.name).toBe('雾夜托付搭档（人工修订）');
    expect(savedRich.text).toBe('经过冬夜联手点灯后，两人成为彼此托付后背的搭档。');
    expect(savedRich.quote).toBe('两人从此彼此托付后背');
    expect(savedRich.relationTiming).toBe('after_event');
    expect(savedRich.together).toBe('默契极深，值守时不必多言就能补位');
    expect(savedRich.views).toEqual(originalViews);

    // Legacy relation remains clean without inventing new metadata
    const savedLegacy = savedBlock.items[1];
    expect(savedLegacy.views).toBeUndefined();
    expect(savedLegacy.together).toBeUndefined();
    expect(savedLegacy.relationTiming).toBeUndefined();

    // Re-rendered editor after save still shows .at-rel-meta cleanly
    const afterMeta = dlg.querySelectorAll<MiniEl>('.ws-edit .at-entry')[0].querySelector('.at-rel-meta');
    expect(afterMeta).not.toBeNull();
    expect(afterMeta!.textContent).toContain('阿久 → 老船长');

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });
});

// ===========================================================================
// 3. CSS contract: compact desktop & 390px mobile zero-overflow styles
// ===========================================================================
describe('M11 Stage 2 Atlas UI CSS contract', () => {
  it('style.css defines scoped rules for selectPeopleOrg and .at-rel-meta with overflow protection and mobile breakpoints', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    expect(css).toContain('#ce-atlas .at-batch-row [data-do=selectPeopleOrg]');
    expect(css).toContain('#ce-atlas .at-rel-meta');
    expect(css).toContain('#ce-atlas .at-rel-timing.is-initial');
    expect(css).toContain('#ce-atlas .at-rel-timing.is-after');
    expect(css).toMatch(/#ce-atlas \.at-rel-meta[\s\S]*overflow-wrap:anywhere/);
    expect(css).toMatch(/@media \(max-width:450px\)[\s\S]*#ce-atlas \.at-batch-row \[data-do=selectPeopleOrg\]/);
  });
});
