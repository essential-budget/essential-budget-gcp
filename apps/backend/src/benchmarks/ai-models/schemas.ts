import { z } from 'zod';
import { BenchmarkModelIdSchema } from './model-matrix';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const nonNegativeIntegerSchema = z.number().int().nonnegative();
const finiteNumberSchema = z.number().finite();
const ratioSchema = finiteNumberSchema.min(0).max(1);

export const BenchmarkSubjectIdSchema = z.union([
  BenchmarkModelIdSchema,
  z.literal('deterministic'),
]);

export const BenchmarkRunStatusSchema = z.enum([
  'success',
  'invalid',
  'refused',
  'timed_out',
  'failed',
]);

export const BenchmarkErrorClassSchema = z.enum([
  'none',
  'contract_invalid',
  'refused',
  'timeout',
  'provider',
  'provider_contract',
  'unknown',
]);

const runIdentityShape = {
  suite_version: z.string().min(1),
  dataset_version: z.string().min(1),
  run_id: z.string().min(1),
  feature_id: z.string().min(1),
  benchmark_id: z.string().min(1),
  case_id: z.string().min(1),
  repetition: z.number().int().positive(),
  model_id: BenchmarkSubjectIdSchema,
};

export const BenchmarkRunRowSchema = z
  .object({
    ...runIdentityShape,
    executor_type: z.enum(['gemini', 'deterministic']).default('gemini'),
    provider_id: z.string().min(1),
    sdk_version: z.string().min(1),
    semantic_reasoning_level: z
      .enum(['minimal', 'low', 'medium', 'high'])
      .nullable(),
    effective_thinking_setting: z.string().min(1).nullable(),
    sampling_settings_present: z.boolean(),
    prompt_hash: sha256Schema,
    schema_hash: sha256Schema,
    fixture_provenance: z.enum(['synthetic', 'generated', 'public_attributed']),
    status: BenchmarkRunStatusSchema,
    quality_score: ratioSchema,
    contract_valid: z.boolean(),
    passed: z.boolean(),
    latency_ms: nonNegativeIntegerSchema,
    input_tokens: nonNegativeIntegerSchema,
    output_tokens: nonNegativeIntegerSchema,
    thinking_tokens: nonNegativeIntegerSchema,
    calculated_cost_microusd: nonNegativeIntegerSchema,
    finish_reason: z.string().min(1).nullable(),
    error_class: BenchmarkErrorClassSchema,
  })
  .strict();

export const BenchmarkMetricRowSchema = z
  .object({
    ...runIdentityShape,
    metric_id: z.string().min(1),
    metric_unit: z.string().min(1),
    value: finiteNumberSchema,
    threshold: finiteNumberSchema.nullable(),
    passed: z.boolean(),
    critical: z.boolean(),
  })
  .strict();

export const BenchmarkSummaryRowSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    run_id: z.string().min(1),
    feature_id: z.string().min(1),
    benchmark_id: z.string().min(1),
    model_id: BenchmarkSubjectIdSchema,
    metric_id: z.string().min(1),
    metric_unit: z.string().min(1),
    sample_count: z.number().int().positive(),
    mean: finiteNumberSchema,
    median: finiteNumberSchema,
    standard_deviation: finiteNumberSchema.nonnegative(),
    p95: finiteNumberSchema,
    minimum: finiteNumberSchema,
    maximum: finiteNumberSchema,
    pass_rate: ratioSchema,
    threshold: finiteNumberSchema.nullable(),
    eligible: z.boolean(),
  })
  .strict();

export type BenchmarkRunRow = z.infer<typeof BenchmarkRunRowSchema>;
export type BenchmarkMetricRow = z.infer<typeof BenchmarkMetricRowSchema>;
export type BenchmarkSummaryRow = z.infer<typeof BenchmarkSummaryRowSchema>;
export type BenchmarkSubjectId = z.infer<typeof BenchmarkSubjectIdSchema>;
