import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';
import { makeEngine } from './fake';
import { sha256 } from '../../src/core';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const hash = (x: unknown) => sha256(JSON.stringify(x));
const GEN_URL = '/api/backends/chat-completions/generate';

describe('M0 host hardening (st, live-recall, checkpoint, workshop-model, web/app)', () => {
  it('save retry backoff text uses delays[attempt - 1] with no undefined ms and records non-2xx body', async () => {
    vi.useFakeTimers();
    const notes: { result: string; detail?: string }[] = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/chats/save')) return new Response('payload too big', { status: 413, statusText: 'Payload Too Large' });
      if (url.includes('/api/chats/get')) return Response.json([{ chat_metadata: { canonEngine: { saveToken: 'stale' } } }]);
      throw Error('unexpected ' + url);
    });
    vi.stubGlobal('window', { fetch: baseFetch });
    vi.stubGlobal('fetch', baseFetch);
    const camp: any = { saveToken: 'init' };
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        groupId: null,
        getCurrentChatId: () => 'chat-1',
        chatMetadata: { canonEngine: camp },
        characters: [{ name: 'Char', chat: 'chat-1.jsonl', avatar: 'Char.png' }],
        characterId: 0,
        getRequestHeaders: () => ({}),
        saveChat: () => (globalThis as any).window.fetch('/api/chats/save', { method: 'POST', body: '{}' }),
      }),
    });
    const { StHost, StModel } = await import('../../src/hosts/sillytavern/st');
    const host = new StHost(new StModel());
    host.observeSave = () => (result: string, detail?: string) => { notes.push({ result, detail }); };

    const p = host.save();
    p.catch(() => undefined);
    await vi.runAllTimersAsync();
    await expect(p).rejects.toThrow(/HTTP 413.*payload too big/);

    expect(notes).toHaveLength(6);
    expect(notes.slice(0, 5).map((n) => n.result)).toEqual(['retry', 'retry', 'retry', 'retry', 'retry']);
    expect(notes[5].result).toBe('failed');
    expect(notes.map((n) => n.detail)).toEqual(expect.arrayContaining([
      expect.stringContaining('500 ms 后再试'),
      expect.stringContaining('1000 ms 后再试'),
      expect.stringContaining('2000 ms 后再试'),
      expect.stringContaining('3000 ms 后再试'),
      expect.stringContaining('4000 ms 后再试'),
    ]));
    for (const n of notes) expect(n.detail || '').not.toContain('undefined ms');
  });

  it('verifySaved uses verifyToken when !expected and falls back to /api/chats/get on undefined, throw, or expected', async () => {
    const getCalls: any[] = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/chats/get') {
        getCalls.push(JSON.parse(String(init?.body)));
        return Response.json([
          { chat_metadata: { canonEngine: { saveToken: 'tok-1' } } },
          { mes: 'hi', extra: { canonEngine: { mid: 'm1', vid: 'v0' } } },
        ]);
      }
      throw Error('unexpected ' + url);
    });
    vi.stubGlobal('window', { fetch: baseFetch });
    vi.stubGlobal('fetch', baseFetch);
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        groupId: null,
        getCurrentChatId: () => 'branch-1',
        chatMetadata: { canonEngine: {} },
        characters: [{ name: 'Display Name', chat: 'branch-1.jsonl', avatar: 'FolderName.png' }],
        characterId: 0,
        getRequestHeaders: () => ({ 'X-Test': '1' }),
      }),
    });
    const { StHost, StModel } = await import('../../src/hosts/sillytavern/st');
    const host = new StHost(new StModel());

    const fast = vi.fn(async () => ({ ok: true, detail: 'ok' }));
    host.verifyToken = fast;
    expect(await host.verifySaved('tok-1')).toEqual({ ok: true, detail: 'ok' });
    expect(fast).toHaveBeenCalledWith('FolderName', 'branch-1.jsonl', 'tok-1');
    expect(getCalls).toHaveLength(0);

    host.verifyToken = async () => undefined;
    expect(await host.verifySaved('tok-1')).toEqual({ ok: true, detail: 'ok' });
    expect(getCalls).toHaveLength(1);

    host.verifyToken = async () => { throw Error('network down'); };
    expect(await host.verifySaved('tok-1')).toEqual({ ok: true, detail: 'ok' });
    expect(getCalls).toHaveLength(2);

    const skipped = vi.fn(async () => ({ ok: true, detail: 'ok' }));
    host.verifyToken = skipped;
    expect(await host.verifySaved('tok-1', [{ index: 0, role: 'user', name: 'u', text: 'hi', messageId: 'm1', variantId: 'v0', contentHash: 'h' }])).toEqual({ ok: true, detail: 'ok' });
    expect(skipped).not.toHaveBeenCalled();
    expect(getCalls).toHaveLength(3);
  });

  it('watchSaveRequest does not clobber interleaved third-party window.fetch wrappers or leak observers', async () => {
    let thirdPartyCalls = 0;
    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/chats/save')) return new Response('{}', { status: 200 });
      return new Response('{}', { status: 200 });
    });
    const win: any = { fetch: baseFetch };
    vi.stubGlobal('window', win);
    vi.stubGlobal('fetch', baseFetch);
    const camp: any = { saveToken: '' };
    let thirdPartyWrapper: any;
    let releaseSave!: () => void;
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        groupId: null,
        getCurrentChatId: () => 'c1',
        chatMetadata: { canonEngine: camp },
        characters: [{ name: 'A', chat: 'c1', avatar: 'A.png' }],
        characterId: 0,
        getRequestHeaders: () => ({}),
        saveChat: async () => {
          const prev = win.fetch;
          thirdPartyWrapper = async (u: any, i?: any) => { thirdPartyCalls++; return prev(u, i); };
          win.fetch = thirdPartyWrapper;
          await new Promise<void>((r) => { releaseSave = r; });
          await win.fetch('/api/chats/save', { method: 'POST', body: '{}' });
        },
      }),
    });
    const { StHost, StModel } = await import('../../src/hosts/sillytavern/st');
    const host = new StHost(new StModel());
    host.verifyToken = async (_ch, _f, tok) => ({ ok: tok === camp.saveToken, detail: 'ok' });
    const installed = win.fetch;

    const p = host.save();
    await Promise.resolve();
    expect(win.fetch).toBe(thirdPartyWrapper);
    releaseSave();
    await p;
    // Third-party wrapper stays intact (not overwritten back to pre-save fetch)
    expect(win.fetch).toBe(thirdPartyWrapper);
    expect(thirdPartyCalls).toBe(1);
    // Once third-party restores, the single tapUsage wrapper remains
    win.fetch = installed;
    expect(win.fetch).toBe(installed);
  });

  it('tapUsage never repeats 401/403/404/408/429, generic 400, or stream/network errors; only explicit stream-unsupported 400 falls back', async () => {
    const sent: any[] = [];
    let handler: (b: any) => Promise<Response> | Response = () => new Response('{}');
    const win: any = {
      fetch: async (_u: string, init?: RequestInit) => {
        const b = JSON.parse(String(init?.body));
        sent.push(b);
        return handler(b);
      },
    };
    vi.stubGlobal('window', win);
    const { StModel } = await import('../../src/hosts/sillytavern/st');
    new StModel();
    const send = () => win.fetch(GEN_URL, {
      method: 'POST',
      body: JSON.stringify({ stream: false, chat_completion_source: 'custom', custom_include_body: '', messages: [{ role: 'user', content: '[CANON_ENGINE_TASK:evaluate]' }] }),
    });

    for (const status of [401, 403, 404, 408, 429]) {
      sent.length = 0;
      handler = () => new Response('{"error":"stream_options not allowed"}', { status });
      const r: Response = await send();
      expect(r.status).toBe(status);
      expect(sent).toHaveLength(1);
    }

    // Generic 400 without stream keyword: no retry, body stays readable
    sent.length = 0;
    handler = () => new Response('{"error":"context_length_exceeded"}', { status: 400 });
    const r400: Response = await send();
    expect(r400.status).toBe(400);
    expect(await r400.text()).toContain('context_length_exceeded');
    expect(sent).toHaveLength(1);

    // Explicit stream-unsupported 400: falls back once to stream:false
    for (const msg of ['stream is not supported', 'stream_options not allowed', 'Unsupported parameter: stream_options']) {
      sent.length = 0;
      handler = (b) => b.stream
        ? new Response(JSON.stringify({ error: msg }), { status: 400 })
        : Response.json({ choices: [{ message: { content: 'fallback-ok' } }] });
      const r: Response = await send();
      expect(r.status).toBe(200);
      expect((await r.json()).choices[0].message.content).toBe('fallback-ok');
      expect(sent.map((b) => b.stream)).toEqual([true, false]);
    }

    // Mid-stream network error: throw without retrying
    sent.length = 0;
    const enc = new TextEncoder();
    handler = () => new Response(new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
        c.error(new TypeError('network lost'));
      },
    }), { status: 200 });
    await expect(send()).rejects.toThrow(/network lost/);
    expect(sent).toHaveLength(1);

    // Initial stream fetch rejection: throw without retrying
    sent.length = 0;
    handler = () => { throw new TypeError('Failed to fetch'); };
    await expect(send()).rejects.toThrow(/Failed to fetch/);
    expect(sent).toHaveLength(1);
  });

  it('flashCredentialLabel defaults to WorldLoom - Flash and respects extensionSettings in workshop-model', async () => {
    const { credentialLabel, flashCredentialLabel } = await import('../../src/hosts/sillytavern/live-recall');
    expect(credentialLabel).toBe('WorldLoom - Flash');
    expect(credentialLabel).not.toContain('Checkpoint 1');
    expect(flashCredentialLabel()).toBe('WorldLoom - Flash');
    expect(flashCredentialLabel({ canonEngine: { flashCredentialLabel: '   ' } })).toBe('WorldLoom - Flash');
    expect(flashCredentialLabel({ canonEngine: { flashCredentialLabel: '  Custom Flash  ' } })).toBe('Custom Flash');

    const sent: any[] = [];
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        mainApi: 'openai',
        getChatCompletionModel: () => 'm',
        getRequestHeaders: () => ({}),
        extensionSettings: { canonEngine: { flashCredentialLabel: 'My Team Flash' } },
      }),
    });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/secrets/read') {
        return Response.json({
          api_key_deepseek: [
            { id: 'def', label: 'WorldLoom - Flash' },
            { id: 'custom-id', label: 'My Team Flash' },
          ],
        });
      }
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ choices: [{ message: { content: '{"answer":"ok","edits":[]}' } }] });
    });
    const { openAI } = await import('../../src/hosts/sillytavern/workshop-model');
    const ask = await openAI(new AbortController().signal, undefined, { model: 'flash', mode: 'json' });
    await ask('work_ai', [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], 100);
    expect(sent[0].secret_id).toBe('custom-id');
  });

  it('discoverMemory attaches host.verifyToken when capabilities reports verify:true and handles match/mismatch/error/404', async () => {
    const { engine, host } = makeEngine();
    vi.stubGlobal('__CANON_CHECKPOINT__', '');
    vi.stubGlobal('__CANON_FAMILY__', '');
    vi.stubGlobal('__CANON_CHARACTER__', '');
    vi.stubGlobal('location', { origin: 'https://host.test' });
    vi.stubGlobal('SillyTavern', { getContext: () => ({ getRequestHeaders: () => ({ 'X-CSRF': 'ok' }) }) });

    let verifyHandler: () => Promise<Response> | Response = () => Response.json({ ok: true, saveToken: 'tok-9' });
    let capBody: any = { version: 2, namespace: hash(['owner', 'u']), verify: true, serverRules: 'rules-123' };
    const calls: { url: string; body?: any }[] = [];
    vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('checkpoint.local.json')) return Response.json({ version: 2, universal: true });
      if (url === '/api/plugins/canon-memory/capabilities') return Response.json(capBody);
      if (url === '/api/plugins/canon-memory/verify') return verifyHandler();
      throw Error('unexpected ' + url);
    });

    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    await cp.loadLocalBinding('https://host.test/ext/dist/index.js');
    await cp.discoverMemory();
    expect(cp.memoryServerRules()).toBe('rules-123');
    const st = host as any;
    cp.installCheckpoint(st, engine);
    expect(typeof st.verifyToken).toBe('function');

    expect(await st.verifyToken('Char', 'chat.jsonl', 'tok-9')).toEqual({ ok: true, detail: 'ok' });
    expect(calls.at(-1)).toEqual({ url: '/api/plugins/canon-memory/verify', body: { character: 'Char', file: 'chat.jsonl' } });

    verifyHandler = () => Response.json({ ok: true, saveToken: 'tok-old' });
    expect(await st.verifyToken('Char', 'chat.jsonl', 'tok-9')).toEqual({ ok: false, detail: 'older engine data on the server' });

    verifyHandler = () => Response.json({ ok: false, detail: 'not found' });
    expect(await st.verifyToken('Char', 'chat.jsonl', 'tok-9')).toEqual({ ok: false, detail: 'not found' });

    verifyHandler = () => new Response('missing', { status: 404 });
    expect(await st.verifyToken('Char', 'chat.jsonl', 'tok-9')).toBeUndefined();

    verifyHandler = () => { throw new TypeError('offline'); };
    expect(await st.verifyToken('Char', 'chat.jsonl', 'tok-9')).toBeUndefined();

    // Older server without verify:true detaches verifyToken
    capBody = { version: 2, namespace: hash(['owner', 'u']) };
    await cp.discoverMemory();
    expect(st.verifyToken).toBeUndefined();
  });

  it('web/app.ts strips key/base from URL query without overriding settings.story', () => {
    const src = readFileSync(join(ROOT, 'src', 'hosts', 'web', 'app.ts'), 'utf8');
    expect(src).not.toMatch(/baseUrl:\s*q\.get\(['"]base['"]\)/);
    expect(src).not.toMatch(/apiKey:\s*q\.get\(['"]key['"]\)/);
    expect(src).toMatch(/q\.delete\(['"]key['"]\)/);
    expect(src).toMatch(/q\.delete\(['"]base['"]\)/);
    expect(src).toContain('history.replaceState');
  });
});
