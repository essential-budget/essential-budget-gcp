#!/bin/bash

# Rollback Cloud Run Deployment
# This script allows rolling back to a previous version of the backend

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
echo -e "${GREEN}  Cloud Run Rollback Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Check if gcloud is installed
if ! command -v gcloud &> /dev/null; then
    echo -e "${RED}Error: gcloud CLI is not installed${NC}"
    echo "Please install the Google Cloud SDK: https://cloud.google.com/sdk/docs/install"
    exit 1
fi

# Set project
gcloud config set project $PROJECT_ID

echo -e "${YELLOW}Fetching revision history...${NC}"
echo ""

# Get list of revisions
echo -e "${BLUE}Available revisions:${NC}"
gcloud run revisions list \
    --service=$SERVICE_NAME \
    --region=$REGION \
    --format="table(name:label=REVISION,metadata.annotations.'run.googleapis.com/client-version':label=DEPLOYED,status.conditions[0].lastTransitionTime.date():label=DATE,spec.containers[0].image:label=IMAGE)" \
    --limit=10

echo ""
echo -e "${YELLOW}Current traffic allocation:${NC}"
gcloud run services describe $SERVICE_NAME \
    --region=$REGION \
    --format="table(spec.traffic[].revisionName:label=REVISION,spec.traffic[].percent:label=TRAFFIC)"

echo ""
echo -e "${YELLOW}Enter the revision name to rollback to (or 'cancel' to exit):${NC}"
read REVISION_NAME

if [ "$REVISION_NAME" = "cancel" ] || [ -z "$REVISION_NAME" ]; then
    echo -e "${YELLOW}Rollback cancelled${NC}"
    exit 0
fi

# Confirm rollback
echo ""
echo -e "${YELLOW}Are you sure you want to rollback to revision: ${REVISION_NAME}? (yes/no)${NC}"
read CONFIRM

if [ "$CONFIRM" != "yes" ]; then
    echo -e "${YELLOW}Rollback cancelled${NC}"
    exit 0
fi

# Perform rollback
echo ""
echo -e "${YELLOW}Rolling back to revision: $REVISION_NAME...${NC}"

gcloud run services update-traffic $SERVICE_NAME \
    --region=$REGION \
    --to-revisions=$REVISION_NAME=100

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Rollback Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Show new traffic allocation
echo -e "${YELLOW}New traffic allocation:${NC}"
gcloud run services describe $SERVICE_NAME \
    --region=$REGION \
    --format="table(spec.traffic[].revisionName:label=REVISION,spec.traffic[].percent:label=TRAFFIC)"

# Get service URL
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME --region $REGION --format 'value(status.url)')

echo ""
echo -e "${YELLOW}Service URL:${NC} $SERVICE_URL"
echo ""
echo -e "${YELLOW}Test the rollback:${NC}"
echo "  curl $SERVICE_URL/health"
echo ""