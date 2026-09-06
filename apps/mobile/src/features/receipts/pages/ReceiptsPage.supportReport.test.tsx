/**
 * ReceiptsPage -> Support & Feedback (support modal A2, R8).
 *
 * A scan that failed is the moment a user wants to tell us, so the failure
 * toast carries a second button that opens the support modal preset to a bug
 * report. What is pinned: the button is absent unless the `support` flag is
 * on (`useSupportModal` answers null) and tapping it opens the modal rather
 * than navigating.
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
  mockSupportOpen,
  supportAvailable,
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
    mockSupportOpen: vi.fn(),
    supportAvailable: { current: true },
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
vi.mock('@/core/features/support/SupportModalContext', () => ({
  useSupportModal: () =>
    supportAvailable.current ? { open: mockSupportOpen } : null,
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
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';

beforeEach(() => {
  mockUpload.mockReset().mockRejectedValue(new Error('Scan failed'));
  mockQueryList.mockReset().mockResolvedValue({ receipts: [], reviewCount: 0 });
  mockPresent.mockReset();
  mockSupportOpen.mockReset();
  supportAvailable.current = true;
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

async function failingScan() {
  render(<ReceiptsPage />);
  fireEvent.click(screen.getByTestId('scan-fab'));
  fireEvent.click(await screen.findByTestId('as-Choose from Library'));
  await waitFor(() => expect(mockPresent).toHaveBeenCalled());
  return mockPresent.mock.calls[0][0] as {
    message: string;
    buttons?: Array<{ text: string; handler: () => void }>;
  };
}

it('offers Report on the failure toast and opens the modal on a bug report', async () => {
  const toast = await failingScan();

  expect(toast.message).toBe('Scan failed');
  expect(toast.buttons).toHaveLength(1);
  expect(toast.buttons?.[0].text).toBe(SUPPORT_STRINGS.reportButton);

  toast.buttons![0].handler();
  // No route: the provider fills in the path the user is actually on.
  expect(mockSupportOpen).toHaveBeenCalledWith({ category: 'bug' });
});

it('offers no Report button when the support flag is off', async () => {
  supportAvailable.current = false;
  const toast = await failingScan();

  expect(toast.message).toBe('Scan failed');
  expect(toast.buttons).toBeUndefined();
  expect(mockSupportOpen).not.toHaveBeenCalled();
});
