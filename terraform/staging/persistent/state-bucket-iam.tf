# Bucket-level IAM for the Terraform state bucket. Tighter than granting
# storage.objectAdmin at the project level — restricts the deploy SA to the
# tfstate bucket only, so a compromise of the deploy SA cannot read/write
# other buckets in the project.
#
# The bucket is created manually before terraform init can run (see
# staging-manual-setup.md §1.5). We reference it via a data source rather
# than managing it in Terraform, because Terraform cannot manage the bucket
# that holds its own state without a chicken-and-egg problem.

data "google_storage_bucket" "tfstate" {
  name = "${var.staging_project_id}-tfstate"
}

resource "google_storage_bucket_iam_member" "deploy_tfstate_object_admin" {
  bucket = data.google_storage_bucket.tfstate.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.deploy.email}"
}

# Also need legacyBucketReader so terraform init can list the bucket.
resource "google_storage_bucket_iam_member" "deploy_tfstate_legacy_reader" {
  bucket = data.google_storage_bucket.tfstate.name
  role   = "roles/storage.legacyBucketReader"
  member = "serviceAccount:${google_service_account.deploy.email}"
}
