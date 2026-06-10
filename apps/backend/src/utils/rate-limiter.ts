/**
 * Rate Limiter Utility
 *
 * Simple Redis-based rate limiter using sliding window counters.
 * Used to prevent abuse of endpoints that call external APIs.
 */

import { redisService } from '../services/redis';

export interface RateLimitConfig {
  /** Maximum number of requests allowed in the window */
  maxRequests: number;
  /** Window duration in seconds */
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetInSeconds: number;
}

/**
 * Check if a request is within rate limits.
 * Uses Redis INCR with EXPIRE for atomic counter operations.
 *
 * @param key - Unique key for the rate limit (e.g., "reconcile:{userId}")
 * @param config - Rate limit configuration
 * @returns Whether the request is allowed and remaining quota
 */
export async function checkRateLimit(
  key: string,
  config: RateLimitConfig,
): Promise<RateLimitResult> {
  const redis = redisService.getPublisher();
  const redisKey = `ratelimit:${key}`;

  try {
    // Atomic increment and get
    const count = await redis.incr(redisKey);

    // Set expiry only on first request in window
    if (count === 1) {
      await redis.expire(redisKey, config.windowSeconds);
    }

    // Get TTL for reset time
    const ttl = await redis.ttl(redisKey);

    const allowed = count <= config.maxRequests;
    const remaining = Math.max(0, config.maxRequests - count);

    return {
      allowed,
      remaining,
      resetInSeconds: ttl > 0 ? ttl : config.windowSeconds,
    };
  } catch (error) {
    // Fail closed: block requests when Redis is unavailable
    // Better to temporarily block than allow unlimited API calls
    console.error('[RateLimiter] Redis error, blocking request:', error);
    return {
      allowed: false,
      remaining: 0,
      resetInSeconds: config.windowSeconds,
    };
  }
}

/**
 * Rate limit configurations for different endpoints
 */
export const RATE_LIMITS = {
  /** Credit reconciliation: 10 requests per minute per user */
  RECONCILIATION: {
    maxRequests: 10,
    windowSeconds: 60,
  } as RateLimitConfig,
  /** Budget analysis: 5 requests per minute per user (triggers Plaid API calls) */
  BUDGET_ANALYSIS: {
    maxRequests: 5,
    windowSeconds: 60,
  } as RateLimitConfig,
  /** AI budget creation: 20 requests per day per user */
  AI_BUDGET_CREATE: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** AI transaction matching: 50 requests per day per user */
  AI_TRANSACTION_MATCH: {
    maxRequests: 50,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Budget import (BYOAI path): 20 requests per day per user */
  BUDGET_IMPORT: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
} as const;
