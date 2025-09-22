#!/bin/bash

# Setup Secrets for Cloud Run
# This script configures secrets in Google Secret Manager for the backend

set -e

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
PROJECT_ID="${GCP_PROJECT_ID:-your-firebase-app}"
SERVICE_NAME="backend"
REGION="${GCP_REGION:-us-central1}"

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Cloud Run Secrets Setup Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Check if gcloud is installed
if ! command -v gcloud &> /dev/null; then
    echo -e "${RED}Error: gcloud CLI is not installed${NC}"
    echo "Please install the Google Cloud SDK: https://cloud.google.com/sdk/docs/install"
    exit 1
fi

echo -e "${YELLOW}Configuration:${NC}"
echo "  Project ID: $PROJECT_ID"
echo "  Service Name: $SERVICE_NAME"
echo "  Region: $REGION"
echo ""

# Set project
gcloud config set project $PROJECT_ID

# Enable Secret Manager API
echo -e "${YELLOW}Step 1: Enabling Secret Manager API...${NC}"
gcloud services enable secretmanager.googleapis.com

# Function to create or update a secret
create_or_update_secret() {
    local secret_name=$1
    local secret_value=$2

    # Check if secret exists
    if gcloud secrets describe $secret_name &>/dev/null; then
        echo -e "${BLUE}  Updating existing secret: $secret_name${NC}"
        echo -n "$secret_value" | gcloud secrets versions add $secret_name --data-file=-
    else
        echo -e "${GREEN}  Creating new secret: $secret_name${NC}"
        echo -n "$secret_value" | gcloud secrets create $secret_name --data-file=-
    fi

    # Grant access to the service account
    gcloud secrets add-iam-policy-binding $secret_name \
        --member="serviceAccount:${PROJECT_ID}@appspot.gserviceaccount.com" \
        --role="roles/secretmanager.secretAccessor" \
        --quiet &>/dev/null
}

echo ""
echo -e "${YELLOW}Step 2: Configuring Secrets...${NC}"
echo ""

# Stripe Secret Key
echo -e "${YELLOW}Enter your Stripe Secret Key (starts with 'sk_'):${NC}"
read -s STRIPE_SECRET_KEY
echo ""
if [ -n "$STRIPE_SECRET_KEY" ]; then
    create_or_update_secret "stripe-secret-key" "$STRIPE_SECRET_KEY"
else
    echo -e "${YELLOW}  Skipping Stripe Secret Key${NC}"
fi

# Stripe Webhook Secret
echo -e "${YELLOW}Enter your Stripe Webhook Secret (starts with 'whsec_'):${NC}"
read -s STRIPE_WEBHOOK_SECRET
echo ""
if [ -n "$STRIPE_WEBHOOK_SECRET" ]; then
    create_or_update_secret "stripe-webhook-secret" "$STRIPE_WEBHOOK_SECRET"
else
    echo -e "${YELLOW}  Skipping Stripe Webhook Secret${NC}"
fi

# Gemini API Key
echo -e "${YELLOW}Enter your Gemini API Key:${NC}"
read -s GEMINI_API_KEY
echo ""
if [ -n "$GEMINI_API_KEY" ]; then
    create_or_update_secret "gemini-api-key" "$GEMINI_API_KEY"
else
    echo -e "${YELLOW}  Skipping Gemini API Key${NC}"
fi

echo ""
echo -e "${YELLOW}Step 3: Updating Cloud Run service with secrets...${NC}"

# Update Cloud Run service with secrets
gcloud run services update $SERVICE_NAME \
    --region $REGION \
    --update-secrets=STRIPE_SECRET_KEY=stripe-secret-key:latest,STRIPE_WEBHOOK_SECRET=stripe-webhook-secret:latest,GEMINI_API_KEY=gemini-api-key:latest

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Secrets Setup Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "${YELLOW}Secrets configured:${NC}"
echo "  ✓ stripe-secret-key"
echo "  ✓ stripe-webhook-secret"
echo "  ✓ gemini-api-key"
echo ""
echo -e "${YELLOW}Note:${NC} The Cloud Run service has been updated with the new secrets."
echo "It may take a few minutes for the changes to propagate."
echo ""