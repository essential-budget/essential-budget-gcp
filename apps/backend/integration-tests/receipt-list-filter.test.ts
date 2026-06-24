/**
 * Receipts list sort + filters + RLS (receipt plan 1, 7.4). Real DB.
 *
 * The list ships server-side sort (date default-desc / amount / merchant, each
 * direction-toggleable) and filters (attachment state, merchant, Paid-from
 * account, not-itemized, needs-review) that compose with pagination. The sort
 * field is an allowlist (fixed column per key), so this also guards that an
 * unknown sort can never inject SQL - it falls back to the date default.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let outsiderId: string;
let budgetId: string;
const ACCT = randomUUID(); // a Paid-from account id (no FK, so any uuid is fine)
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });

const ids: Record<string, string> = {};

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`receipt-listf-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

beforeAll(async () => {
  userId = await makeUser('owner');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Receipt ListFilter', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-listf-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;

  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );

  const make = async (
    key: string,
    mer: string,
    dt: string,
    tot: number,
    lines: number,
    extra: Record<string, unknown> = {},
  ) => {
    const r = await repo(userId).create(userId, budgetId, {
      pst: 'C',
      mer,
      merN: mer.toUpperCase(),
      dt,
      sub: tot,
      tot,
      fp: `fp-${key}-${RUN_ID}`,
      createdBy: userId,
      ...extra,
    });
    if (lines > 0) {
      await repo(userId).insertLineItems(userId, budgetId, r!.id, [
        { line: 1, raw: 'ITEM', nm: 'Item', tot },
      ]);
    }
    ids[key] = r!.id;
    return r!.id;
  };

  // alpha: oldest, mid price, itemized, unattached.
  await make('alpha', 'Alpha Store', '2026-01-10', 5000, 1);
  // bravo: not itemized, has a Paid-from account, unattached, cheapest.
  await make('bravo', 'Bravo Mart', '2026-03-15', 1000, 0, { paidFrom: ACCT });
  // charlie: priciest, attached to an open event (schedule_id + position).
  await make('charlie', 'Charlie Co', '2026-02-20', 9000, 1);
  await sql`UPDATE receipts SET schedule_id = ${randomUUID()}::uuid, "position" = 1 WHERE id = ${ids.charlie}::uuid`;
  // delta: newest, resolved (history_id stamped).
  await make('delta', 'Delta Inc', '2026-04-01', 3000, 1);
  await sql`UPDATE receipts SET history_id = ${randomUUID()}::uuid WHERE id = ${ids.delta}::uuid`;
});

afterAll(async () => {
  publishSpy?.mockRestore();
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${outsiderId})`;
});

// Keep the SSE spy active across the read tests too (list does a lazy reaper).
beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

const merchantsFrom = async (
  opts?: Parameters<
    ReturnType<typeof createReceiptRepository>['listByBudget']
  >[2],
) =>
  (await repo(userId).listByBudget(userId, budgetId, opts)).map((r) => r.mer);

describe('receipts list sort', () => {
  test('defaults to receipt date, newest first', async () => {
    expect(await merchantsFrom()).toEqual([
      'Delta Inc', // 2026-04-01
      'Bravo Mart', // 2026-03-15
      'Charlie Co', // 2026-02-20
      'Alpha Store', // 2026-01-10
    ]);
  });

  test('sorts by amount, both directions', async () => {
    expect(await merchantsFrom({ sort: 'amount', dir: 'asc' })).toEqual([
      'Bravo Mart', // 1000
      'Delta Inc', // 3000
      'Alpha Store', // 5000
      'Charlie Co', // 9000
    ]);
    expect(await merchantsFrom({ sort: 'amount', dir: 'desc' })).toEqual([
      'Charlie Co',
      'Alpha Store',
      'Delta Inc',
      'Bravo Mart',
    ]);
  });

  test('sorts by merchant name', async () => {
    expect(await merchantsFrom({ sort: 'merchant', dir: 'asc' })).toEqual([
      'Alpha Store',
      'Bravo Mart',
      'Charlie Co',
      'Delta Inc',
    ]);
  });
});

describe('receipts list filters', () => {
  test('not-itemized', async () => {
    expect(await merchantsFrom({ notItemized: true })).toEqual(['Bravo Mart']);
  });

  test('merchant substring (case-insensitive)', async () => {
    expect(await merchantsFrom({ merchant: 'brav' })).toEqual(['Bravo Mart']);
  });

  test('Paid-from account', async () => {
    expect(await merchantsFrom({ paidFrom: ACCT })).toEqual(['Bravo Mart']);
  });

  test('attachment state', async () => {
    expect(await merchantsFrom({ attachment: 'attached' })).toEqual([
      'Charlie Co',
    ]);
    expect(await merchantsFrom({ attachment: 'resolved' })).toEqual([
      'Delta Inc',
    ]);
    // unattached, still date-desc ordered.
    expect(await merchantsFrom({ attachment: 'unattached' })).toEqual([
      'Bravo Mart',
      'Alpha Store',
    ]);
  });

  test('filters compose (not-itemized + unattached)', async () => {
    expect(
      await merchantsFrom({ notItemized: true, attachment: 'unattached' }),
    ).toEqual(['Bravo Mart']);
  });
});

describe('receipts list RLS', () => {
  test('a non-member sees nothing, with or without filters', async () => {
    expect(await repo(outsiderId).listByBudget(outsiderId, budgetId)).toEqual(
      [],
    );
    expect(
      await repo(outsiderId).listByBudget(outsiderId, budgetId, {
        sort: 'amount',
        merchant: 'brav',
      }),
    ).toEqual([]);
  });
});

// Offset paging for infinite scroll (Plan 1 7.4). The client treats a full page
// (count === limit) as "there may be more" and a short/empty page as the end,
// so these assert clean page partitions, the short last page, the empty page
// past the end, RLS on every page, and paging composed with a sort and a filter.
describe('receipts list paging (offset/limit)', () => {
  const pageLen = (
    opts: Parameters<
      ReturnType<typeof createReceiptRepository>['listByBudget']
    >[2],
  ) =>
    repo(userId)
      .listByBudget(userId, budgetId, opts)
      .then((rows) => rows.length);

  // 4 seeded receipts, default order (date desc): Delta, Bravo, Charlie, Alpha.
  test('successive pages partition the list with no overlap or gap', async () => {
    expect(await merchantsFrom({ limit: 2, offset: 0 })).toEqual([
      'Delta Inc',
      'Bravo Mart',
    ]);
    expect(await merchantsFrom({ limit: 2, offset: 2 })).toEqual([
      'Charlie Co',
      'Alpha Store',
    ]);
  });

  test('a full page fills to the limit; the last page is short; past the end is empty', async () => {
    expect(await pageLen({ limit: 2, offset: 0 })).toBe(2); // full -> maybe more
    expect(await pageLen({ limit: 3, offset: 2 })).toBe(2); // short -> end (2 left)
    expect(await merchantsFrom({ limit: 2, offset: 4 })).toEqual([]); // past end
  });

  test('paging composes with a sort', async () => {
    // amount asc: Bravo(1000), Delta(3000), Alpha(5000), Charlie(9000).
    expect(
      await merchantsFrom({ sort: 'amount', dir: 'asc', limit: 2, offset: 0 }),
    ).toEqual(['Bravo Mart', 'Delta Inc']);
    expect(
      await merchantsFrom({ sort: 'amount', dir: 'asc', limit: 2, offset: 2 }),
    ).toEqual(['Alpha Store', 'Charlie Co']);
  });

  test('paging composes with a filter', async () => {
    // unattached, date desc: Bravo (2026-03-15), Alpha (2026-01-10).
    expect(
      await merchantsFrom({ attachment: 'unattached', limit: 1, offset: 0 }),
    ).toEqual(['Bravo Mart']);
    expect(
      await merchantsFrom({ attachment: 'unattached', limit: 1, offset: 1 }),
    ).toEqual(['Alpha Store']);
  });

  test('RLS holds on every page: a non-member sees nothing at any offset', async () => {
    expect(
      await repo(outsiderId).listByBudget(outsiderId, budgetId, {
        limit: 2,
        offset: 0,
      }),
    ).toEqual([]);
    expect(
      await repo(outsiderId).listByBudget(outsiderId, budgetId, {
        limit: 2,
        offset: 2,
      }),
    ).toEqual([]);
  });

  test('clamps negative limit/offset instead of letting them reach SQL', async () => {
    // A crafted ?limit=-5 / ?offset=-1 is finite, so the route forwards it;
    // unclamped it would be LIMIT/OFFSET -n, which Postgres rejects (a 500).
    expect(await merchantsFrom({ limit: -5 })).toEqual([]); // limit clamps to 0
    // A negative offset clamps to 0, so a normal page still comes back.
    expect(await merchantsFrom({ offset: -10, limit: 2 })).toEqual([
      'Delta Inc',
      'Bravo Mart',
    ]);
  });
});
