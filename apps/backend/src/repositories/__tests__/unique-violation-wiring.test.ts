import { describe, test, expect } from 'bun:test';

// Repositories import db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { AccountRepository } = await import('../account.repository');
const { CategoryRepository } = await import('../category.repository');
const { ItemRepository } = await import('../item.repository');

/**
 * Wiring tests for the rethrowUniqueViolation consolidation: each create
 * path's catch block must surface a Postgres 23505 as the entity-specific
 * user-facing message (these exact strings reach the UI as toasts) and must
 * rethrow unrelated errors unchanged. The injected transactionClient makes
 * executeInTransaction run its callback directly, so the first query throws
 * and the catch path executes without a database.
 */

function makeThrowingSql(error: unknown) {
  const throwingSql = () => Promise.reject(error);
  return throwingSql as never;
}

function make23505() {
  return Object.assign(
    new Error('duplicate key value violates unique constraint'),
    {
      code: '23505',
    },
  );
}

const PG_USER_ID = '11111111-1111-1111-1111-111111111111';
const BUDGET_ID = '22222222-2222-2222-2222-222222222222';

describe('unique-violation wiring: account.create', () => {
  const account = {
    bgt: BUDGET_ID,
    nm: 'Checking',
    bal: 0,
    sort: 1,
    typ: 'checking',
  } as never;

  test('maps 23505 to the account-specific message', async () => {
    const repo = new AccountRepository({
      transactionClient: makeThrowingSql(make23505()),
      suppressEvents: true,
      firebaseUid: 'firebase-uid',
    });

    await expect(repo.create(PG_USER_ID, account)).rejects.toThrow(
      'An account named "Checking" already exists in this budget',
    );
  });

  test('rethrows non-23505 errors unchanged', async () => {
    const original = Object.assign(new Error('connection reset'), {
      code: 'ECONNRESET',
    });
    const repo = new AccountRepository({
      transactionClient: makeThrowingSql(original),
      suppressEvents: true,
      firebaseUid: 'firebase-uid',
    });

    let caught: unknown;
    try {
      await repo.create(PG_USER_ID, account);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(original);
  });
});

describe('unique-violation wiring: category.create', () => {
  test('maps 23505 to the category-specific message', async () => {
    const repo = new CategoryRepository({
      transactionClient: makeThrowingSql(make23505()),
      suppressEvents: true,
      firebaseUid: 'firebase-uid',
    });

    const category = {
      bgt: BUDGET_ID,
      nm: 'Groceries',
      typ: 'E',
      sort: 1,
    } as never;

    await expect(repo.create(PG_USER_ID, category)).rejects.toThrow(
      'A category named "Groceries" already exists in this budget',
    );
  });
});

describe('unique-violation wiring: item.create', () => {
  test('maps 23505 to the item-specific message', async () => {
    const repo = new ItemRepository({
      transactionClient: makeThrowingSql(make23505()),
      suppressEvents: true,
      firebaseUid: 'firebase-uid',
    });

    const data = {
      nm: 'Rent',
      act: '33333333-3333-3333-3333-333333333333',
      cat: '44444444-4444-4444-4444-444444444444',
      sch: [],
    } as never;

    await expect(repo.create(PG_USER_ID, BUDGET_ID, data)).rejects.toThrow(
      'An item named "Rent" already exists in this budget',
    );
  });
});
