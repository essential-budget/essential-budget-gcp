#!/bin/bash
#
# loop-changed-files.sh - print the slice's changed-file set, one path per line.
#
# The union of three sources, because a loop creates NEW files that `git diff`
# alone never sees until they are committed:
#   1. tracked changes vs the base ref
#   2. staged changes
#   3. new untracked files (excluding .gitignore'd paths - those can never be
#      committed, so they are out of scope for every gate leg)
#
# This is the single definition of "what this slice changed". loop-gate.sh,
# secret-scan.sh, and dep-audit.sh all source their changed-file set from here
# so the definition lives in exactly one place (no drift between legs).
#
# Usage: loop-changed-files.sh [BASE]      (BASE defaults to HEAD)
# Output: sorted, de-duplicated, newline-separated paths relative to repo root.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

BASE="${1:-HEAD}"

{
  git diff --name-only "$BASE" 2>/dev/null
  git diff --name-only --cached 2>/dev/null
  git ls-files --others --exclude-standard 2>/dev/null
} | sort -u | sed '/^$/d'
