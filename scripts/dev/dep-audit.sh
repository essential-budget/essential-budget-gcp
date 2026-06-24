#!/bin/bash
#
# dep-audit.sh - when a slice changes a dependency manifest, surface known
# vulnerability advisories so an unattended loop cannot silently pull in (or
# merge) a vulnerable dependency.
#
# WARN-ONLY, on purpose. It NEVER fails the gate: the dependency tree already
# carries advisories that predate any one slice, so a hard fail would block
# every slice that touches deps and the leg would get ripped out. Its job is to
# put the advisory count in front of the checker agent and the human status
# feed at the moment deps change, not to be a blanket vulnerability gate (the
# CI image scan - Trivy - is the deploy-time backstop for that).
#
# It only does anything when a manifest actually changed, so on the vast
# majority of slices it is a no-op.
#
# PACKAGE-MANAGER SEAM: AUDIT_CMD is the single line to change when lifting this
# into a non-bun project, e.g.  AUDIT_CMD=(npm audit --audit-level=high)
#                                AUDIT_CMD=(pnpm audit --audit-level high)
#                                AUDIT_CMD=(yarn npm audit --severity high)
#
# Usage: dep-audit.sh [BASE]      (BASE defaults to HEAD)
# Exit:  always 0 - this is advisory, not a gate.

set -uo pipefail
export PATH="$HOME/.bun/bin:$PATH"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 0

BASE="${1:-HEAD}"
AUDIT_CMD=(bun audit --audit-level=high)   # <-- package-manager seam (see header)

CHANGED="$(bash "$ROOT/scripts/dev/loop-changed-files.sh" "$BASE")"
MANIFESTS="$(printf '%s\n' "$CHANGED" \
  | grep -E '(^|/)(package\.json|bun\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$' || true)"

if [ -z "$MANIFESTS" ]; then
  echo "no dependency manifest changed in this slice - audit skipped"
  exit 0
fi

echo "dependency manifest changed:"
printf '%s\n' "$MANIFESTS" | sed 's/^/   /'

OUT="$("${AUDIT_CMD[@]}" 2>&1)" || true

# A successful audit always prints a count line ("N vulnerabilities" or
# "No vulnerabilities"). Its absence means the audit could not run - most often
# offline (the same dropped-network condition that can strand an overnight run).
# That is not a gate failure here.
if ! printf '%s' "$OUT" | grep -qiE 'vulnerabilit|no known|found 0'; then
  echo "⚠️  dependency audit could not run (offline, or registry unreachable)."
  echo "    Not a gate failure. Re-run 'bun audit' when back online."
  exit 0
fi

SUMMARY="$(printf '%s\n' "$OUT" | grep -iE '[0-9]+ vulnerabilit' | tail -1)"
if [ -n "$SUMMARY" ]; then
  echo "⚠️  high/critical advisories present: ${SUMMARY# }"
  echo "    This is the whole tree, not only this slice - confirm your dependency"
  echo "    change does not ADD a new high/critical advisory. Detail: 'bun audit'."
else
  echo "✅ no high/critical advisories reported for the current tree."
fi
exit 0
