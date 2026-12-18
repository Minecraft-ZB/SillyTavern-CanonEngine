import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROOT } from './helpers';
import { validateWorkshopField } from '../../src/hosts/sillytavern/workshop';
import { classifyError, renderErrorCard } from '../../src/hosts/sillytavern/ui-feedback';

const HOST_DIR = join(ROOT, 'src', 'hosts', 'sillytavern');
const readHost = (name: string) => readFileSync(join(HOST_DIR, name), 'utf8');

const UI_FILES = [
  'lore-manager.ts',
  'checkup-ui.ts',
  'workshop.ts',
  'card-ui.ts',
  'atlas-ui.ts',
  'original-order-ui.ts',
  'prompt-ui.ts',
] as const;

function collectAttrValues(src: string, attrName: string): string[] {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]+)"|'([^']+)')`, 'g');
  const set = new Set<string>();
  for (const m of src.matchAll(re)) {
    const val = (m[1] ?? m[2] ?? '').trim();
    if (val && /^[a-zA-Z0-9_-]+$/.test(val)) set.add(val);
  }
  return [...set].sort();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasStringBranch(src: string, val: string): boolean {
  const q = escapeRe(val);
  return new RegExp(
    `(?:===|!==|case\\s+)\\s*['"]${q}['"]|\\[[^\\]]*['"]${q}['"][^\\]]*\\]\\.includes\\(|['"]${q}['"]\\s*\\)|\\b${q}\\s*:(?!\\s*string\\b)|\\b${q}\\s*[,}]`,
  ).test(src);
}

// ---------------------------------------------------------------------------
// Minimal DOM harness for real runtime verification of dialog UI modules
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
  checked = false;
  disabled = false;
  hidden = false;
  inert = false;
  open = false;
  isConnected = true;
  scrollTop = 0;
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

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className() {
    return this.classList.toString();
  }
  set className(v: string) {
    this.classList.setFromString(String(v ?? ''));
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children = [];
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
    parseHtmlInto(this, this._rawHtml);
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
    else if (k === 'disabled') this.disabled = true;
    else if (k === 'hidden') this.hidden = true;
    else if (k === 'checked') this.checked = true;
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

  append(...nodes: MiniEl[]) {
    for (const n of nodes) this.appendChild(n);
  }
  appendChild(child: MiniEl): MiniEl {
    if (child.parentElement) {
      const idx = child.parentElement.children.indexOf(child);
      if (idx >= 0) child.parentElement.children.splice(idx, 1);
    }
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    return child;
  }
  insertBefore(child: MiniEl, ref: MiniEl | null): MiniEl {
    child.parentElement = this;
    child.isConnected = this.isConnected;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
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
  remove() {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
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

  dispatchEvent(evName: string, target: MiniEl = this) {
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
  let rest = token.trim();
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
  const segs = sel.trim().split(/\s+/);
  if (segs.length === 1) return matchSimple(el, segs[0]);
  return matchDescendant(el, sel, null);
}

function matchDescendant(el: MiniEl, sel: string, root: MiniEl | null): boolean {
  const segs = sel.trim().split(/\s+/);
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
      if (txt) {
        if (parent.children.length === 0) parent.textContent = (parent.textContent || '') + txt;
      }
      continue;
    }
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] || '';
    const selfClose = m[4] === '/' || VOID_TAGS.has(tag);
    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === tag.toUpperCase()) {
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

function installMiniDom() {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const doc = {
    head,
    body,
    createElement: (tag: string) => new MiniEl(tag),
    getElementById: (id: string) =>
      head.querySelector(`#${id}`) ?? body.querySelector(`#${id}`),
    querySelector: (sel: string) =>
      body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [
      ...head.querySelectorAll(sel),
      ...body.querySelectorAll(sel),
    ],
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { doc, head, body };
}

async function waitUntil(pred: () => boolean, timeoutMs = 1500, label = 'condition'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  if (!pred()) throw new Error(`waitUntil timed out after ${timeoutMs}ms waiting for: ${label}`);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. Static Binding & Safety Audit across all 7 UI modules
// ===========================================================================

describe('M7 UI static binding & safety audit across all 7 UI centers', () => {
  it('contains zero native window.confirm / window.alert / window.prompt calls across all 7 UI modules', () => {
    for (const file of UI_FILES) {
      const src = readHost(file);
      expect(src, `${file} must not call window.confirm`).not.toMatch(/\bwindow\.confirm\s*\(/);
      expect(src, `${file} must not call globalThis.confirm`).not.toMatch(/\bglobalThis\.confirm\s*\(/);
      expect(src, `${file} must not call window.alert`).not.toMatch(/\bwindow\.alert\s*\(/);
      expect(src, `${file} must not call window.prompt`).not.toMatch(/\bwindow\.prompt\s*\(/);
    }
  });

  it('verifies every declared data-lm and data-preset in lore-manager.ts has a handler branch and repeat-click lock', () => {
    const src = readHost('lore-manager.ts');
    const lmActs = collectAttrValues(src, 'data-lm');
    expect(lmActs.length).toBeGreaterThanOrEqual(8);
    expect(lmActs).toEqual(
      expect.arrayContaining([
        'close',
        'prev',
        'next',
        'save',
        'backup-source',
        'write-source',
        'confirm-cancel',
        'confirm-write',
        'clear-filters',
        'reload',
      ]),
    );
    for (const act of lmActs) {
      expect(src, `lore-manager.ts missing handler for data-lm="${act}"`).toMatch(
        new RegExp(`act\\s*===\\s*['"]${escapeRe(act)}['"]`),
      );
    }
    const presets = collectAttrValues(src, 'data-preset');
    expect(presets).toEqual(
      expect.arrayContaining(['story_in_order', 'tracker_conflict', 'non_mechanism', 'restore_all']),
    );
    for (const p of presets) {
      expect(src, `lore-manager.ts missing preset branch for ${p}`).toContain(`'${p}'`);
    }
    // Global lock & feedback kit
    expect(src).toMatch(/if\s*\(!btn\s*\|\|\s*btn\.disabled\s*\|\|\s*busy\)\s*return/);
    expect(src).toContain('renderEmptyState');
    expect(src).toContain('renderErrorCard');
    expect(src).toContain('ce-lm-confirm-layer');
  });

  it('verifies every declared data-ck and data-jump in checkup-ui.ts has a handler branch and lock', () => {
    const src = readHost('checkup-ui.ts');
    const ckActs = collectAttrValues(src, 'data-ck');
    expect(ckActs).toEqual(expect.arrayContaining(['close', 'lore', 'rescan', 'apply']));
    for (const act of ckActs) {
      expect(src, `checkup-ui.ts missing handler for data-ck="${act}"`).toMatch(
        new RegExp(`act\\s*===\\s*['"]${escapeRe(act)}['"]`),
      );
    }
    const jumps = collectAttrValues(src, 'data-jump');
    expect(jumps).toEqual(expect.arrayContaining(['bridge', 'sync']));
    for (const j of jumps) {
      expect(src, `checkup-ui.ts missing handler for data-jump="${j}"`).toMatch(
        new RegExp(`dataset\\.jump\\s*===\\s*['"]${escapeRe(j)}['"]`),
      );
    }
    expect(src).toMatch(/if\s*\(!btn\s*\|\|\s*btn\.disabled\s*\|\|\s*busy\)\s*return/);
    expect(src).toContain('正在应用修复…');
    expect(src).toContain('全部 6 项体检已通过');
    expect(src).toContain('renderErrorCard');
  });

  it('verifies every declared data-act and button() in workshop.ts has a handler branch, lock, and feedback integration', () => {
    const src = readHost('workshop.ts');
    const directActs = collectAttrValues(src, 'data-act');
    const helperActs = new Set<string>(directActs);
    for (const m of src.matchAll(/\bbutton\(\s*['"]([^'"]+)['"]/g)) {
      helperActs.add(m[1]);
    }
    expect(helperActs.size).toBeGreaterThanOrEqual(25);
    for (const act of helperActs) {
      const handled = hasStringBranch(src, act);
      expect(handled, `workshop.ts missing handler branch for data-act="${act}"`).toBe(true);
    }
    expect(src).toMatch(/if\s*\(!b\s*\|\|\s*b\.disabled\)\s*return/);
    expect(src).toContain('armConfirmation');
    expect(src).toContain('renderErrorCard');
    expect(src).toContain('renderEmptyState');
    expect(src).toContain('setFieldError');
  });

  it('verifies every declared data-do in card-ui.ts has a handler branch, reset confirm, and lock', () => {
    const src = readHost('card-ui.ts');
    const dos = collectAttrValues(src, 'data-do');
    expect(dos).toEqual(
      expect.arrayContaining([
        'refresh',
        'close',
        'detect',
        'manual',
        'more',
        'reset',
        'reset-cancel',
        'reset-confirm',
        'save',
        'back',
        'confirm',
        'clear-search',
        'rescan',
      ]),
    );
    for (const op of dos) {
      expect(src, `card-ui.ts missing handler for data-do="${op}"`).toMatch(
        new RegExp(`op\\s*===\\s*['"]${escapeRe(op)}['"]`),
      );
    }
    expect(src).toMatch(/if\s*\(!b\s*\|\|\s*b\.disabled\s*\|\|\s*busy\)\s*return/);
    expect(src).toContain('cb-reset-layer');
    expect(src).toContain('renderEmptyState');
    expect(src).toContain('setFieldError');
  });

  it('verifies every declared data-do in atlas-ui.ts and atlas-dashboard.ts has a handler branch and async lock', () => {
    const atlasSrc = readHost('atlas-ui.ts');
    const dashSrc = readHost('atlas-dashboard.ts');
    const combined = atlasSrc + '\n' + dashSrc;
    const dos = [...new Set([...collectAttrValues(atlasSrc, 'data-do'), ...collectAttrValues(dashSrc, 'data-do')])].sort();
    expect(dos.length).toBeGreaterThanOrEqual(40);
    for (const op of dos) {
      const handled = hasStringBranch(combined, op);
      expect(handled, `atlas-ui/atlas-dashboard missing handler for data-do="${op}"`).toBe(true);
    }
    // Async guard/lock in atlas-ui.ts
    expect(atlasSrc).toMatch(/function\s+run\(/);
    expect(atlasSrc).toMatch(/function\s+guard\(/);
  });

  it('verifies every declared data-oo-* action in original-order-ui.ts and data-cmd in prompt-ui.ts has a handler', () => {
    const ooSrc = readHost('original-order-ui.ts');
    for (const attr of ['data-oo-act', 'data-oo-cat', 'data-oo-err', 'data-oo-side']) {
      const vals = collectAttrValues(ooSrc, attr);
      for (const v of vals) {
        const camel = camelDataKey(attr.slice(5));
        const hasHandler =
          new RegExp(`dataset\\.${camel}\\s*===\\s*['"]${escapeRe(v)}['"]`).test(ooSrc) ||
          new RegExp(`\\[${attr}=["']${escapeRe(v)}["']\\]`).test(ooSrc);
        expect(hasHandler, `original-order-ui.ts missing handler for ${attr}="${v}"`).toBe(true);
      }
    }
    expect(ooSrc).toMatch(/if\s*\(saving\)\s*return/);

    const promptSrc = readHost('prompt-ui.ts');
    const cmds = collectAttrValues(promptSrc, 'data-cmd');
    expect(cmds).toEqual(expect.arrayContaining(['close', 'history', 'fill', 'reset', 'save', 'back', 'yes']));
    for (const c of cmds) {
      expect(promptSrc, `prompt-ui.ts missing binding for data-cmd="${c}"`).toMatch(
        new RegExp(`cmd\\(\\s*['"]${escapeRe(c)}['"]\\s*\\)`),
      );
    }
  });
});

// ===========================================================================
// 2. Runtime Verification: Lore Manager, Checkup, Workshop Validation, Bridge
// ===========================================================================

describe('M7 runtime DOM behavior: lore-manager.ts', () => {
  it('supports empty-state filter reset, embedded confirm modal (zero window.confirm), error card recovery, and anti-double-click save lock', async () => {
    const { body } = installMiniDom();
    const confirmSpy = vi.fn(() => {
      throw Error('window.confirm must never be invoked!');
    });
    vi.stubGlobal('window', { confirm: confirmSpy });

    let shouldFailLoad = false;
    let savedBookData: any = null;
    const bookData = {
      entries: {
        0: { uid: 1, comment: '[InitVar] 变量初始化', content: 'stat_data.hp = 100', key: [], constant: true, disable: false },
        1: { uid: 2, comment: '第一幕：街区遇袭', content: '敌方突袭北门街区。', key: ['北门'], constant: false, disable: false },
      },
    };
    const mockCtx: any = {
      characters: [{ name: '测试角色', avatar: 'test-card.png', data: { extensions: { world: '主世界书' } } }],
      characterId: 0,
      chatMetadata: {},
      loadWorldInfo: vi.fn(async (name: string) => {
        if (shouldFailLoad) throw new Error('HTTP 502 Bad Gateway');
        if (name === '主世界书') return structuredClone(bookData);
        return null;
      }),
      saveWorldInfo: vi.fn(async (_name: string, data: any) => {
        savedBookData = structuredClone(data);
      }),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    let resolveSave!: (v: { added: number; removed: number; total: number }) => void;
    const setLocalLoreDisables = vi.fn(
      () =>
        new Promise<{ added: number; removed: number; total: number }>((res) => {
          resolveSave = res;
        }),
    );

    const camp: any = {
      enabled: true,
      originalLine: [{ id: 'ev1', tick: 10, title: '第一幕', summary: '遇袭', timeNote: '顺位', source: '主世界书 · #2 · 第 1 段' }],
      worldSettings: { overrides: [] },
    };
    const host: any = {
      chatId: () => 'chat-lm-1',
      getCampaign: () => camp,
    };
    const engine: any = {
      pack: () => ({ pack: { sources: [] } }),
      setLocalLoreDisables,
    };

    const { openLoreManager } = await import('../../src/hosts/sillytavern/lore-manager');
    await openLoreManager(host, engine);

    const dlg = body.querySelector('#ce-lore-manager')!;
    expect(dlg).toBeTruthy();

    // 1. Empty state on unmatched filter + one-click clear-filters recovery
    const qInput = dlg.querySelector<MiniEl>('#ce-lm-q')!;
    qInput.value = '不存在的关键词XYZ';
    qInput.dispatchEvent('input');
    expect(dlg.querySelector('#ce-lm-list')!.innerHTML).toContain('ce-empty-state');
    const clearBtn = dlg.querySelector<MiniEl>('[data-lm="clear-filters"]')!;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    expect(qInput.value).toBe('');
    expect(dlg.querySelector('#ce-lm-list')!.innerHTML).toContain('第一幕：街区遇袭');

    // 2. Preset + anti-double-click save lock
    dlg.querySelector<MiniEl>('[data-preset="story_in_order"]')!.click();
    const saveBtn = dlg.querySelector<MiniEl>('[data-lm="save"]')!;
    expect(saveBtn.disabled).toBe(false);
    saveBtn.click();
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.textContent).toContain('正在保存');
    // Second rapid click while in-flight must be ignored
    saveBtn.dispatchEvent('click');
    expect(setLocalLoreDisables).toHaveBeenCalledTimes(1);
    resolveSave({ added: 1, removed: 0, total: 1 });
    await waitUntil(
      () => dlg.querySelector('#ce-lm-status')!.textContent.includes('原世界书文件 0 修改'),
      1500,
      'lore save status updated',
    );
    expect(dlg.querySelector('#ce-lm-status')!.textContent).toContain('原世界书文件 0 修改');

    // 3. Backup -> embedded confirm modal (no window.confirm!) -> confirm-write
    const writeBtn = dlg.querySelector<MiniEl>('[data-lm="write-source"]')!;
    dlg.querySelector<MiniEl>('[data-lm="backup-source"]')!.click();
    await waitUntil(() => !writeBtn.disabled, 1500, 'backup-source finishes and unlocks write-source');
    expect(writeBtn.disabled).toBe(false);
    writeBtn.click();
    expect(confirmSpy).not.toHaveBeenCalled();
    const confirmLayer = dlg.querySelector('#ce-lm-confirm')!;
    expect(confirmLayer.hidden).toBe(false);
    expect(confirmLayer.textContent).toContain('主世界书');
    expect(confirmLayer.textContent).toContain('共 1 条');
    // Cancel works cleanly
    dlg.querySelector<MiniEl>('[data-lm="confirm-cancel"]')!.click();
    expect(confirmLayer.hidden).toBe(true);
    expect(savedBookData).toBeNull();
    // Re-open and confirm write
    writeBtn.click();
    expect(confirmLayer.hidden).toBe(false);
    dlg.querySelector<MiniEl>('[data-lm="confirm-write"]')!.click();
    await waitUntil(
      () => savedBookData?.entries?.['1']?.disable === true && confirmLayer.hidden && !dlg.querySelector<MiniEl>('[data-lm="close"]')!.disabled,
      1500,
      'confirm-write applies source toggle and finishes reload',
    );
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(savedBookData?.entries?.['1']?.disable).toBe(true);

    // 4. Read failure preserves raw error classification (HTTP 502 -> server_5xx) and renders reload button
    shouldFailLoad = true;
    mockCtx.loadWorldInfo.mockClear();
    // Close and reopen to trigger failed loadData
    dlg.querySelector<MiniEl>('[data-lm="close"]')!.click();
    await openLoreManager(host, engine);
    const dlg2 = body.querySelector('#ce-lore-manager')!;
    expect(dlg2.querySelector('.ce-lm-body')).toBeTruthy();
    expect(dlg2.querySelector('#ce-lm-list')!.innerHTML).toContain('ce-err-card');
    expect(dlg2.querySelector('#ce-lm-list')!.innerHTML).toContain('data-err-kind="server_5xx"');
    expect(dlg2.querySelector('#ce-lm-list')!.innerHTML).toContain('ce-err-raw');
    expect(dlg2.querySelector('[data-lm="reload"]')).toBeTruthy();

    // Recover on clicking reload
    shouldFailLoad = false;
    dlg2.querySelector<MiniEl>('[data-lm="reload"]')!.click();
    await waitUntil(
      () => dlg2.querySelector('#ce-lm-list')!.innerHTML.includes('第一幕：街区遇袭'),
      1500,
      'reload recovers worldbook list',
    );
    expect(dlg2.querySelector('#ce-lm-list')!.innerHTML).toContain('第一幕：街区遇袭');
    dlg2.querySelector<MiniEl>('[data-lm="close"]')!.click();
  });
});

describe('M7 runtime DOM behavior: checkup-ui.ts', () => {
  it('renders highlighted all-pass banner when 6 checks pass, error card on read failure, and locks checkboxes/buttons during apply', async () => {
    const { body } = installMiniDom();
    const mockCtx: any = {
      characters: [{ name: '测试卡', avatar: 'card.png', data: { extensions: { world: '' } } }],
      characterId: 0,
      chat: [{ mes: '普通剧情正文，无多余标签。', is_user: false, is_system: false }],
      chatMetadata: {},
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const camp: any = {
      enabled: true,
      packHash: 'h1',
      worldSettings: { overrides: [] },
    };
    const host: any = {
      chatId: () => 'chat-ck-1',
      isGroup: () => false,
      getCampaign: () => camp,
      cardBridge: () => undefined,
    };
    let resolveIdentity!: () => void;
    const setPlayerIdentity = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveIdentity = res;
        }),
    );
    let candidateMatched = false;
    const engine: any = {
      playerIdentityView: () => ({
        sourceId: candidateMatched ? '' : 'p1',
        candidates: candidateMatched ? [{ id: 'p_doc', name: '博士', matched: true }] : [],
      }),
      pack: () => ({ pack: { entities: [{ id: 'e1' }, { id: 'e2' }], sources: [] } }),
      setPlayerIdentity,
      setLocalLoreDisables: vi.fn(async () => ({ added: 0, removed: 0, total: 0 })),
    };
    const settingsObj: any = { promptBook: {}, affinityTags: '' };
    const deps: any = {
      settings: () => settingsObj,
      saveSettings: vi.fn(),
      openBridge: vi.fn(),
      openLoreManager: vi.fn(),
      onSyncPack: vi.fn(),
      onChanged: vi.fn(),
    };

    const { openCheckup } = await import('../../src/hosts/sillytavern/checkup-ui');
    // Case 1: All 6 checks pass
    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('全部 6 项体检已通过');
    expect(dlg.querySelector('.ce-ck-all-ok')).toBeTruthy();

    // Case 2: Actionable issue + apply busy lock prevents double click
    candidateMatched = true;
    const applyBtn = dlg.querySelector<MiniEl>('[data-ck="apply"]')!;
    dlg.querySelector<MiniEl>('[data-ck="rescan"]')!.click();
    await waitUntil(() => !applyBtn.disabled && !!dlg.querySelector('[data-pick="player_identity"]'), 1500, 'checkup rescan enables apply');
    expect(applyBtn.disabled).toBe(false);
    applyBtn.click();
    expect(applyBtn.disabled).toBe(true);
    expect(applyBtn.textContent).toBe('正在应用修复…');
    const pickCb = dlg.querySelector<MiniEl>('[data-pick="player_identity"]')!;
    expect(pickCb.disabled).toBe(true);
    // Double-click ignored
    applyBtn.dispatchEvent('click');
    expect(setPlayerIdentity).toHaveBeenCalledTimes(1);
    candidateMatched = false;
    resolveIdentity();
    await waitUntil(
      () => dlg.querySelector('#ce-ck-list')!.innerHTML.includes('全部 6 项体检已通过') && !dlg.querySelector<MiniEl>('[data-ck="rescan"]')!.disabled,
      1500,
      'checkup apply completes and re-renders all-pass banner',
    );
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('全部 6 项体检已通过');

    // Case 3: Subsystem error (worldbook load failure) surfaces renderErrorCard instead of swallowing
    mockCtx.characters[0].data.extensions.world = '坏世界书';
    mockCtx.loadWorldInfo = vi.fn(async () => {
      throw new Error('Failed to fetch worldbook');
    });
    dlg.querySelector<MiniEl>('[data-ck="rescan"]')!.click();
    await waitUntil(
      () => dlg.querySelector('#ce-ck-list')!.innerHTML.includes('ce-err-card'),
      1500,
      'checkup rescan renders subsystem error card',
    );
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('ce-err-card');
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('data-err-kind="offline"');
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('部分世界书读取失败');
    dlg.querySelector<MiniEl>('[data-ck="close"]')!.click();
  });
});

describe('M7 runtime DOM behavior: card-ui.ts & workshop validation/errors', () => {
  it('enforces inline validation, empty states, and embedded reset confirmation in card-ui.ts', async () => {
    const { body } = installMiniDom();
    const mockCtx: any = {
      characters: [{ name: '测试角色', avatar: 'hero.png' }],
      characterId: 0,
      chat: [{ mes: '纯文本回复，暂无变量。', swipe_id: 0, swipes: ['纯文本回复，暂无变量。'] }],
      getCurrentChatId: () => 'chat-bridge-1',
      saveSettingsDebounced: vi.fn(),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });
    const host: any = { chatId: () => 'chat-bridge-1' };
    const engine: any = { isBusy: () => false, status: { phase: 'idle' } };
    const stSettings: any = { cardBridges: {} };

    const { openCardBridge } = await import('../../src/hosts/sillytavern/card-ui');
    openCardBridge(host, engine, () => stSettings, vi.fn());
    const dlg = body.querySelector('#ce-bridge')!;

    // Empty state for zero detected variables (uses distinct data-do="rescan", keeping header data-do="refresh" unique)
    expect(dlg.querySelector('#cb-list')!.innerHTML).toContain('ce-empty-state');
    expect(dlg.querySelectorAll('[data-do="refresh"]').length).toBe(1);
    expect(dlg.querySelector('[data-do="rescan"]')).toBeTruthy();

    // Invalid tag triggers inline setFieldError
    const tagInput = dlg.querySelector<MiniEl>('#cb-tag')!;
    tagInput.value = '<silu>';
    dlg.querySelector<MiniEl>('[data-do="detect"]')!.click();
    expect(tagInput.classList.contains('ce-field-invalid')).toBe(true);
    expect(tagInput.getAttribute('aria-invalid')).toBe('true');

    // Invalid path triggers inline setFieldError
    const pathInput = dlg.querySelector<MiniEl>('#cb-path')!;
    pathInput.value = 'no-leading-slash';
    dlg.querySelector<MiniEl>('[data-do="manual"]')!.click();
    expect(pathInput.classList.contains('ce-field-invalid')).toBe(true);

    // Valid path adds field -> unsaved draft -> reset opens confirmation layer
    pathInput.value = '/主角/体力';
    dlg.querySelector<MiniEl>('[data-do="manual"]')!.click();
    expect(pathInput.classList.contains('ce-field-invalid')).toBe(false);
    expect(dlg.querySelector('#cb-count')!.textContent).toBe('1 / 24');

    dlg.querySelector<MiniEl>('[data-do="reset"]')!.click();
    const resetLayer = dlg.querySelector('.cb-reset-layer')!;
    expect(resetLayer.hidden).toBe(false);
    dlg.querySelector<MiniEl>('[data-do="reset-cancel"]')!.click();
    expect(resetLayer.hidden).toBe(true);
    expect(dlg.querySelector('#cb-count')!.textContent).toBe('1 / 24');

    dlg.querySelector<MiniEl>('[data-do="reset"]')!.click();
    dlg.querySelector<MiniEl>('[data-do="reset-confirm"]')!.click();
    expect(resetLayer.hidden).toBe(true);
    expect(dlg.querySelector('#cb-count')!.textContent).toBe('0 / 24');

    dlg.querySelector<MiniEl>('[data-do="close"]')!.click();
  });

  it('validates workshop manual fields and renders structured error cards for all 6 API failure types', () => {
    expect(validateWorkshopField('assets', '操作', '资产', '', '{not json')).toContain('JSON');
    expect(validateWorkshopField('assets', '操作', '资产', '', '{"a":1}')).toContain('JSON 数组');
    expect(validateWorkshopField('local_prompt', '本局方案与标签', '提示词', '{}', '[1,2]')).toContain('JSON 对象');
    expect(validateWorkshopField('worldbook', '本局静默屏蔽', '世界书', '', 'story_and_conflict')).toBe('');
    expect(validateWorkshopField('worldbook', '本局静默屏蔽', '世界书', '', 'bad_preset')).toContain('格式无效');
    expect(validateWorkshopField('m1', '原文', '聊天', 'abc', 'x'.repeat(32001))).toContain('32,000');
    expect(validateWorkshopField('settings', 'maxRepairs', '设置', '2', '2')).toContain('一致');
    expect(validateWorkshopField('settings', 'maxRepairs', '设置', '2', '3')).toBe('');

    const fakeKey = 'sk-' + 'secret1234567890';
    const cases: Array<[string, string]> = [
      ['HTTP 401 Invalid API Key ' + fakeKey, 'api_key'],
      ['HTTP 402 Insufficient Balance', 'quota'],
      ['HTTP 429 Too Many Requests', 'rate_limit'],
      ['Request timed out after 60s', 'timeout'],
      ['TypeError: Failed to fetch', 'offline'],
      ['HTTP 502 Bad Gateway', 'server_5xx'],
    ];
    for (const [msg, expectedKind] of cases) {
      const fe = classifyError(new Error(msg));
      expect(fe.kind).toBe(expectedKind);
      const html = renderErrorCard(new Error(msg), {
        titlePrefix: 'AI 提问未完成',
        actions: [{ label: '重试提问', attr: 'data-act="retryAsk"', primary: true }],
      });
      expect(html).toContain('ce-err-card');
      expect(html).toContain('<details class="ce-err-raw">');
      expect(html).not.toContain(fakeKey);
    }
  });
});
