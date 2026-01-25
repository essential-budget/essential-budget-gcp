/**
 * Credits Service
 *
 * Business logic for icon generation credit operations.
 * Handles purchase processing, consumption, and revocation.
 */

import { transaction } from '../db/config';
import { createCreditPackRepository } from '../repositories/credit-pack.repository';
import { createFinancialAuditRepository } from '../repositories/financial-audit.repository';
import { createPurchaseBlocklistRepository } from '../repositories/purchase-blocklist.repository';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';

// ============================================================================
// TYPES
// ============================================================================

export interface ProcessPurchaseParams {
  pgUserId: string;
  userEmail: string;
  priceId: string;
  transactionId: string;
  credits: number;
  amount: number;
  currency: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ConsumeCreditsParams {
  pgUserId: string;
  userEmail: string;
  amount: number;
  reason: string;
  iconSetId?: string;
  iconKey?: string;
}

export interface ConsumeCreditsResult {
  success: boolean;
  remaining: number;
  error?: string;
}

export interface CanPurchaseResult {
  allowed: boolean;
  reason?: string;
}

// ============================================================================
// SERVICE INTERFACE
// ============================================================================

export interface CreditsService {
  canPurchase(pgUserId: string, credits: number): Promise<CanPurchaseResult>;
  processPurchase(params: ProcessPurchaseParams): Promise<void>;
  processRefund(transactionId: string): Promise<void>;
  consumeCredits(params: ConsumeCreditsParams): Promise<ConsumeCreditsResult>;
  grantPremiumSignupBonus(pgUserId: string, userEmail: string): Promise<boolean>;
  revokeCreditsOnSubscriptionCancel(pgUserId: string, userEmail: string): Promise<number>;
  revokeCreditsOnAccountDelete(pgUserId: string, userEmail: string): Promise<number>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createCreditsService(): CreditsService {
  const creditPackRepo = createCreditPackRepository();
  const auditRepo = createFinancialAuditRepository();
  const blocklistRepo = createPurchaseBlocklistRepository();

  return {
    /**
     * Check if a user can purchase credits
     */
    async canPurchase(pgUserId: string, credits: number): Promise<CanPurchaseResult> {
      // Check blocklist first
      const isBlocked = await blocklistRepo.isBlocked(pgUserId);
      if (isBlocked) {
        return {
          allowed: false,
          reason: 'Your account is not eligible for purchases. Please contact support.',
        };
      }

      // Check max balance
      const balance = await creditPackRepo.getBalance(pgUserId);
      if (balance.total + credits > CREDIT_CONSTANTS.MAX_BALANCE) {
        return {
          allowed: false,
          reason: `Purchase would exceed maximum balance of ${CREDIT_CONSTANTS.MAX_BALANCE.toLocaleString()} credits. You currently have ${balance.total.toLocaleString()} credits.`,
        };
      }

      return { allowed: true };
    },

    /**
     * Process a completed Paddle purchase
     */
    async processPurchase(params: ProcessPurchaseParams): Promise<void> {
      // Check idempotency - has this transaction already been processed?
      const existing = await creditPackRepo.findByTransactionId(params.transactionId);
      if (existing) {
        // Already processed, skip silently
        return;
      }

      // Verify user can purchase
      const canPurchase = await this.canPurchase(params.pgUserId, params.credits);
      if (!canPurchase.allowed) {
        throw new Error(canPurchase.reason);
      }

      // Create credit pack (includes userEmail for audit trail)
      const pack = await creditPackRepo.create({
        userId: params.pgUserId,
        userEmail: params.userEmail,
        creditsPurchased: params.credits,
        priceId: params.priceId,
        amountPaid: params.amount,
        currency: params.currency,
        transactionId: params.transactionId,
        source: 'purchase',
      });

      // Audit log
      await auditRepo.log({
        userId: params.pgUserId,
        userEmail: params.userEmail,
        eventType: 'credits_purchased',
        amount: params.amount,
        currency: params.currency,
        paddleTransactionId: params.transactionId,
        creditPackId: pack.id,
        eventData: {
          credits: params.credits,
          priceId: params.priceId,
          expiresAt: pack.expiresAt,
        },
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
    },

    /**
     * Process a Paddle refund - revoke unused credits and block user
     * User email is retrieved from the credit pack record (snapshot at purchase time)
     */
    async processRefund(transactionId: string): Promise<void> {
      // Find and revoke the pack (returns user_email from the pack record)
      const result = await creditPackRepo.revokeByTransactionId(transactionId, 'refund');

      if (!result.pgUserId) {
        // Pack not found or already revoked
        return;
      }

      // Block user from future purchases
      await blocklistRepo.block(result.pgUserId, 'Refund processed', 'system');

      // Audit log (uses email from pack record, not webhook which doesn't have it)
      await auditRepo.log({
        userId: result.pgUserId,
        userEmail: result.userEmail || 'unknown',
        eventType: 'credits_revoked_refund',
        paddleTransactionId: transactionId,
        eventData: {
          creditsRevoked: result.creditsRevoked,
          blocked: true,
        },
      });
    },

    /**
     * Consume credits for icon generation
     *
     * SECURITY: Uses transaction to prevent TOCTOU race conditions.
     * The balance check and consumption happen atomically with row locking.
     */
    async consumeCredits(params: ConsumeCreditsParams): Promise<ConsumeCreditsResult> {
      // ATOMIC OPERATION: Wrap in transaction to prevent race conditions
      // The repository's consumeCredits uses FOR UPDATE locking
      return await transaction(async (tx) => {
        // Create transactional repositories
        const txCreditPackRepo = createCreditPackRepository({ transactionClient: tx });
        const txAuditRepo = createFinancialAuditRepository({ transactionClient: tx });

        // Consume credits atomically (includes balance check with row locking)
        const result = await txCreditPackRepo.consumeCredits(params.pgUserId, params.amount);

        // If consumption failed (not enough credits), return failure
        if (result.consumed === 0) {
          const balance = await txCreditPackRepo.getBalance(params.pgUserId);
          return {
            success: false,
            remaining: balance.total,
            error: 'Insufficient credits',
          };
        }

        // Audit log (within same transaction)
        await txAuditRepo.log({
          userId: params.pgUserId,
          userEmail: params.userEmail,
          eventType: 'credits_consumed',
          creditPackId: result.packIds[0], // Primary pack used
          eventData: {
            creditsConsumed: result.consumed,
            reason: params.reason,
            iconSetId: params.iconSetId,
            iconKey: params.iconKey,
            packIds: result.packIds,
          },
        });

        // Get updated balance
        const newBalance = await txCreditPackRepo.getBalance(params.pgUserId);

        return {
          success: true,
          remaining: newBalance.total,
        };
      });
    },

    /**
     * Grant 100 free credits to new premium subscribers
     * Returns true if bonus was granted, false if already received
     *
     * SECURITY: Uses atomic UPDATE to prevent race condition where two
     * concurrent webhook calls could both grant bonuses.
     */
    async grantPremiumSignupBonus(
      pgUserId: string,
      userEmail: string
    ): Promise<boolean> {
      // ATOMIC: Use transaction to ensure atomicity
      return await transaction(async (tx) => {
        // Atomically check and set the flag in a single UPDATE
        // This prevents TOCTOU race conditions from concurrent webhooks
        const [updated] = await tx`
          UPDATE users
          SET received_signup_credits = true, updated_at = NOW()
          WHERE id = ${pgUserId}
            AND received_signup_credits = false
          RETURNING id
        `;

        // If no row was updated, user already received bonus
        if (!updated) {
          return false;
        }

        // Create transactional repositories
        const txCreditPackRepo = createCreditPackRepository({ transactionClient: tx });
        const txAuditRepo = createFinancialAuditRepository({ transactionClient: tx });

        // Create bonus pack (includes userEmail for audit trail)
        const pack = await txCreditPackRepo.create({
          userId: pgUserId,
          userEmail,
          creditsPurchased: CREDIT_CONSTANTS.PREMIUM_SIGNUP_BONUS,
          priceId: 'premium_signup_bonus',
          amountPaid: 0,
          currency: 'USD',
          transactionId: `bonus_${pgUserId}_${Date.now()}`,
          source: 'premium_signup_bonus',
        });

        // Audit log (within same transaction)
        await txAuditRepo.log({
          userId: pgUserId,
          userEmail,
          eventType: 'credits_granted_premium_signup',
          amount: 0,
          currency: 'USD',
          creditPackId: pack.id,
          eventData: {
            credits: CREDIT_CONSTANTS.PREMIUM_SIGNUP_BONUS,
            expiresAt: pack.expiresAt,
          },
        });

        return true;
      });
    },

    /**
     * Revoke all credits when subscription is canceled
     */
    async revokeCreditsOnSubscriptionCancel(pgUserId: string, userEmail: string): Promise<number> {
      const creditsRevoked = await creditPackRepo.revokeAllForUser(pgUserId, 'subscription_canceled');

      if (creditsRevoked > 0) {
        await auditRepo.log({
          userId: pgUserId,
          userEmail,
          eventType: 'credits_revoked_subscription_canceled',
          eventData: {
            creditsRevoked,
          },
        });
      }

      return creditsRevoked;
    },

    /**
     * Revoke all credits when account is deleted
     */
    async revokeCreditsOnAccountDelete(pgUserId: string, userEmail: string): Promise<number> {
      const creditsRevoked = await creditPackRepo.revokeAllForUser(pgUserId, 'account_deleted');

      if (creditsRevoked > 0) {
        await auditRepo.log({
          userId: pgUserId,
          userEmail,
          eventType: 'credits_revoked_account_deleted',
          eventData: {
            creditsRevoked,
          },
        });
      }

      return creditsRevoked;
    },
  };
}
