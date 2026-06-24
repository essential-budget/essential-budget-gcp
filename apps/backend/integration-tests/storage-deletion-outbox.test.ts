/**
 * Durable storage-deletion outbox (Fix A,
 * 2026-06-21-receipt-storage-and-contribution-integrity.md). DB-direct against
 * my_eb_app_dev (no GCS): the storage side is injected.
 *
 * Proves the "no permanent orphans" guarantee:
 *   - EVERY delete path enqueues the DERIVED object paths (image + _seg + _thumb
 *     + .pdf) into pending_storage_deletions IN THE SAME transaction as the row
 *     delete (single receipt delete, batch-duplicate delete, budget delete,
 *     account/sole-owned delete);
 *   - the enqueue + the delete roll back together when the transaction aborts;
 *   - re-enqueueing the same path is a no-op (UNIQUE(object_path));
 *   - the drain deletes from Storage and removes rows ONLY on success;
 *   - a failed delete leaves the row queued and increments attempts + last_error;
 *   - a poison-capped row is not retried (left queued + surfaced).
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts integration-tests/storage-deletion-outbox.test.ts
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
import { createBudgetRepository } from '../src/repositories/budget.repository';
import { createUserRepository } from '../src/repositories/user.repository';
import { enqueueStorageDeletions } from '../src/repositories/storage-deletion.repository';
import {
  runStorageDeletionDrain,
  STORAGE_DELETION_POISON_ATTEMPTS,
  type StorageDeletionDrainDeps,
} from '../src/jobs/storage-deletion.job';
import type { StorageDeleteOutcome } from '../src/services/receipt-image.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

const userIds: string[] = [];
const budgetIds: string[] = [];
let publishSpy: ReturnType<typeof spyOn>;

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`sdo-${label}-${RUN_ID}-${id.slice(0, 8)}@example.com`})
  `;
  userIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'SDO Test', 'USD')`;
  budgetIds.push(id);
  return id;
}

async function grant(
  budgetId: string,
  userId: string,
  permission: 'owner' | 'edit' = 'owner',
): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`sdo-${userId}@example.com`}, ${permission}, NOW())
  `;
}

/**
 * Create a receipt and mark it as having image objects, so the delete paths
 * derive + enqueue its Storage paths. segmentCount + isPdf control which path
 * variants are expected.
 */
async function seedReceiptWithImage(
  budgetId: string,
  userId: string,
  opts: { segmentCount?: number; isPdf?: boolean } = {},
): Promise<{ id: string; expectedPaths: string[] }> {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  // A completed ('C') receipt requires receipt_date + total + fingerprint
  // (receipts_parsed_fields_check).
  const r = await repo.create(userId, budgetId, {
    createdBy: userId,
    pst: 'C',
    mer: 'Store',
    merN: 'STORE',
    dt: '2026-03-10',
    tot: 500,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  const id = r!.id;
  const segs = opts.segmentCount ?? 1;
  const isPdf = opts.isPdf ?? false;
  await sql`
    UPDATE receipts SET
      image_path = ${`receipts/${budgetId}/${id}.jpg`},
      thumbnail_path = ${`receipts/${budgetId}/${id}_thumb.jpg`},
      image_segment_count = ${segs},
      is_pdf = ${isPdf}
    WHERE id = ${id}::uuid
  `;
  const expectedPaths = [`receipts/${budgetId}/${id}.jpg`];
  for (let s = 2; s <= segs; s++) {
    expectedPaths.push(`receipts/${budgetId}/${id}_seg${s}.jpg`);
  }
  expectedPaths.push(`receipts/${budgetId}/${id}_thumb.jpg`);
  if (isPdf) expectedPaths.push(`receipts/${budgetId}/${id}.pdf`);
  return { id, expectedPaths };
}

async function queuedPaths(prefix: string): Promise<string[]> {
  const rows = await sql<{ object_path: string }[]>`
    SELECT object_path FROM pending_storage_deletions
    WHERE object_path LIKE ${prefix + '%'}
    ORDER BY object_path
  `;
  return rows.map((r) => r.object_path);
}

beforeAll(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});

afterAll(async () => {
  publishSpy.mockRestore();
  if (budgetIds.length) {
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE ANY(${budgetIds.map(
      (b) => `receipts/${b}/%`,
    )}::text[])`;
    await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  }
  if (userIds.length) {
    await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  }
});

describe('delete paths enqueue derived object paths in the same transaction', () => {
  test('single receipt delete enqueues all derived path variants', async () => {
    const userId = await makeUser('single');
    const budgetId = await makeBudget();
    await grant(budgetId, userId);
    const { id, expectedPaths } = await seedReceiptWithImage(budgetId, userId, {
      segmentCount: 2,
      isPdf: true,
    });

    const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
    const result = await repo.delete(userId, budgetId, id);
    expect(result).not.toBeNull();

    const queued = await queuedPaths(`receipts/${budgetId}/`);
    expect(queued.sort()).toEqual([...expectedPaths].sort());
    // The receipt row is gone.
    expect(
      (await sql`SELECT id FROM receipts WHERE id = ${id}::uuid`).length,
    ).toBe(0);
  });

  test('batch-duplicate delete enqueues each duplicate row, derived from its own ids', async () => {
    const userId = await makeUser('batch');
    const budgetId = await makeBudget();
    await grant(budgetId, userId);
    const batchId = randomUUID();

    // One original + two duplicates in the batch; only the duplicates delete.
    const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
    const original = await repo.create(userId, budgetId, {
      createdBy: userId,
      pst: 'C',
      dt: '2026-03-10',
      tot: 500,
      fp: `orig-${RUN_ID}`,
      uploadBatchId: batchId,
    });
    const dupePaths: string[] = [];
    for (let i = 0; i < 2; i++) {
      const d = await repo.create(userId, budgetId, {
        createdBy: userId,
        pst: 'H',
        fp: `dup-${RUN_ID}-${i}`,
        uploadBatchId: batchId,
        dupeOf: original!.id,
      });
      await sql`
        UPDATE receipts SET image_path = ${`receipts/${budgetId}/${d!.id}.jpg`}
        WHERE id = ${d!.id}::uuid
      `;
      dupePaths.push(
        `receipts/${budgetId}/${d!.id}.jpg`,
        `receipts/${budgetId}/${d!.id}_thumb.jpg`,
      );
    }

    const res = await repo.deleteBatchDuplicates(userId, budgetId, batchId);
    expect(res.deletedCount).toBe(2);

    const queued = await queuedPaths(`receipts/${budgetId}/`);
    expect(queued.sort()).toEqual([...dupePaths].sort());
    // The original survives (not a duplicate).
    expect(
      (await sql`SELECT id FROM receipts WHERE id = ${original!.id}::uuid`)
        .length,
    ).toBe(1);
  });

  test('budget delete enqueues every receipt object path before the cascade', async () => {
    const userId = await makeUser('budgetdel');
    const budgetId = await makeBudget();
    await grant(budgetId, userId);
    const a = await seedReceiptWithImage(budgetId, userId, { segmentCount: 1 });
    const b = await seedReceiptWithImage(budgetId, userId, { isPdf: true });

    const budgetRepo = createBudgetRepository({
      firebaseUid: FIREBASE_UID(userId),
    });
    await budgetRepo.delete(userId, budgetId);

    const queued = await queuedPaths(`receipts/${budgetId}/`);
    expect(queued.sort()).toEqual(
      [...a.expectedPaths, ...b.expectedPaths].sort(),
    );
    // Budget (and receipts) gone via fn_delete_budget cascade.
    expect(
      (await sql`SELECT id FROM budgets WHERE id = ${budgetId}::uuid`).length,
    ).toBe(0);
  });

  test('account delete enqueues sole-owned budgets receipt paths', async () => {
    const userId = await makeUser('acctdel');
    const budgetId = await makeBudget();
    await grant(budgetId, userId);
    const { expectedPaths } = await seedReceiptWithImage(budgetId, userId, {
      segmentCount: 2,
    });

    const userRepo = createUserRepository({ firebaseUid: FIREBASE_UID(userId) });
    await userRepo.delete(userId);

    const queued = await queuedPaths(`receipts/${budgetId}/`);
    expect(queued.sort()).toEqual([...expectedPaths].sort());
    expect(
      (await sql`SELECT id FROM users WHERE id = ${userId}::uuid`).length,
    ).toBe(0);
  });

  test('the enqueue and the delete roll back together when the transaction aborts', async () => {
    const userId = await makeUser('rollback');
    const budgetId = await makeBudget();
    await grant(budgetId, userId);
    const { id } = await seedReceiptWithImage(budgetId, userId);

    class Rollback extends Error {}
    await sql
      .begin(async (tx) => {
        const txRepo = createReceiptRepository({
          transactionClient: tx,
          eventQueue: [],
          firebaseUid: FIREBASE_UID(userId),
        });
        await txRepo.delete(userId, budgetId, id);
        // Inside the transaction, the queue row IS present...
        const inTx = await tx<{ object_path: string }[]>`
          SELECT object_path FROM pending_storage_deletions
          WHERE object_path = ${`receipts/${budgetId}/${id}.jpg`}
        `;
        expect(inTx.length).toBe(1);
        throw new Rollback();
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });

    // ...but after the abort, neither the queue row NOR the receipt deletion
    // persisted: they committed/rolled back as one unit.
    expect(await queuedPaths(`receipts/${budgetId}/`)).toEqual([]);
    expect(
      (await sql`SELECT id FROM receipts WHERE id = ${id}::uuid`).length,
    ).toBe(1);
  });

  test('re-enqueueing the same path is a no-op (UNIQUE(object_path))', async () => {
    const budgetId = await makeBudget();
    const p = `receipts/${budgetId}/${randomUUID()}.jpg`;
    await enqueueStorageDeletions(sql, [p, p]); // duplicate within the call
    await enqueueStorageDeletions(sql, [p]); // and again
    expect(await queuedPaths(`receipts/${budgetId}/`)).toEqual([p]);
  });
});

describe('the drain deletes from Storage and removes rows only on success', () => {
  const drain = (deleteObjects: StorageDeletionDrainDeps['deleteObjects']) =>
    runStorageDeletionDrain({ sql, deleteObjects, now: () => new Date() });

  const allOk = async (paths: string[]): Promise<StorageDeleteOutcome[]> =>
    paths.map((path) => ({ path, ok: true }));

  beforeEach(async () => {
    // Deterministic result.* assertions: start from an empty outbox (it is a
    // transient drain queue, like shared_price_contribution_queue in the
    // contribution suite).
    await sql`DELETE FROM pending_storage_deletions`;
  });

  afterEach(async () => {
    await sql`DELETE FROM pending_storage_deletions`;
  });

  test('confirmed deletes remove the queue row', async () => {
    const budgetId = randomUUID();
    const paths = [
      `receipts/${budgetId}/a.jpg`,
      `receipts/${budgetId}/b.jpg`,
    ];
    await enqueueStorageDeletions(sql, paths);

    const result = await drain(allOk);
    expect(result.deleted).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.poisoned).toBe(0);
    expect(
      (await sql`SELECT id FROM pending_storage_deletions`).length,
    ).toBe(0);
  });

  test('a failed delete leaves the row queued and increments attempts + last_error', async () => {
    const budgetId = randomUUID();
    const good = `receipts/${budgetId}/good.jpg`;
    const bad = `receipts/${budgetId}/bad.jpg`;
    await enqueueStorageDeletions(sql, [good, bad]);

    const failBad = async (
      paths: string[],
    ): Promise<StorageDeleteOutcome[]> =>
      paths.map((path) => ({
        path,
        ok: path !== bad,
        error: path === bad ? 'simulated GCS 503' : undefined,
      }));

    const result = await drain(failBad);
    expect(result.deleted).toBe(1); // good removed
    expect(result.failed).toBe(1); // bad stayed

    const [row] = await sql<
      { object_path: string; attempts: number; last_error: string }[]
    >`
      SELECT object_path, attempts, last_error FROM pending_storage_deletions
    `;
    expect(row.object_path).toBe(bad);
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe('simulated GCS 503');

    // A second run retries it and bumps attempts again (backoff bookkeeping).
    const second = await drain(failBad);
    expect(second.failed).toBe(1);
    const [row2] = await sql<{ attempts: number }[]>`
      SELECT attempts FROM pending_storage_deletions
    `;
    expect(row2.attempts).toBe(2);
  });

  test('a poison-capped row is not retried and is surfaced via the poisoned count', async () => {
    const budgetId = randomUUID();
    const poison = `receipts/${budgetId}/poison.jpg`;
    await sql`
      INSERT INTO pending_storage_deletions (object_path, attempts)
      VALUES (${poison}, ${STORAGE_DELETION_POISON_ATTEMPTS})
    `;

    const seen: string[] = [];
    const trackingOk = async (
      paths: string[],
    ): Promise<StorageDeleteOutcome[]> => {
      seen.push(...paths);
      return paths.map((path) => ({ path, ok: true }));
    };

    const result = await drain(trackingOk);
    // The poison row was never handed to the storage layer (not retried)...
    expect(seen).not.toContain(poison);
    // ...stays queued with its attempts untouched, and is counted for alerting.
    const [row] = await sql<{ attempts: number }[]>`
      SELECT attempts FROM pending_storage_deletions WHERE object_path = ${poison}
    `;
    expect(row.attempts).toBe(STORAGE_DELETION_POISON_ATTEMPTS);
    expect(result.poisoned).toBe(1);
  });
});
