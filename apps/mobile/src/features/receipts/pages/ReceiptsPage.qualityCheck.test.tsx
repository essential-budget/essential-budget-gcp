/**
 * ReceiptsPage photo-quality pre-check wiring (v2 pricing P2, decision D4).
 *
 * The gate module itself has its own suite (receiptQualityGate.test.ts);
 * here it is mocked and the page's integration is pinned: a rejected photo
 * never reaches the upload service (no scan/attempt is spent), the guidance
 * toast is raised, accepted photos still upload, and the long-receipt path
 * runs the segment screen (no cut-off semantics) before any upload.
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
  mockScreenPrepared,
  mockScreenSegments,
  mockStartBatch,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Subject } = require('rxjs');
  return {
    mockUpload: vi.fn(),
    mockQueryList: vi.fn(),
    mockPresent: vi.fn(),
    changedSubject: new Subject(),
    mockScreenPrepared: vi.fn(),
    mockScreenSegments: vi.fn(),
    mockStartBatch: vi.fn(),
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

vi.mock('../utils/receiptQualityGate', () => ({
  screenPreparedReceipts: mockScreenPrepared,
  screenLongReceiptSegments: mockScreenSegments,
  receiptQualityRejectionMessage: (issues: string[], total: number) =>
    `QMSG:${issues.join('+')}:${total}`,
  longReceiptQualityMessage: (issue: string) => `QLONG:${issue}`,
}));
vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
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
vi.mock('../hooks/useReceiptBatchUpload', () => ({
  useReceiptBatchUpload: () => ({
    isRunning: false,
    progress: null,
    startBatch: mockStartBatch,
  }),
}));
vi.mock('../sharing/useReceiptSharing', () => ({
  useReceiptSharing: () => ({ settings: null, setEnabled: vi.fn() }),
}));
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
  mockUpload.mockReset().mockReturnValue(new Promise(() => {}));
  mockQueryList.mockReset().mockResolvedValue({ receipts: [], reviewCount: 0 });
  mockPresent.mockReset();
  // Default: everything passes the gate untouched.
  mockScreenPrepared
    .mockReset()
    .mockImplementation(async (prepared: unknown[]) => ({
      accepted: prepared,
      rejected: [],
    }));
  mockScreenSegments.mockReset().mockResolvedValue(null);
  mockStartBatch.mockReset().mockResolvedValue(null);
  libraryPick.current = [
    { images: [{ base64: 'img', mimeType: 'image/jpeg' }], src: 'library' },
  ];
});

async function scanFromLibrary() {
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
}

it('a rejected photo shows retake guidance and never reaches the upload service', async () => {
  mockScreenPrepared.mockResolvedValue({ accepted: [], rejected: ['blurry'] });
  render(<ReceiptsPage />);
  await scanFromLibrary();

  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'QMSG:blurry:1' }),
    ),
  );
  // No upload, no scan/attempt spent, no phantom "Reading receipt…" card.
  expect(mockUpload).not.toHaveBeenCalled();
  expect(screen.queryByTestId('row-pending:0')).toBeNull();
});

it('a mixed pick uploads only the accepted photos and summarizes the skipped ones', async () => {
  const good = {
    images: [{ base64: 'good', mimeType: 'image/jpeg' }],
    src: 'library',
  };
  libraryPick.current = [
    good,
    { images: [{ base64: 'bad', mimeType: 'image/jpeg' }], src: 'library' },
  ];
  mockScreenPrepared.mockResolvedValue({
    accepted: [good],
    rejected: ['glare'],
  });
  render(<ReceiptsPage />);
  await scanFromLibrary();

  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
  expect(mockUpload.mock.calls[0][1]).toBe('good');
  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'QMSG:glare:2' }),
    ),
  );
});

it('a clean pick uploads without any quality toast', async () => {
  render(<ReceiptsPage />);
  await scanFromLibrary();

  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
  expect(mockScreenPrepared).toHaveBeenCalledTimes(1);
  expect(mockPresent).not.toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringContaining('QMSG') }),
  );
});

it('a large multi-select feeds the bulk batch ONLY the accepted photos', async () => {
  const receipt = (base64: string) => ({
    images: [{ base64, mimeType: 'image/jpeg' }],
    src: 'library',
  });
  const accepted = ['a', 'b', 'c', 'd', 'e'].map(receipt);
  libraryPick.current = [...accepted, receipt('bad')];
  mockScreenPrepared.mockResolvedValue({ accepted, rejected: ['blurry'] });
  render(<ReceiptsPage />);
  await scanFromLibrary();

  // Still a batch (5 accepted photos), fed the accepted images only.
  await waitFor(() => expect(mockStartBatch).toHaveBeenCalledTimes(1));
  expect(
    (mockStartBatch.mock.calls[0][0] as Array<{ base64: string }>).map(
      (image) => image.base64,
    ),
  ).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(mockUpload).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'QMSG:blurry:6' }),
    ),
  );
});

it('a rejected long-receipt capture shows guidance and never uploads', async () => {
  mockScreenSegments.mockResolvedValue('blurry');
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Long Receipt'));

  await waitFor(() =>
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'QLONG:blurry' }),
    ),
  );
  expect(mockUpload).not.toHaveBeenCalled();
  expect(screen.queryByTestId('row-pending:0')).toBeNull();
});

it('a clean long-receipt capture screens the segments and uploads', async () => {
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Long Receipt'));

  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
  expect(mockScreenSegments).toHaveBeenCalledWith(longCapture.current);
});
