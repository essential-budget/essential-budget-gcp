/**
 * ReceiptLineItemsCard (Track 3 slice C1): the unified read-only line-items
 * card. Covers the mandatory alphabetical canonical ordering (D14b, against a
 * shuffled fixture), rows never leaving the list when mapped (D15: the chip
 * changes, the row stays), the collapsed quantity note and printed-name
 * sublines (old plan D2), the Unmapped/Deductible/Reduction chips, the header
 * counts line (old plan D4, with the Total-Items unit-counting rule), and the
 * deductible footer (old plan D5). The collapse/sort/display helpers and the
 * tax allocation math run REAL here - only money formatting and the two
 * presentational leaf components are stubbed.
 */

import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number) => `$${(c / 100).toFixed(2)}`,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: { label: string }) => <span>{label}</span>,
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']} className={rest.className}>
      {children}
    </span>
  ),
}));

import ReceiptLineItemsCard from './ReceiptLineItemsCard';

function line(
  over: Partial<ReceiptLineItem> & { id: string; tot: number },
): ReceiptLineItem {
  return {
    rcptId: 'r1',
    bgt: 'b1',
    cre: new Date('2026-07-01T00:00:00.000Z'),
    line: 1,
    raw: 'RAW',
    disc: false,
    ded: false,
    taxonomyVer: 4,
    ...over,
  };
}

// Deliberately SHUFFLED (not alphabetical, reduction first) so the ordering
// assertions prove the card sorts rather than echoes input order.
const fixture: ReceiptLineItem[] = [
  line({ id: 'c1', nm: 'Coupon', raw: 'COUPON', tot: 50, disc: true }),
  line({ id: 'u1', raw: 'MYSTERY ITEM', tot: 199 }), // no canonical -> unclear
  line({
    id: 'm1',
    nm: 'Whole Milk',
    prod: 'milk',
    tot: 399,
    ded: true,
    qty: 2,
  }),
  line({ id: 't2', nm: 'GV Tissue 250', prod: 'facial tissue', tot: 226 }),
  line({ id: 'a1', nm: 'avocados', prod: 'avocados', tot: 436 }),
  line({ id: 'a2', nm: 'avocados', prod: 'avocados', tot: 436 }),
  line({ id: 't1', nm: 'Face Tissue', prod: 'facial tissue', tot: 224 }),
];

// milk and facial tissue are mapped; avocados and the unclear line are not.
const mapped = new Map([
  ['m1', 'Groceries'],
  ['t1', 'Household'],
  ['t2', 'Household'],
]);

function renderCard(
  over: Partial<React.ComponentProps<typeof ReceiptLineItemsCard>> = {},
) {
  return render(
    <ReceiptLineItemsCard
      lines={fixture}
      taxCents={null}
      cur="USD"
      country="US"
      mappedItemByLineId={mapped}
      {...over}
    />,
  );
}

it('renders every group alphabetically by canonical, reductions last (D14b)', () => {
  renderCard();
  const keys = screen
    .getAllByTestId(/^line-group-/)
    .map((el) => el.getAttribute('data-testid'));
  // avocados < facial tissue < milk < MYSTERY ITEM (name-only), then the
  // Coupon reduction after the products. Group keys are first-member ids
  // AFTER the sort, so the duplicate avocado group keys off a1.
  expect(keys).toEqual([
    'line-group-a1',
    'line-group-t1',
    'line-group-m1',
    'line-group-u1',
    'line-group-c1',
  ]);
});

it('keeps mapped groups in the list with a "-> Item" chip; unmapped get a muted chip (D15)', () => {
  renderCard();
  // Mapped rows never disappear: both mapped groups still render, with chips.
  expect(screen.getByTestId('chip-mapped-m1').textContent).toBe('→ Groceries');
  expect(screen.getByTestId('chip-mapped-t1').textContent).toBe('→ Household');
  // Unmapped products (incl. the unclear no-canonical line) carry Unmapped.
  expect(screen.getByTestId('chip-unmapped-a1').textContent).toBe('Unmapped');
  expect(screen.getByTestId('chip-unmapped-u1').textContent).toBe('Unmapped');
  // No mapping controls exist in this card (view mode shows status only).
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('collapses identical duplicates into one row with a quantity note', () => {
  renderCard();
  const row = screen.getByTestId('line-group-a1');
  // Two identical $4.36 avocado lines: one row, "2 × $4.36" note, summed total.
  expect(row.textContent).toContain('2 × $4.36');
  expect(row.textContent).toContain('$8.72');
  expect(screen.queryByTestId('line-group-a2')).toBeNull();
});

it('lists printed-name sublines under a canonical group whose members differ', () => {
  renderCard();
  const row = screen.getByTestId('line-group-t1');
  // The canonical label leads; the differing printed lines render beneath
  // with their own prices, and the group total sits on the row.
  expect(row.textContent).toContain('facial tissue');
  expect(row.textContent).toContain('Face Tissue');
  expect(row.textContent).toContain('GV Tissue 250');
  expect(row.textContent).toContain('$4.50');
});

it('renders reductions as credits with a Reduction chip, never Unmapped', () => {
  renderCard();
  const row = screen.getByTestId('line-group-c1');
  expect(row.textContent).toContain('-$0.50');
  expect(screen.getByTestId('chip-reduction-c1').textContent).toBe('Reduction');
  expect(screen.queryByTestId('chip-unmapped-c1')).toBeNull();
});

it('tags deductible groups and totals them in the footer (old plan D5)', () => {
  renderCard();
  expect(screen.getByTestId('chip-ded-m1').textContent).toBe('Deductible');
  expect(screen.queryByTestId('chip-ded-a1')).toBeNull();
  // Real allocation math: no tax on the receipt, so the footer is exactly the
  // flagged line's subtotal with no "(incl. ... tax)" suffix.
  expect(screen.getByTestId('deductible-summary-line').textContent).toBe(
    'Deductible: $3.99',
  );
});

it('omits the footer when nothing is flagged deductible', () => {
  renderCard({ lines: fixture.map((l) => ({ ...l, ded: false })) });
  expect(screen.queryByTestId('deductible-summary-line')).toBeNull();
});

it('counts units, mapped groups, and unclear names in the header (old plan D4)', () => {
  renderCard();
  // Units: milk qty 2 counts as 2; avocados 1+1; tissues 1+1; mystery 1 = 7
  // (the Coupon reduction is excluded). Groups: 2 of 4 mapped (milk, tissue).
  // One line needs a clearer name (no canonical).
  expect(screen.getByTestId('line-items-status').textContent).toBe(
    '7 items · 2 of 4 mapped · 1 needs a clearer name',
  );
});

it('renders nothing for a receipt with no lines (empty state is slice C4)', () => {
  const { container } = renderCard({ lines: [] });
  expect(container.firstChild).toBeNull();
});
