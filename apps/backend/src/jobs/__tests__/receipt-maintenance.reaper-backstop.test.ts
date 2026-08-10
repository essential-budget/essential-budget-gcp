/**
 * The receipt-maintenance job the existing suite does not reach.
 *
 * `receipt-maintenance.job.test.ts` covers `runReceiptOrphanSweep` only.
 * `receipt-price-contribution-backstop` (weekly) DELETES from
 * `shared_price_facts`, and its predicate is an anti-match against a rebuilt
 * key set. Two ways that goes wrong destroy the whole community price corpus
 * in one statement, so both are pinned below.
 *
 * This file also covered `receipt-parse-reaper` until that job was removed:
 * staleness is now derived by `freeCapGuardSql` and by the write-on-read check
 * the receipt routes call, so there is no scheduled reaper left to unit test.
 * The write-on-read path is exercised in `integration-tests/`.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';

const { runReceiptContributionBackstop } = await import(
  '../receipt-maintenance.job'
);

describe('receipt-price-contribution-backstop', () => {
  interface BackstopSql {
    sql: Sql;
    /** The key array bound into the sweep DELETE, if it ran. */
    sweptAgainst: string[] | null;
    userPageCursors: unknown[];
    deleteRan: boolean;
  }

  function createBackstopSql(
    userPages: string[][],
    sweptCount = 0,
  ): BackstopSql {
    const state: BackstopSql = {
      sql: null as unknown as Sql,
      sweptAgainst: null,
      userPageCursors: [],
      deleteRan: false,
    };
    let page = 0;

    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?').replace(/\s+/g, ' ').trim();

      if (text.includes('SELECT id FROM users')) {
        state.userPageCursors.push(values[0]);
        const ids = userPages[page] ?? [];
        page += 1;
        return Promise.resolve(ids.map((id) => ({ id })));
      }
      if (text.includes('DELETE FROM shared_price_facts')) {
        state.deleteRan = true;
        state.sweptAgainst = values[0] as string[];
        return Promise.resolve(
          Array.from({ length: sweptCount }, (_, i) => ({ id: `f${i}` })),
        );
      }
      throw new Error(`unexpected query: ${text}`);
    };

    state.sql = sql as unknown as Sql;
    return state;
  }

  const SECRET = 'test-contributor-secret';

  it('scans every user across pages and sweeps against the full key set', async () => {
    const backstop = createBackstopSql([['u1', 'u2'], ['u3'], []], 2);

    const result = await runReceiptContributionBackstop({
      sql: backstop.sql,
      secret: SECRET,
    });

    expect(result).toEqual({ usersScanned: 3, factsSwept: 2 });
    expect(backstop.sweptAgainst).toHaveLength(3);
  });

  // If pagination stops early the key set is incomplete, and every fact
  // belonging to a user on an unread page fails the anti-match and is deleted.
  // The users are real and their contributions are gone.
  it('pages with a cursor that advances past the last id it read', async () => {
    const backstop = createBackstopSql([['u1', 'u2'], ['u3'], []]);

    await runReceiptContributionBackstop({
      sql: backstop.sql,
      secret: SECRET,
    });

    expect(backstop.userPageCursors).toEqual([
      '00000000-0000-0000-0000-000000000000',
      'u2',
      'u3',
    ]);
  });

  // `contributor_key <> ALL('{}')` is TRUE for every row, so without this
  // guard an empty user set deletes the entire price corpus in one statement.
  it('refuses to sweep at all when no user exists', async () => {
    const backstop = createBackstopSql([[]]);

    const result = await runReceiptContributionBackstop({
      sql: backstop.sql,
      secret: SECRET,
    });

    expect(backstop.deleteRan).toBe(false);
    expect(result).toEqual({ usersScanned: 0, factsSwept: 0 });
  });

  it('hashes user ids rather than sweeping against raw ids', async () => {
    const backstop = createBackstopSql([['u1'], []]);

    await runReceiptContributionBackstop({
      sql: backstop.sql,
      secret: SECRET,
    });

    // The contributor key is a one-way HMAC; a raw user id reaching this
    // column would tie a price fact back to the person who bought it.
    expect(backstop.sweptAgainst).toHaveLength(1);
    expect(backstop.sweptAgainst?.[0]).not.toBe('u1');
    expect(backstop.sweptAgainst?.[0]).toMatch(/^[0-9a-f]{16,}$/);
  });

  it('derives different keys under a different secret', async () => {
    const first = createBackstopSql([['u1'], []]);
    const second = createBackstopSql([['u1'], []]);

    await runReceiptContributionBackstop({ sql: first.sql, secret: SECRET });
    await runReceiptContributionBackstop({
      sql: second.sql,
      secret: 'a-different-test-secret',
    });

    expect(first.sweptAgainst?.[0]).not.toBe(second.sweptAgainst?.[0]);
  });

  it('reports a clean sweep when every fact still belongs to a live user', async () => {
    const backstop = createBackstopSql([['u1', 'u2'], []], 0);

    const result = await runReceiptContributionBackstop({
      sql: backstop.sql,
      secret: SECRET,
    });

    expect(result).toEqual({ usersScanned: 2, factsSwept: 0 });
  });
});
