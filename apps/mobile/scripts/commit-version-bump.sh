#!/bin/bash
# Commit version bump after production build
# This script is designed to run in CI/CD environments (GitHub Actions)
# It ONLY commits if package.json has changed

set -e

# Check if package.json has changes
if git diff --exit-code apps/mobile/package.json > /dev/null 2>&1; then
  echo "ℹ️  No version changes to commit"
  exit 0
fi

# Get the new version from package.json
NEW_VERSION=$(grep '"version"' apps/mobile/package.json | head -1 | cut -d'"' -f4)

# Configure git (required in GitHub Actions)
git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"

# Stage the version change
git add apps/mobile/package.json

# Commit with [skip ci] to prevent infinite builds
git commit -m "chore: bump mobile version to ${NEW_VERSION} [skip ci]"

echo "✅ Version bump committed: ${NEW_VERSION}"
echo "   Commit includes [skip ci] to prevent triggering another build"
