import {
  BudgetAnalysisAIResponseSchema,
  PromptGenerationService,
} from '@my-eb-app/shared';
import { z } from 'zod';
import type {
  AIMessage,
  AIProvider,
} from '../../lib/ai-providers/base.provider';
import type { BenchmarkModelConfig } from './model-matrix';
import type {
  BudgetAnalyzeFixture,
  BudgetAnalyzeFixtureCase,
} from './budget-planning-fixture';
import { hashBenchmarkContract } from './hash';
import {
  calculatePrecisionRecall,
  createObjectiveMetric,
  normalizeFactKey,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

const BUDGET_ANALYZE_SCHEMA_CONTRACT = z.toJSONSchema(
  BudgetAnalysisAIResponseSchema,
  { unrepresentable: 'any' },
) as Record<string, unknown>;

const BUDGET_ANALYZE_METRICS: ObjectiveMetricDefinition[] = [
  ['new_flow_precision', false, true],
  ['new_flow_recall', false, true],
  ['update_precision', false, true],
  ['update_recall', false, true],
  ['removal_precision', false, true],
  ['removal_recall', false, true],
  ['analysis_fact_accuracy', false, true],
  ['valid_flow_references', true, false],
  ['active_plaid_stream_protection', true, false],
].map(([metricId, critical, contributesToQuality]) => ({
  metricId: metricId as string,
  threshold: 1,
  critical: critical as boolean,
  contributesToQuality: contributesToQuality as boolean,
}));

export interface BudgetAnalyzeBenchmarkOptions {
  provider: AIProvider;
  fixture: BudgetAnalyzeFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

type BudgetAnalysisResult = z.infer<typeof BudgetAnalysisAIResponseSchema>;

function analysisNewFlowKey(flow: { nm: string; act: string }): string {
  return `${normalizeFactKey(flow.act)}::${normalizeFactKey(flow.nm)}`;
}

function scoreBudgetAnalyzeFacts(
  actual: BudgetAnalysisResult,
  expected: BudgetAnalysisResult,
): number {
  const newFlows = new Map(
    actual.newFlows.map((flow) => [analysisNewFlowKey(flow), flow]),
  );
  const updates = new Map(
    actual.updates.map((update) => [update.flowId, update]),
  );
  let correct = 0;
  let denominator = 0;
  for (const expectedFlow of expected.newFlows) {
    const found = newFlows.get(analysisNewFlowKey(expectedFlow));
    const comparisons = [
      found?.amt === expectedFlow.amt,
      found?.freq === expectedFlow.freq,
      (found?.rng ?? false) === (expectedFlow.rng ?? false),
      found?.typ === expectedFlow.typ,
      (found?.cat ?? null) === (expectedFlow.cat ?? null),
      (found?.pld ?? null) === (expectedFlow.pld ?? null),
    ];
    correct += comparisons.filter(Boolean).length;
    denominator += comparisons.length;
  }
  for (const expectedUpdate of expected.updates) {
    const found = updates.get(expectedUpdate.flowId);
    correct += Number(found?.currentAmt === expectedUpdate.currentAmt);
    correct += Number(found?.suggestedAmt === expectedUpdate.suggestedAmt);
    denominator += 2;
  }
  const actualCount = actual.newFlows.length + actual.updates.length;
  return denominator === 0
    ? actualCount === 0
      ? 1
      : 0
    : correct / denominator;
}

function budgetAnalyzeInvariantValues(
  actual: BudgetAnalysisResult,
  fixtureCase: BudgetAnalyzeFixtureCase,
): Record<string, number> {
  const validFlowIds = new Set(
    fixtureCase.input.budgetFlows.map((flow) => flow.flowId),
  );
  const referencedIds = [
    ...actual.updates.map((update) => update.flowId),
    ...actual.removals.map((removal) => removal.flowId),
  ];
  const activeStreamIds = new Set(
    fixtureCase.input.recurringStreams.map((stream) => stream.streamId),
  );
  const protectedFlowIds = new Set(
    fixtureCase.input.budgetFlows
      .filter(
        (flow) => flow.plaidStreamId && activeStreamIds.has(flow.plaidStreamId),
      )
      .map((flow) => flow.flowId),
  );
  return {
    valid_flow_references: referencedIds.every((id) => validFlowIds.has(id))
      ? 1
      : 0,
    active_plaid_stream_protection: actual.removals.every(
      (removal) => !protectedFlowIds.has(removal.flowId),
    )
      ? 1
      : 0,
  };
}

function zeroBudgetAnalyzeScore(): StructuredFinancialScore {
  return {
    contractValid: false,
    metrics: BUDGET_ANALYZE_METRICS.map((definition) =>
      createObjectiveMetric(definition, 0),
    ),
  };
}

export function scoreBudgetAnalyzeContent(
  content: string,
  fixtureCase: BudgetAnalyzeFixtureCase,
): StructuredFinancialScore {
  let decoded: unknown;
  try {
    decoded = JSON.parse(content);
  } catch {
    return zeroBudgetAnalyzeScore();
  }
  const validation = BudgetAnalysisAIResponseSchema.safeParse(decoded);
  if (!validation.success) return zeroBudgetAnalyzeScore();
  const actual = validation.data;
  const expected = fixtureCase.expected.response;
  const newFlowScore = calculatePrecisionRecall(
    actual.newFlows.map(analysisNewFlowKey),
    expected.newFlows.map(analysisNewFlowKey),
  );
  const updateScore = calculatePrecisionRecall(
    actual.updates.map((update) => update.flowId),
    expected.updates.map((update) => update.flowId),
  );
  const removalScore = calculatePrecisionRecall(
    actual.removals.map((removal) => removal.flowId),
    expected.removals.map((removal) => removal.flowId),
  );
  const values: Record<string, number> = {
    new_flow_precision: newFlowScore.precision,
    new_flow_recall: newFlowScore.recall,
    update_precision: updateScore.precision,
    update_recall: updateScore.recall,
    removal_precision: removalScore.precision,
    removal_recall: removalScore.recall,
    analysis_fact_accuracy: scoreBudgetAnalyzeFacts(actual, expected),
    ...budgetAnalyzeInvariantValues(actual, fixtureCase),
  };
  return {
    contractValid: true,
    metrics: BUDGET_ANALYZE_METRICS.map((definition) =>
      createObjectiveMetric(definition, values[definition.metricId] ?? 0),
    ),
  };
}

export function buildBudgetAnalyzeBenchmarkCase(
  fixture: BudgetAnalyzeFixture,
  fixtureCase: BudgetAnalyzeFixtureCase,
): StructuredFinancialContract {
  const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
    fixtureCase.input.budgetFlows,
    fixtureCase.input.accountSections,
    fixtureCase.input.recurringStreams,
    fixtureCase.input.categories,
  );
  const messages: AIMessage[] = [
    {
      role: 'system',
      content: PromptGenerationService.getBudgetAnalysisSystemContext(),
    },
    { role: 'user', content: prompt },
  ];
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixture.provenance.kind,
    reasoningLevel: 'high',
    messages,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(BUDGET_ANALYZE_SCHEMA_CONTRACT),
    metricDefinitions: BUDGET_ANALYZE_METRICS,
    scoreContent: (content) => scoreBudgetAnalyzeContent(content, fixtureCase),
  };
}

export async function runBudgetAnalyzeBenchmark(
  options: BudgetAnalyzeBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  return runStructuredFinancialBenchmark({
    ...options,
    contracts: options.fixture.cases.map((fixtureCase) =>
      buildBudgetAnalyzeBenchmarkCase(options.fixture, fixtureCase),
    ),
  });
}
