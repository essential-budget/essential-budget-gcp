/**
 * ReceiptBudgetSyncButton (S7): the thin toolbar entry point to the shared
 * sync controller.
 *
 * Pins the button contract:
 * - who sees it (receipts-first budget, edit permission, matching route);
 * - premium gating (v2 pricing D5): a free member's tap opens the upgrade
 *   paywall and NEVER reaches the controller; a premium tap hands off to
 *   `sync.start()` and nothing is read on mount;
 * - the controller's SUBSCRIPTION_REQUIRED signal (stale client premium
 *   state) re-routes to the same paywall and is cleared;
 * - the busy flow disables the button and spins the icon;
 * - the first-run callout points at the button once, then never again.
 *
 * The flow itself (status routing, SSE, confirm, failures) is the
 * controller's contract, pinned in useReceiptBudgetSync.test.tsx.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptSyncController } from '../hooks/useReceiptBudgetSync';

const { budgetState, permissionState, subscriptionState } = vi.hoisted(() => ({
  budgetState: {
    current: null as null | { id: string; receiptsFirst?: boolean },
  },
  permissionState: { isReadOnly: false },
  subscriptionState: { isPremium: true },
}));

vi.mock('@/features/budget-tracker/hooks/useSelectedBudget', () => ({
  useSelectedBudget: () => budgetState.current,
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => permissionState,
}));
vi.mock('@/core/features/subscription/hooks/useSubscriptionInfo', () => ({
  useSubscriptionInfo: () => ({
    subscriptionInfo: null,
    isPremium: subscriptionState.isPremium,
    hasActiveSubscription: subscriptionState.isPremium,
    canAccessPremiumFeatures: subscriptionState.isPremium,
  }),
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({
    SubscribeToPremiumModal: ({
      isOpen,
      onClose,
    }: {
      isOpen: boolean;
      onClose: () => void;
    }) =>
      isOpen ? (
        <div data-testid="upgrade-modal">
          <button data-testid="upgrade-close" onClick={onClose} />
        </div>
      ) : null,
  }),
);
vi.mock('ionicons/icons', () => ({ syncOutline: 'sync' }));

import ReceiptBudgetSyncButton from './ReceiptBudgetSyncButton';

const BUDGET = 'b-1';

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

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  budgetState.current = { id: BUDGET, receiptsFirst: true };
  permissionState.isReadOnly = false;
  subscriptionState.isPremium = true;
});

describe('who sees the sync button', () => {
  it('a receipts-first budget with edit permission does', () => {
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    expect(screen.getByTestId('sync-budget')).toBeTruthy();
  });

  it('a classic budget does not', () => {
    budgetState.current = { id: BUDGET, receiptsFirst: false };
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    expect(screen.queryByTestId('sync-budget')).toBeNull();
  });

  it('a read-only member does not', () => {
    permissionState.isReadOnly = true;
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    expect(screen.queryByTestId('sync-budget')).toBeNull();
  });

  it('a stale different-budget selection does not leak across a switch', () => {
    budgetState.current = { id: 'other-budget', receiptsFirst: true };
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    expect(screen.queryByTestId('sync-budget')).toBeNull();
  });
});

describe('premium gating (D5)', () => {
  it('a free tap opens the paywall and NEVER reaches the controller', () => {
    subscriptionState.isPremium = false;
    const sync = controller();
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={sync} />);
    fireEvent.click(screen.getByTestId('sync-budget'));
    expect(screen.getByTestId('upgrade-modal')).toBeTruthy();
    expect(sync.start).not.toHaveBeenCalled();
  });

  it('a premium tap hands off to the controller; nothing runs on mount', () => {
    const sync = controller();
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={sync} />);
    expect(sync.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('sync-budget'));
    expect(sync.start).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('upgrade-modal')).toBeNull();
  });

  it("the controller's server refusal opens the paywall and is cleared", async () => {
    const sync = controller({ subscriptionRequired: true });
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={sync} />);
    await waitFor(() =>
      expect(screen.getByTestId('upgrade-modal')).toBeTruthy(),
    );
    expect(sync.clearSubscriptionRequired).toHaveBeenCalled();
  });

  it('closing the paywall keeps the button usable', () => {
    subscriptionState.isPremium = false;
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    fireEvent.click(screen.getByTestId('sync-budget'));
    fireEvent.click(screen.getByTestId('upgrade-close'));
    expect(screen.queryByTestId('upgrade-modal')).toBeNull();
    expect(screen.getByTestId('sync-budget')).toBeTruthy();
  });
});

describe('busy state', () => {
  it('a busy flow disables the button and spins the icon', () => {
    render(
      <ReceiptBudgetSyncButton
        budgetId={BUDGET}
        sync={controller({
          isBusy: true,
          state: { kind: 'running', phase: 'model' },
        })}
      />,
    );
    const button = screen.getByTestId('sync-budget') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.className).toContain('is-busy');
    expect(button.title).toBe('Syncing your receipts');
  });

  it('an idle flow keeps the button enabled with the action title', () => {
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    const button = screen.getByTestId('sync-budget') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.title).toBe('Sync budget from receipts');
  });
});

describe('first-run callout', () => {
  it('shows once, dismisses, and never returns', async () => {
    const { unmount } = render(
      <ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('sync-callout')).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId('sync-callout-dismiss'));
    await waitFor(() =>
      expect(screen.queryByTestId('sync-callout')).toBeNull(),
    );
    unmount();
    render(<ReceiptBudgetSyncButton budgetId={BUDGET} sync={controller()} />);
    expect(screen.queryByTestId('sync-callout')).toBeNull();
  });
});
