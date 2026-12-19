import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorldIndex } from '../../src/core';
import { binding, credentialLabel, recallMessages } from '../../src/hosts/sillytavern/live-recall';
import type { StHost } from '../../src/hosts/sillytavern/st';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

// ---------------------------------------------------------------------------
// Lightweight DOM + localStorage harness for #ce-recall unit tests (0 jsdom)
// ---------------------------------------------------------------------------

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'source', 'path', 'circle', 'line', 'rect', 'polygon', 'polyline']);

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
  title = '';
  checked = false;
  disabled = false;
  selected = false;
  hidden = false;
  open = false;
  isConnected = true;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classNames = new Set<string>();
  parentElement: MiniEl | null = null;
  children: MiniEl[] = [];
  onclick: ((ev?: any) => void) | null = null;
  onchange: ((ev?: any) => void) | null = null;
  oninput: ((ev?: any) => void) | null = null;
  onkeydown: ((ev?: any) => void) | null = null;
  onclose: (() => void) | null = null;
  private _value = '';
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return [...this.classNames].join(' ');
  }
  set className(v: string) {
    this.classNames = new Set(String(v ?? '').split(/\s+/).filter(Boolean));
  }

  get value(): string {
    return this._value;
  }
  set value(v: string) {
    this._value = String(v ?? '');
    if (this.tagName === 'SELECT') {
      for (const opt of this.querySelectorAll('option')) {
        opt.selected = opt.value === this._value;
      }
    }
  }

  get options(): MiniEl[] {
    return this.tagName === 'SELECT' ? this.querySelectorAll('option') : [];
  }

  get textContent(): string {
    if (!this.children.length) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this._text = String(v ?? '');
  }

  set innerHTML(html: string) {
    this.children = [];
    this._text = '';
    parseHtmlInto(this, String(html ?? ''));
    if (this.tagName === 'SELECT') {
      const opts = this.options;
      const sel = opts.find((o) => o.selected) ?? opts.find((o) => !o.disabled) ?? opts[0];
      if (sel) this._value = sel.value;
    }
  }

  setAttribute(name: string, val: string) {
    const key = name.toLowerCase();
    const s = String(val ?? '');
    this.attrs.set(key, s);
    if (key === 'id') this.id = s;
    else if (key === 'class') this.className = s;
    else if (key === 'type') this.type = s.toLowerCase();
    else if (key === 'value') this._value = s;
    else if (key === 'disabled') this.disabled = true;
    else if (key === 'selected') this.selected = true;
    else if (key === 'hidden') this.hidden = true;
    else if (key.startsWith('data-')) this.dataset[camelDataKey(key.slice(5))] = s;
  }

  getAttribute(name: string): string | null {
    const key = name.toLowerCase();
    if (key === 'id' && this.id) return this.id;
    if (key === 'type' && this.type) return this.type;
    if (key === 'value' && this.attrs.has('value')) return this.attrs.get('value')!;
    if (key.startsWith('data-')) {
      const dk = camelDataKey(key.slice(5));
      if (dk in this.dataset) return this.dataset[dk];
    }
    return this.attrs.has(key) ? this.attrs.get(key)! : null;
  }

  hasAttribute(name: string): boolean {
    const key = name.toLowerCase();
    if (key === 'disabled') return this.disabled || this.attrs.has(key);
    if (key === 'hidden') return this.hidden || this.attrs.has(key);
    if (key.startsWith('data-')) {
      const dk = camelDataKey(key.slice(5));
      if (dk in this.dataset) return true;
    }
    return this.attrs.has(key);
  }

  append(...nodes: Array<MiniEl | string>) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this._text += node;
      } else if (node) {
        if (node.parentElement) node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
  }

  appendChild(node: MiniEl): MiniEl {
    this.append(node);
    return node;
  }

  replaceChildren(...nodes: Array<MiniEl | string>) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }

  remove() {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    this.isConnected = false;
  }

  showModal() {
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.onclose?.();
  }

  matchesSimple(sel: string): boolean {
    let rest = sel.trim();
    if (!rest) return false;
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length) {
      if (rest.startsWith('#')) {
        const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || this.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('.')) {
        const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !this.classNames.has(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const close = rest.indexOf(']');
        if (close < 0) return false;
        const inner = rest.slice(1, close).trim();
        rest = rest.slice(close + 1);
        const eq = inner.indexOf('=');
        if (eq < 0) {
          if (!this.hasAttribute(inner)) return false;
        } else {
          const attr = inner.slice(0, eq).trim();
          const rawVal = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          const actual = attr.toLowerCase() === 'type' ? this.type : this.getAttribute(attr);
          if (actual !== rawVal) return false;
        }
      } else {
        return false;
      }
    }
    return true;
  }

  matchesChain(parts: string[]): boolean {
    if (!parts.length) return false;
    if (!this.matchesSimple(parts[parts.length - 1])) return false;
    let cur = this.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !cur.matchesSimple(parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  querySelectorAll(selector: string): MiniEl[] {
    const groups = selector.split(',').map((s) => s.trim().split(/\s+/).filter(Boolean));
    const found: MiniEl[] = [];
    const walk = (node: MiniEl) => {
      for (const child of node.children) {
        if (groups.some((parts) => child.matchesChain(parts))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector: string): MiniEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function parseHtmlInto(root: MiniEl, html: string) {
  const stack: MiniEl[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const [, closeTag, openTag, rawAttrs, selfClose, text] = m;
    const parent = stack[stack.length - 1];
    if (closeTag) {
      const upper = closeTag.toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === upper) {
          stack.length = i;
          break;
        }
      }
    } else if (openTag) {
      const el = new MiniEl(openTag);
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(rawAttrs || '')) !== null) {
        const [, attrName, dq, sq, bare] = am;
        el.setAttribute(attrName, unescHtml(dq ?? sq ?? bare ?? ''));
      }
      parent.append(el);
      const lower = openTag.toLowerCase();
      if (!selfClose && !VOID_TAGS.has(lower)) {
        stack.push(el);
      }
    } else if (text) {
      const decoded = unescHtml(text);
      if (decoded.trim()) parent.append(decoded);
    }
  }
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function installMiniDom() {
  const body = new MiniEl('body');
  const doc = {
    body,
    createElement: (tag: string) => new MiniEl(tag),
    querySelector: (sel: string) => body.querySelector(sel),
    querySelectorAll: (sel: string) => body.querySelectorAll(sel),
  };
  vi.stubGlobal('document', doc);
  return { body, doc };
}

function makeFixtureIndex(): WorldIndex {
  const mkEvent = (title: string, mode: string, knower_ids: string[], lo = 10, origin = 'gm') => ({
    title,
    account: '内容' + title,
    origin,
    time: { lo, hi: lo },
    actors: ['a'],
    affected: [],
    locations: [],
    refPhrases: [],
    visibility: { mode, knower_ids },
    seq: lo,
  });
  const rows = [
    mkEvent('茶会一', 'public', [], 10),
    mkEvent('茶会二', 'public', [], 11),
    mkEvent('茶会三', 'restricted', ['a'], 12),
    mkEvent('茶会四', 'restricted', ['a'], 13),
    mkEvent('茶会秘密', 'secret', ['a'], 14),
  ];
  return {
    state: {
      clock: { lo: 20 },
      occurrences: new Map(rows.map((r, i) => [`occ-${i}`, { ...r, occurrenceId: `occ-${i}`, recordId: `rec-${i}` }])),
    },
    entityName: (id: string) => (id === 'a' ? '甲方' : '乙方'),
    entityKind: () => 'person',
    scanEntities: () => [{ id: 'a' }],
  } as unknown as WorldIndex;
}

const QUESTION = '甲方的茶会与旁白备注';

async function setupCheckpointEnv(opts: {
  profiles?: Array<{ id?: string; name?: string; model?: string }>;
  getProfileImpl?: (id: string) => unknown;
  sendRequestImpl?: (...args: any[]) => Promise<any>;
  noConnectionManager?: boolean;
  savedPrefs?: { enabled?: boolean; maxCalls?: 2 | 4; connection?: string };
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  chatId?: string;
} = {}) {
  vi.resetModules();
  const storage = makeMemoryStorage();
  vi.stubGlobal('localStorage', storage);

  const { host, model, engine } = makeEngine();
  if (opts.chatId) host.chatIdValue = opts.chatId;
  await engine.bind(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'), {
    startTick: tick(1, 9, 30),
    mode: 'new',
  });
  await engine.reconcile('t');
  const c = engine.campaign()!;
  const scope = binding(host.chatId()!, c.sessionId, c.branchId, c.packHash);
  vi.stubGlobal('__CANON_CHECKPOINT__', scope);

  if (opts.savedPrefs) {
    storage.setItem(
      `canon-panel.v1.single.recall.${scope}`,
      JSON.stringify({
        enabled: opts.savedPrefs.enabled ?? true,
        maxCalls: opts.savedPrefs.maxCalls ?? 2,
        connection: opts.savedPrefs.connection ?? '',
      }),
    );
  }

  const sendRequest = vi.fn(opts.sendRequestImpl ?? (async () => ({ choices: [{ message: { content: '{"ids":[1]}' } }] })));
  const profiles = opts.profiles ?? [];
  const cmService = opts.noConnectionManager
    ? undefined
    : {
        getSupportedProfiles: () => profiles,
        getProfile: opts.getProfileImpl
          ?? ((id: string) => {
            const p = profiles.find((row) => row.id === id);
            if (!p) throw new Error(`Profile not found: ${id}`);
            return p;
          }),
        sendRequest,
      };

  const stContext: Record<string, any> = {
    accountsEnabled: false,
    getRequestHeaders: () => ({}),
    chat: host.chat.map((m) => ({ mes: m.text, is_user: m.role === 'user' })),
    extensionSettings: {},
    ...(cmService ? { ConnectionManagerRequestService: cmService } : {}),
  };
  vi.stubGlobal('SillyTavern', { getContext: () => stContext });

  const fetchedUrls: string[] = [];
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetchedUrls.push(url);
    if (opts.fetchImpl) return opts.fetchImpl(url, init);
    if (url === '/api/secrets/read') return Response.json({ api_key_deepseek: [] });
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchSpy);

  const cp = await import('../../src/hosts/sillytavern/checkpoint');
  const st = host as unknown as StHost;
  cp.installCheckpoint(st, engine);

  return { cp, host, st, model, engine, scope, storage, stContext, sendRequest, fetchSpy, fetchedUrls };
}

afterEach(async () => {
  try {
    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    cp.leaveCheckpoint();
  } catch {
    // ignore if not loaded
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('M22 checkpoint dual-mode PG recall & grouped #ce-recall UI', () => {
  it('discovers and looks up ST connection profiles cleanly while ignoring invalid entries', async () => {
    const { cp, stContext } = await setupCheckpointEnv({
      profiles: [
        { id: 'gemini-flash', name: 'Gemini 快速', model: 'gemini-2.5-flash' },
        { id: '  ', name: 'Empty Id', model: 'bad' },
        { id: 'gemini-flash', name: 'Duplicate', model: 'dup' },
        { id: 'claude-haiku', name: 'Claude 轻量', model: '' },
      ],
    });

    expect(cp.isProfileConnection('profile:gemini-flash')).toBe(true);
    expect(cp.isProfileConnection('profile:')).toBe(false);
    expect(cp.isProfileConnection('')).toBe(false);
    expect(cp.isProfileConnection('ds-secret-1')).toBe(false);
    expect(cp.profileIdFromConnection('profile:gemini-flash')).toBe('gemini-flash');
    expect(cp.profileIdFromConnection('ds-secret-1')).toBe('');

    expect(cp.listConnectionProfiles()).toEqual([
      { id: 'gemini-flash', name: 'Gemini 快速', model: 'gemini-2.5-flash' },
      { id: 'claude-haiku', name: 'Claude 轻量', model: '' },
    ]);
    expect(cp.findConnectionProfile('gemini-flash')).toEqual({
      id: 'gemini-flash',
      name: 'Gemini 快速',
      model: 'gemini-2.5-flash',
    });
    expect(cp.findConnectionProfile('missing-id')).toBeUndefined();

    // Fallback to getSupportedProfiles when getProfile is unavailable
    stContext.ConnectionManagerRequestService = {
      getSupportedProfiles: () => [{ id: 'fallback-only', name: 'Fallback', model: 'gpt-4o-mini' }],
    };
    expect(cp.findConnectionProfile('fallback-only')).toEqual({
      id: 'fallback-only',
      name: 'Fallback',
      model: 'gpt-4o-mini',
    });
  });

  it('runs Connection Profile recall with 0 DeepSeek keys, 0 secrets/read calls, maxTokens=1024, parallel lanes, Gemini+Claude unpack, honest unpriced usd, and profile label', async () => {
    let active = 0;
    let peak = 0;
    let callNum = 0;
    const capturedCalls: Array<{
      profileId: string;
      msgs: any[];
      maxTokens: number;
      opts: any;
      overrides: any;
    }> = [];

    const { cp, st, engine, fetchedUrls, sendRequest } = await setupCheckpointEnv({
      profiles: [{ id: 'gemini-flash', name: 'Gemini 快速', model: 'gemini-2.5-flash' }],
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:gemini-flash' },
      sendRequestImpl: async (profileId, msgs, maxTokens, opts, overrides) => {
        capturedCalls.push({ profileId, msgs, maxTokens, opts, overrides });
        const idx = callNum++;
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        if (idx === 0) {
          // Gemini native raw response with thought:true + usageMetadata (NO cost)
          return {
            modelVersion: 'gemini-2.5-flash',
            candidates: [
              {
                content: {
                  parts: [
                    { text: '内部思考，误导项 {"ids":[99]}', thought: true },
                    { text: '```json\n{"ids":[1]}\n```' },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: {
              promptTokenCount: 320,
              candidatesTokenCount: 45,
              thoughtsTokenCount: 110,
              cachedContentTokenCount: 128,
            },
          };
        }
        // Claude native raw response with thinking + tool_use + usage (NO cost)
        return {
          id: 'msg_claude_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-3-7-sonnet',
          content: [
            { type: 'thinking', thinking: '分析中 {"ids":[99]}' },
            { type: 'tool_use', id: 'tu_1', name: 'recall', input: { ids: [1] } },
          ],
          usage: {
            input_tokens: 410,
            output_tokens: 38,
            cache_read_input_tokens: 200,
          },
        };
      },
      fetchImpl: async (url) => {
        if (url === '/api/secrets/read') {
          throw new Error('secrets/read must NEVER be called for Connection Profile recall');
        }
        if (url === '/api/backends/chat-completions/generate') {
          throw new Error('DeepSeek generate endpoint must NEVER be called for Connection Profile recall');
        }
        return new Response('db offline', { status: 503 });
      },
    });

    const rec = cp.monitorCenter(st)!.begin({
      id: 'op-profile-1',
      op: 'normal',
      started: Date.now(),
      revision: engine.campaign()!.revision,
      messages: 1,
      pack: engine.campaign()!.packVersion,
    });

    const note = await cp.runCollabRecall(st, engine, {
      index: makeFixtureIndex(),
      query: QUESTION,
      scene: [],
      signal: new AbortController().signal,
      operationId: 'op-profile-1',
    });
    rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

    // ZERO /api/secrets/read and ZERO /api/backends/chat-completions/generate calls!
    expect(fetchedUrls.filter((u) => u === '/api/secrets/read')).toHaveLength(0);
    expect(fetchedUrls.filter((u) => u === '/api/backends/chat-completions/generate')).toHaveLength(0);

    // Parallel execution across both lanes (world + actor memory)
    expect(sendRequest).toHaveBeenCalledTimes(2);
    expect(peak).toBe(2);

    // Verify exact sendRequest signature & maxTokens = 1024
    for (const call of capturedCalls) {
      expect(call.profileId).toBe('gemini-flash');
      expect(call.maxTokens).toBe(1024);
      expect(call.opts).toMatchObject({
        stream: false,
        extractData: false,
        includePreset: false,
      });
      expect(call.opts.signal).toBeInstanceOf(AbortSignal);
      expect(call.overrides).toEqual({ temperature: 0 });
      expect(Array.isArray(call.msgs)).toBe(true);
      expect(call.msgs).toHaveLength(2);
    }

    // Epistemic boundary preserved: actor lane messages never leak query text
    const actorMsgs = capturedCalls[1].msgs;
    expect(JSON.stringify(actorMsgs)).not.toContain('旁白备注');
    expect(JSON.stringify(actorMsgs)).toContain('甲方');
    // Matches recallMessages parity for world lane
    const worldLaneMsgs = recallMessages(
      {
        role: 'world',
        rows: [
          { id: 'occ-0', title: '茶会一', detail: '内容茶会一', seq: 10, age: 10, score: 10, cue: '标题匹配 茶会' },
          { id: 'occ-1', title: '茶会二', detail: '内容茶会二', seq: 11, age: 9, score: 10, cue: '标题匹配 茶会' },
        ],
      },
      QUESTION,
      false,
    );
    expect(capturedCalls[0].msgs[0].content).toBe(worldLaneMsgs[0].content);

    // Output note includes top-ranked selected items from both Gemini (world: 茶会二) and Claude (actor: 茶会四)
    expect(note).toContain('茶会二');
    expect(note).toContain('茶会四');
    expect(note).not.toContain('茶会秘密');

    // Monitor records real tokens, actual profile label (NOT deepseek-flash), and honest undefined usd!
    const calls = cp.monitorCenter(st)!.latest!.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      key: 'lane_world',
      model: 'Gemini 快速 (gemini-2.5-flash)',
      input: 320,
      output: 155,
      cached: 128,
    });
    expect(calls[0].usd).toBeUndefined();
    expect(calls[0].estimated).toBeUndefined();

    expect(calls[1]).toMatchObject({
      key: 'lane_memory',
      model: 'Gemini 快速 (gemini-2.5-flash)',
      input: 410,
      output: 38,
      cached: 200,
    });
    expect(calls[1].usd).toBeUndefined();
    expect(calls[1].estimated).toBeUndefined();
    expect(JSON.stringify(calls)).not.toContain('deepseek-flash');
  });

  it('preserves explicit provider-reported numeric cost in profile mode without fabricating DeepSeek estimates', async () => {
    const { cp, st, engine } = await setupCheckpointEnv({
      profiles: [{ id: 'or-mini', name: 'OpenRouter Mini', model: 'openai/gpt-4o-mini' }],
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:or-mini' },
      sendRequestImpl: async () => ({
        choices: [{ message: { content: '{"ids":[1]}' } }],
        usage: { prompt_tokens: 180, completion_tokens: 14, cost: 0.000125 },
      }),
    });

    const rec = cp.monitorCenter(st)!.begin({
      id: 'op-profile-cost',
      op: 'normal',
      started: Date.now(),
      revision: engine.campaign()!.revision,
      messages: 1,
      pack: engine.campaign()!.packVersion,
    });
    await cp.runCollabRecall(st, engine, {
      index: makeFixtureIndex(),
      query: QUESTION,
      scene: [],
      signal: new AbortController().signal,
      operationId: 'op-profile-cost',
    });
    rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

    const calls = cp.monitorCenter(st)!.latest!.calls;
    expect(calls[0]).toMatchObject({
      model: 'OpenRouter Mini (openai/gpt-4o-mini)',
      input: 180,
      output: 14,
      usd: 0.000125,
    });
    expect(calls[0].estimated).toBeUndefined();
  });

  it('unwraps nested error cause for HTTP 429/401/503 and triggers early-stop on remaining lanes', async () => {
    // 4 lanes: promise, assets, world, actor (with maxCalls: 4, PARALLEL_LIMIT: 2)
    const multiIndex = (() => {
      const mkEvent = (id: string, title: string, mode: string, knower_ids: string[], lo: number) => ({
        occurrenceId: id,
        recordId: 'r-' + id,
        title,
        account: '内容' + title,
        origin: 'gm',
        time: { lo, hi: lo },
        actors: ['a'],
        affected: [],
        locations: [],
        refPhrases: [],
        visibility: { mode, knower_ids },
        seq: lo,
      });
      const rows = [
        mkEvent('e1', '茶会约定承诺', 'public', [], 10),
        mkEvent('e2', '茶会背包礼物', 'public', [], 11),
        mkEvent('e3', '茶会地点场景', 'public', [], 12),
        mkEvent('e4', '茶会往事', 'restricted', ['a'], 13),
      ];
      return {
        state: { clock: { lo: 20 }, occurrences: new Map(rows.map((r) => [r.occurrenceId, r])) },
        entityName: () => '甲方',
        entityKind: () => 'person',
        scanEntities: () => [{ id: 'a' }],
      } as unknown as WorldIndex;
    })();

    for (const tc of [
      { cause: 'HTTP 429 rate limit', expected: 'HTTP 429' },
      { cause: '401 Unauthorized', expected: 'HTTP 401' },
      { cause: 'Request failed with status 503 Service Unavailable', expected: 'HTTP 503' },
    ]) {
      let attempts = 0;
      const { cp, st, engine } = await setupCheckpointEnv({
        profiles: [{ id: 'err-prof', name: '异常测试配置', model: 'gpt-4o-mini' }],
        savedPrefs: { enabled: true, maxCalls: 4, connection: 'profile:err-prof' },
        sendRequestImpl: async () => {
          attempts++;
          await new Promise((r) => setTimeout(r, 5));
          throw new Error('API request failed', { cause: new Error(tc.cause) });
        },
      });

      const rec = cp.monitorCenter(st)!.begin({
        id: `op-err-${tc.expected}`,
        op: 'normal',
        started: Date.now(),
        revision: engine.campaign()!.revision,
        messages: 1,
        pack: engine.campaign()!.packVersion,
      });
      const note = await cp.runCollabRecall(st, engine, {
        index: multiIndex,
        query: '甲方还记得茶会的约定、背包礼物和地点吗？',
        scene: [],
        signal: new AbortController().signal,
        operationId: `op-err-${tc.expected}`,
      });
      rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

      expect(note).toBe('');
      // PARALLEL_LIMIT=2 starts at most 2 concurrent calls; early-stop prevents dispatching the remaining 2 lanes!
      expect(attempts).toBeLessThanOrEqual(2);
      const latest = cp.monitorCenter(st)!.latest!;
      expect(latest.calls.some((c) => c.error === tc.expected)).toBe(true);
      expect(latest.calls.every((c) => c.model === '异常测试配置 (gpt-4o-mini)')).toBe(true);
      cp.leaveCheckpoint();
    }
  });

  it('fails cleanly when ConnectionManagerRequestService is unavailable without redirecting to DeepSeek', async () => {
    const { cp, st, engine, fetchedUrls } = await setupCheckpointEnv({
      noConnectionManager: true,
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:gemini-flash' },
      fetchImpl: async (url) => {
        if (url === '/api/secrets/read') {
          return Response.json({ api_key_deepseek: [{ id: 'ds-key-1', label: credentialLabel }] });
        }
        return new Response('db offline', { status: 503 });
      },
    });

    const rec = cp.monitorCenter(st)!.begin({
      id: 'op-no-cm',
      op: 'normal',
      started: Date.now(),
      revision: engine.campaign()!.revision,
      messages: 1,
      pack: engine.campaign()!.packVersion,
    });
    const note = await cp.runCollabRecall(st, engine, {
      index: makeFixtureIndex(),
      query: QUESTION,
      scene: [],
      signal: new AbortController().signal,
      operationId: 'op-no-cm',
    });
    rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

    expect(note).toBe('');
    expect(fetchedUrls.filter((u) => u === '/api/secrets/read')).toHaveLength(0);
    expect(fetchedUrls.filter((u) => u === '/api/backends/chat-completions/generate')).toHaveLength(0);
    const credStep = cp.monitorCenter(st)!.latest!.steps.find((s) => s.key === 'credential');
    expect(credStep?.state).toBe('fallback');
    expect(credStep?.detail).toBe('所选酒馆连接配置已不存在或已停用，请在「记忆协作」中重新选择连接。本次未调用协作模型');
  });

  it('fails cleanly for a deleted profile:gone without silently calling DeepSeek or another profile', async () => {
    const { cp, st, engine, fetchedUrls, sendRequest } = await setupCheckpointEnv({
      profiles: [{ id: 'other-paid', name: '其他付费模型', model: 'claude-3-7-sonnet' }],
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:gone' },
      fetchImpl: async (url) => {
        if (url === '/api/secrets/read') {
          return Response.json({ api_key_deepseek: [{ id: 'ds-key-1', label: credentialLabel }] });
        }
        return new Response('db offline', { status: 503 });
      },
    });

    const rec = cp.monitorCenter(st)!.begin({
      id: 'op-profile-gone',
      op: 'normal',
      started: Date.now(),
      revision: engine.campaign()!.revision,
      messages: 1,
      pack: engine.campaign()!.packVersion,
    });
    const note = await cp.runCollabRecall(st, engine, {
      index: makeFixtureIndex(),
      query: QUESTION,
      scene: [],
      signal: new AbortController().signal,
      operationId: 'op-profile-gone',
    });
    rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

    expect(note).toBe('');
    expect(sendRequest).not.toHaveBeenCalled();
    expect(fetchedUrls.filter((u) => u === '/api/secrets/read')).toHaveLength(0);
    expect(fetchedUrls.filter((u) => u === '/api/backends/chat-completions/generate')).toHaveLength(0);

    const credStep = cp.monitorCenter(st)!.latest!.steps.find((s) => s.key === 'credential');
    expect(credStep?.state).toBe('fallback');
    expect(credStep?.detail).toBe('所选酒馆连接配置已不存在或已停用，请在「记忆协作」中重新选择连接。本次未调用协作模型');
  });

  it('preserves legacy DeepSeek connection ("" and explicit secret ID) with secrets/read, max_tokens=128, and DeepSeek cost estimate', async () => {
    for (const tc of [
      { connection: '', expectedSecretId: 'ds-default' },
      { connection: 'ds-explicit-id', expectedSecretId: 'ds-explicit-id' },
    ]) {
      const bodies: any[] = [];
      const { cp, st, engine, fetchedUrls, sendRequest } = await setupCheckpointEnv({
        profiles: [{ id: 'gemini-flash', name: 'Gemini 快速', model: 'gemini-2.5-flash' }],
        savedPrefs: { enabled: true, maxCalls: 2, connection: tc.connection },
        fetchImpl: async (url, init) => {
          if (url === '/api/secrets/read') {
            return Response.json({
              api_key_deepseek: [
                { id: 'ds-default', label: credentialLabel },
                { id: 'ds-explicit-id', label: 'My Dedicated Flash' },
              ],
            });
          }
          if (url === '/api/backends/chat-completions/generate') {
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json({
              model: 'deepseek-flash',
              choices: [{ message: { content: '{"ids":[1]}' } }],
              usage: { prompt_tokens: 200, completion_tokens: 20, prompt_cache_hit_tokens: 50 },
            });
          }
          return new Response('db offline', { status: 503 });
        },
      });

      const rec = cp.monitorCenter(st)!.begin({
        id: `op-ds-legacy-${tc.expectedSecretId}`,
        op: 'normal',
        started: Date.now(),
        revision: engine.campaign()!.revision,
        messages: 1,
        pack: engine.campaign()!.packVersion,
      });
      const note = await cp.runCollabRecall(st, engine, {
        index: makeFixtureIndex(),
        query: QUESTION,
        scene: [],
        signal: new AbortController().signal,
        operationId: `op-ds-legacy-${tc.expectedSecretId}`,
      });
      rec.finish({ outcome: 'committed', revision: engine.campaign()!.revision, notes: [] });

      expect(sendRequest).not.toHaveBeenCalled();
      expect(fetchedUrls.filter((u) => u === '/api/secrets/read')).toHaveLength(1);
      expect(bodies).toHaveLength(2);
      for (const b of bodies) {
        expect(b.chat_completion_source).toBe('deepseek');
        expect(b.model).toBe('deepseek-flash');
        expect(b.secret_id).toBe(tc.expectedSecretId);
        expect(b.max_tokens).toBe(128);
        expect(b.reasoning_effort).toBe('off');
      }
      expect(note).toContain('茶会二');

      const calls = cp.monitorCenter(st)!.latest!.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0].model).toBe('deepseek-flash');
      expect(typeof calls[0].usd).toBe('number');
      expect(calls[0].usd!).toBeGreaterThan(0);
      expect(calls[0].estimated).toBe(true);
      cp.leaveCheckpoint();
    }
  });

  it('renders grouped #ce-recall UI with 2 optgroups, 1 checkbox invariant, XSS-safe labels, non-destructive async secrets/read, dynamic hint, unpriced lane cost, and leaveCheckpoint connection reset', async () => {
    const { body } = installMiniDom();

    let resolveSecrets!: (resp: Response) => void;
    const secretsPromise = new Promise<Response>((resolve) => {
      resolveSecrets = resolve;
    });

    const xssName = 'Gemini <img src=x onerror=alert(1)>';
    const { cp, st, engine, scope, storage } = await setupCheckpointEnv({
      profiles: [
        { id: 'gemini-flash', name: xssName, model: 'gemini-2.5-flash' },
        { id: 'claude-fast', name: 'Claude 快速', model: 'claude-3-5-haiku' },
      ],
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:gemini-flash' },
      sendRequestImpl: async () => ({
        modelVersion: 'gemini-2.5-flash',
        candidates: [{ content: { parts: [{ text: '{"ids":[1]}' }] } }],
        usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 30 },
      }),
      fetchImpl: async (url) => {
        if (url === '/api/secrets/read') return secretsPromise;
        return new Response('db offline', { status: 503 });
      },
    });

    cp.showRecall(st, engine);

    const dialog = body.querySelector('#ce-recall')!;
    expect(dialog).toBeTruthy();
    expect(dialog.open).toBe(true);

    // STRICT Single-Checkbox Invariant (v2-workshop.mjs & m20-vector-recall.mjs)
    expect(dialog.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(dialog.querySelector('select[aria-label="每轮专项调用上限"]')).toBeTruthy();
    expect(dialog.querySelector('header button[data-rc="close"]')).toBeTruthy();
    expect(dialog.querySelector('[data-rc="vector-config"]')).toBeTruthy();

    // Grouped <select data-connection>
    const select = dialog.querySelector('[data-connection]')!;
    expect(select.getAttribute('aria-label')).toBe('协作模型连接');
    const profilesGroup = select.querySelector('optgroup[data-group="profiles"]')!;
    const deepseekGroup = select.querySelector('optgroup[data-group="deepseek"]')!;
    expect(profilesGroup.getAttribute('label')).toBe('酒馆连接配置（支持任意模型）');
    expect(deepseekGroup.getAttribute('label')).toBe('DeepSeek 专用密钥（兼容原有 Flash）');

    const profileOptsBefore = profilesGroup.querySelectorAll('option');
    expect(profileOptsBefore).toHaveLength(2);
    expect(profileOptsBefore[0].value).toBe('profile:gemini-flash');
    expect(profileOptsBefore[0].textContent).toBe(`${xssName} · gemini-2.5-flash`);
    // XSS check: <img> was never parsed as an element
    expect(dialog.querySelectorAll('img')).toHaveLength(0);
    expect(select.value).toBe('profile:gemini-flash');

    // Dynamic hint on open (Profile mode)
    const hint = dialog.querySelector('[data-connection-hint]')!;
    expect(hint.textContent).toContain(`当前使用酒馆连接「${xssName}」`);
    expect(hint.textContent).toContain('按所选连接实际计费，不套用 DeepSeek 单价');

    // Resolve async secrets/read -> updates ONLY deepseek group, NEVER wipes profiles group!
    resolveSecrets(
      Response.json({
        api_key_deepseek: [{ id: 'ds-sec-1', label: 'WorldLoom - Flash' }],
      }),
    );
    await new Promise((r) => setTimeout(r, 10));

    expect(profilesGroup.querySelectorAll('option')).toHaveLength(2);
    expect(profilesGroup.querySelectorAll('option')[0].value).toBe('profile:gemini-flash');
    expect(deepseekGroup.querySelectorAll('option').map((o) => o.value)).toEqual(['', 'ds-sec-1']);
    expect(select.value).toBe('profile:gemini-flash');

    // Run a profile recall while dialog is open -> verify honest unpriced rendering in <section>
    await cp.runCollabRecall(st, engine, {
      index: makeFixtureIndex(),
      query: QUESTION,
      scene: [],
      signal: new AbortController().signal,
      operationId: 'op-ui-profile',
    });
    const sectionText = dialog.querySelector('section')!.textContent;
    expect(sectionText).toContain(`${xssName} (gemini-2.5-flash)`);
    expect(sectionText).toContain('输入 250 · 输出 30 Token');
    expect(sectionText).toContain('费用未知（按所选连接计费）');
    expect(sectionText).not.toMatch(/\$\d/);

    // Switch to DeepSeek mode -> persists ONLY { enabled, maxCalls, connection } & updates hint
    select.value = '';
    select.onchange?.();
    expect(hint.textContent).toBe('当前使用 DeepSeek Flash 直连密钥 · 同时最多 2 路 · 限时 35 秒');
    const persisted = JSON.parse(storage.getItem(`canon-panel.v1.single.recall.${scope}`)!);
    expect(Object.keys(persisted).sort()).toEqual(['connection', 'enabled', 'maxCalls']);
    expect(persisted).toEqual({ enabled: true, maxCalls: 2, connection: '' });

    // Switch to another profile -> persists 'profile:claude-fast' & updates hint
    select.value = 'profile:claude-fast';
    select.onchange?.();
    expect(hint.textContent).toContain('当前使用酒馆连接「Claude 快速」');
    const persisted2 = JSON.parse(storage.getItem(`canon-panel.v1.single.recall.${scope}`)!);
    expect(Object.keys(persisted2).sort()).toEqual(['connection', 'enabled', 'maxCalls']);
    expect(persisted2.connection).toBe('profile:claude-fast');

    // leaveCheckpoint() resets connection to '' (does NOT leak to next scope without saved prefs)
    cp.leaveCheckpoint();
    expect(body.querySelector('#ce-recall')).toBeNull();
    storage.clear();
    cp.showRecall(st, engine);
    const reopened = body.querySelector('#ce-recall')!;
    const reopenedSelect = reopened.querySelector('[data-connection]')!;
    expect(reopenedSelect.value).toBe('');
    expect(reopened.querySelector('[data-connection-hint]')!.textContent).toBe(
      '当前使用 DeepSeek Flash 直连密钥 · 同时最多 2 路 · 限时 35 秒',
    );
  });

  it('shows disabled placeholder when no profiles exist and disabled missing fallback when saved profile was deleted', async () => {
    const { body } = installMiniDom();

    const { cp, st, engine } = await setupCheckpointEnv({
      profiles: [],
      savedPrefs: { enabled: true, maxCalls: 2, connection: 'profile:deleted-one' },
      fetchImpl: async (url) => {
        if (url === '/api/secrets/read') return Response.json({ api_key_deepseek: [] });
        return new Response('db offline', { status: 503 });
      },
    });

    cp.showRecall(st, engine);
    const dialog = body.querySelector('#ce-recall')!;
    const profilesGroup = dialog.querySelector('optgroup[data-group="profiles"]')!;
    const opts = profilesGroup.querySelectorAll('option');

    expect(opts.some((o) => o.value === '__no_profile__' && o.disabled)).toBe(true);
    const missingOpt = opts.find((o) => o.value === 'profile:deleted-one');
    expect(missingOpt).toBeTruthy();
    expect(missingOpt!.disabled).toBe(true);
    expect(missingOpt!.selected).toBe(true);
    expect(missingOpt!.getAttribute('data-missing')).toBe('true');
    expect(missingOpt!.textContent).toBe('原酒馆连接已删除或不可用，请重新选择');

    const hint = dialog.querySelector('[data-connection-hint]')!;
    expect(hint.textContent).toBe('原酒馆连接已不存在，请重新选择连接配置或 DeepSeek 密钥');

    // Wait for async secrets/read ([]) and verify missing fallback stays intact
    await new Promise((r) => setTimeout(r, 10));
    expect(profilesGroup.querySelectorAll('option').some((o) => o.value === 'profile:deleted-one')).toBe(true);
    expect(dialog.querySelector('[data-connection]')!.value).toBe('profile:deleted-one');
  });
});
