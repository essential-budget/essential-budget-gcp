/**
 * PlaidSyncRepository handles database operations for Plaid synced transactions
 * and recurring streams.
 *
 * RLS: Uses JOINs through plaid_accounts -> plaid_items -> user_id
 * to verify ownership of synced data.
 *
 * All queries MUST include ownership verification through the JOIN chain.
 */
import { sql } from '../db/config';
import type postgres from 'postgres';
import type {
  NormalizedTransactionWithAccount,
  PlaidCounterparty,
} from '../services/TransactionNormalizer';

// ============================================
// Row Types (database schema)
// ============================================

export interface PlaidSyncedTransactionRow {
  id: string;
  plaid_account_id: string;
  plaid_transaction_id: string;
  date: Date;
  description: string;
  amount: number;
  hash: string;
  synced_at: Date;
  /** Plaid recurring stream this transaction belongs to (migration 052). */
  stream_id: string | null;
  // Identity (migration 156). NULL on rows stored before it; see
  // identity_captured for telling those apart from a genuinely empty identity.
  merchant_name: string | null;
  counterparties: PlaidCounterparty[] | null;
  payment_payee: string | null;
  payment_payer: string | null;
  category_primary: string | null;
  /** FALSE only on rows stored before migration 156 (identity unknown). */
  identity_captured: boolean;
}

/**
 * Column arrays for an `unnest` write of synced transactions. ONE builder for
 * INSERT and UPDATE so the two statements cannot disagree on a column.
 *
 * `counterparties` travels as one JSON string per row (`text[]`) and is cast
 * to jsonb per element after `unnest`: a `text[]::jsonb` cast of the whole
 * array is not valid SQL, and postgres.js has no jsonb[] parameter type.
 */
function toWriteColumns(transactions: NormalizedTransactionWithAccount[]) {
  return {
    plaidAccountIds: transactions.map((t) => t.plaidAccountId),
    plaidTransactionIds: transactions.map((t) => t.plaidTransactionId),
    dates: transactions.map((t) => t.date),
    descriptions: transactions.map((t) => t.description),
    amounts: transactions.map((t) => t.amount),
    hashes: transactions.map((t) => t.hash),
    merchantNames: transactions.map((t) => t.merchantName),
    counterparties: transactions.map((t) => JSON.stringify(t.counterparties)),
    payees: transactions.map((t) => t.paymentPayee),
    payers: transactions.map((t) => t.paymentPayer),
    categoryPrimaries: transactions.map((t) => t.categoryPrimary),
  };
}

export interface PlaidRecurringStreamRow {
  id: string;
  plaid_account_id: string;
  stream_id: string;
  stream_type: 'inflow' | 'outflow';
  merchant_name: string | null;
  description: string;
  frequency: string;
  average_amount: number;
  last_amount: number;
  first_date: Date;
  last_date: Date;
  predicted_next_date: Date | null;
  is_active: boolean;
  status: string;
  category_primary: string | null;
  category_detailed: string | null;
  iso_currency_code: string;
  last_fetched_at: Date;
  created_at: Date;
  updated_at: Date;
}

// ============================================
// PlaidSyncRepository Class
// ============================================

export class PlaidSyncRepository {
  private sqlClient: postgres.Sql | postgres.TransactionSql;

  constructor(transactionClient?: postgres.TransactionSql) {
    this.sqlClient = transactionClient || sql;
  }

  // ============================================
  // Plaid Synced Transactions
  // ============================================

  /**
   * Gets existing transaction IDs for deduplication with ownership verification.
   * JOINs through plaid_accounts -> plaid_items to verify user ownership.
   */
  async getExistingTransactionIds(
    pgUserId: string,
    accountIds: string[],
  ): Promise<Set<string>> {
    if (accountIds.length === 0) {
      return new Set();
    }

    const results = await this.sqlClient<
      Array<{ plaid_transaction_id: string }>
    >`
      SELECT pst.plaid_transaction_id
      FROM plaid_synced_transactions pst
      INNER JOIN plaid_accounts pa ON pa.id = pst.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_account_id = ANY(${accountIds}::uuid[])
        AND pi.user_id = ${pgUserId}::uuid
    `;

    return new Set(results.map((r) => r.plaid_transaction_id));
  }

  /**
   * Stores synced transactions with ownership verification.
   * Uses INSERT...SELECT with EXISTS to verify account ownership through
   * plaid_accounts -> plaid_items -> user_id chain.
   *
   * Every row written here carries its identity columns and
   * `identity_captured = true` (migration 156). A replayed row hits
   * ON CONFLICT DO NOTHING and keeps what it already has.
   */
  async storeSyncedTransactions(
    pgUserId: string,
    transactions: NormalizedTransactionWithAccount[],
  ): Promise<void> {
    if (transactions.length === 0) {
      return;
    }

    const c = toWriteColumns(transactions);

    await this.sqlClient`
      INSERT INTO plaid_synced_transactions (
        plaid_account_id, plaid_transaction_id, date, description, amount, hash,
        merchant_name, counterparties, payment_payee, payment_payer, category_primary,
        identity_captured
      )
      SELECT t.plaid_account_id::uuid, t.plaid_transaction_id, t.date::date, t.description, t.amount::integer, t.hash,
        t.merchant_name, t.counterparties::jsonb, t.payment_payee, t.payment_payer, t.category_primary,
        true
      FROM unnest(
        ${c.plaidAccountIds}::uuid[],
        ${c.plaidTransactionIds}::text[],
        ${c.dates}::date[],
        ${c.descriptions}::text[],
        ${c.amounts}::integer[],
        ${c.hashes}::text[],
        ${c.merchantNames}::text[],
        ${c.counterparties}::text[],
        ${c.payees}::text[],
        ${c.payers}::text[],
        ${c.categoryPrimaries}::text[]
      ) AS t(plaid_account_id, plaid_transaction_id, date, description, amount, hash,
             merchant_name, counterparties, payment_payee, payment_payer, category_primary)
      WHERE EXISTS (
        SELECT 1 FROM plaid_accounts pa
        INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
        WHERE pa.id = t.plaid_account_id::uuid
          AND pi.user_id = ${pgUserId}::uuid
      )
      ON CONFLICT (plaid_account_id, plaid_transaction_id, date) DO NOTHING
    `;
  }

  /**
   * Updates modified transactions with ownership verification.
   * Adds EXISTS check through plaid_accounts -> plaid_items -> user_id chain.
   *
   * A `modified` row also refreshes its identity columns and marks the row
   * `identity_captured = true`, so a pre-migration row Plaid later modifies
   * gains its identity.
   */
  async updateSyncedTransactions(
    pgUserId: string,
    transactions: NormalizedTransactionWithAccount[],
  ): Promise<void> {
    if (transactions.length === 0) {
      return;
    }

    const c = toWriteColumns(transactions);

    await this.sqlClient`
      UPDATE plaid_synced_transactions pst
      SET date = u.date::date,
          description = u.description,
          amount = u.amount::integer,
          hash = u.hash,
          merchant_name = u.merchant_name,
          counterparties = u.counterparties::jsonb,
          payment_payee = u.payment_payee,
          payment_payer = u.payment_payer,
          category_primary = u.category_primary,
          identity_captured = true,
          synced_at = NOW()
      FROM unnest(
        ${c.plaidAccountIds}::uuid[],
        ${c.plaidTransactionIds}::text[],
        ${c.dates}::date[],
        ${c.descriptions}::text[],
        ${c.amounts}::integer[],
        ${c.hashes}::text[],
        ${c.merchantNames}::text[],
        ${c.counterparties}::text[],
        ${c.payees}::text[],
        ${c.payers}::text[],
        ${c.categoryPrimaries}::text[]
      ) AS u(plaid_account_id, plaid_transaction_id, date, description, amount, hash,
             merchant_name, counterparties, payment_payee, payment_payer, category_primary)
      INNER JOIN plaid_accounts pa ON pa.id = u.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_account_id = u.plaid_account_id
        AND pst.plaid_transaction_id = u.plaid_transaction_id
        AND pi.user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Removes transactions with ownership verification.
   * JOINs through plaid_accounts -> plaid_items to verify user ownership.
   */
  async removeSyncedTransactions(
    pgUserId: string,
    transactionIds: string[],
  ): Promise<void> {
    if (transactionIds.length === 0) {
      return;
    }

    await this.sqlClient`
      DELETE FROM plaid_synced_transactions pst
      USING plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_transaction_id = ANY(${transactionIds})
        AND pa.id = pst.plaid_account_id
        AND pi.user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Gets synced transactions for an account
   */
  async getSyncedTransactionsByAccountId(
    pgUserId: string,
    plaidAccountId: string,
    limit: number = 100,
  ): Promise<PlaidSyncedTransactionRow[]> {
    const transactions = await this.sqlClient<PlaidSyncedTransactionRow[]>`
      SELECT pst.*
      FROM plaid_synced_transactions pst
      INNER JOIN plaid_accounts pa ON pa.id = pst.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_account_id = ${plaidAccountId}::uuid
        AND pi.user_id = ${pgUserId}::uuid
      ORDER BY pst.date DESC
      LIMIT ${limit}
    `;

    return transactions;
  }

  /**
   * Gets all synced transactions for multiple accounts (for budget creation from stored data)
   */
  async getSyncedTransactionsByAccountIds(
    pgUserId: string,
    accountIds: string[],
    limit: number = 1000,
  ): Promise<PlaidSyncedTransactionRow[]> {
    if (accountIds.length === 0) return [];

    const transactions = await this.sqlClient<PlaidSyncedTransactionRow[]>`
      SELECT pst.*
      FROM plaid_synced_transactions pst
      INNER JOIN plaid_accounts pa ON pa.id = pst.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_account_id = ANY(${accountIds}::uuid[])
        AND pi.user_id = ${pgUserId}::uuid
      ORDER BY pst.date DESC
      LIMIT ${limit}
    `;

    return transactions;
  }

  /**
   * Gets synced transactions for multiple accounts filtered by a date cutoff.
   *
   * Use this when you need a coverage-window guarantee (e.g., 90 days of history
   * to safely detect inactive flows). Unlike the LIMIT-based variant, this returns
   * every transaction within the window — important for inactivity detection on
   * accounts with high transaction volume where LIMIT 1000 might silently truncate.
   */
  async getSyncedTransactionsByAccountIdsSince(
    pgUserId: string,
    accountIds: string[],
    sinceDate: Date,
  ): Promise<PlaidSyncedTransactionRow[]> {
    if (accountIds.length === 0) return [];

    const transactions = await this.sqlClient<PlaidSyncedTransactionRow[]>`
      SELECT pst.*
      FROM plaid_synced_transactions pst
      INNER JOIN plaid_accounts pa ON pa.id = pst.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pst.plaid_account_id = ANY(${accountIds}::uuid[])
        AND pi.user_id = ${pgUserId}::uuid
        AND pst.date >= ${sinceDate}
      ORDER BY pst.date DESC
    `;

    return transactions;
  }

  // ============================================
  // Plaid Recurring Streams (Subscriptions)
  // ============================================

  /**
   * Gets all recurring outflow streams for a user's connected accounts
   * Only returns active, mature/early_detection streams (not tombstoned)
   */
  async getRecurringStreamsByUserId(pgUserId: string): Promise<{
    streams: PlaidRecurringStreamRow[];
    oldestFetchedAt: Date | null;
  }> {
    const streams = await this.sqlClient<PlaidRecurringStreamRow[]>`
      SELECT prs.*
      FROM plaid_recurring_streams prs
      INNER JOIN plaid_accounts pa ON pa.id = prs.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pi.user_id = ${pgUserId}::uuid
        AND prs.is_active = true
        AND prs.status IN ('MATURE', 'EARLY_DETECTION')
      ORDER BY prs.predicted_next_date ASC NULLS LAST, prs.merchant_name ASC
    `;

    // Find the oldest last_fetched_at to determine staleness
    let oldestFetchedAt: Date | null = null;
    for (const stream of streams) {
      if (!oldestFetchedAt || stream.last_fetched_at < oldestFetchedAt) {
        oldestFetchedAt = stream.last_fetched_at;
      }
    }

    return { streams, oldestFetchedAt };
  }

  /**
   * Gets active recurring streams for specific Plaid account IDs with ownership verification.
   * Used by budget analysis to load streams for linked accounts only.
   */
  async getActiveStreamsByAccountIds(
    pgUserId: string,
    accountIds: string[],
  ): Promise<PlaidRecurringStreamRow[]> {
    if (accountIds.length === 0) return [];

    const streams = await this.sqlClient<PlaidRecurringStreamRow[]>`
      SELECT prs.*
      FROM plaid_recurring_streams prs
      INNER JOIN plaid_accounts pa ON pa.id = prs.plaid_account_id
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pi.user_id = ${pgUserId}::uuid
        AND prs.plaid_account_id = ANY(${accountIds}::uuid[])
        AND prs.is_active = true
        AND prs.status IN ('MATURE', 'EARLY_DETECTION')
    `;

    return streams;
  }

  /**
   * Upserts recurring streams for a Plaid account with ownership verification.
   * Uses INSERT...SELECT with EXISTS to verify account ownership through
   * plaid_accounts -> plaid_items -> user_id chain.
   */
  async upsertRecurringStreams(
    pgUserId: string,
    plaidAccountId: string,
    streams: Array<{
      streamId: string;
      streamType: 'inflow' | 'outflow';
      merchantName: string | null;
      description: string;
      frequency: string;
      averageAmount: number;
      lastAmount: number;
      firstDate: string;
      lastDate: string;
      predictedNextDate: string | null;
      isActive: boolean;
      status: string;
      categoryPrimary: string | null;
      categoryDetailed: string | null;
      isoCurrencyCode: string;
      transactionIds: string[];
    }>,
  ): Promise<void> {
    if (streams.length === 0) return;

    // Batch upsert all streams in one query using unnest
    const streamIds = streams.map((s) => s.streamId);
    const streamTypes = streams.map((s) => s.streamType);
    const merchantNames = streams.map((s) => s.merchantName);
    const descriptions = streams.map((s) => s.description);
    const frequencies = streams.map((s) => s.frequency);
    const averageAmounts = streams.map((s) => s.averageAmount);
    const lastAmounts = streams.map((s) => s.lastAmount);
    const firstDates = streams.map((s) => s.firstDate);
    const lastDates = streams.map((s) => s.lastDate);
    const predictedNextDates = streams.map((s) => s.predictedNextDate);
    // Convert booleans to text to avoid postgres.js driver issue where
    // single-element boolean arrays get sent as scalar boolean values,
    // causing "cannot cast type boolean to boolean[]" errors.
    const isActiveFlags = streams.map((s) => (s.isActive ? 't' : 'f'));
    const statuses = streams.map((s) => s.status);
    const categoryPrimaries = streams.map((s) => s.categoryPrimary);
    const categoryDetaileds = streams.map((s) => s.categoryDetailed);
    const isoCurrencyCodes = streams.map((s) => s.isoCurrencyCode);

    await this.sqlClient`
      INSERT INTO plaid_recurring_streams (
        plaid_account_id, stream_id, stream_type, merchant_name, description,
        frequency, average_amount, last_amount, first_date, last_date,
        predicted_next_date, is_active, status, category_primary, category_detailed,
        iso_currency_code, last_fetched_at, updated_at
      )
      SELECT
        ${plaidAccountId}::uuid, s.stream_id, s.stream_type, s.merchant_name, s.description,
        s.frequency, s.average_amount::integer, s.last_amount::integer, s.first_date::date, s.last_date::date,
        s.predicted_next_date::date, s.is_active, s.status, s.category_primary, s.category_detailed,
        s.iso_currency_code, NOW(), NOW()
      FROM unnest(
        ${streamIds}::text[],
        ${streamTypes}::text[],
        ${merchantNames}::text[],
        ${descriptions}::text[],
        ${frequencies}::text[],
        ${averageAmounts}::integer[],
        ${lastAmounts}::integer[],
        ${firstDates}::date[],
        ${lastDates}::date[],
        ${predictedNextDates}::date[],
        ${isActiveFlags}::boolean[],
        ${statuses}::text[],
        ${categoryPrimaries}::text[],
        ${categoryDetaileds}::text[],
        ${isoCurrencyCodes}::text[]
      ) AS s(stream_id, stream_type, merchant_name, description, frequency,
             average_amount, last_amount, first_date, last_date, predicted_next_date,
             is_active, status, category_primary, category_detailed, iso_currency_code)
      WHERE EXISTS (
        SELECT 1 FROM plaid_accounts pa
        INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
        WHERE pa.id = ${plaidAccountId}::uuid
          AND pi.user_id = ${pgUserId}::uuid
      )
      ON CONFLICT (plaid_account_id, stream_id) DO UPDATE SET
        stream_type = EXCLUDED.stream_type,
        merchant_name = EXCLUDED.merchant_name,
        description = EXCLUDED.description,
        frequency = EXCLUDED.frequency,
        average_amount = EXCLUDED.average_amount,
        last_amount = EXCLUDED.last_amount,
        first_date = EXCLUDED.first_date,
        last_date = EXCLUDED.last_date,
        predicted_next_date = EXCLUDED.predicted_next_date,
        is_active = EXCLUDED.is_active,
        status = EXCLUDED.status,
        category_primary = EXCLUDED.category_primary,
        category_detailed = EXCLUDED.category_detailed,
        iso_currency_code = EXCLUDED.iso_currency_code,
        last_fetched_at = EXCLUDED.last_fetched_at,
        updated_at = EXCLUDED.updated_at
    `;

    // Stamp stream_id on matching synced transactions (with ownership check)
    // Batch: collect all transactionId->streamId mappings, then update in one query
    const allTxStreamPairs: Array<{ txId: string; streamId: string }> = [];
    for (const stream of streams) {
      for (const txId of stream.transactionIds) {
        allTxStreamPairs.push({ txId, streamId: stream.streamId });
      }
    }

    if (allTxStreamPairs.length > 0) {
      const txIds = allTxStreamPairs.map((p) => p.txId);
      const txStreamIds = allTxStreamPairs.map((p) => p.streamId);

      await this.sqlClient`
        UPDATE plaid_synced_transactions pst
        SET stream_id = u.stream_id
        FROM unnest(${txIds}::text[], ${txStreamIds}::text[]) AS u(tx_id, stream_id)
        WHERE pst.plaid_account_id = ${plaidAccountId}::uuid
          AND pst.plaid_transaction_id = u.tx_id
          AND EXISTS (
            SELECT 1 FROM plaid_accounts pa
            INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
            WHERE pa.id = pst.plaid_account_id
              AND pi.user_id = ${pgUserId}::uuid
          )
      `;
    }
  }

  /**
   * Deletes streams that are no longer returned by Plaid with ownership verification.
   * JOINs through plaid_accounts -> plaid_items to verify user ownership.
   */
  async deleteOrphanedStreams(
    pgUserId: string,
    plaidAccountId: string,
    activeStreamIds: string[],
  ): Promise<void> {
    if (activeStreamIds.length === 0) {
      // Clear stream_id on transactions for all orphaned streams (with ownership check)
      await this.sqlClient`
        UPDATE plaid_synced_transactions pst
        SET stream_id = NULL
        WHERE pst.plaid_account_id = ${plaidAccountId}::uuid
          AND pst.stream_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM plaid_accounts pa
            INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
            WHERE pa.id = pst.plaid_account_id
              AND pi.user_id = ${pgUserId}::uuid
          )
      `;
      // Delete all streams for this account if no active streams
      await this.sqlClient`
        DELETE FROM plaid_recurring_streams prs
        USING plaid_accounts pa
        INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
        WHERE prs.plaid_account_id = ${plaidAccountId}::uuid
          AND pa.id = prs.plaid_account_id
          AND pi.user_id = ${pgUserId}::uuid
      `;
    } else {
      // Clear stream_id on transactions for orphaned streams (with ownership check)
      await this.sqlClient`
        UPDATE plaid_synced_transactions pst
        SET stream_id = NULL
        WHERE pst.plaid_account_id = ${plaidAccountId}::uuid
          AND pst.stream_id IS NOT NULL
          AND pst.stream_id != ALL(${activeStreamIds})
          AND EXISTS (
            SELECT 1 FROM plaid_accounts pa
            INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
            WHERE pa.id = pst.plaid_account_id
              AND pi.user_id = ${pgUserId}::uuid
          )
      `;
      await this.sqlClient`
        DELETE FROM plaid_recurring_streams prs
        USING plaid_accounts pa
        INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
        WHERE prs.plaid_account_id = ${plaidAccountId}::uuid
          AND prs.stream_id != ALL(${activeStreamIds})
          AND pa.id = prs.plaid_account_id
          AND pi.user_id = ${pgUserId}::uuid
      `;
    }
  }
}

/**
 * Factory function to create a new PlaidSyncRepository instance
 */
export function createPlaidSyncRepository(
  transactionClient?: postgres.TransactionSql,
): PlaidSyncRepository {
  return new PlaidSyncRepository(transactionClient);
}
