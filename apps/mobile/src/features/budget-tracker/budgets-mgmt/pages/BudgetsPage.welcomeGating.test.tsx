/**
 * BudgetsPage zero-budget onboarding gating (receipt plan 2026-08-06 slice 3,
 * D4), now that welcomeComplete is actually readable (slice 1):
 *
 * - first-time users (no budgets, !welcomeComplete) get the Welcome modal
 *   from the intro step;
 * - returning users with zero budgets get the SAME modal opened directly at
 *   the intent fork (previously the Create Budget dialog auto-opened);
 * - users with budgets get neither;
 * - the receipts fork callback lands on the new budget's Receipts tab via
 *   useNavigation.
 *
 * Children are stubbed; the page's own gating effect and handlers are real.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

const { appState, push, navigate, refreshSettings, welcomeProps, dialogProps } =
  vi.hoisted(() => ({
    appState: {
      budgets: [] as unknown[],
      settings: { welcomeComplete: false } as Record<string, unknown>,
      isUserSynced: true,
    },
    push: vi.fn(),
    navigate: vi.fn(),
    refreshSettings: vi.fn(async () => undefined),
    welcomeProps: {} as Record<string, any>,
    dialogProps: {} as Record<string, any>,
  }));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {},
    budgetCreationSuccess: null,
    setBudgetCreationSuccess: vi.fn(),
    budgets: appState.budgets,
    budgetCreationUsage: null,
    selectedBudget: null,
    settings: appState.settings,
    refreshSettings,
    isUserSynced: appState.isUserSynced,
    canAccessPremiumFeatures: true,
  }),
}));
vi.mock('react-router', () => ({
  useHistory: () => ({ push }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));
vi.mock('@/core/hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/hooks/useSearch', () => ({
  useSearch: ({ items }: { items: unknown[] }) => ({
    searchQuery: '',
    handleSearch: vi.fn(),
    itemsToDisplay: items,
    filteredCount: items.length,
  }),
}));
vi.mock('../hooks/useAIBudgetCreation', () => ({
  useAIBudgetCreation: () => ({
    aiLoading: false,
    aiLoadingMessage: '',
    aiError: null,
    setAiError: vi.fn(),
    createBudget: vi.fn(),
  }),
}));
vi.mock('@/features/theming/hooks/useThemeList', () => ({
  useThemeList: () => ({ themes: [] }),
}));
vi.mock('@/services/api/entities/IconSetApiService', () => ({
  IconSetApiService: {
    getInstance: () => ({
      list: vi.fn().mockResolvedValue({ iconSets: [] }),
    }),
  },
}));
vi.mock(
  '@/features/budget-tracker/budgets-mgmt/components/BudgetsGrid',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/budgets-mgmt/components/BudgetsToolbar',
  () => ({ default: () => null }),
);
vi.mock('../components/BudgetCreateDialog', () => ({
  BudgetCreateDialog: (props: any) => {
    Object.assign(dialogProps, props);
    return props.isOpen ? <div data-testid="create-dialog" /> : null;
  },
}));
vi.mock('@/features/ai/transaction-analysis/components/AIErrorModal', () => ({
  AIErrorModal: () => null,
}));
vi.mock('@/core/features/onboarding', () => ({
  WelcomeModal: (props: any) => {
    Object.assign(welcomeProps, props);
    return props.isOpen ? (
      <div data-testid="welcome-modal" data-initial-step={props.initialStep} />
    ) : null;
  },
}));
vi.mock('@/core/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: any) => <>{children}</>,
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div data-testid="spinner" />,
}));
vi.mock('@/core/components/OfflineMessage', () => ({
  default: () => null,
}));
vi.mock('@/core/components/EmptyListMessage', () => ({
  default: () => <div data-testid="empty" />,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});

import BudgetsPage from './BudgetsPage';

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(welcomeProps)) delete welcomeProps[key];
  for (const key of Object.keys(dialogProps)) delete dialogProps[key];
  appState.budgets = [];
  appState.settings = { welcomeComplete: false };
  appState.isUserSynced = true;
});

describe('BudgetsPage zero-budget onboarding gating (D4)', () => {
  it('opens the Welcome modal from the intro for first-time users', async () => {
    render(<BudgetsPage />);

    const modal = await screen.findByTestId('welcome-modal');
    expect(modal.getAttribute('data-initial-step')).toBe('intro');
    expect(screen.queryByTestId('create-dialog')).toBeNull();
  });

  it('opens the Welcome modal at the intent fork for returning users with zero budgets', async () => {
    appState.settings = { welcomeComplete: true };
    render(<BudgetsPage />);

    const modal = await screen.findByTestId('welcome-modal');
    expect(modal.getAttribute('data-initial-step')).toBe('choice');
    // The Create Budget dialog no longer auto-opens for returning users
    expect(screen.queryByTestId('create-dialog')).toBeNull();
  });

  it('shows neither modal nor dialog for users who already have budgets', () => {
    appState.settings = { welcomeComplete: true };
    appState.budgets = [
      { id: 'b1', nm: 'Main', cur: 'USD', upd: 'x', sort: 1 },
    ];
    render(<BudgetsPage />);

    expect(screen.queryByTestId('welcome-modal')).toBeNull();
    expect(screen.queryByTestId('create-dialog')).toBeNull();
  });

  it('waits for user sync before deciding', () => {
    appState.isUserSynced = false;
    render(<BudgetsPage />);

    expect(screen.queryByTestId('welcome-modal')).toBeNull();
  });

  it('lands the receipts fork on the new budget Receipts tab', async () => {
    render(<BudgetsPage />);
    await screen.findByTestId('welcome-modal');

    await act(async () => {
      await welcomeProps.onReceiptsBudgetCreated('budget-42');
    });

    expect(refreshSettings).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/tracker/budget/budget-42/receipts');
    expect(screen.queryByTestId('welcome-modal')).toBeNull();
  });

  it('still navigates when the settings refresh fails (non-critical)', async () => {
    refreshSettings.mockRejectedValueOnce(new Error('offline'));
    render(<BudgetsPage />);
    await screen.findByTestId('welcome-modal');

    await act(async () => {
      await welcomeProps.onReceiptsBudgetCreated('budget-42');
    });

    expect(navigate).toHaveBeenCalledWith('/tracker/budget/budget-42/receipts');
  });

  it('the scratch path still opens the Create Budget dialog from the fork', async () => {
    appState.settings = { welcomeComplete: true };
    render(<BudgetsPage />);
    await screen.findByTestId('welcome-modal');

    act(() => {
      welcomeProps.onStartFromScratch();
    });

    await waitFor(() =>
      expect(screen.getByTestId('create-dialog')).toBeTruthy(),
    );
  });

  it("the create dialog's From Receipts source lands on the Receipts tab (D5)", async () => {
    appState.settings = { welcomeComplete: true };
    appState.budgets = [
      { id: 'b1', nm: 'Main', cur: 'USD', upd: 'x', sort: 1 },
    ];
    render(<BudgetsPage />);

    act(() => {
      dialogProps.onOpenReceiptsBudget('budget-77');
    });

    expect(navigate).toHaveBeenCalledWith('/tracker/budget/budget-77/receipts');
    // The page's open flag clears so the dialog is not reopened later.
    await waitFor(() =>
      expect(screen.queryByTestId('create-dialog')).toBeNull(),
    );
  });
});
