import { sql } from '../db/config';
import type postgres from 'postgres';

// ============================================================================
// TYPES
// ============================================================================

export interface FinancialAuditRepositoryOptions {
  transactionClient?: postgres.TransactionSql;
  correlationId?: string;
}

export type FinancialEventType =
  | 'subscription_created'
  | 'subscription_updated'
  | 'subscription_canceled'
  | 'subscription_payment_success'
  | 'subscription_payment_failed'
  | 'subscription_payment_refund'
  | 'credits_purchased'
  | 'credits_expired'
  | 'credits_revoked_refund'
  | 'credits_revoked_account_deleted'
  | 'credits_revoked_subscription_canceled'
  | 'credits_granted_premium_signup'
  | 'credits_refunded_technical_failure'
  | 'credits_granted_promotion'
  // Purchased AI credits (v2 pricing D8), emitted by ai-credits.service.ts
  | 'ai_credits_purchased'
  | 'ai_credits_revoked_refund';

export interface AuditLogParams {
  userId: string; // pgUserId (preserved even after deletion)
  userEmail: string; // Snapshot at time of event
  eventType: FinancialEventType;
  amount?: number; // For monetary events
  currency?: string;
  paddleTransactionId?: string;
  paddleSubscriptionId?: string;
  creditPackId?: string;
  eventData: Record<string, unknown>; // Full event payload
  ipAddress?: string;
  userAgent?: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userEmail: string;
  eventType: FinancialEventType;
  amount: number | null;
  currency: string | null;
  creditPackId: string | null;
  eventData: Record<string, unknown>;
  createdAt: string;
}

// ============================================================================
// REPOSITORY INTERFACE
// ============================================================================

export interface FinancialAuditRepository {
  log(params: AuditLogParams): Promise<string>; // Returns audit log ID
  /**
   * Same write as `log`, but a replay of the same Paddle payment or refund
   * is a no-op. Returns the new row id, or null when the unique index
   * already held this event.
   */
  logOnce(params: AuditLogParams): Promise<string | null>;
  recordSubscriptionOrigin(
    pgUserId: string,
    originatedOn: Date,
    paddleSubscriptionId: string | null,
  ): Promise<void>;
  findByUserId(userId: string, limit?: number): Promise<AuditLogEntry[]>;
  findByTransactionId(transactionId: string): Promise<AuditLogEntry[]>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createFinancialAuditRepository(
  options?: FinancialAuditRepositoryOptions,
): FinancialAuditRepository {
  // Use transaction client if provided, otherwise use default sql
  const client = options?.transactionClient || sql;

  return {
    /**
     * Log a financial event
     * This is append-only - entries can never be modified or deleted
     */
    async log(params: AuditLogParams): Promise<string> {
      const [row] = await client`
        INSERT INTO financial_audit_log (
          user_id,
          user_email,
          event_type,
          amount,
          currency,
          paddle_transaction_id,
          paddle_subscription_id,
          credit_pack_id,
          event_data,
          ip_address,
          user_agent
        ) VALUES (
          ${params.userId},
          ${params.userEmail},
          ${params.eventType},
          -- Never store NULL for the money columns: an omitted amount means
          -- "no money moved", recorded as 0 (in USD) rather than NULL. The
          -- reference columns below stay nullable - there is no meaningful
          -- non-null value for an absent transaction/subscription/pack id.
          ${params.amount ?? 0},
          ${params.currency ?? 'USD'},
          ${params.paddleTransactionId ?? null},
          ${params.paddleSubscriptionId ?? null},
          ${params.creditPackId ?? null},
          -- ::jsonb cast so the stringified payload is parsed once; without
          -- it the driver stores a double-encoded jsonb STRING (D-042, same
          -- footgun that hit user_themes.theme_data in D-041).
          ${JSON.stringify(params.eventData)}::jsonb,
          ${params.ipAddress ?? null},
          ${params.userAgent ?? null}
        )
        RETURNING id
      `;
      return row.id;
    },

    async logOnce(params: AuditLogParams): Promise<string | null> {
      if (
        params.eventType !== 'subscription_payment_success' &&
        params.eventType !== 'subscription_payment_refund'
      ) {
        throw new Error(
          `logOnce only accepts subscription payment events, got ${params.eventType}`,
        );
      }

      // Both partial unique indexes require paddle_transaction_id IS NOT NULL.
      // A null id makes this a plain insert, so a retried webhook would
      // double-count. Skip rather than book the same money twice.
      if (
        params.paddleTransactionId == null ||
        params.paddleTransactionId === ''
      ) {
        console.warn('logOnce skipped: missing paddleTransactionId', {
          eventType: params.eventType,
          userId: params.userId,
        });
        return null;
      }

      const values = {
        userId: params.userId,
        userEmail: params.userEmail,
        eventType: params.eventType,
        amount: params.amount ?? 0,
        currency: params.currency ?? 'USD',
        paddleTransactionId: params.paddleTransactionId ?? null,
        paddleSubscriptionId: params.paddleSubscriptionId ?? null,
        creditPackId: params.creditPackId ?? null,
        eventData: JSON.stringify(params.eventData),
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      };

      // Partial unique indexes on paddle_transaction_id per event type.
      // Inference requires the ON CONFLICT predicate to match the index.
      const rows =
        params.eventType === 'subscription_payment_success'
          ? await client`
              INSERT INTO financial_audit_log (
                user_id, user_email, event_type, amount, currency,
                paddle_transaction_id, paddle_subscription_id, credit_pack_id,
                event_data, ip_address, user_agent
              ) VALUES (
                ${values.userId}, ${values.userEmail}, ${values.eventType},
                ${values.amount}, ${values.currency},
                ${values.paddleTransactionId}, ${values.paddleSubscriptionId},
                ${values.creditPackId}, ${values.eventData}::jsonb,
                ${values.ipAddress}, ${values.userAgent}
              )
              ON CONFLICT (paddle_transaction_id)
                WHERE event_type = 'subscription_payment_success'
                  AND paddle_transaction_id IS NOT NULL
              DO NOTHING
              RETURNING id
            `
          : await client`
              INSERT INTO financial_audit_log (
                user_id, user_email, event_type, amount, currency,
                paddle_transaction_id, paddle_subscription_id, credit_pack_id,
                event_data, ip_address, user_agent
              ) VALUES (
                ${values.userId}, ${values.userEmail}, ${values.eventType},
                ${values.amount}, ${values.currency},
                ${values.paddleTransactionId}, ${values.paddleSubscriptionId},
                ${values.creditPackId}, ${values.eventData}::jsonb,
                ${values.ipAddress}, ${values.userAgent}
              )
              ON CONFLICT (paddle_transaction_id)
                WHERE event_type = 'subscription_payment_refund'
                  AND paddle_transaction_id IS NOT NULL
              DO NOTHING
              RETURNING id
            `;
      return (rows[0]?.id as string | undefined) ?? null;
    },

    async recordSubscriptionOrigin(
      pgUserId: string,
      originatedOn: Date,
      paddleSubscriptionId: string | null,
    ): Promise<void> {
      const originatedOnDate = originatedOn.toISOString().slice(0, 10);
      // row-security-ignore: Premium origin is keyed by the paying user's
      // pgUserId; ON CONFLICT DO NOTHING keeps the first successful charge.
      await client`
        SELECT fn_record_subscription_origin(
          ${pgUserId}::uuid,
          ${originatedOnDate}::date,
          ${paddleSubscriptionId}
        )
      `;
    },

    /**
     * Get audit log entries for a user
     * Note: Works even after user account is deleted
     */
    async findByUserId(userId: string, limit = 100): Promise<AuditLogEntry[]> {
      const rows = await client`
        SELECT
          id,
          user_id,
          user_email,
          event_type,
          amount,
          currency,
          credit_pack_id,
          event_data,
          created_at
        FROM financial_audit_log
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
        LIMIT ${limit}
      `;
      return rows.map(mapRowToAuditEntry);
    },

    /**
     * Get audit log entries for a Paddle transaction
     */
    async findByTransactionId(transactionId: string): Promise<AuditLogEntry[]> {
      const rows = await client`
        SELECT
          id,
          user_id,
          user_email,
          event_type,
          amount,
          currency,
          credit_pack_id,
          event_data,
          created_at
        FROM financial_audit_log
        WHERE paddle_transaction_id = ${transactionId}
        ORDER BY created_at DESC
      `;
      return rows.map(mapRowToAuditEntry);
    },
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function mapRowToAuditEntry(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    userEmail: row.user_email as string,
    eventType: row.event_type as FinancialEventType,
    amount: row.amount ? parseFloat(row.amount as string) : null,
    currency: row.currency as string | null,
    creditPackId: row.credit_pack_id as string | null,
    eventData: row.event_data as Record<string, unknown>,
    createdAt: (row.created_at as Date).toISOString(),
  };
}
