import { z } from 'zod';
import {
  AI_FEATURE_IDS,
  type AIFeatureId,
} from '../../lib/config/ai-model-policy.config';
import rawPolicy from './selection-policy.v1.json';

export const BENCHMARK_FEATURE_IDS = AI_FEATURE_IDS;

export const BenchmarkFeatureIdSchema = z.enum(BENCHMARK_FEATURE_IDS);
export type BenchmarkFeatureId = AIFeatureId;

const featurePolicySchema = z
  .object({
    minimum_samples: z.number().int().positive(),
    minimum_quality: z.number().min(0).max(1),
    maximum_failure_rate: z.number().min(0).max(1),
    maximum_mean_cost_microusd: z.number().int().positive(),
    non_inferiority_margin: z.number().min(0).max(1),
    structured_financial: z.boolean(),
  })
  .strict();

export const BenchmarkSelectionPolicySchema = z
  .object({
    policy_version: z.string().min(1),
    minimum_repetitions: z.number().int().positive(),
    features: z.record(BenchmarkFeatureIdSchema, featurePolicySchema),
  })
  .strict();

export type BenchmarkSelectionPolicy = z.infer<
  typeof BenchmarkSelectionPolicySchema
>;
export type BenchmarkFeaturePolicy =
  BenchmarkSelectionPolicy['features'][BenchmarkFeatureId];

export function loadBenchmarkSelectionPolicy(): BenchmarkSelectionPolicy {
  return BenchmarkSelectionPolicySchema.parse(rawPolicy);
}
