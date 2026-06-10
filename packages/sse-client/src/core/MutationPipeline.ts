/**
 * MutationPipeline - Orchestrates optimistic updates with mutation queuing,
 * version tracking, validation, and error sanitization.
 *
 * Flow:
 * 1. Apply optimistic update IMMEDIATELY (before queuing)
 * 2. Validate optimistic value (if validator provided)
 * 3. Track optimistic update version
 * 4. Queue and execute API call
 * 5. On success: Confirm update
 * 6. On failure: Check version, rollback if safe
 */

import { MutationQueue } from './MutationQueue.js';
import { OptimisticUpdateTracker } from './OptimisticUpdateTracker.js';
import { ApiErrorHandler } from './ApiErrorHandler.js';
import { VersionConflictError } from './VersionConflictError.js';
import type { MutationOptions, SanitizedError } from '../types.js';

export class MutationPipeline {
  private queue = new MutationQueue();
  private tracker = new OptimisticUpdateTracker();
  private errorHandler: ApiErrorHandler;
  private pendingMutations = new Set<string>();

  constructor(errorHandler?: ApiErrorHandler) {
    this.errorHandler = errorHandler ?? new ApiErrorHandler();
  }

  /**
   * Execute a mutation with full orchestration.
   *
   * @param entityType - Type of entity (e.g., 'order', 'product')
   * @param entityKey - Unique queue key (should include scope prefix)
   * @param options - Mutation configuration
   */
  async executeMutation<T>(
    entityType: string,
    entityKey: string,
    options: MutationOptions<T>,
  ): Promise<T> {
    const { operation, validate, optimisticUpdate, apiCall, rollback } =
      options;

    const entityId = entityKey.split(':').pop() || entityKey;
    const pendingKey = `${entityType}:${entityId}`;
    this.pendingMutations.add(pendingKey);

    // Step 1: Apply optimistic update IMMEDIATELY
    const optimisticValue = optimisticUpdate();

    // Step 2: Validate. The callback may either return false (legacy contract,
    // we throw a generic "Validation failed") or throw its own Error with a
    // specific message that propagates to the caller's toast. Either way we
    // clean up the pendingMutations entry first.
    if (validate) {
      let valid: boolean;
      try {
        valid = validate(optimisticValue);
      } catch (err) {
        this.pendingMutations.delete(pendingKey);
        throw err;
      }
      if (!valid) {
        this.pendingMutations.delete(pendingKey);
        throw new Error('Validation failed');
      }
    }

    // Step 3: Track version
    const version = this.tracker.track(entityType, entityId);

    try {
      return await this.queue.enqueue(entityKey, async () => {
        try {
          // Step 4: Execute API call
          const result = await apiCall();

          // Step 5: Confirm optimistic update
          this.tracker.confirm(entityType, entityId);

          return result;
        } catch (error) {
          // Check if safe to rollback
          const canRollback = this.tracker.rollback(
            entityType,
            entityId,
            version,
          );

          if (canRollback) {
            rollback();
          }

          // Re-throw VersionConflictError without sanitization
          if (error instanceof VersionConflictError) {
            throw error;
          }

          // Sanitize and re-throw
          const sanitized = this.errorHandler.sanitize(error);
          const sanitizedError = new Error(sanitized.message) as Error &
            SanitizedError;
          sanitizedError.code = sanitized.code;
          throw sanitizedError;
        }
      });
    } finally {
      this.pendingMutations.delete(pendingKey);
    }
  }

  isPending(entityType: string, entityId: string): boolean {
    return this.pendingMutations.has(`${entityType}:${entityId}`);
  }

  getPendingCount(): number {
    return this.pendingMutations.size;
  }

  getMutationQueue(): MutationQueue {
    return this.queue;
  }

  getOptimisticUpdateTracker(): OptimisticUpdateTracker {
    return this.tracker;
  }

  getApiErrorHandler(): ApiErrorHandler {
    return this.errorHandler;
  }
}
