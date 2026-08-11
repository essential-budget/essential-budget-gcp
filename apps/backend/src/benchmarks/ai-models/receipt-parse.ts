import type {
  AIMessage,
  AIProvider,
} from '../../lib/ai-providers/base.provider';
import {
  receiptParseJsonSchema,
  type ReceiptParseResult,
} from '../../services/receipt-parse.schema';
import {
  buildParseMessagesForEval,
  buildPdfParseMessagesForEval,
  RECEIPT_PARSE_REASONING_LEVEL,
  RECEIPT_PARSE_TEMPERATURE,
  RECEIPT_PARSE_THINKING_BUDGET,
} from '../../services/receipt-parse.service';
import {
  compareReceiptGoldenResult,
  RECEIPT_GOLDEN_AGGREGATE_KEYS,
  type ReceiptParseMismatchCategory,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  parseReceiptBenchmarkContent,
  type ReceiptParseBenchmarkCase,
  type ReceiptParseBenchmarkFixture,
} from './receipt-shopping-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

export interface ReceiptParseBenchmarkOptions {
  provider: AIProvider;
  fixture: ReceiptParseBenchmarkFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

function buildReceiptParseMessages(
  fixtureCase: ReceiptParseBenchmarkCase,
): AIMessage[] {
  return fixtureCase.source.kind === 'pdf'
    ? buildPdfParseMessagesForEval(fixtureCase.source.pdfBase64)
    : buildParseMessagesForEval(
        fixtureCase.source.imageBase64,
        fixtureCase.source.additionalImagesBase64,
      );
}

function receiptParseMetricDefinitions(
  fixtureCase: ReceiptParseBenchmarkCase,
): ObjectiveMetricDefinition[] {
  const definitions: ObjectiveMetricDefinition[] = [
    {
      metricId: 'top_level_field_accuracy',
      threshold: 1,
      critical: false,
      contributesToQuality: true,
    },
  ];
  if (fixtureCase.expected.minConfidence !== undefined) {
    definitions.push({
      metricId: 'confidence_floor',
      threshold: 1,
      critical: false,
      contributesToQuality: true,
    });
  }
  if (fixtureCase.expected.lineItemCount !== undefined) {
    definitions.push({
      metricId: 'line_item_count',
      threshold: 1,
      critical: false,
      contributesToQuality: true,
    });
  }
  if ((fixtureCase.expected.lineItems?.length ?? 0) > 0) {
    definitions.push({
      metricId: 'line_item_field_accuracy',
      threshold: 1,
      critical: false,
      contributesToQuality: true,
    });
  }
  return definitions;
}

function countMismatches(
  mismatches: readonly ReceiptParseMismatchCategory[],
  category: ReceiptParseMismatchCategory,
): number {
  return mismatches.filter((value) => value === category).length;
}

function lineItemFieldAccuracy(
  fixtureCase: ReceiptParseBenchmarkCase,
  parsed: ReceiptParseResult,
  mismatches: readonly ReceiptParseMismatchCategory[],
): number {
  const expectedLines = fixtureCase.expected.lineItems ?? [];
  const total = expectedLines.reduce(
    (sum, line) => sum + Math.max(0, Object.keys(line).length - 1),
    0,
  );
  if (total === 0) return 1;
  const actualLineNumbers = new Set(
    parsed.lineItems.map((line) => line.lineNo),
  );
  const missingFields = expectedLines
    .filter((line) => !actualLineNumbers.has(line.lineNo))
    .reduce((sum, line) => sum + Math.max(0, Object.keys(line).length - 1), 0);
  const wrongFields = countMismatches(mismatches, 'line_item_field');
  return Math.max(0, (total - missingFields - wrongFields) / total);
}

function receiptGoldenMetricValues(
  fixtureCase: ReceiptParseBenchmarkCase,
  parsed: ReceiptParseResult,
): Record<string, number> {
  const mismatches = compareReceiptGoldenResult(
    fixtureCase.expected,
    parsed as unknown as Record<string, unknown>,
  );
  const topLevelCount = Object.keys(fixtureCase.expected).filter(
    (key) =>
      !(RECEIPT_GOLDEN_AGGREGATE_KEYS as readonly string[]).includes(key),
  ).length;
  return {
    top_level_field_accuracy:
      topLevelCount === 0
        ? 1
        : Math.max(
            0,
            1 - countMismatches(mismatches, 'top_level_field') / topLevelCount,
          ),
    confidence_floor:
      countMismatches(mismatches, 'confidence_floor') === 0 ? 1 : 0,
    line_item_count:
      countMismatches(mismatches, 'line_item_count') === 0 ? 1 : 0,
    line_item_field_accuracy: lineItemFieldAccuracy(
      fixtureCase,
      parsed,
      mismatches,
    ),
  };
}

export function scoreReceiptParseContent(
  content: string,
  fixtureCase: ReceiptParseBenchmarkCase,
): StructuredFinancialScore {
  const definitions = receiptParseMetricDefinitions(fixtureCase);
  const parsed = parseReceiptBenchmarkContent(content);
  const values = parsed
    ? receiptGoldenMetricValues(fixtureCase, parsed)
    : ({} as Record<string, number>);
  return {
    contractValid: parsed !== null,
    metrics: definitions.map((definition) =>
      createObjectiveMetric(definition, values[definition.metricId] ?? 0),
    ),
  };
}

export function buildReceiptParseBenchmarkCase(
  fixture: ReceiptParseBenchmarkFixture,
  fixtureCase: ReceiptParseBenchmarkCase,
): StructuredFinancialContract {
  const messages = buildReceiptParseMessages(fixtureCase);
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixtureCase.provenance.kind,
    reasoningLevel: RECEIPT_PARSE_REASONING_LEVEL,
    messages,
    temperature: RECEIPT_PARSE_TEMPERATURE,
    thinkingBudget: RECEIPT_PARSE_THINKING_BUDGET,
    providerResponseSchema: receiptParseJsonSchema,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(receiptParseJsonSchema),
    metricDefinitions: receiptParseMetricDefinitions(fixtureCase),
    scoreContent: (content) => scoreReceiptParseContent(content, fixtureCase),
  };
}

export async function runReceiptParseBenchmark(
  options: ReceiptParseBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  return runStructuredFinancialBenchmark({
    ...options,
    contracts: options.fixture.cases.map((fixtureCase) =>
      buildReceiptParseBenchmarkCase(options.fixture, fixtureCase),
    ),
  });
}
