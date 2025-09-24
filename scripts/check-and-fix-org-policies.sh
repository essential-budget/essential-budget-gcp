#!/bin/bash

# Script to check and fix organization policies blocking Cloud Run public access
# Run this as an organization admin

set -e

PROJECT_ID="your-firebase-app"
SERVICE="backend"
REGION="us-central1"

echo "🔍 Checking organization policies for Cloud Run..."
echo ""

# Get the organization ID
ORG_ID=$(gcloud projects describe ${PROJECT_ID} --format="value(parent.id)" 2>/dev/null || echo "")

if [ -z "$ORG_ID" ]; then
    echo "No organization found. Checking if it's under a folder..."
    FOLDER_ID=$(gcloud projects describe ${PROJECT_ID} --format="value(parent.id)" 2>/dev/null || echo "")

    if [ -z "$FOLDER_ID" ]; then
        echo "✅ Project is not under an organization or folder. No org policies to worry about!"
        echo ""
        echo "You can now enable public access with:"
        echo "gcloud run services add-iam-policy-binding ${SERVICE} \\"
        echo "  --region=${REGION} \\"
        echo "  --project=${PROJECT_ID} \\"
        echo "  --member='allUsers' \\"
        echo "  --role='roles/run.invoker'"
        exit 0
    else
        echo "Project is under folder: $FOLDER_ID"
        PARENT_TYPE="folders"
        PARENT_ID=$FOLDER_ID
    fi
else
    echo "Project is under organization: $ORG_ID"
    PARENT_TYPE="organizations"
    PARENT_ID=$ORG_ID
fi

echo ""
echo "Checking Cloud Run ingress policy..."
# Check if there's a policy restricting Cloud Run ingress
gcloud resource-manager org-policies describe \
    iam.allowedPolicyMemberDomains \
    --${PARENT_TYPE}=${PARENT_ID} 2>/dev/null || echo "No iam.allowedPolicyMemberDomains policy found"

echo ""
echo "Checking Cloud Run invoke policy..."
gcloud resource-manager org-policies describe \
    run.allowedIngress \
    --${PARENT_TYPE}=${PARENT_ID} 2>/dev/null || echo "No run.allowedIngress policy found"

echo ""
echo "────────────────────────────────────────────────"
echo "To allow public access to Cloud Run, you need to:"
echo ""
echo "1. OPTION A: Disable the domain restriction policy for this project (recommended):"
echo "   This allows allUsers for just this project while keeping the org policy for others"
echo ""
cat << 'EOF' > /tmp/allow-all-policy.yaml
name: projects/${PROJECT_ID}/policies/iam.allowedPolicyMemberDomains
spec:
  rules:
  - allowAll: true
EOF

echo "   gcloud org-policies set-policy /tmp/allow-all-policy.yaml"
echo ""
echo "2. OPTION B: Add a condition to the organization policy (affects whole org):"
echo "   This requires modifying the organization-wide policy"
echo ""
echo "3. After updating the policy, wait 2-5 minutes for propagation, then run:"
echo ""
echo "   gcloud run services add-iam-policy-binding ${SERVICE} \\"
echo "     --region=${REGION} \\"
echo "     --project=${PROJECT_ID} \\"
echo "     --member='allUsers' \\"
echo "     --role='roles/run.invoker'"
echo ""
echo "────────────────────────────────────────────────"
echo ""
echo "Would you like me to create the policy override file? (Option A)"
echo "This will allow public access for just this project."
echo ""

# Create the policy file
cat << EOF > org-policy-override.yaml
# Organization Policy Override for Cloud Run Public Access
# This allows the project to have public Cloud Run services
name: projects/${PROJECT_ID}/policies/iam.allowedPolicyMemberDomains
spec:
  rules:
  - allowAll: true
EOF

echo "✅ Created org-policy-override.yaml"
echo ""
echo "To apply this policy override, run:"
echo "  gcloud org-policies set-policy org-policy-override.yaml"
echo ""
echo "Then wait 2-5 minutes and run:"
echo "  ./scripts/enable-backend-public-access.sh"