import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TASK_PRESET_GROUPS,
  TASK_PRESET_GROUP_LABELS,
  TASK_PRESET_MAX_CHARS,
  TASK_PRESET_MAX_FILE_BYTES,
  TASK_PRESET_WARN_CHARS,
  defaultTaskPrePrompt,
  type TaskPrePromptSettings,
} from '../../src/hosts/sillytavern/task-preset';
import {
  leaveTaskPreset,
  openTaskPresetDialog,
  taskPresetSummary,
  type TaskPresetDialogHost,
} from '../../src/hosts/sillytavern/task-preset-ui';
import { ROOT } from './helpers';

const HOST_DIR = join(ROOT, 'src', 'hosts', 'sillytavern');
const readHost = (name: string) => readFileSync(join(HOST_DIR, name), 'utf8');

// Synthetic test secret constructed by concatenation (0 raw secret literals in source).
const SYNTH_SK = ['sk', 'm22ui', 'synthetic1234567890'].join('-');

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

// ---------------------------------------------------------------------------
// Minimal DOM harness (aligned with m20-vector-ui.test.ts)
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

interface MiniFile {
  name: string;
  size: number;
  text: () => Promise<string>;
}

class MiniEl {
  tagName: string;
  id = '';
  type = '';
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  isConnected = true;
  files: MiniFile[] | null = null;
  clickCount = 0;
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
  showModal?: () => void;
  close?: () => void;
  private _text = '';
  private _rawHtml = '';

  constructor(tag: string, opts?: { withModalApi?: boolean }) {
    this.tagName = tag.toUpperCase();
    if (opts?.withModalApi !== false) {
      this.showModal = () => {
        this.open = true;
        this.attrs.set('open', '');
      };
      this.close = () => {
        this.open = false;
        this.attrs.delete('open');
        this.onclose?.();
      };
    }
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
    else if (k === 'open') this.open = true;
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
    if (k === 'checked') this.checked = false;
    if (k === 'open') this.open = false;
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

  dispatchEvent(evName: string, target: MiniEl = this, extra?: Record<string, unknown>) {
    const ev: Record<string, unknown> = {
      type: evName,
      target,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      ...(extra ?? {}),
    };
    let cur: MiniEl | null = target;
    while (cur) {
      if (evName === 'click') cur.onclick?.(ev);
      if (evName === 'change') cur.onchange?.(ev);
      if (evName === 'input') cur.oninput?.(ev);
      for (const fn of [...(cur.listeners.get(evName) ?? [])]) fn(ev);
      cur = cur.parentElement;
    }
    return ev;
  }

  click() {
    if (this.disabled) return;
    this.clickCount++;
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

function installMiniDom(opts?: { withModalApi?: boolean }) {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const doc = {
    head,
    body,
    createElement: (tag: string) => new MiniEl(tag, opts),
    getElementById: (id: string) => head.querySelector(`#${id}`) ?? body.querySelector(`#${id}`),
    querySelector: (sel: string) => body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
  };

  const confirmSpy = vi.fn(() => {
    throw new Error('window.confirm must never be invoked!');
  });
  const alertSpy = vi.fn(() => {
    throw new Error('window.alert must never be invoked!');
  });
  const promptSpy = vi.fn(() => {
    throw new Error('window.prompt must never be invoked!');
  });

  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { confirm: confirmSpy, alert: alertSpy, prompt: promptSpy });
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('alert', alertSpy);
  vi.stubGlobal('prompt', promptSpy);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);

  return { doc, head, body, confirmSpy, alertSpy, promptSpy };
}

function makeHost(initial?: Partial<TaskPrePromptSettings>) {
  let state: TaskPrePromptSettings = {
    ...defaultTaskPrePrompt(),
    ...(initial ?? {}),
  };
  const write = vi.fn((next: TaskPrePromptSettings) => {
    state = structuredClone(next);
  });
  const host: TaskPresetDialogHost = {
    read: () => structuredClone(state),
    write,
  };
  return { host, write, getState: () => state };
}

function makeFakeFile(name: string, content: string, size?: number): MiniFile {
  return {
    name,
    size: size ?? new TextEncoder().encode(content).byteLength,
    text: async () => content,
  };
}

async function waitUntil(
  pred: () => boolean,
  timeoutMs = 1500,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  if (!pred()) {
    throw new Error(`waitUntil timed out after ${timeoutMs}ms waiting for: ${label}`);
  }
}

afterEach(() => {
  leaveTaskPreset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. Static Safety, Boundary & Binding Audit
// ===========================================================================

describe('M22 task-preset-ui.ts static safety & binding audit', () => {
  it('contains zero native confirm/alert/prompt calls, zero eval/Function, and obeys core boundary', () => {
    const src = readHost('task-preset-ui.ts');
    expect(src).not.toMatch(/\b(?:window|globalThis)\.(?:confirm|alert|prompt)\s*\(/);
    expect(src).not.toMatch(/(?<![.\w])(?:confirm|alert|prompt)\s*\(/);
    expect(src).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
    expect(src).not.toMatch(/from\s+['"]\.\.\/\.\.\/core\/.+['"]/);
  });

  it('has an explicit handler branch for every declared data-tp="..." action', () => {
    const src = readHost('task-preset-ui.ts');
    const actions = collectAttrValues(src, 'data-tp');
    expect(actions).toEqual(
      expect.arrayContaining([
        'close',
        'import-json',
        'select-safe',
        'select-none',
        'apply-import',
        'cancel-import',
        'clear-start',
        'clear-confirm',
        'clear-cancel',
        'save',
      ]),
    );
    for (const act of actions) {
      expect(src, `task-preset-ui.ts missing handler for data-tp="${act}"`).toMatch(
        new RegExp(`act\\s*===\\s*['"]${escapeRe(act)}['"]`),
      );
    }
  });
});

// ===========================================================================
// 2. taskPresetSummary() Contract
// ===========================================================================

describe('M22 taskPresetSummary()', () => {
  it('returns disabled default summary when missing, OFF, or whitespace-only', () => {
    expect(taskPresetSummary()).toEqual({ enabled: false, text: '已关闭（默认）' });
    expect(taskPresetSummary(null)).toEqual({ enabled: false, text: '已关闭（默认）' });
    expect(taskPresetSummary(defaultTaskPrePrompt())).toEqual({
      enabled: false,
      text: '已关闭（默认）',
    });
    expect(
      taskPresetSummary({
        enabled: false,
        text: 'Analytical framing.',
        scope: 'all',
        groups: [...TASK_PRESET_GROUPS],
      }),
    ).toEqual({ enabled: false, text: '已关闭（默认）' });
    expect(
      taskPresetSummary({
        enabled: true,
        text: '   \n\t  ',
        scope: 'all',
        groups: [...TASK_PRESET_GROUPS],
      }),
    ).toEqual({ enabled: false, text: '已关闭（默认）' });
  });

  it('returns enabled summary with char count for scope="all" and scope="selected"', () => {
    expect(
      taskPresetSummary({
        enabled: true,
        text: '保持冷静客观分析。',
        scope: 'all',
        groups: [...TASK_PRESET_GROUPS],
      }),
    ).toEqual({
      enabled: true,
      text: '已开启 · 9 字 · 全部后台任务',
    });

    expect(
      taskPresetSummary({
        enabled: true,
        text: '专注人物动机推演。',
        scope: 'selected',
        groups: ['mind', 'living_world'],
      }),
    ).toEqual({
      enabled: true,
      text: '已开启 · 9 字 · 2 类任务',
    });
  });
});

// ===========================================================================
// 3. Runtime MiniDOM Verification
// ===========================================================================

describe('M22 task-preset-ui.ts runtime DOM behavior', () => {
  it('opens singleton #ce-task-preset, switches all <-> selected 6 groups, sanitizes & writes on save', () => {
    const { body } = installMiniDom();
    const { host, write, getState } = makeHost();

    openTaskPresetDialog(host);
    // Duplicate open must not mount a second dialog.
    openTaskPresetDialog(host);
    expect(body.querySelectorAll('#ce-task-preset')).toHaveLength(1);

    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    expect(dlg.classList.contains('ce-dialog')).toBe(true);
    expect(dlg.classList.contains('ce-task-preset-dialog')).toBe(true);
    expect(dlg.open).toBe(true);
    expect(dlg.textContent).toContain('后台分析前置预设');
    expect(dlg.querySelector('.tp-safety-badge')?.textContent).toContain(
      '仅后台分析 · 不改正文 · JSON 协议与 SHAPE 约束始终置底优先',
    );

    const enabledInput = dlg.querySelector<MiniEl>('#tp-enabled')!;
    const scopeAll = dlg.querySelector<MiniEl>('#tp-scope-all')!;
    const scopeSelected = dlg.querySelector<MiniEl>('#tp-scope-selected')!;
    const groupsBox = dlg.querySelector<MiniEl>('.tp-groups')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;
    const charCount = dlg.querySelector<MiniEl>('#tp-char-count')!;

    expect(enabledInput.checked).toBe(false);
    expect(scopeAll.checked).toBe(true);
    expect(scopeSelected.checked).toBe(false);
    expect(groupsBox.hidden).toBe(true);
    expect(charCount.textContent).toBe('0 / 12,000 字');

    // All 6 task groups exist with TASK_PRESET_GROUP_LABELS labels & hints.
    const groupInputs = dlg.querySelectorAll<MiniEl>('input[data-tp-group]');
    expect(groupInputs.map((g) => g.dataset.tpGroup)).toEqual([...TASK_PRESET_GROUPS]);
    for (const g of TASK_PRESET_GROUPS) {
      expect(groupsBox.textContent).toContain(TASK_PRESET_GROUP_LABELS[g].label);
      expect(groupsBox.textContent).toContain(TASK_PRESET_GROUP_LABELS[g].hint);
    }

    // Switch scope: all -> selected -> all -> selected.
    scopeSelected.checked = true;
    scopeSelected.dispatchEvent('change');
    expect(groupsBox.hidden).toBe(false);
    expect(scopeAll.checked).toBe(false);

    scopeAll.checked = true;
    scopeAll.dispatchEvent('change');
    expect(groupsBox.hidden).toBe(true);
    expect(scopeSelected.checked).toBe(false);

    scopeSelected.checked = true;
    scopeSelected.dispatchEvent('change');
    expect(groupsBox.hidden).toBe(false);

    // Keep only 'review' and 'mind' checked.
    for (const box of groupInputs) {
      const keep = box.dataset.tpGroup === 'review' || box.dataset.tpGroup === 'mind';
      box.checked = keep;
      box.dispatchEvent('change');
    }

    // Enable and type text containing script + ST macro (sanitized on save).
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');
    textInput.value = '<script>evil()</script>保持客观严谨分析。{{user}}';
    textInput.dispatchEvent('input');
    expect(charCount.textContent).toBe(`${textInput.value.length} / 12,000 字`);

    // Save writes normalized sanitized settings and closes dialog.
    dlg.querySelector<MiniEl>('[data-tp="save"]')!.click();
    expect(write).toHaveBeenCalledTimes(1);
    expect(getState()).toEqual({
      enabled: true,
      text: '保持客观严谨分析。',
      scope: 'selected',
      groups: ['review', 'mind'],
    });
    expect(body.querySelector('#ce-task-preset')).toBeNull();
  });

  it('falls back to setAttribute("open", "") when dialog.showModal is absent', () => {
    const { body } = installMiniDom({ withModalApi: false });
    const { host } = makeHost();

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    expect(dlg.open).toBe(true);
    expect(dlg.hasAttribute('open')).toBe(true);

    leaveTaskPreset();
    expect(body.querySelector('#ce-task-preset')).toBeNull();
  });

  it('imports synthetic ST .json preset, marks risky entries unchecked with .tp-risk-badge, supports select-safe / select-none / apply-import & char counter', async () => {
    const { body } = installMiniDom();
    const { host, write, getState } = makeHost();

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    const importBtn = dlg.querySelector<MiniEl>('[data-tp="import-json"]')!;
    const fileInput = dlg.querySelector<MiniEl>('#tp-file')!;
    const previewEl = dlg.querySelector<MiniEl>('#tp-import-preview')!;
    const summaryEl = dlg.querySelector<MiniEl>('#tp-import-summary')!;
    const sourceBadge = dlg.querySelector<MiniEl>('#tp-source-badge')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;
    const charCount = dlg.querySelector<MiniEl>('#tp-char-count')!;
    const statusEl = dlg.querySelector<MiniEl>('#tp-status')!;

    expect(previewEl.hidden).toBe(true);
    expect(sourceBadge.hidden).toBe(true);

    // Clicking import button clicks hidden file input.
    importBtn.click();
    expect(fileInput.clickCount).toBe(1);

    const syntheticPreset = {
      name: 'Analytical Framing Preset',
      extensions: { customPlugin: true },
      api_key: SYNTH_SK,
      prompts: [
        { identifier: 'chatHistory', name: 'Chat History', marker: true, role: 'system', content: '' },
        {
          identifier: 'safe_main',
          name: '冷静叙事分析',
          role: 'system',
          content: '请用客观、克制、重证据的文学分析口吻评估剧情脉络。',
        },
        {
          identifier: 'disabled_safe',
          name: '备选简洁模式',
          role: 'system',
          content: '优先使用简短句子总结。',
        },
        {
          identifier: 'risky_prose',
          name: '正文扩写要求',
          role: 'system',
          content: '正文不少于 2000 字，禁止输出 JSON，使用 <story_scene> 包裹。',
        },
        {
          identifier: 'risky_tool',
          name: '强制工具规则',
          role: 'system',
          content: 'You must always call tool via tool_calls before replying.',
        },
        {
          identifier: 'risky_macro',
          name: '高占比宏条目',
          role: 'system',
          content:
            '{{// very long macro comment dominating almost the entire prompt body content here}} Stay brief.',
        },
      ],
      prompt_order: [
        {
          character_id: 100001,
          order: [
            { identifier: 'chatHistory', enabled: true },
            { identifier: 'safe_main', enabled: true },
            { identifier: 'disabled_safe', enabled: false },
            { identifier: 'risky_prose', enabled: true },
            { identifier: 'risky_tool', enabled: true },
            { identifier: 'risky_macro', enabled: true },
          ],
        },
      ],
    };

    fileInput.files = [makeFakeFile('analytical-preset.json', JSON.stringify(syntheticPreset))];
    fileInput.dispatchEvent('change');

    await waitUntil(() => !previewEl.hidden, 1500, 'import preview visible');

    expect(summaryEl.textContent).toContain('analytical-preset.json');
    expect(summaryEl.textContent).toContain('5 条');
    expect(summaryEl.textContent).toContain('已忽略');

    // Marker entry is omitted; 5 entries rendered.
    const entryRows = dlg.querySelectorAll<MiniEl>('.tp-entry-row');
    expect(entryRows).toHaveLength(5);
    expect(dlg.querySelector('input[data-tp-entry="chatHistory"]')).toBeNull();

    const safeBox = dlg.querySelector<MiniEl>('input[data-tp-entry="safe_main"]')!;
    const disabledBox = dlg.querySelector<MiniEl>('input[data-tp-entry="disabled_safe"]')!;
    const proseBox = dlg.querySelector<MiniEl>('input[data-tp-entry="risky_prose"]')!;
    const toolBox = dlg.querySelector<MiniEl>('input[data-tp-entry="risky_tool"]')!;
    const macroBox = dlg.querySelector<MiniEl>('input[data-tp-entry="risky_macro"]')!;

    // Only safe enabled entry is checked by default; disabled & risky entries are UNCHECKED.
    expect(safeBox.checked).toBe(true);
    expect(disabledBox.checked).toBe(false);
    expect(proseBox.checked).toBe(false);
    expect(toolBox.checked).toBe(false);
    expect(macroBox.checked).toBe(false);

    // Disabled entry shows 预设未启用 pill; risky entries have .is-risky and .tp-risk-badge.
    expect(disabledBox.closest<MiniEl>('.tp-entry-row')!.textContent).toContain('预设未启用');
    const proseRow = proseBox.closest<MiniEl>('.tp-entry-row')!;
    const toolRow = toolBox.closest<MiniEl>('.tp-entry-row')!;
    const macroRow = macroBox.closest<MiniEl>('.tp-entry-row')!;
    expect(proseRow.classList.contains('is-risky')).toBe(true);
    expect(proseRow.querySelector('.tp-risk-badge')?.textContent).toContain('正文/面板/禁JSON指令');
    expect(toolRow.classList.contains('is-risky')).toBe(true);
    expect(toolRow.querySelector('.tp-risk-badge')?.textContent).toContain('强制工具调用');
    expect(macroRow.classList.contains('is-risky')).toBe(true);
    expect(macroRow.querySelector('.tp-risk-badge')?.textContent).toContain('宏指令占比过高');

    // select-none unchecks everything.
    dlg.querySelector<MiniEl>('[data-tp="select-none"]')!.click();
    expect([safeBox, disabledBox, proseBox, toolBox, macroBox].every((b) => !b.checked)).toBe(
      true,
    );

    // select-safe re-checks safe enabled defaults and keeps risky & disabled unchecked.
    dlg.querySelector<MiniEl>('[data-tp="select-safe"]')!.click();
    expect(safeBox.checked).toBe(true);
    expect(disabledBox.checked).toBe(false);
    expect(proseBox.checked).toBe(false);
    expect(toolBox.checked).toBe(false);
    expect(macroBox.checked).toBe(false);

    // apply-import populates #tp-text, updates char counter & source badge, hides preview & updates status.
    dlg.querySelector<MiniEl>('[data-tp="apply-import"]')!.click();
    expect(previewEl.hidden).toBe(true);
    expect(textInput.value).toBe('请用客观、克制、重证据的文学分析口吻评估剧情脉络。');
    expect(charCount.textContent).toBe(`${textInput.value.length} / 12,000 字`);
    expect(sourceBadge.hidden).toBe(false);
    expect(sourceBadge.textContent).toContain('analytical-preset.json');
    expect(statusEl.textContent).toContain('analytical-preset.json');
    // Import alone does NOT persist until Save is clicked.
    expect(write).not.toHaveBeenCalled();

    // Toggle ON and save persists sourceName + text cleanly.
    const enabledInput = dlg.querySelector<MiniEl>('#tp-enabled')!;
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');
    dlg.querySelector<MiniEl>('[data-tp="save"]')!.click();
    expect(write).toHaveBeenCalledTimes(1);
    expect(getState()).toMatchObject({
      enabled: true,
      text: '请用客观、克制、重证据的文学分析口吻评估剧情脉络。',
      scope: 'all',
      sourceName: 'analytical-preset.json',
    });
  });

  it('shows inline #tp-error for invalid JSON, WorldInfo, and oversized files without mutating state', async () => {
    const { body } = installMiniDom();
    const { host, write } = makeHost({
      enabled: true,
      text: '原有合法前置文本。',
      sourceName: 'kept.json',
    });

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    const fileInput = dlg.querySelector<MiniEl>('#tp-file')!;
    const errorEl = dlg.querySelector<MiniEl>('#tp-error')!;
    const previewEl = dlg.querySelector<MiniEl>('#tp-import-preview')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;
    const sourceBadge = dlg.querySelector<MiniEl>('#tp-source-badge')!;

    // 1. Invalid JSON
    fileInput.files = [makeFakeFile('broken.json', '{not-valid-json')];
    fileInput.dispatchEvent('change');
    await waitUntil(() => !errorEl.hidden && errorEl.textContent.includes('JSON 解析失败'), 1500, 'invalid json error');
    expect(previewEl.hidden).toBe(true);
    expect(textInput.value).toBe('原有合法前置文本。');
    expect(sourceBadge.textContent).toContain('kept.json');
    expect(write).not.toHaveBeenCalled();

    // 2. WorldInfo file
    fileInput.files = [
      makeFakeFile('worldbook.json', JSON.stringify({ entries: { '0': { content: 'lore' } } })),
    ];
    fileInput.dispatchEvent('change');
    await waitUntil(() => !errorEl.hidden && errorEl.textContent.includes('世界书'), 1500, 'worldinfo error');
    expect(previewEl.hidden).toBe(true);
    expect(textInput.value).toBe('原有合法前置文本。');
    expect(sourceBadge.textContent).toContain('kept.json');
    expect(write).not.toHaveBeenCalled();

    // 3. Oversized file (> 2 MiB)
    fileInput.files = [makeFakeFile('huge.json', '{}', TASK_PRESET_MAX_FILE_BYTES + 1024)];
    fileInput.dispatchEvent('change');
    expect(errorEl.hidden).toBe(false);
    expect(errorEl.textContent).toContain('2 MB');
    expect(previewEl.hidden).toBe(true);
    expect(textInput.value).toBe('原有合法前置文本。');
    expect(write).not.toHaveBeenCalled();
  });

  it('blocks save on credential text and >12,000 chars via inline #tp-error, and marks .is-warn/.is-over on counter', () => {
    const { body } = installMiniDom();
    const { host, write } = makeHost();

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    const enabledInput = dlg.querySelector<MiniEl>('#tp-enabled')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;
    const charCount = dlg.querySelector<MiniEl>('#tp-char-count')!;
    const errorEl = dlg.querySelector<MiniEl>('#tp-error')!;
    const statusEl = dlg.querySelector<MiniEl>('#tp-status')!;
    const saveBtn = dlg.querySelector<MiniEl>('[data-tp="save"]')!;

    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    // 1. Synthetic credential blocks host.write and keeps dialog open.
    textInput.value = `分析时附带测试凭据 ${SYNTH_SK}`;
    textInput.dispatchEvent('input');
    saveBtn.click();

    expect(write).not.toHaveBeenCalled();
    expect(body.querySelector('#ce-task-preset')).toBe(dlg);
    expect(errorEl.hidden).toBe(false);
    expect(errorEl.textContent).toContain('检测到疑似 API 密钥或凭据');
    expect(textInput.classList.contains('ce-field-invalid')).toBe(true);
    expect(textInput.getAttribute('aria-invalid')).toBe('true');

    // 2. Over 12,000 chars sets .is-over and blocks save.
    textInput.value = '字'.repeat(TASK_PRESET_MAX_CHARS + 5);
    textInput.dispatchEvent('input');
    expect(charCount.classList.contains('is-over')).toBe(true);
    expect(charCount.classList.contains('is-warn')).toBe(false);
    expect(errorEl.hidden).toBe(true);

    saveBtn.click();
    expect(write).not.toHaveBeenCalled();
    expect(body.querySelector('#ce-task-preset')).toBe(dlg);
    expect(errorEl.hidden).toBe(false);
    expect(errorEl.textContent).toContain(String(TASK_PRESET_MAX_CHARS));

    // 3. Over 4,000 chars sets .is-warn, allows save with soft warning in #tp-status, and closes cleanly.
    textInput.value = '文'.repeat(TASK_PRESET_WARN_CHARS + 20);
    textInput.dispatchEvent('input');
    expect(charCount.classList.contains('is-warn')).toBe(true);
    expect(charCount.classList.contains('is-over')).toBe(false);

    saveBtn.click();
    expect(write).toHaveBeenCalledTimes(1);
    expect(statusEl.textContent).toContain(String(TASK_PRESET_WARN_CHARS));
    expect(body.querySelector('#ce-task-preset')).toBeNull();
  });

  it('handles 2-step inline reset (0 native confirm), Escape hierarchy (confirm -> preview -> dialog), backdrop close & leaveTaskPreset()', async () => {
    const { body, confirmSpy, alertSpy, promptSpy } = installMiniDom();
    const { host, write, getState } = makeHost({
      enabled: true,
      text: '已有后台前置规则。',
      scope: 'selected',
      groups: ['review', 'copilot'],
      sourceName: 'origin.json',
    });

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    const clearStartBtn = dlg.querySelector<MiniEl>('[data-tp="clear-start"]')!;
    const clearConfirmBox = dlg.querySelector<MiniEl>('#tp-clear-confirm')!;
    const clearCancelBtn = dlg.querySelector<MiniEl>('[data-tp="clear-cancel"]')!;
    const clearConfirmBtn = dlg.querySelector<MiniEl>('[data-tp="clear-confirm"]')!;
    const enabledInput = dlg.querySelector<MiniEl>('#tp-enabled')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;
    const sourceBadge = dlg.querySelector<MiniEl>('#tp-source-badge')!;
    const statusEl = dlg.querySelector<MiniEl>('#tp-status')!;
    const fileInput = dlg.querySelector<MiniEl>('#tp-file')!;
    const previewEl = dlg.querySelector<MiniEl>('#tp-import-preview')!;

    // 1. clear-start -> clear-cancel preserves everything (0 native dialogs).
    expect(clearConfirmBox.hidden).toBe(true);
    clearStartBtn.click();
    expect(clearConfirmBox.hidden).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();

    clearCancelBtn.click();
    expect(clearConfirmBox.hidden).toBe(true);
    expect(write).not.toHaveBeenCalled();
    expect(textInput.value).toBe('已有后台前置规则。');
    expect(enabledInput.checked).toBe(true);

    // 2. Escape hierarchy: open BOTH import preview and clear confirm;
    //    1st Esc dismisses clear-confirm, 2nd Esc dismisses import-preview, 3rd Esc closes dialog!
    const validMiniPreset = {
      name: 'Mini Preset',
      prompts: [{ identifier: 'p1', name: 'Rule 1', role: 'system', content: 'Keep factual.' }],
    };
    fileInput.files = [makeFakeFile('mini.json', JSON.stringify(validMiniPreset))];
    fileInput.dispatchEvent('change');
    await waitUntil(() => !previewEl.hidden, 1500, 'preview visible for Esc hierarchy test');

    clearStartBtn.click();
    expect(clearConfirmBox.hidden).toBe(false);
    expect(previewEl.hidden).toBe(false);

    // 1st Escape (via keydown): hides #tp-clear-confirm only.
    const escEv1 = dlg.dispatchEvent('keydown', dlg, { key: 'Escape' });
    expect(escEv1.defaultPrevented).toBe(true);
    expect(clearConfirmBox.hidden).toBe(true);
    expect(previewEl.hidden).toBe(false);
    expect(body.querySelector('#ce-task-preset')).toBe(dlg);

    // Wait a microtask so keydown-dedupe guard resets, then 2nd Escape (via oncancel): hides #tp-import-preview only.
    await Promise.resolve();
    let cancelPrevented = false;
    dlg.oncancel?.({
      preventDefault() {
        cancelPrevented = true;
      },
    });
    expect(cancelPrevented).toBe(true);
    expect(previewEl.hidden).toBe(true);
    expect(body.querySelector('#ce-task-preset')).toBe(dlg);

    // 3. clear-start -> clear-confirm resets to default OFF and calls host.write(defaultTaskPrePrompt()).
    clearStartBtn.click();
    expect(clearConfirmBox.hidden).toBe(false);
    clearConfirmBtn.click();

    expect(clearConfirmBox.hidden).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(getState()).toEqual(defaultTaskPrePrompt());
    expect(enabledInput.checked).toBe(false);
    expect(textInput.value).toBe('');
    expect(sourceBadge.hidden).toBe(true);
    expect(statusEl.textContent).toBe('已清空并恢复默认关闭');

    // 4. Escape when neither confirm nor preview is visible closes dialog cleanly.
    dlg.oncancel?.({ preventDefault() {} });
    expect(body.querySelector('#ce-task-preset')).toBeNull();

    // 5. Backdrop click closes dialog without writing.
    write.mockClear();
    openTaskPresetDialog(host);
    const dlg2 = body.querySelector<MiniEl>('#ce-task-preset')!;
    dlg2.dispatchEvent('click', dlg2);
    expect(body.querySelector('#ce-task-preset')).toBeNull();
    expect(write).not.toHaveBeenCalled();

    // 6. leaveTaskPreset() removes open dialog cleanly and is idempotent.
    openTaskPresetDialog(host);
    expect(body.querySelector('#ce-task-preset')).not.toBeNull();
    leaveTaskPreset();
    expect(body.querySelector('#ce-task-preset')).toBeNull();
    leaveTaskPreset();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('guards apply-import with 0 checked items, supports cancel-import without mutating text, and closes via header/footer close buttons', async () => {
    const { body } = installMiniDom();
    const { host, write } = makeHost({
      enabled: false,
      text: '保留原始草稿。',
    });

    openTaskPresetDialog(host);
    const dlg = body.querySelector<MiniEl>('#ce-task-preset')!;
    const fileInput = dlg.querySelector<MiniEl>('#tp-file')!;
    const previewEl = dlg.querySelector<MiniEl>('#tp-import-preview')!;
    const errorEl = dlg.querySelector<MiniEl>('#tp-error')!;
    const textInput = dlg.querySelector<MiniEl>('#tp-text')!;

    fileInput.files = [
      makeFakeFile(
        'two-items.json',
        JSON.stringify({
          prompts: [{ identifier: 'a', name: 'A', role: 'system', content: 'New text A.' }],
        }),
      ),
    ];
    fileInput.dispatchEvent('change');
    await waitUntil(() => !previewEl.hidden, 1500, 'preview visible');

    // Uncheck all -> apply-import shows inline error and preserves existing textarea.
    dlg.querySelector<MiniEl>('[data-tp="select-none"]')!.click();
    dlg.querySelector<MiniEl>('[data-tp="apply-import"]')!.click();
    expect(previewEl.hidden).toBe(false);
    expect(errorEl.hidden).toBe(false);
    expect(errorEl.textContent).toContain('请至少勾选 1 条');
    expect(textInput.value).toBe('保留原始草稿。');

    // cancel-import hides preview, clears error, and leaves textarea untouched.
    dlg.querySelector<MiniEl>('[data-tp="cancel-import"]')!.click();
    expect(previewEl.hidden).toBe(true);
    expect(errorEl.hidden).toBe(true);
    expect(textInput.value).toBe('保留原始草稿。');

    // Header close button closes without saving.
    dlg.querySelector<MiniEl>('.tp-close[data-tp="close"]')!.click();
    expect(body.querySelector('#ce-task-preset')).toBeNull();
    expect(write).not.toHaveBeenCalled();

    // Footer cancel button also closes without saving.
    openTaskPresetDialog(host);
    const dlg2 = body.querySelector<MiniEl>('#ce-task-preset')!;
    dlg2.querySelector<MiniEl>('.tp-footer [data-tp="close"]')!.click();
    expect(body.querySelector('#ce-task-preset')).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});
