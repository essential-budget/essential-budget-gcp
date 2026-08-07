/**
 * ReceiptJourneyCard (receipt-first workflow, D7): the three-state journey
 * card on the Receipts page.
 *
 * - Gating: receipts-first budgets only, matching the route budget, never
 *   for read-only members; no proposal fetch when gated off.
 * - collecting: process + progress copy with the FIRST unmet D8 dial.
 * - ready: build call to action opening the Build review on a snapshot.
 * - built: update summary; hidden entirely when the diff is empty.
 * - Refresh: pending-parse transitions and a completed apply reload the
 *   proposal; a background reload never unmounts an open review.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import {
  RECEIPT_BUILD_MIN_RECEIPTS,
  RECEIPT_BUILD_MIN_SPAN_DAYS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ProposalBasis,
  ProposedCategory,
  ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';

const {
  getBudgetProposal,
  presentToast,
  budgetState,
  permissionState,
  reviewProps,
} = vi.hoisted(() => ({
  getBudgetProposal: vi.fn(),
  presentToast: vi.fn(),
  budgetState: {
    current: null as null | { id: string; receiptsFirst?: boolean },
  },
  permissionState: { current: { isReadOnly: false } },
  reviewProps: {} as Record<string, any>,
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { getBudgetProposal },
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: presentToast }),
}));
vi.mock('@/features/budget-tracker/hooks/useSelectedBudget', () => ({
  useSelectedBudget: () => budgetState.current,
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => permissionState.current,
}));
vi.mock('./BuildReviewModal', () => ({
  default: (props: any) => {
    Object.assign(reviewProps, props);
    return <div data-testid="review-modal" />;
  },
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...p }: any) => (
    <button data-testid={p['data-testid']} onClick={onClick}>
      {children}
    </button>
  ),
}));

import ReceiptJourneyCard from './ReceiptJourneyCard';
import {
  collectingGuidanceLine,
  collectingProgressLine,
  updateIsEmpty,
  updateSummaryLine,
} from '../utils/proposalCopy';

const basis: ProposalBasis = {
  receipts: 8,
  firstDate: '2026-07-01',
  lastDate: '2026-07-12',
  spanDays: 12,
  method: 'early',
  months: 0,
};

const proposedCategory = (dept: string, name: string): ProposedCategory => ({
  dept,
  name,
  amountCents: 12300,
  observedTotalCents: 4100,
  basis,
});

const collecting = (
  progress: Partial<ReceiptBudgetProposal['progress']> = {},
): ReceiptBudgetProposal => ({
  state: 'collecting',
  cur: 'USD',
  progress: {
    receipts: 8,
    spanDays: 12,
    proposableDepartments: 1,
    ...progress,
  },
  proposals: [],
  update: null,
});

const ready: ReceiptBudgetProposal = {
  state: 'ready',
  cur: 'USD',
  progress: { receipts: 23, spanDays: 20, proposableDepartments: 3 },
  proposals: [proposedCategory('produce', 'Produce')],
  update: null,
};

const builtWithUpdates: ReceiptBudgetProposal = {
  state: 'built',
  cur: 'USD',
  progress: { receipts: 30, spanDays: 40, proposableDepartments: 3 },
  proposals: [],
  update: {
    newCategories: [
      proposedCategory('produce', 'Produce'),
      proposedCategory('household', 'Household'),
    ],
    amountRevisions: [
      {
        dept: 'pantry',
        categoryName: 'Pantry',
        categoryId: 'c1',
        flowId: 'f1',
        flowName: 'Pantry',
        scheduleId: 's1',
        currentAmountCents: 10000,
        proposedAmountCents: 12000,
        basis,
      },
    ],
  },
};

const builtEmpty: ReceiptBudgetProposal = {
  state: 'built',
  cur: 'USD',
  progress: { receipts: 30, spanDays: 40, proposableDepartments: 3 },
  proposals: [],
  update: { newCategories: [], amountRevisions: [] },
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(reviewProps)) delete reviewProps[key];
  budgetState.current = { id: 'b1', receiptsFirst: true };
  permissionState.current = { isReadOnly: false };
  getBudgetProposal.mockResolvedValue(collecting());
});

describe('gating', () => {
  it('renders nothing and never fetches for a classic budget', async () => {
    budgetState.current = { id: 'b1' };
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(screen.queryByTestId('journey-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing for a stale selection of a DIFFERENT budget', async () => {
    budgetState.current = { id: 'other', receiptsFirst: true };
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(screen.queryByTestId('journey-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing for read-only members', async () => {
    permissionState.current = { isReadOnly: true };
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(screen.queryByTestId('journey-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing when the proposal fetch fails (quiet, like the quota line)', async () => {
    getBudgetProposal.mockRejectedValue(new Error('offline'));
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(screen.queryByTestId('journey-card')).toBeNull();
  });
});

describe('collecting state', () => {
  it('shows the process line and the progress with the unmet span dial', async () => {
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    const card = await screen.findByTestId('journey-card');
    expect(card.textContent).toContain('Collecting receipts');
    expect(card.textContent).toContain(
      'Scan receipts as you go. When you have enough, the app builds a budget proposal from them.',
    );
    expect(screen.getByTestId('journey-progress').textContent).toBe(
      '8 receipts across 12 days. Keep scanning: your budget proposal unlocks once your receipts cover 2 weeks.',
    );
    // No call to action while collecting.
    expect(screen.queryByTestId('journey-build')).toBeNull();
    expect(screen.queryByTestId('journey-review')).toBeNull();
  });

  it('starts at "No receipts yet" with Start scanning', async () => {
    getBudgetProposal.mockResolvedValue(
      collecting({ receipts: 0, spanDays: 0, proposableDepartments: 0 }),
    );
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await screen.findByTestId('journey-card');
    expect(screen.getByTestId('journey-progress').textContent).toBe(
      'No receipts yet. Start scanning: your budget proposal unlocks once your receipts cover 2 weeks.',
    );
  });
});

describe('collecting copy helpers (D8 dial order)', () => {
  it('progress line pluralizes and uses the shared span copy', () => {
    expect(
      collectingProgressLine({
        receipts: 1,
        spanDays: 1,
        proposableDepartments: 0,
      }),
    ).toBe('1 receipt across 1 day.');
    expect(
      collectingProgressLine({
        receipts: 15,
        spanDays: 21,
        proposableDepartments: 1,
      }),
    ).toBe('15 receipts across 3 weeks.');
  });

  it('names the first unmet dial: span, then count, then departments', () => {
    // Span unmet (regardless of the others).
    expect(
      collectingGuidanceLine({
        receipts: 12,
        spanDays: 5,
        proposableDepartments: 3,
      }),
    ).toContain('once your receipts cover 2 weeks.');
    // Span met, count unmet.
    expect(
      collectingGuidanceLine({
        receipts: RECEIPT_BUILD_MIN_RECEIPTS - 1,
        spanDays: RECEIPT_BUILD_MIN_SPAN_DAYS,
        proposableDepartments: 0,
      }),
    ).toContain(`once you have ${RECEIPT_BUILD_MIN_RECEIPTS} receipts.`);
    // Span and count met, departments unmet.
    expect(
      collectingGuidanceLine({
        receipts: RECEIPT_BUILD_MIN_RECEIPTS,
        spanDays: RECEIPT_BUILD_MIN_SPAN_DAYS,
        proposableDepartments: 1,
      }),
    ).toContain(
      '2 departments, like Produce or Household, each have 4 or more receipts.',
    );
  });

  it('update summary covers each combination', () => {
    expect(
      updateSummaryLine({
        newCategories: [proposedCategory('produce', 'Produce')],
        amountRevisions: [],
      }),
    ).toBe('Your receipts suggest 1 new category for your budget.');
    expect(updateSummaryLine(builtWithUpdates.update!)).toBe(
      'Your receipts suggest 2 new categories and 1 amount update for your budget.',
    );
    expect(updateIsEmpty(null)).toBe(true);
    expect(updateIsEmpty({ newCategories: [], amountRevisions: [] })).toBe(
      true,
    );
    expect(updateIsEmpty(builtWithUpdates.update)).toBe(false);
  });
});

describe('ready state', () => {
  it('offers the build and opens the review on a snapshot of the proposal', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    const card = await screen.findByTestId('journey-card');
    expect(card.textContent).toContain(
      'Build your budget from your 23 receipts.',
    );
    expect(screen.queryByTestId('review-modal')).toBeNull();

    fireEvent.click(screen.getByTestId('journey-build'));
    expect(screen.getByTestId('review-modal')).toBeTruthy();
    expect(reviewProps.budgetId).toBe('b1');
    expect(reviewProps.proposal).toEqual(ready);
    expect(reviewProps.isOpen).toBe(true);
  });

  it('after an apply: toast with the build copy and skips, reload, close', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await screen.findByTestId('journey-card');
    fireEvent.click(screen.getByTestId('journey-build'));

    getBudgetProposal.mockResolvedValue(builtEmpty);
    await act(async () => {
      reviewProps.onApplied({
        accountId: 'a1',
        accountCreated: true,
        createdCategories: 3,
        reusedCategories: 0,
        createdFlows: 3,
        revisedFlows: 0,
        skipped: [{ name: 'Pantry', reason: 'Already budgeted.' }],
      });
      reviewProps.onClose();
    });

    expect(presentToast).toHaveBeenCalledWith({
      message:
        'Your budget was built from your receipts. See it on the Setup and Planner tabs. 1 suggestion needed no change.',
      duration: 6000,
    });
    // Applied -> reload -> the built-empty payload hides the card and modal.
    expect(getBudgetProposal).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(screen.queryByTestId('journey-card')).toBeNull();
    });
    expect(screen.queryByTestId('review-modal')).toBeNull();
  });
});

describe('built state', () => {
  it('summarizes the update diff and opens the review', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    const card = await screen.findByTestId('journey-card');
    expect(card.textContent).toContain('Budget updates available');
    expect(card.textContent).toContain(
      'Your receipts suggest 2 new categories and 1 amount update for your budget.',
    );

    fireEvent.click(screen.getByTestId('journey-review'));
    expect(reviewProps.proposal).toEqual(builtWithUpdates);
  });

  it('uses the update toast copy without a skip note when nothing was skipped', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await screen.findByTestId('journey-card');
    fireEvent.click(screen.getByTestId('journey-review'));

    getBudgetProposal.mockResolvedValue(builtEmpty);
    await act(async () => {
      reviewProps.onApplied({
        accountCreated: false,
        createdCategories: 0,
        reusedCategories: 0,
        createdFlows: 0,
        revisedFlows: 1,
        skipped: [],
      });
      reviewProps.onClose();
    });

    expect(presentToast).toHaveBeenCalledWith({
      message: 'Your budget was updated from your receipts.',
      duration: 6000,
    });
  });

  it('hides entirely when the diff is empty (nothing changed)', async () => {
    getBudgetProposal.mockResolvedValue(builtEmpty);
    render(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(screen.queryByTestId('journey-card')).toBeNull();
  });

  it('keeps an open review mounted when a background reload hides the card', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    const { rerender } = render(
      <ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />,
    );
    await screen.findByTestId('journey-card');
    fireEvent.click(screen.getByTestId('journey-review'));

    // A parse settles elsewhere and the reload now reports an empty diff.
    getBudgetProposal.mockResolvedValue(builtEmpty);
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={1} />);
    await act(async () => {});
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await waitFor(() => {
      expect(screen.queryByTestId('journey-card')).toBeNull();
    });

    // The review works on its snapshot and survives.
    expect(screen.getByTestId('review-modal')).toBeTruthy();
    expect(reviewProps.proposal).toEqual(builtWithUpdates);
  });
});

describe('refresh triggers', () => {
  it('reloads when pending parses transition, not on unrelated re-renders', async () => {
    const { rerender } = render(
      <ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />,
    );
    await screen.findByTestId('journey-card');
    expect(getBudgetProposal).toHaveBeenCalledTimes(1);

    // Same count: no reload.
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(getBudgetProposal).toHaveBeenCalledTimes(1);

    // A parse enters (0 -> 1), then settles (1 -> 0): one reload each.
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={1} />);
    await act(async () => {});
    expect(getBudgetProposal).toHaveBeenCalledTimes(2);
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await act(async () => {});
    expect(getBudgetProposal).toHaveBeenCalledTimes(3);
  });

  it('a stale response never clobbers a newer one', async () => {
    let resolveFirst: (value: ReceiptBudgetProposal) => void = () => {};
    getBudgetProposal.mockImplementationOnce(
      () =>
        new Promise<ReceiptBudgetProposal>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const { rerender } = render(
      <ReceiptJourneyCard budgetId="b1" pendingParseCount={1} />,
    );
    await act(async () => {});

    // The reload (parse settled) resolves FIRST with the ready payload...
    getBudgetProposal.mockResolvedValue(ready);
    rerender(<ReceiptJourneyCard budgetId="b1" pendingParseCount={0} />);
    await screen.findByTestId('journey-build');

    // ...then the original, stale collecting response lands and is dropped.
    await act(async () => {
      resolveFirst(collecting());
    });
    expect(screen.getByTestId('journey-build')).toBeTruthy();
  });
});
