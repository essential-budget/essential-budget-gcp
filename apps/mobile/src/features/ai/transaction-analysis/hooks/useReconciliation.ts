import { useState, useCallback } from 'react';
import {
  useBudgetAnalysis,
  type FileTransaction,
  type CompareBudgetAnalysisPath,
} from '@/features/plaid/hooks/useBudgetAnalysis';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';

export type ReconciliationMode = 'auto-resolve' | 'compare-budget';
export type TransactionSource = 'file' | 'plaid';

interface UseReconciliationConfig {
  budgetId: string;
  availableModes: ReconciliationMode[];
  defaultMode?: ReconciliationMode;
  isLinkedPlaidBudget: boolean;
}

interface UseReconciliationReturn {
  // Mode
  mode: ReconciliationMode;
  setMode: (mode: ReconciliationMode) => void;

  // Transaction source
  transactionSource: TransactionSource;
  setTransactionSource: (source: TransactionSource) => void;

  // Compare Budget state (from useBudgetAnalysis)
  analysis: BudgetAnalysisResponse | null;
  analysisLoading: boolean;
  analysisError: Error | null;
  dataUnchanged: boolean;
  analysisPath: CompareBudgetAnalysisPath | null;
  startAnalysis: (
    fileTransactions?: FileTransaction[],
  ) => Promise<BudgetAnalysisResponse | null>;
  forceAnalysis: (
    fileTransactions?: FileTransaction[],
  ) => Promise<BudgetAnalysisResponse | null>;
  dismissUnchanged: () => void;
  generateAnalysisPrompt: (
    fileTransactions?: FileTransaction[],
  ) => Promise<string | null>;

  // Reset
  reset: () => void;
}

/**
 * Orchestration hook for the unified ReconciliationDialog.
 * Manages mode selection, transaction source, and delegates to
 * useBudgetAnalysis for the compare-budget mode.
 *
 * The auto-resolve mode delegates to usePlannerMode, which is
 * managed directly by the ReconciliationDialog (it needs access
 * to more state than this hook can provide).
 */
export function useReconciliation(
  config: UseReconciliationConfig,
): UseReconciliationReturn {
  const { budgetId, availableModes, defaultMode, isLinkedPlaidBudget } = config;

  const [mode, setMode] = useState<ReconciliationMode>(
    defaultMode || availableModes[0],
  );
  const [transactionSource, setTransactionSource] = useState<TransactionSource>(
    isLinkedPlaidBudget ? 'plaid' : 'file',
  );

  // Compare Budget analysis
  const budgetAnalysis = useBudgetAnalysis();

  const startAnalysis = useCallback(
    async (fileTransactions?: FileTransaction[]) => {
      return budgetAnalysis.analyze(budgetId, fileTransactions);
    },
    [budgetId, budgetAnalysis.analyze],
  );

  const forceAnalysis = useCallback(
    async (fileTransactions?: FileTransaction[]) => {
      return budgetAnalysis.forceAnalyze(budgetId, fileTransactions);
    },
    [budgetId, budgetAnalysis.forceAnalyze],
  );

  const generateAnalysisPrompt = useCallback(
    async (fileTransactions?: FileTransaction[]) => {
      return budgetAnalysis.generatePrompt(budgetId, fileTransactions);
    },
    [budgetId, budgetAnalysis.generatePrompt],
  );

  const reset = useCallback(() => {
    setMode(defaultMode || availableModes[0]);
    setTransactionSource(isLinkedPlaidBudget ? 'plaid' : 'file');
    budgetAnalysis.dismissUnchanged();
  }, [
    defaultMode,
    availableModes,
    isLinkedPlaidBudget,
    budgetAnalysis.dismissUnchanged,
  ]);

  return {
    mode,
    setMode,
    transactionSource,
    setTransactionSource,
    analysis: budgetAnalysis.analysis,
    analysisLoading: budgetAnalysis.loading,
    analysisError: budgetAnalysis.error,
    dataUnchanged: budgetAnalysis.dataUnchanged,
    analysisPath: budgetAnalysis.analysisPath,
    startAnalysis,
    forceAnalysis,
    dismissUnchanged: budgetAnalysis.dismissUnchanged,
    generateAnalysisPrompt,
    reset,
  };
}
