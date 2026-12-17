import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deepseekCost } from '../../src/hosts/sillytavern/inference-cost';
import { estimateRunCost } from '../../src/hosts/sillytavern/atlas-ui';
import { lineEditor } from '../../src/hosts/sillytavern/atlas-line-editor';
import { dashboard } from '../../src/hosts/sillytavern/atlas-dashboard';
import { background } from '../../src/hosts/sillytavern/atlas-background';
import { reconcileEvents } from '../../src/hosts/sillytavern/atlas-reconcile';
import { lineBook } from '../../src/hosts/sillytavern/atlas-sequence';
import { previewLine } from '../../src/hosts/sillytavern/atlas-alignment';
import { classifyEntries } from '../../src/hosts/sillytavern/atlas-order';
import { item, type Cache } from '../../src/hosts/sillytavern/atlas-pipeline';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';
import type { OriginalEvent } from '../../src/core/runtime/types';

vi.mock('../../src/hosts/sillytavern/world-files', () => ({
  account: () => 'owner-1',
  localRecord: vi.fn(async () => undefined),
  timeIndex: vi.fn(async () => undefined),
}));
vi.mock('../../src/hosts/sillytavern/st', () => ({
  ctx: () => ({ getRequestHeaders: () => ({ 'x-test': '1' }), characters: [], characterId: 0 }),
  gen: vi.fn(),
  costOf: vi.fn(),
  deepseekCost: vi.fn(),
}));

class StubOption {
  textContent: string;
  value: string;
  disabled = false;
  selected = false;
  constructor(text = '', value = '') {
    this.textContent = text;
    this.value = value;
  }
}

const unesc = (s: string) =>
  s.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');

class StubEl {
  id = '';
  className = '';
  textContent = '';
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  inert = false;
  open = true;
  isConnected = true;
  max = 1;
  scrollTop = 0;
  label = '';
  type = '';
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  parentElement: StubEl | null = null;
  children: StubEl[] = [];
  options: StubOption[] = [];
  validity = '';
  oninput: ((ev: { target: StubEl }) => void) | null = null;
  onchange: (() => void) | null = null;
  onclick: ((ev: { target: StubEl }) => void) | null = null;
  htmlSets = 0;
  private _html = '';
  private bySel = new Map<string, StubEl>();
  private allSel = new Map<string, StubEl[]>();
  classList = { add: (..._: string[]) => {}, remove: (..._: string[]) => {}, toggle: (..._: any[]) => {} };

  constructor(public tagName: string) {}
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  setCustomValidity(msg: string) { this.validity = msg; }
  scrollIntoView() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  remove() { this.isConnected = false; }
  append(...nodes: any[]) { for (const n of nodes) { if (n instanceof StubEl) n.parentElement = this; this.children.push(n); } }
  appendChild(node: any) { this.append(node); return node; }
  prepend(node: any) {
    if (node instanceof StubEl) node.parentElement = this;
    if (node instanceof StubOption) this.options.unshift(node);
    this.children.unshift(node);
  }
  replaceChildren() { this.children = []; this.options = []; this._html = ''; this.bySel.clear(); this.allSel.clear(); }

  set innerHTML(html: string) {
    this._html = html;
    this.htmlSets++;
    this.bySel.clear();
    this.allSel.clear();
    if (html.includes('al-selector')) {
      for (const [sel, tag] of [['input', 'input'], ['select', 'select'], ['small', 'small'], ['.al-list', 'div'], ['.al-edit', 'div'], ['.al-selector', 'div']] as const) {
        this.bySel.set(sel, new StubEl(tag));
      }
    } else if (html.includes('推进方式')) {
      const l1 = new StubEl('label'), l2 = new StubEl('label'), s1 = new StubEl('select'), s2 = new StubEl('select');
      const sf = new StubEl('input');
      s1.parentElement = l1;
      s2.parentElement = l2;
      sf.parentElement = l2;
      this.allSel.set('select', [s1, s2]);
      this.bySel.set('.al-start-find', sf);
    } else if (this.tagName === 'select') {
      this.options = [...html.matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map(m => {
        const val = m[1].match(/value="([^"]*)"/)?.[1] ?? '';
        const opt = new StubOption(unesc(m[2]), unesc(val));
        opt.selected = /\bselected\b/.test(m[1]);
        opt.disabled = /\bdisabled\b/.test(m[1]);
        return opt;
      });
    } else if (html.includes('al-return')) {
      for (const cls of ['.al-return', '.al-reset', '.al-badge', '.al-kind', '.al-cause', '.al-moved']) {
        this.bySel.set(cls, new StubEl(cls.includes('return') || cls.includes('reset') ? 'button' : 'div'));
      }
      if (html.includes('al-cause-find')) this.bySel.set('.al-cause-find', new StubEl('input'));
      for (const m of html.matchAll(/<(input|textarea|select)([^>]*)>/g)) {
        const attrs = m[2], f = attrs.match(/data-f="([^"]+)"/)?.[1];
        if (!f) continue;
        const el = new StubEl(m[1]);
        el.dataset.f = f;
        const val = attrs.match(/value="([^"]*)"/)?.[1];
        if (val !== undefined) el.value = unesc(val);
        el.checked = /\bchecked\b/.test(attrs);
        if (m[1] === 'textarea') {
          const body = html.match(new RegExp(`<textarea[^>]*data-f="${f}"[^>]*>([\\s\\S]*?)</textarea>`))?.[1] ?? '';
          el.value = unesc(body);
        }
        if (m[1] === 'select') {
          const body = html.match(new RegExp(`<select[^>]*data-f="${f}"[^>]*>([\\s\\S]*?)</select>`))?.[1] ?? '';
          el.innerHTML = body;
          const selOpt = el.options.find(o => o.selected);
          if (selOpt) el.value = selOpt.value;
        }
        this.bySel.set('[data-f=' + f + ']', el);
      }
    }
  }
  get innerHTML() { return this._html; }
  register(sel: string, el: StubEl) { this.bySel.set(sel, el); return el; }
  querySelector(sel: string): any {
    if (sel === ':invalid') {
      for (const [k, el] of this.bySel) if (k.startsWith('[data-f=') && el.validity) return el;
      return null;
    }
    if (this.bySel.has(sel)) return this.bySel.get(sel);
    if (sel.startsWith('option[value=')) {
      const v = sel.slice(13, -1);
      return this.children.find(c => c instanceof StubOption && c.value === v) || new StubOption('', v);
    }
    return null;
  }
  querySelectorAll(sel: string): any[] { return this.allSel.get(sel) || []; }
}

const origDoc = globalThis.document;
const origWin = (globalThis as any).window;
const origOpt = (globalThis as any).Option;
const origFetch = globalThis.fetch;
const origRaf = (globalThis as any).requestAnimationFrame;
const origCancelRaf = (globalThis as any).cancelAnimationFrame;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  (globalThis as any).document = origDoc;
  (globalThis as any).window = origWin;
  (globalThis as any).Option = origOpt;
  globalThis.fetch = origFetch;
  (globalThis as any).requestAnimationFrame = origRaf;
  (globalThis as any).cancelAnimationFrame = origCancelRaf;
});

function installDom() {
  const body = new StubEl('body');
  (globalThis as any).document = { createElement: (tag: string) => new StubEl(tag), body };
  (globalThis as any).Option = StubOption;
  return body;
}

describe('M3: esc() single-quote escaping', () => {
  it('escapes single quotes in both atlas-ui.ts and atlas-line-editor.ts', () => {
    const root = resolve(process.cwd(), 'src/hosts/sillytavern');
    expect(readFileSync(resolve(root, 'atlas-ui.ts'), 'utf8')).toMatch(/const esc=.*replaceAll\("'",'&#39;'\)/);
    expect(readFileSync(resolve(root, 'atlas-line-editor.ts'), 'utf8')).toMatch(/const esc=.*replaceAll\("'",'&#39;'\)/);

    installDom();
    const u: Unit = { hash: 'u0', body: "Captain's log", keys: [], lane: '历史任务', refs: [{ book: '港口', title: '第一章', uid: '0', part: 1 }] };
    const cache: Cache = { u0: { items: [item({ kind: 'quest', condition: '原作进程·本章起点', name: "O'Brien's key", text: "Captain's log", quote: "Captain's log", result: '拿到钥匙', keys: ['港口'], people: ['船长'] })], model: 'm', skip: '', approved: false, reviewed: true, issues: [] } };
    const book = lineBook([u], cache, { y: 2026, m: 1, d: 1 }, () => false);
    const { entries } = previewLine(book, cache, {});
    classifyEntries(book, entries);
    const host = new StubEl('div'), yes = new StubEl('button');
    lineEditor(host as any, yes as any, book, entries, true);
    const container = host.children[0];
    expect(container.querySelector('.al-edit').innerHTML).toContain('O&#39;Brien&#39;s key');
    expect(container.querySelector('.al-list').innerHTML).toContain('O&#39;Brien&#39;s key');
  });
});

describe('M3: estimateRunCost', () => {
  it('computes token and USD ranges reusing inference-cost DeepSeek pricing (pro > flash, off-peak <= peak)', () => {
    const flash = estimateRunCost('deepseek-flash', 22000, 10);
    const pro = estimateRunCost('deepseek-pro', 22000, 10);
    expect(flash.inputTokens[0]).toBe(Math.round(22000 / 2.2) + 10 * 200);
    expect(flash.inputTokens[1]).toBe(Math.round(22000 * 1.5) + 10 * 500);
    expect(flash.outputTokens[0]).toBeLessThan(flash.outputTokens[1]);
    expect(flash.usd).not.toBeNull();
    expect(pro.usd).not.toBeNull();
    expect(flash.usd![0]).toBeCloseTo(
      deepseekCost('deepseek-flash', { prompt_tokens: flash.inputTokens[0], prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: flash.inputTokens[0], completion_tokens: flash.outputTokens[0] }, new Date('2026-01-04T00:00:00Z'))!,
      10,
    );
    expect(flash.usd![1]).toBeCloseTo(
      deepseekCost('deepseek-flash', { prompt_tokens: flash.inputTokens[1], prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: flash.inputTokens[1], completion_tokens: flash.outputTokens[1] }, new Date('2026-01-05T02:00:00Z'))!,
      10,
    );
    expect(pro.usd![0]).toBeGreaterThan(flash.usd![0]);
    expect(pro.usd![1]).toBeGreaterThan(flash.usd![1]);
    expect(flash.note).toContain('粗略估算，不含思考过程、重试或第三方中转差价；DeepSeek 峰/谷段价格不同');
    expect(flash.note).toContain('$');

    const zero = estimateRunCost('deepseek-flash', 0, 0);
    expect(zero.inputTokens).toEqual([0, 0]);
    expect(zero.outputTokens).toEqual([0, 0]);
    expect(zero.usd).toEqual([0, 0]);
  });

  it('returns null USD for models without built-in pricing while preserving token range', () => {
    const other = estimateRunCost('custom-model-v1', 5000, 2);
    expect(other.usd).toBeNull();
    expect(other.inputTokens[0]).toBeGreaterThan(0);
    expect(other.note).toContain('无内置单价表');
    expect(other.note).toContain('DeepSeek 峰/谷段价格不同');
  });
});

describe('M3: atlas-line-editor 40-item dropdown filtering, updated notice & 180ms debounce', () => {
  function buildMany(count: number) {
    const units: Unit[] = [], cache: Cache = {};
    for (let i = 0; i < count; i++) {
      const hash = 'u' + i;
      const title = `航程幕次${String(i).padStart(3, '0')}`;
      units.push({ hash, body: title, keys: [], lane: '历史任务', refs: [{ book: '航线', title: `第${i + 1}章`, uid: hash, part: 1 }] });
      cache[hash] = {
        items: [item({ kind: 'quest', condition: '原作进程·本章起点', name: title, text: title, quote: title, result: '完成', keys: ['航线'], people: ['船长'] })],
        model: 'm', skip: '', approved: false, reviewed: true, issues: [],
      };
    }
    const book = lineBook(units, cache, { y: 2026, m: 1, d: 1 }, () => false);
    const { entries } = previewLine(book, cache, {});
    classifyEntries(book, entries);
    entries.forEach((e, i) => { e.row.tick = (i + 1) * 1440; });
    return { book, entries };
  }

  it('caps start/cause selects at 40 matches while keeping current selection & empty option, shows new warning, and debounces render', () => {
    vi.useFakeTimers();
    installDom();
    const { book, entries } = buildMany(65);
    const ids = entries.map(e => e.row.id);
    // Pick current start at index 55 (outside first 40) and give it a cause at index 5 (outside last-40 descending prior)
    entries[55].row.causeId = ids[5];
    const root = new StubEl('div'), yes = new StubEl('button');
    lineEditor(root as any, yes as any, book, entries, true, undefined, {
      enabled: true,
      retained: [],
      preferred: ids,
      previous: { version: 1, ids: ids.slice(0, 60), startId: ids[55] },
    });
    const container = root.children[0];
    const mode = container.querySelector('.al-selector').children[0] as StubEl;
    const startSel = mode.querySelectorAll('select')[1] as StubEl;
    const startFind = mode.querySelector('.al-start-find') as StubEl;

    // Start dropdown: 40 matches + 1 preserved current selection (index 55)
    expect(startSel.options).toHaveLength(41);
    expect(startSel.options[0].value).toBe(ids[55]);
    expect(startSel.value).toBe(ids[55]);

    // Filter start dropdown to a unique item (index 62) -> keeps current (55) + match (62)
    startFind.value = '062';
    startFind.oninput!({ target: startFind });
    expect(startSel.options.map(o => o.value)).toEqual([ids[55], ids[62]]);

    // Cause dropdown: 1 empty + 1 preserved current cause (index 5) + 40 newest prior matches
    const ed = container.querySelector('.al-edit') as StubEl;
    const causeSel = ed.querySelector('[data-f=cause]') as StubEl;
    const causeFind = ed.querySelector('.al-cause-find') as StubEl;
    expect(causeSel.options[0].value).toBe('');
    expect(causeSel.options[1].value).toBe(ids[5]);
    expect(causeSel.options).toHaveLength(42);

    // Filter cause dropdown to '002' -> empty + current (5) + match (2)
    causeFind.value = '002';
    causeFind.oninput!({ target: causeFind });
    expect(causeSel.options.map(o => o.value)).toEqual(['', ids[5], ids[2]]);

    // Updated warning copy (no old "旧核对结果可能失效")
    const statusText = container.querySelector('small').textContent;
    expect(statusText).toContain('改动未来未演出的幕次不会作废已完成的 AI 核对');
    expect(statusText).toContain('仅改动起点前、已演出或已被引用的幕次会影响对应核对');
    expect(statusText).not.toContain('旧核对结果可能失效');

    // Debounce search.oninput & title edit by 180ms
    const listEl = container.querySelector('.al-list') as StubEl;
    const searchEl = container.querySelector('input') as StubEl;
    const beforeSets = listEl.htmlSets;
    searchEl.value = '062';
    searchEl.oninput!({ target: searchEl });
    expect(listEl.htmlSets).toBe(beforeSets);
    vi.advanceTimersByTime(179);
    expect(listEl.htmlSets).toBe(beforeSets);
    vi.advanceTimersByTime(1);
    expect(listEl.htmlSets).toBe(beforeSets + 1);
    expect(listEl.innerHTML).toContain('航程幕次062');

    const titleEl = ed.querySelector('[data-f=title]') as StubEl;
    const beforeTitleSets = listEl.htmlSets;
    titleEl.value = '改名幕次055';
    ed.oninput!({ target: titleEl });
    expect(entries[55].row.title).toBe('改名幕次055');
    expect(listEl.htmlSets).toBe(beforeTitleSets);
    vi.advanceTimersByTime(180);
    expect(listEl.htmlSets).toBe(beforeTitleSets + 1);
  });
});

describe('M3: atlas-background idle 60s polling & pending ticket warning', () => {
  function makeJobDialog() {
    const dialog = new StubEl('dialog');
    const root = new StubEl('div');
    const mode = new StubEl('input');
    mode.checked = true;
    const bar = new StubEl('progress');
    const info = new StubEl('div');
    const warning = new StubEl('small');
    const label = new StubEl('b');
    const summary = new StubEl('div');
    const message = new StubEl('small');
    const log = new StubEl('small');
    const modeText = new StubEl('small');
    root.register('#at-background', mode);
    root.register('progress', bar);
    root.register('#at-job-info', info);
    root.register('#at-job-warning', warning);
    root.register('#at-job-label', label);
    root.register('#at-job-summary', summary);
    root.register('#at-job-message', message);
    root.register('#at-job-log', log);
    root.register('#at-mode', modeText);
    for (const op of ['pause', 'resume', 'cancel', 'status']) {
      root.register(`button[data-job="${op}"]`, new StubEl('button'));
    }
    dialog.register('#at-job', root);
    return dialog;
  }

  it('polls every 60s when idle and 3s when active, and formats pending ticket resume warning clearly', async () => {
    const delays: number[] = [];
    (globalThis as any).window = {
      setTimeout: (_fn: any, ms: number) => {
        delays.push(ms);
        return delays.length;
      },
    };
    let payload: any = { version: 1, rev: '1', job: null };
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => payload })) as any;
    const ask = vi.fn();
    const bg = background(makeJobDialog() as any, 'owner-1', 'space-1', () => true, ask);

    // Idle (no job) -> 60s
    await bg.command('status');
    expect(delays.at(-1)).toBe(60000);

    // Active (running) -> 3s
    const baseJob = {
      id: 'j1', epoch: 1, title: '世界书', phase: 'running', kind: 'read',
      done: 1, total: 5, failed: 0, extracted: 1, checks: 0, reviewed: 0,
      calls: 1, limit: 10, spent: 0, unknown: 0, models: ['deepseek-flash'],
      input: 0, output: 0, message: '', errors: [], updated: Date.now(), active: {},
    };
    payload = { version: 1, rev: '2', job: baseJob };
    await bg.command('status');
    expect(delays.at(-1)).toBe(3000);

    // Paused with pending tickets -> 60s + friendly resume warning without 'undefined'
    const ts = Date.UTC(2026, 5, 1, 12, 0, 0);
    payload = {
      version: 1,
      rev: '3',
      job: { ...baseJob, phase: 'paused' },
      pending: ['extract:abcdef1234567890', 'custom:999988887777', { kind: 'review', id: 'zzz000111222', at: ts }],
    };
    await bg.command('status');
    expect(delays.at(-1)).toBe(60000);

    bg.command('resume');
    expect(ask).toHaveBeenCalledOnce();
    const [title, desc, btnLabel] = ask.mock.calls[0];
    expect(title).toBe('继续后台任务');
    expect(desc).toContain('尚未收到完整回执');
    expect(desc).toContain('重新发送');
    expect(desc).toContain('可能产生费用');
    expect(desc).toContain('提取 · 编号末位 1234567890');
    expect(desc).toContain('custom · 编号末位 9988887777');
    expect(desc).toContain('终审 · 编号末位 z000111222');
    expect(desc).not.toContain('undefined');
    expect(btnLabel).toContain('允许重新发送');
    bg.stop();
  });
});

describe('M3: atlas-dashboard rAF coalescing & fallback', () => {
  function makeDashDialog() {
    const d = new StubEl('dialog');
    for (const sel of ['#at-dashboard', '#at-meter', '#at-track', '#at-active', '#at-stages', '#at-caption', '#at-total', '#at-workers-live', '#at-why', '#at-actions', '#at-receipt', '#at-last', '#at-log', 'header']) {
      d.register(sel, new StubEl('div'));
    }
    for (const op of ['report', 'copyLog', 'fold', 'pause', 'stop', 'close']) {
      d.register(`[data-do=${op}]`, new StubEl('button'));
    }
    return d;
  }
  const cfg: any = {
    summary: 'test',
    policy: { rpm: 0, usd: 0, calls: 10, split: false, timeout: 60, retries: 0 },
    counts: { extract: 2, review: 2, scout: 1 },
  };

  it('coalesces multiple record() calls into one requestAnimationFrame', () => {
    installDom();
    const frames: FrameRequestCallback[] = [];
    (globalThis as any).requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    (globalThis as any).cancelAnimationFrame = vi.fn();
    const d = makeDashDialog();
    const dash = dashboard(d as any, () => true);
    dash.start(cfg, new AbortController().signal, [2, 2], false, 0);
    const totalEl = d.querySelector('#at-total') as StubEl;
    const beforeTotal = totalEl.textContent;
    dash.record(1, 'extract', 2, 0, '提取1');
    dash.record(2, 'extract', 2, 0, '提取2');
    expect((globalThis as any).requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(totalEl.textContent).toBe(beforeTotal);
    frames[0](16);
    expect(totalEl.textContent).toContain('已提取 4 段');
    dash.finish('完成');
  });

  it('updates synchronously when requestAnimationFrame is unavailable', () => {
    installDom();
    (globalThis as any).requestAnimationFrame = undefined;
    const d = makeDashDialog();
    const dash = dashboard(d as any, () => true);
    dash.start(cfg, new AbortController().signal, [2], false, 0);
    dash.record(1, 'extract', 2, 0, '提取1');
    expect(d.querySelector('#at-total').textContent).toContain('已提取 2 段');
    dash.finish('完成');
  });
});

describe('M3: atlas-reconcile profile matching via story.reason and <Character_> head', () => {
  it('links emoji-titled profile rows via story.reason and <Character_> tag without pulling them into main', () => {
    const main: OriginalEvent = {
      id: 'm1',
      title: '北岸灯塔风暴夜',
      summary: '林岚与周澈在北岸灯塔风暴夜封锁闸门并点燃备用信标，成功护住旧港航道。',
      source: '主线 · #1 · 第 1 段',
      timeNote: '日期 · 推定',
      tick: 1000,
      story: { kind: 'main', reason: '主线剧情章节' },
    };
    const byReason: OriginalEvent = {
      id: 'p_reason',
      title: '🌟',
      summary: '林岚早年驻守灯塔，在北岸灯塔风暴夜封锁闸门并点燃备用信标护住旧港航道。',
      source: '设定 · #2 · 第 1 段',
      timeNote: '日期 · 推定',
      tick: 500,
      story: { kind: 'past', reason: '人物档案中的旧事记录' },
    };
    const byTag: OriginalEvent = {
      id: 'p_tag',
      title: '⚓',
      summary: '<Character_周澈>\n周澈曾在北岸灯塔风暴夜封锁闸门并点燃备用信标，护住旧港航道。',
      source: '设定 · #3 · 第 1 段',
      timeNote: '日期 · 推定',
      tick: 500,
      story: { kind: 'unknown', reason: '待确认条目' },
    };
    const nonProfile: OriginalEvent = {
      id: 'n1',
      title: '常规日志',
      summary: '值班员在港务厅整理了昨日的人物档案目录，并记录天气晴朗。',
      source: '设定 · #4 · 第 1 段',
      timeNote: '日期 · 推定',
      tick: 600,
      story: { kind: 'past', reason: '一般回忆' },
    };

    const res = reconcileEvents([main, byReason, byTag, nonProfile], {
      headings: new Map([['p_reason', '🌟'], ['p_tag', '⚓']]),
    });
    const mainEv = res.find(e => e.id === 'm1')!;
    expect(mainEv.linkedProfileIds).toContain('p_reason');
    expect(mainEv.linkedProfileIds).toContain('p_tag');
    expect(mainEv.linkedProfileIds).not.toContain('n1');
    expect(mainEv.sources.map(s => s.id)).toEqual(['m1']);
  });
});
