#!/bin/bash

# Script to grant Cloud Run service account access to Secret Manager secrets
# This fixes the permission denied errors when Cloud Run tries to access secrets

set -e

# Configuration
PROJECT_ID="your-firebase-app"
SERVICE_ACCOUNT="your-firebase-app@appspot.gserviceaccount.com"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Grant Secret Manager Access to Cloud Run  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

echo -e "${YELLOW}Granting Secret Manager Secret Accessor role to service account...${NC}"
echo "Service Account: ${SERVICE_ACCOUNT}"
echo ""

# List of secrets that need access
# Using consistent uppercase naming for all secrets
SECRETS=(
    "PADDLE_API_KEY"
    "PADDLE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "REDIS_AUTH_TOKEN"
    "CRON_AUTH_TOKEN"
    "RECEIPT_CONTRIBUTOR_KEY_SECRET"
    "ADMIN_API_KEY"
)

# Grant access to each secret
for SECRET_NAME in "${SECRETS[@]}"; do
    echo -n "Checking secret '${SECRET_NAME}'... "

    # Check if secret exists
    if gcloud secrets describe ${SECRET_NAME} --project=${PROJECT_ID} &>/dev/null 2>&1; then
        # Grant access to the service account
        gcloud secrets add-iam-policy-binding ${SECRET_NAME} \
            --member="serviceAccount:${SERVICE_ACCOUNT}" \
            --role="roles/secretmanager.secretAccessor" \
            --project=${PROJECT_ID} \
            --quiet >/dev/null 2>&1

        echo -e "${GREEN}✓ Access granted${NC}"
    else
        echo -e "${YELLOW}⊘ Secret not found${NC}"
    fi
done

echo ""
echo -e "${GREEN}✅ Secret Manager permissions configured!${NC}"
echo ""
echo "The Cloud Run service account now has access to read secrets."
echo ""
echo "Next steps:"
echo "1. Run ./scripts/set-prod-secrets.sh again to link the secrets"
echo "2. Or manually trigger a redeployment from GitHub Actions"
