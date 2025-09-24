#!/bin/bash

# Script to link Google Secret Manager secrets to Cloud Run backend service
# This properly configures the backend to pull secret values from Secret Manager

set -e

# Configuration
PROJECT_ID="your-firebase-app"
SERVICE_NAME="backend"
REGION="us-central1"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${YELLOW}🔐 Linking Secret Manager secrets to Cloud Run backend service...${NC}"
echo ""

# Map environment variable names to Secret Manager secret names
declare -A SECRET_MAPPINGS=(
    ["STRIPE_SECRET_KEY"]="stripe-secret-key"
    ["STRIPE_WEBHOOK_SECRET"]="stripe-webhook-secret"
    ["GEMINI_API_KEY"]="GEMINI_API_KEY"
)

# Build the secret flags for gcloud command
SECRET_FLAGS=""
for ENV_VAR in "${!SECRET_MAPPINGS[@]}"; do
    SECRET_NAME="${SECRET_MAPPINGS[$ENV_VAR]}"

    # Check if secret exists
    if gcloud secrets describe ${SECRET_NAME} --project=${PROJECT_ID} &>/dev/null; then
        echo -e "${GREEN}✓ Linking ${ENV_VAR} to secret '${SECRET_NAME}'${NC}"
        SECRET_FLAGS="${SECRET_FLAGS} --set-secrets=${ENV_VAR}=${SECRET_NAME}:latest"
    else
        echo -e "${RED}✗ Secret '${SECRET_NAME}' not found for ${ENV_VAR}${NC}"
        echo "  Create it with: gcloud secrets create ${SECRET_NAME} --data-file=- --project=${PROJECT_ID}"
    fi
done

# Remove the null-valued env vars and link to secrets instead
echo ""
echo -e "${YELLOW}Updating Cloud Run service with proper secret references...${NC}"

gcloud run services update ${SERVICE_NAME} \
    --region=${REGION} \
    --project=${PROJECT_ID} \
    ${SECRET_FLAGS} \
    --remove-env-vars=STRIPE_SECRET_KEY,STRIPE_WEBHOOK_SECRET,GEMINI_API_KEY

echo ""
echo -e "${GREEN}✅ Secrets successfully linked to Cloud Run backend!${NC}"
echo ""
echo "The service will now pull secret values directly from Secret Manager."
echo "This is more secure than storing them as environment variables."
echo ""
echo "To verify the configuration, run:"
echo "gcloud run services describe ${SERVICE_NAME} --region=${REGION} --format='yaml' | grep -A5 secretKeyRef"