#!/bin/bash

# Deploy Frontend Script
# Deploys the frontend to Firebase Hosting with authentication check

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo "🚀 Starting frontend deployment..."

# Step 1: Check Firebase and Google Cloud authentication
echo "Checking Firebase authentication..."
if ! firebase projects:list > /dev/null 2>&1; then
    echo -e "${YELLOW}⚠️  Firebase authentication expired${NC}"
    echo "Running: firebase login --reauth"
    firebase login --reauth

    # Verify authentication succeeded
    if ! firebase projects:list > /dev/null 2>&1; then
        echo -e "${RED}❌ Firebase authentication failed${NC}"
        exit 1
    fi
fi
echo -e "${GREEN}✅ Firebase authentication valid${NC}"

# Check Google Cloud authentication
echo "Checking Google Cloud authentication..."
if ! gcloud auth list --filter=status:ACTIVE --format="value(account)" > /dev/null 2>&1; then
    echo -e "${YELLOW}⚠️  Google Cloud authentication may be needed${NC}"
    echo "Running: gcloud auth login"
    gcloud auth login
fi

# Set the application default credentials if needed
if [ ! -f "$HOME/.config/gcloud/application_default_credentials.json" ]; then
    echo "Setting up Application Default Credentials..."
    gcloud auth application-default login
fi

# Step 2: Setup Node environment (for nvm users)
echo "Setting up Node environment..."
unset npm_config_prefix
if [ -f ~/.nvm/nvm.sh ]; then
    source ~/.nvm/nvm.sh
    nvm use
fi

# Step 3: Build shared package first (required dependency)
echo "Building shared package..."
(cd packages/shared && bun run build)

# Step 4: Build the frontend for production
echo "Building frontend for production..."
(cd apps/mobile && npm run build:production)

# Step 5: Deploy to Firebase Hosting
echo "Deploying to Firebase Hosting..."
firebase deploy --only hosting

echo -e "${GREEN}✅ Frontend deployed successfully!${NC}"
echo "Your app is available at: https://my.eb.app"