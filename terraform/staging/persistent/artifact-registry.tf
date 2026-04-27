# Docker image repository for backend-staging container images. Persistent
# because re-creating it per cycle would lose all built images and force
# every spin-up to rebuild from scratch.

resource "google_artifact_registry_repository" "backend" {
  repository_id = "backend"
  format        = "DOCKER"
  location      = var.region
  description   = "Container images for the staging backend"

  labels = {
    environment = "staging"
    managed_by  = "terraform"
  }

  # Garbage-collect old versions to keep storage costs bounded.
  cleanup_policies {
    id     = "keep-recent-tags"
    action = "KEEP"

    most_recent_versions {
      keep_count = 10
    }
  }

  cleanup_policies {
    id     = "delete-old-untagged"
    action = "DELETE"

    condition {
      tag_state  = "UNTAGGED"
      older_than = "604800s" # 7 days
    }
  }
}
