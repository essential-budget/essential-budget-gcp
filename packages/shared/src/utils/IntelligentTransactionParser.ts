import { TransactionHasher } from './TransactionHasher';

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
  HASH = 'hash',
  UNKNOWN = 'unknown',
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
  hashCol?: number;
}

/**
 * Parsed transaction with normalized data
 */
export interface ParsedTransaction {
  date: string; // ISO format YYYY-MM-DD
  description: string;
  amount: number; // Negative for expenses, positive for income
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
    /^\d{4}-\d{2}-\d{2}$/, // ISO: 2025-09-21
    /^\d{1,2}\/\d{1,2}\/\d{4}$/, // US: 9/21/2025 or 09/21/2025
    /^\d{1,2}-\d{1,2}-\d{4}$/, // US dash: 9-21-2025
    /^\d{2}\/\d{2}\/\d{2}$/, // Short: 09/21/25
    /^\d{1,2}\/\d{1,2}\/\d{2}$/, // Short: 9/21/25
    /^\d{2}\.\d{2}\.\d{4}$/, // European: 21.09.2025
    /^\d{1,2}\s+\w{3}\s+\d{4}$/, // 21 Sep 2025
    /^\w{3}\s+\d{1,2},?\s+\d{4}$/, // Sep 21, 2025
  ];

  /**
   * Keywords for identifying column types
   */
  private static readonly COLUMN_KEYWORDS = {
    date: [
      'date',
      'posted',
      'posting',
      'transaction date',
      'trans date',
      'datum',
      // Spanish
      'fecha',
      'fecha de transaccion',
      'fecha transaccion',
      'fecha de operacion',
      'fecha operacion',
    ],
    description: [
      'description',
      'desc',
      'payee',
      'merchant',
      'memo',
      'details',
      'narrative',
      'particular',
      'name', // US Bank, PayPal use "Name" for description
      // Spanish
      'descripcion',
      'concepto',
      'detalle',
      'detalles',
      'beneficiario',
      'comercio',
      'movimiento',
    ],
    amount: [
      'amount',
      'amt',
      'value',
      'total',
      'sum',
      'gross', // PayPal uses "Gross" for amount
      // Spanish
      'monto',
      'importe',
      'cantidad',
      'valor',
    ],
    debit: [
      'debit',
      'withdrawal',
      'withdrawals',
      'charge',
      'charges',
      'expense',
      'payment',
      'out',
      // Spanish
      'debito',
      'cargo',
      'cargos',
      'retiro',
      'retiros',
      'egreso',
      'egresos',
      'salida',
      'salidas',
    ],
    credit: [
      'credit',
      'deposit',
      'deposits',
      'income',
      'received',
      'in',
      // Spanish
      'credito',
      'abono',
      'abonos',
      'deposito',
      'depositos',
      'ingreso',
      'ingresos',
      'entrada',
      'entradas',
    ],
    balance: [
      'balance',
      'running balance',
      'closing balance',
      'available',
      'current balance',
      'running bal',
      'bal', // Bank of America uses "Running Bal."
      // Spanish
      'saldo',
      'saldo disponible',
      'saldo actual',
      'saldo final',
    ],
    reference: [
      'reference',
      'ref',
      'check',
      'number',
      'id',
      'trans id',
      'transaction id',
      // Spanish
      'referencia',
      'folio',
      'numero',
      'num',
    ],
    hash: ['hash', 'transaction hash', 'tx hash', 'txhash'],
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
    const lines = firstFewLines.split('\n').filter((l) => l.trim());
    let mostConsistent = ',';
    let bestScore = 0;

    for (const delim of delimiters) {
      if (delim.count === 0) continue;

      const counts = lines.map(
        (line) => (line.match(new RegExp(`\\${delim.char}`, 'g')) || []).length,
      );
      const avgCount = counts.reduce((a, b) => a + b, 0) / counts.length;
      const variance =
        counts.reduce((sum, c) => sum + Math.abs(c - avgCount), 0) /
        counts.length;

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
   * Order in which header categories are tested. First match wins, so the
   * narrower money columns are checked before the broader ones: a header
   * reading "Debit Amount" is a debit column, not an amount column.
   */
  private static readonly HEADER_MATCH_ORDER: readonly (keyof typeof IntelligentTransactionParser.COLUMN_KEYWORDS)[] =
    [
      'hash',
      'debit',
      'credit',
      'balance',
      'date',
      'description',
      'amount',
      'reference',
    ];

  /**
   * Fold a header to lowercase and strip diacritics, so the unaccented
   * Spanish keyword lists match the accented spellings banks actually
   * export ("Débito", "Descripción", "Número").
   */
  private static foldHeader(header: string): string {
    return header
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  /**
   * Detect column type from header text.
   *
   * Keywords match on word boundaries rather than as bare substrings. Several
   * keywords are two letters ("in", "id", "out"), and a substring test made
   * them fire inside unrelated words: "Running Balance" and "Closing Balance"
   * both contain "in", so they were classified as CREDIT and the running
   * balance was imported as the transaction amount.
   */
  private static detectColumnTypeFromHeader(header: string): FieldType {
    const folded = this.foldHeader(header);

    for (const type of this.HEADER_MATCH_ORDER) {
      const keywords = this.COLUMN_KEYWORDS[type];
      if (keywords.some((keyword) => this.headerHasKeyword(folded, keyword))) {
        return type as FieldType;
      }
    }

    return FieldType.UNKNOWN;
  }

  /** Whole-word (or whole-phrase) test for one keyword within a header. */
  private static headerHasKeyword(folded: string, keyword: string): boolean {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(folded);
  }

  /**
   * Detect field type from value patterns
   * Note: For headerless files, this uses heuristics that may not be 100% accurate.
   * Amount vs Balance detection is particularly difficult without headers.
   */
  private static detectFieldTypeFromValue(value: string): FieldType {
    if (!value || !value.trim()) return FieldType.UNKNOWN;

    const trimmed = value.trim();

    // Check date patterns
    if (this.DATE_FORMATS.some((pattern) => pattern.test(trimmed))) {
      return FieldType.DATE;
    }

    // Check if it's a number/currency (including parenthetical negatives like (100.00))
    const numericValue = this.normalizeNumericValue(trimmed);
    if (/^-?\d+\.?\d*$/.test(numericValue)) {
      // For headerless files, we can't reliably distinguish amount vs balance
      // by value alone. We'll mark all numeric columns as AMOUNT and let
      // analyzeColumnPatterns handle the distinction based on column position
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
   * Normalize a numeric value string, handling various formats:
   * - Currency symbols: $100.00 -> 100.00
   * - Thousands separators: 1,000.00 -> 1000.00
   * - Parenthetical negatives: (100.00), $(100.00), ($100.00) -> -100.00
   * - Trailing-minus negatives: 100.00-, $1,000.00- -> -100.00, -1000.00
   * - Negative signs: -100.00 -> -100.00
   */
  private static normalizeNumericValue(value: string): string {
    let normalized = value.trim();

    // Handle parenthetical negatives in various formats:
    // (100.00), $(100.00), ($100.00) -> -100.00
    const parenMatch = normalized.match(/^\$?\([$]?([^)]+)\)$/);
    if (parenMatch) {
      normalized = `-${parenMatch[1]}`;
    }

    // Remove currency symbols, commas, and whitespace
    normalized = normalized.replace(/[$,\s]/g, '');

    // Trailing-minus negatives (`100.00-`), the convention several bank and
    // accounting exports use instead of a leading sign or parentheses. This
    // runs AFTER the strip so the symbol and separators are already gone.
    // Without it the damage is twofold (D-018): detectFieldType's numeric test
    // rejects the value, so a whole amount column can fail to be recognized;
    // and where a header maps the column anyway, parseFloat reads the leading
    // digits and returns a POSITIVE number, so a debit imports as income with
    // no warning. Requires digits before the sign, so a reference like
    // `INV-` is untouched, and skips anything already carrying a sign.
    const trailingMinus = normalized.match(/^(\d*\.?\d+)-$/);
    if (trailingMinus) {
      normalized = `-${trailingMinus[1]}`;
    }

    return normalized;
  }

  /**
   * Parse a numeric value to a number, handling various formats
   */
  private static parseNumericValue(value: string): number {
    const normalized = this.normalizeNumericValue(value);
    return parseFloat(normalized);
  }

  /**
   * Analyze column patterns across multiple rows
   */
  private static analyzeColumnPatterns(
    rows: string[][],
    startRow: number = 0,
  ): ColumnMap {
    const columnCount = Math.max(...rows.map((r) => r.length));
    const columnTypes: FieldType[][] = [];

    // Collect field types for each column
    for (let col = 0; col < columnCount; col++) {
      columnTypes[col] = [];

      for (
        let row = startRow;
        row < Math.min(startRow + 10, rows.length);
        row++
      ) {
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
      descriptionCol: -1,
    };

    // Track numeric columns for debit/credit detection
    const numericColumns: number[] = [];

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
          numericColumns.push(col);
          break;
        case FieldType.BALANCE:
          if (columnMap.balanceCol === undefined) columnMap.balanceCol = col;
          break;
        case FieldType.REFERENCE:
          if (columnMap.referenceCol === undefined)
            columnMap.referenceCol = col;
          break;
      }
    }

    // Handle numeric columns - detect balance by running total pattern, debit/credit by mutual exclusivity
    if (numericColumns.length >= 2) {
      // First, check if any column follows the running balance pattern: balance[n] = balance[n-1] + amount[n]
      const balanceCol = this.detectBalanceColumn(
        numericColumns,
        rows,
        startRow,
      );
      if (balanceCol !== -1) {
        columnMap.balanceCol = balanceCol;
        // Remove balance column from numeric columns
        const amountCandidates = numericColumns.filter(
          (col) => col !== balanceCol,
        );
        if (amountCandidates.length > 0) {
          numericColumns.length = 0;
          numericColumns.push(...amountCandidates);
        }
      }

      // Check remaining numeric columns for mutual exclusivity (debit/credit pattern)
      if (numericColumns.length >= 2) {
        const col1 = numericColumns[0];
        const col2 = numericColumns[1];

        let mutuallyExclusive = true;
        let col1EmptyCount = 0,
          col2EmptyCount = 0;
        const rowsToCheck = Math.min(startRow + 10, rows.length);

        for (let r = startRow; r < rowsToCheck; r++) {
          const val1 = rows[r][col1]?.trim() || '';
          const val2 = rows[r][col2]?.trim() || '';
          const hasVal1 =
            val1 !== '' &&
            this.parseNumericValue(val1) !== 0 &&
            !isNaN(this.parseNumericValue(val1));
          const hasVal2 =
            val2 !== '' &&
            this.parseNumericValue(val2) !== 0 &&
            !isNaN(this.parseNumericValue(val2));

          if (hasVal1 && hasVal2) {
            mutuallyExclusive = false;
            break;
          }
          if (!hasVal1) col1EmptyCount++;
          if (!hasVal2) col2EmptyCount++;
        }

        if (mutuallyExclusive && col1EmptyCount > 0 && col2EmptyCount > 0) {
          // Columns are mutually exclusive - likely debit/credit
          if (col1EmptyCount > col2EmptyCount) {
            columnMap.debitCol = col2;
            columnMap.creditCol = col1;
          } else {
            columnMap.debitCol = col1;
            columnMap.creditCol = col2;
          }
        } else {
          // Not mutually exclusive - use first as amount
          this.assignAmountColumn(numericColumns[0], rows, startRow, columnMap);
        }
      } else if (numericColumns.length === 1) {
        this.assignAmountColumn(numericColumns[0], rows, startRow, columnMap);
      }
    } else if (numericColumns.length === 1) {
      this.assignAmountColumn(numericColumns[0], rows, startRow, columnMap);
    }

    return columnMap;
  }

  /**
   * Detect which column is the balance by checking for running total pattern.
   * Balance follows: balance[n] = balance[n-1] + amount[n]
   */
  private static detectBalanceColumn(
    numericColumns: number[],
    rows: string[][],
    startRow: number,
  ): number {
    if (numericColumns.length < 2) return -1;

    // Need at least 3 rows to detect the pattern
    const rowsToCheck = Math.min(startRow + 10, rows.length) - startRow;
    if (rowsToCheck < 3) return -1;

    // For each pair of numeric columns, check if one follows running total of the other
    for (let i = 0; i < numericColumns.length; i++) {
      for (let j = 0; j < numericColumns.length; j++) {
        if (i === j) continue;

        const amountCol = numericColumns[i];
        const balanceCol = numericColumns[j];

        let matchCount = 0;
        const tolerance = 0.01; // Allow small rounding differences

        for (
          let r = startRow + 1;
          r < Math.min(startRow + rowsToCheck, rows.length);
          r++
        ) {
          const prevBalance = this.parseNumericValue(
            rows[r - 1][balanceCol] || '',
          );
          const currBalance = this.parseNumericValue(rows[r][balanceCol] || '');
          const amount = this.parseNumericValue(rows[r][amountCol] || '');

          if (isNaN(prevBalance) || isNaN(currBalance) || isNaN(amount))
            continue;

          const expectedBalance = prevBalance + amount;
          if (Math.abs(currBalance - expectedBalance) < tolerance) {
            matchCount++;
          }
        }

        // If most rows follow the pattern, this is the balance column
        if (matchCount >= (rowsToCheck - 1) * 0.6) {
          return balanceCol;
        }
      }
    }

    return -1;
  }

  /**
   * Assign a column as amount, debit, or credit based on value patterns
   */
  private static assignAmountColumn(
    col: number,
    rows: string[][],
    startRow: number,
    columnMap: ColumnMap,
  ): void {
    let negCount = 0,
      posCount = 0;
    for (let r = startRow; r < Math.min(startRow + 10, rows.length); r++) {
      const val = this.parseNumericValue(rows[r][col] || '0');
      if (val < 0) negCount++;
      if (val > 0) posCount++;
    }

    if (negCount > 0 && posCount > 0) {
      columnMap.amountCol = col;
    } else if (negCount > posCount) {
      columnMap.debitCol = col;
    } else {
      columnMap.creditCol = col;
    }
  }

  /**
   * Detect columns from headers
   */
  private static detectColumnsFromHeaders(headers: string[]): ColumnMap {
    const columnMap: ColumnMap = {
      dateCol: -1,
      descriptionCol: -1,
    };

    // First pass: assign columns (first match wins for each type)
    headers.forEach((header, idx) => {
      const type = this.detectColumnTypeFromHeader(header);

      switch (type) {
        case FieldType.DATE:
          if (columnMap.dateCol === -1) columnMap.dateCol = idx;
          break;
        case FieldType.DESCRIPTION:
          if (columnMap.descriptionCol === -1) columnMap.descriptionCol = idx;
          break;
        case FieldType.AMOUNT:
          if (columnMap.amountCol === undefined) columnMap.amountCol = idx;
          break;
        case FieldType.DEBIT:
          if (columnMap.debitCol === undefined) columnMap.debitCol = idx;
          break;
        case FieldType.CREDIT:
          if (columnMap.creditCol === undefined) columnMap.creditCol = idx;
          break;
        case FieldType.BALANCE:
          if (columnMap.balanceCol === undefined) columnMap.balanceCol = idx;
          break;
        case FieldType.REFERENCE:
          if (columnMap.referenceCol === undefined)
            columnMap.referenceCol = idx;
          break;
        case FieldType.HASH:
          if (columnMap.hashCol === undefined) columnMap.hashCol = idx;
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

    // Check if fields contain common header keywords. Uses the same
    // whole-word, diacritic-folded test as detectColumnTypeFromHeader so a
    // row is not counted as headings on an accidental substring hit.
    let keywordCount = 0;
    for (const field of fields) {
      const folded = this.foldHeader(field);
      for (const keywords of Object.values(this.COLUMN_KEYWORDS)) {
        if (keywords.some((kw) => this.headerHasKeyword(folded, kw))) {
          keywordCount++;
          break;
        }
      }
    }

    // If more than half the fields contain keywords, it's likely a header
    return keywordCount >= fields.length / 2;
  }

  /**
   * Analyze dates in the file to determine if format is MM/DD/YYYY or DD/MM/YYYY.
   * If any date has first segment > 12, it's DD/MM/YYYY (European).
   * If any date has second segment > 12, it's MM/DD/YYYY (US).
   */
  private static detectDateFormat(
    rows: string[][],
    dateCol: number,
    startRow: number,
  ): 'MDY' | 'DMY' {
    for (let r = startRow; r < Math.min(startRow + 50, rows.length); r++) {
      const dateStr = rows[r]?.[dateCol]?.trim();
      if (!dateStr) continue;

      // Match dates like 01/02/2025, 1/2/25, 01-02-2025
      const match = dateStr.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      if (match) {
        const first = parseInt(match[1], 10);
        const second = parseInt(match[2], 10);

        // If first segment > 12, it must be the day (DD/MM/YYYY - European)
        if (first > 12) {
          return 'DMY';
        }
        // If second segment > 12, it must be the day (MM/DD/YYYY - US)
        if (second > 12) {
          return 'MDY';
        }
      }
    }

    // Default to US format if we can't determine
    return 'MDY';
  }

  /**
   * Parse and validate date
   */
  private static parseDate(
    dateStr: string,
    dateFormat: 'MDY' | 'DMY' = 'MDY',
  ): string | null {
    if (!dateStr || !dateStr.trim()) return null;

    const trimmed = dateStr.trim();
    let parsed: Date | null = null;

    // Try ISO format YYYY-MM-DD first (handle explicitly to avoid timezone issues)
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const year = parseInt(isoMatch[1], 10);
      const month = parseInt(isoMatch[2], 10);
      const day = parseInt(isoMatch[3], 10);

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        parsed = new Date(year, month - 1, day, 12, 0, 0);
      }
    }

    // Try slash/dash format - use detected format to determine MM/DD vs DD/MM
    if (!parsed) {
      const slashMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      if (slashMatch) {
        const first = parseInt(slashMatch[1], 10);
        const second = parseInt(slashMatch[2], 10);
        const year = parseInt(slashMatch[3], 10);
        const fullYear =
          year < 100 ? (year > 50 ? 1900 + year : 2000 + year) : year;

        let month: number, day: number;

        // Use the detected format, but override if values are unambiguous
        if (first > 12) {
          // First segment > 12, must be day (DD/MM/YYYY)
          day = first;
          month = second;
        } else if (second > 12) {
          // Second segment > 12, must be day (MM/DD/YYYY)
          month = first;
          day = second;
        } else if (dateFormat === 'DMY') {
          // European format: DD/MM/YYYY
          day = first;
          month = second;
        } else {
          // US format: MM/DD/YYYY (default)
          month = first;
          day = second;
        }

        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          parsed = new Date(fullYear, month - 1, day, 12, 0, 0);
        }
      }
    }

    // Try European format DD.MM.YYYY
    if (!parsed) {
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

    // Fallback to Date constructor for other formats
    if (!parsed) {
      const fallback = new Date(trimmed);
      if (!isNaN(fallback.getTime())) {
        parsed = fallback;
      }
    }

    // Validate the parsed date
    if (parsed && !isNaN(parsed.getTime())) {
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
  private static extractAmount(
    fields: string[],
    columnMap: ColumnMap,
  ): number | null {
    let amount: number | null = null;

    // Check debit column
    if (
      columnMap.debitCol !== undefined &&
      columnMap.debitCol >= 0 &&
      fields[columnMap.debitCol]
    ) {
      const debit = this.parseNumericValue(fields[columnMap.debitCol]);
      if (!isNaN(debit) && debit !== 0) {
        amount = -Math.abs(debit); // Debits are negative
      }
    }

    // Check credit column
    if (
      columnMap.creditCol !== undefined &&
      columnMap.creditCol >= 0 &&
      fields[columnMap.creditCol]
    ) {
      const credit = this.parseNumericValue(fields[columnMap.creditCol]);
      if (!isNaN(credit) && credit !== 0) {
        amount = Math.abs(credit); // Credits are positive
      }
    }

    // Check general amount column (might have +/- or parentheses already)
    if (
      amount === null &&
      columnMap.amountCol !== undefined &&
      columnMap.amountCol >= 0 &&
      fields[columnMap.amountCol]
    ) {
      const val = this.parseNumericValue(fields[columnMap.amountCol]);
      if (!isNaN(val) && val !== 0) {
        amount = val;
      }
    }

    return amount;
  }

  /**
   * Find the header row index, skipping metadata rows
   * Some banks (e.g., Bank of America) include 3-4 metadata lines before headers
   */
  private static findHeaderRowIndex(parsedRows: string[][]): number {
    // Check first 10 rows for a header row
    const maxRowsToCheck = Math.min(10, parsedRows.length);
    for (let i = 0; i < maxRowsToCheck; i++) {
      if (this.isHeaderRow(parsedRows[i])) {
        return i;
      }
    }
    return -1; // No header row found
  }

  /**
   * Main parsing method - parses bank CSV/TSV content into normalized transactions
   */
  static async parse(content: string): Promise<ParseResult> {
    try {
      // Normalize line endings
      content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

      // Split into lines and filter empty
      const lines = content.split('\n').filter((line) => line.trim());

      if (lines.length === 0) {
        return {
          success: false,
          error: 'File is empty or contains no valid data',
        };
      }

      // Detect delimiter
      const delimiter = this.detectDelimiter(content);

      // Parse all lines
      const parsedRows = lines.map((line) => this.parseLine(line, delimiter));

      // Find header row (may not be first row due to metadata)
      let hasHeaders = false;
      let startRow = 0;
      let columnMap: ColumnMap;

      const headerRowIndex = this.findHeaderRowIndex(parsedRows);
      if (headerRowIndex >= 0) {
        hasHeaders = true;
        columnMap = this.detectColumnsFromHeaders(parsedRows[headerRowIndex]);
        startRow = headerRowIndex + 1;
      } else {
        // No headers, analyze patterns
        columnMap = this.analyzeColumnPatterns(parsedRows, 0);
      }

      // Validate column detection
      if (columnMap.dateCol === -1) {
        return {
          success: false,
          error:
            'Could not identify date column. Please ensure your file contains transaction dates.',
        };
      }

      if (columnMap.descriptionCol === -1) {
        return {
          success: false,
          error:
            'Could not identify description column. Please ensure your file contains transaction descriptions.',
        };
      }

      if (
        columnMap.amountCol === undefined &&
        columnMap.debitCol === undefined &&
        columnMap.creditCol === undefined
      ) {
        return {
          success: false,
          error:
            'Could not identify amount columns. Please ensure your file contains transaction amounts.',
        };
      }

      // Detect date format (MM/DD vs DD/MM) by analyzing all dates
      const dateFormat = this.detectDateFormat(
        parsedRows,
        columnMap.dateCol,
        startRow,
      );

      // Extract transactions
      const transactions: ParsedTransaction[] = [];

      for (let i = startRow; i < parsedRows.length; i++) {
        const fields = parsedRows[i];
        const rawLine = lines[i];

        // Skip empty rows
        if (fields.length === 0) continue;

        // Extract date
        const dateStr = fields[columnMap.dateCol];
        const date = this.parseDate(dateStr, dateFormat);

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
        if (
          columnMap.balanceCol !== undefined &&
          columnMap.balanceCol >= 0 &&
          fields[columnMap.balanceCol]
        ) {
          const bal = this.parseNumericValue(fields[columnMap.balanceCol]);
          if (!isNaN(bal)) {
            balance = bal;
          }
        }

        let reference: string | undefined;
        if (
          columnMap.referenceCol !== undefined &&
          columnMap.referenceCol >= 0 &&
          fields[columnMap.referenceCol]
        ) {
          reference = fields[columnMap.referenceCol];
        }

        // Trim description for consistency
        const trimmedDescription = description.trim();

        // Use existing hash from column if available, otherwise generate from normalized data
        // This allows re-parsing of normalized CSV without losing hash consistency
        let hash: string;
        if (
          columnMap.hashCol !== undefined &&
          columnMap.hashCol >= 0 &&
          fields[columnMap.hashCol]
        ) {
          hash = fields[columnMap.hashCol].trim();
        } else {
          // Generate hash from normalized data (not raw line) for consistency
          // This ensures same transaction produces same hash regardless of source format
          hash = await TransactionHasher.hashNormalizedTransaction({
            date,
            description: trimmedDescription,
            amount,
            balance,
          });
        }

        transactions.push({
          date,
          description: trimmedDescription,
          amount,
          balance,
          reference,
          hash,
          rawLine: rawLine.trim(),
          index: transactions.length,
        });
      }

      if (transactions.length === 0) {
        return {
          success: false,
          error: 'No valid transactions found. Please check your file format.',
        };
      }

      return {
        success: true,
        transactions,
        detectedFormat: {
          delimiter,
          columns: columnMap,
          hasHeaders,
        },
      };
    } catch (error) {
      console.error('Parse error:', error);
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'An error occurred while parsing the file',
      };
    }
  }
}
