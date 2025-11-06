#!/bin/bash

# Enable GCP Container Scanning for Artifact Registry
# This script enables vulnerability scanning for container images in Artifact Registry

set -euo pipefail

PROJECT_ID="your-firebase-app"
REGION="us-central1"
REPOSITORY="cloud-run-source-deploy"

echo "🔍 Enabling Container Vulnerability Scanning for GCP"
echo "=================================================="
echo ""
echo "Project: $PROJECT_ID"
echo "Region: $REGION"
echo "Repository: $REPOSITORY"
echo ""

# Enable Container Scanning API
echo "1️⃣ Enabling Container Scanning API..."
gcloud services enable containerscanning.googleapis.com \
  --project="$PROJECT_ID"
echo "✅ Container Scanning API enabled"
echo ""

# Enable Container Analysis API (required for vulnerability scanning)
echo "2️⃣ Enabling Container Analysis API..."
gcloud services enable containeranalysis.googleapis.com \
  --project="$PROJECT_ID"
echo "✅ Container Analysis API enabled"
echo ""

# Enable Artifact Registry API (if not already enabled)
echo "3️⃣ Ensuring Artifact Registry API is enabled..."
gcloud services enable artifactregistry.googleapis.com \
  --project="$PROJECT_ID"
echo "✅ Artifact Registry API enabled"
echo ""

# Check if repository exists
echo "4️⃣ Checking repository status..."
if gcloud artifacts repositories describe "$REPOSITORY" \
  --location="$REGION" \
  --project="$PROJECT_ID" &>/dev/null; then
  echo "✅ Repository '$REPOSITORY' exists"
else
  echo "⚠️  Repository '$REPOSITORY' does not exist. Creating it..."
  gcloud artifacts repositories create "$REPOSITORY" \
    --repository-format=docker \
    --location="$REGION" \
    --description="Docker images for Cloud Run deployments" \
    --project="$PROJECT_ID"
  echo "✅ Repository created"
fi
echo ""

# Note: Vulnerability scanning is automatically enabled for Artifact Registry
# No additional configuration is needed - GCP scans images automatically on push

echo "5️⃣ Verification..."
echo ""
echo "Vulnerability scanning is now enabled for:"
echo "  - Repository: $REPOSITORY"
echo "  - Location: $REGION"
echo "  - Project: $PROJECT_ID"
echo ""
echo "📝 How it works:"
echo "  1. Images pushed to Artifact Registry are automatically scanned"
echo "  2. Scans happen within minutes of pushing an image"
echo "  3. Results are available in GCP Console and via API"
echo ""
echo "🔗 View scanning results:"
echo "  Console: https://console.cloud.google.com/artifacts/docker/$PROJECT_ID/$REGION/$REPOSITORY"
echo ""
echo "📊 View vulnerability summary with gcloud:"
echo "  gcloud artifacts docker images list $REGION-docker.pkg.dev/$PROJECT_ID/$REPOSITORY \\"
echo "    --include-tags \\"
echo "    --project=$PROJECT_ID"
echo ""
echo "🔍 Get detailed scan results for a specific image:"
echo "  gcloud artifacts docker images describe \\"
echo "    $REGION-docker.pkg.dev/$PROJECT_ID/$REPOSITORY/backend:latest \\"
echo "    --show-all-metadata \\"
echo "    --project=$PROJECT_ID"
echo ""
echo "✅ Container vulnerability scanning is now fully configured!"
echo ""
echo "🔐 Security Setup Summary:"
echo "  ✓ Trivy scanning in CI/CD (GitHub Actions)"
echo "  ✓ GCP Container Scanning (Artifact Registry)"
echo "  ✓ Double-layer protection against vulnerabilities"
