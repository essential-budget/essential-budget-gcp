# Cloud Scheduler triggers for the receipt community-price pipeline (Plan 2.5).
#
# These hit the live service's /cron/* endpoints with the shared X-Cron-Auth
# header, the same pattern the other cron jobs use (those are still created
# manually via gcloud; see
# docs/core-platform/deployment/backend-deployment/cloud-scheduler.md). This is
# the first scheduler resource managed in Terraform; the rest will move here
# when the Cloud Run Jobs migration (docs/plans/CLOUD_RUN_JOBS_MIGRATION.md)
# lands.
#
# ORDER MATTERS: the rollup reads what the contribution job stages, so it runs
# after it (the contribution job self-limits to ~120s per run and may report
# hasMore).
#
# Prerequisite: RECEIPT_CONTRIBUTOR_KEY_SECRET must hold a real value in Secret
# Manager (declared in the persistent module's secret_names and wired into the
# service env), or both jobs throw on every run (resolveContributorSecret).

# The shared cron auth token, checked by the /cron middleware (X-Cron-Auth).
# Reading the value pulls it into Terraform state, which is acceptable for this
# token (the manually-created cron jobs use the same header value); the future
# Cloud Run Jobs migration replaces header auth with OIDC.
data "google_secret_manager_secret_version" "cron_auth_token" {
  secret  = "CRON_AUTH_TOKEN"
  project = local.staging_project
}

locals {
  api_base_url = "https://${data.terraform_remote_state.persistent.outputs.api_hostname}"
}

resource "google_cloud_scheduler_job" "receipt_price_contribution" {
  name        = "receipt-price-contribution"
  project     = local.staging_project
  region      = local.region
  schedule    = "30 6 * * *"
  time_zone   = "UTC"
  description = "Stage eligible receipt line items into the community price pool and sweep revoked contributors (Plan 2.5)."

  http_target {
    uri         = "${local.api_base_url}/cron/receipt-price-contribution"
    http_method = "POST"
    headers = {
      "X-Cron-Auth" = data.google_secret_manager_secret_version.cron_auth_token.secret_data
    }
  }

  retry_config {
    retry_count = 1
  }
}

resource "google_cloud_scheduler_job" "receipt_price_rollup" {
  name        = "receipt-price-rollup"
  project     = local.staging_project
  region      = local.region
  schedule    = "0 7 * * *"
  time_zone   = "UTC"
  description = "Aggregate staged receipt price facts into the k-anonymized public rollups (Plan 2.5). Runs after the contribution job."

  # Document the ordering dependency: rollup must run after contribution.
  depends_on = [google_cloud_scheduler_job.receipt_price_contribution]

  http_target {
    uri         = "${local.api_base_url}/cron/receipt-price-rollup"
    http_method = "POST"
    headers = {
      "X-Cron-Auth" = data.google_secret_manager_secret_version.cron_auth_token.secret_data
    }
  }

  retry_config {
    retry_count = 1
  }
}
