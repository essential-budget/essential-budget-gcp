import { TransactionHasher } from './TransactionHasher';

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
}

/**
 * Client-side parser for transaction files.
 * Supports CSV, TSV, and other delimited formats.
 * Generates deterministic hashes for idempotent processing.
 */
export class TransactionParser {
  /**
   * Validate and normalize a date string
   * Returns ISO format (YYYY-MM-DD) if valid, null if invalid
   */
  private static parseAndValidateDate(dateStr: string): string | null {
    if (!dateStr || typeof dateStr !== 'string') {
      return null;
    }

    try {
      // Try to parse the date
      const parsedDate = new Date(dateStr);

      // Check if the date is valid
      if (isNaN(parsedDate.getTime())) {
        // Try common date formats
        // MM/DD/YYYY or MM-DD-YYYY
        const usFormat = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
        const match = dateStr.match(usFormat);

        if (match) {
          const month = parseInt(match[1], 10);
          const day = parseInt(match[2], 10);
          const year = parseInt(match[3], 10);

          // Validate ranges
          if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
            // Create date with explicit values to avoid timezone issues
            const validDate = new Date(year, month - 1, day, 12, 0, 0);

            // Double-check the date didn't roll over (e.g., Feb 31 -> Mar 3)
            if (validDate.getMonth() === month - 1 && validDate.getDate() === day) {
              // Return ISO format
              return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            }
          }
        }

        return null;
      }

      // Check for reasonable date range (1900-2100)
      const year = parsedDate.getFullYear();
      if (year < 1900 || year > 2100) {
        return null;
      }

      // Return ISO format (YYYY-MM-DD)
      return parsedDate.toISOString().split('T')[0];
    } catch (error) {
      return null;
    }
  }
  /**
   * Detect the delimiter used in a file content
   */
  private static detectDelimiter(content: string): string {
    const firstLine = content.split('\n')[0];
    if (!firstLine) return ',';

    // Count occurrences of common delimiters
    const delimiters = [
      { char: '\t', count: (firstLine.match(/\t/g) || []).length },
      { char: ',', count: (firstLine.match(/,/g) || []).length },
      { char: ';', count: (firstLine.match(/;/g) || []).length },
      { char: '|', count: (firstLine.match(/\|/g) || []).length },
    ];

    // Return the delimiter with the most occurrences
    const detected = delimiters.reduce((max, curr) =>
      curr.count > max.count ? curr : max
    );

    return detected.count > 0 ? detected.char : ',';
  }

  /**
   * Parse a CSV/TSV line respecting quoted values
   */
  private static parseLine(line: string, delimiter: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const nextChar = line[i + 1];

      if (char === '"') {
        if (inQuotes && nextChar === '"') {
          // Escaped quote
          current += '"';
          i++; // Skip next quote
        } else {
          // Toggle quote state
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        // Found delimiter outside quotes
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    // Add the last field
    if (current || result.length > 0) {
      result.push(current.trim());
    }

    return result;
  }

  /**
   * Detect if a line is a header line
   */
  private static isHeaderLine(fields: string[]): boolean {
    if (fields.length < 2) return false;

    // Common header keywords
    const headerKeywords = [
      'date', 'description', 'amount', 'balance', 'debit', 'credit',
      'transaction', 'memo', 'payee', 'category', 'reference'
    ];

    // Check if first two fields contain header keywords
    const firstTwo = fields.slice(0, 2).join(' ').toLowerCase();
    return headerKeywords.some(keyword => firstTwo.includes(keyword));
  }

  /**
   * Parse transaction file content
   */
  static async parse(
    content: string,
    fileType?: 'csv' | 'tsv' | 'txt'
  ): Promise<ParseResult> {
    try {
      // Normalize line endings
      content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

      // Split into lines and filter empty
      const lines = content.split('\n').filter(line => line.trim());

      if (lines.length === 0) {
        return {
          success: false,
          error: 'File is empty or contains no valid data'
        };
      }

      // Detect delimiter
      let delimiter: string;
      if (fileType === 'csv') {
        delimiter = ',';
      } else if (fileType === 'tsv') {
        delimiter = '\t';
      } else {
        delimiter = this.detectDelimiter(content);
      }

      // Parse all lines
      const parsedLines = lines.map(line => this.parseLine(line, delimiter));

      // Detect and skip header if present
      let dataStartIndex = 0;
      if (parsedLines.length > 0 && this.isHeaderLine(parsedLines[0])) {
        dataStartIndex = 1;
      }

      // Extract transaction data
      const transactions: ParsedTransaction[] = [];

      for (let i = dataStartIndex; i < parsedLines.length; i++) {
        const fields = parsedLines[i];

        // Skip lines with insufficient data
        if (fields.length < 3) continue;

        // Extract fields (expecting: Date, Description, Amount, [Balance])
        const rawDate = fields[0];
        const description = fields[1];
        const amount = fields[2];
        const balance = fields[3];

        // Skip if essential fields are missing
        if (!rawDate || !description || !amount) continue;

        // Validate and normalize the date
        const validatedDate = this.parseAndValidateDate(rawDate);
        if (!validatedDate) {
          console.warn(`Skipping transaction with invalid date: "${rawDate}"`);
          continue;
        }

        // Generate hash from exact source data (use original for consistency)
        const hash = await TransactionHasher.hashTransaction(
          rawDate,  // Use raw date for hash to maintain consistency
          description,
          amount
        );

        transactions.push({
          date: validatedDate,  // Store validated ISO format date
          description,
          amount,
          balance,
          hash,
          index: transactions.length
        });
      }

      if (transactions.length === 0) {
        return {
          success: false,
          error: 'No valid transactions found. Please check the file format.'
        };
      }

      return {
        success: true,
        transactions
      };

    } catch (error) {
      return {
        success: false,
        error: `Failed to parse file: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  }

  /**
   * Parse a file and detect its type from extension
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