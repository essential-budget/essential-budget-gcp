#!/bin/bash

# Script to enable unauthenticated access to the backend Cloud Run service
# This allows the service to handle its own authentication via Firebase tokens

set -e

PROJECT_ID="your-firebase-app"
SERVICE="backend"
REGION="us-central1"

echo "🔓 Enabling public access to Cloud Run backend service..."
echo ""
echo "This will allow unauthenticated HTTP access to the backend."
echo "The backend will still require Firebase authentication for protected routes."
echo ""

# Add IAM policy binding to allow all users to invoke the service
echo "Adding allUsers as run.invoker..."
gcloud run services add-iam-policy-binding ${SERVICE} \
  --region=${REGION} \
  --project=${PROJECT_ID} \
  --member="allUsers" \
  --role="roles/run.invoker"

echo ""
echo "✅ Public access enabled successfully!"
echo ""
echo "What this means:"
echo "  - Cloud Run will accept all HTTP requests (no Google IAM auth required)"
echo "  - Firebase authentication is still required for protected API routes"
echo "  - CORS preflight requests will now work"
echo "  - Stripe webhooks can reach the backend"
echo "  - Public routes (/api/health, /api/subscription/webhook) are accessible"
echo ""
echo "Testing the health endpoint..."
echo ""

# Test the health endpoint
HEALTH_STATUS=$(curl -s -o /dev/null -w "%{http_code}" https://your-backend.a.run.app/api/health)

if [ "$HEALTH_STATUS" = "200" ]; then
    echo "✅ Health endpoint is accessible (HTTP $HEALTH_STATUS)"
else
    echo "⚠️  Health endpoint returned HTTP $HEALTH_STATUS (this may take a minute to propagate)"
    echo "    Try again in 30 seconds with:"
    echo "    curl https://your-backend.a.run.app/api/health"
fi

echo ""
echo "To verify CORS is working, check that preflight requests succeed:"
echo "curl -I -X OPTIONS https://your-backend.a.run.app/api/subscription/checkout \\"
echo "  -H 'Origin: https://my.eb.app' \\"
echo "  -H 'Access-Control-Request-Method: POST'"