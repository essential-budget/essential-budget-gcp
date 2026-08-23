/**
 * ReceiptsPage instant "Reading receipt…" placeholder (instant-upload plan,
 * IP1-IP7).
 *
 * The processing card must appear the INSTANT a receipt image is picked -
 * BEFORE the upload POST is even sent - so the feedback never waits on the
 * backend. The primary proof: with the upload service HELD (its promise never
 * settles), the "Reading receipt…" card is still visible, which can ONLY come
 * from the client-side placeholder, not any 201-time insert.
 *
 * These tests run the REAL useReceipts hook inside the page (only the capture +
 * network boundaries are mocked), covering both upload paths (per-file
 * uploadAll and the long-receipt segment upload), the atomic handoff on 201
 * (placeholder replaced by exactly one real 'P' row, no duplicate), and the
 * rollback on error (placeholder removed + handleScanError fires).
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const {
  mockUpload,
  changedSubject,
  mockQueryList,
  mockPresent,
  libraryPick,
  longCapture,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Subject } = require('rxjs');
  return {
    mockUpload: vi.fn(),
    mockQueryList: vi.fn(),
    mockPresent: vi.fn(),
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
// The REAL useReceipts runs; only its service boundary is mocked.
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
// request() runs the factory (the real service call chain) but its returned
// promise NEVER settles - exactly the awaitSSEConfirmation window this slice
// targets. A rejected factory is routed to onError (the rollback path).
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: (
      factory: (opts: object) => Promise<unknown>,
      opts?: { onError?: (error: unknown, offline: boolean) => void },
    ) => {
      void factory({}).catch((error) => opts?.onError?.(error, false));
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
// Rows surface their id + parse status so the assertions can pin the 'P' card
// and tell a placeholder (id `pending:*`) from the real 201 row.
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
  useAppToast: () => ({ present: mockPresent }),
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
  mockPresent.mockReset();
  libraryPick.current = [
    { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
  ];
});

/** Open the capture menu and pick from the library (drives uploadAll). */
async function scanFromLibrary() {
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
}

it('shows the "Reading receipt…" card immediately, BEFORE the upload responds', async () => {
  // Upload never settles: the ONLY way a 'P' card can appear is the client
  // placeholder added before the POST is sent (it does NOT wait on the backend).
  mockUpload.mockReturnValue(new Promise(() => {}));
  render(<ReceiptsPage />);
  await scanFromLibrary();

  const placeholder = await screen.findByTestId('row-pending:0');
  expect(placeholder.getAttribute('data-pst')).toBe('P');
  // The POST was attempted (in-flight, held) and no list refetch ran: the card
  // is purely client-side, not a 201 insert or an SSE-driven refetch.
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
  expect(mockQueryList).toHaveBeenCalledTimes(1);
});

it('hands off to exactly one real processing row on 201 (no duplicate)', async () => {
  mockUpload.mockResolvedValue({
    receipt: { id: 'r-new', pst: 'P', ver: 1 },
    duplicateWarning: false,
    held: false,
    quota: { used: 1, limit: 5, isPremium: false },
  });
  const { container } = render(<ReceiptsPage />);
  await scanFromLibrary();

  // The real row appears and the placeholder is gone (atomic handoff, IP4).
  await screen.findByTestId('row-r-new');
  await waitFor(() => expect(screen.queryByTestId('row-pending:0')).toBeNull());
  // Exactly one processing row remains: the real one, no lasting duplicate.
  expect(container.querySelectorAll('[data-pst="P"]').length).toBe(1);
});

it('rolls back the placeholder on upload error and routes it to handleScanError', async () => {
  mockUpload.mockRejectedValue(new Error('network fail'));
  render(<ReceiptsPage />);
  await scanFromLibrary();

  // Placeholder removed (IP5) and the error routed to a toast (non-cap error).
  await waitFor(() => expect(screen.queryByTestId('row-pending:0')).toBeNull());
  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'network fail' }),
    ),
  );
});

it('shows the instant card for a long-receipt segment upload too', async () => {
  mockUpload.mockReturnValue(new Promise(() => {}));
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Long Receipt'));

  const placeholder = await screen.findByTestId('row-pending:0');
  expect(placeholder.getAttribute('data-pst')).toBe('P');
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
});

it('rolls back the placeholder on a long-receipt segment upload error', async () => {
  mockUpload.mockRejectedValue(new Error('long fail'));
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Long Receipt'));

  // Placeholder removed (IP5) and the error routed to a toast via handleScanError.
  await waitFor(() => expect(screen.queryByTestId('row-pending:0')).toBeNull());
  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'long fail' }),
    ),
  );
});
