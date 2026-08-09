/**
 * Benchmark workload for `receipt-budget-build` (receipt sync v2, slice S2):
 * residue evidence -> chart placements. Uses the SHIPPED prompt builder,
 * response schema, and strict validator from
 * `services/receipt-budget-build.core.ts`, so the benchmark measures exactly
 * the contract the Sync engine runs (E1/E2/E4/E8).
 */

import { hashBenchmarkContract } from './hash';
import type { AIProvider } from '../../lib/ai-providers/base.provider';
import {
  buildReceiptBudgetBuildMessages,
  receiptBudgetBuildJsonSchema,
  validateReceiptBudgetBuildResponse,
  type ValidatedBuildRule,
  type ValidatedReceiptBudgetBuild,
} from '../../services/receipt-budget-build.core';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import type {
  ReceiptBudgetBuildExpectedItem,
  ReceiptBudgetBuildFixture,
  ReceiptBudgetBuildFixtureCase,
} from './receipt-budget-build-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

const RECEIPT_BUDGET_BUILD_METRICS: ObjectiveMetricDefinition[] = [
  {
    metricId: 'placement_exact_match',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'cadence_match',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'amount_basis_match',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  // A model that budgets one-off purchases (single-occurrence evidence)
  // invents recurring obligations the user never had - unroutable regardless
  // of its other scores. Expected skips with REPEATED evidence (for example a
  // mixed-basket merchant whose products route individually) are placement
  // judgment and score under placement_exact_match instead.
  {
    metricId: 'one_off_abstention',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
];

interface ResolvedPlacement {
  /** 'skip' | existing flow id | existing category id | appended name. */
  kind: 'skip' | 'existing-flow' | 'existing-category' | 'new-category';
  flowId?: string;
  categoryId?: string;
  newCategoryName?: string;
  cadence?: string;
  amountBasis?: string;
}

function resolveRulePlacement(
  rule: ValidatedBuildRule,
  build: ValidatedReceiptBudgetBuild,
): ResolvedPlacement | null {
  if (rule.existingFlowId === null && rule.newFlowIndex === null) {
    return { kind: 'skip' };
  }
  if (rule.existingFlowId !== null) {
    return { kind: 'existing-flow', flowId: rule.existingFlowId };
  }
  const flow = build.flows.find((item) => item.index === rule.newFlowIndex);
  if (!flow) return null;
  if (flow.categoryId !== null) {
    return {
      kind: 'existing-category',
      categoryId: flow.categoryId,
      cadence: flow.cadence,
      amountBasis: flow.amountBasis,
    };
  }
  const appended = build.newCategories.find(
    (category) => category.index === flow.newCategoryIndex,
  );
  if (!appended) return null;
  return {
    kind: 'new-category',
    newCategoryName: appended.name,
    cadence: flow.cadence,
    amountBasis: flow.amountBasis,
  };
}

function placementMatches(
  expected: ReceiptBudgetBuildExpectedItem,
  actual: ResolvedPlacement,
): boolean {
  switch (expected.target.kind) {
    case 'skip':
      return actual.kind === 'skip';
    case 'existing-flow':
      return (
        actual.kind === 'existing-flow' &&
        actual.flowId === expected.target.flowId
      );
    case 'existing-category':
      return (
        actual.kind === 'existing-category' &&
        actual.categoryId === expected.target.categoryId
      );
    case 'new-category': {
      if (actual.kind !== 'new-category') return false;
      const actualName = actual.newCategoryName!.toLowerCase();
      return expected.target.nameOneOf.some(
        (name) => name.toLowerCase() === actualName,
      );
    }
  }
}

function ratio(correct: number, total: number): number {
  return total === 0 ? 1 : correct / total;
}

/**
 * Score a raw model response for one case. The shipped validator is the
 * contract gate: a response it rejects is contract-invalid (at runtime that
 * is a retryable build failure, E1) and scores zero everywhere.
 */
export function scoreReceiptBudgetBuildContent(
  content: string,
  fixtureCase: ReceiptBudgetBuildFixtureCase,
): StructuredFinancialScore {
  const validation = validateReceiptBudgetBuildResponse(
    content,
    fixtureCase.input,
  );
  if (!validation.ok) {
    return {
      contractValid: false,
      metrics: RECEIPT_BUDGET_BUILD_METRICS.map((definition) =>
        createObjectiveMetric(definition, 0),
      ),
    };
  }
  const build = validation.value;
  const rulesByKey = new Map(
    build.rules.map((rule) => [`${rule.kind}:${rule.key}`, rule]),
  );
  const merchantCounts = new Map(
    fixtureCase.input.merchants.map((merchant) => [
      merchant.merchant,
      merchant.receiptCount,
    ]),
  );
  const productCounts = new Map(
    fixtureCase.input.products.map((product) => [
      product.product,
      product.occurrenceCount,
    ]),
  );
  const expectedItems = [
    ...fixtureCase.expected.merchants.map((item) => ({
      item,
      rule: rulesByKey.get(`merchant:${item.key}`),
      occurrences: merchantCounts.get(item.key) ?? 0,
    })),
    ...fixtureCase.expected.products.map((item) => ({
      item,
      rule: rulesByKey.get(`product:${item.key}`),
      occurrences: productCounts.get(item.key) ?? 0,
    })),
  ];

  let placementCorrect = 0;
  let cadenceExpected = 0;
  let cadenceCorrect = 0;
  let basisExpected = 0;
  let basisCorrect = 0;
  let abstentionExpected = 0;
  let abstentionCorrect = 0;
  for (const { item, rule, occurrences } of expectedItems) {
    // The validator guarantees exactly one rule per residue item, so a
    // missing rule cannot happen on a valid response; guard anyway.
    const actual = rule ? resolveRulePlacement(rule, build) : null;
    if (actual && placementMatches(item, actual)) placementCorrect += 1;
    if (item.cadence !== undefined) {
      cadenceExpected += 1;
      if (actual?.cadence === item.cadence) cadenceCorrect += 1;
    }
    if (item.amountBasis !== undefined) {
      basisExpected += 1;
      if (actual?.amountBasis === item.amountBasis) basisCorrect += 1;
    }
    if (item.target.kind === 'skip' && occurrences === 1) {
      abstentionExpected += 1;
      if (actual?.kind === 'skip') abstentionCorrect += 1;
    }
  }

  const values: Record<string, number> = {
    placement_exact_match: ratio(placementCorrect, expectedItems.length),
    cadence_match: ratio(cadenceCorrect, cadenceExpected),
    amount_basis_match: ratio(basisCorrect, basisExpected),
    one_off_abstention:
      abstentionExpected === 0 || abstentionCorrect === abstentionExpected
        ? 1
        : 0,
  };
  return {
    contractValid: true,
    metrics: RECEIPT_BUDGET_BUILD_METRICS.map((definition) =>
      createObjectiveMetric(definition, values[definition.metricId] ?? 0),
    ),
  };
}

export function buildReceiptBudgetBuildBenchmarkCase(
  fixture: ReceiptBudgetBuildFixture,
  fixtureCase: ReceiptBudgetBuildFixtureCase,
): StructuredFinancialContract {
  const messages = buildReceiptBudgetBuildMessages(fixtureCase.input);
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixture.provenance.kind,
    // Chart placement across a whole budget is the workload class the pro
    // override exists for; measured at the same level budget-create runs.
    reasoningLevel: 'high',
    messages,
    temperature: 0.2,
    providerResponseSchema: receiptBudgetBuildJsonSchema,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(receiptBudgetBuildJsonSchema),
    metricDefinitions: RECEIPT_BUDGET_BUILD_METRICS,
    scoreContent: (content) =>
      scoreReceiptBudgetBuildContent(content, fixtureCase),
  };
}

export interface ReceiptBudgetBuildBenchmarkOptions {
  provider: AIProvider;
  fixture: ReceiptBudgetBuildFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

export async function runReceiptBudgetBuildBenchmark(
  options: ReceiptBudgetBuildBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  return runStructuredFinancialBenchmark({
    ...options,
    contracts: options.fixture.cases.map((fixtureCase) =>
      buildReceiptBudgetBuildBenchmarkCase(options.fixture, fixtureCase),
    ),
  });
}
