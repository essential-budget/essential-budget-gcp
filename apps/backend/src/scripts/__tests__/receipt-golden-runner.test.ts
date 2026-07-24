import { describe, expect, it } from 'bun:test';
import {
  compareReceiptGoldenResult,
  main as runReceiptParseGolden,
  parseReceiptGoldenArguments,
  serializeReceiptParseGoldenReport,
  type ReceiptParseGoldenReport,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';

describe('real receipt golden comparator', () => {
  it('preserves exact subset, case-insensitive merchant, and line comparisons', () => {
    const mismatches = compareReceiptGoldenResult(
      {
        merchant: 'PRIVATE FIXTURE MERCHANT',
        totalCents: 1_234,
        minConfidence: 0.9,
        lineItemCount: 2,
        lineItems: [
          { lineNo: 1, totalPriceCents: 500 },
          { lineNo: 2, canonicalProduct: 'private-fixture-product' },
        ],
      },
      {
        merchant: 'private fixture merchant',
        totalCents: 1_235,
        confidence: 0.8,
        lineItems: [{ lineNo: 1, totalPriceCents: 501 }],
      },
    );

    expect(mismatches).toEqual([
      'top_level_field',
      'confidence_floor',
      'line_item_count',
      'line_item_field',
      'missing_line_item',
    ]);
  });

  it('returns no mismatch for an exact expected subset', () => {
    expect(
      compareReceiptGoldenResult(
        {
          merchant: 'Example Store',
          totalCents: 2_500,
          lineItems: [{ lineNo: 1, totalPriceCents: 2_500 }],
        },
        {
          merchant: 'EXAMPLE STORE',
          totalCents: 2_500,
          currency: 'USD',
          confidence: 0.95,
          lineItems: [{ lineNo: 1, totalPriceCents: 2_500 }],
        },
      ),
    ).toEqual([]);
  });

  it('fails closed when requested confidence or line items are absent', () => {
    expect(
      compareReceiptGoldenResult({ minConfidence: 0.9, lineItemCount: 1 }, {}),
    ).toEqual(['confidence_floor', 'line_item_count']);
  });

  it('serializes aggregate counts without fixture or prediction content', () => {
    const report: ReceiptParseGoldenReport = {
      schemaVersion: 1,
      suite: 'receipt-parse-fidelity',
      evaluationMode: 'live',
      filterApplied: true,
      fixtureCount: 2,
      passedFixtureCount: 1,
      failedFixtureCount: 1,
      mismatchCounts: {
        fixture_definition: 0,
        fixture_read: 0,
        provider_or_schema: 0,
        top_level_field: 1,
        confidence_floor: 0,
        line_item_count: 0,
        missing_line_item: 0,
        line_item_field: 0,
      },
    };
    Object.assign(report, {
      fixtureName: 'PRIVATE FIXTURE MERCHANT',
      actual: 'private-fixture-product',
    });
    Object.assign(report.mismatchCounts, {
      expected: 'private nested value',
    });
    const serialized = serializeReceiptParseGoldenReport(report);
    expect(serialized).not.toContain('PRIVATE FIXTURE MERCHANT');
    expect(serialized).not.toContain('private-fixture-product');
    expect(serialized).not.toContain('fixtureName');
    expect(serialized).not.toContain('expected');
    expect(serialized).not.toContain('actual');
  });
});

describe('real receipt golden arguments', () => {
  it('accepts live only as an argument and reads a private environment filter', () => {
    expect(
      parseReceiptGoldenArguments(['--live'], {
        RECEIPT_PARSE_FILTER: ' diner ',
      }),
    ).toEqual({ liveRequested: true, filter: 'diner', model: undefined });
    expect(parseReceiptGoldenArguments(['--live'])).toEqual({
      liveRequested: true,
      filter: undefined,
      model: undefined,
    });
    expect(() => parseReceiptGoldenArguments(['diner'])).toThrow();
    expect(() => parseReceiptGoldenArguments(['--filter=diner'])).toThrow();
    expect(() => parseReceiptGoldenArguments(['--live', '--live'])).toThrow();
    expect(() =>
      parseReceiptGoldenArguments(['--live'], {
        RECEIPT_PARSE_FILTER: 'x'.repeat(201),
      }),
    ).toThrow('too long');
  });

  it('accepts only an exact pinned benchmark model override', () => {
    expect(
      parseReceiptGoldenArguments(['--live', '--model=gemini-3.6-flash']).model,
    ).toBe('gemini-3.6-flash');
    expect(() =>
      parseReceiptGoldenArguments([
        '--live',
        '--model=gemini-3.6-flash-latest',
      ]),
    ).toThrow();
    expect(() =>
      parseReceiptGoldenArguments([
        '--live',
        '--model=gemini-3.6-flash',
        '--model=gemini-3.5-flash',
      ]),
    ).toThrow('Duplicate model');
  });

  it('rejects the live command before fixture discovery in CI', async () => {
    await expect(
      runReceiptParseGolden(['--live'], {
        RECEIPT_PARSE_LIVE_PROVIDER: '1',
        GEMINI_API_KEY: 'unused-test-key',
        CI: 'true',
      }),
    ).rejects.toThrow('disabled in CI');
  });
});
