import { useState, useCallback } from 'react';
import {
  PromptGenerationService,
  aiTransactionMatchingResponseSchema,
  BudgetAnalysisAIResponseSchema,
} from '@my-eb-app/shared';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';
import type { FlowEvent, Flow } from '@my-eb-app/shared/types/budget-tracker';
import type { FileTransaction } from '@/features/plaid/hooks/useBudgetAnalysis';
import { validateAIResponse } from '../utils/validateAIResponse';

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

/** Collect existing transaction hashes from planner flow events for dedup. */
function collectExistingHashes(plannerFlowEvents: FlowEvent[]): Set<string> {
  const hashes = new Set<string>();
  for (const event of plannerFlowEvents) {
    for (const entry of event.item?.txHsh ?? []) {
      hashes.add(entry.h);
    }
  }
  return hashes;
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

/** Build account sections for auto-resolve prompt generation. */
function buildAutoResolvePromptSections(
  fileNames: string[],
  accountNames: Record<string, string>,
  parsedByFile: Record<string, any[]>,
  budgetAccounts: any[],
  plannerFlowEvents: FlowEvent[],
  existingHashes: Set<string>,
) {
  return fileNames.map((fileName, index) => {
    const accountName = resolveAccountName(
      accountNames[fileName],
      budgetAccounts,
      `Account ${index + 1}`,
    );
    const unique = (parsedByFile[fileName] || []).filter(
      (tx: any) => !tx.hash || !existingHashes.has(tx.hash),
    );
    const header = 'Date,Description,Amount,Hash';
    const lines = unique
      .map(
        (tx: any) => `${tx.date},"${tx.description}",${tx.amount},"${tx.hash}"`,
      )
      .join('\n');
    return {
      fileName,
      accountId: accountNames[fileName],
      accountName,
      content: lines ? `${header}\n${lines}` : header,
      // `scheduledItemEvents` is the wire key for the match-transactions payload
      scheduledItemEvents: plannerFlowEvents.slice(0, 100),
    };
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

  const skippedHashes = result.summary?.skippedHashes || 0;
  ui.showInfo(
    skippedHashes > 0 ? 'Hash Verification Failed' : 'No Matches Found',
    skippedHashes > 0
      ? `None of the ${skippedHashes} hash value(s) in the AI response matched your uploaded transaction file. This typically happens when:\n\n• The AI modified or truncated the hash values\n• You're using an AI response from a different transaction file\n• The AI hallucinated hash values instead of copying them\n\nPlease regenerate the prompt with your current file and ask the AI to copy hash values exactly as shown.`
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
  processAIResponse: (response: string) => Promise<void>;
  processTransactionMatching: (config?: any) => Promise<void>;
  startAnalysis: (fileTransactions?: FileTransaction[]) => Promise<any>;
  generateAnalysisPrompt: (
    fileTransactions?: FileTransaction[],
  ) => Promise<string | null>;
  fetchPlaidTransactions: (...args: any[]) => Promise<any>;
}

interface WorkflowActions {
  goToPromptStep: (prompt: string) => void;
  setError: (msg: string) => void;
  setValidationErrors: (errors: string[]) => void;
  setPlannerError: (error: any) => void;
}

interface UseReconciliationHandlersConfig {
  mode: 'auto-resolve' | 'compare-budget';
  transactionSource: 'file' | 'plaid';
  flows: Flow[];
  budgetAccounts: any[];
  plannerFlowEvents: FlowEvent[];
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
 * prompt generation, response validation, and integrated AI dispatch.
 */
export function useReconciliationHandlers(
  config: UseReconciliationHandlersConfig,
) {
  const {
    mode,
    transactionSource,
    flows,
    budgetAccounts,
    plannerFlowEvents,
    linkedPlaidAccountIds,
    onLoadingChange,
    file,
    ai,
    workflow,
  } = config;

  const [compareBudgetAnalysis, setCompareBudgetAnalysis] =
    useState<BudgetAnalysisResponse | null>(null);
  const isAutoResolve = mode === 'auto-resolve';

  /** Live-validate AI response text as the user types. Returns null if not parseable yet. */
  const validateResponse = useCallback(
    (value: string) => {
      if (!value.trim()) return undefined;
      return isAutoResolve
        ? validateAIResponse(value, aiTransactionMatchingResponseSchema)
        : validateAIResponse(value, BudgetAnalysisAIResponseSchema);
    },
    [isAutoResolve],
  );

  /** Generate a BYOAI prompt for the current mode. */
  const generatePrompt = useCallback(async () => {
    if (!requireFileContent(file.transactionText, file.setError)) return;

    try {
      if (isAutoResolve) {
        const sections = buildAutoResolvePromptSections(
          file.fileNames,
          file.accountNames,
          file.parsedTransactionsByFile,
          budgetAccounts,
          plannerFlowEvents,
          collectExistingHashes(plannerFlowEvents),
        );
        workflow.goToPromptStep(
          PromptGenerationService.generatePlannerMatchingPromptWithContext(
            sections,
          ),
        );
      } else {
        const txns = buildFileTransactions(
          file.fileNames,
          file.accountNames,
          file.parsedTransactionsByFile,
          budgetAccounts,
        );
        const prompt = await ai.generateAnalysisPrompt(txns);
        if (prompt) workflow.goToPromptStep(prompt);
        else workflow.setError('Failed to generate prompt. Please try again.');
      }
    } catch (err) {
      workflow.setError(
        err instanceof Error ? err.message : 'Failed to generate prompt',
      );
    }
  }, [isAutoResolve, file, budgetAccounts, plannerFlowEvents, workflow, ai]);

  /** Process a pasted BYOAI response for the current mode. */
  const processResponse = useCallback(
    async (aiResponse: string) => {
      workflow.setError('');
      workflow.setValidationErrors([]);
      workflow.setPlannerError(null);

      try {
        if (isAutoResolve) {
          await ai.processAIResponse(aiResponse);
          return;
        }

        const result = validateAIResponse(
          aiResponse,
          BudgetAnalysisAIResponseSchema,
        );
        if (!result) {
          workflow.setError(
            'Failed to parse AI response. Please check the format.',
          );
          return;
        }
        if (!result.success) {
          workflow.setValidationErrors(result.errors);
          return;
        }
        const validIds = new Set(flows.map((f) => f.id));
        result.data.updates = result.data.updates.filter((u) =>
          validIds.has(u.flowId),
        );
        result.data.removals = result.data.removals.filter((r) =>
          validIds.has(r.flowId),
        );
        setCompareBudgetAnalysis(result.data);
      } catch (err) {
        workflow.setError(
          err instanceof Error ? err.message : 'Failed to process AI response',
        );
      }
    },
    [isAutoResolve, flows, ai, workflow],
  );

  /** Run integrated AI analysis for the current mode and transaction source. */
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

  return {
    validateResponse,
    generatePrompt,
    processResponse,
    runIntegratedAnalysis,
    compareBudgetAnalysis,
    setCompareBudgetAnalysis,
  };
}
