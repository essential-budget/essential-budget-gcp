/**
 * Build review styles pin (UI conformance contract, receipt-first plan).
 *
 * Styles are not rendered in unit tests, so this asserts on the stylesheet
 * source: every color must come from a theme variable (custom themes leave
 * the --ion-color-step ramp unset, so a hex or rgb fallback silently wins
 * and breaks them), and spacing must come from the shared receipts tokens
 * rather than fresh pixel literals.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
const candidates = [
  resolve(
    process.cwd(),
    'src/features/receipts/components/BuildReviewModal.scss',
  ),
  resolve(
    process.cwd(),
    'apps/mobile/src/features/receipts/components/BuildReviewModal.scss',
  ),
];
const scss = readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');

describe('BuildReviewModal.scss (theme conformance)', () => {
  it('uses NO hex colors and NO rgb/hsl literals (theme variables only)', () => {
    expect(scss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(scss).not.toMatch(/\brgba?\(/);
    expect(scss).not.toMatch(/\bhsla?\(/);
  });

  it('takes every color from a CSS variable', () => {
    const colorLines = scss
      .split('\n')
      .filter((line) => /^\s*(color|background|border-color):/.test(line));
    expect(colorLines.length).toBeGreaterThan(0);
    for (const line of colorLines) {
      expect(line).toMatch(/var\(--(ion|eb)-/);
    }
  });

  it('spacing comes from the shared receipts tokens, not fresh pixel literals', () => {
    expect(scss).toContain(
      "@import '@/features/receipts/receipts-tokens.scss'",
    );
    // No raw px values outside the imported token scale.
    expect(scss).not.toMatch(/\b\d+px\b/);
  });

  it('keeps the layout fixes for the review list (2026-08-07)', () => {
    // The doubled ancestor selector is what outranks Ionic's
    // `.list-md.list-inset` 16px margins; a bare `&__list` silently loses
    // and the dead band under every section header comes back.
    expect(scss).toMatch(/& &__list \{/);
    // The checkbox is pinned to the label line, not centered against the
    // multi-line row.
    expect(scss).toMatch(/align-self: flex-start/);
  });
});

describe('BuildReviewModal row layout (amount + cadence share one line)', () => {
  it('lays the amount container out as a row so the cadence sits beside the amount', () => {
    // The cadence ("each month") used to render as a block AFTER __row-main,
    // which forced a second full-width line in the row and pushed the
    // evidence lines down, leaving a gap under the merchant name. It now
    // lives INSIDE __row-amount, which must therefore be a flex row.
    const block = scss.match(/&__row-amount\s*\{([\s\S]*?)\n {2}\}/);
    expect(block, '__row-amount rule not found').not.toBeNull();
    expect(block![1]).toMatch(/display:\s*flex/);
    expect(block![1]).toMatch(/align-items:\s*baseline/);
  });

  it('never lets the cadence wrap onto its own line', () => {
    const block = scss.match(/&__row-cadence\s*\{([\s\S]*?)\n {2}\}/);
    expect(block, '__row-cadence rule not found').not.toBeNull();
    expect(block![1]).toMatch(/white-space:\s*nowrap/);
    // A right-aligned block is the shape this bug had; inside a flex row the
    // parent's justify-content owns placement, so this must not come back.
    expect(block![1]).not.toMatch(/text-align:\s*right/);
  });
});
