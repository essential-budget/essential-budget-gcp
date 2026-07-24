#!/usr/bin/env bun

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writePublicBenchmarkArtifacts } from '../../../apps/backend/src/benchmarks/ai-models/artifacts';
import {
  combineCompletedBenchmarkRuns,
  CompletedRunCombinationManifestSchema,
} from '../../../apps/backend/src/benchmarks/ai-models/completed-run-combination';

const REPOSITORY_ROOT = resolve(import.meta.dir, '../../..');
const DEFAULT_MANIFEST = resolve(
  import.meta.dir,
  'canonical-three-run.v1.json',
);

export function parseCombinationCliArguments(argv: string[]): string {
  if (argv.length === 0) return DEFAULT_MANIFEST;
  if (argv.length !== 1 || !argv[0]!.startsWith('--manifest=')) {
    throw new Error('Combination accepts only one optional --manifest=<path>');
  }
  const path = argv[0]!.slice('--manifest='.length);
  if (!path) throw new Error('--manifest requires a path');
  return resolve(process.cwd(), path);
}

export async function runBenchmarkCombinationCli(
  argv: string[],
): Promise<void> {
  const manifestPath = parseCombinationCliArguments(argv);
  const manifest = CompletedRunCombinationManifestSchema.parse(
    JSON.parse(await readFile(manifestPath, 'utf8')),
  );
  const output = await combineCompletedBenchmarkRuns({
    manifest,
    artifactsRoot: resolve(REPOSITORY_ROOT, 'artifacts/ai-model-benchmarks'),
  });
  await writePublicBenchmarkArtifacts(
    resolve(REPOSITORY_ROOT, 'docs/benchmarks/ai-models'),
    output,
  );
  console.log(
    JSON.stringify({
      mode: 'offline-combination',
      run_id: output.artifact.metadata.run_id,
      source_run_ids: output.artifact.metadata.source_runs?.map(
        (source) => source.run_id,
      ),
      run_rows: output.artifact.runs.length,
      metric_rows: output.artifact.metrics.length,
      summary_rows: output.artifact.summary.length,
      selection_rows: output.artifact.selections.length,
      calculated_cost_microusd:
        output.artifact.metadata.calculated_cost_microusd,
      content_digest: output.artifact.content_digest,
    }),
  );
}

if (import.meta.main) {
  await runBenchmarkCombinationCli(process.argv.slice(2));
}
