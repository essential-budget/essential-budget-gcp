import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { auth } from '@/core/config/firebase-config';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { buildApiUrl } from '@/config/api';
import * as AILogger from '@/utils/aiDebugLogger';
import type { AIErrorInfo } from '@/features/ai/transaction-analysis/components/AIErrorModal';
import type { LoadingStage } from '@/features/ai/transaction-analysis/components/AILoadingModal';

interface FileSection {
  accountName: string;
  content: string;
}

export function useAIBudgetCreation() {
  const history = useHistory();
  const { budgetTrackerService, setBudgetCreationSuccess } = useApp();

  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] =
    useState<LoadingStage>('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');
  const [aiError, setAiError] = useState<AIErrorInfo | null>(null);

  const createBudget = async (
    budgetName: string,
    currency: string,
    colorTheme: string,
    fileSections: FileSection[],
    scheduleStartDate: string,
  ) => {
    setAiLoading(true);
    setAiLoadingStage('analyzing');
    setAiLoadingMessage('Analyzing your transaction patterns...');
    setAiError(null);

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('User not authenticated');
      }
      const token = await currentUser.getIdToken();

      const transactionText = fileSections.map((f) => f.content).join('\n\n');
      AILogger.logAIRequest({
        iconTheme: colorTheme,
        csvLines: transactionText.split('\n').length,
        csvPreview: transactionText.split('\n').slice(0, 10).join('\n'),
        prompt: `Budget: ${budgetName}`,
      });

      setAiLoadingMessage(
        'Processing with AI to create categories and recurring items...',
      );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minute timeout

      console.log('[AI Budget] Starting fetch request to backend...');

      try {
        const response = await fetch(
          buildApiUrl('/api/budgets/create-with-ai'),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              budgetName,
              currency,
              colorTheme,
              fileSections,
              scheduleStartDate,
            }),
            signal: controller.signal,
          },
        );

        console.log(
          '[AI Budget] Response received:',
          response.status,
          response.statusText,
        );
        clearTimeout(timeoutId);

        if (!response.ok) {
          console.log('[AI Budget] Response not OK, parsing error...');
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);

          // Handle validation errors (422) with detailed feedback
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

        console.log('[AI Budget] Parsing successful response...');
        const result = await response.json();
        console.log('[AI Budget] Result received from backend:', result);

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

        // Refresh budgets list to include the newly created budget
        console.log('[AI Budget Creation] Loading budgets list');
        await budgetTrackerService.loadBudgets();

        // Select the newly created budget
        console.log(
          '[AI Budget Creation] Selecting newly created budget:',
          result.budgetId,
        );
        await budgetTrackerService.selectBudget(result.budgetId);
        console.log('[AI Budget Creation] Budget selection complete');

        // Set success data for display
        const successData = {
          budgetName,
          itemCount: result.itemCount,
          categoryCount: result.categoryCount,
          accountCount: result.accountCount,
          budgetId: result.budgetId,
        };

        setBudgetCreationSuccess(successData);

        AILogger.logBudgetCreation({
          name: budgetName,
          accounts: result.accountCount,
          categories: result.categoryCount,
          items: result.itemCount,
          totalCost: 0,
          isComplete: true,
        });

        // Navigate to the budgets page
        history.push('/tracker/budgets');

        setAiLoading(false);
      } catch (fetchError: any) {
        clearTimeout(timeoutId);

        // Handle timeout errors
        if (fetchError.name === 'AbortError') {
          console.error('Request timeout after 5 minutes');
          throw new Error(
            'AI processing took too long and timed out after 5 minutes. Please try with fewer transactions or a shorter date range.',
          );
        }

        // Handle network errors
        if (
          fetchError instanceof TypeError &&
          fetchError.message.includes('fetch')
        ) {
          console.error('Network error - cannot connect to backend');
          throw new Error(
            'Cannot connect to the backend server. Please check your internet connection and try again.',
          );
        }

        // Re-throw other errors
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
      } else if (errorMessage.includes('timed out after 5 minutes')) {
        errorInfo = {
          title: 'AI Processing Timeout',
          message:
            'The AI processing took too long to complete. This usually means you have too many transactions. Please try uploading files with fewer transactions or a shorter date range (we recommend 3-6 months maximum).',
          isRetryable: true,
          originalError: errorMessage,
        };
      } else if (errorMessage.includes('Cannot connect to')) {
        errorInfo = {
          title: 'Connection Error',
          message:
            'Unable to connect to the server. Please check your internet connection and try again.',
          isRetryable: true,
          originalError: errorMessage,
        };
      } else if (
        errorMessage.includes('token count') ||
        errorMessage.includes('exceeds the maximum')
      ) {
        errorInfo = {
          title: 'File Size Too Large for AI',
          message:
            'Your transaction files contain too much data for AI processing. Please upload smaller files with shorter date ranges (max 200KB per file, 600KB total).',
          isRetryable: false,
          originalError: errorMessage,
        };
      } else if (
        errorMessage.includes('temporarily unavailable') ||
        errorMessage.includes('quota') ||
        errorMessage.includes('rate limit')
      ) {
        errorInfo = {
          title: 'AI Service Temporarily Unavailable',
          message:
            'The AI service has reached its rate limit or quota. Please try again in a few minutes, or reduce the size of your uploaded files.',
          isRetryable: true,
          originalError: errorMessage,
        };
      } else {
        errorInfo = {
          title: 'Processing Error',
          message: 'Failed to create budget. Please try again.',
          isRetryable: true,
          originalError: errorMessage,
        };
      }

      setAiError(errorInfo);
    }
  };

  return {
    aiLoading,
    aiLoadingStage,
    aiLoadingMessage,
    aiError,
    setAiError,
    createBudget,
  };
}
