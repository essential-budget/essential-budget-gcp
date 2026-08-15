#!/bin/bash
# wave-close.test.sh - the wave close must hold the lock, bump exactly once, and
# bump only when the wave shipped code. Each check is falsified: a check that
# cannot fail would let the version drift silently, which is how a deployed PWA
# stops updating.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FAILS=0
ok()  { echo "  ✅ $1"; }
bad() { echo "  ❌ $1"; FAILS=1; }
ver() { node -p "require('$1/apps/mobile/package.json').version"; }

# A scratch repository shaped like this one, so nothing here touches the real tree.
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
R="$TMP/repo"
mkdir -p "$R/apps/mobile/scripts" "$R/scripts/dev" "$R/.claude/skills/build-parallel/files" "$R/packages/shared"
cp "$ROOT/apps/mobile/scripts/increment-version.js" "$R/apps/mobile/scripts/"
cp "$ROOT/.claude/skills/build-parallel/files/gate-lock.mjs" "$R/.claude/skills/build-parallel/files/"
cp "$ROOT/scripts/dev/wave-close.sh" "$R/scripts/dev/"
echo '{"name":"m","version":"1.0.0"}' > "$R/apps/mobile/package.json"
# A stand-in gate that records that it ran, and whether it held the lock.
cat > "$R/scripts/dev/loop-gate.sh" <<'G'
#!/bin/bash
echo "ran" >> "$(dirname "$0")/../../gate-runs"
[ -n "${GATE_LOCK_ACTIVE:-}" ] && echo "locked" >> "$(dirname "$0")/../../gate-runs"
exit ${FAKE_GATE_EXIT:-0}
G
chmod +x "$R/scripts/dev/loop-gate.sh"
cd "$R" && git init -q && git config user.email t@t.t && git config user.name t
echo base > README.md && git add -A && git commit -qm base
BASE="$(git rev-parse HEAD)"

echo "1) a wave that shipped mobile code bumps exactly once"
: > "$R/gate-runs"
echo "x" > apps/mobile/src.ts && git add -A && git commit -qm "mobile change"
BEFORE="$(ver "$R")"
bash scripts/dev/wave-close.sh --wave 1 --base "$BASE" >/dev/null 2>&1
AFTER="$(ver "$R")"
[ "$BEFORE" != "$AFTER" ] && ok "version $BEFORE -> $AFTER" || bad "version did not bump for a wave that shipped mobile code"
[ "$(grep -c ran "$R/gate-runs")" = "1" ] && ok "the slow gate ran exactly once" || bad "slow gate ran $(grep -c ran "$R/gate-runs") times"
[ "$(grep -c locked "$R/gate-runs")" = "1" ] && ok "it ran under the lock" || bad "the slow gate ran WITHOUT the lock"

echo "2) a wave that shipped nothing does not bump"
: > "$R/gate-runs"
# Commit case 1's bump on its own, then a docs-only change. The wave under test
# must see ONLY the docs change plus the previous bump, and must not treat the
# bump as evidence that this wave shipped code.
git add -A && git commit -qm "bump from wave 1"
echo "y" > docs.md && git add -A && git commit -qm "docs only"
B2="$(git rev-parse HEAD~2)"
BEFORE="$(ver "$R")"
bash scripts/dev/wave-close.sh --wave 2 --base "$B2" >/dev/null 2>&1
[ "$BEFORE" = "$(ver "$R")" ] && ok "docs-only wave left the version alone" || bad "a docs-only wave bumped the version"

echo "3) the bump check can fail (falsification)"
# If the touched-path filter were broken, case 2 would have bumped. Prove the
# detector by shipping shared code, which must bump.
: > "$R/gate-runs"
B3="$(git rev-parse HEAD)"
mkdir -p packages/shared && echo "z" > packages/shared/x.ts && git add -A && git commit -qm "shared change"
BEFORE="$(ver "$R")"
bash scripts/dev/wave-close.sh --wave 3 --base "$B3" >/dev/null 2>&1
[ "$BEFORE" != "$(ver "$R")" ] && ok "a shared-code wave bumps too" || bad "shared code did not count as shipping"

echo "4) a failing slow gate fails the close"
: > "$R/gate-runs"
B4="$(git rev-parse HEAD)"
echo "w" > apps/mobile/other.ts && git add -A && git commit -qm "more mobile"
if FAKE_GATE_EXIT=1 bash scripts/dev/wave-close.sh --wave 4 --base "$B4" >/dev/null 2>&1; then
  bad "the close reported success while the slow gates failed"
else
  ok "a failing slow gate fails the close"
fi

echo "5) --no-bump is honoured"
: > "$R/gate-runs"
B5="$(git rev-parse HEAD)"
echo "v" > apps/mobile/third.ts && git add -A && git commit -qm "mobile again"
BEFORE="$(ver "$R")"
bash scripts/dev/wave-close.sh --wave 5 --base "$B5" --no-bump >/dev/null 2>&1
[ "$BEFORE" = "$(ver "$R")" ] && ok "--no-bump left the version alone" || bad "--no-bump bumped anyway"

echo ""
[ "$FAILS" = "0" ] && { echo "✅ wave-close: all checks passed"; exit 0; } || { echo "❌ wave-close: FAILED"; exit 1; }
