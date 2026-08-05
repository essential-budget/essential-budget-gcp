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
import {
  ensureContrastRatio,
  getContrastRatio,
  MIN_TEXT_CONTRAST,
} from './ColorContrastUtils';

/**
 * Force a text color to clear WCAG AA (4.5:1) against EVERY surface it can
 * render on (page background, item surface, card surface). Nudges against
 * the worst-contrast surface first; if the nudged color still fails any
 * surface, falls back to black or white, whichever clears the most.
 */
export function ensureContrastOnSurfaces(
  foreground: string,
  surfaces: string[],
  minContrast: number = MIN_TEXT_CONTRAST,
): string {
  const worst = surfaces.reduce((a, b) =>
    getContrastRatio(foreground, a) <= getContrastRatio(foreground, b) ? a : b,
  );
  const adjusted = ensureContrastRatio(foreground, worst, minContrast);
  const minRatio = (color: string) =>
    Math.min(...surfaces.map((s) => getContrastRatio(color, s)));
  if (minRatio(adjusted) >= minContrast) {
    return adjusted;
  }
  return minRatio('#000000') >= minRatio('#FFFFFF') ? '#000000' : '#FFFFFF';
}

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

  // Text ramp legibility (D-037): the text colors feature styles consume
  // directly must clear WCAG AA on every theme surface, matching the
  // enforcement generateIonicColorOverrides applies to the --ion-* text vars.
  if (colors.background && colors.surface && colors.surfaceAlt) {
    const surfaces = [colors.background, colors.surface, colors.surfaceAlt];
    for (const key of ['text', 'textSecondary', 'textMuted'] as const) {
      const value = colors[key];
      if (typeof value === 'string') {
        css[`${CSS_PREFIX}-${COLOR_CSS_MAP[key]}`] = ensureContrastOnSurfaces(
          value,
          surfaces,
        );
      }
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

  // Accessibility: text must clear WCAG AA (4.5:1) against every surface it
  // renders on (page background, item surface, card surface). A well-formed
  // theme passes through unchanged; a bad pairing is nudged (or falls back to
  // black/white). Every text-derived variable below builds on these enforced
  // colors so fonts stay legible even when the theme data itself is off.
  const textSurfaces = [colors.background, colors.surface, colors.surfaceAlt];
  const accessibleText = ensureContrastOnSurfaces(colors.text, textSurfaces);
  const accessibleSecondary = ensureContrastOnSurfaces(
    colors.textSecondary,
    textSurfaces,
  );

  // Ionic's stepped colors blend background toward text (step-50 nearest the
  // background, step-950 nearest the text). Components use them for muted
  // text, hairlines, and subtle fills; without them those pieces fall back to
  // Ionic's light-palette defaults and vanish on themed surfaces.
  const stepVars: Record<string, string> = {};
  for (let step = 50; step <= 950; step += 50) {
    let mixed = mixHexColors(colors.background, accessibleText, step / 1000);
    // Steps from 400 up are used by Ionic components as muted TEXT (card
    // content is step-550, hint text step-400), so they must clear WCAG AA
    // like every other font color (D-037). Lower steps are surface and
    // hairline roles and stay subtle.
    if (step >= 400) {
      mixed = ensureContrastOnSurfaces(mixed, textSurfaces);
    }
    stepVars[`--ion-color-step-${step}`] = mixed;
    // 50/100 stay semantic (backgroundAlt/surface, set below); fill the rest.
    if (step > 100) {
      stepVars[`--ion-background-color-step-${step}`] = mixed;
    }
    stepVars[`--ion-text-color-step-${step}`] = mixHexColors(
      accessibleText,
      colors.background,
      step / 1000,
    );
  }

  return {
    ...stepVars,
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

    // Medium color (secondary text, icons): contrast-enforced (D-037), and
    // the shade (which components also use for text) re-enforced after the
    // darkening step so it cannot dip back below the threshold.
    '--ion-color-medium': accessibleSecondary,
    '--ion-color-medium-contrast': colors.background,
    '--ion-color-medium-shade': ensureContrastOnSurfaces(
      adjustColorBrightness(accessibleSecondary, -15),
      textSurfaces,
    ),
    '--ion-color-medium-tint': adjustColorBrightness(accessibleSecondary, 15),

    // Dark color: Ionic's semantic "highest contrast against the background"
    // (near-black in the light palette, near-white in the dark palette).
    // Components use it for emphasized text, so it maps to the theme's
    // contrast-enforced text color, never a fixed dark value.
    '--ion-color-dark': accessibleText,
    '--ion-color-dark-rgb': hexToRgb(accessibleText),
    '--ion-color-dark-contrast': colors.background,
    '--ion-color-dark-shade': adjustColorBrightness(accessibleText, -15),
    '--ion-color-dark-tint': adjustColorBrightness(accessibleText, 15),

    // Background/Surface
    '--ion-background-color': colors.background,
    '--ion-background-color-rgb': hexToRgb(colors.background),
    '--ion-background-color-step-50': colors.backgroundAlt,
    '--ion-background-color-step-100': colors.surface,
    '--ion-item-background': colors.surface,
    '--ion-card-background': colors.surfaceAlt,
    '--ion-toolbar-background': colors.surface,
    // Custom theme variables for components that need direct access
    '--eb-theme-surface': colors.surface,
    '--eb-theme-surface-alt': colors.surfaceAlt,

    // Text (contrast-enforced; see accessibleText above). The rgb companion
    // feeds Ionic internals like rgba(var(--ion-text-color-rgb), 0.6), which
    // segment buttons use for their unselected labels.
    '--ion-text-color': accessibleText,
    '--ion-text-color-rgb': hexToRgb(accessibleText),

    // Border
    '--ion-border-color': colors.border,
  };
}

/**
 * Mix two hex colors: ratio 0 returns `from`, 1 returns `to`.
 */
function mixHexColors(from: string, to: string, ratio: number): string {
  const f = from.replace('#', '');
  const t = to.replace('#', '');
  const channel = (offset: number) => {
    const a = parseInt(f.substring(offset, offset + 2), 16);
    const b = parseInt(t.substring(offset, offset + 2), 16);
    return Math.round(a + (b - a) * ratio)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(2)}${channel(4)}`;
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
