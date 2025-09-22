import { TransactionHasher } from '@/features/budget-tracker/utils/TransactionHasher';

/**
 * Field types that can be detected in transaction data
 */
export enum FieldType {
  DATE = 'date',
  DESCRIPTION = 'description',
  AMOUNT = 'amount',
  DEBIT = 'debit',
  CREDIT = 'credit',
  BALANCE = 'balance',
  REFERENCE = 'reference',
  UNKNOWN = 'unknown'
}

/**
 * Column mapping for transaction fields
 */
export interface ColumnMap {
  dateCol: number;
  descriptionCol: number;
  amountCol?: number;
  debitCol?: number;
  creditCol?: number;
  balanceCol?: number;
  referenceCol?: number;
}

/**
 * Parsed transaction with normalized data
 */
export interface ParsedTransaction {
  date: string;           // ISO format YYYY-MM-DD
  description: string;
  amount: number;         // Negative for expenses, positive for income
  balance?: number;
  reference?: string;
  hash: string;
  rawLine: string;
  index: number;
}

/**
 * Result of parsing operation
 */
export interface ParseResult {
  success: boolean;
  transactions?: ParsedTransaction[];
  error?: string;
  detectedFormat?: {
    delimiter: string;
    columns: ColumnMap;
    hasHeaders: boolean;
  };
}

/**
 * Intelligent Transaction Parser
 *
 * Automatically detects bank file formats and intelligently extracts
 * transaction data regardless of column order or format variations.
 *
 * Features:
 * - Auto-detects delimiters (comma, tab, semicolon, pipe)
 * - Identifies columns by headers or content patterns
 * - Handles various date formats
 * - Distinguishes between amount and balance
 * - Supports separate debit/credit columns
 * - Normalizes data from any bank format
 */
export class IntelligentTransactionParser {
  /**
   * Common date formats to try
   */
  private static readonly DATE_FORMATS = [
    /^\d{4}-\d{2}-\d{2}$/,                    // ISO: 2025-09-21
    /^\d{1,2}\/\d{1,2}\/\d{4}$/,              // US: 9/21/2025 or 09/21/2025
    /^\d{1,2}-\d{1,2}-\d{4}$/,                // US dash: 9-21-2025
    /^\d{2}\/\d{2}\/\d{2}$/,                  // Short: 09/21/25
    /^\d{1,2}\/\d{1,2}\/\d{2}$/,              // Short: 9/21/25
    /^\d{2}\.\d{2}\.\d{4}$/,                  // European: 21.09.2025
    /^\d{1,2}\s+\w{3}\s+\d{4}$/,              // 21 Sep 2025
    /^\w{3}\s+\d{1,2},?\s+\d{4}$/,            // Sep 21, 2025
  ];

  /**
   * Keywords for identifying column types
   */
  private static readonly COLUMN_KEYWORDS = {
    date: ['date', 'posted', 'posting', 'transaction date', 'trans date', 'datum', 'fecha'],
    description: ['description', 'desc', 'payee', 'merchant', 'memo', 'details', 'narrative', 'particular'],
    amount: ['amount', 'amt', 'value', 'total', 'sum'],
    debit: ['debit', 'withdrawal', 'withdrawals', 'charge', 'charges', 'expense', 'payment', 'out'],
    credit: ['credit', 'deposit', 'deposits', 'income', 'received', 'in'],
    balance: ['balance', 'running balance', 'closing balance', 'available', 'current balance'],
    reference: ['reference', 'ref', 'check', 'number', 'id', 'trans id', 'transaction id']
  };

  /**
   * Detect the delimiter used in the content
   */
  private static detectDelimiter(content: string): string {
    const firstFewLines = content.split('\n').slice(0, 5).join('\n');

    const delimiters = [
      { char: '\t', count: (firstFewLines.match(/\t/g) || []).length },
      { char: ',', count: (firstFewLines.match(/,/g) || []).length },
      { char: ';', count: (firstFewLines.match(/;/g) || []).length },
      { char: '|', count: (firstFewLines.match(/\|/g) || []).length },
    ];

    // Find delimiter with most consistent count across lines
    const lines = firstFewLines.split('\n').filter(l => l.trim());
    let mostConsistent = ',';
    let bestScore = 0;

    for (const delim of delimiters) {
      if (delim.count === 0) continue;

      const counts = lines.map(line => (line.match(new RegExp(`\\${delim.char}`, 'g')) || []).length);
      const avgCount = counts.reduce((a, b) => a + b, 0) / counts.length;
      const variance = counts.reduce((sum, c) => sum + Math.abs(c - avgCount), 0) / counts.length;

      // Lower variance means more consistent
      const score = avgCount / (variance + 1);

      if (score > bestScore) {
        bestScore = score;
        mostConsistent = delim.char;
      }
    }

    return mostConsistent;
  }

  /**
   * Parse a line respecting quoted values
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
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    if (current || result.length > 0) {
      result.push(current.trim());
    }

    return result;
  }

  /**
   * Detect column type from header text
   */
  private static detectColumnTypeFromHeader(header: string): FieldType {
    const lower = header.toLowerCase().trim();

    for (const [type, keywords] of Object.entries(this.COLUMN_KEYWORDS)) {
      if (keywords.some(keyword => lower.includes(keyword))) {
        return type as FieldType;
      }
    }

    return FieldType.UNKNOWN;
  }

  /**
   * Detect field type from value patterns
   */
  private static detectFieldTypeFromValue(value: string): FieldType {
    if (!value || !value.trim()) return FieldType.UNKNOWN;

    const trimmed = value.trim();

    // Check date patterns
    if (this.DATE_FORMATS.some(pattern => pattern.test(trimmed))) {
      return FieldType.DATE;
    }

    // Check if it's a number/currency
    const numericValue = trimmed.replace(/[$,\s]/g, '');
    if (/^-?\d+\.?\d*$/.test(numericValue)) {
      const num = parseFloat(numericValue);

      // Large numbers (>10000) are likely balances
      if (Math.abs(num) > 10000) {
        return FieldType.BALANCE;
      }

      // Small to medium numbers are likely amounts
      return FieldType.AMOUNT;
    }

    // If it contains mostly letters, it's likely a description
    if (/[a-zA-Z]{3,}/.test(trimmed)) {
      return FieldType.DESCRIPTION;
    }

    // Reference numbers are usually alphanumeric
    if (/^[A-Z0-9]{4,}$/i.test(trimmed)) {
      return FieldType.REFERENCE;
    }

    return FieldType.UNKNOWN;
  }

  /**
   * Analyze column patterns across multiple rows
   */
  private static analyzeColumnPatterns(rows: string[][], startRow: number = 0): ColumnMap {
    const columnCount = Math.max(...rows.map(r => r.length));
    const columnTypes: FieldType[][] = [];

    // Collect field types for each column
    for (let col = 0; col < columnCount; col++) {
      columnTypes[col] = [];

      for (let row = startRow; row < Math.min(startRow + 10, rows.length); row++) {
        if (rows[row] && rows[row][col]) {
          const fieldType = this.detectFieldTypeFromValue(rows[row][col]);
          if (fieldType !== FieldType.UNKNOWN) {
            columnTypes[col].push(fieldType);
          }
        }
      }
    }

    // Determine most likely type for each column
    const columnMap: ColumnMap = {
      dateCol: -1,
      descriptionCol: -1
    };

    for (let col = 0; col < columnTypes.length; col++) {
      const types = columnTypes[col];
      if (types.length === 0) continue;

      // Count occurrences of each type
      const typeCounts = new Map<FieldType, number>();
      for (const type of types) {
        typeCounts.set(type, (typeCounts.get(type) || 0) + 1);
      }

      // Find most common type
      let mostCommon = FieldType.UNKNOWN;
      let maxCount = 0;

      for (const [type, count] of typeCounts.entries()) {
        if (count > maxCount) {
          maxCount = count;
          mostCommon = type;
        }
      }

      // Assign column based on most common type
      switch (mostCommon) {
        case FieldType.DATE:
          if (columnMap.dateCol === -1) columnMap.dateCol = col;
          break;
        case FieldType.DESCRIPTION:
          if (columnMap.descriptionCol === -1) columnMap.descriptionCol = col;
          break;
        case FieldType.AMOUNT:
          // Could be amount, debit, or credit
          if (!columnMap.amountCol && !columnMap.debitCol && !columnMap.creditCol) {
            // Check if values are mostly negative (debit) or positive (credit)
            let negCount = 0, posCount = 0;
            for (let r = startRow; r < Math.min(startRow + 10, rows.length); r++) {
              const val = parseFloat(rows[r][col]?.replace(/[$,\s]/g, '') || '0');
              if (val < 0) negCount++;
              if (val > 0) posCount++;
            }

            if (negCount > 0 && posCount > 0) {
              columnMap.amountCol = col; // Mixed, so it's a general amount column
            } else if (negCount > posCount) {
              columnMap.debitCol = col;
            } else {
              columnMap.creditCol = col;
            }
          }
          break;
        case FieldType.BALANCE:
          if (!columnMap.balanceCol) columnMap.balanceCol = col;
          break;
        case FieldType.REFERENCE:
          if (!columnMap.referenceCol) columnMap.referenceCol = col;
          break;
      }
    }

    return columnMap;
  }

  /**
   * Detect columns from headers
   */
  private static detectColumnsFromHeaders(headers: string[]): ColumnMap {
    const columnMap: ColumnMap = {
      dateCol: -1,
      descriptionCol: -1
    };

    headers.forEach((header, idx) => {
      const type = this.detectColumnTypeFromHeader(header);

      switch (type) {
        case FieldType.DATE:
          columnMap.dateCol = idx;
          break;
        case FieldType.DESCRIPTION:
          columnMap.descriptionCol = idx;
          break;
        case FieldType.AMOUNT:
          columnMap.amountCol = idx;
          break;
        case FieldType.DEBIT:
          columnMap.debitCol = idx;
          break;
        case FieldType.CREDIT:
          columnMap.creditCol = idx;
          break;
        case FieldType.BALANCE:
          columnMap.balanceCol = idx;
          break;
        case FieldType.REFERENCE:
          columnMap.referenceCol = idx;
          break;
      }
    });

    return columnMap;
  }

  /**
   * Check if a row looks like headers
   */
  private static isHeaderRow(fields: string[]): boolean {
    if (fields.length < 2) return false;

    // Check if fields contain common header keywords
    let keywordCount = 0;
    for (const field of fields) {
      const lower = field.toLowerCase();
      for (const keywords of Object.values(this.COLUMN_KEYWORDS)) {
        if (keywords.some(kw => lower.includes(kw))) {
          keywordCount++;
          break;
        }
      }
    }

    // If more than half the fields contain keywords, it's likely a header
    return keywordCount >= fields.length / 2;
  }

  /**
   * Parse and validate date
   */
  private static parseDate(dateStr: string): string | null {
    if (!dateStr || !dateStr.trim()) return null;

    const trimmed = dateStr.trim();

    // Try parsing with Date constructor first
    let parsed = new Date(trimmed);

    if (isNaN(parsed.getTime())) {
      // Try US format MM/DD/YYYY or MM-DD-YYYY
      const usMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      if (usMatch) {
        const month = parseInt(usMatch[1], 10);
        const day = parseInt(usMatch[2], 10);
        const year = parseInt(usMatch[3], 10);
        const fullYear = year < 100 ? (year > 50 ? 1900 + year : 2000 + year) : year;

        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          parsed = new Date(fullYear, month - 1, day, 12, 0, 0);
        }
      }

      // Try European format DD.MM.YYYY
      const euMatch = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      if (euMatch) {
        const day = parseInt(euMatch[1], 10);
        const month = parseInt(euMatch[2], 10);
        const year = parseInt(euMatch[3], 10);

        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          parsed = new Date(year, month - 1, day, 12, 0, 0);
        }
      }
    }

    // Validate the parsed date
    if (!isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      if (year >= 1900 && year <= 2100) {
        // Return ISO format
        return `${year}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
      }
    }

    return null;
  }

  /**
   * Extract amount from row based on column mapping
   */
  private static extractAmount(fields: string[], columnMap: ColumnMap): number | null {
    let amount: number | null = null;

    // Check debit column
    if (columnMap.debitCol !== undefined && columnMap.debitCol >= 0 && fields[columnMap.debitCol]) {
      const debit = parseFloat(fields[columnMap.debitCol].replace(/[$,\s]/g, ''));
      if (!isNaN(debit) && debit !== 0) {
        amount = -Math.abs(debit); // Debits are negative
      }
    }

    // Check credit column
    if (columnMap.creditCol !== undefined && columnMap.creditCol >= 0 && fields[columnMap.creditCol]) {
      const credit = parseFloat(fields[columnMap.creditCol].replace(/[$,\s]/g, ''));
      if (!isNaN(credit) && credit !== 0) {
        amount = Math.abs(credit); // Credits are positive
      }
    }

    // Check general amount column (might have +/- already)
    if (amount === null && columnMap.amountCol !== undefined && columnMap.amountCol >= 0 && fields[columnMap.amountCol]) {
      const val = parseFloat(fields[columnMap.amountCol].replace(/[$,\s]/g, ''));
      if (!isNaN(val) && val !== 0) {
        amount = val;
      }
    }

    return amount;
  }

  /**
   * Main parsing method
   */
  static async parse(content: string): Promise<ParseResult> {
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
      const delimiter = this.detectDelimiter(content);

      // Parse all lines
      const parsedRows = lines.map(line => this.parseLine(line, delimiter));

      // Detect if first row is headers
      let hasHeaders = false;
      let startRow = 0;
      let columnMap: ColumnMap;

      if (this.isHeaderRow(parsedRows[0])) {
        hasHeaders = true;
        columnMap = this.detectColumnsFromHeaders(parsedRows[0]);
        startRow = 1;
      } else {
        // No headers, analyze patterns
        columnMap = this.analyzeColumnPatterns(parsedRows, 0);
      }

      // Validate column detection
      if (columnMap.dateCol === -1) {
        return {
          success: false,
          error: 'Could not identify date column. Please ensure your file contains transaction dates.'
        };
      }

      if (columnMap.descriptionCol === -1) {
        return {
          success: false,
          error: 'Could not identify description column. Please ensure your file contains transaction descriptions.'
        };
      }

      if (!columnMap.amountCol && !columnMap.debitCol && !columnMap.creditCol) {
        return {
          success: false,
          error: 'Could not identify amount columns. Please ensure your file contains transaction amounts.'
        };
      }

      // Extract transactions
      const transactions: ParsedTransaction[] = [];

      for (let i = startRow; i < parsedRows.length; i++) {
        const fields = parsedRows[i];
        const rawLine = lines[i];

        // Skip empty rows
        if (fields.length === 0) continue;

        // Extract date
        const dateStr = fields[columnMap.dateCol];
        const date = this.parseDate(dateStr);

        if (!date) {
          console.warn(`Skipping row ${i + 1}: Invalid date "${dateStr}"`);
          continue;
        }

        // Extract description
        const description = fields[columnMap.descriptionCol];
        if (!description || !description.trim()) {
          console.warn(`Skipping row ${i + 1}: Missing description`);
          continue;
        }

        // Extract amount
        const amount = this.extractAmount(fields, columnMap);
        if (amount === null) {
          console.warn(`Skipping row ${i + 1}: Could not extract amount`);
          continue;
        }

        // Extract optional fields
        let balance: number | undefined;
        if (columnMap.balanceCol !== undefined && columnMap.balanceCol >= 0 && fields[columnMap.balanceCol]) {
          const bal = parseFloat(fields[columnMap.balanceCol].replace(/[$,\s]/g, ''));
          if (!isNaN(bal)) {
            balance = bal;
          }
        }

        let reference: string | undefined;
        if (columnMap.referenceCol !== undefined && columnMap.referenceCol >= 0 && fields[columnMap.referenceCol]) {
          reference = fields[columnMap.referenceCol];
        }

        // Generate hash from raw line
        const hash = await TransactionHasher.hashRawLine(rawLine.trim());

        transactions.push({
          date,
          description: description.trim(),
          amount,
          balance,
          reference,
          hash,
          rawLine: rawLine.trim(),
          index: transactions.length
        });
      }

      if (transactions.length === 0) {
        return {
          success: false,
          error: 'No valid transactions found. Please check your file format.'
        };
      }

      return {
        success: true,
        transactions,
        detectedFormat: {
          delimiter,
          columns: columnMap,
          hasHeaders
        }
      };

    } catch (error) {
      console.error('Parse error:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while parsing the file'
      };
    }
  }
}