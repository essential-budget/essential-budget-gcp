# Per-cycle Memorystore Redis. Standard HA tier matches prod for parity.
# Cost: ~$50/month always-on, prorated to ~$7 per 4-day cycle.
#
# Because this is the staging project's own Memorystore, the staging app
# does NOT need a key/channel prefix to isolate from prod. Application code
# can use redisService directly with no wrapper.

resource "google_redis_instance" "staging" {
  name           = "redis-pubsub"
  tier           = "STANDARD_HA"
  memory_size_gb = var.redis_memory_size_gb
  region         = data.terraform_remote_state.persistent.outputs.region
  redis_version  = "REDIS_7_2"

  auth_enabled            = true
  transit_encryption_mode = "DISABLED" # Same as prod; private VPC traffic only.

  # Use the default VPC. If we end up needing a custom VPC for cross-project
  # connectivity (we don't, in this fully-isolated design), this changes.
  authorized_network = "default"

  labels = {
    environment = "staging"
    managed_by  = "terraform"
  }
}
