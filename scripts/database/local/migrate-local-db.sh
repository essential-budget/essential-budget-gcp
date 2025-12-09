#!/bin/bash
set -e

echo "Running migrations on local PostgreSQL..."
echo ""

# Configuration (matches reset-local-db.sh)
DATABASE_NAME="my_eb_app_dev"
DATABASE_USER="${USER}"  # Use current system user
POSTGRES_APP_PATH="/Applications/Postgres.app"
POSTGRES_BIN_PATH="$POSTGRES_APP_PATH/Contents/Versions/17/bin"

# Check if PostgreSQL server is running
echo "Checking if PostgreSQL server is running..."
if ! "$POSTGRES_BIN_PATH/pg_isready" -q 2>/dev/null; then
    echo "ERROR: PostgreSQL server is not running"
    echo ""
    echo "Please:"
    echo "1. Open Postgres.app"
    echo "2. Click on the server to start it"
    echo "3. Wait for the elephant icon to turn black in the menu bar"
    echo "4. Run this script again"
    exit 1
fi

# Check if database exists
echo "Checking if database exists..."
if ! "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -lqt | cut -d \| -f 1 | grep -qw "$DATABASE_NAME"; then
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

# Set DATABASE_URL for local development (include user for ownership)
export DATABASE_URL="postgresql://$DATABASE_USER@localhost:5432/$DATABASE_NAME"

echo "Running migrations..."
cd "$(dirname "$0")/../../../apps/backend"
bun run db:migrate

echo ""
echo "Generating TypeScript types from schema..."
bun run db:generate-types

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
