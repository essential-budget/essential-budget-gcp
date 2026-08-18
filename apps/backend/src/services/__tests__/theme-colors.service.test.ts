import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import {
  ThemeDataSchema,
  type ThemeData,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { getContrastRatio } from '@my-eb-app/shared';
import { hashBenchmarkContract } from '../../benchmarks/ai-models/hash';
import {
  buildThemeColorsMessages,
  buildThemeColorsResponseSchema,
  parseThemeColorsResponse,
  THEME_COLORS_MAX_OUTPUT_TOKENS,
  THEME_COLORS_THINKING_BUDGET,
} from '../theme-colors.core';
import { generateThemeColors, themeColorsDeps } from '../theme-colors.service';

const originalDeps = { ...themeColorsDeps };
const getCompletion = mock(async (..._args: unknown[]) => ({}));
const updateUsageError = mock(async (..._args: unknown[]) => undefined);
const normalizeFonts = mock(async (fonts: string[]) =>
  Object.fromEntries(fonts.map((font) => [font, font])),
);

async function loadThemeResponse(): Promise<ThemeData> {
  const fixture: unknown = await Bun.file(
    new URL(
      '../../../test-data/ai-model-benchmarks/creative/theme-colors.v1.json',
      import.meta.url,
    ),
  ).json();
  const response = (
    fixture as { cases: Array<{ expected: { response: unknown } }> }
  ).cases[0].expected.response;
  return ThemeDataSchema.parse(response);
}

function fixtureAiResponse(content: string) {
  return {
    content,
    requestId: 'theme-request-1',
    costMinorUnits: 1,
    tokens: { prompt: 101, completion: 42, thinking: 7, total: 150 },
    provider: 'gemini',
    model: 'gemini-3.5-flash',
    finishReason: 'STOP',
  };
}

beforeEach(() => {
  getCompletion.mockReset();
  updateUsageError.mockReset();
  normalizeFonts.mockReset();
  normalizeFonts.mockImplementation(async (fonts: string[]) =>
    Object.fromEntries(fonts.map((font) => [font, font])),
  );
  themeColorsDeps.createTrackedAIProvider = (() => ({
    getCompletion,
    updateUsageError,
  })) as unknown as typeof themeColorsDeps.createTrackedAIProvider;
  themeColorsDeps.createGoogleFontsRepository = (() => ({
    normalizeFonts,
  })) as unknown as typeof themeColorsDeps.createGoogleFontsRepository;
});

afterAll(() => {
  Object.assign(themeColorsDeps, originalDeps);
});

describe('theme color production core', () => {
  it('preserves the exact production prompt and structured-output schema', () => {
    const messages = buildThemeColorsMessages(
      'Warm ledger with navy and copper accents',
      'rustic',
    );
    expect(hashBenchmarkContract(messages)).toBe(
      '279b3b69535e4a993de0c1e9f3926a681f57c116077d2ca2c81aeccc5901f3fc',
    );
    expect(messages[0].content.startsWith('You are a UI/UX designer')).toBe(
      true,
    );
    expect(messages[1].content).toContain(
      "Warm ledger with navy and copper accents. Treat the user's request as the priority. Preset guidance: Earthy browns and greens",
    );
    expect(hashBenchmarkContract(buildThemeColorsResponseSchema())).toBe(
      '6ac497f729bb61f56b3f8ce8674e98ef819cbfce9b120ede911d095a2309c6a0',
    );
  });

  it('preserves fenced JSON cleanup, optional-value removal, and color normalization', async () => {
    const response = await loadThemeResponse();
    const raw = JSON.parse(JSON.stringify(response)) as ThemeData;
    raw.light.colors.primary = '#abc';
    raw.light.colors.disabled = '';
    raw.dark.colors.disabled = null as unknown as string;
    const parsed = parseThemeColorsResponse(
      `\n\`\`\`json\n${JSON.stringify(raw)}\n\`\`\`\n`,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected a valid parsed theme');
    expect(parsed.data.light.colors.primary).toBe('#AABBCC');
    expect(parsed.data.light.colors.disabled).toBeUndefined();
    expect(parsed.data.dark.colors.disabled).toBeUndefined();
  });

  it('forces unreadable AI colors to WCAG AA and reports the raw output', async () => {
    const response = await loadThemeResponse();
    const unreadable = JSON.parse(JSON.stringify(response)) as ThemeData;
    // What the benchmark caught the model shipping: text the same color as
    // the surface behind it, and a contrast role that fails against its base.
    unreadable.light.colors.text = unreadable.light.colors.background;
    unreadable.light.colors.textSecondary = unreadable.light.colors.background;
    unreadable.dark.colors.primaryContrast = unreadable.dark.colors.primary;

    const parsed = parseThemeColorsResponse(JSON.stringify(unreadable));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected a valid parsed theme');

    for (const [foreground, background] of [
      [parsed.data.light.colors.text, parsed.data.light.colors.background],
      [
        parsed.data.light.colors.textSecondary,
        parsed.data.light.colors.background,
      ],
      [
        parsed.data.dark.colors.primaryContrast,
        parsed.data.dark.colors.primary,
      ],
    ]) {
      expect(getContrastRatio(foreground, background)).toBeGreaterThanOrEqual(
        4.5,
      );
    }

    // The pre-repair colors stay available so the benchmark can still tell a
    // model that got it right from one the repair rescued.
    expect(parsed.rawData.light.colors.text).toBe(
      unreadable.light.colors.background,
    );
  });

  it('reduces a returned font stack to its first family instead of failing the theme', async () => {
    const response = await loadThemeResponse();
    const stacked = JSON.parse(JSON.stringify(response)) as ThemeData;
    // Observed model outputs: a plain stack, a quoted multi-word family, and
    // a stack without spaces. Each comma fails FONT_NAME_REGEX unrepaired.
    stacked.light.typography.heading = 'Lora, serif' as never;
    stacked.light.typography.body = "'Press Start 2P', cursive" as never;
    stacked.dark.typography.heading = 'Merriweather,serif' as never;
    stacked.dark.typography.body =
      '"Open Sans", "Helvetica Neue", sans-serif' as never;

    const parsed = parseThemeColorsResponse(JSON.stringify(stacked));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected a valid parsed theme');
    expect(parsed.data.light.typography.heading).toBe('Lora');
    expect(parsed.data.light.typography.body).toBe('Press Start 2P');
    expect(parsed.data.dark.typography.heading).toBe('Merriweather');
    expect(parsed.data.dark.typography.body).toBe('Open Sans');
  });

  it('repairs the three observed palette corruption shapes', async () => {
    const response = await loadThemeResponse();
    const corrupted = JSON.parse(JSON.stringify(response)) as ThemeData;
    // Benchmark-observed: bare hex without "#", several colors concatenated
    // into one entry, and decoding derailment leaking fragments mid-array.
    corrupted.light.colors.palette = [
      '#C86D51_hex_substitute_c1',
      'C86D51',
      'D4A373',
      '9C6644',
      'B07D62',
      'DDA15E',
      'E07A5F',
      '3D405B',
      'F4A261',
    ];
    corrupted.dark.colors.palette = [
      '#008B8B00C71585#3F51B5#FF9800#E91E63#9C27B0#00BCD4#673AB7',
      '#00A896',
      'not a color at all',
      '#C71585',
      '#3F51B5',
      '#FF9800',
      '#E91E63',
      '#9C27B0',
    ];

    const parsed = parseThemeColorsResponse(JSON.stringify(corrupted));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected a valid parsed theme');
    expect(parsed.data.light.colors.palette).toContain('#C86D51');
    expect(parsed.data.light.colors.palette).toContain('#D4A373');
    expect(parsed.data.light.colors.palette!.length).toBeGreaterThanOrEqual(8);
    // The leading "#008B8B00C71585" run is ambiguous (color plus alpha?) and
    // is deliberately NOT split; the unambiguous "#"-prefixed tokens after it
    // still recover a full palette.
    expect(parsed.data.dark.colors.palette).not.toContain('#008B8B');
    expect(parsed.data.dark.colors.palette).toContain('#3F51B5');
    expect(parsed.data.dark.colors.palette).toContain('#673AB7');
    expect(parsed.data.dark.colors.palette!.length).toBeGreaterThanOrEqual(8);
  });

  it('keeps an unrecoverable palette so validation fails honestly', async () => {
    const response = await loadThemeResponse();
    const broken = JSON.parse(JSON.stringify(response)) as ThemeData;
    broken.light.colors.palette = [
      'nonsense',
      'more nonsense',
      '#AABBCC',
      '#DDEEFF',
      '#112233',
      '#445566',
      '#778899',
      '#123456',
    ];
    const parsed = parseThemeColorsResponse(JSON.stringify(broken));
    expect(parsed.ok).toBe(false);
  });

  it('still rejects a font stack whose first family is empty', async () => {
    const response = await loadThemeResponse();
    const broken = JSON.parse(JSON.stringify(response)) as ThemeData;
    broken.light.typography.heading = ', serif' as never;

    const parsed = parseThemeColorsResponse(JSON.stringify(broken));
    expect(parsed.ok).toBe(false);
    if (parsed.ok || parsed.reason !== 'schema_validation') {
      throw new Error('Expected schema validation failure');
    }
  });

  it('leaves an already-accessible theme untouched', async () => {
    const response = await loadThemeResponse();
    const parsed = parseThemeColorsResponse(JSON.stringify(response));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected a valid parsed theme');
    expect(parsed.data).toEqual(response);
  });

  it('returns the same invalid JSON and schema-validation classifications', () => {
    expect(parseThemeColorsResponse('not json')).toEqual({
      ok: false,
      reason: 'invalid_json',
    });
    expect(parseThemeColorsResponse('null')).toEqual({
      ok: false,
      reason: 'invalid_json',
    });
    const primitive = parseThemeColorsResponse('42');
    expect(primitive.ok).toBe(false);
    if (primitive.ok || primitive.reason !== 'schema_validation') {
      throw new Error('Expected primitive schema validation failure');
    }
    const invalid = parseThemeColorsResponse('{}');
    expect(invalid.ok).toBe(false);
    if (invalid.ok || invalid.reason !== 'schema_validation') {
      throw new Error('Expected schema validation failure');
    }
    expect(invalid.error).toStartWith('AI generated invalid theme data:');
  });
});

describe('generateThemeColors preservation seam', () => {
  it('retains request shape, font normalization, tokens, model, and output', async () => {
    const response = await loadThemeResponse();
    getCompletion.mockResolvedValueOnce(
      fixtureAiResponse(JSON.stringify(response)),
    );
    normalizeFonts.mockImplementationOnce(async (fonts: string[]) =>
      Object.fromEntries(
        fonts.map((font) => [
          font,
          font === 'Bree Serif' ? 'Bree Serif' : 'Inter',
        ]),
      ),
    );

    const result = await generateThemeColors(
      'pg-user-1',
      'Warm ledger with navy and copper accents',
      'rustic',
      undefined,
      'correlation-1',
      { firebaseUid: 'firebase-1', limitCents: 250 },
    );

    expect(result).toEqual({
      success: true,
      data: response,
      tokens: fixtureAiResponse('').tokens,
      model: 'gemini-3.5-flash',
    });
    expect(getCompletion).toHaveBeenCalledTimes(1);
    const args = getCompletion.mock.calls[0] as unknown[];
    expect(args[0]).toBe('pg-user-1');
    expect(args[1]).toBe('theme-colors');
    expect(args[2]).toEqual(
      buildThemeColorsMessages(
        'Warm ledger with navy and copper accents',
        'rustic',
      ),
    );
    expect(args.slice(3)).toEqual([
      'high', // fleet-wide 'high' since 2026-08-18
      0.7,
      'correlation-1',
      buildThemeColorsResponseSchema(),
      { firebaseUid: 'firebase-1', limitCents: 250 },
      THEME_COLORS_THINKING_BUDGET,
      { maxOutputTokens: THEME_COLORS_MAX_OUTPUT_TOKENS },
    ]);
    expect(normalizeFonts).toHaveBeenCalledWith(
      ['Bree Serif', 'Inter'],
      'system-ui',
    );
  });

  it('retains empty, invalid JSON, invalid schema, and safety error results', async () => {
    getCompletion.mockResolvedValueOnce(fixtureAiResponse(''));
    expect(await generateThemeColors('user', 'blocked')).toEqual({
      success: false,
      error:
        'Your theme description was flagged by our content filter. Please try a different description.',
      moderationRejection: true,
      tokens: fixtureAiResponse('').tokens,
      model: 'gemini-3.5-flash',
    });
    expect(updateUsageError).toHaveBeenLastCalledWith(
      'theme-request-1',
      'Content blocked by safety filter',
    );

    getCompletion.mockResolvedValueOnce(fixtureAiResponse('not json'));
    expect(await generateThemeColors('user', 'invalid json')).toMatchObject({
      success: false,
      error: 'AI generated invalid JSON',
    });
    expect(updateUsageError).toHaveBeenLastCalledWith(
      'theme-request-1',
      'AI generated invalid JSON',
    );

    getCompletion.mockResolvedValueOnce(fixtureAiResponse('{}'));
    const invalidSchema = await generateThemeColors('user', 'invalid schema');
    expect(invalidSchema.success).toBe(false);
    expect(invalidSchema.error).toStartWith('AI generated invalid theme data:');
    expect(updateUsageError).toHaveBeenLastCalledWith(
      'theme-request-1',
      invalidSchema.error,
    );

    getCompletion.mockRejectedValueOnce(new Error('SAFETY policy blocked'));
    expect(await generateThemeColors('user', 'unsafe')).toEqual({
      success: false,
      error:
        'Your theme description was flagged by our content filter. Please try a different description.',
      moderationRejection: true,
    });

    getCompletion.mockRejectedValueOnce(new Error('provider offline'));
    expect(await generateThemeColors('user', 'failure')).toEqual({
      success: false,
      error: 'provider offline',
    });
  });
});
