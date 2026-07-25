/**
 * Recap share image (Plan 2, Phase 2.0c). Renders a Year/Month in Receipts
 * recap to a branded PNG via the Canvas 2D API, NOT a DOM screenshot: the
 * shared artifact is a static, purpose-built card (Wrapped-style), deterministic
 * across devices/themes/DPI, with no web-font or CORS pitfalls and no extra
 * dependency. Only the headline counters + highlights present in the
 * payload are drawn, so nothing is fabricated and no live data leaves the app
 * beyond what the user chose to share.
 *
 * `drawRecapCard` is the pure, unit-tested drawing (issue canvas commands for a
 * given recap); `renderRecapImage` is the thin wrapper that creates the canvas
 * and resolves a Blob. The canvas factory is injectable so the draw is testable
 * against a mock 2D context.
 */

import type { ReceiptRecap } from '@my-eb-app/shared/schemas/budget-tracker';

export const RECAP_IMAGE_W = 1080;
export const RECAP_IMAGE_H = 1350;

/** Brand fallback (used when a theme variable cannot be resolved, e.g. in
 * unit tests with no DOM styles). */
const FALLBACK_PALETTE = {
  bg: '#211B4E',
  accent: '#8B7CF6',
  text: '#FFFFFF',
  muted: '#B9B3E6',
};

type RecapPalette = typeof FALLBACK_PALETTE;

/**
 * Resolve the share-card palette from the ACTIVE app theme so the shared
 * image matches what the user sees (a dark-theme user reported getting a
 * purple card). Falls back to the brand palette when a variable is missing.
 */
function themePalette(): RecapPalette {
  if (typeof document === 'undefined') return FALLBACK_PALETTE;
  const styles = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string): string => {
    const v = styles.getPropertyValue(name).trim();
    return v || fallback;
  };
  return {
    bg: read('--ion-background-color', FALLBACK_PALETTE.bg),
    accent: read('--ion-color-primary', FALLBACK_PALETTE.accent),
    text: read('--ion-text-color', FALLBACK_PALETTE.text),
    muted: read('--ion-color-medium', FALLBACK_PALETTE.muted),
  };
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export interface RecapDrawOptions {
  width: number;
  height: number;
  /** Title line, e.g. 'Your May 2025 in Receipts'. */
  title: string;
  /** Currency formatter bound to the recap currency (cents -> "$12.34"). */
  money: (cents: number) => string;
  /** Card colors; defaults to the brand fallback (renderRecapImage passes the
   * live theme so the shared card matches what the user sees). */
  palette?: RecapPalette;
}

/**
 * Break a single token that is itself wider than maxWidth into character-level
 * chunks that each fit, so an unbroken long word (e.g. a long product name or
 * URL) wraps instead of overflowing the card horizontally.
 */
function breakLongWord(
  ctx: CanvasRenderingContext2D,
  word: string,
  maxWidth: number,
): string[] {
  const chunks: string[] = [];
  let chunk = '';
  for (const char of word) {
    const candidate = chunk + char;
    if (chunk && ctx.measureText(candidate).width > maxWidth) {
      chunks.push(chunk);
      chunk = char;
    } else {
      chunk = candidate;
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

/** Greedy word-wrap to a max pixel width using the context's metrics. */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
    // A single token wider than the card can never fit on a line: break it by
    // characters so it wraps instead of running off the edge.
    if (ctx.measureText(current).width > maxWidth) {
      const pieces = breakLongWord(ctx, current, maxWidth);
      // All but the last piece are complete lines; carry the remainder forward.
      for (let i = 0; i < pieces.length - 1; i++) lines.push(pieces[i]);
      current = pieces[pieces.length - 1] ?? '';
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Draw the recap card. Pure with respect to the recap + options: the same recap
 * always issues the same commands, so a mock context can assert the headline and
 * every counter render.
 */
export function drawRecapCard(
  ctx: CanvasRenderingContext2D,
  recap: ReceiptRecap,
  opts: RecapDrawOptions,
): void {
  const { width: W, height: H, title, money } = opts;
  const PALETTE = opts.palette ?? FALLBACK_PALETTE;

  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = PALETTE.accent;
  ctx.fillRect(0, 0, W, 14);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Brand kicker.
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `600 30px ${FONT}`;
  ctx.fillText('ESSENTIAL BUDGET', W / 2, 132);

  // Title (wrapped).
  ctx.fillStyle = PALETTE.text;
  ctx.font = `700 66px ${FONT}`;
  let ty = 248;
  for (const line of wrapText(ctx, title, W - 160)) {
    ctx.fillText(line, W / 2, ty);
    ty += 84;
  }

  // 2x2 counter grid (always present - the free teaser too).
  const stats: Array<{ value: string; label: string }> = [
    { value: String(recap.receiptsScanned), label: 'receipts scanned' },
    { value: money(recap.totalSpend), label: 'tracked spend' },
    { value: String(recap.itemsBought), label: 'items bought' },
    { value: String(recap.storesVisited), label: 'stores visited' },
  ];
  const gridTop = ty + 70;
  const colX = [W * 0.3, W * 0.7];
  const rowGap = 230;
  stats.forEach((stat, i) => {
    const x = colX[i % 2];
    const y = gridTop + Math.floor(i / 2) * rowGap;
    ctx.fillStyle = PALETTE.accent;
    ctx.font = `700 86px ${FONT}`;
    ctx.fillText(stat.value, x, y);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `500 30px ${FONT}`;
    ctx.fillText(stat.label, x, y + 46);
  });

  // Highlights (only what the payload actually carries).
  let hy = gridTop + 2 * rowGap + 20;
  ctx.fillStyle = PALETTE.text;
  ctx.font = `600 38px ${FONT}`;
  if (recap.topProducts && recap.topProducts.length > 0) {
    // The product name is user data and can be long, so wrap it (incl. an
    // unbroken long token) instead of overflowing the card width.
    const mostBought = wrapText(
      ctx,
      `Most bought: ${recap.topProducts[0].name}`,
      W - 160,
    );
    for (const line of mostBought) {
      ctx.fillText(line, W / 2, hy);
      hy += 50;
    }
    hy += 16; // keep the original gap to the next highlight
  }
  if (recap.topStore) {
    ctx.fillText(
      `Top store: ${recap.topStore.store} (${recap.topStore.visits} visits)`,
      W / 2,
      hy,
    );
    hy += 66;
  }
  if (recap.priceTrendPct !== null && recap.priceTrendPct !== undefined) {
    const sign = recap.priceTrendPct > 0 ? '+' : '';
    ctx.fillText(
      `Your grocery prices ${sign}${recap.priceTrendPct.toFixed(1)}%`,
      W / 2,
      hy,
    );
  }

  // Footer.
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText('Track your groceries with Essential Budget', W / 2, H - 80);
}

/** Default canvas factory (real DOM). */
function defaultCreateCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

export interface RenderRecapImageOptions {
  title: string;
  money: (cents: number) => string;
  /** Injectable for tests; defaults to a real DOM canvas. */
  createCanvas?: (w: number, h: number) => HTMLCanvasElement;
}

/**
 * Render a recap to a PNG Blob. Rejects if the platform cannot produce a 2D
 * context or a blob (the caller falls back to a plain download).
 */
export async function renderRecapImage(
  recap: ReceiptRecap,
  opts: RenderRecapImageOptions,
): Promise<Blob> {
  const create = opts.createCanvas ?? defaultCreateCanvas;
  const canvas = create(RECAP_IMAGE_W, RECAP_IMAGE_H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  drawRecapCard(ctx, recap, {
    width: RECAP_IMAGE_W,
    height: RECAP_IMAGE_H,
    title: opts.title,
    money: opts.money,
    palette: themePalette(),
  });
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render recap image'));
    }, 'image/png');
  });
}
