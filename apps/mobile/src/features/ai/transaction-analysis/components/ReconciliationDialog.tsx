import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonToast,
  IonCard,
  IonCardContent,
  useIonAlert,
} from '@ionic/react';
import { useTheme } from '@/core/contexts/ThemeContext';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { PromptGenerationService } from '@my-eb-app/shared';
import type {
  FlowEvent,
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import type { TransactionMatch } from './MatchReviewModal';
import type { TransactionInputPanelProps } from './TransactionInputPanel';

// Sub-components
import { TransactionInputPanel } from './TransactionInputPanel';
import { ReconciliationModeSelector } from './ReconciliationModeSelector';
import { CompareBudgetTab } from './CompareBudgetTab';
import { HelpAccordion } from '@/core/components/HelpAccordion';
import { ActionButtons } from './ActionButtons';
import { PlaidAccountList } from './PlaidAccountList';
import { FileUploadArea } from './FileUploadArea';
import { MatchReviewModal } from './MatchReviewModal';
import { AIInfoModal } from './AIInfoModal';
import { ErrorBoundary } from './ErrorBoundary';

// Plaid
import { usePlaidAccounts } from '@/features/plaid';
import type { PlaidItem } from '@my-eb-app/shared/schemas/plaid';

// Hooks
import { useFileHandling } from '../hooks/useFileHandling';
import { usePlannerMode } from '../hooks/usePlannerMode';
import { useWorkflowState } from '../hooks/useWorkflowState';
import { useTransactionMatching } from '../hooks/useTransactionMatching';
import { useAIMode } from '../hooks/useAIMode';
import { usePlaidTransactionFetch } from '../hooks/usePlaidTransactionFetch';
import {
  useReconciliation,
  type ReconciliationMode,
} from '../hooks/useReconciliation';
import {
  useReconciliationHandlers,
  handlePlannerResult,
} from '../hooks/useReconciliationHandlers';
import { getInputReady } from '../utils/reconciliationInputReady';

// Styles
import '../styles/ReconciliationDialog.scss';
import '../styles/TransactionImport.scss';

export { type ReconciliationMode } from '../hooks/useReconciliation';

// --- Types ---

interface ReconciliationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  availableModes: ReconciliationMode[];
  defaultMode?: ReconciliationMode;
  budgetId: string;
  budgetAccounts?: Account[];
  plannerFlowEvents?: FlowEvent[];
  budgetHasPlaidData?: boolean;
  accounts: Account[];
  categories: Category[];
  flows: Flow[];
  currency: string;
  onConfirm?: (
    resolutions: any[],
    transactions?: any[],
  ) => Promise<{
    successCount: number;
    errorCount: number;
    errors: string[];
    transactionsAdded: number;
  } | void> | void;
  onLoadingChange?: (
    isLoading: boolean,
    stage?: string,
    message?: string,
  ) => void;
  aiLoading?: boolean;
  aiLoadingMessage?: string;
}

// --- Component ---

export const ReconciliationDialog: React.FC<ReconciliationDialogProps> = ({
  isOpen,
  onClose,
  availableModes,
  defaultMode,
  budgetId,
  budgetAccounts,
  plannerFlowEvents,
  budgetHasPlaidData = false,
  accounts,
  categories,
  flows,
  currency,
  onConfirm,
  onLoadingChange,
  aiLoading = false,
  aiLoadingMessage = '',
}) => {
  const { palette, backgroundColor } = useTheme();
  const [presentAlert] = useIonAlert();
  const userIsPremium = subscriptionService.isPremium();

  // --- Hooks ---

  // usePlaidAccounts/useLinkedPlaidAccounts must run before useReconciliation so we can
  // feed the live "Plaid is currently usable" signal (lineage AND active linkage) into
  // the hook's transactionSource default. budgetHasPlaidData alone is monotonic — once
  // a budget has had Plaid data, the flag stays true even after every account is unlinked,
  // so it can't be used to decide runtime behavior.
  const { items: plaidItems, loading: plaidAccountsLoading } =
    usePlaidAccounts();
  const { fetchAndConvert: fetchPlaidTransactions } =
    usePlaidTransactionFetch();
  const linkedPlaidAccounts = useLinkedPlaidAccounts(
    budgetAccounts,
    plaidItems,
  );
  const isLinkedPlaidBudget =
    budgetHasPlaidData && linkedPlaidAccounts.length > 0;

  // Pulling from the bank is the premium part, not matching. Without a
  // subscription a bank-linked budget falls back to the file-upload path
  // rather than losing the dialog, so every "can we use the bank?" decision
  // below reads this rather than linkage alone.
  const canPullFromBank = isLinkedPlaidBudget && userIsPremium;

  const reconciliation = useReconciliation({
    budgetId,
    availableModes,
    defaultMode,
    isLinkedPlaidBudget: canPullFromBank,
  });

  const workflow = useWorkflowState();
  const {
    step,
    setStep,
    generatedPrompt,
    aiResponse,
    setAiResponse,
    copied,
    setCopied,
    validationErrors,
    setValidationErrors,
    error,
    setError,
    successMessage,
    setSuccessMessage,
  } = workflow;

  const aiMode = useAIMode(userIsPremium);
  const [localUseIntegratedAI, setLocalUseIntegratedAI] = useState<
    boolean | null
  >(null);

  // SECURITY: Bring Your Own AI hands the user a prompt to paste into a
  // third-party AI. That prompt carries flow and transaction detail, so it
  // must never be offered on a budget holding bank-derived data. The gate is
  // the budget's own monotonic Plaid flag, deliberately NOT the live
  // `isLinkedPlaidBudget`: unlinking every account leaves all the imported
  // data in place, so a live-linkage gate would hand the free path back the
  // moment a user disconnects their bank.
  const byoaiForbidden = budgetHasPlaidData;

  // Only Compare Budget's integrated path calls an AI provider, so only it
  // costs money to run and only it stays behind the subscription. Matching is
  // deterministic and free to everyone with edit access.
  const integratedRequiresPremium = reconciliation.mode === 'compare-budget';

  const useIntegratedAI = byoaiForbidden
    ? true
    : (localUseIntegratedAI ?? aiMode.useIntegratedAI);
  const effectiveUseIntegratedAI = byoaiForbidden
    ? true
    : integratedRequiresPremium
      ? userIsPremium && useIntegratedAI
      : useIntegratedAI;

  const fileHandling = useFileHandling(
    effectiveUseIntegratedAI ? 'Integrated' : 'CopyPrompt',
    userIsPremium,
  );

  const matching = useTransactionMatching();
  const [initialMatchCount, setInitialMatchCount] = useState(0);

  const plannerMode = usePlannerMode({
    fileNames: fileHandling.fileNames,
    fileContents: fileHandling.fileContents,
    accountNames: fileHandling.accountNames,
    transactionText: fileHandling.transactionText,
    parsedTransactionsByFile: fileHandling.parsedTransactionsByFile,
    budgetAccounts: budgetAccounts || [],
    plannerItems: plannerFlowEvents || [],
    isPremium: effectiveUseIntegratedAI,
    budgetId,
    budgetCurrency: currency,
    onLoadingChange,
    onSuccess: (result) =>
      handlePlannerResult(
        result,
        {
          setError: plannerMode.setError,
          showInfo: matching.showInfo,
          closeInfo: matching.closeInfo,
          reprocessWithoutDuplicateFilter:
            plannerMode.reprocessWithoutDuplicateFilter,
          openMatchReview: matching.openMatchReview,
        },
        setInitialMatchCount,
        setError,
      ),
  });

  const handlers = useReconciliationHandlers({
    mode: reconciliation.mode,
    transactionSource: reconciliation.transactionSource,
    flows,
    budgetAccounts: budgetAccounts || [],
    plannerFlowEvents: plannerFlowEvents || [],
    linkedPlaidAccountIds: linkedPlaidAccounts.map((a) => a.id),
    onLoadingChange,
    file: {
      fileNames: fileHandling.fileNames,
      accountNames: fileHandling.accountNames,
      transactionText: fileHandling.transactionText,
      parsedTransactionsByFile: fileHandling.parsedTransactionsByFile,
      setError: fileHandling.setError,
    },
    ai: {
      processAIResponse: plannerMode.processAIResponse,
      processTransactionMatching: plannerMode.processTransactionMatching,
      startAnalysis: reconciliation.startAnalysis,
      generateAnalysisPrompt: reconciliation.generateAnalysisPrompt,
      fetchPlaidTransactions,
    },
    workflow: {
      goToPromptStep: workflow.goToPromptStep,
      setError,
      setValidationErrors,
      setPlannerError: plannerMode.setError,
    },
  });

  // --- Derived state ---

  const isCompareBudget = reconciliation.mode === 'compare-budget';
  const isAutoResolve = reconciliation.mode === 'auto-resolve';

  const effectiveAnalysis =
    reconciliation.analysis || handlers.compareBudgetAnalysis;

  const isInputReady = getInputReady(
    reconciliation.mode,
    effectiveUseIntegratedAI,
    canPullFromBank,
    fileHandling.transactionText,
    fileHandling.fileNames,
    fileHandling.accountNames,
  );
  const isSaveDisabled =
    (step === 'input' && !isInputReady) ||
    (step === 'paste' && (!aiResponse.trim() || validationErrors.length > 0));
  const showAnalysisLoading = isCompareBudget && reconciliation.analysisLoading;

  // --- Effects ---

  useEffect(() => {
    if (!isOpen) {
      setLocalUseIntegratedAI(null);
      setInitialMatchCount(0);
      fileHandling.reset();
      workflow.resetWorkflow();
      reconciliation.reset();
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && defaultMode) reconciliation.setMode(defaultMode);
  }, [isOpen, defaultMode]);

  // --- Handlers ---

  const handleAIModeToggle = async (checked: boolean) => {
    setLocalUseIntegratedAI(checked);
    await aiMode.handleToggle(checked);
  };

  const handleCopyToClipboard = async (text: string, autoAdvance = false) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
      if (autoAdvance) setTimeout(() => workflow.goToPasteStep(), 1500);
    } catch {
      setError('Failed to copy to clipboard');
    }
  };

  const handleCopyErrors = async () => {
    const allErrors = [
      ...validationErrors,
      ...(plannerMode.error ? [plannerMode.error.originalError] : []),
    ];
    await handleCopyToClipboard(
      PromptGenerationService.generateErrorCorrectionPrompt(allErrors),
    );
  };

  const handleAIResponseChange = (value: string) => {
    setAiResponse(value);
    setError('');
    setValidationErrors([]);
    plannerMode.setError(null);

    const result = handlers.validateResponse(value);
    if (!result) return;
    if (result.success) {
      setAiResponse(JSON.stringify(result.data, null, 2));
      setValidationErrors([]);
    } else {
      setValidationErrors(result.errors);
    }
  };

  const handleNext = () => {
    if (step === 'input') handlers.generatePrompt();
    else if (step === 'prompt') workflow.goToPasteStep();
  };

  const handleBack = () => {
    if (step === 'paste') {
      setStep('prompt');
      setAiResponse('');
      setError('');
      setValidationErrors([]);
    } else if (step === 'prompt') {
      setStep('input');
      setCopied(false);
    }
  };

  const handlePrimaryAction = () => {
    if (effectiveUseIntegratedAI) handlers.runIntegratedAnalysis();
    else if (step === 'paste') handlers.processResponse(aiResponse);
    else handlers.generatePrompt();
  };

  const handleCanDismiss = async (): Promise<boolean> => {
    if (
      matching.showMatchReview &&
      initialMatchCount > 0 &&
      matching.aiMatches.length === initialMatchCount
    ) {
      return new Promise((resolve) => {
        presentAlert({
          header: 'Discard Matches?',
          message:
            'You have not resolved any transactions yet. Are you sure you want to close without taking action?',
          buttons: [
            { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
            {
              text: 'Close Anyway',
              role: 'destructive',
              handler: () => resolve(true),
            },
          ],
        });
      });
    }
    return true;
  };

  const handleConfirmMatches = async (selectedMatches: TransactionMatch[]) => {
    if (!onConfirm) return;
    const resolutions = selectedMatches.map((m) => ({
      itemId: m.itemId,
      // scheduleId was attached by MatchReviewModal at confirm time from the
      // matched flowEvent. Forward it so useTransactionResolver doesn't have
      // to re-resolve via flowEvents.find — that lookup fails for events the
      // SSE has already filtered out (resolved tracking items), and is the
      // path that produced the "Invalid UUID" toast in production.
      scheduleId: (m as TransactionMatch & { scheduleId?: string }).scheduleId,
      eventPos: m.eventPos,
      transactionIndex: m.transactionIndex,
      confidence: m.confidence,
      matchReason: m.matchReason,
      transaction: m.transaction,
    }));
    try {
      const result = await onConfirm(resolutions, matching.transactions);
      const matchesToRemove = result?.errorCount ? [] : selectedMatches;
      const remaining = matching.aiMatches.filter(
        (match) =>
          !matchesToRemove.some(
            (s) =>
              s.itemId === match.itemId &&
              s.eventPos === match.eventPos &&
              s.transactionIndex === match.transactionIndex,
          ),
      );
      matching.setAiMatches(remaining);
      if (remaining.length === 0) {
        matching.closeMatchReview();
        onClose();
      }
      // Hand the API counts back to the modal so it can show truthful
      // "X of Y transactions resolved • Z events resolved" totals instead
      // of incrementing by selectedMatches.length (which over-counts for
      // tracking items where N transactions resolve into < N events).
      return {
        transactionsAdded: result?.transactionsAdded ?? 0,
        eventsResolved: result?.successCount ?? 0,
        errorCount: result?.errorCount ?? 0,
      };
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to resolve transactions. Please try again.',
      );
      // Re-throw so MatchReviewModal.handleConfirm's catch fires and the
      // "Resolved X of Y" counter doesn't tick up for a fully-failed batch.
      throw err;
    }
  };

  // --- Input content ---

  const getInputContent = (): React.ReactNode => {
    if (step !== 'input') return null;
    if (isCompareBudget && canPullFromBank && effectiveUseIntegratedAI)
      return null;
    if (isAutoResolve && canPullFromBank && effectiveUseIntegratedAI) {
      return (
        <PlaidAccountList
          accounts={linkedPlaidAccounts}
          loading={plaidAccountsLoading}
          palette={palette}
          backgroundColor={backgroundColor}
        />
      );
    }
    return (
      <FileUploadArea
        fileNames={fileHandling.fileNames}
        fileSizes={fileHandling.fileSizes}
        accountNames={fileHandling.accountNames}
        budgetAccounts={budgetAccounts}
        mode="planner"
        useIntegratedAI={effectiveUseIntegratedAI}
        userIsPremium={userIsPremium}
        isDragging={fileHandling.isDragging}
        error={fileHandling.error}
        onFileSelect={(files, append) =>
          fileHandling.handleFileSelect(
            files,
            append,
            'planner',
            budgetAccounts,
          )
        }
        onRemoveFile={fileHandling.handleRemoveFile}
        onAccountNameChange={(fileName, value) =>
          fileHandling.setAccountNames((prev) => ({
            ...prev,
            [fileName]: value,
          }))
        }
        onDragOver={fileHandling.handleDragOver}
        onDragLeave={fileHandling.handleDragLeave}
        onDrop={(e) => fileHandling.handleDrop(e, 'planner', budgetAccounts)}
      />
    );
  };

  // --- Shared props ---

  const allValidationErrors = [
    ...validationErrors,
    ...(plannerMode.error ? [plannerMode.error.originalError] : []),
  ];

  const inputPanelProps: TransactionInputPanelProps = {
    step,
    isPremium: aiMode.isPremium,
    useIntegratedAI,
    effectiveUseIntegratedAI,
    onToggleAI: handleAIModeToggle,
    onCancelPremiumGate: () => setLocalUseIntegratedAI(false),
    transactionSource: reconciliation.transactionSource,
    onSourceChange: reconciliation.setTransactionSource,
    showSourceToggle: false,
    // No toggle to offer when Bring Your Own AI is forbidden: the mode is
    // forced to integrated above, so showing a switch would imply a choice
    // that does not exist.
    hideAIToggle: byoaiForbidden,
    integratedRequiresPremium,
    generatedPrompt,
    copied,
    onCopy: () => handleCopyToClipboard(generatedPrompt, true),
    aiResponse,
    validationErrors: allValidationErrors,
    error: error || fileHandling.error || '',
    onCopyErrors: handleCopyErrors,
    onResponseChange: handleAIResponseChange,
    inputContent: getInputContent(),
  };

  const actionButtonProps = {
    step,
    isInputReady,
    isSaveDisabled,
    effectiveUseIntegratedAI,
    onNext: handleNext,
    onBack: handleBack,
    onSubmit: handlePrimaryAction,
  };

  // --- Render ---

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Match Transactions"
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      canDismiss={handleCanDismiss}
      hideSave
      isLoading={aiLoading || showAnalysisLoading}
      loadingIndicator={aiLoading || showAnalysisLoading ? 'ai-pig' : 'spinner'}
      loadingMessage={
        aiLoading
          ? aiLoadingMessage
          : showAnalysisLoading
            ? 'Analyzing your bank activity...'
            : undefined
      }
      loadingSubtext={
        aiLoading
          ? 'Usually takes 1-2 minutes'
          : showAnalysisLoading
            ? 'Comparing recent transactions against your budget'
            : undefined
      }
      asyncTimeout={aiLoading ? 150000 : 5000}
      useReadableFonts
    >
      <IonContent className="ai-dialog-content">
        <div className="reconciliation-view">
          <div className="content-wrapper">
            {availableModes.length > 1 && (
              <div style={{ margin: '0 0 16px 0' }}>
                <ReconciliationModeSelector
                  mode={reconciliation.mode}
                  onModeChange={reconciliation.setMode}
                  availableModes={availableModes}
                />
              </div>
            )}

            {isAutoResolve && (
              <>
                {step === 'input' && (
                  <HelpAccordion title="How does Auto-Resolve work?">
                    <p style={{ margin: '0 0 12px 0' }}>
                      Match bank transactions to scheduled events so you can
                      track what's been paid. AI suggests matches for you to
                      review.
                    </p>
                    <p style={{ margin: '0 0 12px 0' }}>
                      <strong>Regular Events:</strong> Confirming a match
                      resolves the event and moves it to history.
                    </p>
                    <p style={{ margin: '0 0 12px 0' }}>
                      <strong>Transaction Tracked Events:</strong> Transactions
                      are added to the event. The event resolves when the total
                      reaches or exceeds the budgeted amount.
                    </p>
                    <p
                      style={{
                        margin: 0,
                        fontSize: '0.8125rem',
                        fontStyle: 'italic',
                      }}
                    >
                      AI matching is optional; you can always resolve events
                      manually using the toolbar.
                    </p>
                  </HelpAccordion>
                )}

                <TransactionInputPanel {...inputPanelProps} />
                <ActionButtons
                  {...actionButtonProps}
                  onAnalyze={handlePrimaryAction}
                />
              </>
            )}

            {isCompareBudget && (
              <CompareBudgetTab
                analysis={effectiveAnalysis}
                analysisLoading={reconciliation.analysisLoading}
                analysisError={reconciliation.analysisError}
                dataUnchanged={reconciliation.dataUnchanged}
                analysisPath={reconciliation.analysisPath}
                onDismissUnchanged={reconciliation.dismissUnchanged}
                onForceAnalysis={() => reconciliation.forceAnalysis()}
                onClose={onClose}
                accounts={accounts}
                categories={categories}
                flows={flows}
                budgetId={budgetId}
                currency={currency}
                inputPanelProps={inputPanelProps}
                {...actionButtonProps}
                onAnalyze={() => handlers.runIntegratedAnalysis()}
              />
            )}
          </div>

          <IonToast
            isOpen={!!error || !!plannerMode.error}
            onDidDismiss={() => {
              setError('');
              plannerMode.setError(null);
            }}
            message={error || plannerMode.error?.message}
            duration={5000}
            color="danger"
          />
          <IonToast
            isOpen={!!successMessage}
            onDidDismiss={() => setSuccessMessage('')}
            message={successMessage}
            duration={5000}
            color="success"
          />

          <ErrorBoundary
            fallback={
              <IonCard color="danger">
                <IonCardContent>
                  <p>Error displaying matches. Please try again.</p>
                </IonCardContent>
              </IonCard>
            }
          >
            <MatchReviewModal
              isOpen={matching.showMatchReview}
              matches={matching.aiMatches}
              transactions={matching.transactions}
              flowEvents={plannerFlowEvents || []}
              onConfirm={handleConfirmMatches}
              onCancel={() => {
                matching.closeMatchReview();
                onClose();
              }}
            />
            <AIInfoModal
              isOpen={matching.infoModalOpen}
              title={matching.infoMessage?.title || ''}
              message={matching.infoMessage?.message || ''}
              type={matching.infoMessage?.type}
              actionLabel={matching.infoMessage?.actionLabel}
              onAction={matching.infoMessage?.onAction}
              onClose={() => {
                matching.closeInfo();
                if (!matching.infoMessage?.onAction) onClose();
              }}
            />
          </ErrorBoundary>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

// --- Pure functions (outside component) ---

function useLinkedPlaidAccounts(
  budgetAccounts: Account[] | undefined,
  plaidItems: PlaidItem[],
) {
  return React.useMemo(() => {
    if (!budgetAccounts?.length) return [];

    const sorted = [...budgetAccounts].sort(
      (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
    );
    const plaidMap = new Map<string, { icn?: string; colorIndex: number }>();
    sorted.forEach((a, i) => {
      if (a.plaidAccountId)
        plaidMap.set(a.plaidAccountId, { icn: a.icn, colorIndex: i });
    });
    if (plaidMap.size === 0) return [];

    const enriched = plaidItems
      .filter((item) => item.status === 'active')
      .flatMap((item) =>
        item.accounts
          .filter((a) => plaidMap.has(a.id))
          .map((a) => ({
            ...a,
            institutionName: item.institutionName,
            budgetAccountIcon: plaidMap.get(a.id)!.icn,
            budgetAccountColorIndex: plaidMap.get(a.id)!.colorIndex,
          })),
      );

    if (enriched.length === 0 && plaidMap.size > 0) {
      return Array.from(plaidMap.entries()).map(([id, meta]) => ({
        id,
        name: 'Bank Account',
        institutionName: null as string | null,
        budgetAccountIcon: meta.icn,
        budgetAccountColorIndex: meta.colorIndex,
      }));
    }
    return enriched;
  }, [budgetAccounts, plaidItems]);
}
