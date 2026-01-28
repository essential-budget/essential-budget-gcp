/**
 * Test Preload Script
 *
 * Sets up environment variables needed for tests that import modules
 * with database dependencies. This runs before any test file is loaded.
 */

// Set NODE_ENV to development to enable lazyConnect for Redis (prevents connection errors)
process.env.NODE_ENV = 'development';

// Set DATABASE_URL to prevent db/config from throwing during test loading
// This URL is not used - tests should mock database dependencies
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://localhost:5432/test';

// Set Paddle price IDs for tests that use transaction-processor
process.env.PADDLE_CREDITS_100_PRICE_ID = process.env.PADDLE_CREDITS_100_PRICE_ID || 'pri_100';
process.env.PADDLE_CREDITS_250_PRICE_ID = process.env.PADDLE_CREDITS_250_PRICE_ID || 'pri_250';
process.env.PADDLE_CREDITS_500_PRICE_ID = process.env.PADDLE_CREDITS_500_PRICE_ID || 'pri_500';
process.env.PADDLE_CREDITS_1000_PRICE_ID = process.env.PADDLE_CREDITS_1000_PRICE_ID || 'pri_1000';
