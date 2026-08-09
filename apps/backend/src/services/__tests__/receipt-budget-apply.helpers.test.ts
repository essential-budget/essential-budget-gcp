/**
 * Unit tests for the shared structure-apply helpers
 * (`receipt-budget-apply.helpers.ts`): explicit paying-account resolution
 * and sort-order allocation. A canned tagged-template `tx` exercises the
 * REAL SQL-building code (string numerics from the driver, empty result
 * sets) and the deps holder stubs the account-repository factory, so no
 * module is mocked. The same helpers are proven against a real database by
 * `integration-tests/receipt-budget-sync-apply.test.ts` (account create and
 * reuse inside the sync apply).
 */

import { describe, test, expect, afterEach } from 'bun:test';
import type postgres from 'postgres';

// db/config throws at import time without a DATABASE_URL; the canned `tx`
// below means no connection is ever opened.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
const { nextSortOrders, resolvePayingAccount, receiptBudgetApplyDeps } =
  await import('../receipt-budget-apply.helpers');
const { ReceiptProposalApplyError } = await import(
  '../../errors/receipt.errors'
);
import type { RepositoryOptions } from '../../repositories/base.repository';

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const OPTIONS: RepositoryOptions = {};

const originalDeps = { ...receiptBudgetApplyDeps };
afterEach(() => {
  Object.assign(receiptBudgetApplyDeps, originalDeps);
});

interface Matcher {
  when: (text: string) => boolean;
  rows: unknown[];
}

/** Tagged-template fake: routes each query to canned rows by its text. */
function fakeTx(matchers: Matcher[]): {
  tx: postgres.TransactionSql;
  queries: string[];
} {
  const queries: string[] = [];
  const tx = (strings: TemplateStringsArray): Promise<unknown[]> => {
    const text = strings.join(' ');
    queries.push(text);
    const match = matchers.find((m) => m.when(text));
    return Promise.resolve(match ? match.rows : []);
  };
  return { tx: tx as unknown as postgres.TransactionSql, queries };
}

describe('nextSortOrders', () => {
  test('maps driver string numerics and adds one per entity', async () => {
    const { tx } = fakeTx([
      {
        when: (text) => text.includes('MAX(c.sort_order)'),
        rows: [{ cat_max: '300', flow_max: 1200, account_max: '99' }],
      },
    ]);
    expect(await nextSortOrders(tx, BUDGET)).toEqual({
      nextCategorySort: 301,
      nextFlowSort: 1201,
      nextAccountSort: 100,
    });
  });

  test('floors an empty budget at the conventional first value 100', async () => {
    const { tx } = fakeTx([]);
    expect(await nextSortOrders(tx, BUDGET)).toEqual({
      nextCategorySort: 100,
      nextFlowSort: 100,
      nextAccountSort: 100,
    });
  });
});

describe('resolvePayingAccount', () => {
  const sorts = () => ({
    nextCategorySort: 100,
    nextFlowSort: 100,
    nextAccountSort: 105,
  });

  test('verifies an existing account belongs to THIS budget (edit RLS embedded)', async () => {
    const { tx, queries } = fakeTx([
      {
        when: (text) =>
          text.includes('FROM accounts') && text.includes('a.id ='),
        rows: [{ id: ACCOUNT }],
      },
    ]);
    const paying = await resolvePayingAccount(
      tx,
      OPTIONS,
      USER,
      BUDGET,
      { kind: 'existing', id: ACCOUNT },
      sorts(),
    );
    expect(paying).toEqual({ id: ACCOUNT, created: false });
    // The lookup embeds the budget scope AND the edit budget_access check.
    expect(queries[0]).toContain('a.budget_id =');
    expect(queries[0]).toContain("ba.permission IN ('edit', 'owner')");
  });

  test('rejects an existing account outside this budget with 400', async () => {
    const { tx } = fakeTx([]);
    const attempt = resolvePayingAccount(
      tx,
      OPTIONS,
      USER,
      BUDGET,
      { kind: 'existing', id: ACCOUNT },
      sorts(),
    );
    await expect(attempt).rejects.toThrow(ReceiptProposalApplyError);
    await expect(attempt).rejects.toMatchObject({ statusCode: 400 });
  });

  test('reuses a same-name account instead of creating a duplicate', async () => {
    let created = 0;
    receiptBudgetApplyDeps.createAccountRepository = (() => ({
      create: async () => {
        created += 1;
        return { id: 'new-acc' };
      },
    })) as unknown as typeof receiptBudgetApplyDeps.createAccountRepository;
    const { tx, queries } = fakeTx([
      {
        when: (text) => text.includes('LOWER(TRIM(a.name))'),
        rows: [{ id: ACCOUNT }],
      },
    ]);
    const paying = await resolvePayingAccount(
      tx,
      OPTIONS,
      USER,
      BUDGET,
      { kind: 'new', nm: '  Checking ', balCents: 5000 },
      sorts(),
    );
    expect(paying).toEqual({ id: ACCOUNT, created: false });
    expect(created).toBe(0);
    // Matching is trimmed + case-insensitive, RLS-scoped like the id path.
    expect(queries[0]).toContain("ba.permission IN ('edit', 'owner')");
  });

  test('creates the manual checking account through the repository with the next sort', async () => {
    const creates: unknown[] = [];
    receiptBudgetApplyDeps.createAccountRepository = ((
      txOptions: RepositoryOptions,
    ) => ({
      create: async (pgUserId: string, input: unknown) => {
        creates.push({ txOptions, pgUserId, input });
        return { id: 'new-acc' };
      },
    })) as unknown as typeof receiptBudgetApplyDeps.createAccountRepository;
    const { tx } = fakeTx([]);
    const sortState = sorts();
    const paying = await resolvePayingAccount(
      tx,
      OPTIONS,
      USER,
      BUDGET,
      { kind: 'new', nm: 'Checking', balCents: -2500 },
      sortState,
    );
    expect(paying).toEqual({ id: 'new-acc', created: true });
    expect(creates).toEqual([
      {
        txOptions: OPTIONS,
        pgUserId: USER,
        input: {
          bgt: BUDGET,
          nm: 'Checking',
          des: '',
          bal: -2500, // integer cents; negative allowed like any manual account
          icn: 'wallet-outline',
          sort: 105,
          typ: 'checking',
        },
      },
    ]);
    // The sort was consumed: a second account in the same apply gets 106.
    expect(sortState.nextAccountSort).toBe(106);
  });
});
