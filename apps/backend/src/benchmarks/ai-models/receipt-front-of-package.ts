/**
 * Front-of-package read benchmark (barcode identity milestone, slice C.1).
 *
 * WHAT THIS MEASURES. One call answers three things off one photograph: the
 * product NAME with the size taken out of it, the SIZE in the fields that hold
 * it, and whether the package is the thing the receipt line is about. All
 * three are scored, and they are not equally important.
 *
 * `match_decision` was the critical metric when the product asked for the
 * verdict: a false one withheld the pairing (B11), and a pairing resolves
 * every FUTURE receipt from that merchant with no scan at all (R4). Since
 * photo-first capture (D4) the product sends the line-less variant and a
 * human confirmation replaces the verdict; the benchmark keeps measuring the
 * with-line variant so its fixture and hashes stay comparable across runs
 * (D-088 records the gap), and the metric still ranks a model that answers
 * "different product" whenever it fails to expand a shorthand.
 *
 * The two directions are both in the fixture on purpose, and the third case is
 * the one worth naming: a register abbreviation the model cannot expand
 * ("GV PREM 6M") must NOT read as a mismatch. A model that answers false
 * whenever it fails to recognise the shorthand withholds the binding on the
 * ordinary grocery line, which is the case the whole feature exists for, and
 * a fixture carrying only clean matches and an obvious mismatch would never
 * see it.
 *
 * Scoring runs the SHIPPED `packageReadFactsOf`, so the name and size
 * metrics measure what production would actually STORE, not what the model
 * emitted: a name with the size left inside it is refused there (B2), and a
 * unit the app cannot price becomes no size at all. Scoring the raw response
 * instead would score a value the app throws away.
 */

import type { AIProvider } from '../../lib/ai-providers/base.provider';
import {
  buildFrontOfPackageMessages,
  FRONT_OF_PACKAGE_JSON_SCHEMA,
  FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
  FRONT_OF_PACKAGE_REASONING_LEVEL,
  FRONT_OF_PACKAGE_TEMPERATURE,
  packageReadFactsOf,
  parseFrontOfPackageRead,
} from '../../services/receipt-front-of-package.service';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  normalizeFactKey,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  renderFrontOfPackageArt,
  type FrontOfPackageFixture,
  type FrontOfPackageFixtureCase,
} from './receipt-shopping-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

export interface FrontOfPackageBenchmarkOptions {
  provider: AIProvider;
  fixture: FrontOfPackageFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

/** The verdict that gates the pairing. Wrong here is a wrong product forever. */
const MATCH_DECISION: ObjectiveMetricDefinition = {
  metricId: 'match_decision',
  threshold: 1,
  critical: true,
  contributesToQuality: true,
};

/** The stored name, after the size refusal the shipped code applies. */
const NAME_READ: ObjectiveMetricDefinition = {
  metricId: 'name_read',
  threshold: 1,
  critical: false,
  contributesToQuality: true,
};

/** The stored size triple: measure, unit and pack count together. */
const SIZE_READ: ObjectiveMetricDefinition = {
  metricId: 'size_read',
  threshold: 1,
  critical: false,
  contributesToQuality: true,
};

export const FRONT_OF_PACKAGE_METRICS = [MATCH_DECISION, NAME_READ, SIZE_READ];

function nameMatches(actual: string | null, expected: string | null): boolean {
  if (actual === null || expected === null) return actual === expected;
  return normalizeFactKey(actual) === normalizeFactKey(expected);
}

export function scoreFrontOfPackageContent(
  content: string,
  fixtureCase: FrontOfPackageFixtureCase,
): StructuredFinancialScore {
  let read;
  try {
    read = parseFrontOfPackageRead(content);
  } catch {
    // An unparseable response is a contract failure, not a wrong answer: at
    // runtime it is discarded after being paid for, so the product keeps no
    // fact at all and the pairing is never even considered.
    return { contractValid: false, metrics: [] };
  }

  // The name and the size through the SHIPPED normalisers (`productNameSchema`
  // refuses a name still carrying its size; `toStoredProductSize` makes the
  // size one fact), so the score is over the values the product would keep.
  // The verdict is the read's own field: the product no longer derives a
  // binding from it (photo-first capture D4), so this benchmark reads it
  // directly.
  const facts = packageReadFactsOf(read);
  const bound = read.matchesReceiptLine;
  const expected = fixtureCase.expected;
  const sizeCorrect =
    facts.sizeQuantity === expected.size_quantity &&
    facts.sizeUnit === expected.size_unit &&
    facts.packCount === expected.pack_count;

  return {
    contractValid: true,
    metrics: [
      createObjectiveMetric(
        MATCH_DECISION,
        bound === expected.matches_receipt_line ? 1 : 0,
      ),
      createObjectiveMetric(
        NAME_READ,
        nameMatches(facts.nm, expected.name) ? 1 : 0,
      ),
      createObjectiveMetric(SIZE_READ, sizeCorrect ? 1 : 0),
    ],
  };
}

export async function buildFrontOfPackageBenchmarkCase(
  fixture: FrontOfPackageFixture,
  fixtureCase: FrontOfPackageFixtureCase,
): Promise<StructuredFinancialContract> {
  const { imageBase64 } = await renderFrontOfPackageArt(fixtureCase);
  const messages = buildFrontOfPackageMessages(imageBase64, {
    rawText: fixtureCase.input.raw_text,
    gtin: fixtureCase.input.gtin,
  });

  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: 'receipt-front-of-package',
    benchmarkId: fixtureCase.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixtureCase.provenance.kind,
    reasoningLevel: FRONT_OF_PACKAGE_REASONING_LEVEL,
    messages,
    temperature: FRONT_OF_PACKAGE_TEMPERATURE,
    maxOutputTokens: FRONT_OF_PACKAGE_MAX_OUTPUT_TOKENS,
    providerResponseSchema: FRONT_OF_PACKAGE_JSON_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(FRONT_OF_PACKAGE_JSON_SCHEMA),
    metricDefinitions: FRONT_OF_PACKAGE_METRICS,
    scoreContent: (content) => scoreFrontOfPackageContent(content, fixtureCase),
  };
}

export async function runFrontOfPackageBenchmark(
  options: FrontOfPackageBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const contracts = await Promise.all(
    options.fixture.cases.map((item) =>
      buildFrontOfPackageBenchmarkCase(options.fixture, item),
    ),
  );
  return runStructuredFinancialBenchmark({
    provider: options.provider,
    contracts,
    runId: options.runId,
    repetitions: options.repetitions,
    models: options.models,
    now: options.now,
  });
}
