/**
 * MorePage: the budget "More" hub. Verifies it links to Shopping Lists,
 * Recipes, and Receipts, navigating with the budget id substituted in.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const h = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock('react-router', () => ({ useParams: () => ({ budgetId: 'b1' }) }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_SHOPPING_LISTS: '/tracker/budget/:budgetId/shopping-lists',
    BUDGET_TRACKER_RECIPES: '/tracker/budget/:budgetId/recipes',
    BUDGET_TRACKER_RECEIPTS: '/tracker/budget/:budgetId/receipts',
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
  beforeEach(() => vi.clearAllMocks());

  it('navigates to each budget-scoped feature with the budget id', () => {
    render(<MorePage />);

    fireEvent.click(screen.getByText('Shopping Lists'));
    expect(h.navigate).toHaveBeenLastCalledWith(
      '/tracker/budget/b1/shopping-lists',
    );

    fireEvent.click(screen.getByText('Recipes'));
    expect(h.navigate).toHaveBeenLastCalledWith('/tracker/budget/b1/recipes');

    fireEvent.click(screen.getByText('Receipts'));
    expect(h.navigate).toHaveBeenLastCalledWith('/tracker/budget/b1/receipts');
  });
});
