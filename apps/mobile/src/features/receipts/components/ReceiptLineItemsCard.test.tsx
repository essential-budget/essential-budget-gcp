/**
 * ReceiptLineItemsCard: the unified line-items card, in BOTH modes.
 *
 * VIEW mode: mandatory alphabetical canonical ordering (D14b, against a
 * shuffled fixture), rows never leaving the list when mapped (D15), the
 * collapsed quantity note + printed-name sublines, the Unmapped / Deductible /
 * Reduction chips, the header counts line (D4), and the deductible footer (D5).
 *
 * EDIT mode (the Track 3 fold): the per-group Map picker (value = the current
 * item, placeholder "Map"), the per-line name / price / Deductible controls
 * delegating to onMap / onEditLine, reductions with no map + a disabled Ded,
 * and the header toolbar (Suggest-with-AI + premium note, the busy note).
 * Mapping is per canonical product only - there is NO bulk multi-select
 * (no select-all, no per-row selection checkbox, no "Map N to..." bar). The
 * collapse/sort/display + tax allocation helpers run REAL here; only money
 * formatting and the presentational leaves are stubbed.
 */

import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptLineItemsEdit } from './ReceiptLineItemsCard';

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number) => `$${(c / 100).toFixed(2)}`,
  centsToDollars: (c: number) => (c / 100).toFixed(2),
  dollarsToCents: (v: string) =>
    Math.abs(Math.round(parseFloat(v || '0') * 100)),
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
  IonButton: ({ children, disabled, onClick, ...rest }: any) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      value={p.value ?? ''}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonCheckbox: (p: any) => (
    <input
      type="checkbox"
      aria-label={p['aria-label']}
      checked={!!p.checked}
      disabled={!!p.disabled}
      data-testid={p['data-testid']}
      onChange={(e) =>
        p.onIonChange?.({ detail: { checked: e.target.checked } })
      }
    />
  ),
  IonSelect: ({ children, onIonChange, value, ...rest }: any) => (
    <select
      aria-label={rest['aria-label']}
      data-testid={rest['data-testid']}
      data-value={value ?? ''}
      data-placeholder={rest.placeholder ?? ''}
      disabled={rest.disabled}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      <option value="" />
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value, disabled }: any) => (
    <option value={value} disabled={disabled}>
      {children}
    </option>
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
  line({ id: 'c1', nm: 'Coupon', raw: 'COUPON', tot: 50, disc: true, line: 1 }),
  line({ id: 'u1', raw: 'MYSTERY ITEM', tot: 199, line: 2 }), // no canonical
  line({
    id: 'm1',
    nm: 'Whole Milk',
    prod: 'milk',
    tot: 399,
    ded: true,
    qty: 2,
    line: 3,
  }),
  line({
    id: 't2',
    nm: 'GV Tissue 250',
    prod: 'facial tissue',
    tot: 226,
    line: 4,
  }),
  line({ id: 'a1', nm: 'avocados', prod: 'avocados', tot: 436, line: 5 }),
  line({ id: 'a2', nm: 'avocados', prod: 'avocados', tot: 436, line: 6 }),
  line({
    id: 't1',
    nm: 'Face Tissue',
    prod: 'facial tissue',
    tot: 224,
    line: 7,
  }),
];

// milk and facial tissue are mapped; avocados and the unclear line are not.
const mapped = new Map([
  ['m1', 'Groceries'],
  ['t1', 'Household'],
  ['t2', 'Household'],
]);
const mappedIds = new Map([
  ['m1', 'i-groc'],
  ['t1', 'i-house'],
  ['t2', 'i-house'],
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

function makeEdit(
  over: Partial<ReceiptLineItemsEdit> = {},
): ReceiptLineItemsEdit {
  return {
    editing: true,
    mappedItemIdByLineId: mappedIds,
    itemPickerOptions: () => (
      <>
        <option value="i-groc">Groceries</option>
        <option value="i-house">Household</option>
      </>
    ),
    onMap: vi.fn(),
    onSuggestAI: vi.fn(),
    onEditLine: vi.fn(),
    mapBusy: false,
    showAiNote: false,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// View mode (unchanged)
// ---------------------------------------------------------------------------

it('renders every group alphabetically by canonical, reductions last (D14b)', () => {
  renderCard();
  const keys = screen
    .getAllByTestId(/^line-group-/)
    .map((el) => el.getAttribute('data-testid'));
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
  expect(screen.getByTestId('chip-mapped-m1').textContent).toBe('→ Groceries');
  expect(screen.getByTestId('chip-mapped-t1').textContent).toBe('→ Household');
  expect(screen.getByTestId('chip-unmapped-a1').textContent).toBe('Unmapped');
  expect(screen.getByTestId('chip-unmapped-u1').textContent).toBe('Unmapped');
  // No mapping controls exist in view mode (status only): no select, no
  // checkbox, no name/price inputs.
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByTestId('line-items-toolbar')).toBeNull();
});

it('collapses identical duplicates into one row with a quantity note', () => {
  renderCard();
  const row = screen.getByTestId('line-group-a1');
  expect(row.textContent).toContain('2 × $4.36');
  expect(row.textContent).toContain('$8.72');
  expect(screen.queryByTestId('line-group-a2')).toBeNull();
});

it('lists printed-name sublines under a canonical group whose members differ', () => {
  renderCard();
  const row = screen.getByTestId('line-group-t1');
  expect(row.textContent).toContain('facial tissue');
  expect(row.textContent).toContain('Face Tissue');
  expect(row.textContent).toContain('GV Tissue 250');
  expect(row.textContent).toContain('$4.50');
});

it('shows the amount on a single-member printed subline (G1: KLX ML 4X)', () => {
  // A canonical group with ONE printed line whose name differs from the
  // canonical label: the subline renders (name != label) and must carry its
  // own amount, not render blank the way a lone member used to.
  const solo: ReceiptLineItem[] = [
    line({
      id: 'kx',
      nm: 'KLX ML 4X',
      prod: 'facial tissue',
      tot: 448,
      line: 1,
    }),
  ];
  const { container } = renderCard({
    lines: solo,
    mappedItemByLineId: new Map(),
  });
  const subline = container.querySelector('.receipt-line-items__subline');
  expect(subline).not.toBeNull();
  expect(subline!.textContent).toContain('KLX ML 4X');
  expect(subline!.textContent).toContain('$4.48');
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
  expect(screen.getByTestId('line-items-status').textContent).toBe(
    '7 items · 2 of 4 mapped · 1 needs a clearer name',
  );
});

it('renders nothing for a receipt with no lines (empty state is slice C4)', () => {
  const { container } = renderCard({ lines: [] });
  expect(container.firstChild).toBeNull();
});

// ---------------------------------------------------------------------------
// Edit mode (the Track 3 fold)
// ---------------------------------------------------------------------------

it('edit mode renders a Map picker + name/price/Ded controls per product group', () => {
  renderCard({ edit: makeEdit() });
  // Every product group carries a Map picker; the mapped ones show their item
  // as the picker value, the unmapped ones sit empty.
  expect(
    (screen.getByLabelText('Map milk') as HTMLSelectElement).getAttribute(
      'data-value',
    ),
  ).toBe('i-groc');
  expect(
    (screen.getByLabelText('Map avocados') as HTMLSelectElement).getAttribute(
      'data-value',
    ),
  ).toBe('');
  // A no-canonical (unclear) row is not mappable: no Map picker for it.
  expect(screen.queryByLabelText('Map MYSTERY ITEM')).toBeNull();
  // Each member line has its own name + price inputs and a Ded checkbox.
  expect(screen.getByLabelText('Item name line 3')).toBeTruthy();
  expect(screen.getByLabelText('Price line 3')).toBeTruthy();
  expect(screen.getByLabelText('Deductible line 3')).toBeTruthy();
  // View-mode chips are gone in edit mode (the controls carry the state).
  expect(screen.queryByTestId('chip-mapped-m1')).toBeNull();
  expect(screen.queryByTestId('chip-unmapped-a1')).toBeNull();
});

it('toggling the Ded checkbox calls onEditLine with { ded }', () => {
  const edit = makeEdit();
  renderCard({ edit });
  fireEvent.click(screen.getByLabelText('Deductible line 5')); // an avocado
  expect(edit.onEditLine).toHaveBeenCalledWith('a1', { ded: true });
});

it('editing a name reports onEditLine { nm }; editing a price reports cents', () => {
  const edit = makeEdit();
  renderCard({ edit });
  fireEvent.change(screen.getByLabelText('Item name line 5'), {
    target: { value: 'Hass Avocado' },
  });
  expect(edit.onEditLine).toHaveBeenCalledWith('a1', { nm: 'Hass Avocado' });
  fireEvent.change(screen.getByLabelText('Price line 5'), {
    target: { value: '4.50' },
  });
  expect(edit.onEditLine).toHaveBeenCalledWith('a1', { tot: 450 });
  // The typed value stays in the input (local buffer), so decimals type freely.
  expect(
    (screen.getByLabelText('Price line 5') as HTMLInputElement).value,
  ).toBe('4.50');
});

it('picking an item on a group calls onMap(prod, taxonomyVer, itemId)', () => {
  const edit = makeEdit();
  renderCard({ edit });
  fireEvent.change(screen.getByLabelText('Map avocados'), {
    target: { value: 'i-groc' },
  });
  expect(edit.onMap).toHaveBeenCalledWith('avocados', 4, 'i-groc');
});

it('reductions have no Map picker and a disabled Deductible control', () => {
  const edit = makeEdit();
  renderCard({ edit });
  expect(screen.queryByLabelText('Map Coupon')).toBeNull();
  // The reduction row keeps its Reduction chip and a disabled, unchecked Ded.
  expect(screen.getByTestId('chip-reduction-c1')).toBeTruthy();
  const dedCredit = screen.getByLabelText(
    'Deductible line 1',
  ) as HTMLInputElement;
  expect(dedCredit.disabled).toBe(true);
  expect(dedCredit.checked).toBe(false);
});

it('shows Suggest with AI (and, for free users, the premium note) when products are unmapped', () => {
  const edit = makeEdit({ showAiNote: true });
  renderCard({ edit });
  fireEvent.click(screen.getByTestId('ai-suggest'));
  expect(edit.onSuggestAI).toHaveBeenCalled();
  expect(screen.getByTestId('ai-premium-note').textContent).toContain(
    'Premium maps every product',
  );
});

it('hides the edit toolbar entirely when every product is already mapped', () => {
  // Only the mapped milk/tissue lines, all mapped -> nothing left to map.
  const allMapped = fixture.filter((l) => ['m1', 't1', 't2'].includes(l.id));
  renderCard({
    lines: allMapped,
    mappedItemByLineId: mapped,
    edit: makeEdit(),
  });
  expect(screen.queryByTestId('line-items-toolbar')).toBeNull();
  expect(screen.queryByTestId('ai-suggest')).toBeNull();
});

it('has NO bulk multi-select: no select-all, no per-row selection checkbox, no bulk bar (G2)', () => {
  renderCard({ edit: makeEdit() });
  // The only checkboxes in edit mode are per-line Deductible controls; there
  // is no select-all master and no per-product selection checkbox.
  expect(screen.queryByTestId('select-all-checkbox')).toBeNull();
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
  expect(screen.queryByLabelText('Select all products')).toBeNull();
  expect(screen.queryByLabelText('Select avocados')).toBeNull();
  // Every checkbox present is a Deductible control (one per member line).
  const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
  expect(checkboxes.length).toBeGreaterThan(0);
  for (const cb of checkboxes) {
    expect(cb.getAttribute('aria-label')).toMatch(/^Deductible line /);
  }
});

it('the Map picker placeholder reads "Map" (G3)', () => {
  renderCard({ edit: makeEdit() });
  expect(
    screen.getByLabelText('Map avocados').getAttribute('data-placeholder'),
  ).toBe('Map');
});

it('Suggest with AI maps all mappable products directly (no selection needed)', () => {
  const edit = makeEdit();
  renderCard({ edit });
  // The button shows straight away (not gated on a selection) and delegates
  // to onSuggestAI, which maps every mappable group at the canonical level.
  const btn = screen.getByTestId('ai-suggest');
  expect(btn).toBeTruthy();
  fireEvent.click(btn);
  expect(edit.onSuggestAI).toHaveBeenCalledTimes(1);
});

it('mapBusy disables the pickers and shows the busy note', () => {
  renderCard({ edit: makeEdit({ mapBusy: true }) });
  expect(
    (screen.getByLabelText('Map avocados') as HTMLSelectElement).disabled,
  ).toBe(true);
  expect(screen.getByTestId('map-busy')).toBeTruthy();
});
