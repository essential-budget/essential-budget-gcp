import { describe, test, expect } from 'bun:test';
import type { DataChangeEvent } from '../../types/events';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset (fallback for a bare `bun test`).
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { createBudgetRepository } = await import('../budget.repository');

/**
 * Receipt-based budgeting slice 1 (plan 2026-08-06, D2): budgets carry a
 * receipts_first mode flag, set only at creation. These tests pin the
 * repository seam: create() persists the flag and returns it, the read
 * paths (findByUserId / findById) select and map it, and classic budgets
 * (flag false) keep their exact previous wire shape (no receiptsFirst key).
 */

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FIREBASE_UID = 'firebase-uid-receipts-first';

/**
 * Sequenced mock sql client: each non-empty tagged-template call captures its
 * query text and shifts the next queued result. Empty templates (the
 * `this.sqlClient\`\`` fragments findById interpolates) are structural, not
 * queries; they return an inert marker without consuming the queue.
 */
function makeSequencedMockSql(resultQueue: unknown[][]) {
  const captured: string[] = [];
  const mockSql = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join('$');
    if (text.trim() === '') {
      return '';
    }
    captured.push(text);
    const next = resultQueue.shift();
    if (next === undefined) {
      throw new Error(`mock sql exhausted; unexpected query: ${text}`);
    }
    return Promise.resolve(next);
  };
  return { mockSql, captured };
}

function makeCreatedRow(receiptsFirst: boolean) {
  return {
    id: BUDGET,
    name: 'My Budget',
    currency: 'USD',
    is_ai_generated: false,
    is_integrated_ai: false,
    receipts_first: receiptsFirst,
    theme_id: null,
    icon_set_id: null,
    version: 1,
    updated_at: new Date('2026-08-06T12:00:00Z'),
  };
}

/** create()'s SQL sequence after the INSERT (email, access, settings, log). */
function createFollowupResults(): unknown[][] {
  return [
    [{ email: 'user@example.com' }], // SELECT email FROM users
    [], // INSERT INTO budget_access
    [], // UPDATE user_settings
    [], // INSERT INTO budget_creation_log
  ];
}

describe('BudgetRepository.create (receipts_first, D2)', () => {
  test('persists the flag and returns receiptsFirst: true', async () => {
    const { mockSql, captured } = makeSequencedMockSql([
      [makeCreatedRow(true)],
      ...createFollowupResults(),
    ]);
    const eventQueue: DataChangeEvent[] = [];
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
      eventQueue,
      firebaseUid: FIREBASE_UID,
    });

    const budget = await repo.create(USER, {
      nm: 'My Budget',
      receiptsFirst: true,
    });

    expect(budget.receiptsFirst).toBe(true);
    // The INSERT actually writes the column (not just echoes the input back).
    const insert = captured[0];
    expect(insert).toContain('INSERT INTO budgets');
    expect(insert).toContain('receipts_first');
    // The SSE created-event carries the flag so clients render the
    // receipts-first mode without a refetch.
    expect(eventQueue).toHaveLength(1);
    const event = eventQueue[0] as DataChangeEvent & {
      data: { receiptsFirst?: boolean };
    };
    expect(event.eventType).toBe('budget');
    expect(event.data.receiptsFirst).toBe(true);
  });

  test('classic create (flag omitted) keeps the previous wire shape', async () => {
    const { mockSql, captured } = makeSequencedMockSql([
      [makeCreatedRow(false)],
      ...createFollowupResults(),
    ]);
    const eventQueue: DataChangeEvent[] = [];
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
      eventQueue,
      firebaseUid: FIREBASE_UID,
    });

    const budget = await repo.create(USER, { nm: 'My Budget' });

    // Omit-when-false, same convention as ai / int / plaid.
    expect('receiptsFirst' in budget).toBe(false);
    expect(captured[0]).toContain('receipts_first');
    const event = eventQueue[0] as DataChangeEvent & {
      data: { receiptsFirst?: boolean };
    };
    expect('receiptsFirst' in event.data).toBe(false);
  });
});

function makeListRow(receiptsFirst: boolean) {
  return {
    id: BUDGET,
    name: 'My Budget',
    currency: 'USD',
    sort_order: 1,
    is_ai_generated: false,
    is_integrated_ai: false,
    receipts_first: receiptsFirst,
    share_count: 0,
    user_permission: 'owner',
    share_details_visible_to_all: false,
    access_type: 1,
    plaid_data_present: false,
    theme_id: null,
    theme_name: null,
    icon_set_id: null,
    icon_set_name: null,
    version: 3,
    updated_at: new Date('2026-08-06T12:00:00Z'),
    has_premium_owner: true,
    shared_by_name: null,
  };
}

describe('BudgetRepository.findByUserId (receipts_first read path)', () => {
  test('selects the flag in both list branches and maps it when true', async () => {
    const { mockSql, captured } = makeSequencedMockSql([[makeListRow(true)]]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    const budgets = await repo.findByUserId(USER);

    expect(budgets).toHaveLength(1);
    expect(budgets[0].receiptsFirst).toBe(true);
    // Both CTE branches (owned/shared + public-subscription) select the flag,
    // so a receipts-first budget shows its mode from every access path.
    const query = captured[0];
    const selections = query.match(/b\.receipts_first/g) ?? [];
    expect(selections.length).toBe(2);
  });

  test('classic budgets stay bit-identical (no receiptsFirst key)', async () => {
    const { mockSql } = makeSequencedMockSql([[makeListRow(false)]]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    const budgets = await repo.findByUserId(USER);

    expect('receiptsFirst' in budgets[0]).toBe(false);
  });
});

function makeFindByIdRow(receiptsFirst: boolean) {
  return {
    id: BUDGET,
    name: 'My Budget',
    currency: 'USD',
    is_ai_generated: false,
    is_integrated_ai: false,
    receipts_first: receiptsFirst,
    share_details_visible_to_all: false,
    access_type: 1,
    plaid_data_present: false,
    theme_id: null,
    theme_name: null,
    icon_set_id: null,
    icon_set_name: null,
    version: 2,
    updated_at: new Date('2026-08-06T12:00:00Z'),
  };
}

describe('BudgetRepository.findById (receipts_first read path)', () => {
  test('selects and maps the flag when true', async () => {
    const { mockSql, captured } = makeSequencedMockSql([
      [makeFindByIdRow(true)],
    ]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    const budget = await repo.findById(BUDGET);

    expect(budget?.receiptsFirst).toBe(true);
    expect(captured[0]).toContain('b.receipts_first');
  });

  test('classic budget maps without a receiptsFirst key', async () => {
    const { mockSql } = makeSequencedMockSql([[makeFindByIdRow(false)]]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    const budget = await repo.findById(BUDGET);

    expect(budget).not.toBeNull();
    expect('receiptsFirst' in (budget ?? {})).toBe(false);
  });
});
