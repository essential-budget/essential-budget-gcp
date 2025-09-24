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

Production environment variables are managed in two places:
1. **Non-sensitive**: `cloudbuild.yaml` line 71
2. **Secrets**: Google Secret Manager (referenced in `cloudbuild.yaml` line 85)

To add new variables:
- **Non-sensitive**: Edit `cloudbuild.yaml` and push to main
- **Secrets**: Create in Secret Manager, add to `cloudbuild.yaml`, push to main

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

# Local Docker test
npm run cloud-run:test-local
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