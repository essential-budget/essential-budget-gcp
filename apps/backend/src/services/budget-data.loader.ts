/**
 * Shared budget-data loader: one place that assembles the flows (budget
 * parents), flow event changes, accounts, and categories of a budget in a
 * single parallel round of repository calls.
 *
 * Extracted (Item -> Flow rename, slice 2.1) from the identical
 * `loadBudgetData` default-dependency closures in
 * `services/receipt-suggest.service.ts` and `jobs/bill-due-digest.job.ts`,
 * which had drifted into duplicated code (CLAUDE.md rule 2).
 *
 * RLS is enforced inside each repository's findByBudgetId
 * (budget_access join).
 */
import type {
  Flow,
  FlowEventChange,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import type { RepositoryOptions } from '../repositories/base.repository';
import { createFlowRepository } from '../repositories/flow.repository';
import { createFlowEventChangeRepository } from '../repositories/flow-event-change.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';

export interface LoadedBudgetData {
  flows: Flow[];
  changes: FlowEventChange[];
  accounts: Account[];
  categories: Category[];
}

export async function loadBudgetData(
  pgUserId: string,
  budgetId: string,
  options?: RepositoryOptions,
): Promise<LoadedBudgetData> {
  const [flows, changes, accounts, categories] = await Promise.all([
    createFlowRepository(options).findByBudgetId(pgUserId, budgetId),
    createFlowEventChangeRepository(options).findByBudgetId(pgUserId, budgetId),
    createAccountRepository(options).findByBudgetId(pgUserId, budgetId),
    createCategoryRepository(options).findByBudgetId(pgUserId, budgetId),
  ]);
  return { flows, changes, accounts, categories } as LoadedBudgetData;
}
