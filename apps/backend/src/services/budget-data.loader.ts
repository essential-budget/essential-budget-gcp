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

/**
 * Injectable repo factories (P.6a/P.9b deps-holder pattern, same as
 * `assignableMembersDeps`). The loader reads factories from this holder at
 * CALL time, so its unit test stubs them here instead of `mock.module`-ing
 * the repository modules: bun's module mocks are process-global and whether
 * one attaches depends on file load order (D-035).
 */
export const budgetDataLoaderDeps = {
  createFlowRepository,
  createFlowEventChangeRepository,
  createAccountRepository,
  createCategoryRepository,
};

export async function loadBudgetData(
  pgUserId: string,
  budgetId: string,
  options?: RepositoryOptions,
): Promise<LoadedBudgetData> {
  const [flows, changes, accounts, categories] = await Promise.all([
    budgetDataLoaderDeps
      .createFlowRepository(options)
      .findByBudgetId(pgUserId, budgetId),
    budgetDataLoaderDeps
      .createFlowEventChangeRepository(options)
      .findByBudgetId(pgUserId, budgetId),
    budgetDataLoaderDeps
      .createAccountRepository(options)
      .findByBudgetId(pgUserId, budgetId),
    budgetDataLoaderDeps
      .createCategoryRepository(options)
      .findByBudgetId(pgUserId, budgetId),
  ]);
  return { flows, changes, accounts, categories } as LoadedBudgetData;
}
