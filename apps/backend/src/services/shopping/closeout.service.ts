/**
 * Receipt close-out (shopping-list + recipes plan, section 7.2, Phase 3) - the
 * post-shop reconciliation direction: when a scanned receipt finishes parsing,
 * auto-check the matching open items on the budget's single active list and
 * record what was paid. SUGGESTED + reversible (the user can uncheck), and it
 * follows D15 (idempotent, version-stamped SSE so every viewer reconciles).
 *
 * Conservative by design:
 *   - Targets the budget's single non-archived list. If zero or more than one
 *     qualifies, it does nothing (never fan out, never guess which list).
 *   - Matches by product_canonical within taxonomy_version, then exact name
 *     (closeout.compute). A non-grocery receipt simply produces no matches.
 *   - Idempotent: re-parsing the same receipt never re-checks (the repo skips an
 *     item already closed out by this receipt, even one the user has unchecked).
 *
 * The actual price feeds personal price history automatically (the receipt's
 * line items ARE that history); we additionally store the estimate-at-close-out
 * so the detail payload can show "planned vs paid".
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import { createShoppingListRepository } from '../../repositories/shopping-list.repository';
import { resolvePrices } from './item-set.service';
import { effectivePrice } from '../receipt-insights.compute';
import {
  matchReceiptLinesToItems,
  type CloseoutLine,
  type CloseoutItem,
} from './closeout.compute';

type Sql = postgres.Sql | postgres.TransactionSql;

export interface CloseoutResult {
  applied: boolean;
  listId?: string;
  matchedCount: number;
}

interface LineRow {
  product_canonical: string | null;
  taxonomy_version: number;
  name_normalized: string | null;
  unit_price: number | null;
  total_price: number;
  quantity: string | number | null;
}

/**
 * Close out a budget's active list against a freshly parsed receipt. Returns
 * what happened (for logging). Safe to call fire-and-forget.
 */
export async function closeoutShoppingListForReceipt(opts: {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  firebaseUid?: string;
  correlationId?: string;
  sql?: Sql;
}): Promise<CloseoutResult> {
  const sql = opts.sql ?? defaultSql;
  const repo = createShoppingListRepository({
    firebaseUid: opts.firebaseUid,
    correlationId: opts.correlationId,
  });

  // 1. The budget's single active (non-archived) list, else do nothing.
  const lists = await repo.getLists(opts.pgUserId, opts.budgetId, false);
  if (lists.length !== 1) return { applied: false, matchedCount: 0 };
  const list = lists[0];

  // 2. The receipt's real product lines (discounts/non-product excluded).
  const lineRows = await sql<LineRow[]>`
    SELECT rli.product_canonical, rli.taxonomy_version, rli.name_normalized,
           rli.unit_price, rli.total_price, rli.quantity
    FROM receipt_line_items rli
    INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
    WHERE rli.receipt_id = ${opts.receiptId}::uuid
      AND rli.budget_id = ${opts.budgetId}::uuid
      AND ba.shared_with_user_id = ${opts.pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND rli.is_discount = false
  `;
  if (lineRows.length === 0)
    return { applied: false, listId: list.id, matchedCount: 0 };

  // 3. The list's OPEN (unchecked) items.
  const openItems = (
    await repo.getItems(opts.pgUserId, opts.budgetId, list.id)
  ).filter((i) => !i.chk);
  if (openItems.length === 0)
    return { applied: false, listId: list.id, matchedCount: 0 };

  // 4. Match lines -> open items (canonical within version, then exact name).
  const lines: CloseoutLine[] = lineRows.map((r) => ({
    prod: r.product_canonical,
    taxonomyVer: r.taxonomy_version,
    name: r.name_normalized,
    effPrice: effectivePrice({
      unitPrice: r.unit_price,
      total: Number(r.total_price),
      qty: r.quantity == null ? null : Number(r.quantity),
    }),
  }));
  const items: CloseoutItem[] = openItems.map((i) => ({
    id: i.id,
    prod: i.prod ?? null,
    taxonomyVer: i.taxonomyVer,
    nm: i.nm,
  }));
  const matched = matchReceiptLinesToItems(lines, items);
  if (matched.length === 0)
    return { applied: false, listId: list.id, matchedCount: 0 };

  // 5. Resolve each matched item's estimate (planned) for the planned-vs-actual
  //    summary, in the holder's context.
  const matchedItems = matched.map(
    (m) => openItems.find((i) => i.id === m.itemId)!,
  );
  const { prices } = await resolvePrices(
    matchedItems.map((i) => ({
      prod: i.prod ?? null,
      qty: i.qty,
      unit: i.unit ?? null,
      manualUnitPrice: i.manPrice ?? null,
    })),
    { pgUserId: opts.pgUserId, budgetId: opts.budgetId, sql },
    'purchase',
  );

  const withPlanned = matched.map((m, idx) => ({
    itemId: m.itemId,
    actualUnitPrice: m.actualUnitPrice,
    plannedUnitPrice: prices[idx]?.estUnitPrice ?? null,
  }));

  // 6. Apply (idempotent; version-stamped SSE per item).
  const checked = await repo.closeOutMatchedItems(
    opts.pgUserId,
    opts.budgetId,
    list.id,
    opts.receiptId,
    withPlanned,
  );

  return { applied: checked > 0, listId: list.id, matchedCount: checked };
}
