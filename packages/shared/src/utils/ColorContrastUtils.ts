/**
 * Color Contrast Utility
 *
 * WCAG-compliant contrast calculations and color adjustment
 * for ensuring icon visibility on any background.
 */

const MIN_ICON_CONTRAST = 3.0; // WCAG AA for graphics
const MIN_TEXT_CONTRAST = 4.5; // WCAG AA for normal text

/**
 * Parse hex color to RGB values
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const color = hex.replace('#', '');
  return {
    r: parseInt(color.substring(0, 2), 16),
    g: parseInt(color.substring(2, 4), 16),
    b: parseInt(color.substring(4, 6), 16),
  };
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
  const rgb1 = hexToRgb(color1);
  const rgb2 = hexToRgb(color2);

  const l1 = getRelativeLuminance(rgb1.r, rgb1.g, rgb1.b);
  const l2 = getRelativeLuminance(rgb2.r, rgb2.g, rgb2.b);

  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);

  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Determine if a background is light or dark
 */
export function isLightBackground(backgroundColor: string): boolean {
  const rgb = hexToRgb(backgroundColor);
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
export function ensureIconContrast(
  iconColor: string,
  backgroundColor: string,
  minContrast: number = MIN_ICON_CONTRAST,
): string {
  const normalizedIcon = iconColor.toUpperCase();
  const normalizedBg = backgroundColor.toUpperCase();

  const currentContrast = getContrastRatio(normalizedIcon, normalizedBg);

  if (currentContrast >= minContrast) {
    return normalizedIcon;
  }

  const isLightBg = isLightBackground(normalizedBg);

  let adjustedColor = normalizedIcon;
  let step = 10;
  let maxIterations = 10;

  while (
    getContrastRatio(adjustedColor, normalizedBg) < minContrast &&
    maxIterations > 0
  ) {
    adjustedColor = isLightBg
      ? darkenColor(adjustedColor, step)
      : lightenColor(adjustedColor, step);
    maxIterations--;
  }

  return adjustedColor;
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
