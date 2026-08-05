/**
 * Tests for the shared budget-data loader (Item -> Flow rename, slice 2.1)
 * and for the default-dependency wiring of its two consumers. The loader
 * replaced IDENTICAL inline Promise.all closures in receipt-suggest.service
 * and bill-due-digest.job; these tests lock (a) the loader's parallel
 * repository fan-out and returned shape, and (b) that both consumers'
 * defaultDeps now bind loadBudgetData to the ONE shared helper.
 *
 * Repository reads are intercepted with prototype spies (not mock.module):
 * several test files in the aggregate run already mock the repository
 * modules, and prototype spies are immune to that registry contention.
 */

import { describe, it, expect, spyOn, afterAll } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.NODE_ENV ||= 'test';

import { FlowRepository } from '../../repositories/flow.repository';
import { FlowEventChangeRepository } from '../../repositories/flow-event-change.repository';
import { AccountRepository } from '../../repositories/account.repository';
import { CategoryRepository } from '../../repositories/category.repository';
import { loadBudgetData, budgetDataLoaderDeps } from '../budget-data.loader';

// The loader reads its factories from budgetDataLoaderDeps at call time.
// Inject new-instance factories over the REAL classes here: the module-level
// factory bindings the holder captured at load can be casualties of other
// files' process-global module mocks (D-035), while the classes imported
// above are real in every configuration, so the prototype spies below
// intercept deterministically.
const realDeps = { ...budgetDataLoaderDeps };
budgetDataLoaderDeps.createFlowRepository = (options) =>
  new FlowRepository(options);
budgetDataLoaderDeps.createFlowEventChangeRepository = (options) =>
  new FlowEventChangeRepository(options);
budgetDataLoaderDeps.createAccountRepository = (options) =>
  new AccountRepository(options);
budgetDataLoaderDeps.createCategoryRepository = (options) =>
  new CategoryRepository(options);
afterAll(() => {
  Object.assign(budgetDataLoaderDeps, realDeps);
});

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

const flows = [{ id: 'f1', nm: 'Groceries' }];
const changes = [{ id: 'c1', itemId: 'f1' }];
const accounts = [{ id: 'a1', nm: 'Checking' }];
const categories = [{ id: 'k1', nm: 'Food' }];

const calls: Array<{ repo: string; args: unknown[] }> = [];

const flowSpy = spyOn(
  FlowRepository.prototype,
  'findByBudgetId',
).mockImplementation(async (...args: unknown[]) => {
  calls.push({ repo: 'flow', args });
  return flows as never;
});
const changeSpy = spyOn(
  FlowEventChangeRepository.prototype,
  'findByBudgetId',
).mockImplementation(async (...args: unknown[]) => {
  calls.push({ repo: 'change', args });
  return changes as never;
});
const accountSpy = spyOn(
  AccountRepository.prototype,
  'findByBudgetId',
).mockImplementation(async (...args: unknown[]) => {
  calls.push({ repo: 'account', args });
  return accounts as never;
});
const categorySpy = spyOn(
  CategoryRepository.prototype,
  'findByBudgetId',
).mockImplementation(async (...args: unknown[]) => {
  calls.push({ repo: 'category', args });
  return categories as never;
});

afterAll(() => {
  flowSpy.mockRestore();
  changeSpy.mockRestore();
  accountSpy.mockRestore();
  categorySpy.mockRestore();
});

describe('loadBudgetData (shared budget-data loader)', () => {
  it('fans out to all four repositories in parallel and returns the combined shape', async () => {
    calls.length = 0;
    const data = await loadBudgetData(PG_USER, BUDGET);

    expect(data.flows).toBe(flows as never);
    expect(data.changes).toBe(changes as never);
    expect(data.accounts).toBe(accounts as never);
    expect(data.categories).toBe(categories as never);

    expect(calls.map((c) => c.repo).sort()).toEqual([
      'account',
      'category',
      'change',
      'flow',
    ]);
    // RLS inputs thread through every repository call.
    for (const c of calls) {
      expect(c.args.slice(0, 2)).toEqual([PG_USER, BUDGET]);
    }
  });
});

describe('defaultDeps wiring (the duplicated closures are gone)', () => {
  it('receipt-suggest defaultDeps binds loadBudgetData to the shared helper', async () => {
    const receiptSuggest = await import('../receipt-suggest.service');
    const deps = receiptSuggest.defaultDeps();
    expect(deps.loadBudgetData).toBe(loadBudgetData);
    expect(typeof deps.sql).toBe('function');
  });

  it('bill-due-digest defaultDeps binds loadBudgetData to the shared helper', async () => {
    const billDue = await import('../../jobs/bill-due-digest.job');
    const deps = billDue.defaultDeps();
    expect(deps.loadBudgetData).toBe(loadBudgetData);
    expect(typeof deps.createDigest).toBe('function');
    expect(typeof deps.getFirebaseUid).toBe('function');
    expect(typeof deps.now()).toBe('object');
  });
});
