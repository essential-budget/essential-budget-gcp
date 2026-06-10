import { describe, it, expect } from 'vitest';
import {
  convertPlaidTransactions,
  buildPlaidFileHandlingState,
} from './plaidTransactionAdapter';
import type { NormalizedPlaidTransaction } from '@my-eb-app/shared/schemas/plaid';
import type { ParsedTransactionData } from '@/features/ai/transaction-analysis/hooks/useFileHandling';

const createPlaidTransaction = (
  overrides: Partial<NormalizedPlaidTransaction> = {},
): NormalizedPlaidTransaction => ({
  plaidTransactionId: 'txn_abc123',
  date: '2026-03-15',
  description: 'WALMART STORE #1234',
  amount: -4567,
  hash: 'a'.repeat(64),
  ...overrides,
});

describe('convertPlaidTransactions', () => {
  it('returns empty array for empty input', () => {
    expect(convertPlaidTransactions([])).toEqual([]);
  });

  it('maps fields correctly and drops plaidTransactionId', () => {
    const result = convertPlaidTransactions([createPlaidTransaction()]);

    expect(result).toEqual([
      {
        date: '2026-03-15',
        description: 'WALMART STORE #1234',
        amount: -4567,
        hash: 'a'.repeat(64),
        index: 0,
      },
    ]);
    expect(result[0]).not.toHaveProperty('plaidTransactionId');
  });

  it('assigns sequential indexes to multiple transactions', () => {
    const transactions = [
      createPlaidTransaction({ plaidTransactionId: 'txn_1' }),
      createPlaidTransaction({ plaidTransactionId: 'txn_2' }),
      createPlaidTransaction({ plaidTransactionId: 'txn_3' }),
    ];

    const result = convertPlaidTransactions(transactions);

    expect(result.map((t) => t.index)).toEqual([0, 1, 2]);
  });

  it('preserves negative amounts', () => {
    const result = convertPlaidTransactions([
      createPlaidTransaction({ amount: -9999 }),
    ]);
    expect(result[0].amount).toBe(-9999);
  });

  it('preserves special characters in description', () => {
    const result = convertPlaidTransactions([
      createPlaidTransaction({ description: 'CAFÉ "LE PAIN" — $5.00' }),
    ]);
    expect(result[0].description).toBe('CAFÉ "LE PAIN" — $5.00');
  });
});

describe('buildPlaidFileHandlingState', () => {
  const singleTransaction: ParsedTransactionData = {
    date: '2026-03-15',
    description: 'GROCERY STORE',
    amount: -2500,
    hash: 'b'.repeat(64),
    index: 0,
  };

  it('produces correct CSV with header and data row (same format as file uploads)', () => {
    const state = buildPlaidFileHandlingState([singleTransaction], 'Checking');

    expect(state.transactionText).toBe(
      `Hash,Date,Description,Amount\n${'b'.repeat(64)},2026-03-15,GROCERY STORE,-2500.00`,
    );
  });

  it('returns empty string for empty transactions', () => {
    const state = buildPlaidFileHandlingState([], 'Checking');
    expect(state.transactionText).toBe('');
  });

  it('CSV-escapes descriptions with commas', () => {
    const tx: ParsedTransactionData = {
      ...singleTransaction,
      description: 'STORE, INC',
    };
    const state = buildPlaidFileHandlingState([tx], 'Checking');
    expect(state.transactionText).toContain('"STORE, INC"');
  });

  it('CSV-escapes descriptions with double quotes', () => {
    const tx: ParsedTransactionData = {
      ...singleTransaction,
      description: 'CAFE "LUXE"',
    };
    const state = buildPlaidFileHandlingState([tx], 'Checking');
    expect(state.transactionText).toContain('"CAFE ""LUXE"""');
  });

  it('always uses plaid-transactions.csv as file name', () => {
    const state = buildPlaidFileHandlingState([singleTransaction], 'Checking');
    expect(state.fileNames).toEqual(['plaid-transactions.csv']);
  });

  it('fileSizes matches transactionText length', () => {
    const state = buildPlaidFileHandlingState([singleTransaction], 'Checking');
    expect(state.fileSizes['plaid-transactions.csv']).toBe(
      state.transactionText.length,
    );
  });

  it('maps accountName to plaid-transactions.csv', () => {
    const state = buildPlaidFileHandlingState(
      [singleTransaction],
      'My Checking',
    );
    expect(state.accountNames['plaid-transactions.csv']).toBe('My Checking');
  });

  it('parsedTransactionsByFile contains the input transactions', () => {
    const transactions = [singleTransaction];
    const state = buildPlaidFileHandlingState(transactions, 'Checking');
    expect(state.parsedTransactionsByFile['plaid-transactions.csv']).toBe(
      transactions,
    );
  });

  it('fileContents matches transactionText', () => {
    const state = buildPlaidFileHandlingState([singleTransaction], 'Checking');
    expect(state.fileContents['plaid-transactions.csv']).toBe(
      state.transactionText,
    );
  });
});
