import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_UNIX_DB,
  ensureSchema,
  redactDbError,
  resetSchemaCache,
  resolveDbConfig,
} from '../../server/canon-memory/db-config.mjs';

describe('M23 db-config.mjs & native PostgreSQL templates', () => {
  beforeEach(() => {
    resetSchemaCache();
  });

  describe('DEFAULT_UNIX_DB & zero-config fallback', () => {
    it('exports frozen DEFAULT_UNIX_DB matching Docker Luker defaults', () => {
      expect(Object.isFrozen(DEFAULT_UNIX_DB)).toBe(true);
      expect(DEFAULT_UNIX_DB).toEqual({
        host: '/run/canon-memory',
        user: 'ce_index',
        port: 5432,
        database: 'canon_memory',
      });
    });

    it('falls back to exact legacy makePool defaults with no ssl key when unconfigured', () => {
      const res = resolveDbConfig({}, {});
      expect(res.mode).toBe('unix');
      expect(res.source).toBe('default-unix');
      expect(res.warnings).toEqual([]);
      expect(res.poolConfig).toEqual({
        host: '/run/canon-memory',
        user: 'ce_index',
        port: 5432,
        database: 'canon_memory',
        max: 6,
        connectionTimeoutMillis: 3000,
        statement_timeout: 15000,
        idle_in_transaction_session_timeout: 5000,
      });
      expect('ssl' in res.poolConfig).toBe(false);
    });

    it('treats empty scopeConfig.db object as unconfigured and falls back to default-unix', () => {
      const res = resolveDbConfig({ owner: 'alice', db: {} }, {});
      expect(res.source).toBe('default-unix');
      expect(res.mode).toBe('unix');
    });
  });

  describe('Strict env isolation (ignores generic DATABASE_URL and PG* vars)', () => {
    it('100% ignores DATABASE_URL, PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE, PGSSLMODE', () => {
      const foreignEnv = {
        DATABASE_URL: 'postgresql://hijack:secret@evil.example.com:5432/other_app?sslmode=require',
        PGHOST: '10.99.0.1',
        PGPORT: '6432',
        PGUSER: 'unrelated_user',
        PGPASSWORD: 'unrelated_password',
        PGDATABASE: 'unrelated_db',
        PGSSLMODE: 'require',
      };
      const res = resolveDbConfig({}, foreignEnv);
      expect(res.source).toBe('default-unix');
      expect(res.mode).toBe('unix');
      expect(res.poolConfig.host).toBe('/run/canon-memory');
      expect(res.poolConfig.user).toBe('ce_index');
      expect(res.poolConfig.database).toBe('canon_memory');
      expect('password' in res.poolConfig).toBe(false);
    });

    it('does not leak generic PGPASSWORD into scopeConfig.db', () => {
      const res = resolveDbConfig(
        { db: { host: '127.0.0.1', user: 'ce_index', database: 'canon_memory' } },
        { PGPASSWORD: 'wrong-app-password', DATABASE_URL: 'postgres://x:y@z/w' },
      );
      expect(res.source).toBe('scope-db');
      expect(res.poolConfig.host).toBe('127.0.0.1');
      expect('password' in res.poolConfig).toBe(false);
    });
  });

  describe('Strict priority order: env-url > env-fields > scope-db > default-unix', () => {
    it('prefers CANON_MEMORY_DATABASE_URL over CANON_MEMORY_PG_* and scopeConfig.db', () => {
      const res = resolveDbConfig(
        { db: { host: 'scope.local', port: 5434, user: 'scope_u', database: 'scope_db' } },
        {
          CANON_MEMORY_DATABASE_URL: 'postgresql://url_u:url_p@url.local:5433/url_db?sslmode=disable',
          CANON_MEMORY_PG_HOST: 'fields.local',
          CANON_MEMORY_PG_PORT: '5435',
          CANON_MEMORY_PG_USER: 'fields_u',
          CANON_MEMORY_PG_PASSWORD: 'fields_p',
          CANON_MEMORY_PG_DATABASE: 'fields_db',
        },
      );
      expect(res.source).toBe('env-url');
      expect(res.mode).toBe('tcp');
      expect(res.poolConfig).toMatchObject({
        host: 'url.local',
        port: 5433,
        user: 'url_u',
        password: 'url_p',
        database: 'url_db',
        ssl: false,
      });
    });

    it('prefers CANON_MEMORY_PG_* fields over scopeConfig.db', () => {
      const res = resolveDbConfig(
        { db: { host: 'scope.local', port: 5434, user: 'scope_u', database: 'scope_db' } },
        {
          CANON_MEMORY_PG_HOST: 'fields.local',
          CANON_MEMORY_PG_PORT: '5435',
          CANON_MEMORY_PG_USER: 'fields_u',
          CANON_MEMORY_PG_PASSWORD: 'fields_p',
          CANON_MEMORY_PG_DATABASE: 'fields_db',
        },
      );
      expect(res.source).toBe('env-fields');
      expect(res.mode).toBe('tcp');
      expect(res.poolConfig).toMatchObject({
        host: 'fields.local',
        port: 5435,
        user: 'fields_u',
        password: 'fields_p',
        database: 'fields_db',
        ssl: false,
        connectionTimeoutMillis: 5000,
      });
    });

    it('uses scopeConfig.db when dedicated env URL and primary env fields are absent', () => {
      const res = resolveDbConfig(
        { db: { host: '127.0.0.1', port: 5432, user: 'ce_index', database: 'canon_memory' } },
        {},
      );
      expect(res.source).toBe('scope-db');
      expect(res.mode).toBe('tcp');
      expect(res.poolConfig.host).toBe('127.0.0.1');
    });
  });

  describe('CANON_MEMORY_DATABASE_URL parsing & cloud PG / TLS sslmode variants', () => {
    it('parses Neon-style URL stripping sslmode and channel_binding into explicit pool fields', () => {
      const res = resolveDbConfig(
        {},
        {
          CANON_MEMORY_DATABASE_URL:
            'postgresql://neondb_owner:p%40ss%2Fw0rd@ep-cool-river-123.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
        },
      );
      expect(res.source).toBe('env-url');
      expect(res.mode).toBe('tcp+ssl');
      expect(res.warnings).toEqual([]);
      expect('connectionString' in res.poolConfig).toBe(false);
      expect('sslmode' in res.poolConfig).toBe(false);
      expect('channel_binding' in res.poolConfig).toBe(false);
      expect(res.poolConfig).toEqual({
        host: 'ep-cool-river-123.us-east-2.aws.neon.tech',
        port: 5432,
        user: 'neondb_owner',
        password: 'p@ss/w0rd',
        database: 'neondb',
        ssl: { rejectUnauthorized: true },
        max: 6,
        connectionTimeoutMillis: 5000,
        statement_timeout: 15000,
        idle_in_transaction_session_timeout: 5000,
      });
    });

    it('parses Supabase pooler URL with custom port and postgres:// scheme', () => {
      const res = resolveDbConfig(
        {},
        {
          CANON_MEMORY_DATABASE_URL:
            'postgres://postgres.projref:supa%21pass@aws-0-us-west-1.pooler.supabase.com:6543/postgres?sslmode=require',
        },
      );
      expect(res.source).toBe('env-url');
      expect(res.mode).toBe('tcp+ssl');
      expect(res.poolConfig).toMatchObject({
        host: 'aws-0-us-west-1.pooler.supabase.com',
        port: 6543,
        user: 'postgres.projref',
        password: 'supa!pass',
        database: 'postgres',
        ssl: { rejectUnauthorized: true },
      });
    });

    it('parses Unix socket URLs (?host=/run/canon-memory, user@/db?host=..., and percent-encoded)', () => {
      const r1 = resolveDbConfig(
        {},
        { CANON_MEMORY_DATABASE_URL: 'postgresql:///canon_memory?host=/run/canon-memory' },
      );
      expect(r1.source).toBe('env-url');
      expect(r1.mode).toBe('unix');
      expect(r1.poolConfig.host).toBe('/run/canon-memory');
      expect(r1.poolConfig.database).toBe('canon_memory');
      expect(r1.poolConfig.connectionTimeoutMillis).toBe(3000);
      expect('ssl' in r1.poolConfig).toBe(false);

      const r2 = resolveDbConfig(
        {},
        { CANON_MEMORY_DATABASE_URL: 'postgresql://ce_index@/custom_db?host=/var/run/postgresql' },
      );
      expect(r2.mode).toBe('unix');
      expect(r2.poolConfig.host).toBe('/var/run/postgresql');
      expect(r2.poolConfig.user).toBe('ce_index');
      expect(r2.poolConfig.database).toBe('custom_db');

      const r3 = resolveDbConfig(
        {},
        { CANON_MEMORY_DATABASE_URL: 'postgresql://%2Frun%2Fcanon-memory/canon_memory' },
      );
      expect(r3.mode).toBe('unix');
      expect(r3.poolConfig.host).toBe('/run/canon-memory');
    });

    it('parses IPv6 host and defaults missing database name to canon_memory', () => {
      const res = resolveDbConfig(
        {},
        { CANON_MEMORY_DATABASE_URL: 'postgresql://u:p@[::1]:5433/?sslmode=disable' },
      );
      expect(res.mode).toBe('tcp');
      expect(res.poolConfig).toMatchObject({
        host: '::1',
        port: 5433,
        user: 'u',
        password: 'p',
        database: 'canon_memory',
        ssl: false,
      });
    });

    it('handles every sslmode variant and CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED correctly', () => {
      const base = 'postgresql://u:p@db.example.com:5432/canon_memory';

      for (const mode of ['disable', 'false', '0', 'allow']) {
        const res = resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: `${base}?sslmode=${mode}` });
        expect(res.mode, mode).toBe('tcp');
        expect(res.poolConfig.ssl, mode).toBe(false);
      }

      const noVerify = resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: `${base}?sslmode=no-verify` });
      expect(noVerify.mode).toBe('tcp+ssl');
      expect(noVerify.poolConfig.ssl).toEqual({ rejectUnauthorized: false });

      const reqDefault = resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: `${base}?sslmode=require` });
      expect(reqDefault.mode).toBe('tcp+ssl');
      expect(reqDefault.poolConfig.ssl).toEqual({ rejectUnauthorized: true });

      const reqRelaxed = resolveDbConfig(
        {},
        {
          CANON_MEMORY_DATABASE_URL: `${base}?sslmode=require`,
          CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED: 'false',
        },
      );
      expect(reqRelaxed.mode).toBe('tcp+ssl');
      expect(reqRelaxed.poolConfig.ssl).toEqual({ rejectUnauthorized: false });

      const reqZero = resolveDbConfig(
        {},
        {
          CANON_MEMORY_DATABASE_URL: `${base}?sslmode=require`,
          CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED: '0',
        },
      );
      expect(reqZero.poolConfig.ssl).toEqual({ rejectUnauthorized: false });

      const prefer = resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: `${base}?sslmode=prefer` });
      expect(prefer.mode).toBe('tcp+ssl');
      expect(prefer.poolConfig.ssl).toEqual({ rejectUnauthorized: true });

      // verify-ca and verify-full MUST enforce rejectUnauthorized: true even if env tries to disable it.
      for (const strictMode of ['verify-ca', 'verify-full']) {
        const strictRes = resolveDbConfig(
          {},
          {
            CANON_MEMORY_DATABASE_URL: `${base}?sslmode=${strictMode}`,
            CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED: 'false',
          },
        );
        expect(strictRes.mode, strictMode).toBe('tcp+ssl');
        expect(strictRes.poolConfig.ssl, strictMode).toEqual({ rejectUnauthorized: true });
        expect(strictRes.warnings.length, strictMode).toBe(1);
      }

      // Falls back to CANON_MEMORY_PG_SSL when URL omits sslmode.
      const envSslFallback = resolveDbConfig(
        {},
        { CANON_MEMORY_DATABASE_URL: base, CANON_MEMORY_PG_SSL: 'true' },
      );
      expect(envSslFallback.mode).toBe('tcp+ssl');
      expect(envSslFallback.poolConfig.ssl).toEqual({ rejectUnauthorized: true });
    });

    it('rejects invalid URL, protocol, port, or sslmode without leaking raw secrets', () => {
      const secretUrl = 'http://admin:SuperSecretPass99@internal.secret.host:5432/db';
      let caught: Error | undefined;
      try {
        resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: secretUrl });
      } catch (e) {
        caught = e as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught!.message).not.toContain('SuperSecretPass99');
      expect(caught!.message).not.toContain('internal.secret.host');
      expect(caught!.message).not.toContain('admin');

      expect(() =>
        resolveDbConfig({}, { CANON_MEMORY_DATABASE_URL: 'not a valid url secret=abc' }),
      ).toThrow(/Invalid CANON_MEMORY_DATABASE_URL format/);

      expect(() =>
        resolveDbConfig(
          {},
          { CANON_MEMORY_DATABASE_URL: 'postgresql://u:p@localhost:0/canon_memory' },
        ),
      ).toThrow(/port/i);

      expect(() =>
        resolveDbConfig(
          {},
          { CANON_MEMORY_DATABASE_URL: 'postgresql://u:p@localhost:99999/canon_memory' },
        ),
      ).toThrow(/Invalid CANON_MEMORY_DATABASE_URL format/);

      expect(() =>
        resolveDbConfig(
          {},
          { CANON_MEMORY_PG_HOST: '127.0.0.1', CANON_MEMORY_PG_PORT: '99999' },
        ),
      ).toThrow(/port/i);

      expect(() =>
        resolveDbConfig(
          {},
          { CANON_MEMORY_DATABASE_URL: 'postgresql://u:p@localhost:5432/canon_memory?sslmode=bogus' },
        ),
      ).toThrow(/sslmode/i);
    });
  });

  describe('Dedicated CANON_MEMORY_PG_* fields', () => {
    it('supports unix socket host, TCP host, and TCP+SSL via dedicated env fields', () => {
      const unix = resolveDbConfig({}, { CANON_MEMORY_PG_HOST: '/var/run/postgresql' });
      expect(unix.source).toBe('env-fields');
      expect(unix.mode).toBe('unix');
      expect(unix.poolConfig.connectionTimeoutMillis).toBe(3000);
      expect('ssl' in unix.poolConfig).toBe(false);

      const tcpSsl = resolveDbConfig(
        {},
        {
          CANON_MEMORY_PG_HOST: 'db.cloud.example',
          CANON_MEMORY_PG_PORT: '5433',
          CANON_MEMORY_PG_USER: 'ce_cloud',
          CANON_MEMORY_PG_PASSWORD: '  keep-spaces  ',
          CANON_MEMORY_PG_DATABASE: 'wl_prod',
          CANON_MEMORY_PG_SSL: 'require',
          CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED: 'false',
        },
      );
      expect(tcpSsl.source).toBe('env-fields');
      expect(tcpSsl.mode).toBe('tcp+ssl');
      expect(tcpSsl.poolConfig).toMatchObject({
        host: 'db.cloud.example',
        port: 5433,
        user: 'ce_cloud',
        password: '  keep-spaces  ',
        database: 'wl_prod',
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: 5000,
      });
    });
  });

  describe('scope.json db config & password merging / credential warnings', () => {
    it('merges CANON_MEMORY_PG_PASSWORD into non-sensitive scopeConfig.db cleanly with zero warnings', () => {
      const res = resolveDbConfig(
        {
          owner: 'alice',
          db: {
            host: '127.0.0.1',
            port: 5432,
            user: 'ce_index',
            database: 'canon_memory',
            sslMode: 'require',
          },
        },
        {
          CANON_MEMORY_PG_PASSWORD: 'env-only-password',
          CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED: 'false',
        },
      );
      expect(res.source).toBe('scope-db');
      expect(res.mode).toBe('tcp+ssl');
      expect(res.warnings).toEqual([]);
      expect(res.poolConfig).toMatchObject({
        host: '127.0.0.1',
        port: 5432,
        user: 'ce_index',
        password: 'env-only-password',
        database: 'canon_memory',
        ssl: { rejectUnauthorized: false },
      });
    });

    it('emits Chinese warning when scope.json contains plaintext password without echoing the secret', () => {
      const secret = 'PlaintextScopeSecret_8842!';
      const res = resolveDbConfig(
        {
          db: {
            host: '127.0.0.1',
            port: 5432,
            user: 'ce_index',
            database: 'canon_memory',
            password: secret,
          },
        },
        {},
      );
      expect(res.source).toBe('scope-db');
      expect(res.poolConfig.password).toBe(secret);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toContain('scope.json');
      expect(res.warnings[0]).toContain('CANON_MEMORY_DATABASE_URL');
      expect(res.warnings[0]).not.toContain(secret);

      // Env password takes precedence over scope.json plaintext password while still warning.
      const envOverride = resolveDbConfig(
        { db: { host: '127.0.0.1', password: secret } },
        { CANON_MEMORY_PG_PASSWORD: 'stronger-env-pass' },
      );
      expect(envOverride.source).toBe('scope-db');
      expect(envOverride.poolConfig.password).toBe('stronger-env-pass');
      expect(envOverride.warnings).toHaveLength(1);
      expect(envOverride.warnings[0]).not.toContain(secret);
      expect(envOverride.warnings[0]).not.toContain('stronger-env-pass');
    });

    it('warns on scope.json connectionString without echoing it and parses explicit poolConfig', () => {
      const conn = 'postgresql://ce_u:ScopeConnSecret!@rds.example.internal:5432/wl?sslmode=no-verify';
      const res = resolveDbConfig({ db: { connectionString: conn } }, {});
      expect(res.source).toBe('scope-db');
      expect(res.mode).toBe('tcp+ssl');
      expect(res.poolConfig).toMatchObject({
        host: 'rds.example.internal',
        port: 5432,
        user: 'ce_u',
        password: 'ScopeConnSecret!',
        database: 'wl',
        ssl: { rejectUnauthorized: false },
      });
      expect('connectionString' in res.poolConfig).toBe(false);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).not.toContain('ScopeConnSecret');
      expect(res.warnings[0]).not.toContain('rds.example.internal');
    });
  });

  describe('redactDbError()', () => {
    it('strips full postgresql:// / postgres:// URLs, credentials, IPs, and hostnames', () => {
      const err1 = new Error(
        'failed to connect to postgresql://ce_admin:TopSecret123!@ep-hidden.us-east-2.aws.neon.tech:5432/neondb?sslmode=require',
      );
      const s1 = redactDbError(err1);
      expect(s1).not.toContain('ce_admin');
      expect(s1).not.toContain('TopSecret123');
      expect(s1).not.toContain('ep-hidden');
      expect(s1).toContain('[redacted-db-url]');

      const err2 = new Error(
        "conninfo error: host=10.20.30.40 port=5432 user=pg_root password='My Secret Pass' dbname=canon_memory",
      );
      const s2 = redactDbError(err2);
      expect(s2).not.toContain('10.20.30.40');
      expect(s2).not.toContain('pg_root');
      expect(s2).not.toContain('My Secret Pass');
      expect(s2).toContain('password=[redacted]');

      const err3 = Object.assign(new Error('connect ECONNREFUSED 192.168.1.99:5432'), {
        code: 'ECONNREFUSED',
      });
      const s3 = redactDbError(err3);
      expect(s3).toContain('ECONNREFUSED');
      expect(s3).not.toContain('192.168.1.99');

      const err4 = new Error('getaddrinfo ENOTFOUND secret-db.private.corp');
      const s4 = redactDbError(err4);
      expect(s4).toContain('ENOTFOUND');
      expect(s4).not.toContain('secret-db.private.corp');

      const err5 = Object.assign(new Error('password authentication failed for user "ce_prod"'), {
        code: '28P01',
      });
      const s5 = redactDbError(err5);
      expect(s5).toContain('28P01');
      expect(s5).not.toContain('ce_prod');

      const err6 = new Error(
        'no pg_hba.conf entry for host "203.0.113.5", user "ce_index", database "canon_memory"',
      );
      const s6 = redactDbError(err6);
      expect(s6).not.toContain('203.0.113.5');
      expect(s6).not.toContain('ce_index');
    });

    it('handles IPv6, AggregateError, null/undefined, and truncates to <= 200 chars', () => {
      const agg = new AggregateError(
        [Object.assign(new Error('connect ECONNREFUSED ::1:5432'), { code: 'ECONNREFUSED' })],
        '',
      );
      const sAgg = redactDbError(agg);
      expect(sAgg).toContain('ECONNREFUSED');
      expect(sAgg).not.toContain('::1');

      expect(redactDbError(null)).toBe('database error');
      expect(redactDbError(undefined)).toBe('database error');

      const longMsg = redactDbError(new Error('database failure ' + 'a'.repeat(500)));
      expect(longMsg.length).toBeLessThanOrEqual(200);
      expect(longMsg.endsWith('...')).toBe(true);
    });
  });

  describe('ensureSchema(pool) & resetSchemaCache(pool)', () => {
    it('skips CREATE SCHEMA when pg_namespace already contains ce (minimal-privilege Docker safe)', async () => {
      const queries: string[] = [];
      const pool = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql);
          if (sql.includes('pg_namespace')) return { rows: [{ '?column?': 1 }] };
          if (sql.includes('CREATE SCHEMA')) {
            throw Object.assign(new Error('permission denied for database canon_memory'), {
              code: '42501',
            });
          }
          return { rows: [] };
        }),
      };

      await ensureSchema(pool);
      await ensureSchema(pool); // cached hit

      expect(queries).toEqual(["SELECT 1 FROM pg_namespace WHERE nspname = 'ce'"]);
      expect(pool.query).toHaveBeenCalledTimes(1);
    });

    it('creates schema ce once on an empty database and deduplicates concurrent callers', async () => {
      let releaseCheck!: () => void;
      const checkGate = new Promise<void>((r) => {
        releaseCheck = r;
      });
      const queries: string[] = [];
      const pool = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql);
          if (sql.includes('pg_namespace')) {
            await checkGate;
            return { rows: [] };
          }
          return { rows: [] };
        }),
      };

      const p1 = ensureSchema(pool);
      const p2 = ensureSchema(pool);
      const p3 = ensureSchema(pool);
      expect(p1).toBe(p2);
      expect(p2).toBe(p3);

      releaseCheck();
      await Promise.all([p1, p2, p3]);

      expect(queries).toEqual([
        "SELECT 1 FROM pg_namespace WHERE nspname = 'ce'",
        'CREATE SCHEMA IF NOT EXISTS ce',
      ]);
      expect(pool.query).toHaveBeenCalledTimes(2);
    });

    it('swallows PostgreSQL concurrent race codes 23505 and 42P06 cleanly', async () => {
      for (const code of ['23505', '42P06']) {
        const pool = {
          query: vi.fn(async (sql: string) => {
            if (sql.includes('pg_namespace')) return { rows: [] };
            throw Object.assign(new Error('concurrent schema creation'), { code });
          }),
        };
        await expect(ensureSchema(pool)).resolves.toBeUndefined();
        // Remains cached after race resolution.
        await expect(ensureSchema(pool)).resolves.toBeUndefined();
        expect(pool.query).toHaveBeenCalledTimes(2);
      }
    });

    it('clears WeakMap cache on failure so transient outage recovers on next call', async () => {
      let attempt = 0;
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('pg_namespace')) {
            attempt++;
            if (attempt === 1) throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
            return { rows: [] };
          }
          return { rows: [] };
        }),
      };

      await expect(ensureSchema(pool)).rejects.toThrow('connection refused');
      await expect(ensureSchema(pool)).resolves.toBeUndefined();
      expect(attempt).toBe(2);
      expect(pool.query).toHaveBeenCalledTimes(3);
    });

    it('clears cache on CREATE SCHEMA permission error and isolates pools via resetSchemaCache(pool)', async () => {
      let allowCreate = false;
      const poolA = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('pg_namespace')) return { rows: [] };
          if (!allowCreate) throw Object.assign(new Error('permission denied'), { code: '42501' });
          return { rows: [] };
        }),
      };
      const poolB = {
        query: vi.fn(async () => ({ rows: [{ '?column?': 1 }] })),
      };

      await expect(ensureSchema(poolA)).rejects.toMatchObject({ code: '42501' });
      await ensureSchema(poolB);

      allowCreate = true;
      await expect(ensureSchema(poolA)).resolves.toBeUndefined();

      resetSchemaCache(poolA);
      await ensureSchema(poolA); // re-runs after targeted reset
      await ensureSchema(poolB); // still cached!
      expect(poolB.query).toHaveBeenCalledTimes(1);
    });
  });

  describe('Native template files (package.json & init-native.sql)', () => {
    it('ships valid minimal ESM server/canon-memory/package.json with pg dependency', () => {
      const pkgPath = join(process.cwd(), 'server', 'canon-memory', 'package.json');
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      expect(pkg).toEqual({
        name: 'worldloom-canon-memory',
        private: true,
        type: 'module',
        main: 'index.mjs',
        dependencies: {
          pg: '^8.13.1',
        },
      });
    });

    it('ships least-privilege server/canon-memory/init-native.sql with placeholder password only', () => {
      const sqlPath = join(process.cwd(), 'server', 'canon-memory', 'init-native.sql');
      const sql = readFileSync(sqlPath, 'utf8');
      expect(sql).toContain('CREATE ROLE ce_index');
      expect(sql).toContain('NOSUPERUSER');
      expect(sql).toContain('CREATE DATABASE canon_memory');
      expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS ce AUTHORIZATION ce_index');
      expect(sql).toContain('REPLACE_WITH_STRONG_PASSWORD');
    });
  });
});
