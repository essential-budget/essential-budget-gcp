/**
 * EnhancedApiMutationService - Orchestrates optimistic updates with mutation queuing,
 * version tracking, validation, and error sanitization
 *
 * **Purpose**: Provides a unified, safe way to execute mutations with:
 * - Mutation queuing (prevents race conditions)
 * - Version tracking (prevents stale rollbacks)
 * - Validation (ensures valid optimistic state)
 * - Error sanitization (security)
 * - Comprehensive logging (debugging)
 *
 * **Flow**:
 * 1. Apply optimistic update IMMEDIATELY (before queuing)
 * 2. Validate optimistic value (if validator provided)
 * 3. Track optimistic update version
 * 4. Queue and execute API call
 * 5. On success: Confirm update, wait for SSE
 * 6. On failure: Check version, rollback if safe
 *
 * **Usage**:
 * ```typescript
 * const service = new EnhancedApiMutationService();
 *
 * await service.executeMutation('account', 'budget:123:account:456', {
 *   operation: 'update-account-name',
 *
 *   validate: (value) => accountSchema.safeParse(value).success,
 *
 *   optimisticUpdate: () => {
 *     const updated = accounts.map(a =>
 *       a.id === '456' ? { ...a, nm: 'New Name' } : a
 *     );
 *     this.accountsSubject.next(updated);
 *   },
 *
 *   apiCall: async () => {
 *     return this.request('PUT', '/api/accounts/456', { nm: 'New Name' });
 *   },
 *
 *   rollback: () => {
 *     this.accountsSubject.next(originalAccounts);
 *   }
 * });
 * ```
 *
 * @see MutationQueue - Serializes mutations per entity
 * @see OptimisticUpdateTracker - Prevents stale rollbacks
 * @see ApiErrorHandler - Sanitizes errors
 */

import { MutationQueue } from './MutationQueue';
import { OptimisticUpdateTracker } from './OptimisticUpdateTracker';
import { ApiErrorHandler, SanitizedError } from './ApiErrorHandler';

export interface MutationOptions<T> {
  /**
   * Operation name for logging (e.g., 'update-account-name')
   */
  operation: string;

  /**
   * Optional validator for optimistic value
   * Return true if valid, false to reject mutation before optimistic update
   *
   * @example
   * ```typescript
   * validate: (value: Account) => {
   *   const result = accountSchema.safeParse(value);
   *   if (!result.success) {
   *     console.error('Validation failed:', result.error);
   *     return false;
   *   }
   *   return true;
   * }
   * ```
   */
  validate?: (value: any) => boolean;

  /**
   * Apply optimistic update to UI
   * This runs BEFORE the API call
   *
   * @returns The optimistic value (used for validation if validator provided)
   *
   * @example
   * ```typescript
   * optimisticUpdate: () => {
   *   const updated = accounts.map(a =>
   *     a.id === accountId ? { ...a, nm: newName } : a
   *   );
   *   this.accountsSubject.next(updated);
   *   return updated.find(a => a.id === accountId);
   * }
   * ```
   */
  optimisticUpdate: () => any;

  /**
   * Execute the API call
   * This runs AFTER optimistic update
   *
   * @returns Promise that resolves with API response
   *
   * @example
   * ```typescript
   * apiCall: async () => {
   *   return this.request('PUT', `/api/accounts/${accountId}`, { nm: newName });
   * }
   * ```
   */
  apiCall: () => Promise<T>;

  /**
   * Rollback the optimistic update
   * Only called if API fails AND version check passes
   *
   * @example
   * ```typescript
   * rollback: () => {
   *   this.accountsSubject.next(originalAccounts);
   * }
   * ```
   */
  rollback: () => void;
}

export class EnhancedApiMutationService {
  private queue = new MutationQueue();
  private tracker = new OptimisticUpdateTracker();
  private errorHandler = new ApiErrorHandler();

  /**
   * Track pending mutations for isPending() check
   */
  private pendingMutations = new Set<string>();

  /**
   * Execute a mutation with full orchestration
   *
   * @param entityType - Type of entity (e.g., 'budget', 'account', 'item')
   * @param entityKey - Unique queue key (MUST include budgetId for child entities)
   * @param options - Mutation configuration
   * @returns Promise that resolves with API response
   * @throws SanitizedError if mutation fails
   *
   * @example
   * ```typescript
   * try {
   *   const result = await service.executeMutation('account', 'budget:123:account:456', {
   *     operation: 'update-account-name',
   *     validate: (value) => accountSchema.safeParse(value).success,
   *     optimisticUpdate: () => { ... },
   *     apiCall: async () => { ... },
   *     rollback: () => { ... }
   *   });
   *   console.log('Mutation succeeded:', result);
   * } catch (error) {
   *   // error is SanitizedError with user-safe message
   *   console.error(error.message);
   * }
   * ```
   */
  async executeMutation<T>(
    entityType: string,
    entityKey: string,
    options: MutationOptions<T>
  ): Promise<T> {
    const {
      operation,
      validate,
      optimisticUpdate,
      apiCall,
      rollback,
    } = options;

    console.log(`[EnhancedApiMutationService] Starting mutation: ${operation}`, {
      entityType,
      entityKey,
    });

    // Extract entity ID from key (last part after last colon)
    const entityId = entityKey.split(':').pop() || entityKey;

    // Mark as pending
    const pendingKey = `${entityType}:${entityId}`;
    this.pendingMutations.add(pendingKey);

    // Step 1: Apply optimistic update IMMEDIATELY (before queuing)
    // This ensures UI updates instantly regardless of queue state
    console.log(`[OPTIMISTIC:${operation}] Applying optimistic update`);
    const optimisticValue = optimisticUpdate();

    // Step 2: Validate (if validator provided)
    if (validate && !validate(optimisticValue)) {
      console.error(`[OPTIMISTIC:${operation}] Validation failed - rejecting mutation`);
      this.pendingMutations.delete(pendingKey);
      throw new Error('Validation failed');
    }

    // Step 3: Track version for rollback safety
    const version = this.tracker.track(entityType, entityId);
    console.log(`[OPTIMISTIC:${operation}] Tracked version ${version}`);

    try {
      // Queue the API call to prevent race conditions
      // (optimistic update already applied, so UI is responsive)
      return await this.queue.enqueue(entityKey, async () => {
        try {
          // Step 4: Execute API call
          console.log(`[API:${operation}] Executing API call`);
          const result = await apiCall();
          console.log(`[API:${operation}] API call succeeded`);

          // Step 5: Confirm optimistic update (remove from tracking)
          this.tracker.confirm(entityType, entityId);
          console.log(`[OPTIMISTIC:${operation}] Confirmed - waiting for SSE`);

          return result;
        } catch (error) {
          // API call failed - attempt rollback

          console.error(`[API:${operation}] API call failed:`, error);

          // Check if safe to rollback (version might have changed due to SSE)
          const canRollback = this.tracker.rollback(entityType, entityId, version);

          if (canRollback) {
            // Safe to rollback - state hasn't changed since optimistic update
            console.log(`[ROLLBACK:${operation}] Rolling back optimistic update`);
            rollback();
          } else {
            // Not safe to rollback - state changed by SSE event
            console.warn(`[ROLLBACK:${operation}] Version mismatch - state changed, not rolling back`);
            console.warn(`[ROLLBACK:${operation}] SSE event should have already updated state to correct value`);
          }

          // Sanitize error and re-throw
          const sanitized = this.errorHandler.sanitize(error);
          console.error(`[ERROR:${operation}] Sanitized error:`, sanitized);

          // Create error with sanitized message
          const sanitizedError = new Error(sanitized.message) as Error & SanitizedError;
          sanitizedError.code = sanitized.code;
          throw sanitizedError;
        }
      });
    } finally {
      // Remove from pending set
      this.pendingMutations.delete(pendingKey);
    }
  }

  /**
   * Check if a mutation is currently pending for an entity
   *
   * Useful for disabling UI elements during mutations.
   *
   * @param entityType - Type of entity
   * @param entityId - ID of entity
   * @returns true if mutation is pending
   *
   * @example
   * ```typescript
   * // In component
   * const isUpdating = service.isPending('account', 'acc-123');
   *
   * return (
   *   <button disabled={isUpdating}>
   *     {isUpdating ? 'Updating...' : 'Update'}
   *   </button>
   * );
   * ```
   */
  isPending(entityType: string, entityId: string): boolean {
    const key = `${entityType}:${entityId}`;
    return this.pendingMutations.has(key);
  }

  /**
   * Get total number of pending mutations
   *
   * Useful for debugging and testing.
   */
  getPendingCount(): number {
    return this.pendingMutations.size;
  }

  /**
   * Get MutationQueue instance for advanced usage
   *
   * Useful for calling clearBudget() when user switches budgets.
   *
   * @example
   * ```typescript
   * // When user switches budgets
   * service.getMutationQueue().clearBudget(oldBudgetId);
   * ```
   */
  getMutationQueue(): MutationQueue {
    return this.queue;
  }

  /**
   * Get OptimisticUpdateTracker instance for advanced usage
   *
   * Useful for testing.
   */
  getOptimisticUpdateTracker(): OptimisticUpdateTracker {
    return this.tracker;
  }

  /**
   * Get ApiErrorHandler instance for advanced usage
   *
   * Useful for manually sanitizing errors.
   */
  getApiErrorHandler(): ApiErrorHandler {
    return this.errorHandler;
  }
}
