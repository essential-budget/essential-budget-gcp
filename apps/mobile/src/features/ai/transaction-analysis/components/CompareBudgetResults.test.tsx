import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// Mock Firebase
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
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

const mockBudgetTrackerService = { saveFlow: vi.fn(), updateFlow: vi.fn() };
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

const { mockFlowEditModalProps } = vi.hoisted(() => ({
  mockFlowEditModalProps: vi.fn(),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({ isOpen, onClose, onSaved, flow }: any) => {
      if (isOpen) mockFlowEditModalProps({ flow });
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
import {
  BudgetAnalysisResponseSchema,
  type BudgetAnalysisResponse,
} from '@my-eb-app/shared';
// The backend compute function's response for the R004.2 main fixture.
import firstOccurrenceFixtureJson from '../../../../../../../packages/shared/src/__fixtures__/compare-budget-first-occurrences.response.json';
import type {
  Flow,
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

const mockFlows: Flow[] = [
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
  } as Flow,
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
  } as Flow,
];

describe('CompareBudgetResults', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should show empty state when no suggestions', () => {
    const analysis: BudgetAnalysisResponse = {
      newFlows: [],
      updates: [],
      removals: [],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        flows={mockFlows}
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
      newFlows: [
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
        flows={mockFlows}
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
      newFlows: [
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
        flows={mockFlows}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    expect(screen.getByText(/Income/)).toBeTruthy();
  });

  describe('Update click → partial update payload (P2.7)', () => {
    it('sends only the schedules array and ver — no top-level Flow fields like sort', async () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [],
        updates: [
          {
            flowId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [],
        summary: '',
      };

      // Give the existing item a `ver` so we can assert it carries through.
      const flowsWithVersion: Flow[] = [
        { ...mockFlows[0], ver: 7 } as Flow,
        mockFlows[1],
      ];

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          flows={flowsWithVersion}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Update'));

      // Wait for the mock request to flush.
      await new Promise((r) => setTimeout(r, 0));

      expect(mockBudgetTrackerService.updateFlow).toHaveBeenCalledTimes(1);
      const [flowId, partial, opts] =
        mockBudgetTrackerService.updateFlow.mock.calls[0];
      expect(flowId).toBe('item-1');
      expect(opts).toEqual({ correlationId: 'test-correlation-id' });
      // Full schedules array (so the backend doesn't treat omitted ones as deleted),
      // with index-0 amt updated to the suggested value.
      expect(partial.sch).toEqual([
        { id: 'sch-1', amt: 2299, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      expect(partial.ver).toBe(7);
      // Top-level Flow fields that legacy data could fail validation on must
      // not be sent.
      expect(partial.sort).toBeUndefined();
      expect(partial.id).toBeUndefined();
      expect(partial.bgt).toBeUndefined();
      expect(partial.upd).toBeUndefined();
      // saveFlow must NOT be invoked — that's the path that previously failed
      // with "Validation failed".
      expect(mockBudgetTrackerService.saveFlow).not.toHaveBeenCalled();
    });

    it('strips empty dts/dys arrays from schedules so the partial passes UpdateFlowSchema', async () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [],
        updates: [
          {
            flowId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [],
        summary: '',
      };

      const flowsWithEmptyArrays: Flow[] = [
        {
          ...mockFlows[0],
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
        } as Flow,
      ];

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          flows={flowsWithEmptyArrays}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Update'));
      await new Promise((r) => setTimeout(r, 0));

      const [, partial] = mockBudgetTrackerService.updateFlow.mock.calls[0];
      expect(partial.sch[0]).not.toHaveProperty('dts');
      expect(partial.sch[0]).not.toHaveProperty('dys');
      expect(partial.sch[0].amt).toBe(2299);
    });
  });

  it('should render amount changes with Update and Review buttons', () => {
    const analysis: BudgetAnalysisResponse = {
      newFlows: [],
      updates: [
        {
          flowId: 'item-1',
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
        flows={mockFlows}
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
      newFlows: [],
      updates: [
        {
          flowId: 'item-1',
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
        flows={mockFlows}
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
      newFlows: [],
      updates: [],
      removals: [{ flowId: 'item-2', reason: 'No transactions in 3 months' }],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        flows={mockFlows}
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
      newFlows: [],
      updates: [
        {
          flowId: 'nonexistent-id',
          currentAmt: 100,
          suggestedAmt: 200,
          reason: 'Ghost item',
        },
      ],
      removals: [{ flowId: 'also-nonexistent', reason: 'Ghost removal' }],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        flows={mockFlows}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    // Section headers render (arrays are non-empty) but item content is null
    // since items.find() returns undefined for invalid IDs
    expect(screen.queryByText('Ghost item')).toBeNull();
    expect(screen.queryByText('Ghost removal')).toBeNull();
  });

  it('Review opens the FlowEditModal with the mapped flow and dismisses the row on close', () => {
    const analysis: BudgetAnalysisResponse = {
      newFlows: [],
      updates: [
        {
          flowId: 'item-1',
          currentAmt: 1599,
          suggestedAmt: 2299,
          reason: 'Price increased',
        },
      ],
      removals: [{ flowId: 'item-2', reason: 'No transactions in 3 months' }],
      summary: '',
    };

    render(
      <CompareBudgetResults
        analysis={analysis}
        accounts={mockAccounts}
        categories={mockCategories}
        flows={mockFlows}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    // Review on the amount-change row opens the editor with the REAL flow
    // (the reviewFlow lookup, not the new-flow prefill).
    fireEvent.click(screen.getAllByText('Review')[0]);
    expect(screen.getByTestId('item-edit-modal')).toBeTruthy();
    const lastCall =
      mockFlowEditModalProps.mock.calls[
        mockFlowEditModalProps.mock.calls.length - 1
      ][0];
    expect(lastCall.flow.id).toBe('item-1');

    // Closing dismisses the reviewed row; the removal row is still there.
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByText('Price increased')).toBeNull();
    expect(screen.getByText('No transactions in 3 months')).toBeTruthy();

    // Review on the removal row opens the editor with that flow.
    fireEvent.click(screen.getByText('Review'));
    const removalCall =
      mockFlowEditModalProps.mock.calls[
        mockFlowEditModalProps.mock.calls.length - 1
      ][0];
    expect(removalCall.flow.id).toBe('item-2');
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByText('No transactions in 3 months')).toBeNull();
  });

  it('should open FlowEditModal when Add is clicked', () => {
    const analysis: BudgetAnalysisResponse = {
      newFlows: [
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
        flows={mockFlows}
        budgetId="budget-1"
        currency="USD"
      />,
    );

    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByTestId('item-edit-modal')).toBeTruthy();

    // Closing WITHOUT saving keeps the suggestion row (only Save dismisses).
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByTestId('item-edit-modal')).toBeNull();
    expect(screen.getByText('Hulu')).toBeTruthy();
  });

  describe('prefill category lookup', () => {
    it('resolves the AI-suggested cat name to the matching category id (nested)', () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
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
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockFlowEditModalProps.mock.calls[
          mockFlowEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.flow.cat).toBe('cat-streaming');
    });

    it('matches on type — an income item should NOT pick up an expense category of the same name', () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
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
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockFlowEditModalProps.mock.calls[
          mockFlowEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.flow.cat).toBe('');
    });

    it('falls back to empty cat when the AI did not suggest one', () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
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
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockFlowEditModalProps.mock.calls[
          mockFlowEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.flow.cat).toBe('');
    });

    it('falls back to empty cat when the AI suggests a category name that does not exist locally', () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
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
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      fireEvent.click(screen.getByText('Add'));
      const lastCall =
        mockFlowEditModalProps.mock.calls[
          mockFlowEditModalProps.mock.calls.length - 1
        ][0];
      expect(lastCall.flow.cat).toBe('');
    });
  });

  describe('Flow copy (Item -> Flow rename, slice 3.3)', () => {
    it('section headers and the update toast context speak Flow', async () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
          {
            nm: 'Spotify',
            amt: 999,
            freq: 'monthly',
            act: 'Checking',
            typ: 'E',
            reason: 'Found recurring charge',
          },
        ],
        updates: [
          {
            flowId: 'item-1',
            currentAmt: 1599,
            suggestedAmt: 2299,
            reason: 'Price increased',
          },
        ],
        removals: [{ flowId: 'item-2', reason: 'No transactions' }],
        summary: '',
      };

      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

      expect(screen.getByText('New Flows')).toBeTruthy();
      expect(screen.getByText('Flows to Review')).toBeTruthy();
      expect(
        screen.getByText('These flows may no longer be active.'),
      ).toBeTruthy();
      expect(screen.queryByText('New Items')).toBeNull();
      expect(screen.queryByText('Items to Review')).toBeNull();
      expect(screen.queryByText(/budget items?/i)).toBeNull();

      // Accepting an update reports the flow-worded toast context.
      fireEvent.click(screen.getByText('Update'));
      await new Promise((r) => setTimeout(r, 0));
      const [, opts] = mockRequest.mock.calls[0];
      expect(opts.context).toBe('update flow amount');
    });
  });

  describe('live summary header (P2.3)', () => {
    it('formats counts using buildCompareBudgetSummary', () => {
      expect(buildCompareBudgetSummary(0, 0, 0)).toBe('');
      expect(buildCompareBudgetSummary(1, 0, 0)).toBe('Found 1 new charge.');
      expect(buildCompareBudgetSummary(2, 0, 0)).toBe('Found 2 new charges.');
      expect(buildCompareBudgetSummary(0, 1, 0)).toBe('Found 1 budget update.');
      expect(buildCompareBudgetSummary(0, 0, 1)).toBe('Found 1 inactive flow.');
      expect(buildCompareBudgetSummary(3, 2, 0)).toBe(
        'Found 3 new charges and 2 budget updates.',
      );
      expect(buildCompareBudgetSummary(5, 5, 2)).toBe(
        'Found 5 new charges, 5 budget updates, and 2 inactive flows.',
      );
    });

    it('updates the summary when an item is dismissed via Save', () => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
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
            flowId: 'item-1',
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
          flows={mockFlows}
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
        newFlows: [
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
          flows={mockFlows}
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
      newFlows: [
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
        flows={mockFlows}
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

  describe('stream suggestion prefill schedules (shared prefill builder)', () => {
    const renderStream = (freq: 'monthly' | 'biweekly') => {
      const analysis: BudgetAnalysisResponse = {
        newFlows: [
          {
            nm: 'Payroll',
            amt: 300000,
            freq,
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
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );
      fireEvent.click(screen.getByText('Add'));
      const calls = mockFlowEditModalProps.mock.calls;
      return calls[calls.length - 1][0].flow as Flow;
    };

    it('monthly keeps the 1st-of-month default', () => {
      const flow = renderStream('monthly');
      expect(flow.sch[0]).toMatchObject({ weekly: false, evy: 1, dts: [1] });
      expect(flow.act).toBe('acc-1');
    });

    it('biweekly is a weekly schedule every 2 weeks with a weekday', () => {
      const flow = renderStream('biweekly');
      expect(flow.sch[0]).toMatchObject({ weekly: true, evy: 2, dys: [2] });
      expect(flow.sch[0]).not.toHaveProperty('dts');
    });
  });

  describe('Seen Once group (payments seen once, R004)', () => {
    const fixture = BudgetAnalysisResponseSchema.parse(
      firstOccurrenceFixtureJson,
    );
    const renderAnalysis = (analysis: BudgetAnalysisResponse) =>
      render(
        <CompareBudgetResults
          analysis={analysis}
          accounts={mockAccounts}
          categories={mockCategories}
          flows={mockFlows}
          budgetId="budget-1"
          currency="USD"
        />,
      );

    it('renders the shared backend response and rebuilds its summary live', () => {
      renderAnalysis(fixture);

      expect(screen.getByText('Seen Once')).toBeTruthy();
      for (const c of fixture.firstOccurrences ?? []) {
        expect(screen.getByText(c.nm)).toBeTruthy();
      }
      // The live header counts the candidates the same way the backend did.
      expect(screen.getByText(fixture.summary)).toBeTruthy();

      fireEvent.click(screen.getAllByText('Not recurring')[0]);
      expect(
        screen.getByText(
          'Found 1 new charge, 1 inactive flow, and 3 payments seen once.',
        ),
      ).toBeTruthy();
      expect(mockBudgetTrackerService.saveFlow).not.toHaveBeenCalled();
    });

    it('is not empty while a candidate remains, and empties once all are dismissed', () => {
      const [first, second] = fixture.firstOccurrences ?? [];
      renderAnalysis({
        newFlows: [],
        updates: [],
        removals: [],
        summary: '',
        firstOccurrences: [first, second],
      });

      expect(screen.queryByText('Budget Up to Date')).toBeNull();
      expect(screen.getByText('Found 2 payments seen once.')).toBeTruthy();

      fireEvent.click(screen.getAllByText('Not recurring')[0]);
      expect(screen.getByText('Found 1 payment seen once.')).toBeTruthy();
      fireEvent.click(screen.getByText('Not recurring'));

      expect(screen.getByText('Budget Up to Date')).toBeTruthy();
      expect(screen.queryByText('Seen Once')).toBeNull();
    });

    it('passes the truncation flag through to the group', () => {
      renderAnalysis({ ...fixture, firstOccurrencesTruncated: true });
      expect(screen.getByText('Showing the 100 most recent.')).toBeTruthy();
    });

    it('shows no group when the analysis carries no candidates', () => {
      renderAnalysis({ ...fixture, firstOccurrences: undefined });
      expect(screen.queryByText('Seen Once')).toBeNull();
      expect(screen.queryByText('Not recurring')).toBeNull();
    });
  });
});
