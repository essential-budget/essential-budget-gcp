/**
 * Unit test for BudgetRepository.getAssignableMembers via an injected capturing
 * sql client (BaseRepository uses `transactionClient` as its sqlClient). It
 * proves the query logic without a database: the SELECT carries the ATOMIC
 * edit-gated `budget_access` clause keyed to the caller (D12 guardrail 2), only
 * accepted/non-rejected members are returned, the display label is the
 * `COALESCE(username, email)` (guardrail 3), and rows map to {pgUserId, label}.
 *
 * The real RLS (a non-member / read-only member gets an empty roster against
 * Postgres) is proven end-to-end in integration-tests/assignable-members.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import { createBudgetRepository } from '../budget.repository';

interface Call {
  sql: string;
  values: unknown[];
}

function makeRepo(rows: Array<Record<string, unknown>> = []) {
  const calls: Call[] = [];
  const mockSql = ((
    strings: TemplateStringsArray | string,
    ...values: unknown[]
  ) => {
    if (typeof strings === 'string') return strings;
    const sql = strings.join(' ? ');
    calls.push({ sql, values });
    return Promise.resolve(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

  const repo = createBudgetRepository({ transactionClient: mockSql });
  return { repo, calls };
}

const BUDGET_ID = '00000000-0000-4000-8000-000000000001';
const CALLER_ID = '11111111-1111-4111-8111-111111111111';

describe('BudgetRepository.getAssignableMembers', () => {
  it('embeds the atomic edit-gated budget_access clause keyed to the caller', async () => {
    const { repo, calls } = makeRepo([]);
    await repo.getAssignableMembers(BUDGET_ID, CALLER_ID);

    expect(calls).toHaveLength(1);
    const { sql, values } = calls[0];

    // Roster is read from budget_access joined to users.
    expect(sql).toMatch(/FROM budget_access ba/);
    expect(sql).toMatch(
      /INNER JOIN users u ON u\.id = ba\.shared_with_user_id/,
    );

    // Display label = public username, else email (D12 guardrail 3).
    expect(sql).toMatch(/COALESCE\(u\.username, u\.email\)/);

    // Only accepted, non-rejected members are assignable.
    expect(sql).toMatch(/ba\.accepted_at IS NOT NULL/);
    expect(sql).toMatch(/ba\.rejected_at IS NULL/);

    // The caller's EDIT access is embedded ATOMICALLY (not check-then-act):
    // an EXISTS over budget_access for the caller, requiring edit/owner, keyed
    // to the SAME budget. This is the second defence layer (D12 guardrail 2).
    expect(sql).toMatch(/EXISTS \(/);
    expect(sql).toMatch(/FROM budget_access caller/);
    expect(sql).toMatch(/caller\.permission IN \('edit', 'owner'\)/);
    expect(sql).toMatch(/caller\.accepted_at IS NOT NULL/);

    // Both the roster filter and the caller-EXISTS are parameterized on the
    // budget id, and the caller's pgUserId is bound (no string concat).
    expect(values).toContain(BUDGET_ID);
    expect(values).toContain(CALLER_ID);
    // budgetId is used twice (roster filter + caller EXISTS).
    expect(values.filter((v) => v === BUDGET_ID)).toHaveLength(2);
  });

  it('maps DB rows to {pgUserId, label}', async () => {
    const { repo } = makeRepo([
      { pg_user_id: 'u-owner', label: 'chef_jane' },
      { pg_user_id: 'u-editor', label: 'partner@example.com' },
    ]);
    const members = await repo.getAssignableMembers(BUDGET_ID, CALLER_ID);
    expect(members).toEqual([
      { pgUserId: 'u-owner', label: 'chef_jane' },
      { pgUserId: 'u-editor', label: 'partner@example.com' },
    ]);
  });

  it('returns an empty roster when the query yields no rows (non-editor)', async () => {
    const { repo } = makeRepo([]);
    expect(await repo.getAssignableMembers(BUDGET_ID, CALLER_ID)).toEqual([]);
  });
});
