/**
 * Receipt detail layout regressions (Track 3 slice C1, D14a).
 *
 * The 2026-07-04 regression pinned the desktop receipt card AND gave it an
 * internal scrollbar (max-height + overflow-y) to cope with the tall inline
 * line-items list. The list moved to the unified card in the association
 * column, so the pinned card must stay sticky WITHOUT any internal scroll.
 * Styles are not rendered in unit tests, so this asserts on the stylesheet
 * source: crude, but it catches the exact rule the plan ordered removed.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it, expect } from 'vitest';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
const candidates = [
  resolve(process.cwd(), 'src/features/receipts/receipts.scss'),
  resolve(process.cwd(), 'apps/mobile/src/features/receipts/receipts.scss'),
];
const scss = readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');

function block(selector: string): string {
  const start = scss.indexOf(`${selector} {`);
  expect(
    start,
    `selector "${selector}" exists in receipts.scss`,
  ).toBeGreaterThan(-1);
  return scss.slice(start, scss.indexOf('}', start));
}

it('keeps the desktop receipt card pinned (sticky) with NO internal scrollbar (D14a)', () => {
  const receiptCard = block('> .receipt-review');
  expect(receiptCard).toContain('position: sticky');
  expect(receiptCard).not.toContain('overflow-y');
  expect(receiptCard).not.toContain('max-height');
});

it('drops the retired left-list styles and carries the unified card styles', () => {
  // The read-only left-card list is gone (its styles would be dead code)...
  expect(scss).not.toContain('.receipt-review__items');
  expect(scss).not.toContain('.receipt-review__deductible');
  // ...replaced by the unified card block.
  expect(scss).toContain('.receipt-line-items');
});

// The read-mode line-row thumbnail (barcode identity D.2, R17). Styles are not
// rendered in unit tests, so the two properties that decide whether this list
// stays usable - how tall the picture is, and whether its empty slot names a
// colour of its own - are asserted on the stylesheet source, the same way the
// sticky card above is.
it('sizes the read-mode line thumbnail to the row, and colours it from the theme (D.2, R17)', () => {
  const thumb = block('.receipt-line-items__thumb');
  // Sized from the shared token, never from $r-control-height: at 44px the
  // picture would set every read row's height instead of riding it.
  expect(thumb).toContain('width: $r-line-thumb');
  expect(thumb).toContain('height: $r-line-thumb');
  expect(thumb).not.toContain('$r-control-height');

  const empty = block('.receipt-line-items__thumb--empty');
  // Theme variables only: no hex, no rgb() literal, and no --ion-color-step-N
  // (undefined in default light mode, which would void the whole declaration).
  expect(empty).toContain('var(--ion-color-medium-rgb)');
  expect(empty).not.toMatch(/#[0-9a-f]{3}/i);
  expect(empty).not.toMatch(/--ion-color-step-/);
});

// The "Worth scanning" chip (barcode identity D.5/D.6, R16). D.5 shipped the
// mark with no rule of its own, so the modifier existed only in the markup.
// Unit tests render no styles, so - like the thumbnail above - the two things
// that decide whether this mark reads as guidance rather than as an alarm are
// asserted on the stylesheet source.
it('gives the scan-hint chip the quiet outline treatment, from the theme (D.6, R16)', () => {
  const start = scss.indexOf('&--hint {');
  expect(start, '"&--hint" exists in receipts.scss').toBeGreaterThan(-1);
  // It is a modifier OF the chip, so it inherits the shared pill geometry
  // rather than restating it.
  expect(start).toBeGreaterThan(scss.indexOf('.receipt-line-items__chip {'));
  const hint = scss.slice(start, scss.indexOf('}', start));

  // Medium, and outlined like "Your name": quiet on purpose. A hint that
  // shouted would gate by volume what strategy 6.6 says must only guide.
  expect(hint).toContain('color: var(--ion-color-medium)');
  expect(hint).toContain('border: 1px solid var(--ion-color-medium)');
  // Theme variables only: no hex, and no --ion-color-step-N (undefined in
  // default light mode, which would void the whole declaration).
  expect(hint).not.toMatch(/#[0-9a-f]{3}/i);
  expect(hint).not.toMatch(/--ion-color-step-/);
});
