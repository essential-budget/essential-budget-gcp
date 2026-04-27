# Workload Identity Federation: bind the deploy SA so GitHub Actions can
# impersonate it without long-lived JSON keys.
#
# Reuses the EXISTING prod project's WIF pool (`github-actions-pool`) rather
# than creating a new one. Adding a separate pool would be cleaner isolation
# but is overkill — the principal binding is what gates which workflows can
# impersonate which SA, not the pool itself.
#
# This means deploy-staging SA lives in the staging project but its WIF
# binding references the prod project's pool. Cross-project WIF bindings
# are supported.

resource "google_service_account_iam_member" "deploy_wif" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/projects/${var.prod_project_number}/locations/global/workloadIdentityPools/${var.wif_pool_id}/attribute.repository/${var.github_repo}"

  # NOTE: this scopes by REPOSITORY only — any ref in the repo can
  # impersonate. The deploy SA's permissions are limited to the staging
  # project, so the blast radius is "anyone with repo write access can
  # spin up/down or deploy staging." Acceptable for a staging environment.
  # Tightening to a specific branch would require the WIF provider to map
  # `attribute.ref` from the OIDC token; not done here.
}
