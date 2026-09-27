/**
 * Plaid sync persistence against the real database (D-065).
 *
 * The unit suite pins the ORDER of the writes with recorded calls. This suite
 * proves the consequence that actually matters, and it can only be proven
 * against a real transaction: when any part of the write fails, the Item's
 * cursor does not move, so Plaid offers the same window again and nothing is
 * lost. The budget-analysis path used to advance the cursor immediately after
 * the fetch, with the row writes afterwards and no transaction at all, so a
 * failure in between skipped that batch forever.
 *
 * Both failures below are REAL Postgres errors raised by the shipped
 * statements (an out-of-range amount, a malformed item id), not injected
 * mocks, so the rollback under test is the database's.
 *
 * The user and Plaid rows are created via direct SQL so the suite does not
 * depend on the Firebase Auth emulator.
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
import {
  normalizePlaidSyncResult,
  persistPlaidSyncBatches,
  type PlaidSyncResultInput,
} from '../src/services/plaid-sync-persistence';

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

const SUFFIX = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const TEST_FIREBASE_UID = `test-plaid-sync-persist-${SUFFIX}`;
const TEST_EMAIL = `test-plaid-sync-persist-${SUFFIX}@example.com`;
const INITIAL_CURSOR = 'cursor-before';
const NEXT_CURSOR = 'cursor-after';

/** Postgres `integer` tops out at 2147483647; this row cannot be stored. */
const AMOUNT_OUT_OF_RANGE = 9_999_999_999;

describe('Plaid sync persistence (storage before cursor)', () => {
  let pgUserId: string;
  let itemId: string;
  let secondItemId: string;
  let accountId: string;
  let secondAccountId: string;

  beforeAll(async () => {
    const db = getTestDb();
    // Bank linking is Premium, and the dev database carries a trigger that
    // refuses a plaid_items INSERT for a user without paid access, so the
    // fixture user is premium exactly as a real linked user is.
    const [user] = await db<{ id: string }[]>`
      INSERT INTO users (firebase_uid, email, manual_premium_override)
      VALUES (${TEST_FIREBASE_UID}, ${TEST_EMAIL}, true)
      RETURNING id
    `;
    pgUserId = user.id;

    const [item] = await db<{ id: string }[]>`
      INSERT INTO plaid_items (user_id, access_token, item_id, institution_name, status, transactions_cursor)
      VALUES (${pgUserId}::uuid, 'encrypted', ${`item-${SUFFIX}`}, 'Chase', 'active', ${INITIAL_CURSOR})
      RETURNING id
    `;
    itemId = item.id;

    const [otherItem] = await db<{ id: string }[]>`
      INSERT INTO plaid_items (user_id, access_token, item_id, institution_name, status, transactions_cursor)
      VALUES (${pgUserId}::uuid, 'encrypted', ${`item2-${SUFFIX}`}, 'Ally', 'active', ${INITIAL_CURSOR})
      RETURNING id
    `;
    secondItemId = otherItem.id;

    const [account] = await db<{ id: string }[]>`
      INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, subtype)
      VALUES (${itemId}::uuid, ${`acct-${SUFFIX}`}, 'Checking', 'depository', 'checking')
      RETURNING id
    `;
    accountId = account.id;

    const [secondAccount] = await db<{ id: string }[]>`
      INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, subtype)
      VALUES (${secondItemId}::uuid, ${`acct2-${SUFFIX}`}, 'Savings', 'depository', 'savings')
      RETURNING id
    `;
    secondAccountId = secondAccount.id;
  });

  afterAll(async () => {
    const db = getTestDb();
    await db`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  beforeEach(async () => {
    const db = getTestDb();
    await db`
      DELETE FROM plaid_synced_transactions
      WHERE plaid_account_id IN (${accountId}::uuid, ${secondAccountId}::uuid)
    `;
    await db`
      UPDATE plaid_items SET transactions_cursor = ${INITIAL_CURSOR}
      WHERE user_id = ${pgUserId}::uuid
    `;
  });

  async function cursorOf(id: string): Promise<string | null> {
    const db = getTestDb();
    const [row] = await db<{ transactions_cursor: string | null }[]>`
      SELECT transactions_cursor FROM plaid_items WHERE id = ${id}::uuid
    `;
    return row?.transactions_cursor ?? null;
  }

  async function storedIds(id = accountId): Promise<string[]> {
    const db = getTestDb();
    const rows = await db<{ plaid_transaction_id: string }[]>`
      SELECT plaid_transaction_id FROM plaid_synced_transactions
      WHERE plaid_account_id = ${id}::uuid
      ORDER BY plaid_transaction_id
    `;
    return rows.map((r) => r.plaid_transaction_id);
  }

  function row(id: string, amount = -1250, account = accountId) {
    return {
      plaidAccountId: account,
      plaidTransactionId: id,
      date: '2026-08-01',
      description: `Store ${id}`,
      amount,
      hash: `hash-${id}`,
      merchantName: null,
      counterparties: [],
      paymentPayee: null,
      paymentPayer: null,
      categoryPrimary: null,
    };
  }

  interface IdentityRow {
    plaid_transaction_id: string;
    description: string;
    hash: string;
    merchant_name: string | null;
    counterparties: Array<{ name: string; type: string }> | null;
    payment_payee: string | null;
    payment_payer: string | null;
    category_primary: string | null;
    identity_captured: boolean;
  }

  async function identityRows(): Promise<IdentityRow[]> {
    const db = getTestDb();
    return db<IdentityRow[]>`
      SELECT plaid_transaction_id, description, hash, merchant_name,
             counterparties, payment_payee, payment_payer, category_primary,
             identity_captured
      FROM plaid_synced_transactions
      WHERE plaid_account_id = ${accountId}::uuid
      ORDER BY plaid_transaction_id
    `;
  }

  function plaidTx(
    overrides: Partial<PlaidSyncResultInput['added'][number]>,
  ): PlaidSyncResultInput['added'][number] {
    return {
      transactionId: 'plaid-tx',
      accountId: `acct-${SUFFIX}`,
      date: '2026-08-14',
      name: 'Zelle payment to JOHN SMITH Conf# 88213',
      merchantName: null,
      amount: 250,
      isoCurrencyCode: 'USD',
      pending: false,
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      paymentPayee: 'JOHN SMITH',
      paymentPayer: null,
      personalFinanceCategory: { primary: 'TRANSFER_OUT' },
      ...overrides,
    };
  }

  /** Normalize one Plaid window the way both sync callers do, then persist it. */
  async function syncWindow(
    window: PlaidSyncResultInput,
    previousCursor: string,
    nextCursor: string,
  ): Promise<void> {
    const rows = await normalizePlaidSyncResult(
      window,
      new Map([[`acct-${SUFFIX}`, accountId]]),
    );
    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId,
        previousCursor,
        nextCursor,
        added: rows.added,
        modified: rows.modified,
        removed: rows.removed,
      },
    ]);
  }

  it('stores the window and advances the cursor on success', async () => {
    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId,
        previousCursor: INITIAL_CURSOR,
        nextCursor: NEXT_CURSOR,
        added: [row('tx-a'), row('tx-b')],
        modified: [],
        removed: [],
      },
    ]);

    expect(await storedIds()).toEqual(['tx-a', 'tx-b']);
    expect(await cursorOf(itemId)).toBe(NEXT_CURSOR);
  });

  it('leaves the cursor untouched when a row fails to store', async () => {
    // The rows Plaid handed us cannot be written. If the cursor advanced
    // anyway, this window would never be offered again.
    await expect(
      persistPlaidSyncBatches(pgUserId, [
        {
          itemId,
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-ok'), row('tx-bad', AMOUNT_OUT_OF_RANGE)],
          modified: [],
          removed: [],
        },
      ]),
    ).rejects.toThrow();

    expect(await cursorOf(itemId)).toBe(INITIAL_CURSOR);
    expect(await storedIds()).toEqual([]);
  });

  it('re-reading the same window after a failure loses nothing', async () => {
    await expect(
      persistPlaidSyncBatches(pgUserId, [
        {
          itemId,
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-1'), row('tx-2', AMOUNT_OUT_OF_RANGE)],
          modified: [],
          removed: [],
        },
      ]),
    ).rejects.toThrow();

    // The cursor never moved, so Plaid replays the window; the retry (with
    // the offending row now storable) lands the complete batch.
    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId,
        previousCursor: INITIAL_CURSOR,
        nextCursor: NEXT_CURSOR,
        added: [row('tx-1'), row('tx-2')],
        modified: [],
        removed: [],
      },
    ]);

    expect(await storedIds()).toEqual(['tx-1', 'tx-2']);
    expect(await cursorOf(itemId)).toBe(NEXT_CURSOR);
  });

  it('rolls the stored rows back when the cursor write fails', async () => {
    await expect(
      persistPlaidSyncBatches(pgUserId, [
        {
          itemId: 'not-a-uuid',
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-orphan')],
          modified: [],
          removed: [],
        },
      ]),
    ).rejects.toThrow();

    expect(await storedIds()).toEqual([]);
    expect(await cursorOf(itemId)).toBe(INITIAL_CURSOR);
  });

  it('commits several items together, so one bad item never strands another', async () => {
    await expect(
      persistPlaidSyncBatches(pgUserId, [
        {
          itemId,
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-good')],
          modified: [],
          removed: [],
        },
        {
          itemId: secondItemId,
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-bad', AMOUNT_OUT_OF_RANGE, secondAccountId)],
          modified: [],
          removed: [],
        },
      ]),
    ).rejects.toThrow();

    expect(await storedIds()).toEqual([]);
    expect(await storedIds(secondAccountId)).toEqual([]);
    expect(await cursorOf(itemId)).toBe(INITIAL_CURSOR);
    expect(await cursorOf(secondItemId)).toBe(INITIAL_CURSOR);
  });

  it('applies modified and removed rows in the same guarded write', async () => {
    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId,
        previousCursor: INITIAL_CURSOR,
        nextCursor: 'cursor-1',
        added: [row('tx-keep'), row('tx-drop')],
        modified: [],
        removed: [],
      },
    ]);

    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId,
        previousCursor: 'cursor-1',
        nextCursor: 'cursor-2',
        added: [],
        modified: [{ ...row('tx-keep', -9900), description: 'Corrected' }],
        removed: ['tx-drop'],
      },
    ]);

    const db = getTestDb();
    const rows = await db<{ description: string; amount: number }[]>`
      SELECT description, amount FROM plaid_synced_transactions
      WHERE plaid_account_id = ${accountId}::uuid
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe('Corrected');
    expect(rows[0].amount).toBe(-9900);
    expect(await cursorOf(itemId)).toBe('cursor-2');
  });

  it('replaying an already-stored window is a no-op, never a duplicate', async () => {
    const batch = {
      itemId,
      previousCursor: INITIAL_CURSOR,
      nextCursor: NEXT_CURSOR,
      added: [row('tx-replay')],
      modified: [],
      removed: [],
    };

    await persistPlaidSyncBatches(pgUserId, [batch]);
    await persistPlaidSyncBatches(pgUserId, [batch]);

    expect(await storedIds()).toEqual(['tx-replay']);
    expect(await cursorOf(itemId)).toBe(NEXT_CURSOR);
  });

  // ---- Identity capture (migration 156, R004) ----

  it('stores identity with identity_captured = true, description and hash unchanged', async () => {
    await syncWindow(
      {
        added: [plaidTx({ transactionId: 'tx-zelle' })],
        modified: [],
        removed: [],
      },
      INITIAL_CURSOR,
      NEXT_CURSOR,
    );

    const [stored] = await identityRows();
    expect(stored).toEqual({
      plaid_transaction_id: 'tx-zelle',
      // Recorded from the normalizer before migration 156 existed.
      description: 'Zelle payment to JOHN SMITH Conf# 88213',
      hash: '9ab1eb87b14ef640',
      merchant_name: null,
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      payment_payee: 'JOHN SMITH',
      payment_payer: null,
      category_primary: 'TRANSFER_OUT',
      identity_captured: true,
    });
  });

  it('a pending transaction is skipped; removed + posted added leaves one row with identity', async () => {
    // Window 1: Plaid reports the charge as pending. Not final, not stored.
    await syncWindow(
      {
        added: [plaidTx({ transactionId: 'tx-pending', pending: true })],
        modified: [],
        removed: [],
      },
      INITIAL_CURSOR,
      'cursor-1',
    );
    expect(await identityRows()).toEqual([]);

    // Window 2: it posts. Plaid removes the pending id and adds the posted
    // transaction under a NEW id (its documented pending-to-posted model).
    await syncWindow(
      {
        added: [plaidTx({ transactionId: 'tx-posted' })],
        modified: [],
        removed: [{ transactionId: 'tx-pending' }],
      },
      'cursor-1',
      'cursor-2',
    );

    const rows = await identityRows();
    expect(rows.map((r) => r.plaid_transaction_id)).toEqual(['tx-posted']);
    expect(rows[0]).toMatchObject({
      payment_payee: 'JOHN SMITH',
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      identity_captured: true,
    });
    expect(await cursorOf(itemId)).toBe('cursor-2');
  });

  it('a modified row refreshes its identity columns', async () => {
    await syncWindow(
      {
        added: [plaidTx({ transactionId: 'tx-mod' })],
        modified: [],
        removed: [],
      },
      INITIAL_CURSOR,
      'cursor-1',
    );

    await syncWindow(
      {
        added: [],
        modified: [
          plaidTx({
            transactionId: 'tx-mod',
            merchantName: 'Zelle',
            counterparties: [],
            paymentPayee: 'JOHN Q SMITH',
            personalFinanceCategory: undefined,
          }),
        ],
        removed: [],
      },
      'cursor-1',
      'cursor-2',
    );

    const [stored] = await identityRows();
    expect(stored).toMatchObject({
      merchant_name: 'Zelle',
      counterparties: [],
      payment_payee: 'JOHN Q SMITH',
      category_primary: null,
      identity_captured: true,
    });
  });

  it('a row stored before migration 156 reads identity_captured = false until Plaid modifies it', async () => {
    const db = getTestDb();
    // The pre-migration INSERT shape (no identity columns at all).
    await db`
      INSERT INTO plaid_synced_transactions
        (plaid_account_id, plaid_transaction_id, date, description, amount, hash)
      VALUES (${accountId}::uuid, 'tx-legacy', '2026-08-01', 'Zelle payment to JOHN SMITH', -25000, 'legacy-hash')
    `;

    const [legacy] = await identityRows();
    expect(legacy).toMatchObject({
      counterparties: null,
      payment_payee: null,
      identity_captured: false,
    });

    await syncWindow(
      {
        added: [],
        modified: [plaidTx({ transactionId: 'tx-legacy', date: '2026-08-01' })],
        removed: [],
      },
      INITIAL_CURSOR,
      NEXT_CURSOR,
    );

    const [captured] = await identityRows();
    expect(captured).toMatchObject({
      payment_payee: 'JOHN SMITH',
      identity_captured: true,
    });
  });

  it('refuses to store a row for another user’s account', async () => {
    const db = getTestDb();
    const [stranger] = await db<{ id: string }[]>`
      INSERT INTO users (firebase_uid, email, manual_premium_override)
      VALUES (${`${TEST_FIREBASE_UID}-stranger`}, ${`stranger-${SUFFIX}@example.com`}, true)
      RETURNING id
    `;

    try {
      // A different user's id with OUR account row: the INSERT ... SELECT's
      // ownership EXISTS clause must drop it, and the cursor UPDATE is
      // likewise user-scoped, so the stranger writes nothing.
      await persistPlaidSyncBatches(stranger.id, [
        {
          itemId,
          previousCursor: INITIAL_CURSOR,
          nextCursor: NEXT_CURSOR,
          added: [row('tx-stolen')],
          modified: [],
          removed: [],
        },
      ]);

      expect(await storedIds()).toEqual([]);
      expect(await cursorOf(itemId)).toBe(INITIAL_CURSOR);
    } finally {
      await db`DELETE FROM users WHERE id = ${stranger.id}::uuid`;
    }
  });
});
