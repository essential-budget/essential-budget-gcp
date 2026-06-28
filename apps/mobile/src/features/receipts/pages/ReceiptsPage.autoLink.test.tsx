/**
 * ReceiptsPage auto-link toast migration (slice 5d-3): the zero-touch
 * "Saved and linked" toast's "View" action used to open the in-place
 * ReceiptReviewModal; it now navigates to the receipt's full-page detail (D7),
 * the same primitive the list row and review chip use.
 *
 * This drives the real flow end to end - scan a single photo (the upload
 * populates the page's pending set), let the parse land as an auto-linked
 * receipt (the effect raises the toast), then tap "View" - and asserts it routes
 * to the detail page. Only the capture and network boundaries are mocked, so the
 * upload -> auto-link -> toast -> navigate path is genuinely exercised.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockNavigate, receiptsState, mockUpload } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockUpload: vi.fn(),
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
    pickFromLibrary: vi
      .fn()
      .mockResolvedValue([
        { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
      ]),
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
    upload: mockUpload,
    detach: vi.fn(),
  },
}));
vi.mock('../insights/useReceiptSharing', () => ({
  useReceiptSharing: () => ({ settings: null, setEnabled: vi.fn() }),
}));
// request just runs the factory so the real upload side effects fire (the page's
// pending-upload set is populated inside the factory's .then).
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: (factory: any) => factory({}) }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
// Render the toolbar's pinned right slot so the scan FAB is reachable.
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ rightContent, centerContent }: any) => (
    <div data-testid="toolbar">
      {centerContent}
      {rightContent}
    </div>
  ),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, testId, ariaLabel, disabled }: any) => (
    <button
      data-testid={testId}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
    >
      scan
    </button>
  ),
}));
vi.mock('@/core/components/EmptyListMessage/EmptyListMessage', () => ({
  default: () => <div data-testid="empty" />,
}));
vi.mock('../components/ReceiptListItem', () => ({
  default: ({ receipt }: { receipt: { id: string } }) => (
    <div data-testid={`row-${receipt.id}`} />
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
  IonChip: ({ children }: any) => <div>{children}</div>,
  IonInfiniteScroll: ({ children }: any) => <div>{children}</div>,
  IonInfiniteScrollContent: () => null,
  // Action sheets + toasts render their buttons so the capture and auto-link
  // flows are clickable (the base ReceiptsPage test stubs these to null).
  IonActionSheet: ({ isOpen, buttons }: any) =>
    isOpen ? (
      <div>
        {(buttons ?? []).map((b: any, i: number) => (
          <button
            key={i}
            data-testid={`as-${b.text}`}
            onClick={() => b.handler?.()}
          >
            {b.text}
          </button>
        ))}
      </div>
    ) : null,
  IonToast: ({ isOpen, message, buttons, ...p }: any) =>
    isOpen ? (
      <div data-testid={p['data-testid']}>
        {message}
        {(buttons ?? []).map((b: any, i: number) => (
          <button
            key={i}
            data-testid={`${p['data-testid']}-${b.text}`}
            onClick={() => b.handler?.()}
          >
            {b.text}
          </button>
        ))}
      </div>
    ) : null,
}));

import ReceiptsPage from './ReceiptsPage';

beforeEach(() => {
  mockNavigate.mockReset();
  mockUpload.mockReset().mockResolvedValue({
    receipt: { id: 'r1' },
    duplicateWarning: false,
  });
  receiptsState.current = { receipts: [], reviewCount: 0 };
});

it('navigates to the receipt detail page from the auto-link toast "View"', async () => {
  const { rerender } = render(<ReceiptsPage />);

  // Open the capture sheet and pick a photo from the library -> one upload.
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  // The parse lands: the receipt is now present, parsed clean, and auto-linked
  // to an event. Re-render so the page's watch effect sees it and raises the
  // "Saved and linked" toast for the just-uploaded receipt.
  receiptsState.current = {
    receipts: [
      {
        id: 'r1',
        pst: 'C',
        schId: 'sch1',
        review: false,
        ver: 1,
        mer: 'Store A',
      },
    ],
    reviewCount: 0,
  };
  rerender(<ReceiptsPage />);

  fireEvent.click(await screen.findByTestId('auto-link-toast-View'));
  expect(mockNavigate).toHaveBeenCalledWith('/tracker/budget/b1/receipts/r1');
});

it('toasts when a scan that failed to read is discarded (vanishes from the list)', async () => {
  const { rerender } = render(<ReceiptsPage />);

  // Scan one photo -> one upload -> the page records r1 as pending.
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  // The receipt appears as processing: the page records it as seen in the list.
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'P', ver: 1 }],
    reviewCount: 0,
  };
  rerender(<ReceiptsPage />);
  expect(screen.queryByText(/couldn't read this receipt/i)).toBeNull();

  // The parse fails: the backend discards the receipt, so it vanishes from the
  // list. The page tells the user nothing was saved.
  receiptsState.current = { receipts: [], reviewCount: 0 };
  rerender(<ReceiptsPage />);
  expect(
    await screen.findByText(/couldn't read this receipt/i),
  ).toBeInTheDocument();
});
