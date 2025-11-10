#!/bin/bash
# Fix Cloud Run VPC egress to allow outbound internet access
# This allows Paddle API calls while keeping Cloud SQL traffic private

echo "🔧 Updating Cloud Run VPC egress configuration..."
echo ""

gcloud run services update backend \
  --region=us-central1 \
  --project=your-firebase-app \
  --vpc-egress=private-ranges-only

echo ""
echo "✅ Configuration updated!"
echo ""
echo "What changed:"
echo "- Traffic to Cloud SQL (private IP): Routes through VPC ✅"
echo "- Traffic to internet (Paddle API): Routes directly through Cloud Run's internet gateway ✅"
echo ""
echo "Next steps:"
echo "1. Try the 'Manage Subscription' button again"
echo "2. Run: ./apps/backend/scripts/check-portal-logs.sh"
echo "3. You should see: ✅ Portal session created"
