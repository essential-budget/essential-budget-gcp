#!/bin/bash

# Set Production Environment Variables & Cloud Run Configuration Script
#
# This script updates both:
# 1. Environment variables from backend.env.yaml
# 2. Cloud Run scaling/resource settings
#
# All changes take effect immediately without code deployment

set -e

PROJECT_ID="your-firebase-app"
SERVICE="backend"
REGION="us-central1"

# Cloud Run Configuration (edit these values as needed)
# Current: Production settings (as of Dec 2025)
# See: docs/core-platform/deployment/cloud-run-scaling.md for scaling guidance
CLOUD_RUN_CPU="1"
CLOUD_RUN_MEMORY="2Gi"
CLOUD_RUN_MIN_INSTANCES="1"
CLOUD_RUN_MAX_INSTANCES="10"
CLOUD_RUN_CONCURRENCY="80"

echo "🔧 Updating Cloud Run backend configuration..."
echo ""
echo "📋 Cloud Run Settings:"
echo "  CPU: ${CLOUD_RUN_CPU}"
echo "  Memory: ${CLOUD_RUN_MEMORY}"
echo "  Min Instances: ${CLOUD_RUN_MIN_INSTANCES}"
echo "  Max Instances: ${CLOUD_RUN_MAX_INSTANCES}"
echo "  Concurrency: ${CLOUD_RUN_CONCURRENCY}"
echo ""

# Update Cloud Run service with scaling/resource settings AND environment variables
gcloud run services update ${SERVICE} \
  --region=${REGION} \
  --project=${PROJECT_ID} \
  --cpu=${CLOUD_RUN_CPU} \
  --memory=${CLOUD_RUN_MEMORY} \
  --min-instances=${CLOUD_RUN_MIN_INSTANCES} \
  --max-instances=${CLOUD_RUN_MAX_INSTANCES} \
  --concurrency=${CLOUD_RUN_CONCURRENCY} \
  --add-cloudsql-instances ${PROJECT_ID}:${REGION}:your-app-prod \
  --env-vars-file=backend.env.yaml

echo ""
echo "✅ Configuration updated successfully!"
echo ""
echo "📋 Updated settings include:"
echo ""
echo "  Cloud Run Scaling:"
echo "    - CPU: ${CLOUD_RUN_CPU}"
echo "    - Memory: ${CLOUD_RUN_MEMORY}"
echo "    - Min Instances: ${CLOUD_RUN_MIN_INSTANCES}"
echo "    - Max Instances: ${CLOUD_RUN_MAX_INSTANCES}"
echo "    - Concurrency: ${CLOUD_RUN_CONCURRENCY}"
echo ""
echo "  Environment Variables:"
echo "    - CORS origins (ALLOWED_ORIGINS)"
echo "    - Firebase configuration"
echo "    - AI model settings"
echo "    - Database pool size (DB_POOL_SIZE)"
echo "    - Feature flags"
echo ""
echo "The service is rolling out the new configuration."
echo "This may take 1-2 minutes to complete."
echo ""
echo "💡 To verify the configuration after deployment:"
echo "   ./scripts/verify-production-config.sh"
echo ""

echo "Testing CORS after update completes..."
sleep 10

# Test CORS
echo ""
echo "Testing CORS preflight request from https://my.eb.app..."
CORS_ORIGIN=$(curl -sI -X OPTIONS https://api.eb.app/api/subscription/checkout \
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