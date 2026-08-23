/**
 * The Stores & Savings marker key (`.rr-marker-key` in receipt-reports.scss).
 *
 * WHY A STYLESHEET TEST. jsdom applies no CSS, and the defect was pure CSS:
 * each key entry was `white-space: nowrap`, so on a phone the longest entry
 * ("a store's typical price (each store keeps its shape and color)") ran off
 * the right edge and was cut mid-word (screenshot audit P1-11). The words
 * must be allowed to wrap; the fix that hides them instead (ellipsis, or an
 * `overflow: hidden` clip) is the wrong implementation this test fails, and
 * so is shrinking the type to make the line fit.
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, ruleBody } from '@/test/stylesheet';

const scss = readStylesheet(__dirname, 'receipt-reports.scss');

describe('.rr-marker-key', () => {
  const key = ruleBody(scss, '.rr-marker-key {');
  const item = ruleBody(scss, '&__item {', scss.indexOf('.rr-marker-key {'));

  it('wraps its entries as units', () => {
    expect(key).toContain('flex-wrap: wrap');
  });

  it('lets the words of a long entry wrap instead of running off the edge', () => {
    expect(item).not.toContain('white-space: nowrap');
    expect(item).not.toContain('nowrap');
  });

  it('does not hide the words instead', () => {
    // Clipping or an ellipsis makes the capture "pass" while the legend still
    // loses its meaning.
    expect(item).not.toContain('overflow: hidden');
    expect(item).not.toContain('text-overflow');
    expect(key).not.toContain('text-overflow');
  });

  it('keeps the glyph whole beside the wrapped words', () => {
    expect(item).toMatch(/svg\s*\{[^}]*flex:\s*none/);
  });

  it('keeps the shared sub-text size, not a shrunk one', () => {
    expect(key).toContain('font-size: $r-text-sub');
    expect(item).not.toContain('font-size');
  });
});
