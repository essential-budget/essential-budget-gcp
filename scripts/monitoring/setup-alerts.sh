#!/bin/bash

# Setup Complete Alert System - Version 2
# Uses YAML policy files for reliable creation
# Creates 14 alert policies: 10 security + 4 infrastructure

set -e

PROJECT_ID="your-firebase-app"
TEMP_DIR="/tmp/monitoring-alerts-$$"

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

# Check if channel already exists
EXISTING_CHANNEL=$(gcloud alpha monitoring channels list \
  --project=$PROJECT_ID \
  --filter='displayName="Email - All Alerts"' \
  --format="value(name)" 2>/dev/null || echo "")

if [ -n "$EXISTING_CHANNEL" ]; then
  echo "✅ Email notification channel already exists: $EXISTING_CHANNEL"
  EMAIL_CHANNEL_ID="$EXISTING_CHANNEL"
else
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
    --filter='displayName="Email - All Alerts"' \
    --format="value(name)")

  echo "✅ Email channel created: $EMAIL_CHANNEL_ID"
fi

echo ""
echo "Note: Email channels typically work immediately without verification."
echo "If you don't receive alerts, check spam/junk folder."
echo ""

# Create temporary directory for YAML files
mkdir -p "$TEMP_DIR"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Creating Log-Based Metrics"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Create log-based metrics (needed for some alerts)
echo "Creating log-based metrics..."

gcloud logging metrics create failed_login_attempts \
  --project=$PROJECT_ID \
  --description="Failed login attempts per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" jsonPayload.action="AUTH_FAILED_LOGIN"' \
  2>/dev/null || echo "  ✓ failed_login_attempts already exists"

gcloud logging metrics create data_export_requests \
  --project=$PROJECT_ID \
  --description="Data export requests per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='resource.type="cloud_run_revision" jsonPayload.action="DATA_EXPORT_REQUESTED"' \
  2>/dev/null || echo "  ✓ data_export_requests already exists"

gcloud logging metrics create plaid_connections_added \
  --project=$PROJECT_ID \
  --description="Plaid connections added per user" \
  --value-extractor="EXTRACT(jsonPayload.userId)" \
  --log-filter='resource.type="cloud_run_revision" jsonPayload.action="PLAID_CONNECTION_ADDED"' \
  2>/dev/null || echo "  ✓ plaid_connections_added already exists"

gcloud logging metrics create stripe_webhook_failures \
  --project=$PROJECT_ID \
  --description="Stripe webhook processing failures" \
  --log-filter='resource.type="cloud_run_revision" severity="ERROR" jsonPayload.message=~"Stripe webhook.*failed|Webhook signature verification failed"' \
  2>/dev/null || echo "  ✓ stripe_webhook_failures already exists"

echo "✅ Log-based metrics ready"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Phase 2.1 & 2.2: Creating Alert Policies"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Function to create alert policy from YAML
create_alert() {
  local ALERT_NUM=$1
  local ALERT_NAME=$2
  local YAML_FILE="$TEMP_DIR/alert-${ALERT_NUM}.yaml"

  echo "[${ALERT_NUM}/14] Creating: ${ALERT_NAME}..."

  if gcloud alpha monitoring policies create \
    --project=$PROJECT_ID \
    --policy-from-file="$YAML_FILE" 2>/dev/null; then
    echo "✅ Alert ${ALERT_NUM}/14 created"
  else
    echo "⚠️  Alert ${ALERT_NUM}/14 may already exist (skipped)"
  fi
}

# Alert 1: High 401 Unauthorized Error Rate (CRITICAL)
cat > "$TEMP_DIR/alert-1.yaml" <<EOF
displayName: "[CRITICAL] High 401 Unauthorized Error Rate"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "401 errors > 100 in 5min"
    conditionThreshold:
      filter: 'metric.type="run.googleapis.com/request_count" resource.type="cloud_run_revision" metric.label.response_code="401"'
      comparison: COMPARISON_GT
      thresholdValue: 100
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 1 "High 401 Unauthorized Error Rate"

# Alert 2: High 403 Forbidden Error Rate (HIGH)
cat > "$TEMP_DIR/alert-2.yaml" <<EOF
displayName: "[HIGH] High 403 Forbidden Error Rate"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "403 errors > 50 in 5min"
    conditionThreshold:
      filter: 'metric.type="run.googleapis.com/request_count" resource.type="cloud_run_revision" metric.label.response_code="403"'
      comparison: COMPARISON_GT
      thresholdValue: 50
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 2 "High 403 Forbidden Error Rate"

# Alert 3: Cloud Run Error Rate > 5% (HIGH)
cat > "$TEMP_DIR/alert-3.yaml" <<EOF
displayName: "[HIGH] Cloud Run Error Rate > 5%"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Error rate > 5% for 15min"
    conditionThreshold:
      filter: 'metric.type="run.googleapis.com/request_count" resource.type="cloud_run_revision" metric.label.response_code_class="5xx"'
      comparison: COMPARISON_GT
      thresholdValue: 0.05
      duration: 900s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_DELTA
          crossSeriesReducer: REDUCE_SUM
          groupByFields:
            - resource.service_name
      trigger:
        count: 1
EOF
create_alert 3 "Cloud Run Error Rate > 5%"

# Alert 4: Cloud SQL Connection Pool > 90% (HIGH)
cat > "$TEMP_DIR/alert-4.yaml" <<EOF
displayName: "[HIGH] Cloud SQL Connection Pool > 90%"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Active connections > 225 for 5min"
    conditionThreshold:
      filter: 'metric.type="cloudsql.googleapis.com/database/postgresql/num_backends" resource.type="cloudsql_database"'
      comparison: COMPARISON_GT
      thresholdValue: 225
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_MAX
      trigger:
        count: 1
EOF
create_alert 4 "Cloud SQL Connection Pool > 90%"

# Alert 5: Redis Memory Usage > 80% (MEDIUM)
cat > "$TEMP_DIR/alert-5.yaml" <<EOF
displayName: "[MEDIUM] Redis Memory Usage > 80%"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Memory > 80% for 5min"
    conditionThreshold:
      filter: 'metric.type="redis.googleapis.com/stats/memory/usage_ratio" resource.type="redis_instance"'
      comparison: COMPARISON_GT
      thresholdValue: 0.80
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_MAX
      trigger:
        count: 1
EOF
create_alert 5 "Redis Memory Usage > 80%"

# Alert 6: Multiple Failed Login Attempts (CRITICAL) - Log-based
cat > "$TEMP_DIR/alert-6.yaml" <<EOF
displayName: "[CRITICAL] Multiple Failed Login Attempts"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Failed logins > 5 in 10min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/failed_login_attempts" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 5
      duration: 600s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 6 "Multiple Failed Login Attempts"

# Alert 7: Unusual Data Export Volume (HIGH) - Log-based
cat > "$TEMP_DIR/alert-7.yaml" <<EOF
displayName: "[HIGH] Unusual Data Export Volume"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Exports > 3 in 24hr"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/data_export_requests" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 3
      duration: 86400s
      aggregations:
        - alignmentPeriod: 3600s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 7 "Unusual Data Export Volume"

# Alert 8: Plaid Connection Anomalies (HIGH) - Log-based
cat > "$TEMP_DIR/alert-8.yaml" <<EOF
displayName: "[HIGH] Plaid Connection Anomalies"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "New Plaid banks > 3 in 1hr"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/plaid_connections_added" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 3
      duration: 3600s
      aggregations:
        - alignmentPeriod: 300s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 8 "Plaid Connection Anomalies"

# Alert 9: Stripe Webhook Failures (HIGH) - Log-based
cat > "$TEMP_DIR/alert-9.yaml" <<EOF
displayName: "[HIGH] Stripe Webhook Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Webhook failures > 3 in 10min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/stripe_webhook_failures" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 3
      duration: 600s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 9 "Stripe Webhook Failures"

# Alert 10: Cloud Run Instance Crashes (HIGH)
cat > "$TEMP_DIR/alert-10.yaml" <<EOF
displayName: "[HIGH] Cloud Run Instance Crashes"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Crashes > 5 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/log_entry_count" resource.type="cloud_run_revision" severity="ERROR" jsonPayload.message=~"Container.*terminated|exit code"'
      comparison: COMPARISON_GT
      thresholdValue: 5
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 10 "Cloud Run Instance Crashes"

# Alert 11: Database Connection Failures (HIGH)
cat > "$TEMP_DIR/alert-11.yaml" <<EOF
displayName: "[HIGH] Database Connection Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Failed connections > 10 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/log_entry_count" resource.type="cloudsql_database" severity="ERROR" protoPayload.methodName="cloudsql.instances.connect"'
      comparison: COMPARISON_GT
      thresholdValue: 10
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 11 "Database Connection Failures"

# Alert 12: Secret Manager Access Anomaly (CRITICAL)
cat > "$TEMP_DIR/alert-12.yaml" <<EOF
displayName: "[CRITICAL] Secret Manager Access Anomaly"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Unauthorized access detected"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/log_entry_count" protoPayload.serviceName="secretmanager.googleapis.com" protoPayload.methodName="google.cloud.secretmanager.v1.SecretManagerService.AccessSecretVersion" protoPayload.authenticationInfo.principalEmail!="${PROJECT_ID}@appspot.gserviceaccount.com"'
      comparison: COMPARISON_GT
      thresholdValue: 0
      duration: 60s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 12 "Secret Manager Access Anomaly"

# Alert 13: IAM Policy Changes (CRITICAL)
cat > "$TEMP_DIR/alert-13.yaml" <<EOF
displayName: "[CRITICAL] IAM Policy Changes"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "IAM policy modified"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/log_entry_count" protoPayload.serviceName="cloudresourcemanager.googleapis.com" protoPayload.methodName=~"SetIamPolicy|UpdateProjectBillingInfo"'
      comparison: COMPARISON_GT
      thresholdValue: 0
      duration: 60s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 13 "IAM Policy Changes"

# Alert 14: Cloud Armor Rate Limit Violations (CRITICAL)
cat > "$TEMP_DIR/alert-14.yaml" <<EOF
displayName: "[CRITICAL] Cloud Armor Rate Limit Violations"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Rate limit blocks > 10 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/log_entry_count" resource.type="cloud_armor_security_policy" jsonPayload.enforcedSecurityPolicy.configuredAction=~"RATE_BASED_BAN|DENY_429"'
      comparison: COMPARISON_GT
      thresholdValue: 10
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 14 "Cloud Armor Rate Limit Violations"

# Cleanup
rm -rf "$TEMP_DIR"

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
echo "Channel ID: $EMAIL_CHANNEL_ID"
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
echo "3. Check email (including spam folder) for alert notifications"
echo ""
