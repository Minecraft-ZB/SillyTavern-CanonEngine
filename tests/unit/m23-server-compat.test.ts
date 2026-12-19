import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatOnlyWorld } from '../../src/hosts/sillytavern/world-draft';

const poolInstances: any[] = [];
const poolConfigs: any[] = [];
let nextPoolDb: any = null;

vi.mock('pg', () => ({
  default: {
    Pool: class FakePool {
      opts: any;
      listeners: Record<string, ((...args: any[]) => void)[]> = {};
      _db: any;
      constructor(opts: any) {
        this.opts = opts;
        this._db = nextPoolDb;
        poolConfigs.push(opts);
        poolInstances.push(this);
      }
      on(ev: string, fn: (...args: any[]) => void) {
        (this.listeners[ev] ||= []).push(fn);
        return this;
      }
      emit(ev: string, ...args: any[]) {
        for (const fn of this.listeners[ev] || []) fn(...args);
      }
      async query(sql: string, params?: any[]) {
        if (this._db) return this._db.query(sql, params);
        return { rows: [], rowCount: 0 };
      }
      async connect() {
        if (this._db) return this._db.connect();
        return { query: async () => ({ rows: [], rowCount: 0 }), release() {} };
      }
      async end() {}
    },
  },
}));

const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

function mockRes() {
  const r: any = { statusCode: 200, headers: {}, body: undefined };
  r.set = (k: string, v: string) => { r.headers[k] = v; return r; };
  r.status = (n: number) => { r.statusCode = n; return r; };
  r.sendStatus = (n: number) => { r.statusCode = n; return r; };
  r.json = (d: any) => { r.body = d; return r; };
  return r;
}

function makeCompatDb(opts: { schemaExists: boolean; forbidCreateSchema?: boolean }) {
  let schemaPresent = opts.schemaExists;
  const sqlLog: string[] = [];
  const heads = new Map<string, { rev: number; holder: string | null; expires: number | null; pending: Record<string, string>; progress: Record<string, unknown> }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const jobs = new Map<string, { state: any; plan: string | null }>();
  const atlases = new Map<string, { owner: string; card: string; digest: string; body: string; updated: number }>();
  const events = new Map<string, { id: string; seq: number; source: string; body: string; keys: string[] }[]>();
  const assets = new Map<string, { id: string; kind: string; body: string }[]>();
  let seq = 0;

  const hKey = (o: string, s: string) => `${o}\0${s}`;

  const query = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    sqlLog.push(q);

    if (q.includes('FROM pg_namespace') && q.includes("'ce'")) {
      return { rows: schemaPresent ? [{ '?column?': 1 }] : [], rowCount: schemaPresent ? 1 : 0 };
    }
    if (q.startsWith('CREATE SCHEMA')) {
      if (opts.forbidCreateSchema) {
        throw Object.assign(new Error('permission denied for database canon_memory'), { code: '42501' });
      }
      schemaPresent = true;
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('CREATE TABLE') || q.startsWith('CREATE INDEX')) {
      if (!schemaPresent) {
        throw Object.assign(new Error('schema "ce" does not exist'), { code: '3F000' });
      }
      return { rows: [], rowCount: 0 };
    }
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK' || q.startsWith('SELECT pg_advisory_xact_lock')) {
      return { rows: [], rowCount: 0 };
    }

    // checkpoint_event & checkpoint_asset (for /search)
    if (q.startsWith('SELECT id,seq,source,body,keys FROM ce.checkpoint_event')) {
      const rows = (events.get(params[0]) || []).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('DELETE FROM ce.checkpoint_event')) {
      events.set(params[0], []);
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('INSERT INTO ce.checkpoint_event')) {
      events.set(params[0], JSON.parse(params[1]));
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('SELECT id,kind,body FROM ce.checkpoint_asset')) {
      const rows = (assets.get(params[0]) || []).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('DELETE FROM ce.checkpoint_asset')) {
      assets.set(params[0], []);
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('INSERT INTO ce.checkpoint_asset')) {
      assets.set(params[0], JSON.parse(params[1]));
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('SELECT id FROM ce.checkpoint_event WHERE scope=$1 AND keys')) {
      const [scope, terms] = params;
      const termSet = new Set(terms);
      const matched = (events.get(scope) || [])
        .filter((r) => r.keys.some((k) => termSet.has(k)))
        .sort((a, b) => (b.seq - a.seq) || (a.id < b.id ? -1 : 1))
        .map((r) => ({ id: r.id }));
      return { rows: matched, rowCount: matched.length };
    }

    // ce.world_atlas
    if (q.startsWith('SELECT body, digest FROM ce.world_atlas')) {
      const [owner, card] = params;
      const rows = [...atlases.values()]
        .filter((r) => r.owner === owner && r.card === card)
        .sort((a, b) => (b.updated - a.updated) || a.digest.localeCompare(b.digest));
      return { rows: rows.length ? [{ body: rows[0].body, digest: rows[0].digest }] : [], rowCount: rows.length ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO ce.world_atlas')) {
      const [owner, card, digest, body] = params;
      atlases.set(`${owner}\0${card}\0${digest}`, { owner, card, digest, body, updated: ++seq });
      return { rows: [], rowCount: 1 };
    }

    // ce.sync_head / ce.sync_part / ce.atlas_job
    if (q.startsWith('INSERT INTO ce.sync_head')) {
      const [owner, space] = params;
      if (!heads.has(hKey(owner, space))) {
        heads.set(hKey(owner, space), { rev: 0, holder: null, expires: null, pending: {}, progress: {} });
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR SHARE')) {
      const h = heads.get(hKey(params[0], 'user'));
      return { rows: h ? [{ rev: String(h.rev) }] : [], rowCount: h ? 1 : 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
      const h = heads.get(hKey(params[0], params[1]))!;
      return {
        rows: [{ rev: String(h.rev), holder: h.holder, busy: false, seconds: 0, pending: { ...h.pending }, progress: { ...h.progress } }],
        rowCount: 1,
      };
    }
    if (q.startsWith('SELECT name,digest,octet_length(body) AS bytes FROM ce.sync_part')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT j.owner,j.space FROM ce.atlas_job j') || q.startsWith('SELECT h.owner,h.space FROM ce.sync_head h')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT space,state FROM ce.atlas_job')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT state') && q.includes('FROM ce.atlas_job')) {
      const j = jobs.get(hKey(params[0], params[1]));
      return { rows: j ? [{ state: structuredClone(j.state) }] : [], rowCount: j ? 1 : 0 };
    }
    if (q.includes("to_regclass('ce.atlas_job')")) {
      return { rows: [{ tbl: 'ce.atlas_job' }], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL in compat fake DB: ${q}`);
  };

  return {
    sqlLog,
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

function makeMinimalPlan() {
  const unitBody = '码头仓库在清晨开启。';
  const unitHash = hash(['第一章', ['码头'], unitBody]);
  const routeFp = hash(['deepseek', 'deepseek-flash', null, null, null]);
  return {
    title: 'Compat Plan',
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
    batches: [[{ hash: unitHash, body: unitBody, keys: ['码头'], lane: '历史任务', refs: [{ book: 'B', uid: '1', title: '第一章', part: 1 }] }]],
    peers: [{ hash: unitHash }],
    routes: {
      '历史任务': { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
      review: { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
    },
  };
}

function writeValidChat(chatsDir: string, character: string, file: string, owner = 'default-user') {
  const charDir = join(chatsDir, character);
  mkdirSync(charDir, { recursive: true });
  const chatId = file.replace(/\.jsonl$/i, '');
  const sessionId = 'sess_compat_1';
  const branchId = 'br_compat_1';
  const packHash = 'p'.repeat(64);
  const canonEngine = {
    enabled: true,
    sessionId,
    branchId,
    packHash,
    chatId,
    revision: 3,
    saveToken: 'sv_compat_ok',
    ledgerRecords: [],
  };
  writeFileSync(join(charDir, file), JSON.stringify({ chat_metadata: { canonEngine } }) + '\n', 'utf8');
  const digest = hash([chatId, sessionId, branchId, packHash]);
  const scope = hash(['chat-v2', hash(['owner', owner]), character, digest]);
  return { scope, canonEngine };
}

describe('M23 server cross-platform compatibility', () => {
  let dir: string;
  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'CANON_MEMORY_DATABASE_URL',
    'CANON_MEMORY_PG_HOST',
    'CANON_MEMORY_PG_PORT',
    'CANON_MEMORY_PG_USER',
    'CANON_MEMORY_PG_PASSWORD',
    'CANON_MEMORY_PG_DATABASE',
    'CANON_MEMORY_PG_SSL',
    'CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED',
  ];

  beforeEach(() => {
    poolInstances.length = 0;
    poolConfigs.length = 0;
    nextPoolDb = null;
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    dir = mkdtempSync(join(tmpdir(), 'ce-m23-compat-'));
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.doUnmock('node:fs/promises');
    vi.resetModules();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('Cross-platform path helpers (win32 & linux)', () => {
    it('handles Windows drive-letter casing, NTFS dir casing, slashes, and trailing root slashes while blocking traversal/prefix/cross-drive', async () => {
      const { normalizeForCompare, isWithinRoot, sameCanonicalPath } = await import('../../server/canon-memory/index.mjs');

      expect(normalizeForCompare('G:\\Chats', 'win32')).toBe('g:\\chats');
      expect(normalizeForCompare('g:/chats/Alice/chat.jsonl', 'win32')).toBe('g:\\chats\\alice\\chat.jsonl');

      // Valid Windows paths across case/slash variations
      expect(isWithinRoot('G:\\Chats', 'g:\\chats\\Alice\\chat.jsonl', 'win32')).toBe(true);
      expect(isWithinRoot('G:\\Chats\\', 'G:/CHATS/alice/Chat.JSONL', 'win32')).toBe(true);
      expect(isWithinRoot('G:\\', 'g:\\Alice\\chat.jsonl', 'win32')).toBe(true);
      expect(sameCanonicalPath('G:\\Chats\\Alice\\chat.jsonl', 'g:\\chats\\alice\\chat.jsonl', 'win32')).toBe(true);
      expect(sameCanonicalPath('G:/Chats/Alice/chat.jsonl', 'g:\\CHATS\\Alice\\chat.jsonl', 'win32')).toBe(true);

      // Strict security rejections on Windows
      expect(isWithinRoot('G:\\Chats', 'G:\\Chats', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\', 'G:\\', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'G:\\Chats\\..\\Outside\\chat.jsonl', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'G:\\Chats\\Alice\\..\\..\\Outside\\chat.jsonl', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'G:\\ChatsEvil\\Alice\\chat.jsonl', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'G:\\Chats2\\chat.jsonl', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'C:\\Chats\\Alice\\chat.jsonl', 'win32')).toBe(false);
      expect(isWithinRoot('G:\\Chats', 'G:\\Chats\\Alice\\bad\0.jsonl', 'win32')).toBe(false);
      expect(sameCanonicalPath('G:\\Chats\\Alice\\chat.jsonl', 'G:\\Chats\\Alice\\other.jsonl', 'win32')).toBe(false);
      expect(sameCanonicalPath('G:\\Chats\\Alice\\chat.jsonl', 'G:\\Outside\\chat.jsonl', 'win32')).toBe(false);
      expect(sameCanonicalPath('', '', 'win32')).toBe(false);
    });

    it('enforces case-sensitive POSIX containment and blocks traversal/sibling-prefix escapes on linux', async () => {
      const { normalizeForCompare, isWithinRoot, sameCanonicalPath } = await import('../../server/canon-memory/index.mjs');

      expect(normalizeForCompare('/srv/chats', 'linux')).toBe('/srv/chats');
      expect(isWithinRoot('/srv/chats', '/srv/chats/Alice/chat.jsonl', 'linux')).toBe(true);
      expect(isWithinRoot('/srv/chats/', '/srv/chats/Alice/chat.jsonl', 'linux')).toBe(true);
      expect(isWithinRoot('/', '/Alice/chat.jsonl', 'linux')).toBe(true);
      expect(sameCanonicalPath('/srv/chats/Alice/chat.jsonl', '/srv/chats/Alice/chat.jsonl', 'linux')).toBe(true);

      // Case-sensitivity & traversal / prefix-trap rejections on POSIX
      expect(isWithinRoot('/srv/chats', '/srv/Chats/Alice/chat.jsonl', 'linux')).toBe(false);
      expect(sameCanonicalPath('/srv/chats/Alice/chat.jsonl', '/srv/chats/alice/chat.jsonl', 'linux')).toBe(false);
      expect(isWithinRoot('/srv/chats', '/srv/chats', 'linux')).toBe(false);
      expect(isWithinRoot('/', '/', 'linux')).toBe(false);
      expect(isWithinRoot('/srv/chats', '/srv/chats/../outside.jsonl', 'linux')).toBe(false);
      expect(isWithinRoot('/srv/chats', '/srv/chatsEvil/Alice/chat.jsonl', 'linux')).toBe(false);
      expect(isWithinRoot('/srv/chats', '/etc/passwd', 'linux')).toBe(false);
    });

    it('accepts Windows realpath drive-case difference in /verify & search while rejecting escaping symlinks', async () => {
      const chats = join(dir, 'Chats');
      const { scope } = writeValidChat(chats, 'Alice', 'chat1.jsonl', 'default-user');
      const outside = join(dir, 'outside.jsonl');
      writeFileSync(outside, JSON.stringify({ chat_metadata: { canonEngine: { saveToken: 'sv_escape' } } }) + '\n', 'utf8');

      const { registerVerify, search } = await import('../../server/canon-memory/index.mjs');
      let verifyHandler: any;
      const config = { owner: 'default-user', universal: true };
      registerVerify({ post: (p: string, fn: any) => { if (p === '/verify') verifyHandler = fn; } }, config);

      // Flip drive letter casing on Windows (or keep path on Linux)
      const altChats = process.platform === 'win32'
        ? chats[0].toLowerCase() + chats.slice(1)
        : chats;

      const resOk = mockRes();
      await verifyHandler(
        { user: { handle: 'default-user', directories: { chats: altChats } }, body: { character: 'Alice', file: 'chat1.jsonl' } },
        resOk,
      );
      expect(resOk.statusCode).toBe(200);
      expect(resOk.body).toEqual({ ok: true, saveToken: 'sv_compat_ok' });

      const db = makeCompatDb({ schemaExists: true });
      const searchRes = await search(db, config, altChats, ['港口'], { scope, character: 'Alice', file: 'chat1.jsonl' });
      expect(searchRes.scope).toBe(scope);
      expect(searchRes.revision).toBe(3);

      // Real symlink escape when OS allows creating symlinks
      const escapeLink = join(chats, 'Alice', 'escape.jsonl');
      let linked = false;
      try { symlinkSync(outside, escapeLink); linked = true; } catch { /* unprivileged Windows host */ }
      if (linked) {
        const resEsc = mockRes();
        await verifyHandler(
          { user: { handle: 'default-user', directories: { chats } }, body: { character: 'Alice', file: 'escape.jsonl' } },
          resEsc,
        );
        expect(resEsc.statusCode).toBe(403);
      }

      // Deterministic symlink-escape test via mocked realpath (works even without Windows symlink privilege)
      vi.resetModules();
      vi.doMock('node:fs/promises', async () => {
        const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
        return {
          ...actual,
          realpath: async (p: any) => {
            const s = String(p);
            if (s.endsWith('sym-escape.jsonl')) return outside;
            return actual.realpath(p);
          },
        };
      });
      const mocked = await import('../../server/canon-memory/index.mjs');
      let verifyMocked: any;
      mocked.registerVerify({ post: (p: string, fn: any) => { if (p === '/verify') verifyMocked = fn; } }, config);
      const resSym = mockRes();
      await verifyMocked(
        { user: { handle: 'default-user', directories: { chats } }, body: { character: 'Alice', file: 'sym-escape.jsonl' } },
        resSym,
      );
      expect(resSym.statusCode).toBe(403);
      await expect(
        mocked.search(db, config, chats, [], { scope, character: 'Alice', file: 'sym-escape.jsonl' }),
      ).rejects.toThrow('scope');
    });
  });

  describe('ownerOf(req) & owner enforcement across all routes', () => {
    it('supports stock ST default-user, multi-user profile.handle, and rejects empty/mismatched owners with 403', async () => {
      const { ownerOf, init, exit } = await import('../../server/canon-memory/index.mjs');

      expect(ownerOf({ user: { profile: { handle: 'alice' } } })).toBe('alice');
      expect(ownerOf({ user: { profile: { handle: '  default-user  ' } } })).toBe('default-user');
      expect(ownerOf({ user: { handle: 'default-user' } })).toBe('default-user');
      expect(ownerOf({ user: { profile: { handle: '   ' }, handle: 'default-user' } })).toBe('default-user');
      expect(ownerOf({ user: { profile: { handle: '' } } })).toBe('');
      expect(ownerOf({ user: {} })).toBe('');
      expect(ownerOf(null)).toBe('');

      const chats = join(dir, 'chats');
      const { scope } = writeValidChat(chats, 'Alice', 'chat1.jsonl', 'default-user');
      nextPoolDb = makeCompatDb({ schemaExists: true });

      vi.resetModules();
      vi.doMock('node:fs/promises', async () => {
        const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
        return {
          ...actual,
          readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
            ? JSON.stringify({ owner: 'default-user', universal: true })
            : actual.readFile(p, enc),
        };
      });

      const mod = await import('../../server/canon-memory/index.mjs');
      const handlers: Record<string, any> = {};
      await mod.init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
      try {
        const card = 'a'.repeat(64);
        const validUsers = [
          { handle: 'default-user', directories: { chats, root: dir } },
          { profile: { handle: 'default-user' }, directories: { chats, root: dir } },
        ];
        for (const user of validUsers) {
          const rCap = mockRes();
          await handlers['/capabilities']({ user }, rCap);
          expect(rCap.statusCode).toBe(200);

          const rVer = mockRes();
          await handlers['/verify']({ user, body: { character: 'Alice', file: 'chat1.jsonl' } }, rVer);
          expect(rVer.statusCode).toBe(200);

          const rSearch = mockRes();
          await handlers['/search']({ user, body: { scope, character: 'Alice', file: 'chat1.jsonl', terms: [] } }, rSearch);
          expect(rSearch.statusCode).toBe(200);

          const rAtlas = mockRes();
          await handlers['/atlas']({ user, body: { action: 'read', card } }, rAtlas);
          expect(rAtlas.statusCode).toBe(200);

          const rSync = mockRes();
          await handlers['/sync']({ user, body: { space: card, action: 'list' } }, rSync);
          expect(rSync.statusCode).toBe(200);

          const rJobs = mockRes();
          await handlers['/jobs']({ user, body: { action: 'list' } }, rJobs);
          expect(rJobs.statusCode).toBe(200);
        }

        // Empty or mismatched owner must receive 403 on EVERY route
        const badUsers = [
          undefined,
          { directories: { chats, root: dir } },
          { profile: { handle: '   ' }, directories: { chats, root: dir } },
          { handle: 'someone-else', directories: { chats, root: dir } },
          { profile: { handle: 'someone-else' }, directories: { chats, root: dir } },
        ];
        const payloads: [string, any][] = [
          ['/capabilities', {}],
          ['/verify', { character: 'Alice', file: 'chat1.jsonl' }],
          ['/search', { scope, character: 'Alice', file: 'chat1.jsonl', terms: [] }],
          ['/atlas', { action: 'read', card }],
          ['/sync', { space: card, action: 'list' }],
          ['/jobs', { action: 'list' }],
        ];
        for (const badUser of badUsers) {
          for (const [route, body] of payloads) {
            const res = mockRes();
            await handlers[route]({ user: badUser, body }, res);
            expect(res.statusCode, `${route} for ${JSON.stringify(badUser)}`).toBe(403);
          }
        }
      } finally {
        await mod.exit();
      }
      // Keep unused import check satisfied
      expect(typeof init).toBe('function');
      expect(typeof exit).toBe('function');
    });
  });

  describe('makePool() & /capabilities sanitized dbMode with zero credential leaks', () => {
    it('preserves default Unix socket pool, warns safely on scope credentials, and never leaks secrets in warn/error/capabilities', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { makePool } = await import('../../server/canon-memory/index.mjs');

      // 1. Default zero-arg makePool() preserves Docker Luker Unix socket config
      const unixPool: any = makePool();
      expect(unixPool._canonDbMode).toBe('unix');
      expect(poolConfigs[0]).toMatchObject({
        host: '/run/canon-memory',
        user: 'ce_index',
        port: 5432,
        database: 'canon_memory',
        max: 6,
        connectionTimeoutMillis: 3000,
        statement_timeout: 15000,
        idle_in_transaction_session_timeout: 5000,
      });

      // 2. TCP + SSL via env URL
      const secretPass = 'VerySecretPass9988';
      const secretHost = 'private-pg.internal.invalid';
      const sslPool: any = makePool({}, {
        CANON_MEMORY_DATABASE_URL: `postgresql://secret_user:${secretPass}@${secretHost}:5432/canon_memory?sslmode=verify-full`,
      });
      expect(sslPool._canonDbMode).toBe('tcp+ssl');
      sslPool.emit('error', new Error(`connect ECONNREFUSED postgresql://secret_user:${secretPass}@${secretHost}:5432/canon_memory`));

      // 3. Plaintext password in scope.json emits warning WITHOUT echoing password or host
      const scopeSecret = 'ScopePlaintextSecret7766';
      makePool({ db: { host: '127.0.0.1', user: 'ce_index', database: 'canon_memory', password: scopeSecret } }, {});

      const allWarnings = warnSpy.mock.calls.flat().map(String).join('\n');
      expect(allWarnings).toContain('connection unavailable (tcp+ssl)');
      expect(allWarnings).not.toContain(secretPass);
      expect(allWarnings).not.toContain(secretHost);
      expect(allWarnings).not.toContain('secret_user');
      expect(allWarnings).not.toContain(scopeSecret);

      // 4. Invalid URL redacts credentials on throw
      expect(() => makePool({}, {
        CANON_MEMORY_DATABASE_URL: `http://bad_user:${secretPass}@${secretHost}/db`,
      })).toThrow();
      try {
        makePool({}, { CANON_MEMORY_DATABASE_URL: `http://bad_user:${secretPass}@${secretHost}/db` });
      } catch (e: any) {
        expect(String(e.message)).not.toContain(secretPass);
      }
    });

    it('reports sanitized dbMode (unix / tcp / tcp+ssl) on /capabilities with zero DB queries and zero credential fields', async () => {
      const cases: [string, Record<string, string>, 'unix' | 'tcp' | 'tcp+ssl'][] = [
        ['default-unix', {}, 'unix'],
        ['local-tcp', { CANON_MEMORY_DATABASE_URL: 'postgresql://u1:TopSecret1@127.0.0.1:5432/canon_memory?sslmode=disable' }, 'tcp'],
        ['cloud-tls', { CANON_MEMORY_DATABASE_URL: 'postgresql://u2:TopSecret2@neon.example.invalid:5432/canon_memory?sslmode=verify-full' }, 'tcp+ssl'],
      ];

      for (const [label, envPatch, expectedMode] of cases) {
        vi.resetModules();
        for (const k of envKeys) delete process.env[k];
        Object.assign(process.env, envPatch);

        const querySpy = vi.fn(async () => ({ rows: [], rowCount: 0 }));
        nextPoolDb = { query: querySpy, connect: async () => ({ query: querySpy, release() {} }) };

        vi.doMock('node:fs/promises', async () => {
          const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
          return {
            ...actual,
            readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
              ? JSON.stringify({ owner: 'default-user', universal: true })
              : actual.readFile(p, enc),
          };
        });

        const { init, exit } = await import('../../server/canon-memory/index.mjs');
        const handlers: Record<string, any> = {};
        await init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
        try {
          const queriesBefore = querySpy.mock.calls.length;
          const res = mockRes();
          await handlers['/capabilities'](
            { user: { handle: 'default-user', directories: { chats: dir } } },
            res,
          );
          expect(res.statusCode, label).toBe(200);
          expect(res.body.dbMode, label).toBe(expectedMode);
          expect(res.body.version, label).toBe(2);
          expect(res.body.verify, label).toBe(true);
          expect(Object.keys(res.body).sort(), label).toEqual(['dbMode', 'namespace', 'serverRules', 'verify', 'version']);
          // Zero DB roundtrip triggered by /capabilities
          expect(querySpy.mock.calls.length, label).toBe(queriesBefore);
          const raw = JSON.stringify(res.body);
          expect(raw).not.toContain('TopSecret');
          expect(raw).not.toContain('127.0.0.1');
          expect(raw).not.toContain('neon.example.invalid');
          expect(raw).not.toContain('postgresql://');
        } finally {
          await exit();
        }
      }
    });
  });

  describe('ensureSchema(pool) wired across all 4 DDL endpoints (/search, /atlas, /sync, /jobs)', () => {
    it('creates ce schema before table DDL on empty DB across all 4 endpoints', async () => {
      const chats = join(dir, 'chats');
      const { scope } = writeValidChat(chats, 'Alice', 'chat1.jsonl', 'default-user');
      const card = 'e'.repeat(64);
      const user = { handle: 'default-user', directories: { chats, root: dir } };

      // 1. /atlas on empty DB
      {
        const { registerAtlas } = await import('../../server/canon-memory/index.mjs');
        const db = makeCompatDb({ schemaExists: false });
        let handler: any;
        registerAtlas({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' });
        const res = mockRes();
        await handler({ user, body: { action: 'read', card } }, res);
        expect(res.statusCode).toBe(200);
        const idxNs = db.sqlLog.findIndex((s) => s.includes('pg_namespace'));
        const idxSchema = db.sqlLog.findIndex((s) => s.startsWith('CREATE SCHEMA IF NOT EXISTS ce'));
        const idxTable = db.sqlLog.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS ce.world_atlas'));
        expect(idxNs).toBeGreaterThanOrEqual(0);
        expect(idxSchema).toBeGreaterThan(idxNs);
        expect(idxTable).toBeGreaterThan(idxSchema);
      }

      // 2. /sync on empty DB
      {
        const { registerSync } = await import('../../server/canon-memory/sync.mjs');
        const db = makeCompatDb({ schemaExists: false });
        let handler: any;
        registerSync({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' }, true);
        const res = mockRes();
        await handler({ user, body: { space: card, action: 'list' } }, res);
        expect(res.statusCode).toBe(200);
        const idxNs = db.sqlLog.findIndex((s) => s.includes('pg_namespace'));
        const idxSchema = db.sqlLog.findIndex((s) => s.startsWith('CREATE SCHEMA IF NOT EXISTS ce'));
        const idxTable = db.sqlLog.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS ce.sync_head'));
        expect(idxNs).toBeGreaterThanOrEqual(0);
        expect(idxSchema).toBeGreaterThan(idxNs);
        expect(idxTable).toBeGreaterThan(idxSchema);
      }

      // 3. /jobs on empty DB
      {
        const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
        const db = makeCompatDb({ schemaExists: false });
        let handler: any;
        const shutdown = registerJobs({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' }, vi.fn());
        try {
          const res = mockRes();
          await handler({ user, body: { action: 'list' } }, res);
          expect(res.statusCode).toBe(200);
          const idxNs = db.sqlLog.findIndex((s) => s.includes('pg_namespace'));
          const idxSchema = db.sqlLog.findIndex((s) => s.startsWith('CREATE SCHEMA IF NOT EXISTS ce'));
          const idxTable = db.sqlLog.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS ce.atlas_job'));
          expect(idxNs).toBeGreaterThanOrEqual(0);
          expect(idxSchema).toBeGreaterThan(idxNs);
          expect(idxTable).toBeGreaterThan(idxSchema);
        } finally {
          await shutdown();
        }
      }

      // 4. /search on empty DB
      {
        vi.resetModules();
        const db = makeCompatDb({ schemaExists: false });
        nextPoolDb = db;
        vi.doMock('node:fs/promises', async () => {
          const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
          return {
            ...actual,
            readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
              ? JSON.stringify({ owner: 'default-user', universal: true })
              : actual.readFile(p, enc),
          };
        });
        const { init, exit } = await import('../../server/canon-memory/index.mjs');
        const handlers: Record<string, any> = {};
        await init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
        try {
          const res = mockRes();
          await handlers['/search']({ user, body: { scope, character: 'Alice', file: 'chat1.jsonl', terms: [] } }, res);
          expect(res.statusCode).toBe(200);
          const idxNs = db.sqlLog.findIndex((s) => s.includes('pg_namespace'));
          const idxSchema = db.sqlLog.findIndex((s) => s.startsWith('CREATE SCHEMA IF NOT EXISTS ce'));
          const idxTable = db.sqlLog.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS ce.checkpoint_event'));
          expect(idxNs).toBeGreaterThanOrEqual(0);
          expect(idxSchema).toBeGreaterThan(idxNs);
          expect(idxTable).toBeGreaterThan(idxSchema);
        } finally {
          await exit();
        }
      }
    });

    it('never calls CREATE SCHEMA on minimal-privilege Docker role where ce already exists (42501-safe across all 4 endpoints)', async () => {
      const chats = join(dir, 'chats');
      const { scope } = writeValidChat(chats, 'Alice', 'chat1.jsonl', 'default-user');
      const card = 'f'.repeat(64);
      const user = { handle: 'default-user', directories: { chats, root: dir } };

      // 1. /atlas
      {
        const { registerAtlas } = await import('../../server/canon-memory/index.mjs');
        const db = makeCompatDb({ schemaExists: true, forbidCreateSchema: true });
        let handler: any;
        registerAtlas({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' });
        const res = mockRes();
        await handler({ user, body: { action: 'read', card } }, res);
        expect(res.statusCode).toBe(200);
        expect(db.sqlLog.some((s) => s.startsWith('CREATE SCHEMA'))).toBe(false);
      }

      // 2. /sync
      {
        const { registerSync } = await import('../../server/canon-memory/sync.mjs');
        const db = makeCompatDb({ schemaExists: true, forbidCreateSchema: true });
        let handler: any;
        registerSync({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' }, true);
        const res = mockRes();
        await handler({ user, body: { space: card, action: 'list' } }, res);
        expect(res.statusCode).toBe(200);
        expect(db.sqlLog.some((s) => s.startsWith('CREATE SCHEMA'))).toBe(false);
      }

      // 3. /jobs
      {
        const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
        const db = makeCompatDb({ schemaExists: true, forbidCreateSchema: true });
        let handler: any;
        const shutdown = registerJobs({ post: (_p: string, fn: any) => { handler = fn; } }, db, { owner: 'default-user' }, vi.fn());
        try {
          const res = mockRes();
          await handler({ user, body: { action: 'list' } }, res);
          expect(res.statusCode).toBe(200);
          expect(db.sqlLog.some((s) => s.startsWith('CREATE SCHEMA'))).toBe(false);
        } finally {
          await shutdown();
        }
      }

      // 4. /search
      {
        vi.resetModules();
        const db = makeCompatDb({ schemaExists: true, forbidCreateSchema: true });
        nextPoolDb = db;
        vi.doMock('node:fs/promises', async () => {
          const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
          return {
            ...actual,
            readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
              ? JSON.stringify({ owner: 'default-user', universal: true })
              : actual.readFile(p, enc),
          };
        });
        const { init, exit } = await import('../../server/canon-memory/index.mjs');
        const handlers: Record<string, any> = {};
        await init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
        try {
          const res = mockRes();
          await handlers['/search']({ user, body: { scope, character: 'Alice', file: 'chat1.jsonl', terms: [] } }, res);
          expect(res.statusCode).toBe(200);
          expect(db.sqlLog.some((s) => s.startsWith('CREATE SCHEMA'))).toBe(false);
        } finally {
          await exit();
        }
      }
    });
  });

  describe('Stock SillyTavern graceful degradation (non-Luker host)', () => {
    it('classifies Windows/POSIX missing host module errors and missing SecretManager as 501 host_unsupported', async () => {
      const { isHostModuleMissing, lukerModels } = await import('../../server/canon-memory/job-models.mjs');

      expect(isHostModuleMissing({ code: 'ERR_MODULE_NOT_FOUND', message: '' })).toBe(true);
      expect(isHostModuleMissing({ code: 'ENOENT', message: '' })).toBe(true);
      expect(isHostModuleMissing({ code: 'ERR_INVALID_FILE_URL_PATH', message: '' })).toBe(true);
      expect(isHostModuleMissing({ code: 'ERR_UNSUPPORTED_ESM_URL_SCHEME', message: '' })).toBe(true);
      expect(isHostModuleMissing({ code: '', message: 'Cannot find module luker-dispatch/context.js' })).toBe(true);
      expect(isHostModuleMissing({ code: 'EACCES', message: 'unrelated permission error' })).toBe(false);

      const fp = hash(['deepseek', 'deepseek-flash', null, null, null]);
      const routes = { extract: { id: 'flash', source: 'deepseek', model: 'deepseek-flash', fingerprint: fp } };
      const user = { directories: { root: dir } };

      // 1. Windows ERR_INVALID_FILE_URL_PATH on luker-dispatch
      await expect(
        lukerModels(user, routes, null, async () => {
          throw Object.assign(new Error('File URL path must be absolute'), { code: 'ERR_INVALID_FILE_URL_PATH' });
        }),
      ).rejects.toMatchObject({ publicCode: 'host_unsupported', status: 501 });

      // 2. luker-dispatch exists, but stock ST endpoints/secrets.js lacks SecretManager
      await expect(
        lukerModels(user, routes, null, async (file: string) => {
          if (file === 'luker-dispatch/context.js') return { createDispatchContext: () => ({}) };
          if (file === 'endpoints/secrets.js') return { SECRET_KEYS: { DEEPSEEK: 'k' } };
          if (file === 'endpoints/backends/chat-completions.js') return { selectChatCompletionDispatch: () => () => {} };
          return {};
        }),
      ).rejects.toMatchObject({
        publicCode: 'host_unsupported',
        status: 501,
        publicMessage: expect.stringMatching(/网页端世界解析中心/),
      });
    });

    it('serves 200 OK on /capabilities, /verify, /search, /atlas, /sync while /jobs start returns clean 501 host_unsupported without crashing', async () => {
      const chats = join(dir, 'chats');
      const { scope } = writeValidChat(chats, 'Alice', 'chat1.jsonl', 'default-user');
      const card = '9'.repeat(64);
      const db = makeCompatDb({ schemaExists: false });
      nextPoolDb = db;
      process.env.CANON_MEMORY_DATABASE_URL = 'postgresql://ce_index:pass123@127.0.0.1:5432/canon_memory?sslmode=disable';

      vi.resetModules();
      vi.doMock('node:fs/promises', async () => {
        const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
        return {
          ...actual,
          readFile: async (p: any, enc?: any) => String(p).endsWith('scope.json')
            ? JSON.stringify({ owner: 'default-user', universal: true })
            : actual.readFile(p, enc),
        };
      });

      const { init, exit } = await import('../../server/canon-memory/index.mjs');
      const handlers: Record<string, any> = {};
      await init({ post: (p: string, fn: any) => { handlers[p] = fn; } });
      try {
        const user = { handle: 'default-user', directories: { chats, root: dir } };

        const rCap = mockRes();
        await handlers['/capabilities']({ user }, rCap);
        expect(rCap.statusCode).toBe(200);
        expect(rCap.body.dbMode).toBe('tcp');

        const rVer = mockRes();
        await handlers['/verify']({ user, body: { character: 'Alice', file: 'chat1.jsonl' } }, rVer);
        expect(rVer.statusCode).toBe(200);
        expect(rVer.body).toEqual({ ok: true, saveToken: 'sv_compat_ok' });

        const rSearch = mockRes();
        await handlers['/search']({ user, body: { scope, character: 'Alice', file: 'chat1.jsonl', terms: [] } }, rSearch);
        expect(rSearch.statusCode).toBe(200);

        const rAtlasSave = mockRes();
        await handlers['/atlas']({ user, body: { action: 'save', card, text: chatOnlyWorld() } }, rAtlasSave);
        expect(rAtlasSave.statusCode).toBe(200);

        const rAtlasRead = mockRes();
        await handlers['/atlas']({ user, body: { action: 'read', card } }, rAtlasRead);
        expect(rAtlasRead.statusCode).toBe(200);
        expect(rAtlasRead.body.text).toBe(chatOnlyWorld());

        const rSync = mockRes();
        await handlers['/sync']({ user, body: { space: card, action: 'list' } }, rSync);
        expect(rSync.statusCode).toBe(200);

        // /jobs start on stock ST (no ../../src/luker-dispatch/context.js) returns clean 501 host_unsupported
        const rJobStart = mockRes();
        await handlers['/jobs']({
          user,
          body: { action: 'start', space: card, id: 'job_' + 'a'.repeat(24), rev: '0', plan: makeMinimalPlan() },
        }, rJobStart);
        expect(rJobStart.statusCode).toBe(501);
        expect(rJobStart.body.error).toBe('host_unsupported');
        expect(rJobStart.body.message).toMatch(/原版 SillyTavern.*网页端世界解析中心/);

        // Server remains completely healthy after 501 host_unsupported
        const rCapAfter = mockRes();
        await handlers['/capabilities']({ user }, rCapAfter);
        expect(rCapAfter.statusCode).toBe(200);
        const rSyncAfter = mockRes();
        await handlers['/sync']({ user, body: { space: card, action: 'list' } }, rSyncAfter);
        expect(rSyncAfter.statusCode).toBe(200);
      } finally {
        await exit();
      }
    });
  });
});
