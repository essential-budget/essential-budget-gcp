/**
 * Plaid sync persistence: the ONE place a `/transactions/sync` result becomes
 * durable state.
 *
 * WHY THIS MODULE EXISTS (D-065). Plaid's cursor is a forward-only watermark
 * per Item: once `next_cursor` is stored, the window it covered is never
 * offered again. Plaid's own reference
 * (https://plaid.com/docs/api/products/transactions/, read 2026-08-09)
 * accumulates `added`/`modified`/`removed` across the whole `has_more`
 * pagination loop and only then does its documented "Persist cursor and
 * updated data" step, and it documents no atomicity of its own: a failed
 * paginated update must be restarted from the cursor the update began with.
 * So the ordering is the integrator's responsibility, and writing the cursor
 * BEFORE the rows it covers turns any failure in between into permanent data
 * loss. The transaction sync route did this correctly; the budget-analysis
 * path did the exact opposite, without a transaction. Both now go through
 * here so the ordering cannot diverge again:
 *
 *   1. rows first (added, then modified, then removed)
 *   2. cursor LAST
 *   3. all of it inside ONE transaction, so any failure rolls back to the
 *      previous cursor and the same window is re-read on the next sync.
 *
 * Re-reading a window is safe by construction: the INSERT is
 * `ON CONFLICT DO NOTHING`, and the UPDATE/DELETE are keyed by
 * `plaid_transaction_id`, so a replay converges on the same rows.
 *
 * THE BATCH MUST COVER THE WHOLE ITEM. The cursor advances for the Item, not
 * for the accounts a particular request cared about, so anything a caller
 * filters OUT of the batch is filtered out forever. Callers therefore build
 * the batch from every `plaid_accounts` row of the Item (the accounts the
 * user consented to at Link time) and apply their request-scoped filtering
 * only to their OWN view of the result: response payloads, per-account
 * summaries, prompt input. Reads are already account-scoped everywhere
 * (`getSyncedTransactionsByAccountIds*`), so storing the Item's full window
 * exposes nothing extra; it only stops the next request from finding a hole.
 */
import { transaction } from '../db/config';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { createPlaidSyncRepository } from '../repositories/plaid-sync.repository';
import {
  TransactionNormalizer,
  type NormalizedTransactionWithAccount,
  type PlaidCounterparty,
} from '../services/TransactionNormalizer';

/**
 * A row as `plaid_synced_transactions` stores it (amount in minor units),
 * including the identity fields migration 156 added. Every row written
 * through here is stored with `identity_captured = true`.
 */
export type PlaidSyncStorageRow = NormalizedTransactionWithAccount;

/** The storage-side shape of one Item's sync window. */
export interface PlaidSyncRows {
  added: PlaidSyncStorageRow[];
  modified: PlaidSyncStorageRow[];
  removed: string[];
}

/** One Item's sync window plus the cursor that window ends at. */
export interface PlaidSyncBatch extends PlaidSyncRows {
  /** Our internal `plaid_items.id`. */
  itemId: string;
  /** The cursor stored before this sync ran (null on a first sync). */
  previousCursor: string | null;
  /** `next_cursor` from the final page of this sync. */
  nextCursor: string;
}

/** The subset of Plaid's sync result this module consumes. */
export interface PlaidSyncResultInput {
  added: Array<{
    transactionId: string;
    accountId: string;
    date: string;
    name: string;
    merchantName: string | null;
    amount: number;
    isoCurrencyCode: string | null;
    pending: boolean;
    personalFinanceCategory?: { primary: string };
    counterparties: PlaidCounterparty[];
    paymentPayee: string | null;
    paymentPayer: string | null;
  }>;
  modified: PlaidSyncResultInput['added'];
  removed: Array<{ transactionId: string }>;
}

/**
 * Test seam (the established deps-holder pattern): call-time wrappers so a
 * `mock.module` live-binding rewire is still honoured, and so unit tests can
 * observe write ORDER without a database.
 */
export const plaidSyncPersistenceDeps = {
  transaction: ((fn) => transaction(fn)) as typeof transaction,
  createPlaidRepository: ((tx) =>
    createPlaidRepository(tx)) as typeof createPlaidRepository,
  createPlaidSyncRepository: ((tx) =>
    createPlaidSyncRepository(tx)) as typeof createPlaidSyncRepository,
};

/**
 * Turn a Plaid sync result into the rows we store.
 *
 * `plaidAccountIdToDbId` maps Plaid's `account_id` to our `plaid_accounts.id`
 * and MUST contain every account of the Item (see the module docblock).
 * Pending transactions are skipped: they are not final, and Plaid re-sends
 * them as `modified` once they post. Transactions for an account we do not
 * have a row for are skipped because there is nothing to attach them to; that
 * is a genuine gap in `plaid_accounts`, not a request-scoped filter, and it is
 * reported so the caller can log it.
 *
 * `removed` carries transaction ids only (Plaid does not say which account a
 * removed transaction belonged to), and the DELETE is user-scoped, so the ids
 * pass through unfiltered.
 */
export async function normalizePlaidSyncResult(
  syncResult: PlaidSyncResultInput,
  plaidAccountIdToDbId: ReadonlyMap<string, string>,
): Promise<PlaidSyncRows & { unknownAccountCount: number }> {
  let unknownAccountCount = 0;

  const normalizeAll = async (
    transactions: PlaidSyncResultInput['added'],
  ): Promise<PlaidSyncStorageRow[]> => {
    const rows: PlaidSyncStorageRow[] = [];
    for (const tx of transactions) {
      if (tx.pending) continue;
      const dbAccountId = plaidAccountIdToDbId.get(tx.accountId);
      if (!dbAccountId) {
        unknownAccountCount++;
        continue;
      }
      const normalized = await TransactionNormalizer.normalizePlaidTransaction(
        {
          transaction_id: tx.transactionId,
          account_id: tx.accountId,
          date: tx.date,
          name: tx.name,
          merchant_name: tx.merchantName,
          amount: tx.amount,
          iso_currency_code: tx.isoCurrencyCode,
          pending: tx.pending,
          personal_finance_category: tx.personalFinanceCategory,
          counterparties: tx.counterparties,
          payment_meta: { payee: tx.paymentPayee, payer: tx.paymentPayer },
        },
        tx.isoCurrencyCode || 'USD',
      );
      rows.push({ ...normalized, plaidAccountId: dbAccountId });
    }
    return rows;
  };

  const added = await normalizeAll(syncResult.added);
  const modified = await normalizeAll(syncResult.modified);

  return {
    added,
    modified,
    removed: syncResult.removed.map((r) => r.transactionId),
    unknownAccountCount,
  };
}

/** True when a batch would write nothing: no rows and the cursor stands still. */
export function isEmptyPlaidSyncBatch(batch: PlaidSyncBatch): boolean {
  return (
    batch.added.length === 0 &&
    batch.modified.length === 0 &&
    batch.removed.length === 0 &&
    batch.nextCursor === batch.previousCursor
  );
}

/**
 * Persist one or more Items' sync windows and advance their cursors, storage
 * first and cursors last, in a single transaction.
 *
 * Callers pass several batches when one request synced several Items: they
 * commit together, so a failure on the second Item also rolls back the first
 * and both windows are re-read. Batches that would write nothing are dropped,
 * and an all-empty call opens no transaction at all.
 */
export async function persistPlaidSyncBatches(
  pgUserId: string,
  batches: PlaidSyncBatch[],
): Promise<void> {
  const pending = batches.filter((batch) => !isEmptyPlaidSyncBatch(batch));
  if (pending.length === 0) return;

  await plaidSyncPersistenceDeps.transaction(async (txClient) => {
    const plaidRepo = plaidSyncPersistenceDeps.createPlaidRepository(txClient);
    const syncRepo =
      plaidSyncPersistenceDeps.createPlaidSyncRepository(txClient);

    // Rows first. Every one of these is a no-op on an empty array.
    for (const batch of pending) {
      await syncRepo.storeSyncedTransactions(pgUserId, batch.added);
      await syncRepo.updateSyncedTransactions(pgUserId, batch.modified);
      await syncRepo.removeSyncedTransactions(pgUserId, batch.removed);
    }

    // Cursors LAST, once every row this window covers is written. A crash
    // before this point leaves the previous cursor in place and the window
    // is re-read; a crash after it is impossible without the rows.
    for (const batch of pending) {
      if (batch.nextCursor === batch.previousCursor) continue;
      await plaidRepo.updateItemCursor(
        pgUserId,
        batch.itemId,
        batch.nextCursor,
      );
    }
  });
}
