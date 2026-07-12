import { describe, test, expect } from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset (fallback for a bare `bun test`).
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { createBudgetRepository } = await import('../budget.repository');

/**
 * getSoleOwnedBudgets feeds the account-deletion warning. Slice 5.1 renamed
 * its wire count key (`flowCount`, formerly `itemCount`); this pins the
 * row -> response mapping and the ownership-shaped SQL.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

function makeMockSql(rows: unknown[]) {
  const captured: string[] = [];
  const mockSql = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    captured.push(strings.join('$'));
    return Promise.resolve(rows);
  };
  return { mockSql, captured };
}

describe('BudgetRepository.getSoleOwnedBudgets', () => {
  test('maps rows onto the Flow-named count keys with the sole-owner SQL shape', async () => {
    const { mockSql, captured } = makeMockSql([
      {
        id: BUDGET,
        name: 'My Budget',
        account_count: 2,
        category_count: 3,
        flow_count: 4,
      },
    ]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    const budgets = await repo.getSoleOwnedBudgets(USER);

    expect(budgets).toEqual([
      {
        id: BUDGET,
        name: 'My Budget',
        accountCount: 2,
        categoryCount: 3,
        flowCount: 4,
      },
    ]);
    // Ownership shape: the caller must be an owner AND no other owner exists.
    const q = captured[0];
    expect(q).toContain("ba.permission = 'owner'");
    expect(q).toContain('NOT EXISTS');
    expect(q).toContain('FROM flows WHERE budget_id');
  });

  test('returns [] when the user solely owns nothing', async () => {
    const { mockSql } = makeMockSql([]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });
    expect(await repo.getSoleOwnedBudgets(USER)).toEqual([]);
  });
});

describe('BudgetRepository.updateTotals (slice 6.1: counts the flows table)', () => {
  test('updates the denormalized totals off the renamed flows table', async () => {
    const { mockSql, captured } = makeMockSql([]);
    const repo = createBudgetRepository({
      transactionClient: mockSql as never,
    });

    await repo.updateTotals(BUDGET);

    const q = captured[0];
    expect(q).toContain('UPDATE budgets');
    expect(q).toContain(
      'total_items = (SELECT COUNT(*) FROM flows WHERE budget_id =',
    );
    expect(q).toContain('total_accounts');
    expect(q).toContain('total_categories');
  });
});
