# Cloud Scheduler triggers for the backend /cron/* maintenance jobs.
#
# SCOPE: this module stands up a temporary staging/test environment and is NEVER
# applied to production. Production's scheduler jobs are created out-of-band via
# gcloud (prod is not Terraform-managed). The authoritative per-job list and
# detail live in
# docs/core-platform/deployment/backend-deployment/cloud-scheduler.md; this file
# mirrors that set so a test environment exercises the same cron behavior.
#
# Each job hits the live service's /cron/<endpoint> with the shared X-Cron-Auth
# header, the same pattern prod uses. `register-app-version` is intentionally
# absent: it is a CI/CD deploy hook (called by deploy-mobile.yml), not a
# scheduled job.
#
# Ordering note: receipt-price-rollup reads what receipt-price-contribution
# stages; it runs 30 minutes later by schedule (07:00 vs 06:30). Cloud Scheduler
# has no cross-job dependency primitive, so the offset is the contract.
#
# Prerequisite: RECEIPT_CONTRIBUTOR_KEY_SECRET must hold a real value in Secret
# Manager (declared in the persistent module's secret_names and wired into the
# service env), or the receipt-price jobs throw on every run.

# The shared cron auth token, checked by the /cron middleware (X-Cron-Auth).
# Reading the value pulls it into Terraform state, which is acceptable for this
# token (the manually-created prod cron jobs use the same header value).
data "google_secret_manager_secret_version" "cron_auth_token" {
  secret  = "CRON_AUTH_TOKEN"
  project = local.staging_project
}

locals {
  api_base_url = "https://${data.terraform_remote_state.persistent.outputs.api_hostname}"

  # Created paused because they are currently broken in prod (verified by manual
  # trigger 2026-06-29); they would fail identically here. Unpause per-env only
  # after the fixes land:
  #   - plaid-partition-management: runs as db_app but partition DDL needs db_owner
  #
  # paddle-reconciliation was removed from this list on 2026-08-09: its
  # "Invalid timestamp as a query parameter" bug (D-060) is fixed, the query is
  # pinned against the real SDK's wire output, and the job now also carries the
  # subscription recovery sweep (D-059), which is worth exercising in staging.
  cron_jobs_paused = [
    "plaid-partition-management",
  ]

  # name => { method, path, schedule, description }. Mirrors the prod job set.
  cron_jobs = {
    "delete-inactive-accounts"            = { method = "DELETE", path = "inactive-accounts", schedule = "0 2 * * *", description = "Delete accounts inactive 12+ months (30-day grace)." }
    "delete-ai-metadata"                  = { method = "DELETE", path = "ai-metadata", schedule = "0 3 * * *", description = "Delete AI usage metadata older than 30 days." }
    "sync-google-fonts"                   = { method = "POST", path = "sync-google-fonts", schedule = "0 6 * * *", description = "Sync Google Fonts cache for font-name validation." }
    "zip-code-sync"                       = { method = "POST", path = "zip-code-sync", schedule = "30 2 1 * *", description = "Refresh the US ZIP -> city/state lookup for Community Prices (monthly)." }
    "receipt-parse-reaper"                = { method = "POST", path = "receipt-parse-reaper", schedule = "*/5 * * * *", description = "Flip receipts stuck in parsing past timeout to failed." }
    "storage-deletion-drain"              = { method = "POST", path = "storage-deletion-drain", schedule = "*/5 * * * *", description = "Drain the pending_storage_deletions outbox (no-permanent-orphans guarantee)." }
    "receipt-orphan-sweep"                = { method = "POST", path = "receipt-orphan-sweep", schedule = "0 4 * * 0", description = "Weekly: delete Storage objects whose receipt row no longer exists." }
    "receipt-price-contribution"          = { method = "POST", path = "receipt-price-contribution", schedule = "30 6 * * *", description = "Stage opted-in receipt line items into the community price pool (Plan 2.5)." }
    "receipt-price-rollup"                = { method = "POST", path = "receipt-price-rollup", schedule = "0 7 * * *", description = "Aggregate staged price facts into k-anonymized rollups (Plan 2.5); runs after contribution." }
    "receipt-price-contribution-backstop" = { method = "POST", path = "receipt-price-contribution-backstop", schedule = "0 8 * * 0", description = "Weekly: drop community-price facts whose contributor account no longer exists (Plan 2.5)." }
    "paddle-reconciliation"               = { method = "POST", path = "paddle-reconciliation", schedule = "30 * * * *", description = "Hourly Paddle recovery: replay missed transactions + re-verify a rotating page of subscriptions." }
    "plaid-partition-management"          = { method = "POST", path = "plaid-partition-management", schedule = "0 3 1 * *", description = "BROKEN (db_app not owner): monthly plaid_synced_transactions partition lifecycle." }
    "stats-hourly"                        = { method = "POST", path = "stats-hourly", schedule = "5 * * * *", description = "Aggregate audit_logs into stats_aggregates and manage partitions." }
    "stats-daily"                         = { method = "POST", path = "stats-daily", schedule = "15 0 * * *", description = "Roll hourly stats to daily; clean old hourly records." }
    "stats-weekly"                        = { method = "POST", path = "stats-weekly", schedule = "0 1 * * 1", description = "Roll daily stats to weekly; clean old daily records." }
    "stats-monthly"                       = { method = "POST", path = "stats-monthly", schedule = "0 2 1 * *", description = "Roll daily stats to monthly; finalize MAU/MAB." }
    "delete-transaction-hashes"           = { method = "DELETE", path = "transaction-hashes", schedule = "0 4 * * *", description = "Delete transaction hashes older than 90 days." }
    "delete-revoked-resources"            = { method = "DELETE", path = "revoked-resources", schedule = "0 5 * * *", description = "Delete revoked themes/icon sets unreferenced 30+ days." }
    "delete-frontend-errors"              = { method = "DELETE", path = "frontend-errors", schedule = "30 3 * * *", description = "Delete frontend error logs older than 90 days." }
    "delete-stats-aggregates"             = { method = "DELETE", path = "stats-aggregates", schedule = "0 4 * * *", description = "Delete old stats aggregates (7d hourly, 90d daily, 1y weekly)." }
    "delete-budget-creation-log"          = { method = "DELETE", path = "budget-creation-log", schedule = "30 1 * * *", description = "Delete budget-creation-log entries older than 2 months." }
    "cleanup-job-logs"                    = { method = "POST", path = "cleanup-job-logs", schedule = "0 1 * * *", description = "Clean up old job_execution_log rows." }
    "bill-due-digests"                    = { method = "POST", path = "bill-due-digests", schedule = "10 * * * *", description = "Hourly: create bill-due notifications per timezone cohort." }
    "receipt-recap-announce"              = { method = "POST", path = "receipt-recap-announce", schedule = "0 17 2 1 *", description = "Annual (Jan 2): create opt-in year-recap notifications." }
  }
}

resource "google_cloud_scheduler_job" "cron" {
  for_each = local.cron_jobs

  name        = each.key
  project     = local.staging_project
  region      = local.region
  schedule    = each.value.schedule
  time_zone   = "UTC"
  description = each.value.description
  paused      = contains(local.cron_jobs_paused, each.key)

  http_target {
    uri         = "${local.api_base_url}/cron/${each.value.path}"
    http_method = each.value.method
    headers = {
      "X-Cron-Auth" = data.google_secret_manager_secret_version.cron_auth_token.secret_data
    }
  }

  retry_config {
    retry_count = 1
  }
}
