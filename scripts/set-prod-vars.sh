#!/bin/bash

# Set Production Environment Variables Script
#
# This script sets non-secret environment variables on the deployed Cloud Run
# backend service using the values from backend.env.yaml

set -e

PROJECT_ID="your-firebase-app"
SERVICE="backend"
REGION="us-central1"

echo "🔧 Updating environment variables for Cloud Run backend service..."
echo ""

# Update all the environment variables using the env file
# This avoids issues with commas in ALLOWED_ORIGINS
gcloud run services update ${SERVICE} \
  --region=${REGION} \
  --project=${PROJECT_ID} \
  --env-vars-file=backend.env.yaml

echo ""
echo "✅ Environment variables updated successfully!"
echo ""
echo "The service is being redeployed with the new configuration."
echo "This may take 1-2 minutes to complete."
echo ""
echo "Testing CORS after update completes..."
sleep 10

# Test CORS
echo ""
echo "Testing CORS preflight request from https://my.eb.app..."
CORS_ORIGIN=$(curl -sI -X OPTIONS https://your-backend.a.run.app/api/subscription/checkout \
  -H "Origin: https://my.eb.app" \
  -H "Access-Control-Request-Method: POST" \
  | grep -i "access-control-allow-origin" | cut -d' ' -f2 | tr -d '\r')

if [[ "$CORS_ORIGIN" == "https://my.eb.app" ]]; then
    echo "✅ CORS is working correctly! Origin allowed: $CORS_ORIGIN"
else
    echo "⚠️  CORS origin mismatch. Got: '$CORS_ORIGIN'"
    echo "   Expected: 'https://my.eb.app'"
    echo "   The service may still be updating. Try again in a minute."
fi