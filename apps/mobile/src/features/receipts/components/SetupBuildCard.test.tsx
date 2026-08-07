/**
 * SetupBuildCard (receipt-first workflow, D6): Setup's permanent quiet card
 * and the first-entry auto-open.
 *
 * - Gating: receipts-first budgets with edit permission only; classic
 *   budgets, stale selections, and read-only members render nothing and
 *   never fetch.
 * - Auto-open: entering Setup with a 'ready' proposal opens the Build
 *   review exactly ONCE per budget (persisted marker); cancel lands in
 *   manual Setup and it never auto-opens again.
 * - The permanent card: collecting progress, the build call to action,
 *   the built update state (which never disappears, even on an empty diff).
 * - The change badge: only when new receipts have arrived since the last
 *   build/review marker.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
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
  IonBadge: ({ children }: any) => (
    <span data-testid="setup-build-badge">{children}</span>
  ),
}));

import SetupBuildCard from './SetupBuildCard';
import { recordBuildReviewSeen } from '../utils/buildReviewMarkers';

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

const collecting: ReceiptBudgetProposal = {
  state: 'collecting',
  cur: 'USD',
  progress: { receipts: 8, spanDays: 12, proposableDepartments: 1 },
  proposals: [],
  update: null,
};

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
    newCategories: [proposedCategory('produce', 'Produce')],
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
  localStorage.clear();
  for (const key of Object.keys(reviewProps)) delete reviewProps[key];
  budgetState.current = { id: 'b1', receiptsFirst: true };
  permissionState.current = { isReadOnly: false };
  getBudgetProposal.mockResolvedValue(collecting);
});

describe('gating', () => {
  it('renders nothing and never fetches for a classic budget', async () => {
    budgetState.current = { id: 'b1' };
    render(<SetupBuildCard budgetId="b1" />);
    await act(async () => {});
    expect(screen.queryByTestId('setup-build-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing for a stale selection of a DIFFERENT budget', async () => {
    budgetState.current = { id: 'other', receiptsFirst: true };
    render(<SetupBuildCard budgetId="b1" />);
    await act(async () => {});
    expect(screen.queryByTestId('setup-build-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing for read-only members', async () => {
    permissionState.current = { isReadOnly: true };
    render(<SetupBuildCard budgetId="b1" />);
    await act(async () => {});
    expect(screen.queryByTestId('setup-build-card')).toBeNull();
    expect(getBudgetProposal).not.toHaveBeenCalled();
  });

  it('renders nothing when the proposal fetch fails (quiet)', async () => {
    getBudgetProposal.mockRejectedValue(new Error('offline'));
    render(<SetupBuildCard budgetId="b1" />);
    await act(async () => {});
    expect(screen.queryByTestId('setup-build-card')).toBeNull();
  });
});

describe('the permanent card', () => {
  it('collecting: build title with unlock progress, no button, no auto-open', async () => {
    render(<SetupBuildCard budgetId="b1" />);
    const card = await screen.findByTestId('setup-build-card');
    expect(card.textContent).toContain('Build from receipts');
    expect(screen.getByTestId('setup-build-progress').textContent).toBe(
      '8 receipts across 12 days. Keep scanning: your budget proposal unlocks once your receipts cover 2 weeks.',
    );
    expect(screen.queryByTestId('setup-build')).toBeNull();
    expect(screen.queryByTestId('review-modal')).toBeNull();
  });

  it('built with an empty diff: the quiet matches line, no button, card stays', async () => {
    getBudgetProposal.mockResolvedValue(builtEmpty);
    render(<SetupBuildCard budgetId="b1" />);
    const card = await screen.findByTestId('setup-build-card');
    expect(card.textContent).toContain('Update from your receipts');
    expect(card.textContent).toContain('Your budget matches your receipts.');
    expect(screen.queryByTestId('setup-review')).toBeNull();
    expect(screen.queryByTestId('setup-build-badge')).toBeNull();
  });

  it('built with updates: summary line and Review Updates opening the review', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    recordBuildReviewSeen('b1', 30); // reviewed at this count: no badge
    render(<SetupBuildCard budgetId="b1" />);
    const card = await screen.findByTestId('setup-build-card');
    expect(card.textContent).toContain(
      'Your receipts suggest 1 new category and 1 amount update for your budget.',
    );

    fireEvent.click(screen.getByTestId('setup-review'));
    expect(screen.getByTestId('review-modal')).toBeTruthy();
    expect(reviewProps.budgetId).toBe('b1');
    expect(reviewProps.proposal).toEqual(builtWithUpdates);
  });
});

describe('first-entry auto-open (D6)', () => {
  it('opens the Build review directly when the proposal is ready', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('review-modal');
    expect(reviewProps.proposal).toEqual(ready);
    expect(localStorage.getItem('receiptBuild.autoOpened.b1')).toBe('true');
  });

  it('fires exactly once: a later Setup entry never auto-opens again', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    const first = render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('review-modal');
    first.unmount();

    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    await act(async () => {});
    expect(screen.queryByTestId('review-modal')).toBeNull();
    // The quiet card remains the (manual) entry point.
    expect(screen.getByTestId('setup-build')).toBeTruthy();
  });

  it('cancel lands in manual Setup: card stays, no re-open (D6)', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('review-modal');

    await act(async () => {
      reviewProps.onClose();
    });
    expect(screen.queryByTestId('review-modal')).toBeNull();
    expect(screen.getByTestId('setup-build')).toBeTruthy();
    // Nothing re-opens on subsequent renders.
    await act(async () => {});
    expect(screen.queryByTestId('review-modal')).toBeNull();
  });

  it('never auto-opens while collecting or built', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.queryByTestId('review-modal')).toBeNull();
    expect(localStorage.getItem('receiptBuild.autoOpened.b1')).toBeNull();
  });

  it('the manual Build button still opens the review after the auto-open spent itself', async () => {
    localStorage.setItem('receiptBuild.autoOpened.b1', 'true');
    getBudgetProposal.mockResolvedValue(ready);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.queryByTestId('review-modal')).toBeNull();

    fireEvent.click(screen.getByTestId('setup-build'));
    expect(screen.getByTestId('review-modal')).toBeTruthy();
    expect(reviewProps.proposal).toEqual(ready);
  });
});

describe('the change badge (D6)', () => {
  it('shows when this device has never reviewed and updates exist', async () => {
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.getByTestId('setup-build-badge').textContent).toBe(
      'New receipts',
    );
  });

  it('hidden after a review at the current receipt count', async () => {
    recordBuildReviewSeen('b1', 30);
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.queryByTestId('setup-build-badge')).toBeNull();
  });

  it('appears only when receipts arrived AFTER the last review', async () => {
    recordBuildReviewSeen('b1', 20); // reviewed at 20; payload now has 30
    getBudgetProposal.mockResolvedValue(builtWithUpdates);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.getByTestId('setup-build-badge')).toBeTruthy();
  });

  it('never shows on an empty diff, even with new receipts', async () => {
    recordBuildReviewSeen('b1', 20);
    getBudgetProposal.mockResolvedValue(builtEmpty);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('setup-build-card');
    expect(screen.queryByTestId('setup-build-badge')).toBeNull();
  });
});

describe('apply flow', () => {
  it('toasts the shared outcome copy and reloads the proposal', async () => {
    getBudgetProposal.mockResolvedValue(ready);
    render(<SetupBuildCard budgetId="b1" />);
    await screen.findByTestId('review-modal');

    getBudgetProposal.mockResolvedValue(builtEmpty);
    await act(async () => {
      reviewProps.onApplied({
        accountId: 'a1',
        accountCreated: true,
        createdCategories: 2,
        reusedCategories: 0,
        createdFlows: 2,
        revisedFlows: 0,
        skipped: [],
      });
      reviewProps.onClose();
    });

    expect(presentToast).toHaveBeenCalledWith({
      message:
        'Your budget was built from your receipts. See it on the Setup and Planner tabs.',
      duration: 6000,
    });
    // Applied -> reload -> the card flips to the permanent built state.
    expect(getBudgetProposal).toHaveBeenCalledTimes(2);
    const card = await screen.findByTestId('setup-build-card');
    expect(card.textContent).toContain('Update from your receipts');
    expect(screen.queryByTestId('review-modal')).toBeNull();
  });
});
