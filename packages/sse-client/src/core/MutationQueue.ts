/**
 * MutationQueue - Serializes mutations per entity to prevent race conditions
 *
 * Ensures mutations to the same entity run sequentially while allowing
 * mutations to different entities to run in parallel.
 *
 * Entity keys should include a scope prefix for proper isolation:
 *   - `scope:abc:order:123` - Order 123 in scope ABC
 *   - `scope:abc:order:456` - Runs in parallel with 123
 */
export class MutationQueue {
  private queues = new Map<string, Promise<unknown>>();

  /**
   * Enqueue a mutation for a specific entity.
   * Mutations for the same entityKey run sequentially.
   * Mutations for different entityKeys run in parallel.
   */
  async enqueue<T>(entityKey: string, mutation: () => Promise<T>): Promise<T> {
    const currentQueue = this.queues.get(entityKey);

    const newQueue = (async () => {
      if (currentQueue) {
        try {
          await currentQueue;
        } catch {
          // Ignore errors from previous mutations
        }
      }
      return mutation();
    })();

    this.queues.set(entityKey, newQueue);

    newQueue
      .finally(() => {
        if (this.queues.get(entityKey) === newQueue) {
          this.queues.delete(entityKey);
        }
      })
      .catch(() => {});

    return newQueue;
  }

  /**
   * Clear all pending mutations for a specific scope prefix.
   * Called when scope changes (e.g., user switches context).
   */
  clearScope(scopePrefix: string): void {
    const keysToDelete: string[] = [];
    for (const key of this.queues.keys()) {
      if (key.startsWith(scopePrefix)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((key) => this.queues.delete(key));
  }

  /**
   * Get the number of pending mutations for a specific scope prefix.
   */
  getPendingCount(scopePrefix: string): number {
    let count = 0;
    for (const key of this.queues.keys()) {
      if (key.startsWith(scopePrefix)) {
        count++;
      }
    }
    return count;
  }

  getTotalPendingCount(): number {
    return this.queues.size;
  }
}
