/**
 * The report paths ask the name memory for the name they SHOW (I.5, I9).
 *
 * The wiring these tests pin is easy to get subtly wrong and invisible when it
 * is: which merchant a line's label key is matched inside, and which identity
 * columns the query has to carry for the key to exist at all. A read that
 * forgot `raw_text`, or that scoped the label to the wrong receipt's merchant,
 * would return names that simply never move - a memory that looks empty rather
 * than broken (D-I3-a).
 *
 * The fake `sql` tag dispatches on query text and hands back crafted rows, so
 * the REAL row mapping and the REAL resolver run over them - the same shape
 * `receipt-merchant-key.test.ts` uses to pin the merchant key. The SQL itself is
 * exercised against a real database in
 * `integration-tests/receipt-display-rederivation.test.ts`.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { fetchReportFacts } from '../receipt-reports.service';
import { buildTaxReport } from '../receipt-tax-report.service';

const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';
const MILK_RAW = 'GW ORG WHL MILK 2.79 F';
const MILK_LABEL = 'GW ORG WHL MILK';
const MILK_PARSED = 'GW Org Whl Milk';
const MILK_CORRECTED = 'Greenwise Organic Whole Milk';
const SABRA = '040822346130';

interface Fixture {
  receipts?: Array<Record<string, unknown>>;
  lines?: Array<Record<string, unknown>>;
  remembered?: Array<Record<string, unknown>>;
  coverage?: Array<Record<string, unknown>>;
}

/** A fake postgres tag: crafted rows in, the service's real mapping out. */
function fakeSql(fixture: Fixture): postgres.Sql {
  const tag = (
    strings: TemplateStringsArray | string[],
    ..._values: unknown[]
  ): unknown => {
    const text = Array.isArray(strings) ? strings.join(' ') : String(strings);
    if (text.includes('FROM receipt_product_names')) {
      return Promise.resolve(fixture.remembered ?? []);
    }
    if (text.includes('COUNT(*) FILTER')) {
      return Promise.resolve(
        fixture.coverage ?? [{ receipts_in_year: '1', not_itemized: '0' }],
      );
    }
    if (text.includes('FROM receipt_line_items')) {
      return Promise.resolve(fixture.lines ?? []);
    }
    if (text.includes('r.adjusts_receipt_id IS NOT NULL')) {
      return Promise.resolve([]);
    }
    if (text.includes('FROM receipts')) {
      return Promise.resolve(fixture.receipts ?? []);
    }
    return { fragment: text };
  };
  return tag as unknown as postgres.Sql;
}

const labelMemory = (merchant: string, name: string) => ({
  upc: null,
  merchant,
  abbreviation: MILK_LABEL,
  name,
});

describe('fetchReportFacts re-derives the label it shows (I.5)', () => {
  const receiptRow = {
    id: 'r1',
    receipt_date: new Date('2026-05-10T12:00:00Z'),
    merchant_raw: 'Publix',
    merchant_normalized: PUBLIX,
    total_amount: '279',
    currency: 'USD',
  };
  const lineRow = {
    id: 'l1',
    receipt_id: 'r1',
    product_canonical: 'milk',
    name_normalized: MILK_PARSED,
    quantity: null,
    unit: null,
    unit_price: '279',
    total_price: '279',
    is_discount: false,
    upc: null,
    raw_text: MILK_RAW,
    receipt_merchant: PUBLIX,
  };

  it("shows this budget's name for a line filed before the correction", async () => {
    const { lines } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: [receiptRow],
        lines: [lineRow],
        remembered: [labelMemory(PUBLIX, MILK_CORRECTED)],
      }),
    );
    expect(lines[0].name).toBe(MILK_CORRECTED);
    // The money on that line is the stored money: only the label re-derives.
    expect(lines[0].totalCents).toBe(279);
    expect(lines[0].unitPriceCents).toBe(279);
    expect(lines[0].prod).toBe('milk');
  });

  it('never shows a label recorded at ANOTHER store (I7)', async () => {
    const elsewhere = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: [receiptRow],
        lines: [lineRow],
        remembered: [labelMemory(WALMART, MILK_CORRECTED)],
      }),
    );
    expect(elsewhere.lines[0].name).toBe(MILK_PARSED);
    // Control: the identical memory recorded at THIS receipt's store does move
    // it, so the silence above is the merchant and not a key that never matched.
    const here = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: [receiptRow],
        lines: [lineRow],
        remembered: [labelMemory(PUBLIX, MILK_CORRECTED)],
      }),
    );
    expect(here.lines[0].name).toBe(MILK_CORRECTED);
  });

  it('follows the CODE when both keys are remembered and disagree (I1)', async () => {
    const { lines } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: [receiptRow],
        lines: [{ ...lineRow, upc: SABRA }],
        remembered: [
          labelMemory(PUBLIX, 'Milk (by its label)'),
          {
            upc: SABRA,
            merchant: null,
            abbreviation: null,
            name: 'Milk (by its code)',
          },
        ],
      }),
    );
    expect(lines[0].name).toBe('Milk (by its code)');
  });

  it('keeps the stored name when the budget remembers nothing', async () => {
    const { lines } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({ receipts: [receiptRow], lines: [lineRow] }),
    );
    expect(lines[0].name).toBe(MILK_PARSED);
  });
});

describe('buildTaxReport re-derives the line name it prints (I.5)', () => {
  const taxReceipt = {
    id: 'r1',
    merchant_raw: 'Publix',
    merchant_normalized: PUBLIX,
    receipt_date: new Date('2026-05-10T12:00:00Z'),
    tax_amount: 20,
    store_country: 'US',
    thumbnail_path: null,
    image_path: null,
  };
  const taxLine = {
    id: 'l1',
    receipt_id: 'r1',
    raw_text: MILK_RAW,
    upc: null,
    name_normalized: MILK_PARSED,
    category_hint: 'Groceries',
    total_price: 279,
    is_discount: false,
    is_taxable: true,
    is_tax_deductible: true,
  };

  it('prints the corrected name while every amount stands', async () => {
    const before = await buildTaxReport(
      'user-1',
      'budget-1',
      2026,
      fakeSql({ receipts: [taxReceipt], lines: [taxLine] }),
    );
    expect(before.lines[0]!.lineName).toBe(MILK_PARSED);

    const after = await buildTaxReport(
      'user-1',
      'budget-1',
      2026,
      fakeSql({
        receipts: [taxReceipt],
        lines: [taxLine],
        remembered: [labelMemory(PUBLIX, MILK_CORRECTED)],
      }),
    );
    expect(after.lines[0]!.lineName).toBe(MILK_CORRECTED);
    expect(after.lines[0]!.amountCents).toBe(before.lines[0]!.amountCents);
    expect(after.lines[0]!.allocatedTaxCents).toBe(
      before.lines[0]!.allocatedTaxCents,
    );
    expect(after.totalCents).toBe(before.totalCents);
    expect(after.groups).toEqual(before.groups);
  });

  it('never prints a label recorded at ANOTHER store (I7)', async () => {
    const elsewhere = await buildTaxReport(
      'user-1',
      'budget-1',
      2026,
      fakeSql({
        receipts: [taxReceipt],
        lines: [taxLine],
        remembered: [labelMemory(WALMART, MILK_CORRECTED)],
      }),
    );
    expect(elsewhere.lines[0]!.lineName).toBe(MILK_PARSED);
  });

  it('falls back to the printed line when nothing names it', async () => {
    const report = await buildTaxReport(
      'user-1',
      'budget-1',
      2026,
      fakeSql({
        receipts: [taxReceipt],
        lines: [{ ...taxLine, name_normalized: null }],
      }),
    );
    expect(report.lines[0]!.lineName).toBe(MILK_RAW);
  });
});
