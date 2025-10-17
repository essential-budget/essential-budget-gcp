# Security Scripts

Security, secrets management, and configuration verification scripts.

## Directory Structure

```
security/
├── secrets/                       # Secrets management
├── verification/                  # Security verification
└── reset-backend-app-password.sh # Database password reset
```

## Secrets Management

### Initial Setup
```bash
./scripts/security/secrets/setup-secrets.sh
```
Interactive setup wizard for:
- Stripe API keys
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
./scripts/security/secrets/store-secret.sh STRIPE_SECRET_KEY "sk_test_..."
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
Checks `.env.local` for:
- ✅ All required secrets present
- ✅ Correct format (e.g., `sk_test_` for Stripe test keys)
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
- **Stripe keys**: When moving from test to live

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
- `STRIPE_SECRET_KEY` - Stripe API secret key
- `STRIPE_WEBHOOK_SECRET` - Stripe webhook signing secret
- `GEMINI_API_KEY` - Google Gemini AI API key
- `DATABASE_PASSWORD` - PostgreSQL password for `backend-app` user

### Optional Secrets
- `SENTRY_DSN` - Error tracking (if using Sentry)
- `REDIS_URL` - Redis connection (if using Redis)

## Security Best Practices

### ✅ Do
- Store all secrets in Secret Manager (never in code)
- Use `.env.local` for local development only
- Run verification scripts before deployment
- Rotate secrets on a schedule
- Use separate keys for test/prod environments

### ❌ Don't
- Commit secrets to git (`.env.local` is gitignored)
- Share `.env.local` files via Slack/email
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
  --update-secrets=STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest

# Or use the convenience script
./scripts/security/secrets/set-prod-secrets.sh
```

## Getting API Keys

### Stripe
1. Go to https://dashboard.stripe.com/apikeys
2. Create test keys for development
3. Create live keys for production (after account activation)

### Gemini AI
1. Go to https://makersuite.google.com/app/apikey
2. Create API key
3. Enable Gemini API in Google Cloud Console

### Firebase
Configuration automatically available in Firebase Console.
