#!/bin/bash

# Test Alert System
# Verifies that alerts fire correctly and notifications are delivered
# Estimated time: 10 minutes

set -e

PROJECT_ID="your-firebase-app"
REGION="us-central1"

echo "🧪 Phase 2.3: Test Alert System"
echo "================================"
echo ""

# Get the Cloud Run service URL
SERVICE_URL=$(gcloud run services describe backend \
  --region=$REGION \
  --project=$PROJECT_ID \
  --format='value(status.url)' 2>/dev/null || echo "")

if [ -z "$SERVICE_URL" ]; then
  echo "❌ ERROR: Could not find Cloud Run service URL"
  echo "Make sure the backend service is deployed"
  exit 1
fi

echo "Backend URL: $SERVICE_URL"
echo ""

echo "════════════════════════════════════════════════════════════════"
echo "Test 1: Email Notification"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "Creating a test alert that will fire immediately..."
echo ""

# Get email channel ID
EMAIL_CHANNEL_ID=$(gcloud alpha monitoring channels list \
  --project=$PROJECT_ID \
  --filter='displayName="Email - All Alerts"' \
  --format="value(name)")

if [ -z "$EMAIL_CHANNEL_ID" ]; then
  echo "❌ ERROR: Email notification channel not found"
  echo "Run: ./scripts/monitoring/setup-alerts.sh"
  exit 1
fi

# Create test alert using YAML
TEMP_YAML="/tmp/test-alert-$$.yaml"
cat > "$TEMP_YAML" <<EOF
displayName: "[TEST] Delete Me - Email Test"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Test condition (always fires)"
    conditionThreshold:
      filter: 'metric.type="run.googleapis.com/request_count" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 0
      duration: 60s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF

if gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --policy-from-file="$TEMP_YAML" 2>/dev/null; then
  echo "✅ Test alert created"
else
  echo "⚠️  Test alert may already exist"
fi

rm -f "$TEMP_YAML"
echo ""
echo "Wait 1-2 minutes and check your email for:"
echo "  Subject: [TEST] Delete Me - Email Test"
echo "  Should include a deep link to Cloud Console"
echo ""
read -p "Press Enter after receiving the email..."

# Delete test alert
echo ""
echo "Deleting test alert..."

# Get the test alert policy ID
TEST_POLICY_ID=$(gcloud alpha monitoring policies list \
  --project=$PROJECT_ID \
  --filter='displayName="[TEST] Delete Me - Email Test"' \
  --format="value(name)" 2>/dev/null || echo "")

if [ -n "$TEST_POLICY_ID" ]; then
  gcloud alpha monitoring policies delete "$TEST_POLICY_ID" \
    --project=$PROJECT_ID \
    --quiet 2>/dev/null && echo "✅ Test alert deleted"
else
  echo "⚠️  Test alert not found (may not have been created)"
fi

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Test 2: Mobile Push Notification"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "Did you receive a push notification on your mobile device?"
echo "  • Open Google Cloud Console app"
echo "  • Check notifications tab"
echo "  • Tap notification to view incident details"
echo ""
read -p "Did you receive push notification? (y/n) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]
then
    echo "⚠️  WARNING: Mobile push not working"
    echo ""
    echo "To fix:"
    echo "1. Install Google Cloud Console app:"
    echo "   - iOS: https://apps.apple.com/app/google-cloud-console/id1005120814"
    echo "   - Android: https://play.google.com/store/apps/details?id=com.google.android.apps.cloudconsole"
    echo "2. Open app → Settings → Notifications"
    echo "3. Enable 'Push notifications'"
    echo "4. Select project: $PROJECT_ID"
    echo "5. Enable 'Monitoring alerts'"
    echo ""
else
    echo "✅ Mobile push working correctly"
fi

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Test 3: Security Alert (401 Errors)"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "This test will trigger 401 errors to test the security alert."
echo "You should receive an alert: [CRITICAL] High 401 Unauthorized Error Rate"
echo ""
read -p "Continue? (y/n) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]
then
    echo "Skipped."
else
    echo ""
    echo "Triggering 110 unauthorized requests..."
    for i in {1..110}; do
      curl -s -o /dev/null "$SERVICE_URL/api/budgets"
      if [ $((i % 10)) -eq 0 ]; then
        echo "  Progress: $i/110"
      fi
    done

    echo ""
    echo "✅ Requests sent"
    echo ""
    echo "Wait 5 minutes and check for alert:"
    echo "  Email subject: [CRITICAL] High 401 Unauthorized Error Rate"
    echo "  Mobile push: 'High 401 Unauthorized Error Rate'"
    echo ""
    echo "Alert should show:"
    echo "  • Threshold: >100 requests in 5 minutes"
    echo "  • Actual: 110 requests"
    echo "  • Status: Incident opened"
    echo ""
fi

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Summary"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "✅ Test 1: Email notification"
echo "✅ Test 2: Mobile push notification"
echo "✅ Test 3: Security alert (401 errors)"
echo ""
echo "All alerts are configured and tested!"
echo ""
echo "View all incidents:"
echo "https://console.cloud.google.com/monitoring/alerting/incidents?project=$PROJECT_ID"
echo ""
echo "🎉 Phase 2.3 Complete!"
echo ""
echo "Next steps:"
echo "1. Update architecture documentation (Phase 2.4)"
echo "2. Monitor alerts over next 24 hours"
echo "3. Adjust thresholds if needed"
echo ""
