/**
 * Unit Tests: receipt orphan sweep (receipt plan 1, 7.11 backstop) with
 * injected deps - no Storage, no DB beyond the injected sql stub.
 */

import { describe, it, expect } from 'bun:test';
import { runReceiptOrphanSweep } from '../receipt-maintenance.job';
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
