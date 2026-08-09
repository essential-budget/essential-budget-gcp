/**
 * AI Credits Service (v2 pricing D8)
 *
 * Business logic for the purchasable "500 AI Credits" pack: a one-time $6.99
 * Paddle purchase granting AI_CREDITS_PACK_CREDITS credits (1 credit = 1 cent,
 * D7) as a persistent rollover balance. Follows the icon-credits service
 * patterns (idempotent grant, atomic grant + audit, refund revoke + purchase
 * blocklist, best-effort SSE), but the balance lives in the append-only
 * ai_credit_ledger and the SSE notification is the ai-quota event, since the
 * purchased balance surfaces on the AI credits meter, not the icon meter.
 */

import { transaction } from '../db/config';
import {
  createAiCreditRepository,
  type AiCreditGrant,
} from '../repositories/ai-credit.repository';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { createFinancialAuditRepository } from '../repositories/financial-audit.repository';
import { createPurchaseBlocklistRepository } from '../repositories/purchase-blocklist.repository';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import {
  AI_CREDITS_PACK_CREDITS,
  CENTS_PER_AI_CREDIT,
} from '@my-eb-app/shared';
import { redisService } from './redis';
import { createAiQuotaChangeEvent } from '../types/events';

// ============================================================================
// TYPES
// ============================================================================

export interface ProcessAiCreditPurchaseParams {
  pgUserId: string;
  firebaseUid: string; // Required for SSE routing
  userEmail: string;
  priceId: string;
  transactionId: string;
  /** Credits granted by the pack (AI_CREDITS_PACK_CREDITS). */
  credits: number;
  /** Amount paid in major units, as reported by Paddle (audit trail only). */
  amount: number;
  currency: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface AiCreditsService {
  /**
   * Process a completed "500 AI Credits" Paddle transaction. Idempotent:
   * webhook, client reconciliation, and the hourly job may all deliver the
   * same transaction; only the first inserts a grant.
   */
  processPurchase(params: ProcessAiCreditPurchaseParams): Promise<void>;
  /**
   * Process a Paddle refund/chargeback of an AI-credit purchase: claw back
   * the unspent balance (clamped, idempotent) and block future purchases
   * (the icon-credits refund pattern). No-op when the transaction is not a
   * known AI-credit purchase.
   */
  processRefund(transactionId: string): Promise<void>;
}

/**
 * Injectable dependencies (unit-test seam - a process-global mock of
 * db/config or the repositories would poison the shared bun test process).
 * Production callers pass nothing.
 */
export interface AiCreditsServiceDeps {
  transaction: typeof transaction;
  createAiCreditRepo: typeof createAiCreditRepository;
  createAuditRepo: typeof createFinancialAuditRepository;
  createBlocklistRepo: typeof createPurchaseBlocklistRepository;
  createAiUsageRepo: typeof createAIUsageRepository;
  /** firebaseUid lookup for refund SSE routing (webhooks carry no user). */
  getFirebaseUid: (pgUserId: string) => Promise<string | null>;
  publish: (event: unknown) => Promise<void>;
}

async function defaultGetFirebaseUid(pgUserId: string): Promise<string | null> {
  const { createUserRepository } = await import(
    '../repositories/user.repository'
  );
  return createUserRepository().getFirebaseUid(pgUserId);
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createAiCreditsService(
  overrides: Partial<AiCreditsServiceDeps> = {},
): AiCreditsService {
  const deps: AiCreditsServiceDeps = {
    transaction,
    createAiCreditRepo: createAiCreditRepository,
    createAuditRepo: createFinancialAuditRepository,
    createBlocklistRepo: createPurchaseBlocklistRepository,
    createAiUsageRepo: createAIUsageRepository,
    getFirebaseUid: defaultGetFirebaseUid,
    publish: (event) =>
      redisService.publish(
        'data-changes',
        event as Parameters<typeof redisService.publish>[1],
      ),
    ...overrides,
  };

  const aiCreditRepo = deps.createAiCreditRepo();
  const auditRepo = deps.createAuditRepo();
  const blocklistRepo = deps.createBlocklistRepo();

  /**
   * Best-effort ai-quota SSE event so open sessions refresh the credits
   * meter (the same event AI spend publishes; the client refetches its
   * quota on receipt).
   */
  async function publishQuotaEvent(
    pgUserId: string,
    firebaseUid: string,
  ): Promise<void> {
    try {
      const budget = await deps
        .createAiUsageRepo()
        .checkMonthlyBudget(pgUserId, MONTHLY_AI_BUDGET_CENTS);
      const percentUsed = Math.ceil(
        (budget.usedCents / budget.limitCents) * 100,
      );
      const event = createAiQuotaChangeEvent(firebaseUid, {
        percentUsed,
        usedCents: budget.usedCents,
        limitCents: budget.limitCents,
        remainingCents: budget.remainingCents,
      });
      await deps.publish(event);
    } catch (error) {
      console.error(
        '[AI Credits] Failed to publish ai-quota SSE event:',
        error,
      );
      // Don't throw - SSE notification is best-effort
    }
  }

  return {
    async processPurchase(
      params: ProcessAiCreditPurchaseParams,
    ): Promise<void> {
      // Blocklist gate (refund abusers), mirroring canPurchase for icon
      // credits. There is no balance ceiling: packs accumulate (D8).
      const isBlocked = await blocklistRepo.isBlocked(params.pgUserId);
      if (isBlocked) {
        throw new Error(
          'Your account is not eligible for purchases. Please contact support.',
        );
      }

      const cents = params.credits * CENTS_PER_AI_CREDIT;

      // ATOMIC: grant + audit commit together or not at all. The grant is
      // the idempotency point (partial unique index on the transaction id):
      // a duplicate delivery returns null and writes no second audit row.
      let grant: AiCreditGrant | null = null;
      await deps.transaction(async (tx) => {
        const txAiCreditRepo = deps.createAiCreditRepo({
          transactionClient: tx,
        });
        const txAuditRepo = deps.createAuditRepo({
          transactionClient: tx,
        });

        grant = await txAiCreditRepo.grantPurchase({
          userId: params.pgUserId,
          userEmail: params.userEmail,
          cents,
          priceId: params.priceId,
          transactionId: params.transactionId,
        });
        if (!grant) return; // Already processed - idempotent no-op

        await txAuditRepo.log({
          userId: params.pgUserId,
          userEmail: params.userEmail,
          eventType: 'ai_credits_purchased',
          amount: params.amount,
          currency: params.currency,
          paddleTransactionId: params.transactionId,
          eventData: {
            credits: params.credits,
            cents,
            priceId: params.priceId,
          },
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
      });

      if (grant) {
        console.log(
          `[AI Credits] Granted ${params.credits} purchased AI credits: user=${params.pgUserId}, transaction=${params.transactionId}`,
        );
        await publishQuotaEvent(params.pgUserId, params.firebaseUid);
      }
    },

    async processRefund(transactionId: string): Promise<void> {
      // Claw back the unspent balance (clamped + idempotent in the repo).
      const revoked = await aiCreditRepo.revokeByTransactionId(transactionId);
      if (!revoked) {
        // Not an AI-credit purchase, already revoked, or nothing left to
        // revoke. When the purchase exists, still block the user: the money
        // came back regardless of how much balance remained.
        const purchase =
          await aiCreditRepo.findPurchaseByTransactionId(transactionId);
        if (purchase) {
          await blocklistRepo.block(
            purchase.userId,
            'Refund processed',
            'system',
          );
        }
        return;
      }

      await blocklistRepo.block(revoked.pgUserId, 'Refund processed', 'system');

      await auditRepo.log({
        userId: revoked.pgUserId,
        userEmail: revoked.userEmail || 'unknown',
        eventType: 'ai_credits_revoked_refund',
        paddleTransactionId: transactionId,
        eventData: {
          centsRevoked: revoked.centsRevoked,
          creditsPack: AI_CREDITS_PACK_CREDITS,
          blocked: true,
        },
      });

      // Best-effort SSE so open sessions drop the revoked balance from the
      // meter. firebaseUid must be looked up (webhooks have no user context).
      try {
        const firebaseUid = await deps.getFirebaseUid(revoked.pgUserId);
        if (firebaseUid) {
          await publishQuotaEvent(revoked.pgUserId, firebaseUid);
        }
      } catch (error) {
        console.error(
          '[AI Credits] Failed to publish refund SSE event:',
          error,
        );
      }
    },
  };
}
