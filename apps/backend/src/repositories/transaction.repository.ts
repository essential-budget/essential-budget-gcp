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
   */
  async findExistingHashes(
    itemIds: string[],
    hashes: string[],
  ): Promise<Set<string>> {
    if (itemIds.length === 0) return new Set();

    // row-security-ignore: Caller verifies item ownership via budget access check before calling
    const existingHashes = await this.sqlClient<
      Array<{ item_id: string; hash: string }>
    >`
      SELECT item_id, hash
      FROM transaction_hashes
      WHERE (item_id, hash) IN (
        SELECT unnest(${itemIds}::uuid[]), unnest(${hashes}::text[])
      )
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
   */
  async bulkInsert(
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

    // row-security-ignore: Caller verifies budget ownership before calling; budgetId from trusted source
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
    `;
  }

  /**
   * Bulk insert transaction hashes
   * Uses ON CONFLICT to ignore duplicates
   */
  async bulkInsertHashes(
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

    // row-security-ignore: Caller verifies item ownership via changeMap/itemMap before calling
    await this.sqlClient`
      INSERT INTO transaction_hashes (item_id, hash, processed_date)
      SELECT
        unnest(${itemIds}::uuid[]),
        unnest(${hashes}::text[]),
        unnest(${dates}::date[])
      ON CONFLICT (item_id, hash) DO NOTHING
    `;
  }

  /**
   * Get transaction sums by item/position pairs
   * Only counts non-archived transactions (in_history = false)
   */
  async getSumsByItemPositions(
    budgetId: string,
    itemIds: string[],
    positions: number[],
  ): Promise<Map<string, number>> {
    if (itemIds.length === 0) return new Map();

    // row-security-ignore: Caller verifies budget access before calling; budgetId from trusted source
    const txSums = await this.sqlClient<
      Array<{ item_id: string; position: number; total_spent: number }>
    >`
      SELECT
        item_id,
        position,
        COALESCE(SUM(ABS(amount)), 0)::INTEGER as total_spent
      FROM transactions
      WHERE budget_id = ${budgetId}
        AND (item_id, position) IN (
          SELECT unnest(${itemIds}::uuid[]), unnest(${positions}::int[])
        )
        AND in_history = false
      GROUP BY item_id, position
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
