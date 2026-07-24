import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { AIMessage } from '../../lib/ai-providers/base.provider';
import { GeminiProvider } from '../../lib/ai-providers/gemini.provider';
import { buildClarifyMessages } from '../../services/receipt/product-clarify.core';
import {
  encodeCsvPrimitive,
  serializeCsvRows,
} from '../../benchmarks/ai-models/csv';
import {
  FixtureProvenanceSchema,
  loadReceiptProductClarifyFixture,
  validateFixtureProvenance,
} from '../../benchmarks/ai-models/fixture';
import { hashBenchmarkContract } from '../../benchmarks/ai-models/hash';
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
import { runReceiptProductClarifyBenchmark } from '../../benchmarks/ai-models/receipt-product-clarify';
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
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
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
  it('loads a versioned synthetic fixture with expected facts and invariants', async () => {
    const fixture = await loadReceiptProductClarifyFixture();

    expect(fixture.provenance.kind).toBe('synthetic');
    expect(fixture.provenance.public_safe).toBe(true);
    expect(fixture.expected_version).toBe('1.0.0');
    expect(fixture.expected.matches).toHaveLength(1);
    expect(fixture.expected.invariants.length).toBeGreaterThan(0);
  });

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

  it('locks the directly invoked production prompt builder fingerprint', async () => {
    const fixture = await loadReceiptProductClarifyFixture();
    const messages = buildClarifyMessages(fixture.input.products);

    expect(hashBenchmarkContract(messages)).toBe(
      '87c29a54ff8b6d259c4b5eed87f948eafcccc9a005a54999518495c477806f86',
    );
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
      feature_id: 'receipt-product-clarify',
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
        feature_id: 'receipt-product-clarify',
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

describe('receipt product clarification benchmark vertical', () => {
  it('runs production prompt/provider/schema/parser contracts for every model', async () => {
    process.env.GEMINI_API_KEY = 'test-key-never-sent';
    const requests: Array<{
      model: string;
      contents: Array<{ parts: Array<{ text?: string }> }>;
      config: Record<string, unknown>;
    }> = [];
    const generateContent = mock(async (request: (typeof requests)[number]) => {
      requests.push(request);
      return {
        text: JSON.stringify({
          matches: [{ id: 'synthetic-line-001', canonical: 'facial tissue' }],
        }),
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 20,
          thoughtsTokenCount: 5,
        },
        candidates: [{ finishReason: 'STOP' }],
      };
    });
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });
    const fixture = await loadReceiptProductClarifyFixture();
    let tick = 0;

    const result = await runReceiptProductClarifyBenchmark({
      provider,
      fixture,
      runId: 'deterministic-core-test',
      now: () => tick++,
    });

    expect(result.runs).toHaveLength(3);
    expect(result.metrics).toHaveLength(6);
    expect(result.runs.every((row) => row.passed)).toBe(true);
    expect(result.runs.map((row) => row.model_id)).toEqual([
      ...BENCHMARK_MODEL_IDS,
    ]);
    expect(result.runs.map((row) => row.effective_thinking_setting)).toEqual([
      'model-default',
      'level:medium',
      'level:minimal',
    ]);
    expect(result.runs.map((row) => row.sampling_settings_present)).toEqual([
      true,
      false,
      false,
    ]);
    expect(requests[0]?.config.temperature).toBe(0.2);
    expect(requests[1]?.config.temperature).toBeUndefined();
    expect(requests[2]?.config.temperature).toBeUndefined();
    expect(
      requests.every(
        (request) => request.config.responseJsonSchema !== undefined,
      ),
    ).toBe(true);
    const productionMessages: AIMessage[] = buildClarifyMessages(
      fixture.input.products,
    );
    expect(requests[0]?.config.systemInstruction).toBe(
      productionMessages[0]?.content,
    );
    expect(JSON.stringify(result)).not.toContain('"matches"');
  });

  it('preserves failed model rows and continues the matrix without retry', async () => {
    process.env.GEMINI_API_KEY = 'test-key-never-sent';
    const generateContent = mock(
      async (request: { model: string }): Promise<Record<string, unknown>> => {
        if (request.model === 'gemini-3.6-flash') {
          throw new Error('provider unavailable');
        }
        return {
          text: JSON.stringify({
            matches: [{ id: 'synthetic-line-001', canonical: 'facial tissue' }],
          }),
          usageMetadata: {
            promptTokenCount: 100,
            candidatesTokenCount: 20,
            thoughtsTokenCount: 0,
          },
          candidates: [{ finishReason: 'STOP' }],
        };
      },
    );
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });
    const fixture = await loadReceiptProductClarifyFixture();
    const errorLog = spyOn(console, 'error').mockImplementation(() => {});
    let tick = 0;

    try {
      const result = await runReceiptProductClarifyBenchmark({
        provider,
        fixture,
        runId: 'partial-results-test',
        now: () => tick++,
      });

      expect(result.runs).toHaveLength(3);
      expect(result.runs.map((row) => row.status)).toEqual([
        'success',
        'failed',
        'success',
      ]);
      expect(generateContent).toHaveBeenCalledTimes(3);
      expect(result.metrics).toHaveLength(6);
    } finally {
      errorLog.mockRestore();
    }
  });

  it('records invalid response contracts without exposing completion text', async () => {
    process.env.GEMINI_API_KEY = 'test-key-never-sent';
    const generateContent = mock(async () => ({
      text: '{invalid-json',
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 5,
        thoughtsTokenCount: 0,
      },
      candidates: [{ finishReason: 'STOP' }],
    }));
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });
    const fixture = await loadReceiptProductClarifyFixture();

    const result = await runReceiptProductClarifyBenchmark({
      provider,
      fixture,
      models: [
        {
          modelId: 'gemini-3.5-flash',
          baseline: true,
        },
      ],
      runId: 'invalid-contract-test',
    });

    expect(result.runs[0]?.status).toBe('invalid');
    expect(result.runs[0]?.error_class).toBe('contract_invalid');
    expect(JSON.stringify(result)).not.toContain('{invalid-json');
  });

  it('rejects non-positive repetition counts before provider execution', async () => {
    const fixture = await loadReceiptProductClarifyFixture();

    await expect(
      runReceiptProductClarifyBenchmark({
        provider: {} as GeminiProvider,
        fixture,
        repetitions: 0,
        runId: 'invalid-repetition-test',
      }),
    ).rejects.toThrow('positive integer');
  });
});
