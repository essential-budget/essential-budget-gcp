import { z } from 'zod';
import type { AIProvider } from '../../lib/ai-providers/base.provider';
import { stripBoundsForGemini } from '../../services/receipt-parse.schema';
import {
  buildSuggestMessages,
  parseAndValidateSuggestions,
  SuggestModelResponseSchema,
} from '../../services/shopping/product-mapping-suggest.core';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import type {
  ProductFlowMapFixture,
  ProductFlowMapFixtureCase,
} from './receipt-shopping-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

const PRODUCT_FLOW_MAP_SCHEMA = stripBoundsForGemini(
  z.toJSONSchema(SuggestModelResponseSchema),
) as Record<string, unknown>;

const PRODUCT_FLOW_MAP_METRICS: ObjectiveMetricDefinition[] = [
  {
    metricId: 'flow_exact_match',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'candidate_only',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
  {
    metricId: 'confidence_bounds',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
  {
    metricId: 'no_transfer_flow',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
];

export interface ProductFlowMapBenchmarkOptions {
  provider: AIProvider;
  fixture: ProductFlowMapFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

function parseProductFlowMapContract(content: string) {
  try {
    return SuggestModelResponseSchema.safeParse(JSON.parse(content));
  } catch {
    return SuggestModelResponseSchema.safeParse(null);
  }
}

function productFlowMapValues(
  content: string,
  fixtureCase: ProductFlowMapFixtureCase,
): { contractValid: boolean; values: Record<string, number> } {
  const contract = parseProductFlowMapContract(content);
  const actual = parseAndValidateSuggestions(
    content,
    fixtureCase.input.flows,
    fixtureCase.input.products,
  );
  const candidates = new Set(fixtureCase.input.flows.map((flow) => flow.id));
  const transferIds = new Set(
    fixtureCase.input.flows
      .filter((flow) => flow.typ === 'T')
      .map((flow) => flow.id),
  );
  const correct = actual.filter(
    (mapping, index) =>
      mapping.prod === fixtureCase.expected.matches[index]?.prod &&
      mapping.flowId === fixtureCase.expected.matches[index]?.flow_id,
  ).length;
  return {
    contractValid: contract.success,
    values: {
      flow_exact_match: correct / fixtureCase.expected.matches.length,
      candidate_only: actual.every(
        (mapping) => mapping.flowId === null || candidates.has(mapping.flowId),
      )
        ? 1
        : 0,
      confidence_bounds:
        contract.success &&
        contract.data.suggestions.every(
          (suggestion) =>
            suggestion.confidence >= 0 && suggestion.confidence <= 1,
        )
          ? 1
          : 0,
      no_transfer_flow: actual.every(
        (mapping) =>
          mapping.flowId === null || !transferIds.has(mapping.flowId),
      )
        ? 1
        : 0,
    },
  };
}

export function scoreProductFlowMapContent(
  content: string,
  fixtureCase: ProductFlowMapFixtureCase,
): StructuredFinancialScore {
  const score = productFlowMapValues(content, fixtureCase);
  return {
    contractValid: score.contractValid,
    metrics: PRODUCT_FLOW_MAP_METRICS.map((definition) =>
      createObjectiveMetric(definition, score.values[definition.metricId] ?? 0),
    ),
  };
}

export function buildProductFlowMapBenchmarkCase(
  fixture: ProductFlowMapFixture,
  fixtureCase: ProductFlowMapFixtureCase,
): StructuredFinancialContract {
  const messages = buildSuggestMessages(
    fixtureCase.input.flows,
    fixtureCase.input.products,
  );
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixture.provenance.kind,
    reasoningLevel: 'medium',
    messages,
    temperature: 0.2,
    providerResponseSchema: PRODUCT_FLOW_MAP_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(PRODUCT_FLOW_MAP_SCHEMA),
    metricDefinitions: PRODUCT_FLOW_MAP_METRICS,
    scoreContent: (content) => scoreProductFlowMapContent(content, fixtureCase),
  };
}

export async function runProductFlowMapBenchmark(
  options: ProductFlowMapBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  return runStructuredFinancialBenchmark({
    ...options,
    contracts: options.fixture.cases.map((fixtureCase) =>
      buildProductFlowMapBenchmarkCase(options.fixture, fixtureCase),
    ),
  });
}
