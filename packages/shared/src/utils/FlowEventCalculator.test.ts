import { describe, it, expect } from 'vitest';
import {
  calculateFlowEvents,
  addFlowPlannerHeaders,
  calculateFlowRunningTotals,
  getEffectiveAmount,
} from './FlowEventCalculator';
import { DateUtils } from './DateUtils';
import type { Account } from '../schemas/budget-tracker/account.schema';
import type { Category } from '../schemas/budget-tracker/category.schema';
import type { Schedule } from '../schemas/budget-tracker/schedule.schema';
import type { FlowEventChange } from '../schemas/budget-tracker/change.schema';
import type { Flow, FlowEvent, FlowEventHeader } from '../types/budget-tracker';
import { PlannerHeaderType } from '../types/budget-tracker';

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
  overrides: Partial<Flow> = {},
): Flow {
  return {
    id: 'item-1',
    bgt: 'budget-1',
    nm: 'Test Flow',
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
 * Integration test helper that mirrors the full FlowEventState pipeline:
 * calculateFlowEvents() + calculateFlowRunningTotals()
 *
 * Use this for tests that verify running balance calculations.
 * Use calculateFlowEvents() directly for tests that only verify event generation
 * (sorting, filtering, schedules, changes, etc.) without checking totals.
 */
function calculateEventsWithTotals(
  params: Parameters<typeof calculateFlowEvents>[0],
): FlowEvent[] {
  const events = calculateFlowEvents(params);
  calculateFlowRunningTotals(events, params.accounts);
  return events;
}

/**
 * Helper to filter events from headers
 */
function getEvents(result: FlowEvent[]): FlowEvent[] {
  return result.filter((e): e is FlowEvent => !e.header) as FlowEvent[];
}

/**
 * Helper to get account balance from event totals
 */
function getAccountBalance(
  event: FlowEvent,
  accountId: string,
): number | undefined {
  return event.totals.find((t) => t.id === accountId)?.bal;
}

describe('FlowEventCalculator', () => {
  describe('Income Events', () => {
    it('should add income to account balance', () => {
      const account = createAccount({ bal: 100000 }); // $1,000
      const incomeCategory = createCategory({ typ: 'I', nm: 'Salary' });
      const schedule = createSchedule({ amt: 200000 }); // $2,000
      const item = createItem(account, incomeCategory, [schedule], {
        nm: 'Paycheck',
      });

      const result = calculateEventsWithTotals({
        flows: [item],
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

      const result = calculateEventsWithTotals({
        flows: [item1, item2],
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
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Electric Bill',
      });

      const result = calculateEventsWithTotals({
        flows: [item],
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

      const result = calculateEventsWithTotals({
        flows: [item1, item2],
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
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Big Purchase',
      });

      const result = calculateEventsWithTotals({
        flows: [item],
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

      const result = calculateEventsWithTotals({
        flows: [item],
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
        [
          createSchedule({
            id: 'sch-1',
            amt: 30000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'xfr-1', nm: 'To Savings', xfr: savings.id },
      );

      // Transfer 2: Checking -> Investment on Jan 20
      const transfer2 = createItem(
        checking,
        transferCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 20000,
            on: DateUtils.toDateAtNoon('2025-01-20'),
          }),
        ],
        { id: 'xfr-2', nm: 'To Investment', xfr: investment.id },
      );

      const result = calculateEventsWithTotals({
        flows: [transfer1, transfer2],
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

      const result = calculateEventsWithTotals({
        flows: [item],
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
      const incomeCategory = createCategory({
        id: 'cat-income',
        typ: 'I',
        nm: 'Income',
      });
      const expenseCategory = createCategory({
        id: 'cat-expense',
        typ: 'E',
        nm: 'Expense',
      });

      const flows = [
        createItem(
          account,
          incomeCategory,
          [
            createSchedule({
              id: 'sch-1',
              amt: 100000,
              on: DateUtils.toDateAtNoon('2025-01-05'),
            }),
          ],
          { id: 'item-1', nm: 'Paycheck' },
        ),
        createItem(
          account,
          expenseCategory,
          [
            createSchedule({
              id: 'sch-2',
              amt: 30000,
              on: DateUtils.toDateAtNoon('2025-01-10'),
            }),
          ],
          { id: 'item-2', nm: 'Rent' },
        ),
        createItem(
          account,
          expenseCategory,
          [
            createSchedule({
              id: 'sch-3',
              amt: 10000,
              on: DateUtils.toDateAtNoon('2025-01-15'),
            }),
          ],
          { id: 'item-3', nm: 'Utilities' },
        ),
        createItem(
          account,
          incomeCategory,
          [
            createSchedule({
              id: 'sch-4',
              amt: 20000,
              on: DateUtils.toDateAtNoon('2025-01-20'),
            }),
          ],
          { id: 'item-4', nm: 'Side Income' },
        ),
      ];

      const result = calculateEventsWithTotals({
        flows,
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
      const incomeCategory = createCategory({
        id: 'cat-income',
        typ: 'I',
        nm: 'Income',
      });
      const expenseCategory = createCategory({
        id: 'cat-expense',
        typ: 'E',
        nm: 'Expense',
      });

      const flows = [
        // Income to checking
        createItem(
          checking,
          incomeCategory,
          [
            createSchedule({
              id: 'sch-1',
              amt: 200000,
              on: DateUtils.toDateAtNoon('2025-01-05'),
            }),
          ],
          { id: 'item-1', nm: 'Salary' },
        ),
        // Expense from credit card
        createItem(
          creditCard,
          expenseCategory,
          [
            createSchedule({
              id: 'sch-2',
              amt: 5000,
              on: DateUtils.toDateAtNoon('2025-01-10'),
            }),
          ],
          { id: 'item-2', nm: 'Coffee' },
        ),
        // Expense from checking
        createItem(
          checking,
          expenseCategory,
          [
            createSchedule({
              id: 'sch-3',
              amt: 50000,
              on: DateUtils.toDateAtNoon('2025-01-15'),
            }),
          ],
          { id: 'item-3', nm: 'Groceries' },
        ),
      ];

      const result = calculateEventsWithTotals({
        flows,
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
      const account1 = createAccount({
        id: 'acc-1',
        nm: 'Account 1',
        bal: 100000,
        sort: 1,
      });
      const account2 = createAccount({
        id: 'acc-2',
        nm: 'Account 2',
        bal: 200000,
        sort: 2,
      });
      const account3 = createAccount({
        id: 'acc-3',
        nm: 'Account 3',
        bal: 300000,
        sort: 3,
      });
      const expenseCategory = createCategory({ typ: 'E', nm: 'Expense' });

      // Only one expense from account1
      const item = createItem(
        account1,
        expenseCategory,
        [
          createSchedule({
            amt: 10000,
            on: DateUtils.toDateAtNoon('2025-01-15'),
          }),
        ],
        { nm: 'Test Expense' },
      );

      const result = calculateEventsWithTotals({
        flows: [item],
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

      const flows = [
        createItem(
          account,
          category,
          [
            createSchedule({
              id: 'sch-1',
              amt: 1000,
              on: DateUtils.toDateAtNoon('2025-01-20'),
            }),
          ],
          { id: 'item-1', nm: 'Third' },
        ),
        createItem(
          account,
          category,
          [
            createSchedule({
              id: 'sch-2',
              amt: 2000,
              on: DateUtils.toDateAtNoon('2025-01-05'),
            }),
          ],
          { id: 'item-2', nm: 'First' },
        ),
        createItem(
          account,
          category,
          [
            createSchedule({
              id: 'sch-3',
              amt: 3000,
              on: DateUtils.toDateAtNoon('2025-01-10'),
            }),
          ],
          { id: 'item-3', nm: 'Second' },
        ),
      ];

      const events = calculateFlowEvents({
        flows,
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(3);
      expect(events[0].nm).toBe('First');
      expect(events[1].nm).toBe('Second');
      expect(events[2].nm).toBe('Third');
    });

    it('should sort income before expenses on the same date', () => {
      const account = createAccount();
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
        sort: 1,
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
        sort: 2,
      });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const flows = [
        // Create expense first to ensure sorting puts income first
        createItem(
          account,
          expenseCategory,
          [createSchedule({ id: 'sch-1', amt: 5000, on: sameDate })],
          { id: 'item-1', nm: 'Expense Flow', sort: 1 },
        ),
        createItem(
          account,
          incomeCategory,
          [createSchedule({ id: 'sch-2', amt: 10000, on: sameDate })],
          { id: 'item-2', nm: 'Income Flow', sort: 2 },
        ),
      ];

      const events = calculateFlowEvents({
        flows,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(2);

      // Income should come before expense
      expect(events[0].nm).toBe('Income Flow');
      expect(events[0].item.category.typ).toBe('I');

      expect(events[1].nm).toBe('Expense Flow');
      expect(events[1].item.category.typ).toBe('E');
    });

    it('should sort income then transfers then expenses on the same date', () => {
      const account = createAccount();
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
        sort: 1,
      });
      const transferCategory = createCategory({
        id: 'cat-trans',
        typ: 'T',
        nm: 'Transfer',
        sort: 2,
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
        sort: 3,
      });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const flows = [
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

      const events = calculateFlowEvents({
        flows,
        changes: [],
        accounts: [account],
        categories: [incomeCategory, transferCategory, expenseCategory],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(3);

      expect(events[0].nm).toBe('Income');
      expect(events[1].nm).toBe('Transfer');
      expect(events[2].nm).toBe('Expense');
    });

    it('should calculate balance correctly with income processed before expense on same date', () => {
      const account = createAccount({ bal: 50000 }); // $500
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });
      const sameDate = DateUtils.toDateAtNoon('2025-01-15');

      const flows = [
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

      const result = calculateEventsWithTotals({
        flows,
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

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12, // One year
      });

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

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        [
          createSchedule({
            id: 'sch-1',
            amt: 20000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
            del: [1], // Deleted at schedule level
          }),
        ],
        { id: 'item-1', nm: 'First' },
      );

      const item2 = createItem(
        account,
        category,
        [
          createSchedule({
            id: 'sch-2',
            amt: 30000,
            on: DateUtils.toDateAtNoon('2025-01-15'),
          }),
        ],
        { id: 'item-2', nm: 'Second' },
      );

      const result = calculateEventsWithTotals({
        flows: [item1, item2],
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

  describe('FlowEventChange Overrides', () => {
    it('should apply amount override from change (matched by schId)', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-var', amt: 5000 }); // Original: $50
      const item = createItem(account, category, [schedule], {
        nm: 'Variable Bill',
      });

      // Changes now match by schId (schedule ID), not itemId
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id, // Required: schedule ID for matching
        pos: 1,
        amt: 7500, // Override to $75
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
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

    it('should apply status override from change and convert pdOn strings', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-sts', amt: 5000 });
      const item = createItem(account, category, [schedule]);

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        sts: 'P',
        pdOn: '2025-01-16T12:00:00.000Z' as unknown as Date,
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(1);
      expect(events[0].sts).toBe('P');
      expect(events[0].pdOn).toBeInstanceOf(Date);
      expect(events[0].pdOn!.toISOString()).toBe('2025-01-16T12:00:00.000Z');
    });

    it('should apply payOn date override from change', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const originalDate = DateUtils.toDateAtNoon('2025-01-15');
      const newPayDate = DateUtils.toDateAtNoon('2025-01-20');
      const schedule = createSchedule({
        id: 'sch-adj',
        amt: 5000,
        on: originalDate,
      });
      const item = createItem(account, category, [schedule], {
        nm: 'Adjusted Bill',
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id, // Required: schedule ID for matching
        pos: 1,
        payOn: newPayDate,
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(1);

      // payOn should be overridden
      expect(events[0].payOn.getTime()).toBe(newPayDate.getTime());
      // dueOn should remain original
      expect(events[0].dueOn.getTime()).toBe(originalDate.getTime());
      // adj should be calculated
      expect(events[0].adj).toBe(5); // 5 days difference
    });

    it('should reflect actual spending — account.bal already includes inserted txs; remaining projection is 0 when over budget', () => {
      // Insert-time balance model: tx amounts are applied to account.bal at
      // insert time. So a starting account.bal of $930 already represents
      // "$1000 minus $70 of inserted transactions." The forward projection
      // adds no further impact for this event because actuals already met
      // (and exceeded) the budget — remaining = max(0, $50 - $70) = $0.
      // End-of-period balance = $930 (unchanged from starting).
      const account = createAccount({ bal: 93000 }); // $930 — reflects -$70 inserts already applied
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-trk', amt: 5000 }); // Budgeted: $50
      const item = createItem(account, category, [schedule], {
        nm: 'Groceries',
        rng: true,
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ], // Total: $70 (over budget) — already in account.bal
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);

      // Running balance equals starting balance (no remaining projection).
      expect(getAccountBalance(events[0], account.id)).toBe(93000);
    });

    it('should NOT apply change when schId does not match', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-actual', amt: 5000 });
      const item = createItem(account, category, [schedule], {
        nm: 'Test Flow',
      });

      // Change references a DIFFERENT schedule ID - should not apply
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-different', // Wrong schedule ID
        pos: 1,
        amt: 9999,
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

      const item = createItem(account, category, [schedule], {
        nm: 'Monthly Rent',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

      const item = createItem(account, category, [schedule], {
        nm: 'Weekly Paycheck',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

      const item = createItem(account, category, [schedule], {
        nm: 'Bi-weekly Pay',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

      const item = createItem(account, category, [schedule], {
        nm: 'End of Month Bill',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

    it('should not generate events after end date when end date day is before recurring day', () => {
      // Regression test: When end date is Feb 5 and recurring day is 10th,
      // should NOT include Feb 10 (which is after Feb 5)
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [10], // 10th of each month
        beg: DateUtils.toDateAtNoon('2026-02-10'), // Start Feb 10, 2026
        end: DateUtils.toDateAtNoon('2027-02-05'), // End Feb 5, 2027 (BEFORE the 10th)
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Monthly Bill',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 24, // 2 years to cover the full range
      });

      // Should have exactly 12 events (Feb 2026 through Jan 2027)
      // Feb 10, 2027 should NOT be included since it's after end date Feb 5, 2027
      expect(events.length).toBe(12);

      // First event: Feb 10, 2026
      expect(events[0].dueOn.getFullYear()).toBe(2026);
      expect(events[0].dueOn.getMonth()).toBe(1); // February
      expect(events[0].dueOn.getDate()).toBe(10);

      // Last event: Jan 10, 2027 (NOT Feb 10, 2027)
      const lastEvent = events[events.length - 1];
      expect(lastEvent.dueOn.getFullYear()).toBe(2027);
      expect(lastEvent.dueOn.getMonth()).toBe(0); // January
      expect(lastEvent.dueOn.getDate()).toBe(10);

      // Verify no event exists on Feb 10, 2027
      const feb2027Event = events.find(
        (e) =>
          e.dueOn.getFullYear() === 2027 &&
          e.dueOn.getMonth() === 1 && // February
          e.dueOn.getDate() === 10,
      );
      expect(feb2027Event).toBeUndefined();
    });

    it('should not generate weekly events after end date when end date is before recurring day', () => {
      // Regression test for weekly schedules
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        amt: 10000,
        rep: true,
        weekly: true,
        dys: [6], // Friday (1=Sunday, 6=Friday)
        beg: DateUtils.toDateAtNoon('2025-01-03'), // First Friday of Jan 2025
        end: DateUtils.toDateAtNoon('2025-01-28'), // Tuesday, before next Friday (31st)
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Weekly Bill',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      // Fridays in January up to Jan 28: 3rd, 10th, 17th, 24th = 4 events
      // Jan 31st (Friday) should NOT be included as it's after Jan 28
      expect(events.length).toBe(4);

      // Verify no event on Jan 31
      const jan31Event = events.find(
        (e) =>
          e.dueOn.getFullYear() === 2025 &&
          e.dueOn.getMonth() === 0 &&
          e.dueOn.getDate() === 31,
      );
      expect(jan31Event).toBeUndefined();
    });
  });

  describe('Event date range calculation', () => {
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
        rng: true, // Due Over a Date Range on
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        rng: true, // Due Over a Date Range on
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(1);

      // Period should be single day (same start and end)
      expect(events[0].periodStart).toBe('2025-01-15');
      expect(events[0].periodEnd).toBe('2025-01-15');
    });

    it('should not set a range for dated one-time events', () => {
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
        rng: false, // Due Over a Date Range off
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        rng: true, // Due Over a Date Range on
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events).toHaveLength(3); // Jan 15, Feb 15, Mar 15

      // Each event should have a period from its date to day before next occurrence
      expect(events[0].periodStart).toBe('2025-01-15');
      expect(events[0].periodEnd).toBe('2025-02-14'); // Day before Feb 15

      expect(events[1].periodStart).toBe('2025-02-15');
      expect(events[1].periodEnd).toBe('2025-03-14'); // Day before Mar 15
    });
  });

  describe('Empty and Edge Cases', () => {
    it('should list available account IDs in the missing-account error', () => {
      const account = createAccount({ id: 'other-account' });
      const category = createCategory();
      const schedule = createSchedule();
      const item = createItem(account, category, [schedule], {
        act: 'missing',
      });

      expect(() =>
        calculateFlowEvents({
          flows: [item],
          changes: [],
          accounts: [account],
          categories: [category],
          forecastMonths: 12,
        }),
      ).toThrow('Account with ID "missing" not found');
    });

    it('should list available category IDs in the missing-category error', () => {
      const account = createAccount();
      const category = createCategory({ id: 'other-category' });
      const schedule = createSchedule();
      const item = createItem(account, category, [schedule], {
        cat: 'missing',
      });

      expect(() =>
        calculateFlowEvents({
          flows: [item],
          changes: [],
          accounts: [account],
          categories: [category],
          forecastMonths: 12,
        }),
      ).toThrow('Category with ID "missing" not found');
    });

    it('should return empty array for empty flows', () => {
      const events = calculateFlowEvents({
        flows: [],
        changes: [],
        accounts: [],
        categories: [],
        forecastMonths: 12,
      });

      expect(events).toEqual([]);
    });

    it('should handle zero amount events', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ amt: 0 }); // $0
      const item = createItem(account, category, [schedule], {
        nm: 'Free Flow',
      });

      const result = calculateEventsWithTotals({
        flows: [item],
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
        calculateFlowEvents({
          flows: [item],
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
        calculateFlowEvents({
          flows: [item],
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

      const item = createItem(
        account,
        category,
        [weeklySchedule, monthlySchedule],
        {
          nm: 'Multi-Schedule Flow',
        },
      );

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        nm: 'Multi-Schedule Flow',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        nm: 'Multi-Schedule Flow',
      });

      // Change for Schedule A position 1
      const changeA: FlowEventChange = {
        id: 'change-a',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-a', // Targets Schedule A
        pos: 1,
        amt: 7500, // Override amount
        upd: new Date().toISOString(),
      };

      // Change for Schedule B position 1
      const changeB: FlowEventChange = {
        id: 'change-b',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: 'sch-b', // Targets Schedule B
        pos: 1,
        amt: 15000, // Override amount
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [changeA, changeB],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      // Find Schedule A position 1 event
      const scheduleAPos1 = events.find(
        (e) => e.schId === 'sch-a' && e.pos === 1,
      );
      expect(scheduleAPos1?.amt).toBe(7500);

      // Find Schedule B position 1 event
      const scheduleBPos1 = events.find(
        (e) => e.schId === 'sch-b' && e.pos === 1,
      );
      expect(scheduleBPos1?.amt).toBe(15000);

      // Other positions should have original amounts
      const scheduleAPos2 = events.find(
        (e) => e.schId === 'sch-a' && e.pos === 2,
      );
      expect(scheduleAPos2?.amt).toBe(5000);

      const scheduleBPos2 = events.find(
        (e) => e.schId === 'sch-b' && e.pos === 2,
      );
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
        nm: 'Test Flow',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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
        nm: 'Multi-Schedule Flow',
      });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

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

  describe('addFlowPlannerHeaders', () => {
    /**
     * Helper to check if an item is a header
     */
    function isHeader(
      item: FlowEvent | FlowEventHeader,
    ): item is FlowEventHeader {
      return 'header' in item && item.header === true;
    }

    /**
     * Helper to get headers from result
     */
    function getHeaders(
      result: (FlowEvent | FlowEventHeader)[],
    ): FlowEventHeader[] {
      return result.filter(isHeader);
    }

    it('should return events unchanged when headerType is None', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], { nm: 'Test' });

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.None);

      expect(result).toHaveLength(1);
      expect(getHeaders(result)).toHaveLength(0);
    });

    it('should add monthly headers with correct income/expense totals', () => {
      const account = createAccount({ bal: 100000 });
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });

      const incomeItem = createItem(
        account,
        incomeCategory,
        [
          createSchedule({
            id: 'sch-1',
            amt: 200000,
            on: DateUtils.toDateAtNoon('2025-01-05'),
          }),
        ],
        { id: 'item-1', nm: 'Salary' },
      );
      const expenseItem = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 50000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'item-2', nm: 'Rent' },
      );

      const events = calculateEventsWithTotals({
        flows: [incomeItem, expenseItem],
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      expect(headers[0].nm).toContain('Jan'); // "Start of Month: Jan 1, 2025"
      expect(headers[0].inc).toBe(200000); // $2000 income
      expect(headers[0].exp).toBe(-50000); // $500 expense (stored as negative)
      expect(headers[0].diff).toBe(150000); // $2000 - $500 = $1500
    });

    it('should NOT include transfers in header totals', () => {
      const checking = createAccount({ id: 'checking', bal: 100000, sort: 1 });
      const savings = createAccount({ id: 'savings', bal: 50000, sort: 2 });
      const transferCategory = createCategory({
        id: 'cat-xfr',
        typ: 'T',
        nm: 'Transfer',
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });

      const transferItem = createItem(
        checking,
        transferCategory,
        [
          createSchedule({
            id: 'sch-1',
            amt: 30000,
            on: DateUtils.toDateAtNoon('2025-01-05'),
          }),
        ],
        { id: 'item-1', nm: 'To Savings', xfr: 'savings' },
      );
      const expenseItem = createItem(
        checking,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 20000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'item-2', nm: 'Groceries' },
      );

      const events = calculateEventsWithTotals({
        flows: [transferItem, expenseItem],
        changes: [],
        accounts: [checking, savings],
        categories: [transferCategory, expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Transfer should NOT be counted in header totals
      expect(headers[0].inc).toBe(0); // No income
      expect(headers[0].exp).toBe(-20000); // Only the expense
      expect(headers[0].diff).toBe(-20000);
    });

    it('should use change amount when present', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Variable Bill',
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        amt: 7500, // Override to $75
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Should use the changed amount, not original
      expect(headers[0].exp).toBe(-7500);
    });

    it('should use max(budgeted, transactions) for tracking flows in header totals', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      }); // Budgeted: $50
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Groceries',
        rng: true, // Due Over a Date Range on
      });

      // Transactions total $70 (greater than budgeted $50)
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Header should use $70 (transaction total), not $50 (budgeted)
      expect(headers[0].exp).toBe(-7000);
    });

    it('should use budgeted amount when transactions are less than budgeted for tracking flows', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 10000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      }); // Budgeted: $100
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Groceries',
        rng: true, // Due Over a Date Range on
      });

      // Transactions total $30 (less than budgeted $100)
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 1500, date: new Date() },
          { id: 'tx-2', amount: 1500, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Header should use $100 (budgeted), not $30 (transaction total)
      expect(headers[0].exp).toBe(-10000);
    });

    it('should handle tracking income flows with transactions exceeding budget', () => {
      const account = createAccount({ bal: 100000 });
      const incomeCategory = createCategory({ typ: 'I' });
      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 50000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      }); // Budgeted: $500
      const item = createItem(account, incomeCategory, [schedule], {
        nm: 'Side Gig',
        rng: true, // Due Over a Date Range on
      });

      // Transactions total $800 (greater than budgeted $500)
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 40000, date: new Date() },
          { id: 'tx-2', amount: 40000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [incomeCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Header should use $800 (transaction total), not $500 (budgeted)
      expect(headers[0].inc).toBe(80000);
    });

    it('applies actuals math to any flow with transactions (D6: tracking retired)', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      }); // Budgeted: $50
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Dated Bill',
        rng: false, // due on a date, not over a range
      });

      // Transactions gate the actuals math on their own now: a dated bill
      // with receipts recorded reflects what was actually spent.
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // max(budgeted $50, transactions $70) = $70
      expect(headers[0].exp).toBe(-7000);
    });

    it('should create separate headers for different months', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });

      const janItem = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-1',
            amt: 5000,
            on: DateUtils.toDateAtNoon('2025-01-15'),
          }),
        ],
        { id: 'item-1', nm: 'Jan Expense' },
      );
      const febItem = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 7500,
            on: DateUtils.toDateAtNoon('2025-02-15'),
          }),
        ],
        { id: 'item-2', nm: 'Feb Expense' },
      );

      const events = calculateEventsWithTotals({
        flows: [janItem, febItem],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(2);
      expect(headers[0].nm).toContain('Jan'); // "Start of Month: Jan 1, 2025"
      expect(headers[0].exp).toBe(-5000);
      expect(headers[1].nm).toContain('Feb'); // "Start of Month: Feb 1, 2025"
      expect(headers[1].exp).toBe(-7500);
    });

    it('should return empty array for empty events', () => {
      const result = addFlowPlannerHeaders([], PlannerHeaderType.Month);
      expect(result).toEqual([]);
    });

    it('should handle mixed tracking and non-tracking flows in same period', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });

      // Non-tracking item: budgeted $50
      const nonTrackingItem = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-1',
            amt: 5000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'item-1', nm: 'Fixed Bill', rng: false },
      );

      // Tracking item: budgeted $50, transactions $70
      const trackingItem = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 5000,
            on: DateUtils.toDateAtNoon('2025-01-20'),
          }),
        ],
        { id: 'item-2', nm: 'Groceries', rng: true },
      );

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: 'item-2',
        schId: 'sch-2',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [nonTrackingItem, trackingItem],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);
      // Total: $50 (non-tracking) + $70 (tracking with transactions) = $120
      expect(headers[0].exp).toBe(-12000);
    });

    it('should match header totals to the actual spend reflected in running balance for tracking flows', () => {
      // Insert-time balance model: account.bal at $930 already reflects the
      // -$70 of inserted transactions. The remaining-projection contributes
      // $0 (over budget). End-of-period balance stays at $930.
      // Header totals (which are *display* sums, not projection sums) still
      // reflect the actual spend ($70) via getEffectiveAmount.
      const account = createAccount({ bal: 93000 }); // $930 — reflects -$70 inserts
      const expenseCategory = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Groceries',
        rng: true,
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      // Running balance = starting balance (no remaining projection).
      expect(getAccountBalance(events[0], account.id)).toBe(93000);

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      // Header total uses getEffectiveAmount (actual spend $70), independent
      // of how the running balance is projected.
      expect(headers[0].exp).toBe(-7000);
    });

    it('should calculate correct header totals with multiple accounts, income, expenses, and transfers', () => {
      // Setup: Checking ($1750), Savings ($500), Credit Card (-$200)
      // Insert-time balance model: Checking starts at $1750 because the
      // $250 of inserted Groceries transactions have already been applied
      // (so account.bal = $2000 nominal - $250 = $1750). Forward projection
      // from $1750 will contribute $0 for Groceries (over budget) plus the
      // other events to land at $3050 by end of period. End-of-period
      // balance is unchanged from the legacy expectation.
      const checking = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 175000,
        sort: 1,
      });
      const savings = createAccount({
        id: 'savings',
        nm: 'Savings',
        bal: 50000,
        sort: 2,
      });
      const creditCard = createAccount({
        id: 'cc',
        nm: 'Credit Card',
        bal: -20000,
        sort: 3,
      });

      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
        sort: 1,
      });
      const transferCategory = createCategory({
        id: 'cat-xfr',
        typ: 'T',
        nm: 'Transfer',
        sort: 2,
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
        sort: 3,
      });

      // January events:
      // 1. Salary: +$3000 income to Checking (Jan 5)
      const salaryItem = createItem(
        checking,
        incomeCategory,
        [
          createSchedule({
            id: 'sch-salary',
            amt: 300000,
            on: DateUtils.toDateAtNoon('2025-01-05'),
          }),
        ],
        { id: 'item-salary', nm: 'Salary' },
      );

      // 2. Transfer: $500 from Checking to Savings (Jan 10) - should NOT affect header totals
      const transferItem = createItem(
        checking,
        transferCategory,
        [
          createSchedule({
            id: 'sch-xfr',
            amt: 50000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'item-xfr', nm: 'To Savings', xfr: 'savings' },
      );

      // 3. Rent: -$1200 expense from Checking (Jan 15)
      const rentItem = createItem(
        checking,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-rent',
            amt: 120000,
            on: DateUtils.toDateAtNoon('2025-01-15'),
          }),
        ],
        { id: 'item-rent', nm: 'Rent' },
      );

      // 4. Groceries (tracking): budgeted $200, transactions total $250 from Checking (Jan 20)
      const groceriesItem = createItem(
        checking,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-groceries',
            amt: 20000,
            on: DateUtils.toDateAtNoon('2025-01-20'),
          }),
        ],
        { id: 'item-groceries', nm: 'Groceries', rng: true },
      );

      // 5. Coffee: -$50 expense from Credit Card (Jan 25)
      const coffeeItem = createItem(
        creditCard,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-coffee',
            amt: 5000,
            on: DateUtils.toDateAtNoon('2025-01-25'),
          }),
        ],
        { id: 'item-coffee', nm: 'Coffee' },
      );

      const groceriesChange: FlowEventChange = {
        id: 'change-groceries',
        budgetId: 'budget-1',
        itemId: 'item-groceries',
        schId: 'sch-groceries',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 12500, date: new Date() },
          { id: 'tx-2', amount: 12500, date: new Date() },
        ], // Total: $250
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [salaryItem, transferItem, rentItem, groceriesItem, coffeeItem],
        changes: [groceriesChange],
        accounts: [checking, savings, creditCard],
        categories: [incomeCategory, transferCategory, expenseCategory],
        forecastMonths: 1,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(1);

      // Expected header totals:
      // Income: $3000 (salary)
      expect(headers[0].inc).toBe(300000);

      // Expenses: $1200 (rent) + $250 (groceries - uses transaction total) + $50 (coffee) = $1500
      // Transfer is NOT included
      expect(headers[0].exp).toBe(-150000);

      // Diff: $3000 - $1500 = $1500
      expect(headers[0].diff).toBe(150000);

      // Verify running balances are also correct
      const eventsList = result.filter((e): e is FlowEvent => !isHeader(e));

      // After all events:
      // Checking: $2000 + $3000 (salary) - $500 (transfer out) - $1200 (rent) - $250 (groceries) = $3050
      const lastCheckingBalance = eventsList[eventsList.length - 1].totals.find(
        (t) => t.id === 'checking',
      )?.bal;
      expect(lastCheckingBalance).toBe(305000);

      // Savings: $500 + $500 (transfer in) = $1000
      const lastSavingsBalance = eventsList[eventsList.length - 1].totals.find(
        (t) => t.id === 'savings',
      )?.bal;
      expect(lastSavingsBalance).toBe(100000);

      // Credit Card: -$200 - $50 (coffee) = -$250
      const lastCCBalance = eventsList[eventsList.length - 1].totals.find(
        (t) => t.id === 'cc',
      )?.bal;
      expect(lastCCBalance).toBe(-25000);
    });

    it('should handle complex scenario with tracking flows across multiple periods', () => {
      const checking = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 100000,
        sort: 1,
      });
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
        sort: 1,
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
        sort: 2,
      });

      // January: Income $2000, Tracking expense budgeted $100 with $150 in transactions
      const janIncomeItem = createItem(
        checking,
        incomeCategory,
        [
          createSchedule({
            id: 'sch-jan-inc',
            amt: 200000,
            on: DateUtils.toDateAtNoon('2025-01-05'),
          }),
        ],
        { id: 'item-jan-inc', nm: 'Jan Salary' },
      );

      const janTrackingItem = createItem(
        checking,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-jan-trk',
            amt: 10000,
            on: DateUtils.toDateAtNoon('2025-01-20'),
          }),
        ],
        { id: 'item-jan-trk', nm: 'Jan Groceries', rng: true },
      );

      // February: Income $2000, Tracking expense budgeted $100 with $80 in transactions (under budget)
      const febIncomeItem = createItem(
        checking,
        incomeCategory,
        [
          createSchedule({
            id: 'sch-feb-inc',
            amt: 200000,
            on: DateUtils.toDateAtNoon('2025-02-05'),
          }),
        ],
        { id: 'item-feb-inc', nm: 'Feb Salary' },
      );

      const febTrackingItem = createItem(
        checking,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-feb-trk',
            amt: 10000,
            on: DateUtils.toDateAtNoon('2025-02-20'),
          }),
        ],
        { id: 'item-feb-trk', nm: 'Feb Groceries', rng: true },
      );

      const janChange: FlowEventChange = {
        id: 'change-jan',
        budgetId: 'budget-1',
        itemId: 'item-jan-trk',
        schId: 'sch-jan-trk',
        pos: 1,
        txs: [
          { id: 'tx-jan-1', amount: 8000, date: new Date() },
          { id: 'tx-jan-2', amount: 7000, date: new Date() },
        ], // Total: $150 (over budget)
        upd: new Date().toISOString(),
      };

      const febChange: FlowEventChange = {
        id: 'change-feb',
        budgetId: 'budget-1',
        itemId: 'item-feb-trk',
        schId: 'sch-feb-trk',
        pos: 1,
        txs: [
          { id: 'tx-feb-1', amount: 4000, date: new Date() },
          { id: 'tx-feb-2', amount: 4000, date: new Date() },
        ], // Total: $80 (under budget)
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [janIncomeItem, janTrackingItem, febIncomeItem, febTrackingItem],
        changes: [janChange, febChange],
        accounts: [checking],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 2,
      });

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(2);

      // January: Income $2000, Expenses $150 (uses max of budget $100 vs transactions $150)
      expect(headers[0].inc).toBe(200000);
      expect(headers[0].exp).toBe(-15000); // $150 (transactions > budget)
      expect(headers[0].diff).toBe(185000); // $2000 - $150 = $1850

      // February: Income $2000, Expenses $100 (uses budget $100, since transactions $80 < budget)
      expect(headers[1].inc).toBe(200000);
      expect(headers[1].exp).toBe(-10000); // $100 (budget > transactions)
      expect(headers[1].diff).toBe(190000); // $2000 - $100 = $1900
    });
  });

  describe('getEffectiveAmount', () => {
    it('should return budgeted amount when no transactions', () => {
      const account = createAccount({ id: 'checking', bal: 100000 });
      const category = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000, // $50
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        nm: 'Test Expense',
        rng: false, // Not tracking
      });

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const result = getEffectiveAmount(events[0]);
      expect(result).toBe(5000); // Returns budgeted amount
    });

    it('should return budgeted amount when tracking item has no transactions', () => {
      const account = createAccount({ id: 'checking', bal: 100000 });
      const category = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000, // $50
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        nm: 'Test Expense',
        rng: true, // Due Over a Date Range on
      });

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const result = getEffectiveAmount(events[0]);
      expect(result).toBe(5000); // Returns budgeted amount when no transactions
    });

    it('should return budgeted amount when transactions total is less than budget', () => {
      const account = createAccount({ id: 'checking', bal: 100000 });
      const category = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 10000, // $100 budget
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        nm: 'Test Expense',
        rng: true, // Due Over a Date Range on
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ], // Total: $70 (less than $100 budget)
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const result = getEffectiveAmount(events[0]);
      expect(result).toBe(10000); // Returns budget since it's higher
    });

    it('should return transaction total when it exceeds budget', () => {
      const account = createAccount({ id: 'checking', bal: 100000 });
      const category = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 10000, // $100 budget
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        nm: 'Test Expense',
        rng: true, // Due Over a Date Range on
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 6000, date: new Date() },
          { id: 'tx-2', amount: 7000, date: new Date() },
        ], // Total: $130 (exceeds $100 budget)
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const result = getEffectiveAmount(events[0]);
      expect(result).toBe(13000); // Returns transaction total since it's higher
    });

    it('should preserve sign for income flows', () => {
      const account = createAccount({ id: 'checking', bal: 100000 });
      const category = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
      });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 50000, // $500 budget
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        nm: 'Test Income',
        rng: true, // Due Over a Date Range on
      });

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 30000, date: new Date() },
          { id: 'tx-2', amount: 40000, date: new Date() },
        ], // Total: $700 (exceeds $500 budget)
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const result = getEffectiveAmount(events[0]);
      expect(result).toBe(70000); // Returns transaction total, preserving positive sign
    });
  });

  describe('calculateFlowRunningTotals', () => {
    it('should recalculate running totals correctly after filtering resolved events', () => {
      const account = createAccount({ id: 'checking', bal: 100000 }); // $1000
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Income',
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });

      // Create events: Income (resolved), Expense1, Expense2
      // The resolved income should be filtered out before recalculating
      const incomeSchedule = createSchedule({
        id: 'sch-income',
        amt: 200000, // $2000
        on: DateUtils.toDateAtNoon('2025-01-05'),
        res: [1], // Resolved
      });
      const expense1Schedule = createSchedule({
        id: 'sch-exp1',
        amt: 30000, // $300
        on: DateUtils.toDateAtNoon('2025-01-10'),
      });
      const expense2Schedule = createSchedule({
        id: 'sch-exp2',
        amt: 50000, // $500
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const incomeItem = createItem(account, incomeCategory, [incomeSchedule], {
        id: 'item-income',
        nm: 'Salary',
      });
      const expense1Item = createItem(
        account,
        expenseCategory,
        [expense1Schedule],
        {
          id: 'item-exp1',
          nm: 'Groceries',
        },
      );
      const expense2Item = createItem(
        account,
        expenseCategory,
        [expense2Schedule],
        {
          id: 'item-exp2',
          nm: 'Utilities',
        },
      );

      // Calculate all events (including resolved)
      const allEvents = calculateEventsWithTotals({
        flows: [incomeItem, expense1Item, expense2Item],
        changes: [],
        accounts: [account],
        categories: [incomeCategory, expenseCategory],
        forecastMonths: 1,
      });

      // All events should have totals that include the resolved income
      // Income first (sorted by type), then expenses
      const incomeEvent = allEvents.find((e) => e.nm === 'Salary');
      const exp1Event = allEvents.find((e) => e.nm === 'Groceries');
      const exp2Event = allEvents.find((e) => e.nm === 'Utilities');

      expect(incomeEvent).toBeDefined();
      expect(incomeEvent!.sts).toBe('R'); // Resolved

      // Before filtering: $1000 + $2000 = $3000 after income
      expect(getAccountBalance(incomeEvent!, account.id)).toBe(300000);
      // $3000 - $300 = $2700 after expense1
      expect(getAccountBalance(exp1Event!, account.id)).toBe(270000);
      // $2700 - $500 = $2200 after expense2
      expect(getAccountBalance(exp2Event!, account.id)).toBe(220000);

      // Filter out resolved events (simulating planner behavior)
      const nonResolvedEvents = allEvents.filter((e) => e.sts !== 'R');
      expect(nonResolvedEvents).toHaveLength(2); // Only the two expenses

      // Before recalculation, events still have old totals (with resolved income)
      expect(getAccountBalance(nonResolvedEvents[0], account.id)).toBe(270000);

      // Recalculate running totals without resolved events
      calculateFlowRunningTotals(nonResolvedEvents, [account]);

      // After recalculation: $1000 - $300 = $700 (no income!)
      expect(getAccountBalance(nonResolvedEvents[0], account.id)).toBe(70000);
      // $700 - $500 = $200
      expect(getAccountBalance(nonResolvedEvents[1], account.id)).toBe(20000);
    });

    it('should handle multiple accounts correctly when recalculating', () => {
      const checking = createAccount({
        id: 'checking',
        nm: 'Checking',
        bal: 100000,
        sort: 1,
      });
      const savings = createAccount({
        id: 'savings',
        nm: 'Savings',
        bal: 50000,
        sort: 2,
      });
      const transferCategory = createCategory({
        id: 'cat-xfr',
        typ: 'T',
        nm: 'Transfer',
      });
      const expenseCategory = createCategory({
        id: 'cat-exp',
        typ: 'E',
        nm: 'Expense',
      });

      // Transfer (resolved), then expense from checking
      const transferSchedule = createSchedule({
        id: 'sch-xfr',
        amt: 30000, // $300 transfer
        on: DateUtils.toDateAtNoon('2025-01-05'),
        res: [1], // Resolved
      });
      const expenseSchedule = createSchedule({
        id: 'sch-exp',
        amt: 20000, // $200 expense
        on: DateUtils.toDateAtNoon('2025-01-10'),
      });

      const transferItem = createItem(
        checking,
        transferCategory,
        [transferSchedule],
        {
          id: 'item-xfr',
          nm: 'To Savings',
          xfr: 'savings',
        },
      );
      const expenseItem = createItem(
        checking,
        expenseCategory,
        [expenseSchedule],
        {
          id: 'item-exp',
          nm: 'Groceries',
        },
      );

      const allEvents = calculateEventsWithTotals({
        flows: [transferItem, expenseItem],
        changes: [],
        accounts: [checking, savings],
        categories: [transferCategory, expenseCategory],
        forecastMonths: 1,
      });

      // With resolved transfer:
      // Checking: $1000 - $300 = $700, then - $200 = $500
      // Savings: $500 + $300 = $800

      // Filter out resolved
      const nonResolvedEvents = allEvents.filter((e) => e.sts !== 'R');
      expect(nonResolvedEvents).toHaveLength(1); // Only expense

      // Before recalculation, expense has totals including transfer
      expect(
        nonResolvedEvents[0].totals.find((t) => t.id === 'checking')?.bal,
      ).toBe(50000); // $500
      expect(
        nonResolvedEvents[0].totals.find((t) => t.id === 'savings')?.bal,
      ).toBe(80000); // $800

      // Recalculate
      calculateFlowRunningTotals(nonResolvedEvents, [checking, savings]);

      // After recalculation: No transfer, just expense
      // Checking: $1000 - $200 = $800
      // Savings: $500 (unchanged - no transfer)
      expect(
        nonResolvedEvents[0].totals.find((t) => t.id === 'checking')?.bal,
      ).toBe(80000);
      expect(
        nonResolvedEvents[0].totals.find((t) => t.id === 'savings')?.bal,
      ).toBe(50000);
    });

    it('should project only the REMAINING budget for tracking flows with transactions', () => {
      // `transactions.amount` rows are applied to account.bal at insert time
      // (see accountRepository.applyTransactionBalanceImpact). Forward
      // running-balance projection must therefore subtract only what's left
      // of the budget — projecting the full budgeted amount on top of an
      // already-debited account.bal would double-count.
      const account = createAccount({ id: 'checking', bal: 97000 }); // $970 — already reflects -$30 from inserts
      const expenseCategory = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 5000, // Budgeted $50
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Groceries',
        rng: true,
      });

      // Two transactions totaling $30 — already applied to account.bal.
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 1000, date: new Date() },
          { id: 'tx-2', amount: 2000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const eventsCopy = events.map((e) => ({
        ...e,
        totals: e.totals.map((t) => ({ ...t })),
      }));
      eventsCopy[0].totals[0].bal = 999999;

      calculateFlowRunningTotals(eventsCopy, [account]);

      // Remaining = max(0, $50 - $30) = $20. Running balance = $970 - $20 = $950.
      expect(eventsCopy[0].totals[0].bal).toBe(95000);
    });

    it('should project zero remaining for tracking flows where transactions met or exceeded the budget', () => {
      // When transactions on an active event already match or exceed the
      // budget, there's no future projection to apply — account.bal already
      // reflects the full (over-)spend.
      const account = createAccount({ id: 'checking', bal: 93000 }); // $930 — already reflects -$70 of inserts
      const expenseCategory = createCategory({ typ: 'E' });

      const schedule = createSchedule({
        id: 'sch-trk',
        amt: 5000, // Budgeted $50
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });

      const item = createItem(account, expenseCategory, [schedule], {
        nm: 'Groceries',
        rng: true,
      });

      // Transactions total $70 (over budget) — already applied.
      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 3000, date: new Date() },
          { id: 'tx-2', amount: 4000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      const eventsCopy = events.map((e) => ({
        ...e,
        totals: e.totals.map((t) => ({ ...t })),
      }));
      calculateFlowRunningTotals(eventsCopy, [account]);

      // Remaining = max(0, $50 - $70) = $0. Running balance unchanged at $930.
      expect(eventsCopy[0].totals[0].bal).toBe(93000);
    });

    it('should return empty array for empty events', () => {
      const account = createAccount();
      const result = calculateFlowRunningTotals([], [account]);
      expect(result).toEqual([]);
    });

    it('should update event indices correctly', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ typ: 'E' });

      const item1 = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-1',
            amt: 1000,
            on: DateUtils.toDateAtNoon('2025-01-10'),
          }),
        ],
        { id: 'item-1', nm: 'First' },
      );
      const item2 = createItem(
        account,
        expenseCategory,
        [
          createSchedule({
            id: 'sch-2',
            amt: 2000,
            on: DateUtils.toDateAtNoon('2025-01-20'),
          }),
        ],
        { id: 'item-2', nm: 'Second' },
      );

      const events = calculateEventsWithTotals({
        flows: [item1, item2],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 1,
      });

      // Original indices
      expect(events[0].index).toBe(0);
      expect(events[1].index).toBe(1);

      // Mess up indices
      events[0].index = 99;
      events[1].index = 99;

      // Recalculate
      calculateFlowRunningTotals(events, [account]);

      // Indices should be fixed
      expect(events[0].index).toBe(0);
      expect(events[1].index).toBe(1);
    });
  });

  /**
   * Computed amount fields populated by createEvent. Contract documented
   * on FlowEventSchema. These tests pin down the rule so a regression in
   * the calculator is caught before it propagates to the planner cell,
   * the calendar, the running totals, or any chart.
   *
   *   txTotal = Σ|tx.amount|, unsigned (0 if no txs)
   *   effAmt  = sign × max(|amt|, txTotal)         when tracking & has txs
   *           = amt                                otherwise
   *   remAmt  = sign × max(0, |amt| − txTotal)     when tracking & has txs
   *           = amt                                otherwise
   *   actAmt  = remAmt                             (resolved events get
   *                                                 actAmt overridden by
   *                                                 the history merge layer
   *                                                 in chartDataMerger /
   *                                                 useChartDataWithHistory)
   */
  describe('Computed amount fields (effAmt / remAmt / actAmt / txTotal)', () => {
    it('non-tracking expense: all four amounts collapse to amt; txTotal is 0', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ amt: 5000 });
      const item = createItem(account, category, [schedule], { rng: false });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.amt).toBe(5000);
      expect(e.effAmt).toBe(5000);
      expect(e.remAmt).toBe(5000);
      expect(e.actAmt).toBe(5000);
      expect(e.txTotal).toBe(0);
    });

    it('tracking expense with no transactions: same as non-tracking', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ amt: 10000 });
      const item = createItem(account, category, [schedule], { rng: true });

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.effAmt).toBe(10000);
      expect(e.remAmt).toBe(10000);
      expect(e.actAmt).toBe(10000);
      expect(e.txTotal).toBe(0);
    });

    it('tracking expense under budget: effAmt=budget, remAmt=budget−txs, actAmt=remAmt, txTotal=Σ', () => {
      // $100 budget, $30 of transactions → $70 remaining, $100 effective
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 10000, // $100
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        rng: true,
      });
      const change: FlowEventChange = {
        id: 'c-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 1000, date: new Date() },
          { id: 'tx-2', amount: 2000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.amt).toBe(10000); // budget
      expect(e.txTotal).toBe(3000); // $30 spent
      // For an expense, sign is negative; budget magnitudes used in math.
      expect(e.effAmt).toBe(10000); // max(|100|, 30) = 100
      expect(e.remAmt).toBe(7000); // max(0, |100| − 30) = 70
      expect(e.actAmt).toBe(7000); // = remAmt (unresolved)
    });

    it('tracking expense over budget: effAmt=txs, remAmt=0, actAmt=0, txTotal=Σ', () => {
      // $100 budget, $300 of transactions → $0 remaining, $300 effective (overspend visible)
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 10000, // $100
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        rng: true,
      });
      const change: FlowEventChange = {
        id: 'c-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [
          { id: 'tx-1', amount: 15000, date: new Date() },
          { id: 'tx-2', amount: 15000, date: new Date() },
        ],
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.txTotal).toBe(30000); // $300 spent
      expect(e.effAmt).toBe(30000); // max(|100|, 300) = 300 — overspend visible in spending charts
      expect(e.remAmt).toBe(0); // max(0, |100| − 300) = 0 — nothing left to project
      expect(e.actAmt).toBe(0); // = remAmt (unresolved)
    });

    it('tracking expense at budget: remAmt and actAmt are exactly 0', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000,
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        rng: true,
      });
      const change: FlowEventChange = {
        id: 'c-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [{ id: 'tx-1', amount: 5000, date: new Date() }],
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.txTotal).toBe(5000);
      expect(e.effAmt).toBe(5000);
      expect(e.remAmt).toBe(0);
      expect(e.actAmt).toBe(0);
    });

    it('tracking income with txs under budget: positive sign preserved', () => {
      // Income $1000 budget, $300 received so far. Income amt is positive,
      // so effAmt and remAmt stay positive.
      const account = createAccount();
      const category = createCategory({ typ: 'I', nm: 'Salary' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 100000, // $1000 income
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        rng: true,
      });
      const change: FlowEventChange = {
        id: 'c-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        txs: [{ id: 'tx-1', amount: 30000, date: new Date() }],
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.amt).toBe(100000);
      expect(e.txTotal).toBe(30000);
      expect(e.effAmt).toBe(100000); // +max(1000, 300) = +1000
      expect(e.remAmt).toBe(70000); // +max(0, 1000 − 300) = +700
      expect(e.actAmt).toBe(70000);
    });

    it('change.amt override flows through to all four amount fields', () => {
      // Budget $50 from schedule, but change.amt overrides to $200.
      // The override is what populates event.amt before the field math runs.
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-1',
        amt: 5000, // $50
        on: DateUtils.toDateAtNoon('2025-01-15'),
      });
      const item = createItem(account, category, [schedule], {
        id: 'item-1',
        rng: false,
      });
      const change: FlowEventChange = {
        id: 'c-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: 'sch-1',
        pos: 1,
        amt: 20000, // override to $200
        upd: new Date().toISOString(),
      };

      const events = calculateFlowEvents({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      });

      const e = events[0];
      expect(e.amt).toBe(20000);
      expect(e.effAmt).toBe(20000);
      expect(e.remAmt).toBe(20000);
      expect(e.actAmt).toBe(20000);
    });
  });

  describe('FlowEventChange account and category overrides', () => {
    it('should move balance impact to the new account when change.act is set', () => {
      const accountA = createAccount({
        id: 'account-1',
        nm: 'Checking',
        bal: 100000,
      });
      const accountB = createAccount({
        id: 'account-2',
        nm: 'Savings',
        bal: 50000,
      });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-act', amt: 10000 });
      const item = createItem(accountA, category, [schedule]);

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        act: accountB.id,
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [accountA, accountB],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events).toHaveLength(1);
      expect(events[0].item.account.id).toBe(accountB.id);
      // Expense hits the overridden account, original account untouched
      expect(getAccountBalance(events[0], accountB.id)).toBe(40000);
      expect(getAccountBalance(events[0], accountA.id)).toBe(100000);
    });

    it('should keep the original account when change.act references an unknown account', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-act-bad', amt: 10000 });
      const item = createItem(account, category, [schedule]);

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        act: 'missing-account',
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events[0].item.account.id).toBe(account.id);
      expect(getAccountBalance(events[0], account.id)).toBe(90000);
    });

    it('should flip the balance direction when change.cat switches expense to income', () => {
      const account = createAccount({ bal: 100000 });
      const expenseCategory = createCategory({ id: 'cat-exp', typ: 'E' });
      const incomeCategory = createCategory({
        id: 'cat-inc',
        typ: 'I',
        nm: 'Salary',
      });
      const schedule = createSchedule({ id: 'sch-cat', amt: 10000 });
      const item = createItem(account, expenseCategory, [schedule]);

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        cat: incomeCategory.id,
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [expenseCategory, incomeCategory],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events[0].item.category.id).toBe(incomeCategory.id);
      // Treated as income now: balance goes up instead of down
      expect(getAccountBalance(events[0], account.id)).toBe(110000);
    });

    it('should keep the original category when change.cat references an unknown category', () => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({ id: 'sch-cat-bad', amt: 10000 });
      const item = createItem(account, category, [schedule]);

      const change: FlowEventChange = {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 1,
        cat: 'missing-category',
        upd: new Date().toISOString(),
      };

      const result = calculateEventsWithTotals({
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const events = getEvents(result);
      expect(events[0].item.category.id).toBe(category.id);
      expect(getAccountBalance(events[0], account.id)).toBe(90000);
    });
  });

  describe('Schedule generation first-occurrence handling', () => {
    it('should wrap to the next week when the begin date is after all scheduled weekdays', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Begin on Friday 2025-01-03; schedule is Mondays only (dys 1-based, 2 = Monday)
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: true,
        dys: [2],
        beg: DateUtils.toDateAtNoon('2025-01-03'),
        end: DateUtils.toDateAtNoon('2025-01-31'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      // Mondays in range after wrap: Jan 6, 13, 20, 27
      expect(events).toHaveLength(4);
      expect(events[0].dueOn.getTime()).toBe(
        DateUtils.toDateAtNoon('2025-01-06').getTime(),
      );
      events.forEach((e) => expect(e.dueOn.getDay()).toBe(1));
    });

    it('should skip first-week days that fall before the begin date', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Begin Wednesday 2025-01-08; schedule Mondays and Fridays (2 and 6)
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: true,
        dys: [2, 6],
        beg: DateUtils.toDateAtNoon('2025-01-08'),
        end: DateUtils.toDateAtNoon('2025-01-18'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      // Monday Jan 6 is before the begin date and must be skipped:
      // Fri Jan 10, Mon Jan 13, Fri Jan 17
      const dates = events.map((e) => e.dueOn.getTime());
      expect(dates).toEqual([
        DateUtils.toDateAtNoon('2025-01-10').getTime(),
        DateUtils.toDateAtNoon('2025-01-13').getTime(),
        DateUtils.toDateAtNoon('2025-01-17').getTime(),
      ]);
    });

    it('should wrap to the next month when the begin date is after all scheduled dates', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Begin Jan 20; schedule runs on the 5th only
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: false,
        dts: [5],
        beg: DateUtils.toDateAtNoon('2025-01-20'),
        end: DateUtils.toDateAtNoon('2025-03-31'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const dates = events.map((e) => e.dueOn.getTime());
      expect(dates).toEqual([
        DateUtils.toDateAtNoon('2025-02-05').getTime(),
        DateUtils.toDateAtNoon('2025-03-05').getTime(),
      ]);
    });

    it('should skip first-month dates that fall before the begin date', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Begin Jan 10; schedule runs on the 5th and 15th
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: false,
        dts: [5, 15],
        beg: DateUtils.toDateAtNoon('2025-01-10'),
        end: DateUtils.toDateAtNoon('2025-02-28'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const dates = events.map((e) => e.dueOn.getTime());
      expect(dates).toEqual([
        DateUtils.toDateAtNoon('2025-01-15').getTime(),
        DateUtils.toDateAtNoon('2025-02-05').getTime(),
        DateUtils.toDateAtNoon('2025-02-15').getTime(),
      ]);
    });

    it('should generate last-day-of-month events with the day 32 indicator', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: false,
        dts: [32],
        beg: DateUtils.toDateAtNoon('2025-01-20'),
        end: DateUtils.toDateAtNoon('2025-04-30'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const dates = events.map((e) => e.dueOn.getTime());
      expect(dates).toEqual([
        DateUtils.toDateAtNoon('2025-01-31').getTime(),
        DateUtils.toDateAtNoon('2025-02-28').getTime(),
        DateUtils.toDateAtNoon('2025-03-31').getTime(),
        DateUtils.toDateAtNoon('2025-04-30').getTime(),
      ]);
    });

    it('should not skip the day 32 indicator in the first month even when numerically smaller dates are skipped', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Begin Jan 20: the 15th has passed (skipped) but month end must still fire
      const schedule = createSchedule({
        amt: 1000,
        rep: true,
        weekly: false,
        dts: [15, 32],
        beg: DateUtils.toDateAtNoon('2025-01-20'),
        end: DateUtils.toDateAtNoon('2025-02-28'),
      });
      const item = createItem(account, category, [schedule]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      const dates = events.map((e) => e.dueOn.getTime());
      expect(dates).toEqual([
        DateUtils.toDateAtNoon('2025-01-31').getTime(),
        DateUtils.toDateAtNoon('2025-02-15').getTime(),
        DateUtils.toDateAtNoon('2025-02-28').getTime(),
      ]);
    });
  });

  describe('Event sorting tie-breakers (same date)', () => {
    const sameDay = '2025-03-10';

    function buildTwoFlows(
      overridesA: Partial<Flow>,
      overridesB: Partial<Flow>,
      categoryA: Category,
      categoryB: Category,
      account: Account,
    ): Flow[] {
      const schedA = createSchedule({
        id: 'sch-a',
        amt: 1000,
        on: DateUtils.toDateAtNoon(sameDay),
      });
      const schedB = createSchedule({
        id: 'sch-b',
        amt: 2000,
        on: DateUtils.toDateAtNoon(sameDay),
      });
      return [
        createItem(account, categoryA, [schedA], {
          id: 'item-a',
          ...overridesA,
        }),
        createItem(account, categoryB, [schedB], {
          id: 'item-b',
          ...overridesB,
        }),
      ];
    }

    it('should order events by change.sort override before any other tie-breaker', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const flows = buildTwoFlows(
        { nm: 'Alpha' },
        { nm: 'Beta' },
        category,
        category,
        account,
      );

      // Reverse alphabetical order via sort overrides
      const changes: FlowEventChange[] = [
        {
          id: 'chg-a',
          budgetId: 'budget-1',
          itemId: 'item-a',
          schId: 'sch-a',
          pos: 1,
          sort: 10,
          upd: new Date().toISOString(),
        },
        {
          id: 'chg-b',
          budgetId: 'budget-1',
          itemId: 'item-b',
          schId: 'sch-b',
          pos: 1,
          sort: 5,
          upd: new Date().toISOString(),
        },
      ];

      const events = calculateFlowEvents({
        flows,
        changes,
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events.map((e) => e.nm)).toEqual(['Beta', 'Alpha']);
    });

    it('should fall back to category sort order when item sort ties', () => {
      const account = createAccount();
      const categoryLate = createCategory({
        id: 'cat-late',
        typ: 'E',
        sort: 2,
      });
      const categoryEarly = createCategory({
        id: 'cat-early',
        typ: 'E',
        sort: 1,
        nm: 'Utilities',
      });
      const flows = buildTwoFlows(
        { nm: 'Alpha' },
        { nm: 'Beta' },
        categoryLate,
        categoryEarly,
        account,
      );

      // Equalize item sort so the category sort decides
      const changes: FlowEventChange[] = [
        {
          id: 'chg-a',
          budgetId: 'budget-1',
          itemId: 'item-a',
          schId: 'sch-a',
          pos: 1,
          sort: 5,
          upd: new Date().toISOString(),
        },
        {
          id: 'chg-b',
          budgetId: 'budget-1',
          itemId: 'item-b',
          schId: 'sch-b',
          pos: 1,
          sort: 5,
          upd: new Date().toISOString(),
        },
      ];

      const events = calculateFlowEvents({
        flows,
        changes,
        accounts: [account],
        categories: [categoryLate, categoryEarly],
        forecastMonths: 12,
      });

      // Beta is in the category with the lower sort value
      expect(events.map((e) => e.nm)).toEqual(['Beta', 'Alpha']);
    });

    it('should fall back to name comparison honoring change.nm when sorts tie', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const flows = buildTwoFlows(
        { nm: 'Middle' },
        { nm: 'Zebra' },
        category,
        category,
        account,
      );

      const changes: FlowEventChange[] = [
        {
          id: 'chg-a',
          budgetId: 'budget-1',
          itemId: 'item-a',
          schId: 'sch-a',
          pos: 1,
          sort: 5,
          upd: new Date().toISOString(),
        },
        {
          id: 'chg-b',
          budgetId: 'budget-1',
          itemId: 'item-b',
          schId: 'sch-b',
          pos: 1,
          sort: 5,
          // Renames Zebra so it now sorts first alphabetically
          nm: 'Aardvark',
          upd: new Date().toISOString(),
        },
      ];

      const events = calculateFlowEvents({
        flows,
        changes,
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events.map((e) => e.nm)).toEqual(['Aardvark', 'Middle']);
    });

    it('should use position as the final tie-breaker for identical events', () => {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      // Two one-time schedules on the same item and day; startPos staggers the
      // display positions so the comparator has a deterministic final order
      const schedA = createSchedule({
        id: 'sch-pos-2',
        amt: 1000,
        on: DateUtils.toDateAtNoon(sameDay),
        startPos: 2,
      });
      const schedB = createSchedule({
        id: 'sch-pos-1',
        amt: 1000,
        on: DateUtils.toDateAtNoon(sameDay),
        startPos: 1,
      });
      const item = createItem(account, category, [schedA, schedB]);

      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });

      expect(events.map((e) => e.pos)).toEqual([1, 2]);
    });
  });

  describe('addFlowPlannerHeaders header types', () => {
    function buildEventsOn(
      dates: Array<{ on: string; typ: 'I' | 'E'; amt?: number }>,
    ): FlowEvent[] {
      const account = createAccount();
      const income = createCategory({ id: 'cat-i', typ: 'I', nm: 'Income' });
      const expense = createCategory({ id: 'cat-e', typ: 'E', nm: 'Expense' });
      const flows = dates.map((d, i) =>
        createItem(
          account,
          d.typ === 'I' ? income : expense,
          [
            createSchedule({
              id: `sch-${i}`,
              amt: d.amt ?? 1000,
              on: DateUtils.toDateAtNoon(d.on),
            }),
          ],
          { id: `item-${i}`, nm: `Flow ${i}` },
        ),
      );
      return calculateFlowEvents({
        flows,
        changes: [],
        accounts: [account],
        categories: [income, expense],
        forecastMonths: 12,
      });
    }

    function getHeaders(
      result: (FlowEvent | FlowEventHeader)[],
    ): FlowEventHeader[] {
      return result.filter((e): e is FlowEventHeader => e.header === true);
    }

    it('should create week headers for events in different weeks', () => {
      const events = buildEventsOn([
        { on: '2025-01-01', typ: 'E' },
        { on: '2025-01-08', typ: 'E' },
      ]);
      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Week);
      const headers = getHeaders(result);
      expect(headers).toHaveLength(2);
      headers.forEach((h) => expect(h.id.startsWith('week-')).toBe(true));
    });

    it('should create quarterly headers for events in different quarters', () => {
      const events = buildEventsOn([
        { on: '2025-01-15', typ: 'E' },
        { on: '2025-04-15', typ: 'E' },
      ]);
      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Quarterly);
      const headers = getHeaders(result);
      expect(headers).toHaveLength(2);
      headers.forEach((h) => expect(h.id.startsWith('quarter-')).toBe(true));
    });

    it('should create yearly headers for events in different years', () => {
      const events = buildEventsOn([
        { on: '2025-06-01', typ: 'E' },
        { on: '2026-06-01', typ: 'E' },
      ]);
      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Yearly);
      const headers = getHeaders(result);
      expect(headers).toHaveLength(2);
      headers.forEach((h) => expect(h.id.startsWith('year-')).toBe(true));
    });

    it('should start pay period headers on income dates and accumulate totals until the next income', () => {
      const events = buildEventsOn([
        { on: '2025-01-01', typ: 'I', amt: 100000 },
        { on: '2025-01-01', typ: 'E', amt: 30000 },
        { on: '2025-01-20', typ: 'E', amt: 20000 },
        { on: '2025-02-01', typ: 'I', amt: 110000 },
      ]);
      const result = addFlowPlannerHeaders(events, PlannerHeaderType.PayPeriod);
      const headers = getHeaders(result);

      expect(headers).toHaveLength(2);
      headers.forEach((h) => expect(h.id.startsWith('pay-')).toBe(true));

      // First pay period: income 100000, expenses 30000 + 20000
      expect(headers[0].inc).toBe(100000);
      expect(headers[0].exp).toBe(-50000);
      expect(headers[0].diff).toBe(50000);

      // Second pay period: income only
      expect(headers[1].inc).toBe(110000);
      expect(headers[1].exp).toBe(0);
      expect(headers[1].diff).toBe(110000);
    });

    it('should leave events before the first income outside any pay period header', () => {
      const events = buildEventsOn([
        { on: '2025-01-05', typ: 'E', amt: 5000 },
        { on: '2025-01-15', typ: 'I', amt: 100000 },
      ]);
      const result = addFlowPlannerHeaders(events, PlannerHeaderType.PayPeriod);

      // The expense comes first with no header above it
      expect(result[0].header).toBe(false);
      expect((result[0] as FlowEvent).item.category.typ).toBe('E');
      expect(result[1].header).toBe(true);

      const headers = getHeaders(result);
      expect(headers).toHaveLength(1);
      // The early expense is not counted in the pay period that starts later
      expect(headers[0].inc).toBe(100000);
      expect(headers[0].exp).toBe(0);
    });

    it('should return events unchanged for an unknown header type', () => {
      const events = buildEventsOn([{ on: '2025-01-15', typ: 'E' }]);
      const result = addFlowPlannerHeaders(events, 999);
      expect(result).toHaveLength(1);
      expect(result[0].header).toBe(false);
    });

    it('should skip header creation for events with an invalid payOn date', () => {
      const events = buildEventsOn([{ on: '2025-01-15', typ: 'E' }]);
      events[0].payOn = new Date(NaN);

      const result = addFlowPlannerHeaders(events, PlannerHeaderType.Month);

      // No header could be derived; the event itself is still present
      expect(getHeaders(result)).toHaveLength(0);
      expect(result).toHaveLength(1);
      expect(result[0].header).toBe(false);
    });
  });

  describe('Event date range calculation (repeating schedules)', () => {
    function trackedEvents(schedule: Schedule): FlowEvent[] {
      const account = createAccount();
      const category = createCategory({ typ: 'E' });
      const item = createItem(account, category, [schedule], { rng: true });
      return calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
        forecastMonths: 12,
      });
    }

    it('should span one week for weekly tracking schedules', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: true,
          dys: [6], // Friday
          beg: DateUtils.toDateAtNoon('2025-01-03'),
          end: DateUtils.toDateAtNoon('2025-01-09'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-01-03');
      expect(events[0].periodEnd).toBe('2025-01-09');
    });

    it('should span N weeks for every-N-weeks tracking schedules', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: true,
          evy: 2,
          dys: [6],
          beg: DateUtils.toDateAtNoon('2025-01-03'),
          end: DateUtils.toDateAtNoon('2025-01-09'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-01-03');
      expect(events[0].periodEnd).toBe('2025-01-16');
    });

    it('should end the day before the next occurrence for single-day monthly schedules', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          dts: [10],
          beg: DateUtils.toDateAtNoon('2025-01-01'),
          end: DateUtils.toDateAtNoon('2025-01-31'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-01-10');
      expect(events[0].periodEnd).toBe('2025-02-09');
    });

    it('should clamp the next occurrence for day-31 schedules into shorter months', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          dts: [31],
          beg: DateUtils.toDateAtNoon('2025-01-01'),
          end: DateUtils.toDateAtNoon('2025-01-31'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-01-31');
      // Next occurrence clamps to Feb 28, so the period ends Feb 27.
      // Regression: month arithmetic on day 31 used to overflow into March.
      expect(events[0].periodEnd).toBe('2025-02-27');
    });

    it('should end the day before the next month-end for day-32 (last day) schedules', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          dts: [32],
          beg: DateUtils.toDateAtNoon('2025-01-01'),
          end: DateUtils.toDateAtNoon('2025-01-31'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-01-31');
      // Next occurrence is the last day of February (Feb 28), so period ends Feb 27.
      // Regression: month arithmetic on day 31 used to overflow into March.
      expect(events[0].periodEnd).toBe('2025-02-27');
    });

    it('should split the month between the dates of a multi-day monthly schedule', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          dts: [1, 15],
          beg: DateUtils.toDateAtNoon('2025-01-01'),
          end: DateUtils.toDateAtNoon('2025-01-31'),
        }),
      );
      expect(events).toHaveLength(2);
      // Each event ends the day before the next one, so a purchase in the
      // month belongs to exactly one of them. These used to both claim the
      // whole calendar month, leaving mid-month spending unattributable.
      expect(events[0].periodStart).toBe('2025-01-01');
      expect(events[0].periodEnd).toBe('2025-01-14');
      expect(events[1].periodStart).toBe('2025-01-15');
      expect(events[1].periodEnd).toBe('2025-01-31');
    });

    it('should extend N months minus one day for every-N-months multi-day schedules', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          evy: 3,
          dts: [1, 15],
          beg: DateUtils.toDateAtNoon('2025-01-01'),
          end: DateUtils.toDateAtNoon('2025-01-15'),
        }),
      );
      expect(events).toHaveLength(2);
      // The next occurrence after Jan 15 is the first selected date of the
      // next active month (Apr 1), so this event owns the skipped months.
      expect(events[1].periodStart).toBe('2025-01-15');
      expect(events[1].periodEnd).toBe('2025-03-31');
    });

    it('should clamp every-N-months periods that start on day 31', () => {
      const events = trackedEvents(
        createSchedule({
          amt: 5000,
          rep: true,
          weekly: false,
          evy: 2,
          dts: [15, 31],
          beg: DateUtils.toDateAtNoon('2025-12-16'),
          end: DateUtils.toDateAtNoon('2025-12-31'),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0].periodStart).toBe('2025-12-31');
      // Nothing is selected later in December, so the next occurrence is the
      // FIRST selected date of the next active month (Feb 15), not this date
      // two months on. Regression: month arithmetic on day 31 used to
      // overflow into March.
      expect(events[0].periodEnd).toBe('2026-02-14');
    });
  });

  describe('startDate floor (forward-only digest path)', () => {
    // A monthly schedule that started well in the past, with a RESOLVED
    // occurrence (pos 3) and an amount-override change (pos 4). Flooring must
    // drop earlier occurrences WITHOUT shifting positions, so the resolution
    // and the change still land on pos 3 and pos 4. A naive "start later" that
    // reset the per-schedule counter would mis-match both.
    const buildParams = (): Parameters<typeof calculateFlowEvents>[0] => {
      const account = createAccount({ bal: 100000 });
      const category = createCategory({ typ: 'E' });
      const schedule = createSchedule({
        id: 'sch-floor',
        amt: 5000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: DateUtils.toDateAtNoon('2024-01-15'),
        res: [3], // 3rd occurrence (2024-03-15) is resolved
        del: [],
        startPos: 1,
      });
      const item = createItem(account, category, [schedule], { nm: 'Rent' });
      const change: FlowEventChange = {
        id: 'change-floor',
        budgetId: 'budget-1',
        itemId: item.id,
        schId: schedule.id,
        pos: 4, // 4th occurrence (2024-04-15) amount override
        amt: 99999,
        upd: new Date().toISOString(),
      };
      return {
        flows: [item],
        changes: [change],
        accounts: [account],
        categories: [category],
        forecastMonths: 1,
      };
    };

    const project = (e: FlowEvent) => ({
      pos: e.pos,
      sts: e.sts,
      amt: e.amt,
      dueOn: e.dueOn.toISOString(),
    });

    it('keeps positions, resolution and change overrides when flooring earlier occurrences', () => {
      const params = buildParams();
      const startDate = DateUtils.toDateAtNoon('2024-03-01');

      const full = getEvents(calculateFlowEvents(params));
      const floored = getEvents(calculateFlowEvents({ ...params, startDate }));

      // The floored result is exactly the suffix of the full result from the
      // floor date onward - identical positions, statuses and amounts.
      const expected = full.filter(
        (e) => e.dueOn.getTime() >= startDate.getTime(),
      );
      expect(floored.map(project)).toEqual(expected.map(project));

      // The full run starts at pos 1; the floored run starts at the resolved
      // pos 3 (NOT reset to 1), with its resolution intact.
      expect(full[0].pos).toBe(1);
      expect(floored[0].pos).toBe(3);
      expect(floored[0].sts).toBe('R');

      // No occurrence before the floor leaks through.
      expect(
        floored.every((e) => e.dueOn.getTime() >= startDate.getTime()),
      ).toBe(true);

      // The change at pos 4 still applies to the correct occurrence.
      expect(floored.find((e) => e.pos === 4)?.amt).toBe(99999);
    });

    it('is a no-op when startDate precedes every occurrence', () => {
      const params = buildParams();
      const full = getEvents(calculateFlowEvents(params));
      const floored = getEvents(
        calculateFlowEvents({
          ...params,
          startDate: DateUtils.toDateAtNoon('2020-01-01'),
        }),
      );
      expect(floored.map(project)).toEqual(full.map(project));
    });
  });
});
