/**
 * Unit coverage for bug batch R005c in `AccountRepository`: every account
 * write names its actor for migration 154's trigger (transaction-local
 * `set_config`, before the UPDATE), and a stale save's 409 says who made the
 * newer change under locked decision L1 (self / roster member / unknown),
 * never with an id.
 *
 * Drives the repository over a query-text-dispatching `sql` stub bound as the
 * transaction client, so the ORDER of statements is observable. The real
 * trigger, the real roster SQL against real rows, and the HTTP body are proven
 * in integration-tests/account-conflict-attribution.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import {
  AccountRepository,
  createAccountRepository,
} from '../account.repository';
import { VersionConflictError } from '../../errors/version-conflict.error';

const CALLER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const BUDGET = '33333333-3333-4333-8333-333333333333';
const ACCOUNT = '44444444-4444-4444-8444-444444444444';
const FLOW = '55555555-5555-4555-8555-555555555555';

interface Stub {
  sql: postgres.TransactionSql;
  /** Every statement run, in order, as [normalized text, values]. */
  log: Array<[string, unknown[]]>;
}

const ACCOUNT_ROW = {
  id: ACCOUNT,
  budget_id: BUDGET,
  name: 'Checking',
  description: null,
  balance: 5000,
  icon_name: null,
  sort_order: 100,
  type: 1,
  version: 7,
  updated_at: new Date('2026-09-01T12:00:00Z'),
  plaid_account_id: null,
};

/**
 * `lock` is the FOR UPDATE row (current version + last writer); `roster` is
 * what the assignable-members query returns for the caller.
 */
function stubSql(opts: {
  lock?: { version: number; last_modified_by: string | null };
  roster?: Array<{ pg_user_id: string; label: string }>;
}): Stub {
  const log: Stub['log'] = [];
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim();
    log.push([q, values]);
    if (q.includes('set_config')) return Promise.resolve([{ set_config: '' }]);
    if (q.includes('FOR UPDATE OF a') && opts.lock) {
      return Promise.resolve([{ ...opts.lock, budget_id: BUDGET }]);
    }
    if (q.includes('COALESCE(u.username, u.email) AS label')) {
      return Promise.resolve(opts.roster ?? []);
    }
    if (/^SELECT a\.id, a\.budget_id/.test(q)) {
      return Promise.resolve([ACCOUNT_ROW]);
    }
    if (q.startsWith('UPDATE accounts a SET')) {
      return Promise.resolve([{ ...ACCOUNT_ROW, version: 8 }]);
    }
    if (q.includes('FROM flows i')) {
      return Promise.resolve([
        {
          id: FLOW,
          account_id: ACCOUNT,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ]);
    }
    return Promise.resolve([]);
  };
  // `sql(fields)` (the dynamic SET helper) is called as a plain function.
  const tagged = (first: unknown, ...rest: unknown[]) =>
    Array.isArray(first) && 'raw' in (first as object)
      ? fn(first as unknown as TemplateStringsArray, ...rest)
      : first;
  return { sql: tagged as unknown as postgres.TransactionSql, log };
}

function repo(stub: Stub) {
  return createAccountRepository({
    transactionClient: stub.sql,
    eventQueue: [],
    suppressEvents: true,
    firebaseUid: 'firebase-caller',
  });
}

async function staleSave(stub: Stub): Promise<VersionConflictError> {
  const error = await repo(stub)
    .update(CALLER, ACCOUNT, { bal: 9000, ver: 6 })
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(VersionConflictError);
  return error as VersionConflictError;
}

const indexOf = (stub: Stub, needle: string) =>
  stub.log.findIndex(([q]) => q.includes(needle));

describe('AccountRepository.update - conflict attribution (R005c, L1)', () => {
  it('names nobody when the row has no recorded writer (system or bank write)', async () => {
    const stub = stubSql({ lock: { version: 7, last_modified_by: null } });

    const error = await staleSave(stub);

    expect(error.modifiedBy).toEqual({ kind: 'unknown' });
    expect(error.currentVersion).toBe(7);
    expect(error.message).toBe(
      'This account changed since you opened it. Please refresh and try again.',
    );
    // Nothing to look up: no roster query ran.
    expect(indexOf(stub, 'AS label')).toBe(-1);
  });

  it('is self when the caller made the newer change (another tab or device)', async () => {
    const stub = stubSql({ lock: { version: 7, last_modified_by: CALLER } });

    expect((await staleSave(stub)).modifiedBy).toEqual({ kind: 'self' });
    expect(indexOf(stub, 'AS label')).toBe(-1);
  });

  it('names a current member with the roster label, reading the roster as the caller', async () => {
    const stub = stubSql({
      lock: { version: 7, last_modified_by: OTHER },
      roster: [
        { pg_user_id: CALLER, label: 'me' },
        { pg_user_id: OTHER, label: 'sam' },
      ],
    });

    expect((await staleSave(stub)).modifiedBy).toEqual({
      kind: 'member',
      label: 'sam',
    });
    // The roster is gated on the CALLER's edit access to the SAME budget.
    const [, values] = stub.log[indexOf(stub, 'AS label')];
    expect(values).toContain(BUDGET);
    expect(values).toContain(CALLER);
  });

  it('is unknown when the writer is no longer on the roster (left or deleted)', async () => {
    const stub = stubSql({
      lock: { version: 7, last_modified_by: OTHER },
      roster: [{ pg_user_id: CALLER, label: 'me' }],
    });

    expect((await staleSave(stub)).modifiedBy).toEqual({ kind: 'unknown' });
  });

  it('never puts an id in the attribution', async () => {
    const stub = stubSql({
      lock: { version: 7, last_modified_by: OTHER },
      roster: [{ pg_user_id: OTHER, label: 'sam' }],
    });

    const serialized = JSON.stringify((await staleSave(stub)).modifiedBy);
    expect(serialized).not.toContain(OTHER);
    expect(serialized).not.toContain(CALLER);
  });

  it('does not write, or name an actor, on a conflict', async () => {
    const stub = stubSql({ lock: { version: 7, last_modified_by: null } });

    await staleSave(stub);

    expect(indexOf(stub, 'UPDATE accounts a SET')).toBe(-1);
    expect(indexOf(stub, 'set_config')).toBe(-1);
  });
});

describe('AccountRepository writes name their actor (migration 154)', () => {
  it('update: sets the transaction-local actor before the UPDATE', async () => {
    const stub = stubSql({ lock: { version: 7, last_modified_by: null } });

    const saved = await repo(stub).update(CALLER, ACCOUNT, {
      bal: 9000,
      ver: 7,
    });

    expect(saved?.ver).toBe(8);
    const setAt = indexOf(stub, 'set_config');
    const updateAt = indexOf(stub, 'UPDATE accounts a SET');
    expect(setAt).toBeGreaterThan(-1);
    expect(setAt).toBeLessThan(updateAt);
    const [setQuery, setValues] = stub.log[setAt];
    // Transaction-local (third argument true), keyed by the pgUserId.
    expect(setQuery).toContain("set_config('app.actor_user_id', ?, true)");
    expect(setValues).toEqual([CALLER]);
  });

  it('applyTransactionBalanceImpact: sets the actor before the balance UPDATE', async () => {
    const stub = stubSql({});

    await repo(stub).applyTransactionBalanceImpact(CALLER, BUDGET, [
      { flowId: FLOW, amount: 250 },
    ]);

    const setAt = indexOf(stub, 'set_config');
    const updateAt = indexOf(stub, 'UPDATE accounts a SET balance');
    expect(setAt).toBeGreaterThan(-1);
    expect(setAt).toBeLessThan(updateAt);
    expect(stub.log[setAt][1]).toEqual([CALLER]);
  });

  it('refuses to name an actor outside a transaction instead of silently attributing nothing', async () => {
    // Outside a transaction the setting would land on an arbitrary pooled
    // connection and be gone before any UPDATE: that must be an error.
    await expect(new ActorProbe().nameActor(CALLER)).rejects.toThrow(
      'setTransactionActor must run inside a transaction',
    );
  });
});

/** Exposes the protected helper with no transaction bound. */
class ActorProbe extends AccountRepository {
  nameActor(pgUserId: string): Promise<void> {
    return this.setTransactionActor(pgUserId);
  }
}
