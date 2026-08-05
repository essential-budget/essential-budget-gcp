/**
 * The monthly Plaid partition job.
 *
 * This job DROPS partitions of `plaid_synced_transactions` once they age past
 * the TTL, which removes every row in them at once. It reached production with
 * no test of any kind despite being written for injection ("TESTABILITY: All
 * external dependencies are injectable" in its own header), and it was missing
 * from the delete-first list in the scheduled-jobs isolation plan, so nothing
 * flagged it while the eight row-level delete jobs were being covered.
 *
 * The TTL boundary is the whole point. One month either side of it is the
 * difference between dropping a partition of live transactions and keeping one
 * that should have gone, and neither outcome raises anything at the time.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';

const { runPlaidPartitionManagement } = await import(
  '../plaid-partition-management.job'
);

/**
 * Mid-August 2026, in LOCAL time: the job builds partition dates with
 * `new Date(year, month, 1)`, which is local, so the fixed clock has to be too
 * or the boundary assertions would drift by a timezone.
 */
const NOW = new Date(2026, 7, 15);

/** With the default 12-month TTL and the clock above, the cutoff is 1 Aug 2025. */
const PARTITION_AT_CUTOFF = 'plaid_synced_transactions_2025_08';
const PARTITION_ONE_MONTH_OLDER = 'plaid_synced_transactions_2025_07';
const PARTITION_ONE_MONTH_NEWER = 'plaid_synced_transactions_2025_09';

interface RoutedSql {
  sql: Sql;
  /** Names passed to fn_drop_plaid_partition, in order. */
  drops: string[];
  /** The `i` bound into each fn_create_plaid_partition call, in order. */
  createOffsets: unknown[];
}

/**
 * Routes by query text rather than call order: the job interleaves creates,
 * a catalogue read, drops and a count, and an order-indexed fake would have to
 * be rewritten every time the job's internal sequence moved.
 */
function createRoutedSql(
  options: {
    created?: Array<string | null>;
    existing?: string[];
    defaultRows?: number;
  } = {},
): RoutedSql {
  const drops: string[] = [];
  const createOffsets: unknown[] = [];
  let createCall = 0;

  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();

    if (text.includes('fn_create_plaid_partition')) {
      createOffsets.push(values[0]);
      const name = options.created?.[createCall] ?? null;
      createCall += 1;
      return Promise.resolve([{ partition_name: name }]);
    }
    if (text.includes('fn_drop_plaid_partition')) {
      drops.push(values[0] as string);
      return Promise.resolve([]);
    }
    if (text.includes('FROM pg_class')) {
      return Promise.resolve(
        (options.existing ?? []).map((partition_name) => ({ partition_name })),
      );
    }
    if (text.includes('plaid_synced_transactions_default')) {
      return Promise.resolve([{ row_count: options.defaultRows ?? 0 }]);
    }
    throw new Error(`unexpected query: ${text}`);
  };

  return { sql: sql as unknown as Sql, drops, createOffsets };
}

describe('creating partitions ahead of time', () => {
  it('creates the current month and three ahead by default', async () => {
    const { sql, createOffsets } = createRoutedSql();

    await runPlaidPartitionManagement({ sql, now: () => NOW });

    // Inclusive of both ends: without the current month, the month a
    // transaction lands in may have no partition to land in.
    expect(createOffsets).toEqual([0, 1, 2, 3]);
  });

  it('honours a narrower lookahead', async () => {
    const { sql, createOffsets } = createRoutedSql();

    await runPlaidPartitionManagement({ sql, monthsAhead: 1, now: () => NOW });

    expect(createOffsets).toEqual([0, 1]);
  });

  it('reports only the partitions it actually created', async () => {
    // fn_create_plaid_partition returns null when the partition already
    // exists, which is the normal case for the current month.
    const { sql } = createRoutedSql({
      created: [null, null, 'plaid_synced_transactions_2026_10', null],
    });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(result.partitionsCreated).toEqual([
      'plaid_synced_transactions_2026_10',
    ]);
  });
});

describe('dropping partitions past the TTL', () => {
  it('keeps a partition exactly at the cutoff', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [PARTITION_AT_CUTOFF],
    });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    // Strictly older than the cutoff, not older-or-equal. The partition for
    // the cutoff month still holds transactions inside the retention window.
    expect(drops).toEqual([]);
    expect(result.partitionsDropped).toEqual([]);
  });

  it('drops the partition one month past the cutoff', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [PARTITION_ONE_MONTH_OLDER],
    });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(drops).toEqual([PARTITION_ONE_MONTH_OLDER]);
    expect(result.partitionsDropped).toEqual([PARTITION_ONE_MONTH_OLDER]);
  });

  it('keeps everything newer than the cutoff', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [
        PARTITION_AT_CUTOFF,
        PARTITION_ONE_MONTH_NEWER,
        'plaid_synced_transactions_2026_08',
      ],
    });

    await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(drops).toEqual([]);
  });

  it('drops only what is past the cutoff when the two are mixed', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [
        'plaid_synced_transactions_2024_12',
        PARTITION_ONE_MONTH_OLDER,
        PARTITION_AT_CUTOFF,
        PARTITION_ONE_MONTH_NEWER,
      ],
    });

    await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(drops).toEqual([
      'plaid_synced_transactions_2024_12',
      PARTITION_ONE_MONTH_OLDER,
    ]);
  });

  it('honours a shorter TTL', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [PARTITION_AT_CUTOFF, PARTITION_ONE_MONTH_NEWER],
    });

    // A 6-month TTL moves the cutoff to 1 Feb 2026, so both are now past it.
    await runPlaidPartitionManagement({ sql, ttlMonths: 6, now: () => NOW });

    expect(drops).toEqual([PARTITION_AT_CUTOFF, PARTITION_ONE_MONTH_NEWER]);
  });

  it('ignores a partition whose name has no YYYY_MM suffix', async () => {
    const { sql, drops } = createRoutedSql({
      existing: [
        'plaid_synced_transactions_archive',
        PARTITION_ONE_MONTH_OLDER,
      ],
    });

    // An unparseable name cannot be dated, so it must not be dropped on a
    // guess. It is skipped and the datable one is still handled.
    await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(drops).toEqual([PARTITION_ONE_MONTH_OLDER]);
  });

  it('drops a name rebuilt from the parsed date, not the name it read', async () => {
    const { sql, drops } = createRoutedSql({
      existing: ['plaid_synced_transactions_x"; SELECT 1 --_2025_07'],
    });

    await runPlaidPartitionManagement({ sql, now: () => NOW });

    // The job reconstructs the name from the two captured groups rather than
    // passing the catalogue string through. Nothing between the prefix and the
    // date can reach fn_drop_plaid_partition.
    expect(drops).toEqual([PARTITION_ONE_MONTH_OLDER]);
  });

  it('does not mutate the clock it was handed', async () => {
    const shared = new Date(NOW);
    const { sql } = createRoutedSql();

    await runPlaidPartitionManagement({ sql, now: () => shared });

    expect(shared).toEqual(NOW);
  });
});

describe('the DEFAULT partition', () => {
  it('reports zero rows when range coverage is complete', async () => {
    const { sql } = createRoutedSql({ defaultRows: 0 });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(result.defaultPartitionRows).toBe(0);
  });

  // Rows here mean transactions landed outside every defined range, so a month
  // is missing a partition. The count is the only signal that has happened.
  it('reports the row count when transactions fell outside every range', async () => {
    const { sql } = createRoutedSql({ defaultRows: 17 });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(result.defaultPartitionRows).toBe(17);
  });

  it('reports zero when the count query returns nothing', async () => {
    const { sql } = createRoutedSql();
    const emptyCount = (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) => {
      const text = strings.join('?');
      if (text.includes('plaid_synced_transactions_default')) {
        return Promise.resolve([]);
      }
      return (sql as unknown as (...a: unknown[]) => Promise<unknown>)(
        strings,
        ...values,
      );
    };

    const result = await runPlaidPartitionManagement({
      sql: emptyCount as unknown as Sql,
      now: () => NOW,
    });

    expect(result.defaultPartitionRows).toBe(0);
  });
});

describe('the result written to job_execution_log', () => {
  it('records what was created, what was dropped, and the default count', async () => {
    const { sql } = createRoutedSql({
      created: ['plaid_synced_transactions_2026_11', null, null, null],
      existing: [PARTITION_ONE_MONTH_OLDER, PARTITION_AT_CUTOFF],
      defaultRows: 2,
    });

    const result = await runPlaidPartitionManagement({ sql, now: () => NOW });

    expect(result).toEqual({
      partitionsCreated: ['plaid_synced_transactions_2026_11'],
      partitionsDropped: [PARTITION_ONE_MONTH_OLDER],
      defaultPartitionRows: 2,
    });
  });

  it('excludes the default partition from the catalogue it considers dropping', async () => {
    const { sql, calls } = (() => {
      const routed = createRoutedSql();
      const seen: string[] = [];
      const wrapped = (strings: TemplateStringsArray, ...values: unknown[]) => {
        seen.push(strings.join('?').replace(/\s+/g, ' ').trim());
        return (routed.sql as unknown as (...a: unknown[]) => Promise<unknown>)(
          strings,
          ...values,
        );
      };
      return { sql: wrapped as unknown as Sql, calls: seen };
    })();

    await runPlaidPartitionManagement({ sql, now: () => NOW });

    const catalogueQuery = calls.find((text) => text.includes('FROM pg_class'));
    expect(catalogueQuery).toContain(
      "c.relname != 'plaid_synced_transactions_default'",
    );
  });
});
