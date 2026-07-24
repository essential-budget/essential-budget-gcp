import { describe, expect, it, mock } from 'bun:test';
import { z } from 'zod';
import type {
  AIMessage,
  AIProvider,
  CompletionConfig,
  ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import {
  receiptParseJsonSchema,
  receiptParseResultSchema,
  stripBoundsForGemini,
  type ReceiptParseResult,
} from '../../services/receipt-parse.schema';
import {
  buildClarifyMessages,
  ClarifyMatchesResponseSchema,
} from '../../services/receipt/product-clarify.core';
import { SuggestModelResponseSchema } from '../../services/shopping/product-mapping-suggest.core';
import { recipeScanResultSchema } from '../../services/shopping/recipe-scan.core';
import {
  buildProductFlowMapBenchmarkCase,
  runProductFlowMapBenchmark,
  scoreProductFlowMapContent,
} from '../../benchmarks/ai-models/product-flow-map';
import {
  buildReceiptParseBenchmarkCase,
  runReceiptParseBenchmark,
  scoreReceiptParseContent,
} from '../../benchmarks/ai-models/receipt-parse';
import { runReceiptProductClarifySuiteBenchmark } from '../../benchmarks/ai-models/receipt-product-clarify';
import {
  loadProductFlowMapFixture,
  loadReceiptParseBenchmarkFixture,
  loadReceiptProductClarifyCases,
  loadRecipeScanFixture,
  renderRecipeScanBenchmarkSource,
  ReceiptParseBenchmarkFixtureSchema,
  type ReceiptParseBenchmarkCase,
} from '../../benchmarks/ai-models/receipt-shopping-fixture';
import { renderSyntheticDocument } from '../../benchmarks/ai-models/synthetic-document-renderer';
import {
  buildRecipeScanBenchmarkCase,
  runRecipeScanBenchmark,
  scoreRecipeScanContent,
} from '../../benchmarks/ai-models/recipe-scan';
import { hashBenchmarkContract } from '../../benchmarks/ai-models/hash';

interface CapturedRequest {
  messages: AIMessage[];
  level: ReasoningLevel;
  config?: CompletionConfig;
}

function createBenchmarkProvider(
  resolveContent: (messages: readonly AIMessage[]) => string,
  requests: CapturedRequest[] = [],
): AIProvider {
  return {
    providerId: 'gemini-fixture',
    getCompletion: mock(
      async (
        messages: AIMessage[],
        level: ReasoningLevel,
        config?: CompletionConfig,
      ) => {
        requests.push({ messages, level, config });
        const model = config?.model ?? 'gemini-3.5-flash';
        return {
          content: resolveContent(messages),
          tokens: { prompt: 100, completion: 30, thinking: 10, total: 140 },
          provider: 'gemini',
          model,
          finishReason: 'STOP',
          requestMetadata: resolveGeminiRequestMetadata(
            model,
            level,
            config?.thinkingBudget,
          ),
        };
      },
    ),
    getModelForLevel: () => 'gemini-3.5-flash',
    estimateTokens: (text: string) => Math.ceil(text.length / 4),
  } as unknown as AIProvider;
}

function findBenchmarkMetric(
  metrics: Array<{ metric_id: string; value: number }>,
  metricId: string,
): number {
  const metric = metrics.find((candidate) => candidate.metric_id === metricId);
  if (!metric) throw new Error(`Missing metric ${metricId}`);
  return metric.value;
}

function completeReceiptParseResult(
  fixtureCase: ReceiptParseBenchmarkCase,
): ReceiptParseResult {
  return receiptParseResultSchema.parse({
    merchant: null,
    storeAddressRaw: null,
    storeCity: null,
    storeState: null,
    storePostal: null,
    storeCountry: null,
    receiptDate: null,
    subtotalCents: null,
    taxCents: null,
    tipCents: null,
    totalCents: null,
    currency: null,
    confidence: fixtureCase.expected.minConfidence ?? 0.99,
    ...fixtureCase.expected,
    lineItems: Array.from(
      {
        length: Math.max(
          fixtureCase.expected.lineItemCount ?? 0,
          fixtureCase.expected.lineItems?.length ?? 0,
        ),
      },
      (_, index) => {
        const line = fixtureCase.expected.lineItems?.[index];
        return {
          lineNo: line?.lineNo ?? index + 1,
          rawText: `Synthetic line ${line?.lineNo ?? index + 1}`,
          name: null,
          brand: null,
          canonicalProduct: null,
          quantity: null,
          unit: null,
          unitPriceCents: null,
          totalPriceCents: 0,
          isDiscount: false,
          taxabilityCode: null,
          categoryHint: null,
          ...line,
        };
      },
    ),
  });
}

describe('receipt and shopping benchmark fixtures', () => {
  it('loads only attributed or generated public-safe versioned inputs', async () => {
    const [receipt, clarify, flowMap, recipe] = await Promise.all([
      loadReceiptParseBenchmarkFixture(),
      loadReceiptProductClarifyCases(),
      loadProductFlowMapFixture(),
      loadRecipeScanFixture(),
    ]);

    expect(receipt.cases).toHaveLength(16);
    expect(receipt.cases.every((value) => value.provenance.public_safe)).toBe(
      true,
    );
    expect(
      receipt.cases.every(
        (value) => value.provenance.kind === 'public_attributed',
      ),
    ).toBe(true);
    expect(clarify.provenance.public_safe).toBe(true);
    expect(flowMap.provenance.public_safe).toBe(true);
    expect(recipe.provenance).toMatchObject({
      kind: 'generated',
      public_safe: true,
    });

    const invalidReceiptFixture = {
      suite_version: receipt.suite_version,
      dataset_version: receipt.dataset_version,
      expected_version: receipt.expected_version,
      feature_id: receipt.feature_id,
      benchmark_id: receipt.benchmark_id,
      schema_hash: receipt.schema_hash,
      cases: receipt.cases.map(
        ({ case_id, format, segment_count, prompt_hash, provenance }) => ({
          case_id,
          format,
          segment_count: format === 'pdf' ? 2 : segment_count,
          prompt_hash,
          provenance,
        }),
      ),
    };
    expect(
      ReceiptParseBenchmarkFixtureSchema.safeParse(invalidReceiptFixture)
        .success,
    ).toBe(false);
  });

  it('locks every receipt, clarification, mapping, and recipe production contract', async () => {
    const [receipt, clarify, flowMap, recipe] = await Promise.all([
      loadReceiptParseBenchmarkFixture(),
      loadReceiptProductClarifyCases(),
      loadProductFlowMapFixture(),
      loadRecipeScanFixture(),
    ]);

    for (const fixtureCase of receipt.cases) {
      const contract = buildReceiptParseBenchmarkCase(receipt, fixtureCase);
      expect(contract.promptHash).toBe(fixtureCase.prompt_hash);
      expect(contract.schemaHash).toBe(receipt.schema_hash);
    }
    expect(hashBenchmarkContract(receiptParseJsonSchema)).toBe(
      receipt.schema_hash,
    );

    for (const fixtureCase of clarify.cases) {
      expect(
        hashBenchmarkContract(buildClarifyMessages(fixtureCase.input.products)),
      ).toBe(fixtureCase.prompt_hash);
    }
    expect(
      hashBenchmarkContract(
        stripBoundsForGemini(z.toJSONSchema(ClarifyMatchesResponseSchema)),
      ),
    ).toBe(clarify.schema_hash);

    for (const fixtureCase of flowMap.cases) {
      const contract = buildProductFlowMapBenchmarkCase(flowMap, fixtureCase);
      expect(contract.promptHash).toBe(fixtureCase.prompt_hash);
      expect(contract.schemaHash).toBe(flowMap.schema_hash);
    }
    expect(
      hashBenchmarkContract(
        stripBoundsForGemini(z.toJSONSchema(SuggestModelResponseSchema)),
      ),
    ).toBe(flowMap.schema_hash);

    for (const fixtureCase of recipe.cases) {
      const rendered = await renderRecipeScanBenchmarkSource(fixtureCase);
      const contract = await buildRecipeScanBenchmarkCase(recipe, fixtureCase);
      expect(rendered.sourceSha256).toBe(fixtureCase.source_sha256);
      expect(contract.promptHash).toBe(fixtureCase.prompt_hash);
      expect(contract.schemaHash).toBe(recipe.schema_hash);
    }
    expect(
      hashBenchmarkContract(
        stripBoundsForGemini(z.toJSONSchema(recipeScanResultSchema)),
      ),
    ).toBe(recipe.schema_hash);
  });

  it('renders wrapped multi-page images and rejects an empty source', async () => {
    const rendered = await renderSyntheticDocument({
      format: 'image',
      printedPages: [
        [
          'This intentionally long synthetic line contains enough separate words to exercise deterministic wrapping across the benchmark renderer width.',
        ],
        ['Second page'],
      ],
    });

    expect(rendered.kind).toBe('image');
    if (rendered.kind === 'image') {
      expect(rendered.imageBase64.length).toBeGreaterThan(0);
      expect(rendered.additionalImagesBase64).toHaveLength(1);
    }
    await expect(
      renderSyntheticDocument({ format: 'image', printedPages: [] }),
    ).rejects.toThrow('must contain at least one page');
  });
});

describe('receipt and shopping objective scoring', () => {
  it('reuses the existing receipt golden scorer and emits tabular model rows', async () => {
    const fixture = await loadReceiptParseBenchmarkFixture();
    const contentByPrompt = new Map(
      fixture.cases.map((fixtureCase) => {
        const contract = buildReceiptParseBenchmarkCase(fixture, fixtureCase);
        return [
          contract.promptHash,
          JSON.stringify(completeReceiptParseResult(fixtureCase)),
        ];
      }),
    );
    const provider = createBenchmarkProvider((messages) => {
      const content = contentByPrompt.get(hashBenchmarkContract(messages));
      if (!content) throw new Error('Unknown receipt fixture prompt');
      return content;
    });
    const result = await runReceiptParseBenchmark({
      provider,
      fixture,
      runId: 'receipt-parse-fixture-run',
    });

    expect(result.runs).toHaveLength(fixture.cases.length * 3);
    expect(result.runs.every((run) => run.passed)).toBe(true);
    expect(result.metrics.every((metric) => metric.value === 1)).toBe(true);
    const damaged = completeReceiptParseResult(fixture.cases[0]);
    damaged.merchant = 'Wrong merchant';
    expect(
      scoreReceiptParseContent(
        JSON.stringify(damaged),
        fixture.cases[0],
      ).metrics.some((metric) => metric.value < 1),
    ).toBe(true);
    expect(
      scoreReceiptParseContent('not json', fixture.cases[0]).contractValid,
    ).toBe(false);
  });

  it('scores clarification, candidate-only Flow mapping, and recipe abstention', async () => {
    const [clarify, flowMap, recipe] = await Promise.all([
      loadReceiptProductClarifyCases(),
      loadProductFlowMapFixture(),
      loadRecipeScanFixture(),
    ]);
    const clarifyProvider = createBenchmarkProvider((messages) => {
      const prompt = messages.map((message) => message.content).join('\n');
      const fixtureCase = clarify.cases.find((candidate) =>
        candidate.input.products.some((product) => prompt.includes(product.nm)),
      );
      if (!fixtureCase) throw new Error('Unknown clarification fixture prompt');
      return JSON.stringify({
        matches: fixtureCase.expected.matches.map(({ id, canonical }) => ({
          id,
          canonical,
        })),
      });
    });
    const clarifyResult = await runReceiptProductClarifySuiteBenchmark({
      provider: clarifyProvider,
      fixture: clarify,
      runId: 'clarify-suite-run',
    });
    expect(clarifyResult.runs).toHaveLength(clarify.cases.length * 3);
    expect(clarifyResult.runs.every((run) => run.passed)).toBe(true);

    const flowProvider = createBenchmarkProvider((messages) => {
      const prompt = messages.map((message) => message.content).join('\n');
      const fixtureCase = flowMap.cases.find((candidate) =>
        candidate.input.products.some((product) => prompt.includes(product.nm)),
      );
      if (!fixtureCase) throw new Error('Unknown Flow fixture prompt');
      return JSON.stringify(fixtureCase.expected.response);
    });
    const flowResult = await runProductFlowMapBenchmark({
      provider: flowProvider,
      fixture: flowMap,
      runId: 'flow-map-run',
    });
    expect(flowResult.runs.every((run) => run.passed)).toBe(true);
    const transferResponse = JSON.stringify({
      suggestions: [{ product: 1, flow: 1, confidence: 0.9 }],
    });
    expect(
      scoreProductFlowMapContent(
        transferResponse,
        flowMap.cases[1],
      ).metrics.find((metric) => metric.metricId === 'no_transfer_flow')?.value,
    ).toBe(0);
    expect(
      scoreProductFlowMapContent('not json', flowMap.cases[0]).contractValid,
    ).toBe(false);

    const responseByPrompt = new Map<string, string>();
    for (const fixtureCase of recipe.cases) {
      const contract = await buildRecipeScanBenchmarkCase(recipe, fixtureCase);
      responseByPrompt.set(
        contract.promptHash,
        JSON.stringify(fixtureCase.expected.response),
      );
      const score = scoreRecipeScanContent(
        JSON.stringify(fixtureCase.expected.response),
        fixtureCase,
      );
      expect(score.contractValid).toBe(true);
      expect(score.metrics.every((metric) => metric.value === 1)).toBe(true);
    }
    const emptyExpectedRecipe = {
      ...recipe.cases[0],
      expected: {
        ...recipe.cases[0].expected,
        response: {
          ...recipe.cases[0].expected.response,
          ingredients: [],
        },
      },
    };
    const emptyIngredientScore = scoreRecipeScanContent(
      JSON.stringify(emptyExpectedRecipe.expected.response),
      emptyExpectedRecipe,
    );
    expect(
      emptyIngredientScore.metrics.find(
        (metric) => metric.metricId === 'ingredient_field_accuracy',
      )?.value,
    ).toBe(1);
    expect(
      scoreRecipeScanContent('not json', recipe.cases[0]).contractValid,
    ).toBe(false);
    const recipeProvider = createBenchmarkProvider((messages) => {
      const content = responseByPrompt.get(hashBenchmarkContract(messages));
      if (!content) throw new Error('Unknown recipe fixture prompt');
      return content;
    });
    const recipeResult = await runRecipeScanBenchmark({
      provider: recipeProvider,
      fixture: recipe,
      runId: 'recipe-scan-run',
    });
    expect(recipeResult.runs).toHaveLength(recipe.cases.length * 3);
    expect(recipeResult.runs.every((run) => run.passed)).toBe(true);
    expect(findBenchmarkMetric(recipeResult.metrics, 'recipe_decision')).toBe(
      1,
    );
  });
});
