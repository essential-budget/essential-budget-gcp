import { describe, it, expect } from 'vitest';
import { calculateItemEvents } from './ItemEventCalculator';
import { DateUtils } from './DateUtils';
import type { Account } from '../schemas/budget-tracker/account.schema';
import type { Category } from '../schemas/budget-tracker/category.schema';
import type { Schedule } from '../schemas/budget-tracker/schedule.schema';
import type { ItemEventChange } from '../schemas/budget-tracker/change.schema';
import type { Item, ItemEvent } from '../types/budget-tracker';

/**
 * Test helpers for creating consistent test data
 */
function createAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'account-1',
    bgt: 'budget-1',
    nm: 'Checking',
    bal: 100000, // $1,000.00 in cents
    sort: 1,
    upd: new Date().toISOString(),
    ...overrides,
  };
}

function createCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 'category-1',
    bgt: 'budget-1',
    typ: 'E', // Expense
    nm: 'Groceries',
    sort: 1,
    upd: new Date().toISOString(),
    ...overrides,
  };
}

function createSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'schedule-1',
    amt: 5000, // $50.00 in cents
    rep: false,
    on: DateUtils.toDateAtNoon('2025-01-15'),
    ...overrides,
  };
}

function createItem(
  account: Account,
  category: Category,
  schedules: Schedule[],
  overrides: Partial<Item> = {},
): Item {
  return {
    id: 'item-1',
    bgt: 'budget-1',
    nm: 'Test Item',
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: schedules,
    upd: new Date().toISOString(),
    account,
    category,
    ...overrides,
  };
}

/**
 * Helper to filter events from headers
 */
function getEvents(result: ReturnType<typeof calculateItemEvents>): ItemEvent[] {
  return result.filter((e): e is ItemEvent => !e.header) as ItemEvent[];
}

/**
 * Helper to get account balance from event totals
 */
function getAccountBalance(event: ItemEvent, accountId: string): number | undefined {
  return event.totals.find((t) => t.id === accountId)?.bal;
}

describe('ItemEventCalculator', () => {
  describe('Income Events', () => {
    it('should add income to account balance', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const incomeCategory = createCategory({ typ: 'I', nm: 'Salary' });
      const schedule = createSchedule({ amt: 200000 }); // $2,000
      const item = createItem(account, incomeCategory, [schedule], { nm: 'Paycheck' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [incomeCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);
      expect(events[0].nm).toBe('Paycheck');
      expect(events[0].amt).toBe(200000);

      // Balance should be initial + income: 1000 + 2000 = 3000 ($300,000 in cents)
      const balance = getAccountBalance(events[0], account.id);
      expect(balance).toBe(300000);
    });

    it('should handle multiple income events correctly', () => {
      const account = createAccount({ bal: 50000 }); // $500
      const incomeCategory = createCategory({ typ: 'I', nm: 'Income' });

      const schedule1 = createSchedule({
        id: 'sch-1',
        amt: 100000, // $1,000
        on: DateUtils.toDateAtNoon('2025-01-10'),
      });
      const schedule2 = createSchedule({
        id: 'sch-2',
        amt: 50000, // $500
        on: DateUtils.toDateAtNoon('2025-01-20'),
      });

      const item1 = createItem(account, incomeCategory, [schedule1], {
        id: 'item-1',
        nm: 'Salary',
      });
      const item2 = createItem(account, incomeCategory, [schedule2], {
        id: 'item-2',
        nm: 'Bonus',
      });

      const result = calculateItemEvents({
        items: [item1, item2],
        changes: [],
        accounts: [account],
        categories: [incomeCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // First event: $500 + $1000 = $1500
      expect(events[0].nm).toBe('Salary');
      expect(getAccountBalance(events[0], account.id)).toBe(150000);

      // Second event: $1500 + $500 = $2000
      expect(events[1].nm).toBe('Bonus');
      expect(getAccountBalance(events[1], account.id)).toBe(200000);
    });
  });

  describe('Expense Events', () => {
    it('should subtract expense from account balance', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const expenseCategory = createCategory({ typ: 'E', nm: 'Utilities' });
      const schedule = createSchedule({ amt: 15000 }); // $150
      const item = createItem(account, expenseCategory, [schedule], { nm: 'Electric Bill' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);
      expect(events[0].nm).toBe('Electric Bill');
      expect(events[0].amt).toBe(15000);

      // Balance should be initial - expense: 1000 - 150 = 850 ($85,000 in cents)
      const balance = getAccountBalance(events[0], account.id);
      expect(balance).toBe(85000);
    });

    it('should handle multiple expense events correctly', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const expenseCategory = createCategory({ typ: 'E', nm: 'Expenses' });

      const schedule1 = createSchedule({
        id: 'sch-1',
        amt: 20000, // $200
        on: DateUtils.toDateAtNoon('2025-01-05'),
      });
      const schedule2 = createSchedule({
        id: 'sch-2',
        amt: 30000, // $300
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item1 = createItem(account, expenseCategory, [schedule1], {
        id: 'item-1',
        nm: 'Groceries',
      });
      const item2 = createItem(account, expenseCategory, [schedule2], {
        id: 'item-2',
        nm: 'Gas',
      });

      const result = calculateItemEvents({
        items: [item1, item2],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // First event: $1000 - $200 = $800
      expect(events[0].nm).toBe('Groceries');
      expect(getAccountBalance(events[0], account.id)).toBe(80000);

      // Second event: $800 - $300 = $500
      expect(events[1].nm).toBe('Gas');
      expect(getAccountBalance(events[1], account.id)).toBe(50000);
    });

    it('should allow balance to go negative', () => {
      const account = createAccount({ bal: 10000 }); // $100
      const expenseCategory = createCategory({ typ: 'E', nm: 'Expenses' });
      const schedule = createSchedule({ amt: 50000 }); // $500
      const item = createItem(account, expenseCategory, [schedule], { nm: 'Big Purchase' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Balance should be: $100 - $500 = -$400
      const balance = getAccountBalance(events[0], account.id);
      expect(balance).toBe(-40000);
    });
  });

  describe('Transfer Events', () => {
    it('should debit source account and credit destination account', () => {
      const sourceAccount = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 100000, // $1,000
      });
      const destAccount = createAccount({
        id: 'savings',
        nm: 'Savings',
        bal: 50000, // $500
        sort: 2,
      });
      const transferCategory = createCategory({ typ: 'T', nm: 'Transfer' });
      const schedule = createSchedule({ amt: 25000 }); // $250

      const item = createItem(sourceAccount, transferCategory, [schedule], {
        nm: 'Monthly Savings',
        xfr: destAccount.id, // Transfer destination
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [sourceAccount, destAccount],
        categories: [transferCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);
      expect(events[0].nm).toBe('Monthly Savings');

      // Source (Checking) should be debited: $1000 - $250 = $750
      const sourceBalance = getAccountBalance(events[0], sourceAccount.id);
      expect(sourceBalance).toBe(75000);

      // Destination (Savings) should be credited: $500 + $250 = $750
      const destBalance = getAccountBalance(events[0], destAccount.id);
      expect(destBalance).toBe(75000);
    });

    it('should handle multiple transfers between different accounts', () => {
      const checking = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 200000, // $2,000
        sort: 1,
      });
      const savings = createAccount({
        id: 'savings',
        nm: 'Savings',
        bal: 100000, // $1,000
        sort: 2,
      });
      const investment = createAccount({
        id: 'investment',
        nm: 'Investment',
        bal: 50000, // $500
        sort: 3,
      });
      const transferCategory = createCategory({ typ: 'T', nm: 'Transfer' });

      // Transfer 1: Checking -> Savings on Jan 10
      const transfer1 = createItem(
        checking,
        transferCategory,
        [createSchedule({ id: 'sch-1', amt: 30000, on: DateUtils.toDateAtNoon('2025-01-10') })],
        { id: 'xfr-1', nm: 'To Savings', xfr: savings.id },
      );

      // Transfer 2: Checking -> Investment on Jan 20
      const transfer2 = createItem(
        checking,
        transferCategory,
        [createSchedule({ id: 'sch-2', amt: 20000, on: DateUtils.toDateAtNoon('2025-01-20') })],
        { id: 'xfr-2', nm: 'To Investment', xfr: investment.id },
      );

      const result = calculateItemEvents({
        items: [transfer1, transfer2],
        changes: [],
        accounts: [checking, savings, investment],
        categories: [transferCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // After first transfer (Checking -> Savings $300):
      // Checking: $2000 - $300 = $1700
      // Savings: $1000 + $300 = $1300
      // Investment: $500 (unchanged)
      expect(getAccountBalance(events[0], checking.id)).toBe(170000);
      expect(getAccountBalance(events[0], savings.id)).toBe(130000);
      expect(getAccountBalance(events[0], investment.id)).toBe(50000);

      // After second transfer (Checking -> Investment $200):
      // Checking: $1700 - $200 = $1500
      // Savings: $1300 (unchanged)
      // Investment: $500 + $200 = $700
      expect(getAccountBalance(events[1], checking.id)).toBe(150000);
      expect(getAccountBalance(events[1], savings.id)).toBe(130000);
      expect(getAccountBalance(events[1], investment.id)).toBe(70000);
    });

    it('should handle transfer with missing destination account gracefully', () => {
      const sourceAccount = createAccount({ bal: 100000 });
      const transferCategory = createCategory({ typ: 'T', nm: 'Transfer' });
      const schedule = createSchedule({ amt: 25000 });

      const item = createItem(sourceAccount, transferCategory, [schedule], {
        nm: 'Transfer to Nonexistent',
        xfr: 'nonexistent-account', // Destination doesn't exist
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [sourceAccount], // Only source account provided
        categories: [transferCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Source should still be debited
      const sourceBalance = getAccountBalance(events[0], sourceAccount.id);
      expect(sourceBalance).toBe(75000);
    });
  });

  describe('Running Balances', () => {
    it('should calculate correct running balances across mixed income and expenses', () => {
      const account = createAccount({ bal: 50000 }); // $500
      const incomeCategory = createCategory({ id: 'cat-income', typ: 'I', nm: 'Income' });
      const expenseCategory = createCategory({ id: 'cat-expense', typ: 'E', nm: 'Expense' });

      const items = [
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-1', amt: 100000, on: DateUtils.toDateAtNoon('2025-01-05') })],
          { id: 'item-1', nm: 'Paycheck' },
        ),
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-2', amt: 30000, on: DateUtils.toDateAtNoon('2025-01-10') })],
          { id: 'item-2', nm: 'Rent' },
        ),
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-3', amt: 10000, on: DateUtils.toDateAtNoon('2025-01-15') })],
          { id: 'item-3', nm: 'Utilities' },
        ),
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-4', amt: 20000, on: DateUtils.toDateAtNoon('2025-01-20') })],
          { id: 'item-4', nm: 'Side Income' },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(4);

      // Running balance calculations:
      // Start: $500
      // After Paycheck (+$1000): $1500
      expect(events[0].nm).toBe('Paycheck');
      expect(getAccountBalance(events[0], account.id)).toBe(150000);

      // After Rent (-$300): $1200
      expect(events[1].nm).toBe('Rent');
      expect(getAccountBalance(events[1], account.id)).toBe(120000);

      // After Utilities (-$100): $1100
      expect(events[2].nm).toBe('Utilities');
      expect(getAccountBalance(events[2], account.id)).toBe(110000);

      // After Side Income (+$200): $1300
      expect(events[3].nm).toBe('Side Income');
      expect(getAccountBalance(events[3], account.id)).toBe(130000);
    });

    it('should track running balances for multiple accounts independently', () => {
      const checking = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 100000, // $1,000
        sort: 1,
      });
      const creditCard = createAccount({
        id: 'cc',
        nm: 'Credit Card',
        bal: -20000, // -$200 (debt)
        sort: 2,
      });
      const incomeCategory = createCategory({ id: 'cat-income', typ: 'I', nm: 'Income' });
      const expenseCategory = createCategory({ id: 'cat-expense', typ: 'E', nm: 'Expense' });

      const items = [
        // Income to checking
        createItem(
          checking,
          incomeCategory,
          [createSchedule({ id: 'sch-1', amt: 200000, on: DateUtils.toDateAtNoon('2025-01-05') })],
          { id: 'item-1', nm: 'Salary' },
        ),
        // Expense from credit card
        createItem(
          creditCard,
          expenseCategory,
          [createSchedule({ id: 'sch-2', amt: 5000, on: DateUtils.toDateAtNoon('2025-01-10') })],
          { id: 'item-2', nm: 'Coffee' },
        ),
        // Expense from checking
        createItem(
          checking,
          expenseCategory,
          [createSchedule({ id: 'sch-3', amt: 50000, on: DateUtils.toDateAtNoon('2025-01-15') })],
          { id: 'item-3', nm: 'Groceries' },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [checking, creditCard],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(3);

      // After Salary: Checking $1000 + $2000 = $3000, CC unchanged at -$200
      expect(getAccountBalance(events[0], checking.id)).toBe(300000);
      expect(getAccountBalance(events[0], creditCard.id)).toBe(-20000);

      // After Coffee: Checking unchanged at $3000, CC -$200 - $50 = -$250
      expect(getAccountBalance(events[1], checking.id)).toBe(300000);
      expect(getAccountBalance(events[1], creditCard.id)).toBe(-25000);

      // After Groceries: Checking $3000 - $500 = $2500, CC unchanged at -$250
      expect(getAccountBalance(events[2], checking.id)).toBe(250000);
      expect(getAccountBalance(events[2], creditCard.id)).toBe(-25000);
    });

    it('should include all accounts in totals even if not affected by event', () => {
      const account1 = createAccount({ id: 'acc-1', nm: 'Account 1', bal: 100000, sort: 1 });
      const account2 = createAccount({ id: 'acc-2', nm: 'Account 2', bal: 200000, sort: 2 });
      const account3 = createAccount({ id: 'acc-3', nm: 'Account 3', bal: 300000, sort: 3 });
      const expenseCategory = createCategory({ typ: 'E', nm: 'Expense' });

      // Only one expense from account1
      const item = createItem(
        account1,
        expenseCategory,
        [createSchedule({ amt: 10000, on: DateUtils.toDateAtNoon('2025-01-15') })],
        { nm: 'Test Expense' },
      );

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account1, account2, account3],
        categories: [expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Should have totals for all 3 accounts
      expect(events[0].totals).toHaveLength(3);

      // Account1 affected: $1000 - $100 = $900
      expect(getAccountBalance(events[0], account1.id)).toBe(90000);

      // Account2 and Account3 unchanged
      expect(getAccountBalance(events[0], account2.id)).toBe(200000);
      expect(getAccountBalance(events[0], account3.id)).toBe(300000);
    });
  });

  describe('Event Sorting', () => {
    it('should sort events by date', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });

      const items = [
        createItem(
          account,
          category,
          [createSchedule({ id: 'sch-1', amt: 1000, on: DateUtils.toDateAtNoon('2025-01-20') })],
          { id: 'item-1', nm: 'Third' },
        ),
        createItem(
          account,
          category,
          [createSchedule({ id: 'sch-2', amt: 2000, on: DateUtils.toDateAtNoon('2025-01-05') })],
          { id: 'item-2', nm: 'First' },
        ),
        createItem(
          account,
          category,
          [createSchedule({ id: 'sch-3', amt: 3000, on: DateUtils.toDateAtNoon('2025-01-10') })],
          { id: 'item-3', nm: 'Second' },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(3);
      expect(events[0].nm).toBe('First');
      expect(events[1].nm).toBe('Second');
      expect(events[2].nm).toBe('Third');
    });

    it('should sort income before expenses on the same date', () => {
      const account = createAccount();
      const incomeCategory = createCategory({ id: 'cat-inc', typ: 'I', nm: 'Income', sort: 1 });
      const expenseCategory = createCategory({ id: 'cat-exp', typ: 'E', nm: 'Expense', sort: 2 });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const items = [
        // Create expense first to ensure sorting puts income first
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-1', amt: 5000, on: sameDate })],
          { id: 'item-1', nm: 'Expense Item', sort: 1 },
        ),
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-2', amt: 10000, on: sameDate })],
          { id: 'item-2', nm: 'Income Item', sort: 2 },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // Income should come before expense
      expect(events[0].nm).toBe('Income Item');
      expect(events[0].item.category.typ).toBe('I');

      expect(events[1].nm).toBe('Expense Item');
      expect(events[1].item.category.typ).toBe('E');
    });

    it('should sort income then transfers then expenses on the same date', () => {
      const account = createAccount();
      const incomeCategory = createCategory({ id: 'cat-inc', typ: 'I', nm: 'Income', sort: 1 });
      const transferCategory = createCategory({ id: 'cat-trans', typ: 'T', nm: 'Transfer', sort: 2 });
      const expenseCategory = createCategory({ id: 'cat-exp', typ: 'E', nm: 'Expense', sort: 3 });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const items = [
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-1', amt: 5000, on: sameDate })],
          { id: 'item-1', nm: 'Expense', sort: 1 },
        ),
        createItem(
          account,
          transferCategory,
          [createSchedule({ id: 'sch-2', amt: 5000, on: sameDate })],
          { id: 'item-2', nm: 'Transfer', sort: 2 },
        ),
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-3', amt: 5000, on: sameDate })],
          { id: 'item-3', nm: 'Income', sort: 3 },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, transferCategory, expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(3);

      expect(events[0].nm).toBe('Income');
      expect(events[1].nm).toBe('Transfer');
      expect(events[2].nm).toBe('Expense');
    });

    it('should calculate balance correctly with income processed before expense on same date', () => {
      const account = createAccount({ bal: 50000 }); // $500
      const incomeCategory = createCategory({ id: 'cat-inc', typ: 'I', nm: 'Income' });
      const expenseCategory = createCategory({ id: 'cat-exp', typ: 'E', nm: 'Expense' });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const items = [
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-1', amt: 80000, on: sameDate })],
          { id: 'item-1', nm: 'Big Expense', sort: 1 },
        ),
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-2', amt: 100000, on: sameDate })],
          { id: 'item-2', nm: 'Paycheck', sort: 2 },
        ),
      ];

      const result = calculateItemEvents({
        items,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // Income processed first: $500 + $1000 = $1500
      expect(events[0].nm).toBe('Paycheck');
      expect(getAccountBalance(events[0], account.id)).toBe(150000);

      // Expense processed second: $1500 - $800 = $700
      expect(events[1].nm).toBe('Big Expense');
      expect(getAccountBalance(events[1], account.id)).toBe(70000);
    });
  });

  describe('Deleted and Resolved Events', () => {
    it('should exclude deleted events (schedule-level positions)', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // Monthly schedule starting Jan 1 with position 2 deleted at schedule level
      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [15],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        del: [2], // Delete position 2 (February occurrence) - NOW ON SCHEDULE
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Monthly Bill',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12, // One year
      });

      const events = getEvents(result);

      // Should have 11 events (12 months minus deleted February)
      // Verify by checking positions - position 2 should be missing
      const positions = events.map((e) => e.pos);
      expect(positions).not.toContain(2);

      // Position 1 (January) should exist
      expect(positions).toContain(1);
      // Position 3 (March) should exist
      expect(positions).toContain(3);
    });

    it('should include resolved events with status R (schedule-level positions)', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // Monthly schedule with resolved positions at schedule level
      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [15],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        res: [1, 2], // Resolve positions 1 and 2 (Jan and Feb) - NOW ON SCHEDULE
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Monthly Bill',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      const positions = events.map((e) => e.pos);

      // Resolved events ARE included (needed by charts for pay period boundaries)
      // but they have sts='R' so PlannerGrid/PlannerCalendar can filter them
      expect(positions).toContain(1);
      expect(positions).toContain(2);

      // Verify resolved events have status 'R'
      const resolvedEvents = events.filter((e) => e.pos === 1 || e.pos === 2);
      expect(resolvedEvents).toHaveLength(2);
      resolvedEvents.forEach((e) => {
        expect(e.sts).toBe('R');
      });

      // Position 3 (March) should be scheduled (not resolved)
      const position3Event = events.find((e) => e.pos === 3);
      expect(position3Event?.sts).toBe('S');
    });

    it('should not include deleted events in balance calculations', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const category = createCategory({ typ: 'E' });

      // Two one-time expenses - deleted positions now on schedule
      const item1 = createItem(
        account,
        category,
        [createSchedule({
          id: 'sch-1',
          amt: 20000,
          on: DateUtils.toDateAtNoon('2025-01-10'),
          del: [1], // Deleted at schedule level
        })],
        { id: 'item-1', nm: 'First' },
      );

      const item2 = createItem(
        account,
        category,
        [createSchedule({ id: 'sch-2', amt: 30000, on: DateUtils.toDateAtNoon('2025-01-15') })],
        { id: 'item-2', nm: 'Second' },
      );

      const result = calculateItemEvents({
        items: [item1, item2],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Only item2 should exist
      expect(events).toHaveLength(1);
      expect(events[0].nm).toBe('Second');

      // Balance should only reflect item2: $1000 - $300 = $700
      // (item1 deleted, so $200 not subtracted)
      expect(getAccountBalance(events[0], account.id)).toBe(70000);
    });
  });

  describe('ItemEventChange Overrides', () => {
    it('should apply amount override from change (matched by schId)', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-var', amt: 5000 }); // Original: $50
      const item = createItem(account, category, [schedule], { nm: 'Variable Bill' });

      // Changes now match by schId (schedule ID), not itemId
      const change: ItemEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id, // Required: schedule ID for matching
        pos: 1,
        amt: 7500, // Override to $75
        upd: new Date().toISOString(),
      };

      const result = calculateItemEvents({
        items: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Amount should be overridden
      expect(events[0].amt).toBe(7500);

      // Balance should reflect overridden amount: $1000 - $75 = $925
      expect(getAccountBalance(events[0], account.id)).toBe(92500);
    });

    it('should apply payOn date override from change', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const originalDate = DateUtils.toDateAtNoon('2025-01-15');
      const newPayDate = DateUtils.toDateAtNoon('2025-01-20');
      const schedule = createSchedule({ id: 'sch-adj', amt: 5000, on: originalDate });
      const item = createItem(account, category, [schedule], { nm: 'Adjusted Bill' });

      const change: ItemEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id, // Required: schedule ID for matching
        pos: 1,
        payOn: newPayDate,
        upd: new Date().toISOString(),
      };

      const result = calculateItemEvents({
        items: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // payOn should be overridden
      expect(events[0].payOn.getTime()).toBe(newPayDate.getTime());
      // dueOn should remain original
      expect(events[0].dueOn.getTime()).toBe(originalDate.getTime());
      // adj should be calculated
      expect(events[0].adj).toBe(5); // 5 days difference
    });

    it('should use transaction total when greater than budgeted for tracking items', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-trk', amt: 5000 }); // Budgeted: $50
      const item = createItem(account, category, [schedule], {
        nm: 'Groceries',
        trk: true, // Tracking enabled
      });

      const change: ItemEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id, // Required: schedule ID for matching
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ], // Total: $70 (greater than budgeted $50)
        upd: new Date().toISOString(),
      };

      const result = calculateItemEvents({
        items: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Balance should use higher of budgeted ($50) or actual ($70)
      // $1000 - $70 = $930
      expect(getAccountBalance(events[0], account.id)).toBe(93000);
    });

    it('should NOT apply change when schId does not match', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-actual', amt: 5000 });
      const item = createItem(account, category, [schedule], { nm: 'Test Item' });

      // Change references a DIFFERENT schedule ID - should not apply
      const change: ItemEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-different', // Wrong schedule ID
        pos: 1,
        amt: 9999,
        upd: new Date().toISOString(),
      };

      const result = calculateItemEvents({
        items: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Amount should be original (change not applied)
      expect(events[0].amt).toBe(5000);
    });
  });

  describe('Repeating Schedules', () => {
    it('should generate monthly events correctly', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [1], // 1st of each month
        beg: DateUtils.toDateAtNoon('2025-01-01'),
      });

      const item = createItem(account, category, [schedule], { nm: 'Monthly Rent' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Should have 12 events for year 2025 plus events for 2026
      expect(events.length).toBeGreaterThanOrEqual(12);

      // Verify first event is on Jan 1
      expect(events[0].dueOn.getMonth()).toBe(0); // January
      expect(events[0].dueOn.getDate()).toBe(1);

      // Verify second event is on Feb 1
      expect(events[1].dueOn.getMonth()).toBe(1); // February
      expect(events[1].dueOn.getDate()).toBe(1);
    });

    it('should generate weekly events correctly', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'I' });

      const schedule = createSchedule({
        amt: 50000, // $500 weekly
        rep: true,
        weekly: true,
        dys: [6], // Friday (1=Sunday, 6=Friday)
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-01-31'), // Just January
      });

      const item = createItem(account, category, [schedule], { nm: 'Weekly Paycheck' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // January 2025 has Fridays on: 3rd, 10th, 17th, 24th, 31st = 5 Fridays
      expect(events.length).toBe(5);

      // All events should be on Fridays (day 5 in JS, 0=Sunday)
      events.forEach((event) => {
        expect(event.dueOn.getDay()).toBe(5); // Friday
      });
    });

    it('should handle bi-weekly schedule', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'I' });

      const schedule = createSchedule({
        amt: 200000, // $2000 bi-weekly
        rep: true,
        weekly: true,
        evy: 2, // Every 2 weeks
        dys: [6], // Friday
        beg: DateUtils.toDateAtNoon('2025-01-03'), // Start on first Friday
        end: DateUtils.toDateAtNoon('2025-02-28'),
      });

      const item = createItem(account, category, [schedule], { nm: 'Bi-weekly Pay' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Jan 3, Jan 17, Jan 31, Feb 14, Feb 28 = 5 events
      expect(events.length).toBe(5);

      // Check dates are 2 weeks apart
      if (events.length >= 2) {
        const diff = events[1].dueOn.getTime() - events[0].dueOn.getTime();
        const twoWeeksMs = 14 * 24 * 60 * 60 * 1000;
        expect(diff).toBe(twoWeeksMs);
      }
    });

    it('should handle last day of month (day 32)', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [32], // Last day of month
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
      });

      const item = createItem(account, category, [schedule], { nm: 'End of Month Bill' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events.length).toBe(3);

      // January 31st
      expect(events[0].dueOn.getDate()).toBe(31);
      expect(events[0].dueOn.getMonth()).toBe(0);

      // February 28th (2025 is not a leap year)
      expect(events[1].dueOn.getDate()).toBe(28);
      expect(events[1].dueOn.getMonth()).toBe(1);

      // March 31st
      expect(events[2].dueOn.getDate()).toBe(31);
      expect(events[2].dueOn.getMonth()).toBe(2);
    });
  });

  describe('Transaction Tracking Period Calculation', () => {
    it('should use schedule end date for one-time tracking events', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // One-time schedule with tracking and explicit end date
      const schedule = createSchedule({
        amt: 5000,
        rep: false,
        on: DateUtils.toDateAtNoon('2025-01-15'),
        hasEnd: true,
        end: DateUtils.toDateAtNoon('2025-01-31'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Tracked Expense',
        trk: true, // Tracking enabled
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Period should span from on date to end date
      expect(events[0].periodStart).toBe('2025-01-15');
      expect(events[0].periodEnd).toBe('2025-01-31');
    });

    it('should use single-day period for one-time tracking events without end date', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // One-time schedule with tracking but no explicit end date
      const schedule = createSchedule({
        amt: 5000,
        rep: false,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Tracked Expense',
        trk: true, // Tracking enabled
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Period should be single day (same start and end)
      expect(events[0].periodStart).toBe('2025-01-15');
      expect(events[0].periodEnd).toBe('2025-01-15');
    });

    it('should not set period for non-tracking one-time events', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // One-time schedule without tracking
      const schedule = createSchedule({
        amt: 5000,
        rep: false,
        on: DateUtils.toDateAtNoon('2025-01-15'),
        hasEnd: true,
        end: DateUtils.toDateAtNoon('2025-01-31'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Non-Tracked Expense',
        trk: false, // Tracking disabled
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Period should not be set for non-tracking events
      expect(events[0].periodStart).toBeUndefined();
      expect(events[0].periodEnd).toBeUndefined();
    });

    it('should calculate period correctly for recurring tracking events', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // Monthly recurring schedule with tracking
      const schedule = createSchedule({
        amt: 5000,
        rep: true,
        weekly: false,
        dts: [15], // 15th of each month
        beg: DateUtils.toDateAtNoon('2025-01-15'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Monthly Tracked',
        trk: true, // Tracking enabled
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(3); // Jan 15, Feb 15, Mar 15

      // Each event should have a period from its date to day before next occurrence
      expect(events[0].periodStart).toBe('2025-01-15');
      expect(events[0].periodEnd).toBe('2025-02-14'); // Day before Feb 15

      expect(events[1].periodStart).toBe('2025-02-15');
      expect(events[1].periodEnd).toBe('2025-03-14'); // Day before Mar 15
    });
  });

  describe('Empty and Edge Cases', () => {
    it('should return empty array for empty items', () => {
      const result = calculateItemEvents({
        items: [],
        changes: [],
        accounts: [],
        categories: [],
        forecastMonths: 12,
      });

      expect(result).toEqual([]);
    });

    it('should handle zero amount events', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ amt: 0 }); // $0
      const item = createItem(account, category, [schedule], { nm: 'Free Item' });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);
      expect(events[0].amt).toBe(0);

      // Balance should remain unchanged
      expect(getAccountBalance(events[0], account.id)).toBe(100000);
    });

    it('should throw error for item with missing account', () => {
      const missingAccount = createAccount({ id: 'missing' });
      const category = createCategory();
      const schedule = createSchedule();
      const item = createItem(missingAccount, category, [schedule]);

      expect(() =>
        calculateItemEvents({
          items: [item],
          changes: [],
          accounts: [], // Empty accounts - account won't be found
          categories: [category],
          forecastMonths: 12,
        }),
      ).toThrow(/Account.*not found/);
    });

    it('should throw error for item with missing category', () => {
      const account = createAccount();
      const missingCategory = createCategory({ id: 'missing' });
      const schedule = createSchedule();
      const item = createItem(account, missingCategory, [schedule]);

      expect(() =>
        calculateItemEvents({
          items: [item],
          changes: [],
          accounts: [account],
          categories: [], // Empty categories - category won't be found
          forecastMonths: 12,
        }),
      ).toThrow(/Category.*not found/);
    });
  });

  describe('Schedule-Independent Positions', () => {
    it('should maintain independent position sequences for multiple schedules', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // Two different schedules for the same item
      const weeklySchedule = createSchedule({
        id: 'weekly-sch',
        amt: 5000,
        rep: true,
        weekly: true,
        dys: [6], // Friday
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-01-31'),
      });

      const monthlySchedule = createSchedule({
        id: 'monthly-sch',
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [15], // 15th of month
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
      });

      const item = createItem(account, category, [weeklySchedule, monthlySchedule], {
        nm: 'Multi-Schedule Item',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Get events by schedule
      const weeklyEvents = events.filter((e) => e.schId === 'weekly-sch');
      const monthlyEvents = events.filter((e) => e.schId === 'monthly-sch');

      // Weekly should have positions 1, 2, 3, 4, 5 (5 Fridays in Jan)
      expect(weeklyEvents.map((e) => e.pos)).toEqual([1, 2, 3, 4, 5]);

      // Monthly should have positions 1, 2, 3 (Jan 15, Feb 15, Mar 15)
      expect(monthlyEvents.map((e) => e.pos)).toEqual([1, 2, 3]);

      // Positions are independent - both schedules have position 1, 2, 3
      expect(weeklyEvents[0].pos).toBe(1);
      expect(monthlyEvents[0].pos).toBe(1);
    });

    it('should not shift positions when other schedules positions are deleted', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      // Schedule A with position 1 deleted
      const scheduleA = createSchedule({
        id: 'sch-a',
        amt: 5000,
        rep: true,
        weekly: false,
        dts: [1],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
        del: [1], // Delete position 1
      });

      // Schedule B - no deletions
      const scheduleB = createSchedule({
        id: 'sch-b',
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [15],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
      });

      const item = createItem(account, category, [scheduleA, scheduleB], {
        nm: 'Multi-Schedule Item',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Schedule A should have positions 2, 3 (position 1 deleted)
      const scheduleAEvents = events.filter((e) => e.schId === 'sch-a');
      expect(scheduleAEvents.map((e) => e.pos)).toEqual([2, 3]);

      // Schedule B should have positions 1, 2, 3 (unaffected by Schedule A deletion)
      const scheduleBEvents = events.filter((e) => e.schId === 'sch-b');
      expect(scheduleBEvents.map((e) => e.pos)).toEqual([1, 2, 3]);
    });

    it('should match changes to correct schedule by schId', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const scheduleA = createSchedule({
        id: 'sch-a',
        amt: 5000,
        rep: true,
        weekly: false,
        dts: [1],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-02-28'),
      });

      const scheduleB = createSchedule({
        id: 'sch-b',
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [15],
        beg: DateUtils.toDateAtNoon('2025-01-01'),
        end: DateUtils.toDateAtNoon('2025-02-28'),
      });

      const item = createItem(account, category, [scheduleA, scheduleB], {
        id: 'item-1',
        nm: 'Multi-Schedule Item',
      });

      // Change for Schedule A position 1
      const changeA: ItemEventChange = {
        id: 'change-a',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-a', // Targets Schedule A
        pos: 1,
        amt: 7500, // Override amount
        upd: new Date().toISOString(),
      };

      // Change for Schedule B position 1
      const changeB: ItemEventChange = {
        id: 'change-b',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-b', // Targets Schedule B
        pos: 1,
        amt: 15000, // Override amount
        upd: new Date().toISOString(),
      };

      const result = calculateItemEvents({
        items: [item],
        changes: [changeA, changeB],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);

      // Find Schedule A position 1 event
      const scheduleAPos1 = events.find((e) => e.schId === 'sch-a' && e.pos === 1);
      expect(scheduleAPos1?.amt).toBe(7500);

      // Find Schedule B position 1 event
      const scheduleBPos1 = events.find((e) => e.schId === 'sch-b' && e.pos === 1);
      expect(scheduleBPos1?.amt).toBe(15000);

      // Other positions should have original amounts
      const scheduleAPos2 = events.find((e) => e.schId === 'sch-a' && e.pos === 2);
      expect(scheduleAPos2?.amt).toBe(5000);

      const scheduleBPos2 = events.find((e) => e.schId === 'sch-b' && e.pos === 2);
      expect(scheduleBPos2?.amt).toBe(10000);
    });

    it('should include schId in event metadata', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        id: 'unique-schedule-id',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Test Item',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Event should have schId property
      expect(events[0].schId).toBe('unique-schedule-id');
    });

    it('should generate unique event IDs using schedule ID', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const scheduleA = createSchedule({
        id: 'sch-a',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const scheduleB = createSchedule({
        id: 'sch-b',
        amt: 10000,
        on: DateUtils.toDateAtNoon('2025-01-20'),
      });

      const item = createItem(account, category, [scheduleA, scheduleB], {
        id: 'item-1',
        nm: 'Multi-Schedule Item',
      });

      const result = calculateItemEvents({
        items: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(2);

      // Event IDs should include schedule ID for uniqueness
      expect(events[0].id).toContain('sch-a');
      expect(events[1].id).toContain('sch-b');

      // Both events have position 1 but different IDs
      expect(events[0].pos).toBe(1);
      expect(events[1].pos).toBe(1);
      expect(events[0].id).not.toBe(events[1].id);
    });
  });
});
