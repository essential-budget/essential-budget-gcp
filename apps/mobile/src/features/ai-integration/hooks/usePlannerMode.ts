import { useState } from 'react';
import { auth } from '@/core/config/firebase-config';
import * as AILogger from '@/utils/aiDebugLogger';

export interface PlannerModeConfig {
  fileNames: string[];
  fileContents: { [fileName: string]: string };
  accountNames: { [fileName: string]: string };
  transactionText: string;
  budgetAccounts: any[];
  plannerItems: any[];
  isPremium: boolean;
  onSuccess: (matches: any) => void;
}

export function usePlannerMode(config: PlannerModeConfig) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState<any>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState('');

  const generatePlannerPrompt = () => {
    // Build account sections with scheduled items
    const accountSections = config.fileNames.map((fileName, index) => {
      const accountId = config.accountNames[fileName];
      let accountName = `Account ${index + 1}`;

      // Get account name from budgetAccounts
      if (config.budgetAccounts && accountId) {
        const account = config.budgetAccounts.find((a: any) => a.id === accountId);
        if (account) {
          accountName = account.nm;
        }
      }

      // Get scheduled items (top 100)
      const allItems = config.plannerItems || [];
      const accountItems = allItems.slice(0, 100);

      return {
        fileName,
        accountId,
        accountName,
        content: config.fileContents[fileName] || '',
        scheduledItems: accountItems,
      };
    });

    // Generate transaction matching prompt
    const prompt = `Please analyze these bank transactions and match them to scheduled expenses for each account.

${accountSections.map(section => `
ACCOUNT: ${section.accountName}
=================================

UPCOMING SCHEDULED ITEMS (Top 100 across all accounts):
${section.scheduledItems.length > 0
  ? section.scheduledItems.map((item: any, index: number) =>
      `${index + 1}. ${item.itemName || item.nm || 'Unknown'} - Amount: $${((item.amount || item.amt || 0) / 100).toFixed(2)} - Date: ${item.date} - ItemID: ${item.itemId} - Position: ${item.pos}`
    ).join('\n')
  : 'No scheduled items found'}

BANK TRANSACTIONS FOR ${section.accountName}:
File: ${section.fileName}
${section.content}
`).join('\n\n')}

INSTRUCTIONS:
Match bank transactions to ANY scheduled expense (regardless of account) based on:
1. Transaction amount (allow for small variations up to $5)
2. Transaction date (within 3 days of scheduled date)
3. Merchant/description patterns

Return a JSON object with an array of matches for each account:
{
  "${accountSections[0]?.accountName || 'Account'}": [
    {
      "itemId": "the_item_id_from_scheduled_expense",
      "pos": position_number_from_scheduled_expense,
      "transaction": "the full matching transaction line from the bank file"
    }
  ]${accountSections.length > 1 ? `,\n  ${accountSections.slice(1).map(s => `"${s.accountName}": []`).join(',\n  ')}` : ''}
}

Only include high-confidence matches. If no matches for an account, use empty array.`;

    setGeneratedPrompt(prompt);
    return prompt;
  };

  const processTransactionMatching = async () => {
    if (config.isPremium) {
      // For premium users, process with integrated AI
      setIsProcessing(true);
      setError(null);
      setLoadingMessage('Analyzing transactions and matching to scheduled items...');

      try {
        const prompt = generatePlannerPrompt();

        // Get auth token
        const currentUser = auth.currentUser;
        if (!currentUser) {
          throw new Error('User not authenticated');
        }
        const token = await currentUser.getIdToken();

        // Log request
        AILogger.logAIRequest({
          iconTheme: 'default',
          csvLines: config.transactionText.split('\n').length,
          csvPreview: config.transactionText.split('\n').slice(0, 10).join('\n'),
          prompt,
        });

        setLoadingMessage('Matching transactions to your scheduled expenses...');

        // TODO: When backend endpoint is ready, use it here
        // For now, we'll use a placeholder or the existing create-budget endpoint with a mode flag

        // Temporary: Show not implemented message
        throw new Error('Transaction matching with integrated AI is coming soon. Please use the "Easier - Your Own AI" option for now.');

        /* Future implementation when backend is ready:
        const response = await fetch(
          `${import.meta.env.VITE_BACKEND_URL}/api/ai/match-transactions`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              prompt,
              csvContent: config.transactionText,
              mode: 'planner',
            }),
          },
        );

        if (!response.ok) {
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);
          throw new Error(errorData.error || 'Failed to process with AI');
        }

        const result = await response.json();

        AILogger.logAIResponse({
          model: result.model,
          tokens: result.tokens,
          response: result.aiResponse,
          isRefinement: false,
        });

        config.onSuccess(result.aiResponse);
        */

      } catch (err) {
        console.error('Error processing planner AI:', err);
        const errorMessage = err instanceof Error ? err.message : 'An error occurred';

        setError({
          title: 'Transaction Matching Error',
          message: errorMessage,
          isRetryable: errorMessage !== 'Transaction matching with integrated AI is coming soon. Please use the "Easier - Your Own AI" option for now.',
          originalError: errorMessage,
        });
      } finally {
        setIsProcessing(false);
      }
    } else {
      // Non-premium: Just generate the prompt for copy/paste
      generatePlannerPrompt();
    }
  };

  const processAIResponse = (aiResponse: string) => {
    try {
      const matches = JSON.parse(aiResponse);

      // Validate the response structure
      if (typeof matches !== 'object') {
        throw new Error('Invalid response format');
      }

      // TODO: Process the matches and update planner items
      config.onSuccess(matches);

    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to parse AI response';
      setError({
        title: 'Invalid Response',
        message: 'The AI response could not be processed. Please check the format and try again.',
        isRetryable: true,
        originalError: errorMessage,
      });
    }
  };

  return {
    processTransactionMatching,
    processAIResponse,
    isProcessing,
    loadingMessage,
    error,
    setError,
    generatedPrompt,
  };
}