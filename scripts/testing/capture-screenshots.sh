#!/bin/bash

# Capture the e2e screenshot set for one or more Playwright projects.
#
# Usage: scripts/testing/capture-screenshots.sh <project> [project...]
#
# Each project is a SEPARATE playwright invocation, in the order given, with a
# database reset in between. That is deliberate:
#
# - e2e/global-setup.ts wipes only the projects named on the command line, so
#   the folder for each project mirrors exactly the specs that just ran. Running
#   several projects in one invocation would still work, but a run that is
#   interrupted partway would leave a wiped folder with no captures in it.
# - The suite mutates shared budgets. Two projects sharing one database race
#   each other and produce screenshots of states neither test set up.
#
# A project with failing specs does NOT stop the run. Failures are expected on a
# capture pass (they still write a screenshot of their final state, which is
# often the most interesting shot in the set), and stopping would cost every
# project after it. The failing projects are listed again at the end and the
# script exits non-zero, so a caller can still tell a clean run from a dirty one.

set -uo pipefail

if [ "$#" -eq 0 ]; then
    echo "usage: $0 <playwright-project> [project...]" >&2
    exit 2
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

# `bun run` puts node_modules/.bin on PATH; a direct `./scripts/...` invocation
# does not, and `playwright` is only installed there. Without this the run gets
# all the way through the database reset before dying on "command not found".
export PATH="$REPO_ROOT/node_modules/.bin:$PATH"

# Check the project names before spending ~40 minutes on four suite runs.
# `playwright test --project=nope` fails immediately, but it fails PER PROJECT,
# and this script deliberately continues past a failing project - so a typo in
# the middle of the list would otherwise surface as a folder that quietly did
# not get rewritten. The self-test also pins the composition of the
# `test:e2e:screenshots` matrix itself (see capture-screenshots.test.ts).
if ! bun test "$REPO_ROOT/scripts/testing/capture-screenshots.test.ts" >/dev/null 2>&1; then
    echo "❌ capture matrix self-test failed (scripts/testing/capture-screenshots.test.ts)" >&2
    echo "   A capture script names a Playwright project that does not exist." >&2
    echo "   Run: bun test scripts/testing/capture-screenshots.test.ts" >&2
    exit 1
fi

# Same self-test-before-trust rule, for the wipe. global-setup deletes each
# selected project's capture folder before the run; if `hasSpecFilter` stops
# recognising a filtered invocation, a narrowed capture silently destroys the
# rest of the set (it took chromium from 186 shots to 3 on 2026-08-22).
if ! npx vitest run --root "$REPO_ROOT" e2e/global-setup.test.ts >/dev/null 2>&1; then
    echo "❌ capture-wipe self-test failed (e2e/global-setup.test.ts)" >&2
    echo "   The wipe guard is not trustworthy; a filtered capture could" >&2
    echo "   delete captures it cannot replace." >&2
    echo "   Run: npx vitest run --root . e2e/global-setup.test.ts" >&2
    exit 1
fi

docker-compose -f docker-compose.local.yml up -d redis
sleep 2

failed=()

for proj in "$@"; do
    echo ""
    echo "=== $proj ==="
    ./scripts/database/e2e/reset-e2e-db.sh >/dev/null

    if CAPTURE_SCREENSHOTS=1 playwright test \
        --config=e2e/playwright.config.ts \
        --project="$proj"; then
        echo "=== $proj complete ==="
    else
        echo "=== $proj finished with failing specs (captures still written) ==="
        failed+=("$proj")
    fi
done

echo ""
echo "=== captures written to e2e/screenshots/ ==="
for proj in "$@"; do
    dir="e2e/screenshots/$(echo "$proj" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed 's/^-*//;s/-*$//')"
    if [ -d "$dir" ]; then
        printf '  %-22s %s shots\n' "$proj" "$(find "$dir" -name '*.png' | wc -l | tr -d ' ')"
    else
        printf '  %-22s no folder (project captured nothing)\n' "$proj"
    fi
done

if [ "${#failed[@]}" -gt 0 ]; then
    echo ""
    echo "projects with failing specs: ${failed[*]}"
    exit 1
fi
