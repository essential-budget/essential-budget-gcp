#!/usr/bin/env bun

import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { config as loadEnvironment } from 'dotenv';
import { GeminiProvider } from '../../../apps/backend/src/lib/ai-providers/gemini.provider';
import {
  estimateCompleteBenchmarkMatrix,
  runCompleteBenchmarkMatrix,
  type BenchmarkRunFilters,
} from '../../../apps/backend/src/benchmarks/ai-models/benchmark-runner';
import {
  assertLiveBenchmarkAllowed,
  toCostMicrousd,
} from '../../../apps/backend/src/benchmarks/ai-models/live-guard';
import {
  BenchmarkModelIdSchema,
  type BenchmarkModelId,
} from '../../../apps/backend/src/benchmarks/ai-models/model-matrix';
import {
  BenchmarkFeatureIdSchema,
  type BenchmarkFeatureId,
} from '../../../apps/backend/src/benchmarks/ai-models/selection-policy';
import { DETERMINISTIC_FEATURE_ID } from '../../../apps/backend/src/benchmarks/ai-models/workload-registry';

const REPOSITORY_ROOT = resolve(import.meta.dir, '../../..');
const LIVE_COST_LIMIT_USD = 11.34;
const LIVE_CONCURRENCY_LIMIT = 2;

export interface BenchmarkCliArguments {
  mode: 'dry-run' | 'live';
  runId?: string;
  repetitions: number;
  concurrency: number;
  maxCostUsd?: number;
  resume: boolean;
  filters: BenchmarkRunFilters;
}

function parseInteger(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new Error(`${name} must be an integer`);
  return parsed;
}

function parseCsvValues(argument: string, prefix: string): string[] {
  const values = argument.slice(prefix.length).split(',').filter(Boolean);
  if (values.length === 0) throw new Error(`${prefix} requires a value`);
  return values;
}

function parseFeatureIds(values: string[]) {
  return new Set(
    values.map((value) =>
      value === DETERMINISTIC_FEATURE_ID
        ? value
        : BenchmarkFeatureIdSchema.parse(value),
    ),
  ) as Set<BenchmarkFeatureId | typeof DETERMINISTIC_FEATURE_ID>;
}

function parseModelIds(values: string[]): Set<BenchmarkModelId> {
  return new Set(values.map((value) => BenchmarkModelIdSchema.parse(value)));
}

export function parseBenchmarkCliArguments(
  argv: string[],
): BenchmarkCliArguments {
  let mode: BenchmarkCliArguments['mode'] | undefined;
  let runId: string | undefined;
  let repetitions = 1;
  let concurrency = 1;
  let maxCostUsd: number | undefined;
  let resume = false;
  let featureIds: BenchmarkRunFilters['featureIds'];
  let modelIds: BenchmarkRunFilters['modelIds'];
  let caseIds: BenchmarkRunFilters['caseIds'];
  for (const argument of argv) {
    if (argument === '--dry-run' || argument === '--live') {
      if (mode) throw new Error('Choose exactly one of --dry-run or --live');
      mode = argument === '--live' ? 'live' : 'dry-run';
    } else if (argument === '--resume') {
      resume = true;
    } else if (argument.startsWith('--run-id=')) {
      runId = argument.slice('--run-id='.length);
    } else if (argument.startsWith('--repetitions=')) {
      repetitions = parseInteger(
        argument.slice('--repetitions='.length),
        'repetitions',
      );
    } else if (argument.startsWith('--concurrency=')) {
      concurrency = parseInteger(
        argument.slice('--concurrency='.length),
        'concurrency',
      );
    } else if (argument.startsWith('--max-cost-usd=')) {
      maxCostUsd = Number(argument.slice('--max-cost-usd='.length));
    } else if (argument.startsWith('--feature=')) {
      featureIds = parseFeatureIds(parseCsvValues(argument, '--feature='));
    } else if (argument.startsWith('--model=')) {
      modelIds = parseModelIds(parseCsvValues(argument, '--model='));
    } else if (argument.startsWith('--case=')) {
      const values = parseCsvValues(argument, '--case=');
      if (values.some((value) => !/^[a-z0-9][a-z0-9-]{0,119}$/.test(value))) {
        throw new Error('case filters must be safe kebab-case identifiers');
      }
      caseIds = new Set(values);
    } else {
      throw new Error(`Unknown benchmark argument: ${argument}`);
    }
  }
  if (!mode) throw new Error('Choose exactly one of --dry-run or --live');
  if (resume && mode !== 'live') throw new Error('--resume requires --live');
  if (mode === 'live') {
    if (!runId || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(runId)) {
      throw new Error('Live benchmark requires a safe explicit --run-id');
    }
    if (!Number.isFinite(maxCostUsd) || maxCostUsd! <= 0) {
      throw new Error('Live benchmark requires positive --max-cost-usd');
    }
    if (maxCostUsd! > LIVE_COST_LIMIT_USD) {
      throw new Error(
        `Live benchmark cap cannot exceed USD ${LIVE_COST_LIMIT_USD}`,
      );
    }
    if (concurrency < 1 || concurrency > LIVE_CONCURRENCY_LIMIT) {
      throw new Error(
        `Live benchmark concurrency must be 1-${LIVE_CONCURRENCY_LIMIT}`,
      );
    }
  }
  return {
    mode,
    runId,
    repetitions,
    concurrency,
    maxCostUsd,
    resume,
    filters: { featureIds, modelIds, caseIds },
  };
}

async function applicationCommit(): Promise<string> {
  const process = Bun.spawn(['git', 'rev-parse', 'HEAD'], {
    cwd: REPOSITORY_ROOT,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output = (await new Response(process.stdout).text()).trim();
  if ((await process.exited) !== 0 || !/^[a-f0-9]{40}$/.test(output)) {
    throw new Error('Unable to resolve application commit');
  }
  return output;
}

export async function runBenchmarkCli(argv: string[]): Promise<void> {
  const args = parseBenchmarkCliArguments(argv);
  const estimate = await estimateCompleteBenchmarkMatrix({
    repetitions: args.repetitions,
    filters: args.filters,
  });
  if (args.mode === 'dry-run') {
    console.log(JSON.stringify({ mode: 'dry-run', ...estimate }));
    return;
  }
  loadEnvironment({
    path: join(REPOSITORY_ROOT, 'apps/backend/.env.local'),
    quiet: true,
  });
  const reservation = assertLiveBenchmarkAllowed({
    live: true,
    apiKey: process.env.GEMINI_API_KEY,
    maxCostUsd: args.maxCostUsd,
    concurrency: args.concurrency,
    repetitions: args.repetitions,
  });
  if (estimate.estimatedCostMicrousd > reservation.maxCostMicrousd) {
    throw new Error(
      `Complete matrix estimate ${estimate.estimatedCostMicrousd} microusd exceeds declared cap ${reservation.maxCostMicrousd} microusd`,
    );
  }
  const privateDirectory = join(
    REPOSITORY_ROOT,
    'artifacts/ai-model-benchmarks',
    args.runId!,
  );
  await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
  const result = await runCompleteBenchmarkMatrix({
    provider: new GeminiProvider(),
    runId: args.runId!,
    privateDirectory,
    publicDirectory: join(REPOSITORY_ROOT, 'docs/benchmarks/ai-models'),
    applicationCommit: await applicationCommit(),
    generatedAt: new Date().toISOString(),
    repetitions: args.repetitions,
    concurrency: args.concurrency,
    maxCostMicrousd: toCostMicrousd(args.maxCostUsd!),
    resume: args.resume,
    filters: args.filters,
  });
  if (!result.complete || !result.output) {
    throw new Error(
      'Benchmark stopped at its cost boundary; partial private artifacts were preserved',
    );
  }
  if (!result.publicArtifactWritten) {
    console.error(
      'Filtered run: docs/benchmarks/ai-models was left untouched. ' +
        'Merge this run into the accepted artifact with bun run benchmark:ai-models:splice.',
    );
  }
  console.log(
    JSON.stringify({
      mode: 'live',
      run_id: args.runId,
      public_artifact_written: result.publicArtifactWritten,
      completed_call_count: result.completedCallCount,
      calculated_cost_microusd: result.calculatedCostMicrousd,
      failure_count: result.failureCount,
      content_digest: result.output.artifact.content_digest,
      selections: result.output.artifact.selections.map((selection) => ({
        feature_id: selection.feature_id,
        selected_model_id: selection.selected_model_id,
        baseline_fallback: selection.baseline_fallback,
      })),
    }),
  );
}

if (import.meta.main) {
  await runBenchmarkCli(process.argv.slice(2));
}
