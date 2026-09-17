import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AIProvider,
  type AIMessage,
  type AIResponse,
  type CompletionConfig,
  type ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import {
  aggregateBenchmarkRows,
  calculateBenchmarkStatistics,
} from '../../benchmarks/ai-models/aggregation';
import {
  writePrivateBenchmarkArtifacts,
  writePublicBenchmarkArtifacts,
} from '../../benchmarks/ai-models/artifacts';
import {
  estimateCompleteBenchmarkMatrix,
  runCompleteBenchmarkMatrix,
} from '../../benchmarks/ai-models/benchmark-runner';
import {
  BenchmarkCapturingProvider,
  BenchmarkReplayProvider,
  executeBenchmarkMatrix,
} from '../../benchmarks/ai-models/checkpoint-runner';
import {
  combineCompletedBenchmarkRuns,
  type CompletedRunCombinationManifest,
} from '../../benchmarks/ai-models/completed-run-combination';
import { createBenchmarkMatrixPlan } from '../../benchmarks/ai-models/matrix-plan';
import {
  assertPublicBenchmarkSafe,
  reproducePublicDigest,
} from '../../benchmarks/ai-models/public-export';
import {
  BENCHMARK_FEATURE_IDS,
  BenchmarkSelectionPolicySchema,
  loadBenchmarkSelectionPolicy,
} from '../../benchmarks/ai-models/selection-policy';
import { selectBenchmarkModels } from '../../benchmarks/ai-models/selection';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  BenchmarkSummaryRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
} from '../../benchmarks/ai-models/schemas';
import {
  assertCompleteBenchmarkRegistry,
  loadBenchmarkWorkloadRegistry,
} from '../../benchmarks/ai-models/workload-registry';
import { ICON_METADATA_MAX_OUTPUT_TOKENS } from '../../services/icon-metadata.core';
import { THEME_COLORS_MAX_OUTPUT_TOKENS } from '../../services/theme-colors.core';
import { parseBenchmarkCliArguments } from '../../../../../scripts/testing/ai-model-benchmarks/run';
import { parseCombinationCliArguments } from '../../../../../scripts/testing/ai-model-benchmarks/combine';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'ai-model-benchmark-'));
  temporaryDirectories.push(directory);
  return directory;
}

class MatrixFakeProvider extends AIProvider {
  readonly providerId = 'gemini';
  calls: CompletionConfig[] = [];

  getModelForLevel(_level: ReasoningLevel): string {
    return 'gemini-3.5-flash';
  }

  async getCompletion(
    _messages: AIMessage[],
    level: ReasoningLevel,
    config?: CompletionConfig,
  ): Promise<AIResponse> {
    if (!config?.model) throw new Error('Expected explicit model');
    this.calls.push(config);
    return {
      content: '{}',
      tokens: { prompt: 100, completion: 20, thinking: 10, total: 130 },
      provider: 'gemini',
      model: config.model,
      finishReason: 'STOP',
      requestMetadata: resolveGeminiRequestMetadata(
        config.model,
        level,
        config.thinkingBudget,
      ),
    };
  }
}

class ExpensiveMatrixFakeProvider extends MatrixFakeProvider {
  override async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel,
    config?: CompletionConfig,
  ): Promise<AIResponse> {
    const response = await super.getCompletion(messages, level, config);
    return {
      ...response,
      tokens: {
        prompt: 10_000_000,
        completion: 10_000_000,
        thinking: 0,
        total: 20_000_000,
      },
    };
  }
}

function createSummaryRows(input: {
  modelId: 'gemini-3.5-flash' | 'gemini-3.6-flash' | 'gemini-3.5-flash-lite';
  quality: number;
  cost: number;
  latency: number;
  critical?: number;
}) {
  const values = {
    quality_score: input.quality,
    failure_rate: 0,
    calculated_cost_microusd: input.cost,
    latency_ms: input.latency,
    critical_invariant_pass: input.critical ?? 1,
    contract_validity: 1,
  };
  return Object.entries(values).map(([metricId, mean]) =>
    BenchmarkSummaryRowSchema.parse({
      suite_version: '1.0.0',
      dataset_version: '1.0.0',
      run_id: 'selection-test',
      feature_id: 'budget-create',
      benchmark_id: 'budget-planning-objective-facts',
      model_id: input.modelId,
      metric_id: metricId,
      metric_unit: metricId.includes('latency') ? 'milliseconds' : 'ratio',
      sample_count: 2,
      mean,
      median: mean,
      standard_deviation: 0,
      p95: mean,
      minimum: mean,
      maximum: mean,
      pass_rate: 1,
      threshold: null,
      eligible: true,
    }),
  );
}

function createCombinationRun(
  runId: string,
  status: 'success' | 'invalid' = 'success',
  schemaHash = 'b'.repeat(64),
): BenchmarkRunRow {
  return BenchmarkRunRowSchema.parse({
    suite_version: 'test-suite-v1',
    dataset_version: 'test-dataset-v1',
    run_id: runId,
    feature_id: 'budget-create',
    benchmark_id: 'combination-test',
    case_id: 'synthetic-case',
    repetition: 1,
    model_id: 'gemini-3.5-flash',
    executor_type: 'gemini',
    provider_id: 'gemini',
    sdk_version: '2.13.0',
    semantic_reasoning_level: 'high',
    effective_thinking_setting: 'budget:8192',
    sampling_settings_present: true,
    prompt_hash: 'a'.repeat(64),
    schema_hash: schemaHash,
    fixture_provenance: 'synthetic',
    status,
    quality_score: status === 'success' ? 1 : 0,
    contract_valid: status === 'success',
    passed: status === 'success',
    latency_ms: 10,
    input_tokens: 10,
    output_tokens: 5,
    thinking_tokens: 1,
    calculated_cost_microusd: 10,
    finish_reason: 'STOP',
    error_class: status === 'success' ? 'none' : 'contract_invalid',
  });
}

function createCombinationMetric(run: BenchmarkRunRow): BenchmarkMetricRow {
  return BenchmarkMetricRowSchema.parse({
    suite_version: run.suite_version,
    dataset_version: run.dataset_version,
    run_id: run.run_id,
    feature_id: run.feature_id,
    benchmark_id: run.benchmark_id,
    case_id: run.case_id,
    repetition: run.repetition,
    model_id: run.model_id,
    metric_id: 'expected_fact_accuracy',
    metric_unit: 'ratio',
    value: run.status === 'success' ? 1 : 0,
    threshold: 1,
    passed: run.status === 'success',
    critical: true,
  });
}

async function writeCompletedTestRun(
  root: string,
  runId: string,
  options: {
    status?: 'success' | 'invalid';
    schemaHash?: string;
    repetitions?: number[];
    artifactRunId?: string;
    checkpointRunId?: string;
    auditJobKey?: string;
    checkpointLatencyOffset?: number;
    orphanMetric?: boolean;
  } = {},
): Promise<void> {
  const artifactRunId = options.artifactRunId ?? runId;
  const repetitions = options.repetitions ?? [1];
  const runs = repetitions.map((repetition) => ({
    ...createCombinationRun(artifactRunId, options.status, options.schemaHash),
    repetition,
  }));
  const metrics = runs.map((run, index) => {
    const metric = createCombinationMetric(run);
    return options.orphanMetric && index === 0
      ? { ...metric, case_id: 'orphan-case' }
      : metric;
  });
  const policy = loadBenchmarkSelectionPolicy();
  const summary = aggregateBenchmarkRows(runs, metrics, policy);
  const selections = selectBenchmarkModels(summary, policy);
  const directory = join(root, runId);
  await writePrivateBenchmarkArtifacts({
    directory,
    runs,
    metrics,
    summary,
    selections,
  });
  const jobKeys = runs.map((run) =>
    [
      run.feature_id,
      run.benchmark_id,
      run.case_id,
      run.repetition,
      run.model_id,
    ].join('\u0000'),
  );
  if (options.auditJobKey !== undefined) {
    jobKeys.splice(0, jobKeys.length, options.auditJobKey);
  }
  const checkpointRuns = runs.map((run, index) =>
    options.checkpointLatencyOffset !== undefined && index === 0
      ? { ...run, latency_ms: run.latency_ms + options.checkpointLatencyOffset }
      : run,
  );
  const responses = jobKeys.map((jobKey) =>
    JSON.stringify({
      job_key: jobKey,
      messages: [{ role: 'user', content: 'synthetic benchmark' }],
      config: {
        model: 'gemini-3.5-flash',
        temperature: 0,
        thinking_budget: 8192,
        max_output_tokens: null,
        response_schema: { type: 'object' },
        retry_transient_errors: false,
      },
      response: null,
    }),
  );
  await Promise.all([
    writeFile(
      join(directory, 'checkpoint.json'),
      `${JSON.stringify({
        version: 1,
        run_id: options.checkpointRunId ?? runId,
        started_job_keys: jobKeys,
        completed_job_keys: jobKeys,
        runs: checkpointRuns,
        metrics,
      })}\n`,
    ),
    writeFile(
      join(directory, 'responses.jsonl'),
      responses.length > 0 ? `${responses.join('\n')}\n` : '',
    ),
  ]);
}

function baselineSelectionExpectations() {
  return Object.fromEntries(
    BENCHMARK_FEATURE_IDS.map((featureId) => [
      featureId,
      {
        selected_model_id: 'gemini-3.5-flash' as const,
        baseline_fallback: true,
      },
    ]),
  ) as CompletedRunCombinationManifest['expected']['selections'];
}

function createCombinationManifest(): CompletedRunCombinationManifest {
  return {
    version: 1,
    output: {
      run_id: 'combined-test',
      application_commit: 'c'.repeat(40),
      generated_at: '2026-07-22T12:00:00.000Z',
      concurrency: 1,
      max_cost_microusd: 100,
      estimated_cost_microusd: 100,
    },
    sources: [
      { run_id: 'source-one', application_commit: 'a'.repeat(40) },
      { run_id: 'source-two', application_commit: 'b'.repeat(40) },
    ],
    expected: {
      run_rows: 2,
      paid_run_rows: 2,
      deterministic_run_rows: 0,
      metric_rows: 2,
      summary_rows: 10,
      selection_rows: 11,
      calculated_cost_microusd: 20,
      contract_invalid_rows: 1,
      selections: baselineSelectionExpectations(),
    },
  };
}

describe('AI benchmark CLI and matrix planning', () => {
  it('requires explicit bounded live options and parses stable filters', () => {
    expect(() => parseBenchmarkCliArguments([])).toThrow('exactly one');
    expect(() =>
      parseBenchmarkCliArguments([
        '--live',
        '--run-id=safe-run',
        '--max-cost-usd=11.35',
      ]),
    ).toThrow('cannot exceed');
    expect(
      parseBenchmarkCliArguments([
        '--live',
        '--run-id=safe-run',
        '--max-cost-usd=11.34',
        '--concurrency=2',
      ]).maxCostUsd,
    ).toBe(11.34);
    expect(
      parseBenchmarkCliArguments([
        '--dry-run',
        '--repetitions=1',
        '--feature=receipt-parse,transaction-match-deterministic',
        '--model=gemini-3.6-flash',
        '--case=diner-simple',
      ]).filters,
    ).toEqual({
      featureIds: new Set(['receipt-parse', 'transaction-match-deterministic']),
      modelIds: new Set(['gemini-3.6-flash']),
      caseIds: new Set(['diner-simple']),
    });
  });

  it('plans every registered workload and labels deterministic cases non-paid', async () => {
    const estimate = await estimateCompleteBenchmarkMatrix({ repetitions: 1 });
    // 54 paid cases across 4 models. Theme colors contributes 4 of those
    // cases; recipe photo review contributes 12; the multi-file budget-create
    // case and the gemini-3.1-pro-preview candidate landed 2026-08-05; the 6
    // receipt-budget-build placement cases landed with sync v2 slice S2; the 4
    // receipt-front-of-package package fronts landed with barcode identity C.1.
    expect(estimate.paidCallCount).toBe(216);
    expect(estimate.deterministicCaseCount).toBe(2);
    expect(estimate.featureIds).toContain('transaction-match-deterministic');
    // 11 AI features plus the deterministic one.
    expect(estimate.featureIds).toHaveLength(12);
    expect(estimate.estimatedCostMicrousd).toBeGreaterThan(0);
  });

  it('filters deterministic cases and rejects empty filters', async () => {
    const filters = {
      featureIds: new Set(['transaction-match-deterministic'] as const),
      caseIds: new Set(['ambiguous-merchant-abstention']),
    };
    await expect(
      estimateCompleteBenchmarkMatrix({ repetitions: 1, filters }),
    ).resolves.toMatchObject({ paidCallCount: 0, deterministicCaseCount: 1 });
    filters.caseIds = new Set(['absent-case']);
    await expect(
      estimateCompleteBenchmarkMatrix({ repetitions: 1, filters }),
    ).rejects.toThrow('empty matrix');
  });

  it('rejects invalid repetitions, incomplete registries, and malformed content', async () => {
    const policy = loadBenchmarkSelectionPolicy();
    expect(() =>
      createBenchmarkMatrixPlan({ contracts: [], repetitions: 0, policy }),
    ).toThrow('Repetitions must be');
    const registry = await loadBenchmarkWorkloadRegistry(
      new Set(['product-flow-map']),
    );
    expect(() => assertCompleteBenchmarkRegistry(registry.contracts)).toThrow(
      'registry is incomplete',
    );
    expect(registry.contracts[0]!.scoreContent('not-json')).toMatchObject({
      contractValid: false,
    });
    const incompletePolicy = {
      ...policy,
      features: { ...policy.features, 'budget-create': undefined },
    };
    expect(
      BenchmarkSelectionPolicySchema.safeParse(incompletePolicy).success,
    ).toBe(false);
  });

  it('rejects a complete schedule above its cap before provider execution', async () => {
    const registry = await loadBenchmarkWorkloadRegistry(
      new Set(['product-flow-map']),
    );
    const policy = loadBenchmarkSelectionPolicy();
    const plan = createBenchmarkMatrixPlan({
      contracts: registry.contracts.slice(0, 1),
      repetitions: 1,
      policy,
      modelIds: new Set(['gemini-3.5-flash']),
    });
    const provider = new MatrixFakeProvider();
    await expect(
      executeBenchmarkMatrix({
        plan,
        provider,
        runId: 'cap-test',
        artifactDirectory: await createTemporaryDirectory(),
        concurrency: 1,
        maxCostMicrousd: plan.estimatedCostMicrousd - 1,
        resume: false,
      }),
    ).rejects.toThrow('exceeds cap');
    expect(provider.calls).toHaveLength(0);
  });

  it('delegates provider model resolution through capture and replay wrappers', async () => {
    const registry = await loadBenchmarkWorkloadRegistry(
      new Set(['product-flow-map']),
    );
    const plan = createBenchmarkMatrixPlan({
      contracts: registry.contracts.slice(0, 1),
      repetitions: 1,
      policy: loadBenchmarkSelectionPolicy(),
    });
    const provider = new MatrixFakeProvider();
    expect(
      new BenchmarkCapturingProvider(provider, plan.jobs[0]!).getModelForLevel(
        'high',
      ),
    ).toBe('gemini-3.5-flash');
    expect(new BenchmarkReplayProvider(provider).getModelForLevel('low')).toBe(
      'gemini-3.5-flash',
    );
  });
});

describe('offline completed-run combination', () => {
  it('accepts only the optional manifest argument without loading live options', () => {
    expect(parseCombinationCliArguments([])).toEndWith(
      'canonical-three-run.v1.json',
    );
    expect(
      parseCombinationCliArguments(['--manifest=fixtures/combine.json']),
    ).toEndWith('fixtures/combine.json');
    expect(() => parseCombinationCliArguments(['--live'])).toThrow(
      'accepts only',
    );
    expect(() => parseCombinationCliArguments(['--manifest='])).toThrow(
      'requires a path',
    );
  });

  it('combines completed compatible runs with collision-free provenance and retained invalid rows', async () => {
    const root = await createTemporaryDirectory();
    await writeCompletedTestRun(root, 'source-one', {
      repetitions: [4, 7],
    });
    await writeCompletedTestRun(root, 'source-two', { status: 'invalid' });
    const manifest = createCombinationManifest();
    manifest.expected.run_rows = 3;
    manifest.expected.paid_run_rows = 3;
    manifest.expected.metric_rows = 3;
    manifest.expected.calculated_cost_microusd = 30;
    const output = await combineCompletedBenchmarkRuns({
      manifest,
      artifactsRoot: root,
    });
    expect(output.artifact.runs.map((row) => row.repetition)).toEqual([
      1, 2, 3,
    ]);
    expect(
      output.artifact.runs.every((row) => row.run_id === 'combined-test'),
    ).toBe(true);
    expect(
      output.artifact.runs.filter((row) => row.status === 'invalid'),
    ).toHaveLength(1);
    expect(output.artifact.metadata.source_runs).toEqual([
      {
        run_id: 'source-one',
        application_commit: 'a'.repeat(40),
        source_repetitions: [4, 7],
        canonical_repetitions: [1, 2],
      },
      {
        run_id: 'source-two',
        application_commit: 'b'.repeat(40),
        source_repetitions: [1],
        canonical_repetitions: [3],
      },
    ]);
    expect(reproducePublicDigest(output.artifact)).toBe(
      output.artifact.content_digest,
    );
    expect(output.runsCsv.split('\r\n')).toHaveLength(5);
    expect(output.metricsCsv.split('\r\n')).toHaveLength(5);
    const publicDirectory = join(root, 'public');
    await writePublicBenchmarkArtifacts(publicDirectory, output);
    const publicJson = JSON.parse(
      await readFile(join(publicDirectory, 'latest.json'), 'utf8'),
    );
    expect(publicJson.content_digest).toBe(output.artifact.content_digest);
    expect(
      await readFile(join(publicDirectory, 'latest-summary.csv'), 'utf8'),
    ).toBe(output.summaryCsv);
  });

  it('rejects duplicate, missing, partial, and incompatible source inputs', async () => {
    const duplicateManifest = createCombinationManifest();
    duplicateManifest.sources[1] = duplicateManifest.sources[0]!;
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: duplicateManifest,
        artifactsRoot: await createTemporaryDirectory(),
      }),
    ).rejects.toThrow('Source run IDs must be unique');

    const missingRoot = await createTemporaryDirectory();
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: missingRoot,
      }),
    ).rejects.toThrow();

    const partialRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(partialRoot, 'source-one');
    await writeCompletedTestRun(partialRoot, 'source-two', {
      status: 'invalid',
    });
    const checkpointPath = join(partialRoot, 'source-two', 'checkpoint.json');
    const checkpoint = JSON.parse(await readFile(checkpointPath, 'utf8'));
    checkpoint.completed_job_keys = [];
    await writeFile(checkpointPath, JSON.stringify(checkpoint));
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: partialRoot,
      }),
    ).rejects.toThrow('partial or has mismatched audit rows');

    const incompatibleRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(incompatibleRoot, 'source-one');
    await writeCompletedTestRun(incompatibleRoot, 'source-two', {
      status: 'invalid',
      schemaHash: 'd'.repeat(64),
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: incompatibleRoot,
      }),
    ).rejects.toThrow('incompatible with the canonical matrix');
  });

  it('rejects duplicate row identities and non-reproducible private CSV', async () => {
    const duplicateRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(duplicateRoot, 'source-one');
    await writeCompletedTestRun(duplicateRoot, 'source-two', {
      status: 'invalid',
    });
    const runsPath = join(duplicateRoot, 'source-one', 'runs.json');
    const runs = JSON.parse(await readFile(runsPath, 'utf8'));
    runs.push(runs[0]);
    await writeFile(runsPath, JSON.stringify(runs));
    const runsCsvPath = join(duplicateRoot, 'source-one', 'runs.csv');
    const runsCsv = await readFile(runsCsvPath, 'utf8');
    await writeFile(runsCsvPath, `${runsCsv}${runsCsv.split('\r\n')[1]}\r\n`);
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: duplicateRoot,
      }),
    ).rejects.toThrow('run identities must be unique');

    const csvRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(csvRoot, 'source-one');
    await writeCompletedTestRun(csvRoot, 'source-two', { status: 'invalid' });
    await writeFile(join(csvRoot, 'source-one', 'runs.csv'), 'stale\r\n');
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: csvRoot,
      }),
    ).rejects.toThrow('CSV does not reproduce');
  });

  it('rejects mismatched source identities, orphan metrics, and inconsistent call audits', async () => {
    const checkpointRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(checkpointRoot, 'source-one', {
      checkpointRunId: 'wrong-checkpoint-run',
    });
    await writeCompletedTestRun(checkpointRoot, 'source-two', {
      status: 'invalid',
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: checkpointRoot,
      }),
    ).rejects.toThrow('Checkpoint run ID mismatch');

    const artifactRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(artifactRoot, 'source-one', {
      artifactRunId: 'wrong-artifact-run',
    });
    await writeCompletedTestRun(artifactRoot, 'source-two', {
      status: 'invalid',
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: artifactRoot,
      }),
    ).rejects.toThrow('Private artifact run ID mismatch');

    const orphanRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(orphanRoot, 'source-one', {
      orphanMetric: true,
    });
    await writeCompletedTestRun(orphanRoot, 'source-two', {
      status: 'invalid',
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: orphanRoot,
      }),
    ).rejects.toThrow('contains an orphan metric row');

    const auditRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(auditRoot, 'source-one', {
      auditJobKey: 'wrong-audit-key',
    });
    await writeCompletedTestRun(auditRoot, 'source-two', {
      status: 'invalid',
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: auditRoot,
      }),
    ).rejects.toThrow('completed-call count is inconsistent');
  });

  it('rejects checkpoint, count, and selection drift', async () => {
    const checkpointRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(checkpointRoot, 'source-one', {
      checkpointLatencyOffset: 1,
    });
    await writeCompletedTestRun(checkpointRoot, 'source-two', {
      status: 'invalid',
    });
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: createCombinationManifest(),
        artifactsRoot: checkpointRoot,
      }),
    ).rejects.toThrow('checkpoint runs does not reproduce');

    const validRoot = await createTemporaryDirectory();
    await writeCompletedTestRun(validRoot, 'source-one');
    await writeCompletedTestRun(validRoot, 'source-two', {
      status: 'invalid',
    });
    const countManifest = createCombinationManifest();
    countManifest.expected.run_rows = 3;
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: countManifest,
        artifactsRoot: validRoot,
      }),
    ).rejects.toThrow('Canonical run_rows mismatch');

    const selectionManifest = createCombinationManifest();
    selectionManifest.expected.selections['budget-create'] = {
      selected_model_id: 'gemini-3.5-flash-lite',
      baseline_fallback: false,
    };
    await expect(
      combineCompletedBenchmarkRuns({
        manifest: selectionManifest,
        artifactsRoot: validRoot,
      }),
    ).rejects.toThrow('Canonical selections do not match');
  });
});

describe('AI benchmark statistics and deterministic selection', () => {
  it('calculates population statistics and nearest-rank p95', () => {
    expect(calculateBenchmarkStatistics([1, 2, 3, 4])).toEqual({
      mean: 2.5,
      median: 2.5,
      standardDeviation: 1.11803398875,
      p95: 4,
      minimum: 1,
      maximum: 4,
    });
  });

  it('chooses cost then latency within the margin and rejects critical failure', () => {
    const policy = loadBenchmarkSelectionPolicy();
    const summaries = [
      ...createSummaryRows({
        modelId: 'gemini-3.5-flash',
        quality: 0.95,
        cost: 100,
        latency: 100,
      }),
      ...createSummaryRows({
        modelId: 'gemini-3.6-flash',
        quality: 0.94,
        cost: 50,
        latency: 200,
      }),
      ...createSummaryRows({
        modelId: 'gemini-3.5-flash-lite',
        quality: 0.93,
        cost: 50,
        latency: 150,
      }),
    ];
    const selected = selectBenchmarkModels(summaries, policy)[0];
    expect(selected.selected_model_id).toBe('gemini-3.5-flash-lite');
    const criticalFailure = summaries.map((row) =>
      row.model_id === 'gemini-3.5-flash-lite' &&
      row.metric_id === 'critical_invariant_pass'
        ? { ...row, mean: 0 }
        : row,
    );
    expect(
      selectBenchmarkModels(criticalFailure, policy)[0].selected_model_id,
    ).toBe('gemini-3.6-flash');
  });

  it('uses stable model ID as the final selection tie-breaker', () => {
    const summaries = [
      ...createSummaryRows({
        modelId: 'gemini-3.5-flash',
        quality: 0.95,
        cost: 50,
        latency: 100,
      }),
      ...createSummaryRows({
        modelId: 'gemini-3.6-flash',
        quality: 0.95,
        cost: 50,
        latency: 100,
      }),
      ...createSummaryRows({
        modelId: 'gemini-3.5-flash-lite',
        quality: 0.95,
        cost: 50,
        latency: 100,
      }),
    ];
    expect(
      selectBenchmarkModels(summaries, loadBenchmarkSelectionPolicy())[0]
        .selected_model_id,
    ).toBe('gemini-3.5-flash');
  });

  it('falls back to the baseline when no model qualifies', () => {
    const selections = selectBenchmarkModels(
      [],
      loadBenchmarkSelectionPolicy(),
    );
    expect(selections.every((selection) => selection.baseline_fallback)).toBe(
      true,
    );
    expect(
      selections.every(
        (selection) => selection.selected_model_id === 'gemini-3.5-flash',
      ),
    ).toBe(true);
    expect(
      selections.every((selection) =>
        selection.explanation.includes('no candidate model'),
      ),
    ).toBe(true);
  });

  it('explains baseline fallback when only the baseline qualifies', () => {
    const summaries = createSummaryRows({
      modelId: 'gemini-3.5-flash',
      quality: 0.95,
      cost: 100,
      latency: 100,
    });
    const selection = selectBenchmarkModels(
      summaries,
      loadBenchmarkSelectionPolicy(),
    )[0];
    expect(selection.baseline_fallback).toBe(true);
    expect(selection.explanation).toContain('no candidate model');
  });
});

describe('private/public artifact integration', () => {
  it('rejects non-tabular private CSV values', async () => {
    await expect(
      writePrivateBenchmarkArtifacts({
        directory: await createTemporaryDirectory(),
        runs: [{ nested: {} } as never],
        metrics: [],
        summary: [],
        selections: [],
      }),
    ).rejects.toThrow('Non-tabular benchmark value');
  });

  it('returns a resumable incomplete result when actual spend reaches the cap', async () => {
    const root = await createTemporaryDirectory();
    const filters = {
      featureIds: new Set(['product-flow-map'] as const),
      modelIds: new Set(['gemini-3.5-flash', 'gemini-3.8-flash'] as const),
      caseIds: new Set(['expense-flow-placement']),
    };
    const estimate = await estimateCompleteBenchmarkMatrix({
      repetitions: 1,
      filters,
    });
    const result = await runCompleteBenchmarkMatrix({
      provider: new ExpensiveMatrixFakeProvider(),
      runId: 'cap-stop-test',
      privateDirectory: join(root, 'private'),
      publicDirectory: join(root, 'public'),
      applicationCommit: 'c'.repeat(40),
      generatedAt: '2026-07-22T12:00:00.000Z',
      repetitions: 1,
      concurrency: 1,
      maxCostMicrousd: estimate.estimatedCostMicrousd,
      resume: false,
      filters,
    });
    expect(result).toMatchObject({
      output: null,
      complete: false,
      completedCallCount: 1,
      scheduledCallCount: 2,
    });
  });

  it('never writes the public artifact from a filtered run', async () => {
    // A filtered `--feature=` live run once clobbered the accepted 11-feature
    // artifact with a one-feature export. Filtered evidence reaches the public
    // artifact only through the offline splice.
    const root = await createTemporaryDirectory();
    const filters = {
      featureIds: new Set(['product-flow-map'] as const),
      modelIds: new Set(['gemini-3.5-flash'] as const),
      caseIds: new Set(['expense-flow-placement'] as const),
    };
    const estimate = await estimateCompleteBenchmarkMatrix({
      repetitions: 1,
      filters,
    });
    const result = await runCompleteBenchmarkMatrix({
      provider: new MatrixFakeProvider(),
      runId: 'filtered-public-guard',
      privateDirectory: join(root, 'private'),
      publicDirectory: join(root, 'public'),
      applicationCommit: 'e'.repeat(40),
      generatedAt: '2026-07-23T12:00:00.000Z',
      repetitions: 1,
      concurrency: 1,
      maxCostMicrousd: estimate.estimatedCostMicrousd,
      resume: false,
      filters,
    });
    expect(result.complete).toBe(true);
    expect(result.output).not.toBeNull();
    expect(result.publicArtifactWritten).toBe(false);
    expect(await Bun.file(join(root, 'public/latest.json')).exists()).toBe(
      false,
    );
    expect(await Bun.file(join(root, 'private/runs.json')).exists()).toBe(true);
  });

  it('rejects an empty live matrix before provider execution', async () => {
    const root = await createTemporaryDirectory();
    const provider = new MatrixFakeProvider();
    await expect(
      runCompleteBenchmarkMatrix({
        provider,
        runId: 'empty-live-test',
        privateDirectory: join(root, 'private'),
        publicDirectory: join(root, 'public'),
        applicationCommit: 'd'.repeat(40),
        generatedAt: '2026-07-22T12:00:00.000Z',
        repetitions: 1,
        concurrency: 1,
        maxCostMicrousd: 1,
        resume: false,
        filters: {
          featureIds: new Set(['transaction-match-deterministic']),
          caseIds: new Set(['absent-case']),
        },
      }),
    ).rejects.toThrow('empty matrix');
    expect(provider.calls).toHaveLength(0);
  });

  it('runs the complete fake matrix and reproduces sanitized selections and digest', async () => {
    const root = await createTemporaryDirectory();
    const provider = new MatrixFakeProvider();
    const estimate = await estimateCompleteBenchmarkMatrix({ repetitions: 1 });
    const result = await runCompleteBenchmarkMatrix({
      provider,
      runId: 'fake-complete-matrix',
      privateDirectory: join(root, 'private'),
      publicDirectory: join(root, 'public'),
      applicationCommit: 'a'.repeat(40),
      generatedAt: '2026-07-22T12:00:00.000Z',
      repetitions: 1,
      concurrency: 2,
      maxCostMicrousd: estimate.estimatedCostMicrousd,
      resume: false,
    });
    expect(result.complete).toBe(true);
    expect(result.publicArtifactWritten).toBe(true);
    expect(result.completedCallCount).toBe(216);
    expect(provider.calls).toHaveLength(216);
    expect(
      provider.calls.every((call) => call.retryTransientErrors === false),
    ).toBe(true);
    expect(result.output?.artifact.runs).toHaveLength(218);
    expect(
      result.output?.artifact.runs.filter(
        (run) => run.executor_type === 'deterministic',
      ),
    ).toHaveLength(2);
    expect(
      result.output?.artifact.runs.every((run) =>
        run.case_id.startsWith('case-'),
      ),
    ).toBe(true);
    expect(reproducePublicDigest(result.output!.artifact)).toBe(
      result.output!.artifact.content_digest,
    );
    expect(result.output!.artifact.selections).toEqual(
      selectBenchmarkModels(
        result.output!.artifact.summary,
        loadBenchmarkSelectionPolicy(),
      ),
    );
    const responseLines = (
      await readFile(join(root, 'private/responses.jsonl'), 'utf8')
    )
      .split('\n')
      .filter(Boolean);
    expect(responseLines).toHaveLength(216);
    const responseAudits = responseLines.map(
      (line) =>
        JSON.parse(line) as {
          config: { max_output_tokens: number | null };
        },
    );
    expect(
      responseAudits.some(
        (audit) =>
          audit.config.max_output_tokens === THEME_COLORS_MAX_OUTPUT_TOKENS,
      ),
    ).toBe(true);
    expect(
      responseAudits.some(
        (audit) =>
          audit.config.max_output_tokens === ICON_METADATA_MAX_OUTPUT_TOKENS,
      ),
    ).toBe(true);
    expect(
      responseAudits.some((audit) => audit.config.max_output_tokens === null),
    ).toBe(true);
    expect(
      await readFile(join(root, 'public/latest-runs.csv'), 'utf8'),
    ).toContain('\r\n');
    expect(
      await readFile(join(root, 'public/latest-metrics.csv'), 'utf8'),
    ).toContain('\r\n');
    const ignoreFile = await readFile(
      new URL('../../../../../.gitignore', import.meta.url),
      'utf8',
    );
    expect(ignoreFile).toContain('/artifacts/ai-model-benchmarks/');
  }, 120_000);

  it('resumes started work from its audit response without another provider call', async () => {
    const root = await createTemporaryDirectory();
    const provider = new MatrixFakeProvider();
    const filters = {
      featureIds: new Set(['product-flow-map'] as const),
      modelIds: new Set(['gemini-3.5-flash'] as const),
      caseIds: new Set(['expense-flow-placement'] as const),
    };
    const estimate = await estimateCompleteBenchmarkMatrix({
      repetitions: 1,
      filters,
    });
    const options = {
      provider,
      runId: 'resume-test',
      privateDirectory: join(root, 'private'),
      publicDirectory: join(root, 'public'),
      applicationCommit: 'b'.repeat(40),
      generatedAt: '2026-07-22T12:00:00.000Z',
      repetitions: 1,
      concurrency: 1,
      maxCostMicrousd: estimate.estimatedCostMicrousd,
      filters,
    };
    const first = await runCompleteBenchmarkMatrix({
      ...options,
      resume: false,
    });
    expect(first.complete).toBe(true);
    expect(provider.calls).toHaveLength(1);
    const checkpointPath = join(root, 'private/checkpoint.json');
    const checkpoint = JSON.parse(await readFile(checkpointPath, 'utf8'));
    checkpoint.completed_job_keys = [];
    checkpoint.runs = [];
    checkpoint.metrics = [];
    await writeFile(checkpointPath, JSON.stringify(checkpoint));
    const resumed = await runCompleteBenchmarkMatrix({
      ...options,
      resume: true,
    });
    expect(resumed.complete).toBe(true);
    expect(provider.calls).toHaveLength(1);
  });

  it('rejects forbidden private fields, customer content, secrets, and local paths', () => {
    expect(() => assertPublicBenchmarkSafe({ prompt: 'raw' })).toThrow(
      'forbidden field',
    );
    expect(() => assertPublicBenchmarkSafe({ merchant: 'private' })).toThrow(
      'forbidden field',
    );
    expect(() =>
      assertPublicBenchmarkSafe({ value: '/Users/private/file' }),
    ).toThrow('local path or secret');
    expect(() =>
      assertPublicBenchmarkSafe({ value: 'GEMINI_API_KEY=not-public' }),
    ).toThrow('local path or secret');
  });

  it('aggregates interrupted and malformed outcomes rather than dropping them', () => {
    const policy = loadBenchmarkSelectionPolicy();
    const run = {
      suite_version: '1',
      dataset_version: '1',
      run_id: 'partial',
      feature_id: 'budget-create',
      benchmark_id: 'budget',
      case_id: 'case',
      repetition: 1,
      model_id: 'gemini-3.5-flash' as const,
      executor_type: 'gemini' as const,
      provider_id: 'gemini',
      sdk_version: '2.13.0',
      semantic_reasoning_level: 'high' as const,
      effective_thinking_setting: 'budget:1',
      sampling_settings_present: true,
      prompt_hash: 'a'.repeat(64),
      schema_hash: 'b'.repeat(64),
      fixture_provenance: 'synthetic' as const,
      status: 'failed' as const,
      quality_score: 0,
      contract_valid: false,
      passed: false,
      latency_ms: 1,
      input_tokens: 0,
      output_tokens: 0,
      thinking_tokens: 0,
      calculated_cost_microusd: 0,
      finish_reason: null,
      error_class: 'unknown' as const,
    };
    const summary = aggregateBenchmarkRows([run], [], policy);
    expect(summary.find((row) => row.metric_id === 'failure_rate')?.mean).toBe(
      1,
    );
    expect(
      summary.find((row) => row.metric_id === 'contract_validity')?.mean,
    ).toBe(0);
  });
});
