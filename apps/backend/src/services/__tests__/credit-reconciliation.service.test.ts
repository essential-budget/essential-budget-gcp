/**
 * Unit Tests: Credit Reconciliation Service
 *
 * Tests the client-initiated reconciliation logic for credit purchases.
 */

import { describe, it, expect, mock } from 'bun:test';
import {
  checkPurchaseStatus,
  reconcileTransaction,
  type ReconcileDependencies,
} from '../credit-reconciliation.service';
import type { CreditPack } from '@my-eb-app/shared';

describe('Credit Reconciliation Service', () => {
  // Mock credit pack data
  const mockCreditPack: CreditPack = {
    id: 'pack-123',
    creditsPurchased: 100,
    creditsRemaining: 100,
    priceId: 'pri_100',
    amtPaid: 9.99,
    currency: 'USD',
    txnId: 'txn_abc123',
    src: 'purchase',
    purchasedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    revokedAt: null,
    revokeReason: null,
  };

  describe('checkPurchaseStatus', () => {
    it('should return found: true when pack exists and user owns it', async () => {
      const mockRepo = {
        findByTransactionId: mock(() => Promise.resolve(mockCreditPack)),
        findByTransactionIdForUser: mock(() => Promise.resolve(mockCreditPack)),
        findByUserId: mock(() => Promise.resolve([mockCreditPack])),
        getBalance: mock(() =>
          Promise.resolve({
            total: 100,
            activePacks: 1,
            nextExp: null,
            packs: [],
          }),
        ),
        findActiveByUserId: mock(() => Promise.resolve([])),
        create: mock(() => Promise.resolve(mockCreditPack)),
        consumeCredits: mock(() =>
          Promise.resolve({ consumed: 0, packIds: [] }),
        ),
        revokeByTransactionId: mock(() =>
          Promise.resolve({
            creditsRevoked: 0,
            pgUserId: null,
            userEmail: null,
          }),
        ),
        revokeAllForUser: mock(() => Promise.resolve(0)),
        revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
        markExpiredPacks: mock(() =>
          Promise.resolve({ count: 0, userIds: [] }),
        ),
      };

      const result = await checkPurchaseStatus('txn_abc123', 'user-123', {
        creditPackRepo: mockRepo,
      });

      expect(result.found).toBe(true);
      expect(result.credits).toBe(100);
      expect(result.transactionId).toBe('txn_abc123');
    });

    it('should return found: false when pack does not exist', async () => {
      const mockRepo = {
        findByTransactionId: mock(() => Promise.resolve(null)),
        findByTransactionIdForUser: mock(() => Promise.resolve(null)),
        findByUserId: mock(() => Promise.resolve([])),
        getBalance: mock(() =>
          Promise.resolve({
            total: 0,
            activePacks: 0,
            nextExp: null,
            packs: [],
          }),
        ),
        findActiveByUserId: mock(() => Promise.resolve([])),
        create: mock(() => Promise.resolve(mockCreditPack)),
        consumeCredits: mock(() =>
          Promise.resolve({ consumed: 0, packIds: [] }),
        ),
        revokeByTransactionId: mock(() =>
          Promise.resolve({
            creditsRevoked: 0,
            pgUserId: null,
            userEmail: null,
          }),
        ),
        revokeAllForUser: mock(() => Promise.resolve(0)),
        revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
        markExpiredPacks: mock(() =>
          Promise.resolve({ count: 0, userIds: [] }),
        ),
      };

      const result = await checkPurchaseStatus('txn_notfound', 'user-123', {
        creditPackRepo: mockRepo,
      });

      expect(result.found).toBe(false);
    });

    it('should return found: false when pack exists but user does not own it', async () => {
      const mockRepo = {
        findByTransactionId: mock(() => Promise.resolve(mockCreditPack)),
        findByTransactionIdForUser: mock(() => Promise.resolve(null)), // User doesn't own it
        findByUserId: mock(() => Promise.resolve([])), // User has no packs
        getBalance: mock(() =>
          Promise.resolve({
            total: 0,
            activePacks: 0,
            nextExp: null,
            packs: [],
          }),
        ),
        findActiveByUserId: mock(() => Promise.resolve([])),
        create: mock(() => Promise.resolve(mockCreditPack)),
        consumeCredits: mock(() =>
          Promise.resolve({ consumed: 0, packIds: [] }),
        ),
        revokeByTransactionId: mock(() =>
          Promise.resolve({
            creditsRevoked: 0,
            pgUserId: null,
            userEmail: null,
          }),
        ),
        revokeAllForUser: mock(() => Promise.resolve(0)),
        revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
        markExpiredPacks: mock(() =>
          Promise.resolve({ count: 0, userIds: [] }),
        ),
      };

      const result = await checkPurchaseStatus('txn_abc123', 'other-user', {
        creditPackRepo: mockRepo,
      });

      expect(result.found).toBe(false);
    });

    it('should use single optimized query for ownership check', async () => {
      const mockFindByTransactionIdForUser = mock(() =>
        Promise.resolve(mockCreditPack),
      );
      const mockFindByUserId = mock(() => Promise.resolve([mockCreditPack]));

      const mockRepo = {
        findByTransactionId: mock(() => Promise.resolve(mockCreditPack)),
        findByTransactionIdForUser: mockFindByTransactionIdForUser,
        findByUserId: mockFindByUserId,
        getBalance: mock(() =>
          Promise.resolve({
            total: 100,
            activePacks: 1,
            nextExp: null,
            packs: [],
          }),
        ),
        findActiveByUserId: mock(() => Promise.resolve([])),
        create: mock(() => Promise.resolve(mockCreditPack)),
        consumeCredits: mock(() =>
          Promise.resolve({ consumed: 0, packIds: [] }),
        ),
        revokeByTransactionId: mock(() =>
          Promise.resolve({
            creditsRevoked: 0,
            pgUserId: null,
            userEmail: null,
          }),
        ),
        revokeAllForUser: mock(() => Promise.resolve(0)),
        revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
        markExpiredPacks: mock(() =>
          Promise.resolve({ count: 0, userIds: [] }),
        ),
      };

      await checkPurchaseStatus('txn_abc123', 'user-123', {
        creditPackRepo: mockRepo,
      });

      // Optimized path: uses findByTransactionIdForUser (single query)
      expect(mockFindByTransactionIdForUser).toHaveBeenCalledTimes(1);
      expect(mockFindByTransactionIdForUser).toHaveBeenCalledWith(
        'txn_abc123',
        'user-123',
      );
      // Old path (findByUserId) should NOT be called
      expect(mockFindByUserId).not.toHaveBeenCalled();
    });
  });

  describe('reconcileTransaction', () => {
    const baseParams = {
      transactionId: 'txn_new123',
      firebaseUid: 'firebase-123',
      pgUserId: 'user-123',
      userEmail: 'test@example.com',
      requestId: 'req-123',
    };

    it('should return cached result when transaction already processed', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(mockCreditPack)),
          findByTransactionIdForUser: mock(() =>
            Promise.resolve(mockCreditPack),
          ),
          findByUserId: mock(() => Promise.resolve([mockCreditPack])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 100,
              activePacks: 1,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() => Promise.resolve(null)),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'credits' as const, credits: 100 }),
        ),
      };

      const result = await reconcileTransaction(
        { ...baseParams, transactionId: 'txn_abc123' },
        mockDeps,
      );

      expect(result.found).toBe(true);
      expect(result.source).toBe('cache');
      expect(result.credits).toBe(100);
      expect(mockDeps.fetchTransaction).not.toHaveBeenCalled();
    });

    it('should fetch from Paddle and process when not in cache', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(null)),
          findByTransactionIdForUser: mock(() => Promise.resolve(null)),
          findByUserId: mock(() => Promise.resolve([])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 0,
              activePacks: 0,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() =>
          Promise.resolve({
            id: 'txn_new123',
            status: 'completed',
            custom_data: { firebase_uid: 'firebase-123' },
            items: [{ price: { id: 'pri_100' } }],
            details: { totals: { total: '999' } },
            currency_code: 'USD',
          }),
        ),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'credits' as const, credits: 100 }),
        ),
      };

      const result = await reconcileTransaction(baseParams, mockDeps);

      expect(result.found).toBe(true);
      expect(result.source).toBe('paddle_api');
      expect(result.credits).toBe(100);
      expect(mockDeps.fetchTransaction).toHaveBeenCalledWith('txn_new123');
      expect(mockDeps.processTransaction).toHaveBeenCalled();
    });

    it('should reject when transaction belongs to different user', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(null)),
          findByTransactionIdForUser: mock(() => Promise.resolve(null)),
          findByUserId: mock(() => Promise.resolve([])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 0,
              activePacks: 0,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() =>
          Promise.resolve({
            id: 'txn_new123',
            status: 'completed',
            custom_data: { firebase_uid: 'other-firebase-uid' }, // Different user
            items: [{ price: { id: 'pri_100' } }],
          }),
        ),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'credits' as const, credits: 100 }),
        ),
      };

      const result = await reconcileTransaction(baseParams, mockDeps);

      expect(result.found).toBe(false);
      expect(result.error).toBe('Transaction not found');
      expect(mockDeps.processTransaction).not.toHaveBeenCalled();
    });

    it('should return pending status for non-completed transactions', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(null)),
          findByTransactionIdForUser: mock(() => Promise.resolve(null)),
          findByUserId: mock(() => Promise.resolve([])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 0,
              activePacks: 0,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() =>
          Promise.resolve({
            id: 'txn_new123',
            status: 'pending', // Not completed yet
            custom_data: { firebase_uid: 'firebase-123' },
          }),
        ),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'credits' as const, credits: 100 }),
        ),
      };

      const result = await reconcileTransaction(baseParams, mockDeps);

      expect(result.found).toBe(false);
      expect(result.status).toBe('pending');
      expect(result.message).toBe('Transaction not yet completed');
      expect(mockDeps.processTransaction).not.toHaveBeenCalled();
    });

    it('should handle subscription transactions', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(null)),
          findByTransactionIdForUser: mock(() => Promise.resolve(null)),
          findByUserId: mock(() => Promise.resolve([])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 0,
              activePacks: 0,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() =>
          Promise.resolve({
            id: 'txn_sub123',
            status: 'completed',
            subscription_id: 'sub_123',
            custom_data: { firebase_uid: 'firebase-123' },
          }),
        ),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'subscription' as const }),
        ),
      };

      const result = await reconcileTransaction(baseParams, mockDeps);

      expect(result.found).toBe(true);
      expect(result.type).toBe('subscription');
      expect(result.source).toBe('paddle_api');
    });

    it('should return not found when Paddle returns null', async () => {
      const mockDeps: ReconcileDependencies = {
        creditPackRepo: {
          findByTransactionId: mock(() => Promise.resolve(null)),
          findByTransactionIdForUser: mock(() => Promise.resolve(null)),
          findByUserId: mock(() => Promise.resolve([])),
          getBalance: mock(() =>
            Promise.resolve({
              total: 0,
              activePacks: 0,
              nextExp: null,
              packs: [],
            }),
          ),
          findActiveByUserId: mock(() => Promise.resolve([])),
          create: mock(() => Promise.resolve(mockCreditPack)),
          consumeCredits: mock(() =>
            Promise.resolve({ consumed: 0, packIds: [] }),
          ),
          revokeByTransactionId: mock(() =>
            Promise.resolve({
              creditsRevoked: 0,
              pgUserId: null,
              userEmail: null,
            }),
          ),
          revokeAllForUser: mock(() => Promise.resolve(0)),
          revokeBonusCreditsForUser: mock(() => Promise.resolve(0)),
          markExpiredPacks: mock(() =>
            Promise.resolve({ count: 0, userIds: [] }),
          ),
        },
        fetchTransaction: mock(() => Promise.resolve(null)),
        processTransaction: mock(() =>
          Promise.resolve({ type: 'credits' as const, credits: 100 }),
        ),
      };

      const result = await reconcileTransaction(baseParams, mockDeps);

      expect(result.found).toBe(false);
      expect(result.error).toBe('Transaction not found in Paddle');
    });
  });
});
