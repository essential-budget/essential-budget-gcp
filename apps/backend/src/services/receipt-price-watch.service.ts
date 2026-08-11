/**
 * Lowest-price-seen push (receipt Plan 2, 2.0c, decision 5). When a freshly
 * scanned product beats the lowest price the budget has ever seen for it, the
 * scanner gets an opt-in retention push ("Milk just hit the lowest price
 * you've seen"). Called fire-and-forget from the parse worker for interactive
 * (non-backfill) scans only; the ~2/month cadence cap lives in the
 * notification creator. Never throws.
 *
 * Reports-rebuild semantics: a "new low" is decided on the product's TYPED
 * price basis (packages/shared `receiptUnits`), never on the old mixed
 * "effective price". A 2-gallon purchase is the same per-gallon rate as two
 * 1-gallon purchases, and a per-package price is only ever compared with
 * other per-package prices. Eligibility matches the reports engine
 * (completed, reviewed, non-discount, canonical product, not a refund or
 * pending duplicate).
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import {
  priceReceiptLine,
  normalizeReceiptUnit,
  basisKey,
} from '@my-eb-app/shared';
import {
  pickNewLow,
  type NewLowCandidate,
} from './receipt-price-watch.compute';
import { createNotificationRepository } from '../repositories/notification.repository';
import {
  displayNameResolver,
  fetchRememberedNamesByMerchant,
} from './receipt-display-names';
import type { NameableLine } from './receipt-name-memory';

interface LineRow {
  prod: string;
  name: string | null;
  unit_price: number | string | null;
  total_price: number | string;
  quantity: number | string | null;
  unit: string | null;
}
/**
 * A line of the receipt being scanned: the pricing columns plus the identity
 * the name memory resolves on (I.5). Only the CANDIDATE lines carry it - the
 * historical rows below are read for their prices alone and never for a name.
 */
interface CandidateLineRow extends LineRow {
  upc: string | null;
  raw_text: string | null;
}

interface MetaRow {
  merchant_raw: string | null;
  merchant_normalized: string | null;
  currency: string;
}

interface PricedCandidate extends NewLowCandidate {
  /** The line's identity, so the push can name the product the way THIS budget
   * does rather than the way the parser read it (I.5). Resolved only for the
   * winner, so a scan that sets no low costs no extra query. */
  line: NameableLine;
  /** Basis grouping key ('measure:volume', 'package', ...). */
  basis: string;
  /** Cents to SHOW in the push: the per-display-unit rate (measure) or the
   * line total (package). The DECISION uses `price` (canonical rate). */
  displayCents: number;
  /** Display unit label for the push copy ('gal', 'lb'); undefined for a
   * per-package price. */
  unitLabel?: string;
}

function priceLine(row: LineRow): {
  basis: string;
  rate: number;
  displayCents: number;
  unitLabel?: string;
} | null {
  const pricing = priceReceiptLine({
    qty: row.quantity == null ? null : Number(row.quantity),
    unit: row.unit,
    unitPriceCents: row.unit_price == null ? null : Number(row.unit_price),
    totalCents: Number(row.total_price),
  });
  if (!pricing || pricing.rate <= 0) return null;
  if (pricing.basis.kind === 'measure') {
    const nu = normalizeReceiptUnit(row.unit);
    // Show the rate per the printed unit (people think "$2.49/gal"), fall
    // back to the canonical unit when only a unit price was printed.
    const factor = nu?.canonicalPerPrinted ?? 1;
    return {
      basis: basisKey(pricing.basis),
      rate: pricing.rate,
      displayCents: Math.round(pricing.rate * factor),
      unitLabel: nu?.label,
    };
  }
  return {
    basis: basisKey(pricing.basis),
    rate: pricing.rate,
    displayCents: Math.round(pricing.rate),
  };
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
    const newLines = await sql<CandidateLineRow[]>`
      SELECT product_canonical AS prod, name_normalized AS name,
             unit_price, total_price, quantity, unit, upc, raw_text
      FROM receipt_line_items
      WHERE receipt_id = ${receiptId}::uuid
        AND is_discount = false
        AND product_canonical IS NOT NULL
    `;
    if (newLines.length === 0) return { notified: false, reason: 'no-lines' };

    const candByProd = new Map<string, PricedCandidate>();
    for (const row of newLines) {
      const priced = priceLine(row);
      if (!priced) continue;
      const existing = candByProd.get(row.prod);
      if (!existing || priced.rate < existing.price) {
        candByProd.set(row.prod, {
          prod: row.prod,
          name: row.name ?? row.prod,
          line: { upc: row.upc, name: row.name, rawText: row.raw_text },
          price: priced.rate,
          basis: priced.basis,
          displayCents: priced.displayCents,
          ...(priced.unitLabel ? { unitLabel: priced.unitLabel } : {}),
        });
      }
    }
    if (candByProd.size === 0) return { notified: false, reason: 'no-priced' };
    const products = [...candByProd.keys()];

    // Historical lines for those products, EXCLUDING this receipt; priced in
    // TS through the same shared module so the minimum can never be computed
    // on a different basis than the candidate.
    // row-security-ignore: budget-scoped system context (see above).
    const histRows = await sql<LineRow[]>`
      SELECT rli.product_canonical AS prod, rli.name_normalized AS name,
             rli.unit_price, rli.total_price, rli.quantity, rli.unit
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.adjusts_receipt_id IS NULL
        AND r.duplicate_of_receipt_id IS NULL
        AND rli.is_discount = false
        AND rli.receipt_id != ${receiptId}::uuid
        AND rli.product_canonical = ANY(${products})
    `;
    // Minimum per product WITHIN the candidate's basis only.
    const historicalMin = new Map<string, number>();
    for (const row of histRows) {
      const candidate = candByProd.get(row.prod);
      if (!candidate) continue;
      const priced = priceLine(row);
      if (!priced || priced.basis !== candidate.basis) continue;
      const prior = historicalMin.get(row.prod);
      if (prior === undefined || priced.rate < prior) {
        historicalMin.set(row.prod, priced.rate);
      }
    }

    const low = pickNewLow(
      [...candByProd.values()],
      historicalMin,
    ) as PricedCandidate | null;
    if (!low) return { notified: false, reason: 'no-new-low' };

    // row-security-ignore: budget-scoped system context (see above).
    const [meta] = await sql<MetaRow[]>`
      SELECT merchant_raw, merchant_normalized, currency
      FROM receipts WHERE id = ${receiptId}::uuid
    `;
    const store =
      (meta?.merchant_raw ?? meta?.merchant_normalized ?? '').trim() ||
      undefined;

    // Name the product the way THIS budget calls it (I.5, I9): a push that
    // repeats a misread the user already corrected reads as the app ignoring
    // them. Read only now, once a low is actually going out. It moves the LABEL
    // alone - `low.displayCents` and the basis behind it are already decided.
    const productName =
      displayNameResolver(
        await fetchRememberedNamesByMerchant(pgUserId, budgetId, sql),
      )(meta?.merchant_normalized ?? null, low.line) ?? low.name;

    const notified =
      await createNotificationRepository().createReceiptPriceLowNotification(
        pgUserId,
        {
          budgetId,
          product: low.prod,
          productName,
          priceCents: low.displayCents,
          currency: meta?.currency ?? 'USD',
          ...(low.unitLabel ? { unitLabel: low.unitLabel } : {}),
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
