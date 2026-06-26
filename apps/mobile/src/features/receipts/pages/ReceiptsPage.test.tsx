/**
 * ReceiptsPage navigation (slice 5a): opening a receipt from the list row, and
 * jumping to the first needs-review receipt via the review chip, both navigate
 * to the full-page receipt detail route (replacing the old in-place modal open).
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const { mockNavigate, receiptsState } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  receiptsState: {
    current: {
      receipts: [] as Array<Record<string, unknown>>,
      reviewCount: 0,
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
    reviewCount: receiptsState.current.reviewCount,
    isLoading: false,
    hasMore: false,
    loadMore: vi.fn(),
    reload: vi.fn(),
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
    getQuota: vi.fn().mockResolvedValue({
      limit: null,
      remaining: null,
      isPremium: true,
      canScan: true,
    }),
    detach: vi.fn(),
    upload: vi.fn(),
  },
}));
vi.mock('../insights/useReceiptSharing', () => ({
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
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({ SubscribeToPremiumModal: () => null }),
);
vi.mock('ionicons/icons', () => ({
  addOutline: 'a',
  cameraOutline: 'b',
  imagesOutline: 'c',
  documentOutline: 'd',
  barChartOutline: 'e',
  documentTextOutline: 'f',
  funnelOutline: 'g',
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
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

const detailPath = (id: string) => `/tracker/budget/b1/receipts/${id}`;

beforeEach(() => {
  mockNavigate.mockReset();
  receiptsState.current = { receipts: [], reviewCount: 0 };
});

it('navigates to the receipt detail page when a list row is tapped', () => {
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 1 }],
    reviewCount: 0,
  };
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('row-r1'));
  expect(mockNavigate).toHaveBeenCalledWith(detailPath('r1'));
});

it('navigates to the first needs-review receipt when the review chip is tapped', () => {
  receiptsState.current = {
    receipts: [
      { id: 'r1', pst: 'C', review: false, ver: 1 },
      { id: 'r2', pst: 'C', review: true, ver: 1 },
    ],
    reviewCount: 1,
  };
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('review-chip'));
  expect(mockNavigate).toHaveBeenCalledWith(detailPath('r2'));
});
