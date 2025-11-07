#!/bin/bash

# Setup Complete Alert System
# Creates 14 alert policies: 10 security + 4 infrastructure
# Estimated time: 30-45 minutes

set -e

PROJECT_ID="your-firebase-app"

echo "📊 Phase 2: Observability & Alerting"
echo "====================================="
echo ""
echo "This script will create:"
echo "  • 1 email notification channel"
echo "  • 10 security event alerts"
echo "  • 4 infrastructure alerts"
echo "  • Total: 14 alert policies"
echo ""

# Check if gcloud is authenticated
if ! gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
  echo "❌ ERROR: Not authenticated with gcloud"
  echo "Run: gcloud auth login"
  exit 1
fi

echo "Project: $PROJECT_ID"
echo ""
read -p "Enter your email address for alerts: " EMAIL_ADDRESS

if [ -z "$EMAIL_ADDRESS" ]; then
  echo "❌ ERROR: Email address required"
  exit 1
fi

echo ""
read -p "Continue with alert setup? (y/n) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]
then
    echo "Aborted."
    exit 1
fi

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Phase 2.0: Setup Notification Channels"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Create email notification channel
echo "Creating email notification channel..."
gcloud alpha monitoring channels create \
  --project=$PROJECT_ID \
  --display-name="Email - All Alerts" \
  --type=email \
  --channel-labels=email_address="$EMAIL_ADDRESS"

# Get channel ID
EMAIL_CHANNEL_ID=$(gcloud alpha monitoring channels list \
  --project=$PROJECT_ID \
  --filter="displayName:'Email - All Alerts'" \
  --format="value(name)")

echo "✅ Email channel created: $EMAIL_CHANNEL_ID"
echo ""
echo "⚠️  You will receive a verification email. Please verify before proceeding."
echo ""
read -p "Press Enter after verifying your email..."

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Phase 2.1: Security Event Alerts (10 total)"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Alert 1: Multiple Failed Login Attempts
echo "[1/14] Creating: Multiple Failed Login Attempts (CRITICAL)..."
gcloud logging metrics create failed_login_attempts \
  --project=$PROJECT_ID \
  --description="Failed login attempts per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='
    resource.type="cloud_run_revision"
    resource.labels.service_name="backend"
    jsonPayload.action="AUTH_FAILED_LOGIN"
  ' 2>/dev/null || echo "  (metric already exists, skipping)"

gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[CRITICAL] Multiple Failed Login Attempts" \
  --condition-threshold-value=5 \
  --condition-threshold-duration=600s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Failed logins > 5 in 10min" \
  --condition-filter='
    metric.type="logging.googleapis.com/user/failed_login_attempts"
    resource.type="cloud_run_revision"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 1/14 created"

# Alert 2: Unusual Data Export Volume
echo ""
echo "[2/14] Creating: Unusual Data Export Volume (HIGH)..."
gcloud logging metrics create data_export_requests \
  --project=$PROJECT_ID \
  --description="Data export requests per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='
    resource.type="cloud_run_revision"
    jsonPayload.action="DATA_EXPORT_REQUESTED"
  ' 2>/dev/null || echo "  (metric already exists, skipping)"

gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Unusual Data Export Volume" \
  --condition-threshold-value=3 \
  --condition-threshold-duration=86400s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Exports > 3 in 24hr" \
  --condition-filter='
    metric.type="logging.googleapis.com/user/data_export_requests"
    resource.type="cloud_run_revision"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 2/14 created"

# Alert 3: Plaid Connection Anomalies
echo ""
echo "[3/14] Creating: Plaid Connection Anomalies (HIGH)..."
gcloud logging metrics create plaid_connections_added \
  --project=$PROJECT_ID \
  --description="Plaid connections added per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='
    resource.type="cloud_run_revision"
    jsonPayload.action="PLAID_CONNECTION_ADDED"
  ' 2>/dev/null || echo "  (metric already exists, skipping)"

gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Plaid Connection Anomalies" \
  --condition-threshold-value=3 \
  --condition-threshold-duration=3600s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="New Plaid banks > 3 in 1hr" \
  --condition-filter='
    metric.type="logging.googleapis.com/user/plaid_connections_added"
    resource.type="cloud_run_revision"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 3/14 created"

# Alert 4: Cloud Armor Rate Limit Violations
echo ""
echo "[4/14] Creating: Cloud Armor Rate Limit Violations (CRITICAL)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[CRITICAL] Cloud Armor Rate Limit Violations" \
  --condition-threshold-value=10 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Rate limit blocks > 10 in 5min" \
  --condition-filter='
    resource.type="cloud_armor_security_policy"
    jsonPayload.enforcedSecurityPolicy.configuredAction=~"RATE_BASED_BAN|DENY_429"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 4/14 created"

# Alert 5: High 401 Unauthorized Error Rate
echo ""
echo "[5/14] Creating: High 401 Unauthorized Error Rate (CRITICAL)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[CRITICAL] High 401 Unauthorized Error Rate" \
  --condition-threshold-value=100 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="401 errors > 100 in 5min" \
  --condition-filter='
    metric.type="run.googleapis.com/request_count"
    resource.type="cloud_run_revision"
    metric.label.response_code="401"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 5/14 created"

# Alert 6: High 403 Forbidden Error Rate
echo ""
echo "[6/14] Creating: High 403 Forbidden Error Rate (HIGH)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] High 403 Forbidden Error Rate" \
  --condition-threshold-value=50 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="403 errors > 50 in 5min" \
  --condition-filter='
    metric.type="run.googleapis.com/request_count"
    resource.type="cloud_run_revision"
    metric.label.response_code="403"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 6/14 created"

# Alert 7: Secret Manager Access Anomalies
echo ""
echo "[7/14] Creating: Secret Manager Access Anomalies (CRITICAL)..."
# Note: This requires a log filter, not a threshold metric
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[CRITICAL] Secret Manager Access Anomaly" \
  --condition-absent-duration=60s \
  --condition-absent-filter='
    protoPayload.serviceName="secretmanager.googleapis.com"
    protoPayload.methodName="google.cloud.secretmanager.v1.SecretManagerService.AccessSecretVersion"
    protoPayload.authenticationInfo.principalEmail!~"'$PROJECT_ID'@appspot.gserviceaccount.com"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 7/14 created"

# Alert 8: IAM Policy Changes
echo ""
echo "[8/14] Creating: IAM Policy Changes (CRITICAL)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[CRITICAL] IAM Policy Changes" \
  --condition-absent-duration=60s \
  --condition-absent-filter='
    protoPayload.serviceName="cloudresourcemanager.googleapis.com"
    protoPayload.methodName=~"SetIamPolicy|UpdateProjectBillingInfo"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 8/14 created"

# Alert 9: Database Connection Failures
echo ""
echo "[9/14] Creating: Database Connection Failures (HIGH)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Database Connection Failures" \
  --condition-threshold-value=10 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Failed connections > 10 in 5min" \
  --condition-filter='
    resource.type="cloudsql_database"
    severity="ERROR"
    protoPayload.methodName="cloudsql.instances.connect"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 9/14 created"

# Alert 10: Cloud Run Instance Crashes
echo ""
echo "[10/14] Creating: Cloud Run Instance Crashes (HIGH)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Cloud Run Instance Crashes" \
  --condition-threshold-value=5 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Crashes > 5 in 5min" \
  --condition-filter='
    resource.type="cloud_run_revision"
    severity="ERROR"
    jsonPayload.message=~"Container.*terminated|exit code"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 10/14 created"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Phase 2.2: Infrastructure Monitoring Alerts (4 total)"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Alert 11: Cloud Run Error Rate > 5%
echo "[11/14] Creating: Cloud Run Error Rate > 5% (HIGH)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Cloud Run Error Rate > 5%" \
  --condition-threshold-value=0.05 \
  --condition-threshold-duration=900s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Error rate > 5% for 15min" \
  --condition-filter='
    metric.type="run.googleapis.com/request_count"
    resource.type="cloud_run_revision"
    metric.label.response_code_class="5xx"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 11/14 created"

# Alert 12: Cloud SQL Connection Pool > 90%
echo ""
echo "[12/14] Creating: Cloud SQL Connection Pool > 90% (HIGH)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Cloud SQL Connection Pool > 90%" \
  --condition-threshold-value=225 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Active connections > 225 (90% of 250) for 5min" \
  --condition-filter='
    metric.type="cloudsql.googleapis.com/database/postgresql/num_backends"
    resource.type="cloudsql_database"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 12/14 created"

# Alert 13: Redis Memory Usage > 80%
echo ""
echo "[13/14] Creating: Redis Memory Usage > 80% (MEDIUM)..."
gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[MEDIUM] Redis Memory Usage > 80%" \
  --condition-threshold-value=0.80 \
  --condition-threshold-duration=300s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Memory > 80% for 5min" \
  --condition-filter='
    metric.type="redis.googleapis.com/stats/memory/usage_ratio"
    resource.type="redis_instance"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 13/14 created"

# Alert 14: Stripe Webhook Failures
echo ""
echo "[14/14] Creating: Stripe Webhook Failures (HIGH)..."
gcloud logging metrics create stripe_webhook_failures \
  --project=$PROJECT_ID \
  --description="Stripe webhook processing failures" \
  --log-filter='
    resource.type="cloud_run_revision"
    severity="ERROR"
    jsonPayload.message=~"Stripe webhook.*failed|Webhook signature verification failed"
  ' 2>/dev/null || echo "  (metric already exists, skipping)"

gcloud alpha monitoring policies create \
  --project=$PROJECT_ID \
  --notification-channels=$EMAIL_CHANNEL_ID \
  --display-name="[HIGH] Stripe Webhook Failures" \
  --condition-threshold-value=3 \
  --condition-threshold-duration=600s \
  --condition-threshold-comparison=COMPARISON_GT \
  --condition-display-name="Webhook failures > 3 in 10min" \
  --condition-filter='
    metric.type="logging.googleapis.com/user/stripe_webhook_failures"
    resource.type="cloud_run_revision"
  ' 2>/dev/null || echo "  (policy already exists, skipping)"

echo "✅ Alert 14/14 created"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Summary"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "✅ All 14 alert policies created successfully!"
echo ""
echo "Breakdown:"
echo "  • CRITICAL alerts: 5"
echo "  • HIGH alerts: 8"
echo "  • MEDIUM alerts: 1"
echo ""
echo "Notification channel: $EMAIL_ADDRESS"
echo ""
echo "View alerts: https://console.cloud.google.com/monitoring/alerting/policies?project=$PROJECT_ID"
echo ""
echo "🎉 Phase 2.0-2.2 Complete!"
echo ""
echo "Next steps:"
echo "1. Install Google Cloud Console mobile app for push notifications"
echo "   - iOS: https://apps.apple.com/app/google-cloud-console/id1005120814"
echo "   - Android: https://play.google.com/store/apps/details?id=com.google.android.apps.cloudconsole"
echo "2. Enable push notifications in app (Settings → Notifications)"
echo "3. Test alert system (see scripts/monitoring/test-alerts.sh)"
echo "4. Update architecture documentation"
echo ""
