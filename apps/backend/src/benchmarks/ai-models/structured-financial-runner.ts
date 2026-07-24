import type {
  AIMessage,
  AIProvider,
  AIRequestMetadata,
  AIResponse,
  ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import type { AIFeatureId } from '../../lib/config/ai-model-policy.config';
import { calculateKnownModelTokenCost } from '../../lib/config/ai-pricing.config';
import { stableJsonStringify } from './hash';
import {
  BENCHMARK_MODELS,
  GOOGLE_GENAI_SDK_VERSION,
  type BenchmarkModelConfig,
} from './model-matrix';
import {
  createObjectiveMetric,
  meanObjectiveMetrics,
  type ObjectiveMetricDefinition,
  type ObjectiveMetricScore,
} from './objective-scoring';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
} from './schemas';
import { classifyBenchmarkError, isRefusalFinishReason } from './telemetry';

export interface StructuredFinancialScore {
  contractValid: boolean;
  metrics: ObjectiveMetricScore[];
}

export interface StructuredFinancialContract {
  suiteVersion: string;
  datasetVersion: string;
  featureId: AIFeatureId;
  benchmarkId: string;
  caseId: string;
  fixtureProvenance: 'synthetic' | 'generated' | 'public_attributed';
  reasoningLevel: ReasoningLevel;
  messages: AIMessage[];
  temperature?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  providerResponseSchema?: Record<string, unknown>;
  promptHash: string;
  schemaHash: string;
  metricDefinitions: ObjectiveMetricDefinition[];
  scoreContent: (content: string) => StructuredFinancialScore;
}

export interface StructuredFinancialBenchmarkOptions {
  provider: AIProvider;
  contracts: readonly StructuredFinancialContract[];
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

export interface StructuredFinancialBenchmarkResult {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
}

interface StructuredRunContext {
  contract: StructuredFinancialContract;
  runId: string;
  repetition: number;
  model: BenchmarkModelConfig;
  requestMetadata: AIRequestMetadata;
  latencyMs: number;
}

function createBenchmarkIdentity(context: StructuredRunContext) {
  return {
    suite_version: context.contract.suiteVersion,
    dataset_version: context.contract.datasetVersion,
    run_id: context.runId,
    feature_id: context.contract.featureId,
    benchmark_id: context.contract.benchmarkId,
    case_id: context.contract.caseId,
    repetition: context.repetition,
    model_id: context.model.modelId,
  };
}

function calculateStructuredResponseCostMicrousd(response: AIResponse): number {
  const cost = calculateKnownModelTokenCost(
    response.model,
    response.tokens.prompt,
    response.tokens.completion + response.tokens.thinking,
  );
  return Math.round(cost.totalCostCents * 10_000);
}

function hasExpectedRequestMetadata(
  response: AIResponse,
  expected: AIRequestMetadata,
): boolean {
  return (
    stableJsonStringify(response.requestMetadata) ===
    stableJsonStringify(expected)
  );
}

function buildStructuredMetricRows(
  context: StructuredRunContext,
  scores: readonly ObjectiveMetricScore[],
  contractValid: boolean,
): BenchmarkMetricRow[] {
  const identity = createBenchmarkIdentity(context);
  const contractMetric = createObjectiveMetric(
    {
      metricId: 'contract_validity',
      threshold: 1,
      critical: true,
      contributesToQuality: false,
    },
    contractValid ? 1 : 0,
  );
  return [...scores, contractMetric].map((metric) =>
    BenchmarkMetricRowSchema.parse({
      ...identity,
      metric_id: metric.metricId,
      metric_unit: 'ratio',
      value: metric.value,
      threshold: metric.threshold,
      passed: metric.passed,
      critical: metric.critical,
    }),
  );
}

function zeroObjectiveMetrics(
  definitions: readonly ObjectiveMetricDefinition[],
): ObjectiveMetricScore[] {
  return definitions.map((definition) => createObjectiveMetric(definition, 0));
}

function buildStructuredRunRow(
  context: StructuredRunContext,
  response: AIResponse,
  score: StructuredFinancialScore,
  providerContractValid: boolean,
): BenchmarkRunRow {
  const refused = isRefusalFinishReason(response.finishReason);
  const contractValid =
    !refused && providerContractValid && score.contractValid;
  const qualityScore = contractValid ? meanObjectiveMetrics(score.metrics) : 0;
  return BenchmarkRunRowSchema.parse({
    ...createBenchmarkIdentity(context),
    executor_type: 'gemini',
    provider_id: response.provider,
    sdk_version: GOOGLE_GENAI_SDK_VERSION,
    semantic_reasoning_level: context.contract.reasoningLevel,
    effective_thinking_setting:
      context.requestMetadata.effectiveThinkingSetting,
    sampling_settings_present:
      context.requestMetadata.samplingParametersPresent,
    prompt_hash: context.contract.promptHash,
    schema_hash: context.contract.schemaHash,
    fixture_provenance: context.contract.fixtureProvenance,
    status: refused ? 'refused' : contractValid ? 'success' : 'invalid',
    quality_score: qualityScore,
    contract_valid: contractValid,
    passed: contractValid && score.metrics.every((metric) => metric.passed),
    latency_ms: context.latencyMs,
    input_tokens: response.tokens.prompt,
    output_tokens: response.tokens.completion,
    thinking_tokens: response.tokens.thinking,
    calculated_cost_microusd: calculateStructuredResponseCostMicrousd(response),
    finish_reason: response.finishReason ?? null,
    error_class: refused
      ? 'refused'
      : providerContractValid
        ? contractValid
          ? 'none'
          : 'contract_invalid'
        : 'provider_contract',
  });
}

function buildStructuredFailureRunRow(
  context: StructuredRunContext,
  error: unknown,
): BenchmarkRunRow {
  const errorClass = classifyBenchmarkError(error);
  return BenchmarkRunRowSchema.parse({
    ...createBenchmarkIdentity(context),
    executor_type: 'gemini',
    provider_id: 'gemini',
    sdk_version: GOOGLE_GENAI_SDK_VERSION,
    semantic_reasoning_level: context.contract.reasoningLevel,
    effective_thinking_setting:
      context.requestMetadata.effectiveThinkingSetting,
    sampling_settings_present:
      context.requestMetadata.samplingParametersPresent,
    prompt_hash: context.contract.promptHash,
    schema_hash: context.contract.schemaHash,
    fixture_provenance: context.contract.fixtureProvenance,
    status: errorClass === 'timeout' ? 'timed_out' : 'failed',
    quality_score: 0,
    contract_valid: false,
    passed: false,
    latency_ms: context.latencyMs,
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    calculated_cost_microusd: 0,
    finish_reason: null,
    error_class: errorClass,
  });
}

async function runOneStructuredCase(
  options: StructuredFinancialBenchmarkOptions,
  contract: StructuredFinancialContract,
  model: BenchmarkModelConfig,
  repetition: number,
): Promise<{ run: BenchmarkRunRow; metrics: BenchmarkMetricRow[] }> {
  const now = options.now ?? Date.now;
  const requestMetadata = resolveGeminiRequestMetadata(
    model.modelId,
    contract.reasoningLevel,
    contract.thinkingBudget,
  );
  const startedAt = now();
  const baseContext = {
    contract,
    runId: options.runId,
    repetition,
    model,
    requestMetadata,
  };
  try {
    const response = await options.provider.getCompletion(
      contract.messages,
      contract.reasoningLevel,
      {
        model: model.modelId,
        ...(contract.temperature === undefined
          ? {}
          : { temperature: contract.temperature }),
        ...(contract.thinkingBudget === undefined
          ? {}
          : { thinkingBudget: contract.thinkingBudget }),
        ...(contract.maxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: contract.maxOutputTokens }),
        ...(contract.providerResponseSchema
          ? { responseSchema: contract.providerResponseSchema }
          : {}),
        retryTransientErrors: false,
      },
    );
    const context = {
      ...baseContext,
      latencyMs: Math.max(0, now() - startedAt),
    };
    const providerContractValid = hasExpectedRequestMetadata(
      response,
      requestMetadata,
    );
    const score = contract.scoreContent(response.content);
    const run = buildStructuredRunRow(
      context,
      response,
      score,
      providerContractValid,
    );
    return {
      run,
      metrics: buildStructuredMetricRows(
        context,
        score.metrics,
        run.contract_valid,
      ),
    };
  } catch (error) {
    const context = {
      ...baseContext,
      latencyMs: Math.max(0, now() - startedAt),
    };
    const scores = zeroObjectiveMetrics(contract.metricDefinitions);
    return {
      run: buildStructuredFailureRunRow(context, error),
      metrics: buildStructuredMetricRows(context, scores, false),
    };
  }
}

export async function runStructuredFinancialCase(
  options: StructuredFinancialBenchmarkOptions,
  contract: StructuredFinancialContract,
  model: BenchmarkModelConfig,
  repetition: number,
): Promise<StructuredFinancialBenchmarkResult> {
  validateBenchmarkRepetitions(repetition);
  const result = await runOneStructuredCase(
    options,
    contract,
    model,
    repetition,
  );
  return { runs: [result.run], metrics: result.metrics };
}

function validateBenchmarkRepetitions(repetitions: number): void {
  if (!Number.isInteger(repetitions) || repetitions < 1) {
    throw new Error('Benchmark repetitions must be a positive integer');
  }
}

export async function runStructuredFinancialBenchmark(
  options: StructuredFinancialBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const repetitions = options.repetitions ?? 1;
  validateBenchmarkRepetitions(repetitions);
  const runs: BenchmarkRunRow[] = [];
  const metrics: BenchmarkMetricRow[] = [];
  for (const contract of options.contracts) {
    for (let repetition = 1; repetition <= repetitions; repetition += 1) {
      for (const model of options.models ?? BENCHMARK_MODELS) {
        const result = await runOneStructuredCase(
          options,
          contract,
          model,
          repetition,
        );
        runs.push(result.run);
        metrics.push(...result.metrics);
      }
    }
  }
  return { runs, metrics };
}
