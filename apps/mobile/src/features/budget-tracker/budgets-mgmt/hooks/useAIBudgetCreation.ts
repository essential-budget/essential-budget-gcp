import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import * as AILogger from '@/utils/aiDebugLogger';
import type { AIErrorInfo } from '@/features/ai/transaction-analysis/components/AIErrorModal';
import type { PlaidAccountInfo } from '@/features/plaid';
import {
  convertPlaidTransactions,
  buildPlaidFileHandlingState,
} from '@/features/plaid';

interface FileSection {
  accountName: string;
  content: string;
  plaidAccountId?: string;
  recurringStreams?: Array<{
    merchantName: string;
    frequency: string;
    lastAmount: number;
    isActive: boolean;
    streamId?: string;
    streamType?: string;
    categoryPrimary?: string;
  }>;
}

export function useAIBudgetCreation() {
  const history = useHistory();
  const { budgetTrackerService, setBudgetCreationSuccess } = useApp();

  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] = useState('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');
  const [aiError, setAiError] = useState<AIErrorInfo | null>(null);

  /**
   * Syncs Plaid data and builds FileSections from stored transactions + recurring streams.
   * Used when creating a budget from Plaid bank connections.
   */
  const fetchPlaidTransactionsAsFileSections = async (
    accountIds: string[],
    plaidAccountsInfo?: PlaidAccountInfo[],
  ): Promise<FileSection[]> => {
    // 1. Sync latest from Plaid API
    setAiLoadingMessage('Syncing with your bank...');
    await fetchWithAuth(buildApiUrl('/api/plaid/transactions'), {
      method: 'POST',
      body: JSON.stringify({ accountIds }),
    });

    // 1b. Fetch real-time balances and refresh recurring streams in parallel (non-fatal)
    await Promise.all([
      fetchWithAuth(buildApiUrl('/api/plaid/balances')).catch((err) => {
        console.warn('[AI Budget] Balance fetch failed (non-fatal):', err);
      }),
      fetchWithAuth(buildApiUrl('/api/plaid/recurring/refresh'), {
        method: 'POST',
      }).catch((err) => {
        console.warn(
          '[AI Budget] Recurring streams refresh failed (non-fatal):',
          err,
        );
      }),
    ]);

    // 1c. Fetch recurring streams with streamId for deterministic sync
    const recurringByAccount = new Map<
      string,
      FileSection['recurringStreams']
    >();
    try {
      const subsResponse = await fetchWithAuth(
        buildApiUrl('/api/plaid/recurring'),
      );
      if (subsResponse.ok) {
        const subsData = await subsResponse.json();
        for (const sub of subsData.subscriptions || []) {
          if (!sub.isActive) continue;
          const list = recurringByAccount.get(sub.plaidAccountId) || [];
          list.push({
            merchantName: sub.merchantName || sub.description,
            frequency: sub.frequency,
            lastAmount: sub.lastAmount,
            isActive: sub.isActive,
            streamId: sub.streamId,
            streamType: sub.streamType,
            categoryPrimary: sub.categoryPrimary,
          });
          recurringByAccount.set(sub.plaidAccountId, list);
        }
      }
    } catch {
      // Non-fatal — budget creation works without recurring data
    }

    // 2. Fetch all stored transactions from DB
    setAiLoadingMessage('Loading your transactions...');
    const storedResponse = await fetchWithAuth(
      buildApiUrl('/api/plaid/transactions/stored'),
      { method: 'POST', body: JSON.stringify({ accountIds }) },
    );

    if (!storedResponse.ok) {
      throw new Error('Failed to load stored transactions');
    }

    const storedData = await storedResponse.json();

    if (!storedData.transactions?.length) {
      throw new Error(
        'No transactions found. Please connect a bank account and try again.',
      );
    }

    // 3. Group transactions by account and convert to FileSections
    setAiLoadingMessage('Processing with AI...');

    const plaidInfoMap = new Map<string, PlaidAccountInfo>();
    if (plaidAccountsInfo) {
      for (const info of plaidAccountsInfo) {
        plaidInfoMap.set(info.plaidAccountId, info);
      }
    }

    const storedAccountMap = new Map<string, string>(
      storedData.accounts.map(
        (a: { accountId: string; accountName: string }) =>
          [a.accountId, a.accountName] as [string, string],
      ),
    );

    const buildAccountName = (accountId: string): string => {
      const info = plaidInfoMap.get(accountId);
      const storedName = storedAccountMap.get(accountId) || 'Bank Account';
      if (info?.institutionName) {
        const nameParts = storedName.split(' ');
        const accountType =
          nameParts.length > 1 ? nameParts[nameParts.length - 1] : storedName;
        return `${info.institutionName} ${accountType}`;
      }
      return storedName;
    };

    const txByAccount = new Map<
      string,
      Array<{
        plaidTransactionId: string;
        date: string;
        description: string;
        amount: number;
        hash: string;
        plaidAccountId: string;
      }>
    >();
    for (const tx of storedData.transactions) {
      const list = txByAccount.get(tx.plaidAccountId) || [];
      list.push(tx);
      txByAccount.set(tx.plaidAccountId, list);
    }

    const sections: FileSection[] = [];
    const usedNames = new Map<string, number>();
    for (const accountId of accountIds) {
      let accountName = buildAccountName(accountId);
      const count = usedNames.get(accountName) || 0;
      usedNames.set(accountName, count + 1);
      if (count > 0) accountName = `${accountName} ${count + 1}`;

      const transactions = txByAccount.get(accountId) || [];
      const converted = convertPlaidTransactions(transactions);
      const state = buildPlaidFileHandlingState(converted, accountName);
      sections.push({
        accountName,
        content: transactions.length > 0 ? state.transactionText : '',
        plaidAccountId: accountId,
        recurringStreams: recurringByAccount.get(accountId),
      });
    }

    return sections;
  };

  const createBudget = async (
    budgetName: string,
    currency: string,
    themeId: string | null,
    iconSetId: string | null,
    fileSections: FileSection[],
    scheduleStartDate: string,
    plaidAccountsToLink?: PlaidAccountInfo[],
    plaidAccountIds?: string[],
  ) => {
    setAiLoading(true);
    setAiLoadingStage('analyzing');
    setAiError(null);

    try {
      // If Plaid accounts selected, sync latest and build fileSections from stored data
      let effectiveFileSections = fileSections;
      if (plaidAccountIds?.length) {
        effectiveFileSections = await fetchPlaidTransactionsAsFileSections(
          plaidAccountIds,
          plaidAccountsToLink,
        );
      }

      const transactionText = effectiveFileSections
        .map((f) => f.content)
        .join('\n\n');
      AILogger.logAIRequest({
        csvLines: transactionText.split('\n').length,
        csvPreview: transactionText.split('\n').slice(0, 10).join('\n'),
        prompt: `Budget: ${budgetName}`,
      });

      setAiLoadingMessage(
        'Processing with AI to create categories and recurring items...',
      );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minute timeout

      try {
        const response = await fetchWithAuth(
          buildApiUrl('/api/budgets/create-with-ai'),
          {
            method: 'POST',
            body: JSON.stringify({
              budgetName,
              currency,
              themeId,
              iconSetId,
              fileSections: effectiveFileSections,
              scheduleStartDate,
              ...(plaidAccountIds?.length && { plaidDataPresent: true }),
            }),
          },
        );

        clearTimeout(timeoutId);

        if (!response.ok) {
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);

          if (
            response.status === 422 &&
            errorData.details &&
            Array.isArray(errorData.details)
          ) {
            const error = new Error(errorData.error || 'Validation failed');
            (error as any).validationErrors = errorData.details;
            (error as any).isValidationError = true;
            throw error;
          }

          throw new Error(errorData.error || 'Failed to process with AI');
        }

        const result = await response.json();

        if (!result.success || !result.budgetId) {
          throw new Error('Backend failed to create budget');
        }

        AILogger.logAIResponse({
          model: result.model,
          tokens: result.tokens,
          response: { budgetId: result.budgetId },
          isRefinement: false,
        });

        AILogger.logValidationSuccess();
        setAiLoadingStage('finalizing');
        setAiLoadingMessage('Finalizing your budget...');

        await budgetTrackerService.loadBudgets();
        await budgetTrackerService.selectBudget(result.budgetId);

        setBudgetCreationSuccess({
          budgetName,
          itemCount: result.itemCount,
          categoryCount: result.categoryCount,
          accountCount: result.accountCount,
          budgetId: result.budgetId,
        });

        AILogger.logBudgetCreation({
          name: budgetName,
          accounts: result.accountCount,
          categories: result.categoryCount,
          items: result.itemCount,
          totalCost: 0,
          isComplete: true,
        });

        history.push('/tracker/budgets');
        setAiLoading(false);
      } catch (fetchError: any) {
        clearTimeout(timeoutId);

        if (fetchError.name === 'AbortError') {
          throw new Error(
            'AI processing took too long and timed out after 5 minutes. Please try with fewer transactions or a shorter date range.',
          );
        }

        if (
          fetchError instanceof TypeError &&
          fetchError.message.includes('fetch')
        ) {
          throw new Error(
            'Cannot connect to the backend server. Please check your internet connection and try again.',
          );
        }

        throw fetchError;
      }
    } catch (err) {
      console.error('Error processing with AI:', err);
      setAiLoading(false);

      const errorMessage =
        err instanceof Error ? err.message : 'An error occurred';
      const isValidationError =
        err instanceof Error && (err as any).isValidationError;
      const validationErrors =
        err instanceof Error && (err as any).validationErrors;

      let errorInfo: AIErrorInfo;
      if (isValidationError && validationErrors) {
        const errorList = validationErrors
          .map((e: string) => `• ${e}`)
          .join('\n');
        errorInfo = {
          title: 'AI Generated Invalid Data',
          message: `The AI made some mistakes. Please try again or use manual budget creation.\n\n${errorList}`,
          isRetryable: true,
          originalError: errorMessage,
        };
      } else if (errorMessage.includes('User not authenticated')) {
        errorInfo = {
          title: 'Authentication Required',
          message:
            'Your session has expired. Please sign in again to continue.',
          isRetryable: false,
          originalError: errorMessage,
        };
      } else if (
        errorMessage.includes('timeout') ||
        errorMessage.includes('timed out')
      ) {
        errorInfo = {
          title: 'Processing Timeout',
          message:
            'AI processing took too long. Try again with fewer transactions.',
          isRetryable: true,
          originalError: errorMessage,
        };
      } else if (
        errorMessage.includes('No transactions found') ||
        errorMessage.includes('No recurring transactions')
      ) {
        errorInfo = {
          title: 'No Transactions',
          message: errorMessage,
          isRetryable: false,
          originalError: errorMessage,
        };
      } else if (
        errorMessage.includes('Cannot connect') ||
        errorMessage.includes('fetch')
      ) {
        errorInfo = {
          title: 'Connection Error',
          message:
            'Cannot connect to the server. Please check your internet connection and try again.',
          isRetryable: true,
          originalError: errorMessage,
        };
      } else {
        errorInfo = {
          title: 'Processing Error',
          message:
            'Failed to create budget. Please try again or use manual budget creation.',
          isRetryable: true,
          originalError: errorMessage,
        };
      }

      setAiError(errorInfo);
    }
  };

  return {
    createBudget,
    aiLoading,
    aiLoadingStage,
    aiLoadingMessage,
    aiError,
    setAiError,
  };
}
