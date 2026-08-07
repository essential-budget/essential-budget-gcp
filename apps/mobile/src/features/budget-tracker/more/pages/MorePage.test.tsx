/**
 * MorePage: the budget "More" hub, per workflow mode (receipt plan D3).
 * Classic budgets link to Shopping Lists, Recipes, and Receipts (unchanged);
 * receipts-first budgets link to History (first), Shopping Lists, and Recipes,
 * because Receipts is their own bottom tab. Navigation substitutes the budget
 * id into the route.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';

// vi.hoisted runs before imports, so the subject itself is created after the
// import statements and only the holder object is hoisted.
const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  selectedBudgetSubject: null as any,
}));
h.selectedBudgetSubject = new BehaviorSubject<unknown>(null);

vi.mock('react-router', () => ({ useParams: () => ({ budgetId: 'b1' }) }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { selectedBudget$: h.selectedBudgetSubject },
  }),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_SHOPPING_LISTS: '/tracker/budget/:budgetId/shopping-lists',
    BUDGET_TRACKER_RECIPES: '/tracker/budget/:budgetId/recipes',
    BUDGET_TRACKER_RECEIPTS: '/tracker/budget/:budgetId/receipts',
    BUDGET_TRACKER_HISTORY: '/tracker/budget/:budgetId/history',
  },
}));
vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, onClick }: any) => (
    <div role="button" onClick={onClick}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span />,
}));

import MorePage from './MorePage';

describe('MorePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.selectedBudgetSubject.next({ id: 'b1', nm: 'Classic', cur: 'USD' });
  });

  it('classic budgets: navigates to each budget-scoped feature with the budget id', () => {
    render(<MorePage />);

    fireEvent.click(screen.getByText('Shopping Lists'));
    expect(h.navigate).toHaveBeenLastCalledWith(
      '/tracker/budget/b1/shopping-lists',
    );

    fireEvent.click(screen.getByText('Recipes'));
    expect(h.navigate).toHaveBeenLastCalledWith('/tracker/budget/b1/recipes');

    fireEvent.click(screen.getByText('Receipts'));
    expect(h.navigate).toHaveBeenLastCalledWith('/tracker/budget/b1/receipts');

    expect(screen.queryByText('History')).not.toBeInTheDocument();
  });

  it('receipts-first budgets: History replaces Receipts as the first entry', () => {
    h.selectedBudgetSubject.next({
      id: 'b1',
      nm: 'Receipts First',
      cur: 'USD',
      receiptsFirst: true,
    });
    render(<MorePage />);

    const labels = screen.getAllByRole('button').map((el) => el.textContent);
    expect(labels).toEqual(['History', 'Shopping Lists', 'Recipes']);

    fireEvent.click(screen.getByText('History'));
    expect(h.navigate).toHaveBeenLastCalledWith('/tracker/budget/b1/history');
  });

  it('a stale different budget cannot flip the mode', () => {
    h.selectedBudgetSubject.next({
      id: 'other-budget',
      nm: 'Other',
      cur: 'USD',
      receiptsFirst: true,
    });
    render(<MorePage />);

    expect(screen.getByText('Receipts')).toBeInTheDocument();
    expect(screen.queryByText('History')).not.toBeInTheDocument();
  });
});
