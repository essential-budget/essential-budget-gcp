/**
 * Test Preload Script
 *
 * Sets up environment variables needed for tests that import modules
 * with database dependencies. This runs before any test file is loaded.
 */

// Set NODE_ENV to development to enable lazyConnect for Redis (prevents connection errors)
process.env.NODE_ENV = 'development';

// Force the AI provider singleton (exported from ai-providers/index.ts) to
// resolve to MockAIProvider instead of GeminiProvider. Without this, simply
// importing TrackedAIProvider triggers GeminiProvider construction at module
// load time — which can hit a circular-init failure depending on the
// dependency graph, and also tries to read GEMINI_API_KEY from the env.
// Unit tests that need a specific AI response inject their own stub via
// TrackedAIProvider's optional `provider` constructor argument; this just
// keeps the default singleton inert.
process.env.TEST_AI_MOCK = process.env.TEST_AI_MOCK || 'true';

// Set DATABASE_URL to prevent db/config from throwing during test loading
// This URL is not used - tests should mock database dependencies
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://localhost:5432/test';

// env.ts requires these at module-load time (getRequiredEnv). Provide
// non-functional placeholders so module imports don't throw during unit
// tests that load files which transitively pull env.ts.
process.env.FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || 'test-project';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:4000';

// Set Paddle price IDs for tests that use transaction-processor
process.env.PADDLE_CREDITS_100_PRICE_ID =
  process.env.PADDLE_CREDITS_100_PRICE_ID || 'pri_100';
process.env.PADDLE_CREDITS_250_PRICE_ID =
  process.env.PADDLE_CREDITS_250_PRICE_ID || 'pri_250';
process.env.PADDLE_CREDITS_500_PRICE_ID =
  process.env.PADDLE_CREDITS_500_PRICE_ID || 'pri_500';
process.env.PADDLE_CREDITS_1000_PRICE_ID =
  process.env.PADDLE_CREDITS_1000_PRICE_ID || 'pri_1000';
// "500 AI Credits" one-time pack (v2 pricing D8)
process.env.PADDLE_AI_CREDITS_PRICE_ID =
  process.env.PADDLE_AI_CREDITS_PRICE_ID || 'pri_ai_500';
