#!/bin/bash

# Firebase Data Connect Setup Script
# Run this after creating your Cloud SQL instance in Firebase Console

set -e

echo "🚀 Firebase Data Connect Setup Script"
echo "======================================"
echo ""
echo "Prerequisites:"
echo "1. ✅ Cloud SQL PostgreSQL instance created in Firebase Console"
echo "2. ✅ Billing enabled on your Firebase project"
echo "3. ✅ Firebase CLI authenticated (firebase login)"
echo ""
echo "Press Enter to continue or Ctrl+C to exit..."
read

# Step 1: Authenticate Firebase
echo "📝 Step 1: Authenticating with Firebase..."
firebase login --reauth

# Step 2: Initialize Data Connect
echo "📝 Step 2: Initializing Firebase Data Connect..."
firebase init dataconnect

echo ""
echo "When prompted:"
echo "  - Select your Firebase project"
echo "  - Choose 'Compatible Mode' for SQL control"
echo "  - Select your Cloud SQL instance"
echo "  - Use existing schemas in dataconnect/"
echo ""
echo "Press Enter after initialization completes..."
read

# Step 3: Deploy Data Connect
echo "📝 Step 3: Deploying Data Connect service..."
firebase deploy --only dataconnect

# Step 4: Import SQL Migrations
echo "📝 Step 4: Running SQL migrations..."
echo "Please provide your Cloud SQL instance ID (format: project:region:instance):"
read INSTANCE_ID

# Run migrations in order
for migration in sql/migrations/*.sql; do
    echo "Running migration: $migration"
    gcloud sql import sql "$INSTANCE_ID" "$migration" --database=postgres
    echo "✅ Completed: $migration"
done

# Step 5: Generate SDK
echo "📝 Step 5: Generating TypeScript SDK..."
firebase dataconnect:sdk:generate --output=apps/backend/lib/dataconnect-sdk

# Step 6: Update environment variables
echo "📝 Step 6: Setting up environment variables..."
cat << 'EOF' >> apps/backend/.env.local

# Data Connect Configuration (added by setup script)
DATACONNECT_SERVICE_ID=your-service-id
DATACONNECT_LOCATION=us-central1
EOF

echo ""
echo "✅ Setup Complete!"
echo ""
echo "Next steps:"
echo "1. Update apps/backend/lib/services/dataconnect.service.ts"
echo "   - Import the generated SDK from ../dataconnect-sdk"
echo "   - Replace the placeholder client with the real one"
echo ""
echo "2. Test the endpoints:"
echo "   - POST /api/receipts (create a receipt)"
echo "   - GET /api/receipts/search?q=milk (search receipts)"
echo "   - POST /api/grocery-lists/smart (generate smart list)"
echo ""
echo "3. Run tests:"
echo "   npm run test:backend"
echo ""