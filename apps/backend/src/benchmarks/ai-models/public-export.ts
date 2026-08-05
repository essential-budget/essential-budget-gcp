import { z } from 'zod';
import { serializeCsvRows, type CsvPrimitive } from './csv';
import { hashBenchmarkContract, stableJsonStringify } from './hash';
import { BENCHMARK_MODEL_IDS, GOOGLE_GENAI_SDK_VERSION } from './model-matrix';
import {
  PublishedBenchmarkSelectionSchema,
  type BenchmarkSelection,
} from './selection';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  BenchmarkSummaryRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
  type BenchmarkSummaryRow,
} from './schemas';

export const BENCHMARK_GENERATOR_VERSION = '1.0.0';

export const BENCHMARK_PUBLIC_LIMITATIONS = [
  'Results apply only to the versioned public-safe fixtures and exact stable models shown.',
  'Latency and provider behavior can vary by region, service load, and future provider changes.',
  'Creative benchmarks measure objective constraints and visible facts, not aesthetic preference.',
] as const;

/** Fixture case IDs are pseudonymized before publication. */
export function toPublicCaseId(caseId: string): string {
  return `case-${hashBenchmarkContract(caseId).slice(0, 16)}`;
}

const PUBLIC_CASE_ID_PATTERN = /^case-[a-f0-9]{16}$/;

const publicRunRowSchema = BenchmarkRunRowSchema.transform((row) => ({
  ...row,
  case_id: toPublicCaseId(row.case_id),
}));
const publicMetricRowSchema = BenchmarkMetricRowSchema.transform((row) => ({
  ...row,
  case_id: toPublicCaseId(row.case_id),
}));

const publicMetadataSchema = z
  .object({
    schema_version: z.literal(1),
    generator_version: z.string().min(1),
    selection_policy_version: z.string().min(1),
    application_commit: z.string().regex(/^[a-f0-9]{40}$/),
    generated_at: z.string().datetime(),
    run_id: z.string().min(1),
    repetitions: z.number().int().positive(),
    concurrency: z.number().int().positive(),
    max_cost_microusd: z.number().int().positive(),
    estimated_cost_microusd: z.number().int().nonnegative(),
    calculated_cost_microusd: z.number().int().nonnegative(),
    scheduled_call_count: z.number().int().nonnegative(),
    completed_call_count: z.number().int().nonnegative(),
    failure_count: z.number().int().nonnegative(),
    models: z.array(z.enum(BENCHMARK_MODEL_IDS)).min(1),
    sdk_version: z.literal(GOOGLE_GENAI_SDK_VERSION),
    suite_versions: z.array(z.string().min(1)).min(1),
    dataset_versions: z.array(z.string().min(1)).min(1),
    source_runs: z
      .array(
        z
          .object({
            run_id: z.string().min(1),
            application_commit: z.string().regex(/^[a-f0-9]{40}$/),
            source_repetitions: z.array(z.number().int().positive()).min(1),
            canonical_repetitions: z.array(z.number().int().positive()).min(1),
            // Present only on a spliced artifact, where different features
            // come from different runs and a reviewer needs to see which.
            carried_feature_ids: z.array(z.string().min(1)).min(1).optional(),
            replaced_feature_ids: z.array(z.string().min(1)).min(1).optional(),
          })
          .strict(),
      )
      .min(1)
      .optional(),
  })
  .strict();

export type PublicBenchmarkMetadata = z.input<typeof publicMetadataSchema>;

export const PublicBenchmarkArtifactPayloadSchema = z
  .object({
    metadata: publicMetadataSchema,
    fixture_provenance: z.array(
      z
        .object({
          feature_id: z.string().min(1),
          case_count: z.number().int().positive(),
          categories: z.array(
            z.enum(['synthetic', 'generated', 'public_attributed']),
          ),
        })
        .strict(),
    ),
    methodology: z
      .object({
        objective_scoring_only: z.literal(true),
        no_llm_judge: z.literal(true),
        aggregation: z.literal(
          'population standard deviation; nearest-rank p95',
        ),
        selection_order: z.literal(
          'eligibility, non-inferiority, mean cost, p95 latency, stable model ID',
        ),
        deterministic_transaction_matching: z.literal(
          'non-ai preservation benchmark',
        ),
      })
      .strict(),
    limitations: z.array(z.string().min(1)).min(1),
    runs: z.array(BenchmarkRunRowSchema),
    metrics: z.array(BenchmarkMetricRowSchema),
    summary: z.array(BenchmarkSummaryRowSchema),
    selections: z.array(PublishedBenchmarkSelectionSchema),
  })
  .strict()
  // Every selection must have weighed every model this artifact measured
  // (metadata.models). Selections may list MORE models than were measured
  // (a selector rebuilt under a larger registry records no-rows candidates),
  // but never fewer: that would mean a measured model was ignored. Anchoring
  // on the artifact's own model set, not the current registry, keeps an
  // accepted artifact parseable when a new candidate model is registered.
  .superRefine((payload, ctx) => {
    payload.selections.forEach((selection, index) => {
      const considered = new Set(
        selection.models.map((model) => model.model_id),
      );
      const missing = payload.metadata.models.filter(
        (modelId) => !considered.has(modelId),
      );
      if (missing.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['selections', index, 'models'],
          message: `selection did not weigh measured model(s): ${missing.join(', ')}`,
        });
      }
    });
  });

export interface PublicBenchmarkExport {
  artifact: z.infer<typeof PublicBenchmarkArtifactPayloadSchema> & {
    content_digest: string;
  };
  json: string;
  runsCsv: string;
  metricsCsv: string;
  summaryCsv: string;
}

const RUN_HEADERS = Object.keys(BenchmarkRunRowSchema.shape);
const METRIC_HEADERS = Object.keys(BenchmarkMetricRowSchema.shape);
const SUMMARY_HEADERS = Object.keys(BenchmarkSummaryRowSchema.shape);

function toCsvRecord(
  value: Record<string, unknown>,
): Record<string, CsvPrimitive> {
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      typeof child === 'string' ||
      typeof child === 'number' ||
      typeof child === 'boolean' ||
      child === null
        ? child
        : stableJsonStringify(child),
    ]),
  );
}

const forbiddenPublicKeys = new Set([
  'prompt',
  'messages',
  'response',
  'completion_text',
  'attachment',
  'attachments',
  'image_base64',
  'file_base64',
  'customer',
  'merchant',
  'transaction_content',
  'secret',
  'api_key',
  'local_path',
]);

export function assertPublicBenchmarkSafe(value: unknown): void {
  if (typeof value === 'string') {
    if (
      /(?:file:\/\/|\/Users\/|\/home\/|[A-Za-z]:\\)/.test(value) ||
      /(?:-----BEGIN [A-Z ]+PRIVATE KEY-----|GEMINI_API_KEY\s*=|AIza[\w-]{20,})/.test(
        value,
      )
    ) {
      throw new Error(
        'Public benchmark export contains a local path or secret',
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(assertPublicBenchmarkSafe);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (forbiddenPublicKeys.has(key.toLowerCase())) {
      throw new Error(
        `Public benchmark export contains forbidden field: ${key}`,
      );
    }
    assertPublicBenchmarkSafe(child);
  }
}

function fixtureProvenance(runs: readonly BenchmarkRunRow[]) {
  const byFeature = new Map<string, BenchmarkRunRow[]>();
  for (const run of runs) {
    byFeature.set(run.feature_id, [
      ...(byFeature.get(run.feature_id) ?? []),
      run,
    ]);
  }
  return [...byFeature.entries()]
    .map(([featureId, featureRuns]) => ({
      feature_id: featureId,
      case_count: new Set(featureRuns.map((run) => run.case_id)).size,
      categories: [
        ...new Set(featureRuns.map((run) => run.fixture_provenance)),
      ].sort(),
    }))
    .sort((left, right) => left.feature_id.localeCompare(right.feature_id));
}

export function createPublicBenchmarkExport(input: {
  metadata: PublicBenchmarkMetadata;
  runs: readonly BenchmarkRunRow[];
  metrics: readonly BenchmarkMetricRow[];
  summary: readonly BenchmarkSummaryRow[];
  selections: readonly BenchmarkSelection[];
  limitations: readonly string[];
  /**
   * Set when the caller already holds published rows, as a splice does when it
   * carries evidence forward from an accepted artifact. Pseudonymizing twice
   * would hash an already-hashed case ID and break identity with the base.
   * Raw IDs passed with this flag are caught by the case-ID guard below.
   */
  caseIdsAlreadyPublic?: boolean;
}): PublicBenchmarkExport {
  const runs = input.caseIdsAlreadyPublic
    ? input.runs.map((row) => ({ ...row }))
    : input.runs.map((row) => publicRunRowSchema.parse(row));
  const metrics = input.caseIdsAlreadyPublic
    ? input.metrics.map((row) => ({ ...row }))
    : input.metrics.map((row) => publicMetricRowSchema.parse(row));
  const leaked = [...runs, ...metrics].find(
    (row) => !PUBLIC_CASE_ID_PATTERN.test(row.case_id),
  );
  if (leaked) {
    throw new Error(
      `Public benchmark export contains an un-pseudonymized case ID: ${leaked.case_id}`,
    );
  }
  const payload = PublicBenchmarkArtifactPayloadSchema.parse({
    metadata: input.metadata,
    fixture_provenance: fixtureProvenance(input.runs),
    methodology: {
      objective_scoring_only: true,
      no_llm_judge: true,
      aggregation: 'population standard deviation; nearest-rank p95',
      selection_order:
        'eligibility, non-inferiority, mean cost, p95 latency, stable model ID',
      deterministic_transaction_matching: 'non-ai preservation benchmark',
    },
    limitations: [...input.limitations],
    runs,
    metrics,
    summary: input.summary,
    selections: input.selections,
  });
  assertPublicBenchmarkSafe(payload);
  const contentDigest = hashBenchmarkContract(payload);
  const artifact = { ...payload, content_digest: contentDigest };
  return {
    artifact,
    json: `${JSON.stringify(JSON.parse(stableJsonStringify(artifact)), null, 2)}\n`,
    runsCsv: serializeCsvRows(RUN_HEADERS, runs.map(toCsvRecord)),
    metricsCsv: serializeCsvRows(METRIC_HEADERS, metrics.map(toCsvRecord)),
    summaryCsv: serializeCsvRows(
      SUMMARY_HEADERS,
      input.summary.map(toCsvRecord),
    ),
  };
}

export function reproducePublicDigest(
  artifact: PublicBenchmarkExport['artifact'],
): string {
  const { content_digest: _digest, ...payload } = artifact;
  return hashBenchmarkContract(payload);
}
