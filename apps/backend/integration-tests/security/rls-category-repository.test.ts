/**
 * Category Repository RLS Tests
 *
 * Test IDs: CAT-R01 to CAT-W04
 *
 * Tests all category repository operations across all permission levels:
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
import { CategoryRepository } from '../../src/repositories/category.repository';

describe('Category Repository RLS (CAT-R01 to CAT-W04)', () => {
  let fixture: RLSTestFixture;
  let categoryRepo: CategoryRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('CategoryRLS');
    categoryRepo = new CategoryRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // CAT-R01: findByBudgetId
  // ==========================================================================

  describe('CAT-R01: findByBudgetId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read all categories',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const categories = await categoryRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(categories.length).toBeGreaterThan(0);
          expect(categories.length).toBe(fixture.categories.length);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read categories',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const categories = await categoryRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(categories).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // CAT-R02: findById
  // ==========================================================================

  describe('CAT-R02: findById', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read category by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const category = await categoryRepo.findById(
            user.pgUserId,
            fixture.categories[0].id,
          );

          expect(category).not.toBeNull();
          expect(category?.id).toBe(fixture.categories[0].id);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read category by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const category = await categoryRepo.findById(
            user.pgUserId,
            fixture.categories[0].id,
          );

          expect(category).toBeNull();
        },
      );
    });
  });

  // ==========================================================================
  // CAT-R03: findIdNamePairs
  // ==========================================================================

  describe('CAT-R03: findIdNamePairs', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can read ID-name pairs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const pairs = await categoryRepo.findIdNamePairs(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(pairs.length).toBeGreaterThan(0);
          expect(pairs.length).toBe(fixture.categories.length);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot read ID-name pairs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const pairs = await categoryRepo.findIdNamePairs(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(pairs).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // CAT-W01: create
  // ==========================================================================

  describe('CAT-W01: create', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can create category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const category = await categoryRepo.create(user.pgUserId, {
            bgt: fixture.budget.id,
            nm: `Test Category by ${role}`,
            typ: 'E',
            sort: 100,
          });

          expect(category).not.toBeNull();
          expect(category.nm).toBe(`Test Category by ${role}`);

          const afterCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount + 1);

          // Cleanup
          await categoryRepo.delete(fixture.owner.pgUserId, category.id);
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot create category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await categoryRepo.create(user.pgUserId, {
              bgt: fixture.budget.id,
              nm: `Unauthorized Category by ${role}`,
              typ: 'E',
              sort: 999,
            });
          } catch {
            // Expected to throw
          }

          const afterCount = (
            await categoryRepo.findByBudgetId(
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
  // CAT-W02: update
  // ==========================================================================

  describe('CAT-W02: update', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can update category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetCategory = fixture.categories[0];
          const originalCategory = await categoryRepo.findById(
            fixture.owner.pgUserId,
            targetCategory.id,
          );
          const originalName = originalCategory?.nm;

          const newName = `Updated by ${role} ${Date.now()}`;
          await categoryRepo.update(user.pgUserId, targetCategory.id, {
            nm: newName,
          });

          const updatedCategory = await categoryRepo.findById(
            fixture.owner.pgUserId,
            targetCategory.id,
          );
          expect(updatedCategory?.nm).toBe(newName);

          // Restore original name
          await categoryRepo.update(fixture.owner.pgUserId, targetCategory.id, {
            nm: originalName,
          });
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetCategory = fixture.categories[0];
          const originalCategory = await categoryRepo.findById(
            fixture.owner.pgUserId,
            targetCategory.id,
          );
          const originalName = originalCategory?.nm;

          try {
            await categoryRepo.update(user.pgUserId, targetCategory.id, {
              nm: `Hack by ${role}`,
            });
          } catch {
            // Expected
          }

          const category = await categoryRepo.findById(
            fixture.owner.pgUserId,
            targetCategory.id,
          );
          expect(category?.nm).toBe(originalName);
        },
      );
    });
  });

  // ==========================================================================
  // CAT-W03: delete
  // ==========================================================================

  describe('CAT-W03: delete', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can delete category',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create a category to delete (one that doesn't have items)
          const tempCategory = await categoryRepo.create(
            fixture.owner.pgUserId,
            {
              bgt: fixture.budget.id,
              nm: `Temp Category to Delete by ${role}`,
              typ: 'I', // Income type, less likely to have items
              sort: 999,
            },
          );

          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          await categoryRepo.delete(user.pgUserId, tempCategory.id);

          const afterCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount - 1);

          // Verify category is gone
          const deletedCategory = await categoryRepo.findById(
            fixture.owner.pgUserId,
            tempCategory.id,
          );
          expect(deletedCategory).toBeNull();
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot delete category',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create a temp category to try to delete
          const tempCategory = await categoryRepo.create(
            fixture.owner.pgUserId,
            {
              bgt: fixture.budget.id,
              nm: `Target for ${role} delete`,
              typ: 'I',
              sort: 998,
            },
          );

          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await categoryRepo.delete(user.pgUserId, tempCategory.id);
          } catch {
            // Expected
          }

          const afterCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);

          // Cleanup
          await categoryRepo.delete(fixture.owner.pgUserId, tempCategory.id);
        },
      );
    });
  });

  // ==========================================================================
  // CAT-W04: bulkCreate
  // ==========================================================================

  describe('CAT-W04: bulkCreate', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can bulk create categories',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          await categoryRepo.bulkCreate(user.pgUserId, fixture.budget.id, [
            { name: `Bulk Category 1 by ${role}`, type: 'E', sortOrder: 200 },
            { name: `Bulk Category 2 by ${role}`, type: 'I', sortOrder: 201 },
          ]);

          const afterCategories = await categoryRepo.findByBudgetId(
            fixture.owner.pgUserId,
            fixture.budget.id,
          );
          const afterCount = afterCategories.length;
          expect(afterCount).toBe(beforeCount + 2);

          // Cleanup - find and delete created categories by name pattern
          const createdCategories = afterCategories.filter((c) =>
            c.nm.includes(`by ${role}`),
          );
          for (const category of createdCategories) {
            await categoryRepo.delete(fixture.owner.pgUserId, category.id);
          }
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk create categories',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await categoryRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          try {
            await categoryRepo.bulkCreate(user.pgUserId, fixture.budget.id, [
              {
                name: `Unauthorized Bulk 1 by ${role}`,
                type: 'E',
                sortOrder: 900,
              },
              {
                name: `Unauthorized Bulk 2 by ${role}`,
                type: 'I',
                sortOrder: 901,
              },
            ]);
          } catch {
            // Expected
          }

          const afterCount = (
            await categoryRepo.findByBudgetId(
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
