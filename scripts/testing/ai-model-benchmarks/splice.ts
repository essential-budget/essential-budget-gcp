#!/usr/bin/env bun

/**
 * Rebuild the public benchmark artifact by replacing one or more features'
 * measurements with a fresh run, carrying every other feature forward.
 *
 * Offline: reads the accepted artifact and a completed private run directory.
 * It never loads a credential, constructs a provider, or makes a paid call.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writePublicBenchmarkArtifacts } from '../../../apps/backend/src/benchmarks/ai-models/artifacts';
import {
  FeatureSpliceManifestSchema,
  spliceBenchmarkFeatures,
} from '../../../apps/backend/src/benchmarks/ai-models/feature-splice';

const REPOSITORY_ROOT = resolve(import.meta.dir, '../../..');
const PUBLIC_ARTIFACT_DIRECTORY = resolve(
  REPOSITORY_ROOT,
  'docs/benchmarks/ai-models',
);

export function parseSpliceCliArguments(argv: string[]): string {
  if (argv.length !== 1 || !argv[0]!.startsWith('--manifest=')) {
    throw new Error('Splice accepts exactly one --manifest=<path>');
  }
  const path = argv[0]!.slice('--manifest='.length);
  if (!path) throw new Error('--manifest requires a path');
  return resolve(process.cwd(), path);
}

export async function runBenchmarkSpliceCli(argv: string[]): Promise<void> {
  const manifestPath = parseSpliceCliArguments(argv);
  const manifest = FeatureSpliceManifestSchema.parse(
    JSON.parse(await readFile(manifestPath, 'utf8')),
  );
  const baseArtifact: unknown = JSON.parse(
    await readFile(resolve(PUBLIC_ARTIFACT_DIRECTORY, 'latest.json'), 'utf8'),
  );
  const output = await spliceBenchmarkFeatures({
    manifest,
    baseArtifact,
    artifactsRoot: resolve(REPOSITORY_ROOT, 'artifacts/ai-model-benchmarks'),
  });
  await writePublicBenchmarkArtifacts(PUBLIC_ARTIFACT_DIRECTORY, output);
  console.log(
    JSON.stringify({
      mode: 'offline-feature-splice',
      run_id: output.artifact.metadata.run_id,
      replaced_feature_ids: manifest.replaced_feature_ids,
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
  await runBenchmarkSpliceCli(process.argv.slice(2));
}
