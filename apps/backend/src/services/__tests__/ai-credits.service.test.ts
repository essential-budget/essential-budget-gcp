/**
 * AI Credits Service (v2 pricing D8) - unit suite.
 *
 * Exercises the REAL service with injected dependencies (the deps seam;
 * never process-global mock.module, which poisons the shared bun test
 * process). Pins the business rules:
 *  - purchase: blocklist gate, atomic grant + audit in ONE transaction,
 *    idempotent short-circuit (no second audit row, no SSE) on duplicate
 *    delivery, ai-quota SSE refresh on success;
 *  - refund: clamped revoke + purchase blocklist + audit + SSE, the
 *    fully-spent-balance case still blocklists, and an unknown transaction
 *    is a complete no-op.
 */

import { describe, it, expect, mock, spyOn } from 'bun:test';
import { createAiCreditsService } from '../ai-credits.service';

// Captured at load time: bun's mock.module rewires LIVE import bindings
// process-globally (D-034/D-035), and this suite must always exercise the
// REAL service even if a later-loaded file installs a module mock for it.
const createRealAiCreditsService = createAiCreditsService;
import type { AiCreditRepository } from '../../repositories/ai-credit.repository';
import type { transaction } from '../../db/config';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const FIREBASE_UID = 'firebase-uid-1';

const grantRow = {
  id: 'grant-1',
  userId: USER_ID,
  cents: 500,
  paddleTransactionId: 'txn_ai_1',
  priceId: 'pri_ai_500',
  createdAt: new Date('2026-08-08T00:00:00.000Z'),
};

function makeHarness(
  overrides: {
    grantResult?: typeof grantRow | null;
    revokeResult?: {
      centsRevoked: number;
      pgUserId: string;
      userEmail: string | null;
    } | null;
    purchaseLookup?: typeof grantRow | null;
    isBlocked?: boolean;
  } = {},
) {
  const aiCreditRepo = {
    getBalanceCents: mock(() => Promise.resolve(0)),
    findPurchaseByTransactionIdForUser: mock(() => Promise.resolve(null)),
    findPurchaseByTransactionId: mock(() =>
      Promise.resolve(overrides.purchaseLookup ?? null),
    ),
    grantPurchase: mock(() => Promise.resolve(overrides.grantResult ?? null)),
    revokeByTransactionId: mock(() =>
      Promise.resolve(overrides.revokeResult ?? null),
    ),
    drawPurchasedCredits: mock(() => Promise.resolve(0)),
  } satisfies AiCreditRepository;

  const auditLog = mock(() => Promise.resolve('audit-1'));
  const blocklist = {
    isBlocked: mock(() => Promise.resolve(overrides.isBlocked ?? false)),
    block: mock(() => Promise.resolve()),
  };
  const checkMonthlyBudget = mock(() =>
    Promise.resolve({
      allowed: true,
      usedCents: 100,
      limitCents: 500,
      remainingCents: 900,
      textCostCents: 100,
      imageCostCents: 0,
      requestCount: 1,
      imageCount: 0,
      purchasedBalanceCents: 500,
      purchasedDrawnWindowCents: 0,
      windowStart: new Date('2026-08-01T00:00:00.000Z'),
      resetsAt: new Date('2026-09-01T00:00:00.000Z'),
    }),
  );
  const publish = mock(() => Promise.resolve());
  const transactions: number[] = [];

  const service = createRealAiCreditsService({
    transaction: (async (cb: (tx: unknown) => Promise<unknown>) => {
      transactions.push(1);
      return cb({} /* fake tx client; repos are injected below */);
    }) as unknown as typeof transaction,
    createAiCreditRepo: () => aiCreditRepo,
    createAuditRepo: () =>
      ({ log: auditLog }) as unknown as ReturnType<
        typeof import('../../repositories/financial-audit.repository').createFinancialAuditRepository
      >,
    createBlocklistRepo: () =>
      blocklist as unknown as ReturnType<
        typeof import('../../repositories/purchase-blocklist.repository').createPurchaseBlocklistRepository
      >,
    createAiUsageRepo: () =>
      ({ checkMonthlyBudget }) as unknown as ReturnType<
        typeof import('../../repositories/ai-usage.repository').createAIUsageRepository
      >,
    getFirebaseUid: mock(() => Promise.resolve(FIREBASE_UID)),
    publish,
  });

  return {
    service,
    aiCreditRepo,
    auditLog,
    blocklist,
    publish,
    transactions,
    checkMonthlyBudget,
  };
}

const purchaseParams = {
  pgUserId: USER_ID,
  firebaseUid: FIREBASE_UID,
  userEmail: 'user@example.com',
  priceId: 'pri_ai_500',
  transactionId: 'txn_ai_1',
  credits: 500,
  amount: 6.99,
  currency: 'USD',
};

describe('processPurchase', () => {
  it('grants 500 credits as 500 cents, audits in the same transaction, and publishes the quota event', async () => {
    const h = makeHarness({ grantResult: grantRow });

    await h.service.processPurchase(purchaseParams);

    expect(h.transactions).toHaveLength(1);
    expect(h.aiCreditRepo.grantPurchase).toHaveBeenCalledWith({
      userId: USER_ID,
      userEmail: 'user@example.com',
      cents: 500, // 1 credit = 1 cent (D7)
      priceId: 'pri_ai_500',
      transactionId: 'txn_ai_1',
    });
    expect(h.auditLog).toHaveBeenCalledTimes(1);
    expect(h.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ai_credits_purchased',
        paddleTransactionId: 'txn_ai_1',
        amount: 6.99,
      }),
    );
    // The meter refreshes over the same ai-quota SSE event AI spend uses.
    expect(h.publish).toHaveBeenCalledTimes(1);
  });

  it('duplicate delivery is a full no-op after the grant conflict: no audit, no SSE', async () => {
    const h = makeHarness({ grantResult: null });

    await h.service.processPurchase(purchaseParams);

    expect(h.aiCreditRepo.grantPurchase).toHaveBeenCalledTimes(1);
    expect(h.auditLog).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('a blocklisted account cannot purchase (refund-abuse gate)', async () => {
    const h = makeHarness({ isBlocked: true });

    await expect(h.service.processPurchase(purchaseParams)).rejects.toThrow(
      'not eligible for purchases',
    );
    expect(h.transactions).toHaveLength(0);
    expect(h.aiCreditRepo.grantPurchase).not.toHaveBeenCalled();
  });
});

describe('processRefund', () => {
  it('revokes the unspent balance, blocklists the user, audits, and publishes', async () => {
    const h = makeHarness({
      revokeResult: {
        centsRevoked: 300,
        pgUserId: USER_ID,
        userEmail: 'user@example.com',
      },
    });

    await h.service.processRefund('txn_ai_1');

    expect(h.blocklist.block).toHaveBeenCalledWith(
      USER_ID,
      'Refund processed',
      'system',
    );
    expect(h.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ai_credits_revoked_refund',
        paddleTransactionId: 'txn_ai_1',
        eventData: expect.objectContaining({ centsRevoked: 300 }),
      }),
    );
    expect(h.publish).toHaveBeenCalledTimes(1);
  });

  it('a fully-spent balance still blocklists the refunder (money left, credits gone)', async () => {
    const h = makeHarness({
      revokeResult: null,
      purchaseLookup: grantRow,
    });

    await h.service.processRefund('txn_ai_1');

    expect(h.blocklist.block).toHaveBeenCalledWith(
      USER_ID,
      'Refund processed',
      'system',
    );
    // Nothing was revoked, so no revoke audit row and no SSE.
    expect(h.auditLog).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('a transaction that is not an AI-credit purchase is a complete no-op', async () => {
    const h = makeHarness({ revokeResult: null, purchaseLookup: null });

    await h.service.processRefund('txn_icon_pack');

    expect(h.blocklist.block).not.toHaveBeenCalled();
    expect(h.auditLog).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });
});

describe('default dependency seams (production wiring)', () => {
  it('the default publish path routes through redisService and the SSE-failure catch never throws', async () => {
    const { redisService } = await import('../redis');
    const publishSpy = spyOn(redisService, 'publish').mockResolvedValue(
      undefined as never,
    );
    try {
      // publish deliberately NOT overridden: the default wrapper must run.
      const h = makeHarness({ grantResult: grantRow });
      const service = createRealAiCreditsService({
        transaction: (async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({})) as unknown as typeof transaction,
        createAiCreditRepo: () => h.aiCreditRepo,
        createAuditRepo: () =>
          ({ log: h.auditLog }) as unknown as ReturnType<
            typeof import('../../repositories/financial-audit.repository').createFinancialAuditRepository
          >,
        createBlocklistRepo: () =>
          h.blocklist as unknown as ReturnType<
            typeof import('../../repositories/purchase-blocklist.repository').createPurchaseBlocklistRepository
          >,
        createAiUsageRepo: () =>
          ({
            checkMonthlyBudget: h.checkMonthlyBudget,
          }) as unknown as ReturnType<
            typeof import('../../repositories/ai-usage.repository').createAIUsageRepository
          >,
        getFirebaseUid: mock(() => Promise.resolve(FIREBASE_UID)),
      });
      await service.processPurchase(purchaseParams);
      expect(publishSpy).toHaveBeenCalledTimes(1);
      expect(publishSpy.mock.calls[0][0]).toBe('data-changes');

      // A failing budget read inside the SSE helper is swallowed (best-effort).
      h.checkMonthlyBudget.mockImplementationOnce(() =>
        Promise.reject(new Error('db down')),
      );
      await service.processPurchase({
        ...purchaseParams,
        transactionId: 'txn_ai_2',
      });
      // Purchase still succeeded (grant + audit), only the SSE was dropped.
      expect(h.aiCreditRepo.grantPurchase).toHaveBeenCalledTimes(2);
    } finally {
      publishSpy.mockRestore();
    }
  });

  it('the default firebaseUid lookup resolves through the user repository on refunds', async () => {
    const { UserRepository } = await import(
      '../../repositories/user.repository'
    );
    const uidSpy = spyOn(
      UserRepository.prototype,
      'getFirebaseUid',
    ).mockResolvedValue(FIREBASE_UID);
    try {
      const h = makeHarness({
        revokeResult: {
          centsRevoked: 100,
          pgUserId: USER_ID,
          userEmail: 'user@example.com',
        },
      });
      // getFirebaseUid deliberately NOT overridden: the default seam must run.
      const service = createRealAiCreditsService({
        transaction: (async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({})) as unknown as typeof transaction,
        createAiCreditRepo: () => h.aiCreditRepo,
        createAuditRepo: () =>
          ({ log: h.auditLog }) as unknown as ReturnType<
            typeof import('../../repositories/financial-audit.repository').createFinancialAuditRepository
          >,
        createBlocklistRepo: () =>
          h.blocklist as unknown as ReturnType<
            typeof import('../../repositories/purchase-blocklist.repository').createPurchaseBlocklistRepository
          >,
        createAiUsageRepo: () =>
          ({
            checkMonthlyBudget: h.checkMonthlyBudget,
          }) as unknown as ReturnType<
            typeof import('../../repositories/ai-usage.repository').createAIUsageRepository
          >,
        publish: h.publish,
      });
      await service.processRefund('txn_ai_1');
      expect(uidSpy).toHaveBeenCalledWith(USER_ID);
      expect(h.publish).toHaveBeenCalledTimes(1);
    } finally {
      uidSpy.mockRestore();
    }
  });

  it('a refund SSE lookup failure is swallowed (revoke + blocklist already landed)', async () => {
    const h = makeHarness({
      revokeResult: {
        centsRevoked: 100,
        pgUserId: USER_ID,
        userEmail: 'user@example.com',
      },
    });
    const service = createRealAiCreditsService({
      transaction: (async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({})) as unknown as typeof transaction,
      createAiCreditRepo: () => h.aiCreditRepo,
      createAuditRepo: () =>
        ({ log: h.auditLog }) as unknown as ReturnType<
          typeof import('../../repositories/financial-audit.repository').createFinancialAuditRepository
        >,
      createBlocklistRepo: () =>
        h.blocklist as unknown as ReturnType<
          typeof import('../../repositories/purchase-blocklist.repository').createPurchaseBlocklistRepository
        >,
      createAiUsageRepo: () =>
        ({ checkMonthlyBudget: h.checkMonthlyBudget }) as unknown as ReturnType<
          typeof import('../../repositories/ai-usage.repository').createAIUsageRepository
        >,
      getFirebaseUid: mock(() => Promise.reject(new Error('lookup down'))),
      publish: h.publish,
    });

    // Must not throw: the SSE tail is best-effort.
    await service.processRefund('txn_ai_1');
    expect(h.blocklist.block).toHaveBeenCalledTimes(1);
    expect(h.publish).not.toHaveBeenCalled();
  });
});
