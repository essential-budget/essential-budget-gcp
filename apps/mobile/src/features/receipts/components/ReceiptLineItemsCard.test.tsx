/**
 * ReceiptLineItemsCard: the unified line-items card, in BOTH modes.
 *
 * VIEW mode: mandatory alphabetical canonical ordering (D14b, against a
 * shuffled fixture), rows never leaving the list when mapped (D15), the
 * collapsed quantity note + printed-name sublines, the Deductible / Reduction
 * chips (an unmapped product shows no badge), the header counts line (D4), and
 * the deductible footer (D5).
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
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptProductRecord } from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ReceiptLineItemsEdit,
  ReceiptLineItemsScan,
} from './ReceiptLineItemsCard';

vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number) => `$${(c / 100).toFixed(2)}`,
  centsToDollars: (c: number) => (c / 100).toFixed(2),
  dollarsToCents: (v: string) =>
    Math.abs(Math.round(parseFloat(v || '0') * 100)),
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label, info }: { label: string; info?: React.ReactNode }) => (
    <span>
      {label}
      {typeof info === 'string' && (
        <span data-testid="field-label-info">{info}</span>
      )}
    </span>
  ),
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
  IonIcon: (p: any) => (
    <span
      data-testid={p['data-testid']}
      className={p.className}
      aria-label={p['aria-label']}
      title={p.title}
    />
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

// The provenance view is D.3's own component with its own tests; here it stands
// in for itself so these tests assert only WHEN the card opens it, and WITH
// WHAT. The record it is given rides on data attributes rather than in the
// text, so the "which line was opened" assertions stay exact.
vi.mock('./ReceiptProvenanceModal', () => ({
  default: ({ isOpen, line, product, onClose }: any) =>
    isOpen ? (
      <div
        data-testid="provenance-modal"
        data-product-gtin={product?.gtin ?? ''}
        data-code-origin={product?.gtinSrc ?? ''}
        data-name-origin={product?.nmSrc ?? ''}
      >
        {line.id}
        <button type="button" aria-label="Close provenance" onClick={onClose} />
      </div>
    ) : null,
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
    onMapAll: vi.fn(),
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

it('the header info copy speaks budget flows, not budget items (rename slice 3.1)', () => {
  renderCard();
  const info = screen.getByTestId('field-label-info').textContent ?? '';
  expect(info).toContain('map products to budget flows');
  expect(info).not.toMatch(/budget items?/i);
});

it('keeps mapped groups in the list with a "-> Item" chip; unmapped groups show no badge (D15)', () => {
  renderCard();
  expect(screen.getByTestId('chip-mapped-m1').textContent).toBe('→ Groceries');
  expect(screen.getByTestId('chip-mapped-t1').textContent).toBe('→ Household');
  // Unmapped products keep their row (D15) but carry no badge.
  expect(screen.getByTestId('line-group-a1')).toBeTruthy();
  expect(screen.queryByTestId('chip-unmapped-a1')).toBeNull();
  expect(screen.queryByTestId('chip-unmapped-u1')).toBeNull();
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
  // Canonical header is shown sentence-cased ("facial tissue" -> "Facial tissue").
  expect(row.textContent).toContain('Facial tissue');
  expect(row.textContent).toContain('Face Tissue');
  expect(row.textContent).toContain('GV Tissue 250');
  expect(row.textContent).toContain('$4.50');
});

it('shows the amount on a single-member printed row (G1: KLX ML 4X)', () => {
  // A canonical group with ONE printed line whose name differs from the
  // canonical label: the member row renders (name != label) and must carry its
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
  const member = container.querySelector('.receipt-line-items__viewline');
  expect(member).not.toBeNull();
  expect(member!.textContent).toContain('KLX ML 4X');
  expect(member!.textContent).toContain('$4.48');
});

it('edit mode anchors a reduction row with its printed name beside the credit amount', () => {
  renderCard({ edit: makeEdit() });
  const row = screen.getByTestId('line-group-c1');
  expect(screen.getByTestId('credit-label-c1').textContent).toBe('Coupon');
  expect(row.textContent).toContain('-$0.50');
});

it('renders reductions as credits with a Reduction chip, never Unmapped', () => {
  renderCard();
  const row = screen.getByTestId('line-group-c1');
  expect(row.textContent).toContain('-$0.50');
  expect(screen.getByTestId('chip-reduction-c1').textContent).toBe('Reduction');
  expect(screen.queryByTestId('chip-unmapped-c1')).toBeNull();
});

it('tags deductible lines with a Ded-column check and totals them in the header (old plan D5)', () => {
  renderCard();
  // Deductible lines carry a check in the Ded column (not a chip).
  expect(screen.getByTestId('chip-ded-m1').textContent).toBe('✓');
  expect(screen.queryByTestId('chip-ded-a1')).toBeNull();
  expect(screen.getByTestId('deductible-summary-line').textContent).toBe(
    'Deductible: $3.99',
  );
});

it('omits the deductible summary when nothing is flagged deductible', () => {
  renderCard({ lines: fixture.map((l) => ({ ...l, ded: false })) });
  expect(screen.queryByTestId('deductible-summary-line')).toBeNull();
});

it('counts units and mapped groups, then appends the deductible total (old plan D4)', () => {
  renderCard();
  expect(screen.getByTestId('line-items-status').textContent).toBe(
    '7 items · 2 of 4 mapped · Deductible: $3.99',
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

it('reductions have no Map picker and no Deductible control', () => {
  const edit = makeEdit();
  renderCard({ edit });
  expect(screen.queryByLabelText('Map Coupon')).toBeNull();
  // The reduction row keeps its Reduction chip; its Ded cell is empty. A
  // reduction is never deductible, so rendering a disabled checkbox would
  // only imply the state could change (it confused a real user).
  expect(screen.getByTestId('chip-reduction-c1')).toBeTruthy();
  expect(screen.queryByLabelText('Deductible line 1')).toBeNull();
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

// ---------------------------------------------------------------------------
// Follow-ups: D1 column header, D2 collapsed member rows, D3 canonical header,
// D4 "Map all".
// ---------------------------------------------------------------------------

it('shows a Product / Price / Ded column header in edit mode (D1)', () => {
  renderCard({ edit: makeEdit() });
  const head = screen.getByTestId('line-items-colhead');
  expect(head.textContent).toContain('Product');
  expect(head.textContent).toContain('Price');
  expect(head.textContent).toContain('Ded');
});

it('shows the same column header in read-only view (D1)', () => {
  renderCard();
  const head = screen.getByTestId('line-items-colhead');
  expect(head.textContent).toContain('Product');
  expect(head.textContent).toContain('Price');
  expect(head.textContent).toContain('Ded');
});

it('gives each canonical edit label the themed header class (D3)', () => {
  const { container } = renderCard({ edit: makeEdit() });
  const labels = Array.from(
    container.querySelectorAll('.receipt-line-items__canonical'),
  ).map((el) => el.textContent);
  // The canonical (mapping identity) leads each product's edit group, shown
  // sentence-cased.
  expect(labels).toContain('Milk');
  expect(labels).toContain('Avocados');
});

const beans: ReceiptLineItem[] = [
  line({ id: 'b1', nm: 'Black Beans', prod: 'beans', tot: 228, line: 1 }),
  line({ id: 'b2', nm: 'Black Beans', prod: 'beans', tot: 228, line: 2 }),
  line({ id: 'b3', nm: 'Black Beans', prod: 'beans', tot: 228, line: 3 }),
];

function renderBeans(over: Partial<ReceiptLineItemsEdit> = {}) {
  return renderCard({
    lines: beans,
    mappedItemByLineId: new Map(),
    edit: makeEdit({ mappedItemIdByLineId: new Map(), ...over }),
  });
}

it('collapses identical member lines into one editable row with a quantity note (D2)', () => {
  renderBeans();
  // One name input for the whole collapsed group, keyed by the first id (line 1).
  expect(screen.getByLabelText('Item name line 1')).toBeTruthy();
  expect(screen.queryByLabelText('Item name line 2')).toBeNull();
  expect(screen.queryByLabelText('Item name line 3')).toBeNull();
  // ...carrying the same quantity note as view mode.
  expect(screen.getByTestId('member-qty-b1').textContent).toBe('3 × $2.28');
  // The price input shows the per-unit price (edits fan out to all members).
  expect(
    (screen.getByLabelText('Price line 1') as HTMLInputElement).value,
  ).toBe('2.28');
});

it('fans a collapsed-row name / price / Ded edit out to every source id (D2)', () => {
  const edit = makeEdit({ mappedItemIdByLineId: new Map() });
  renderCard({ lines: beans, mappedItemByLineId: new Map(), edit });

  fireEvent.change(screen.getByLabelText('Item name line 1'), {
    target: { value: 'Refried Beans' },
  });
  for (const id of ['b1', 'b2', 'b3']) {
    expect(edit.onEditLine).toHaveBeenCalledWith(id, { nm: 'Refried Beans' });
  }
  fireEvent.change(screen.getByLabelText('Price line 1'), {
    target: { value: '2.50' },
  });
  for (const id of ['b1', 'b2', 'b3']) {
    expect(edit.onEditLine).toHaveBeenCalledWith(id, { tot: 250 });
  }
  fireEvent.click(screen.getByLabelText('Deductible line 1'));
  for (const id of ['b1', 'b2', 'b3']) {
    expect(edit.onEditLine).toHaveBeenCalledWith(id, { ded: true });
  }
});

it('does NOT collapse members with mixed deductible states (D2)', () => {
  // Same name + price but different ded -> two rows, so neither checkbox hides
  // the other's state.
  const mixed: ReceiptLineItem[] = [
    line({
      id: 'x1',
      nm: 'Black Beans',
      prod: 'beans',
      tot: 228,
      ded: true,
      line: 1,
    }),
    line({
      id: 'x2',
      nm: 'Black Beans',
      prod: 'beans',
      tot: 228,
      ded: false,
      line: 2,
    }),
  ];
  renderCard({
    lines: mixed,
    mappedItemByLineId: new Map(),
    edit: makeEdit({ mappedItemIdByLineId: new Map() }),
  });
  expect(
    (screen.getByLabelText('Deductible line 1') as HTMLInputElement).checked,
  ).toBe(true);
  expect(
    (screen.getByLabelText('Deductible line 2') as HTMLInputElement).checked,
  ).toBe(false);
});

it('shows a value-less "Map all" in edit mode and calls onMapAll on a pick (D4)', () => {
  const edit = makeEdit();
  renderCard({ edit });
  const mapAll = screen.getByTestId('map-all');
  expect(mapAll.getAttribute('data-placeholder')).toBe('Map all');
  // Value-less action trigger: never bound, so it keeps reading "Map all".
  expect(mapAll.getAttribute('data-value')).toBe('');
  fireEvent.change(mapAll, { target: { value: 'i-groc' } });
  expect(edit.onMapAll).toHaveBeenCalledWith('i-groc');
  expect(mapAll.getAttribute('data-value')).toBe('');
});

it('hides "Map all" in view mode and once every product is mapped (D4)', () => {
  const { unmount } = renderCard();
  expect(screen.queryByTestId('map-all')).toBeNull();
  unmount();
  // Edit mode with everything already mapped -> nothing left to bulk-map.
  const allMapped = fixture.filter((l) => ['m1', 't1', 't2'].includes(l.id));
  renderCard({
    lines: allMapped,
    mappedItemByLineId: mapped,
    edit: makeEdit(),
  });
  expect(screen.queryByTestId('map-all')).toBeNull();
});

it('disables "Map all" while a map is in flight (D4)', () => {
  renderCard({ edit: makeEdit({ mapBusy: true }) });
  expect((screen.getByTestId('map-all') as HTMLSelectElement).disabled).toBe(
    true,
  );
});

// A name carried over from the user's own earlier correction is marked, so a
// remembered name is never mistaken for a fresh read of THIS receipt (S8).
const remembered: ReceiptLineItem[] = [
  line({
    id: 'h1',
    nm: 'Sabra Roasted Pine Nut Hummus',
    upc: '040822346130',
    prod: 'other',
    tot: 297,
    line: 1,
    rem: true,
  }),
  line({
    id: 'p1',
    nm: 'Great Value Paper Towels',
    upc: '194346066780',
    prod: 'paper towels',
    tot: 897,
    line: 2,
  }),
];

it('marks a remembered name in view mode, and only that line (S8)', () => {
  renderCard({ lines: remembered, mappedItemByLineId: new Map() });
  const marks = screen.getAllByText('Your name');
  expect(marks).toHaveLength(1);
  expect(marks[0].getAttribute('title')).toContain('earlier receipt');
  // The parser-named line carries nothing: the badge is provenance, not
  // decoration.
  expect(screen.getByText('Great Value Paper Towels')).toBeTruthy();
});

it('marks it in edit mode too, beside the name it describes (S8)', () => {
  renderCard({
    lines: remembered,
    mappedItemByLineId: new Map(),
    edit: makeEdit(),
  });
  expect(screen.getAllByText('Your name')).toHaveLength(1);
  // The name is still editable: showing where a name came from does not lock
  // it, and correcting it again simply re-records the memory.
  const input = screen.getByLabelText('Item name line 1') as HTMLInputElement;
  expect(input.value).toBe('Sabra Roasted Pine Nut Hummus');
});

it('marks a remembered name on a line that prints NO code (I.4)', () => {
  // At five of the six sampled chains the register prints no product code, so
  // the badge has to reach a line whose only identity is the store's own
  // printed wording. The card reads one flag either way; what this pins is that
  // it does not quietly depend on `upc` being present.
  renderCard({
    lines: [
      line({
        id: 'b1',
        nm: 'Greenwise Organic Black Beans',
        raw: 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F',
        prod: 'beans',
        tot: 100,
        line: 1,
        rem: true,
      }),
    ],
    mappedItemByLineId: new Map(),
  });
  const marks = screen.getAllByText('Your name');
  expect(marks).toHaveLength(1);
  expect(marks[0].getAttribute('title')).toContain('earlier receipt');
});

it('shows nothing when no line carries a remembered name (S8)', () => {
  renderCard({
    lines: remembered.map((l) => ({ ...l, rem: undefined })),
    mappedItemByLineId: new Map(),
  });
  expect(screen.queryByText('Your name')).toBeNull();
});

// ---------------------------------------------------------------------------
// The provenance view (D.3, R18)
// ---------------------------------------------------------------------------

it('opens the read-only provenance view when a read-mode line is tapped (R18)', () => {
  renderCard();
  expect(screen.queryByTestId('provenance-modal')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Where Milk came from' }));
  // The tapped group's own line, not the first line of the receipt.
  expect(screen.getByTestId('provenance-modal').textContent).toBe('m1');
  // Closing it leaves nothing selected, so the next tap opens afresh.
  fireEvent.click(screen.getByRole('button', { name: 'Close provenance' }));
  expect(screen.queryByTestId('provenance-modal')).toBeNull();
});

it('opens the view for the tapped MEMBER line, not the group head', () => {
  renderCard();
  fireEvent.click(
    screen.getByRole('button', { name: 'Where Whole Milk came from' }),
  );
  expect(screen.getByTestId('provenance-modal').textContent).toBe('m1');
  // A collapsed pair reports the first line it stands for.
  fireEvent.click(
    screen.getByRole('button', { name: 'Where avocados came from' }),
  );
  expect(screen.getByTestId('provenance-modal').textContent).toBe('a1');
});

it('opens the view from the keyboard, and ignores keys that are not Enter or Space', () => {
  renderCard();
  const row = screen.getByRole('button', { name: 'Where Milk came from' });
  fireEvent.keyDown(row, { key: 'Tab' });
  expect(screen.queryByTestId('provenance-modal')).toBeNull();
  fireEvent.keyDown(row, { key: ' ' });
  expect(screen.getByTestId('provenance-modal').textContent).toBe('m1');
  fireEvent.click(screen.getByRole('button', { name: 'Close provenance' }));
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(screen.getByTestId('provenance-modal').textContent).toBe('m1');
});

it('does NOT open the provenance view in edit mode (R18)', () => {
  renderCard({ edit: makeEdit() });
  // Edit-mode rows carry inputs, a checkbox and a Map picker; a tap there is
  // aimed at one of those, so the row is not a provenance affordance at all.
  expect(screen.queryByRole('button', { name: /came from/ })).toBeNull();
  fireEvent.click(screen.getByTestId('line-group-m1'));
  expect(screen.queryByTestId('provenance-modal')).toBeNull();
});

// ---------------------------------------------------------------------------
// The record the view reads its origins from (D.8; R18)
//
// Which WORD each value gets is `receiptLineProvenance`'s own rule, tested
// against all four origins in D.3. What is tested here is the only thing that
// can make two of those four reachable at all: the card handing the view the
// trade-item record for the line that was tapped. Handed none, the view sees a
// printed line and nothing else, and no barcode anyone ever scanned can make it
// say "Scanned".
// ---------------------------------------------------------------------------

/** A record a decoder wrote: the two origins the printed line can never carry. */
const SCANNED_RECORD: ReceiptProductRecord = {
  id: 'rec-1',
  own: 'budget',
  gtin: '00040822346139',
  gtinSrc: 'decoder_verified',
  nm: 'Whole Milk',
  nmSrc: 'camera_read',
};

/** A record a person entered by hand. */
const TYPED_RECORD: ReceiptProductRecord = {
  id: 'rec-2',
  own: 'user',
  gtin: '00078742031484',
  gtinSrc: 'typed',
  nm: 'Mystery Item',
  nmSrc: 'typed',
};

const openProvenance = () => screen.getByTestId('provenance-modal');

it('hands the tapped line its trade-item record, so the view can say Scanned (R18)', () => {
  renderCard({ productByLineId: new Map([['m1', SCANNED_RECORD]]) });
  fireEvent.click(
    screen.getByRole('button', { name: 'Where Whole Milk came from' }),
  );
  const modal = openProvenance();
  expect(modal.textContent).toBe('m1');
  expect(modal.getAttribute('data-product-gtin')).toBe(SCANNED_RECORD.gtin);
  expect(modal.getAttribute('data-code-origin')).toBe('decoder_verified');
  expect(modal.getAttribute('data-name-origin')).toBe('camera_read');
});

it('hands a typed record too: the second origin the line alone cannot carry', () => {
  renderCard({ productByLineId: new Map([['u1', TYPED_RECORD]]) });
  fireEvent.click(
    screen.getByRole('button', { name: 'Where MYSTERY ITEM came from' }),
  );
  expect(openProvenance().getAttribute('data-code-origin')).toBe('typed');
});

it('hands no record for a line nothing has scanned, and says nothing instead', () => {
  // Not an error and not a placeholder: a line with no record IS remembered or
  // guessed, which is what the view reports from the line itself.
  renderCard({ productByLineId: new Map([['m1', SCANNED_RECORD]]) });
  fireEvent.click(
    screen.getByRole('button', { name: 'Where avocados came from' }),
  );
  const modal = openProvenance();
  expect(modal.textContent).toBe('a1');
  expect(modal.getAttribute('data-product-gtin')).toBe('');
});

it('looks the record up per LINE, not per canonical group', () => {
  // "Face Tissue" and "GV Tissue 250" collapse into one canonical group and are
  // two different packages. A record found for one must never answer for the
  // other: that is one trade item on two products, which is the thing B1 refuses.
  renderCard({ productByLineId: new Map([['t1', SCANNED_RECORD]]) });
  fireEvent.click(
    screen.getByRole('button', { name: 'Where Face Tissue came from' }),
  );
  expect(openProvenance().getAttribute('data-product-gtin')).toBe(
    SCANNED_RECORD.gtin,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close provenance' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Where GV Tissue 250 came from' }),
  );
  expect(openProvenance().getAttribute('data-product-gtin')).toBe('');
});

it('renders every row exactly as before when no records were supplied (D.8)', () => {
  // The records are an addition, never a condition: a receipt whose read failed
  // or which nobody has scanned shows the same list it always did.
  const { container } = renderCard();
  const rows = container.querySelectorAll('.receipt-line-items__row');
  expect(rows.length).toBeGreaterThan(0);
  fireEvent.click(
    screen.getByRole('button', { name: 'Where Whole Milk came from' }),
  );
  expect(openProvenance().getAttribute('data-product-gtin')).toBe('');
});

// ---------------------------------------------------------------------------
// Attaching a scan to a line (B.4; R17, B15, B1)
// ---------------------------------------------------------------------------

// The can whose UPC-A is `040822346139`, in the canonical 14-digit form a
// decoder reports it through (`toCanonicalGtin`). A different trade item's
// GTIN sits beside it for the contradiction case.
const CAN_GTIN = '00040822346139';
const OTHER_GTIN = '00078742031484';

function makeScan(
  over: Partial<ReceiptLineItemsScan> = {},
): ReceiptLineItemsScan {
  return {
    onScan: vi.fn(async () => [CAN_GTIN]),
    onResolved: vi.fn(),
    ...over,
  };
}

it('offers no scan affordance at all when the card was handed no scan wiring', () => {
  renderCard();
  expect(screen.queryByTestId('line-items-scan-toolbar')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Scan / })).toBeNull();
});

it('one scan resolves the whole collapsed duplicate group (R17, B15)', async () => {
  // avocados is two lines at $4.36 collapsed into one "2 x $4.36" row.
  const scan = makeScan();
  renderCard({ scan });
  fireEvent.click(screen.getByTestId('scan-item'));
  // A group with no member rows of its own is scanned from its head, and a
  // group that shows member rows is scanned from those, never from the head
  // (whose ids span every product the canonical collapsed).
  expect(
    screen.getByRole('button', { name: 'Scan MYSTERY ITEM' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Scan Avocados' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Scan avocados' }));
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(1));
  expect(scan.onResolved).toHaveBeenCalledWith(CAN_GTIN, ['a1', 'a2']);
  expect(scan.onScan).toHaveBeenCalledTimes(1);
  // The arming ends with the attachment, so the next row tap reads a line
  // rather than scanning it again.
  expect(screen.queryByTestId('scan-arm-note')).toBeNull();
});

it('does not fan a scan over a canonical group whose members differ (B1)', async () => {
  // "Face Tissue" $2.24 and "GV Tissue 250" $2.26 are ONE canonical group and
  // two trade items. Indicating one must resolve one.
  const scan = makeScan();
  renderCard({ scan });
  fireEvent.click(screen.getByTestId('scan-item'));
  fireEvent.click(screen.getByRole('button', { name: 'Scan Face Tissue' }));
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(1));
  expect(scan.onResolved).toHaveBeenCalledWith(CAN_GTIN, ['t1']);
});

it('attaches nothing when the barcode contradicts the code printed on the line (B1)', async () => {
  const scan = makeScan({ onScan: vi.fn(async () => [OTHER_GTIN]) });
  renderCard({
    lines: [
      line({
        id: 'w1',
        nm: 'Great Value Pinto Beans',
        prod: 'beans',
        tot: 108,
        upc: '040822346139',
        line: 1,
      }),
    ],
    mappedItemByLineId: new Map(),
    scan,
  });
  fireEvent.click(screen.getByTestId('scan-item'));
  fireEvent.click(
    screen.getByRole('button', { name: 'Scan Great Value Pinto Beans' }),
  );
  await waitFor(() =>
    expect(screen.getByTestId('scan-note').textContent).toContain(
      'not the code printed on this line',
    ),
  );
  expect(scan.onResolved).not.toHaveBeenCalled();
});

it('leaves the provenance view alone until a scan is armed, and restores it after', async () => {
  const scan = makeScan();
  renderCard({ scan });
  // Not armed: the row is still the provenance affordance (D.3, R18).
  fireEvent.click(
    screen.getByRole('button', { name: 'Where avocados came from' }),
  );
  expect(screen.getByTestId('provenance-modal').textContent).toBe('a1');
  fireEvent.click(screen.getByRole('button', { name: 'Close provenance' }));
  // Armed: the same row indicates the line for the scan instead.
  fireEvent.click(screen.getByTestId('scan-item'));
  expect(
    screen.queryByRole('button', { name: 'Where avocados came from' }),
  ).toBeNull();
  expect(screen.getByTestId('scan-arm-note').textContent).toContain(
    'Tap the line',
  );
  // Cancelling gives the rows back.
  fireEvent.click(screen.getByTestId('scan-item'));
  expect(
    screen.getByRole('button', { name: 'Where avocados came from' }),
  ).toBeTruthy();
});

it('never arms a scan in edit mode, where the rows carry controls', () => {
  const scan = makeScan();
  const { rerender } = renderCard({ scan });
  fireEvent.click(screen.getByTestId('scan-item'));
  expect(screen.getByTestId('scan-arm-note')).toBeTruthy();
  rerender(
    <ReceiptLineItemsCard
      lines={fixture}
      taxCents={null}
      cur="USD"
      country="US"
      mappedItemByLineId={mapped}
      scan={scan}
      edit={makeEdit()}
    />,
  );
  expect(screen.queryByTestId('line-items-scan-toolbar')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Scan / })).toBeNull();
});

it('attaches only the first barcode of a session that read several, and says so', async () => {
  const scan = makeScan({ onScan: vi.fn(async () => [CAN_GTIN, OTHER_GTIN]) });
  renderCard({ scan });
  fireEvent.click(screen.getByTestId('scan-item'));
  fireEvent.click(screen.getByRole('button', { name: 'Scan avocados' }));
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(1));
  expect(scan.onResolved).toHaveBeenCalledWith(CAN_GTIN, ['a1', 'a2']);
  expect(screen.getByTestId('scan-note').textContent).toContain(
    'Only the first barcode',
  );
});

// ---------------------------------------------------------------------------
// The read-mode thumbnail (D.2, R17)
// ---------------------------------------------------------------------------

// The two densities R17 names are the SAME row in the two modes: a read row has
// room for a leading picture beside the name, and an edit row (two inputs, a
// checkbox and a Map picker) does not.

it('gives every read-mode row a leading thumbnail, showing the photo the caller supplied (R17)', () => {
  // "MYSTERY ITEM" is the one fixture group whose head IS the row (no member
  // rows of its own), so it is the row a photo can belong to.
  const { container } = renderCard({
    photoUrlByLineId: new Map([['u1', 'blob:mystery-front.jpg']]),
  });

  // Every read-mode row - group heads AND member rows - carries the slot, so
  // the names all start at one left edge whether or not a photo exists.
  const rows = container.querySelectorAll(
    '.receipt-line-items__viewhead, .receipt-line-items__viewline',
  );
  expect(rows.length).toBeGreaterThan(1);
  expect(screen.getAllByTestId(/^line-thumb-/)).toHaveLength(rows.length);

  // And it LEADS: it is the first thing in the row's Product cell, before the
  // name.
  for (const row of rows) {
    const lead = row.querySelector('.receipt-line-items__lead');
    expect(lead).not.toBeNull();
    expect(lead!.firstElementChild!.getAttribute('data-testid')).toMatch(
      /^line-thumb-/,
    );
  }

  // The row that is one trade item shows the photo...
  const photo = screen.getByTestId('line-thumb-group-u1');
  expect(photo.tagName).toBe('IMG');
  expect(photo.getAttribute('src')).toBe('blob:mystery-front.jpg');
  // ...and a row with no photo of its own keeps an empty slot, not an image:
  // the outlined placeholder holding the default picture.
  const slot = screen.getByTestId('line-thumb-line-m1');
  expect(slot.tagName).not.toBe('IMG');
  expect(slot.className).toContain('receipt-line-items__thumb--empty');
  expect(slot.querySelector('ion-icon, span')).not.toBeNull();
  // A head standing for several printed lines is not one package, so it shows
  // no photo even where its members have one.
  expect(screen.getByTestId('line-thumb-group-t1').tagName).not.toBe('IMG');
});

it('gives an edit-mode row no thumbnail at all: its controls leave no room (R17)', () => {
  const { container } = renderCard({
    edit: makeEdit(),
    photoUrlByLineId: new Map([
      ['u1', 'blob:mystery-front.jpg'],
      ['m1', 'blob:milk-front.jpg'],
    ]),
  });
  // Not under another name either: an edit session renders no image at all.
  expect(screen.queryAllByTestId(/^line-thumb-/)).toHaveLength(0);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('.receipt-line-items__lead')).toBeNull();
});

// ---------------------------------------------------------------------------
// Where to start scanning (D.5; R16, strategy 6.6)
//
// The ranking is the server's (`rankScanHints`, unit-tested there). What the
// card owes is that the lines it names are MARKED, that the lines it does not
// name are marked and nothing else, and - the load-bearing half - that being
// unmarked takes nothing away from a row.
// ---------------------------------------------------------------------------

// MYSTERY ITEM (line 2) is a group whose head IS the row; Face Tissue (line 7)
// is a member row inside the facial-tissue group. Marking one of each is what
// proves the mark reaches both row shapes.
const HINTED = new Set([2, 7]);

// The mark is an ICON, so every assertion here goes through its test id and
// its accessible name rather than through row text: a glyph contributes no
// text content to the row it sits in.
const marked = (row: Element | null) =>
  row!.querySelector('[data-testid="scan-hint"]');

it('marks the lines a scan would pay for, and only those (D.5, R16)', () => {
  renderCard({ scanHintLineNos: HINTED });

  const marks = screen.getAllByTestId('scan-hint');
  expect(marks).toHaveLength(2);

  // The head-as-row case: the mark sits in the row for MYSTERY ITEM.
  expect(marked(screen.getByTestId('line-group-u1'))).not.toBeNull();

  // The member-row case: inside the tissue group it is Face Tissue's row that
  // carries it, not its sibling GV Tissue 250 and not the canonical head.
  const tissueRow = screen
    .getByText('Face Tissue')
    .closest('.receipt-line-items__viewline');
  expect(marked(tissueRow)).not.toBeNull();
  const sibling = screen
    .getByText('GV Tissue 250')
    .closest('.receipt-line-items__viewline');
  expect(marked(sibling)).toBeNull();

  // An unranked line (milk, line 3) carries nothing. Silence is not a claim
  // that its name is right; it is a line nothing fired on.
  expect(marked(screen.getByTestId('line-group-m1'))).toBeNull();

  // A glyph says nothing on its own: what it means has to reach a screen
  // reader by name and a pointer by tooltip, or the mark is decoration.
  expect(marks[0].getAttribute('aria-label')).toBe('Name not confirmed');
  expect(marks[0].getAttribute('title')).toContain('our best guess');
});

// Two of the server's signals - a costly line, and money that does not multiply
// out - fire on a line whose identity a person ALREADY established. Saying "we
// guessed this name" over a package the owner scanned is false, so a confirmed
// line is never marked however it ranked.
it('never marks a line whose identity is already confirmed (D.5, R4)', () => {
  // MYSTERY ITEM (line 2) is ranked, and both ways of confirming it suppress
  // the mark: the budget's remembered name for the line...
  const remembered = renderCard({
    scanHintLineNos: HINTED,
    lines: fixture.map((l) => (l.line === 2 ? { ...l, rem: true } : l)),
  });
  expect(marked(screen.getByTestId('line-group-u1'))).toBeNull();
  // ...and its sibling, still ranked and still unconfirmed, keeps its mark, so
  // this is the line's own state and not the whole list going quiet.
  expect(screen.getAllByTestId('scan-hint')).toHaveLength(1);
  remembered.unmount();

  // ...and a trade-item record standing behind it (what a scan writes).
  renderCard({
    scanHintLineNos: HINTED,
    productByLineId: new Map([['u1', TYPED_RECORD]]),
  });
  expect(marked(screen.getByTestId('line-group-u1'))).toBeNull();
  expect(screen.getAllByTestId('scan-hint')).toHaveLength(1);
});

it('shows nothing when the caller supplied no ranking (D.5)', () => {
  // The prop is absent until the read path hands it over; the card then renders
  // exactly as it did before, with no mark anywhere.
  renderCard();
  expect(screen.queryByTestId('scan-hint')).toBeNull();
});

it('guides effort without gating it: an UNMARKED row is still fully scannable (6.6)', async () => {
  // The rule this pins is the one a hint is most likely to erode later: a line
  // nothing fired on is not off limits, it is merely further down. avocados
  // (lines 5 and 6) is not in the hint set and must still take a scan.
  const scan = makeScan();
  renderCard({ scan, scanHintLineNos: HINTED });

  fireEvent.click(screen.getByTestId('scan-item'));
  const unmarked = screen.getByRole('button', { name: 'Scan avocados' });
  expect(marked(unmarked)).toBeNull();
  fireEvent.click(unmarked);
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(1));
  expect(scan.onResolved).toHaveBeenCalledWith(CAN_GTIN, ['a1', 'a2']);
});

it('reorders and hides nothing: the list is the same rows in the same order (6.6)', () => {
  const rowIds = (hints?: ReadonlySet<number>) => {
    const { container, unmount } = renderCard(
      hints ? { scanHintLineNos: hints } : {},
    );
    const ids = [...container.querySelectorAll('[data-testid^="line-group-"]')]
      .map((el) => el.getAttribute('data-testid'))
      .join(',');
    unmount();
    return ids;
  };
  // Mandatory alphabetical canonical order (D14b) is the card's, and a ranking
  // is not allowed to restate it: the hint arrives as a SET for exactly this
  // reason, so there is no order for the card to adopt even by accident.
  expect(rowIds(HINTED)).toBe(rowIds());
});

it('marks no row in edit mode: scanning is a read-mode act (D.5, B16)', () => {
  renderCard({ edit: makeEdit(), scanHintLineNos: HINTED });
  expect(screen.queryByTestId('scan-hint')).toBeNull();
});
