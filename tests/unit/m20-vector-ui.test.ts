import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WorldIndex,
  type CampaignData,
  type CanonEngine,
  type LedgerRecord,
} from '../../src/core';
import { validatePack, type LoadedPack } from '../../src/core/domain/pack';
import { applyRecord, emptyState } from '../../src/core/domain/reducer';
import type { CanonPack, Occurrence } from '../../src/core/domain/types';
import { ST_DEFAULTS, type StSettings } from '../../src/hosts/sillytavern/settings';
import type { StHost } from '../../src/hosts/sillytavern/st';
import {
  EMBED_SECRET_PREFIX,
  VECTOR_PRESETS,
  clearEmbedApiKey,
  readEmbedApiKey,
} from '../../src/hosts/sillytavern/vector-config';
import {
  cancelVectorRecallActivity,
  runStandaloneSemanticRecall,
} from '../../src/hosts/sillytavern/vector-recall';
import {
  leaveVectorRecall,
  openVectorRecallDialog,
  type VectorRecallDialogDeps,
} from '../../src/hosts/sillytavern/vector-recall-ui';
import { VectorStore } from '../../src/hosts/sillytavern/vector-store';
import { demoRaw, ordinary, ROOT, T } from './helpers';

const HOST_DIR = join(ROOT, 'src', 'hosts', 'sillytavern');
const readHost = (name: string) => readFileSync(join(HOST_DIR, name), 'utf8');

const SYNTHETIC_PK_KEY = ['pk', 'm20', 'ui', 'secret', '99887766'].join('-');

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
// Minimal DOM + localStorage harness (aligned with m7-ui-bindings.test.ts)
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
  value: string | number = '';
  max = 1;
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  isConnected = true;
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
    else if (k === 'max') this.max = Number(s);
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

function createMemoryStorage(): Storage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

function installMiniDom(ownerHandle?: string) {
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
  const storage = createMemoryStorage();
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
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);
  vi.stubGlobal('HTMLProgressElement', MiniEl);
  vi.stubGlobal('SillyTavern', {
    getContext: () =>
      ownerHandle
        ? { accountsEnabled: true, currentUser: { handle: ownerHandle } }
        : { accountsEnabled: false },
  });

  return { doc, head, body, storage, confirmSpy, alertSpy, promptSpy };
}

async function waitUntil(
  pred: () => boolean | Promise<boolean>,
  timeoutMs = 1500,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  if (!(await pred())) {
    throw new Error(`waitUntil timed out after ${timeoutMs}ms waiting for: ${label}`);
  }
}

function buildTestPack(): LoadedPack {
  const raw = demoRaw() as CanonPack;
  ordinary(raw);
  const r = validatePack(raw);
  if (!r.ok || !r.loaded) throw new Error('invalid pack');
  return r.loaded;
}

function makeRecord(seq: number, occ: Occurrence): LedgerRecord {
  return {
    recordId: `rec_${seq}`,
    commitId: `cmt_${seq}`,
    branchId: 'branch-ui-1',
    sequence: seq,
    storyTime: occ.time,
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [occ.occurrenceId],
    visibility: { mode: 'public', knower_ids: [] },
    summary: occ.title,
    evidenceKind: 'direct',
    kind: 'world_event',
    occurrences: [occ],
  };
}

function buildBoundFixture(opts?: { bound?: boolean }) {
  const pack = buildTestPack();
  const state = emptyState(pack);
  const occ1: Occurrence = {
    occurrenceId: 'occ_harbor_promise',
    title: '旧港雨夜的银钥匙约定',
    account: '米拉在旧港灯塔下把一枚生锈的银钥匙交给主角，约定潮汐退去后再相见。',
    actors: ['mira'],
    affected: [],
    locations: ['harbor'],
    time: { lo: T(1, 9, 0), hi: T(1, 9, 0), precision: 'minute' },
    outcome: [],
    causes: [],
    refPhrases: [],
    origin: 'gm',
    visibility: { mode: 'public', knower_ids: [] },
  };
  const occ2: Occurrence = {
    occurrenceId: 'occ_bell_tower_smoke',
    title: '钟楼失火与旧书信',
    account: '南区钟楼深夜冒出黑烟，守钟人在灰烬里捡到半张烧焦的港口通行证。',
    actors: ['mira'],
    affected: [],
    locations: ['harbor'],
    time: { lo: T(1, 10, 30), hi: T(1, 10, 30), precision: 'minute' },
    outcome: [],
    causes: [],
    refPhrases: [],
    origin: 'gm',
    visibility: { mode: 'public', knower_ids: [] },
  };
  applyRecord(state, makeRecord(1, occ1));
  applyRecord(state, makeRecord(2, occ2));
  applyRecord(state, {
    recordId: 'rec_3',
    commitId: 'cmt_3',
    branchId: 'branch-ui-1',
    sequence: 3,
    storyTime: { lo: T(1, 12, 0), hi: T(1, 12, 0), precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: 'time_advance',
    evidenceKind: 'direct',
    kind: 'time_advance',
  });
  const index = new WorldIndex(pack, state);

  const bound = opts?.bound ?? true;
  const campaign = bound
    ? ({
        enabled: true,
        branchId: 'branch-ui-1',
        livingWorldMode: 'off',
        nsfwMode: false,
      } as unknown as CampaignData)
    : null;

  const host = {
    chatId: () => 'chat-vr-ui-1',
    getCampaign: () => campaign,
  } as unknown as StHost;

  const engine = {
    campaign: () => campaign,
    current: bound ? { index } : null,
    livingWorldRecallInput: () => null,
    livingWorldMode: () => 'off',
  } as unknown as CanonEngine;

  return { host, engine, index };
}

function makeDeps(overrides?: Partial<VectorRecallDialogDeps> & { bound?: boolean }) {
  const { host, engine, index } = buildBoundFixture({ bound: overrides?.bound ?? true });
  const settingsObj: StSettings = structuredClone(ST_DEFAULTS);
  const saveSettings = vi.fn();
  const onChanged = vi.fn();
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { input?: string[] };
    const n = Array.isArray(parsed.input) ? parsed.input.length : 1;
    const data = Array.from({ length: n }, (_, i) => ({
      index: i,
      embedding: [0.8, 0.4, 0.3, 0.2],
    }));
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data }),
    } as unknown as Response;
  });
  const store = new VectorStore({ idbFactory: null });

  const deps: VectorRecallDialogDeps = {
    host,
    engine,
    settings: () => settingsObj,
    saveSettings,
    onChanged,
    fetchImpl: overrides?.fetchImpl ?? (fetchImpl as unknown as typeof fetch),
    store: overrides?.store ?? store,
    pageProtocol: overrides?.pageProtocol ?? 'http:',
  };

  return { deps, settingsObj, saveSettings, onChanged, fetchImpl, store, index };
}

afterEach(() => {
  leaveVectorRecall();
  cancelVectorRecallActivity();
  clearEmbedApiKey('single');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. Static Audit: zero native dialogs, complete data-vr handlers, no false claims
// ===========================================================================

describe('M20 vector-recall-ui.ts static safety & binding audit', () => {
  it('has zero native confirm/alert/prompt calls and zero "permanent free" claims', () => {
    const src = readHost('vector-recall-ui.ts');
    expect(src).not.toMatch(/\bwindow\.confirm\s*\(/);
    expect(src).not.toMatch(/\bglobalThis\.confirm\s*\(/);
    expect(src).not.toMatch(/\bwindow\.alert\s*\(/);
    expect(src).not.toMatch(/\bglobalThis\.alert\s*\(/);
    expect(src).not.toMatch(/\bwindow\.prompt\s*\(/);
    expect(src).not.toMatch(/\bglobalThis\.prompt\s*\(/);
    expect(src).not.toMatch(/永久免费|终身免费|permanent\s+free/i);
  });

  it('has an explicit handler branch for every declared data-vr="..." action', () => {
    const src = readHost('vector-recall-ui.ts');
    const actions = collectAttrValues(src, 'data-vr');
    expect(actions).toEqual(
      expect.arrayContaining([
        'close',
        'toggle-key',
        'clear-key',
        'test',
        'backfill',
        'cancel-backfill',
        'clear-cache-start',
        'clear-cache-confirm',
        'clear-cache-cancel',
      ]),
    );
    for (const act of actions) {
      expect(src, `vector-recall-ui.ts missing handler for data-vr="${act}"`).toMatch(
        new RegExp(`act\\s*===\\s*['"]${escapeRe(act)}['"]`),
      );
    }
  });

  it('imports core symbols only from ../../core and registers leaveVectorRecall', () => {
    const src = readHost('vector-recall-ui.ts');
    expect(src).not.toMatch(/from\s+['"]\.\.\/\.\.\/core\/.+['"]/);
    expect(src).toContain('registerVectorRecallLeave(leaveVectorRecall)');
  });
});

// ===========================================================================
// 2. Runtime MiniDOM Verification
// ===========================================================================

describe('M20 vector-recall-ui.ts runtime DOM behavior', () => {
  it('defaults OFF with #vr-config-body [hidden] and 0 network calls; toggling ON unhides with 0 fetch calls (no auto-backfill)', async () => {
    const { body } = installMiniDom();
    const { deps, settingsObj, saveSettings, onChanged, fetchImpl } = makeDeps();

    await openVectorRecallDialog(deps);
    // Duplicate open must not mount a second dialog.
    await openVectorRecallDialog(deps);
    expect(body.querySelectorAll('#ce-vector-recall').length).toBe(1);

    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    const configBody = dlg.querySelector<MiniEl>('#vr-config-body')!;

    expect(enabledInput.checked).toBe(false);
    expect(configBody.hidden).toBe(true);
    expect(configBody.hasAttribute('hidden')).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();

    // Toggle ON -> unhides body, saves non-secret settings, makes 0 network calls.
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    expect(configBody.hidden).toBe(false);
    expect(configBody.hasAttribute('hidden')).toBe(false);
    expect(settingsObj.vectorRecall?.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();

    // Close via close button cleans up dialog.
    dlg.querySelector<MiniEl>('[data-vr="close"]')!.click();
    expect(body.querySelector('#ce-vector-recall')).toBeNull();
  });

  it('handles all 6 paid-first presets: Qwen3 enables dimensions=1024; bge-m3 & ollama disable/omit dimensions; custom validates invalid dims via setFieldError (0 fetch calls)', async () => {
    const { body } = installMiniDom();
    const { deps, settingsObj, fetchImpl } = makeDeps();

    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    const presetSelect = dlg.querySelector<MiniEl>('#vr-preset')!;
    const urlInput = dlg.querySelector<MiniEl>('#vr-url')!;
    const modelInput = dlg.querySelector<MiniEl>('#vr-model')!;
    const dimsInput = dlg.querySelector<MiniEl>('#vr-dims')!;
    const dimsNote = dlg.querySelector<MiniEl>('#vr-dims-note')!;
    const switchNote = dlg.querySelector<MiniEl>('#vr-model-switch-note')!;

    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    // Exact 6 paid-first presets in order.
    const optionValues = presetSelect.querySelectorAll<MiniEl>('option').map((o) => String(o.value));
    expect(optionValues).toEqual(VECTOR_PRESETS.map((p) => p.id));
    expect(optionValues.length).toBe(6);

    // 1. Default siliconflow_qwen3_8b
    expect(presetSelect.value).toBe('siliconflow_qwen3_8b');
    expect(dimsInput.disabled).toBe(false);
    expect(String(dimsInput.value)).toBe('1024');
    expect(settingsObj.vectorRecall?.dimensions).toBe(1024);
    expect(switchNote.textContent).toContain('文本哈希 + 接口 + 模型 + 实测维度');
    expect(switchNote.textContent).toContain('0.39');
    expect(switchNote.textContent).toContain('Qwen3');

    // 2. siliconflow_qwen3_4b
    presetSelect.value = 'siliconflow_qwen3_4b';
    presetSelect.dispatchEvent('change');
    expect(String(modelInput.value)).toBe('Qwen/Qwen3-Embedding-4B');
    expect(dimsInput.disabled).toBe(false);
    expect(String(dimsInput.value)).toBe('1024');
    expect(settingsObj.vectorRecall?.dimensions).toBe(1024);

    // 3. siliconflow_bge_m3_pro (disables & omits dimensions)
    presetSelect.value = 'siliconflow_bge_m3_pro';
    presetSelect.dispatchEvent('change');
    expect(String(modelInput.value)).toBe('Pro/BAAI/bge-m3');
    expect(dimsInput.disabled).toBe(true);
    expect(String(dimsInput.value)).toBe('');
    expect(dimsNote.textContent).toContain('当前预设自动省略 dimensions 字段，避免接口报 400');
    expect(settingsObj.vectorRecall?.dimensions).toBeNull();
    expect(switchNote.textContent).toContain('0.45');

    // 4. siliconflow_bge_m3_free (disables & omits dimensions)
    presetSelect.value = 'siliconflow_bge_m3_free';
    presetSelect.dispatchEvent('change');
    expect(String(modelInput.value)).toBe('BAAI/bge-m3');
    expect(dimsInput.disabled).toBe(true);
    expect(String(dimsInput.value)).toBe('');
    expect(settingsObj.vectorRecall?.dimensions).toBeNull();

    // 5. ollama_local (disables & omits dimensions)
    presetSelect.value = 'ollama_local';
    presetSelect.dispatchEvent('change');
    expect(String(urlInput.value)).toBe('http://127.0.0.1:11434/v1/embeddings');
    expect(String(modelInput.value)).toBe('bge-m3');
    expect(dimsInput.disabled).toBe(true);
    expect(String(dimsInput.value)).toBe('');
    expect(settingsObj.vectorRecall?.dimensions).toBeNull();

    // 6. custom (enables dimensions and validates invalid values via setFieldError)
    presetSelect.value = 'custom';
    presetSelect.dispatchEvent('change');
    expect(dimsInput.disabled).toBe(false);

    dimsInput.value = '99999';
    dimsInput.dispatchEvent('input');
    expect(dimsInput.classList.contains('ce-field-invalid')).toBe(true);
    expect(dimsInput.getAttribute('aria-invalid')).toBe('true');
    expect(dlg.querySelector('.ce-field-err')?.textContent).toContain('8192');

    dimsInput.value = 'abc';
    dimsInput.dispatchEvent('input');
    expect(dimsInput.classList.contains('ce-field-invalid')).toBe(true);

    dimsInput.value = '512';
    dimsInput.dispatchEvent('input');
    expect(dimsInput.classList.contains('ce-field-invalid')).toBe(false);
    expect(dimsInput.getAttribute('aria-invalid')).toBeNull();
    expect(settingsObj.vectorRecall?.dimensions).toBe(512);

    // Invalid URL triggers setFieldError and blocks probe with 0 fetch calls.
    urlInput.value = 'ftp://invalid.local/v1/embeddings';
    urlInput.dispatchEvent('input');
    expect(urlInput.classList.contains('ce-field-invalid')).toBe(true);
    modelInput.value = 'text-embedding-3-small';
    modelInput.dispatchEvent('input');
    dlg.querySelector<MiniEl>('[data-vr="test"]')!.click();

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps API key strictly in localStorage[canon-embed-secret.v1.<owner>], never in settings, and supports show/hide & clear', async () => {
    const { body, storage } = installMiniDom();
    const { deps, settingsObj, saveSettings, fetchImpl } = makeDeps();

    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');
    saveSettings.mockClear();

    const apiKeyInput = dlg.querySelector<MiniEl>('#vr-apikey')!;
    const toggleBtn = dlg.querySelector<MiniEl>('[data-vr="toggle-key"]')!;
    const clearBtn = dlg.querySelector<MiniEl>('[data-vr="clear-key"]')!;

    expect(apiKeyInput.type).toBe('password');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');

    // Entering concatenated pk- key stores ONLY in localStorage namespace, NOT settings.
    apiKeyInput.value = SYNTHETIC_PK_KEY;
    apiKeyInput.dispatchEvent('input');
    apiKeyInput.dispatchEvent('blur');

    const storageKey = `${EMBED_SECRET_PREFIX}single`;
    expect(storage.getItem(storageKey)).toBe(SYNTHETIC_PK_KEY);
    expect(readEmbedApiKey()).toBe(SYNTHETIC_PK_KEY);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(JSON.stringify(settingsObj)).not.toContain(SYNTHETIC_PK_KEY);
    expect('apiKey' in (settingsObj.vectorRecall ?? {})).toBe(false);

    // Toggle show / hide flips input.type & aria-pressed.
    toggleBtn.click();
    expect(apiKeyInput.type).toBe('text');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(toggleBtn.textContent).toBe('隐藏');

    toggleBtn.click();
    expect(apiKeyInput.type).toBe('password');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(toggleBtn.textContent).toBe('显示');

    // Clear removes key from localStorage & input without touching settings.
    clearBtn.click();
    expect(String(apiKeyInput.value)).toBe('');
    expect(storage.getItem(storageKey)).toBeNull();
    expect(readEmbedApiKey()).toBe('');
    expect(saveSettings).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('calls mock fetchImpl once on explicit 测试连通, shows dim & ms on ok, and redacts pk- key on 401 & CORS errors', async () => {
    const { body } = installMiniDom();
    let mode: 'ok' | '401' | 'cors' = 'ok';
    const fetchMock = vi.fn(async () => {
      if (mode === '401') {
        return {
          ok: false,
          status: 401,
          text: async () =>
            JSON.stringify({ error: { message: `Invalid key ${SYNTHETIC_PK_KEY}` } }),
        } as unknown as Response;
      }
      if (mode === 'cors') {
        throw new TypeError(`Failed to fetch with token ${SYNTHETIC_PK_KEY}`);
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }),
      } as unknown as Response;
    });

    const { deps } = makeDeps({ fetchImpl: fetchMock as unknown as typeof fetch });
    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    const apiKeyInput = dlg.querySelector<MiniEl>('#vr-apikey')!;
    apiKeyInput.value = SYNTHETIC_PK_KEY;
    apiKeyInput.dispatchEvent('input');

    const testBtn = dlg.querySelector<MiniEl>('[data-vr="test"]')!;
    const testResult = dlg.querySelector<MiniEl>('#vr-test-result')!;

    expect(fetchMock).not.toHaveBeenCalled();

    // 1. Success probe -> exactly 1 fetch call, shows dim & ms.
    testBtn.click();
    await waitUntil(
      () => testResult.innerHTML.includes('vr-ok-box') && !testBtn.disabled,
      1500,
      'ok probe result rendered',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(testResult.textContent).toContain('连通正常');
    expect(testResult.textContent).toContain('实测维度 4');
    expect(testResult.textContent).toContain('ms');

    // 2. HTTP 401 error card -> friendly cause + strictly redacted (0 pk- token echo!).
    mode = '401';
    testBtn.click();
    await waitUntil(
      () => testResult.innerHTML.includes('data-err-code="auth"') && !testBtn.disabled,
      1500,
      '401 error card rendered',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(testResult.innerHTML).toContain('vr-err-card');
    expect(testResult.textContent).toContain('401/403');
    expect(testResult.innerHTML).not.toContain(SYNTHETIC_PK_KEY);
    expect(testResult.textContent).not.toContain(SYNTHETIC_PK_KEY);

    // 3. CORS / network error card -> mentions CORS & OLLAMA_ORIGINS=* + 0 pk- token echo!
    mode = 'cors';
    testBtn.click();
    await waitUntil(
      () => testResult.innerHTML.includes('data-err-code="cors_or_network"') && !testBtn.disabled,
      1500,
      'cors error card rendered',
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(testResult.textContent).toContain('CORS');
    expect(testResult.textContent).toContain('OLLAMA_ORIGINS=*');
    expect(testResult.innerHTML).not.toContain(SYNTHETIC_PK_KEY);
    expect(testResult.textContent).not.toContain(SYNTHETIC_PK_KEY);
  });

  it('supports manual campaign backfill, inline 2-step cache clear (cancel preserves, confirm empties), live telemetry & leave cleanup', async () => {
    const { body, confirmSpy } = installMiniDom();
    const { deps, store, fetchImpl, index, settingsObj } = makeDeps();

    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    const apiKeyInput = dlg.querySelector<MiniEl>('#vr-apikey')!;
    apiKeyInput.value = SYNTHETIC_PK_KEY;
    apiKeyInput.dispatchEvent('input');

    const statsEl = dlg.querySelector<MiniEl>('#vr-stats')!;
    const backfillBtn = dlg.querySelector<MiniEl>('[data-vr="backfill"]')!;
    const clearStartBtn = dlg.querySelector<MiniEl>('[data-vr="clear-cache-start"]')!;
    const clearConfirmBox = dlg.querySelector<MiniEl>('#vr-clear-confirm')!;
    const clearCancelBtn = dlg.querySelector<MiniEl>('[data-vr="clear-cache-cancel"]')!;
    const clearConfirmBtn = dlg.querySelector<MiniEl>('[data-vr="clear-cache-confirm"]')!;
    const telemetryEl = dlg.querySelector<MiniEl>('#vr-telemetry')!;

    // Initial stats & empty telemetry with 0 network calls.
    expect(statsEl.textContent).toContain('当前局可索引 2 条 · 已缓存 0 条 · 待补建 2 条');
    expect(backfillBtn.disabled).toBe(false);
    expect(telemetryEl.textContent).toContain('本会话尚未执行语义向量召回');
    expect(fetchImpl).not.toHaveBeenCalled();

    // Explicit manual backfill populates local store and refreshes stats.
    backfillBtn.click();
    await waitUntil(
      () => statsEl.textContent.includes('已缓存 2 条 · 待补建 0 条') && backfillBtn.disabled,
      1500,
      'backfill completed and refreshed stats',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await store.count()).toBe(2);
    expect(dlg.querySelector('#vr-progress')!.hidden).toBe(false);

    // Telemetry card updates live when standalone recall fires.
    await runStandaloneSemanticRecall({
      engine: deps.engine,
      host: deps.host,
      input: {
        index,
        query: '旧港的银钥匙约定',
        scene: [],
        signal: new AbortController().signal,
        operationId: 'op-vr-ui-1',
        excludeOccurrenceIds: new Set(),
        excludePulseIds: new Set(),
      },
      settings: settingsObj.vectorRecall!,
      apiKey: SYNTHETIC_PK_KEY,
      store,
      fetchImpl: deps.fetchImpl,
    });
    expect(telemetryEl.textContent).toContain('向量命中');
    expect(telemetryEl.textContent).toContain('独立语义召回');

    // Inline 2-step clear cache: cancel keeps cache untouched (0 window.confirm).
    expect(clearConfirmBox.hidden).toBe(true);
    clearStartBtn.click();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(clearConfirmBox.hidden).toBe(false);

    clearCancelBtn.click();
    expect(clearConfirmBox.hidden).toBe(true);
    expect(await store.count()).toBe(2);

    // Inline 2-step clear cache: confirm clears store to count() === 0 and refreshes stats.
    clearStartBtn.click();
    expect(clearConfirmBox.hidden).toBe(false);
    clearConfirmBtn.click();
    await waitUntil(
      async () => (await store.count()) === 0 && statsEl.textContent.includes('已缓存 0 条 · 待补建 2 条'),
      1500,
      'cache cleared and stats refreshed',
    );
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(clearConfirmBox.hidden).toBe(true);
    expect(await store.count()).toBe(0);
    expect(backfillBtn.disabled).toBe(false);
    expect(telemetryEl.textContent).toContain('本会话尚未执行语义向量召回');

    // Chat switch via cancelVectorRecallActivity triggers registered leaveVectorRecall and removes dialog.
    cancelVectorRecallActivity();
    expect(body.querySelector('#ce-vector-recall')).toBeNull();
  });

  it('disables backfill button when no active bound campaign is present', async () => {
    const { body } = installMiniDom();
    const { deps, fetchImpl } = makeDeps({ bound: false });

    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const backfillBtn = dlg.querySelector<MiniEl>('[data-vr="backfill"]')!;
    const statsEl = dlg.querySelector<MiniEl>('#vr-stats')!;

    expect(backfillBtn.disabled).toBe(true);
    expect(statsEl.textContent).toContain('当前局可索引 0 条 · 已缓存 0 条 · 待补建 0 条');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports HTTPS->HTTP mixed content with 0 fetch calls, cancels in-flight backfill, and closes via backdrop & Esc', async () => {
    const { body } = installMiniDom();
    let releaseFetch!: () => void;
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          init?.signal?.addEventListener('abort', onAbort, { once: true });
          releaseFetch = () =>
            resolve({
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }),
            } as unknown as Response);
        }),
    );

    const { deps } = makeDeps({
      fetchImpl: fetchMock as unknown as typeof fetch,
      pageProtocol: 'https:',
    });
    await openVectorRecallDialog(deps);
    const dlg = body.querySelector<MiniEl>('#ce-vector-recall')!;
    const enabledInput = dlg.querySelector<MiniEl>('#vr-enabled')!;
    const presetSelect = dlg.querySelector<MiniEl>('#vr-preset')!;
    const urlInput = dlg.querySelector<MiniEl>('#vr-url')!;
    const modelInput = dlg.querySelector<MiniEl>('#vr-model')!;
    const testBtn = dlg.querySelector<MiniEl>('[data-vr="test"]')!;
    const testResult = dlg.querySelector<MiniEl>('#vr-test-result')!;

    enabledInput.checked = true;
    enabledInput.dispatchEvent('change');

    // Mixed content check: HTTPS page -> non-loopback HTTP endpoint -> friendly error & 0 fetch calls.
    presetSelect.value = 'custom';
    presetSelect.dispatchEvent('change');
    urlInput.value = 'http://192.168.1.50:11434/v1/embeddings';
    urlInput.dispatchEvent('input');
    modelInput.value = 'bge-m3';
    modelInput.dispatchEvent('input');

    testBtn.click();
    await waitUntil(
      () => testResult.innerHTML.includes('data-err-code="mixed_content"') && !testBtn.disabled,
      1500,
      'mixed content error rendered',
    );
    expect(testResult.textContent).toContain('HTTPS → HTTP 混合内容');
    expect(fetchMock).not.toHaveBeenCalled();

    // Switch to loopback Ollama -> start backfill -> cancel in-flight backfill cleanly.
    presetSelect.value = 'ollama_local';
    presetSelect.dispatchEvent('change');
    const backfillBtn = dlg.querySelector<MiniEl>('[data-vr="backfill"]')!;
    const cancelBtn = dlg.querySelector<MiniEl>('[data-vr="cancel-backfill"]')!;
    const progressText = dlg.querySelector<MiniEl>('#vr-progress-text')!;

    backfillBtn.click();
    await waitUntil(() => fetchMock.mock.calls.length === 1, 1500, 'backfill started');
    cancelBtn.click();
    await waitUntil(
      () => progressText.textContent.includes('已取消补建') && !backfillBtn.disabled,
      1500,
      'backfill cancelled',
    );
    expect(progressText.textContent).toContain('已取消补建');
    void releaseFetch;

    // Esc first dismisses open inline confirm, then closes dialog on second Esc.
    const clearStartBtn = dlg.querySelector<MiniEl>('[data-vr="clear-cache-start"]')!;
    const clearConfirmBox = dlg.querySelector<MiniEl>('#vr-clear-confirm')!;
    clearStartBtn.click();
    expect(clearConfirmBox.hidden).toBe(false);
    dlg.oncancel?.({ preventDefault() {} });
    expect(clearConfirmBox.hidden).toBe(true);
    expect(body.querySelector('#ce-vector-recall')).toBe(dlg);

    dlg.oncancel?.({ preventDefault() {} });
    expect(body.querySelector('#ce-vector-recall')).toBeNull();

    // Backdrop click also closes dialog cleanly.
    await openVectorRecallDialog(deps);
    const dlg2 = body.querySelector<MiniEl>('#ce-vector-recall')!;
    dlg2.dispatchEvent('click', dlg2);
    expect(body.querySelector('#ce-vector-recall')).toBeNull();
  });
});
