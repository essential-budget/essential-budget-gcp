# Cloud Armor security policy mirroring prod's rate-limit-policy.
# Attached to the staging backend service in load-balancer.tf.
#
# Same rate limits as prod for parity testing. If you're load-testing
# rate-limit behavior in staging, this is what you're hitting.

resource "google_compute_security_policy" "staging" {
  name        = "staging-rate-limit-policy"
  description = "Rate limiting and DDoS protection for staging API; mirrors prod's rate-limit-policy"

  # General API rate limit: 1000 req/min per IP for /api/* (excluding OPTIONS)
  rule {
    action      = "throttle"
    description = "General API rate limit (1000 req/min)"
    priority    = 1000

    match {
      expr {
        expression = "request.path.startsWith('/api/') && request.method != 'OPTIONS'"
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = 1000
        interval_sec = 60
      }
    }
  }

  # Health check rate limit: 60 req/min
  rule {
    action      = "throttle"
    description = "Health check rate limit (60 req/min)"
    priority    = 1100

    match {
      expr {
        expression = "request.path.matches('/health')"
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = 60
        interval_sec = 60
      }
    }
  }

  # Universal backstop: 100 req/min for anything else
  rule {
    action      = "throttle"
    description = "Universal backstop rate limit (100 req/min)"
    priority    = 2000

    match {
      expr {
        expression = "true"
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = 100
        interval_sec = 60
      }
    }
  }

  # Default rule (required to be priority 2147483647 / lowest priority).
  rule {
    action      = "allow"
    description = "Default rule (required)"
    priority    = 2147483647

    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }
}
