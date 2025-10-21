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

# Run turbo with all verification tasks
exec turbo run lint type-check build "$@"