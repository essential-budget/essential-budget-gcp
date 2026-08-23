#!/bin/bash
#
# loop-gate.sh - the objective pass/fail GATE for the supervised dev loop.
# Full flow: docs/core-platform/development/loop-driven-development.md
# Design + decisions: docs/plans/2026-06-21-loop-driven-development-workflow.md
#
# This is the "verifier" - the heart of the loop. A slice is NOT done until this
# exits 0. It is intentionally STAGED:
#   - core legs (static, unit, docs-changed, house-rule greps, secret scan,
#     dependency audit) always run, fast.
#   - infra legs (integration, e2e smoke) run only with --full; they need docker
#     redis + the e2e/dev DB + the Firebase emulator.
#   - coverage enforcement turns on automatically once coverage is configured
#     (deliverable #2 in the plan). Until then it WARNS, it does not fail.
#
# Warnings (warn) never fail the gate; they flag things the checker agent judges.
# Only hard failures (fail) turn the gate red.
#
# Usage:
#   scripts/dev/loop-gate.sh                 # core legs, changes vs HEAD
#   scripts/dev/loop-gate.sh --full          # core + integration + e2e smoke (infra)
#   scripts/dev/loop-gate.sh --base main     # compute the changed-file set vs a ref
#
# Exit codes: 0 = GREEN, 1 = a hard leg failed, 2 = bad usage.
# NOTE: not yet validated by a clean run (built while another session held the
# tree). Prove it can FAIL before trusting a GREEN (see the plan, Definition of Done).

set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

# ---- one gate run at a time ----
# Two overlapping gate runs corrupt each other: the infra legs need the dev
# Postgres and the emulator on one fixed port, and even a fast leg's build
# competes for the same CPU and ports as a running e2e suite. One lock covers
# BOTH classes deliberately, so a worker's fast gate cannot start while a wave's
# --full gate is running.
#
# The gate re-executes itself under the wrapper rather than taking the lock
# inline, so callers need no change and there is exactly ONE implementation of
# the lock. NO --lock argument: it must use the wrapper's DEFAULT path, which is
# the repository's common git directory, or this gate and an orchestrator-wrapped
# gate would hold two different locks and never exclude each other. When the
# orchestrator wraps this script, GATE_LOCK_ACTIVE is already set and the block
# below is skipped (.claude/skills/build-parallel/files/gate-lock.mjs, installed from
# ../parallel-slices). Proven by scripts/dev/gate-lock.test.mjs.
# Do NOT export GATE_LOCK_ACTIVE here. The wrapper sets it for the command it
# runs, which is what stops the re-exec below from recursing. Exporting it first
# tells the wrapper it is already inside a lock, so it skips acquiring and this
# gate runs unlocked: it did, silently, until a test looked for the lock file.
if [ -z "${GATE_LOCK_ACTIVE:-}" ]; then
  exec node "$ROOT/.claude/skills/build-parallel/files/gate-lock.mjs" \
    --label "loop-gate ${*:-}" \
    -- bash "$0" "$@"
fi

FULL=0
BASE="HEAD"
while [ $# -gt 0 ]; do
  case "$1" in
    --full) FULL=1; shift ;;
    --base) BASE="${2:-HEAD}"; shift 2 ;;
    *) echo "unknown arg: $1"; exit 2 ;;
  esac
done

# The mobile version bump belongs to what SHIPS, not to every build that happens.
# In a parallel run each worker builds in its own worktree, so an automatic bump
# per build has every worker editing one file and every wave colliding on it.
#
# NO gate run bumps, not even --full: a migration slice must run --full IN THE
# WORKER, so keying the skip on --full still had every migration worker bumping.
# apps/mobile/package.json moved five patches during one wave that way. The bump
# is wave-close.sh's alone, and it does it explicitly before calling this.
export SKIP_VERSION_INCREMENT=1

FAILED=0
fail() { echo "❌ $1"; FAILED=1; }
pass() { echo "✅ $1"; }
warn() { echo "⚠️  $1"; }
hr()   { echo ""; echo "── $1 ──────────────────────────────────"; }

# The slice's changed files: tracked diff + staged + NEW untracked files. The loop
# creates new routes/tests/migrations/docs that `git diff` alone never sees (untracked
# until committed), so without the third source the gate would be blind to new files.
# Defined once in loop-changed-files.sh and shared with secret-scan.sh / dep-audit.sh.
CHANGED="$(bash "$ROOT/scripts/dev/loop-changed-files.sh" "$BASE")"
EMDASH=$'\xe2\x80\x94'   # U+2014, matched as UTF-8 bytes (BSD-grep safe)

# ---- G1  static: lint + type-check + build + SQL security scan ----
hr "G1  static (lint, type-check, build, sql scan)"
if bun run verify; then pass "static checks"; else fail "static checks (verify.sh)"; fi

# ---- G2  unit tests (+ coverage once configured) ----
hr "G2  unit tests"
if bun run test; then pass "unit tests"; else fail "unit tests"; fi
# The e2e/capture harness self-tests live outside every workspace (they test
# e2e/global-setup.ts and scripts/testing/capture-screenshots.sh), so
# `turbo run test` never reaches them; without this leg they ran only from
# inside the capture script itself.
if bun run test:harness; then pass "harness self-tests"; else fail "harness self-tests"; fi

# ---- G2b  diff coverage: every new/changed line of source must be tested ----
hr "G2b  diff coverage (every new line is tested)"
if bash "$ROOT/scripts/dev/diff-coverage.sh" "$BASE"; then pass "diff coverage"; else fail "diff coverage"; fi

# ---- G5  docs updated alongside code ----
hr "G5  docs updated with code"
CODE_CHANGED="$(echo "$CHANGED" | grep -E '^(apps/|packages/[^/]+/src/)' \
  | grep -Ev '(\.test\.(ts|tsx)|\.spec\.ts|__tests__/|types\.generated\.ts|\.snap$|/package\.json$)' || true)"
DOCS_CHANGED="$(echo "$CHANGED" | grep -E '^docs/' || true)"
if [ -n "$CODE_CHANGED" ] && [ -z "$DOCS_CHANGED" ]; then
  fail "code changed but no docs/ update (plan section 6). Code files:"
  echo "$CODE_CHANGED" | sed 's/^/       /'
elif [ -n "$CODE_CHANGED" ]; then
  pass "docs changed alongside code (checker judges whether it is substantive)"
else
  pass "no documentable code change in scope"
fi

# ---- G5b  run-state record: the summary may not out-claim the metrics table ----
# The run-state log is what the owner reads to decide whether a branch is ready
# for a PR, and its most load-bearing claim - was this slice independently
# reviewed - lived in two places that drifted twice in one run (a summary saying
# every slice was "independently reviewed" over a table recording four as never
# checked). The Metrics table is the single authority; the summary carries one
# line derived from it, and this leg recomputes that line AND fails prose beside
# it that claims coverage the table denies. Self-tested first, on the same
# reasoning as the SQL and secret scanners: a detector that quietly stops
# matching reads as green - which is why the script treats a run-state log it
# cannot parse (renamed heading or column) as a red rather than a quiet pass.
hr "G5b  loop run-state record"
STATE_LOGS="$(echo "$CHANGED" | grep -E '^docs/plans/loop-runs/.*\.md$' || true)"
if [ -z "$STATE_LOGS" ]; then
  pass "no run-state log in scope"
elif ! bun test "$ROOT/scripts/dev/check-loop-state-consistency.test.ts" > /dev/null 2>&1; then
  fail "run-state checker self-test failed (scripts/dev/check-loop-state-consistency.test.ts)."
  echo "       Either the detector stopped matching (it is not trustworthy) or its live case"
  echo "       caught a real contradiction in a run-state log this slice did not change."
  echo "       Run: bun test scripts/dev/check-loop-state-consistency.test.ts"
# shellcheck disable=SC2086  # one path per line, no spaces in repo paths
elif bun "$ROOT/scripts/dev/check-loop-state-consistency.ts" $STATE_LOGS; then
  pass "run-state record consistent (metrics table read; summary matches it, in the line and in the prose)"
else
  fail "run-state record contradicts itself (see above)"
fi

# ---- G6  house rules (reliable greps; reviewer agent covers the judgment calls) ----
hr "G6  house rules"
# em-dash in changed TS/TSX (code comments are exempt; checker judges user-facing strings)
EM="$(echo "$CHANGED" | grep -E '\.(ts|tsx)$' | while read -r f; do
  [ -f "$f" ] && grep -l "$EMDASH" "$f" 2>/dev/null; done)"
[ -n "$EM" ] && { warn "em-dash (—) in changed files - confirm none are user-facing strings:"; echo "$EM" | sed 's/^/       /'; }
# firebaseUid-into-repo smell
UIDSMELL="$(echo "$CHANGED" | grep -E 'apps/backend/.*routes/.*\.ts$' | while read -r f; do
  [ -f "$f" ] && grep -l "c.get('user')" "$f" 2>/dev/null; done)"
[ -n "$UIDSMELL" ] && { warn "route uses c.get('user') - confirm pgUserId (not firebaseUid) reaches repos:"; echo "$UIDSMELL" | sed 's/^/       /'; }
# new migration must declare ownership + grants
echo "$CHANGED" | grep -E '^apps/backend/migrations/.*\.sql$' | while read -r f; do
  [ -f "$f" ] || continue
  if grep -q "OWNER TO db_owner" "$f" && grep -q "GRANT" "$f"; then pass "migration ownership/grants: $f"
  else warn "migration missing 'OWNER TO db_owner' or 'GRANT': $f"; fi
done
# mobile/shared change should bump the mobile version
if echo "$CHANGED" | grep -qE '^(apps/mobile/|packages/(shared|sse-client|sse-server)/)'; then
  if echo "$CHANGED" | grep -q '^apps/mobile/package.json'; then pass "mobile version bumped"
  else warn "mobile/shared changed - bump apps/mobile/package.json patch (build auto-increments too)"; fi
fi

# ---- G7  security: secret scan (hard) + dependency audit (warn) ----
# An unattended loop is an unattended attack surface. The secret scan is a HARD
# leg AND a security tripwire: a credential in the slice diff means STOP (rotate
# + remove), not fix-and-retry. The dependency audit is advisory only.
hr "G7  security (secret scan, dependency audit)"
if bash "$ROOT/scripts/dev/secret-scan.sh" "$BASE"; then
  pass "secret scan (no committed credentials in this slice)"
else
  fail "secret scan - credential in slice diff (STOP: rotate + remove, or allowlist a true false-positive)"
fi
bash "$ROOT/scripts/dev/dep-audit.sh" "$BASE" || true   # warn-only: never fails the gate

# ---- G8  slice-plan graph: parallel-safety of any plan this slice changed ----
# Cheap (tens of milliseconds) and it refuses the one mistake that makes a
# parallel wave unsafe: two slices in one wave touching the same path. Self-tests
# first, on the same principle as diff-coverage: a checker nobody falsified might
# approve anything.
hr "G8  slice-plan graph"
PLAN_CHECK=".claude/skills/compile-slice-plan/files/plan-check.mjs"
PLANS_CHANGED="$(echo "$CHANGED" | grep -E '^docs/plans/.*\.md$' || true)"
if [ -z "$PLANS_CHANGED" ]; then
  pass "no slice plan changed"
else
  if ! node --test "$ROOT/scripts/dev/plan-check.test.mjs" >/dev/null 2>&1; then
    fail "plan-check self-test failed (scripts/dev/plan-check.test.mjs)"
  else
    G8_BAD=0
    for planfile in $PLANS_CHANGED; do
      grep -q '```json plan-graph' "$planfile" 2>/dev/null || continue
      MS="$(grep -oE 'docs/plans/[0-9a-zA-Z.-]*milestone\.md' "$planfile" | head -1 || true)"
      if [ -n "$MS" ] && [ -f "$MS" ]; then
        node "$ROOT/$PLAN_CHECK" "$planfile" --milestone "$MS" || G8_BAD=1
      else
        node "$ROOT/$PLAN_CHECK" "$planfile" || G8_BAD=1
      fi
    done
    [ "$G8_BAD" = "0" ] && pass "slice-plan graph" || fail "slice-plan graph"
  fi
fi

# ---- G3 / G4  infra legs (only with --full) ----
if [ "$FULL" = "1" ]; then
  hr "G3  backend integration (infra)"
  if (cd apps/backend && bun run test:integration); then pass "integration"; else fail "integration"; fi
  hr "G4  e2e smoke (infra)"
  if bun run test:e2e:smoke; then pass "e2e smoke"; else fail "e2e smoke"; fi
else
  hr "G3 / G4  integration + e2e smoke"
  warn "SKIPPED. Run with --full once docker redis + e2e DB + emulator are up."
  warn "REQUIRED before any slice that touches a mutation path or packages/sse-* is marked DONE."
fi

# ---- summary ----
echo ""
if [ "$FAILED" = "0" ]; then
  bash "$ROOT/scripts/dev/loop-ui.sh" banner ok "GATE GREEN"; exit 0
else
  bash "$ROOT/scripts/dev/loop-ui.sh" banner fail "GATE RED - fix the failing legs above, then re-run"; exit 1
fi
