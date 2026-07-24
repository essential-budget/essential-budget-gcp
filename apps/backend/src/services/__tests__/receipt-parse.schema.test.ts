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
  receiptParseResultSchema,
  PARSE_CONFIDENCE_THRESHOLD,
  type ReceiptParseResult,
} from '../receipt-parse.schema';
import { STUB_PARSE_DEFAULT } from '../receipt-parse.stub';
import { normalizeCanonicalProduct } from '@my-eb-app/shared';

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
    name: null,
    brand: null,
    canonicalProduct: null,
    quantity: null,
    unit: null,
    unitPriceCents: null,
    isDiscount: false,
    taxabilityCode: null,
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
    expect(json).toContain('"enum"');
    expect(json).toContain('"pattern"');
    expect(json).toContain('"required"');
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
