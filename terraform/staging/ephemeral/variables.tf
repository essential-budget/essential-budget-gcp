# Most ephemeral inputs come from the persistent module via remote_state.
# The variables here are per-cycle tunables.

variable "image_tag" {
  description = "Docker image tag to deploy to Cloud Run. Set via -var or terraform.tfvars per spin-up."
  type        = string
  default     = "latest"
}

variable "use_http2" {
  description = "Set true to deploy backend Cloud Run with --use-http2 and configure the LB backend service for HTTP/2. Production uses true; staging keeps false as an explicit compatibility default."
  type        = bool
  default     = false
}

variable "cloud_sql_tier" {
  description = "Cloud SQL machine tier. Smaller tier than prod since staging traffic is light."
  type        = string
  default     = "db-custom-1-3840" # 1 vCPU, 3.75 GB RAM — same as prod for parity
}

variable "redis_memory_size_gb" {
  description = "Memorystore memory size in GB."
  type        = number
  default     = 1
}

variable "min_instances" {
  description = "Cloud Run min instances. Default 0 to keep idle cost at $0."
  type        = number
  default     = 0
}

variable "max_instances" {
  description = "Cloud Run max instances."
  type        = number
  default     = 2
}

variable "cloud_run_ingress" {
  description = <<-EOT
    Cloud Run ingress restriction.
      INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER (default) — only the staging
        LB can reach the service. Direct *.run.app URL is unreachable from
        the internet, which means all traffic is gated by Cloud Armor and
        the staging SSL cert. This is the secure default.
      INGRESS_TRAFFIC_ALL — direct *.run.app URL is reachable, bypassing
        the LB. Useful for first-cycle debugging when SSL is still
        provisioning, or for HTTP/2 testing scenarios that need direct
        h2c access. Don't leave on for normal operation.
  EOT
  type        = string
  default     = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  validation {
    condition     = contains(["INGRESS_TRAFFIC_ALL", "INGRESS_TRAFFIC_INTERNAL_ONLY", "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"], var.cloud_run_ingress)
    error_message = "cloud_run_ingress must be one of INGRESS_TRAFFIC_ALL, INGRESS_TRAFFIC_INTERNAL_ONLY, INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER."
  }
}
