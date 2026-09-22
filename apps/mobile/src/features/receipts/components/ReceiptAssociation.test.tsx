/**
 * Unit tests: ReceiptAssociation (association plan, slices 5b + 5c). Covers the
 * loading / error / empty branches, the needs-mapping single-map (maps a product
 * then refetches the split), the event-grouped cards (lines + fee + total + the
 * no-open-event label), the "Added to Budget" total line (itemized total,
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
import { DateUtils } from '@my-eb-app/shared';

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
  flowEventsHolder,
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
  flowEventsHolder: { current: [] as Array<Record<string, unknown>> },
}));

vi.mock('../hooks/useReceiptAssociation', () => ({
  useReceiptAssociation: () => mockUseAssoc(),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {
      flowEvents$: {
        subscribe: (fn: (events: unknown[]) => void) => {
          fn(flowEventsHolder.current);
          return { unsubscribe: () => {} };
        },
      },
    },
  }),
}));
vi.mock('@/features/shopping/hooks/useProductMappings', () => ({
  useProductMappings: () => ({
    flows: [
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
vi.mock('../utils/receiptMoney', () => ({
  formatCents: (c: number) => `$${(c / 100).toFixed(2)}`,
  centsToDollars: (c: number) => (c / 100).toFixed(2),
  dollarsToCents: (v: string) =>
    Math.abs(Math.round(parseFloat(v || '0') * 100)),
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
  IonSpinner: (p: any) => <div data-testid={p['data-testid'] ?? 'spinner'} />,
  // Forwards the test id and the accessible name: some icons here ARE the
  // mark (the "our guess" glyph on a line row), not decoration.
  IonIcon: (p: any) => (
    <span
      className={p.className}
      data-testid={p['data-testid']}
      aria-label={p['aria-label']}
      aria-hidden={p['aria-label'] ? undefined : 'true'}
    />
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
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']} className={rest.className}>
      {children}
    </span>
  ),
  IonText: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  // The two the item details dialog reaches through StandardModalLayout. Nothing
  // else in this column renders a modal (the event picker is stubbed above), so
  // these are additive: no existing test's tree changes shape.
  IonModal: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      value={p.value ?? ''}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonCheckbox: ({ checked, onIonChange, ...rest }: any) => (
    <input
      type="checkbox"
      aria-label={rest['aria-label']}
      data-testid={rest['data-testid']}
      checked={!!checked}
      disabled={rest.disabled}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
  IonSelect: ({ children, onIonChange, ...rest }: any) => (
    <select
      aria-label={rest['aria-label']}
      data-testid={rest['data-testid']}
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

// Stub the event picker to its props: render a button per candidate that fires
// onSelect, plus the resolved item / selected / default it was handed.
vi.mock('./ReceiptEventPickerDialog', () => ({
  default: ({
    isOpen,
    flowNm,
    candidates,
    selected,
    defaultEvent,
    onSelect,
    onClose,
  }: any) =>
    isOpen ? (
      <div data-testid="event-picker">
        <span data-testid="picker-item">{flowNm}</span>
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
      lineItems={proposalLineItems()}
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
// The card head shows a chosen event by its DUE DATE (the label repeats the item
// name), so these are what the June/July fixtures render to in a bucket head.
const juneEventDate = DateUtils.formatDate(
  DateUtils.toDateAtNoon('2026-06-01'),
);
const julyEventDate = DateUtils.formatDate(
  DateUtils.toDateAtNoon('2026-07-01'),
);

// A receipt DETAIL line (what the page lifts out of the review body) for the
// unified line-items card; the proposal's ProposedLine rows only carry the
// mapping fields, so the card joins the two by line id.
function detailLine(
  over: Record<string, unknown> & { id: string; tot: number },
) {
  return {
    rcptId: 'r-1',
    bgt: 'b-1',
    cre: '2026-07-01T00:00:00.000Z',
    line: 1,
    raw: 'RAW',
    disc: false,
    ded: false,
    taxonomyVer: 4,
    ...over,
  };
}

function lineItemsView(lines: ReturnType<typeof detailLine>[]) {
  return { lines, taxCents: null, cur: 'USD', country: 'US' } as any;
}

// The mapping controls now live in the unified card, which renders from the
// lifted `lineItems`. This mirrors the page: every product the proposal knows
// about (mapped bucket lines + unmapped needs-mapping lines) is a detail line
// the card renders, so the card carries the per-product Map picker + AI
// controls the association wires into it (mapping is per canonical product;
// there is no bulk multi-select).
let currentProposal: any = null;
function proposalLineItems() {
  const lines: ReturnType<typeof detailLine>[] = [];
  for (const b of currentProposal?.buckets ?? []) {
    for (const l of b.lines) lines.push(detailLine({ ...l }));
  }
  for (const l of currentProposal?.needsMapping ?? []) {
    lines.push(detailLine({ ...l }));
  }
  return lineItemsView(lines);
}

function setProposal(proposal: any) {
  currentProposal = proposal;
  mockUseAssoc.mockReturnValue({
    proposal,
    loading: false,
    error: null,
    reload: mockReload,
    confirm: mockConfirm,
  });
}

// Render with the card's line items derived from the current proposal (the
// page-equivalent wiring), so the card renders its edit controls.
function renderAssoc(props: Record<string, any> = {}) {
  return render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      lineItems={proposalLineItems()}
      {...props}
    />,
  );
}

// Bucket cards render collapsed by default (head + total only). Click every
// bucket's chevron toggle to reveal the line detail (Move pickers, member rows,
// fee) a test needs to read or act on.
function expandAllBuckets() {
  screen
    .queryAllByTestId(/^bucket-toggle-/)
    .forEach((toggle) => fireEvent.click(toggle));
}

beforeEach(() => {
  vi.clearAllMocks();
  flowEventsHolder.current = [];
  // The mapping mutations resolve through the request seam's ApiResult shape
  // (never rejecting); the component gates dirty/reload on `ok`.
  mockSetAlways.mockResolvedValue({ ok: true, error: null, data: {} });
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

it('renders the unified line-items card (and no footer) when only lines exist', () => {
  // Every line unclear/reduction -> the proposal is empty, but the receipt
  // HAS lines: the card must still render them (the pre-C1 left list is
  // gone, so hiding the whole column would lose the only line-items surface).
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={lineItemsView([
        detailLine({ id: 'x-1', raw: 'MYSTERY', tot: 199 }),
      ])}
    />,
  );
  expect(screen.getByTestId('receipt-line-items-card')).toBeTruthy();
  expect(screen.getByText('MYSTERY')).toBeTruthy();
  // No itemizable split -> no "Added to Budget" footer to speak for it.
  expect(screen.queryByTestId('association-footer')).toBeNull();
});

it('joins the proposal mapping into the card: mapped chips carry the bucket item name', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [
      { id: 'n-1', nm: 'EGGS', prod: 'eggs', taxonomyVer: 4, tot: 250 },
    ],
    totals: { attributed: 399 },
    canConfirm: false,
  });
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={lineItemsView([
        detailLine({ id: 'l-1', nm: 'MILK', prod: 'milk', tot: 399 }),
        detailLine({ id: 'n-1', nm: 'EGGS', prod: 'eggs', tot: 250 }),
      ])}
    />,
  );
  // View mode: the card leads the column with every product - the mapped one
  // keeps its row (D15) with the bucket's item name on the chip, the unmapped
  // one keeps its row too (D15) but shows no badge.
  expect(screen.getByTestId('chip-mapped-l-1').textContent).toBe('→ Groceries');
  expect(screen.getByTestId('line-group-n-1')).toBeTruthy();
  expect(screen.queryByTestId('chip-unmapped-n-1')).toBeNull();
});

it('forwards a card line edit (Deductible) to onEditLine (DF3)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const onEditLine = vi.fn();
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      lineItems={proposalLineItems()}
      onEditLine={onEditLine}
    />,
  );
  // The card's per-line Deductible checkbox rides the page's onEditLine down
  // to the review body's line draft.
  fireEvent.click(screen.getByLabelText('Deductible line 1'));
  expect(onEditLine).toHaveBeenCalledWith('l-1', { ded: true });
});

it('"Map to" lists expense flows A-Z, income excluded', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      { id: 'l-1', nm: 'MILK 2%', prod: 'milk', taxonomyVer: 4, tot: 399 },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  renderAssoc();
  const select = screen.getByLabelText('Map milk') as HTMLSelectElement;
  const options = Array.from(select.querySelectorAll('option')).filter(
    (o) => o.textContent,
  );
  // Income ("Paycheck") excluded. Tracking retired: one plain A-Z list,
  // no group headers, every option selectable.
  expect(options.map((o) => o.textContent)).toEqual(['Gifts', 'Groceries']);
  expect(options.every((o) => !o.disabled)).toBe(true);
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
  renderAssoc();
  // The mapping controls live INSIDE the unified card now - there is NO
  // separate "Transaction mapping" card.
  expect(screen.queryByTestId('needs-mapping')).toBeNull();
  expect(screen.queryByText('Transaction mapping')).toBeNull();
  // No confirm button lives here now; the split reports as not-yet-committable
  // and shows the unmapped reason (the page's toolbar Save reads this).
  expect(screen.queryByTestId('confirm-association')).toBeNull();
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Map every product',
  );

  fireEvent.change(screen.getByLabelText('Map milk'), {
    target: { value: 'i-9' },
  });
  // The pick is a DRAFT: the preview refetches with it overlaid, and nothing
  // persists until the page's Save.
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'milk', taxonomyVer: 4, flowId: 'i-9', src: 'M' },
    ]),
  );
  expect(mockSetAlways).not.toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();
});

it('renders an event-grouped card with lines, fee, total, and the missing-event label', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
        flowId: 'i-8',
        flowNm: 'Gifts',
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
  expandAllBuckets();
  const card = screen.getByTestId('bucket-i-9');
  expect(card.textContent).toContain('Groceries');
  expect(card.textContent).toContain(juneEventDate);
  expect(card.textContent).toContain('MILK');
  expect(card.textContent).toContain('Receipt taxes/fees');
  expect(screen.getByTestId('bucket-total-i-9').textContent).toBe('$4.29');
  // Cards sort A-Z by item name (Gifts before Groceries), not in the server's
  // first-mapped order (which put Groceries first in this fixture).
  expect(
    screen.getByTestId('bucket-i-8').compareDocumentPosition(card) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // The bucket whose item has no open events at all names that state.
  expect(screen.getByTestId('bucket-i-8').textContent).toContain(
    'No open events for this flow',
  );
  // Footer running total + the missing-event reason (nothing unmapped here).
  expect(screen.getByTestId('attributed-total').textContent).toBe('$9.29');
  expect(screen.getByTestId('confirm-reason').textContent).toContain(
    'Pick an event',
  );
  // Tracking retired: no card carries a turn-tracking-on note.
  expect(screen.queryByTestId('track-note-i-9')).toBeNull();
  expect(screen.queryByTestId('track-note-i-8')).toBeNull();
  expect(screen.queryByTestId('tracking-note')).toBeNull();
});

it('renders bucket cards collapsed by default; the chevron toggles the line detail', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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

  // Collapsed by default: the head + total read as a summary, but the line
  // detail (member rows, the Move picker, the fee) stays hidden until the
  // card is opened.
  const toggle = screen.getByTestId('bucket-toggle-i-9');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByTestId('bucket-total-i-9').textContent).toBe('$4.29');
  expect(screen.getByTestId('bucket-i-9').textContent).not.toContain('MILK');
  expect(screen.queryByLabelText('Move milk to a different flow')).toBeNull();
  expect(screen.queryByTestId('track-note-i-9')).toBeNull();

  // The chevron opens it: the line detail appears and aria-expanded flips. The
  // re-map picker is labeled "Move" (not "Move to...").
  fireEvent.click(toggle);
  expect(
    screen.getByTestId('bucket-toggle-i-9').getAttribute('aria-expanded'),
  ).toBe('true');
  expect(screen.getByTestId('bucket-i-9').textContent).toContain('MILK');
  const move = screen.getByLabelText('Move milk to a different flow');
  expect(move.getAttribute('data-placeholder')).toBe('Move');

  // Clicking the chevron again collapses it back.
  fireEvent.click(screen.getByTestId('bucket-toggle-i-9'));
  expect(
    screen.getByTestId('bucket-toggle-i-9').getAttribute('aria-expanded'),
  ).toBe('false');
  expect(screen.queryByLabelText('Move milk to a different flow')).toBeNull();
});

it('names the receipt date when open events exist but none covers it', () => {
  // Open events exist (July) but none covers the June receipt date: the
  // message NAMES the date so "this date" never reads as "today", and the
  // Change picker (which accepts any open event) is the way out.
  setProposal({
    receiptId: 'r-1',
    receiptDateIso: '2026-06-15',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: null,
        events: [julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [],
    totals: { attributed: 399 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  const label = screen.getByTestId('bucket-event-i-9').textContent!;
  expect(label).toContain('No open event covers');
  // Locale-independent: the rendered date is whatever the shared formatter
  // produces for the receipt's date.
  expect(label).toContain(
    DateUtils.formatDate(DateUtils.toDateAtNoon('2026-06-15')),
  );
  expect(screen.getByTestId('change-event-i-9')).toBeTruthy();
});

it('says the receipt has no date when the parse found none', () => {
  setProposal({
    receiptId: 'r-1',
    receiptDateIso: null,
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: null,
        events: [julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [],
    totals: { attributed: 399 },
    canConfirm: false,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expect(screen.getByTestId('bucket-event-i-9').textContent).toBe(
    'The receipt has no date; pick an event',
  );
});

it('re-maps a bucket product to a different budget item', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  expandAllBuckets();
  // The mapped MILK line offers a "Move" select that excludes its current
  // item (Groceries) and re-maps it to another (Gifts), then refetches the split.
  fireEvent.change(screen.getByLabelText('Move milk to a different flow'), {
    target: { value: 'i-8' },
  });
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'milk', taxonomyVer: 4, flowId: 'i-8', src: 'M' },
    ]),
  );
  expect(mockSetAlways).not.toHaveBeenCalled();
});

it('"Move" excludes the current flow from the picker', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9', // Groceries, the only TRACKED item in the fixture
        flowNm: 'Groceries',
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
  expandAllBuckets();
  const select = screen.getByLabelText(
    'Move milk to a different flow',
  ) as HTMLSelectElement;
  const options = Array.from(select.querySelectorAll('option')).filter(
    (o) => o.textContent,
  );
  // Groceries (the current flow) is excluded; the rest list plainly.
  expect(options.map((o) => o.textContent)).toEqual(['Gifts']);
  expect(options[0].disabled).toBe(false);
});

it('orders products alphabetically in the needs-mapping list and the cards', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  renderAssoc();
  expandAllBuckets();
  // The card renders one Map picker per product, alphabetical by the canonical
  // (the mapping identity), regardless of receipt order - mapped and unmapped
  // alike (each product carries its own picker; there is no bulk select).
  const maps = screen
    .getAllByLabelText(/^Map /)
    .map((el) => el.getAttribute('aria-label'))
    // The card header's edit-only "Map all" picker also matches /^Map /; it is
    // the bulk action (D4), not a per-product picker, so exclude it here.
    .filter((l) => l !== 'Map all remaining products');
  expect(maps).toEqual([
    'Map apple',
    'Map bread',
    'Map eggs',
    'Map mango',
    'Map yogurt',
    'Map zucchini',
  ]);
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
        flowId: 'i-9',
        flowNm: 'Groceries',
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
        flowId: 'i-9',
        flowNm: 'Groceries',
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
        flowId: 'i-8',
        flowNm: 'Gifts',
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
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  // Posted but NOT filed: no lock banner, no per-card filed badge.
  expect(screen.queryByTestId('filed-banner')).toBeNull();
  expect(screen.queryByTestId('filed-badge-i-9')).toBeNull();
});

it('re-opens a posted split for re-commit when the user changes it, then settles back', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    { flowId: 'i-9', schId: 's-1', pos: 2 },
  ]);
  await waitFor(() => expect(getState()?.canCommit).toBe(false));
});

it('re-targets a card to a chosen event and sends the override on Confirm (5c)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    juneEventDate,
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
    julyEventDate,
  );

  // Commit carries the chosen override.
  await act(async () => {
    await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { flowId: 'i-9', schId: 's-1', pos: 2 },
  ]);
});

it('closing the picker without choosing leaves the card on its default (5c)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    juneEventDate,
  );
});

it('pre-selects the target event on the owning bucket and confirms toward it (slice 8 / D5)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    julyEventDate,
  );
  await act(async () => {
    await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { flowId: 'i-9', schId: 's-1', pos: 2 },
  ]);
});

it('makes a no-default bucket confirmable when the target fills it (slice 8)', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    julyEventDate,
  );
  expect(getState()?.canCommit).toBe(true);
  expect(screen.queryByTestId('confirm-reason')).toBeNull();
});

it('leaves a bucket on its default when the target is not one of its events (slice 8)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    juneEventDate,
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

it('per-product map: picking an Item on one unmapped product drafts just that rule', async () => {
  setProposal(twoUnmapped());
  renderAssoc();
  // Mapping is per canonical product: each unmapped product has its OWN Map
  // picker (no select-all, no bulk bar), and picking one drafts only its rule.
  expect(screen.queryByTestId('select-all-checkbox')).toBeNull();
  expect(screen.queryByTestId('bulk-map-bar')).toBeNull();
  fireEvent.change(screen.getByLabelText('Map milk'), {
    target: { value: 'i-9' },
  });
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'milk', taxonomyVer: 4, flowId: 'i-9', src: 'M' },
    ]),
  );
  expect(mockSetMany).not.toHaveBeenCalled();
});

it('premium AI accept-all: suggests for unmapped products, saves only confident matches (src A), then refetches (slice 7)', async () => {
  mockSuggest.mockResolvedValue({
    ok: true,
    error: null,
    data: [
      { prod: 'milk', flowId: 'i-9', confidence: 0.92 },
      // eggs comes back null (model unsure) -> excluded from the bulk save.
      { prod: 'eggs', flowId: null, confidence: 0.1 },
    ],
  });
  setProposal(twoUnmapped());
  renderAssoc();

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
  // Only the confident (non-null) suggestion drafts, tagged src 'A'; it
  // persists with everything else on the page's Save.
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'milk', taxonomyVer: 4, flowId: 'i-9', src: 'A' },
    ]),
  );
  expect(mockSetMany).not.toHaveBeenCalled();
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
      { prod: 'milk', flowId: null, confidence: 0.2 },
      { prod: 'eggs', flowId: null, confidence: 0.1 },
    ],
  });
  setProposal(twoUnmapped());
  renderAssoc();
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
  renderAssoc();
  await act(async () => {
    fireEvent.click(screen.getByTestId('ai-suggest'));
  });
  expect(mockSuggest).toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();
});

it('free user: tapping "Suggest with AI" opens the upgrade paywall and never calls AI (slice 7)', async () => {
  mockIsPremium.mockReturnValue(false);
  setProposal(twoUnmapped());
  renderAssoc();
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
        flowId: 'i-9',
        flowNm: 'Groceries',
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
    juneEventDate,
  );
  expect(getState()?.canCommit).toBe(true);
  await act(async () => {
    await ref.current!.commit();
  });
  expect(mockConfirm).toHaveBeenCalledWith([
    { flowId: 'i-9', schId: 's-1', pos: 1 },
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
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  expandAllBuckets();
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
  renderAssoc();
  // One row per product, not per copy: 2 Map pickers for 3 lines.
  const maps = screen
    .getAllByLabelText(/^Map /)
    .map((el) => el.getAttribute('aria-label'))
    // The card header's edit-only "Map all" picker also matches /^Map /; it is
    // the bulk action (D4), not a per-product picker, so exclude it here.
    .filter((l) => l !== 'Map all remaining products');
  expect(maps).toEqual(['Map avocado', 'Map carrots']);
  // Mapping the collapsed avocado row drafts that product's rule a single time.
  fireEvent.change(screen.getByLabelText('Map avocado'), {
    target: { value: 'i-9' },
  });
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'avocado', taxonomyVer: 4, flowId: 'i-9', src: 'M' },
    ]),
  );
  expect(mockSetAlways).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// Host-controlled edit mode: the page toolbar's pencil enables the controls;
// read-only (editing=false) disables selection actions and hides the mapping /
// re-targeting pickers, and reset() (the host cancel) drops un-posted session
// state.
// ---------------------------------------------------------------------------

it('locks the split read-only when part of the receipt is filed to History', () => {
  // resolvedPostings: the server reports some of this receipt's postings are
  // RESOLVED. History is immutable, so even with the page in edit mode
  // (editing defaults to true) the mapping/re-target controls stay read-only,
  // the state is never committable, and the banner points at the undo path.
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [
      { id: 'n-1', nm: 'EGGS', prod: 'eggs', taxonomyVer: 4, tot: 250 },
    ],
    totals: { attributed: 399 },
    canConfirm: false,
    associated: true,
    resolvedPostings: true,
    resolvedFlowIds: ['i-9'],
  });
  const { getState } = renderWithHandle();

  // The banner is informational (no action required), and the filed card is
  // named by its badge so "marked below" points somewhere concrete.
  expect(screen.getByTestId('filed-banner').textContent).toContain(
    'No action is needed',
  );
  expect(screen.getByTestId('filed-banner').textContent).toContain(
    'filed to History',
  );
  expect(screen.getByTestId('filed-badge-i-9').textContent).toBe(
    'Filed to History',
  );
  expect(getState()?.resolvedPostings).toBe(true);
  expect(getState()?.canCommit).toBe(false);
  expect(getState()?.reason).toContain('History');
  // The settled note ("Change a group to update it") would contradict the
  // lock, and the footer reason would repeat the banner - both yield to it.
  expect(screen.queryByTestId('settled-note')).toBeNull();
  expect(screen.queryByTestId('confirm-reason')).toBeNull();

  // Controls read-only despite edit mode: printed rows, and NONE of the
  // mapping chrome renders at all (no AI suggest, no Map/Move pickers, no
  // event re-target) - a locked split offers no affordances rather than a
  // half-disabled edit view.
  expect(screen.queryByTestId('ai-suggest')).toBeNull();
  expect(screen.queryByLabelText(/^Map /)).toBeNull();
  expect(screen.queryByTestId('change-event-i-9')).toBeNull();
  expect(screen.queryByLabelText(/^Move /)).toBeNull();
});

it('editing=false renders the split read-only without mapping pickers', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: juneEvent,
        events: [juneEvent, julyEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [
      { id: 'n-1', nm: 'EGGS', prod: 'eggs', taxonomyVer: 4, tot: 250 },
    ],
    totals: { attributed: 399 },
    canConfirm: false,
  });
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={lineItemsView([
        detailLine({ id: 'l-1', nm: 'MILK', prod: 'milk', tot: 399 }),
        detailLine({ id: 'n-1', nm: 'EGGS', prod: 'eggs', tot: 250 }),
      ])}
    />,
  );
  // Read-only shows NO mapping chrome: no AI suggest, no Map/Move pickers, no
  // event re-target. The pencil (edit mode) is what reveals the edit view.
  // The whole "Transaction mapping" checklist is edit-mode chrome now (D16):
  // read-only, the unified card's chips say what remains unmapped.
  expect(screen.queryByTestId('needs-mapping')).toBeNull();
  expect(screen.queryByTestId('ai-suggest')).toBeNull();
  expect(screen.queryByLabelText(/^Map /)).toBeNull();
  expect(screen.queryByTestId('change-event-i-9')).toBeNull();
  expect(screen.queryByLabelText(/^Move /)).toBeNull();
  // The unmapped product still shows its row (canonical shown sentence-cased),
  // just without a badge, so the user can still see it without edit mode.
  expect(screen.getByText('Eggs')).toBeTruthy();
  expect(screen.queryByTestId('chip-unmapped-n-1')).toBeNull();
});

it('read-only shows printed lines; canonical grouping applies only in edit mode', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Baby Supplies',
        event: juneEvent,
        events: [juneEvent],
        lines: [
          {
            id: 'f1',
            nm: 'Face Tissue',
            prod: 'facial tissue',
            taxonomyVer: 4,
            tot: 224,
          },
          {
            id: 'f2',
            nm: 'Great Value 250 Family Facial Tissue',
            prod: 'facial tissue',
            taxonomyVer: 4,
            tot: 226,
          },
          // Identical duplicates still merge with a quantity, read-only too.
          {
            id: 'a1',
            nm: 'Avocado',
            prod: 'avocados',
            taxonomyVer: 4,
            tot: 436,
          },
          {
            id: 'a2',
            nm: 'Avocado',
            prod: 'avocados',
            taxonomyVer: 4,
            tot: 436,
          },
        ],
        prodSub: 1322,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 1322,
      },
    ],
    needsMapping: [],
    totals: { attributed: 1322 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" editing={false} />);
  expandAllBuckets();
  const card = screen.getByTestId('bucket-i-9').textContent ?? '';
  // The two same-canonical tissues stay their own printed rows...
  expect(card).toContain('Face Tissue');
  expect(card).toContain('Great Value 250 Family Facial Tissue');
  // ...with no lowercase canonical label leading a group.
  expect(card).not.toContain('facial tissue');
  // The rang-up-twice case keeps its quantity row.
  expect(card).toContain('2 × $4.36');
});

it('reset() (the host cancel) drops un-posted re-targets and the dirty flag', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  const { ref, getState } = renderWithHandle();
  fireEvent.click(screen.getByTestId('change-event-i-9'));
  fireEvent.click(screen.getByTestId('pick-s-1-2'));
  expect(getState()?.dirty).toBe(true);
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    julyEventDate,
  );

  act(() => ref.current!.reset());
  expect(getState()?.dirty).toBe(false);
  // Back to the server default; nothing un-posted survives the cancel.
  expect(screen.getByTestId('bucket-event-i-9').textContent).toContain(
    juneEventDate,
  );
});

// ---------------------------------------------------------------------------
// Draft mapping picks (the page edit-mode contract): a pick is local until the
// page's Save; a spinner covers the drafted-preview refetch; commit() persists
// the drafts atomically before posting; reset() drops them.
// ---------------------------------------------------------------------------

it('shows the busy spinner and disables map controls while the drafted preview loads', async () => {
  let resolveReload!: (v: unknown) => void;
  mockReload.mockReturnValue(
    new Promise((resolve) => {
      resolveReload = resolve;
    }),
  );
  setProposal(twoUnmapped());
  renderAssoc();
  expect(screen.queryByTestId('map-busy')).toBeNull();

  fireEvent.change(screen.getByLabelText('Map milk'), {
    target: { value: 'i-9' },
  });
  expect(await screen.findByTestId('map-busy')).toBeTruthy();
  expect(
    (screen.getByLabelText('Map eggs') as HTMLSelectElement).disabled,
  ).toBe(true);

  await act(async () => {
    resolveReload(undefined);
  });
  await waitFor(() => expect(screen.queryByTestId('map-busy')).toBeNull());
});

it('a map pick reports dirty + hasDrafts and persists nothing', async () => {
  setProposal(twoUnmapped());
  const { getState } = renderWithHandle();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Map milk'), {
      target: { value: 'i-9' },
    });
  });
  expect(getState()?.dirty).toBe(true);
  expect(getState()?.hasDrafts).toBe(true);
  expect(mockSetAlways).not.toHaveBeenCalled();
  expect(mockSetMany).not.toHaveBeenCalled();
});

it('commit persists the drafts in one atomic bulk save BEFORE posting', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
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
  const { ref } = renderWithHandle();
  expandAllBuckets();
  // Draft a move while the split is postable.
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Move milk to a different flow'), {
      target: { value: 'i-8' },
    });
  });

  let posted: boolean | undefined;
  await act(async () => {
    posted = await ref.current!.commit();
  });
  expect(mockSetMany).toHaveBeenCalledWith([
    { prod: 'milk', taxonomyVer: 4, flowId: 'i-8', src: 'M' },
  ]);
  expect(mockConfirm).toHaveBeenCalled();
  expect(posted).toBe(true);
  // The rule save landed before the split posted.
  expect(mockSetMany.mock.invocationCallOrder[0]).toBeLessThan(
    mockConfirm.mock.invocationCallOrder[0],
  );
});

it('commit persists drafts and reports "saved, not posted" for an unpostable split', async () => {
  setProposal(twoUnmapped()); // one draft still leaves EGGS unmapped
  const { ref } = renderWithHandle();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Map milk'), {
      target: { value: 'i-9' },
    });
  });
  mockReload.mockClear();

  let posted: boolean | undefined;
  await act(async () => {
    posted = await ref.current!.commit();
  });
  expect(mockSetMany).toHaveBeenCalledTimes(1);
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(posted).toBe(false);
  // The preview settles on the now-persisted rules (no draft overlay).
  expect(mockReload).toHaveBeenCalledWith();
});

it('commit throws on a failed rule save and keeps the drafts for a retry', async () => {
  mockSetMany.mockResolvedValue({
    ok: false,
    data: null,
    error: { message: 'offline' },
  });
  setProposal(twoUnmapped());
  const { ref, getState } = renderWithHandle();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Map milk'), {
      target: { value: 'i-9' },
    });
  });

  await act(async () => {
    await expect(ref.current!.commit()).rejects.toThrow(
      'Could not save the product mappings',
    );
  });
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(getState()?.hasDrafts).toBe(true);
});

it('commit surfaces server-skipped products as an error and does not post', async () => {
  mockSetMany.mockResolvedValue({
    ok: true,
    error: null,
    // The server skipped milk (its target Item is not in this budget).
    data: { mappings: [], skipped: ['milk'] },
  });
  setProposal(twoUnmapped());
  const { ref } = renderWithHandle();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Map milk'), {
      target: { value: 'i-9' },
    });
  });

  await act(async () => {
    await expect(ref.current!.commit()).rejects.toThrow(
      "1 product couldn't be mapped to that flow.",
    );
  });
  expect(mockConfirm).not.toHaveBeenCalled();
});

it('reset() drops pending draft picks and refetches the persisted preview', async () => {
  setProposal(twoUnmapped());
  const { ref, getState } = renderWithHandle();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Map milk'), {
      target: { value: 'i-9' },
    });
  });
  expect(getState()?.hasDrafts).toBe(true);
  mockReload.mockClear();

  act(() => ref.current!.reset());
  expect(getState()?.hasDrafts).toBe(false);
  expect(getState()?.dirty).toBe(false);
  // The un-drafted (persisted-rules) preview replaces the drafted one.
  expect(mockReload).toHaveBeenCalledWith();
});

it('groups same-canonical lines under one canonical row whose Move moves both', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Baby Supplies',
        event: juneEvent,
        events: [juneEvent],
        lines: [
          {
            id: 'f1',
            nm: 'Face Tissue',
            prod: 'facial tissue',
            taxonomyVer: 4,
            tot: 224,
          },
          {
            id: 'f2',
            nm: 'Great Value 250 Family Facial Tissue',
            prod: 'facial tissue',
            taxonomyVer: 4,
            tot: 226,
          },
        ],
        prodSub: 450,
        fee: { label: 'Receipt taxes/fees', amt: 15 },
        amt: 465,
      },
    ],
    needsMapping: [],
    totals: { attributed: 465 },
    canConfirm: true,
  });
  render(<ReceiptAssociation budgetId="b-1" receiptId="r-1" />);
  expandAllBuckets();

  // ONE canonical row with ONE Move dropdown; the printed lines sit under it.
  const moves = screen.getAllByLabelText(/^Move /);
  expect(moves).toHaveLength(1);
  expect(moves[0].getAttribute('aria-label')).toBe(
    'Move facial tissue to a different flow',
  );
  const card = screen.getByTestId('bucket-i-9').textContent ?? '';
  // Canonical row header shown sentence-cased; the printed member lines keep
  // their original casing.
  expect(card).toContain('Facial tissue');
  expect(card).toContain('Face Tissue');
  expect(card).toContain('Great Value 250 Family Facial Tissue');

  // Moving drafts the ONE shared rule; both lines ride it, honestly.
  fireEvent.change(moves[0], { target: { value: 'i-8' } });
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'facial tissue', taxonomyVer: 4, flowId: 'i-8', src: 'M' },
    ]),
  );
});

it('groups same-canonical unmapped lines under one checklist row (one Map picker)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [
      {
        id: 'f1',
        nm: 'Face Tissue',
        prod: 'facial tissue',
        taxonomyVer: 4,
        tot: 224,
      },
      {
        id: 'f2',
        nm: 'Great Value 250 Family Facial Tissue',
        prod: 'facial tissue',
        taxonomyVer: 4,
        tot: 226,
      },
    ],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  renderAssoc();

  // One row for the canonical: a single Map picker moves BOTH underlying lines
  // together (the rule is per canonical product).
  expect(screen.getAllByLabelText(/^Map facial/)).toHaveLength(1);
});

// ---------------------------------------------------------------------------
// "Map all" (D4): the header bulk picker drafts one rule per unique unmapped
// canonical, pointed at the chosen Item, without touching already-mapped ones.
// ---------------------------------------------------------------------------

it('"Map all" drafts one rule per UNIQUE unmapped canonical, leaving mapped products untouched', async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'm-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 399 },
        ],
        prodSub: 399,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 399,
      },
    ],
    needsMapping: [
      { id: 'e-1', nm: 'EGGS', prod: 'eggs', taxonomyVer: 4, tot: 250 },
      { id: 'b-1', nm: 'Beans', prod: 'beans', taxonomyVer: 4, tot: 228 },
      // A duplicate of the beans canonical: "Map all" must draft it ONCE.
      { id: 'b-2', nm: 'Beans', prod: 'beans', taxonomyVer: 4, tot: 228 },
    ],
    totals: { attributed: 399 },
    canConfirm: false,
  });
  renderAssoc();

  fireEvent.change(screen.getByLabelText('Map all remaining products'), {
    target: { value: 'i-9' },
  });
  // One draft per UNIQUE unmapped canonical (eggs, then beans once), each
  // pointed at the chosen item; the already-mapped milk is NOT re-drafted.
  await waitFor(() =>
    expect(mockReload).toHaveBeenCalledWith([
      { prod: 'eggs', taxonomyVer: 4, flowId: 'i-9', src: 'M' },
      { prod: 'beans', taxonomyVer: 4, flowId: 'i-9', src: 'M' },
    ]),
  );
  // Drafts only: nothing persists until the page's Save.
  expect(mockSetMany).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// The scan hint reaches the rendered row (D.6; D.5, R16, strategy 6.6)
//
// This column is the only thing between the lifted view model and the card, so
// this is where the pass-through either happens or is silently dropped. The
// card is NOT mocked in this file, so the mark asserted below is the real one.
// ---------------------------------------------------------------------------

it('marks the lines the detail read ranked, and only those (D.6, R16)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const lines = [
    detailLine({ id: 'l-1', line: 1, nm: 'Milk', raw: 'GV MLK', tot: 399 }),
    detailLine({ id: 'l-2', line: 2, raw: 'MYSTERY', tot: 899 }),
  ];
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={{ ...lineItemsView(lines), scanHintLineNos: new Set([2]) }}
    />,
  );

  // Exactly one row is marked, and it is the ranked one. The mark is a glyph,
  // so it is found by test id rather than by row text.
  expect(screen.getAllByTestId('scan-hint')).toHaveLength(1);
  expect(
    screen
      .getByTestId('line-group-l-2')
      .querySelector('[data-testid="scan-hint"]'),
  ).not.toBeNull();
  // The unranked row carries nothing. Silence is not a claim that its name is
  // right; it is a line nothing fired on.
  expect(
    screen
      .getByTestId('line-group-l-1')
      .querySelector('[data-testid="scan-hint"]'),
  ).toBeNull();
  // ...and it loses NOTHING for being unmarked: it is still rendered, still in
  // the list's own order, still with its price and its tap target (strategy
  // 6.6 - the hint guides effort, it never gates it).
  const rows = screen
    .getAllByTestId(/^line-group-/)
    .map((r) => r.getAttribute('data-testid'));
  expect(rows).toEqual(['line-group-l-1', 'line-group-l-2']);
  expect(screen.getByTestId('line-group-l-1').textContent).toContain('$3.99');
});

// ---------------------------------------------------------------------------
// The stored photograph reaches the rendered row (D.7; D.2/C.6, R17)
//
// D.2 built the slot and C.6 resolved the URLs as far as the lifted view model.
// This column is the only thing between the two, so this is where the picture
// either renders or is silently dropped - and it is asserted from HERE, not by
// handing the card the prop, because the card's own test already proves the
// card. The card is not mocked in this file, so the image below is the real one.
// ---------------------------------------------------------------------------

it('shows the photograph the lifted view resolved for a line (D.7, R17)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const lines = [
    detailLine({ id: 'l-1', line: 1, nm: 'Milk', raw: 'GV MLK', tot: 399 }),
    detailLine({ id: 'l-2', line: 2, raw: 'MYSTERY', tot: 899 }),
  ];
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={{
        ...lineItemsView(lines),
        photoUrlByLineId: new Map([['l-2', 'blob:mystery-front.jpg']]),
      }}
    />,
  );

  // The line a scan photographed shows its picture inside its slot...
  const photo = screen.getByTestId('line-thumb-group-l-2');
  const img = photo.querySelector('img');
  expect(img).not.toBeNull();
  expect(img!.getAttribute('src')).toBe('blob:mystery-front.jpg');
  // ...and the line nothing was stored for keeps its empty slot, so both names
  // still start at one left edge (R17).
  expect(
    screen.getByTestId('line-thumb-group-l-1').querySelector('img'),
  ).toBeNull();
  expect(screen.getAllByTestId(/^line-thumb-/)).toHaveLength(2);
});

// ---------------------------------------------------------------------------
// The trade-item record reaches the rendered item details dialog (D.8; C.5/D.3,
// R18; photo-first capture P14)
//
// D.3 built the view and its vocabulary, and D.8 lifted the records as far as
// the view model. This column is the only thing between them, which is where a
// pass-through gets silently dropped - and this is the fourth slice at this
// seam, so it is asserted from HERE, through the REAL card and the REAL item
// details dialog, on the WORD a shopper reads. Handing the card the prop
// directly is what the card's own test already does.
// ---------------------------------------------------------------------------

/** A record a decoder wrote and a camera read: the two origins a line cannot carry. */
const SCANNED_RECORD = {
  id: 'rec-1',
  own: 'budget' as const,
  gtin: '00040822346139',
  gtinSrc: 'decoder_verified' as const,
  nm: 'Milk',
  nmSrc: 'camera_read' as const,
};

it('says Scanned for the line the lifted view carried a record for (D.8, R18)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const lines = [
    detailLine({ id: 'l-1', line: 1, nm: 'Milk', raw: 'GV MLK', tot: 399 }),
    detailLine({ id: 'l-2', line: 2, nm: 'Tuna', raw: 'TUNA', tot: 899 }),
  ];
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={{
        ...lineItemsView(lines),
        productByLineId: new Map([['l-1', SCANNED_RECORD]]),
      }}
    />,
  );

  // The scanned line: a decoder read the code and a camera read the name, and
  // both say so in the one word a shopper reads.
  fireEvent.click(screen.getByRole('button', { name: 'Details for Milk' }));
  expect(screen.getByTestId('item-details-origin-name').textContent).toBe(
    'Scanned',
  );
  expect(screen.getByTestId('item-details-origin-code').textContent).toBe(
    'Scanned',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));

  // And the line nothing was scanned on still reads honestly: no record means
  // the parse's read of a photograph nobody has confirmed.
  fireEvent.click(screen.getByRole('button', { name: 'Details for Tuna' }));
  expect(screen.getByTestId('item-details-origin-name').textContent).toBe(
    'Guessed',
  );
  expect(screen.queryByTestId('item-details-origin-code')).toBeNull();
});

it('renders every row unmarked when the detail ranked nothing (D.6)', () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={lineItemsView([
        detailLine({ id: 'l-1', line: 1, nm: 'Milk', raw: 'GV MLK', tot: 399 }),
        detailLine({ id: 'l-2', line: 2, raw: 'MYSTERY', tot: 899 }),
      ])}
    />,
  );
  expect(screen.queryByTestId('scan-hint')).toBeNull();
  expect(screen.getAllByTestId(/^line-group-/)).toHaveLength(2);
});

// ---------------------------------------------------------------------------
// The scan wiring reaches the card (barcode identity C.5; photo-first capture
// D.1, P12/P14). This column is the only thing between the page's `scan` and
// the card, so this is where the arm-then-tap flow and the dialog's Scan again
// either work or are silently dropped. The card is not mocked here.
// ---------------------------------------------------------------------------

it("forwards the scan wiring to the card: the armed tap and the dialog's Scan again both reach it (D.1, P12, P14)", async () => {
  setProposal({
    receiptId: 'r-1',
    buckets: [],
    needsMapping: [],
    totals: { attributed: 0 },
    canConfirm: false,
  });
  const scan = {
    onScan: vi.fn(async () => [SCANNED_RECORD.gtin]),
    onResolved: vi.fn(),
  };
  render(
    <ReceiptAssociation
      budgetId="b-1"
      receiptId="r-1"
      editing={false}
      lineItems={{
        ...lineItemsView([
          detailLine({
            id: 'l-1',
            line: 1,
            nm: 'Milk',
            raw: 'GV MLK',
            tot: 399,
          }),
        ]),
        productByLineId: new Map([['l-1', SCANNED_RECORD]]),
      }}
      scan={scan}
    />,
  );
  // The armed tap: the session is opened for the row, expecting the barcode
  // its record holds, and what it read resolves to the row's line.
  fireEvent.click(screen.getByTestId('scan-item'));
  fireEvent.click(screen.getByRole('button', { name: 'Scan Milk' }));
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(1));
  expect(scan.onScan).toHaveBeenLastCalledWith({
    expectedGtin: SCANNED_RECORD.gtin,
  });
  expect(scan.onResolved).toHaveBeenLastCalledWith(SCANNED_RECORD.gtin, [
    'l-1',
  ]);
  // The dialog's Scan again: the same session, for the same row.
  fireEvent.click(screen.getByRole('button', { name: 'Details for Milk' }));
  fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
  await waitFor(() => expect(scan.onResolved).toHaveBeenCalledTimes(2));
  expect(scan.onScan).toHaveBeenCalledTimes(2);
  expect(scan.onScan).toHaveBeenLastCalledWith({
    expectedGtin: SCANNED_RECORD.gtin,
  });
});

it('warns in place when the event already has a matching transaction, and Save still posts', async () => {
  flowEventsHolder.current = [
    {
      schId: 's-1',
      pos: 1,
      change: {
        txs: [{ amount: 8412, date: '2026-06-01' }],
      },
    },
  ];
  setProposal({
    receiptId: 'r-1',
    receiptDateIso: '2026-06-01',
    buckets: [
      {
        flowId: 'i-9',
        flowNm: 'Groceries',
        event: juneEvent,
        events: [juneEvent],
        lines: [
          { id: 'l-1', nm: 'MILK', prod: 'milk', taxonomyVer: 4, tot: 8412 },
        ],
        prodSub: 8412,
        fee: { label: 'Receipt taxes/fees', amt: 0 },
        amt: 8412,
      },
    ],
    needsMapping: [],
    totals: { attributed: 8412 },
    canConfirm: true,
    associated: false,
  });
  renderAssoc();
  expect(screen.getByRole('status').textContent).toBe(
    'You entered $84.12 on this event. Saving adds another transaction.',
  );
  expect(screen.queryByRole('dialog')).toBeNull();

  flowEventsHolder.current = [
    {
      schId: 's-1',
      pos: 1,
      change: {
        txs: [{ amount: 8412, date: '2026-06-01', bnk: true }],
      },
    },
  ];
  renderAssoc();
  expect(screen.getAllByRole('status')[1].textContent).toContain(
    'A bank charge for $84.12',
  );

  flowEventsHolder.current = [
    {
      schId: 's-1',
      pos: 1,
      change: {
        txs: [{ amount: 8412, date: '2026-06-01', rcptId: 'other' }],
      },
    },
  ];
  renderAssoc();
  expect(screen.getAllByRole('status').at(-1)?.textContent).toContain(
    'A receipt for $84.12',
  );

  const { ref } = renderWithHandle();
  await ref.current!.commit();
  expect(mockConfirm).toHaveBeenCalled();
});
