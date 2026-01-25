#!/bin/bash
# Check backend logs for webhook events
# Usage: ./scripts/check-webhook-logs.sh [email]

EMAIL="${1:-}"

echo "🔍 Checking recent webhook events..."
echo ""

if [ -n "$EMAIL" ]; then
  echo "Filtering for email: $EMAIL"
  echo ""
fi

# Get logs from the last 30 minutes
gcloud run logs read backend \
  --limit 500 \
  --format="table(timestamp,textPayload)" \
  --region=us-central1 \
  --project=your-firebase-app \
  | grep -E "PADDLE WEBHOOK|transaction.completed|subscription.created|adjustment.created|adjustment.updated|customerId|firebase_uid|Found user in PostgreSQL" \
  | if [ -n "$EMAIL" ]; then grep -i "$EMAIL"; else cat; fi

echo ""
echo "📊 What to look for:"
echo "- ====== PADDLE WEBHOOK RECEIVED ======"
echo "- 💰 Transaction completed: { customerId: 'ctm_...' }"
echo "- 📋 Subscription created: { subscriptionId: 'sub_...' }"
echo "- ✅ Created/updated subscription for user"
echo ""
echo "If you don't see webhook logs, check:"
echo "1. Paddle Dashboard → Developer Tools → Notifications → Event Logs"
echo "2. Verify webhook URL is: https://api.eb.app/api/subscription/webhook"
echo "3. Check webhook secret is correct in Secret Manager"
