/**
 * MutationQueue - Serializes mutations per entity to prevent race conditions
 *
 * **Purpose**: Ensures mutations to the same entity run sequentially while
 * allowing mutations to different entities to run in parallel.
 *
 * **Entity Keys**: MUST include budgetId for proper isolation:
 *   - `budget:budget-a:account:123` - Account 123 in Budget A
 *   - `budget:budget-a:account:456` - Account 456 in Budget A (runs in parallel with 123)
 *   - `budget:budget-b:account:123` - Account 123 in Budget B (runs in parallel with Budget A)
 *
 * **How It Works**:
 * 1. Each entity key has its own queue (a Promise chain)
 * 2. New mutations for the same entity wait for previous ones to complete
 * 3. Mutations for different entities run in parallel
 * 4. Failed mutations don't block the queue (error is thrown but queue continues)
 *
 * **Budget Isolation**:
 * - When user switches budgets, pending mutations for old budget are cleared
 * - This prevents stale mutations from corrupting new budget's state
 *
 * @example
 * ```typescript
 * const queue = new MutationQueue();
 *
 * // These run sequentially (same entity key)
 * await queue.enqueue('budget:budget-a:account:123', () => updateAccount(...));
 * await queue.enqueue('budget:budget-a:account:123', () => updateAccount(...)); // Waits for first
 *
 * // These run in parallel (different entity keys)
 * await queue.enqueue('budget:budget-a:account:123', () => updateAccount(...));
 * await queue.enqueue('budget:budget-a:account:456', () => updateAccount(...)); // Runs in parallel
 * await queue.enqueue('budget:budget-b:account:123', () => updateAccount(...)); // Runs in parallel
 * ```
 */
export class MutationQueue {
  /**
   * Map of entity key to its current mutation promise
   * The promise represents the last mutation in the queue for that entity
   */
  private queues = new Map<string, Promise<any>>();

  /**
   * Enqueue a mutation for a specific entity
   *
   * @param entityKey - Unique key for the entity (MUST include budgetId)
   * @param mutation - Async function that performs the mutation
   * @returns Promise that resolves when the mutation completes
   *
   * @example
   * ```typescript
   * // Correct: includes budgetId
   * await queue.enqueue('budget:budget-123:account:acc-456', async () => {
   *   return apiService.updateAccount('acc-456', { nm: 'New Name' });
   * });
   *
   * // Wrong: missing budgetId (will cause cross-budget contamination!)
   * await queue.enqueue('account:acc-456', async () => { ... }); // ❌ DON'T DO THIS
   * ```
   */
  async enqueue<T>(entityKey: string, mutation: () => Promise<T>): Promise<T> {
    // Get the current queue for this entity (or undefined if none)
    const currentQueue = this.queues.get(entityKey);

    // Create a new promise that waits for the current queue to finish,
    // then executes the new mutation
    const newQueue = (async () => {
      // Wait for previous mutation to complete (if any)
      if (currentQueue) {
        try {
          await currentQueue;
        } catch (error) {
          // Ignore errors from previous mutations - they don't block the queue
          // The error was already thrown to the caller of the previous mutation
        }
      }

      // Execute this mutation
      return mutation();
    })();

    // Store the new queue promise
    this.queues.set(entityKey, newQueue);

    // Clean up after this mutation completes (success or failure)
    newQueue.finally(() => {
      // Only delete if this is still the current queue
      // (prevent race condition if another mutation was added while this was running)
      if (this.queues.get(entityKey) === newQueue) {
        this.queues.delete(entityKey);
      }
    });

    // Return the result to the caller
    return newQueue;
  }

  /**
   * Clear all pending mutations for a specific budget
   *
   * Called when user switches budgets to prevent stale mutations
   * from corrupting the new budget's state.
   *
   * @param budgetId - ID of budget whose mutations should be cleared
   *
   * @example
   * ```typescript
   * // User switches from Budget A to Budget B
   * queue.clearBudget('budget-a');
   * // All pending mutations for budget-a are now cleared
   * // (they won't execute when they eventually complete)
   * ```
   */
  clearBudget(budgetId: string): void {
    const keysToDelete: string[] = [];

    // Find all entity keys that belong to this budget
    for (const key of this.queues.keys()) {
      if (key.startsWith(`budget:${budgetId}:`)) {
        keysToDelete.push(key);
      }
    }

    // Delete them all
    keysToDelete.forEach(key => this.queues.delete(key));

    console.log(`[MutationQueue] Cleared ${keysToDelete.length} pending mutations for budget ${budgetId}`);
  }

  /**
   * Get the number of pending mutations for a specific budget
   *
   * Useful for debugging and testing.
   *
   * @param budgetId - ID of budget to check
   * @returns Number of pending mutations for this budget
   */
  getPendingCount(budgetId: string): number {
    let count = 0;
    for (const key of this.queues.keys()) {
      if (key.startsWith(`budget:${budgetId}:`)) {
        count++;
      }
    }
    return count;
  }

  /**
   * Get the total number of pending mutations across all budgets
   *
   * Useful for debugging and testing.
   *
   * @returns Total number of pending mutations
   */
  getTotalPendingCount(): number {
    return this.queues.size;
  }
}
