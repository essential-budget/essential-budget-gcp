# Values exported for the ephemeral module to consume via `terraform_remote_state`.

output "staging_project_id" {
  value       = var.staging_project_id
  description = "Staging GCP project ID"
}

output "region" {
  value       = var.region
  description = "Region for all resources"
}

output "static_ip_address" {
  value       = google_compute_global_address.staging_lb.address
  description = "Static IP for DNS A records (api-s.eb.app → this IP)"
}

output "static_ip_self_link" {
  value       = google_compute_global_address.staging_lb.self_link
  description = "Self-link for the ephemeral forwarding rule to attach"
}

output "runtime_sa_email" {
  value       = google_service_account.backend_runtime.email
  description = "Runtime SA email — used by Cloud Run service + db-migrate-staging job"
}

output "bootstrap_sa_email" {
  value       = google_service_account.db_bootstrap.email
  description = "Bootstrap SA email — used by db-bootstrap-staging Cloud Run Job ONLY"
}

output "deploy_sa_email" {
  value       = google_service_account.deploy.email
  description = "Deploy SA email — referenced in CI workflows"
}

output "artifact_registry_repository" {
  value       = google_artifact_registry_repository.backend.name
  description = "Artifact Registry repo path for backend image pushes"
}

output "secret_ids" {
  value       = { for name, secret in google_secret_manager_secret.staging : name => secret.id }
  description = "Map of secret name → secret resource ID, for ephemeral Cloud Run --update-secrets"
}

output "api_hostname" {
  value       = var.api_hostname
  description = "API hostname (DNS A record points here, ephemeral SSL cert validates against it)"
}

output "frontend_hostname" {
  value       = var.frontend_hostname
  description = "Frontend hostname (Firebase Hosting custom domain)"
}
