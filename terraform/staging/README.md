# terraform/staging/

Terraform-managed staging environment. Two modules:

- **`persistent/`** — run once, never destroyed. Holds resources that
  need to survive across cycles (static IP, service accounts, secret
  containers, Artifact Registry, WIF binding). ~$5/month idle.
- **`ephemeral/`** — run per cycle. Holds the cost-dominant data + compute
  resources (Cloud SQL, Memorystore, Cloud Run, LB resources). `apply` to
  spin up; `destroy` to spin down. ~$25 per 4-day cycle.

See [`../../docs/core-platform/deployment/staging.md`](../../docs/core-platform/deployment/staging.md)
for the full architecture overview and file inventory.

For the operator's checklist of manual steps (Firebase project creation,
DNS, secret values, GitHub repo config, Plaid webhook), see
[`staging-manual-setup.md`](../../docs/core-platform/deployment/staging-manual-setup.md).

For the full procedural walkthrough (with Terraform commands and CI
behavior), see [`staging-runbook.md`](../../docs/core-platform/deployment/staging-runbook.md).

## Status

**Code complete; not yet validated end-to-end.** All Terraform, CI
workflows, per-environment config files, and docs are in place. The next
step is to bootstrap the `your-firebase-app-staging` Firebase/GCP project manually
and run the first `terraform plan` + `terraform apply` cycle to surface
any issues that couldn't be caught without a live project.

Currently committed:

- `persistent/`: 11 .tf files. SAs (with all needed IAM for the deploy
  SA — state bucket access, security admin, compute security admin),
  static IP, Secret Manager containers, Artifact Registry, WIF.
- `ephemeral/`: 11 .tf files. Cloud SQL, Memorystore, Cloud Run service +
  migration job (with Cloud SQL volume + Direct VPC Egress), LB stack
  with Google-managed SSL cert, Cloud Armor rate-limit policy.
- CI workflows in `.github/workflows/`: `deploy-staging.yml`,
  `staging-down.yml`, `deploy-staging-frontend.yml`,
  `branch-drift-check.yml`.
- Per-environment config: `firebase.staging.json`,
  `apps/mobile/.env.staging`, `.firebaserc` `staging` alias.

## Quickstart (when ready)

### One-time: bootstrap the persistent layer

```bash
# Create staging GCP project manually via Firebase console (one-time)
# Create state bucket:
gcloud storage buckets create gs://your-firebase-app-staging-tfstate \
  --project=your-firebase-app-staging \
  --location=us-central1 \
  --uniform-bucket-level-access
gcloud storage buckets update gs://your-firebase-app-staging-tfstate --versioning

cd terraform/staging/persistent
cp terraform.tfvars.example terraform.tfvars
$EDITOR terraform.tfvars   # set github_repo, confirm project IDs

terraform init
terraform plan
terraform apply

# Persistent IP is now reserved. Note the output for DNS configuration:
terraform output static_ip_address

# Manual: add DNS A record at your registrar:
#   api-s.eb.app  →  <static_ip_address>
# Manual: populate Secret Manager values:
#   gcloud secrets versions add PADDLE_API_KEY --data-file=- --project=your-firebase-app-staging <<<"<value>"
#   ... (etc for each secret in var.secret_names)
```

### Per cycle: spin up

```bash
cd terraform/staging/ephemeral
cp terraform.tfvars.example terraform.tfvars     # if not already

# Build + push image to staging Artifact Registry first.
# (CI workflow will do this; manual:
#   docker build -t us-central1-docker.pkg.dev/your-firebase-app-staging/backend/backend-staging:$TAG .
#   docker push ...)

terraform init
terraform apply -var image_tag=$TAG

# Wait for SSL cert (15-60 min on first cycle, faster on subsequent):
terraform output ssl_cert_status_command
# → gcloud compute ssl-certificates describe staging-cert ...
# Repeat until status is ACTIVE.

# Hit the API:
curl https://api-s.eb.app/api/health
```

### Per cycle: spin down

```bash
cd terraform/staging/ephemeral
terraform destroy
```

This removes Cloud SQL, Memorystore, Cloud Run, and all LB resources.
The persistent IP, SAs, secrets, etc. survive.

## Cost expectations

| Mode | Monthly cost |
| --- | --- |
| Persistent layer always-on | ~$5 |
| Per cycle (4 days, 1×/month) | ~$25 |
| **Total at 4 days/month** | **~$30** |

If you spin up twice per month: ~$50. Three times: ~$70. Cost scales
linearly with active days.

## What's NOT in Terraform

- **Staging GCP project itself** — created manually via Firebase console.
  The Firebase console creates the GCP project as a side-effect, and
  Firebase services (Auth providers, Hosting custom domain) require
  console clicks anyway.
- **DNS records** — DNS for `eb.app` is at an external registrar (not
  Cloud DNS in any project). A records must be added manually:
  `api-s.eb.app` → persistent static IP, `s.eb.app` → Firebase Hosting
  IPs.
- **Secret values** — Terraform creates the secret containers; values are
  populated manually via `gcloud secrets versions add`. Real Plaid
  sandbox keys etc. don't belong in Terraform state.
- **Mobile app build artifacts** — frontend build is handled by the
  existing CI workflow (Firebase Hosting deploy), not Terraform.

## Files

```
persistent/
├── versions.tf              Terraform + provider versions
├── backend.tf               GCS state backend (prefix=persistent)
├── providers.tf             google + google-beta config
├── variables.tf             inputs (project IDs, region, hostnames, secrets list)
├── outputs.tf               consumed by ephemeral via remote_state
├── service-accounts.tf      runtime + deploy SAs and their IAM bindings
├── static-ip.tf             reserved external IP
├── secrets.tf               Secret Manager containers (placeholder values)
├── artifact-registry.tf     Docker repo for backend image
├── wif.tf                   Workload Identity Federation binding for deploy SA
└── terraform.tfvars.example template

ephemeral/
├── versions.tf
├── backend.tf               GCS state backend (prefix=ephemeral, separate from persistent)
├── providers.tf             includes terraform_remote_state for persistent
├── variables.tf             per-cycle tunables
├── outputs.tf               api_url + diagnostics
├── cloud-sql.tf             Postgres instance + database + IAM SA user
├── redis.tf                 Memorystore Standard HA
├── cloud-run.tf             backend service + migration job + Cloud SQL volume + Direct VPC Egress
├── load-balancer.tf         forwarding rule, target proxy, URL map, NEG, backend service, SSL cert
├── cloud-armor.tf           rate-limit security policy mirroring prod
└── terraform.tfvars.example
```
