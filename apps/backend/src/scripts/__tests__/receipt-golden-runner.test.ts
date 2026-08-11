import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { normalizeCanonicalProduct } from '@my-eb-app/shared';
import {
  addReceiptIdentityTally,
  applyRecordedIdentityBaseline,
  compareReceiptGoldenResult,
  createEmptyReceiptIdentityTally,
  evaluateReceiptGoldenFixture,
  findReceiptIdentityThresholdFailures,
  main as runReceiptParseGolden,
  normalizeIdentityText,
  parseReceiptGoldenArguments,
  parseReceiptIdentityExpectation,
  receiptIdentityAccuracy,
  recordedIdentityBaseline,
  RECEIPT_IDENTITY_CANONICAL_FALLBACK,
  RECEIPT_IDENTITY_FIELDS,
  scoreReceiptIdentity,
  serializeReceiptParseGoldenReport,
  toReceiptIdentityReport,
  type ReceiptGoldenExpected,
  type ReceiptGoldenFixture,
  type ReceiptIdentityExpectation,
  type ReceiptParseGoldenReport,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import { readPrintedFixtureLines } from '../../../../../scripts/testing/receipt-golden/build-reconstructed-fixture';
import { readPrintedTaxability } from '../../services/receipt-parse.schema';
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
      filter: 'diner',
      model: undefined,
    });
    expect(parseReceiptGoldenArguments(['--live'])).toEqual({
      liveRequested: true,
      recordBaseline: false,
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
      canonicalProduct: { scored: 1, matched: 1 },
      quantity: { scored: 3, matched: 3 },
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
      canonicalProduct: { scored: 1, matched: 0 },
      quantity: { scored: 3, matched: 1 },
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
      canonicalProduct: { scored: 1, matched: 0 },
      quantity: { scored: 1, matched: 0 },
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
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 0 },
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
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 0 },
    });
    addReceiptIdentityTally(total, {
      upc: { scored: 1, matched: 0 },
      name: { scored: 0, matched: 0 },
      canonicalProduct: { scored: 0, matched: 0 },
      quantity: { scored: 1, matched: 1 },
    });

    expect(toReceiptIdentityReport(total)).toEqual({
      upc: { scored: 3, matched: 2, accuracy: 2 / 3 },
      name: { scored: 3, matched: 1, accuracy: 1 / 3 },
      canonicalProduct: { scored: 0, matched: 0, accuracy: null },
      quantity: { scored: 2, matched: 1, accuracy: 0.5 },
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
      canonicalProduct: { scored: 4, matched: 2 },
      quantity: { scored: 0, matched: 0 },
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

describe('recorded identity baseline', () => {
  const measuredTally = {
    upc: { scored: 4, matched: 4 },
    name: { scored: 8, matched: 5 },
    canonicalProduct: { scored: 8, matched: 3 },
    quantity: { scored: 0, matched: 0 },
  };

  it('records what was measured and floors it below the sample', () => {
    expect(
      recordedIdentityBaseline(measuredTally, {
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
      }),
    ).toEqual({
      // 5/8 = 0.625 floors to 0.60, 3/8 = 0.375 floors to 0.35: one sample of a
      // non-deterministic model must not become a floor it fails half the time.
      thresholds: { upc: 1, name: 0.6, canonicalProduct: 0.35 },
      measured: { upc: 1, name: 0.625, canonicalProduct: 0.375 },
      measuredAt: '2026-08-09',
      measuredModel: 'gemini-3.5-flash-lite',
    });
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
      recordedIdentityBaseline(measuredTally, {
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
      }),
    );

    if (!outcome.recorded) throw new Error('the run held its only floor');
    const after = outcome.fileText;
    expect(JSON.parse(after)).toEqual({
      totalCents: 6001,
      lineItems: [{ lineNo: 1, totalPriceCents: 296 }],
      identity: {
        thresholds: { upc: 1, name: 0.6, canonicalProduct: 0.35 },
        measured: { upc: 1, name: 0.625, canonicalProduct: 0.375 },
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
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
        thresholds: { upc: 1 },
        measured: { upc: 1 },
        measuredAt: '2026-08-09',
        measuredModel: 'gemini-3.5-flash-lite',
      }),
    ).toEqual({ recorded: true, fileText: before });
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
  };
  const fixtureRecording = (thresholds: Record<string, number>) =>
    `${JSON.stringify(
      {
        totalCents: 6001,
        identity: {
          thresholds,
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
      thresholds: { upc: 0.9, name: 1 },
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
      thresholds: { upc: 1, name: 0.85 },
      measured: { upc: 1, name: 0.875 },
    });

    if (!outcome.recorded) throw new Error('the run held every floor');
    const identity = (JSON.parse(outcome.fileText) as ReceiptGoldenExpected)
      .identity as { thresholds: Record<string, number> };
    expect(identity.thresholds).toEqual({ upc: 1, name: 0.85 });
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
    // drop it entirely rather than keep it.
    const outcome = applyRecordedIdentityBaseline(
      fixtureRecording({ quantity: 0.85 }),
      { ...RATCHET_BASELINE, thresholds: { upc: 1 }, measured: { upc: 1 } },
    );
    expect(outcome).toEqual({ recorded: false, regressed: ['quantity'] });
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
      rawText: line.anchor,
      upc: line.upc ?? null,
      name: (line.nameAllOf ?? ['unnamed line']).join(' '),
      canonicalProduct: line.canonicalAnyOf?.[0] ?? null,
      quantity: line.quantity ?? null,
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

  it('asserts the taxability its printed tax codes and printed tax agree on (D-072)', async () => {
    const { expected, printedLines } = await readGroceryFixture();
    const asserted = (expected.lineItems ?? []).map(
      (line) => line['isTaxable'],
    );

    // 1. Against the printed marks. Every item line prints a tax code AFTER its
    // price, and nothing else on the receipt does - not the header, not the
    // `F` food flag the defect misread, not SUBTOTAL/TAX/TOTAL. So reading the
    // printed source in order must reproduce the fixture's column exactly.
    const printedTaxability = printedLines
      .map((line) => readPrintedTaxability(line))
      .filter((value): value is boolean => value !== null);
    expect(printedTaxability).toEqual(asserted as boolean[]);
    expect(printedTaxability).toHaveLength(13);

    // The mark the defect misread is on this receipt - 7 lines print a lone
    // `F` - and it is not what the reader above picked up. The clearest proof
    // is the weighed produce line, which prints the flag with its code and its
    // tax code down on the continuation line: the flag alone reads as nothing.
    const foodFlagLines = printedLines.filter((line) => /\bF\b/.test(line));
    expect(foodFlagLines).toHaveLength(7);
    const flagWithoutTaxCode = printedLines.find((line) =>
      line.startsWith('BANANAS'),
    );
    expect(flagWithoutTaxCode).toContain(' F');
    expect(readPrintedTaxability(flagWithoutTaxCode)).toBeNull();

    // 2. Against the printed money, which knows nothing about letters: the
    // lines the fixture calls taxable, at the printed rate, must produce the
    // printed tax. This is what makes the column falsifiable rather than a
    // restatement of the reader above.
    const taxableTotal = (expected.lineItems ?? [])
      .filter((line) => line['isTaxable'] === true)
      .reduce((sum, line) => sum + (line['totalPriceCents'] as number), 0);
    expect(Math.round(taxableTotal * 0.07)).toBe(
      expected['taxCents'] as number,
    );
    // ...and the non-taxable lines must not be able to produce it too.
    const allLinesTotal = (expected.lineItems ?? []).reduce(
      (sum, line) => sum + (line['totalPriceCents'] as number),
      0,
    );
    expect(Math.round(allLinesTotal * 0.07)).not.toBe(
      expected['taxCents'] as number,
    );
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
      rawText: line.anchor,
      upc: line.upc ?? null,
      name: (line.nameAllOf ?? ['unnamed line']).join(' '),
      canonicalProduct: line.canonicalAnyOf?.[0] ?? null,
      quantity: line.quantity ?? null,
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
          false,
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
          false,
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
          false,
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
          true,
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
          true,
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
          false,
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
              false,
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
          false,
        );
        expect(outcome.mismatches).toEqual(['provider_or_schema']);
        // A provider failure is not a zero score: it never measured anything.
        expect(outcome.identity.upc).toEqual({ scored: 0, matched: 0 });
      },
    );
  });
});
