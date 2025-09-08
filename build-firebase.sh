#!/bin/bash
# Build script for Firebase App Hosting with monorepo

echo "Building Next.js backend for Firebase deployment..."

# Install dependencies
npm install

# Build the backend
cd apps/backend
npm run build

# Firebase expects the app directory at the root level
echo "Restructuring build for Firebase..."

# Copy the app directory to root for Firebase
cp -r app ../../

# Copy the server.js from standalone
cp .next/standalone/apps/backend/server.js ../../server.js

# Copy the .next directory from the nested structure to root
cp -r .next/standalone/apps/backend/.next ../../

# Copy node_modules from standalone root
cp -r .next/standalone/node_modules ../../

# Copy static files
cp -r .next/static ../../.next/
cp -r public ../../public 2>/dev/null || true

# Copy essential Next.js manifest files
if [ -f ".next/routes-manifest.json" ]; then
  cp .next/routes-manifest.json ../../.next/
fi
if [ -f ".next/build-manifest.json" ]; then
  cp .next/build-manifest.json ../../.next/
fi
if [ -f ".next/prerender-manifest.json" ]; then
  cp .next/prerender-manifest.json ../../.next/
fi

# Copy middleware if it exists
if [ -f "middleware.ts" ]; then
  cp middleware.ts ../../
fi
if [ -f "middleware.js" ]; then
  cp middleware.js ../../
fi

# Copy lib directory if it exists (may contain shared code)
if [ -d "lib" ]; then
  cp -r lib ../../
fi

echo "Build complete!"