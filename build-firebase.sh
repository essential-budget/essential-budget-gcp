#!/bin/bash
# Build script for Firebase App Hosting with monorepo

echo "Building Next.js backend for Firebase deployment..."

# Install dependencies
npm install

# Build the backend
cd apps/backend
npm run build

# Copy standalone output to workspace root where Firebase expects it
echo "Copying standalone build to root..."
cp -r .next/standalone/. ../../
cp -r .next/static ../../.next/
cp -r public ../../public 2>/dev/null || true

# Ensure routes-manifest.json is in the right place
if [ -f ".next/routes-manifest.json" ]; then
  cp .next/routes-manifest.json ../../.next/
fi

echo "Build complete!"