import { describe, expect, it, mock, beforeEach, afterEach } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const logOnce = mock(async () => 'audit-1');
const recordSubscriptionOrigin = mock(
  async (_pgUserId: string, _originatedOn: Date) => undefined,
);
const findByPaddleIds = mock(async () => ({
  pgUserId: 'user-1',
  email: 'a@example.com',
  paddleSubscriptionId: 'sub_1',
}));

let ledgerMocksActive = false;

const realAudit = {
  ...(await import('../../repositories/financial-audit.repository')),
};
const realSub = {
  ...(await import('../../repositories/subscription.repository')),
};

mock.module('../../repositories/financial-audit.repository', () => ({
  ...realAudit,
  createFinancialAuditRepository: (
    ...args: Parameters<typeof realAudit.createFinancialAuditRepository>
  ) =>
    ledgerMocksActive
      ? ({
          logOnce,
          recordSubscriptionOrigin,
        } as unknown as ReturnType<
          typeof realAudit.createFinancialAuditRepository
        >)
      : realAudit.createFinancialAuditRepository(...args),
}));

mock.module('../../repositories/subscription.repository', () => ({
  ...realSub,
  createSubscriptionRepository: (
    ...args: Parameters<typeof realSub.createSubscriptionRepository>
  ) =>
    ledgerMocksActive
      ? ({ findByPaddleIds } as unknown as ReturnType<
          typeof realSub.createSubscriptionRepository
        >)
      : realSub.createSubscriptionRepository(...args),
}));

const {
  paddleTotalsToDollars,
  recordCompletedSubscriptionPayment,
  recordSubscriptionRefund,
} = await import('../subscription-payment-ledger');

describe('subscription payment ledger', () => {
  beforeEach(() => {
    ledgerMocksActive = true;
    logOnce.mockClear();
    recordSubscriptionOrigin.mockClear();
    findByPaddleIds.mockClear();
    findByPaddleIds.mockImplementation(async () => ({
      pgUserId: 'user-1',
      email: 'a@example.com',
      paddleSubscriptionId: 'sub_1',
    }));
  });

  afterEach(() => {
    ledgerMocksActive = false;
  });

  describe('paddleTotalsToDollars', () => {
    it('books total minus tax so a discount is not treated as collected', () => {
      expect(
        paddleTotalsToDollars({
          subtotal: '1199',
          discount: '600',
          tax: '0',
          total: '599',
        }),
      ).toBe(5.99);
    });

    it('excludes tax remitted to the authority', () => {
      expect(
        paddleTotalsToDollars({
          subtotal: '999',
          tax: '200',
          total: '1199',
        }),
      ).toBe(9.99);
    });

    it('falls back to subtotal minus discount when total is missing', () => {
      expect(paddleTotalsToDollars({ subtotal: '1199', discount: '600' })).toBe(
        5.99,
      );
    });

    it('returns 0 for empty totals', () => {
      expect(paddleTotalsToDollars(undefined)).toBe(0);
      expect(paddleTotalsToDollars({})).toBe(0);
    });
  });

  describe('recordCompletedSubscriptionPayment', () => {
    it('logs the charge and records origin on a paid subscription', async () => {
      await recordCompletedSubscriptionPayment({
        pgUserId: 'user-1',
        userEmail: 'a@example.com',
        transaction: {
          id: 'txn_1',
          subscription_id: 'sub_1',
          billed_at: '2026-09-01T12:00:00.000Z',
          details: { totals: { subtotal: '1199', tax: '0', total: '1199' } },
        },
      });

      expect(logOnce).toHaveBeenCalledTimes(1);
      expect(logOnce).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          eventType: 'subscription_payment_success',
          amount: 11.99,
          paddleTransactionId: 'txn_1',
          paddleSubscriptionId: 'sub_1',
        }),
      );
      expect(recordSubscriptionOrigin).toHaveBeenCalledTimes(1);
      expect(recordSubscriptionOrigin.mock.calls[0][0]).toBe('user-1');
      expect(recordSubscriptionOrigin.mock.calls[0][1]).toEqual(
        new Date('2026-09-01T12:00:00.000Z'),
      );
    });

    it('skips a $0 trial charge', async () => {
      await recordCompletedSubscriptionPayment({
        pgUserId: 'user-1',
        userEmail: 'a@example.com',
        transaction: {
          id: 'txn_trial',
          subscription_id: 'sub_1',
          details: { totals: { total: '0' } },
        },
      });

      expect(logOnce).not.toHaveBeenCalled();
      expect(recordSubscriptionOrigin).not.toHaveBeenCalled();
    });
  });

  describe('recordSubscriptionRefund', () => {
    it('stores a negative refund against the originated user', async () => {
      await recordSubscriptionRefund({
        requestId: 'req-1',
        adjustment: {
          id: 'adj_1',
          action: 'refund',
          transaction_id: 'txn_1',
          subscription_id: 'sub_1',
          totals: { subtotal: '1199', tax: '0', total: '1199' },
        },
      });

      expect(logOnce).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          eventType: 'subscription_payment_refund',
          amount: -11.99,
          paddleTransactionId: 'adj_1',
        }),
      );
    });

    it('does nothing when the adjustment is not a refund, chargeback, or reverse', async () => {
      await recordSubscriptionRefund({
        requestId: 'req-1',
        adjustment: {
          id: 'adj_1',
          action: 'credit',
          totals: { total: '1199' },
        },
      });

      expect(findByPaddleIds).not.toHaveBeenCalled();
      expect(logOnce).not.toHaveBeenCalled();
    });

    it('books a chargeback reverse as a positive refund so the book is not left negative', async () => {
      await recordSubscriptionRefund({
        requestId: 'req-1',
        adjustment: {
          id: 'adj_rev',
          action: 'chargeback_reverse',
          transaction_id: 'txn_1',
          subscription_id: 'sub_1',
          totals: { total: '1199', tax: '0' },
        },
      });

      expect(logOnce).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'subscription_payment_refund',
          amount: 11.99,
          paddleTransactionId: 'adj_rev',
        }),
      );
    });
  });
});
