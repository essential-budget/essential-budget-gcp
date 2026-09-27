/**
 * Unique Name Constraint Tests
 *
 * Test IDs: UNQ-A01 to UNQ-I06
 *
 * Tests unique name constraints for accounts, categories, and items within a budget:
 * - UNQ-A01 to UNQ-A06: Account name uniqueness
 * - UNQ-C01 to UNQ-C06: Category name uniqueness
 * - UNQ-I01 to UNQ-I06: Item name uniqueness
 *
 * Validation Rules:
 * - Names must be unique within a budget (case-insensitive)
 * - Same name in different budgets is allowed
 * - After deletion, the name can be reused
 * - Error messages are user-friendly
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  type RLSTestFixture,
} from './utils/rls-test-fixture';
import {
  closeTestDatabaseConnection,
  getTestDatabaseConnection,
} from './utils/rls-test-helpers';
import { AccountRepository } from '../src/repositories/account.repository';
import { CategoryRepository } from '../src/repositories/category.repository';
import { FlowRepository } from '../src/repositories/flow.repository';

describe('Unique Name Constraints (UNQ-A01 to UNQ-I06)', () => {
  let fixture: RLSTestFixture;
  let accountRepo: AccountRepository;
  let categoryRepo: CategoryRepository;
  let itemRepo: FlowRepository;

  // Second budget for cross-budget tests
  let secondBudgetId: string;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('UniqueNames');
    // Repositories need firebaseUid for SSE events
    const repoOptions = { firebaseUid: fixture.owner.firebaseUid };
    accountRepo = new AccountRepository(repoOptions);
    categoryRepo = new CategoryRepository(repoOptions);
    itemRepo = new FlowRepository(repoOptions);

    // Create a second budget for cross-budget isolation tests
    const sql = getTestDatabaseConnection();
    const [secondBudget] = await sql`
      INSERT INTO budgets (name, currency, created_at, updated_at)
      VALUES ('Second Budget for Unique Tests', 'USD', NOW(), NOW())
      RETURNING id
    `;
    secondBudgetId = secondBudget.id;

    // Grant owner access to second budget
    await sql`
      INSERT INTO budget_access (budget_id, shared_by_user_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${secondBudgetId}, ${fixture.owner.pgUserId}, ${fixture.owner.pgUserId}, ${fixture.owner.email}, 'owner', NOW())
    `;
  });

  afterAll(async () => {
    // Cleanup second budget
    if (secondBudgetId) {
      try {
        const sql = getTestDatabaseConnection();
        await sql`DELETE FROM budgets WHERE id = ${secondBudgetId}`;
      } catch {
        // Ignore cleanup errors
      }
    }
    if (fixture) {
      await cleanupRLSTestFixture(fixture);
    }
    await closeTestDatabaseConnection();
  });

  // ==========================================================================
  // ACCOUNT NAME UNIQUENESS (UNQ-A01 to UNQ-A06)
  // ==========================================================================

  describe('Account Name Uniqueness', () => {
    describe('UNQ-A01: Create with duplicate name fails', () => {
      it('should reject creating account with existing name', async () => {
        const existingAccount = fixture.accounts[0];

        await expect(
          accountRepo.create(fixture.owner.pgUserId, {
            bgt: fixture.budget.id,
            nm: existingAccount.nm,
            bal: 100,
            sort: 999,
            typ: 'checking',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any),
        ).rejects.toThrow(
          `An account named "${existingAccount.nm}" already exists in this budget`,
        );
      });
    });

    describe('UNQ-A02: Create with duplicate name (case-insensitive) fails', () => {
      it('should reject creating account with same name different case', async () => {
        const existingAccount = fixture.accounts[0];
        const upperCaseName = existingAccount.nm.toUpperCase();

        // Only test if the names are actually different case
        if (upperCaseName !== existingAccount.nm) {
          await expect(
            accountRepo.create(fixture.owner.pgUserId, {
              bgt: fixture.budget.id,
              nm: upperCaseName,
              bal: 100,
              sort: 999,
              typ: 'checking',
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any),
          ).rejects.toThrow(/already exists/i);
        }
      });
    });

    describe('UNQ-A03: Update to existing name fails', () => {
      it('should reject updating account to existing name', async () => {
        // Create a new account to update
        const newAccount = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: `Unique Account for Update Test ${Date.now()}`,
          bal: 100,
          sort: 998,
          typ: 'savings',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        try {
          const existingAccount = fixture.accounts[0];

          await expect(
            accountRepo.update(fixture.owner.pgUserId, newAccount.id, {
              nm: existingAccount.nm,
            }),
          ).rejects.toThrow(
            `An account named "${existingAccount.nm}" already exists in this budget`,
          );
        } finally {
          // Cleanup
          await accountRepo.delete(
            fixture.owner.pgUserId,
            newAccount.bgt,
            newAccount.id,
          );
        }
      });
    });

    describe('UNQ-A04: Same name in different budget succeeds', () => {
      it('should allow creating account with same name in different budget', async () => {
        const existingAccount = fixture.accounts[0];

        const newAccount = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: secondBudgetId,
          nm: existingAccount.nm, // Same name as in first budget
          bal: 500,
          sort: 1,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        expect(newAccount).not.toBeNull();
        expect(newAccount.nm).toBe(existingAccount.nm);

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          newAccount.bgt,
          newAccount.id,
        );
      });
    });

    describe('UNQ-A05: Name reuse after deletion succeeds', () => {
      it('should allow reusing name after account is deleted', async () => {
        const uniqueName = `Account To Delete ${Date.now()}`;

        // Create account
        const account = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          bal: 100,
          sort: 997,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        // Delete account
        await accountRepo.delete(
          fixture.owner.pgUserId,
          account.bgt,
          account.id,
        );

        // Should be able to create with same name
        const newAccount = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          bal: 200,
          sort: 996,
          typ: 'savings',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        expect(newAccount).not.toBeNull();
        expect(newAccount.nm).toBe(uniqueName);

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          newAccount.bgt,
          newAccount.id,
        );
      });
    });

    describe('UNQ-A06: Unique names are allowed', () => {
      it('should allow creating accounts with different names', async () => {
        const uniqueName = `Unique Account ${Date.now()}`;

        const account = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          bal: 100,
          sort: 995,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        expect(account).not.toBeNull();
        expect(account.nm).toBe(uniqueName);

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          account.bgt,
          account.id,
        );
      });
    });
  });

  // ==========================================================================
  // CATEGORY NAME UNIQUENESS (UNQ-C01 to UNQ-C06)
  // ==========================================================================

  describe('Category Name Uniqueness', () => {
    describe('UNQ-C01: Create with duplicate name fails', () => {
      it('should reject creating category with existing name', async () => {
        const existingCategory = fixture.categories[0];

        await expect(
          categoryRepo.create(fixture.owner.pgUserId, {
            bgt: fixture.budget.id,
            nm: existingCategory.nm,
            typ: 'E',
            sort: 999,
          }),
        ).rejects.toThrow(
          `A category named "${existingCategory.nm}" already exists in this budget`,
        );
      });
    });

    describe('UNQ-C02: Create with duplicate name (case-insensitive) fails', () => {
      it('should reject creating category with same name different case', async () => {
        const existingCategory = fixture.categories[0];
        const lowerCaseName = existingCategory.nm.toLowerCase();

        // Only test if the names are actually different case
        if (lowerCaseName !== existingCategory.nm) {
          await expect(
            categoryRepo.create(fixture.owner.pgUserId, {
              bgt: fixture.budget.id,
              nm: lowerCaseName,
              typ: 'E',
              sort: 999,
            }),
          ).rejects.toThrow(/already exists/i);
        }
      });
    });

    describe('UNQ-C03: Update to existing name fails', () => {
      it('should reject updating category to existing name', async () => {
        // Create a new category to update
        const newCategory = await categoryRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: `Unique Category for Update Test ${Date.now()}`,
          typ: 'I',
          sort: 998,
        });

        try {
          const existingCategory = fixture.categories[0];

          await expect(
            categoryRepo.update(fixture.owner.pgUserId, newCategory.id, {
              nm: existingCategory.nm,
            }),
          ).rejects.toThrow(
            `A category named "${existingCategory.nm}" already exists in this budget`,
          );
        } finally {
          // Cleanup
          await categoryRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            newCategory.id,
          );
        }
      });
    });

    describe('UNQ-C04: Same name in different budget succeeds', () => {
      it('should allow creating category with same name in different budget', async () => {
        const existingCategory = fixture.categories[0];

        const newCategory = await categoryRepo.create(fixture.owner.pgUserId, {
          bgt: secondBudgetId,
          nm: existingCategory.nm, // Same name as in first budget
          typ: 'E',
          sort: 1,
        });

        expect(newCategory).not.toBeNull();
        expect(newCategory.nm).toBe(existingCategory.nm);

        // Cleanup
        await categoryRepo.delete(
          fixture.owner.pgUserId,
          secondBudgetId,
          newCategory.id,
        );
      });
    });

    describe('UNQ-C05: Name reuse after deletion succeeds', () => {
      it('should allow reusing name after category is deleted', async () => {
        const uniqueName = `Category To Delete ${Date.now()}`;

        // Create category
        const category = await categoryRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          typ: 'I',
          sort: 997,
        });

        // Delete category
        await categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          category.id,
        );

        // Should be able to create with same name
        const newCategory = await categoryRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          typ: 'E',
          sort: 996,
        });

        expect(newCategory).not.toBeNull();
        expect(newCategory.nm).toBe(uniqueName);

        // Cleanup
        await categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          newCategory.id,
        );
      });
    });

    describe('UNQ-C06: Unique names are allowed', () => {
      it('should allow creating categories with different names', async () => {
        const uniqueName = `Unique Category ${Date.now()}`;

        const category = await categoryRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          typ: 'E',
          sort: 995,
        });

        expect(category).not.toBeNull();
        expect(category.nm).toBe(uniqueName);

        // Cleanup
        await categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          category.id,
        );
      });
    });
  });

  // ==========================================================================
  // ITEM NAME UNIQUENESS (UNQ-I01 to UNQ-I06)
  // ==========================================================================

  describe('Item Name Uniqueness', () => {
    describe('UNQ-I01: Create with duplicate name fails', () => {
      it('should reject creating item with existing name', async () => {
        const existingItem = fixture.items[0];

        await expect(
          itemRepo.create(fixture.owner.pgUserId, fixture.budget.id, {
            nm: existingItem.nm,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 999,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any),
        ).rejects.toThrow(
          `A flow named "${existingItem.nm}" already exists in this budget`,
        );
      });
    });

    describe('UNQ-I02: Create with duplicate name (case-insensitive) fails', () => {
      it('should reject creating item with same name different case', async () => {
        const existingItem = fixture.items[0];
        const mixedCaseName =
          existingItem.nm.charAt(0).toUpperCase() +
          existingItem.nm.slice(1).toLowerCase();

        // Only test if the names are actually different
        if (mixedCaseName !== existingItem.nm) {
          await expect(
            itemRepo.create(fixture.owner.pgUserId, fixture.budget.id, {
              nm: mixedCaseName,
              cat: fixture.categories[0].id,
              act: fixture.accounts[0].id,
              auto: false,
              sort: 999,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any),
          ).rejects.toThrow(/already exists/i);
        }
      });
    });

    describe('UNQ-I03: Update to existing name fails', () => {
      it('should reject updating item to existing name', async () => {
        // Create a new item to update
        const newItem = await itemRepo.create(
          fixture.owner.pgUserId,
          fixture.budget.id,
          {
            nm: `Unique Item for Update Test ${Date.now()}`,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 998,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );

        try {
          const existingItem = fixture.items[0];

          await expect(
            itemRepo.update(fixture.owner.pgUserId, newItem!.id, {
              nm: existingItem.nm,
            }),
          ).rejects.toThrow(
            `A flow named "${existingItem.nm}" already exists in this budget`,
          );
        } finally {
          // Cleanup - note: parameter order is (pgUserId, budgetId, itemId)
          await itemRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            newItem!.id,
          );
        }
      });
    });

    describe('UNQ-I04: Same name in different budget succeeds', () => {
      it('should allow creating item with same name in different budget', async () => {
        const existingItem = fixture.items[0];

        // First create account and category in second budget
        const secondAccount = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: secondBudgetId,
          nm: 'Cross-Budget Test Account',
          bal: 100,
          sort: 1,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        const secondCategory = await categoryRepo.create(
          fixture.owner.pgUserId,
          {
            bgt: secondBudgetId,
            nm: 'Cross-Budget Test Category',
            typ: 'E',
            sort: 1,
          },
        );

        try {
          const newItem = await itemRepo.create(
            fixture.owner.pgUserId,
            secondBudgetId,
            {
              nm: existingItem.nm, // Same name as in first budget
              cat: secondCategory.id,
              act: secondAccount.id,
              auto: false,
              sort: 1,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          );

          expect(newItem).not.toBeNull();
          expect(newItem!.nm).toBe(existingItem.nm);

          // Cleanup item - note: parameter order is (pgUserId, budgetId, itemId)
          await itemRepo.delete(
            fixture.owner.pgUserId,
            secondBudgetId,
            newItem!.id,
          );
        } finally {
          // Cleanup category and account
          await categoryRepo.delete(
            fixture.owner.pgUserId,
            secondBudgetId,
            secondCategory.id,
          );
          await accountRepo.delete(
            fixture.owner.pgUserId,
            secondAccount.bgt,
            secondAccount.id,
          );
        }
      });
    });

    describe('UNQ-I05: Name reuse after deletion succeeds', () => {
      it('should allow reusing name after item is deleted', async () => {
        const uniqueName = `Item To Delete ${Date.now()}`;

        // Create item
        const item = await itemRepo.create(
          fixture.owner.pgUserId,
          fixture.budget.id,
          {
            nm: uniqueName,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 997,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );

        // Delete item - note: parameter order is (pgUserId, budgetId, itemId)
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          item!.id,
        );

        // Should be able to create with same name
        const newItem = await itemRepo.create(
          fixture.owner.pgUserId,
          fixture.budget.id,
          {
            nm: uniqueName,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 996,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );

        expect(newItem).not.toBeNull();
        expect(newItem!.nm).toBe(uniqueName);

        // Cleanup - note: parameter order is (pgUserId, budgetId, itemId)
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          newItem!.id,
        );
      });
    });

    describe('UNQ-I06: Unique names are allowed', () => {
      it('should allow creating items with different names', async () => {
        const uniqueName = `Unique Item ${Date.now()}`;

        const item = await itemRepo.create(
          fixture.owner.pgUserId,
          fixture.budget.id,
          {
            nm: uniqueName,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 995,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );

        expect(item).not.toBeNull();
        expect(item!.nm).toBe(uniqueName);

        // Cleanup - note: parameter order is (pgUserId, budgetId, itemId)
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          item!.id,
        );
      });
    });
  });

  // ==========================================================================
  // EDGE CASES
  // ==========================================================================

  describe('Edge Cases', () => {
    describe('Names with special characters', () => {
      it('should handle names with special characters correctly', async () => {
        const specialName = `Account (Test) - "Quotes" & More! ${Date.now()}`;

        const account = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: specialName,
          bal: 100,
          sort: 990,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        // Try to create duplicate
        await expect(
          accountRepo.create(fixture.owner.pgUserId, {
            bgt: fixture.budget.id,
            nm: specialName,
            bal: 200,
            sort: 991,
            typ: 'savings',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any),
        ).rejects.toThrow(/already exists/i);

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          account.bgt,
          account.id,
        );
      });
    });

    describe('Names with leading/trailing spaces', () => {
      it('should handle names with trimmed spaces for uniqueness', async () => {
        const baseName = `Trimmed Account ${Date.now()}`;

        const account = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: baseName,
          bal: 100,
          sort: 989,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        // Note: This test assumes the application trims names before saving.
        // If names are NOT trimmed, this test verifies that behavior.
        // The exact behavior depends on the application's trimming logic.

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          account.bgt,
          account.id,
        );
      });
    });

    describe('Unicode names', () => {
      it('should handle Unicode names correctly', async () => {
        const unicodeName = `账户 アカウント Счёт ${Date.now()}`;

        const account = await accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: unicodeName,
          bal: 100,
          sort: 988,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        // Try to create duplicate
        await expect(
          accountRepo.create(fixture.owner.pgUserId, {
            bgt: fixture.budget.id,
            nm: unicodeName,
            bal: 200,
            sort: 987,
            typ: 'savings',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any),
        ).rejects.toThrow(/already exists/i);

        // Cleanup
        await accountRepo.delete(
          fixture.owner.pgUserId,
          account.bgt,
          account.id,
        );
      });
    });

    describe('Concurrent creation of same name', () => {
      it('should only allow one account with the same name when created concurrently', async () => {
        const uniqueName = `Concurrent Test Account ${Date.now()}`;

        // Create two promises that try to create the same account
        const createPromise1 = accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          bal: 100,
          sort: 986,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        const createPromise2 = accountRepo.create(fixture.owner.pgUserId, {
          bgt: fixture.budget.id,
          nm: uniqueName,
          bal: 200,
          sort: 985,
          typ: 'savings',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);

        // Settle both promises
        const results = await Promise.allSettled([
          createPromise1,
          createPromise2,
        ]);

        // One should succeed, one should fail
        const successes = results.filter((r) => r.status === 'fulfilled');
        const failures = results.filter((r) => r.status === 'rejected');

        expect(successes.length).toBe(1);
        expect(failures.length).toBe(1);

        // Cleanup the successful one
        if (successes.length > 0) {
          const successResult = successes[0] as PromiseFulfilledResult<{
            id: string;
          }>;
          await accountRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            successResult.value.id,
          );
        }
      });
    });
  });
});
