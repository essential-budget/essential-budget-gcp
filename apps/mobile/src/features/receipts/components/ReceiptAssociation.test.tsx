/**
 * Unit tests: ReceiptAssociation (association plan, slices 5b + 5c). Covers the
 * loading / error / empty branches, the needs-mapping single-map (maps a product
 * then refetches the split), the event-grouped cards (lines + fee + total + the
 * no-open-event label), the sticky footer (itemized total, the Q-c tracking note,
 * Confirm disabled-with-reason while unmapped), a successful Confirm, and (5c)
 * the per-card event re-target picker: opening it, re-targeting a card to a chosen
 * event and sending that override on Confirm, and a no-default bucket becoming
 * confirmable once the user picks an event. The picker dialog itself is unit
 * tested in ReceiptEventPickerDialog.test.tsx; here it is stubbed to its props.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';

const {
  mockUseAssoc,
  mockSetAlways,
  mockSetMany,
  mockSuggest,
  mockReload,
  mockConfirm,
  mockIsPremium,
} = vi.hoisted(() => ({
  mockUseAssoc: vi.fn(),
  mockSetAlways: vi.fn(),
  mockSetMany: vi.fn(),
  mockSuggest: vi.fn(),
  mockReload: vi.fn(),
  mockConfirm: vi.fn(),
  mockIsPremium: vi.fn(),
}));

vi.mock('../hooks/useReceiptAssociation', () => ({
  useReceiptAssociation: () => mockUseAssoc(),
}));
vi.mock('@/features/shopping/hooks/useProductMappings', () => ({
  useProductMappings: () => ({
    items: [
      { id: 'i-9', nm: 'Groceries', cat: 'c-exp' },
      { id: 'i-8', nm: 'Gifts', cat: 'c-exp' },
      { id: 'i-1', nm: 'Paycheck', cat: 'c-inc' }, // income -> excluded from "Map to"
    ],
    categories: [
      { id: 'c-exp', typ: 'E' },
      { id: 'c-inc', typ: 'I' },
    ],
    setAlways: mockSetAlways,
    setMany: mockSetMany,
    suggest: mockSuggest,
  }),
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: () => mockIsPremium() },
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({
    SubscribeToPremiumModal: ({ isOpen, onClose }: any) =>
      isOpen ? (
        <div data-testid="upgrade-modal">
          <button data-testid="upgrade-close" onClick={onClose}>
            close
          </button>
        </div>
      ) : null,
  }),
);
vi.mock('./ItemizeReceiptDialog', () => ({
  formatCents: (c: number) => `$${(c / 100).toFixed(2)}`,
}));
vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));
vi.mock('@ionic/react', () => ({
  IonSpinner: () => <div data-testid="spinner" />,
  IonButton: ({ children, disabled, onClick, ...rest }: any) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']} className={rest.className}>
      {children}
    </span>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonCheckbox: ({ checked, onIonChange, ...rest }: any) => (
    <input
      type="checkbox"
      aria-label={rest['aria-label']}
      checked={!!checked}
      onChange={() => onIonChange?.({})}
    />
  ),
  IonSelect: ({ children, onIonChange, ...rest }: any) => (
    <select
      aria-label={rest['aria-label']}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      <option value="" />
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
}));

// Stub the event picker to its props: render a button per candidate that fires
// onSelect, plus the resolved item / selected / default it was handed.
vi.mock('./ReceiptEventPickerDialog', () => ({
  default: ({
    isOpen,
    itemNm,
    candidates,
    selected,
    defaultEvent,
    onSelect,
    onClose,
  }: any) =>
    isOpen ? (
      <div data-testid="event-picker">
        <span data-testid="picker-item">{itemNm}</span>
        <span data-testid="picker-selected">
          {selected ? `${selected.schId}:${selected.pos}` : 'none'}
        </span>
        <span data-testid="picker-default">
          {defaultEvent ? `${defaultEvent.schId}:${defaultEvent.pos}` : 'none'}
        </span>
        {candidates.map((e: any) => (
          <button
            key={`${e.schId}:${e.pos}`}
            data-testid={`pick-${e.schId}-${e.pos}`}
            onClick={() => onSelect(e.schId, e.pos)}
          >
            {e.label}
          </button>
        ))}
        <button data-testid="picker-close" onClick={onClose}>
          close
        </button>
      </div>
    ) : null,
}));

import ReceiptAssociation from './ReceiptAssociation';

const juneEvent = {
  schId: 's-1',
  pos: 1,
  payOn: '2026-06-01',
  dueOn: '2026-06-01',
  label: 'June groceries',
};
const julyEvent = {
  schId: 's-1',
  pos: 2,
  payOn: '2026-07-01',
  dueOn: '2026-07-01',
  label: 'July groceries',
};

function setProposal(proposal: any) {
  mockUseAssoc.mockReturnValue({
    proposal,
    loading: false,
    error: null,
    reload: mockReload,
    confirm: mockConfirm,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSetAlways.mockResolvedValue(undefined);
  mockSetMany.mockResolvedValue(undefined);
  mockConfirm.mockResolvedValue(true);
  mockIsPremium.mockReturnValue(true); // premium by default; free tests override
  mockSuggest.mockResolvedValue({ ok: true, data: [], error: null });
});

it('shows a spinner during the first load', () => {
  mockUseAssoc.mockReturnValue({
    proposal: null,
    loading: true,
    error: null,
    reload: mockReload,
    confirm: mockConfirm,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.getByTestId('association-loading')).toBeTruthy();
});

it('shows an error with a Try again that reloads', () => {
  mockUseAssoc.mockReturnValue({
    proposal: null,
    loading: false,
    error: 'Could not load the itemized split',
    reload: mockReload,
    confirm: mockConfirm,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.getByTestId('association-error')).toBeTruthy();
  fireEvent.click(screen.getByText('Try again'));
  expect(mockReload).toHaveBeenCalled();
});

it('renders nothing for an un-itemized receipt (no products)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const { container } = render(
    <ReceiptAssociation budgetId="b-1" receiptId="r-1" />,
  );
  expect(
    container.querySelector('[data-testid="receipt-association"]'),
  ).toBeNull();
});

it('"Map to" lists only expense items, sorted A-Z, excluding income', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK 2%', prod: 'milk', taxonomyVer: 4, tot: 399 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const select = screen.getByLabelText('Map MILK 2%') as HTMLSelectElement;
  const labels = Array.from(select.querySelectorAll('option'))
    .map((o) => o.textContent)
    .filter(Boolean);
  // Income ("Paycheck") excluded; expense items sorted A-Z (Gifts before Groceries).
  expect(labels).toEqual(['Gifts', 'Groceries']);
});

it('lists unmapped products and maps one, then refetches the split', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK 2%', prod: 'milk', taxonomyVer: 4, tot: 399 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.getByTestId('needs-mapping').textContent).toContain(
    'Needs mapping (1)',
  );
  // Confirm is blocked with the unmapped reason.
  expect(
    screen.getByTestId('confirm-association').hasAttribute('disabled'),
  ).toBe(true);
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Map every product',
  );

  fireEvent.change(screen.getByLabelText('Map MILK 2%'), {
    target: { value: 'i-9' },
  });
  expect(mockSetAlways).toHaveBeenCalledWith('milk', 4, 'i-9');
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
});

it('renders an event-grouped card with lines, fee, total, and the missing-event label', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: false,
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
      {
        itemId: 'i-8',
        itemNm: 'Gifts',
        trk: true,
        event: null,
        events: [],
        lines: [
          { id: 'l-2', nm: 'CARD', prod: 'card', taxonomyVer: 4, tot: 500 },
        ],
        prodSub: 500,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 500,
      },
    ],
    needsMapping: [],
    totals: { attributed: 929 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const card = screen.getByTestId('bucket-i-9');
  expect(card.textContent).toContain('Groceries');
  expect(card.textContent).toContain('June groceries');
  expect(card.textContent).toContain('MILK');
  expect(card.textContent).toContain('Receipt taxes/fees');
  expect(screen.getByTestId('bucket-total-i-9').textContent).toBe('$4.29');
  // The bucket with no open event shows the explicit label.
  expect(screen.getByTestId('bucket-i-8').textContent).toContain(
    'No open event for this date',
  );
  // Footer running total + the missing-event reason (nothing unmapped here).
  expect(screen.getByTestId('attributed-total').textContent).toBe('$9.29');
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Pick an event',
  );
  // Tracking note lists only the untracked involved Item (Groceries, not Gifts).
  const note = screen.getByTestId('tracking-note').textContent ?? '';
  expect(note).toContain('Groceries');
  expect(note).not.toContain('Gifts');
});

it('confirms when fully mapped and shows the in-flight label', async () => {
  let resolveConfirm!: (v: boolean) => void;
  mockConfirm.mockReturnValue(
    new Promise<boolean>((res) => {
      resolveConfirm = res;
    }),
  );
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const btn = screen.getByTestId('confirm-association');
  expect(btn.hasAttribute('disabled')).toBe(false);
  // No blocking reason and no tracking note when fully mapped + already tracked.
  expect(screen.queryByTestId('confirm-reason')).toBeNull();
  expect(screen.queryByTestId('tracking-note')).toBeNull();

  await act(async () => {
    fireEvent.click(btn);
  });
  expect(mockConfirm).toHaveBeenCalled();
  expect(screen.getByTestId('confirm-association').textContent).toContain(
    'Confirming',
  );
  await act(async () => {
    resolveConfirm(true);
  });
  // One bucket = no split, so the button reads "Add to budget".
  await waitFor(() =>
    expect(screen.getByTestId('confirm-association').textContent).toContain(
      'Add to budget',
    ),
  );
});

it('labels the button "Confirm split" when the receipt fans out to multiple events', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
      {
        itemId: 'i-8',
        itemNm: 'Gifts',
        trk: true,
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-2', nm: 'CARD', prod: 'card', taxonomyVer: 4, tot: 200 },
        ],
        prodSub: 200,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 200,
      },
    ],
    needsMapping: [],
    totals: { attributed: 599 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.getByTestId('confirm-association').textContent).toContain(
    'Confirm split',
  );
});

it('shows a settled, disabled "Added to budget" for an already-posted receipt', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
    associated: true, // already posted -> settled state
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const btn = screen.getByTestId('confirm-association');
  expect(btn.textContent).toContain('Added to budget');
  expect(btn.hasAttribute('disabled')).toBe(true);
  expect(screen.getByTestId('settled-note').textContent).toContain(
    'in your budget',
  );
});

it('re-opens an already-posted split as "Update budget" when the user changes it, then settles back', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
    associated: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // Starts settled (already in the budget, nothing changed).
  expect(screen.getByTestId('confirm-association').textContent).toContain(
    'Added to budget',
  );

  // Re-target the card to July -> the change re-opens the button for a re-confirm.
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  fireEvent.click(screen.getByTestId('pick-s-1-2'));
  const btn = screen.getByTestId('confirm-association');
  expect(btn.textContent).toContain('Update budget');
  expect(btn.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByTestId('settled-note')).toBeNull();

  // Confirming sends the override and settles back to "Added to budget".
  await act(async () => {
    fireEvent.click(btn);
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 2 },
  ]);
  await waitFor(() =>
    expect(screen.getByTestId('confirm-association').textContent).toContain(
      'Added to budget',
    ),
  );
});

it('re-targets a card to a chosen event and sends the override on Confirm (5c)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);

  // The card shows its default event; open the picker from the card header.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'June groceries',
  );
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  // Picker is handed the bucket's item, default, and current selection.
  expect(screen.getByTestId('picker-item').textContent).toBe('Groceries');
  expect(screen.getByTestId('picker-default').textContent).toBe('s-1:1');
  expect(screen.getByTestId('picker-selected').textContent).toBe('s-1:1');

  // Pick the July event -> the picker closes and the card re-targets.
  fireEvent.click(screen.getByTestId('pick-s-1-2'));
  expect(screen.queryByTestId('event-picker')).toBeNull();
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'July groceries',
  );

  // Confirm carries the chosen override.
  await act(async () => {
    fireEvent.click(screen.getByTestId('confirm-association'));
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 2 },
  ]);
});

it('closing the picker without choosing leaves the card on its default (5c)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  expect(screen.getByTestId('event-picker')).toBeTruthy();
  fireEvent.click(screen.getByTestId('picker-close'));
  expect(screen.queryByTestId('event-picker')).toBeNull();
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'June groceries',
  );
});

it('pre-selects the target event on the owning bucket and confirms toward it (slice 8 / D5)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent, // date-derived default is June...
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  // ...but the scan came from the July event, so that is pre-targeted.
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      targetEvent={{ schId: 's-1', pos: 2 }}
    />,
  );
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'July groceries',
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('confirm-association'));
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 2 },
  ]);
});

it('makes a no-default bucket confirmable when the target fills it (slice 8)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: null, // no date-matched event
        events: [julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: false, // server default has no event -> server says not confirmable
  });
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      targetEvent={{ schId: 's-1', pos: 2 }}
    />,
  );
  // The pre-target fills the bucket, so the card shows it and Confirm enables.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'July groceries',
  );
  expect(
    screen.getByTestId('confirm-association').hasAttribute('disabled'),
  ).toBe(false);
  expect(screen.queryByTestId('confirm-reason')).toBeNull();
});

it('leaves a bucket on its default when the target is not one of its events (slice 8)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 30 },
        amt: 429,
      },
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  // The target belongs to a DIFFERENT item's schedule, not in this bucket's events.
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      targetEvent={{ schId: 's-other', pos: 9 }}
    />,
  );
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'June groceries',
  );
});

function twoUnmapped() {
  return {
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK 2%', prod: 'milk', taxonomyVer: 4, tot: 399 },
      { id: 'l-2', nm: 'EGGS', prod: 'eggs', taxonomyVer: 4, tot: 250 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  };
}

it('bulk multi-select: select-all reveals a Map-N bar, Clear hides it (slice 6)', () => {
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // No bulk bar until something is selected.
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
  // Select all -> the bar appears showing the selected count.
  fireEvent.click(screen.getByTestId('needs-select-all'));
  expect(screen.getByTestId('bulk-map-bar')).toBeTruthy();
  expect(screen.getByLabelText('Map 2 selected products')).toBeTruthy();
  expect(screen.getByTestId('needs-select-all').textContent).toContain('Clear');
  // Clear -> the selection drops and the bar is gone.
  fireEvent.click(screen.getByTestId('needs-select-all'));
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
  expect(screen.getByTestId('needs-select-all').textContent).toContain(
    'Select all',
  );
});

it('bulk multi-select: maps every checked product to one Item, then refetches (slice 6)', async () => {
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // Check each product individually; the running count tracks the selection.
  fireEvent.click(screen.getByLabelText('Select MILK 2%'));
  expect(screen.getByLabelText('Map 1 selected products')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Select EGGS'));
  const bulk = screen.getByLabelText('Map 2 selected products');

  // Pick Groceries in the bulk bar -> both selected products map in one call.
  fireEvent.change(bulk, { target: { value: 'i-9' } });
  expect(mockSetMany).toHaveBeenCalledWith([
    { prod: 'milk', taxonomyVer: 4, itemId: 'i-9', src: 'M' },
    { prod: 'eggs', taxonomyVer: 4, itemId: 'i-9', src: 'M' },
  ]);
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
  // Selection is cleared after the bulk map -> the bar is gone.
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
});

it('bulk multi-select: a single unmapped product shows no select-all control (slice 6)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK 2%', prod: 'milk', taxonomyVer: 4, tot: 399 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.queryByTestId('needs-select-all')).toBeNull();
  // But the lone product can still be checked, which opens the bulk bar.
  fireEvent.click(screen.getByLabelText('Select MILK 2%'));
  expect(screen.getByLabelText('Map 1 selected products')).toBeTruthy();
});

it('premium AI accept-all: suggests for unmapped products, saves only confident matches (src A), then refetches (slice 7)', async () => {
  mockSuggest.mockResolvedValue({
    ok: true,
    error: null,
    data: [
      { prod: 'milk', itemId: 'i-9', confidence: 0.92 },
      // eggs comes back null (model unsure) -> excluded from the bulk save.
      { prod: 'eggs', itemId: null, confidence: 0.1 },
    ],
  });
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);

  // The banner shows for premium with no upsell note.
  expect(screen.getByTestId('ai-suggest-banner')).toBeTruthy();
  expect(screen.queryByTestId('ai-premium-note')).toBeNull();

  await act(async () => {
    fireEvent.click(screen.getByTestId('ai-suggest'));
  });
  // Suggest is asked about both unmapped products (canonical + display name).
  expect(mockSuggest).toHaveBeenCalledWith([
    { prod: 'milk', nm: 'MILK 2%' },
    { prod: 'eggs', nm: 'EGGS' },
  ]);
  // Only the confident (non-null) suggestion is persisted, tagged src 'A'.
  expect(mockSetMany).toHaveBeenCalledWith([
    { prod: 'milk', taxonomyVer: 4, itemId: 'i-9', src: 'A' },
  ]);
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
  expect(screen.queryByTestId('upgrade-modal')).toBeNull();
});

it('premium AI accept-all: no confident matches -> no bulk save, no refetch (slice 7)', async () => {
  mockSuggest.mockResolvedValue({
    ok: true,
    error: null,
    data: [
      { prod: 'milk', itemId: null, confidence: 0.2 },
      { prod: 'eggs', itemId: null, confidence: 0.1 },
    ],
  });
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('ai-suggest'));
  });
  expect(mockSuggest).toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();
  expect(mockReload).not.toHaveBeenCalled();
});

it('premium AI accept-all: a suggest failure maps nothing (slice 7)', async () => {
  mockSuggest.mockResolvedValue({
    ok: false,
    data: null,
    error: new Error('rate limited'),
  });
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('ai-suggest'));
  });
  expect(mockSuggest).toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();
});

it('free user: tapping "Suggest with AI" opens the upgrade paywall and never calls AI (slice 7)', async () => {
  mockIsPremium.mockReturnValue(false);
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // Free sees the upsell note alongside the banner.
  expect(screen.getByTestId('ai-premium-note')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByTestId('ai-suggest'));
  });
  expect(screen.getByTestId('upgrade-modal')).toBeTruthy();
  expect(mockSuggest).not.toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();

  // Closing the paywall dismisses it.
  fireEvent.click(screen.getByTestId('upgrade-close'));
  expect(screen.queryByTestId('upgrade-modal')).toBeNull();
});

it('lets a bucket with no default event become confirmable via the picker (5c)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: null,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [],
    // Server canConfirm is override-unaware; the component recomputes it.
    canConfirm: false,
    totals: { attributed: 399 },
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);

  // Blocked: no event yet, with the pick-an-event reason.
  expect(
    screen.getByTestId('confirm-association').hasAttribute('disabled'),
  ).toBe(true);
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Pick an event',
  );

  // Open the picker (no default -> opens to all candidates) and choose June.
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  expect(screen.getByTestId('picker-default').textContent).toBe('none');
  fireEvent.click(screen.getByTestId('pick-s-1-1'));

  // The bucket now has an event -> Confirm is enabled and sends the override.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'June groceries',
  );
  expect(
    screen.getByTestId('confirm-association').hasAttribute('disabled'),
  ).toBe(false);
  await act(async () => {
    fireEvent.click(screen.getByTestId('confirm-association'));
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 1 },
  ]);
});
