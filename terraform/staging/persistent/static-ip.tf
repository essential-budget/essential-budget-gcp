# The single resource that MUST persist between cycles. DNS records at the
# external registrar point at this IP permanently. The ephemeral module's
# forwarding rule attaches to this IP each cycle.
#
# Cost: $0.0125/hour reserved-but-unused, $0.025/hour reserved-and-attached.
# At 4 days/month attached, ~$3/month total.

resource "google_compute_global_address" "staging_lb" {
  name        = "staging-lb-ip"
  description = "Persistent static IP for staging LB; survives ephemeral cycles"

  # Note: not provider = google-beta. Standard Tier global addresses
  # require the regular google provider.
}
