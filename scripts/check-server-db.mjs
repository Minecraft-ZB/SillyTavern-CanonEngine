#!/usr/bin/env node
// Standalone read-only PostgreSQL connectivity & privilege self-check for canon-memory.
// Strictly read-only: NEVER runs CREATE/INSERT/UPDATE/DELETE and NEVER prints raw URLs, passwords, usernames, or hosts.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDbConfig, redactDbError } from '../server/canon-memory/db-config.mjs';

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrubError(err, poolConfig) {
  let msg = redactDbError(err);
  if (typeof msg !== 'string') msg = String(msg ?? '');
  msg = msg
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_URL]')
    .replace(/(password\s*=\s*)([^\s;,'"]+)/gi, '$1[REDACTED]')
    .replace(/(for\s+(?:user|role)\s+["']?)([^"'\s,;]+)(["']?)/gi, '$1[REDACTED]$3');
  if (typeof poolConfig?.password === 'string' && poolConfig.password.length > 0) {
    msg = msg.split(poolConfig.password).join('[REDACTED]');
  }
  if (typeof poolConfig?.user === 'string' && poolConfig.user.length >= 3) {
    const userRe = new RegExp(escapeRegExp(poolConfig.user) + '(?!ql)', 'g');
    msg = msg.replace(userRe, '[REDACTED_USER]');
  }
  if (typeof poolConfig?.host === 'string' && poolConfig.host.length >= 4) {
    msg = msg.split(poolConfig.host).join('[REDACTED_HOST]');
  }
  return msg;
}

async function loadDefaultPoolClass(scopePath) {
  try {
    const mod = await import('pg');
    const Pool = mod?.Pool || mod?.default?.Pool;
    if (typeof Pool === 'function') return Pool;
  } catch {
    // Fall through to resolve pg relative to scope.json dir or server/canon-memory
  }
  const candidates = [];
  if (scopePath) {
    candidates.push(join(dirname(resolve(scopePath)), 'package.json'));
  }
  candidates.push(fileURLToPath(new URL('../server/canon-memory/package.json', import.meta.url)));
  for (const pkgAnchor of candidates) {
    try {
      const req = createRequire(pkgAnchor);
      const mod = req('pg');
      const Pool = mod?.Pool || mod?.default?.Pool;
      if (typeof Pool === 'function') return Pool;
    } catch {
      // Try next candidate
    }
  }
  throw new Error('未找到 pg 驱动，请先在服务端插件目录执行 npm install --omit=dev 后再运行自检。');
}

export function parseCliArgs(argv = []) {
  let scopePath = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      return { help: true, scopePath: '' };
    }
    if (arg === '--scope') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        return { help: false, scopePath: '', error: '缺少 --scope 文件路径参数' };
      }
      scopePath = next;
      i++;
      continue;
    }
    if (arg.startsWith('--scope=')) {
      const val = arg.slice('--scope='.length).trim();
      if (!val) {
        return { help: false, scopePath: '', error: '缺少 --scope 文件路径参数' };
      }
      scopePath = val;
      continue;
    }
    return { help: false, scopePath: '', error: `未知参数: ${arg}` };
  }
  return { help: false, scopePath };
}

/**
 * Run a strictly read-only PostgreSQL connectivity and privilege self-check.
 * @param {{
 *   scopePath?: string;
 *   env?: Record<string, string | undefined>;
 *   PoolClass?: new (config: Record<string, any>) => {
 *     query: (sql: string, params?: any[]) => Promise<any>;
 *     end?: () => Promise<void>;
 *     on?: (event: string, listener: (...args: any[]) => void) => void;
 *   };
 *   log?: (line: string) => void;
 * }} [options]
 */
export async function runDbCheck({
  scopePath = '',
  env = process.env,
  PoolClass = undefined,
  log = console.log,
} = {}) {
  const emit = typeof log === 'function' ? log : () => {};
  let scopeConfig = {};

  if (scopePath) {
    let raw;
    try {
      raw = await readFile(scopePath, 'utf8');
    } catch (err) {
      const reason = err?.code === 'ENOENT' ? '文件不存在' : err?.code || '无法读取';
      const error = `无法读取 scope.json（${reason}），请检查 --scope 路径。`;
      emit(`[canon-memory] ${error}`);
      return {
        ok: false,
        mode: '',
        source: '',
        schemaExists: false,
        canCreateSchema: false,
        canUseSchema: false,
        tables: [],
        warnings: [],
        error,
      };
    }
    try {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('scope.json 必须是 JSON 对象');
      }
      scopeConfig = parsed;
    } catch (err) {
      const error = `scope.json JSON 格式无效：${scrubError(err, undefined)}`;
      emit(`[canon-memory] ${error}`);
      return {
        ok: false,
        mode: '',
        source: '',
        schemaExists: false,
        canCreateSchema: false,
        canUseSchema: false,
        tables: [],
        warnings: [],
        error,
      };
    }
  }

  let resolved;
  try {
    resolved = resolveDbConfig(scopeConfig, env);
  } catch (err) {
    const error = `数据库配置无效：${scrubError(err, undefined)}`;
    emit(`[canon-memory] ${error}`);
    return {
      ok: false,
      mode: '',
      source: '',
      schemaExists: false,
      canCreateSchema: false,
      canUseSchema: false,
      tables: [],
      warnings: [],
      error,
    };
  }

  const { poolConfig, mode, source } = resolved;
  const warnings = Array.isArray(resolved.warnings)
    ? resolved.warnings.map((w) => scrubError(new Error(String(w)), poolConfig))
    : [];

  emit(`[canon-memory] 数据库自检（只读）· 模式: ${mode} · 来源: ${source}`);
  for (const w of warnings) {
    emit(`[canon-memory] 警告: ${w}`);
  }

  let pool;
  try {
    const PoolCtor = PoolClass ?? (await loadDefaultPoolClass(scopePath));
    pool = new PoolCtor(poolConfig);
    pool.on?.('error', () => {});

    const ping = await pool.query(
      "SELECT 1 AS ok, current_database() AS db, current_setting('server_version') AS ver",
    );
    const ver = typeof ping?.rows?.[0]?.ver === 'string' ? ping.rows[0].ver.trim() : '';
    emit(`[canon-memory] 连接成功${ver ? ` · PostgreSQL ${ver}` : ''}`);

    const ns = await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'ce'");
    const schemaExists = Array.isArray(ns?.rows) && ns.rows.length > 0;

    if (schemaExists) {
      const priv = await pool.query(
        "SELECT has_schema_privilege('ce', 'USAGE') AS usage_ok, has_schema_privilege('ce', 'CREATE') AS create_ok",
      );
      const canUseSchema = Boolean(priv?.rows?.[0]?.usage_ok);
      const canCreateSchema = Boolean(priv?.rows?.[0]?.create_ok);

      const tbl = await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'ce' ORDER BY tablename",
      );
      const tables = Array.isArray(tbl?.rows)
        ? tbl.rows.map((r) => String(r?.tablename || '')).filter(Boolean)
        : [];

      emit(
        `[canon-memory] schema ce 已存在 · USAGE=${canUseSchema ? '是' : '否'} · CREATE=${canCreateSchema ? '是' : '否'} · 现有表 ${tables.length} 张${tables.length ? ` (${tables.join(', ')})` : ''}`,
      );

      if (!canUseSchema || !canCreateSchema) {
        const missing = [!canUseSchema && 'USAGE', !canCreateSchema && 'CREATE'].filter(Boolean).join('/');
        const error = `当前数据库账号缺少 schema ce 的 ${missing} 权限，请使用管理员参考 server/canon-memory/init-native.sql 授权。`;
        emit(`[canon-memory] 自检未通过：${error}`);
        return {
          ok: false,
          mode,
          source,
          schemaExists: true,
          canCreateSchema,
          canUseSchema,
          tables,
          warnings,
          error,
        };
      }

      emit('[canon-memory] 自检通过：可直接启动 SillyTavern / Luker。');
      return {
        ok: true,
        mode,
        source,
        schemaExists: true,
        canCreateSchema,
        canUseSchema,
        tables,
        warnings,
      };
    }

    const dbPriv = await pool.query(
      "SELECT has_database_privilege(current_database(), 'CREATE') AS db_create_ok",
    );
    const canCreateSchema = Boolean(dbPriv?.rows?.[0]?.db_create_ok);

    if (canCreateSchema) {
      emit(
        '[canon-memory] schema ce 尚未创建，当前账号具备数据库 CREATE 权限，首次运行将自动建 schema 与数据表（本次自检仅只读，未写入）。',
      );
      emit('[canon-memory] 自检通过：可直接启动 SillyTavern / Luker。');
      return {
        ok: true,
        mode,
        source,
        schemaExists: false,
        canCreateSchema: true,
        canUseSchema: false,
        tables: [],
        warnings,
      };
    }

    const error =
      'schema ce 尚未创建，且当前数据库账号缺少数据库 CREATE 权限，首次运行无法自动建 schema；请使用管理员执行 server/canon-memory/init-native.sql 预先初始化。';
    emit(`[canon-memory] 自检未通过：${error}`);
    return {
      ok: false,
      mode,
      source,
      schemaExists: false,
      canCreateSchema: false,
      canUseSchema: false,
      tables: [],
      warnings,
      error,
    };
  } catch (err) {
    const error = scrubError(err, poolConfig);
    emit(`[canon-memory] 数据库自检失败：${error}`);
    return {
      ok: false,
      mode,
      source,
      schemaExists: false,
      canCreateSchema: false,
      canUseSchema: false,
      tables: [],
      warnings,
      error,
    };
  } finally {
    if (pool && typeof pool.end === 'function') {
      try {
        await pool.end();
      } catch {
        // ignore close failure
      }
    }
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    const scriptPath = resolve(fileURLToPath(import.meta.url));
    const invokedPath = resolve(process.argv[1]);
    return process.platform === 'win32'
      ? scriptPath.toLowerCase() === invokedPath.toLowerCase()
      : scriptPath === invokedPath;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log('Usage: node scripts/check-server-db.mjs [--scope <path/to/scope.json>]');
    process.exit(0);
  }
  if (parsed.error) {
    console.error(`[canon-memory] ${parsed.error}`);
    console.error('Usage: node scripts/check-server-db.mjs [--scope <path/to/scope.json>]');
    process.exit(1);
  }
  const result = await runDbCheck({ scopePath: parsed.scopePath });
  process.exit(result.ok ? 0 : 1);
}
