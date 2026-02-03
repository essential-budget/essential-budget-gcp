import { scaleLinear, scaleBand, ScaleLinear, ScaleBand } from 'd3-scale';

export interface ChartDimensions {
  width: number;
  height: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  innerWidth: number;
  innerHeight: number;
}

/**
 * Calculate chart dimensions with margins
 */
export function calculateDimensions(
  width: number,
  height: number,
  margins: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  },
): ChartDimensions {
  return {
    width,
    height,
    marginTop: margins.top,
    marginRight: margins.right,
    marginBottom: margins.bottom,
    marginLeft: margins.left,
    innerWidth: Math.max(0, width - margins.left - margins.right),
    innerHeight: Math.max(0, height - margins.top - margins.bottom),
  };
}

/**
 * Create a linear scale for numeric values
 */
export function createLinearScale(
  domain: [number, number],
  range: [number, number],
): ScaleLinear<number, number> {
  return scaleLinear().domain(domain).range(range).nice();
}

/**
 * Create a band scale for categorical values
 */
export function createBandScale(
  domain: string[],
  range: [number, number],
  padding = 0.1,
): ScaleBand<string> {
  return scaleBand().domain(domain).range(range).padding(padding);
}

/**
 * Format currency values (expects value in minor units like cents)
 */
export function formatCurrency(
  value: number,
  currency: string,
  compact = false,
): string {
  // Convert from minor units (cents) to major units (dollars)
  // Most currencies have 2 decimal places, but some like JPY have 0
  const decimals = currency === 'JPY' || currency === 'KRW' ? 0 : 2;
  const majorUnits = value / Math.pow(10, decimals);

  if (compact && Math.abs(majorUnits) >= 1000) {
    const formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    return formatter.format(majorUnits);
  }

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(majorUnits);
}

/**
 * Format currency for tooltips (with decimals, expects value in minor units like cents)
 */
export function formatTooltipCurrency(value: number, currency: string): string {
  // Convert from minor units (cents) to major units (dollars)
  const decimals = currency === 'JPY' || currency === 'KRW' ? 0 : 2;
  const majorUnits = value / Math.pow(10, decimals);

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(majorUnits);
}

/**
 * Format currency for tooltips when value is already in major units (dollars)
 */
export function formatTooltipCurrencyFromMajor(
  value: number,
  currency: string,
): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(value);
}

/**
 * Format currency for bar labels above chart bars.
 * Uses compact notation for large values (≥1000), full decimals for smaller values.
 * Expects value in major units (dollars, not cents).
 *
 * @param value - Amount in major units (e.g., dollars)
 * @param currency - Currency code (e.g., 'USD')
 * @returns Formatted string (e.g., "$1.5K" or "$30.14")
 */
export function formatBarLabel(value: number, currency: string): string {
  if (value <= 0) return '';

  // Use compact notation for large values (≥$1,000)
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }

  // Full decimals for smaller values
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Truncate text to fit within a given width
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3)}...`;
}

/**
 * Get responsive font sizes based on screen width
 */
export function getResponsiveFontSizes(width: number) {
  const isMobile = width < 768;
  return {
    axis: isMobile ? 10 : 12,
    label: isMobile ? 11 : 13,
    tooltip: isMobile ? 12 : 14,
    title: isMobile ? 14 : 16,
  };
}

/**
 * Wrap text to fit within a given width for SVG text elements
 * Returns an array of lines
 */
export function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  // Approximate character width based on font size
  const charWidth = fontSize * 0.6;

  words.forEach((word) => {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const testWidth = testLine.length * charWidth;

    if (testWidth > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  });

  if (currentLine) {
    lines.push(currentLine);
  }

  return lines;
}

// =============================================================================
// SQRT SCALING UTILITIES
// =============================================================================
// These utilities apply square-root normalization to reduce visual dominance of
// large values in charts. Smaller events become more readable and tappable.
//
// NORMALIZATION STRATEGY (when "Normalize bar heights" setting is enabled):
//
// 1. SQRT SCALING: Compresses large values so smaller ones are visible
//    - Individual bars: height = sqrt(amount)
//    - Stacked bars: total height = sqrt(sum), segments distributed by sqrt weight
//
// 2. OUTLIER CAPPING: Prevents one huge value from dominating the chart
//    - Cap = median × 4 (calculated across all visible bars)
//    - Bars exceeding cap are truncated and show a gradient fade at top
//    - This ensures most bars are distinguishable even with outliers
//
// FOR INDIVIDUAL BARS (e.g., Unresolved expenses):
//   - Height = min(sqrt(amount), cap)
//   - Capped bars show gradient fade to indicate truncation
//
// FOR STACKED BARS (e.g., Cash Flow):
//   - Total height = min(sqrt(total), cap)
//   - Segments distributed by sqrt-weight: (sqrt(amt) / sum(sqrt)) × cappedTotal
//   - Capped bars show gradient overlay at top
//
// Example: median bar = sqrt($100) ≈ 10, cap = 10 × 4 = 40
//   - $100 bar: sqrt(100) = 10 (normal)
//   - $3000 bar: sqrt(3000) = 54.8 → capped to 40 (shows fade indicator)
// =============================================================================

/**
 * Apply square-root scaling to a positive value for visual height calculation.
 * Returns 0 for zero/negative inputs (use sqrtScaleSigned for signed values).
 *
 * @param value - The raw value (e.g., dollar amount)
 * @returns The sqrt-scaled value for visual positioning
 */
export function sqrtScale(value: number): number {
  return value > 0 ? Math.sqrt(value) : 0;
}

/**
 * Apply square-root scaling while preserving sign.
 * Use this for values that can be positive or negative (e.g., net flow).
 *
 * @param value - The raw value (can be positive or negative)
 * @returns The sqrt-scaled value with original sign preserved
 */
export function sqrtScaleSigned(value: number): number {
  if (value >= 0) {
    return Math.sqrt(value);
  }
  return -Math.sqrt(Math.abs(value));
}

/**
 * Convert a sqrt-scaled value back to its original value.
 * Use this for Y-axis tick labels to show actual dollar amounts.
 *
 * @param sqrtValue - The sqrt-scaled value
 * @returns The original value (sqrtValue squared)
 */
export function sqrtUnscale(sqrtValue: number): number {
  return sqrtValue * sqrtValue;
}

/**
 * Convert a sqrt-scaled value back to its original value, preserving sign.
 * Use this for Y-axis tick labels when values can be negative.
 *
 * @param sqrtValue - The sqrt-scaled value (can be positive or negative)
 * @returns The original value with sign preserved
 */
export function sqrtUnscaleSigned(sqrtValue: number): number {
  if (sqrtValue >= 0) {
    return sqrtValue * sqrtValue;
  }
  return -(sqrtValue * sqrtValue);
}

/**
 * Calculate the outlier cap for normalized chart heights.
 * Uses median × 4 of sqrt-scaled amounts to prevent extreme values from dominating.
 *
 * @param amounts - Array of raw amounts (in major units, e.g., dollars)
 * @returns The cap value in sqrt-space, or Infinity if not enough data points
 */
export function calculateOutlierCap(amounts: number[]): number {
  const scaledAmounts = amounts
    .map((amt) => sqrtScale(amt))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (scaledAmounts.length < 3) {
    return Infinity;
  }

  const medianIdx = Math.floor(scaledAmounts.length / 2);
  const median =
    scaledAmounts.length % 2 === 0
      ? (scaledAmounts[medianIdx - 1] + scaledAmounts[medianIdx]) / 2
      : scaledAmounts[medianIdx];

  return median * 4;
}

/**
 * Calculate capped sqrt weights for segment distribution within a bar.
 * Applies outlier capping to individual segments so one huge segment doesn't
 * dominate the bar, leaving more visual space for smaller segments.
 *
 * @param amounts - Array of raw amounts for segments in the bar
 * @returns Array of weights (same length as amounts) that sum to 1
 */
export function calculateCappedSqrtWeights(amounts: number[]): number[] {
  if (amounts.length === 0) return [];
  if (amounts.length === 1) return [1];

  // Calculate sqrt of each amount
  const sqrtAmounts = amounts.map((amt) => sqrtScale(amt));

  // Calculate per-segment cap (median × 4 of sqrt values)
  const sortedSqrts = [...sqrtAmounts]
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  let segmentCap = Infinity;
  if (sortedSqrts.length >= 3) {
    const medianIdx = Math.floor(sortedSqrts.length / 2);
    const median =
      sortedSqrts.length % 2 === 0
        ? (sortedSqrts[medianIdx - 1] + sortedSqrts[medianIdx]) / 2
        : sortedSqrts[medianIdx];
    segmentCap = median * 4;
  }

  // Apply cap to each sqrt value
  const cappedSqrts = sqrtAmounts.map((v) => Math.min(v, segmentCap));

  // Calculate total and return weights
  const total = cappedSqrts.reduce((sum, v) => sum + v, 0);
  if (total === 0) return amounts.map(() => 1 / amounts.length);

  return cappedSqrts.map((v) => v / total);
}
