#!/usr/bin/env bun
/**
 * Real receipt parse-fidelity evaluation.
 *
 * This suite spends live-provider tokens and reads both the tracked MIT corpus
 * and the optional gitignored golden-local corpus. It therefore requires two
 * explicit live signals, never runs in CI, and emits aggregate JSON only.
 * Expected values are still compared exactly in memory.
 *
 * Three kinds of expectation live in a `<name>.expected.json`:
 *   - EXACT: receipt fields and line money, compared exactly; any miss fails
 *     the fixture.
 *   - IDENTITY (`identity`): what the parser worked out each line IS - its
 *     product code, name, canonical product and quantity - reported as
 *     accuracy RATES against floors recorded from a measured run. See the
 *     "Product identity accuracy" section below and README.md.
 *   - SELF-CONSISTENCY (`brandConsistent`): whether the parse contradicts
 *     ITSELF about a brand, across lines carrying one printed code and across
 *     lines whose codes share a GS1 company prefix
 *     (`receipt-product-identity.ts`). Exact, not a rate: a receipt either
 *     contradicts itself or it does not. This is also where the company-prefix
 *     tier gets its false-positive rate measured, which is why it counts here
 *     while a real scan does not act on it.
 *
 * Usage from apps/backend:
 *   RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
 *   RECEIPT_PARSE_FILTER=diner RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
 *
 * `--record-baseline` writes each matching fixture's measured identity
 * accuracy back into its expectation file as the floor later runs must hold
 * (that run is not judged against the floor it writes).
 */

import { readdir, readFile, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { normalizeCanonicalProduct } from '@my-eb-app/shared';
import {
  createLiveReceiptParseRunner,
  parseLiveReceiptBenchmarkModel,
  validateLiveReceiptParseEnvironment,
  type LiveReceiptParseEnvironment,
  type LiveReceiptParseGuardOptions,
  type LiveReceiptParseInput,
  type LiveReceiptParseRunner,
} from '../../../apps/backend/scripts/lib/live-receipt-parse';
import {
  assessBrandConsistency,
  toReceiptIdentityLines,
} from '../../../apps/backend/src/services/receipt-product-identity';
import type { BenchmarkModelId } from '../../../apps/backend/src/benchmarks/ai-models/model-matrix';

const ROOT = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIRS = [join(ROOT, 'golden'), join(ROOT, 'golden-local')];
const RECEIPT_PARSE_LIVE_OPT_IN = 'RECEIPT_PARSE_LIVE_PROVIDER';

export type ReceiptGoldenExpectedLine = {
  lineNo: number;
  [key: string]: unknown;
};

export type ReceiptGoldenExpected = {
  minConfidence?: number;
  lineItemCount?: number;
  lineItems?: ReceiptGoldenExpectedLine[];
  identity?: unknown;
  /**
   * Must the parse be free of brand disagreements between lines carrying one
   * printed code, or lines whose codes share a GS1 company prefix (S4)?
   * `false` asserts the opposite, so a fixture built to contain a
   * contradiction proves the check fires.
   */
  brandConsistent?: boolean;
  [key: string]: unknown;
};

/**
 * Expected keys that are NOT a top-level parse field to compare exactly.
 * Every consumer of an expectation file has to skip the same set, so the set
 * lives here rather than being restated per consumer (the benchmark scorer
 * counts top-level fields from it: `benchmarks/ai-models/receipt-parse.ts`).
 */
export const RECEIPT_GOLDEN_AGGREGATE_KEYS = [
  'lineItems',
  'minConfidence',
  'lineItemCount',
  'identity',
  'brandConsistent',
] as const;

export const RECEIPT_PARSE_MISMATCH_CATEGORIES = [
  'fixture_definition',
  'fixture_read',
  'provider_or_schema',
  'top_level_field',
  'confidence_floor',
  'line_item_count',
  'missing_line_item',
  'line_item_field',
  'identity_threshold',
  'brand_conflict',
] as const;

export type ReceiptParseMismatchCategory =
  (typeof RECEIPT_PARSE_MISMATCH_CATEGORIES)[number];
export type ReceiptParseMismatchCounts = Record<
  ReceiptParseMismatchCategory,
  number
>;

export type ReceiptGoldenFixture = {
  name: string;
  kind: 'image' | 'pdf';
  file: string;
  dir: string;
};

type ReceiptGoldenArguments = {
  liveRequested: boolean;
  /** Write the measured identity accuracy back into each fixture as its floor. */
  recordBaseline: boolean;
  filter: string | undefined;
  model: BenchmarkModelId | undefined;
};

export type ReceiptParseGoldenReport = {
  schemaVersion: 1;
  suite: 'receipt-parse-fidelity';
  evaluationMode: 'live';
  filterApplied: boolean;
  fixtureCount: number;
  passedFixtureCount: number;
  failedFixtureCount: number;
  mismatchCounts: ReceiptParseMismatchCounts;
  /** How many of the evaluated fixtures assert product identity at all. */
  identityFixtureCount: number;
  identityAccuracy: ReceiptIdentityReport;
};

// ===========================================================================
// Product identity accuracy (scan accuracy S2)
// ===========================================================================

/**
 * The four fields that answer "did the parser work out WHAT this line is".
 *
 * They are reported as accuracy RATES rather than as pass/fail assertions,
 * because identity is the part of a parse that is currently wrong often
 * enough that one exact-match assertion per line would only ever say "failed".
 * A rate with a floor makes the current level visible and makes any later
 * change prove itself against it.
 */
export const RECEIPT_IDENTITY_FIELDS = [
  'upc',
  'name',
  'canonicalProduct',
  'quantity',
] as const;

export type ReceiptIdentityField = (typeof RECEIPT_IDENTITY_FIELDS)[number];

const identityThresholdsSchema = z
  .object({
    upc: z.number().min(0).max(1).optional(),
    name: z.number().min(0).max(1).optional(),
    canonicalProduct: z.number().min(0).max(1).optional(),
    quantity: z.number().min(0).max(1).optional(),
  })
  .strict();

/**
 * What the production clamp stores for a value the taxonomy does not contain
 * (`normalizeCanonicalProduct`). It is the one canonical value an expectation
 * may NOT accept - see `identityExpectedLineSchema`.
 */
export const RECEIPT_IDENTITY_CANONICAL_FALLBACK = 'other';

const identityExpectedLineSchema = z
  .object({
    /**
     * A substring of the line EXACTLY as printed ("SBR 8OZ PN"), used to find
     * the line in the parse output. Identity is a property of a printed line,
     * not of an output index: a weighed item prints over two lines and a
     * merchant can repeat a line, so matching on `lineNo` would score the
     * wrong line whenever the model numbers those differently. Repeated
     * anchors are consumed in printed order.
     */
    anchor: z.string().min(1),
    upc: z.string().min(1).nullable().optional(),
    /** Lower-cased substrings that must ALL appear in the resolved name. */
    nameAllOf: z.array(z.string().min(1)).optional(),
    /** Known hallucinations for this line; any hit is a wrong name. */
    nameNoneOf: z.array(z.string().min(1)).optional(),
    /**
     * Accepted taxonomy keys, compared after the production clamp. Every key
     * must be a REAL bucket, spelled as the taxonomy spells it, and the clamp's
     * fallback is not a permitted answer (see the superRefine below).
     */
    canonicalAnyOf: z.array(z.string().min(1)).min(1).optional(),
    quantity: z.number().nullable().optional(),
  })
  .strict()
  .superRefine((line, context) => {
    for (const [index, canonical] of (line.canonicalAnyOf ?? []).entries()) {
      if (canonical === RECEIPT_IDENTITY_CANONICAL_FALLBACK) {
        context.addIssue({
          code: 'custom',
          path: ['canonicalAnyOf', index],
          // The scored value is the CLAMPED one, and the clamp maps every
          // out-of-taxonomy string onto the fallback - so an expectation that
          // accepts the fallback is satisfied by any non-null answer, right or
          // wrong, and reports 100% on the very line it exists to police.
          // A product the taxonomy has no bucket for asserts no canonical at
          // all; its identity is policed by `nameAllOf`/`nameNoneOf`.
          message:
            'canonicalAnyOf may not accept the clamp fallback: it matches every wrong answer too',
        });
        continue;
      }
      if (normalizeCanonicalProduct(canonical) !== canonical) {
        context.addIssue({
          code: 'custom',
          path: ['canonicalAnyOf', index],
          // The other direction of the same clamp: an actual value is always a
          // taxonomy key or the fallback, so an accepted key the taxonomy does
          // not spell that way could never match and would score a permanent 0.
          message:
            'canonicalAnyOf must name a product taxonomy key exactly as the taxonomy spells it',
        });
      }
    }
  });

export const receiptIdentityExpectationSchema = z
  .object({
    /** Floors, recorded from a measured run; a field below its floor fails. */
    thresholds: identityThresholdsSchema.optional(),
    /** The measured run the floors came from, kept for provenance. */
    measured: identityThresholdsSchema.optional(),
    measuredAt: z.string().min(1).optional(),
    measuredModel: z.string().min(1).optional(),
    lines: z.array(identityExpectedLineSchema).min(1),
  })
  .strict()
  .superRefine((value, context) => {
    for (const field of RECEIPT_IDENTITY_FIELDS) {
      const threshold = value.thresholds?.[field];
      const measured = value.measured?.[field];
      if (threshold !== undefined && measured !== undefined) {
        if (threshold > measured) {
          context.addIssue({
            code: 'custom',
            path: ['thresholds', field],
            message: 'A threshold may not exceed the accuracy measured for it',
          });
        }
      }
    }
  });

export type ReceiptIdentityExpectation = z.infer<
  typeof receiptIdentityExpectationSchema
>;

export type ReceiptIdentityTally = Record<
  ReceiptIdentityField,
  { scored: number; matched: number }
>;

export type ReceiptIdentityReport = Record<
  ReceiptIdentityField,
  { scored: number; matched: number; accuracy: number | null }
>;

export function createEmptyReceiptIdentityTally(): ReceiptIdentityTally {
  return {
    upc: { scored: 0, matched: 0 },
    name: { scored: 0, matched: 0 },
    canonicalProduct: { scored: 0, matched: 0 },
    quantity: { scored: 0, matched: 0 },
  };
}

/**
 * Reads the identity block off an expectation file.
 *
 * A malformed block THROWS rather than being ignored: a mistyped key in a
 * fixture would otherwise silently score nothing and report a perfect,
 * meaningless rate.
 */
export function parseReceiptIdentityExpectation(
  expected: ReceiptGoldenExpected,
): ReceiptIdentityExpectation | undefined {
  if (expected.identity === undefined) return undefined;
  return receiptIdentityExpectationSchema.parse(expected.identity);
}

/** Case-, punctuation- and spacing-insensitive form used for text matching. */
export function normalizeIdentityText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length > 0 ? normalized : null;
}

function identityNameMatches(
  expectedLine: ReceiptIdentityExpectation['lines'][number],
  actual: Record<string, unknown>,
): boolean {
  const name = normalizeIdentityText(actual['name']);
  if (name === null) return false;
  for (const required of expectedLine.nameAllOf ?? []) {
    const term = normalizeIdentityText(required);
    if (term === null || !name.includes(term)) return false;
  }
  for (const forbidden of expectedLine.nameNoneOf ?? []) {
    const term = normalizeIdentityText(forbidden);
    if (term !== null && name.includes(term)) return false;
  }
  return true;
}

function identityCanonicalMatches(
  accepted: string[],
  actual: Record<string, unknown>,
): boolean {
  const raw = actual['canonicalProduct'];
  // The parse worker clamps onto the taxonomy before storing, so the stored
  // value is what must be scored (`receipt-parse.service.ts`). That is only a
  // sound measurement because `accepted` can never contain the clamp's
  // fallback: everything the taxonomy does not recognize lands there, so
  // accepting it would credit every wrong guess (enforced by the schema).
  const clamped = normalizeCanonicalProduct(
    typeof raw === 'string' ? raw : null,
  );
  return clamped !== undefined && accepted.includes(clamped);
}

/**
 * Finds the parsed line an expectation refers to: the first not-yet-consumed
 * line whose printed text contains the anchor.
 */
function findIdentityLine(
  anchor: string,
  actualLines: Array<Record<string, unknown>>,
  consumed: Set<number>,
): Record<string, unknown> | undefined {
  const needle = normalizeIdentityText(anchor);
  if (needle === null) return undefined;
  for (const [index, line] of actualLines.entries()) {
    if (consumed.has(index)) continue;
    const printed = normalizeIdentityText(line['rawText']);
    if (printed !== null && printed.includes(needle)) {
      consumed.add(index);
      return line;
    }
  }
  return undefined;
}

/** One field's claim about ONE printed line, checked against the parsed line. */
type ReceiptIdentityAssertion = [
  ReceiptIdentityField,
  (actual: Record<string, unknown>) => boolean,
];

/**
 * What an expectation asserts about one printed line, as a list of field
 * predicates. Both sides of the rate read this ONE list - the denominator is
 * its length and the numerator is the predicates that hold - so a field can
 * never be counted as scored by one rule and as matched by another.
 *
 * Every predicate takes a line that EXISTS. An absent line is not a value to
 * compare against (see `scoreReceiptIdentity`).
 */
function identityLineAssertions(
  expectedLine: ReceiptIdentityExpectation['lines'][number],
): ReceiptIdentityAssertion[] {
  const assertions: ReceiptIdentityAssertion[] = [];
  const expectedUpc = expectedLine.upc;
  if (expectedUpc !== undefined) {
    assertions.push([
      'upc',
      (actual) => (actual['upc'] ?? null) === expectedUpc,
    ]);
  }
  if (expectedLine.nameAllOf || expectedLine.nameNoneOf) {
    assertions.push([
      'name',
      (actual) => identityNameMatches(expectedLine, actual),
    ]);
  }
  const canonicalAnyOf = expectedLine.canonicalAnyOf;
  if (canonicalAnyOf) {
    assertions.push([
      'canonicalProduct',
      (actual) => identityCanonicalMatches(canonicalAnyOf, actual),
    ]);
  }
  const expectedQuantity = expectedLine.quantity;
  if (expectedQuantity !== undefined) {
    assertions.push([
      'quantity',
      (actual) => (actual['quantity'] ?? null) === expectedQuantity,
    ]);
  }
  return assertions;
}

/**
 * Scores every asserted identity field on a fixture. A line the parse never
 * produced counts as scored-and-wrong for each field it asserts, so dropping a
 * line can never look better than misreading it.
 */
export function scoreReceiptIdentity(
  expectation: ReceiptIdentityExpectation,
  result: Record<string, unknown>,
): ReceiptIdentityTally {
  const tally = createEmptyReceiptIdentityTally();
  const actualLines = Array.isArray(result['lineItems'])
    ? (result['lineItems'] as Array<Record<string, unknown>>)
    : [];
  const consumed = new Set<number>();
  for (const expectedLine of expectation.lines) {
    const actual = findIdentityLine(expectedLine.anchor, actualLines, consumed);
    for (const [field, holds] of identityLineAssertions(expectedLine)) {
      tally[field].scored++;
      // A missing line is never fed to a predicate. Reading its fields as
      // `undefined ?? null` would score every assertion whose value IS null -
      // an unprinted product code, or D7's refused pack count - as a MATCH,
      // so a model that dropped or merged the line away would out-score one
      // that merely misread it, and the fixture would report the absence as
      // the very thing it exists to prove.
      if (actual !== undefined && holds(actual)) tally[field].matched++;
    }
  }
  return tally;
}

export function addReceiptIdentityTally(
  total: ReceiptIdentityTally,
  addition: ReceiptIdentityTally,
): void {
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    total[field].scored += addition[field].scored;
    total[field].matched += addition[field].matched;
  }
}

/** Accuracy for one field, or null when the corpus asserts nothing for it. */
export function receiptIdentityAccuracy(
  tally: ReceiptIdentityTally,
  field: ReceiptIdentityField,
): number | null {
  const { scored, matched } = tally[field];
  return scored === 0 ? null : matched / scored;
}

export function toReceiptIdentityReport(
  tally: ReceiptIdentityTally,
): ReceiptIdentityReport {
  return {
    upc: { ...tally.upc, accuracy: receiptIdentityAccuracy(tally, 'upc') },
    name: { ...tally.name, accuracy: receiptIdentityAccuracy(tally, 'name') },
    canonicalProduct: {
      ...tally.canonicalProduct,
      accuracy: receiptIdentityAccuracy(tally, 'canonicalProduct'),
    },
    quantity: {
      ...tally.quantity,
      accuracy: receiptIdentityAccuracy(tally, 'quantity'),
    },
  };
}

/**
 * Floors are rounded DOWN to the nearest 5 points of the accuracy actually
 * measured. A baseline is one sample of a non-deterministic model, so a floor
 * set exactly at it would fail on the next run half the time and stop meaning
 * "this got worse".
 */
const IDENTITY_THRESHOLD_STEPS = 20;

export type ReceiptIdentityBaseline = Pick<
  ReceiptIdentityExpectation,
  'thresholds' | 'measured' | 'measuredAt' | 'measuredModel'
>;

/**
 * Turns a measured run into the floors a fixture records (D9: thresholds are
 * recorded at measured levels, never guessed, so later slices prove an
 * improvement instead of asserting one). A field the corpus asserts nothing
 * for records nothing.
 */
export function recordedIdentityBaseline(
  tally: ReceiptIdentityTally,
  context: { measuredAt: string; measuredModel: string },
): ReceiptIdentityBaseline {
  const thresholds: Record<string, number> = {};
  const measured: Record<string, number> = {};
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    const accuracy = receiptIdentityAccuracy(tally, field);
    if (accuracy === null) continue;
    measured[field] = Number(accuracy.toFixed(4));
    // Divided as integers so the floor is an exact 0.05 step, not 0.6000000001.
    thresholds[field] =
      Math.floor(accuracy * IDENTITY_THRESHOLD_STEPS) /
      IDENTITY_THRESHOLD_STEPS;
  }
  return {
    thresholds,
    measured,
    measuredAt: context.measuredAt,
    measuredModel: context.measuredModel,
  };
}

/**
 * What a recording run did to the expectation file. A refusal is a real
 * outcome and is reported, never a silent no-op: the whole hazard here is a
 * recording that looks like it worked.
 */
export type RecordedIdentityBaselineOutcome =
  | { recorded: true; fileText: string }
  | { recorded: false; regressed: ReceiptIdentityField[] };

/**
 * Writes a measured baseline back into an expectation file, leaving every
 * other expectation untouched.
 *
 * **A floor may only ever rise (the ratchet).** Recording is the one path that
 * writes thresholds, and it previously overwrote them with whatever the
 * recording run happened to score, in a suite where `--record-baseline`
 * deliberately exempts its own run from being judged. So a single unlucky draw
 * silently REPLACED a floor with a lower one and the suite went green on the
 * weaker bar - the exact "re-record the floors until the slice passes" failure
 * the plan forbids, arriving by accident rather than by intent. The rule was
 * written down and enforced only by the operator remembering it; now the tool
 * enforces it:
 *
 *   - A run that scored BELOW any recorded floor records nothing at all and
 *     names the fields that regressed, so the operator sees a refusal instead
 *     of a quietly weakened fixture.
 *   - A run that held every floor records the HIGHER of the existing floor and
 *     its own, so an improvement is locked in and a flat field is left alone.
 *
 * Recording `measured` stays faithful to the run either way; it is provenance,
 * not a bar. That is also why a refusal must not write: keeping a raised floor
 * beside a lower `measured` would contradict the expectation schema, which
 * refuses a threshold above the accuracy recorded next to it.
 *
 * Returns the file text unchanged when the fixture asserts no identity at all.
 */
export function applyRecordedIdentityBaseline(
  fileText: string,
  baseline: ReceiptIdentityBaseline,
): RecordedIdentityBaselineOutcome {
  const expected = JSON.parse(fileText) as ReceiptGoldenExpected;
  const identity = parseReceiptIdentityExpectation(expected);
  if (!identity) return { recorded: true, fileText };

  const regressed: ReceiptIdentityField[] = [];
  const thresholds: Record<string, number> = { ...baseline.thresholds };
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    const floor = identity.thresholds?.[field];
    if (floor === undefined) continue;
    const measured = baseline.measured?.[field];
    // A floor with nothing measured against it fails CLOSED. The run cannot
    // show it was held, and recording would drop the floor to nothing.
    if (measured === undefined || measured < floor) {
      regressed.push(field);
      continue;
    }
    thresholds[field] = Math.max(floor, thresholds[field] ?? 0);
  }
  if (regressed.length > 0) return { recorded: false, regressed };

  expected.identity = {
    ...baseline,
    thresholds,
    lines: identity.lines,
  } satisfies ReceiptIdentityExpectation;
  return {
    recorded: true,
    fileText: `${JSON.stringify(expected, null, 2)}\n`,
  };
}

/** Fields whose measured accuracy fell below the floor the fixture records. */
export function findReceiptIdentityThresholdFailures(
  tally: ReceiptIdentityTally,
  thresholds: ReceiptIdentityExpectation['thresholds'],
): ReceiptIdentityField[] {
  const failures: ReceiptIdentityField[] = [];
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    const threshold = thresholds?.[field];
    if (threshold === undefined) continue;
    const accuracy = receiptIdentityAccuracy(tally, field);
    if (accuracy !== null && accuracy < threshold) failures.push(field);
  }
  return failures;
}

export function parseReceiptGoldenArguments(
  argv: string[],
  environment: LiveReceiptParseEnvironment = {},
): ReceiptGoldenArguments {
  let liveRequested = false;
  let recordBaseline = false;
  let model: BenchmarkModelId | undefined;
  for (const argument of argv) {
    if (argument === '--live') {
      if (liveRequested) throw new Error('Duplicate live argument.');
      liveRequested = true;
      continue;
    }
    if (argument === '--record-baseline') {
      if (recordBaseline)
        throw new Error('Duplicate record-baseline argument.');
      recordBaseline = true;
      continue;
    }
    if (argument.startsWith('--model=')) {
      if (model !== undefined) throw new Error('Duplicate model argument.');
      model = parseLiveReceiptBenchmarkModel(argument.slice('--model='.length));
      continue;
    }
    throw new Error('Unknown receipt parse evaluation argument.');
  }
  const filter = environment.RECEIPT_PARSE_FILTER?.trim() || undefined;
  if (filter && filter.length > 200) {
    throw new Error('Receipt parse filter is too long.');
  }
  return { liveRequested, recordBaseline, filter, model };
}

/**
 * Fields transcribed from printed text, where the receipt dictates the casing
 * ("WALMART SUPERCENTER", "BRADENTON FL") and the model may return either the
 * printed or the normalized form. Their VALUE is asserted; their casing is not.
 */
const GOLDEN_CASE_INSENSITIVE_KEYS = new Set([
  'merchant',
  'storeCity',
  'storeState',
]);

function goldenValuesMatch(
  key: string,
  expected: unknown,
  actual: unknown,
): boolean {
  if (
    GOLDEN_CASE_INSENSITIVE_KEYS.has(key) &&
    typeof expected === 'string' &&
    typeof actual === 'string'
  ) {
    return actual.toUpperCase() === expected.toUpperCase();
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function compareReceiptGoldenLines(
  expectedLines: ReceiptGoldenExpectedLine[],
  result: Record<string, unknown>,
): ReceiptParseMismatchCategory[] {
  const mismatches: ReceiptParseMismatchCategory[] = [];
  const actualLines = Array.isArray(result.lineItems)
    ? (result.lineItems as Array<Record<string, unknown>>)
    : [];
  for (const expectedLine of expectedLines) {
    const actualLine = actualLines.find(
      (line) => line.lineNo === expectedLine.lineNo,
    );
    if (!actualLine) {
      mismatches.push('missing_line_item');
      continue;
    }
    for (const [key, expectedValue] of Object.entries(expectedLine)) {
      if (key === 'lineNo') continue;
      if (!goldenValuesMatch(key, expectedValue, actualLine[key])) {
        mismatches.push('line_item_field');
      }
    }
  }
  return mismatches;
}

/** Compares the same exact expected subset as the original golden runner. */
export function compareReceiptGoldenResult(
  expected: ReceiptGoldenExpected,
  result: Record<string, unknown>,
): ReceiptParseMismatchCategory[] {
  const mismatches: ReceiptParseMismatchCategory[] = [];
  for (const [key, expectedValue] of Object.entries(expected)) {
    if ((RECEIPT_GOLDEN_AGGREGATE_KEYS as readonly string[]).includes(key)) {
      continue;
    }
    if (!goldenValuesMatch(key, expectedValue, result[key])) {
      mismatches.push('top_level_field');
    }
  }
  if (
    expected.minConfidence !== undefined &&
    (typeof result.confidence !== 'number' ||
      result.confidence < expected.minConfidence)
  ) {
    mismatches.push('confidence_floor');
  }
  if (
    expected.lineItemCount !== undefined &&
    (!Array.isArray(result.lineItems) ||
      result.lineItems.length !== expected.lineItemCount)
  ) {
    mismatches.push('line_item_count');
  }
  mismatches.push(
    ...compareReceiptGoldenLines(expected.lineItems ?? [], result),
  );
  if (expected.brandConsistent !== undefined) {
    // Asserted as an EQUALITY rather than as "no conflicts", so a fixture can
    // assert that a contradiction IS found and the check cannot pass a fixture
    // by never firing.
    //
    // BOTH tiers count here. Only the contradiction tier blocks a real scan
    // (`validateParseResult`); the company-prefix tier is advisory precisely
    // because its false-positive rate is unknown, and this suite - fixtures
    // whose correct reading is known - is where that rate gets measured.
    const found = assessBrandConsistency(
      toReceiptIdentityLines(result.lineItems),
    );
    const consistent =
      found.contradictions.length === 0 &&
      found.prefixDisagreements.length === 0;
    if (consistent !== expected.brandConsistent) {
      mismatches.push('brand_conflict');
    }
  }
  return mismatches;
}

function createEmptyReceiptParseMismatchCounts(): ReceiptParseMismatchCounts {
  return {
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
  };
}

function incrementReceiptParseMismatches(
  counts: ReceiptParseMismatchCounts,
  mismatches: ReceiptParseMismatchCategory[],
): void {
  for (const mismatch of mismatches) counts[mismatch]++;
}

async function discoverReceiptGoldenFixtures(
  dirs: readonly string[],
  filter: string | undefined,
): Promise<{
  fixtures: ReceiptGoldenFixture[];
  entriesByDir: Map<string, string[]>;
}> {
  const fixtures: ReceiptGoldenFixture[] = [];
  const entriesByDir = new Map<string, string[]>();
  for (const dir of dirs) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    entriesByDir.set(dir, entries);
    for (const file of entries) {
      const supported =
        (file.endsWith('.jpg') && !/\.seg\d+\.jpg$/.test(file)) ||
        file.endsWith('.pdf');
      if (!supported || (filter && !file.includes(filter))) continue;
      fixtures.push({
        name: file.replace(/\.(jpg|pdf)$/, ''),
        kind: file.endsWith('.pdf') ? 'pdf' : 'image',
        file,
        dir,
      });
    }
  }
  return { fixtures, entriesByDir };
}

async function readReceiptGoldenInput(
  fixture: ReceiptGoldenFixture,
  entriesByDir: Map<string, string[]>,
): Promise<LiveReceiptParseInput> {
  if (fixture.kind === 'pdf') {
    const pdfBase64 = (
      await readFile(join(fixture.dir, fixture.file))
    ).toString('base64');
    return { kind: 'pdf', pdfBase64 };
  }
  const imageBase64 = (
    await readFile(join(fixture.dir, fixture.file))
  ).toString('base64');
  const segments = (entriesByDir.get(fixture.dir) ?? [])
    .filter(
      (file) => file.startsWith(`${fixture.name}.seg`) && file.endsWith('.jpg'),
    )
    .sort();
  const additionalImagesBase64 = await Promise.all(
    segments.map(async (segment) =>
      (await readFile(join(fixture.dir, segment))).toString('base64'),
    ),
  );
  return { kind: 'image', imageBase64, additionalImagesBase64 };
}

export type ReceiptGoldenFixtureOutcome = {
  mismatches: ReceiptParseMismatchCategory[];
  identity: ReceiptIdentityTally;
  /** True when this fixture asserts identity, so a baseline can be recorded. */
  scoredIdentity: boolean;
};

/**
 * Runs one fixture end to end: read its expectation, parse the receipt, compare
 * the exact fields, then either RECORD this run's identity accuracy as the
 * fixture's floor or JUDGE it against the floor already recorded.
 *
 * Exported so the threshold decision and the baseline rewrite are driven by
 * tests through a fake parser: they are the whole point of the identity metric,
 * and `main()` cannot reach them without a paid live call.
 */
export async function evaluateReceiptGoldenFixture(
  fixture: ReceiptGoldenFixture,
  entriesByDir: Map<string, string[]>,
  parser: LiveReceiptParseRunner,
  recordBaseline: boolean,
): Promise<ReceiptGoldenFixtureOutcome> {
  const identity = createEmptyReceiptIdentityTally();
  let expected: ReceiptGoldenExpected;
  let identityExpectation: ReceiptIdentityExpectation | undefined;
  try {
    expected = JSON.parse(
      await readFile(
        join(fixture.dir, `${fixture.name}.expected.json`),
        'utf8',
      ),
    ) as ReceiptGoldenExpected;
    identityExpectation = parseReceiptIdentityExpectation(expected);
  } catch {
    return {
      mismatches: ['fixture_definition'],
      identity,
      scoredIdentity: false,
    };
  }
  const scoredIdentity = identityExpectation !== undefined;
  let input: LiveReceiptParseInput;
  try {
    input = await readReceiptGoldenInput(fixture, entriesByDir);
  } catch {
    return { mismatches: ['fixture_read'], identity, scoredIdentity };
  }
  const attempt = await parser.parse(input);
  if (!attempt.succeeded) {
    return { mismatches: ['provider_or_schema'], identity, scoredIdentity };
  }
  const result = attempt.parsed as unknown as Record<string, unknown>;
  const mismatches = compareReceiptGoldenResult(expected, result);
  if (identityExpectation) {
    addReceiptIdentityTally(
      identity,
      scoreReceiptIdentity(identityExpectation, result),
    );
    if (recordBaseline) {
      // Establishing the floor, so this run is not judged against the floor it
      // is about to write - EXCEPT that it may not write a lower one. A run
      // that regressed records nothing and fails here, because the exemption
      // above is what would otherwise let a bad draw quietly weaken the bar.
      const regressed = await writeRecordedIdentityBaseline(
        fixture,
        identity,
        parser.model,
      );
      mismatches.push(
        ...regressed.map(
          (): ReceiptParseMismatchCategory => 'identity_threshold',
        ),
      );
    } else {
      mismatches.push(
        ...findReceiptIdentityThresholdFailures(
          identity,
          identityExpectation.thresholds,
        ).map((): ReceiptParseMismatchCategory => 'identity_threshold'),
      );
    }
  }
  return { mismatches, identity, scoredIdentity };
}

/**
 * Records this run's identity accuracy as the fixture's baseline and floor.
 * Only the identity block is rewritten; every other expectation is preserved.
 *
 * Returns the fields that fell below a floor already recorded. When any did,
 * NOTHING is written (see `applyRecordedIdentityBaseline`) and the caller
 * fails the run on them.
 */
async function writeRecordedIdentityBaseline(
  fixture: ReceiptGoldenFixture,
  identity: ReceiptIdentityTally,
  model: string,
): Promise<ReceiptIdentityField[]> {
  const path = join(fixture.dir, `${fixture.name}.expected.json`);
  const baseline = recordedIdentityBaseline(identity, {
    measuredAt: new Date().toISOString().slice(0, 10),
    measuredModel: model,
  });
  const outcome = applyRecordedIdentityBaseline(
    await readFile(path, 'utf8'),
    baseline,
  );
  if (!outcome.recorded) return outcome.regressed;
  await writeFile(path, outcome.fileText);
  return [];
}

/** Aggregate counts only, in a fixed key set: no fixture or prediction text. */
function serializeIdentityAccuracy(
  value: ReceiptIdentityReport[ReceiptIdentityField],
): { scored: number; matched: number; accuracy: number | null } {
  return {
    scored: value.scored,
    matched: value.matched,
    accuracy:
      value.accuracy === null ? null : Number(value.accuracy.toFixed(4)),
  };
}

export function serializeReceiptParseGoldenReport(
  report: ReceiptParseGoldenReport,
): string {
  return JSON.stringify(
    {
      schemaVersion: report.schemaVersion,
      suite: report.suite,
      evaluationMode: report.evaluationMode,
      filterApplied: report.filterApplied,
      fixtureCount: report.fixtureCount,
      passedFixtureCount: report.passedFixtureCount,
      failedFixtureCount: report.failedFixtureCount,
      identityFixtureCount: report.identityFixtureCount,
      mismatchCounts: {
        fixture_definition: report.mismatchCounts.fixture_definition,
        fixture_read: report.mismatchCounts.fixture_read,
        provider_or_schema: report.mismatchCounts.provider_or_schema,
        top_level_field: report.mismatchCounts.top_level_field,
        confidence_floor: report.mismatchCounts.confidence_floor,
        line_item_count: report.mismatchCounts.line_item_count,
        missing_line_item: report.mismatchCounts.missing_line_item,
        line_item_field: report.mismatchCounts.line_item_field,
        identity_threshold: report.mismatchCounts.identity_threshold,
        brand_conflict: report.mismatchCounts.brand_conflict,
      },
      identityAccuracy: {
        upc: serializeIdentityAccuracy(report.identityAccuracy.upc),
        name: serializeIdentityAccuracy(report.identityAccuracy.name),
        canonicalProduct: serializeIdentityAccuracy(
          report.identityAccuracy.canonicalProduct,
        ),
        quantity: serializeIdentityAccuracy(report.identityAccuracy.quantity),
      },
    },
    null,
    2,
  );
}

/**
 * The seams the suite is driven through. Every default is the real thing; a
 * test replaces the corpus and the parser so the aggregation, the pass/fail
 * decision and the exit code run without a paid provider call. There is no
 * other way in: `main` otherwise reaches those lines only through
 * `createLiveReceiptParseRunner`, which needs a real API key by design.
 */
export type ReceiptGoldenRunOptions = {
  /** Corpus directories to scan, in order. */
  goldenDirs?: readonly string[];
  /** Builds the parser, and only AFTER the live guard has passed. */
  createRunner?: (
    guard: LiveReceiptParseGuardOptions,
    options: { model: BenchmarkModelId | undefined },
  ) => Promise<LiveReceiptParseRunner>;
  /** Where the aggregate report goes. */
  writeReport?: (text: string) => unknown;
  /** Where the command line's failure line goes. */
  writeError?: (text: string) => unknown;
};

const STDOUT: (text: string) => unknown = process.stdout.write.bind(
  process.stdout,
);
const STDERR: (text: string) => unknown = process.stderr.write.bind(
  process.stderr,
);

export async function main(
  argv: string[] = process.argv.slice(2),
  environment: LiveReceiptParseEnvironment = process.env,
  options: ReceiptGoldenRunOptions = {},
): Promise<number> {
  const args = parseReceiptGoldenArguments(argv, environment);
  const guard = {
    liveRequested: args.liveRequested,
    optInEnvironmentVariable: RECEIPT_PARSE_LIVE_OPT_IN,
    environment,
  };
  validateLiveReceiptParseEnvironment(guard);
  const { fixtures, entriesByDir } = await discoverReceiptGoldenFixtures(
    options.goldenDirs ?? GOLDEN_DIRS,
    args.filter,
  );
  const mismatchCounts = createEmptyReceiptParseMismatchCounts();
  const identity = createEmptyReceiptIdentityTally();
  let passedFixtureCount = 0;
  let identityFixtureCount = 0;
  if (fixtures.length > 0) {
    const parser = await (options.createRunner ?? createLiveReceiptParseRunner)(
      guard,
      { model: args.model },
    );
    for (const fixture of fixtures) {
      const outcome = await evaluateReceiptGoldenFixture(
        fixture,
        entriesByDir,
        parser,
        args.recordBaseline,
      );
      if (outcome.mismatches.length === 0) passedFixtureCount++;
      incrementReceiptParseMismatches(mismatchCounts, outcome.mismatches);
      addReceiptIdentityTally(identity, outcome.identity);
      if (outcome.scoredIdentity) identityFixtureCount++;
    }
  }
  const report: ReceiptParseGoldenReport = {
    schemaVersion: 1,
    suite: 'receipt-parse-fidelity',
    evaluationMode: 'live',
    filterApplied: args.filter !== undefined,
    fixtureCount: fixtures.length,
    passedFixtureCount,
    failedFixtureCount: fixtures.length - passedFixtureCount,
    mismatchCounts,
    identityFixtureCount,
    identityAccuracy: toReceiptIdentityReport(identity),
  };
  (options.writeReport ?? STDOUT)(
    `${serializeReceiptParseGoldenReport(report)}\n`,
  );
  return fixtures.length > 0 && report.failedFixtureCount === 0 ? 0 : 1;
}

/**
 * The command line, including its failure contract: anything that stops the
 * suite before it can report (a bad argument, a refused live guard) exits 2
 * with one aggregate error line and never a provider message or a stack.
 *
 * Exported because a test can never enter the `import.meta.main` block below
 * (`import.meta.main` is false for an imported module), so that block forwards
 * to here and holds no logic of its own.
 */
export async function runReceiptGoldenCli(
  argv: string[] = process.argv.slice(2),
  environment: LiveReceiptParseEnvironment = process.env,
  options: ReceiptGoldenRunOptions = {},
): Promise<number> {
  try {
    return await main(argv, environment, options);
  } catch {
    (options.writeError ?? STDERR)(
      '{"schemaVersion":1,"suite":"receipt-parse-fidelity","status":"error"}\n',
    );
    return 2;
  }
}

if (import.meta.main) process.exitCode = await runReceiptGoldenCli();
