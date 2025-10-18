#!/bin/bash
set -e

echo "Running migrations on Cloud SQL..."
echo ""

# First, authenticate with browser (this avoids all password prompts)
echo "Authenticating with Google Cloud..."
echo "Opening browser for sign-in..."
gcloud auth login --update-adc --quiet

# Set the project
gcloud config set project your-firebase-app --quiet

# Verify we can access secrets
echo "Verifying Secret Manager access..."
if ! gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app &>/dev/null; then
    echo "ERROR: Unable to access Secret Manager."
    echo "You may need to grant your account the 'Secret Manager Secret Accessor' role."
    exit 1
fi

# Get the password from Secret Manager
PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    echo "ERROR: Could not retrieve password from Secret Manager"
    exit 1
fi

# Temporarily enable public IP for migration
echo "🔒 Temporarily enabling public IP for migration..."
gcloud sql instances patch your-app-prod \
  --project=your-firebase-app \
  --assign-ip \
  --quiet

echo "⏳ Waiting for public IP to be assigned (30 seconds)..."
sleep 30

# Start Cloud SQL Proxy in the background
echo "Starting Cloud SQL Proxy..."
/opt/homebrew/bin/cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 &
PROXY_PID=$!

# Wait for proxy to be ready
sleep 3

# Set DATABASE_URL to use the proxy
export DATABASE_URL="postgresql://backend-app:${PASSWORD}@localhost:5433/my-eb-app"

echo "Running migrations (only new ones will be applied)..."
cd "$(dirname "$0")/../../../apps/backend"
bun run db:migrate

MIGRATION_EXIT_CODE=$?

# Stop the proxy
echo ""
echo "Stopping Cloud SQL Proxy..."
kill $PROXY_PID 2>/dev/null || true

# Disable public IP again for security
echo "🔒 Removing public IP for security..."
gcloud sql instances patch your-app-prod \
  --project=your-firebase-app \
  --no-assign-ip \
  --quiet

echo ""
if [ $MIGRATION_EXIT_CODE -eq 0 ]; then
  echo "✅ Migrations completed successfully and public IP removed!"
else
  echo "❌ Migration failed (public IP has been removed)"
  exit $MIGRATION_EXIT_CODE
fi
