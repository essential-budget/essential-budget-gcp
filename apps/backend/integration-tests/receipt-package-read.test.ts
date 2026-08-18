/**
 * The held package read, proved against a real Postgres (photo-first product
 * capture, slice A.1; requirements P1 and P3, decisions D5 and D12;
 * migration 142).
 *
 * The unit test on the repository proves which statements it issues. What only
 * the database can prove is what those statements DO: that the edit check
 * admits an editor and refuses a viewer and an outsider, that a read is bound
 * to its photograph and its budget, that an hour-old row is refused and a
 * day-old row is purged, that consuming leaves nothing behind, that two writes
 * racing on one read serialise on the lock so the second finds nothing, and
 * that a deleted account takes its reads with it. Everything below drives the
 * REAL repository; direct SQL is used only to COUNT what it left, to backdate
 * a row (the one thing no repository method may do), and to probe the CHECK
 * constraints migration 142 states.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the other receipt-*
 * integration tests.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { BaseRepository } from '../src/repositories/base.repository';
import {
  createReceiptPackageReadRepository,
  type HeldPackageRead,
  type NewPackageRead,
} from '../src/repositories/receipt-package-read.repository';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const HOUR_MS = 60 * 60 * 1000;

/** 64 lowercase hex characters, as the server computes them. */
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
/** Owner + an editor + a viewer. */
let sharedBudgetId: string;
/** The owner alone. */
let soloBudgetId: string;
/** The outsider's own budget, so no fixture here can reach it. */
let foreignBudgetId: string;

const reads = (uid: string) =>
  createReceiptPackageReadRepository({ firebaseUid: FIREBASE_UID(uid) });

/** Run one callback inside a transaction with a repository bound to it. */
function inTransaction<R>(
  uid: string,
  callback: (
    repo: ReturnType<typeof createReceiptPackageReadRepository>,
  ) => Promise<R>,
): Promise<R> {
  return BaseRepository.withTransaction(
    (_tx, options) => callback(createReceiptPackageReadRepository(options)),
    { firebaseUid: FIREBASE_UID(uid) },
  );
}

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)},
            ${`receipt-package-read-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** How many held reads a person has, across every budget. */
async function rowsFor(userId: string): Promise<number> {
  const [row] = await sql<[{ n: string }]>`
    SELECT count(*)::text AS n FROM receipt_package_reads
    WHERE user_id = ${userId}::uuid
  `;
  return Number(row.n);
}

/** Move a held read back in time: the one thing no repository method does. */
async function backdate(readId: string, interval: string): Promise<void> {
  await sql`
    UPDATE receipt_package_reads
    SET created_at = now() - ${interval}::interval
    WHERE id = ${readId}::uuid
  `;
}

const COKE_READ: NewPackageRead = {
  photoSha256: SHA_A,
  facts: {
    nm: 'Coca-Cola Classic',
    sizeQuantity: 12,
    sizeUnit: 'floz',
    packCount: 12,
  },
  model: 'gemini-3.7-flash',
};

const NOTHING_READ: NewPackageRead = {
  photoSha256: SHA_B,
  facts: { nm: null, sizeQuantity: null, sizeUnit: null, packCount: null },
  model: 'stub',
};

beforeAll(async () => {
  ownerId = await makeUser('owner');
  editorId = await makeUser('editor');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  sharedBudgetId = randomUUID();
  soloBudgetId = randomUUID();
  foreignBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${sharedBudgetId}, 'Household', 'USD'),
      (${soloBudgetId}, 'Just me', 'USD'),
      (${foreignBudgetId}, 'Somebody else', 'USD')
  `;
  const email = (id: string) =>
    `receipt-package-read-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${sharedBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${sharedBudgetId}, ${editorId}, ${email(editorId)}, 'edit', NOW()),
      (${sharedBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW()),
      (${soloBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${foreignBudgetId}, ${outsiderId}, ${email(outsiderId)}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`
    DELETE FROM budgets
    WHERE id IN (${sharedBudgetId}, ${soloBudgetId}, ${foreignBudgetId})
  `;
  await sql`
    DELETE FROM users
    WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId})
  `;
});

beforeEach(async () => {
  const users = [ownerId, editorId, viewerId, outsiderId];
  await sql`
    DELETE FROM receipt_package_reads WHERE user_id = ANY(${users}::uuid[])
  `;
});

describe('P1: a read is held for the caller, in the budget, under the edit check', () => {
  test('the owner holds a read and gets its facts, its model and its expiry back', async () => {
    const held = await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    );

    expect(held).not.toBeNull();
    expect(held!.photoSha256).toBe(SHA_A);
    // `numeric` comes back as a number exactly once; the unit token and the
    // count are stored as given.
    expect(held!.facts).toEqual({
      nm: 'Coca-Cola Classic',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
    });
    expect(held!.model).toBe('gemini-3.7-flash');
    // The usable window is one hour from creation, computed by the database
    // from the same interval the lock's predicate uses.
    expect(held!.expiresAt.getTime() - held!.createdAt.getTime()).toBe(HOUR_MS);
    expect(await rowsFor(ownerId)).toBe(1);
  });

  test('a read that found nothing is held as nulls, and is still a row', async () => {
    const held = await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      NOTHING_READ,
    );

    expect(held!.facts).toEqual({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
    expect(held!.model).toBe('stub');
    expect(await rowsFor(ownerId)).toBe(1);
  });

  test('an editor holds a read; a viewer and an outsider hold nothing', async () => {
    // The check is `budget_access` edit or owner, embedded in the insert: a
    // member who may not record a product in this budget cannot hold a read
    // for it either, and somebody outside the budget cannot at all.
    expect(
      await reads(editorId).create(editorId, sharedBudgetId, COKE_READ),
    ).not.toBeNull();
    expect(
      await reads(viewerId).create(viewerId, sharedBudgetId, COKE_READ),
    ).toBeNull();
    expect(
      await reads(outsiderId).create(outsiderId, sharedBudgetId, COKE_READ),
    ).toBeNull();

    expect(await rowsFor(editorId)).toBe(1);
    expect(await rowsFor(viewerId)).toBe(0);
    expect(await rowsFor(outsiderId)).toBe(0);
  });
});

describe('P3: locking and consuming, against the real lock and delete', () => {
  test('lock returns the held facts, consume hands them back, and the row is gone', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    const outcome = await inTransaction(ownerId, async (repo) => {
      const locked = await repo.lockUsable(
        ownerId,
        sharedBudgetId,
        held.id,
        SHA_A,
      );
      const consumed = await repo.consume(ownerId, held.id);
      return { locked, consumed };
    });

    const asHeld = (read: HeldPackageRead | null) =>
      read && { id: read.id, facts: read.facts, model: read.model };
    expect(asHeld(outcome.locked)).toEqual(asHeld(held));
    expect(asHeld(outcome.consumed)).toEqual(asHeld(held));
    expect(await rowsFor(ownerId)).toBe(0);
  });

  test('a consumed read cannot be locked again', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;
    await inTransaction(ownerId, (repo) => repo.consume(ownerId, held.id));

    const again = await inTransaction(ownerId, (repo) =>
      repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_A),
    );
    expect(again).toBeNull();
  });

  test('a foreign pgUserId locks nothing, and neither does another member of the budget', async () => {
    // The read is the OWNER'S own transient state. An outsider cannot reach
    // it; nor can the editor, who may write products in this budget but did
    // not take this photograph.
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    expect(
      await inTransaction(outsiderId, (repo) =>
        repo.lockUsable(outsiderId, sharedBudgetId, held.id, SHA_A),
      ),
    ).toBeNull();
    expect(
      await inTransaction(editorId, (repo) =>
        repo.lockUsable(editorId, sharedBudgetId, held.id, SHA_A),
      ),
    ).toBeNull();
    // And neither consumed it by trying.
    expect(await rowsFor(ownerId)).toBe(1);
  });

  test('a wrong hash locks nothing: the read is bound to its photograph', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    expect(
      await inTransaction(ownerId, (repo) =>
        repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_B),
      ),
    ).toBeNull();
    // Upper-case hex of the same digest is a different string, not the same
    // photograph: the server computes lowercase and compares exactly.
    expect(
      await inTransaction(ownerId, (repo) =>
        repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_A.toUpperCase()),
      ),
    ).toBeNull();
  });

  test('a read made in one budget locks nothing in another, even for its owner', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    expect(
      await inTransaction(ownerId, (repo) =>
        repo.lockUsable(ownerId, soloBudgetId, held.id, SHA_A),
      ),
    ).toBeNull();
  });

  test('a row backdated past one hour locks nothing', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;
    await backdate(held.id, '61 minutes');

    expect(
      await inTransaction(ownerId, (repo) =>
        repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_A),
      ),
    ).toBeNull();
    // Refused is not gone: the row is still there until a purge takes it.
    expect(await rowsFor(ownerId)).toBe(1);
  });

  test('a row backdated fifty-nine minutes still locks', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;
    await backdate(held.id, '59 minutes');

    const locked = await inTransaction(ownerId, (repo) =>
      repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_A),
    );
    expect(locked?.id).toBe(held.id);
  });

  test('consume outside the lock, by another user, deletes nothing', async () => {
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    expect(
      await inTransaction(outsiderId, (repo) =>
        repo.consume(outsiderId, held.id),
      ),
    ).toBeNull();
    expect(await rowsFor(ownerId)).toBe(1);
  });

  test('two writes racing on one read serialise on the lock; the second finds nothing', async () => {
    // The whole point of FOR UPDATE + DELETE ... RETURNING in one transaction:
    // the first write holds the row until it commits, and the second, which
    // was blocked on the same row, then sees a table with nothing usable in
    // it. Both run against the real lock manager, not a stub.
    const held = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    let releaseFirst!: () => void;
    const firstHoldsTheLock = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = inTransaction(ownerId, async (repo) => {
      const locked = await repo.lockUsable(
        ownerId,
        sharedBudgetId,
        held.id,
        SHA_A,
      );
      releaseFirst();
      // Hold the lock long enough for the second transaction to be queued
      // behind it before this one consumes and commits.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const consumed = await repo.consume(ownerId, held.id);
      return { locked, consumed };
    });

    const second = firstHoldsTheLock.then(() =>
      inTransaction(ownerId, (repo) =>
        repo.lockUsable(ownerId, sharedBudgetId, held.id, SHA_A),
      ),
    );

    const [firstOutcome, secondOutcome] = await Promise.all([first, second]);
    expect(firstOutcome.locked?.id).toBe(held.id);
    expect(firstOutcome.consumed?.id).toBe(held.id);
    expect(secondOutcome).toBeNull();
    expect(await rowsFor(ownerId)).toBe(0);
  });
});

describe('D5: lifetime, and D12: the cascade', () => {
  test("a row backdated past one day is purged by the caller's next create; a two-hour-old one is kept", async () => {
    const stale = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;
    const expiredButKept = (await reads(ownerId).create(
      ownerId,
      soloBudgetId,
      NOTHING_READ,
    ))!;
    await backdate(stale.id, '25 hours');
    await backdate(expiredButKept.id, '2 hours');

    const fresh = (await reads(ownerId).create(
      ownerId,
      sharedBudgetId,
      COKE_READ,
    ))!;

    const remaining = await sql<Array<{ id: string }>>`
      SELECT id FROM receipt_package_reads
      WHERE user_id = ${ownerId}::uuid ORDER BY created_at
    `;
    expect(remaining.map((row) => row.id)).toEqual([
      expiredButKept.id,
      fresh.id,
    ]);
  });

  test("the purge takes only the caller's own rows", async () => {
    const editors = (await reads(editorId).create(
      editorId,
      sharedBudgetId,
      COKE_READ,
    ))!;
    await backdate(editors.id, '25 hours');

    await reads(ownerId).create(ownerId, sharedBudgetId, COKE_READ);

    // The owner's create purged nothing of the editor's, however old.
    expect(await rowsFor(editorId)).toBe(1);
  });

  test('deleting the user deletes their held reads', async () => {
    const doomedId = await makeUser('doomed');
    const doomedBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${doomedBudgetId}, 'Doomed', 'USD')
    `;
    await sql`
      INSERT INTO budget_access
        (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${doomedBudgetId}, ${doomedId},
              ${`receipt-package-read-doomed-${RUN_ID}@example.com`},
              'owner', NOW())
    `;
    expect(
      await reads(doomedId).create(doomedId, doomedBudgetId, COKE_READ),
    ).not.toBeNull();
    expect(await rowsFor(doomedId)).toBe(1);

    await sql`DELETE FROM users WHERE id = ${doomedId}::uuid`;

    expect(await rowsFor(doomedId)).toBe(0);
    await sql`DELETE FROM budgets WHERE id = ${doomedBudgetId}::uuid`;
  });

  test('deleting the budget deletes the reads made in it', async () => {
    const doomedBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${doomedBudgetId}, 'Doomed', 'USD')
    `;
    await sql`
      INSERT INTO budget_access
        (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${doomedBudgetId}, ${ownerId},
              ${`receipt-package-read-owner-doomed-${RUN_ID}@example.com`},
              'owner', NOW())
    `;
    await reads(ownerId).create(ownerId, doomedBudgetId, COKE_READ);
    await reads(ownerId).create(ownerId, sharedBudgetId, NOTHING_READ);
    expect(await rowsFor(ownerId)).toBe(2);

    await sql`DELETE FROM budgets WHERE id = ${doomedBudgetId}::uuid`;

    // The read in the surviving budget is untouched.
    expect(await rowsFor(ownerId)).toBe(1);
  });
});

describe('migration 142: what the table itself refuses', () => {
  interface RawRead {
    sha?: string;
    quantity?: number | null;
    unit?: string | null;
    pack?: number | null;
    name?: string | null;
  }

  /** The error a raw insert produced, or null when Postgres accepted it. */
  async function rejectionFor(over: RawRead): Promise<string | null> {
    try {
      await sql`
        INSERT INTO receipt_package_reads
          (user_id, budget_id, photo_sha256, name, size_quantity, size_unit,
           pack_count, model)
        VALUES (${ownerId}::uuid, ${sharedBudgetId}::uuid,
                ${over.sha ?? SHA_A}, ${over.name ?? null},
                ${over.quantity ?? null}, ${over.unit ?? null},
                ${over.pack ?? null}, 'stub')
      `;
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  test('a hash that is not 64 lowercase hex characters', async () => {
    expect(await rejectionFor({ sha: 'A'.repeat(64) })).toMatch(
      /receipt_package_reads_photo_sha256_shape/,
    );
    expect(await rejectionFor({ sha: 'a'.repeat(63) })).toMatch(
      /receipt_package_reads_photo_sha256_shape/,
    );
  });

  test('a size with one half missing, a non-positive measure, a pack of one, a blank name', async () => {
    expect(await rejectionFor({ quantity: 12 })).toMatch(
      /receipt_package_reads_size_shape/,
    );
    expect(await rejectionFor({ unit: 'oz' })).toMatch(
      /receipt_package_reads_size_shape/,
    );
    expect(await rejectionFor({ quantity: 0, unit: 'oz' })).toMatch(
      /receipt_package_reads_size_shape/,
    );
    expect(await rejectionFor({ pack: 1 })).toMatch(
      /receipt_package_reads_size_shape/,
    );
    expect(await rejectionFor({ name: '   ' })).toMatch(
      /receipt_package_reads_name_shape/,
    );
    // And the shapes the normalisers emit are accepted.
    expect(
      await rejectionFor({
        quantity: 12,
        unit: 'floz',
        pack: 12,
        name: 'Coke',
      }),
    ).toBeNull();
    expect(await rowsFor(ownerId)).toBe(1);
  });
});
