/**
 * `PlaidRepository.getBudgetAccountLinks` (D-065 follow-on).
 *
 * The budget-analysis refresh used to run this query inline as a raw `sql`
 * template inside the service, where it could not be exercised without a
 * database. It lives in the repository now, so its RLS predicate can be
 * pinned: the caller must own the Plaid item AND hold ACCEPTED access to the
 * budget. A query that quietly loses either half hands one user another
 * user's bank account names.
 *
 * The repository's injected-client seam supplies a recording tagged template,
 * so no `mock.module` of db/config is needed (bun's module mocks are
 * process-global; see D-034/D-035).
 */
import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createFakeSql } from '../../jobs/__tests__/helpers/fake-sql';
import { createPlaidRepository } from '../plaid.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

const LINK = {
  plaid_account_id: 'plaid-account-uuid',
  budget_account_id: 'budget-account-uuid',
  account_name: 'Everyday Checking',
};

function repoWithFakeSql(results: readonly unknown[] = []) {
  const fake = createFakeSql(results);
  const repo = createPlaidRepository(
    fake.sql as unknown as postgres.TransactionSql,
  );
  return { repo, fake };
}

describe('PlaidRepository.getBudgetAccountLinks', () => {
  it('returns the budget accounts backed by a Plaid account', async () => {
    const { repo } = repoWithFakeSql([[LINK]]);

    expect(await repo.getBudgetAccountLinks(PG_USER, BUDGET)).toEqual([LINK]);
  });

  it('scopes to the caller as Plaid item owner AND as an accepted budget member', async () => {
    const { repo, fake } = repoWithFakeSql([[LINK]]);

    await repo.getBudgetAccountLinks(PG_USER, BUDGET);

    expect(fake.calls).toHaveLength(1);
    const { text, values } = fake.calls[0];

    // Item ownership.
    expect(text).toContain('pi.user_id = ?::uuid');
    // The budget being analysed.
    expect(text).toContain('a.budget_id = ?::uuid');
    // Membership, and only an ACCEPTED invitation counts.
    expect(text).toContain('EXISTS');
    expect(text).toContain('FROM budget_access ba');
    expect(text).toContain('ba.shared_with_user_id = ?::uuid');
    expect(text).toContain('ba.accepted_at IS NOT NULL');

    // The caller's id is bound to both user predicates, never interpolated.
    expect(values).toEqual([PG_USER, BUDGET, PG_USER]);
  });

  it('returns an empty list when the budget links nothing', async () => {
    const { repo } = repoWithFakeSql([[]]);

    expect(await repo.getBudgetAccountLinks(PG_USER, BUDGET)).toEqual([]);
  });
});
