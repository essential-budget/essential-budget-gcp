/**
 * Unit coverage for the printed product code on a receipt line (receipt scan
 * accuracy plan S1, decision D1): `insertLineItems` must BIND the code into the
 * INSERT, and `getLineItems` must map it back out.
 *
 * The DB behaviour is proven against a real database in
 * integration-tests/receipt-capture.test.ts; this drives the real repository
 * over a dispatching `sql` stub (a `transactionClient` binds `this.sqlClient`)
 * so the write and read paths are exercised by the unit suite that
 * collects coverage from (the integration suite is not run under coverage). The
 * stub captures the values actually bound, so the assertions are about the real
 * query, not a canned response.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptRepository } from '../receipt.repository';
import type { ReceiptLineRow, ReceiptRow } from '../receipt.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';

/** A line row as the table returns it, defaulted to "nothing parsed". */
function makeLineRow(over: Partial<ReceiptLineRow> = {}): ReceiptLineRow {
  return {
    id: 'li-1',
    receipt_id: RECEIPT,
    budget_id: BUDGET,
    line_no: 1,
    raw_text: 'SBR 8OZ PN 040822346130',
    upc: null,
    name_normalized: null,
    brand: null,
    product_canonical: null,
    quantity: null,
    unit: null,
    unit_price: null,
    total_price: 348,
    is_discount: false,
    category_hint: null,
    is_taxable: null,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-08-09T12:00:00.000Z'),
    ...over,
  };
}

/** The receipt row the completion UPDATE returns. */
function makeReceiptRow(): ReceiptRow {
  return {
    id: RECEIPT,
    budget_id: BUDGET,
    parse_status: 'C',
    parse_error: null,
    merchant_raw: 'Walmart',
    merchant_normalized: 'WALMART',
    receipt_date: new Date('2026-08-09T12:00:00.000Z'),
    total_amount: 482,
    currency: 'USD',
    line_item_count: 2,
    parse_model: 'gemini-3.5-flash-lite',
    parse_confidence: 0.96,
    user_corrected: false,
    fingerprint: 'fp-1',
    needs_review: false,
    created_by_user_id: PG_USER,
    upload_batch_id: null,
    created_at: new Date(),
    updated_at: new Date(),
    version: 2,
  } as unknown as ReceiptRow;
}

/**
 * Dispatching sql stub: records every INSERT's bound values, answers the
 * line-item read with `rows`, and returns a completed receipt for the parse
 * completion UPDATE.
 */
function stub(rows: ReceiptLineRow[] = []): {
  sql: postgres.TransactionSql;
  inserts: () => unknown[][];
} {
  const inserts: unknown[][] = [];
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/INSERT INTO receipt_line_items/.test(q)) {
      inserts.push(values);
      return Promise.resolve([{ id: `li-${inserts.length}` }]);
    }
    // Matched on the FROM clause: the line read also selects the derived
    // `remembered` flag (S8), so anchoring on `SELECT rli.*` alone would stop
    // matching the moment another column is derived.
    if (/FROM receipt_line_items rli/.test(q)) {
      return Promise.resolve(rows);
    }
    // completeParse: the guarded UPDATE and the re-read of the counted row.
    if (/UPDATE receipts r/.test(q) && /RETURNING r\.\*/.test(q)) {
      return Promise.resolve([makeReceiptRow()]);
    }
    if (/SELECT \* FROM receipts WHERE id/.test(q)) {
      return Promise.resolve([makeReceiptRow()]);
    }
    return Promise.resolve([]);
  };
  return {
    sql: fn as unknown as postgres.TransactionSql,
    inserts: () => inserts,
  };
}

function repo(rows: ReceiptLineRow[] = []) {
  const s = stub(rows);
  return {
    receipts: createReceiptRepository({
      transactionClient: s.sql,
      firebaseUid: 'fb-uid',
      correlationId: 'cid',
      eventQueue: [],
    }),
    inserts: s.inserts,
  };
}

describe('receipt line printed product code (D1)', () => {
  it('binds the code into the INSERT, and null when the line prints none', async () => {
    const { receipts, inserts } = repo();

    const written = await receipts.insertLineItems(PG_USER, BUDGET, RECEIPT, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130',
        upc: '040822346130',
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 348,
      },
      { line: 2, raw: 'DELI COUNTER', tot: 134 },
    ]);

    expect(written).toBe(2);
    const [coded, uncoded] = inserts();
    expect(coded).toContain('040822346130');
    // The code sits between the raw text and the display name in the column
    // list, so its absence must bind NULL there, never shift the row.
    expect(coded[coded.indexOf('SBR 8OZ PN 040822346130') + 1]).toBe(
      '040822346130',
    );
    expect(uncoded[uncoded.indexOf('DELI COUNTER') + 1]).toBeNull();
  });

  it('binds NULL for anything that is not a printed product code', async () => {
    // The write seam owns the column's invariant: whatever a caller hands it,
    // `upc` ends up holding a printed code or NULL. Nothing keyed on it (the
    // per-budget name memory) can inherit junk from a path that skipped a
    // schema, and an empty string cannot masquerade as a stored value that
    // reads back as "no code".
    const { receipts, inserts } = repo();

    await receipts.insertLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: 'A', upc: 'not-a-code', tot: 100 },
      { line: 2, raw: 'B', upc: '', tot: 100 },
      { line: 3, raw: 'C', upc: '1499', tot: 1499 },
      { line: 4, raw: 'D', upc: '3499', tot: 3499 }, // the line's own price
      { line: 5, raw: 'E', upc: '4011', tot: 134 }, // a real PLU survives
    ]);

    // The code is bound immediately after the line's raw text.
    const boundCodes = inserts().map(
      (values, i) => values[values.indexOf('ABCDE'[i]!) + 1],
    );
    expect(boundCodes).toEqual([null, null, null, null, '4011']);
  });

  it('parse completion writes the code the scan captured', async () => {
    const { receipts, inserts } = repo();

    const completed = await receipts.completeParse(
      PG_USER,
      BUDGET,
      RECEIPT,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-08-09',
        tot: 482,
        model: 'gemini-3.5-flash-lite',
        conf: 0.96,
        fp: 'fp-1',
        review: false,
      },
      [
        {
          line: 1,
          raw: 'SBR 8OZ PN 040822346130',
          upc: '040822346130',
          nm: 'Sabra Roasted Pine Nut Hummus',
          tot: 348,
        },
        { line: 2, raw: 'DELI COUNTER', tot: 134 },
      ],
    );

    expect(completed).not.toBeNull();
    expect(inserts()).toHaveLength(2);
    expect(inserts()[0]).toContain('040822346130');
    expect(inserts()[1]).not.toContain('040822346130');
  });

  it('maps a stored code back out, and omits the field when there is none', async () => {
    const { receipts } = repo([
      makeLineRow({ upc: '040822346130', name_normalized: 'Sabra Hummus' }),
      makeLineRow({ id: 'li-2', line_no: 2, upc: '4011', raw_text: 'BANANAS' }),
      makeLineRow({ id: 'li-3', line_no: 3, raw_text: 'DELI COUNTER' }),
    ]);

    const lines = await receipts.getLineItems(PG_USER, BUDGET, RECEIPT);

    expect(lines.map((l) => l.upc)).toEqual([
      '040822346130',
      '4011',
      undefined,
    ]);
    expect(lines[0].nm).toBe('Sabra Hummus');
  });
});
