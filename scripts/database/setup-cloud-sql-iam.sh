#!/bin/bash

# Cloud SQL IAM Authentication Setup Script
#
# This script sets up IAM-based authentication for Cloud Run to Cloud SQL
# Run this ONCE before deploying your backend

set -e

PROJECT_ID="your-firebase-app"
INSTANCE_ID="your-app-prod"
DATABASE_NAME="my-eb-app"
REGION="us-central1"
SERVICE_ACCOUNT="${PROJECT_ID}@appspot.gserviceaccount.com"
# Database username for IAM auth (without .gserviceaccount.com suffix)
DB_IAM_USER="${PROJECT_ID}@appspot"

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}  Cloud SQL IAM Authentication Setup  ${NC}"
echo -e "${BLUE}========================================${NC}"
echo ""

# Step 1: Grant Cloud SQL Client role
echo -e "${BLUE}Step 1: Granting Cloud SQL Client role to service account...${NC}"
echo "Service Account: ${SERVICE_ACCOUNT}"
echo "Role: roles/cloudsql.client"
echo ""

gcloud projects add-iam-policy-binding ${PROJECT_ID} \
  --member="serviceAccount:${SERVICE_ACCOUNT}" \
  --role="roles/cloudsql.client" \
  --condition=None

echo ""
echo -e "${GREEN}✓ Cloud SQL Client role granted${NC}"
echo ""

# Verify
echo "Verifying IAM policy..."
if gcloud projects get-iam-policy ${PROJECT_ID} \
  --flatten="bindings[].members" \
  --filter="bindings.members:${SERVICE_ACCOUNT} AND bindings.role:roles/cloudsql.client" \
  --format="value(bindings.role)" | grep -q "roles/cloudsql.client"; then
  echo -e "${GREEN}✓ Verified: Service account has cloudsql.client role${NC}"
else
  echo -e "${YELLOW}⚠ Warning: Could not verify role assignment${NC}"
fi

echo ""
echo "─────────────────────────────────────────"
echo ""

# Step 2: Create IAM database user
echo -e "${BLUE}Step 2: Creating IAM database user...${NC}"
echo "Database Username: ${DB_IAM_USER}"
echo "Service Account: ${SERVICE_ACCOUNT}"
echo "Instance: ${INSTANCE_ID}"
echo "Type: CLOUD_IAM_SERVICE_ACCOUNT"
echo ""

# Check if user already exists
if gcloud sql users list \
  --instance=${INSTANCE_ID} \
  --format="value(name)" | grep -q "^${DB_IAM_USER}$"; then
  echo -e "${YELLOW}⚠ IAM user already exists${NC}"
else
  gcloud sql users create "${DB_IAM_USER}" \
    --instance=${INSTANCE_ID} \
    --type=CLOUD_IAM_SERVICE_ACCOUNT

  echo ""
  echo -e "${GREEN}✓ IAM database user created${NC}"
fi

echo ""

# Verify
echo "Verifying database user..."
gcloud sql users list --instance=${INSTANCE_ID}

echo ""
echo "─────────────────────────────────────────"
echo ""

# Step 3: Instructions for database permissions
echo -e "${BLUE}Step 3: Grant Database Permissions${NC}"
echo ""
echo -e "${YELLOW}⚠ Manual step required!${NC}"
echo ""
echo "You need to connect to PostgreSQL and grant permissions."
echo ""
echo "Using Cloud SQL Proxy:"
echo "─────────────────────────────────────────"
echo "1. Start proxy in another terminal:"
echo "   cloud-sql-proxy --port 5433 ${PROJECT_ID}:${REGION}:${INSTANCE_ID}"
echo ""
echo "2. Connect to database:"
echo "   psql -h localhost -p 5433 -U postgres -d ${DATABASE_NAME}"
echo ""

echo "Then run these SQL commands:"
echo "─────────────────────────────────────────"
cat << SQL

-- Grant connection privileges
GRANT CONNECT ON DATABASE "${DATABASE_NAME}" TO "${DB_IAM_USER}";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "${DB_IAM_USER}";

-- Grant table permissions (all existing tables)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
  TO "${DB_IAM_USER}";

-- Grant sequence permissions (for auto-increment IDs)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public
  TO "${DB_IAM_USER}";

-- Grant default privileges for future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES
  TO "${DB_IAM_USER}";

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES
  TO "${DB_IAM_USER}";

-- Verify permissions
\\du "${DB_IAM_USER}"

SQL

echo ""
echo "─────────────────────────────────────────"
echo ""
echo -e "${GREEN}Steps 1-2 Complete!${NC}"
echo ""
echo -e "${BLUE}Step 3: Grant Database Permissions${NC}"
echo ""
read -p "Do you want to run the SQL commands now? (y/n): " -n 1 -r
echo ""

if [[ $REPLY =~ ^[Yy]$ ]]; then
  echo ""
  echo "Connecting to database via Cloud SQL Proxy..."
  echo ""

  # Check if cloud-sql-proxy is installed
  if ! command -v cloud-sql-proxy &> /dev/null; then
    echo -e "${YELLOW}cloud-sql-proxy not found. Installing...${NC}"
    if [[ "$OSTYPE" == "darwin"* ]]; then
      brew install cloud-sql-proxy
    else
      echo -e "${RED}Please install cloud-sql-proxy manually:${NC}"
      echo "https://cloud.google.com/sql/docs/postgres/sql-proxy"
      exit 1
    fi
  fi

  # Ensure Application Default Credentials are fresh
  echo "Checking Application Default Credentials..."
  echo ""

  # Try to use existing credentials, if they fail we'll reauthenticate
  # This test will succeed silently if creds are valid
  if ! gcloud auth application-default print-access-token > /dev/null 2>&1; then
    echo -e "${YELLOW}Application Default Credentials need to be refreshed${NC}"
    echo "Opening browser for authentication..."
    echo ""
    gcloud auth application-default login
    echo ""
    echo -e "${GREEN}✓ Credentials refreshed${NC}"
    echo ""
  else
    echo -e "${GREEN}✓ Credentials are valid${NC}"
    echo ""
  fi

  # Kill any existing proxy processes for this instance
  pkill -f "cloud-sql-proxy.*${INSTANCE_ID}" 2>/dev/null || true
  sleep 1

  # Get connection name
  CONNECTION_NAME="${PROJECT_ID}:${REGION}:${INSTANCE_ID}"

  # Start Cloud SQL Proxy in background on port 5433
  echo "Starting Cloud SQL Proxy on port 5433..."
  echo "(Proxy output will be shown below)"
  echo ""

  cloud-sql-proxy --port 5433 "${CONNECTION_NAME}" &
  PROXY_PID=$!

  # Wait for proxy to be ready
  echo ""
  echo "Waiting for proxy to be ready..."
  sleep 3  # Give proxy time to start

  # Check if proxy is still running
  if ! ps -p $PROXY_PID > /dev/null 2>&1; then
    echo -e "${RED}✗ Cloud SQL Proxy crashed${NC}"
    echo "Check if you have permission to connect to the instance"
    exit 1
  fi

  # Check if port is listening
  for i in {1..10}; do
    if lsof -i:5433 > /dev/null 2>&1 || nc -z localhost 5433 2>/dev/null; then
      echo -e "${GREEN}✓ Cloud SQL Proxy ready${NC}"
      sleep 1
      break
    fi
    sleep 1
    if [ $i -eq 10 ]; then
      echo -e "${RED}✗ Cloud SQL Proxy not listening on port 5433${NC}"
      kill $PROXY_PID 2>/dev/null || true
      exit 1
    fi
  done

  # Create SQL file with all grant statements
  SQL_FILE=$(mktemp)
  cat > "$SQL_FILE" << SQL
-- Grant connection privileges
GRANT CONNECT ON DATABASE "${DATABASE_NAME}" TO "${DB_IAM_USER}";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "${DB_IAM_USER}";

-- Grant table permissions (all existing tables)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
  TO "${DB_IAM_USER}";

-- Grant sequence permissions (for auto-increment IDs)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public
  TO "${DB_IAM_USER}";

-- Grant default privileges for future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES
  TO "${DB_IAM_USER}";

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES
  TO "${DB_IAM_USER}";

-- Show user info to verify
\du "${DB_IAM_USER}"
SQL

  # Execute SQL file via psql through proxy
  echo ""
  echo "Enter the postgres password when prompted..."
  echo ""

  if psql -h localhost -p 5433 -U postgres -d ${DATABASE_NAME} < "$SQL_FILE"; then
    echo ""
    echo -e "${GREEN}✓ Database permissions granted successfully!${NC}"
  else
    echo ""
    echo -e "${YELLOW}⚠ Failed to grant permissions${NC}"
    echo "SQL commands are in: $SQL_FILE"
    echo ""
    echo "Try running manually:"
    echo "  psql -h localhost -p 5433 -U postgres -d ${DATABASE_NAME} < $SQL_FILE"

    # Keep proxy running for manual attempt
    echo ""
    read -p "Keep proxy running for manual attempt? (y/n): " -n 1 -r
    echo ""
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
      kill $PROXY_PID 2>/dev/null || true
      rm -f "$SQL_FILE"
    else
      echo "Proxy still running (PID: $PROXY_PID)"
      echo "Stop with: kill $PROXY_PID"
    fi
    exit 1
  fi

  # Clean up
  kill $PROXY_PID 2>/dev/null || true
  rm -f "$SQL_FILE"

  echo ""
  echo "─────────────────────────────────────────"
  echo ""
  echo -e "${GREEN}✅ All steps complete!${NC}"
  echo ""
  echo "Next steps:"
  echo "1. Deploy your backend: git push origin main"
  echo "2. Verify connection: gcloud run logs read --service=backend --region=us-central1 --limit=50"
else
  echo ""
  echo "Skipped. You can grant permissions manually later."
  echo ""
  echo "To grant permissions manually:"
  echo "1. Start proxy: cloud-sql-proxy --port 5433 ${PROJECT_ID}:${REGION}:${INSTANCE_ID}"
  echo "2. Connect: psql -h localhost -p 5433 -U postgres -d ${DATABASE_NAME}"
  echo "3. Run the SQL commands shown above"
  echo ""
  echo "Next steps:"
  echo "1. Complete Step 3 (grant database permissions)"
  echo "2. Deploy your backend: git push origin main"
  echo "3. Verify connection: gcloud run logs read --service=backend --region=us-central1"
fi

echo ""
echo "Full documentation: docs/deployment/CLOUD_SQL_IAM_SETUP.md"
echo ""
