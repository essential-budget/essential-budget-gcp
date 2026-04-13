import type { NormalizedPlaidTransaction } from '@my-eb-app/shared/schemas/plaid';
import type { ParsedTransactionData } from '@/features/ai/transaction-analysis/hooks/useFileHandling';
import { toNormalizedCSV } from '@/core/utils/csvNormalization';

const PLAID_FILE_NAME = 'plaid-transactions.csv';

export interface PlaidFileHandlingState {
  transactionText: string;
  fileNames: string[];
  fileContents: Record<string, string>;
  fileSizes: Record<string, number>;
  parsedTransactionsByFile: Record<string, ParsedTransactionData[]>;
  accountNames: Record<string, string>;
}

/**
 * Converts Plaid transactions to the common ParsedTransactionData format
 * used by both file upload and Plaid flows.
 */
export function convertPlaidTransactions(
  transactions: NormalizedPlaidTransaction[],
): ParsedTransactionData[] {
  return transactions.map((tx, index) => ({
    date: tx.date,
    description: tx.description,
    amount: tx.amount,
    hash: tx.hash,
    index,
  }));
}

/**
 * Builds the file handling state needed to populate useFileHandling
 * from converted Plaid transactions. Uses the same toNormalizedCSV()
 * function as file uploads to ensure identical CSV output format.
 */
export function buildPlaidFileHandlingState(
  transactions: ParsedTransactionData[],
  accountName: string,
): PlaidFileHandlingState {
  const transactionText = toNormalizedCSV(transactions);

  return {
    transactionText,
    fileNames: [PLAID_FILE_NAME],
    fileContents: { [PLAID_FILE_NAME]: transactionText },
    fileSizes: { [PLAID_FILE_NAME]: transactionText.length },
    parsedTransactionsByFile: { [PLAID_FILE_NAME]: transactions },
    accountNames: { [PLAID_FILE_NAME]: accountName },
  };
}
