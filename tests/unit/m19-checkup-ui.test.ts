import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWorldbookBaseline,
  diffWorldbookBaseline,
  sha256,
  type WorldbookBaseline,
  type WorldbookDiff,
  type WorldbookRawEntryInput,
} from '../../src/core';
import { collectCheckupItems, type CheckupInput } from '../../src/hosts/sillytavern/checkup-ui';
import { ROOT } from './helpers';

const CHECKUP_PATH = join(ROOT, 'src', 'hosts', 'sillytavern', 'checkup-ui.ts');

function baseInput(overrides: Partial<CheckupInput> = {}): CheckupInput {
  return {
    promptMode: 'guided',
    hasStructuredTags: false,
    extraWrapperTags: [],
    playerBound: true,
    playerCandidate: null,
    hasStatusFields: false,
    bridgeConfigured: false,
    dbAtlas: null,
    campaignPackHash: 'h1',
    campaignPackEntities: 5,
    loreRows: [],
    ...overrides,
  };
}

function makeRawEntries(count: number, book = '主世界书', enabled = true, prefix = '条目'): WorldbookRawEntryInput[] {
  return Array.from({ length: count }, (_, i) => ({
    book,
    uid: String(i + 1),
    title: `${prefix}${i + 1}`,
    keys: [`key_${i + 1}`],
    content: `${prefix}内容 ${i + 1}`,
    enabled,
  }));
}

// ---------------------------------------------------------------------------
// Minimal DOM harness for runtime openCheckup verification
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
  value = '';
  href = '';
  download = '';
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  isConnected = true;
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classList = new MiniClassList();
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  listeners = new Map<string, Array<(ev: any) => void>>();
  oncancel: ((ev: any) => void) | null = null;
  onClickHook?: (el: MiniEl) => void;
  private _text = '';
  private _rawHtml = '';

  constructor(tag: string, onClickHook?: (el: MiniEl) => void) {
    this.tagName = tag.toUpperCase();
    this.onClickHook = onClickHook;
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
    parseHtmlInto(this, this._rawHtml, this.onClickHook);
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
  }
  addEventListener(ev: string, fn: (e: any) => void) {
    const arr = this.listeners.get(ev) ?? [];
    arr.push(fn);
    this.listeners.set(ev, arr);
  }
  dispatchEvent(evName: string, target: MiniEl = this) {
    const ev = {
      type: evName,
      target,
      preventDefault() {},
      stopPropagation() {},
    };
    let cur: MiniEl | null = target;
    while (cur) {
      for (const fn of [...(cur.listeners.get(evName) ?? [])]) fn(ev);
      cur = cur.parentElement;
    }
  }
  click() {
    if (this.disabled) return;
    this.onClickHook?.(this);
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

function parseHtmlInto(root: MiniEl, html: string, onClickHook?: (el: MiniEl) => void) {
  const stack: MiniEl[] = [root];
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(tokenRe)) {
    const parent = stack[stack.length - 1];
    if (m[5] !== undefined) {
      const txt = unescHtml(m[5]);
      if (txt && parent.children.length === 0) {
        parent.textContent = (parent.textContent || '') + txt;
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
    const el = new MiniEl(tag, onClickHook);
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

function installMiniDom(onAnchorDownload?: (filename: string) => void) {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const onClickHook = (el: MiniEl) => {
    if (el.tagName === 'A' && el.download) onAnchorDownload?.(el.download);
  };
  const doc = {
    head,
    body,
    createElement: (tag: string) => new MiniEl(tag, onClickHook),
    getElementById: (id: string) => head.querySelector(`#${id}`) ?? body.querySelector(`#${id}`),
    querySelector: (sel: string) => body.querySelector(sel) ?? head.querySelector(sel),
    querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('HTMLElement', MiniEl);
  vi.stubGlobal('HTMLInputElement', MiniEl);
  vi.stubGlobal('HTMLSelectElement', MiniEl);
  vi.stubGlobal('HTMLButtonElement', MiniEl);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:m19-backup');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { doc, head, body };
}

async function waitUntil(pred: () => boolean, timeoutMs = 1500, label = 'condition'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  if (!pred()) throw new Error(`waitUntil timed out after ${timeoutMs}ms waiting for: ${label}`);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. Pure collectCheckupItems unit tests (6-card legacy parity vs 7-card M19)
// ===========================================================================

describe('M19 checkup-ui collectCheckupItems', () => {
  it('returns exact length 6 when worldbookDiff is omitted, null, or hasBaseline === false', () => {
    const omitted = collectCheckupItems(baseInput());
    expect(omitted).toHaveLength(6);
    expect(omitted.map((i) => i.id)).toEqual([
      'prompt_mode',
      'extra_tags',
      'player_identity',
      'card_bridge',
      'sql_atlas_sync',
      'lore_mute',
    ]);

    const withNull = collectCheckupItems(baseInput({ worldbookDiff: null }));
    expect(withNull).toHaveLength(6);

    const noBaselineDiff = diffWorldbookBaseline(undefined, makeRawEntries(4));
    expect(noBaselineDiff.hasBaseline).toBe(false);
    const withNoBaseline = collectCheckupItems(baseInput({ worldbookDiff: noBaselineDiff }));
    expect(withNoBaseline).toHaveLength(6);
    expect(withNoBaseline.some((i) => i.id === 'worldbook_drift')).toBe(false);
  });

  it('prepends worldbook_drift at index 0 (length 7) in clean/ok state when baseline matches', () => {
    const entries = makeRawEntries(6);
    const baseline = buildWorldbookBaseline({
      books: ['主世界书'],
      includeDisabled: false,
      extractInitVar: false,
      entries,
    });
    const diff = diffWorldbookBaseline(baseline, entries, { currentBooks: ['主世界书'] });
    expect(diff.hasBaseline).toBe(true);
    expect(diff.changeCount).toBe(0);

    const items = collectCheckupItems(baseInput({ worldbookDiff: diff }));
    expect(items).toHaveLength(7);
    expect(items[0]).toEqual({
      id: 'worldbook_drift',
      severity: 'ok',
      title: '世界书基线一致（无新增/改版/停用漂移）',
      detail: '当前启用世界书与本局基线完全一致。',
      actionLabel: '',
      autoFixable: false,
      defaultSelected: false,
    });
    expect(items.every((i) => i.severity === 'ok')).toBe(true);
  });

  it('prepends worldbook_drift with exact +/~/− counts on normal drift (non-swap)', () => {
    const baseEntries = makeRawEntries(8);
    const baseline = buildWorldbookBaseline({
      books: ['主世界书'],
      includeDisabled: false,
      extractInitVar: false,
      entries: baseEntries,
    });
    const currentEntries: WorldbookRawEntryInput[] = [
      ...baseEntries.slice(0, 6),
      // uid 7 modified
      { ...baseEntries[6], content: '改版后的正文内容' },
      // uid 8 disabled
      { ...baseEntries[7], enabled: false },
      // uid 9 newly added
      { book: '主世界书', uid: '9', title: '新设定', keys: ['新'], content: '新增设定正文', enabled: true },
    ];
    const diff = diffWorldbookBaseline(baseline, currentEntries, { currentBooks: ['主世界书'] });
    expect(diff.suspectedWorldSwap).toBe(false);
    expect(diff.addedOrEnabled).toHaveLength(1);
    expect(diff.modified).toHaveLength(1);
    expect(diff.disabledOrRemoved).toHaveLength(1);

    const items = collectCheckupItems(baseInput({ worldbookDiff: diff }));
    expect(items).toHaveLength(7);
    expect(items[0].id).toBe('worldbook_drift');
    expect(items[0].severity).toBe('warn');
    expect(items[0].title).toBe('世界书相对本局基线有变动（+1 / ~1 / -1）');
    expect(items[0].detail).toContain('0 费用');
    expect(items[0].detail).toContain('增量同步');
    expect(items[0].actionLabel).toBe('一键增量同步到本局');
    expect(items[0].autoFixable).toBe(false);
    expect(items[0].defaultSelected).toBe(false);
  });

  it('prepends worldbook_drift in suspectedWorldSwap state with swap ratio, summary, and missingBooks', () => {
    const baseEntries = makeRawEntries(10);
    const baseline = buildWorldbookBaseline({
      books: ['主世界书', '缺失扩展书'],
      includeDisabled: false,
      extractInitVar: false,
      entries: baseEntries,
    });
    // Turn off 6 of 10 baseline entries and turn on 5 foreign entries, omitting 缺失扩展书
    const currentEntries: WorldbookRawEntryInput[] = [
      ...baseEntries.slice(0, 4),
      ...baseEntries.slice(4).map((e) => ({ ...e, enabled: false })),
      ...Array.from({ length: 5 }, (_, i) => ({
        book: '主世界书',
        uid: String(101 + i),
        title: `外来世界${i + 1}`,
        keys: [],
        content: `外来正文${i + 1}`,
        enabled: true,
      })),
    ];
    const diff: WorldbookDiff = diffWorldbookBaseline(baseline, currentEntries, {
      currentBooks: ['主世界书'],
    });
    expect(diff.suspectedWorldSwap).toBe(true);
    expect(diff.disabledOrRemoved).toHaveLength(6);
    expect(diff.addedOrEnabled).toHaveLength(5);
    expect(diff.missingBooks).toEqual(['缺失扩展书']);

    const items = collectCheckupItems(baseInput({ worldbookDiff: diff }));
    expect(items).toHaveLength(7);
    expect(items[0].id).toBe('worldbook_drift');
    expect(items[0].severity).toBe('warn');
    expect(items[0].title).toBe(`疑似世界书已被其他存档切换（变动约 ${Math.round(diff.changeRatio * 100)}%）`);
    expect(items[0].detail).toContain('原基线停用/移除 6 条');
    expect(items[0].detail).toContain('新增/新开启 5 条');
    expect(items[0].detail).toContain('缺失扩展书');
    expect(items[0].actionLabel).toBe('处理世界书串台');
    expect(items[0].autoFixable).toBe(false);
    expect(items[0].defaultSelected).toBe(false);
  });
});

// ===========================================================================
// 2. Static Safety, Binding & Legacy Literal Contract Audit
// ===========================================================================

describe('M19 checkup-ui static contracts', () => {
  it('retains exact legacy all-pass literal, has 0 native dialogs, and binds every data-ck handler', () => {
    const src = readFileSync(CHECKUP_PATH, 'utf8');

    // Legacy literal contract (m7-ui-bindings.test.ts:517)
    expect(src).toContain('全部 6 项体检已通过');

    // Zero native browser dialogs
    expect(src).not.toMatch(/\bwindow\.confirm\s*\(/);
    expect(src).not.toMatch(/\bglobalThis\.confirm\s*\(/);
    expect(src).not.toMatch(/\bwindow\.alert\s*\(/);
    expect(src).not.toMatch(/\bwindow\.prompt\s*\(/);

    // Every data-ck="..." attribute has a matching act === '...' branch
    const attrRe = /data-ck\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
    const ckActs = [...new Set([...src.matchAll(attrRe)].map((m) => (m[1] ?? m[2] ?? '').trim()).filter(Boolean))].sort();
    expect(ckActs).toEqual(
      expect.arrayContaining([
        'apply',
        'captureBaseline',
        'close',
        'incrementalSync',
        'lore',
        'rescan',
        'swapContinue',
        'swapProfile',
        'swapRestore',
        'swapRestoreCancel',
        'swapRestoreConfirm',
      ]),
    );
    for (const act of ckActs) {
      const escaped = act.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(src, `checkup-ui.ts missing handler for data-ck="${act}"`).toMatch(
        new RegExp(`act\\s*===\\s*['"]${escaped}['"]`),
      );
    }

    // Core boundary: imports core only from '../../core'
    expect(src).not.toMatch(/from\s+['"]\.\.\/\.\.\/core\/[^'"]+['"]/);
  });
});

// ===========================================================================
// 3. Runtime DOM tests: Profile Pill, Capture Baseline, Drift Sync & Swap Guard
// ===========================================================================

describe('M19 checkup-ui runtime DOM behavior', () => {
  function setupMockEnv(opts?: {
    worldBaseline?: WorldbookBaseline;
    worldProfileId?: string;
    profiles?: { id: string; name: string; createdAt: number; updatedAt: number }[];
    bookEntries?: Record<string, any>;
    onSaveBook?: (name: string, data: any) => void;
    onAnchorDownload?: (filename: string) => void;
  }) {
    const { body } = installMiniDom(opts?.onAnchorDownload);
    const confirmSpy = vi.fn(() => {
      throw new Error('window.confirm must NEVER be called');
    });
    vi.stubGlobal('window', { confirm: confirmSpy });

    const avatar = 'm19-test-card.png';
    const baseKey = sha256('card/' + avatar);
    const worldData: { entries: Record<string, any> } = {
      entries: structuredClone(
        opts?.bookEntries ?? {
          0: { uid: 1, comment: '城邦设定', content: '北方城邦设定正文', key: ['城邦'], disable: false },
          1: { uid: 2, comment: '学院设定', content: '学院设定正文', key: ['学院'], disable: false },
        },
      ),
    };

    const camp: any = {
      storageVersion: 1,
      enabled: true,
      packHash: 'h1',
      worldSettings: { overrides: [] },
      ...(opts?.worldProfileId ? { worldProfileId: opts.worldProfileId } : {}),
      ...(opts?.worldBaseline ? { worldBaseline: opts.worldBaseline } : {}),
    };

    const worldProfilesMap =
      opts?.profiles && opts.profiles.length > 0
        ? {
            [baseKey]: {
              version: 1 as const,
              profiles: opts.profiles,
            },
          }
        : undefined;

    const settingsObj: any = {
      promptBook: {},
      affinityTags: '',
      ...(worldProfilesMap ? { worldProfiles: worldProfilesMap } : {}),
    };

    const mockCtx: any = {
      characters: [{ name: '测试卡', avatar, data: { extensions: { world: '主世界书' } } }],
      characterId: 0,
      chat: [{ mes: '普通剧情正文，无多余标签。', is_user: false, is_system: false }],
      chatMetadata: { canonEngine: camp },
      extensionSettings: { canonEngine: settingsObj },
      getCurrentChatId: () => 'chat-m19-1',
      loadWorldInfo: vi.fn(async (name: string) => {
        if (name === '主世界书') return structuredClone(worldData);
        return null;
      }),
      saveWorldInfo: vi.fn(async (name: string, data: any) => {
        if (name === '主世界书') {
          worldData.entries = structuredClone(data.entries);
        }
        opts?.onSaveBook?.(name, structuredClone(data));
      }),
    };
    vi.stubGlobal('SillyTavern', { getContext: () => mockCtx });

    const host: any = {
      chatId: () => 'chat-m19-1',
      isGroup: () => false,
      getCampaign: () => camp,
      cardBridge: () => undefined,
    };

    const setWorldBaseline = vi.fn(async (baseline: WorldbookBaseline | undefined) => {
      if (baseline) camp.worldBaseline = baseline;
      else delete camp.worldBaseline;
    });

    const engine: any = {
      playerIdentityView: () => ({ sourceId: 'p1', candidates: [] }),
      pack: () => ({ pack: { entities: [{ id: 'e1' }, { id: 'e2' }], sources: [] } }),
      setPlayerIdentity: vi.fn(async () => {}),
      setLocalLoreDisables: vi.fn(async () => ({ added: 0, removed: 0, total: 0 })),
      setWorldBaseline,
    };

    const deps: any = {
      settings: () => settingsObj,
      saveSettings: vi.fn(),
      openBridge: vi.fn(),
      openLoreManager: vi.fn(),
      onSyncPack: vi.fn(),
      onChanged: vi.fn(),
      openAtlasIncremental: vi.fn(),
      openProfiles: vi.fn(),
    };

    return { body, camp, worldData, mockCtx, host, engine, deps, setWorldBaseline, confirmSpy };
  }

  it('omits profile pill on single-world default, keeps 6 cards without baseline, and upgrades to 7 after captureBaseline', async () => {
    const { body, camp, host, engine, deps, setWorldBaseline } = setupMockEnv();
    const { openCheckup } = await import('../../src/hosts/sillytavern/checkup-ui');

    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;
    expect(dlg).toBeTruthy();

    // Zero-noise single-world header (no profile pill)
    expect(dlg.querySelector('.ce-ck-profile-pill')).toBeNull();

    // Legacy 6-card parity when no worldBaseline
    expect(dlg.querySelectorAll('.ce-ck-card')).toHaveLength(6);
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('全部 6 项体检已通过');

    // Subtle capture baseline helper button is present
    const capBtn = dlg.querySelector<MiniEl>('[data-ck="captureBaseline"]')!;
    expect(capBtn).toBeTruthy();
    capBtn.click();

    await waitUntil(
      () => dlg.querySelectorAll('.ce-ck-card').length === 7,
      1500,
      'captureBaseline saves baseline and rescans to 7 cards',
    );
    expect(setWorldBaseline).toHaveBeenCalledTimes(1);
    expect(camp.worldBaseline?.version).toBe(1);
    expect(camp.worldBaseline?.entries).toHaveLength(2);
    expect(dlg.querySelectorAll('.ce-ck-card')[0].getAttribute('data-check-id')).toBe('worldbook_drift');
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('全部 7 项体检已通过');

    dlg.querySelector<MiniEl>('[data-ck="close"]')!.click();
  });

  it('renders profile pill on multi-world card and wires incrementalSync on normal drift', async () => {
    const baselineEntries: WorldbookRawEntryInput[] = [
      { book: '主世界书', uid: '1', title: '城邦设定', keys: ['城邦'], content: '旧版本正文', enabled: true },
      { book: '主世界书', uid: '2', title: '学院设定', keys: ['学院'], content: '学院设定正文', enabled: true },
    ];
    const baseline = buildWorldbookBaseline({
      profileId: 'wp_scifi000001',
      books: ['主世界书'],
      includeDisabled: false,
      extractInitVar: false,
      entries: baselineEntries,
    });
    const { body, host, engine, deps } = setupMockEnv({
      worldBaseline: baseline,
      worldProfileId: 'wp_scifi000001',
      profiles: [{ id: 'wp_scifi000001', name: '星际远征线', createdAt: 100, updatedAt: 100 }],
      bookEntries: {
        0: { uid: 1, comment: '城邦设定', content: '新改版正文', key: ['城邦'], disable: false },
        1: { uid: 2, comment: '学院设定', content: '学院设定正文', key: ['学院'], disable: false },
      },
    });

    const { openCheckup } = await import('../../src/hosts/sillytavern/checkup-ui');
    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;

    // Profile pill shown in header
    const pill = dlg.querySelector('.ce-ck-profile-pill')!;
    expect(pill).toBeTruthy();
    expect(pill.textContent).toBe('档案：星际远征线');

    // Top drift card spans full width without swap class
    const topCard = dlg.querySelectorAll('.ce-ck-card')[0];
    expect(topCard.getAttribute('data-check-id')).toBe('worldbook_drift');
    expect(topCard.classList.contains('ce-ck-full')).toBe(true);
    expect(topCard.classList.contains('ce-ck-swap')).toBe(false);

    // Click incrementalSync -> closes dialog & calls openAtlasIncremental({ autoIncremental: true })
    const syncBtn = dlg.querySelector<MiniEl>('[data-ck="incrementalSync"]')!;
    expect(syncBtn).toBeTruthy();
    syncBtn.click();
    expect(body.querySelector('#ce-checkup')).toBeNull();
    expect(deps.openAtlasIncremental).toHaveBeenCalledWith({ autoIncremental: true });
  });

  it('handles suspectedWorldSwap with inline alertdialog restore (backup strictly BEFORE write, zero resurrection) and profile/continue actions', async () => {
    const events: string[] = [];
    const baseEntries: WorldbookRawEntryInput[] = [
      ...makeRawEntries(8, '主世界书', true, '本局条目'),
      // uid 9 was disabled in baseline -> MUST remain disabled (anti-resurrection)
      { book: '主世界书', uid: '9', title: '原本停用条目', keys: [], content: '原本停用', enabled: false },
      // uid 10 was disabled in baseline, now turned ON by another save -> MUST be turned back OFF
      { book: '主世界书', uid: '10', title: '外来分支条目', keys: [], content: '外来分支', enabled: false },
    ];
    const baseline = buildWorldbookBaseline({
      books: ['主世界书', '缺失扩展书'],
      includeDisabled: false,
      extractInitVar: false,
      entries: baseEntries,
    });

    // Current book state: 6 baseline-enabled turned OFF, uid 9 still OFF, uid 10 turned ON, uid 99 unrecorded new entry ON
    const currentBookEntries: Record<string, any> = {};
    for (let i = 1; i <= 8; i++) {
      currentBookEntries[String(i - 1)] = {
        uid: i,
        comment: `本局条目${i}`,
        content: `本局条目内容 ${i}`,
        key: [`key_${i}`],
        disable: i <= 6, // 6 turned off
      };
    }
    currentBookEntries['8'] = { uid: 9, comment: '原本停用条目', content: '原本停用', key: [], disable: true };
    currentBookEntries['9'] = { uid: 10, comment: '外来分支条目', content: '外来分支', key: [], disable: false };
    currentBookEntries['10'] = { uid: 99, comment: '未记录新条目', content: '未记录内容', key: [], disable: false };

    let savedData: any = null;
    const { body, host, engine, deps, confirmSpy } = setupMockEnv({
      worldBaseline: baseline,
      bookEntries: currentBookEntries,
      onAnchorDownload: (filename) => {
        events.push(`backup:${filename}`);
      },
      onSaveBook: (name, data) => {
        events.push(`save:${name}`);
        savedData = data;
      },
    });

    const { openCheckup } = await import('../../src/hosts/sillytavern/checkup-ui');
    await openCheckup(host, engine, deps);
    const dlg = body.querySelector('#ce-checkup')!;

    const topCard = dlg.querySelectorAll('.ce-ck-card')[0];
    expect(topCard.classList.contains('ce-ck-swap')).toBe(true);
    expect(dlg.querySelector('[data-ck="swapRestore"]')).toBeTruthy();
    expect(dlg.querySelector('[data-ck="swapProfile"]')).toBeTruthy();
    expect(dlg.querySelector('[data-ck="swapContinue"]')).toBeTruthy();

    // Step 1: Click swapRestore -> opens inline role="alertdialog" with exact counts
    dlg.querySelector<MiniEl>('[data-ck="swapRestore"]')!.click();
    expect(confirmSpy).not.toHaveBeenCalled();
    const confirmBox = dlg.querySelector('#ce-ck-confirm')!;
    expect(confirmBox).toBeTruthy();
    expect(confirmBox.getAttribute('role')).toBe('alertdialog');
    expect(confirmBox.getAttribute('aria-modal')).toBe('false');
    expect(confirmBox.textContent).toContain('将重新开启 6 条');
    expect(confirmBox.textContent).toContain('将关回外来 1 条');
    expect(confirmBox.textContent).toContain('严格保持停用 1 条');
    expect(confirmBox.textContent).toContain('跳过未记录 1 条');
    expect(confirmBox.textContent).toContain('缺失扩展书');

    // Step 2: Cancel works cleanly with 0 writes
    dlg.querySelector<MiniEl>('[data-ck="swapRestoreCancel"]')!.click();
    expect(dlg.querySelector('#ce-ck-confirm')).toBeNull();
    expect(events).toHaveLength(0);

    // Step 3: Re-open and confirm restore -> backup downloaded STRICTLY before saveWorldInfo
    dlg.querySelector<MiniEl>('[data-ck="swapRestore"]')!.click();
    dlg.querySelector<MiniEl>('[data-ck="swapRestoreConfirm"]')!.click();

    await waitUntil(() => savedData !== null && dlg.querySelector('#ce-ck-confirm') === null, 1500, 'swap restore finishes');
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatch(/^backup:主世界书\.backup-/);
    expect(events[1]).toBe('save:主世界书');

    // Verify exact toggle restoration & anti-resurrection
    for (let idx = 0; idx < 6; idx++) {
      expect(savedData.entries[String(idx)].disable).toBe(false); // restored ON
    }
    expect(savedData.entries['8'].disable).toBe(true); // uid 9 strictly kept disabled!
    expect(savedData.entries['9'].disable).toBe(true); // uid 10 foreign entry turned OFF!
    expect(savedData.entries['10'].disable).toBe(false); // uid 99 unrecorded skipped untouched!

    dlg.querySelector<MiniEl>('[data-ck="close"]')!.click();

    // Step 4: Verify swapProfile & swapContinue callbacks
    const env2 = setupMockEnv({ worldBaseline: baseline, bookEntries: currentBookEntries });
    await openCheckup(env2.host, env2.engine, env2.deps);
    env2.body.querySelector<MiniEl>('#ce-checkup [data-ck="swapProfile"]')!.click();
    expect(env2.body.querySelector('#ce-checkup')).toBeNull();
    expect(env2.deps.openProfiles).toHaveBeenCalledTimes(1);

    const env3 = setupMockEnv({ worldBaseline: baseline, bookEntries: currentBookEntries });
    await openCheckup(env3.host, env3.engine, env3.deps);
    env3.body.querySelector<MiniEl>('#ce-checkup [data-ck="swapContinue"]')!.click();
    expect(env3.body.querySelector('#ce-checkup')).toBeNull();
    expect(env3.deps.openAtlasIncremental).toHaveBeenCalledWith({ autoIncremental: true });
  });

  it('surfaces error card on failed swap restore without losing confirm state, and disables confirm when only uneditable/missing books changed', async () => {
    const baseEntries = makeRawEntries(6, '主世界书', true, '本局条目');
    const baseline = buildWorldbookBaseline({
      books: ['主世界书'],
      includeDisabled: false,
      extractInitVar: false,
      entries: baseEntries,
    });
    const swappedEntries: Record<string, any> = {};
    for (let i = 1; i <= 6; i++) {
      swappedEntries[String(i - 1)] = {
        uid: i,
        comment: `本局条目${i}`,
        content: `本局条目内容 ${i}`,
        key: [`key_${i}`],
        disable: true,
      };
    }

    const env = setupMockEnv({
      worldBaseline: baseline,
      bookEntries: swappedEntries,
      onSaveBook: () => {
        throw new Error('HTTP 502 saveWorldInfo failed');
      },
    });
    const { openCheckup } = await import('../../src/hosts/sillytavern/checkup-ui');
    await openCheckup(env.host, env.engine, env.deps);
    const dlg = env.body.querySelector('#ce-checkup')!;

    dlg.querySelector<MiniEl>('[data-ck="swapRestore"]')!.click();
    dlg.querySelector<MiniEl>('[data-ck="swapRestoreConfirm"]')!.click();
    await waitUntil(
      () => dlg.querySelector('#ce-ck-list')!.innerHTML.includes('恢复世界书开关失败'),
      1500,
      'failed restore renders error card',
    );
    expect(dlg.querySelector('#ce-ck-list')!.innerHTML).toContain('ce-err-card');
    expect(dlg.querySelector('#ce-ck-confirm')).toBeTruthy();
    expect(dlg.querySelector<MiniEl>('[data-ck="swapRestoreCancel"]')!.disabled).toBe(false);
    dlg.querySelector<MiniEl>('[data-ck="close"]')!.click();

    // Uneditable-only (embedded character_book) swap plan -> confirm button stays disabled
    const embEntries = makeRawEntries(6, '〔卡内世界书〕', true, '内嵌条目');
    const embBaseline = buildWorldbookBaseline({
      books: ['〔卡内世界书〕'],
      includeDisabled: false,
      extractInitVar: false,
      entries: embEntries,
    });
    const embEnv = setupMockEnv({ worldBaseline: embBaseline });
    embEnv.mockCtx.characters[0].data = {
      extensions: { world: '' },
      character_book: {
        entries: embEntries.map((e, i) => ({
          uid: i + 1,
          comment: e.title,
          content: e.content,
          key: e.keys,
          disable: true,
        })),
      },
    };
    await openCheckup(embEnv.host, embEnv.engine, embEnv.deps);
    const embDlg = embEnv.body.querySelector('#ce-checkup')!;
    embDlg.querySelector<MiniEl>('[data-ck="swapRestore"]')!.click();
    const embConfirm = embDlg.querySelector('#ce-ck-confirm')!;
    expect(embConfirm).toBeTruthy();
    expect(embConfirm.textContent).toContain('不可直接改写（已跳过）：〔卡内世界书〕（6 条）');
    expect(embDlg.querySelector<MiniEl>('[data-ck="swapRestoreConfirm"]')!.disabled).toBe(true);
    embDlg.querySelector<MiniEl>('[data-ck="close"]')!.click();
  });
});
