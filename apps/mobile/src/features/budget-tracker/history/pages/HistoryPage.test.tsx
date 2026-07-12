/**
 * HistoryPage over a fake facade (heavy children stubbed): the page loads
 * history entries through getHistoryItemsWithCursor, and viewing an entry
 * passes the matching parent FLOW to HistoryViewModal via the entry's
 * `flowId` wire key (renamed from `itmId` with the DB column in slice 6.1).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';

const { mockService, mockSetConfig, viewModalProps } = vi.hoisted(() => ({
  mockSetConfig: vi.fn(),
  viewModalProps: { current: null as any },
  mockService: {
    flows$: null as any,
    accounts$: null as any,
    categories$: null as any,
    getHistoryItemsWithCursor: vi.fn(),
    canUndoHistoryItem: vi.fn(async () => ({ canUndo: true })),
    undoHistoryItem: vi.fn(async () => undefined),
    historyRefreshTrigger$: null as any,
    historyItemsRemoved$: null as any,
    historyItemsAdded$: null as any,
  },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService, currency: 'USD' }),
}));
vi.mock('@/core/contexts/DateFormatContext', () => ({
  useDateFormatContext: () => ({ dateFormat: 'MM/dd/yyyy' }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: mockSetConfig }),
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: null })),
    set: vi.fn(async () => undefined),
  },
}));
vi.mock('@/features/budget-tracker/history/components/HistoryGrid', () => ({
  __esModule: true,
  default: () => <div data-testid="history-grid" />,
  getHistoryColumns: () => [
    { field: 'nm', headerName: 'Name' },
    { field: 'flowNm', headerName: 'Flow' },
  ],
}));
vi.mock(
  '@/features/budget-tracker/history/components/HistoryToolbar',
  async () => {
    const React = await import('react');
    return {
      __esModule: true,
      default: React.forwardRef(
        (
          props: {
            historyItems: Array<{ id: string }>;
            onViewItem: (i: unknown) => void;
            onOpenFilterModal: () => void;
          },
          _ref: unknown,
        ) => (
          <>
            <button
              data-testid="view-first"
              onClick={() => props.onViewItem(props.historyItems[0])}
            >
              view first ({props.historyItems.length})
            </button>
            <button
              data-testid="open-filter"
              onClick={() => props.onOpenFilterModal()}
            />
          </>
        ),
      ),
    };
  },
);
vi.mock(
  '@/features/budget-tracker/history/components/HistoryViewModal',
  () => ({
    __esModule: true,
    default: (props: {
      isOpen: boolean;
      parentItem?: { nm?: string };
      historyItemId?: string;
    }) => {
      viewModalProps.current = props;
      return props.isOpen ? (
        <div data-testid="view-modal">
          parent:{props.parentItem?.nm ?? 'none'}
        </div>
      ) : null;
    },
  }),
);
vi.mock(
  '@/features/budget-tracker/history/components/HistoryUndoConfirmDialog',
  () => ({ __esModule: true, default: () => null }),
);
vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: (props: { isOpen: boolean; children?: React.ReactNode }) =>
    props.isOpen ? (
      <div data-testid="filter-modal">{props.children}</div>
    ) : null,
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
  useVisibilityGate: () => (_key: string, fn: () => void) => fn(),
}));

import HistoryPage from './HistoryPage';

const historyEntry = {
  id: 'hist-1',
  sts: 'R',
  dt: new Date('2026-07-01T12:00:00Z'),
  flowId: 'flow-1', // wire key renamed from itmId with the DB column (6.1)
  pos: 2,
  due: new Date('2026-07-01T12:00:00Z'),
  nm: 'Rent',
  amt: 120000,
  catId: 'cat-1',
  catTyp: 'E',
  catNm: 'Housing',
  upd: '2026-07-01T12:00:00.000Z',
};

describe('HistoryPage (slice 6.1: parent flow lookup via flowId)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockService.flows$ = new BehaviorSubject([
      { id: 'flow-1', nm: 'Rent flow', act: 'a1', cat: 'cat-1' },
      { id: 'flow-2', nm: 'Other flow', act: 'a1', cat: 'cat-1' },
    ]);
    mockService.accounts$ = new BehaviorSubject([]);
    mockService.categories$ = new BehaviorSubject([]);
    mockService.historyRefreshTrigger$ = new BehaviorSubject(0);
    mockService.historyItemsRemoved$ = new BehaviorSubject([]);
    mockService.historyItemsAdded$ = new BehaviorSubject([]);
    mockService.getHistoryItemsWithCursor = vi.fn(async () => ({
      items: [historyEntry],
      hasMoreRows: false,
      cursor: null,
    }));
  });

  it('loads history entries and shows the grid once rows arrive', async () => {
    render(<HistoryPage />);
    await waitFor(() =>
      expect(screen.getByTestId('view-first')).toHaveTextContent(
        'view first (1)',
      ),
    );
    expect(mockService.getHistoryItemsWithCursor).toHaveBeenCalled();
  });

  it('passes the parent FLOW matched by the entry flowId to the view modal', async () => {
    render(<HistoryPage />);
    await waitFor(() =>
      expect(screen.getByTestId('view-first')).toHaveTextContent(
        'view first (1)',
      ),
    );
    fireEvent.click(screen.getByTestId('view-first'));
    await waitFor(() =>
      expect(screen.getByTestId('view-modal')).toHaveTextContent(
        'parent:Rent flow',
      ),
    );
    expect(viewModalProps.current.historyItemId).toBe('hist-1');
  });

  it('passes no parent when the entry references a vanished flow', async () => {
    mockService.getHistoryItemsWithCursor = vi.fn(async () => ({
      items: [{ ...historyEntry, flowId: 'gone' }],
      hasMoreRows: false,
      cursor: null,
    }));
    render(<HistoryPage />);
    await waitFor(() =>
      expect(screen.getByTestId('view-first')).toHaveTextContent(
        'view first (1)',
      ),
    );
    fireEvent.click(screen.getByTestId('view-first'));
    await waitFor(() =>
      expect(screen.getByTestId('view-modal')).toHaveTextContent('parent:none'),
    );
  });
});

describe('HistoryPage streams and status filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockService.flows$ = new BehaviorSubject([
      { id: 'flow-1', nm: 'Rent flow', act: 'a1', cat: 'cat-1' },
    ]);
    mockService.accounts$ = new BehaviorSubject([]);
    mockService.categories$ = new BehaviorSubject([]);
    mockService.historyRefreshTrigger$ = new BehaviorSubject(0);
    mockService.historyItemsRemoved$ = new BehaviorSubject([]);
    mockService.historyItemsAdded$ = new BehaviorSubject([]);
    mockService.getHistoryItemsWithCursor = vi.fn(async () => ({
      items: [historyEntry],
      hasMore: false,
    }));
  });

  it('logs and survives a flows$ stream error', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const erroring = new BehaviorSubject([]);
    mockService.flows$ = erroring;

    render(<HistoryPage />);
    await act(async () => {
      erroring.error(new Error('stream down'));
    });

    expect(consoleError).toHaveBeenCalledWith(
      'Error loading flows:',
      expect.any(Error),
    );
    consoleError.mockRestore();
  });

  it('appends only status-matching entries from historyItemsAdded$', async () => {
    render(<HistoryPage />);
    await waitFor(() =>
      expect(screen.getByTestId('view-first').textContent).toContain('(1)'),
    );

    await act(async () => {
      mockService.historyItemsAdded$.next([
        { ...historyEntry, id: 'hist-2', sts: 'R' }, // matches default filter
        { ...historyEntry, id: 'hist-3', sts: 'X' }, // no such status selected
      ]);
    });

    expect(screen.getByTestId('view-first').textContent).toContain('(2)');
  });

  it('toggling a status in the filter modal reloads with the new filter', async () => {
    render(<HistoryPage />);
    await waitFor(() =>
      expect(screen.getByTestId('view-first').textContent).toContain('(1)'),
    );
    const initialCalls =
      mockService.getHistoryItemsWithCursor.mock.calls.length;

    fireEvent.click(screen.getByTestId('open-filter'));
    await screen.findByTestId('filter-modal');
    fireEvent.click(screen.getByText('Resolved'));
    fireEvent.click(screen.getByText('Deleted'));

    await waitFor(() => {
      expect(
        mockService.getHistoryItemsWithCursor.mock.calls.length,
      ).toBeGreaterThan(initialCalls);
    });
    // Both statuses toggled OFF; the reload no longer filters on them.
    const lastArgs = mockService.getHistoryItemsWithCursor.mock.lastCall![0];
    expect(JSON.stringify(lastArgs)).not.toContain('"R"');
  });
});
