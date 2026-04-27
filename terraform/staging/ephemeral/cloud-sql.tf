# Per-cycle Cloud SQL: instance, database, IAM SA user, role grants.
#
# Tier matches prod (db-custom-1-3840) for parity. Cost: ~$50/month always-on,
# prorated to ~$7 per 4-day cycle.

# Random password for the postgres superuser. Used by the bootstrap job
# (cloud-run.tf) to create db_owner and db_app roles that existing migrations
# expect to exist. Stored in Terraform state (encrypted at rest by GCS) and
# made available to Cloud Run via Secret Manager.
resource "random_password" "postgres" {
  length  = 32
  special = false # avoid shell-escaping headaches in env vars
}

resource "google_sql_database_instance" "staging" {
  name             = "staging-pg"
  database_version = "POSTGRES_18"
  region           = data.terraform_remote_state.persistent.outputs.region

  # Required to be deletable on destroy. Default is true (protected).
  deletion_protection = false

  settings {
    tier      = var.cloud_sql_tier
    edition   = "ENTERPRISE"
    disk_size = 10 # GB. Tune if migrations + test data outgrow.
    disk_type = "PD_SSD"

    backup_configuration {
      enabled = false # Staging is ephemeral; backups don't survive teardown anyway.
    }

    ip_configuration {
      ipv4_enabled = true
      # No authorized networks — connect via Cloud SQL Auth Proxy / Unix socket.
    }

    database_flags {
      name  = "cloudsql.iam_authentication"
      value = "on"
    }

    insights_config {
      query_insights_enabled = true
    }

    user_labels = {
      environment = "staging"
      managed_by  = "terraform"
    }
  }
}

resource "google_sql_database" "staging" {
  name     = "my_eb_app_staging"
  instance = google_sql_database_instance.staging.name

  # When the instance is deleted, the database goes with it. No explicit
  # deletion_policy needed.
}

# Set the postgres superuser password. Cloud SQL creates the postgres user
# automatically; google_sql_user with type BUILT_IN updates the password.
resource "google_sql_user" "postgres" {
  name     = "postgres"
  instance = google_sql_database_instance.staging.name
  password = random_password.postgres.result
  type     = "BUILT_IN"
}

# Per-cycle Secret Manager secret holding the postgres password. Created and
# destroyed with the cycle. The bootstrap Cloud Run Job reads this to connect
# as postgres for role creation. Lives in the staging project's Secret
# Manager (separate from the persistent secrets, which are real values
# populated manually).
resource "google_secret_manager_secret" "postgres_password" {
  secret_id = "POSTGRES_PASSWORD_EPHEMERAL"

  replication {
    auto {}
  }

  labels = {
    environment = "staging"
    managed_by  = "terraform"
    lifecycle   = "ephemeral"
  }
}

resource "google_secret_manager_secret_version" "postgres_password" {
  secret      = google_secret_manager_secret.postgres_password.id
  secret_data = random_password.postgres.result
}

# Grant ONLY the dedicated bootstrap SA access to read this per-cycle
# secret. The runtime SA — which runs the backend service AND the migration
# job — does not have access. This keeps the postgres superuser password
# off the runtime path.
resource "google_secret_manager_secret_iam_member" "postgres_password_bootstrap_access" {
  secret_id = google_secret_manager_secret.postgres_password.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${data.terraform_remote_state.persistent.outputs.bootstrap_sa_email}"
}

# Register the runtime SA as a Cloud SQL IAM database user. The truncated
# form (without .gserviceaccount.com) is what Cloud SQL expects per
# https://cloud.google.com/sql/docs/postgres/add-manage-iam-users.
resource "google_sql_user" "runtime" {
  name     = trimsuffix(data.terraform_remote_state.persistent.outputs.runtime_sa_email, ".gserviceaccount.com")
  instance = google_sql_database_instance.staging.name
  type     = "CLOUD_IAM_SERVICE_ACCOUNT"
}

# Postgres role + grants are NOT managed via Terraform. They run inside the
# database via the migration job on first deploy, since the SQL provider
# requires a connection string and we don't want to expose Cloud SQL to
# Terraform's network. The migration runner in apps/backend/src/db/migrate.ts
# handles role creation + grants idempotently — see the bootstrap migration.
#
# (Alternative: cloudfoundation/sql-postgresql-grant Terraform module. Defer
# unless we need declarative role management.)
