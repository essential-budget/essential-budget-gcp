#!/bin/bash

# Clean script
# Removes all build artifacts (node_modules, .turbo, dist)

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "🧹 Cleaning build artifacts..."

cd "$PROJECT_ROOT"

# Find and remove all node_modules directories
echo "  → Removing node_modules..."
find . -name "node_modules" -type d -prune -exec rm -rf '{}' + 2>/dev/null || true

# Find and remove all .turbo directories
echo "  → Removing .turbo cache..."
find . -name ".turbo" -type d -prune -exec rm -rf '{}' + 2>/dev/null || true

# Find and remove all dist directories
echo "  → Removing dist folders..."
find . -name "dist" -type d -prune -exec rm -rf '{}' + 2>/dev/null || true

echo ""
echo "📦 Installing dependencies..."
bun install

echo ""
echo "✅ Clean and install completed!"
echo ""
echo "Run 'bun verify' to rebuild and verify."
