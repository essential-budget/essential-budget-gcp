#!/bin/bash
set -e

echo "Running migrations on Cloud SQL..."
echo ""

# Cleanup function to ensure security measures are restored even if script fails
cleanup() {
  local exit_code=$?

  echo ""
  echo "🧹 Cleaning up..."

  # Stop the proxy if it's running
  if [ ! -z "$PROXY_PID" ]; then
    echo "Stopping Cloud SQL Proxy (PID: $PROXY_PID)..."
    kill $PROXY_PID 2>/dev/null || true
    sleep 1
  fi

  # Kill any cloud-sql-proxy processes on port 5433
  pkill -f "cloud-sql-proxy.*5433" 2>/dev/null || true

  # CRITICAL: Always disable public IP for security
  echo "🔒 Disabling public IP for security..."
  gcloud sql instances patch your-app-prod \
    --project=your-firebase-app \
    --no-assign-ip \
    --quiet 2>/dev/null || echo "⚠️ Failed to disable public IP - please disable manually!"

  # Verify public IP is actually disabled
  echo "Verifying public IP is disabled..."
  sleep 2  # Give GCP a moment to apply the change
  PUBLIC_IP_ENABLED=$(gcloud sql instances describe your-app-prod \
    --project=your-firebase-app \
    --format="value(settings.ipConfiguration.ipv4Enabled)" 2>/dev/null)

  if [ "$PUBLIC_IP_ENABLED" = "True" ]; then
    echo "❌ SECURITY ALERT: Public IP is still enabled!"
    echo "Please manually disable it with:"
    echo "  gcloud sql instances patch your-app-prod --project=your-firebase-app --no-assign-ip --quiet"
    exit 1
  elif [ "$PUBLIC_IP_ENABLED" = "False" ]; then
    echo "✅ Verified: Public IP is disabled"
  else
    echo "⚠️ Warning: Could not verify public IP status. Please check manually."
  fi

  if [ $exit_code -eq 0 ]; then
    echo "✅ Cleanup completed successfully"
  else
    echo "⚠️ Script failed but security cleanup completed"
  fi

  exit $exit_code
}

# Register cleanup function to run on script exit (success or failure)
trap cleanup EXIT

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

# Kill any existing Cloud SQL Proxy processes on port 5433
echo "Checking for existing Cloud SQL Proxy processes..."
pkill -f "cloud-sql-proxy.*5433" || true
sleep 1

# Verify port 5433 is free
if lsof -i :5433 >/dev/null 2>&1; then
    echo "ERROR: Port 5433 is still in use. Please kill the process and try again:"
    lsof -i :5433
    exit 1
fi

# Start Cloud SQL Proxy in the background
echo "Starting Cloud SQL Proxy..."
/opt/homebrew/bin/cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 &
PROXY_PID=$!

# Wait for proxy to be ready and verify it started successfully
echo "Waiting for Cloud SQL Proxy to initialize..."
sleep 3

# Check if the proxy process is still running
if ! kill -0 $PROXY_PID 2>/dev/null; then
    echo "ERROR: Cloud SQL Proxy failed to start"
    exit 1
fi

# Verify proxy is listening on port 5433
if ! lsof -i :5433 >/dev/null 2>&1; then
    echo "ERROR: Cloud SQL Proxy is not listening on port 5433"
    kill $PROXY_PID 2>/dev/null || true
    exit 1
fi

echo "✅ Cloud SQL Proxy started successfully (PID: $PROXY_PID)"

# Set DATABASE_URL to use the proxy
export DATABASE_URL="postgresql://backend-app:${PASSWORD}@localhost:5433/my-eb-app"

echo "Running migrations (only new ones will be applied)..."
cd "$(dirname "$0")/../../../apps/backend"
bun run db:migrate

echo ""
echo "✅ Migrations completed successfully!"
echo "Note: Cleanup (stopping proxy and disabling public IP) will happen automatically."
