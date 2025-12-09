import { z } from 'zod';
import { nameSchema, descriptionSchema } from '../validation-helpers';

/**
 * Theme Schema - AI Theme Generation Feature
 * Uses abbreviated field names for wire format (API)
 */

// =====================================================
// Color Palette Schema
// =====================================================

const HexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Must be valid hex color');

const ColorPaletteSchema = z.object({
  // Primary colors
  pri: HexColorSchema,
  priC: HexColorSchema,
  priS: HexColorSchema,
  priT: HexColorSchema,

  // Secondary colors
  sec: HexColorSchema,
  secC: HexColorSchema,

  // Tertiary colors
  ter: HexColorSchema,
  terC: HexColorSchema,

  // Semantic colors
  suc: HexColorSchema,
  sucC: HexColorSchema,
  wrn: HexColorSchema,
  wrnC: HexColorSchema,
  dng: HexColorSchema,
  dngC: HexColorSchema,
  inf: HexColorSchema,
  infC: HexColorSchema,

  // Background colors
  bg: HexColorSchema,
  bgAlt: HexColorSchema,
  srf: HexColorSchema,
  srfAlt: HexColorSchema,

  // Text colors
  txt: HexColorSchema,
  txtSec: HexColorSchema,
  txtMut: HexColorSchema,
  txtInv: HexColorSchema,

  // Border colors
  brd: HexColorSchema,
  brdLt: HexColorSchema,
  brdFcs: HexColorSchema,

  // Chart colors (8-12 for data visualization)
  chrt: z.array(HexColorSchema).min(8).max(12),
});

export type ColorPalette = z.infer<typeof ColorPaletteSchema>;

// =====================================================
// Typography Schema
// =====================================================

const FontFamilySchema = z.enum([
  'system-ui',
  'Inter',
  'Roboto',
  'SF Pro',
  'Helvetica Neue',
  'Open Sans',
  'Lato',
  'Poppins',
  'Nunito',
  'Montserrat',
  // Serif options
  'Georgia',
  'Merriweather',
  'Playfair Display',
  'Source Serif Pro',
  'Lora',
]);

const MonoFontFamilySchema = z.enum([
  'ui-monospace',
  'SF Mono',
  'Fira Code',
  'JetBrains Mono',
  'Consolas',
  'Monaco',
  'Source Code Pro',
]);

const TypographySchema = z.object({
  // Font families
  fnt: FontFamilySchema,
  fntMono: MonoFontFamilySchema,

  // Font weights
  fwNorm: z.enum(['300', '400', '500']),
  fwMed: z.enum(['500', '600']),
  fwBold: z.enum(['600', '700', '800']),

  // Sizing
  fntScale: z.number().min(0.85).max(1.15),
  lnHgt: z.number().min(1.2).max(1.8),
  ltrSpc: z.number().min(-0.02).max(0.05),

  // Heading styles
  hdStyle: z.enum(['normal', 'italic']).default('normal'),
  hdTrans: z.enum(['none', 'uppercase', 'capitalize']).default('none'),

  // Number display (critical for finance app)
  numFnt: z.enum(['tabular', 'proportional']).default('tabular'),
  curWgt: z.enum(['normal', 'bold']).default('bold'),
});

export type Typography = z.infer<typeof TypographySchema>;

// =====================================================
// Spacing Schema
// =====================================================

const SpacingSchema = z.object({
  brSm: z.number().min(0).max(8),
  brMd: z.number().min(0).max(16),
  brLg: z.number().min(0).max(24),
  brFull: z.boolean(), // Pill-shaped buttons
  spcScale: z.number().min(0.8).max(1.2),
  brWidth: z.enum(['1px', '2px']),
});

export type Spacing = z.infer<typeof SpacingSchema>;

// =====================================================
// Component Styles Schema
// =====================================================

const ComponentStylesSchema = z.object({
  btnStyle: z.enum(['filled', 'outlined', 'soft', 'ghost']),
  inpStyle: z.enum(['filled', 'outlined', 'underlined']),
  cardStyle: z.enum(['flat', 'raised', 'bordered', 'glass']),
  listStyle: z.enum(['default', 'cards', 'minimal', 'separated']),
  hdrStyle: z.enum(['solid', 'transparent', 'blurred', 'gradient']),
  tabStyle: z.enum(['solid', 'transparent', 'blurred', 'floating']),
});

export type ComponentStyles = z.infer<typeof ComponentStylesSchema>;

// =====================================================
// Effects Schema
// =====================================================

const EffectsSchema = z.object({
  shdInt: z.enum(['none', 'subtle', 'medium', 'strong']),
  glass: z.boolean(), // Enable glassmorphism where supported
});

export type Effects = z.infer<typeof EffectsSchema>;

// =====================================================
// Grid Layout Schema
// =====================================================

const GridLayoutSchema = z.object({
  grdDens: z.enum(['compact', 'default', 'comfortable']).default('default'),
  grdLine: z.enum(['none', 'horizontal', 'full', 'zebra']).default('horizontal'),
  cardGap: z.enum(['tight', 'default', 'loose']).default('default'),
});

export type GridLayout = z.infer<typeof GridLayoutSchema>;

// =====================================================
// Chart Style Schema
// =====================================================

const ChartStyleSchema = z.object({
  chrtStyle: z.enum(['filled', 'outlined', 'gradient']).default('filled'),
  legStyle: z.enum(['default', 'minimal', 'hidden']).default('default'),
  tipStyle: z.enum(['default', 'minimal', 'detailed']).default('default'),
  grdLines: z.enum(['none', 'horizontal', 'both', 'subtle']).default('horizontal'),
  dpStyle: z.enum(['none', 'dot', 'ring']).default('dot'),
  lnThick: z.enum(['thin', 'default', 'thick']).default('default'),
});

export type ChartStyle = z.infer<typeof ChartStyleSchema>;

// =====================================================
// Icon Style Schema
// =====================================================

const IconStyleSchema = z.object({
  icnSize: z.enum(['small', 'default', 'large']).default('default'),
  icnWgt: z.enum(['light', 'regular', 'bold']).default('regular'),
  icnFill: z.enum(['outlined', 'filled', 'duotone']).default('outlined'),
});

export type IconStyle = z.infer<typeof IconStyleSchema>;

// =====================================================
// Complete Theme Variant Schema (Single Variant - Light or Dark)
// =====================================================

export const ThemeVariantSchema = z.object({
  clr: ColorPaletteSchema,
  typ: TypographySchema,
  spc: SpacingSchema,
  cmp: ComponentStylesSchema,
  eff: EffectsSchema,
  grd: GridLayoutSchema,
  chrt: ChartStyleSchema,
  icn: IconStyleSchema,
});

export type ThemeVariant = z.infer<typeof ThemeVariantSchema>;

// =====================================================
// Complete Theme Data Schema (Light + Dark)
// =====================================================

export const ThemeDataSchema = z.object({
  lt: ThemeVariantSchema,
  dk: ThemeVariantSchema,
});

export type ThemeData = z.infer<typeof ThemeDataSchema>;

// =====================================================
// Theme Generation Prompts Schema
// =====================================================

export const ThemePromptsSchema = z.object({
  desc: z.string().min(10).max(500),
  icnStyle: z.string().min(3).max(100),
  addl: z.string().max(500).optional(),
  preset: z.enum(['modern', 'classic', 'playful', 'professional', 'minimal', 'vibrant']).optional(),
});

export type ThemePrompts = z.infer<typeof ThemePromptsSchema>;

// =====================================================
// Background Image Schema
// =====================================================

export const BackgroundImageSchema = z.object({
  data: z.string().optional(),
  desc: z.string().max(500).optional(),
  src: z.enum(['ai-generated', 'uploaded']).default('ai-generated'),
  sts: z.enum(['pending', 'generating', 'generated', 'failed']).default('pending'),
  err: z.string().optional(),
  genAt: z.string().optional(),
});

export type BackgroundImage = z.infer<typeof BackgroundImageSchema>;

export const BackgroundVariantSchema = z.object({
  hdr: BackgroundImageSchema.optional(),
  ftr: BackgroundImageSchema.optional(),
});

export type BackgroundVariant = z.infer<typeof BackgroundVariantSchema>;

export const ThemeBackgroundsSchema = z.object({
  lt: BackgroundVariantSchema.optional(),
  dk: BackgroundVariantSchema.optional(),
});

export type ThemeBackgrounds = z.infer<typeof ThemeBackgroundsSchema>;

// =====================================================
// Theme Base Schema (without ID for creation/backup)
// =====================================================

export const ThemeBaseSchema = z.object({
  nm: nameSchema,
  desc: descriptionSchema,
  icnSetId: z.string().uuid().optional().nullable(),
  data: ThemeDataSchema,
  bgs: ThemeBackgroundsSchema.optional(),
  prm: ThemePromptsSchema.optional(),
  ai: z.boolean().default(false),
  pub: z.boolean().default(false),
  cpFrom: z.string().uuid().optional().nullable(),
  cpCnt: z.number().default(0),
  likeCnt: z.number().default(0),
  ver: z.number().default(1),
});

export type ThemeBase = z.infer<typeof ThemeBaseSchema>;

// =====================================================
// Theme Schema (includes ID and timestamps)
// =====================================================

export const ThemeSchema = ThemeBaseSchema.extend({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  creatorUn: z.string().optional(),
  crt: z.string(),
  upd: z.string(),
});

export type Theme = z.infer<typeof ThemeSchema>;

// =====================================================
// Theme List Item Schema (lightweight for lists)
// =====================================================

export const ThemeListItemSchema = z.object({
  id: z.string().uuid(),
  nm: z.string(),
  desc: z.string().optional(),
  icnSetId: z.string().uuid().optional().nullable(),
  ai: z.boolean(),
  pub: z.boolean(),
  cpCnt: z.number(),
  likeCnt: z.number(),
  ver: z.number(),
  upd: z.string(),
});

export type ThemeListItem = z.infer<typeof ThemeListItemSchema>;

// =====================================================
// Create/Update Schemas
// =====================================================

export const CreateThemeSchema = z.object({
  nm: z.string().min(1, 'Theme name is required').max(50),
  desc: z.string().max(200).optional(),
  icnSetId: z.string().uuid().optional().nullable(),
  data: ThemeDataSchema,
  prm: ThemePromptsSchema.optional(),
  ai: z.boolean().optional().default(false),
});

export type CreateTheme = z.infer<typeof CreateThemeSchema>;

export const UpdateThemeSchema = z.object({
  nm: z.string().min(1).max(50).optional(),
  desc: z.string().max(200).optional(),
  icnSetId: z.string().uuid().optional().nullable(),
  data: ThemeDataSchema.optional(),
  prm: ThemePromptsSchema.optional(),
  pub: z.boolean().optional(),
});

export type UpdateTheme = z.infer<typeof UpdateThemeSchema>;

// =====================================================
// Version Check Schema
// =====================================================

export const ThemeVersionSchema = z.object({
  themeVer: z.number(),
  icnSetId: z.string().uuid().optional().nullable(),
  icnSetVer: z.number().optional(),
  usrOverVer: z.number().optional(),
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
  maxBackgroundSizeKB: 50,
  backgroundQuality: 0.7,
  maxIconSizeKB: 10,
  dailyBackgroundGenerationLimit: 20,
  dailyIconGenerationLimit: 50,
};

export const FEATURE_AVAILABILITY = {
  free: {
    createThemes: true,
    generateColors: false,
    byoaiColors: true,
    generateBackgrounds: false,
    uploadBackgrounds: true,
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
    generateBackgrounds: true,
    uploadBackgrounds: true,
    generateIcons: true,
    uploadIcons: true,
    useTemplates: true,
    useCommunityThemes: true,
    publishThemes: true,
  },
};
