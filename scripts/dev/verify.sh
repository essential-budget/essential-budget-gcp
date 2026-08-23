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

# The e2e suite is outside every workspace: no eslint config covers it and no
# tsconfig includes it, so a spec keeping a private copy of a helper that
# e2e/utils already exports goes unnoticed until the two copies disagree. Same
# self-test-before-trust rule as above, for the same reason.
E2E_DUP_CHECK="$(dirname "$0")/check-e2e-util-duplication.ts"
if [ -f "$E2E_DUP_CHECK" ]; then
  echo "🔍 Self-testing the e2e helper-duplication check..."
  if ! bun test "${E2E_DUP_CHECK%.ts}.test.ts" >/dev/null 2>&1; then
    echo "❌ e2e helper-duplication self-test failed (${E2E_DUP_CHECK%.ts}.test.ts)."
    echo "   Either the detector stopped matching (it is not trustworthy) or the"
    echo "   live e2e tree case caught a real duplicate. Run: bun test ${E2E_DUP_CHECK%.ts}.test.ts"
    exit 1
  fi
  if ! bun "$E2E_DUP_CHECK"; then
    exit 1
  fi
fi
echo ""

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

# Style lint (stylelint, in-repo rule + committed baseline). Root `bun run lint`
# carries it for the hook and CI; this script runs turbo directly, so it runs
# the styles lint itself.
echo "🎨 Linting styles (stylelint)..."
if ! bun run lint:styles; then
  echo "❌ Style lint failed. A block that sets font-size needs a unitless line-height (see scripts/lint/stylelint/)."
  exit 1
fi

# Run turbo with all verification tasks
exec turbo run lint type-check build "$@"