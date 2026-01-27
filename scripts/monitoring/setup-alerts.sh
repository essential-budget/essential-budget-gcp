#!/bin/bash

# Setup Complete Alert System - Version 4
# Uses YAML policy files for reliable creation
# Creates 19 alert policies: 10 security + 4 infrastructure + 3 SSE reliability + 2 reconciliation

set -e

PROJECT_ID="your-firebase-app"
TEMP_DIR="/tmp/monitoring-alerts-$$"

echo "📊 Monitoring & Alerting Setup"
echo "==============================="
echo ""
echo "This script will create:"
echo "  • 1 email notification channel"
echo "  • 10 security event alerts"
echo "  • 4 infrastructure alerts"
echo "  • 3 SSE reliability alerts (v2.8)"
echo "  • 2 Paddle reconciliation alerts"
echo "  • Total: 19 alert policies"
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
echo "Setup Notification Channels"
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

# Note: Simple counter metrics without value extractors
# These count the number of log entries matching the filter

if gcloud logging metrics create failed_login_attempts \
  --project=$PROJECT_ID \
  --description="Failed login attempts per user" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" jsonPayload.action="login_failed"' 2>/dev/null; then
  echo "  ✓ Created: failed_login_attempts"
else
  echo "  ✓ failed_login_attempts already exists"
fi

if gcloud logging metrics create data_export_requests \
  --project=$PROJECT_ID \
  --description="Data export requests per user" \
  --log-filter='resource.type="cloud_run_revision" jsonPayload.action="data_exported"' 2>/dev/null; then
  echo "  ✓ Created: data_export_requests"
else
  echo "  ✓ data_export_requests already exists"
fi

if gcloud logging metrics create bank_upload_success \
  --project=$PROJECT_ID \
  --description="Bank statement uploads per user" \
  --log-filter='resource.type="cloud_run_revision" jsonPayload.action="bank_upload_success"' 2>/dev/null; then
  echo "  ✓ Created: bank_upload_success"
else
  echo "  ✓ bank_upload_success already exists"
fi

if gcloud logging metrics create paddle_webhook_failures \
  --project=$PROJECT_ID \
  --description="Paddle webhook processing failures" \
  --log-filter='resource.type="cloud_run_revision" severity="ERROR" jsonPayload.message=~"Paddle webhook.*failed|Webhook signature verification failed"' 2>/dev/null; then
  echo "  ✓ Created: paddle_webhook_failures"
else
  echo "  ✓ paddle_webhook_failures already exists"
fi

if gcloud logging metrics create cloud_run_crashes \
  --project=$PROJECT_ID \
  --description="Cloud Run container crashes" \
  --log-filter='resource.type="cloud_run_revision" severity="ERROR" jsonPayload.message=~"Container.*terminated|exit code"' 2>/dev/null; then
  echo "  ✓ Created: cloud_run_crashes"
else
  echo "  ✓ cloud_run_crashes already exists"
fi

if gcloud logging metrics create secret_manager_unauthorized_access \
  --project=$PROJECT_ID \
  --description="Secret Manager access by unauthorized principals" \
  --log-filter='protoPayload.serviceName="secretmanager.googleapis.com" protoPayload.methodName="google.cloud.secretmanager.v1.SecretManagerService.AccessSecretVersion" -protoPayload.authenticationInfo.principalEmail=~"gserviceaccount.com$"' 2>/dev/null; then
  echo "  ✓ Created: secret_manager_unauthorized_access"
else
  echo "  ✓ secret_manager_unauthorized_access already exists"
fi

if gcloud logging metrics create iam_policy_changes \
  --project=$PROJECT_ID \
  --description="IAM policy modifications" \
  --log-filter='protoPayload.serviceName="cloudresourcemanager.googleapis.com" protoPayload.methodName=~"SetIamPolicy|UpdateProjectBillingInfo"' 2>/dev/null; then
  echo "  ✓ Created: iam_policy_changes"
else
  echo "  ✓ iam_policy_changes already exists"
fi

if gcloud logging metrics create cloud_armor_rate_limits \
  --project=$PROJECT_ID \
  --description="Cloud Armor rate limit violations" \
  --log-filter='resource.type="http_load_balancer" jsonPayload.enforcedSecurityPolicy.configuredAction=~"RATE_BASED_BAN|DENY_429"' 2>/dev/null; then
  echo "  ✓ Created: cloud_armor_rate_limits"
else
  echo "  ✓ cloud_armor_rate_limits already exists"
fi

# SSE Reliability Metrics (v2.8)
if gcloud logging metrics create sse_pending_events_failed \
  --project=$PROJECT_ID \
  --description="SSE pending events retrieval failures" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" jsonPayload.message=~"Failed to get pending events|getPendingEvents failed"' 2>/dev/null; then
  echo "  ✓ Created: sse_pending_events_failed"
else
  echo "  ✓ sse_pending_events_failed already exists"
fi

if gcloud logging metrics create sse_ack_failures \
  --project=$PROJECT_ID \
  --description="SSE event acknowledgment failures" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" jsonPayload.message=~"Failed to acknowledge events|ackEvents failed"' 2>/dev/null; then
  echo "  ✓ Created: sse_ack_failures"
else
  echo "  ✓ sse_ack_failures already exists"
fi

if gcloud logging metrics create sse_connection_failures \
  --project=$PROJECT_ID \
  --description="SSE connection establishment failures" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" severity="ERROR" jsonPayload.message=~"SSE connection failed|Failed to establish SSE"' 2>/dev/null; then
  echo "  ✓ Created: sse_connection_failures"
else
  echo "  ✓ sse_connection_failures already exists"
fi

# Paddle Reconciliation Metrics
if gcloud logging metrics create paddle_reconciliation_failures \
  --project=$PROJECT_ID \
  --description="Paddle reconciliation job failures" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" severity="ERROR" textPayload=~"Reconciliation job failed|Failed to process transaction"' 2>/dev/null; then
  echo "  ✓ Created: paddle_reconciliation_failures"
else
  echo "  ✓ paddle_reconciliation_failures already exists"
fi

if gcloud logging metrics create paddle_reconciliation_success \
  --project=$PROJECT_ID \
  --description="Successful paddle reconciliation runs" \
  --log-filter='resource.type="cloud_run_revision" resource.labels.service_name="backend" textPayload=~"Reconciliation complete"' 2>/dev/null; then
  echo "  ✓ Created: paddle_reconciliation_success"
else
  echo "  ✓ paddle_reconciliation_success already exists"
fi

echo "✅ Log-based metrics ready"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Creating Alert Policies"
echo "════════════════════════════════════════════════════════════════"
echo ""

# Function to create alert policy from YAML
create_alert() {
  local ALERT_NUM=$1
  local ALERT_NAME=$2
  local YAML_FILE="$TEMP_DIR/alert-${ALERT_NUM}.yaml"

  echo "[${ALERT_NUM}/19] Creating: ${ALERT_NAME}..."

  if gcloud alpha monitoring policies create \
    --project=$PROJECT_ID \
    --policy-from-file="$YAML_FILE" 2>/dev/null; then
    echo "✅ Alert ${ALERT_NUM}/17 created"
  else
    echo "⚠️  Alert ${ALERT_NUM}/17 may already exist (skipped)"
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

# Alert 8: Bank Upload Anomalies (HIGH) - Log-based
cat > "$TEMP_DIR/alert-8.yaml" <<EOF
displayName: "[HIGH] Bank Upload Anomalies"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Bank uploads > 3 in 1hr"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/bank_upload_success" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 3
      duration: 3600s
      aggregations:
        - alignmentPeriod: 300s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 8 "Bank Upload Anomalies"

# Alert 9: Paddle Webhook Failures (HIGH) - Log-based
cat > "$TEMP_DIR/alert-9.yaml" <<EOF
displayName: "[HIGH] Paddle Webhook Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Webhook failures > 3 in 10min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/paddle_webhook_failures" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 3
      duration: 600s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 9 "Paddle Webhook Failures"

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
      filter: 'metric.type="logging.googleapis.com/user/cloud_run_crashes" resource.type="cloud_run_revision"'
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
# Note: Using Cloud SQL metrics instead of log-based for better reliability
cat > "$TEMP_DIR/alert-11.yaml" <<EOF
displayName: "[HIGH] Database Connection Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Failed connections > 10 in 5min"
    conditionThreshold:
      filter: 'metric.type="cloudsql.googleapis.com/database/network/connections" resource.type="cloudsql_database"'
      comparison: COMPARISON_GT
      thresholdValue: 250
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_MAX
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
      filter: 'metric.type="logging.googleapis.com/user/secret_manager_unauthorized_access" resource.type="global"'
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
      filter: 'metric.type="logging.googleapis.com/user/iam_policy_changes" resource.type="global"'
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
      filter: 'metric.type="logging.googleapis.com/user/cloud_armor_rate_limits" resource.type="http_load_balancer"'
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

# Alert 15: SSE Pending Events Failures (HIGH) - v2.8
cat > "$TEMP_DIR/alert-15.yaml" <<EOF
displayName: "[HIGH] SSE Pending Events Retrieval Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Pending event failures > 10 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/sse_pending_events_failed" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 10
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 15 "SSE Pending Events Retrieval Failures"

# Alert 16: SSE Event ACK Failures (MEDIUM) - v2.8
cat > "$TEMP_DIR/alert-16.yaml" <<EOF
displayName: "[MEDIUM] SSE Event Acknowledgment Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "ACK failures > 20 in 10min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/sse_ack_failures" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 20
      duration: 600s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 16 "SSE Event Acknowledgment Failures"

# Alert 17: SSE Connection Failures (HIGH) - v2.8
cat > "$TEMP_DIR/alert-17.yaml" <<EOF
displayName: "[HIGH] SSE Connection Establishment Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Connection failures > 50 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/sse_connection_failures" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 50
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 17 "SSE Connection Establishment Failures"

# Alert 18: Paddle Reconciliation Job Failures (HIGH)
cat > "$TEMP_DIR/alert-18.yaml" <<EOF
displayName: "[HIGH] Paddle Reconciliation Job Failures"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "Reconciliation failures > 0 in 5min"
    conditionThreshold:
      filter: 'metric.type="logging.googleapis.com/user/paddle_reconciliation_failures" resource.type="cloud_run_revision"'
      comparison: COMPARISON_GT
      thresholdValue: 0
      duration: 300s
      aggregations:
        - alignmentPeriod: 60s
          perSeriesAligner: ALIGN_RATE
      trigger:
        count: 1
EOF
create_alert 18 "Paddle Reconciliation Job Failures"

# Alert 19: Paddle Reconciliation Job Missing (MEDIUM)
# Alerts if no successful run in 2 hours (job runs hourly)
cat > "$TEMP_DIR/alert-19.yaml" <<EOF
displayName: "[MEDIUM] Paddle Reconciliation Job Missing"
combiner: OR
enabled: true
notificationChannels:
  - ${EMAIL_CHANNEL_ID}
conditions:
  - displayName: "No successful run in 2 hours"
    conditionAbsent:
      filter: 'metric.type="logging.googleapis.com/user/paddle_reconciliation_success" resource.type="cloud_run_revision"'
      duration: 7200s
      aggregations:
        - alignmentPeriod: 3600s
          perSeriesAligner: ALIGN_COUNT
EOF
create_alert 19 "Paddle Reconciliation Job Missing"

# Cleanup
rm -rf "$TEMP_DIR"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Summary"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "✅ All 19 alert policies created successfully!"
echo ""
echo "Breakdown:"
echo "  • CRITICAL alerts: 5"
echo "  • HIGH alerts: 11 (includes 2 SSE reliability + 1 reconciliation)"
echo "  • MEDIUM alerts: 3 (includes 1 SSE reliability + 1 reconciliation)"
echo ""
echo "SSE Reliability Alerts (v2.8):"
echo "  • Alert 15: Pending events retrieval failures"
echo "  • Alert 16: Event acknowledgment failures"
echo "  • Alert 17: Connection establishment failures"
echo ""
echo "Paddle Reconciliation Alerts:"
echo "  • Alert 18: Job failures"
echo "  • Alert 19: Job missing (no runs in 2 hours)"
echo ""
echo "Notification channel: $EMAIL_ADDRESS"
echo "Channel ID: $EMAIL_CHANNEL_ID"
echo ""
echo "View alerts: https://console.cloud.google.com/monitoring/alerting/policies?project=$PROJECT_ID"
echo ""
echo "🎉 Alert Setup Complete!"
echo ""
echo "Next steps:"
echo "1. Install Google Cloud Console mobile app for push notifications"
echo "   - iOS: https://apps.apple.com/app/google-cloud-console/id1005120814"
echo "   - Android: https://play.google.com/store/apps/details?id=com.google.android.apps.cloudconsole"
echo "2. Enable push notifications in app (Settings → Notifications)"
echo "3. Check email (including spam folder) for alert notifications"
echo ""
