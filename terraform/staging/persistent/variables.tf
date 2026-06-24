variable "staging_project_id" {
  description = "GCP project ID for staging. Created manually via Firebase console (one-time)."
  type        = string
  default     = "your-firebase-app-staging"
}

variable "prod_project_id" {
  description = "GCP project ID for production. Used only for cross-project IAM lookups (none for now)."
  type        = string
  default     = "your-firebase-app"
}

variable "prod_project_number" {
  description = "Numeric project number for prod. Used in WIF principal strings."
  type        = string
  default     = "000000000000"
}

variable "region" {
  description = "Default region for all resources."
  type        = string
  default     = "us-central1"
}

variable "github_repo" {
  description = "GitHub repository in <owner>/<repo> form. Used by WIF binding."
  type        = string
  # Set in terraform.tfvars
}

variable "wif_pool_id" {
  description = "Existing Workload Identity pool ID in the prod project. Reused rather than creating a new one."
  type        = string
  default     = "github-actions-pool"
}

variable "frontend_hostname" {
  description = "Frontend hostname (Firebase Hosting). Used for outputs/labels only."
  type        = string
  default     = "s.eb.app"
}

variable "api_hostname" {
  description = "API hostname routed through the staging LB to backend-staging Cloud Run."
  type        = string
  default     = "api-s.eb.app"
}

variable "secret_names" {
  description = "Secret Manager secret names to create in the persistent layer (values populated manually). REDIS_AUTH_TOKEN is intentionally absent — Memorystore generates a fresh auth string each cycle, and the ephemeral module reads it directly from google_redis_instance.staging.auth_string into the Cloud Run env. POSTGRES_PASSWORD_EPHEMERAL is per-cycle and lives in the ephemeral module."
  type        = list(string)
  default = [
    "PADDLE_API_KEY",
    "PADDLE_WEBHOOK_SECRET",
    "GEMINI_API_KEY",
    "CRON_AUTH_TOKEN",
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
    "PLAID_ENCRYPTION_KEY",
    "RECEIPT_CONTRIBUTOR_KEY_SECRET", # Plan 2.5 community-price contributor HMAC salt; wired into the service env and read by the receipt-price-contribution/rollup cron jobs.
  ]
}
