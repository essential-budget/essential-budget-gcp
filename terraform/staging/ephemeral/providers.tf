provider "google" {
  project = data.terraform_remote_state.persistent.outputs.staging_project_id
  region  = data.terraform_remote_state.persistent.outputs.region
}

provider "google-beta" {
  project = data.terraform_remote_state.persistent.outputs.staging_project_id
  region  = data.terraform_remote_state.persistent.outputs.region
}

# Pull outputs from the persistent module's state. This is how the
# ephemeral module learns the static IP, SA emails, secret IDs, etc.
data "terraform_remote_state" "persistent" {
  backend = "gcs"

  config = {
    bucket = "your-firebase-app-staging-tfstate"
    prefix = "persistent"
  }
}
