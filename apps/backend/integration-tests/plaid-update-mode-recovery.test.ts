#!/usr/bin/env bun
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Plaid update-mode reconciliation: transactional pinning (KEEP 3).
 *
 * The verify-update route runs five local mutations after Plaid confirms the
 * token: delete revoked accounts, insert newly-authorised accounts, flip the
 * item status to active, mark Plaid notifications as actioned, and (outside
 * the transaction) publish an SSE event. Pre-fix, these ran as five
 * non-transactional steps and a mid-request failure could leave accounts
 * partially reconciled.
 *
 * These tests pin the building blocks the route composes:
 *   - The new batch delete (`deleteAccountsByPlaidAccountIds`) operates on
 *     the supplied set under the same ownership constraints as the
 *     single-account variant.
 *   - The full mutation set, when composed inside a single `transaction()`
 *     callback, commits atomically -- a thrown error mid-way rolls back
 *     deletes, inserts, the status flip, and the notification mark together.
 *   - The happy-path callback leaves the DB in a consistent end state.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import postgres from 'postgres';
import { createPlaidRepository } from '../src/repositories/plaid.repository';
import { createNotificationRepository } from '../src/repositories/notification.repository';
import { transaction } from '../src/db/config';

let sql: ReturnType<typeof postgres> | null = null;

function getTestDb(): ReturnType<typeof postgres> {
  if (!sql) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sql = postgres(databaseUrl, {
      max: 5,
      idle_timeout: 10,
      connect_timeout: 10,
    });
  }
  return sql;
}

const TEST_FIREBASE_UID = `test-plaid-update-recovery-${Date.now()}`;
const TEST_EMAIL = `test-plaid-update-recovery-${Date.now()}@example.com`;

describe('Plaid update-mode reconciliation transactional pinning (KEEP 3)', () => {
  let pgUserId: string;
  let internalItemId: string;

  beforeAll(async () => {
    const testDb = getTestDb();
    const userRows = await testDb<{ id: string }[]>`
      INSERT INTO users (firebase_uid, email)
      VALUES (${TEST_FIREBASE_UID}, ${TEST_EMAIL})
      RETURNING id
    `;
    pgUserId = userRows[0].id;
  });

  afterAll(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM plaid_items WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM notifications WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  beforeEach(async () => {
    const testDb = getTestDb();
    // Wipe and reseed a fresh plaid_item with three plaid_accounts so each
    // test starts from a known shape: 1 to-keep, 2 to-revoke.
    await testDb`DELETE FROM plaid_items WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM notifications WHERE user_id = ${pgUserId}::uuid`;

    const itemRows = await testDb<{ id: string }[]>`
      INSERT INTO plaid_items (
        user_id, access_token, item_id, institution_id, institution_name, status
      ) VALUES (
        ${pgUserId}::uuid, 'enc_test_token', ${'item_test_' + Date.now()},
        'ins_test', 'Test Bank', 'requires_update'
      )
      RETURNING id
    `;
    internalItemId = itemRows[0].id;

    await testDb`
      INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, subtype)
      VALUES
        (${internalItemId}::uuid, 'acct_keep_1',   'Keep Checking',     'depository', 'checking'),
        (${internalItemId}::uuid, 'acct_revoke_1', 'Revoke Savings',    'depository', 'savings'),
        (${internalItemId}::uuid, 'acct_revoke_2', 'Revoke Checking 2', 'depository', 'checking')
    `;

    // Seed a pending plaid notification so the markPlaidNotificationsActioned
    // call has something to flip. Schema columns: id, user_id, type, data
    // (jsonb), read_at, actioned_at, created_at, response_action. Title/body
    // are constructed at read time from `data`.
    //
    // Use sql.json() rather than JSON.stringify+::jsonb -- postgres-js
    // double-encodes string parameters into a jsonb string literal, which
    // would store the entire payload as a single string instead of an
    // object and break `data->>'itemId'` extraction.
    await testDb`
      INSERT INTO notifications (user_id, type, data)
      VALUES (
        ${pgUserId}::uuid,
        'plaid_reauth_required',
        ${testDb.json({ itemId: internalItemId, institutionName: 'Test Bank' })}
      )
    `;
  });

  async function snapshotState(): Promise<{
    accountIds: string[];
    itemStatus: string | null;
    pendingNotificationCount: number;
  }> {
    const testDb = getTestDb();
    const accounts = await testDb<{ account_id: string }[]>`
      SELECT account_id FROM plaid_accounts
      WHERE plaid_item_id = ${internalItemId}::uuid
      ORDER BY account_id
    `;
    const items = await testDb<{ status: string }[]>`
      SELECT status FROM plaid_items WHERE id = ${internalItemId}::uuid
    `;
    const notifications = await testDb<{ count: number }[]>`
      SELECT COUNT(*)::int as count FROM notifications
      WHERE user_id = ${pgUserId}::uuid
        AND type = 'plaid_reauth_required'
        AND data->>'itemId' = ${internalItemId}
        AND actioned_at IS NULL
    `;
    return {
      accountIds: accounts.map((a) => a.account_id).sort(),
      itemStatus: items[0]?.status ?? null,
      pendingNotificationCount: notifications[0]?.count ?? 0,
    };
  }

  it('batch-deletes accounts only when the supplied account_ids belong to the user/item', async () => {
    const repo = createPlaidRepository();

    const removed = await repo.deleteAccountsByPlaidAccountIds(
      pgUserId,
      internalItemId,
      ['acct_revoke_1', 'acct_revoke_2', 'acct_does_not_exist'],
    );

    expect(removed.length).toBe(2);
    expect(removed.map((r) => r.plaidAccountId).sort()).toEqual([
      'acct_revoke_1',
      'acct_revoke_2',
    ]);

    const state = await snapshotState();
    expect(state.accountIds).toEqual(['acct_keep_1']);
  });

  it('refuses to delete accounts owned by a different user', async () => {
    const repo = createPlaidRepository();

    // Use a real but unrelated user id -- ownership check rejects without
    // throwing or affecting the row.
    const otherUserId = '00000000-0000-0000-0000-000000000000';
    const removed = await repo.deleteAccountsByPlaidAccountIds(
      otherUserId,
      internalItemId,
      ['acct_keep_1', 'acct_revoke_1'],
    );

    expect(removed.length).toBe(0);
    const state = await snapshotState();
    expect(state.accountIds).toEqual([
      'acct_keep_1',
      'acct_revoke_1',
      'acct_revoke_2',
    ]);
  });

  it('happy path: composes deletes + inserts + status flip + notification mark in a single transaction (atomic commit)', async () => {
    // Mirror what verify-update does: revoke 2 accounts, add 1 newly-authorised
    // one, flip status to active, mark the pending notification actioned.
    await transaction(async (tx) => {
      const txPlaidRepo = createPlaidRepository(tx);
      const txNotificationRepo = createNotificationRepository({
        transactionClient: tx,
      });

      await txPlaidRepo.deleteAccountsByPlaidAccountIds(
        pgUserId,
        internalItemId,
        ['acct_revoke_1', 'acct_revoke_2'],
      );

      await txPlaidRepo.createAccounts(pgUserId, internalItemId, [
        {
          accountId: 'acct_added_1',
          name: 'New Savings',
          officialName: null,
          type: 'depository',
          subtype: 'savings',
          mask: '1234',
        },
      ]);

      await txPlaidRepo.updateItemStatus(pgUserId, internalItemId, 'active');
      await txNotificationRepo.markPlaidNotificationsActioned(
        pgUserId,
        internalItemId,
      );
    });

    const state = await snapshotState();
    expect(state.accountIds).toEqual(['acct_added_1', 'acct_keep_1']);
    expect(state.itemStatus).toBe('active');
    expect(state.pendingNotificationCount).toBe(0);
  });

  it('preserves existing type/subtype on conflict and warns when Plaid sends drift (Plaid guardrail)', async () => {
    const repo = createPlaidRepository();

    // Existing seeded row: account_id=acct_keep_1, type=depository, subtype=checking.
    // Incoming upsert claims the same account is now type=depository,
    // subtype=savings (a behavior shift Plaid documents as not happening
    // for stable account_ids). The repo must preserve the prior values
    // and emit a structured warn so monitoring can spot the drift.

    const warnSpy: Array<{ msg: string; meta: unknown }> = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      if (typeof args[0] === 'string') {
        warnSpy.push({ msg: args[0], meta: args[1] });
      }
    };

    try {
      await repo.createAccounts(pgUserId, internalItemId, [
        {
          accountId: 'acct_keep_1',
          name: 'Renamed Checking',
          officialName: null,
          type: 'depository',
          subtype: 'savings', // drift: was 'checking'
          mask: '9999',
        },
      ]);

      const driftCall = warnSpy.find((entry) =>
        entry.msg.includes('different type/subtype'),
      );
      expect(driftCall).toBeDefined();
      const meta = driftCall?.meta as
        | {
            previous?: { type: string; subtype: string | null };
            incoming?: { type: string; subtype: string | null };
          }
        | undefined;
      expect(meta?.previous?.subtype).toBe('checking');
      expect(meta?.incoming?.subtype).toBe('savings');
    } finally {
      console.warn = originalWarn;
    }

    // Stored type/subtype unchanged; name/mask refreshed.
    const testDb = getTestDb();
    const [row] = await testDb<
      Array<{
        type: string;
        subtype: string | null;
        name: string;
        mask: string | null;
      }>
    >`
      SELECT type, subtype, name, mask
      FROM plaid_accounts
      WHERE plaid_item_id = ${internalItemId}::uuid
        AND account_id = 'acct_keep_1'
    `;
    expect(row.subtype).toBe('checking');
    expect(row.type).toBe('depository');
    expect(row.name).toBe('Renamed Checking');
    expect(row.mask).toBe('9999');
  });

  it('rollback path: a throw mid-transaction reverts every prior mutation in the callback', async () => {
    const before = await snapshotState();
    expect(before.accountIds).toEqual([
      'acct_keep_1',
      'acct_revoke_1',
      'acct_revoke_2',
    ]);
    expect(before.itemStatus).toBe('requires_update');
    expect(before.pendingNotificationCount).toBe(1);

    // Run the same shape of callback as the happy path, but throw after the
    // status flip but before the notification mark. Postgres must roll back
    // every prior write in the callback. Pre-fix, the route ran these as
    // five separate non-transactional calls and a throw here would leave
    // accounts partially reconciled with the item status flipped to active.
    let caught: unknown = null;
    try {
      await transaction(async (tx) => {
        const txPlaidRepo = createPlaidRepository(tx);

        await txPlaidRepo.deleteAccountsByPlaidAccountIds(
          pgUserId,
          internalItemId,
          ['acct_revoke_1', 'acct_revoke_2'],
        );
        await txPlaidRepo.createAccounts(pgUserId, internalItemId, [
          {
            accountId: 'acct_added_1',
            name: 'New Savings',
            officialName: null,
            type: 'depository',
            subtype: 'savings',
            mask: '1234',
          },
        ]);
        await txPlaidRepo.updateItemStatus(pgUserId, internalItemId, 'active');

        // Simulate a mid-request failure (network blip, logic bug, etc).
        throw new Error('simulated mid-transaction failure');
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    const state = await snapshotState();
    // Every change above the throw must be rolled back.
    expect(state.accountIds).toEqual([
      'acct_keep_1',
      'acct_revoke_1',
      'acct_revoke_2',
    ]);
    expect(state.itemStatus).toBe('requires_update');
    expect(state.pendingNotificationCount).toBe(1);
  });
});
