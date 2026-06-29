/**
 * Transaction Repository RLS Tests
 *
 * Test IDs: TXN-R01 to TXN-W02
 *
 * Tests all transaction repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (findExistingHashes, getSumsByItemPositions): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (bulkInsert, bulkInsertHashes): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  PERMISSION_MATRIX,
  type RLSTestFixture,
  type PermissionLevel,
} from '../utils/rls-test-fixture';
import {
  closeTestDatabaseConnection,
  getTestSqlClient,
} from '../utils/rls-test-helpers';
import { TransactionRepository } from '../../src/repositories/transaction.repository';
import { randomUUID } from 'crypto';

describe('Transaction Repository RLS (TXN-R01 to TXN-W02)', () => {
  let fixture: RLSTestFixture;
  let transactionRepo: TransactionRepository;

  // Track transactions created during tests for cleanup
  const createdTransactionHashes: Array<{ itemId: string; hash: string }> = [];

  beforeAll(async () => {
    fixture = await createRLSTestFixture('TransactionRLS');
    transactionRepo = new TransactionRepository({});
  });

  afterAll(async () => {
    // Clean up any created transaction hashes
    if (createdTransactionHashes.length > 0) {
      const sql = getTestSqlClient();
      for (const tx of createdTransactionHashes) {
        await sql`DELETE FROM transaction_hashes WHERE item_id = ${tx.itemId} AND hash = ${tx.hash}`;
      }
    }
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // TXN-R01: findExistingHashes
  // ==========================================================================

  describe('TXN-R01: findExistingHashes', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find existing transaction hashes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Should return a Set (possibly empty if no hashes exist)
          const hashes = await transactionRepo.findExistingHashes(
            user.pgUserId,
            fixture.budget.id,
            [testItem.id],
            ['test-hash-123'],
          );

          expect(hashes).toBeInstanceOf(Set);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find existing transaction hashes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // RLS should return empty set (no access to query hashes)
          const hashes = await transactionRepo.findExistingHashes(
            user.pgUserId,
            fixture.budget.id,
            [testItem.id],
            ['test-hash-123'],
          );

          expect(hashes.size).toBe(0);
        },
      );
    });
  });

  // ==========================================================================
  // TXN-R02: getSumsByItemPositions
  // ==========================================================================

  describe('TXN-R02: getSumsByItemPositions', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can get transaction sums by item positions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Should return a Map (possibly empty if no transactions exist)
          const sums = await transactionRepo.getSumsByItemPositions(
            user.pgUserId,
            fixture.budget.id,
            [testItem.id],
            [1, 2, 3], // test positions
          );

          expect(sums).toBeInstanceOf(Map);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot get transaction sums by item positions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // RLS should return empty Map (no access to budget transactions)
          const sums = await transactionRepo.getSumsByItemPositions(
            user.pgUserId,
            fixture.budget.id,
            [testItem.id],
            [1, 2, 3],
          );

          expect(sums.size).toBe(0);
        },
      );
    });
  });

  // ==========================================================================
  // TXN-W01: bulkInsert
  // ==========================================================================

  describe('TXN-W01: bulkInsert', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can bulk insert transactions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];
          const testHash = `bulk-insert-${role}-${Date.now()}`;
          const testPosition = 10000 + Math.floor(Math.random() * 1000);

          // First, check current state by counting transactions for this position
          const sql = getTestSqlClient();
          const beforeResult = await sql<Array<{ count: string }>>`
          SELECT COUNT(*)::text as count FROM transactions
          WHERE budget_id = ${fixture.budget.id}
            AND item_id = ${testItem.id}
            AND position = ${testPosition}
        `;
          const beforeCount = parseInt(beforeResult[0]?.count ?? '0');

          // Bulk insert should succeed
          await transactionRepo.bulkInsert(user.pgUserId, fixture.budget.id, [
            {
              itemId: testItem.id,
              scheduleId: testItem.scheduleId!,
              position: testPosition,
              amount: 100,
              date: '2024-06-15',
              description: `Test transaction by ${role}`,
              hash: testHash,
            },
          ]);

          // Verify transaction was created
          const afterResult = await sql<Array<{ count: string }>>`
          SELECT COUNT(*)::text as count FROM transactions
          WHERE budget_id = ${fixture.budget.id}
            AND item_id = ${testItem.id}
            AND position = ${testPosition}
        `;
          const afterCount = parseInt(afterResult[0]?.count ?? '0');

          expect(afterCount).toBe(beforeCount + 1);

          // Cleanup
          await sql`
          DELETE FROM transactions
          WHERE budget_id = ${fixture.budget.id}
            AND item_id = ${testItem.id}
            AND hash = ${testHash}
        `;
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk insert transactions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];
          const testHash = `unauthorized-insert-${role}-${Date.now()}`;
          const testPosition = 20000 + Math.floor(Math.random() * 1000);

          const sql = getTestSqlClient();
          const beforeResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transactions
            WHERE budget_id = ${fixture.budget.id}
              AND item_id = ${testItem.id}
              AND position = ${testPosition}
          `;
          const beforeCount = parseInt(beforeResult[0]?.count ?? '0');

          // Attempt to bulk insert should silently fail (no rows inserted due to RLS)
          await transactionRepo.bulkInsert(user.pgUserId, fixture.budget.id, [
            {
              itemId: testItem.id,
              scheduleId: testItem.scheduleId!,
              position: testPosition,
              amount: 9999,
              date: '2024-06-15',
              description: `Unauthorized transaction by ${role}`,
              hash: testHash,
            },
          ]);

          // Verify no transaction was created
          const afterResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transactions
            WHERE budget_id = ${fixture.budget.id}
              AND item_id = ${testItem.id}
              AND position = ${testPosition}
          `;
          const afterCount = parseInt(afterResult[0]?.count ?? '0');

          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // TXN-W02: bulkInsertHashes
  // ==========================================================================

  describe('TXN-W02: bulkInsertHashes', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can bulk insert transaction hashes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];
          const testHash = `hash-insert-${role}-${Date.now()}-${randomUUID().slice(0, 8)}`;

          const sql = getTestSqlClient();

          // Check if hash exists before
          const beforeResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transaction_hashes
            WHERE item_id = ${testItem.id}
              AND hash = ${testHash}
          `;
          const beforeCount = parseInt(beforeResult[0]?.count ?? '0');
          expect(beforeCount).toBe(0);

          // Bulk insert hashes should succeed
          await transactionRepo.bulkInsertHashes(
            user.pgUserId,
            fixture.budget.id,
            [
              {
                itemId: testItem.id,
                hash: testHash,
                date: '2024-06-15',
              },
            ],
          );

          // Verify hash was created
          const afterResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transaction_hashes
            WHERE item_id = ${testItem.id}
              AND hash = ${testHash}
          `;
          const afterCount = parseInt(afterResult[0]?.count ?? '0');

          expect(afterCount).toBe(1);

          // Track for cleanup
          createdTransactionHashes.push({
            itemId: testItem.id,
            hash: testHash,
          });
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk insert transaction hashes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];
          const testHash = `unauthorized-hash-${role}-${Date.now()}-${randomUUID().slice(0, 8)}`;

          const sql = getTestSqlClient();

          // Check hash doesn't exist before
          const beforeResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transaction_hashes
            WHERE item_id = ${testItem.id}
              AND hash = ${testHash}
          `;
          const beforeCount = parseInt(beforeResult[0]?.count ?? '0');
          expect(beforeCount).toBe(0);

          // Attempt to bulk insert hashes should silently fail (no rows inserted due to RLS)
          await transactionRepo.bulkInsertHashes(
            user.pgUserId,
            fixture.budget.id,
            [
              {
                itemId: testItem.id,
                hash: testHash,
                date: '2024-06-15',
              },
            ],
          );

          // Verify hash was NOT created
          const afterResult = await sql<Array<{ count: string }>>`
            SELECT COUNT(*)::text as count FROM transaction_hashes
            WHERE item_id = ${testItem.id}
              AND hash = ${testHash}
          `;
          const afterCount = parseInt(afterResult[0]?.count ?? '0');

          expect(afterCount).toBe(0);
        },
      );
    });
  });
});
