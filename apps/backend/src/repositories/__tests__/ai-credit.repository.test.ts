/**
 * AI credit ledger repository (v2 pricing D8).
 *
 * The fake sql client is INJECTED via options.sqlClient (the
 * table-function-queries pattern) - never mock.module('../../db/config'),
 * which is process-global and breaks every other repository suite sharing
 * the bun test process.
 *
 * These tests pin the repository's CONTRACT: the query each method issues
 * (append-only ledger, entry_type filters, ON CONFLICT idempotency targets)
 * and the row parsing (numeric cents arrive as TEXT and must parse to
 * numbers; the balance floors at 0). The real SQL semantics (unique-index
 * idempotency, draw order, clamped revokes) are proven against the real
 * database in integration-tests/ai-credit-purchase.test.ts.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import type { sql } from '../../db/config';
import { createAiCreditRepository } from '../ai-credit.repository';

const USER_ID = '11111111-1111-4111-8111-111111111111';

/** Every query the repository issues, normalised for assertion. */
const queries: string[] = [];
const params: unknown[][] = [];
const rowsToReturn: { value: unknown[] } = { value: [] };

function makeFakeSql(): typeof sql {
  const tag = (strings: TemplateStringsArray, ...args: unknown[]) => {
    queries.push(strings.join('?').replace(/\s+/g, ' ').trim());
    params.push(args);
    return Promise.resolve(rowsToReturn.value);
  };
  return tag as unknown as typeof sql;
}

function makeRepo() {
  return createAiCreditRepository({ sqlClient: makeFakeSql() });
}

beforeEach(() => {
  queries.length = 0;
  params.length = 0;
  rowsToReturn.value = [];
});

describe('getBalanceCents', () => {
  it('sums the whole ledger for the user and parses TEXT cents', async () => {
    rowsToReturn.value = [{ balance: '123.5' }];
    const balance = await makeRepo().getBalanceCents(USER_ID);
    expect(balance).toBe(123.5);
    expect(queries[0]).toContain('SUM(delta_cents)');
    expect(queries[0]).toContain('FROM ai_credit_ledger');
    expect(queries[0]).toContain('WHERE user_id = ?');
    expect(params[0][0]).toBe(USER_ID);
  });

  it('floors a refund-driven negative balance at 0', async () => {
    rowsToReturn.value = [{ balance: '-42' }];
    expect(await makeRepo().getBalanceCents(USER_ID)).toBe(0);
  });

  it('treats a missing row as 0', async () => {
    rowsToReturn.value = [];
    expect(await makeRepo().getBalanceCents(USER_ID)).toBe(0);
  });
});

describe('purchase lookups', () => {
  const grantRow = {
    id: 'grant-1',
    user_id: USER_ID,
    delta_cents: '500',
    paddle_transaction_id: 'txn_ai_1',
    price_id: 'pri_ai_500',
    created_at: new Date('2026-08-08T00:00:00.000Z'),
  };

  it('findPurchaseByTransactionIdForUser verifies ownership in the SAME query', async () => {
    rowsToReturn.value = [grantRow];
    const grant = await makeRepo().findPurchaseByTransactionIdForUser(
      'txn_ai_1',
      USER_ID,
    );
    expect(grant).toEqual({
      id: 'grant-1',
      userId: USER_ID,
      cents: 500,
      paddleTransactionId: 'txn_ai_1',
      priceId: 'pri_ai_500',
      createdAt: grantRow.created_at,
    });
    expect(queries[0]).toContain("entry_type = 'purchase'");
    expect(queries[0]).toContain('AND user_id = ?');
    expect(params[0]).toEqual(['txn_ai_1', USER_ID]);
  });

  it('findPurchaseByTransactionId matches purchases only, any owner', async () => {
    rowsToReturn.value = [];
    const grant = await makeRepo().findPurchaseByTransactionId('txn_ai_1');
    expect(grant).toBeNull();
    expect(queries[0]).toContain("entry_type = 'purchase'");
    expect(queries[0]).not.toContain('AND user_id');
  });
});

describe('grantPurchase', () => {
  it('inserts a positive purchase row with the idempotency conflict target', async () => {
    rowsToReturn.value = [
      {
        id: 'grant-1',
        user_id: USER_ID,
        delta_cents: '500',
        paddle_transaction_id: 'txn_ai_1',
        price_id: 'pri_ai_500',
        created_at: new Date(),
      },
    ];
    const grant = await makeRepo().grantPurchase({
      userId: USER_ID,
      userEmail: 'user@example.com',
      cents: 500,
      priceId: 'pri_ai_500',
      transactionId: 'txn_ai_1',
    });
    expect(grant?.cents).toBe(500);
    expect(queries[0]).toContain('INSERT INTO ai_credit_ledger');
    // Webhook double-delivery idempotency rides the partial unique index.
    expect(queries[0]).toContain(
      "ON CONFLICT (paddle_transaction_id) WHERE entry_type = 'purchase' DO NOTHING",
    );
    expect(params[0]).toEqual([
      USER_ID,
      500,
      'user@example.com',
      'txn_ai_1',
      'pri_ai_500',
    ]);
  });

  it('returns null when the transaction was already granted (conflict)', async () => {
    rowsToReturn.value = [];
    const grant = await makeRepo().grantPurchase({
      userId: USER_ID,
      userEmail: 'user@example.com',
      cents: 500,
      priceId: 'pri_ai_500',
      transactionId: 'txn_ai_1',
    });
    expect(grant).toBeNull();
  });
});

describe('revokeByTransactionId', () => {
  it('inserts ONE clamped negative revoke row, guarded for idempotency', async () => {
    rowsToReturn.value = [
      { delta_cents: '-300', user_id: USER_ID, user_email: 'u@example.com' },
    ];
    const revoked = await makeRepo().revokeByTransactionId('txn_ai_1');
    expect(revoked).toEqual({
      centsRevoked: 300,
      pgUserId: USER_ID,
      userEmail: 'u@example.com',
    });
    const q = queries[0];
    expect(q).toContain('INSERT INTO ai_credit_ledger');
    // Clamped at the remaining balance, never below 0.
    expect(q).toContain('LEAST( p.delta_cents');
    expect(q).toContain('GREATEST((');
    // One revoke per transaction: NOT EXISTS guard + partial unique target.
    expect(q).toContain('NOT EXISTS');
    expect(q).toContain(
      "ON CONFLICT (paddle_transaction_id) WHERE entry_type = 'revoke' DO NOTHING",
    );
  });

  it('returns null when there is nothing to revoke', async () => {
    rowsToReturn.value = [];
    expect(await makeRepo().revokeByTransactionId('txn_missing')).toBeNull();
  });
});

describe('drawPurchasedCredits', () => {
  it('delegates the draw to fn_draw_ai_purchased_credits and parses the drawn cents', async () => {
    rowsToReturn.value = [{ drawn: '2.5' }];
    const windowStart = new Date('2026-08-01T00:00:00.000Z');
    const drawn = await makeRepo().drawPurchasedCredits(
      USER_ID,
      500,
      windowStart,
    );
    expect(drawn).toBe(2.5);
    expect(queries[0]).toContain('fn_draw_ai_purchased_credits(');
    expect(params[0]).toEqual([USER_ID, 500, windowStart]);
  });

  it('treats a missing row as 0 drawn', async () => {
    rowsToReturn.value = [];
    expect(
      await makeRepo().drawPurchasedCredits(USER_ID, 500, new Date()),
    ).toBe(0);
  });
});
