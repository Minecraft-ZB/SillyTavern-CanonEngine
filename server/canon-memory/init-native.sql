-- ============================================================================
-- WorldLoom canon-memory: Optional Native PostgreSQL Initialization Template
-- ============================================================================
-- Purpose:
--   Creates a dedicated least-privilege PostgreSQL role (`ce_index`),
--   database (`canon_memory`), and schema (`ce`) owned by `ce_index` for
--   non-Docker installations (Windows / macOS / Linux native PostgreSQL).
--
-- When you do NOT need this file:
--   - Docker Luker deployments (handled automatically by `init.sh`).
--   - Managed cloud PostgreSQL (Neon / Supabase / RDS) where your database
--     user already has `CREATE` privilege on the target database — canon-memory
--     will automatically create schema `ce` on first request.
--
-- Usage with psql (run as PostgreSQL superuser, e.g. `postgres`):
--   1. Replace `REPLACE_WITH_STRONG_PASSWORD` below with a strong random password.
--   2. Execute:
--        psql -v ON_ERROR_STOP=1 -U postgres -f init-native.sql
--
-- Usage with GUI tools (pgAdmin / DBeaver):
--   Run Part 1 while connected to the default `postgres` database, then
--   connect to `canon_memory` and run Part 2.
--
-- IMPORTANT:
--   Never drop the `ce` schema once in use: `ce.world_atlas` and `ce.sync_part`
--   store user-authored atlas data and paid caches that cannot be rebuilt.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Part 1: Create least-privilege role and database (run as superuser)
-- ----------------------------------------------------------------------------
CREATE ROLE ce_index
  LOGIN
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  PASSWORD 'REPLACE_WITH_STRONG_PASSWORD';

CREATE DATABASE canon_memory
  ENCODING 'UTF8';

REVOKE ALL ON DATABASE canon_memory FROM PUBLIC;
GRANT CONNECT ON DATABASE canon_memory TO ce_index;

-- ----------------------------------------------------------------------------
-- Part 2: Create `ce` schema inside `canon_memory` owned by `ce_index`
-- ----------------------------------------------------------------------------
\connect canon_memory

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS ce AUTHORIZATION ce_index;
ALTER ROLE ce_index SET search_path TO ce, pg_catalog;

-- ============================================================================
-- Next step: configure SillyTavern environment variables (never put real
-- passwords in scope.json):
--   CANON_MEMORY_DATABASE_URL=postgresql://ce_index:REPLACE_WITH_STRONG_PASSWORD@127.0.0.1:5432/canon_memory?sslmode=disable
-- Verify connectivity (read-only) before starting SillyTavern:
--   node scripts/check-server-db.mjs
-- ============================================================================
