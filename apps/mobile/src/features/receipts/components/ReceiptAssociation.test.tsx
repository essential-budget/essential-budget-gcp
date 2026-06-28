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
  mockPresentInfo,
  mockPresentSuccess,
} = vi.hoisted(() => ({
  mockUseAssoc: vi.fn(),
  mockSetAlways: vi.fn(),
  mockSetMany: vi.fn(),
  mockSuggest: vi.fn(),
  mockReload: vi.fn(),
  mockConfirm: vi.fn(),
  mockIsPremium: vi.fn(),
  mockPresentInfo: vi.fn(),
  mockPresentSuccess: vi.fn(),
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
vi.mock('@/core/components/AiPigLoader', () => ({
  default: ({ message, testId }: any) => (
    <div data-testid={testId}>{message}</div>
  ),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentInfo: mockPresentInfo,
    presentSuccess: mockPresentSuccess,
  }),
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
      data-testid={rest['data-testid']}
      checked={!!checked}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
  IonSelect: ({ children, onIonChange, ...rest }: any) => (
    <select
      aria-label={rest['aria-label']}
      data-testid={rest['data-testid']}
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

import ReceiptAssociation, {
  type ReceiptAssociationHandle,
  type AssociationCommitState,
} from './ReceiptAssociation';

// The confirm button moved to the host page's toolbar Save; the component now
// exposes commit() via a ref and reports its commit-readiness via onStateChange.
// This helper captures both so the confirm-flow tests can drive + assert them.
function renderWithHandle(
  props: { targetEvent?: { schId: string; pos: number } } = {},
) {
  const ref = React.createRef<ReceiptAssociationHandle>();
  let state: AssociationCommitState | undefined;
  render(
    <ReceiptAssociation
      ref={ref}
      budgetId="b-1"
      receiptId="r-1"
      onStateChange={(s) => {
        state = s;
      }}
      {...props}
    />,
  );
  return { ref, getState: () => state };
}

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
  mockSetMany.mockResolvedValue({
    ok: true,
    error: null,
    data: { mappings: [], skipped: [] },
  });
  mockConfirm.mockResolvedValue(true);
  mockIsPremium.mockReturnValue(true); // premium by default; free tests override
  mockSuggest.mockResolvedValue({ ok: true, data: [], error: null });
});

it('renders nothing during the first load (the host page shows the spinner)', () => {
  mockUseAssoc.mockReturnValue({
    proposal: null,
    loading: true,
    error: null,
    reload: mockReload,
    confirm: mockConfirm,
  });
  const { container } = render(
    <ReceiptAssociation budgetId="b-1" receiptId="r-1" />,
  );
  expect(container.firstChild).toBeNull();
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
    'Transaction mapping',
  );
  // No confirm button lives here now; the split reports as not-yet-committable
  // and shows the unmapped reason (the page's toolbar Save reads this).
  expect(screen.queryByTestId('confirm-association')).toBeNull();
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
  // The tracking note sits on the untracked Item's own card (Groceries i-9),
  // never on the tracked one (Gifts i-8), and is gone from the footer.
  expect(screen.getByTestId('track-note-i-9')).toBeTruthy();
  expect(screen.queryByTestId('track-note-i-8')).toBeNull();
  expect(screen.queryByTestId('tracking-note')).toBeNull();
});

it('re-maps a bucket product to a different budget item', async () => {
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
    ],
    needsMapping: [],
    totals: { attributed: 429 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // The mapped MILK line offers a "Move to..." select that excludes its current
  // item (Groceries) and re-maps it to another (Gifts), then refetches the split.
  fireEvent.change(screen.getByLabelText('Move MILK to a different item'), {
    target: { value: 'i-8' },
  });
  expect(mockSetAlways).toHaveBeenCalledWith('milk', 4, 'i-8');
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
});

it('orders products alphabetically in the needs-mapping list and the cards', () => {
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
          {
            id: 'l-3',
            nm: 'Zucchini',
            prod: 'zucchini',
            taxonomyVer: 4,
            tot: 300,
          },
          { id: 'l-1', nm: 'Apple', prod: 'apple', taxonomyVer: 4, tot: 100 },
          { id: 'l-2', nm: 'Mango', prod: 'mango', taxonomyVer: 4, tot: 200 },
        ],
        prodSub: 600,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 600,
      },
    ],
    needsMapping: [
      { id: 'n-3', nm: 'Yogurt', prod: 'yogurt', taxonomyVer: 4, tot: 300 },
      { id: 'n-1', nm: 'Bread', prod: 'bread', taxonomyVer: 4, tot: 100 },
      { id: 'n-2', nm: 'Eggs', prod: 'eggs', taxonomyVer: 4, tot: 200 },
    ],
    totals: { attributed: 600 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // Needs-mapping checklist is alphabetical regardless of receipt order.
  const checks = screen
    .getAllByLabelText(/^Select /)
    .map((el) => el.getAttribute('aria-label'))
    .filter((l) => l !== 'Select all products');
  expect(checks).toEqual(['Select Bread', 'Select Eggs', 'Select Yogurt']);
  // The card's mapped lines are alphabetical too.
  const card = screen.getByTestId('bucket-i-9').textContent ?? '';
  expect(card.indexOf('Apple')).toBeLessThan(card.indexOf('Mango'));
  expect(card.indexOf('Mango')).toBeLessThan(card.indexOf('Zucchini'));
});

it('reports a fully-mapped split as committable, and commit() posts it', async () => {
  mockConfirm.mockResolvedValue(true);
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
  const { ref, getState } = renderWithHandle();
  // No confirm button here; the split is ready and free of blocking notes.
  expect(screen.queryByTestId('confirm-association')).toBeNull();
  expect(screen.queryByTestId('confirm-reason')).toBeNull();
  expect(screen.queryByTestId('track-note-i-9')).toBeNull();
  expect(getState()?.canCommit).toBe(true);
  expect(getState()?.unmappedCount).toBe(0);

  let posted: boolean | undefined;
  await act(async () => {
    posted = await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalled();
  expect(posted).toBe(true);
});

it('reports a multi-bucket split as committable (fanned out to multiple events)', () => {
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
  const { getState } = renderWithHandle();
  expect(getState()?.itemized).toBe(true);
  expect(getState()?.canCommit).toBe(true);
  expect(getState()?.unmappedCount).toBe(0);
});

it('reports a settled split (already posted, unchanged) as not committable', () => {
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
  const { getState } = renderWithHandle();
  expect(screen.queryByTestId('confirm-association')).toBeNull();
  expect(getState()?.canCommit).toBe(false);
  expect(getState()?.dirty).toBe(false);
  expect(screen.getByTestId('settled-note').textContent).toContain(
    'in your budget',
  );
});

it('re-opens a posted split for re-commit when the user changes it, then settles back', async () => {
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
  const { ref, getState } = renderWithHandle();
  // Starts settled (already in the budget, nothing changed).
  expect(getState()?.canCommit).toBe(false);
  expect(screen.getByTestId('settled-note')).toBeTruthy();

  // Re-target the card to July -> the change re-opens it for a re-commit.
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  fireEvent.click(screen.getByTestId('pick-s-1-2'));
  expect(getState()?.dirty).toBe(true);
  expect(getState()?.canCommit).toBe(true);
  expect(screen.queryByTestId('settled-note')).toBeNull();

  // Committing sends the override and settles back to a posted state.
  await act(async () => {
    await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 2 },
  ]);
  await waitFor(() => expect(getState()?.canCommit).toBe(false));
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
  const { ref } = renderWithHandle();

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

  // Commit carries the chosen override.
  await act(async () => {
    await ref.current!.commit();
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
  const { ref } = renderWithHandle({ targetEvent: { schId: 's-1', pos: 2 } });
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'July groceries',
  );
  await act(async () => {
    await ref.current!.commit();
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
  const { getState } = renderWithHandle({
    targetEvent: { schId: 's-1', pos: 2 },
  });
  // The pre-target fills the bucket, so the card shows it and the split commits.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'July groceries',
  );
  expect(getState()?.canCommit).toBe(true);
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

it('bulk multi-select: the master checkbox selects all, then clears (slice 6)', () => {
  setProposal(twoUnmapped());
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // No bulk bar until something is selected.
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
  const master = screen.getByTestId('select-all-checkbox');
  // Check the master -> all selected, the Map-N bar appears.
  fireEvent.click(master);
  expect(screen.getByTestId('bulk-map-bar')).toBeTruthy();
  expect(screen.getByLabelText('Map 2 selected products')).toBeTruthy();
  // Uncheck the master -> the selection drops and the bar is gone.
  fireEvent.click(master);
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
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

it('bulk multi-select: the master checkbox shows even for a single product (not hidden)', () => {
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
  expect(screen.getByTestId('select-all-checkbox')).toBeTruthy();
  // The lone product can still be checked, which opens the bulk bar.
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

  // The Suggest button shows for premium with no upsell note.
  expect(screen.getByTestId('ai-suggest')).toBeTruthy();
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
  // One of the two products mapped -> a success toast that points the user at
  // the remaining row (so the action never appears to do nothing).
  expect(mockPresentSuccess).toHaveBeenCalledWith(
    'Mapped 1 of 2 with AI. Map the rest from the list.',
  );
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
  // Nothing mapped, but the user is told why (this is the "it just does nothing"
  // case) and pointed at the manual pickers.
  expect(mockPresentInfo).toHaveBeenCalledWith(
    "AI couldn't confidently match these. Map them from the list.",
  );
  expect(mockPresentSuccess).not.toHaveBeenCalled();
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
  const { ref, getState } = renderWithHandle();

  // Blocked: no event yet, with the pick-an-event reason.
  expect(getState()?.canCommit).toBe(false);
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Pick an event',
  );

  // Open the picker (no default -> opens to all candidates) and choose June.
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  expect(screen.getByTestId('picker-default').textContent).toBe('none');
  fireEvent.click(screen.getByTestId('pick-s-1-1'));

  // The bucket now has an event -> the split is committable and sends the override.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    'June groceries',
  );
  expect(getState()?.canCommit).toBe(true);
  await act(async () => {
    await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { itemId: 'i-9', schId: 's-1', pos: 1 },
  ]);
});

// ---------------------------------------------------------------------------
// Collapse duplicate lines (same product + same price) into one row carrying a
// quantity, both in the event card and the needs-mapping checklist.
// ---------------------------------------------------------------------------

function withDuplicates(lines: any[]) {
  return [
    {
      id: 'a1',
      nm: 'Organic Avocado',
      prod: 'avocado',
      taxonomyVer: 4,
      tot: 436,
    },
    {
      id: 'a2',
      nm: 'Organic Avocado',
      prod: 'avocado',
      taxonomyVer: 4,
      tot: 436,
    },
    {
      id: 'c1',
      nm: 'Organic Carrots',
      prod: 'carrots',
      taxonomyVer: 4,
      tot: 262,
    },
    ...lines,
  ];
}

it('collapses duplicate card lines into one row with a quantity and the summed total', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        itemId: 'i-9',
        itemNm: 'Groceries',
        trk: true,
        event: juneEvent,
        events: [juneEvent],
        lines: withDuplicates([]),
        prodSub: 1134,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 1134,
      },
    ],
    needsMapping: [],
    totals: { attributed: 1134 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const text = screen.getByTestId('bucket-i-9').textContent ?? '';
  // The two identical avocado lines collapse to ONE row...
  expect((text.match(/Organic Avocado/g) ?? []).length).toBe(1);
  // ...annotated with "qty x unit price" and showing the combined total.
  expect(text).toContain('2 × $4.36');
  expect(text).toContain('$8.72');
  // A non-duplicated line stays a plain single row (no quantity annotation).
  expect(text).toContain('Organic Carrots');
  expect(text).not.toContain('1 × ');
  // Collapsing is display-only: the card total is unchanged.
  expect(screen.getByTestId('bucket-total-i-9').textContent).toBe('$11.34');
});

it('collapses duplicate products in the needs-mapping checklist and maps the group once', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: withDuplicates([]),
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // One checklist row per product, not per copy: 2 checkboxes for 3 lines.
  const checks = screen
    .getAllByLabelText(/^Select /)
    .map((el) => el.getAttribute('aria-label'))
    .filter((l) => l !== 'Select all products');
  expect(checks).toEqual(['Select Organic Avocado', 'Select Organic Carrots']);
  // Mapping the collapsed avocado row sets that product's rule a single time.
  fireEvent.change(screen.getByLabelText('Map Organic Avocado'), {
    target: { value: 'i-9' },
  });
  expect(mockSetAlways).toHaveBeenCalledWith('avocado', 4, 'i-9');
  expect(mockSetAlways).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
});

it('counts and bulk-maps collapsed duplicates by group, deduping the product rule', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: withDuplicates([]),
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // Select-all then the count reflects DISTINCT rows (2 groups), not 3 copies.
  fireEvent.click(screen.getByTestId('select-all-checkbox'));
  expect(screen.getByLabelText('Map 2 selected products')).toBeTruthy();
  // Bulk map both groups -> one rule per product (the avocado copies dedupe).
  fireEvent.change(screen.getByTestId('bulk-map-bar'), {
    target: { value: 'i-9' },
  });
  expect(mockSetMany).toHaveBeenCalledWith([
    { prod: 'avocado', taxonomyVer: 4, itemId: 'i-9', src: 'M' },
    { prod: 'carrots', taxonomyVer: 4, itemId: 'i-9', src: 'M' },
  ]);
  await waitFor(() => expect(mockReload).toHaveBeenCalled());
});

it('toggling one collapsed duplicate row selects all of its copies together', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      {
        id: 'a1',
        nm: 'Organic Avocado',
        prod: 'avocado',
        taxonomyVer: 4,
        tot: 436,
      },
      {
        id: 'a2',
        nm: 'Organic Avocado',
        prod: 'avocado',
        taxonomyVer: 4,
        tot: 436,
      },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  // One click on the single avocado row stands for both copies: the bulk bar
  // counts it as one selected group AND the master checkbox reads fully selected
  // (which is only true when BOTH underlying copies are in the selection).
  fireEvent.click(screen.getByLabelText('Select Organic Avocado'));
  expect(screen.getByLabelText('Map 1 selected products')).toBeTruthy();
  expect(
    (screen.getByTestId('select-all-checkbox') as HTMLInputElement).checked,
  ).toBe(true);
});
