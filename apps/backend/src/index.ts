// coverage-ignore-file: composition root / server wiring. This file mounts route
// apps and configures global middleware; it has no unit-testable logic of its own
// and is exercised by the backend integration suite + e2e smoke (the loop's --full
// gate), not by the unit-coverage run. The diff-coverage gate (scripts/dev/
// diff-coverage-check.ts) honours this marker, so adding a route mount here does
// not register as an untested source change.
//
// Load environment variables ONLY in local development
// In production (Cloud Run), all env vars are set via backend.env.yaml and Dockerfile
// In test (integration tests), env vars are set by the test runner script
// The Dockerfile sets ENV NODE_ENV=production, so this block never runs in production
//
// `isDevelopment()` is the single is-dev definition (strict === 'development').
// The extra `!process.env.NODE_ENV` here is NOT a privilege gate — it only
// loads the local `.env.local` convenience file when nothing is configured yet;
// it grants no dev-only behavior on its own.
if (isDevelopment() || !process.env.NODE_ENV) {
  const dotenv = await import('dotenv');
  dotenv.config({ path: '.env.local' });
}

import { isDevelopment } from './lib/config/environment';
import { Hono } from 'hono';
import { logger } from 'hono/logger';
// Note: compress middleware disabled - CompressionStream not supported in Bun yet
// import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { isVersionConflictError } from './errors/version-conflict.error';

// Import route apps (Hono convention: each route file exports a Hono app)
import authApp from './routes/auth';
import subscriptionApp from './routes/subscription';
import budgetsApp from './routes/budgets';
import accountsApp from './routes/accounts';
import categoriesApp from './routes/categories';
import flowsApp from './routes/flows';
import historyApp from './routes/history';
import changesApp from './routes/changes';
import receiptsApp from './routes/receipts';
import receiptSharingApp from './routes/receipt-sharing.routes';
import shoppingListsApp from './routes/shopping-lists';
import recipesApp from './routes/recipes';
import publishingApp from './routes/publishing';
import publishedApp from './routes/published';
import productMappingsApp from './routes/product-mappings';
import sseApp from './routes/sse';
import ssePingApp from './routes/sse-ping';
import aiUsageApp from './routes/ai-usage';
import cronJobsApp from './routes/cron-jobs';
import internalRoutes from './routes/internal.routes';
import usersApp from './routes/users';
import homeApp from './routes/home';
import legalApp from './routes/legal';
import backupApp from './routes/backup';
import bulkResolutionApp from './routes/bulk-resolution';
import geolocationApp from './routes/geolocation';
import errorsApp from './routes/errors';
import statsApp from './routes/stats';
import themesApp from './routes/themes';
import iconSetsApp from './routes/icon-sets';
import generationApp from './routes/theme-generation.routes';
import fontsApp from './routes/fonts';
import profilesApp from './routes/profiles';
import notificationsApp from './routes/notifications.routes';
import pushApp from './routes/push.routes';
import invitesApp from './routes/budget-invites.routes';
import blockedUsersApp from './routes/blocked-users.routes';
import { adminUsersApp } from './routes/admin-users.routes';
import { adminSupportApp } from './routes/admin-support.routes';
import supportApp from './routes/support.routes';
import { defaultCacheControl } from './middleware/cache-control';
import onboardingApp from './routes/onboarding.routes';
import creditsApp from './routes/credits';
import plaidApp from './routes/plaid';
import plaidWebhook from './routes/webhooks/plaid.webhook';

// Import audit flush worker for stats
import {
  startAuditFlushWorker,
  stopAuditFlushWorker,
  forceFlushAuditBuffer,
} from './workers/audit-flush';

import { securityMiddleware } from './middleware/security';
import { correlationIdMiddleware } from './middleware/correlationId';
import { getCorsHeaders, parseAllowedOrigins } from './middleware/cors';
import {
  processTelemetryMiddleware,
  startProcessTelemetry,
} from './services/process-telemetry';
import { sseManager } from './services/sse-manager';
import { redisService } from './services/redis';
import { createGracefulShutdown } from './lib/shutdown';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { AuthenticatedUser } from './middleware/auth';

// Create main app with proper typing
type Variables = {
  user?: DecodedIdToken | AuthenticatedUser;
  correlationId?: string;
  startTime?: number;
};

const app = new Hono<{ Variables: Variables }>();

// CORS configuration (Hono pattern) - MUST BE FIRST for preflight requests.
// ALLOWED_ORIGINS must be explicitly set in environment variables (no fallback for security).
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

// Global middleware (Hono convention: apply in order)

// Manual CORS middleware (Hono's cors() middleware seems to have issues with Bun)
// MUST BE FIRST to handle preflight requests immediately
app.use('*', async (c, next) => {
  const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins, {
    includeMaxAge: true,
  });

  // Handle preflight requests immediately. Cache the preflight result so a
  // repeated cross-origin request skips the extra OPTIONS round-trip (browsers
  // cap this: Chrome ~2h, Firefox ~24h). The allowed methods/headers are static.
  if (c.req.method === 'OPTIONS') {
    if (corsHeaders) {
      for (const [name, value] of Object.entries(corsHeaders)) {
        c.header(name, value);
      }
    }

    return c.body(null, 204);
  }

  await next();

  // Apply CORS after the route has produced its response. Custom responses such
  // as the SSE stream replace earlier context headers, while after-route headers
  // are merged into the actual response like the security middleware.
  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      c.header(name, value);
    }
  }
});

app.use('*', processTelemetryMiddleware); // In-flight request tracking for diagnostics
app.use('*', correlationIdMiddleware); // Add correlation ID
app.use('*', logger());
// Compression handled by Cloud Run/Load Balancer in production
// Bun doesn't support CompressionStream API yet (required by Hono's compress middleware)
// This is actually better for performance as compression at the load balancer level
// is more efficient than application-level compression
// app.use('*', compress());
app.use('*', securityMiddleware);
app.use('/api/*', defaultCacheControl); // No response cacheable unless a route opts in (CDN safety, B-L2)

// Mount sub-applications (Hono convention: use route() for sub-apps)
// IMPORTANT: Mount unauthenticated routes FIRST before apps with wildcard auth middleware
app.route('/api/geolocation', geolocationApp); // UNAUTHENTICATED - must be before auth routes
app.route('/api/webhooks/plaid', plaidWebhook); // UNAUTHENTICATED - server-to-server webhook
app.route('/api/published', publishedApp); // UNAUTHENTICATED - public read of a published list/recipe snapshot by slug (D8); must be before auth routes

app.route('/api', authApp); // Includes /api/health (unauthenticated, Cloud Run probe) and auth endpoints
app.route('/api', statsApp); // Analytics stats endpoint (same API key as sys-check)
// Sys-check-key-only, server-to-server ban flow. MUST be mounted before the
// apps below that register wildcard authMiddleware on /api/*: when mounted
// after them (as it was until 2026-06-11), every key-only call was rejected
// 401 AUTH_REQUIRED before requireSysCheckKey ever ran.
app.route('/api/admin/users', adminUsersApp); // Routes are /api/admin/users/*
// Staff support desk: requireAdminKey -> requireAuth -> requireStaff on every
// route. Same rule as the ban flow above: mounted BEFORE the wildcard-auth
// apps so a request with neither token nor key answers 401 ADMIN_KEY_REQUIRED
// from its own chain, never AUTH_REQUIRED from a stranger's middleware.
app.route('/api/admin/support', adminSupportApp); // Routes are /api/admin/support/*
app.route('/api/support', supportApp); // Routes are /api/support/* (user side, requireAuth)
app.route('/api/subscription', subscriptionApp);
app.route('/api/budgets', budgetsApp);
app.route('/api/users', usersApp);
app.route('/api/home', homeApp); // Dashboard aggregate plus legacy per-card recent routes
app.route('/api/ai-usage', aiUsageApp);

// Mount core budget tracker APIs
app.route('/api', accountsApp); // Routes are /api/budgets/:budgetId/accounts
app.route('/api', categoriesApp); // Routes are /api/budgets/:budgetId/categories
app.route('/api', flowsApp); // Routes are /api/budgets/:budgetId/flows
app.route('/api', historyApp); // Routes are /api/budgets/:budgetId/history
app.route('/api', changesApp); // Routes are /api/budgets/:budgetId/changes
app.route('/api', receiptsApp); // Routes are /api/budgets/:budgetId/receipts
app.route('/api/receipt-sharing', receiptSharingApp); // Account-level "share my receipts" toggle
app.route('/api', shoppingListsApp); // Routes are /api/budgets/:budgetId/shopping-lists
app.route('/api', recipesApp); // Routes are /api/budgets/:budgetId/recipes
app.route('/api', publishingApp); // Routes are /api/budgets/:budgetId/{shopping-lists,recipes}/:id/publish + /api/published-by-me
app.route('/api', productMappingsApp); // Routes are /api/budgets/:budgetId/product-mappings
app.route('/api', bulkResolutionApp); // Routes are /api/budgets/bulk-resolve-transactions

// Mount SSE for real-time updates.
// The liveness ping app MUST be mounted before sseApp: it carries a
// lightweight Firebase-only auth on its /ping route, so a high-frequency ping
// never runs sseApp's DB-backed authMiddleware. Requests for /stream and /ack
// fall through to sseApp (the ping app has no matching route for them).
app.route('/api/sse', ssePingApp); // Route is /api/sse/ping
app.route('/api/sse', sseApp); // Routes are /api/sse/stream, /api/sse/ack

// Mount cron job routes (for Cloud Scheduler automated tasks)
app.route('/cron', cronJobsApp); // Routes are /cron/*

// Service-to-service routes for the scheduled-jobs project. Jobs run in their
// own GCP project and can reach Cloud SQL, Secret Manager and Artifact
// Registry cross-project on IAM alone, but NOT Memorystore, which is on a
// private range inside this project's VPC. This is the one thing they ask the
// API to do for them. Token-authenticated, not user-authenticated.
app.route('/internal', internalRoutes); // Routes are /internal/*

// Mount legal/compliance and backup routes
app.route('/api/legal', legalApp); // Routes are /api/legal/*
app.route('/api/backup', backupApp); // Routes are /api/backup/*

// Mount error logging routes
app.route('/api/errors', errorsApp); // Routes are /api/errors/*

// Mount theme and icon set routes
app.route('/api/themes', themesApp); // Routes are /api/themes/*
app.route('/api/icon-sets', iconSetsApp); // Routes are /api/icon-sets/*
app.route('/api/fonts', fontsApp); // Routes are /api/fonts/* (Google Fonts validation)
app.route('/api/generate', generationApp); // Routes are /api/generate/* (AI generation endpoints)
app.route('/api/profiles', profilesApp); // Routes are /api/profiles/* (Public creator profiles)

// Mount notification and invite management routes
app.route('/api/notifications', notificationsApp); // Routes are /api/notifications/*
app.route('/api/push', pushApp); // Routes are /api/push/* (FCM token lifecycle)
app.route('/api/invites', invitesApp); // Routes are /api/invites/*
app.route('/api/blocked-users', blockedUsersApp); // Routes are /api/blocked-users/*
app.route('/api/onboarding', onboardingApp); // Routes are /api/onboarding/*
app.route('/api/credits', creditsApp); // Routes are /api/credits/*
app.route('/api/plaid', plaidApp); // Routes are /api/plaid/* (Premium required)

// 404 handler (Hono convention)
app.notFound((c) => {
  // Set CORS headers on 404 responses
  const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins);
  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      c.header(name, value);
    }
  }

  return c.json(
    {
      error: 'Not Found',
      path: c.req.path,
    },
    404,
  );
});

// Global error handler (Hono convention: handle HTTPException)
app.onError((err, c) => {
  // Set CORS headers on error responses
  const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins);
  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      c.header(name, value);
    }
  }

  // Handle version conflict errors (optimistic locking)
  if (isVersionConflictError(err)) {
    return c.json(
      {
        error: err.message,
        code: err.code,
        currentVersion: err.currentVersion,
        currentData: err.currentData,
      },
      409,
    );
  }

  // Handle HTTPException specifically
  if (err instanceof HTTPException) {
    // For rate limit errors, include the cause data (resetDate, etc.) in the response
    const cause = err.cause as Record<string, unknown> | undefined;
    if (cause && typeof cause === 'object') {
      return c.json(
        {
          error: err.message,
          ...cause,
        },
        err.status,
      );
    }
    return err.getResponse();
  }

  // Log unexpected errors
  console.error(`Error handling request ${c.req.path}:`, err);

  // Return appropriate error response
  return c.json(
    {
      error: 'Internal Server Error',
      message:
        process.env.NODE_ENV === 'development'
          ? err.message
          : 'An error occurred',
    },
    500,
  );
});

// Port configuration
// In development, default to 3000. In production, PORT is set by Cloud Run.
const port =
  process.env.NODE_ENV === 'development'
    ? parseInt(process.env.PORT || '3000')
    : parseInt(process.env.PORT!); // In production, PORT must be set by Cloud Run

// Validate environment on startup
import { validateEnvironment } from './lib/config/env';
try {
  validateEnvironment();
  console.log('✅ Environment validation passed');
} catch (error) {
  console.error('❌ Environment validation failed:', error);
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
}

// Start the audit flush worker (flushes buffered events to PostgreSQL)
startAuditFlushWorker();

// Start process telemetry (emits [TELEMETRY] Process snapshot every 60s).
// Added 2026-04-23 to diagnose state-accumulation causing 429 incidents.
// See docs/production-incidents/2026-04-22-429-too-many-requests.md
startProcessTelemetry();

console.log(`🚀 Server starting on port ${port}`);
console.log(`📝 Environment: ${process.env.NODE_ENV}`);
console.log(`🔗 ALLOWED_ORIGINS: ${process.env.ALLOWED_ORIGINS}`);

// Graceful shutdown - notify SSE clients and flush the audit buffer before
// exit. The ordered, idempotent teardown lives in ./lib/shutdown so it can be
// unit-tested in isolation (this file boots the whole server on import). Here we
// just wire the real singletons and register the OS signal handlers. The guard
// inside matters in local dev, where `concurrently --kill-others` makes each
// backend receive the terminal's SIGINT *and* a follow-up SIGTERM - firing the
// handler twice and, before the guard, tearing down over already-closed Redis.
const gracefulShutdown = createGracefulShutdown({
  shutdownSse: () => sseManager.shutdown(),
  stopAuditWorker: stopAuditFlushWorker,
  flushAuditBuffer: forceFlushAuditBuffer,
  shutdownRedis: () => redisService.shutdown(),
  exit: (code) => process.exit(code),
});

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Dual listener mode: when USE_HTTP2=1, accept both HTTP/1.1 probes and h2c
// user traffic on the same plaintext port. Used in two places:
//   - Local integration tests (TEST_PROTOCOL=http2 used to set this; the
//     test harness now exports USE_HTTP2=1 instead)
//   - Staging Cloud Run when var.use_http2 = true (Terraform sets USE_HTTP2=1
//     in the service env vars, paired with --use-http2 on the service)
//   - Production Cloud Run when deploy-backend.yml sets USE_HTTP2=1 and
//     deploys the service with --use-http2.
const isHttp2Mode = process.env.USE_HTTP2 === '1';

if (isHttp2Mode) {
  const { serveDualProtocol } = await import('./server/dual-protocol-listener');
  serveDualProtocol(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      console.log(
        `🚀 (dual HTTP/1.1 + h2c) Server listening on port ${info.port}`,
      );
    },
  );
}

// Export for Bun (Hono convention for Bun). When USE_HTTP2=1, suppress the
// default export so Bun.serve does not try to bind the same port we just took above.
export default isHttp2Mode
  ? undefined
  : {
      port,
      fetch: app.fetch,
      idleTimeout: 120, // 120 seconds (2 minutes) to allow for slow Firebase token verification
    };
