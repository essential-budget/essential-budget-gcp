import { describe, expect, it, mock } from 'bun:test';
import { PIXEL_PINS_ENFORCED } from '../../benchmarks/ai-models/hash';
import type {
  AIMessage,
  AIProvider,
  CompletionConfig,
  ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import {
  IconMetadataFixtureSchema,
  loadCreativeBenchmarkFixtures,
  renderGeneratedIconFixture,
  ThemeColorsFixtureSchema,
} from '../../benchmarks/ai-models/creative-fixture';
import { hashBenchmarkContract } from '../../benchmarks/ai-models/hash';
import { BENCHMARK_MODELS } from '../../benchmarks/ai-models/model-matrix';
import {
  buildIconMetadataBenchmarkCase,
  runIconMetadataBenchmark,
  scoreIconMetadataContent,
} from '../../benchmarks/ai-models/icon-metadata';
import {
  buildThemeColorsBenchmarkCase,
  runThemeColorsBenchmark,
  scoreThemeColorsContent,
} from '../../benchmarks/ai-models/theme-colors';
import {
  THEME_COLORS_ANSWER_TOKENS,
  THEME_COLORS_MAX_OUTPUT_TOKENS,
  THEME_COLORS_THINKING_BUDGET,
} from '../../services/theme-colors.core';

interface CapturedRequest {
  messages: AIMessage[];
  level: ReasoningLevel;
  config?: CompletionConfig;
}

function createCreativeProvider(
  contentByPrompt: ReadonlyMap<string, string>,
  requests: CapturedRequest[],
): AIProvider {
  return {
    providerId: 'gemini-creative-fixture',
    getCompletion: mock(
      async (
        messages: AIMessage[],
        level: ReasoningLevel,
        config?: CompletionConfig,
      ) => {
        requests.push({ messages, level, config });
        const content = contentByPrompt.get(hashBenchmarkContract(messages));
        if (!content) throw new Error('Unknown creative fixture prompt');
        const model = config?.model ?? 'gemini-3.5-flash';
        return {
          content,
          tokens: { prompt: 80, completion: 40, thinking: 5, total: 125 },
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

function findCreativeMetric(
  metrics: ReadonlyArray<{ metricId: string; value: number }>,
  metricId: string,
): number {
  const metric = metrics.find((candidate) => candidate.metricId === metricId);
  if (!metric) throw new Error(`Missing metric ${metricId}`);
  return metric.value;
}

describe('creative benchmark fixtures and production contracts', () => {
  it('loads only public-safe synthetic/generated data with locked image provenance', async () => {
    const { themes, icons } = await loadCreativeBenchmarkFixtures();
    expect(themes.cases).toHaveLength(4);
    expect(themes.provenance).toMatchObject({
      kind: 'synthetic',
      public_safe: true,
    });
    expect(icons.cases.map((fixtureCase) => fixtureCase.feature_id)).toEqual([
      'icon-metadata-text',
      'icon-metadata-vision',
    ]);
    expect(
      icons.cases.every((fixtureCase) => fixtureCase.provenance.public_safe),
    ).toBe(true);
    const vision = icons.cases.find(
      (fixtureCase) => fixtureCase.feature_id === 'icon-metadata-vision',
    )!;
    const rendered = await renderGeneratedIconFixture(vision);
    expect(rendered.imageSha256).toBe(vision.line_art!.png_sha256);
    expect(
      Buffer.from(rendered.imageBase64, 'base64').subarray(1, 4).toString(),
    ).toBe('PNG');

    expect(
      ThemeColorsFixtureSchema.safeParse({
        ...themes,
        provenance: { ...themes.provenance, public_safe: false },
      }).success,
    ).toBe(false);
    expect(
      IconMetadataFixtureSchema.safeParse({
        ...icons,
        cases: icons.cases.map((fixtureCase) => ({
          ...fixtureCase,
          line_art:
            fixtureCase.feature_id === 'icon-metadata-text'
              ? vision.line_art
              : undefined,
        })),
      }).success,
    ).toBe(false);
    expect(
      IconMetadataFixtureSchema.safeParse({
        ...icons,
        cases: icons.cases.map((fixtureCase) =>
          fixtureCase.feature_id === 'icon-metadata-text'
            ? {
                ...fixtureCase,
                benchmark_id: 'vision-visible-shape-facts',
              }
            : fixtureCase,
        ),
      }).success,
    ).toBe(false);
    expect(
      IconMetadataFixtureSchema.safeParse({
        ...icons,
        cases: icons.cases.map((fixtureCase) =>
          fixtureCase.feature_id === 'icon-metadata-text'
            ? { ...fixtureCase, provenance: vision.provenance }
            : fixtureCase,
        ),
      }).success,
    ).toBe(false);

    await expect(
      renderGeneratedIconFixture({
        ...vision,
        line_art: {
          ...vision.line_art!,
          svg: `${vision.line_art!.svg} `,
        },
      }),
    ).rejects.toThrow('Icon SVG provenance drifted');
    const pixelPinAttempt = renderGeneratedIconFixture({
      ...vision,
      line_art: {
        ...vision.line_art!,
        png_sha256: '0'.repeat(64),
      },
    });
    if (PIXEL_PINS_ENFORCED) {
      await expect(pixelPinAttempt).rejects.toThrow(
        'Generated icon pixels drifted',
      );
    } else {
      // Off the pin's home platform the rasterized bytes differ by
      // construction, so the pixel pin deliberately does not enforce.
      await expect(pixelPinAttempt).resolves.toBeDefined();
    }
  });

  it('locks theme and icon prompt, parser, schema, and generated-image hashes', async () => {
    const { themes, icons } = await loadCreativeBenchmarkFixtures();
    for (const fixtureCase of themes.cases) {
      const contract = buildThemeColorsBenchmarkCase(themes, fixtureCase);
      expect(contract.promptHash).toBe(fixtureCase.prompt_hash);
      expect(contract.schemaHash).toBe(themes.schema_hash);
      // Owner direction 2026-08-18: the whole flash fleet runs at 'high'.
      expect(contract.reasoningLevel).toBe('high');
      expect(contract.temperature).toBe(0.7);
      expect(contract.thinkingBudget).toBe(4096);
      expect(contract.maxOutputTokens).toBe(8192);
      expect(contract.providerResponseSchema).toBeDefined();
    }
    for (const fixtureCase of icons.cases) {
      const contract = await buildIconMetadataBenchmarkCase(icons, fixtureCase);
      expect(contract.promptHash).toBe(fixtureCase.prompt_hash);
      expect(contract.schemaHash).toBe(icons.schema_hash);
      expect(contract.reasoningLevel).toBe('high');
      expect(contract.temperature).toBe(0.3);
      expect(contract.maxOutputTokens).toBe(1024);
      expect(contract.providerResponseSchema).toBeDefined();
      expect(Boolean(contract.messages[1].imageBase64)).toBe(
        fixtureCase.feature_id === 'icon-metadata-vision',
      );
    }
  });

  // Gemini bills reasoning tokens against maxOutputTokens, so a ceiling that
  // only covers the visible answer truncates the JSON and wastes the call.
  // The canonical benchmark saw 3,559 reasoning and 2,350 visible tokens as
  // the worst observed values; the ceiling must clear their sum.
  it('gives the theme answer room beyond the worst observed reasoning spend', () => {
    const worstObservedThinkingTokens = 3559;
    const worstObservedAnswerTokens = 2350;

    expect(THEME_COLORS_MAX_OUTPUT_TOKENS).toBe(
      THEME_COLORS_THINKING_BUDGET + THEME_COLORS_ANSWER_TOKENS,
    );
    expect(THEME_COLORS_ANSWER_TOKENS).toBeGreaterThan(
      worstObservedAnswerTokens,
    );
    expect(THEME_COLORS_MAX_OUTPUT_TOKENS).toBeGreaterThan(
      worstObservedThinkingTokens + worstObservedAnswerTokens,
    );
  });
});

describe('creative objective scoring', () => {
  it('scores theme schema, WCAG, palette, color-family, and font constraints', async () => {
    const { themes } = await loadCreativeBenchmarkFixtures();
    for (const fixtureCase of themes.cases) {
      const perfect = scoreThemeColorsContent(
        JSON.stringify(fixtureCase.expected.response),
        fixtureCase,
      );
      expect(perfect.contractValid).toBe(true);
      expect(perfect.metrics.every((metric) => metric.value === 1)).toBe(true);
    }

    const fixtureCase = themes.cases[0];
    const damaged = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    damaged.light.colors.text = damaged.light.colors.background;
    damaged.light.colors.primary = '#FF0000';
    damaged.light.colors.palette = Array(8).fill('#1F4B7A');
    damaged.dark.colors.palette = Array(8).fill('#93C5FD');
    damaged.dark.typography.heading = 'system-ui';
    const score = scoreThemeColorsContent(JSON.stringify(damaged), fixtureCase);

    // Contrast is repaired before the theme is scored, so the shipped output
    // still clears AA while the raw measure records that the model did not.
    expect(findCreativeMetric(score.metrics, 'wcag_contrast')).toBe(1);
    expect(findCreativeMetric(score.metrics, 'wcag_contrast_raw')).toBeLessThan(
      1,
    );
    expect(findCreativeMetric(score.metrics, 'palette_present')).toBe(1);
    expect(findCreativeMetric(score.metrics, 'palette_distinction')).toBe(0);
    expect(
      findCreativeMetric(score.metrics, 'color_family_constraints'),
    ).toBeLessThan(1);
    expect(findCreativeMetric(score.metrics, 'font_constraints')).toBeLessThan(
      1,
    );
    expect(scoreThemeColorsContent('not json', fixtureCase).contractValid).toBe(
      false,
    );
  });

  it('separates an omitted palette from a clustered one', async () => {
    const { themes } = await loadCreativeBenchmarkFixtures();
    const fixtureCase = themes.cases[0];
    const omitted = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    delete (omitted.light.colors as { palette?: string[] }).palette;
    delete (omitted.dark.colors as { palette?: string[] }).palette;

    const score = scoreThemeColorsContent(JSON.stringify(omitted), fixtureCase);
    expect(score.contractValid).toBe(true);
    expect(findCreativeMetric(score.metrics, 'palette_present')).toBe(0);
  });

  it('scores icon categories, tags, descriptions, visible facts, and hallucinations', async () => {
    const { icons } = await loadCreativeBenchmarkFixtures();
    for (const fixtureCase of icons.cases) {
      const perfect = scoreIconMetadataContent(
        JSON.stringify(fixtureCase.expected.response),
        fixtureCase,
      );
      expect(perfect.contractValid).toBe(true);
      expect(perfect.metrics.every((metric) => metric.value === 1)).toBe(true);
    }

    const vision = icons.cases.find(
      (fixtureCase) => fixtureCase.feature_id === 'icon-metadata-vision',
    )!;
    const damaged = scoreIconMetadataContent(
      JSON.stringify({
        category: 'Entertainment',
        tags: ['bicycle', 'car'],
        expandedDescription:
          'A red bicycle with two wheels, a basket, motor, and rider.',
      }),
      vision,
    );
    expect(findCreativeMetric(damaged.metrics, 'category_accuracy')).toBe(0);
    expect(
      findCreativeMetric(damaged.metrics, 'required_tag_recall'),
    ).toBeLessThan(1);
    expect(
      findCreativeMetric(damaged.metrics, 'forbidden_tag_precision'),
    ).toBeLessThan(1);
    expect(findCreativeMetric(damaged.metrics, 'no_color_mentions')).toBe(0);
    expect(
      findCreativeMetric(damaged.metrics, 'visible_shape_fact_coverage'),
    ).toBeLessThan(1);
    expect(
      findCreativeMetric(damaged.metrics, 'hallucinated_shape_avoidance'),
    ).toBe(0);
    expect(scoreIconMetadataContent('not json', vision).contractValid).toBe(
      false,
    );
  });

  it('emits stable run and metric rows for all three models without live calls', async () => {
    const { themes, icons } = await loadCreativeBenchmarkFixtures();
    const promptContent = new Map<string, string>();
    for (const fixtureCase of themes.cases) {
      const contract = buildThemeColorsBenchmarkCase(themes, fixtureCase);
      promptContent.set(
        contract.promptHash,
        JSON.stringify(fixtureCase.expected.response),
      );
    }
    for (const fixtureCase of icons.cases) {
      const contract = await buildIconMetadataBenchmarkCase(icons, fixtureCase);
      promptContent.set(
        contract.promptHash,
        JSON.stringify(fixtureCase.expected.response),
      );
    }
    const requests: CapturedRequest[] = [];
    const provider = createCreativeProvider(promptContent, requests);
    const [themeResult, iconResult] = await Promise.all([
      runThemeColorsBenchmark({
        provider,
        fixture: themes,
        runId: 'theme-objective-run',
      }),
      runIconMetadataBenchmark({
        provider,
        fixture: icons,
        runId: 'icon-objective-run',
      }),
    ]);

    // One run per case per model in the RUN matrix (BENCHMARK_MODELS), so
    // the counts follow the fixtures rather than a number that has to be
    // edited by hand. Not the ID enum: that also carries retired candidates
    // the accepted artifact still names (gemini-3.6-flash since 2026-08-18).
    const themeRunCount = themes.cases.length * BENCHMARK_MODELS.length;
    const iconRunCount = icons.cases.length * BENCHMARK_MODELS.length;
    expect(themeResult.runs).toHaveLength(themeRunCount);
    expect(iconResult.runs).toHaveLength(iconRunCount);
    expect(
      [...themeResult.runs, ...iconResult.runs].every((run) => run.passed),
    ).toBe(true);
    expect(
      [...themeResult.metrics, ...iconResult.metrics].every((metric) =>
        // wcag_contrast_raw is diagnostic and carries the model's pre-repair
        // score, so it is not pinned to a perfect value here.
        metric.metric_id === 'wcag_contrast_raw' ? true : metric.value === 1,
      ),
    ).toBe(true);
    expect(requests).toHaveLength(themeRunCount + iconRunCount);
    // Both features request 'high' since 2026-08-18, so the two request
    // shapes are told apart by their output caps, not by level.
    expect(requests.every((request) => request.level === 'high')).toBe(true);
    const themeRequests = requests.filter(
      (request) => request.config?.maxOutputTokens === 8192,
    );
    const iconRequests = requests.filter(
      (request) => request.config?.maxOutputTokens === 1024,
    );
    expect(themeRequests).toHaveLength(themeRunCount);
    expect(iconRequests).toHaveLength(iconRunCount);
    expect(
      themeRequests.every(
        (request) =>
          request.config?.responseSchema !== undefined &&
          request.config.thinkingBudget === 4096,
      ),
    ).toBe(true);
    expect(
      iconRequests.every(
        (request) => request.config?.responseSchema !== undefined,
      ),
    ).toBe(true);
  });
});
