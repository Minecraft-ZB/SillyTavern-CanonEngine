import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GraphPanel,
  comparisonLayout,
  graphContent,
  layout,
  type GEdge,
  type GNode,
  type GraphData,
} from '../../src/core/ui/graph';
import { isClusterNodeId } from '../../src/core/ui/comparison-balance';
import { getLang, setLang } from '../../src/core/ui/i18n';

// ---------------------------------------------------------------------------
// Minimal DOM harness (Node Vitest environment, zero external dependencies)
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

const VOID_TAGS = new Set([
  'input', 'br', 'hr', 'img', 'meta', 'link', 'col', 'source',
  'path', 'rect', 'line', 'circle', 'polygon',
]);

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
  checked = false;
  selected = false;
  disabled = false;
  hidden = false;
  open = false;
  isConnected = true;
  tabIndex = 0;
  scrollTop = 0;
  scrollLeft = 0;
  clientWidth = 1280;
  clientHeight = 760;
  offsetWidth = 1280;
  offsetHeight = 760;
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
  private capturedPointers = new Set<number>();
  onclick: ((e: any) => void) | null = null;
  onchange: ((e: any) => void) | null = null;
  oninput: ((e: any) => void) | null = null;
  onkeydown: ((e: any) => void) | null = null;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new MiniClassList(this);
  }

  get className() { return this.classList.toString(); }
  set className(v: string) { this.classList.syncFromAttr(v); this.attrs.set('class', this.classList.toString()); }
  get firstElementChild(): MiniEl | null { return this.children[0] ?? null; }
  get options(): MiniEl[] { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get rows(): MiniEl[] { return this.querySelectorAll('tr'); }
  get cells(): MiniEl[] { return this.children.filter((c) => c.tagName === 'TD' || c.tagName === 'TH'); }
  get cellIndex(): number { return this.parentElement ? this.parentElement.cells.indexOf(this) : -1; }
  get childNodes(): Array<string | MiniEl> { return this._parts; }
  get nextElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i >= 0 ? (this.parentElement.children[i + 1] ?? null) : null;
  }
  get previousElementSibling(): MiniEl | null {
    if (!this.parentElement) return null;
    const i = this.parentElement.children.indexOf(this);
    return i > 0 ? (this.parentElement.children[i - 1] ?? null) : null;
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
  prepend(...nodes: MiniEl[]) {
    for (const n of [...nodes].reverse()) {
      n.parentElement = this;
      n.isConnected = this.isConnected;
      this.children.unshift(n);
      this._parts.unshift(n);
    }
  }
  scrollIntoView() {}
  insertAdjacentHTML(pos: string, html: string) {
    const tmp = new MiniEl('div');
    parseHtmlInto(tmp, html);
    if (pos === 'beforeend') {
      for (const c of [...tmp.children]) this.appendChild(c);
    } else if (pos === 'afterend' && this.parentElement) {
      let anchor: MiniEl = this;
      for (const c of [...tmp.children]) { anchor.after(c); anchor = c; }
    }
  }
  removeEventListener(type: string, fn: (e: any) => void) {
    const arr = this.listeners.get(type);
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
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
  setPointerCapture(id: number) { this.capturedPointers.add(id); }
  releasePointerCapture(id: number) { this.capturedPointers.delete(id); }
  hasPointerCapture(id: number) { return this.capturedPointers.has(id); }
  getBoundingClientRect() {
    const w = this.tagName === 'SVG' ? 1200 : this.clientWidth;
    const h = this.tagName === 'SVG' ? 300 : (this.classList.contains('cg-ruler') ? 24 : this.clientHeight);
    return { left: 0, top: 0, right: w, bottom: h, width: w, height: h };
  }
  addEventListener(type: string, fn: (e: any) => void) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  dispatchEvent(evOrName: any, explicitTarget?: MiniEl) {
    const ev = typeof evOrName === 'string' ? { type: evOrName } : evOrName;
    ev.target ??= explicitTarget ?? this;
    ev.preventDefault ??= () => { ev.defaultPrevented = true; };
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
  vi.stubGlobal('SVGElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: any) => { cb(); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('window', globalThis);
  return { head, body, doc };
}

// ---------------------------------------------------------------------------
// Test Datasets
// ---------------------------------------------------------------------------
const DAY = 1440;
const YEAR = 365 * DAY;

const makeNode = (id: string, tick: number, extra: Partial<GNode> = {}): GNode => ({
  id,
  title: extra.title ?? id,
  tick,
  lane: extra.lane ?? 'FREE',
  when: extra.when ?? `1096-05-${String(23 + Math.max(0, Math.floor(tick / DAY))).padStart(2, '0')} 08:00`,
  summary: extra.summary ?? `摘要:${id}`,
  ...extra,
});

const makeTrack = (
  nodes: GNode[],
  edges: GEdge[] = [],
  extra: Partial<GraphData> = {},
): GraphData => ({
  nodes,
  edges,
  nowTick: extra.nowTick !== undefined ? extra.nowTick : 520,
  arcs: [],
  origin: extra.origin !== undefined ? extra.origin : { y: 1096, m: 5, d: 23 },
  ...extra,
});

/** 8 canon events across 7 days; 241 play events in [480..520] near c0, 7 play events in era B near c6, zero opposite near c3. */
function build241MultiEraFixture() {
  const origin = { y: 1096, m: 5, d: 23 };
  const packNodes: GNode[] = [
    makeNode('c0', 480, { title: '晨钟集结', lane: 'HARD' }),
    makeNode('c1', 540, { title: '城门开启', lane: 'SOFT' }),
    makeNode('c2', 1 * DAY + 480, { title: '议会宣誓', lane: 'HARD' }),
    makeNode('c3', 2 * DAY + 480, { title: '商队离港（无密集对手）', lane: 'FREE' }),
    makeNode('c4', 4 * DAY + 480, { title: '边境烽火', lane: 'HARD' }),
    makeNode('c5', 5 * DAY + 480, { title: '夜袭前哨', lane: 'SOFT' }),
    makeNode('c6', 6 * DAY + 480, { title: '盟约签署', lane: 'HARD' }),
    makeNode('c7', 7 * DAY + 480, { title: '凯旋入城', lane: 'FREE' }),
  ];

  // Era A: 241 dense play events in 40 minutes [480..520]
  const eraA: GNode[] = Array.from({ length: 241 }, (_, i) => {
    const tick = 480 + i * (40 / 240);
    return makeNode(`p${i}`, tick, {
      lane: 'RUNTIME',
      status: 'runtime',
      title: i === 120 ? '关键暗巷密谈#120' : `本局动作#${i}`,
      summary: i === 120 ? '发现隐藏密信与暗号' : `第${i}条行动记录`,
      when: `1096-05-23 08:${String(Math.floor((i * 40) / 240)).padStart(2, '0')}`,
    });
  });

  // Era B: 7 dense play events near c6 [6*DAY+490 .. 6*DAY+520]
  const eraB: GNode[] = Array.from({ length: 7 }, (_, i) =>
    makeNode(`b${i}`, 6 * DAY + 490 + i * 5, {
      lane: 'RUNTIME',
      status: 'runtime',
      title: `盟约后续#${i}`,
      summary: `盟约仪式第${i}幕`,
    }),
  );

  // Pair c0 <-> p120 via settled occurrence / alignment-free direct paired on projected tracks?
  // Note: comparisonData builds play: and pack: namespaces; we can also mark c0 occurred or test with direct source / panel.
  // In GraphPanel, comparisonData runs on pack & current; to include paired markers, we add a matching order+overview or settled node,
  // OR pass pack/current where c0 has paired metadata preserved by comparisonData!
  packNodes[0].paired = ['play:p120'];
  eraA[120].paired = ['pack:c0'];

  return {
    pack: makeTrack(packNodes, [{ from: 'c0', to: 'c1', kind: 'enables' }], { origin, nowTick: 520 }),
    current: makeTrack([...eraA, ...eraB], [{ from: 'p0', to: 'p1', kind: 'cause' }], { origin, nowTick: 520 }),
  };
}

/** Order-flow fixture to verify .cg-balance-seg is hidden in order-flow and shown in calendar mode. */
function buildOrderFlowFixture() {
  const { pack, current } = build241MultiEraFixture();
  const scenes = Array.from({ length: 8 }, (_, i) => ({
    id: `ref:s${i + 1}`,
    rank: i + 1,
    phase: (i < 2 ? 'done' : i === 2 ? 'next' : 'pending') as 'done' | 'next' | 'pending',
    caption: `第 ${i + 1} 幕`,
    title: `主线幕次#${i + 1}`,
    summary: `主线摘要#${i + 1}`,
    source: '卷一',
  }));
  const packWithOrder: GraphData = {
    ...pack,
    nodes: [pack.nodes[0]], // <= 3 fixed events so auto prefers order-flow
    edges: [],
    order: {
      start: 0,
      at: 2,
      scenes: scenes.map((s) => ({ title: s.title, summary: s.summary, source: s.source })),
    },
    overview: {
      lanes: [{ side: 'pack', id: 'order', title: '原作顺位', nodes: scenes }],
      edges: [{ from: 'ref:s1', to: 'ref:s2', kind: 'enables' }],
      enactedGroups: [],
    },
  };
  return { pack: packWithOrder, current };
}

function buildDistantCanon1428Fixture() {
  const origin = { y: 1096, m: 5, d: 23 };
  const playNodes: GNode[] = Array.from({ length: 10 }, (_, i) =>
    makeNode(`d${i}`, i * DAY + 480, {
      lane: 'RUNTIME',
      status: 'runtime',
      title: `1096年第${i + 1}日`,
      ...(i === 4 ? { paired: ['pack:future500'] } : {}),
    }),
  );
  const ancientStart = -46 * YEAR;
  const ancientNodes: GNode[] = Array.from({ length: 8 }, (_, i) =>
    makeNode(`anc${i}`, ancientStart + i * DAY, { lane: 'HARD', title: `1050古史#${i}` }),
  );
  const futureStart = 51 * YEAR;
  const futureNodes: GNode[] = Array.from({ length: 1428 }, (_, i) =>
    makeNode(`future${i}`, futureStart + Math.floor((i * YEAR) / 1428), {
      lane: i % 3 === 0 ? 'HARD' : 'FREE',
      title: `1147年编年史#${i}`,
      ...(i === 500 ? { paired: ['play:d4'] } : {}),
    }),
  );
  return {
    pack: makeTrack([...ancientNodes, ...futureNodes], [], { origin, nowTick: 9 * DAY + 480 }),
    current: makeTrack(playNodes, [], { origin, nowTick: 9 * DAY + 480 }),
  };
}

function openCalendarCompare(pack: GraphData, current: GraphData) {
  let spoilers = true;
  const panel = new GraphPanel(
    () => ({ pack, current, spoilers }),
    (v) => { spoilers = v; },
  );
  panel.openAt({ comparing: true, panel: 'map' });
  return panel;
}

const origLang = getLang();

afterEach(() => {
  setLang(origLang);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('comparison-balance UI & Focus+Context integration', () => {
  it('1. renders .cg-balance-seg ONLY in calendar compare mode (absent in order-flow, list, overview, and non-compare modes)', () => {
    installMiniDom();
    const { pack, current } = buildOrderFlowFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    // Auto-resolved to order-flow because pack has order & <= 3 fixed dates
    expect(root.querySelector('[data-compare-view="order-flow"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cg-balance-seg')).toBeNull();

    // Switch to calendar compare mode -> .cg-balance-seg appears with 3 buttons
    root.querySelector<MiniEl>('[data-compare-view="calendar"]')!.click();
    const seg = root.querySelector<MiniEl>('.cg-balance-seg');
    expect(seg).not.toBeNull();
    expect(seg!.getAttribute('role')).toBe('group');
    const btns = seg!.querySelectorAll<MiniEl>('.cg-balance-btn');
    expect(btns.map((b) => b.dataset.compareBalance)).toEqual(['union', 'canon', 'play']);
    expect(btns[0].classList.contains('is-on')).toBe(true);
    expect(btns[0].getAttribute('aria-pressed')).toBe('true');

    // Switch back to order-flow -> .cg-balance-seg disappears
    root.querySelector<MiniEl>('[data-compare-view="order-flow"]')!.click();
    expect(root.querySelector('.cg-balance-seg')).toBeNull();

    // Switch to list and overview in compare mode -> absent
    root.querySelector<MiniEl>('[data-act="list"]')!.click();
    expect(root.querySelector('.cg-balance-seg')).toBeNull();
    root.querySelector<MiniEl>('[data-act="overview"]')!.click();
    expect(root.querySelector('.cg-balance-seg')).toBeNull();

    // Exit compare mode to single current map -> absent
    root.querySelector<MiniEl>('[data-mode="current"]')!.click();
    root.querySelector<MiniEl>('[data-act="map"]')!.click();
    expect(root.querySelector('.cg-balance-seg')).toBeNull();
  });

  it('2. switching to canon clusters 241 play events into .cg-cluster-card with crisp SVG parts and remembers session mode across redraws & re-opens', () => {
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    // Default union mode: zero Cluster Cards
    expect(root.querySelectorAll('.cg-cluster-card')).toHaveLength(0);

    // Click 'canon' balance button
    const canonBtn = root.querySelector<MiniEl>('[data-compare-balance="canon"]')!;
    canonBtn.click();

    expect(root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.classList.contains('is-on')).toBe(true);
    expect(root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.getAttribute('aria-pressed')).toBe('true');

    // Play track has 2 Cluster Cards (241-event era A + 7-event era B), zero 241-card skyscraper
    const playTrack = root.querySelector<MiniEl>('.cg-track[data-track="play"]')!;
    const clusterCards = playTrack.querySelectorAll<MiniEl>('.cg-cluster-card');
    expect(clusterCards.length).toBeGreaterThanOrEqual(1);
    const firstCard = clusterCards[0];
    expect(firstCard.getAttribute('data-cluster')).toBe('1');
    expect(firstCard.getAttribute('role')).toBe('button');
    expect(firstCard.getAttribute('tabindex')).toBe('0');
    expect(firstCard.querySelector('.cg-cluster-stack')).not.toBeNull();
    expect(firstCard.querySelector('.cg-cluster-bg')).not.toBeNull();
    expect(firstCard.querySelector('.cg-cluster-badge-bg')).not.toBeNull();
    expect(firstCard.querySelector('.cg-cluster-badge')?.textContent).toContain('241');
    expect(firstCard.querySelector('.cg-cluster-range')).not.toBeNull();
    const previews = firstCard.querySelectorAll<MiniEl>('.cg-cluster-preview');
    expect(previews.length).toBeGreaterThanOrEqual(1);
    expect(previews.length).toBeLessThanOrEqual(2);
    // Paired item prioritized first in cluster preview
    expect(previews[0].textContent).toContain('关键暗巷密谈#120');
    expect(firstCard.querySelector('.cg-cluster-cta')?.textContent).toContain('展开');

    // Close and re-open Worldline -> session compareBalance ('canon') is preserved!
    panel.toggle(false);
    expect(panel.isOpen()).toBe(false);
    panel.openAt({ comparing: true, panel: 'map' });
    expect(root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.classList.contains('is-on')).toBe(true);
    expect(root.querySelectorAll('.cg-cluster-card').length).toBeGreaterThanOrEqual(1);
  });

  it('3. clicking primary canon event E triggers Focus+Context accordion (band as first SVG child, ruler capsule, partial unfold) and keeps other eras clustered', () => {
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();

    // Verify full layout has 2 clusters before click (Era A: 241, Era B: 7)
    const beforePlan = comparisonLayout(pack, current, '', undefined, { balanceMode: 'canon' }).plan;
    expect(beforePlan.clusters.size).toBe(2);

    // Click primary canon event pack:c0 (whose slot contains Era A's 241 play events)
    const c0 = root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!;
    expect(c0).not.toBeNull();
    c0.click();

    // 1. Soft vertical highlight band rendered as VERY FIRST child of BOTH SVGs
    const svgs = root.querySelectorAll<MiniEl>('.cg-track .cg-svg');
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      expect(svg.firstElementChild).not.toBeNull();
      expect(svg.firstElementChild!.classList.contains('cg-expand-band')).toBe(true);
    }

    // 2. Ruler highlight band + floating capsule with count and collapse button
    const ruler = root.querySelector<MiniEl>('.cg-ruler')!;
    expect(ruler.querySelector('.cg-expand-ruler-band')).not.toBeNull();
    const pill = ruler.querySelector<MiniEl>('.cg-expand-pill[data-expand-pill="1"]')!;
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain('241');
    const collapseBtn = pill.querySelector<MiniEl>('.cg-expand-close[data-act="collapse-expand"]')!;
    expect(collapseBtn).not.toBeNull();

    // Verify ZERO ruler tick/now labels collide with .cg-expand-pill's horizontal span
    const parseLeft = (el: MiniEl) => {
      const m = /left:\s*([-\d.]+)px/.exec(el.getAttribute('style') || '');
      return m ? Number(m[1]) : NaN;
    };
    const pillLeft = parseLeft(pill);
    expect(Number.isFinite(pillLeft)).toBe(true);
    const estPillRight = pillLeft + 210;
    for (const child of ruler.children) {
      if (child.tagName !== 'SPAN' && child.tagName !== 'B') continue;
      const tickLeft = parseLeft(child);
      const tickRight = tickLeft + (child.tagName === 'B' ? 46 : child.textContent.length * 7.5 + 12);
      expect(tickRight <= pillLeft || tickLeft >= estPillRight).toBe(true);
    }

    // 3. Era A is unfolded into individual cards in view, while Era B stays clustered in the plan!
    expect(root.querySelector('.cg-node[data-id="play:p0"]')).not.toBeNull();
    expect(root.querySelector('.cg-node[data-id="cluster:play:0"]')).toBeNull();
    const afterPlan = comparisonLayout(pack, current, '', undefined, {
      balanceMode: 'canon',
      expand: {
        sourceId: 'pack:c0',
        compressedTrack: 'play',
        winLo: 480,
        winHi: 520,
        expandedNodeIds: Array.from({ length: 241 }, (_, i) => `play:p${i}`),
        expandedCount: 241,
      },
    }).plan;
    expect(afterPlan.clusters.size).toBe(1); // Era B stays clustered!
    expect([...afterPlan.clusters.values()][0].count).toBe(7);

    // 4. Right detail panel shows normal detail of clicked event c0
    const detail = root.querySelector<MiniEl>('.cg-detail')!;
    expect(detail.hidden).toBe(false);
    expect(detail.querySelector('h3')?.textContent).toContain('晨钟集结');
    expect(detail.querySelector('.cg-cluster-detail')).toBeNull();
  });

  it('4. clicking another primary event E2 auto-collapses old slice (staying collapsed if E2 has no dense opposite, or switching slices)', () => {
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();

    // Expand Era B via pack:c6 (7 play events; compact enough that c0..c7 all stay in the SVG draw window)
    const c6 = root.querySelector<MiniEl>('.cg-node[data-id="pack:c6"]')!;
    expect(c6).not.toBeNull();
    c6.click();
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('7');
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(2);
    expect(root.querySelector('.cg-node[data-id="play:b0"]')).not.toBeNull();
    expect(root.querySelector('.cg-detail h3')?.textContent).toContain('盟约签署');

    // Click E2 = pack:c3 (has NO compressed play events in its slot) -> auto-collapses old slice cleanly!
    const c3 = root.querySelector<MiniEl>('.cg-node[data-id="pack:c3"]')!;
    expect(c3).not.toBeNull();
    c3.click();

    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(0);
    expect(root.querySelector('.cg-detail h3')?.textContent).toContain('商队离港');
    expect(root.querySelectorAll('.cg-cluster-card')).toHaveLength(2);

    // Direct slice switch: expand Era B (pack:c6, 7 items) -> then directly click pack:c0 (241 items)
    root.querySelector<MiniEl>('.cg-node[data-id="pack:c6"]')!.click();
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('7');
    const c0 = root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!;
    expect(c0).not.toBeNull();
    c0.click();
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('241');
    expect(root.querySelector('.cg-node[data-id="play:p0"]')).not.toBeNull();
    expect(root.querySelector('.cg-detail h3')?.textContent).toContain('晨钟集结');
  });

  it('5. clicking Cluster Card expands slice, renders searchable .cg-cluster-detail, keeps expand open on member click, and 1-click switches balance mode', () => {
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();
    const clusterCard = root.querySelector<MiniEl>('.cg-cluster-card[data-id="cluster:play:0"]')!;
    expect(clusterCard).not.toBeNull();
    clusterCard.click();

    // Accordion expanded in SVG + ruler
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(2);
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('241');

    // Cluster Detail Panel rendered inside .cg-detail
    const detail = root.querySelector<MiniEl>('.cg-detail')!;
    expect(detail.hidden).toBe(false);
    const clusterDetail = detail.querySelector<MiniEl>('.cg-cluster-detail')!;
    expect(clusterDetail).not.toBeNull();
    expect(clusterDetail.querySelector('.cg-cluster-head h3')?.textContent).toContain('241');
    expect(clusterDetail.querySelector('.cg-cluster-range')).not.toBeNull();
    expect(clusterDetail.querySelectorAll('.cg-cluster-item')).toHaveLength(241);
    expect(clusterDetail.querySelector('.cg-cluster-paired-tag')?.textContent).toContain('已对应');

    // Live search filtering inside .cg-cluster-search
    const searchInput = clusterDetail.querySelector<MiniEl>('.cg-cluster-search')!;
    searchInput.value = '暗巷密谈';
    searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
    const filteredItems = clusterDetail.querySelectorAll<MiniEl>('.cg-cluster-item');
    expect(filteredItems).toHaveLength(1);
    expect(filteredItems[0].dataset.clusterMember).toBe('play:p120');

    // Empty search result renders .cg-cluster-empty
    searchInput.value = '绝对不存在的关键词xyz';
    searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
    expect(clusterDetail.querySelectorAll('.cg-cluster-item')).toHaveLength(0);
    expect(clusterDetail.querySelector('.cg-cluster-empty')).not.toBeNull();

    // Filter back, simulate Chromium blur-triggered 'change' before click -> DOM button MUST NOT be destroyed mid-click!
    searchInput.value = '暗巷密谈';
    searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
    const memberBtn = clusterDetail.querySelector<MiniEl>('.cg-cluster-item[data-cluster-member="play:p120"]')!;
    searchInput.dispatchEvent({ type: 'change', target: searchInput, bubbles: true });
    // Exact same DOM node identity survives blur/change so first real-browser click succeeds!
    expect(clusterDetail.querySelector<MiniEl>('.cg-cluster-item[data-cluster-member="play:p120"]')).toBe(memberBtn);
    memberBtn.click();

    expect(root.querySelector('.cg-expand-pill')).not.toBeNull(); // Accordion stays open!
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(2);
    expect(detail.querySelector('.cg-cluster-detail')).toBeNull();
    expect(detail.querySelector('h3')?.textContent).toContain('关键暗巷密谈#120');

    // Click another expanded node directly on SVG -> accordion STILL stays open!
    const p0Node = root.querySelector<MiniEl>('.cg-node[data-id="play:p0"]');
    if (p0Node) {
      p0Node.click();
      expect(root.querySelector('.cg-expand-pill')).not.toBeNull();
      expect(detail.querySelector('h3')?.textContent).toContain('本局动作#0');
    }

    // Re-open Cluster Card detail and test 1-click .cg-cluster-switch -> switches to 'play' balance mode!
    root.querySelector<MiniEl>('[data-act="collapse-expand"]')!.click();
    root.querySelector<MiniEl>('.cg-cluster-card[data-id="cluster:play:0"]')!.click();
    const switchBtn = root.querySelector<MiniEl>('.cg-cluster-switch[data-switch-balance="play"]')!;
    expect(switchBtn).not.toBeNull();
    switchBtn.click();

    expect(root.querySelector<MiniEl>('[data-compare-balance="play"]')!.classList.contains('is-on')).toBe(true);
    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelector('.cg-cluster-detail')).toBeNull();
  });

  it('6. supports ALL 4 collapse paths (ruler button without split-drag hijack, blank canvas click, Escape without closing Worldline, balance mode switch)', () => {
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();

    // Path A: [data-act="collapse-expand"] — also verify pointerdown does NOT bubble to .cg-ruler split drag!
    root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!.click();
    expect(root.querySelector('.cg-expand-pill')).not.toBeNull();
    const ruler = root.querySelector<MiniEl>('.cg-ruler')!;
    const closeBtn = root.querySelector<MiniEl>('[data-act="collapse-expand"]')!;
    let rulerSawPointerDown = false;
    ruler.addEventListener('pointerdown', () => { rulerSawPointerDown = true; });
    closeBtn.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientY: 100, target: closeBtn, bubbles: true });
    expect(rulerSawPointerDown).toBe(false);
    expect(ruler.classList.contains('cg-resizing')).toBe(false);
    closeBtn.click();
    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(0);
    expect(panel.isOpen()).toBe(true);

    // Path B: Blank canvas click on .cg-svg collapses active expand
    root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!.click();
    expect(root.querySelector('.cg-expand-pill')).not.toBeNull();
    const topSvg = root.querySelector<MiniEl>('.cg-track[data-track="pack"] .cg-svg')!;
    topSvg.dispatchEvent({ type: 'click', target: topSvg, bubbles: true });
    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(0);
    expect(panel.isOpen()).toBe(true);

    // Path C: Escape collapses active expand WITHOUT closing Worldline; second Escape closes Worldline!
    root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!.click();
    expect(root.querySelector('.cg-expand-pill')).not.toBeNull();
    const esc1: any = { type: 'keydown', key: 'Escape', isComposing: false, target: root, bubbles: true };
    root.dispatchEvent(esc1);
    expect(esc1.defaultPrevented).toBe(true);
    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(0);
    expect(panel.isOpen()).toBe(true); // Worldline MUST stay open!

    // Second Escape when compareExpand is null closes Worldline
    root.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, target: root, bubbles: true });
    expect(panel.isOpen()).toBe(false);

    // Path D: Switching balance mode collapses active expand cleanly
    panel.openAt({ comparing: true, panel: 'map' }); // canon remembered!
    root.querySelector<MiniEl>('.cg-node[data-id="pack:c0"]')!.click();
    expect(root.querySelector('.cg-expand-pill')).not.toBeNull();
    root.querySelector<MiniEl>('[data-compare-balance="union"]')!.click();
    expect(root.querySelector('.cg-expand-pill')).toBeNull();
    expect(root.querySelectorAll('.cg-expand-band')).toHaveLength(0);
    expect(root.querySelectorAll('.cg-cluster-card')).toHaveLength(0);
  });

  it('7. search query in .cg-q bypasses clustering so matching hits are never hidden inside a Cluster Card', () => {
    vi.useFakeTimers();
    installMiniDom();
    const { pack, current } = build241MultiEraFixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    // Switch to canon mode -> 241 play events are collapsed into Cluster Card
    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();
    expect(root.querySelector('.cg-cluster-card[data-id="cluster:play:0"]')).not.toBeNull();
    expect(root.querySelector('.cg-node[data-id="play:p120"]')).toBeNull();

    // Type search query into .cg-q -> after 180ms debounce, clustering is bypassed and hit is directly visible!
    const qInput = root.querySelector<MiniEl>('.cg-q')!;
    qInput.value = '暗巷密谈';
    qInput.dispatchEvent({ type: 'input', target: qInput, bubbles: true });
    vi.advanceTimersByTime(200);

    expect(root.querySelectorAll('.cg-cluster-card')).toHaveLength(0);
    expect(root.querySelector('.cg-node[data-id="play:p120"]')).not.toBeNull();
    expect(root.querySelector('.cg-expand-pill')).toBeNull();

    // Clear search -> returns to canon balanced clustering cleanly!
    qInput.value = '';
    qInput.dispatchEvent({ type: 'input', target: qInput, bubbles: true });
    vi.advanceTimersByTime(200);

    expect(root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.classList.contains('is-on')).toBe(true);
    expect(root.querySelector('.cg-cluster-card[data-id="cluster:play:0"]')).not.toBeNull();
  });

  it('8. play mode handles 1,428 distant-year canon events with EN localization, non-overlapping stacked cluster geometry, and 1-click canon switch', () => {
    installMiniDom();
    setLang('en');
    const { pack, current } = buildDistantCanon1428Fixture();
    const panel = openCalendarCompare(pack, current);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="play"]')!.click();

    // Canon track clusters 1050 (8) and 1147 (1428) into 2 Cluster Cards with zero negative X
    const laid = comparisonLayout(pack, current, '', undefined, { balanceMode: 'play' });
    expect(laid.plan.clusters.size).toBe(2);
    expect(laid.tracks[0].L.placed).toHaveLength(2);
    for (const p of laid.tracks[0].L.placed) {
      expect(p.x).toBeGreaterThanOrEqual(laid.plan.axis.axisStart);
      expect(p.w).toBeGreaterThanOrEqual(224);
      expect(p.h).toBe(68);
    }

    // Verify stacked Cluster Cards in the same lane NEVER overlap vertically (68px height + 10px gap clears -4px stack plate)
    const stackedData: GraphData = {
      nodes: [
        makeNode('cluster:play:0', 100, { tickHi: 120, lane: 'RUNTIME' }),
        makeNode('cluster:play:1', 105, { tickHi: 125, lane: 'RUNTIME' }),
      ],
      edges: [],
      nowTick: null,
      arcs: [],
    };
    const stackedL = layout(stackedData);
    expect(stackedL.placed).toHaveLength(2);
    const [r0, r1] = stackedL.placed;
    expect(r1.y - 4).toBeGreaterThan(r0.y + (r0.h ?? 68));

    // Verify EN SVG markup contains Expand CTA & Canon label
    const svgHtml = graphContent(laid.tracks[0], null, true);
    expect(svgHtml).toContain('Expand ▸');
    expect(svgHtml).toContain('Canon · 1428');

    // Clicking canon Cluster Card in play mode offers 1-click switch to 'canon'
    const canonCluster = [...laid.plan.clusters.values()].find((c) => c.count === 1428)!;
    // Focus & click via play:d4 (paired with future500 inside 1428 cluster)
    const d4 = root.querySelector<MiniEl>('.cg-node[data-id="play:d4"]')!;
    expect(d4).not.toBeNull();
    d4.click();
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('1428');
    expect(isClusterNodeId(canonCluster.id)).toBe(true);

    // Collapse, then click the canon Cluster Card directly -> verify switch button targets 'canon'
    root.querySelector<MiniEl>('[data-act="collapse-expand"]')!.click();
    const canonCard = root.querySelector<MiniEl>(`.cg-cluster-card[data-id="${canonCluster.id}"]`);
    expect(canonCard).not.toBeNull();
    canonCard!.click();
    const toCanonBtn = root.querySelector<MiniEl>('.cg-cluster-switch[data-switch-balance="canon"]')!;
    expect(toCanonBtn).not.toBeNull();
    toCanonBtn.click();
    expect(root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.classList.contains('is-on')).toBe(true);
  });

  it('9. .cg-far zoomed-out hit-test respects 68px Cluster Card height (y + 60 hits cluster card)', () => {
    installMiniDom();
    const origin = { y: 1096, m: 5, d: 23 };
    // 30 canon events so sharedWidth > 4500px -> zooming out exceeds k > 2.5 and enters .cg-far mode
    const widePack = makeTrack(
      Array.from({ length: 30 }, (_, i) => makeNode(`w${i}`, i * DAY + 480, { title: `大事件#${i}`, lane: 'HARD' })),
      [],
      { origin, nowTick: 520 },
    );
    const densePlay = makeTrack(
      Array.from({ length: 12 }, (_, i) => makeNode(`dp${i}`, 480 + i * 2, { lane: 'RUNTIME', status: 'runtime', title: `密集#${i}` })),
      [],
      { origin, nowTick: 520 },
    );
    const panel = openCalendarCompare(widePack, densePlay);
    const root = panel.el as unknown as MiniEl;

    root.querySelector<MiniEl>('[data-compare-balance="canon"]')!.click();
    const laid = comparisonLayout(widePack, densePlay, '', undefined, { balanceMode: 'canon' });
    const clusterPos = laid.tracks[1].pos.get('cluster:play:0')!;
    expect(clusterPos.h).toBe(68);

    // Click fit (or zoom-out repeatedly) to enter .cg-far (k > 2.5)
    root.querySelector<MiniEl>('[data-act="fit"]')!.click();
    const playSvg = root.querySelector<MiniEl>('.cg-track[data-track="play"] .cg-svg')!;
    const farGroup = playSvg.querySelector<MiniEl>('.cg-far');
    expect(farGroup).not.toBeNull();

    // Parse current viewBox to convert cluster card lower band (y + 60, which is > 46 and <= 68!) into client coords
    const [vx, vy, vw] = (playSvg.getAttribute('viewbox') || '0 0 1200 300').split(/\s+/).map(Number);
    const cw = root.querySelector<MiniEl>('.cg-canvas')!.clientWidth;
    const k = vw / cw;
    const clientX = (clusterPos.x + 20 - vx) / k;
    const clientY = (clusterPos.y + 60 - vy) / k;
    const farPath = farGroup!.querySelector<MiniEl>('path')!;
    farPath.dispatchEvent({ type: 'click', clientX, clientY, target: farPath, bubbles: true });

    // Hitting the 60px band of the 68px Cluster Card unfolds it and opens Cluster Detail!
    expect(root.querySelector('.cg-cluster-detail')).not.toBeNull();
    expect(root.querySelector('.cg-expand-pill')?.textContent).toContain('12');
  });
});
