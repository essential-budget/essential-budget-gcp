/**
 * Palette Color Utilities
 *
 * Dynamic color resolution for categories, accounts, and history based on theme palette.
 *
 * Color Assignment Rules:
 * - Income categories: Always use theme's `inc` color (green by default)
 * - Expense categories: Use `pal[topLevelIndex % pal.length]`
 * - Transfer categories: Share palette sequence with expenses
 * - Accounts: Use `pal[accountIndex % pal.length]`
 * - Subcategories: Lighter shade of parent color (+20%)
 */

import { lightenColor, ensureIconContrast } from './ColorContrastUtils';

// Default income color (green) - used when theme doesn't specify one
export const DEFAULT_INCOME_COLOR = '#10b981';

// Default disabled color (gray) - used when theme doesn't specify one
export const DEFAULT_DISABLED_COLOR = '#9e9e9e';

// Default palette colors (no greens) - used when theme doesn't specify palette
export const DEFAULT_PALETTE: string[] = [
  '#3880ff', // Blue
  '#5260ff', // Indigo
  '#eb445a', // Red
  '#ffc409', // Yellow
  '#3dc2ff', // Cyan
  '#92949c', // Gray
  '#f4a261', // Orange
  '#8b5cf6', // Purple
];

// Percentage to lighten subcategory colors
const SUBCATEGORY_LIGHTEN_PERCENT = 20;

export interface ThemePalette {
  /** Palette colors (8-12 hex colors) for expenses/transfers/accounts */
  pal: string[];
  /** Income color (typically green) */
  inc: string;
  /** Disabled/resolved event color (typically gray) */
  dis: string;
}

export interface ColorResolutionContext {
  /** Theme palette with pal and inc colors */
  palette: ThemePalette;
  /** Current background color (for contrast adjustment) */
  backgroundColor: string;
}

/**
 * Category type constants
 * (Import from types/budget-tracker if needed - these are local aliases)
 */
const INCOME_CATEGORY = 'I' as const;
const EXPENSE_CATEGORY = 'E' as const;
const TRANSFER_CATEGORY = 'T' as const;

type CategoryType =
  | typeof INCOME_CATEGORY
  | typeof EXPENSE_CATEGORY
  | typeof TRANSFER_CATEGORY;

/**
 * Minimal category interface for color resolution
 */
export interface CategoryForColor {
  typ: CategoryType;
  sort: number;
  par?: string;
}

/**
 * Calculate the palette index for a top-level Expense or Transfer category.
 * Income categories return -1 (they use inc color, not palette).
 *
 * @param category - The category to get index for
 * @param allCategories - All categories in the budget (needed to calculate position)
 * @returns The palette index (0-based), or -1 for Income categories
 */
export function getTopLevelCategoryIndex(
  category: CategoryForColor,
  allCategories: CategoryForColor[],
): number {
  if (category.typ === INCOME_CATEGORY) {
    return -1; // Income doesn't use palette index
  }

  // Get all top-level E/T categories sorted by sort order
  const topLevelET = allCategories
    .filter(
      (c) =>
        !c.par && (c.typ === EXPENSE_CATEGORY || c.typ === TRANSFER_CATEGORY),
    )
    .sort((a, b) => a.sort - b.sort);

  return topLevelET.findIndex((c) => c.sort === category.sort);
}

/**
 * Find the top-level parent of a category (or itself if already top-level).
 *
 * @param category - The category to find parent for
 * @param allCategories - All categories in the budget
 * @returns The top-level parent category, or the category itself if already top-level
 */
export function findTopLevelParent<
  T extends CategoryForColor & { id?: string },
>(category: T, allCategories: T[]): T {
  if (!category.par) {
    return category; // Already top-level
  }

  const parent = allCategories.find((c) => c.id === category.par);
  if (!parent) {
    return category; // Parent not found, treat as top-level
  }

  return findTopLevelParent(parent, allCategories);
}

/**
 * Get the color for a category based on its type and position.
 *
 * @param category - The category to get color for
 * @param allCategories - All categories in the budget (for index calculation)
 * @param context - Color resolution context with palette and background
 * @returns The resolved hex color (with contrast adjustment applied)
 */
export function getCategoryColor<T extends CategoryForColor & { id?: string }>(
  category: T,
  allCategories: T[],
  context: ColorResolutionContext,
): string {
  const { palette, backgroundColor } = context;
  let baseColor: string;

  if (category.typ === INCOME_CATEGORY) {
    // Income always uses income color
    baseColor = palette.inc;

    // Subcategory income: lighten the income color
    if (category.par) {
      baseColor = lightenColor(baseColor, SUBCATEGORY_LIGHTEN_PERCENT);
    }
  } else {
    // Expense or Transfer
    const topLevel = findTopLevelParent(category, allCategories);
    const topLevelIndex = getTopLevelCategoryIndex(topLevel, allCategories);
    const safeIndex = Math.max(0, topLevelIndex);

    baseColor = palette.pal[safeIndex % palette.pal.length];

    // Subcategory: lighten the parent color
    if (category.par) {
      baseColor = lightenColor(baseColor, SUBCATEGORY_LIGHTEN_PERCENT);
    }
  }

  // Apply contrast adjustment for visibility
  return ensureIconContrast(baseColor, backgroundColor);
}

/**
 * Get the color for an account based on its position.
 *
 * @param accountIndex - The account's index (by sort order)
 * @param context - Color resolution context with palette and background
 * @returns The resolved hex color (with contrast adjustment applied)
 */
export function getAccountColor(
  accountIndex: number,
  context: ColorResolutionContext,
): string {
  const { palette, backgroundColor } = context;
  const baseColor = palette.pal[accountIndex % palette.pal.length];
  return ensureIconContrast(baseColor, backgroundColor);
}

/**
 * Resolve a historical color from stored palette index.
 * Used for displaying history records with colors matching current theme.
 *
 * @param palIdx - The stored palette index (undefined for income or legacy records)
 * @param catTyp - The category type ('I' for income, 'E' for expense, 'T' for transfer)
 * @param catPar - Parent category ID if subcategory (for lightening), undefined otherwise
 * @param context - Color resolution context with palette and background
 * @returns The resolved hex color
 */
export function resolveHistoricalColor(
  palIdx: number | undefined,
  catTyp: string,
  catPar: string | undefined,
  context: ColorResolutionContext,
): string {
  const { palette, backgroundColor } = context;
  const isIncome = catTyp === INCOME_CATEGORY;
  const isSubcategory = catPar !== undefined;
  let baseColor: string;

  if (isIncome) {
    baseColor = palette.inc;
  } else if (palIdx === undefined) {
    // Legacy record without palette index - use first palette color
    baseColor = palette.pal[0];
  } else {
    baseColor = palette.pal[palIdx % palette.pal.length];
  }

  // Apply subcategory lightening
  if (isSubcategory) {
    baseColor = lightenColor(baseColor, SUBCATEGORY_LIGHTEN_PERCENT);
  }

  return ensureIconContrast(baseColor, backgroundColor);
}

/**
 * Get the palette index and parent ID to store in history when resolving an item.
 *
 * @param category - The category of the item being resolved
 * @param allCategories - All categories in the budget
 * @returns Object with palIdx (null for income) and catPar (parent category ID or undefined)
 */
export function getPaletteIndexForHistory<
  T extends CategoryForColor & { id?: string },
>(
  category: T,
  allCategories: T[],
): { palIdx: number | null; catPar: string | undefined } {
  // Store parent ID if this is a subcategory (for color lightening at render time)
  const catPar = category.par;

  if (category.typ === INCOME_CATEGORY) {
    return { palIdx: null, catPar };
  }

  const topLevel = findTopLevelParent(category, allCategories);
  const topLevelIndex = getTopLevelCategoryIndex(topLevel, allCategories);

  return {
    palIdx: Math.max(0, topLevelIndex),
    catPar,
  };
}

/**
 * Create a default theme palette from existing chrt array or defaults.
 * Used for backward compatibility when theme has chrt but not pal/inc.
 *
 * @param chrt - Optional legacy chart colors array
 * @returns ThemePalette with pal, inc, and dis
 */
export function createThemePalette(chrt?: string[]): ThemePalette {
  return {
    pal: chrt ?? DEFAULT_PALETTE,
    inc: DEFAULT_INCOME_COLOR,
    dis: DEFAULT_DISABLED_COLOR,
  };
}

/**
 * Get ThemePalette from a theme's color palette, handling backward compatibility.
 *
 * @param colors - Theme's ColorPalette object
 * @returns ThemePalette with pal, inc, and dis
 */
export function getThemePaletteFromColors(colors: {
  palette?: string[];
  income?: string;
  disabled?: string;
  chart?: string[];
}): ThemePalette {
  return {
    // Prefer palette, fall back to chart, then defaults
    pal: colors.palette ?? colors.chart ?? DEFAULT_PALETTE,
    // Prefer income, fall back to default green
    inc: colors.income ?? DEFAULT_INCOME_COLOR,
    // Prefer disabled, fall back to default gray
    dis: colors.disabled ?? DEFAULT_DISABLED_COLOR,
  };
}
