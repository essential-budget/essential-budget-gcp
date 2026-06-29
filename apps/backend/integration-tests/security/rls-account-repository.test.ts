/**
 * Account Repository RLS Tests
 *
 * Test IDs: ACC-R01 to ACC-W04
 *
 * Tests all account repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (findByBudgetId, findById, findIdNamePairs): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (create, update, delete, bulkCreate): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  PERMISSION_MATRIX,
  type RLSTestFixture,
  type PermissionLevel,
} from '../utils/rls-test-fixture';
import { closeTestDatabaseConnection } from '../utils/rls-test-helpers';
import { AccountRepository } from '../../src/repositories/account.repository';

describe('Account Repository RLS (ACC-R01 to ACC-W04)', () => {
  let fixture: RLSTestFixture;
  let accountRepo: AccountRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('AccountRLS');
    accountRepo = new AccountRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // ACC-R01: findByBudgetId
  // ==========================================================================

  describe('ACC-R01: findByBudgetId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read all accounts',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const accounts = await accountRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(accounts.length).toBeGreaterThan(0);
          expect(accounts.length).toBe(fixture.accounts.length);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read accounts',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const accounts = await accountRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(accounts).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ACC-R02: findById
  // ==========================================================================

  describe('ACC-R02: findById', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read account by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const account = await accountRepo.findById(
            user.pgUserId,
            fixture.accounts[0].id,
          );

          expect(account).not.toBeNull();
          expect(account?.id).toBe(fixture.accounts[0].id);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read account by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const account = await accountRepo.findById(
            user.pgUserId,
            fixture.accounts[0].id,
          );

          expect(account).toBeNull();
        },
      );
    });
  });

  // ==========================================================================
  // ACC-R03: findIdNamePairs
  // ==========================================================================

  describe('ACC-R03: findIdNamePairs', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read ID-name pairs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const pairs = await accountRepo.findIdNamePairs(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(pairs.length).toBeGreaterThan(0);
          expect(pairs.length).toBe(fixture.accounts.length);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read ID-name pairs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const pairs = await accountRepo.findIdNamePairs(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(pairs).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ACC-W01: create
  // ==========================================================================

  describe('ACC-W01: create', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can create account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const account = await accountRepo.create(user.pgUserId, {
            bgt: fixture.budget.id,
            nm: `Test Account by ${role}`,
            bal: 1000,
            sort: 100,
            typ: 'checking',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any);

          expect(account).not.toBeNull();
          expect(account.nm).toBe(`Test Account by ${role}`);

          const afterCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount + 1);

          // Cleanup
          await accountRepo.delete(fixture.owner.pgUserId, account.id);
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot create account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await accountRepo.create(user.pgUserId, {
              bgt: fixture.budget.id,
              nm: `Unauthorized Account by ${role}`,
              bal: 9999,
              sort: 999,
              typ: 'checking',
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
          } catch {
            // Expected to throw
          }

          const afterCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // ACC-W02: update
  // ==========================================================================

  describe('ACC-W02: update', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can update account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetAccount = fixture.accounts[0];
          const originalAccount = await accountRepo.findById(
            fixture.owner.pgUserId,
            targetAccount.id,
          );
          const originalName = originalAccount?.nm;

          const newName = `Updated by ${role} ${Date.now()}`;
          await accountRepo.update(user.pgUserId, targetAccount.id, {
            nm: newName,
          });

          const updatedAccount = await accountRepo.findById(
            fixture.owner.pgUserId,
            targetAccount.id,
          );
          expect(updatedAccount?.nm).toBe(newName);

          // Restore original name
          await accountRepo.update(fixture.owner.pgUserId, targetAccount.id, {
            nm: originalName,
          });
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetAccount = fixture.accounts[0];
          const originalAccount = await accountRepo.findById(
            fixture.owner.pgUserId,
            targetAccount.id,
          );
          const originalName = originalAccount?.nm;

          try {
            await accountRepo.update(user.pgUserId, targetAccount.id, {
              nm: `Hack by ${role}`,
            });
          } catch {
            // Expected
          }

          const account = await accountRepo.findById(
            fixture.owner.pgUserId,
            targetAccount.id,
          );
          expect(account?.nm).toBe(originalName);
        },
      );
    });
  });

  // ==========================================================================
  // ACC-W03: delete
  // ==========================================================================

  describe('ACC-W03: delete', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can delete account',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create an account to delete
          const tempAccount = await accountRepo.create(fixture.owner.pgUserId, {
            bgt: fixture.budget.id,
            nm: `Temp Account to Delete by ${role}`,
            bal: 100,
            sort: 999,
            typ: 'savings',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any);

          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          await accountRepo.delete(user.pgUserId, tempAccount.id);

          const afterCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount - 1);

          // Verify account is gone
          const deletedAccount = await accountRepo.findById(
            fixture.owner.pgUserId,
            tempAccount.id,
          );
          expect(deletedAccount).toBeNull();
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot delete account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetAccount = fixture.accounts[1]; // Use account 1, not 0 (which might have items)

          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await accountRepo.delete(user.pgUserId, targetAccount.id);
          } catch {
            // Expected
          }

          const afterCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // ACC-W04: bulkCreate
  // ==========================================================================

  describe('ACC-W04: bulkCreate', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can bulk create accounts',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          await accountRepo.bulkCreate(user.pgUserId, fixture.budget.id, [
            {
              name: `Bulk Account 1 by ${role}`,
              balance: 100,
              sortOrder: 200,
              type: 'checking',
            },
            {
              name: `Bulk Account 2 by ${role}`,
              balance: 200,
              sortOrder: 201,
              type: 'savings',
            },
          ]);

          const afterAccounts = await accountRepo.findByBudgetId(
            fixture.owner.pgUserId,
            fixture.budget.id,
          );
          const afterCount = afterAccounts.length;
          expect(afterCount).toBe(beforeCount + 2);

          // Cleanup - find and delete created accounts by name pattern
          const createdAccounts = afterAccounts.filter((a) =>
            a.nm.includes(`by ${role}`),
          );
          for (const account of createdAccounts) {
            await accountRepo.delete(fixture.owner.pgUserId, account.id);
          }
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk create accounts',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await accountRepo.bulkCreate(user.pgUserId, fixture.budget.id, [
              {
                name: `Unauthorized Bulk 1 by ${role}`,
                balance: 9999,
                sortOrder: 900,
                type: 'checking',
              },
              {
                name: `Unauthorized Bulk 2 by ${role}`,
                balance: 9999,
                sortOrder: 901,
                type: 'savings',
              },
            ]);
          } catch {
            // Expected
          }

          const afterCount = (
            await accountRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });
});
