/**
 * A dispatching `sql` stub for the receipt EDIT paths (`updateReceiptFields`
 * and `replaceLineItems`), shared by the unit suites that drive them.
 *
 * Both paths compute a flag the database then stores - `needs_review` from the
 * reconciliation guard, and (since I8 / OD-1) `user_corrected` from whether the
 * save changed anything the community price pool reads. Driving them over a
 * stub is what puts those lines in front of the unit suite that diff coverage
 * reads; the DB behaviour itself is proven in `integration-tests/`.
 *
 * The stub never invents an answer: it echoes the values the method BOUND into
 * the final UPDATE back as the returned row, so a test asserts the flag the
 * code actually computed rather than a canned one.
 */

import type postgres from 'postgres';
import { createReceiptRepository } from '../../receipt.repository';
import type { ReceiptRow } from '../../receipt.repository';

export const PG_USER = '11111111-1111-4111-8111-111111111111';
export const BUDGET = '22222222-2222-4222-8222-222222222222';
export const RECEIPT = '33333333-3333-4333-8333-333333333333';

/** A complete receipt row with the money totals a test wants to reconcile. */
export function makeReceiptRow(over: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    id: RECEIPT,
    budget_id: BUDGET,
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'C',
    parse_error: null,
    merchant_raw: 'Walmart',
    merchant_normalized: 'WALMART',
    store_address_raw: null,
    store_city: null,
    store_state: null,
    store_postal: null,
    store_country: 'US',
    receipt_date: new Date('2026-06-08T12:00:00.000Z'),
    subtotal_amount: null,
    tax_amount: null,
    tip_amount: null,
    total_amount: null,
    currency: 'USD',
    image_path: null,
    thumbnail_path: null,
    image_phash: null,
    image_sha256: null,
    line_item_count: 3,
    parse_model: 'gemini-3.5-flash',
    parse_confidence: 0.5,
    user_corrected: false,
    fingerprint: 'fp-x',
    needs_review: true,
    created_by_user_id: PG_USER,
    image_segment_count: null,
    capture_method: null,
    is_pdf: null,
    upload_batch_id: null,
    duplicate_of_receipt_id: null,
    adjusts_receipt_id: null,
    created_at: new Date(),
    updated_at: new Date(),
    version: 2,
    ...over,
  } as ReceiptRow;
}

/** One stored `receipt_line_items` row as the two `SELECT *` reads see it. */
export type StubStoredLine = Record<string, unknown>;

export interface StubConfig {
  current: ReceiptRow;
  /** Rows the `SELECT total_price, is_discount FROM receipt_line_items` returns. */
  lineRows: Array<{ total_price: number; is_discount: boolean }>;
  /** Stored lines the save's BEFORE read returns (`replaceLineItems`). */
  previousLines?: StubStoredLine[];
  /** Stored lines the save's AFTER read returns (`replaceLineItems`). */
  nextLines?: StubStoredLine[];
  /**
   * Rows the per-budget name memory's READ returns inside the save (I.5).
   *
   * The save resolves the receipt's stored identities through the memory twice
   * over: to tell an untouched line's echoed display name from a typed one, and
   * to tell whether a typed name changed what the screen showed. Default: a
   * budget that has named nothing, which is what every case predating I.5
   * assumed.
   */
  rememberedRows?: Array<{
    upc: string | null;
    merchant: string | null;
    abbreviation: string | null;
    name: string;
  }>;
}

/** One captured statement: its text (whitespace-collapsed) and bound values. */
export interface CapturedStatement {
  text: string;
  values: unknown[];
}

export interface EditSqlStub {
  sql: postgres.TransactionSql;
  /** Whether the reconciliation line-items read ran at all. */
  sawLineItemSelect: () => boolean;
  /**
   * Whether the replace's bulk DELETE ran - the first statement of the save
   * that destroys anything. A guard that refuses a save has to fire BEFORE it.
   */
  sawLineDelete: () => boolean;
  /** The values bound into each name-memory INSERT, in call order. */
  memoryWrites: () => unknown[][];
  /** Each name-memory INSERT with its text, for the two conflict targets. */
  memoryInserts: () => CapturedStatement[];
  /**
   * The statements that take the label key off whatever row holds it before an
   * upsert claims it (the UPDATE that releases it from a coded row, and the
   * DELETE that removes an uncoded one).
   */
  memoryReleases: () => CapturedStatement[];
}

/**
 * Dispatch by query text. The final `UPDATE receipts r ... RETURNING r.*` is
 * the only statement that binds the two flags, in SET-clause order:
 * `user_corrected` then `needs_review` in `replaceLineItems`, and
 * `needs_review` alone in `updateReceiptFields` (which still writes
 * `user_corrected = true` as a SQL literal, unchanged by I8).
 */
export function stubEditSql(cfg: StubConfig): EditSqlStub {
  let selectedLines = false;
  let deletedLines = false;
  let storedLineReads = 0;
  const memoryInserts: CapturedStatement[] = [];
  const memoryReleases: CapturedStatement[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    // The per-budget name memory's write, captured rather than answered: its
    // bound values are what the D1/D2/D3 assertions are about.
    if (/INSERT INTO receipt_product_names/.test(q)) {
      memoryInserts.push({ text: collapse(q), values });
      return Promise.resolve([{ id: `mem-${memoryInserts.length}` }]);
    }
    // The label key can only belong to one product at a time (I1), so the
    // write path releases it from whatever row holds it before claiming it.
    if (/(UPDATE|DELETE FROM) receipt_product_names/.test(q)) {
      memoryReleases.push({ text: collapse(q), values });
      return Promise.resolve([]);
    }
    // The memory READ the save resolves its before-image through (I.5). Matched
    // on the projection, not the table: the release DELETE above also aliases
    // `receipt_product_names rpn`.
    if (/SELECT rpn\.upc/.test(q)) {
      return Promise.resolve(cfg.rememberedRows ?? []);
    }
    if (/needs_review\s*=/.test(q) && /RETURNING r\.\*/.test(q)) {
      const bools = values.filter((v) => typeof v === 'boolean') as boolean[];
      const correctedIsLiteral = /user_corrected\s*=\s*true/.test(q);
      const corrected = correctedIsLiteral ? true : (bools.shift() as boolean);
      const review = bools.shift() as boolean;
      return Promise.resolve([
        makeReceiptRow({
          ...cfg.current,
          user_corrected: corrected,
          needs_review: review,
          version: cfg.current.version + 1,
        }),
      ]);
    }
    // insertLineItems' per-line INSERT ... RETURNING id.
    if (/INSERT INTO receipt_line_items/.test(q))
      return Promise.resolve([{ id: 'li-x' }]);
    // insertLineItems' denormalized-count UPDATE (no needs_review, no RETURNING).
    if (/UPDATE receipts r/.test(q)) return Promise.resolve([]);
    // replaceLineItems' bulk DELETE and per-line UPDATE.
    if (/DELETE FROM receipt_line_items/.test(q)) {
      deletedLines = true;
      return Promise.resolve([]);
    }
    if (/UPDATE receipt_line_items/.test(q)) return Promise.resolve([]);
    // The reconciliation line-items read (checked before the `SELECT *` read
    // below, which its text would otherwise not match anyway).
    if (/total_price, is_discount FROM receipt_line_items/.test(q)) {
      selectedLines = true;
      return Promise.resolve(cfg.lineRows);
    }
    // The shared-data comparison's BEFORE and AFTER reads, in call order.
    if (/SELECT \* FROM receipt_line_items/.test(q)) {
      storedLineReads += 1;
      return Promise.resolve(
        storedLineReads === 1
          ? (cfg.previousLines ?? [])
          : (cfg.nextLines ?? []),
      );
    }
    // The initial FOR UPDATE read of the receipt.
    if (/FROM receipts r/.test(q)) return Promise.resolve([cfg.current]);
    return Promise.resolve([]);
  };
  return {
    sql: fn as unknown as postgres.TransactionSql,
    sawLineItemSelect: () => selectedLines,
    sawLineDelete: () => deletedLines,
    memoryWrites: () => memoryInserts.map((s) => s.values),
    memoryInserts: () => memoryInserts,
    memoryReleases: () => memoryReleases,
  };
}

/** The repository wired to a fresh stub (a `transactionClient` makes
 * `executeInTransaction` run the body inline). */
export function stubbedReceiptRepo(cfg: StubConfig): {
  receipts: ReturnType<typeof createReceiptRepository>;
  sawLineItemSelect: () => boolean;
  sawLineDelete: () => boolean;
  memoryWrites: () => unknown[][];
  memoryInserts: () => CapturedStatement[];
  memoryReleases: () => CapturedStatement[];
} {
  const s = stubEditSql(cfg);
  return {
    receipts: createReceiptRepository({
      transactionClient: s.sql,
      firebaseUid: 'fb-uid',
      correlationId: 'cid',
      eventQueue: [],
    }),
    sawLineItemSelect: s.sawLineItemSelect,
    sawLineDelete: s.sawLineDelete,
    memoryWrites: s.memoryWrites,
    memoryInserts: s.memoryInserts,
    memoryReleases: s.memoryReleases,
  };
}
