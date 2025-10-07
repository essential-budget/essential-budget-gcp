#!/bin/bash
set -e

echo "Running migrations on Cloud SQL..."
echo ""

# Get the password from Secret Manager
PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    echo "ERROR: Could not retrieve password from Secret Manager"
    exit 1
fi

# Start Cloud SQL Proxy in the background
echo "Starting Cloud SQL Proxy..."
/opt/homebrew/bin/cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 &
PROXY_PID=$!

# Wait for proxy to be ready
sleep 3

# Set DATABASE_URL to use the proxy
export DATABASE_URL="postgresql://backend-app:${PASSWORD}@localhost:5433/my-eb-app"

echo "Running migrations..."
cd "$(dirname "$0")/../apps/backend"
bun run db:migrate

# Stop the proxy
echo ""
echo "Stopping Cloud SQL Proxy..."
kill $PROXY_PID 2>/dev/null || true

echo ""
echo "✅ Migrations completed successfully!"
