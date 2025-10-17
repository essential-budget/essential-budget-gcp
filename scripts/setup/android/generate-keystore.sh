#!/bin/bash

echo "================================================"
echo "    Essential Budget - Release Keystore Setup"
echo "================================================"
echo ""
echo "This script will generate your release keystore."
echo "IMPORTANT: Save your passwords securely - you'll need them for all future updates!"
echo ""
echo "You'll be asked for:"
echo "1. Keystore password (min 6 characters)"
echo "2. Key password (can be same as keystore password)"
echo ""
echo "Organization details will be auto-filled:"
echo "  Company: EB App LLC"
echo "  Location: Casper, Wyoming, US"
echo ""
echo "Press Enter to continue..."
read

# Generate the keystore with pre-filled values for EB App LLC
keytool -genkey -v \
  -keystore android/app/easiest-budget-release.keystore \
  -alias easiest-budget \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname "CN=EB App LLC, OU=Development, O=EB App LLC, L=Casper, ST=Wyoming, C=US"

echo ""
echo "================================================"
echo "Keystore generated successfully!"
echo "Location: android/app/easiest-budget-release.keystore"
echo ""
echo "⚠️  CRITICAL REMINDERS:"
echo "1. Back up your keystore file to multiple secure locations"
echo "2. NEVER lose your keystore or passwords - you can't update your app without them"
echo "3. NEVER commit the keystore to git (already in .gitignore)"
echo "================================================"