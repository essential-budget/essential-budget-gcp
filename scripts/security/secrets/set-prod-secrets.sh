#!/bin/bash

# Set Production Secrets Script
#
# This script manages secrets in Google Secret Manager and links them to Cloud Run.
# It will:
# 1. Sign you into Google Cloud
# 2. Prompt for each secret value
# 3. Update Secret Manager
# 4. Link secrets to Cloud Run backend service

set -e

# Configuration
PROJECT_ID="your-firebase-app"
SERVICE_NAME="backend"
REGION="us-central1"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Backend Secrets Update Script  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Step 1: Login to Google Cloud
echo -e "${YELLOW}Step 1: Authenticating with Google Cloud...${NC}"
# Check if already logged in
if gcloud auth list --filter=status:ACTIVE --format="value(account)" &>/dev/null; then
    CURRENT_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)")
    echo -e "${GREEN}✓ Already authenticated as: ${CURRENT_ACCOUNT}${NC}"
    echo -n "Continue with this account? (y/n): "
    read -r CONTINUE
    if [[ ! "$CONTINUE" =~ ^[Yy]$ ]]; then
        echo "Initiating new login..."
        gcloud auth login
    fi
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

# Define secrets to manage (using parallel arrays for bash 3 compatibility)
# Using consistent uppercase naming for both environment variables and secret names
SECRET_ENV_VARS=("STRIPE_SECRET_KEY" "STRIPE_WEBHOOK_SECRET" "GEMINI_API_KEY" "DATABASE_PASSWORD")
SECRET_NAMES=("STRIPE_SECRET_KEY" "STRIPE_WEBHOOK_SECRET" "GEMINI_API_KEY" "DATABASE_PASSWORD")
SECRET_DESCRIPTIONS=("Stripe API Secret Key" "Stripe Webhook Endpoint Secret" "Google Gemini API Key" "PostgreSQL Database Password")
SECRET_HELP_TEXTS=("Get from https://dashboard.stripe.com/apikeys" "Get from https://dashboard.stripe.com/webhooks" "Get from https://aistudio.google.com/apikey" "Password for Cloud SQL user 'backend-app'")

echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Step 2: Update Secrets  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""
echo "For each secret, you can:"
echo "  - Enter a new value to update it"
echo "  - Press Enter to skip and keep the existing value"
echo "  - Enter 'DELETE' to remove the secret"
echo ""

# Track which secrets need to be linked
SECRETS_TO_LINK=""

# Process each secret
for i in "${!SECRET_ENV_VARS[@]}"; do
    ENV_VAR="${SECRET_ENV_VARS[$i]}"
    SECRET_NAME="${SECRET_NAMES[$i]}"
    DESCRIPTION="${SECRET_DESCRIPTIONS[$i]}"
    HELP_TEXT="${SECRET_HELP_TEXTS[$i]}"

    echo ""
    echo -e "${YELLOW}─────────────────────────────────────────${NC}"
    echo -e "${BLUE}${DESCRIPTION}${NC}"
    if [ -n "$HELP_TEXT" ]; then
        echo -e "  ${HELP_TEXT}"
    fi
    echo ""

    # Check if secret exists
    EXISTING_VALUE=""
    if gcloud secrets describe ${SECRET_NAME} --project=${PROJECT_ID} &>/dev/null 2>&1; then
        # Secret exists
        CREATED=$(gcloud secrets describe ${SECRET_NAME} \
            --project=${PROJECT_ID} \
            --format="value(createTime)" 2>/dev/null | cut -d'T' -f1)
        VERSION_COUNT=$(gcloud secrets versions list ${SECRET_NAME} \
            --project=${PROJECT_ID} \
            --format="value(name)" 2>/dev/null | wc -l | tr -d ' ')

        echo -e "${GREEN}✓ Secret exists${NC}"
        echo "  Created: ${CREATED}"
        echo "  Versions: ${VERSION_COUNT}"

        # Show first few characters of current value for verification
        CURRENT_VALUE=$(gcloud secrets versions access latest \
            --secret=${SECRET_NAME} \
            --project=${PROJECT_ID} 2>/dev/null || echo "")

        if [ -n "$CURRENT_VALUE" ]; then
            # Show first 20 chars for non-sensitive verification
            if [ ${#CURRENT_VALUE} -gt 20 ]; then
                echo "  Current value: ${CURRENT_VALUE:0:20}..."
            else
                echo "  Current value: [${#CURRENT_VALUE} characters]"
            fi
        fi

        echo ""
        echo -n "Enter new value (or press Enter to keep current, or 'DELETE' to remove): "
    else
        echo -e "${YELLOW}⚠ Secret does not exist${NC}"
        echo ""
        echo -n "Enter value to create secret (or press Enter to skip): "
    fi

    # Read secret value (hide input)
    read -s -r NEW_VALUE
    echo "" # New line after hidden input

    if [ "$NEW_VALUE" = "DELETE" ]; then
        # Delete the secret
        echo -n "Are you sure you want to delete this secret? (y/n): "
        read -r CONFIRM_DELETE
        if [[ "$CONFIRM_DELETE" =~ ^[Yy]$ ]]; then
            gcloud secrets delete ${SECRET_NAME} --project=${PROJECT_ID} --quiet
            echo -e "${RED}✗ Secret deleted${NC}"
        else
            echo "Deletion cancelled"
        fi
    elif [ -n "$NEW_VALUE" ]; then
        # Create or update the secret
        if gcloud secrets describe ${SECRET_NAME} --project=${PROJECT_ID} &>/dev/null 2>&1; then
            # Update existing secret
            echo -n "$NEW_VALUE" | gcloud secrets versions add ${SECRET_NAME} \
                --project=${PROJECT_ID} \
                --data-file=- >/dev/null 2>&1
            echo -e "${GREEN}✓ Secret updated${NC}"
        else
            # Create new secret
            echo -n "$NEW_VALUE" | gcloud secrets create ${SECRET_NAME} \
                --project=${PROJECT_ID} \
                --replication-policy="automatic" \
                --data-file=- >/dev/null 2>&1
            echo -e "${GREEN}✓ Secret created${NC}"
        fi
        SECRETS_TO_LINK="${SECRETS_TO_LINK} --set-secrets=${ENV_VAR}=${SECRET_NAME}:latest"
    else
        # Skip - keep existing or leave unset
        if gcloud secrets describe ${SECRET_NAME} --project=${PROJECT_ID} &>/dev/null 2>&1; then
            echo -e "${BLUE}↷ Keeping existing secret${NC}"
            SECRETS_TO_LINK="${SECRETS_TO_LINK} --set-secrets=${ENV_VAR}=${SECRET_NAME}:latest"
        else
            echo -e "${YELLOW}⊘ Skipped - secret not created${NC}"
        fi
    fi
    echo ""
done

# Step 3: Link secrets to Cloud Run
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Step 3: Link Secrets to Cloud Run  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

if [ -n "$SECRETS_TO_LINK" ]; then
    echo -e "${YELLOW}Updating Cloud Run service to use secrets from Secret Manager...${NC}"

    # Update the service to use secrets from Secret Manager
    # Note: We don't remove env vars in case they don't exist (would cause error)
    gcloud run services update ${SERVICE_NAME} \
        --region=${REGION} \
        --project=${PROJECT_ID} \
        ${SECRETS_TO_LINK} \
        --quiet

    echo -e "${GREEN}✅ Secrets successfully linked to Cloud Run backend!${NC}"
else
    echo -e "${YELLOW}No secrets to link.${NC}"
fi

echo ""
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Update Complete  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Show summary
echo "Summary:"
echo "- Project: ${PROJECT_ID}"
echo "- Service: ${SERVICE_NAME}"
echo "- Region: ${REGION}"
echo ""

# Verify configuration
echo "To verify the secret configuration, run:"
echo "  ./scripts/verify-production-config.sh"
echo ""
echo "To view secret references in Cloud Run:"
echo "  gcloud run services describe ${SERVICE_NAME} --region=${REGION} --format='yaml' | grep -A5 secretKeyRef"