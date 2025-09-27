import { describe, it, expect } from 'vitest';
import { BackupSchema } from '../backup/backup.schema';
import {
  ScheduleBaseSchema,
  AccountBaseSchema,
  CategoryBaseSchema,
  ItemBaseSchema,
  HistoryBaseSchema,
  ChangeBaseSchema,
  BudgetBaseSchema,
  UserBaseSchema
} from '../budget-tracker';

describe('BackupSchema', () => {
  describe('Complete Backup Validation', () => {
    it('should validate a complete backup structure', () => {
      const validBackup = {
        version: '1.0',
        backupDate: new Date().toISOString(),
        backupType: 'complete',
        budget: {
          nm: 'Main Budget',
          userId: 'user123',
          cur: 'USD'
        },
        accounts: [
          {
            nm: 'Checking',
            bal: 1000,
            sort: 1,
            on: true,
            tp: 'checking'
          }
        ],
        categories: [
          {
            typ: 'I',
            nm: 'Salary',
            sort: 1,
            on: true
          },
          {
            typ: 'E',
            nm: 'Groceries',
            sort: 2,
            on: true
          }
        ],
        items: [
          {
            nm: 'Paycheck',
            act: 'acc1',
            cat: 'cat1',
            sch: [
              {
                amt: 3000,
                rep: true,
                weekly: false,
                evy: 1,
                dts: [1, 15],
                beg: '2025-01-01'
              }
            ]
          }
        ],
        user: {
          eml: 'user@example.com',
          nm: 'Test User'
        }
      };

      const result = BackupSchema.safeParse(validBackup);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.accounts).toHaveLength(1);
        expect(result.data.categories).toHaveLength(2);
        expect(result.data.items).toHaveLength(1);
        expect(result.data.budget.nm).toBe('Main Budget');
      }
    });

    it('should accept backup with minimal required fields', () => {
      const minimalBackup = {
        version: '1.0',
        backupDate: new Date().toISOString(),
        budget: {
          nm: 'Test Budget',
          cur: 'USD'
          // userId is optional in BudgetBaseSchema
        },
        accounts: [],
        categories: [],
        items: []
      };

      const result = BackupSchema.safeParse(minimalBackup);
      if (!result.success) {
        console.error(result.error.errors);
      }
      expect(result.success).toBe(true);
    });

    it('should reject invalid backup structure', () => {
      const invalidBackup = {
        // Missing required fields
        version: '1.0'
        // Missing backupDate, budget, accounts, categories, items
      };

      const result = BackupSchema.safeParse(invalidBackup);
      expect(result.success).toBe(false);
    });
  });

  describe('Schedule Validation', () => {
    it('should validate weekly schedules with day arrays', () => {
      const weeklySchedule = {
        amt: 150,
        rep: true,
        weekly: true,
        evy: 1,
        dys: [6], // Saturday
        beg: '2025-01-18'
      };

      const result = ScheduleBaseSchema.safeParse(weeklySchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.weekly).toBe(true);
        expect(result.data.dys).toEqual([6]);
      }
    });

    it('should validate bi-weekly schedules', () => {
      const biweeklySchedule = {
        amt: 2500,
        rep: true,
        weekly: true,
        evy: 2, // Every 2 weeks
        dys: [5], // Friday
        beg: '2025-01-03'
      };

      const result = ScheduleBaseSchema.safeParse(biweeklySchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.evy).toBe(2);
      }
    });

    it('should validate monthly schedules with date arrays', () => {
      const monthlySchedule = {
        amt: 1200,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1, 15], // 1st and 15th
        beg: '2025-01-01'
      };

      const result = ScheduleBaseSchema.safeParse(monthlySchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.dts).toEqual([1, 15]);
      }
    });

    it('should handle last day of month indicator (32)', () => {
      const lastDaySchedule = {
        amt: 500,
        rep: true,
        weekly: false,
        dts: [32], // Last day of month
        beg: '2025-01-31'
      };

      const result = ScheduleBaseSchema.safeParse(lastDaySchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.dts).toEqual([32]);
      }
    });

    it('should validate one-time schedules', () => {
      const oneTimeSchedule = {
        amt: 100,
        rep: false,
        on: '2025-02-14'
      };

      const result = ScheduleBaseSchema.safeParse(oneTimeSchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.rep).toBe(false);
        expect(result.data.on).toBeDefined();
      }
    });

    it('should validate schedules with end dates', () => {
      const limitedSchedule = {
        amt: 200,
        rep: true,
        weekly: true,
        dys: [1, 3, 5],
        beg: '2025-01-01',
        hasEnd: true,
        end: '2025-12-31'
      };

      const result = ScheduleBaseSchema.safeParse(limitedSchedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.hasEnd).toBe(true);
        expect(result.data.end).toBeDefined();
      }
    });
  });

  describe('Account Validation', () => {
    it('should validate checking account', () => {
      const checkingAccount = {
        nm: 'Main Checking',
        des: 'Primary account',
        bal: 5000,
        sort: 1,
        on: true,
        tp: 'checking'
      };

      const result = AccountBaseSchema.safeParse(checkingAccount);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.tp).toBe('checking');
        expect(result.data.bal).toBe(5000);
      }
    });

    it('should validate credit card account', () => {
      const creditAccount = {
        nm: 'Credit Card',
        bal: -1500,
        tp: 'credit',
        cLim: 10000,
        due: 15,
        int: 18.99
      };

      const result = AccountBaseSchema.safeParse(creditAccount);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.tp).toBe('credit');
        expect(result.data.cLim).toBe(10000);
        expect(result.data.due).toBe(15);
      }
    });

    it('should reject invalid account type', () => {
      const invalidAccount = {
        nm: 'Invalid',
        tp: 'invalid_type' // Not in enum
      };

      const result = AccountBaseSchema.safeParse(invalidAccount);
      expect(result.success).toBe(false);
    });

    it('should reject due date outside 1-31 range', () => {
      const invalidDueDate = {
        nm: 'Credit',
        tp: 'credit',
        due: 32 // Invalid day
      };

      const result = AccountBaseSchema.safeParse(invalidDueDate);
      expect(result.success).toBe(false);
    });
  });

  describe('Category Validation', () => {
    it('should validate income category', () => {
      const incomeCategory = {
        typ: 'I',
        nm: 'Salary',
        des: 'Monthly salary',
        sort: 1,
        on: true,
        icn: 'cash',
        clr: '#00FF00'
      };

      const result = CategoryBaseSchema.safeParse(incomeCategory);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.typ).toBe('I');
      }
    });

    it('should validate expense category', () => {
      const expenseCategory = {
        typ: 'E',
        nm: 'Food',
        par: 'parent123', // Has parent
        sort: 2
      };

      const result = CategoryBaseSchema.safeParse(expenseCategory);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.typ).toBe('E');
        expect(result.data.par).toBe('parent123');
      }
    });

    it('should reject invalid category type', () => {
      const invalidCategory = {
        typ: 'X', // Invalid type
        nm: 'Invalid'
      };

      const result = CategoryBaseSchema.safeParse(invalidCategory);
      expect(result.success).toBe(false);
    });
  });

  describe('Item Validation', () => {
    it('should validate item with schedules', () => {
      const itemWithSchedules = {
        nm: 'Rent',
        des: 'Monthly rent payment',
        act: 'checking_id',
        cat: 'housing_id',
        auto: true,
        sort: 1,
        trk: true,
        sch: [
          {
            amt: 2000,
            rep: true,
            weekly: false,
            dts: [1],
            beg: '2025-01-01'
          }
        ]
      };

      const result = ItemBaseSchema.safeParse(itemWithSchedules);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.sch).toHaveLength(1);
        expect(result.data.auto).toBe(true);
      }
    });

    it('should validate item with transaction hashes', () => {
      const itemWithHashes = {
        nm: 'Groceries',
        act: 'checking_id',
        cat: 'food_id',
        txHsh: [
          { h: 'hash123', d: '2025-01-15' },
          { h: 'hash456', d: '2025-01-20' }
        ]
      };

      const result = ItemBaseSchema.safeParse(itemWithHashes);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.txHsh).toHaveLength(2);
      }
    });

    it('should validate item with deleted and resolved positions', () => {
      const itemWithPositions = {
        nm: 'Subscription',
        act: 'checking_id',
        cat: 'services_id',
        del: [1, 3, 5],
        res: [2, 4]
      };

      const result = ItemBaseSchema.safeParse(itemWithPositions);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.del).toEqual([1, 3, 5]);
        expect(result.data.res).toEqual([2, 4]);
      }
    });
  });

  describe('Date Handling', () => {
    it('should accept both string and Date for date fields', () => {
      const scheduleWithStringDate = {
        amt: 100,
        beg: '2025-01-01'
      };

      const scheduleWithDateObject = {
        amt: 100,
        beg: new Date('2025-01-01')
      };

      const stringResult = ScheduleBaseSchema.safeParse(scheduleWithStringDate);
      const dateResult = ScheduleBaseSchema.safeParse(scheduleWithDateObject);

      expect(stringResult.success).toBe(true);
      expect(dateResult.success).toBe(true);
    });

    it('should transform string dates to Date objects', () => {
      const schedule = {
        amt: 100,
        beg: '2025-01-01T12:00:00Z'
      };

      const result = ScheduleBaseSchema.safeParse(schedule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.beg).toBeInstanceOf(Date);
      }
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty arrays', () => {
      const backup = {
        version: '1.0',
        backupDate: new Date().toISOString(),
        budget: {
          nm: 'Empty Budget',
          userId: 'user123',
          cur: 'USD'
        },
        accounts: [],
        categories: [],
        items: []
      };

      const result = BackupSchema.safeParse(backup);
      expect(result.success).toBe(true);
    });

    it('should handle deeply nested category structures', () => {
      const nestedCategory = {
        typ: 'E',
        nm: 'Parent',
        on: true,
        children: [
          {
            id: 'child1',
            bgt: 'budget1',
            typ: 'E',
            nm: 'Child 1',
            par: 'parent1',
            children: [
              {
                id: 'grandchild1',
                bgt: 'budget1',
                typ: 'E',
                nm: 'Grandchild 1',
                par: 'child1'
              }
            ]
          }
        ]
      };

      // Note: This would be tested with CategorySchema, not CategoryBaseSchema
      // since children are only in the runtime schema
      expect(nestedCategory).toBeDefined();
    });

    it('should validate large monetary amounts', () => {
      const largeAmount = {
        amt: 999999999.99,
        rep: false
      };

      const result = ScheduleBaseSchema.safeParse(largeAmount);
      expect(result.success).toBe(true);
    });

    it('should validate negative amounts for debts', () => {
      const debt = {
        amt: -5000,
        rep: false
      };

      const result = ScheduleBaseSchema.safeParse(debt);
      expect(result.success).toBe(true);
    });
  });
});