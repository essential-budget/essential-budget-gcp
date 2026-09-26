/**
 * D-128: deleting an account validates its replacement.
 *
 * `flows.account_id` is ON DELETE CASCADE, so the replacement decides whether
 * an account delete keeps the account's flows or destroys them: moving them
 * onto the account being deleted deleted them, and an id from another budget
 * pointed this budget's flows across budgets. The delete now locks the target
 * and the replacement in ONE id-ordered statement that carries the route's
 * budget and the caller's edit access, and refuses anything the lock did not
 * return with one InvalidReplacementAccountError before any flow changes.
 *
 * Drives the real `delete` over a dispatching `sql` stub (the style of
 * account-delete-linked-owner-guard.test.ts); the same rules against the real
 * database are in integration-tests/account-delete-replacement.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createAccountRepository } from '../account.repository';
import {
  InvalidReplacementAccountError,
  OwnerRequiredForLinkedAccountError,
} from '../../errors/account.errors';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const REPLACEMENT = '44444444-4444-4444-8444-444444444444';

type LockedRow = {
  id: string;
  plaid_account_id: string | null;
  permission: string;
};

interface Captured {
  query: string;
  values: unknown[];
}

const LOCK = /SELECT a\.id, a\.plaid_account_id, ba\.permission/;

function stubSql(captured: Captured[], locked: LockedRow[]) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (LOCK.test(q)) return Promise.resolve(locked);
    // The destination verdict row the flow move always returns.
    if (/WITH destination AS/.test(q)) {
      return Promise.resolve([{ destination_valid: true, id: null }]);
    }
    if (/DELETE FROM accounts a/.test(q)) {
      return Promise.resolve(Object.assign([], { count: 1 }));
    }
    if (/budget_row/.test(q)) {
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(captured: Captured[], locked: LockedRow[]) {
  return createAccountRepository({
    transactionClient: stubSql(captured, locked),
    correlationId: 'cid-replace',
    firebaseUid: 'fb-uid',
    eventQueue: [],
  });
}

const row = (id: string, overrides: Partial<LockedRow> = {}): LockedRow => ({
  id,
  plaid_account_id: null,
  permission: 'owner',
  ...overrides,
});

const wrote = (captured: Captured[]) =>
  captured.some((c) =>
    /UPDATE flows|DELETE FROM flows|DELETE FROM accounts/.test(c.query),
  );

describe('AccountRepository.delete - the replacement is validated (D-128)', () => {
  it('refuses the account as its own replacement before any SQL', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(ACCOUNT)]);

    await expect(
      repo.delete(PG_USER, BUDGET, ACCOUNT, ACCOUNT),
    ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
    expect(captured).toHaveLength(0);
  });

  it('locks the target and the replacement in one id-ordered statement scoped to the route budget and edit access', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(ACCOUNT), row(REPLACEMENT)]);

    await repo.delete(PG_USER, BUDGET, ACCOUNT, REPLACEMENT);

    const locks = captured.filter((c) => LOCK.test(c.query));
    expect(locks).toHaveLength(1);
    const lock = locks[0];
    expect(lock.query).toContain('a.id = ANY(');
    expect(lock.query).toContain('a.budget_id =');
    expect(lock.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(lock.query).toContain('ba.accepted_at IS NOT NULL');
    expect(lock.query).toContain('ORDER BY a.id');
    expect(lock.query).toContain('FOR UPDATE OF a');
    expect(lock.values).toContainEqual([ACCOUNT, REPLACEMENT]);
    expect(lock.values).toContain(BUDGET);
    expect(lock.values).toContain(PG_USER);
  });

  it('refuses a replacement the lock did not return (missing, another budget, or hidden) and changes nothing', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(ACCOUNT)]);

    await expect(
      repo.delete(PG_USER, BUDGET, ACCOUNT, REPLACEMENT),
    ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
    expect(wrote(captured)).toBe(false);
  });

  it('keeps the owner-only rule for a bank-linked account ahead of the replacement check', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [
      row(ACCOUNT, { plaid_account_id: 'plaid-1', permission: 'edit' }),
    ]);

    await expect(
      repo.delete(PG_USER, BUDGET, ACCOUNT, REPLACEMENT),
    ).rejects.toBeInstanceOf(OwnerRequiredForLinkedAccountError);
    expect(wrote(captured)).toBe(false);
  });

  it('is a no-op for a missing target, even with a replacement named', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    await repo.delete(PG_USER, BUDGET, ACCOUNT, REPLACEMENT);

    expect(wrote(captured)).toBe(false);
  });

  it('moves the flows to a valid replacement before the account DELETE, and deletes no flow', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(ACCOUNT), row(REPLACEMENT)]);

    await repo.delete(PG_USER, BUDGET, ACCOUNT, REPLACEMENT);

    const moveAt = captured.findIndex((c) =>
      /WITH destination AS/.test(c.query),
    );
    const deleteAt = captured.findIndex((c) =>
      /DELETE FROM accounts a/.test(c.query),
    );
    expect(moveAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(moveAt);
    expect(captured[moveAt].values).toContain(REPLACEMENT);
    expect(captured.some((c) => /DELETE FROM flows/.test(c.query))).toBe(false);
  });
});

// D-128 review: Postgres returns uuids lower-case, and the repository compares
// ids as strings, so ids arriving upper-case from the URL must be normalized
// or the target reads as missing and a valid replacement as refused.
describe('AccountRepository.delete - ids match case-insensitively', () => {
  // Distinct hex letters so upper-casing actually changes the string.
  const HEX_ACCOUNT = 'abcdef33-3333-4333-8333-333333333333';
  const HEX_REPLACEMENT = 'fedcba44-4444-4444-8444-444444444444';

  it('deletes the account when the target id arrives upper-case', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(HEX_ACCOUNT)]);

    await repo.delete(PG_USER, BUDGET, HEX_ACCOUNT.toUpperCase());

    const del = captured.find((c) => /DELETE FROM accounts a/.test(c.query));
    expect(del).toBeDefined();
    expect(del!.values).toContain(HEX_ACCOUNT);
  });

  it('moves the flows to a valid replacement that arrives upper-case', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(HEX_ACCOUNT), row(HEX_REPLACEMENT)]);

    await repo.delete(
      PG_USER,
      BUDGET,
      HEX_ACCOUNT,
      HEX_REPLACEMENT.toUpperCase(),
    );

    const move = captured.find((c) => /WITH destination AS/.test(c.query));
    expect(move).toBeDefined();
    expect(move!.values).toContain(HEX_REPLACEMENT);
    expect(captured.some((c) => /DELETE FROM accounts a/.test(c.query))).toBe(
      true,
    );
  });

  it('still refuses a mixed-case self-replacement before any SQL', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [row(HEX_ACCOUNT)]);

    await expect(
      repo.delete(PG_USER, BUDGET, HEX_ACCOUNT, HEX_ACCOUNT.toUpperCase()),
    ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
    expect(captured).toHaveLength(0);
  });
});
