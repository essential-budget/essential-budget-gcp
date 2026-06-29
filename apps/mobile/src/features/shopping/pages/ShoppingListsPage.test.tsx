/**
 * ShoppingListsPage: opening a list is the explicit chevron tap (an IconButton,
 * matching the home card headers), NOT a tap on the row body, so the row stays
 * free for the swipe-to-manage and reorder gestures. These tests guard that
 * wiring (the regression being a re-added row-level onClick that navigates).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ShoppingList } from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  useShoppingLists: vi.fn(),
}));

vi.mock('react-router', () => ({ useParams: () => ({ budgetId: 'b1' }) }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>loading</div>,
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_SHOPPING_LIST_DETAIL:
      '/tracker/budget/:budgetId/shopping/:listId',
  },
}));
vi.mock('../hooks/useShoppingLists', () => ({
  useShoppingLists: h.useShoppingLists,
}));
vi.mock('../components/ShoppingFirstRunCard', () => ({
  default: () => <div>first-run</div>,
}));
vi.mock('../components/ListNameModal', () => ({
  default: ({ isOpen }: any) => (isOpen ? <div>name-modal</div> : null),
}));
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ rightItems = [] }: any) => (
    <div>
      {rightItems.map((it: any) => (
        <button key={it.id} aria-label={it.label} onClick={it.onClick}>
          {it.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick }: any) => (
    <button aria-label={ariaLabel} onClick={onClick}>
      {ariaLabel}
    </button>
  ),
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  // Forward onClick so a regression that re-adds row-level navigation is caught:
  // the row currently has none, so a tap on its body must do nothing.
  IonItem: ({ children, onClick }: any) => (
    <div data-testid="list-row" onClick={onClick}>
      {children}
    </div>
  ),
  IonItemSliding: ({ children }: any) => <div>{children}</div>,
  IonItemOptions: ({ children }: any) => <div>{children}</div>,
  IonItemOption: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonIcon: () => <span />,
  IonReorder: () => <span />,
  IonReorderGroup: ({ children }: any) => <div>{children}</div>,
  IonSegment: ({ children }: any) => <div>{children}</div>,
  IonSegmentButton: ({ children }: any) => <div>{children}</div>,
}));

import ShoppingListsPage from './ShoppingListsPage';

const list = (over: Partial<ShoppingList> = {}): ShoppingList =>
  ({
    id: 'l1',
    nm: 'Groceries',
    sort: 0,
    arch: false,
    ver: 1,
    itemCount: 3,
    ...over,
  }) as ShoppingList;

const mockHook = (over: Record<string, unknown> = {}) => {
  h.useShoppingLists.mockReturnValue({
    lists: [list()],
    isLoading: false,
    error: null,
    reload: vi.fn(),
    createList: vi.fn(),
    deleteList: vi.fn(),
    renameList: vi.fn(),
    archiveList: vi.fn(),
    reorderLists: vi.fn(),
    ...over,
  });
};

describe('ShoppingListsPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a list when its chevron is tapped', () => {
    mockHook();
    render(<ShoppingListsPage />);
    fireEvent.click(screen.getByLabelText('Open Groceries'));
    expect(h.navigate).toHaveBeenCalledWith('/tracker/budget/b1/shopping/l1');
  });

  it('does NOT navigate when the row body is tapped (chevron-only)', () => {
    mockHook();
    render(<ShoppingListsPage />);
    fireEvent.click(screen.getByText('Groceries'));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
