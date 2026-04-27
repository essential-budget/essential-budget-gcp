#
# Runtime SA — used by the staging Cloud Run service to access Cloud SQL,
# Secret Manager, and Firebase Auth/Storage. Persistent because re-creating
# it per cycle would mean re-registering it as a Cloud SQL IAM user
# every time, plus re-granting all its IAM bindings.
#

resource "google_service_account" "backend_runtime" {
  account_id   = "backend-staging-sa"
  display_name = "Backend Staging Runtime"
  description  = "Cloud Run runtime SA for the staging backend service"
}

# Cloud SQL: client (network) + instanceUser (IAM auth login).
resource "google_project_iam_member" "runtime_cloudsql_client" {
  project = var.staging_project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.backend_runtime.email}"
}

resource "google_project_iam_member" "runtime_cloudsql_instance_user" {
  project = var.staging_project_id
  role    = "roles/cloudsql.instanceUser"
  member  = "serviceAccount:${google_service_account.backend_runtime.email}"
}

# Secret Manager: scoped via per-secret IAM bindings rather than a project-
# level grant with a broad condition. The previous condition
# (`resource.service == 'secretmanager.googleapis.com'`) matched every secret
# in the project, including the per-cycle POSTGRES_PASSWORD_EPHEMERAL meant
# only for the bootstrap SA. Per-secret bindings keep the runtime SA away
# from secrets it doesn't need.
resource "google_secret_manager_secret_iam_member" "runtime_secrets_accessor" {
  for_each = toset(var.secret_names)

  secret_id = google_secret_manager_secret.staging[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.backend_runtime.email}"
}

# Firebase Auth/Storage admin (same project, no cross-project boundary needed
# in this fully-isolated design).
resource "google_project_iam_member" "runtime_firebase_admin" {
  project = var.staging_project_id
  role    = "roles/firebase.admin"
  member  = "serviceAccount:${google_service_account.backend_runtime.email}"
}

# Vertex AI / Gemini access for staging-project-scoped AI calls (so staging
# doesn't burn prod's Vertex AI quota — one of the gaps the previous
# shared-infra design left as a documented tradeoff).
resource "google_project_iam_member" "runtime_aiplatform_user" {
  project = var.staging_project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.backend_runtime.email}"
}

#
# Bootstrap SA — used ONLY by the db-bootstrap-staging Cloud Run Job. Holds
# the postgres superuser password (read from POSTGRES_PASSWORD_EPHEMERAL,
# created per-cycle in the ephemeral module). Strictly narrower than the
# runtime SA so the backend / migration job runtime path doesn't have a
# path to the postgres superuser credentials.
#

resource "google_service_account" "db_bootstrap" {
  account_id   = "db-bootstrap-staging-sa"
  display_name = "DB Bootstrap Staging"
  description  = "Cloud Run Job SA for db-bootstrap-staging only — has access to the per-cycle postgres password"
}

# Network-level Cloud SQL access (so the Cloud SQL Auth Proxy / Unix socket
# work). Notably DOES NOT include cloudsql.instanceUser — bootstrap connects
# as postgres with a password, not via IAM auth.
resource "google_project_iam_member" "bootstrap_cloudsql_client" {
  project = var.staging_project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.db_bootstrap.email}"
}

# Access to the per-cycle postgres password secret is granted in the
# ephemeral module (since the secret itself lives there). The bootstrap SA
# has no other Secret Manager access.

#
# Deploy SA — impersonated by GitHub Actions when pushes to the `staging`
# branch trigger deploys. Persistent because the WIF binding needs a stable
# principal to reference.
#

resource "google_service_account" "deploy" {
  account_id   = "deploy-staging"
  display_name = "Deploy Staging"
  description  = "GitHub Actions deploy SA for the staging branch"
}

# Cloud Run admin (vs. run.developer): includes setIamPolicy, which is
# required for google_cloud_run_v2_service_iam_member (granting allUsers
# run.invoker so the LB can reach the service). Replaces the previous
# combination of run.developer + iam.securityAdmin.
resource "google_project_iam_member" "deploy_run_admin" {
  project = var.staging_project_id
  role    = "roles/run.admin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

resource "google_project_iam_member" "deploy_artifact_writer" {
  project = var.staging_project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

resource "google_project_iam_member" "deploy_firebase_hosting_admin" {
  project = var.staging_project_id
  role    = "roles/firebasehosting.admin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

# Deploy SA must impersonate the runtime SA when calling `gcloud run deploy
# --service-account=backend-staging-sa@…`.
resource "google_service_account_iam_member" "deploy_act_as_runtime" {
  service_account_id = google_service_account.backend_runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deploy.email}"
}

# Same impersonation grant for the bootstrap SA so the deploy SA can attach
# it to the bootstrap Cloud Run Job.
resource "google_service_account_iam_member" "deploy_act_as_bootstrap" {
  service_account_id = google_service_account.db_bootstrap.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deploy.email}"
}

# LB resources in the ephemeral module: forwarding rule, target proxy,
# URL map, NEG, backend service, SSL cert.
resource "google_project_iam_member" "deploy_compute_loadbalancer_admin" {
  project = var.staging_project_id
  role    = "roles/compute.loadBalancerAdmin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

# Cloud SQL admin: ephemeral module creates the instance per cycle.
resource "google_project_iam_member" "deploy_cloudsql_admin" {
  project = var.staging_project_id
  role    = "roles/cloudsql.admin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

# Memorystore admin: ephemeral module creates the Redis instance per cycle.
resource "google_project_iam_member" "deploy_redis_admin" {
  project = var.staging_project_id
  role    = "roles/redis.admin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

# Cloud Armor: ephemeral module creates the rate-limit policy per cycle.
resource "google_project_iam_member" "deploy_compute_security_admin" {
  project = var.staging_project_id
  role    = "roles/compute.securityAdmin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}

# Secret Manager admin: ephemeral module creates the per-cycle
# POSTGRES_PASSWORD_EPHEMERAL secret. Persistent secrets are managed by the
# operator running terraform apply on the persistent module (typically the
# project owner), not the deploy SA.
resource "google_project_iam_member" "deploy_secret_manager_admin" {
  project = var.staging_project_id
  role    = "roles/secretmanager.admin"
  member  = "serviceAccount:${google_service_account.deploy.email}"
}
