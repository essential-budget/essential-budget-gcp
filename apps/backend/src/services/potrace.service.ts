/**
 * Potrace Service - PNG to SVG Conversion
 *
 * Converts PNG images to clean SVG vectors using potrace algorithm.
 * Optimizes output with SVGO for minimal file size.
 * Calculates viewBox from actual content bounds to prevent stroke cropping.
 */

import { optimize, type Config as SvgoConfig } from 'svgo';
import { lazyImport } from '../utils/lazy-module';

// potrace + sharp are heavy (~2.4s combined to import) and only used during
// icon generation. Load them lazily so they stay off the cold-start path.
const loadPotrace = lazyImport(() => import('potrace').then((m) => m.default));
const loadSharp = lazyImport(() => import('sharp').then((m) => m.default));
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { svgPathBbox } from 'svg-path-bbox';
import {
  cornerSmoothingToAlphaMax,
  DEFAULT_CORNER_SMOOTHING,
} from '@my-eb-app/shared/schemas/budget-tracker';

const IS_DEV = process.env.NODE_ENV !== 'production';
const DEBUG_DIR = '/tmp/icon-debug';

/** Debug log with red border styling */
function debugLog(message: string): void {
  console.log(`\x1b[31m┃\x1b[0m ${message}`);
}

/**
 * Save PNG to debug directory (development only)
 */
async function saveDebugPng(buffer: Buffer, stage: string): Promise<void> {
  if (!IS_DEV) return;

  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const timestamp = Date.now();
    const filename = `${timestamp}-${stage}.png`;
    const filepath = join(DEBUG_DIR, filename);
    await writeFile(filepath, new Uint8Array(buffer));
    debugLog(`[Potrace Debug] Saved ${stage}: ${filepath}`);
  } catch (error) {
    console.warn('[Potrace Debug] Failed to save debug PNG:', error);
  }
}

export interface PotraceOptions {
  threshold?: number; // 0-255, brightness cutoff (default: 128)
  turdSize?: number; // Min area in pixels (default: 2)
  optCurve?: boolean; // Optimize Bezier curves (default: true)
  optTolerance?: number; // Curve tolerance - higher = smoother (default: 0.8)
  /**
   * Corner threshold (default: 1.0 = balanced)
   * Range: 0.0 (polygon with sharp corners) to 1.333 (no corners, all curves)
   * Higher values produce smoother curves with fewer corners
   * Prefer using cornerSmoothing instead for user-friendly control.
   */
  alphaMax?: number;
  /**
   * Corner smoothing percentage (0-100)
   * 0% = sharp corners (alphaMax: 0)
   * 77% = balanced, potrace default (alphaMax: ~1.0)
   * 100% = smooth curves (alphaMax: 1.3)
   * If both cornerSmoothing and alphaMax are provided, cornerSmoothing takes precedence.
   */
  cornerSmoothing?: number;
  color?: string; // Fill color (default: currentColor)
  background?: string; // Background color (default: transparent)
  noPadding?: boolean; // Skip Lucide-style 10% padding (default: false)
  /** SVG stroke width to add for thicker lines (in viewBox units). Default: 8 for Lucide-like weight */
  strokeWidth?: number;
}

export interface ConversionResult {
  success: boolean;
  svg?: string;
  error?: string;
}

const DEFAULT_OPTIONS: PotraceOptions = {
  threshold: 128, // Standard brightness cutoff
  turdSize: 2, // Low value to preserve thin line details
  optCurve: true,
  optTolerance: 0.2, // Low tolerance to preserve gaps between shapes (arms, legs, etc.)
  alphaMax: 1.0, // Default balanced (range 0-1.333), use cornerSmoothing for user control
  cornerSmoothing: DEFAULT_CORNER_SMOOTHING, // Default corner smoothing (77% ≈ alphaMax 1.0)
  color: 'currentColor',
  background: 'transparent', // Transparent background for theming
  strokeWidth: 8, // SVG stroke width for Lucide-like chunky lines (viewBox is 512)
};

/**
 * SVGO configuration for optimal icon output
 * Uses preset-default with removeViewBox disabled to preserve viewBox for proper scaling
 */
const SVGO_CONFIG: SvgoConfig = {
  multipass: true,
  plugins: [
    {
      name: 'preset-default',
      params: {
        overrides: {
          removeViewBox: false,
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any, // Type workaround for SVGO v4 preset-default config
    'removeTitle',
    'removeDesc',
  ],
};

/**
 * Convert PNG buffer to SVG string using potrace
 */
export async function convertPngToSvg(
  pngData: Buffer | string,
  options: PotraceOptions = {},
): Promise<ConversionResult> {
  const mergedOptions = { ...DEFAULT_OPTIONS, ...options };
  const buffer =
    typeof pngData === 'string' ? Buffer.from(pngData, 'base64') : pngData;

  // Convert cornerSmoothing percentage to alphaMax (cornerSmoothing takes precedence if both provided)
  const alphaMax =
    mergedOptions.cornerSmoothing !== undefined
      ? cornerSmoothingToAlphaMax(mergedOptions.cornerSmoothing)
      : (mergedOptions.alphaMax ?? 1.0);

  const potrace = await loadPotrace();
  return new Promise((resolve) => {
    const trace = new potrace.Potrace();

    trace.setParameters({
      threshold: mergedOptions.threshold,
      turdSize: mergedOptions.turdSize,
      optCurve: mergedOptions.optCurve,
      optTolerance: mergedOptions.optTolerance,
      alphaMax,
      color: mergedOptions.color,
      background: mergedOptions.background,
    });

    trace.loadImage(buffer, (err: Error | null) => {
      if (err) {
        resolve({
          success: false,
          error: `Potrace failed: ${err.message}`,
        });
        return;
      }

      try {
        const svg = trace.getSVG();
        resolve({
          success: true,
          svg,
        });
      } catch (error) {
        resolve({
          success: false,
          error: `SVG generation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      }
    });
  });
}

/**
 * Optimize SVG using SVGO
 */
export function optimizeSvg(svgContent: string): string {
  const result = optimize(svgContent, SVGO_CONFIG);
  return result.data;
}

/**
 * Add stroke to SVG paths for thicker, cleaner lines
 * This post-processes the SVG to add stroke properties, giving crisp vector-quality thick lines
 *
 * @param svg - SVG content
 * @param strokeWidth - Stroke width to add (in viewBox units)
 */
function addStrokeToSvg(svg: string, strokeWidth: number): string {
  if (strokeWidth <= 0) return svg;

  // Add stroke properties to all path elements
  // stroke-linejoin and stroke-linecap round give smooth corners like Lucide icons
  return svg.replace(
    /<path([^>]*?)(\s*\/?>)/g,
    `<path$1 stroke="currentColor" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"$2`,
  );
}

/**
 * Calculate viewBox that fits all SVG content including stroke overhang
 * This prevents cropping when strokes extend beyond path boundaries
 *
 * @param svg - SVG content with paths
 * @param strokeWidth - Stroke width applied to paths (stroke extends strokeWidth/2 beyond path)
 * @param paddingPercent - Optional padding as percentage of content size (e.g., 0.10 for 10%)
 */
function calculateViewBoxWithStroke(
  svg: string,
  strokeWidth: number,
  paddingPercent = 0.1,
): string {
  // Extract all path d attributes
  const pathMatches = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)];

  if (pathMatches.length === 0) {
    console.warn('[Potrace] No paths found in SVG for viewBox calculation');
    return svg;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const match of pathMatches) {
    try {
      const [x1, y1, x2, y2] = svgPathBbox(match[1]);
      minX = Math.min(minX, x1);
      minY = Math.min(minY, y1);
      maxX = Math.max(maxX, x2);
      maxY = Math.max(maxY, y2);
    } catch (error) {
      console.warn('[Potrace] Failed to calculate bbox for path:', error);
    }
  }

  if (
    !isFinite(minX) ||
    !isFinite(minY) ||
    !isFinite(maxX) ||
    !isFinite(maxY)
  ) {
    console.warn('[Potrace] Invalid bounding box, keeping original viewBox');
    return svg;
  }

  // Add stroke padding (stroke extends strokeWidth/2 beyond path centerline)
  const strokePadding = strokeWidth / 2;
  minX -= strokePadding;
  minY -= strokePadding;
  maxX += strokePadding;
  maxY += strokePadding;

  let width = maxX - minX;
  let height = maxY - minY;

  // Add Lucide-style padding (percentage of content size)
  if (paddingPercent > 0) {
    const paddingX = width * paddingPercent;
    const paddingY = height * paddingPercent;
    minX -= paddingX;
    minY -= paddingY;
    width += paddingX * 2;
    height += paddingY * 2;
  }

  console.log(
    `[Potrace] Calculated viewBox: ${minX.toFixed(1)} ${minY.toFixed(1)} ${width.toFixed(1)} ${height.toFixed(1)}`,
  );

  // Update or insert viewBox in SVG
  if (svg.includes('viewBox="')) {
    return svg.replace(
      /viewBox="[^"]*"/,
      `viewBox="${minX} ${minY} ${width} ${height}"`,
    );
  } else {
    return svg.replace(
      '<svg',
      `<svg viewBox="${minX} ${minY} ${width} ${height}"`,
    );
  }
}

/**
 * Preprocess PNG for potrace: grayscale + resize to consistent dimensions
 * SVG viewBox calculation handles trimming and padding after tracing
 */
async function preprocessForPotrace(
  pngData: Buffer,
  targetSize = 512,
): Promise<Buffer> {
  try {
    const sharp = await loadSharp();
    // Get original dimensions for logging
    const originalMeta = await sharp(pngData).metadata();
    console.log(
      `[Potrace] Original: ${originalMeta.width}x${originalMeta.height}`,
    );

    // Convert to grayscale and resize to consistent size for potrace
    // Grayscale normalizes colors for better edge detection
    // Consistent size ensures predictable potrace behavior
    const result = await sharp(pngData)
      .grayscale()
      .resize(targetSize, targetSize, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .toBuffer();

    console.log(`[Potrace] Preprocessed: ${targetSize}x${targetSize}`);
    return result;
  } catch (error) {
    console.warn('[Potrace] Preprocessing failed, using original:', error);
    return pngData;
  }
}

/**
 * Full pipeline: PNG to optimized SVG
 * Preprocesses PNG, traces with potrace, adds strokes, and calculates proper viewBox
 */
export async function pngToOptimizedSvg(
  pngData: Buffer | string,
  options?: PotraceOptions,
): Promise<ConversionResult> {
  const buffer =
    typeof pngData === 'string' ? Buffer.from(pngData, 'base64') : pngData;

  // Debug: Save original PNG from AI
  await saveDebugPng(buffer, '1-original');

  // Preprocess: grayscale + resize (SVG viewBox calculation handles trimming)
  const processedBuffer = await preprocessForPotrace(buffer, 512);

  // Debug: Save processed PNG before potrace
  await saveDebugPng(processedBuffer, '2-processed');

  const traceResult = await convertPngToSvg(processedBuffer, options);

  if (!traceResult.success || !traceResult.svg) {
    return traceResult;
  }

  // Debug: Save raw SVG from potrace
  if (IS_DEV) {
    const timestamp = Date.now();
    try {
      await writeFile(
        join(DEBUG_DIR, `${timestamp}-3-raw.svg`),
        traceResult.svg,
      );
      debugLog(
        `[Potrace Debug] Saved raw SVG: ${join(DEBUG_DIR, `${timestamp}-3-raw.svg`)}`,
      );
    } catch (e) {
      console.warn('[Potrace Debug] Failed to save raw SVG:', e);
    }
  }

  try {
    let svg = traceResult.svg;
    const mergedOptions = { ...DEFAULT_OPTIONS, ...options };

    // Step 1: Add stroke for thicker, cleaner lines (Lucide-style)
    // Default stroke of 8 in 512 viewBox ≈ stroke-width 2 in 24x24 viewBox
    const strokeWidth = mergedOptions.strokeWidth ?? 8;
    if (strokeWidth > 0) {
      svg = addStrokeToSvg(svg, strokeWidth);
      console.log(`[Potrace] Added stroke-width=${strokeWidth} to SVG paths`);
    }

    // Step 2: Calculate viewBox from actual content bounds (including stroke overhang)
    // This prevents cropping when strokes extend beyond original path boundaries
    // Pass noPadding option to control Lucide-style padding
    const paddingPercent = mergedOptions.noPadding ? 0 : 0.1;
    svg = calculateViewBoxWithStroke(svg, strokeWidth, paddingPercent);

    // Step 3: Optimize AFTER viewBox calculation to minimize file size
    svg = optimizeSvg(svg);

    return {
      success: true,
      svg,
    };
  } catch (error) {
    return {
      success: false,
      error: `SVG optimization failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

/**
 * Validate SVG output
 */
export function validateSvg(svg: string): { valid: boolean; error?: string } {
  if (!svg || svg.length === 0) {
    return { valid: false, error: 'Empty SVG' };
  }

  if (!svg.includes('<svg')) {
    return { valid: false, error: 'Invalid SVG format' };
  }

  if (svg.length > 100000) {
    return { valid: false, error: 'SVG too large (>100KB)' };
  }

  // Check for valid path data
  if (
    !svg.includes('<path') &&
    !svg.includes('<circle') &&
    !svg.includes('<rect')
  ) {
    return { valid: false, error: 'SVG has no shapes' };
  }

  return { valid: true };
}

/**
 * Generate fallback X icon SVG for failed traces
 */
export function generateFallbackIcon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
  <line x1="4" y1="4" x2="20" y2="20"/>
  <line x1="20" y1="4" x2="4" y2="20"/>
</svg>`;
}

/**
 * Normalize SVG to use currentColor for theming and ensure proper scaling
 */
export function normalizeIconSvg(svg: string): string {
  let normalized = svg;

  // Replace any fill or stroke colors with currentColor for theming
  normalized = normalized
    .replace(/fill="[^"]*"/g, 'fill="currentColor"')
    .replace(/stroke="[^"]*"/g, 'stroke="currentColor"');

  // Remove fixed width/height attributes so we can set our own
  normalized = normalized
    .replace(/\s+width="[^"]*"/g, '')
    .replace(/\s+height="[^"]*"/g, '');

  // Ensure viewBox exists for proper scaling
  const hasViewBox = normalized.includes('viewBox="');
  if (!hasViewBox) {
    // Add a default viewBox if missing
    normalized = normalized.replace('<svg', '<svg viewBox="0 0 24 24"');
  }

  // Add width/height 100% and preserveAspectRatio for container fill
  // These go right after <svg to ensure they're applied
  normalized = normalized.replace(
    '<svg',
    '<svg width="100%" height="100%" preserveAspectRatio="xMidYMid meet"',
  );

  return normalized;
}
