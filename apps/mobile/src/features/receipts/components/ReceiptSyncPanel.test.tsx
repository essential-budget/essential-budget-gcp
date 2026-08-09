/**
 * ReceiptSyncPanel (S7): the Receipts page's sync-flow surfaces. Pins each
 * state's rendering and its wiring back into the shared controller:
 * running strip (phase copy), retryable failure (Try Again / Dismiss), the
 * blocked failure's "Add 500 AI Credits" purchase surface (D8), the
 * pre-spend credits confirm (D7), and the review host.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  ADD_AI_CREDITS_LABEL,
  RECEIPT_SYNC_CREDITS_MESSAGE,
  RECEIPT_SYNC_EST_CREDITS,
} from '@my-eb-app/shared';
import type { ReceiptSyncProposal } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptSyncController } from '../hooks/useReceiptBudgetSync';

const { addCreditsProps, reviewProps } = vi.hoisted(() => ({
  addCreditsProps: [] as Array<Record<string, unknown>>,
  reviewProps: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    title,
    children,
  }: {
    isOpen: boolean;
    title: string;
    children: React.ReactNode;
  }) =>
    isOpen ? (
      <div data-testid="confirm-modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/features/credits', () => ({
  AddAiCreditsModal: (props: Record<string, unknown>) => {
    addCreditsProps.push(props);
    return props.isOpen ? <div data-testid="add-credits-modal" /> : null;
  },
}));

vi.mock('./BuildReviewModal', () => ({
  default: (props: Record<string, unknown>) => {
    reviewProps.push(props);
    return <div data-testid="build-review-modal" />;
  },
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...p }: any) => (
    <button data-testid={p['data-testid']} onClick={onClick}>
      {children}
    </button>
  ),
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonProgressBar: (p: any) => (
    <div data-testid="progress-bar" data-type={p.type} />
  ),
}));

import ReceiptSyncPanel, { syncPhaseLabel } from './ReceiptSyncPanel';

function controller(
  overrides: Partial<ReceiptSyncController> = {},
): ReceiptSyncController {
  return {
    state: { kind: 'idle' },
    isBusy: false,
    subscriptionRequired: false,
    clearSubscriptionRequired: vi.fn(),
    start: vi.fn(),
    confirmStart: vi.fn(),
    retry: vi.fn(),
    dismiss: vi.fn(),
    closeReview: vi.fn(),
    handleApplied: vi.fn(),
    ...overrides,
  };
}

const proposal = {
  residueHash: 'h1',
  model: 'fake-pro',
  cur: 'USD',
  newCategories: [],
  flows: [],
  rules: [],
  update: { amountRevisions: [], obsoleteFlows: [] },
} as ReceiptSyncProposal;

beforeEach(() => {
  vi.clearAllMocks();
  addCreditsProps.length = 0;
  reviewProps.length = 0;
});

describe('syncPhaseLabel', () => {
  it('speaks plain language for every phase', () => {
    expect(syncPhaseLabel('evidence')).toBe('Reading your receipts…');
    expect(syncPhaseLabel('model')).toBe(
      'Organizing your spending into a budget…',
    );
    expect(syncPhaseLabel('finalize')).toBe('Checking the result…');
    expect(syncPhaseLabel(null)).toBe('Starting the sync…');
  });
});

describe('states', () => {
  it('idle renders no surfaces', () => {
    render(<ReceiptSyncPanel budgetId="b-1" sync={controller()} />);
    expect(screen.queryByTestId('sync-progress')).toBeNull();
    expect(screen.queryByTestId('sync-failed')).toBeNull();
    expect(screen.queryByTestId('confirm-modal')).toBeNull();
    expect(screen.queryByTestId('build-review-modal')).toBeNull();
  });

  it('running shows the strip with the phase copy', () => {
    render(
      <ReceiptSyncPanel
        budgetId="b-1"
        sync={controller({
          state: { kind: 'running', phase: 'model' },
          isBusy: true,
        })}
      />,
    );
    expect(screen.getByTestId('sync-progress')).toBeTruthy();
    expect(
      screen.getByText('Organizing your spending into a budget…'),
    ).toBeTruthy();
    expect(screen.getByTestId('progress-bar').getAttribute('data-type')).toBe(
      'indeterminate',
    );
  });

  it('failed shows the reason with Try Again and Dismiss wired through', () => {
    const sync = controller({
      state: { kind: 'failed', error: 'It broke. Try again.', blocked: null },
    });
    render(<ReceiptSyncPanel budgetId="b-1" sync={sync} />);
    expect(screen.getByText('It broke. Try again.')).toBeTruthy();
    expect(screen.queryByTestId('sync-add-credits')).toBeNull();
    fireEvent.click(screen.getByTestId('sync-retry'));
    expect(sync.retry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('sync-dismiss'));
    expect(sync.dismiss).toHaveBeenCalledTimes(1);
  });

  it('the blocked failure pairs with the Add 500 AI Credits surface (D8)', () => {
    render(
      <ReceiptSyncPanel
        budgetId="b-1"
        sync={controller({
          state: {
            kind: 'failed',
            error: RECEIPT_SYNC_CREDITS_MESSAGE,
            blocked: 'credits',
          },
        })}
      />,
    );
    const button = screen.getByTestId('sync-add-credits');
    expect(button.textContent).toBe(ADD_AI_CREDITS_LABEL);
    fireEvent.click(button);
    expect(screen.getByTestId('add-credits-modal')).toBeTruthy();
    // Closing the purchase modal returns to the failure surface (the user
    // can still retry or dismiss from there).
    const props = addCreditsProps[addCreditsProps.length - 1];
    act(() => (props.onClose as () => void)());
    expect(screen.queryByTestId('add-credits-modal')).toBeNull();
    expect(screen.getByTestId('sync-failed')).toBeTruthy();
  });

  it('the confirm discloses the credits cost BEFORE any spend (D7)', () => {
    const sync = controller({
      state: { kind: 'confirm', estCredits: RECEIPT_SYNC_EST_CREDITS },
    });
    render(<ReceiptSyncPanel budgetId="b-1" sync={sync} />);
    expect(screen.getByTestId('confirm-modal')).toBeTruthy();
    expect(screen.getByTestId('sync-confirm-cost').textContent).toContain(
      `up to ${RECEIPT_SYNC_EST_CREDITS} AI credits`,
    );
    fireEvent.click(screen.getByTestId('sync-confirm-start'));
    expect(sync.confirmStart).toHaveBeenCalledTimes(1);
  });

  it('review hosts the Build review on the controller snapshot', () => {
    const sync = controller({ state: { kind: 'review', proposal } });
    render(<ReceiptSyncPanel budgetId="b-1" sync={sync} />);
    expect(screen.getByTestId('build-review-modal')).toBeTruthy();
    const props = reviewProps[reviewProps.length - 1];
    expect(props.budgetId).toBe('b-1');
    expect(props.proposal).toBe(proposal);
    expect(props.onClose).toBe(sync.closeReview);
    expect(props.onApplied).toBe(sync.handleApplied);
  });
});
