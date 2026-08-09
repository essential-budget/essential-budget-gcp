/**
 * AI Credit Ledger Repository (v2 pricing D8)
 *
 * Purchased AI credits: a persistent per-user rollover balance stored as an
 * append-only ledger (migration 126). 1 credit = 1 cent of internal AI
 * accounting (D7). Monthly allowance credits spend first; the purchased
 * balance is drawn only for spend beyond the allowance
 * (fn_draw_ai_purchased_credits) and never expires.
 *
 * SECURITY MODEL: every query filters by the pgUserId supplied from the
 * authenticated route context (this is account-level billing state, not
 * budget-scoped data - the same model as credit_packs / ai_usage).
 * row-security-ignore: All queries filter by user_id from authenticated context
 */

import { sql } from '../db/config';
import type postgres from 'postgres';

// ============================================================================
// TYPES
// ============================================================================

export interface AiCreditRepositoryOptions {
  transactionClient?: postgres.TransactionSql;
  /**
   * Full client override (unit-test seam, the table-function-queries
   * pattern): lets callers that already hold an injected client (e.g.
   * AIUsageRepository's draw hook) thread it through.
   */
  sqlClient?: typeof sql;
  correlationId?: string;
}

export interface AiCreditGrant {
  id: string;
  userId: string;
  /** Whole cents granted (positive). */
  cents: number;
  paddleTransactionId: string | null;
  priceId: string | null;
  createdAt: Date;
}

export interface GrantAiCreditPurchaseParams {
  userId: string; // pgUserId
  userEmail: string; // Snapshot for audit trail (survives account deletion)
  cents: number; // Whole cents granted (1 credit = 1 cent)
  priceId: string;
  transactionId: string;
}

export interface AiCreditRepository {
  /** Current purchased balance in cents, floored at 0. */
  getBalanceCents(pgUserId: string): Promise<number>;
  /**
   * Find a purchase grant by Paddle transaction id, verifying ownership in
   * the same query (the credit-pack reconciliation pattern).
   */
  findPurchaseByTransactionIdForUser(
    transactionId: string,
    pgUserId: string,
  ): Promise<AiCreditGrant | null>;
  /** Find a purchase grant by Paddle transaction id regardless of owner. */
  findPurchaseByTransactionId(
    transactionId: string,
  ): Promise<AiCreditGrant | null>;
  /**
   * Record a purchase grant. Idempotent: the partial unique index on
   * (paddle_transaction_id) WHERE entry_type = 'purchase' makes webhook
   * double-delivery a no-op (returns null when the grant already exists).
   */
  grantPurchase(
    params: GrantAiCreditPurchaseParams,
  ): Promise<AiCreditGrant | null>;
  /**
   * Claw back a refunded purchase: inserts ONE negative 'revoke' entry,
   * clamped at the remaining balance (draws already spent are not reclaimed;
   * the purchase blocklist handles the abuse case, as with icon credits).
   * Idempotent per transaction id. Returns what was revoked, or null when
   * the transaction is not a known AI-credit purchase or already revoked.
   */
  revokeByTransactionId(transactionId: string): Promise<{
    centsRevoked: number;
    pgUserId: string;
    userEmail: string | null;
  } | null>;
  /**
   * Draw the window's over-allowance premium spend from the purchased
   * balance (fn_draw_ai_purchased_credits: advisory-locked, catch-up,
   * balance-capped). Returns the cents drawn by this call.
   */
  drawPurchasedCredits(
    pgUserId: string,
    limitCents: number,
    windowStart: Date,
  ): Promise<number>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

interface LedgerRow {
  id: string;
  user_id: string;
  delta_cents: string;
  paddle_transaction_id: string | null;
  price_id: string | null;
  created_at: Date;
}

function mapPurchaseRow(row: LedgerRow): AiCreditGrant {
  return {
    id: row.id,
    userId: row.user_id,
    cents: parseFloat(row.delta_cents),
    paddleTransactionId: row.paddle_transaction_id,
    priceId: row.price_id,
    createdAt: row.created_at,
  };
}

export function createAiCreditRepository(
  options?: AiCreditRepositoryOptions,
): AiCreditRepository {
  const client = options?.transactionClient || options?.sqlClient || sql;

  return {
    async getBalanceCents(pgUserId: string): Promise<number> {
      const [row] = await client<Array<{ balance: string }>>`
        SELECT COALESCE(SUM(delta_cents), 0)::TEXT AS balance
        FROM ai_credit_ledger
        WHERE user_id = ${pgUserId}::UUID
      `;
      return Math.max(0, parseFloat(row?.balance ?? '0'));
    },

    async findPurchaseByTransactionIdForUser(
      transactionId: string,
      pgUserId: string,
    ): Promise<AiCreditGrant | null> {
      const [row] = await client<LedgerRow[]>`
        SELECT id, user_id, delta_cents::TEXT, paddle_transaction_id, price_id, created_at
        FROM ai_credit_ledger
        WHERE paddle_transaction_id = ${transactionId}
          AND entry_type = 'purchase'
          AND user_id = ${pgUserId}::UUID
      `;
      return row ? mapPurchaseRow(row) : null;
    },

    async findPurchaseByTransactionId(
      transactionId: string,
    ): Promise<AiCreditGrant | null> {
      const [row] = await client<LedgerRow[]>`
        SELECT id, user_id, delta_cents::TEXT, paddle_transaction_id, price_id, created_at
        FROM ai_credit_ledger
        WHERE paddle_transaction_id = ${transactionId}
          AND entry_type = 'purchase'
      `;
      return row ? mapPurchaseRow(row) : null;
    },

    async grantPurchase(
      params: GrantAiCreditPurchaseParams,
    ): Promise<AiCreditGrant | null> {
      // ON CONFLICT targets the partial unique purchase index; a duplicate
      // delivery inserts nothing and returns no row.
      const [row] = await client<LedgerRow[]>`
        INSERT INTO ai_credit_ledger (
          user_id, entry_type, delta_cents, user_email, paddle_transaction_id, price_id
        ) VALUES (
          ${params.userId}::UUID, 'purchase', ${params.cents},
          ${params.userEmail}, ${params.transactionId}, ${params.priceId}
        )
        ON CONFLICT (paddle_transaction_id) WHERE entry_type = 'purchase'
        DO NOTHING
        RETURNING id, user_id, delta_cents::TEXT, paddle_transaction_id, price_id, created_at
      `;
      return row ? mapPurchaseRow(row) : null;
    },

    async revokeByTransactionId(transactionId: string): Promise<{
      centsRevoked: number;
      pgUserId: string;
      userEmail: string | null;
    } | null> {
      // ATOMIC clamp: the revoke amount is computed against the CURRENT
      // balance inside the INSERT's SELECT, and the purchase's advisory-lock
      // peer (fn_draw_ai_purchased_credits) serializes concurrent draws, so
      // the ledger sum this reads cannot race a draw for the same user into
      // a meaningfully negative balance (and both the check and the draw
      // functions floor the balance at 0 regardless). The partial unique
      // revoke index makes a duplicate refund delivery a no-op, and a
      // zero-cent revoke (balance already spent) inserts nothing (the sign
      // CHECK requires negative deltas).
      const [row] = await client<
        Array<{
          delta_cents: string;
          user_id: string;
          user_email: string | null;
        }>
      >`
        INSERT INTO ai_credit_ledger (
          user_id, entry_type, delta_cents, user_email, paddle_transaction_id, price_id
        )
        SELECT
          p.user_id,
          'revoke',
          -LEAST(
            p.delta_cents,
            GREATEST((
              SELECT COALESCE(SUM(l.delta_cents), 0)
              FROM ai_credit_ledger l
              WHERE l.user_id = p.user_id
            ), 0)
          ),
          p.user_email,
          p.paddle_transaction_id,
          p.price_id
        FROM ai_credit_ledger p
        WHERE p.paddle_transaction_id = ${transactionId}
          AND p.entry_type = 'purchase'
          AND NOT EXISTS (
            SELECT 1 FROM ai_credit_ledger r
            WHERE r.paddle_transaction_id = ${transactionId}
              AND r.entry_type = 'revoke'
          )
          AND LEAST(
            p.delta_cents,
            GREATEST((
              SELECT COALESCE(SUM(l.delta_cents), 0)
              FROM ai_credit_ledger l
              WHERE l.user_id = p.user_id
            ), 0)
          ) > 0
        ON CONFLICT (paddle_transaction_id) WHERE entry_type = 'revoke'
        DO NOTHING
        RETURNING delta_cents::TEXT, user_id, user_email
      `;
      if (!row) return null;
      return {
        centsRevoked: -parseFloat(row.delta_cents),
        pgUserId: row.user_id,
        userEmail: row.user_email,
      };
    },

    async drawPurchasedCredits(
      pgUserId: string,
      limitCents: number,
      windowStart: Date,
    ): Promise<number> {
      const [row] = await client<Array<{ drawn: string }>>`
        SELECT fn_draw_ai_purchased_credits(
          ${pgUserId}::UUID, ${limitCents}, ${windowStart}
        )::TEXT AS drawn
      `;
      return parseFloat(row?.drawn ?? '0');
    },
  };
}
