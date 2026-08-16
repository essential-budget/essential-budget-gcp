import { useCallback } from 'react';
import type { FileTransaction } from '@/features/plaid/hooks/useBudgetAnalysis';

// --- Constants ---

const FILE_REQUIRED_ERROR =
  'Please upload a bank transaction file (CSV, TSV, or TXT)';

// --- Pure functions ---

/** Validate that transaction files have been uploaded. Returns true if valid. */
function requireFileContent(
  text: string,
  setError: (msg: string) => void,
): boolean {
  if (text.trim()) {
    setError('');
    return true;
  }
  setError(FILE_REQUIRED_ERROR);
  return false;
}

/** Resolve a budget account name by ID, or return the fallback. */
function resolveAccountName(
  accountId: string | undefined,
  accounts: any[],
  fallback: string,
): string {
  if (!accountId) return fallback;
  return accounts.find((a: any) => a.id === accountId)?.nm ?? fallback;
}

/** Build file transactions in the format expected by the analyze endpoint. */
export function buildFileTransactions(
  fileNames: string[],
  accountNames: Record<string, string>,
  parsedByFile: Record<string, any[]>,
  budgetAccounts: any[],
): FileTransaction[] {
  return fileNames.flatMap((fileName) => {
    const accountName = resolveAccountName(
      accountNames[fileName],
      budgetAccounts,
      fileName,
    );
    return (parsedByFile[fileName] || []).map((tx: any) => ({
      accountName,
      date: tx.date,
      description: tx.description,
      amount: Math.round(tx.amount * 100),
    }));
  });
}

// --- Planner result handling ---

interface PlannerResultHandlers {
  setError: (error: {
    title: string;
    message: string;
    isRetryable: boolean;
    originalError: string;
  }) => void;
  showInfo: (
    title: string,
    message: string,
    type: 'info' | 'success' | 'warning',
    actionLabel?: string,
    onAction?: () => void,
  ) => void;
  closeInfo: () => void;
  reprocessWithoutDuplicateFilter: () => void;
  openMatchReview: (matches: any[], transactions: any[]) => void;
}

/**
 * Process the result from planner mode auto-resolve.
 * Dispatches to the appropriate UI feedback based on result shape.
 */
export function handlePlannerResult(
  result: any,
  ui: PlannerResultHandlers,
  setInitialMatchCount: (count: number) => void,
  setError: (message: string) => void,
): void {
  if (!result || typeof result !== 'object') {
    setError('Invalid response format from AI');
    return;
  }

  if ('error' in result) {
    const message =
      typeof result.error === 'string'
        ? result.error
        : 'An error occurred processing the transactions';
    ui.setError({
      title: 'Transaction Processing Error',
      message,
      isRetryable: false,
      originalError: message,
    });
    return;
  }

  if ('message' in result && !result.matches?.length) {
    ui.showInfo(
      'No New Transactions',
      `${result.message}\n\nIf you skipped some matches last time, you can re-run matching on all transactions.`,
      'info',
      'Match All Transactions',
      () => {
        ui.closeInfo();
        ui.reprocessWithoutDuplicateFilter();
      },
    );
    return;
  }

  if (!('matches' in result)) {
    setError('Invalid response format from AI');
    return;
  }

  const matches = Array.isArray(result.matches) ? result.matches : [];
  const transactions = Array.isArray(result.transactions)
    ? result.transactions
    : [];

  if (matches.length > 0) {
    setInitialMatchCount(matches.length);
    ui.openMatchReview(matches, transactions);
    return;
  }

  // The matcher echoes each transaction's hash back; a match whose hash is
  // not in this batch cannot be shown, so it is skipped and reported. This is
  // a defensive state (the deterministic matcher copies hashes verbatim), not
  // a path a user can steer.
  const skippedHashes = result.summary?.skippedHashes || 0;
  ui.showInfo(
    skippedHashes > 0 ? 'Matches Could Not Be Applied' : 'No Matches Found',
    skippedHashes > 0
      ? `${skippedHashes} match(es) referred to transactions that are not in this batch, so they were skipped. Please run Match Transactions again with the same file.`
      : "No matching scheduled events were found for these transactions. This is normal if the transactions don't correspond to any of your scheduled flow events, or if they have already been resolved.",
    skippedHashes > 0 ? 'warning' : 'info',
  );
}

// --- Hook ---

interface FileState {
  fileNames: string[];
  accountNames: Record<string, string>;
  transactionText: string;
  parsedTransactionsByFile: Record<string, any[]>;
  setError: (msg: string) => void;
}

interface AIProcessors {
  processTransactionMatching: (config?: any) => Promise<void>;
  startAnalysis: (fileTransactions?: FileTransaction[]) => Promise<any>;
  fetchPlaidTransactions: (...args: any[]) => Promise<any>;
}

interface WorkflowActions {
  setError: (msg: string) => void;
}

interface UseReconciliationHandlersConfig {
  mode: 'auto-resolve' | 'compare-budget';
  transactionSource: 'file' | 'plaid';
  budgetAccounts: any[];
  linkedPlaidAccountIds: string[];
  onLoadingChange?: (
    isLoading: boolean,
    stage?: string,
    message?: string,
  ) => void;
  file: FileState;
  ai: AIProcessors;
  workflow: WorkflowActions;
}

/**
 * Encapsulates mode-aware business logic for the reconciliation dialog:
 * dispatching the analysis for the current mode and transaction source.
 */
export function useReconciliationHandlers(
  config: UseReconciliationHandlersConfig,
) {
  const {
    mode,
    transactionSource,
    budgetAccounts,
    linkedPlaidAccountIds,
    onLoadingChange,
    file,
    ai,
    workflow,
  } = config;

  const isAutoResolve = mode === 'auto-resolve';

  /** Run the analysis for the current mode and transaction source. */
  const runIntegratedAnalysis = useCallback(async () => {
    if (isAutoResolve) {
      await runAutoResolveIntegrated();
    } else {
      await runCompareBudgetIntegrated();
    }
  }, [
    isAutoResolve,
    transactionSource,
    file,
    linkedPlaidAccountIds,
    budgetAccounts,
    ai,
    onLoadingChange,
  ]);

  async function runAutoResolveIntegrated() {
    if (transactionSource === 'plaid' && linkedPlaidAccountIds.length > 0) {
      file.setError('');
      try {
        const result = await ai.fetchPlaidTransactions(
          linkedPlaidAccountIds,
          budgetAccounts,
          onLoadingChange,
        );
        if (result?.kind === 'plaid_error') {
          // Surface the Plaid error directly so the user sees actionable
          // guidance (most importantly the Reconnect prompt for
          // ITEM_LOGIN_REQUIRED) instead of the generic "No transactions
          // found" empty-state message. The error.message is already
          // user-shaped: e.g. "Your Chase connection needs to be updated".
          // See docs/code-reviews/2026-05-07-plaid-pending-changes-review.md
          // (P1) for the regression this fixes.
          onLoadingChange?.(false);
          workflow.setError(result.error.message);
          return;
        }
        if (!result || result.kind === 'empty') {
          onLoadingChange?.(false);
          workflow.setError(
            'No transactions found for linked accounts. Use the Upload File tab or link accounts in account settings.',
          );
          return;
        }
        await ai.processTransactionMatching({
          preParsedTransactions: result.state.parsedTransactions,
          skipDuplicateFilter: !result.hadNewTransactions,
          overrideConfig: result.state,
        });
      } catch (err) {
        workflow.setError(
          err instanceof Error ? err.message : 'Failed to load transactions',
        );
      } finally {
        onLoadingChange?.(false);
      }
      return;
    }
    if (!requireFileContent(file.transactionText, file.setError)) return;
    try {
      await ai.processTransactionMatching();
    } catch (err) {
      workflow.setError(
        err instanceof Error ? err.message : 'Failed to process transactions',
      );
    } finally {
      onLoadingChange?.(false);
    }
  }

  async function runCompareBudgetIntegrated() {
    try {
      if (transactionSource === 'plaid') {
        await ai.startAnalysis();
        return;
      }
      if (!requireFileContent(file.transactionText, file.setError)) return;
      const txns = buildFileTransactions(
        file.fileNames,
        file.accountNames,
        file.parsedTransactionsByFile,
        budgetAccounts,
      );
      await ai.startAnalysis(txns);
    } catch (err) {
      workflow.setError(
        err instanceof Error ? err.message : 'Failed to analyze budget',
      );
    }
  }

  return { runIntegratedAnalysis };
}
