import { EntityHasher } from '@/core/utils/EntityHasher';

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
   * @returns SHA256 hash as hex string
   */
  static async hashRawLine(rawLine: string): Promise<string> {
    // Hash the raw line directly - no parsing, no transformation
    // This ensures 100% consistency regardless of date formats or other variations
    return EntityHasher.hash({ raw: rawLine });
  }
}