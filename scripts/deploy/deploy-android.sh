#!/bin/bash

echo "================================================"
echo "    Essential Budget - Android Deployment"
echo "================================================"
echo ""

# Check if keystore exists
if [ ! -f "android/app/easiest-budget-release.keystore" ]; then
    echo "❌ Error: Keystore not found!"
    echo "Please run ./scripts/setup/android/generate-keystore.sh first"
    exit 1
fi

# Check if keystore.properties exists
if [ ! -f "android/keystore.properties" ]; then
    echo "❌ Error: keystore.properties not found!"
    echo "Please create android/keystore.properties with your keystore passwords"
    exit 1
fi

echo "✅ Keystore configuration found"
echo ""
echo "Building production release..."
echo ""

# Build the web app
echo "1️⃣  Building web app..."
npm run build
if [ $? -ne 0 ]; then
    echo "❌ Build failed!"
    exit 1
fi

# Sync with Capacitor
echo ""
echo "2️⃣  Syncing with Capacitor..."
npx cap sync android
if [ $? -ne 0 ]; then
    echo "❌ Capacitor sync failed!"
    exit 1
fi

# Build the AAB
echo ""
echo "3️⃣  Building Android App Bundle (AAB)..."
cd android
./gradlew clean
./gradlew bundleRelease
if [ $? -ne 0 ]; then
    echo "❌ AAB build failed!"
    exit 1
fi

echo ""
echo "================================================"
echo "✅ BUILD SUCCESSFUL!"
echo "================================================"
echo ""
echo "📦 AAB Location:"
echo "   android/app/build/outputs/bundle/release/app-release.aab"
echo ""
echo "📱 File size:"
ls -lh app/build/outputs/bundle/release/app-release.aab | awk '{print "   "$5}'
echo ""
echo "Next steps:"
echo "1. Upload app-release.aab to Google Play Console"
echo "2. Create your app listing if not done"
echo "3. Start with Internal Testing first"
echo "================================================"