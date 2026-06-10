/**
 * OptimisticStateManager - Generic tracking for pending optimistic updates.
 *
 * Tracks pending optimistic updates by correlation ID and delegates
 * confirmation/rollback to app-provided handlers.
 *
 * Apps implement OptimisticConfirmHandler for their entity types.
 */

import type { PendingOptimistic, OptimisticConfirmHandler } from '../types.js';

export class OptimisticStateManager {
  private pending = new Map<string, PendingOptimistic>();

  /**
   * Register a pending optimistic update.
   * Must be called BEFORE the API call to prevent race conditions with SSE.
   */
  track(
    correlationId: string,
    entry: Omit<PendingOptimistic, 'timestamp'>,
  ): void {
    this.pending.set(correlationId, {
      ...entry,
      timestamp: Date.now(),
    });
  }

  /**
   * Confirm an optimistic update via SSE correlation ID match.
   * Delegates to the app's OptimisticConfirmHandler for entity-specific logic.
   *
   * @returns true if a pending entry was found and confirmed
   */
  confirm(
    correlationId: string,
    realData: unknown,
    handler: OptimisticConfirmHandler,
  ): boolean {
    const entry = this.pending.get(correlationId);
    if (!entry) return false;

    this.pending.delete(correlationId);

    switch (entry.operation) {
      case 'create':
        if (entry.tempId) {
          handler.confirmCreate(entry.entityType, entry.tempId, realData);
        }
        break;
      case 'update':
        if (entry.entityId) {
          handler.confirmUpdate(entry.entityType, entry.entityId, realData);
        }
        break;
      case 'delete':
        if (entry.entityId) {
          handler.confirmDelete(entry.entityType, entry.entityId);
        }
        break;
    }

    return true;
  }

  /**
   * Rollback a pending optimistic update (e.g., API call failed).
   */
  rollback(correlationId: string): void {
    const entry = this.pending.get(correlationId);
    if (entry) {
      entry.rollback();
      this.pending.delete(correlationId);
    }
  }

  has(correlationId: string): boolean {
    return this.pending.has(correlationId);
  }

  get(correlationId: string): PendingOptimistic | undefined {
    return this.pending.get(correlationId);
  }

  /** Rollback all pending entries (e.g., on scope/context change). */
  rollbackAll(): void {
    for (const entry of this.pending.values()) {
      entry.rollback();
    }
    this.pending.clear();
  }

  clear(): void {
    this.pending.clear();
  }

  get size(): number {
    return this.pending.size;
  }
}
