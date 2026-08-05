/**
 * ListInsights (plan 7.2): the budget-forecast card and the replenish card,
 * fed by the on-demand intelligence reads.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type {
  ListBudgetForecast,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonIcon: () => <span />,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

const getReplenish = vi.fn();
const getListBudgetForecast = vi.fn();
vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: {
    getReplenish: (...a: unknown[]) => getReplenish(...a),
    getListBudgetForecast: (...a: unknown[]) => getListBudgetForecast(...a),
  },
}));
vi.mock('./ReplenishCard', () => ({
  default: ({ result }: any) => (
    <div>replenish:{`${result.state}:${result.items.length}`}</div>
  ),
}));

import ListInsights from './ListInsights';

const emptyReplenish: ReplenishResult = { state: 'empty', items: [] };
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
    <ListInsights
      budgetId="b1"
      listId="l1"
      itemSignature="i1|i2"
      onAddReplenish={vi.fn()}
    />,
  );
}

beforeEach(() => {
  getReplenish.mockResolvedValue(emptyReplenish);
  getListBudgetForecast.mockResolvedValue(emptyForecast);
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

  it('passes the replenish result through to the ReplenishCard', async () => {
    getReplenish.mockResolvedValue({
      state: 'ready',
      items: [
        {
          prod: 'milk',
          nm: 'Milk',
          unit: null,
          lastDate: '2026-06-01',
          cadenceDays: 7,
          daysSince: 14,
          overdueDays: 7,
        },
      ],
    } as ReplenishResult);
    setup();
    expect(await screen.findByText('replenish:ready:1')).toBeInTheDocument();
  });

  it('fetches the intelligence reads for the list', async () => {
    setup();
    await waitFor(() => expect(getReplenish).toHaveBeenCalledWith('b1', 'l1'));
    expect(getListBudgetForecast).toHaveBeenCalledWith('b1', 'l1');
  });
});
