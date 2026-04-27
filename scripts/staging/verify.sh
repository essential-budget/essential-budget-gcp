#!/usr/bin/env bash
# Post-deploy verification for staging. Run after deploy-staging.yml
# completes successfully and SSL cert is ACTIVE.
#
# Checks:
#   1. /api/health via LB returns 200 + {"status":"ok"}
#   2. Cloud Run direct *.run.app URL is properly blocked by ingress
#      (INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER). Confirms parity with prod's
#      shape where direct URLs aren't part of the public path.
#   3. DB migrations table exists (proves migration job ran)
#   4. (Inferred) Redis reachable — Cloud Logging has no [Redis] connection
#      failures in the last 5 minutes. Note: this is INFERENCE, not a real
#      Redis ping. /api/health doesn't currently surface Redis state. To
#      tighten this check, add a Redis-aware admin endpoint and replace
#      this with a direct probe.
#   5. Auth audience check works: a request with no token returns 401
#   6. (Manual section, printed at end) Reminders for Firebase Auth flow
#      verification — that's UI-driven and requires a browser.
#
# Usage:
#   ./scripts/staging/verify.sh
#
# Exit code 0 if all checks pass, non-zero if any fail.

set -euo pipefail

PROJECT_ID="${STAGING_PROJECT_ID:-your-firebase-app-staging}"
REGION="${STAGING_REGION:-us-central1}"
API_HOSTNAME="${STAGING_API_HOSTNAME:-api-s.eb.app}"

PASS=0
FAIL=0

ok()   { printf '\033[0;32m✓\033[0m %s\n' "$*"; PASS=$((PASS + 1)); }
fail() { printf '\033[0;31m✗\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
info() { printf '\033[0;36mℹ\033[0m %s\n' "$*"; }

echo "==== Staging post-deploy verification ===="
echo "Project:  $PROJECT_ID"
echo "Region:   $REGION"
echo "Hostname: $API_HOSTNAME"
echo ""

# --- 1. /api/health via LB -------------------------------------------------
info "Check 1/5: /api/health via LB (https://$API_HOSTNAME/api/health)"
if BODY=$(curl -fsS --max-time 10 "https://$API_HOSTNAME/api/health" 2>&1); then
  if echo "$BODY" | grep -q '"status":"ok"'; then
    ok "LB health check: $BODY"
  else
    fail "LB returned 200 but body unexpected: $BODY"
  fi
else
  fail "LB health check failed (SSL not yet ACTIVE? curl exit: $?)"
fi
echo ""

# --- 2. Cloud Run direct URL is properly blocked by ingress ---------------
info "Check 2/5: Cloud Run *.run.app direct URL is blocked (ingress=LB-only)"
DIRECT=$(gcloud run services describe backend-staging \
  --region="$REGION" --project="$PROJECT_ID" \
  --format='value(status.url)' 2>/dev/null || echo "")
if [ -n "$DIRECT" ]; then
  # With INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER, requests from the public
  # internet should be rejected at the Cloud Run frontend with 404 (the
  # service is invisible from outside the LB path). If we instead get 200,
  # ingress is wrong — that's a security regression.
  STATUS=$(curl -fsS -o /dev/null -w "%{http_code}" --max-time 10 \
    "$DIRECT/api/health" 2>/dev/null || echo "000")
  case "$STATUS" in
    200)
      fail "Cloud Run direct URL is reachable from the internet (HTTP 200). Ingress is misconfigured — should be INTERNAL_LOAD_BALANCER. URL: $DIRECT"
      ;;
    404|403)
      ok "Cloud Run direct URL properly rejects internet traffic (HTTP $STATUS)"
      ;;
    *)
      info "Cloud Run direct URL returned HTTP $STATUS (any non-200 is acceptable; 404/403 expected)"
      PASS=$((PASS + 1))
      ;;
  esac
else
  fail "Could not read Cloud Run service URL"
fi
echo ""

# --- 3. Migrations table exists -------------------------------------------
info "Check 3/5: migrations table exists in my_eb_app_staging"
# The migrations table is created by migrate.ts on first run. Its presence
# proves the migration job successfully connected and ran.
MIGRATION_COUNT=$(gcloud sql connect staging-pg --user=postgres --quiet \
  --project="$PROJECT_ID" --database=my_eb_app_staging 2>/dev/null <<'SQL' \
  | grep -E '^\s*[0-9]+\s*$' | tr -d '[:space:]' || echo "0"
\\pset format unaligned
SELECT COUNT(*) FROM migrations;
SQL
)
if [ "${MIGRATION_COUNT:-0}" -gt 0 ]; then
  ok "migrations table has $MIGRATION_COUNT rows"
else
  fail "migrations table missing or empty (migrate job didn't run, or connect failed)"
fi
echo ""

# --- 4. Redis: no recent connection failures in Cloud Logging -------------
info "Check 4/5: no [Redis] connection-failure log entries in the last 5 minutes"
# Stronger than "API is up so Redis must be too" — actually queries Cloud
# Logging for Redis-error log lines from the staging Cloud Run service. If
# the runtime SA had the wrong Redis auth token or network access were
# blocked, the SSE init path would emit "Redis publisher error" or similar.
# Absence of such entries in the recent window is the closest we can get to
# a real Redis health check without adding a new admin endpoint.
REDIS_ERR_COUNT=$(gcloud logging read \
  "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"backend-staging\" AND (textPayload:\"Redis\" OR jsonPayload.message:\"Redis\") AND severity>=ERROR" \
  --project="$PROJECT_ID" --freshness=5m --limit=10 \
  --format='value(timestamp)' 2>/dev/null | wc -l | tr -d '[:space:]')

if [ "$REDIS_ERR_COUNT" -eq 0 ]; then
  ok "No Redis errors in last 5 min (inference, not a direct ping)"
else
  fail "Found $REDIS_ERR_COUNT Redis-related error log entries in the last 5 min — investigate"
fi
echo ""

# --- 5. Unauthenticated request returns 401 -------------------------------
info "Check 5/5: unauthenticated /api/budgets returns 401"
STATUS=$(curl -fsS -o /dev/null -w "%{http_code}" --max-time 10 \
  "https://$API_HOSTNAME/api/budgets" 2>/dev/null || echo "000")
if [ "$STATUS" = "401" ]; then
  ok "Unauthenticated request properly rejected (HTTP 401)"
elif [ "$STATUS" = "000" ]; then
  fail "Could not reach LB hostname (SSL not ready?)"
else
  fail "Expected 401 from /api/budgets, got HTTP $STATUS"
fi
echo ""

# --- Manual checks --------------------------------------------------------
cat <<'MANUAL'
==== Manual checks (require a browser) ====

These can't be automated easily — confirm by hand:

  [ ] Open https://s.eb.app in a browser
  [ ] Sign up a test user (use email like test-$(date +%s)@example.com)
  [ ] Confirm the user appears in STAGING Firebase Auth:
        https://console.firebase.google.com/project/your-firebase-app-staging/authentication/users
  [ ] Confirm the user does NOT appear in PROD Firebase Auth:
        https://console.firebase.google.com/project/your-firebase-app/authentication/users
        ↑ if this user shows up here, FIREBASE_PROJECT_ID is misconfigured;
          investigate immediately.
  [ ] (If testing HTTP/2): verify protocol with
        curl --http2 -sI https://api-s.eb.app/api/health
        Look for "HTTP/2 200" in the response status line.

MANUAL

# --- Summary --------------------------------------------------------------
echo "==== Summary ===="
echo "  Passed: $PASS"
echo "  Failed: $FAIL"
echo ""
if [ "$FAIL" -eq 0 ]; then
  printf '\033[0;32mAll automated checks passed.\033[0m Complete the manual checks above.\n'
  exit 0
else
  printf '\033[0;31m%d check(s) failed.\033[0m See output above for details.\n' "$FAIL"
  exit 1
fi
