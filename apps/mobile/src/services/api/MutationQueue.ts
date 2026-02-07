import { MutationQueue as BaseMutationQueue } from '@eb-app/sse-client';

export class MutationQueue extends BaseMutationQueue {
  clearBudget(budgetId: string): void {
    this.clearScope(`budget:${budgetId}:`);
  }

  getPendingCountForBudget(budgetId: string): number {
    return this.getPendingCount(`budget:${budgetId}:`);
  }
}
