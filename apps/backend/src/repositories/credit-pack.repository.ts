import { sql } from '../db/config';
import type postgres from 'postgres';
import {
  CREDIT_CONSTANTS,
  type CreditPack,
  type CreditBalance,
  type CreditPackSource,
} from '@my-eb-app/shared';

// ============================================================================
// TYPES
// ============================================================================

export interface CreditPackRepositoryOptions {
  transactionClient?: postgres.TransactionSql;
  correlationId?: string;
}

export interface CreateCreditPackParams {
  userId: string; // pgUserId
  userEmail: string; // Snapshot for audit trail (survives account deletion)
  creditsPurchased: number;
  priceId: string;
  amountPaid: number;
  currency: string;
  transactionId: string;
  source: CreditPackSource;
}

export interface ConsumeCreditsResult {
  consumed: number; // Actual credits consumed
  packIds: string[]; // IDs of packs credits were taken from
}

// ============================================================================
// REPOSITORY INTERFACE
// ============================================================================

export interface CreditPackRepository {
  // Queries
  findByUserId(pgUserId: string): Promise<CreditPack[]>;
  findActiveByUserId(
    pgUserId: string,
    forUpdate?: boolean,
  ): Promise<CreditPack[]>;
  getBalance(pgUserId: string): Promise<CreditBalance>;
  findByTransactionId(transactionId: string): Promise<CreditPack | null>;
  /**
   * Find pack by transaction ID and verify user ownership in a single query.
   * Returns the pack only if it exists AND belongs to the specified user.
   * More efficient than findByTransactionId + findByUserId for ownership checks.
   */
  findByTransactionIdForUser(
    transactionId: string,
    pgUserId: string,
  ): Promise<CreditPack | null>;

  // Mutations
  create(params: CreateCreditPackParams): Promise<CreditPack>;
  consumeCredits(
    pgUserId: string,
    amount: number,
  ): Promise<ConsumeCreditsResult>;
  revokeByTransactionId(
    transactionId: string,
    reason: string,
  ): Promise<{
    creditsRevoked: number;
    pgUserId: string | null;
    userEmail: string | null;
  }>;
  revokeAllForUser(pgUserId: string, reason: string): Promise<number>;
  revokeBonusCreditsForUser(pgUserId: string, reason: string): Promise<number>;
  markExpiredPacks(): Promise<{ count: number; userIds: string[] }>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createCreditPackRepository(
  options?: CreditPackRepositoryOptions,
): CreditPackRepository {
  // Use transaction client if provided, otherwise use default sql
  const client = options?.transactionClient || sql;

  return {
    /**
     * Get all credit packs for a user (including expired/revoked for history)
     */
    async findByUserId(pgUserId: string): Promise<CreditPack[]> {
      const rows = await client`
        SELECT
          id,
          credits_purchased,
          credits_remaining,
          price_id,
          amount_paid,
          currency,
          transaction_id,
          source,
          purchased_at,
          expires_at,
          revoked_at,
          revoke_reason
        FROM credit_packs
        WHERE user_id = ${pgUserId}
        ORDER BY purchased_at DESC
      `;
      return rows.map(mapRowToCreditPack);
    },

    /**
     * Get only active (non-expired, non-revoked, with remaining credits) packs
     * Ordered by expiration for FIFO consumption/display
     *
     * @param forUpdate - If true, locks rows with FOR UPDATE (use within transaction)
     */
    async findActiveByUserId(
      pgUserId: string,
      forUpdate = false,
    ): Promise<CreditPack[]> {
      // Single source of truth for "active pack" filter logic
      // Used by: getBalance, consumeCredits, UI display
      const rows = forUpdate
        ? await client`
            SELECT
              id,
              credits_purchased,
              credits_remaining,
              price_id,
              amount_paid,
              currency,
              transaction_id,
              source,
              purchased_at,
              expires_at,
              revoked_at,
              revoke_reason
            FROM credit_packs
            WHERE user_id = ${pgUserId}
              AND revoked_at IS NULL
              AND expires_at > NOW()
              AND credits_remaining > 0
            ORDER BY expires_at ASC
            FOR UPDATE
          `
        : await client`
            SELECT
              id,
              credits_purchased,
              credits_remaining,
              price_id,
              amount_paid,
              currency,
              transaction_id,
              source,
              purchased_at,
              expires_at,
              revoked_at,
              revoke_reason
            FROM credit_packs
            WHERE user_id = ${pgUserId}
              AND revoked_at IS NULL
              AND expires_at > NOW()
              AND credits_remaining > 0
            ORDER BY expires_at ASC
          `;
      return rows.map(mapRowToCreditPack);
    },

    /**
     * Get aggregated credit balance for a user
     */
    async getBalance(pgUserId: string): Promise<CreditBalance> {
      const packs = await this.findActiveByUserId(pgUserId);

      const total = packs.reduce((sum, p) => sum + p.creditsRemaining, 0);
      const nextExp = packs.length > 0 ? packs[0].expiresAt : null;

      return {
        total,
        activePacks: packs.length,
        nextExp,
        packs,
      };
    },

    /**
     * Find pack by Paddle transaction ID (for idempotency and refunds)
     */
    async findByTransactionId(
      transactionId: string,
    ): Promise<CreditPack | null> {
      const [row] = await client`
        SELECT
          id,
          user_id,
          credits_purchased,
          credits_remaining,
          price_id,
          amount_paid,
          currency,
          transaction_id,
          source,
          purchased_at,
          expires_at,
          revoked_at,
          revoke_reason
        FROM credit_packs
        WHERE transaction_id = ${transactionId}
      `;
      return row ? mapRowToCreditPack(row) : null;
    },

    /**
     * Find pack by transaction ID and verify user ownership in a single query.
     * More efficient than findByTransactionId + findByUserId for ownership verification.
     * Returns null if pack doesn't exist or doesn't belong to user.
     */
    async findByTransactionIdForUser(
      transactionId: string,
      pgUserId: string,
    ): Promise<CreditPack | null> {
      const [row] = await client`
        SELECT
          id,
          credits_purchased,
          credits_remaining,
          price_id,
          amount_paid,
          currency,
          transaction_id,
          source,
          purchased_at,
          expires_at,
          revoked_at,
          revoke_reason
        FROM credit_packs
        WHERE transaction_id = ${transactionId}
          AND user_id = ${pgUserId}
      `;
      return row ? mapRowToCreditPack(row) : null;
    },

    /**
     * Create a new credit pack
     * Includes user_email for audit trail (survives account deletion)
     */
    async create(params: CreateCreditPackParams): Promise<CreditPack> {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + CREDIT_CONSTANTS.EXPIRATION_DAYS);

      const [row] = await client`
        INSERT INTO credit_packs (
          user_id,
          user_email,
          credits_purchased,
          credits_remaining,
          price_id,
          amount_paid,
          currency,
          transaction_id,
          source,
          expires_at
        ) VALUES (
          ${params.userId},
          ${params.userEmail},
          ${params.creditsPurchased},
          ${params.creditsPurchased},
          ${params.priceId},
          ${params.amountPaid},
          ${params.currency},
          ${params.transactionId},
          ${params.source},
          ${expiresAt.toISOString()}
        )
        RETURNING
          id,
          credits_purchased,
          credits_remaining,
          price_id,
          amount_paid,
          currency,
          transaction_id,
          source,
          purchased_at,
          expires_at,
          revoked_at,
          revoke_reason
      `;
      return mapRowToCreditPack(row);
    },

    /**
     * Consume credits using FIFO (oldest pack first).
     *
     * All-or-nothing: if the locked balance is less than the requested
     * amount the call returns `{ consumed: 0, packIds: [] }` without
     * mutating any pack rows. Only when the full requested amount can be
     * served does any pack get decremented. The route layer is responsible
     * for translating consumed = 0 into the correct user-facing 402 and
     * for refunding `amount` on a downstream technical failure -- a
     * partial-consumption path here would let a small balance plus a
     * refund of the larger requested amount mint credits.
     *
     * SECURITY: This method should be called within a transaction for safety.
     * Uses FOR UPDATE to prevent TOCTOU race conditions.
     * All queries include user_id for RLS.
     */
    async consumeCredits(
      pgUserId: string,
      amount: number,
    ): Promise<ConsumeCreditsResult> {
      // Get active packs with row locking - reuses findActiveByUserId filter logic
      // forUpdate=true locks rows to prevent TOCTOU race conditions
      const packs = await this.findActiveByUserId(pgUserId, true);

      // Sum available credits after locking (prevents race condition). If
      // we can't serve the full request, refuse without mutating anything.
      const totalAvailable = packs.reduce(
        (sum, p) => sum + p.creditsRemaining,
        0,
      );
      if (totalAvailable < amount) {
        return {
          consumed: 0,
          packIds: [],
        };
      }

      let remaining = amount;
      const packIds: string[] = [];

      for (const pack of packs) {
        if (remaining <= 0) break;

        // Math.min caps at the pack's remaining credits so the loop spans
        // multiple packs as needed for FIFO consumption.
        const toConsume = Math.min(remaining, pack.creditsRemaining);
        if (toConsume <= 0) continue;

        // SECURITY: Include user_id in UPDATE for defense in depth
        await client`
          UPDATE credit_packs
          SET credits_remaining = credits_remaining - ${toConsume}
          WHERE id = ${pack.id}
            AND user_id = ${pgUserId}
        `;

        packIds.push(pack.id);
        remaining -= toConsume;
      }

      return {
        consumed: amount - remaining,
        packIds,
      };
    },

    /**
     * Revoke a pack by transaction ID (for refunds)
     * Returns the user ID and email so we can block them and log properly
     */
    async revokeByTransactionId(
      transactionId: string,
      reason: string,
    ): Promise<{
      creditsRevoked: number;
      pgUserId: string | null;
      userEmail: string | null;
    }> {
      const [result] = await client`
        UPDATE credit_packs
        SET
          revoked_at = NOW(),
          revoke_reason = ${reason}
        WHERE transaction_id = ${transactionId}
          AND revoked_at IS NULL
        RETURNING credits_remaining, user_id, user_email
      `;

      if (!result) {
        return { creditsRevoked: 0, pgUserId: null, userEmail: null };
      }

      return {
        creditsRevoked: result.credits_remaining,
        pgUserId: result.user_id,
        userEmail: result.user_email,
      };
    },

    /**
     * Revoke all packs for a user (account delete only - revokes ALL credits)
     */
    async revokeAllForUser(pgUserId: string, reason: string): Promise<number> {
      const result = await client`
        UPDATE credit_packs
        SET
          revoked_at = NOW(),
          revoke_reason = ${reason}
        WHERE user_id = ${pgUserId}
          AND revoked_at IS NULL
          AND credits_remaining > 0
        RETURNING credits_remaining
      `;

      return (result as unknown as { credits_remaining: number }[]).reduce(
        (sum, r) => sum + r.credits_remaining,
        0,
      );
    },

    /**
     * Revoke only subscription bonus packs (for subscription cancel)
     * Does NOT revoke purchased credits - those belong to the user
     */
    async revokeBonusCreditsForUser(
      pgUserId: string,
      reason: string,
    ): Promise<number> {
      const result = await client`
        UPDATE credit_packs
        SET
          revoked_at = NOW(),
          revoke_reason = ${reason}
        WHERE user_id = ${pgUserId}
          AND revoked_at IS NULL
          AND credits_remaining > 0
          AND source = 'premium_signup_bonus'
        RETURNING credits_remaining
      `;

      return (result as unknown as { credits_remaining: number }[]).reduce(
        (sum, r) => sum + r.credits_remaining,
        0,
      );
    },

    /**
     * Mark expired packs as revoked (called by cron job)
     * Returns count and affected user IDs for notifications
     */
    async markExpiredPacks(): Promise<{ count: number; userIds: string[] }> {
      const expired = await client`
        UPDATE credit_packs
        SET
          revoked_at = NOW(),
          revoke_reason = 'expired'
        WHERE expires_at <= NOW()
          AND revoked_at IS NULL
          AND credits_remaining > 0
        RETURNING user_id
      `;

      const uniqueUserIds = [
        ...new Set(
          (expired as unknown as { user_id: string }[]).map((r) => r.user_id),
        ),
      ];

      return {
        count: expired.length,
        userIds: uniqueUserIds,
      };
    },
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function mapRowToCreditPack(row: Record<string, unknown>): CreditPack {
  return {
    id: row.id as string,
    creditsPurchased: row.credits_purchased as number,
    creditsRemaining: row.credits_remaining as number,
    priceId: row.price_id as string,
    amtPaid: parseFloat(row.amount_paid as string),
    currency: row.currency as string,
    txnId: row.transaction_id as string,
    src: row.source as CreditPackSource,
    purchasedAt: (row.purchased_at as Date).toISOString(),
    expiresAt: (row.expires_at as Date).toISOString(),
    revokedAt: row.revoked_at ? (row.revoked_at as Date).toISOString() : null,
    revokeReason: (row.revoke_reason as CreditPack['revokeReason']) ?? null,
  };
}
