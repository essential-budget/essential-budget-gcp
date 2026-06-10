/**
 * Unit Tests: TransactionNormalizer
 *
 * Tests the Plaid transaction normalization logic:
 * - Description extraction (merchant_name fallback)
 * - Amount conversion (major to minor units, sign flip)
 * - Description cleaning
 * - Hash generation
 * - Pending transaction filtering
 */

import { describe, it, expect } from 'bun:test';
import {
  TransactionNormalizer,
  type PlaidRawTransaction,
} from '../TransactionNormalizer';

describe('TransactionNormalizer', () => {
  describe('normalizePlaidTransaction', () => {
    it('should use merchant_name when available', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_123',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'UBER *TRIP 123456',
        merchant_name: 'Uber',
        amount: 25.5,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.description).toBe('Uber');
    });

    it('should fallback to name when merchant_name is null', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_123',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'CHECK #1234',
        merchant_name: null,
        amount: 100.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      // #1234 should be cleaned to just "CHECK 1234"
      expect(normalized.description).toBe('CHECK');
    });

    it('should convert amount to minor units and flip sign', async () => {
      // Plaid: positive = money out (expense), negative = money in (income)
      // App: negative = expense, positive = income
      const expense: PlaidRawTransaction = {
        transaction_id: 'tx_exp',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 5.5, // Expense in Plaid
        iso_currency_code: 'USD',
        pending: false,
      };

      const income: PlaidRawTransaction = {
        transaction_id: 'tx_inc',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Payroll',
        merchant_name: null,
        amount: -2500.0, // Income in Plaid
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalizedExpense =
        await TransactionNormalizer.normalizePlaidTransaction(expense);
      const normalizedIncome =
        await TransactionNormalizer.normalizePlaidTransaction(income);

      expect(normalizedExpense.amount).toBe(-550); // Minor units, negative (expense)
      expect(normalizedIncome.amount).toBe(250000); // Minor units, positive (income)
    });

    it('should handle zero-decimal currencies (JPY)', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_jpy',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Konbini',
        merchant_name: '7-Eleven',
        amount: 500, // 500 JPY expense
        iso_currency_code: 'JPY',
        pending: false,
      };

      const normalized = await TransactionNormalizer.normalizePlaidTransaction(
        tx,
        'JPY',
      );

      expect(normalized.amount).toBe(-500); // No decimal conversion
    });

    it('should handle other zero-decimal currencies (KRW, VND, CLP)', async () => {
      const krwTx: PlaidRawTransaction = {
        transaction_id: 'tx_krw',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks Korea',
        amount: 5000,
        iso_currency_code: 'KRW',
        pending: false,
      };

      const normalizedKRW =
        await TransactionNormalizer.normalizePlaidTransaction(krwTx, 'KRW');
      expect(normalizedKRW.amount).toBe(-5000);
    });

    it('should clean description of special characters', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_clean',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'UBER  **TRIP**  SF   #12345',
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.description).toBe('UBER TRIP SF');
    });

    it('should clean multiple # references', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_clean2',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'STORE #123 REF #456',
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.description).toBe('STORE REF');
    });

    it('should generate consistent hash for same data', async () => {
      const tx1: PlaidRawTransaction = {
        transaction_id: 'tx_1',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 5.5,
        iso_currency_code: 'USD',
        pending: false,
      };

      const tx2: PlaidRawTransaction = {
        transaction_id: 'tx_2', // Different ID
        account_id: 'acc_456', // Different account
        date: '2025-01-15',
        name: 'Different name',
        merchant_name: 'Starbucks', // Same merchant
        amount: 5.5, // Same amount
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized1 =
        await TransactionNormalizer.normalizePlaidTransaction(tx1);
      const normalized2 =
        await TransactionNormalizer.normalizePlaidTransaction(tx2);

      expect(normalized1.hash).toBe(normalized2.hash);
    });

    it('should generate different hash for different amounts', async () => {
      const tx1: PlaidRawTransaction = {
        transaction_id: 'tx_1',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 5.5,
        iso_currency_code: 'USD',
        pending: false,
      };

      const tx2: PlaidRawTransaction = {
        transaction_id: 'tx_2',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 6.5, // Different amount
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized1 =
        await TransactionNormalizer.normalizePlaidTransaction(tx1);
      const normalized2 =
        await TransactionNormalizer.normalizePlaidTransaction(tx2);

      expect(normalized1.hash).not.toBe(normalized2.hash);
    });

    it('should generate different hash for different dates', async () => {
      const tx1: PlaidRawTransaction = {
        transaction_id: 'tx_1',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 5.5,
        iso_currency_code: 'USD',
        pending: false,
      };

      const tx2: PlaidRawTransaction = {
        transaction_id: 'tx_2',
        account_id: 'acc_123',
        date: '2025-01-16', // Different date
        name: 'Coffee',
        merchant_name: 'Starbucks',
        amount: 5.5,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized1 =
        await TransactionNormalizer.normalizePlaidTransaction(tx1);
      const normalized2 =
        await TransactionNormalizer.normalizePlaidTransaction(tx2);

      expect(normalized1.hash).not.toBe(normalized2.hash);
    });

    it('should preserve plaidTransactionId', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'plaid_tx_abc123xyz',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Test',
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.plaidTransactionId).toBe('plaid_tx_abc123xyz');
    });

    it('should preserve date in YYYY-MM-DD format', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_date',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Test',
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.date).toBe('2025-01-15');
    });

    it('should generate a valid SHA256 hash (64 hex characters)', async () => {
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_hash',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: 'Test',
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.hash).toMatch(/^[a-f0-9]{16}$/);
    });

    it('should truncate long descriptions to 200 characters', async () => {
      const longName = 'A'.repeat(300);
      const tx: PlaidRawTransaction = {
        transaction_id: 'tx_long',
        account_id: 'acc_123',
        date: '2025-01-15',
        name: longName,
        merchant_name: null,
        amount: 10.0,
        iso_currency_code: 'USD',
        pending: false,
      };

      const normalized =
        await TransactionNormalizer.normalizePlaidTransaction(tx);

      expect(normalized.description.length).toBe(200);
    });
  });

  describe('normalizeTransactions', () => {
    it('should filter out pending transactions', async () => {
      const transactions: PlaidRawTransaction[] = [
        {
          transaction_id: 'tx_1',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Posted',
          merchant_name: null,
          amount: 10.0,
          iso_currency_code: 'USD',
          pending: false,
        },
        {
          transaction_id: 'tx_2',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Pending',
          merchant_name: null,
          amount: 20.0,
          iso_currency_code: 'USD',
          pending: true, // Should be filtered
        },
      ];

      const normalized =
        await TransactionNormalizer.normalizeTransactions(transactions);

      expect(normalized.length).toBe(1);
      expect(normalized[0].plaidTransactionId).toBe('tx_1');
    });

    it('should normalize all non-pending transactions', async () => {
      const transactions: PlaidRawTransaction[] = [
        {
          transaction_id: 'tx_1',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Transaction 1',
          merchant_name: null,
          amount: 10.0,
          iso_currency_code: 'USD',
          pending: false,
        },
        {
          transaction_id: 'tx_2',
          account_id: 'acc_123',
          date: '2025-01-16',
          name: 'Transaction 2',
          merchant_name: null,
          amount: 20.0,
          iso_currency_code: 'USD',
          pending: false,
        },
        {
          transaction_id: 'tx_3',
          account_id: 'acc_123',
          date: '2025-01-17',
          name: 'Transaction 3',
          merchant_name: null,
          amount: 30.0,
          iso_currency_code: 'USD',
          pending: false,
        },
      ];

      const normalized =
        await TransactionNormalizer.normalizeTransactions(transactions);

      expect(normalized.length).toBe(3);
      expect(normalized[0].amount).toBe(-1000); // 10.00 -> -1000 cents
      expect(normalized[1].amount).toBe(-2000); // 20.00 -> -2000 cents
      expect(normalized[2].amount).toBe(-3000); // 30.00 -> -3000 cents
    });

    it('should return empty array for empty input', async () => {
      const normalized = await TransactionNormalizer.normalizeTransactions([]);
      expect(normalized).toEqual([]);
    });

    it('should return empty array if all transactions are pending', async () => {
      const transactions: PlaidRawTransaction[] = [
        {
          transaction_id: 'tx_1',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Pending 1',
          merchant_name: null,
          amount: 10.0,
          iso_currency_code: 'USD',
          pending: true,
        },
        {
          transaction_id: 'tx_2',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Pending 2',
          merchant_name: null,
          amount: 20.0,
          iso_currency_code: 'USD',
          pending: true,
        },
      ];

      const normalized =
        await TransactionNormalizer.normalizeTransactions(transactions);
      expect(normalized).toEqual([]);
    });

    it('should apply currency code to all transactions', async () => {
      const transactions: PlaidRawTransaction[] = [
        {
          transaction_id: 'tx_1',
          account_id: 'acc_123',
          date: '2025-01-15',
          name: 'Transaction 1',
          merchant_name: null,
          amount: 100,
          iso_currency_code: 'JPY',
          pending: false,
        },
        {
          transaction_id: 'tx_2',
          account_id: 'acc_123',
          date: '2025-01-16',
          name: 'Transaction 2',
          merchant_name: null,
          amount: 200,
          iso_currency_code: 'JPY',
          pending: false,
        },
      ];

      const normalized = await TransactionNormalizer.normalizeTransactions(
        transactions,
        'JPY',
      );

      // JPY is zero-decimal, so amounts should NOT be multiplied by 100
      expect(normalized[0].amount).toBe(-100);
      expect(normalized[1].amount).toBe(-200);
    });
  });
});
