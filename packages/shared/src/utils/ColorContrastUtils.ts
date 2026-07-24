/**
 * Color Contrast Utility
 *
 * WCAG-compliant contrast calculations and color adjustment
 * for ensuring icon visibility on any background.
 */

import { htmlColorToHex } from './ColorValidationUtils';

const MIN_ICON_CONTRAST = 3.0; // WCAG AA for graphics
const MIN_TEXT_CONTRAST = 4.5; // WCAG AA for normal text

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface RgbaColor extends RgbColor {
  a: number;
}

function parseColorForContrast(color: string): RgbaColor {
  const normalized = htmlColorToHex(color);
  if (!normalized) throw new Error(`Invalid CSS color: ${color}`);
  const digits = normalized.slice(1);
  return {
    r: parseInt(digits.slice(0, 2), 16),
    g: parseInt(digits.slice(2, 4), 16),
    b: parseInt(digits.slice(4, 6), 16),
    a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
  };
}

function compositeRgb(foreground: RgbaColor, background: RgbColor): RgbColor {
  return {
    r: foreground.r * foreground.a + background.r * (1 - foreground.a),
    g: foreground.g * foreground.a + background.g * (1 - foreground.a),
    b: foreground.b * foreground.a + background.b * (1 - foreground.a),
  };
}

/**
 * Parse hex color to RGB values
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const { r, g, b } = parseColorForContrast(hex);
  return { r, g, b };
}

/**
 * Calculate relative luminance per WCAG formula
 * https://www.w3.org/WAI/GL/wiki/Relative_luminance
 */
export function getRelativeLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const sRGB = c / 255;
    return sRGB <= 0.03928
      ? sRGB / 12.92
      : Math.pow((sRGB + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

/**
 * Calculate contrast ratio between two colors
 * Returns ratio in range [1, 21]
 */
export function getContrastRatio(color1: string, color2: string): number {
  const white = { r: 255, g: 255, b: 255 };
  const background = compositeRgb(parseColorForContrast(color2), white);
  const foreground = compositeRgb(parseColorForContrast(color1), background);

  const l1 = getRelativeLuminance(foreground.r, foreground.g, foreground.b);
  const l2 = getRelativeLuminance(background.r, background.g, background.b);

  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);

  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Determine if a background is light or dark
 */
export function isLightBackground(backgroundColor: string): boolean {
  const rgb = compositeRgb(parseColorForContrast(backgroundColor), {
    r: 255,
    g: 255,
    b: 255,
  });
  const luminance = getRelativeLuminance(rgb.r, rgb.g, rgb.b);
  return luminance > 0.179; // Standard threshold
}

/**
 * Darken a hex color by a percentage
 */
export function darkenColor(hex: string, percent: number): string {
  const rgb = hexToRgb(hex);
  const factor = 1 - percent / 100;

  const r = Math.max(0, Math.round(rgb.r * factor));
  const g = Math.max(0, Math.round(rgb.g * factor));
  const b = Math.max(0, Math.round(rgb.b * factor));

  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

/**
 * Lighten a hex color by a percentage
 */
export function lightenColor(hex: string, percent: number): string {
  const rgb = hexToRgb(hex);
  const factor = percent / 100;

  const r = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * factor));
  const g = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * factor));
  const b = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * factor));

  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

/**
 * Adjust icon color for visibility against a background
 *
 * Algorithm:
 * 1. Check if current contrast >= 3.0 (WCAG AA for graphics)
 * 2. If not, darken for light backgrounds, lighten for dark backgrounds
 * 3. Adjust in 10% increments until contrast >= 3.0
 *
 * @param iconColor - The original icon color (hex)
 * @param backgroundColor - The background color to contrast against (hex)
 * @param minContrast - Minimum contrast ratio (default: 3.0)
 * @returns Adjusted color that meets contrast requirements
 */
function stepForegroundAwayFromBackground(
  foreground: string,
  background: string,
  minContrast: number,
): string {
  const towardDark = isLightBackground(background);
  let adjusted = foreground;
  for (
    let iteration = 0;
    iteration < 10 && getContrastRatio(adjusted, background) < minContrast;
    iteration += 1
  ) {
    adjusted = towardDark
      ? darkenColor(adjusted, 10)
      : lightenColor(adjusted, 10);
  }
  return adjusted;
}

export function ensureIconContrast(
  iconColor: string,
  backgroundColor: string,
  minContrast: number = MIN_ICON_CONTRAST,
): string {
  const normalizedIcon = iconColor.toUpperCase();
  const normalizedBg = backgroundColor.toUpperCase();

  if (getContrastRatio(normalizedIcon, normalizedBg) >= minContrast) {
    return normalizedIcon;
  }

  return stepForegroundAwayFromBackground(
    normalizedIcon,
    normalizedBg,
    minContrast,
  );
}

/**
 * Force a foreground color to clear a contrast ratio against a background.
 *
 * Unlike {@link ensureIconContrast} this never returns a color that still
 * falls short. Nudging preserves the theme's hue where it can, but a color
 * that is already at the end of its range (pure black on mid-grey, say)
 * cannot be nudged further, so the last resort is black or white. One of
 * those always clears 4.5:1 against any background.
 */
export function ensureContrastRatio(
  foreground: string,
  background: string,
  minContrast: number = MIN_TEXT_CONTRAST,
): string {
  const normalizedFg = foreground.toUpperCase();
  const normalizedBg = background.toUpperCase();

  if (getContrastRatio(normalizedFg, normalizedBg) >= minContrast) {
    return normalizedFg;
  }

  const nudged = stepForegroundAwayFromBackground(
    normalizedFg,
    normalizedBg,
    minContrast,
  );
  if (getContrastRatio(nudged, normalizedBg) >= minContrast) {
    return nudged;
  }

  return getContrastRatio('#000000', normalizedBg) >=
    getContrastRatio('#FFFFFF', normalizedBg)
    ? '#000000'
    : '#FFFFFF';
}

/**
 * Get a default icon color for a background
 */
export function getDefaultIconColor(backgroundColor: string): string {
  return isLightBackground(backgroundColor) ? '#000000' : '#FFFFFF';
}

/**
 * Check if a color has sufficient contrast against both light and dark backgrounds
 */
export function hasUniversalContrast(
  color: string,
  lightBg: string = '#FFFFFF',
  darkBg: string = '#1F1F1F',
  minContrast: number = MIN_ICON_CONTRAST,
): boolean {
  return (
    getContrastRatio(color, lightBg) >= minContrast &&
    getContrastRatio(color, darkBg) >= minContrast
  );
}

/**
 * Get an accessible text color for legal/important text.
 * Returns the original text color if contrast is sufficient,
 * otherwise returns black or white based on background luminance.
 *
 * @param textColor - The original text color (hex)
 * @param backgroundColor - The background color to contrast against (hex)
 * @param minContrast - Minimum contrast ratio (default: 4.5 WCAG AA)
 * @returns Text color that meets contrast requirements
 */
export function getAccessibleTextColor(
  textColor: string,
  backgroundColor: string,
  minContrast: number = MIN_TEXT_CONTRAST,
): string {
  const contrast = getContrastRatio(textColor, backgroundColor);
  if (contrast >= minContrast) {
    return textColor;
  }
  return isLightBackground(backgroundColor) ? '#000000' : '#FFFFFF';
}

export { MIN_ICON_CONTRAST, MIN_TEXT_CONTRAST };
