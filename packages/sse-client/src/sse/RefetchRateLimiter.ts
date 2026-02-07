/**
 * Prevents excessive refetching when SSE/Redis fail persistently.
 * Allows one refetch per MIN_INTERVAL, tracks degraded state for UI.
 */
export class RefetchRateLimiter {
  private lastRefetchTime: number = 0;
  private refetchSkippedCallback: (() => void) | null = null;
  private readonly minIntervalMs: number;

  constructor(config?: { minIntervalMs?: number }) {
    this.minIntervalMs = config?.minIntervalMs ?? 5 * 60 * 1000;
  }

  onRefetchSkipped(callback: () => void): void {
    this.refetchSkippedCallback = callback;
  }

  canRefetch(): boolean {
    const now = Date.now();
    if (now - this.lastRefetchTime < this.minIntervalMs) {
      this.refetchSkippedCallback?.();
      return false;
    }
    return true;
  }

  markRefetched(): void {
    this.lastRefetchTime = Date.now();
  }

  reset(): void {
    this.lastRefetchTime = 0;
  }

  getTimeUntilNextRefetch(): number {
    const elapsed = Date.now() - this.lastRefetchTime;
    return Math.max(0, this.minIntervalMs - elapsed);
  }
}
