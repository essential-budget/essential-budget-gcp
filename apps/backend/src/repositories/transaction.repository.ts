import { BaseRepository, RepositoryOptions } from './base.repository';

/**
 * TransactionRepository - Handles transaction-related database operations
 * Transactions are bank-reconciled events linked to item_event_changes
 */
export class TransactionRepository extends BaseRepository<unknown> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Find existing transaction hashes for given item/hash combinations
   * Used to detect duplicate transactions
   * Defense-in-depth: RLS via INNER JOIN through items -> budget_access
   */
  async findExistingHashes(
    pgUserId: string,
    budgetId: string,
    itemIds: string[],
    hashes: string[],
  ): Promise<Set<string>> {
    if (itemIds.length === 0) return new Set();

    // Defense-in-depth: RLS via INNER JOIN through items -> budget_access
    const existingHashes = await this.sqlClient<
      Array<{ item_id: string; hash: string }>
    >`
      SELECT th.item_id, th.hash
      FROM transaction_hashes th
      INNER JOIN items i ON i.id = th.item_id
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE (th.item_id, th.hash) IN (
        SELECT unnest(${itemIds}::uuid[]), unnest(${hashes}::text[])
      )
        AND i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    const hashSet = new Set<string>();
    for (const row of existingHashes) {
      hashSet.add(`${row.item_id}-${row.hash}`);
    }
    return hashSet;
  }

  /**
   * The budget Item ids of this receipt's posted transactions that have been
   * RESOLVED into History (in_history = true). History is immutable, so a
   * receipt with any such posting cannot be re-confirmed/re-split until those
   * events are undone: the reversal skips archived rows, and a re-post would
   * double-count the spend. The ids drive the per-card "Filed to History"
   * badge so the lock names exactly which parts of the split are frozen.
   * Queried off the transactions table (the durable ledger), NOT the TTL'd
   * transaction_hashes registry, so the answer never expires.
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async resolvedReceiptPostingItemIds(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<string[]> {
    // toctou-ignore: Read-only check; the confirm flow re-runs it server-side
    // on every attempt.
    const rows = await this.sqlClient<Array<{ item_id: string }>>`
      SELECT DISTINCT t.item_id
      FROM transactions t
      INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
      WHERE t.budget_id = ${budgetId}::uuid
        AND t.receipt_id = ${receiptId}::uuid
        AND t.in_history = true
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return rows.map((r) => r.item_id);
  }

  /**
   * Bulk insert transactions.
   *
   * Idempotent against both partitions of the `transactions` table:
   *
   *   - **Active twin** (same row already exists with in_history=false):
   *     ON CONFLICT DO NOTHING on the unique key
   *     (budget_id, item_id, position, date, amount, in_history, description) —
   *     see migration 001_initial_schema.sql:23318-23322.
   *
   *   - **Archived twin** (same logical transaction was already resolved and
   *     migrated to in_history=true): NOT EXISTS check in the SELECT, because
   *     the unique key includes in_history and so the ON CONFLICT for the
   *     active partition wouldn't see archived rows. Without this guard, the
   *     active row inserts fine, but the subsequent resolve flow's archive
   *     UPDATE (history.repository.ts:1177) would trip
   *     transactions_archived_*_key with code 23505 and roll back the entire
   *     bulk-resolve transaction. (Caught by bulk-resolve-idempotency.test.ts.)
   *
   * The hash-based dedup upstream (transaction_hashes +
   * AtomicOperations.findExistingHashes) only catches re-submissions where
   * Plaid keeps the same transaction_id; this insert-side dedup handles the
   * different-hash-same-logical-tx case.
   *
   * Returns the actually-inserted rows (id, item_id, amount), so callers can
   * (a) distinguish inserted-vs-skipped — skipped means "already on file";
   * treat as success, not failure — and (b) compute the per-account balance
   * impact for the rows that landed without re-querying.
   *
   * Requires budget_id for partition routing.
   * Defense-in-depth: RLS via WHERE EXISTS budget_access check.
   */
  async bulkInsert(
    pgUserId: string,
    budgetId: string,
    transactions: Array<{
      itemId: string;
      scheduleId: string;
      position: number;
      amount: number;
      date: string;
      description: string;
      hash: string;
      /** Transaction source; defaults to 'bank-reconciled' (the Plaid path).
       * Receipt-itemized posting passes 'manual' (Step 3). */
      source?: string;
      /** Origin receipt id for receipt-posted transactions (Step 3 provenance +
       * reversal/idempotency); null for every other source. */
      receiptId?: string | null;
      /** Did this row's bank-balance impact get applied at insert (slice 3c /
       * D8)? Set ONLY for receipt-posted rows (true = cash/unsynced moved the
       * balance, false = bank-matched balance-inert post); null otherwise. Read
       * back at reverse time so `reverseReceiptPostings` reverses balance for
       * exactly the rows that moved it, immune to any later receipt-column
       * mutation. */
      balanceApplied?: boolean | null;
    }>,
  ): Promise<Array<{ id: string; itemId: string; amount: number }>> {
    if (transactions.length === 0) return [];

    const itemIds = transactions.map((t) => t.itemId);
    const scheduleIds = transactions.map((t) => t.scheduleId);
    const positions = transactions.map((t) => t.position);
    const amounts = transactions.map((t) => t.amount);
    const dates = transactions.map((t) => t.date);
    const descriptions = transactions.map((t) => t.description);
    const hashes = transactions.map((t) => t.hash);
    const sources = transactions.map((t) => t.source ?? 'bank-reconciled');
    const receiptIds = transactions.map((t) => t.receiptId ?? null);
    // Receipt-posted rows carry true/false (whether their balance impact was
    // applied); everything else is null. A bare `${jsBoolArray}::boolean[]` does
    // NOT round-trip (postgres.js sends a scalar boolean -> "cannot cast type
    // boolean to boolean[]"), so wrap it with the driver's array helper, which
    // encodes a real boolean[] (nulls preserved). See `this.sqlClient.array` below.
    const balanceApplied = transactions.map((t) => t.balanceApplied ?? null);

    // Defense-in-depth: RLS via WHERE EXISTS budget_access check.
    // Per-row NOT EXISTS skips matches whose archived twin already exists.
    const inserted = await this.sqlClient<
      Array<{ id: string; item_id: string; amount: string }>
    >`
      WITH input AS (
        SELECT
          unnest(${itemIds}::uuid[])      AS item_id,
          unnest(${scheduleIds}::uuid[])  AS schedule_id,
          unnest(${positions}::int[])     AS position,
          unnest(${amounts}::numeric[])   AS amount,
          unnest(${dates}::date[])        AS date,
          unnest(${descriptions}::text[]) AS description,
          unnest(${hashes}::text[])       AS hash,
          unnest(${sources}::text[])      AS source,
          unnest(${receiptIds}::uuid[])   AS receipt_id,
          unnest(${this.sqlClient.array(balanceApplied)}::boolean[]) AS balance_applied
      )
      INSERT INTO transactions (
        budget_id, item_id, schedule_id, position, amount, date, description, source, hash, receipt_id, balance_applied
      )
      SELECT
        ${budgetId}, i.item_id, i.schedule_id, i.position, i.amount,
        i.date, i.description, i.source::transaction_source, i.hash, i.receipt_id, i.balance_applied
      FROM input i
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      AND NOT EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.budget_id = ${budgetId}
          AND t.item_id     = i.item_id
          AND t.position    = i.position
          AND t.date        = i.date
          AND t.amount      = i.amount
          AND t.description = i.description
          AND t.in_history  = true
      )
      ON CONFLICT (budget_id, item_id, "position", date, amount, in_history, description) DO NOTHING
      RETURNING id, item_id, amount
    `;
    return inserted.map((r) => ({
      id: r.id,
      itemId: r.item_id,
      amount: Number(r.amount),
    }));
  }

  /**
   * Bulk insert transaction hashes
   * Uses ON CONFLICT to ignore duplicates
   * Defense-in-depth: RLS via WHERE EXISTS through items -> budget_access
   */
  async bulkInsertHashes(
    pgUserId: string,
    budgetId: string,
    transactions: Array<{
      itemId: string;
      hash: string;
      date: string;
    }>,
  ): Promise<void> {
    if (transactions.length === 0) return;

    const itemIds = transactions.map((t) => t.itemId);
    const hashes = transactions.map((t) => t.hash);
    const dates = transactions.map((t) => t.date);

    // Defense-in-depth: RLS via WHERE EXISTS through items -> budget_access
    await this.sqlClient`
      INSERT INTO transaction_hashes (item_id, hash, processed_date)
      SELECT
        unnest(${itemIds}::uuid[]),
        unnest(${hashes}::text[]),
        unnest(${dates}::date[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (item_id, hash) DO NOTHING
    `;
  }

  /**
   * Get transaction sums by item/position pairs
   * Only counts non-archived transactions (in_history = false)
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async getSumsByItemPositions(
    pgUserId: string,
    budgetId: string,
    itemIds: string[],
    positions: number[],
  ): Promise<Map<string, number>> {
    if (itemIds.length === 0) return new Map();

    // Defense-in-depth: RLS via INNER JOIN budget_access
    const txSums = await this.sqlClient<
      Array<{ item_id: string; position: number; total_spent: number }>
    >`
      SELECT
        t.item_id,
        t.position,
        COALESCE(SUM(ABS(t.amount)), 0)::INTEGER as total_spent
      FROM transactions t
      INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
      WHERE t.budget_id = ${budgetId}
        AND (t.item_id, t.position) IN (
          SELECT unnest(${itemIds}::uuid[]), unnest(${positions}::int[])
        )
        AND t.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      GROUP BY t.item_id, t.position
    `;

    const sumMap = new Map<string, number>();
    for (const row of txSums) {
      const key = `${row.item_id}|${row.position}`;
      sumMap.set(key, row.total_spent);
    }
    return sumMap;
  }
}

/**
 * Factory function to create a TransactionRepository instance with options
 */
export function createTransactionRepository(
  options?: RepositoryOptions,
): TransactionRepository {
  return new TransactionRepository(options);
}
