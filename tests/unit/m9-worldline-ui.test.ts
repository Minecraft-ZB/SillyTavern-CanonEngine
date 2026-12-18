import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlignmentMark } from '../../src/core/runtime/alignment-marks';
import { mountComparison } from '../../src/core/ui/comparison';
import {
  orderFlowLayout,
  orderFlowTracks,
} from '../../src/core/ui/comparison-order-flow';
import { projectedTracks } from '../../src/core/ui/comparison-projection';
import {
  GraphPanel,
  comparisonLayout,
  graphContent,
  type GNode,
  type GraphData,
} from '../../src/core/ui/graph';
import type { OverviewNode } from '../../src/core/ui/overview-model';

const ROOT = process.cwd();

// ---------------------------------------------------------------------------
// Minimal DOM harness for Node-only Vitest (supports SVG, attributes, querySelector,
// classList, dataset, events, closest, innerHTML parsing, style properties)
// ---------------------------------------------------------------------------
class MiniClassList {
  private set = new Set<string>();
  constructor(private el: MiniEl) {}
  syncFromAttr(val: string) {
    this.set = new Set(val.split(/\s+/).filter(Boolean));
  }
  private flush() {
    this.el._attrs.set('class', [...this.set].join(' '));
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
}

class MiniStyle {
  private map = new Map<string, string>();
  display = '';
  setProperty(k: string, v: string) { this.map.set(k, v); }
  removeProperty(k: string) { this.map.delete(k); }
  getPropertyValue(k: string) { return this.map.get(k) || ''; }
}

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'col', 'area', 'base', 'embed', 'param', 'source', 'track', 'wbr', 'path', 'rect', 'line', 'circle']);

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function camelOf(s: string): string {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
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
  clientWidth = 1000;
  clientHeight = 260;
  offsetWidth = 1000;
  offsetHeight = 260;
  offsetTop = 0;
  offsetLeft = 0;
  isConnected = true;
  private listeners = new Map<string, Array<(e: any) => void>>();
  onclick: ((e: any) => void) | null = null;
  onkeydown: ((e: any) => void) | null = null;

  dataset: Record<string, string>;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new MiniClassList(this);
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_, prop) => {
        if (typeof prop !== 'string') return undefined;
        return this._attrs.get('data-' + kebabOf(prop));
      },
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
  get valueAsNumber() { return Number(this.value); }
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

  append(...nodes: Array<MiniEl | string>) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this._parts.push(n);
      } else {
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
  // :not(...)
  const notRe = /:not\(([^)]+)\)/g;
  const nots: string[] = [];
  rest = rest.replace(notRe, (_, inner) => { nots.push(inner.trim()); return ''; });
  for (const n of nots) if (matchCompound(el, n)) return false;

  // Attribute selectors [k], [k="v"], [k=v]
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

  // ID & classes & tag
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
        if (stack[i].tagName === closeTag) {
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
        const k = am[1];
        const v = am[2] ?? am[3] ?? am[4] ?? '';
        el.setAttribute(k, decodeEntities(v));
      }
      top.append(el);
      if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
    }
  }
}

function installMiniDom() {
  const body = new MiniEl('body');
  const doc = {
    body,
    activeElement: null,
    createElement: (tag: string) => new MiniEl(tag),
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', MiniEl);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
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

// ---------------------------------------------------------------------------
// Synthetic card fixtures (generic, zero character-card hardcoding)
// ---------------------------------------------------------------------------
function makeSparseOrderFixture() {
  const scenes: OverviewNode[] = Array.from({ length: 18 }, (_, i) => ({
    id: 'ref:' + i,
    rank: i + 1,
    phase: i < 2 ? 'before' : i < 5 ? 'done' : i === 5 ? 'next' : 'pending',
    caption: `第 ${i + 1} 幕`,
    chapter: i < 6 ? '第一章 雾港' : i < 12 ? '第二章 灯塔' : '第三章 潮汐',
    title: i === 0 ? '鸢尾在风车码头转交铜牌' : i === 5 ? '钟楼暗门开启' : `主线幕次 ${i + 1}`,
    summary: i === 0
      ? '巡夜人在风车码头等候，鸢尾亲手将铜牌交给他。'
      : `第 ${i + 1} 幕原作梗概。`,
    source: `卷宗 ${i + 1}`,
  }));

  const fixed: GNode[] = [
    { id: 'fix1', title: '开港日历', lane: 'FREE', tick: 60, when: 'D0 01:00', summary: '港口固定日期事件' },
  ];

  const pack: GraphData = {
    nodes: fixed,
    edges: [],
    arcs: [],
    nowTick: 300,
    origin: { y: 2028, m: 4, d: 10 },
    order: { start: 2, at: 5, scenes: scenes.map((s) => ({ title: s.title, summary: s.summary, source: s.source! })) },
    overview: {
      lanes: [
        { side: 'pack', id: 'order', title: '原作顺位', nodes: scenes },
        { side: 'pack', id: 'fixed', title: '固定日期', nodes: fixed.map((n) => ({ ...n, id: 'ref:' + n.id, originalId: n.id, caption: n.when })) },
        { side: 'pack', id: 'side', title: '支线', nodes: [{ id: 'ref:side1', caption: '日期未定', title: '古港传说', summary: '独立支线' }] },
      ],
      edges: [
        // Short causal edge + long-span causal edge (rank 1 -> rank 15) + AI inferred edge
        { from: 'ref:0', to: 'ref:2', kind: 'enables', note: '资料前因 · 铜牌信物' },
        { from: 'ref:0', to: 'ref:14', kind: 'enables', note: 'AI 推定因果 · 跨越十五幕的伏笔' },
        { from: 'ref:4', to: 'ref:5', kind: 'enables', note: '手动指定前因 · 开启暗门' },
      ],
    },
  };

  const current: GraphData = {
    nodes: [
      { id: 'p1', title: '风车码头，鸢尾转交铜牌', summary: '鸢尾在风车码头找到巡夜人，亲手转交了铜牌。', tick: 120, when: 'D0 02:00', lane: 'RUNTIME', status: 'runtime' },
      { id: 'p2', title: '夜巡港区记录', summary: '巡夜人沿着东岸检查灯塔。', tick: 260, when: 'D0 04:20', lane: 'RUNTIME', status: 'runtime' },
      { id: 'p3', title: '次日清晨集结', summary: '船队在北岸集合待命。', tick: 1900, when: 'D1 07:40', lane: 'RUNTIME', status: 'runtime' },
      { id: 'p4', title: '风暴来袭警报', summary: '港口拉响潮汐警戒钟。', tick: 3600, when: 'D2 12:00', lane: 'RUNTIME', status: 'runtime' },
    ],
    edges: [{ from: 'p1', to: 'p2', kind: 'cause' }],
    arcs: [],
    nowTick: 3600,
    origin: pack.origin,
  };

  return { pack, current, scenes };
}

function makeTraditionalFixture() {
  const scenes: OverviewNode[] = Array.from({ length: 10 }, (_, i) => ({
    id: 'ref:' + i,
    rank: i + 1,
    phase: i < 4 ? 'done' : i === 4 ? 'next' : 'pending',
    caption: `第 ${i + 1} 幕`,
    title: `传统幕次 ${i + 1}`,
    summary: `概要 ${i + 1}`,
    source: `记录 ${i + 1}`,
  }));
  const fixed: GNode[] = Array.from({ length: 6 }, (_, i) => ({
    id: 'd' + i, title: `日程 ${i}`, lane: 'FREE', tick: 60 * i, when: `D0 0${i}:00`, summary: '固定日程',
  }));
  const pack: GraphData = {
    nodes: fixed,
    edges: [{ from: 'd0', to: 'd1', kind: 'enables' }],
    arcs: [],
    nowTick: 360,
    origin: { y: 2028, m: 4, d: 10 },
    order: { start: 0, at: 4, scenes: scenes.map((s) => ({ title: s.title, summary: s.summary, source: s.source! })) },
    overview: {
      lanes: [
        { side: 'pack', id: 'order', title: '原作顺位', nodes: scenes },
        { side: 'pack', id: 'fixed', title: '固定日期', nodes: fixed.map((n) => ({ ...n, id: 'ref:' + n.id, originalId: n.id, caption: n.when })) },
      ],
      edges: [],
    },
  };
  const current: GraphData = {
    nodes: [{ id: 'play1', title: '本局事件 1', summary: '经历 1', tick: 120, when: 'D0 02:00', lane: 'RUNTIME', status: 'runtime' }],
    edges: [],
    arcs: [],
    nowTick: 360,
    origin: pack.origin,
  };
  const marks: AlignmentMark[] = [{ playId: 'play:play1', originalId: 'ref:0', kind: 'match', aiReason: '已核实' }];
  return { pack, current, marks };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ===========================================================================
// 1. graphContent() SVG rendering for order-flow & local guess visuals
// ===========================================================================
describe('M9 Worldline UI #1: graphContent order-flow phases, long-span detour/cull, rank ticks & local guess styling', () => {
  it('renders phase classes, rank ticks, guess class, and detours/culls ultra-long edges unless focused', () => {
    const { pack, current } = makeSparseOrderFixture();
    const bundle = orderFlowTracks(pack, current, undefined, true);
    const laid = orderFlowLayout(bundle, true);
    const top = laid.topLayout;

    // Full SVG (no viewport cull) renders all phase classes, guess class, rank ticks & longSpan detour
    const fullSvg = graphContent(top, null, true);
    expect(fullSvg).toContain('cg-of-phase-before');
    expect(fullSvg).toContain('cg-of-phase-done');
    expect(fullSvg).toContain('cg-of-phase-next');
    expect(fullSvg).toContain('cg-of-phase-pending');
    expect(fullSvg).toContain('cg-projected-guess');
    expect(fullSvg).toContain('cg-of-tick');
    expect(fullSvg).toContain('cg-of-tick-next');
    expect(fullSvg).toContain('下一幕 · 第 6 幕');
    expect(fullSvg).toContain('cg-edge-long');

    // Confirm longSpan edge uses corridor detour (contains straight corridor segment L...)
    // and top-corridor edges stay well below rank ticks (y=15, y1=24, corridorY>=26)
    const longEdge = top.g.edges.find((e) => e.longSpan);
    expect(longEdge).toBeDefined();
    expect(fullSvg).toContain('y1="24"');
    expect(fullSvg).toContain('y="15" class="cg-of-tick');
    const a = top.pos.get(longEdge!.from)!;
    const b = top.pos.get(longEdge!.to)!;
    const spanPx = Math.abs(b.x - (a.x + a.w));

    // When viewport width vw < spanPx / 2.5 and unfocused, ultra-long edge is skipped for performance
    const smallVw = Math.max(100, Math.floor(spanPx / 3));
    const culledSvg = graphContent(top, {
      x0: -500, x1: b.x + 500, y0: -100, y1: 400, detail: true, vw: smallVw, focusId: null,
    }, true);
    expect(culledSvg).not.toContain(`data-from="${longEdge!.from}" data-to="${longEdge!.to}"`);

    // When focused on either endpoint, ultra-long edge IS rendered immediately!
    const focusedSvg = graphContent(top, {
      x0: -500, x1: b.x + 500, y0: -100, y1: 400, detail: true, vw: smallVw, focusId: longEdge!.from,
    }, true);
    expect(focusedSvg).toContain(`data-from="${longEdge!.from}" data-to="${longEdge!.to}"`);
    expect(focusedSvg).toContain('cg-edge-long');
  });
});

// ===========================================================================
// 2. mountComparison() interactive controls: order-flow independent axes,
//    hover highlight, rank jump, bidirectional pair center & sparse guide
// ===========================================================================
describe('M9 Worldline UI #2: mountComparison order-flow independent pan/zoom, hover highlight, rank jump & sparse guide', () => {
  it('supports independent horizontal pan/zoom per rail, ruler bound to bottom play track, rank jump & hover longSpan highlight', () => {
    installMiniDom();
    const { pack, current } = makeSparseOrderFixture();
    const marks: AlignmentMark[] = [
      { playId: 'play:p2', originalId: 'ref:4', kind: 'partial', aiReason: '东岸夜巡', impact: '提前预警' },
    ];
    const bundle = orderFlowTracks(pack, current, () => marks, true);
    const laid = orderFlowLayout(bundle, true);

    const canvas = new MiniEl('div');
    canvas.clientWidth = 420; // narrow enough so longSpan edge exceeds 2.5x vw when unfocused!
    canvas.clientHeight = 520;
    let selectedId: string | null = null;
    const highlighted: string[] = [];
    const selectedCalls: string[] = [];

    const viewer = mountComparison(canvas as any, laid.tracks, graphContent, {
      mode: 'order-flow',
      searching: false,
      selected: () => selectedId,
      highlight: (id) => { highlighted.push(id); },
      drag: () => {},
      select: (id) => { selectedId = id; selectedCalls.push(id); },
      orderMeta: {
        totalScenes: bundle.totalScenes,
        nextRank: bundle.nextRank,
        causalEdges: bundle.causalEdges,
        verifiedPairs: bundle.verifiedPairs,
        guessPairs: bundle.guessPairs,
      },
    });

    const split = canvas.querySelector('.cg-split')!;
    expect(split.classList.contains('cg-mode-order-flow')).toBe(true);

    const topHeader = canvas.querySelector('[data-track="pack"] .cg-track-title')!.textContent;
    expect(topHeader).toContain('原作顺位因果流');
    expect(topHeader).toContain('下一幕 6 / 18');
    expect(topHeader).toContain('因果边 3 条');
    expect(topHeader).toContain('已对应 1 处');
    expect(topHeader).toContain('含本地推测 1 处');
    expect(canvas.querySelector('.cg-pair-jump')).not.toBeNull();

    const svgs = canvas.querySelectorAll('.cg-svg');
    expect(svgs).toHaveLength(2);
    const topVb0 = svgs[0].getAttribute('viewBox')!;
    const botVb0 = svgs[1].getAttribute('viewBox')!;

    // Pan top rail with ArrowRight -> ONLY top viewBox changes; bottom rail & ruler stay untouched!
    const rulerBefore = canvas.querySelector('.cg-ruler')!.innerHTML;
    svgs[0].dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    expect(svgs[0].getAttribute('viewBox')).not.toBe(topVb0);
    expect(svgs[1].getAttribute('viewBox')).toBe(botVb0);
    expect(canvas.querySelector('.cg-ruler')!.innerHTML).toBe(rulerBefore);

    // Pan bottom rail with ArrowLeft -> ONLY bottom viewBox changes; top rail stays untouched!
    const topAfterPan = svgs[0].getAttribute('viewBox')!;
    svgs[1].dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    expect(svgs[0].getAttribute('viewBox')).toBe(topAfterPan);
    expect(svgs[1].getAttribute('viewBox')).not.toBe(botVb0);

    // Inline rank jump to rank 1 -> centers on order:ref:0 and selects it!
    const input = canvas.querySelector('.cg-of-rank-input')!;
    input.value = '1';
    canvas.querySelector('[data-of="jump"]')!.click();
    expect(selectedId).toBe('order:ref:0');
    expect(selectedCalls).toContain('order:ref:0');

    // Hover over order:ref:0 -> forces culled longSpan edge (order:ref:0 -> order:ref:14) into DOM and highlights it!
    selectedId = null;
    viewer.control('clear-pair');
    const node0 = svgs[0].querySelector('.cg-node[data-id="order:ref:0"]')!;
    expect(node0).not.toBeNull();
    node0.dispatchEvent({ type: 'pointerover', pointerType: 'mouse', buttons: 0, bubbles: true });
    const litLongEdges = svgs[0].querySelectorAll('.cg-edge.cg-edge-long.cg-hl');
    expect(litLongEdges.length).toBeGreaterThanOrEqual(1);

    // Pointer out restores resting state (no leftover .cg-hl)
    node0.dispatchEvent({ type: 'pointerout', pointerType: 'mouse', relatedTarget: svgs[0], bubbles: true });
    expect(svgs[0].querySelectorAll('.cg-edge.cg-hl')).toHaveLength(0);

    // Clicking paired node (order:ref:4 <-> play:p2) centers both tracks and lights both cards
    selectedId = 'order:ref:4';
    viewer.control('selected');
    expect(canvas.querySelectorAll('.cg-node.cg-pair-lit')).toHaveLength(2);
    expect(canvas.querySelector('.cg-node[data-id="order:ref:4"]')!.classList.contains('cg-pair-lit')).toBe(true);
    expect(canvas.querySelector('.cg-node[data-id="play:p2"]')!.classList.contains('cg-pair-lit')).toBe(true);

    // Touch drag starting on a child .cg-node: child lostpointercapture bubbling to svg MUST NOT abort drag!
    const dragNode = svgs[0].querySelector('.cg-node[data-id="order:ref:4"]')!;
    dragNode.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 7, clientX: 200, clientY: 100, bubbles: true });
    const vbBeforeDrag = svgs[0].getAttribute('viewBox')!;
    dragNode.dispatchEvent({ type: 'pointermove', pointerId: 7, clientX: 170, clientY: 100, bubbles: true });
    const vbAfterStep1 = svgs[0].getAttribute('viewBox')!;
    expect(vbAfterStep1).not.toBe(vbBeforeDrag);
    // Simulate child node losing implicit touch pointer capture when svg captures it
    dragNode.dispatchEvent({ type: 'lostpointercapture', pointerId: 7, bubbles: true });
    // Subsequent pointermove on svg MUST still pan continuously!
    svgs[0].dispatchEvent({ type: 'pointermove', pointerId: 7, clientX: 110, clientY: 100, bubbles: true });
    const vbAfterStep2 = svgs[0].getAttribute('viewBox')!;
    expect(vbAfterStep2).not.toBe(vbAfterStep1);
    // Only lostpointercapture targeting svg itself releases the drag
    svgs[0].dispatchEvent({ type: 'lostpointercapture', pointerId: 7, bubbles: true });
    svgs[0].dispatchEvent({ type: 'pointermove', pointerId: 7, clientX: 60, clientY: 100, bubbles: true });
    expect(svgs[0].getAttribute('viewBox')).toBe(vbAfterStep2);
  });

  it('renders .cg-pack-sparse and .cg-sparse-guide in calendar mode and dispatches all 3 guide actions', () => {
    installMiniDom();
    const { pack, current } = makeSparseOrderFixture();
    const tracks = comparisonLayout(pack, current, '', projectedTracks(pack, current)).tracks;
    const canvas = new MiniEl('div');
    const ops: string[] = [];

    mountComparison(canvas as any, tracks, graphContent, {
      mode: 'calendar',
      searching: false,
      selected: () => null,
      highlight: () => {},
      drag: () => {},
      select: () => {},
      sparseGuide: {
        totalScenes: 18,
        fixedCount: 1,
        guessCount: 1,
        includeGuesses: false,
        canOrderFlow: true,
      },
      onAction: (op) => ops.push(op),
    });

    expect(canvas.querySelector('.cg-split')!.classList.contains('cg-pack-sparse')).toBe(true);
    const guide = canvas.querySelector('.cg-sparse-guide')!;
    expect(guide).not.toBeNull();
    expect(guide.classList.contains('cg-sg-corner')).toBe(true);
    expect(guide.textContent).toContain('18 幕');
    expect(guide.textContent).toContain('开启本地推测（0 费用，约 1 处）');

    guide.querySelector('[data-sg-act="order-flow"]')!.click();
    guide.querySelector('[data-sg-act="toggle-guess"]')!.click();
    guide.querySelector('[data-sg-act="overview"]')!.click();
    expect(ops).toEqual(['order-flow', 'toggle-guess', 'overview']);
  });
});

// ===========================================================================
// 3. GraphPanel full orchestration: smart default, hide story strip, guess
//    zero-pollution & read-once guarantee, single-track pack order-flow
// ===========================================================================
describe('M9 Worldline UI #3: GraphPanel view switching, zero-mutation guess toggle, read-once & single-track pack order-flow', () => {
  it('defaults sparse ordered cards to order-flow (hiding duplicate story strip), switches to sparse calendar guide, and keeps guesses strictly in-memory', () => {
    installMiniDom();
    const { pack, current } = makeSparseOrderFixture();
    const snapshot = JSON.stringify({ pack, current });
    let readCalls = 0;
    const saveSpy = vi.fn(async () => {});

    const panel = new GraphPanel(() => ({ pack, current, spoilers: false }), () => {});
    panel.alignmentEditor = {
      read: () => { readCalls++; return []; },
      save: saveSpy as any,
    };

    panel.openAt({ comparing: true, panel: 'map' });
    const root = panel.el as unknown as MiniEl;

    // 1. Smart default -> order-flow; duplicate .cg-story-strip and [data-split="story"] are completely hidden!
    expect(root.querySelector('[data-compare-view="order-flow"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-compare-view="calendar"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('.cg-story-strip')).toBeNull();
    expect(root.querySelector('[data-split="story"]')).toBeNull();
    expect(root.querySelector('.cg-split.cg-mode-order-flow')).not.toBeNull();
    // Single alignmentEditor.read() call for the entire render!
    expect(readCalls).toBe(1);

    // 2. Click an order node -> opens .cg-detail with orderFlowDetails (prev/next + cause/effect links)
    const firstOrderNode = root.querySelector('.cg-node[data-id="order:ref:0"]')!;
    firstOrderNode.click();
    const detail = root.querySelector('.cg-detail')!;
    expect(detail.hidden).toBe(false);
    expect(detail.textContent).toContain('原作顺位');
    expect(detail.querySelector('.cg-story-nav')).not.toBeNull();
    expect(detail.querySelector('[data-related="order:ref:2"]')).not.toBeNull();

    // 3. Switch to calendar view -> restores .cg-story-strip + displays .cg-pack-sparse & .cg-sparse-guide
    root.querySelector('[data-compare-view="calendar"]')!.click();
    expect(root.querySelector('[data-compare-view="calendar"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cg-story-strip')).not.toBeNull();
    expect(root.querySelector('.cg-split.cg-pack-sparse')).not.toBeNull();
    expect(root.querySelector('.cg-sparse-guide')!.textContent).toContain('开启本地推测（0 费用，约 1 处）');
    expect(readCalls).toBe(2);

    // 4. Click guide button to enable 0-cost local guesses -> stays in calendar, renders .cg-projected-guess, zero save/mutation!
    root.querySelector('[data-sg-act="toggle-guess"]')!.click();
    const guessChk = root.querySelector('[data-compare-guess]')!;
    expect(guessChk.checked).toBe(true);
    expect(root.querySelectorAll('.cg-node.cg-projected-guess').length).toBeGreaterThanOrEqual(1);
    expect(root.querySelector('.cg-sparse-guide')).toBeNull();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(JSON.stringify({ pack, current })).toBe(snapshot);
  });

  it('keeps richly-dated traditional packs on calendar by default with 1 read() per render and fixes single-track pack order-flow map', () => {
    installMiniDom();
    const { pack, current, marks } = makeTraditionalFixture();
    let reads = 0;

    const panel = new GraphPanel(() => ({ pack, current, spoilers: false }), () => {});
    panel.alignmentEditor = {
      read: () => { reads++; return marks; },
      save: vi.fn(async () => {}) as any,
    };

    panel.openAt({ comparing: true, panel: 'map' });
    const root = panel.el as unknown as MiniEl;
    expect(root.querySelector('[data-compare-view="calendar"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cg-story-strip')).not.toBeNull();
    expect(root.querySelector('.cg-sparse-guide')).toBeNull();
    expect(reads).toBe(1);

    // Single-track pack map with sparse ordered pack -> renders 2D order-flow (NOT .cg-empty!) and hides duplicate story strip
    const sparse = makeSparseOrderFixture();
    const packOnlyPanel = new GraphPanel(() => ({ pack: { ...sparse.pack, nodes: [] }, current: null, spoilers: true }), () => {});
    packOnlyPanel.openAt({ mode: 'pack', panel: 'map' });
    const pRoot = packOnlyPanel.el as unknown as MiniEl;
    expect(pRoot.querySelector('.cg-empty')).toBeNull();
    expect(pRoot.querySelector('.cg-story-strip')).toBeNull();
    expect(pRoot.querySelector('.cg-compare-bar')!.textContent).toContain('原作顺位因果流');
    expect(pRoot.querySelectorAll('.cg-node[data-id]').length).toBeGreaterThan(0);
    expect(pRoot.querySelector('.cg-of-tick')).not.toBeNull();

    // Clicking a node in single-track pack order-flow opens detail with prev/next & cause links
    pRoot.querySelector('.cg-node[data-id="order:ref:5"]')!.click();
    const pDetail = pRoot.querySelector('.cg-detail')!;
    expect(pDetail.hidden).toBe(false);
    expect(pDetail.textContent).toContain('钟楼暗门开启');
    expect(pDetail.querySelector('[data-related="order:ref:4"]')).not.toBeNull();
  });
});

// ===========================================================================
// 4. style.css visual contract regression guards
// ===========================================================================
describe('M9 Worldline UI #4: style.css contract for Scheme A visual tokens & responsive bounds', () => {
  it('defines dashed guess cards, dimmed/lit long edges, 4 phase styles, proportional sparse track height & >=36px mobile touch targets', () => {
    const css = readFileSync(join(ROOT, 'style.css'), 'utf8');
    expect(css).toMatch(/\.cg-projected\.cg-projected-guess[\s\S]*stroke-dasharray:\s*5\s+3/);
    expect(css).toMatch(/\.cg-edge\.cg-edge-long[\s\S]*opacity:\s*0\.14/);
    expect(css).toMatch(/\.cg-edge\.cg-edge-long\.cg-hl[\s\S]*opacity:\s*1;\s*stroke-width:\s*2\.8/);
    for (const phase of ['before', 'done', 'next', 'pending']) {
      expect(css).toContain(`.cg-of-phase-${phase}`);
    }
    expect(css).toContain('.cg-of-tick');
    // Proportional fallback preserves drag --wl-track-height & Shift+ArrowDown shrinkage in worldline-split.mjs
    expect(css).toMatch(/\.cg-split\.cg-pack-sparse\s*\{\s*grid-template-rows:\s*var\(--wl-track-height,\s*minmax\(0,\s*0\.\d+fr\)\)/);
    expect(css).toContain('.cg-sparse-guide');
    expect(css).toContain('.cg-svg:focus:not(:focus-visible)');
    expect(css).toMatch(/@media\s*\(max-width:\s*550px\)[\s\S]*\.cg-split\.cg-pack-sparse[\s\S]*minmax\(0,\s*0\.72fr\)/);
    expect(css).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*min-height:\s*36px/);
  });
});
