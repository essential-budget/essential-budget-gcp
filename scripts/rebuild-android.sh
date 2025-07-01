#!/bin/bash

echo "🔄 Starting Android rebuild process..."

# Step 1: Backup google-services.json
if [ -f "android/app/google-services.json" ]; then
    cp android/app/google-services.json google-services.backup.json
    echo "✅ Backed up google-services.json"
else
    echo "⚠️  No google-services.json found to backup"
fi

# Step 2: Clean rebuild
echo "🗑️  Removing android folder..."
rm -rf android

echo "📱 Adding android platform..."
npx cap add android

echo "🔄 Syncing android..."
npx cap sync android

# Step 3: Restore google-services.json
if [ -f "google-services.backup.json" ]; then
    cp google-services.backup.json android/app/google-services.json
    rm google-services.backup.json
    echo "✅ Restored google-services.json"
else
    echo "⚠️  No backup file found to restore"
fi

echo "🎉 Android rebuild complete!"
echo "💡 You can now run: npm run android"