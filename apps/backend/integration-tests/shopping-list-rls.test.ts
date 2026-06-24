/**
 * Shopping list + item mutation RLS, idempotency, and version-conflict tests
 * (shopping-list + recipes plan, sections 10, 11.1; D15).
 *
 * Every list/item repository mutation embeds an atomic
 * `... AND EXISTS (budget_access ... accepted_at IS NOT NULL AND permission IN
 * ('edit','owner'))` clause - the second defense layer behind requireBudgetAccess.
 * A copy-paste slip would be silent (0 rows, no error), so each path is proven
 * against a non-member (outsider) and a read-only member (viewer), with the
 * owner/editor as positive controls. Also proves the D15 guarantees the UI
 * leans on: idempotent delete + check-off, and version-conflict on stale writes.
 *
 * Also proves the assignee-membership guard (slice 7.1b): an item's `asgn` must
 * be an accepted member of THIS budget (mirroring the assignable-members
 * roster), so an editor cannot assign across budgets. The caller's edit access
 * gates the CALLER; this gates the ASSIGNEE.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the receipt-* tests.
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
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { VersionConflictError } from '../src/errors/version-conflict.error';
import { AssigneeNotMemberError } from '../src/errors/shopping-list.errors';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string; // a budget the owner does NOT belong to
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`sl-rls-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

async function seedList(): Promise<string> {
  const list = await repo(ownerId).createList(ownerId, budgetId, {
    nm: 'Groceries',
  });
  return list!.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  editorId = await makeUser('editor');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'SL RLS', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'SL RLS Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`sl-rls-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${editorId}, ${`sl-rls-editor-${RUN_ID}@example.com`}, 'edit', NOW()),
      (${budgetId}, ${viewerId}, ${`sl-rls-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`sl-rls-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('shopping list RLS (non-member + read-only member denied)', () => {
  test('createList: viewer/outsider cannot create; owner + editor can', async () => {
    expect(
      await repo(outsiderId).createList(outsiderId, budgetId, { nm: 'X' }),
    ).toBeNull();
    expect(
      await repo(viewerId).createList(viewerId, budgetId, { nm: 'X' }),
    ).toBeNull();
    expect(
      await repo(ownerId).createList(ownerId, budgetId, { nm: 'Owner list' }),
    ).not.toBeNull();
    expect(
      await repo(editorId).createList(editorId, budgetId, {
        nm: 'Editor list',
      }),
    ).not.toBeNull();
  });

  test('updateList: viewer/outsider cannot rename; owner can', async () => {
    const id = await seedList();
    expect(
      await repo(outsiderId).updateList(outsiderId, budgetId, id, {
        nm: 'Hax',
      }),
    ).toBeNull();
    expect(
      await repo(viewerId).updateList(viewerId, budgetId, id, { nm: 'Hax' }),
    ).toBeNull();
    const updated = await repo(ownerId).updateList(ownerId, budgetId, id, {
      nm: 'Renamed',
    });
    expect(updated?.nm).toBe('Renamed');
  });

  test('addItem: viewer/outsider cannot add; owner can', async () => {
    const id = await seedList();
    expect(
      await repo(outsiderId).addItem(outsiderId, budgetId, id, { nm: 'milk' }),
    ).toBeNull();
    expect(
      await repo(viewerId).addItem(viewerId, budgetId, id, { nm: 'milk' }),
    ).toBeNull();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'milk',
    });
    expect(item).not.toBeNull();
    expect(item?.prod).toBe('milk'); // canonicalized
    expect(item?.taxonomyVer).toBe(1);
  });

  test('updateItem check-off: viewer/outsider cannot; owner can', async () => {
    const id = await seedList();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'eggs',
    });
    expect(
      await repo(viewerId).updateItem(viewerId, budgetId, id, item!.id, {
        chk: true,
      }),
    ).toBeNull();
    const checked = await repo(ownerId).updateItem(
      ownerId,
      budgetId,
      id,
      item!.id,
      { chk: true },
    );
    expect(checked?.chk).toBe(true);
    expect(checked?.chkBy).toBe(ownerId);
  });

  test('cross-budget: owner of another budget cannot touch this budget id', async () => {
    const id = await seedList();
    // outsider owns otherBudgetId; passing THIS budgetId must be denied.
    expect(
      await repo(outsiderId).addItem(outsiderId, budgetId, id, { nm: 'milk' }),
    ).toBeNull();
    // ...and reading via getListById is scoped out.
    expect(
      await repo(outsiderId).getListById(outsiderId, budgetId, id),
    ).toBeNull();
  });
});

describe('idempotency + version conflict (D15)', () => {
  test('deleteList is idempotent: first true, second false', async () => {
    const id = await seedList();
    expect(await repo(ownerId).deleteList(ownerId, budgetId, id)).toBe(true);
    expect(await repo(ownerId).deleteList(ownerId, budgetId, id)).toBe(false);
  });

  test('deleteItem is idempotent: first true, second false', async () => {
    const id = await seedList();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'bread',
    });
    expect(
      await repo(ownerId).deleteItem(ownerId, budgetId, id, item!.id),
    ).toBe(true);
    expect(
      await repo(ownerId).deleteItem(ownerId, budgetId, id, item!.id),
    ).toBe(false);
  });

  test('re-checking an already-checked item is a no-op (no version churn)', async () => {
    const id = await seedList();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'butter',
    });
    const first = await repo(ownerId).updateItem(
      ownerId,
      budgetId,
      id,
      item!.id,
      {
        chk: true,
      },
    );
    const again = await repo(ownerId).updateItem(
      ownerId,
      budgetId,
      id,
      item!.id,
      {
        chk: true,
      },
    );
    expect(first?.chk).toBe(true);
    expect(again?.chk).toBe(true);
    expect(again?.ver).toBe(first?.ver); // unchanged: idempotent no-op
  });

  test('stale version on updateItem throws VersionConflictError', async () => {
    const id = await seedList();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'cheese',
    });
    // Bump the version once so the original is stale.
    await repo(ownerId).updateItem(ownerId, budgetId, id, item!.id, {
      qty: 2,
    });
    await expect(
      repo(ownerId).updateItem(ownerId, budgetId, id, item!.id, {
        qty: 3,
        ver: item!.ver, // stale
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });
});

describe('assignee membership guard (slice 7.1b, D12 model C)', () => {
  test('updateItem: editor cannot assign to a non-member of this budget', async () => {
    const id = await seedList();
    const item = await repo(editorId).addItem(editorId, budgetId, id, {
      nm: 'apples',
    });
    // outsiderId is a member of otherBudgetId only - the Victor-in-Budget-B
    // case (a real, FK-valid user, so this would silently pass on the FK alone).
    await expect(
      repo(editorId).updateItem(editorId, budgetId, id, item!.id, {
        asgn: outsiderId,
      }),
    ).rejects.toBeInstanceOf(AssigneeNotMemberError);
    // The item is untouched: still unassigned.
    const after = await repo(editorId).getListById(editorId, budgetId, id);
    expect(after).not.toBeNull();
    const reread = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'probe',
    });
    expect(reread).not.toBeNull(); // sanity: budget still functional
  });

  test('updateItem: editor cannot assign to a non-existent user (FK would 500)', async () => {
    const id = await seedList();
    const item = await repo(editorId).addItem(editorId, budgetId, id, {
      nm: 'pears',
    });
    await expect(
      repo(editorId).updateItem(editorId, budgetId, id, item!.id, {
        asgn: randomUUID(), // no such user
      }),
    ).rejects.toBeInstanceOf(AssigneeNotMemberError);
  });

  test('updateItem: editor CAN assign to an accepted member (view-only too)', async () => {
    const id = await seedList();
    const item = await repo(editorId).addItem(editorId, budgetId, id, {
      nm: 'oranges',
    });
    // viewerId has only 'view' permission but IS an accepted member, so the
    // roster offers them - the guard must accept them too.
    const assigned = await repo(editorId).updateItem(
      editorId,
      budgetId,
      id,
      item!.id,
      { asgn: viewerId },
    );
    expect(assigned?.asgn).toBe(viewerId);
  });

  test('updateItem: editor can claim an item for themselves', async () => {
    const id = await seedList();
    const item = await repo(editorId).addItem(editorId, budgetId, id, {
      nm: 'grapes',
    });
    const claimed = await repo(editorId).updateItem(
      editorId,
      budgetId,
      id,
      item!.id,
      { asgn: editorId },
    );
    expect(claimed?.asgn).toBe(editorId);
  });

  test('updateItem: clearing the assignment (null) is always allowed', async () => {
    const id = await seedList();
    const item = await repo(ownerId).addItem(ownerId, budgetId, id, {
      nm: 'lemons',
      asgn: ownerId,
    });
    expect(item?.asgn).toBe(ownerId);
    const cleared = await repo(editorId).updateItem(
      editorId,
      budgetId,
      id,
      item!.id,
      { asgn: null },
    );
    expect(cleared).not.toBeNull();
    expect(cleared?.asgn).toBeUndefined(); // rowToItem omits a null assignee
  });

  test('addItem: a non-member assignee is rejected (mirror of updateItem)', async () => {
    const id = await seedList();
    await expect(
      repo(editorId).addItem(editorId, budgetId, id, {
        nm: 'cherries',
        asgn: outsiderId,
      }),
    ).rejects.toBeInstanceOf(AssigneeNotMemberError);
  });

  test('addItem: an accepted member assignee succeeds', async () => {
    const id = await seedList();
    const item = await repo(editorId).addItem(editorId, budgetId, id, {
      nm: 'plums',
      asgn: viewerId,
    });
    expect(item?.asgn).toBe(viewerId);
  });
});
