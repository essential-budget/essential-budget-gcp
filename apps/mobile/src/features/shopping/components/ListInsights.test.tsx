/**
 * ListInsights (plan 7.2): the budget-forecast card, fed by the on-demand
 * intelligence read. The Due to rebuy card was removed 2026-08-06; a test
 * pins that no rebuy surface renders.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { ListBudgetForecast } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonIcon: () => <span />,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

const getListBudgetForecast = vi.fn();
vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: {
    getListBudgetForecast: (...a: unknown[]) => getListBudgetForecast(...a),
  },
}));

import ListInsights from './ListInsights';

const emptyForecast: ListBudgetForecast = {
  state: 'empty',
  cur: 'USD',
  total: 0,
  flows: [],
  mappedCount: 0,
  unmappedCount: 0,
  unpricedCount: 0,
};

function setup() {
  return render(
    <ListInsights budgetId="b1" listId="l1" itemSignature="i1|i2" />,
  );
}

beforeEach(() => {
  getListBudgetForecast.mockReset().mockResolvedValue(emptyForecast);
});

describe('ListInsights', () => {
  it('shows the budget-forecast card with per-Item draws', async () => {
    getListBudgetForecast.mockResolvedValue({
      state: 'ready',
      cur: 'USD',
      total: 10000,
      flows: [
        { flowId: 'it1', nm: 'Groceries', typ: 'E', draw: 8000 },
        { flowId: 'it2', nm: 'Home', typ: 'E', draw: 2000 },
      ],
      mappedCount: 5,
      unmappedCount: 1,
      unpricedCount: 0,
    } as ListBudgetForecast);
    setup();
    expect(await screen.findByText('Budget forecast')).toBeInTheDocument();
    expect(screen.getByText('$100.00')).toBeInTheDocument(); // total draw
    expect(screen.getByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('Home')).toBeInTheDocument();
    // non-tracking Flow is shown but flagged as not auto-posting (M6)
    // Tracking retired: every mapped flow posts, so no info-only note.
    expect(screen.queryByText(/info only/i)).toBeNull();
    expect(
      screen.getByText(/not mapped to a budget flow yet/i),
    ).toBeInTheDocument();
    // The legacy copy is gone (Item -> Flow rename, slice 3.2).
    expect(
      screen.queryByText(/mapped to a budget item/i),
    ).not.toBeInTheDocument();
  });

  it('hides the budget-forecast card when nothing maps + prices yet', async () => {
    setup();
    await waitFor(() => expect(getListBudgetForecast).toHaveBeenCalled());
    expect(screen.queryByText('Budget forecast')).not.toBeInTheDocument();
  });

  it('never renders a Due to rebuy surface (feature removed 2026-08-06)', async () => {
    getListBudgetForecast.mockResolvedValue({
      ...emptyForecast,
      state: 'ready',
    } as ListBudgetForecast);
    setup();
    expect(await screen.findByText('Budget forecast')).toBeInTheDocument();
    expect(screen.queryByText(/due to rebuy/i)).not.toBeInTheDocument();
  });

  it('fetches the forecast for the list', async () => {
    setup();
    await waitFor(() =>
      expect(getListBudgetForecast).toHaveBeenCalledWith('b1', 'l1'),
    );
  });
});
