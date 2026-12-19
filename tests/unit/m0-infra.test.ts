import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '../../src/core';

const poolCalls: any[] = [];
vi.mock('pg', () => ({
  default: {
    Pool: class FakePool {
      opts: any;
      constructor(opts: any) {
        this.opts = opts;
        poolCalls.push(opts);
      }
      on() { return this; }
      async end() {}
    },
  },
}));

const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

function makeFakeSyncDb() {
  const heads = new Map<string, { rev: number; holder: string | null; expires: number | null; pending: Record<string, string>; progress: Record<string, unknown> }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const jobs = new Map<string, { state: any; plan: string | null }>();
  let activeConnections = 0;
  let inTransaction = false;

  const hKey = (owner: string, space: string) => `${owner}\0${space}`;
  const pKey = (owner: string, space: string, name: string) => `${owner}\0${space}\0${name}`;

  const query = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q === 'BEGIN') { inTransaction = true; return { rows: [], rowCount: 0 }; }
    if (q === 'COMMIT' || q === 'ROLLBACK') { inTransaction = false; return { rows: [], rowCount: 0 }; }
    if (q.includes('FROM pg_namespace') || q.startsWith('CREATE SCHEMA')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (q.startsWith('CREATE TABLE')) return { rows: [], rowCount: 0 };
    if (q.startsWith('INSERT INTO ce.sync_head')) {
      const [owner, space] = params;
      if (!heads.has(hKey(owner, space))) {
        heads.set(hKey(owner, space), { rev: 0, holder: null, expires: null, pending: {}, progress: {} });
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR SHARE')) {
      const [owner] = params;
      const h = heads.get(hKey(owner, 'user'));
      return { rows: h ? [{ rev: String(h.rev) }] : [], rowCount: h ? 1 : 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
      const [owner, space] = params;
      const h = heads.get(hKey(owner, space))!;
      const now = Date.now();
      const busy = Boolean(h.holder?.startsWith('job:') || (h.expires && h.expires > now));
      const seconds = h.expires ? Math.max(0, Math.ceil((h.expires - now) / 1000)) : 0;
      return {
        rows: [{ rev: String(h.rev), holder: h.holder, busy, seconds, pending: structuredClone(h.pending), progress: structuredClone(h.progress) }],
        rowCount: 1,
      };
    }
    if (q.startsWith('INSERT INTO ce.sync_part')) {
      const [owner, space, json] = params;
      for (const r of JSON.parse(json)) {
        parts.set(pKey(owner, space, r.name), { name: r.name, body: r.body, digest: r.digest });
      }
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('DELETE FROM ce.sync_part')) {
      const [owner, space, names] = params;
      for (const n of names) parts.delete(pKey(owner, space, n));
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT name,body FROM ce.sync_part')) {
      const [owner, space, names] = params;
      const rows: any[] = [];
      for (const [k, v] of parts.entries()) {
        if (!k.startsWith(`${owner}\0${space}\0`)) continue;
        if (names ? names.includes(v.name) : v.name.startsWith('cache.') || v.name.startsWith('scout.')) {
          rows.push({ name: v.name, body: v.body });
        }
      }
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=$3,expires=clock_timestamp()')) {
      const [owner, space, holder, progress, pending] = params;
      const h = heads.get(hKey(owner, space))!;
      h.holder = holder;
      h.expires = Date.now() + 90_000;
      if (progress) h.progress = progress;
      if (pending) h.pending = structuredClone(pending);
      if (q.includes('rev=rev+1')) h.rev++;
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET rev=rev+1,pending=$3,progress=$4')) {
      const [owner, space, pending, progress] = params;
      const h = heads.get(hKey(owner, space))!;
      h.rev++;
      h.pending = structuredClone(pending);
      h.progress = progress;
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=NULL,expires=NULL,rev=rev+1')) {
      const [owner, space, progress] = params;
      const h = heads.get(hKey(owner, space))!;
      h.holder = null;
      h.expires = null;
      h.rev++;
      h.progress = progress;
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET expires=')) {
      const [owner, space] = params;
      heads.get(hKey(owner, space))!.expires = Date.now() + 90_000;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET pending=$3,expires=')) {
      const [owner, space, pending] = params;
      const h = heads.get(hKey(owner, space))!;
      h.pending = structuredClone(pending);
      h.expires = Date.now() + 90_000;
      return { rows: [], rowCount: 1 };
    }
    if (q.includes("to_regclass('ce.atlas_job')")) {
      return { rows: [{ tbl: 'ce.atlas_job' }], rowCount: 1 };
    }
    if (q.startsWith('SELECT state') && q.includes('FROM ce.atlas_job')) {
      const [owner, space] = params;
      const j = jobs.get(hKey(owner, space));
      return { rows: j ? [{ state: structuredClone(j.state), ...(q.includes(',plan') ? { plan: j.plan } : {}) }] : [], rowCount: j ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO ce.atlas_job')) {
      const [owner, space, state, plan] = params;
      jobs.set(hKey(owner, space), { state: structuredClone(state), plan });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.atlas_job')) {
      const [owner, space, state, drop] = params;
      const j = jobs.get(hKey(owner, space))!;
      j.state = structuredClone(state);
      if (drop) j.plan = null;
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL in fake DB: ${q}`);
  };

  return {
    heads,
    parts,
    jobs,
    query,
    get stats() { return { activeConnections, inTransaction }; },
    async connect() {
      activeConnections++;
      let released = false;
      return {
        query,
        release() {
          if (!released) {
            released = true;
            activeConnections--;
          }
        },
      };
    },
  };
}

function mockRes() {
  const r: any = { statusCode: 200, headers: {}, body: undefined };
  r.set = (k: string, v: string) => { r.headers[k] = v; return r; };
  r.status = (n: number) => { r.statusCode = n; return r; };
  r.sendStatus = (n: number) => { r.statusCode = n; return r; };
  r.json = (d: any) => { r.body = d; return r; };
  return r;
}

describe('M0 infra fixes', () => {
  let dir: string;
  beforeEach(() => {
    poolCalls.length = 0;
    dir = mkdtempSync(join(tmpdir(), 'ce-m0-infra-'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('sync.mjs connection whitelist & credential regex', () => {
    it('allows string connection in recall prefs and rejects non-primitive objects/arrays', async () => {
      const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
      const db = makeFakeSyncDb();
      const scope = 'a'.repeat(64);
      const ok = await syncOperation(db, 'owner', {
        space: 'user',
        action: 'patch',
        rev: '0',
        changes: [{ name: `recall.${scope}`, value: { enabled: true, maxCalls: 2, connection: 'slot-uuid-123' } }],
      });
      expect(ok.rev).toBe('1');

      await expect(syncOperation(db, 'owner', {
        space: 'user',
        action: 'patch',
        rev: '1',
        changes: [{ name: `recall.${scope}`, value: { enabled: true, connection: { id: 'bad' } } }],
      })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });

      await expect(syncOperation(db, 'owner', {
        space: 'user',
        action: 'patch',
        rev: '1',
        changes: [{ name: `recall.${scope}`, value: { enabled: true, connection: ['bad'] } }],
      })).rejects.toMatchObject({ publicCode: 'invalid', status: 400 });
    });

    it('rejects newly added secret prefixes (AIza, AKIA, eyJ, gsk_, ghp_, xai-, xoxb-)', async () => {
      const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
      const db = makeFakeSyncDb();
      const samples = [
        'AIza' + 'A'.repeat(35),
        'AKIA' + 'IOSFODNN7EXAMPLE',
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV',
        'gsk_' + 'a'.repeat(24),
        'ghp_' + 'b'.repeat(24),
        'xai-' + 'c'.repeat(24),
        'xoxb-1234567890-abcdef',
      ];
      for (const secret of samples) {
        await expect(syncOperation(db, 'owner', {
          space: 'user',
          action: 'patch',
          rev: '0',
          changes: [{ name: 'atlas.global', value: { 'prefix-extract': `use ${secret} here` } }],
        })).rejects.toMatchObject({ publicCode: 'credential', status: 400 });
      }
      // Harmless lowercase/non-matching text still passes.
      const clean = await syncOperation(db, 'owner', {
        space: 'user',
        action: 'patch',
        rev: '0',
        changes: [{ name: 'atlas.global', value: { 'prefix-extract': 'normal aiza akia eyj note' } }],
      });
      expect(clean.rev).toBe('1');
    });
  });

  describe('index.mjs readFirstLine, makePool, info, /verify, /capabilities', () => {
    it('readFirstLine reads only up to first newline without scanning multi-MB remainder and handles UTF-8/CRLF/no-LF', async () => {
      const { readFirstLine } = await import('../../server/canon-memory/index.mjs');
      const big = join(dir, 'big.jsonl');
      const header = JSON.stringify({ chat_metadata: { canonEngine: { saveToken: 'tok-1' } } });
      writeFileSync(big, header + '\n' + 'x'.repeat(2 * 1024 * 1024), 'utf8');
      expect(await readFirstLine(big)).toBe(header);

      // UTF-8 multi-byte chars crossing 64 KB chunk boundary + CRLF.
      const utf8 = join(dir, 'utf8.jsonl');
      const line = '测'.repeat(22_000) + 'END'; // 66,003 bytes
      writeFileSync(utf8, line + '\r\nsecond-line', 'utf8');
      expect(await readFirstLine(utf8)).toBe(line);

      // Single line without trailing newline.
      const single = join(dir, 'single.jsonl');
      writeFileSync(single, '{"ok":true}', 'utf8');
      expect(await readFirstLine(single)).toBe('{"ok":true}');

      // Respects maxBytes guard.
      await expect(readFirstLine(big, 16)).rejects.toThrow('header too large');
    });

    it('makePool uses updated pool size/timeouts and info warns against dropping DB', async () => {
      const { makePool, info } = await import('../../server/canon-memory/index.mjs');
      makePool();
      expect(poolCalls[0]).toMatchObject({
        max: 6,
        connectionTimeoutMillis: 3000,
        statement_timeout: 15000,
      });
      expect(info.description).toMatch(/world_atlas/i);
      expect(info.description).toMatch(/sync_part/i);
      expect(info.description).toMatch(/do not drop/i);
    });

    it('POST /verify enforces auth, path safety, single-file/family scope, and returns only saveToken', async () => {
      const { registerVerify } = await import('../../server/canon-memory/index.mjs');
      const chats = join(dir, 'chats');
      mkdirSync(join(chats, 'Hero'), { recursive: true });
      mkdirSync(join(chats, 'Other'), { recursive: true });
      writeFileSync(
        join(chats, 'Hero', 'chat1.jsonl'),
        JSON.stringify({ secretHeader: 'never-leak', chat_metadata: { canonEngine: { saveToken: 'sv_123', ledgerRecords: ['secret'] } } }) + '\n{"mes":"private"}\n',
        'utf8',
      );
      writeFileSync(join(chats, 'Hero', 'no-engine.jsonl'), JSON.stringify({ chat_metadata: {} }) + '\n', 'utf8');
      writeFileSync(join(chats, 'Hero', 'no-token.jsonl'), JSON.stringify({ chat_metadata: { canonEngine: { enabled: true } } }) + '\n', 'utf8');
      writeFileSync(join(chats, 'Other', 'chat2.jsonl'), JSON.stringify({ chat_metadata: { canonEngine: { saveToken: 'sv_other' } } }) + '\n', 'utf8');
      const outside = join(dir, 'outside.jsonl');
      writeFileSync(outside, JSON.stringify({ chat_metadata: { canonEngine: { saveToken: 'sv_out' } } }) + '\n', 'utf8');

      let handler: any;
      const config = { owner: 'alice', universal: true, scope: '1'.repeat(64) };
      registerVerify({ post: (p: string, fn: any) => { if (p === '/verify') handler = fn; } }, config);

      const call = async (body: any, handle = 'alice') => {
        const res = mockRes();
        await handler({ user: { profile: { handle }, directories: { chats } }, body }, res);
        return res;
      };

      expect((await call({ character: 'Hero', file: 'chat1.jsonl' }, 'bob')).statusCode).toBe(403);
      for (const bad of ['../outside.jsonl', '..\\outside.jsonl', 'C:chat1.jsonl', 'chat1.txt']) {
        expect((await call({ character: 'Hero', file: bad })).statusCode).toBe(403);
      }
      expect((await call({ character: '../Hero', file: 'chat1.jsonl' })).statusCode).toBe(403);

      // Symlink escape rejected when OS permits creating symlinks.
      const linkPath = join(chats, 'Hero', 'escape.jsonl');
      let linked = false;
      try { symlinkSync(outside, linkPath); linked = true; } catch { /* unprivileged Windows host */ }
      if (linked) expect((await call({ character: 'Hero', file: 'escape.jsonl' })).statusCode).toBe(403);

      const ok = await call({ character: 'Hero', file: 'chat1.jsonl' });
      expect(ok.statusCode).toBe(200);
      expect(ok.body).toEqual({ ok: true, saveToken: 'sv_123' });
      expect(Object.keys(ok.body).sort()).toEqual(['ok', 'saveToken']);

      const noTok = await call({ character: 'Hero', file: 'no-token.jsonl' });
      expect(noTok.statusCode).toBe(200);
      expect(noTok.body).toEqual({ ok: true, saveToken: null });

      const noEng = await call({ character: 'Hero', file: 'no-engine.jsonl' });
      expect(noEng.statusCode).toBe(200);
      expect(noEng.body.ok).toBe(false);
      expect(noEng.body.detail).toBeTruthy();

      const missing = await call({ character: 'Hero', file: 'missing.jsonl' });
      expect(missing.statusCode).toBe(200);
      expect(missing.body.ok).toBe(false);

      // Strict non-universal mode blocks other files.
      let strictHandler: any;
      registerVerify(
        { post: (p: string, fn: any) => { if (p === '/verify') strictHandler = fn; } },
        { owner: 'alice', universal: false, character: 'Hero', file: 'chat1.jsonl', scope: '1'.repeat(64) },
      );
      const rOther = mockRes();
      await strictHandler({ user: { profile: { handle: 'alice' }, directories: { chats } }, body: { character: 'Other', file: 'chat2.jsonl' } }, rOther);
      expect(rOther.statusCode).toBe(403);
    });

    it('POST /capabilities exposes verify:true and serverRules from __CANON_SERVER_RULES__', async () => {
      const expectedRules = 'deadbeef'.repeat(8);
      vi.stubGlobal('__CANON_SERVER_RULES__', expectedRules);
      vi.doMock('node:fs/promises', async () => {
        const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
        return {
          ...actual,
          readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
            ? JSON.stringify({ owner: 'alice', universal: true, scope: '1'.repeat(64) })
            : actual.readFile(p, enc),
        };
      });
      try {
        const { init, exit } = await import('../../server/canon-memory/index.mjs');
        const handlers: Record<string, any> = {};
        await init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
        try {
          expect(typeof handlers['/verify']).toBe('function');
          const res = mockRes();
          await handlers['/capabilities']({ user: { profile: { handle: 'alice' }, directories: { chats: dir } } }, res);
          expect(res.statusCode).toBe(200);
          expect(res.body).toEqual({
            version: 2,
            namespace: hash(['owner', 'alice']),
            verify: true,
            serverRules: expectedRules,
            dbMode: 'unix',
          });
        } finally {
          await exit();
        }
      } finally {
        vi.doUnmock('node:fs/promises');
      }
    });
  });

  describe('jobs.mjs resolves models() outside the DB lock/transaction', () => {
    it('releases DB connection before calling models() on both start and resume', async () => {
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const db = makeFakeSyncDb();
      const space = 'b'.repeat(64);
      const unitBody = '港口发生了一件大事。';
      const unitHash = hash(['第一章', ['港口'], unitBody]);
      const routeFp = hash(['deepseek', 'deepseek-flash', null, null, null]);
      const plan = {
        title: 'Test',
        kind: 'read',
        settings: {
          counts: { extract: 1, review: 1, scout: 1 },
          policy: { calls: 5, rpm: 0, usd: 0, retries: 0, split: false, timeout: 5 },
          merge: 1,
          reviewChars: 4000,
          channels: {
            extract: { isolated: true, prefix: '', tools: false, effort: 'off' },
            review: { isolated: true, prefix: '', tools: false, effort: 'off' },
          },
          fill: false,
          refresh: false,
          failedOnly: false,
          output: 0,
          audit: 0,
        },
        batches: [[{ hash: unitHash, body: unitBody, keys: ['港口'], lane: '历史任务', refs: [{ book: 'B', uid: '1', title: '第一章', part: 1 }] }]],
        peers: [{ hash: unitHash }],
        routes: {
          '历史任务': { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
          review: { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
        },
      };

      const observed: { activeConnections: number; inTransaction: boolean; pinned: any }[] = [];
      const models = vi.fn(async (_user: any, routes: any, pinned: any) => {
        observed.push({ ...db.stats, pinned });
        const senders = Object.fromEntries(Object.keys(routes).map((k) => [k, async () => {
          throw new Error('stop-in-test');
        }]));
        return { pins: { '历史任务': 'pin1', review: 'pin2' }, senders };
      });

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, db, { owner: 'alice' }, models);
      const user = { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } };
      const call = async (body: any) => {
        const res = mockRes();
        await routes['/jobs']({ user, body }, res);
        return res;
      };

      const jobId = 'job_' + '1'.repeat(24);
      const started = await call({ action: 'start', space, id: jobId, rev: '0', plan });
      expect(started.statusCode).toBe(200);
      expect(observed).toHaveLength(1);
      expect(observed[0]).toEqual({ activeConnections: 0, inTransaction: false, pinned: null });

      // Idempotent duplicate start must not call models() again.
      const dup = await call({ action: 'start', space, id: jobId, rev: '0', plan });
      expect(dup.statusCode).toBe(200);
      expect(models).toHaveBeenCalledTimes(1);

      // Wait for worker to naturally transition to paused (preserving plan) after simulated failure.
      let jobRow = db.jobs.get(`alice\0${space}`)!;
      for (let i = 0; i < 40 && jobRow.state.phase !== 'paused'; i++) {
        await new Promise((r) => setTimeout(r, 20));
        jobRow = db.jobs.get(`alice\0${space}`)!;
      }
      expect(jobRow.state.phase).toBe('paused');
      expect(jobRow.plan).toBeTruthy();
      const head = db.heads.get(`alice\0${space}`)!;
      const pendingKeys = Object.keys(head.pending);
      expect(pendingKeys.length).toBeGreaterThan(0);

      const resumed = await call({ action: 'resume', space, id: jobId, epoch: jobRow.state.epoch, confirm: pendingKeys });
      expect(resumed.statusCode).toBe(200);
      expect(observed).toHaveLength(2);
      expect(observed[1]).toEqual({ activeConnections: 0, inTransaction: false, pinned: { '历史任务': 'pin1', review: 'pin2' } });

      await shutdown();
    });
  });

  describe('job-models.mjs prompt fidelity, flashCredentialLabel, and 32 MB cap', () => {
    it('modelRequest keeps URLs, paths and token prose intact while stripping task markers', async () => {
      const { modelRequest } = await import('../../server/canon-memory/job-models.mjs');
      const content = '[CANON_ENGINE_TASK:extract]Visit https://example.com/a?x=1 and C:\\Users\\demo\\note.txt with token: silver-coin';
      const req = modelRequest(
        'extract',
        { source: 'deepseek', model: 'deepseek-flash' },
        { channels: { extract: { effort: 'off', prefix: '', tools: false } }, output: 0, audit: 0 },
        [{ role: 'system', content: 'sys' }, { role: 'user', content }],
      );
      expect(req.messages[1].content).toBe('Visit https://example.com/a?x=1 and C:\\Users\\demo\\note.txt with token: silver-coin');
    });

    it('lukerModels uses configurable flashCredentialLabel (defaulting to WorldLoom - Flash) and enforces 32 MB reply limit', async () => {
      const { lukerModels } = await import('../../server/canon-memory/job-models.mjs');
      const fp = hash(['deepseek', 'deepseek-flash', null, null, null]);
      const routes = { extract: { id: 'flash', source: 'deepseek', model: 'deepseek-flash', fingerprint: fp } };

      let labels = [{ id: 'k-old', label: 'Canon Engine - Checkpoint 1 - Flash 1214', active: true }];
      let emitPlan: (emit: (e: any) => void, signal: AbortSignal) => Promise<void> = async (emit) => {
        emit({ kind: 'head', data: { status: 200 } });
        emit({ kind: 'chunk', data: Buffer.from(JSON.stringify({ ok: true })) });
        emit({ kind: 'end' });
      };

      const loader = async (file: string) => {
        if (file === 'endpoints/secrets.js') {
          return {
            SECRET_KEYS: { DEEPSEEK: 'api_key_deepseek' },
            SecretManager: class { getSecretState() { return { api_key_deepseek: labels }; } },
          };
        }
        if (file === 'luker-dispatch/context.js') {
          return {
            createDispatchContext: ({ abortController, onEmit }: any) => ({
              abortController,
              onEmit,
              secrets: { read: () => 'fake-secret' },
              fetch: async () => ({}),
            }),
          };
        }
        if (file === 'endpoints/backends/chat-completions.js') {
          return {
            selectChatCompletionDispatch: () => async (ctx: any) => emitPlan(ctx.onEmit, ctx.abortController.signal),
          };
        }
        throw new Error(`unexpected host import ${file}`);
      };

      const user = { directories: { root: dir } };
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ extension_settings: {} }), 'utf8');

      // Old hardcoded label is rejected when flashCredentialLabel is not configured.
      await expect(lukerModels(user, routes, null, loader)).rejects.toMatchObject({ publicCode: 'model', status: 409 });

      // Default 'WorldLoom - Flash' succeeds.
      labels = [{ id: 'k-def', label: 'WorldLoom - Flash', active: true }];
      const { senders } = (await lukerModels(user, routes, null, loader)) as { senders: Record<string, any> };
      const ok = await senders.extract({ messages: [] }, new AbortController());
      expect(ok).toEqual({ status: 200, data: { ok: true } });

      // Custom flashCredentialLabel succeeds.
      labels = [{ id: 'k-cus', label: 'My Custom Flash', active: true }];
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ extension_settings: { canonEngine: { flashCredentialLabel: 'My Custom Flash' } } }), 'utf8');
      const custom = (await lukerModels(user, routes, null, loader)) as { senders: Record<string, any> };
      expect(await custom.senders.extract({ messages: [] }, new AbortController())).toEqual({ status: 200, data: { ok: true } });

      // Exceeding 32 MB aborts controller and rejects.
      const chunk16 = Buffer.alloc(16 * 1024 * 1024, 0x61);
      emitPlan = async (emit) => {
        emit({ kind: 'head', data: { status: 200 } });
        emit({ kind: 'chunk', data: chunk16 });
        emit({ kind: 'chunk', data: chunk16 });
        emit({ kind: 'chunk', data: Buffer.from('x') });
        emit({ kind: 'end' });
      };
      const ac = new AbortController();
      await expect(senders.extract({ messages: [] }, ac)).rejects.toThrow(/32 MB/);
      expect(ac.signal.aborted).toBe(true);
    });
  });

  describe('atlas-sync.ts isolates 408/499/empty/bad-JSON faults', () => {
    it('pauses and does not settle ticket on HTTP 408, 499, missing response, or invalid JSON', async () => {
      const { AtlasSync } = await import('../../src/hosts/sillytavern/atlas-sync');
      const { AtlasRun, Pause } = await import('../../src/hosts/sillytavern/atlas-run');
      const unitHash = sha256('u1');

      const runCase = async (message: string) => {
        const patched: { settled: string[] }[] = [];
        const prefs: any = {
          rev: '1', blocked: false, pending: [], conflicts: [], unsafe: [],
          call: vi.fn(async () => ({ rev: '1' })),
        };
        const card: any = {
          rev: '1', blocked: false, pending: [], conflicts: [], unsafe: [],
          manifest: { rev: '1', busy: false, seconds: 0, pending: [], progress: {}, parts: [] },
          call: vi.fn(async (action: string) => action === 'claim' ? { token: 'tok', pending: [] } : { rev: '1', busy: false, seconds: 0, pending: [], progress: {}, parts: [] }),
          patch: vi.fn(async (_rows: any, _tok: any, settled: string[]) => { patched.push({ settled }); }),
        };
        const sync = new AtlasSync(prefs, card);
        const run = new AtlasRun({ calls: 5, rpm: 0, usd: 0, retries: 0, split: false, timeout: 10 }, new AbortController().signal, { extract: 1, review: 1, scout: 1 });
        await sync.begin('read', 1, [unitHash], new AbortController().signal);
        let caught: unknown;
        try {
          await sync.send('extract', Object.assign(() => {}, { units: [unitHash] }), run, async () => {
            throw new Error(message);
          });
        } catch (e) {
          caught = e;
        }
        await sync.save({ [`failed.${unitHash}`]: message }, 'extract', [unitHash], 1);
        await sync.end();
        return { caught, settled: patched.flatMap((p) => p.settled), isPause: caught instanceof Pause };
      };

      for (const msg of ['解析专线 HTTP 408', '解析专线 HTTP 499', '解析专线未收到服务响应', '解析专线未收到有效 JSON，请检查连接和登录状态']) {
        const res = await runCase(msg);
        expect(res.isPause, msg).toBe(true);
        expect(res.settled, msg).toEqual([]);
      }

      // Definite 400 error is NOT treated as uncertain fault and still settles.
      const definite = await runCase('解析专线 HTTP 400');
      expect(definite.isPause).toBe(false);
      expect(definite.settled).toEqual([`extract:${unitHash}`]);
    });
  });

  describe('scripts/build.mjs defines __CANON_SERVER_RULES__', () => {
    it('keeps __CANON_ASSET_RULES__ and injects __CANON_SERVER_RULES__ across all targets', async () => {
      const { readFileSync } = await import('node:fs');
      const src = readFileSync(join(process.cwd(), 'scripts', 'build.mjs'), 'utf8');
      expect(src).toContain('__CANON_ASSET_RULES__');
      expect(src).toContain('__CANON_SERVER_RULES__');
      for (const f of [
        'src/core/runtime/assets.ts',
        'src/hosts/sillytavern/atlas-original.ts',
        'src/hosts/sillytavern/atlas-chronology.ts',
        'src/hosts/sillytavern/atlas-sequence.ts',
        'src/core/runtime/story-class.ts',
      ]) {
        expect(src).toContain(f);
      }
      expect(src.match(/define:\s*rules/g)?.length).toBeGreaterThanOrEqual(2);
      expect(src).toContain('define:{...define,...rules}');
    });
  });
});
