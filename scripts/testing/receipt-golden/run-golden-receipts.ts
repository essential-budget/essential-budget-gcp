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
 *
 * `--converge` re-measures instead: it runs the fixtures that assert identity
 * until no field finds a new minimum for three runs (floor 5, cap 12) and then
 * pins each fixture's floors ONCE, from the worst each field reached. That is
 * what a floor can honestly claim, and one run is not (R23, D-077).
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
  /**
   * Run the identity fixtures repeatedly until the worst case stops moving,
   * then pin the floors from it once (R23).
   */
  converge: boolean;
  /**
   * Run the identity fixtures this many times and report WHICH assertions
   * missed, and in how many of the runs. Nothing is judged and nothing is
   * recorded: it is a diagnosis, not a bar (D-076).
   */
  diagnoseRuns: number | undefined;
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
 * The six fields that answer "did the parser work out WHAT this line is", in
 * the order the parse schema declares them.
 *
 * They are reported as accuracy RATES rather than as pass/fail assertions,
 * because identity is the part of a parse that is currently wrong often
 * enough that one exact-match assertion per line would only ever say "failed".
 * A rate with a floor makes the current level visible and makes any later
 * change prove itself against it.
 *
 * `brand` and `unit` joined the list in E.4 (R22). Both are RESOLVED values
 * rather than transcriptions - the brand of "SBR 8OZ PN" is Sabra and the
 * printed letters say so only to a reader who already knows, and a unit is the
 * unit OF a count the line had to be understood to state - so both belong with
 * `name` rather than with the money. Both also leave the budget, which is the
 * other reason to measure them: `unit` normalizes a price to a per-unit rate
 * before it reaches the community pool, and a wrong one moves that rate by
 * exactly its own factor.
 *
 * Taxability is deliberately NOT here. It is asserted per line in `lineItems`
 * and compared exactly (D-072, and README.md): a boolean has one right answer
 * on a line whose paper prints a mark, so it needs no floor to show movement.
 */
export const RECEIPT_IDENTITY_FIELDS = [
  'upc',
  'name',
  'brand',
  'canonicalProduct',
  'quantity',
  'unit',
] as const;

export type ReceiptIdentityField = (typeof RECEIPT_IDENTITY_FIELDS)[number];

const identityThresholdsSchema = z
  .object({
    upc: z.number().min(0).max(1).optional(),
    name: z.number().min(0).max(1).optional(),
    brand: z.number().min(0).max(1).optional(),
    canonicalProduct: z.number().min(0).max(1).optional(),
    quantity: z.number().min(0).max(1).optional(),
    unit: z.number().min(0).max(1).optional(),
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
     * Accepted spellings of the maker, matched as a SUBSTRING of the resolved
     * brand so a legal suffix ("Sabra Dipping Co.") still matches the brand
     * the paper supports. Only ever asserted where the line's own printed text
     * names the brand, or where the prompt itself teaches the abbreviation.
     */
    brandAnyOf: z.array(z.string().min(1)).min(1).optional(),
    /**
     * Accepted spellings of the unit the line PRINTED for the measure it rang
     * up ("lb" also matching "LB" and "lbs"). A package size printed in a
     * description is not one, so almost every line asserts nothing here.
     */
    unitAnyOf: z.array(z.string().min(1)).min(1).optional(),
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
    // A term that normalizes away has no characters the matcher compares, so
    // it could never match any answer and would score a permanent zero on the
    // line it was written to police - the same silent-failure class as an
    // accepted canonical the clamp cannot produce.
    for (const key of ['brandAnyOf', 'unitAnyOf'] as const) {
      for (const [index, term] of (line[key] ?? []).entries()) {
        if (normalizeIdentityText(term) === null) {
          context.addIssue({
            code: 'custom',
            path: [key, index],
            message:
              'an accepted term must contain characters the matcher compares',
          });
        }
      }
    }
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
    /**
     * What the recording measured, kept for provenance. Over several runs it
     * is the WORST each field reached, which is the level a floor can claim.
     */
    measured: identityThresholdsSchema.optional(),
    measuredAt: z.string().min(1).optional(),
    measuredModel: z.string().min(1).optional(),
    /**
     * How many runs `measured` is the worst of, and therefore how strong the
     * evidence behind these floors is. Absent means one run: every floor
     * recorded before the convergence mode existed came from a single draw.
     * `applyRecordedIdentityBaseline` is what reads it.
     */
    measuredRuns: z.number().int().min(1).optional(),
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
    brand: { scored: 0, matched: 0 },
    canonicalProduct: { scored: 0, matched: 0 },
    quantity: { scored: 0, matched: 0 },
    unit: { scored: 0, matched: 0 },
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

/**
 * Does the resolved value carry one of the spellings the fixture accepts?
 *
 * Shared by `brand` and `unit`, which are both short resolved TEXT: the model
 * picks the capitalization, a brand may carry a legal suffix, and a unit may
 * be pluralized, so an exact string comparison would fail on answers that are
 * right. A null answer never matches, which is what makes an all-null parse
 * score zero on both (R22).
 */
function identityTermMatches(
  field: 'brand' | 'unit',
  accepted: string[],
  actual: Record<string, unknown>,
): boolean {
  const value = normalizeIdentityText(actual[field]);
  if (value === null) return false;
  return accepted.some((term) => {
    const needle = normalizeIdentityText(term);
    return needle !== null && value.includes(needle);
  });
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
  const brandAnyOf = expectedLine.brandAnyOf;
  if (brandAnyOf) {
    assertions.push([
      'brand',
      (actual) => identityTermMatches('brand', brandAnyOf, actual),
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
  const unitAnyOf = expectedLine.unitAnyOf;
  if (unitAnyOf) {
    assertions.push([
      'unit',
      (actual) => identityTermMatches('unit', unitAnyOf, actual),
    ]);
  }
  return assertions;
}

/**
 * One asserted field on ONE expected line, and whether the parse held it.
 *
 * `line` is the index into the expectation's own `lines` array, not a receipt
 * line number: it is the coordinate a reader looks the assertion up by, and it
 * carries no printed text, which is what lets a run report it (see the privacy
 * contract in README.md).
 */
export type ReceiptIdentityAssertionOutcome = {
  line: number;
  field: ReceiptIdentityField;
  matched: boolean;
};

/**
 * Every identity assertion a fixture makes, checked one by one against one
 * parse.
 *
 * A rate is the sum of these, and until this existed the sum was the only
 * thing kept: a fixture reporting 5 of 8 named neither the line that missed
 * nor whether it misses every run (**D-076**, and the whole of E.10's
 * question). The individual outcomes answer both, and the rate is computed
 * FROM them by `tallyReceiptIdentityOutcomes`, so the two can never disagree
 * about what was scored.
 */
export function evaluateReceiptIdentity(
  expectation: ReceiptIdentityExpectation,
  result: Record<string, unknown>,
): ReceiptIdentityAssertionOutcome[] {
  const outcomes: ReceiptIdentityAssertionOutcome[] = [];
  const actualLines = Array.isArray(result['lineItems'])
    ? (result['lineItems'] as Array<Record<string, unknown>>)
    : [];
  const consumed = new Set<number>();
  for (const [line, expectedLine] of expectation.lines.entries()) {
    const actual = findIdentityLine(expectedLine.anchor, actualLines, consumed);
    for (const [field, holds] of identityLineAssertions(expectedLine)) {
      // A missing line is never fed to a predicate. Reading its fields as
      // `undefined ?? null` would score every assertion whose value IS null -
      // an unprinted product code, or D7's refused pack count - as a MATCH,
      // so a model that dropped or merged the line away would out-score one
      // that merely misread it, and the fixture would report the absence as
      // the very thing it exists to prove.
      outcomes.push({
        line,
        field,
        matched: actual !== undefined && holds(actual),
      });
    }
  }
  return outcomes;
}

/** The rate, summed from the individual outcomes it is the sum of. */
export function tallyReceiptIdentityOutcomes(
  outcomes: readonly ReceiptIdentityAssertionOutcome[],
): ReceiptIdentityTally {
  const tally = createEmptyReceiptIdentityTally();
  for (const { field, matched } of outcomes) {
    tally[field].scored++;
    if (matched) tally[field].matched++;
  }
  return tally;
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
  return tallyReceiptIdentityOutcomes(
    evaluateReceiptIdentity(expectation, result),
  );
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
    brand: {
      ...tally.brand,
      accuracy: receiptIdentityAccuracy(tally, 'brand'),
    },
    canonicalProduct: {
      ...tally.canonicalProduct,
      accuracy: receiptIdentityAccuracy(tally, 'canonicalProduct'),
    },
    quantity: {
      ...tally.quantity,
      accuracy: receiptIdentityAccuracy(tally, 'quantity'),
    },
    unit: { ...tally.unit, accuracy: receiptIdentityAccuracy(tally, 'unit') },
  };
}

/**
 * Floors are rounded DOWN to the nearest 5 points of the accuracy actually
 * measured. A baseline is one sample of a non-deterministic model, so a floor
 * set exactly at it would fail on the next run half the time and stop meaning
 * "this got worse".
 */
const IDENTITY_THRESHOLD_STEPS = 20;

/**
 * The highest floor a recording may write, whatever it measured (**D-077**).
 *
 * A perfect run is not evidence of a perfect floor. `--record-baseline` used
 * to write 1.00 for any field a single run scored 13 of 13 on, against a model
 * that returns 12 of 13 often enough that the draw came up three times in
 * eight runs; the `name` floor recorded that way had to be corrected BY HAND
 * to a nine-run worst case, and every other perfect field kept a floor one bad
 * draw fails. The step rounding below is what gives every other level its
 * headroom, and 1.00 is the one level it cannot give any to - so the cap is
 * the same rule, applied where rounding down runs out of room.
 */
export const RECEIPT_IDENTITY_MAX_THRESHOLD = 0.95;

/**
 * The floors in one expectation that sit ABOVE the cap, in field order.
 *
 * The cap above binds the RECORDER, and a floor is a number in a committed
 * file: nothing stops one being typed in, and `identityThresholdsSchema`
 * accepts anything up to 1.00 with only `measured` to check it against, so a
 * hand-written 1.00 beside a `measured` of 1.00 was still a legal fixture. That
 * is D-077 surviving at the file after being closed at the writer.
 *
 * The schema deliberately still READS an over-cap floor rather than rejecting
 * it, because a legacy 1.00 has to be readable for the ratchet to re-pin it
 * DOWN - which is exactly what E.6 did to twenty of them. A parse-time refusal
 * would take that repair path away and leave the file unreadable instead of
 * fixable. So the rule is asserted over the committed corpus by the suite,
 * where it costs no paid call and blocks the commit rather than the run.
 */
export function identityFloorsAboveCap(
  identity: ReceiptIdentityExpectation,
): ReceiptIdentityField[] {
  return RECEIPT_IDENTITY_FIELDS.filter((field) => {
    const floor = identity.thresholds?.[field];
    return floor !== undefined && floor > RECEIPT_IDENTITY_MAX_THRESHOLD;
  });
}

export type ReceiptIdentityBaseline = Pick<
  ReceiptIdentityExpectation,
  'thresholds' | 'measured' | 'measuredAt' | 'measuredModel' | 'measuredRuns'
>;

/**
 * Turns a measured run into the floors a fixture records (D9: thresholds are
 * recorded at measured levels, never guessed, so later slices prove an
 * improvement instead of asserting one). A field the corpus asserts nothing
 * for records nothing.
 *
 * `measuredRuns` states how many runs the tally is the worst of. It is the
 * evidence strength `applyRecordedIdentityBaseline` weighs, so it is required
 * rather than defaulted: a caller that does not say is a caller claiming more
 * than it measured.
 */
export function recordedIdentityBaseline(
  tally: ReceiptIdentityTally,
  context: {
    measuredAt: string;
    measuredModel: string;
    measuredRuns: number;
  },
): ReceiptIdentityBaseline {
  const thresholds: Record<string, number> = {};
  const measured: Record<string, number> = {};
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    const accuracy = receiptIdentityAccuracy(tally, field);
    if (accuracy === null) continue;
    measured[field] = Number(accuracy.toFixed(4));
    // Divided as integers so the floor is an exact 0.05 step, not 0.6000000001.
    thresholds[field] = Math.min(
      Math.floor(accuracy * IDENTITY_THRESHOLD_STEPS) /
        IDENTITY_THRESHOLD_STEPS,
      RECEIPT_IDENTITY_MAX_THRESHOLD,
    );
  }
  return {
    thresholds,
    measured,
    measuredAt: context.measuredAt,
    measuredModel: context.measuredModel,
    measuredRuns: context.measuredRuns,
  };
}

/**
 * What a recording run did to the expectation file. A refusal is a real
 * outcome and is reported, never a silent no-op: the whole hazard here is a
 * recording that looks like it worked.
 */
export type RecordedIdentityBaselineOutcome =
  | {
      recorded: true;
      fileText: string;
      /**
       * Fields whose floor came DOWN, which only stronger evidence can do.
       * Named rather than merely allowed: a floor that falls is the one write
       * this tool makes that a reader has to see.
       */
      lowered: ReceiptIdentityField[];
    }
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
 * **The one way a floor comes down is STRICTLY STRONGER EVIDENCE**, and the
 * strength is a number the file carries: `measuredRuns`. A floor pinned from
 * one draw says nothing about the level the field holds, which is the whole of
 * D-077 - so a re-pin from more runs than the floor was recorded from replaces
 * it outright, up OR down, at the worst those runs actually measured. Equal or
 * weaker evidence can still only raise. That is what separates a re-pin from
 * "re-record until the slice passes": the second run of the same size cannot
 * move a floor down, and neither can any number of runs move it below what
 * they measured. Every field that fell is named back to the caller.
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
  if (!identity) return { recorded: true, fileText, lowered: [] };

  // Absent means one run: every floor recorded before this field existed came
  // from a single draw, which is exactly the evidence D-077 says is too thin.
  const strongerEvidence =
    (baseline.measuredRuns ?? 1) > (identity.measuredRuns ?? 1);
  const regressed: ReceiptIdentityField[] = [];
  const lowered: ReceiptIdentityField[] = [];
  const thresholds: Record<string, number> = { ...baseline.thresholds };
  for (const field of RECEIPT_IDENTITY_FIELDS) {
    const floor = identity.thresholds?.[field];
    if (floor === undefined) continue;
    const measured = baseline.measured?.[field];
    // A floor with nothing measured against it fails CLOSED, however strong
    // the rest of the recording is. The run cannot show it was held, and
    // recording would drop the floor to nothing.
    if (measured === undefined) {
      regressed.push(field);
      continue;
    }
    if (strongerEvidence) {
      // The candidate already IS the worst of those runs, capped by D-077.
      if ((thresholds[field] ?? 0) < floor) lowered.push(field);
      continue;
    }
    if (measured < floor) {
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
    lowered,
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

// ===========================================================================
// Re-measuring: the stopping rule, and the worst case it pins (R23)
// ===========================================================================

/**
 * When a re-measurement has measured enough (**R23**).
 *
 * One run of a non-deterministic model is one draw, and a floor pinned from it
 * describes that draw rather than the level the field holds (D-077). So a
 * re-measurement runs the corpus repeatedly and pins the WORST each field
 * reached - and the question this answers is when the worst has stopped
 * moving.
 *
 * - `stableRuns`: consecutive runs that set no new per-field minimum anywhere.
 *   Three is the stop signal: one flat run is common, two is a coincidence a
 *   12-line fixture produces regularly, three is the corpus saying the low end
 *   is where it already looks.
 * - `minRuns`: never stop before five, whatever the first runs agreed on. A
 *   field that scores identically three times running is exactly what a field
 *   with a rare bad draw looks like.
 * - `maxRuns`: never run more than twelve. Every run is a paid call per
 *   fixture, and a field still finding new minima at twelve is not converging;
 *   the honest record of that is a capped run, not an unbounded bill.
 */
export const RECEIPT_IDENTITY_CONVERGENCE = {
  minRuns: 5,
  maxRuns: 12,
  stableRuns: 3,
} as const;

export type ReceiptIdentityConvergence = {
  /** Runs fed in so far. */
  runs: number;
  /** Consecutive runs, ending at the latest, that set no new minimum. */
  stableRuns: number;
  /**
   * Per fixture, the worst tally each field reached across every run, which is
   * what gets pinned. Composed per FIELD: the worst `upc` and the worst `name`
   * need not have come from the same run, and a floor that assumed they did
   * would be a level no single field is held to.
   */
  worstCase: Map<string, ReceiptIdentityTally>;
};

export function createReceiptIdentityConvergence(): ReceiptIdentityConvergence {
  return { runs: 0, stableRuns: 0, worstCase: new Map() };
}

/**
 * Folds one run's per-fixture tallies into the worst case, and returns whether
 * the run set a new per-field minimum anywhere.
 *
 * The FIRST run sets one for every field it scores, and that is deliberate: a
 * single run has shown nothing to be stable, so the stability count starts at
 * zero rather than at one.
 */
export function recordReceiptIdentityConvergenceRun(
  convergence: ReceiptIdentityConvergence,
  run: ReadonlyMap<string, ReceiptIdentityTally>,
): boolean {
  let newMinimum = false;
  for (const [key, tally] of run) {
    let worst = convergence.worstCase.get(key);
    if (worst === undefined) {
      worst = createEmptyReceiptIdentityTally();
      convergence.worstCase.set(key, worst);
    }
    for (const field of RECEIPT_IDENTITY_FIELDS) {
      const accuracy = receiptIdentityAccuracy(tally, field);
      // A field this fixture asserts nothing on is not a minimum of zero: it
      // is no measurement at all, and it must not hold the run open.
      if (accuracy === null) continue;
      const recorded = receiptIdentityAccuracy(worst, field);
      if (recorded !== null && recorded <= accuracy) continue;
      worst[field] = { ...tally[field] };
      newMinimum = true;
    }
  }
  convergence.runs++;
  convergence.stableRuns = newMinimum ? 0 : convergence.stableRuns + 1;
  return newMinimum;
}

export type ReceiptIdentityConvergenceStop = 'converged' | 'capped';

/**
 * Whether to stop, and why. `null` means run again.
 *
 * Convergence is checked before the cap so a run that both converged and hit
 * the cap is recorded as the convergence it is.
 */
export function receiptIdentityConvergenceStop(
  convergence: ReceiptIdentityConvergence,
): ReceiptIdentityConvergenceStop | null {
  if (
    convergence.runs >= RECEIPT_IDENTITY_CONVERGENCE.minRuns &&
    convergence.stableRuns >= RECEIPT_IDENTITY_CONVERGENCE.stableRuns
  ) {
    return 'converged';
  }
  return convergence.runs >= RECEIPT_IDENTITY_CONVERGENCE.maxRuns
    ? 'capped'
    : null;
}

// ===========================================================================
// WHICH assertion missed, and how often (D-076)
// ===========================================================================

/**
 * One assertion's record across a whole run of runs.
 *
 * `runs` is how many runs measured it and `missed` how many of those it failed
 * in, which is the distinction a floor cannot make: a floor is pinned from the
 * WORST run, so "5 of 8" says nothing about whether the eighth line missed once
 * in five runs or every time. Those two mean opposite things - a bad draw, or a
 * defect the prompt reproduces on demand - and telling them apart is what this
 * counts for (E.10).
 */
export type ReceiptIdentityAssertionTally = {
  line: number;
  field: ReceiptIdentityField;
  runs: number;
  missed: number;
};

/** Per fixture, per assertion, keyed by the coordinate an assertion has. */
export type ReceiptIdentityMissLog = Map<
  string,
  Map<string, ReceiptIdentityAssertionTally>
>;

export function createReceiptIdentityMissLog(): ReceiptIdentityMissLog {
  return new Map();
}

function receiptIdentityAssertionKey(
  outcome: ReceiptIdentityAssertionOutcome,
): string {
  return `${outcome.line}:${outcome.field}`;
}

/** Folds one run's outcomes for one fixture into the log. */
export function recordReceiptIdentityOutcomes(
  log: ReceiptIdentityMissLog,
  fixtureKey: string,
  outcomes: readonly ReceiptIdentityAssertionOutcome[],
): void {
  let assertions = log.get(fixtureKey);
  if (assertions === undefined) {
    assertions = new Map();
    log.set(fixtureKey, assertions);
  }
  for (const outcome of outcomes) {
    const key = receiptIdentityAssertionKey(outcome);
    const tally = assertions.get(key) ?? {
      line: outcome.line,
      field: outcome.field,
      runs: 0,
      missed: 0,
    };
    tally.runs++;
    if (!outcome.matched) tally.missed++;
    assertions.set(key, tally);
  }
}

/**
 * What a run reports about one fixture's assertions.
 *
 * Only the assertions that missed at least once are listed, with the total
 * count beside them: a run that names every one of the corpus's two hundred
 * assertions buries the three that failed, and `assertionCount` is what keeps
 * the silence readable - the rows are the misses, and the rest of the count is
 * assertions that held in every run.
 */
export type ReceiptIdentityFixtureDiagnosis = {
  fixture: string;
  assertionCount: number;
  missed: ReceiptIdentityAssertionTally[];
};

export function toReceiptIdentityDiagnosis(
  fixture: string,
  assertions: ReadonlyMap<string, ReceiptIdentityAssertionTally>,
): ReceiptIdentityFixtureDiagnosis {
  const missed = [...assertions.values()]
    .filter((tally) => tally.missed > 0)
    .sort(
      (left, right) =>
        left.line - right.line ||
        RECEIPT_IDENTITY_FIELDS.indexOf(left.field) -
          RECEIPT_IDENTITY_FIELDS.indexOf(right.field),
    );
  return { fixture, assertionCount: assertions.size, missed };
}

/**
 * How many runs a `--diagnose` pass makes when the operator does not say.
 *
 * The convergence floor, for the same reason it is the floor there: a field
 * that scores identically three times running is exactly what a field with a
 * rare bad draw looks like. The cap is shared too, so no diagnostic can cost
 * more than a re-measurement.
 */
export const RECEIPT_IDENTITY_DIAGNOSE_RUNS =
  RECEIPT_IDENTITY_CONVERGENCE.minRuns;

/**
 * `--diagnose=N`, bounded by the same cap a re-measurement runs under.
 *
 * Rejected rather than clamped: a bill is the one thing an operator must never
 * find out about by reading the report afterwards.
 */
export function parseReceiptGoldenDiagnoseRuns(
  value: string | undefined,
): number {
  if (value === undefined) return RECEIPT_IDENTITY_DIAGNOSE_RUNS;
  const runs = Number(value);
  if (
    !Number.isInteger(runs) ||
    runs < 1 ||
    runs > RECEIPT_IDENTITY_CONVERGENCE.maxRuns
  ) {
    throw new Error('A diagnosis runs between 1 and the re-measurement cap.');
  }
  return runs;
}

export function parseReceiptGoldenArguments(
  argv: string[],
  environment: LiveReceiptParseEnvironment = {},
): ReceiptGoldenArguments {
  let liveRequested = false;
  let recordBaseline = false;
  let converge = false;
  let diagnoseRuns: number | undefined;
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
    if (argument === '--converge') {
      if (converge) throw new Error('Duplicate converge argument.');
      converge = true;
      continue;
    }
    if (argument === '--diagnose' || argument.startsWith('--diagnose=')) {
      if (diagnoseRuns !== undefined) {
        throw new Error('Duplicate diagnose argument.');
      }
      diagnoseRuns = parseReceiptGoldenDiagnoseRuns(
        argument === '--diagnose'
          ? undefined
          : argument.slice('--diagnose='.length),
      );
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
  if (converge && recordBaseline) {
    // A convergence run pins ONCE, at the end, from the worst run. Recording
    // every run on the way there is the "re-record until it passes" shape the
    // ratchet exists to refuse, arriving from the operator's own command line.
    throw new Error('Convergence records once; it cannot also record per run.');
  }
  if (diagnoseRuns !== undefined && (converge || recordBaseline)) {
    // A diagnosis writes NOTHING. Pairing it with a mode that pins floors
    // would make a debugging command a recording one, and the one command an
    // operator reaches for while a number looks wrong is the last one that
    // should be able to move the bar it looks wrong against.
    throw new Error('A diagnosis measures only; it cannot record a floor.');
  }
  return {
    liveRequested,
    recordBaseline,
    converge,
    diagnoseRuns,
    filter,
    model,
  };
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
  /**
   * The same measurement before it was summed: one entry per asserted field
   * per expected line. `identity` is this list added up, so a diagnosis and a
   * rate can never describe different runs.
   */
  identityOutcomes: ReceiptIdentityAssertionOutcome[];
};

/**
 * What a run does with the identity rates it measures.
 *
 * - `judge`: compare each rate against the floor the fixture records and fail
 *   below it. The normal run.
 * - `record`: write this run's rates back as the floors, through the ratchet.
 * - `measure`: neither. A convergence pass measures many times and pins ONCE
 *   at the end, from the worst run: judging a pass against the floor it is
 *   about to replace would fail the run for the very defect it exists to
 *   correct, and recording each pass is the "re-record until it passes" shape
 *   the ratchet refuses.
 */
export type ReceiptGoldenIdentityMode = 'judge' | 'record' | 'measure';

/**
 * Runs one fixture end to end: read its expectation, parse the receipt, compare
 * the exact fields, then RECORD this run's identity accuracy as the fixture's
 * floor, JUDGE it against the floor already recorded, or merely MEASURE it.
 *
 * Exported so the threshold decision and the baseline rewrite are driven by
 * tests through a fake parser: they are the whole point of the identity metric,
 * and `main()` cannot reach them without a paid live call.
 */
export async function evaluateReceiptGoldenFixture(
  fixture: ReceiptGoldenFixture,
  entriesByDir: Map<string, string[]>,
  parser: LiveReceiptParseRunner,
  mode: ReceiptGoldenIdentityMode,
): Promise<ReceiptGoldenFixtureOutcome> {
  const identity = createEmptyReceiptIdentityTally();
  const identityOutcomes: ReceiptIdentityAssertionOutcome[] = [];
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
      identityOutcomes,
    };
  }
  const scoredIdentity = identityExpectation !== undefined;
  let input: LiveReceiptParseInput;
  try {
    input = await readReceiptGoldenInput(fixture, entriesByDir);
  } catch {
    return {
      mismatches: ['fixture_read'],
      identity,
      scoredIdentity,
      identityOutcomes,
    };
  }
  const attempt = await parser.parse(input);
  if (!attempt.succeeded) {
    return {
      mismatches: ['provider_or_schema'],
      identity,
      scoredIdentity,
      identityOutcomes,
    };
  }
  const result = attempt.parsed as unknown as Record<string, unknown>;
  const mismatches = compareReceiptGoldenResult(expected, result);
  if (identityExpectation) {
    identityOutcomes.push(
      ...evaluateReceiptIdentity(identityExpectation, result),
    );
    addReceiptIdentityTally(
      identity,
      tallyReceiptIdentityOutcomes(identityOutcomes),
    );
    if (mode === 'record') {
      // Establishing the floor, so this run is not judged against the floor it
      // is about to write - EXCEPT that it may not write a lower one. A run
      // that regressed records nothing and fails here, because the exemption
      // above is what would otherwise let a bad draw quietly weaken the bar.
      const { regressed } = await writeRecordedIdentityBaseline(
        fixture,
        identity,
        parser.model,
        1,
      );
      mismatches.push(
        ...regressed.map(
          (): ReceiptParseMismatchCategory => 'identity_threshold',
        ),
      );
    } else if (mode === 'judge') {
      mismatches.push(
        ...findReceiptIdentityThresholdFailures(
          identity,
          identityExpectation.thresholds,
        ).map((): ReceiptParseMismatchCategory => 'identity_threshold'),
      );
    }
  }
  return { mismatches, identity, scoredIdentity, identityOutcomes };
}

/**
 * Records a measured tally as the fixture's baseline and floor. Only the
 * identity block is rewritten; every other expectation is preserved.
 *
 * `runs` is how many runs the tally is the worst of, which is the evidence
 * strength the ratchet weighs. Returns the fields that fell below a floor
 * already recorded (nothing is written when any did, see
 * `applyRecordedIdentityBaseline`) and the fields whose floor came down.
 */
async function writeRecordedIdentityBaseline(
  fixture: ReceiptGoldenFixture,
  identity: ReceiptIdentityTally,
  model: string,
  runs: number,
): Promise<{
  regressed: ReceiptIdentityField[];
  lowered: ReceiptIdentityField[];
}> {
  const path = join(fixture.dir, `${fixture.name}.expected.json`);
  const baseline = recordedIdentityBaseline(identity, {
    measuredAt: new Date().toISOString().slice(0, 10),
    measuredModel: model,
    measuredRuns: runs,
  });
  const outcome = applyRecordedIdentityBaseline(
    await readFile(path, 'utf8'),
    baseline,
  );
  if (!outcome.recorded) return { regressed: outcome.regressed, lowered: [] };
  await writeFile(path, outcome.fileText);
  return { regressed: [], lowered: outcome.lowered };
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
        brand: serializeIdentityAccuracy(report.identityAccuracy.brand),
        canonicalProduct: serializeIdentityAccuracy(
          report.identityAccuracy.canonicalProduct,
        ),
        quantity: serializeIdentityAccuracy(report.identityAccuracy.quantity),
        unit: serializeIdentityAccuracy(report.identityAccuracy.unit),
      },
    },
    null,
    2,
  );
}

/**
 * The whole corpus evaluated once. Shared by the single run and by every pass
 * of a convergence run, so the two can never measure differently.
 */
type ReceiptGoldenPass = {
  mismatches: ReceiptParseMismatchCategory[];
  /** The corpus-wide tally. */
  identity: ReceiptIdentityTally;
  /** The same tallies kept per fixture, which is the grain a floor is pinned at. */
  perFixture: Map<string, ReceiptIdentityTally>;
  /** Per fixture, the individual assertion outcomes behind those tallies. */
  perFixtureOutcomes: Map<string, ReceiptIdentityAssertionOutcome[]>;
  passedFixtureCount: number;
  identityFixtureCount: number;
};

/** Where a fixture's tallies and its expectation file both live. */
function receiptGoldenFixtureKey(fixture: ReceiptGoldenFixture): string {
  return join(fixture.dir, fixture.name);
}

async function runReceiptGoldenPass(
  fixtures: readonly ReceiptGoldenFixture[],
  entriesByDir: Map<string, string[]>,
  parser: LiveReceiptParseRunner,
  mode: ReceiptGoldenIdentityMode,
): Promise<ReceiptGoldenPass> {
  const pass: ReceiptGoldenPass = {
    mismatches: [],
    identity: createEmptyReceiptIdentityTally(),
    perFixture: new Map(),
    perFixtureOutcomes: new Map(),
    passedFixtureCount: 0,
    identityFixtureCount: 0,
  };
  for (const fixture of fixtures) {
    const outcome = await evaluateReceiptGoldenFixture(
      fixture,
      entriesByDir,
      parser,
      mode,
    );
    if (outcome.mismatches.length === 0) pass.passedFixtureCount++;
    pass.mismatches.push(...outcome.mismatches);
    addReceiptIdentityTally(pass.identity, outcome.identity);
    if (outcome.scoredIdentity) {
      pass.identityFixtureCount++;
      pass.perFixture.set(receiptGoldenFixtureKey(fixture), outcome.identity);
      pass.perFixtureOutcomes.set(
        receiptGoldenFixtureKey(fixture),
        outcome.identityOutcomes,
      );
    }
  }
  return pass;
}

/**
 * The fixtures a convergence run pays for: the ones that assert identity.
 *
 * Every other fixture measures money and metadata, which carry no floor and
 * take no part in the stopping rule, so running them repeatedly would buy
 * nothing and a re-measurement is the one command whose cost multiplies by the
 * number of runs. A fixture whose expectation cannot even be read is left out
 * rather than paid for; the normal run is what reports it.
 */
async function selectIdentityFixtures(
  fixtures: readonly ReceiptGoldenFixture[],
): Promise<ReceiptGoldenFixture[]> {
  const selected: ReceiptGoldenFixture[] = [];
  for (const fixture of fixtures) {
    try {
      const expected = JSON.parse(
        await readFile(
          join(fixture.dir, `${fixture.name}.expected.json`),
          'utf8',
        ),
      ) as ReceiptGoldenExpected;
      if (expected.identity !== undefined) selected.push(fixture);
    } catch {
      continue;
    }
  }
  return selected;
}

/**
 * Which fixtures a report may NAME, and it is only ever the committed corpus.
 *
 * `golden-local/` is gitignored because a personal receipt carries addresses,
 * account numbers and card digits, and the operator names those files
 * themselves - so a private fixture is measured, counted, and never named or
 * detailed. Trackedness is positional because the corpus list already is:
 * `GOLDEN_DIRS[0]` is the committed directory and everything after it is a
 * private overlay, which is the same order a test hands in.
 *
 * The rows themselves carry no printed text either way: an assertion is
 * identified by its INDEX in the expectation file, so the diagnosis says where
 * to look and never what the paper said.
 */
function toReceiptIdentityDiagnoses(
  fixtures: readonly ReceiptGoldenFixture[],
  log: ReceiptIdentityMissLog,
  namedDir: string | undefined,
): ReceiptIdentityFixtureDiagnosis[] {
  const diagnoses: ReceiptIdentityFixtureDiagnosis[] = [];
  for (const fixture of fixtures) {
    if (namedDir === undefined || fixture.dir !== namedDir) continue;
    const assertions = log.get(receiptGoldenFixtureKey(fixture));
    if (assertions === undefined) continue;
    diagnoses.push(toReceiptIdentityDiagnosis(fixture.name, assertions));
  }
  return diagnoses;
}

/** Counts and coordinates in a fixed key set: no anchor, no value, no answer. */
function serializeIdentityDiagnosis(
  diagnosis: ReceiptIdentityFixtureDiagnosis,
): ReceiptIdentityFixtureDiagnosis {
  return {
    fixture: diagnosis.fixture,
    assertionCount: diagnosis.assertionCount,
    missed: diagnosis.missed.map((tally) => ({
      line: tally.line,
      field: tally.field,
      runs: tally.runs,
      missed: tally.missed,
    })),
  };
}

export type ReceiptIdentityDiagnoseReport = {
  schemaVersion: 1;
  suite: 'receipt-parse-fidelity';
  evaluationMode: 'live';
  mode: 'diagnose';
  filterApplied: boolean;
  /** Fixtures that assert identity, and were therefore measured. */
  fixtureCount: number;
  runCount: number;
  parseCallCount: number;
  /** Summed over every run, so a rare failure is not rounded away. */
  mismatchCounts: ReceiptParseMismatchCounts;
  /**
   * Every run added together, which is the number a floor cannot report: a
   * floor is the worst run, and this is the rate over all of them. An
   * assertion that misses once in five shows here as 0.8 and in a floor as
   * 0.0.
   */
  identityAccuracy: ReceiptIdentityReport;
  /** Per committed fixture, the assertions that missed and how often. */
  fixtures: ReceiptIdentityFixtureDiagnosis[];
};

export function serializeReceiptIdentityDiagnoseReport(
  report: ReceiptIdentityDiagnoseReport,
): string {
  return JSON.stringify(
    {
      schemaVersion: report.schemaVersion,
      suite: report.suite,
      evaluationMode: report.evaluationMode,
      mode: report.mode,
      filterApplied: report.filterApplied,
      fixtureCount: report.fixtureCount,
      runCount: report.runCount,
      parseCallCount: report.parseCallCount,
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
        brand: serializeIdentityAccuracy(report.identityAccuracy.brand),
        canonicalProduct: serializeIdentityAccuracy(
          report.identityAccuracy.canonicalProduct,
        ),
        quantity: serializeIdentityAccuracy(report.identityAccuracy.quantity),
        unit: serializeIdentityAccuracy(report.identityAccuracy.unit),
      },
      fixtures: report.fixtures.map(serializeIdentityDiagnosis),
    },
    null,
    2,
  );
}

/**
 * Runs the identity fixtures a fixed number of times and reports WHICH
 * assertions missed, and in how many of the runs (**D-076**).
 *
 * It judges nothing and records nothing. A floor is pinned from the worst run,
 * so a fixture that reports 5 of 8 has already lost the two facts a fix needs:
 * which line, and whether it misses every time. This answers both without
 * touching a floor, which is what keeps a debugging command from becoming a
 * way to move the bar.
 */
async function diagnoseReceiptIdentity(
  fixtures: readonly ReceiptGoldenFixture[],
  entriesByDir: Map<string, string[]>,
  buildParser: () => Promise<LiveReceiptParseRunner>,
  runs: number,
  filterApplied: boolean,
  namedDir: string | undefined,
  writeReport: (text: string) => unknown,
): Promise<number> {
  const measured = await selectIdentityFixtures(fixtures);
  const mismatchCounts = createEmptyReceiptParseMismatchCounts();
  const identity = createEmptyReceiptIdentityTally();
  const log = createReceiptIdentityMissLog();
  let runCount = 0;
  if (measured.length > 0) {
    const parser = await buildParser();
    while (runCount < runs) {
      const pass = await runReceiptGoldenPass(
        measured,
        entriesByDir,
        parser,
        'measure',
      );
      incrementReceiptParseMismatches(mismatchCounts, pass.mismatches);
      addReceiptIdentityTally(identity, pass.identity);
      for (const [key, outcomes] of pass.perFixtureOutcomes) {
        recordReceiptIdentityOutcomes(log, key, outcomes);
      }
      runCount++;
    }
  }
  const report: ReceiptIdentityDiagnoseReport = {
    schemaVersion: 1,
    suite: 'receipt-parse-fidelity',
    evaluationMode: 'live',
    mode: 'diagnose',
    filterApplied,
    fixtureCount: measured.length,
    runCount,
    parseCallCount: runCount * measured.length,
    mismatchCounts,
    identityAccuracy: toReceiptIdentityReport(identity),
    fixtures: toReceiptIdentityDiagnoses(measured, log, namedDir),
  };
  writeReport(`${serializeReceiptIdentityDiagnoseReport(report)}\n`);
  return measured.length > 0 ? 0 : 1;
}

export type ReceiptIdentityConvergenceReport = {
  schemaVersion: 1;
  suite: 'receipt-parse-fidelity';
  evaluationMode: 'live';
  mode: 'converge';
  filterApplied: boolean;
  /** Fixtures that assert identity, and were therefore measured. */
  fixtureCount: number;
  runCount: number;
  /**
   * One submission per measured fixture per run. A fixture whose files cannot
   * be read costs none and shows up in `mismatchCounts` instead.
   */
  parseCallCount: number;
  stopReason: ReceiptIdentityConvergenceStop | 'no_fixtures';
  /** Summed over every run, so a rare failure is not rounded away. */
  mismatchCounts: ReceiptParseMismatchCounts;
  recordedFixtureCount: number;
  refusedFixtureCount: number;
  /** How many floors the stronger evidence brought DOWN. */
  loweredFloorCount: number;
  /** The corpus-wide worst case: what the new floors are pinned from. */
  worstCaseAccuracy: ReceiptIdentityReport;
  /**
   * Per committed fixture, the assertions that missed and in how many runs.
   *
   * A re-measurement already runs the corpus several times, so the run that
   * pins a floor is the run that can say what the floor is made of - and
   * reporting the level without it is what left "5 of 8" unattributable to a
   * line for a whole slice (D-076).
   */
  fixtures: ReceiptIdentityFixtureDiagnosis[];
};

export function serializeReceiptIdentityConvergenceReport(
  report: ReceiptIdentityConvergenceReport,
): string {
  return JSON.stringify(
    {
      schemaVersion: report.schemaVersion,
      suite: report.suite,
      evaluationMode: report.evaluationMode,
      mode: report.mode,
      filterApplied: report.filterApplied,
      fixtureCount: report.fixtureCount,
      runCount: report.runCount,
      parseCallCount: report.parseCallCount,
      stopReason: report.stopReason,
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
      recordedFixtureCount: report.recordedFixtureCount,
      refusedFixtureCount: report.refusedFixtureCount,
      loweredFloorCount: report.loweredFloorCount,
      worstCaseAccuracy: {
        upc: serializeIdentityAccuracy(report.worstCaseAccuracy.upc),
        name: serializeIdentityAccuracy(report.worstCaseAccuracy.name),
        brand: serializeIdentityAccuracy(report.worstCaseAccuracy.brand),
        canonicalProduct: serializeIdentityAccuracy(
          report.worstCaseAccuracy.canonicalProduct,
        ),
        quantity: serializeIdentityAccuracy(report.worstCaseAccuracy.quantity),
        unit: serializeIdentityAccuracy(report.worstCaseAccuracy.unit),
      },
      fixtures: report.fixtures.map(serializeIdentityDiagnosis),
    },
    null,
    2,
  );
}

/**
 * Re-measures the identity fixtures until the worst case stops moving, then
 * pins each fixture's floors from it ONCE (**R23**).
 *
 * No pass is judged and no pass records: the floors being replaced are the
 * ones a single draw wrote, so judging against them would fail the run for the
 * defect it is here to correct, and recording each pass would be exactly the
 * "re-record until it passes" loop the ratchet refuses. The ratchet still has
 * the last word on every write, and it is what refuses this run if the worst
 * case cannot support the floor from evidence at least as strong.
 */
async function convergeReceiptIdentityFloors(
  fixtures: readonly ReceiptGoldenFixture[],
  entriesByDir: Map<string, string[]>,
  buildParser: () => Promise<LiveReceiptParseRunner>,
  filterApplied: boolean,
  namedDir: string | undefined,
  writeReport: (text: string) => unknown,
): Promise<number> {
  const measured = await selectIdentityFixtures(fixtures);
  const mismatchCounts = createEmptyReceiptParseMismatchCounts();
  const convergence = createReceiptIdentityConvergence();
  const log = createReceiptIdentityMissLog();
  const worstCase = createEmptyReceiptIdentityTally();
  let stopReason: ReceiptIdentityConvergenceReport['stopReason'] =
    'no_fixtures';
  let recordedFixtureCount = 0;
  let refusedFixtureCount = 0;
  let loweredFloorCount = 0;
  if (measured.length > 0) {
    const parser = await buildParser();
    let stop: ReceiptIdentityConvergenceStop | null = null;
    while (stop === null) {
      const pass = await runReceiptGoldenPass(
        measured,
        entriesByDir,
        parser,
        'measure',
      );
      incrementReceiptParseMismatches(mismatchCounts, pass.mismatches);
      for (const [key, outcomes] of pass.perFixtureOutcomes) {
        recordReceiptIdentityOutcomes(log, key, outcomes);
      }
      recordReceiptIdentityConvergenceRun(convergence, pass.perFixture);
      stop = receiptIdentityConvergenceStop(convergence);
    }
    stopReason = stop;
    for (const fixture of measured) {
      const worst = convergence.worstCase.get(receiptGoldenFixtureKey(fixture));
      if (worst === undefined) continue;
      addReceiptIdentityTally(worstCase, worst);
      const written = await writeRecordedIdentityBaseline(
        fixture,
        worst,
        parser.model,
        convergence.runs,
      );
      if (written.regressed.length > 0) {
        refusedFixtureCount++;
        continue;
      }
      recordedFixtureCount++;
      loweredFloorCount += written.lowered.length;
    }
  }
  const report: ReceiptIdentityConvergenceReport = {
    schemaVersion: 1,
    suite: 'receipt-parse-fidelity',
    evaluationMode: 'live',
    mode: 'converge',
    filterApplied,
    fixtureCount: measured.length,
    runCount: convergence.runs,
    parseCallCount: convergence.runs * measured.length,
    stopReason,
    mismatchCounts,
    recordedFixtureCount,
    refusedFixtureCount,
    loweredFloorCount,
    worstCaseAccuracy: toReceiptIdentityReport(worstCase),
    fixtures: toReceiptIdentityDiagnoses(measured, log, namedDir),
  };
  writeReport(`${serializeReceiptIdentityConvergenceReport(report)}\n`);
  return measured.length > 0 && refusedFixtureCount === 0 ? 0 : 1;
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
  const dirs = options.goldenDirs ?? GOLDEN_DIRS;
  const { fixtures, entriesByDir } = await discoverReceiptGoldenFixtures(
    dirs,
    args.filter,
  );
  const buildParser = async () =>
    (options.createRunner ?? createLiveReceiptParseRunner)(guard, {
      model: args.model,
    });
  if (args.converge) {
    return await convergeReceiptIdentityFloors(
      fixtures,
      entriesByDir,
      buildParser,
      args.filter !== undefined,
      dirs[0],
      options.writeReport ?? STDOUT,
    );
  }
  if (args.diagnoseRuns !== undefined) {
    return await diagnoseReceiptIdentity(
      fixtures,
      entriesByDir,
      buildParser,
      args.diagnoseRuns,
      args.filter !== undefined,
      dirs[0],
      options.writeReport ?? STDOUT,
    );
  }
  const mismatchCounts = createEmptyReceiptParseMismatchCounts();
  const identity = createEmptyReceiptIdentityTally();
  let passedFixtureCount = 0;
  let identityFixtureCount = 0;
  if (fixtures.length > 0) {
    const parser = await buildParser();
    const pass = await runReceiptGoldenPass(
      fixtures,
      entriesByDir,
      parser,
      args.recordBaseline ? 'record' : 'judge',
    );
    passedFixtureCount = pass.passedFixtureCount;
    identityFixtureCount = pass.identityFixtureCount;
    incrementReceiptParseMismatches(mismatchCounts, pass.mismatches);
    addReceiptIdentityTally(identity, pass.identity);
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
