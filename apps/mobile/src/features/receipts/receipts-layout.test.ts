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
