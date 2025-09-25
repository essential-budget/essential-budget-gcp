/**
 * Rate Limiter Service
 * 
 * Implements rate limiting for API endpoints
 * Uses in-memory storage for development, Redis for production
 */

interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
}

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

class RateLimiter {
  private limits: Map<string, RateLimitEntry> = new Map();
  
  /**
   * Check if a request is within rate limits
   * @param userId - User identifier
   * @param endpoint - API endpoint or feature name
   * @param options - Rate limit configuration
   * @returns true if allowed, false if rate limited
   */
  async checkLimit(
    userId: string,
    endpoint: string,
    options: RateLimitOptions
  ): Promise<boolean> {
    const key = `${userId}:${endpoint}`;
    const now = Date.now();
    
    // Get existing entry or create new one
    let entry = this.limits.get(key);
    
    // If no entry or window expired, create new entry
    if (!entry || now > entry.resetTime) {
      // Log if this is a window reset (not first time)
      if (entry && now > entry.resetTime) {
        console.log(`[RATE LIMIT RESET] User: ${userId}, Endpoint: ${endpoint}, Previous usage: ${entry.count}/${options.maxRequests}`);
      }

      entry = {
        count: 1,
        resetTime: now + options.windowMs
      };
      this.limits.set(key, entry);

      // Clean up old entries periodically
      this.cleanup();

      return true;
    }
    
    // Check if limit exceeded
    if (entry.count >= options.maxRequests) {
      // Log rate limit hit
      const resetInMs = entry.resetTime - now;
      const resetInMinutes = Math.ceil(resetInMs / 60000);
      console.log(`[RATE LIMIT HIT] User: ${userId}, Endpoint: ${endpoint}, Count: ${entry.count}/${options.maxRequests}, Reset in: ${resetInMinutes} minutes`);
      return false;
    }
    
    // Increment count
    entry.count++;
    this.limits.set(key, entry);

    // Log warning when approaching limit (80% threshold)
    const usagePercent = (entry.count / options.maxRequests) * 100;
    if (usagePercent >= 80 && usagePercent < 100) {
      console.log(`[RATE LIMIT WARNING] User: ${userId}, Endpoint: ${endpoint}, Usage: ${entry.count}/${options.maxRequests} (${usagePercent.toFixed(0)}%)`);
    }

    return true;
  }
  
  /**
   * Get remaining requests for a user/endpoint
   * @param userId - User identifier
   * @param endpoint - API endpoint or feature name
   * @param options - Rate limit configuration
   * @returns Number of remaining requests
   */
  async getRemainingRequests(
    userId: string,
    endpoint: string,
    options: RateLimitOptions
  ): Promise<number> {
    const key = `${userId}:${endpoint}`;
    const now = Date.now();
    
    const entry = this.limits.get(key);
    
    // If no entry or window expired, return max requests
    if (!entry || now > entry.resetTime) {
      return options.maxRequests;
    }
    
    return Math.max(0, options.maxRequests - entry.count);
  }
  
  /**
   * Get time until rate limit resets
   * @param userId - User identifier
   * @param endpoint - API endpoint or feature name
   * @returns Milliseconds until reset, or 0 if not limited
   */
  async getResetTime(
    userId: string,
    endpoint: string
  ): Promise<number> {
    const key = `${userId}:${endpoint}`;
    const now = Date.now();
    
    const entry = this.limits.get(key);
    
    if (!entry || now > entry.resetTime) {
      return 0;
    }
    
    return entry.resetTime - now;
  }
  
  /**
   * Reset rate limit for a specific user/endpoint
   * @param userId - User identifier
   * @param endpoint - API endpoint or feature name
   */
  async reset(userId: string, endpoint?: string): Promise<void> {
    if (endpoint) {
      const key = `${userId}:${endpoint}`;
      this.limits.delete(key);
    } else {
      // Reset all limits for user
      for (const key of this.limits.keys()) {
        if (key.startsWith(`${userId}:`)) {
          this.limits.delete(key);
        }
      }
    }
  }
  
  /**
   * Clean up expired entries to prevent memory leaks
   */
  private cleanup(): void {
    const now = Date.now();
    const entriesToDelete: string[] = [];
    
    // Find expired entries
    for (const [key, entry] of this.limits.entries()) {
      if (now > entry.resetTime) {
        entriesToDelete.push(key);
      }
    }
    
    // Delete expired entries
    for (const key of entriesToDelete) {
      this.limits.delete(key);
    }
    
    // Log cleanup if many entries were removed
    if (entriesToDelete.length > 100) {
      console.log(`Rate limiter cleanup: removed ${entriesToDelete.length} expired entries`);
    }
  }
  
  /**
   * Get rate limit headers for response
   * @param userId - User identifier
   * @param endpoint - API endpoint or feature name
   * @param options - Rate limit configuration
   * @returns Headers to include in response
   */
  async getHeaders(
    userId: string,
    endpoint: string,
    options: RateLimitOptions
  ): Promise<Record<string, string>> {
    const remaining = await this.getRemainingRequests(userId, endpoint, options);
    const resetTime = await this.getResetTime(userId, endpoint);
    const resetDate = new Date(Date.now() + resetTime);
    
    return {
      'X-RateLimit-Limit': options.maxRequests.toString(),
      'X-RateLimit-Remaining': remaining.toString(),
      'X-RateLimit-Reset': resetDate.toISOString(),
    };
  }
}

// Export singleton instance
export const rateLimiter = new RateLimiter();

// Export class for testing
export default RateLimiter;