/**
 * A tagged-template stand-in for the `postgres` client, for the scheduled-job
 * definition suites.
 *
 * The definitions in `cron-job-definitions.ts` take their collaborators as an
 * injected `deps` argument, so a job's database access is exercised by passing
 * one of these rather than by `mock.module('../db/config', ...)`. Bun's module
 * mocks are process-global: replacing `db/config` for one file replaces it for
 * every file loaded after it in the run.
 *
 * Recording the query text and its bound values is the point. For the eight
 * jobs that delete rows on a schedule, the WHERE clause and the cutoff it
 * binds ARE the behaviour worth pinning: a predicate that quietly widens
 * destroys rows nightly with nothing to catch it.
 */

import type { Sql } from 'postgres';

export interface RecordedQuery {
  /** Query text with `?` at each interpolation, whitespace collapsed. */
  text: string;
  /** Interpolated values, in the order they appear in the query. */
  values: unknown[];
}

export interface FakeSql {
  /** Pass as `deps.sql`. */
  sql: Sql;
  /** Every query the job ran, in order. */
  calls: RecordedQuery[];
}

/**
 * @param results One result per query, in order. A query past the end of the
 *   list resolves to `[]`, so a test only queues the results it asserts on.
 */
export function createFakeSql(results: readonly unknown[] = []): FakeSql {
  const calls: RecordedQuery[] = [];
  let queryIndex = 0;

  const fakeSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({
      text: strings.join('?').replace(/\s+/g, ' ').trim(),
      values,
    });
    const result = queryIndex < results.length ? results[queryIndex] : [];
    queryIndex += 1;
    return Promise.resolve(result);
  };

  return { sql: fakeSql as unknown as Sql, calls };
}

/** A fixed clock, for jobs whose cutoff is relative to the current time. */
export const FIXED_NOW = new Date('2026-08-01T12:00:00.000Z');

/** Pass as `deps.now`. Returns a fresh Date so a mutating job cannot skew it. */
export const fixedNow =
  (at: Date = FIXED_NOW) =>
  (): Date =>
    new Date(at);
