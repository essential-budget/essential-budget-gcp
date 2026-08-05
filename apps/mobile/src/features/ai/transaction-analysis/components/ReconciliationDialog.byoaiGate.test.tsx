/**
 * Bring Your Own AI must never be offered on a budget holding bank-derived
 * data.
 *
 * That path hands the user a generated prompt to paste into a third-party AI,
 * and the prompt carries flow and transaction detail. On a budget built from
 * Plaid data, pasting it exports bank-derived data to a provider we have no
 * agreement with.
 *
 * The gate is the budget's own monotonic `plaid` flag, NOT the live
 * `isLinkedPlaidBudget` (lineage AND at least one currently-linked account).
 * The distinction is the whole point of these tests: unlinking every account
 * leaves all previously imported data in the budget, so a live-linkage gate
 * would hand the free path back the moment a user disconnects their bank.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const {
  mockUsePlaidAccounts,
  mockSubscriptionIsPremium,
  mockUseIntegratedAI,
  panelProps,
} = vi.hoisted(() => ({
  mockUsePlaidAccounts: vi.fn(),
  mockSubscriptionIsPremium: vi.fn(),
  mockUseIntegratedAI: { value: true },
  panelProps: { current: null as any },
}));

// Capture the props the dialog hands the input panel: `hideAIToggle` and
// `effectiveUseIntegratedAI` are the two signals under test.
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
    processAIResponse: vi.fn(),
    processTransactionMatching: vi.fn(),
    reprocessWithoutDuplicateFilter: vi.fn(),
    setError: vi.fn(),
    error: null,
    generatedPrompt: '',
    isProcessing: false,
    loadingMessage: '',
  }),
}));
vi.mock('../hooks/useWorkflowState', () => ({
  useWorkflowState: () => ({
    step: 'input',
    setStep: vi.fn(),
    generatedPrompt: '',
    aiResponse: '',
    setAiResponse: vi.fn(),
    copied: false,
    setCopied: vi.fn(),
    validationErrors: [],
    setValidationErrors: vi.fn(),
    error: '',
    setError: vi.fn(),
    successMessage: '',
    setSuccessMessage: vi.fn(),
    goToPromptStep: vi.fn(),
    goToPasteStep: vi.fn(),
    resetWorkflow: vi.fn(),
  }),
}));
vi.mock('../hooks/useTransactionMatching', () => ({
  useTransactionMatching: () => ({
    showInfo: vi.fn(),
    closeInfo: vi.fn(),
    openMatchReview: vi.fn(),
  }),
}));
vi.mock('../hooks/useAIMode', () => ({
  useAIMode: () => ({
    useIntegratedAI: mockUseIntegratedAI.value,
    handleToggle: vi.fn(),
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
    generateAnalysisPrompt: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock('../hooks/useReconciliationHandlers', () => ({
  useReconciliationHandlers: () => ({
    runIntegrated: vi.fn(),
    handleNext: vi.fn(),
    handlePaste: vi.fn(),
    validateResponse: vi.fn(),
    compareBudgetAnalysis: null,
  }),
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
  mockUseIntegratedAI.value = true;
  mockSubscriptionIsPremium.mockReturnValue(true);
});

describe('ReconciliationDialog — Bring Your Own AI is refused on bank-derived budgets', () => {
  it('hides the AI Mode toggle when the budget holds Plaid data', () => {
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.hideAIToggle).toBe(true);
    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
  });

  it('still refuses it after every bank account is unlinked (the bypass)', () => {
    // Lineage stays true forever and the imported data is still in the budget,
    // but live linkage is now empty. A live-linkage gate would re-enable the
    // paste-into-your-own-AI path here; the budget flag must not.
    noLinkedAccounts();

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.hideAIToggle).toBe(true);
    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
  });

  it('overrides a stored Bring Your Own AI preference on such a budget', () => {
    // The user previously chose Bring Your Own AI on some other budget; that
    // saved preference must not carry into a bank-derived one.
    mockUseIntegratedAI.value = false;
    noLinkedAccounts();

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.useIntegratedAI).toBe(true);
    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
  });

  it('refuses it for a non-premium user, who must not fall through to the free path', () => {
    // The old signal was `isPremium && budget.plaid`, so a free user read as
    // "no Plaid data" and got the prompt path on a bank-derived budget.
    mockSubscriptionIsPremium.mockReturnValue(false);
    mockUseIntegratedAI.value = false;
    noLinkedAccounts();

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.hideAIToggle).toBe(true);
    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
  });

  it('applies to Compare Budget on such a budget too', () => {
    linkedPlaid();

    render(
      <ReconciliationDialog
        {...baseProps(linkedBudgetAccount)}
        availableModes={['compare-budget']}
        defaultMode="compare-budget"
        budgetHasPlaidData={true}
      />,
    );

    expect(panelProps.current.hideAIToggle).toBe(true);
  });

  it('leaves the toggle available on a budget with no Plaid data', () => {
    noLinkedAccounts();
    mockUseIntegratedAI.value = false;

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={false}
      />,
    );

    expect(panelProps.current.hideAIToggle).toBe(false);
    expect(panelProps.current.useIntegratedAI).toBe(false);
  });
});

describe('ReconciliationDialog — a lapsed subscription keeps the budget usable', () => {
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

    // Matching is deterministic, so Integrated AI carries no premium demand.
    expect(panelProps.current.integratedRequiresPremium).toBe(false);
    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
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

    expect(panelProps.current.integratedRequiresPremium).toBe(true);
  });

  it('a free user on a budget with no bank data gets the integrated matching path', () => {
    // Matching no longer forces free users down the copy-and-paste route.
    mockSubscriptionIsPremium.mockReturnValue(false);
    mockUseIntegratedAI.value = true;
    noLinkedAccounts();

    render(
      <ReconciliationDialog
        {...baseProps(unlinkedBudgetAccount)}
        availableModes={['auto-resolve']}
        defaultMode="auto-resolve"
        budgetHasPlaidData={false}
      />,
    );

    expect(panelProps.current.effectiveUseIntegratedAI).toBe(true);
    expect(panelProps.current.integratedRequiresPremium).toBe(false);
  });
});
