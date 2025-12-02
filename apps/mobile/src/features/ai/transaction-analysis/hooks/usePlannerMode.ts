import { useState } from 'react';
import { auth } from '@/core/config/firebase-config';
import * as AILogger from '@/utils/aiDebugLogger';
import type {
  Account,
  ItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  IntelligentTransactionParser,
  PromptGenerationService,
  NumberUtils,
  aiTransactionMatchingResponseSchema,
  extractJsonFromAIResponse,
} from '@my-eb-app/shared';
import { buildApiUrl } from '@/config/api';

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

interface ParsedTransactionData {
  date: string;
  description: string;
  amount: number;
  balance?: number;
  hash: string;
  index: number;
}

export interface PlannerModeConfig {
  fileNames: string[];
  fileContents: { [fileName: string]: string };
  accountNames: { [fileName: string]: string };
  transactionText: string;
  // Cached parsed transactions (with original hashes) - avoids re-parsing
  parsedTransactionsByFile?: { [fileName: string]: ParsedTransactionData[] };
  budgetAccounts: Account[];
  plannerItems: ItemEvent[]; // Now expects ItemEvent array directly (headers already filtered)
  isPremium: boolean;
  budgetId?: string; // UUID of the current budget (for security scoping)
  budgetCurrency?: string; // Currency of the current budget (e.g., 'USD')
  onSuccess: (matches: AIMatchResult) => void;
  onLoadingChange?: (
    isLoading: boolean,
    stage?: 'analyzing' | 'creating' | 'finalizing',
    message?: string,
  ) => void;
}

export function usePlannerMode(config: PlannerModeConfig) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState<AIError | null>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [parsedTransactions, setParsedTransactions] = useState<any[]>([]);

  const generatePlannerPrompt = async (transactions?: any[]) => {
    // Use provided transactions or parse them
    let txData = transactions || parsedTransactions;

    if (!txData || txData.length === 0) {
      try {
        const parseResult = await IntelligentTransactionParser.parse(
          config.transactionText,
        );
        if (parseResult.success && parseResult.transactions) {
          txData = parseResult.transactions;
          setParsedTransactions(txData); // Cache for reuse
        }
      } catch (error) {
        console.error('Failed to parse transactions for prompt:', error);
        txData = [];
      }
    }

    // Calculate transaction date range for smart filtering
    const transactionDates = txData
      .map((tx) => new Date(tx.date).getTime())
      .filter((d) => !isNaN(d));

    let minTransactionDate: Date | null = null;
    let maxTransactionDate: Date | null = null;

    if (transactionDates.length > 0) {
      minTransactionDate = new Date(Math.min(...transactionDates));
      maxTransactionDate = new Date(Math.max(...transactionDates));

      console.log('[generatePlannerPrompt] Transaction date range:', {
        min: minTransactionDate.toISOString().split('T')[0],
        max: maxTransactionDate.toISOString().split('T')[0],
      });
    }

    // Helper to get frequency buffer days
    const getFrequencyBuffer = (event: ItemEvent): number => {
      if (!event.item?.sch?.[0]) return 10; // Default buffer for unknown frequency
      const schedule = event.item.sch[0];

      if (schedule.weekly) {
        if (schedule.evy === 1) return 4; // Weekly: ±4 days
        if (schedule.evy === 2) return 7; // Bi-weekly: ±7 days
        return 7; // Other weekly intervals
      }

      if (schedule.dts && schedule.dts.length >= 20) return 2; // Daily: ±2 days
      if (schedule.evy === 1) return 10; // Monthly: ±10 days
      if (schedule.evy === 3) return 15; // Quarterly: ±15 days
      if (schedule.evy === 12) return 30; // Annually: ±30 days

      return 10; // Default buffer
    };

    // Build account sections with scheduled events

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

      // Filter items for this specific account with smart date filtering
      let accountItems = config.plannerItems.filter(
        (event: ItemEvent) => event.item?.account?.id === accountId,
      );

      // Apply smart date filtering if we have transaction dates
      if (minTransactionDate && maxTransactionDate) {
        accountItems = accountItems.filter((event) => {
          if (!event.dueOn) return false;

          const eventDate = event.dueOn;
          const bufferDays = getFrequencyBuffer(event);

          // Expand date range based on event's frequency
          const minDate = new Date(minTransactionDate);
          const maxDate = new Date(maxTransactionDate);
          minDate.setDate(minDate.getDate() - bufferDays);
          maxDate.setDate(maxDate.getDate() + bufferDays);

          return eventDate >= minDate && eventDate <= maxDate;
        });
      }

      // Sort by date
      accountItems = accountItems.sort((a, b) => {
        const dateA = a.dueOn ? a.dueOn.getTime() : 0;
        const dateB = b.dueOn ? b.dueOn.getTime() : 0;
        return dateA - dateB;
      });

      // Smart limiting: ensure we get enough tracking item occurrences
      const trackingItemOccurrences = new Map<string, number>();
      const selectedItems: ItemEvent[] = [];

      for (const event of accountItems) {
        const itemId = event.item?.id || event.id;
        const isTracking = event.item?.trk || false;

        if (isTracking) {
          // For tracking items, include up to 3 occurrences to help AI understand the pattern
          const count = trackingItemOccurrences.get(itemId) || 0;
          if (count < 3) {
            selectedItems.push(event);
            trackingItemOccurrences.set(itemId, count + 1);
          }
        } else {
          // For fixed items, include all within range (they're already filtered by date)
          selectedItems.push(event);
        }

        // Hard limit to prevent extremely large prompts
        if (selectedItems.length >= 40) break;
      }

      accountItems = selectedItems;
      console.log(
        `[generatePlannerPrompt] Account ${accountName}: ${accountItems.length} events selected (${trackingItemOccurrences.size} unique tracking items)`,
      );

      // Transform ItemEvents to the format expected by PromptGenerationService
      const scheduledItems = accountItems.map((event) => {
        // Determine frequency from schedule
        let frequency = 'monthly'; // default

        if (event.item?.sch?.[0]) {
          const schedule = event.item.sch[0];
          const evy = schedule.evy || 1; // "every" count, defaults to 1

          // Determine frequency with proper "every X" handling
          if (schedule.weekly) {
            // Weekly schedules: every 1 week, every 2 weeks, every 3 weeks, etc.
            if (evy === 1) {
              frequency = 'weekly';
            } else if (evy === 2) {
              frequency = 'bi-weekly';
            } else {
              frequency = `every ${evy} weeks`;
            }
          } else {
            // Monthly schedules: every 1 month, every 3 months (quarterly), etc.
            if (evy === 1) {
              frequency = 'monthly';
            } else if (evy === 3) {
              frequency = 'quarterly';
            } else if (evy === 12) {
              frequency = 'yearly';
            } else {
              frequency = `every ${evy} months`;
            }
          }

          // Check for daily pattern (many dates in month)
          if (schedule.dts && schedule.dts.length >= 20) {
            frequency = 'daily';
          }
        }

        // Use the period from the event (calculated during event generation in ItemEventCalculator)
        const periodStart = event.periodStart;
        const periodEnd = event.periodEnd;

        return {
          itemName: event.nm || 'Unknown',
          nm: event.nm || 'Unknown',
          amount: event.amt,
          amt: event.amt,
          date: event.dueOn
            ? event.dueOn.toISOString().split('T')[0]
            : 'Unknown',
          itemId: event.item?.id || event.id,
          pos: event.pos,
          trk: event.item?.trk || false,
          bnk: event.item?.bnk || undefined, // Bank statement pattern for merchant matching
          frequency,
          periodStart,
          periodEnd,
        };
      });

      // Format transactions with hashes instead of using raw CSV
      let transactionContent = '';
      if (txData.length > 0) {
        // Create CSV-like format with hash column
        const lines = ['Date,Description,Amount,Hash'];
        for (const tx of txData) {
          lines.push(
            `${tx.date},"${tx.description}",${tx.amount},"${tx.hash || ''}"`,
          );
        }
        transactionContent = lines.join('\n');
      } else {
        // Fallback to original CSV if parsing failed
        transactionContent = config.fileContents[fileName] || '';
      }

      return {
        accountId,
        accountName,
        content: transactionContent,
        scheduledItemEvents: scheduledItems,
      };
    });

    // For non-premium users who want to see the prompt, generate it using the shared service
    const prompt =
      PromptGenerationService.generatePlannerMatchingPrompt(accountSections);

    setGeneratedPrompt(prompt);

    // Return accountSections for backend API calls (premium users)
    // Non-premium users get the prompt to use with their own AI
    return { accountSections, prompt };
  };

  const processTransactionMatching = async () => {
    if (config.isPremium) {
      // For premium users, process with integrated AI
      setIsProcessing(true);
      setError(null);
      setLoadingMessage(
        'Analyzing transactions and matching to scheduled events...',
      );
      config.onLoadingChange?.(
        true,
        'analyzing',
        'Analyzing transactions and matching to scheduled events...',
      );

      try {
        // Parse transactions ONCE
        const parseResult = await IntelligentTransactionParser.parse(
          config.transactionText,
        );

        if (!parseResult.success) {
          throw new Error(
            parseResult.error || 'Failed to parse transaction file',
          );
        }

        if (
          !parseResult.transactions ||
          parseResult.transactions.length === 0
        ) {
          throw new Error('No valid transactions found in the file');
        }

        const parsedTxData = parseResult.transactions;

        // Get auth token
        const currentUser = auth.currentUser;
        if (!currentUser) {
          throw new Error('User not authenticated');
        }
        const token = await currentUser.getIdToken();

        setLoadingMessage(
          'Matching transactions to your scheduled expenses...',
        );

        // Convert already parsed transactions to the format expected by the API
        // Include the hash with each transaction
        const transactions: Transaction[] = parsedTxData.map((tx) => {
          const transaction = {
            date: tx.date,
            description: tx.description,
            amount: tx.amount, // Already a number from IntelligentTransactionParser
            type: (tx.amount < 0 ? 'debit' : 'credit') as 'debit' | 'credit',
            hash: tx.hash, // Include the pre-generated hash
          };
          console.log('[usePlannerMode] Transaction with hash:', {
            date: transaction.date,
            description: transaction.description.substring(0, 30),
            amount: transaction.amount,
            hash: transaction.hash
              ? `${transaction.hash.substring(0, 8)}...`
              : 'NO HASH',
            fullHash: transaction.hash,
          });
          return transaction;
        });

        // Find the date range of transactions
        const transactionDates = transactions
          .map((t) => new Date(t.date).getTime())
          .filter((d) => !isNaN(d));
        const baseMinDate =
          transactionDates.length > 0
            ? new Date(Math.min(...transactionDates))
            : new Date();
        const baseMaxDate =
          transactionDates.length > 0
            ? new Date(Math.max(...transactionDates))
            : new Date();

        // Helper function to detect frequency from item schedule
        const getItemFrequency = (
          event: ItemEvent,
        ):
          | 'daily'
          | 'weekly'
          | 'biweekly'
          | 'monthly'
          | 'quarterly'
          | 'annually'
          | 'unknown' => {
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
            case 'daily':
              return 2; // ±2 days
            case 'weekly':
              return 4; // ±4 days
            case 'biweekly':
              return 7; // ±7 days
            case 'monthly':
              return 10; // ±10 days
            case 'quarterly':
              return 21; // ±21 days
            case 'annually':
              return 30; // ±30 days
            default:
              return 10; // Default to monthly buffer
          }
        };

        // Get the account IDs that have transaction files
        const accountIdsWithTransactions = new Set<string>();
        config.fileNames.forEach((fileName) => {
          const accountId = config.accountNames[fileName];
          if (accountId) {
            accountIdsWithTransactions.add(accountId);
          }
        });

        // Filter events by account AND dynamic date range
        const unresolvedEvents = config.plannerItems.filter((event) => {
          // First check if this item belongs to an account that has transactions
          if (
            !event.item?.account?.id ||
            !accountIdsWithTransactions.has(event.item.account.id)
          ) {
            return false;
          }

          // Then check if event date is within range (if dates are valid)
          if (event.dueOn && transactionDates.length > 0) {
            const eventDate = event.dueOn;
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

        // Collect all existing transaction hashes from items to detect duplicates
        const existingHashes = new Set<string>();
        let totalExistingHashes = 0;
        let itemsWithHashes = 0;

        // Debug: Log first few planner items to see structure
        if (config.plannerItems.length > 0) {
          console.log('[usePlannerMode] Sample plannerItem structure:', {
            hasItem: !!config.plannerItems[0].item,
            itemName: config.plannerItems[0].item?.nm,
            hasTxHsh: !!config.plannerItems[0].item?.txHsh,
            txHshLength: config.plannerItems[0].item?.txHsh?.length || 0,
          });
        }

        // Get all items that might have transaction hashes
        for (const event of config.plannerItems) {
          if (!event.item) {
            console.log('[usePlannerMode] Event without item:', event);
            continue;
          }

          if (event.item.txHsh && Array.isArray(event.item.txHsh)) {
            itemsWithHashes++;
            console.log(
              `[usePlannerMode] Item "${event.item.nm}" has ${event.item.txHsh.length} hashes:`,
              event.item.txHsh.map(
                (h: { h: string }) => `${h.h.substring(0, 8)}...`,
              ),
            );
            for (const hashEntry of event.item.txHsh) {
              existingHashes.add(hashEntry.h);
              totalExistingHashes++;
            }
          } else {
            // Log items that should have hashes but don't
            if (event.item.trk) {
              console.log(
                `[usePlannerMode] Tracking item "${event.item.nm}" has NO txHsh array`,
              );
            }
          }
        }

        console.log(
          `[usePlannerMode] Found ${totalExistingHashes} existing transaction hashes from ${itemsWithHashes} items (out of ${config.plannerItems.length} total events)`,
        );

        // Filter out duplicate transactions before sending to AI
        const uniqueTransactions = transactions.filter((tx) => {
          if (!tx.hash) {
            console.warn('[usePlannerMode] Transaction missing hash:', tx);
            return true; // Include if no hash (shouldn't happen)
          }

          if (existingHashes.has(tx.hash)) {
            return false; // Skip duplicate
          }

          return true; // Include new transaction
        });

        const skippedCount = transactions.length - uniqueTransactions.length;
        if (skippedCount > 0) {
          console.log(
            `[usePlannerMode] Filtered out ${skippedCount} duplicate transactions`,
          );
          setLoadingMessage(
            `Skipped ${skippedCount} transaction${skippedCount > 1 ? 's' : ''} (already processed)`,
          );
        }

        // If all transactions are duplicates, inform the user
        if (uniqueTransactions.length === 0) {
          setIsProcessing(false); // Stop loading animation
          config.onLoadingChange?.(false);
          config.onSuccess({
            transactions: [],
            matches: [],
            message:
              'All transactions have already been processed. No new matches found.',
          });
          return;
        }

        const itemEvents = unresolvedEvents.slice(0, 100);
        const accountNames = Array.from(accountIdsWithTransactions)
          .map((id) => {
            const account = config.budgetAccounts?.find((a) => a.id === id);
            return account?.nm || id;
          })
          .join(', ');
        console.log(
          `Processing ${uniqueTransactions.length} new transactions (${skippedCount} duplicates skipped) for accounts: ${accountNames}`,
        );
        console.log(
          `Using top ${itemEvents.length} unresolved events out of ${unresolvedEvents.length} filtered (${config.plannerItems.length} total)`,
        );
        console.log(
          `Transaction date range: ${baseMinDate.toISOString().split('T')[0]} to ${baseMaxDate.toISOString().split('T')[0]}`,
        );
        console.log(
          `Applied dynamic date buffers based on payment frequency (daily: ±2d, weekly: ±4d, monthly: ±10d, etc.)`,
        );

        // Filter the PARSED transactions to remove duplicates, keeping parsed format for prompt generation
        const uniqueParsedTxData = parsedTxData.filter((tx: any) => {
          if (!tx.hash) {
            console.warn(
              '[usePlannerMode] Parsed transaction missing hash:',
              tx,
            );
            return true;
          }
          if (existingHashes.has(tx.hash)) {
            return false;
          }
          return true;
        });

        // Generate account sections and prompt for the backend
        // Backend will generate the prompt server-side using PromptGenerationService
        const { accountSections, prompt: generatedPromptText } =
          await generatePlannerPrompt(uniqueParsedTxData);

        // Log request after generating prompt with filtered transactions
        AILogger.logAIRequest({
          iconTheme: 'default',
          csvLines: uniqueParsedTxData.length + 1, // +1 for header
          csvPreview: uniqueParsedTxData
            .slice(0, 10)
            .map((tx: any) => `${tx.date},"${tx.description}",${tx.amount}`)
            .join('\n'),
          prompt: generatedPromptText,
        });

        // Set timeout to 5 minutes for AI processing
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minutes

        const response = await fetch(
          buildApiUrl('/api/budgets/match-transactions'),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              accountSections, // Send structured data instead of prompt
              budgetId: config.budgetId, // Required for security scoping
              budgetCurrency: config.budgetCurrency,
            }),
            signal: controller.signal,
          },
        ).finally(() => clearTimeout(timeoutId));

        if (!response.ok) {
          const errorData = await response.json();
          AILogger.logError('ERROR FROM BACKEND', errorData);

          // Handle rate limit errors with a user-friendly message
          if (response.status === 429) {
            const resetInfo = errorData.resetDate
              ? `. Resets on ${new Date(errorData.resetDate).toLocaleDateString()}`
              : '';
            throw new Error(
              `Monthly AI token limit reached${resetInfo}. Please try again next month or contact support.`,
            );
          }

          throw new Error(errorData.error || 'Failed to process with AI');
        }

        const result = await response.json();

        AILogger.logAIResponse({
          model: result.model || 'unknown',
          tokens: result.tokensUsed
            ? {
                prompt: 0, // Backend doesn't provide breakdown
                completion: 0,
                total: result.tokensUsed,
              }
            : { prompt: 0, completion: 0, total: 0 },
          response: result,
          isRefinement: false,
        });

        // Log the total cost if available
        if (result.cost !== undefined) {
          console.log(
            `[Transaction Matching] Total API Cost: $${result.cost.toFixed(6)}`,
          );
        }

        // Process the response to convert array format to flat format
        // Backend returns { success, data: [...], tokens, model } where data is the validated array
        // Pass original transactions for hash-based lookup (don't trust AI-returned amounts/dates)
        processAIMatchResponse(
          result.data || [],
          config.budgetCurrency || 'USD',
          transactions,
        );
      } catch (err) {
        console.error('Error processing planner AI:', err);
        const errorMessage =
          err instanceof Error ? err.message : 'An error occurred';

        // Detect specific error types for appropriate handling
        const isRateLimitError = errorMessage
          .toLowerCase()
          .includes('token limit');
        const isValidationError =
          err instanceof Error && (err as any).isValidationError;
        const validationDetails =
          err instanceof Error ? (err as any).validationDetails : undefined;

        if (isValidationError) {
          setError({
            title: 'Invalid AI Response',
            message: 'The AI generated an invalid response. Please try again.',
            isRetryable: true,
            originalError: validationDetails || errorMessage,
          });
        } else {
          setError({
            title: isRateLimitError
              ? 'Usage Limit Reached'
              : 'Transaction Matching Error',
            message: errorMessage,
            isRetryable: !isRateLimitError,
            originalError: errorMessage,
          });
        }
      } finally {
        setIsProcessing(false);
        config.onLoadingChange?.(false);
      }
    } else {
      // Non-premium: Just generate the prompt for copy/paste
      await generatePlannerPrompt();
    }
  };

  /**
   * Process AI response (array format) to flat format for MatchReviewModal.
   *
   * Input format (from AI):
   * [
   *   {
   *     actId: "account-uuid",
   *     events: [
   *       { itmId: "item-uuid", pos: 0, trk: false, matches: [{ hash: "..." }] }
   *     ]
   *   }
   * ]
   *
   * Output format (for MatchReviewModal):
   * {
   *   transactions: [...],
   *   matches: [...],
   *   summary: {...}
   * }
   */
  const processAIMatchResponse = (
    response: Array<{
      actId: string;
      events: Array<{
        itmId: string;
        pos: number;
        trk: boolean;
        matches: Array<{ hash: string }>;
      }>;
    }>,
    currency: string,
    originalTransactions?: Transaction[],
  ) => {
    // Create a lookup map from hash -> original transaction
    // This ensures we use the original parsed data, not AI-returned values
    const originalTxByHash = new Map<string, Transaction>();
    if (originalTransactions) {
      for (const tx of originalTransactions) {
        if (tx.hash) {
          originalTxByHash.set(tx.hash, tx);
        }
      }
    }

    // Convert to flat format for MatchReviewModal
    const flatMatches: any[] = [];
    const allTransactions: any[] = [];
    const transactionMap = new Map<string, number>();
    const skippedHashes: string[] = [];

    // Process each account
    for (const account of response) {
      if (!Array.isArray(account.events)) continue;

      // Process each event
      for (const event of account.events) {
        if (!Array.isArray(event.matches)) continue;

        // Process each transaction match
        for (const txMatch of event.matches) {
          const hash = txMatch.hash || '';

          if (!hash) {
            console.warn(
              `[usePlannerMode] Skipping match without hash for item: ${event.itmId}`,
            );
            continue;
          }

          const originalTx = originalTxByHash.get(hash);

          if (!originalTx) {
            console.warn(
              `[usePlannerMode] Skipping invalid hash "${hash.substring(0, 16)}..." for item: ${event.itmId}`,
            );
            skippedHashes.push(hash.substring(0, 16));
            continue;
          }

          // Use original transaction data
          const txDate = originalTx.date;
          const txDescription = originalTx.description;
          const txAmount = originalTx.amount;
          const txKey = `${txDate}_${txDescription}_${txAmount}`;

          // Check if we've already added this transaction
          let transactionIndex = transactionMap.get(txKey);
          if (transactionIndex === undefined) {
            const decimals = NumberUtils.getDecimalPlaces(currency);
            const conversionFactor = Math.pow(10, decimals);
            // Store as absolute value - transactions represent spending amounts
            // The type field ('debit'/'credit') indicates direction
            const amountInMinorUnits = Math.round(
              Math.abs(txAmount) * conversionFactor,
            );

            transactionIndex = allTransactions.length;
            allTransactions.push({
              date: txDate,
              description: txDescription,
              amount: amountInMinorUnits,
              type: txAmount < 0 ? 'debit' : 'credit',
              hash: hash,
            });
            transactionMap.set(txKey, transactionIndex);
          }

          // Create match entry
          const matchReason = event.trk ? 'category_amount' : 'bank_name';
          console.log(
            `[usePlannerMode] Creating match for ${event.itmId} pos=${event.pos} trk=${event.trk}`,
          );

          flatMatches.push({
            itemId: event.itmId,
            eventPos: event.pos,
            transactionIndex: transactionIndex,
            isTracking: event.trk,
            confidence: 95,
            matchReason,
            transaction: allTransactions[transactionIndex],
          });
        }
      }
    }

    if (skippedHashes.length > 0) {
      console.warn(
        `[usePlannerMode] Skipped ${skippedHashes.length} match(es) with invalid hashes:`,
        skippedHashes.join(', '),
      );
    }

    config.onSuccess({
      transactions: allTransactions,
      matches: flatMatches,
      summary: {
        totalTransactions: allTransactions.length,
        matchedCount: flatMatches.length,
        unmatchedCount: 0,
        skippedHashes: skippedHashes.length,
      },
    });
  };

  /**
   * Format Zod validation errors into user-friendly messages.
   */
  const formatZodErrors = (
    issues: { path: PropertyKey[]; message: string }[],
  ): string => {
    return issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      })
      .join('\n');
  };

  const processAIResponse = async (aiResponse: string) => {
    try {
      // Step 1: Extract JSON from response (strip markdown/text)
      const jsonString = extractJsonFromAIResponse(aiResponse);

      // Step 2: Parse JSON
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonString);
      } catch {
        throw new Error(
          'Could not find valid JSON in the response. Make sure you copied the complete JSON output from the AI.',
        );
      }

      // Step 3: Validate with Zod schema (empty matches filtered by schema transform)
      const validationResult =
        aiTransactionMatchingResponseSchema.safeParse(parsed);

      if (!validationResult.success) {
        const errorDetails = formatZodErrors(validationResult.error.issues);
        const error = new Error('Schema validation failed');
        (error as any).isValidationError = true;
        (error as any).validationDetails = errorDetails;
        throw error;
      }

      const validatedResponse = validationResult.data;

      // Step 4: Get transactions - use cached parsed transactions (preserves original hashes)
      let txData: ParsedTransactionData[] = [];

      // First try to use cached transactions from config (preferred - avoids hash regeneration)
      if (config.parsedTransactionsByFile) {
        txData = Object.values(config.parsedTransactionsByFile).flat();
      }

      // Fall back to internal state if available
      if (txData.length === 0 && parsedTransactions.length > 0) {
        txData = parsedTransactions;
      }

      // Last resort: re-parse (may generate different hashes if content was normalized)
      if (txData.length === 0) {
        console.warn(
          '[usePlannerMode] No cached transactions available, re-parsing (hashes may not match)',
        );
        const parseResult = await IntelligentTransactionParser.parse(
          config.transactionText,
        );
        if (parseResult.success && parseResult.transactions) {
          txData = parseResult.transactions;
          setParsedTransactions(txData);
        } else {
          throw new Error('Failed to parse transactions from uploaded file');
        }
      }

      // Step 5: Convert to Transaction[] format for hash lookup
      const originalTransactions: Transaction[] = txData.map((tx) => ({
        date: tx.date,
        description: tx.description,
        amount: tx.amount,
        type: (tx.amount < 0 ? 'debit' : 'credit') as 'debit' | 'credit',
        hash: tx.hash,
      }));

      // Step 6: Process validated response (array format)
      processAIMatchResponse(
        validatedResponse,
        config.budgetCurrency || 'USD',
        originalTransactions,
      );
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to parse AI response';
      const isValidationError =
        err instanceof Error && (err as any).isValidationError;
      const validationDetails =
        err instanceof Error ? (err as any).validationDetails : undefined;

      if (isValidationError) {
        setError({
          title: 'Invalid AI Response',
          message: 'The AI response does not match the expected format.',
          isRetryable: true,
          originalError: validationDetails || errorMessage,
        });
      } else {
        setError({
          title: 'Invalid Response',
          message: errorMessage,
          isRetryable: true,
          originalError: errorMessage,
        });
      }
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
