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
  cleanup,
} from '@testing-library/react';

const {
  mockNavigate,
  mockReload,
  receiptsState,
  mockPrepareReceiptFiles,
  quotaState,
  mockPresentToast,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockReload: vi.fn(),
  mockPresentToast: vi.fn(),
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
      attemptsRemaining: null as number | null,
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
  useAppToast: () => ({ present: mockPresentToast }),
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
const permissionState = vi.hoisted(() => ({ isReadOnly: false }));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: permissionState.isReadOnly }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
// The toolbar stub renders its pinned right content (the page's two primary
// actions: Sync, Scan) AND the center content (the allowance/blocked notice
// line), so the page-level wiring of both slots is observable.
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({
    rightContent,
    centerContent,
  }: {
    rightContent?: React.ReactNode;
    centerContent?: React.ReactNode;
  }) => (
    <div data-testid="toolbar">
      {centerContent}
      {rightContent}
    </div>
  ),
}));
// Pass through the disabled/tooltip/testId wiring so the premium
// out-of-credits state of the Scan button is observable.
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({
    testId,
    title,
    disabled,
    onClick,
  }: {
    testId?: string;
    title?: string;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button
      data-testid={testId}
      title={title}
      disabled={disabled}
      onClick={onClick}
    />
  ),
}));
vi.mock('@/core/components/EmptyListMessage/EmptyListMessage', () => ({
  default: ({
    action,
  }: {
    action?: {
      label: string;
      onClick: () => void;
      disabled?: boolean;
      title?: string;
    };
  }) => (
    <div data-testid="empty">
      {action && (
        <button
          data-testid="empty-action"
          disabled={action.disabled}
          title={action.title}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
    </div>
  ),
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
// Stubbed with prop capture: the sync button's own behavior is covered by
// ReceiptBudgetSyncButton.test.tsx; here we pin the page-level wiring.
vi.mock('../components/ReceiptBudgetSyncButton', () => ({
  default: (props: { budgetId: string }) => (
    <div data-testid="sync-button-stub" data-budget-id={props.budgetId} />
  ),
}));
// The sync flow (S7) is covered by its own suites (useReceiptBudgetSync /
// ReceiptSyncPanel / BuildReviewModal); page tests keep it inert.
vi.mock('../hooks/useReceiptBudgetSync', () => ({
  useReceiptBudgetSync: () => ({
    state: { kind: 'idle' },
    isBusy: false,
    subscriptionRequired: false,
    clearSubscriptionRequired: () => {},
    start: () => {},
    confirmStart: () => {},
    retry: () => {},
    dismiss: () => {},
    closeReview: () => {},
    handleApplied: () => {},
  }),
}));
vi.mock('../components/ReceiptSyncPanel', () => ({
  default: (props: { budgetId: string }) => (
    <div data-testid="sync-panel-stub" data-budget-id={props.budgetId} />
  ),
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({ SubscribeToPremiumModal: () => null }),
);
// The purchase modal (D8) renders a marker when open and exposes onClose so
// the close -> quota-refetch wiring is observable.
vi.mock('@/features/credits', () => ({
  AddAiCreditsModal: ({
    isOpen,
    onClose,
  }: {
    isOpen: boolean;
    onClose: () => void;
  }) =>
    isOpen ? (
      <button data-testid="add-ai-credits-modal" onClick={onClose} />
    ) : null,
}));
vi.mock('ionicons/icons', () => ({
  receiptOutline: 'receipt-outline',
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
  IonButton: ({ children, onClick, ...p }: any) => (
    <button onClick={onClick} data-testid={p['data-testid']}>
      {children}
    </button>
  ),
  IonContent: ({ children, ...p }: any) => (
    <div data-testid="receipts-content" {...p}>
      {children}
    </div>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children, ...p }: any) => (
    <span data-testid={p['data-testid']}>{children}</span>
  ),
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
import { OUT_OF_AI_CREDITS_NOTICE } from '../utils/scanQuota';
import { receiptApiService } from '../services/ReceiptApiService';

const detailPath = (id: string) => `/tracker/budget/b1/receipts/${id}`;

beforeEach(() => {
  mockNavigate.mockReset();
  mockReload.mockReset();
  mockPresentToast.mockReset();
  vi.mocked(receiptApiService.getQuota).mockClear();
  receiptsState.current = { receipts: [] };
  mockPrepareReceiptFiles.mockReset().mockResolvedValue([]);
  quotaState.current = {
    limit: null,
    remaining: null,
    attemptsRemaining: null,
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

it('the empty state offers Scan a receipt with the toolbar gates: hidden read-only, disabled out of credits', async () => {
  receiptsState.current = { receipts: [] };
  // Editor with credits: the action is there and enabled.
  render(<ReceiptsPage />);
  await act(async () => {});
  expect(screen.getByTestId('empty-action')).not.toBeDisabled();
  expect(screen.getByTestId('empty-action').textContent).toBe('Scan a receipt');
  cleanup();

  // Premium with no AI credits: present but disabled, like the Scan button.
  quotaState.current = {
    limit: null,
    remaining: null,
    attemptsRemaining: null,
    isPremium: true,
    canScan: false,
  };
  render(<ReceiptsPage />);
  await act(async () => {});
  expect(screen.getByTestId('empty-action')).toBeDisabled();
  // ...and says why, like the toolbar button.
  expect(screen.getByTestId('empty-action')).toHaveAttribute(
    'title',
    OUT_OF_AI_CREDITS_NOTICE,
  );
  cleanup();

  // A read-only viewer of a shared budget gets no scan entry point at all.
  quotaState.current = {
    ...quotaState.current,
    isPremium: false,
    canScan: true,
  };
  permissionState.isReadOnly = true;
  try {
    render(<ReceiptsPage />);
    await act(async () => {});
    expect(screen.getByTestId('empty')).toBeTruthy();
    expect(screen.queryByTestId('empty-action')).toBeNull();
  } finally {
    permissionState.isReadOnly = false;
  }
});

it('pins the sync button in the toolbar with the route budget, and carries no journey card', () => {
  receiptsState.current = {
    receipts: [
      { id: 'r1', pst: 'P', review: false, ver: 1 },
      { id: 'r2', pst: 'C', review: false, ver: 1 },
    ],
  };
  render(<ReceiptsPage />);
  const sync = screen.getByTestId('sync-button-stub');
  expect(sync.getAttribute('data-budget-id')).toBe('b1');
  // The card that used to sit above the list is gone: the toolbar owns the
  // entry point, so the list starts at the top of the page.
  expect(screen.queryByTestId('journey-card')).toBeNull();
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

it('premium out of AI credits: shows the credits notice, disables Scan, and blocks drops with the same copy', async () => {
  // Premium (no count caps) whose shared AI credit allowance cannot cover a
  // scan: the toolbar line, the disabled button tooltip, and the drop toast
  // must all speak credits (v2 pricing D7) - never "budget" or dollars.
  quotaState.current = {
    limit: null,
    remaining: null,
    attemptsRemaining: null,
    isPremium: true,
    canScan: false,
  };
  render(<ReceiptsPage />);
  await act(async () => {});

  expect(screen.getByTestId('scan-quota-line').textContent).toBe(
    'Out of AI credits',
  );
  const scanButton = screen.getByTestId('scan-fab');
  expect(scanButton).toBeDisabled();
  expect(scanButton).toHaveAttribute('title', 'Out of AI credits');

  dropFile();
  await act(async () => {});
  expect(mockPrepareReceiptFiles).not.toHaveBeenCalled();
  expect(mockPresentToast).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'Out of AI credits' }),
  );
});

it('premium blocked: the toolbar and the drop toast offer Add 500 AI Credits, and the modal close refetches the quota', async () => {
  // The purchase surface appears when the user is blocked (v2 pricing D8).
  quotaState.current = {
    limit: null,
    remaining: null,
    attemptsRemaining: null,
    isPremium: true,
    canScan: false,
  };
  render(<ReceiptsPage />);
  await act(async () => {});

  // Beside the blocked notice in the toolbar.
  const addButton = screen.getByTestId('add-ai-credits-button');
  expect(addButton.textContent).toContain('Add 500 AI Credits');

  // The blocked drop toast carries the same action, and its handler opens
  // the purchase modal directly from the toast.
  dropFile();
  await act(async () => {});
  const toastCall = mockPresentToast.mock.calls.find(
    ([opts]) => opts?.message === 'Out of AI credits',
  );
  expect(toastCall?.[0].buttons?.[0]?.text).toBe('Add 500 AI Credits');
  act(() => {
    toastCall?.[0].buttons?.[0]?.handler?.();
  });
  await act(async () => {});
  expect(screen.getByTestId('add-ai-credits-modal')).toBeInTheDocument();

  // Closing refetches the quota (a completed purchase unblocks scanning
  // without a page reload); a failed refetch is swallowed, never a crash.
  const { receiptApiService } = await import('../services/ReceiptApiService');
  const getQuotaMock = receiptApiService.getQuota as ReturnType<typeof vi.fn>;
  const callsBefore = getQuotaMock.mock.calls.length;
  getQuotaMock.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByTestId('add-ai-credits-modal'));
  await act(async () => {});
  expect(getQuotaMock.mock.calls.length).toBe(callsBefore + 1);
  expect(screen.queryByTestId('add-ai-credits-modal')).toBeNull();

  // The toolbar button opens it too.
  fireEvent.click(addButton);
  await act(async () => {});
  expect(screen.getByTestId('add-ai-credits-modal')).toBeInTheDocument();
});

it('a free user at the cap never sees the AI-credits purchase surface (their gate is the upgrade paywall)', async () => {
  quotaState.current = {
    limit: 10,
    remaining: 0,
    attemptsRemaining: 10,
    isPremium: false,
    canScan: false,
  };
  render(<ReceiptsPage />);
  await act(async () => {});
  expect(screen.queryByTestId('add-ai-credits-button')).toBeNull();
});

it('routes a dropped file to the upgrade paywall when a free user is at their scan cap', async () => {
  quotaState.current = {
    limit: 10,
    remaining: 0,
    attemptsRemaining: 10,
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
