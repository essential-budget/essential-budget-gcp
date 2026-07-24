import type { AIProvider } from '../../lib/ai-providers/base.provider';
import { aggregateBenchmarkRows } from './aggregation';
import {
  writePublicBenchmarkArtifacts,
  validatePrivateBenchmarkArtifacts,
  writePrivateBenchmarkArtifacts,
} from './artifacts';
import { executeBenchmarkMatrix } from './checkpoint-runner';
import { createBenchmarkMatrixPlan } from './matrix-plan';
import { BENCHMARK_MODEL_IDS, type BenchmarkModelId } from './model-matrix';
import {
  BENCHMARK_GENERATOR_VERSION,
  BENCHMARK_PUBLIC_LIMITATIONS,
  createPublicBenchmarkExport,
  type PublicBenchmarkExport,
} from './public-export';
import {
  loadBenchmarkSelectionPolicy,
  type BenchmarkFeatureId,
} from './selection-policy';
import { selectBenchmarkModels } from './selection';
import { runDeterministicTransactionBenchmark } from './transaction-match-deterministic';
import type { TransactionMatchFixture } from './budget-planning-fixture';
import {
  DETERMINISTIC_FEATURE_ID,
  loadBenchmarkWorkloadRegistry,
} from './workload-registry';

export interface BenchmarkRunFilters {
  featureIds?: ReadonlySet<
    BenchmarkFeatureId | typeof DETERMINISTIC_FEATURE_ID
  >;
  modelIds?: ReadonlySet<BenchmarkModelId>;
  caseIds?: ReadonlySet<string>;
}

/**
 * True when any filter restricts the matrix below the complete registry.
 *
 * A filtered run measures a subset, so its export must never replace the
 * accepted public artifact: doing so would silently destroy the evidence for
 * every feature, model, or case the filter excluded. The offline feature
 * splice is the only path that merges a filtered run into the public artifact.
 */
export function hasActiveBenchmarkFilters(
  filters?: BenchmarkRunFilters,
): boolean {
  return Boolean(filters?.featureIds || filters?.modelIds || filters?.caseIds);
}

function filterTransactionFixture(
  fixture: TransactionMatchFixture | null,
  caseIds: ReadonlySet<string> | undefined,
): TransactionMatchFixture | null {
  if (!fixture || !caseIds) return fixture;
  const cases = fixture.cases.filter((fixtureCase) =>
    caseIds.has(fixtureCase.case_id),
  );
  return cases.length > 0 ? { ...fixture, cases } : null;
}

export async function estimateCompleteBenchmarkMatrix(input: {
  repetitions: number;
  filters?: BenchmarkRunFilters;
}) {
  const policy = loadBenchmarkSelectionPolicy();
  const registry = await loadBenchmarkWorkloadRegistry(
    input.filters?.featureIds,
  );
  const transactionFixture = filterTransactionFixture(
    registry.transactionFixture,
    input.filters?.caseIds,
  );
  const plan = createBenchmarkMatrixPlan({
    contracts: registry.contracts,
    repetitions: input.repetitions,
    policy,
    modelIds: input.filters?.modelIds,
    caseIds: input.filters?.caseIds,
  });
  if (plan.jobs.length === 0 && !transactionFixture) {
    throw new Error('Benchmark filters selected an empty matrix');
  }
  return {
    estimatedCostMicrousd: plan.estimatedCostMicrousd,
    paidCallCount: plan.jobs.length,
    deterministicCaseCount: transactionFixture?.cases.length ?? 0,
    featureIds: registry.registeredFeatureIds,
  };
}

export async function runCompleteBenchmarkMatrix(input: {
  provider: AIProvider;
  runId: string;
  privateDirectory: string;
  publicDirectory: string;
  applicationCommit: string;
  generatedAt: string;
  repetitions: number;
  concurrency: number;
  maxCostMicrousd: number;
  resume: boolean;
  filters?: BenchmarkRunFilters;
}): Promise<{
  output: PublicBenchmarkExport | null;
  complete: boolean;
  publicArtifactWritten: boolean;
  completedCallCount: number;
  scheduledCallCount: number;
  estimatedCostMicrousd: number;
  calculatedCostMicrousd: number;
  failureCount: number;
}> {
  const policy = loadBenchmarkSelectionPolicy();
  const registry = await loadBenchmarkWorkloadRegistry(
    input.filters?.featureIds,
  );
  const transactionFixture = filterTransactionFixture(
    registry.transactionFixture,
    input.filters?.caseIds,
  );
  const plan = createBenchmarkMatrixPlan({
    contracts: registry.contracts,
    repetitions: input.repetitions,
    policy,
    modelIds: input.filters?.modelIds,
    caseIds: input.filters?.caseIds,
  });
  if (plan.jobs.length === 0 && !transactionFixture) {
    throw new Error('Benchmark filters selected an empty matrix');
  }
  const execution = await executeBenchmarkMatrix({
    plan,
    provider: input.provider,
    runId: input.runId,
    artifactDirectory: input.privateDirectory,
    concurrency: input.concurrency,
    maxCostMicrousd: input.maxCostMicrousd,
    resume: input.resume,
  });
  const deterministic = transactionFixture
    ? runDeterministicTransactionBenchmark({
        fixture: transactionFixture,
        runId: input.runId,
      })
    : { runs: [], metrics: [] };
  const runs = [...execution.runs, ...deterministic.runs];
  const metrics = [...execution.metrics, ...deterministic.metrics];
  const summary = aggregateBenchmarkRows(runs, metrics, policy);
  const selections = selectBenchmarkModels(summary, policy);
  await writePrivateBenchmarkArtifacts({
    directory: input.privateDirectory,
    runs,
    metrics,
    summary,
    selections,
  });
  await validatePrivateBenchmarkArtifacts(input.privateDirectory);
  const failureCount = execution.runs.filter(
    (run) => run.status !== 'success',
  ).length;
  if (!execution.complete) {
    return {
      output: null,
      complete: false,
      publicArtifactWritten: false,
      completedCallCount: execution.completedCallCount,
      scheduledCallCount: plan.jobs.length,
      estimatedCostMicrousd: plan.estimatedCostMicrousd,
      calculatedCostMicrousd: execution.calculatedCostMicrousd,
      failureCount,
    };
  }
  const output = createPublicBenchmarkExport({
    metadata: {
      schema_version: 1,
      generator_version: BENCHMARK_GENERATOR_VERSION,
      selection_policy_version: policy.policy_version,
      application_commit: input.applicationCommit,
      generated_at: input.generatedAt,
      run_id: input.runId,
      repetitions: input.repetitions,
      concurrency: input.concurrency,
      max_cost_microusd: input.maxCostMicrousd,
      estimated_cost_microusd: plan.estimatedCostMicrousd,
      calculated_cost_microusd: execution.calculatedCostMicrousd,
      scheduled_call_count: plan.jobs.length,
      completed_call_count: execution.completedCallCount,
      failure_count: failureCount,
      models: BENCHMARK_MODEL_IDS.filter((modelId) =>
        execution.runs.some((run) => run.model_id === modelId),
      ),
      sdk_version: '2.13.0',
      suite_versions: [...new Set(runs.map((run) => run.suite_version))].sort(),
      dataset_versions: [
        ...new Set(runs.map((run) => run.dataset_version)),
      ].sort(),
      source_runs: [
        {
          run_id: input.runId,
          application_commit: input.applicationCommit,
          source_repetitions: Array.from(
            { length: input.repetitions },
            (_, index) => index + 1,
          ),
          canonical_repetitions: Array.from(
            { length: input.repetitions },
            (_, index) => index + 1,
          ),
        },
      ],
    },
    runs,
    metrics,
    summary,
    selections,
    limitations: BENCHMARK_PUBLIC_LIMITATIONS,
  });
  const publicArtifactWritten = !hasActiveBenchmarkFilters(input.filters);
  if (publicArtifactWritten) {
    await writePublicBenchmarkArtifacts(input.publicDirectory, output);
  }
  return {
    output,
    complete: true,
    publicArtifactWritten,
    completedCallCount: execution.completedCallCount,
    scheduledCallCount: plan.jobs.length,
    estimatedCostMicrousd: plan.estimatedCostMicrousd,
    calculatedCostMicrousd: execution.calculatedCostMicrousd,
    failureCount,
  };
}
