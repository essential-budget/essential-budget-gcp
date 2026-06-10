/**
 * PlaidRateLimiter provides distributed rate limiting for Plaid API calls.
 *
 * Uses Redis sliding window counters to coordinate rate limits across
 * multiple Cloud Run instances. This prevents exceeding Plaid's API limits
 * (100 requests/minute per endpoint) by using conservative limits at 80%.
 *
 * Redis Key Pattern: plaid:ratelimit:{endpoint}:{minute_window}
 * TTL: 70 seconds (60s window + 10s buffer)
 */
import { redisService } from './redis';

/**
 * Rate limits per endpoint (80% of Plaid's actual limits of 100/min)
 */
const ENDPOINT_LIMITS: Record<string, number> = {
  '/link/token/create': 80,
  '/item/public_token/exchange': 80,
  '/transactions/sync': 80,
  '/accounts/balance/get': 80,
  '/accounts/get': 80,
  '/item/remove': 80,
  default: 50,
};

export class PlaidRateLimiter {
  /**
   * Checks if a request is within rate limits.
   * Increments the counter atomically.
   *
   * @param endpoint - The Plaid API endpoint being called
   * @returns true if request is allowed, false if rate limited
   */
  async checkRateLimit(endpoint: string): Promise<boolean> {
    const redis = redisService.getPublisher();
    const minuteWindow = Math.floor(Date.now() / 60000);
    const key = `plaid:ratelimit:${endpoint}:${minuteWindow}`;

    try {
      const count = await redis.incr(key);

      // Always set expire to self-heal if a previous expire was missed.
      // This is idempotent and avoids the race where process crashes
      // after INCR but before EXPIRE when count === 1.
      await redis.expire(key, 70);

      const limit = ENDPOINT_LIMITS[endpoint] ?? ENDPOINT_LIMITS.default;

      if (count > limit) {
        console.warn(
          `[PlaidRateLimiter] Rate limit exceeded for ${endpoint}: ${count}/${limit}`,
        );
        return false;
      }

      return true;
    } catch (error) {
      console.error('[PlaidRateLimiter] Redis error, blocking request:', error);
      return false;
    }
  }

  /**
   * Checks current rate limit status without incrementing the counter.
   * Used by waitForRateLimit to avoid inflating counts during retries.
   *
   * @param endpoint - The Plaid API endpoint being checked
   * @returns true if a request would be allowed, false if rate limited
   */
  async isWithinRateLimit(endpoint: string): Promise<boolean> {
    const redis = redisService.getPublisher();
    const minuteWindow = Math.floor(Date.now() / 60000);
    const key = `plaid:ratelimit:${endpoint}:${minuteWindow}`;

    try {
      const current = parseInt((await redis.get(key)) || '0', 10);
      const limit = ENDPOINT_LIMITS[endpoint] ?? ENDPOINT_LIMITS.default;
      return current < limit;
    } catch (error) {
      console.error('[PlaidRateLimiter] Redis error checking limit:', error);
      return false;
    }
  }

  /**
   * Waits for rate limit with exponential backoff.
   * Throws after max retries.
   *
   * @param endpoint - The Plaid API endpoint
   * @param maxRetries - Maximum retry attempts (default 5)
   */
  async waitForRateLimit(
    endpoint: string,
    maxRetries: number = 5,
  ): Promise<void> {
    // First attempt: use checkRateLimit which increments the counter
    const allowed = await this.checkRateLimit(endpoint);
    if (allowed) {
      return;
    }

    // Subsequent attempts: use isWithinRateLimit (read-only) to avoid
    // inflating the counter on each retry, then increment only when allowed
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const delay = Math.pow(2, attempt - 1) * 1000;
      console.log(
        `[PlaidRateLimiter] Rate limited on ${endpoint}, waiting ${delay}ms (attempt ${attempt}/${maxRetries})`,
      );
      await this.sleep(delay);

      const withinLimit = await this.isWithinRateLimit(endpoint);
      if (withinLimit) {
        // Now increment to claim the slot
        const claimed = await this.checkRateLimit(endpoint);
        if (claimed) {
          return;
        }
      }
    }

    throw new PlaidRateLimitExceededError(
      `Rate limit exceeded for ${endpoint} after ${maxRetries} retries`,
    );
  }

  /**
   * Gets current rate limit status for monitoring
   */
  async getRateLimitStatus(endpoint: string): Promise<{
    current: number;
    limit: number;
    remaining: number;
    resetInSeconds: number;
  }> {
    const redis = redisService.getPublisher();
    const minuteWindow = Math.floor(Date.now() / 60000);
    const key = `plaid:ratelimit:${endpoint}:${minuteWindow}`;

    try {
      const current = parseInt((await redis.get(key)) || '0', 10);
      const limit = ENDPOINT_LIMITS[endpoint] ?? ENDPOINT_LIMITS.default;
      const ttl = await redis.ttl(key);

      return {
        current,
        limit,
        remaining: Math.max(0, limit - current),
        resetInSeconds: ttl > 0 ? ttl : 60,
      };
    } catch (error) {
      console.error('[PlaidRateLimiter] Failed to get status:', error);
      return {
        current: 0,
        limit: ENDPOINT_LIMITS[endpoint] ?? ENDPOINT_LIMITS.default,
        remaining: 0,
        resetInSeconds: 60,
      };
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export class PlaidRateLimitExceededError extends Error {
  readonly code = 'RATE_LIMIT_EXCEEDED';
  readonly statusCode = 429;

  constructor(message: string = 'Plaid rate limit exceeded') {
    super(message);
    this.name = 'PlaidRateLimitExceededError';
  }
}

let _rateLimiter: PlaidRateLimiter | null = null;

/**
 * Get rate limiter singleton
 */
export function getPlaidRateLimiter(): PlaidRateLimiter {
  if (!_rateLimiter) {
    _rateLimiter = new PlaidRateLimiter();
  }
  return _rateLimiter;
}
