#!/bin/bash
# diff-coverage.sh - run coverage for the workspaces a slice changed, then enforce
# that every new/changed line of source is exercised by a test (diff-coverage-check.ts).
# This is the loop gate's "all new code is tested" leg (deliverable #2).
# See docs/core-platform/development/loop-driven-development.md.
#
# Reuses each workspace's own (passing) `test` script + coverage flags, so it inherits
# the exact env/globs that pass. Only runs coverage for workspaces with changed source.
set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2
BASE="${1:-HEAD}"

# Self-test the checker's bun-false-negative exemption before trusting its verdict:
# proves the exemption still flags a genuinely untested line (diff-coverage-check.test.ts).
if ! bun test "$ROOT/scripts/dev/diff-coverage-check.test.ts" >/dev/null 2>&1; then
  echo "❌ diff-coverage-check self-test failed (scripts/dev/diff-coverage-check.test.ts)"; exit 1
fi

CHANGED="$( { git diff --name-only "$BASE"; git diff --name-only --cached; git ls-files --others --exclude-standard; } 2>/dev/null | sort -u | sed '/^$/d' )"
changed_src() { echo "$CHANGED" | grep -E "^$1/src/.*\.(ts|tsx)\$" | grep -Ev '(\.test\.(ts|tsx)|\.spec\.ts|__tests__/|\.d\.ts$|types\.generated\.ts)'; }

ENTRIES=()
run_cov() { # <workspace-dir> <coverage flags...>
  local ws="$1"; shift
  echo "── coverage: $ws"
  ( cd "$ws" && bun run test -- "$@" ) || { echo "❌ tests failed under coverage in $ws"; exit 1; }
}

if [ -n "$(changed_src apps/backend)" ]; then
  run_cov apps/backend --coverage --coverage-reporter=lcov --coverage-dir=coverage
  ENTRIES+=("apps/backend=apps/backend/coverage/lcov.info")
fi
if [ -n "$(changed_src apps/mobile)" ]; then
  run_cov apps/mobile --coverage --coverage.provider=v8 --coverage.reporter=lcov --coverage.reportsDirectory=coverage
  ENTRIES+=("apps/mobile=apps/mobile/coverage/lcov.info")
fi
if [ -n "$(changed_src packages/shared)" ]; then
  run_cov packages/shared --coverage --coverage.provider=v8 --coverage.reporter=lcov --coverage.reportsDirectory=coverage
  ENTRIES+=("packages/shared=packages/shared/coverage/lcov.info")
fi
if [ -n "$(changed_src packages/doc-screenshots)" ]; then
  run_cov packages/doc-screenshots --coverage --coverage.provider=v8 --coverage.reporter=lcov --coverage.reportsDirectory=coverage
  ENTRIES+=("packages/doc-screenshots=packages/doc-screenshots/coverage/lcov.info")
fi

if [ ${#ENTRIES[@]} -eq 0 ]; then
  echo "✅ diff coverage: no changed source in covered workspaces (nothing to check)"
  exit 0
fi
bun scripts/dev/diff-coverage-check.ts --base "$BASE" "${ENTRIES[@]}"
