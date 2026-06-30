#!/bin/bash

# Ensure bun is in PATH (scripts don't load .bashrc/.zshrc by default)
export PATH="$HOME/.bun/bin:$PATH"

echo "🔍 Running security scan for SQL injection vulnerabilities..."
bun run security:scan-sql
if [ $? -ne 0 ]; then
  echo "❌ Security scan failed. Fix vulnerabilities before proceeding."
  exit 1
fi
echo "✅ Security scan passed"
echo ""

(cd packages/shared && bun run build)

# Prettier format check - matches the pre-commit hook (.githooks/pre-commit)
# and CI's Quality Checks. Kept here so the loop gate (which runs `bun run
# verify`) fails on unformatted code BEFORE it is committed, instead of only
# catching it in CI.
echo "🎨 Checking formatting (prettier)..."
if ! bun run format:check; then
  echo "❌ Format check failed. Run 'bun run format' to fix."
  exit 1
fi
echo "✅ Format check passed"
echo ""

# Run turbo with all verification tasks
exec turbo run lint type-check build "$@"