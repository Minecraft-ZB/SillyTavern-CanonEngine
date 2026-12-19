import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineLivingWorldView } from '../../src/core/runtime/engine';
import type {
  LivingWorldAgendaView,
  LivingWorldMode,
  LivingWorldPulseView,
} from '../../src/core/runtime/living-world';
import {
  GraphPanel,
  type GraphData,
  type LivingWorldController,
  type WorldlinePanel,
} from '../../src/core/ui/graph';
import { getLang, setLang, t } from '../../src/core/ui/i18n';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Minimal DOM harness (Node Vitest environment, no jsdom required)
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
    return i > 0 ? this.parentElement.children[i - 1] : null;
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
  getBoundingClientRect() {
    return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight };
  }
  addEventListener(type: string, fn: (e: any) => void) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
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
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (_cb: any) => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('window', globalThis);
  const lsMap = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => { lsMap.set(k, String(v)); },
    removeItem: (k: string) => { lsMap.delete(k); },
  });
  return { doc, body };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

// ---------------------------------------------------------------------------
// Fixture builders (100% genre-agnostic)
// ---------------------------------------------------------------------------
function makeGraphData(): GraphData {
  return {
    nodes: [{ id: 'ev1', title: '港口清晨', lane: 'RUNTIME', tick: 480, when: 'D0 08:00', summary: '开局场景' }],
    edges: [],
    nowTick: 600,
    arcs: [],
    origin: { y: 2026, m: 4, d: 1 },
  };
}

function makeRichPulses(): {
  publicPulse: LivingWorldPulseView;
  circlePulse: LivingWorldPulseView;
  silentPulse: LivingWorldPulseView;
  discoveredPulse: LivingWorldPulseView;
  archivedPulse: LivingWorldPulseView;
} {
  const publicPulse: LivingWorldPulseView = {
    id: 'p_public',
    stage: 'foreshadowed',
    topicLabel: '码头公开拍卖会暗箱',
    entityIds: ['npc_secret_boss'],
    placeIds: ['loc_pier'],
    orgIds: [],
    visibilityTier: 'public',
    medium: '港务布告',
    headline: '南码头今晚举办航运物资公开拍卖',
    summary: '港务署张贴告示，今晚八点于三号货栈拍卖一批无主器材。',
    publicBasis: '港务公告栏张贴通告',
    scheduledTick: 1200, // > nowTick (600)
    expiresTick: 1800,
    createdTick: 500,
    updatedTick: 580,
    accessKind: 'public',
    accessLabel: '公开消息',
    covertToActiveGuise: false,
    followed: false,
    read: false,
    dismissed: false,
    secretTruth: 'SECRET_AUCTION_SMUGGLING_TRUTH',
    circleScoped: {
      medium: '商行密笺',
      headline: '商行暗地抢拍底价',
      summary: '只有商行内部才知道的底价情报。',
      access: { orgIds: ['org_guild'], roleKeywords: ['掌柜'] },
    },
  };

  const circlePulse: LivingWorldPulseView = {
    id: 'p_circle',
    stage: 'escalating',
    topicLabel: '巡夜队调防',
    entityIds: ['npc_guard'],
    placeIds: ['loc_gate'],
    orgIds: ['org_watch'],
    visibilityTier: 'circle',
    medium: '值夜传讯',
    headline: '北门巡夜队临时增派双倍人手',
    summary: '内部通传称近期货船入港频密，夜班人手紧急调防。',
    scheduledTick: 500, // <= nowTick (600) -> jump button MUST NOT appear
    expiresTick: 1900,
    createdTick: 520,
    updatedTick: 590,
    accessKind: 'org',
    accessLabel: '通过所属组织「港务巡夜队」',
    covertToActiveGuise: false,
    followed: true,
    read: false,
    dismissed: false,
    secretTruth: 'SECRET_GUARD_BRIBE_TRUTH',
  };

  const silentPulse: LivingWorldPulseView = {
    id: 'p_silent',
    stage: 'brewing',
    topicLabel: '地下密室交易',
    entityIds: ['npc_shadow'],
    placeIds: ['loc_vault'],
    orgIds: [],
    visibilityTier: 'silent',
    medium: '密信',
    headline: 'SILENT_HEADLINE_MUST_NOT_LEAK',
    summary: 'SILENT_SUMMARY_MUST_NOT_LEAK',
    scheduledTick: null,
    expiresTick: 2000,
    createdTick: 530,
    updatedTick: 595,
    accessLabel: '暗线未显（剧透视图）',
    covertToActiveGuise: false,
    followed: false,
    read: false,
    dismissed: false,
    secretTruth: 'SECRET_UNDERGROUND_PLOT_ONLY',
    circleScoped: {
      medium: '地下暗语',
      headline: '黑市暗标',
      summary: '需黑市联系人引荐。',
      access: { contactIds: ['npc_broker'] },
    },
  };

  const discoveredPulse: LivingWorldPulseView = {
    id: 'p_discovered',
    stage: 'escalating',
    topicLabel: '仓库失窃案',
    entityIds: ['npc_clerk'],
    placeIds: ['loc_pier'],
    orgIds: [],
    visibilityTier: 'public',
    medium: '街巷流言',
    headline: '旧货栈昨夜失窃',
    summary: '街坊传言二号货栈丢了两箱账册。',
    publicBasis: '巡捕清晨封锁现场',
    scheduledTick: null,
    expiresTick: 1600,
    createdTick: 490,
    updatedTick: 560,
    accessKind: 'public',
    accessLabel: '公开消息',
    covertToActiveGuise: false,
    followed: false,
    read: true,
    dismissed: false,
    discoveredByPlayer: true,
    secretTruth: 'PLAYER_DISCOVERED_LEDGER_TRUTH',
  };

  const archivedPulse: LivingWorldPulseView = {
    id: 'p_archived',
    stage: 'resolved',
    topicLabel: '早市风波',
    entityIds: [],
    placeIds: [],
    orgIds: [],
    visibilityTier: 'public',
    medium: '市集口碑',
    headline: '早市摊位纠纷已调停',
    summary: '两家鱼贩经街长调解各自收摊。',
    publicBasis: '市集众人围观',
    scheduledTick: null,
    expiresTick: null,
    createdTick: 300,
    updatedTick: 400,
    accessKind: 'public',
    accessLabel: '公开消息',
    covertToActiveGuise: false,
    followed: false,
    read: true,
    dismissed: false,
    secretTruth: 'ARCHIVED_SECRET_TRUTH',
  };

  return { publicPulse, circlePulse, silentPulse, discoveredPulse, archivedPulse };
}

function makeRichAgendas(): { publicAcq: LivingWorldAgendaView; privateAcq: LivingWorldAgendaView } {
  const publicAcq: LivingWorldAgendaView = {
    clusterKey: 'npc_lin',
    entityId: 'npc_lin',
    entityName: '林掌柜',
    publicSummary: '正在南码头茶棚核对货运清单',
    locationId: 'loc_teahouse',
    locationName: '南码头茶棚',
    lastTick: 590,
    source: 'catchup',
    goal: 'PRIVATE_GOAL_LIN_BUY_WAREHOUSE',
    progress: 'PRIVATE_PROGRESS_LIN_HALFWAY',
    nextMove: 'PRIVATE_NEXT_LIN_BRIBE_CLERK',
    expectedBeat: 'PRIVATE_BEAT_LIN_MIDNIGHT',
    privatePlan: 'PRIVATE_PLAN_LIN_SECRET_DEAL',
  };

  const privateAcq: LivingWorldAgendaView = {
    clusterKey: 'npc_chen',
    entityId: 'npc_chen',
    entityName: '陈账房',
    publicSummary: null,
    locationId: 'loc_vault',
    locationName: '地下账房',
    lastTick: 585,
    source: 'evolve',
    goal: 'PRIVATE_GOAL_CHEN_HIDE_BOOKS',
    progress: 'PRIVATE_PROGRESS_CHEN_PACKING',
    nextMove: 'PRIVATE_NEXT_CHEN_FLEE_PORT',
    expectedBeat: 'PRIVATE_BEAT_CHEN_DAWN',
    privatePlan: 'PRIVATE_PLAN_CHEN_BURN_LEDGER',
  };

  return { publicAcq, privateAcq };
}

function makeHarness(opts: {
  mode?: LivingWorldMode;
  nsfwMode?: boolean;
  busy?: boolean;
  spoilers?: boolean;
  preview?: string;
  pulses?: LivingWorldPulseView[];
  archivedPulses?: LivingWorldPulseView[];
  agendas?: LivingWorldAgendaView[];
  withJump?: boolean;
  withDismiss?: boolean;
  nowTick?: number;
  origin?: { y: number; m: number; d: number } | null;
  evolveImpl?: () => Promise<{ ok: boolean; reason?: string; addedOps?: number }>;
  passLeakedBlindFields?: boolean;
} = {}) {
  installMiniDom();
  const baseG = makeGraphData();
  const nowTick = opts.nowTick ?? baseG.nowTick ?? 600;
  const origin = opts.origin !== undefined ? opts.origin : (baseG.origin ?? null);
  const g: GraphData = { ...baseG, nowTick, origin };
  const rich = makeRichPulses();
  const ags = makeRichAgendas();

  let spoilersState = !!opts.spoilers;
  let modeState: LivingWorldMode = opts.mode ?? 'auto';
  let nsfwState = !!opts.nsfwMode;
  let busyState = !!opts.busy;
  const pulses = opts.pulses ?? [rich.publicPulse, rich.circlePulse, rich.silentPulse, rich.discoveredPulse];
  const archivedPulses = opts.archivedPulses ?? [rich.archivedPulse];
  const agendas = opts.agendas ?? [ags.publicAcq, ags.privateAcq];

  const readCalls: boolean[] = [];
  const modeCalls: LivingWorldMode[] = [];
  const watchCalls: string[] = [];
  const readMarkCalls: Array<string | 'all'> = [];
  const dismissCalls: string[] = [];
  const jumpCalls: Array<{ tick: number; description: string; title?: string }> = [];
  let evolveCalls = 0;

  const projectView = (spoilers: boolean): EngineLivingWorldView => {
    readCalls.push(spoilers);
    if (modeState === 'off') {
      return {
        mode: 'off',
        revision: 'rev-off',
        lastTick: 590,
        unreadCount: 0,
        pulses: [],
        archivedPulses: [],
        agendas: [],
        nsfwMode: nsfwState,
        busy: busyState,
        nowTick,
        originDate: origin,
      };
    }

    const visPulses = opts.passLeakedBlindFields
      ? pulses
      : pulses
          .filter((p) => spoilers || (!p.dismissed && (p.visibilityTier !== 'silent' || p.discoveredByPlayer)))
          .map((p) => {
            if (spoilers) return p;
            const { secretTruth, circleScoped, publicOpen, ...rest } = p;
            return p.discoveredByPlayer ? { ...rest, secretTruth } : rest;
          });

    const visArchived = archivedPulses
      .filter((p) => spoilers || (!p.dismissed && (p.visibilityTier !== 'silent' || p.discoveredByPlayer)))
      .map((p) => {
        if (spoilers) return p;
        const { secretTruth, circleScoped, publicOpen, ...rest } = p;
        return p.discoveredByPlayer ? { ...rest, secretTruth } : rest;
      });

    const visAgendas = opts.passLeakedBlindFields
      ? agendas
      : spoilers
        ? agendas
        : agendas
            .filter((a) => !!(a.publicSummary && a.publicSummary.trim()))
            .map((a) => ({
              clusterKey: a.clusterKey,
              entityId: a.entityId,
              entityName: a.entityName,
              publicSummary: a.publicSummary,
              locationId: null,
              locationName: null,
              lastTick: a.lastTick,
              source: a.source,
            }));

    const unreadCount = nsfwState ? 0 : visPulses.filter((p) => !p.read && !p.dismissed).length;
    return {
      mode: modeState,
      revision: `rev-${modeState}-${unreadCount}-${spoilers ? 1 : 0}`,
      lastTick: 595,
      unreadCount,
      pulses: visPulses,
      archivedPulses: visArchived,
      agendas: visAgendas,
      nsfwMode: nsfwState,
      busy: busyState,
      nowTick,
      originDate: origin,
    };
  };

  const controller: LivingWorldController = {
    read: (spoilers) => projectView(spoilers),
    setMode: async (m) => {
      modeCalls.push(m);
      modeState = m;
    },
    evolveNow: async () => {
      evolveCalls++;
      if (opts.evolveImpl) return opts.evolveImpl();
      return { ok: true, addedOps: 1 };
    },
    toggleWatch: async (id) => {
      watchCalls.push(id);
      const hit = pulses.find((p) => p.id === id);
      if (hit) hit.followed = !hit.followed;
    },
    markRead: async (id) => {
      readMarkCalls.push(id);
      if (id === 'all') {
        for (const p of pulses) {
          if (spoilersState || p.visibilityTier !== 'silent' || p.discoveredByPlayer) p.read = true;
        }
      } else {
        const hit = pulses.find((p) => p.id === id);
        if (hit) hit.read = true;
      }
    },
    ...(opts.withDismiss !== false
      ? {
          dismiss: async (id: string) => {
            dismissCalls.push(id);
            const hit = pulses.find((p) => p.id === id);
            if (hit) hit.dismissed = true;
          },
        }
      : {}),
    ...(opts.withJump !== false
      ? {
          onJumpToTick: (tick, description, title) => {
            jumpCalls.push({ tick, description, title });
          },
        }
      : {}),
    modelHint: () => 'deepseek-chat · 分析模型 · 1 次调用',
  };

  const panel = new GraphPanel(
    () => ({
      pack: g,
      current: g,
      spoilers: spoilersState,
      ...(opts.preview ? { preview: opts.preview } : {}),
    }),
    (v) => { spoilersState = v; },
    async () => {},
    () => [],
    () => null,
    () => null,
    () => ({ rows: [], hidden: 0 }),
  );
  panel.livingWorld = controller;

  return {
    panel,
    root: panel.el as unknown as MiniEl,
    pulses,
    agendas,
    readCalls,
    modeCalls,
    watchCalls,
    readMarkCalls,
    dismissCalls,
    jumpCalls,
    getEvolveCalls: () => evolveCalls,
    setNsfw: (v: boolean) => { nsfwState = v; },
    setBusy: (v: boolean) => { busyState = v; },
    setModeDirect: (m: LivingWorldMode) => { modeState = m; },
    setSpoilersDirect: (v: boolean) => { spoilersState = v; },
  };
}

afterEach(() => {
  setLang('zh');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. i18n & 7-Tab Width / Ordering / Gating
// ===========================================================================
describe('M18 Worldline Pulses Tab — i18n, 7-Tab Fit & Gating', () => {
  it('provides ZH + EN M18 strings with EN tab label <= 5 chars ("Pulse") and step_living_world monitor label', () => {
    setLang('zh');
    expect(t('wlPulses')).toBe('风闻');
    expect(t('step_living_world')).toBe('活世界演化');
    expect(t('lwMode_auto')).toBe('自动');
    expect(t('lwMode_manual')).toBe('手动');
    expect(t('lwMode_off')).toBe('关闭');
    expect(t('lwEvolve')).toBe('立即演化一拍');
    expect(t('lwEvolving')).toBe('演化中…');
    expect(t('lwModelHint')).toBe('分析模型 · 1 次调用');
    expect(t('lwMarkAllRead')).toBe('全部标为已读');
    expect(t('leapPulseTitle')).toBe('时间跳跃 · 跳到预告时刻');
    expect(t('lwBadgeCatchup')).toBe('休眠追平');
    expect(t('lwAgendaGoal')).toBe('目标');
    expect(t('lwAgendaProgress')).toBe('进展');
    expect(t('lwAgendaNextMove')).toBe('下一步');
    expect(t('lwAgendaExpectedBeat')).toBe('预计落点');
    expect(t('lwAgendaPrivatePlan')).toBe('私密打算');

    setLang('en');
    expect(t('wlPulses')).toBe('Pulse');
    expect(t('wlPulses').length).toBeLessThanOrEqual(5);
    expect(t('step_living_world')).toBe('Living World');
    expect(t('lwEvolve')).toBe('Evolve 1 beat');
    expect(t('pulseSearch')).not.toBe('pulseSearch');
    expect(t('leapPulseTitle')).not.toBe('leapPulseTitle');
    expect(getLang()).toBe('en');
  });

  it('keeps 7-arg GraphPanel backward compatible (6 tabs without livingWorld, 7 tabs in exact order with livingWorld)', () => {
    installMiniDom();
    const g = makeGraphData();
    const legacyPanel = new GraphPanel(() => ({ pack: g, current: g, spoilers: false }), () => {});
    legacyPanel.toggle(true);
    const legacyRoot = legacyPanel.el as unknown as MiniEl;
    const legacyActs = legacyRoot.querySelectorAll('.cg-pages button').map((b) => b.dataset.act);
    expect(legacyActs).toEqual(['overview', 'list', 'map', 'relations', 'nature', 'members']);
    expect(legacyRoot.querySelector('.cg-pulses-btn')).toBeNull();
    expect(legacyRoot.querySelector('.cg-members-btn')).not.toBeNull();

    // With livingWorld attached -> exact 7-tab order
    const h = makeHarness();
    h.panel.toggle(true);
    const tabs = h.root.querySelectorAll('.cg-pages button');
    expect(tabs.map((b) => b.dataset.act)).toEqual([
      'overview', 'list', 'map', 'pulses', 'relations', 'nature', 'members',
    ]);
    expect(h.root.querySelector('.cg-members-btn')).not.toBeNull();
    const pulsesBtn = h.root.querySelector('.cg-pulses-btn')!;
    expect(pulsesBtn).not.toBeNull();
    expect(pulsesBtn.dataset.act).toBe('pulses');
    const dot = pulsesBtn.querySelector('.cg-tab-dot')!;
    expect(dot).not.toBeNull();
    expect(dot.hasAttribute('hidden')).toBe(false);

    // EN labels keep Pulse <= 5 chars
    setLang('en');
    h.panel.refresh();
    const enLabels = h.root.querySelectorAll('.cg-pages button').map((b) => b.textContent.trim());
    expect(enLabels).toEqual(['Overview', 'Events', 'Graph', 'Pulse', 'Links', 'People', 'Groups']);
    expect(enLabels[3].length).toBeLessThanOrEqual(5);
  });

  it('gates pulses tab off in preview mode and hides .cg-tab-dot when unreadCount === 0, nsfwMode, or mode === off', () => {
    const hPreview = makeHarness({ preview: 'Demo Pack' });
    hPreview.panel.toggle(true);
    expect(hPreview.root.querySelector('.cg-pulses-btn')).toBeNull();

    const h = makeHarness();
    h.panel.toggle(true);
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(false);

    // NSFW silences tab dot
    h.setNsfw(true);
    h.panel.refresh();
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(true);
    h.setNsfw(false);

    // off mode silences tab dot
    h.setModeDirect('off');
    h.panel.refresh();
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(true);
    h.setModeDirect('auto');

    // All read -> unreadCount === 0 -> dot hidden
    for (const p of h.pulses) p.read = true;
    h.panel.refresh();
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(true);
  });
});

// ===========================================================================
// 2. Blind-Mode 0%-Leak, 0-Hidden-Counts & Track 2 Public Acquaintance Lock
// ===========================================================================
describe('M18 Worldline Pulses Tab — Blind Anti-Spoiler & Public Acquaintance Lock', () => {
  it('enforces 0%-leak & 0-hidden-counts in blind mode even if raw view leaks extra fields (defense-in-depth)', () => {
    // Pass raw unstripped objects into blind mode to prove GraphPanel itself enforces defense-in-depth!
    const h = makeHarness({ spoilers: false, passLeakedBlindFields: true });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    const html = h.root.innerHTML;
    const text = h.root.textContent;

    // 1) Silent pulse completely invisible
    expect(h.root.querySelector('[data-pulse-id="p_silent"]')).toBeNull();
    expect(html).not.toContain('SILENT_HEADLINE_MUST_NOT_LEAK');
    expect(html).not.toContain('SILENT_SUMMARY_MUST_NOT_LEAK');
    expect(html).not.toContain('SECRET_UNDERGROUND_PLOT_ONLY');
    expect(h.root.querySelector('.cg-pulse-badge-silent')).toBeNull();
    expect(h.root.querySelector('.cg-pulse-badge-locked')).toBeNull();

    // 2) Public & circle undiscovered pulses never render secret_truth
    const pubCard = h.root.querySelector('[data-pulse-id="p_public"]')!;
    expect(pubCard).not.toBeNull();
    expect(pubCard.querySelector('.cg-pulse-secret')).toBeNull();
    expect(html).not.toContain('SECRET_AUCTION_SMUGGLING_TRUTH');
    expect(html).not.toContain('SECRET_GUARD_BRIBE_TRUTH');
    expect(html).not.toContain('ARCHIVED_SECRET_TRUTH');

    // 3) Accessed circle pulse renders explicit access source pill
    const circleCard = h.root.querySelector('[data-pulse-id="p_circle"]')!;
    expect(circleCard).not.toBeNull();
    expect(circleCard.querySelector('.cg-pulse-access')!.textContent).toContain('门路来源：通过所属组织「港务巡夜队」');

    // 4) Player-discovered pulse DOES show its uncovered truth
    const discCard = h.root.querySelector('[data-pulse-id="p_discovered"]')!;
    expect(discCard).not.toBeNull();
    expect(discCard.querySelector('.cg-pulse-secret')!.textContent).toContain('PLAYER_DISCOVERED_LEDGER_TRUTH');

    // 5) Spoiler-only filter pills strictly absent in blind mode
    expect(h.root.querySelector('[data-pulse-filter="underground"]')).toBeNull();
    expect(h.root.querySelector('[data-pulse-filter="agendas"]')).toBeNull();
    expect(h.root.querySelector('[data-pulse-filter="acquaintances"]')).not.toBeNull();

    // 6) Track 2 Acquaintances (USER REFINEMENT #3): ONLY name + publicSummary; zero private fields/catchup/hidden counts
    const agendasSec = h.root.querySelector('.cg-agendas-sec')!;
    expect(agendasSec).not.toBeNull();
    expect(agendasSec.querySelector('.cg-agendas-head')!.textContent).toBe('熟人近况');
    const agendaCards = agendasSec.querySelectorAll('.cg-agenda-card');
    expect(agendaCards).toHaveLength(1);
    expect(agendaCards[0].querySelector('.cg-agenda-name')!.textContent).toBe('林掌柜');
    expect(agendaCards[0].querySelector('.cg-agenda-public')!.textContent).toBe('正在南码头茶棚核对货运清单');
    expect(agendaCards[0].querySelector('.cg-agenda-grid')).toBeNull();
    expect(agendaCards[0].querySelector('.cg-agenda-private')).toBeNull();
    expect(agendaCards[0].querySelector('.cg-agenda-badge-catchup')).toBeNull();

    // Acquaintance without publicSummary is 100% invisible
    expect(html).not.toContain('陈账房');
    expect(html).not.toContain('PRIVATE_GOAL_LIN_BUY_WAREHOUSE');
    expect(html).not.toContain('PRIVATE_PROGRESS_LIN_HALFWAY');
    expect(html).not.toContain('PRIVATE_NEXT_LIN_BRIBE_CLERK');
    expect(html).not.toContain('PRIVATE_BEAT_LIN_MIDNIGHT');
    expect(html).not.toContain('PRIVATE_PLAN_LIN_SECRET_DEAL');
    expect(html).not.toContain('PRIVATE_PLAN_CHEN_BURN_LEDGER');
    expect(text).not.toContain('休眠追平');

    // 7) ZERO hidden counts anywhere in blind mode
    expect(text).not.toMatch(/另有\s*\d+|还有\s*\d+|未公开|无公开动态/);
  });

  it('omits both acquaintances filter pill and .cg-agendas-sec when no acquaintance has publicSummary in blind mode', () => {
    const ags = makeRichAgendas();
    const h = makeHarness({
      spoilers: false,
      agendas: [ags.privateAcq, { ...ags.publicAcq, publicSummary: '   ' }],
      passLeakedBlindFields: true,
    });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    expect(h.root.querySelector('[data-pulse-filter="acquaintances"]')).toBeNull();
    expect(h.root.querySelector('.cg-agendas-sec')).toBeNull();
    expect(h.root.textContent).not.toContain('林掌柜');
    expect(h.root.textContent).not.toContain('陈账房');
    expect(h.root.textContent).not.toMatch(/另有|还有\s*\d+|无公开/);
  });

  it('prevents search-oracle leaks in blind mode while filtering visible pulses & acquaintances in real time', () => {
    vi.useFakeTimers();
    const h = makeHarness({ spoilers: false, passLeakedBlindFields: true });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    const q = h.root.querySelector('.cg-q')!;
    expect(q.getAttribute('placeholder')).toBe(t('pulseSearch'));

    // Searching a hidden secretTruth must match ZERO cards (no search-oracle leak!)
    q.value = 'SECRET_AUCTION_SMUGGLING_TRUTH';
    q.dispatchEvent({ type: 'input', target: q, bubbles: true });
    vi.advanceTimersByTime(200);
    expect(h.root.querySelectorAll('.cg-pulse-card')).toHaveLength(0);
    expect(h.root.querySelectorAll('.cg-agenda-card')).toHaveLength(0);

    // Searching a hidden privatePlan must also match ZERO cards
    q.value = 'PRIVATE_PLAN_LIN_SECRET_DEAL';
    q.dispatchEvent({ type: 'input', target: q, bubbles: true });
    vi.advanceTimersByTime(200);
    expect(h.root.querySelectorAll('.cg-agenda-card')).toHaveLength(0);

    // Searching visible public text matches accurately
    q.value = '茶棚';
    q.dispatchEvent({ type: 'input', target: q, bubbles: true });
    vi.advanceTimersByTime(200);
    expect(h.root.querySelectorAll('.cg-pulse-card')).toHaveLength(0);
    expect(h.root.querySelectorAll('.cg-agenda-card')).toHaveLength(1);
    expect(h.root.querySelector('.cg-agenda-name')!.textContent).toBe('林掌柜');
  });

  it('filters accurately by public / circle / watched / acquaintances and escapes HTML/script payloads safely', () => {
    const rich = makeRichPulses();
    const ags = makeRichAgendas();
    const xssPulse: LivingWorldPulseView = {
      ...rich.publicPulse,
      id: 'p_xss',
      headline: '港务公告 <script>window.__xss=1</script>',
      summary: '正文字段 <img src=x onerror=alert(1)>',
    };
    const xssAcq: LivingWorldAgendaView = {
      ...ags.publicAcq,
      entityName: '商贩<b>甲</b>',
      publicSummary: '在栈桥候船 <script>x</script>',
    };
    const h = makeHarness({
      spoilers: false,
      pulses: [xssPulse, rich.circlePulse],
      archivedPulses: [],
      agendas: [xssAcq, ags.privateAcq],
    });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // XSS escaping: zero <script> or <img> elements rendered
    expect(h.root.querySelectorAll('script')).toHaveLength(0);
    expect(h.root.querySelectorAll('img')).toHaveLength(0);
    expect(h.root.innerHTML).toContain('&lt;script&gt;window.__xss=1&lt;/script&gt;');
    expect(h.root.innerHTML).toContain('&lt;script&gt;x&lt;/script&gt;');

    // Blind filter pills work accurately
    h.root.querySelector('[data-pulse-filter="public"]')!.click();
    expect(h.root.querySelectorAll('.cg-pulse-card').map((e) => e.dataset.pulseId)).toEqual(['p_xss']);
    expect(h.root.querySelector('.cg-agendas-sec')).toBeNull();

    h.root.querySelector('[data-pulse-filter="circle"]')!.click();
    expect(h.root.querySelectorAll('.cg-pulse-card').map((e) => e.dataset.pulseId)).toEqual(['p_circle']);

    h.root.querySelector('[data-pulse-filter="watched"]')!.click();
    expect(h.root.querySelectorAll('.cg-pulse-card').map((e) => e.dataset.pulseId)).toEqual(['p_circle']);

    h.root.querySelector('[data-pulse-filter="acquaintances"]')!.click();
    expect(h.root.querySelectorAll('.cg-pulse-card')).toHaveLength(0);
    expect(h.root.querySelectorAll('.cg-agenda-card')).toHaveLength(1);
    expect(h.root.querySelector('.cg-agenda-name')!.textContent).toBe('商贩<b>甲</b>');
  });
});

// ===========================================================================
// 3. Spoiler Mode Reveal & Auto-Reset Filter on Toggle OFF
// ===========================================================================
describe('M18 Worldline Pulses Tab — Spoiler Mode & Filter Auto-Reset', () => {
  it('reveals silent pulses, unmet circle locks, secret truths, and full 4-line + catchup agendas in spoiler mode, then auto-resets filter when toggled OFF', () => {
    const h = makeHarness({ spoilers: false });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    const spoilChk = h.root.querySelector('.cg-spoil')!;
    expect(spoilChk).not.toBeNull();
    expect(spoilChk.checked).toBe(false);

    // Turn spoilers ON
    spoilChk.checked = true;
    spoilChk.dispatchEvent({ type: 'change', target: spoilChk, bubbles: true });

    // Spoiler-only filters appear
    const underBtn = h.root.querySelector('[data-pulse-filter="underground"]')!;
    const agendasBtn = h.root.querySelector('[data-pulse-filter="agendas"]')!;
    expect(underBtn).not.toBeNull();
    expect(agendasBtn).not.toBeNull();

    // Silent pulse & locked badge & secret truth visible
    const silentCard = h.root.querySelector('[data-pulse-id="p_silent"]')!;
    expect(silentCard).not.toBeNull();
    expect(silentCard.classList.contains('is-silent')).toBe(true);
    expect(silentCard.querySelector('.cg-pulse-badge-silent')!.textContent).toBe('静默暗线 · 盲玩不可见');
    expect(silentCard.querySelector('.cg-pulse-badge-locked')!.textContent).toContain('未满足门路');
    expect(silentCard.querySelector('.cg-pulse-secret')!.textContent).toContain('SECRET_UNDERGROUND_PLOT_ONLY');

    // Public pulse with unmet circle_scoped shows locked badge + secret truth
    const pubCard = h.root.querySelector('[data-pulse-id="p_public"]')!;
    expect(pubCard.querySelector('.cg-pulse-badge-locked')!.textContent).toContain('未满足门路');
    expect(pubCard.querySelector('.cg-pulse-secret')!.textContent).toContain('SECRET_AUCTION_SMUGGLING_TRUTH');

    // Full Track 2 agendas (both public & private-only acquaintances) with 4-line grid, privatePlan & catchup badge
    const fullCards = h.root.querySelectorAll('.cg-agenda-card');
    expect(fullCards).toHaveLength(2);
    const linCard = h.root.querySelector('[data-entity-id="npc_lin"]')!;
    expect(linCard.querySelector('.cg-agenda-badge-catchup')!.textContent).toBe('休眠追平');
    expect(linCard.querySelectorAll('.cg-agenda-row')).toHaveLength(4);
    expect(linCard.querySelector('.cg-agenda-grid')!.textContent).toContain('目标');
    expect(linCard.querySelector('.cg-agenda-grid')!.textContent).toContain('PRIVATE_GOAL_LIN_BUY_WAREHOUSE');
    expect(linCard.querySelector('.cg-agenda-grid')!.textContent).toContain('进展');
    expect(linCard.querySelector('.cg-agenda-grid')!.textContent).toContain('下一步');
    expect(linCard.querySelector('.cg-agenda-grid')!.textContent).toContain('预计落点');
    expect(linCard.querySelector('.cg-agenda-private')!.textContent).toContain('私密打算');
    expect(linCard.querySelector('.cg-agenda-private')!.textContent).toContain('PRIVATE_PLAN_LIN_SECRET_DEAL');

    const chenCard = h.root.querySelector('[data-entity-id="npc_chen"]')!;
    expect(chenCard).not.toBeNull();
    expect(chenCard.querySelector('.cg-agenda-badge-catchup')).toBeNull();
    expect(chenCard.querySelector('.cg-agenda-private')!.textContent).toContain('PRIVATE_PLAN_CHEN_BURN_LEDGER');

    // Click spoiler-only 'underground' filter -> isolates silent + unmet-circle pulses
    underBtn.click();
    expect(h.root.querySelector('[data-pulse-filter="underground"]')!.classList.contains('is-on')).toBe(true);
    const underIds = h.root.querySelectorAll('.cg-pulse-card').map((el) => el.dataset.pulseId);
    expect(underIds).toContain('p_silent');
    expect(underIds).toContain('p_public');
    expect(underIds).not.toContain('p_circle');

    // Click spoiler-only 'agendas' filter -> shows full agendas only
    h.root.querySelector('[data-pulse-filter="agendas"]')!.click();
    expect(h.root.querySelector('[data-pulse-filter="agendas"]')!.classList.contains('is-on')).toBe(true);
    expect(h.root.querySelectorAll('.cg-pulse-card')).toHaveLength(0);
    expect(h.root.querySelectorAll('.cg-agenda-card')).toHaveLength(2);

    // Now toggle .cg-spoil OFF -> MUST auto-reset pulseFilter to 'all' and scrub all spoilers!
    const spoilChk2 = h.root.querySelector('.cg-spoil')!;
    spoilChk2.checked = false;
    spoilChk2.dispatchEvent({ type: 'change', target: spoilChk2, bubbles: true });

    expect(h.root.querySelector('[data-pulse-filter="all"]')!.classList.contains('is-on')).toBe(true);
    expect(h.root.querySelector('[data-pulse-filter="underground"]')).toBeNull();
    expect(h.root.querySelector('[data-pulse-filter="agendas"]')).toBeNull();
    expect(h.root.querySelector('[data-pulse-id="p_silent"]')).toBeNull();
    expect(h.root.querySelector('.cg-agenda-private')).toBeNull();
    expect(h.root.querySelector('.cg-agenda-badge-catchup')).toBeNull();
  });
});

// ===========================================================================
// 4. 0-Cost Controls, Explicit Evolve + Inline Error (0 Native Dialogs), Jump
// ===========================================================================
describe('M18 Worldline Pulses Tab — Controls, Evolve, Jump & Navigation', () => {
  it('handles 0-cost mode switching, watch/read/read-all actions, and NSFW/off banners', async () => {
    const h = makeHarness({ spoilers: false });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // Unread count is 2 (publicPulse + circlePulse) -> read-all button shown
    expect(h.root.querySelector('.cg-pulses-readall')).not.toBeNull();

    // Watch toggle (0-cost)
    const watchBtn = h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-watch"]')!;
    expect(watchBtn.getAttribute('aria-pressed')).toBe('false');
    watchBtn.click();
    await flushMicrotasks();
    expect(h.watchCalls).toEqual(['p_public']);
    expect(h.getEvolveCalls()).toBe(0);
    const watchAfter = h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-watch"]')!;
    expect(watchAfter.getAttribute('aria-pressed')).toBe('true');
    expect(watchAfter.classList.contains('is-on')).toBe(true);
    expect(watchAfter.textContent).toBe('★ 已关注');

    // Mark single read (0-cost) -> unread drops from 2 to 1 -> read-all hides
    h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-read"]')!.click();
    await flushMicrotasks();
    expect(h.readMarkCalls).toEqual(['p_public']);
    expect(h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-read"]')).toBeNull();
    expect(h.root.querySelector('.cg-pulses-readall')).toBeNull();

    // Reset unread to 2 and test mark-all-read
    h.pulses[0].read = false;
    h.panel.refresh();
    h.root.querySelector('[data-act="pulse-read-all"]')!.click();
    await flushMicrotasks();
    expect(h.readMarkCalls.at(-1)).toBe('all');
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(true);

    // Switch mode to manual -> off -> auto (0-cost)
    h.root.querySelector('[data-lw-mode="manual"]')!.click();
    await flushMicrotasks();
    expect(h.modeCalls).toEqual(['manual']);
    expect(h.root.querySelector('[data-lw-mode="manual"]')!.classList.contains('is-on')).toBe(true);

    h.root.querySelector('[data-lw-mode="off"]')!.click();
    await flushMicrotasks();
    expect(h.modeCalls).toEqual(['manual', 'off']);
    expect(h.root.querySelector('.cg-pulses-banner[data-banner="off"]')).not.toBeNull();
    expect(h.root.querySelector('.cg-pulses-evolve')!.disabled).toBe(true);

    // Switch back to auto and verify NSFW banner disables evolve
    h.root.querySelector('[data-lw-mode="auto"]')!.click();
    await flushMicrotasks();
    h.setNsfw(true);
    h.panel.refresh();
    expect(h.root.querySelector('.cg-pulses-banner[data-banner="nsfw"]')).not.toBeNull();
    expect(h.root.querySelector('.cg-pulses-evolve')!.disabled).toBe(true);
    expect(h.getEvolveCalls()).toBe(0);
  });

  it('runs explicit evolve with busy spinner and inline error banner using ZERO native dialogs', async () => {
    const alertSpy = vi.fn();
    const confirmSpy = vi.fn();
    const promptSpy = vi.fn();
    vi.stubGlobal('alert', alertSpy);
    vi.stubGlobal('confirm', confirmSpy);
    vi.stubGlobal('prompt', promptSpy);

    let resolveEvolve!: (r: { ok: boolean; reason?: string; addedOps?: number }) => void;
    const h = makeHarness({
      evolveImpl: () => new Promise((r) => { resolveEvolve = r; }),
    });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    const evolveBtn = h.root.querySelector('.cg-pulses-evolve')!;
    expect(evolveBtn.textContent).toBe('立即演化一拍');
    expect(h.root.querySelector('.cg-pulses-evolve-hint')!.textContent).toContain('分析模型');

    // Click evolve -> immediately enters busy state with spinner text
    evolveBtn.click();
    expect(h.getEvolveCalls()).toBe(1);
    const busyBtn = h.root.querySelector('.cg-pulses-evolve')!;
    expect(busyBtn.disabled).toBe(true);
    expect(busyBtn.textContent).toBe('演化中…');

    // Resolve with error -> inline banner shown, ZERO native dialogs
    resolveEvolve({ ok: false, reason: '模型返回超时' });
    await flushMicrotasks();
    const errBanner = h.root.querySelector('.cg-pulses-banner[data-banner="error"]')!;
    expect(errBanner).not.toBeNull();
    expect(errBanner.textContent).toContain('模型返回超时');
    expect(h.root.querySelector('.cg-pulses-evolve')!.disabled).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();

    // Closing panel resets inline error and filter
    h.panel.toggle(false);
    h.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(h.root.querySelector('.cg-pulses-banner[data-banner="error"]')).toBeNull();

    // Rejected evolveNow() promise also renders inline error banner with 0 native dialogs
    const hReject = makeHarness({
      evolveImpl: async () => { throw new Error('网络中断'); },
    });
    hReject.panel.openAt({ mode: 'current', panel: 'pulses' });
    hReject.root.querySelector('.cg-pulses-evolve')!.click();
    await flushMicrotasks();
    expect(hReject.root.querySelector('.cg-pulses-banner[data-banner="error"]')!.textContent).toContain('网络中断');
    expect(hReject.root.querySelector('.cg-pulses-evolve')!.disabled).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('renders jump button ONLY for future scheduledTick when onJumpToTick is wired and passes exact payload', () => {
    const h = makeHarness({ spoilers: false, withJump: true });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // p_public has scheduledTick=1200 > nowTick=600 -> button present
    const jumpBtn = h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-jump"]')!;
    expect(jumpBtn).not.toBeNull();
    expect(jumpBtn.textContent).toBe('⏩ 跳到预告时刻围观');

    // p_circle has scheduledTick=500 <= nowTick=600 -> button absent
    expect(h.root.querySelector('[data-pulse-id="p_circle"] [data-act="pulse-jump"]')).toBeNull();

    // p_discovered has scheduledTick=null -> button absent
    expect(h.root.querySelector('[data-pulse-id="p_discovered"] [data-act="pulse-jump"]')).toBeNull();

    jumpBtn.click();
    expect(h.jumpCalls).toEqual([{
      tick: 1200,
      description: '前往围观「南码头今晚举办航运物资公开拍卖」',
      title: '时间跳跃 · 跳到预告时刻',
    }]);

    // Without onJumpToTick callback -> jump button absent even for future scheduledTick
    const hNoJump = makeHarness({ spoilers: false, withJump: false });
    hNoJump.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(hNoJump.root.querySelector('[data-act="pulse-jump"]')).toBeNull();
  });

  it('supports openAt({ panel: "pulses" }), compare-exit, active-tab no-op guard, and .cg-pulses-wrap scroll preservation', async () => {
    const h = makeHarness({ spoilers: false });

    // Start in Two-Line Compare mode, then openAt({ panel: 'pulses' })
    h.panel.openAt({ comparing: true, panel: 'overview' });
    expect(h.root.querySelector('[data-act="compare"]')!.getAttribute('aria-pressed')).toBe('true');

    h.panel.openAt({ panel: 'pulses' as WorldlinePanel });
    expect(h.root.dataset.panel).toBe('pulses');
    expect(h.root.querySelector('[data-act="compare"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(h.root.querySelector('[data-mode="current"]')!.getAttribute('aria-pressed')).toBe('true');

    // Clicking active .cg-pulses-btn stays on pulses (no bounce back to overview)
    h.root.querySelector('.cg-pulses-btn')!.click();
    expect(h.root.dataset.panel).toBe('pulses');

    // Enter compare again and click .cg-pulses-btn -> exits compare cleanly
    h.root.querySelector('[data-act="compare"]')!.click();
    expect(h.root.querySelector('[data-act="compare"]')!.getAttribute('aria-pressed')).toBe('true');
    h.root.querySelector('.cg-pulses-btn')!.click();
    expect(h.root.dataset.panel).toBe('pulses');
    expect(h.root.querySelector('[data-act="compare"]')!.getAttribute('aria-pressed')).toBe('false');

    // Scroll preservation across watch click and refreshIfChanged
    const wrap = h.root.querySelector('.cg-pulses-wrap')!;
    wrap.scrollTop = 340;
    h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-watch"]')!.click();
    await flushMicrotasks();
    expect(h.root.querySelector('.cg-pulses-wrap')!.scrollTop).toBe(340);

    h.root.querySelector('.cg-pulses-wrap')!.scrollTop = 275;
    h.panel.refreshIfChanged('sig-next-revision');
    expect(h.root.querySelector('.cg-pulses-wrap')!.scrollTop).toBe(275);
  });

  it('wires graph.livingWorld & engine.livingWorldRevision() cleanly in standalone web host app.ts', () => {
    const webApp = readFileSync(join(ROOT, 'src', 'hosts', 'web', 'app.ts'), 'utf8');
    expect(webApp).toContain('engine.livingWorldRevision()');
    expect(webApp).toContain('graph.livingWorld = {');
    expect(webApp).toContain('engine.livingWorldView(sp)');
    expect(webApp).toContain('engine.setLivingWorldMode(mode)');
    expect(webApp).toContain('engine.evolveLivingWorld()');
    expect(webApp).toContain('engine.toggleWatchPulse(pulseId)');
    expect(webApp).toContain('engine.markPulseRead(pulseId)');
    expect(webApp).toContain('engine.dismissPulse(pulseId)');
    expect(webApp).toContain('{{time_leap:');
    expect(webApp).toContain('graph.toggle(false)');
  });
});

// ===========================================================================
// 5. LW8 Polish Refinements: Expiry Tags (#4-UI), Discord Spoiler Mask (#5),
//    0-Cost Dismiss Button (#6), & Duplicate topicLabel Removal (#8-UI)
// ===========================================================================
describe('M18 LW8 Polish — Expiry Tag, Discord Spoiler Mask, Dismiss & Duplicate topicLabel Removal', () => {
  it('renders .cg-pulse-expiry cleanly (today / ~N days / cross-year / expired / omitted when null) in blind & spoiler modes, ZH & EN', () => {
    const rich = makeRichPulses();
    const todayPulse: LivingWorldPulseView = {
      ...rich.publicPulse,
      id: 'p_today',
      expiresTick: 1080, // 2026-04-01 18:00 (same calendar day as nowTick=600)
    };
    const multiDayPulse: LivingWorldPulseView = {
      ...rich.circlePulse,
      id: 'p_days',
      expiresTick: 600 + 3 * 1440, // 2026-04-04 10:00 (~3 days)
    };
    const expiredPulse: LivingWorldPulseView = {
      ...rich.discoveredPulse,
      id: 'p_expired',
      expiresTick: 500, // <= nowTick (600)
    };
    const noExpiryPulse: LivingWorldPulseView = {
      ...rich.publicPulse,
      id: 'p_null_exp',
      expiresTick: null,
    };

    const h = makeHarness({
      spoilers: false,
      nowTick: 600,
      origin: { y: 2026, m: 4, d: 1 },
      pulses: [todayPulse, multiDayPulse, expiredPulse, noExpiryPulse],
      archivedPulses: [],
    });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // ZH blind mode
    expect(h.root.querySelector('[data-pulse-id="p_today"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('有效至 04-01 18:00（今日内有效）');
    expect(h.root.querySelector('[data-pulse-id="p_days"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('有效至 04-04 10:00（剩约 3 天）');
    const expChip = h.root.querySelector('[data-pulse-id="p_expired"] .cg-pulse-tag.cg-pulse-expiry')!;
    expect(expChip.textContent).toBe('已过有效期');
    expect(expChip.classList.contains('is-expired')).toBe(true);
    expect(h.root.querySelector('[data-pulse-id="p_null_exp"] .cg-pulse-expiry')).toBeNull();

    // Spoiler mode still shows expiry tags
    const spoilChk = h.root.querySelector('.cg-spoil')!;
    spoilChk.checked = true;
    spoilChk.dispatchEvent({ type: 'change', target: spoilChk, bubbles: true });
    expect(h.root.querySelector('[data-pulse-id="p_today"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('有效至 04-01 18:00（今日内有效）');
    expect(h.root.querySelector('[data-pulse-id="p_null_exp"] .cg-pulse-expiry')).toBeNull();

    // EN formatting
    setLang('en');
    h.panel.refresh();
    expect(h.root.querySelector('[data-pulse-id="p_today"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('Valid until 04-01 18:00 (today)');
    expect(h.root.querySelector('[data-pulse-id="p_days"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('Valid until 04-04 10:00 (~3d left)');
    expect(h.root.querySelector('[data-pulse-id="p_expired"] .cg-pulse-tag.cg-pulse-expiry')!.textContent).toBe('Expired');

    // Cross-year keeps YYYY-MM-DD HH:mm
    setLang('zh');
    const hYear = makeHarness({
      spoilers: false,
      nowTick: 600, // 2026-12-30 10:00
      origin: { y: 2026, m: 12, d: 30 },
      pulses: [{ ...rich.publicPulse, id: 'p_cross_year', expiresTick: 3 * 1440 + 1080 }], // 2027-01-02 18:00
      archivedPulses: [],
    });
    hYear.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(hYear.root.querySelector('[data-pulse-id="p_cross_year"] .cg-pulse-tag.cg-pulse-expiry')!.textContent)
      .toBe('有效至 2027-01-02 18:00（剩约 3 天）');
  });

  it('implements Discord-style click/keyboard spoiler mask on secretTruth & privatePlan, preserves session memory & scroll, clears on spoilers OFF or toggle(false), and exempts discoveredByPlayer', async () => {
    const h = makeHarness({ spoilers: true });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // 1) Discovered pulse renders plain text with NO .cg-spoiler-mask (even with global spoilers ON!)
    const discCard = h.root.querySelector('[data-pulse-id="p_discovered"]')!;
    expect(discCard.querySelector('.cg-pulse-secret')!.textContent).toContain('PLAYER_DISCOVERED_LEDGER_TRUTH');
    expect(discCard.querySelector('.cg-spoiler-mask')).toBeNull();

    // 2) Undiscovered pulse secretTruth & acquaintance privatePlan are concealed by default
    const pubMask = h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!;
    expect(pubMask).not.toBeNull();
    expect(pubMask.getAttribute('role')).toBe('button');
    expect(pubMask.getAttribute('tabindex')).toBe('0');
    expect(pubMask.dataset.act).toBe('toggle-spoiler-mask');
    expect(pubMask.dataset.maskKey).toBe('pulse:p_public');
    expect(pubMask.getAttribute('aria-expanded')).toBe('false');
    expect(pubMask.classList.contains('is-revealed')).toBe(false);
    expect(pubMask.querySelector('.cg-spoiler-veil')!.textContent).toBe('点击查看幕后真相');
    expect(pubMask.querySelector('.cg-spoiler-rehide')).toBeNull();
    expect(pubMask.querySelector('.cg-spoiler-text')!.textContent).toBe('SECRET_AUCTION_SMUGGLING_TRUTH');

    const linMask = h.root.querySelector('[data-entity-id="npc_lin"] .cg-agenda-private .cg-spoiler-mask')!;
    expect(linMask).not.toBeNull();
    expect(linMask.dataset.maskKey).toBe('agenda:npc_lin');
    expect(linMask.getAttribute('aria-expanded')).toBe('false');
    expect(linMask.classList.contains('is-revealed')).toBe(false);
    expect(linMask.querySelector('.cg-spoiler-veil')!.textContent).toBe('点击查看私密打算');

    // 3) Click reveals without jumping scroll
    h.root.querySelector('.cg-pulses-wrap')!.scrollTop = 260;
    pubMask.click();
    expect(h.root.querySelector('.cg-pulses-wrap')!.scrollTop).toBe(260);
    const pubRevealed = h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!;
    expect(pubRevealed.classList.contains('is-revealed')).toBe(true);
    expect(pubRevealed.getAttribute('aria-expanded')).toBe('true');
    expect(pubRevealed.querySelector('.cg-spoiler-veil')).toBeNull();
    expect(pubRevealed.querySelector('.cg-spoiler-rehide')!.textContent).toBe('点击重新遮住');

    // 4) Re-click re-masks cleanly
    pubRevealed.click();
    const pubRemasked = h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!;
    expect(pubRemasked.classList.contains('is-revealed')).toBe(false);
    expect(pubRemasked.getAttribute('aria-expanded')).toBe('false');
    expect(pubRemasked.querySelector('.cg-spoiler-veil')!.textContent).toBe('点击查看幕后真相');

    // 5) Keyboard Enter reveals & Space re-masks (for both pulse secretTruth & agenda privatePlan)
    pubRemasked.dispatchEvent({ type: 'keydown', key: 'Enter', target: pubRemasked, bubbles: true });
    expect(h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.getAttribute('aria-expanded')).toBe('true');

    const linBeforeKey = h.root.querySelector('[data-entity-id="npc_lin"] .cg-spoiler-mask')!;
    linBeforeKey.dispatchEvent({ type: 'keydown', key: ' ', target: linBeforeKey, bubbles: true });
    const linAfterSpace = h.root.querySelector('[data-entity-id="npc_lin"] .cg-spoiler-mask')!;
    expect(linAfterSpace.classList.contains('is-revealed')).toBe(true);
    expect(linAfterSpace.getAttribute('aria-expanded')).toBe('true');

    // 6) Session memory survives re-renders while global spoilers stays ON
    h.root.querySelector('[data-pulse-id="p_public"] [data-act="pulse-watch"]')!.click();
    await flushMicrotasks();
    expect(h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.classList.contains('is-revealed')).toBe(true);
    expect(h.root.querySelector('[data-entity-id="npc_lin"] .cg-spoiler-mask')!.classList.contains('is-revealed')).toBe(true);

    // Space again re-masks agenda privatePlan
    const linNow = h.root.querySelector('[data-entity-id="npc_lin"] .cg-spoiler-mask')!;
    linNow.dispatchEvent({ type: 'keydown', key: ' ', target: linNow, bubbles: true });
    expect(h.root.querySelector('[data-entity-id="npc_lin"] .cg-spoiler-mask')!.getAttribute('aria-expanded')).toBe('false');

    // 7) Toggling global .cg-spoil OFF clears revealedSpoilers (re-enabling starts concealed)
    const spoilChk = h.root.querySelector('.cg-spoil')!;
    spoilChk.checked = false;
    spoilChk.dispatchEvent({ type: 'change', target: spoilChk, bubbles: true });
    expect(h.root.querySelector('.cg-spoiler-mask')).toBeNull();
    // Discovered pulse STILL renders plain text in blind mode with NO mask
    expect(h.root.querySelector('[data-pulse-id="p_discovered"] .cg-pulse-secret')!.textContent).toContain('PLAYER_DISCOVERED_LEDGER_TRUTH');
    expect(h.root.querySelector('[data-pulse-id="p_discovered"] .cg-spoiler-mask')).toBeNull();

    const spoilChk2 = h.root.querySelector('.cg-spoil')!;
    spoilChk2.checked = true;
    spoilChk2.dispatchEvent({ type: 'change', target: spoilChk2, bubbles: true });
    expect(h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.getAttribute('aria-expanded')).toBe('false');

    // 8) Closing Worldline via toggle(false) clears revealedSpoilers
    h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.click();
    expect(h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.getAttribute('aria-expanded')).toBe('true');
    h.panel.toggle(false);
    h.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(h.root.querySelector('[data-pulse-id="p_public"] .cg-spoiler-mask')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('renders 0-cost .cg-pulse-dismiss on active cards only, hides dismissed pulse & syncs unread with 0 native dialogs', async () => {
    const alertSpy = vi.fn();
    const confirmSpy = vi.fn();
    const promptSpy = vi.fn();
    vi.stubGlobal('alert', alertSpy);
    vi.stubGlobal('confirm', confirmSpy);
    vi.stubGlobal('prompt', promptSpy);

    const h = makeHarness({ spoilers: false, withDismiss: true });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // Active cards have .cg-pulse-dismiss; archived cards do NOT
    const dismissBtn = h.root.querySelector('[data-pulse-id="p_public"] .cg-pulse-dismiss')!;
    expect(dismissBtn).not.toBeNull();
    expect(dismissBtn.dataset.act).toBe('pulse-dismiss');
    expect(dismissBtn.textContent).toBe('忽略');
    expect(h.root.querySelector('.cg-pulses-archived [data-act="pulse-dismiss"]')).toBeNull();
    // Unread starts at 2 (p_public + p_circle) -> read-all shown & tab dot visible
    expect(h.root.querySelector('.cg-pulses-readall')).not.toBeNull();
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(false);

    h.root.querySelector('.cg-pulses-wrap')!.scrollTop = 180;
    dismissBtn.click();
    await flushMicrotasks();

    expect(h.dismissCalls).toEqual(['p_public']);
    expect(h.getEvolveCalls()).toBe(0);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
    // Dismissed pulse immediately disappears in blind mode, scroll stays preserved, unread drops 2 -> 1 (read-all hides)
    expect(h.root.querySelector('[data-pulse-id="p_public"]')).toBeNull();
    expect(h.root.querySelector('.cg-pulses-wrap')!.scrollTop).toBe(180);
    expect(h.root.querySelector('.cg-pulses-readall')).toBeNull();

    // Dismiss remaining unread pulse -> tab dot hides
    h.root.querySelector('[data-pulse-id="p_circle"] .cg-pulse-dismiss')!.click();
    await flushMicrotasks();
    expect(h.dismissCalls).toEqual(['p_public', 'p_circle']);
    expect(h.root.querySelector('[data-pulse-id="p_circle"]')).toBeNull();
    expect(h.root.querySelector('.cg-tab-dot')!.hasAttribute('hidden')).toBe(true);

    // EN label check & omission when dismiss hook is absent
    setLang('en');
    const hEn = makeHarness({ spoilers: false, withDismiss: true });
    hEn.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(hEn.root.querySelector('[data-pulse-id="p_public"] .cg-pulse-dismiss')!.textContent).toBe('Dismiss');

    const hNoDismiss = makeHarness({ spoilers: false, withDismiss: false });
    hNoDismiss.panel.openAt({ mode: 'current', panel: 'pulses' });
    expect(hNoDismiss.root.querySelector('[data-act="pulse-dismiss"]')).toBeNull();
  });

  it('removes duplicate topicLabel gray tag chip in spoiler mode while keeping topicLabel as fallback title when headline is empty', () => {
    const rich = makeRichPulses();
    const emptyHeadlinePulse: LivingWorldPulseView = {
      ...rich.silentPulse,
      id: 'p_empty_headline',
      topicLabel: '备选主题兜底标题',
      headline: '',
    };
    const h = makeHarness({
      spoilers: true,
      pulses: [rich.publicPulse, emptyHeadlinePulse],
      archivedPulses: [],
    });
    h.panel.openAt({ mode: 'current', panel: 'pulses' });

    // p_public has headline !== topicLabel -> topicLabel MUST NOT be duplicated inside .cg-pulse-tags
    const pubTags = h.root.querySelectorAll('[data-pulse-id="p_public"] .cg-pulse-tag').map((el) => el.textContent);
    expect(pubTags).not.toContain(rich.publicPulse.topicLabel);

    // p_empty_headline has headline === '' -> title falls back to topicLabel, and tags still do not duplicate it
    const fallbackCard = h.root.querySelector('[data-pulse-id="p_empty_headline"]')!;
    expect(fallbackCard.querySelector('.cg-pulse-title')!.textContent).toBe('备选主题兜底标题');
    const fallbackTags = fallbackCard.querySelectorAll('.cg-pulse-tag').map((el) => el.textContent);
    expect(fallbackTags).not.toContain('备选主题兜底标题');
  });
});
