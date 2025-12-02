import { EntityHasher } from './EntityHasher';

/**
 * Normalized transaction data for hashing.
 * All fields are trimmed before hashing to ensure consistency.
 */
export interface NormalizedTransactionData {
  date: string; // ISO format YYYY-MM-DD
  description: string; // Trimmed description
  amount: number; // Normalized amount (negative for debits)
  balance?: number; // Optional balance
}

/**
 * Utility for generating consistent hashes for transactions.
 * Used to ensure idempotent transaction processing - same transaction
 * will always generate the same hash regardless of how many times uploaded.
 */
export class TransactionHasher {
  /**
   * Generate a hash from the raw CSV/TSV line.
   * This is the MOST reliable way to ensure consistent hashing -
   * the exact raw data is hashed with no transformations.
   *
   * @param rawLine - The complete raw line from the CSV/TSV file (trimmed)
   * @returns Truncated SHA-256 hash (16 hex chars = 64 bits)
   */
  static async hashRawLine(rawLine: string): Promise<string> {
    // Hash the raw line directly - no parsing, no transformation
    // This ensures 100% consistency regardless of date formats or other variations
    const fullHash = await EntityHasher.hash({ raw: rawLine });
    // Truncate to 16 chars (64 bits) - sufficient for deduplication
    // Collision probability with 10K transactions: ~0.000003%
    return fullHash.substring(0, 16);
  }

  /**
   * Generate a hash from normalized transaction data.
   * This ensures the same transaction produces the same hash regardless of:
   * - Original file format (CSV, TSV, etc.)
   * - Whitespace variations
   * - Date format in source file
   *
   * The hash is based on the canonical normalized form:
   * - Date in ISO format (YYYY-MM-DD)
   * - Description trimmed
   * - Amount with 2 decimal places
   * - Balance with 2 decimal places (if present)
   *
   * @param data - Normalized transaction data
   * @returns Truncated SHA-256 hash (16 hex chars = 64 bits)
   */
  static async hashNormalizedTransaction(
    data: NormalizedTransactionData,
  ): Promise<string> {
    // Create canonical string from normalized data
    // All fields trimmed, amounts formatted consistently
    const canonical = {
      date: data.date.trim(),
      description: data.description.trim(),
      amount: data.amount.toFixed(2),
      balance: data.balance !== undefined ? data.balance.toFixed(2) : undefined,
    };

    const fullHash = await EntityHasher.hash(canonical);
    // Truncate to 16 chars (64 bits) - sufficient for deduplication
    // Collision probability with 10K transactions: ~0.000003%
    return fullHash.substring(0, 16);
  }
}
