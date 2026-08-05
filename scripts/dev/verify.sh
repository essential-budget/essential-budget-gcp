#!/bin/bash

# Ensure bun is in PATH (scripts don't load .bashrc/.zshrc by default)
export PATH="$HOME/.bun/bin:$PATH"

# The SQL scanner SELF-TESTS before its clean result is trusted, on the same
# reasoning as secret-scan.sh: a detector that quietly stops matching is worse
# than no detector, because it reads as green. It also guards the other
# direction, since the scanner gates every commit: defect D-024 was a false
# HIGH that held the gate red on a correctly scoped query for weeks, and it
# survived because this scanner had no test of its own.
SQL_SCANNER_SELFTEST="$(dirname "$0")/../security/sql-security-scanner.test.ts"
if [ -f "$SQL_SCANNER_SELFTEST" ]; then
  echo "🔍 Self-testing the SQL security scanner..."
  if ! bun test "$SQL_SCANNER_SELFTEST" >/dev/null 2>&1; then
    echo "❌ SQL scanner self-test failed ($SQL_SCANNER_SELFTEST) - the scanner is not trustworthy."
    echo "   Run: bun test $SQL_SCANNER_SELFTEST"
    exit 1
  fi
  echo "✅ SQL scanner self-test passed"
fi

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