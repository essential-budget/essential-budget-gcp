import { z } from 'zod';
import {
  ThemeDataRawSchema,
  ThemeDataSchema,
  type ThemeData,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  CSS_NAMED_COLORS,
  ensureContrastRatio,
  isCssNamedColor,
  MIN_TEXT_CONTRAST,
  normalizeHexColor,
  PromptGenerationService,
} from '@my-eb-app/shared';
import type { AIMessage } from '../lib/ai-providers';

// Owner direction 2026-09-17: every flash-tier feature runs at 'high' thinking on gemini-3.8-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
export const THEME_COLORS_REASONING_LEVEL = 'high' as const;
export const THEME_COLORS_TEMPERATURE = 0.7;

/**
 * Gemini spends internal reasoning tokens out of the same `maxOutputTokens`
 * allowance as the visible answer, so the ceiling must cover both or the JSON
 * is cut off mid-object and the whole paid call is wasted. A flat 4096 ceiling
 * truncated roughly one theme in three in the model benchmark: every
 * `MAX_TOKENS` row landed at ~4080 combined tokens.
 *
 * A full theme is large (two variants, ~30 color roles each, plus palette,
 * typography, and grid), and the benchmark observed up to 2,350 visible tokens
 * against up to 3,559 reasoning tokens. Size the two allowances separately and
 * add them so neither can quietly starve the other.
 */
export const THEME_COLORS_THINKING_BUDGET = 4096;
export const THEME_COLORS_ANSWER_TOKENS = 4096;
export const THEME_COLORS_MAX_OUTPUT_TOKENS =
  THEME_COLORS_THINKING_BUDGET + THEME_COLORS_ANSWER_TOKENS;

export function buildThemeColorsMessages(
  description: string,
  preset?: string,
): AIMessage[] {
  return [
    {
      role: 'system',
      content: PromptGenerationService.getThemeGenerationSystemContext(),
    },
    {
      role: 'user',
      content: PromptGenerationService.generateThemePrompt(description, preset),
    },
  ];
}

export function buildThemeColorsResponseSchema(): Record<string, unknown> {
  return z.toJSONSchema(ThemeDataRawSchema) as Record<string, unknown>;
}

function removeNullAndEmptyValues(obj: unknown): unknown {
  if (obj === null) return undefined;
  if (typeof obj === 'string' && obj.trim() === '') return undefined;
  if (Array.isArray(obj)) {
    return obj
      .map(removeNullAndEmptyValues)
      .filter((item) => item !== undefined);
  }
  if (typeof obj === 'object' && obj !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const cleaned = removeNullAndEmptyValues(value);
      if (cleaned !== undefined) result[key] = cleaned;
    }
    return result;
  }
  return obj;
}

function normalizeColorValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (isCssNamedColor(trimmed)) return trimmed;
  return normalizeHexColor(value);
}

function isLikelyColorValue(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed.includes('#') ||
    /^[0-9A-Fa-f]{3,8}$/.test(trimmed) ||
    CSS_NAMED_COLORS[trimmed] !== undefined
  );
}

function normalizeThemeColors(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(normalizeThemeColors);
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string' && isLikelyColorValue(value)) {
        result[key] = normalizeColorValue(value) ?? value;
      } else if (typeof value === 'object') {
        result[key] = normalizeThemeColors(value);
      } else {
        result[key] = value;
      }
    }
    return result;
  }
  if (typeof obj === 'string') return normalizeColorValue(obj) ?? obj;
  return obj;
}

/** Palette entries the raw contract requires; below this a repair is not a
 * palette and the original is kept so validation fails honestly. */
const PALETTE_MINIMUM_COLORS = 8;
const PALETTE_MAXIMUM_COLORS = 12;

/**
 * Repair recoverable palette corruption in an AI theme response.
 *
 * The model benchmark caught flash-tier models corrupting ONLY the palette
 * array while every named color role stayed clean, in three shapes: entries
 * missing the "#" prefix, several colors concatenated into one string, and
 * constrained decoding derailing into escaped fragments mid-array. The palette
 * is decorative (chart and badge colors), so unambiguous colors are recovered:
 * a valid entry is kept, a bare 6-digit hex entry gains its "#", and 6-digit
 * "#"-prefixed tokens embedded inside longer strings are extracted. The
 * rebuilt list replaces the palette only when at least the schema minimum of
 * distinct colors survives; otherwise the original stays and validation fails.
 */
function repairThemePalette(theme: unknown): unknown {
  if (theme === null || typeof theme !== 'object' || Array.isArray(theme)) {
    return theme;
  }
  for (const variantKey of ['light', 'dark']) {
    const variant = (theme as Record<string, unknown>)[variantKey];
    if (variant === null || typeof variant !== 'object') continue;
    const colors = (variant as Record<string, unknown>)['colors'];
    if (colors === null || typeof colors !== 'object') continue;
    const record = colors as Record<string, unknown>;
    const palette = record['palette'];
    if (!Array.isArray(palette)) continue;
    const alreadyValid = palette.every(
      (entry) => typeof entry === 'string' && normalizeColorValue(entry),
    );
    if (alreadyValid) continue;
    const recovered: string[] = [];
    for (const entry of palette) {
      if (typeof entry !== 'string') continue;
      const direct = normalizeColorValue(entry);
      if (direct) {
        recovered.push(direct);
        continue;
      }
      const trimmed = entry.trim();
      const prefixed = /^[0-9a-fA-F]{6}$/.test(trimmed)
        ? `#${trimmed}`
        : trimmed;
      const embedded = prefixed.match(/#[0-9a-fA-F]{6}(?![0-9a-fA-F])/g);
      if (embedded) recovered.push(...embedded.map((t) => t.toUpperCase()));
    }
    const unique = [...new Set(recovered)];
    if (unique.length >= PALETTE_MINIMUM_COLORS) {
      record['palette'] = unique.slice(0, PALETTE_MAXIMUM_COLORS);
    }
  }
  return theme;
}

/**
 * Reduce a CSS font stack to its first family name.
 *
 * The prompt asks for a font name but never says "bare family name", so models
 * sometimes answer with a stack ("Lora, serif"). The comma fails the
 * CSS-injection-safe FONT_NAME_REGEX and rejects the entire paid generation,
 * so the stack is reduced to its first family (quotes stripped) before
 * validation. An empty first segment is left untouched so validation still
 * rejects it with the real error.
 */
function normalizeFontFamily(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const firstFamily = value
    .split(',')[0]!
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
  return firstFamily.length > 0 ? firstFamily : value;
}

function normalizeThemeFonts(theme: unknown): unknown {
  if (theme === null || typeof theme !== 'object' || Array.isArray(theme)) {
    return theme;
  }
  for (const variantKey of ['light', 'dark']) {
    const variant = (theme as Record<string, unknown>)[variantKey];
    if (variant === null || typeof variant !== 'object') continue;
    const typography = (variant as Record<string, unknown>)['typography'];
    if (typography === null || typeof typography !== 'object') continue;
    const record = typography as Record<string, unknown>;
    for (const fontKey of ['heading', 'body']) {
      if (typeof record[fontKey] === 'string') {
        record[fontKey] = normalizeFontFamily(record[fontKey]);
      }
    }
  }
  return theme;
}

function removeOptionalMarkdownFence(content: string): string {
  let cleanedContent = content.trim();
  if (cleanedContent.startsWith('```')) {
    const endIndex = cleanedContent.lastIndexOf('```');
    if (endIndex > 3) {
      const startIndex = cleanedContent.indexOf('\n') + 1;
      cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
    }
  }
  return cleanedContent;
}

/**
 * Foreground/background role pairs that must stay readable in a saved theme.
 *
 * `*Contrast` roles exist solely to sit on top of their base color, and the
 * text roles are read against the page background. Repairing the foreground
 * rather than the background keeps the theme's mood intact: the background is
 * what the user described, the contrast color is a derived value.
 */
const THEME_CONTRAST_PAIRS: ReadonlyArray<{
  foreground: keyof ThemeData['light']['colors'];
  background: keyof ThemeData['light']['colors'];
}> = [
  { foreground: 'text', background: 'background' },
  { foreground: 'textSecondary', background: 'background' },
  { foreground: 'textMuted', background: 'background' },
  { foreground: 'text', background: 'surface' },
  { foreground: 'primaryContrast', background: 'primary' },
  { foreground: 'secondaryContrast', background: 'secondary' },
  { foreground: 'tertiaryContrast', background: 'tertiary' },
  { foreground: 'successContrast', background: 'success' },
  { foreground: 'warningContrast', background: 'warning' },
  { foreground: 'dangerContrast', background: 'danger' },
  { foreground: 'infoContrast', background: 'info' },
  { foreground: 'disabledContrast', background: 'disabled' },
];

/**
 * Force every declared role pair to WCAG AA.
 *
 * The prompt asks the model for accessible pairs, but a language model cannot
 * compute a luminance ratio reliably and the benchmark caught it shipping
 * unreadable text. Contrast is arithmetic, so it is settled here rather than
 * left to the model.
 */
export function repairThemeContrast(theme: ThemeData): ThemeData {
  const repaired = JSON.parse(JSON.stringify(theme)) as ThemeData;
  for (const variant of ['light', 'dark'] as const) {
    const colors = repaired[variant].colors as Record<
      string,
      string | string[] | undefined
    >;
    for (const pair of THEME_CONTRAST_PAIRS) {
      const foreground = colors[pair.foreground];
      const background = colors[pair.background];
      if (typeof foreground !== 'string' || typeof background !== 'string') {
        continue;
      }
      colors[pair.foreground] = ensureContrastRatio(
        foreground,
        background,
        MIN_TEXT_CONTRAST,
      );
    }
  }
  return repaired;
}

export type ThemeColorsParseResult =
  | {
      ok: true;
      data: ThemeData;
      parsed: unknown;
      normalized: unknown;
      /** Pre-repair colors, for measuring how accessible the model itself was. */
      rawData: ThemeData;
    }
  | {
      ok: false;
      reason: 'invalid_json';
    }
  | {
      ok: false;
      reason: 'schema_validation';
      error: string;
      parsed: unknown;
      normalized: unknown;
      validationError: z.ZodError;
    };

export function parseThemeColorsResponse(
  content: string,
): ThemeColorsParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(removeOptionalMarkdownFence(content));
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  if (parsed === null) return { ok: false, reason: 'invalid_json' };

  const normalized = normalizeThemeFonts(
    normalizeThemeColors(repairThemePalette(removeNullAndEmptyValues(parsed))),
  );
  const validated = ThemeDataSchema.safeParse(normalized);
  if (validated.success) {
    return {
      ok: true,
      data: repairThemeContrast(validated.data),
      parsed,
      normalized,
      rawData: validated.data,
    };
  }
  const firstIssue = validated.error.issues[0];
  return {
    ok: false,
    reason: 'schema_validation',
    error: `AI generated invalid theme data: ${firstIssue?.message || 'Schema validation failed'}`,
    parsed,
    normalized,
    validationError: validated.error,
  };
}
