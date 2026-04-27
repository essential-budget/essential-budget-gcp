# Separate state file from the persistent module. Same GCS bucket, different
# prefix. Means `terraform destroy` here does not touch persistent state.

terraform {
  backend "gcs" {
    bucket = "your-firebase-app-staging-tfstate"
    prefix = "ephemeral"
  }
}
