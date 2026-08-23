/**
 * ReceiptsPage instant processing row (async-offload plan Track 2, D12).
 *
 * A freshly uploaded receipt must appear as a processing ('P') row the moment
 * the upload POST returns 201, NOT after the receipt.created SSE round-trip
 * (~10s under serving-tier cold starts). These tests run the REAL useReceipts
 * hook inside the page - only the capture and network boundaries are mocked -
 * and the request() mock returns a promise that never settles, so every
 * assertion holds while SSE confirmation is still pending. Covers both upload
 * paths (per-file uploadAll and the long-receipt segment upload) plus the
 * held-near-duplicate guard (D12b: held rows are excluded from the main list,
 * so they must not be inserted).
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockUpload, changedSubject, mockQueryList, libraryPick, longCapture } =
  vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Subject } = require('rxjs');
    return {
      mockUpload: vi.fn(),
      mockQueryList: vi.fn(),
      changedSubject: new Subject(),
      libraryPick: {
        current: [
          {
            images: [{ base64: 'img', mimeType: 'image/jpeg' }],
            src: 'library',
          },
        ] as Array<Record<string, unknown>>,
      },
      longCapture: {
        current: [
          { base64: 'seg-1', mimeType: 'image/jpeg' },
          { base64: 'seg-2', mimeType: 'image/jpeg' },
        ] as Array<Record<string, unknown>>,
      },
    };
  });

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
// The REAL useReceipts runs; only its service boundary is mocked, so the
// upload-201 -> insertReceipt -> rendered-row path is genuinely exercised.
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    receiptsChanged$: changedSubject.asObservable(),
    queryList: mockQueryList,
    refreshOne: vi.fn(),
    upload: mockUpload,
    detach: vi.fn(),
    getQuota: vi.fn().mockResolvedValue({
      limit: null,
      remaining: null,
      attemptsRemaining: null,
      isPremium: true,
      canScan: true,
    }),
  },
  isActiveReceiptQuery: () => false,
}));
vi.mock('../hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    captureFromCamera: vi.fn(),
    pickFromLibrary: vi.fn(() => Promise.resolve(libraryPick.current)),
    pickFiles: vi.fn(),
    captureLongReceipt: vi.fn(() => Promise.resolve(longCapture.current)),
    captureLongReceiptSweep: vi.fn(),
    canSweep: false,
  }),
  prepareReceiptFiles: vi.fn().mockResolvedValue([]),
  segmentsFitUploadCaps: () => true,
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
vi.mock('../sharing/useReceiptSharing', () => ({
  useReceiptSharing: () => ({ settings: null, setEnabled: vi.fn() }),
}));
// request runs the factory (the service call) but the returned promise NEVER
// settles - exactly the awaitSSEConfirmation window this slice targets. The
// row must appear anyway, from the HTTP-time .then insert.
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: (factory: (opts: object) => Promise<unknown>) => {
      void factory({});
      return new Promise(() => {});
    },
  }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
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
// Rows surface their parse status so the assertions can pin the 'P' card.
vi.mock('../components/ReceiptListItem', () => ({
  default: ({ receipt }: { receipt: { id: string; pst: string } }) => (
    <div data-testid={`row-${receipt.id}`} data-pst={receipt.pst} />
  ),
}));
vi.mock('../components/BatchTriageModal', () => ({ default: () => null }));
vi.mock('../components/TaxReportModal', () => ({ default: () => null }));
vi.mock('../components/ReceiptsFilterModal', () => ({ default: () => null }));
vi.mock('../components/FirstScanSharePrompt', () => ({ default: () => null }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
  APP_TOAST_POSITION: 'top',
  APP_TOAST_CSS_CLASS: 'app-toast-top-left',
}));
vi.mock('../components/ScanReceiptMenu', () => ({
  default: ({ isOpen, onChooseLibrary, onLongReceipt }: any) =>
    isOpen ? (
      <div>
        <button data-testid="as-Choose from Library" onClick={onChooseLibrary}>
          Choose from Library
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
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => (
    <div data-testid="receipts-list">{children}</div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonProgressBar: () => null,
  IonChip: ({ children }: any) => <div>{children}</div>,
  IonInfiniteScroll: ({ children }: any) => <div>{children}</div>,
  IonInfiniteScrollContent: () => null,
  IonActionSheet: () => null,
  IonToast: () => null,
}));

import ReceiptsPage from './ReceiptsPage';

beforeEach(() => {
  mockUpload.mockReset();
  mockQueryList.mockReset().mockResolvedValue({ receipts: [], reviewCount: 0 });
  libraryPick.current = [
    { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
  ];
});

/** Open the capture menu and pick from the library (drives uploadAll). */
async function scanFromLibrary() {
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
}

it('shows the processing row the moment the upload 201 lands, with SSE confirmation still pending', async () => {
  mockUpload.mockResolvedValue({
    receipt: { id: 'r-new', pst: 'P', ver: 1 },
    duplicateWarning: false,
    held: false,
    quota: { used: 1, limit: 5, isPremium: false },
  });
  render(<ReceiptsPage />);
  await scanFromLibrary();
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  // The 'P' card renders from the HTTP-time insert alone: request()'s promise
  // (the SSE-confirmation gate) never settles in this harness, and no SSE
  // refetch has run (queryList was only the initial page-0 load).
  const row = await screen.findByTestId('row-r-new');
  expect(row.getAttribute('data-pst')).toBe('P');
  expect(mockQueryList).toHaveBeenCalledTimes(1);
});

it('inserts the row for a long-receipt segment upload the same way', async () => {
  mockUpload.mockResolvedValue({
    receipt: { id: 'r-long', pst: 'P', ver: 1 },
    duplicateWarning: false,
    held: false,
    quota: { used: 1, limit: 5, isPremium: false },
  });
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Long Receipt'));
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  const row = await screen.findByTestId('row-r-long');
  expect(row.getAttribute('data-pst')).toBe('P');
});

it('does not insert a held near-duplicate (excluded from the main list, D12b)', async () => {
  mockUpload.mockResolvedValue({
    receipt: { id: 'r-held', pst: 'H', ver: 1 },
    duplicateWarning: true,
    held: true,
    quota: { used: 1, limit: 5, isPremium: false },
  });
  render(<ReceiptsPage />);
  await scanFromLibrary();
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

  // The upload side effects have flushed (upload resolved above); the held
  // row must still be absent from the list.
  expect(screen.queryByTestId('row-r-held')).toBeNull();
});
