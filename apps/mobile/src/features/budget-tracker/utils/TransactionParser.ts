import { IntelligentTransactionParser } from '@/core/utils/IntelligentTransactionParser';

export interface ParsedTransaction {
  date: string;
  description: string;
  amount: string;
  balance?: string;
  hash: string;
  index: number;
}

export interface ParseResult {
  success: boolean;
  transactions?: ParsedTransaction[];
  error?: string;
  detectedFormat?: {
    delimiter: string;
    columns: any;
    hasHeaders: boolean;
  };
}

/**
 * Client-side parser for transaction files.
 * Uses the IntelligentTransactionParser for smart format detection
 * and column mapping.
 */
export class TransactionParser {
  /**
   * Parse transaction file content using intelligent parser
   */
  static async parse(
    content: string,
    fileType?: 'csv' | 'tsv' | 'txt'
  ): Promise<ParseResult> {
    try {
      // Use the intelligent parser
      const result = await IntelligentTransactionParser.parse(content);

      if (!result.success) {
        return {
          success: false,
          error: result.error
        };
      }

      // Convert to the expected format (amount as string for backward compatibility)
      const transactions: ParsedTransaction[] = result.transactions!.map(tx => ({
        date: tx.date,
        description: tx.description,
        amount: tx.amount.toString(), // Convert number to string
        balance: tx.balance?.toString(),
        hash: tx.hash,
        index: tx.index
      }));

      // Log detection info
      if (result.detectedFormat) {
        console.log('[TransactionParser] Detected format:', {
          delimiter: result.detectedFormat.delimiter === '\t' ? 'TAB' : result.detectedFormat.delimiter,
          hasHeaders: result.detectedFormat.hasHeaders,
          columns: result.detectedFormat.columns,
          transactionCount: transactions.length
        });

        // Log sample detection for debugging
        if (transactions.length > 0) {
          console.log('[TransactionParser] Sample parsed transaction:', {
            date: transactions[0].date,
            description: transactions[0].description.substring(0, 30),
            amount: transactions[0].amount,
            hash: `${transactions[0].hash.substring(0, 8)}...`
          });
        }
      }

      return {
        success: true,
        transactions,
        detectedFormat: result.detectedFormat
      };

    } catch (error) {
      console.error('Parse error:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while parsing the file'
      };
    }
  }

  /**
   * Parse a File object
   */
  static async parseFile(file: File): Promise<ParseResult> {
    try {
      const content = await file.text();
      const extension = file.name.split('.').pop()?.toLowerCase();

      let fileType: 'csv' | 'tsv' | 'txt' | undefined;

      switch (extension) {
        case 'csv':
          fileType = 'csv';
          break;
        case 'tsv':
        case 'tab':
          fileType = 'tsv';
          break;
        case 'txt':
          fileType = 'txt';
          break;
        default:
          // Will auto-detect delimiter
          fileType = undefined;
      }

      return this.parse(content, fileType);
    } catch (error) {
      return {
        success: false,
        error: `Failed to read file: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  }
}