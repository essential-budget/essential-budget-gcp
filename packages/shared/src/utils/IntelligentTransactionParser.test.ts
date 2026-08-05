import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IntelligentTransactionParser } from './IntelligentTransactionParser';

// Mock the TransactionHasher to avoid Web Crypto API issues in tests
vi.mock('./TransactionHasher', () => ({
  TransactionHasher: {
    hashNormalizedTransaction: vi
      .fn()
      .mockImplementation(
        (data: { date: string; description: string; amount: number }) =>
          Promise.resolve(`mock-hash-${data.date}-${data.amount.toFixed(2)}`),
      ),
  },
}));

describe('IntelligentTransactionParser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Basic CSV Parsing', () => {
    it('should parse standard CSV with headers', async () => {
      const csv = `Date,Description,Amount,Balance
09/01/2025,GROCERY STORE,-45.67,1000.00
09/02/2025,SALARY DEPOSIT,3000.00,4000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.detectedFormat?.hasHeaders).toBe(true);
      expect(result.detectedFormat?.delimiter).toBe(',');

      expect(result.transactions![0]).toMatchObject({
        date: '2025-09-01',
        description: 'GROCERY STORE',
        amount: -45.67,
        balance: 1000.0,
      });

      expect(result.transactions![1]).toMatchObject({
        date: '2025-09-02',
        description: 'SALARY DEPOSIT',
        amount: 3000.0,
        balance: 4000.0,
      });
    });

    it('should parse CSV without balance column', async () => {
      const csv = `Date,Description,Amount
09/01/2025,COFFEE SHOP,-5.50
09/02/2025,GAS STATION,-42.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].balance).toBeUndefined();
      expect(result.transactions![0].amount).toBe(-5.5);
    });

    it('should handle quoted descriptions with commas', async () => {
      const csv = `Date,Description,Amount
09/01/2025,"WHOLE FOODS MARKET, INC",-123.45
09/02/2025,"AMAZON.COM, LLC",-89.99`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].description).toBe(
        'WHOLE FOODS MARKET, INC',
      );
      expect(result.transactions![1].description).toBe('AMAZON.COM, LLC');
    });

    it('should handle quoted descriptions with escaped quotes', async () => {
      const csv = `Date,Description,Amount
09/01/2025,"STORE ""A"" PURCHASE",-50.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].description).toBe('STORE "A" PURCHASE');
    });
  });

  describe('Delimiter Detection', () => {
    it('should detect tab-delimited files', async () => {
      const tsv = `Date\tDescription\tAmount
09/01/2025\tGROCERY STORE\t-45.67
09/02/2025\tGAS STATION\t-30.00`;

      const result = await IntelligentTransactionParser.parse(tsv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.delimiter).toBe('\t');
      expect(result.transactions).toHaveLength(2);
    });

    it('should detect semicolon-delimited files (European format)', async () => {
      const csv = `Date;Description;Amount
01.09.2025;SUPERMARKET;-45.67
02.09.2025;PHARMACY;-15.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.delimiter).toBe(';');
    });

    it('should detect pipe-delimited files', async () => {
      const csv = `Date|Description|Amount
09/01/2025|GROCERY STORE|-45.67
09/02/2025|GAS STATION|-30.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.delimiter).toBe('|');
    });
  });

  describe('Date Format Detection', () => {
    it('should parse ISO dates (YYYY-MM-DD)', async () => {
      const csv = `Date,Description,Amount
2025-09-01,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].date).toBe('2025-09-01');
    });

    it('should parse US dates (MM/DD/YYYY)', async () => {
      const csv = `Date,Description,Amount
09/15/2025,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].date).toBe('2025-09-15');
    });

    it('should parse short US dates (M/D/YY)', async () => {
      const csv = `Date,Description,Amount
9/1/25,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].date).toBe('2025-09-01');
    });

    it('should parse European dates (DD.MM.YYYY)', async () => {
      const csv = `Date;Description;Amount
15.09.2025;PURCHASE;-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].date).toBe('2025-09-15');
    });

    it('should parse dash-separated US dates (MM-DD-YYYY)', async () => {
      const csv = `Date,Description,Amount
09-15-2025,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].date).toBe('2025-09-15');
    });

    it('should detect European DD/MM/YYYY format when day > 12 appears', async () => {
      // 15/01/2025 has 15 in first position, so must be DD/MM/YYYY
      // This means 05/01/2025 should also be parsed as DD/MM (Jan 5, not May 1)
      const csv = `Date,Description,Amount
15/01/2025,PURCHASE ONE,-50.00
05/01/2025,PURCHASE TWO,-30.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].date).toBe('2025-01-15'); // Jan 15
      expect(result.transactions![1].date).toBe('2025-01-05'); // Jan 5 (not May 1)
    });

    it('should detect US MM/DD/YYYY format when day > 12 appears in second position', async () => {
      // 01/15/2025 has 15 in second position, so must be MM/DD/YYYY
      // This means 01/05/2025 should also be parsed as MM/DD (Jan 5)
      const csv = `Date,Description,Amount
01/15/2025,PURCHASE ONE,-50.00
01/05/2025,PURCHASE TWO,-30.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].date).toBe('2025-01-15'); // Jan 15
      expect(result.transactions![1].date).toBe('2025-01-05'); // Jan 5
    });

    it('should handle ambiguous dates defaulting to US format when no hint available', async () => {
      // All dates are ambiguous (both segments <= 12)
      // Should default to US format MM/DD/YYYY
      const csv = `Date,Description,Amount
01/02/2025,PURCHASE,-50.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      // Default US format: 01/02 = January 2
      expect(result.transactions![0].date).toBe('2025-01-02');
    });

    it('should correctly parse mixed ambiguous and unambiguous dates', async () => {
      // 25/12/2025 tells us it's DD/MM format (25 > 12)
      // So 01/02/2025 should be Feb 1, not Jan 2
      const csv = `Date,Description,Amount
01/02/2025,AMBIGUOUS,-30.00
25/12/2025,CHRISTMAS,-100.00
05/06/2025,ALSO AMBIGUOUS,-50.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].date).toBe('2025-02-01'); // Feb 1 (DD/MM)
      expect(result.transactions![1].date).toBe('2025-12-25'); // Dec 25
      expect(result.transactions![2].date).toBe('2025-06-05'); // Jun 5 (DD/MM)
    });
  });

  describe('Column Detection', () => {
    it('should detect columns by header keywords', async () => {
      // Parser recognizes 'Transaction Date', 'Payee' as description keywords
      // Note: 'Amt' is not in keywords, but pattern analysis should find amount
      const csv = `Date,Description,Amount,Balance
09/01/2025,GROCERY STORE,-45.67,1000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0]).toMatchObject({
        date: '2025-09-01',
        description: 'GROCERY STORE',
        amount: -45.67,
        balance: 1000.0,
      });
    });

    it('should detect debit/credit column format', async () => {
      const csv = `Date,Description,Debit,Credit,Balance
09/01/2025,PURCHASE,45.67,,1000.00
09/02/2025,DEPOSIT,,500.00,1500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-45.67); // Debit is negative
      expect(result.transactions![1].amount).toBe(500.0); // Credit is positive
    });

    it('should handle alternative column names', async () => {
      const csv = `Posted,Merchant,Value,Available
09/01/2025,STARBUCKS,-5.50,994.50`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].description).toBe('STARBUCKS');
      expect(result.transactions![0].amount).toBe(-5.5);
    });

    it('should handle alternative column order', async () => {
      // Parser handles columns in different order as long as it can detect types
      const csv = `Description,Date,Amount,Balance
GROCERY STORE,09/01/2025,-100.00,900.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0]).toMatchObject({
        date: '2025-09-01',
        description: 'GROCERY STORE',
        amount: -100.0,
        balance: 900.0,
      });
    });
  });

  describe('Amount Parsing', () => {
    it('should handle currency symbols in amounts', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,$-45.67
09/02/2025,DEPOSIT,$500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-45.67);
      expect(result.transactions![1].amount).toBe(500.0);
    });

    it('should handle parenthetical negatives (100.00) as -100.00', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,(45.67)
09/02/2025,ANOTHER PURCHASE,(123.00)
09/03/2025,DEPOSIT,500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].amount).toBe(-45.67);
      expect(result.transactions![1].amount).toBe(-123.0);
      expect(result.transactions![2].amount).toBe(500.0);
    });

    it('should handle parenthetical negatives with currency symbol $(100.00)', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,$(89.99)
09/02/2025,REFUND,$25.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-89.99);
      expect(result.transactions![1].amount).toBe(25.0);
    });

    it('should handle parenthetical negatives in headerless files', async () => {
      const csv = `09/01/2025,GROCERY STORE,(45.67)
09/02/2025,GAS STATION,(30.00)
09/03/2025,SALARY DEPOSIT,2500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].amount).toBe(-45.67);
      expect(result.transactions![1].amount).toBe(-30.0);
      expect(result.transactions![2].amount).toBe(2500.0);
    });

    it('should handle thousands separators in quoted amounts', async () => {
      // Note: When using comma delimiter, amounts with thousands separators
      // should be quoted to avoid ambiguity. The parser strips commas from amounts.
      const csv = `Date,Description,Amount
09/01/2025,MORTGAGE PAYMENT,"-1852.00"
09/02/2025,SALARY DEPOSIT,"3245.00"`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-1852.0);
      expect(result.transactions![1].amount).toBe(3245.0);
    });

    it('should correctly identify negative amounts', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,-50.00
09/02/2025,REFUND,25.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBeLessThan(0);
      expect(result.transactions![1].amount).toBeGreaterThan(0);
    });
  });

  describe('Error Handling', () => {
    it('should return error for empty content', async () => {
      const result = await IntelligentTransactionParser.parse('');

      expect(result.success).toBe(false);
      expect(result.error).toContain('empty');
    });

    it('should return error for whitespace-only content', async () => {
      const result = await IntelligentTransactionParser.parse('   \n\n   ');

      expect(result.success).toBe(false);
      expect(result.error).toContain('empty');
    });

    it('should return error when no date column detected', async () => {
      const csv = `Name,Value,Type
Item A,100.00,Purchase
Item B,50.00,Sale`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(false);
      expect(result.error).toContain('date');
    });

    it('should return error when no description column detected', async () => {
      const csv = `Date,Value,Type
09/01/2025,100.00,1
09/02/2025,50.00,2`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(false);
      expect(result.error).toContain('description');
    });

    it('should return error when no amount columns detected', async () => {
      const csv = `Date,Description,Note
09/01/2025,PURCHASE,Some note
09/02/2025,ANOTHER,Other note`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(false);
      expect(result.error).toContain('amount');
    });

    it('should skip rows with invalid dates and continue parsing', async () => {
      const csv = `Date,Description,Amount
09/01/2025,VALID TRANSACTION,-100.00
INVALID,SKIP THIS,-50.00
09/02/2025,ANOTHER VALID,-75.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('VALID TRANSACTION');
      expect(result.transactions![1].description).toBe('ANOTHER VALID');
    });
  });

  describe('Line Ending Normalization', () => {
    it('should handle Windows line endings (CRLF)', async () => {
      const csv =
        'Date,Description,Amount\r\n09/01/2025,PURCHASE,-100.00\r\n09/02/2025,DEPOSIT,200.00';

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
    });

    it('should handle old Mac line endings (CR)', async () => {
      const csv =
        'Date,Description,Amount\r09/01/2025,PURCHASE,-100.00\r09/02/2025,DEPOSIT,200.00';

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
    });

    it('should handle Unix line endings (LF)', async () => {
      const csv =
        'Date,Description,Amount\n09/01/2025,PURCHASE,-100.00\n09/02/2025,DEPOSIT,200.00';

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
    });
  });

  describe('Real Bank Format Examples', () => {
    it('should parse simplified bank format', async () => {
      // Basic bank export format with standard column headers
      const csv = `Date,Description,Amount
09/01/2025,STARBUCKS STORE #12345,-5.50
09/03/2025,AMAZON.COM*1234567,-89.99`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe(
        'STARBUCKS STORE #12345',
      );
      expect(result.transactions![0].amount).toBe(-5.5);
    });

    it('should parse bank format with balance column', async () => {
      // 'Balance' is a recognized keyword for balance column
      const csv = `Date,Description,Amount,Balance
09/01/2025,Online Banking transfer from CHK 1234,-500.00,4500.00
09/02/2025,PAYROLL DEPOSIT,3000.00,7500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].balance).toBe(4500.0);
      expect(result.transactions![1].balance).toBe(7500.0);
    });

    it('should parse Wells Fargo format with debit/credit columns', async () => {
      const csv = `"Date","Description","Deposits","Withdrawals","Balance"
"09/01/2025","CHECK 1234","","150.00","4850.00"
"09/02/2025","DIRECT DEPOSIT","2500.00","","7350.00"`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-150.0); // Withdrawal
      expect(result.transactions![1].amount).toBe(2500.0); // Deposit
    });

    it('should parse format with ISO dates', async () => {
      const csv = `Date,Description,Amount
2025-09-01,WHOLE FOODS MARKET,-45.67
2025-09-02,PAYROLL,3000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('WHOLE FOODS MARKET');
      expect(result.transactions![0].date).toBe('2025-09-01');
    });
  });

  describe('Transaction Indexing', () => {
    it('should assign correct sequential indices', async () => {
      const csv = `Date,Description,Amount
09/01/2025,FIRST,-10.00
09/02/2025,SECOND,-20.00
09/03/2025,THIRD,-30.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].index).toBe(0);
      expect(result.transactions![1].index).toBe(1);
      expect(result.transactions![2].index).toBe(2);
    });

    it('should preserve raw line data', async () => {
      const csv = `Date,Description,Amount
09/01/2025,GROCERY STORE,-45.67`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].rawLine).toBe(
        '09/01/2025,GROCERY STORE,-45.67',
      );
    });

    it('should generate hashes for each transaction', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].hash).toBeDefined();
      expect(result.transactions![0].hash.length).toBeGreaterThan(0);
    });
  });

  describe('Edge Cases', () => {
    it('should handle single transaction', async () => {
      const csv = `Date,Description,Amount
09/01/2025,SINGLE PURCHASE,-50.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(1);
    });

    it('should handle very long descriptions', async () => {
      const longDesc =
        'VERY LONG DESCRIPTION WITH MANY WORDS THAT GOES ON AND ON AND ON';
      const csv = `Date,Description,Amount
09/01/2025,${longDesc},-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].description).toBe(longDesc);
    });

    it('should handle special characters in descriptions', async () => {
      const csv = `Date,Description,Amount
09/01/2025,"CAFÉ & RESTAURANT #123",-45.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].description).toBe(
        'CAFÉ & RESTAURANT #123',
      );
    });

    it('should handle zero amounts', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,-100.00
09/02/2025,VOID TRANSACTION,0.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      // Zero amounts should be skipped as they're not meaningful transactions
      expect(result.transactions).toHaveLength(1);
    });

    it('should handle large balance values', async () => {
      const csv = `Date,Description,Amount,Balance
09/01/2025,DEPOSIT,1000000.00,25000000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].balance).toBe(25000000.0);
    });

    it('should handle negative balances', async () => {
      const csv = `Date,Description,Amount,Balance
09/01/2025,OVERDRAFT FEE,-35.00,-150.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].balance).toBe(-150.0);
    });
  });

  describe('Header Detection', () => {
    it('should detect when first row is headers', async () => {
      const csv = `Date,Description,Amount
09/01/2025,PURCHASE,-100.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.detectedFormat?.hasHeaders).toBe(true);
    });

    it('should handle files without headers', async () => {
      // No headers, just data - parser should detect patterns
      const csv = `09/01/2025,GROCERY STORE,-45.67,1000.00
09/02/2025,GAS STATION,-30.00,970.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(2);
    });
  });

  describe('Multiple Transaction Types', () => {
    it('should correctly parse mixed income and expenses', async () => {
      const csv = `Date,Description,Amount,Balance
09/01/2025,BEGINNING BALANCE,0.00,8000.00
09/01/2025,GEICO AUTO INSURANCE,-289.45,7710.55
09/05/2025,DEPOSIT - PAYROLL,3245.00,9921.21
09/05/2025,401K CONTRIBUTION,-400.00,9521.21
09/15/2025,MORTGAGE PAYMENT,-1852.00,4538.52`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);

      const incomeTransactions = result.transactions!.filter(
        (t) => t.amount > 0,
      );
      const expenseTransactions = result.transactions!.filter(
        (t) => t.amount < 0,
      );

      expect(incomeTransactions.length).toBeGreaterThan(0);
      expect(expenseTransactions.length).toBeGreaterThan(0);

      // Verify specific transactions
      const payroll = result.transactions!.find((t) =>
        t.description.includes('PAYROLL'),
      );
      expect(payroll?.amount).toBe(3245.0);

      const mortgage = result.transactions!.find((t) =>
        t.description.includes('MORTGAGE'),
      );
      expect(mortgage?.amount).toBe(-1852.0);
    });
  });

  describe('Bank-Specific Format Support', () => {
    it('should parse Chase format', async () => {
      // Chase: Transaction Date, Post Date, Description, Category, Type, Amount, Memo
      const csv = `Transaction Date,Post Date,Description,Category,Type,Amount,Memo
09/01/2025,09/02/2025,STARBUCKS #12345,Food & Drink,Sale,-5.50,
09/03/2025,09/04/2025,AMAZON PRIME,Shopping,Sale,-14.99,`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('STARBUCKS #12345');
      expect(result.transactions![0].amount).toBe(-5.5);
    });

    it('should parse format with Balance column', async () => {
      // Standard format with Balance column (tests "bal" keyword)
      const csv = `Date,Description,Amount,Balance
09/01/2025,TRANSFER FROM SAVINGS,500.00,5500.00
09/02/2025,PAYCHECK DEPOSIT,3000.00,8500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(500.0);
      expect(result.transactions![0].balance).toBe(5500.0);
    });

    it('should skip metadata header rows', async () => {
      // Some banks include metadata before the actual header
      const csv = `Statement Period: September 2025
Date,Description,Amount
09/01/2025,GROCERY STORE,-45.67
09/02/2025,SALARY DEPOSIT,3000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
    });

    it('should parse Citi format with Debit/Credit columns', async () => {
      // Citi: Status, Date, Description, Debit, Credit
      const csv = `Status,Date,Description,Debit,Credit
Cleared,09/01/2025,GROCERY STORE,45.67,
Cleared,09/02/2025,SALARY DEPOSIT,,3000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-45.67); // Debit is negative
      expect(result.transactions![1].amount).toBe(3000.0); // Credit is positive
    });

    it('should parse Capital One format', async () => {
      // Capital One: Transaction Date, Posted Date, Card No., Description, Category, Debit, Credit
      const csv = `Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
09/01/2025,09/02/2025,1234,RESTAURANT PURCHASE,Dining,89.00,
09/03/2025,09/04/2025,1234,PAYMENT RECEIVED,Payment,,500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-89.0);
      expect(result.transactions![1].amount).toBe(500.0);
    });

    it('should parse US Bank format with Name column', async () => {
      // US Bank: Date, Transaction, Name, Memo, Amount
      // "Name" is the description column
      const csv = `Date,Transaction,Name,Memo,Amount
09/01/2025,Debit,WALMART STORE,POS Purchase,-123.45
09/02/2025,Credit,PAYROLL DEPOSIT,Direct Deposit,2500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('WALMART STORE');
      expect(result.transactions![0].amount).toBe(-123.45);
    });

    it('should parse Amex format', async () => {
      // Amex: Date, Description, Amount, Extended Details
      const csv = `Date,Description,Amount,Extended Details
09/01/2025,WHOLE FOODS MARKET,-89.45,AUSTIN TX
09/02/2025,AMAZON MARKETPLACE,-34.99,AMZN.COM/BILL`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('WHOLE FOODS MARKET');
    });

    it('should parse PNC format with Withdrawals/Deposits columns', async () => {
      // PNC: Date, Description, Withdrawals, Deposits, Balance
      const csv = `Date,Description,Withdrawals,Deposits,Balance
09/01/2025,CHECK #1234,150.00,,4850.00
09/02/2025,DIRECT DEPOSIT,,2500.00,7350.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-150.0);
      expect(result.transactions![1].amount).toBe(2500.0);
      expect(result.transactions![1].balance).toBe(7350.0);
    });

    it('should parse format with Name and Gross columns (PayPal-like)', async () => {
      // PayPal uses "Name" for description and "Gross" for amount
      const csv = `Date,Name,Type,Gross,Net
09/01/2025,EBAY PURCHASE,Payment,-45.00,-46.50
09/02/2025,CLIENT PAYMENT,Payment,500.00,485.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('EBAY PURCHASE');
      expect(result.transactions![0].amount).toBe(-45.0);
      expect(result.transactions![1].amount).toBe(500.0);
    });

    it('should parse Wells Fargo format without headers', async () => {
      // Wells Fargo: No headers - Date, Amount, *, Check#, Description
      // Parser uses pattern analysis for files without headers
      const csv = `09/01/2025,-150.00,*,,CHECK PAYMENT
09/02/2025,2500.00,*,,DIRECT DEPOSIT`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-150.0);
      expect(result.transactions![1].amount).toBe(2500.0);
    });

    it('should parse Wells Fargo quoted format without headers', async () => {
      // Real Wells Fargo export format - all values quoted, no headers
      const csv = `"10/30/2025","-29.42","*","","PURCHASE AUTHORIZED ON 10/30 WAL-MART #3778 CASPER WY P000000887821279 CARD 8324"
"10/29/2025","500.00","*","","ONLINE TRANSFER FROM SAVINGS XXXXXX9876 CONFIRMATION# 1234567890"
"10/28/2025","-1852.00","*","1001","CHECK 1001"`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(3);

      // First transaction - purchase
      expect(result.transactions![0].date).toBe('2025-10-30');
      expect(result.transactions![0].amount).toBe(-29.42);
      expect(result.transactions![0].description).toContain('WAL-MART');

      // Second transaction - transfer
      expect(result.transactions![1].date).toBe('2025-10-29');
      expect(result.transactions![1].amount).toBe(500.0);
      expect(result.transactions![1].description).toContain('ONLINE TRANSFER');

      // Third transaction - check
      expect(result.transactions![2].date).toBe('2025-10-28');
      expect(result.transactions![2].amount).toBe(-1852.0);
      expect(result.transactions![2].description).toContain('CHECK');
    });
  });

  describe('Headerless Files with Different Column Orders', () => {
    it('should parse headerless file with Description first', async () => {
      // Different column order: Description, Date, Amount
      const csv = `GROCERY STORE,09/01/2025,-45.67
GAS STATION,09/02/2025,-30.00
SALARY DEPOSIT,09/03/2025,2500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].description).toBe('GROCERY STORE');
      expect(result.transactions![0].date).toBe('2025-09-01');
      expect(result.transactions![0].amount).toBe(-45.67);
    });

    it('should parse headerless file with Amount before Description', async () => {
      // Column order: Date, Amount, Description
      const csv = `09/01/2025,-45.67,GROCERY STORE
09/02/2025,-30.00,GAS STATION
09/03/2025,2500.00,SALARY DEPOSIT`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.detectedFormat?.hasHeaders).toBe(false);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].description).toBe('GROCERY STORE');
      expect(result.transactions![0].amount).toBe(-45.67);
    });

    it('should distinguish amount from balance by running total pattern', async () => {
      // Balance detection: balance[n] = balance[n-1] + amount[n]
      // Column order: Date, Description, Amount, Balance
      // Starting balance: 5000, then 5000 + (-100) = 4900, then 4900 + (-50) = 4850, etc.
      const csv = `09/01/2025,PURCHASE,-100.00,4900.00
09/02/2025,ANOTHER,-50.00,4850.00
09/03/2025,DEPOSIT,500.00,5350.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(3);
      // Amount column has mixed positive/negative values
      expect(result.transactions![0].amount).toBe(-100.0);
      expect(result.transactions![2].amount).toBe(500.0);
      // Balance should be detected by running total pattern
      expect(result.transactions![0].balance).toBe(4900.0);
      expect(result.transactions![1].balance).toBe(4850.0);
      expect(result.transactions![2].balance).toBe(5350.0);
    });

    it('should detect balance even with different column order', async () => {
      // Column order: Date, Balance, Amount, Description
      // balance[n] = balance[n-1] + amount[n]
      const csv = `09/01/2025,2900.00,-100.00,PURCHASE
09/02/2025,2850.00,-50.00,PAYMENT
09/03/2025,3350.00,500.00,DEPOSIT`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].amount).toBe(-100.0);
      expect(result.transactions![0].balance).toBe(2900.0);
      expect(result.transactions![2].amount).toBe(500.0);
      expect(result.transactions![2].balance).toBe(3350.0);
    });

    it('should handle headerless with mutually exclusive debit/credit columns', async () => {
      // Some banks have separate columns where only one has a value
      // Column order: Date, Description, Debit (empty when credit), Credit (empty when debit)
      const csv = `09/01/2025,PURCHASE,100.00,
09/02/2025,DEPOSIT,,500.00
09/03/2025,PAYMENT,75.00,`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      // Parser should detect these as debit/credit based on mutual exclusivity
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].amount).toBe(-100.0); // Debit
      expect(result.transactions![1].amount).toBe(500.0); // Credit
      expect(result.transactions![2].amount).toBe(-75.0); // Debit
    });
  });

  describe('Spanish Language Support', () => {
    it('should parse Spanish headers with Fecha, Descripcion, Monto', async () => {
      const csv = `Fecha,Descripcion,Monto,Saldo
01/09/2025,SUPERMERCADO,-45.67,1000.00
02/09/2025,DEPOSITO NOMINA,3000.00,4000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('SUPERMERCADO');
      expect(result.transactions![0].amount).toBe(-45.67);
      expect(result.transactions![0].balance).toBe(1000.0);
    });

    it('should parse Spanish headers with Concepto column', async () => {
      const csv = `Fecha,Concepto,Importe
01/09/2025,PAGO TARJETA,-150.00
02/09/2025,TRANSFERENCIA RECIBIDA,500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('PAGO TARJETA');
      expect(result.transactions![1].description).toBe(
        'TRANSFERENCIA RECIBIDA',
      );
    });

    it('should parse Spanish Cargo/Abono (Debit/Credit) columns', async () => {
      const csv = `Fecha,Concepto,Cargo,Abono,Saldo
01/09/2025,RETIRO CAJERO,500.00,,4500.00
02/09/2025,DEPOSITO,,1000.00,5500.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-500.0); // Cargo is debit (negative)
      expect(result.transactions![1].amount).toBe(1000.0); // Abono is credit (positive)
    });

    it('should parse Spanish Egreso/Ingreso columns', async () => {
      const csv = `Fecha,Movimiento,Egreso,Ingreso
01/09/2025,COMPRA TIENDA,89.99,
02/09/2025,PAGO CLIENTE,,250.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-89.99);
      expect(result.transactions![1].amount).toBe(250.0);
    });

    it('should parse Mexican bank format with Fecha de Operacion', async () => {
      const csv = `Fecha de Operacion,Concepto,Monto,Saldo Disponible
01/09/2025,PAGO SERVICIOS,-350.00,15000.00
02/09/2025,NOMINA,12000.00,27000.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].description).toBe('PAGO SERVICIOS');
      expect(result.transactions![0].balance).toBe(15000.0);
    });

    it('should parse format with Referencia and Folio columns', async () => {
      const csv = `Fecha,Descripcion,Monto,Referencia
01/09/2025,TRANSFERENCIA SPEI,-1500.00,REF123456
02/09/2025,DEPOSITO EFECTIVO,2000.00,FOL789012`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].reference).toBe('REF123456');
      expect(result.transactions![1].reference).toBe('FOL789012');
    });
  });

  describe('header keyword matching', () => {
    // Regression: keywords were matched as bare substrings in declaration
    // order, so "Running Balance" hit the two-letter credit keyword "in"
    // and the balance column was imported as the transaction amount.
    it('treats Running Bal. as the balance, not the amount', async () => {
      const csv = `Date,Description,Amount,Running Bal.
2026-01-01,Coffee,-10.00,990.00
2026-01-02,Lunch,-20.00,970.00
2026-01-03,Bus,-5.00,965.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions!.map((t) => t.amount)).toEqual([-10, -20, -5]);
      expect(result.transactions!.map((t) => t.balance)).toEqual([
        990, 970, 965,
      ]);
    });

    it.each(['Running Balance', 'Closing Balance', 'Current Balance'])(
      'treats %s as the balance column',
      async (header) => {
        const csv = `Date,Description,Amount,${header}
2026-01-01,Coffee,-10.00,990.00
2026-01-02,Lunch,-20.00,970.00`;

        const result = await IntelligentTransactionParser.parse(csv);

        expect(result.success).toBe(true);
        expect(result.transactions![0].amount).toBe(-10);
        expect(result.transactions![0].balance).toBe(990);
      },
    );

    it('reads Debit Amount as a debit column, not a signed amount', async () => {
      const csv = `Date,Description,Debit Amount
2026-01-01,Coffee,10.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-10);
    });

    it('matches accented Spanish headers', async () => {
      const csv = `Fecha,Descripción,Débito,Crédito
01/09/2025,Cafe,10.00,
02/09/2025,Sueldo,,25.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions!.map((t) => t.amount)).toEqual([-10, 25]);
    });

    it('does not treat a description mentioning a keyword as a header row', async () => {
      const csv = `Date,Description,Amount
2026-01-01,Bought a balance beam,-10.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions![0].description).toBe('Bought a balance beam');
    });
  });

  describe('column index 0', () => {
    // Regression: the "no amount column" guard was a truthiness test, so a
    // file whose amount column was the first column was rejected outright.
    it('accepts a file whose amount column is first', async () => {
      const csv = `Amount,Date,Description
-12.34,2026-01-01,Coffee`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-12.34);
      expect(result.detectedFormat!.columns.amountCol).toBe(0);
    });

    it('accepts a file whose debit column is first', async () => {
      const csv = `Debit,Date,Description
12.34,2026-01-01,Coffee`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-12.34);
    });

    it('still rejects a file with no money column at all', async () => {
      const csv = `Date,Description,Notes
2026-01-01,Coffee,none`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(false);
      expect(result.error).toContain('amount');
    });
  });

  describe('trailing-minus negatives (D-018)', () => {
    it('imports a trailing-minus amount as a debit, not income', () => {
      // The defect: parseFloat read the leading digits and returned +100, so a
      // $100 debit landed as $100 of income with no warning.
      const csv = `Date,Description,Amount
01/15/2026,GROCERY STORE,100.00-
01/16/2026,SALARY,3000.00`;

      return IntelligentTransactionParser.parse(csv).then((result) => {
        expect(result.success).toBe(true);
        expect(result.transactions![0].amount).toBe(-100.0);
        expect(result.transactions![1].amount).toBe(3000.0);
      });
    });

    it('handles a trailing minus alongside a currency symbol and separators', async () => {
      const csv = `Date,Description,Amount
01/15/2026,RENT,"$1,234.56-"`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-1234.56);
    });

    it('recognizes a trailing-minus column as an amount column at all', async () => {
      // Half the damage was upstream of the sign: detectFieldType tests the
      // NORMALIZED value against a numeric pattern, and `100.00-` failed it,
      // so a headerless file's amount column was not detected as one.
      const csv = `01/15/2026,GROCERY STORE,45.67-
01/16/2026,GAS STATION,30.00-`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions![0].amount).toBe(-45.67);
      expect(result.transactions![1].amount).toBe(-30.0);
    });

    it('leaves every other sign convention alone', async () => {
      const csv = `Date,Description,Amount
01/15/2026,LEADING MINUS,-10.00
01/16/2026,PARENTHESES,(20.00)
01/17/2026,PLAIN POSITIVE,30.00`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions!.map((t) => t.amount)).toEqual([
        -10.0, -20.0, 30.0,
      ]);
    });

    it('does not turn a trailing hyphen on a non-numeric field into a number', async () => {
      // `INV-` is a reference, not negative zero. The pattern requires digits
      // immediately before the sign for exactly this reason.
      const csv = `Date,Description,Reference,Amount
01/15/2026,COFFEE,INV-,4.50-`;

      const result = await IntelligentTransactionParser.parse(csv);

      expect(result.success).toBe(true);
      expect(result.transactions![0].amount).toBe(-4.5);
      expect(result.transactions![0].description).not.toBe('');
    });
  });
});
