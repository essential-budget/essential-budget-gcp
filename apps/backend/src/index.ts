// Load environment variables first (only in development)
if (process.env.NODE_ENV !== 'production') {
  const dotenv = await import('dotenv');
  dotenv.config({ path: '.env.local' });
}

import { Hono } from 'hono';
import { logger } from 'hono/logger';
// Note: compress middleware disabled - CompressionStream not supported in Bun yet
// import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';

// Import route apps (Hono convention: each route file exports a Hono app)
import authApp from './routes/auth';
import subscriptionApp from './routes/subscription';
import chatApp from './routes/chat';
import budgetsApp from './routes/budgets';
import accountsApp from './routes/accounts';
import categoriesApp from './routes/categories';
import itemsApp from './routes/items';
import itemEventsApp from './routes/item-events';
import transactionsApp from './routes/transactions';
import historyApp from './routes/history';
import changesApp from './routes/changes';
import sseApp from './routes/sse';
import aiUsageApp from './routes/ai-usage';
import aiUsageAdminApp from './routes/ai-usage-admin';
import internalApp from './routes/internal';
import usersApp from './routes/users';
import legalApp from './routes/legal';
import backupApp from './routes/backup';

// Import admin routes
import adminDashboardApp from './routes/admin/dashboard';
import adminFeedbackApp from './routes/admin/feedback';
import adminIntelligenceApp from './routes/admin/intelligence';
import adminIntelligenceCollectionApp from './routes/admin/market-intelligence-collection.routes';
import adminIntelligenceProcessingApp from './routes/admin/market-intelligence-processing.routes';
import adminIntelligenceDrilldownApp from './routes/admin/market-intelligence-drilldown.routes';
import adminIntelligenceKeywordsApp from './routes/admin/market-intelligence-keywords.routes';
import adminIntelligenceExportApp from './routes/admin/market-intelligence-export.routes';
import adminUsersApp from './routes/admin/users';

// Import placeholder apps (to be implemented)
import { stripeRoutes } from './routes/stripe';
import { receiptsRoutes } from './routes/receipts';
import { groceryListRoutes } from './routes/grocery-lists';
import { pricesRoutes } from './routes/prices';
import { ocrRoutes } from './routes/ocr';
import { securityMiddleware } from './middleware/security';
import { correlationIdMiddleware } from './middleware/correlationId';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { AuthenticatedUser } from './middleware/auth';

// Create main app with proper typing
type Variables = {
  user?: DecodedIdToken | AuthenticatedUser;
  correlationId?: string;
  startTime?: number;
};

const app = new Hono<{ Variables: Variables }>();

// CORS configuration (Hono pattern) - MUST BE FIRST for preflight requests
// ALLOWED_ORIGINS must be explicitly set in environment variables (no fallback for security)
if (!process.env.ALLOWED_ORIGINS) {
  throw new Error('ALLOWED_ORIGINS environment variable is required');
}

const allowedOrigins = process.env.ALLOWED_ORIGINS.split(',').map((o) =>
  o.trim(),
);

// Global middleware (Hono convention: apply in order)
app.use('*', correlationIdMiddleware); // Add correlation ID
app.use('*', logger());
// Compression handled by Cloud Run/Load Balancer in production
// Bun doesn't support CompressionStream API yet (required by Hono's compress middleware)
// This is actually better for performance as compression at the load balancer level
// is more efficient than application-level compression
// app.use('*', compress());
app.use('*', securityMiddleware);

// Manual CORS middleware (Hono's cors() middleware seems to have issues with Bun)
app.use('*', async (c, next) => {
  const origin = c.req.header('origin');

  if (origin && allowedOrigins.includes(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS, PATCH',
    );
    c.header(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Correlation-ID, X-Request-ID, X-Trace-ID',
    );
  }

  // Handle preflight requests
  if (c.req.method === 'OPTIONS') {
    return c.body(null, 204);
  }

  await next();
});

// Health check (root level)
app.get('/health', (c) =>
  c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }),
);

// Mount sub-applications (Hono convention: use route() for sub-apps)
app.route('/api', authApp);
app.route('/api/subscription', subscriptionApp);
app.route('/api/chat', chatApp);
app.route('/api/budgets', budgetsApp);
app.route('/api/users', usersApp);
app.route('/api', transactionsApp); // Routes are /api/transactions
app.route('/api/ai-usage', aiUsageApp);
app.route('/api/ai-usage-admin', aiUsageAdminApp);

// Mount core budget tracker APIs
app.route('/api', accountsApp); // Routes are /api/budgets/:budgetId/accounts
app.route('/api', categoriesApp); // Routes are /api/budgets/:budgetId/categories
app.route('/api', itemsApp); // Routes are /api/budgets/:budgetId/items
app.route('/api', itemEventsApp); // Routes are /api/budgets/:budgetId/item-events
app.route('/api', historyApp); // Routes are /api/budgets/:budgetId/history
app.route('/api', changesApp); // Routes are /api/budgets/:budgetId/changes

// Mount SSE for real-time updates
app.route('/api', sseApp); // Routes are /api/sse/events

// Mount internal routes (for Pub/Sub, health checks, etc.)
app.route('/internal', internalApp); // Routes are /internal/*

// Mount legal/compliance and backup routes
app.route('/api/legal', legalApp); // Routes are /api/legal/*
app.route('/api/backup', backupApp); // Routes are /api/backup/*

// Mount admin routes (protected by admin middleware)
app.route('/api/admin/dashboard', adminDashboardApp);
app.route('/api/admin/feedback', adminFeedbackApp);
app.route('/api/admin/market-intelligence', adminIntelligenceApp); // Changed from /intelligence to /market-intelligence
app.route('/api/admin/market-intelligence', adminIntelligenceCollectionApp);
app.route('/api/admin/market-intelligence', adminIntelligenceProcessingApp);
app.route('/api/admin/market-intelligence', adminIntelligenceDrilldownApp);
app.route('/api/admin/market-intelligence', adminIntelligenceKeywordsApp);
app.route('/api/admin/market-intelligence', adminIntelligenceExportApp);
app.route('/api/admin/users', adminUsersApp);

// Legacy routes (to be refactored)
app.route('/api/stripe', stripeRoutes);
app.route('/api/receipts', receiptsRoutes);
app.route('/api/grocery-lists', groceryListRoutes);
app.route('/api/prices', pricesRoutes);
app.route('/api/ocr', ocrRoutes);

// 404 handler (Hono convention)
app.notFound((c) => {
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
  // Handle HTTPException specifically
  if (err instanceof HTTPException) {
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

// Initialize Pub/Sub service
import { pubsubService } from './services/pubsub';
try {
  await pubsubService.initialize();
  console.log('✅ Pub/Sub service initialized');
} catch (error) {
  console.error('❌ Pub/Sub initialization failed:', error);
  // Don't exit - allow server to start without Pub/Sub in development
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
}

console.log(`🚀 Server starting on port ${port}`);
console.log(`📝 Environment: ${process.env.NODE_ENV}`);
console.log(`🔗 ALLOWED_ORIGINS: ${process.env.ALLOWED_ORIGINS}`);

// Export for Bun (Hono convention for Bun)
export default {
  port,
  fetch: app.fetch,
  idleTimeout: 120, // 120 seconds (2 minutes) to allow for slow Firebase token verification
};
