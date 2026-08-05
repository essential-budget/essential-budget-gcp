/**
 * The community price rollup job (`receipt-price-rollup`).
 *
 * The statistics themselves (k-anonymity, the MAD outlier cut, strike rates)
 * are covered by `services/__tests__/receipt-rollup.compute.test.ts`. What was
 * covered only by integration tests, which the core gate skips, is everything
 * around them: which facts the job is allowed to read, what it publishes, and
 * how it replaces the area-density table.
 *
 * Two properties here are privacy-load-bearing rather than merely correct.
 * Quarantined contributors must not reach the aggregate, and the published
 * cell must carry the k-anonymity the compute step enforced. A rollup that
 * silently reads the wrong rows publishes numbers that look entirely normal.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';
import { K_ANONYMITY_THRESHOLD } from '../../services/receipt-rollup.compute';

const { runReceiptRollupJob } = await import('../receipt-rollup.job');

interface RecordedCall {
  text: string;
  values: unknown[];
}

interface RollupSql {
  sql: Sql;
  calls: RecordedCall[];
  txCalls: RecordedCall[];
  /** Rows handed to the bulk-insert helper, if the publish ran. */
  publishedRows: Array<Record<string, unknown>> | null;
}

/**
 * The job uses three shapes of the client: tagged templates, the bulk-insert
 * helper `sql(rows, ...columns)`, and `sql.begin(tx => ...)` for the density
 * refresh. A plain call is distinguishable from a tagged template because only
 * the latter carries `.raw`.
 */
function createRollupSql(
  options: {
    factRows?: Array<Record<string, unknown>>;
    areasInserted?: number;
  } = {},
): RollupSql {
  const calls: RecordedCall[] = [];
  const txCalls: RecordedCall[] = [];
  const state = {
    publishedRows: null as Array<Record<string, unknown>> | null,
  };

  const record = (
    into: RecordedCall[],
    strings: TemplateStringsArray,
    values: unknown[],
  ) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    into.push({ text, values });
    return text;
  };

  const sql = (first: unknown, ...values: unknown[]) => {
    // Bulk-insert helper form: sql(rows, ...columnNames)
    if (!(first as TemplateStringsArray)?.raw) {
      state.publishedRows = first as Array<Record<string, unknown>>;
      return { __helper: true };
    }
    const text = record(calls, first as TemplateStringsArray, values);
    if (text.includes('FROM shared_price_facts f WHERE NOT EXISTS')) {
      return Promise.resolve(options.factRows ?? []);
    }
    return Promise.resolve([]);
  };

  const tx = (first: TemplateStringsArray, ...values: unknown[]) => {
    const text = record(txCalls, first, values);
    if (text.startsWith('INSERT INTO community_area_density')) {
      return Promise.resolve(
        Array.from({ length: options.areasInserted ?? 0 }, () => ({
          geo_level: 'N',
        })),
      );
    }
    return Promise.resolve([]);
  };

  (sql as unknown as { begin: unknown }).begin = async (
    fn: (t: unknown) => Promise<unknown>,
  ) => fn(tx);

  return {
    sql: sql as unknown as Sql,
    calls,
    txCalls,
    get publishedRows() {
      return state.publishedRows;
    },
  };
}

const NOW = () => new Date(2026, 7, 1);

/** k distinct contributors on one product/geo/week, so exactly one cell clears k. */
function factRowsClearingK(unitPrice: string | number = '250') {
  return Array.from({ length: K_ANONYMITY_THRESHOLD }, (_, i) => ({
    contributor_key: `key-${i}`,
    product_canonical: 'milk-whole-1gal',
    taxonomy_version: '1',
    unit: 'gal',
    unit_price: unitPrice,
    currency: 'USD',
    week: '2026-07-27',
    country: 'US',
    state: 'CA',
    city: 'San Francisco',
    postal: '94110',
  }));
}

describe('reading the facts', () => {
  it('excludes quarantined contributors from the aggregate', async () => {
    const rollup = createRollupSql();

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // A quarantined contributor is one the job has already decided is
    // systematically off. Reading them back in re-poisons every median they
    // touch, and the published number looks perfectly ordinary.
    const read = rollup.calls.find((c) =>
      c.text.includes('FROM shared_price_facts'),
    );
    expect(read?.text).toContain('WHERE NOT EXISTS');
    expect(read?.text).toContain('shared_contributor_quarantine');
    expect(read?.text).toContain('q.quarantined = true');
  });

  it('reports how many facts it read', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    expect(result.factsRead).toBe(K_ANONYMITY_THRESHOLD);
  });

  it('reads the facts table exactly once', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // The comment on the query calls this "the ONLY scan of this table", and
    // it is the largest table in the feature.
    const scans = rollup.calls.filter((c) =>
      c.text.includes('FROM shared_price_facts f WHERE NOT EXISTS'),
    );
    expect(scans).toHaveLength(1);
  });
});

describe('publishing cells', () => {
  it('publishes nothing when no cell reaches k', async () => {
    const rollup = createRollupSql({
      factRows: factRowsClearingK().slice(0, K_ANONYMITY_THRESHOLD - 1),
    });

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // Below k the cell must not exist at all. Publishing it would expose an
    // aggregate over too few contributors, which is the whole guarantee.
    expect(result.cellsPublished).toBe(0);
    expect(rollup.publishedRows).toBeNull();
  });

  it('publishes the cells that cleared k', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    expect(result.cellsPublished).toBeGreaterThan(0);
    expect(rollup.publishedRows).not.toBeNull();
    expect(rollup.publishedRows).toHaveLength(result.cellsPublished);
  });

  // porsager returns numeric columns as STRINGS. Without the Number() coercion
  // the medians would be computed over strings and published as strings, which
  // is exactly the class of bug D-026 was.
  it('coerces the string prices the driver returns before aggregating', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK('250') });

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    const cell = rollup.publishedRows?.[0];
    expect(typeof cell?.median_unit_price).toBe('number');
    expect(cell?.median_unit_price).toBe(250);
    expect(typeof cell?.taxonomy_version).toBe('number');
  });

  it('upserts, so a cell that drops below k keeps its last published value', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    const publish = rollup.calls.find((c) =>
      c.text.includes('INSERT INTO community_price_rollups'),
    );
    expect(publish?.text).toContain('ON CONFLICT');
    expect(publish?.text).toContain('DO UPDATE SET');
  });

  it('carries the contributor count into the published row', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    const cell = rollup.publishedRows?.[0];
    expect(cell?.contributor_count).toBe(K_ANONYMITY_THRESHOLD);
  });
});

describe('quarantine strikes', () => {
  it('writes no strike when nobody is systematically outlying', async () => {
    const rollup = createRollupSql({ factRows: factRowsClearingK() });

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // Identical prices means no outliers, so a strike here would be punishing
    // contributors for agreeing with each other.
    expect(result.contributorsStruck).toBe(0);
    expect(
      rollup.calls.some((c) =>
        c.text.includes('INSERT INTO shared_contributor_quarantine'),
      ),
    ).toBe(false);
  });

  it('reports the threshold that this run applied', async () => {
    const rollup = createRollupSql();

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // Recorded so contributorsStruck can be read back later against the
    // threshold in force at the time (D-031).
    expect(result.quarantineThreshold).toBe(3);
  });
});

describe('the area-density refresh', () => {
  it('runs as one transaction', async () => {
    const rollup = createRollupSql();

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    // A DELETE + INSERT full replace outside a transaction leaves the table
    // empty for any request that reads between the two.
    expect(rollup.txCalls.length).toBeGreaterThan(0);
    expect(
      rollup.calls.some((c) =>
        c.text.includes('DELETE FROM community_area_density'),
      ),
    ).toBe(false);
  });

  // The contribution and rollup crons are at-least-once, so Cloud Scheduler can
  // start a second run while the first is still going. Two full replaces racing
  // is a deadlock or a collision.
  it('takes the advisory lock before emptying the table', async () => {
    const rollup = createRollupSql();

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    const lockAt = rollup.txCalls.findIndex((c) =>
      c.text.includes('pg_advisory_xact_lock'),
    );
    const deleteAt = rollup.txCalls.findIndex((c) =>
      c.text.includes('DELETE FROM community_area_density'),
    );
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(deleteAt).toBeGreaterThan(lockAt);
  });

  it('excludes quarantined contributors from the density counts too', async () => {
    const rollup = createRollupSql();

    await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    const insert = rollup.txCalls.find((c) =>
      c.text.startsWith('INSERT INTO community_area_density'),
    );
    // Must match the rollup read, or the "build your area" percentage counts
    // contributors whose facts were excluded from every published cell.
    expect(insert?.text).toContain('q.quarantined = true');
    expect(insert?.text).toContain('COUNT(DISTINCT contributor_key)');
  });

  it('reports how many area rows it wrote', async () => {
    const rollup = createRollupSql({ areasInserted: 4 });

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    expect(result.areasRefreshed).toBe(4);
  });
});

describe('the result written to job_execution_log', () => {
  it('reports every counter for an empty run', async () => {
    const rollup = createRollupSql();

    const result = await runReceiptRollupJob({ sql: rollup.sql, now: NOW });

    expect(result).toEqual({
      factsRead: 0,
      cellsPublished: 0,
      contributorsStruck: 0,
      areasRefreshed: 0,
      quarantineThreshold: 3,
    });
  });
});
