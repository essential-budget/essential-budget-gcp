/**
 * Utilities for font scaling and accessibility touch targets.
 * Follows the same pattern as DataGrid.tsx getScaledPixels().
 */

/**
 * Minimum touch target size per WCAG 2.5.5 (Level AAA) and Apple HIG.
 * All interactive elements should be at least this size.
 */
export const MIN_TOUCH_TARGET = 44;

/**
 * Gets the current font scale from CSS variable set by useFontSize hook.
 * Returns the scale factor (e.g., 1.0 for 16px, 1.5 for 24px, 2.0 for 32px)
 */
export function getFontScale(): number {
  const cssValue = getComputedStyle(document.documentElement).getPropertyValue(
    '--user-font-scale',
  );
  const userFontScalePixels = parseFloat(cssValue || '16');
  return userFontScalePixels / 16;
}

/**
 * Calculate touch target size that maintains minimum at all scales.
 * At scale < 1, use minimum. At scale >= 1, can optionally scale up.
 *
 * @param baseSize - Base size in pixels (default: 44)
 * @param scaleUp - Whether to scale up at larger font scales (default: false)
 * @returns Touch target size in pixels
 */
export function getScaledTouchTarget(baseSize = 44, scaleUp = false): number {
  if (!scaleUp) {
    return Math.max(MIN_TOUCH_TARGET, baseSize);
  }
  const scale = getFontScale();
  return Math.max(MIN_TOUCH_TARGET, Math.round(baseSize * scale));
}

/**
 * Calculates scaled font sizes for chart components.
 * Call this inside a component with useFontSize() to ensure re-renders.
 *
 * @param fontScale - Optional font scale factor from useFontSize().
 *                    If provided, uses this value directly instead of reading from CSS.
 *                    This prevents flash during initial load when CSS variable hasn't been set yet.
 */
export function getScaledChartFonts(fontScale?: number) {
  const scale = fontScale ?? getFontScale();
  return {
    xAxisTick: Math.round(13 * scale),
    yAxisTick: Math.round(13 * scale),
    legend: Math.round(14 * scale),
    tooltip: Math.round(14 * scale),
    title: Math.round(18 * scale),
    pageTitle: Math.round(20 * scale),
    summaryValue: Math.round(13 * scale),
    summaryLabel: Math.round(13 * scale),
    emptyStateIcon: Math.round(32 * scale),
    emptyStateTitle: Math.round(18 * scale),
    emptyStateText: Math.round(14 * scale),
    emptyStateSubtext: Math.round(16 * scale),
    pieLabel: Math.round(12 * scale),
    sunburstCenterName: Math.round(16 * scale),
    sunburstCenterValue: Math.round(14 * scale),
    sunburstCenterPercentage: Math.round(13 * scale),
  };
}
