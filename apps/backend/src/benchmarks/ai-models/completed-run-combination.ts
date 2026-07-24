import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { aggregateBenchmarkRows } from './aggregation';
import { readPrivateBenchmarkArtifacts } from './artifacts';
import { BenchmarkCheckpointSchema } from './checkpoint-schema';
import { stableJsonStringify } from './hash';
import { BENCHMARK_MODEL_IDS } from './model-matrix';
import {
  BENCHMARK_GENERATOR_VERSION,
  BENCHMARK_PUBLIC_LIMITATIONS,
  createPublicBenchmarkExport,
  type PublicBenchmarkExport,
} from './public-export';
import { loadBenchmarkSelectionPolicy } from './selection-policy';
import { selectBenchmarkModels } from './selection';
import type { BenchmarkMetricRow, BenchmarkRunRow } from './schemas';

const safeRunIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);
const applicationCommitSchema = z.string().regex(/^[a-f0-9]{40}$/);
const selectionExpectationSchema = z
  .object({
    selected_model_id: z.enum(BENCHMARK_MODEL_IDS),
    baseline_fallback: z.boolean(),
  })
  .strict();

export const CompletedRunCombinationManifestSchema = z
  .object({
    version: z.literal(1),
    output: z
      .object({
        run_id: safeRunIdSchema,
        application_commit: applicationCommitSchema,
        generated_at: z.string().datetime(),
        concurrency: z.number().int().positive(),
        max_cost_microusd: z.number().int().positive(),
        estimated_cost_microusd: z.number().int().nonnegative(),
      })
      .strict(),
    sources: z
      .array(
        z
          .object({
            run_id: safeRunIdSchema,
            application_commit: applicationCommitSchema,
          })
          .strict(),
      )
      .min(2),
    expected: z
      .object({
        run_rows: z.number().int().positive(),
        paid_run_rows: z.number().int().positive(),
        deterministic_run_rows: z.number().int().nonnegative(),
        metric_rows: z.number().int().positive(),
        summary_rows: z.number().int().positive(),
        selection_rows: z.number().int().positive(),
        calculated_cost_microusd: z.number().int().nonnegative(),
        contract_invalid_rows: z.number().int().nonnegative(),
        selections: z.record(z.string().min(1), selectionExpectationSchema),
      })
      .strict(),
  })
  .strict();

export type CompletedRunCombinationManifest = z.infer<
  typeof CompletedRunCombinationManifestSchema
>;

interface LoadedCompletedBenchmarkSource {
  runId: string;
  applicationCommit: string;
  repetitions: number[];
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
  responseContractHashes: ReadonlyMap<string, string>;
}

function assertUniqueValues(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) {
    throw new Error(`${label} must be unique`);
  }
}

function benchmarkRunIdentity(
  row: BenchmarkRunRow | BenchmarkMetricRow,
): string {
  return [
    row.feature_id,
    row.benchmark_id,
    row.case_id,
    row.repetition,
    row.model_id,
  ].join('\u0000');
}

function benchmarkMetricIdentity(row: BenchmarkMetricRow): string {
  return `${benchmarkRunIdentity(row)}\u0000${row.metric_id}`;
}

function assertEquivalentRows(
  actual: readonly unknown[],
  expected: readonly unknown[],
  label: string,
): void {
  if (stableJsonStringify(actual) !== stableJsonStringify(expected)) {
    throw new Error(`${label} does not reproduce its validated source rows`);
  }
}

function buildRunCompatibilityMap(
  runs: readonly BenchmarkRunRow[],
  repetition: number,
  responseContractHashes: ReadonlyMap<string, string>,
): Map<string, string> {
  return new Map(
    runs
      .filter((row) => row.repetition === repetition)
      .map((row) => {
        const key = [
          row.feature_id,
          row.benchmark_id,
          row.case_id,
          row.model_id,
        ].join('\u0000');
        const signature = stableJsonStringify({
          suite_version: row.suite_version,
          dataset_version: row.dataset_version,
          executor_type: row.executor_type,
          provider_id: row.provider_id,
          sdk_version: row.sdk_version,
          semantic_reasoning_level: row.semantic_reasoning_level,
          effective_thinking_setting: row.effective_thinking_setting,
          sampling_settings_present: row.sampling_settings_present,
          prompt_contract:
            row.feature_id === 'receipt-budget-facts'
              ? responseContractHashes.get(benchmarkRunIdentity(row))
              : row.prompt_hash,
          schema_hash: row.schema_hash,
          fixture_provenance: row.fixture_provenance,
        });
        return [key, signature];
      }),
  );
}

function buildMetricCompatibilityMap(
  metrics: readonly BenchmarkMetricRow[],
  repetition: number,
): Map<string, string> {
  return new Map(
    metrics
      .filter((row) => row.repetition === repetition)
      .map((row) => {
        const key = [
          row.feature_id,
          row.benchmark_id,
          row.case_id,
          row.model_id,
          row.metric_id,
        ].join('\u0000');
        return [
          key,
          stableJsonStringify({
            suite_version: row.suite_version,
            dataset_version: row.dataset_version,
            metric_unit: row.metric_unit,
            threshold: row.threshold,
            critical: row.critical,
          }),
        ];
      }),
  );
}

function assertCompatibilityMap(
  actual: ReadonlyMap<string, string>,
  expected: ReadonlyMap<string, string>,
  label: string,
): void {
  if (
    actual.size !== expected.size ||
    [...expected].some(([key, value]) => actual.get(key) !== value)
  ) {
    throw new Error(`${label} is incompatible with the canonical matrix`);
  }
}

async function loadCompletedBenchmarkSource(input: {
  artifactsRoot: string;
  runId: string;
  applicationCommit: string;
}): Promise<LoadedCompletedBenchmarkSource> {
  const directory = join(input.artifactsRoot, input.runId);
  const [artifacts, checkpointText] = await Promise.all([
    readPrivateBenchmarkArtifacts(directory),
    readFile(join(directory, 'checkpoint.json'), 'utf8'),
  ]);
  const checkpoint = BenchmarkCheckpointSchema.parse(
    JSON.parse(checkpointText),
  );
  if (checkpoint.run_id !== input.runId) {
    throw new Error(`Checkpoint run ID mismatch for ${input.runId}`);
  }
  const runIds = new Set([
    ...artifacts.runs.map((row) => row.run_id),
    ...artifacts.metrics.map((row) => row.run_id),
    ...artifacts.summary.map((row) => row.run_id),
  ]);
  if (runIds.size !== 1 || !runIds.has(input.runId)) {
    throw new Error(`Private artifact run ID mismatch for ${input.runId}`);
  }
  assertUniqueValues(
    artifacts.runs.map(benchmarkRunIdentity),
    `${input.runId} run identities`,
  );
  assertUniqueValues(
    artifacts.metrics.map(benchmarkMetricIdentity),
    `${input.runId} metric identities`,
  );
  const runIdentities = new Set(artifacts.runs.map(benchmarkRunIdentity));
  if (
    artifacts.metrics.some(
      (metric) => !runIdentities.has(benchmarkRunIdentity(metric)),
    )
  ) {
    throw new Error(`${input.runId} contains an orphan metric row`);
  }
  assertUniqueValues(
    checkpoint.started_job_keys,
    `${input.runId} started checkpoint keys`,
  );
  assertUniqueValues(
    checkpoint.completed_job_keys,
    `${input.runId} completed checkpoint keys`,
  );
  assertUniqueValues(
    artifacts.responseJobKeys,
    `${input.runId} response audit keys`,
  );
  const started = [...checkpoint.started_job_keys].sort();
  const completed = [...checkpoint.completed_job_keys].sort();
  const responseKeys = [...artifacts.responseJobKeys].sort();
  if (
    stableJsonStringify(started) !== stableJsonStringify(completed) ||
    stableJsonStringify(completed) !== stableJsonStringify(responseKeys)
  ) {
    throw new Error(`${input.runId} is partial or has mismatched audit rows`);
  }
  const paidRuns = artifacts.runs.filter(
    (row) => row.executor_type === 'gemini',
  );
  const paidMetrics = artifacts.metrics.filter(
    (row) => row.model_id !== 'deterministic',
  );
  const paidRunIdentities = paidRuns.map(benchmarkRunIdentity).sort();
  if (
    completed.length !== paidRuns.length ||
    stableJsonStringify(completed) !== stableJsonStringify(paidRunIdentities)
  ) {
    throw new Error(`${input.runId} completed-call count is inconsistent`);
  }
  assertEquivalentRows(
    [...checkpoint.runs].sort((left, right) =>
      benchmarkRunIdentity(left).localeCompare(benchmarkRunIdentity(right)),
    ),
    [...paidRuns].sort((left, right) =>
      benchmarkRunIdentity(left).localeCompare(benchmarkRunIdentity(right)),
    ),
    `${input.runId} checkpoint runs`,
  );
  assertEquivalentRows(
    [...checkpoint.metrics].sort((left, right) =>
      benchmarkMetricIdentity(left).localeCompare(
        benchmarkMetricIdentity(right),
      ),
    ),
    [...paidMetrics].sort((left, right) =>
      benchmarkMetricIdentity(left).localeCompare(
        benchmarkMetricIdentity(right),
      ),
    ),
    `${input.runId} checkpoint metrics`,
  );
  const policy = loadBenchmarkSelectionPolicy();
  const reproducedSummary = aggregateBenchmarkRows(
    artifacts.runs,
    artifacts.metrics,
    policy,
  );
  assertEquivalentRows(
    artifacts.summary,
    reproducedSummary,
    `${input.runId} summary`,
  );
  assertEquivalentRows(
    artifacts.selections,
    selectBenchmarkModels(reproducedSummary, policy),
    `${input.runId} selection`,
  );
  const repetitions = [
    ...new Set(artifacts.runs.map((row) => row.repetition)),
  ].sort((left, right) => left - right);
  const firstRunMap = buildRunCompatibilityMap(
    artifacts.runs,
    repetitions[0]!,
    artifacts.responseContractHashes,
  );
  const firstMetricMap = buildMetricCompatibilityMap(
    artifacts.metrics,
    repetitions[0]!,
  );
  for (const repetition of repetitions.slice(1)) {
    assertCompatibilityMap(
      buildRunCompatibilityMap(
        artifacts.runs,
        repetition,
        artifacts.responseContractHashes,
      ),
      firstRunMap,
      `${input.runId} repetition ${repetition} run matrix`,
    );
    assertCompatibilityMap(
      buildMetricCompatibilityMap(artifacts.metrics, repetition),
      firstMetricMap,
      `${input.runId} repetition ${repetition} metric matrix`,
    );
  }
  return {
    runId: input.runId,
    applicationCommit: input.applicationCommit,
    repetitions,
    runs: artifacts.runs,
    metrics: artifacts.metrics,
    responseContractHashes: artifacts.responseContractHashes,
  };
}

function remapCompletedBenchmarkSource(
  source: LoadedCompletedBenchmarkSource,
  outputRunId: string,
  firstCanonicalRepetition: number,
) {
  const repetitionMap = new Map(
    source.repetitions.map((repetition, index) => [
      repetition,
      firstCanonicalRepetition + index,
    ]),
  );
  return {
    runs: source.runs.map((row) => ({
      ...row,
      run_id: outputRunId,
      repetition: repetitionMap.get(row.repetition)!,
    })),
    metrics: source.metrics.map((row) => ({
      ...row,
      run_id: outputRunId,
      repetition: repetitionMap.get(row.repetition)!,
    })),
    provenance: {
      run_id: source.runId,
      application_commit: source.applicationCommit,
      source_repetitions: source.repetitions,
      canonical_repetitions: source.repetitions.map(
        (repetition) => repetitionMap.get(repetition)!,
      ),
    },
  };
}

function sortCombinedRows<T extends BenchmarkRunRow | BenchmarkMetricRow>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((left, right) => {
    const leftIdentity =
      'metric_id' in left
        ? benchmarkMetricIdentity(left)
        : benchmarkRunIdentity(left);
    const rightIdentity =
      'metric_id' in right
        ? benchmarkMetricIdentity(right)
        : benchmarkRunIdentity(right);
    return leftIdentity.localeCompare(rightIdentity);
  });
}

function assertCombinationExpectations(
  manifest: CompletedRunCombinationManifest,
  output: PublicBenchmarkExport,
): void {
  const { artifact } = output;
  const paidRuns = artifact.runs.filter(
    (row) => row.executor_type === 'gemini',
  );
  const deterministicRuns = artifact.runs.filter(
    (row) => row.executor_type === 'deterministic',
  );
  const calculatedCost = artifact.runs.reduce(
    (sum, row) => sum + row.calculated_cost_microusd,
    0,
  );
  const invalidRows = artifact.runs.filter(
    (row) => row.error_class === 'contract_invalid',
  );
  const counts = {
    run_rows: artifact.runs.length,
    paid_run_rows: paidRuns.length,
    deterministic_run_rows: deterministicRuns.length,
    metric_rows: artifact.metrics.length,
    summary_rows: artifact.summary.length,
    selection_rows: artifact.selections.length,
    calculated_cost_microusd: calculatedCost,
    contract_invalid_rows: invalidRows.length,
  };
  for (const [key, expected] of Object.entries(manifest.expected)) {
    if (key === 'selections') continue;
    if (counts[key as keyof typeof counts] !== expected) {
      throw new Error(
        `Canonical ${key} mismatch: expected ${expected}, received ${counts[key as keyof typeof counts]}`,
      );
    }
  }
  const selections = Object.fromEntries(
    artifact.selections.map((selection) => [
      selection.feature_id,
      {
        selected_model_id: selection.selected_model_id,
        baseline_fallback: selection.baseline_fallback,
      },
    ]),
  );
  if (
    stableJsonStringify(selections) !==
    stableJsonStringify(manifest.expected.selections)
  ) {
    throw new Error('Canonical selections do not match locked expectations');
  }
}

export async function combineCompletedBenchmarkRuns(input: {
  manifest: CompletedRunCombinationManifest;
  artifactsRoot: string;
}): Promise<PublicBenchmarkExport> {
  const manifest = CompletedRunCombinationManifestSchema.parse(input.manifest);
  assertUniqueValues(
    manifest.sources.map((source) => source.run_id),
    'Source run IDs',
  );
  const sources = await Promise.all(
    manifest.sources.map((source) =>
      loadCompletedBenchmarkSource({
        artifactsRoot: input.artifactsRoot,
        runId: source.run_id,
        applicationCommit: source.application_commit,
      }),
    ),
  );
  const referenceRunMap = buildRunCompatibilityMap(
    sources[0]!.runs,
    sources[0]!.repetitions[0]!,
    sources[0]!.responseContractHashes,
  );
  const referenceMetricMap = buildMetricCompatibilityMap(
    sources[0]!.metrics,
    sources[0]!.repetitions[0]!,
  );
  for (const source of sources.slice(1)) {
    assertCompatibilityMap(
      buildRunCompatibilityMap(
        source.runs,
        source.repetitions[0]!,
        source.responseContractHashes,
      ),
      referenceRunMap,
      `${source.runId} run matrix`,
    );
    assertCompatibilityMap(
      buildMetricCompatibilityMap(source.metrics, source.repetitions[0]!),
      referenceMetricMap,
      `${source.runId} metric matrix`,
    );
  }
  let firstCanonicalRepetition = 1;
  const remapped = sources.map((source) => {
    const result = remapCompletedBenchmarkSource(
      source,
      manifest.output.run_id,
      firstCanonicalRepetition,
    );
    firstCanonicalRepetition += source.repetitions.length;
    return result;
  });
  const runs = sortCombinedRows(remapped.flatMap((source) => source.runs));
  const metrics = sortCombinedRows(
    remapped.flatMap((source) => source.metrics),
  );
  assertUniqueValues(
    runs.map(benchmarkRunIdentity),
    'Canonical run identities',
  );
  assertUniqueValues(
    metrics.map(benchmarkMetricIdentity),
    'Canonical metric identities',
  );
  const policy = loadBenchmarkSelectionPolicy();
  const summary = aggregateBenchmarkRows(runs, metrics, policy);
  const selections = selectBenchmarkModels(summary, policy);
  const calculatedCostMicrousd = runs.reduce(
    (sum, row) => sum + row.calculated_cost_microusd,
    0,
  );
  const paidRuns = runs.filter((row) => row.executor_type === 'gemini');
  const output = createPublicBenchmarkExport({
    metadata: {
      schema_version: 1,
      generator_version: BENCHMARK_GENERATOR_VERSION,
      selection_policy_version: policy.policy_version,
      application_commit: manifest.output.application_commit,
      generated_at: manifest.output.generated_at,
      run_id: manifest.output.run_id,
      repetitions: firstCanonicalRepetition - 1,
      concurrency: manifest.output.concurrency,
      max_cost_microusd: manifest.output.max_cost_microusd,
      estimated_cost_microusd: manifest.output.estimated_cost_microusd,
      calculated_cost_microusd: calculatedCostMicrousd,
      scheduled_call_count: paidRuns.length,
      completed_call_count: paidRuns.length,
      failure_count: paidRuns.filter((row) => row.status !== 'success').length,
      models: BENCHMARK_MODEL_IDS.filter((modelId) =>
        paidRuns.some((row) => row.model_id === modelId),
      ),
      sdk_version: '2.13.0',
      suite_versions: [...new Set(runs.map((row) => row.suite_version))].sort(),
      dataset_versions: [
        ...new Set(runs.map((row) => row.dataset_version)),
      ].sort(),
      source_runs: remapped.map((source) => source.provenance),
    },
    runs,
    metrics,
    summary,
    selections,
    limitations: BENCHMARK_PUBLIC_LIMITATIONS,
  });
  assertCombinationExpectations(manifest, output);
  return output;
}
