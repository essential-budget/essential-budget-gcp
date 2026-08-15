import { describe, expect, it } from 'bun:test';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { normalizeCanonicalProduct, PRODUCT_TAXONOMY } from '@my-eb-app/shared';
import {
  addReceiptIdentityTally,
  applyRecordedIdentityBaseline,
  compareReceiptGoldenResult,
  createEmptyReceiptIdentityTally,
  createReceiptIdentityConvergence,
  createReceiptIdentityMissLog,
  evaluateReceiptGoldenFixture,
  evaluateReceiptIdentity,
  findReceiptIdentityThresholdFailures,
  identityFloorsAboveCap,
  main as runReceiptParseGolden,
  normalizeIdentityText,
  parseReceiptGoldenArguments,
  parseReceiptIdentityExpectation,
  receiptIdentityAccuracy,
  receiptIdentityConvergenceStop,
  parseReceiptGoldenDiagnoseRuns,
  recordedIdentityBaseline,
  recordReceiptIdentityConvergenceRun,
  recordReceiptIdentityOutcomes,
  RECEIPT_IDENTITY_CANONICAL_FALLBACK,
  RECEIPT_IDENTITY_CONVERGENCE,
  RECEIPT_IDENTITY_DIAGNOSE_RUNS,
  RECEIPT_IDENTITY_FIELDS,
  RECEIPT_IDENTITY_MAX_THRESHOLD,
  scoreReceiptIdentity,
  serializeReceiptParseGoldenReport,
  tallyReceiptIdentityOutcomes,
  toReceiptIdentityDiagnosis,
  toReceiptIdentityReport,
  type ReceiptGoldenExpected,
  type ReceiptGoldenFixture,
  type ReceiptIdentityConvergenceStop,
  type ReceiptIdentityExpectation,
  type ReceiptIdentityTally,
  type ReceiptParseGoldenReport,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import { readPrintedFixtureLines } from '../../../../../scripts/testing/receipt-golden/build-reconstructed-fixture';
import {
  corroborateTaxability,
  normalizeReceiptParseOutput,
  readPrintedTaxMarks,
  TAX_CORROBORATION_TOLERANCE_CENTS,
  type ReceiptPrintedTaxBlock,
} from '../../services/receipt-parse.schema';
import {
  assessBrandConsistency,
  companyPrefixOf,
} from '../../services/receipt-product-identity';
import {
  fakeReceiptParser,
  fixtureExpectation,
  fixtureParse,
  FAKE_RECEIPT_PARSE_MODEL,
  HUMMUS_LINE,
  TOWELS_LINE,
} from './helpers/fake-receipt-parser';
import { buildParseMessages } from '../../services/receipt-parse.service';
import {
  ARIZONA_SPROUTS_LINES,
  ARIZONA_SPROUTS_TAX,
  PRINTED_SECTION_HEADINGS,
  SECTIONED_FIXTURES,
  STORE_NAMES,
} from './helpers/printed-sections';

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

  it('compares printed-text fields without asserting the printed casing', () => {
    expect(
      compareReceiptGoldenResult(
        { merchant: 'Walmart', storeCity: 'Bradenton', storeState: 'FL' },
        { merchant: 'WALMART', storeCity: 'BRADENTON', storeState: 'fl' },
      ),
    ).toEqual([]);
    expect(
      compareReceiptGoldenResult(
        { storeCity: 'Bradenton', storePostal: '34209' },
        { storeCity: 'Sarasota', storePostal: '34209' },
      ),
    ).toEqual(['top_level_field']);
  });

  it('checks whether the parse contradicts itself about a brand (S4)', () => {
    // Both lines were sold by the company that owns prefix 194346. The first
    // prints `GV`, which supports Great Value; the second prints nothing about
    // its maker, so "Ziploc" is a guess its sibling disagrees with. A real scan
    // does not act on that tier; this suite counts it, because a fixture's
    // correct reading is known and this is where the tier's false-positive
    // rate can be measured.
    const contradictingParse = {
      lineItems: [
        {
          lineNo: 1,
          rawText: 'GV PREM 6M 194346066780 8.97 X',
          upc: '194346066780',
          brand: 'Great Value',
        },
        {
          lineNo: 2,
          rawText: 'DISPSTORBAGS 194346136460 2.96 X',
          upc: '194346136460',
          brand: 'Ziploc',
        },
      ],
    };
    const agreeingParse = {
      lineItems: contradictingParse.lineItems.map((line) => ({
        ...line,
        brand: 'Great Value',
      })),
    };

    expect(
      compareReceiptGoldenResult({ brandConsistent: true }, agreeingParse),
    ).toEqual([]);
    expect(
      compareReceiptGoldenResult({ brandConsistent: true }, contradictingParse),
    ).toEqual(['brand_conflict']);
    // Asserted as an equality, so a fixture built to CONTAIN a contradiction
    // fails when the check does not fire. Without this direction the
    // expectation would pass on a check that never ran.
    expect(
      compareReceiptGoldenResult({ brandConsistent: false }, agreeingParse),
    ).toEqual(['brand_conflict']);
    expect(
      compareReceiptGoldenResult(
        { brandConsistent: false },
        contradictingParse,
      ),
    ).toEqual([]);
    // The key is aggregate, never compared as a top-level parse field.
    expect(compareReceiptGoldenResult({}, contradictingParse)).toEqual([]);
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
      identityFixtureCount: 1,
      mismatchCounts: {
        fixture_definition: 0,
        fixture_read: 0,
        provider_or_schema: 0,
        top_level_field: 1,
        confidence_floor: 0,
        line_item_count: 0,
        missing_line_item: 0,
        line_item_field: 0,
        identity_threshold: 1,
        brand_conflict: 0,
      },
      identityAccuracy: toReceiptIdentityReport(
        createEmptyReceiptIdentityTally(),
      ),
    };
    Object.assign(report, {
      fixtureName: 'PRIVATE FIXTURE MERCHANT',
      actual: 'private-fixture-product',
    });
    Object.assign(report.mismatchCounts, {
      expected: 'private nested value',
    });
    Object.assign(report.identityAccuracy.name, {
      worstFixture: 'private-fixture-name',
    });
    const serialized = serializeReceiptParseGoldenReport(report);
    expect(serialized).not.toContain('PRIVATE FIXTURE MERCHANT');
    expect(serialized).not.toContain('private-fixture-product');
    expect(serialized).not.toContain('private-fixture-name');
    expect(serialized).not.toContain('fixtureName');
    expect(serialized).not.toContain('worstFixture');
    expect(serialized).not.toContain('expected');
    expect(serialized).not.toContain('actual');
    expect(JSON.parse(serialized)).toMatchObject({
      mismatchCounts: { identity_threshold: 1 },
      identityAccuracy: { name: { scored: 0, matched: 0, accuracy: null } },
    });
  });
});

describe('real receipt golden arguments', () => {
  it('accepts live only as an argument and reads a private environment filter', () => {
    expect(
      parseReceiptGoldenArguments(['--live'], {
        RECEIPT_PARSE_FILTER: ' diner ',
      }),
    ).toEqual({
      liveRequested: true,
      recordBaseline: false,
      converge: false,
      diagnoseRuns: undefined,
      filter: 'diner',
      model: undefined,
    });
    expect(parseReceiptGoldenArguments(['--live'])).toEqual({
      liveRequested: true,
      recordBaseline: false,
      converge: false,
      diagnoseRuns: undefined,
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

  it('accepts the baseline recording flag once', () => {
    expect(
      parseReceiptGoldenArguments(['--live', '--record-baseline'])
        .recordBaseline,
    ).toBe(true);
    expect(() =>
      parseReceiptGoldenArguments([
        '--live',
        '--record-baseline',
        '--record-baseline',
      ]),
    ).toThrow('Duplicate record-baseline');
    expect(() => parseReceiptGoldenArguments(['--record-baselines'])).toThrow();
  });

  it('accepts the convergence flag once, and never beside per-run recording', () => {
    expect(parseReceiptGoldenArguments(['--live', '--converge']).converge).toBe(
      true,
    );
    expect(() =>
      parseReceiptGoldenArguments(['--live', '--converge', '--converge']),
    ).toThrow('Duplicate converge');
    // A convergence run pins once, from the worst of many runs. Recording each
    // run on the way there is "re-record until it passes" spelled as a flag.
    expect(() =>
      parseReceiptGoldenArguments([
        '--live',
        '--converge',
        '--record-baseline',
      ]),
    ).toThrow('cannot also record per run');
  });

  it('accepts a bounded diagnosis run count, and never beside a recording mode', () => {
    expect(
      parseReceiptGoldenArguments(['--live', '--diagnose']).diagnoseRuns,
    ).toBe(RECEIPT_IDENTITY_DIAGNOSE_RUNS);
    expect(
      parseReceiptGoldenArguments(['--live', '--diagnose=8']).diagnoseRuns,
    ).toBe(8);
    expect(() =>
      parseReceiptGoldenArguments(['--live', '--diagnose', '--diagnose=3']),
    ).toThrow('Duplicate diagnose');
    // Every run is a paid call per fixture, so the count is refused rather
    // than clamped: an operator must never learn the size of a bill from the
    // report it produced.
    expect(() => parseReceiptGoldenDiagnoseRuns('0')).toThrow('between 1');
    expect(() => parseReceiptGoldenDiagnoseRuns('2.5')).toThrow('between 1');
    expect(() => parseReceiptGoldenDiagnoseRuns('many')).toThrow('between 1');
    expect(() =>
      parseReceiptGoldenDiagnoseRuns(
        String(RECEIPT_IDENTITY_CONVERGENCE.maxRuns + 1),
      ),
    ).toThrow('between 1');
    expect(
      parseReceiptGoldenDiagnoseRuns(
        String(RECEIPT_IDENTITY_CONVERGENCE.maxRuns),
      ),
    ).toBe(RECEIPT_IDENTITY_CONVERGENCE.maxRuns);
    // A diagnosis is the command an operator reaches for while a number looks
    // wrong. It must not be able to move the bar the number looked wrong
    // against.
    expect(() =>
      parseReceiptGoldenArguments(['--live', '--diagnose', '--converge']),
    ).toThrow('cannot record a floor');
    expect(() =>
      parseReceiptGoldenArguments([
        '--live',
        '--diagnose',
        '--record-baseline',
      ]),
    ).toThrow('cannot record a floor');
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

const GROCERY_IDENTITY: ReceiptIdentityExpectation = {
  lines: [
    {
      // Hummus has no taxonomy bucket, so this line asserts no canonical
      // product: the clamp stores the fallback for a correct answer AND for
      // every wrong one, so an expectation there could not tell them apart.
      anchor: 'SBR 8OZ PN',
      upc: '040822346130',
      nameAllOf: ['sabra', 'hummus'],
      nameNoneOf: ['sweet baby ray'],
      quantity: 1,
    },
    {
      anchor: 'SBR 8OZ PN',
      upc: '040822346130',
      nameAllOf: ['sabra', 'hummus'],
      quantity: 1,
    },
    {
      anchor: 'GV PREM 6M',
      upc: '194346066780',
      canonicalAnyOf: ['paper towels'],
      quantity: null,
    },
    { anchor: 'DELI COUNTER', upc: null },
  ],
};

function groceryParse(
  lines: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return { lineItems: lines };
}

describe('receipt identity scoring', () => {
  it('scores every asserted field on the line that printed it', () => {
    const tally = scoreReceiptIdentity(
      GROCERY_IDENTITY,
      groceryParse([
        {
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          name: 'Sabra Roasted Pine Nut Hummus, 8 oz',
          canonicalProduct: 'dips',
          quantity: 1,
        },
        {
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          name: 'Sabra Hummus',
          quantity: 1,
        },
        {
          rawText: 'GV PREM 6M 194346066780 8.97 X',
          upc: '194346066780',
          name: 'Great Value Premium Paper Towels',
          canonicalProduct: 'Paper Towels',
          quantity: null,
        },
        {
          rawText: 'DELI COUNTER 4.25 N',
          upc: null,
          name: 'Deli Counter Item',
          quantity: 1,
        },
      ]),
    );

    // 'Paper Towels' is scored through the production clamp, which is what the
    // community rollups key on. 'dips' is not scored at all: its line asserts
    // no canonical, because the clamp stores the fallback for it either way.
    expect(tally).toEqual({
      upc: { scored: 4, matched: 4 },
      name: { scored: 2, matched: 2 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 1, matched: 1 },
      quantity: { scored: 3, matched: 3 },
      unit: { scored: 0, matched: 0 },
    });
  });

  it('counts the observed identity failures as wrong, not as unscored', () => {
    const tally = scoreReceiptIdentity(
      GROCERY_IDENTITY,
      groceryParse([
        {
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: null,
          name: "Sweet Baby Ray's Barbecue Sauce",
          canonicalProduct: 'condiments',
          quantity: 1,
        },
        {
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '40822346130',
          name: null,
          quantity: null,
        },
        {
          rawText: 'GV PREM 6M 194346066780 8.97 X',
          upc: '194346066780',
          canonicalProduct: 'buns and rolls',
          quantity: 6,
        },
        {
          rawText: 'DELI COUNTER 4.25 N',
          upc: '000000000000',
        },
      ]),
    );

    expect(tally).toEqual({
      upc: { scored: 4, matched: 1 },
      name: { scored: 2, matched: 0 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 1, matched: 0 },
      quantity: { scored: 3, matched: 1 },
      unit: { scored: 0, matched: 0 },
    });
    expect(receiptIdentityAccuracy(tally, 'name')).toBe(0);
    expect(receiptIdentityAccuracy(tally, 'upc')).toBe(0.25);
  });

  it('scores a line the parse never produced as wrong on every field', () => {
    const tally = scoreReceiptIdentity(
      {
        lines: [
          {
            anchor: 'KG SLTD STX',
            upc: '767707002140',
            nameAllOf: ['pretzel'],
            canonicalAnyOf: ['pretzels'],
            quantity: 1,
          },
        ],
      },
      groceryParse([
        { rawText: 'CASCADE GEL 037000338400 6.94 X', upc: '037000338400' },
      ]),
    );

    expect(tally).toEqual({
      upc: { scored: 1, matched: 0 },
      name: { scored: 1, matched: 0 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 1, matched: 0 },
      quantity: { scored: 1, matched: 0 },
      unit: { scored: 0, matched: 0 },
    });
  });

  it('scores a dropped line wrong even where the asserted value IS null', () => {
    // The two assertions that say "nothing should be here": no printed code on
    // a counter-weighed line, and D7's refused pack count on the paper towels.
    // An absent line has no code and no quantity either, so a comparison
    // against the missing line would call BOTH of them correct - and a model
    // that dropped or merged the line away would out-score one that misread
    // it, which is the opposite of what the metric must say.
    const tally = scoreReceiptIdentity(
      {
        lines: [
          { anchor: 'DELI COUNTER', upc: null },
          { anchor: 'GV PREM 6M', upc: '194346066780', quantity: null },
        ],
      },
      groceryParse([]),
    );

    expect(tally).toEqual({
      upc: { scored: 2, matched: 0 },
      name: { scored: 0, matched: 0 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 0 },
      unit: { scored: 0, matched: 0 },
    });
  });

  it('consumes a repeated printed line once per expectation', () => {
    const tally = scoreReceiptIdentity(
      { lines: GROCERY_IDENTITY.lines.slice(0, 2) },
      groceryParse([
        {
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          name: 'Sabra Hummus',
          quantity: 1,
        },
      ]),
    );

    // One printed line cannot satisfy two expectations: the collapsed second
    // line is a dropped line item, and it is scored as one.
    expect(tally.upc).toEqual({ scored: 2, matched: 1 });
    expect(tally.name).toEqual({ scored: 2, matched: 1 });
  });

  it('matches the printed line through model spacing and punctuation', () => {
    expect(normalizeIdentityText('  SBR   8OZ-PN  ')).toBe('sbr 8oz pn');
    expect(normalizeIdentityText('GV 2% MLK GAL')).toBe('gv 2% mlk gal');
    expect(normalizeIdentityText(42)).toBeNull();
    expect(normalizeIdentityText('   ')).toBeNull();

    const tally = scoreReceiptIdentity(
      { lines: [{ anchor: 'GV 2% MLK GAL', upc: '078742021126' }] },
      groceryParse([
        { rawText: 'gv  2%  mlk  gal 078742021126', upc: '078742021126' },
      ]),
    );
    expect(tally.upc).toEqual({ scored: 1, matched: 1 });
  });

  it('aggregates fixture tallies and reports a rounded rate per field', () => {
    const total = createEmptyReceiptIdentityTally();
    addReceiptIdentityTally(total, {
      upc: { scored: 2, matched: 2 },
      name: { scored: 3, matched: 1 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 0 },
      unit: { scored: 0, matched: 0 },
    });
    addReceiptIdentityTally(total, {
      upc: { scored: 1, matched: 0 },
      name: { scored: 0, matched: 0 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 1 },
      unit: { scored: 0, matched: 0 },
    });

    expect(toReceiptIdentityReport(total)).toEqual({
      upc: { scored: 3, matched: 2, accuracy: 2 / 3 },
      name: { scored: 3, matched: 1, accuracy: 1 / 3 },
      brand: { scored: 0, matched: 0, accuracy: null },
      canonicalProduct: { scored: 0, matched: 0, accuracy: null },
      quantity: { scored: 2, matched: 1, accuracy: 0.5 },
      unit: { scored: 0, matched: 0, accuracy: null },
    });
    expect(
      JSON.parse(
        serializeReceiptParseGoldenReport({
          schemaVersion: 1,
          suite: 'receipt-parse-fidelity',
          evaluationMode: 'live',
          filterApplied: false,
          fixtureCount: 1,
          passedFixtureCount: 1,
          failedFixtureCount: 0,
          identityFixtureCount: 1,
          mismatchCounts: {
            fixture_definition: 0,
            fixture_read: 0,
            provider_or_schema: 0,
            top_level_field: 0,
            confidence_floor: 0,
            line_item_count: 0,
            missing_line_item: 0,
            line_item_field: 0,
            identity_threshold: 0,
            brand_conflict: 0,
          },
          identityAccuracy: toReceiptIdentityReport(total),
        }),
      ).identityAccuracy.upc.accuracy,
    ).toBe(0.6667);
  });

  it('fails only the fields that fell below their recorded floor', () => {
    const tally = {
      upc: { scored: 4, matched: 4 },
      name: { scored: 4, matched: 1 },
      brand: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 4, matched: 2 },
      quantity: { scored: 0, matched: 0 },
      unit: { scored: 0, matched: 0 },
    };

    expect(
      findReceiptIdentityThresholdFailures(tally, {
        upc: 1,
        name: 0.5,
        canonicalProduct: 0.5,
        quantity: 1,
      }),
    ).toEqual(['name']);
    expect(findReceiptIdentityThresholdFailures(tally, undefined)).toEqual([]);
    expect(findReceiptIdentityThresholdFailures(tally, { name: 0.25 })).toEqual(
      [],
    );
  });
});

/** A parse of the grocery expectation above that holds every assertion. */
const GROCERY_CORRECT: Array<Record<string, unknown>> = [
  {
    rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
    upc: '040822346130',
    name: 'Sabra Roasted Pine Nut Hummus, 8 oz',
    quantity: 1,
  },
  {
    rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
    upc: '040822346130',
    name: 'Sabra Hummus',
    quantity: 1,
  },
  {
    rawText: 'GV PREM 6M 194346066780 8.97 X',
    upc: '194346066780',
    canonicalProduct: 'Paper Towels',
    quantity: null,
  },
  { rawText: 'DELI COUNTER 4.25 N', upc: null, name: 'Deli Counter Item' },
];

function groceryParseWith(
  index: number,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  return groceryParse(
    GROCERY_CORRECT.map((line, at) =>
      at === index ? { ...line, ...overrides } : line,
    ),
  );
}

describe('which assertion missed, and how often (D-076)', () => {
  it('names the line and field behind every scored assertion', () => {
    const outcomes = evaluateReceiptIdentity(
      GROCERY_IDENTITY,
      groceryParseWith(0, { name: "Sweet Baby Ray's Barbecue Sauce" }),
    );

    // The coordinate is the INDEX in the expectation's own `lines`, which is
    // where a reader looks the assertion up - and it carries no printed text,
    // which is what lets a run report it at all.
    expect(outcomes).toEqual([
      { line: 0, field: 'upc', matched: true },
      { line: 0, field: 'name', matched: false },
      { line: 0, field: 'quantity', matched: true },
      { line: 1, field: 'upc', matched: true },
      { line: 1, field: 'name', matched: true },
      { line: 1, field: 'quantity', matched: true },
      { line: 2, field: 'upc', matched: true },
      { line: 2, field: 'canonicalProduct', matched: true },
      { line: 2, field: 'quantity', matched: true },
      { line: 3, field: 'upc', matched: true },
    ]);
  });

  it('is the same measurement the rate is made of', () => {
    // Two readings of one run that disagreed would make a diagnosis useless:
    // the line it named would not be the line the number came from. So the
    // rate is computed FROM the outcomes rather than counted beside them.
    for (const parse of [
      groceryParse(GROCERY_CORRECT),
      groceryParseWith(0, { name: null }),
      groceryParseWith(2, { canonicalProduct: 'bread' }),
      groceryParse([]),
    ]) {
      expect(
        tallyReceiptIdentityOutcomes(
          evaluateReceiptIdentity(GROCERY_IDENTITY, parse),
        ),
      ).toEqual(scoreReceiptIdentity(GROCERY_IDENTITY, parse));
    }
  });

  it('separates an assertion that missed once from one that misses every run', () => {
    // The whole question a floor cannot answer. Both of these fields report
    // the same worst case - a run where they scored 0 - and they mean opposite
    // things: one is a draw, the other is a defect that reproduces on demand.
    const log = createReceiptIdentityMissLog();
    for (const parse of [
      groceryParseWith(2, { canonicalProduct: 'bread' }),
      groceryParse(
        GROCERY_CORRECT.map((line, at) =>
          at === 0
            ? { ...line, name: "Sweet Baby Ray's Barbecue Sauce" }
            : at === 2
              ? { ...line, canonicalProduct: 'bread' }
              : line,
        ),
      ),
      groceryParseWith(2, { canonicalProduct: 'bread' }),
    ]) {
      recordReceiptIdentityOutcomes(
        log,
        'grocery',
        evaluateReceiptIdentity(GROCERY_IDENTITY, parse),
      );
    }

    expect(toReceiptIdentityDiagnosis('grocery', log.get('grocery')!)).toEqual({
      fixture: 'grocery',
      // Ten assertions were measured and two of them ever missed: the count is
      // what keeps the eight silent ones readable as held rather than absent.
      assertionCount: 10,
      missed: [
        { line: 0, field: 'name', runs: 3, missed: 1 },
        { line: 2, field: 'canonicalProduct', runs: 3, missed: 3 },
      ],
    });
  });

  it('keeps the assertions of two fixtures apart', () => {
    const log = createReceiptIdentityMissLog();
    recordReceiptIdentityOutcomes(
      log,
      'first',
      evaluateReceiptIdentity(GROCERY_IDENTITY, groceryParse(GROCERY_CORRECT)),
    );
    recordReceiptIdentityOutcomes(
      log,
      'second',
      evaluateReceiptIdentity(
        GROCERY_IDENTITY,
        groceryParseWith(0, { name: null }),
      ),
    );

    expect(
      toReceiptIdentityDiagnosis('first', log.get('first')!).missed,
    ).toEqual([]);
    expect(
      toReceiptIdentityDiagnosis('second', log.get('second')!).missed,
    ).toEqual([{ line: 0, field: 'name', runs: 1, missed: 1 }]);
  });
});

describe('recorded identity baseline', () => {
  const measuredTally = {
    upc: { scored: 4, matched: 4 },
    name: { scored: 8, matched: 5 },
    brand: { scored: 0, matched: 0 },
    canonicalProduct: { scored: 8, matched: 3 },
    quantity: { scored: 0, matched: 0 },
    unit: { scored: 0, matched: 0 },
  };

  const ONE_RUN = {
    measuredAt: '2026-08-09',
    measuredModel: 'gemini-3.5-flash-lite',
    measuredRuns: 1,
  };

  it('records what was measured and floors it below the sample', () => {
    expect(recordedIdentityBaseline(measuredTally, ONE_RUN)).toEqual({
      // 5/8 = 0.625 floors to 0.60, 3/8 = 0.375 floors to 0.35: one sample of a
      // non-deterministic model must not become a floor it fails half the time.
      // 4/4 is the case rounding down cannot give headroom to, so the cap does
      // it instead (D-077): a perfect run is not a perfect floor.
      thresholds: { upc: 0.95, name: 0.6, canonicalProduct: 0.35 },
      measured: { upc: 1, name: 0.625, canonicalProduct: 0.375 },
      measuredAt: '2026-08-09',
      measuredModel: 'gemini-3.5-flash-lite',
      measuredRuns: 1,
    });
  });

  it('never records a floor of 1.00, however many runs agreed (D-077)', () => {
    // The defect this closes: `--record-baseline` wrote 1.00 for any field a
    // single run scored perfectly, on a model that returns 12 of 13 often
    // enough that the draw came up three times in eight runs. The floor then
    // failed on a run nothing was wrong with, and the `name` floor recorded
    // that way had to be corrected by hand.
    const perfect = {
      ...measuredTally,
      name: { scored: 8, matched: 8 },
      canonicalProduct: { scored: 13, matched: 13 },
    };
    for (const runs of [1, 5, 12]) {
      const baseline = recordedIdentityBaseline(perfect, {
        ...ONE_RUN,
        measuredRuns: runs,
      });
      expect(baseline.thresholds).toEqual({
        upc: RECEIPT_IDENTITY_MAX_THRESHOLD,
        name: RECEIPT_IDENTITY_MAX_THRESHOLD,
        canonicalProduct: RECEIPT_IDENTITY_MAX_THRESHOLD,
      });
      // The measurement itself stays faithful. It is the FLOOR that is capped,
      // not the record of what the runs scored.
      expect(baseline.measured).toEqual({
        upc: 1,
        name: 1,
        canonicalProduct: 1,
      });
    }
    expect(RECEIPT_IDENTITY_MAX_THRESHOLD).toBeLessThan(1);
  });

  it('names a floor typed in above the cap, and passes one sitting on it', () => {
    // The cap binds the RECORDER only. A floor is a number in a committed
    // file, and the expectation schema accepts anything up to 1.00 as long as
    // `measured` is at least as high - so a hand-written 1.00 beside a
    // measured 1.00 parsed cleanly and D-077 survived at the file after being
    // closed at the writer. This is the reading the suite asserts the corpus
    // against; the schema still READS an over-cap floor on purpose, because a
    // legacy 1.00 has to be readable for the ratchet to re-pin it down.
    const typedIn = parseReceiptIdentityExpectation({
      identity: {
        thresholds: { upc: 1, name: 0.95, brand: 0.96, quantity: 0.6 },
        measured: { upc: 1, name: 1, brand: 1, quantity: 0.6 },
        lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
      },
    } as ReceiptGoldenExpected);
    if (!typedIn) throw new Error('the fixture asserts identity');

    // Field order is RECEIPT_IDENTITY_FIELDS order, so a reader can find them.
    expect(identityFloorsAboveCap(typedIn)).toEqual(['upc', 'brand']);

    const capped = parseReceiptIdentityExpectation({
      identity: {
        thresholds: { upc: RECEIPT_IDENTITY_MAX_THRESHOLD },
        lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
      },
    } as ReceiptGoldenExpected);
    if (!capped) throw new Error('the fixture asserts identity');
    expect(identityFloorsAboveCap(capped)).toEqual([]);
  });

  it('writes the floors into the expectation file and nothing else', () => {
    const before = `${JSON.stringify(
      {
        totalCents: 6001,
        lineItems: [{ lineNo: 1, totalPriceCents: 296 }],
        identity: {
          thresholds: { name: 0.1 },
          lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
        },
      },
      null,
      2,
    )}\n`;

    const outcome = applyRecordedIdentityBaseline(
      before,
      recordedIdentityBaseline(measuredTally, ONE_RUN),
    );

    if (!outcome.recorded) throw new Error('the run held its only floor');
    const after = outcome.fileText;
    expect(JSON.parse(after)).toEqual({
      totalCents: 6001,
      lineItems: [{ lineNo: 1, totalPriceCents: 296 }],
      identity: {
        thresholds: { upc: 0.95, name: 0.6, canonicalProduct: 0.35 },
        measured: { upc: 1, name: 0.625, canonicalProduct: 0.375 },
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
        measuredRuns: 1,
        lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
      },
    });
    expect(after.endsWith('\n')).toBe(true);
    // The recorded file must still satisfy the contract it will be read under.
    expect(() =>
      parseReceiptIdentityExpectation(
        JSON.parse(after) as ReceiptGoldenExpected,
      ),
    ).not.toThrow();
  });

  it('leaves a fixture that asserts no identity untouched', () => {
    const before = `${JSON.stringify({ totalCents: 100 }, null, 2)}\n`;
    expect(
      applyRecordedIdentityBaseline(before, {
        thresholds: { upc: 0.95 },
        measured: { upc: 1 },
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
        measuredRuns: 1,
      }),
    ).toEqual({ recorded: true, fileText: before, lowered: [] });
  });

  // The ratchet. `--record-baseline` exempts its own run from being judged, so
  // without this a single unlucky draw REPLACED a recorded floor with a lower
  // one and every later run passed the weaker bar. The measured `upc` rate on
  // this fixture moves between 12/13 and 13/13 across runs against a floor of
  // 1.00, so that draw is not hypothetical: it came up three times in eight
  // live runs on 2026-08-10.
  const RATCHET_BASELINE = {
    measuredAt: '2026-08-10',
    measuredModel: 'gemini-3.5-flash-lite',
    measuredRuns: 1,
  };
  const fixtureRecording = (
    thresholds: Record<string, number>,
    identity: Record<string, unknown> = {},
  ) =>
    `${JSON.stringify(
      {
        totalCents: 6001,
        identity: {
          thresholds,
          ...identity,
          lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
        },
      },
      null,
      2,
    )}\n`;

  it('refuses to record a run that fell below a floor, and names the field', () => {
    const before = fixtureRecording({ upc: 1, name: 0.5 });
    const outcome = applyRecordedIdentityBaseline(before, {
      ...RATCHET_BASELINE,
      // 12 of 13 codes: exactly the draw that used to rewrite the floor to 0.9.
      thresholds: { upc: 0.9, name: 0.95 },
      measured: { upc: 0.9231, name: 1 },
    });

    expect(outcome).toEqual({ recorded: false, regressed: ['upc'] });
    // Nothing is written on a refusal: a partially applied baseline would
    // leave a raised floor beside a lower `measured`, which the expectation
    // schema itself rejects.
    if (outcome.recorded) throw new Error('unreachable');
  });

  it('raises a floor an improved run cleared, and never lowers a flat one', () => {
    const before = fixtureRecording({ upc: 1, name: 0.5 });
    const outcome = applyRecordedIdentityBaseline(before, {
      ...RATCHET_BASELINE,
      thresholds: { upc: 0.95, name: 0.85 },
      measured: { upc: 1, name: 0.875 },
    });

    if (!outcome.recorded) throw new Error('the run held every floor');
    const identity = (JSON.parse(outcome.fileText) as ReceiptGoldenExpected)
      .identity as { thresholds: Record<string, number> };
    expect(identity.thresholds).toEqual({ upc: 1, name: 0.85 });
    expect(outcome.lowered).toEqual([]);
  });

  it('keeps the higher recorded floor when step rounding would lower it', () => {
    // Refusing a regression is not enough on its own. Floors are recorded
    // rounded DOWN to the nearest 0.05, so a floor that does not sit on a step
    // gets lowered by a run that legitimately HELD it: 0.99 measured against a
    // 0.98 floor rounds to 0.95. The run passes the ratchet, and the write
    // still weakens the bar. Taking the max is what closes that second path.
    const before = fixtureRecording({ upc: 0.98 });
    const outcome = applyRecordedIdentityBaseline(before, {
      ...RATCHET_BASELINE,
      thresholds: { upc: 0.95 },
      measured: { upc: 0.99 },
    });

    if (!outcome.recorded) throw new Error('the run held every floor');
    const identity = (JSON.parse(outcome.fileText) as ReceiptGoldenExpected)
      .identity as { thresholds: Record<string, number> };
    expect(identity.thresholds.upc).toBe(0.98);
  });

  it('fails closed on a floor this run measured nothing against', () => {
    // A floor with no sample cannot be shown to have held, and recording would
    // drop it entirely rather than keep it. True however strong the rest of
    // the recording is: eight runs that never scored the field say no more
    // about it than one run that never scored it.
    for (const measuredRuns of [1, 8]) {
      expect(
        applyRecordedIdentityBaseline(fixtureRecording({ quantity: 0.85 }), {
          ...RATCHET_BASELINE,
          measuredRuns,
          thresholds: { upc: 0.95 },
          measured: { upc: 1 },
        }),
      ).toEqual({ recorded: false, regressed: ['quantity'] });
    }
  });

  it('re-pins a floor only on strictly stronger evidence, and says which fell', () => {
    // The floors on disk were each written from ONE draw, which is the whole
    // of D-077: they describe that draw and not the level the field holds. A
    // re-measurement over more runs is strictly better evidence about the same
    // parse, so it replaces them at the worst those runs actually measured -
    // and every floor that fell is named, because a falling floor is the one
    // write here a reader has to see.
    const before = fixtureRecording({ upc: 1, name: 0.85 });
    const outcome = applyRecordedIdentityBaseline(before, {
      ...RATCHET_BASELINE,
      measuredRuns: 8,
      thresholds: { upc: 0.9, name: 0.9 },
      measured: { upc: 0.9231, name: 0.92 },
    });

    if (!outcome.recorded) throw new Error('stronger evidence may re-pin');
    const identity = (JSON.parse(outcome.fileText) as ReceiptGoldenExpected)
      .identity as { thresholds: Record<string, number> };
    // `upc` came down from a one-draw 1.00 to the worst of eight runs; `name`
    // went UP over the same evidence, and only `upc` is reported as lowered.
    expect(identity.thresholds).toEqual({ upc: 0.9, name: 0.9 });
    expect(outcome.lowered).toEqual(['upc']);
  });

  it('refuses to lower a floor on evidence no stronger than pinned it', () => {
    // The abuse this forbids: re-running the same measurement until a draw
    // comes out low enough to justify the floor a change needs. Equal evidence
    // can only ever raise, so the second eight-run measurement cannot undo the
    // first, and no number of runs can pin a floor below what they measured.
    const before = fixtureRecording({ upc: 0.9 }, { measuredRuns: 8 });
    for (const measuredRuns of [1, 5, 8]) {
      expect(
        applyRecordedIdentityBaseline(before, {
          ...RATCHET_BASELINE,
          measuredRuns,
          thresholds: { upc: 0.75 },
          measured: { upc: 0.7692 },
        }),
      ).toEqual({ recorded: false, regressed: ['upc'] });
    }
  });
});

describe('the re-measurement stopping rule (R23)', () => {
  const FIXTURE = '/corpus/grocery';

  /** One fixture's run, scoring `matched` of 13 on `upc` and 8 of 8 on name. */
  function run(matched: number, name = 8): Map<string, ReceiptIdentityTally> {
    return new Map([
      [
        FIXTURE,
        {
          ...createEmptyReceiptIdentityTally(),
          upc: { scored: 13, matched },
          name: { scored: 8, matched: name },
        },
      ],
    ]);
  }

  /**
   * Drives the rule to its own stop, and answers how many runs that took.
   *
   * The guard is not decoration: a rule that stopped counting would otherwise
   * hang the suite instead of failing it, and a hanging test proves nothing.
   */
  function driveToStop(
    nthRun: (n: number) => Map<string, ReceiptIdentityTally>,
  ): {
    runs: number;
    stop: ReceiptIdentityConvergenceStop;
    worstCase: ReceiptIdentityTally | undefined;
  } {
    const convergence = createReceiptIdentityConvergence();
    let stop: ReceiptIdentityConvergenceStop | null = null;
    while (stop === null) {
      if (convergence.runs > 100) {
        throw new Error('the stopping rule never stopped');
      }
      recordReceiptIdentityConvergenceRun(
        convergence,
        nthRun(convergence.runs + 1),
      );
      stop = receiptIdentityConvergenceStop(convergence);
    }
    return {
      runs: convergence.runs,
      stop,
      worstCase: convergence.worstCase.get(FIXTURE),
    };
  }

  it('stops three flat runs after the last new minimum, and never before five', () => {
    // Identical every run: the first sets every minimum, and runs 2, 3 and 4
    // set none. Three flat runs is the signal, but five runs is the floor, so
    // the earliest possible stop is the fifth.
    const flat = driveToStop(() => run(12));
    expect(flat.runs).toBe(RECEIPT_IDENTITY_CONVERGENCE.minRuns);
    expect(flat.runs).toBe(5);
    expect(flat.stop).toBe('converged');

    // The same rule, read directly at the point it must still say "run again":
    // four runs and three of them flat is not enough.
    const early = createReceiptIdentityConvergence();
    for (let n = 1; n <= 4; n++) {
      recordReceiptIdentityConvergenceRun(early, run(12));
      expect(receiptIdentityConvergenceStop(early)).toBeNull();
    }
    expect(early.stableRuns).toBe(3);
  });

  it('counts the three from the LAST new minimum, not from the start', () => {
    // Five runs each worse than the one before, then a flat tail. The stop is
    // three runs after the last minimum moved, which is the eighth run - not
    // the fifth, where the run floor alone would have allowed it.
    const late = driveToStop((n) => run(n <= 5 ? 13 - n : 8));
    expect(late.runs).toBe(8);
    expect(late.stop).toBe('converged');
    // And what it pins is the worst of them, not the last.
    expect(late.worstCase?.upc).toEqual({ scored: 13, matched: 8 });
  });

  it('stops at the cap when a field never stops finding new minima', () => {
    // A field still moving at twelve runs is not converging, and a paid call
    // per fixture per run is not something to leave unbounded. The run is
    // recorded as capped rather than as converged: the difference is the whole
    // honesty of the number.
    const never = driveToStop((n) => run(Math.max(13 - n, 0)));
    expect(never.runs).toBe(RECEIPT_IDENTITY_CONVERGENCE.maxRuns);
    expect(never.runs).toBe(12);
    expect(never.stop).toBe('capped');
    expect(never.worstCase?.upc).toEqual({ scored: 13, matched: 1 });
  });

  it('minimises each field on its own, and pins the worst of each', () => {
    // The worst `upc` and the worst `name` came from different runs. Pinning
    // the worst RUN would hold one of them to a level it was never measured
    // at; pinning per field is what a floor per field can claim.
    const split = driveToStop((n) =>
      n === 2 ? run(9, 8) : n === 3 ? run(13, 5) : run(13, 8),
    );
    expect(split.worstCase?.upc).toEqual({ scored: 13, matched: 9 });
    expect(split.worstCase?.name).toEqual({ scored: 8, matched: 5 });
    // Run 1 set both, run 2 moved `upc`, run 3 moved `name`, and runs 4, 5 and
    // 6 moved neither.
    expect(split.runs).toBe(6);
  });

  it('never lets a field the corpus asserts nothing on hold the run open', () => {
    // An unasserted field measures nothing, which is not a minimum of zero. If
    // it were treated as one it would either re-set every run and never
    // converge, or pin a floor over a rate nobody measured.
    const quiet = driveToStop(() => run(12));
    expect(quiet.worstCase?.brand).toEqual({ scored: 0, matched: 0 });
    expect(receiptIdentityAccuracy(quiet.worstCase!, 'brand')).toBeNull();
    expect(quiet.runs).toBe(5);
  });

  it('refuses a hand-raised floor wherever the fixture claims it', () => {
    // The floors are the one number in this suite a person could simply type,
    // and the whole value of the measurement is that nobody did. A floor above
    // the measurement recorded beside it is refused on READ, so a hand-raise
    // cannot be scored against, and the run that meets one reports it rather
    // than quietly measuring nothing.
    expect(() =>
      parseReceiptIdentityExpectation({
        identity: {
          thresholds: { upc: 1 },
          measured: { upc: 0.9231 },
          measuredAt: '2026-08-13',
          measuredModel: 'gemini-3.6-flash',
          measuredRuns: 8,
          lines: [{ anchor: 'SBR 8OZ PN', upc: '040822346130' }],
        },
      } as ReceiptGoldenExpected),
    ).toThrow('may not exceed');
    // Raising it by a single step is the realistic version, and it is refused
    // on exactly the same grounds.
    expect(() =>
      parseReceiptIdentityExpectation({
        identity: {
          thresholds: { name: 0.7 },
          measured: { name: 0.6875 },
          lines: [{ anchor: 'SBR 8OZ PN', nameAllOf: ['sabra'] }],
        },
      } as ReceiptGoldenExpected),
    ).toThrow('may not exceed');
  });

  it('reports a hand-raised floor as a broken fixture, and pays for no parse', async () => {
    const parser = fakeReceiptParser(fixtureParse([HUMMUS_LINE, TOWELS_LINE]));
    await withEvaluatedFixture(
      {
        merchant: 'Test Store',
        identity: {
          thresholds: { upc: 1 },
          measured: { upc: 0.5 },
          lines: [{ anchor: 'SBR 8OZ PN', upc: '040822346130' }],
        },
      },
      async (fixture) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          parser,
          'judge',
        );

        expect(outcome.mismatches).toEqual(['fixture_definition']);
        expect(outcome.scoredIdentity).toBe(false);
        expect(parser.calls).toBe(0);
      },
    );
  });
});

describe('receipt identity expectation contract', () => {
  it('rejects a mistyped identity block instead of scoring nothing', () => {
    expect(parseReceiptIdentityExpectation({})).toBeUndefined();
    expect(() =>
      parseReceiptIdentityExpectation({
        identity: { lines: [{ anchor: 'SBR 8OZ PN', nameAllOff: ['sabra'] }] },
      } as ReceiptGoldenExpected),
    ).toThrow();
    expect(() =>
      parseReceiptIdentityExpectation({
        identity: { lines: [] },
      } as ReceiptGoldenExpected),
    ).toThrow();
    expect(() =>
      parseReceiptIdentityExpectation({
        identity: {
          thresholds: { name: 0.5 },
          measured: { name: 0.25 },
          lines: [{ anchor: 'SBR 8OZ PN' }],
        },
      } as ReceiptGoldenExpected),
    ).toThrow('may not exceed');
  });

  function parseCanonicalExpectation(canonicalAnyOf: string[]): void {
    parseReceiptIdentityExpectation({
      identity: { lines: [{ anchor: 'KG SLTD STX', canonicalAnyOf }] },
    } as ReceiptGoldenExpected);
  }

  it('refuses an expectation the taxonomy clamp would answer for free', () => {
    // The value scored is the CLAMPED one, and the clamp funnels every
    // out-of-taxonomy guess into the fallback bucket. Accepting the fallback
    // would therefore credit "Sweet Baby Ray's Barbecue Sauce" for a tub of
    // hummus (D-073) as a correct canonical product, and report 100% on the
    // exact line the fixture exists to police.
    expect(normalizeCanonicalProduct('barbecue sauce')).toBe(
      RECEIPT_IDENTITY_CANONICAL_FALLBACK,
    );
    expect(() =>
      parseCanonicalExpectation([RECEIPT_IDENTITY_CANONICAL_FALLBACK]),
    ).toThrow('matches every wrong answer too');
    expect(() =>
      parseCanonicalExpectation([
        'pretzels',
        RECEIPT_IDENTITY_CANONICAL_FALLBACK,
      ]),
    ).toThrow('matches every wrong answer too');
  });

  it('refuses an accepted canonical the clamp could never produce', () => {
    // The mirror image: an actual value is always a taxonomy key or the
    // fallback, so an accepted key spelled any other way scores a permanent 0
    // and would look like a parse regression forever.
    expect(() => parseCanonicalExpectation(['dips'])).toThrow(
      'exactly as the taxonomy spells it',
    );
    expect(() => parseCanonicalExpectation(['Pretzels'])).toThrow(
      'exactly as the taxonomy spells it',
    );
    expect(() => parseCanonicalExpectation([])).toThrow();
    expect(() => parseCanonicalExpectation(['pretzels'])).not.toThrow();
  });
});

const GOLDEN_DIR = join(
  import.meta.dir,
  '../../../../../scripts/testing/receipt-golden/golden',
);
const GROCERY_FIXTURE = 'grocery-abbreviated-upc';

/** The receipt as the renderer draws it: column padding collapses to spaces. */
function asRendered(printedLines: string[]): string {
  return printedLines
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n');
}

/**
 * Fields the model TRANSCRIBES off the printed receipt. The prompt tells it to
 * read the printed store address and null anything not printed, so a fixture
 * that asserts one the receipt does not print is red on its first live run for
 * a reason that has nothing to do with what the run is measuring - and each
 * run costs a paid provider call.
 */
const GROCERY_TRANSCRIBED_FIELDS = [
  'storeAddressRaw',
  'storeCity',
  'storeState',
  'storePostal',
  'storeCountry',
] as const;

async function readGroceryFixture(): Promise<{
  expected: ReceiptGoldenExpected;
  identity: ReceiptIdentityExpectation;
  printedLines: string[];
  printedText: string;
}> {
  const [expectedJson, printed] = await Promise.all([
    readFile(join(GOLDEN_DIR, `${GROCERY_FIXTURE}.expected.json`), 'utf8'),
    readFile(join(GOLDEN_DIR, `${GROCERY_FIXTURE}.printed.txt`), 'utf8'),
  ]);
  const expected = JSON.parse(expectedJson) as ReceiptGoldenExpected;
  const identity = parseReceiptIdentityExpectation(expected);
  if (!identity) throw new Error('The grocery fixture must assert identity.');
  const printedLines = asRendered(readPrintedFixtureLines(printed)).split('\n');
  return {
    expected,
    identity,
    printedLines,
    printedText: printedLines.join('\n'),
  };
}

/**
 * One parsed line that satisfies everything its expectation asserts, built
 * from the expectation itself.
 *
 * Shared by both "perfect parse" helpers below, because a field added to the
 * expectation contract and answered in only one of them would read as a
 * perfect score on one fixture and as a miss on the next - which is how a new
 * assertion silently measures nothing.
 */
function perfectIdentityLine(
  line: ReceiptIdentityExpectation['lines'][number],
): Record<string, unknown> {
  return {
    rawText: line.anchor,
    upc: line.upc ?? null,
    name: (line.nameAllOf ?? ['unnamed line']).join(' '),
    brand: line.brandAnyOf?.[0] ?? null,
    canonicalProduct: line.canonicalAnyOf?.[0] ?? null,
    quantity: line.quantity ?? null,
    unit: line.unitAnyOf?.[0] ?? null,
  };
}

/** Every fixture committed to `golden/`, by basename, in a fixed order. */
async function committedFixtureNames(): Promise<string[]> {
  const entries = await readdir(GOLDEN_DIR);
  return entries
    .filter((entry) => entry.endsWith('.expected.json'))
    .map((entry) => entry.replace(/\.expected\.json$/, ''))
    .sort();
}

async function readCommittedExpectation(
  name: string,
): Promise<ReceiptGoldenExpected> {
  return JSON.parse(
    await readFile(join(GOLDEN_DIR, `${name}.expected.json`), 'utf8'),
  ) as ReceiptGoldenExpected;
}

/**
 * A parse that got this fixture entirely right, so a test can measure what a
 * given error costs against a perfect score rather than against a guess.
 */
function perfectGroceryParse(
  identity: ReceiptIdentityExpectation,
  wrong: (
    line: ReceiptIdentityExpectation['lines'][number],
  ) => Record<string, unknown> = () => ({}),
): Record<string, unknown> {
  return groceryParse(
    identity.lines.map((line) => ({
      ...perfectIdentityLine(line),
      ...wrong(line),
    })),
  );
}

describe('reconstructed grocery fixture', () => {
  it('asserts only values its printed source actually prints', async () => {
    const { expected, identity, printedLines, printedText } =
      await readGroceryFixture();

    for (const line of identity.lines) {
      expect(printedText).toContain(line.anchor);
      if (line.upc) expect(printedText).toContain(line.upc);
    }
    // The merchant is compared for EQUALITY, so it must be the header line as
    // printed ("WALMART SUPERCENTER"), not a shortened form of it.
    expect(printedLines.map((line) => line.toUpperCase())).toContain(
      String(expected['merchant']).toUpperCase(),
    );
    for (const field of GROCERY_TRANSCRIBED_FIELDS) {
      const value = expected[field];
      if (value === undefined) continue;
      expect(printedText.toUpperCase()).toContain(String(value).toUpperCase());
    }
    // This receipt prints a city, state and ZIP but no country, and the prompt
    // nulls unprinted geography, so the fixture must not ask for one.
    expect(expected['storeCountry']).toBeUndefined();

    // The three errors this plan exists to fix must stay asserted by name.
    // The truth of the second and third is owner-verified, not inferred from
    // the printed abbreviation: `KG SLTD STX` is Kerrygold butter (D-073
    // correction note), and `GV PREM 6M` is one 2-roll pack, which under the
    // corrected D7 is quantity 1 rather than no quantity at all.
    expect(
      identity.lines.find((line) => line.anchor === 'SBR 8OZ PN')?.nameNoneOf,
    ).toContain('sweet baby ray');
    expect(
      identity.lines.find((line) => line.anchor === 'KG SLTD STX')
        ?.canonicalAnyOf,
    ).toEqual(['butter']);
    expect(
      identity.lines.find((line) => line.anchor === 'GV PREM 6M')?.quantity,
    ).toBe(1);
  });

  it('carries sibling lines its brand assertion can actually fail on (S4)', async () => {
    const { expected, identity } = await readGroceryFixture();
    expect(expected['brandConsistent']).toBe(true);

    // The assertion is only worth making because this receipt HAS siblings:
    // the two Walmart private-label lines were issued the same company prefix,
    // and only one of them prints anything about its maker.
    const upcOf = (anchor: string): string | null =>
      identity.lines.find((line) => line.anchor === anchor)?.upc ?? null;
    expect(companyPrefixOf(upcOf('DISPSTORBAGS'))).toBe('0194346');
    expect(companyPrefixOf(upcOf('GV PREM 6M'))).toBe('0194346');

    const parsedWith = (
      brandOf: (anchor: string) => string,
    ): Array<{
      lineNo: number;
      rawText: string;
      upc: string | null;
      brand: string;
    }> =>
      identity.lines.map((line, index) => ({
        lineNo: index + 1,
        rawText: line.anchor,
        upc: line.upc ?? null,
        brand: brandOf(line.anchor),
      }));

    // Read as one brand throughout, the receipt is self-consistent...
    expect(assessBrandConsistency(parsedWith(() => 'Great Value'))).toEqual({
      contradictions: [],
      prefixDisagreements: [],
    });
    // ...and the guess this fixture exists to catch is reported: `GV PREM 6M`
    // prints its brand, `DISPSTORBAGS` prints only what is in the box. It lands
    // in the advisory tier, which is what the fixture measures.
    expect(
      assessBrandConsistency(
        parsedWith((anchor) =>
          anchor === 'DISPSTORBAGS' ? 'Ziploc' : 'Great Value',
        ),
      ),
    ).toEqual({ contradictions: [], prefixDisagreements: [1, 2] });
  });

  it('cannot score the D-073 hallucination as a correct identity', async () => {
    const { identity } = await readGroceryFixture();
    const perfect = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity),
    );
    for (const field of [
      'upc',
      'name',
      'canonicalProduct',
      'quantity',
    ] as const) {
      expect(perfect[field].scored).toBeGreaterThan(0);
      expect(perfect[field].matched).toBe(perfect[field].scored);
    }

    // The defect itself: both hummus lines named as barbecue sauce. `name`
    // must lose exactly those two samples.
    const hallucinated = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity, (line) =>
        line.anchor === 'SBR 8OZ PN'
          ? {
              name: "Sweet Baby Ray's Barbecue Sauce",
              canonicalProduct: 'barbecue sauce',
            }
          : {},
      ),
    );
    expect(hallucinated.name.matched).toBe(perfect.name.matched - 2);

    // And no canonical sample on this fixture may be satisfied by a guess the
    // taxonomy does not contain: the clamp funnels all of them into the
    // fallback, so accepting it anywhere would report a perfect canonical rate
    // for a receipt whose products were never identified.
    const outOfTaxonomy = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity, () => ({
        canonicalProduct: 'barbecue sauce',
      })),
    );
    expect(outOfTaxonomy.canonicalProduct).toEqual({
      scored: perfect.canonicalProduct.scored,
      matched: 0,
    });
  });

  it('scores a parse that returned nothing as zero on every field', async () => {
    const { identity } = await readGroceryFixture();
    const nothing = scoreReceiptIdentity(identity, groceryParse([]));

    for (const field of [
      'upc',
      'name',
      'canonicalProduct',
      'quantity',
    ] as const) {
      expect(nothing[field].scored).toBeGreaterThan(0);
      // A parse that produced no lines at all identified nothing, so every
      // field must be scored-and-wrong rather than unscored. Dropping a line
      // can never score better than misreading it; the general form of that
      // rule, including the case where the asserted value IS null, is proved
      // in "scores a dropped line wrong even where the asserted value IS
      // null".
      expect(nothing[field].matched).toBe(0);
    }
    expect(receiptIdentityAccuracy(nothing, 'quantity')).toBe(0);
  });

  it('scores a parse that withheld every quantity as zero (S6 acceptance)', async () => {
    const { identity } = await readGroceryFixture();

    // The S6 regression, and what this fixture's acceptance case is now for.
    // The prompt said quantity applied "only when the line states it" and
    // closed by asking for a null, so the model returned null on every
    // single-item line - and the old acceptance case ("the towel line yields
    // no quantity") was SATISFIED by exactly that failure, because the one
    // line it checked asserted null. Under the corrected D7 an unmarked line
    // is quantity 1, so withholding every quantity now scores zero.
    const withheld = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity, () => ({ quantity: null })),
    );
    expect(withheld.quantity.scored).toBeGreaterThan(0);
    expect(withheld.quantity.matched).toBe(0);
    expect(receiptIdentityAccuracy(withheld, 'quantity')).toBeLessThan(
      // Fails closed: a fixture carrying no quantity floor cannot satisfy this.
      identity.thresholds?.quantity ?? 0,
    );

    // And the fixture may not drift back into a shape where it could pass:
    // every quantity it asserts is a real count, so "null everywhere" has
    // nothing left to match.
    const asserted = identity.lines.filter(
      (line) => line.quantity !== undefined,
    );
    expect(asserted.length).toBeGreaterThan(0);
    expect(asserted.every((line) => line.quantity !== null)).toBe(true);
  });

  it('holds the D-073 line to the product its printed code identifies', async () => {
    const { identity } = await readGroceryFixture();
    const kerrygold = identity.lines.find(
      (line) => line.anchor === 'KG SLTD STX',
    );

    // Owner-verified against the physical package (D-073 correction note,
    // 2026-08-10): Kerrygold Salted Irish Butter, 2 sticks, 8 oz. The fixture
    // previously asserted salted pretzel sticks, which was an inference from
    // the printed abbreviation - the same mistake the defect is about - so
    // both of the run's remaining name and canonical failures were the
    // fixture being wrong rather than the model. Neither the earlier guess nor
    // the original misparse may score here.
    expect(kerrygold?.nameAllOf).toEqual(['butter']);
    expect(kerrygold?.canonicalAnyOf).toEqual(['butter']);
    for (const rejected of ['bun', 'roll', 'bread', 'pretzel']) {
      expect(kerrygold?.nameNoneOf).toContain(rejected);
    }

    const asPretzels = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity, (line) =>
        line.anchor === 'KG SLTD STX'
          ? { name: 'Salted Pretzel Sticks', canonicalProduct: 'pretzels' }
          : {},
      ),
    );
    const perfect = scoreReceiptIdentity(
      identity,
      perfectGroceryParse(identity),
    );
    expect(asPretzels.name.matched).toBe(perfect.name.matched - 1);
    expect(asPretzels.canonicalProduct.matched).toBe(
      perfect.canonicalProduct.matched - 1,
    );
  });

  it('reconciles the money it asserts with the money it prints', async () => {
    const { expected, printedText: printed } = await readGroceryFixture();

    const lineSum = (expected.lineItems ?? []).reduce(
      (sum, line) => sum + (line['totalPriceCents'] as number),
      0,
    );
    const subtotal = expected['subtotalCents'] as number;
    const tax = expected['taxCents'] as number;
    expect(lineSum).toBe(subtotal);
    expect(subtotal + tax).toBe(expected['totalCents'] as number);
    expect(expected['lineItemCount']).toBe(expected.lineItems?.length);
    expect(printed).toContain('SUBTOTAL 57.31');
    expect(printed).toContain('TOTAL 60.01');
    expect(printed).toContain('# ITEMS SOLD 13');
  });

  it('asserts the taxability its printed marks and printed tax agree on (D-072, E.1)', async () => {
    const { expected, printedLines } = await readGroceryFixture();
    const asserted = (expected.lineItems ?? []).map(
      (line) => line['isTaxable'],
    );

    // 1. Against the printed marks, read as OPAQUE tokens. Every item line
    // prints one after its price and nothing else on the receipt does - not
    // the header, not the `F` food flag the defect misread, not
    // SUBTOTAL/TAX/TOTAL - so reading the printed source in order yields
    // exactly the fixture's thirteen lines.
    const marked = printedLines
      .map((line) => readPrintedTaxMarks(line))
      .filter((marks): marks is string[] => marks !== null);
    expect(marked).toHaveLength(13);
    // No token carries both answers: on this register `X` is the taxed one and
    // `N`/`O` are not, and the receipt says so without any table saying it.
    const taxedTokens = new Set(
      marked.flatMap((marks, index) => (asserted[index] ? marks : [])),
    );
    const untaxedTokens = new Set(
      marked.flatMap((marks, index) => (asserted[index] ? [] : marks)),
    );
    expect([...taxedTokens].sort()).toEqual(['X']);
    expect([...untaxedTokens].sort()).toEqual(['N', 'O']);

    // The mark the defect misread is on this receipt - 7 lines print a lone
    // `F` - and it is not what the reader above picked up. The clearest proof
    // is the weighed produce line, which prints the flag with its code and its
    // tax mark down on the continuation line: the flag alone reads as nothing.
    const foodFlagLines = printedLines.filter((line) => /\bF\b/.test(line));
    expect(foodFlagLines).toHaveLength(7);
    const flagWithoutTaxCode = printedLines.find((line) =>
      line.startsWith('BANANAS'),
    );
    expect(flagWithoutTaxCode).toContain(' F');
    expect(readPrintedTaxMarks(flagWithoutTaxCode)).toBeNull();

    // 2. Against the printed money, which knows nothing about letters: this
    // receipt prints its own rate (`TAX 1 7.000 %`), and the lines the fixture
    // calls taxable must reproduce the printed tax at it. That is what makes
    // the column falsifiable rather than a restatement of the reader above.
    const lineItems = (expected.lineItems ?? []).map((line, index) => ({
      rawText: marked[index]!.join(' '),
      totalPriceCents: line['totalPriceCents'] as number,
      isDiscount: false,
      isTaxable: line['isTaxable'] as boolean,
    }));
    const printedTaxBlocks: ReceiptPrintedTaxBlock[] = [
      {
        baseCents: null,
        ratePercent: 7,
        taxCents: expected['taxCents'] as number,
      },
    ];
    expect(
      corroborateTaxability({
        taxCents: expected['taxCents'] as number,
        printedTaxBlocks,
        lineItems,
      }).reasons,
    ).toEqual([]);
    // ...and the non-taxable lines must not be able to produce it too: reading
    // every line as taxed is the whole-basket answer, and it is refused.
    expect(
      corroborateTaxability({
        taxCents: expected['taxCents'] as number,
        printedTaxBlocks,
        lineItems: lineItems.map((line) => ({ ...line, isTaxable: true })),
      }).reasons,
    ).toEqual(['printed-rate']);
  });

  it('keeps every printed line and drops only the trailing blank ones', () => {
    expect(readPrintedFixtureLines('A\nB\n\n\n')).toEqual(['A', 'B']);
    expect(readPrintedFixtureLines('A\r\nB\r\n')).toEqual(['A', 'B']);
    expect(() => readPrintedFixtureLines('   \n')).toThrow('at least one line');
  });
});

// ---------------------------------------------------------------------------
// Fixture evaluation: the seam where a measured rate becomes a PASS or a FAIL,
// and where `--record-baseline` writes the floor. Driven here through a fake
// parser, because the only other way in is a paid live provider call.
// ---------------------------------------------------------------------------

const EVALUATED_FIXTURE = 'evaluated-fixture';

/** Writes a throwaway fixture dir and hands back its descriptor. */
async function withEvaluatedFixture(
  expected: unknown,
  run: (
    fixture: ReceiptGoldenFixture,
    readExpectation: () => Promise<ReceiptGoldenExpected>,
  ) => Promise<void>,
  options: { writeImage?: boolean } = {},
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'receipt-golden-'));
  const expectationPath = join(dir, `${EVALUATED_FIXTURE}.expected.json`);
  try {
    await writeFile(expectationPath, `${JSON.stringify(expected, null, 2)}\n`);
    if (options.writeImage !== false) {
      await writeFile(join(dir, `${EVALUATED_FIXTURE}.jpg`), 'fixture-bytes');
    }
    await run(
      {
        name: EVALUATED_FIXTURE,
        kind: 'image',
        file: `${EVALUATED_FIXTURE}.jpg`,
        dir,
      },
      async () =>
        JSON.parse(
          await readFile(expectationPath, 'utf8'),
        ) as ReceiptGoldenExpected,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * D-077 at the FILE, not only at the writer.
 *
 * `recordedIdentityBaseline` caps what a recording run writes, and that is the
 * half of the defect a unit test above already covers. This is the other half:
 * every floor the corpus actually carries, read off the committed files, so a
 * 1.00 typed in by hand (or a legacy one the ratchet never got to re-pin) is
 * red in the fast gate rather than one unlucky draw away from a red live run
 * that costs a paid call to see.
 */
describe('no committed floor exceeds the cap (D-077)', () => {
  it('reads every committed expectation and finds no over-cap floor', async () => {
    const names = await committedFixtureNames();
    expect(names.length).toBeGreaterThan(0);

    const above: string[] = [];
    let withFloors = 0;
    for (const name of names) {
      const identity = parseReceiptIdentityExpectation(
        await readCommittedExpectation(name),
      );
      if (!identity?.thresholds) continue;
      withFloors += 1;
      for (const field of identityFloorsAboveCap(identity)) {
        above.push(`${name}.${field}`);
      }
    }

    // Without this the check passes on a corpus that records no floor at all,
    // which is the silent-green shape the golden suite refuses everywhere else.
    expect(withFloors).toBeGreaterThan(0);
    expect(above).toEqual([]);
  });
});

/**
 * The five real-receipt fixtures (measurement milestone, 2026-08-11). Their
 * values come from `docs/plans/2026-08-11-receipt-fixture-ground-truth.md`,
 * which was transcribed once and corroborated against each receipt's own
 * arithmetic. These tests police the SHAPE of the expectations, which is what a
 * unit suite can check without spending a live call.
 */
describe('the five real-receipt fixtures', () => {
  const REAL_FIXTURES = [
    'grocery-uncoded-section-headings',
    'grocery-uncoded-dual-tax-mark',
    'grocery-uncoded-bracket-tax',
    'retail-internal-item-number',
    'auto-parts-internal-part-code',
  ] as const;

  const readFixture = async (name: string) => {
    const expected = JSON.parse(
      await readFile(join(GOLDEN_DIR, `${name}.expected.json`), 'utf8'),
    ) as ReceiptGoldenExpected;
    const identity = parseReceiptIdentityExpectation(expected);
    if (!identity) throw new Error(`${name} must assert identity`);
    return { expected, identity };
  };

  /** The expectation's own claim, made concrete: a parse that got it all right. */
  const perfectParse = (
    identity: ReceiptIdentityExpectation,
    wrong: (
      line: ReceiptIdentityExpectation['lines'][number],
    ) => Record<string, unknown> = () => ({}),
  ) => ({
    lineItems: identity.lines.map((line, index) => ({
      lineNo: index + 1,
      ...perfectIdentityLine(line),
      ...wrong(line),
    })),
  });

  for (const name of REAL_FIXTURES) {
    it(`${name}: a perfect parse scores every asserted field`, async () => {
      const { identity } = await readFixture(name);
      const perfect = scoreReceiptIdentity(
        identity,
        perfectParse(identity) as never,
      );
      for (const field of RECEIPT_IDENTITY_FIELDS) {
        expect(perfect[field].matched).toBe(perfect[field].scored);
      }
      // Something must actually be scored, or the fixture asserts nothing and
      // "100%" is an empty claim.
      expect(perfect.quantity.scored).toBeGreaterThan(0);
      expect(perfect.upc.scored).toBeGreaterThan(0);
    });

    it(`${name}: a parse that returned nothing scores zero`, async () => {
      const { identity } = await readFixture(name);
      const nothing = scoreReceiptIdentity(identity, {
        lineItems: [],
      } as never);
      for (const field of RECEIPT_IDENTITY_FIELDS) {
        if (nothing[field].scored === 0) continue;
        expect(nothing[field].matched).toBe(0);
      }
    });

    it(`${name}: a parse that withheld every quantity scores zero on quantity`, async () => {
      // The S6 regression, guarded on every fixture rather than only the one it
      // was found on: the prompt asked for a null and the model obliged on every
      // single-item line, and an expectation asserting null could not tell.
      const { identity } = await readFixture(name);
      const withheld = scoreReceiptIdentity(
        identity,
        perfectParse(identity, () => ({ quantity: null })) as never,
      );
      expect(withheld.quantity.scored).toBeGreaterThan(0);
      expect(withheld.quantity.matched).toBe(0);
    });
  }

  it('asserts a printed product code on no line, because none prints one', async () => {
    // M4. Target prints a 9-digit internal item number and AutoZone a 9-digit
    // internal part number; neither is a barcode, and `receiptProductCode.ts`
    // rejects both and stores NULL. Asserting one as `upc` would pin the exact
    // opposite of the intended behaviour, so every line on all five asserts
    // null - which is a real assertion, not an absent one.
    for (const name of REAL_FIXTURES) {
      const { identity } = await readFixture(name);
      expect(identity.lines.length).toBeGreaterThan(0);
      for (const line of identity.lines) {
        expect(line.upc).toBeNull();
      }
    }
  });

  it('asserts a name only where the printed text supports one', async () => {
    // The milestone's printed-versus-interpreted split, made visible. A name is
    // an INTERPRETATION, and the D-073 failure was asserting one from letters
    // ("KG SLTD STX" filed as pretzels; it was Kerrygold butter). So silence is
    // expected here, and this test exists to keep it visible rather than let it
    // read as coverage.
    const named = new Map<string, string>();
    for (const name of REAL_FIXTURES) {
      const { identity } = await readFixture(name);
      const withName = identity.lines.filter((line) => line.nameAllOf).length;
      named.set(name, `${withName}/${identity.lines.length}`);
    }
    expect(Object.fromEntries(named)).toEqual({
      'grocery-uncoded-section-headings': '16/20',
      'grocery-uncoded-dual-tax-mark': '13/14',
      'grocery-uncoded-bracket-tax': '2/6',
      'retail-internal-item-number': '5/12',
      'auto-parts-internal-part-code': '1/1',
    });
  });

  it('reconciles the money each fixture asserts', async () => {
    // Every figure in the ground truth was corroborated by the receipt's own
    // arithmetic before it was written down. This re-runs that check against
    // what actually shipped, so a typo in an expectation file fails here rather
    // than during a paid run.
    for (const name of REAL_FIXTURES) {
      const { expected } = await readFixture(name);
      const lines = expected.lineItems ?? [];
      const total = expected['totalCents'] as number;
      const tax = (expected['taxCents'] as number) ?? 0;
      const subtotal = expected['subtotalCents'] as number | undefined;
      // Net of reductions, exactly as `reconcileReceiptTotals` does it: a
      // discount line carries the POSITIVE magnitude of what it took off.
      const sum = lines.reduce(
        (acc, line) =>
          acc +
          (line['isDiscount'] === true ? -1 : 1) *
            (line['totalPriceCents'] as number),
        0,
      );
      // Publix prints a Grand Total two cents under its own Order Total plus
      // tax, and charged the higher figure. Two cents is exactly the parser's
      // reconciliation tolerance, which is why this fixture is worth having.
      const slack = 2;
      if (subtotal !== undefined) {
        expect(Math.abs(subtotal + tax - total)).toBeLessThanOrEqual(slack);
      } else {
        expect(Math.abs(sum + tax - total)).toBeLessThanOrEqual(slack);
      }
    }
  });

  it('auto-parts-internal-part-code: a wrapped description is ONE line item, with the money the fixture asserts (R21)', async () => {
    // Transcribed from docs/plans/2026-08-11-receipt-fixture-ground-truth.md,
    // section "auto-parts-internal-part-code.jpg". The register rings up one
    // item ("# OF ITEMS SOLD: 1") and prints its description over THREE lines,
    // with the money on the first and nothing but words beneath it. This is
    // the fixture R21 exists for.
    const PRINTED_WRAP = [
      '#000773173 ARMY-STAR-SL          19.99 P',
      'EMBLEM',
      'ARMY STAR, EA',
    ];
    // The receipt's reduction, from the totals block the same receipt prints.
    // It carries an amount, so it is never read as a description tail.
    const PRINTED_REDUCTION = 'OUNT AMOUNT     -$2.00';

    const printedLine = (
      lineNo: number,
      rawText: string,
      overrides: Record<string, unknown>,
    ): Record<string, unknown> => ({
      lineNo,
      rawText,
      upc: null,
      name: null,
      brand: null,
      canonicalProduct: null,
      quantity: null,
      unit: null,
      unitPriceCents: null,
      totalPriceCents: 0,
      isDiscount: false,
      isTaxable: null,
      categoryHint: null,
      ...overrides,
    });

    /** What a parse returns when it does NOT fold the wrap: a line per line. */
    const unfolded = (): Record<string, unknown> => ({
      // The receipt's own tax, so the fold is scored against a parse that also
      // answers the taxability the fixture asserts (E.4): `STATE TAX @ 7.000
      // $1.26` on a discounted 17.99. Without it `applyTaxCorroboration` has
      // nothing to corroborate the item line's `P` mark against and withdraws
      // the claim, which would read here as the fold having lost it.
      taxCents: 126,
      printedTaxBlocks: [{ baseCents: null, ratePercent: 7, taxCents: 126 }],
      lineItems: [
        printedLine(1, PRINTED_WRAP[0]!, {
          name: 'Army Star Emblem',
          quantity: 1,
          totalPriceCents: 1_999,
          isTaxable: true,
        }),
        printedLine(2, PRINTED_WRAP[1]!, {}),
        printedLine(3, PRINTED_WRAP[2]!, {}),
        printedLine(4, PRINTED_REDUCTION, {
          totalPriceCents: 200,
          isDiscount: true,
        }),
      ],
    });

    const { expected, identity } = await readFixture(
      'auto-parts-internal-part-code',
    );
    // The money assertion is the FIXTURE'S, read off the committed file rather
    // than written out here: two line items, 19.99 on the item and 2.00 on the
    // reduction.
    const money: ReceiptGoldenExpected = {
      lineItemCount: expected.lineItemCount,
      lineItems: expected.lineItems,
    };

    // Unfolded, the fixture fails: three items where the receipt rang up one,
    // two of them priced at nothing, and the reduction no longer at the line
    // number the fixture asserts. That failure is what R21 repairs.
    expect(compareReceiptGoldenResult(money, unfolded())).not.toEqual([]);

    const folded = normalizeReceiptParseOutput(unfolded()) as Record<
      string,
      unknown
    >;
    expect(compareReceiptGoldenResult(money, folded)).toEqual([]);

    // The half the money cannot see: every printed line of the wrap is on the
    // one item, in printed order. Without it the identity layer keys this
    // product on "ARMY-STAR-SL" alone, which is the truncation the continuation
    // lines exist to complete.
    const lines = folded['lineItems'] as Array<Record<string, unknown>>;
    const mergedText = normalizeIdentityText(lines[0]!['rawText']);
    for (const printed of PRINTED_WRAP) {
      expect(mergedText).toContain(normalizeIdentityText(printed)!);
    }

    // ...and the fixture's identity assertions still score on the merged line,
    // so the fold cost neither the anchor it matches on nor a field it asserts.
    const scored = scoreReceiptIdentity(identity, folded as never);
    for (const field of RECEIPT_IDENTITY_FIELDS) {
      expect({ field, ...scored[field] }).toEqual({
        field,
        scored: scored[field].scored,
        matched: scored[field].scored,
      });
    }
    expect(scored.name.scored).toBeGreaterThan(0);
    expect(scored.upc.scored).toBeGreaterThan(0);
    expect(scored.quantity.scored).toBeGreaterThan(0);
  });
});

describe('golden fixture evaluation', () => {
  it('passes a fixture whose measured accuracy holds its recorded floor', async () => {
    await withEvaluatedFixture(
      fixtureExpectation({ upc: 1, quantity: 1 }),
      async (fixture) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser(fixtureParse([HUMMUS_LINE, TOWELS_LINE])),
          'judge',
        );

        expect(outcome.mismatches).toEqual([]);
        expect(outcome.scoredIdentity).toBe(true);
        expect(outcome.identity.upc).toEqual({ scored: 2, matched: 2 });
        expect(outcome.identity.quantity).toEqual({ scored: 2, matched: 2 });
      },
    );
  });

  it('fails a fixture once per field that fell below its floor', async () => {
    await withEvaluatedFixture(
      fixtureExpectation({ upc: 1, quantity: 1 }),
      async (fixture) => {
        // The paper-towel line is gone: dropped, or merged into the line above
        // it. Both of its assertions are now wrong, including the `quantity:
        // null` one, so both rates halve and both floors break.
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser(fixtureParse([HUMMUS_LINE])),
          'judge',
        );

        expect(outcome.mismatches).toEqual([
          'identity_threshold',
          'identity_threshold',
        ]);
        expect(outcome.identity.upc).toEqual({ scored: 2, matched: 1 });
        expect(outcome.identity.quantity).toEqual({ scored: 2, matched: 1 });
      },
    );
  });

  it('enforces no floor while a fixture records none, and still compares the exact fields', async () => {
    await withEvaluatedFixture(
      fixtureExpectation(undefined),
      async (fixture) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser({ merchant: 'Other Store', lineItems: [] }),
          'judge',
        );

        // Nothing was identified at all, but no floor is recorded yet, so the
        // rate is reported rather than judged - while the exact expectations
        // the fixture DOES make still fail as they always did.
        expect(outcome.mismatches).toEqual(['top_level_field']);
        expect(outcome.identity.upc).toEqual({ scored: 2, matched: 0 });
      },
    );
  });

  it('refuses to record a run that fell below the floors already there', async () => {
    await withEvaluatedFixture(
      fixtureExpectation({ upc: 1, quantity: 1 }),
      async (fixture, readExpectation) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser(fixtureParse([HUMMUS_LINE])),
          'record',
        );

        // The recording exemption stops at the ratchet. This half-right run
        // measures 0.5 on both fields against floors of 1, so recording it
        // would REPLACE those floors with 0.5 and every later run would pass
        // the weaker bar - and because a recording run is not otherwise
        // judged, nothing would have said so. It fails instead, once per
        // regressed field, and writes nothing.
        expect(outcome.mismatches).toEqual([
          'identity_threshold',
          'identity_threshold',
        ]);

        const untouched = (await readExpectation())[
          'identity'
        ] as ReceiptIdentityExpectation;
        expect(untouched.thresholds).toEqual({ upc: 1, quantity: 1 });
        expect(untouched.measuredAt).toBe('2026-08-09');
      },
    );
  });

  it('records the measured floors into a fixture that has none yet', async () => {
    await withEvaluatedFixture(
      fixtureExpectation(undefined),
      async (fixture, readExpectation) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser(fixtureParse([HUMMUS_LINE])),
          'record',
        );

        // With no floor recorded there is nothing to regress against, which is
        // the case the exemption exists for: this run establishes the bar
        // rather than being measured against it.
        expect(outcome.mismatches).toEqual([]);

        const recorded = (await readExpectation())[
          'identity'
        ] as ReceiptIdentityExpectation;
        expect(recorded.thresholds).toEqual({ upc: 0.5, quantity: 0.5 });
        expect(recorded.measured).toEqual({ upc: 0.5, quantity: 0.5 });
        expect(recorded.measuredModel).toBe(FAKE_RECEIPT_PARSE_MODEL);
        expect(recorded.measuredAt).toBe(new Date().toISOString().slice(0, 10));
        // Every other expectation survives the rewrite, and the file still
        // parses under the contract the next run reads it with.
        expect(recorded.lines).toEqual(
          (
            fixtureExpectation(undefined)['identity'] as {
              lines: ReceiptIdentityExpectation['lines'];
            }
          ).lines,
        );
        const rewritten = await readExpectation();
        expect(rewritten['merchant']).toBe('Test Store');
        expect(() => parseReceiptIdentityExpectation(rewritten)).not.toThrow();
      },
    );
  });

  it('reports a malformed identity block instead of silently scoring nothing', async () => {
    const parser = fakeReceiptParser(fixtureParse([HUMMUS_LINE]));
    await withEvaluatedFixture(
      {
        identity: { lines: [{ anchor: 'SBR 8OZ PN', nameAllOff: ['sabra'] }] },
      },
      async (fixture) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          parser,
          'judge',
        );

        expect(outcome.mismatches).toEqual(['fixture_definition']);
        expect(outcome.scoredIdentity).toBe(false);
        // And it costs no provider call: a fixture that cannot be read is
        // never worth a paid parse.
        expect(parser.calls).toBe(0);
      },
    );
  });

  it('reports an unreadable receipt file and a failed parse separately', async () => {
    await withEvaluatedFixture(
      fixtureExpectation({ upc: 1, quantity: 1 }),
      async (fixture) => {
        expect(
          (
            await evaluateReceiptGoldenFixture(
              fixture,
              new Map(),
              fakeReceiptParser(fixtureParse([HUMMUS_LINE])),
              'judge',
            )
          ).mismatches,
        ).toEqual(['fixture_read']);
      },
      { writeImage: false },
    );

    await withEvaluatedFixture(
      fixtureExpectation({ upc: 1, quantity: 1 }),
      async (fixture) => {
        const outcome = await evaluateReceiptGoldenFixture(
          fixture,
          new Map(),
          fakeReceiptParser(null),
          'judge',
        );
        expect(outcome.mismatches).toEqual(['provider_or_schema']);
        // A provider failure is not a zero score: it never measured anything.
        expect(outcome.identity.upc).toEqual({ scored: 0, matched: 0 });
      },
    );
  });
});

// ---------------------------------------------------------------------------
// The receipt's own tax arithmetic, over every committed real-receipt fixture
// (E.1). Each receipt below is transcribed in
// `docs/plans/2026-08-11-receipt-fixture-ground-truth.md`, which is the
// committed record of what the photographs print; the amounts are then checked
// against the fixture's own expectation file, so the two can never drift.
// ---------------------------------------------------------------------------

interface TranscribedReceipt {
  /** Fixture basename in `scripts/testing/receipt-golden/golden`. */
  fixture: string;
  /** [rawText as printed, cents, taxable, isDiscount]. */
  lines: Array<[string, number, boolean | null, boolean?]>;
  taxCents: number;
  printedTaxBlocks: ReceiptPrintedTaxBlock[];
}

const TRANSCRIBED: TranscribedReceipt[] = [
  {
    // Sprouts, Bradenton FL. Four 0.10 bag charges are the whole taxable set,
    // and the receipt prints that base itself: `Sales Tax 0.40 0.03 TT`.
    fixture: 'grocery-uncoded-section-headings',
    taxCents: 3,
    printedTaxBlocks: [{ baseCents: 40, ratePercent: null, taxCents: 3 }],
    lines: [
      ['ORG MINI SWT PEPPERS 5.24', 524, false],
      ['CAN WILD SARDINES 3.79', 379, false],
      ['ORG BLACK BEANS 1.50', 150, false],
      ['ORG BLACK BEANS 1.50', 150, false],
      ['ORG BLUE CORN CHIPS 3.50', 350, false],
      ['ORG PINK SLT POPCORN 2.99', 299, false],
      ['ORG TRI BLEND BEANS 1.50', 150, false],
      ['ORG TRI BLEND BEANS 1.50', 150, false],
      ['SPCY LM TORTILLA CHP 3.50', 350, false],
      ['ELECTROLYTE DRK SNGL 1.19', 119, false],
      ['RED BEET SALAD 6.99', 699, false],
      ['SOY FREE BROWN EGGS 7.99', 799, false],
      ['SOY FREE BROWN EGGS 7.99', 799, false],
      ['SPICY KIMCHI 4.99', 499, false],
      ['NAE GROUND CHICKEN 5.99', 599, false],
      ['WHOLE YOUNG CHICKEN 7.83', 783, false],
      ['BAG PROMPT CHARGE 0.10 T', 10, true],
      ['BAG PROMPT CHARGE 0.10 T', 10, true],
      ['BAG PROMPT CHARGE 0.10 T', 10, true],
      ['BAG PROMPT CHARGE 0.10 T', 10, true],
      ['$5 off -5.00', 500, null, true],
    ],
  },
  {
    // Publix, Bradenton FL. Three mark shapes after one price: `T F`, `T`, `F`.
    // The `T` lines are 20.96, at 7% 1.4672, printed 1.47.
    fixture: 'grocery-uncoded-dual-tax-mark',
    taxCents: 147,
    printedTaxBlocks: [{ baseCents: null, ratePercent: null, taxCents: 147 }],
    lines: [
      ['HONEST KIDS STRWBY 4.49 T F', 449, true],
      ['4TH OF JULY BLLOON 3.99 T', 399, true],
      ['HK BERRY LMNDE 8PK 4.49 T F', 449, true],
      ['SIETE TACO SSNING 2.99 F', 299, false],
      ['GW ORG LS BLK BNS 1.00 F', 100, false],
      ['GW ORG L/S KDNY BN 1.00 F', 100, false],
      ['GW ORG L/S KDNY BN 1.00 F', 100, false],
      ['GW ORG LS BLK BNS 1.00 F', 100, false],
      ['GW ORG L/S PNTO BN 1.00 F', 100, false],
      ['KOBE CRFT BURGERS 11.49 F', 1149, false],
      ['KOBE CRFT BURGERS 11.49 F', 1149, false],
      ['KOBE CRFT BURGERS 11.49 F', 1149, false],
      ['VEGGIE COMBO BRW R 7.99 T F', 799, true],
      ['SIETE MAIZ CRN SHL 5.79 F', 579, false],
    ],
  },
  {
    // The Fresh Market, Bradenton FL. The bracket-table case: 9.87 taxable
    // against a printed 0.70, where multiplying at 7% gives 0.6909.
    fixture: 'grocery-uncoded-bracket-tax',
    taxCents: 70,
    printedTaxBlocks: [{ baseCents: null, ratePercent: null, taxCents: 70 }],
    lines: [
      ['FR2B MLK CHOC SUNC 6.49 T', 649, true],
      ['TFM HLF HLF 16OZ 2.49 F', 249, false],
      ['WILDBRINE RED BEET 8.49 F', 849, false],
      ['MD CUPS - PINEAPPL 4.99 F', 499, false],
      ['MOO DC BAR 1.69 T', 169, true],
      ['MOO DC RST ALMOND 1.69 T', 169, true],
    ],
  },
  {
    // Target, Folsom CA, 2016. It prints its mark BEFORE the price, where no
    // reader anchored at the end of the line can see it, and it prints its own
    // taxable base and rate instead: 109.95 - 3.39 = 106.56 at 8% is 8.5248.
    fixture: 'retail-internal-item-number',
    taxCents: 852,
    printedTaxBlocks: [{ baseCents: 10656, ratePercent: 8, taxCents: 852 }],
    lines: [
      ['017021939 MSC PEASANT T $19.99', 1999, true],
      ['017035320 MSC CARDIGAN T $12.48', 1248, true],
      ['017035565 MSC CARDIGAN T $12.48', 1248, true],
      ['017035579 MSC CARDIGAN T $19.58', 1958, true],
      ['023071052 BRA ACCESSOR T $16.99', 1699, true],
      ['284110818 SRGNTO SLICE FN $3.39', 339, false],
      ['081020322 MECH PENCIL T $2.79', 279, true],
      ['081020745 HIGHLIGHTER T $4.79', 479, true],
      ['081022054 PEN T $1.49', 149, true],
      ['081092493 PLANNER T $9.99', 999, true],
      ['081222047 CRAFT TAPE T $2.99', 299, true],
      ['081222048 CRAFT TAPE T $2.99', 299, true],
    ],
  },
  {
    // AutoZone, Bradenton FL. `P` is a mark no letter table knew, and the tax
    // is charged on the DISCOUNTED subtotal: 17.99 at the printed 7.000%.
    fixture: 'auto-parts-internal-part-code',
    taxCents: 126,
    printedTaxBlocks: [{ baseCents: null, ratePercent: 7, taxCents: 126 }],
    lines: [
      ['#000773173 ARMY-STAR-SL 19.99 P', 1999, true],
      ['Courtesy DISCOUNT: 10.00a DISCOUNT AMOUNT -$2.00', 200, null, true],
    ],
  },
];

/**
 * Transcribed line indexes that print NO tax mark of their own, per fixture.
 *
 * The printed-versus-interpreted split, applied to taxability (R22). Sprouts
 * prints `T` on its four bag charges and nothing on its other sixteen lines.
 * Those sixteen ARE untaxed, and the transcription above records them that way
 * because the receipt prints a taxable base of 0.40 that only the bags can make
 * up - but that is a conclusion drawn from the RECEIPT, not something the LINE
 * printed, so the fixture stays silent there. Both reduction lines print no
 * mark either. Every other line of every other fixture prints one, including
 * Target's, which prints it before the price rather than after.
 */
const UNMARKED_LINES: Record<string, number[]> = {
  'grocery-uncoded-section-headings': [
    ...Array.from({ length: 16 }, (unused, index) => index),
    20,
  ],
  'auto-parts-internal-part-code': [1],
};

/** The transcription rewritten as the FIXTURE asserts it: unmarked is unknown. */
const asFixtureAsserts = (
  receipt: TranscribedReceipt,
): TranscribedReceipt['lines'] => {
  const unmarked = UNMARKED_LINES[receipt.fixture] ?? [];
  return receipt.lines.map((line, index) =>
    unmarked.includes(index)
      ? ([
          line[0],
          line[1],
          null,
          line[3],
        ] as TranscribedReceipt['lines'][number])
      : line,
  );
};

const corroborateTranscribed = (
  receipt: TranscribedReceipt,
  lines: TranscribedReceipt['lines'] = receipt.lines,
) =>
  corroborateTaxability({
    taxCents: receipt.taxCents,
    printedTaxBlocks: receipt.printedTaxBlocks,
    lineItems: lines.map(([rawText, cents, taxable, discount]) => ({
      rawText,
      totalPriceCents: cents,
      isDiscount: discount === true,
      isTaxable: taxable,
    })),
  });

describe('every committed real receipt reproduces its own printed tax (E.1)', () => {
  for (const receipt of TRANSCRIBED) {
    it(`${receipt.fixture}: the transcription is the fixture that is committed`, async () => {
      const expected = JSON.parse(
        await readFile(
          join(GOLDEN_DIR, `${receipt.fixture}.expected.json`),
          'utf8',
        ),
      ) as ReceiptGoldenExpected;
      expect(receipt.lines.map(([, cents]) => cents)).toEqual(
        (expected.lineItems ?? []).map(
          (line) => line['totalPriceCents'] as number,
        ),
      );
      expect(receipt.taxCents).toBe(expected['taxCents'] as number);
      expect(receipt.printedTaxBlocks.at(-1)?.taxCents).toBe(receipt.taxCents);

      // ...and so is its taxability column (E.4, R22): asserted exactly where
      // the printed LINE carries a mark, and absent where only the receipt's
      // own arithmetic settles it. `undefined` here is a fixture that asserts
      // nothing, which is a different thing from asserting null.
      expect(
        (expected.lineItems ?? []).map((line) => line['isTaxable']),
      ).toEqual(
        asFixtureAsserts(receipt).map(([, , taxable]) => taxable ?? undefined),
      );
    });

    it(`${receipt.fixture}: its printed tax corroborates every line's taxability`, () => {
      const { taxability, reasons } = corroborateTranscribed(receipt);
      expect(reasons).toEqual([]);
      expect(taxability).toEqual(receipt.lines.map(([, , taxable]) => taxable));
    });

    it(`${receipt.fixture}: the taxability the FIXTURE asserts survives E.1`, () => {
      // A fixture may only assert what a correct parse would still be holding
      // AFTER corroboration, or it fails on a line the model read right and
      // `corroborateTaxability` then withdrew. This is the model answering
      // exactly the fixture's column and "unknown" everywhere the fixture is
      // silent - the shape a paid run has to survive - and nothing is
      // withdrawn from it.
      const asserted = asFixtureAsserts(receipt);
      const { taxability, reasons } = corroborateTranscribed(receipt, asserted);
      expect(reasons).toEqual([]);
      expect(taxability).toEqual(asserted.map(([, , taxable]) => taxable));
    });

    it(`${receipt.fixture}: flipping ANY one line's taxability is refused`, () => {
      // The receipt-level total alone cannot see a wrong answer: swapping two
      // lines of equal amount leaves it unchanged, and this receipt's tax is
      // reproduced by several wrong taxable sets within a cent. What refuses
      // each flip is the pair of checks together - the printed marks, which
      // cannot mean taxed on one line and untaxed on the next, and the base the
      // receipt prints for itself.
      //
      // Reduction lines are excluded: whether the AutoZone discount is read as
      // taxable or as unknown, the base is 17.99 either way (nothing else on
      // that receipt it could have reduced), so a flip there is not a wrong
      // answer to refuse.
      const flippable = receipt.lines
        .map((line, index) => index)
        .filter((index) => receipt.lines[index]![3] !== true);
      expect(flippable.length).toBeGreaterThan(0);

      for (const index of flippable) {
        const flipped = receipt.lines.map((line, at) =>
          at === index
            ? ([
                line[0],
                line[1],
                !line[2],
                line[3],
              ] as (typeof receipt.lines)[number])
            : line,
        );
        const { reasons } = corroborateTranscribed(receipt, flipped);
        expect({ index, reasons }).not.toEqual({ index, reasons: [] });
      }
    });
  }

  it('a bracket-table cent is inside the tolerance and two cents is not', () => {
    // The Fresh Market prints 0.70 on a taxable 9.87. AutoZone prints
    // `STATE TAX @ 7.000` in the same county, and 9.87 at 7.000% is 0.6909:
    // Florida bills small amounts from a bracket table rather than by
    // multiplication, and that cent is the whole reason the comparison carries
    // a tolerance at all.
    const freshMarket = TRANSCRIBED[2]!;
    expect(Math.round((987 * 7) / 100)).toBe(69);

    // Constructed, not transcribed: this register prints no rate, so here is
    // the same basket with one, which is the shape the tolerance governs.
    const withPrintedRate = (taxCents: number) =>
      corroborateTaxability({
        taxCents,
        printedTaxBlocks: [{ baseCents: 987, ratePercent: 7, taxCents }],
        lineItems: freshMarket.lines.map(([rawText, cents, taxable]) => ({
          rawText,
          totalPriceCents: cents,
          isDiscount: false,
          isTaxable: taxable,
        })),
      });
    expect(withPrintedRate(70).reasons).toEqual([]);
    expect(withPrintedRate(71).reasons).toEqual(['printed-rate']);
    expect(TAX_CORROBORATION_TOLERANCE_CENTS).toBe(1);
  });

  it('sees a swap the money is blind to', () => {
    // Four lines, two marked taxed and two not, with one amount repeated on
    // either side. Swapping the taxability of the two 5.00 lines leaves every
    // total on the receipt identical - the taxable base is 8.00 both ways, and
    // so is the tax it produces - so the money cannot tell the two receipts
    // apart. The printed marks can: `T` would have to mean taxed on one line
    // and untaxed on the other.
    const receipt = (marked: boolean, taxable: boolean[]) =>
      corroborateTaxability({
        taxCents: 56,
        printedTaxBlocks: [
          { baseCents: null, ratePercent: null, taxCents: 56 },
        ],
        lineItems: [
          ['PAPER PLATES 5.00', 500, 'T'],
          ['PAPER CUPS 3.00', 300, 'T'],
          ['WHOLE MILK 5.00', 500, 'F'],
          ['BANANAS 2.00', 200, 'F'],
        ].map(([text, cents, mark], index) => ({
          rawText: marked
            ? `${text as string} ${mark as string}`
            : (text as string),
          totalPriceCents: cents as number,
          isDiscount: false,
          isTaxable: taxable[index]!,
        })),
      });

    const printed = [true, true, false, false];
    const swapped = [false, true, true, false];
    expect(receipt(true, printed).reasons).toEqual([]);
    expect(receipt(true, swapped).reasons).toEqual([
      'printed-marks-contradict',
      'no-taxable-base',
    ]);
    // ...and the money on its own is blind to exactly that swap: with the marks
    // gone, the wrong receipt passes.
    expect(receipt(false, swapped).reasons).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Printed section headings (E.2, R20). Two committed fixtures print their lines
// under merchant-authored department headings, transcribed in
// `docs/plans/2026-08-11-receipt-fixture-ground-truth.md` and kept in
// `helpers/printed-sections.ts` so the prompt suite and this one police one
// transcription. The rule they justify is a SHAPE - if the lines are grouped
// under printed headings, use them - and never a list of stores or of their
// departments.
// ---------------------------------------------------------------------------

/** Words of four letters or more, which is the unit a taxonomy key matches on. */
const significantWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 4);

/** Does this word appear in a taxonomy key, so a reader could reach one with it? */
const reachesTaxonomy = (word: string): boolean =>
  PRODUCT_TAXONOMY.some((key) => significantWords(key).includes(word));

/**
 * Lines whose category ONLY the printed heading can supply: the heading names
 * a department the taxonomy has a word for, and nothing in the printed
 * abbreviation does.
 *
 * Computed from the paper and the taxonomy, never from the expectation file, so
 * it says what the parse could know rather than what a fixture already asserts.
 * `CRAFT TAPE` is deliberately NOT one of these - "tape" reaches a bucket on
 * its own - and it is the control that keeps the rule from reading as "every
 * line under a heading".
 */
const headingDecidedAnchors = (fixture: string): string[] =>
  SECTIONED_FIXTURES[fixture]!.filter(
    (line) =>
      line.section !== null &&
      significantWords(line.section).some(reachesTaxonomy) &&
      !significantWords(line.anchor).some(reachesTaxonomy),
  ).map((line) => line.anchor);

const productionPrompt = (): string =>
  buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }).find(
    (message) => message.role === 'system',
  )!.content!;

describe('printed section headings constrain the category (E.2, R20)', () => {
  for (const fixture of Object.keys(SECTIONED_FIXTURES)) {
    it(`${fixture}: the transcribed sections are the fixture that is committed`, async () => {
      // Drift guard, same discipline as the tax transcription above: the
      // section list and the expectation file describe the same receipt, line
      // for line and in printed order, or one of them has been edited alone.
      const expected = JSON.parse(
        await readFile(join(GOLDEN_DIR, `${fixture}.expected.json`), 'utf8'),
      ) as ReceiptGoldenExpected;
      const identity = parseReceiptIdentityExpectation(expected)!;
      expect(SECTIONED_FIXTURES[fixture]!.map((line) => line.anchor)).toEqual(
        identity.lines.map((line) => line.anchor),
      );
    });
  }

  it('names the lines whose category only the heading supplies', () => {
    // The improvement this slice exists for, on both sectioned fixtures. Each
    // line below prints an abbreviation that reaches no bucket at all: "PEN"
    // and "PLANNER" and "MSC PEASANT" are not products the taxonomy has words
    // for, and "ELECTROLYTE DRK SNGL" reads as a drink. Their printed heading
    // is the evidence, and it is the ONLY evidence, so a parse that ignores
    // headings cannot file any of them and one that reads them files all ten.
    expect({
      'grocery-uncoded-section-headings': headingDecidedAnchors(
        'grocery-uncoded-section-headings',
      ),
      'retail-internal-item-number': headingDecidedAnchors(
        'retail-internal-item-number',
      ),
    }).toEqual({
      'grocery-uncoded-section-headings': ['ELECTROLYTE DRK SNGL'],
      'retail-internal-item-number': [
        'MSC PEASANT',
        'MSC CARDIGAN',
        'MSC CARDIGAN',
        'MSC CARDIGAN',
        'BRA ACCESSOR',
        'MECH PENCIL',
        'HIGHLIGHTER',
        'PEN',
        'PLANNER',
      ],
    });

    // ...and the production prompt is what turns that evidence into an answer.
    // This is the half that reddens if the heading rule is taken out again:
    // the lines above stay heading-decided whatever the prompt says, and
    // without the rule nothing tells the model to read the heading.
    const system = productionPrompt();
    expect(system).toContain(
      'Many registers group their lines under printed SECTION HEADINGS',
    );
    expect(system).toContain('treat it as a CONSTRAINT on the category');
    expect(system).toContain(
      'pick the entry that fits both the product you resolved and the section it was printed under',
    );
  });

  it('asserts a category on every line the Target headings decide', async () => {
    // What "the fixture improves" means for a receipt whose category column
    // was never measured: each heading-decided line now asserts the bucket its
    // heading names, so E.6 measures the rule instead of taking it on trust.
    // The accepted keys are reachable FROM the heading, which is what makes
    // them an assertion about this rule rather than about brand knowledge.
    const fixture = 'retail-internal-item-number';
    const expected = JSON.parse(
      await readFile(join(GOLDEN_DIR, `${fixture}.expected.json`), 'utf8'),
    ) as ReceiptGoldenExpected;
    const identity = parseReceiptIdentityExpectation(expected)!;
    const decided = new Set(headingDecidedAnchors(fixture));
    const sections = new Map(
      SECTIONED_FIXTURES[fixture]!.map((line) => [line.anchor, line.section]),
    );

    for (const line of identity.lines) {
      if (!decided.has(line.anchor)) continue;
      expect({
        anchor: line.anchor,
        asserted: line.canonicalAnyOf ?? null,
      }).not.toEqual({ anchor: line.anchor, asserted: null });
      const headingWords = significantWords(sections.get(line.anchor)!);
      expect(
        line.canonicalAnyOf!.some((key) =>
          significantWords(key).some((word) => headingWords.includes(word)),
        ),
      ).toBe(true);
    }
  });

  it('records how many lines assert a category, so silence stays visible', async () => {
    // The Sprouts count is deliberately unchanged. Its `canonicalProduct`
    // floor is a recorded 1.00, so adding the assertion its VITAMINS line
    // deserves would raise a pinned floor without a measurement behind it -
    // which is E.6's job through the ratchet, not this slice's. Target carries
    // no canonicalProduct floor at all, so its new assertions add a
    // measurement rather than a bar.
    const counted = new Map<string, string>();
    for (const fixture of Object.keys(SECTIONED_FIXTURES)) {
      const expected = JSON.parse(
        await readFile(join(GOLDEN_DIR, `${fixture}.expected.json`), 'utf8'),
      ) as ReceiptGoldenExpected;
      const identity = parseReceiptIdentityExpectation(expected)!;
      const withCategory = identity.lines.filter(
        (line) => line.canonicalAnyOf,
      ).length;
      counted.set(fixture, `${withCategory}/${identity.lines.length}`);
    }
    expect(Object.fromEntries(counted)).toEqual({
      'grocery-uncoded-section-headings': '8/20',
      'retail-internal-item-number': '11/12',
    });
  });

  it('greps every committed merchant, so the store-name list cannot fall behind', async () => {
    // The R20 grep in the prompt suite is only as good as its list. Every
    // merchant the corpus commits must be covered by an entry in it, so a new
    // fixture cannot quietly introduce a name the grep does not look for.
    const entries = (await readdir(GOLDEN_DIR)).filter((name) =>
      name.endsWith('.expected.json'),
    );
    expect(entries.length).toBeGreaterThan(5);
    const uncovered: string[] = [];
    for (const entry of entries) {
      const expected = JSON.parse(
        await readFile(join(GOLDEN_DIR, entry), 'utf8'),
      ) as ReceiptGoldenExpected;
      const merchant = expected['merchant'];
      if (typeof merchant !== 'string') continue;
      const covered = STORE_NAMES.some((store) =>
        merchant.toLowerCase().includes(store.toLowerCase()),
      );
      if (!covered) uncovered.push(merchant);
    }
    expect(uncovered).toEqual([]);
  });

  it('teaches the rule on headings the corpus does not print', () => {
    // Every heading in the corpus, kept out of the prompt: an example drawn
    // from a measured fixture would raise that fixture's number without
    // teaching the model the rule.
    const system = productionPrompt().toLowerCase();
    const start = system.indexOf('many registers group their lines');
    const rule = system.slice(
      start,
      system.indexOf('it must be one of this taxonomy'),
    );
    expect(start).toBeGreaterThan(0);
    for (const heading of PRINTED_SECTION_HEADINGS) {
      expect(rule).not.toContain(heading.toLowerCase());
    }
  });
});

describe('a printed heading is not a taxability oracle (E.2, E.5)', () => {
  // `weston-sprouts.jpg` is the receipt that decides the shape of the rule. It
  // prints a `TAXABLE GROCERY` heading, and two of its three taxable lines
  // print under no heading at all. Everything here runs against E.1's real
  // corroboration, so a future rule that read taxability off headings fails
  // here rather than in production.
  const claim = (isTaxable: (index: number) => boolean) =>
    corroborateTaxability({
      taxCents: ARIZONA_SPROUTS_TAX.taxCents,
      printedTaxBlocks: ARIZONA_SPROUTS_TAX.printedTaxBlocks,
      lineItems: ARIZONA_SPROUTS_LINES.map((line, index) => ({
        rawText: line.rawText,
        totalPriceCents: line.totalPriceCents,
        isDiscount: false,
        isTaxable: isTaxable(index),
      })),
    });

  /** Taxability read off the headings alone: the section that names tax. */
  const fromHeadings = (index: number): boolean =>
    /TAX/.test(ARIZONA_SPROUTS_LINES[index]!.section ?? '');

  /** Taxability as the printed marks have it, which is the truth here. */
  const fromMarks = (index: number): boolean =>
    ARIZONA_SPROUTS_LINES[index]!.isTaxable;

  it('the transcription reconciles against the receipt itself', () => {
    // Two independent closures, exactly as the ground truth records them, so
    // the counter-example below rests on a receipt that adds up rather than on
    // a retyped table.
    const lineTotal = ARIZONA_SPROUTS_LINES.reduce(
      (sum, line) => sum + line.totalPriceCents,
      0,
    );
    expect(lineTotal + ARIZONA_SPROUTS_TAX.taxCents).toBe(
      ARIZONA_SPROUTS_TAX.balanceDueCents,
    );
    const taxable = ARIZONA_SPROUTS_LINES.filter(
      (line) => line.isTaxable,
    ).reduce((sum, line) => sum + line.totalPriceCents, 0);
    for (const block of ARIZONA_SPROUTS_TAX.printedTaxBlocks) {
      expect(block.baseCents).toBe(taxable);
    }
    expect(
      ARIZONA_SPROUTS_TAX.printedTaxBlocks.reduce(
        (sum, block) => sum + block.taxCents,
        0,
      ),
    ).toBe(ARIZONA_SPROUTS_TAX.taxCents);
  });

  it('the printed marks corroborate every line, and the headings do not', () => {
    expect(claim(fromMarks).reasons).toEqual([]);
    expect(claim(fromMarks).taxability).toEqual(
      ARIZONA_SPROUTS_LINES.map((line) => line.isTaxable),
    );

    // The heading-only answer is refused twice over: `M` cannot mean taxed on
    // the line under the heading and untaxed on the two under none, and once
    // those claims go there is no taxable base left for the printed tax.
    expect(claim(fromHeadings).reasons).toEqual([
      'printed-marks-contradict',
      'no-taxable-base',
    ]);
    expect(
      claim(fromHeadings).taxability.every((value) => value === null),
    ).toBe(true);
  });

  it('the heading-only answer is wrong on two of the three taxable lines', () => {
    const wrong = ARIZONA_SPROUTS_LINES.filter(
      (line, index) => fromHeadings(index) !== fromMarks(index),
    );
    expect(wrong.map((line) => line.rawText)).toEqual([
      'STRWBRRY ECOPOUF 1.99 M',
      'VANILLA BODY WASH 15.99 M',
    ]);
    expect(ARIZONA_SPROUTS_LINES.filter((line) => line.isTaxable)).toHaveLength(
      3,
    );
    // The heading that names tax exists, and it is over exactly one line: the
    // reason the rule is tempting, and the reason it is wrong.
    expect(
      ARIZONA_SPROUTS_LINES.filter(
        (line) => line.section === 'TAXABLE GROCERY',
      ),
    ).toHaveLength(1);
  });

  it('the prompt forbids reading taxability off a heading', () => {
    const system = productionPrompt();
    expect(system).toContain('never read taxability off one');
    expect(system).toContain(
      'not even off a heading whose own words mention tax',
    );
  });
});

// ---------------------------------------------------------------------------
// The three fields that were never measured: `unit`, `isTaxable` and `brand`
// (E.4, R22). Asserted per line wherever the paper supports it, and counted
// per fixture so a fixture that says nothing about one of them says so out
// loud instead of reading as coverage.
// ---------------------------------------------------------------------------

/**
 * The line as the paper prints it. A test cannot read a photograph, so the
 * five photographic fixtures are read from the committed transcription and the
 * one reconstruction from its printed source.
 */
async function printedLineFor(
  fixture: string,
  anchor: string,
): Promise<string> {
  const transcribed = TRANSCRIBED.find(
    (receipt) => receipt.fixture === fixture,
  );
  const lines = transcribed
    ? transcribed.lines.map(([rawText]) => rawText)
    : (await readGroceryFixture()).printedLines;
  const printed = lines.find((line) => line.includes(anchor));
  if (printed === undefined) {
    throw new Error(`no printed line of ${fixture} carries "${anchor}"`);
  }
  return printed;
}

describe('unit, taxability and brand are asserted from the paper (E.4, R22)', () => {
  it('records what every committed fixture asserts, including nothing', async () => {
    // The census. A fixture that asserts none of the three appears here as
    // zeros rather than as an absence, so silence is a recorded number that a
    // reviewer can see and a new fixture cannot inherit by default.
    const census: Record<
      string,
      { unit: number; isTaxable: number; brand: number }
    > = {};
    for (const name of await committedFixtureNames()) {
      const expected = await readCommittedExpectation(name);
      const lines = parseReceiptIdentityExpectation(expected)?.lines ?? [];
      census[name] = {
        unit: lines.filter((line) => line.unitAnyOf).length,
        isTaxable: (expected.lineItems ?? []).filter(
          (line) => line['isTaxable'] !== undefined,
        ).length,
        brand: lines.filter((line) => line.brandAnyOf).length,
      };
    }

    expect(census).toEqual({
      'auto-parts-internal-part-code': { unit: 0, isTaxable: 1, brand: 0 },
      'burger-modifier-sublines': { unit: 0, isTaxable: 0, brand: 0 },
      'diner-simple': { unit: 0, isTaxable: 0, brand: 0 },
      'dining-no-merchant': { unit: 0, isTaxable: 0, brand: 0 },
      'discount-service-charge': { unit: 0, isTaxable: 0, brand: 0 },
      'faded-nameless-lines': { unit: 0, isTaxable: 0, brand: 0 },
      'fastfood-zero-modifiers': { unit: 0, isTaxable: 0, brand: 0 },
      'gratuity-printed': { unit: 0, isTaxable: 0, brand: 0 },
      'grocery-abbreviated-upc': { unit: 1, isTaxable: 13, brand: 7 },
      'grocery-uncoded-bracket-tax': { unit: 1, isTaxable: 6, brand: 1 },
      'grocery-uncoded-dual-tax-mark': { unit: 0, isTaxable: 14, brand: 3 },
      'grocery-uncoded-section-headings': { unit: 0, isTaxable: 4, brand: 0 },
      'italian-euro': { unit: 0, isTaxable: 0, brand: 0 },
      'long-receipt-merge': { unit: 0, isTaxable: 0, brand: 0 },
      'no-date-qty-lines': { unit: 0, isTaxable: 0, brand: 0 },
      'pdf-emailed-invoice-usd': { unit: 0, isTaxable: 0, brand: 0 },
      'pdf-online-order-multiline-eur': { unit: 0, isTaxable: 0, brand: 0 },
      'pdf-payment-receipt-inr': { unit: 0, isTaxable: 0, brand: 0 },
      'qty-unit-prices': { unit: 0, isTaxable: 0, brand: 0 },
      'restaurant-discount-qty': { unit: 0, isTaxable: 0, brand: 0 },
      'restaurant-service-fee': { unit: 0, isTaxable: 0, brand: 0 },
      'retail-internal-item-number': { unit: 0, isTaxable: 12, brand: 0 },
    });

    // The sixteen MIT restaurant and PDF fixtures assert none of the three,
    // and that is a statement about the EVIDENCE, not about the receipts: the
    // ground-truth document transcribes the five photographs and nothing else,
    // and a value read off an image by a builder instead of off that document
    // is a value invented. E.5 is where more paper enters the corpus.
    const silent = Object.entries(census).filter(
      ([, counts]) => counts.unit + counts.isTaxable + counts.brand === 0,
    );
    expect(silent).toHaveLength(16);
  });

  it('an all-null parse scores 0 on each of the three (R22 falsification)', async () => {
    const totals = { unit: 0, isTaxable: 0, brand: 0 };
    for (const name of await committedFixtureNames()) {
      const expected = await readCommittedExpectation(name);

      // `unit` and `brand` are rates. Every OTHER field is answered correctly,
      // so nothing but the two nulls can move their tallies.
      const identity = parseReceiptIdentityExpectation(expected);
      if (identity) {
        const tally = scoreReceiptIdentity(identity, {
          lineItems: identity.lines.map((line) => ({
            ...perfectIdentityLine(line),
            brand: null,
            unit: null,
          })),
        } as never);
        for (const field of ['unit', 'brand'] as const) {
          expect({ name, field, matched: tally[field].matched }).toEqual({
            name,
            field,
            matched: 0,
          });
          totals[field] += tally[field].scored;
        }
      }

      // Taxability is exact. Building the parse FROM the expectation makes
      // every other line field agree by construction, so each remaining
      // mismatch is one asserted taxability the all-null parse failed - which
      // is what lets this count a field the runner's categories do not name
      // (D-076).
      const lineItems = expected.lineItems ?? [];
      const asserted = lineItems.filter(
        (line) => line['isTaxable'] !== undefined,
      );
      expect(
        compareReceiptGoldenResult(
          { lineItems },
          {
            lineItems: lineItems.map((line) => ({ ...line, isTaxable: null })),
          },
        ),
      ).toEqual(asserted.map(() => 'line_item_field'));
      totals.isTaxable += asserted.length;
    }

    // And the corpus asserts something on all three, or "scores 0" would be
    // the empty claim that nothing was scored at all.
    expect(totals).toEqual({ unit: 2, isTaxable: 50, brand: 11 });
  });

  it('asserts a brand only where the line prints one, or the prompt teaches it', async () => {
    // The printed-versus-interpreted split for brand. A brand is RESOLVED, so
    // the fixture may only ask for one the evidence actually carries: the
    // brand name legible in the line's own printed text, or one of the two
    // register abbreviations the production prompt itself teaches by example.
    // "GW ORG LS BLK BNS" is Greenwise and "TFM HLF HLF" is The Fresh Market,
    // and neither is asserted anywhere: knowing them needs the store, which
    // R20 keeps out of the prompt and this keeps out of the fixtures.
    const prompt = normalizeIdentityText(productionPrompt());
    const provenance: string[] = [];
    for (const name of await committedFixtureNames()) {
      const identity = parseReceiptIdentityExpectation(
        await readCommittedExpectation(name),
      );
      for (const line of identity?.lines ?? []) {
        if (!line.brandAnyOf) continue;
        const printed = normalizeIdentityText(
          await printedLineFor(name, line.anchor),
        );
        for (const term of line.brandAnyOf) {
          const needle = normalizeIdentityText(term)!;
          const source = printed?.includes(needle)
            ? 'printed on the line'
            : prompt?.includes(needle)
              ? 'taught by the prompt'
              : 'UNSUPPORTED';
          provenance.push(`${name} ${line.anchor} -> ${term}: ${source}`);
        }
      }
    }

    expect(provenance).toEqual([
      'grocery-abbreviated-upc GV PREM 6M -> great value: taught by the prompt',
      'grocery-abbreviated-upc SBR 8OZ PN -> sabra: taught by the prompt',
      'grocery-abbreviated-upc SBR 8OZ PN -> sabra: taught by the prompt',
      'grocery-abbreviated-upc CASCADE GEL -> cascade: printed on the line',
      'grocery-abbreviated-upc NYX BUT GLOSS -> nyx: printed on the line',
      'grocery-abbreviated-upc GV WHT BREAD -> great value: taught by the prompt',
      'grocery-abbreviated-upc GV 2% MLK GAL -> great value: taught by the prompt',
      'grocery-uncoded-bracket-tax WILDBRINE RED BEET -> wildbrine: printed on the line',
      'grocery-uncoded-dual-tax-mark HONEST KIDS STRWBY -> honest kids: printed on the line',
      'grocery-uncoded-dual-tax-mark SIETE TACO SSNING -> siete: printed on the line',
      'grocery-uncoded-dual-tax-mark SIETE MAIZ CRN SHL -> siete: printed on the line',
    ]);
  });

  it('asserts a unit only on the two lines the corpus prints one on', async () => {
    // Almost no register prints a unit. Of the 22 committed fixtures, one
    // line weighs its item and one counts it out; every other line prices a
    // package, which the prompt calls unit null. So this is a two-sample
    // measurement, and the census above is what keeps that visible rather
    // than letting a `unit` rate read as if the corpus tested it broadly.
    const PRINTED_UNITS = [
      {
        fixture: 'grocery-abbreviated-upc',
        anchor: 'BANANAS',
        printed: '2.34 lb @ 0.58 /lb',
        accepts: ['lb'],
      },
      {
        fixture: 'grocery-uncoded-bracket-tax',
        anchor: 'MD CUPS - PINEAPPL',
        printed: '1.00 @ $4.99/EA',
        accepts: ['ea'],
      },
    ];

    // Provenance: each printed measure appears in a COMMITTED record of what
    // the paper says - the reconstruction's own source, or the ground-truth
    // transcription of a photograph - and never only in this test.
    const [groundTruth, grocery] = await Promise.all([
      readFile(
        join(
          import.meta.dir,
          '../../../../../docs/plans/2026-08-11-receipt-fixture-ground-truth.md',
        ),
        'utf8',
      ),
      readGroceryFixture(),
    ]);
    for (const entry of PRINTED_UNITS) {
      expect(
        groundTruth.includes(entry.printed) ||
          grocery.printedText.includes(entry.printed),
      ).toBe(true);
    }

    const asserted: Array<{
      fixture: string;
      anchor: string;
      accepts: string[];
    }> = [];
    for (const name of await committedFixtureNames()) {
      const identity = parseReceiptIdentityExpectation(
        await readCommittedExpectation(name),
      );
      for (const line of identity?.lines ?? []) {
        if (!line.unitAnyOf) continue;
        asserted.push({
          fixture: name,
          anchor: line.anchor,
          accepts: line.unitAnyOf,
        });
      }
    }
    expect(asserted).toEqual(
      PRINTED_UNITS.map((entry) => ({
        fixture: entry.fixture,
        anchor: entry.anchor,
        accepts: entry.accepts,
      })),
    );
  });

  it('accepts a spelling the model picks, and no unit at all is still wrong', () => {
    // Both fields are resolved TEXT, so the fixture accepts the answers that
    // are right and refuses the ones that are not. Exact string equality would
    // fail "LB" and "Sabra Dipping Co."; accepting anything non-null would
    // pass "Sweet Baby Ray's".
    const identity: ReceiptIdentityExpectation = {
      lines: [
        {
          anchor: 'SBR 8OZ PN',
          brandAnyOf: ['sabra'],
          unitAnyOf: ['lb'],
        },
      ],
    };
    const score = (line: Record<string, unknown>) =>
      scoreReceiptIdentity(identity, {
        lineItems: [{ rawText: 'SBR 8OZ PN 2.97 N', ...line }],
      });

    expect(score({ brand: 'Sabra Dipping Co.', unit: 'LB' })).toMatchObject({
      brand: { scored: 1, matched: 1 },
      unit: { scored: 1, matched: 1 },
    });
    expect(score({ brand: 'lbs', unit: 'lbs' })).toMatchObject({
      brand: { scored: 1, matched: 0 },
      unit: { scored: 1, matched: 1 },
    });
    expect(score({ brand: null, unit: null })).toMatchObject({
      brand: { scored: 1, matched: 0 },
      unit: { scored: 1, matched: 0 },
    });
    expect(score({})).toMatchObject({
      brand: { scored: 1, matched: 0 },
      unit: { scored: 1, matched: 0 },
    });
  });

  it('refuses an accepted term with nothing in it to compare', () => {
    // The same failure class the canonical clamp guard catches: a term that
    // normalizes to nothing could never match any answer, so the line it was
    // written to police would score a permanent zero and read as a model
    // failure forever.
    for (const key of ['brandAnyOf', 'unitAnyOf']) {
      expect(() =>
        parseReceiptIdentityExpectation({
          identity: { lines: [{ anchor: 'SBR 8OZ PN', [key]: ['-'] }] },
        }),
      ).toThrow('characters the matcher compares');
    }
  });
});
