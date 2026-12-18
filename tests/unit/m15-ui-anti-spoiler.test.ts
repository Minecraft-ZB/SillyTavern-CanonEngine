import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validatePackText } from '../../src/core/domain/pack';
import { reduce } from '../../src/core/domain/reducer';
import { WorldIndex } from '../../src/core/domain/world-query';
import type { CanonPack, LedgerRecord, Occurrence } from '../../src/core/domain/types';
import { playerIdentitySource, projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { relationshipMap, type MapRow } from '../../src/core/runtime/relationship-map';
import { currentGraph, GraphPanel, type GraphData, type RelationsView } from '../../src/core/ui/graph';
import { setLang, t } from '../../src/core/ui/i18n';
import {
  identityLinkKnowersText,
  makeNetwork,
  netDefaults,
  netDetails,
  networkHtml,
} from '../../src/core/ui/network';
import { timelineData } from '../../src/core/ui/timeline';
import { defaultFilter, filteredGraph } from '../../src/core/ui/worldline';
import {
  addAliasMerge,
  emptyAliasConfig,
  upsertIdentityLink,
  type AliasMergeConfig,
} from '../../src/hosts/sillytavern/atlas-aliases';
import { item, type Block, type Cache } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import {
  aliasScanSignature,
  collectSourceIdentityLinks,
  formatAliasButtonLabel,
  formatPackCounts,
  openAtlas,
  withPreservedItemMeta,
} from '../../src/hosts/sillytavern/atlas-ui';
import { makeEngine, tick } from './fake';
import { ROOT, ordinary } from './helpers';

const demoBase = JSON.parse(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8')) as CanonPack;

// ---------------------------------------------------------------------------
// Fixture builders (100% genre-agnostic characters & scenes)
// ---------------------------------------------------------------------------
function makeM15Pack(withIdentityLinks: boolean): CanonPack {
  const p = structuredClone(demoBase);
  const src = p.sources[0].id;
  p.entities.push(
    { id: 'mask_a', name: '夜鸦', aliases: [], kind: 'person', static_description: 'Masked courier.', source_refs: [src] },
    { id: 'twin_b', name: '云舟', aliases: [], kind: 'person', static_description: 'Harbor clerk.', source_refs: [src] },
    { id: 'echo_c', name: '回声体', aliases: [], kind: 'person', static_description: 'Resonant avatar.', source_refs: [src] },
    { id: 'watcher_z', name: '守密人', aliases: [], kind: 'person', static_description: 'Silent archivist.', source_refs: [src] },
    { id: 'stranger_e', name: '雾客甲', aliases: [], kind: 'person', static_description: 'Distant envoy.', source_refs: [src] },
    { id: 'stranger_f', name: '雾客乙', aliases: [], kind: 'person', static_description: 'Hidden envoy.', source_refs: [src] },
  );
  ordinary(p);
  p.relations = [
    {
      people: ['mira', 'mask_a'],
      source_refs: [src],
      stages: [{ from_event: null, bond: '表面互不相熟的雇佣关系', views: [] }],
    },
    {
      people: ['mira', 'twin_b'],
      source_refs: [src],
      stages: [{ from_event: null, bond: '港口熟人', views: [] }],
    },
    {
      people: ['twin_b', 'watcher_z'],
      source_refs: [src],
      stages: [{ from_event: null, bond: '旧日同僚', views: [] }],
    },
  ];
  if (withIdentityLinks) {
    p.identity_links = [
      {
        people: ['mira', 'mask_a'],
        mode: 'same_body',
        secrecy: 'secret',
        knower_ids: [],
        note: '暗夜行动的伪装身份',
        source_refs: [src],
      },
      {
        people: ['twin_b', 'echo_c'],
        mode: 'linked_mind',
        secrecy: 'restricted',
        knower_ids: ['watcher_z'],
        note: '远端共鸣躯壳',
        source_refs: [src],
      },
    ];
  }
  return p;
}

function loadPackStrict(packObj: CanonPack) {
  const res = validatePackText(JSON.stringify(packObj));
  expect(res.ok, JSON.stringify(res.errors)).toBe(true);
  return res.loaded!;
}

let _seq = 1;
function makeSeedRecord(playerId: string, playerName: string): LedgerRecord {
  return {
    recordId: 'rec-seed',
    sequence: _seq++,
    commitId: 'c-seed',
    branchId: 'b1',
    kind: 'persona_seed',
    storyTime: { lo: 0, hi: 0, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: `Player ${playerName}`,
    evidenceKind: 'direct',
    runtimeEntities: [{ id: playerId, name: playerName, aliases: [], kind: 'person', description: 'player' }],
  };
}

function makeOccRecord(
  recordId: string,
  occ: Occurrence,
  recordVisibility = occ.visibility,
): LedgerRecord {
  return {
    recordId,
    sequence: _seq++,
    commitId: 'c-' + recordId,
    branchId: 'b1',
    kind: 'world_event',
    storyTime: occ.time,
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [occ.occurrenceId],
    visibility: recordVisibility,
    summary: occ.title,
    evidenceKind: 'direct',
    occurrences: [occ],
  };
}

// ---------------------------------------------------------------------------
// Minimal DOM harness for GraphPanel + openAtlas tests
// ---------------------------------------------------------------------------
class MiniClassList {
  private set = new Set<string>();
  constructor(private el?: MiniEl) {}
  syncFromAttr(val: string) {
    this.set = new Set(String(val || '').split(/\s+/).filter(Boolean));
  }
  private flush() {
    if (this.el) this.el.attrs.set('class', [...this.set].join(' '));
  }
  add(...cs: string[]) { for (const c of cs) if (c) this.set.add(c); this.flush(); }
  remove(...cs: string[]) { for (const c of cs) this.set.delete(c); this.flush(); }
  contains(c: string) { return this.set.has(c); }
  toggle(c: string, force?: boolean) {
    const on = force === undefined ? !this.set.has(c) : !!force;
    if (on) this.set.add(c);
    else this.set.delete(c);
    this.flush();
    return on;
  }
  toString() { return [...this.set].join(' '); }
}

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'col', 'source', 'path', 'rect', 'line', 'circle', 'polygon']);

function unescHtml(s: string): string {
  return s
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function kebabToCamel(s: string): string {
  return s.replace(/-([a-z0-9])/gi, (_, ch: string) => ch.toUpperCase());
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
  tabIndex = 0;
  scrollTop = 0;
  scrollLeft = 0;
  clientWidth = 1280;
  clientHeight = 760;
  offsetWidth = 1280;
  offsetHeight = 760;
  validity = { badInput: false };
  style: Record<string, any> = {
    display: '',
    setProperty() {},
    removeProperty() {},
    getPropertyValue() { return ''; },
  };
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classList: MiniClassList;
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  _parts: Array<string | MiniEl> = [];
  private _rawHtml = '';
  private listeners = new Map<string, Array<(e: any) => void>>();
  onclick: ((e: any) => void) | null = null;
  onchange: ((e: any) => void) | null = null;
  oninput: ((e: any) => void) | null = null;
  onkeydown: ((e: any) => void) | null = null;
  onclose: (() => void) | null = null;
  oncancel: (() => void) | null = null;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new MiniClassList(this);
  }

  get className() { return this.classList.toString(); }
  set className(v: string) { this.classList.syncFromAttr(v); this.attrs.set('class', this.classList.toString()); }
  get options(): MiniEl[] { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get selectedOptions(): MiniEl[] {
    const opts = this.options;
    const hit = opts.find((o) => o.value === this.value) || opts.find((o) => o.selected) || opts[0];
    return hit ? [hit] : [];
  }
  get rows(): MiniEl[] { return this.querySelectorAll('tr'); }
  get cells(): MiniEl[] { return this.children.filter((c) => c.tagName === 'TD' || c.tagName === 'TH'); }
  get cellIndex(): number { return this.parentElement ? this.parentElement.cells.indexOf(this) : -1; }
  get childNodes(): Array<string | MiniEl> { return this._parts; }
  get childElementCount(): number { return this.children.length; }
  get lastElementChild(): MiniEl | null { return this.children[this.children.length - 1] ?? null; }
  get nextElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i >= 0 ? (this.parentElement.children[i + 1] ?? null) : null;
  }
  get previousElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i > 0 ? this.parentElement.children[i - 1] : null;
  }
  get nextSibling(): MiniEl | null { return this.nextElementSibling; }
  get valueAsNumber(): number {
    if (this.validity.badInput || this.value.trim() === '') return Number.NaN;
    return Number(this.value);
  }
  get textContent(): string {
    return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._parts = v ? [String(v)] : [];
    this._rawHtml = String(v ?? '');
  }
  get innerHTML(): string {
    if (this._rawHtml && !this.children.length) return this._rawHtml;
    const escText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return this._parts.map((p) => (typeof p === 'string' ? escText(p) : p.outerHTML)).join('');
  }
  set innerHTML(html: string) {
    this._rawHtml = String(html ?? '');
    this.children = [];
    this._parts = [];
    parseHtmlInto(this, this._rawHtml);
    if (this.tagName === 'SELECT') {
      const sel = this.options.find((o) => o.selected) || this.options[0];
      if (sel && !this.value) this.value = sel.value;
    }
  }
  get outerHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = [...this.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
    return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
  }
  setAttribute(k: string, v: string) {
    const key = k.toLowerCase();
    const val = String(v ?? '');
    this.attrs.set(key, val);
    if (key === 'id') this.id = val;
    else if (key === 'class') this.classList.syncFromAttr(val);
    else if (key === 'type') this.type = val;
    else if (key === 'value') this.value = val;
    else if (key === 'min') this.min = val;
    else if (key === 'disabled') this.disabled = true;
    else if (key === 'hidden') this.hidden = true;
    else if (key === 'checked') this.checked = true;
    else if (key === 'selected') this.selected = true;
    else if (key === 'open') this.open = true;
    else if (key.startsWith('data-')) this.dataset[kebabToCamel(key.slice(5))] = val;
  }
  getAttribute(k: string): string | null {
    const key = k.toLowerCase();
    if (key === 'id') return this.id || null;
    if (key === 'class') return this.className || null;
    if (key.startsWith('data-')) {
      const dk = kebabToCamel(key.slice(5));
      return dk in this.dataset ? this.dataset[dk] : null;
    }
    return this.attrs.has(key) ? this.attrs.get(key)! : null;
  }
  hasAttribute(k: string): boolean {
    const key = k.toLowerCase();
    if (key === 'open') return this.open || this.attrs.has('open');
    if (key === 'hidden') return this.hidden || this.attrs.has('hidden');
    if (key === 'disabled') return this.disabled || this.attrs.has('disabled');
    if (key === 'checked') return this.checked || this.attrs.has('checked');
    return this.getAttribute(key) !== null;
  }
  removeAttribute(k: string) {
    const key = k.toLowerCase();
    this.attrs.delete(key);
    if (key === 'disabled') this.disabled = false;
    if (key === 'hidden') this.hidden = false;
    if (key === 'checked') this.checked = false;
    if (key === 'open') this.open = false;
    if (key.startsWith('data-')) delete this.dataset[kebabToCamel(key.slice(5))];
  }
  append(...nodes: Array<MiniEl | string>) {
    for (const n of nodes) {
      if (typeof n === 'string') this._parts.push(n);
      else this.appendChild(n);
    }
  }
  appendChild(child: MiniEl): MiniEl {
    if (child.parentElement) child.remove();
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
  replaceChildren(...nodes: Array<MiniEl | string>) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [];
    this._rawHtml = '';
    this.append(...nodes);
  }
  before(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    el.isConnected = p.isConnected;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci, 0, el);
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts.splice(pi, 0, el);
  }
  after(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    el.isConnected = p.isConnected;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci + 1, 0, el);
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts.splice(pi + 1, 0, el);
  }
  replaceWith(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    el.isConnected = p.isConnected;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children[ci] = el;
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts[pi] = el;
    this.parentElement = null;
  }
  insertAdjacentElement(pos: string, child: MiniEl): MiniEl {
    if (pos === 'afterend' && this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      child.parentElement = this.parentElement;
      this.parentElement.children.splice(idx + 1, 0, child);
      const pidx = this.parentElement._parts.indexOf(this);
      if (pidx >= 0) this.parentElement._parts.splice(pidx + 1, 0, child);
      return child;
    }
    return this.appendChild(child);
  }
  insertAdjacentHTML(pos: string, html: string) {
    const holder = new MiniEl('div');
    parseHtmlInto(holder, html);
    if (pos === 'beforeend') {
      for (const p of holder._parts) this.append(p);
    } else if (pos === 'afterend' && this.parentElement) {
      let anchor: MiniEl = this;
      for (const p of holder._parts) {
        if (typeof p === 'string') {
          const pi = this.parentElement._parts.indexOf(anchor);
          if (pi >= 0) this.parentElement._parts.splice(pi + 1, 0, p);
        } else {
          anchor.insertAdjacentElement('afterend', p);
          anchor = p;
        }
      }
    }
  }
  remove() {
    if (!this.parentElement) return;
    const p = this.parentElement;
    p.children = p.children.filter((c) => c !== this);
    p._parts = p._parts.filter((c) => c !== this);
    this.parentElement = null;
    this.isConnected = false;
  }
  contains(other: any): boolean {
    let cur = other as MiniEl | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  focus() {}
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() { return false; }
  addEventListener(type: string, fn: (e: any) => void) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  removeEventListener(type: string, fn: (e: any) => void) {
    const arr = this.listeners.get(type);
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatchEvent(evOrName: any, explicitTarget?: MiniEl) {
    const ev = typeof evOrName === 'string' ? { type: evOrName } : evOrName;
    ev.target ??= explicitTarget ?? this;
    ev.preventDefault ??= () => {};
    ev.stopPropagation ??= () => { ev._stopped = true; };
    let cur: MiniEl | null = ev.target;
    while (cur) {
      ev.currentTarget = cur;
      if (ev.type === 'click') cur.onclick?.(ev);
      if (ev.type === 'change') cur.onchange?.(ev);
      if (ev.type === 'input') cur.oninput?.(ev);
      if (ev.type === 'keydown') cur.onkeydown?.(ev);
      for (const fn of [...(cur.listeners.get(ev.type) || [])]) fn(ev);
      if (ev._stopped || ev.bubbles === false) break;
      cur = cur.parentElement;
    }
    return true;
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', target: this, bubbles: true });
  }
  matches(selector: string): boolean {
    return selector.split(',').some((s) => matchCompound(this, s.trim()));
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
    const walk = (el: MiniEl) => {
      for (const c of el.children) {
        if (parts.some((p) => matchComplex(c, p, this))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out as unknown as T[];
  }
  querySelector<T = MiniEl>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null;
  }
}

function matchCompound(el: MiniEl, sel: string): boolean {
  let rest = sel.trim().replace(/^:scope/, '');
  if (!rest) return false;
  const nots: string[] = [];
  rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => { nots.push(inner.trim()); return ''; });
  for (const n of nots) if (matchCompound(el, n)) return false;
  const attrs: Array<[string, string | undefined]> = [];
  rest = rest.replace(/\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g, (_, k, v1, v2, v3) => {
    attrs.push([k.trim().toLowerCase(), v1 ?? v2 ?? v3]);
    return '';
  });
  for (const [k, v] of attrs) {
    if (v === undefined) { if (!el.hasAttribute(k)) return false; }
    else if (el.getAttribute(k) !== v) return false;
  }
  const idMatch = /#([a-zA-Z0-9_-]+)/.exec(rest);
  if (idMatch) {
    if (el.id !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], '');
  }
  const classes: string[] = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_, c) => { classes.push(c); return ''; });
  for (const c of classes) if (!el.classList.contains(c)) return false;
  const tag = rest.trim();
  if (tag && tag !== '*' && el.tagName !== tag.toUpperCase()) return false;
  return true;
}

function matchComplex(el: MiniEl, selector: string, root: MiniEl): boolean {
  const tokens = selector.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/).filter((s) => s && s !== ':scope');
  if (!tokens.length) return false;
  let idx = tokens.length - 1;
  if (!matchCompound(el, tokens[idx])) return false;
  idx--;
  let cur: MiniEl | null = el;
  while (idx >= 0) {
    if (tokens[idx] === '>') {
      idx--;
      cur = cur?.parentElement || null;
      if (!cur || !matchCompound(cur, tokens[idx])) return false;
      idx--;
    } else {
      const want = tokens[idx];
      let p: MiniEl | null = cur?.parentElement || null;
      let found: MiniEl | null = null;
      while (p) {
        if (matchCompound(p, want)) { found = p; break; }
        if (p === root) break;
        p = p.parentElement;
      }
      if (!found) return false;
      cur = found;
      idx--;
    }
  }
  return true;
}

function parseHtmlInto(parent: MiniEl, html: string) {
  const stack: MiniEl[] = [parent];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) {
      top._parts.push(unescHtml(m[5]));
    } else if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeTag) {
          if (stack[i].tagName === 'SELECT') {
            const selOpt = stack[i].options.find((o) => o.selected) || stack[i].options[0];
            if (selOpt) stack[i].value = selOpt.value;
          }
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = new MiniEl(tag);
      const attrStr = m[3] || '';
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr))) {
        el.setAttribute(am[1], unescHtml(am[2] ?? am[3] ?? am[4] ?? ''));
      }
      top.appendChild(el);
      if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
    }
  }
}

const RealURL = globalThis.URL;

function installMiniDom() {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const doc: any = {
    head,
    body,
    activeElement: null,
    createElement: (tag: string) => new MiniEl(tag),
    getElementById: (id: string) => head.querySelector('#' + id) ?? body.querySelector('#' + id),
    querySelector: (sel: string) => body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [...body.querySelectorAll(sel), ...head.querySelectorAll(sel)],
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', MiniEl);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const lsMap = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => { lsMap.set(k, String(v)); },
    removeItem: (k: string) => { lsMap.delete(k); },
  });
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/([^\w-])/g, '\\$1') });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { cb(); return 0; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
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

const origFetch = globalThis.fetch;

afterEach(() => {
  setLang('zh');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  globalThis.fetch = origFetch;
});

// ===========================================================================
// 1. Structural Anti-Spoiler & Bit-for-Bit Layout Parity
// ===========================================================================
describe('M15 UI Anti-Spoiler #1: hidden identity links produce zero rows, zero counter inflation, and bit-for-bit identical network layout', () => {
  it('produces bit-for-bit identical relationshipMap, network layout, degrees, SVG, and details vs link-absent pack when spoilers=false', () => {
    const player = 'rt.player.blind';
    const seed = [makeSeedRecord(player, '旅行者')];

    const packNoLinks = loadPackStrict(makeM15Pack(false));
    const idxNoLinks = new WorldIndex(packNoLinks, reduce(packNoLinks, seed));

    const packWithSecret = loadPackStrict(makeM15Pack(true));
    const idxWithSecret = new WorldIndex(packWithSecret, reduce(packWithSecret, seed));

    // Canon scope without spoilers: secret & non-player restricted links MUST be 100% invisible
    const mapNo = relationshipMap(idxNoLinks, 'canon', false, player);
    const mapSec = relationshipMap(idxWithSecret, 'canon', false, player);

    expect(mapSec.hidden).toBe(mapNo.hidden);
    expect(mapSec.rows).toEqual(mapNo.rows);
    expect(mapSec.rows.some((r) => r.identityLink)).toBe(false);

    // Network layout, degrees, radii, coords, kinds, types, and rendered HTML must be BIT-FOR-BIT identical
    const netNo = makeNetwork(null, mapNo.rows, netDefaults(), 1200, 700);
    const netSec = makeNetwork(null, mapSec.rows, netDefaults(), 1200, 700);

    expect(netSec.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y])).toEqual(
      netNo.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y]),
    );
    expect(netSec.edges.map((e) => [e.a.id, e.b.id, e.key])).toEqual(
      netNo.edges.map((e) => [e.a.id, e.b.id, e.key]),
    );
    expect([...netSec.kinds.entries()]).toEqual([...netNo.kinds.entries()]);
    expect(netSec.kinds.has('SameBody')).toBe(false);
    expect(netSec.kinds.has('LinkedMind')).toBe(false);

    const htmlNo = networkHtml(netNo, netDefaults(), true);
    const htmlSec = networkHtml(netSec, netDefaults(), true);
    expect(htmlSec).toBe(htmlNo);
    expect(htmlSec).not.toContain('cn-SameBody');
    expect(htmlSec).not.toContain('cn-LinkedMind');
    expect(htmlSec).not.toContain('cn-has-id');
    expect(htmlSec).not.toContain('cn-wire-aura');
    expect(htmlSec).not.toContain('表里同身');
    expect(htmlSec).not.toContain('神念同体');

    // Story scope without spoilers: also zero identity links & zero hidden count
    const storyNo = relationshipMap(idxNoLinks, 'story', false, player);
    const storySec = relationshipMap(idxWithSecret, 'story', false, player);
    expect(storySec).toEqual(storyNo);
    expect(storySec.hidden).toBe(0);
  });
});

// ===========================================================================
// 2. Visible Links: Parallel Bézier Routing, Scope Rules, Redacted Knowers, Dual-Rail & Table
// ===========================================================================
describe('M15 UI Anti-Spoiler #2: visible identity links coexist with cover bonds, redact unknown knowers, and follow scope rules', () => {
  it('routes parallel cover Bond + SameBody via Bézier curve, redacts third-party knowers when !spoilers, and honors canon/story/shared scopes', () => {
    const player = 'rt.player.scout';
    const rawPack = makeM15Pack(false);
    const src = rawPack.sources[0].id;
    rawPack.identity_links = [
      // Restricted link known to player AND third-party watcher_z (also has cover social Bond mira<->mask_a!)
      {
        people: ['mira', 'mask_a'],
        mode: 'same_body',
        secrecy: 'restricted',
        knower_ids: ['watcher_z'],
        note: '暗夜行动伪装',
        source_refs: [src],
      },
      // Public link between unappeared pack NPCs stranger_e <-> stranger_f
      {
        people: ['stranger_e', 'stranger_f'],
        mode: 'linked_mind',
        secrecy: 'public',
        knower_ids: [],
        note: '公开双生共鸣',
        source_refs: [src],
      },
    ];
    const pack = loadPackStrict(rawPack);
    // Player learns about mira<->mask_a during play (adds player as knower while watcher_z remains a third-party knower)
    const records: LedgerRecord[] = [
      makeSeedRecord(player, '观察者'),
      {
        recordId: 'rec-reveal-1',
        sequence: _seq++,
        commitId: 'c-rev-1',
        branchId: 'b1',
        kind: 'identity_link',
        storyTime: { lo: 120, hi: 120, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'restricted', knower_ids: [player] },
        summary: 'Player learned link',
        evidenceKind: 'direct',
        identityLinks: [
          { a: 'mira', b: 'mask_a', mode: 'same_body', secrecy: 'restricted', addKnowers: [player], quote: '玩家亲眼识破面具', source: 'play' },
        ],
      },
    ];
    const idx = new WorldIndex(pack, reduce(pack, records));

    // --- Scope: canon (!spoilers) ---
    const canonBlind = relationshipMap(idx, 'canon', false, player);
    // Cover social Bond between mira & mask_a is preserved alongside SameBody!
    const pairRows = canonBlind.rows.filter(
      (r) => r.ids?.includes('mira') && r.ids?.includes('mask_a'),
    );
    expect(pairRows).toHaveLength(2);
    expect(pairRows.some((r) => !r.identityLink && r.bond.includes('表面互不相熟'))).toBe(true);
    const idRowBlind = pairRows.find((r) => r.identityLink)!;
    expect(idRowBlind.identityLink).toMatchObject({
      mode: 'same_body',
      secrecy: 'restricted',
      knowerRedacted: true,
      note: '暗夜行动伪装',
    });
    // Third-party knower watcher_z MUST NOT leak into knowerNames when !spoilers
    expect(idRowBlind.identityLink!.knowerNames).not.toContain('守密人');

    // Public pack link appears in canon
    expect(canonBlind.rows.some((r) => r.identityLink?.mode === 'linked_mind')).toBe(true);

    // --- Scope: story (!spoilers) ---
    // Must include mira<->mask_a (player knows it + source play) and MUST NOT drag unappeared pack NPCs stranger_e/stranger_f!
    const storyBlind = relationshipMap(idx, 'story', false, player);
    expect(storyBlind.rows.some((r) => r.identityLink?.mode === 'same_body')).toBe(true);
    expect(storyBlind.rows.some((r) => r.ids?.includes('stranger_e') || r.ids?.includes('stranger_f'))).toBe(false);

    // --- Scope: shared ---
    // Pure co-occurrence only: ZERO identity links!
    const sharedMap = relationshipMap(idx, 'shared', true, player);
    expect(sharedMap.rows.some((r) => r.identityLink)).toBe(false);

    // --- Network rendering: parallel Bézier, dual-rail SVG, .cn-has-id, legend, spoiler-safe details ---
    const net = makeNetwork(null, canonBlind.rows, netDefaults(), 1200, 700);
    expect(net.kinds.get('SameBody')).toBe(1);
    expect(net.kinds.get('LinkedMind')).toBe(1);

    const html = networkHtml(net, netDefaults(), true);
    // 1-to-1 .cn-wire count matches net.edges.length; dual-rail aura uses .cn-wire-aura
    const wireMatches = html.match(/class="cn-wire /g) || [];
    expect(wireMatches).toHaveLength(net.edges.length);
    expect(html).toContain('class="cn-wire-aura cn-SameBody"');
    expect(html).toContain('class="cn-wire-aura cn-LinkedMind"');
    expect(html).toContain('cn-line cn-SameBody');
    expect(html).toContain('cn-line cn-LinkedMind');
    expect(html).toContain('表里同身');
    expect(html).toContain('神念同体');

    // Parallel edge routing: cover Bond between mira & mask_a is straight (' L'), SameBody is quadratic Bézier (' Q')!
    const sameBodyWire = html.match(/<path class="cn-wire cn-SameBody"[^>]*d="([^"]+)"/)?.[1] || '';
    expect(sameBodyWire).toMatch(/^M.+ Q.+ /);
    const sameBodyAura = html.match(/<path class="cn-wire-aura cn-SameBody"[^>]*d="([^"]+)"/)?.[1] || '';
    expect(sameBodyAura).toBe(sameBodyWire);

    // .cn-has-id outer ring appears ONLY on vertices with visible identity edges (NOT on watcher_z!)
    expect(html).toContain('cn-has-id');
    expect(html).toContain('class="cn-id-ring"');
    const watcherG = html.match(/<g class="([^"]+)"[^>]*><title>守密人<\/title>/)?.[1] || '';
    expect(watcherG).not.toContain('cn-has-id');

    // netDetails (!spoilers): renders structured pills + note + '你已知晓此关联', NEVER leaks '守密人'!
    const miraVertex = net.nodes.find((n) => n.id === 'entity:mira')!;
    const detailBlind = netDetails(net, miraVertex);
    expect(detailBlind).toContain('cn-id-pills');
    expect(detailBlind).toContain('表里同身');
    expect(detailBlind).toContain('限知');
    expect(detailBlind).toContain('暗夜行动伪装');
    expect(detailBlind).toContain('你已知晓此关联');
    expect(detailBlind).not.toContain('守密人');

    // Spoilers=true unredacts third-party knowers cleanly
    const canonSpoiler = relationshipMap(idx, 'canon', true, player);
    const netSpoiler = makeNetwork(null, canonSpoiler.rows, netDefaults(), 1200, 700);
    const detailSpoiler = netDetails(netSpoiler, netSpoiler.nodes.find((n) => n.id === 'entity:mira')!);
    expect(detailSpoiler).toContain('当前知情者：');
    expect(detailSpoiler).toContain('守密人');

    // English i18n check
    setLang('en');
    expect(t('netSameBody')).toBe('Same Body');
    expect(t('netLinkedMind')).toBe('Linked Mind');
    expect(identityLinkKnowersText({ mode: 'same_body', secrecy: 'restricted', knowerNames: [], knowerRedacted: true, source: 'pack' })).toBe('Known to you');
  });

  it('gives visible identity links +1.5e5 priority so they appear on page 1 alongside active bonds', () => {
    const rows: MapRow[] = [];
    for (let i = 0; i < 30; i++) {
      rows.push({
        ids: [`n${i}`, `m${i}`],
        a: `甲${i}`,
        b: `乙${i}`,
        state: 'now',
        source: 'pack',
        bond: `普通关系 ${i}`,
        when: null,
      });
    }
    rows.push({
      ids: ['id_a', 'id_b'],
      a: '表身份',
      b: '里身份',
      state: 'now',
      source: 'pack',
      bond: '',
      when: null,
      identityLink: {
        mode: 'same_body',
        secrecy: 'public',
        knowerNames: [],
        note: '关键身份连线',
        source: 'pack',
      },
    });
    // Default page size at 1280px is 24 -> without +1.5e5 priority, row #31 would land on page 2
    const net = makeNetwork(null, rows, netDefaults(), 1280, 760);
    expect(net.edges.some((e) => e.key === 'SameBody')).toBe(true);
  });

  it('keeps GraphPanel mode=current blind without .cg-spoil, gates mode=pack behind .cg-spoil, and renders .cg-row-identity in table view when enabled', () => {
    installMiniDom();
    const calls: Array<{ spoilers: boolean; scope: string }> = [];
    const visibleIdRow: MapRow = {
      ids: ['mira', 'mask_a'],
      a: 'Mira',
      b: '夜鸦',
      state: 'now',
      source: 'pack',
      bond: '',
      when: null,
      identityLink: {
        mode: 'same_body',
        secrecy: 'restricted',
        knowerNames: [],
        knowerRedacted: true,
        note: '台前幕后 <script>x</script>',
        source: 'pack',
      },
    };
    const g: GraphData = {
      nodes: [{ id: 'e1', title: '开局', lane: 'RUNTIME', tick: 60, when: 'D0', summary: '开局' }],
      edges: [],
      nowTick: 120,
      arcs: [],
    };
    let spoilersState = false;
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: spoilersState }),
      (v) => { spoilersState = v; },
      async () => {},
      () => [],
      () => null,
      () => null,
      (spoilers, scope) => {
        calls.push({ spoilers, scope });
        return { rows: spoilers ? [visibleIdRow] : [], hidden: 0 };
      },
    );

    // 1) mode='current' ("本局"): stays 100% blind (spoilers=false) with no .cg-spoil checkbox
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    expect(calls.at(-1)).toEqual({ spoilers: false, scope: 'story' });
    expect(root.querySelector('.cg-spoil')).toBeNull();
    expect(root.querySelectorAll('.cn-wire.cn-SameBody')).toHaveLength(0);

    // 2) mode='pack' ("原作"): starts blind (spoilers=false) with .cg-spoil checkbox present
    panel.openAt({ mode: 'pack', panel: 'relations' });
    expect(calls.at(-1)).toEqual({ spoilers: false, scope: 'canon' });
    const spoilChk = root.querySelector('.cg-spoil')!;
    expect(spoilChk).not.toBeNull();
    expect(spoilChk.checked).toBe(false);
    expect(root.querySelectorAll('.cn-wire.cn-SameBody')).toHaveLength(0);

    // 3) Checking .cg-spoil in mode='pack' passes spoilers=true and renders dual-rail identity wire
    spoilChk.checked = true;
    spoilChk.dispatchEvent({ type: 'change', target: spoilChk, bubbles: true });
    expect(calls.at(-1)).toEqual({ spoilers: true, scope: 'canon' });
    expect(root.querySelectorAll('.cn-wire.cn-SameBody')).toHaveLength(1);
    expect(root.querySelectorAll('.cn-wire-aura.cn-SameBody')).toHaveLength(1);

    // 4) Table view renders .cg-row-identity with mode/secrecy badges, escaped note, and spoiler-safe knowers
    root.querySelector('[data-act="classic"]')!.click();
    const row = root.querySelector('tr.cg-row-identity')!;
    expect(row).not.toBeNull();
    expect(row.classList.contains('cg-row-SameBody')).toBe(true);
    expect(row.textContent).toContain('表里同身');
    expect(row.textContent).toContain('限知');
    expect(row.textContent).toContain('你已知晓此关联');
    expect(row.querySelectorAll('script')).toHaveLength(0);
    expect(row.innerHTML).toContain('台前幕后 &lt;script&gt;x&lt;/script&gt;');
    expect(row.innerHTML).not.toContain('<script>');
  });

  it('verifies host ui.ts and web/app.ts forward spoilers parameter to membershipView & natureView', () => {
    const stUi = readFileSync(join(ROOT, 'src', 'hosts', 'sillytavern', 'ui.ts'), 'utf8');
    const webApp = readFileSync(join(ROOT, 'src', 'hosts', 'web', 'app.ts'), 'utf8');
    expect(stUi).toContain('(sp) => { try { return E.membershipView(sp); }');
    expect(stUi).toContain('(sp) => { try { return E.natureView(sp); }');
    expect(webApp).toContain('(sp) => { try { return engine.membershipView(sp); }');
    expect(webApp).toContain('(sp) => { try { return engine.natureView(sp); }');
  });
});

// ===========================================================================
// 3. currentGraph, epistemicDetailLines, sharedRecords & timelineData Seals
// ===========================================================================
describe('M15 UI Anti-Spoiler #3: currentGraph, epistemicDetailLines, sharedRecords & timelineData seal non-player secrets & anonymous mind-clusters', () => {
  it('seals non-player secret/restricted/secret-record runtime & settled pack occurrences, causal edges, and anonymous mind-cluster knowers', () => {
    const player = 'rt.player.hero';
    const rawPack = makeM15Pack(true);
    const pack = loadPackStrict(rawPack);
    const packEv = rawPack.events.find((e) => e.classification !== 'HARD') || rawPack.events[0];

    const secretNpcOcc: Occurrence = {
      occurrenceId: 'occ-secret-npc',
      title: '密室密谋：夜鸦换装',
      account: '夜鸦独自在地下室更换伪装并毁掉密信',
      origin: 'gm',
      time: { lo: 100, hi: 100, precision: 'minute' },
      actors: ['mask_a', 'watcher_z'],
      affected: ['twin_b'],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      visibility: { mode: 'secret', knower_ids: ['mask_a', 'watcher_z'] },
    };

    const restrictedRecordOcc: Occurrence = {
      occurrenceId: 'occ-rec-hidden',
      title: '父账本隐藏密谈',
      account: '虽然子事件标为公开但父账本记录为私密',
      origin: 'gm',
      time: { lo: 110, hi: 110, precision: 'minute' },
      actors: ['watcher_z', 'twin_b'],
      affected: [],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      visibility: { mode: 'public', knower_ids: [] },
    };

    const publicFollowupOcc: Occurrence = {
      occurrenceId: 'occ-public-after',
      title: '码头公开集市',
      account: '旅行者与港口众人照常交谈',
      origin: 'gm',
      time: { lo: 120, hi: 120, precision: 'minute' },
      actors: [player, 'twin_b'],
      affected: [],
      locations: [],
      outcome: [],
      causes: ['occ-secret-npc'], // causal edge from hidden secret occurrence -> must be dropped when !spoilers!
      refPhrases: [],
      visibility: { mode: 'public', knower_ids: [] },
    };

    const playerSecretOcc: Occurrence = {
      occurrenceId: 'occ-player-secret',
      title: '旅行者的秘密线索',
      account: '只有旅行者自己发现了暗格中的旧钥匙',
      origin: 'player',
      time: { lo: 130, hi: 130, precision: 'minute' },
      actors: [player],
      affected: [],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      visibility: { mode: 'secret', knower_ids: [player] },
    };

    // Anonymous occurrence sent by mira (same_body peer of mask_a!) where knower_ids mistakenly includes mask_a
    const anonOcc: Occurrence = {
      occurrenceId: 'occ-anon-msg',
      title: '匿名警告纸条',
      account: '门缝里塞进了一张匿名纸条提醒旅行者小心港口',
      origin: 'gm',
      time: { lo: 140, hi: 140, precision: 'minute' },
      actors: ['mira'],
      affected: [player, 'twin_b'],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      channel: 'direct_message',
      anonymous: true,
      visibility: { mode: 'restricted', knower_ids: [player, 'mask_a', 'mira', 'twin_b'] },
    };

    // Settled pack occurrence that is secret & non-player-visible
    const settledSecretPackOcc: Occurrence = {
      occurrenceId: 'occ-pack-secret',
      packEventId: packEv.id,
      title: '幕后秘密结算',
      account: '只有守密人见证了这场幕后变动',
      origin: 'offscreen',
      time: { lo: 90, hi: 90, precision: 'minute' },
      actors: ['watcher_z'],
      affected: ['mask_a'],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      visibility: { mode: 'secret', knower_ids: ['watcher_z'] },
    };

    const records: LedgerRecord[] = [
      makeSeedRecord(player, '旅行者'),
      makeOccRecord('rec-secret-npc', secretNpcOcc),
      makeOccRecord('rec-rec-hidden', restrictedRecordOcc, { mode: 'secret', knower_ids: ['watcher_z'] }),
      makeOccRecord('rec-public-after', publicFollowupOcc),
      makeOccRecord('rec-player-secret', playerSecretOcc),
      makeOccRecord('rec-anon', anonOcc),
      {
        recordId: 'rec-pack-settle',
        sequence: _seq++,
        commitId: 'c-settle',
        branchId: 'b1',
        kind: 'canon_disposition',
        storyTime: { lo: 90, hi: 90, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: ['occ-pack-secret'],
        packEventId: packEv.id,
        disposition: 'occurred',
        visibility: { mode: 'secret', knower_ids: ['watcher_z'] },
        summary: 'secret settled pack event',
        evidenceKind: 'direct',
        occurrences: [settledSecretPackOcc],
      },
    ];

    const state = reduce(pack, records);
    const idx = new WorldIndex(pack, state);

    // --- 1) currentGraph with spoilers=false ---
    const gBlind = currentGraph(pack, state, null, false, [], { index: idx, player });
    const idsBlind = new Set(gBlind.nodes.map((n) => n.id));
    expect(idsBlind.has('occ-secret-npc')).toBe(false);
    expect(idsBlind.has('occ-rec-hidden')).toBe(false);
    expect(idsBlind.has('occ-public-after')).toBe(true);
    expect(idsBlind.has('occ-player-secret')).toBe(true);
    expect(idsBlind.has('occ-anon-msg')).toBe(true);

    // Search via filteredGraph cannot discover hidden secret occurrences
    expect(filteredGraph(gBlind, { ...defaultFilter(), q: '密室密谋' }, false).nodes).toHaveLength(0);
    expect(filteredGraph(gBlind, { ...defaultFilter(), q: '父账本隐藏' }, false).nodes).toHaveLength(0);

    // Causal edge touching hidden occ-secret-npc MUST be dropped
    expect(gBlind.edges.some((e) => e.from === 'occ-secret-npc' || e.to === 'occ-secret-npc')).toBe(false);

    // Non-player-visible settled pack occurrence must be redacted (removed for non-HARD, masked for HARD)
    const settledNode = gBlind.nodes.find((n) => n.id === packEv.id);
    if (packEv.classification === 'HARD') {
      expect(settledNode?.masked).toBe(true);
      expect(settledNode?.account).toBeUndefined();
      expect(settledNode?.refs).toEqual([]);
    } else {
      expect(settledNode).toBeUndefined();
    }

    // Anonymous occurrence epistemicDetailLines hides BOTH mira AND her same_body peer mask_a ('夜鸦')!
    const anonNode = gBlind.nodes.find((n) => n.id === 'occ-anon-msg')!;
    const detailText = (anonNode.detail || []).join('\n');
    expect(detailText).toContain('旅行者');
    expect(detailText).toContain('云舟');
    expect(detailText).not.toContain('Mira');
    expect(detailText).not.toContain('夜鸦');
    expect((anonNode.refs || []).some((r) => r.id === 'mira' || r.id === 'mask_a')).toBe(false);

    // Even calling currentGraph WITHOUT explicit viewer still auto-detects rt.player.* and seals NPC-only secrets
    const gBlindNoViewer = currentGraph(pack, state, null, false);
    expect(gBlindNoViewer.nodes.some((n) => n.id === 'occ-secret-npc')).toBe(false);
    expect(gBlindNoViewer.nodes.some((n) => n.id === 'occ-rec-hidden')).toBe(false);
    expect(gBlindNoViewer.nodes.some((n) => n.id === 'occ-player-secret')).toBe(true);

    // --- 2) currentGraph with spoilers=true reveals all ---
    const gSpoiler = currentGraph(pack, state, null, true, [], { index: idx, player });
    expect(gSpoiler.nodes.some((n) => n.id === 'occ-secret-npc')).toBe(true);
    expect(gSpoiler.nodes.some((n) => n.id === 'occ-rec-hidden')).toBe(true);
    expect(gSpoiler.edges.some((e) => e.from === 'occ-secret-npc' && e.to === 'occ-public-after')).toBe(true);

    // --- 3) sharedRecords via relationshipMap('shared', false) seals secret, secret-record, AND anonymous actors ---
    const sharedBlind = relationshipMap(idx, 'shared', false, player);
    const sharedText = JSON.stringify(sharedBlind.rows);
    expect(sharedText).not.toContain('密室密谋');
    expect(sharedText).not.toContain('父账本隐藏');
    // Anonymous sender mira MUST NOT get a shared-event link to player or twin_b!
    expect(sharedBlind.rows.some((r) => r.ids?.includes('mira'))).toBe(false);
    // Public event co-occurrence (player <-> twin_b) IS preserved!
    expect(sharedBlind.rows.some((r) => r.ids?.includes(player) && r.ids?.includes('twin_b'))).toBe(true);
    expect(sharedText).toContain('码头公开集市');

    // With spoilers=true, sharedRecords reveals the hidden co-occurrences
    const sharedSpoiler = relationshipMap(idx, 'shared', true, player);
    expect(JSON.stringify(sharedSpoiler.rows)).toContain('密室密谋');
  });

  it('passes player & playerIdentitySource through timelineData(engine) into currentGraph', async () => {
    const x = makeEngine();
    (x.host as any).persona = () => ({ name: 'Mira', description: 'Harbor medic.' });
    x.model.on('profile', null, {
      player: { name: 'Mira', aliases: [], summary: 'Harbor medic.', public_identity: 'medic' },
      affiliations: [],
      places: [],
      resources: [],
      goals: [],
      relationships: [],
      knowers: [],
      uncertain: [],
    });
    await x.engine.bind(JSON.stringify(makeM15Pack(true)), { startTick: tick(1, 6, 0), mode: 'new' });
    await x.engine.reconcile('test');
    x.host.addUser('Walk to the pier.');
    x.model.draft('Morning at the harbor. [M0]');
    await x.engine.runOperation('normal');
    const cur = x.engine.current!;
    const player = cur.index.playerId!;
    expect(player).toBeTruthy();
    const boundIndex = projectPlayerIdentity(cur.index, {
      packHash: x.engine.campaign()!.packHash,
      playerIdentity: { playerId: player, sourceId: 'mira', packHash: x.engine.campaign()!.packHash },
    });
    expect(playerIdentitySource(boundIndex)).toBe('mira');
    // Inject both a player-bound-sourceId secret occurrence (should be VISIBLE) and an NPC-only secret occurrence (should be HIDDEN)
    boundIndex.state.occurrences.set('occ-bound-secret', {
      occurrenceId: 'occ-bound-secret',
      title: '绑定原身私密记忆',
      account: '主角以原身视角知晓的私密线索',
      origin: 'gm',
      time: { lo: tick(1, 7, 0), hi: tick(1, 7, 0), precision: 'minute' },
      actors: ['mira'],
      affected: [],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      kind: 'world_event',
      sourceMessageIds: [],
      visibility: { mode: 'secret', knower_ids: ['mira'] },
      recordId: 'rec-bound',
      seq: 500,
      commitId: 'c1',
    });
    boundIndex.state.occurrences.set('occ-other-secret', {
      occurrenceId: 'occ-other-secret',
      title: '外人密室事件',
      account: '完全与玩家无关的秘密',
      origin: 'gm',
      time: { lo: tick(1, 7, 30), hi: tick(1, 7, 30), precision: 'minute' },
      actors: ['watcher_z'],
      affected: [],
      locations: [],
      outcome: [],
      causes: [],
      refPhrases: [],
      kind: 'world_event',
      sourceMessageIds: [],
      visibility: { mode: 'secret', knower_ids: ['watcher_z'] },
      recordId: 'rec-other',
      seq: 501,
      commitId: 'c2',
    });
    (x.engine as any).current = { ...cur, index: boundIndex };
    const tl = timelineData(x.engine);
    expect(tl.spoilers).toBe(false);
    expect(tl.current!.nodes.some((n) => n.id === 'occ-bound-secret')).toBe(true);
    expect(tl.current!.nodes.some((n) => n.id === 'occ-other-secret')).toBe(false);
    void player;
  });
});

// ===========================================================================
// 4. Atlas UI Helpers, Collapsible Anti-Spoiler Manager & CSS Contracts
// ===========================================================================
describe('M15 UI Anti-Spoiler #4: Atlas UI helpers, counts-only banners, collapsible closed-by-default manager & CSS', () => {
  it('withPreservedItemMeta preserves deep-cloned identityLinks on person edits and drops them on kind switch', () => {
    const orig = {
      ...item({ kind: 'person', name: '甲', text: '旧简介', quote: '原文引文', aliases: ['阿甲'] }),
      identityLinks: [{ target: '夜鸦', mode: 'same_body', secrecy: 'secret', note: '暗中化名' }],
    };

    const edited = withPreservedItemMeta(
      { kind: 'person', name: '甲', text: '新简介', quote: '原文引文', aliases: [] },
      orig as any,
    );
    expect(edited.aliases).toBeUndefined();
    expect(edited.identityLinks).toEqual(orig.identityLinks);
    expect(edited.identityLinks).not.toBe(orig.identityLinks);

    const switched = withPreservedItemMeta(
      { kind: 'org', name: '甲会', text: '改成组织', quote: '原文引文' },
      orig as any,
    );
    expect(switched.identityLinks).toBeUndefined();
  });

  it('aliasScanSignature reacts to identityLinks & rejectedIdentityLinks changes, and button/pack count formatters never print names', () => {
    const unit: Unit = {
      hash: 'u-1',
      refs: [{ book: '主书', uid: '1', title: '人物', part: 1 }],
      lane: '人物关系',
      keys: [],
      body: '甲与夜鸦',
    };
    const cache: Cache = {};
    const cfg0 = emptyAliasConfig();
    const cfg1 = upsertIdentityLink(cfg0, { a: '林雾', b: '暗影代行者', mode: 'same_body', secrecy: 'secret', auto: true });
    const cfg2: AliasMergeConfig = { ...cfg1, rejectedIdentityLinks: [{ a: '甲', b: '乙' }] };

    const sig0 = aliasScanSignature([unit], cache, cfg0);
    const sig1 = aliasScanSignature([unit], cache, cfg1);
    const sig2 = aliasScanSignature([unit], cache, cfg2);
    expect(sig1).not.toBe(sig0);
    expect(sig2).not.toBe(sig1);

    const btnText = formatAliasButtonLabel({
      candidateCount: 0,
      mergeCount: 0,
      sourceAutoCount: 0,
      identityLinkCount: 3,
    });
    expect(btnText).toBe('整理重名与别名（身份连线 3 条）');
    expect(btnText).not.toContain('林雾');
    expect(btnText).not.toContain('暗影代行者');

    const packCountsText = formatPackCounts('当前包', { entities: 10, relations: 5, events: 8, identity_links: 2, total: 25 });
    expect(packCountsText).toContain('身份连线 2');
    expect(packCountsText).not.toContain('林雾');
    const legacyCountsText = formatPackCounts('旧包', { entities: 10, relations: 5, events: 8, identity_links: 0, total: 23 });
    expect(legacyCountsText).not.toContain('身份连线');
  });

  it('collectSourceIdentityLinks reads source person identityLinks while skipping saved/rejected/gated entries', () => {
    const uNormal: Unit = { hash: 'h1', refs: [{ book: 'B', uid: '1', title: 'P1', part: 1 }], lane: '人物关系', keys: [], body: '正文' };
    const uGated: Unit = { hash: 'h2', refs: [{ book: 'B', uid: '2', title: 'P2', part: 1 }], lane: '人物关系', keys: [], body: '正文', gate: { kind: 'flag', text: 'cond' } as any };
    const cache: Cache = {
      h1: {
        items: [
          {
            ...item({ kind: 'person', name: '林雾', text: '正文', quote: '正文' }),
            identityLinks: [
              { target: '夜鸦', mode: 'same_body', secrecy: 'secret', note: '暗中化身' },
              { target: '被拒者', mode: 'linked_mind', secrecy: 'secret' },
            ],
          } as any,
        ],
        skip: '', issues: [], reviewed: true, approved: true, model: 'm', reviewer: 'r',
      },
      h2: {
        items: [
          {
            ...item({ kind: 'person', name: '门禁人', text: '正文', quote: '正文' }),
            identityLinks: [{ target: '隐藏体', mode: 'same_body', secrecy: 'secret' }],
          } as any,
        ],
        skip: '', issues: [], reviewed: true, approved: true, model: 'm', reviewer: 'r',
      },
    };
    const cfg: AliasMergeConfig = { version: 1, merges: [], dismissed: [], rejectedIdentityLinks: [{ a: '林雾', b: '被拒者' }] };
    const found = collectSourceIdentityLinks([uNormal, uGated], cache, cfg);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ a: '林雾', b: '夜鸦', mode: 'same_body', secrecy: 'secret', origin: 'source' });
  });

  it('openAtlas aliases modal renders closed-by-default spoiler-shielded manager, counts-only button, canSaveNow/undoAllAuto for 0-merge+N-link cards, and full CRUD guardrails', async () => {
    const { body } = installMiniDom();
    installMockIndexedDb();
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        currentUser: { handle: 'tester' },
        characters: [{ name: '测试角色卡', avatar: 'm15-card.png', data: { extensions: { world: '测试世界书' } } }],
        characterId: 0,
        chatMetadata: {},
        mainApi: 'openai',
        getChatCompletionModel: () => 'demo-model',
        loadWorldInfo: vi.fn(async () => ({
          entries: {
            0: { uid: 1, comment: '人物 · 林雾', content: '林雾是港口居民。', key: ['林雾'] },
            1: { uid: 2, comment: '人物 · 暗影代行者', content: '暗影代行者活跃在夜间。', key: ['暗影代行者'] },
            2: { uid: 3, comment: '人物 · 守密人', content: '守密人掌管档案。', key: ['守密人'] },
            3: { uid: 4, comment: '人物 · 银铃', content: '银铃是灯塔学徒。', key: ['银铃'] },
          },
        })),
      }),
    });

    const { booksForCard, scanBooks } = await import('../../src/hosts/sillytavern/atlas-source');
    const { account, localRecord } = await import('../../src/hosts/sillytavern/world-files');
    const { updateCardPeriodState } = await import('../../src/hosts/sillytavern/atlas-aliases');

    const set = await booksForCard();
    const scanned = await scanBooks(set, new AbortController().signal);
    const cacheKey = 'atlas-v1:' + account() + ':' + set.card;
    const cache: Cache = {};
    for (const u of scanned.units) {
      const name = u.refs[0].title.replace(/^人物 · /, '');
      cache[u.hash] = {
        items: [item({ kind: 'person', name, text: `${name}的简介`, quote: `${name}` })],
        skip: '', issues: [], reviewed: true, approved: true, model: 'demo', reviewer: 'demo',
      };
    }
    await localRecord(account(), cacheKey, 'write', cache);

    // Seed 0 merges + 1 AI identity link (tests Pitfall #2: canSaveNow & undoAllAuto must still show!)
    const seededAliases = upsertIdentityLink(emptyAliasConfig(), {
      a: '林雾',
      b: '暗影代行者',
      mode: 'same_body',
      secrecy: 'secret',
      note: 'AI 识别出的表里身份',
      auto: true,
    });
    await updateCardPeriodState(account(), set.card, { aliases: seededAliases });

    const fakeHost: any = { chatId: () => 'chat-m15', getCampaign: () => null };
    const fakeEngine: any = { isBusy: () => false, status: { phase: 'idle' } };
    await openAtlas(fakeHost, fakeEngine, () => {}, undefined, undefined, undefined, { initialView: 'aliases' });

    const dialog = body.querySelector('#ce-atlas')!;
    await waitUntil(() => !!dialog.querySelector('.at-idlink-panel'), 1500, 'aliases modal rendered');

    // 1) #at-aliases-btn displays counts ONLY (zero linked names!)
    const aliasBtn = dialog.querySelector('#at-aliases-btn')!;
    expect(aliasBtn.textContent).toContain('身份连线 1 条');
    expect(aliasBtn.textContent).not.toContain('林雾');
    expect(aliasBtn.textContent).not.toContain('暗影代行者');

    // 2) <details class="at-idlink-panel"> is CLOSED by default with anti-spoiler summary (zero names in summary!)
    const details = dialog.querySelector('.at-idlink-panel')!;
    expect(details.open).toBe(false);
    expect(details.hasAttribute('open')).toBe(false);
    const summary = details.querySelector('summary')!;
    expect(summary.textContent).toContain('身份连线管理（共 1 条');
    expect(summary.textContent).toContain('默认自动生效');
    expect(summary.textContent).toContain('防剧透折叠');
    expect(summary.textContent).not.toContain('林雾');
    expect(summary.textContent).not.toContain('暗影代行者');

    // 3) With 0 merges + 1 AI identity link: BOTH Save CTA (canSaveNow) and Bulk Undo (undoAllAuto) are visible!
    expect(dialog.querySelector('[data-alias-act="gotoSave"]')).not.toBeNull();
    expect(dialog.querySelector('[data-alias-act="undoAllAuto"]')).not.toBeNull();
    expect(dialog.querySelector('[data-alias-act="undoAutoIdLinks"]')).not.toBeNull();

    // 4) Guardrail: adding self-link A === B shows clear Chinese error feedback
    details.open = true;
    dialog.querySelector('#at-idlink-a')!.value = '林雾';
    dialog.querySelector('#at-idlink-b')!.value = '林雾';
    dialog.querySelector('[data-alias-act="addIdLink"]')!.click();
    await waitUntil(() => dialog.querySelector('#at-alias-feedback')!.textContent.includes('同一人物'), 1500, 'self-link error');
    expect(dialog.querySelector('#at-alias-feedback')!.classList.contains('ws-error')).toBe(true);

    // 5) Add a valid manual linked_mind link -> persists, increments count to 2
    dialog.querySelector('#at-idlink-a')!.value = '守密人';
    dialog.querySelector('#at-idlink-b')!.value = '银铃';
    dialog.querySelector('#at-idlink-mode')!.value = 'linked_mind';
    dialog.querySelector('#at-idlink-secrecy')!.value = 'restricted';
    dialog.querySelector('#at-idlink-knowers')!.value = '林雾';
    dialog.querySelector('#at-idlink-note')!.value = '心念相连';
    dialog.querySelector('[data-alias-act="addIdLink"]')!.click();
    await waitUntil(() => dialog.querySelector('#at-aliases-btn')!.textContent.includes('身份连线 2 条'), 1500, 'manual link added');

    // 6) Bulk undo AI identity links removes ONLY the AI link (keeps manual link 守密人 <-> 银铃) and prints counts only!
    dialog.querySelector('[data-alias-act="undoAutoIdLinks"]')!.click();
    await waitUntil(() => dialog.querySelector('#at-aliases-btn')!.textContent.includes('身份连线 1 条'), 1500, 'AI link undone');
    const fb = dialog.querySelector('#at-alias-feedback')!.textContent;
    expect(fb).toContain('已撤销 1 条 AI 识别身份连线');
    expect(fb).not.toContain('暗影代行者');
    expect(dialog.querySelector('.at-idlink-list')!.textContent).toContain('守密人');
    expect(dialog.querySelector('.at-idlink-list')!.textContent).toContain('银铃');

    // 7) Inline edit on remaining link promotes/updates mode & note cleanly
    dialog.querySelector('[data-alias-act="editIdLink"]')!.click();
    await waitUntil(() => !!dialog.querySelector('.at-idlink-row.is-editing'), 1500, 'inline editor open');
    dialog.querySelector('.at-idlink-edit-note')!.value = '已修订备注';
    dialog.querySelector('[data-alias-act="saveEditIdLink"]')!.click();
    await waitUntil(() => dialog.querySelector('.at-idlink-list')!.textContent.includes('已修订备注'), 1500, 'inline edit saved');

    // 8) Guardrail: merging endpoints already collapsed by merge blocks identity link
    const withMerge = addAliasMerge(emptyAliasConfig(), { kind: 'person', from: '别名X', to: '主名Y' });
    expect(() => upsertIdentityLink(withMerge, { a: '别名X', b: '主名Y', mode: 'same_body', secrecy: 'secret' })).toThrow(/已被别名规则合并/);
  });

  it('defines dark + light M15 styles for SameBody/LinkedMind dual-rail wires, node rings, table rows & mobile Atlas modal', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    expect(css).toContain('.cn-wire.cn-SameBody');
    expect(css).toContain('#e5a94c');
    expect(css).toContain('#b87414');
    expect(css).toContain('.cn-wire.cn-LinkedMind');
    expect(css).toContain('#d473b8');
    expect(css).toContain('#a13a86');
    expect(css).toContain('.cn-wire-aura.cn-SameBody');
    expect(css).toContain('.cn-wire-aura.cn-LinkedMind');
    expect(css).toContain('.cn-node.cn-has-id .cn-id-ring');
    expect(css).toContain('tr.cg-row-identity');
    expect(css).toContain('#ce-atlas .at-idlink-panel');
    expect(css).toContain('#ce-atlas .at-idlink-row');
    expect(css).toContain('#ce-atlas .at-idlink-manual');
    expect(css).toMatch(/@media\s*\(max-width:680px\)[\s\S]*#ce-atlas\s+\.at-idlink-manual/);
  });
});
