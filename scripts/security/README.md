# Security Scripts

Security, secrets management, and configuration verification scripts.

## Directory Structure

```
security/
├── secrets/                       # Secrets management
├── verification/                  # Security verification
├── sql-security-scanner.ts        # SQL injection, RLS, TOCTOU detection
├── app-boundaries.ts              # Rules behind the admin-app tripwires (pure functions)
├── admin-no-deploy.test.ts        # Tripwire: apps/admin is never deployed (R3, D74)
├── app-dependency-direction.test.ts # Tripwire: mobile/backend and admin never import each other (R4, D76)
├── schema-analyzer.ts             # Dynamic RLS requirement detection
├── generate-schema-docs.ts        # Schema documentation generator
├── enable-container-scanning.sh   # Enable GCP container vulnerability scanning
└── reset-backend-app-password.sh  # Database password reset
```

## Admin-app tripwires

`admin-no-deploy.test.ts` and `app-dependency-direction.test.ts` run from
the root `test:harness` script (the loop gate's G2 leg and CI's unit-tests
job). They fail when a workflow file names `apps/admin` or the package
`@my-eb-app/admin` (matched where the name ends, so the staff-side schema
package `@my-eb-app/admin-shared`, which the backend image and CI build, is
not a hit while `@my-eb-app/admin`, quoted or as the `@my-eb-app/admin*`
glob, is), when `apps/admin/Dockerfile` or a `deploy*` script
appears, or when a source file under `apps/mobile/src` or `apps/admin/src`
imports across the boundary (by package name or by relative path, resolved).
`app-dependency-direction.test.ts` also carries the support-desk half of the
wire (requirement R5 of the support tickets A1 milestone): it fails when
`apps/mobile/package.json` names `@my-eb-app/admin-shared`, when any text
file under `apps/mobile/src` mentions `is_staff`, `isStaff`, `/api/admin/`
or `admin-shared` (a content scan through `findForbiddenContent`, not only
imports: a fetch URL or a field name never shows in an import specifier),
or when any file under `packages/shared/src` mentions `is_staff` or a quoted
`internal` within 200 characters of `visibility` (the staff message shape;
matched across lines, so a multi-line `z.enum([...])` is still a hit, and
case-insensitively, so the package's own `VisibilitySchema` /
`MESSAGE_VISIBILITY` naming is a hit too; `'INTERNAL_ERROR'` is not, because
the quote has to sit on both sides of the word).
Staff-only shapes belong in `packages/admin-shared`, which mobile never
depends on. Substring matching is deliberate: the SQL string `is_staff`
inside a template literal is a hit, and so is the word in a comment.
A listing they cannot read, or one that is empty, is a failure, not a pass.
The rules live in `app-boundaries.ts` as pure functions so each test feeds a
synthetic offending file through them and proves they still bite.
`admin-no-deploy.test.ts` also runs the root `test:admin` script (the CI
"Admin unit tests" step) in a throwaway workspace and proves it exits 0
while `apps/admin` is absent, runs the admin suite once it exists, and
fails when that suite fails. The script filters by a package-name glob for
that reason: turbo treats an exact `--filter` that matches no package as an
error, and a glob that matches nothing as "0 packages, exit 0". That glob
(`@my-eb-app/admin*`) also selects `packages/admin-shared`, and the CI
"Admin unit tests" step is the only place that package's suite runs, so
the same test dry-runs the literal `test:admin` and `dev:admin` scripts on
the live tree (`--dry=json`) and fails unless turbo lists
`@my-eb-app/admin-shared#test` (and `#build`, `#dev`); a self-check shows
the exact admin name on a tree that holds both packages exits 0 and omits
admin-shared, the silent drop the live assertion exists to catch.

## Secrets Management

### Initial Setup

```bash
./scripts/security/secrets/setup-secrets.sh
```

Interactive setup wizard for:

- Paddle API keys
- Gemini API key
- Database passwords
- Firebase configuration

**When to use**: First-time deployment or new environment setup.

### Store Individual Secret

```bash
./scripts/security/secrets/store-secret.sh SECRET_NAME "secret-value"
```

Stores a single secret in Google Cloud Secret Manager.

Examples:

```bash
./scripts/security/secrets/store-secret.sh PADDLE_API_KEY "pdl_..."
./scripts/security/secrets/store-secret.sh GEMINI_API_KEY "AIza..."
```

### Grant Secret Access

```bash
./scripts/security/secrets/grant-secret-access.sh
```

Grants the backend service account access to all required secrets.

### Deploy Production Secrets

```bash
./scripts/security/secrets/set-prod-secrets.sh
```

Deploys all secrets to production environment:

- Updates Cloud Run service
- Mounts secrets from Secret Manager
- Verifies access permissions

### Set Production Variables

```bash
./scripts/security/secrets/set-prod-vars.sh
```

Updates Cloud Run environment variables without secrets:

- `NODE_ENV=production`
- `PORT=8080`
- Other non-sensitive configuration

**Note**: Secrets are separate and loaded from Secret Manager.

## Security Verification

### Verify Local Secrets

```bash
./scripts/security/verification/verify-local-secrets.sh
```

Checks macOS Keychain for:

- ✅ All required secrets present
- ✅ Correct format (e.g., `pdl_` for Paddle API keys)
- ✅ No placeholder values
- ⚠️ Warnings for missing optional secrets

### Verify Production Config

```bash
./scripts/security/verification/verify-production-config.sh
```

Verifies production security configuration:

- ✅ All secrets exist in Secret Manager
- ✅ Service account has correct permissions
- ✅ Cloud Run service has secret bindings
- ✅ CORS and security headers configured

## SQL Security Scanner

Combined AST + regex analysis tool for detecting SQL security vulnerabilities.

### Scan for SQL Vulnerabilities

```bash
# Scan entire backend (default)
bun run security:scan-sql

# Scan specific directory
bun scripts/security/sql-security-scanner.ts apps/backend/src/repositories

# Dynamic mode - auto-detect RLS requirements from database
bun scripts/security/sql-security-scanner.ts --dynamic

# Combine both
bun scripts/security/sql-security-scanner.ts --dynamic apps/backend/src/routes
```

### Security Checks

**1. SQL Injection**

- String concatenation in SQL queries
- Template literals without tagged templates (`sql\`...\``)
- Dynamic identifiers without validation
- Improper use of `.unsafe()`

**2. Row-Level Security (RLS)**

- Missing `budget_id` filters on budget-scoped tables
- Missing `user_id` filters on user-scoped tables
- Budget queries without `budget_access` verification
- Owned-or-public tables without owner/public filter

**3. TOCTOU Race Conditions**

- Check-then-act patterns without transactions
- Missing `FOR UPDATE` locks in transactions

### Table Security Models

| Model           | Tables                                                | Requirement                                                                                                          |
| --------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Budget-scoped   | `items`, `accounts`, `categories`, `history`, etc.    | `WHERE budget_id = ${budgetId}`                                                                                      |
| User-scoped     | `notifications`, `subscriptions`, `ai_sessions`, etc. | `WHERE user_id = ${userId}`                                                                                          |
| Parent-scoped   | `support_messages`, `support_ticket_events`           | Join `support_tickets` and filter its `user_id`, or `EXISTS (SELECT 1 FROM support_tickets ... user_id = ${userId})` |
| Owned-or-public | `user_themes`, `icon_sets`                            | Owner check OR `is_public = true`                                                                                    |
| Inherited       | `schedules`, `ai_messages`, `icon_set_items`          | Parent FK must be validated                                                                                          |

### Dynamic Mode (`--dynamic`)

Instead of hardcoded table lists, analyzes your local database to auto-detect RLS requirements:

```bash
# Uses DATABASE_URL or defaults to postgresql://localhost:5432/my_eb_app_dev
bun scripts/security/sql-security-scanner.ts --dynamic
```

Benefits:

- No need to update scanner when adding new tables
- Automatically detects FK inheritance chains
- Identifies owned-or-public patterns

### Suppression Comments

```typescript
// sql-injection-ignore: postgres.js helper - safe
await sql`UPDATE ... SET ${sql(fields)}`;

// row-security-ignore: Verified at route level via requireBudgetAccess()
const items = await sql`SELECT * FROM flows WHERE budget_id = ${budgetId}`;

// toctou-ignore: Atomic operation via RETURNING clause
const [row] = await sql`UPDATE ... WHERE id = ${id} RETURNING *`;
```

### Exit Codes

- `0`: No vulnerabilities found ✅
- `1`: HIGH severity vulnerabilities found ❌

---

## Schema Analyzer

Dynamically analyzes PostgreSQL schema to determine RLS requirements by traversing FK relationships.

### Usage

```bash
# Analyze schema and print summary
bun scripts/security/schema-analyzer.ts

# Output as JSON
bun scripts/security/schema-analyzer.ts --output json

# Generate scanner CONFIG
bun scripts/security/schema-analyzer.ts --generate-config
```

### How It Works

1. Queries `information_schema` for tables, columns, and foreign keys
2. Builds a relationship graph
3. Traverses FK chains to find security anchors (`user_id`, `budget_id`)
4. Classifies each table by security model

### Security Models Detected

| Model           | Detection                           |
| --------------- | ----------------------------------- |
| Budget-scoped   | Has `budget_id` column              |
| User-scoped     | Has `user_id`, `creator_id`, etc.   |
| Owned-or-public | Has owner column + `is_public` flag |
| Inherited       | FK chain leads to secured table     |
| Public          | System/lookup tables                |

---

## Schema Documentation Generator

Generates markdown documentation with Mermaid diagrams showing database relationships.

### Usage

```bash
# Generate docs (default: docs/core-platform/database/schema-relationships.md)
bun run security:schema-docs

# Custom output path
bun scripts/security/generate-schema-docs.ts --output docs/my-schema.md
```

### Output Includes

- Quick stats table (table counts by security model)
- Separate Mermaid diagrams for each security scope
- Tables with security columns and confidence levels
- Inheritance chain diagram
- Foreign key reference table

### Generated Documentation

See [docs/core-platform/database/schema-relationships.md](../../docs/core-platform/database/schema-relationships.md)

## Container Vulnerability Scanning

### Enable Container Scanning

```bash
./scripts/security/enable-container-scanning.sh
```

Enables GCP Container Vulnerability Scanning for Artifact Registry:

- ✅ Enables Container Scanning API
- ✅ Enables Container Analysis API
- ✅ Configures automatic scanning on image push
- ✅ Provides commands to view scan results

**When to use**:

- Initial GCP project setup
- After creating new Artifact Registry repository
- To verify scanning is enabled

**How it works**:

1. **Trivy in CI/CD**: Scans images during build (GitHub Actions)
   - Fails build if CRITICAL or HIGH vulnerabilities found
   - Results uploaded to GitHub Security tab
   - Fast feedback before deployment

2. **GCP Container Scanning**: Continuous monitoring after deployment
   - Automatic scan on push to Artifact Registry
   - Scans complete within minutes
   - Results available in GCP Console

**View scan results**:

```bash
# List all images with scan status
gcloud artifacts docker images list us-central1-docker.pkg.dev/your-firebase-app/cloud-run-source-deploy \
  --include-tags \
  --project=your-firebase-app

# Get detailed scan results for specific image
gcloud artifacts docker images describe \
  us-central1-docker.pkg.dev/your-firebase-app/cloud-run-source-deploy/backend:latest \
  --show-all-metadata \
  --project=your-firebase-app
```

## Database Password Management

### Reset Backend App Password

```bash
./scripts/security/reset-backend-app-password.sh
```

Resets the `backend-app` PostgreSQL user password:

1. Generates new secure password
2. Updates Cloud SQL database
3. Stores in Secret Manager
4. Updates Cloud Run service

**When to use**:

- Password compromise suspected
- Routine security rotation
- After security incident

## Secret Rotation

Recommended rotation schedule:

- **API keys**: When provider recommends
- **Paddle keys**: When moving from sandbox to production

### Rotation Process

```bash
# 1. Generate new API key from provider (e.g., Paddle, Gemini)

# 2. Store in Secret Manager
./scripts/security/secrets/store-secret.sh PADDLE_API_KEY "$NEW_KEY"

# 3. Redeploy Cloud Run to pick up new secret
./scripts/security/secrets/set-prod-secrets.sh
```

## Environment Variables

Scripts use these GCP settings:

- `PROJECT_ID=your-firebase-app`
- `REGION=us-central1`
- `SERVICE=backend`

## Required Secrets

### Required for Backend

- `PADDLE_API_KEY` - Paddle API key
- `PADDLE_WEBHOOK_SECRET` - Paddle webhook signing secret
- `GEMINI_API_KEY` - Google Gemini AI API key

**Note**: `DATABASE_PASSWORD` is no longer required. The backend uses Cloud SQL IAM authentication (passwordless) via service account. See `docs/deployment/cloud-sql-iam.md` for setup.

### Optional Secrets

- `SENTRY_DSN` - Error tracking (if using Sentry)
- `REDIS_URL` - Redis connection (if using Redis)

## Security Best Practices

### ✅ Do

- **Backend secrets (local)**: Store in macOS Keychain via `./scripts/security/secrets/store-secret.sh`
- **Backend secrets (production)**: Store in Google Secret Manager via `./scripts/security/secrets/set-prod-secrets.sh`
- **Backend non-secrets (local)**: Use `apps/backend/.env.local` for non-sensitive config only (ports, URLs, feature flags)
- **Backend non-secrets (production)**: Update `backend.env.yaml` and deploy via `./scripts/set-prod-vars.sh`
- Run verification scripts before deployment
- Rotate secrets on a schedule
- Use separate keys for test/prod environments
- Enable container vulnerability scanning (both Trivy and GCP)
- Review vulnerability scan results before deploying

### ❌ Don't

- Put secrets in `.env.local` files (use Keychain for local, Secret Manager for production)
- Commit secrets to git
- Share secrets via Slack/email
- Use production keys in development
- Store secrets in environment variables on Cloud Run (use Secret Manager)
- Hardcode secrets in scripts

## Troubleshooting

### "Permission denied" accessing secrets

```bash
# Grant yourself Secret Manager access
gcloud projects add-iam-policy-binding your-firebase-app \
  --member="user:your-email@example.com" \
  --role="roles/secretmanager.secretAccessor"

# Grant service account access
./scripts/security/secrets/grant-secret-access.sh
```

### "Secret not found"

```bash
# List all secrets
gcloud secrets list --project=your-firebase-app

# Create missing secret
./scripts/security/secrets/store-secret.sh SECRET_NAME "value"
```

### "Cloud Run not updating with new secrets"

```bash
# Force redeploy
gcloud run services update backend \
  --region=us-central1 \
  --update-secrets=PADDLE_API_KEY=PADDLE_API_KEY:latest

# Or use the convenience script
./scripts/security/secrets/set-prod-secrets.sh
```

## Getting API Keys

### Paddle

1. Go to Paddle Dashboard → Developer Tools → Authentication
2. Create API key with required permissions (see docs/subscriptions/PADDLE_SETUP.md)
3. Use sandbox credentials for development
4. Use production credentials for production (after account activation)

### Gemini AI

1. Go to https://makersuite.google.com/app/apikey
2. Create API key
3. Enable Gemini API in Google Cloud Console

### Firebase

Configuration automatically available in Firebase Console.
