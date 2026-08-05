import { z } from 'zod';
import { BENCHMARK_MODEL_IDS, BenchmarkModelIdSchema } from './model-matrix';
import type { BenchmarkSummaryRow } from './schemas';
import {
  BENCHMARK_FEATURE_IDS,
  type BenchmarkFeatureId,
  type BenchmarkSelectionPolicy,
} from './selection-policy';

const modelEligibilitySchema = z
  .object({
    model_id: BenchmarkModelIdSchema,
    eligible: z.boolean(),
    non_inferior: z.boolean(),
    reasons: z.array(z.string()),
    sample_count: z.number().int().nonnegative(),
    mean_quality: z.number().nullable(),
    mean_cost_microusd: z.number().nullable(),
    p95_latency_ms: z.number().nullable(),
  })
  .strict();

export const PublishedBenchmarkSelectionSchema = z
  .object({
    feature_id: z.string().min(1),
    policy_version: z.string().min(1),
    selected_model_id: BenchmarkModelIdSchema,
    baseline_fallback: z.boolean(),
    highest_eligible_quality: z.number().nullable(),
    non_inferiority_cutoff: z.number().nullable(),
    explanation: z.string().min(1),
    // Bounded by the model set of the artifact's OWN era, not the current
    // registry: pinning `.length(BENCHMARK_MODEL_IDS.length)` here made every
    // historical artifact unparseable the moment a new candidate model was
    // registered. The cross-field guarantee (each selection covers exactly
    // the artifact's metadata.models) lives in
    // PublicBenchmarkArtifactPayloadSchema's superRefine.
    models: z.array(modelEligibilitySchema).min(1),
  })
  .strict();

export const BenchmarkSelectionSchema =
  PublishedBenchmarkSelectionSchema.extend({
    feature_id: z.enum(BENCHMARK_FEATURE_IDS),
  }).strict();

export type BenchmarkSelection = z.infer<typeof BenchmarkSelectionSchema>;

function findSummary(
  summaries: readonly BenchmarkSummaryRow[],
  featureId: BenchmarkFeatureId,
  modelId: string,
  metricId: string,
): BenchmarkSummaryRow | undefined {
  return summaries.find(
    (row) =>
      row.feature_id === featureId &&
      row.model_id === modelId &&
      row.metric_id === metricId,
  );
}

function eligibilityReasons(
  summaries: readonly BenchmarkSummaryRow[],
  featureId: BenchmarkFeatureId,
  modelId: string,
  policy: BenchmarkSelectionPolicy,
): string[] {
  const featurePolicy = policy.features[featureId];
  const quality = findSummary(summaries, featureId, modelId, 'quality_score');
  const failure = findSummary(summaries, featureId, modelId, 'failure_rate');
  const cost = findSummary(
    summaries,
    featureId,
    modelId,
    'calculated_cost_microusd',
  );
  const critical = findSummary(
    summaries,
    featureId,
    modelId,
    'critical_invariant_pass',
  );
  const contract = findSummary(
    summaries,
    featureId,
    modelId,
    'contract_validity',
  );
  const reasons: string[] = [];
  if (!quality || quality.sample_count < featurePolicy.minimum_samples) {
    reasons.push('minimum_samples_not_met');
  }
  if (!quality || quality.mean < featurePolicy.minimum_quality) {
    reasons.push('minimum_quality_not_met');
  }
  if (!failure || failure.mean > featurePolicy.maximum_failure_rate) {
    reasons.push('reliability_ceiling_exceeded');
  }
  if (!cost || cost.mean > featurePolicy.maximum_mean_cost_microusd) {
    reasons.push('cost_ceiling_exceeded');
  }
  if (!critical || critical.mean !== 1) {
    reasons.push('critical_invariant_failed');
  }
  if (
    featurePolicy.structured_financial &&
    (!contract || contract.mean !== 1)
  ) {
    reasons.push('structured_schema_validity_below_100_percent');
  }
  return reasons;
}

function compareEligibleModels(
  left: BenchmarkSelection['models'][number],
  right: BenchmarkSelection['models'][number],
): number {
  const cost =
    (left.mean_cost_microusd ?? Infinity) -
    (right.mean_cost_microusd ?? Infinity);
  if (cost !== 0) return cost;
  const latency =
    (left.p95_latency_ms ?? Infinity) - (right.p95_latency_ms ?? Infinity);
  if (latency !== 0) return latency;
  return left.model_id.localeCompare(right.model_id);
}

function selectFeature(
  summaries: readonly BenchmarkSummaryRow[],
  featureId: BenchmarkFeatureId,
  policy: BenchmarkSelectionPolicy,
): BenchmarkSelection {
  const models = BENCHMARK_MODEL_IDS.map((modelId) => {
    const quality = findSummary(summaries, featureId, modelId, 'quality_score');
    const cost = findSummary(
      summaries,
      featureId,
      modelId,
      'calculated_cost_microusd',
    );
    const latency = findSummary(summaries, featureId, modelId, 'latency_ms');
    const reasons = eligibilityReasons(summaries, featureId, modelId, policy);
    return {
      model_id: modelId,
      eligible: reasons.length === 0,
      non_inferior: false,
      reasons,
      sample_count: quality?.sample_count ?? 0,
      mean_quality: quality?.mean ?? null,
      mean_cost_microusd: cost?.mean ?? null,
      p95_latency_ms: latency?.p95 ?? null,
    };
  });
  const eligible = models.filter((model) => model.eligible);
  const highestQuality = eligible.length
    ? Math.max(...eligible.map((model) => model.mean_quality!))
    : null;
  const cutoff =
    highestQuality === null
      ? null
      : highestQuality - policy.features[featureId].non_inferiority_margin;
  for (const model of eligible) {
    model.non_inferior = model.mean_quality! >= cutoff!;
    if (!model.non_inferior)
      model.reasons.push('outside_non_inferiority_margin');
  }
  const finalists = eligible
    .filter((model) => model.non_inferior)
    .sort(compareEligibleModels);
  const selected = finalists[0]?.model_id ?? 'gemini-3.5-flash';
  const eligibleCandidates = finalists.filter(
    (model) => model.model_id !== 'gemini-3.5-flash',
  );
  const baselineFallback =
    selected === 'gemini-3.5-flash' && eligibleCandidates.length === 0;
  const explanation = baselineFallback
    ? 'Retained gemini-3.5-flash: no candidate model met every locked eligibility and non-inferiority threshold.'
    : finalists.length
      ? `Selected ${selected}: lowest mean cost among eligible non-inferior models; ties use p95 latency then stable model ID.`
      : 'Retained gemini-3.5-flash: no model met every locked eligibility threshold.';
  return BenchmarkSelectionSchema.parse({
    feature_id: featureId,
    policy_version: policy.policy_version,
    selected_model_id: selected,
    baseline_fallback: baselineFallback,
    highest_eligible_quality: highestQuality,
    non_inferiority_cutoff: cutoff,
    explanation,
    models,
  });
}

export function selectBenchmarkModels(
  summaries: readonly BenchmarkSummaryRow[],
  policy: BenchmarkSelectionPolicy,
): BenchmarkSelection[] {
  return BENCHMARK_FEATURE_IDS.map((featureId) =>
    selectFeature(summaries, featureId, policy),
  );
}
