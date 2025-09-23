#!/bin/bash

# Backend Deployment Script for Google Cloud Run using Cloud Build
# This script deploys the backend service to Cloud Run using source-based deployment
# No local Docker required!

set -e  # Exit on error

# Configuration
PROJECT_ID="your-firebase-app"
SERVICE_NAME="backend"
REGION="us-central1"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Cloud Run Backend Deployment Script${NC}"
echo -e "${GREEN}        (Using Cloud Build)${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Check if running from project root
if [ ! -f "package.json" ] || [ ! -d "apps/backend" ]; then
    echo -e "${RED}Error: This script must be run from the project root directory${NC}"
    echo "Current directory: $(pwd)"
    exit 1
fi

# Check for required tools
command -v gcloud >/dev/null 2>&1 || {
    echo -e "${RED}Error: gcloud CLI is not installed${NC}"
    echo "Please install it from: https://cloud.google.com/sdk/docs/install"
    exit 1
}

echo -e "${YELLOW}Configuration:${NC}"
echo "  Project ID: $PROJECT_ID"
echo "  Service Name: $SERVICE_NAME"
echo "  Region: $REGION"
echo "  Source: apps/backend"
echo ""

# Authenticate with Google Cloud
echo -e "${YELLOW}Step 1: Checking authentication...${NC}"
# Check if already authenticated
if gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
    ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)")
    echo "✓ Authenticated as: $ACCOUNT"
else
    echo "Please authenticate with Google Cloud"
    gcloud auth login --quiet
fi

# Set project without triggering keychain - use environment variable instead
export CLOUDSDK_CORE_PROJECT=$PROJECT_ID
echo "✓ Using project: $PROJECT_ID"
echo ""

# Enable required APIs
echo -e "${YELLOW}Step 2: Checking required APIs...${NC}"
# Try to list services first to check if they're enabled
REQUIRED_APIS="cloudbuild.googleapis.com run.googleapis.com artifactregistry.googleapis.com"
APIS_TO_ENABLE=""

for api in $REQUIRED_APIS; do
    if gcloud services list --enabled --filter="name:$api" --project=$PROJECT_ID --format="value(name)" 2>/dev/null | grep -q "$api"; then
        echo "  ✓ $api is already enabled"
    else
        echo "  → Need to enable $api"
        APIS_TO_ENABLE="$APIS_TO_ENABLE $api"
    fi
done

if [ -n "$APIS_TO_ENABLE" ]; then
    echo ""
    echo "Enabling APIs:$APIS_TO_ENABLE"
    gcloud services enable $APIS_TO_ENABLE --project=$PROJECT_ID 2>/dev/null || {
        echo -e "${RED}Warning: Could not enable APIs automatically.${NC}"
        echo "Please enable them manually in the Google Cloud Console:"
        echo "  https://console.cloud.google.com/apis/library?project=$PROJECT_ID"
        echo ""
        echo "Required APIs:"
        for api in $APIS_TO_ENABLE; do
            echo "  - $api"
        done
        echo ""
        read -p "Press Enter to continue after enabling the APIs manually..."
    }
else
    echo "✓ All required APIs are enabled"
fi
echo ""

# Grant Cloud Build service account necessary permissions
echo -e "${YELLOW}Step 3: Configuring Cloud Build permissions...${NC}"
PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format="value(projectNumber)" --project=$PROJECT_ID 2>/dev/null)
if [ -n "$PROJECT_NUMBER" ]; then
    CLOUD_BUILD_SA="${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com"
    COMPUTE_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

    echo "Cloud Build Service Account: $CLOUD_BUILD_SA"
    echo "Compute Service Account: $COMPUTE_SA"
    echo ""

    # Grant Storage Admin role to Cloud Build service account
    echo "Granting Storage Admin role to Cloud Build..."
    gcloud projects add-iam-policy-binding $PROJECT_ID \
        --member="serviceAccount:${CLOUD_BUILD_SA}" \
        --role="roles/storage.admin" \
        --project=$PROJECT_ID \
        --quiet 2>/dev/null || echo "  (Already has Storage Admin role or unable to grant)"

    # Grant Cloud Run Admin role to Cloud Build service account
    echo "Granting Cloud Run Admin role to Cloud Build..."
    gcloud projects add-iam-policy-binding $PROJECT_ID \
        --member="serviceAccount:${CLOUD_BUILD_SA}" \
        --role="roles/run.admin" \
        --project=$PROJECT_ID \
        --quiet 2>/dev/null || echo "  (Already has Cloud Run Admin role or unable to grant)"

    # Grant Service Account User role
    echo "Granting Service Account User role to Cloud Build..."
    gcloud projects add-iam-policy-binding $PROJECT_ID \
        --member="serviceAccount:${CLOUD_BUILD_SA}" \
        --role="roles/iam.serviceAccountUser" \
        --project=$PROJECT_ID \
        --quiet 2>/dev/null || echo "  (Already has Service Account User role or unable to grant)"

    echo "✓ Cloud Build permissions configured"
else
    echo -e "${YELLOW}Warning: Could not get project number. You may need to manually grant permissions.${NC}"
    echo "Visit: https://console.cloud.google.com/cloud-build/settings?project=$PROJECT_ID"
    echo "And enable 'Cloud Run Admin' and 'Service Account User' roles."
    read -p "Press Enter to continue..."
fi
echo ""

# Deploy to Cloud Run using Cloud Build (no local Docker required!)
echo -e "${YELLOW}Step 4: Deploying to Cloud Run...${NC}"
echo "This will:"
echo "  1. Upload source code to Cloud Build"
echo "  2. Build the container image in the cloud"
echo "  3. Deploy to Cloud Run"
echo ""
echo "Starting deployment..."
echo ""

# Run the deployment
gcloud run deploy $SERVICE_NAME \
    --source apps/backend \
    --region $REGION \
    --platform managed \
    --allow-unauthenticated \
    --port 8080 \
    --cpu 2 \
    --memory 2Gi \
    --min-instances 0 \
    --max-instances 100 \
    --timeout 60 \
    --service-account ${PROJECT_ID}@appspot.gserviceaccount.com \
    --set-env-vars NODE_ENV=production,FRONTEND_URL=https://your-firebase-app.web.app,FIREBASE_PROJECT_ID=$PROJECT_ID,FIREBASE_DATABASE_ID=my-eb-app-db \
    --project=$PROJECT_ID \
    --quiet

# Get the service URL
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME --region $REGION --project=$PROJECT_ID --format 'value(status.url)')

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Deployment Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo "Service URL: $SERVICE_URL"
echo ""
echo "To view logs:"
echo "  gcloud run logs read --service=$SERVICE_NAME --region=$REGION --project=$PROJECT_ID"
echo ""
echo "To update environment variables:"
echo "  gcloud run services update $SERVICE_NAME --region=$REGION --project=$PROJECT_ID --update-env-vars KEY=VALUE"
echo ""