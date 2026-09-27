#!/bin/bash
set -e

echo "Running migrations on local PostgreSQL..."
echo ""

# Configuration (matches reset-local-db.sh)
DATABASE_NAME="my_eb_app_dev"
DATABASE_USER="${USER}"  # Use current system user
# PostgreSQL tools (psql, pg_isready) must be on PATH
# See getting-started.md for Homebrew PostgreSQL 18 setup
# Connect over TCP: the local Docker Postgres 18 server has no Unix socket
# (D-145), and every tool below (pg_isready, psql, createdb) reads PGHOST.
export PGHOST="${PGHOST:-localhost}"

# Check if PostgreSQL server is running
echo "Checking if PostgreSQL server is running..."
if ! pg_isready -q 2>/dev/null; then
    echo "ERROR: PostgreSQL is not accepting connections on $PGHOST:${PGPORT:-5432}"
    echo ""
    echo "Please start your local Postgres 18 server and try again."
    exit 1
fi

# Check if database exists
echo "Checking if database exists..."
if ! psql -U "$DATABASE_USER" -lqt | cut -d \| -f 1 | grep -qw "$DATABASE_NAME"; then
    echo "ERROR: Database '$DATABASE_NAME' does not exist"
    echo ""
    echo "Please run the reset script first:"
    echo "  npm run db:reset:local"
    echo "  or: ./scripts/database/reset-local-db.sh"
    echo ""
    echo "Or manually create the database:"
    echo "  createdb $DATABASE_NAME"
    exit 1
fi

# Ensure db_owner role exists and current user is a member
echo "Ensuring database roles are configured..."
psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -q <<SQL
-- Create db_owner if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
  END IF;
END \$\$;

-- Create db_app if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
  END IF;
END \$\$;

-- Ensure current user is member of db_owner
GRANT db_owner TO "$DATABASE_USER";

-- Transfer ownership of tables created before migration 022 (which established db_owner)
-- This allows migrations to ALTER these tables when running as a db_owner member
DO \$\$
DECLARE
  tbl TEXT;
  pre_022_tables TEXT[] := ARRAY[
    'users', 'email_preferences', 'user_settings', 'subscriptions',
    'us_residency_attestations', 'ai_sessions', 'ai_token_usage', 'ai_usage',
    'feedback', 'audit_logs', 'budgets', 'accounts', 'categories',
    'items', 'schedules', 'schedule_monthly_dates', 'history',
    'item_deleted_positions', 'history_search_terms', 'grocery_lists',
    'grocery_list_items', 'migrations'
  ];
BEGIN
  FOREACH tbl IN ARRAY pre_022_tables LOOP
    -- Only transfer if table exists and is not already owned by db_owner
    IF EXISTS (
      SELECT 1 FROM pg_tables
      WHERE tablename = tbl
        AND schemaname = 'public'
        AND tableowner != 'db_owner'
    ) THEN
      EXECUTE format('ALTER TABLE %I OWNER TO db_owner', tbl);
      RAISE NOTICE 'Transferred ownership of % to db_owner', tbl;
    END IF;
  END LOOP;

  -- Transfer materialized views not yet owned by db_owner
  -- (Add entries here if new materialized views are created before ownership conventions)
END \$\$;
SQL

# Set DATABASE_URL for local development (include user for ownership)
export DATABASE_URL="postgresql://$DATABASE_USER@localhost:5432/$DATABASE_NAME"

echo "Running migrations..."
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR/../../../apps/backend"
bun run db:migrate

echo ""
echo "Generating TypeScript types from schema..."
# Types are generated from a scratch database rebuilt from migrations/*.sql,
# NOT from the dev database above: the dev database may carry prototype-branch
# schema that must not leak into the committed types (D-021).
"$SCRIPT_DIR/generate-types-from-migrations.sh"

echo ""
echo "✅ Migrations completed successfully!"
echo "✅ TypeScript types regenerated!"
echo ""
echo "Database: $DATABASE_NAME"
echo "User:     $DATABASE_USER"
echo ""
echo "📝 Remember to commit the generated types:"
echo "   git add apps/backend/src/db/types.generated.ts"
echo ""
