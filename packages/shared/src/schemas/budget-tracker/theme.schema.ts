import { z } from 'zod';
import { nameSchema, descriptionSchema } from '../validation-helpers';
import { isValidHtmlColor } from '../../utils/ColorValidationUtils';
import { FONT_NAME_REGEX } from '../../utils/font-name.utils';

/**
 * Theme Schema - AI Theme Generation Feature
 *
 * Themes consist of:
 * - Colors (all UI colors including palette for categories/charts)
 * - Font families (main font and monospace font)
 * - Grid colors (row/column alternating colors)
 */

// =====================================================
// Color Palette Schema
// =====================================================

// Supports hex colors (#RGB, #RRGGBB, #RRGGBBAA) and CSS named colors (transparent, white, etc.)
const HtmlColorSchema = z
  .string()
  .refine(isValidHtmlColor, 'Must be valid hex color or CSS color name');

const ColorPaletteSchema = z.object({
  // Primary colors
  primary: HtmlColorSchema,
  primaryContrast: HtmlColorSchema,
  primaryShade: HtmlColorSchema,
  primaryTint: HtmlColorSchema,

  // Secondary colors
  secondary: HtmlColorSchema,
  secondaryContrast: HtmlColorSchema,

  // Tertiary colors
  tertiary: HtmlColorSchema,
  tertiaryContrast: HtmlColorSchema,

  // Semantic colors
  success: HtmlColorSchema,
  successContrast: HtmlColorSchema,
  warning: HtmlColorSchema,
  warningContrast: HtmlColorSchema,
  danger: HtmlColorSchema,
  dangerContrast: HtmlColorSchema,
  info: HtmlColorSchema,
  infoContrast: HtmlColorSchema,

  // Background colors
  background: HtmlColorSchema,
  backgroundAlt: HtmlColorSchema,
  surface: HtmlColorSchema,
  surfaceAlt: HtmlColorSchema,

  // Text colors
  text: HtmlColorSchema,
  textSecondary: HtmlColorSchema,
  textMuted: HtmlColorSchema,
  textInverse: HtmlColorSchema,

  // Border colors
  border: HtmlColorSchema,
  borderLight: HtmlColorSchema,
  borderFocus: HtmlColorSchema,

  // Disabled state color
  disabled: HtmlColorSchema.optional(),
  disabledContrast: HtmlColorSchema.optional(),

  // Palette colors (8-12) for categories, accounts, and charts
  // Used for: Expense/Transfer categories by index, Accounts by index, Chart segments
  // Should NOT contain green shades (reserved for income)
  palette: z.array(HtmlColorSchema).min(8).max(12).optional(),

  // Income color - used for all Income categories
  // Default: green (#10b981), AI can override for special themes (e.g., grayscale)
  income: HtmlColorSchema.optional(),
});

export type ColorPalette = z.infer<typeof ColorPaletteSchema>;

// =====================================================
// Typography Schema (Font Families)
// =====================================================

/**
 * Typography supports two font categories for flexible theming:
 * - heading: Display/heading font for titles, headers, card titles (decorative fonts work well)
 * - body: Body text font for labels, descriptions, general content, AND data/numbers (readable fonts)
 *
 * Size and weight adjustments allow compensating for fonts that appear smaller or thinner:
 * - headingSize/bodySize: Percentage scale (75-125%), default 100
 * - headingWeight/bodyWeight: CSS font weight (100-900), default 400
 *
 * Both font families are required. Size/weight are optional (defaults applied).
 * AI uses VALID_FONTS list when generating themes.
 */
// Font names are interpolated into CSS font-family values, so constrain them to
// a CSS-injection-safe charset (see FONT_NAME_REGEX). This is the primary M6
// control: it validates every theme on the trust boundary (sharing/import) AND
// AI output, which is re-validated with this strict schema after generation
// (theme-colors.service.ts). The Raw variant deliberately keeps z.string()
// because it becomes Gemini's responseSchema and a pattern there can break
// structured-output generation; the apply-time guard in getFontFamilyStack is
// the runtime backstop for any path this schema doesn't cover.
const FontNameSchema = z
  .string()
  .regex(FONT_NAME_REGEX, 'Font name contains unsupported characters');

const TypographySchema = z.object({
  heading: FontNameSchema, // Display/heading font
  body: FontNameSchema, // Body text font (also used for data/numbers)
  headingSize: z.number().min(75).max(125).optional(), // Percentage scale for heading font (default 100)
  headingWeight: z.number().min(100).max(900).optional(), // CSS font weight for headings (default 400)
  bodySize: z.number().min(75).max(125).optional(), // Percentage scale for body font (default 100)
  bodyWeight: z.number().min(100).max(900).optional(), // CSS font weight for body text (default 400)
});

export type Typography = z.infer<typeof TypographySchema>;

// =====================================================
// Grid Colors Schema
// =====================================================

const GridColorsSchema = z.object({
  // Row colors
  row: HtmlColorSchema.optional(), // Default row background color
  rowAlt: HtmlColorSchema, // Alternating row background color
  rowBorder: HtmlColorSchema.optional(), // Row border color (horizontal lines between rows)
  // Column colors
  col: HtmlColorSchema.optional(), // Default column background color
  colAlt: HtmlColorSchema, // Alternating column background color
  colBorder: HtmlColorSchema.optional(), // Column border color (vertical lines between columns)
  // Note: rowHover and rowSelected are auto-derived in CSS using color-mix()
});

export type GridColors = z.infer<typeof GridColorsSchema>;

// =====================================================
// Complete Theme Variant Schema (Single Variant - Light or Dark)
// =====================================================

export const ThemeVariantSchema = z.object({
  colors: ColorPaletteSchema,
  typography: TypographySchema,
  grid: GridColorsSchema,
});

export type ThemeVariant = z.infer<typeof ThemeVariantSchema>;

// =====================================================
// Complete Theme Data Schema (Light + Dark)
// =====================================================

export const ThemeDataSchema = z.object({
  light: ThemeVariantSchema,
  dark: ThemeVariantSchema,
});

export type ThemeData = z.infer<typeof ThemeDataSchema>;

// =====================================================
// Style Preset Schema
// =====================================================

export const StylePresetSchema = z.enum([
  'americana',
  'candyPink',
  'christmas',
  'classic',
  'easter',
  'fuchsia',
  'halloween',
  'mechanic',
  'minimal',
  'modern',
  'neon',
  'newyears',
  'playful',
  'primary',
  'professional',
  'rustic',
  'thanksgiving',
  'tropical',
  'tuxedo',
  'vibrant',
]);

export type StylePreset = z.infer<typeof StylePresetSchema>;

// =====================================================
// Theme Base Schema (without ID for creation/backup)
// =====================================================

export const ThemeBaseSchema = z.object({
  nm: nameSchema,
  desc: descriptionSchema,
  stylePreset: StylePresetSchema.optional().nullable(),
  data: ThemeDataSchema,
  ai: z.boolean().default(false),
  pub: z.boolean().default(false),
  likeCnt: z.number().default(0),
  dlCnt: z.number().default(0),
  ver: z.number().default(1),
});

export type ThemeBase = z.infer<typeof ThemeBaseSchema>;

// =====================================================
// Theme Schema (includes ID and timestamps)
// =====================================================

export const ThemeSchema = ThemeBaseSchema.extend({
  id: z.uuid(),
  userId: z.uuid(),
  creatorUn: z.string().optional(),
  crt: z.string(),
  upd: z.string(),
});

export type Theme = z.infer<typeof ThemeSchema>;

// =====================================================
// Theme List Item Schema (lightweight for lists)
// =====================================================

export const ThemeListItemSchema = z.object({
  id: z.uuid(),
  nm: z.string(),
  desc: z.string().optional(),
  ai: z.boolean(),
  pub: z.boolean(),
  likeCnt: z.number(),
  dlCnt: z.number().optional(),
  ver: z.number(),
  /** Created timestamp */
  crt: z.string(),
  upd: z.string(),
  /** Username of the theme creator (for community themes) */
  creatorUn: z.string().optional().nullable(),
  /** Whether this theme has been revoked by its creator */
  revoked: z.boolean().optional(),
  /** Whether the current user has liked this theme */
  isLiked: z.boolean().optional(),
  /** Whether the current user has bookmarked this theme */
  isBookmarked: z.boolean().optional(),
  /** Light-mode palette colors, for list previews (empty when the theme has none) */
  palette: z.array(z.string()).optional(),
  /** Light-mode heading font name, for list previews */
  headingFont: z.string().nullable().optional(),
  /** Light-mode body font name, for list previews */
  bodyFont: z.string().nullable().optional(),
});

export type ThemeListItem = z.infer<typeof ThemeListItemSchema>;

// =====================================================
// Create/Update Schemas
// =====================================================

export const CreateThemeSchema = z.object({
  nm: z.string().min(1, 'Theme name is required').max(50),
  desc: z.string().max(200).optional(),
  stylePreset: StylePresetSchema.optional().nullable(),
  data: ThemeDataSchema,
  ai: z.boolean().optional().default(false),
});

export type CreateTheme = z.infer<typeof CreateThemeSchema>;

export const UpdateThemeSchema = z.object({
  nm: z.string().min(1).max(50).optional(),
  desc: z.string().max(200).optional(),
  stylePreset: StylePresetSchema.optional().nullable(),
  data: ThemeDataSchema.optional(),
  pub: z.boolean().optional(),
});

export type UpdateTheme = z.infer<typeof UpdateThemeSchema>;

// =====================================================
// Version Check Schema
// =====================================================

export const ThemeVersionSchema = z.object({
  themeVer: z.number(),
  cacheKey: z.string(),
});

export type ThemeVersion = z.infer<typeof ThemeVersionSchema>;

export const ThemeListVersionSchema = z.object({
  listVer: z.number(),
  cacheKey: z.string(),
});

export type ThemeListVersion = z.infer<typeof ThemeListVersionSchema>;

// =====================================================
// Theme Limits
// =====================================================

export const THEME_LIMITS = {
  free: 10,
  premium: 50,
  maxPublished: 10,
  maxIconSizeKB: 10,
  dailyIconGenerationLimit: 50,
};

// =====================================================
// AI Generation Raw Schema (for structured output)
// =====================================================
// Simplified schema for Gemini structured output.
// Uses z.string() for font families to avoid enum state explosion.
// The full ThemeDataSchema is used for validation after generation.

// IMPORTANT: Use min(3) to prevent empty/invalid strings in AI output.
// Minimum valid color: 3 chars (CSS names like "red", "tan")
// Hex colors: #RGB (4), #RRGGBB (7), #RRGGBBAA (9)
// Without this, Gemini may return "" for optional fields, which fails validation.
const HexColorRawSchema = z.string().min(3).max(32);

const ColorPaletteRawSchema = z.object({
  primary: HexColorRawSchema,
  primaryContrast: HexColorRawSchema,
  primaryShade: HexColorRawSchema,
  primaryTint: HexColorRawSchema,
  secondary: HexColorRawSchema,
  secondaryContrast: HexColorRawSchema,
  tertiary: HexColorRawSchema,
  tertiaryContrast: HexColorRawSchema,
  success: HexColorRawSchema,
  successContrast: HexColorRawSchema,
  warning: HexColorRawSchema,
  warningContrast: HexColorRawSchema,
  danger: HexColorRawSchema,
  dangerContrast: HexColorRawSchema,
  info: HexColorRawSchema,
  infoContrast: HexColorRawSchema,
  background: HexColorRawSchema,
  backgroundAlt: HexColorRawSchema,
  surface: HexColorRawSchema,
  surfaceAlt: HexColorRawSchema,
  text: HexColorRawSchema,
  textSecondary: HexColorRawSchema,
  textMuted: HexColorRawSchema,
  textInverse: HexColorRawSchema,
  border: HexColorRawSchema,
  borderLight: HexColorRawSchema,
  borderFocus: HexColorRawSchema,
  disabled: HexColorRawSchema.optional(),
  disabledContrast: HexColorRawSchema.optional(),
  // Required in the AI response contract only. Charts, category icons, and
  // account badges fall back to a generic palette when this is missing, which
  // silently strips the theme's identity from those surfaces, so structured
  // output must force the model to supply one. The stored-theme schema keeps
  // it optional so themes saved before this contract still validate.
  palette: z.array(HexColorRawSchema).min(8).max(12),
  income: HexColorRawSchema.optional(),
});

const TypographyRawSchema = z.object({
  heading: z.string().min(1).max(100), // Display/heading font
  body: z.string().min(1).max(100), // Body text font (also used for data/numbers)
  headingSize: z.number().min(75).max(125).optional(), // Percentage scale for heading font (default 100)
  headingWeight: z.number().min(100).max(900).optional(), // CSS font weight for headings (default 400)
  bodySize: z.number().min(75).max(125).optional(), // Percentage scale for body font (default 100)
  bodyWeight: z.number().min(100).max(900).optional(), // CSS font weight for body text (default 400)
});

const GridColorsRawSchema = z.object({
  row: HexColorRawSchema.optional(),
  rowAlt: HexColorRawSchema,
  rowBorder: HexColorRawSchema.optional(),
  col: HexColorRawSchema.optional(),
  colAlt: HexColorRawSchema,
  colBorder: HexColorRawSchema.optional(),
});

const ThemeVariantRawSchema = z.object({
  colors: ColorPaletteRawSchema,
  typography: TypographyRawSchema,
  grid: GridColorsRawSchema,
});

/**
 * Raw schema for AI theme generation (structured output).
 * Uses z.string() for fonts to avoid Gemini's state limit.
 * After generation, validate with ThemeDataSchema for type safety.
 */
export const ThemeDataRawSchema = z.object({
  light: ThemeVariantRawSchema,
  dark: ThemeVariantRawSchema,
});

export const FEATURE_AVAILABILITY = {
  free: {
    createThemes: true,
    generateColors: false,
    byoaiColors: true,
    generateIcons: false,
    uploadIcons: true,
    useTemplates: true,
    useCommunityThemes: true,
    publishThemes: false,
  },
  premium: {
    createThemes: true,
    generateColors: true,
    byoaiColors: true,
    generateIcons: true,
    uploadIcons: true,
    useTemplates: true,
    useCommunityThemes: true,
    publishThemes: true,
  },
};

// =====================================================
// Theme Backup Schema (for export/import)
// =====================================================

export const ThemeBackupSchema = z.object({
  backupDate: z.string(),
  backupVersion: z.literal(1),
  theme: ThemeBaseSchema,
});

export type ThemeBackup = z.infer<typeof ThemeBackupSchema>;

/**
 * Validate theme backup data
 * @returns { success: true, data: ThemeBackup } or { success: false, errors: string[] }
 */
export function validateThemeBackup(data: unknown): {
  success: boolean;
  data?: ThemeBackup;
  errors?: string[];
} {
  const result = ThemeBackupSchema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return {
    success: false,
    errors: result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`),
  };
}
