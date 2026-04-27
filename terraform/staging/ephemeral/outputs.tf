output "api_url" {
  value       = "https://${data.terraform_remote_state.persistent.outputs.api_hostname}"
  description = "Public API URL once the SSL cert is ACTIVE (15-60 min after first apply)"
}

output "ssl_cert_status_command" {
  value       = "gcloud compute ssl-certificates describe ${google_compute_managed_ssl_certificate.staging.name} --global --project=${local.staging_project} --format='value(managed.status,managed.domainStatus)'"
  description = "Run this to check SSL provisioning progress"
}

output "cloud_run_direct_url" {
  value       = google_cloud_run_v2_service.backend.uri
  description = "Cloud Run-provided URL — usable immediately, bypasses LB and SSL provisioning wait"
}

output "cloudsql_connection_name" {
  value       = google_sql_database_instance.staging.connection_name
  description = "For Cloud SQL Auth Proxy connections (staging DB only)"
}

output "redis_host" {
  value       = google_redis_instance.staging.host
  description = "Memorystore Redis private IP. Cloud Run reaches via Direct VPC Egress."
}
