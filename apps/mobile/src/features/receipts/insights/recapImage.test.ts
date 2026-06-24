/**
 * recapImage tests (Plan 2, Phase 2.0c): the pure draw issues the right canvas
 * commands (title + every counter + the premium highlights actually present),
 * and the render wrapper resolves / rejects the blob. A recording fake 2D
 * context keeps the draw testable without a real canvas.
 */

import { describe, it, expect, vi } from 'vitest';
import { drawRecapCard, renderRecapImage } from './recapImage';
import type { ReceiptRecap } from '@my-eb-app/shared/schemas/budget-tracker';

function fakeCtx() {
  const texts: string[] = [];
  const ctx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    fillRect: vi.fn(),
    fillText: vi.fn((t: string) => {
      texts.push(t);
    }),
    measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
  };
  return { ctx, texts };
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const recap: ReceiptRecap = {
  period: 'month',
  key: '2025-05',
  tier: 'premium',
  state: 'ready',
  cur: 'USD',
  receiptsScanned: 12,
  itemsBought: 84,
  totalSpend: 13400,
  storesVisited: 3,
  topStore: { store: 'Kroger', visits: 7, spend: 9000 },
  topProducts: [{ prod: 'milk', name: 'Milk', total: 1710, count: 5 }],
  savings: { total: 1800, count: 3, products: [], cur: 'USD' },
  inflationPct: null,
  movers: [],
  delights: [],
  basis: { receipts: 12, products: 5, months: 1, conf: 'low' },
};

describe('drawRecapCard', () => {
  it('draws the title, every counter, and the premium highlights present', () => {
    const { ctx, texts } = fakeCtx();
    drawRecapCard(ctx as unknown as CanvasRenderingContext2D, recap, {
      width: 1080,
      height: 1350,
      title: 'Your May 2025 in Receipts',
      money,
    });
    const joined = texts.join('|');
    expect(joined).toContain('Your May 2025 in Receipts');
    expect(texts).toContain('12'); // receipts scanned
    expect(texts).toContain('84'); // items bought
    expect(texts).toContain('3'); // stores visited
    expect(joined).toContain('$134.00'); // tracked spend
    expect(joined).toContain('Most bought: Milk');
    expect(joined).toContain('You saved $18.00');
  });

  it('breaks an unbroken long word so it never overflows the card width', () => {
    const { ctx, texts } = fakeCtx();
    // measureText here is length * 10, so maxWidth W-160 = 920px == 92 chars.
    const maxWidth = 1080 - 160;
    const longName = 'X'.repeat(200); // one token, no spaces, far wider than the card
    drawRecapCard(ctx as unknown as CanvasRenderingContext2D, recap, {
      width: 1080,
      height: 1350,
      title: 'Title',
      money,
    });
    // Sanity: with a normal name nothing is over-width.
    expect(texts.every((t) => ctx.measureText(t).width <= maxWidth)).toBe(true);

    // Now draw with the pathological name and assert every emitted line fits.
    const big = fakeCtx();
    drawRecapCard(
      big.ctx as unknown as CanvasRenderingContext2D,
      {
        ...recap,
        topProducts: [{ prod: 'x', name: longName, total: 10, count: 1 }],
      },
      {
        width: 1080,
        height: 1350,
        title: 'Title',
        money,
      },
    );
    // No single rendered line exceeds the max width (the long word was broken).
    for (const t of big.texts) {
      expect(big.ctx.measureText(t).width).toBeLessThanOrEqual(maxWidth);
    }
    // The long word produced more than one line (it was actually broken up).
    const xLines = big.texts.filter((t) => t.includes('X'));
    expect(xLines.length).toBeGreaterThan(1);
  });

  it('omits highlights that the payload does not carry (free tier)', () => {
    const { ctx, texts } = fakeCtx();
    const free: ReceiptRecap = {
      ...recap,
      tier: 'free',
      topProducts: null,
      savings: null,
    };
    drawRecapCard(ctx as unknown as CanvasRenderingContext2D, free, {
      width: 1080,
      height: 1350,
      title: 'Your May 2025 in Receipts',
      money,
    });
    const joined = texts.join('|');
    expect(joined).toContain('12'); // counters are still the free teaser
    expect(joined).not.toContain('Most bought');
    expect(joined).not.toContain('You saved');
  });
});

describe('renderRecapImage', () => {
  it('creates a canvas, draws, and resolves the blob', async () => {
    const blob = new Blob(['x'], { type: 'image/png' });
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx().ctx,
      toBlob: (cb: (b: Blob | null) => void) => cb(blob),
    } as unknown as HTMLCanvasElement;
    const out = await renderRecapImage(recap, {
      title: 't',
      money,
      createCanvas: () => canvas,
    });
    expect(out).toBe(blob);
  });

  it('rejects when the platform cannot produce a blob', async () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx().ctx,
      toBlob: (cb: (b: Blob | null) => void) => cb(null),
    } as unknown as HTMLCanvasElement;
    await expect(
      renderRecapImage(recap, {
        title: 't',
        money,
        createCanvas: () => canvas,
      }),
    ).rejects.toThrow();
  });
});
