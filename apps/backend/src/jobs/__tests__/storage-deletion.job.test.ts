/**
 * The storage-deletion drain (`storage-deletion-drain`, nightly).
 *
 * This job is the outbox that makes receipt-image deletion durable: a row in
 * `pending_storage_deletions` is the promise that an object WILL be removed
 * from Storage, and the row is only allowed to disappear once Storage has
 * confirmed the object is gone. The two failure directions are both bad and
 * neither is loud:
 *
 *  - deleting the queue row for an object that was NOT deleted orphans the
 *    object permanently, with nothing left pointing at it;
 *  - never giving up on a permanently-bad path stalls the FIFO head so
 *    everything queued behind it stops being deleted.
 *
 * Until now this was covered only by `integration-tests/storage-deletion-outbox.test.ts`,
 * which the core gate skips (it needs docker redis + the e2e database), so a
 * change here could go green locally and on the fast CI leg.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';
import type { StorageDeleteOutcome } from '../../services/receipt-image.service';

const {
  runStorageDeletionDrain,
  STORAGE_DELETION_POISON_ATTEMPTS,
  TIME_BUDGET_MS,
} = await import('../storage-deletion.job');

/** Comfortably past the budget, derived so raising the budget cannot silently
 * turn these tests into assertions about nothing. They previously hardcoded
 * 130s against a 120s budget; at the nightly budget that number is INSIDE the
 * window and both tests failed for a reason unrelated to what they check. */
const PAST_BUDGET_MS = TIME_BUDGET_MS + 10_000;

const { DEFAULT_JOB_DEADLINE_MS } = await import('../scheduled-job-cli');

describe('the budget against the runner deadline', () => {
  // These constants live in different modules and mean nothing apart. If the
  // budget ever reached the runner's deadline the drain would be abandoned
  // mid-run and never report `hasMore`, so the backlog would look drained.
  it('leaves the run time to finish and report', () => {
    expect(TIME_BUDGET_MS).toBeLessThan(DEFAULT_JOB_DEADLINE_MS);
    expect(DEFAULT_JOB_DEADLINE_MS - TIME_BUDGET_MS).toBeGreaterThanOrEqual(
      60_000,
    );
  });
});

interface DrainSql {
  sql: Sql;
  /** Paths whose queue row was deleted, flattened across batches. */
  deletedPaths: string[];
  /** [path, error] recorded by each attempts-increment. */
  backoffs: Array<[string, unknown]>;
  /** The skip array bound into each batch SELECT, in order. */
  skipsSeen: string[][];
  selectCount: number;
}

/**
 * Routes by query text. The drain loops until a SELECT comes back empty, so
 * batches are served in order and anything past the end is the empty result
 * that ends the loop.
 */
function createDrainSql(
  options: { batches?: string[][]; poisoned?: number } = {},
): DrainSql {
  const batches = options.batches ?? [];
  const deletedPaths: string[] = [];
  const backoffs: Array<[string, unknown]> = [];
  const skipsSeen: string[][] = [];
  let selectCount = 0;

  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();

    if (text.includes('FROM pending_storage_deletions WHERE attempts <')) {
      skipsSeen.push([...((values[1] as string[]) ?? [])]);
      const batch = batches[selectCount] ?? [];
      selectCount += 1;
      return Promise.resolve(batch.map((object_path) => ({ object_path })));
    }
    if (text.startsWith('DELETE FROM pending_storage_deletions')) {
      const paths = values[0] as string[];
      deletedPaths.push(...paths);
      return Promise.resolve(paths.map((_, i) => ({ id: `row-${i}` })));
    }
    if (text.startsWith('UPDATE pending_storage_deletions')) {
      backoffs.push([values[1] as string, values[0]]);
      return Promise.resolve([]);
    }
    if (text.includes('count(*)')) {
      return Promise.resolve([{ count: String(options.poisoned ?? 0) }]);
    }
    throw new Error(`unexpected query: ${text}`);
  };

  return {
    sql: sql as unknown as Sql,
    deletedPaths,
    backoffs,
    skipsSeen,
    get selectCount() {
      return selectCount;
    },
  };
}

const allOk = (paths: string[]): StorageDeleteOutcome[] =>
  paths.map((path) => ({ path, ok: true }));

/** A clock that never advances, so the time budget is never the reason a test stops. */
const frozenClock = () => {
  const at = new Date(2026, 7, 1, 3, 0, 0);
  return () => new Date(at);
};

describe('an empty queue', () => {
  it('does nothing and reports nothing', async () => {
    const drain = createDrainSql();

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [],
      now: frozenClock(),
    });

    expect(result).toEqual({
      processed: 0,
      deleted: 0,
      failed: 0,
      poisoned: 0,
      hasMore: false,
    });
    expect(drain.deletedPaths).toEqual([]);
  });

  it('does not call Storage at all', async () => {
    const drain = createDrainSql();
    let deleteCalls = 0;

    await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => {
        deleteCalls += 1;
        return [];
      },
      now: frozenClock(),
    });

    expect(deleteCalls).toBe(0);
  });
});

describe('draining confirmed deletions', () => {
  it('removes the queue row for every object Storage confirmed', async () => {
    const drain = createDrainSql({ batches: [['a.jpg', 'b.jpg']] });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) => allOk(paths),
      now: frozenClock(),
    });

    expect(drain.deletedPaths).toEqual(['a.jpg', 'b.jpg']);
    expect(result.deleted).toBe(2);
    expect(result.processed).toBe(2);
    expect(result.failed).toBe(0);
  });

  it('keeps draining until a batch comes back empty', async () => {
    const drain = createDrainSql({
      batches: [['a.jpg'], ['b.jpg'], ['c.jpg']],
    });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) => allOk(paths),
      now: frozenClock(),
    });

    expect(drain.deletedPaths).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(result.deleted).toBe(3);
    expect(result.hasMore).toBe(false);
  });

  it('reads the queue in FIFO order under the poison cap', async () => {
    const drain = createDrainSql({ batches: [['a.jpg']] });
    const texts: string[] = [];
    const recording = (strings: TemplateStringsArray, ...values: unknown[]) => {
      texts.push(strings.join('?').replace(/\s+/g, ' ').trim());
      return (drain.sql as unknown as (...a: unknown[]) => Promise<unknown>)(
        strings,
        ...values,
      );
    };

    await runStorageDeletionDrain({
      sql: recording as unknown as Sql,
      deleteObjects: async (paths) => allOk(paths),
      now: frozenClock(),
    });

    const select = texts.find((t) =>
      t.includes('FROM pending_storage_deletions WHERE attempts <'),
    );
    expect(select).toContain('ORDER BY enqueued_at');
  });
});

describe('a path Storage would not delete', () => {
  // The whole point of the outbox. Deleting the row here would drop the only
  // record that the object still needs removing, and nothing would ever look
  // at it again.
  it('never deletes the queue row for a failed path', async () => {
    const drain = createDrainSql({ batches: [['good.jpg', 'bad.jpg']] });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [
        { path: 'good.jpg', ok: true },
        { path: 'bad.jpg', ok: false, error: 'permission denied' },
      ],
      now: frozenClock(),
    });

    expect(drain.deletedPaths).toEqual(['good.jpg']);
    expect(drain.deletedPaths).not.toContain('bad.jpg');
    expect(result.deleted).toBe(1);
    expect(result.failed).toBe(1);
  });

  it('increments attempts and records why it failed', async () => {
    const drain = createDrainSql({ batches: [['bad.jpg']] });

    await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [
        { path: 'bad.jpg', ok: false, error: 'permission denied' },
      ],
      now: frozenClock(),
    });

    expect(drain.backoffs).toEqual([['bad.jpg', 'permission denied']]);
  });

  it('records a placeholder when the failure carried no message', async () => {
    const drain = createDrainSql({ batches: [['bad.jpg']] });

    await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [{ path: 'bad.jpg', ok: false }],
      now: frozenClock(),
    });

    // last_error is the only breadcrumb for a poisoned row, so it must never
    // be left null by a failure that arrived without a message.
    expect(drain.backoffs).toEqual([['bad.jpg', 'unknown error']]);
  });

  // Without the skip set the same failing path sits at the FIFO head and is
  // re-selected forever inside a single run, and nothing behind it drains.
  it('excludes a failed path from re-selection for the rest of the run', async () => {
    const drain = createDrainSql({
      batches: [['bad.jpg'], ['next.jpg']],
    });

    await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) =>
        paths.map((path) => ({
          path,
          ok: path !== 'bad.jpg',
          error: path === 'bad.jpg' ? 'still failing' : undefined,
        })),
      now: frozenClock(),
    });

    expect(drain.skipsSeen[0]).toEqual([]);
    expect(drain.skipsSeen[1]).toEqual(['bad.jpg']);
  });

  it('leaves a failed path queued for the next run', async () => {
    const drain = createDrainSql({ batches: [['bad.jpg']] });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [
        { path: 'bad.jpg', ok: false, error: 'boom' },
      ],
      now: frozenClock(),
    });

    expect(drain.deletedPaths).toEqual([]);
    expect(result.processed).toBe(1);
    expect(result.deleted).toBe(0);
  });
});

describe('the poison cap', () => {
  it('reports the standing backlog of paths it has given up retrying', async () => {
    const drain = createDrainSql({ poisoned: 3 });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async () => [],
      now: frozenClock(),
    });

    // Left queued and surfaced rather than deleted: a permanently-bad path
    // should be visible in the job log, not silently dropped.
    expect(result.poisoned).toBe(3);
  });

  it('counts the backlog even when this run drained cleanly', async () => {
    const drain = createDrainSql({ batches: [['a.jpg']], poisoned: 2 });

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) => allOk(paths),
      now: frozenClock(),
    });

    expect(result.deleted).toBe(1);
    expect(result.poisoned).toBe(2);
  });

  it('treats a missing count row as no backlog rather than NaN', async () => {
    const sql = (strings: TemplateStringsArray) => {
      const text = strings.join('?').replace(/\s+/g, ' ').trim();
      if (text.includes('count(*)')) return Promise.resolve([]);
      return Promise.resolve([]);
    };

    const result = await runStorageDeletionDrain({
      sql: sql as unknown as Sql,
      deleteObjects: async () => [],
      now: frozenClock(),
    });

    expect(result.poisoned).toBe(0);
  });

  it('selects only rows under the cap', async () => {
    const drain = createDrainSql({ batches: [['a.jpg']] });
    const values: unknown[][] = [];
    const recording = (strings: TemplateStringsArray, ...v: unknown[]) => {
      const text = strings.join('?').replace(/\s+/g, ' ').trim();
      if (text.includes('FROM pending_storage_deletions WHERE attempts <')) {
        values.push(v);
      }
      return (drain.sql as unknown as (...a: unknown[]) => Promise<unknown>)(
        strings,
        ...v,
      );
    };

    await runStorageDeletionDrain({
      sql: recording as unknown as Sql,
      deleteObjects: async (paths) => allOk(paths),
      now: frozenClock(),
    });

    expect(values[0][0]).toBe(STORAGE_DELETION_POISON_ATTEMPTS);
  });
});

describe('the time budget', () => {
  // At a nightly cadence the budget is no longer about overlapping runs; it is
  // the ceiling that keeps a run inside the job runner's own deadline, so the
  // drain reports hasMore itself instead of being abandoned mid-batch.
  it('stops and reports hasMore when the budget is spent', async () => {
    const drain = createDrainSql({
      batches: [['a.jpg'], ['b.jpg'], ['c.jpg']],
    });
    let call = 0;
    const start = new Date(2026, 7, 1, 3, 0, 0).getTime();

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) => allOk(paths),
      // First read starts the clock, second is inside budget, third is past it.
      now: () => {
        const offsets = [0, 0, PAST_BUDGET_MS];
        const offset = offsets[Math.min(call, offsets.length - 1)];
        call += 1;
        return new Date(start + offset);
      },
    });

    expect(result.hasMore).toBe(true);
    // Stopped early: the third batch was never read.
    expect(drain.deletedPaths).toEqual(['a.jpg']);
  });

  it('still reports the poison backlog after stopping early', async () => {
    const drain = createDrainSql({ batches: [['a.jpg']], poisoned: 4 });
    let call = 0;
    const start = new Date(2026, 7, 1, 3, 0, 0).getTime();

    const result = await runStorageDeletionDrain({
      sql: drain.sql,
      deleteObjects: async (paths) => allOk(paths),
      now: () => {
        const offset = call === 0 ? 0 : PAST_BUDGET_MS;
        call += 1;
        return new Date(start + offset);
      },
    });

    expect(result.hasMore).toBe(true);
    expect(result.poisoned).toBe(4);
  });
});
