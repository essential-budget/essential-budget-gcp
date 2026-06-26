/**
 * Unit coverage for `AccountRepository.applyTransactionBalanceImpact`'s slice-7b /
 * D9 addition: each balance UPDATE returns the post-change balance so the method
 * reports the server-authoritative per-account `{ before, after }` (in cents) for
 * the before/after balance toast. The real RLS + the live composite SSE payload
 * are proven against a real DB in integration-tests/bulk-resolve-sse-balance.test.ts
 * and receipt-association-confirm.test.ts; this drives the sign/derivation logic
 * over a dispatching `sql` stub (a `transactionClient` binds `this.sqlClient` to
 * it) so the unit suite diff-coverage reads exercise the query + math lines.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createAccountRepository } from '../account.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ITEM_EXP = '33333333-3333-4333-8333-333333333333';
const ITEM_INC = '44444444-4444-4444-8444-444444444444';
const ITEM_XFER = '55555555-5555-4555-8555-555555555555';

type ItemRow = {
  id: string;
  account_id: string;
  transfer_to_account_id: string | null;
  category_type: string;
};

/**
 * Dispatches on query text: the items SELECT returns the supplied item rows; the
 * accounts UPDATE returns the post-change balance for the account it targets
 * (read from the `a.id = ${accountId}` interpolation, values[1]). An account
 * missing from `afterByAccount` returns NO row, simulating an RLS-denied UPDATE.
 */
function stubSql(
  itemRows: ItemRow[],
  afterByAccount: Record<string, number | undefined>,
): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/FROM\s+items\s+i/.test(q)) return Promise.resolve(itemRows);
    if (/UPDATE\s+accounts\s+a/.test(q)) {
      const accountId = values[1] as string; // a.id = ${accountId}
      const after = afterByAccount[accountId];
      return Promise.resolve(after === undefined ? [] : [{ balance: after }]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function repo(
  itemRows: ItemRow[],
  afterByAccount: Record<string, number | undefined>,
) {
  return createAccountRepository({
    transactionClient: stubSql(itemRows, afterByAccount),
  });
}

describe('AccountRepository.applyTransactionBalanceImpact - balanceChanges (D9)', () => {
  it('reports no change for an empty item list (no query)', async () => {
    const out = await repo([], {}).applyTransactionBalanceImpact(
      PG_USER,
      BUDGET,
      [],
    );
    expect(out).toEqual({ affectedAccountIds: [], balanceChanges: [] });
  });

  it('derives before from the returned after and the applied delta (expense = minus)', async () => {
    // Expense: sign -1, so delta = -760; the UPDATE returns the new balance 99240,
    // so before = after - delta = 99240 - (-760) = 100000.
    const out = await repo(
      [
        {
          id: ITEM_EXP,
          account_id: ACC_A,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ],
      { [ACC_A]: 99240 },
    ).applyTransactionBalanceImpact(PG_USER, BUDGET, [
      { itemId: ITEM_EXP, amount: 760 },
    ]);

    expect(out.affectedAccountIds).toEqual([ACC_A]);
    expect(out.balanceChanges).toEqual([
      { accountId: ACC_A, before: 100000, after: 99240 },
    ]);
  });

  it('reports both sides of a transfer (source minus, destination plus)', async () => {
    // Transfer of 500: source ACC_A debited (delta -500), dest ACC_B credited
    // (delta +500). The stub returns each account's post-change balance.
    const out = await repo(
      [
        {
          id: ITEM_XFER,
          account_id: ACC_A,
          transfer_to_account_id: ACC_B,
          category_type: 'T',
        },
      ],
      { [ACC_A]: 1500, [ACC_B]: 2500 },
    ).applyTransactionBalanceImpact(PG_USER, BUDGET, [
      { itemId: ITEM_XFER, amount: 500 },
    ]);

    const byId = new Map(out.balanceChanges.map((c) => [c.accountId, c]));
    // source: delta -500 -> before = 1500 - (-500) = 2000
    expect(byId.get(ACC_A)).toEqual({
      accountId: ACC_A,
      before: 2000,
      after: 1500,
    });
    // dest: delta +500 -> before = 2500 - 500 = 2000
    expect(byId.get(ACC_B)).toEqual({
      accountId: ACC_B,
      before: 2000,
      after: 2500,
    });
    expect(out.affectedAccountIds.sort()).toEqual([ACC_A, ACC_B].sort());
  });

  it('skips an account whose UPDATE matches no row (RLS denied), reporting no change for it', async () => {
    // ACC_A updates; ACC_B is absent from afterByAccount, so its UPDATE returns []
    // and the method must exclude it from both arrays (no phantom change reported).
    const out = await repo(
      [
        {
          id: ITEM_EXP,
          account_id: ACC_A,
          transfer_to_account_id: null,
          category_type: 'E',
        },
        {
          id: ITEM_INC,
          account_id: ACC_B,
          transfer_to_account_id: null,
          category_type: 'I',
        },
      ],
      { [ACC_A]: 99240 }, // ACC_B intentionally omitted -> RLS-denied
    ).applyTransactionBalanceImpact(PG_USER, BUDGET, [
      { itemId: ITEM_EXP, amount: 760 },
      { itemId: ITEM_INC, amount: 300 },
    ]);

    expect(out.affectedAccountIds).toEqual([ACC_A]);
    expect(out.balanceChanges).toEqual([
      { accountId: ACC_A, before: 100000, after: 99240 },
    ]);
  });

  it('skips a net-zero account (no balance moved, nothing to report)', async () => {
    // Income +500 and expense -500 on the SAME account net to delta 0, so the
    // account is skipped before any UPDATE runs.
    const out = await repo(
      [
        {
          id: ITEM_INC,
          account_id: ACC_A,
          transfer_to_account_id: null,
          category_type: 'I',
        },
        {
          id: ITEM_EXP,
          account_id: ACC_A,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ],
      { [ACC_A]: 12345 },
    ).applyTransactionBalanceImpact(PG_USER, BUDGET, [
      { itemId: ITEM_INC, amount: 500 },
      { itemId: ITEM_EXP, amount: 500 },
    ]);

    expect(out).toEqual({ affectedAccountIds: [], balanceChanges: [] });
  });
});
