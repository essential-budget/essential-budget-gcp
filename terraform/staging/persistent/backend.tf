# Terraform state for the persistent module lives in a GCS bucket in the
# staging project itself. The bucket must exist before `terraform init`
# can run — see staging-runbook.md "One-time setup" for the bootstrap
# command:
#
#   gcloud storage buckets create gs://your-firebase-app-staging-tfstate \
#     --project=your-firebase-app-staging --location=us-central1 \
#     --uniform-bucket-level-access
#   gcloud storage buckets update gs://your-firebase-app-staging-tfstate \
#     --versioning  # enable so we can recover from accidental destroys

terraform {
  backend "gcs" {
    bucket = "your-firebase-app-staging-tfstate"
    prefix = "persistent"
  }
}
