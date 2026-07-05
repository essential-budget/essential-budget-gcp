#!/bin/bash
# loop-emulator-supervise.sh - keep the Firebase auth emulator alive for a WHOLE loop run.
#
# Why this exists: a background run spawns one EPHEMERAL worker per slice. Workers must never
# own or kill shared infra (a worker tearing the emulator down between slices stranded the
# 2026-06-23 run). So the MAIN SESSION owns ONE persistent emulator and launches this
# supervisor in the background. It:
#   - refuses to start a SECOND emulator if 9099 is already serving (no competing instance),
#   - restarts the emulator if it crashes mid-run (so an overnight run survives a hiccup),
#   - exits cleanly the moment the session-owned marker is removed (the teardown signal).
# Start:  touch logs/.loop-emulator-session-owned && (run this in the background)
# Stop:   scripts/dev/loop-infra-down.sh --session-end   (removes the marker, kills both)
# Docs: docs/core-platform/development/loop-driven-development.md
set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2
MARK="logs/.loop-emulator-session-owned"
# The loop's --full gate (backend integration + e2e) verifies tokens against this project, so the
# emulator MUST run as your-firebase-app (.firebaserc default + FIREBASE_PROJECT_ID + what the e2e
# global.setup and integration harnesses expect). NOT the mobile-dev `bun run emulate` project
# (demo-eb): a demo-eb emulator squatting on 9099 makes every auth-token test fail with an
# "incorrect 'aud' claim" mismatch, because the harnesses reuse whatever is already on 9099.
PROJECT="your-firebase-app"

emulator_up() { (exec 3<>/dev/tcp/localhost/9099) 2>/dev/null; }

echo "loop infra: emulator supervisor started (owns localhost:9099 for this run)"
while [ -f "$MARK" ]; do
  if emulator_up; then
    sleep 5            # already serving (we or the session started it) - just watch
    continue
  fi
  echo "loop infra: emulator not answering on 9099 - (re)starting (auth, project $PROJECT)"
  # The bare `firebase` CLI is not installed on every machine; fall back to npx
  # (firebase-tools) so the supervisor works from a clean checkout.
  if command -v firebase >/dev/null 2>&1; then
    firebase emulators:start --only auth --project "$PROJECT" || true # blocks until it exits/crashes
  else
    npx -y firebase-tools emulators:start --only auth --project "$PROJECT" || true
  fi
  [ -f "$MARK" ] || break                          # teardown removed the marker - stop
  sleep 2                                          # debounce before the next supervision tick
done
echo "loop infra: emulator supervisor exiting (session marker cleared)"
