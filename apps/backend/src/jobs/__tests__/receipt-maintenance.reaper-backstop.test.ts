/**
 * The two receipt-maintenance jobs the existing suite does not reach.
 *
 * `receipt-maintenance.job.test.ts` covers `runReceiptOrphanSweep` only. The
 * other two exports run on their own schedules and were covered by integration
 * tests alone, which the core gate skips:
 *
 *  - `receipt-parse-reaper` (every 5 minutes) is what stops a receipt whose
 *    parse died from sitting in 'P' forever. A receipt stuck in 'P' shows the
 *    user a spinner that never resolves and holds a quota reservation.
 *  - `receipt-price-contribution-backstop` (weekly) DELETES from
 *    `shared_price_facts`, and its predicate is an anti-match against a
 *    rebuilt key set. Two ways that goes wrong destroy the whole community
 *    price corpus in one statement, so both are pinned below.
 *
 * Collaborators are injected, never `mock.module` (process-global in Bun).
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import type { Sql } from 'postgres';
import type { ReceiptRow } from '../../repositories/receipt.repository';

const {
  runReceiptParseReaper,
  runReceiptContributionBackstop,
  STUCK_PARSE_TIMEOUT_MINUTES,
} = await import('../receipt-maintenance.job');

/** Only the id is read here; the reaper passes rows through untouched. */
const row = (id: string) => ({ id }) as unknown as ReceiptRow;

describe('receipt-parse-reaper', () => {
  function reaperDeps(byBudget: Map<string, ReceiptRow[]>) {
    const timeouts: number[] = [];
    const published: Array<[string, ReceiptRow[]]> = [];
    return {
      timeouts,
      published,
      deps: {
        receiptRepository: {
          failStaleParses: async (olderThanMinutes: number) => {
            timeouts.push(olderThanMinutes);
            return byBudget;
          },
          publishSystemReceiptUpdates: async (
            budgetId: string,
            rows: ReceiptRow[],
          ) => {
            published.push([budgetId, rows]);
          },
        },
      },
    };
  }

  it('reaps nothing and notifies nobody when no parse is stuck', async () => {
    const { deps, published } = reaperDeps(new Map());

    const result = await runReceiptParseReaper(deps);

    expect(result).toEqual({ reapedCount: 0, budgetsAffected: 0 });
    expect(published).toEqual([]);
  });

  it('counts every reaped row across every budget', async () => {
    const { deps } = reaperDeps(
      new Map([
        ['budget-a', [row('r1'), row('r2')]],
        ['budget-b', [row('r3')]],
      ]),
    );

    const result = await runReceiptParseReaper(deps);

    // reapedCount is rows, budgetsAffected is budgets. Reporting the same
    // number twice is the easy mistake and would misstate the blast radius.
    expect(result).toEqual({ reapedCount: 3, budgetsAffected: 2 });
  });

  // The row flips to 'F' in the database, but the open tab is showing a
  // spinner driven by SSE. Without the publish the user sees the spinner until
  // they reload, which is the symptom the reaper exists to end.
  it('notifies each affected budget exactly once, with its own rows', async () => {
    const { deps, published } = reaperDeps(
      new Map([
        ['budget-a', [row('r1'), row('r2')]],
        ['budget-b', [row('r3')]],
      ]),
    );

    await runReceiptParseReaper(deps);

    expect(published).toHaveLength(2);
    expect(published[0][0]).toBe('budget-a');
    expect(published[0][1].map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(published[1][0]).toBe('budget-b');
    expect(published[1][1].map((r) => r.id)).toEqual(['r3']);
  });

  it('uses the stuck-parse timeout, not an arbitrary window', async () => {
    const { deps, timeouts } = reaperDeps(new Map());

    await runReceiptParseReaper(deps);

    // Too short and a parse still running gets failed underneath the user.
    expect(timeouts).toEqual([STUCK_PARSE_TIMEOUT_MINUTES]);
    expect(STUCK_PARSE_TIMEOUT_MINUTES).toBe(10);
  });

  it('propagates a publish failure so the execution is marked failed', async () => {
    const deps = {
      receiptRepository: {
        failStaleParses: async () => new Map([['budget-a', [row('r1')]]]),
        publishSystemReceiptUpdates: async () => {
          throw new Error('redis unreachable');
        },
      },
    };

    await expect(runReceiptParseReaper(deps)).rejects.toThrow(
      'redis unreachable',
    );
  });
});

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
