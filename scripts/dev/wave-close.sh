#!/bin/bash
#
# wave-close.sh - close one wave of a parallel run.
#
# WHY THIS EXISTS. In a parallel run the fast gates run per slice, inside each
# worker, and the slow ones (integration, e2e) run ONCE over the integrated
# result of a whole wave. They need docker redis, the dev Postgres and the
# Firebase emulator on one fixed port, so they cannot overlap with anything: not
# with each other, and not with a worker's build. This takes the lock for the
# whole close, which is what makes that true.
#
# It also owns the mobile version bump. The bump belongs to what SHIPS, and an
# automatic bump per build means every worker edits one file and every wave
# collides on it at integration, so the fast gate skips it (see loop-gate.sh) and
# exactly one bump happens here, only if the wave actually touched mobile or
# shared code.
#
# Usage:
#   scripts/dev/wave-close.sh --wave "3" --base <commit-the-wave-started-from>
#   scripts/dev/wave-close.sh --wave "1" --base main --no-bump
#
# Exit: 0 the wave is closed, 1 the slow gates failed, 2 bad usage.

set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

WAVE=""
BASE=""
BUMP=1
while [ $# -gt 0 ]; do
  case "$1" in
    --wave) WAVE="${2:-}"; shift 2 ;;
    --base) BASE="${2:-}"; shift 2 ;;
    --no-bump) BUMP=0; shift ;;
    *) echo "unknown arg: $1"; exit 2 ;;
  esac
done
[ -n "$WAVE" ] && [ -n "$BASE" ] || { echo "usage: wave-close.sh --wave <n> --base <commit> [--no-bump]"; exit 2; }

LOCK="$ROOT/.agents/skills/build-parallel/files/gate-lock.mjs"
[ -f "$LOCK" ] || { echo "❌ the gate lock is missing: $LOCK"; echo "   Install the parallel-slices skills first."; exit 2; }

# Everything below runs under ONE lock, held for the whole close. The gate
# re-executes itself under the lock too and inherits this one rather than
# waiting on it, so nesting is safe.
if [ -z "${GATE_LOCK_ACTIVE:-}" ]; then
  exec node "$LOCK" --label "wave $WAVE close" -- bash "$0" --wave "$WAVE" --base "$BASE" $([ "$BUMP" = "0" ] && echo --no-bump)
fi

echo ""
echo "── closing wave $WAVE (integrated since $BASE) ──────────────────────────────"

# ---- the single version bump, only if this wave touched code that ships ----
if [ "$BUMP" = "1" ]; then
  # package.json is excluded deliberately: the bump ITSELF writes there, so
  # counting it would make every wave look like it shipped mobile code and bump
  # forever off its own output. A test caught exactly that.
  TOUCHED="$(git diff --name-only "$BASE"..HEAD 2>/dev/null \
    | grep -E '^(apps/mobile|packages/shared)/' \
    | grep -v '^apps/mobile/package\.json$' | head -1)"
  if [ -n "$TOUCHED" ]; then
    BEFORE="$(node -p "require('./apps/mobile/package.json').version")"
    (cd apps/mobile && node scripts/increment-version.js >/dev/null) || { echo "❌ version bump failed"; exit 1; }
    AFTER="$(node -p "require('./apps/mobile/package.json').version")"
    echo "✅ mobile version $BEFORE -> $AFTER (one bump for the whole wave)"
  else
    echo "✅ no mobile or shared code in this wave; version untouched"
  fi
fi

# ---- the slow gates, once, over the integrated result ----
echo ""
if bash "$ROOT/scripts/dev/loop-gate.sh" --full --base "$BASE"; then
  echo ""
  echo "✅ wave $WAVE closed: slow gates green over the integrated result."
  exit 0
fi
echo ""
echo "❌ wave $WAVE did NOT close: the slow gates failed over the integrated result."
echo "   A failure here belongs to the WAVE rather than to one slice, because the"
echo "   slow gates ran once over all of it. git bisect over the wave's commits"
echo "   finds the owner."
exit 1
