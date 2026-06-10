import { describe, it, expect } from 'vitest';
import {
  toNormalizedCSV,
  escapeCSVField,
  NormalizableTransaction,
} from './csvNormalization';

// Helper to create transactions with hash
const tx = (
  hash: string,
  date: string,
  description: string,
  amount: number,
  balance?: number,
): NormalizableTransaction => ({ hash, date, description, amount, balance });

describe('csvNormalization', () => {
  describe('toNormalizedCSV', () => {
    describe('Basic Functionality', () => {
      it('should return empty string for empty array', () => {
        expect(toNormalizedCSV([])).toBe('');
      });

      it('should return empty string for undefined/null input', () => {
        expect(toNormalizedCSV(null as any)).toBe('');
        expect(toNormalizedCSV(undefined as any)).toBe('');
      });

      it('should include header row with Hash as first column', () => {
        const transactions = [tx('abc123', '2025-09-01', 'PURCHASE', -100)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[0]).toBe('Hash,Date,Description,Amount');
      });

      it('should create one row per transaction plus header', () => {
        const transactions = [
          tx('hash1', '2025-09-01', 'FIRST', -10),
          tx('hash2', '2025-09-02', 'SECOND', -20),
          tx('hash3', '2025-09-03', 'THIRD', -30),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines).toHaveLength(4); // 1 header + 3 data rows
      });
    });

    describe('Hash Column', () => {
      it('should include hash as first column in each row', () => {
        const transactions = [tx('abc123def456', '2025-09-15', 'TEST', -50)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[0]).toBe('Hash,Date,Description,Amount');
        expect(lines[1]).toBe('abc123def456,2025-09-15,TEST,-50.00');
      });

      it('should preserve different hashes for different transactions', () => {
        const transactions = [
          tx('hash-one', '2025-09-01', 'FIRST', -10),
          tx('hash-two', '2025-09-02', 'SECOND', -20),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toContain('hash-one');
        expect(lines[2]).toContain('hash-two');
      });

      it('should trim whitespace from hash', () => {
        const transactions = [
          tx('  hash-with-spaces  ', '2025-09-01', 'TEST', -50),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toContain('hash-with-spaces,');
        expect(lines[1]).not.toContain('  hash');
      });
    });

    describe('Column Order', () => {
      it('should output columns in order: Hash, Date, Description, Amount', () => {
        const transactions = [tx('h1', '2025-09-15', 'TEST', -50)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[0]).toBe('Hash,Date,Description,Amount');
        expect(lines[1]).toBe('h1,2025-09-15,TEST,-50.00');
      });

      it('should include Balance column when any transaction has balance', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'WITH BALANCE', -100, 900),
          tx('h2', '2025-09-02', 'NO BALANCE', -50),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[0]).toBe('Hash,Date,Description,Amount,Balance');
        expect(lines[1]).toBe('h1,2025-09-01,WITH BALANCE,-100.00,900.00');
        expect(lines[2]).toBe('h2,2025-09-02,NO BALANCE,-50.00,');
      });

      it('should omit Balance column when no transactions have balance', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'PURCHASE', -100),
          tx('h2', '2025-09-02', 'DEPOSIT', 200),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).not.toContain(',Balance');
        expect(result.split('\n')[0]).toBe('Hash,Date,Description,Amount');
      });
    });

    describe('Amount Formatting', () => {
      it('should format amounts with 2 decimal places', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'EXACT', -100),
          tx('h2', '2025-09-02', 'PENNIES', -45.67),
          tx('h3', '2025-09-03', 'WHOLE', 500),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toContain('-100.00');
        expect(lines[2]).toContain('-45.67');
        expect(lines[3]).toContain('500.00');
      });

      it('should preserve negative amounts', () => {
        const transactions = [tx('h1', '2025-09-01', 'EXPENSE', -1852.45)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('-1852.45');
      });

      it('should preserve positive amounts', () => {
        const transactions = [tx('h1', '2025-09-01', 'INCOME', 3245.0)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('3245.00');
      });

      it('should handle very small amounts', () => {
        const transactions = [tx('h1', '2025-09-01', 'SMALL', -0.01)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('-0.01');
      });

      it('should handle very large amounts', () => {
        const transactions = [tx('h1', '2025-09-01', 'LARGE', 1000000.0)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('1000000.00');
      });
    });

    describe('Balance Formatting', () => {
      it('should format balance with 2 decimal places', () => {
        const transactions = [tx('h1', '2025-09-01', 'TEST', -100, 5000)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('5000.00');
      });

      it('should handle negative balances', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'OVERDRAFT', -50, -150.75),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('-150.75');
      });

      it('should handle zero balance', () => {
        const transactions = [tx('h1', '2025-09-01', 'ZERO', -100, 0)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain(',0.00');
      });

      it('should handle undefined balance as empty', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'WITH', -100, 500),
          tx('h2', '2025-09-02', 'WITHOUT', -50),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[2]).toBe('h2,2025-09-02,WITHOUT,-50.00,');
      });
    });

    describe('Description Escaping', () => {
      it('should wrap descriptions with commas in quotes', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'WHOLE FOODS MARKET, INC', -123.45),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('"WHOLE FOODS MARKET, INC"');
      });

      it('should not wrap descriptions without commas', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'SIMPLE DESCRIPTION', -50),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toBe('h1,2025-09-01,SIMPLE DESCRIPTION,-50.00');
      });

      it('should escape quotes within descriptions', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'STORE "A", PURCHASE', -50),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('"STORE ""A"", PURCHASE"');
      });

      it('should handle descriptions with multiple commas', () => {
        const transactions = [tx('h1', '2025-09-01', 'A, B, C, D', -50)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('"A, B, C, D"');
      });

      it('should handle special characters', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'CAFÉ & RESTAURANT #123', -45),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('CAFÉ & RESTAURANT #123');
      });

      it('should handle empty description', () => {
        const transactions = [tx('h1', '2025-09-01', '', -50)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toBe('h1,2025-09-01,,-50.00');
      });

      it('should trim whitespace from description', () => {
        const transactions = [tx('h1', '2025-09-01', '  PADDED TEXT  ', -50)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain(',PADDED TEXT,');
        expect(result).not.toContain('  PADDED');
      });
    });

    describe('Date Formatting', () => {
      it('should preserve ISO date format', () => {
        const transactions = [tx('h1', '2025-09-15', 'TEST', -100)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('2025-09-15');
      });

      it('should trim whitespace from date', () => {
        const transactions = [tx('h1', '  2025-09-15  ', 'TEST', -100)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toContain(',2025-09-15,');
        expect(lines[1]).not.toContain('  2025');
      });

      it('should preserve date order', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'FIRST', -10),
          tx('h2', '2025-09-15', 'MIDDLE', -20),
          tx('h3', '2025-09-30', 'LAST', -30),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines[1]).toContain('2025-09-01');
        expect(lines[2]).toContain('2025-09-15');
        expect(lines[3]).toContain('2025-09-30');
      });
    });

    describe('Real-World Scenarios', () => {
      it('should normalize a typical bank statement', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'BEGINNING BALANCE', 0, 8000),
          tx('h2', '2025-09-01', 'GEICO AUTO INSURANCE', -289.45, 7710.55),
          tx('h3', '2025-09-05', 'DEPOSIT - PAYROLL', 3245.0, 9921.21),
          tx('h4', '2025-09-15', 'MORTGAGE PAYMENT', -1852.0, 4538.52),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines).toHaveLength(5);
        expect(lines[0]).toBe('Hash,Date,Description,Amount,Balance');
        expect(lines[1]).toBe('h1,2025-09-01,BEGINNING BALANCE,0.00,8000.00');
        expect(lines[2]).toBe(
          'h2,2025-09-01,GEICO AUTO INSURANCE,-289.45,7710.55',
        );
        expect(lines[3]).toBe(
          'h3,2025-09-05,DEPOSIT - PAYROLL,3245.00,9921.21',
        );
        expect(lines[4]).toBe(
          'h4,2025-09-15,MORTGAGE PAYMENT,-1852.00,4538.52',
        );
      });

      it('should handle credit card statement format (no balance)', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'STARBUCKS #12345', -5.5),
          tx('h2', '2025-09-02', 'AMAZON.COM*123456', -89.99),
          tx('h3', '2025-09-03', 'PAYMENT THANK YOU', 500.0),
        ];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines).toHaveLength(4);
        expect(lines[0]).toBe('Hash,Date,Description,Amount');
        expect(lines[1]).toBe('h1,2025-09-01,STARBUCKS #12345,-5.50');
        expect(lines[2]).toBe('h2,2025-09-02,AMAZON.COM*123456,-89.99');
        expect(lines[3]).toBe('h3,2025-09-03,PAYMENT THANK YOU,500.00');
      });

      it('should handle descriptions with commas from various merchants', () => {
        const transactions = [
          tx('h1', '2025-09-01', 'AMAZON.COM, LLC', -50.0),
          tx('h2', '2025-09-02', 'WHOLE FOODS MARKET, INC', -123.45),
          tx('h3', '2025-09-03', 'TARGET, CITY, ST', -89.0),
        ];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('"AMAZON.COM, LLC"');
        expect(result).toContain('"WHOLE FOODS MARKET, INC"');
        expect(result).toContain('"TARGET, CITY, ST"');
      });

      it('should produce CSV that can be parsed correctly', () => {
        const originalTransactions = [
          tx('hash1', '2025-09-01', 'STORE, INC', -45.67, 1000.0),
          tx('hash2', '2025-09-02', 'SIMPLE', 100.0, 1100.0),
        ];

        const csv = toNormalizedCSV(originalTransactions);
        const lines = csv.split('\n');

        // Verify header
        expect(lines[0]).toBe('Hash,Date,Description,Amount,Balance');

        // Verify first row (with comma in description)
        expect(lines[1]).toBe('hash1,2025-09-01,"STORE, INC",-45.67,1000.00');

        // Verify second row (simple description)
        expect(lines[2]).toBe('hash2,2025-09-02,SIMPLE,100.00,1100.00');
      });
    });

    describe('Edge Cases', () => {
      it('should handle single transaction', () => {
        const transactions = [tx('h1', '2025-09-01', 'ONLY ONE', -50)];

        const result = toNormalizedCSV(transactions);
        const lines = result.split('\n');

        expect(lines).toHaveLength(2);
      });

      it('should handle transactions with only zero balance', () => {
        const transactions = [tx('h1', '2025-09-01', 'TEST', -50, 0)];

        const result = toNormalizedCSV(transactions);

        // Balance of 0 should still include the Balance column
        expect(result).toContain('Balance');
        expect(result).toContain(',0.00');
      });

      it('should handle amount rounding correctly', () => {
        const transactions = [tx('h1', '2025-09-01', 'ROUNDING', -10.005)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain('-10.01'); // Should round up
      });

      it('should handle very long descriptions', () => {
        const longDesc = 'A'.repeat(200);
        const transactions = [tx('h1', '2025-09-01', longDesc, -50)];

        const result = toNormalizedCSV(transactions);

        expect(result).toContain(longDesc);
      });
    });
  });

  describe('escapeCSVField', () => {
    it('should return value unchanged if no special characters', () => {
      expect(escapeCSVField('SIMPLE TEXT')).toBe('SIMPLE TEXT');
    });

    it('should wrap value with commas in quotes', () => {
      expect(escapeCSVField('A, B')).toBe('"A, B"');
    });

    it('should wrap value with quotes in quotes and escape them', () => {
      expect(escapeCSVField('Said "hello"')).toBe('"Said ""hello"""');
    });

    it('should wrap value with newlines in quotes', () => {
      expect(escapeCSVField('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
    });

    it('should handle multiple special characters', () => {
      expect(escapeCSVField('"A, B"\nC')).toBe('"""A, B""\nC"');
    });

    it('should handle empty string', () => {
      expect(escapeCSVField('')).toBe('');
    });
  });
});
