#!/bin/bash
# Check backend logs for portal requests
# Usage: ./scripts/check-portal-logs.sh

echo "🔍 Checking recent portal requests..."
echo ""

# Get logs from the last 5 minutes
gcloud run logs read backend \
  --limit 200 \
  --format="table(timestamp,textPayload)" \
  --region=us-central1 \
  --project=your-firebase-app \
  | grep -E "PORTAL REQUEST|Portal|portal|customerId|subscriptionId"

echo ""
echo "📊 Summary:"
echo "- Look for: ====== PORTAL REQUEST RECEIVED ======"
echo "- Check for: ✅ Found PostgreSQL user"
echo "- Check for: Subscription data: { customerId, subscriptionId }"
echo "- Check for: ❌ No subscription or customerId found"
echo "- Check for: ✅ Portal session created"
echo ""
echo "If you don't see any logs, the request might not be reaching the backend."
echo "Check CORS, authentication, or network issues."
