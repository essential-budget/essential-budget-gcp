/**
 * OptimisticUpdateTracker - Tracks optimistic updates with version-based rollback
 *
 * **Purpose**: Prevents stale rollbacks when entity state changes between
 * optimistic update and API failure.
 *
 * **The Problem**:
 * ```typescript
 * // t=0: User updates account balance: $100 → $200 (optimistic)
 * const snapshot = { balance: 100 }; // Save for rollback
 *
 * // t=50: SSE event updates account balance: $200 → $300 (from another user)
 * // State is now $300, snapshot is stale
 *
 * // t=100: API fails, code tries to rollback to snapshot ($100)
 * // ❌ WRONG! Should be $300, not $100 (lost the other user's update)
 * ```
 *
 * **The Solution**: Version-based rollback tracking
 * ```typescript
 * // t=0: Track optimistic update with version
 * const version = tracker.track('account', 'acc-123'); // version = 1
 *
 * // t=50: SSE event updates state
 * tracker.track('account', 'acc-123'); // version = 2 (new version)
 *
 * // t=100: API fails, check if safe to rollback
 * const canRollback = tracker.rollback('account', 'acc-123', 1); // false (version mismatch)
 * // Don't rollback! State changed, need to refetch instead
 * ```
 *
 * **Version Tracking**:
 * - Each entity gets a version number that increments on every update
 * - Optimistic update records current version
 * - Rollback only succeeds if version matches (state hasn't changed)
 * - If version mismatch, caller should refetch from server instead
 *
 * @example
 * ```typescript
 * const tracker = new OptimisticUpdateTracker();
 *
 * // Track optimistic update
 * const version = tracker.track('account', 'acc-123');
 *
 * // Later, try to rollback
 * if (tracker.rollback('account', 'acc-123', version)) {
 *   // Safe to rollback - state hasn't changed
 *   this.accountsSubject.next(oldState);
 * } else {
 *   // Not safe - state changed by SSE event, refetch instead
 *   this.loadAccounts();
 * }
 * ```
 */

interface OptimisticUpdate {
  entityType: string;
  entityId: string;
  version: number;
  timestamp: number;
}

export class OptimisticUpdateTracker {
  /**
   * Map of entity key to its optimistic update record
   */
  private updates = new Map<string, OptimisticUpdate>();

  /**
   * Global version counter (increments for every update tracked)
   */
  private versionCounter = 0;

  /**
   * Max age for tracked updates (auto-cleanup after 1 minute)
   * Prevents memory leaks from updates that never get confirmed or rolled back
   */
  private readonly MAX_AGE_MS = 60 * 1000; // 1 minute

  /**
   * Track an optimistic update
   *
   * Returns a version number that must be provided to rollback().
   * If the version doesn't match during rollback, it means state changed
   * and rollback should be rejected.
   *
   * @param entityType - Type of entity (e.g., 'budget', 'account', 'item')
   * @param entityId - ID of entity
   * @returns Version number for this update (pass to rollback())
   *
   * @example
   * ```typescript
   * // Before optimistic update
   * const version = tracker.track('account', 'acc-123');
   *
   * // Apply optimistic update
   * this.accountsSubject.next(updatedAccounts);
   *
   * // Later, if API fails
   * if (tracker.rollback('account', 'acc-123', version)) {
   *   // Safe to rollback
   * }
   * ```
   */
  track(entityType: string, entityId: string): number {
    const key = this.getKey(entityType, entityId);
    const version = ++this.versionCounter;
    const timestamp = Date.now();

    this.updates.set(key, {
      entityType,
      entityId,
      version,
      timestamp,
    });

    // Auto-cleanup old entries periodically
    this.cleanupOldEntries();

    console.log(`[OptimisticUpdateTracker] Tracked ${entityType}:${entityId} with version ${version}`);

    return version;
  }

  /**
   * Attempt to rollback an optimistic update
   *
   * Returns true if safe to rollback (version matches), false if stale.
   * If false, caller should refetch from server instead of rolling back.
   *
   * @param entityType - Type of entity
   * @param entityId - ID of entity
   * @param version - Version number from track() call
   * @returns true if safe to rollback, false if version mismatch (stale)
   *
   * @example
   * ```typescript
   * const version = tracker.track('account', 'acc-123');
   * // ... optimistic update applied ...
   * // ... API call fails ...
   *
   * if (tracker.rollback('account', 'acc-123', version)) {
   *   // Version matches - safe to rollback to snapshot
   *   this.accountsSubject.next(snapshot);
   * } else {
   *   // Version mismatch - state changed by SSE, refetch instead
   *   console.warn('[ROLLBACK] Stale rollback rejected - refetching');
   *   this.loadAccounts();
   * }
   * ```
   */
  rollback(entityType: string, entityId: string, version: number): boolean {
    const key = this.getKey(entityType, entityId);
    const record = this.updates.get(key);

    if (!record) {
      // No record found - might have been confirmed or cleaned up
      console.warn(`[OptimisticUpdateTracker] No record found for ${entityType}:${entityId}`);
      return false;
    }

    if (record.version !== version) {
      // Version mismatch - state changed between optimistic update and rollback
      console.warn(`[OptimisticUpdateTracker] Version mismatch for ${entityType}:${entityId}`, {
        expected: version,
        current: record.version,
        message: 'State changed - rollback rejected, refetch instead'
      });
      return false;
    }

    // Version matches - safe to rollback
    this.updates.delete(key);
    console.log(`[OptimisticUpdateTracker] Rollback approved for ${entityType}:${entityId} version ${version}`);
    return true;
  }

  /**
   * Confirm an optimistic update (remove from tracking)
   *
   * Called when SSE event confirms the optimistic update was successful.
   * Removes the update from tracking since it's no longer pending.
   *
   * @param entityType - Type of entity
   * @param entityId - ID of entity
   *
   * @example
   * ```typescript
   * // In SSE handler
   * private handleAccountUpdate(event: AccountChangeEvent): void {
   *   // Apply the update
   *   this.accountsSubject.next(updatedAccounts);
   *
   *   // Confirm the optimistic update (if there was one)
   *   this.optimisticUpdateTracker.confirm('account', event.entityId);
   * }
   * ```
   */
  confirm(entityType: string, entityId: string): void {
    const key = this.getKey(entityType, entityId);
    const wasTracked = this.updates.has(key);

    this.updates.delete(key);

    if (wasTracked) {
      console.log(`[OptimisticUpdateTracker] Confirmed ${entityType}:${entityId}`);
    }
  }

  /**
   * Get entity key for map storage
   */
  private getKey(entityType: string, entityId: string): string {
    return `${entityType}:${entityId}`;
  }

  /**
   * Clean up old entries to prevent memory leaks
   *
   * Called automatically during track() operations.
   * Removes any updates older than MAX_AGE_MS.
   */
  private cleanupOldEntries(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];

    for (const [key, update] of this.updates.entries()) {
      if (now - update.timestamp > this.MAX_AGE_MS) {
        keysToDelete.push(key);
      }
    }

    if (keysToDelete.length > 0) {
      keysToDelete.forEach(key => this.updates.delete(key));
      console.log(`[OptimisticUpdateTracker] Cleaned up ${keysToDelete.length} old entries`);
    }
  }

  /**
   * Get number of tracked updates (for debugging/testing)
   */
  getTrackedCount(): number {
    return this.updates.size;
  }

  /**
   * Clear all tracked updates (for testing)
   */
  clear(): void {
    this.updates.clear();
    this.versionCounter = 0;
  }
}
