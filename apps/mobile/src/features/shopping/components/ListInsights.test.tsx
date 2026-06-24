/**
 * ListInsights (plan 7.2; cold-start doc section 5): the where-to-buy card
 * (ready vs cold-start locked), the budget-forecast card, and the replenish
 * card, fed by the on-demand intelligence reads.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ListBudgetForecast,
  ListStoreComparison,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonIcon: () => <span />,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

const getStoreComparison = vi.fn();
const getReplenish = vi.fn();
const getListBudgetForecast = vi.fn();
vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: {
    getStoreComparison: (...a: unknown[]) => getStoreComparison(...a),
    getReplenish: (...a: unknown[]) => getReplenish(...a),
    getListBudgetForecast: (...a: unknown[]) => getListBudgetForecast(...a),
  },
}));
vi.mock('./CheapestStoreSheet', () => ({
  default: ({ isOpen }: any) => (isOpen ? <div>sheet-open</div> : null),
}));
vi.mock('./ReplenishCard', () => ({
  default: ({ result }: any) => (
    <div>replenish:{`${result.state}:${result.items.length}`}</div>
  ),
}));

import ListInsights from './ListInsights';

const sparse: ListStoreComparison = {
  state: 'sparse',
  cur: 'USD',
  basketCount: 2,
  pricedCount: 0,
  cheapestStore: null,
  cheapestStoreTotal: 0,
  cheapestStoreCoverage: 0,
  splitTotal: 0,
  savedBySplitting: 0,
  perItem: [],
  stores: [],
};
const emptyReplenish: ReplenishResult = { state: 'empty', items: [] };
const emptyForecast: ListBudgetForecast = {
  state: 'empty',
  cur: 'USD',
  total: 0,
  items: [],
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
      onScan={vi.fn()}
    />,
  );
}

beforeEach(() => {
  getStoreComparison.mockResolvedValue(sparse);
  getReplenish.mockResolvedValue(emptyReplenish);
  getListBudgetForecast.mockResolvedValue(emptyForecast);
});

describe('ListInsights', () => {
  it('shows the cold-start locked where-to-buy card when sparse', async () => {
    setup();
    expect(
      await screen.findByText(/Scan a few receipts to unlock/i),
    ).toBeInTheDocument();
  });

  it('shows the cheapest store + opens the sheet when ready', async () => {
    getStoreComparison.mockResolvedValue({
      ...sparse,
      state: 'ready',
      cheapestStore: 'Kroger',
      cheapestStoreTotal: 550,
      cheapestStoreCoverage: 2,
      splitTotal: 500,
      savedBySplitting: 50,
      perItem: [],
      stores: [],
    } as ListStoreComparison);
    setup();
    expect(await screen.findByText(/Cheapest one stop/i)).toBeInTheDocument();
    expect(screen.getByText('Kroger')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/See where to buy each item/i));
    expect(await screen.findByText('sheet-open')).toBeInTheDocument();
  });

  it('shows the budget-forecast card with per-Item draws + info-only flag', async () => {
    getListBudgetForecast.mockResolvedValue({
      state: 'ready',
      cur: 'USD',
      total: 10000,
      items: [
        { itemId: 'it1', nm: 'Groceries', typ: 'E', trk: true, draw: 8000 },
        { itemId: 'it2', nm: 'Home', typ: 'E', trk: false, draw: 2000 },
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
    // non-tracking Item is shown but flagged as not auto-posting (M6)
    expect(screen.getByText(/info only/i)).toBeInTheDocument();
    expect(
      screen.getByText(/not mapped to a budget item yet/i),
    ).toBeInTheDocument();
  });

  it('hides the budget-forecast card when nothing maps + prices yet', async () => {
    setup();
    // the where-to-buy card renders, but no forecast card
    await screen.findByText(/Scan a few receipts to unlock/i);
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

  it('fetches all three reads for the list', async () => {
    setup();
    await waitFor(() =>
      expect(getStoreComparison).toHaveBeenCalledWith('b1', 'l1'),
    );
    expect(getReplenish).toHaveBeenCalledWith('b1', 'l1');
    expect(getListBudgetForecast).toHaveBeenCalledWith('b1', 'l1');
  });
});
