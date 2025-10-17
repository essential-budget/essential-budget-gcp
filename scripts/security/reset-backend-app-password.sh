#!/bin/bash
set -e

echo "This script will reset the backend-app user password in Cloud SQL"
echo "to match what's stored in Secret Manager."
echo ""
echo "Getting password from Secret Manager..."

PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    echo "ERROR: Could not retrieve password from Secret Manager"
    exit 1
fi

echo "Password retrieved (length: ${#PASSWORD} characters)"
echo ""
echo "Resetting password for backend-app user in Cloud SQL..."

gcloud sql users set-password backend-app \
    --instance=your-app-prod \
    --password="$PASSWORD" \
    --project=your-firebase-app

echo ""
echo "✅ Password reset complete!"
echo ""
echo "The backend-app user password now matches Secret Manager."
