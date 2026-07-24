import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aggregateBenchmarkRows } from '../../benchmarks/ai-models/aggregation';
import { writePrivateBenchmarkArtifacts } from '../../benchmarks/ai-models/artifacts';
import {
  FeatureSpliceManifestSchema,
  spliceBenchmarkFeatures,
} from '../../benchmarks/ai-models/feature-splice';
import {
  createPublicBenchmarkExport,
  reproducePublicDigest,
} from '../../benchmarks/ai-models/public-export';
import type {
  BenchmarkMetricRow,
  BenchmarkRunRow,
} from '../../benchmarks/ai-models/schemas';
import { selectBenchmarkModels } from '../../benchmarks/ai-models/selection';
import { loadBenchmarkSelectionPolicy } from '../../benchmarks/ai-models/selection-policy';
import { parseSpliceCliArguments } from '../../../../../scripts/testing/ai-model-benchmarks/splice';

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);

/**
 * Features whose committed rows still match the live contracts, so a test can
 * carry them forward. Features that have drifted are deliberately excluded:
 * this suite proves the guard by corrupting a row itself rather than depending
 * on which features happen to be stale today.
 */
const CLEAN_FEATURES = [
  'recipe-scan',
  'product-flow-map',
  'icon-metadata-text',
  'icon-metadata-vision',
  'receipt-product-clarify',
  'transaction-match-deterministic',
];
const HISTORICAL_FEATURES = ['receipt-budget-facts'];

interface AcceptedArtifact {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
  metadata: Record<string, unknown>;
}

async function loadAcceptedArtifact(): Promise<AcceptedArtifact> {
  return JSON.parse(
    await readFile(
      new URL(
        '../../../../../docs/benchmarks/ai-models/latest.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as AcceptedArtifact;
}

/**
 * A published base artifact restricted to chosen features, so each test
 * controls exactly what is carried forward.
 */
async function buildBaseArtifact(
  featureIds: readonly string[],
  mutate?: (runs: BenchmarkRunRow[]) => void,
): Promise<AcceptedArtifact> {
  const accepted = await loadAcceptedArtifact();
  const runs = accepted.runs.filter((row) =>
    featureIds.includes(row.feature_id),
  );
  const metrics = accepted.metrics.filter((row) =>
    featureIds.includes(row.feature_id),
  );
  // A fresh full-matrix artifact carries no historical features, so rows for
  // a requested feature the artifact lacks are synthesized from recipe-scan
  // rows: the unregistered-feature guard keys on the feature ID alone, and
  // depending on the committed artifact's leftovers would silently stop
  // testing the guard the day they disappear (which they did, 2026-07-24).
  const present = new Set(runs.map((row) => row.feature_id));
  for (const featureId of featureIds) {
    if (present.has(featureId)) continue;
    runs.push(
      ...accepted.runs
        .filter((row) => row.feature_id === 'recipe-scan')
        .map((row) => ({ ...row, feature_id: featureId })),
    );
    metrics.push(
      ...accepted.metrics
        .filter((row) => row.feature_id === 'recipe-scan')
        .map((row) => ({ ...row, feature_id: featureId })),
    );
  }
  mutate?.(runs);
  const policy = loadBenchmarkSelectionPolicy();
  const summary = aggregateBenchmarkRows(runs, metrics, policy);
  const { source_runs: _sourceRuns, ...metadata } = accepted.metadata;
  return createPublicBenchmarkExport({
    metadata: metadata as never,
    runs,
    metrics,
    summary,
    selections: selectBenchmarkModels(summary, policy),
    limitations: ['test fixture'],
    caseIdsAlreadyPublic: true,
  }).artifact as unknown as AcceptedArtifact;
}

async function writeReplacementRun(
  root: string,
  featureIds: readonly string[],
  mutate?: (rows: BenchmarkRunRow[]) => void,
): Promise<void> {
  const accepted = await loadAcceptedArtifact();
  // Accepted rows already carry pseudonymized case IDs; a real private run
  // holds raw ones. Re-rawing them exercises the splice's own pseudonymization
  // instead of quietly bypassing it.
  const toRaw = (caseId: string) => `raw-${caseId}`;
  const runs = accepted.runs
    .filter((row) => featureIds.includes(row.feature_id))
    .map((row) => ({ ...row, case_id: toRaw(row.case_id) }));
  const metrics = accepted.metrics
    .filter((row) => featureIds.includes(row.feature_id))
    .map((row) => ({ ...row, case_id: toRaw(row.case_id) }));
  mutate?.(runs);
  const directory = join(root, 'replacement-run');
  await writePrivateBenchmarkArtifacts({
    directory,
    runs,
    metrics,
    summary: [],
    selections: [],
  });
  // Splicing never reads response bodies, so an empty audit log is faithful.
  await writeFile(join(directory, 'responses.jsonl'), '');
}

function manifest(featureIds: string[], carryUnregistered: string[] = []) {
  return FeatureSpliceManifestSchema.parse({
    version: 1,
    replaced_feature_ids: featureIds,
    carry_unregistered_feature_ids: carryUnregistered,
    replacement: { run_id: 'replacement-run', application_commit: COMMIT_B },
    output: {
      run_id: 'spliced-run',
      application_commit: COMMIT_A,
      generated_at: '2026-07-23T12:00:00.000Z',
    },
  });
}

async function withTempRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'splice-'));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('feature splice CLI', () => {
  it('requires exactly one manifest argument', () => {
    expect(() => parseSpliceCliArguments([])).toThrow('exactly one');
    expect(() => parseSpliceCliArguments(['--manifest='])).toThrow(
      '--manifest requires a path',
    );
    expect(parseSpliceCliArguments(['--manifest=./a.json'])).toContain(
      'a.json',
    );
  });
});

describe('feature splice', () => {
  it('replaces one feature, carries the rest, and reproduces its own digest', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan']);
      const base = await buildBaseArtifact(CLEAN_FEATURES);
      const output = await spliceBenchmarkFeatures({
        manifest: manifest(['recipe-scan']),
        baseArtifact: base,
        artifactsRoot: root,
      });

      expect(
        [...new Set(output.artifact.runs.map((row) => row.feature_id))].sort(),
      ).toEqual([...CLEAN_FEATURES].sort());
      expect(output.artifact.runs).toHaveLength(base.runs.length);

      // Replaced rows land in the same identity space as the rows they
      // replace, rather than a parallel one.
      expect(
        output.artifact.runs.every((row) =>
          /^case-[a-f0-9]{16}$/.test(row.case_id),
        ),
      ).toBe(true);
      expect(new Set(output.artifact.runs.map((row) => row.case_id)).size).toBe(
        new Set(base.runs.map((row) => row.case_id)).size,
      );

      expect(reproducePublicDigest(output.artifact)).toBe(
        output.artifact.content_digest,
      );
      expect(output.artifact.selections).toEqual(
        selectBenchmarkModels(
          output.artifact.summary,
          loadBenchmarkSelectionPolicy(),
        ),
      );

      const provenance = output.artifact.metadata.source_runs!;
      expect(provenance).toHaveLength(2);
      expect(provenance[1]!.replaced_feature_ids).toEqual(['recipe-scan']);
      expect(provenance[0]!.carried_feature_ids).not.toContain('recipe-scan');
      expect(provenance[0]!.carried_feature_ids).toContain('product-flow-map');
    });
  });

  it('refuses to carry a feature whose contract has drifted', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan']);
      const base = await buildBaseArtifact(CLEAN_FEATURES, (runs) => {
        for (const row of runs) {
          if (row.feature_id === 'product-flow-map') {
            row.schema_hash = 'f'.repeat(64);
          }
        }
      });
      await expect(
        spliceBenchmarkFeatures({
          manifest: manifest(['recipe-scan']),
          baseArtifact: base,
          artifactsRoot: root,
        }),
      ).rejects.toThrow('product-flow-map (contract changed)');
    });
  });

  it('refuses to carry an unregistered feature unless it is acknowledged', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan']);
      const base = await buildBaseArtifact([
        ...CLEAN_FEATURES,
        ...HISTORICAL_FEATURES,
      ]);
      await expect(
        spliceBenchmarkFeatures({
          manifest: manifest(['recipe-scan']),
          baseArtifact: base,
          artifactsRoot: root,
        }),
      ).rejects.toThrow('receipt-budget-facts (no longer registered)');

      const acknowledged = await spliceBenchmarkFeatures({
        manifest: manifest(['recipe-scan'], HISTORICAL_FEATURES),
        baseArtifact: base,
        artifactsRoot: root,
      });
      expect(
        acknowledged.artifact.runs.some(
          (row) => row.feature_id === 'receipt-budget-facts',
        ),
      ).toBe(true);
    });
  });

  it('rejects a replacement run carrying features it was not asked to replace', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan', 'product-flow-map']);
      await expect(
        spliceBenchmarkFeatures({
          manifest: manifest(['recipe-scan']),
          baseArtifact: await buildBaseArtifact(CLEAN_FEATURES),
          artifactsRoot: root,
        }),
      ).rejects.toThrow('not being replaced');
    });
  });

  it('rejects a replacement run missing a feature it was asked to replace', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan']);
      await expect(
        spliceBenchmarkFeatures({
          manifest: manifest(['recipe-scan', 'product-flow-map']),
          baseArtifact: await buildBaseArtifact(CLEAN_FEATURES),
          artifactsRoot: root,
        }),
      ).rejects.toThrow('missing replaced features');
    });
  });

  it('rejects a replacement run with a different repetition depth', async () => {
    await withTempRoot(async (root) => {
      await writeReplacementRun(root, ['recipe-scan'], (rows) => {
        for (const row of rows) row.repetition = 1;
      });
      await expect(
        spliceBenchmarkFeatures({
          manifest: manifest(['recipe-scan']),
          baseArtifact: await buildBaseArtifact(CLEAN_FEATURES),
          artifactsRoot: root,
        }),
      ).rejects.toThrow('repetition');
    });
  });
});
