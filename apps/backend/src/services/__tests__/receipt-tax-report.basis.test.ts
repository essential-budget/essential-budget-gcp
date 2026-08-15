/**
 * What the year-end tax report is allowed to SAY about its tax, and what it
 * does with rows stored before taxability was ever checked (slice E.7, R24,
 * defect D-074).
 *
 * Two things are under test, and they are the same thing seen twice:
 *
 * 1. A receipt labelled `unchecked` by migration 138 holds a taxability nothing
 *    ever corroborated, and on a register that prints a food / SNAP flag before
 *    the price that value is the food flag. The report re-corroborates those
 *    rows through the parse seam's own `corroborateTaxability` and withdraws
 *    what the receipt's arithmetic refuses, so a grocery receipt from a state
 *    that taxes food stops allocating the whole printed tax onto its one
 *    non-food line. A receipt whose stored values the arithmetic DOES support
 *    keeps its precise allocation, which is what makes this a check rather than
 *    a blanket downgrade.
 * 2. The basis printed beside every figure is the real one. It is never
 *    "printed codes": no code's meaning is read anywhere in this pipeline (the
 *    letter table was deleted in E.1), so that column was claiming a mechanism
 *    that does not exist.
 *
 * `buildTaxReport` takes its `sql` as an argument, so the whole query path runs
 * here against a stub that answers by query shape - no database, and no mocked
 * modules: `fetchRememberedNamesByMerchant` and the refund detector run for
 * real over the empty result sets the stub returns them.
 */

import { describe, it, expect } from 'bun:test';

// db/config reads DATABASE_URL at import time; nothing here dials it.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test';

const {
  buildTaxReport,
  taxReportToCsv,
  taxReportToPdf,
  taxReportPdfItemLine,
  TAX_BASIS_TEXT,
} = await import('../receipt-tax-report.service');

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const YEAR = 2026;

interface StubLine {
  raw: string;
  tot: number;
  taxable: boolean | null;
}
interface StubReceipt {
  id: string;
  merchant: string;
  /** `receipts.taxability_basis` (migration 138). */
  basis: string;
  /** `receipts.user_corrected`: the schema's only record of a hand correction. */
  corrected: boolean;
  taxCents: number;
  lines: StubLine[];
}

/**
 * The D-074 shape: a grocery basket in a state that taxes food. The register
 * printed the food / SNAP flag before the price and the tax mark after it; the
 * old prompt read the first one, so both food lines are stored NOT taxable
 * although the receipt charged 7% on the whole 10.00 basket.
 *
 * Trusted as stored, the 0.70 is allocated onto the 3.00 soap alone, which is
 * an implied 23.3% no register charges. That is exactly what the money check
 * catches.
 */
const contradictedLines = (prefix: string): StubLine[] => [
  { raw: `${prefix} GV MILK 1GAL F 4.00 F`, tot: 400, taxable: false },
  { raw: `${prefix} SARA LEE BREAD F 3.00 F`, tot: 300, taxable: false },
  { raw: `${prefix} DIAL SOAP BAR 3.00 T`, tot: 300, taxable: true },
];

const RECEIPTS: StubReceipt[] = [
  // 1. Pre-fix rows, no human correction: re-corroborated, refused, estimated.
  {
    id: 'r-unchecked',
    merchant: 'Publix',
    basis: 'unchecked',
    corrected: false,
    taxCents: 70,
    lines: contradictedLines('U'),
  },
  // 2. Pre-fix rows whose arithmetic HOLDS UP: 0.21 is 7% of the 3.00 the
  // stored values claim was taxed, which is a rate a register charges, so the
  // claim survives and the allocation stays precise (the grocery-untaxed
  // state, where the food flag and the tax code agree by coincidence).
  {
    id: 'r-unchecked-ok',
    merchant: 'Winn Dixie',
    basis: 'unchecked',
    corrected: false,
    taxCents: 21,
    lines: [
      { raw: 'K GV MILK 1GAL F 4.00 F', tot: 400, taxable: false },
      { raw: 'K DIAL SOAP BAR 3.00 T', tot: 300, taxable: true },
    ],
  },
  // 3. Parsed by the pipeline that already corroborated it: taken as stored,
  // with the same numbers receipt 1 is refused for. The label is what decides.
  {
    id: 'r-corroborated',
    merchant: 'Sprouts',
    basis: 'corroborated',
    corrected: false,
    taxCents: 70,
    lines: contradictedLines('C'),
  },
  // 4. Pre-fix rows the user has since corrected by hand: their answer stands
  // untouched, and the report says it is unverified rather than checked.
  {
    id: 'r-corrected',
    merchant: 'Frys Anthem',
    basis: 'unchecked',
    corrected: true,
    taxCents: 70,
    lines: contradictedLines('H'),
  },
];

/**
 * A linked refund, also stored before the check, whose deductible line is one
 * the food flag left marked NOT taxable. Trusted as stored, all 0.70 of its tax
 * lands on the non-deductible soap and the refund subtracts 4.00; refused, the
 * tax is spread and the deductible milk carries its share, so the refund
 * subtracts what it really returned. R2: the same rule, applied in the subtract
 * direction.
 */
const REFUND = {
  id: 'r-refund',
  merchant: 'Publix',
  basis: 'unchecked',
  corrected: false,
  taxCents: 70,
  adjusts: 'r-corroborated',
  lines: [
    { raw: 'R GV MILK 1GAL F 4.00 F', tot: 400, taxable: false, ded: true },
    { raw: 'R DIAL SOAP BAR 3.00 T', tot: 300, taxable: true, ded: false },
  ],
};

/** Answers the query shapes `buildTaxReport` issues, by matching the SQL text.
 * Everything not about receipts or their lines answers empty. */
function sqlStub() {
  const receiptRows = RECEIPTS.map((r) => ({
    id: r.id,
    merchant_raw: r.merchant,
    merchant_normalized: r.merchant.toUpperCase(),
    receipt_date: new Date(`${YEAR}-06-15T12:00:00Z`),
    tax_amount: r.taxCents,
    store_country: 'US',
    thumbnail_path: null,
    image_path: null,
    taxability_basis: r.basis,
    user_corrected: r.corrected,
  }));

  const refundRows = [
    {
      id: REFUND.id,
      merchant_raw: REFUND.merchant,
      receipt_date: new Date(`${YEAR}-08-01T12:00:00Z`),
      tax_amount: REFUND.taxCents,
      store_country: 'US',
      currency: 'USD',
      taxability_basis: REFUND.basis,
      user_corrected: REFUND.corrected,
      original_id: REFUND.adjusts,
      original_merchant: 'Sprouts',
      original_date: new Date(`${YEAR}-06-15T12:00:00Z`),
      original_currency: 'USD',
    },
  ];

  const lineRows = (receiptId: string) => {
    if (receiptId === REFUND.id) {
      return REFUND.lines.map((line, index) => ({
        id: `${receiptId}-${index}`,
        receipt_id: receiptId,
        raw_text: line.raw,
        upc: null,
        name_normalized: null,
        category_hint: 'Supplies',
        total_price: line.tot,
        is_discount: false,
        is_taxable: line.taxable,
        is_tax_deductible: line.ded,
      }));
    }
    const receipt = RECEIPTS.find((r) => r.id === receiptId)!;
    return receipt.lines.map((line, index) => ({
      id: `${receiptId}-${index}`,
      receipt_id: receiptId,
      raw_text: line.raw,
      upc: null,
      name_normalized: null,
      category_hint: 'Supplies',
      total_price: line.tot,
      is_discount: false,
      is_taxable: line.taxable,
      is_tax_deductible: true,
    }));
  };

  return ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ');
    if (query.includes('receipt_product_names')) return Promise.resolve([]);
    if (query.includes('receipts_in_year')) {
      return Promise.resolve([{ receipts_in_year: '4', not_itemized: '0' }]);
    }
    if (query.includes('adjusts_receipt_id IS NOT NULL')) {
      return Promise.resolve(refundRows);
    }
    if (query.includes('adjusts_receipt_id IS NULL')) {
      return Promise.resolve(receiptRows);
    }
    if (query.includes('FROM receipt_line_items rli')) {
      return Promise.resolve(lineRows(String(values[0])));
    }
    if (query.includes("parse_status = 'C'")) return Promise.resolve([]); // detector
    throw new Error(`unstubbed query: ${query}`);
  }) as unknown as Parameters<typeof buildTaxReport>[3];
}

const report = async () => buildTaxReport(USER, BUDGET, YEAR, sqlStub());

/** The stub stores no remembered name, so a line reads as its printed text. */
const lineOf = (
  lines: Awaited<ReturnType<typeof report>>['lines'],
  raw: string,
) => lines.find((l) => l.lineName === raw)!;

describe('a receipt whose taxability nothing ever checked (D-074)', () => {
  it('withdraws what the receipt cannot support and estimates instead', async () => {
    const built = await report();
    const milk = lineOf(built.lines, 'U GV MILK 1GAL F 4.00 F');
    const bread = lineOf(built.lines, 'U SARA LEE BREAD F 3.00 F');
    const soap = lineOf(built.lines, 'U DIAL SOAP BAR 3.00 T');

    // Trusted as stored, the soap would carry all 70 cents at an implied 23.3%.
    // Refused, the 0.70 is spread across the basket it was actually charged on.
    expect(milk.allocatedTaxCents).toBe(28);
    expect(bread.allocatedTaxCents).toBe(21);
    expect(soap.allocatedTaxCents).toBe(21);
    // Every cent of the printed tax is still allocated: this moves the base, it
    // never drops tax.
    expect(
      milk.allocatedTaxCents + bread.allocatedTaxCents + soap.allocatedTaxCents,
    ).toBe(70);

    // And it says so, on every line of that receipt.
    expect([milk, bread, soap].map((l) => l.taxBasis)).toEqual([
      'estimate',
      'estimate',
      'estimate',
    ]);
    expect(built.anyEstimated).toBe(true);
  });

  it('keeps the precise allocation when the arithmetic does hold up', async () => {
    const built = await report();
    const milk = lineOf(built.lines, 'K GV MILK 1GAL F 4.00 F');
    const soap = lineOf(built.lines, 'K DIAL SOAP BAR 3.00 T');

    // 0.21 on a claimed 3.00 base is 7%: a rate a register charges, so the
    // stored claim stands and only the soap carries tax.
    expect(milk.allocatedTaxCents).toBe(0);
    expect(soap.allocatedTaxCents).toBe(21);
    expect(soap.taxBasis).toBe('checked');
    expect(soap.taxIsEstimate).toBe(false);
  });
});

describe('receipts the report must not second-guess', () => {
  it('takes a corroborated receipt exactly as parsed', async () => {
    const built = await report();
    const milk = lineOf(built.lines, 'C GV MILK 1GAL F 4.00 F');
    const soap = lineOf(built.lines, 'C DIAL SOAP BAR 3.00 T');

    // Same numbers as the refused receipt above. This one was checked when it
    // was parsed, against printed tax blocks that are not stored on the row, so
    // re-deciding it here from less evidence would overturn a better answer.
    expect(milk.allocatedTaxCents).toBe(0);
    expect(soap.allocatedTaxCents).toBe(70);
    expect(soap.taxBasis).toBe('checked');
  });

  it('leaves a hand-corrected receipt alone and calls it unverified', async () => {
    const built = await report();
    const milk = lineOf(built.lines, 'H GV MILK 1GAL F 4.00 F');
    const soap = lineOf(built.lines, 'H DIAL SOAP BAR 3.00 T');

    // The user's answer stands: nothing is withdrawn from a receipt they
    // corrected. But nothing corroborates it either, and the report says which.
    expect(milk.allocatedTaxCents).toBe(0);
    expect(soap.allocatedTaxCents).toBe(70);
    expect([milk, soap].map((l) => l.taxBasis)).toEqual([
      'unverified',
      'unverified',
    ]);
    expect(soap.taxIsEstimate).toBe(false);
  });
});

describe('a linked refund stored before the check (R2)', () => {
  it('is re-corroborated too, so it subtracts what it really returned', async () => {
    const built = await report();

    // Refused, the 0.70 is spread over the whole 7.00 returned, so the
    // deductible 4.00 milk carries 0.40 of it: 4.40 comes off the year.
    // Trusted as stored, the tax would sit entirely on the non-deductible soap
    // and the refund would subtract 4.00, understating what was given back.
    expect(built.refundAdjustmentsCents).toBe(440);
    expect(built.netDeductibleCents).toBe(built.totalCents - 440);
  });
});

describe('the basis the exports print (R24)', () => {
  it('never claims printed codes, and names all three real bases', async () => {
    const csv = taxReportToCsv(await report());

    // The claim D-074 is about. The letter table it named was deleted in E.1:
    // marks are read as opaque tokens and no meaning is looked up anywhere.
    expect(csv).not.toContain('printed codes');

    const basisColumn = csv
      .split('\n')
      .filter((row) => row.includes('DIAL SOAP BAR'))
      .map((row) => row.split(',').at(-2));
    expect(basisColumn).toContain(TAX_BASIS_TEXT.checked);
    expect(basisColumn).toContain(TAX_BASIS_TEXT.unverified);
    expect(basisColumn).toContain(TAX_BASIS_TEXT.estimate);
    // Verbatim, so a rename has to come here and be argued for.
    expect(TAX_BASIS_TEXT.checked).toBe('checked against receipt tax');

    // The note the reader is handed explains all three in the same words.
    expect(csv).toContain('checked against receipt ');
    expect(csv).toContain('"unverified"');
    expect(csv).toContain('"estimate"');
  });

  it('marks the PDF lines that rest on something less than a check', async () => {
    const built = await report();
    const rowFor = (raw: string) =>
      taxReportPdfItemLine(lineOf(built.lines, raw));

    // The accountant reads the PDF, so the qualifier has to be on the row with
    // the number. Only the checked basis passes without a marker.
    expect(rowFor('U DIAL SOAP BAR 3.00 T')).toContain('$0.21 (est.) tax');
    expect(rowFor('H DIAL SOAP BAR 3.00 T')).toContain(
      '$0.70 (unverified) tax',
    );
    expect(rowFor('C DIAL SOAP BAR 3.00 T')).toContain('$0.70 tax');
    expect(rowFor('C DIAL SOAP BAR 3.00 T')).not.toContain('(');

    // And the document still builds with them in it.
    const pdf = await taxReportToPdf(built, { includeImages: false });
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(800);
  });
});
