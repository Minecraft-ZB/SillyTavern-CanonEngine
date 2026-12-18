// M17 Wave 3 Stream A: Inspector Topic-Block UI, i18n, Workshop narrativePacing validation,
// and Prompt Center 3-Tier Director Pacing (including campaign() byte-invariance).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';
import { makeEngine, tick } from './fake';
import {
  DEFAULT_SETTINGS,
  NARRATIVE_PACINGS,
  createInspector,
  getLang,
  setLang,
  t,
  type CampaignData,
  type NarrativePacing,
} from '../../src/core';
type RecordDraft = NonNullable<CampaignData['manualRecords']>[number]['record'];
import { applyDraft, library, localOptions } from '../../src/hosts/sillytavern/workshop-data';
import { openPrompts } from '../../src/hosts/sillytavern/prompt-ui';
import { accountSettings } from '../../src/hosts/sillytavern/settings';
import type { StHost } from '../../src/hosts/sillytavern/st';

const demoPack = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');

// ---------------------------------------------------------------------------
// Minimal self-contained DOM harness for pure-Node Vitest UI testing
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const unescHtml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

class MiniEl {
  tagName: string;
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  _parts: (string | MiniEl)[] = [];
  attrs = new Map<string, string>();
  style: Record<string, string> = {};
  scrollTop = 0;
  inert = false;
  checked = false;
  open = false;
  _value = '';
  onclick: ((ev: any) => void) | null = null;
  onchange: ((ev: any) => void) | null = null;
  oninput: ((ev: any) => void) | null = null;
  oncancel: ((ev: any) => void) | null = null;
  onclose: ((ev: any) => void) | null = null;
  listeners = new Map<string, Array<(ev: any) => void>>();
  content: MiniEl;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.content = this;
  }

  get id() { return this.attrs.get('id') || ''; }
  set id(v: string) { this.attrs.set('id', v); }
  get className() { return this.attrs.get('class') || ''; }
  set className(v: string) { this.attrs.set('class', v); }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(v: boolean) { if (v) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  get value(): string {
    if (this.tagName === 'SELECT' && !this._value) {
      const opt = this.options.find((o) => o.hasAttribute('selected')) || this.options[0];
      return opt ? opt.value : '';
    }
    return this._value;
  }
  set value(v: string) { this._value = String(v ?? ''); }
  get options(): MiniEl[] { return this.querySelectorAll('option'); }

  get classList() {
    const tokens = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => tokens().includes(c),
      add: (...cs: string[]) => {
        const s = new Set(tokens());
        for (const c of cs) if (c) s.add(c);
        this.className = [...s].join(' ');
      },
      remove: (...cs: string[]) => {
        const drop = new Set(cs);
        this.className = tokens().filter((x) => !drop.has(x)).join(' ');
      },
      toggle: (c: string, force?: boolean) => {
        const has = tokens().includes(c);
        const next = force === undefined ? !has : force;
        if (next && !has) this.className = [...tokens(), c].join(' ');
        else if (!next && has) this.className = tokens().filter((x) => x !== c).join(' ');
        return next;
      },
    };
  }

  get dataset(): Record<string, string> {
    const self = this;
    return new Proxy({} as Record<string, string>, {
      get(_, prop: string) {
        const attr = 'data-' + prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        return self.attrs.get(attr);
      },
      set(_, prop: string, val: string) {
        const attr = 'data-' + prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        self.attrs.set(attr, String(val));
        return true;
      },
    });
  }

  setAttribute(k: string, v: string) {
    const lk = k.toLowerCase();
    this.attrs.set(lk, String(v));
    if (lk === 'value') this._value = String(v);
    if (lk === 'checked') this.checked = true;
    if (lk === 'open') this.open = true;
  }
  getAttribute(k: string) { return this.attrs.get(k.toLowerCase()) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k.toLowerCase()); }
  removeAttribute(k: string) {
    const lk = k.toLowerCase();
    this.attrs.delete(lk);
    if (lk === 'checked') this.checked = false;
    if (lk === 'open') this.open = false;
  }
  toggleAttribute(k: string, force?: boolean) {
    const on = force === undefined ? !this.hasAttribute(k) : force;
    if (on) this.setAttribute(k, ''); else this.removeAttribute(k);
    return on;
  }

  appendChild(c: MiniEl) {
    if (c.parentElement) c.remove();
    c.parentElement = this;
    this.children.push(c);
    this._parts.push(c);
    return c;
  }
  append(...nodes: (MiniEl | string)[]) {
    for (const n of nodes) {
      if (typeof n === 'string') this._parts.push(n);
      else this.appendChild(n);
    }
  }
  add(opt: MiniEl) {
    this.appendChild(opt);
    if (!this._value) this._value = opt.value;
  }
  remove() {
    if (!this.parentElement) return;
    const p = this.parentElement;
    p.children = p.children.filter((x) => x !== this);
    p._parts = p._parts.filter((x) => x !== this);
    this.parentElement = null;
  }
  replaceChildren(...nodes: (MiniEl | string)[]) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [];
    this.append(...nodes);
  }
  replaceWith(next: MiniEl) {
    const p = this.parentElement;
    if (!p) return;
    if (next.parentElement) next.remove();
    const ci = p.children.indexOf(this);
    const pi = p._parts.indexOf(this);
    next.parentElement = p;
    if (ci >= 0) p.children.splice(ci, 1, next);
    if (pi >= 0) p._parts.splice(pi, 1, next);
    this.parentElement = null;
  }
  contains(other: MiniEl | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get textContent(): string {
    return this._parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  }
  set textContent(v: string) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [String(v ?? '')];
  }

  get innerHTML(): string {
    return this._parts
      .map((p) => {
        if (typeof p === 'string') return p;
        const attrs = [...p.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
        const tag = p.tagName.toLowerCase();
        return VOID_TAGS.has(tag) ? `<${tag}${attrs}>` : `<${tag}${attrs}>${p.innerHTML}</${tag}>`;
      })
      .join('');
  }
  set innerHTML(html: string) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._parts = [];
    parseHtmlInto(this, String(html ?? ''));
  }

  insertAdjacentHTML(_pos: string, html: string) { parseHtmlInto(this, html); }
  showModal() { this.open = true; this.setAttribute('open', ''); }
  close() { this.open = false; this.removeAttribute('open'); this.onclose?.({ target: this }); }
  focus() { (globalThis as any).document.activeElement = this; }
  setSelectionRange() {}
  scrollIntoView() {}

  addEventListener(type: string, fn: (ev: any) => void) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: (ev: any) => void) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(type, list.filter((x) => x !== fn));
  }
  dispatchEvent(ev: { type: string; target?: any; bubbles?: boolean; preventDefault?: () => void; stopPropagation?: () => void }) {
    const event = {
      ...ev,
      target: ev.target ?? this,
      preventDefault: ev.preventDefault ?? (() => {}),
      stopPropagation: ev.stopPropagation ?? (() => {}),
    };
    let cur: MiniEl | null = this;
    while (cur) {
      if (event.type === 'click') cur.onclick?.(event);
      if (event.type === 'change') cur.onchange?.(event);
      if (event.type === 'input') cur.oninput?.(event);
      for (const fn of cur.listeners.get(event.type) || []) fn(event);
      if (event.bubbles === false) break;
      cur = cur.parentElement;
    }
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', bubbles: true });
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
            const selOpt = stack[i].options.find((o) => o.hasAttribute('selected')) || stack[i].options[0];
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
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const nativeDialogs: string[] = [];
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', MiniEl);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLTextAreaElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.stubGlobal('HTMLDialogElement', MiniEl);
  vi.stubGlobal('HTMLDetailsElement', MiniEl);
  vi.stubGlobal('CSS', { escape: (s: string) => String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&') });
  vi.stubGlobal('Option', function (this: any, text = '', value = '') {
    const el = new MiniEl('option');
    el.textContent = String(text);
    el.setAttribute('value', String(value ?? text));
    return el;
  });
  vi.stubGlobal('confirm', (m: string) => { nativeDialogs.push(`confirm:${m}`); return false; });
  vi.stubGlobal('prompt', (m: string) => { nativeDialogs.push(`prompt:${m}`); return null; });
  vi.stubGlobal('alert', (m: string) => { nativeDialogs.push(`alert:${m}`); });
  return { head, body, doc, nativeDialogs };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

afterEach(() => {
  setLang('zh');
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. i18n completeness (ZH + EN)
// ---------------------------------------------------------------------------
describe('M17 i18n strings (ZH + EN)', () => {
  const REQUIRED_KEYS = [
    'pacingTitle', 'pacingCurrent', 'pacingDefault', 'pacingRedline',
    'pacing_slow', 'pacing_episodic', 'pacing_chapter',
    'pacingDesc_slow', 'pacingDesc_episodic', 'pacingDesc_chapter',
    'pacingSwitched', 'pacingDefaultSwitched',
    'niSecBlocked', 'niSecDeferred', 'niSecOther', 'niTopicBlockedBadge', 'niTopicCoverage',
    'niReason_strong_dismissal', 'niReason_repeat_rejection', 'niReason_ooc_suppress',
    'niReason_ui_strong', 'niReason_manual_strong',
    'niRejectCount', 'niLinkedEntities', 'niLinkedEventsCount', 'niLinkedEventsTitles',
    'niUntil', 'niUnblockTopic', 'niUnblockContact', 'niDowngradeWish',
    'ciJumpBlocked', 'ciJumpBlockedBtn', 'niBlockCountHub',
    'dockTitle', 'dockQuickBtn', 'dockPick', 'dockFill',
    'dockKind_commitment', 'dockKind_sideline', 'dockKind_world_beat', 'dockKind_segment',
  ];

  it('provides non-empty distinct ZH and EN copy for all M17 pacing, topic-block, and auto-dock keys', () => {
    const orig = getLang();
    for (const lang of ['zh', 'en'] as const) {
      setLang(lang);
      for (const key of REQUIRED_KEYS) {
        const v = t(key);
        expect(v, `${lang}:${key}`).not.toBe(key);
        expect(v.trim().length, `${lang}:${key}`).toBeGreaterThan(0);
      }
    }
    setLang('zh');
    expect(t('pacing_slow')).toBe('细腻慢镜');
    expect(t('pacing_episodic')).toBe('剧集节奏（推荐）');
    expect(t('pacing_chapter')).toBe('章节推进');
    expect(t('niReason_strong_dismissal')).toBe('强硬回绝');
    expect(t('niReason_repeat_rejection')).toBe('二次拒绝自动升级');
    expect(t('niReason_ooc_suppress')).toBe('OOC 停止');
    expect(t('niReason_ui_strong')).toBe('手动强制');
    expect(t('niReason_manual_strong')).toBe('手动强制');
    expect(t('niUnblockTopic')).toBe('解除屏蔽 / 允许重提');
    expect(t('niDowngradeWish')).toBe('降为建议');

    setLang('en');
    expect(t('niReason_strong_dismissal')).toBe('Strong dismissal');
    expect(t('niReason_repeat_rejection')).toBe('Repeat rejection');
    expect(t('niReason_ooc_suppress')).toBe('OOC stop');
    expect(t('niReason_ui_strong')).toBe('Manual block');
    expect(t('niReason_manual_strong')).toBe('Manual block');
    setLang(orig);
  });
});

// ---------------------------------------------------------------------------
// 2. Workshop validation for narrativePacing
// ---------------------------------------------------------------------------
describe('M17 workshop-data narrativePacing validation', () => {
  it('validates slow/episodic/chapter in settings sheet and localOptions, rejecting invalid values', async () => {
    const { engine, host } = makeEngine();
    await engine.bind(demoPack, { mode: 'new', startTick: tick(1, 8) });
    await engine.reconcile('init', { allowModel: false });

    for (const tier of NARRATIVE_PACINGS) {
      const draft = library(engine, host.readTranscript());
      const sheet = draft.sheets.get('settings')!;
      expect(sheet.values.narrativePacing).toBe('episodic');
      if (tier !== 'episodic') {
        applyDraft(draft, [{ id: 'settings', field: 'narrativePacing', before: 'episodic', after: tier }], () => 'h');
        expect(draft.data.workshopSettings?.narrativePacing).toBe(tier);
        expect(localOptions(draft.data).narrativePacing).toBe(tier);
      }
    }

    const badDraft = library(engine, host.readTranscript());
    expect(() =>
      applyDraft(badDraft, [{ id: 'settings', field: 'narrativePacing', before: 'episodic', after: 'turbo' }], () => 'h'),
    ).toThrow(/可选值为 slow、episodic、chapter/);

    const badSaved = structuredClone(engine.campaign()!);
    badSaved.workshopSettings = { narrativePacing: 'invalid' as NarrativePacing, maxRepairs: 3 };
    expect(localOptions(badSaved)).toEqual({ maxRepairs: 3 });
  });
});

// ---------------------------------------------------------------------------
// 3. Inspector Topic-Block UI (decisions 3 sections, blind anti-spoiler, overview banner, contacts cross-badge)
// ---------------------------------------------------------------------------
describe('M17 Inspector topic-block UI', () => {
  async function setupEngineWithBlocks() {
    const { engine, host } = makeEngine();
    await engine.bind(demoPack, { mode: 'new', startTick: tick(1, 8) });
    const c = engine.campaign()!;
    c.integration = { since: '1.96.0' };
    const t0 = tick(1, 8);
    const manual = (rec: RecordDraft) => {
      (c.manualRecords ??= []).push({ afterMessageId: null, at: Date.now(), record: rec });
    };
    const engRec = (id: string, offsetMin: number, eng: NonNullable<RecordDraft['engagement']>, msgId?: string): RecordDraft => ({
      recordId: id,
      kind: 'engagement',
      storyTime: { lo: t0 + offsetMin, hi: t0 + offsetMin, precision: 'minute' },
      sourceRefs: msgId ? [{ messageId: msgId, variantId: 'v0', contentHash: 'h0', spans: [] }] : [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: `eng:${id}`,
      evidenceKind: 'direct',
      engagement: eng,
    });
    // Contact tied to event medic-ambush so blockedByBinding triggers on contacts tab
    manual({
      recordId: 'ct-ambush',
      kind: 'world_contact',
      storyTime: { lo: t0 + 1, hi: t0 + 1, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'contact ambush',
      evidenceKind: 'direct',
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'request',
        actors: ['mira'],
        quote: '米拉托人带信请你今晚去码头帮忙。',
      },
    });
    // 1) Strong dismissal on pack event -> bindingReason = 'strong_dismissal' (event title must mask in blind mode!)
    manual(engRec('e-strong', 5, {
      scopeKind: 'event',
      scopeRef: 'medic-ambush',
      scopeLabel: 'Ambush of Mira',
      stance: 'declined',
      quote: '我对码头这事毫无兴趣，别再打扰我了。',
      until: null,
      source: 'player_message',
    }));
    // 2) Repeat rejection (2 distinct player messages) on storyline -> bindingReason = 'repeat_rejection', rejectionCount = 2
    manual(engRec('e-rep-1', 10, {
      scopeKind: 'storyline',
      scopeRef: 'harbor-smuggling',
      scopeLabel: '港口走私线',
      stance: 'declined',
      quote: '今天不想接走私的活。',
      until: null,
      source: 'player_message',
    }, 'msg-rep-1'));
    manual(engRec('e-rep-2', 15, {
      scopeKind: 'storyline',
      scopeRef: 'harbor-smuggling',
      scopeLabel: '港口走私线',
      stance: 'declined',
      quote: '我都说过了，走私的事不参与。',
      until: null,
      source: 'player_message',
    }, 'msg-rep-2'));
    // 3) OOC suppress on faction -> bindingReason = 'ooc_suppress' (no downgrade button)
    manual(engRec('e-ooc', 20, {
      scopeKind: 'faction',
      scopeRef: 'council',
      scopeLabel: 'Council',
      stance: 'ooc_suppress',
      quote: '（OOC：别再把议会线往我身上引）',
      until: null,
      source: 'player_message',
    }, 'msg-ooc'));
    // 4) Manual UI strong block -> bindingReason = 'ui_strong'
    manual(engRec('e-manual', 22, {
      scopeKind: 'storyline',
      scopeRef: 'night-patrol',
      scopeLabel: '夜间巡逻',
      stance: 'declined',
      quote: '不去巡逻。',
      until: null,
      source: 'ui',
      strong: true,
    }));
    // 4) Timed deferral -> Section 2 (暂缓的约定)
    manual(engRec('e-defer', 25, {
      scopeKind: 'storyline',
      scopeRef: 'tea-visit',
      scopeLabel: '灯塔茶会',
      stance: 'deferred',
      quote: '明天下午再去喝茶。',
      until: tick(2, 15),
      source: 'player_message',
    }));
    // 5) Soft non-binding decline -> Section 3 (已重新开放 / 一般婉拒)
    manual(engRec('e-soft', 30, {
      scopeKind: 'storyline',
      scopeRef: 'market-errand',
      scopeLabel: '集市采买',
      stance: 'declined',
      quote: '这次先算了。',
      until: null,
      source: 'player_message',
    }));

    await engine.reconcile('setup', { allowModel: false });
    return { engine, host };
  }

  it('renders 3-section decisions tab with blind-mode anti-spoiler, overview jump banner, contacts badge, and 1-click unblock/downgrade without native dialogs', async () => {
    const { body, nativeDialogs } = installMiniDom();
    const { engine } = await setupEngineWithBlocks();
    const uiSettings = { inspectorOpen: true, quietDayJobs: true, dangers: true, dangerLevel: 'medium' };
    const toasts: Array<{ level: string; msg: string }> = [];
    const refreshUi = vi.fn();

    const insp = createInspector({
      engine: () => engine,
      settings: () => uiSettings,
      saveSettings: () => {},
      refreshUi,
      toast: (level, msg) => toasts.push({ level, msg }),
      tip: () => '',
      lastDraftPrompt: () => null,
    });

    // Overview tab: warning badge on decisions nav + .ci-jump-note banner
    insp.toggle(true);
    const root = body.querySelector('#canon-inspector')!;
    expect(root).not.toBeNull();
    const navBadge = root.querySelector('[data-tab="decisions"] .ci-badge.ci-warn');
    expect(navBadge?.textContent).toBe('4');
    const jumpBanner = root.querySelector('.ci-jump-note');
    expect(jumpBanner).not.toBeNull();
    expect(jumpBanner!.textContent).toContain('当前有 4 个话题已强制屏蔽');

    // Clicking jump banner button switches directly to decisions tab
    jumpBanner!.querySelector('[data-tab="decisions"]')!.click();
    expect(root.querySelector('[data-sec="blocked"] .ci-sec-head')).not.toBeNull();
    expect(root.querySelector('[data-sec="deferred"] .ci-sec-head')).not.toBeNull();
    expect(root.querySelector('[data-sec="other"] .ci-sec-head')).not.toBeNull();

    // Section 1: 4 binding cards covering all 4 trigger reasons, zero spoiler leak in blind mode
    const blockedCards = root.querySelectorAll('[data-sec="blocked"] .ci-item.ci-item-binding');
    expect(blockedCards).toHaveLength(4);
    const blockedText = root.querySelector('[data-sec="blocked"]')!.textContent;
    expect(blockedText).toContain('强硬回绝');
    expect(blockedText).toContain('二次拒绝自动升级');
    expect(blockedText).toContain('已拒 2 次');
    expect(blockedText).toContain('OOC 停止');
    expect(blockedText).toContain('手动强制');
    expect(blockedText).toContain('覆盖 1 个关联事件');
    // Blind mode MUST NOT leak canon pack event title "Ambush of Mira"
    expect(blockedText).not.toContain('Ambush of Mira');
    expect(root.querySelector('[data-topic-key="event:medic-ambush"] .ci-title')!.textContent).toBe('•••');

    // OOC suppress card has unblock button, NO downgrade button
    const oocCard = root.querySelector('[data-topic-key="faction:council"]')!;
    expect(oocCard.querySelector('.ci-binding-actions [data-act="ni-reopen-topic"]')).not.toBeNull();
    expect(oocCard.querySelector('.ci-binding-actions [data-act="ni-weak"]')).toBeNull();

    // Section 2: deferred commitment with until label
    const deferredSec = root.querySelector('[data-sec="deferred"]')!;
    expect(deferredSec.textContent).toContain('灯塔茶会');
    expect(deferredSec.textContent).toContain('暂缓至');

    // Section 3: soft non-binding decline only (NO duplication of blocked topics or deferred items!)
    const otherSec = root.querySelector('[data-sec="other"]')!;
    expect(otherSec.textContent).toContain('集市采买');
    expect(otherSec.textContent).not.toContain('港口走私线');
    expect(otherSec.textContent).not.toContain('灯塔茶会');

    // Toggle spoilers ON -> unmasks event title + linkedEventTitles
    engine.campaign()!.uiPreferences.spoilers = true;
    insp.render(true);
    expect(root.querySelector('[data-topic-key="event:medic-ambush"] .ci-title')!.textContent).toBe('Ambush of Mira');
    expect(root.querySelector('[data-topic-key="event:medic-ambush"] .ci-binding-meta')!.textContent).toContain('Ambush of Mira');

    // 1-click "降为建议" on repeat-rejection topic (harbor-smuggling)
    const repCard = root.querySelector('[data-topic-key="topic:港口走私线"]')
      || root.querySelectorAll('[data-sec="blocked"] .ci-item.ci-item-binding').find((c) => c.textContent.includes('港口走私线'))!;
    expect(repCard).toBeDefined();
    repCard.querySelector('[data-act="ni-weak"]')!.click();
    await flush();
    expect(root.querySelectorAll('[data-sec="blocked"] .ci-item.ci-item-binding')).toHaveLength(3);
    expect(root.querySelector('[data-sec="other"]')!.textContent).toContain('港口走私线');

    // Contacts tab: blocked contact displays .ci-tag.ci-tag-binding + 1-click 解除话题屏蔽
    root.querySelector('[data-tab="contacts"]')!.click();
    const blockedTag = root.querySelector('.ci-tag.ci-tag-binding');
    expect(blockedTag?.textContent).toBe('已屏蔽话题');
    const contactUnblock = root.querySelector('[data-act="ni-reopen-topic"]');
    expect(contactUnblock?.textContent).toBe('解除话题屏蔽');
    contactUnblock!.click();
    await flush();
    expect(root.querySelector('.ci-tag.ci-tag-binding')).toBeNull();
    expect(root.querySelector('[data-tab="decisions"] .ci-badge.ci-warn')?.textContent).toBe('2');

    // Remaining OOC + manual blocks: 1-click "解除屏蔽 / 允许重提" via openTab('decisions')
    insp.openTab('decisions');
    expect(root.querySelectorAll('[data-sec="blocked"] .ci-item.ci-item-binding')).toHaveLength(2);
    root.querySelector('[data-sec="blocked"] [data-act="ni-reopen-topic"]')!.click();
    await flush();
    expect(root.querySelectorAll('[data-sec="blocked"] .ci-item.ci-item-binding')).toHaveLength(1);
    root.querySelector('[data-sec="blocked"] [data-act="ni-reopen-topic"]')!.click();
    await flush();
    expect(root.querySelector('[data-sec="blocked"]')).toBeNull();
    expect(root.querySelector('[data-tab="decisions"] .ci-badge.ci-warn')).toBeNull();
    expect(nativeDialogs).toEqual([]);
    expect(toasts.length).toBeGreaterThanOrEqual(3);
    expect(refreshUi).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 4. Prompt Center 3-Tier Director Pacing + campaign() byte-invariance
// ---------------------------------------------------------------------------
describe('M17 Prompt Center 3-tier pacing & campaign invariance', () => {
  it('renders 3-tier pacing on story tab, leaves campaign() byte-identical unless explicitly clicked, and updates live preview on click', async () => {
    const { body, nativeDialogs } = installMiniDom();
    const { engine, host } = makeEngine();
    await engine.bind(demoPack, { mode: 'new', startTick: tick(1, 8) });
    await engine.reconcile('init', { allowModel: false });
    const c = engine.campaign()!;
    c.sessionId = 's-m17';
    c.branchId = 'b-m17';

    const extSettings: { canonEngine?: any } = { canonEngine: {} };
    const getSettings = () => accountSettings(extSettings);
    let savedSettingsCount = 0;
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        chat: [{ is_user: false, is_system: false, mes: '港口清晨的钟声响起。' }],
        characters: [{ avatar: 'Harbor.png', description: '' }],
        characterId: 0,
        saveSettingsDebounced: () => { savedSettingsCount++; },
      }),
    });

    const stHost = Object.assign(host, {
      isGroup: () => false,
      settings: getSettings,
    }) as unknown as StHost;

    const setPacingSpy = vi.spyOn(engine, 'setPacing');
    const campaignBefore = JSON.stringify(engine.campaign());

    openPrompts(stHost, engine, getSettings);
    const dialog = body.querySelector('#ce-prompts')!;
    expect(dialog).not.toBeNull();

    // Story tab renders .cp-pacing with 3 cards and episodic active by default
    const pacingBox = dialog.querySelector('.cp-pacing')!;
    expect(pacingBox.hidden).toBe(false);
    expect(pacingBox.querySelector('.cp-pacing-head')).not.toBeNull();
    expect(pacingBox.querySelector('.cp-pacing-grid')).not.toBeNull();
    const cards = pacingBox.querySelectorAll('.cp-pacing-card');
    expect(cards.map((b) => b.dataset.pacing)).toEqual(['slow', 'episodic', 'chapter']);
    expect(pacingBox.querySelector('[data-pacing="episodic"]')!.classList.contains('is-on')).toBe(true);
    expect(pacingBox.querySelector('[data-pacing="episodic"] .cp-pacing-title')!.textContent).toBe('剧集节奏（推荐）');
    expect(pacingBox.querySelector('[data-pacing="slow"] .cp-pacing-desc')!.textContent.length).toBeGreaterThan(5);
    expect(dialog.querySelector('pre')!.textContent).toContain('DIRECTOR PACING (episodic');

    // Switch to another tab -> .cp-pacing hides; edit note & save promptBook -> campaign() stays byte-identical!
    dialog.querySelector('nav [data-step="evaluate"]')!.click();
    expect(pacingBox.hidden).toBe(true);
    dialog.querySelector('nav [data-step="story"]')!.click();
    expect(pacingBox.hidden).toBe(false);

    const noteEl = dialog.querySelector('#cp-note')!;
    noteEl.value = '保留角色惯用称呼。';
    noteEl.dispatchEvent({ type: 'input', bubbles: true });
    dialog.querySelector('[data-cmd="save"]')!.click();
    dialog.querySelector('[data-cmd="yes"]')!.click();
    expect(savedSettingsCount).toBe(1);
    expect(setPacingSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(engine.campaign())).toBe(campaignBefore);

    // Explicit click on chapter pacing card -> calls engine.setPacing('chapter') and updates live preview immediately!
    pacingBox.querySelector('[data-pacing="chapter"]')!.click();
    await flush();
    expect(setPacingSpy).toHaveBeenCalledTimes(1);
    expect(setPacingSpy).toHaveBeenCalledWith('chapter');
    expect(engine.pacing()).toBe('chapter');
    expect(pacingBox.querySelector('[data-pacing="chapter"]')!.classList.contains('is-on')).toBe(true);
    expect(pacingBox.querySelector('[data-pacing="episodic"]')!.classList.contains('is-on')).toBe(false);
    expect(dialog.querySelector('pre')!.textContent).toContain('DIRECTOR PACING (chapter');

    // Explicit click on slow pacing card -> updates preview to slow!
    pacingBox.querySelector('[data-pacing="slow"]')!.click();
    await flush();
    expect(engine.pacing()).toBe('slow');
    expect(pacingBox.querySelector('[data-pacing="slow"]')!.classList.contains('is-on')).toBe(true);
    expect(dialog.querySelector('pre')!.textContent).toContain('DIRECTOR PACING (slow');
    expect(nativeDialogs).toEqual([]);
  });
});
