/**
 * The plan boundary inside Match Transactions.
 *
 * Pulling transactions from a linked bank and Compare Budget (which calls an
 * AI provider) are Premium. Matching itself is deterministic and free, so a
 * lapsed or free user must always reach an input, never an upgrade panel:
 * a bank-created budget falls back to file upload when the subscription ends,
 * and matching stays available there.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const { mockUsePlaidAccounts, mockSubscriptionIsPremium, panelProps } =
  vi.hoisted(() => ({
    mockUsePlaidAccounts: vi.fn(),
    mockSubscriptionIsPremium: vi.fn(),
    panelProps: { current: null as any },
  }));

// Capture the props the dialog hands the input panel: `requiresPremium` is
// the signal under test, and the rendered input content shows the
// file-versus-bank choice.
vi.mock('./TransactionInputPanel', () => ({
  TransactionInputPanel: (props: any) => {
    panelProps.current = props;
    // Render the parent's input content so the file-versus-bank choice is
    // observable, not just the props behind it.
    return (
      <div data-testid="transaction-input-panel">{props.inputContent}</div>
    );
  },
}));

vi.mock('./ReconciliationModeSelector', () => ({
  ReconciliationModeSelector: () => null,
}));
// Compare Budget renders the input panel inside this tab, so capture the
// props the dialog hands down rather than the panel's own.
vi.mock('./CompareBudgetTab', () => ({
  CompareBudgetTab: (props: any) => {
    panelProps.current = props.inputPanelProps;
    return <div data-testid="compare-budget-tab" />;
  },
}));
vi.mock('@/core/components/HelpAccordion', () => ({
  HelpAccordion: () => null,
}));
vi.mock('./ActionButtons', () => ({ ActionButtons: () => null }));
vi.mock('./PlaidAccountList', () => ({
  PlaidAccountList: () => <div data-testid="plaid-account-list" />,
}));
vi.mock('./FileUploadArea', () => ({
  FileUploadArea: () => <div data-testid="file-upload-area" />,
}));
vi.mock('./MatchReviewModal', () => ({ MatchReviewModal: () => null }));
vi.mock('./AIInfoModal', () => ({ AIInfoModal: () => null }));
vi.mock('./ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: any) => <>{children}</>,
}));

vi.mock('@/features/plaid', () => ({
  usePlaidAccounts: () => mockUsePlaidAccounts(),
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
    showInfo: vi.fn(),
    closeInfo: vi.fn(),
    openMatchReview: vi.fn(),
  }),
}));
vi.mock('../hooks/useReconciliation', () => ({
  useReconciliation: (config: any) => ({
    mode: config.defaultMode || config.availableModes[0],
    setMode: vi.fn(),
    transactionSource: config.isLinkedPlaidBudget ? 'plaid' : 'file',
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
  subscriptionService: { isPremium: () => mockSubscriptionIsPremium() },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@ionic/react', () => ({
  useIonAlert: () => [vi.fn(), vi.fn()],
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonToast: () => null,
  IonCard: ({ children }: any) => <div>{children}</div>,
  IonCardContent: ({ children }: any) => <div>{children}</div>,
}));

import { ReconciliationDialog } from './ReconciliationDialog';

const unlinkedBudgetAccount = { id: 'acct-1', nm: 'Checking', sort: 0 } as any;
const linkedBudgetAccount = {
  id: 'acct-1',
  nm: 'Checking',
  plaidAccountId: 'plaid-acct-99',
  sort: 0,
} as any;

const baseProps = (budgetAccount: any = unlinkedBudgetAccount) => ({
  isOpen: true,
  onClose: vi.fn(),
  budgetId: 'budget-1',
  budgetAccounts: [budgetAccount],
  plannerFlowEvents: [],
  accounts: [],
  categories: [],
  flows: [],
  currency: 'USD',
});

const linkedPlaid = () =>
  mockUsePlaidAccounts.mockReturnValue({
    items: [
      {
        status: 'active',
        institutionName: 'Test Bank',
        accounts: [{ id: 'plaid-acct-99' }],
      },
    ],
    loading: false,
  });

const noLinkedAccounts = () =>
  mockUsePlaidAccounts.mockReturnValue({ items: [], loading: false });

beforeEach(() => {
  vi.clearAllMocks();
  panelProps.current = null;
  mockSubscriptionIsPremium.mockReturnValue(true);
});

describe('ReconciliationDialog - a lapsed subscription keeps the budget usable', () => {
  it('a bank-created budget falls back to file upload when the subscription ends', () => {
    // Bank still linked, but no subscription: the bank pull is the paid part,
    // so the dialog offers files instead of the linked-account list rather
    // than leaving the user with nothing.
    mockSubscriptionIsPremium.mockReturnValue(false);
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(screen.queryByTestId('plaid-account-list')).toBeNull();
    expect(screen.getByTestId('file-upload-area')).toBeInTheDocument();
  });

  it('and matching stays free there: no upgrade panel blocks the input', () => {
    mockSubscriptionIsPremium.mockReturnValue(false);
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    // Matching is deterministic, so it carries no premium demand.
    expect(panelProps.current.requiresPremium).toBe(false);
    expect(panelProps.current.isPremium).toBe(false);
    expect(screen.getByTestId('file-upload-area')).toBeInTheDocument();
  });

  it('still lists the linked accounts for a subscriber', () => {
    mockSubscriptionIsPremium.mockReturnValue(true);
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(screen.getByTestId('plaid-account-list')).toBeInTheDocument();
  });

  it('Compare Budget still requires a subscription, since it calls an AI', () => {
    mockSubscriptionIsPremium.mockReturnValue(false);
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['compare-budget']}
        defaultMode="compare-budget"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.requiresPremium).toBe(true);
    expect(panelProps.current.isPremium).toBe(false);
  });

  it('a free user on a budget with no bank data gets the matching path', () => {
    mockSubscriptionIsPremium.mockReturnValue(false);
    noLinkedAccounts();

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={false}
      />,
    );

    expect(panelProps.current.requiresPremium).toBe(false);
    expect(screen.getByTestId('file-upload-area')).toBeInTheDocument();
  });
});
