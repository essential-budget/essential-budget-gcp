# Database Scripts

Database operations for Essential Budget application.

> Every production admin script below is a wrapper over a database function. To
> run those functions directly in Cloud SQL Studio instead, see
> [`docs/admin/`](../../docs/admin/README.md), which documents each function's
> parameters, return columns, errors, and safety notes.

## Directory Structure

```
database/
├── local/                    # Local development database
├── prod/                     # Production database (admin scripts + lib/)
│   └── lib/admin-job.sh      # Shared Cloud Run Job mechanics (sourced)
├── migrations/               # Migration utilities
└── setup-cloud-sql-iam.sh   # Configure Cloud SQL IAM
```

> **Connection model:** all production admin scripts (premium grant/revoke/list
> and credit grants) run `apps/backend/scripts/*.ts` as the shared
> **`backend-admin` Cloud Run Job inside the VPC**, reaching the database
> through the Cloud SQL Auth socket with passwordless IAM auth. The prod public
> IP is **never** enabled. Do not add new scripts that enable the public IP or
> run a local proxy against prod; source `prod/lib/admin-job.sh` instead.
> No script in this tree connects to prod from a laptop anymore: even the
> one-time `setup-cloud-sql-iam.sh` bootstrap only runs gcloud commands and
> hands you SQL to paste into Cloud SQL Studio.

## Local Development Scripts

### Migrations
```bash
./scripts/database/local/migrate-local-db.sh
```
Applies SQL migrations to local PostgreSQL database.

### Database Reset
```bash
./scripts/database/local/reset-local-db.sh
```
⚠️ **WARNING**: Drops and recreates local database. All data will be lost.

### Premium Access Management
```bash
# Grant premium access
./scripts/database/local/grant-premium-local.sh user@example.com "Testing" admin@example.com

# Revoke premium access
./scripts/database/local/revoke-premium-local.sh user@example.com
```

### Credit Grants
```bash
# Grant promotional icon credits (reads DATABASE_URL from apps/backend/.env.local)
./scripts/database/local/grant-credits-local.sh user@example.com 100 "Local testing"
```
Runs `apps/backend/scripts/admin-grant-credits.ts` against the local DB. Previews
first (writes nothing), then asks to confirm before committing.

## Production Scripts

All of the scripts below share the `backend-admin` Cloud Run Job via
`prod/lib/admin-job.sh` and follow the same flow: deploy/refresh the job,
dry-run preview (writes nothing), production confirmation, commit, and the
job's output is fetched from Cloud Logging and shown in the terminal.

**Prerequisites (one-time, all scripts):**
- Your gcloud account needs, on the project: `roles/run.developer` (deploy and
  execute the job) and `roles/logging.viewer` (the scripts read the job's
  output from Cloud Logging). Plus `roles/iam.serviceAccountUser` on
  `your-firebase-app@appspot.gserviceaccount.com`.
- The job runs as the least-privilege `appspot` service account (`db_app` /
  CRUD role), not the DDL-capable compute SA.
- Arguments may contain commas and spaces, but not a `|` character (it is the
  gcloud arg delimiter); the scripts reject a `|` in any argument.

**Image:** defaults to `backend:latest`. To pin a specific build, set
`ADMIN_JOB_IMAGE`:
```bash
ADMIN_JOB_IMAGE=us-central1-docker.pkg.dev/your-firebase-app/cloud-run-source-deploy/backend:<sha> \
  ./scripts/database/prod/grant-credits.sh user@example.com 500 "Promo"
```

### Migrations

Production migrations run automatically: every backend deploy
(`.github/workflows/deploy-backend.yml`, on merge to `main`) executes the
`db-migrate` Cloud Run Job before routing traffic. There is no script to run
by hand. To re-run migrations manually in an emergency:
```bash
gcloud run jobs execute db-migrate --region us-central1 --project your-firebase-app --wait
```

### Premium Access Management
```bash
# Grant manual premium access (single or comma-separated emails)
./scripts/database/prod/grant-premium.sh user@example.com "Support ticket #123"
./scripts/database/prod/grant-premium.sh "u1@ex.com,u2@ex.com" "Beta testers" admin@example.com

# Revoke manual premium access (keeps any Stripe subscription)
./scripts/database/prod/revoke-premium.sh user@example.com

# List users with manual premium access (read-only)
./scripts/database/prod/list-premium.sh
```
⚠️ **PRODUCTION**: Runs `apps/backend/scripts/admin-premium.ts` in the
`backend-admin` job. The grant/revoke logic is the existing
`fn_grant_manual_premium` / `fn_revoke_manual_premium` database functions,
called with parameterized SQL. The dry-run preview shows each user's current
state and aborts if any email does not match a user. Grant and revoke are
idempotent flag updates, so re-running after a failure is safe.

### Credit Grants (promotional icon credits)
```bash
# Grant promotional icon credits
./scripts/database/prod/grant-credits.sh user@example.com 500 "Support ticket #123"

# With an explicit "granted by" (defaults to your gcloud account)
./scripts/database/prod/grant-credits.sh user@example.com 500 "Promo" admin@example.com
```
⚠️ **PRODUCTION**: Runs `apps/backend/scripts/admin-grant-credits.ts` in the
`backend-admin` job.

- The dry-run preview shows the planned before/after balance.
- Cloud Run never auto-retries a failed run (`--max-retries 0`). A run reported
  as failed can still have committed the grant (e.g. an error after the
  transaction), so always verify the user's balance and audit log before
  re-running: every run mints a new credit pack. (Premium grant/revoke do not
  have this caveat - they are idempotent.)
- Migration `065_add_promotion_credits_audit_event.sql` must be live in prod
  (deployed with PR #452); otherwise the grant fails with a check violation.

## Shared Scripts

### Setup Cloud SQL IAM (new environments)
```bash
# Production (already bootstrapped; safe to re-run, it is idempotent)
./scripts/database/setup-cloud-sql-iam.sh

# Future test/staging environment
PROJECT_ID=<project> INSTANCE_ID=<instance> DATABASE_NAME=<db> REGION=<region> \
  ./scripts/database/setup-cloud-sql-iam.sh
```
One-time bootstrap of IAM database authentication for an environment: grants
`roles/cloudsql.client` to the runtime (`appspot`) and migration (compute)
service accounts, creates their Cloud SQL IAM database users, and generates
the `db_owner`/`db_app` role-model SQL to run once in **Cloud SQL Studio** as
`postgres`. It never connects to the database itself: no public IP, no local
proxy. After the SQL runs, the first backend deploy applies all migrations via
the `db-migrate` job.

## Safety Features

All production scripts include:
- ✅ Authentication verification
- ✅ Dry-run preview before any write
- ✅ User confirmation prompts
- ✅ Job output surfaced from Cloud Logging
- ✅ No public IP exposure and no cleanup traps to depend on

## Environment Variables

Local scripts read from `.env.local`:
- `DATABASE_URL` - PostgreSQL connection string

Production scripts use:
- The `backend-admin` Cloud Run Job (in-VPC, Cloud SQL Auth socket)
- Passwordless IAM database authentication as the `appspot` service account
- `ADMIN_JOB_IMAGE` (optional) to pin the backend image

## Common Tasks

### Adding a User to Premium (Local)
```bash
./scripts/database/local/grant-premium-local.sh test@example.com "Local testing"
```

### Running Migrations (Production)
Merge to `main`; the deploy workflow runs the `db-migrate` Cloud Run Job
automatically.

### Checking Who Has Premium
```bash
./scripts/database/prod/list-premium.sh
```
