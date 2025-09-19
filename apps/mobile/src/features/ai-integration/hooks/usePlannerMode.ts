import { useState } from 'react';
import { auth } from '@/core/config/firebase-config';
import * as AILogger from '@/utils/aiDebugLogger';
import type { Account, ItemEvent, GridItemEvent } from '@/features/budget-tracker/types';

// Transaction type for backend communication
interface Transaction {
  date: string;
  description: string;
  amount: number;
  type: 'debit' | 'credit';
}

interface AIMatchResult {
  matches?: unknown;
  [key: string]: unknown;
}

interface AIError {
  title: string;
  message: string;
  isRetryable: boolean;
  originalError: string;
}

export interface PlannerModeConfig {
  fileNames: string[];
  fileContents: { [fileName: string]: string };
  accountNames: { [fileName: string]: string };
  transactionText: string;
  budgetAccounts: Account[];
  plannerItems: ItemEvent[]; // Now expects ItemEvent array directly (headers already filtered)
  isPremium: boolean;
  onSuccess: (matches: AIMatchResult) => void;
}

export function usePlannerMode(config: PlannerModeConfig) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState<AIError | null>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState('');

  const generatePlannerPrompt = () => {
    // Build account sections with scheduled items
    const accountSections = config.fileNames.map((fileName, index) => {
      const accountId = config.accountNames[fileName];
      let accountName = `Account ${index + 1}`;

      // Get account name from budgetAccounts
      if (config.budgetAccounts && accountId) {
        const account = config.budgetAccounts.find((a) => a.id === accountId);
        if (account) {
          accountName = account.nm;
        }
      }

      // Get scheduled items (top 100) - headers already filtered out
      const accountItems = config.plannerItems.slice(0, 100);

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
  ? section.scheduledItems.map((event: ItemEvent, index: number) =>
      `${index + 1}. ${event.nm || 'Unknown'} - Amount: $${(event.amt / 100).toFixed(2)} - Date: ${event.dueOn ? event.dueOn.toDate().toISOString() : 'Unknown'} - ItemID: ${event.item?.id || event.id} - Position: ${event.pos}`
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

        // Parse transactions from CSV text
        const transactionLines = config.transactionText.split('\n').filter(line => line.trim());

        // Parse CSV header to understand the format
        const headerLine = transactionLines[0];
        const hasHeader = headerLine && headerLine.toLowerCase().includes('date');
        const dataLines = hasHeader ? transactionLines.slice(1) : transactionLines;

        // Parse each transaction line (simple CSV parsing)
        const transactions: Transaction[] = dataLines.map(line => {
          const parts = line.split(',').map(p => p.trim().replace(/^"|"$/g, ''));

          // Try to parse based on common CSV formats
          // Format: Date, Description, Amount, [Balance]
          const date = parts[0] || '';
          const description = parts[1] || line;
          const amountStr = parts[2] || '0';
          const amount = parseFloat(amountStr.replace(/[^0-9.-]/g, ''));

          return {
            date,
            description,
            amount: isNaN(amount) ? 0 : amount,
            type: (amount < 0 ? 'debit' : 'credit') as 'debit' | 'credit'
          };
        }).filter(t => t.date && t.description); // Filter out invalid entries

        // Limit to top 100 item events to avoid overwhelming the AI
        const itemEvents = config.plannerItems.slice(0, 100);
        console.log(`Using top ${itemEvents.length} item events out of ${config.plannerItems.length} total`);

        // Set timeout to 5 minutes for AI processing
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minutes

        const response = await fetch(
          `${import.meta.env.VITE_BACKEND_URL}/api/transactions/analyze`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              transactions,
              itemEvents,
            }),
            signal: controller.signal,
          },
        ).finally(() => clearTimeout(timeoutId));

        if (!response.ok) {
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);
          throw new Error(errorData.error || 'Failed to process with AI');
        }

        const result = await response.json();

        AILogger.logAIResponse({
          model: result.model || 'unknown',
          tokens: result.tokensUsed ? {
            prompt: 0, // Backend doesn't provide breakdown
            completion: 0,
            total: result.tokensUsed
          } : { prompt: 0, completion: 0, total: 0 },
          response: result,
          isRefinement: false,
        });

        // Log the total cost if available
        if (result.cost !== undefined) {
          console.log(`[Transaction Matching] Total API Cost: $${result.cost.toFixed(6)}`);
        }

        // Process and pass the full result including matches and transactions
        config.onSuccess(result);

      } catch (err) {
        console.error('Error processing planner AI:', err);
        const errorMessage = err instanceof Error ? err.message : 'An error occurred';

        setError({
          title: 'Transaction Matching Error',
          message: errorMessage,
          isRetryable: true,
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