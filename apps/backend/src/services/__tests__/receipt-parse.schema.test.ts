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
  readPrintedTaxability,
  stripCodeFromName,
  receiptParseResultSchema,
  stripBoundsForGemini,
  PARSE_CONFIDENCE_THRESHOLD,
  type ReceiptParseResult,
} from '../receipt-parse.schema';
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
/** The per-budget name memory read (S7b/I.3). Empty under both keys by
 * default: these tests are about the parse itself, and the memory's own
 * behaviour is covered in receipt-name-memory tests. */
const receiptParseRememberedNamesMock = mock(async (..._args: unknown[]) => ({
  byCode: new Map<string, string>(),
  byLabel: new Map<string, string>(),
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

describe('per-line taxability (D-072)', () => {
  // A Walmart line prints TWO independent marks: a food / SNAP flag between the
  // code and the price, and the real tax code after the price. The prompt used
  // to define taxability as "T = taxable, F = not", so the model read the food
  // column - which agrees with taxability only in a state that does not tax
  // groceries, and disagrees on every food line in one that does.
  const PRINTED: Array<[string, boolean | null, string]> = [
    // The receipt that opened the defect, verbatim.
    ['DISPSTORBAGS 194346136460 2.96 X', true, 'no food flag, taxed'],
    ['SBR 8OZ PN 040822346130 F 2.97 N', false, 'food flag then tax code'],
    ['PINEAPPLE 744300887036 F 1.89 O', false, 'zero-rated food'],
    ['CASCADE GEL 037000338400 6.94 X', true, 'non-grocery, taxed'],
    ['2.34 lb @ 0.58 /lb 1.36 O', false, 'weighed line continuation'],
    // The classic two-letter notation the old prompt described.
    ['COKE 3.50 T', true, 'T/F pair, taxed'],
    ['MILK 3.48 F', false, 'T/F pair, not taxed'],
    ['SOAP 2.96X', true, 'code printed against the price'],
    ['SOAP 2.96 x', true, 'lower-cased code'],
    ['PANE 12,50 T', true, 'comma decimal separator'],
    // Nothing that is not a tax code may read as one.
    ['SODA 1.99 A', null, 'rate-class letter is not evidence'],
    ['BURGER 18.00', null, 'no code printed'],
    ['CHIPS 2.99 EA', null, 'a unit suffix is not a code'],
    ['KLX FCL TISS 4X', null, 'a pack size is not a code'],
    ['BANANAS 000000004011 F', null, 'the food flag alone is not a tax code'],
    ['TOTAL 60.01', null, 'a total is not a line'],
  ];

  for (const [rawText, expected, why] of PRINTED) {
    it(`reads "${rawText}" as ${String(expected)} (${why})`, () => {
      expect(readPrintedTaxability(rawText)).toBe(expected);
    });
  }

  it('reads nothing from a non-string rawText', () => {
    expect(readPrintedTaxability(null)).toBeNull();
    expect(readPrintedTaxability(42)).toBeNull();
    expect(readPrintedTaxability(undefined)).toBeNull();
  });

  const parseTaxability = (
    over: Record<string, unknown>,
  ): boolean | null | undefined => {
    const normalized = normalizeReceiptParseOutput({
      ...STUB_PARSE_DEFAULT,
      lineItems: [{ ...STUB_PARSE_DEFAULT.lineItems[0], ...over }],
    });
    const parsed = receiptParseResultSchema.safeParse(normalized);
    expect(parsed.success).toBe(true);
    return parsed.success ? parsed.data.lineItems[0].isTaxable : undefined;
  };

  it('withdraws a taxability the printed line contradicts', () => {
    // The defect, in a state that taxes groceries: the model reads the `F`
    // before the price and reports "not taxed" on a line the register taxed.
    // The answer cannot be trusted, so the line records nothing rather than a
    // wrong value the tax report would total up.
    expect(
      parseTaxability({
        rawText: 'GV 2% MLK GAL 078742021126 F 3.18 X',
        isTaxable: false,
      }),
    ).toBeNull();
    expect(
      parseTaxability({ rawText: 'CASCADE GEL 6.94 N', isTaxable: true }),
    ).toBeNull();
  });

  it('keeps a taxability the printed line agrees with', () => {
    expect(
      parseTaxability({
        rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
        isTaxable: false,
      }),
    ).toBe(false);
    expect(
      parseTaxability({
        rawText: 'DISPSTORBAGS 194346136460 2.96 X',
        isTaxable: true,
      }),
    ).toBe(true);
  });

  it('keeps the model answer when the line prints no code it can read', () => {
    // Most receipts print no per-line tax code at all, and an unrecognized
    // letter is not evidence either. Neither is a reason to discard a read.
    expect(
      parseTaxability({ rawText: 'BURGER DELUXE 18.00', isTaxable: true }),
    ).toBe(true);
    expect(parseTaxability({ rawText: 'SODA 1.99 A', isTaxable: false })).toBe(
      false,
    );
  });

  it('never supplies a taxability the model did not report', () => {
    // Detection only: the notation table exists to contradict an answer, not to
    // author one. Reading `X` as "taxed" for every register would be the
    // merchant-specific mapping this contract deliberately does not make.
    expect(
      parseTaxability({ rawText: 'DISPSTORBAGS 2.96 X', isTaxable: null }),
    ).toBeNull();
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
    expect(lines.map((stored) => stored.taxable)).toEqual([false, false, true]);
  });
});

describe('the name memory reaches the stored line (S7b, I.3)', () => {
  /** Run the worker over the default fixture with `remembered` in the memory. */
  async function parseWith(remembered: {
    byCode?: Map<string, string>;
    byLabel?: Map<string, string>;
  }) {
    receiptParseCompleteMock.mockClear();
    receiptParseRememberedNamesMock.mockClear();
    receiptParseRememberedNamesMock.mockImplementationOnce(async () => ({
      byCode: remembered.byCode ?? new Map<string, string>(),
      byLabel: remembered.byLabel ?? new Map<string, string>(),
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
