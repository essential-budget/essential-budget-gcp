/**
 * Repository calls into `RETURNS TABLE` functions.
 *
 * These four used callFunction, which builds `SELECT fn(...)` and therefore
 * calls the function in the select list. Postgres answers with one composite
 * column instead of the declared columns, so `row.total_budgets` was
 * undefined, `parseInt(undefined)` was NaN, and NaN serialised to null: the
 * usage route answered `{"totalBudgets": null}` and the "Theme In Use" and
 * "Icon Set In Use" delete warnings could never open. Nothing threw.
 *
 * The tests assert both halves: the query is a SELECT ... FROM against the
 * function, and the parsed result carries real numbers.
 *
 * The fake sql client is INJECTED as `transactionClient` rather than installed
 * with mock.module. bun test shares one process across files, and
 * mock.module('../../db/config') is global, so mocking it here breaks every
 * other repository suite in the run.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import { createThemeRepository } from '../theme.repository';
import { createIconSetRepository } from '../icon-set.repository';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const RESOURCE_ID = '22222222-2222-4222-8222-222222222222';

/** Every query the repository issues, normalised for assertion. */
const queries: string[] = [];
const rowsToReturn: { value: unknown[] } = { value: [] };

function makeFakeSql() {
  const tag = (strings: TemplateStringsArray, ..._args: unknown[]) => {
    queries.push(strings.join('?').replace(/\s+/g, ' ').trim());
    return Promise.resolve(rowsToReturn.value);
  };
  // callFunction reaches for .unsafe; if any of these paths regresses to it,
  // the recorded query text will say so.
  (tag as unknown as { unsafe: unknown }).unsafe = (q: string) => {
    queries.push(`UNSAFE: ${q}`);
    return Promise.resolve([{}]);
  };
  return tag as unknown as postgres.TransactionSql;
}

const themeRepo = () =>
  createThemeRepository({ transactionClient: makeFakeSql() });
const iconSetRepo = () =>
  createIconSetRepository({ transactionClient: makeFakeSql() });

describe('RETURNS TABLE functions are selected FROM', () => {
  beforeEach(() => {
    queries.length = 0;
    rowsToReturn.value = [];
  });

  it('fn_theme_usage returns real counts, not NaN', async () => {
    rowsToReturn.value = [
      {
        total_budgets: '3',
        accessible_budgets: [{ id: 'b1', name: 'Lake Cabin' }],
        inaccessible_count: '2',
      },
    ];

    const usage = await themeRepo().getUsage(USER_ID, RESOURCE_ID);

    expect(usage.totalBudgets).toBe(3);
    expect(usage.inaccessibleCount).toBe(2);
    expect(usage.accessibleBudgets).toEqual([{ id: 'b1', name: 'Lake Cabin' }]);
    // The exact branch the delete handler takes.
    expect(usage.totalBudgets > 0).toBe(true);
    expect(queries.join('\n')).toContain('SELECT * FROM fn_theme_usage(');
  });

  it('fn_theme_usage reports an unused theme as zero', async () => {
    rowsToReturn.value = [
      {
        total_budgets: '0',
        accessible_budgets: null,
        inaccessible_count: '0',
      },
    ];

    const usage = await themeRepo().getUsage(USER_ID, RESOURCE_ID);

    expect(usage.totalBudgets).toBe(0);
    expect(usage.accessibleBudgets).toEqual([]);
  });

  it('fn_icon_set_usage returns real counts, not NaN', async () => {
    rowsToReturn.value = [
      {
        total_budgets: '1',
        accessible_budgets: [{ id: 'b2', name: 'Family Budget' }],
        inaccessible_count: '0',
      },
    ];

    const usage = await iconSetRepo().getUsage(USER_ID, RESOURCE_ID);

    expect(usage.totalBudgets).toBe(1);
    expect(usage.totalBudgets > 0).toBe(true);
    expect(queries.join('\n')).toContain('SELECT * FROM fn_icon_set_usage(');
  });

  it('fn_get_theme_version returns the version, not undefined', async () => {
    rowsToReturn.value = [{ theme_version: 7, cache_key: 'k' }];

    const version = await themeRepo().getVersion(USER_ID, RESOURCE_ID);

    expect(version).toEqual({ themeVer: 7, cacheKey: 'k' });
    expect(queries.join('\n')).toContain('SELECT * FROM fn_get_theme_version(');
  });

  it('fn_get_theme_list_version returns the version, not undefined', async () => {
    rowsToReturn.value = [{ list_version: 4, cache_key: 'lk' }];

    const version = await themeRepo().getListVersion(USER_ID);

    expect(version).toEqual({ listVer: 4, cacheKey: 'lk' });
    expect(queries.join('\n')).toContain(
      'SELECT * FROM fn_get_theme_list_version(',
    );
  });

  it('falls back cleanly when the function returns no rows', async () => {
    rowsToReturn.value = [];

    expect(await themeRepo().getUsage(USER_ID, RESOURCE_ID)).toEqual({
      totalBudgets: 0,
      accessibleBudgets: [],
      inaccessibleCount: 0,
    });
    expect(await themeRepo().getVersion(USER_ID, RESOURCE_ID)).toBeNull();
  });

  it('never routes these through callFunction', async () => {
    rowsToReturn.value = [
      {
        total_budgets: '1',
        accessible_budgets: null,
        inaccessible_count: '0',
      },
    ];

    await themeRepo().getUsage(USER_ID, RESOURCE_ID);

    expect(queries.some((q) => q.startsWith('UNSAFE:'))).toBe(false);
  });
});
