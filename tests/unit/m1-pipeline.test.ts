import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  BLOCK_SCHEMA_VERSION,
  execute,
  item,
  mergeEnrichedItems,
  needsCheck,
  problems,
  type Block,
  type Cache,
  type Item,
} from '../../src/hosts/sillytavern/atlas-pipeline';
import { submission } from '../../src/hosts/sillytavern/atlas-channel';
import { lineBook } from '../../src/hosts/sillytavern/atlas-sequence';
import type { Unit } from '../../src/hosts/sillytavern/atlas-source';

vi.mock('pg', () => ({ default: {} }));

const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

const makeUnit = (id: string, title: string, body: string, lane: Unit['lane'] = '历史任务'): Unit => ({
  hash: hash([title, [], body]),
  body,
  keys: [],
  lane,
  refs: [{ book: '测试集', uid: id, title, part: 1 }],
});

function makeFakeDb() {
  const heads = new Map<string, { rev: number; holder: string | null; expires: number | null; pending: Record<string, string>; progress: Record<string, unknown> }>();
  const parts = new Map<string, { name: string; body: string; digest: string }>();
  const jobs = new Map<string, { state: any; plan: string | null }>();
  const drafts = new Map<string, { name: string; basis: string; body: string }>();
  const seenDraftBases: string[] = [];

  const hk = (o: string, s: string) => `${o}\0${s}`;
  const pk = (o: string, s: string, n: string) => `${o}\0${s}\0${n}`;

  const query = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.includes('FROM pg_namespace') || q.startsWith('CREATE SCHEMA')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK' || q.startsWith('CREATE TABLE')) return { rows: [], rowCount: 0 };
    if (q.includes("to_regclass('ce.atlas_job')")) {
      return { rows: [{ tbl: 'ce.atlas_job' }], rowCount: 1 };
    }
    if (q.startsWith('SELECT j.owner,j.space FROM ce.atlas_job j')) {
      const [currentBootId] = params;
      const now = Date.now();
      const rows: { owner: string; space: string }[] = [];
      for (const [k, j] of jobs.entries()) {
        const [owner, space] = k.split('\0');
        const h = heads.get(k);
        if (!h) continue;
        const staleLease = h.expires === null || h.expires <= now;
        const staleBoot = Boolean(currentBootId) && (j.state?.bootId || '') !== currentBootId;
        if (['running', 'pausing', 'cancelling'].includes(j.state?.phase) && (staleLease || staleBoot)) {
          rows.push({ owner, space });
        }
      }
      return { rows, rowCount: rows.length };
    }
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
      const [o, s] = params;
      if (!heads.has(hk(o, s))) heads.set(hk(o, s), { rev: 0, holder: null, expires: null, pending: {}, progress: {} });
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR SHARE')) {
      const h = heads.get(hk(params[0], 'user'));
      return { rows: h ? [{ rev: String(h.rev) }] : [], rowCount: h ? 1 : 0 };
    }
    if (q.includes('FROM ce.sync_head') && q.includes('FOR UPDATE')) {
      const h = heads.get(hk(params[0], params[1]))!;
      const now = Date.now();
      const busy = Boolean(h.holder?.startsWith('job:') || (h.expires !== null && h.expires > now));
      const seconds = h.expires !== null ? Math.max(0, Math.ceil((h.expires - now) / 1000)) : 0;
      return { rows: [{ rev: String(h.rev), holder: h.holder, busy, seconds, pending: structuredClone(h.pending), progress: structuredClone(h.progress) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=NULL,expires=NULL WHERE')) {
      const h = heads.get(hk(params[0], params[1]))!;
      h.holder = null; h.expires = null;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=$3,expires=NULL WHERE')) {
      const h = heads.get(hk(params[0], params[1]))!;
      h.holder = params[2]; h.expires = null;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=$3 WHERE')) {
      heads.get(hk(params[0], params[1]))!.holder = params[2];
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=$3,expires=clock_timestamp()')) {
      const [o, s, holder, progress, pending] = params;
      const h = heads.get(hk(o, s))!;
      h.holder = holder;
      h.expires = Date.now() + 90_000;
      if (progress) h.progress = progress;
      if (pending) h.pending = structuredClone(pending);
      if (q.includes('rev=rev+1')) h.rev++;
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET holder=NULL,expires=NULL,rev=rev+1')) {
      const h = heads.get(hk(params[0], params[1]))!;
      h.holder = null; h.expires = null; h.rev++; h.progress = params[2];
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET rev=rev+1,pending=$3,progress=$4')) {
      const h = heads.get(hk(params[0], params[1]))!;
      h.rev++; h.pending = structuredClone(params[2]); h.progress = params[3];
      return { rows: [{ rev: String(h.rev) }], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET pending=$3,expires=')) {
      const h = heads.get(hk(params[0], params[1]))!;
      h.pending = structuredClone(params[2]); h.expires = Date.now() + 90_000;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.sync_head SET expires=')) {
      heads.get(hk(params[0], params[1]))!.expires = Date.now() + 90_000;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('SELECT name,body FROM ce.sync_part')) {
      const [o, s, names] = params;
      const rows: any[] = [];
      for (const [k, v] of parts.entries()) {
        if (!k.startsWith(`${o}\0${s}\0`)) continue;
        if (names ? names.includes(v.name) : v.name.startsWith('cache.') || v.name.startsWith('scout.')) rows.push({ name: v.name, body: v.body });
      }
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('INSERT INTO ce.sync_part')) {
      const [o, s, json] = params;
      for (const r of JSON.parse(json)) parts.set(pk(o, s, r.name), { name: r.name, body: r.body, digest: r.digest });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('DELETE FROM ce.sync_part')) {
      const [o, s, names] = params;
      for (const n of names) {
        parts.delete(pk(o, s, n));
        drafts.delete(pk(o, s, n));
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT name,basis,body FROM ce.atlas_draft')) {
      const [o, s, names] = params;
      const rows = names.map((n: string) => drafts.get(pk(o, s, n))).filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('INSERT INTO ce.atlas_draft')) {
      const [o, s, json] = params;
      for (const r of JSON.parse(json)) {
        drafts.set(pk(o, s, r.name), { name: r.name, basis: r.basis, body: r.body });
        seenDraftBases.push(r.basis);
      }
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('DELETE FROM ce.atlas_draft')) {
      const [o, s, names] = params;
      for (const n of names) drafts.delete(pk(o, s, n));
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith('SELECT state') && q.includes('FROM ce.atlas_job')) {
      const j = jobs.get(hk(params[0], params[1]));
      return { rows: j ? [{ state: structuredClone(j.state), ...(q.includes(',plan') ? { plan: j.plan } : {}) }] : [], rowCount: j ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO ce.atlas_job')) {
      jobs.set(hk(params[0], params[1]), { state: structuredClone(params[2]), plan: params[3] });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('UPDATE ce.atlas_job SET state=$3')) {
      const j = jobs.get(hk(params[0], params[1]))!;
      j.state = structuredClone(params[2]);
      if (params[3]) j.plan = null;
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL: ${q}`);
  };

  return {
    heads, parts, jobs, drafts, seenDraftBases, query,
    async connect() { return { query, release() {} }; },
  };
}

function mockRes() {
  const r: any = { statusCode: 200, body: undefined };
  r.set = () => r;
  r.status = (n: number) => { r.statusCode = n; return r; };
  r.sendStatus = (n: number) => { r.statusCode = n; return r; };
  r.json = (d: any) => { r.body = d; return r; };
  return r;
}

async function waitFor(fn: () => boolean, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('waitFor timed out');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M1 atlas-pipeline, atlas-channel, and jobs', () => {
  it('item() omits undefined optional keys for legacy compatibility and validates provided optional fields', () => {
    const base = item({ kind: 'person', name: '林舟', text: '港口引航员', quote: '林舟负责引航' });
    expect(Object.keys(base)).toStrictEqual([
      'kind', 'name', 'text', 'quote', 'people', 'keys', 'place', 'condition', 'day', 'time', 'result',
    ]);
    expect(base).toStrictEqual({
      kind: 'person', name: '林舟', text: '港口引航员', quote: '林舟负责引航',
      people: [], keys: [], place: '', condition: '', day: null, time: '', result: '',
    });

    const rich = item({
      kind: 'quest', name: '夜航', text: '穿越迷雾', quote: '船队连夜启航',
      condition: '原作进程·开篇', result: '抵达北岛',
      reality: 'canon_present', domain: 'plot_beat', trackKind: 'main', ruleScope: 'regional',
      trigger: '灯塔熄灭', course: '先避礁再强渡', beats: ['出港', '避礁', '出港'],
      stateChanges: ['船体轻伤'], locations: ['东港', '北岛'],
      referencedTimes: [{ label: '三年前', daysBefore: 1095, role: 'flashback_content' }, { label: '午夜前', role: 'deadline' }],
    });
    expect(rich.reality).toBe('canon_present');
    expect(rich.domain).toBe('plot_beat');
    expect(rich.trackKind).toBe('main');
    expect(rich.ruleScope).toBe('regional');
    expect(rich.trigger).toBe('灯塔熄灭');
    expect(rich.course).toBe('先避礁再强渡');
    expect(rich.beats).toEqual(['出港', '避礁']);
    expect(rich.stateChanges).toEqual(['船体轻伤']);
    expect(rich.locations).toEqual(['东港', '北岛']);
    expect(rich.referencedTimes).toEqual([
      { label: '三年前', daysBefore: 1095, role: 'flashback_content' },
      { label: '午夜前', role: 'deadline' },
    ]);

    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', reality: 'bogus' })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', domain: 'bogus' })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', trackKind: 'bogus' })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', ruleScope: 'bogus' })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', beats: 'not-array' })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', referencedTimes: [{ label: 'x' }] })).toThrow();
    expect(() => item({ kind: 'person', name: '甲', text: 't', quote: 'q', referencedTimes: [{ label: 'x', role: 'r', daysBefore: -1 }] })).toThrow();
  });

  it('problems() allows empty keys only for rule with ruleScope=global', () => {
    const u = makeUnit('1', '通则', '交易所盘后暂停公开撮合。', '规则物品');
    const globalRule = item({ kind: 'rule', name: '盘后规则', text: '盘后暂停撮合', quote: '交易所盘后暂停公开撮合。', ruleScope: 'global' });
    const regionalRule = item({ kind: 'rule', name: '港规', text: '盘后暂停撮合', quote: '交易所盘后暂停公开撮合。', ruleScope: 'regional' });
    const plainRule = item({ kind: 'rule', name: '旧规', text: '盘后暂停撮合', quote: '交易所盘后暂停公开撮合。' });
    const quest = item({ kind: 'quest', name: '任务', text: '前往港口', quote: '交易所盘后暂停公开撮合。', condition: '原作进程·起点', result: '到达' });

    expect(problems(globalRule, u)).toEqual([]);
    expect(problems(regionalRule, u)).toContain('请填写触发词');
    expect(problems(plainRule, u)).toContain('请填写触发词');
    expect(problems(quest, u)).toContain('请填写触发词');
  });

  it('submission("extract") schema exposes optional M1 fields without adding them to required', () => {
    const schema = submission('extract').function.parameters.properties.entries.items.properties.items.items;
    expect(schema.required).toEqual(['kind', 'name', 'text', 'quote']);
    for (const f of ['reality', 'domain', 'trackKind', 'ruleScope', 'trigger', 'course', 'beats', 'stateChanges', 'locations', 'referencedTimes']) {
      expect(schema.properties).toHaveProperty(f);
    }
    expect(schema.properties.reality.enum).toContain('in_world_fiction');
    expect(schema.properties.ruleScope.enum).toEqual(['global', 'regional', 'conditional']);
  });

  it('mergeEnrichedItems matches by kind+name+quote and never overwrites core fields or existing optional values', () => {
    const oldItem: Item & { legacy?: string } = {
      ...item({ kind: 'history', name: '旧港陷落', text: '人工精修文本', quote: '风暴摧毁了堤坝', condition: '', day: -10, time: '08:00', result: '港口废弃' }),
      exclude: true,
      reality: 'canon_past',
      legacy: 'opaque',
    };
    const enriched: Item = item({
      kind: 'history', name: '旧港陷落', text: '模型改写文本', quote: '风暴摧毁了堤坝', condition: '', day: 0, time: '23:59', result: '错误结果',
      reality: 'dream_vision', domain: 'plot_beat', trackKind: 'backstory', course: '堤坝先裂后崩', beats: ['起风', '溃堤'],
    });
    const unmatched: Item = item({
      kind: 'history', name: '旧港陷落', text: 'x', quote: '另一句引文', result: 'r', domain: 'secret',
    });

    const merged = mergeEnrichedItems([oldItem], [unmatched, enriched]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      text: '人工精修文本',
      result: '港口废弃',
      quote: '风暴摧毁了堤坝',
      day: -10,
      time: '08:00',
      exclude: true,
      legacy: 'opaque',
      reality: 'canon_past', // existing optional field preserved
      domain: 'plot_beat',   // newly filled
      trackKind: 'backstory',
      course: '堤坝先裂后崩',
      beats: ['起风', '溃堤'],
    });
    expect(oldItem.domain).toBeUndefined(); // does not mutate input
  });

  it('needsCheck and execute keep default behavior and allow forceEnrich when schemaVersion < target', async () => {
    const u = makeUnit('1', '第一章', '船长拔锚启航。');
    const checkedV1: Block = {
      items: [item({ kind: 'history', name: '启航', text: '船长出发', quote: '船长拔锚启航。', result: '离港' })],
      skip: '', issues: [], reviewed: true, approved: true, checked: true, model: 'm',
    };
    const checkedV2: Block = { ...checkedV1, schemaVersion: BLOCK_SCHEMA_VERSION };
    expect(needsCheck(u, checkedV1)).toBe(false);
    expect(needsCheck(u, checkedV1, { forceEnrich: true })).toBe(true);
    expect(needsCheck(u, checkedV2, { forceEnrich: true })).toBe(false);
    expect(needsCheck(u, { ...checkedV1, omitted: true }, { forceEnrich: true })).toBe(false);

    // Also verify execute audit prompt includes the 3 mandatory M1 checks and forceEnrich merges into checked v1.
    const cache: Cache = { [u.hash]: { ...checkedV1, reviewed: false, approved: false } };
    let auditPrompt = '';
    await execute({
      batches: [{ lane: u.lane, units: [u], reviewOnly: true }],
      all: [u], cache, signal: new AbortController().signal, parallel: 1, fill: true, forceEnrich: true,
      model: () => 'm', reviewer: 'r', progress: async () => {},
      send: async (stage, _lane, msgs) => {
        if (stage === 'atlas_review') {
          auditPrompt = msgs[0].content;
          return JSON.stringify({ reviews: [{ id: 1, issues: [] }] });
        }
        return JSON.stringify({ entries: [{ id: 1, items: [{ kind: 'history', name: '启航', text: '忽略', quote: '船长拔锚启航。', result: '忽略', domain: 'plot_beat', trackKind: 'main' }], skip: '' }] });
      },
    });
    expect(auditPrompt).toMatch(/战斗|行动过程|关键选择|人物状态变化/);
    expect(auditPrompt).toMatch(/小说|游戏|电影|梦境/);
    expect(auditPrompt).toMatch(/回忆|往事/);
    expect(cache[u.hash].schemaVersion).toBe(2);
    expect(cache[u.hash].items[0].text).toBe('船长出发');
    expect(cache[u.hash].items[0].domain).toBe('plot_beat');
  });

  it('startup self-recovery converts expired and foreign-boot running/cancelling jobs immediately while preserving paused locks', async () => {
    const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
    const db = makeFakeDb();
    const sRun = '1'.repeat(64), sCancel = '2'.repeat(64), sForeign = '3'.repeat(64), sPaused = '5'.repeat(64);
    const past = Date.now() - 10_000, future = Date.now() + 60_000;

    db.heads.set(`alice\0${sRun}`, { rev: 5, holder: 'job:old-run', expires: past, pending: {}, progress: {} });
    db.jobs.set(`alice\0${sRun}`, { state: { id: 'job_' + '1'.repeat(24), epoch: 1, phase: 'running', kind: 'read', total: 2, done: 0, active: { 1: {} }, updated: past }, plan: '{"x":1}' });

    db.heads.set(`alice\0${sCancel}`, { rev: 5, holder: 'job:old-cancel', expires: past, pending: {}, progress: {} });
    db.jobs.set(`alice\0${sCancel}`, { state: { id: 'job_' + '2'.repeat(24), epoch: 1, phase: 'cancelling', kind: 'read', total: 2, done: 0, active: {}, updated: past }, plan: '{"x":1}' });

    // Running job from a previous process with unexpired lease must still recover immediately via bootId mismatch.
    db.heads.set(`alice\0${sForeign}`, { rev: 5, holder: 'job:prev-boot', expires: future, pending: {}, progress: {} });
    db.jobs.set(`alice\0${sForeign}`, { state: { id: 'job_' + '3'.repeat(24), epoch: 1, bootId: 'prev-boot-id', phase: 'running', kind: 'read', total: 2, done: 0, active: {}, updated: Date.now() }, plan: '{"x":1}' });

    // Legitimate paused job retains its lock across restarts.
    db.heads.set(`alice\0${sPaused}`, { rev: 5, holder: 'job:legit-paused', expires: null, pending: {}, progress: {} });
    db.jobs.set(`alice\0${sPaused}`, { state: { id: 'job_' + '5'.repeat(24), epoch: 2, phase: 'paused', kind: 'read', total: 2, done: 1, active: {}, updated: past }, plan: '{"x":1}' });

    const shutdown = registerJobs({ post() {} }, db, { owner: 'alice' }, async () => ({ pins: {}, senders: {} }));
    await waitFor(() =>
      db.jobs.get(`alice\0${sRun}`)!.state.phase === 'paused' &&
      db.jobs.get(`alice\0${sCancel}`)!.state.phase === 'cancelled' &&
      db.jobs.get(`alice\0${sForeign}`)!.state.phase === 'paused'
    );

    const rJob = db.jobs.get(`alice\0${sRun}`)!;
    const rHead = db.heads.get(`alice\0${sRun}`)!;
    expect(rJob.state.epoch).toBe(2);
    expect(rJob.plan).toBe('{"x":1}');
    expect(rHead.holder).not.toBe('job:old-run');
    expect(rHead.holder?.startsWith('job:')).toBe(true);
    expect(rHead.expires).toBeNull();

    const cJob = db.jobs.get(`alice\0${sCancel}`)!;
    const cHead = db.heads.get(`alice\0${sCancel}`)!;
    expect(cJob.plan).toBeNull();
    expect(cHead.holder).toBeNull();

    const fJob = db.jobs.get(`alice\0${sForeign}`)!;
    const fHead = db.heads.get(`alice\0${sForeign}`)!;
    expect(fJob.state.phase).toBe('paused');
    expect(fJob.state.epoch).toBe(2);
    expect(fHead.holder).not.toBe('job:prev-boot');
    expect(fHead.holder?.startsWith('job:')).toBe(true);
    expect(fHead.expires).toBeNull();

    expect(db.jobs.get(`alice\0${sPaused}`)!.state.phase).toBe('paused');
    expect(db.heads.get(`alice\0${sPaused}`)!.holder).toBe('job:legit-paused');
    await shutdown();
  });

  it('enrich mode preserves approved/reviewed/bulkApproved/edited/core items, skips v2 & omitted, stages with enrich-v1 basis, and sets schemaVersion=2', async () => {
    const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
    const db = makeFakeDb();
    const space = '4'.repeat(64);
    const u1 = makeUnit('1', '第一章', '守望者点燃了灯塔。');
    const u2 = makeUnit('2', '第二章', '信使送来封信。');
    const u3 = makeUnit('3', '第三章', '港口保持沉默。');
    const oldBlock1: Block = {
      items: [item({ kind: 'history', name: '点灯', text: '原始文本', quote: '守望者点燃了灯塔。', result: '指引航船' })],
      skip: '', issues: ['原意见'], reviewed: true, approved: true, bulkApproved: true, edited: true, model: 'old-m', reviewer: 'old-r',
    };
    const oldBlock2: Block = { ...oldBlock1, schemaVersion: 2, items: [item({ kind: 'history', name: '送信', text: '已是新版', quote: '信使送来封信。', result: '收到' })] };
    const oldBlock3: Block = { ...oldBlock1, omitted: true, deleted: true, items: [] };
    for (const [u, b] of [[u1, oldBlock1], [u2, oldBlock2], [u3, oldBlock3]] as const) {
      const body = JSON.stringify(b);
      db.parts.set(`alice\0${space}\0cache.${u.hash}`, { name: `cache.${u.hash}`, body, digest: hash(body) });
    }
    db.heads.set(`alice\0${space}`, { rev: 10, holder: null, expires: null, pending: {}, progress: {} });
    db.heads.set('alice\0user', { rev: 3, holder: null, expires: null, pending: {}, progress: {} });

    const fp = hash(['deepseek', 'deepseek-flash', null, null, null]);
    const route = { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: fp };
    const ch = { isolated: true, prefix: '', tools: false, effort: 'off' };
    const extractCalls: any[] = [];
    const handlers: Record<string, any> = {};
    const shutdown = registerJobs({ post: (p: string, fn: any) => { handlers[p] = fn; } }, db, { owner: 'alice' }, async () => ({
      pins: { '历史任务': 'p1', review: 'p2' },
      senders: {
        '历史任务': async (body: any) => {
          extractCalls.push(body);
          return {
            status: 200,
            data: {
              choices: [{
                message: {
                  content: JSON.stringify({
                    entries: [{
                      id: 1,
                      items: [{ kind: 'history', name: '点灯', text: '不该覆盖', quote: '守望者点燃了灯塔。', result: '不该覆盖', domain: 'plot_beat', trackKind: 'main', course: '登塔后点燃火盆' }],
                      skip: '',
                    }],
                  }),
                },
              }],
            },
          };
        },
        review: async () => ({
          status: 200,
          data: { choices: [{ message: { content: JSON.stringify({ reviews: [{ id: 1, issues: ['新审意见不覆盖旧意见'] }] }) } }] },
        }),
      },
    }));

    const plan = {
      title: 'Enrich',
      kind: 'read',
      settings: {
        counts: { extract: 1, review: 1, scout: 1 },
        policy: { calls: 10, rpm: 0, usd: 0, retries: 0, split: false, timeout: 10 },
        merge: 1, reviewChars: 8000,
        channels: { extract: ch, review: ch },
        fill: false, refresh: false, failedOnly: false, enrich: true, output: 0, audit: 0,
      },
      batches: [[u1], [u2], [u3]],
      peers: [{ hash: u1.hash }, { hash: u2.hash }, { hash: u3.hash }],
      routes: { '历史任务': route, review: route },
    };

    const user = { profile: { handle: 'alice' }, directories: { chats: '.', root: '.' } };
    const r = mockRes();
    await handlers['/jobs']({ user, body: { action: 'start', space, id: 'job_' + 'a'.repeat(24), rev: '10', prefsRev: '3', plan } }, r);
    expect(r.statusCode).toBe(200);

    await waitFor(() => db.jobs.get(`alice\0${space}`)!.state.phase === 'done');
    expect(extractCalls).toHaveLength(1); // u2 (v2) and u3 (omitted) skipped!

    const expectedBasis = hash(['enrich-v1', u1.hash, oldBlock1, route, { prefix: '', tools: false, effort: 'off' }, 0]);
    expect(db.seenDraftBases).toContain(expectedBasis);
    expect(db.drafts.size).toBe(0); // cleared after review commit

    const updated: Block = JSON.parse(db.parts.get(`alice\0${space}\0cache.${u1.hash}`)!.body);
    expect(updated.reviewed).toBe(true);
    expect(updated.approved).toBe(true);
    expect(updated.bulkApproved).toBe(true);
    expect(updated.edited).toBe(true);
    expect(updated.issues).toEqual(['原意见']);
    expect(updated.schemaVersion).toBe(2);
    expect(updated.items[0]).toMatchObject({
      text: '原始文本',
      result: '指引航船',
      domain: 'plot_beat',
      trackKind: 'main',
      course: '登塔后点燃火盆',
    });

    // Rejects invalid/mutually exclusive enrich settings.
    const bad1 = mockRes();
    await handlers['/jobs']({ user, body: { action: 'start', space, id: 'job_' + 'b'.repeat(24), rev: '10', prefsRev: '3', plan: { ...plan, settings: { ...plan.settings, enrich: 'yes' } } } }, bad1);
    expect(bad1.statusCode).toBe(400);
    const bad2 = mockRes();
    await handlers['/jobs']({ user, body: { action: 'start', space, id: 'job_' + 'c'.repeat(24), rev: '10', prefsRev: '3', plan: { ...plan, settings: { ...plan.settings, refresh: true, repairEvidence: true, enrich: true } } } }, bad2);
    expect(bad2.statusCode).toBe(400);

    await shutdown();
  });

  it('line mode retries once on HTTP 200 truncation/JSON error, caps retries at 1, and never retries uncertain 5xx/timeout', async () => {
    const { registerJobs } = await import('../../server/canon-memory/jobs.mjs');
    const u = makeUnit('1', '第一章', '船队清晨出发。');
    const blk: Block = {
      items: [item({ kind: 'history', name: '出发', text: '船队出发', quote: '船队清晨出发。', result: '离开港口' })],
      skip: '', issues: [], reviewed: true, approved: true, model: 'm',
    };
    const book = lineBook([u], { [u.hash]: blk }, null, () => false);
    const fp = hash(['deepseek', 'deepseek-flash', null, null, null]);
    const route = { id: 'flash', model: 'deepseek-flash', source: 'deepseek', fingerprint: fp };
    const ch = { isolated: true, prefix: '', tools: false, effort: 'off' };
    const basePlan = {
      title: 'Line',
      kind: 'line',
      key: book.key,
      origin: null,
      settings: {
        counts: { extract: 1, review: 1, scout: 1 },
        policy: { calls: 10, rpm: 0, usd: 0, retries: 3, split: true, timeout: 10 },
        merge: 1, reviewChars: 16000,
        channels: { review: ch },
        fill: false, refresh: false, failedOnly: false, output: 0, audit: 0,
      },
      batches: [[u]],
      routes: { review: route },
    };

    const runLine = async (replies: any[], policyOverride: any = {}) => {
      const db = makeFakeDb();
      const space = '5'.repeat(64);
      const body = JSON.stringify(blk);
      db.parts.set(`alice\0${space}\0cache.${u.hash}`, { name: `cache.${u.hash}`, body, digest: hash(body) });
      db.heads.set(`alice\0${space}`, { rev: 1, holder: null, expires: null, pending: {}, progress: {} });
      db.heads.set('alice\0user', { rev: 1, holder: null, expires: null, pending: {}, progress: {} });
      let calls = 0;
      const handlers: Record<string, any> = {};
      const shutdown = registerJobs({ post: (p: string, fn: any) => { handlers[p] = fn; } }, db, { owner: 'alice' }, async () => ({
        pins: { review: 'pr' },
        senders: {
          review: async () => {
            const next = replies[calls++];
            if (next instanceof Error) throw next;
            return next;
          },
        },
      }));
      const r = mockRes();
      const plan = { ...basePlan, settings: { ...basePlan.settings, policy: { ...basePlan.settings.policy, ...policyOverride } } };
      await handlers['/jobs']({ user: { profile: { handle: 'alice' }, directories: { chats: '.', root: '.' } }, body: { action: 'start', space, id: 'job_' + 'd'.repeat(24), rev: '1', prefsRev: '1', plan } }, r);
      expect(r.statusCode).toBe(200);
      await waitFor(() => ['done', 'failed', 'paused', 'limited'].includes(db.jobs.get(`alice\0${space}`)!.state.phase));
      const state = db.jobs.get(`alice\0${space}`)!.state;
      await shutdown();
      return { calls, state };
    };

    const okOverview = { status: 200, data: { choices: [{ message: { content: JSON.stringify({ reviews: [{ id: 1, day: 0, time: '08:00', cause: 0, why: '起点', merge: 0 }] }) } }] } };
    const okDetail = { status: 200, data: { choices: [{ message: { content: JSON.stringify({ reviews: [{ id: 1, day: 0, time: '08:00', cause: 0, why: '出发', merge: 0 }] }) } }] } };

    // 1. Bad JSON on overview retries once and succeeds.
    const badJson = await runLine([
      { status: 200, data: { choices: [{ message: { content: '{"reviews":[broken' } }] } },
      okOverview,
      okDetail,
    ]);
    expect(badJson.calls).toBe(3);
    expect(badJson.state.phase).toBe('done');
    expect(badJson.state.retries).toBe(1);

    // 2. Truncation capped at 1 retry (even when caller passed retries: 3).
    const trunc = await runLine([
      { status: 200, data: { choices: [{ finish_reason: 'length', message: { content: '' } }] } },
      { status: 200, data: { choices: [{ finish_reason: 'length', message: { content: '' } }] } },
      okOverview,
    ]);
    expect(trunc.calls).toBe(2);
    expect(trunc.state.phase).toBe('failed');
    expect(trunc.state.retries).toBe(1);

    // 3. Respects calls=1 budget (no retry).
    const noCalls = await runLine([
      { status: 200, data: { choices: [{ message: { content: '{"reviews":[broken' } }] } },
      okOverview,
    ], { calls: 1 });
    expect(noCalls.calls).toBe(1);
    expect(noCalls.state.retries).toBe(0);

    // 4. Never retries uncertain 500 or network error (pauses immediately).
    const err500 = await runLine([{ status: 500 }, okOverview]);
    expect(err500.calls).toBe(1);
    expect(err500.state.phase).toBe('paused');
    expect(err500.state.retries).toBe(0);

    const netErr = await runLine([new Error('socket hang up'), okOverview]);
    expect(netErr.calls).toBe(1);
    expect(netErr.state.phase).toBe('paused');
    expect(netErr.state.retries).toBe(0);
  });
});
