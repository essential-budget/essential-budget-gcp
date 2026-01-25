/**
 * Credits Reconciliation Integration Tests
 *
 * Tests for client-initiated credit reconciliation endpoints:
 * - GET /api/credits/purchase-status/:transactionId
 * - POST /api/credits/reconcile/:transactionId
 *
 * These endpoints allow clients to check if a purchase has been processed
 * and to trigger reconciliation from Paddle API when webhooks are delayed.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import postgres from 'postgres';

// Database connection for test setup
let sql: ReturnType<typeof postgres> | null = null;

function getTestDb(): ReturnType<typeof postgres> {
  if (!sql) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sql = postgres(databaseUrl, {
      max: 5,
      idle_timeout: 10,
      connect_timeout: 10,
    });
  }
  return sql;
}

describe('Credits Reconciliation Endpoints (/api/credits)', () => {
  let testUser: TestUser;
  let otherUser: TestUser;
  let pgUserId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    testUser = await createTestUser({ displayName: 'Reconciliation Test User' });
    otherUser = await createTestUser({ displayName: 'Other User' });

    await setUsernameForTestUser(testUser);
    await setUsernameForTestUser(otherUser);

    // Get the PostgreSQL user ID for direct DB operations
    pgUserId = (await db.getPostgresUserId(testUser.uid)) || '';
  });

  afterAll(async () => {
    // Clean up test credit packs
    if (pgUserId) {
      const testDb = getTestDb();
      await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
    }

    await cleanupTestUsers([testUser, otherUser]);
    await db.close();

    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  describe('GET /api/credits/purchase-status/:transactionId', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/credits/purchase-status/txn_test123',
        testName: 'purchase-status-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should reject invalid transaction ID format', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/credits/purchase-status/invalid-id',
        user: testUser,
        testName: 'purchase-status-invalid-id',
      });

      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty('found', false);
    });

    it('should return found: false for non-existent transaction', async () => {
      const response = await apiRequest<{ found: boolean }>({
        method: 'GET',
        path: '/api/credits/purchase-status/txn_nonexistent123',
        user: testUser,
        testName: 'purchase-status-not-found',
      });

      expect(response.status).toBe(200);
      expect(response.data.found).toBe(false);
    });

    it('should return found: true with credits when transaction exists', async () => {
      // Create a test credit pack directly in the database
      const testDb = getTestDb();
      const transactionId = `txn_test${Date.now()}`;

      await testDb`
        INSERT INTO credit_packs (
          user_id, credits_purchased, credits_remaining,
          price_id, amount_paid, currency, transaction_id, source,
          user_email, expires_at
        ) VALUES (
          ${pgUserId}::uuid, 100, 100,
          'pri_test100', 9.99, 'USD', ${transactionId}, 'purchase',
          ${testUser.email}, NOW() + INTERVAL '90 days'
        )
      `;

      const response = await apiRequest<{
        found: boolean;
        credits?: number;
        transactionId?: string;
      }>({
        method: 'GET',
        path: `/api/credits/purchase-status/${transactionId}`,
        user: testUser,
        testName: 'purchase-status-found',
      });

      expect(response.status).toBe(200);
      expect(response.data.found).toBe(true);
      expect(response.data.credits).toBe(100);
      expect(response.data.transactionId).toBe(transactionId);
    });

    it('should return found: false when transaction belongs to different user', async () => {
      // Create a credit pack for a different user
      const testDb = getTestDb();
      const transactionId = `txn_other${Date.now()}`;
      const otherPgUserId = await db.getPostgresUserId(otherUser.uid);

      await testDb`
        INSERT INTO credit_packs (
          user_id, credits_purchased, credits_remaining,
          price_id, amount_paid, currency, transaction_id, source,
          user_email, expires_at
        ) VALUES (
          ${otherPgUserId}::uuid, 100, 100,
          'pri_test100', 9.99, 'USD', ${transactionId}, 'purchase',
          ${otherUser.email}, NOW() + INTERVAL '90 days'
        )
      `;

      // Test user tries to check status of other user's transaction
      const response = await apiRequest<{ found: boolean }>({
        method: 'GET',
        path: `/api/credits/purchase-status/${transactionId}`,
        user: testUser,
        testName: 'purchase-status-wrong-user',
      });

      expect(response.status).toBe(200);
      expect(response.data.found).toBe(false);
    });
  });

  describe('POST /api/credits/reconcile/:transactionId', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/credits/reconcile/txn_test123',
        testName: 'reconcile-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should reject invalid transaction ID format', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/credits/reconcile/invalid-format',
        user: testUser,
        testName: 'reconcile-invalid-id',
      });

      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty('found', false);
    });

    it('should return cached result when transaction already processed', async () => {
      // Create a test credit pack directly in the database
      const testDb = getTestDb();
      const transactionId = `txn_cached${Date.now()}`;

      await testDb`
        INSERT INTO credit_packs (
          user_id, credits_purchased, credits_remaining,
          price_id, amount_paid, currency, transaction_id, source,
          user_email, expires_at
        ) VALUES (
          ${pgUserId}::uuid, 250, 250,
          'pri_test250', 19.99, 'USD', ${transactionId}, 'purchase',
          ${testUser.email}, NOW() + INTERVAL '90 days'
        )
      `;

      const response = await apiRequest<{
        found: boolean;
        credits?: number;
        source?: string;
      }>({
        method: 'POST',
        path: `/api/credits/reconcile/${transactionId}`,
        user: testUser,
        testName: 'reconcile-cached',
      });

      expect(response.status).toBe(200);
      expect(response.data.found).toBe(true);
      expect(response.data.credits).toBe(250);
      expect(response.data.source).toBe('cache');
    });

    it('should return 404 when transaction not found and belongs to different user', async () => {
      // Create a credit pack for a different user
      const testDb = getTestDb();
      const transactionId = `txn_otherreconcile${Date.now()}`;
      const otherPgUserId = await db.getPostgresUserId(otherUser.uid);

      await testDb`
        INSERT INTO credit_packs (
          user_id, credits_purchased, credits_remaining,
          price_id, amount_paid, currency, transaction_id, source,
          user_email, expires_at
        ) VALUES (
          ${otherPgUserId}::uuid, 100, 100,
          'pri_test100', 9.99, 'USD', ${transactionId}, 'purchase',
          ${otherUser.email}, NOW() + INTERVAL '90 days'
        )
      `;

      // Test user tries to reconcile other user's transaction
      const response = await apiRequest<{
        found: boolean;
        error?: string;
      }>({
        method: 'POST',
        path: `/api/credits/reconcile/${transactionId}`,
        user: testUser,
        testName: 'reconcile-wrong-user',
      });

      expect(response.status).toBe(404);
      expect(response.data.found).toBe(false);
      expect(response.data.error).toBe('Transaction not found');
    });

    // Note: Cannot test actual Paddle API reconciliation without mocking
    // or using a test Paddle environment. The following test verifies
    // the error handling when Paddle returns "not found".
    it('should handle Paddle API errors gracefully', async () => {
      // Use a transaction ID that doesn't exist in our DB or Paddle
      // The reconciliation service will try to fetch from Paddle and get an error
      const response = await apiRequest<{
        found: boolean;
        error?: string;
      }>({
        method: 'POST',
        path: '/api/credits/reconcile/txn_doesnotexist999',
        user: testUser,
        testName: 'reconcile-paddle-error',
      });

      // Should get either a not found or error response
      // (depends on Paddle API key configuration)
      expect([200, 404, 500]).toContain(response.status);
      if (response.status !== 500) {
        expect(response.data.found).toBe(false);
      }
    });
  });

  describe('Transaction ID Validation', () => {
    const invalidIds = [
      'invalid',
      'txn_',
      'TXN_abc123',
      'txn-abc123',
      'txn_abc@123',
      '../txn_abc123',
      'txn_abc123; DROP TABLE credit_packs;',
    ];

    for (const invalidId of invalidIds) {
      it(`should reject invalid transaction ID: "${invalidId}"`, async () => {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/credits/purchase-status/${encodeURIComponent(invalidId)}`,
          user: testUser,
          testName: `purchase-status-invalid-${invalidId.slice(0, 10)}`,
        });

        expect(response.status).toBe(400);
      });
    }

    const validIds = ['txn_abc123', 'txn_ABC123', 'txn_123abc', 'txn_a1b2c3'];

    for (const validId of validIds) {
      it(`should accept valid transaction ID format: "${validId}"`, async () => {
        const response = await apiRequest<{ found: boolean }>({
          method: 'GET',
          path: `/api/credits/purchase-status/${validId}`,
          user: testUser,
          testName: `purchase-status-valid-${validId}`,
        });

        // Should not return 400 - validation passed
        expect(response.status).not.toBe(400);
        expect(response.data).toHaveProperty('found');
      });
    }
  });
});
