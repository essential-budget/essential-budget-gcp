/**
 * CSV Normalization Utilities
 *
 * Provides functions to convert parsed transaction data into a consistent,
 * normalized CSV format for AI processing.
 */

export interface NormalizableTransaction {
  hash: string;
  date: string;
  description: string;
  amount: number;
  balance?: number;
}

/**
 * Convert parsed transactions to normalized CSV format.
 *
 * This ensures consistent output regardless of the original bank file format:
 * - Hash as first column (for matching AI responses back to source data)
 * - Consistent column order: Hash, Date, Description, Amount, Balance (if present)
 * - Properly escaped descriptions (quotes around values containing commas)
 * - Fixed decimal precision for amounts
 * - All fields trimmed for consistency
 *
 * IMPORTANT: The hash allows the app to match AI responses back to the original
 * parsed data in memory. This protects against AI hallucinations - all field values
 * (date, amount, description) should come from the in-memory parsed data, not
 * from the AI response.
 *
 * @param transactions - Array of parsed transactions with hashes
 * @returns Normalized CSV string with header row
 *
 * @example
 * // Input: [{ hash: 'abc123', date: '2025-09-01', description: 'STORE, INC', amount: -45.67, balance: 1000 }]
 * // Output: 'Hash,Date,Description,Amount,Balance\nabc123,2025-09-01,"STORE, INC",-45.67,1000.00'
 */
export function toNormalizedCSV(
  transactions: NormalizableTransaction[],
): string {
  if (!transactions || transactions.length === 0) {
    return '';
  }

  const hasBalance = transactions.some((t) => t.balance !== undefined);
  const header = hasBalance
    ? 'Hash,Date,Description,Amount,Balance'
    : 'Hash,Date,Description,Amount';

  const rows = transactions.map((t) => {
    // Trim all fields for consistency
    const hash = t.hash.trim();
    const date = t.date.trim();
    const desc = escapeCSVField(t.description.trim());

    const base = `${hash},${date},${desc},${t.amount.toFixed(2)}`;
    return hasBalance ? `${base},${t.balance?.toFixed(2) ?? ''}` : base;
  });

  return [header, ...rows].join('\n');
}

/**
 * Escape a CSV field value.
 *
 * If the value contains commas, quotes, or newlines, it will be wrapped
 * in quotes with internal quotes escaped.
 *
 * @param value - The field value to escape
 * @returns Properly escaped CSV field value
 */
export function escapeCSVField(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
