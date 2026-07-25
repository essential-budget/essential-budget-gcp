/**
 * Community price rollup job integration tests (receipt Plan 2, phase 2.5;
 * decisions 1/2/8). Repo-direct against my_eb_app_test: seeds the staging
 * shared_price_facts directly (the contribution job is tested separately), runs
 * the rollup job, and asserts on community_price_rollups + the quarantine table.
 *
 * Proves the SQL I/O contract on top of the pure-compute math:
 *   - publishes k-passing cells, suppresses below k
 *   - idempotent re-run (ON CONFLICT replaces, never duplicates)
 *   - sticky publish: a cell that drops below k PERSISTS (decision 8 / 4.1)
 *   - quarantined contributors are excluded from the read
 *   - systematic outliers accumulate strikes in shared_contributor_quarantine
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-rollup.test.ts
 *
 * (Apply migrations 081 + 082 first.)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { runReceiptRollupJob } from '../src/jobs/receipt-rollup.job';
import { K_ANONYMITY_THRESHOLD } from '../src/services/receipt-rollup.compute';

const RUN = randomUUID().slice(0, 8);
const ck = (i: number | string) => `${RUN}-c${i}`;
const prod = (name: string) => `${name}-${RUN}`;

interface SeedFact {
  contributor_key: string;
  product_canonical: string;
  unit_price: number;
  taxonomy_version?: number;
  unit?: string | null;
  currency?: string;
  week?: string;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  postal?: string | null;
}

async function insertFacts(facts: SeedFact[]): Promise<void> {
  const rows = facts.map((f) => ({
    contributor_key: f.contributor_key,
    product_canonical: f.product_canonical,
    taxonomy_version: f.taxonomy_version ?? 1,
    unit: f.unit ?? 'gal',
    unit_price: f.unit_price,
    currency: f.currency ?? 'USD',
    week: f.week ?? '2026-03-09',
    country: f.country ?? 'US',
    state: f.state === undefined ? 'ID' : f.state,
    city: f.city === undefined ? 'Boise' : f.city,
    postal: f.postal === undefined ? '83702' : f.postal,
  }));
  await sql`INSERT INTO shared_price_facts ${sql(
    rows,
    'contributor_key',
    'product_canonical',
    'taxonomy_version',
    'unit',
    'unit_price',
    'currency',
    'week',
    'country',
    'state',
    'city',
    'postal',
  )}`;
}

/** n distinct contributors for one product at a given price. */
function cohort(product: string, n: number, price: (i: number) => number) {
  return Array.from({ length: n }, (_, i) => ({
    contributor_key: ck(i),
    product_canonical: product,
    unit_price: price(i),
  }));
}

function run() {
  return runReceiptRollupJob({ sql, now: () => new Date() });
}

async function rollupsFor(product: string) {
  return sql`SELECT * FROM community_price_rollups WHERE product_canonical = ${product} ORDER BY geo_level`;
}

afterEach(async () => {
  await sql`DELETE FROM shared_price_facts WHERE contributor_key LIKE ${RUN + '-%'}`;
  await sql`DELETE FROM community_price_rollups WHERE product_canonical LIKE ${'%-' + RUN}`;
  await sql`DELETE FROM shared_contributor_quarantine WHERE contributor_key LIKE ${RUN + '-%'}`;
  // Area density is global (the job fully replaces it each run); clear it so a
  // run does not leave state for other suites.
  await sql`DELETE FROM community_area_density`;
});

describe('Community price rollup job', () => {
  test('publishes a k-passing national cell and suppresses below k', async () => {
    const product = prod('milk');
    await insertFacts(cohort(product, K_ANONYMITY_THRESHOLD, () => 300));
    const result = await run();
    expect(result.cellsPublished).toBeGreaterThanOrEqual(1);

    const cells = (await rollupsFor(product)) as Array<Record<string, unknown>>;
    const national = cells.find((c) => c.geo_level === 'N')!;
    // numeric column (fractional canonical rates since 108) -> string row value
    expect(Number(national.median_unit_price)).toBe(300);
    expect(national.contributor_count).toBe(K_ANONYMITY_THRESHOLD);

    // Below-k product publishes nothing.
    const sparse = prod('eggs');
    await insertFacts(cohort(sparse, K_ANONYMITY_THRESHOLD - 1, () => 250));
    await run();
    expect((await rollupsFor(sparse)).length).toBe(0);

    // Area density is refreshed even for the below-k area (the build-your-area
    // source): the postal cell records the distinct contributors regardless of
    // whether any product cell published.
    const [density] = (await sql`
      SELECT contributor_count FROM community_area_density
      WHERE geo_level = 'P' AND country = 'US' AND postal = '83702'
    `) as Array<{ contributor_count: number }>;
    expect(density.contributor_count).toBe(K_ANONYMITY_THRESHOLD);
  });

  test('is idempotent: re-running replaces, never duplicates', async () => {
    const product = prod('bread');
    await insertFacts(cohort(product, K_ANONYMITY_THRESHOLD, () => 199));
    await run();
    await run();
    const national = (
      (await rollupsFor(product)) as Array<Record<string, unknown>>
    ).filter((c) => c.geo_level === 'N');
    expect(national).toHaveLength(1); // not duplicated
    expect(Number(national[0].median_unit_price)).toBe(199);
  });

  test('sticky publish: a cell that drops below k persists with its last values', async () => {
    const product = prod('butter');
    await insertFacts(cohort(product, K_ANONYMITY_THRESHOLD, () => 500));
    await run();
    const before = (
      (await rollupsFor(product)) as Array<Record<string, unknown>>
    ).find((c) => c.geo_level === 'N')!;
    expect(before.contributor_count).toBe(K_ANONYMITY_THRESHOLD);

    // Remove most contributors so the cell would now be below k.
    await sql`
      DELETE FROM shared_price_facts
      WHERE product_canonical = ${product}
        AND contributor_key <> ${ck(0)} AND contributor_key <> ${ck(1)}
    `;
    await run();

    const after = (
      (await rollupsFor(product)) as Array<Record<string, unknown>>
    ).find((c) => c.geo_level === 'N');
    // The published aggregate persists (decision 8) at its last k-passing value.
    expect(after).toBeDefined();
    expect(after!.contributor_count).toBe(K_ANONYMITY_THRESHOLD);
  });

  test('excludes quarantined contributors from the rollup', async () => {
    const product = prod('cheese');
    // 19 legit + 1 quarantined contributor = 20 facts, but the quarantined one
    // does not count, so the cell stays below k and is suppressed.
    await insertFacts(cohort(product, 19, () => 400));
    await insertFacts([
      {
        contributor_key: ck('quar'),
        product_canonical: product,
        unit_price: 400,
      },
    ]);
    await sql`
      INSERT INTO shared_contributor_quarantine (contributor_key, outlier_strikes, quarantined)
      VALUES (${ck('quar')}, 3, true)
    `;
    await run();
    expect((await rollupsFor(product)).length).toBe(0);
  });

  test('accumulates a strike for a systematically-outlying contributor', async () => {
    // Two products, each 21 legit (spread -> MAD > 0) + the same outlier, so the
    // outlier participates in 8 cells (2 products x 4 geo levels) and is outlying
    // in all of them: a strike.
    for (const name of ['oj', 'soda']) {
      const product = prod(name);
      await insertFacts(cohort(product, 21, (i) => (i % 2 === 0 ? 295 : 305)));
      await insertFacts([
        {
          contributor_key: ck('badguy'),
          product_canonical: product,
          unit_price: 99999,
        },
      ]);
    }
    const result = await run();
    expect(result.contributorsStruck).toBe(1);

    const [q] = (await sql`
      SELECT outlier_strikes, quarantined FROM shared_contributor_quarantine
      WHERE contributor_key = ${ck('badguy')}
    `) as Array<{ outlier_strikes: number; quarantined: boolean }>;
    expect(q.outlier_strikes).toBe(1);
    expect(q.quarantined).toBe(false); // threshold is 3
  });
});
