import { EntityHasher } from '@/core/utils/EntityHasher';

/**
 * Normalized transaction data for hashing.
 * All fields are trimmed before hashing to ensure consistency.
 */
export interface NormalizedTransactionData {
  date: string;        // ISO format YYYY-MM-DD
  description: string; // Trimmed description
  amount: number;      // Normalized amount (negative for debits)
  balance?: number;    // Optional balance
}

/**
 * Utility for generating consistent hashes for transactions.
 * Used to ensure idempotent transaction processing - same transaction
 * will always generate the same hash regardless of how many times uploaded.
 */
export class TransactionHasher {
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
   * @returns SHA256 hash as hex string
   */
  static async hashNormalizedTransaction(data: NormalizedTransactionData): Promise<string> {
    // Create canonical string from normalized data
    // All fields trimmed, amounts formatted consistently
    const canonical = {
      date: data.date.trim(),
      description: data.description.trim(),
      amount: data.amount.toFixed(2),
      balance: data.balance !== undefined ? data.balance.toFixed(2) : undefined,
    };

    return EntityHasher.hash(canonical);
  }

}