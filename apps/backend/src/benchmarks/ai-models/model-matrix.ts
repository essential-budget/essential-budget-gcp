import { z } from 'zod';
import { STABLE_GEMINI_MODEL_IDS } from '../../lib/config/ai-model-policy.config';

export const GOOGLE_GENAI_SDK_VERSION = '2.13.0';

export const BENCHMARK_MODEL_IDS = STABLE_GEMINI_MODEL_IDS;

export const BenchmarkModelIdSchema = z.enum(BENCHMARK_MODEL_IDS);
export type BenchmarkModelId = z.infer<typeof BenchmarkModelIdSchema>;

export interface BenchmarkModelConfig {
  modelId: BenchmarkModelId;
  baseline: boolean;
}

export const BENCHMARK_MODELS: readonly BenchmarkModelConfig[] = [
  { modelId: 'gemini-3.5-flash', baseline: true },
  { modelId: 'gemini-3.6-flash', baseline: false },
  { modelId: 'gemini-3.5-flash-lite', baseline: false },
  { modelId: 'gemini-3.1-pro-preview', baseline: false },
];
