import { URL } from 'node:url';

export const DEFAULT_UNIX_DB = Object.freeze({
  host: '/run/canon-memory',
  user: 'ce_index',
  port: 5432,
  database: 'canon_memory',
});

const SCOPE_CREDENTIAL_WARNING =
  '检测到 scope.json 中包含数据库凭据，强烈建议改用 CANON_MEMORY_DATABASE_URL 或 CANON_MEMORY_PG_PASSWORD 环境变量';

const SSL_VERIFY_OVERRIDE_WARNING =
  'sslmode=verify-ca/verify-full 强制校验服务器证书，已忽略 CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED=false';

const BASE_POOL_OPTIONS = Object.freeze({
  max: 6,
  statement_timeout: 15000,
  idle_in_transaction_session_timeout: 5000,
});

function readTrimmedEnv(env, key) {
  const value = env?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function readRawEnv(env, key) {
  const value = env?.[key];
  return typeof value === 'string' && value.length > 0 ? value : '';
}

function safeDecode(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error(`Invalid percent-encoding in ${label}`);
  }
}

function parsePort(value) {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_UNIX_DB.port;
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 1 && value <= 65535) return value;
    throw new Error('Invalid PostgreSQL port (expected integer 1-65535)');
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return DEFAULT_UNIX_DB.port;
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
    }
  }
  throw new Error('Invalid PostgreSQL port (expected integer 1-65535)');
}

function parseOptionalBool(value, label) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    if (!norm) return undefined;
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
  }
  throw new Error(`Invalid ${label} boolean value`);
}

function resolveSslOption(rawMode, rawRejectUnauthorized, warnings) {
  const rejectUnauthorized = parseOptionalBool(
    rawRejectUnauthorized,
    'CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED',
  );

  if (rawMode === undefined || rawMode === null || rawMode === '') {
    return { enabled: false, ssl: false };
  }

  if (typeof rawMode === 'object') {
    const objReject = parseOptionalBool(
      rawMode.rejectUnauthorized,
      'scope.db.ssl.rejectUnauthorized',
    );
    const effective =
      rejectUnauthorized !== undefined
        ? rejectUnauthorized
        : objReject !== undefined
          ? objReject
          : true;
    return { enabled: true, ssl: { rejectUnauthorized: effective } };
  }

  let modeStr = '';
  if (typeof rawMode === 'boolean') {
    modeStr = rawMode ? 'true' : 'false';
  } else if (typeof rawMode === 'string') {
    modeStr = rawMode.trim().toLowerCase();
  } else {
    throw new Error('Invalid PostgreSQL sslmode value');
  }

  if (!modeStr) return { enabled: false, ssl: false };

  switch (modeStr) {
    case 'disable':
    case 'false':
    case '0':
    case 'allow':
      return { enabled: false, ssl: false };
    case 'no-verify':
      return { enabled: true, ssl: { rejectUnauthorized: false } };
    case 'require':
    case 'prefer':
    case 'true':
    case '1':
      return { enabled: true, ssl: { rejectUnauthorized: rejectUnauthorized !== false } };
    case 'verify-ca':
    case 'verify-full':
      if (rejectUnauthorized === false) {
        warnings.push(SSL_VERIFY_OVERRIDE_WARNING);
      }
      return { enabled: true, ssl: { rejectUnauthorized: true } };
    default:
      throw new Error('Invalid PostgreSQL sslmode value');
  }
}

function normalizeHost(rawHost, label) {
  const trimmed = typeof rawHost === 'string' ? rawHost.trim() : '';
  if (!trimmed) return '';
  if (/^\[.*\]$/.test(trimmed)) {
    return trimmed.slice(1, -1);
  }
  if (/^%2f/i.test(trimmed)) {
    return safeDecode(trimmed, label);
  }
  return trimmed;
}

function buildPoolResult({ host, port, user, password, database, sslResolved, source, warnings }) {
  const isUnix = typeof host === 'string' && host.startsWith('/');
  const mode = isUnix ? 'unix' : sslResolved.enabled ? 'tcp+ssl' : 'tcp';
  const poolConfig = {
    host,
    port,
    database,
  };
  if (typeof user === 'string' && user.length > 0) {
    poolConfig.user = user;
  }
  if (typeof password === 'string' && password.length > 0) {
    poolConfig.password = password;
  }
  if (!isUnix) {
    poolConfig.ssl = sslResolved.ssl;
  }
  poolConfig.max = BASE_POOL_OPTIONS.max;
  poolConfig.connectionTimeoutMillis = mode === 'unix' ? 3000 : 5000;
  poolConfig.statement_timeout = BASE_POOL_OPTIONS.statement_timeout;
  poolConfig.idle_in_transaction_session_timeout =
    BASE_POOL_OPTIONS.idle_in_transaction_session_timeout;

  return { poolConfig, mode, source, warnings };
}

const UNIX_URL_PLACEHOLDER_HOST = '__canon_unix_placeholder__.invalid';

function parseConnectionUrl(rawUrl, env, warnings, source, label, overridePassword = '') {
  let parsed;
  let usedPlaceholderHost = false;
  try {
    parsed = new URL(rawUrl);
  } catch {
    // Support libpq Unix socket URI with credentials and empty host, e.g.
    // postgresql://ce_index@/canon_memory?host=/run/canon-memory
    const unixAuthMatch = rawUrl.match(/^(postgres(?:ql)?:\/\/[^/?#]*@)(\/|\?|$)/i);
    if (unixAuthMatch) {
      try {
        const patched =
          unixAuthMatch[1] + UNIX_URL_PLACEHOLDER_HOST + rawUrl.slice(unixAuthMatch[1].length);
        parsed = new URL(patched);
        usedPlaceholderHost = true;
      } catch {
        throw new Error(`Invalid ${label} format`);
      }
    } else {
      throw new Error(`Invalid ${label} format`);
    }
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`Invalid ${label} protocol (expected postgres: or postgresql:)`);
  }

  const queryHost = parsed.searchParams.get('host') || '';
  const urlHost = usedPlaceholderHost ? '' : parsed.hostname;
  const host = normalizeHost(urlHost || queryHost, label);
  if (!host) {
    throw new Error(`${label} is missing a host`);
  }

  const portRaw = parsed.port || parsed.searchParams.get('port') || '';
  const port = parsePort(portRaw);

  const rawUser = parsed.username
    ? safeDecode(parsed.username, label)
    : parsed.searchParams.get('user') || '';
  const urlPassword = parsed.password ? safeDecode(parsed.password, label) : '';
  const password = overridePassword || urlPassword;

  const rawPath = parsed.pathname.replace(/^\/+/, '');
  const database = rawPath
    ? safeDecode(rawPath, label)
    : parsed.searchParams.get('dbname') || DEFAULT_UNIX_DB.database;

  const urlSslMode = parsed.searchParams.get('sslmode') || parsed.searchParams.get('ssl') || '';
  const envSslMode = readTrimmedEnv(env, 'CANON_MEMORY_PG_SSL');
  const envRejectUnauthorized = readTrimmedEnv(env, 'CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED');
  const sslResolved = resolveSslOption(urlSslMode || envSslMode, envRejectUnauthorized, warnings);

  return buildPoolResult({
    host,
    port,
    user: rawUser,
    password,
    database,
    sslResolved,
    source,
    warnings,
  });
}

function hasScopeDbConfig(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) return false;
  const keys = [
    'host',
    'port',
    'user',
    'database',
    'password',
    'connectionString',
    'ssl',
    'sslMode',
    'sslmode',
    'sslRejectUnauthorized',
  ];
  return keys.some((k) => {
    const v = db[k];
    if (v === undefined || v === null) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    return true;
  });
}

/**
 * @param {Record<string, any>} [scopeConfig]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{
 *   poolConfig: Record<string, any>,
 *   mode: 'unix' | 'tcp' | 'tcp+ssl',
 *   source: 'env-url' | 'env-fields' | 'scope-db' | 'default-unix',
 *   warnings: string[],
 * }}
 */
export function resolveDbConfig(scopeConfig = {}, env = process.env) {
  const safeScope = scopeConfig && typeof scopeConfig === 'object' ? scopeConfig : {};
  const safeEnv = env && typeof env === 'object' ? env : {};
  const warnings = [];

  // Tier 1: Dedicated CANON_MEMORY_DATABASE_URL (NEVER read generic DATABASE_URL or PG*).
  const envUrl = readTrimmedEnv(safeEnv, 'CANON_MEMORY_DATABASE_URL');
  if (envUrl) {
    return parseConnectionUrl(envUrl, safeEnv, warnings, 'env-url', 'CANON_MEMORY_DATABASE_URL');
  }

  // Dedicated CANON_MEMORY_PG_* fields.
  const envHost = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_HOST');
  const envPort = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_PORT');
  const envUser = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_USER');
  const envPassword = readRawEnv(safeEnv, 'CANON_MEMORY_PG_PASSWORD');
  const envDatabase = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_DATABASE');
  const envSsl = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_SSL');
  const envRejectUnauthorized = readTrimmedEnv(safeEnv, 'CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED');

  const scopeDb = safeScope.db;
  const scopeActive = hasScopeDbConfig(scopeDb);
  const hasPrimaryEnvFields = Boolean(envHost || envPort || envUser || envDatabase || envSsl);
  const hasAnyEnvFields = Boolean(hasPrimaryEnvFields || envPassword || envRejectUnauthorized);

  // Tier 2: Dedicated CANON_MEMORY_PG_* env fields.
  // If scope.db is configured and the user only supplied CANON_MEMORY_PG_PASSWORD
  // (or SSL rejectUnauthorized) via env, fall through to Tier 3 so password merges into scope.db.
  if (hasPrimaryEnvFields || (hasAnyEnvFields && !scopeActive)) {
    const host = normalizeHost(envHost, 'CANON_MEMORY_PG_HOST') || '127.0.0.1';
    const port = parsePort(envPort);
    const user = envUser || DEFAULT_UNIX_DB.user;
    const database = envDatabase || DEFAULT_UNIX_DB.database;
    const sslResolved = resolveSslOption(envSsl, envRejectUnauthorized, warnings);

    return buildPoolResult({
      host,
      port,
      user,
      password: envPassword,
      database,
      sslResolved,
      source: 'env-fields',
      warnings,
    });
  }

  // Tier 3: Optional non-sensitive scopeConfig.db (merged with CANON_MEMORY_PG_PASSWORD if set).
  if (scopeActive) {
    const hasInlinePassword =
      typeof scopeDb.password === 'string' && scopeDb.password.length > 0;
    const hasInlineConnectionString =
      typeof scopeDb.connectionString === 'string' && scopeDb.connectionString.trim().length > 0;

    if (hasInlinePassword || hasInlineConnectionString) {
      warnings.push(SCOPE_CREDENTIAL_WARNING);
    }

    if (hasInlineConnectionString) {
      return parseConnectionUrl(
        scopeDb.connectionString.trim(),
        safeEnv,
        warnings,
        'scope-db',
        'scope.db.connectionString',
        envPassword,
      );
    }

    const host =
      normalizeHost(typeof scopeDb.host === 'string' ? scopeDb.host : '', 'scope.db.host') ||
      '127.0.0.1';
    const port = parsePort(scopeDb.port);
    const user =
      typeof scopeDb.user === 'string' && scopeDb.user.trim().length > 0
        ? scopeDb.user.trim()
        : DEFAULT_UNIX_DB.user;
    const database =
      typeof scopeDb.database === 'string' && scopeDb.database.trim().length > 0
        ? scopeDb.database.trim()
        : DEFAULT_UNIX_DB.database;
    const password = envPassword || (hasInlinePassword ? scopeDb.password : '');

    const rawSsl =
      scopeDb.sslMode !== undefined
        ? scopeDb.sslMode
        : scopeDb.sslmode !== undefined
          ? scopeDb.sslmode
          : scopeDb.ssl;
    const rawReject =
      envRejectUnauthorized !== ''
        ? envRejectUnauthorized
        : scopeDb.sslRejectUnauthorized;
    const sslResolved = resolveSslOption(rawSsl, rawReject, warnings);

    return buildPoolResult({
      host,
      port,
      user,
      password,
      database,
      sslResolved,
      source: 'scope-db',
      warnings,
    });
  }

  // Tier 4: Zero-config Docker Luker Unix socket fallback (exact legacy makePool defaults).
  return {
    poolConfig: {
      host: DEFAULT_UNIX_DB.host,
      user: DEFAULT_UNIX_DB.user,
      port: DEFAULT_UNIX_DB.port,
      database: DEFAULT_UNIX_DB.database,
      max: BASE_POOL_OPTIONS.max,
      connectionTimeoutMillis: 3000,
      statement_timeout: BASE_POOL_OPTIONS.statement_timeout,
      idle_in_transaction_session_timeout:
        BASE_POOL_OPTIONS.idle_in_transaction_session_timeout,
    },
    mode: 'unix',
    source: 'default-unix',
    warnings,
  };
}

/**
 * @param {unknown} err
 * @returns {string}
 */
export function redactDbError(err) {
  let raw = '';
  let code = '';

  if (typeof err === 'string') {
    raw = err;
  } else if (err && typeof err === 'object') {
    if (typeof err.code === 'string') code = err.code.trim();
    if (typeof err.message === 'string' && err.message.trim()) {
      raw = err.message;
    } else if (Array.isArray(err.errors)) {
      for (const inner of err.errors) {
        if (inner && typeof inner === 'object') {
          if (!code && typeof inner.code === 'string') code = inner.code.trim();
          if (typeof inner.message === 'string' && inner.message.trim()) {
            raw = inner.message;
            break;
          }
        } else if (typeof inner === 'string' && inner.trim()) {
          raw = inner;
          break;
        }
      }
    }
  }

  if (!raw && !code) return 'database error';

  let text = raw || code;
  text = text
    // Strip postgres/postgresql URLs entirely.
    .replace(/\bpostgres(?:ql)?:\/\/[^\s'"<>)}\]]+/gi, '[redacted-db-url]')
    // Strip any generic scheme://user:pass@host URLs.
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^:\s'"@]+:[^\s'"@]+@[^\s'"<>)}\]]+/gi, '[redacted-url]')
    // Strip bare user:pass@host patterns.
    .replace(/\b[^:\s'"@/\\]+:[^\s'"@/\\]+@[a-z0-9._-]+(?::\d+)?/gi, '[redacted-credentials]')
    // Strip password / secret / token key-value pairs.
    .replace(
      /\b(password|passwd|pwd|secret|token|apikey|api_key)\s*[:=]\s*(?:'[^']*'|"[^"]*"|[^\s;,'"&)}\]]+)/gi,
      '$1=[redacted]',
    )
    // Strip user / host conninfo key-value pairs.
    .replace(
      /\b(user|username|host|hostaddr)\s*=\s*(?:'[^']*'|"[^"]*"|[^\s;,'"&)}\]]+)/gi,
      '$1=[redacted]',
    )
    // Strip user/role/host names from PostgreSQL auth and pg_hba.conf messages.
    .replace(/(\b(?:for user|role)\s+)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted]')
    .replace(/(\buser\s+)(?:"[^"]*"|'[^']*')/gi, '$1[redacted]')
    .replace(/(\bfor host\s+)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted-host]')
    // Strip DNS lookup hostnames (getaddrinfo ENOTFOUND <host>).
    .replace(/\b(getaddrinfo\s+[A-Z0-9_]+\s+)[^\s,;:'"]+/gi, '$1[redacted-host]')
    // Strip TLS certificate hostname hints (Host: <host>).
    .replace(/\b(Host:\s*)[^\s,;:'"]+/gi, '$1[redacted-host]')
    // Strip bracketed IPv6 addresses with optional port.
    .replace(/\[[0-9a-f:]+\](?::\d{1,5})?/gi, '[redacted-host]')
    // Strip IPv4 addresses with optional port.
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, '[redacted-host]')
    // Strip unbracketed IPv6 addresses (full or compressed) with optional port.
    .replace(
      /(?:(?:\b[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:\b[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4}|::1|::ffff:(?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?/gi,
      '[redacted-host]',
    )
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (code && /^[A-Z0-9_]{2,32}$/i.test(code) && !text.includes(code)) {
    text = `${code}: ${text}`;
  }

  if (!text) return 'database error';
  if (text.length > 200) {
    return `${text.slice(0, 197)}...`;
  }
  return text;
}

let schemaCache = new WeakMap();

/**
 * @param {object} [pool]
 * @returns {void}
 */
export function resetSchemaCache(pool) {
  if (pool && (typeof pool === 'object' || typeof pool === 'function')) {
    schemaCache.delete(pool);
  } else {
    schemaCache = new WeakMap();
  }
}

/**
 * @param {{ query: (sql: string, params?: any[]) => Promise<{ rows?: any[] }> }} pool
 * @returns {Promise<void>}
 */
export function ensureSchema(pool) {
  if (!pool || typeof pool.query !== 'function') {
    return Promise.reject(new TypeError('Invalid database pool'));
  }

  const cache = schemaCache;
  const existing = cache.get(pool);
  if (existing) return existing;

  const task = (async () => {
    const res = await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'ce'");
    if (res?.rows?.length > 0) return;
    try {
      await pool.query('CREATE SCHEMA IF NOT EXISTS ce');
    } catch (err) {
      if (err?.code === '23505' || err?.code === '42P06') return;
      throw err;
    }
  })().catch((err) => {
    if (cache.get(pool) === task) {
      cache.delete(pool);
    }
    throw err;
  });

  cache.set(pool, task);
  return task;
}
