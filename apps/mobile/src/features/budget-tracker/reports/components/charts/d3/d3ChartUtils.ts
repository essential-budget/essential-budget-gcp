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
export function formatTooltipCurrencyFromMajor(value: number, currency: string): string {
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
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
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
