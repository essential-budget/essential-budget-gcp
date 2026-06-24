/**
 * Lowest-price-seen push (receipt Plan 2, 2.0c, decision 5). When a freshly
 * scanned product beats the lowest effective price the budget has ever seen for
 * it, the scanner gets an opt-in retention push ("Milk just hit the lowest price
 * you've seen"). Called fire-and-forget from the parse worker for interactive
 * (non-backfill) scans only; the ~2/month cadence cap lives in the notification
 * creator. Never throws.
 *
 * Eligibility matches the insights engine (parse_status='C', not-needs-review,
 * non-discount, non-null product). Effective price precedence is the shared
 * `effectivePrice`; the historical minimum is computed in SQL with the same
 * precedence so the two never disagree.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { effectivePrice } from './receipt-insights.compute';
import {
  pickNewLow,
  type NewLowCandidate,
} from './receipt-price-watch.compute';
import { createNotificationRepository } from '../repositories/notification.repository';

interface NewLineRow {
  prod: string;
  name: string | null;
  unit_price: number | null;
  total_price: number | string;
  quantity: number | string | null;
}
interface MinRow {
  prod: string;
  min_price: number;
}
interface MetaRow {
  merchant_raw: string | null;
  merchant_normalized: string | null;
  currency: string;
}

/**
 * Detect whether a just-completed receipt set a new personal low, and if so
 * create the (rate-limited) price-low notification for the scanner. Returns
 * whether a notification was created. Fire-and-forget: swallows all errors.
 */
export async function detectAndNotifyReceiptLow(
  pgUserId: string,
  budgetId: string,
  receiptId: string,
  firebaseUid: string,
  sql: postgres.Sql = defaultSql,
): Promise<{ notified: boolean; reason?: string }> {
  try {
    // The new receipt's eligible lines; keep the cheapest per product.
    // row-security-ignore: budget-scoped system context (parse worker already
    // authorized this scanner for this budget at upload).
    const newLines = await sql<NewLineRow[]>`
      SELECT product_canonical AS prod, name_normalized AS name,
             unit_price, total_price, quantity
      FROM receipt_line_items
      WHERE receipt_id = ${receiptId}::uuid
        AND is_discount = false
        AND product_canonical IS NOT NULL
    `;
    if (newLines.length === 0) return { notified: false, reason: 'no-lines' };

    const candByProd = new Map<string, NewLowCandidate>();
    for (const row of newLines) {
      const price = effectivePrice({
        unitPrice: row.unit_price,
        total: Number(row.total_price),
        qty: row.quantity == null ? null : Number(row.quantity),
      });
      if (price <= 0) continue;
      const existing = candByProd.get(row.prod);
      if (!existing || price < existing.price) {
        candByProd.set(row.prod, {
          prod: row.prod,
          name: row.name ?? row.prod,
          price,
        });
      }
    }
    if (candByProd.size === 0) return { notified: false, reason: 'no-priced' };
    const products = [...candByProd.keys()];

    // Historical min effective price per product, EXCLUDING this receipt. The
    // CASE mirrors `effectivePrice` (unit_price, else total/qty, else total).
    // row-security-ignore: budget-scoped system context (see above).
    const mins = await sql<MinRow[]>`
      SELECT rli.product_canonical AS prod,
             MIN(CASE
               WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0 THEN rli.unit_price
               WHEN rli.quantity IS NOT NULL AND rli.quantity > 0 THEN round(rli.total_price / rli.quantity)
               ELSE rli.total_price
             END)::int AS min_price
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND rli.is_discount = false
        AND rli.product_canonical IS NOT NULL
        AND rli.receipt_id != ${receiptId}::uuid
        AND rli.product_canonical = ANY(${products})
      GROUP BY rli.product_canonical
    `;
    const historicalMin = new Map(
      mins.map((m) => [m.prod, Number(m.min_price)]),
    );

    const low = pickNewLow([...candByProd.values()], historicalMin);
    if (!low) return { notified: false, reason: 'no-new-low' };

    // row-security-ignore: budget-scoped system context (see above).
    const [meta] = await sql<MetaRow[]>`
      SELECT merchant_raw, merchant_normalized, currency
      FROM receipts WHERE id = ${receiptId}::uuid
    `;
    const store =
      (meta?.merchant_raw ?? meta?.merchant_normalized ?? '').trim() ||
      undefined;

    const notified =
      await createNotificationRepository().createReceiptPriceLowNotification(
        pgUserId,
        {
          budgetId,
          product: low.prod,
          productName: low.name,
          priceCents: low.price,
          currency: meta?.currency ?? 'USD',
          ...(store ? { store } : {}),
        },
        firebaseUid,
      );
    return { notified };
  } catch (error) {
    console.error('[ReceiptPriceWatch] detection failed (non-fatal):', error);
    return { notified: false, reason: 'error' };
  }
}
