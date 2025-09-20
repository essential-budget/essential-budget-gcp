import { useState } from 'react';
import { auth } from '@/core/config/firebase-config';
import * as AILogger from '@/utils/aiDebugLogger';
import type { Account, ItemEvent, GridItemEvent } from '@/features/budget-tracker/types';
import { TransactionParser } from '@/features/budget-tracker/utils/TransactionParser';
import { PromptGenerationService } from '../services/PromptGenerationService';

// Transaction type for backend communication
interface Transaction {
  date: string;
  description: string;
  amount: number;
  type: 'debit' | 'credit';
  hash?: string; // Optional hash for idempotent processing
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
  budgetCurrency?: string; // Currency of the current budget (e.g., 'USD', 'EUR')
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

      // Filter items for this specific account only (top 100)
      const accountItems = config.plannerItems
        .filter((event: ItemEvent) => event.item?.account?.id === accountId)
        .slice(0, 100);

      // Transform ItemEvents to the format expected by PromptGenerationService
      const scheduledItems = accountItems.map(event => ({
        itemName: event.nm || 'Unknown',
        nm: event.nm || 'Unknown',
        amount: event.amt,
        amt: event.amt,
        date: event.dueOn ? event.dueOn.toDate().toISOString().split('T')[0] : 'Unknown',
        itemId: event.item?.id || event.id,
        pos: event.pos,
        trk: event.item?.trk || false
      }));

      return {
        fileName,
        accountId,
        accountName,
        content: config.fileContents[fileName] || '',
        scheduledItems,
      };
    });

    // Use the centralized prompt generation service
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(
      accountSections,
      config.budgetCurrency
    );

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

        // Parse transactions using TransactionParser for deterministic hashing
        const parseResult = await TransactionParser.parse(config.transactionText);

        if (!parseResult.success) {
          throw new Error(parseResult.error || 'Failed to parse transaction file');
        }

        if (!parseResult.transactions || parseResult.transactions.length === 0) {
          throw new Error('No valid transactions found in the file');
        }

        // Convert parsed transactions to the format expected by the API
        // Include the hash with each transaction
        const transactions: Transaction[] = parseResult.transactions.map(tx => ({
          date: tx.date,
          description: tx.description,
          amount: parseFloat(tx.amount.replace(/[^0-9.-]/g, '')),
          type: (parseFloat(tx.amount.replace(/[^0-9.-]/g, '')) < 0 ? 'debit' : 'credit') as 'debit' | 'credit',
          hash: tx.hash // Include the pre-generated hash
        }));

        // Find the date range of transactions
        const transactionDates = transactions.map(t => new Date(t.date).getTime()).filter(d => !isNaN(d));
        const baseMinDate = transactionDates.length > 0 ? new Date(Math.min(...transactionDates)) : new Date();
        const baseMaxDate = transactionDates.length > 0 ? new Date(Math.max(...transactionDates)) : new Date();

        // Helper function to detect frequency from item schedule
        const getItemFrequency = (event: ItemEvent): 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'annually' | 'unknown' => {
          if (!event.item?.sch?.[0]) return 'unknown';
          const schedule = event.item.sch[0];

          if (schedule.weekly) {
            if (schedule.evy === 1) return 'weekly';
            if (schedule.evy === 2) return 'biweekly';
            return 'weekly'; // Default for other weekly intervals
          }

          if (schedule.evy === 1) return 'monthly';
          if (schedule.evy === 3) return 'quarterly';
          if (schedule.evy === 12) return 'annually';

          // Check for daily patterns
          if (schedule.dts && schedule.dts.length >= 20) return 'daily';

          return 'monthly'; // Default fallback
        };

        // Get appropriate buffer based on frequency
        const getDateBuffer = (frequency: string): number => {
          switch (frequency) {
            case 'daily': return 2;      // ±2 days
            case 'weekly': return 4;     // ±4 days
            case 'biweekly': return 7;   // ±7 days
            case 'monthly': return 10;   // ±10 days
            case 'quarterly': return 21; // ±21 days
            case 'annually': return 30;  // ±30 days
            default: return 10;          // Default to monthly buffer
          }
        };

        // Get the account IDs that have transaction files
        const accountIdsWithTransactions = new Set<string>();
        config.fileNames.forEach(fileName => {
          const accountId = config.accountNames[fileName];
          if (accountId) {
            accountIdsWithTransactions.add(accountId);
          }
        });

        // Filter events by account AND dynamic date range
        const unresolvedEvents = config.plannerItems.filter(event => {
          // First check if this item belongs to an account that has transactions
          if (!event.item?.account?.id || !accountIdsWithTransactions.has(event.item.account.id)) {
            return false;
          }

          // Then check if event date is within range (if dates are valid)
          if (event.dueOn && transactionDates.length > 0) {
            const eventDate = event.dueOn.toDate();
            const frequency = getItemFrequency(event);
            const bufferDays = getDateBuffer(frequency);

            // Create specific date range for this event based on its frequency
            const minDate = new Date(baseMinDate);
            const maxDate = new Date(baseMaxDate);
            minDate.setDate(minDate.getDate() - bufferDays);
            maxDate.setDate(maxDate.getDate() + bufferDays);

            if (eventDate < minDate || eventDate > maxDate) {
              return false;
            }
          }

          return true;
        });

        const itemEvents = unresolvedEvents.slice(0, 100);
        const accountNames = Array.from(accountIdsWithTransactions).map(id => {
          const account = config.budgetAccounts?.find(a => a.id === id);
          return account?.nm || id;
        }).join(', ');
        console.log(`Processing transactions for accounts: ${accountNames}`);
        console.log(`Using top ${itemEvents.length} unresolved events out of ${unresolvedEvents.length} filtered (${config.plannerItems.length} total)`);
        console.log(`Transaction date range: ${baseMinDate.toISOString().split('T')[0]} to ${baseMaxDate.toISOString().split('T')[0]}`);
        console.log(`Applied dynamic date buffers based on payment frequency (daily: ±2d, weekly: ±4d, monthly: ±10d, etc.)`);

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