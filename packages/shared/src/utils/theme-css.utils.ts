/**
 * Theme CSS Utilities
 *
 * Converts theme data to CSS custom properties for dynamic theming.
 * Maps schema field names to semantic CSS variable names.
 */

import type {
  ThemeVariant,
  ColorPalette,
  Typography,
  GridColors,
} from '../schemas/budget-tracker/theme.schema';
import { isSafeFontName } from './font-name.utils';

/**
 * CSS variable prefix for theme properties
 */
const CSS_PREFIX = '--eb-theme';

/**
 * Map of color keys to CSS variable names
 */
const COLOR_CSS_MAP: Record<keyof ColorPalette, string> = {
  // Primary
  primary: 'primary',
  primaryContrast: 'primary-contrast',
  primaryShade: 'primary-shade',
  primaryTint: 'primary-tint',

  // Secondary
  secondary: 'secondary',
  secondaryContrast: 'secondary-contrast',

  // Tertiary
  tertiary: 'tertiary',
  tertiaryContrast: 'tertiary-contrast',

  // Semantic
  success: 'success',
  successContrast: 'success-contrast',
  warning: 'warning',
  warningContrast: 'warning-contrast',
  danger: 'danger',
  dangerContrast: 'danger-contrast',
  info: 'info',
  infoContrast: 'info-contrast',

  // Backgrounds
  background: 'background',
  backgroundAlt: 'background-alt',
  surface: 'surface',
  surfaceAlt: 'surface-alt',

  // Text
  text: 'text',
  textSecondary: 'text-secondary',
  textMuted: 'text-muted',
  textInverse: 'text-inverse',

  // Borders
  border: 'border',
  borderLight: 'border-light',
  borderFocus: 'border-focus',

  // Disabled state
  disabled: 'disabled',
  disabledContrast: 'disabled-contrast',

  // Palette colors for categories/accounts/charts
  palette: 'palette',

  // Income color (for income categories)
  income: 'income',
};

/**
 * System fonts with their native fallback stacks.
 * These don't need loading - they're built into the OS.
 */
const SYSTEM_FONT_STACKS: Record<string, string> = {
  'system-ui':
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  monospace:
    'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

/**
 * Get the CSS font-family value for any font.
 * Works with system fonts (native fallback stacks) or any Google Font (loaded on demand).
 * If offline and the Google Font isn't cached, the fallback will be used.
 */
function getFontFamilyStack(fontName: string): string {
  // Check if it's a system font with a predefined stack
  if (fontName in SYSTEM_FONT_STACKS) {
    return SYSTEM_FONT_STACKS[fontName];
  }
  // Runtime backstop (M6): never interpolate a font name that could break out of
  // the CSS string context into the injected theme CSS. Anything failing the
  // charset falls back to the safe default stack instead.
  if (!isSafeFontName(fontName)) {
    return 'system-ui, sans-serif';
  }
  // For Google Fonts - quote the name and add system fallback
  return `"${fontName}", system-ui, sans-serif`;
}

/**
 * Convert a color palette to CSS custom properties
 */
function colorsToCss(colors: ColorPalette): Record<string, string> {
  const css: Record<string, string> = {};

  // Map all single-value colors
  for (const [key, value] of Object.entries(colors)) {
    // Skip array fields - handled separately below
    if (key === 'palette') continue;

    const cssName = COLOR_CSS_MAP[key as keyof ColorPalette];
    if (cssName && typeof value === 'string') {
      css[`${CSS_PREFIX}-${cssName}`] = value;
    }
  }

  // Handle palette colors array
  const paletteColors = colors.palette;
  if (paletteColors && Array.isArray(paletteColors)) {
    paletteColors.forEach((color, index) => {
      css[`${CSS_PREFIX}-palette-${index + 1}`] = color;
    });
    css[`${CSS_PREFIX}-palette-count`] = String(paletteColors.length);

    // Also set chart colors for backward compatibility
    paletteColors.forEach((color, index) => {
      css[`${CSS_PREFIX}-chart-${index + 1}`] = color;
    });
    css[`${CSS_PREFIX}-chart-count`] = String(paletteColors.length);
  }

  return css;
}

/**
 * Convert typography settings to CSS custom properties.
 * Note: --eb-theme-font-data maps to body font for backward compatibility with existing CSS selectors.
 *
 * Size values are converted from percentage (75-125) to decimal multipliers (0.75-1.25).
 * Weight values are passed through directly (100-900).
 */
function typographyToCss(typography: Typography): Record<string, string> {
  const bodyFontStack = getFontFamilyStack(typography.body);

  // Convert percentage to decimal multiplier (100 -> 1, 110 -> 1.1, etc.)
  const headingSize = (typography.headingSize ?? 100) / 100;
  const bodySize = (typography.bodySize ?? 100) / 100;

  return {
    // Individual font families
    [`${CSS_PREFIX}-font-heading`]: getFontFamilyStack(typography.heading),
    [`${CSS_PREFIX}-font-body`]: bodyFontStack,
    [`${CSS_PREFIX}-font-data`]: bodyFontStack, // Maps to body font (data font removed from schema)
    // Legacy single font variable (maps to body font for backwards compatibility)
    [`${CSS_PREFIX}-font-family`]: bodyFontStack,
    // Font size multipliers (decimal, e.g., 1.1 for 110%)
    [`${CSS_PREFIX}-font-heading-size`]: String(headingSize),
    [`${CSS_PREFIX}-font-body-size`]: String(bodySize),
    // Font weights (100-900)
    [`${CSS_PREFIX}-font-heading-weight`]: String(
      typography.headingWeight ?? 400,
    ),
    [`${CSS_PREFIX}-font-body-weight`]: String(typography.bodyWeight ?? 400),
  };
}

/**
 * Convert grid colors to CSS custom properties
 * Note: rowHover and rowSelected are auto-derived in CSS using color-mix()
 */
function gridColorsToCss(grid: GridColors): Record<string, string> {
  return {
    // Row colors
    ...(grid.row && { [`${CSS_PREFIX}-grid-row`]: grid.row }),
    [`${CSS_PREFIX}-grid-row-alt`]: grid.rowAlt,
    ...(grid.rowBorder && {
      [`${CSS_PREFIX}-grid-row-border`]: grid.rowBorder,
    }),
    // Column colors
    ...(grid.col && { [`${CSS_PREFIX}-grid-col`]: grid.col }),
    [`${CSS_PREFIX}-grid-col-alt`]: grid.colAlt,
    ...(grid.colBorder && {
      [`${CSS_PREFIX}-grid-col-border`]: grid.colBorder,
    }),
  };
}

/**
 * Convert a complete theme variant to CSS custom properties object
 */
export function themeVariantToCssProperties(
  variant: ThemeVariant,
): Record<string, string> {
  return {
    ...colorsToCss(variant.colors),
    ...typographyToCss(variant.typography),
    ...gridColorsToCss(variant.grid),
  };
}

/**
 * Convert CSS properties object to a CSS string
 */
export function cssPropertiesToString(
  properties: Record<string, string>,
): string {
  return Object.entries(properties)
    .map(([key, value]) => `${key}: ${value};`)
    .join('\n');
}

/**
 * Get the CSS variable prefix used for theme properties
 */
export function getThemeCssPrefix(): string {
  return CSS_PREFIX;
}

/**
 * Generate CSS string for a theme variant (for SSR or stylesheet injection)
 */
export function generateThemeCss(
  variant: ThemeVariant,
  selector: string = ':root',
): string {
  const properties = themeVariantToCssProperties(variant);
  const cssContent = cssPropertiesToString(properties);

  return `${selector} {\n${cssContent}\n}`;
}

/**
 * Get font family CSS value from font name
 */
export function getFontFamilyCss(fontName: string): string {
  return getFontFamilyStack(fontName);
}

/**
 * Generate Ionic framework font overrides from theme typography
 * Maps theme fonts to Ionic's CSS variables
 */
export function generateIonicFontOverrides(
  typography: Typography,
): Record<string, string> {
  return {
    // --ion-font-family is used by Ionic for all default text
    // We set it to the body font for general UI text
    '--ion-font-family': getFontFamilyStack(typography.body),
  };
}

export function generateIonicColorOverrides(
  colors: ColorPalette,
): Record<string, string> {
  // Calculate RGB values for colors that need them (for rgba() usage)
  const primaryRgb = hexToRgb(colors.primary);
  const secondaryRgb = hexToRgb(colors.secondary);
  const surfaceAltRgb = hexToRgb(colors.surfaceAlt);

  return {
    // Primary (with RGB for gradients/transparency)
    '--ion-color-primary': colors.primary,
    '--ion-color-primary-rgb': primaryRgb,
    '--ion-color-primary-contrast': colors.primaryContrast,
    '--ion-color-primary-shade': colors.primaryShade,
    '--ion-color-primary-tint': colors.primaryTint,

    // Secondary
    '--ion-color-secondary': colors.secondary,
    '--ion-color-secondary-rgb': secondaryRgb,
    '--ion-color-secondary-contrast': colors.secondaryContrast,
    '--ion-color-secondary-shade': adjustColorBrightness(colors.secondary, -15),
    '--ion-color-secondary-tint': adjustColorBrightness(colors.secondary, 15),

    // Tertiary
    '--ion-color-tertiary': colors.tertiary,
    '--ion-color-tertiary-contrast': colors.tertiaryContrast,
    '--ion-color-tertiary-shade': adjustColorBrightness(colors.tertiary, -15),
    '--ion-color-tertiary-tint': adjustColorBrightness(colors.tertiary, 15),

    // Success
    '--ion-color-success': colors.success,
    '--ion-color-success-contrast': colors.successContrast,
    '--ion-color-success-shade': adjustColorBrightness(colors.success, -15),
    '--ion-color-success-tint': adjustColorBrightness(colors.success, 15),

    // Warning
    '--ion-color-warning': colors.warning,
    '--ion-color-warning-contrast': colors.warningContrast,
    '--ion-color-warning-shade': adjustColorBrightness(colors.warning, -15),
    '--ion-color-warning-tint': adjustColorBrightness(colors.warning, 15),

    // Danger
    '--ion-color-danger': colors.danger,
    '--ion-color-danger-contrast': colors.dangerContrast,
    '--ion-color-danger-shade': adjustColorBrightness(colors.danger, -15),
    '--ion-color-danger-tint': adjustColorBrightness(colors.danger, 15),

    // Light color (for backgrounds, cards, inputs) - uses surfaceAlt
    '--ion-color-light': colors.surfaceAlt,
    '--ion-color-light-rgb': surfaceAltRgb,
    '--ion-color-light-contrast': colors.text,
    '--ion-color-light-shade': adjustColorBrightness(colors.surfaceAlt, -10),
    '--ion-color-light-tint': adjustColorBrightness(colors.surfaceAlt, 10),

    // Medium color (for secondary text, icons)
    '--ion-color-medium': colors.textSecondary,
    '--ion-color-medium-contrast': colors.background,
    '--ion-color-medium-shade': adjustColorBrightness(
      colors.textSecondary,
      -15,
    ),
    '--ion-color-medium-tint': adjustColorBrightness(colors.textSecondary, 15),

    // Background/Surface
    '--ion-background-color': colors.background,
    '--ion-background-color-step-50': colors.backgroundAlt,
    '--ion-background-color-step-100': colors.surface,
    '--ion-item-background': colors.surface,
    '--ion-card-background': colors.surfaceAlt,
    '--ion-toolbar-background': colors.surface,
    // Custom theme variables for components that need direct access
    '--eb-theme-surface': colors.surface,
    '--eb-theme-surface-alt': colors.surfaceAlt,

    // Text
    '--ion-text-color': colors.text,

    // Border
    '--ion-border-color': colors.border,
  };
}

/**
 * Convert hex color to RGB string (e.g., "255, 255, 255")
 */
function hexToRgb(hex: string): string {
  const color = hex.replace('#', '');
  const r = parseInt(color.substring(0, 2), 16);
  const g = parseInt(color.substring(2, 4), 16);
  const b = parseInt(color.substring(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

/**
 * Adjust hex color brightness
 * @param hex - Hex color string (e.g., "#FF5500")
 * @param percent - Brightness adjustment (-100 to 100)
 */
function adjustColorBrightness(hex: string, percent: number): string {
  // Remove # if present
  const color = hex.replace('#', '');

  // Parse RGB values
  const r = parseInt(color.substring(0, 2), 16);
  const g = parseInt(color.substring(2, 4), 16);
  const b = parseInt(color.substring(4, 6), 16);

  // Adjust brightness
  const adjust = (value: number) => {
    const adjusted = value + (value * percent) / 100;
    return Math.max(0, Math.min(255, Math.round(adjusted)));
  };

  const newR = adjust(r).toString(16).padStart(2, '0');
  const newG = adjust(g).toString(16).padStart(2, '0');
  const newB = adjust(b).toString(16).padStart(2, '0');

  return `#${newR}${newG}${newB}`;
}
