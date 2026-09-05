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
  /** Budget import from a backup file: 20 requests per day per user */
  BUDGET_IMPORT: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Receipt tax report exports (heavy: PDF/ZIP builds): 20 per day */
  RECEIPT_TAX_REPORT: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Receipt images zip: heaviest export (full images), 5 per day */
  RECEIPT_IMAGES_ZIP: {
    maxRequests: 5,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Interactive receipt uploads per day (both tiers - scanning is free up to
   * the monthly cap, Plan 2 decision 10). Uploads burn sharp CPU before the
   * quota guard and failed parses release their quota slot, so the monthly
   * scan quota alone does not bound an upload loop; this daily cap plus the
   * per-user scan-cost cap (separate from the general-AI $3) bound the cost.
   * The monthly scan allowance (free 5-count; premium bounded by the shared
   * AI dollar budget) bounds successful scans.
   */
  RECEIPT_UPLOAD: {
    maxRequests: 60,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Receipt parse retries: each retry is 1-2 model calls */
  RECEIPT_RETRY_PARSE: {
    maxRequests: 10,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Bulk-backfill uploads (Plan 3): a separate, higher per-day counter so a
   * legitimate "200 photos from the last 8 months" backfill is not blocked
   * by the interactive 60/day cap. This bounds sharp CPU + storage writes
   * only; actual AI spend is still capped by the monthly scan allowance
   * and the shared AI dollar budget gate (MONTHLY_AI_BUDGET_CENTS), which
   * are checked per upload.
   */
  RECEIPT_BATCH_UPLOAD: {
    maxRequests: 400,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Layer-1 dedup precheck (Plan 3): cheap hash-set lookup, one call per
   * batch (chunked at 400 hashes). Generous; abuse risk is negligible. */
  RECEIPT_PRECHECK: {
    maxRequests: 100,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** AI product->Item placement (M4): premium-only, draws the unified AI budget;
   * one Gemini call per picker-open or close-out batch. 100/day per user (the
   * dollar budget is the real cap; this bounds the request rate). */
  PRODUCT_MAPPING_SUGGEST: {
    maxRequests: 100,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Sync build trigger (S4): premium-only, at most one PRO-tier Gemini call
   * per trigger (repeat syncs with nothing new are cache hits and free, E8).
   * The credit budget is the real cost cap; 20/day bounds a retry loop the
   * same way AI_BUDGET_CREATE does for the other structure-writing call.
   */
  RECEIPT_SYNC_BUILD: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Recipe URL import (FREE; shopping-list plan section 8.5): each call triggers
   * one outbound page fetch (the only user-supplied-URL fetch in the app, an
   * SSRF/abuse surface). No AI cost, so the cap is generous but bounds a fetch
   * loop: 60/day per user.
   */
  RECIPE_URL_IMPORT: {
    maxRequests: 60,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Recipe scanning (PREMIUM, AI; shopping-list plan section 8.5): one Gemini
   * vision call per scan, drawing the unified monthly AI budget. Premium-only,
   * so the dollar budget is the real cap; this bounds the request rate (and the
   * upload volume) per user: 100/day, matching PRODUCT_MAPPING_SUGGEST.
   */
  RECIPE_SCAN: {
    maxRequests: 100,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Recipe photo uploads: 40 per day per user (four full galleries).
   *
   * This is LOAD-BEARING, not merely protective. Photo moderation is a platform
   * cost that never touches the user's AI budget, so this limit is the ONLY
   * thing bounding what the app spends on it. Rejected uploads count against it
   * too, which is correct: a refused photo cost the same two calls to refuse.
   */
  RECIPE_PHOTO_UPLOAD: {
    maxRequests: 40,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /**
   * Support tickets (A1, milestone R15): each is its OWN counter, keyed
   * `support:<action>:<pgUserId>`, never shared with the receipt quotas (a
   * receipt backlog must not lock a user out of support, and the reverse).
   * A support 429 carries `Retry-After` from `resetInSeconds` (S10); the
   * check runs before any transaction.
   */
  /** New tickets: 10 per day per user */
  SUPPORT_TICKET_CREATE: {
    maxRequests: 10,
    windowSeconds: 86400,
  } as RateLimitConfig,
  /** Replies on own tickets: 30 per hour per user */
  SUPPORT_MESSAGE_CREATE: {
    maxRequests: 30,
    windowSeconds: 3600,
  } as RateLimitConfig,
  /** Staged image uploads: 20 per day per user (the upload itself; the
   * attach-to-ticket bind is bounded by the ticket and message counters). */
  SUPPORT_ATTACHMENT_UPLOAD: {
    maxRequests: 20,
    windowSeconds: 86400,
  } as RateLimitConfig,
} as const;
