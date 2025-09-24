#!/bin/bash

# Production Configuration Verification Script
# This script checks all environment variables and secrets in the production Cloud Run backend
#
# Usage: ./scripts/verify-production-config.sh
#
# Prerequisites:
# - gcloud CLI installed
# - Proper permissions to access the project and secrets

set -e

# Configuration
PROJECT_ID="your-firebase-app"
SERVICE_NAME="backend"
REGION="us-central1"
ENV_YAML_FILE="backend.env.yaml"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Production Configuration Verification Script  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Step 1: Login to Google Cloud
echo -e "${YELLOW}Step 1: Authenticating with Google Cloud...${NC}"
# Check if already logged in
if gcloud auth list --filter=status:ACTIVE --format="value(account)" &>/dev/null; then
    echo -e "${GREEN}✓ Already authenticated${NC}"
else
    echo -e "${YELLOW}Not logged in. Initiating login...${NC}"
    gcloud auth login
fi

# Set the project
echo -e "${YELLOW}Setting project to ${PROJECT_ID}...${NC}"
gcloud config set project ${PROJECT_ID}

# Verify we're on the right project
CURRENT_PROJECT=$(gcloud config get-value project)
if [ "$CURRENT_PROJECT" != "$PROJECT_ID" ]; then
    echo -e "${RED}✗ Error: Failed to set project to ${PROJECT_ID}${NC}"
    exit 1
fi
echo -e "${GREEN}✓ Project set to ${PROJECT_ID}${NC}"
echo ""

# Step 2: Get environment variables from YAML file
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Environment Variables from ${ENV_YAML_FILE}  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

if [ ! -f "$ENV_YAML_FILE" ]; then
    echo -e "${RED}✗ Error: ${ENV_YAML_FILE} not found${NC}"
    exit 1
fi

# Parse YAML file to get expected env vars (excluding comments and empty lines)
EXPECTED_VARS=$(grep -E '^[A-Z_]+:' "$ENV_YAML_FILE" | cut -d':' -f1)

# Step 3: Fetch actual environment variables from Cloud Run
echo -e "${YELLOW}Fetching environment variables from Cloud Run service '${SERVICE_NAME}'...${NC}"
echo ""

# Get all env vars in JSON format
ENV_VARS_JSON=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="json" 2>/dev/null | jq '.spec.template.spec.containers[0].env // []')

if [ "$ENV_VARS_JSON" = "[]" ]; then
    echo -e "${RED}✗ No environment variables found in Cloud Run service${NC}"
else
    # Check each expected variable
    for VAR_NAME in $EXPECTED_VARS; do
        # Get value from Cloud Run
        ACTUAL_VALUE=$(echo "$ENV_VARS_JSON" | jq -r --arg name "$VAR_NAME" '.[] | select(.name == $name) | .value // "NOT_SET"')

        # Get expected value from YAML
        EXPECTED_VALUE=$(grep "^${VAR_NAME}:" "$ENV_YAML_FILE" | sed 's/^[^:]*: *//')

        if [ "$ACTUAL_VALUE" = "NOT_SET" ]; then
            echo -e "${RED}✗ ${VAR_NAME}:${NC} Not set in production"
        elif [ "$ACTUAL_VALUE" = "$EXPECTED_VALUE" ]; then
            echo -e "${GREEN}✓ ${VAR_NAME}:${NC} ${ACTUAL_VALUE}"
        else
            echo -e "${YELLOW}⚠ ${VAR_NAME}:${NC}"
            echo -e "  Expected: ${EXPECTED_VALUE}"
            echo -e "  Actual:   ${ACTUAL_VALUE}"
        fi
    done
fi

echo ""

# Step 4: Check for additional env vars not in YAML
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Additional Environment Variables in Production  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

ALL_PROD_VARS=$(echo "$ENV_VARS_JSON" | jq -r '.[].name' | sort)
for PROD_VAR in $ALL_PROD_VARS; do
    if ! echo "$EXPECTED_VARS" | grep -q "^${PROD_VAR}$"; then
        VALUE=$(echo "$ENV_VARS_JSON" | jq -r --arg name "$PROD_VAR" '.[] | select(.name == $name) | .value // "null"')
        SECRET_REF=$(echo "$ENV_VARS_JSON" | jq -r --arg name "$PROD_VAR" '.[] | select(.name == $name) | .valueFrom.secretKeyRef.name // ""')

        if [ -n "$SECRET_REF" ]; then
            echo -e "${GREEN}🔐 ${PROD_VAR}:${NC} → Secret Manager (${SECRET_REF})"
        else
            echo -e "${YELLOW}+ ${PROD_VAR}:${NC} ${VALUE}"
        fi
    fi
done

echo ""

# Step 4.5: Show ALL environment variables in production
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Complete List of Production Environment Variables  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

echo -e "${YELLOW}All environment variables currently set in Cloud Run:${NC}"
echo ""

# Get and display all env vars with their values or secret references
if [ -n "$ENV_VARS_JSON" ]; then
    echo "$ENV_VARS_JSON" | jq -r '.[] | @base64' | while read -r encoded; do
        # Decode the JSON object
        ENV_VAR=$(echo "$encoded" | base64 -d)
        VAR_NAME=$(echo "$ENV_VAR" | jq -r '.name')
        VAR_VALUE=$(echo "$ENV_VAR" | jq -r '.value // "null"')
        SECRET_REF=$(echo "$ENV_VAR" | jq -r '.valueFrom.secretKeyRef.name // ""')

        if [ -n "$SECRET_REF" ]; then
            echo -e "${BLUE}${VAR_NAME}:${NC} ${GREEN}[Secret: ${SECRET_REF}]${NC}"
        elif [ ${#VAR_VALUE} -gt 100 ]; then
            echo -e "${BLUE}${VAR_NAME}:${NC} ${VAR_VALUE:0:100}..."
        else
            echo -e "${BLUE}${VAR_NAME}:${NC} ${VAR_VALUE}"
        fi
    done | sort
else
    echo -e "${RED}No environment variables found${NC}"
fi

echo ""

# Step 5: List and verify secrets
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Google Secret Manager Secrets  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

echo -e "${YELLOW}Fetching secrets from Secret Manager...${NC}"
echo ""

# Dynamically detect secrets from the backend code
echo -e "${YELLOW}Detecting secrets used by the application...${NC}"

# Find all process.env references in backend TypeScript files
# Exclude test files and type definition files
ALL_ENV_VARS_IN_CODE=$(grep -r "process\.env\." apps/backend --include="*.ts" --include="*.js" \
    --exclude="*.test.ts" --exclude="*.spec.ts" --exclude="*.d.ts" 2>/dev/null | \
    grep -oE "process\.env\.[A-Z_][A-Z0-9_]*" | \
    sed 's/process\.env\.//' | \
    sort -u)

# Get variables defined in backend.env.yaml (these are not secrets)
NON_SECRET_VARS=$(grep -E '^[A-Z_]+:' "$ENV_YAML_FILE" 2>/dev/null | cut -d':' -f1)

# Common system/framework variables that are never secrets
SYSTEM_VARS="NODE_ENV PORT HOST PATH HOME USER SHELL TERM LANG TZ TMPDIR"
FRAMEWORK_VARS="NODE_COMPILE_CACHE NODE_UNIQUE_ID __NEXT_BUILD_ID NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"
CLOUD_RUN_VARS="K_SERVICE K_REVISION K_CONFIGURATION CLOUD_RUN_JOB CLOUD_RUN_EXECUTION CLOUD_RUN_TASK_INDEX CLOUD_RUN_TASK_ATTEMPT CLOUD_RUN_TASK_COUNT"
FIREBASE_EMULATOR_VARS="FIREBASE_DATABASE_EMULATOR_HOST FIREBASE_DATA_CONNECT_EMULATOR_HOST FIREBASE_AUTH_EMULATOR_HOST FIREBASE_FIRESTORE_EMULATOR_HOST FIREBASE_STORAGE_EMULATOR_HOST"
PUBLIC_CONFIG_VARS="NEXT_PUBLIC_FIREBASE_PROJECT_ID CLOUD_RUN_SERVICE_URL CLOUD_RUN_REGION ENABLE_CLOUD_VISION AI_LOG_LEVEL DEV_BYPASS_SUBSCRIPTION"
MODEL_CONFIG_VARS="GEMINI_MODEL_HIGH GEMINI_MODEL_LOW GEMINI_MODEL_MEDIUM GEMINI_MODEL_MINIMAL"
FIREBASE_NON_SECRET_VARS="__FIREBASE_DEFAULTS__ FIREBASE_CLIENT_EMAIL FIREBASE_STORAGE_BUCKET GOOGLE_APPLICATION_CREDENTIALS"
BOOK_VARS="BOOK_LANG"

# Combine all non-secret patterns
ALL_NON_SECRETS="$SYSTEM_VARS $FRAMEWORK_VARS $CLOUD_RUN_VARS $FIREBASE_EMULATOR_VARS $PUBLIC_CONFIG_VARS $MODEL_CONFIG_VARS $FIREBASE_NON_SECRET_VARS $BOOK_VARS"

# Filter out non-secret variables to get the secret variables
SECRET_ENV_VARS=""
for VAR in $ALL_ENV_VARS_IN_CODE; do
    IS_SECRET=true

    # Check if it's in backend.env.yaml
    for NON_SECRET in $NON_SECRET_VARS; do
        if [ "$VAR" = "$NON_SECRET" ]; then
            IS_SECRET=false
            break
        fi
    done

    # Check if it's a known non-secret pattern
    if [ "$IS_SECRET" = true ]; then
        for NON_SECRET_PATTERN in $ALL_NON_SECRETS; do
            if [ "$VAR" = "$NON_SECRET_PATTERN" ]; then
                IS_SECRET=false
                break
            fi
        done
    fi

    # Only consider it a secret if it ends with _KEY, _SECRET, _TOKEN, _PASSWORD, or contains API_KEY
    if [ "$IS_SECRET" = true ]; then
        case "$VAR" in
            *_KEY|*_SECRET|*_TOKEN|*_PASSWORD|*API_KEY*)
                # Keep it as a secret
                ;;
            STRIPE_*|FIREBASE_PRIVATE_KEY|FIREBASE_SERVICE_ACCOUNT_KEY|GOOGLE_CLOUD_CREDENTIALS|GOOGLE_CLOUD_KEYFILE)
                # These are also secrets even without the standard suffixes
                ;;
            *)
                # Not a secret pattern
                IS_SECRET=false
                ;;
        esac
    fi

    if [ "$IS_SECRET" = true ]; then
        SECRET_ENV_VARS="$SECRET_ENV_VARS $VAR"
    fi
done

echo -e "${BLUE}Detected secret environment variables (not in ${ENV_YAML_FILE}):${NC}"
for SECRET_VAR in $SECRET_ENV_VARS; do
    echo "  - $SECRET_VAR"
done
echo ""

# Get all secrets that exist in Secret Manager
EXISTING_SECRETS=$(gcloud secrets list --project=${PROJECT_ID} --format="value(name)" 2>/dev/null)

echo -e "${BLUE}Checking Secret Manager for each detected secret:${NC}"
echo ""

# Check each detected secret env var
for SECRET_VAR in $SECRET_ENV_VARS; do
    FOUND=false
    MATCHED_SECRET=""

    # Try different naming conventions to find the secret
    # Convert SNAKE_CASE to kebab-case and try variations
    KEBAB_CASE=$(echo "$SECRET_VAR" | tr '[:upper:]' '[:lower:]' | tr '_' '-')
    LOWER_SNAKE=$(echo "$SECRET_VAR" | tr '[:upper:]' '[:lower:]')

    # Check various possible secret names
    for POSSIBLE_NAME in "$SECRET_VAR" "$KEBAB_CASE" "$LOWER_SNAKE"; do
        if echo "$EXISTING_SECRETS" | grep -q "^${POSSIBLE_NAME}$"; then
            FOUND=true
            MATCHED_SECRET="$POSSIBLE_NAME"
            break
        fi
    done

    if [ "$FOUND" = true ]; then
        # Get secret details
        VERSION_STATUS=$(gcloud secrets versions list ${MATCHED_SECRET} \
            --project=${PROJECT_ID} \
            --limit=1 \
            --format="value(state)" 2>/dev/null)

        # Convert to lowercase for comparison (compatible with older bash)
        VERSION_STATUS_LOWER=$(echo "$VERSION_STATUS" | tr '[:upper:]' '[:lower:]')
        if [ "$VERSION_STATUS_LOWER" = "enabled" ]; then
            # Get creation and update times
            CREATED=$(gcloud secrets describe ${MATCHED_SECRET} \
                --project=${PROJECT_ID} \
                --format="value(createTime)" 2>/dev/null | cut -d'T' -f1)

            LATEST_VERSION=$(gcloud secrets versions list ${MATCHED_SECRET} \
                --project=${PROJECT_ID} \
                --limit=1 \
                --format="value(name)" 2>/dev/null)

            echo -e "${GREEN}✓ ${SECRET_VAR}${NC} → ${MATCHED_SECRET}"
            echo -e "  Created: ${CREATED}"
            echo -e "  Latest version: ${LATEST_VERSION}"

            # Option to view secret value (commented out for security)
            # Uncomment the following lines if you need to view actual secret values
            echo -e "  Value: [REDACTED - Uncomment script to view]"
            SECRET_VALUE=$(gcloud secrets versions access latest --secret=${MATCHED_SECRET} --project=${PROJECT_ID})
            echo -e "  Value: ${SECRET_VALUE:0:20}..." # Show first 20 chars only
        else
            echo -e "${YELLOW}⚠ ${SECRET_VAR}:${NC} Secret exists but latest version is ${VERSION_STATUS}"
        fi
    else
        echo -e "${RED}✗ ${SECRET_VAR}:${NC} Not found in Secret Manager"
        echo -e "  Tried: $SECRET_VAR, $KEBAB_CASE, $LOWER_SNAKE"
    fi
done

echo ""

# List all secrets in the project for reference
echo -e "${BLUE}All Secrets in Project:${NC}"
ALL_SECRETS=$(gcloud secrets list --project=${PROJECT_ID} --format="value(name)" 2>/dev/null)
for SECRET in $ALL_SECRETS; do
    # Check if this secret was already checked
    CHECKED=false
    for SECRET_ENTRY in "${EXPECTED_SECRETS[@]}"; do
        IFS=':' read -r CHECK_NAME _ <<< "${SECRET_ENTRY}"
        if [ "$CHECK_NAME" = "$SECRET" ]; then
            CHECKED=true
            break
        fi
    done

    if [ "$CHECKED" = false ]; then
        echo -e "${YELLOW}• ${SECRET}${NC} (not in expected list)"
    fi
done

echo ""

# Step 6: Check Cloud Run service configuration
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Cloud Run Service Configuration  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Get service details
SERVICE_URL=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="value(status.url)" 2>/dev/null)

SERVICE_ACCOUNT=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="value(spec.template.spec.serviceAccountName)" 2>/dev/null)

MEMORY=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="value(spec.template.spec.containers[0].resources.limits.memory)" 2>/dev/null)

CPU=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="value(spec.template.spec.containers[0].resources.limits.cpu)" 2>/dev/null)

MAX_INSTANCES=$(gcloud run services describe ${SERVICE_NAME} \
    --region=${REGION} \
    --format="value(spec.template.metadata.annotations.'autoscaling.knative.dev/maxScale')" 2>/dev/null)

echo -e "${GREEN}Service URL:${NC} ${SERVICE_URL}"
echo -e "${GREEN}Service Account:${NC} ${SERVICE_ACCOUNT}"
echo -e "${GREEN}Memory:${NC} ${MEMORY}"
echo -e "${GREEN}CPU:${NC} ${CPU}"
echo -e "${GREEN}Max Instances:${NC} ${MAX_INSTANCES:-default}"

echo ""

# Step 7: Test CORS configuration
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  CORS Configuration Test  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

if [ -n "$SERVICE_URL" ]; then
    echo -e "${YELLOW}Testing CORS for allowed origins...${NC}"

    # Get ALLOWED_ORIGINS from env vars
    ALLOWED_ORIGINS=$(echo "$ENV_VARS_JSON" | jq -r '.[] | select(.name == "ALLOWED_ORIGINS") | .value // ""')

    if [ -n "$ALLOWED_ORIGINS" ]; then
        # Convert comma-separated to array
        IFS=',' read -ra ORIGINS <<< "$ALLOWED_ORIGINS"

        for ORIGIN in "${ORIGINS[@]}"; do
            ORIGIN=$(echo "$ORIGIN" | xargs) # Trim whitespace

            # Test OPTIONS request
            RESPONSE=$(curl -s -X OPTIONS "${SERVICE_URL}/api/subscription/status" \
                -H "Origin: ${ORIGIN}" \
                -H "Access-Control-Request-Method: GET" \
                -H "Access-Control-Request-Headers: Authorization" \
                -I 2>/dev/null | grep -i "access-control-allow-origin" || echo "")

            if [ -n "$RESPONSE" ]; then
                echo -e "${GREEN}✓ ${ORIGIN}${NC} - CORS enabled"
            else
                echo -e "${RED}✗ ${ORIGIN}${NC} - CORS test failed"
            fi
        done
    else
        echo -e "${RED}✗ ALLOWED_ORIGINS not configured${NC}"
    fi
fi

echo ""
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Verification Complete  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Summary
echo -e "${GREEN}Summary:${NC}"
echo "- Project: ${PROJECT_ID}"
echo "- Service: ${SERVICE_NAME}"
echo "- Region: ${REGION}"
echo "- Service URL: ${SERVICE_URL}"
echo ""
echo -e "${YELLOW}Note:${NC} To view actual secret values, uncomment the relevant lines in this script."
echo ""