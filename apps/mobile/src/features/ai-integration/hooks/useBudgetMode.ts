import { useState } from 'react';
import { auth } from '@/core/config/firebase-config';
import type { ColorTheme, ValidatedBackupData } from '@my-eb-app/shared';
import { BackupRestoreService } from '@/services/BackupRestoreService';
import { DateUtils } from '@/core/utils/DateUtils';
import * as AILogger from '@/utils/aiDebugLogger';
import { buildApiUrl } from '@/config/api';
import { TransactionAnalysisService } from '../services/TransactionAnalysisService';

export interface BudgetModeConfig {
  formData: { name: string; cur: string };
  colorTheme: ColorTheme;
  fileNames: string[];
  fileContents: { [fileName: string]: string };
  accountNames: { [fileName: string]: string };
  transactionText: string;
  isPremium: boolean;
  userId: string;
  firestore: any;
  budgetTrackerService: any;
  setBudgetCreationSuccess: (data: any) => void;
  onSuccess: (budgetId: string) => void;
}

export function useBudgetMode(config: BudgetModeConfig) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingStage, setLoadingStage] = useState<'analyzing' | 'creating' | 'finalizing'>('analyzing');
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState<any>(null);

  const service = TransactionAnalysisService.getInstance();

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
      throw new Error('User not authenticated');
    }

    console.log('[AI Budget] Starting budget restoration');
    setLoadingStage('creating');
    setLoadingMessage('Building your personalized budget structure...');

    const uniqueBudgetName = await generateUniqueBudgetName(backup.budget.nm);
    const backupService = new BackupRestoreService();

    const backupData = {
      backupDate: DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
      backupType: 'complete' as const,
      budget: {
        ...backup.budget,
        ai: true,
        int: config.isPremium,
      },
      accounts: backup.accounts,
      categories: backup.categories,
      items: backup.items,
    };

    const result = await backupService.restoreFromBackupData(backupData, {
      targetType: 'new',
      newBudgetName: uniqueBudgetName,
      scheduleStartDate: DateUtils.toDateAtNoonUTC(new Date()),
    });

    if (!result.success) {
      throw new Error(result.errors?.join(', ') || 'Failed to restore budget');
    }

    setLoadingStage('finalizing');
    setLoadingMessage('Organizing categories and setting up accounts...');

    await config.budgetTrackerService.selectBudget(result.budgetId);

    const successData = {
      budgetName: uniqueBudgetName,
      itemCount: result.itemCount || 0,
      categoryCount: result.newCategories?.length || 0,
      accountCount: result.newAccounts?.length || 0,
      budgetId: result.budgetId,
    };

    config.setBudgetCreationSuccess(successData);
    return result.budgetId;
  };

  const processBudgetCreation = async () => {
    setIsProcessing(true);
    setError(null);
    setLoadingStage('analyzing');
    setLoadingMessage('Analyzing your transaction patterns...');

    let totalCost = 0;

    try {
      // Build file sections
      const fileSections = config.fileNames.map((fileName, index) => ({
        fileName,
        accountName: config.accountNames[fileName] || `Account ${index + 1}`,
        content: config.fileContents[fileName] || '',
      }));

      // Get auth token
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('User not authenticated');
      }
      const token = await currentUser.getIdToken();

      // Log request
      AILogger.logAIRequest({
        iconTheme: config.colorTheme,
        csvLines: config.transactionText.split('\n').length,
        csvPreview: config.transactionText.split('\n').slice(0, 10).join('\n'),
        prompt: '[Prompt generated server-side]',
      });

      // Call backend - send parameters, not prompt
      // Backend will generate the prompt using the shared PromptGenerationService
      setLoadingMessage('Processing with AI to identify recurring expenses...');
      const response = await fetch(
        buildApiUrl('/api/budgets/ai-create'),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            budgetName: config.formData.name.trim(),
            currency: config.formData.cur,
            colorTheme: config.colorTheme,
            fileSections,
          }),
        },
      );

      if (!response.ok) {
        const errorData = await response.json();
        AILogger.logError('ERROR FROM BACKEND', errorData);

        // Handle validation errors from backend
        if (errorData.details && Array.isArray(errorData.details)) {
          throw new Error(`Validation failed: ${errorData.details.join(', ')}`);
        }

        throw new Error(errorData.error || 'Failed to process with AI');
      }

      const result = await response.json();

      // Backend now validates and imports, so we just need to handle the success
      if (!result.success || !result.budgetId) {
        throw new Error(result.error || 'Failed to create budget');
      }

      // Log response
      const { cost: responseCost } = AILogger.logAIResponse({
        model: result.model,
        tokens: result.tokens,
        response: { budgetId: result.budgetId }, // Backend no longer returns full JSON
        isRefinement: false,
      });
      totalCost += responseCost;

      AILogger.logValidationSuccess();

      // Budget already created by backend
      setLoadingStage('finalizing');
      setLoadingMessage('Finalizing your budget...');

      // Select the budget and prepare success data
      await config.budgetTrackerService.selectBudget(result.budgetId);

      const successData = {
        budgetName: config.formData.name.trim(),
        itemCount: result.itemCount || 0,
        categoryCount: result.categoryCount || 0,
        accountCount: result.accountCount || 0,
        budgetId: result.budgetId,
      };

      config.setBudgetCreationSuccess(successData);

      AILogger.logBudgetCreation({
        name: config.formData.name.trim(),
        accounts: result.accountCount || 0,
        categories: result.categoryCount || 0,
        items: result.itemCount || 0,
        totalCost,
        isComplete: true,
      });

      config.onSuccess(result.budgetId);
      setIsProcessing(false);

    } catch (err) {
      console.error('Error processing budget:', err);
      setIsProcessing(false);

      const errorMessage = err instanceof Error ? err.message : 'An error occurred';

      // Determine error type
      if (errorMessage.includes('User not authenticated')) {
        setError({
          title: 'Authentication Required',
          message: 'Your session has expired. Please sign in again to continue.',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else if (errorMessage.includes('token count') || errorMessage.includes('exceeds the maximum')) {
        setError({
          title: 'File Size Too Large for AI',
          message: 'Your transaction files contain too much data for AI processing. Please upload smaller files with shorter date ranges (max 200KB per file, 600KB total).',
          isRetryable: false,
          originalError: errorMessage,
        });
      } else {
        setError({
          title: 'Processing Error',
          message: 'Failed to create budget. Please try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
      }
    }
  };

  return {
    processBudgetCreation,
    isProcessing,
    loadingStage,
    loadingMessage,
    error,
    setError,
  };
}