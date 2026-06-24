#!/bin/bash
# loop-infra-down.sh - tear down infra the loop started. Two ownership models:
#
#   SESSION-OWNED (background runs): the MAIN SESSION owns ONE persistent emulator + supervisor
#   for the whole run (marker logs/.loop-emulator-session-owned). Ephemeral per-slice workers
#   must NEVER stop it - so a PLAIN `loop-infra-down.sh` is a NO-OP while that marker exists.
#   Only the main session, at the run's terminal state, calls `loop-infra-down.sh --session-end`
#   to remove the marker (stopping the supervisor's restart loop) and stop the emulator.
#
#   TRANSIENT (supervised single-session runs): marker logs/.loop-emulator-owned. A plain
#   teardown stops that emulator, as before.
#
# SIGTERM is graceful (triggers export-on-exit). Idempotent and safe to call repeatedly.
# Docs: docs/core-platform/development/loop-driven-development.md
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 0

SESSION_MARK="logs/.loop-emulator-session-owned"
TRANSIENT_MARK="logs/.loop-emulator-owned"
SESSION_END=0
[ "${1:-}" = "--session-end" ] && SESSION_END=1

if [ "$SESSION_END" = 1 ]; then
  # Main session, run is over: stop the supervisor (so it stops restarting), then the emulator.
  rm -f "$SESSION_MARK"                                  # signal the supervisor loop to exit
  pkill -f "loop-emulator-supervise" 2>/dev/null && echo "loop infra: stopped the emulator supervisor"
  if pkill -f "emulators:start.*your-firebase-app" 2>/dev/null; then
    echo "loop infra: stopped the session-owned Firebase emulator"
  else
    echo "loop infra: session-owned emulator already gone"
  fi
  rm -f "$TRANSIENT_MARK"
  exit 0
fi

# Plain teardown (may be called by a worker): NEVER stop a session-owned emulator.
if [ -f "$SESSION_MARK" ]; then
  echo "loop infra: emulator is session-owned (persistent for this run) - leaving it up"
  exit 0
fi

if [ -f "$TRANSIENT_MARK" ]; then
  if pkill -f "emulators:start.*your-firebase-app" 2>/dev/null; then
    echo "loop infra: stopped the loop-started Firebase emulator"
  else
    echo "loop infra: loop-started emulator already gone"
  fi
  rm -f "$TRANSIENT_MARK"
else
  echo "loop infra: nothing the loop owns to stop (any user-started emulator left running)"
fi
