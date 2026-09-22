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
import { useTransactionMatching } from '../hooks/useTransactionMatching';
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

  const [error, setError] = useState('');

  // Only Compare Budget calls an AI provider, so only it costs money to run
  // and only it stays behind the subscription. Matching is deterministic and
  // free to everyone with edit access.
  const requiresPremium = reconciliation.mode === 'compare-budget';

  const fileHandling = useFileHandling(userIsPremium);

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
    budgetAccounts: budgetAccounts || [],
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
      processTransactionMatching: plannerMode.processTransactionMatching,
      startAnalysis: reconciliation.startAnalysis,
      fetchPlaidTransactions,
    },
    workflow: { setError },
  });

  // --- Derived state ---

  const isCompareBudget = reconciliation.mode === 'compare-budget';
  const isAutoResolve = reconciliation.mode === 'auto-resolve';

  const isInputReady = getInputReady(
    canPullFromBank,
    fileHandling.transactionText,
    fileHandling.fileNames,
    fileHandling.accountNames,
  );
  const showAnalysisLoading = isCompareBudget && reconciliation.analysisLoading;

  // --- Effects ---

  useEffect(() => {
    if (!isOpen) {
      setInitialMatchCount(0);
      setError('');
      fileHandling.reset();
      reconciliation.reset();
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && defaultMode) reconciliation.setMode(defaultMode);
  }, [isOpen, defaultMode]);

  // --- Handlers ---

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
      ...(m.recorded ? { recorded: m.recorded } : {}),
      ...(m.existingReceiptId
        ? { existingReceiptId: m.existingReceiptId }
        : {}),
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
    if (isCompareBudget && canPullFromBank) return null;
    if (isAutoResolve && canPullFromBank) {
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

  const inputPanelProps: TransactionInputPanelProps = {
    isPremium: userIsPremium,
    requiresPremium,
    inputContent: getInputContent(),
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
                <HelpAccordion title="How does Auto-Resolve work?">
                  <p style={{ margin: '0 0 12px 0' }}>
                    Match bank transactions to scheduled events so you can track
                    what's been paid. AI suggests matches for you to review.
                  </p>
                  <p style={{ margin: '0 0 12px 0' }}>
                    <strong>Regular Events:</strong> Confirming a match resolves
                    the event and moves it to history.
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

                <TransactionInputPanel {...inputPanelProps} />
                <ActionButtons
                  isInputReady={isInputReady}
                  onAnalyze={handlers.runIntegratedAnalysis}
                />
              </>
            )}

            {isCompareBudget && (
              <CompareBudgetTab
                analysis={reconciliation.analysis}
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
                isInputReady={isInputReady}
                onAnalyze={handlers.runIntegratedAnalysis}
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
