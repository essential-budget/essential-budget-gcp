/**
 * Journey card styles pin (UI conformance contract, receipt-first plan).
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
    'src/features/receipts/components/ReceiptJourneyCard.scss',
  ),
  resolve(
    process.cwd(),
    'apps/mobile/src/features/receipts/components/ReceiptJourneyCard.scss',
  ),
];
const scss = readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');

describe('ReceiptJourneyCard.scss (theme conformance)', () => {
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

  it('the heading uses the theme heading font', () => {
    expect(scss).toContain('--eb-theme-font-heading');
  });
});
