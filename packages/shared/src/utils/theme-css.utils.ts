/**
 * Theme CSS Utilities
 *
 * Converts theme data to CSS custom properties for dynamic theming.
 * Maps abbreviated schema field names to semantic CSS variable names.
 */

import type { ThemeVariant, ColorPalette, Typography, Spacing, Effects } from '../schemas/budget-tracker/theme.schema';

/**
 * CSS variable prefix for theme properties
 */
const CSS_PREFIX = '--eb-theme';

/**
 * Map of abbreviated color keys to CSS variable names
 */
const COLOR_CSS_MAP: Record<keyof ColorPalette, string> = {
  // Primary
  pri: 'primary',
  priC: 'primary-contrast',
  priS: 'primary-shade',
  priT: 'primary-tint',

  // Secondary
  sec: 'secondary',
  secC: 'secondary-contrast',

  // Tertiary
  ter: 'tertiary',
  terC: 'tertiary-contrast',

  // Semantic
  suc: 'success',
  sucC: 'success-contrast',
  wrn: 'warning',
  wrnC: 'warning-contrast',
  dng: 'danger',
  dngC: 'danger-contrast',
  inf: 'info',
  infC: 'info-contrast',

  // Backgrounds
  bg: 'background',
  bgAlt: 'background-alt',
  srf: 'surface',
  srfAlt: 'surface-alt',

  // Text
  txt: 'text',
  txtSec: 'text-secondary',
  txtMut: 'text-muted',
  txtInv: 'text-inverse',

  // Borders
  brd: 'border',
  brdLt: 'border-light',
  brdFcs: 'border-focus',

  // Chart colors handled separately
  chrt: 'chart',
};

/**
 * Map of font family abbreviations to CSS-safe values
 */
const FONT_FAMILY_MAP: Record<string, string> = {
  'system-ui': 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  'Inter': '"Inter", system-ui, sans-serif',
  'Roboto': '"Roboto", system-ui, sans-serif',
  'SF Pro': '"SF Pro Display", system-ui, sans-serif',
  'Helvetica Neue': '"Helvetica Neue", Helvetica, Arial, sans-serif',
  'Open Sans': '"Open Sans", system-ui, sans-serif',
  'Lato': '"Lato", system-ui, sans-serif',
  'Poppins': '"Poppins", system-ui, sans-serif',
  'Nunito': '"Nunito", system-ui, sans-serif',
  'Montserrat': '"Montserrat", system-ui, sans-serif',
  // Serif
  'Georgia': 'Georgia, "Times New Roman", serif',
  'Merriweather': '"Merriweather", Georgia, serif',
  'Playfair Display': '"Playfair Display", Georgia, serif',
  'Source Serif Pro': '"Source Serif Pro", Georgia, serif',
  'Lora': '"Lora", Georgia, serif',
};

/**
 * Map of monospace font family abbreviations to CSS-safe values
 */
const MONO_FONT_FAMILY_MAP: Record<string, string> = {
  'ui-monospace': 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  'SF Mono': '"SF Mono", ui-monospace, Menlo, Monaco, monospace',
  'Fira Code': '"Fira Code", ui-monospace, monospace',
  'JetBrains Mono': '"JetBrains Mono", ui-monospace, monospace',
  'Consolas': 'Consolas, ui-monospace, monospace',
  'Monaco': 'Monaco, ui-monospace, monospace',
  'Source Code Pro': '"Source Code Pro", ui-monospace, monospace',
};

/**
 * Shadow intensity map for box-shadow values
 */
const SHADOW_MAP: Record<Effects['shdInt'], string> = {
  none: 'none',
  subtle: '0 1px 3px rgba(0, 0, 0, 0.08)',
  medium: '0 2px 8px rgba(0, 0, 0, 0.12)',
  strong: '0 4px 16px rgba(0, 0, 0, 0.16)',
};

/**
 * Convert a color palette to CSS custom properties
 */
function colorsToCss(colors: ColorPalette): Record<string, string> {
  const css: Record<string, string> = {};

  // Map all single-value colors
  for (const [key, value] of Object.entries(colors)) {
    if (key === 'chrt') continue; // Handle chart colors separately

    const cssName = COLOR_CSS_MAP[key as keyof ColorPalette];
    if (cssName && typeof value === 'string') {
      css[`${CSS_PREFIX}-${cssName}`] = value;
    }
  }

  // Handle chart colors array
  if (colors.chrt && Array.isArray(colors.chrt)) {
    colors.chrt.forEach((color, index) => {
      css[`${CSS_PREFIX}-chart-${index + 1}`] = color;
    });
    css[`${CSS_PREFIX}-chart-count`] = String(colors.chrt.length);
  }

  return css;
}

/**
 * Convert typography settings to CSS custom properties
 */
function typographyToCss(typography: Typography): Record<string, string> {
  return {
    [`${CSS_PREFIX}-font-family`]: FONT_FAMILY_MAP[typography.fnt] || typography.fnt,
    [`${CSS_PREFIX}-font-mono`]: MONO_FONT_FAMILY_MAP[typography.fntMono] || typography.fntMono,
    [`${CSS_PREFIX}-font-weight-normal`]: typography.fwNorm,
    [`${CSS_PREFIX}-font-weight-medium`]: typography.fwMed,
    [`${CSS_PREFIX}-font-weight-bold`]: typography.fwBold,
    [`${CSS_PREFIX}-font-scale`]: String(typography.fntScale),
    [`${CSS_PREFIX}-line-height`]: String(typography.lnHgt),
    [`${CSS_PREFIX}-letter-spacing`]: `${typography.ltrSpc}em`,
    [`${CSS_PREFIX}-heading-style`]: typography.hdStyle,
    [`${CSS_PREFIX}-heading-transform`]: typography.hdTrans,
    [`${CSS_PREFIX}-number-font`]: typography.numFnt === 'tabular' ? 'tabular-nums' : 'normal',
    [`${CSS_PREFIX}-currency-weight`]: typography.curWgt === 'bold' ? '600' : '400',
  };
}

/**
 * Convert spacing settings to CSS custom properties
 */
function spacingToCss(spacing: Spacing): Record<string, string> {
  return {
    [`${CSS_PREFIX}-border-radius-sm`]: `${spacing.brSm}px`,
    [`${CSS_PREFIX}-border-radius-md`]: `${spacing.brMd}px`,
    [`${CSS_PREFIX}-border-radius-lg`]: `${spacing.brLg}px`,
    [`${CSS_PREFIX}-border-radius-full`]: spacing.brFull ? '9999px' : `${spacing.brLg}px`,
    [`${CSS_PREFIX}-spacing-scale`]: String(spacing.spcScale),
    [`${CSS_PREFIX}-border-width`]: spacing.brWidth,
  };
}

/**
 * Convert effects settings to CSS custom properties
 */
function effectsToCss(effects: Effects): Record<string, string> {
  return {
    [`${CSS_PREFIX}-shadow`]: SHADOW_MAP[effects.shdInt],
    [`${CSS_PREFIX}-glass-enabled`]: effects.glass ? '1' : '0',
    [`${CSS_PREFIX}-glass-blur`]: effects.glass ? '10px' : '0px',
    [`${CSS_PREFIX}-glass-opacity`]: effects.glass ? '0.7' : '1',
  };
}

/**
 * Convert a complete theme variant to CSS custom properties object
 */
export function themeVariantToCssProperties(variant: ThemeVariant): Record<string, string> {
  return {
    ...colorsToCss(variant.clr),
    ...typographyToCss(variant.typ),
    ...spacingToCss(variant.spc),
    ...effectsToCss(variant.eff),

    // Component styles as data attributes or CSS vars for conditional styling
    [`${CSS_PREFIX}-button-style`]: variant.cmp.btnStyle,
    [`${CSS_PREFIX}-input-style`]: variant.cmp.inpStyle,
    [`${CSS_PREFIX}-card-style`]: variant.cmp.cardStyle,
    [`${CSS_PREFIX}-list-style`]: variant.cmp.listStyle,
    [`${CSS_PREFIX}-header-style`]: variant.cmp.hdrStyle,
    [`${CSS_PREFIX}-tab-style`]: variant.cmp.tabStyle,

    // Grid layout
    [`${CSS_PREFIX}-grid-density`]: variant.grd.grdDens,
    [`${CSS_PREFIX}-grid-lines`]: variant.grd.grdLine,
    [`${CSS_PREFIX}-card-gap`]: variant.grd.cardGap,

    // Chart styles
    [`${CSS_PREFIX}-chart-style`]: variant.chrt.chrtStyle,
    [`${CSS_PREFIX}-legend-style`]: variant.chrt.legStyle,
    [`${CSS_PREFIX}-tooltip-style`]: variant.chrt.tipStyle,
    [`${CSS_PREFIX}-grid-lines-style`]: variant.chrt.grdLines,
    [`${CSS_PREFIX}-data-point-style`]: variant.chrt.dpStyle,
    [`${CSS_PREFIX}-line-thickness`]: variant.chrt.lnThick,

    // Icon styles
    [`${CSS_PREFIX}-icon-size`]: variant.icn.icnSize,
    [`${CSS_PREFIX}-icon-weight`]: variant.icn.icnWgt,
    [`${CSS_PREFIX}-icon-fill`]: variant.icn.icnFill,
  };
}

/**
 * Convert CSS properties object to a CSS string
 */
export function cssPropertiesToString(properties: Record<string, string>): string {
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

  return `${selector} {\n${cssContent
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')}\n}`;
}

/**
 * Create Ionic color overrides from theme colors
 * Maps our theme colors to Ionic's expected CSS variables
 */
export function generateIonicColorOverrides(colors: ColorPalette): Record<string, string> {
  return {
    // Primary
    '--ion-color-primary': colors.pri,
    '--ion-color-primary-contrast': colors.priC,
    '--ion-color-primary-shade': colors.priS,
    '--ion-color-primary-tint': colors.priT,

    // Secondary
    '--ion-color-secondary': colors.sec,
    '--ion-color-secondary-contrast': colors.secC,
    '--ion-color-secondary-shade': adjustColorBrightness(colors.sec, -15),
    '--ion-color-secondary-tint': adjustColorBrightness(colors.sec, 15),

    // Tertiary
    '--ion-color-tertiary': colors.ter,
    '--ion-color-tertiary-contrast': colors.terC,
    '--ion-color-tertiary-shade': adjustColorBrightness(colors.ter, -15),
    '--ion-color-tertiary-tint': adjustColorBrightness(colors.ter, 15),

    // Success
    '--ion-color-success': colors.suc,
    '--ion-color-success-contrast': colors.sucC,
    '--ion-color-success-shade': adjustColorBrightness(colors.suc, -15),
    '--ion-color-success-tint': adjustColorBrightness(colors.suc, 15),

    // Warning
    '--ion-color-warning': colors.wrn,
    '--ion-color-warning-contrast': colors.wrnC,
    '--ion-color-warning-shade': adjustColorBrightness(colors.wrn, -15),
    '--ion-color-warning-tint': adjustColorBrightness(colors.wrn, 15),

    // Danger
    '--ion-color-danger': colors.dng,
    '--ion-color-danger-contrast': colors.dngC,
    '--ion-color-danger-shade': adjustColorBrightness(colors.dng, -15),
    '--ion-color-danger-tint': adjustColorBrightness(colors.dng, 15),

    // Background/Surface
    '--ion-background-color': colors.bg,
    '--ion-background-color-step-50': colors.bgAlt,
    '--ion-background-color-step-100': colors.srf,
    '--ion-item-background': colors.srf,
    '--ion-card-background': colors.srfAlt,

    // Text
    '--ion-text-color': colors.txt,
    '--ion-color-medium': colors.txtSec,
    '--ion-color-light': colors.txtMut,

    // Border
    '--ion-border-color': colors.brd,
  };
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

