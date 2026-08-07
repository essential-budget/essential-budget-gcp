/**
 * Credits Service
 *
 * Business logic for icon generation credit operations.
 * Handles purchase processing, consumption, and revocation.
 */

import { sql, transaction } from '../db/config';
import { createCreditPackRepository } from '../repositories/credit-pack.repository';
import { createFinancialAuditRepository } from '../repositories/financial-audit.repository';
import { createPurchaseBlocklistRepository } from '../repositories/purchase-blocklist.repository';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import { redisService } from './redis';
import { createCreditBalanceChangeEvent } from '../types/events';

// ============================================================================
// TYPES
// ============================================================================

export interface ProcessPurchaseParams {
  pgUserId: string;
  firebaseUid: string; // Required for SSE routing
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
  firebaseUid: string; // Required for SSE routing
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

export interface GrantPromotionalCreditsParams {
  /**
   * Target user, matched case-insensitively. This is the identity the grant
   * resolves: fn_grant_promotional_credits looks the user up itself, so there
   * is no pgUserId to pass and no way for a caller to write a pack against a
   * user id that disagrees with the email it audited.
   */
  userEmail: string;
  firebaseUid: string; // Required for SSE routing
  credits: number;
  reason: string; // Audit trail: why these credits were granted
  grantedBy?: string; // Who ran the grant (admin/operator identifier) for the audit trail
}

/** Row returned by fn_grant_promotional_credits (migration 124). */
interface PromotionalGrantRow {
  user_id: string;
  credit_pack_id: string;
  new_balance: number;
}

// ============================================================================
// SERVICE INTERFACE
// ============================================================================

export interface CreditsService {
  canPurchase(pgUserId: string, credits: number): Promise<CanPurchaseResult>;
  processPurchase(params: ProcessPurchaseParams): Promise<void>;
  processRefund(transactionId: string): Promise<void>;
  consumeCredits(params: ConsumeCreditsParams): Promise<ConsumeCreditsResult>;
  /** Refund credits after a technical failure (not user-caused). Creates a small adjustment pack. */
  refundCredits(
    pgUserId: string,
    firebaseUid: string,
    amount: number,
    reason: string,
  ): Promise<void>;
  /**
   * Grant promotional credits to a user (manual/admin action: goodwill, support, marketing).
   * Creates a `promotion` credit pack and a `credits_granted_promotion` audit entry atomically,
   * then best-effort notifies the user's open sessions over SSE.
   */
  grantPromotionalCredits(params: GrantPromotionalCreditsParams): Promise<void>;
  grantPremiumSignupBonus(
    pgUserId: string,
    firebaseUid: string,
    userEmail: string,
  ): Promise<boolean>;
  revokeCreditsOnSubscriptionCancel(
    pgUserId: string,
    firebaseUid: string,
    userEmail: string,
  ): Promise<number>;
  revokeCreditsOnAccountDelete(
    pgUserId: string,
    firebaseUid: string,
    userEmail: string,
  ): Promise<number>;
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
    async canPurchase(
      pgUserId: string,
      credits: number,
    ): Promise<CanPurchaseResult> {
      // Check blocklist first
      const isBlocked = await blocklistRepo.isBlocked(pgUserId);
      if (isBlocked) {
        return {
          allowed: false,
          reason:
            'Your account is not eligible for purchases. Please contact support.',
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
     *
     * SECURITY: Uses transaction to ensure atomicity of financial operations.
     * Both the credit pack creation and audit log are committed together or not at all.
     */
    async processPurchase(params: ProcessPurchaseParams): Promise<void> {
      // Check idempotency - has this transaction already been processed?
      const existing = await creditPackRepo.findByTransactionId(
        params.transactionId,
      );
      if (existing) {
        // Already processed, skip silently
        return;
      }

      // Verify user can purchase (outside transaction for faster failure)
      const canPurchaseResult = await this.canPurchase(
        params.pgUserId,
        params.credits,
      );
      if (!canPurchaseResult.allowed) {
        throw new Error(canPurchaseResult.reason);
      }

      // ATOMIC: Create credit pack and audit log in single transaction
      await transaction(async (tx) => {
        const txCreditPackRepo = createCreditPackRepository({
          transactionClient: tx,
        });
        const txAuditRepo = createFinancialAuditRepository({
          transactionClient: tx,
        });

        // Create credit pack (includes userEmail for audit trail)
        const pack = await txCreditPackRepo.create({
          userId: params.pgUserId,
          userEmail: params.userEmail,
          creditsPurchased: params.credits,
          priceId: params.priceId,
          amountPaid: params.amount,
          currency: params.currency,
          transactionId: params.transactionId,
          source: 'purchase',
        });

        // Audit log (within same transaction)
        await txAuditRepo.log({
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
      });

      // Emit SSE event to sync balance across user's devices/tabs
      // Done outside transaction (best-effort notification)
      try {
        const balance = await creditPackRepo.getBalance(params.pgUserId);
        const event = createCreditBalanceChangeEvent(
          params.firebaseUid,
          balance,
        );
        await redisService.publish('data-changes', event);
      } catch (error) {
        console.error('[Credits] Failed to publish balance SSE event:', error);
        // Don't throw - SSE notification is best-effort
      }
    },

    /**
     * Process a Paddle refund - revoke unused credits and block user
     * User email is retrieved from the credit pack record (snapshot at purchase time)
     */
    async processRefund(transactionId: string): Promise<void> {
      // Find and revoke the pack (returns user_email from the pack record)
      const result = await creditPackRepo.revokeByTransactionId(
        transactionId,
        'refund',
      );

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

      // Emit SSE event to sync balance across user's devices/tabs
      // Need to look up firebaseUid for SSE routing
      try {
        const { createUserRepository } = await import(
          '../repositories/user.repository'
        );
        const userRepo = createUserRepository();
        const firebaseUid = await userRepo.getFirebaseUid(result.pgUserId);

        if (firebaseUid) {
          const balance = await creditPackRepo.getBalance(result.pgUserId);
          const event = createCreditBalanceChangeEvent(firebaseUid, balance);
          await redisService.publish('data-changes', event);
        }
      } catch (error) {
        console.error('[Credits] Failed to publish refund SSE event:', error);
        // Don't throw - SSE notification is best-effort
      }
    },

    /**
     * Consume credits for icon generation
     *
     * SECURITY: Uses transaction to prevent TOCTOU race conditions.
     * The balance check and consumption happen atomically with row locking.
     */
    async consumeCredits(
      params: ConsumeCreditsParams,
    ): Promise<ConsumeCreditsResult> {
      // ATOMIC OPERATION: Wrap in transaction to prevent race conditions
      // The repository's consumeCredits uses FOR UPDATE locking
      const consumeResult = await transaction(async (tx) => {
        const txCreditPackRepo = createCreditPackRepository({
          transactionClient: tx,
        });

        // Consume credits atomically (includes balance check with row locking).
        // The repository is all-or-nothing: result.consumed is either
        // params.amount (success) or 0 (no credits consumed, balance was
        // insufficient).
        const result = await txCreditPackRepo.consumeCredits(
          params.pgUserId,
          params.amount,
        );

        // No credits consumed: balance was less than the requested amount.
        if (result.consumed === 0) {
          const balance = await txCreditPackRepo.getBalance(params.pgUserId);
          return {
            success: false,
            remaining: balance.total,
            error: 'Insufficient credits',
          };
        }

        // Get updated balance
        const newBalance = await txCreditPackRepo.getBalance(params.pgUserId);

        return {
          success: true,
          remaining: newBalance.total,
        };
      });

      // Emit SSE event if consumption was successful (best-effort)
      if (consumeResult.success) {
        try {
          const balance = await creditPackRepo.getBalance(params.pgUserId);
          const event = createCreditBalanceChangeEvent(
            params.firebaseUid,
            balance,
          );
          await redisService.publish('data-changes', event);
        } catch (error) {
          console.error(
            '[Credits] Failed to publish balance SSE event:',
            error,
          );
        }
      }

      return consumeResult;
    },

    /**
     * Refund credits after a technical failure (not user-caused)
     * Creates a small adjustment pack to restore the consumed credits
     */
    async refundCredits(
      pgUserId: string,
      firebaseUid: string,
      amount: number,
      reason: string,
    ): Promise<void> {
      // Create a refund adjustment pack
      await transaction(async (tx) => {
        const txCreditPackRepo = createCreditPackRepository({
          transactionClient: tx,
        });
        const txAuditRepo = createFinancialAuditRepository({
          transactionClient: tx,
        });

        // Create adjustment pack (refund)
        const pack = await txCreditPackRepo.create({
          userId: pgUserId,
          userEmail: '', // Will be filled from user lookup if needed
          creditsPurchased: amount,
          priceId: 'technical_failure_refund',
          amountPaid: 0,
          currency: 'USD',
          transactionId: `refund_${pgUserId}_${Date.now()}`,
          source: 'refund_adjustment',
        });

        // Audit log
        await txAuditRepo.log({
          userId: pgUserId,
          userEmail: '',
          eventType: 'credits_refunded_technical_failure',
          amount: 0,
          currency: 'USD',
          creditPackId: pack.id,
          eventData: {
            credits: amount,
            reason,
            expiresAt: pack.expiresAt,
          },
        });
      });

      // Emit SSE event (best-effort)
      try {
        const balance = await creditPackRepo.getBalance(pgUserId);
        const event = createCreditBalanceChangeEvent(firebaseUid, balance);
        await redisService.publish('data-changes', event);
      } catch (error) {
        console.error('[Credits] Failed to publish refund SSE event:', error);
      }
    },

    /**
     * Grant promotional credits to a user (manual/admin action)
     *
     * Used for goodwill gestures, support resolutions, and marketing grants.
     * Mirrors processPurchase but with no payment: source = 'promotion',
     * amountPaid = 0, and a dedicated `credits_granted_promotion` audit event.
     *
     * The grant itself lives in fn_grant_promotional_credits (migration 124),
     * which owns validation, the balance ceiling, and the atomic pack + audit
     * write. Keeping it there rather than here is what lets an operator run the
     * same grant from Cloud SQL Studio without a second implementation drifting
     * from this one. The function raises on invalid input (unknown email,
     * non-positive amount, blank reason, ceiling exceeded); postgres.js turns
     * that into a thrown error, which callers surface.
     *
     * Only the SSE notification stays here, because Postgres cannot reach Redis.
     * It is best-effort: the grant is already committed by the time it runs.
     */
    async grantPromotionalCredits(
      params: GrantPromotionalCreditsParams,
    ): Promise<void> {
      const [row] = await sql<PromotionalGrantRow[]>`
        SELECT user_id, credit_pack_id, new_balance
        FROM fn_grant_promotional_credits(
          ${params.userEmail},
          ${params.credits},
          ${params.reason},
          ${params.grantedBy ?? 'unknown'}
        )
      `;

      if (!row) {
        // The function either returns exactly one row or raises. An empty
        // result means the deployed function does not match this code.
        throw new Error(
          'fn_grant_promotional_credits returned no row; the grant did not complete',
        );
      }

      // Emit SSE event to sync balance across user's devices/tabs (best-effort)
      try {
        const newBalance = await creditPackRepo.getBalance(row.user_id);
        const event = createCreditBalanceChangeEvent(
          params.firebaseUid,
          newBalance,
        );
        await redisService.publish('data-changes', event);
      } catch (error) {
        console.error(
          '[Credits] Failed to publish promotional grant SSE event:',
          error,
        );
        // Don't throw - SSE notification is best-effort
      }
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
      firebaseUid: string,
      userEmail: string,
    ): Promise<boolean> {
      // ATOMIC: Use transaction to ensure atomicity
      const wasGranted = await transaction(async (tx) => {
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
        const txCreditPackRepo = createCreditPackRepository({
          transactionClient: tx,
        });
        const txAuditRepo = createFinancialAuditRepository({
          transactionClient: tx,
        });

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

      // Emit SSE event if bonus was granted (best-effort)
      if (wasGranted) {
        try {
          const balance = await creditPackRepo.getBalance(pgUserId);
          const event = createCreditBalanceChangeEvent(firebaseUid, balance);
          await redisService.publish('data-changes', event);
        } catch (error) {
          console.error(
            '[Credits] Failed to publish balance SSE event:',
            error,
          );
        }
      }

      return wasGranted;
    },

    /**
     * Revoke subscription bonus credits when subscription is canceled
     * Only revokes premium_signup_bonus credits, NOT purchased credits
     */
    async revokeCreditsOnSubscriptionCancel(
      pgUserId: string,
      firebaseUid: string,
      userEmail: string,
    ): Promise<number> {
      const creditsRevoked = await creditPackRepo.revokeBonusCreditsForUser(
        pgUserId,
        'subscription_canceled',
      );

      if (creditsRevoked > 0) {
        await auditRepo.log({
          userId: pgUserId,
          userEmail,
          eventType: 'credits_revoked_subscription_canceled',
          eventData: {
            creditsRevoked,
          },
        });

        // Emit SSE event (best-effort)
        try {
          const balance = await creditPackRepo.getBalance(pgUserId);
          const event = createCreditBalanceChangeEvent(firebaseUid, balance);
          await redisService.publish('data-changes', event);
        } catch (error) {
          console.error(
            '[Credits] Failed to publish balance SSE event:',
            error,
          );
        }
      }

      return creditsRevoked;
    },

    /**
     * Revoke all credits when account is deleted
     * Note: SSE event is skipped since account is being deleted
     */
    async revokeCreditsOnAccountDelete(
      pgUserId: string,
      _firebaseUid: string,
      userEmail: string,
    ): Promise<number> {
      const creditsRevoked = await creditPackRepo.revokeAllForUser(
        pgUserId,
        'account_deleted',
      );

      if (creditsRevoked > 0) {
        await auditRepo.log({
          userId: pgUserId,
          userEmail,
          eventType: 'credits_revoked_account_deleted',
          eventData: {
            creditsRevoked,
          },
        });
        // Note: No SSE event for account deletion - user is being deleted
      }

      return creditsRevoked;
    },
  };
}
