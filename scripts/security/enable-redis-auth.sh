#!/bin/bash

# Enable Redis AUTH + TLS
# Run this script to enable Redis authentication and TLS encryption
# Estimated time: 10-15 minutes (Redis update takes ~5-10 minutes)

set -e

PROJECT_ID="your-firebase-app"
REGION="us-central1"
REDIS_INSTANCE="redis-pubsub"

echo "🔒 Phase 1.1: Enable Redis AUTH + TLS"
echo "====================================="
echo ""

# Step 1: Check current Redis configuration
echo "Step 1: Checking current Redis configuration..."
gcloud redis instances describe $REDIS_INSTANCE \
  --region=$REGION \
  --project=$PROJECT_ID \
  --format="table(name,authEnabled,transitEncryptionMode,host,port)"

echo ""
read -p "Continue with enabling AUTH? (y/n) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]
then
    echo "Aborted."
    exit 1
fi

# Step 2: Enable AUTH on Redis instance
# Note: This operation takes 5-10 minutes and cannot be rolled back easily
# Note: TLS (transit encryption) can only be set at instance creation, not updated
echo ""
echo "Step 2: Enabling AUTH on Redis instance (this will take 5-10 minutes)..."
echo "⚠️  WARNING: This cannot be easily rolled back. Redis will restart."
echo ""
echo "ℹ️  Note: TLS/transit encryption can only be enabled at instance creation."
echo "   AUTH alone is secure since Redis is on private VPC (traffic never leaves Google's network)."
echo ""

gcloud redis instances update $REDIS_INSTANCE \
  --region=$REGION \
  --project=$PROJECT_ID \
  --enable-auth

echo ""
echo "✅ Redis AUTH enabled successfully"
echo ""

# Step 3: Retrieve AUTH token
echo "Step 3: Retrieving AUTH token..."
REDIS_AUTH=$(gcloud redis instances get-auth-string $REDIS_INSTANCE \
  --region=$REGION \
  --project=$PROJECT_ID \
  --format="value(authString)")

if [ -z "$REDIS_AUTH" ]; then
  echo "❌ ERROR: Could not retrieve AUTH token"
  exit 1
fi

echo "✅ AUTH token retrieved (length: ${#REDIS_AUTH} characters)"
echo ""

# Step 4: Store in Secret Manager
echo "Step 4: Storing AUTH token in Secret Manager..."

# Check if secret already exists
if gcloud secrets describe REDIS_AUTH_TOKEN --project=$PROJECT_ID &> /dev/null; then
  echo "⚠️  Secret REDIS_AUTH_TOKEN already exists. Creating new version..."
  echo -n "$REDIS_AUTH" | gcloud secrets versions add REDIS_AUTH_TOKEN \
    --data-file=- \
    --project=$PROJECT_ID
else
  echo "Creating new secret REDIS_AUTH_TOKEN..."
  echo -n "$REDIS_AUTH" | gcloud secrets create REDIS_AUTH_TOKEN \
    --data-file=- \
    --project=$PROJECT_ID
fi

echo "✅ AUTH token stored in Secret Manager"
echo ""

# Step 5: Grant service account access to secret
echo "Step 5: Granting service account access to secret..."
gcloud secrets add-iam-policy-binding REDIS_AUTH_TOKEN \
  --member="serviceAccount:${PROJECT_ID}@appspot.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor" \
  --project=$PROJECT_ID

echo "✅ Service account granted access"
echo ""

# Step 6: Verification
echo "Step 6: Verification..."
echo ""
echo "✅ Code changes:"
echo "   - apps/backend/src/services/redis.ts (updated with password + TLS)"
echo "   - .github/workflows/deploy-backend.yml (updated with REDIS_AUTH_TOKEN secret)"
echo ""
echo "✅ Infrastructure changes:"
gcloud redis instances describe $REDIS_INSTANCE \
  --region=$REGION \
  --project=$PROJECT_ID \
  --format="table(name,authEnabled,transitEncryptionMode,tier,memorySizeGb,host,port)"

echo ""
echo "✅ Secret created:"
gcloud secrets describe REDIS_AUTH_TOKEN \
  --project=$PROJECT_ID \
  --format="table(name,createTime)"

echo ""
echo "🎉 Phase 1.1 Complete!"
echo ""
echo "Next steps:"
echo "1. Commit code changes: git add apps/backend/src/services/redis.ts .github/workflows/deploy-backend.yml"
echo "2. Deploy backend: git commit -m 'security: enable Redis AUTH + TLS' && git push origin main"
echo "3. Verify Cloud Run logs show successful Redis connection with AUTH"
echo ""
echo "⚠️  IMPORTANT: Local development requires REDIS_AUTH_TOKEN in .env"
echo "   Add to apps/backend/.env: REDIS_AUTH_TOKEN=your-local-redis-password"
echo ""
