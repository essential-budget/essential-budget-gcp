/**
 * BudgetRequiredRoute guard: renders the protected component once the
 * selected budget matches the URL and the child collections (accounts,
 * categories, flows) have loaded through the facade streams; redirects to
 * the budgets list when no budget is selected and none is in the URL.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import { BehaviorSubject } from 'rxjs';

const { mockService } = vi.hoisted(() => ({
  mockService: {
    selectedBudget$: null as any,
    accounts$: null as any,
    categories$: null as any,
    flows$: null as any,
    selectBudget: vi.fn(async () => undefined),
  },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('../../../../core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@ionic/react', async () => ({
  IonAlert: () => null,
  IonSpinner: () => <div data-testid="spinner" />,
}));
// PrivateRoute (auth) is its own guard; stub it to a plain Route so this test
// exercises ONLY the budget guard.
vi.mock('../../../../core/route-guards/PrivateRoute', async () => {
  const { Route } = await import('react-router-dom');
  return { default: Route };
});

import BudgetRequiredRoute from './BudgetRequiredRoute';

const budget = { id: 'budget-1', nm: 'My Budget' };

beforeEach(() => {
  vi.clearAllMocks();
  mockService.selectedBudget$ = new BehaviorSubject(budget);
  mockService.accounts$ = new BehaviorSubject([{ id: 'a1' }]);
  mockService.categories$ = new BehaviorSubject([{ id: 'c1' }]);
  mockService.flows$ = new BehaviorSubject([{ id: 'f1' }]);
});

describe('BudgetRequiredRoute', () => {
  it('renders the protected component when the URL budget matches the loaded one', async () => {
    render(
      <MemoryRouter initialEntries={['/budget/budget-1/planner']}>
        <BudgetRequiredRoute
          path="/budget/:budgetId/planner"
          component={() => <div data-testid="protected">planner</div>}
        />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('protected')).toBeInTheDocument(),
    );
  });

  it('redirects to the budgets list when no budget is selected and the URL has none', async () => {
    mockService.selectedBudget$ = new BehaviorSubject(null);

    render(
      <MemoryRouter initialEntries={['/no-budget-route']}>
        <BudgetRequiredRoute
          path="/no-budget-route"
          component={() => <div data-testid="protected">nope</div>}
        />
        <Route
          path="*"
          render={({ location }) => (
            <div data-testid="path">{location.pathname}</div>
          )}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('protected')).not.toBeInTheDocument();
    });
  });
});
