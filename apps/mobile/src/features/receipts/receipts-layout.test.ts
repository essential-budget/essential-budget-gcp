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
import { describe, it, expect } from 'vitest';
import { ruleBody } from '@/test/stylesheet';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
const candidates = [
  resolve(process.cwd(), 'src/features/receipts/receipts.scss'),
  resolve(process.cwd(), 'apps/mobile/src/features/receipts/receipts.scss'),
];
const scssPath = candidates.find(existsSync) ?? candidates[0];
const scss = readFileSync(scssPath, 'utf8');
// The token sheet beside it: the shared sizes the rules above bind to.
const tokens = readFileSync(
  scssPath.replace(/receipts\.scss$/, 'receipts-tokens.scss'),
  'utf8',
);

/** The first rule for `selector` (brace-balanced; throws when absent). */
const block = (selector: string): string => ruleBody(scss, `${selector} {`);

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

// The read-mode product row and its thumbnail (barcode identity D.2, R17;
// photo-first capture P13, D9). Styles are not rendered in unit tests, so the
// sizes that decide the list's shape - the 48px picture, the 56px two-line row
// - and whether the empty slot names a colour of its own are asserted on the
// stylesheet source, the same way the sticky card above is.
it('pins the product row to a 48px thumbnail in a 56px two-line row (P13, D9)', () => {
  // The tokens themselves, so a drift in either is a red here rather than a
  // list that quietly grew or shrank.
  expect(tokens).toMatch(/^\$r-line-thumb: 48px;$/m);
  expect(tokens).toMatch(/^\$r-line-row: 56px;$/m);
  // The row binds to the row token, and only the rows that ARE one product
  // (the `--product` modifier) take the height: a heading over member rows and
  // a reduction keep the single-line shape and carry no slot.
  // One rule for both product shapes (the head that IS the row, and a member
  // row), so they cannot drift apart.
  expect(scss).toContain(
    '.receipt-line-items__viewhead--product,\n.receipt-line-items__viewline--product {',
  );
  const productRow = block('.receipt-line-items__viewline--product');
  expect(productRow).toContain('min-height: $r-line-row');
  expect(productRow).toContain('align-items: center');
  // The thumbnail's button is a pointer shortcut inside the row: reset to the
  // picture it holds, so the shared outline below is the only frame.
  const btn = block('.receipt-line-items__thumb-btn');
  expect(btn).toContain('border: none');
  expect(btn).toContain('background: transparent');
  expect(btn).toContain('padding: 0');
});

it('sizes the read-mode line thumbnail from the shared token, and colours it from the theme (D.2, R17)', () => {
  const thumb = block('.receipt-line-items__thumb');
  // Sized from the shared token, never from $r-control-height: the row's own
  // two lines of text and the picture must agree on one height.
  expect(thumb).toContain('width: $r-line-thumb');
  expect(thumb).toContain('height: $r-line-thumb');
  expect(thumb).not.toContain('$r-control-height');

  // Every slot is framed, so a photo and an empty slot are the same box.
  expect(thumb).toContain('border: 1px solid');
  // ...and the frame sits inside the token size rather than adding to it.
  expect(thumb).toContain('box-sizing: border-box');

  const empty = block('.receipt-line-items__thumb--empty');
  // An outline holding the default picture, NOT a filled grey block: a column
  // of fills reads as content that failed to load.
  expect(empty).not.toContain('background');
  expect(empty).toContain('display: flex');
  // Theme variables only: no hex, no rgb() literal, and no --ion-color-step-N
  // (undefined in default light mode, which would void the whole declaration).
  expect(empty).toContain('var(--ion-color-medium-rgb)');
  expect(empty).not.toMatch(/#[0-9a-f]{3}/i);
  expect(empty).not.toMatch(/--ion-color-step-/);
});

// A product row is as tall as its leading thumbnail, so without a gap between
// the head and its member rows the pictures stack edge to edge - the exact
// defect the screenshot of D.2 showed. Styles are not rendered in unit tests,
// so the gap is asserted on the source like the rules above.
it('separates the read rows inside a group, so stacked thumbnails never touch (D.2, R17)', () => {
  const viewRow = block('.receipt-line-items__row--view');
  expect(viewRow).toContain('flex-direction: column');
  expect(viewRow).toContain('gap: $r-space-1');
  // Smaller than the list's between-group gap, so a group still reads as one
  // block rather than as loose rows.
  expect(block('.receipt-line-items__list')).toContain('gap: $r-space-2');
});

// The "your name is our guess" mark (barcode identity D.5/D.6, R16). It was a
// labelled chip and is now an icon: the signal fires on most lines of an
// unscanned receipt, and a bordered two-word pill repeated down every row read
// as an alarm about the whole list. Unit tests render no styles, so the two
// things that decide whether this mark reads as guidance rather than as an
// alarm are asserted on the stylesheet source.
it('gives the guess mark the quiet icon treatment, from the theme (D.6, R16)', () => {
  // The retired chip modifier is gone rather than left behind as dead style.
  expect(scss).not.toContain('&--hint');

  const guess = block('.receipt-line-items__guess');
  // Medium, and no pill of its own: quiet on purpose. A mark that shouted
  // would gate by volume what strategy 6.6 says must only guide.
  expect(guess).toContain('color: var(--ion-color-medium)');
  expect(guess).not.toContain('border');
  expect(guess).not.toContain('background');
  // Sized in em, so one rule tracks both the group head's type size and the
  // smaller member row's instead of drifting against one of them.
  expect(guess).toMatch(/font-size: [\d.]+em/);
  // Theme variables only: no hex, and no --ion-color-step-N (undefined in
  // default light mode, which would void the whole declaration).
  expect(guess).not.toMatch(/#[0-9a-f]{3}/i);
  expect(guess).not.toMatch(/--ion-color-step-/);
});

// The item details dialog (photo-first capture P14): the photo is the focal
// point and takes the dialog's width; the dialog is read-only, so its styles
// carry no input rule. Asserted on the source like the rules above.
it('gives the item details dialog a full-width photo from the theme (P14)', () => {
  const photo = block('.receipt-item-details__photo');
  expect(photo).toContain('width: 100%');
  expect(photo).toContain('object-fit: contain');
  // Theme variables only: no hex, no --ion-color-step-N.
  expect(photo).toContain('var(--ion-color-medium-rgb)');
  expect(photo).not.toMatch(/#[0-9a-f]{3}/i);
  expect(photo).not.toMatch(/--ion-color-step-/);
  // No rule (a horizontal line) separates the dialog's rows or sections.
  const start = scss.indexOf('.receipt-item-details__photo-frame {');
  const end = scss.indexOf('.receipt-item-details__actions {');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  expect(scss.slice(start, end)).not.toMatch(/border-(top|bottom)/);
});

it('paints the canonical product name with the heading text colour, never the accent', () => {
  // Presentation pass, slice 1.4: static headings leave the accent so they
  // stop reading as links, and they take the TEXT colour (not the muted ramp,
  // which is what the member lines beneath this heading already use). The
  // fallback half is load-bearing - the themed token exists only under a
  // custom theme (D-056).
  // The top-level rule (line start), not the nested size overrides above it.
  const b = ruleBody(scss, '\n.receipt-line-items__canonical {');
  expect(b).toContain('var(--eb-theme-text, var(--ion-text-color))');
  expect(b).not.toContain('--ion-color-primary');
  expect(b).not.toContain('--ion-color-medium');
});

/**
 * The "Added to Budget" footer of the association panel (slice 2.2, audit
 * P1-4, confirmed on a device). jsdom applies no CSS and the defect was pure
 * CSS: `position: sticky; bottom: 0` with a z-index lift, a leftover of the
 * Confirm button the footer once held, so on a phone it rose into view over
 * the receipt's fields and the Receipt Line Items heading while the page
 * scrolled. Nothing in it is actionable; it is the split's total line and
 * belongs in the column's flow, set off by spacing, with no separator line
 * (the panel draws none). The wrong fixes this fails: pinning it again (with
 * or without a z-index lift), hiding the overlap behind padding while the
 * pin stays, or bringing back a painted bar (background, shadow, rule).
 * Reads the one top-level rule; a re-pin through another selector would
 * only be caught by the e2e computed-position check in tab-bar-inset.spec.
 */
describe('.receipt-association__footer', () => {
  const footer = ruleBody(scss, '.receipt-association__footer {');

  it('is in the flow of its column, not pinned over the content below it', () => {
    expect(footer).not.toContain('position: sticky');
    expect(footer).not.toContain('position: fixed');
    expect(footer).not.toMatch(/bottom:\s*0/);
    expect(footer).not.toContain('z-index');
  });

  it('is set off by spacing alone: no painted bar, no separator line', () => {
    expect(footer).not.toContain('box-shadow');
    expect(footer).not.toContain('background');
    expect(footer).not.toContain('border');
    expect(footer).toContain('margin-top');
  });
});
