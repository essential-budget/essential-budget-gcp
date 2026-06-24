#!/bin/bash
#
# secret-scan.sh - stop a slice from going green if it ADDS a credential to a
# file that could be committed. This is the loop gate's answer to "an unattended
# loop is an unattended attack surface": code the loop writes can ship a hard-
# coded key faster than a human would catch it.
#
# Diff-scoped by design: it inspects only the lines this slice ADDS (and whole
# new files), never pre-existing content, so it stays silent on the rest of the
# repo and never re-litigates already-committed history. Files matched by
# .gitignore are never scanned - they cannot be committed, so they are out of
# scope.
#
# TWO TIERS, on purpose. A false block is what makes a security gate get
# disabled, so the fuzzy half cannot fail the build:
#   HARD  unmistakable live-credential formats (PEM private keys, cloud/provider
#         tokens). Near-zero false positives. A hit FAILS the gate and is a
#         security TRIPWIRE: the loop must STOP for a human, who rotates the
#         credential and removes it, or allowlists a genuine false positive.
#   WARN  a fuzzy "<keyword> = <high-entropy literal>" heuristic. Printed for
#         the checker agent / human to judge; never fails the gate on its own.
#
# Matched secrets are REDACTED in this tool's own output (prefix + length only),
# so running the scanner never scatters the secret into logs/loop-runs/*.
#
# Allowlist a known-safe line (a fixture, a documented example) with a trailing
# marker anywhere on the line:   pragma: allowlist secret
#
# It SELF-TESTS its detectors before trusting a clean result (secret-scan.test.ts):
# a scanner that can no longer prove it catches a planted secret is worse than no
# scanner, because it reads as green. The self-test runs only in the default
# (git) mode; --paths mode is the raw primitive the test drives, so there is no
# recursion.
#
# Usage:
#   secret-scan.sh [BASE]            scan this slice's diff vs BASE (default HEAD)
#   secret-scan.sh --paths f1 f2...  scan whole files (no git, no self-test)
# Exit: 0 = no HARD finding (WARN may have printed), 1 = HARD finding (gate red /
#       stop), 2 = bad usage / environment.

set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

SELFTEST="$ROOT/scripts/dev/secret-scan.test.ts"

# ---------------------------------------------------------------------------
# Detectors. Kept as POSIX ERE (no \b) so the same patterns run under BSD grep
# (macOS dev) and GNU grep (Linux runner) identically.
# ---------------------------------------------------------------------------

# HARD: unmistakable credential formats. name|regex, one per line.
HARD_PATTERNS=$'private-key|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----\naws-access-key|(AKIA|ASIA)[0-9A-Z]{16}\ngoogle-api-key|AIza[0-9A-Za-z_-]{35}\ngithub-token|(ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{36}\ngithub-pat|github_pat_[0-9A-Za-z_]{59,}\nslack-token|xox[baprs]-[0-9A-Za-z-]{10,48}\nstripe-secret-key|(sk|rk)_live_[0-9A-Za-z]{20,}'

# WARN: keyword assigned a long literal. The value filter (below) drops
# placeholders and env references so this stays low-noise.
WARN_PATTERN='(api[_-]?key|secret|token|password|passwd|pwd|access[_-]?token|client[_-]?secret|private[_-]?key|auth[_-]?token)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][^"'"'"']{12,}["'"'"']'

# A value is "obviously not a real secret" if it looks like a placeholder or a
# reference to one. Lowercased substring match.
PLACEHOLDER='example|changeme|change-me|change_me|your-|your_|yourkey|placeholder|dummy|sample|redacted|xxxx|foobar|lorem|fake|dummytoken|test|null|undefined|none|todo|replace|insert|process\.env|import\.meta|os\.environ|getenv|secrets\.get|config\.|\.env|\$\{|<|>'

HARD_HITS=0
WARN_HITS=0

# Redact a matched token: show a short prefix + length, never the full secret.
redact() {
  local tok="$1" n=${#1}
  printf '%s***(%d chars)' "${tok:0:4}" "$n"
}

# Should this path be scanned at all? Skip artifacts, binaries, lockfiles, and
# this scanner's own files (which legitimately contain credential patterns).
is_scannable() {
  case "$1" in
    *.lock|*-lock.json|*.lockb|bun.lock)              return 1 ;;
    */coverage/*|*.lcov|*lcov-report/*|*.lcov.info*)  return 1 ;;
    *.min.js|*.min.css|*.map)                         return 1 ;;
    *.png|*.jpg|*.jpeg|*.gif|*.webp|*.ico|*.pdf|*.svg) return 1 ;;
    *.woff|*.woff2|*.ttf|*.eot|*.zip|*.gz|*.mp4)      return 1 ;;
    *.snap)                                           return 1 ;;
    */secret-scan.sh|*/secret-scan.test.ts)           return 1 ;;
    *) return 0 ;;
  esac
}

# Scan the candidate "+lines" (added/new content) for one file.
# $1 = file label (for reporting), stdin = candidate lines.
#
# Batched on purpose: each detector greps the WHOLE file once, not once per
# line. A per-line model spawns ~10 subprocesses per line and does not scale to
# the file sizes a gate sees on every slice. Note `grep -E -- "$regex"`: several
# HARD patterns start with '-' (PEM headers) and without `--` grep would parse
# them as options.
scan_stream() {
  local label="$1" cand name regex hits tok line lc val warnlines

  cand="$(cat)"                                                   # all candidates at once
  cand="$(printf '%s\n' "$cand" | grep -ivE -- 'allowlist secret' || true)"  # drop allowlisted lines
  [ -n "$cand" ] || return 0

  # HARD tier: one grep per pattern over the whole file.
  while IFS='|' read -r name regex; do
    [ -n "$name" ] || continue
    hits="$(printf '%s\n' "$cand" | grep -oE -- "$regex" 2>/dev/null || true)"
    [ -n "$hits" ] || continue
    while IFS= read -r tok; do
      [ -n "$tok" ] || continue
      echo "❌ HARD  $label  [$name]  $(redact "$tok")"
      HARD_HITS=$((HARD_HITS + 1))
    done <<< "$hits"
  done <<< "$HARD_PATTERNS"

  # WARN tier: only inspect the (few) lines shaped like "<keyword> = <literal>",
  # then drop placeholders / env references.
  warnlines="$(printf '%s\n' "$cand" | grep -iE -- "$WARN_PATTERN" 2>/dev/null || true)"
  [ -n "$warnlines" ] || return 0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    lc="$(printf '%s' "$line" | tr '[:upper:]' '[:lower:]')"
    val="$(printf '%s' "$lc" | grep -oE -- '["'"'"'][^"'"'"']{12,}["'"'"']' | head -1)"
    [ -n "$val" ] || continue
    if ! printf '%s' "$val" | grep -qE -- "$PLACEHOLDER"; then
      tok="$(printf '%s' "$line" | grep -ioE -- "$WARN_PATTERN" | head -1)"
      echo "⚠️  WARN  $label  possible hard-coded secret  $(redact "$tok")"
      WARN_HITS=$((WARN_HITS + 1))
    fi
  done <<< "$warnlines"
}

# ---------------------------------------------------------------------------
# Mode: --paths (scan whole files; no git, no self-test). The test primitive.
# ---------------------------------------------------------------------------
if [ "${1:-}" = "--paths" ]; then
  shift
  for f in "$@"; do
    [ -f "$f" ] || continue
    is_scannable "$f" || continue
    scan_stream "$f" < "$f"
  done
else
  # -------------------------------------------------------------------------
  # Mode: default (git diff vs BASE). Self-test, then scan the slice.
  # -------------------------------------------------------------------------
  BASE="${1:-HEAD}"

  if [ -f "$SELFTEST" ]; then
    if ! bun test "$SELFTEST" >/dev/null 2>&1; then
      echo "❌ secret-scan self-test failed ($SELFTEST) - detectors are not trustworthy."
      echo "   Refusing to report GREEN. Fix the scanner before relying on the gate."
      exit 1
    fi
  fi

  CHANGED="$(bash "$ROOT/scripts/dev/loop-changed-files.sh" "$BASE")"
  UNTRACKED="$(git ls-files --others --exclude-standard 2>/dev/null | sort -u)"
  is_untracked() { printf '%s\n' "$UNTRACKED" | grep -qxF "$1"; }

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -f "$f" ] || continue
    is_scannable "$f" || continue
    if is_untracked "$f"; then
      # Brand-new file: every line is added content.
      scan_stream "$f" < "$f"
    else
      # Modified/staged file: only the added lines (drop the +++ header, strip +).
      # Process substitution (not a pipe) so scan_stream runs in THIS shell and
      # its HARD_HITS/WARN_HITS counters survive - a pipe would subshell them away.
      scan_stream "$f" < <(
        { git diff --unified=0 "$BASE" -- "$f" 2>/dev/null
          git diff --unified=0 --cached -- "$f" 2>/dev/null
        } | grep -E '^\+' | grep -vE '^\+\+\+' | sed 's/^\+//'
      )
    fi
  done <<< "$CHANGED"
fi

# ---------------------------------------------------------------------------
# Verdict.
# ---------------------------------------------------------------------------
echo ""
if [ "$HARD_HITS" -gt 0 ]; then
  echo "🛑 secret scan: $HARD_HITS credential(s) found in this slice's changes."
  echo "   This is a security STOP, not a fix-and-retry: rotate the exposed"
  echo "   credential, remove it from the code, and use a secret store / env var."
  echo "   If it is a genuine false positive, append 'pragma: allowlist secret'."
  exit 1
fi
if [ "$WARN_HITS" -gt 0 ]; then
  echo "⚠️  secret scan: $WARN_HITS possible secret(s) flagged for review (not a gate failure)."
fi
echo "✅ secret scan: no committed credentials in this slice."
exit 0
