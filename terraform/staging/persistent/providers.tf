provider "google" {
  project = var.staging_project_id
  region  = var.region
}

provider "google-beta" {
  project = var.staging_project_id
  region  = var.region
}
