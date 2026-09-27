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
# Same for the v8 startOffset repair below: if it stops repairing, the vitest
# workspaces' line numbers go back to being a coin flip and this gate reports
# tested code as untested.
if ! bun test "$ROOT/scripts/dev/v8-coverage-startoffset-fix.test.ts" >/dev/null 2>&1; then
  echo "❌ v8 startOffset repair self-test failed (scripts/dev/v8-coverage-startoffset-fix.test.ts)"; exit 1
fi

# Vitest's own v8 provider mis-attributes coverage for any module that some test
# files reach by dynamic import: it records two contradictory `startOffset`s for
# it and keeps whichever coverage file lost the read race, shifting EVERY range
# for that module by the 209-byte module prologue. Tested lines then report as
# untested, differently on each run. This provider wraps the real one and uses
# the largest offset recorded for each module; see the module header for the
# defect and the evidence.
VITEST_COV=(
  --coverage
  --coverage.provider=custom
  --coverage.customProviderModule="$ROOT/scripts/dev/v8-coverage-startoffset-fix.mjs"
  --coverage.reporter=lcov
)

CHANGED="$( { git diff --name-only "$BASE"; git diff --name-only --cached; git ls-files --others --exclude-standard; } 2>/dev/null | sort -u | sed '/^$/d' )"
not_a_test() { grep -Ev '(\.test\.(ts|tsx)|\.spec\.ts|__tests__/|\.d\.ts$|types\.generated\.ts)'; }
changed_src() { echo "$CHANGED" | grep -E "^$1/src/.*\.(ts|tsx)\$" | not_a_test; }
# The evaluation harnesses under scripts/testing/ are plain modules the BACKEND
# unit suite imports, so bun already records them in apps/backend's lcov - they
# were simply never selected here, and a slice could rewrite one with the gate
# staying green (it happened: 543 lines of run-golden-receipts.ts). They are
# gated with the backend, which is the workspace whose tests cover them.
# NOTE the remaining blind spots, which no workspace's tests load: scripts/dev/
# (the loop's own tooling, self-tested by its own *.test.ts) and apps/*/scripts/.
changed_eval_harness() { echo "$CHANGED" | grep -E '^scripts/testing/.*\.ts$' | not_a_test; }

ENTRIES=()
RUN_START="$(date +%s)"
run_cov() { # <workspace-dir> <coverage flags...>
  local ws="$1"; shift
  echo "── coverage: $ws"
  ( cd "$ws" && bun run test -- "$@" ) || { echo "❌ tests failed under coverage in $ws"; exit 1; }
}

# A coverage file older than this run means the workspace's test script
# silently dropped the coverage flags (it happened: run-unit-tests.sh ignored
# its args, so the checker judged diffs against a days-old lcov - wrong line
# numbers in both directions). Stale data must be a hard failure, never an
# input.
assert_fresh() { # <lcov path>
  local lcov="$1"
  if [ ! -f "$lcov" ]; then
    echo "❌ coverage file missing after test run: $lcov"; exit 1
  fi
  local mtime
  mtime="$(stat -f %m "$lcov" 2>/dev/null || stat -c %Y "$lcov" 2>/dev/null)"
  if [ -z "$mtime" ] || [ "$mtime" -lt "$RUN_START" ]; then
    echo "❌ coverage file is STALE (older than this run): $lcov"
    echo "   The workspace test script did not regenerate it - coverage flags were dropped."
    exit 1
  fi
}

if [ -n "$(changed_src apps/backend)$(changed_eval_harness)" ]; then
  run_cov apps/backend --coverage --coverage-reporter=lcov --coverage-dir=coverage
  assert_fresh apps/backend/coverage/lcov.info
  ENTRIES+=("apps/backend=apps/backend/coverage/lcov.info")
fi
if [ -n "$(changed_src apps/mobile)" ]; then
  run_cov apps/mobile "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh apps/mobile/coverage/lcov.info
  ENTRIES+=("apps/mobile=apps/mobile/coverage/lcov.info")
fi
if [ -n "$(changed_src apps/admin)" ]; then
  run_cov apps/admin "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh apps/admin/coverage/lcov.info
  ENTRIES+=("apps/admin=apps/admin/coverage/lcov.info")
fi
if [ -n "$(changed_src packages/shared)" ]; then
  run_cov packages/shared "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh packages/shared/coverage/lcov.info
  ENTRIES+=("packages/shared=packages/shared/coverage/lcov.info")
fi
# packages/sse-client/src is gated by diff-coverage-check (isGatedSourceFile
# matches every packages/*/src), so a slice that touched it failed as "no test
# loaded them" even with passing tests: this block was simply missing.
if [ -n "$(changed_src packages/sse-client)" ]; then
  run_cov packages/sse-client "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh packages/sse-client/coverage/lcov.info
  ENTRIES+=("packages/sse-client=packages/sse-client/coverage/lcov.info")
fi
if [ -n "$(changed_src packages/admin-shared)" ]; then
  run_cov packages/admin-shared "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh packages/admin-shared/coverage/lcov.info
  ENTRIES+=("packages/admin-shared=packages/admin-shared/coverage/lcov.info")
fi
if [ -n "$(changed_src packages/doc-screenshots)" ]; then
  run_cov packages/doc-screenshots "${VITEST_COV[@]}" --coverage.reportsDirectory=coverage
  assert_fresh packages/doc-screenshots/coverage/lcov.info
  ENTRIES+=("packages/doc-screenshots=packages/doc-screenshots/coverage/lcov.info")
fi

if [ ${#ENTRIES[@]} -eq 0 ]; then
  echo "✅ diff coverage: no changed source in covered workspaces (nothing to check)"
  exit 0
fi
bun scripts/dev/diff-coverage-check.ts --base "$BASE" "${ENTRIES[@]}"
