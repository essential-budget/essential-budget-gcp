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
  tax?: string;
  discount?: string;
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

function parsePaddleMinor(raw?: string | null): number | null {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Copy the Paddle SDK totals we book from. Both reconciliation mappers must
 * carry the same fields as the live webhook, or logOnce makes the first
 * observer's figure permanent.
 */
export function mapPaddleSdkTotals(
  totals?: {
    subtotal?: string | null;
    tax?: string | null;
    discount?: string | null;
    total?: string | null;
  } | null,
): LedgerPaddleTotals | undefined {
  if (!totals) return undefined;
  const mapped: LedgerPaddleTotals = {};
  if (totals.subtotal != null && totals.subtotal !== '') {
    mapped.subtotal = String(totals.subtotal);
  }
  if (totals.tax != null && totals.tax !== '') {
    mapped.tax = String(totals.tax);
  }
  if (totals.discount != null && totals.discount !== '') {
    mapped.discount = String(totals.discount);
  }
  if (totals.total != null && totals.total !== '') {
    mapped.total = String(totals.total);
  }
  return Object.keys(mapped).length === 0 ? undefined : mapped;
}

export function paddleTransactionDetails(
  details?: {
    totals?: Parameters<typeof mapPaddleSdkTotals>[0];
  } | null,
): { totals: LedgerPaddleTotals } | undefined {
  const totals = mapPaddleSdkTotals(details?.totals);
  return totals ? { totals } : undefined;
}

/**
 * Paddle Billing stores totals in the smallest currency unit as a string.
 * financial_audit_log.amount is dollars (the table's existing convention).
 * Book collected money after discount, excluding tax remitted to the
 * authority: total minus tax. Subtotal is before discount, so it is not
 * revenue. When total is missing, fall back to subtotal minus discount.
 */
export function paddleTotalsToDollars(
  totals?: LedgerPaddleTotals | null,
): number {
  const total = parsePaddleMinor(totals?.total);
  const tax = parsePaddleMinor(totals?.tax) ?? 0;
  if (total != null) {
    return Math.max(0, total - tax) / 100;
  }
  const subtotal = parsePaddleMinor(totals?.subtotal);
  const discount = parsePaddleMinor(totals?.discount) ?? 0;
  if (subtotal != null) {
    return Math.max(0, subtotal - discount) / 100;
  }
  return 0;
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
  const isReverse = action === 'chargeback_reverse';
  if (action !== 'refund' && action !== 'chargeback' && !isReverse) {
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
    amount: isReverse ? Math.abs(amount) : -Math.abs(amount),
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
