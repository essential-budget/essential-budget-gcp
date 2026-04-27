# LB resources, all ephemeral. Attached to the persistent static IP.
#
# Layering: forwarding rule → target HTTPS proxy → URL map → backend service
# → serverless NEG → Cloud Run.

resource "google_compute_region_network_endpoint_group" "backend" {
  name                  = "backend-staging-neg"
  network_endpoint_type = "SERVERLESS"
  region                = local.region

  cloud_run {
    service = google_cloud_run_v2_service.backend.name
  }
}

resource "google_compute_backend_service" "backend" {
  name                  = "backend-service-staging"
  protocol              = var.use_http2 ? "HTTP2" : "HTTP"
  load_balancing_scheme = "EXTERNAL_MANAGED"

  backend {
    group = google_compute_region_network_endpoint_group.backend.id
  }

  # Cloud Armor attachment, if defined in cloud-armor.tf.
  security_policy = google_compute_security_policy.staging.id

  log_config {
    enable      = true
    sample_rate = 1.0
  }
}

# Google-managed SSL cert. Validates against the persistent DNS A record
# pointing at the persistent static IP. First-time provisioning takes
# 15-60 minutes; renewals on subsequent cycles are faster IF the DNS
# records have not changed.
resource "google_compute_managed_ssl_certificate" "staging" {
  provider = google-beta
  name     = "staging-cert"

  managed {
    domains = [data.terraform_remote_state.persistent.outputs.api_hostname]
  }
}

resource "google_compute_url_map" "staging" {
  name            = "staging-lb"
  default_service = google_compute_backend_service.backend.id
}

resource "google_compute_target_https_proxy" "staging" {
  name             = "staging-https-proxy"
  url_map          = google_compute_url_map.staging.id
  ssl_certificates = [google_compute_managed_ssl_certificate.staging.id]
}

resource "google_compute_global_forwarding_rule" "staging" {
  name       = "staging-https-forwarding"
  target     = google_compute_target_https_proxy.staging.id
  port_range = "443"
  ip_address = data.terraform_remote_state.persistent.outputs.static_ip_self_link

  load_balancing_scheme = "EXTERNAL_MANAGED"
}
