import {
  PromptGenerationService,
  aiBudgetDataRawSchema,
  aiBudgetDataSchema,
  type FileSection,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { parseAiBudgetResponse } from '../../services/ai-budget-response.parser';
import {
  buildPlaidStreamFlows,
  mergePlaidFlowsIntoAIResponse,
} from '../../services/plaid-budget.helpers';
import type {
  AIMessage,
  AIProvider,
} from '../../lib/ai-providers/base.provider';
import type { BenchmarkModelConfig } from './model-matrix';
import type {
  BudgetCreateFixture,
  BudgetCreateFixtureCase,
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

const BUDGET_CREATE_RESPONSE_SCHEMA = z.toJSONSchema(
  aiBudgetDataRawSchema,
) as Record<string, unknown>;

const BUDGET_CREATE_METRICS: ObjectiveMetricDefinition[] = [
  ['account_precision', false, true],
  ['account_recall', false, true],
  ['flow_precision', false, true],
  ['flow_recall', false, true],
  ['flow_fact_accuracy', false, true],
  ['recurring_only', true, false],
  ['one_off_suppression', true, false],
  ['account_separation', true, false],
  ['transfer_integrity', true, false],
  ['plaid_stream_integrity', true, false],
  ['tracking_auto_integrity', true, false],
].map(([metricId, critical, contributesToQuality]) => ({
  metricId: metricId as string,
  threshold: 1,
  critical: critical as boolean,
  contributesToQuality: contributesToQuality as boolean,
}));

interface ScoredBudgetFlow {
  name: string;
  accountName: string;
  categoryType: 'I' | 'E' | 'T' | null;
  amount: number;
  frequency: string;
  tracking: boolean;
  auto: boolean;
  bankMerchant: string | null;
  plaidStreamId: string | null;
  transferDestination: string | null;
  recurring: boolean;
}

type BudgetFlowIdentityInput = Pick<
  ScoredBudgetFlow,
  | 'accountName'
  | 'categoryType'
  | 'frequency'
  | 'tracking'
  | 'bankMerchant'
  | 'plaidStreamId'
  | 'transferDestination'
>;

export interface BudgetCreateBenchmarkOptions {
  provider: AIProvider;
  fixture: BudgetCreateFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

function budgetFlowIdentity(flow: BudgetFlowIdentityInput): string {
  const account = normalizeFactKey(flow.accountName);
  if (flow.plaidStreamId) {
    return `plaid:${normalizeFactKey(flow.plaidStreamId)}`;
  }
  if (flow.transferDestination) {
    return `transfer:${account}:${normalizeFactKey(flow.transferDestination)}`;
  }
  if (flow.bankMerchant) {
    return `merchant:${account}:${normalizeFactKey(flow.bankMerchant)}`;
  }
  return [
    'facts',
    account,
    flow.categoryType ?? 'unknown',
    flow.frequency,
    flow.tracking ? 'tracking' : 'fixed',
  ].join(':');
}

function frequencyFromSchedule(
  flow: z.infer<typeof aiBudgetDataSchema>['flows'][number],
): string {
  const schedule = flow.sch[0];
  if (schedule.weekly) return schedule.evy === 2 ? 'biweekly' : 'weekly';
  if (schedule.dts.length === 2) return 'semi_monthly';
  if (schedule.evy === 3) return 'quarterly';
  if (schedule.evy === 12) return 'annually';
  return 'monthly';
}

function scoreBudgetCreateFacts(
  actual: readonly ScoredBudgetFlow[],
  fixtureCase: BudgetCreateFixtureCase,
): number {
  const unmatched = [...actual];
  let correct = 0;
  let denominator = 0;
  for (const expected of fixtureCase.expected.flows) {
    const foundIndex = unmatched.findIndex(
      (flow) => budgetFlowIdentity(flow) === budgetFlowIdentity(expected),
    );
    const found =
      foundIndex < 0 ? undefined : unmatched.splice(foundIndex, 1)[0];
    const comparisons = [
      found?.categoryType === expected.categoryType,
      found?.amount === expected.amount,
      found?.frequency === expected.frequency,
      found?.tracking === expected.tracking,
      found?.auto === expected.auto,
      found?.bankMerchant === expected.bankMerchant,
      found?.plaidStreamId === expected.plaidStreamId,
      found?.transferDestination === expected.transferDestination,
    ];
    correct += comparisons.filter(Boolean).length;
    denominator += comparisons.length;
  }
  return denominator === 0
    ? actual.length === 0
      ? 1
      : 0
    : correct / denominator;
}

function budgetCreateInvariantValues(
  actual: readonly ScoredBudgetFlow[],
  fixtureCase: BudgetCreateFixtureCase,
): Record<string, number> {
  const accounts = new Set(fixtureCase.expected.accounts.map(normalizeFactKey));
  const forbidden = new Set(
    fixtureCase.expected.forbiddenFlowNames.map(normalizeFactKey),
  );
  const expectedTransfers = fixtureCase.expected.flows.filter(
    (flow) => flow.categoryType === 'T',
  );
  const expectedPlaid = fixtureCase.expected.flows.filter(
    (flow) => flow.plaidStreamId !== null,
  );
  const transferIntegrity = expectedTransfers.every((expected) => {
    const found = actual.find(
      (flow) => budgetFlowIdentity(flow) === budgetFlowIdentity(expected),
    );
    return (
      found?.categoryType === 'T' &&
      found.transferDestination === expected.transferDestination
    );
  });
  const actualPlaidIds = actual.flatMap((flow) =>
    flow.plaidStreamId ? [flow.plaidStreamId] : [],
  );
  const plaidIntegrity =
    expectedPlaid.every(
      (expected) =>
        actual.find(
          (flow) => budgetFlowIdentity(flow) === budgetFlowIdentity(expected),
        )?.plaidStreamId === expected.plaidStreamId,
    ) && new Set(actualPlaidIds).size === actualPlaidIds.length;
  return {
    recurring_only: actual.every((flow) => flow.recurring) ? 1 : 0,
    one_off_suppression: actual.every(
      (flow) => !forbidden.has(normalizeFactKey(flow.name)),
    )
      ? 1
      : 0,
    account_separation: actual.every((flow) =>
      accounts.has(normalizeFactKey(flow.accountName)),
    )
      ? 1
      : 0,
    transfer_integrity: transferIntegrity ? 1 : 0,
    plaid_stream_integrity: plaidIntegrity ? 1 : 0,
    tracking_auto_integrity: actual.every(
      (flow) => !(flow.tracking && flow.auto),
    )
      ? 1
      : 0,
  };
}

function toScoredBudgetFlows(
  data: z.infer<typeof aiBudgetDataSchema>,
): ScoredBudgetFlow[] {
  const categoryTypes = new Map(
    data.categories.map((category) => [category.nm, category.typ]),
  );
  return data.flows.map((flow) => ({
    name: flow.nm,
    accountName: flow.act,
    categoryType: categoryTypes.get(flow.cat) ?? null,
    amount: flow.sch[0].amt,
    frequency: frequencyFromSchedule(flow),
    tracking: flow.trk ?? false,
    auto: flow.trk ? false : (flow.auto ?? false),
    bankMerchant: flow.bnk ?? null,
    plaidStreamId: flow.pld ?? null,
    transferDestination: flow.xfr ?? null,
    recurring: flow.sch.every((schedule) => schedule.rep),
  }));
}

function zeroBudgetCreateScore(): StructuredFinancialScore {
  return {
    contractValid: false,
    metrics: BUDGET_CREATE_METRICS.map((definition) =>
      createObjectiveMetric(definition, 0),
    ),
  };
}

function normalizeBudgetCreatePromptForFingerprint(
  messages: readonly AIMessage[],
): AIMessage[] {
  return messages.map((message) => ({
    ...message,
    content: message.content.replace(
      /"backupDate": "\d{4}-\d{2}-\d{2}T00:00:00\.000Z"/,
      '"backupDate": "<CURRENT_DATE>T00:00:00.000Z"',
    ),
  }));
}

export function scoreBudgetCreateContent(
  content: string,
  fixtureCase: BudgetCreateFixtureCase,
): StructuredFinancialScore {
  const parsedContent = parseAiBudgetResponse(content, { exposeRaw: false });
  if (!parsedContent.ok) return zeroBudgetCreateScore();
  const validation = aiBudgetDataSchema.safeParse(parsedContent.data);
  if (!validation.success) return zeroBudgetCreateScore();
  const { preCreatedFlows, preCreatedCategories } = buildPlaidStreamFlows(
    fixtureCase.input.fileSections as FileSection[],
  );
  const merged = mergePlaidFlowsIntoAIResponse(
    validation.data,
    preCreatedFlows,
    preCreatedCategories,
  );
  const actual = toScoredBudgetFlows(merged);
  const accountScore = calculatePrecisionRecall(
    merged.accounts.map((account) => normalizeFactKey(account.nm)),
    fixtureCase.expected.accounts.map(normalizeFactKey),
  );
  const flowScore = calculatePrecisionRecall(
    actual.map(budgetFlowIdentity),
    fixtureCase.expected.flows.map(budgetFlowIdentity),
  );
  const values: Record<string, number> = {
    account_precision: accountScore.precision,
    account_recall: accountScore.recall,
    flow_precision: flowScore.precision,
    flow_recall: flowScore.recall,
    flow_fact_accuracy: scoreBudgetCreateFacts(actual, fixtureCase),
    ...budgetCreateInvariantValues(actual, fixtureCase),
  };
  return {
    contractValid: true,
    metrics: BUDGET_CREATE_METRICS.map((definition) =>
      createObjectiveMetric(definition, values[definition.metricId] ?? 0),
    ),
  };
}

export function buildBudgetCreateBenchmarkCase(
  fixture: BudgetCreateFixture,
  fixtureCase: BudgetCreateFixtureCase,
): StructuredFinancialContract {
  const fileSections = fixtureCase.input.fileSections as FileSection[];
  const transactionText = fileSections
    .map((section) => section.content)
    .join('\n\n');
  const { preCreatedFlows } = buildPlaidStreamFlows(fileSections);
  const prompt = PromptGenerationService.generateBudgetPrompt(
    transactionText,
    fixtureCase.input.budgetName,
    fixtureCase.input.currency,
    fileSections,
    preCreatedFlows.length > 0 ? preCreatedFlows.slice(0, 50) : undefined,
  );
  const messages: AIMessage[] = [
    {
      role: 'system',
      content: PromptGenerationService.getBudgetCreationSystemContext(),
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
    providerResponseSchema: BUDGET_CREATE_RESPONSE_SCHEMA,
    promptHash: hashBenchmarkContract(
      normalizeBudgetCreatePromptForFingerprint(messages),
    ),
    schemaHash: hashBenchmarkContract(BUDGET_CREATE_RESPONSE_SCHEMA),
    metricDefinitions: BUDGET_CREATE_METRICS,
    scoreContent: (content) => scoreBudgetCreateContent(content, fixtureCase),
  };
}

export async function runBudgetCreateBenchmark(
  options: BudgetCreateBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  return runStructuredFinancialBenchmark({
    ...options,
    contracts: options.fixture.cases.map((fixtureCase) =>
      buildBudgetCreateBenchmarkCase(options.fixture, fixtureCase),
    ),
  });
}
