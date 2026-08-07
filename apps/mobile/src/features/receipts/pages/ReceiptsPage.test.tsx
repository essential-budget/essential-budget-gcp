/**
 * ReceiptsPage navigation (slice 5a): opening a receipt from the list row
 * navigates to the full-page receipt detail route (replacing the old in-place
 * modal open).
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';

const {
  mockNavigate,
  mockReload,
  receiptsState,
  mockPrepareReceiptFiles,
  quotaState,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockReload: vi.fn(),
  receiptsState: {
    current: {
      receipts: [],
    } as {
      receipts: Array<Record<string, unknown>>;
      isLoading?: boolean;
      error?: string | null;
    },
  },
  mockPrepareReceiptFiles: vi.fn(),
  quotaState: {
    current: {
      limit: null as number | null,
      remaining: null as number | null,
      isPremium: true,
      canScan: true,
    },
  },
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('../hooks/useReceipts', () => ({
  useReceipts: () => ({
    receipts: receiptsState.current.receipts,
    isLoading: receiptsState.current.isLoading ?? false,
    error: receiptsState.current.error ?? null,
    hasMore: false,
    loadMore: vi.fn(),
    insertReceipt: vi.fn(),
    reload: mockReload,
    query: {},
    setQuery: vi.fn(),
    isFiltered: false,
  }),
}));
vi.mock('../hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    captureFromCamera: vi.fn(),
    pickFromLibrary: vi.fn(),
    pickFiles: vi.fn(),
    captureLongReceipt: vi.fn(),
  }),
  prepareReceiptFiles: mockPrepareReceiptFiles,
}));
// Stubbed: the menu's platform branching is covered by ScanReceiptMenu.test.tsx.
vi.mock('../components/ScanReceiptMenu', () => ({
  default: ({ isOpen }: { isOpen: boolean }) => (
    <div data-testid="scan-menu" data-open={String(isOpen)} />
  ),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
  APP_TOAST_POSITION: 'top',
  APP_TOAST_CSS_CLASS: 'app-toast-top-left',
}));
vi.mock('../hooks/useReceiptBatchUpload', () => ({
  useReceiptBatchUpload: () => ({
    isRunning: false,
    progress: null,
    startBatch: vi.fn(),
  }),
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getQuota: vi.fn(() => Promise.resolve(quotaState.current)),
    detach: vi.fn(),
    upload: vi.fn(),
  },
}));
vi.mock('../sharing/useReceiptSharing', () => ({
  useReceiptSharing: () => ({ settings: null, setEnabled: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: () => <div data-testid="toolbar" />,
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: () => <button />,
}));
vi.mock('@/core/components/EmptyListMessage/EmptyListMessage', () => ({
  default: () => <div data-testid="empty" />,
}));
vi.mock('../components/ReceiptListItem', () => ({
  default: ({
    receipt,
    onClick,
  }: {
    receipt: { id: string };
    onClick: () => void;
  }) => (
    <button data-testid={`row-${receipt.id}`} onClick={onClick}>
      {receipt.id}
    </button>
  ),
}));
vi.mock('../components/BatchTriageModal', () => ({ default: () => null }));
vi.mock('../components/TaxReportModal', () => ({ default: () => null }));
vi.mock('../components/ReceiptsFilterModal', () => ({ default: () => null }));
vi.mock('../components/FirstScanSharePrompt', () => ({ default: () => null }));
// Stubbed: the benefits copy is covered by ReceiptScanBenefits.test.tsx, and
// its accordion deps aren't in this file's narrowed @ionic/react mock.
vi.mock('../components/ReceiptScanBenefits', () => ({
  default: () => <div data-testid="scan-benefits" />,
}));
// Stubbed with prop capture: the journey card's own states are covered by
// ReceiptJourneyCard.test.tsx; here we pin the page-level wiring.
vi.mock('../components/ReceiptJourneyCard', () => ({
  default: (props: { budgetId: string; pendingParseCount: number }) => (
    <div
      data-testid="journey-card-stub"
      data-budget-id={props.budgetId}
      data-pending={String(props.pendingParseCount)}
    />
  ),
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({ SubscribeToPremiumModal: () => null }),
);
vi.mock('ionicons/icons', () => ({
  addOutline: 'a',
  cloudUploadOutline: 'b',
  barChartOutline: 'e',
  documentTextOutline: 'f',
  funnelOutline: 'g',
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span data-testid="ion-spinner" />,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonContent: ({ children, ...p }: any) => (
    <div data-testid="receipts-content" {...p}>
      {children}
    </div>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonProgressBar: () => null,
  IonChip: ({ children, onClick, ...p }: any) => (
    <button data-testid={p['data-testid']} onClick={onClick}>
      {children}
    </button>
  ),
  IonInfiniteScroll: ({ children }: any) => <div>{children}</div>,
  IonInfiniteScrollContent: () => null,
  IonActionSheet: () => null,
  IonToast: () => null,
}));

import ReceiptsPage from './ReceiptsPage';
import { receiptApiService } from '../services/ReceiptApiService';

const detailPath = (id: string) => `/tracker/budget/b1/receipts/${id}`;

beforeEach(() => {
  mockNavigate.mockReset();
  mockReload.mockReset();
  vi.mocked(receiptApiService.getQuota).mockClear();
  receiptsState.current = { receipts: [] };
  mockPrepareReceiptFiles.mockReset().mockResolvedValue([]);
  quotaState.current = {
    limit: null,
    remaining: null,
    isPremium: true,
    canScan: true,
  };
});

const dropFile = () => {
  const file = new File(['x'], 'receipt.jpg', { type: 'image/jpeg' });
  fireEvent.drop(screen.getByTestId('receipts-content'), {
    dataTransfer: { files: [file], types: ['Files'] },
  });
  return file;
};

it('shows the loading spinner (not a blank list) during the initial load', () => {
  receiptsState.current = { receipts: [], isLoading: true };
  render(<ReceiptsPage />);
  expect(screen.getByTestId('receipts-loading')).toBeTruthy();
  // Neither the empty-state nor an empty bare list renders while loading.
  expect(screen.queryByTestId('empty')).toBeNull();
});

it('shows the error with a Try again retry when the list failed with nothing loaded', () => {
  receiptsState.current = {
    receipts: [],
    error: 'Failed to load receipts',
  };
  render(<ReceiptsPage />);
  expect(screen.getByTestId('receipts-error')).toBeTruthy();
  expect(screen.queryByTestId('empty')).toBeNull();
  fireEvent.click(screen.getByText('Try again'));
  expect(mockReload).toHaveBeenCalled();
});

it('shows the empty message only when loaded and error-free', () => {
  receiptsState.current = { receipts: [] };
  render(<ReceiptsPage />);
  expect(screen.getByTestId('empty')).toBeTruthy();
  expect(screen.queryByTestId('receipts-loading')).toBeNull();
});

it('renders the journey card above the list with the route budget and live pending count', () => {
  receiptsState.current = {
    receipts: [
      { id: 'r1', pst: 'P', review: false, ver: 1 },
      { id: 'r2', pst: 'C', review: false, ver: 1 },
    ],
  };
  render(<ReceiptsPage />);
  const card = screen.getByTestId('journey-card-stub');
  expect(card.getAttribute('data-budget-id')).toBe('b1');
  expect(card.getAttribute('data-pending')).toBe('1');
});

it('navigates to the receipt detail page when a list row is tapped', () => {
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 1 }],
  };
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('row-r1'));
  expect(mockNavigate).toHaveBeenCalledWith(detailPath('r1'));
});

it('does not refetch quota when the initial receipt list hydrates without pending parses', async () => {
  const { rerender } = render(<ReceiptsPage />);

  await waitFor(() =>
    expect(receiptApiService.getQuota).toHaveBeenCalledTimes(1),
  );

  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 1 }],
  };
  rerender(<ReceiptsPage />);

  await act(async () => {});
  expect(receiptApiService.getQuota).toHaveBeenCalledTimes(1);
});

it('refreshes quota when pending receipt parses enter or leave the list', async () => {
  const { rerender } = render(<ReceiptsPage />);

  await waitFor(() =>
    expect(receiptApiService.getQuota).toHaveBeenCalledTimes(1),
  );

  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'P', review: false, ver: 1 }],
  };
  rerender(<ReceiptsPage />);
  await waitFor(() =>
    expect(receiptApiService.getQuota).toHaveBeenCalledTimes(2),
  );

  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 2 }],
  };
  rerender(<ReceiptsPage />);
  await waitFor(() =>
    expect(receiptApiService.getQuota).toHaveBeenCalledTimes(3),
  );
});

it('prepares a file dropped onto the page for upload', async () => {
  render(<ReceiptsPage />);
  const file = dropFile();
  await waitFor(() =>
    expect(mockPrepareReceiptFiles).toHaveBeenCalledWith([file], 'file'),
  );
});

it('ignores a drag that carries no files', () => {
  render(<ReceiptsPage />);
  fireEvent.drop(screen.getByTestId('receipts-content'), {
    dataTransfer: { files: [], types: ['text/plain'] },
  });
  expect(mockPrepareReceiptFiles).not.toHaveBeenCalled();
});

it('routes a dropped file to the upgrade paywall when a free user is at their scan cap', async () => {
  quotaState.current = {
    limit: 5,
    remaining: 0,
    isPremium: false,
    canScan: false,
  };
  render(<ReceiptsPage />);
  // Flush the on-mount quota fetch so the cap gate sees the free-at-cap state.
  await act(async () => {});

  dropFile();
  await act(async () => {});
  // Gated before any upload work: the paywall opens instead.
  expect(mockPrepareReceiptFiles).not.toHaveBeenCalled();
});
