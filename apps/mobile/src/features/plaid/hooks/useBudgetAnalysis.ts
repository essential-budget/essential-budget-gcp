import { useState, useCallback, useRef, useEffect } from 'react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { buildApiUrl } from '@/config/api';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';

/**
 * Server-reported analysis path. Set by the /analyze route.
 *   - 'plaid-deterministic': computed without an AI call from Plaid streams
 *     + recent transactions. Re-running is free, so we drop the
 *     "uses AI credits" copy from the unchanged-data warning.
 *   - 'file-hybrid': deterministic for amount-changes + inactive, AI for
 *     new-item periodicity on the filtered remainder.
 *   - 'ai': legacy pure-AI path (no Plaid, no file uploaded).
 */
export type CompareBudgetAnalysisPath =
  | 'plaid-deterministic'
  | 'file-hybrid'
  | 'ai';

interface AnalysisResult extends BudgetAnalysisResponse {
  dataHash?: string;
  analysisPath?: CompareBudgetAnalysisPath;
}

/** Transaction from file upload, passed to the analyze endpoint */
export interface FileTransaction {
  accountName: string;
  date: string;
  description: string;
  /** Amount in cents */
  amount: number;
}

interface UseBudgetAnalysisReturn {
  analysis: BudgetAnalysisResponse | null;
  loading: boolean;
  error: Error | null;
  /** True if data hasn't changed since last analysis — UI should show warning */
  dataUnchanged: boolean;
  /** Server-reported path; drives copy variation (e.g. "uses AI credits"). */
  analysisPath: CompareBudgetAnalysisPath | null;
  /** Start analysis: syncs data, checks for changes, calls AI */
  analyze: (
    budgetId: string,
    fileTransactions?: FileTransaction[],
  ) => Promise<BudgetAnalysisResponse | null>;
  /** Force re-analyze despite no changes (user confirmed) */
  forceAnalyze: (
    budgetId: string,
    fileTransactions?: FileTransaction[],
  ) => Promise<BudgetAnalysisResponse | null>;
  /** Dismiss the unchanged warning */
  dismissUnchanged: () => void;
  /** Get the AI prompt text for BYOAI flow (no AI call) */
  generatePrompt: (
    budgetId: string,
    fileTransactions?: FileTransaction[],
  ) => Promise<string | null>;
}

/**
 * Hook for AI-powered budget analysis.
 *
 * Two-phase approach:
 * 1. Sync data + get hash (no AI call) → if hash matches previous, warn user
 * 2. If data changed (or user confirmed), call AI for full analysis
 *
 * Supports both Plaid (server-side sync) and file-uploaded transactions.
 */
export function useBudgetAnalysis(): UseBudgetAnalysisReturn {
  const [analysis, setAnalysis] = useState<BudgetAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [dataUnchanged, setDataUnchanged] = useState(false);
  const [analysisPath, setAnalysisPath] =
    useState<CompareBudgetAnalysisPath | null>(null);
  const lastDataHashRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Abort in-flight requests on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const dismissUnchanged = useCallback(() => {
    setDataUnchanged(false);
  }, []);

  const buildRequestInit = (fileTransactions?: FileTransaction[]) => {
    if (fileTransactions?.length) {
      return {
        method: 'POST' as const,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: fileTransactions }),
      };
    }
    return { method: 'POST' as const };
  };

  const callEndpoint = async (
    budgetId: string,
    hashOnly: boolean,
    fileTransactions?: FileTransaction[],
  ): Promise<AnalysisResult | null> => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();
    const url = buildApiUrl(
      `/api/budgets/${encodeURIComponent(budgetId)}/analyze${hashOnly ? '?hashOnly=true' : ''}`,
    );
    const response = await fetchWithAuth(url, {
      ...buildRequestInit(fileTransactions),
      signal: abortControllerRef.current.signal,
    });

    if (!response.ok) {
      if (response.status === 403) return null;
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || 'Budget analysis failed',
      );
    }

    return await response.json();
  };

  const analyze = useCallback(
    async (
      budgetId: string,
      fileTransactions?: FileTransaction[],
    ): Promise<BudgetAnalysisResponse | null> => {
      setLoading(true);
      setError(null);
      setDataUnchanged(false);

      try {
        // Phase 1: Check if anything changed (backend syncs Plaid data internally for Plaid path)
        const hashCheck = await callEndpoint(budgetId, true, fileTransactions);
        if (!hashCheck) {
          setAnalysis(null);
          return null;
        }

        if (hashCheck.analysisPath) setAnalysisPath(hashCheck.analysisPath);

        // If data is identical to last analysis, warn instead of calling AI
        if (
          hashCheck.dataHash &&
          hashCheck.dataHash === lastDataHashRef.current
        ) {
          setDataUnchanged(true);
          setLoading(false);
          return null; // Signal unchanged — caller should use current analysis state
        }

        // Phase 2: Data changed — call AI
        const data = await callEndpoint(budgetId, false, fileTransactions);
        if (!data) {
          setAnalysis(null);
          return null;
        }

        if (data.dataHash) {
          lastDataHashRef.current = data.dataHash;
        }
        if (data.analysisPath) setAnalysisPath(data.analysisPath);

        setAnalysis(data);
        return data;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Unknown error'));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const forceAnalyze = useCallback(
    async (
      budgetId: string,
      fileTransactions?: FileTransaction[],
    ): Promise<BudgetAnalysisResponse | null> => {
      setLoading(true);
      setError(null);
      setDataUnchanged(false);

      try {
        const data = await callEndpoint(budgetId, false, fileTransactions);
        if (!data) {
          setAnalysis(null);
          return null;
        }

        if (data.dataHash) {
          lastDataHashRef.current = data.dataHash;
        }
        if (data.analysisPath) setAnalysisPath(data.analysisPath);

        setAnalysis(data);
        return data;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Unknown error'));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const generatePrompt = useCallback(
    async (
      budgetId: string,
      fileTransactions?: FileTransaction[],
    ): Promise<string | null> => {
      setLoading(true);
      setError(null);

      try {
        abortControllerRef.current?.abort();
        abortControllerRef.current = new AbortController();
        const url = buildApiUrl(
          `/api/budgets/${encodeURIComponent(budgetId)}/analyze?promptOnly=true`,
        );
        const response = await fetchWithAuth(url, {
          ...buildRequestInit(fileTransactions),
          signal: abortControllerRef.current.signal,
        });

        if (!response.ok) {
          if (response.status === 403) return null;
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            errorData.message || errorData.error || 'Failed to generate prompt',
          );
        }

        const data = await response.json();
        return data.prompt || null;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Unknown error'));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  return {
    analysis,
    loading,
    error,
    dataUnchanged,
    analysisPath,
    analyze,
    forceAnalyze,
    dismissUnchanged,
    generatePrompt,
  };
}
