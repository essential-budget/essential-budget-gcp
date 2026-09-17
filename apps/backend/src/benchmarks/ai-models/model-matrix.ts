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

// The run matrix. gemini-3.6-flash left it on 2026-08-18 and
// gemini-3.7-flash left it on 2026-09-17 when the fleet's flash model
// moved (owner direction); both stay in BENCHMARK_MODEL_IDS because the
// accepted artifact schema is this enum.
export const BENCHMARK_MODELS: readonly BenchmarkModelConfig[] = [
  { modelId: 'gemini-3.5-flash', baseline: true },
  { modelId: 'gemini-3.8-flash', baseline: false },
  { modelId: 'gemini-3.5-flash-lite', baseline: false },
  { modelId: 'gemini-3.1-pro-preview', baseline: false },
];
