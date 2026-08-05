/**
 * lookupCells read-path tests (defect D-026).
 *
 * The three price columns on community_price_rollups are numeric(12,4) since
 * migration 108, which widened them from integer so the pool could carry
 * fractional per-unit RATES (2.7 cents per fluid ounce, not 3). porsager
 * returns `numeric` as a STRING, so without an explicit cast the row type's
 * declared `number` is a lie and "600.0000" travels all the way out to
 * `ItemPrice.estUnitPrice`, a field the shared schema declares `z.number()`.
 *
 * These are pure: a fake tagged-template `sql` stands in for the database, so
 * the SELECT itself is the thing under test. The runtime type is pinned
 * separately, against a real database, in
 * `integration-tests/price-resolution.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import type postgres from 'postgres';
import { lookupCells } from '../receipt-community.service';

type Sql = postgres.Sql | postgres.TransactionSql;

const AREA = {
  country: 'US',
  state: 'ID',
  city: 'Boise',
  postal: '83702',
};

/** Captures the query text and replays fixed rows. */
function sqlCapturing(
  captured: { query: string },
  rows: Array<Record<string, unknown>> = [],
): Sql {
  return ((strings: TemplateStringsArray) => {
    captured.query = strings.join(' ');
    return Promise.resolve(rows);
  }) as unknown as Sql;
}

describe('lookupCells reads the price columns as numbers (D-026)', () => {
  it('casts all three numeric price columns to float8', () => {
    const captured = { query: '' };
    return lookupCells(sqlCapturing(captured), ['coffee'], 'USD', AREA).then(
      () => {
        expect(captured.query).toContain(
          'median_unit_price::float8 AS median_unit_price',
        );
        expect(captured.query).toContain(
          'p25_unit_price::float8 AS p25_unit_price',
        );
        expect(captured.query).toContain(
          'p75_unit_price::float8 AS p75_unit_price',
        );
      },
    );
  });

  it('does not round the cast, which would undo migration 108', async () => {
    // ::integer would also produce a JS number and would also make the
    // integration assertion pass, while silently flattening 2.7 cents/fl oz
    // to 3. That is exactly the precision the widening was for.
    const captured = { query: '' };
    await lookupCells(sqlCapturing(captured), ['coffee'], 'USD', AREA);
    expect(captured.query).not.toContain('::integer');
    expect(captured.query).not.toContain('::int');
    expect(captured.query).not.toContain('round(');
  });

  it('carries a fractional median through to the picked cell', async () => {
    const captured = { query: '' };
    const cells = await lookupCells(
      sqlCapturing(captured, [
        {
          product_canonical: 'olive oil',
          geo_level: 'N',
          unit: 'floz',
          median_unit_price: 2.7,
          p25_unit_price: 2.5,
          p75_unit_price: 2.9,
          contributor_count: 25,
          week: '2026-07-27',
        },
      ]),
      ['olive oil'],
      'USD',
      AREA,
    );

    const cell = cells.get('olive oil|floz');
    expect(cell).toBeDefined();
    expect(typeof cell!.median).toBe('number');
    expect(cell!.median).toBeCloseTo(2.7, 4);
  });

  it('short-circuits without querying when there are no products', async () => {
    const captured = { query: '' };
    const cells = await lookupCells(sqlCapturing(captured), [], 'USD', AREA);
    expect(cells.size).toBe(0);
    expect(captured.query).toBe('');
  });

  it('short-circuits without querying when the area has no country', async () => {
    const captured = { query: '' };
    const cells = await lookupCells(sqlCapturing(captured), ['coffee'], 'USD', {
      ...AREA,
      country: '',
    });
    expect(cells.size).toBe(0);
    expect(captured.query).toBe('');
  });
});
