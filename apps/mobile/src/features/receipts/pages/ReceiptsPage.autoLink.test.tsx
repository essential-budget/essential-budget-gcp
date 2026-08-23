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

const { mockNavigate, receiptsState, mockUpload, mockPresent, libraryPick } =
  vi.hoisted(() => ({
    mockNavigate: vi.fn(),
    mockUpload: vi.fn(),
    mockPresent: vi.fn(),
    receiptsState: {
      current: {
        receipts: [] as Array<Record<string, unknown>>,
      },
    },
    // What "Choose from Library" returns: one photo by default; the
    // multi-select test swaps in two.
    libraryPick: {
      current: [
        { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
      ] as Array<Record<string, unknown>>,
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
    isLoading: false,
    hasMore: false,
    loadMore: vi.fn(),
    insertReceipt: vi.fn(),
    reload: vi.fn(),
    query: {},
    setQuery: vi.fn(),
    isFiltered: false,
  }),
}));
vi.mock('../hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    captureFromCamera: vi.fn(),
    pickFromLibrary: vi.fn(() => Promise.resolve(libraryPick.current)),
    pickFiles: vi.fn(),
    captureLongReceipt: vi.fn(),
  }),
  prepareReceiptFiles: vi.fn().mockResolvedValue([]),
}));
// The quality gate passes everything through: jsdom's Image never loads, so
// the REAL gate would hang these upload flows; its behavior has its own
// suites (receiptQualityGate.test.ts, ReceiptsPage.qualityCheck.test.tsx).
vi.mock('../utils/receiptQualityGate', () => ({
  screenPreparedReceipts: async (prepared: unknown[]) => ({
    accepted: prepared,
    rejected: [],
  }),
  screenLongReceiptSegments: async () => null,
  receiptQualityRejectionMessage: () => '',
  longReceiptQualityMessage: () => '',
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
      attemptsRemaining: null,
      isPremium: true,
      canScan: true,
    }),
    upload: mockUpload,
    detach: vi.fn(),
  },
}));
vi.mock('../sharing/useReceiptSharing', () => ({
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
// Stubbed: its accordion deps aren't in this file's narrowed @ionic/react mock.
vi.mock('../components/ReceiptScanBenefits', () => ({
  default: () => <div data-testid="scan-benefits" />,
}));
// Stubbed: the sync button has its own suite
// (ReceiptBudgetSyncButton.test.tsx).
vi.mock('../components/ReceiptBudgetSyncButton', () => ({
  default: () => <div data-testid="sync-button-stub" />,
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
vi.mock('../components/ReceiptListItem', () => ({
  default: ({ receipt }: { receipt: { id: string } }) => (
    <div data-testid={`row-${receipt.id}`} />
  ),
}));
vi.mock('../components/BatchTriageModal', () => ({ default: () => null }));
vi.mock('../components/TaxReportModal', () => ({ default: () => null }));
vi.mock('../components/ReceiptsFilterModal', () => ({ default: () => null }));
vi.mock('../components/FirstScanSharePrompt', () => ({ default: () => null }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
// Toasts go through the central utility; capture present() to drive its actions.
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresent }),
  APP_TOAST_POSITION: 'top',
  APP_TOAST_CSS_CLASS: 'app-toast-top-left',
}));
// Stub the capture menu to expose its options as the action-sheet buttons this
// flow clicks (the menu's own platform branching is covered in its unit test).
vi.mock('../components/ScanReceiptMenu', () => ({
  default: ({
    isOpen,
    onTakePhoto,
    onChooseLibrary,
    onPickFiles,
    onLongReceipt,
  }: any) =>
    isOpen ? (
      <div>
        <button data-testid="as-Take Photo" onClick={onTakePhoto}>
          Take Photo
        </button>
        <button data-testid="as-Choose from Library" onClick={onChooseLibrary}>
          Choose from Library
        </button>
        <button data-testid="as-Upload File or PDF" onClick={onPickFiles}>
          Upload File or PDF
        </button>
        <button data-testid="as-Long Receipt" onClick={onLongReceipt}>
          Long Receipt
        </button>
      </div>
    ) : null,
}));
vi.mock(
  '@/core/features/subscription/components/SubscribeToPremiumModal',
  () => ({ SubscribeToPremiumModal: () => null }),
);
// The Add-500-AI-Credits purchase modal (D8) is out of scope for this suite.
vi.mock('@/features/credits', () => ({ AddAiCreditsModal: () => null }));
vi.mock('ionicons/icons', () => ({
  receiptOutline: 'receipt-outline',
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
  IonHeader: ({ children }: any) => <div>{children}</div>,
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
  IonToast: ({ isOpen, message, buttons, htmlAttributes, ...p }: any) => {
    // The real code sets the test id via htmlAttributes; fall back to a direct
    // prop for any other caller.
    const tid = htmlAttributes?.['data-testid'] ?? p['data-testid'];
    return isOpen ? (
      <div data-testid={tid}>
        {message}
        {(buttons ?? []).map((b: any, i: number) => (
          <button
            key={i}
            data-testid={`${tid}-${b.text}`}
            onClick={() => b.handler?.()}
          >
            {b.text}
          </button>
        ))}
      </div>
    ) : null;
  },
}));

import ReceiptsPage from './ReceiptsPage';

beforeEach(() => {
  mockNavigate.mockReset();
  mockPresent.mockReset();
  mockUpload.mockReset().mockResolvedValue({
    receipt: { id: 'r1' },
    duplicateWarning: false,
  });
  receiptsState.current = { receipts: [] };
  libraryPick.current = [
    { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
  ];
});

/** Find the most recent toast whose message starts with `prefix`. */
function findToast(prefix: string) {
  const call = [...mockPresent.mock.calls]
    .reverse()
    .find((c) => String(c[0]?.message ?? '').startsWith(prefix));
  return call?.[0];
}

it('navigates to the receipt detail page from the auto-link toast "View" (multi-upload)', async () => {
  // Two photos: a multi-select never auto-opens, so the auto-linked receipt
  // announces itself via the zero-touch toast (the single-scan case is
  // covered by the auto-open tests below, which REPLACES the toast).
  libraryPick.current = [
    { images: [{ base64: 'a', mimeType: 'image/jpeg' }], src: 'library' },
    { images: [{ base64: 'b', mimeType: 'image/jpeg' }], src: 'library' },
  ];
  mockUpload
    .mockReset()
    .mockResolvedValueOnce({ receipt: { id: 'r1' }, duplicateWarning: false })
    .mockResolvedValueOnce({ receipt: { id: 'r2' }, duplicateWarning: false });
  const { rerender } = render(<ReceiptsPage />);

  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));

  // The parses land: r1 auto-linked to an event, r2 plain. The page's watch
  // effect raises the "Saved and linked" toast for r1.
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
      { id: 'r2', pst: 'C', review: false, ver: 1, mer: 'Store B' },
    ],
  };
  rerender(<ReceiptsPage />);

  // The declarative auto-link toast appears (it survives the receipts SSE
  // re-render burst where an imperative present() does not); tap "View".
  const view = await screen.findByTestId('auto-link-toast-View');
  fireEvent.click(view);
  expect(mockNavigate).toHaveBeenCalledWith('/tracker/budget/b1/receipts/r1');
});

it('a single scan that auto-links auto-opens instead of raising the toast', async () => {
  const { rerender } = render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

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
  };
  rerender(<ReceiptsPage />);

  // Auto-open replaces the list-side notification: the user is ON the
  // receipt, so the "Saved and linked" toast would be redundant noise.
  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith('/tracker/budget/b1/receipts/r1'),
  );
  expect(screen.queryByTestId('auto-link-toast')).toBeNull();
});

it('auto-opens the receipt detail when a single scan finishes parsing', async () => {
  const { rerender } = render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  // Still parsing: no navigation yet.
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'P', ver: 1 }],
  };
  rerender(<ReceiptsPage />);
  expect(mockNavigate).not.toHaveBeenCalled();

  // The parse lands: the page jumps straight into the receipt (review /
  // clarify is the natural next step for a single foreground scan).
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 1, mer: 'Store A' }],
  };
  rerender(<ReceiptsPage />);
  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith('/tracker/budget/b1/receipts/r1'),
  );

  // Once only: later list churn must not re-navigate.
  mockNavigate.mockClear();
  receiptsState.current = {
    receipts: [{ id: 'r1', pst: 'C', review: false, ver: 2, mer: 'Store A' }],
  };
  rerender(<ReceiptsPage />);
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('a multi-select scan never auto-opens a detail page', async () => {
  libraryPick.current = [
    { images: [{ base64: 'a', mimeType: 'image/jpeg' }], src: 'library' },
    { images: [{ base64: 'b', mimeType: 'image/jpeg' }], src: 'library' },
  ];
  mockUpload
    .mockReset()
    .mockResolvedValueOnce({ receipt: { id: 'r1' }, duplicateWarning: false })
    .mockResolvedValueOnce({ receipt: { id: 'r2' }, duplicateWarning: false });
  const { rerender } = render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));

  receiptsState.current = {
    receipts: [
      { id: 'r1', pst: 'C', review: false, ver: 1 },
      { id: 'r2', pst: 'C', review: false, ver: 1 },
    ],
  };
  rerender(<ReceiptsPage />);
  expect(mockNavigate).not.toHaveBeenCalled();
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
  };
  rerender(<ReceiptsPage />);
  expect(findToast("We couldn't read this receipt")).toBeUndefined();

  // The parse fails: the backend discards the receipt, so it vanishes from the
  // list. The page tells the user nothing was saved.
  receiptsState.current = { receipts: [] };
  rerender(<ReceiptsPage />);
  await waitFor(() =>
    expect(findToast("We couldn't read this receipt")).toBeTruthy(),
  );
});
