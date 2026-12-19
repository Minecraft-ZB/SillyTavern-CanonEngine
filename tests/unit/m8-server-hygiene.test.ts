import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './helpers';
import { Pause } from '../../src/hosts/sillytavern/atlas-run';
import { blankScene, chatOnlyWorld, emptyWorld, encodeWorld, timing } from '../../src/hosts/sillytavern/world-draft';

vi.mock('pg', () => ({
  default: {
    Pool: class FakePool {
      on() { return this; }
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

function makeFakeServerDb(opts: { hasAtlasJobTable?: boolean } = {}) {
  const hasAtlasJobTable = opts.hasAtlasJobTable ?? true;
  const heads = new Map<string, {
    rev: number;
    holder: string | null;
    expires: number | null;
    pending: Record<string, string>;
    progress: Record<string, unknown>;
  }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const jobs = new Map<string, { state: any; plan: string | null }>();
  const atlases = new Map<string, { owner: string; card: string; digest: string; body: string; updated: number }>();
  let clockSeq = 1;
  let atlasJobQueries = 0;

  const hKey = (owner: string, space: string) => `${owner}\0${space}`;
  const pKey = (owner: string, space: string, name: string) => `${owner}\0${space}\0${name}`;
  const aKey = (owner: string, card: string, digest: string) => `${owner}\0${card}\0${digest}`;

  // Simple per-connection transaction snapshot/rollback for accurate reserve rollback testing.
  let txSnapshots: {
    heads: typeof heads;
    parts: typeof parts;
    jobs: typeof jobs;
  } | null = null;
  let rollbacks = 0;

  const query = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q === 'BEGIN') {
      txSnapshots = {
        heads: structuredClone(heads),
        parts: structuredClone(parts),
        jobs: structuredClone(jobs),
      };
      return { rows: [], rowCount: 0 };
    }
    if (q === 'COMMIT') {
      txSnapshots = null;
      return { rows: [], rowCount: 0 };
    }
    if (q === 'ROLLBACK') {
      rollbacks++;
      if (txSnapshots) {
        heads.clear();
        for (const [k, v] of txSnapshots.heads) heads.set(k, v);
        parts.clear();
        for (const [k, v] of txSnapshots.parts) parts.set(k, v);
        jobs.clear();
        for (const [k, v] of txSnapshots.jobs) jobs.set(k, v);
        txSnapshots = null;
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('FROM pg_namespace') || q.startsWith('CREATE SCHEMA')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (q.startsWith('CREATE TABLE')) return { rows: [], rowCount: 0 };

    // sweep(): stale running/pausing/cancelling jobs by expired lease or different bootId
    if (q.startsWith('SELECT j.owner,j.space FROM ce.atlas_job j JOIN ce.sync_head h')) {
      const [currentBootId] = params;
      const now = Date.now();
      const rows: { owner: string; space: string }[] = [];
      for (const [k, j] of jobs.entries()) {
        const h = heads.get(k);
        if (!h) continue;
        const phase = j.state?.phase;
        if (!['running', 'pausing', 'cancelling'].includes(phase)) continue;
        const expired = h.expires == null || h.expires <= now;
        const differentBoot = (j.state?.bootId || '') !== currentBootId;
        if (expired || differentBoot) {
          const [owner, space] = k.split('\0');
          rows.push({ owner, space });
        }
      }
      return { rows, rowCount: rows.length };
    }

    // sweep(): orphan / terminal ghost job locks on ce.sync_head
    if (q.startsWith('SELECT h.owner,h.space FROM ce.sync_head h LEFT JOIN ce.atlas_job j')) {
      const live = new Set(['running', 'pausing', 'cancelling', 'paused']);
      const rows: { owner: string; space: string }[] = [];
      for (const [k, h] of heads.entries()) {
        if (!h.holder?.startsWith('job:')) continue;
        const j = jobs.get(k);
        if (!j || !live.has(j.state?.phase || '')) {
          const [owner, space] = k.split('\0');
          rows.push({ owner, space });
        }
      }
      return { rows, rowCount: rows.length };
    }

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
        rows: [{
          rev: String(h.rev),
          holder: h.holder,
          busy,
          seconds,
          pending: structuredClone(h.pending),
          progress: structuredClone(h.progress),
        }],
        rowCount: 1,
      };
    }
    if (q.startsWith('SELECT name,digest,octet_length(body) AS bytes FROM ce.sync_part')) {
      const [owner, space] = params;
      const rows: any[] = [];
      for (const [k, v] of parts.entries()) {
        if (k.startsWith(`${owner}\0${space}\0`)) {
          rows.push({ name: v.name, digest: v.digest, bytes: Buffer.byteLength(v.body) });
        }
      }
      return { rows, rowCount: rows.length };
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
    if (q.startsWith('UPDATE ce.sync_head SET holder=NULL,expires=NULL WHERE')) {
      const [owner, space] = params;
      const h = heads.get(hKey(owner, space))!;
      h.holder = null;
      h.expires = null;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=$3,expires=NULL WHERE')) {
      const [owner, space, holder] = params;
      const h = heads.get(hKey(owner, space))!;
      h.holder = holder;
      h.expires = null;
      return { rows: [], rowCount: 1 };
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
      return { rows: [{ tbl: hasAtlasJobTable ? 'ce.atlas_job' : null }], rowCount: 1 };
    }
    if (q.startsWith('SELECT space,state FROM ce.atlas_job')) {
      atlasJobQueries++;
      if (!hasAtlasJobTable) throw Object.assign(new Error('relation "ce.atlas_job" does not exist'), { code: '42P01' });
      const [owner] = params;
      const rows: { space: string; state: any }[] = [];
      for (const [k, j] of jobs.entries()) {
        const [o, sp] = k.split('\0');
        if (o === owner) rows.push({ space: sp, state: structuredClone(j.state) });
      }
      rows.sort((a, b) => (b.state?.updated || 0) - (a.state?.updated || 0));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('SELECT state') && q.includes('FROM ce.atlas_job')) {
      atlasJobQueries++;
      if (!hasAtlasJobTable) throw Object.assign(new Error('relation "ce.atlas_job" does not exist'), { code: '42P01' });
      const [owner, space] = params;
      const j = jobs.get(hKey(owner, space));
      return {
        rows: j ? [{ state: structuredClone(j.state), ...(q.includes(',plan') ? { plan: j.plan } : {}) }] : [],
        rowCount: j ? 1 : 0,
      };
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

    // ce.world_atlas queries
    if (q.startsWith('SELECT body, digest FROM ce.world_atlas')) {
      const [owner, card] = params;
      const matches = [...atlases.values()]
        .filter((r) => r.owner === owner && r.card === card)
        .sort((a, b) => (b.updated - a.updated) || a.digest.localeCompare(b.digest));
      return { rows: matches.length ? [{ body: matches[0].body, digest: matches[0].digest }] : [], rowCount: matches.length ? 1 : 0 };
    }
    if (q.startsWith('SELECT 1 FROM ce.world_atlas')) {
      const [owner, card, digest] = params;
      const exists = atlases.has(aKey(owner, card, digest));
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO ce.world_atlas')) {
      const [owner, card, digest, body] = params;
      atlases.set(aKey(owner, card, digest), { owner, card, digest, body, updated: ++clockSeq });
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in fake server DB: ${q}`);
  };

  return {
    heads,
    parts,
    jobs,
    atlases,
    get rollbacks() { return rollbacks; },
    get atlasJobQueries() { return atlasJobQueries; },
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

function makeUnit(n: number) {
  const title = `第 ${n} 章 · 港口记录`;
  const body = `港口记录 ${n}：人物 ${n} 在码头签署了协议。`;
  const keys = [`港口${n}`];
  const unitHash = hash([title, keys, body]);
  return {
    hash: unitHash,
    body,
    keys,
    lane: '历史任务',
    refs: [{ book: 'B', uid: String(n), title, part: 1 }],
  };
}

function makePlan(units: ReturnType<typeof makeUnit>[], policyOverrides: Record<string, unknown> = {}, countsOverrides: Record<string, number> = {}) {
  const routeFp = hash(['deepseek', 'deepseek-flash', null, null, null]);
  return {
    title: 'Hygiene Test Plan',
    kind: 'read',
    settings: {
      counts: { extract: 2, review: 1, scout: 1, ...countsOverrides },
      policy: { calls: 10, rpm: 0, usd: 0.005, retries: 0, split: false, timeout: 10, ...policyOverrides },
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
    batches: units.map((u) => [u]),
    peers: units.map((u) => ({ hash: u.hash })),
    routes: {
      '历史任务': { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
      review: { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: routeFp },
    },
  };
}

function makeSandboxPack(opts: { entities?: number; events?: number; hints?: number; note?: string }) {
  const d = emptyWorld();
  d.fresh = false;
  d.world.pack_id = 'ce_test_atlas_v1';
  d.world.title = '测试世界资料包';
  d.world.description = opts.note || '用于验证资料库防降级保护。';
  d.world.sandbox = { hints: [] };
  const entCount = opts.entities ?? 0;
  const evCount = opts.events ?? 0;
  d.world.coverage.end = { day: Math.max(30, evCount + 5), minute: 1439 };
  for (let i = 1; i <= entCount; i++) {
    d.world.entities.push({
      id: `person_${i}`,
      kind: 'person',
      name: `角色 ${i}`,
      aliases: [],
      static_description: `角色 ${i} 的基础设定。`,
      source_refs: ['author'],
    });
  }
  for (let i = 1; i <= evCount; i++) {
    const ev = blankScene('author');
    ev.id = `ev_${i}`;
    ev.title = `事件 ${i}`;
    ev.when = timing(i, '10:00');
    ev.summary = `第 ${i} 天发生了事件 ${i}。`;
    ev.entity_ids = entCount > 0 ? ['person_1'] : ['world'];
    ev.visibility = { mode: 'public', knower_ids: [] };
    d.world.events.push(ev);
  }
  const hintCount = opts.hints ?? 0;
  for (let i = 1; i <= hintCount; i++) {
    d.world.sandbox.hints.push({
      kind: 'rule',
      title: `规则 ${i}`,
      text: `规则内容 ${i}。`,
      condition: '',
      keys: [`规则${i}`],
      knowers: [],
      source_refs: ['author'],
    });
  }
  return encodeWorld(d);
}

describe('M8 server hygiene fixes (items 10-13)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ce-m8-hygiene-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('Item 10: budget/call limit pause never sets fault=true and preserves in-flight 200 OK replies', () => {
    it('commits in-flight 200 OK reply even after a competing reserve hits checkBudget() under call+USD cap', async () => {
      const { registerJobs, BudgetLimit } = await import('../../server/canon-memory/jobs.mjs');
      expect(new BudgetLimit()).toBeInstanceOf(Pause);
      expect(new BudgetLimit()).toMatchObject({ publicCode: 'budget', status: 409 });

      const db = makeFakeServerDb();
      const space = '1'.repeat(64);
      const u1 = makeUnit(1), u2 = makeUnit(2), u3 = makeUnit(3), u4 = makeUnit(4);
      // 4 units with extract=4, calls=3, usd=0.005:
      // u1 & u2 reserve and go in-flight; u4 hits enter() setting run.reason='已到本轮请求次数上限';
      // u1 returns 200 OK costing $0.01 (>= $0.005); u3 enters reserve() and hits checkBudget(s) directly!
      // Previously checkBudget() threw plain Error('budget') -> fault=true -> u2's 200 OK was dropped at commit()!
      const plan = makePlan([u1, u2, u3, u4], { calls: 3, usd: 0.005 }, { extract: 4, review: 1, scout: 1 });

      let releaseSecond!: () => void;
      const secondInFlight = new Promise<void>((r) => { releaseSecond = r; });
      let secondStartedResolve!: () => void;
      const secondStarted = new Promise<void>((r) => { secondStartedResolve = r; });
      let firstDoneResolve!: () => void;
      const firstDone = new Promise<void>((r) => { firstDoneResolve = r; });
      const sentTitles: string[] = [];

      const models = vi.fn(async (_user: any, routes: any) => {
        const senders = Object.fromEntries(Object.keys(routes).map((k) => [k, async (body: any) => {
          const rows = JSON.parse(body.messages.at(-1).content);
          const title = rows[0].title as string;
          sentTitles.push(title);
          if (title.includes('第 2 章')) {
            secondStartedResolve();
            await secondInFlight;
          }
          if (title.includes('第 1 章')) {
            queueMicrotask(() => firstDoneResolve());
          }
          return {
            status: 200,
            data: {
              choices: [{
                message: {
                  content: JSON.stringify({
                    entries: rows.map((r: any) => ({
                      id: r.id,
                      items: [{ kind: 'history', name: r.title, text: r.body, quote: r.body, result: '已签署协议' }],
                    })),
                  }),
                },
              }],
              usage: { prompt_tokens: 120, completion_tokens: 60 },
              cost: { usd: 0.01 },
            },
          };
        }]));
        return { pins: { '历史任务': 'p1', review: 'p2' }, senders };
      });

      // Concurrency cap 2 on deepseek-flash forces u3 to wait in accountPools until u1 completes
      // and charges $0.01 (>= $0.005) while run.reason is already '已到本轮请求次数上限', so u3
      // enters reserve() and deterministically triggers checkBudget(s) while u2 is still in-flight!
      const routes: Record<string, any> = {};
      const shutdown = registerJobs(
        { post: (p: string, fn: any) => { routes[p] = fn; } },
        db,
        { owner: 'alice', deepseekConcurrency: { 'deepseek-flash': 2 } },
        models,
      );
      const user = { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } };
      const call = async (body: any) => {
        const res = mockRes();
        await routes['/jobs']({ user, body }, res);
        return res;
      };

      const started = await call({ action: 'start', space, id: 'job_' + 'a'.repeat(24), rev: '0', plan });
      expect(started.statusCode).toBe(200);

      await Promise.all([secondStarted, firstDone]);
      // Give u3 time to wake from accountPools, enter reserve(), and hit BudgetLimit while u2 is still in-flight.
      await new Promise((r) => setTimeout(r, 40));

      // Now u2's already-paid HTTP 200 OK arrives!
      releaseSecond();

      // Wait until job reaches terminal 'limited' state.
      let jobRow = db.jobs.get(`alice\0${space}`)!;
      for (let i = 0; i < 80 && jobRow.state.phase !== 'limited'; i++) {
        await new Promise((r) => setTimeout(r, 20));
        jobRow = db.jobs.get(`alice\0${space}`)!;
      }

      expect(jobRow.state.phase).toBe('limited');
      expect(jobRow.state.message).not.toContain('保存进度失败');
      // Prove u3 genuinely entered reserve() and rolled back on BudgetLimit without triggering fault=true!
      expect(db.rollbacks).toBeGreaterThanOrEqual(1);
      expect(sentTitles).toHaveLength(2);
      // Both paid 200 OK results MUST be durably persisted in ce.sync_part!
      expect(db.parts.has(`alice\0${space}\0cache.${u1.hash}`)).toBe(true);
      expect(db.parts.has(`alice\0${space}\0cache.${u2.hash}`)).toBe(true);
      // No stranded pending quarantine keys!
      const head = db.heads.get(`alice\0${space}`)!;
      expect(Object.keys(head.pending)).toEqual([]);
      expect(head.holder).toBeNull();
      // Accurate accounting for BOTH paid replies!
      expect(jobRow.state.extracted).toBe(2);
      expect(jobRow.state.calls).toBe(2);
      expect(jobRow.state.spent).toBeCloseTo(0.02, 6);
      expect(jobRow.state.input).toBe(240);
      expect(jobRow.state.output).toBe(120);

      await shutdown();
    });

    it('commits 2nd in-flight 200 OK when 1st concurrent request trips USD budget, without dispatching new batches', async () => {
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const db = makeFakeServerDb();
      const space = '2'.repeat(64);
      const u1 = makeUnit(1), u2 = makeUnit(2), u3 = makeUnit(3);
      const plan = makePlan([u1, u2, u3], { calls: 10, usd: 0.005 }, { extract: 2, review: 1, scout: 1 });

      let releaseSecond!: () => void;
      const secondGate = new Promise<void>((r) => { releaseSecond = r; });
      let bothInFlightResolve!: () => void;
      const bothInFlight = new Promise<void>((r) => { bothInFlightResolve = r; });
      let inFlight = 0;
      let modelCalls = 0;

      const models = vi.fn(async (_user: any, routes: any) => {
        const senders = Object.fromEntries(Object.keys(routes).map((k) => [k, async (body: any) => {
          modelCalls++;
          const rows = JSON.parse(body.messages.at(-1).content);
          const title = rows[0].title as string;
          inFlight++;
          if (inFlight === 2) bothInFlightResolve();
          if (title.includes('第 2 章')) await secondGate;
          return {
            status: 200,
            data: {
              choices: [{
                message: {
                  content: JSON.stringify({
                    entries: rows.map((r: any) => ({
                      id: r.id,
                      items: [{ kind: 'history', name: r.title, text: r.body, quote: r.body, result: '已落库' }],
                    })),
                  }),
                },
              }],
              usage: { prompt_tokens: 100, completion_tokens: 40 },
              cost: { usd: title.includes('第 1 章') ? 0.006 : 0.007 },
            },
          };
        }]));
        return { pins: { '历史任务': 'p1', review: 'p2' }, senders };
      });

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, db, { owner: 'alice' }, models);
      const user = { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } };
      const call = async (body: any) => {
        const res = mockRes();
        await routes['/jobs']({ user, body }, res);
        return res;
      };

      expect((await call({ action: 'start', space, id: 'job_' + 'b'.repeat(24), rev: '0', plan })).statusCode).toBe(200);
      await bothInFlight;
      await new Promise((r) => setTimeout(r, 30));
      releaseSecond();

      let jobRow = db.jobs.get(`alice\0${space}`)!;
      for (let i = 0; i < 80 && jobRow.state.phase !== 'limited'; i++) {
        await new Promise((r) => setTimeout(r, 20));
        jobRow = db.jobs.get(`alice\0${space}`)!;
      }

      expect(modelCalls).toBe(2);
      expect(jobRow.state.phase).toBe('limited');
      expect(db.parts.has(`alice\0${space}\0cache.${u1.hash}`)).toBe(true);
      expect(db.parts.has(`alice\0${space}\0cache.${u2.hash}`)).toBe(true);
      expect(db.parts.has(`alice\0${space}\0cache.${u3.hash}`)).toBe(false);
      expect(Object.keys(db.heads.get(`alice\0${space}`)!.pending)).toEqual([]);
      expect(jobRow.state.spent).toBeCloseTo(0.013, 6);
      expect(jobRow.state.input).toBe(200);
      expect(jobRow.state.output).toBe(80);

      // Resuming a paused job that already hit budget still returns HTTP 409 { error: 'budget' }.
      const pausedSpace = '3'.repeat(64);
      db.heads.set(`alice\0${pausedSpace}`, { rev: 1, holder: 'job:paused-1', expires: null, pending: {}, progress: {} });
      db.jobs.set(`alice\0${pausedSpace}`, {
        state: { id: 'job_' + 'c'.repeat(24), epoch: 1, phase: 'paused', calls: 5, limit: 5, spent: 0, budget: 0, unknown: 0, pins: {} },
        plan: JSON.stringify(plan),
      });
      const resumeRes = await call({ action: 'resume', space: pausedSpace, id: 'job_' + 'c'.repeat(24), epoch: 1 });
      expect(resumeRes.statusCode).toBe(409);
      expect(resumeRes.body).toEqual({ error: 'budget' });

      await shutdown();
    });

    it('stays paused (keeps lock & pending warning) instead of releasing to limited when budget hits while another request lost its receipt', async () => {
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const db = makeFakeServerDb();
      const space = 'f'.repeat(64);
      const u1 = makeUnit(1), u2 = makeUnit(2);
      const plan = makePlan([u1, u2], { calls: 10, usd: 0.005 }, { extract: 2, review: 1, scout: 1 });

      let releaseDrop!: () => void;
      const dropGate = new Promise<void>((r) => { releaseDrop = r; });
      let bothInFlightResolve!: () => void;
      const bothInFlight = new Promise<void>((r) => { bothInFlightResolve = r; });
      let inFlight = 0;

      const models = vi.fn(async (_user: any, routes: any) => {
        const senders = Object.fromEntries(Object.keys(routes).map((k) => [k, async (body: any) => {
          const rows = JSON.parse(body.messages.at(-1).content);
          const title = rows[0].title as string;
          inFlight++;
          if (inFlight === 2) bothInFlightResolve();
          if (title.includes('第 2 章')) {
            await dropGate;
            throw new Error('simulated disconnect after send');
          }
          return {
            status: 200,
            data: {
              choices: [{
                message: {
                  content: JSON.stringify({
                    entries: rows.map((r: any) => ({
                      id: r.id,
                      items: [{ kind: 'history', name: r.title, text: r.body, quote: r.body, result: '已落库' }],
                    })),
                  }),
                },
              }],
              usage: { prompt_tokens: 100, completion_tokens: 40 },
              cost: { usd: 0.01 },
            },
          };
        }]));
        return { pins: { '历史任务': 'p1', review: 'p2' }, senders };
      });

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, db, { owner: 'alice' }, models);
      const user = { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } };
      const call = async (body: any) => {
        const res = mockRes();
        await routes['/jobs']({ user, body }, res);
        return res;
      };

      expect((await call({ action: 'start', space, id: 'job_' + 'f'.repeat(24), rev: '0', plan })).statusCode).toBe(200);
      await bothInFlight;
      await new Promise((r) => setTimeout(r, 30));
      releaseDrop();

      let jobRow = db.jobs.get(`alice\0${space}`)!;
      for (let i = 0; i < 80 && jobRow.state.phase === 'running'; i++) {
        await new Promise((r) => setTimeout(r, 20));
        jobRow = db.jobs.get(`alice\0${space}`)!;
      }

      // Must pause (NOT release to limited) because extract:u2 is unconfirmed in pending!
      expect(jobRow.state.phase).toBe('paused');
      expect(jobRow.state.message).toContain('有未核实的请求，未自动重发');
      expect(jobRow.plan).toBeTruthy();
      expect(db.parts.has(`alice\0${space}\0cache.${u1.hash}`)).toBe(true);
      const head = db.heads.get(`alice\0${space}`)!;
      expect(head.holder).toMatch(/^job:/);
      expect(Object.keys(head.pending)).toEqual([`extract:${u2.hash}`]);

      await shutdown();
    });
  });

  describe('Item 11: bootId fast-restart recovery and orphan/terminal ghost-lock cleanup', () => {
    it('recovers crashed running/cancelling jobs immediately on startup when bootId differs (without waiting 90s lease)', async () => {
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const db = makeFakeServerDb();
      const runningSpace = '4'.repeat(64);
      const cancellingSpace = '5'.repeat(64);
      const pausedSpace = '6'.repeat(64);

      // Simulate a crashed process 5s ago (85s remaining on 90s lease!)
      db.heads.set(`alice\0${runningSpace}`, {
        rev: 3,
        holder: 'job:dead-worker-1',
        expires: Date.now() + 85_000,
        pending: { [`extract:${'f'.repeat(64)}`]: 'job:dead-worker-1' },
        progress: { stage: 'read', total: 4, done: 1 },
      });
      db.jobs.set(`alice\0${runningSpace}`, {
        state: {
          id: 'job_' + '1'.repeat(24),
          epoch: 1,
          bootId: 'crashed-boot-old',
          phase: 'running',
          kind: 'read',
          total: 4,
          done: 1,
          active: { 1: { stage: 'extract', group: 'g1', at: Date.now(), model: 'm', units: 1 } },
          updated: Date.now(),
        },
        plan: '{"kind":"read"}',
      });

      db.heads.set(`alice\0${cancellingSpace}`, {
        rev: 2,
        holder: 'job:dead-worker-2',
        expires: Date.now() + 85_000,
        pending: {},
        progress: { stage: 'read', total: 2, done: 0 },
      });
      db.jobs.set(`alice\0${cancellingSpace}`, {
        state: {
          id: 'job_' + '2'.repeat(24),
          epoch: 1,
          bootId: 'crashed-boot-old',
          phase: 'cancelling',
          kind: 'read',
          total: 2,
          done: 0,
          active: {},
          updated: Date.now(),
        },
        plan: '{"kind":"read"}',
      });

      // Legitimate paused job MUST keep its job:% lock!
      db.heads.set(`alice\0${pausedSpace}`, {
        rev: 4,
        holder: 'job:legit-paused',
        expires: null,
        pending: {},
        progress: { stage: 'read', total: 4, done: 2 },
      });
      db.jobs.set(`alice\0${pausedSpace}`, {
        state: {
          id: 'job_' + '3'.repeat(24),
          epoch: 2,
          phase: 'paused',
          kind: 'read',
          total: 4,
          done: 2,
          active: {},
          updated: Date.now(),
        },
        plan: '{"kind":"read"}',
      });

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, db, { owner: 'alice' }, vi.fn());
      const user = { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } };
      const call = async (body: any) => {
        const res = mockRes();
        await routes['/jobs']({ user, body }, res);
        return res;
      };

      // Immediately check status (zero wait for 90s lease expiry!).
      const stRunning = await call({ action: 'status', space: runningSpace });
      expect(stRunning.statusCode).toBe(200);
      expect(stRunning.body.job.phase).toBe('paused');
      expect(stRunning.body.job.epoch).toBe(2);
      expect(stRunning.body.job.active).toEqual({});
      expect(stRunning.body.job.message).toContain('服务器上次中断');
      expect(stRunning.body.job.bootId).toBeUndefined();
      // Old worker fenced with a fresh job:% token and pending preserved for confirmation.
      const recoveredHead = db.heads.get(`alice\0${runningSpace}`)!;
      expect(recoveredHead.holder).toMatch(/^job:/);
      expect(recoveredHead.holder).not.toBe('job:dead-worker-1');
      expect(recoveredHead.expires).toBeNull();
      expect(stRunning.body.pending).toEqual([`extract:${'f'.repeat(64)}`]);

      // Cancelling crashed job transitions to cancelled and releases holder immediately!
      const stCancel = await call({ action: 'status', space: cancellingSpace });
      expect(stCancel.statusCode).toBe(200);
      expect(stCancel.body.job.phase).toBe('cancelled');
      expect(db.heads.get(`alice\0${cancellingSpace}`)!.holder).toBeNull();
      expect(db.jobs.get(`alice\0${cancellingSpace}`)!.plan).toBeNull();

      // Legitimate paused job lock remains intact!
      expect(db.heads.get(`alice\0${pausedSpace}`)!.holder).toBe('job:legit-paused');

      // Starting a new job on this process stores bootId in DB (hidden from API summary) and stays running on status.
      let releaseLive!: () => void;
      const liveGate = new Promise<void>((r) => { releaseLive = r; });
      const liveSpace = 'e'.repeat(64);
      const liveUnit = makeUnit(1);
      const liveModels = vi.fn(async (_u: any, r: any) => ({
        pins: { '历史任务': 'p1', review: 'p2' },
        senders: Object.fromEntries(Object.keys(r).map((k) => [k, async () => {
          await liveGate;
          throw new Error('stop');
        }])),
      }));
      const routes2: Record<string, any> = {};
      const shutdown2 = registerJobs({ post: (p: string, fn: any) => { routes2[p] = fn; } }, db, { owner: 'alice' }, liveModels);
      const call2 = async (body: any) => {
        const res = mockRes();
        await routes2['/jobs']({ user, body }, res);
        return res;
      };
      const liveStart = await call2({ action: 'start', space: liveSpace, id: 'job_' + 'e'.repeat(24), rev: '0', plan: makePlan([liveUnit]) });
      expect(liveStart.statusCode).toBe(200);
      expect(liveStart.body.job.bootId).toBeUndefined();
      expect(typeof db.jobs.get(`alice\0${liveSpace}`)!.state.bootId).toBe('string');
      const liveStatus = await call2({ action: 'status', space: liveSpace });
      expect(liveStatus.body.job.phase).toBe('running');
      releaseLive();
      await shutdown2();

      await shutdown();
    });

    it('auto-releases orphan and terminal job:% ghost locks in both syncOperation() and sweep(), while protecting paused locks', async () => {
      const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const db = makeFakeServerDb();

      // 1. Orphan ghost lock: sync_head has job:% holder but NO ce.atlas_job row.
      const orphanSpace = '7'.repeat(64);
      db.heads.set(`alice\0${orphanSpace}`, {
        rev: 1,
        holder: 'job:orphan-ghost',
        expires: null,
        pending: {},
        progress: {},
      });
      const listOrphan: any = await syncOperation(db, 'alice', { space: orphanSpace, action: 'list' });
      expect(listOrphan.busy).toBe(false);
      expect(listOrphan.backgroundBusy).toBe(false);
      expect(db.heads.get(`alice\0${orphanSpace}`)!.holder).toBeNull();
      // Browser can now claim the card immediately instead of permanent 409 busy!
      const claimed: any = await syncOperation(db, 'alice', {
        space: orphanSpace,
        action: 'claim',
        rev: '1',
        progress: { stage: 'read', total: 1, done: 0 },
      });
      expect(claimed.token).toBeTruthy();

      // 2. Terminal ghost locks across done/failed/cancelled/limited/applied.
      const terminalPhases = ['done', 'failed', 'cancelled', 'limited', 'applied'] as const;
      for (const [idx, phase] of terminalPhases.entries()) {
        const sp = String(idx).padStart(2, '0').repeat(32);
        db.heads.set(`alice\0${sp}`, { rev: 2, holder: `job:ghost-${phase}`, expires: Date.now() + 60_000, pending: {}, progress: {} });
        db.jobs.set(`alice\0${sp}`, { state: { id: 'job_' + '9'.repeat(24), epoch: 1, phase }, plan: null });
        const st: any = await syncOperation(db, 'alice', { space: sp, action: 'status' });
        expect(st.busy, phase).toBe(false);
        expect(st.backgroundBusy, phase).toBe(false);
        expect(db.heads.get(`alice\0${sp}`)!.holder, phase).toBeNull();
      }

      // 3. Startup sweep() proactively cleans orphan & terminal ghost locks even before /sync is called.
      const sweepOrphan = '8'.repeat(64);
      const sweepDone = '9'.repeat(64);
      const sweepPaused = 'a'.repeat(64);
      db.heads.set(`alice\0${sweepOrphan}`, { rev: 1, holder: 'job:sweep-orphan', expires: null, pending: {}, progress: {} });
      db.heads.set(`alice\0${sweepDone}`, { rev: 1, holder: 'job:sweep-done', expires: null, pending: {}, progress: {} });
      db.jobs.set(`alice\0${sweepDone}`, { state: { id: 'job_' + '8'.repeat(24), epoch: 1, phase: 'done' }, plan: null });
      db.heads.set(`alice\0${sweepPaused}`, { rev: 1, holder: 'job:sweep-paused', expires: null, pending: {}, progress: {} });
      db.jobs.set(`alice\0${sweepPaused}`, { state: { id: 'job_' + '7'.repeat(24), epoch: 1, phase: 'paused' }, plan: '{"kind":"read"}' });

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, db, { owner: 'alice' }, vi.fn());
      const res = mockRes();
      await routes['/jobs']({ user: { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } }, body: { action: 'list' } }, res);
      expect(res.statusCode).toBe(200);

      expect(db.heads.get(`alice\0${sweepOrphan}`)!.holder).toBeNull();
      expect(db.heads.get(`alice\0${sweepDone}`)!.holder).toBeNull();
      // Legitimate paused lock MUST remain protected against browser claims!
      expect(db.heads.get(`alice\0${sweepPaused}`)!.holder).toBe('job:sweep-paused');
      const pausedStatus: any = await syncOperation(db, 'alice', { space: sweepPaused, action: 'status' });
      expect(pausedStatus.busy).toBe(true);
      expect(pausedStatus.backgroundBusy).toBe(true);
      await expect(syncOperation(db, 'alice', {
        space: sweepPaused,
        action: 'claim',
        rev: '1',
        progress: { stage: 'read', total: 1, done: 0 },
      })).rejects.toMatchObject({ publicCode: 'busy', status: 409 });

      await shutdown();
    });

    it('handles cold start / jobs=false when ce.atlas_job table does not exist without 503/42P01 and retries failed startup sweep()', async () => {
      const { syncOperation } = await import('../../server/canon-memory/sync.mjs');
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');

      // 1. Cold start / jobs=false: ce.atlas_job does not exist yet (to_regclass returns null).
      const coldDb = makeFakeServerDb({ hasAtlasJobTable: false });
      const coldSpace = 'b'.repeat(64);
      coldDb.heads.set(`alice\0${coldSpace}`, {
        rev: 1,
        holder: 'job:stale-before-ddl',
        expires: null,
        pending: {},
        progress: {},
      });
      const listCold: any = await syncOperation(coldDb, 'alice', { space: coldSpace, action: 'list' });
      expect(listCold.busy).toBe(false);
      expect(listCold.backgroundBusy).toBe(false);
      expect(coldDb.atlasJobQueries).toBe(0);
      expect(coldDb.heads.get(`alice\0${coldSpace}`)!.holder).toBeNull();
      const claimedCold: any = await syncOperation(coldDb, 'alice', {
        space: coldSpace,
        action: 'claim',
        rev: '1',
        progress: { stage: 'read', total: 1, done: 0 },
      });
      expect(claimedCold.token).toBeTruthy();

      // 2. Startup sweep() transient failure does NOT permanently cache ready; subsequent /jobs call retries sweep() and recovers.
      const retryDb = makeFakeServerDb();
      const stuckSpace = 'e'.repeat(64);
      retryDb.heads.set(`alice\0${stuckSpace}`, {
        rev: 2,
        holder: 'job:crashed-boot',
        expires: Date.now() + 85_000,
        pending: {},
        progress: {},
      });
      retryDb.jobs.set(`alice\0${stuckSpace}`, {
        state: { id: 'job_' + 'e'.repeat(24), epoch: 1, bootId: 'old-dead-boot', phase: 'running', kind: 'read', total: 2, done: 0, active: {}, updated: Date.now() },
        plan: '{"kind":"read"}',
      });

      let sweepAttempts = 0;
      const baseQuery = retryDb.query;
      retryDb.query = async (sql: string, params?: any[]) => {
        if (sql.includes('FROM ce.atlas_job j') && sql.includes('JOIN ce.sync_head h')) {
          sweepAttempts++;
          if (sweepAttempts === 1) throw new Error('transient DB hiccup during boot sweep');
        }
        return baseQuery(sql, params);
      };

      const routes: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { routes[p] = fn; } }, retryDb, { owner: 'alice' }, vi.fn());
      // Let initial boot sweep fail transiently.
      await new Promise((r) => setTimeout(r, 30));
      expect(sweepAttempts).toBe(1);
      expect(retryDb.jobs.get(`alice\0${stuckSpace}`)!.state.phase).toBe('running');

      // Next /jobs request must retry sweep() (not stay stuck on a cached resolved promise) and recover!
      const res = mockRes();
      await routes['/jobs']({ user: { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } }, body: { action: 'list' } }, res);
      expect(res.statusCode).toBe(200);
      expect(sweepAttempts).toBe(2);
      expect(retryDb.jobs.get(`alice\0${stuckSpace}`)!.state.phase).toBe('paused');
      expect(retryDb.jobs.get(`alice\0${stuckSpace}`)!.state.epoch).toBe(2);

      // Once sweep succeeded, subsequent requests do not re-run sweep.
      const res2 = mockRes();
      await routes['/jobs']({ user: { profile: { handle: 'alice' }, directories: { chats: dir, root: dir } }, body: { action: 'list' } }, res2);
      expect(res2.statusCode).toBe(200);
      expect(sweepAttempts).toBe(2);

      await shutdown();
    });
  });

  describe('Item 12a: PostgreSQL ce.world_atlas anti-downgrade guard', () => {
    it('blocks empty, severely shrunken, event-wiped, and stale-older overwrites unless force:true while allowing legitimate edits', async () => {
      const { registerAtlas } = await import('../../server/canon-memory/index.mjs');
      const db = makeFakeServerDb();
      let handler: any;
      registerAtlas({ post: (p: string, fn: any) => { if (p === '/atlas') handler = fn; } }, db, { owner: 'alice' });

      const card = 'c'.repeat(64);
      const call = async (body: any) => {
        const res = mockRes();
        await handler({ user: { profile: { handle: 'alice' }, directories: { chats: dir } }, body }, res);
        return res;
      };

      const olderPack = makeSandboxPack({ entities: 8, events: 5, hints: 1, note: 'older version' });
      const richPack = makeSandboxPack({ entities: 10, events: 6, hints: 2, note: 'full version' });
      const emptyPack = chatOnlyWorld();
      const shrunkenPack = makeSandboxPack({ entities: 2, events: 1, hints: 0, note: 'partial local cache' });
      const wipedEventsPack = makeSandboxPack({ entities: 10, events: 0, hints: 2, note: 'events wiped' });
      const legitEditPack = makeSandboxPack({ entities: 9, events: 6, hints: 2, note: 'cleaned 1 duplicate entity' });
      const growthPack = makeSandboxPack({ entities: 12, events: 7, hints: 3, note: 'incremental update' });

      // 1. Initial save of olderPack, then upgrade to richPack -> both succeed.
      expect((await call({ action: 'save', card, text: olderPack })).statusCode).toBe(200);
      const savedRich = await call({ action: 'save', card, text: richPack });
      expect(savedRich.statusCode).toBe(200);
      expect(savedRich.body.digest).toBe(hash(richPack));

      // 2. Empty pack overwriting richPack without force -> 409 atlas_downgrade.
      const emptyRes = await call({ action: 'save', card, text: emptyPack });
      expect(emptyRes.statusCode).toBe(409);
      expect(emptyRes.body.error).toBe('atlas_downgrade');
      expect(emptyRes.body.message).toContain('force: true');

      // 3. Drastically shrunken partial cache -> 409 atlas_downgrade.
      const shrinkRes = await call({ action: 'save', card, text: shrunkenPack });
      expect(shrinkRes.statusCode).toBe(409);
      expect(shrinkRes.body.error).toBe('atlas_downgrade');

      // 4. Event-wiped pack (6 -> 0 events) -> 409 atlas_downgrade.
      const wipedRes = await call({ action: 'save', card, text: wipedEventsPack });
      expect(wipedRes.statusCode).toBe(409);
      expect(wipedRes.body.error).toBe('atlas_downgrade');

      // 5. Re-saving stale already-stored olderPack (trying to bump updated ahead of richPack) -> 409 atlas_downgrade.
      const staleRes = await call({ action: 'save', card, text: olderPack });
      expect(staleRes.statusCode).toBe(409);
      expect(staleRes.body.error).toBe('atlas_downgrade');

      // Verify read still returns richPack untouched.
      expect((await call({ action: 'read', card })).body.text).toBe(richPack);

      // 6. Idempotent re-save of identical richPack -> 200 OK.
      expect((await call({ action: 'save', card, text: richPack })).statusCode).toBe(200);

      // 7. Legitimate minor edit (10 -> 9 entities, brand new digest) -> 200 OK.
      expect((await call({ action: 'save', card, text: legitEditPack })).statusCode).toBe(200);

      // 8. Incremental growth -> 200 OK.
      expect((await call({ action: 'save', card, text: growthPack })).statusCode).toBe(200);

      // 9. Explicit force: true overrides downgrade guard -> 200 OK.
      const forced = await call({ action: 'save', card, text: emptyPack, force: true });
      expect(forced.statusCode).toBe(200);
      expect((await call({ action: 'read', card })).body.text).toBe(emptyPack);

      // 10. Invalid force type or force on read -> 400.
      expect((await call({ action: 'save', card, text: richPack, force: 'yes' })).statusCode).toBe(400);
      expect((await call({ action: 'read', card, force: true })).statusCode).toBe(400);
    });
  });

  describe('Item 12b: stock SillyTavern friendly host_unsupported error in job-models.mjs and /jobs', () => {
    it('distinguishes missing Luker dispatch modules (ERR_MODULE_NOT_FOUND / ENOENT) from 409 model errors', async () => {
      const { lukerModels } = await import('../../server/canon-memory/job-models.mjs');
      const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
      const fp = hash(['deepseek', 'deepseek-flash', null, null, null]);
      const routes = { extract: { id: 'flash', source: 'deepseek', model: 'deepseek-flash', fingerprint: fp } };
      const user = { profile: { handle: 'alice' }, directories: { root: dir, chats: dir } };
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ extension_settings: {} }), 'utf8');

      // 1. Missing luker-dispatch/context.js with ERR_MODULE_NOT_FOUND (stock SillyTavern).
      const stockLoader = async (file: string) => {
        if (file === 'luker-dispatch/context.js') {
          throw Object.assign(new Error(`Cannot find module '.../src/luker-dispatch/context.js'`), { code: 'ERR_MODULE_NOT_FOUND' });
        }
        return {};
      };
      await expect(lukerModels(user, routes, null, stockLoader)).rejects.toMatchObject({
        publicCode: 'host_unsupported',
        status: 501,
        message: expect.stringMatching(/原版 SillyTavern.*网页端世界解析中心/),
      });

      // 2. Missing Luker backend with ENOENT.
      const enoentLoader = async (file: string) => {
        if (file === 'endpoints/backends/chat-completions.js') {
          throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
        }
        return {};
      };
      await expect(lukerModels(user, routes, null, enoentLoader)).rejects.toMatchObject({
        publicCode: 'host_unsupported',
        status: 501,
      });

      // 3. Stock ST exports without Luker's createDispatchContext/selectChatCompletionDispatch.
      const wrongExportsLoader = async () => ({});
      await expect(lukerModels(user, routes, null, wrongExportsLoader)).rejects.toMatchObject({
        publicCode: 'host_unsupported',
        status: 501,
      });

      // 4. Genuine missing settings.json when Luker modules exist still returns 409 model (not host_unsupported).
      const lukerLoader = async (file: string) => {
        if (file === 'endpoints/secrets.js') return { SECRET_KEYS: { DEEPSEEK: 'k' }, SecretManager: class { getSecretState() { return {}; } } };
        if (file === 'luker-dispatch/context.js') return { createDispatchContext: () => ({}) };
        if (file === 'endpoints/backends/chat-completions.js') return { selectChatCompletionDispatch: () => () => {} };
        throw new Error('unexpected');
      };
      await expect(lukerModels({ directories: { root: join(dir, 'missing-dir') } }, routes, null, lukerLoader)).rejects.toMatchObject({
        publicCode: 'model',
        status: 409,
      });

      // 5. End-to-end POST /jobs returns HTTP 501 + host_unsupported + clear Chinese message.
      const db = makeFakeServerDb();
      const postHandlers: Record<string, any> = {};
      const shutdown = registerJobs(
        { post: (p: string, fn: any) => { postHandlers[p] = fn; } },
        db,
        { owner: 'alice' },
        (u: any, r: any, p: any) => lukerModels(u, r, p, stockLoader),
      );
      const u1 = makeUnit(1);
      const res = mockRes();
      await postHandlers['/jobs']({
        user,
        body: { action: 'start', space: 'd'.repeat(64), id: 'job_' + 'd'.repeat(24), rev: '0', plan: makePlan([u1]) },
      }, res);
      expect(res.statusCode).toBe(501);
      expect(res.body.error).toBe('host_unsupported');
      expect(res.body.message).toMatch(/原版 SillyTavern.*网页端世界解析中心/);
      await shutdown();
    });
  });

  describe('Item 13: workspace root cleanup, build rules hash, and compatibility documentation', () => {
    it('removes stray root esbuild artifact "-", hashes all server/canon-memory/*.mjs in __CANON_SERVER_RULES__, and aligns README/COMPATIBILITY/NEXT', () => {
      expect(existsSync(join(ROOT, '-'))).toBe(false);
      const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
      const compat = readFileSync(join(ROOT, 'COMPATIBILITY.md'), 'utf8');
      const next = readFileSync(join(ROOT, 'NEXT.md'), 'utf8');
      const buildSrc = readFileSync(join(ROOT, 'scripts', 'build.mjs'), 'utf8');

      expect(readme).toContain('原版 SillyTavern');
      expect(readme).toContain('host_unsupported');
      expect(readme).toContain('atlas_downgrade');
      expect(readme).toContain('临时全速模式（使用当前所选模型）');
      expect(readme).not.toContain('DeepSeek Flash · 全速精读');
      expect(readme).toContain('仅选人物与组织');
      expect(readme).toContain('绝不编造数字好感度');
      expect(readme).toContain('TaihouKai');
      expect(readme).not.toMatch(/停止维护|不再维护/);

      expect(compat).toContain('host_unsupported');
      expect(compat).toContain('atlas_downgrade');
      expect(compat).toContain('bootId');
      expect(compat).toContain('atlas-pipeline.ts');
      expect(compat).toContain('atlas-channel.ts');
      expect(compat).toContain('仅选人物与组织');
      const compatLines = compat.split(/\r?\n/);
      const compat1920 = compatLines.find((l) => l.startsWith('> **1.92.0 verification status**')) || '';
      expect(compat1920).toContain('__CANON_SERVER_RULES__');
      expect(compat1920).toContain('atlas-pipeline.ts');
      expect(compat1920).toContain('atlas-channel.ts');
      expect(compat1920).toContain('--server');
      expect(compat1920).not.toContain('remains compatible');
      expect(compat1920).not.toContain('remains identical');

      const nextLines = next.split(/\r?\n/);
      const next1920 = nextLines.find((l) => l.startsWith('**1.92.0（')) || '';
      expect(next1920).toContain('--server');
      expect(next1920).not.toContain('SERVER_SAME: true');
      expect(next1920).not.toContain('无需重启酒馆');
      expect(next1920).not.toContain('仅前端更新');

      for (const f of [
        'src/hosts/sillytavern/atlas-pipeline.ts',
        'src/hosts/sillytavern/atlas-channel.ts',
        'server/canon-memory/index.mjs',
        'server/canon-memory/sync.mjs',
        'server/canon-memory/jobs.mjs',
        'server/canon-memory/job-models.mjs',
        'server/canon-memory/job-plan.mjs',
        'server/canon-memory/job-evidence.mjs',
        'server/canon-memory/job-queue.mjs',
      ]) {
        expect(buildSrc).toContain(f);
      }

      const jobsSrc = readFileSync(join(ROOT, 'server/canon-memory/jobs.mjs'), 'utf8');
      expect(jobsSrc).toContain('referencedTimes、views、together、relationTiming');
    });
  });
});
