/**
 * Utility for getting font scale from CSS variable.
 * Follows the same pattern as DataGrid.tsx getScaledPixels().
 */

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
 * Calculates scaled font sizes for chart components.
 * Call this inside a component with useFontSize() to ensure re-renders.
 */
export function getScaledChartFonts() {
  const scale = getFontScale();
  return {
    xAxisTick: Math.round(11 * scale),
    yAxisTick: Math.round(12 * scale),
    legend: Math.round(14 * scale),
    tooltip: Math.round(14 * scale),
    title: Math.round(18 * scale),
    pageTitle: Math.round(20 * scale),
    summaryValue: Math.round(13 * scale),
    summaryLabel: Math.round(11 * scale),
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
