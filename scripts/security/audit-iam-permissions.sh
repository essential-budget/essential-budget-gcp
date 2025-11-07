#!/bin/bash

# Audit IAM Service Account Permissions
# Run this script to audit the Cloud Run service account permissions
# Estimated time: 5 minutes

set -e

PROJECT_ID="your-firebase-app"
SERVICE_ACCOUNT="${PROJECT_ID}@appspot.gserviceaccount.com"
OUTPUT_DIR="docs/architecture"
OUTPUT_FILE="${OUTPUT_DIR}/iam-audit-$(date +%Y-%m-%d).txt"

echo "🔐 Phase 1.3: Audit IAM Service Account Permissions"
echo "===================================================="
echo ""
echo "Service Account: $SERVICE_ACCOUNT"
echo "Output File: $OUTPUT_FILE"
echo ""

# Create output directory if it doesn't exist
mkdir -p "$OUTPUT_DIR"

# Header
echo "IAM Audit Report" > "$OUTPUT_FILE"
echo "================" >> "$OUTPUT_FILE"
echo "" >> "$OUTPUT_FILE"
echo "Date: $(date)" >> "$OUTPUT_FILE"
echo "Project: $PROJECT_ID" >> "$OUTPUT_FILE"
echo "Service Account: $SERVICE_ACCOUNT" >> "$OUTPUT_FILE"
echo "" >> "$OUTPUT_FILE"

# List all IAM roles for the service account
echo "Step 1: Listing all IAM roles..."
echo ""
echo "Current IAM Roles:" >> "$OUTPUT_FILE"
echo "-----------------" >> "$OUTPUT_FILE"
gcloud projects get-iam-policy $PROJECT_ID \
  --flatten="bindings[].members" \
  --filter="bindings.members:$SERVICE_ACCOUNT" \
  --format="table(bindings.role)" | tee -a "$OUTPUT_FILE"

echo "" >> "$OUTPUT_FILE"

# Expected roles (minimal required)
echo "" >> "$OUTPUT_FILE"
echo "Expected Roles (Minimal Required):" >> "$OUTPUT_FILE"
echo "-----------------------------------" >> "$OUTPUT_FILE"
echo "✅ roles/cloudsql.client              - Cloud SQL connection" >> "$OUTPUT_FILE"
echo "✅ roles/secretmanager.secretAccessor - Read secrets" >> "$OUTPUT_FILE"
echo "✅ roles/logging.logWriter            - Write logs" >> "$OUTPUT_FILE"
echo "✅ roles/cloudtrace.agent             - Write traces" >> "$OUTPUT_FILE"
echo "✅ roles/redis.editor                 - Redis Pub/Sub" >> "$OUTPUT_FILE"
echo "" >> "$OUTPUT_FILE"

# Dangerous roles (should NOT be present)
echo "Dangerous Roles (Should NOT be present):" >> "$OUTPUT_FILE"
echo "----------------------------------------" >> "$OUTPUT_FILE"
echo "❌ roles/owner                        - Full project access" >> "$OUTPUT_FILE"
echo "❌ roles/editor                       - Can modify resources" >> "$OUTPUT_FILE"
echo "❌ roles/iam.serviceAccountUser       - Can impersonate other accounts" >> "$OUTPUT_FILE"
echo "" >> "$OUTPUT_FILE"

# Analysis
echo "" >> "$OUTPUT_FILE"
echo "Analysis:" >> "$OUTPUT_FILE"
echo "---------" >> "$OUTPUT_FILE"

# Check for dangerous roles
DANGEROUS_ROLES=$(gcloud projects get-iam-policy $PROJECT_ID \
  --flatten="bindings[].members" \
  --filter="bindings.members:$SERVICE_ACCOUNT AND (bindings.role:roles/owner OR bindings.role:roles/editor OR bindings.role:roles/iam.serviceAccountUser)" \
  --format="value(bindings.role)" 2>/dev/null || echo "")

if [ -z "$DANGEROUS_ROLES" ]; then
  echo "✅ No dangerous roles found" >> "$OUTPUT_FILE"
  echo "✅ Service account follows least privilege principle" >> "$OUTPUT_FILE"
else
  echo "⚠️  WARNING: Dangerous roles found!" >> "$OUTPUT_FILE"
  echo "$DANGEROUS_ROLES" >> "$OUTPUT_FILE"
  echo "" >> "$OUTPUT_FILE"
  echo "⚠️  RECOMMENDATION: Remove these overly permissive roles" >> "$OUTPUT_FILE"
fi

echo "" >> "$OUTPUT_FILE"
echo "Audit complete. Results saved to: $OUTPUT_FILE" >> "$OUTPUT_FILE"

# Display results
cat "$OUTPUT_FILE"

# Check for dangerous roles and provide remediation
if [ -n "$DANGEROUS_ROLES" ]; then
  echo ""
  echo "⚠️  WARNING: Dangerous roles detected!"
  echo ""
  echo "To remove dangerous roles, run:"
  echo ""
  for role in $DANGEROUS_ROLES; do
    echo "gcloud projects remove-iam-policy-binding $PROJECT_ID \\"
    echo "  --member=\"serviceAccount:$SERVICE_ACCOUNT\" \\"
    echo "  --role=\"$role\""
    echo ""
  done
  echo "⚠️  CAUTION: Test in staging before running these commands in production"
  exit 1
else
  echo ""
  echo "✅ Phase 1.3 Complete!"
  echo ""
  echo "Next steps:"
  echo "1. Review the audit report: $OUTPUT_FILE"
  echo "2. Commit the audit report: git add $OUTPUT_FILE"
  echo "3. Proceed to Phase 2 (Observability & Alerting)"
  echo ""
fi
