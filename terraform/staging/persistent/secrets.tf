# Secret Manager containers. Values are populated manually via `gcloud
# secrets versions add` (see staging-runbook.md "Phase 1.6 Populate
# secrets"). Persistent so values aren't re-pasted every cycle.
#
# Note: secret names are NOT prefixed with STAGING_. The previous design's
# STAGING_-prefix convention existed because secrets were shared with prod's
# Secret Manager. Here, the entire Secret Manager is in the staging project,
# so naming matches prod's: PADDLE_API_KEY, GEMINI_API_KEY, etc.

resource "google_secret_manager_secret" "staging" {
  for_each = toset(var.secret_names)

  secret_id = each.key

  replication {
    auto {}
  }

  labels = {
    environment = "staging"
    managed_by  = "terraform"
  }
}

# A placeholder version is created with the literal "PLACEHOLDER" so the
# secret has at least one version (Cloud Run --update-secrets requires
# this). Real values are added manually via `gcloud secrets versions add`.
resource "google_secret_manager_secret_version" "staging_placeholder" {
  for_each = toset(var.secret_names)

  secret      = google_secret_manager_secret.staging[each.key].id
  secret_data = "PLACEHOLDER"

  # Once the operator adds a real version manually, Terraform should NOT
  # overwrite it on subsequent applies. Lifecycle ignore_changes handles
  # this: changes to secret_data outside Terraform are accepted.
  lifecycle {
    ignore_changes = [secret_data, enabled]
  }
}
