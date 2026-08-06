import { z } from 'zod';
import { nameSchema, descriptionSchema } from '../validation-helpers';

/**
 * Icon Set Schema - AI Theme Generation Feature
 * Uses abbreviated field names for wire format (API)
 */

// =====================================================
// Icon Categories (shared between frontend and backend)
// =====================================================

/**
 * Standard icon categories for budgeting icons
 * Used by AI to suggest categories and for icon picker grouping
 */
export const ICON_CATEGORIES = {
  BANKING_AND_FINANCE: 'Banking & Finance',
  BUSINESS_AND_WORK: 'Business & Work',
  HOUSING: 'Housing',
  TRANSPORTATION: 'Transportation',
  UTILITIES: 'Utilities',
  FOOD: 'Food',
  HEALTHCARE: 'Healthcare',
  PERSONAL: 'Personal',
  EDUCATION: 'Education',
  ENTERTAINMENT: 'Entertainment',
  TRAVEL: 'Travel',
  FAMILY_AND_PETS: 'Family & Pets',
  SPECIAL: 'Special',
  SUBSCRIPTIONS: 'Subscriptions',
  TRACKING: 'Tracking',
} as const;

/** List of all icon category names for use in prompts and validation */
export const ICON_CATEGORY_NAMES = Object.values(ICON_CATEGORIES);

export type IconCategory =
  (typeof ICON_CATEGORIES)[keyof typeof ICON_CATEGORIES];

// =====================================================
// Imagen Model Quality
// =====================================================

/**
 * AI image generation quality levels
 * - fast: Quick generation, lower quality ($0.02/image)
 * - standard: Balanced quality/speed ($0.04/image)
 * - high: Best quality, slower ($0.06/image)
 */
export const ImagenQualitySchema = z.enum(['fast', 'standard', 'high']);
export type ImagenQuality = z.infer<typeof ImagenQualitySchema>;

/**
 * Line thickness options for generated icons
 * Values represent SVG stroke-width in a 512 viewBox
 * - thin: Light, delicate lines (4)
 * - medium: Balanced weight (8)
 * - thick: Bold, chunky lines like Lucide (12)
 */
export const LineThicknessSchema = z.enum(['thin', 'medium', 'thick']);
export type LineThickness = z.infer<typeof LineThicknessSchema>;

/** Maps line thickness option to SVG stroke-width value */
export const LINE_THICKNESS_VALUES: Record<LineThickness, number> = {
  thin: 4,
  medium: 8,
  thick: 12,
};

/**
 * Corner smoothing percentage (0-100) for generated icons
 * Controls how potrace handles corners when converting PNG to SVG
 * Maps to potrace alphaMax: 0% = 0 (sharp), 100% = 1.3 (smooth)
 * Default 77% ≈ alphaMax 1.0 (potrace default behavior)
 */
export const CornerSmoothingSchema = z.number().int().min(0).max(100);
export type CornerSmoothing = z.infer<typeof CornerSmoothingSchema>;

/** Default corner smoothing percentage (77% ≈ alphaMax 1.0) */
export const DEFAULT_CORNER_SMOOTHING = 77;

/** Maximum potrace alphaMax value (at 100% smoothing) */
export const MAX_ALPHA_MAX = 1.3;

/**
 * Converts corner smoothing percentage (0-100) to potrace alphaMax (0-1.3)
 */
export function cornerSmoothingToAlphaMax(percentage: number): number {
  return (percentage / 100) * MAX_ALPHA_MAX;
}

// =====================================================
// Icon Status
// =====================================================

export const IconStatusSchema = z.enum([
  'pending',
  'generating',
  'generated',
  'failed',
]);
export type IconStatus = z.infer<typeof IconStatusSchema>;

// =====================================================
// Icon Item Schema (base icon in a set)
// =====================================================

export const IconItemBaseSchema = z.object({
  key: z.string().min(1).max(50),
  nm: z.string().min(1).max(50),
  desc: z.string().min(3).max(300),
  svg: z.string().nullable().optional(),
  sts: IconStatusSchema.default('pending'),
  err: z.string().nullable().optional(),
  genAt: z.string().nullable().optional(),
  /** Icon category (e.g., "Banking & Finance", "Food") */
  cat: z.string().max(50).nullable().optional(),
  /** Search tags/synonyms for the icon */
  tags: z.array(z.string().max(50)).max(20).nullable().optional(),
  /** AI-expanded visual description for generating variations */
  expDesc: z.string().max(500).nullable().optional(),
  /** Per-icon corner smoothing override (0-100, null = use icon set default) */
  cornerSmoothing: CornerSmoothingSchema.nullable().optional(),
});

export type IconItemBase = z.infer<typeof IconItemBaseSchema>;

export const IconItemSchema = IconItemBaseSchema.extend({
  id: z.uuid(),
  setId: z.uuid(),
  crt: z.string(),
  creator: z.string().nullable().optional(), // Username of icon creator
});

export type IconItem = z.infer<typeof IconItemSchema>;

// =====================================================
// Effective Icon Schema (merged base + overrides)
// =====================================================

export const EffectiveIconSchema = z.object({
  /** Icon item ID (for community icon sets, needed for likes) */
  id: z.uuid().optional(),
  key: z.string(),
  nm: z.string(),
  desc: z.string(),
  svg: z.string().nullable(),
  sts: z.string(),
  isOvr: z.boolean(),
  isAdd: z.boolean(),
  baseId: z.uuid().nullable(),
  ovrId: z.uuid().nullable(),
  /** AI prompt used for generation */
  aiPmt: z.string().nullable().optional(),
  /** Timestamp when text moderation passed */
  txtModAt: z.string().nullable().optional(),
  /** Timestamp when image moderation passed */
  modAt: z.string().nullable().optional(),
  /** Icon name frozen at moderation time (for safe publishing) */
  modNm: z.string().nullable().optional(),
  /** Icon description frozen at moderation time (for safe publishing) */
  modDesc: z.string().nullable().optional(),
  /** Username of the icon creator */
  creator: z.string().nullable().optional(),
  /** Timestamp when icon was created */
  crt: z.string().nullable().optional(),
  /** Icon category (e.g., "Banking & Finance", "Food") */
  cat: z.string().nullable().optional(),
  /** Search tags/synonyms for the icon */
  tags: z.array(z.string()).nullable().optional(),
  /** AI-expanded visual description for generating variations */
  expDesc: z.string().nullable().optional(),
  /** Per-icon corner smoothing override (0-100, null = use icon set default) */
  cornerSmoothing: CornerSmoothingSchema.nullable().optional(),
  /** Like count for this icon (community icon sets only) */
  likeCnt: z.number().optional(),
  /** Whether the current user has liked this icon (community icon sets only) */
  isLiked: z.boolean().optional(),
});

export type EffectiveIcon = z.infer<typeof EffectiveIconSchema>;

// =====================================================
// Icon Set Base Schema (without ID for creation/backup)
// =====================================================

export const IconSetBaseSchema = z.object({
  nm: nameSchema,
  desc: descriptionSchema,
  icnStyle: z.string().max(100).optional(),
  lineThk: LineThicknessSchema.default('thick'),
  cornerSmoothing: CornerSmoothingSchema.default(DEFAULT_CORNER_SMOOTHING),
  /** Whether to include default icon mappings (Lucide icons) */
  useDef: z.boolean().default(false),
  pub: z.boolean().default(false),
  likeCnt: z.number().default(0),
  dlCnt: z.number().default(0),
  ver: z.number().default(1),
});

export type IconSetBase = z.infer<typeof IconSetBaseSchema>;

// =====================================================
// Icon Set Schema (includes ID and timestamps)
// =====================================================

export const IconSetSchema = IconSetBaseSchema.extend({
  id: z.uuid(),
  /** Creator ID - null if the creator deleted their account (see migration 065) */
  creatorId: z.uuid().nullable(),
  creatorUn: z.string().optional(),
  icnUpd: z.string(),
  crt: z.string(),
  upd: z.string(),
  /** Whether this icon set has been revoked by its creator */
  revoked: z.boolean().optional(),
});

export type IconSet = z.infer<typeof IconSetSchema>;

// =====================================================
// Icon Set List Item Schema (lightweight for lists)
// =====================================================

/** A single preview icon attached to a featured icon set card */
export const FeaturedIconSetPreviewIconSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  svg: z.string(),
});

export type FeaturedIconSetPreviewIcon = z.infer<
  typeof FeaturedIconSetPreviewIconSchema
>;

export const IconSetListItemSchema = z.object({
  id: z.uuid(),
  nm: z.string(),
  desc: z.string().optional().nullable(),
  icnStyle: z.string().optional().nullable(),
  lineThk: LineThicknessSchema.default('thick'),
  cornerSmoothing: CornerSmoothingSchema.default(DEFAULT_CORNER_SMOOTHING),
  /** Whether to include default icon mappings (Lucide icons) */
  useDef: z.boolean().default(false),
  icnCnt: z.number(),
  creatorUn: z.string().optional().nullable(),
  pub: z.boolean(),
  likeCnt: z.number(),
  dlCnt: z.number().optional(),
  isMine: z.boolean().optional(),
  isLiked: z.boolean().optional(),
  /** Whether the current user has bookmarked this icon set */
  isBookmarked: z.boolean().optional(),
  ver: z.number(),
  /** Created timestamp */
  crt: z.string(),
  upd: z.string(),
  /** Whether this icon set has been revoked by its creator */
  revoked: z.boolean().optional(),
  /** First few generated icons for picker/list previews (community search) */
  previewIcons: z.array(FeaturedIconSetPreviewIconSchema).optional(),
});

export type IconSetListItem = z.infer<typeof IconSetListItemSchema>;

// =====================================================
// Icon Set with Icons Schema (full detail)
// =====================================================

export const IconSetWithIconsSchema = IconSetSchema.extend({
  icons: z.array(IconItemSchema),
});

export type IconSetWithIcons = z.infer<typeof IconSetWithIconsSchema>;

// =====================================================
// User Icon Override Schema (sparse override)
// =====================================================

export const IconOverrideSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  setId: z.uuid(),
  baseId: z.uuid().nullable(),
  key: z.string(),
  nm: z.string().nullable().optional(),
  desc: z.string().nullable().optional(),
  svg: z.string().nullable().optional(),
  isHid: z.boolean().default(false),
  isAdd: z.boolean().default(false),
  crt: z.string(),
  upd: z.string(),
  /** Icon category (e.g., "Banking & Finance", "Food") */
  cat: z.string().nullable().optional(),
  /** Search tags/synonyms for the icon */
  tags: z.array(z.string()).nullable().optional(),
});

export type IconOverride = z.infer<typeof IconOverrideSchema>;

// =====================================================
// Create/Update Schemas
// =====================================================

export const CreateIconSetSchema = z.object({
  nm: z.string().min(1, 'Icon set name is required').max(50),
  desc: z.string().max(1000).optional(),
  icnStyle: z.string().max(100).optional(),
  lineThk: LineThicknessSchema.optional(),
  cornerSmoothing: CornerSmoothingSchema.optional(),
  useDef: z.boolean().optional(),
});

export type CreateIconSet = z.infer<typeof CreateIconSetSchema>;

export const UpdateIconSetSchema = z.object({
  nm: z.string().min(1).max(50).optional(),
  desc: z.string().max(1000).optional(),
  icnStyle: z.string().max(100).optional(),
  lineThk: LineThicknessSchema.optional(),
  cornerSmoothing: CornerSmoothingSchema.optional(),
  useDef: z.boolean().optional(),
  pub: z.boolean().optional(),
});

export type UpdateIconSet = z.infer<typeof UpdateIconSetSchema>;

// =====================================================
// Icon CRUD Schemas
// =====================================================

export const CreateIconSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(50)
    .regex(
      /^[A-Z][a-zA-Z0-9]*$/,
      'Key must be PascalCase (e.g., ShoppingCart)',
    ),
  nm: z.string().min(1).max(50),
  desc: z.string().min(3).max(300),
});

export type CreateIcon = z.infer<typeof CreateIconSchema>;

export const UpdateIconSchema = z.object({
  nm: z.string().min(1).max(50).optional(),
  desc: z.string().min(3).max(300).optional(),
  // SVG is never accepted from the client. To change an icon's image, pass the
  // generationId returned by the generate endpoint; the server reads the SVG it
  // itself produced from its generation cache. Omit to leave the SVG unchanged
  // (metadata-only edit).
  generationId: z.uuid().optional(),
  cat: z.string().max(50).nullable().optional(), // Icon category
  tags: z.array(z.string().max(30)).max(20).nullable().optional(), // Search tags
});

export type UpdateIcon = z.infer<typeof UpdateIconSchema>;

/**
 * Schema for saving AI-generated icons.
 * The SVG and moderation results are NOT supplied by the client — they are read
 * from the server-side generation cache via generationId. Only user-editable
 * fields (name, description, category, tags) are accepted here.
 */
export const SaveAIGeneratedIconSchema = z.object({
  generationId: z.uuid(), // Server-side reference to the generated SVG + moderation
  nm: z.string().min(1).max(50), // User's name for the icon
  desc: z.string().max(300), // User's description
  category: z.string().max(50).optional(), // AI-suggested or user-selected category
  tags: z.array(z.string().max(30)).max(20).optional(), // AI-suggested or user-edited tags
});

export type SaveAIGeneratedIcon = z.infer<typeof SaveAIGeneratedIconSchema>;

// =====================================================
// Icon Override Schemas
// =====================================================

export const CreateIconOverrideSchema = z.object({
  baseId: z.uuid().optional().nullable(),
  key: z.string().min(1).max(50),
  nm: z.string().max(50).optional(),
  desc: z.string().max(300).optional(),
  // NOTE: this path still accepts a client SVG, which is sanitized on ingest
  // (DOMPurify in the repository). Migrating it to the generationId token is a
  // follow-up gated on reconciling the override route path (frontend posts to
  // /overrides/:key, backend route is /:id/overrides with the key in the body).
  svg: z.string().max(10240).optional(),
  isHid: z.boolean().optional(),
  isAdd: z.boolean().optional(),
  cat: z.string().max(50).optional().nullable(),
  tags: z.array(z.string().max(30)).max(20).optional().nullable(),
});

export type CreateIconOverride = z.infer<typeof CreateIconOverrideSchema>;

export const UpdateIconOverrideSchema = z.object({
  nm: z.string().max(50).optional().nullable(),
  desc: z.string().max(300).optional().nullable(),
  svg: z.string().max(10240).optional().nullable(),
  isHid: z.boolean().optional(),
  cat: z.string().max(50).optional().nullable(),
  tags: z.array(z.string().max(30)).max(20).optional().nullable(),
});

export type UpdateIconOverride = z.infer<typeof UpdateIconOverrideSchema>;

// =====================================================
// Version Check Schema
// =====================================================

export const IconSetVersionSchema = z.object({
  baseVer: z.number(),
  usrVer: z.number(),
  cacheKey: z.string(),
});

export type IconSetVersion = z.infer<typeof IconSetVersionSchema>;

// =====================================================
// Search/Filter Schemas
// =====================================================

export const IconSetSearchSchema = z.object({
  q: z.string().max(100).optional(),
  sortBy: z.enum(['popular', 'likes', 'recent']).default('popular'),
  limit: z.number().min(1).max(100).default(20),
  offset: z.number().min(0).default(0),
});

export type IconSetSearch = z.infer<typeof IconSetSearchSchema>;

// =====================================================
// Like/Unlike Schemas
// =====================================================

export const IconSetLikeSchema = z.object({
  setId: z.uuid(),
});

export type IconSetLike = z.infer<typeof IconSetLikeSchema>;

// =====================================================
// Featured Content Schemas (Discover Page)
// =====================================================

/** Time period for filtering featured content (Discover page) */
export const TimePeriodSchema = z.enum(['day', 'week', 'month', 'year']);
export type TimePeriod = z.infer<typeof TimePeriodSchema>;

/** Default time period for featured content queries */
export const DEFAULT_TIME_PERIOD: TimePeriod = 'week';

/** Featured icon for Discover page (top-liked icons) */
export const FeaturedIconSchema = z.object({
  id: z.uuid(),
  iconSetId: z.uuid(),
  iconSetName: z.string(),
  key: z.string(),
  name: z.string(),
  svg: z.string().nullable(),
  likeCnt: z.number(),
  periodLikes: z.number(),
  isLiked: z.boolean(),
  creatorUn: z.string().nullable(),
});

export type FeaturedIcon = z.infer<typeof FeaturedIconSchema>;

/** Featured icon set for Discover page (top-liked icon sets) */
export const FeaturedIconSetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  iconStyle: z.string().nullable(),
  iconCount: z.number(),
  likeCnt: z.number(),
  periodLikes: z.number(),
  isLiked: z.boolean(),
  creatorUn: z.string().nullable(),
  previewIcons: z.array(FeaturedIconSetPreviewIconSchema),
});

export type FeaturedIconSet = z.infer<typeof FeaturedIconSetSchema>;

/** Featured theme for Discover page (top-liked themes) */
export const FeaturedThemeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  likeCnt: z.number(),
  dlCnt: z.number(),
  periodLikes: z.number(),
  isLiked: z.boolean(),
  creatorUn: z.string().nullable(),
  /** The theme's full light-variant palette, hex or CSS color names */
  palette: z.array(z.string()),
  /** Heading font name (Google Font or system font); null if the theme has no typography. */
  headingFont: z.string().nullable(),
  /** Body font name (Google Font or system font); null if the theme has no typography. */
  bodyFont: z.string().nullable(),
});

export type FeaturedTheme = z.infer<typeof FeaturedThemeSchema>;

// =====================================================
// Publish Schema
// =====================================================

export const PublishIconSetSchema = z.object({
  nm: z.string().min(1).max(50),
});

export type PublishIconSet = z.infer<typeof PublishIconSetSchema>;

// =====================================================
// Icon Set Backup Schema (for export/import)
// =====================================================

/**
 * Schema for a single icon in the backup manifest
 * Uses the base icon properties without IDs
 * Note: All icons are AI-generated (src field removed as redundant)
 * Note: Icons are sorted alphabetically by name in grid (sort field removed)
 */
export const IconSetBackupIconSchema = z.object({
  key: z.string().min(1).max(50),
  nm: z.string().min(1).max(50),
  desc: z.string().max(300),
  // SVG is stored in separate files in the ZIP, referenced by key
  creator: z.string().optional(), // Username of the icon creator
  crt: z.string().optional(), // ISO timestamp when icon was created
});

export type IconSetBackupIcon = z.infer<typeof IconSetBackupIconSchema>;

/**
 * Schema for the icon set backup manifest (manifest.json in ZIP)
 */
export const IconSetBackupManifestSchema = z.object({
  backupDate: z.string(),
  backupVersion: z.literal(1),
  iconSet: z.object({
    nm: nameSchema,
    desc: descriptionSchema,
    icnStyle: z.string().max(100).optional(),
    lineThk: LineThicknessSchema.default('thick'),
    cornerSmoothing: CornerSmoothingSchema.default(DEFAULT_CORNER_SMOOTHING),
    useDef: z.boolean().default(false),
  }),
  icons: z.array(IconSetBackupIconSchema),
});

export type IconSetBackupManifest = z.infer<typeof IconSetBackupManifestSchema>;
