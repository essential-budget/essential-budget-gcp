# Essential Budget App - Backend

Next.js backend API for the Essential Budget mobile application.

## Overview

This backend provides:
- REST API endpoints for the mobile app
- AI integration (Gemini/OpenAI)
- Stripe subscription management
- Firebase authentication and Firestore integration
- Automatic deployment to Google Cloud Run

## Development

### Prerequisites

1. Copy `.env.example` to `.env.local`
2. Fill in required environment variables (see below)

### Environment Variables

See `.env.example` for all required variables:
- **Stripe**: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- **AI**: `GEMINI_API_KEY`
- **Firebase**: `FIREBASE_SERVICE_ACCOUNT_KEY` (see .env.example for instructions)
- **CORS**: `ALLOWED_ORIGINS` (defaults work for localhost)

### Run Locally

From the monorepo root:
```bash
npm run dev  # Runs both frontend and backend
```

Or run just the backend:
```bash
npm run dev:backend  # Runs on http://localhost:3000
```

## API Endpoints

- `GET /health` - Health check
- `POST /api/ai/process-transactions` - Process transactions with AI
- `POST /api/subscription/checkout` - Create Stripe checkout session
- `POST /api/subscription/portal` - Access Stripe customer portal
- `POST /api/subscription/webhook` - Stripe webhook handler

## Deployment

### Automatic Deployment (Recommended)

Push or merge to the `main` branch - GitHub Actions handles everything.

### Environment Variables in Production

Production environment variables must be set directly on the Cloud Run service:

**Option 1: Using the Script (Recommended)**

The `backend.env.yaml` file is a template for non-sensitive environment variables. Edit it with your values:

```yaml
# backend.env.yaml - Template for Cloud Run environment variables
# IMPORTANT: Only put non-sensitive configuration here, NO SECRETS!
NODE_ENV: production
FRONTEND_URL: https://my.eb.app
FIREBASE_PROJECT_ID: your-project-id
FIREBASE_DATABASE_ID: your-database-id
ALLOWED_ORIGINS: https://my.eb.app,https://your-domain.web.app,http://localhost:4000
```

Then apply to Cloud Run:
```bash
./scripts/update-backend-env-vars.sh
```

Why use YAML? It handles special characters (like commas in ALLOWED_ORIGINS) that would break command-line parsing.

**Option 2: Using gcloud CLI**
```bash
# For simple values without special characters:
gcloud run services update backend \
  --region=us-central1 \
  --update-env-vars KEY1=value1,KEY2=value2

# For values with commas or special characters, use env-vars-file:
gcloud run services update backend \
  --region=us-central1 \
  --env-vars-file=backend.env.yaml
```

**Option 3: Using Google Cloud Console**
1. Go to [Cloud Run Console](https://console.cloud.google.com/run)
2. Click on the `backend` service
3. Click "Edit & Deploy New Revision"
4. Go to "Variables & Secrets" tab
5. Add/update environment variables
6. Click "Deploy"

**Secrets** are managed via Google Secret Manager and configured separately:
```bash
gcloud run services update backend \
  --region=us-central1 \
  --update-secrets KEY=secret-name:latest
```

**Note**: The GitHub Actions workflow (`.github/workflows/deploy-backend.yml`) does NOT set environment variables during deployment. All env vars must be configured directly on the Cloud Run service as shown above.

## Architecture

- **Framework**: Next.js 15 with App Router
- **Authentication**: Firebase Admin SDK
- **Database**: Firestore
- **Deployment**: Docker container on Google Cloud Run
- **CI/CD**: GitHub Actions

## Security

- All API routes require Firebase authentication (except `/health` and webhooks)
- Premium features require active subscription
- CORS configured for specific origins only
- Secrets stored in Google Secret Manager

## Testing

```bash
# Type checking
npm run type-check

# Build test
npm run build:backend

# Local development server
npm run dev:backend
```

## Monitoring

```bash
# View production logs
npm run cloud-run:logs

# Check service status
gcloud run services describe backend --region us-central1
```

## Related Documentation

- [Main README](../../README.md) - Project overview
- [GitHub Actions Setup](.github/workflows/README.md) - CI/CD configuration
- [Cloud Run Deployment](../../docs/CLOUD_RUN_DEPLOYMENT.md) - Deployment details