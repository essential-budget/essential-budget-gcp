/**
 * Prevents excessive refetching when SSE/Redis fail persistently.
 * Allows one refetch per MIN_INTERVAL, tracks degraded state for UI.
 */
export class RefetchRateLimiter {
  private lastRefetchTime: number = 0;
  private refetchSkippedCallback: (() => void) | null = null;

  private readonly MIN_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

  /**
   * Set callback for when refetch is skipped (to show stale data indicator)
   */
  onRefetchSkipped(callback: () => void): void {
    this.refetchSkippedCallback = callback;
  }

  /**
   * Check if refetch is allowed. Call this before any fallback refetch.
   * @returns true if refetch is allowed, false if rate limited
   */
  canRefetch(): boolean {
    const now = Date.now();

    if (now - this.lastRefetchTime < this.MIN_INTERVAL_MS) {
      console.warn(
        `[RefetchRateLimiter] Skipped - last refetch was ${Math.round((now - this.lastRefetchTime) / 1000)}s ago`,
      );
      this.refetchSkippedCallback?.();
      return false;
    }

    return true;
  }

  /**
   * Mark that a refetch occurred. Call this after successful refetch.
   */
  markRefetched(): void {
    this.lastRefetchTime = Date.now();
  }

  /**
   * Reset the rate limiter (e.g., on user logout)
   */
  reset(): void {
    this.lastRefetchTime = 0;
  }

  /**
   * Get time until next refetch is allowed (for UI display)
   */
  getTimeUntilNextRefetch(): number {
    const elapsed = Date.now() - this.lastRefetchTime;
    return Math.max(0, this.MIN_INTERVAL_MS - elapsed);
  }
}

export const refetchRateLimiter = new RefetchRateLimiter();
