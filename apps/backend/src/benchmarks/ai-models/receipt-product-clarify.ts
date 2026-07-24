import { z } from 'zod';
import type {
  AIMessage,
  AIProvider,
  AIRequestMetadata,
  AIResponse,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import { calculateKnownModelTokenCost } from '../../lib/config/ai-pricing.config';
import {
  buildClarifyMessages,
  ClarifyMatchesResponseSchema,
  parseAndValidateClarifyMatches,
} from '../../services/receipt/product-clarify.core';
import { stripBoundsForGemini } from '../../services/receipt-parse.schema';
import type { ReceiptProductClarifyFixture } from './fixture';
import type { ReceiptProductClarifySuite } from './receipt-shopping-fixture';
import { hashBenchmarkContract } from './hash';
import {
  BENCHMARK_MODELS,
  GOOGLE_GENAI_SDK_VERSION,
  type BenchmarkModelConfig,
} from './model-matrix';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
} from './schemas';
import type {
  StructuredFinancialContract,
  StructuredFinancialScore,
} from './structured-financial-runner';
import { createObjectiveMetric } from './objective-scoring';
import { classifyBenchmarkError, isRefusalFinishReason } from './telemetry';

const FEATURE_ID = 'receipt-product-clarify';
const REASONING_LEVEL = 'low' as const;
const SAMPLING_TEMPERATURE = 0.2;
const RESPONSE_SCHEMA = stripBoundsForGemini(
  z.toJSONSchema(ClarifyMatchesResponseSchema),
) as Record<string, unknown>;

export interface ReceiptProductBenchmarkResult {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
}

export interface ReceiptProductBenchmarkOptions {
  provider: AIProvider;
  fixture: ReceiptProductClarifyFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

export interface ReceiptProductClarifySuiteBenchmarkOptions
  extends Omit<ReceiptProductBenchmarkOptions, 'fixture'> {
  fixture: ReceiptProductClarifySuite;
}

interface RunContext {
  fixture: ReceiptProductClarifyFixture;
  runId: string;
  repetition: number;
  model: BenchmarkModelConfig;
  messages: AIMessage[];
  promptHash: string;
  schemaHash: string;
  requestMetadata: AIRequestMetadata;
  latencyMs: number;
}

function createRunIdentity(context: RunContext) {
  return {
    suite_version: context.fixture.suite_version,
    dataset_version: context.fixture.dataset_version,
    run_id: context.runId,
    feature_id: FEATURE_ID,
    benchmark_id: context.fixture.benchmark_id,
    case_id: context.fixture.case_id,
    repetition: context.repetition,
    model_id: context.model.modelId,
  };
}

function parseClarifyContract(response: AIResponse): boolean {
  try {
    return ClarifyMatchesResponseSchema.safeParse(JSON.parse(response.content))
      .success;
  } catch {
    return false;
  }
}

function scoreClarifyContent(
  content: string,
  fixture: ReceiptProductClarifyFixture,
): number {
  const actual = parseAndValidateClarifyMatches(
    content,
    fixture.input.products,
  );
  const expected = fixture.expected.matches.map(({ id, canonical }) => ({
    id,
    prod: canonical,
  }));
  const correct = actual.filter(
    (match, index) =>
      match.id === expected[index]?.id && match.prod === expected[index]?.prod,
  ).length;
  return correct / expected.length;
}

function calculateResponseCostMicrousd(response: AIResponse): number {
  const costs = calculateKnownModelTokenCost(
    response.model,
    response.tokens.prompt,
    response.tokens.completion + response.tokens.thinking,
  );
  return Math.round(costs.totalCostCents * 10_000);
}

function createSuccessfulRunRow(
  context: RunContext,
  response: AIResponse,
): BenchmarkRunRow {
  const refused = isRefusalFinishReason(response.finishReason);
  const providerContractValid =
    JSON.stringify(response.requestMetadata) ===
    JSON.stringify(context.requestMetadata);
  const contractValid =
    !refused && providerContractValid && parseClarifyContract(response);
  const qualityScore = contractValid
    ? scoreClarifyContent(response.content, context.fixture)
    : 0;
  return BenchmarkRunRowSchema.parse({
    ...createRunIdentity(context),
    provider_id: response.provider,
    sdk_version: GOOGLE_GENAI_SDK_VERSION,
    semantic_reasoning_level: REASONING_LEVEL,
    effective_thinking_setting:
      context.requestMetadata.effectiveThinkingSetting,
    sampling_settings_present:
      context.requestMetadata.samplingParametersPresent,
    prompt_hash: context.promptHash,
    schema_hash: context.schemaHash,
    fixture_provenance: context.fixture.provenance.kind,
    status: refused ? 'refused' : contractValid ? 'success' : 'invalid',
    quality_score: qualityScore,
    contract_valid: contractValid,
    passed: contractValid && qualityScore === 1,
    latency_ms: context.latencyMs,
    input_tokens: response.tokens.prompt,
    output_tokens: response.tokens.completion,
    thinking_tokens: response.tokens.thinking,
    calculated_cost_microusd: calculateResponseCostMicrousd(response),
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

function createFailedRunRow(
  context: RunContext,
  error: unknown,
): BenchmarkRunRow {
  const errorClass = classifyBenchmarkError(error);
  return BenchmarkRunRowSchema.parse({
    ...createRunIdentity(context),
    provider_id: 'gemini',
    sdk_version: GOOGLE_GENAI_SDK_VERSION,
    semantic_reasoning_level: REASONING_LEVEL,
    effective_thinking_setting:
      context.requestMetadata.effectiveThinkingSetting,
    sampling_settings_present:
      context.requestMetadata.samplingParametersPresent,
    prompt_hash: context.promptHash,
    schema_hash: context.schemaHash,
    fixture_provenance: context.fixture.provenance.kind,
    status:
      errorClass === 'timeout'
        ? 'timed_out'
        : errorClass === 'refused'
          ? 'refused'
          : 'failed',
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

function createBenchmarkMetrics(run: BenchmarkRunRow): BenchmarkMetricRow[] {
  const identity = {
    suite_version: run.suite_version,
    dataset_version: run.dataset_version,
    run_id: run.run_id,
    feature_id: run.feature_id,
    benchmark_id: run.benchmark_id,
    case_id: run.case_id,
    repetition: run.repetition,
    model_id: run.model_id,
  };
  return [
    BenchmarkMetricRowSchema.parse({
      ...identity,
      metric_id: 'canonical_exact_match',
      metric_unit: 'ratio',
      value: run.quality_score,
      threshold: 1,
      passed: run.quality_score === 1,
      critical: false,
    }),
    BenchmarkMetricRowSchema.parse({
      ...identity,
      metric_id: 'contract_validity',
      metric_unit: 'ratio',
      value: run.contract_valid ? 1 : 0,
      threshold: 1,
      passed: run.contract_valid,
      critical: true,
    }),
  ];
}

async function runOneModel(
  options: ReceiptProductBenchmarkOptions,
  model: BenchmarkModelConfig,
  repetition: number,
): Promise<BenchmarkRunRow> {
  const now = options.now ?? Date.now;
  const messages = buildClarifyMessages(options.fixture.input.products);
  const requestMetadata = resolveGeminiRequestMetadata(
    model.modelId,
    REASONING_LEVEL,
  );
  const baseContext = {
    fixture: options.fixture,
    runId: options.runId,
    repetition,
    model,
    messages,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(RESPONSE_SCHEMA),
    requestMetadata,
  };
  const startedAt = now();
  try {
    const response = await options.provider.getCompletion(
      messages,
      REASONING_LEVEL,
      {
        model: model.modelId,
        temperature: SAMPLING_TEMPERATURE,
        responseSchema: RESPONSE_SCHEMA,
        retryTransientErrors: false,
      },
    );
    return createSuccessfulRunRow(
      { ...baseContext, latencyMs: Math.max(0, now() - startedAt) },
      response,
    );
  } catch (error) {
    return createFailedRunRow(
      { ...baseContext, latencyMs: Math.max(0, now() - startedAt) },
      error,
    );
  }
}

export async function runReceiptProductClarifyBenchmark(
  options: ReceiptProductBenchmarkOptions,
): Promise<ReceiptProductBenchmarkResult> {
  const repetitions = options.repetitions ?? 1;
  if (!Number.isInteger(repetitions) || repetitions < 1) {
    throw new Error('Benchmark repetitions must be a positive integer');
  }
  const runs: BenchmarkRunRow[] = [];
  for (let repetition = 1; repetition <= repetitions; repetition += 1) {
    for (const model of options.models ?? BENCHMARK_MODELS) {
      runs.push(await runOneModel(options, model, repetition));
    }
  }
  return { runs, metrics: runs.flatMap(createBenchmarkMetrics) };
}

export function toReceiptProductClarifyFixture(
  suite: ReceiptProductClarifySuite,
  fixtureCase: ReceiptProductClarifySuite['cases'][number],
): ReceiptProductClarifyFixture {
  return {
    suite_version: suite.suite_version,
    dataset_version: suite.dataset_version,
    expected_version: suite.expected_version,
    feature_id: suite.feature_id,
    benchmark_id: suite.benchmark_id,
    case_id: fixtureCase.case_id,
    provenance: suite.provenance,
    input: fixtureCase.input,
    expected: fixtureCase.expected,
  };
}

export function buildReceiptProductClarifyBenchmarkCase(
  suite: ReceiptProductClarifySuite,
  fixtureCase: ReceiptProductClarifySuite['cases'][number],
): StructuredFinancialContract {
  const fixture = toReceiptProductClarifyFixture(suite, fixtureCase);
  const messages = buildClarifyMessages(fixture.input.products);
  const metricDefinition = {
    metricId: 'canonical_exact_match',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  };
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: FEATURE_ID,
    benchmarkId: fixture.benchmark_id,
    caseId: fixture.case_id,
    fixtureProvenance: fixture.provenance.kind,
    reasoningLevel: REASONING_LEVEL,
    messages,
    temperature: SAMPLING_TEMPERATURE,
    providerResponseSchema: RESPONSE_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(RESPONSE_SCHEMA),
    metricDefinitions: [metricDefinition],
    scoreContent: (content): StructuredFinancialScore => {
      let contractValid = false;
      try {
        contractValid = ClarifyMatchesResponseSchema.safeParse(
          JSON.parse(content),
        ).success;
      } catch {
        contractValid = false;
      }
      const quality = contractValid ? scoreClarifyContent(content, fixture) : 0;
      return {
        contractValid,
        metrics: [createObjectiveMetric(metricDefinition, quality)],
      };
    },
  };
}

export async function runReceiptProductClarifySuiteBenchmark(
  options: ReceiptProductClarifySuiteBenchmarkOptions,
): Promise<ReceiptProductBenchmarkResult> {
  const result: ReceiptProductBenchmarkResult = { runs: [], metrics: [] };
  for (const fixtureCase of options.fixture.cases) {
    const current = await runReceiptProductClarifyBenchmark({
      ...options,
      fixture: toReceiptProductClarifyFixture(options.fixture, fixtureCase),
    });
    result.runs.push(...current.runs);
    result.metrics.push(...current.metrics);
  }
  return result;
}
