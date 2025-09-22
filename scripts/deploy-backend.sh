#!/bin/bash

# Deploy Backend to Cloud Run
# This script builds and deploys the backend service to Google Cloud Run

set -e

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
PROJECT_ID="${GCP_PROJECT_ID:-your-firebase-app}"
SERVICE_NAME="backend"
REGION="${GCP_REGION:-us-central1}"
IMAGE_NAME="my-eb-app-backend"

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Cloud Run Backend Deployment Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Check if gcloud is installed
if ! command -v gcloud &> /dev/null; then
    echo -e "${RED}Error: gcloud CLI is not installed${NC}"
    echo "Please install the Google Cloud SDK: https://cloud.google.com/sdk/docs/install"
    exit 1
fi

# Check if docker is installed
if ! command -v docker &> /dev/null; then
    echo -e "${RED}Error: Docker is not installed${NC}"
    echo "Please install Docker: https://docs.docker.com/get-docker/"
    exit 1
fi

# Get current git commit SHA
GIT_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "latest")

echo -e "${YELLOW}Configuration:${NC}"
echo "  Project ID: $PROJECT_ID"
echo "  Service Name: $SERVICE_NAME"
echo "  Region: $REGION"
echo "  Image Name: $IMAGE_NAME"
echo "  Git SHA: $GIT_SHA"
echo ""

# Authenticate with Google Cloud
echo -e "${YELLOW}Step 1: Authenticating with Google Cloud...${NC}"
gcloud auth application-default login --quiet || true
gcloud config set project $PROJECT_ID

# Enable required APIs
echo -e "${YELLOW}Step 2: Enabling required APIs...${NC}"
gcloud services enable cloudbuild.googleapis.com run.googleapis.com containerregistry.googleapis.com

# Build Docker image for AMD64/Linux (required for Cloud Run)
echo -e "${YELLOW}Step 3: Building Docker image for AMD64/Linux...${NC}"
docker build \
    --platform linux/amd64 \
    -f apps/backend/Dockerfile \
    -t gcr.io/$PROJECT_ID/$IMAGE_NAME:$GIT_SHA \
    -t gcr.io/$PROJECT_ID/$IMAGE_NAME:latest \
    .

# Configure Docker to use gcloud for authentication
echo -e "${YELLOW}Step 4: Configuring Docker authentication...${NC}"
gcloud auth configure-docker --quiet

# Push image to Container Registry
echo -e "${YELLOW}Step 5: Pushing image to Container Registry...${NC}"
docker push gcr.io/$PROJECT_ID/$IMAGE_NAME:$GIT_SHA
docker push gcr.io/$PROJECT_ID/$IMAGE_NAME:latest

# Deploy to Cloud Run
echo -e "${YELLOW}Step 6: Deploying to Cloud Run...${NC}"
gcloud run deploy $SERVICE_NAME \
    --image gcr.io/$PROJECT_ID/$IMAGE_NAME:$GIT_SHA \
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
    --set-env-vars NODE_ENV=production,FRONTEND_URL=https://your-firebase-app.web.app,FIREBASE_PROJECT_ID=$PROJECT_ID

# Get the service URL
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME --region $REGION --format 'value(status.url)')

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Deployment Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "Service URL: ${YELLOW}$SERVICE_URL${NC}"
echo ""
echo -e "${YELLOW}Next Steps:${NC}"
echo "1. Update the frontend .env file with:"
echo "   VITE_CLOUD_RUN_URL=$SERVICE_URL"
echo ""
echo "2. Configure secrets (if not already done):"
echo "   ./scripts/setup-secrets.sh"
echo ""
echo "3. Test the deployment:"
echo "   curl $SERVICE_URL/health"
echo ""