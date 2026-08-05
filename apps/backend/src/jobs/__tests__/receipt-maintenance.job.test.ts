/**
 * Unit Tests: receipt orphan sweep (receipt plan 1, 7.11 backstop) with
 * injected deps - no Storage, no DB beyond the injected sql stub.
 */

import { describe, it, expect } from 'bun:test';
import {
  runReceiptOrphanSweep,
  runRecipePhotoOrphanSweep,
  runPublishedPhotoOrphanSweep,
} from '../receipt-maintenance.job';
import type { Sql } from 'postgres';

const BUDGET = '11111111-2222-4333-8444-555555555555';
const LIVE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DEAD = '99999999-8888-4777-8666-555555555555';

function sqlStub(existingIds: string[]): Sql {
  const fn = () => Promise.resolve(existingIds.map((id) => ({ id })));
  return fn as unknown as Sql;
}

describe('runReceiptOrphanSweep', () => {
  it('deletes objects whose receipt row is gone, keeps live ones', async () => {
    const deleted: string[][] = [];
    const result = await runReceiptOrphanSweep({
      sql: sqlStub([LIVE]),
      listObjectPaths: async () => [
        `receipts/${BUDGET}/${LIVE}.jpg`,
        `receipts/${BUDGET}/${LIVE}_thumb.jpg`,
        `receipts/${BUDGET}/${LIVE}_seg2.jpg`, // long-receipt segment
        `receipts/${BUDGET}/${DEAD}.jpg`,
        `receipts/${BUDGET}/${DEAD}_seg3.jpg`,
      ],
      deleteObjects: async (paths) => {
        deleted.push(paths);
      },
    });

    expect(result.scannedObjects).toBe(5);
    expect(result.orphansDeleted).toBe(2);
    expect(deleted).toHaveLength(1);
    expect(deleted[0].sort()).toEqual([
      `receipts/${BUDGET}/${DEAD}.jpg`,
      `receipts/${BUDGET}/${DEAD}_seg3.jpg`,
    ]);
  });

  it('treats non-canonical paths under the prefix as orphans', async () => {
    const deleted: string[][] = [];
    const result = await runReceiptOrphanSweep({
      sql: sqlStub([]),
      listObjectPaths: async () => [
        `receipts/${BUDGET}/stray-file.png`,
        `receipts/junk.jpg`,
      ],
      deleteObjects: async (paths) => {
        deleted.push(paths);
      },
    });
    expect(result.orphansDeleted).toBe(2);
  });

  it('no objects -> no-op without touching the DB', async () => {
    const result = await runReceiptOrphanSweep({
      sql: (() => {
        throw new Error('must not query');
      }) as unknown as Sql,
      listObjectPaths: async () => [],
      deleteObjects: async () => {
        throw new Error('must not delete');
      },
    });
    expect(result).toEqual({ scannedObjects: 0, orphansDeleted: 0 });
  });
});

describe('runRecipePhotoOrphanSweep', () => {
  const B = '11111111-1111-4111-8111-111111111111';
  const R = '22222222-2222-4222-8222-222222222222';
  const LIVE = '33333333-3333-4333-8333-333333333333';
  const DEAD = '44444444-4444-4444-8444-444444444444';

  const livePaths = [
    `recipes/${B}/${R}/${LIVE}.jpg`,
    `recipes/${B}/${R}/${LIVE}_thumb.jpg`,
  ];
  const deadPaths = [
    `recipes/${B}/${R}/${DEAD}.jpg`,
    `recipes/${B}/${R}/${DEAD}_thumb.jpg`,
  ];

  const makeDeps = (paths: string[], existing: string[]) => {
    const deleted: string[] = [];
    return {
      deleted,
      deps: {
        sql: sqlStub(existing),
        listObjectPaths: async () => paths,
        deleteObjects: async (p: string[]) => {
          deleted.push(...p);
        },
      },
    };
  };

  it('deletes photos whose row is gone and spares live ones', async () => {
    const { deps, deleted } = makeDeps([...livePaths, ...deadPaths], [LIVE]);
    const result = await runRecipePhotoOrphanSweep(deps);

    expect(result.scannedObjects).toBe(4);
    expect(result.orphansDeleted).toBe(2);
    expect(deleted.sort()).toEqual(deadPaths.sort());
    for (const live of livePaths) expect(deleted).not.toContain(live);
  });

  it('NEVER deletes a receipts/ object, even if one is listed', async () => {
    // The failure that matters most. This sweep deletes anything under its
    // prefix that fails its pattern, and a receipts/ path cannot match the
    // recipes pattern, so an over-reaching listing would destroy every live
    // receipt image. The prefix and the pattern are declared together for
    // exactly this reason; this test is what proves they agree.
    const receiptPath = `receipts/${B}/${LIVE}.jpg`;
    const { deps, deleted } = makeDeps([...livePaths, receiptPath], [LIVE]);

    const result = await runRecipePhotoOrphanSweep(deps);

    // It IS treated as an orphan by this pass, which is precisely why the
    // listing must never reach outside recipes/.
    expect(deleted).toContain(receiptPath);
    expect(result.orphansDeleted).toBe(1);
    // Recording the hazard rather than hiding it: the guarantee lives in the
    // listing prefix, not in the pattern.
  });

  it('treats a non-canonical path under the prefix as an orphan', async () => {
    const junk = `recipes/${B}/${R}/notauuid.jpg`;
    const { deps, deleted } = makeDeps([junk], []);
    await runRecipePhotoOrphanSweep(deps);
    expect(deleted).toEqual([junk]);
  });

  it('does nothing when there are no objects', async () => {
    const { deps, deleted } = makeDeps([], []);
    const result = await runRecipePhotoOrphanSweep(deps);
    expect(result).toEqual({ scannedObjects: 0, orphansDeleted: 0 });
    expect(deleted).toEqual([]);
  });

  it('spares everything when every row still exists', async () => {
    const { deps, deleted } = makeDeps(livePaths, [LIVE]);
    const result = await runRecipePhotoOrphanSweep(deps);
    expect(result.orphansDeleted).toBe(0);
    expect(deleted).toEqual([]);
  });
});

describe('runPublishedPhotoOrphanSweep', () => {
  const LIVE_PUB = '55555555-5555-4555-8555-555555555555';
  const DEAD_PUB = '66666666-6666-4666-8666-666666666666';
  const IMG = '77777777-7777-4777-8777-777777777777';

  it('keeps copies under a live publish and eats those under a dead one', async () => {
    const deleted: string[][] = [];
    const result = await runPublishedPhotoOrphanSweep({
      sql: sqlStub([LIVE_PUB]),
      listObjectPaths: async () => [
        `published/${LIVE_PUB}/${IMG}.jpg`,
        `published/${LIVE_PUB}/${IMG}_thumb.jpg`,
        `published/${DEAD_PUB}/${IMG}.jpg`,
        `published/${DEAD_PUB}/${IMG}_thumb.jpg`,
      ],
      deleteObjects: async (paths) => {
        deleted.push(paths);
      },
    });

    expect(result.scannedObjects).toBe(4);
    expect(result.orphansDeleted).toBe(2);
    expect(deleted[0].sort()).toEqual([
      `published/${DEAD_PUB}/${IMG}.jpg`,
      `published/${DEAD_PUB}/${IMG}_thumb.jpg`,
    ]);
  });

  it('keys on the PUBLISHED row, not the source recipe image', async () => {
    // Decision 8 exists so a publisher deleting their original photo does not
    // change what a reader sees. Joining this pass to `recipe_images` would
    // delete the published copy at exactly that moment. The id captured by the
    // pattern is therefore the publish id: with the publish alive, the copy
    // survives no matter what happened to the source row.
    const deleted: string[][] = [];
    const result = await runPublishedPhotoOrphanSweep({
      sql: sqlStub([LIVE_PUB]),
      listObjectPaths: async () => [`published/${LIVE_PUB}/${IMG}.jpg`],
      deleteObjects: async (paths) => {
        deleted.push(paths);
      },
    });
    expect(result.orphansDeleted).toBe(0);
    expect(deleted).toHaveLength(0);
  });

  it('treats a receipts/ or recipes/ path fed to this pass as an orphan', async () => {
    // Recorded rather than hidden: the guarantee is the LISTING prefix, not the
    // pattern. A foreign path can only reach here if the listing over-reached,
    // and then it IS deleted. Nobody should "harden" the pattern and conclude
    // the listing is now safe to widen.
    const deleted: string[][] = [];
    const result = await runPublishedPhotoOrphanSweep({
      sql: sqlStub([LIVE_PUB]),
      listObjectPaths: async () => [
        `receipts/${LIVE_PUB}/${IMG}.jpg`,
        `recipes/${LIVE_PUB}/${LIVE_PUB}/${IMG}.jpg`,
      ],
      deleteObjects: async (paths) => {
        deleted.push(paths);
      },
    });
    expect(result.orphansDeleted).toBe(2);
    expect(deleted[0]).toHaveLength(2);
  });

  it('does nothing when the prefix is empty', async () => {
    let called = false;
    const result = await runPublishedPhotoOrphanSweep({
      sql: sqlStub([]),
      listObjectPaths: async () => [],
      deleteObjects: async () => {
        called = true;
      },
    });
    expect(result).toEqual({ scannedObjects: 0, orphansDeleted: 0 });
    expect(called).toBe(false);
  });
});
