import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('./TransactionInputPanel', () => ({
  TransactionInputPanel: () => null,
}));
vi.mock('./ReconciliationModeSelector', () => ({
  ReconciliationModeSelector: () => null,
}));
vi.mock('./CompareBudgetTab', () => ({ CompareBudgetTab: () => null }));
vi.mock('@/core/components/HelpAccordion', () => ({
  HelpAccordion: () => null,
}));
vi.mock('./ActionButtons', () => ({ ActionButtons: () => null }));
vi.mock('./PlaidAccountList', () => ({ PlaidAccountList: () => null }));
vi.mock('./FileUploadArea', () => ({ FileUploadArea: () => null }));
vi.mock('./AIInfoModal', () => ({ AIInfoModal: () => null }));
vi.mock('./ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('./MatchReviewModal', () => ({
  MatchReviewModal: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean;
    onConfirm: (matches: unknown[]) => void;
  }) =>
    isOpen ? (
      <button
        type="button"
        onClick={() =>
          onConfirm([
            {
              itemId: 'item-1',
              scheduleId: 'sch-1',
              eventPos: 1,
              transactionIndex: 0,
              confidence: 1,
              matchReason: 'amount_date',
              transaction: {
                date: '2026-04-20',
                description: 'Walmart',
                amount: 10400,
                hash: 'h-keep',
              },
              recorded: 'keep',
              existingReceiptId: 'receipt-1',
            },
          ])
        }
      >
        Resolve selected
      </button>
    ) : null,
}));

vi.mock('@/features/plaid', () => ({
  usePlaidAccounts: () => ({ items: [], loading: false }),
}));
vi.mock('../hooks/usePlaidTransactionFetch', () => ({
  usePlaidTransactionFetch: () => ({ fetchAndConvert: vi.fn() }),
}));
vi.mock('../hooks/useFileHandling', () => ({
  useFileHandling: () => ({
    fileNames: [],
    fileSizes: {},
    accountNames: {},
    fileContents: {},
    transactionText: '',
    parsedTransactionsByFile: {},
    isDragging: false,
    error: '',
    setError: vi.fn(),
    setAccountNames: vi.fn(),
    handleFileSelect: vi.fn(),
    handleRemoveFile: vi.fn(),
    handleDragOver: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDrop: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock('../hooks/usePlannerMode', () => ({
  usePlannerMode: () => ({
    processTransactionMatching: vi.fn(),
    reprocessWithoutDuplicateFilter: vi.fn(),
    setError: vi.fn(),
    error: null,
    isProcessing: false,
    loadingMessage: '',
  }),
}));
vi.mock('../hooks/useTransactionMatching', () => ({
  useTransactionMatching: () => ({
    showMatchReview: true,
    aiMatches: [],
    transactions: [],
    setAiMatches: vi.fn(),
    closeMatchReview: vi.fn(),
    showInfo: vi.fn(),
    closeInfo: vi.fn(),
    openMatchReview: vi.fn(),
    infoModalOpen: false,
    infoMessage: null,
  }),
}));
vi.mock('../hooks/useReconciliation', () => ({
  useReconciliation: (config: {
    defaultMode?: string;
    availableModes: string[];
  }) => ({
    mode: config.defaultMode || config.availableModes[0],
    setMode: vi.fn(),
    transactionSource: 'file',
    setTransactionSource: vi.fn(),
    analysis: null,
    analysisLoading: false,
    analysisError: null,
    dataUnchanged: false,
    startAnalysis: vi.fn(),
    forceAnalysis: vi.fn(),
    dismissUnchanged: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock('../hooks/useReconciliationHandlers', () => ({
  useReconciliationHandlers: () => ({ runIntegratedAnalysis: vi.fn() }),
  handlePlannerResult: vi.fn(),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ palette: { pal: ['#000'] }, backgroundColor: '#fff' }),
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: () => true },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: { children: ReactNode; isOpen: boolean }) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@ionic/react', () => ({
  useIonAlert: () => [vi.fn(), vi.fn()],
  IonContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  IonToast: () => null,
  IonCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  IonCardContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

import { ReconciliationDialog } from './ReconciliationDialog';

describe('ReconciliationDialog forwards a recorded keep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes recorded and existingReceiptId through to onConfirm', async () => {
    const onConfirm = vi.fn().mockResolvedValue({
      successCount: 1,
      errorCount: 0,
      errors: [],
      transactionsAdded: 0,
    });
    render(
      <ReconciliationDialog
        isOpen
        onClose={vi.fn()}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetId="budget-1"
        budgetAccounts={[]}
        plannerFlowEvents={[]}
        accounts={[]}
        categories={[]}
        flows={[]}
        currency="USD"
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Resolve selected' }));

    expect(onConfirm).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          recorded: 'keep',
          existingReceiptId: 'receipt-1',
          scheduleId: 'sch-1',
        }),
      ],
      [],
    );
  });
});
