/**
 * Setup build card styles pin (UI conformance contract, receipt-first plan).
 *
 * The card body reuses the journey card family's stylesheet (already pinned
 * by ReceiptJourneyCard.styles.test.ts); this pins the card's OWN additions:
 * theme variables only for any color, and spacing from the shared receipts
 * tokens rather than fresh pixel literals.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const candidates = [
  resolve(
    process.cwd(),
    'src/features/receipts/components/SetupBuildCard.scss',
  ),
  resolve(
    process.cwd(),
    'apps/mobile/src/features/receipts/components/SetupBuildCard.scss',
  ),
];
const scss = readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');

describe('SetupBuildCard.scss (theme conformance)', () => {
  it('uses NO hex colors and NO rgb/hsl literals (theme variables only)', () => {
    expect(scss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(scss).not.toMatch(/\brgba?\(/);
    expect(scss).not.toMatch(/\bhsla?\(/);
  });

  it('spacing comes from the shared receipts tokens, not fresh pixel literals', () => {
    expect(scss).toContain(
      "@import '@/features/receipts/receipts-tokens.scss'",
    );
    expect(scss).not.toMatch(/\b\d+px\b/);
  });

  it('reuses the journey card family (no duplicated card surface styles)', () => {
    // The card element classes come from ReceiptJourneyCard.scss; this file
    // may only add the badge row. Redefining the family's surface here would
    // fork the card family into two diverging copies.
    expect(scss).not.toMatch(/\.receipt-journey-card\s*\{/);
    expect(scss).not.toMatch(/background:/);
    expect(scss).not.toMatch(/border-radius:/);
  });
});
