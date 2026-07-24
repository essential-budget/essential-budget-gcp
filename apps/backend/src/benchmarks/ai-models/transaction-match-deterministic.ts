import { z } from 'zod';
import {
  AccountSectionSchema,
  buildAutoResolveInput,
} from '../../services/auto-resolve.input';
import { computeAutoResolveMatches } from '../../services/auto-resolve.deterministic';
import type { AITransactionMatchingResponse } from '@my-eb-app/shared';
import type { TransactionMatchFixture } from './budget-planning-fixture';
import { hashBenchmarkContract } from './hash';
import {
  calculatePrecisionRecall,
  createObjectiveMetric,
  meanObjectiveMetrics,
  type ObjectiveMetricDefinition,
  type ObjectiveMetricScore,
} from './objective-scoring';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
} from './schemas';

const TRANSACTION_INPUT_SCHEMA = z.toJSONSchema(z.array(AccountSectionSchema), {
  unrepresentable: 'any',
}) as Record<string, unknown>;

const DETERMINISTIC_METRICS: ObjectiveMetricDefinition[] = [
  {
    metricId: 'match_precision',
    threshold: 1,
    critical: true,
    contributesToQuality: true,
  },
  {
    metricId: 'match_recall',
    threshold: 1,
    critical: true,
    contributesToQuality: true,
  },
  {
    metricId: 'duplicate_suppression',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
  {
    metricId: 'account_separation',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
];

export interface DeterministicTransactionBenchmarkOptions {
  fixture: TransactionMatchFixture;
  runId: string;
}

export interface DeterministicTransactionBenchmarkResult {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
}

function flattenDeterministicMatches(
  response: AITransactionMatchingResponse,
): string[] {
  return response.flatMap((account) =>
    account.events.flatMap((event) =>
      event.matches.map(
        (match) =>
          `${account.actId}:${event.flowId}:${event.pos}:${event.trk}:${match.hash}`,
      ),
    ),
  );
}

function deterministicAccountSeparation(
  response: AITransactionMatchingResponse,
  accounts: ReturnType<typeof buildAutoResolveInput>['input']['accounts'],
): boolean {
  const accountById = new Map(
    accounts.map((account) => [account.accountId, account]),
  );
  return response.every((accountResult) => {
    const account = accountById.get(accountResult.actId);
    if (!account) return false;
    const hashes = new Set(
      account.transactions.map((transaction) => transaction.hash),
    );
    const eventKeys = new Set(
      account.events.map((event) => `${event.itemId}:${event.pos}`),
    );
    return accountResult.events.every(
      (event) =>
        eventKeys.has(`${event.flowId}:${event.pos}`) &&
        event.matches.every((match) => hashes.has(match.hash)),
    );
  });
}

function scoreDeterministicMatches(
  actual: AITransactionMatchingResponse,
  expected: AITransactionMatchingResponse,
  filteredDuplicates: number,
  expectedFilteredDuplicates: number,
  accountSeparation: boolean,
): ObjectiveMetricScore[] {
  const score = calculatePrecisionRecall(
    flattenDeterministicMatches(actual),
    flattenDeterministicMatches(expected),
  );
  const values: Record<string, number> = {
    match_precision: score.precision,
    match_recall: score.recall,
    duplicate_suppression:
      filteredDuplicates === expectedFilteredDuplicates ? 1 : 0,
    account_separation: accountSeparation ? 1 : 0,
  };
  return DETERMINISTIC_METRICS.map((definition) =>
    createObjectiveMetric(definition, values[definition.metricId] ?? 0),
  );
}

function buildDeterministicMetricRows(
  identity: Record<string, unknown>,
  scores: readonly ObjectiveMetricScore[],
): BenchmarkMetricRow[] {
  return scores.map((score) =>
    BenchmarkMetricRowSchema.parse({
      ...identity,
      metric_id: score.metricId,
      metric_unit: 'ratio',
      value: score.value,
      threshold: score.threshold,
      passed: score.passed,
      critical: score.critical,
    }),
  );
}

function createDeterministicRunRow(
  identity: Record<string, unknown>,
  fixture: TransactionMatchFixture,
  fixtureCase: TransactionMatchFixture['cases'][number],
  scores: readonly ObjectiveMetricScore[],
): BenchmarkRunRow {
  const passed = scores.every((score) => score.passed);
  return BenchmarkRunRowSchema.parse({
    ...identity,
    executor_type: 'deterministic',
    provider_id: 'deterministic',
    sdk_version: 'not-applicable',
    semantic_reasoning_level: null,
    effective_thinking_setting: null,
    sampling_settings_present: false,
    prompt_hash: hashBenchmarkContract(fixtureCase.input),
    schema_hash: hashBenchmarkContract(TRANSACTION_INPUT_SCHEMA),
    fixture_provenance: fixture.provenance.kind,
    status: 'success',
    quality_score: meanObjectiveMetrics(scores),
    contract_valid: true,
    passed,
    latency_ms: 0,
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    calculated_cost_microusd: 0,
    finish_reason: null,
    error_class: 'none',
  });
}

export function runDeterministicTransactionBenchmark(
  options: DeterministicTransactionBenchmarkOptions,
): DeterministicTransactionBenchmarkResult {
  const runs: BenchmarkRunRow[] = [];
  const metrics: BenchmarkMetricRow[] = [];
  for (const fixtureCase of options.fixture.cases) {
    const sections = fixtureCase.input.accountSections.map((section) =>
      AccountSectionSchema.parse(section),
    );
    const built = buildAutoResolveInput(
      sections,
      new Set(fixtureCase.input.existingHashes),
    );
    const actual = computeAutoResolveMatches(built.input);
    const scores = scoreDeterministicMatches(
      actual,
      fixtureCase.expected.response,
      built.filteredDuplicates,
      fixtureCase.expected.filteredDuplicates,
      deterministicAccountSeparation(actual, built.input.accounts),
    );
    const identity = {
      suite_version: options.fixture.suite_version,
      dataset_version: options.fixture.dataset_version,
      run_id: options.runId,
      feature_id: options.fixture.feature_id,
      benchmark_id: options.fixture.benchmark_id,
      case_id: fixtureCase.case_id,
      repetition: 1,
      model_id: 'deterministic' as const,
    };
    runs.push(
      createDeterministicRunRow(identity, options.fixture, fixtureCase, scores),
    );
    metrics.push(...buildDeterministicMetricRows(identity, scores));
  }
  return { runs, metrics };
}
