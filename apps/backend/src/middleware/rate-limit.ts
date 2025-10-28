/**
 * Rate Limiting Middleware
 * Protects against DDoS attacks and excessive API usage
 *
 * ⚠️ WARNING: This in-memory rate limiter does NOT work with multiple Cloud Run instances!
 * Each instance has its own rate limit counters, allowing users to bypass limits.
 *
 * TODO: Implement distributed rate limiting using PostgreSQL rate_limit_log table
 * - Replace in-memory RateLimitStore with database queries
 * - Use rate_limit_log table for persistent, shared state across instances
 * - See migration 004_drop_feature_flags.sql for implementation notes
 *
 * Current behavior: Rate limits are PER INSTANCE, not per user globally
 */

import type { Context, Next } from 'hono';
import { HTTPException } from 'hono/http-exception';

/**
 * Rate limit configuration
 */
interface RateLimitConfig {
  windowMs: number;           // Time window in milliseconds
  maxRequests: number;         // Maximum requests per window
  keyGenerator?: (c: Context) => string;  // Function to generate rate limit key
  skipSuccessfulRequests?: boolean;       // Skip counting successful requests
  skipFailedRequests?: boolean;           // Skip counting failed requests
  message?: string;            // Custom error message
  headers?: boolean;           // Add rate limit headers
}

/**
 * In-memory store for rate limit data
 * ⚠️ WARNING: Does NOT work with multiple instances - use rate_limit_log table instead
 */
class RateLimitStore {
  private store = new Map<string, { count: number; resetTime: number }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private cleanupInterval: any; // Timer type varies by runtime (NodeJS.Timeout | number)

  constructor() {
    // Clean up expired entries every minute
    // eslint-disable-next-line no-undef
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, data] of this.store.entries()) {
        if (data.resetTime < now) {
          this.store.delete(key);
        }
      }
    }, 60000);
  }

  increment(key: string, windowMs: number): { count: number; resetTime: number; remaining: number; maxRequests: number } {
    const now = Date.now();
    const resetTime = now + windowMs;

    const existing = this.store.get(key);
    if (existing && existing.resetTime > now) {
      existing.count++;
      return { ...existing, remaining: 0, maxRequests: 0 };
    } else {
      const data = { count: 1, resetTime };
      this.store.set(key, data);
      return { ...data, remaining: 0, maxRequests: 0 };
    }
  }

  get(key: string): { count: number; resetTime: number } | undefined {
    const data = this.store.get(key);
    if (data && data.resetTime > Date.now()) {
      return data;
    }
    return undefined;
  }

  reset(key: string): void {
    this.store.delete(key);
  }

  destroy(): void {
    // eslint-disable-next-line no-undef
    clearInterval(this.cleanupInterval);
    this.store.clear();
  }
}

// Global store instance
const globalStore = new RateLimitStore();

/**
 * Default key generator - uses IP address and user ID if available
 */
function defaultKeyGenerator(c: Context): string {
  const ip = c.req.header('x-forwarded-for') ||
             c.req.header('x-real-ip') ||
             'unknown';

  const user = c.get('user');
  const userId = user?.uid || user?.id || 'anonymous';

  return `${ip}:${userId}`;
}

/**
 * Create rate limiting middleware
 */
export function rateLimit(config: RateLimitConfig) {
  const {
    windowMs,
    maxRequests,
    keyGenerator = defaultKeyGenerator,
    skipSuccessfulRequests = false,
    skipFailedRequests = false,
    message = 'Too many requests, please try again later.',
    headers = true,
  } = config;

  return async (c: Context, next: Next) => {
    const key = keyGenerator(c);

    // Check current rate limit
    const current = globalStore.get(key);
    const now = Date.now();

    if (current) {
      const remaining = Math.max(0, maxRequests - current.count);
      const resetTime = current.resetTime;
      const retryAfter = Math.ceil((resetTime - now) / 1000);

      // Add rate limit headers
      if (headers) {
        c.header('X-RateLimit-Limit', String(maxRequests));
        c.header('X-RateLimit-Remaining', String(remaining));
        c.header('X-RateLimit-Reset', String(resetTime));
        c.header('Retry-After', String(retryAfter));
      }

      // Check if limit exceeded
      if (current.count >= maxRequests) {
        throw new HTTPException(429, {
          message,
        });
      }
    } else if (headers) {
      // Add initial headers
      c.header('X-RateLimit-Limit', String(maxRequests));
      c.header('X-RateLimit-Remaining', String(maxRequests - 1));
      c.header('X-RateLimit-Reset', String(now + windowMs));
    }

    // Increment counter before processing request
    if (!skipFailedRequests) {
      globalStore.increment(key, windowMs);
    }

    try {
      await next();

      // If we should skip successful requests, decrement the counter
      if (skipSuccessfulRequests && !skipFailedRequests) {
        const data = globalStore.get(key);
        if (data && data.count > 0) {
          data.count--;
        }
      } else if (!skipSuccessfulRequests && skipFailedRequests) {
        // If we only count successful requests, increment now
        globalStore.increment(key, windowMs);
      }
    } catch (error) {
      // If we should skip failed requests and haven't incremented yet
      if (skipFailedRequests && !skipSuccessfulRequests) {
        const data = globalStore.get(key);
        if (data && data.count > 0) {
          data.count--;
        }
      }
      throw error;
    }
  };
}

/**
 * Pre-configured rate limiters for common use cases
 */
export const rateLimiters = {
  /**
   * Strict rate limit for authentication endpoints
   */
  auth: rateLimit({
    windowMs: 15 * 60 * 1000,  // 15 minutes
    maxRequests: 5,             // 5 requests per 15 minutes
    message: 'Too many authentication attempts, please try again later.',
  }),

  /**
   * Moderate rate limit for API endpoints
   */
  api: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 100,           // 100 requests per minute
    message: 'API rate limit exceeded, please slow down.',
  }),

  /**
   * Lenient rate limit for read-only endpoints
   */
  read: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 200,           // 200 requests per minute
    skipFailedRequests: true,   // Only count successful requests
  }),

  /**
   * Strict rate limit for write operations
   */
  write: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 30,            // 30 requests per minute
    message: 'Too many write operations, please slow down.',
  }),

  /**
   * Very strict rate limit for AI operations
   */
  ai: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 10,            // 10 requests per minute
    message: 'AI rate limit exceeded. Please wait before making another request.',
  }),

  /**
   * Custom rate limit for file uploads
   */
  upload: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 5,             // 5 uploads per minute
    message: 'Too many file uploads, please wait.',
  }),

  /**
   * Rate limit for public endpoints (no authentication)
   */
  public: rateLimit({
    windowMs: 60 * 1000,        // 1 minute
    maxRequests: 50,            // 50 requests per minute
    keyGenerator: (c) => {
      // Use only IP for public endpoints
      return c.req.header('x-forwarded-for') ||
             c.req.header('x-real-ip') ||
             'unknown';
    },
    message: 'Too many requests from this IP, please slow down.',
  }),
};

/**
 * Create a custom rate limiter with user-specific limits
 */
export function createUserRateLimiter(
  standardLimit: number,
  premiumLimit: number,
  windowMs: number = 60000
) {
  return rateLimit({
    windowMs,
    maxRequests: standardLimit,  // Default to standard
    keyGenerator: (c) => {
      const user = c.get('user');
      const userId = user?.uid || 'anonymous';

      // Check if user is premium and adjust limit
      // This would need to be implemented based on your subscription logic
      const isPremium = user?.customClaims?.premium || false;
      const limit = isPremium ? premiumLimit : standardLimit;

      // Store the limit for this specific user
      // This is a simplified approach - in production, use a proper cache
      return `${userId}:${limit}`;
    },
  });
}

/**
 * Get rate limit status for monitoring
 */
export function getRateLimitStatus(key: string): { count: number; resetTime: number } | null {
  const data = globalStore.get(key);
  return data || null;
}

export default {
  rateLimit,
  rateLimiters,
  createUserRateLimiter,
  getRateLimitStatus,
};