/**
 * Deleting a bank-linked account is owner-only.
 *
 * Unlinking already requires the owner (plaid-manage.routes DELETE
 * /accounts/:id/link returns 403 otherwise), but deleting the account detaches
 * the same link as a side effect: plaid_accounts.budget_account_id is
 * ON DELETE SET NULL. Edit access on the delete therefore routed around the
 * unlink restriction.
 *
 * The ordering matters as much as the rule: the guard has to run BEFORE
 * FlowRepository.bulkDeleteByAccountId, because refusing afterwards would
 * already have destroyed every flow on the account (and, via the flow-delete
 * trigger, every transaction filed against them).
 *
 * Drives the real `delete` over a dispatching `sql` stub, in the style of the
 * other repository behavior suites here.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createAccountRepository } from '../account.repository';
import { OwnerRequiredForLinkedAccountError } from '../../errors/account.errors';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const PLAID_ACCOUNT = '44444444-4444-4444-8444-444444444444';

interface Captured {
  query: string;
  values: unknown[];
}

function stubSql(
  captured: Captured[],
  permission: string,
  plaidAccountId: string | null,
) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });

    // The locked account row fetched at the top of delete().
    if (/SELECT a\.id, a\.budget_id, a\.name, a\.plaid_account_id/.test(q)) {
      return Promise.resolve([
        {
          id: ACCOUNT,
          budget_id: BUDGET,
          name: 'Checking',
          plaid_account_id: plaidAccountId,
          permission,
        },
      ]);
    }
    if (/DELETE FROM flows i/.test(q)) return Promise.resolve([]);
    if (/DELETE FROM accounts a/.test(q)) {
      const res: unknown[] = [];
      (res as unknown as { count: number }).count = 1;
      return Promise.resolve(res);
    }
    if (/budget_row/.test(q)) {
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(
  captured: Captured[],
  permission: string,
  plaidAccountId: string | null,
  queue: DataChangeEvent[] = [],
) {
  return createAccountRepository({
    transactionClient: stubSql(captured, permission, plaidAccountId),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

describe('AccountRepository.delete - bank-linked accounts are owner-only', () => {
  it('refuses an edit collaborator deleting a bank-linked account', async () => {
    const repo = makeRepo([], 'edit', PLAID_ACCOUNT);

    await expect(repo.delete(PG_USER, ACCOUNT)).rejects.toBeInstanceOf(
      OwnerRequiredForLinkedAccountError,
    );
  });

  it('refuses BEFORE deleting any flows, so nothing is destroyed on the way out', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'edit', PLAID_ACCOUNT);

    await expect(repo.delete(PG_USER, ACCOUNT)).rejects.toThrow();

    expect(captured.some((c) => /DELETE FROM flows i/.test(c.query))).toBe(
      false,
    );
    expect(captured.some((c) => /DELETE FROM accounts a/.test(c.query))).toBe(
      false,
    );
  });

  it('allows the owner to delete a bank-linked account', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'owner', PLAID_ACCOUNT);

    await repo.delete(PG_USER, ACCOUNT);

    expect(captured.some((c) => /DELETE FROM accounts a/.test(c.query))).toBe(
      true,
    );
  });

  it('allows an edit collaborator to delete an account with no bank link', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'edit', null);

    await repo.delete(PG_USER, ACCOUNT);

    expect(captured.some((c) => /DELETE FROM accounts a/.test(c.query))).toBe(
      true,
    );
  });

  it('encodes the rule in the DELETE predicate too, not only the pre-check', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, 'owner', PLAID_ACCOUNT);

    await repo.delete(PG_USER, ACCOUNT);

    const del = captured.find((c) => /DELETE FROM accounts a/.test(c.query));
    expect(del).toBeDefined();
    // Edit access may delete only an unlinked account.
    expect(del!.query).toContain("ba.permission = 'owner'");
    expect(del!.query).toContain('a.plaid_account_id IS NULL');
  });
});
