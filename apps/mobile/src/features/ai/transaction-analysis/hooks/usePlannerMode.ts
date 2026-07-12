import { useState, useRef } from 'react';
import * as AILogger from '@/utils/aiDebugLogger';
import type {
  Account,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  IntelligentTransactionParser,
  PromptGenerationService,
  NumberUtils,
  aiTransactionMatchingResponseSchema,
  extractJsonFromAIResponse,
} from '@my-eb-app/shared';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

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
  plannerItems: FlowEvent[]; // Now expects FlowEvent array directly (headers already filtered)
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

/**
 * Process an AI match response (array format; `flowId` is the model-output
 * wire key since slice 5.1) into the flat format MatchReviewModal renders.
 * Pure module-scope function so the parser is unit-testable without the hook.
 */
export function processAIMatchResponseData(
  response: Array<{
    actId: string;
    events: Array<{
      flowId: string;
      pos: number;
      trk: boolean;
      matches: Array<{ hash: string }>;
    }>;
  }>,
  currency: string,
  originalTransactions?: Transaction[],
) {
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
            `[usePlannerMode] Skipping match without hash for flow: ${event.flowId}`,
          );
          continue;
        }

        const originalTx = originalTxByHash.get(hash);

        if (!originalTx) {
          console.warn(
            `[usePlannerMode] Skipping invalid hash "${hash.substring(0, 16)}..." for flow: ${event.flowId}`,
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

        flatMatches.push({
          itemId: event.flowId,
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

  return {
    transactions: allTransactions,
    matches: flatMatches,
    summary: {
      totalTransactions: allTransactions.length,
      matchedCount: flatMatches.length,
      unmatchedCount: 0,
      skippedHashes: skippedHashes.length,
    },
  };
}

export function usePlannerMode(config: PlannerModeConfig) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState<AIError | null>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [parsedTransactions, setParsedTransactions] = useState<any[]>([]);
  // Store last parsed transactions so we can re-run with skipDuplicateFilter
  const lastParsedTransactionsRef = useRef<ParsedTransactionData[]>([]);

  const generatePlannerPrompt = async (
    transactions?: any[],
    cfgOverride?: Partial<PlannerModeConfig>,
    allTransactionsForDateRange?: any[],
  ) => {
    const cfg = cfgOverride ? { ...config, ...cfgOverride } : config;
    // Use provided transactions or parse them
    let txData = transactions || parsedTransactions;

    if (!txData || txData.length === 0) {
      try {
        const parseResult = await IntelligentTransactionParser.parse(
          cfg.transactionText,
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

    // Calculate transaction date range from ALL transactions (before duplicate filtering)
    // so events from the full history are included even if some transactions were already matched
    const dateSource = allTransactionsForDateRange || txData;
    const transactionDates = dateSource
      .map((tx: any) => new Date(tx.date).getTime())
      .filter((d: number) => !isNaN(d));

    let minTransactionDate: Date | null = null;
    let maxTransactionDate: Date | null = null;

    if (transactionDates.length > 0) {
      minTransactionDate = new Date(Math.min(...transactionDates));
      maxTransactionDate = new Date(Math.max(...transactionDates));
    }

    // Helper to get frequency buffer days
    const getFrequencyBuffer = (event: FlowEvent): number => {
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

    const accountSections = cfg.fileNames.map((fileName, index) => {
      const accountId = cfg.accountNames[fileName];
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
        (event: FlowEvent) => event.item?.account?.id === accountId,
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
      const selectedItems: FlowEvent[] = [];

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

        // Use the period from the event (calculated during event generation in FlowEventCalculator)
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
      // Use per-file parsed transactions if available (ensures account separation)
      const accountTxData = cfg.parsedTransactionsByFile?.[fileName] || txData;
      let transactionContent = '';
      if (accountTxData.length > 0) {
        // Create CSV-like format with hash column
        const lines = ['Date,Description,Amount,Hash'];
        for (const tx of accountTxData) {
          lines.push(
            `${tx.date},"${tx.description}",${tx.amount},"${tx.hash || ''}"`,
          );
        }
        transactionContent = lines.join('\n');
      } else {
        // Fallback to original CSV if parsing failed
        transactionContent = cfg.fileContents[fileName] || '';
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

  /**
   * Process transaction matching. Accepts optional pre-parsed transactions
   * (e.g. from Plaid) to skip CSV parsing. When skipDuplicateFilter is true,
   * all transactions are sent to the AI even if they were previously processed.
   */
  const processTransactionMatching = async (options?: {
    preParsedTransactions?: ParsedTransactionData[];
    skipDuplicateFilter?: boolean;
    /** Override file/account data for Plaid path (bypasses React state timing) */
    overrideConfig?: Pick<
      PlannerModeConfig,
      | 'fileNames'
      | 'fileContents'
      | 'accountNames'
      | 'transactionText'
      | 'parsedTransactionsByFile'
    >;
  }) => {
    // Merge override config with hook config — Plaid path passes data directly,
    // file upload path uses React state via config
    const cfg = options?.overrideConfig
      ? { ...config, ...options.overrideConfig }
      : config;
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
        let parsedTxData: ParsedTransactionData[];

        if (
          options?.preParsedTransactions &&
          options.preParsedTransactions.length > 0
        ) {
          // Use pre-parsed transactions directly (e.g. from Plaid)
          parsedTxData = options.preParsedTransactions;
        } else {
          // Parse transactions from text (file upload path)
          const parseResult = await IntelligentTransactionParser.parse(
            cfg.transactionText,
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

          parsedTxData = parseResult.transactions;
        }

        // Store for potential re-run with skipDuplicateFilter
        lastParsedTransactionsRef.current = parsedTxData;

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
          return transaction;
        });

        // Get the account IDs that have transaction files
        const accountIdsWithTransactions = new Set<string>();
        config.fileNames.forEach((fileName) => {
          const accountId = config.accountNames[fileName];
          if (accountId) {
            accountIdsWithTransactions.add(accountId);
          }
        });

        // Collect all existing transaction hashes from items to detect duplicates
        const existingHashes = new Set<string>();

        // Get all items that might have transaction hashes
        for (const event of config.plannerItems) {
          if (!event.item) {
            continue;
          }

          if (event.item.txHsh && Array.isArray(event.item.txHsh)) {
            for (const hashEntry of event.item.txHsh) {
              existingHashes.add(hashEntry.h);
            }
          }
        }

        // Filter out duplicate transactions before sending to AI
        let uniqueTransactions: Transaction[];
        if (options?.skipDuplicateFilter) {
          uniqueTransactions = transactions;
        } else {
          uniqueTransactions = transactions.filter((tx) => {
            if (!tx.hash) {
              console.warn('[usePlannerMode] Transaction missing hash:', tx);
              return true; // Include if no hash (shouldn't happen)
            }

            if (existingHashes.has(tx.hash)) {
              return false; // Skip duplicate
            }

            return true; // Include new transaction
          });
        }

        const skippedCount = transactions.length - uniqueTransactions.length;
        if (skippedCount > 0) {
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

        // Filter the PARSED transactions to remove duplicates, keeping parsed format for prompt generation
        const uniqueParsedTxData = options?.skipDuplicateFilter
          ? parsedTxData
          : parsedTxData.filter((tx: any) => {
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
          await generatePlannerPrompt(
            uniqueParsedTxData,
            options?.overrideConfig,
            parsedTxData,
          );

        // Log request after generating prompt with filtered transactions
        AILogger.logAIRequest({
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

        const response = await fetchWithAuth(
          buildApiUrl('/api/budgets/match-transactions'),
          {
            method: 'POST',
            body: JSON.stringify({
              accountSections, // Send structured data instead of prompt
              budgetId: config.budgetId, // Required for security scoping
              budgetCurrency: config.budgetCurrency,
            }),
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
   * Process AI response (array format) to flat format for MatchReviewModal
   * and hand it to the config callback. Parsing itself lives in the exported
   * pure `processAIMatchResponseData`.
   */
  const processAIMatchResponse = (
    response: Parameters<typeof processAIMatchResponseData>[0],
    currency: string,
    originalTransactions?: Transaction[],
  ) => {
    config.onSuccess(
      processAIMatchResponseData(response, currency, originalTransactions),
    );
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

  /** Re-run matching with all transactions (including previously processed ones) */
  const reprocessWithoutDuplicateFilter = () => {
    const lastTx = lastParsedTransactionsRef.current;
    if (lastTx.length > 0) {
      processTransactionMatching({
        preParsedTransactions: lastTx,
        skipDuplicateFilter: true,
      });
    } else {
      processTransactionMatching({ skipDuplicateFilter: true });
    }
  };

  return {
    processTransactionMatching,
    reprocessWithoutDuplicateFilter,
    processAIResponse,
    isProcessing,
    loadingMessage,
    error,
    setError,
    generatedPrompt,
  };
}
