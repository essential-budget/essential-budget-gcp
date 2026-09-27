#!/bin/bash
set -e

# Regenerates apps/backend/src/db/types.generated.ts from a SCRATCH database
# built only from apps/backend/migrations/*.sql, so the committed types always
# match the current checkout's migrations rather than whatever schema has
# accumulated in the local dev database. Prototype branches leave extra
# objects behind in my_eb_app_dev (defect D-021); generating from the scratch
# database keeps those out of the committed artifact, and on a prototype
# branch checkout the types correctly include that branch's own migrations.
#
# The scratch database is dropped and rebuilt on every run so it can never
# drift. my_eb_app_dev is never touched.

SCRATCH_DB="my_eb_app_schema_types"
DATABASE_USER="${USER}"
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BACKEND_DIR="$SCRIPT_DIR/../../../apps/backend"
MIGRATIONS_DIR="$BACKEND_DIR/migrations"
# Connect over TCP: the local Docker Postgres 18 server has no Unix socket
# (D-145), and every tool below (pg_isready, psql, createdb) reads PGHOST.
export PGHOST="${PGHOST:-localhost}"

if ! pg_isready -q 2>/dev/null; then
    echo "ERROR: PostgreSQL is not accepting connections on $PGHOST:${PGPORT:-5432}"
    exit 1
fi

if [ ! -d "$MIGRATIONS_DIR" ]; then
    echo "ERROR: Migrations directory not found: $MIGRATIONS_DIR"
    exit 1
fi

echo "Rebuilding scratch schema database '$SCRATCH_DB' from migrations..."
dropdb --if-exists "$SCRATCH_DB"
createdb "$SCRATCH_DB"

# Mirror reset-local-db.sh's prep: roles, default privileges, and the
# extensions 001 expects (created here as the superuser because the psql
# apply below runs as the current user, and pg_stat_statements is not a
# trusted extension). pg_uuidv7 is deliberately absent: migration 028 only
# installs it when the server lacks native uuidv7().
psql -d "$SCRATCH_DB" -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
  END IF;
END \$\$;
GRANT db_owner TO "$DATABASE_USER";
GRANT db_app TO "$DATABASE_USER";
GRANT ALL ON SCHEMA public TO db_owner;
GRANT USAGE ON SCHEMA public TO db_app;
ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO db_app;
ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO db_app;
ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO db_app;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

TOTAL=$(ls -1 "$MIGRATIONS_DIR"/*.sql 2>/dev/null | wc -l | xargs)
CURRENT=0
for migration in "$MIGRATIONS_DIR"/*.sql; do
    filename=$(basename "$migration")
    CURRENT=$((CURRENT + 1))
    echo "  [$CURRENT/$TOTAL] $filename"
    psql -d "$SCRATCH_DB" -v ON_ERROR_STOP=1 -q <<SQL
BEGIN;
\i $migration
INSERT INTO migrations (name) VALUES ('$filename');
COMMIT;
SQL
done

echo "Generating TypeScript types from the scratch schema..."
cd "$BACKEND_DIR"
DATABASE_URL="postgresql://$DATABASE_USER@localhost:5432/$SCRATCH_DB" bun run db:generate-types

echo "✅ types.generated.ts regenerated from migrations ($TOTAL files)"
