/**
 * Community price contribution job (receipt Plan 2, phase 2.5; incremental
 * model, migration 086; basis-normalized facts, migration 108).
 *
 * Drains the `shared_price_contribution_queue` outbox instead of rebuilding the
 * whole pool every run, so its work scales with CHANGED receipts. Triggers on
 * `receipts` enqueue a receipt_id when its contribution eligibility could have
 * changed (gated on the scanner currently sharing) or when it is deleted.
 *
 * Per queued receipt:
 *   - op 'D': delete that receipt's facts by `receipt_key` (HMAC of the receipt
 *     id). A no-op when no facts exist (e.g. a non-sharer's deleted receipt).
 *   - op 'U': delete-by-receipt-key, then re-insert the receipt's currently
 *     eligible line-item facts. If the receipt is no longer eligible or the
 *     scanner stopped sharing, the insert selects zero rows, so the net effect
 *     is a delete.
 *
 * Fact normalization (reports rebuild, migration 108): a fact's price is the
 * rate per CANONICAL unit (fractional cents) keyed by the canonical class
 * token ('oz'/'floz'/'ea'), computed by the same shared `receiptUnits` module
 * the reports engine uses. Lines with no recognized unit (package basis) are
 * NOT contributed: per-package prices across unknown pack sizes are not
 * comparable, and pooling them was a root cause of invalid community numbers.
 * City/postal are normalized at write time (title-cased city, 5-digit ZIP) to
 * match the read side's `us_zip_codes` resolution, so cells stop fragmenting
 * on the parser's casing.
 *
 * Privacy + integrity rules (unchanged):
 *   - NO user FK is written; only the one-way salted `contributor_key` and
 *     `receipt_key`. The facts table is read solely by the rollup job.
 *   - EXCLUDED entirely: user-corrected / user-entered receipts, duplicates,
 *     refund/adjustment receipts (`adjusts_receipt_id`), restored/imported
 *     receipts (`contribution_exempt`), and anything not completed, reviewed,
 *     dated, geo-placeable, canonical, or priced. Attribution is the SCANNER.
 *   - NEW (barcode identity C.4, R14/B10): a line may contribute only when its
 *     `size_provenance` says a MACHINE read its measure. See
 *     `CONTRIBUTABLE_SIZE_PROVENANCES` below.
 *   - No photograph reaches the pool by construction: this job selects no image
 *     column, `receipt_line_items` holds none, `receipt_product_records` (which
 *     holds the photo path) is not joined here, and `shared_price_facts` has no
 *     column that could hold one (B7).
 *
 * Opt-out does NOT delete a user's facts (they freeze); erasure happens at
 * account deletion and via the weekly backstop sweep.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import type { receipt_fact_provenance } from '../db/types.generated';
import {
  contributorKey,
  receiptKey,
  resolveContributorSecret,
} from '../services/community-contributor-key';
import { priceReceiptLine } from '@my-eb-app/shared';

/**
 * The only origins of a line's measure that may normalize a shared fact
 * (migration 140, R14, decision B10).
 *
 * The size is what NORMALIZES a contribution: since migration 108 a fact's
 * price is the rate per canonical unit, derived by `priceReceiptLine` from the
 * line's `quantity` and `unit`. So the size is the one private input that can
 * silently rescale a published number, and B10 says only a value a machine read
 * may ever leave a budget.
 *
 *   - `camera_read` - read off the product's own packaging. B10's positive case.
 *   - `model_guessed` - read off the photograph of the RECEIPT, which is what
 *     every line in the pool is made of today and what the product-provenance
 *     view already calls it in as many words ("Read off the receipt photo").
 *
 * And what is refused, each for its own reason:
 *
 *   - `typed` - a person entered it. R14 in one word.
 *   - `remembered` - carried over from a record that already held it, so its
 *     real origin is whatever that record's was. A remembered value laundered
 *     from a typed one is the case this list exists to stop, and the memory
 *     cannot be interrogated from here.
 *   - `decoder_verified` - a decoder reads a KEY, never a package size (B1);
 *     migration 140 refuses it in a CHECK constraint as well.
 *
 * An ALLOW list rather than a deny list, deliberately and in the same direction
 * as `NON_SHARED_LINE_COLUMNS` in `receipt-shared-data-diff.ts`: a sixth origin
 * added to `receipt_fact_provenance` later contributes NOTHING until somebody
 * argues it onto this list. The wrong answer costs a line its contribution; it
 * never publishes a value nobody vouched for.
 */
export const CONTRIBUTABLE_SIZE_PROVENANCES: readonly receipt_fact_provenance[] =
  ['camera_read', 'model_guessed'];

const BATCH_SIZE = 200;
/** Wall-clock budget; the run reports hasMore=true when exceeded. */
const TIME_BUDGET_MS = 120_000;

export interface ContributionResult {
  processed: number;
  factsInserted: number;
  factsDeleted: number;
  failed: number;
  hasMore: boolean;
  [key: string]: unknown;
}

export interface ContributionJobDeps {
  sql: Sql;
  /** HMAC secret resolver (injectable for deterministic tests). */
  secret: string;
  now: () => Date;
}

function defaultDeps(): ContributionJobDeps {
  return {
    sql: defaultSql,
    secret: resolveContributorSecret(),
    now: () => new Date(),
  };
}

/** Title-case a parser-emitted city so it matches the `us_zip_codes`
 * preferred-city casing the read side resolves ('SACRAMENTO' -> 'Sacramento',
 * 'elk grove' -> 'Elk Grove'). */
export function normalizeCityForPool(city: string | null): string | null {
  if (!city) return null;
  const trimmed = city.trim();
  if (!trimmed) return null;
  return trimmed
    .toLowerCase()
    .replace(/(^|[\s\-'])([a-z])/g, (_, sep: string, ch: string) => {
      return sep + ch.toUpperCase();
    });
}

/** First 5 digits of a US ZIP ('95814-1234' -> '95814'); null when it does
 * not contain a 5-digit prefix. */
export function normalizePostalForPool(postal: string | null): string | null {
  if (!postal) return null;
  const m = postal.trim().match(/^(\d{5})/);
  return m ? m[1] : null;
}

/** Canonical class token for a priced measure line. */
function canonicalToken(
  unitClass: 'weight' | 'volume' | 'count',
): 'oz' | 'floz' | 'ea' {
  return unitClass === 'weight' ? 'oz' : unitClass === 'volume' ? 'floz' : 'ea';
}

interface EligibleReceiptRow {
  created_by_user_id: string | null;
  currency: string;
  week: string; // 'YYYY-MM-DD' Monday
  country: string;
  state: string | null;
  city: string | null;
  postal: string | null;
}

interface EligibleLineRow {
  product_canonical: string;
  taxonomy_version: number;
  quantity: number | string | null;
  unit: string | null;
  unit_price: number | string | null;
  total_price: number | string;
}

/**
 * Apply an 'U' (upsert/re-evaluate) for one receipt: delete its facts by
 * receipt_key, then re-insert its currently eligible lines under the
 * basis-normalized form. The delete + insert + queue-row delete all commit
 * together, or none do. Returns rows changed.
 */
async function processUpsert(
  sql: Sql,
  receiptId: string,
  secret: string,
): Promise<{ inserted: number; deleted: number }> {
  const rk = receiptKey(receiptId, secret);
  return sql.begin(async (tx) => {
    // Receipt-level eligibility, sharing gate, and geo (state normalized in
    // SQL via fn_normalize_us_state; city/postal normalized in TS below).
    // row-security-ignore: Cron job - scoped to the single queued receipt;
    // gated on the scanner currently sharing.
    const [r] = await tx<[EligibleReceiptRow | undefined]>`
      SELECT r.created_by_user_id, r.currency,
             to_char(date_trunc('week', r.receipt_date), 'YYYY-MM-DD') AS week,
             r.store_country AS country,
             fn_normalize_us_state(r.store_state) AS state,
             r.store_city AS city,
             r.store_postal AS postal
      FROM receipts r
      WHERE r.id = ${receiptId}::uuid
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.user_corrected = false
        AND r.duplicate_of_receipt_id IS NULL
        AND r.adjusts_receipt_id IS NULL
        AND r.contribution_exempt = false
        AND r.receipt_date IS NOT NULL
        AND r.store_country IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM receipt_share_settings s
          WHERE s.user_id = r.created_by_user_id AND s.enabled
        )
    `;
    // row-security-ignore: Cron job - facts carry no user FK; scoped to the
    // single receipt via the one-way receipt_key.
    const deleted = await tx`
      DELETE FROM shared_price_facts WHERE receipt_key = ${rk} RETURNING id
    `;

    let inserted = 0;
    if (r?.created_by_user_id) {
      // row-security-ignore: Cron job - this scanner's eligible lines only.
      //
      // The size predicate is the line-local half of B10, and it is applied
      // HERE rather than after the read so an ineligible measure never enters
      // this process at all. It only ever narrows: `receipts.user_corrected`
      // still withdraws a whole receipt whose save touched anything the pool
      // reads, and nothing below sources a size from anywhere but the line.
      const lines = await tx<EligibleLineRow[]>`
        SELECT product_canonical, taxonomy_version, quantity, unit,
               unit_price, total_price
        FROM receipt_line_items
        WHERE receipt_id = ${receiptId}::uuid
          AND product_canonical IS NOT NULL
          AND product_canonical <> 'other'
          AND is_discount = false
          AND size_provenance = ANY(${[
            ...CONTRIBUTABLE_SIZE_PROVENANCES,
          ]}::receipt_fact_provenance[])
      `;
      const ck = contributorKey(r.created_by_user_id, secret);
      const city = normalizeCityForPool(r.city);
      const postal = normalizePostalForPool(r.postal);
      const facts: Array<{
        contributor_key: string;
        receipt_key: string;
        product_canonical: string;
        taxonomy_version: number;
        unit: string;
        unit_price: number;
        currency: string;
        week: string;
        country: string;
        state: string | null;
        city: string | null;
        postal: string | null;
      }> = [];
      for (const line of lines) {
        const pricing = priceReceiptLine({
          qty: line.quantity == null ? null : Number(line.quantity),
          unit: line.unit,
          unitPriceCents:
            line.unit_price == null ? null : Number(line.unit_price),
          totalCents: Number(line.total_price),
        });
        // Measure basis only: package-priced lines are not comparable.
        if (!pricing || pricing.basis.kind !== 'measure' || pricing.rate <= 0) {
          continue;
        }
        facts.push({
          contributor_key: ck,
          receipt_key: rk,
          product_canonical: line.product_canonical,
          taxonomy_version: line.taxonomy_version,
          unit: canonicalToken(pricing.basis.unitClass),
          unit_price: Math.round(pricing.rate * 10000) / 10000,
          currency: r.currency,
          week: r.week,
          country: r.country,
          state: r.state,
          city,
          postal,
        });
      }
      if (facts.length > 0) {
        // row-security-ignore: Cron job - basis-normalized facts, no user FK.
        const ins = await tx`
          INSERT INTO shared_price_facts ${tx(facts)} RETURNING id
        `;
        inserted = ins.length;
      }
    }
    await tx`
      DELETE FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
    `;
    return { inserted, deleted: deleted.length };
  });
}

/** Apply a 'D' (delete) for one receipt: drop its facts by receipt_key. */
async function processDelete(
  sql: Sql,
  receiptId: string,
  secret: string,
): Promise<number> {
  const rk = receiptKey(receiptId, secret);
  return sql.begin(async (tx) => {
    // row-security-ignore: Cron job - keyed only by the one-way receipt_key.
    const deleted = await tx`
      DELETE FROM shared_price_facts WHERE receipt_key = ${rk} RETURNING id
    `;
    await tx`
      DELETE FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
    `;
    return deleted.length;
  });
}

export async function runReceiptContributionJob(
  deps: ContributionJobDeps = defaultDeps(),
): Promise<ContributionResult> {
  const startedAt = deps.now().getTime();
  const result: ContributionResult = {
    processed: 0,
    factsInserted: 0,
    factsDeleted: 0,
    failed: 0,
    hasMore: false,
  };

  // Per-run skip set: a receipt that errors stays in the queue (retried next
  // run) but is excluded from re-selection this run, so a single poison row
  // cannot stall the FIFO head within a run.
  const failed: string[] = [];

  for (;;) {
    if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
      result.hasMore = true;
      break;
    }

    // row-security-ignore: Cron job - drains the outbox in FIFO batches,
    // protected by CRON_AUTH_TOKEN middleware.
    const batch = await deps.sql<{ receipt_id: string; op: string }[]>`
      SELECT receipt_id, op
      FROM shared_price_contribution_queue
      WHERE receipt_id <> ALL(${failed}::uuid[])
      ORDER BY enqueued_at
      LIMIT ${BATCH_SIZE}
    `;
    if (batch.length === 0) break;

    for (const row of batch) {
      if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
        result.hasMore = true;
        break;
      }
      try {
        if (row.op === 'D') {
          result.factsDeleted += await processDelete(
            deps.sql,
            row.receipt_id,
            deps.secret,
          );
        } else {
          const { inserted, deleted } = await processUpsert(
            deps.sql,
            row.receipt_id,
            deps.secret,
          );
          result.factsInserted += inserted;
          result.factsDeleted += deleted;
        }
        result.processed++;
      } catch (error) {
        result.failed++;
        failed.push(row.receipt_id);
        console.error('[ReceiptContribution] Failed for receipt:', {
          receiptId: row.receipt_id,
          op: row.op,
          error,
        });
      }
    }
    if (result.hasMore) break;
  }

  return result;
}
