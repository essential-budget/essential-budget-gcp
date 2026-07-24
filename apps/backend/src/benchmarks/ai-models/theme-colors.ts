import { getContrastRatio, htmlColorToHex } from '@my-eb-app/shared';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import type { AIProvider } from '../../lib/ai-providers/base.provider';
import {
  buildThemeColorsMessages,
  buildThemeColorsResponseSchema,
  parseThemeColorsResponse,
  THEME_COLORS_MAX_OUTPUT_TOKENS,
  THEME_COLORS_REASONING_LEVEL,
  THEME_COLORS_TEMPERATURE,
  THEME_COLORS_THINKING_BUDGET,
} from '../../services/theme-colors.core';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import { hashBenchmarkContract } from './hash';
import type {
  ThemeColorsFixture,
  ThemeColorsFixtureCase,
} from './creative-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

export interface ThemeColorsBenchmarkOptions {
  provider: AIProvider;
  fixture: ThemeColorsFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

/**
 * Quality measures only what the model itself decides and code cannot settle.
 *
 * Contrast is repaired deterministically before a theme is ever saved, so
 * scoring the shipped output for contrast would grade every model on the same
 * guarantee and spend a quarter of the quality budget saying nothing.
 * `wcag_contrast` therefore stays as a critical invariant (it must be 1, or
 * the repair has regressed) while `wcag_contrast_raw` records, for diagnosis
 * only, how accessible the model was before the repair ran.
 */
const THEME_METRICS: ObjectiveMetricDefinition[] = [
  {
    metricId: 'required_roles',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
  {
    metricId: 'wcag_contrast',
    threshold: 1,
    critical: true,
    contributesToQuality: false,
  },
  {
    metricId: 'wcag_contrast_raw',
    threshold: 0,
    critical: false,
    contributesToQuality: false,
  },
  {
    metricId: 'palette_present',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'palette_distinction',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'color_family_constraints',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
  {
    metricId: 'font_constraints',
    threshold: 1,
    critical: false,
    contributesToQuality: true,
  },
];

function themePathValue(
  theme: ThemeData,
  variant: 'light' | 'dark',
  path: string,
): string | null {
  const [group, field] = path.split('.');
  const container = theme[variant][group as 'colors' | 'grid'] as Record<
    string,
    unknown
  >;
  const value = container?.[field];
  return typeof value === 'string' ? value : null;
}

function rgbToHsl(color: string): { hue: number; saturation: number } | null {
  const hex = htmlColorToHex(color);
  if (!hex) return null;
  const channels = [1, 3, 5].map(
    (offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255,
  );
  const maximum = Math.max(...channels);
  const minimum = Math.min(...channels);
  const delta = maximum - minimum;
  const lightness = (maximum + minimum) / 2;
  if (delta === 0) return { hue: 0, saturation: 0 };
  const saturation = (delta / (1 - Math.abs(2 * lightness - 1))) * 100;
  const hueBase =
    maximum === channels[0]
      ? ((channels[1] - channels[2]) / delta) % 6
      : maximum === channels[1]
        ? (channels[2] - channels[0]) / delta + 2
        : (channels[0] - channels[1]) / delta + 4;
  return { hue: (hueBase * 60 + 360) % 360, saturation };
}

function wcagConstraintScore(
  theme: ThemeData,
  fixtureCase: ThemeColorsFixtureCase,
): number {
  const passed = fixtureCase.expected.wcag_pairs.filter((pair) => {
    const foreground = themePathValue(theme, pair.variant, pair.foreground);
    const background = themePathValue(theme, pair.variant, pair.background);
    return (
      foreground !== null &&
      background !== null &&
      getContrastRatio(foreground, background) >= pair.minimum_ratio
    );
  }).length;
  return passed / fixtureCase.expected.wcag_pairs.length;
}

function colorDistance(left: string, right: string): number {
  const leftHex = htmlColorToHex(left);
  const rightHex = htmlColorToHex(right);
  if (!leftHex || !rightHex) return 0;
  return Math.sqrt(
    [1, 3, 5].reduce((sum, offset) => {
      const difference =
        parseInt(leftHex.slice(offset, offset + 2), 16) -
        parseInt(rightHex.slice(offset, offset + 2), 16);
      return sum + difference ** 2;
    }, 0),
  );
}

/** 1 when both variants supplied a palette at all. Kept separate from
 * distinction so an omitted palette is never mistaken for a clustered one. */
function palettePresenceScore(theme: ThemeData): number {
  const variants = ['light', 'dark'] as const;
  const present = variants.filter(
    (variant) => (theme[variant].colors.palette ?? []).length > 0,
  ).length;
  return present / variants.length;
}

function paletteConstraintScore(
  theme: ThemeData,
  fixtureCase: ThemeColorsFixtureCase,
): number {
  const results: boolean[] = [];
  for (const variant of ['light', 'dark'] as const) {
    const palette = theme[variant].colors.palette ?? [];
    for (let left = 0; left < palette.length; left += 1) {
      for (let right = left + 1; right < palette.length; right += 1) {
        results.push(
          colorDistance(palette[left], palette[right]) >=
            fixtureCase.expected.minimum_palette_distance,
        );
      }
    }
  }
  // An absent palette scores 0 on presence; scoring it here too would punish
  // the same defect twice and hide genuinely clustered palettes.
  return results.length === 0
    ? 0
    : results.filter(Boolean).length / results.length;
}

function colorFamilyConstraintScore(
  theme: ThemeData,
  fixtureCase: ThemeColorsFixtureCase,
): number {
  const constraints = fixtureCase.expected.color_family_constraints;
  const passed = constraints.filter((constraint) => {
    const color = themePathValue(theme, constraint.variant, constraint.path);
    const hsl = color ? rgbToHsl(color) : null;
    return (
      hsl !== null &&
      hsl.hue >= constraint.minimum_hue &&
      hsl.hue <= constraint.maximum_hue &&
      hsl.saturation >= constraint.minimum_saturation &&
      hsl.saturation <= constraint.maximum_saturation
    );
  }).length;
  return passed / constraints.length;
}

/**
 * The prompt tells the model it may use *any* Google Font and only forbids
 * falling back to a generic face unless the theme is explicitly modern or
 * minimal. Scoring membership of a short allowlist therefore punished the
 * model for taking the freedom the prompt grants. Score the rule the prompt
 * actually states: a named font, and no generic fallback where the theme calls
 * for character.
 */
function fontConstraintScore(
  theme: ThemeData,
  fixtureCase: ThemeColorsFixtureCase,
): number {
  const forbidden = new Set(
    fixtureCase.expected.font_rules.forbidden.map((font) =>
      font.trim().toLowerCase(),
    ),
  );
  const results = (['light', 'dark'] as const).flatMap((variant) =>
    [theme[variant].typography.heading, theme[variant].typography.body].map(
      (font) =>
        font.trim().length > 0 && !forbidden.has(font.trim().toLowerCase()),
    ),
  );
  return results.filter(Boolean).length / results.length;
}

export function scoreThemeColorsContent(
  content: string,
  fixtureCase: ThemeColorsFixtureCase,
): StructuredFinancialScore {
  const parsed = parseThemeColorsResponse(content);
  const values = parsed.ok
    ? {
        required_roles: 1,
        wcag_contrast: wcagConstraintScore(parsed.data, fixtureCase),
        wcag_contrast_raw: wcagConstraintScore(parsed.rawData, fixtureCase),
        palette_present: palettePresenceScore(parsed.data),
        palette_distinction: paletteConstraintScore(parsed.data, fixtureCase),
        color_family_constraints: colorFamilyConstraintScore(
          parsed.data,
          fixtureCase,
        ),
        font_constraints: fontConstraintScore(parsed.data, fixtureCase),
      }
    : {};
  return {
    contractValid: parsed.ok,
    metrics: THEME_METRICS.map((definition) =>
      createObjectiveMetric(
        definition,
        values[definition.metricId as keyof typeof values] ?? 0,
      ),
    ),
  };
}

export function buildThemeColorsBenchmarkCase(
  fixture: ThemeColorsFixture,
  fixtureCase: ThemeColorsFixtureCase,
): StructuredFinancialContract {
  const messages = buildThemeColorsMessages(
    fixtureCase.input.description,
    fixtureCase.input.preset,
  );
  const responseSchema = buildThemeColorsResponseSchema();
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixture.provenance.kind,
    reasoningLevel: THEME_COLORS_REASONING_LEVEL,
    messages,
    temperature: THEME_COLORS_TEMPERATURE,
    thinkingBudget: THEME_COLORS_THINKING_BUDGET,
    maxOutputTokens: THEME_COLORS_MAX_OUTPUT_TOKENS,
    providerResponseSchema: responseSchema,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract({
      thinkingBudget: THEME_COLORS_THINKING_BUDGET,
      maxOutputTokens: THEME_COLORS_MAX_OUTPUT_TOKENS,
      responseSchema,
    }),
    metricDefinitions: THEME_METRICS,
    scoreContent: (content) => scoreThemeColorsContent(content, fixtureCase),
  };
}

export async function runThemeColorsBenchmark(
  options: ThemeColorsBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const contracts = options.fixture.cases.map((fixtureCase) =>
    buildThemeColorsBenchmarkCase(options.fixture, fixtureCase),
  );
  return runStructuredFinancialBenchmark({ ...options, contracts });
}
