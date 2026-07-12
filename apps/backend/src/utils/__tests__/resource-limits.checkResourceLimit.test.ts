/**
 * checkResourceLimit delegates to the fn_check_resource_count DB function;
 * slice 6.1 renamed the budget-parent resource KEY 'items' -> 'flows' in
 * lockstep with the function body (migration 107).
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { checkResourceLimit } from '../resource-limits';

function stubSql(row: {
  allowed: boolean;
  current_count: number;
  max_count: number;
}) {
  const captured: { query: string; values: unknown[] }[] = [];
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.push({ query: strings.join(' '), values });
    return Promise.resolve([row]);
  };
  return { sql: fn as unknown as postgres.Sql, captured };
}

describe('checkResourceLimit (flows resource key, slice 6.1)', () => {
  it("passes the 'flows' resource key through to fn_check_resource_count", async () => {
    const { sql, captured } = stubSql({
      allowed: true,
      current_count: 3,
      max_count: 250,
    });
    const out = await checkResourceLimit(sql, 'budget-1', 'flows');
    expect(out).toEqual({ allowed: true, used: 3, limit: 250 });
    expect(captured[0].query).toContain('fn_check_resource_count');
    expect(captured[0].values).toEqual(['budget-1', 'flows']);
  });

  it('reports a full budget as not allowed', async () => {
    const { sql } = stubSql({
      allowed: false,
      current_count: 250,
      max_count: 250,
    });
    const out = await checkResourceLimit(sql, 'budget-1', 'flows');
    expect(out.allowed).toBe(false);
    expect(out.used).toBe(250);
  });
});
