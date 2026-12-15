#!/bin/bash
set -eu
# Unix sockets only. The shared mount is read-only for the Luker container.
psql -v ON_ERROR_STOP=1 --username postgres --dbname canon_memory <<'SQL'
CREATE ROLE ce_index LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE canon_memory FROM PUBLIC;
GRANT CONNECT ON DATABASE canon_memory TO ce_index;
CREATE SCHEMA ce AUTHORIZATION ce_index;
ALTER ROLE ce_index SET search_path TO ce, pg_catalog;
ALTER ROLE postgres PASSWORD NULL;
SQL
printf '%s\n' 'ce_local root ce_index' > "$PGDATA/pg_ident.conf"
printf '%s\n' 'local all postgres peer' 'local canon_memory ce_index peer map=ce_local' 'local all all reject' > "$PGDATA/pg_hba.conf"
