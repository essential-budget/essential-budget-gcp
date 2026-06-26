/**
 * BatchTriageModal (slice 5d-3 migration + first-ever coverage for this file).
 *
 * The headline change: tapping "Review" on the needs-review group no longer
 * opens a nested ReceiptReviewModal queue - it dismisses the triage modal and
 * navigates to the FIRST needs-review receipt's full-page detail (D7) via the
 * shared dismiss-then-navigate host helper. After the user fixes that receipt
 * and returns, the receipts list's review chip continues to the next one, so the
 * worklist stays reachable without an in-modal queue.
 *
 * The file had no test before, so these also cover the triage render itself:
 * the loading state, the pending progress line, every worklist group + its bulk
 * action, the per-row keep/discard, the matched-events bulk-accept list, and the
 * checkbox toggle.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type {
  Receipt,
  ReceiptBatchCounts,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ReceiptBatchState,
  ReceiptMatchCandidate,
} from '../services/ReceiptApiService';

const {
  mockNavigate,
  mockRequest,
  mockGetBatchStatus,
  mockGetBatchMatchedEvents,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockRequest: vi.fn(),
  mockGetBatchStatus: vi.fn(),
  mockGetBatchMatchedEvents: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="modal">{children}</div> : null,
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getBatchStatus: mockGetBatchStatus,
    getBatchMatchedEvents: mockGetBatchMatchedEvents,
    batchUpdates$: { subscribe: () => ({ unsubscribe: vi.fn() }) },
  },
}));
vi.mock('./ItemizeReceiptDialog', () => ({
  formatCents: (n: number) => `$${n}`,
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...p }: any) => (
    <button
      data-testid={p['data-testid']}
      onClick={onClick}
      disabled={p.disabled}
    >
      {children}
    </button>
  ),
  IonCheckbox: ({ onIonChange, ...p }: any) => (
    <input
      type="checkbox"
      data-testid={p['data-testid']}
      onChange={() => onIonChange?.()}
    />
  ),
  IonItem: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children, ...p }: any) => (
    <div data-testid={p['data-testid']}>{children}</div>
  ),
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
}));

import BatchTriageModal from './BatchTriageModal';

const counts = (
  over: Partial<ReceiptBatchCounts> = {},
): ReceiptBatchCounts => ({
  total: 0,
  parsed: 0,
  failed: 0,
  held: 0,
  duplicates: 0,
  pending: 0,
  ...over,
});

const receipt = (over: Partial<Receipt> & { id: string }): Receipt =>
  ({ pst: 'C', ver: 1, ...over }) as Receipt;

const state = (
  receipts: Receipt[],
  over: Partial<ReceiptBatchCounts> = {},
): ReceiptBatchState => ({
  batchId: 'batch1',
  counts: counts({ total: receipts.length, parsed: receipts.length, ...over }),
  receipts,
});

const candidate = (
  over: Partial<ReceiptMatchCandidate> & { receiptId: string },
): ReceiptMatchCandidate =>
  ({
    merchant: 'Cand Store',
    total: 900,
    suggestion: {
      schId: 'sch1',
      pos: 0,
      stage: 'v1',
      itemName: 'Groceries',
      confidence: 'high',
    },
    ...over,
  }) as ReceiptMatchCandidate;

const renderModal = (onClose = vi.fn()) =>
  render(
    <BatchTriageModal
      isOpen
      onClose={onClose}
      budgetId="b1"
      batchId="batch1"
    />,
  );

beforeEach(() => {
  mockNavigate.mockReset();
  mockRequest.mockReset();
  mockGetBatchStatus.mockReset();
  mockGetBatchMatchedEvents.mockReset().mockResolvedValue([]);
});

describe('BatchTriageModal review migration (slice 5d-3)', () => {
  it('dismisses triage and navigates to the first needs-review receipt on Review', async () => {
    mockGetBatchStatus.mockResolvedValue(
      state([
        receipt({ id: 'saved1', review: false, mer: 'Saved Store' }),
        receipt({ id: 'nr1', review: true, mer: 'Needs Store', tot: 500 }),
        receipt({ id: 'nr2', review: true, mer: 'Also Needs', tot: 700 }),
      ]),
    );
    const onClose = vi.fn();

    renderModal(onClose);

    fireEvent.click(await screen.findByTestId('triage-review-button'));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    // The host (triage modal) is dismissed, then we route to the FIRST
    // needs-review receipt's detail page (not the saved one, not the 2nd).
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/receipts/nr1',
    );
  });

  it('shows no Review action when nothing needs review', async () => {
    mockGetBatchStatus.mockResolvedValue(
      state([receipt({ id: 'saved1', review: false, mer: 'Saved Store' })]),
    );

    renderModal();

    // The triage list renders, but the needs-review "Review" button does not.
    await screen.findByTestId('batch-triage-groups');
    expect(screen.queryByTestId('triage-review-button')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('BatchTriageModal triage render', () => {
  it('renders a spinner while the batch status is still loading', async () => {
    mockGetBatchStatus.mockReturnValue(new Promise(() => {})); // never resolves
    renderModal();
    expect(await screen.findByTestId('spinner')).toBeTruthy();
    expect(screen.queryByTestId('batch-triage-groups')).toBeNull();
  });

  it('shows the "still reading" progress line while receipts are pending', async () => {
    mockGetBatchStatus.mockResolvedValue(
      state([receipt({ id: 'p1', pst: 'P' })], { pending: 1, parsed: 0 }),
    );
    renderModal();
    expect(await screen.findByText(/Reading 1 more/)).toBeTruthy();
  });

  it('renders every worklist group and drives its bulk + per-row actions', async () => {
    mockGetBatchStatus.mockResolvedValue(
      state([
        receipt({ id: 'saved1', review: false, mer: 'Saved' }),
        receipt({ id: 'cand1', review: false, mer: 'Matched One' }),
        receipt({ id: 'nr1', review: true, mer: 'Needs', tot: 500 }),
        receipt({ id: 'dup1', pst: 'H', mer: 'Dup', tot: 300 }),
        receipt({ id: 'fail1', pst: 'F', mer: 'Failed' }),
      ]),
    );
    // The matched-events bulk-accept list loads once parsing settles.
    mockGetBatchMatchedEvents.mockResolvedValue([
      candidate({ receiptId: 'cand1' }),
    ]);

    renderModal();

    // The matched group renders once its candidates load (proves savedCount
    // excludes a matched receipt and the candidate row + Link button appear).
    await screen.findByTestId('triage-matched');
    expect(screen.getByTestId('triage-discard-duplicates')).toBeTruthy();
    expect(screen.getByTestId('triage-retry-failed')).toBeTruthy();
    expect(screen.getByTestId('triage-link-matched')).toBeTruthy();

    // Per-row keep / discard on the duplicate + every group's bulk action.
    // Link runs BEFORE the checkbox toggle, while the high-confidence candidate
    // is still pre-selected, so it actually dispatches the bulk-attach.
    fireEvent.click(screen.getByTestId('triage-keep'));
    fireEvent.click(screen.getByTestId('triage-discard-one'));
    fireEvent.click(screen.getByTestId('triage-discard-duplicates'));
    fireEvent.click(screen.getByTestId('triage-retry-failed'));
    fireEvent.click(screen.getByTestId('triage-link-matched'));

    // keep, discardOne, discardDuplicates, retryFailed, linkMatched each fire a
    // request.
    expect(mockRequest).toHaveBeenCalledTimes(5);

    // Toggling a match checkbox is local state (the third inline-handler arrow).
    fireEvent.click(screen.getByTestId('triage-match-checkbox'));
    expect(mockRequest).toHaveBeenCalledTimes(5);
  });
});
