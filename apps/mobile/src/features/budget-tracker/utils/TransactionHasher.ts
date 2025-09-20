import { EntityHasher } from '@/core/utils/EntityHasher';

/**
 * Utility for generating consistent hashes for transactions.
 * Used to ensure idempotent transaction processing - same transaction
 * will always generate the same hash regardless of how many times uploaded.
 */
export class TransactionHasher {
  /**
   * Generate a unique hash for a transaction based on date, description, and amount.
   * This hash is generated from the exact parsed data (no normalization) to ensure
   * 100% consistency.
   *
   * @param date - Exact date string from parsed file
   * @param description - Exact description string from parsed file
   * @param amount - Exact amount string from parsed file
   * @returns SHA256 hash as hex string
   */
  static async hashTransaction(
    date: string,
    description: string,
    amount: string
  ): Promise<string> {
    // Create deterministic object for hashing
    // Using short keys to minimize hash input size
    const transactionData = {
      d: date,
      desc: description,
      a: amount
    };

    // Use EntityHasher to generate SHA256 hash
    return EntityHasher.hash(transactionData);
  }

  /**
   * Generate hashes for multiple transactions in batch.
   *
   * @param transactions - Array of parsed transactions
   * @returns Array of transactions with hashes included
   */
  static async hashTransactions(
    transactions: Array<{
      date: string;
      description: string;
      amount: string;
      [key: string]: any;
    }>
  ): Promise<Array<{
    date: string;
    description: string;
    amount: string;
    hash: string;
    [key: string]: any;
  }>> {
    const hashedTransactions = await Promise.all(
      transactions.map(async (tx) => ({
        ...tx,
        hash: await TransactionHasher.hashTransaction(
          tx.date,
          tx.description,
          tx.amount
        )
      }))
    );

    return hashedTransactions;
  }
}