import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { auth } from '@/core/config/firebase-config';
import { DateUtils } from '@/core/utils/DateUtils';
import { TransactionAnalysisService } from '../services/TransactionAnalysisService';
import { BackupRestoreService, type BackupData } from '@/services/BackupRestoreService';
import type { ValidatedBackupData } from '@my-eb-app/shared';
import * as AILogger from '@/utils/aiDebugLogger';
import { buildApiUrl } from '@/config/api';

export interface AIHandlerConfig {
  mode: 'budget' | 'accounts' | 'planner';
  userId: string;
  firestore: any;
  budgetTrackerService: any;
  setBudgetCreationSuccess: (data: any) => void;
}

export function useAITransactionHandlers(config: AIHandlerConfig) {
  const history = useHistory();
  const service = TransactionAnalysisService.getInstance();

  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [loadingStage, setLoadingStage] = useState<'analyzing' | 'creating' | 'finalizing'>('analyzing');
  const [loadingMessage, setLoadingMessage] = useState('');
  const [aiError, setAiError] = useState<any>(null);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [successMessage, setSuccessMessage] = useState('');

  const generateUniqueBudgetName = async (baseName: string): Promise<string> => {
    try {
      const existingBudgets = await config.budgetTrackerService.getBudgets();
      const activeBudgets = existingBudgets.filter((b: any) => !b.x);

      const nameExists = activeBudgets.some((b: any) => b.nm === baseName);
      if (!nameExists) {
        return baseName;
      }

      let counter = 2;
      while (activeBudgets.some((b: any) => b.nm === `${baseName} ${counter}`)) {
        counter++;
      }

      return `${baseName} ${counter}`;
    } catch (error) {
      console.error('Error checking existing budgets:', error);
      return baseName;
    }
  };

  const restoreBudgetFromBackup = async (backup: ValidatedBackupData) => {
    if (!config.userId) {
      setError('User not authenticated');
      return;
    }

    console.log('[AI Budget] Starting budget restoration - showing loading modal');
    setIsCreating(true);
    setLoadingStage('analyzing');
    setLoadingMessage('Preparing your financial data...');
    setValidationErrors([]); // Clear any previous validation errors

    try {
      const uniqueBudgetName = await generateUniqueBudgetName(backup.budget.nm);
      const backupService = new BackupRestoreService();

      const backupData: BackupData = {
        backupDate: DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
        backupType: 'complete' as const,
        budget: {
          ...backup.budget,
          ai: true,
          int: true, // Premium integrated AI
        },
        accounts: backup.accounts,
        categories: backup.categories,
        items: backup.items,
      };

      setLoadingStage('creating');
      setLoadingMessage('Building your personalized budget structure...');

      const result = await backupService.restoreFromBackupData(backupData, {
        targetType: 'new',
        newBudgetName: uniqueBudgetName,
        scheduleStartDate: DateUtils.toDateAtNoonUTC(new Date()),
      });

      if (!result.success) {
        // If there are validation errors, set them to state for display
        if (result.errors && result.errors.length > 0) {
          setValidationErrors(result.errors);
          throw new Error('Backup validation failed');
        }
        throw new Error('Failed to restore budget');
      }

      setLoadingStage('finalizing');
      setLoadingMessage('Organizing categories and setting up accounts...');

      // Refresh budgets list to include the newly created budget
      await config.budgetTrackerService.loadBudgets();

      await config.budgetTrackerService.selectBudget(result.budgetId);

      const successData = {
        budgetName: uniqueBudgetName,
        itemCount: result.itemCount,
        categoryCount: result.categoryCount,
        accountCount: result.accountCount,
        budgetId: result.budgetId,
      };

      config.setBudgetCreationSuccess(successData);
      history.push('/tracker/budgets');
    } catch (err) {
      console.error('Error creating budget:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to create budget. Please try again.',
      );
    } finally {
      setIsCreating(false);
    }
  };

  const processAIBudgetCreation = async (
    prompt: string,
    transactionText: string,
    colorTheme: string,
    expectedAccountNames: string[],
    budgetName: string,
    currency: string,
    onLoadingChange?: (isLoading: boolean, stage?: 'analyzing' | 'creating' | 'finalizing', message?: string) => void,
  ) => {
    setIsProcessingAI(true);
    setError('');
    setLoadingStage('analyzing');
    setLoadingMessage('Analyzing your transaction patterns...');
    onLoadingChange?.(true, 'analyzing', 'Analyzing your transaction patterns...');
    let totalCost = 0;

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('User not authenticated');
      }
      const token = await currentUser.getIdToken();

      AILogger.logAIRequest({
        iconTheme: colorTheme,
        csvLines: transactionText.split('\n').length,
        csvPreview: transactionText.split('\n').slice(0, 10).join('\n'),
        prompt,
      });

      setLoadingMessage('Processing with AI to identify recurring expenses...');
      onLoadingChange?.(true, 'analyzing', 'Processing with AI to identify recurring expenses...');

      // Create an AbortController for timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minute timeout

      console.log('[AI Budget] Starting fetch request to backend...');
      console.log('[AI Budget] Backend URL:', buildApiUrl('/api/budgets/create-with-ai'));
      console.log('[AI Budget] Token present:', !!token);

      // Convert transaction text to fileSections format
      // Create one section per expected account, or a single section if no accounts specified
      const fileSections = expectedAccountNames.length > 0
        ? expectedAccountNames.map(accountName => ({
            accountName,
            content: transactionText,
          }))
        : [{
            accountName: 'Checking',
            content: transactionText,
          }];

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
            }),
            signal: controller.signal,
          },
        );

        console.log('[AI Budget] Response received:', response.status, response.statusText);

        clearTimeout(timeoutId);

        if (!response.ok) {
          console.log('[AI Budget] Response not OK, parsing error...');
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);
          throw new Error(errorData.error || 'Failed to process with AI');
        }

        console.log('[AI Budget] Parsing successful response...');
        const result = await response.json();
        console.log('[AI Budget] Result received from backend:', result);

        // Backend now creates the budget server-side and returns the result
        if (!result.success || !result.budgetId) {
          throw new Error('Backend failed to create budget');
        }

        const { cost: responseCost } = AILogger.logAIResponse({
          model: result.model,
          tokens: result.tokens,
          response: { budgetId: result.budgetId }, // Budget already created
          isRefinement: false,
        });
        totalCost += responseCost;

        // Budget is already created and validated server-side
        AILogger.logValidationSuccess();
        setLoadingStage('finalizing');
        setLoadingMessage('Finalizing your budget...');
        onLoadingChange?.(true, 'finalizing', 'Finalizing your budget...');

        // Refresh budgets list to include the newly created budget
        await config.budgetTrackerService.loadBudgets();

        // Select the newly created budget
        await config.budgetTrackerService.selectBudget(result.budgetId);

        // Set success data for display
        const successData = {
          budgetName,
          itemCount: result.itemCount,
          categoryCount: result.categoryCount,
          accountCount: result.accountCount,
          budgetId: result.budgetId,
        };

        config.setBudgetCreationSuccess(successData);

        AILogger.logBudgetCreation({
          name: budgetName,
          accounts: result.accountCount,
          categories: result.categoryCount,
          items: result.itemCount,
          totalCost,
          isComplete: true,
        });

        // Navigate to the budgets page
        history.push('/tracker/budgets');

        setIsProcessingAI(false);
        onLoadingChange?.(false);
      } catch (fetchError: any) {
        clearTimeout(timeoutId);

        // Handle timeout errors
        if (fetchError.name === 'AbortError') {
          console.error('Request timeout after 5 minutes - backend server may not be running or AI processing took too long');
          throw new Error('Request timed out after 5 minutes - please ensure the backend server is running on port 3000');
        }

        // Handle network errors
        if (fetchError instanceof TypeError && fetchError.message.includes('fetch')) {
          console.error('Network error - backend server may not be running');
          throw new Error('Cannot connect to backend server - please ensure the backend server is running on port 3000');
        }

        // Re-throw other errors
        throw fetchError;
      }
    } catch (err) {
      console.error('Error processing with AI:', err);
      setIsProcessingAI(false);
      onLoadingChange?.(false);

      const errorMessage = err instanceof Error ? err.message : 'An error occurred';

      if (errorMessage.includes('User not authenticated')) {
        setAiError({
          title: 'Authentication Required',
          message: 'Your session has expired. Please sign in again to continue.',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('Connection timeout') || errorMessage.includes('Cannot connect to backend')) {
        setAiError({
          title: 'Backend Server Not Running',
          message: 'Unable to connect to the AI backend server. Please start the backend server by running "npm run dev:backend" or "npm run dev" in the project root, then try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('token count') || errorMessage.includes('exceeds the maximum')) {
        setAiError({
          title: 'File Size Too Large for AI',
          message: 'Your transaction files contain too much data for AI processing. Please upload smaller files with shorter date ranges (max 200KB per file, 600KB total).',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else {
        setAiError({
          title: 'Processing Error',
          message: 'Failed to create budget. Please try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
      }
    }
  };

  const handleTransactionsAnalyzed = async (backup: ValidatedBackupData) => {
    if (config.mode === 'budget') {
      await restoreBudgetFromBackup(backup);
    } else {
      // Future: Handle account import for existing budget
      setError('Feature coming soon');
    }
  };

  return {
    isProcessingAI,
    isCreating,
    loadingStage,
    loadingMessage,
    aiError,
    setAiError,
    error,
    setError,
    validationErrors,
    setValidationErrors,
    successMessage,
    setSuccessMessage,
    processAIBudgetCreation,
    handleTransactionsAnalyzed,
    restoreBudgetFromBackup,
  };
}