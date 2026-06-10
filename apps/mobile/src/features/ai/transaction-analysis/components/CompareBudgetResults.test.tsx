import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// Mock Firebase
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

// Mock dependencies. The default request() implementation invokes the passed
// service call (so individual tests can assert on the partial payload) and
// then runs onSuccess. Tests can override the implementation when they need
// to simulate failure.
const mockRequest = vi.fn(async (fn: any, opts: any) => {
  await fn({ correlationId: 'test-correlation-id' });
  opts?.onSuccess?.();
});
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));

const mockBudgetTrackerService = { saveItem: vi.fn(), updateItem: vi.fn() };
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

const { mockItemEditModalProps } = vi.hoisted(() => ({
  mockItemEditModalProps: vi.fn(),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/ItemEditModal',
  () => ({
    default: ({ isOpen, onClose, onSaved, item }: any) => {
      if (isOpen) mockItemEditModalProps({ item });
      return isOpen ? (
        <div data-testid="item-edit-modal">
          <button onClick={onClose}>Close</button>
          <button onClick={onSaved}>Save</button>
        </div>
      ) : null;
    },
  }),
);

// Mock NumberUtils
vi.mock('@my-eb-app/shared', async () => {
  const actual = await vi.importActual('@my-eb-app/shared');
  return {
    ...(actual as any),
    NumberUtils: {
      formatCurrency: (amt: number, _cur: string) =>
        `$${(Math.abs(amt) / 100).toFixed(2)}`,
    },
  };
});

import {
  CompareBudgetResults,
  buildCompareBudgetSummary,
} from './CompareBudgetResults';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';
import type {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';

const mockAccounts: Account[] = [
  { id: 'acc-1', nm: 'Checking', bal: 10000, sort: 100 } as Account,
];

const mockCategories: Category[] = [
  { id: 'cat-1', nm: 'Entertainment', typ: 'E' } as Category,
  {
    id: 'cat-subs',
    nm: 'Subscriptions',
    typ: 'E',
    children: [{ id: 'cat-streaming', nm: 'Streaming', typ: 'E' } as Category],
  } as Category,
  { id: 'cat-salary', nm: 'Salary', typ: 'I' } as Category,
];

const mockItems: Item[] = [
  {
    id: 'item-1',
    bgt: 'budget-1',
    nm: 'Netflix',
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    sort: 0,
    upd: '2026-01-01',
    sch: [
      { id: 'sch-1', amt: 1599, rep: true, weekly: false, evy: 1, dts: [1] },
    ],
  } as Item,
  {
    id: 'item-2',
    bgt: 'budget-1',
    nm: 'Gym Membership',
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    sort: 1,
    upd: '2026-01-01',
    sch: [
      { id: 'sch-2', amt: 5000, rep: true, weekly: false, evy: 1, dts: [1] },
    ],
  } as Item,
];

describe('CompareBudgetResults', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should show empty state when no suggestions', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(
      screen.getByText(
        'No adjustments needed. Your budget aligns with your recent transaction activity.',
      ),
    ).toBeTruthy();
  });

  it('should render new items with Add button', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [
        {
          nm: 'Spotify',
          amt: 999,
          freq: 'monthly',
          act: 'Checking',
          typ: 'E',
          reason: 'Found recurring charge',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Found 1 new item',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(screen.getByText('Spotify')).toBeTruthy();
    expect(screen.getByText('Found recurring charge')).toBeTruthy();
    expect(screen.getByText('Add')).toBeTruthy();
    // Header is derived from live counts now, not the static analysis.summary.
    expect(screen.getByText('Found 1 new charge.')).toBeTruthy();
  });

  it('should render income items with Income label', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [
        {
          nm: 'Salary',
          amt: 300000,
          freq: 'biweekly',
          act: 'Checking',
          typ: 'I',
          reason: 'Regular income',
        },
      ],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(screen.getByText(/Income/)).toBeTruthy();
  });

  describe('Update click → partial update payload (P2.7)', () => {
    it('sends only the schedules array and ver — no top-level Item fields like sort', async () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [],
        updates: [
          {
            itemId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [],
        summary: '',
      };

      // Give the existing item a `ver` so we can assert it carries through.
      const itemsWithVersion: Item[] = [
        { ...mockItems[0], ver: 7 } as Item,
        mockItems[1],
      ];

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={itemsWithVersion}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Update'));

      // Wait for the mock request to flush.
      await new Promise((r) => setTimeout(r, 0));

      expect(mockBudgetTrackerService.updateItem).toHaveBeenCalledTimes(1);
      const [itemId, partial, opts] =
        mockBudgetTrackerService.updateItem.mock.calls[0];
      expect(itemId).toBe('item-1');
      expect(opts).toEqual({ correlationId: 'test-correlation-id' });
      // Full schedules array (so the backend doesn't treat omitted ones as deleted),
      // with index-0 amt updated to the suggested value.
      expect(partial.sch).toEqual([
        { id: 'sch-1', amt: 2299, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      expect(partial.ver).toBe(7);
      // Top-level Item fields that legacy data could fail validation on must
      // not be sent.
      expect(partial.sort).toBeUndefined();
      expect(partial.id).toBeUndefined();
      expect(partial.bgt).toBeUndefined();
      expect(partial.upd).toBeUndefined();
      // saveItem must NOT be invoked — that's the path that previously failed
      // with "Validation failed".
      expect(mockBudgetTrackerService.saveItem).not.toHaveBeenCalled();
    });

    it('strips empty dts/dys arrays from schedules so the partial passes UpdateItemSchema', async () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [],
        updates: [
          {
            itemId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [],
        summary: '',
      };

      const itemsWithEmptyArrays: Item[] = [
        {
          ...mockItems[0],
          sch: [
            {
              id: 'sch-1',
              amt: 1599,
              rep: true,
              weekly: false,
              evy: 1,
              dts: [],
              dys: [],
            },
          ],
        } as Item,
      ];

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={itemsWithEmptyArrays}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Update'));
      await new Promise((r) => setTimeout(r, 0));

      const [, partial] = mockBudgetTrackerService.updateItem.mock.calls[0];
      expect(partial.sch[0]).not.toHaveProperty('dts');
      expect(partial.sch[0]).not.toHaveProperty('dys');
      expect(partial.sch[0].amt).toBe(2299);
    });
  });

  it('should render amount changes with Update and Review buttons', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [],
      updates: [
        {
          itemId: 'item-1',
          currentAmt: 1599,
          suggestedAmt: 2299,
          reason: 'Price increased',
        },
      ],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(screen.getByText('Netflix')).toBeTruthy();
    expect(screen.getByText('Price increased')).toBeTruthy();
    expect(screen.getByText('Update')).toBeTruthy();
    expect(screen.getByText('Review')).toBeTruthy();
  });

  it('wraps Review/Update buttons in the action-stack class so they render vertically', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [],
      updates: [
        {
          itemId: 'item-1',
          currentAmt: 1599,
          suggestedAmt: 2299,
          reason: 'Price increased',
        },
      ],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    const wrapper = screen
      .getByText('Update')
      .closest('.compare-budget-action-stack');
    expect(wrapper).not.toBeNull();
    expect(wrapper?.querySelector('ion-button')).not.toBeNull();
    // Both buttons share the wrapper
    expect(
      screen.getByText('Review').closest('.compare-budget-action-stack'),
    ).toBe(wrapper);
  });

  it('should render removals with Review button', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [],
      updates: [],
      removals: [{ itemId: 'item-2', reason: 'No transactions in 3 months' }],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(screen.getByText('Gym Membership')).toBeTruthy();
    expect(screen.getByText('No transactions in 3 months')).toBeTruthy();
    expect(screen.getByText('Review')).toBeTruthy();
  });

  it('should not render item content for invalid itemIds', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [],
      updates: [
        {
          itemId: 'nonexistent-id',
          currentAmt: 100,
          suggestedAmt: 200,
          reason: 'Ghost item',
        },
      ],
      removals: [{ itemId: 'also-nonexistent', reason: 'Ghost removal' }],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    // Section headers render (arrays are non-empty) but item content is null
    // since items.find() returns undefined for invalid IDs
    expect(screen.queryByText('Ghost item')).toBeNull();
    expect(screen.queryByText('Ghost removal')).toBeNull();
  });

  it('should open ItemEditModal when Add is clicked', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [
        {
          nm: 'Hulu',
          amt: 1799,
          freq: 'monthly',
          act: 'Checking',
          typ: 'E',
          reason: 'New sub',
        },
      ],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByTestId('item-edit-modal')).toBeTruthy();
  });

  describe('prefill category lookup', () => {
    it('resolves the AI-suggested cat name to the matching category id (nested)', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          {
            nm: 'Netflix',
            amt: 1599,
            freq: 'monthly',
            act: 'Checking',
            cat: 'Streaming',
            typ: 'E',
            reason: 'sub',
          },
        ],
        updates: [],
        removals: [],
        summary: '',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockItemEditModalProps.mock.calls[
          mockItemEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.item.cat).toBe('cat-streaming');
    });

    it('matches on type — an income item should NOT pick up an expense category of the same name', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          // Same name as an expense category but different type — should not match.
          {
            nm: 'Test',
            amt: 1000,
            freq: 'monthly',
            act: 'Checking',
            cat: 'Entertainment',
            typ: 'I',
            reason: 'x',
          },
        ],
        updates: [],
        removals: [],
        summary: '',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockItemEditModalProps.mock.calls[
          mockItemEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.item.cat).toBe('');
    });

    it('falls back to empty cat when the AI did not suggest one', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          {
            nm: 'Hulu',
            amt: 1799,
            freq: 'monthly',
            act: 'Checking',
            typ: 'E',
            reason: 'sub',
          },
        ],
        updates: [],
        removals: [],
        summary: '',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockItemEditModalProps.mock.calls[
          mockItemEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.item.cat).toBe('');
    });

    it('falls back to empty cat when the AI suggests a category name that does not exist locally', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          {
            nm: 'Hulu',
            amt: 1799,
            freq: 'monthly',
            act: 'Checking',
            cat: 'NonexistentCategory',
            typ: 'E',
            reason: 'sub',
          },
        ],
        updates: [],
        removals: [],
        summary: '',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockItemEditModalProps.mock.calls[
          mockItemEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.item.cat).toBe('');
    });
  });

  describe('live summary header (P2.3)', () => {
    it('formats counts using buildCompareBudgetSummary', () => {
      expect(buildCompareBudgetSummary(0, 0, 0)).toBe('');
      expect(buildCompareBudgetSummary(1, 0, 0)).toBe('Found 1 new charge.');
      expect(buildCompareBudgetSummary(2, 0, 0)).toBe('Found 2 new charges.');
      expect(buildCompareBudgetSummary(0, 1, 0)).toBe('Found 1 budget update.');
      expect(buildCompareBudgetSummary(0, 0, 1)).toBe('Found 1 inactive item.');
      expect(buildCompareBudgetSummary(3, 2, 0)).toBe(
        'Found 3 new charges and 2 budget updates.',
      );
      expect(buildCompareBudgetSummary(5, 5, 2)).toBe(
        'Found 5 new charges, 5 budget updates, and 2 inactive items.',
      );
    });

    it('updates the summary when an item is dismissed via Save', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          {
            nm: 'Hulu',
            amt: 1799,
            freq: 'monthly',
            act: 'Checking',
            typ: 'E',
            reason: 'New sub',
          },
          {
            nm: 'Spotify',
            amt: 999,
            freq: 'monthly',
            act: 'Checking',
            typ: 'E',
            reason: 'New sub',
          },
        ],
        updates: [
          {
            itemId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [],
        // Stale text from the original /analyze response — the UI should ignore it
        // and derive the summary from live counts instead.
        summary: 'Found 2 new charges and 1 budget update.',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      expect(
        screen.getByText('Found 2 new charges and 1 budget update.'),
      ).toBeTruthy();

      // Dismiss the first new item by saving it.
      fireEvent.click(screen.getAllByText('Add')[0]);
      fireEvent.click(screen.getByText('Save'));

      expect(
        screen.getByText('Found 1 new charge and 1 budget update.'),
      ).toBeTruthy();
    });

    it('hides the summary block when every item has been dismissed', () => {
      const analysis: BudgetAnalysisResponse = {
        newItems: [
          {
            nm: 'Hulu',
            amt: 1799,
            freq: 'monthly',
            act: 'Checking',
            typ: 'E',
            reason: 'New sub',
          },
        ],
        updates: [],
        removals: [],
        summary: 'Found 1 new charge.',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          items={mockItems}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      fireEvent.click(screen.getByText('Save'));

      expect(screen.queryByText(/Found/)).toBeNull();
    });
  });

  it('should dismiss new item after saving', () => {
    const analysis: BudgetAnalysisResponse = {
      newItems: [
        {
          nm: 'Hulu',
          amt: 1799,
          freq: 'monthly',
          act: 'Checking',
          typ: 'E',
          reason: 'New sub',
        },
      ],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        items={mockItems}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    fireEvent.click(screen.getByText('Add'));
    fireEvent.click(screen.getByText('Save'));

    // After saving, item should be dismissed → empty state
    expect(
      screen.getByText(
        'No adjustments needed. Your budget aligns with your recent transaction activity.',
      ),
    ).toBeTruthy();
  });
});
