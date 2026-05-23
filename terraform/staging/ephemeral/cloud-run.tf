# Cloud Run backend + bootstrap + migration jobs. All deploy to the staging
# project, pull from the persistent Artifact Registry, and authenticate via
# the persistent runtime SA.
#
# Image tag controlled by var.image_tag (default "latest"). CI runs
# `terraform apply -var image_tag=$GITHUB_SHA` to pin per-deploy.

locals {
  region          = data.terraform_remote_state.persistent.outputs.region
  staging_project = data.terraform_remote_state.persistent.outputs.staging_project_id
  runtime_sa      = data.terraform_remote_state.persistent.outputs.runtime_sa_email
  bootstrap_sa    = data.terraform_remote_state.persistent.outputs.bootstrap_sa_email

  image_url = "${local.region}-docker.pkg.dev/${local.staging_project}/backend/backend-staging:${var.image_tag}"

  # Cloud SQL connection: Unix socket via /cloudsql.
  cloudsql_connection_name = google_sql_database_instance.staging.connection_name

  # Truncated runtime SA name as Postgres expects (no .gserviceaccount.com).
  runtime_sa_pg = trimsuffix(local.runtime_sa, ".gserviceaccount.com")

  # Runtime DATABASE_URL: connects as the IAM SA (no password — IAM auth via
  # Cloud SQL Auth Proxy / Unix socket).
  database_url = "postgresql://${local.runtime_sa_pg}@/my_eb_app_staging?host=/cloudsql/${local.cloudsql_connection_name}"

  # Postgres Unix socket directory inside the Cloud Run container. The Cloud
  # SQL volume_mounts entry mounts /cloudsql; the connection-name-named
  # subdirectory contains the Unix socket files.
  postgres_host = "/cloudsql/${local.cloudsql_connection_name}"

  # Per-environment env vars. Mirrors backend.env.yaml in shape; differs only
  # in values. Secret refs come from persistent module outputs.
  staging_env = {
    NODE_ENV                = "production" # code paths take prod-shaped branches
    ENVIRONMENT             = "staging"    # gates outbound side-effects in app code
    FRONTEND_URL            = "https://${data.terraform_remote_state.persistent.outputs.frontend_hostname}"
    ALLOWED_ORIGINS         = "https://${data.terraform_remote_state.persistent.outputs.frontend_hostname}"
    FIREBASE_PROJECT_ID     = local.staging_project
    FIREBASE_STORAGE_BUCKET = "${local.staging_project}.firebasestorage.app"
    GCP_PROJECT_ID          = local.staging_project # Imagen (Vertex AI) bills the staging project; text gen bills the Gemini Developer API account via GEMINI_API_KEY
    DATABASE_URL            = local.database_url
    DB_POOL_SIZE            = "10"
    REDIS_HOST              = google_redis_instance.staging.host
    REDIS_PORT              = tostring(google_redis_instance.staging.port)
    # REDIS_AUTH_TOKEN is sourced from the auth string Memorystore generates
    # at instance creation time (see redis.tf). NOT from the persistent
    # Secret Manager — that secret was removed because per-cycle Memorystore
    # generates a fresh token each cycle.
    REDIS_AUTH_TOKEN        = google_redis_instance.staging.auth_string
    CLOUD_RUN_REGION        = local.region
    PLAID_ENV               = "sandbox"
    PADDLE_ENVIRONMENT      = "sandbox"
    GEMINI_MODEL_MINIMAL    = "gemini-3.5-flash"
    GEMINI_MODEL_LOW        = "gemini-3.5-flash"
    GEMINI_MODEL_MEDIUM     = "gemini-3.5-flash"
    GEMINI_MODEL_HIGH       = "gemini-3.5-flash"
    AI_LOG_LEVEL            = "info"
    AI_MONTHLY_TOKEN_LIMIT  = "1000000"
    ENABLE_TRACING          = "true"
    ENABLE_CLOUD_VISION     = "true"
    DEV_BYPASS_SUBSCRIPTION = "false"

    # When var.use_http2 = true, the Cloud Run service port is named "h2c"
    # and the LB backend service speaks HTTP/2 to it. The backend container
    # must ALSO switch its listener to node:http2.createServer (via
    # @hono/node-server) — apps/backend/src/index.ts gates that on USE_HTTP2.
    # Setting "1" here when var.use_http2=true keeps the three sides
    # (LB protocol, Cloud Run port name, container listener) in sync.
    USE_HTTP2 = var.use_http2 ? "1" : "0"
  }
}

resource "google_cloud_run_v2_service" "backend" {
  name     = "backend-staging"
  location = local.region

  deletion_protection = false

  # LB-only ingress — direct *.run.app URL is unreachable from the internet.
  # All traffic must come through the staging LB, which means it's gated by
  # the staging Cloud Armor rate-limit policy and the staging SSL cert.
  # Configurable via var.cloud_run_ingress for first-cycle debugging or
  # HTTP/2 testing scenarios where you want direct access.
  ingress = var.cloud_run_ingress

  template {
    service_account = local.runtime_sa

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = var.max_instances
    }

    timeout = "3600s"

    containers {
      image = local.image_url

      ports {
        container_port = 8080
        name           = var.use_http2 ? "h2c" : "http1"
      }

      resources {
        cpu_idle          = true # equivalent to --cpu-throttling
        startup_cpu_boost = true # equivalent to --cpu-boost
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }

      # Cloud SQL Unix socket mount — required for the DATABASE_URL's
      # host=/cloudsql/... to actually resolve. Cloud Run v2 requires this
      # explicit volume_mounts entry on the container; a `volumes` block at
      # the template level alone is not enough.
      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      startup_probe {
        http_get {
          path = "/api/health"
          port = 8080
        }
        initial_delay_seconds = 0
        period_seconds        = 5
        failure_threshold     = 12
        timeout_seconds       = 3
      }

      liveness_probe {
        http_get {
          path = "/api/health"
          port = 8080
        }
        initial_delay_seconds = 30
        period_seconds        = 30
        failure_threshold     = 3
        timeout_seconds       = 3
      }

      # Plain env vars
      dynamic "env" {
        for_each = local.staging_env
        content {
          name  = env.key
          value = env.value
        }
      }

      # Secret-sourced env vars from the persistent module
      dynamic "env" {
        for_each = data.terraform_remote_state.persistent.outputs.secret_ids
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.key
              version = "latest"
            }
          }
        }
      }
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [local.cloudsql_connection_name]
      }
    }

    # Direct VPC Egress (no separate connector needed) so the service can
    # reach Memorystore on its private IP.
    vpc_access {
      network_interfaces {
        network    = "default"
        subnetwork = "default"
      }
      egress = "PRIVATE_RANGES_ONLY"
    }

    labels = {
      environment = "staging"
      managed_by  = "terraform"
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

}

# Public ingress permission so the LB (which presents allUsers identity to
# the Cloud Run service) can invoke. The LB-only `ingress` setting on the
# service itself is what blocks direct *.run.app traffic from the internet
# — but the LB still needs `roles/run.invoker` on the service so its
# requests aren't rejected with 401/403.
resource "google_cloud_run_v2_service_iam_member" "backend_public" {
  project  = local.staging_project
  location = google_cloud_run_v2_service.backend.location
  name     = google_cloud_run_v2_service.backend.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

#
# Bootstrap job — runs apps/backend/src/db/bootstrap.ts as the postgres
# superuser to create db_owner and db_app cluster roles and grant the
# runtime SA membership in them. MUST run before db-migrate-staging on
# every cycle (existing migrations grant TO db_app and would fail
# without these roles).
#

resource "google_cloud_run_v2_job" "bootstrap" {
  name     = "db-bootstrap-staging"
  location = local.region

  deletion_protection = false

  template {
    template {
      # Dedicated bootstrap SA — the runtime SA does NOT have access to the
      # postgres password. The bootstrap SA only has cloudsql.client (network)
      # plus per-secret access to POSTGRES_PASSWORD_EPHEMERAL.
      service_account = local.bootstrap_sa
      timeout         = "120s"
      max_retries     = 1

      containers {
        image   = local.image_url
        command = ["bun"]
        args    = ["run", "src/db/bootstrap.ts"]

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }

        env {
          name  = "POSTGRES_HOST"
          value = local.postgres_host
        }

        env {
          name  = "STAGING_DB_NAME"
          value = google_sql_database.staging.name
        }

        env {
          name  = "TARGET_DB_USER"
          value = local.runtime_sa_pg
        }

        env {
          name = "POSTGRES_PASSWORD"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.postgres_password.secret_id
              version = "latest"
            }
          }
        }
      }

      volumes {
        name = "cloudsql"
        cloud_sql_instance {
          instances = [local.cloudsql_connection_name]
        }
      }

      vpc_access {
        network_interfaces {
          network    = "default"
          subnetwork = "default"
        }
        egress = "PRIVATE_RANGES_ONLY"
      }
    }

    labels = {
      environment = "staging"
      managed_by  = "terraform"
    }
  }

  depends_on = [
    google_sql_user.runtime,
    google_sql_user.postgres,
    google_secret_manager_secret_version.postgres_password,
    google_secret_manager_secret_iam_member.postgres_password_bootstrap_access,
  ]
}

#
# Migration job — runs apps/backend/src/db/migrate.ts as the runtime SA
# (IAM auth). Roles required by the migrations are created by the
# bootstrap job above.
#

resource "google_cloud_run_v2_job" "migrate" {
  name     = "db-migrate-staging"
  location = local.region

  deletion_protection = false

  template {
    template {
      service_account = local.runtime_sa
      timeout         = "300s"
      max_retries     = 0

      containers {
        image   = local.image_url
        command = ["bun"]
        args    = ["run", "src/db/migrate.ts"]

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }

        env {
          name  = "DATABASE_URL"
          value = local.database_url
        }
      }

      volumes {
        name = "cloudsql"
        cloud_sql_instance {
          instances = [local.cloudsql_connection_name]
        }
      }

      vpc_access {
        network_interfaces {
          network    = "default"
          subnetwork = "default"
        }
        egress = "PRIVATE_RANGES_ONLY"
      }
    }

    labels = {
      environment = "staging"
      managed_by  = "terraform"
    }
  }
}
