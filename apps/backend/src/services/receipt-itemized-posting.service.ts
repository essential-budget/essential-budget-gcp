/**
 * Receipt-driven itemized posting (product-budget-item-mapping + tracked-posting
 * plan, section 5.2, Step 3) - the post-shop "actuals" direction that closes the
 * receipt -> budget loop.
 *
 * After a receipt parses, each real product line resolves to a budget Item via
 * the remembered rule (product_budget_mappings). Lines are grouped by Item, and
 * for each Item with `track_actuals` on, the group's total posts as ONE
 * transaction toward the Item's OPEN event for the receipt's period, feeding the
 * existing accumulate-then-resolve engine (`AtomicOperations.bulkResolveTransactions`:
 * the transaction accumulates and the event resolves only when sum >= budgeted).
 *
 * Server-side and fire-and-forget. The OPEN event is resolved with the SHARED
 * `ItemEventCalculator` (the same occurrence math the planner uses, consumed
 * as-is like bill-due-digest), so there is no duplicated scheduling logic: we
 * compute the budget's events and pick the open ('S') event whose tracking
 * period contains the receipt date.
 *
 * Idempotent: a deterministic hash(receiptId, itemId) makes a re-parse a no-op
 * (the engine's transaction_hashes guard skips it). Posts only for tracking
 * Items; a non-tracking mapping posts nothing (forecast/info only, M6). Posted
 * rows carry source='manual' + receipt_id (the provenance/reversal key).
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { calculateItemEvents, EntityHasher } from '@my-eb-app/shared';
import type { Item } from '@my-eb-app/shared/types/budget-tracker';
import { createProductMappingRepository } from '../repositories/product-mapping.repository';
import { createItemRepository } from '../repositories/item.repository';
import { createItemEventChangeRepository } from '../repositories/item-event-change.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';
import { atomicOperations } from './AtomicOperations';

type Sql = postgres.Sql | postgres.TransactionSql;

export interface ReceiptPostingResult {
  posted: boolean;
  itemsPosted: number; // tracking Items this receipt posted a transaction for
  resolvedCount: number; // events that filled (sum reached budgeted) this run
}

const EMPTY: ReceiptPostingResult = {
  posted: false,
  itemsPosted: 0,
  resolvedCount: 0,
};

interface PostingLineRow {
  product_canonical: string;
  taxonomy_version: number;
  total_price: number;
}

interface ReceiptHeaderRow {
  receipt_date_iso: string | null;
  merchant_raw: string | null;
}

/** Receipts are dated at or before today, so a short forward horizon plus the
 * calculator's from-schedule-start backfill always covers the receipt's period. */
const FORECAST_MONTHS = 2;

/**
 * Post a freshly parsed receipt's actuals against the mapped tracking Items.
 * Returns what happened (for logging). Safe to call fire-and-forget.
 */
export async function postReceiptToTrackedItems(opts: {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  firebaseUid?: string;
  correlationId?: string;
  sql?: Sql;
}): Promise<ReceiptPostingResult> {
  const sql = opts.sql ?? defaultSql;
  const { pgUserId, budgetId, receiptId } = opts;

  // 1. Receipt header (RLS-checked). A date is required to resolve which period
  //    the spend fills; read it as text to avoid any Date timezone shift.
  const [header] = await sql<ReceiptHeaderRow[]>`
    SELECT to_char(r.receipt_date, 'YYYY-MM-DD') AS receipt_date_iso, r.merchant_raw
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    WHERE r.id = ${receiptId}::uuid AND r.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;
  if (!header?.receipt_date_iso) return EMPTY;
  const receiptDateIso = header.receipt_date_iso;
  const description = header.merchant_raw ?? 'Receipt';

  // 2. Real product lines (discounts excluded) that carry a canonical key.
  const lineRows = await sql<PostingLineRow[]>`
    SELECT rli.product_canonical, rli.taxonomy_version, rli.total_price
    FROM receipt_line_items rli
    INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
    WHERE rli.receipt_id = ${receiptId}::uuid AND rli.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND rli.is_discount = false
      AND rli.product_canonical IS NOT NULL
  `;
  if (lineRows.length === 0) return EMPTY;

  // 3. Resolve canonicals -> mapped Items via the remembered rule, then sum each
  //    Item's line totals (cents). Match by product within its taxonomy version.
  const canonicals = [...new Set(lineRows.map((l) => l.product_canonical))];
  const mappings = await createProductMappingRepository().resolveForCanonicals(
    pgUserId,
    budgetId,
    canonicals,
  );
  const ruleFor = new Map(
    mappings.map((m) => [`${m.taxonomyVer}:${m.prod}`, m.itemId]),
  );
  const totalByItem = new Map<string, number>();
  for (const line of lineRows) {
    const itemId = ruleFor.get(
      `${line.taxonomy_version}:${line.product_canonical}`,
    );
    if (!itemId) continue; // unmapped product -> nothing to post
    totalByItem.set(
      itemId,
      (totalByItem.get(itemId) ?? 0) + Number(line.total_price),
    );
  }
  if (totalByItem.size === 0) return EMPTY;

  // 4. Compute the budget's events server-side (shared calculator) so we can pick
  //    each tracking Item's OPEN event for the receipt's period.
  const [itemsRaw, changes, accounts, categories] = await Promise.all([
    createItemRepository().findByBudgetId(pgUserId, budgetId),
    createItemEventChangeRepository().findByBudgetId(pgUserId, budgetId),
    createAccountRepository().findByBudgetId(pgUserId, budgetId),
    createCategoryRepository().findByBudgetId(pgUserId, budgetId),
  ]);
  // transformToFrontend can drop invalid rows to null; the calculator needs Items.
  const items = itemsRaw.filter((i): i is Item => i != null);
  const events = calculateItemEvents({
    items,
    changes,
    accounts,
    categories,
    forecastMonths: FORECAST_MONTHS,
  });

  // 5. One match per tracking Item that has an open event covering the receipt
  //    date. Non-tracking Items (M6) and Items whose period is already resolved
  //    or absent post nothing.
  const matches: Parameters<
    typeof atomicOperations.bulkResolveTransactions
  >[2] = [];
  for (const [itemId, totalCents] of totalByItem) {
    const item = items.find((i) => i.id === itemId);
    if (!item?.trk) continue; // mapped but not tracking -> forecast/info only
    const open = events.find(
      (e) =>
        (e.item as Item | undefined)?.id === itemId &&
        e.sts === 'S' &&
        !!e.periodStart &&
        !!e.periodEnd &&
        e.periodStart <= receiptDateIso &&
        receiptDateIso <= e.periodEnd,
    );
    if (!open) continue; // no open event covers this receipt's date
    const hash = (await EntityHasher.hash({ r: receiptId, i: itemId })).slice(
      0,
      16,
    );
    matches.push({
      itemId,
      scheduleId: open.schId,
      eventPos: open.pos,
      eventDueDate: new Date(open.payOn).toISOString().slice(0, 10),
      isTracking: true,
      transaction: {
        amount: totalCents,
        date: receiptDateIso,
        description,
        hash,
        source: 'manual',
        receiptId,
      },
      matchReason: 'receipt-itemized',
      confidence: 1,
    });
  }
  if (matches.length === 0) return EMPTY;

  const result = await atomicOperations.bulkResolveTransactions(
    pgUserId,
    budgetId,
    matches,
    opts.correlationId,
    opts.firebaseUid,
    { skipBalanceImpact: true }, // receipts fill the event, not the balance
  );
  return {
    posted: result.transactionsAddedCount > 0,
    itemsPosted: matches.length,
    resolvedCount: result.resolvedCount,
  };
}
