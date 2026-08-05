#!/usr/bin/env bash
# Verify every in-scope page under docs/user-documentation/ has either a
# <!-- SCREENSHOT: ... --> placeholder comment or a rendered ![...](./screenshots/...) image.
#
# Convention is documented in docs/user-documentation/CLAUDE.md (Screenshot insertion points).
# Run locally with: bash scripts/docs/check-screenshot-coverage.sh

set -euo pipefail

# Resolve repo root from this script's location, so it works from any cwd.
cd "$(dirname "$0")/../.."

DOCS_DIR="docs/user-documentation"

# Files exempt from the check.
#   - CLAUDE.md, index.md, screenshots/README.md, screenshots/CAPTURE-AUDIT.md: not user docs
#     (excluded from the eb.app build or developer-facing).
#   - glossary.md, concepts.md, accessibility.md, subscription.md: short conceptual or reference
#     pages where prose alone is the unit of completion. Add to this list deliberately, not by
#     reflex; if a page would benefit from screenshots, add comments instead of allowlisting.
#   - receipt-based-budgeting.md: owner-approved "Coming soon" stub; no shipped UI to capture.
#     Remove from this list when the feature launches and the page gets full documentation.
ALLOWLIST=(
  "CLAUDE.md"
  "index.md"
  "screenshots/README.md"
  "screenshots/CAPTURE-AUDIT.md"
  "glossary.md"
  "concepts.md"
  "accessibility.md"
  "subscription.md"
  "receipt-based-budgeting.md"
)

is_allowlisted() {
  local rel="$1"
  for allowed in "${ALLOWLIST[@]}"; do
    [ "$rel" = "$allowed" ] && return 0
  done
  return 1
}

violations=()
checked=0

while IFS= read -r -d '' file; do
  rel="${file#"$DOCS_DIR"/}"
  if is_allowlisted "$rel"; then
    continue
  fi
  checked=$((checked + 1))
  if ! grep -qE '<!-- SCREENSHOT:|!\[[^]]*\]\(\./screenshots/' "$file"; then
    violations+=("$rel")
  fi
done < <(find "$DOCS_DIR" -name '*.md' -print0)

if [ "${#violations[@]}" -gt 0 ]; then
  echo "Error: ${#violations[@]} of $checked checked user-documentation pages have neither <!-- SCREENSHOT: --> placeholder comments nor screenshot images:"
  printf '  - %s/%s\n' "$DOCS_DIR" "${violations[@]}"
  echo
  echo "Add <!-- SCREENSHOT: <description> --> comments at paragraph breaks where a screenshot would help the reader."
  echo "See $DOCS_DIR/CLAUDE.md (Screenshot insertion points) for the convention."
  exit 1
fi

echo "Screenshot coverage OK ($checked pages checked, ${#ALLOWLIST[@]} allowlisted)."
