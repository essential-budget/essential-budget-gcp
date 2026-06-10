/**
 * OptimisticUpdateTracker - Tracks optimistic updates with version-based rollback
 *
 * Prevents stale rollbacks when entity state changes between optimistic update
 * and API failure (e.g., via an SSE event from another user).
 *
 * Each entity gets a version number that increments on every update.
 * Rollback only succeeds if version matches (state hasn't changed).
 */

interface OptimisticUpdate {
  entityType: string;
  entityId: string;
  version: number;
  timestamp: number;
}

export class OptimisticUpdateTracker {
  private updates = new Map<string, OptimisticUpdate>();
  private versionCounter = 0;
  private readonly MAX_AGE_MS = 60 * 1000;

  /**
   * Track an optimistic update.
   * Returns a version number that must be provided to rollback().
   */
  track(entityType: string, entityId: string): number {
    const key = this.getKey(entityType, entityId);
    const version = ++this.versionCounter;

    this.updates.set(key, {
      entityType,
      entityId,
      version,
      timestamp: Date.now(),
    });

    this.cleanupOldEntries();
    return version;
  }

  /**
   * Attempt to rollback an optimistic update.
   * Returns true if safe to rollback (version matches), false if stale.
   */
  rollback(entityType: string, entityId: string, version: number): boolean {
    const key = this.getKey(entityType, entityId);
    const record = this.updates.get(key);

    if (!record) {
      return false;
    }

    if (record.version !== version) {
      return false;
    }

    this.updates.delete(key);
    return true;
  }

  /**
   * Confirm an optimistic update (remove from tracking).
   * Called when SSE confirms the update was successful.
   */
  confirm(entityType: string, entityId: string): void {
    const key = this.getKey(entityType, entityId);
    this.updates.delete(key);
  }

  private getKey(entityType: string, entityId: string): string {
    return `${entityType}:${entityId}`;
  }

  private cleanupOldEntries(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];

    for (const [key, update] of this.updates.entries()) {
      if (now - update.timestamp > this.MAX_AGE_MS) {
        keysToDelete.push(key);
      }
    }

    keysToDelete.forEach((key) => this.updates.delete(key));
  }

  getTrackedCount(): number {
    return this.updates.size;
  }

  clear(): void {
    this.updates.clear();
    this.versionCounter = 0;
  }
}
