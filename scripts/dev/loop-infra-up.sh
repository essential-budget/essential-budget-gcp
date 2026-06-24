#!/bin/bash
# loop-infra-up.sh - one-time infra bring-up for a loop run. The loop runs this ONCE
# at startup (not per slice). It auto-starts what it safely can (the redis container)
# and verifies the rest (Postgres, the Firebase auth emulator), stopping with a precise
# instruction when the machine isn't ready - it will not silently run a partial gate.
# See docs/core-platform/development/loop-driven-development.md.
set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2
mkdir -p logs; rm -f logs/.loop-emulator-owned   # clear the TRANSIENT marker; the SESSION marker
# (logs/.loop-emulator-session-owned) is owned by the main session and intentionally NOT cleared here.
ok()   { echo "✅ $1"; }
stop() { echo "⛔ $1"; echo "   -> $2"; exit 1; }

# 1. Docker (for redis): auto-start the container; can't start Docker itself.
docker info >/dev/null 2>&1 || stop "Docker is not running." "Start Docker Desktop, then re-run the loop."
docker-compose -f docker-compose.local.yml up -d redis >/dev/null 2>&1 \
  && ok "redis up (docker)" || stop "Could not start redis." "Check docker-compose.local.yml."

# 2. Postgres / dev DB: verify; the loop won't start your database for you.
if command -v pg_isready >/dev/null 2>&1; then
  pg_isready -h localhost -p 5432 >/dev/null 2>&1 \
    || stop "Postgres is not accepting connections on localhost:5432." "Start your local Postgres, then re-run."
else
  (exec 3<>/dev/tcp/localhost/5432) 2>/dev/null \
    || stop "Nothing is listening on localhost:5432 (Postgres)." "Start your local Postgres, then re-run."
fi
ok "Postgres up (localhost:5432)"

# 3. Firebase auth emulator (port 9099): a persistent process the MAIN SESSION owns for the
#    whole run via the supervisor (scripts/dev/loop-emulator-supervise.sh). Per-slice workers
#    never start or stop it. This script only VERIFIES it is up.
if ! (exec 3<>/dev/tcp/localhost/9099) 2>/dev/null; then
  stop "Firebase auth emulator is not running (localhost:9099)." \
    "Main session starts it: touch logs/.loop-emulator-session-owned && (background) bash scripts/dev/loop-emulator-supervise.sh"
fi
ok "Firebase auth emulator up (localhost:9099)"

echo ""
echo "✅ infra ready for the loop's --full gate (integration + e2e smoke)."
