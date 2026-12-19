import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetRows, sha256 } from '../../src/core';
import { binding } from '../../src/hosts/sillytavern/live-recall';
import type { StHost } from '../../src/hosts/sillytavern/st';
import { searchRows } from '../../src/v2/search-index';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const WRITE_SQL_RE = /\b(CREATE|INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i;

const EXPECTED_ASSET_RULES = '2c717487fea9a54f7bd6c7c9e6545eb47d964b674b4ac9417267f4821b6cf4ea';

const SEVEN_TABLES = [
  'atlas_draft',
  'atlas_job',
  'checkpoint_asset',
  'checkpoint_event',
  'sync_head',
  'sync_part',
  'world_atlas',
];

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function assertReadOnlySql(queries: string[]) {
  for (const sql of queries) {
    const stripped = sql.replace(/'[^']*'/g, "''").trim();
    expect(stripped, `expected single SELECT statement: ${sql}`).toMatch(/^SELECT\s+/i);
    expect(stripped, `multi-statement SQL not allowed: ${sql}`).not.toContain(';');
    expect(stripped, `non-read-only SQL detected: ${sql}`).not.toMatch(WRITE_SQL_RE);
  }
}

// Lightweight DOM harness to inspect #ce-recall banner and checkbox count without jsdom
class SimpleEl {
  tagName: string;
  id = '';
  type = '';
  title = '';
  value = '';
  checked = false;
  disabled = false;
  selected = false;
  hidden = false;
  open = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classNames = new Set<string>();
  parentElement: SimpleEl | null = null;
  children: SimpleEl[] = [];
  onclick: ((ev?: unknown) => void) | null = null;
  onchange: ((ev?: unknown) => void) | null = null;
  oninput: ((ev?: unknown) => void) | null = null;
  onkeydown: ((ev?: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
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
    const voidTags = new Set(['input', 'br', 'hr', 'img', 'path', 'circle', 'line', 'rect', 'polygon', 'polyline']);
    const stack: SimpleEl[] = [this];
    const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(String(html ?? ''))) !== null) {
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
        const el = new SimpleEl(openTag);
        const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
        let am: RegExpExecArray | null;
        while ((am = attrRe.exec(rawAttrs || '')) !== null) {
          const [, attrName, dq, sq, bare] = am;
          el.setAttribute(attrName, dq ?? sq ?? bare ?? '');
        }
        parent.append(el);
        if (!selfClose && !voidTags.has(openTag.toLowerCase())) stack.push(el);
      } else if (text && text.trim()) {
        parent.append(text);
      }
    }
  }

  setAttribute(name: string, val: string) {
    const key = name.toLowerCase();
    const s = String(val ?? '');
    this.attrs.set(key, s);
    if (key === 'id') this.id = s;
    else if (key === 'class') this.classNames = new Set(s.split(/\s+/).filter(Boolean));
    else if (key === 'type') this.type = s.toLowerCase();
    else if (key === 'value') this.value = s;
    else if (key === 'disabled') this.disabled = true;
    else if (key === 'selected') this.selected = true;
    else if (key === 'hidden') this.hidden = true;
    else if (key.startsWith('data-')) {
      const dk = key.slice(5).replace(/-([a-z0-9])/gi, (_, ch: string) => ch.toUpperCase());
      this.dataset[dk] = s;
    }
  }

  getAttribute(name: string): string | null {
    const key = name.toLowerCase();
    if (key === 'id' && this.id) return this.id;
    if (key === 'type' && this.type) return this.type;
    return this.attrs.has(key) ? this.attrs.get(key)! : null;
  }

  hasAttribute(name: string): boolean {
    const key = name.toLowerCase();
    if (key === 'disabled') return this.disabled || this.attrs.has(key);
    if (key === 'hidden') return this.hidden || this.attrs.has(key);
    return this.attrs.has(key);
  }

  append(...nodes: Array<SimpleEl | string>) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this._text += node;
      } else if (node) {
        node.parentElement = this;
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes: Array<SimpleEl | string>) {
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
    if (!parts.length || !this.matchesSimple(parts[parts.length - 1])) return false;
    let cur = this.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !cur.matchesSimple(parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  querySelectorAll(selector: string): SimpleEl[] {
    const groups = selector.split(',').map((s) => s.trim().split(/\s+/).filter(Boolean));
    const found: SimpleEl[] = [];
    const walk = (node: SimpleEl) => {
      for (const child of node.children) {
        if (groups.some((parts) => child.matchesChain(parts))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector: string): SimpleEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

afterEach(async () => {
  try {
    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    cp.leaveCheckpoint();
  } catch {
    // ignore
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('M23 scripts/build.mjs rules hashing', () => {
  it('hashes exactly 20 source-of-truth files including server/canon-memory/db-config.mjs and preserves __CANON_ASSET_RULES__', () => {
    const buildSrc = readFileSync(join(ROOT, 'scripts', 'build.mjs'), 'utf8');

    const serverMatch = buildSrc.match(/__CANON_SERVER_RULES__:\s*JSON\.stringify\(hashFiles\(([\s\S]*?)\)\)/);
    expect(serverMatch).toBeTruthy();
    const serverFiles = [...serverMatch![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(serverFiles).toHaveLength(20);
    expect(serverFiles).toContain('server/canon-memory/index.mjs');
    expect(serverFiles).toContain('server/canon-memory/db-config.mjs');
    expect(serverFiles.indexOf('server/canon-memory/db-config.mjs')).toBe(
      serverFiles.indexOf('server/canon-memory/index.mjs') + 1,
    );
    expect(serverFiles.some((f) => f.includes('validators.js'))).toBe(false);

    // __CANON_ASSET_RULES__ hashes ONLY src/core/runtime/assets.ts and matches exact frozen SHA-256
    const assetMatch = buildSrc.match(
      /__CANON_ASSET_RULES__:\s*JSON\.stringify\(createHash\('sha256'\)\s*\.update\(readFileSync\('([^']+)','utf8'\)\.replace\(\/\\r\\n\/g,'\\n'\)\)\.digest\('hex'\)\)/,
    );
    expect(assetMatch).toBeTruthy();
    expect(assetMatch![1]).toBe('src/core/runtime/assets.ts');
    const actualAssetHash = createHash('sha256')
      .update(readFileSync(join(ROOT, 'src/core/runtime/assets.ts'), 'utf8').replace(/\r\n/g, '\n'))
      .digest('hex');
    expect(actualAssetHash).toBe(EXPECTED_ASSET_RULES);

    // --server still bundles server/canon-memory/index.mjs with define:rules
    expect(buildSrc).toContain("entryPoints:['server/canon-memory/index.mjs']");
    expect(buildSrc).toContain('define:rules');
    expect(buildSrc).toContain('define:{...define,...rules}');
  });
});

describe('M23 scripts/check-server-db.mjs read-only self-check CLI', () => {
  it('(a) passes on existing ce schema with 7 tables and USAGE/CREATE ok, strictly read-only', async () => {
    const { runDbCheck } = await import('../../scripts/check-server-db.mjs');
    const queries: string[] = [];
    let ended = false;
    let receivedConfig: Record<string, unknown> | undefined;

    class MockPool {
      constructor(cfg: Record<string, unknown>) {
        receivedConfig = cfg;
      }
      on() {}
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('server_version')) {
          return { rows: [{ ok: 1, db: 'canon_memory', ver: '16.4' }] };
        }
        if (sql.includes("nspname = 'ce'")) {
          return { rows: [{ '?column?': 1 }] };
        }
        if (sql.includes('has_schema_privilege')) {
          return { rows: [{ usage_ok: true, create_ok: true }] };
        }
        if (sql.includes('pg_tables')) {
          return { rows: SEVEN_TABLES.map((tablename) => ({ tablename })) };
        }
        throw new Error(`unexpected SQL: ${sql}`);
      }
      async end() {
        ended = true;
      }
    }

    const logs: string[] = [];
    const secretUser = 'local_ce_admin';
    const secretPass = 'TopSecret' + 'Pw42!';
    const secretHost = 'pg.internal.invalid';
    const res = await runDbCheck({
      env: {
        CANON_MEMORY_PG_HOST: secretHost,
        CANON_MEMORY_PG_PORT: '5432',
        CANON_MEMORY_PG_USER: secretUser,
        CANON_MEMORY_PG_PASSWORD: secretPass,
        CANON_MEMORY_PG_DATABASE: 'canon_memory',
      },
      PoolClass: MockPool,
      log: (line: string) => logs.push(line),
    });

    expect(res).toEqual({
      ok: true,
      mode: 'tcp',
      source: 'env-fields',
      schemaExists: true,
      canCreateSchema: true,
      canUseSchema: true,
      tables: SEVEN_TABLES,
      warnings: [],
    });
    expect(receivedConfig?.host).toBe(secretHost);
    expect(ended).toBe(true);
    expect(queries).toHaveLength(4);
    assertReadOnlySql(queries);

    const output = logs.join('\n');
    expect(output).toContain('tcp');
    expect(output).toContain('env-fields');
    expect(output).toContain('7 张');
    expect(output).not.toContain(secretPass);
    expect(output).not.toContain(secretUser);
    expect(output).not.toContain(secretHost);
  });

  it('(b) reports auto-init ready on empty DB without ce schema when db_create_ok is true, with 0 writes', async () => {
    const { runDbCheck } = await import('../../scripts/check-server-db.mjs');
    const queries: string[] = [];
    let ended = false;

    class MockPool {
      on() {}
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('server_version')) {
          return { rows: [{ ok: 1, db: 'canon_memory', ver: '16.2' }] };
        }
        if (sql.includes("nspname = 'ce'")) {
          return { rows: [] };
        }
        if (sql.includes('has_database_privilege')) {
          return { rows: [{ db_create_ok: true }] };
        }
        throw new Error(`unexpected SQL: ${sql}`);
      }
      async end() {
        ended = true;
      }
    }

    const logs: string[] = [];
    const res = await runDbCheck({
      env: {},
      PoolClass: MockPool,
      log: (line: string) => logs.push(line),
    });

    expect(res).toEqual({
      ok: true,
      mode: 'unix',
      source: 'default-unix',
      schemaExists: false,
      canCreateSchema: true,
      canUseSchema: false,
      tables: [],
      warnings: [],
    });
    expect(ended).toBe(true);
    expect(queries).toHaveLength(3);
    assertReadOnlySql(queries);
    expect(logs.join('\n')).toContain('自动建 schema');
  });

  it('(c) fails cleanly on empty DB without ce schema when db_create_ok is false and recommends init-native.sql', async () => {
    const { runDbCheck } = await import('../../scripts/check-server-db.mjs');
    const queries: string[] = [];
    let ended = false;

    class MockPool {
      on() {}
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('server_version')) {
          return { rows: [{ ok: 1, db: 'canon_memory', ver: '15.8' }] };
        }
        if (sql.includes("nspname = 'ce'")) {
          return { rows: [] };
        }
        if (sql.includes('has_database_privilege')) {
          return { rows: [{ db_create_ok: false }] };
        }
        throw new Error(`unexpected SQL: ${sql}`);
      }
      async end() {
        ended = true;
      }
    }

    const logs: string[] = [];
    const res = await runDbCheck({
      env: {},
      PoolClass: MockPool,
      log: (line: string) => logs.push(line),
    });

    expect(res.ok).toBe(false);
    expect(res.schemaExists).toBe(false);
    expect(res.canCreateSchema).toBe(false);
    expect(res.canUseSchema).toBe(false);
    expect(res.tables).toEqual([]);
    expect(res.error).toContain('init-native.sql');
    expect(logs.join('\n')).toContain('init-native.sql');
    expect(ended).toBe(true);
    assertReadOnlySql(queries);
  });

  it('(d) redacts raw URL, password, username, and host on connection failure and issues zero write SQL', async () => {
    const { runDbCheck } = await import('../../scripts/check-server-db.mjs');
    const queries: string[] = [];
    let ended = false;

    const secretUser = 'cloud_owner_99';
    const secretPass = 'UltraSecret' + 'Pass789!';
    const secretHost = 'ep-hidden-cluster.region.invalid';
    const rawUrl = `postgresql://${secretUser}:${secretPass}@${secretHost}:5432/canon_memory?sslmode=require`;

    class FailingPool {
      on() {}
      async query(sql: string) {
        queries.push(sql);
        throw new Error(
          `connect ECONNREFUSED ${rawUrl} password=${secretPass} for user "${secretUser}" at ${secretHost}`,
        );
      }
      async end() {
        ended = true;
      }
    }

    const logs: string[] = [];
    const res = await runDbCheck({
      env: { CANON_MEMORY_DATABASE_URL: rawUrl },
      PoolClass: FailingPool,
      log: (line: string) => logs.push(line),
    });

    expect(res.ok).toBe(false);
    expect(res.mode).toBe('tcp+ssl');
    expect(res.source).toBe('env-url');
    expect(res.error).toBeTruthy();
    expect(ended).toBe(true);
    assertReadOnlySql(queries);

    const combined = `${res.error ?? ''}\n${logs.join('\n')}`;
    expect(combined).not.toContain(rawUrl);
    expect(combined).not.toContain('postgresql://');
    expect(combined).not.toContain(secretPass);
    expect(combined).not.toContain(secretUser);
    expect(combined).not.toContain(secretHost);
  });

  it('(e) handles missing/invalid scope.json cleanly and parses scope.json db warnings without echoing credentials', async () => {
    const { runDbCheck, parseCliArgs } = await import('../../scripts/check-server-db.mjs');

    expect(parseCliArgs(['--scope', '/tmp/scope.json'])).toEqual({ help: false, scopePath: '/tmp/scope.json' });
    expect(parseCliArgs(['--scope=/tmp/scope.json'])).toEqual({ help: false, scopePath: '/tmp/scope.json' });
    expect(parseCliArgs(['--help'])).toEqual({ help: true, scopePath: '' });
    expect(parseCliArgs(['--scope']).error).toBeTruthy();
    expect(parseCliArgs(['--bogus']).error).toBeTruthy();

    const dir = makeTempDir('m23-check-db-');

    // Missing scope.json
    const missing = await runDbCheck({
      scopePath: join(dir, 'nope.json'),
      env: {},
      log: () => {},
    });
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('scope.json');

    // Invalid JSON scope.json
    const badPath = join(dir, 'bad.json');
    writeFileSync(badPath, '{ broken json', 'utf8');
    const invalid = await runDbCheck({
      scopePath: badPath,
      env: {},
      log: () => {},
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toContain('scope.json');

    // Valid scope.json with plaintext password emits non-sensitive warning and never echoes password
    const scopePass = 'PlainScope' + 'Secret55!';
    const validPath = join(dir, 'scope.json');
    writeFileSync(
      validPath,
      JSON.stringify({
        owner: 'default-user',
        universal: true,
        db: { host: '127.0.0.1', port: 5432, user: 'ce_index', password: scopePass, database: 'canon_memory' },
      }),
      'utf8',
    );
    const logs: string[] = [];
    class OkPool {
      on() {}
      async query(sql: string) {
        if (sql.includes('server_version')) return { rows: [{ ok: 1, db: 'canon_memory', ver: '16.1' }] };
        if (sql.includes("nspname = 'ce'")) return { rows: [{ '?column?': 1 }] };
        if (sql.includes('has_schema_privilege')) return { rows: [{ usage_ok: true, create_ok: true }] };
        if (sql.includes('pg_tables')) return { rows: SEVEN_TABLES.map((tablename) => ({ tablename })) };
        return { rows: [] };
      }
      async end() {}
    }

    const okRes = await runDbCheck({
      scopePath: validPath,
      env: {},
      PoolClass: OkPool,
      log: (line: string) => logs.push(line),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.source).toBe('scope-db');
    expect(okRes.mode).toBe('tcp');
    expect(okRes.warnings.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain(scopePass);
    expect(okRes.warnings.join('\n')).not.toContain(scopePass);
  });

  it('(f) fails cleanly when ce exists without CREATE/USAGE privilege and exits 0/1 properly when invoked directly as CLI', async () => {
    const { runDbCheck } = await import('../../scripts/check-server-db.mjs');
    const queries: string[] = [];
    let ended = false;

    class LimitedPool {
      on() {}
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('server_version')) return { rows: [{ ok: 1, db: 'canon_memory', ver: '16.0' }] };
        if (sql.includes("nspname = 'ce'")) return { rows: [{ '?column?': 1 }] };
        if (sql.includes('has_schema_privilege')) return { rows: [{ usage_ok: true, create_ok: false }] };
        if (sql.includes('pg_tables')) return { rows: [{ tablename: 'world_atlas' }] };
        return { rows: [] };
      }
      async end() {
        ended = true;
      }
    }

    const res = await runDbCheck({ env: {}, PoolClass: LimitedPool, log: () => {} });
    expect(res.ok).toBe(false);
    expect(res.schemaExists).toBe(true);
    expect(res.canUseSchema).toBe(true);
    expect(res.canCreateSchema).toBe(false);
    expect(res.tables).toEqual(['world_atlas']);
    expect(res.error).toContain('CREATE');
    expect(res.error).toContain('init-native.sql');
    expect(ended).toBe(true);
    assertReadOnlySql(queries);

    // Direct CLI execution: --help exits 0
    const scriptPath = join(ROOT, 'scripts', 'check-server-db.mjs');
    const helpOut = execFileSync(process.execPath, [scriptPath, '--help'], { encoding: 'utf8' });
    expect(helpOut).toContain('Usage: node scripts/check-server-db.mjs');

    // Direct CLI execution: missing --scope exits 1 cleanly without stack trace
    const dir = makeTempDir('m23-cli-exit-');
    let exitCode = 0;
    let outText = '';
    try {
      execFileSync(process.execPath, [scriptPath, '--scope', join(dir, 'missing.json')], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err: any) {
      exitCode = err.status;
      outText = String(err.stdout || '') + String(err.stderr || '');
    }
    expect(exitCode).toBe(1);
    expect(outText).toContain('scope.json');
    expect(outText).not.toContain('at runDbCheck');
  });
});

describe('M23 checkpoint.ts dbMode parsing & #ce-recall status banner', () => {
  it('formats dbMode labels cleanly and parses valid unix/tcp/tcp+ssl in discoverMemory while ignoring unknown values', async () => {
    vi.resetModules();
    vi.stubGlobal('__CANON_CHECKPOINT__', '');
    vi.stubGlobal('__CANON_FAMILY__', '');
    vi.stubGlobal('__CANON_CHARACTER__', '');
    vi.stubGlobal('__CANON_ASSET_RULES__', '');
    vi.stubGlobal('__CANON_SERVER_RULES__', '');
    vi.stubGlobal('location', { origin: 'https://host.test' });
    vi.stubGlobal('SillyTavern', { getContext: () => ({ getRequestHeaders: () => ({}) }) });

    let capResponse: Record<string, unknown> = { version: 2, namespace: sha256('ns') };
    vi.stubGlobal('fetch', async (input: unknown) => {
      const url = String(input);
      if (url.endsWith('checkpoint.local.json')) return Response.json({ version: 2, universal: true });
      if (url === '/api/plugins/canon-memory/capabilities') return Response.json(capResponse);
      throw new Error(`unexpected fetch: ${url}`);
    });

    const cp = await import('../../src/hosts/sillytavern/checkpoint');

    expect(cp.formatDbModeLabel('unix')).toBe('Socket');
    expect(cp.formatDbModeLabel('tcp')).toBe('本机 TCP');
    expect(cp.formatDbModeLabel('tcp+ssl')).toBe('TCP+SSL');
    expect(cp.formatDbModeLabel('')).toBe('');

    await cp.loadLocalBinding('https://host.test/ext/dist/index.js');

    // Absent dbMode -> ''
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('');

    // 'unix'
    capResponse = { version: 2, namespace: sha256('ns'), dbMode: 'unix' };
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('unix');

    // 'tcp'
    capResponse = { version: 2, namespace: sha256('ns'), dbMode: 'tcp' };
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('tcp');

    // 'tcp+ssl'
    capResponse = { version: 2, namespace: sha256('ns'), dbMode: 'tcp+ssl' };
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('tcp+ssl');

    // Unknown/malformed values are ignored and reset previous mode back to ''
    for (const bad of ['mysql', 'tcp+plain', 'UNIX', '', 123, null, undefined, { mode: 'tcp' }]) {
      capResponse = { version: 2, namespace: sha256('ns'), dbMode: bad };
      await cp.discoverMemory();
      expect(cp.memoryDbMode()).toBe('');
    }
  });

  it('appends subtle dbMode suffix to #ce-recall PostgreSQL banner only when serverDbMode is non-empty and preserves single checkbox', async () => {
    vi.resetModules();
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => map.set(k, String(v)),
      removeItem: (k: string) => map.delete(k),
      clear: () => map.clear(),
    });
    const body = new SimpleEl('body');
    vi.stubGlobal('document', {
      body,
      createElement: (tag: string) => new SimpleEl(tag),
      querySelector: (sel: string) => body.querySelector(sel),
      querySelectorAll: (sel: string) => body.querySelectorAll(sel),
    });

    const { host, engine } = makeEngine();
    await engine.bind(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'), {
      startTick: tick(1, 9, 30),
      mode: 'new',
    });
    await engine.reconcile('t');
    const c = engine.campaign()!;
    const scope = binding(host.chatId()!, c.sessionId, c.branchId, c.packHash);
    const rows = searchRows(c.ledgerRecords);
    const assets = assetRows(c);

    vi.stubGlobal('__CANON_CHECKPOINT__', '');
    vi.stubGlobal('__CANON_FAMILY__', '');
    vi.stubGlobal('__CANON_CHARACTER__', '');
    vi.stubGlobal('__CANON_ASSET_RULES__', '');
    vi.stubGlobal('__CANON_SERVER_RULES__', '');
    vi.stubGlobal('location', { origin: 'https://host.test' });
    vi.stubGlobal('SillyTavern', {
      getContext: () => ({
        accountsEnabled: false,
        getRequestHeaders: () => ({}),
        chat: host.chat.map((m) => ({ mes: m.text, is_user: m.role === 'user' })),
        extensionSettings: {},
        characters: [{ avatar: 'Demo.png' }],
        characterId: 0,
      }),
    });

    const ns = sha256('owner-ns');
    let currentDbMode: string | undefined = 'tcp+ssl';
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('checkpoint.local.json')) return Response.json({ version: 2, universal: true });
      if (url === '/api/plugins/canon-memory/capabilities') {
        return Response.json({ version: 2, namespace: ns, verify: true, ...(currentDbMode ? { dbMode: currentDbMode } : {}) });
      }
      if (url === '/api/plugins/canon-memory/search') {
        const reqBody = JSON.parse(String(init?.body || '{}'));
        return Response.json({
          scope: reqBody.scope,
          proof: sha256(JSON.stringify(rows)),
          count: rows.length,
          assetRules: '',
          assetProof: sha256(JSON.stringify(assets)),
          assetCount: assets.length,
          revision: c.revision,
          hits: [],
          evidence: [],
        });
      }
      if (url === '/api/secrets/read') return Response.json({ api_key_deepseek: [] });
      return new Response('not found', { status: 404 });
    });

    const cp = await import('../../src/hosts/sillytavern/checkpoint');
    await cp.loadLocalBinding('https://host.test/ext/dist/index.js');
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('tcp+ssl');

    const st = host as unknown as StHost;
    cp.installCheckpoint(st, engine);
    expect(scope).toBeTruthy();

    // Sync saved index so dbStatus becomes 'PostgreSQL 已核对 · ...'
    const syncErr = await cp.syncSavedIndex(st, c);
    expect(syncErr).toBe('');

    cp.showRecall(st, engine);
    const dialog = body.querySelector('#ce-recall')!;
    expect(dialog).toBeTruthy();
    // Single checkbox invariant strictly preserved
    expect(dialog.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);

    const expectedBase = `PostgreSQL 已核对 · ${rows.length} 个非保密事件 · 资产与流水 ${assets.length} 条 · 版本 ${c.revision}`;
    expect(dialog.querySelector('.ce-recall-state')?.textContent).toBe(`${expectedBase} · TCP+SSL`);

    // When dbMode is absent (''), banner keeps exact original text with no trailing suffix
    dialog.close();
    currentDbMode = undefined;
    await cp.discoverMemory();
    expect(cp.memoryDbMode()).toBe('');
    cp.showRecall(st, engine);
    const dialog2 = body.querySelector('#ce-recall')!;
    expect(dialog2.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(dialog2.querySelector('.ce-recall-state')?.textContent).toBe(expectedBase);
  });
});
