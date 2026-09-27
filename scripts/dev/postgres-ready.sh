#!/bin/bash
# postgres-ready.sh - the one "is local Postgres accepting connections?" check
# for the dev scripts. Sourced, not run: `source scripts/dev/postgres-ready.sh`.
#
# It asks over TCP (PGHOST, default localhost; PGPORT, default 5432), never
# the Unix socket and never the process list. Local Postgres is Postgres 18 in
# Docker (docs/failure-archaeology.md, "Local Postgres must be version 18"):
# it has no Unix socket (D-145) and its process lives inside the Docker VM
# where the host's `pgrep` cannot see it (D-150). Every server we run listens
# on TCP, so TCP is the one check that is right for all of them.

postgres_target() {
  echo "${PGHOST:-localhost}:${PGPORT:-5432}"
}

# Returns 0 when the server accepts connections, non-zero otherwise.
# Without pg_isready on PATH it falls back to opening the TCP port.
postgres_ready() {
  local host="${PGHOST:-localhost}" port="${PGPORT:-5432}"
  if command -v pg_isready >/dev/null 2>&1; then
    pg_isready -h "$host" -p "$port" -q >/dev/null 2>&1
  else
    (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null
  fi
}
