import { afterEach, describe, expect, it } from 'bun:test';
import {
  encodeCsvPrimitive,
  serializeCsvRows,
} from '../../benchmarks/ai-models/csv';
import {
  FixtureProvenanceSchema,
  validateFixtureProvenance,
} from '../../benchmarks/ai-models/fixture';
import {
  assertLiveBenchmarkAllowed,
  BENCHMARK_MAX_CONCURRENCY,
  benchmarkRuntimeFromEnvironment,
  reserveBenchmarkCost,
} from '../../benchmarks/ai-models/live-guard';
import {
  BENCHMARK_MODEL_IDS,
  GOOGLE_GENAI_SDK_VERSION,
} from '../../benchmarks/ai-models/model-matrix';
import {
  BenchmarkRunRowSchema,
  BenchmarkSummaryRowSchema,
} from '../../benchmarks/ai-models/schemas';
import { classifyBenchmarkError } from '../../benchmarks/ai-models/telemetry';

const originalGeminiApiKey = process.env.GEMINI_API_KEY;
const originalBenchmarkRuntimeEnvironment = {
  CI: process.env.CI,
  NODE_ENV: process.env.NODE_ENV,
  TEST_AI_MOCK: process.env.TEST_AI_MOCK,
  AI_PROVIDER: process.env.AI_PROVIDER,
};

afterEach(() => {
  if (originalGeminiApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalGeminiApiKey;
  for (const [name, value] of Object.entries(
    originalBenchmarkRuntimeEnvironment,
  )) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('benchmark model and SDK matrix', () => {
  it('pins the approved stable model IDs without moving aliases', () => {
    expect(BENCHMARK_MODEL_IDS).toEqual([
      'gemini-3.5-flash',
      // Fleet flash model 2026-08-10 to 2026-08-18; kept because the accepted
      // artifact's runs carry it.
      'gemini-3.6-flash',
      // Fleet flash model 2026-08-18 to 2026-09-17.
      'gemini-3.7-flash',
      // Fleet flash model since 2026-09-17 (owner direction).
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      // Pro-tier candidate added on owner direction 2026-08-05 after the
      // production account-collapse incident (D-038).
      'gemini-3.1-pro-preview',
    ]);
    expect(
      BENCHMARK_MODEL_IDS.every((model) => !model.endsWith('-latest')),
    ).toBe(true);
  });

  it('keeps recorded SDK provenance synchronized with the installed dependency', async () => {
    const backendPackage = (await Bun.file(
      new URL('../../../package.json', import.meta.url),
    ).json()) as { dependencies: Record<string, string> };

    expect(backendPackage.dependencies['@google/genai']).toBe(
      `^${GOOGLE_GENAI_SDK_VERSION}`,
    );
  });
});

describe('benchmark fixture provenance and production prompt reuse', () => {
  it('rejects unclassified, private, and unattributed public fixture provenance', () => {
    expect(() => validateFixtureProvenance({ public_safe: true })).toThrow();
    expect(() =>
      validateFixtureProvenance({
        kind: 'private',
        public_safe: true,
        description: 'not allowed',
      }),
    ).toThrow();
    expect(
      FixtureProvenanceSchema.safeParse({
        kind: 'public_attributed',
        public_safe: true,
        description: 'missing attribution',
      }).success,
    ).toBe(false);
  });
});

describe('live benchmark guard', () => {
  const productionRuntime = {
    ci: false,
    nodeEnv: 'production',
    testAiMock: false,
    providerMode: 'gemini',
  };
  const validOptions = {
    live: true,
    apiKey: 'x'.repeat(24),
    maxCostUsd: 1,
    concurrency: 1,
    repetitions: 1,
    runtime: productionRuntime,
  };

  it('requires every explicit paid-execution control', () => {
    expect(() =>
      assertLiveBenchmarkAllowed({ ...validOptions, live: false }),
    ).toThrow('--live');
    expect(() =>
      assertLiveBenchmarkAllowed({ ...validOptions, apiKey: undefined }),
    ).toThrow('GEMINI_API_KEY');
    expect(() =>
      assertLiveBenchmarkAllowed({ ...validOptions, maxCostUsd: 0 }),
    ).toThrow('--max-cost-usd');
    expect(() =>
      assertLiveBenchmarkAllowed({ ...validOptions, concurrency: 0 }),
    ).toThrow('concurrency');
    expect(() =>
      assertLiveBenchmarkAllowed({ ...validOptions, repetitions: undefined }),
    ).toThrow('repetitions');
  });

  it('rejects CI, test, mock, and stub execution modes', () => {
    const forbiddenRuntimes = [
      { ...productionRuntime, ci: true },
      { ...productionRuntime, nodeEnv: 'test' },
      { ...productionRuntime, testAiMock: true },
      { ...productionRuntime, providerMode: 'mock' },
      { ...productionRuntime, providerMode: 'stub' },
    ];

    for (const runtime of forbiddenRuntimes) {
      expect(() =>
        assertLiveBenchmarkAllowed({ ...validOptions, runtime }),
      ).toThrow('disabled');
    }
  });

  it('bounds concurrency, repetitions, and cost before scheduling', () => {
    expect(() =>
      assertLiveBenchmarkAllowed({
        ...validOptions,
        concurrency: BENCHMARK_MAX_CONCURRENCY + 1,
      }),
    ).toThrow('concurrency');

    const initial = assertLiveBenchmarkAllowed(validOptions);
    const first = reserveBenchmarkCost(initial, 750_000);
    expect(first?.scheduledCostMicrousd).toBe(750_000);
    expect(reserveBenchmarkCost(first!, 250_001)).toBeNull();
    expect(() => reserveBenchmarkCost(initial, -1)).toThrow('non-negative');
  });

  it('reads the runtime guard inputs from the environment', () => {
    process.env.CI = 'false';
    process.env.NODE_ENV = 'production';
    process.env.TEST_AI_MOCK = 'false';
    process.env.AI_PROVIDER = 'gemini';

    expect(benchmarkRuntimeFromEnvironment()).toEqual(productionRuntime);
  });
});

describe('benchmark telemetry classification', () => {
  it('classifies safe error categories without recording messages', () => {
    expect(classifyBenchmarkError({ name: 'AbortError' })).toBe('timeout');
    expect(classifyBenchmarkError(new Error('request timed out'))).toBe(
      'timeout',
    );
    expect(classifyBenchmarkError(new Error('safety refusal'))).toBe('refused');
    expect(classifyBenchmarkError(new Error('network unavailable'))).toBe(
      'provider',
    );
    expect(classifyBenchmarkError('not an Error')).toBe('unknown');
  });
});

describe('benchmark schemas and CSV', () => {
  it('uses RFC 4180 primitive encoding and CRLF rows', () => {
    expect(encodeCsvPrimitive('plain')).toBe('plain');
    expect(encodeCsvPrimitive('comma,value')).toBe('"comma,value"');
    expect(encodeCsvPrimitive('quote"value')).toBe('"quote""value"');
    expect(encodeCsvPrimitive(null)).toBe('');
    expect(
      serializeCsvRows(
        ['model', 'passed', 'note'],
        [{ model: 'gemini-3.6-flash', passed: true, note: 'a,b' }],
      ),
    ).toBe('model,passed,note\r\ngemini-3.6-flash,true,"a,b"\r\n');
  });

  it('validates every call outcome without accepting completion text', () => {
    const base = {
      suite_version: '1.0.0',
      dataset_version: 'core-1.0.0',
      run_id: 'schema-test',
      feature_id: 'product-flow-map',
      benchmark_id: 'canonical-product-exact-match',
      case_id: 'synthetic-001',
      repetition: 1,
      model_id: 'gemini-3.5-flash' as const,
      provider_id: 'gemini',
      sdk_version: GOOGLE_GENAI_SDK_VERSION,
      semantic_reasoning_level: 'low' as const,
      effective_thinking_setting: 'model-default',
      sampling_settings_present: true,
      prompt_hash: 'a'.repeat(64),
      schema_hash: 'b'.repeat(64),
      fixture_provenance: 'synthetic' as const,
      quality_score: 1,
      contract_valid: true,
      passed: true,
      latency_ms: 10,
      input_tokens: 10,
      output_tokens: 5,
      thinking_tokens: 2,
      calculated_cost_microusd: 50,
      finish_reason: 'STOP',
    };
    const outcomes = [
      { status: 'success', error_class: 'none' },
      { status: 'invalid', error_class: 'contract_invalid' },
      { status: 'refused', error_class: 'refused' },
      { status: 'timed_out', error_class: 'timeout' },
      { status: 'failed', error_class: 'provider' },
    ] as const;

    for (const outcome of outcomes) {
      expect(
        BenchmarkRunRowSchema.safeParse({ ...base, ...outcome }).success,
      ).toBe(true);
    }
    expect(
      BenchmarkRunRowSchema.safeParse({
        ...base,
        status: 'success',
        error_class: 'none',
        completion_text: 'must stay private',
      }).success,
    ).toBe(false);
  });

  it('validates a chart-ready summary row', () => {
    expect(
      BenchmarkSummaryRowSchema.safeParse({
        suite_version: '1.0.0',
        dataset_version: 'core-1.0.0',
        run_id: 'summary-test',
        feature_id: 'product-flow-map',
        benchmark_id: 'canonical-product-exact-match',
        model_id: 'gemini-3.6-flash',
        metric_id: 'canonical_exact_match',
        metric_unit: 'ratio',
        sample_count: 3,
        mean: 1,
        median: 1,
        standard_deviation: 0,
        p95: 1,
        minimum: 1,
        maximum: 1,
        pass_rate: 1,
        threshold: 1,
        eligible: true,
      }).success,
    ).toBe(true);
  });
});
