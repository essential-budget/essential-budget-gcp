/**
 * Unit Tests: receipt parse validation (receipt plan 1, test plan 10.1
 * Phase 2). Reconciliation fixtures include the tricky cases: discounts,
 * weight-priced items, tax-exempt lines, tips, and a line that passes
 * receipt-level math but fails line-level math.
 */

import { afterAll, describe, it, expect, mock } from 'bun:test';
import {
  receiptParseJsonSchema,
  reconcileReceiptTotals,
  findLineMathFailures,
  isReceiptDateSane,
  validateParseResult,
  isUnreadableParse,
  computeReceiptFingerprint,
  normalizeReceiptParseOutput,
  normalizeUpcDigits,
  readPrintedTaxMarks,
  corroborateTaxability,
  type ReceiptPrintedTaxBlock,
  stripCodeFromName,
  receiptParseResultSchema,
  stripBoundsForGemini,
  PARSE_CONFIDENCE_THRESHOLD,
  receiptParseLineSchema,
  type ReceiptParseResult,
} from '../receipt-parse.schema';
import { RECEIPT_RAW_TEXT_MAX_LENGTH } from '../receipt-line-wrap';
import { STUB_PARSE_DEFAULT } from '../receipt-parse.stub';
import { assessBrandConsistency } from '../receipt-product-identity';
import { normalizeCanonicalProduct, priceReceiptLine } from '@my-eb-app/shared';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';

const originalParseStubFlag = process.env.E2E_STUB_PARSE;
delete process.env.E2E_STUB_PARSE;
const realTrackedModule = await import(
  '../../lib/services/ai-provider-tracked.service'
);
const realReceiptRepositoryModule = await import(
  '../../repositories/receipt.repository'
);
const receiptParseGetCompletionMock = mock(async (..._args: unknown[]) => ({
  content: JSON.stringify({ ...STUB_PARSE_DEFAULT, confidence: 0.42 }),
  requestId: 'receipt-parse-request',
  model: 'gemini-3.5-flash',
  tokens: { prompt: 100, completion: 30, thinking: 10, total: 140 },
}));
const receiptParseUpdateUsageErrorMock = mock(
  async (..._args: unknown[]) => {},
);
const receiptParseFindDuplicateMock = mock(async (..._args: unknown[]) => null);
/** The per-budget name memory read (S7b/I.3). Empty under both keys and both
 * owners by default: these tests are about the parse itself, and the memory's
 * own behaviour is covered in receipt-name-memory tests. */
const receiptParseRememberedNamesMock = mock(async (..._args: unknown[]) => ({
  byCode: new Map<string, string>(),
  byLabel: new Map<string, string>(),
  budgetOwned: {
    byCode: new Map<string, string>(),
    byLabel: new Map<string, string>(),
  },
}));
const receiptParseCompleteMock = mock(async (..._args: unknown[]) => ({
  schId: null,
}));
const receiptParseFailMock = mock(async (..._args: unknown[]) => true);
const realCreateTrackedProvider = realTrackedModule.createTrackedAIProvider;
const realCreateReceiptRepository =
  realReceiptRepositoryModule.createReceiptRepository;
let receiptParseRequestMockActive = true;

mock.module('../../lib/services/ai-provider-tracked.service', () => ({
  ...realTrackedModule,
  createTrackedAIProvider: (
    ...args: Parameters<typeof realCreateTrackedProvider>
  ): ReturnType<typeof realCreateTrackedProvider> =>
    receiptParseRequestMockActive
      ? ({
          getCompletion: receiptParseGetCompletionMock,
          updateUsageError: receiptParseUpdateUsageErrorMock,
        } as unknown as ReturnType<typeof realCreateTrackedProvider>)
      : realCreateTrackedProvider(...args),
}));
mock.module('../../repositories/receipt.repository', () => ({
  ...realReceiptRepositoryModule,
  createReceiptRepository: (
    ...args: Parameters<typeof realCreateReceiptRepository>
  ): ReturnType<typeof realCreateReceiptRepository> =>
    receiptParseRequestMockActive
      ? ({
          findFingerprintDuplicate: receiptParseFindDuplicateMock,
          findRememberedProductNames: receiptParseRememberedNamesMock,
          completeParse: receiptParseCompleteMock,
          failParse: receiptParseFailMock,
        } as unknown as ReturnType<typeof realCreateReceiptRepository>)
      : realCreateReceiptRepository(...args),
}));

const receiptParseService = await import('../receipt-parse.service');

afterAll(() => {
  receiptParseRequestMockActive = false;
  if (originalParseStubFlag === undefined) {
    delete process.env.E2E_STUB_PARSE;
  } else {
    process.env.E2E_STUB_PARSE = originalParseStubFlag;
  }
});

const NOW = new Date('2026-06-12T12:00:00Z');

function line(
  overrides: Partial<ReceiptParseResult['lineItems'][number]> & {
    lineNo: number;
    totalPriceCents: number;
  },
): ReceiptParseResult['lineItems'][number] {
  return {
    rawText: 'ITEM',
    upc: null,
    name: null,
    brand: null,
    canonicalProduct: null,
    quantity: null,
    unit: null,
    unitPriceCents: null,
    isDiscount: false,
    isTaxable: null,
    categoryHint: null,
    ...overrides,
  };
}

describe('reconcileReceiptTotals', () => {
  it('clean receipt reconciles (lines = subtotal, subtotal + tax = total)', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 1381,
        taxCents: 112,
        tipCents: null,
        totalCents: 1493,
        lineItems: [
          line({ lineNo: 1, totalPriceCents: 348 }),
          line({ lineNo: 2, totalPriceCents: 134 }),
          line({ lineNo: 3, totalPriceCents: 899 }),
        ],
      }),
    ).toBe(true);
  });

  it('discount lines subtract from the line sum', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 900,
        taxCents: 0,
        tipCents: null,
        totalCents: 900,
        lineItems: [
          line({ lineNo: 1, totalPriceCents: 1000 }),
          line({ lineNo: 2, totalPriceCents: 100, isDiscount: true }),
        ],
      }),
    ).toBe(true);
  });

  it('printed tip participates in the total', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 4000,
        taxCents: 320,
        tipCents: 800,
        totalCents: 5120,
        lineItems: [line({ lineNo: 1, totalPriceCents: 4000 })],
      }),
    ).toBe(true);
  });

  it('missing subtotal reconciles lines against total - tax - tip', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: null,
        taxCents: 80,
        tipCents: null,
        totalCents: 1080,
        lineItems: [line({ lineNo: 1, totalPriceCents: 1000 })],
      }),
    ).toBe(true);
  });

  it('fails when lines do not sum to the subtotal', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 1500,
        taxCents: 0,
        tipCents: null,
        totalCents: 1500,
        lineItems: [line({ lineNo: 1, totalPriceCents: 1000 })],
      }),
    ).toBe(false);
  });

  it('fails when subtotal + tax misses the total beyond rounding', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 1000,
        taxCents: 80,
        tipCents: null,
        totalCents: 1200,
        lineItems: [line({ lineNo: 1, totalPriceCents: 1000 })],
      }),
    ).toBe(false);
  });

  it('tolerates 2-cent rounding drift', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 1000,
        taxCents: 81,
        tipCents: null,
        totalCents: 1082, // 1c off
        lineItems: [line({ lineNo: 1, totalPriceCents: 1001 })],
      }),
    ).toBe(true);
  });

  it('fails without a total', () => {
    expect(
      reconcileReceiptTotals({
        subtotalCents: 1000,
        taxCents: 0,
        tipCents: null,
        totalCents: null,
        lineItems: [],
      }),
    ).toBe(false);
  });

  it('fails with no line items and no printed subtotal (avoids the tautology)', () => {
    // total/tax invented, but nothing to reconcile against -> must not "pass".
    expect(
      reconcileReceiptTotals({
        subtotalCents: null,
        taxCents: 50,
        tipCents: null,
        totalCents: 1000,
        lineItems: [],
      }),
    ).toBe(false);
  });
});

describe('findLineMathFailures', () => {
  it('weight-priced item: 2.1 lb x 64c/lb = 134c passes', () => {
    expect(
      findLineMathFailures([
        {
          lineNo: 1,
          quantity: 2.1,
          unitPriceCents: 64,
          totalPriceCents: 134,
          isDiscount: false,
        },
      ]),
    ).toEqual([]);
  });

  it('catches a line that passes receipt math but fails line math', () => {
    // Receipt-level: 348 + 134 = 482 subtotal reconciles fine, but line 1
    // claims 2 x 100 = 348 - an OCR'd unit price error.
    const failures = findLineMathFailures([
      {
        lineNo: 1,
        quantity: 2,
        unitPriceCents: 100,
        totalPriceCents: 348,
        isDiscount: false,
      },
      {
        lineNo: 2,
        quantity: 1,
        unitPriceCents: 134,
        totalPriceCents: 134,
        isDiscount: false,
      },
    ]);
    expect(failures).toEqual([1]);
  });

  it('skips lines without quantity or unit price (not all receipts print them)', () => {
    expect(
      findLineMathFailures([
        {
          lineNo: 1,
          quantity: null,
          unitPriceCents: null,
          totalPriceCents: 999,
          isDiscount: false,
        },
      ]),
    ).toEqual([]);
  });

  it('skips discount lines', () => {
    expect(
      findLineMathFailures([
        {
          lineNo: 1,
          quantity: 1,
          unitPriceCents: 50,
          totalPriceCents: 100,
          isDiscount: true,
        },
      ]),
    ).toEqual([]);
  });

  it('flags a zero-quantity line rather than letting 0 x price = 0 pass', () => {
    expect(
      findLineMathFailures([
        {
          lineNo: 1,
          quantity: 0,
          unitPriceCents: 199,
          totalPriceCents: 0,
          isDiscount: false,
        },
      ]),
    ).toEqual([1]);
  });
});

describe('isReceiptDateSane', () => {
  it('accepts today and recent dates', () => {
    expect(isReceiptDateSane('2026-06-12', NOW)).toBe(true);
    expect(isReceiptDateSane('2026-01-01', NOW)).toBe(true);
  });
  it('accepts tomorrow (timezone slack) but not beyond', () => {
    expect(isReceiptDateSane('2026-06-13', NOW)).toBe(true);
    expect(isReceiptDateSane('2026-06-20', NOW)).toBe(false);
  });
  it('rejects thermal-paper OCR wild years', () => {
    expect(isReceiptDateSane('2008-06-12', NOW)).toBe(false);
    expect(isReceiptDateSane('2126-06-12', NOW)).toBe(false);
  });
  it('rejects missing dates', () => {
    expect(isReceiptDateSane(null, NOW)).toBe(false);
  });
});

describe('validateParseResult / auto-file eligibility (7.1 step 5)', () => {
  it('the confident stub fixture auto-files', () => {
    const verdict = validateParseResult(STUB_PARSE_DEFAULT, NOW);
    expect(verdict.receiptLevelOk).toBe(true);
    expect(verdict.lineLevelFailures).toEqual([]);
    expect(verdict.dateSane).toBe(true);
    expect(verdict.brandContradictionLines).toEqual([]);
    expect(verdict.autoFileEligible).toBe(true);
  });

  it('one product code read as two brands blocks auto-file (S4, D5 tier A)', () => {
    // Same receipt, same money, same confidence: only the identity changes.
    // Line 3 now carries line 1's printed code, and one code is one product,
    // so the two brand readings cannot both be right. Every arithmetic check
    // still passes, which is exactly how a confidently wrong product used to
    // auto-file.
    const contradicted: ReceiptParseResult = {
      ...STUB_PARSE_DEFAULT,
      lineItems: STUB_PARSE_DEFAULT.lineItems.map((line) =>
        line.lineNo === 3
          ? { ...line, upc: '007874200011', brand: 'Ziploc' }
          : line,
      ),
    };

    const verdict = validateParseResult(contradicted, NOW);
    expect(verdict.receiptLevelOk).toBe(true);
    expect(verdict.lineLevelFailures).toEqual([]);
    expect(verdict.dateSane).toBe(true);
    expect(verdict.brandContradictionLines).toEqual([1, 3]);
    expect(verdict.autoFileEligible).toBe(false);

    // ...and the same receipt read as one brand auto-files, so the block is
    // the contradiction and not the extra code.
    expect(
      validateParseResult(
        {
          ...contradicted,
          lineItems: contradicted.lineItems.map((line) =>
            line.lineNo === 3 ? { ...line, brand: 'Great Value' } : line,
          ),
        },
        NOW,
      ).autoFileEligible,
    ).toBe(true);
  });

  it('one brand spelled two ways does NOT block auto-file', () => {
    // The same product on two lines, named once the way the brand spells it
    // and once the way the register prints it. That is one brand, so nothing
    // here is contradicted and the receipt files itself. (While the accent was
    // a word boundary, `Nestlé` and `Nestle` compared as two different brands
    // and this correct receipt was routed to review - and withheld from the
    // community price dataset until its owner opened it.)
    const rawText = 'NESTLE TOLL HSE 007874200011';
    const spelledTwoWays: ReceiptParseResult = {
      ...STUB_PARSE_DEFAULT,
      lineItems: STUB_PARSE_DEFAULT.lineItems.map((line) =>
        line.lineNo === 1
          ? { ...line, rawText, brand: 'Nestlé' }
          : line.lineNo === 3
            ? { ...line, rawText, upc: '007874200011', brand: 'Nestle' }
            : line,
      ),
    };

    const verdict = validateParseResult(spelledTwoWays, NOW);
    expect(verdict.brandContradictionLines).toEqual([]);
    expect(verdict.autoFileEligible).toBe(true);
  });

  it('a company-prefix disagreement is reported but does NOT block auto-file', () => {
    // Line 1 prints `GV` (Great Value corroborated); line 3 shares its company
    // prefix, prints nothing about its maker, and is read as "Ziploc". That IS
    // the D-073 shape - and it is also the shape of every ordinary receipt
    // where one owner's second brand was abbreviated past recognition
    // (`BOUNTY` beside `CHRMN`), which is why it is measured rather than
    // enforced. Blocking here would withhold a correct receipt from the
    // community price dataset until its owner opened it.
    const disagreeing: ReceiptParseResult = {
      ...STUB_PARSE_DEFAULT,
      lineItems: STUB_PARSE_DEFAULT.lineItems.map((line) =>
        line.lineNo === 3
          ? { ...line, upc: '007874212345', brand: 'Ziploc' }
          : line,
      ),
    };

    // The disagreement is genuinely detected...
    expect(assessBrandConsistency(disagreeing.lineItems)).toEqual({
      contradictions: [],
      prefixDisagreements: [1, 3],
    });
    // ...and deliberately does not reach the verdict that routes to review.
    const verdict = validateParseResult(disagreeing, NOW);
    expect(verdict.brandContradictionLines).toEqual([]);
    expect(verdict.autoFileEligible).toBe(true);
  });

  it('low confidence blocks auto-file even when math reconciles', () => {
    const verdict = validateParseResult(
      { ...STUB_PARSE_DEFAULT, confidence: PARSE_CONFIDENCE_THRESHOLD - 0.01 },
      NOW,
    );
    expect(verdict.receiptLevelOk).toBe(true);
    expect(verdict.autoFileEligible).toBe(false);
  });
});

describe('isUnreadableParse (blank / non-receipt guard)', () => {
  const empty: ReceiptParseResult = {
    ...STUB_PARSE_DEFAULT,
    merchant: null,
    storeAddressRaw: null,
    storeCity: null,
    storeState: null,
    storePostal: null,
    storeCountry: null,
    receiptDate: null,
    subtotalCents: null,
    taxCents: null,
    tipCents: null,
    totalCents: null,
    currency: null,
    confidence: 0.2,
    lineItems: [],
  };

  it('flags a result with no merchant, no total, no subtotal, and no lines', () => {
    expect(isUnreadableParse(empty)).toBe(true);
  });

  it('does NOT flag the confident stub fixture', () => {
    expect(isUnreadableParse(STUB_PARSE_DEFAULT)).toBe(false);
  });

  it('any one usable field keeps it (merchant / total / subtotal / a line)', () => {
    expect(isUnreadableParse({ ...empty, merchant: 'Costco' })).toBe(false);
    expect(isUnreadableParse({ ...empty, totalCents: 100 })).toBe(false);
    expect(isUnreadableParse({ ...empty, subtotalCents: 100 })).toBe(false);
    expect(
      isUnreadableParse({
        ...empty,
        lineItems: [line({ lineNo: 1, totalPriceCents: 100 })],
      }),
    ).toBe(false);
  });
});

describe('computeReceiptFingerprint', () => {
  it('is stable and 32 hex chars', () => {
    const fp = computeReceiptFingerprint('WALMART', '2026-06-08', 1493);
    expect(fp).toMatch(/^[0-9a-f]{32}$/);
    expect(computeReceiptFingerprint('WALMART', '2026-06-08', 1493)).toBe(fp);
  });
  it('differs on any component', () => {
    const base = computeReceiptFingerprint('WALMART', '2026-06-08', 1493);
    expect(computeReceiptFingerprint('TARGET', '2026-06-08', 1493)).not.toBe(
      base,
    );
    expect(computeReceiptFingerprint('WALMART', '2026-06-09', 1493)).not.toBe(
      base,
    );
    expect(computeReceiptFingerprint('WALMART', '2026-06-08', 1494)).not.toBe(
      base,
    );
  });
  it('normalizes merchant case/whitespace', () => {
    expect(computeReceiptFingerprint(' walmart ', '2026-06-08', 1493)).toBe(
      computeReceiptFingerprint('WALMART', '2026-06-08', 1493),
    );
  });
});

describe('parse output schema', () => {
  it('accepts the stub fixture', () => {
    expect(receiptParseResultSchema.safeParse(STUB_PARSE_DEFAULT).success).toBe(
      true,
    );
  });
  it('rejects malformed dates and out-of-range confidence', () => {
    expect(
      receiptParseResultSchema.safeParse({
        ...STUB_PARSE_DEFAULT,
        receiptDate: '06/08/2026',
      }).success,
    ).toBe(false);
    expect(
      receiptParseResultSchema.safeParse({
        ...STUB_PARSE_DEFAULT,
        confidence: 1.4,
      }).success,
    ).toBe(false);
  });

  it('degrades an invalid storeCountry to null instead of failing the parse', () => {
    // Observed in the model benchmark: the currency code written into the
    // country field ("INR" on an Indian hotel receipt) failed the whole
    // billed parse over optional geography metadata.
    const invalidCountry = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      storeCountry: 'INR',
    });
    const parsed = receiptParseResultSchema.safeParse(invalidCountry);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.storeCountry).toBeNull();
  });

  it('uppercases and trims a valid storeCountry, and leaves non-strings alone', () => {
    const lowercase = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      storeCountry: ' us ',
    });
    const parsed = receiptParseResultSchema.safeParse(lowercase);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.storeCountry).toBe('US');

    const nullCountry = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      storeCountry: null,
    });
    const nullParsed = receiptParseResultSchema.safeParse(nullCountry);
    expect(nullParsed.success).toBe(true);
    if (nullParsed.success) expect(nullParsed.data.storeCountry).toBeNull();

    expect(normalizeReceiptParseOutput(null)).toBeNull();
    expect(normalizeReceiptParseOutput('raw')).toBe('raw');
  });

  it('maps a currency symbol to its ISO code instead of failing the parse', () => {
    // Observed in the model benchmark: "$" written where the schema wants
    // "USD" failed the whole billed parse 3 times in 160 calls.
    const symbol = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      currency: '$',
    });
    const parsed = receiptParseResultSchema.safeParse(symbol);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.currency).toBe('USD');

    const lowercase = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      currency: 'usd',
    });
    const lowerParsed = receiptParseResultSchema.safeParse(lowercase);
    expect(lowerParsed.success).toBe(true);
    if (lowerParsed.success) expect(lowerParsed.data.currency).toBe('USD');

    // Unmappable junk degrades to null (currency is nullable), not a failure.
    const junk = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      currency: 'Rs 1939',
    });
    const junkParsed = receiptParseResultSchema.safeParse(junk);
    expect(junkParsed.success).toBe(true);
    if (junkParsed.success) expect(junkParsed.data.currency).toBeNull();
  });

  it('financial fields stay strict after normalization', () => {
    const badTotal = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      totalCents: 12.5,
    });
    expect(receiptParseResultSchema.safeParse(badTotal).success).toBe(false);
  });
});

describe('printed product code capture (D1)', () => {
  const parseLine = (over: Record<string, unknown>) => {
    const normalized = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], ...over }],
    });
    const parsed = receiptParseResultSchema.safeParse(normalized);
    expect(parsed.success).toBe(true);
    return parsed.success ? parsed.data.lineItems[0] : null;
  };

  it('keeps every printed code length from a produce PLU to a GTIN-14', () => {
    expect(normalizeUpcDigits('4011')).toBe('4011'); // bananas PLU
    expect(normalizeUpcDigits('94011')).toBe('94011'); // 5-digit PLU
    expect(normalizeUpcDigits('040822346130')).toBe('040822346130'); // UPC-A
    expect(normalizeUpcDigits('0194346066780')).toBe('0194346066780'); // EAN-13
    expect(normalizeUpcDigits('00194346066780')).toBe('00194346066780'); // GTIN-14
  });

  it('transcribes separators away without repairing, padding, or inventing', () => {
    // Receipts print the code spaced; the model copies the spacing or labels it.
    expect(normalizeUpcDigits('0 40822 34613 0')).toBe('040822346130');
    expect(normalizeUpcDigits('040-822-346-130')).toBe('040822346130');
    expect(normalizeUpcDigits('UPC 040822346130')).toBe('040822346130');
    expect(normalizeUpcDigits('UPC: 040822346130')).toBe('040822346130');
    // Too short / too long / not a code at all -> null, never coerced into a
    // plausible code (D1 forbids checksum repair and zero padding).
    expect(normalizeUpcDigits('348')).toBeNull();
    expect(normalizeUpcDigits('012345678901234')).toBeNull();
    expect(normalizeUpcDigits('0000')).toBeNull();
    expect(normalizeUpcDigits('')).toBeNull();
    expect(normalizeUpcDigits('GV PREM 6M')).toBeNull();
    expect(normalizeUpcDigits(null)).toBeNull();
    expect(normalizeUpcDigits(40822346130)).toBeNull();
  });

  it('refuses to manufacture a code out of an echoed receipt line', () => {
    // The classic small-model slip: the whole printed line lands in the code
    // field. Harvesting every digit out of it INVENTS a code that was never
    // printed - the "8" of "8OZ" in front of the real UPC is a shape-valid
    // EAN-13, and "12 OZ ..." a shape-valid GTIN-14, so neither the length
    // rule nor the line-price rule would catch it. A letter or a decimal
    // point touching the digits means this is not a transcription of one code.
    expect(normalizeUpcDigits('SBR 8OZ PN 040822346130')).toBeNull();
    expect(normalizeUpcDigits('12 OZ 040822346130')).toBeNull();
    expect(normalizeUpcDigits('GV 2% MLK GAL 007874200011')).toBeNull();
    expect(normalizeUpcDigits('8OZ 040822346130')).toBeNull();
    expect(normalizeUpcDigits('040822346130 SBR 8OZ PN')).toBeNull();
    // Through the production seam, both halves of the damage are gone: no
    // invented code is stored, AND the name backstop is not sent hunting for
    // a string that never occurs in the name, so the real printed digits do
    // not survive on screen.
    const echoed = parseLine({
      upc: 'GV 2% MLK GAL 007874200011',
      name: 'Great Value 2% Milk 007874200011',
    })!;
    expect(echoed.upc).toBeNull();
    expect(echoed.name).toBe('Great Value 2% Milk');
  });

  it('refuses the things on a receipt line that merely LOOK like a code', () => {
    // A digit run of the right length is not a product code. Each of these is
    // printed on or beside a real grocery line, and each used to survive.
    expect(normalizeUpcDigits('14.99')).toBeNull(); // the line's price
    expect(normalizeUpcDigits('$12.99')).toBeNull();
    expect(normalizeUpcDigits('303-555-0134')).toBeNull(); // store phone
    expect(normalizeUpcDigits('08/09/2026')).toBeNull(); // receipt date
    expect(normalizeUpcDigits('2 @ 3.49')).toBeNull(); // weight/each line
    expect(normalizeUpcDigits('XXXX1234')).toBeNull(); // OCR fragment
    expect(normalizeUpcDigits('123456')).toBeNull(); // register/store number
  });

  it('refuses the line price even when it lands inside the PLU band', () => {
    // $34.99 -> 3499 is a shape-valid 4-digit PLU, so only this line's own
    // money can tell them apart. The prompt now demands a code on every line,
    // which makes "copy the price" the likeliest slip.
    expect(normalizeUpcDigits('3499')).toBe('3499'); // shape alone: plausible
    expect(normalizeUpcDigits('3499', { totalCents: 3499 })).toBeNull();
    expect(normalizeUpcDigits('3499', { unitCents: 3499 })).toBeNull();
    // Written with its decimal point it never even transcribes: a "." is not
    // spacing a receipt prints inside a code.
    expect(normalizeUpcDigits('34.99')).toBeNull();
    const priced = parseLine({
      upc: '3499',
      name: 'ORG STRAWBERRIES 3499',
      unitPriceCents: 3499,
      totalPriceCents: 3499,
    })!;
    expect(priced.upc).toBeNull();
    // ... and the name is not edited on the strength of a refused code. A
    // 4-digit run stays either way: it is as likely to be part of the product
    // as it is to be a code.
    expect(priced.name).toBe('ORG STRAWBERRIES 3499');
  });

  it('the schema accepts a printed code, a null code, and rejects an over-long one', () => {
    expect(parseLine({ upc: '040822346130' })!.upc).toBe('040822346130');
    expect(parseLine({ upc: null })!.upc).toBeNull();
    // A missing key is repaired to null rather than failing a billed parse.
    const missing = { ...STUB_PARSE_DEFAULT.lineItems[0] } as Record<
      string,
      unknown
    >;
    delete missing.upc;
    const repaired = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      lineItems: [missing],
    });
    const parsedRepaired = receiptParseResultSchema.safeParse(repaired);
    expect(parsedRepaired.success).toBe(true);
    if (parsedRepaired.success) {
      expect(parsedRepaired.data.lineItems[0].upc).toBeNull();
    }
    // Straight at the schema (no normalization): 20 chars is the hard bound.
    const raw = (upc: string) =>
      receiptParseResultSchema.safeParse({
        ...STUB_PARSE_DEFAULT,
        lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], upc }],
      }).success;
    expect(raw('0'.repeat(20))).toBe(true);
    expect(raw('0'.repeat(21))).toBe(false);
  });

  it('never lets the printed code survive inside the display name', () => {
    // The prompt forbids it; this is the deterministic backstop, so a leaked
    // code is not stored, displayed and searched forever.
    expect(
      parseLine({ upc: '040822346130', name: 'Sabra Hummus 040822346130' })!
        .name,
    ).toBe('Sabra Hummus');
    expect(
      parseLine({ upc: '040822346130', name: '0 40822 34613 0 Sabra Hummus' })!
        .name,
    ).toBe('Sabra Hummus');
    // A name that was nothing but the code is not a name.
    expect(parseLine({ upc: '4011', name: '4011' })!.name).toBeNull();
    // Digits that are part of the product stay: only THIS line's code goes.
    expect(
      parseLine({
        upc: '007874200011',
        name: 'Great Value 2% Milk, 1 Gallon',
      })!.name,
    ).toBe('Great Value 2% Milk, 1 Gallon');
    // No captured code -> the name still loses a GTIN-length run, because the
    // reasons a code is refused (the model echoed the line, the digits failed
    // the contract) are exactly the reasons it also leaks digits into the
    // name, and 12-14 digits are never part of a product name.
    expect(
      parseLine({ upc: null, name: 'Sabra Hummus 040822346130' })!.name,
    ).toBe('Sabra Hummus');
    expect(
      parseLine({ upc: null, name: '0 40822 34613 0 Sabra Hummus' })!.name,
    ).toBe('Sabra Hummus');
    // Everything shorter stays: a product name may legitimately carry numbers.
    expect(parseLine({ upc: null, name: '2% Milk 1 Gallon' })!.name).toBe(
      '2% Milk 1 Gallon',
    );
    expect(stripCodeFromName('Charmin 3000 Sheets', null)).toBe(
      'Charmin 3000 Sheets',
    );
    expect(stripCodeFromName('Call 303-555-0134 Coffee', null)).toBe(
      'Call 303-555-0134 Coffee',
    );
    expect(stripCodeFromName('Sabra Hummus', null)).toBe('Sabra Hummus');
    expect(stripCodeFromName('   ', null)).toBeNull();
  });

  it('leaves a malformed name for Zod to reject rather than nulling it', () => {
    const bad = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], name: 42 }],
    });
    expect(receiptParseResultSchema.safeParse(bad).success).toBe(false);
  });

  it('tolerates a lineItems value that is not an array of objects', () => {
    expect(
      normalizeReceiptParseOutput({ ...STUB_PARSE_DEFAULT, lineItems: 'nope' }),
    ).toMatchObject({ lineItems: 'nope' });
    expect(
      normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        lineItems: [null, ['x']],
      }),
    ).toMatchObject({ lineItems: [null, ['x']] });
  });

  it('the wire schema sends the code to the model as a required field', () => {
    const lineItems = (
      receiptParseJsonSchema as {
        properties: {
          lineItems: {
            items: { required: string[]; properties: Record<string, unknown> };
          };
        };
      }
    ).properties.lineItems;
    expect(lineItems.items.required).toContain('upc');
    // Declared before `name`: the model transcribes the identifier first and
    // names the line with the code already in context.
    const keys = Object.keys(lineItems.items.properties);
    expect(keys.indexOf('upc')).toBeLessThan(keys.indexOf('name'));
  });
});

describe('classification follows identity (D6, D-073)', () => {
  // `product_canonical` is the one line field that LEAVES the budget: the
  // community rollups aggregate on it. A category the model picked off the
  // printed shorthand of a line it never identified is therefore not a small
  // error - it puts this line's price on a different product, identically for
  // every user who buys the item.
  const normalizeLine = (over: Record<string, unknown>) =>
    (
      normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], ...over }],
      }) as { lineItems: Array<Record<string, unknown>> }
    ).lineItems[0]!;

  it('withdraws a category from a line the parse could not identify', () => {
    expect(
      normalizeLine({
        rawText: 'KG SLTD STX 767707002140 4.96 X',
        upc: '767707002140',
        name: null,
        canonicalProduct: 'buns and rolls',
      })['canonicalProduct'],
    ).toBeNull();
  });

  it('withdraws it when the name held nothing but the printed code', () => {
    // `stripCodeFromName` nulls this name, so the line is unidentified by the
    // time the category is judged - the two rules have to run in this order.
    const line = normalizeLine({
      upc: '040822346130',
      name: '040822346130',
      canonicalProduct: 'condiments',
    });
    expect(line['name']).toBeNull();
    expect(line['canonicalProduct']).toBeNull();
  });

  it('withdraws it when the model omitted the name entirely', () => {
    const noName: Record<string, unknown> = {
      ...STUB_PARSE_DEFAULT.lineItems[0]!,
      canonicalProduct: 'milk',
    };
    delete noName['name'];
    const line = (
      normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        lineItems: [noName],
      }) as { lineItems: Array<Record<string, unknown>> }
    ).lineItems[0]!;
    expect(line['canonicalProduct']).toBeNull();
  });

  it('KEEPS the category on a line that was identified', () => {
    // Falsifiability: the same input with a resolved name keeps its bucket, so
    // the withdrawal above is the identity check firing, not a blanket null.
    expect(
      normalizeLine({
        rawText: 'KG SLTD STX 767707002140 4.96 X',
        upc: '767707002140',
        name: 'Salted Pretzel Sticks',
        canonicalProduct: 'pretzels',
      })['canonicalProduct'],
    ).toBe('pretzels');
  });

  it('withdraws a category from a malformed name, and Zod still rejects it', () => {
    // A non-string name is left in place for Zod (existing D1 decision), so the
    // withdrawal must not be the thing that hides a malformed line.
    const malformed = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      lineItems: [
        {
          ...STUB_PARSE_DEFAULT.lineItems[0],
          name: 42,
          canonicalProduct: 'milk',
        },
      ],
    }) as { lineItems: Array<Record<string, unknown>> };
    expect(malformed.lineItems[0]!['canonicalProduct']).toBeNull();
    expect(receiptParseResultSchema.safeParse(malformed).success).toBe(false);
  });

  it('leaves a withdrawn category out of the community rollup key', () => {
    // What the withdrawal buys: `normalizeCanonicalProduct` turns the null into
    // "no column value", and the contribution job selects only lines whose
    // `product_canonical` is NOT NULL. A wrong bucket would have been
    // aggregated; a withdrawn one is simply absent.
    const withdrawn = normalizeLine({ name: null, canonicalProduct: 'milk' });
    expect(
      normalizeCanonicalProduct(withdrawn['canonicalProduct'] as string | null),
    ).toBeUndefined();
  });

  it('the wire schema asks for identity before it asks for the category', () => {
    const lineItems = (
      receiptParseJsonSchema as {
        properties: {
          lineItems: {
            items: { required: string[]; properties: Record<string, unknown> };
          };
        };
      }
    ).properties.lineItems;
    expect(lineItems.items.required).toContain('canonicalProduct');
    // Structured output is generated in key order, so the model must have
    // resolved the product (code, name, brand) before it is asked to file it.
    const keys = Object.keys(lineItems.items.properties);
    for (const identityKey of ['upc', 'name', 'brand']) {
      expect(keys.indexOf(identityKey)).toBeLessThan(
        keys.indexOf('canonicalProduct'),
      );
    }
  });
});

describe('refusing to guess a pack count (D7, S6)', () => {
  // `GV PREM 6M` is a TWO-roll pack whose printed `6M` means "six mega rolls
  // worth". Read as 6 units it files a unit price three times too low, and
  // `quantity`/`unit` are what the community rollups price a line by.
  const normalizeLine = (over: Record<string, unknown>) =>
    (
      normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], ...over }],
      }) as { lineItems: Array<Record<string, unknown>> }
    ).lineItems[0]!;

  const PAPER_TOWELS = {
    rawText: 'GV PREM 6M     194346066780         8.97 X',
    upc: '194346066780',
    name: 'Great Value Premium Paper Towels',
    canonicalProduct: 'paper towels',
    totalPriceCents: 897,
  };

  it('withdraws the count and its unit when nothing on the line says six', () => {
    const line = normalizeLine({
      ...PAPER_TOWELS,
      quantity: 6,
      unit: 'ct',
      unitPriceCents: null,
    });
    expect(line['quantity']).toBeNull();
    expect(line['unit']).toBeNull();
    // Everything else about the line is untouched: this refuses a count, it
    // does not edit the receipt.
    expect(line['totalPriceCents']).toBe(897);
    expect(line['name']).toBe('Great Value Premium Paper Towels');
    expect(line['canonicalProduct']).toBe('paper towels');
  });

  it('withdraws it when the money does not multiply out either', () => {
    // 6 x 149 = 894, three cents short of the printed 8.97: a unit price
    // invented alongside the count corroborates nothing.
    const line = normalizeLine({
      ...PAPER_TOWELS,
      quantity: 6,
      unit: 'ct',
      unitPriceCents: 149,
    });
    expect(line['quantity']).toBeNull();
    expect(line['unit']).toBeNull();
  });

  it('KEEPS a count the line prints against its unit price', () => {
    const line = normalizeLine({
      rawText: '2 @ 3.97 CHEESEBURGER 7.94',
      name: 'Cheeseburger',
      quantity: 2,
      unit: 'ea',
      unitPriceCents: 397,
      totalPriceCents: 794,
    });
    expect(line['quantity']).toBe(2);
    expect(line['unit']).toBe('ea');
  });

  it('KEEPS a count the money corroborates even when the text does not', () => {
    // The restaurant fixtures in the golden corpus are this shape: a count and
    // a total that multiply out, with no `@` printed anywhere.
    const line = normalizeLine({
      rawText: 'TACOS 6.75',
      name: 'Tacos',
      quantity: 3,
      unit: 'ea',
      unitPriceCents: 225,
      totalPriceCents: 675,
    });
    expect(line['quantity']).toBe(3);
  });

  it('KEEPS a leading count printed with no unit price at all', () => {
    const line = normalizeLine({
      rawText: '3 TACOS 6.75',
      name: 'Tacos',
      quantity: 3,
      unit: null,
      unitPriceCents: null,
      totalPriceCents: 675,
    });
    expect(line['quantity']).toBe(3);
  });

  // The multi-buy offer, verified at Sprouts (`1 @ 2 FOR 3.00`) and Publix
  // (`1 @ 10 FOR 10.00`) and present at three of the six chains sampled. One
  // item was bought; the rest of the line is the promotion it was priced
  // under. This is the only shape where a wrong count is CORROBORATED by the
  // printed line, because the offer count prints as a bare integer exactly
  // like a real one.
  const MULTI_BUY = {
    rawText: 'ORG BLK BNS    1 @ 2 FOR 3.00        1.50',
    name: 'Organic Black Beans',
    canonicalProduct: 'canned beans',
  };

  it('withdraws the offer count of a multi-buy line, not the count rung up', () => {
    const line = normalizeLine({
      ...MULTI_BUY,
      quantity: 2,
      unit: 'ea',
      unitPriceCents: null,
      totalPriceCents: 150,
    });
    expect(line['quantity']).toBeNull();
    expect(line['unit']).toBeNull();
    // The withdrawal is what keeps the shared price honest: 2 turns $1.50 into
    // $0.75 per unit for every user of this product, while the receipt only
    // ever said one package cost $1.50.
    expect(
      priceReceiptLine({
        qty: null,
        unit: null,
        unitPriceCents: null,
        totalCents: 150,
      }),
    ).toMatchObject({ rate: 150, quantity: 1 });
  });

  it('KEEPS the count a multi-buy line really did ring up', () => {
    // Two bought on the same "2 for 3.00" offer. The leading count is a real
    // count and must survive; refusing the whole shape would delete it.
    const line = normalizeLine({
      ...MULTI_BUY,
      rawText: 'ORG BLK BNS    2 @ 2 FOR 3.00        3.00',
      quantity: 2,
      unit: 'ea',
      unitPriceCents: null,
      totalPriceCents: 300,
    });
    expect(line['quantity']).toBe(2);
    expect(line['unit']).toBe('ea');
  });

  it('never judges a weighed measure, which no pack claim can produce', () => {
    // A scale prints 2.34; marketing does not. Withdrawing a fraction would
    // throw away the most precisely measured line on the receipt, so the rule
    // only ever looks at whole counts above one.
    const line = normalizeLine({
      rawText: 'BANANAS 000000004011 F',
      upc: '000000004011',
      name: 'Bananas',
      canonicalProduct: 'bananas',
      quantity: 2.34,
      unit: 'lb',
      unitPriceCents: null,
      totalPriceCents: 136,
    });
    expect(line['quantity']).toBe(2.34);
    expect(line['unit']).toBe('lb');
  });

  it('leaves a quantity of one alone, printed or not', () => {
    const line = normalizeLine({
      rawText: 'CASCADE GEL    037000338400         6.94 X',
      name: 'Cascade Gel',
      quantity: 1,
      unit: 'ea',
      unitPriceCents: null,
      totalPriceCents: 694,
    });
    expect(line['quantity']).toBe(1);
    expect(line['unit']).toBe('ea');
  });

  it('leaves a ZERO quantity for the line-math check to reject', () => {
    // `findLineMathFailures` already treats a zero-quantity line as a failure,
    // which routes the receipt to review. Nulling it here would hide it from
    // that check instead of surfacing it.
    const line = normalizeLine({
      rawText: 'MYSTERY 1.00',
      name: 'Mystery',
      quantity: 0,
      unit: 'ea',
      unitPriceCents: 100,
      totalPriceCents: 100,
    });
    expect(line['quantity']).toBe(0);
    expect(
      findLineMathFailures([
        {
          lineNo: 1,
          quantity: 0,
          unitPriceCents: 100,
          totalPriceCents: 100,
          isDiscount: false,
        },
      ]),
    ).toEqual([1]);
  });

  it('ignores a quantity that is not a usable number', () => {
    for (const quantity of ['6', Number.NaN, Number.POSITIVE_INFINITY, null]) {
      const line = normalizeLine({ ...PAPER_TOWELS, quantity, unit: 'ct' });
      expect(line['quantity']).toBe(quantity as never);
      expect(line['unit']).toBe('ct');
    }
  });

  it('withdrawing the count leaves the line priced per package', () => {
    // What the withdrawal buys: `priceReceiptLine` divides the total by the
    // count, so 6 turns $8.97 into $1.4950 per unit in the shared dataset,
    // while a null prices the package the receipt actually recorded.
    const withCount = priceReceiptLine({
      qty: 6,
      unit: null,
      unitPriceCents: null,
      totalCents: 897,
    });
    expect(withCount).toMatchObject({ rate: 149.5, quantity: 6 });
    const withdrawn = priceReceiptLine({
      qty: null,
      unit: null,
      unitPriceCents: null,
      totalCents: 897,
    });
    expect(withdrawn).toMatchObject({ rate: 897, quantity: 1 });
  });
});

describe("taxability corroborated by the receipt's own tax arithmetic (E.1, D-072)", () => {
  // Every amount, mark and tax figure below is copied from the transcriptions
  // in `docs/plans/2026-08-11-receipt-fixture-ground-truth.md`, which is the
  // committed record of what these receipts print. Nothing here is re-read from
  // a photograph, reconstructed from a parse, or rounded.

  interface PrintedLine {
    text: string;
    cents: number;
    taxable: boolean | null;
    discount?: boolean;
  }

  const corroborate = (
    lines: PrintedLine[],
    taxCents: number | null,
    printedTaxBlocks: ReceiptPrintedTaxBlock[] = [],
  ) =>
    corroborateTaxability({
      taxCents,
      printedTaxBlocks,
      lineItems: lines.map((line) => ({
        rawText: line.text,
        totalPriceCents: line.cents,
        isDiscount: line.discount === true,
        isTaxable: line.taxable,
      })),
    });

  describe('reads the printed marks as opaque tokens', () => {
    const MARKS: Array<[string, string[] | null, string]> = [
      ['COKE 3.50 T', ['T'], 'the classic single mark'],
      [
        'HONEST KIDS STRWBY 4.49 T F',
        ['F', 'T'],
        'Publix prints TWO marks after one price; the old reader required exactly one and went inert',
      ],
      [
        '#000773173 ARMY-STAR-SL 19.99 P',
        ['P'],
        'AutoZone prints a letter no table knew, and a token needs no dictionary',
      ],
      [
        'SBR 8OZ PN 040822346130 F 2.97 N',
        ['N'],
        'D-072: the food / SNAP flag prints BEFORE the price and is not the mark',
      ],
      [
        '$10  Off Order 10.00-T',
        ['T'],
        "Fry's order-level reduction: the trailing minus belongs to the amount",
      ],
      ['SOAP 2.96X', ['X'], 'printed against the price'],
      ['GLAC ZERO SNE WTER 1.99 B', ['B'], "Fry's non-taxable mark"],
      ['EMP REWARDS NP 0.00 F', ['F'], 'a mid-column code is not the mark'],
      ['RECYCLED PAPER TOWEL 12.99 M', ['M'], "Sprouts' taxable mark"],
      ['PANE 12,50 T', ['T'], 'comma decimal separator'],
      [
        'T WRAP ORG SOUTHWEST CHICK $5.99',
        null,
        "Trader Joe's prints its mark to the LEFT of the description",
      ],
      [
        '017021939 MSC PEASANT T $19.99',
        null,
        'Target prints its mark between the description and the price',
      ],
      ['CHIPS 2.99 EA', null, 'a unit is not a mark'],
      ['KLX FCL TISS 4X', null, 'a pack size is not a mark'],
      ['BURGER DELUXE 18.00', null, 'nothing printed after the price'],
      ['BANANAS 000000004011 F', null, 'the food flag alone, with no price'],
      ['TOTAL 60.01', null, 'a total is not a line'],
    ];

    for (const [rawText, expected, why] of MARKS) {
      it(`reads "${rawText}" as ${JSON.stringify(expected)} (${why})`, () => {
        expect(readPrintedTaxMarks(rawText)).toEqual(expected);
      });
    }

    it('reads nothing from a non-string rawText', () => {
      expect(readPrintedTaxMarks(null)).toBeNull();
      expect(readPrintedTaxMarks(42)).toBeNull();
      expect(readPrintedTaxMarks(undefined)).toBeNull();
    });
  });

  describe('prefers the base and rate the receipt prints (rule 1)', () => {
    // Trader Joe's, Glendale AZ. Two printed tax blocks, each naming its own
    // base and rate, and the two bases partition the basket exactly: 114.58 +
    // 5.99 is the 120.57 the 21 lines sum to. So EVERY line was taxed, most of
    // them at 2.5%, and the lone `T` mark says which rate applied - not whether
    // tax applied. It prints that mark to the LEFT of the description, where
    // nothing this code reads can see it, which is the point: the money settles
    // the receipt on its own.
    const TRADER_JOES: Array<[string, number]> = [
      ['CALAMARI CRISPY BATTERED $6.49', 649],
      ['CHICKEN CHOW MEIN $5.49', 549],
      ['BREADED FISH STICKS $5.99', 599],
      ['PIZZA BIANCA $4.99', 499],
      ['SPAGHETTI WITH MEAT SAUC $4.49', 449],
      ['SPINACH & ARTICHOKE DIP $3.79', 379],
      ['FRENCH ONION SOUP $10.98', 1098],
      ['BEEF TAMALES $4.49', 449],
      ['CHEESEBURGERS MINI $4.49', 449],
      ['T WRAP ORG SOUTHWEST CHICK $5.99', 599],
      ['SIDE PEANUT UDON NOODLE $4.99', 499],
      ['SIDE LEMON BASIL PASTA S $9.98', 998],
      ['PEPPERONI PIZZA MAC & CH $3.49', 349],
      ['SUSHI VEGETARIAN ROLL $5.99', 599],
      ['MEAL GARLIC NOODLES & SA $2.49', 249],
      ['MEAL RED CURRY NOODLES & $2.49', 249],
      ['MEAL PEANUT SATAY NOODLE $2.49', 249],
      ['FTO WAKE UP BLEND COFFEE $18.99', 1899],
      ['PEANUT BUTTER CUPS DARK $5.99', 599],
      ['TARTAR SAUCE SQUEEZE $3.49', 349],
      ['TORTILLA ROLLED CHILI LI $2.99', 299],
    ];
    const TRADER_JOES_BLOCKS: ReceiptPrintedTaxBlock[] = [
      { baseCents: 11458, ratePercent: 2.5, taxCents: 286 },
      { baseCents: 599, ratePercent: 9.2, taxCents: 55 },
    ];
    const traderJoes = (taxable: (cents: number) => boolean): PrintedLine[] =>
      TRADER_JOES.map(([text, cents]) => ({
        text,
        cents,
        taxable: taxable(cents),
      }));

    it('two printed blocks partition the basket, so every line is taxed', () => {
      const lines = traderJoes(() => true);
      expect(lines.reduce((sum, line) => sum + line.cents, 0)).toBe(12057);

      const { taxability, reasons } = corroborate(
        lines,
        341,
        TRADER_JOES_BLOCKS,
      );
      expect(reasons).toEqual([]);
      expect(taxability).toEqual(lines.map(() => true));
    });

    it('the naive reading - only the marked line - is withheld against the printed bases', () => {
      // 5.99 is a real printed base on this receipt, but it is only one of the
      // two, and the other one is 114.58 of taxed groceries. Reading the mark
      // as "taxable / not taxable" throws that away.
      const { taxability, reasons } = corroborate(
        traderJoes((cents) => cents === 599),
        341,
        TRADER_JOES_BLOCKS,
      );
      expect(reasons).toEqual(['printed-base']);
      expect(taxability.every((value) => value === null)).toBe(true);
    });

    it('one base printed once per jurisdiction is one base, not three (Sprouts, Phoenix)', () => {
      // The Tax Report prints 30.97 three times, for state, county and city,
      // and the three `M` lines are 12.99 + 1.99 + 15.99 = 30.97 exactly.
      // Adding the three printed bases together would look for 92.91 and
      // withdraw a receipt that reconciles to the cent.
      const lines: PrintedLine[] = [
        ['ORG LIME SQUEEZE 1.29', 129],
        ['ORGANIC BANANAS 1.84', 184],
        ['ALPINE SPRING WATER 6.99', 699],
        ['APL & BLUBRY BABY FD 2.79', 279],
        ['APL & BLUBRY BABY FD 2.79', 279],
        ['APL & BLUBRY BABY FD 2.79', 279],
        ['APL & BLUBRY BABY FD 2.79', 279],
        ['PEPPERMINT MINTS 3.29', 329],
        ['PEPPERMINT MINTS 3.29', 329],
        ['DR GOODWIN TONIC 2.00', 200],
        ['DR GOODWIN TONIC 2.00', 200],
        ['DR GOODWIN TONIC 2.00', 200],
        ['ORGANIC WHOLE MILK 6.99', 699],
        ['SWT CRM COCO CREAMER 6.99', 699],
        ['MACARONI SALAD 6.99', 699],
        ['SMKD MZZARELLA PASTA 6.44', 644],
        ['SPICY TUNA ROLL 6.00', 600],
        ['STRAWBERRY MOCHI 3.95', 395],
        ['VEGGIE ROLL 5.00', 500],
        ['CRNCHY PEANUT BUTTER 3.99', 399],
        ['RECYCLED PAPER TOWEL 12.99 M', 1299],
        ['PEPPERONI QUESADILLA 3.99', 399],
        ['SWT & SAVORY NOODLES 5.99', 599],
        ['STRWBRRY ECOPOUF 1.99 M', 199],
        ['VANILLA BODY WASH 15.99 M', 1599],
      ].map(([text, cents]) => ({
        text: text as string,
        cents: cents as number,
        taxable: (text as string).endsWith(' M'),
      }));
      expect(lines.reduce((sum, line) => sum + line.cents, 0)).toBe(12116);

      const blocks: ReceiptPrintedTaxBlock[] = [
        { baseCents: 3097, ratePercent: null, taxCents: 173 },
        { baseCents: 3097, ratePercent: null, taxCents: 22 },
        { baseCents: 3097, ratePercent: null, taxCents: 87 },
      ];
      const { taxability, reasons } = corroborate(lines, 282, blocks);
      expect(reasons).toEqual([]);
      expect(taxability.filter((value) => value === true)).toHaveLength(3);
    });
  });

  describe('what a reduction does to the base (rules 2 and 3)', () => {
    // Fry's, Phoenix AZ. The printed line amounts are ALREADY net of the `SC`
    // savings ledger printed beneath them: they sum to 158.21, and 158.21 +
    // 3.30 is the printed 161.51 with nothing subtracted. The three `T` lines
    // are 36.31, and 36.31 at the 9.1% the Sprouts receipt prints one day
    // later for the same metropolitan area is 3.3042, printed 3.30.
    const FRYS_PHOENIX: PrintedLine[] = [
      { text: 'YELLOWSTONE MAC CH 6.74 B', cents: 674, taxable: false },
      { text: 'YELLOWSTONE PASTA 6.29 B', cents: 629, taxable: false },
      { text: 'YELLOWSTONE PASTA 4.94 B', cents: 494, taxable: false },
      { text: 'DEVOUR BIG BOWL 4.99 B', cents: 499, taxable: false },
      { text: 'REDS BURRITO V 2.20 B', cents: 220, taxable: false },
      { text: 'REDS BURRITO V 2.20 B', cents: 220, taxable: false },
      { text: 'REDS BURRITO V 2.20 B', cents: 220, taxable: false },
      { text: 'TUCSON TAMALE 3.49 B', cents: 349, taxable: false },
      { text: 'TUCSON TAMALE 3.49 B', cents: 349, taxable: false },
      { text: 'REDS BURRITO V 2.20 B', cents: 220, taxable: false },
      { text: 'REDS BURRITO V 2.20 B', cents: 220, taxable: false },
      { text: 'CHEDDARS GIFT CARD 50.00', cents: 5000, taxable: false },
      { text: 'CONVENTIONAL 11.21 T', cents: 1121, taxable: true },
      { text: 'OLIPOP VINTAGE 8.99 B', cents: 899, taxable: false },
      { text: 'OLIPOP VINTAGE 8.99 B', cents: 899, taxable: false },
      { text: 'OLIPOP  ROOT BEER 8.99 B', cents: 899, taxable: false },
      { text: 'MR BBQ BAMBOO SKWR V 2.62 T', cents: 262, taxable: true },
      { text: 'GLAC ZERO SNE WTER 1.99 B', cents: 199, taxable: false },
      { text: 'THERMOS FOOD JAR 22.48 T', cents: 2248, taxable: true },
      { text: 'OLIPOP ROOT BEER V 2.00 B', cents: 200, taxable: false },
      { text: 'EMP REWARDS NP 0.00 F', cents: 0, taxable: false },
    ];
    /** The `SC` ledger printed under the three taxed lines, as the model would
     * emit it if it mistook an informational line for a reduction. */
    const FRYS_LEDGER: PrintedLine[] = [
      {
        text: 'EMPLOYEE 15% HOME   2.24',
        cents: 224,
        taxable: null,
        discount: true,
      },
      {
        text: 'EMPLOYEE BONUS HM   1.50',
        cents: 150,
        taxable: null,
        discount: true,
      },
      {
        text: 'YOUR SAVINGS        1.50',
        cents: 150,
        taxable: null,
        discount: true,
      },
      {
        text: 'EMPLOYEE BONUS HM   0.35',
        cents: 35,
        taxable: null,
        discount: true,
      },
      {
        text: 'EMPLOYEE 15% HOME   0.52',
        cents: 52,
        taxable: null,
        discount: true,
      },
      {
        text: 'EMPLOYEE BONUS HM   3.01',
        cents: 301,
        taxable: null,
        discount: true,
      },
      {
        text: 'EMPLOYEE 15% HOME   4.50',
        cents: 450,
        taxable: null,
        discount: true,
      },
    ];

    it('a per-line savings ledger is not subtracted from the base again', () => {
      expect(FRYS_PHOENIX.reduce((sum, line) => sum + line.cents, 0)).toBe(
        15821,
      );
      const { taxability, reasons } = corroborate(
        [...FRYS_PHOENIX, ...FRYS_LEDGER],
        330,
        [{ baseCents: null, ratePercent: null, taxCents: 330 }],
      );
      expect(reasons).toEqual([]);
      expect(taxability.filter((value) => value === true)).toHaveLength(3);
    });

    it('subtracting it a second time implies a rate no register charges', () => {
      // The reading this slice reversed: the base becomes 22.69 against a
      // printed 3.30, which is 14.5%. The receipt is not anomalous; the
      // subtraction was.
      const { taxability, reasons } = corroborate(
        [
          ...FRYS_PHOENIX,
          ...FRYS_LEDGER.map((line) => ({ ...line, taxable: true })),
        ],
        330,
        [{ baseCents: null, ratePercent: null, taxCents: 330 }],
      );
      expect(reasons).toEqual(['implausible-rate']);
      expect(taxability.every((value) => value === null)).toBe(true);
    });

    // Fry's, Anthem AZ: the same register format, a different jurisdiction, and
    // an ORDER-LEVEL reduction that carries a tax mark. 53.61 - 10.00 = 43.61
    // at 6.3% is the printed 2.75; the undiscounted 53.61 would be 3.38.
    const FRYS_ANTHEM = (discountTaxable: boolean | null): PrintedLine[] => [
      { text: 'ST CUTLERY 3.29 T', cents: 329, taxable: true },
      { text: 'ST BOWLS 5.79 T', cents: 579, taxable: true },
      { text: 'KRO PLST CUP 5.99 T', cents: 599, taxable: true },
      { text: 'BLOOM RT BR FLOAT V 2.00 B', cents: 200, taxable: false },
      { text: 'BLOOM RT BR FLOAT V 2.00 B', cents: 200, taxable: false },
      { text: 'ST BOWLS 5.79 T', cents: 579, taxable: true },
      { text: 'ST DSSRT APPTZR PL 4.99 T', cents: 499, taxable: true },
      { text: 'ST 10INCH DINNER 4.99 T', cents: 499, taxable: true },
      { text: 'ST 10INCH DINNER 4.99 T', cents: 499, taxable: true },
      { text: 'ST PLATTERS 5.79 T', cents: 579, taxable: true },
      { text: 'KRO CLEAR CUTLERY 11.99 T', cents: 1199, taxable: true },
      {
        text: '$10  Off Order 10.00-T',
        cents: 1000,
        taxable: discountTaxable,
        discount: true,
      },
    ];

    it('an order-level reduction carrying a tax mark moves the base', () => {
      const lines = FRYS_ANTHEM(true);
      const { taxability, reasons } = corroborate(lines, 275, [
        { baseCents: null, ratePercent: null, taxCents: 275 },
      ]);
      expect(reasons).toEqual([]);
      expect(taxability[11]).toBe(true);
      // 43.61 and not 53.61. Had this register printed its rate the way
      // AutoZone and Walmart print theirs, the undiscounted basket would be
      // refused outright: 53.61 at 6.3% is 3.38, and 2.75 is what the paper
      // says. (`taxable: null` on the reduction, so this measures the base and
      // not the mark check, which the next test covers.)
      const undiscounted = corroborate(FRYS_ANTHEM(null), 275, [
        { baseCents: null, ratePercent: 6.3, taxCents: 275 },
      ]);
      expect(undiscounted.reasons).toEqual(['printed-rate']);
    });

    it('leaving that reduction untaxed contradicts the mark it prints', () => {
      const { reasons, taxability } = corroborate(FRYS_ANTHEM(false), 275, []);
      expect(reasons[0]).toBe('printed-marks-contradict');
      expect(taxability.every((value) => value === null)).toBe(true);
    });

    it('a reduction on an all-taxable basket moves the base (AutoZone)', () => {
      // AutoZone prints no mark on its discount, and taxes a DISCOUNTED
      // SUBTOTAL: 19.99 - 2.00 = 17.99 at the 7.000% it prints is 1.2593.
      // There is nothing else on the receipt the 2.00 could have reduced.
      const lines: PrintedLine[] = [
        {
          text: '#000773173 ARMY-STAR-SL 19.99 P',
          cents: 1999,
          taxable: true,
        },
        {
          text: 'Courtesy DISCOUNT: 10.00a DISCOUNT AMOUNT -$2.00',
          cents: 200,
          taxable: null,
          discount: true,
        },
      ];
      const { reasons } = corroborate(lines, 126, [
        { baseCents: null, ratePercent: 7, taxCents: 126 },
      ]);
      expect(reasons).toEqual([]);
      // Taxing the undiscounted 19.99 would print 1.40, and does not.
      expect(Math.round((1999 * 7) / 100)).toBe(140);
    });
  });

  describe('withholds rather than asserts (rule 5)', () => {
    it("withdraws the D-072 food-flag reading against the receipt's printed rate", () => {
      // The Walmart golden fixture, in a state that taxes groceries: the model
      // reads the `F` printed before the price and calls every food line
      // untaxed. The receipt prints its own rate, and 38.56 at 7.000% is 2.70,
      // not the 4.01 a fully taxed 57.31 basket printed.
      const lines: PrintedLine[] = [
        { text: 'DISPSTORBAGS 194346136460 2.96 X', cents: 296, taxable: true },
        {
          text: 'SBR 8OZ PN 040822346130 F 2.97 N',
          cents: 297,
          taxable: false,
        },
        { text: 'CASCADE GEL 037000338400 6.94 X', cents: 694, taxable: true },
        {
          text: 'GV WHT BREAD 078742370712 F 1.42 O',
          cents: 142,
          taxable: false,
        },
      ];
      const { taxability, reasons } = corroborate(lines, 149, [
        { baseCents: null, ratePercent: 7, taxCents: 149 },
      ]);
      expect(reasons).toEqual(['printed-rate']);
      expect(taxability).toEqual([null, null, null, null]);
    });

    it('never authors a taxability the model did not report', () => {
      // Detection only. The arithmetic exists to contradict an answer, never to
      // supply one: a receipt whose every line reads null stays null, however
      // well the money would have fitted.
      const { taxability, reasons } = corroborate(
        [
          { text: 'DISPSTORBAGS 2.96 X', cents: 296, taxable: null },
          { text: 'MILK 3.48 F', cents: 348, taxable: null },
        ],
        21,
        [],
      );
      expect(taxability).toEqual([null, null]);
      expect(reasons).toEqual(['no-taxable-base']);
    });

    it('withdraws when the receipt charged tax and the claim taxes nothing', () => {
      const { taxability, reasons } = corroborate(
        [
          { text: 'DISPSTORBAGS 2.96 X', cents: 296, taxable: false },
          { text: 'MILK 3.48 F', cents: 348, taxable: false },
        ],
        21,
        [],
      );
      expect(reasons).toEqual(['no-taxable-base']);
      expect(taxability).toEqual([null, null]);
    });

    it('withdraws when the claim taxes lines on a receipt that printed no tax', () => {
      const { taxability, reasons } = corroborate(
        [{ text: 'DRIP COFFEE 4.00 N', cents: 400, taxable: true }],
        0,
        [],
      );
      expect(reasons).toEqual(['no-printed-tax']);
      expect(taxability).toEqual([null]);
    });

    it('leaves a tax-free receipt alone', () => {
      const { taxability, reasons } = corroborate(
        [{ text: 'DRIP COFFEE 4.00 N', cents: 400, taxable: false }],
        0,
        [],
      );
      expect(reasons).toEqual([]);
      expect(taxability).toEqual([false]);
    });
  });

  describe('the parse seam applies it', () => {
    const parseTaxability = (
      lines: Array<Record<string, unknown>>,
      over: Record<string, unknown> = {},
    ): Array<boolean | null | undefined> => {
      const normalized = normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        ...over,
        lineItems: lines.map((line, index) => ({
          ...STUB_PARSE_DEFAULT.lineItems[0],
          lineNo: index + 1,
          ...line,
        })),
      });
      const parsed = receiptParseResultSchema.safeParse(normalized);
      expect(parsed.success).toBe(true);
      return parsed.success
        ? parsed.data.lineItems.map((line) => line.isTaxable)
        : [];
    };

    it('withdraws through the seam the live path uses', () => {
      expect(
        parseTaxability(
          [
            {
              rawText: 'DISPSTORBAGS 194346136460 2.96 X',
              totalPriceCents: 296,
              isTaxable: true,
            },
            {
              rawText: 'GV WHT BREAD 078742370712 F 1.42 X',
              totalPriceCents: 142,
              isTaxable: false,
            },
          ],
          {
            taxCents: 31,
            printedTaxBlocks: [
              { baseCents: null, ratePercent: 7, taxCents: 31 },
            ],
          },
        ),
      ).toEqual([null, null]);
    });

    it('keeps a claim the receipt supports', () => {
      expect(
        parseTaxability(
          [
            {
              rawText: 'DISPSTORBAGS 194346136460 2.96 X',
              totalPriceCents: 296,
              isTaxable: true,
            },
            {
              rawText: 'GV WHT BREAD 078742370712 F 1.42 O',
              totalPriceCents: 142,
              isTaxable: false,
            },
          ],
          {
            taxCents: 21,
            printedTaxBlocks: [
              { baseCents: 296, ratePercent: 7, taxCents: 21 },
            ],
          },
        ),
      ).toEqual([true, false]);
    });

    it('reads past a malformed printed tax block instead of throwing', () => {
      // The repair seam runs BEFORE validation, so `printedTaxBlocks` can hold
      // anything at all. A junk entry is skipped and the readable block still
      // speaks: 2.96 at the 7% it prints is 0.2072, which is the 0.21 the
      // receipt charged, so the line keeps its taxability. Zod then rejects the
      // parse on its own, which is the division of labour everywhere in here.
      const normalized = normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        taxCents: 21,
        printedTaxBlocks: [
          null,
          'TAX 0.21',
          { baseCents: '296', ratePercent: 7, taxCents: 21 },
        ],
        lineItems: [
          {
            ...STUB_PARSE_DEFAULT.lineItems[0],
            rawText: 'DISPSTORBAGS 194346136460 2.96 X',
            totalPriceCents: 296,
            isTaxable: true,
          },
        ],
      }) as Record<string, unknown>;
      const lines = normalized['lineItems'] as Array<Record<string, unknown>>;
      expect(lines[0]!['isTaxable']).toBe(true);
      expect(receiptParseResultSchema.safeParse(normalized).success).toBe(
        false,
      );
    });

    it('rejects a transcribed code instead of storing it as a truthy value', () => {
      const codeInsteadOfBoolean = normalizeReceiptParseOutput({
        ...STUB_PARSE_DEFAULT,
        lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], isTaxable: 'X' }],
      });
      expect(
        receiptParseResultSchema.safeParse(codeInsteadOfBoolean).success,
      ).toBe(false);
    });

    it('writes the interpreted taxability onto every stored line', async () => {
      receiptParseCompleteMock.mockClear();
      await receiptParseService.runReceiptParse({
        receiptId: '11111111-1111-4111-8111-111111111111',
        budgetId: '22222222-2222-4222-8222-222222222222',
        pgUserId: '33333333-3333-4333-8333-333333333333',
        firebaseUid: 'firebase-user',
        correlationId: 'receipt-correlation',
        imagePath: 'unused.jpg',
        imageSha256: 'fixture-sha',
        imageBase64: 'fixture-image',
      });
      const lines = (
        receiptParseCompleteMock.mock.calls[0] as unknown[]
      )[4] as Array<{ taxable: boolean | null }>;
      expect(lines.map((stored) => stored.taxable)).toEqual(
        STUB_PARSE_DEFAULT.lineItems.map((line) => line.isTaxable),
      );
      expect(lines.map((stored) => stored.taxable)).toEqual([
        false,
        false,
        true,
      ]);
    });
  });
});

describe('the name memory reaches the stored line (S7b, I.3)', () => {
  /**
   * Run the worker over the default fixture with `remembered` in the memory.
   *
   * `byCode` / `byLabel` are what THIS BUDGET remembers - a correction made
   * here. `personal` is what the SCANNER remembers from their own budgets,
   * which the read merges on top for display (B4) and which may never be
   * persisted into this budget's rows (B5). The mock reproduces both halves of
   * the real read's answer, merge included, so a test can tell the two apart.
   */
  async function parseWith(remembered: {
    byCode?: Map<string, string>;
    byLabel?: Map<string, string>;
    personal?: {
      byCode?: Map<string, string>;
      byLabel?: Map<string, string>;
    };
  }) {
    receiptParseCompleteMock.mockClear();
    receiptParseRememberedNamesMock.mockClear();
    const budgetOwned = {
      byCode: remembered.byCode ?? new Map<string, string>(),
      byLabel: remembered.byLabel ?? new Map<string, string>(),
    };
    const personal = {
      byCode: remembered.personal?.byCode ?? new Map<string, string>(),
      byLabel: remembered.personal?.byLabel ?? new Map<string, string>(),
    };
    receiptParseRememberedNamesMock.mockImplementationOnce(async () => ({
      // The merged view, the person's answer winning per key (R2).
      byCode: new Map([...budgetOwned.byCode, ...personal.byCode]),
      byLabel: new Map([...budgetOwned.byLabel, ...personal.byLabel]),
      budgetOwned,
    }));

    await receiptParseService.runReceiptParse({
      receiptId: '11111111-1111-4111-8111-111111111111',
      budgetId: '22222222-2222-4222-8222-222222222222',
      pgUserId: '33333333-3333-4333-8333-333333333333',
      firebaseUid: 'firebase-user',
      imagePath: 'unused.jpg',
      imageSha256: 'fixture-sha',
      imageBase64: 'fixture-image',
    });

    return (receiptParseCompleteMock.mock.calls[0] as unknown[])[4] as Array<{
      nm?: string;
      prod?: string;
      qty?: number;
      unit?: string;
      raw: string;
    }>;
  }

  it("replaces the model's name for a code this budget already named", async () => {
    const lines = await parseWith({
      byCode: new Map([['007874200011', 'Whole Milk (the good one)']]),
    });

    // The memory is read for THIS budget and this user, with the LINES the scan
    // produced (both keys come off them) and the receipt's own merchant, which
    // is what scopes the label key (I7).
    const [pgUserId, budgetId, lineArg, merchant] =
      receiptParseRememberedNamesMock.mock.calls[0] as unknown[];
    expect(pgUserId).toBe('33333333-3333-4333-8333-333333333333');
    expect(budgetId).toBe('22222222-2222-4222-8222-222222222222');
    // The LINES, not a list of codes: `rawText` is what the label key is
    // derived from, so a caller passing codes alone could never resolve an
    // uncoded line.
    expect(lineArg).toEqual(STUB_PARSE_DEFAULT.lineItems);
    expect(merchant).toBe('WALMART');

    expect(lines[0]!.nm).toBe('Whole Milk (the good one)');
    // The line the memory did not name is the parser's answer, and nothing the
    // rollups key on moved on either line (D3).
    expect(lines[1]!.nm).toBe('Bananas');
    expect(lines[0]!.prod).toBe('milk');
    expect(lines[0]!.qty).toBe(1);
    expect(lines[0]!.unit).toBe('gal');
  });

  it("replaces the model's name on a line that prints NO code (I.3)", async () => {
    // The fixture's third line prints no product code, so the label the
    // register printed is its only identity - the case at five of the six
    // sampled chains, and the one the worker could not answer before.
    const lines = await parseWith({
      byLabel: new Map([['HP PRINTER PAPER', 'HP Multipurpose Paper']]),
    });

    expect(lines[2]!.nm).toBe('HP Multipurpose Paper');
    // The coded lines are untouched, and so is everything the rollups key on.
    expect(lines[0]!.nm).toBe('Great Value 2% Milk');
    expect(lines[2]!.prod).toBe('printer paper');
    expect(lines[2]!.qty).toBe(1);
    expect(lines[2]!.unit).toBe('ea');
    // The printed line is the KEY, so the substitution must not rewrite it.
    expect(lines[2]!.raw).toBe('HP PRINTER PAPER');
  });

  it("stores nothing resolved from the SCANNER'S OWN memory (B5)", async () => {
    // The leak this closes. Since migration 135 the read answers with the
    // person's rows from EVERY budget they have corrected in (B4), and this
    // worker writes what it resolves into `name_normalized` - a stored column
    // every member of a shared budget reads. Persisting the merged answer
    // therefore publishes one member's private name to the household, under a
    // row that looks exactly like a name the scanner read. Only a correction
    // made in THIS budget may be stored; the person's own name still reaches
    // them, resolved at read time in whatever budget they open.
    const lines = await parseWith({
      personal: { byCode: new Map([['007874200011', 'My own private name']]) },
      byLabel: new Map([['HP PRINTER PAPER', 'The household name']]),
    });

    expect(lines[0]!.nm).toBe('Great Value 2% Milk');
    // ...and the budget's own correction, read in the same answer, still lands:
    // this refuses the person's row, it does not stop persisting altogether.
    expect(lines[2]!.nm).toBe('The household name');
  });
});

describe('production receipt parse request contract', () => {
  it('uses the exported request constants and parses the tracked response', async () => {
    receiptParseGetCompletionMock.mockClear();
    receiptParseCompleteMock.mockClear();
    receiptParseFailMock.mockClear();

    await receiptParseService.runReceiptParse({
      receiptId: '11111111-1111-4111-8111-111111111111',
      budgetId: '22222222-2222-4222-8222-222222222222',
      pgUserId: '33333333-3333-4333-8333-333333333333',
      firebaseUid: 'firebase-user',
      correlationId: 'receipt-correlation',
      imagePath: 'unused.jpg',
      imageSha256: 'fixture-sha',
      imageBase64: 'fixture-image',
    });

    expect(receiptParseGetCompletionMock).toHaveBeenCalledTimes(1);
    const args = receiptParseGetCompletionMock.mock.calls[0] as unknown[];
    expect(args[3]).toBe(receiptParseService.RECEIPT_PARSE_REASONING_LEVEL);
    expect(args[4]).toBe(receiptParseService.RECEIPT_PARSE_TEMPERATURE);
    expect(args[8]).toBe(receiptParseService.RECEIPT_PARSE_THINKING_BUDGET);
    expect(receiptParseCompleteMock).toHaveBeenCalledTimes(1);
    expect(receiptParseFailMock).not.toHaveBeenCalled();
  });
});

describe('taxonomy clamp (D9)', () => {
  it('keeps taxonomy members, clamps drift to other', () => {
    expect(normalizeCanonicalProduct('milk')).toBe('milk');
    expect(normalizeCanonicalProduct('Milk ')).toBe('milk');
    expect(normalizeCanonicalProduct('2% dairy beverage')).toBe('other');
    expect(normalizeCanonicalProduct(null)).toBeUndefined();
  });
});

describe('multi-segment parse prompt (long receipts)', () => {
  it('single image has no merge instruction; segments add it + ordered photos', async () => {
    const { buildParseMessagesForEval } = receiptParseService;
    const single = buildParseMessagesForEval('img1');
    expect(single).toHaveLength(2);
    expect(single[0].content).not.toContain('OVERLAPPING');

    const multi = buildParseMessagesForEval('img1', ['img2', 'img3']);
    expect(multi).toHaveLength(4); // system + 3 photos
    expect(multi[0].content).toContain('ONE long receipt');
    expect(multi[0].content).toContain('exactly once');
    expect(multi[1].content).toContain('Photo 1');
    expect(multi[2].content).toContain('Photo 2');
    expect(multi[2].imageBase64).toBe('img2');
    expect(multi[3].content).toContain('Photo 3');
    expect(multi[3].imageBase64).toBe('img3');
  });
});

describe('Gemini wire schema (stripBoundsForGemini)', () => {
  it('strips grammar-budget bound keywords but keeps structure', () => {
    const json = JSON.stringify(receiptParseJsonSchema);
    // Bounds that blow Gemini's constrained-decoding grammar (the
    // golden suite found maxItems + complex items = 400) or are noise
    for (const banned of [
      '"maxItems"',
      '"minItems"',
      '"maxLength"',
      '"minLength"',
      '"minimum"',
      '"maximum"',
      '"$schema"',
    ]) {
      expect(json).not.toContain(banned);
    }
    // Structure the model needs stays intact
    expect(json).toContain('"anyOf"');
    expect(json).toContain('"pattern"');
    expect(json).toContain('"required"');
    // The receipt contract carries no enum of its own any more (per-line
    // taxability became an interpreted boolean, D-072), so the stripper's
    // enum handling is proven directly rather than incidentally.
    expect(
      stripBoundsForGemini({
        type: 'string',
        enum: ['A', 'B'],
        maxLength: 1,
      }),
    ).toEqual({ type: 'string', enum: ['A', 'B'] });
    const lineItems = (
      receiptParseJsonSchema as {
        properties: { lineItems: { items: { required: string[] } } };
      }
    ).properties.lineItems;
    expect(lineItems.items.required).toContain('totalPriceCents');
  });

  it('the Zod schema still enforces the stripped bounds on our side', () => {
    const tooManyLines = {
      ...STUB_PARSE_DEFAULT,
      lineItems: Array.from({ length: 201 }, (_, i) => ({
        ...STUB_PARSE_DEFAULT.lineItems[0],
        lineNo: i + 1,
      })),
    };
    expect(receiptParseResultSchema.safeParse(tooManyLines).success).toBe(
      false,
    );
  });
});

describe('a wrapped printed description is ONE line item (R21)', () => {
  // The repair seam's half of R21. The prompt asks the model to fold a wrap;
  // this is what happens when it does not, and the point is CONVERGENCE - the
  // stored line is the same either way, so an identity key built from rawText
  // does not move between two visits because one response split what the other
  // joined.
  //
  // The printed text here is deliberately generic. The committed auto-parts
  // fixture's own wrap is asserted against its own expectation file, in
  // `receipt-golden-runner.test.ts`; repeating it here would test the fixture
  // twice and the mechanism once.
  const parseOf = (lines: Array<Record<string, unknown>>): unknown =>
    normalizeReceiptParseOutput({
      merchant: 'Test Store',
      taxCents: null,
      lineItems: lines,
    });

  const linesOf = (parsed: unknown): Array<Record<string, unknown>> =>
    (parsed as { lineItems: Array<Record<string, unknown>> }).lineItems;

  const pricedLine = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    lineNo: 1,
    rawText: 'HANDLE ASSEMBLY REAR',
    upc: null,
    name: 'Rear Handle Assembly',
    brand: null,
    canonicalProduct: null,
    quantity: 1,
    unit: null,
    unitPriceCents: null,
    totalPriceCents: 1999,
    isDiscount: false,
    isTaxable: null,
    categoryHint: null,
    ...overrides,
  });

  /** A tail the register printed with no number on it at all. */
  const continuationLine = (
    lineNo: number,
    rawText: string,
  ): Record<string, unknown> => ({
    ...pricedLine(),
    lineNo,
    rawText,
    name: null,
    quantity: null,
    totalPriceCents: 0,
  });

  it('folds the tails into the priced line, keeps its money, and renumbers what survives', () => {
    const lines = linesOf(
      parseOf([
        pricedLine(),
        continuationLine(2, 'STAINLESS'),
        continuationLine(3, 'DRIVER SIDE, EACH'),
        {
          ...pricedLine(),
          lineNo: 4,
          rawText: 'COURTESY REDUCTION -$2.00',
          name: null,
          totalPriceCents: 200,
          isDiscount: true,
        },
      ]),
    );

    // ONE item for the wrap, and the reduction still its own line.
    expect(lines).toHaveLength(2);
    // The money is the priced line's, untouched by the fold.
    expect(lines[0]!['totalPriceCents']).toBe(1999);
    expect(lines[1]!['totalPriceCents']).toBe(200);
    expect(lines[1]!['isDiscount']).toBe(true);
    // Every printed line of the wrap survives, in printed order, on the one
    // item - the words the first line ran out of room for are exactly what the
    // identity layer needs.
    expect(lines[0]!['rawText']).toBe(
      'HANDLE ASSEMBLY REAR STAINLESS DRIVER SIDE, EACH',
    );
    // The printed positions stay contiguous, so a fixture (and every reader
    // that walks lineNo) still finds the reduction where the receipt put it.
    expect(lines.map((line) => line['lineNo'])).toEqual([1, 2]);
  });

  it('refuses every line the register printed a number on', () => {
    // A line carrying a digit is the register stating something it worked out:
    // a count, a rate, an amount, a code, a points multiplier. None of them is
    // a description tail, and folding one would move a printed value into
    // another product's text. Drawn from the shapes the ground truth records.
    const STATES_A_NUMBER = [
      '2 @ 3.97',
      '2.34 LB @ 0.58 /LB',
      '1 @ 2 FOR 3.00',
      'EMP REWARDS NP 0.00 F',
      'SC eCpn 4X Points',
      'SBR 8OZ PN 040822346130',
    ];
    for (const printed of STATES_A_NUMBER) {
      const lines = linesOf(
        parseOf([pricedLine(), continuationLine(2, printed)]),
      );
      expect({ printed, kept: lines.length }).toEqual({ printed, kept: 2 });
      expect(lines[0]!['rawText']).toBe('HANDLE ASSEMBLY REAR');
    }
    // The control: strip the numbers off one of them and it folds, so the
    // refusals above are the digit and not the words around it.
    expect(
      linesOf(parseOf([pricedLine(), continuationLine(2, 'SC eCpn Points')])),
    ).toHaveLength(1);
  });

  it('folds onto a priced line only, and never onto nothing', () => {
    // Nothing above it: the tail is the first thing the parse returned, so
    // there is no item it could belong to.
    expect(
      linesOf(parseOf([continuationLine(1, 'STAINLESS'), pricedLine()])),
    ).toHaveLength(2);
    // Nothing priced above it: a run of moneyless lines must not accumulate
    // onto something that was never an item either.
    expect(
      linesOf(
        parseOf([
          { ...pricedLine(), totalPriceCents: 0, name: null },
          continuationLine(2, 'STAINLESS'),
        ]),
      ),
    ).toHaveLength(2);
    // And a tail is never joined to the line BELOW it: a receipt prints the
    // money first and the overflow after, so downwards would take one
    // product's words onto the next.
    const belowOnly = linesOf(
      parseOf([
        { ...pricedLine(), totalPriceCents: 0, name: null },
        { ...pricedLine(), lineNo: 2, rawText: 'WIPER BLADE 22IN' },
      ]),
    );
    expect(belowOnly[1]!['rawText']).toBe('WIPER BLADE 22IN');
  });

  it('builds no rawText the contract would then reject', () => {
    // The merge is the one place in the pipeline that CONSTRUCTS a rawText
    // rather than transcribing one, so it is the one place that can build a
    // line too long for the schema - which would fail the whole billed parse,
    // not the line.
    const head = 'WIDE DESCRIPTION THAT FILLS THE COLUMN '
      .repeat(5)
      .slice(0, 195);
    const lines = linesOf(
      parseOf([
        pricedLine({ rawText: head }),
        continuationLine(2, 'CONTINUED ONTO THE NEXT PRINTED LINE'),
      ]),
    );
    expect(lines).toHaveLength(1);
    expect((lines[0]!['rawText'] as string).length).toBe(
      RECEIPT_RAW_TEXT_MAX_LENGTH,
    );
    expect(receiptParseLineSchema.safeParse(lines[0]).success).toBe(true);
  });
});
