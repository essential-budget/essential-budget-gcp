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
   * Bulk insert transactions
   * Requires budget_id for partition routing
   * Defense-in-depth: RLS via WHERE EXISTS budget_access check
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
    }>,
  ): Promise<void> {
    if (transactions.length === 0) return;

    const itemIds = transactions.map((t) => t.itemId);
    const scheduleIds = transactions.map((t) => t.scheduleId);
    const positions = transactions.map((t) => t.position);
    const amounts = transactions.map((t) => t.amount);
    const dates = transactions.map((t) => t.date);
    const descriptions = transactions.map((t) => t.description);
    const hashes = transactions.map((t) => t.hash);

    // Defense-in-depth: RLS via WHERE EXISTS budget_access check
    await this.sqlClient`
      INSERT INTO transactions (
        budget_id, item_id, schedule_id, position, amount, date, description, source, hash
      )
      SELECT
        ${budgetId},
        unnest(${itemIds}::uuid[]),
        unnest(${scheduleIds}::uuid[]),
        unnest(${positions}::int[]),
        unnest(${amounts}::numeric[]),
        unnest(${dates}::date[]),
        unnest(${descriptions}::text[]),
        'bank-reconciled',
        unnest(${hashes}::text[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    `;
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
