/**
 * BudgetsPage budget-creation success card copy (flow-terminology slice 2.2).
 *
 * After an AI budget creation succeeds, the page shows a "Budget Created
 * Successfully!" card with entity counts. These tests pin the Flow-named
 * budget-parent count ("{n} Budget Flow(s)") next to the untouched Category
 * and Account counts. Children (grid, toolbar, dialogs) are stubbed; the
 * page's own render logic and copy are real.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const { appState, push } = vi.hoisted(() => ({
  appState: {
    budgetCreationSuccess: null as Record<string, unknown> | null,
  },
  push: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {},
    budgetCreationSuccess: appState.budgetCreationSuccess,
    setBudgetCreationSuccess: vi.fn(),
    budgets: [],
    budgetCreationUsage: null,
    selectedBudget: null,
    settings: { welcomeComplete: true },
    refreshSettings: vi.fn(),
    isUserSynced: false,
    canAccessPremiumFeatures: true,
  }),
}));
vi.mock('react-router', () => ({
  useHistory: () => ({ push }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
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
vi.mock('../components/BudgetEditModal', () => ({
  BudgetEditModal: () => null,
}));
vi.mock('../components/BudgetCreateDialog', () => ({
  BudgetCreateDialog: () => null,
}));
vi.mock('@/features/ai/transaction-analysis/components/AIErrorModal', () => ({
  AIErrorModal: () => null,
}));
vi.mock('@/core/features/onboarding', () => ({ WelcomeModal: () => null }));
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
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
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

/** Innermost count row: `<strong>{n}</strong> <label>` inside the IonLabel. */
function countRow(text: string) {
  return (_: string, el: Element | null) =>
    el?.tagName === 'DIV' &&
    el.textContent === text &&
    el.firstElementChild?.tagName === 'STRONG';
}

beforeEach(() => {
  vi.clearAllMocks();
  appState.budgetCreationSuccess = null;
});

describe('BudgetsPage budget-creation success card', () => {
  it('counts the budget parents as "Budget Flows" (plural)', async () => {
    appState.budgetCreationSuccess = {
      budgetName: 'AI Budget',
      flowCount: 3,
      categoryCount: 1,
      accountCount: 2,
      budgetId: 'budget-1',
    };
    render(<BudgetsPage />);

    await screen.findByText('Budget Created Successfully!');
    expect(screen.getByText(countRow('3 Budget Flows'))).toBeInTheDocument();
    expect(screen.queryByText(/Budget Items?/)).toBeNull();
    expect(screen.getByText(countRow('1 Category'))).toBeInTheDocument();
    expect(screen.getByText(countRow('2 Accounts'))).toBeInTheDocument();
  });

  it('uses the singular "Budget Flow" for a single flow', async () => {
    appState.budgetCreationSuccess = {
      budgetName: 'AI Budget',
      flowCount: 1,
      categoryCount: 2,
      accountCount: 1,
      budgetId: 'budget-1',
    };
    render(<BudgetsPage />);

    await screen.findByText('Budget Created Successfully!');
    expect(screen.getByText(countRow('1 Budget Flow'))).toBeInTheDocument();
  });
});
