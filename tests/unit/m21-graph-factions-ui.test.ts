import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommunityBridge, CommunityBrief, FactionOverview } from '../../src/core/runtime/community-graph';
import type { RelationshipScope } from '../../src/core/runtime/relationship-map';
import {
  GraphPanel,
  type GraphData,
  type LivingWorldController,
  type RelationsView,
} from '../../src/core/ui/graph';
import { setLang, t } from '../../src/core/ui/i18n';

// ---------------------------------------------------------------------------
// Minimal DOM harness for Node-only Vitest (zero jsdom dependency)
// ---------------------------------------------------------------------------
class MiniClassList {
  private set = new Set<string>();
  constructor(private el: MiniEl) {}
  syncFromAttr(val: string) { this.set = new Set(String(val || '').split(/\s+/).filter(Boolean)); }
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

const VOID_TAGS = new Set([
  'input', 'br', 'hr', 'img', 'meta', 'link', 'col', 'area', 'base',
  'embed', 'param', 'source', 'track', 'wbr', 'path', 'rect', 'line', 'circle', 'polygon',
]);

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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
  open = false;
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
    if (key === 'open') this.open = true;
    if (key === 'value') this.value = String(v);
  }
  getAttribute(k: string) { return this._attrs.get(k.toLowerCase()) ?? null; }
  hasAttribute(k: string) {
    const key = k.toLowerCase();
    if (key === 'hidden') return this.hidden || this._attrs.has('hidden');
    if (key === 'disabled') return this.disabled || this._attrs.has('disabled');
    if (key === 'checked') return this.checked || this._attrs.has('checked');
    if (key === 'open') return this.open || this._attrs.has('open');
    return this._attrs.has(key);
  }
  removeAttribute(k: string) {
    const key = k.toLowerCase();
    this._attrs.delete(key);
    if (key === 'hidden') this.hidden = false;
    if (key === 'disabled') this.disabled = false;
    if (key === 'checked') this.checked = false;
    if (key === 'open') this.open = false;
  }

  get textContent(): string {
    return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._parts = v ? [String(v)] : [];
  }
  get innerHTML(): string {
    return this._parts.map((p) => (typeof p === 'string' ? escapeText(p) : p.outerHTML)).join('');
  }
  set innerHTML(html: string) {
    this.children = [];
    this._parts = [];
    parseHtmlInto(this, String(html || ''));
  }
  get outerHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = [...this._attrs.entries()].map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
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

// ---------------------------------------------------------------------------
// Fixtures (100% genre-agnostic characters & factions)
// ---------------------------------------------------------------------------
function baseGraph(): GraphData {
  return {
    nodes: [{ id: 'ev1', title: '港口交接', lane: 'RUNTIME', tick: 60, when: 'D0 01:00', summary: '港口交接' }],
    edges: [],
    nowTick: 120,
    arcs: [],
  };
}

function stubLivingWorld(): LivingWorldController {
  return {
    read: () => ({
      mode: 'auto',
      revision: 'lw-1',
      lastTick: 120,
      nsfwMode: false,
      busy: false,
      unreadCount: 0,
      nowTick: 120,
      originDate: null,
      pulses: [],
      archivedPulses: [],
      agendas: [],
    }),
    setMode: async () => {},
    evolveNow: async () => ({ ok: true }),
    toggleWatch: async () => {},
    markRead: async () => {},
  };
}

function makeRichRelations(): RelationsView {
  return {
    rows: [
      {
        a: '林雾', b: '沈默', ids: ['p_player', 'p_shen'], bond: '生死搭档', state: 'now', source: 'play', player: true, playerId: 'p_player', when: 'D1 08:00',
        history: [
          { phase: 'past', source: 'pack', when: null, bond: '初遇熟人' },
          { phase: 'now', source: 'play', when: 'D1 08:00', bond: '生死搭档', why: '并肩守住潮汐站' },
        ],
      },
      { a: '沈默', b: '周临', ids: ['p_shen', 'p_zhou'], bond: '港务同僚', state: 'now', source: 'play', when: 'D1 09:00' },
      { a: '林雾', b: '白砚', ids: ['p_player', 'p_bai'], bond: '情报联络', state: 'now', source: 'play', player: true, playerId: 'p_player', when: 'D1 10:00' },
      { a: '周临', b: '陈昼', ids: ['p_zhou', 'p_chen'], bond: '死敌对立', state: 'now', source: 'play', when: 'D1 11:00' },
      { a: '白砚', b: '陈昼', ids: ['p_bai', 'p_chen'], bond: '核心同盟', state: 'now', source: 'play', when: 'D1 12:00' },
      { a: '陈昼', b: '苏岚', ids: ['p_chen', 'p_su'], bond: '铁卫搭档', state: 'now', source: 'play', when: 'D1 12:30' },
      { a: '林雾', b: '韩青', ids: ['p_player', 'p_han'], bond: '暗线接头', state: 'now', source: 'play', when: 'D1 13:00' },
      { a: '韩青', b: '顾宁', ids: ['p_han', 'p_gu'], bond: '观测站同窗', state: 'now', source: 'play', when: 'D1 13:30' },
    ],
    hidden: 0,
  };
}

function makeRichOverview(overrides?: Partial<FactionOverview>): FactionOverview {
  const bConflict: CommunityBridge = {
    id: 'br_conflict',
    kind: 'conflict',
    communityA: 'comm_harbor',
    communityB: 'comm_iron',
    communityAName: '北港同盟',
    communityBName: '铁穹议会',
    personA: 'p_zhou',
    personB: 'p_chen',
    personAName: '周临',
    personBName: '陈昼',
    label: '死敌对立',
    strength: 3.5,
    source: 'relation',
  };
  const bAlly1: CommunityBridge = {
    id: 'br_ally_1',
    kind: 'ally',
    communityA: 'comm_harbor',
    communityB: 'comm_iron',
    communityAName: '北港同盟',
    communityBName: '铁穹议会',
    personA: 'p_player',
    personB: 'p_bai',
    personAName: '林雾',
    personBName: '白砚',
    label: '情报联络',
    strength: 2.0,
    source: 'relation',
  };
  const extraBridges: CommunityBridge[] = [2, 3, 4, 5].map((n) => ({
    id: `br_ally_${n}`,
    kind: 'ally',
    communityA: 'comm_harbor',
    communityB: 'comm_obs',
    communityAName: '北港同盟',
    communityBName: '天文观测组',
    personA: 'p_player',
    personB: 'p_han',
    personAName: '林雾',
    personBName: '韩青',
    label: `外勤协作 #${n}`,
    strength: 1.5,
    source: 'relation',
  }));

  const commHarbor: CommunityBrief = {
    id: 'comm_harbor',
    name: '北港同盟',
    namingBasis: 'org',
    namingSource: { labels: ['HIDDEN_ORACLE_LABEL'], orgIds: ['org_secret_token'] },
    colorIndex: 0,
    memberCount: 3,
    memberIds: ['p_player', 'p_shen', 'p_zhou'],
    hasPlayer: true,
    primaryOrgs: [
      { orgId: 'org_harbor', name: '北港灯塔会', count: 3, coverage: 1, leaderId: 'p_shen', leaderName: 'HIDDEN_LEADER_ORACLE' },
      { orgId: 'org_tide', name: '潮汐巡航队', count: 2, coverage: 0.67 },
    ],
    coreHubs: [
      { entityId: 'p_player', name: '林雾', isPlayer: true, intraDegree: 2, bridgeDegree: 2, hubScore: 5, orgHint: '北港灯塔会', roleHint: 'HIDDEN_ROLE_ORACLE' },
      { entityId: 'p_shen', name: '沈默', isPlayer: false, intraDegree: 2, bridgeDegree: 0, hubScore: 4 },
      { entityId: 'p_zhou', name: '周临', isPlayer: false, intraDegree: 1, bridgeDegree: 1, hubScore: 3 },
    ],
    internalBondTendency: 'intimate',
    internalEdgeCount: 2,
    internalConflictCount: 0,
    cohesion: 0.9,
    bridges: [bConflict, bAlly1, ...extraBridges],
    totalBridgeCount: 6,
    recentAnchors: [
      { kind: 'occurrence', id: 'occ_hidden_id_1', tick: 90, timeLabel: 'D1 08:00', tag: '本局', text: '潮汐站夜袭后双方达成停火协议' },
    ],
  };

  const commIron: CommunityBrief = {
    id: 'comm_iron',
    name: '铁穹议会',
    namingBasis: 'org',
    namingSource: { labels: ['铁穹议会'] },
    colorIndex: 2,
    memberCount: 3,
    memberIds: ['p_bai', 'p_chen', 'p_su'],
    hasPlayer: false,
    primaryOrgs: [{ orgId: 'org_iron', name: '铁穹卫队', count: 3, coverage: 1 }],
    coreHubs: [
      { entityId: 'p_chen', name: '陈昼', isPlayer: false, intraDegree: 2, bridgeDegree: 1, hubScore: 4 },
      { entityId: 'p_bai', name: '白砚', isPlayer: false, intraDegree: 1, bridgeDegree: 1, hubScore: 3 },
    ],
    internalBondTendency: 'ally',
    internalEdgeCount: 2,
    internalConflictCount: 0,
    cohesion: 0.85,
    bridges: [bConflict, bAlly1],
    totalBridgeCount: 2,
    recentAnchors: [],
  };

  const commQuiet: CommunityBrief = {
    id: 'comm_obs',
    name: '天文观测组',
    namingBasis: 'location',
    namingSource: { labels: ['观测站'] },
    colorIndex: 4,
    memberCount: 2,
    memberIds: ['p_han', 'p_gu'],
    hasPlayer: false,
    primaryOrgs: [],
    coreHubs: [
      { entityId: 'p_han', name: '韩青', isPlayer: false, intraDegree: 1, bridgeDegree: 0, hubScore: 2 },
      { entityId: 'p_gu', name: '顾宁', isPlayer: false, intraDegree: 1, bridgeDegree: 0, hubScore: 1 },
    ],
    internalBondTendency: 'colleague',
    internalEdgeCount: 1,
    internalConflictCount: 0,
    cohesion: 0.7,
    bridges: [],
    totalBridgeCount: 0,
    recentAnchors: [],
  };

  return {
    scope: 'story',
    spoilers: false,
    includeCanonBase: false,
    revision: 'rev-1',
    communities: [commHarbor, commIron, commQuiet],
    bridges: [bConflict, bAlly1, ...extraBridges],
    totalBridgeCount: 6,
    unclustered: {
      count: 2,
      preview: [
        { entityId: 'p_lone_1', name: '游方商客', isPlayer: false, orgHint: '自由行商', negativeEdgeCount: 0 },
        { entityId: 'p_lone_2', name: '守塔老匠', isPlayer: false, negativeEdgeCount: 0 },
      ],
    },
    stats: {
      communityCount: 3,
      clusteredPeople: 8,
      unclusteredPeople: 2,
      allyBridges: 5,
      conflictBridges: 1,
    },
    ...overrides,
  };
}

afterEach(() => {
  setLang('zh');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. Exact 7 top-level tabs & 100% Legacy Parity when getCommunities is unset
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #1: Exact 7 top-level tabs & legacy parity when getCommunities is unset', () => {
  it('preserves exact 7 top-level tabs with livingWorld (6 without) and never adds an 8th tab', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();

    // Without livingWorld: exact 6 tabs
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    const tabs6 = root.querySelectorAll('.cg-pages button').map((b) => b.dataset.act);
    expect(tabs6).toEqual(['overview', 'list', 'map', 'relations', 'nature', 'members']);

    // With livingWorld: exact 7 tabs
    panel.livingWorld = stubLivingWorld();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const tabs7 = root.querySelectorAll('.cg-pages button').map((b) => b.dataset.act);
    expect(tabs7).toEqual(['overview', 'list', 'map', 'pulses', 'relations', 'nature', 'members']);
  });

  it('omits [data-act="factions"], community color button, and sidebar communityColor layer when getCommunities is unset', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    // Explicitly do NOT attach panel.getCommunities
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    expect(root.querySelectorAll('.cn-views button').map((b) => b.dataset.act)).toEqual(['web', 'classic']);
    expect(root.querySelector('[data-act="factions"]')).toBeNull();
    expect(root.querySelector('[data-act="toggle-community-color"]')).toBeNull();
    expect(root.querySelector('input[data-layer="communityColor"]')).toBeNull();
    expect(root.querySelector('.cn-comm-pill')).toBeNull();
  });

  it('keeps map tab strictly 2-way even when getCommunities is attached', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'map' });
    const root = panel.el as unknown as MiniEl;

    expect(root.querySelectorAll('.cn-views button').map((b) => b.dataset.act)).toEqual(['web', 'classic']);
    expect(root.querySelector('[data-act="factions"]')).toBeNull();
    expect(root.querySelector('[data-act="toggle-community-color"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. 3-way .cn-views switching & session-only persistence guarantee
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #2: 3-way .cn-views switching without clobbering table persistence', () => {
  it('switches web <-> factions <-> classic cleanly, keeps factions session-only, and resets on tab switch / close', () => {
    installMiniDom();
    const g = baseGraph();
    const saved: Array<Record<string, boolean>> = [];
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.configureView({ table: true }, (s) => saved.push(s));
    panel.getCommunities = () => makeRichOverview();

    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    // Initial: persisted table=true -> classic active
    expect(root.querySelectorAll('.cn-views button').map((b) => b.dataset.act)).toEqual(['web', 'factions', 'classic']);
    expect(root.querySelector('[data-act="classic"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-act="factions"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('.cg-relations')).not.toBeNull();

    // Switch to factions -> MUST NOT call saveView or overwrite persisted table=true
    root.querySelector('[data-act="factions"]')!.click();
    expect(saved).toHaveLength(0);
    expect(root.querySelector('[data-act="factions"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-act="factions"]')!.classList.contains('is-on')).toBe(true);
    expect(root.querySelector('[data-act="classic"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('.cg-factions-wrap')).not.toBeNull();

    // Switch tab away from relations -> resets session-only factionsView; returning restores persisted table=true
    root.querySelector('.cg-pages [data-act="list"]')!.click();
    root.querySelector('.cg-pages [data-act="relations"]')!.click();
    expect(root.querySelector('[data-act="classic"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cg-relations')).not.toBeNull();

    // Switch to web -> persists table: false
    root.querySelector('[data-act="web"]')!.click();
    expect(saved).toEqual([{ table: false }]);
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cn-svg')).not.toBeNull();

    // Switch to factions then classic -> classic persists table: true
    root.querySelector('[data-act="factions"]')!.click();
    expect(saved).toEqual([{ table: false }]);
    root.querySelector('[data-act="classic"]')!.click();
    expect(saved).toEqual([{ table: false }, { table: true }]);

    // Closing panel resets factionsView
    root.querySelector('[data-act="factions"]')!.click();
    expect(root.querySelector('.cg-factions-wrap')).not.toBeNull();
    panel.toggle(false);
    panel.openAt({ mode: 'current', panel: 'relations' });
    expect(root.querySelector('[data-act="classic"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cg-factions-wrap')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 3. Factions card rendering, filters, blind-safe search, and zero search oracle
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #3: Factions cards, overflow bridges, anchors, filters & blind-safe search', () => {
  it('renders org pills, player .cg-fac-you badge, hubs, ally/conflict bridges, overflow <details>, anchors, unclustered & filters', () => {
    vi.useFakeTimers();
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    root.querySelector('[data-act="factions"]')!.click();

    // Summary stats & cards
    expect(root.querySelector('.cg-fac-stats')!.textContent).toContain('3');
    expect(root.querySelector('.cg-fac-stats')!.textContent).toContain('6');
    expect(root.querySelector('.cg-fac-stats')!.textContent).toContain('2');
    const cards = root.querySelectorAll('.cg-fac-card');
    expect(cards).toHaveLength(3);

    // Card 0: 北港同盟 (hasPlayer -> .cg-fac-you, slot 0, org pills, tendency, hubs, 4 visible + 2 overflow bridges, anchor)
    const harbor = cards[0];
    expect(harbor.dataset.communityId).toBe('comm_harbor');
    expect(harbor.dataset.slot).toBe('0');
    expect(harbor.querySelector('.cg-fac-you')!.textContent).toBe(t('graph.factionsYouHere'));
    expect(harbor.querySelector('.cg-fac-badge')!.textContent).toContain('3');
    expect(harbor.querySelectorAll('.cg-fac-org').map((e) => e.textContent)).toEqual(['北港灯塔会', '潮汐巡航队']);
    expect(harbor.querySelector('.cg-fac-tendency')!.textContent).toBe(t('graph.factionsTendencyIntimate'));
    expect(harbor.querySelector('.cg-fac-hub.is-player')!.textContent).toContain('林雾');
    expect(harbor.querySelectorAll('.cg-fac-bridges > .cg-fac-bridge.is-conflict')).toHaveLength(1);
    const moreBridges = harbor.querySelector('details.cg-fac-bridge-more')!;
    expect(moreBridges).not.toBeNull();
    expect(moreBridges.querySelector('summary')!.textContent).toContain('2');
    expect(moreBridges.querySelectorAll('.cg-fac-bridge')).toHaveLength(2);
    expect(harbor.querySelector('.cg-fac-anchor-text')!.textContent).toContain('潮汐站夜袭');

    // Card 1: 铁穹议会 (no player badge, no anchors section)
    const iron = cards[1];
    expect(iron.querySelector('.cg-fac-you')).toBeNull();
    expect(iron.querySelector('.cg-fac-anchors')).toBeNull();
    expect(iron.querySelector('.cg-fac-bridge-more')).toBeNull();

    // Unclustered collapsible details
    const unclustered = root.querySelector('details.cg-fac-unclustered')!;
    expect(unclustered).not.toBeNull();
    expect(unclustered.querySelector('summary')!.textContent).toContain('2');
    expect(unclustered.querySelectorAll('[data-act="faction-open-person"]')).toHaveLength(2);

    // Filter: conflict -> keeps only 北港同盟 & 铁穹议会 (excludes 天文观测组)
    root.querySelector('[data-act="faction-filter"][data-filter="conflict"]')!.click();
    expect(root.querySelectorAll('.cg-fac-card').map((c) => c.dataset.communityId)).toEqual(['comm_harbor', 'comm_iron']);

    // Filter: bridges -> keeps communities with totalBridgeCount > 0
    root.querySelector('[data-act="faction-filter"][data-filter="bridges"]')!.click();
    expect(root.querySelectorAll('.cg-fac-card').map((c) => c.dataset.communityId)).toEqual(['comm_harbor', 'comm_iron']);

    // Filter back to all -> all 3 cards
    root.querySelector('[data-act="faction-filter"][data-filter="all"]')!.click();
    expect(root.querySelectorAll('.cg-fac-card')).toHaveLength(3);

    // Blind-safe search: matches visible anchor text
    const search = root.querySelector<MiniEl>('.cg-q')!;
    search.value = '潮汐站夜袭';
    search.dispatchEvent({ type: 'input', target: search, bubbles: true });
    vi.advanceTimersByTime(220);
    expect(root.querySelectorAll('.cg-fac-card').map((c) => c.dataset.communityId)).toEqual(['comm_harbor']);

    // Zero search-oracle leak: searching hidden IDs / unrendered fields MUST return 0 cards!
    for (const secretProbe of ['comm_harbor', 'p_player', 'HIDDEN_ORACLE_LABEL', 'org_secret_token', 'HIDDEN_LEADER_ORACLE', 'HIDDEN_ROLE_ORACLE', 'occ_hidden_id_1']) {
      search.value = secretProbe;
      search.dispatchEvent({ type: 'input', target: search, bubbles: true });
      vi.advanceTimersByTime(220);
      expect(root.querySelectorAll('.cg-fac-card')).toHaveLength(0);
      expect(root.querySelector('.cg-fac-empty')!.textContent).toContain(t('graph.factionsNoMatch'));
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Progressive empty state & 1-click enable canon base
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #4: Progressive empty state & 1-click enable canon base overlay', () => {
  it('shows progressive empty state + unclustered preview in current mode and enables canon base on click', () => {
    installMiniDom();
    const g = baseGraph();
    const calls: Array<{ spoilers: boolean; scope: RelationshipScope; includeCanonBase?: boolean }> = [];
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = (spoilers, scope, includeCanonBase) => {
      calls.push({ spoilers, scope, includeCanonBase });
      if (!includeCanonBase) {
        return makeRichOverview({
          communities: [],
          bridges: [],
          totalBridgeCount: 0,
          stats: { communityCount: 0, clusteredPeople: 0, unclusteredPeople: 2, allyBridges: 0, conflictBridges: 0 },
        });
      }
      return makeRichOverview({ includeCanonBase: true });
    };

    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    root.querySelector('[data-act="factions"]')!.click();

    expect(root.querySelector('.cg-fac-empty')!.textContent).toContain(t('graph.factionsEmptyTitle'));
    expect(root.querySelector('details.cg-fac-unclustered')).not.toBeNull();
    const enableBtn = root.querySelector('[data-act="faction-enable-canon-base"]')!;
    expect(enableBtn).not.toBeNull();

    // 1-click enables canon base overlay -> re-queries with includeCanonBase=true and renders faction cards
    enableBtn.click();
    expect(calls.at(-1)).toMatchObject({ scope: 'story', includeCanonBase: true });
    expect(root.querySelector<MiniEl>('.cn-canon-base')!.checked).toBe(true);
    expect(root.querySelectorAll('.cg-fac-card')).toHaveLength(3);
  });

  it('reuses packRelationsEmptyHtml in pack mode when 0 relations exist', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => ({ now: [], changes: [], hidden: 0 }),
      () => ({ people: [], hidden: 0 }),
      () => ({ rows: [], hidden: 0 }),
    );
    panel.getCommunities = () => makeRichOverview({ communities: [], bridges: [], totalBridgeCount: 0, unclustered: { count: 0, preview: [] } });
    panel.openAt({ mode: 'pack', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    root.querySelector('[data-act="factions"]')!.click();

    expect(root.querySelector('.cg-empty-guide')).not.toBeNull();
    expect(root.querySelector('[data-act="faction-enable-canon-base"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 5. Person detail helper & locate person in network
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #5: Clicking hub opens .cg-detail with locate-person and events jump', () => {
  it('builds .cg-detail directly from visible relationRows and locates vertex in network on click', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    root.querySelector('[data-act="factions"]')!.click();

    // Click hub 林雾 while network SVG is unmounted
    expect(root.querySelector('.cn-svg')).toBeNull();
    const hubBtn = root.querySelector('[data-act="faction-open-person"][data-entity-id="p_player"]')!;
    hubBtn.click();

    const detail = root.querySelector('.cg-detail')!;
    expect(detail.hidden).toBe(false);
    expect(detail.querySelector('h3')!.textContent).toBe('林雾');
    expect(detail.textContent).toContain('生死搭档');
    expect(detail.querySelector('.cn-timeline')).not.toBeNull();
    expect(detail.querySelector('[data-filter-name="林雾"]')).not.toBeNull();

    const locateBtn = detail.querySelector('[data-act="faction-locate-person"]')!;
    expect(locateBtn).not.toBeNull();
    expect(locateBtn.dataset.entityId).toBe('p_player');

    // Clicking locate-person switches to web view, selects & centers 林雾
    locateBtn.click();
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cn-svg')).not.toBeNull();
    const selectedNode = root.querySelector('.cn-node.cn-selected')!;
    expect(selectedNode).not.toBeNull();
    expect(selectedNode.textContent).toContain('林雾');
  });
});

// ---------------------------------------------------------------------------
// 6. Bidirectional Community Focus, showAll auto-enable, hover restore & Escape hierarchy
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #6: Community focus in network, hover restore, color toggles & Escape hierarchy', () => {
  it('focuses community in web, auto-enables colorByCommunity & showAll when paged, preserves focus on hover-leave, and clears via Escape without closing panel', () => {
    installMiniDom(1440, 900);
    const g = baseGraph();
    // Create 32 relations (> 24 pageSize) so pagination would clip without auto-showAll
    const baseRels = makeRichRelations();
    const extraRows: RelationsView['rows'] = [];
    for (let i = 0; i < 28; i++) {
      extraRows.push({
        a: `外围甲${i}`,
        b: `外围乙${i}`,
        ids: [`ext_a_${i}`, `ext_b_${i}`],
        bond: `路过相识 #${i}`,
        state: 'now',
        source: 'pack',
        when: null,
      });
    }
    const bigRels: RelationsView = { rows: [...extraRows, ...baseRels.rows], hidden: 0 };

    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => bigRels,
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    // Switch to factions & click "在网图中聚焦此社区" on 北港同盟
    root.querySelector('[data-act="factions"]')!.click();
    const focusBtn = root.querySelector('.cg-fac-card[data-community-id="comm_harbor"] .cg-fac-focus[data-act="faction-focus-community"]')!;
    expect(focusBtn.dataset.communityId).toBe('comm_harbor');
    focusBtn.click();

    // Switches to web, enables colorByCommunity & showAll, shows .cn-comm-pill
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.cn-work')!.dataset.showAll).toBe('true');
    const colorBtn = root.querySelector('[data-act="toggle-community-color"]')!;
    expect(colorBtn.getAttribute('aria-pressed')).toBe('true');
    expect(colorBtn.classList.contains('is-on')).toBe(true);
    const sidebarChk = root.querySelector<MiniEl>('input[data-layer="communityColor"]')!;
    expect(sidebarChk.checked).toBe(true);

    const pill = root.querySelector('.cn-comm-pill')!;
    expect(pill).not.toBeNull();
    expect(pill.dataset.communityId).toBe('comm_harbor');
    expect(pill.textContent).toContain('北港同盟');

    // Focused members have .cn-comm-focus, cross-community bridges have .cn-bridge-conflict / .cn-bridge-ally, unrelated nodes dimmed
    const svg = root.querySelector('.cn-svg')!;
    expect(svg.querySelectorAll('.cn-node.cn-comm-focus')).toHaveLength(3);
    expect(svg.querySelectorAll('.cn-wire.cn-bridge-conflict').length).toBeGreaterThanOrEqual(1);
    expect(svg.querySelectorAll('.cn-wire.cn-bridge-ally').length).toBeGreaterThanOrEqual(1);
    expect(svg.querySelectorAll('.cn-node.cn-dim').length).toBeGreaterThan(0);

    // Hover a node then leave -> MUST restore community focus highlight (NOT wipe to blank!)
    const anyNode = svg.querySelector('.cn-node[data-vertex="0"]')!;
    anyNode.dispatchEvent({ type: 'pointerover', pointerType: 'mouse', buttons: 0, bubbles: true });
    expect(anyNode.classList.contains('cn-selected')).toBe(true);
    anyNode.dispatchEvent({ type: 'pointerout', pointerType: 'mouse', relatedTarget: svg, bubbles: true });
    expect(anyNode.classList.contains('cn-selected')).toBe(false);
    expect(svg.querySelectorAll('.cn-node.cn-comm-focus')).toHaveLength(3);
    expect(svg.querySelectorAll('.cn-node.cn-dim').length).toBeGreaterThan(0);
    expect(svg.querySelectorAll('.cn-wire.cn-bridge-conflict').length).toBeGreaterThanOrEqual(1);

    // Pressing Escape clears focusedCommunityId WITHOUT closing #canon-graph-panel!
    root.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, bubbles: true });
    expect(panel.isOpen()).toBe(true);
    expect(root.querySelector('.cn-comm-pill')).toBeNull();
    expect(root.querySelectorAll('.cn-node.cn-comm-focus')).toHaveLength(0);

    // Toggling toolbar community color button turns off coloring & syncs sidebar checkbox
    root.querySelector('[data-act="toggle-community-color"]')!.click();
    expect(root.querySelector('[data-act="toggle-community-color"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector<MiniEl>('input[data-layer="communityColor"]')!.checked).toBe(false);
    expect(root.querySelectorAll('.cn-node.cn-comm-s0')).toHaveLength(0);

    // Toggling sidebar checkbox turns community coloring back on & syncs toolbar button
    const chk2 = root.querySelector<MiniEl>('input[data-layer="communityColor"]')!;
    chk2.checked = true;
    chk2.dispatchEvent({ type: 'change', target: chk2, bubbles: true });
    expect(root.querySelector('[data-act="toggle-community-color"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('.cn-node.cn-comm-s0').length).toBeGreaterThan(0);

    // Pressing Escape again (with no focused community / detail open) closes the panel
    root.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, bubbles: true });
    expect(panel.isOpen()).toBe(false);
  });

  it('dismisses community focus via .cn-comm-pill clear button while staying in web view', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    root.querySelector('[data-act="factions"]')!.click();
    root.querySelector('.cg-fac-card[data-community-id="comm_iron"] .cg-fac-focus[data-act="faction-focus-community"]')!.click();
    expect(root.querySelector('.cn-comm-pill')!.dataset.communityId).toBe('comm_iron');

    root.querySelector('[data-act="clear-community-focus"]')!.click();
    expect(root.querySelector('.cn-comm-pill')).toBeNull();
    expect(root.querySelector('[data-act="web"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(panel.isOpen()).toBe(true);
  });

  it('focuses target community from a bridge button and resets focusedCommunityId on scope/mode switch', () => {
    installMiniDom();
    const g = baseGraph();
    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: false }),
      () => {},
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = () => makeRichOverview();
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;

    // From 北港同盟 card, click bridge's target community button for 铁穹议会
    root.querySelector('[data-act="factions"]')!.click();
    const bridgeTargetBtn = root.querySelector('.cg-fac-card[data-community-id="comm_harbor"] .cg-fac-bridge [data-act="faction-focus-community"][data-community-id="comm_iron"]')!;
    expect(bridgeTargetBtn).not.toBeNull();
    bridgeTargetBtn.click();
    expect(root.querySelector('.cn-comm-pill')!.dataset.communityId).toBe('comm_iron');

    // Switching relScope clears focusedCommunityId
    const scopeSel = root.querySelector<MiniEl>('.cn-scope')!;
    scopeSel.value = 'shared';
    scopeSel.dispatchEvent({ type: 'change', target: scopeSel, bubbles: true });
    expect(root.querySelector('.cn-comm-pill')).toBeNull();

    // Focus again then switch mode to pack -> clears focusedCommunityId
    root.querySelector('[data-act="factions"]')!.click();
    root.querySelector('.cg-fac-card[data-community-id="comm_harbor"] .cg-fac-focus[data-act="faction-focus-community"]')!.click();
    expect(root.querySelector('.cn-comm-pill')!.dataset.communityId).toBe('comm_harbor');
    root.querySelector('[data-mode="pack"]')!.click();
    expect(root.querySelector('.cn-comm-pill')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 7. M15 anti-spoiler parity & XSS escaping across all faction fields
// ---------------------------------------------------------------------------
describe('M21 GraphPanel #7: M15 blind vs spoiler parity & XSS escaping', () => {
  it('keeps mode=current without .cg-spoil, gates mode=pack behind .cg-spoil, and XSS-escapes all faction content', () => {
    installMiniDom();
    const g = baseGraph();
    let spoilersState = false;
    const commCalls: Array<{ spoilers: boolean; scope: RelationshipScope }> = [];
    const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';

    const panel = new GraphPanel(
      () => ({ pack: g, current: g, spoilers: spoilersState }),
      (v) => { spoilersState = v; },
      async () => {},
      () => [],
      () => null,
      () => null,
      () => makeRichRelations(),
    );
    panel.getCommunities = (spoilers, scope) => {
      commCalls.push({ spoilers, scope });
      return makeRichOverview({
        scope,
        spoilers,
        communities: [
          {
            ...makeRichOverview().communities[0],
            name: `阵营 ${xssPayload}`,
            primaryOrgs: [{ orgId: 'o1', name: `组织 ${xssPayload}`, count: 2, coverage: 1 }],
            coreHubs: [
              { entityId: 'p_player', name: `人物 ${xssPayload}`, isPlayer: true, intraDegree: 2, bridgeDegree: 1, hubScore: 4, orgHint: `提示 ${xssPayload}` },
            ],
            bridges: [
              {
                ...makeRichOverview().bridges[0],
                personAName: `甲 ${xssPayload}`,
                personBName: `乙 ${xssPayload}`,
                label: `关系 ${xssPayload}`,
                communityBName: `对岸 ${xssPayload}`,
              },
            ],
            recentAnchors: [
              { kind: 'occurrence', id: 'a1', tick: 90, timeLabel: `D1 ${xssPayload}`, tag: `标签 ${xssPayload}`, text: `动态 ${xssPayload}` },
            ],
          },
        ],
        unclustered: {
          count: 1,
          preview: [{ entityId: 'u1', name: `散人 ${xssPayload}`, isPlayer: false, orgHint: `行商 ${xssPayload}`, negativeEdgeCount: 0 }],
        },
      });
    };

    // mode='current': NO .cg-spoil checkbox, passes spoilers=false
    panel.openAt({ mode: 'current', panel: 'relations' });
    const root = panel.el as unknown as MiniEl;
    expect(root.querySelector('.cg-spoil')).toBeNull();
    root.querySelector('[data-act="factions"]')!.click();
    expect(root.querySelector('.cg-spoil')).toBeNull();
    expect(commCalls.at(-1)).toEqual({ spoilers: false, scope: 'story' });

    // Zero raw <script> or <img> injected anywhere inside .cg-factions-wrap
    const wrap = root.querySelector('.cg-factions-wrap')!;
    expect(wrap.querySelectorAll('script')).toHaveLength(0);
    expect(wrap.querySelectorAll('img')).toHaveLength(0);
    expect(wrap.innerHTML).not.toContain('<script>');
    expect(wrap.innerHTML).not.toContain('<img ');
    expect(wrap.innerHTML).toContain('&lt;script&gt;evil()&lt;/script&gt;');

    // English locale check
    setLang('en');
    root.querySelector('[data-act="factions"]')!.click();
    panel.openAt({ mode: 'pack', panel: 'relations' });
    expect(root.querySelector('[data-act="factions"]')!.textContent).toBe('Factions');

    // mode='pack': .cg-spoil present and starts unchecked (blind)
    const spoilChk = root.querySelector<MiniEl>('.cg-spoil')!;
    expect(spoilChk).not.toBeNull();
    expect(spoilChk.checked).toBe(false);
    expect(commCalls.at(-1)).toEqual({ spoilers: false, scope: 'canon' });

    // Enabling .cg-spoil passes spoilers=true to getCommunities
    spoilChk.checked = true;
    spoilChk.dispatchEvent({ type: 'change', target: spoilChk, bubbles: true });
    expect(commCalls.at(-1)).toEqual({ spoilers: true, scope: 'canon' });
  });
});
