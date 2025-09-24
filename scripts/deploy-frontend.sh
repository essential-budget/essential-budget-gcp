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

# Step 1: Check Firebase authentication
echo "Checking Firebase authentication..."
if ! firebase projects:list > /dev/null 2>&1; then
    echo -e "${RED}❌ Firebase authentication expired${NC}"
    echo -e "${YELLOW}Please run: firebase login --reauth${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Firebase authentication valid${NC}"

# Step 2: Setup Node environment (for nvm users)
echo "Setting up Node environment..."
unset npm_config_prefix
if [ -f ~/.nvm/nvm.sh ]; then
    source ~/.nvm/nvm.sh
    nvm use
fi

# Step 3: Build the frontend for production
echo "Building frontend for production..."
cd apps/mobile && npm run build:production
cd ../.. # Return to project root for Firebase deployment

# Step 4: Deploy to Firebase Hosting
echo "Deploying to Firebase Hosting..."
firebase deploy --only hosting

echo -e "${GREEN}✅ Frontend deployed successfully!${NC}"
echo "Your app is available at: https://my.eb.app"