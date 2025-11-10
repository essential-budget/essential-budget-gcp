# Security Scripts

Security, secrets management, and configuration verification scripts.

## Directory Structure

```
security/
├── secrets/                       # Secrets management
├── verification/                  # Security verification
├── enable-container-scanning.sh   # Enable GCP container vulnerability scanning
└── reset-backend-app-password.sh  # Database password reset
```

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

### Scan for SQL Vulnerabilities
```bash
# Scan entire backend
bun scripts/security/scan-sql-injection.ts

# Scan specific directory
bun scripts/security/scan-sql-injection.ts --path apps/backend/src/routes
```

Detects two types of vulnerabilities:

**1. SQL Injection**
- String concatenation in SQL queries
- Template literals without tagged templates (`sql\`...\``)
- Dynamic identifiers without validation
- Improper use of `.unsafe()`

**2. Row-Level Security (Application-Level)**
- Missing `budget_id` filters on budget-scoped tables
- Missing `user_id` filters on user-scoped tables
- Budget queries without `budget_access` verification

**Table Security Scopes:**
- **Budget-scoped**: `items`, `accounts`, `categories`, `history`, `schedules`
  - Require: `WHERE budget_id = ${budgetId}` OR `budget_access` JOIN
- **User-scoped**: `users`, `user_budget_sort`, `user_settings`
  - Require: `WHERE user_id = ${userId}`
- **Budget access**: `budgets`
  - Require: `INNER JOIN budget_access` OR authorization function

**Suppression Comments:**
```typescript
// sql-injection-ignore: Using validated identifier
const column = validateColumn(input);

// row-security-ignore: Verified at middleware layer
const budgetId = c.get('budgetId'); // From requireBudgetAccess()
```

**Exit codes:**
- `0`: No vulnerabilities found ✅
- `1`: High severity vulnerabilities found ❌

Use in CI/CD to fail builds on security issues.

See [scan-sql-injection.ts](./scan-sql-injection.ts) for implementation details.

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
- **Database passwords**: Every 90 days
- **API keys**: When provider recommends
- **Paddle keys**: When moving from sandbox to production

### Rotation Process
```bash
# 1. Generate new secret (e.g., new password)
NEW_PASSWORD="$(openssl rand -base64 32)"

# 2. Store in Secret Manager
./scripts/security/secrets/store-secret.sh DATABASE_PASSWORD "$NEW_PASSWORD"

# 3. Update database (for DB passwords)
./scripts/security/reset-backend-app-password.sh

# 4. Redeploy Cloud Run to pick up new secret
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
