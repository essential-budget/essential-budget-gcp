/**
 * Persist Premium money movements for unit economics and consultant equity.
 *
 * The subscriptions row only keeps the latest transaction id. These writes
 * are the going-forward history: each successful charge, each refund or
 * chargeback, and the first paid charge date (the origin used as "created").
 */

import { createFinancialAuditRepository } from '../repositories/financial-audit.repository';
import { createSubscriptionRepository } from '../repositories/subscription.repository';

export interface LedgerPaddleTotals {
  subtotal?: string;
  total?: string;
}

export interface LedgerPaddleTransaction {
  id: string;
  subscription_id?: string;
  customer_id?: string;
  currency_code?: string;
  billed_at?: string | null;
  created_at?: string | null;
  details?: { totals?: LedgerPaddleTotals };
}

export interface LedgerPaddleAdjustment {
  id?: string;
  action?: string;
  transaction_id?: string | null;
  subscription_id?: string | null;
  customer_id?: string | null;
  currency_code?: string;
  totals?: LedgerPaddleTotals;
}

/**
 * Paddle Billing stores totals in the smallest currency unit as a string.
 * financial_audit_log.amount is dollars (the table's existing convention).
 * Prefer subtotal so sales tax is not treated as revenue.
 */
export function paddleTotalsToDollars(
  totals?: LedgerPaddleTotals | null,
): number {
  const raw = totals?.subtotal ?? totals?.total;
  if (raw == null || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n / 100 : 0;
}

function chargePaidAt(transaction: LedgerPaddleTransaction): Date {
  const raw = transaction.billed_at || transaction.created_at;
  if (!raw) return new Date();
  const paidAt = new Date(raw);
  return Number.isNaN(paidAt.getTime()) ? new Date() : paidAt;
}

export async function recordCompletedSubscriptionPayment(params: {
  pgUserId: string;
  userEmail: string;
  transaction: LedgerPaddleTransaction;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  const { pgUserId, userEmail, transaction, ipAddress, userAgent } = params;
  const amount = paddleTotalsToDollars(transaction.details?.totals);
  if (amount === 0) {
    return;
  }

  const auditRepo = createFinancialAuditRepository();
  await auditRepo.logOnce({
    userId: pgUserId,
    userEmail,
    eventType: 'subscription_payment_success',
    amount,
    currency: transaction.currency_code || 'USD',
    paddleTransactionId: transaction.id,
    paddleSubscriptionId: transaction.subscription_id,
    eventData: {
      customerId: transaction.customer_id ?? null,
      billedAt: transaction.billed_at ?? null,
    },
    ipAddress,
    userAgent,
  });

  await auditRepo.recordSubscriptionOrigin(
    pgUserId,
    chargePaidAt(transaction),
    transaction.subscription_id ?? null,
  );
}

export async function recordSubscriptionRefund(params: {
  adjustment: LedgerPaddleAdjustment;
  requestId: string;
}): Promise<void> {
  const { adjustment, requestId } = params;
  const action = adjustment.action ?? '';
  if (action !== 'refund' && action !== 'chargeback') {
    return;
  }

  const amount = paddleTotalsToDollars(adjustment.totals);
  if (amount === 0) {
    return;
  }

  const repo = createSubscriptionRepository({ correlationId: requestId });
  const row = await repo.findByPaddleIds({
    subscriptionId: adjustment.subscription_id ?? null,
    customerId: adjustment.customer_id ?? null,
  });
  if (!row) {
    console.error(`[${requestId}] No local subscription for money adjustment`, {
      adjustmentId: adjustment.id,
      subscriptionId: adjustment.subscription_id,
      action,
    });
    return;
  }

  const auditRepo = createFinancialAuditRepository();
  await auditRepo.logOnce({
    userId: row.pgUserId,
    userEmail: row.email,
    eventType: 'subscription_payment_refund',
    amount: -Math.abs(amount),
    currency: adjustment.currency_code || 'USD',
    paddleTransactionId:
      adjustment.id ?? adjustment.transaction_id ?? undefined,
    paddleSubscriptionId:
      adjustment.subscription_id ?? row.paddleSubscriptionId ?? undefined,
    eventData: {
      action,
      originalTransactionId: adjustment.transaction_id ?? null,
      adjustmentId: adjustment.id ?? null,
    },
  });
}
