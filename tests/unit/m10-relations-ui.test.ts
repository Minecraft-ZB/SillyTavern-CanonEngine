import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RelationshipScope } from '../../src/core/runtime/relationship-map';
import { GraphPanel, type GraphData, type RelationsView } from '../../src/core/ui/graph';
import { setLang, t } from '../../src/core/ui/i18n';

const ROOT = process.cwd();

// ---------------------------------------------------------------------------
// Minimal DOM harness for Node-only Vitest
// ---------------------------------------------------------------------------
class MiniClassList {
  private set = new Set<string>();
  constructor(private el: MiniEl) {}
  syncFromAttr(val: string) { this.set = new Set(val.split(/\s+/).filter(Boolean)); }
  private flush() { this.el._attrs.set('class', [...this.set].join(' ')); }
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
}

class MiniStyle {
  private map = new Map<string, string>();
  display = '';
  setProperty(k: string, v: string) { this.map.set(k, v); }
  removeProperty(k: string) { this.map.delete(k); }
  getPropertyValue(k: string) { return this.map.get(k) || ''; }
}

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'col', 'area', 'base', 'embed', 'param', 'source', 'track', 'wbr', 'path', 'rect', 'line', 'circle', 'polygon']);

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function kebabOf(s: string): string {
  return s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
}

class MiniEl {
  tagName: string;
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  _parts: Array<string | MiniEl> = [];
  _attrs = new Map<string, string>();
  classList: MiniClassList;
  style = new MiniStyle();
  hidden = false;
  disabled = false;
  checked = false;
  value = '';
  tabIndex = 0;
  scrollTop = 0;
  scrollLeft = 0;
  clientWidth = 1280;
  clientHeight = 760;
  offsetWidth = 1280;
  offsetHeight = 760;
  isConnected = true;
  private listeners = new Map<string, Array<(e: any) => void>>();
  onclick: ((e: any) => void) | null = null;
  onkeydown: ((e: any) => void) | null = null;
  dataset: Record<string, string>;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new MiniClassList(this);
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_, prop) => (typeof prop === 'string' ? this._attrs.get('data-' + kebabOf(prop)) : undefined),
      set: (_, prop, val) => {
        if (typeof prop === 'string') this._attrs.set('data-' + kebabOf(prop), String(val));
        return true;
      },
    });
  }

  get id() { return this._attrs.get('id') || ''; }
  set id(v: string) { this._attrs.set('id', v); }
  get className() { return this._attrs.get('class') || ''; }
  set className(v: string) { this.setAttribute('class', v); }
  get previousElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i > 0 ? this.parentElement.children[i - 1] : null;
  }
  get nextElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i >= 0 && i + 1 < this.parentElement.children.length ? this.parentElement.children[i + 1] : null;
  }
  get childNodes() { return this._parts; }
  get rows(): MiniEl[] { return this.querySelectorAll('tr'); }
  get cells(): MiniEl[] { return this.children.filter((c) => c.tagName === 'TD' || c.tagName === 'TH'); }
  get cellIndex(): number { return this.parentElement ? this.parentElement.cells.indexOf(this) : -1; }

  setAttribute(k: string, v: string) {
    const key = k.toLowerCase();
    this._attrs.set(key, String(v));
    if (key === 'class') this.classList.syncFromAttr(String(v));
    if (key === 'hidden') this.hidden = true;
    if (key === 'disabled') this.disabled = true;
    if (key === 'checked') this.checked = true;
    if (key === 'value') this.value = String(v);
  }
  getAttribute(k: string) { return this._attrs.get(k.toLowerCase()) ?? null; }
  hasAttribute(k: string) {
    const key = k.toLowerCase();
    if (key === 'hidden') return this.hidden || this._attrs.has('hidden');
    if (key === 'disabled') return this.disabled || this._attrs.has('disabled');
    if (key === 'checked') return this.checked || this._attrs.has('checked');
    return this._attrs.has(key);
  }
  removeAttribute(k: string) {
    const key = k.toLowerCase();
    this._attrs.delete(key);
    if (key === 'hidden') this.hidden = false;
    if (key === 'disabled') this.disabled = false;
    if (key === 'checked') this.checked = false;
  }

  get textContent(): string {
    return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._parts = v ? [String(v)] : [];
  }
  get innerHTML(): string {
    return this._parts.map((p) => (typeof p === 'string' ? p : p.outerHTML)).join('');
  }
  set innerHTML(html: string) {
    this.children = [];
    this._parts = [];
    parseHtmlInto(this, String(html || ''));
  }
  get outerHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = [...this._attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
    return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
  }

  insertAdjacentHTML(pos: 'afterend' | 'beforeend', html: string) {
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
          anchor.after(p);
          anchor = p;
        }
      }
    }
  }

  append(...nodes: Array<MiniEl | string>) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this._parts.push(n);
      } else {
        if (n.parentElement) n.remove();
        n.parentElement = this;
        this.children.push(n);
        this._parts.push(n);
      }
    }
  }
  appendChild(n: MiniEl) { this.append(n); return n; }
  replaceChildren(...nodes: Array<MiniEl | string>) {
    this.children = [];
    this._parts = [];
    this.append(...nodes);
  }
  before(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci, 0, el);
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts.splice(pi, 0, el);
  }
  after(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci + 1, 0, el);
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts.splice(pi + 1, 0, el);
  }
  replaceWith(el: MiniEl) {
    if (!this.parentElement) return;
    const p = this.parentElement;
    el.parentElement = p;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children[ci] = el;
    const pi = p._parts.indexOf(this);
    if (pi >= 0) p._parts[pi] = el;
    this.parentElement = null;
  }
  remove() {
    if (!this.parentElement) return;
    const p = this.parentElement;
    p.children = p.children.filter((c) => c !== this);
    p._parts = p._parts.filter((c) => c !== this);
    this.parentElement = null;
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
  dispatchEvent(ev: any) {
    const event = typeof ev === 'string' ? { type: ev } : ev;
    event.target ??= this;
    event.preventDefault ??= () => {};
    event.stopPropagation ??= () => { event._stopped = true; };
    let cur: MiniEl | null = this;
    while (cur) {
      event.currentTarget = cur;
      if (event.type === 'click' && cur.onclick) cur.onclick(event);
      if (event.type === 'keydown' && cur.onkeydown) cur.onkeydown(event);
      for (const fn of cur.listeners.get(event.type) || []) fn(event);
      if (event._stopped || event.bubbles === false) break;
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
  closest<T extends MiniEl = MiniEl>(selector: string): T | null {
    let cur: MiniEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur as T;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll<T extends MiniEl = MiniEl>(selector: string): T[] {
    const out: T[] = [];
    const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
    const walk = (el: MiniEl) => {
      for (const c of el.children) {
        if (parts.some((p) => matchComplex(c, p, this))) out.push(c as T);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector<T extends MiniEl = MiniEl>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null;
  }
}

function matchCompound(el: MiniEl, sel: string): boolean {
  if (!sel) return false;
  let rest = sel;
  const notRe = /:not\(([^)]+)\)/g;
  const nots: string[] = [];
  rest = rest.replace(notRe, (_, inner) => { nots.push(inner.trim()); return ''; });
  for (const n of nots) if (matchCompound(el, n)) return false;

  const attrRe = /\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  const attrs: Array<[string, string | undefined]> = [];
  rest = rest.replace(attrRe, (_, k, v1, v2, v3) => {
    attrs.push([k.trim().toLowerCase(), v1 ?? v2 ?? v3]);
    return '';
  });
  for (const [k, v] of attrs) {
    if (v === undefined) {
      if (!el.hasAttribute(k)) return false;
    } else {
      const actual = el.getAttribute(k);
      if (actual !== v.replace(/\\(.)/g, '$1')) return false;
    }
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
  const tokens = selector.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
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
      top._parts.push(decodeEntities(m[5]));
    } else if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeTag) { stack.length = i; break; }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = new MiniEl(tag);
      const attrStr = m[3] || '';
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr))) {
        const k = am[1];
        const v = am[2] ?? am[3] ?? am[4] ?? '';
        el.setAttribute(k, decodeEntities(v));
      }
      top.append(el);
      if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
    }
  }
}

function installMiniDom(width = 1440, height = 900) {
  const body = new MiniEl('body');
  const doc = { body, activeElement: null, createElement: (tag: string) => new MiniEl(tag) };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', MiniEl);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  vi.stubGlobal('matchMedia', () => ({ matches: width <= 760 }));
  const lsMap = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem(k: string) { return lsMap.get(k) ?? null; },
    setItem(k: string, v: string) { lsMap.set(k, String(v)); },
    removeItem(k: string) { lsMap.delete(k); },
  });
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/([^\w-])/g, '\\$1') });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { cb(); return 0; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  return { body };
}

function makeLargeRelations(count = 64): RelationsView {
  const rows: RelationsView['rows'] = [];
  for (let i = 0; i < count; i++) {
    const aIdx = Math.floor(i / 4);
    const bIdx = i + 1;
    rows.push({
      a: `人物${aIdx}`,
      b: `人物${bIdx}`,
      ids: [`p${aIdx}`, `p${bIdx}`],
      bond: i === 0 ? '同舟共济的搭档' : `旧识 #${i}`,
      state: 'now',
      source: 'pack',
      when: i === 0 ? 'D2 09:00' : null,
      ...(i === 0 ? {
        history: [
          { phase: 'past', source: 'pack', when: null, bond: '初次相识的同行者' },
          { phase: 'now', source: 'play', when: 'D2 09:00', bond: '同舟共济的搭档', why: '并肩守住了北岸灯塔' },
        ],
      } : {}),
    });
  }
  return { rows, hidden: 0 };
}

function emptyGraph(): GraphData {
  return { nodes: [], edges: [], nowTick: 120, arcs: [] };
}

afterEach(() => {
  setLang('zh');
  vi.unstubAllGlobals();
});

describe('M10 Relations UI #1: paged vs showAll toggle, Obsidian hover/click focus & centerVertex', () => {
  it('switches between paged and showAll cleanly, applies hover dim/highlight, and centers clicked detail neighbor at readable zoom', () => {
    installMiniDom(1440, 900);
    const rels = makeLargeRelations(60);
    const g: GraphData = {
      nodes: [{ id: 'e1', title: '开局', lane: 'RUNTIME', tick: 60, when: 'D0', summary: '开局' }],
      edges: [], nowTick: 120, arcs: [],
    };
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => rels,
    );

    panel.openAt({ mode: 'pack', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    // Default: paged mode active (aria-pressed=true on net-paged, false on net-show-all)
    const pagedBtn = root.querySelector('[data-act="net-paged"]')!;
    const allBtn = root.querySelector('[data-act="net-show-all"]')!;
    expect(pagedBtn.getAttribute('aria-pressed')).toBe('true');
    expect(allBtn.getAttribute('aria-pressed')).toBe('false');
    expect(allBtn.textContent).toContain('60');
    const pagedWireCount = root.querySelectorAll('.cn-wire').length;
    expect(pagedWireCount).toBeLessThan(60);

    // Switch to showAll -> renders all 60 relations, sets data-show-all="true" and data-large="true"
    allBtn.click();
    expect(root.querySelector('[data-act="net-show-all"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-act="net-paged"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelectorAll('.cn-wire')).toHaveLength(60);
    const work = root.querySelector('.cn-work')!;
    expect(work.dataset.showAll).toBe('true');
    expect(work.dataset.large).toBe('true');

    // Hover a node with mouse -> highlights that node & its edges, dims unrelated nodes/wires
    const svg = root.querySelector('.cn-svg')!;
    const node0 = svg.querySelector('.cn-node[data-vertex="0"]')!;
    node0.dispatchEvent({ type: 'pointerover', pointerType: 'mouse', buttons: 0, bubbles: true });
    expect(node0.classList.contains('cn-selected')).toBe(true);
    expect(svg.querySelectorAll('.cn-wire.cn-highlight').length).toBeGreaterThan(0);
    expect(svg.querySelectorAll('.cn-node.cn-dim').length).toBeGreaterThan(0);
    expect(svg.querySelectorAll('.cn-wire.cn-dim').length).toBeGreaterThan(0);

    // Pointer leave restores un-selected state cleanly
    node0.dispatchEvent({ type: 'pointerout', pointerType: 'mouse', relatedTarget: svg, bubbles: true });
    expect(svg.querySelectorAll('.cn-node.cn-dim')).toHaveLength(0);
    expect(svg.querySelectorAll('.cn-wire.cn-highlight')).toHaveLength(0);

    // Click node0 -> opens detail with connected character buttons; clicking a detail neighbor centers viewBox at readable zoom!
    node0.click();
    const detail = root.querySelector('.cg-detail')!;
    expect(detail.hidden).toBe(false);
    const neighborBtn = detail.querySelector('button[data-vertex]')!;
    expect(neighborBtn).not.toBeNull();
    const vbBefore = svg.getAttribute('viewBox')!;
    const beforeW = Number(vbBefore.split(' ')[2]);
    neighborBtn.click();
    const vbAfter = svg.getAttribute('viewBox')!;
    const afterW = Number(vbAfter.split(' ')[2]);
    // Panoramic view was zoomed out; clicking neighbor smoothly brings viewBox to readable width (~1.05 * cw)
    expect(vbAfter).not.toBe(vbBefore);
    expect(afterW).toBeLessThanOrEqual(beforeW);
    expect(afterW).toBeLessThan(1600);

    // Switch back to paged -> restores paged count cleanly
    root.querySelector('[data-act="net-paged"]')!.click();
    expect(root.querySelector('[data-act="net-paged"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('.cn-wire').length).toBeLessThan(60);
  });
});

describe('M10 Relations UI #2: canon base overlay toggle & table evolution timeline fold', () => {
  it('passes includeCanonBase to getRelations, resets on close, and renders PackBase badge + timeline fold in table view', () => {
    installMiniDom(1440, 900);
    const calls: Array<{ spoilers: boolean; scope: RelationshipScope; overlay?: boolean }> = [];
    const storyRows: RelationsView['rows'] = [
      {
        a: '林雾', b: '沈默', ids: ['p_lin', 'p_shen'], bond: '临时盟友', state: 'now', source: 'play', when: 'D1 10:00',
        history: [
          { phase: 'past', source: 'pack', when: null, bond: '互相戒备的陌生人' },
          { phase: 'now', source: 'play', when: 'D1 10:00', bond: '临时盟友', why: '共同躲过巡逻队' },
        ],
      },
    ];
    const overlayRow: RelationsView['rows'][number] = {
      a: '沈默', b: '周临', ids: ['p_shen', 'p_zhou'], bond: '旧日同窗', state: 'now', source: 'pack', overlay: true, when: null,
    };

    const g: GraphData = {
      nodes: [{ id: 'e1', title: '开局', lane: 'RUNTIME', tick: 60, when: 'D0', summary: '开局' }],
      edges: [], nowTick: 120, arcs: [],
    };
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      (spoilers, scope, includeCanonBase) => {
        calls.push({ spoilers, scope, overlay: includeCanonBase });
        return { rows: includeCanonBase ? [...storyRows, overlayRow] : [...storyRows], hidden: 0 };
      },
    );

    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    // Default: includeCanonBase = false, checkbox visible in story mode
    const chk = root.querySelector('.cn-canon-base')!;
    expect(chk).not.toBeNull();
    expect(chk.checked).toBe(false);
    expect(calls.at(-1)).toMatchObject({ scope: 'story', overlay: false });
    expect(root.querySelectorAll('.cn-wire.cn-PackBase')).toHaveLength(0);

    // Toggle includeCanonBase ON -> passes true, draws dashed PackBase wire!
    chk.checked = true;
    chk.dispatchEvent({ type: 'change', target: chk, bubbles: true });
    expect(calls.at(-1)).toMatchObject({ scope: 'story', overlay: true });
    expect(root.querySelectorAll('.cn-wire.cn-PackBase')).toHaveLength(1);

    // Switch to table view -> renders 原作基础 badge on overlay row & <details class="cn-timeline-fold"> on multi-stage row
    root.querySelector('[data-act="classic"]')!.click();
    const tbl = root.querySelector('.cg-relations')!;
    expect(tbl).not.toBeNull();
    expect(tbl.querySelector('.cn-overlay-badge')!.textContent).toContain('原作基础');
    const fold = tbl.querySelector('details.cn-timeline-fold')!;
    expect(fold).not.toBeNull();
    expect(fold.querySelector('summary')!.textContent).toContain('关系演变（2 阶段）');
    expect(fold.textContent).toContain('互相戒备的陌生人');
    expect(fold.textContent).toContain('共同躲过巡逻队');

    // Closing panel resets session-only includeCanonBase to false
    panel.toggle(false);
    panel.openAt({ mode: 'current', panel: 'relations' });
    expect(root.querySelector('.cn-canon-base')!.checked).toBe(false);
    expect(calls.at(-1)).toMatchObject({ scope: 'story', overlay: false });
  });
});

describe('M10 Relations UI #3: empty-state guidance differentiates unsynced shell pack vs old-atlas pack & invokes callbacks', () => {
  it('shows checkup + atlas buttons for empty shell pack and atlas-only button for pack with entities/events', () => {
    installMiniDom(1440, 900);
    const onAtlas = vi.fn();
    const onCheckup = vi.fn();

    // Case 1: completely empty shell pack (0 events, 0 entities, 0 relations)
    const emptyPanel = new GraphPanel(
      () => ({ pack: emptyGraph(), current: emptyGraph(), spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => ({ now: [], changes: [], hidden: 0 }),
      () => ({ people: [], hidden: 0 }),
      () => ({ rows: [], hidden: 0 }),
    );
    emptyPanel.onOpenAtlas = onAtlas;
    emptyPanel.onOpenCheckup = onCheckup;
    emptyPanel.openAt({ mode: 'pack', panel: 'relations' });

    const r1 = emptyPanel.el as unknown as MiniEl;
    expect(r1.querySelector('.cg-empty-guide')!.textContent).toContain('尚未同步');
    const checkupBtn = r1.querySelector('[data-act="open-checkup"]')!;
    const atlasBtn1 = r1.querySelector('[data-act="open-atlas"]')!;
    expect(checkupBtn).not.toBeNull();
    expect(atlasBtn1).not.toBeNull();
    checkupBtn.click();
    atlasBtn1.click();
    expect(onCheckup).toHaveBeenCalledTimes(1);
    expect(onAtlas).toHaveBeenCalledTimes(1);

    // Case 2: pack has entities/events, just 0 extracted relations -> atlas-only button in both graph & table views
    const populatedPack: GraphData = {
      nodes: [{ id: 'ev1', title: '开篇', lane: 'FREE', tick: 60, when: 'D0', summary: '开篇' }],
      edges: [], nowTick: null, arcs: [],
    };
    const oldAtlasPanel = new GraphPanel(
      () => ({ pack: populatedPack, current: emptyGraph(), spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => ({ now: [], changes: [], hidden: 0 }),
      () => ({ people: [{ id: 'p1', name: '甲', brief: { source: 'pack', description: '主角', appearances: 0 }, versions: [] }], hidden: 0 }),
      () => ({ rows: [], hidden: 0 }),
    );
    oldAtlasPanel.onOpenAtlas = onAtlas;
    oldAtlasPanel.onOpenCheckup = onCheckup;
    oldAtlasPanel.openAt({ mode: 'pack', panel: 'relations' });

    const r2 = oldAtlasPanel.el as unknown as MiniEl;
    expect(r2.querySelector('.cg-empty-guide')!.textContent).toContain('未提取出原作人物关系');
    expect(r2.querySelector('[data-act="open-checkup"]')).toBeNull();
    r2.querySelector('[data-act="open-atlas"]')!.click();
    expect(onAtlas).toHaveBeenCalledTimes(2);

    // Table view shows the same actionable guidance
    r2.querySelector('[data-act="classic"]')!.click();
    expect(r2.querySelector('.cg-empty-guide')).not.toBeNull();
    expect(r2.querySelector('[data-act="open-atlas"]')).not.toBeNull();
  });
});

describe('M10 Relations UI #4: style.css visual tokens for large graphs, PackBase dashed wires & timeline', () => {
  it('defines large-graph low-opacity edges, PackBase dashed style, dim/highlight levels, timeline & mobile touch targets', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    expect(css).toMatch(/\.cn-work\[data-large="true"\]\s+\.cn-wire:not\(\.cn-highlight\):not\(\.cn-dim\)[\s\S]*opacity:\s*0\.16/);
    expect(css).toMatch(/\.cn-work\[data-large="true"\]\s+\.cn-wire\.cn-PackBase:not\(\.cn-highlight\):not\(\.cn-dim\)[\s\S]*opacity:\s*0\.14/);
    expect(css).toMatch(/\.cn-wire\.cn-PackBase[\s\S]*stroke-dasharray:\s*5\s+4/);
    expect(css).toMatch(/\.cn-node\.cn-dim:not\(:hover,:focus-visible\)[\s\S]*opacity:\s*0\.22/);
    expect(css).toMatch(/\.cn-work\[data-large="true"\]\s+\.cn-wire\.cn-dim\s*\{\s*opacity:\s*0\.05;/);
    expect(css).toContain('.cn-mode-seg');
    expect(css).toContain('.cn-bar:not(.cg-compare-bar)');
    expect(css).toContain('.cn-canon-overlay');
    expect(css).toContain('.cn-timeline');
    expect(css).toContain('.cg-empty-actions');
    setLang('zh');
    expect(t('netShowingAll')).toContain('{shown}');
    setLang('en');
    expect(t('netShowingAll')).toContain('Showing');
  });
});
