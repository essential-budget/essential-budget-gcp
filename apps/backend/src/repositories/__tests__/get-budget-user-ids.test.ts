import { describe, test, expect } from 'bun:test';
import { ACCESS_TYPE } from '@my-eb-app/shared';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { BaseRepository } = await import('../base.repository');

/**
 * getBudgetUserIds drives SSE fan-out for every entity repository. These
 * tests execute the method against a capturing mock sql client (the same
 * technique as icon-set-sanitize.test.ts) so its three branches are pinned
 * without a database:
 *   1. caller without access -> [] and NO second query (no data leak)
 *   2. private/shared budget -> budget_access users only
 *   3. public budget -> budget_access users + public_budget_users subscribers
 */

const PG_USER_ID = '11111111-1111-1111-1111-111111111111';
const BUDGET_ID = '22222222-2222-2222-2222-222222222222';

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

function makeMockSql(resultQueue: unknown[][]) {
  const captured: CapturedQuery[] = [];
  const mockSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.push({ sql: strings.join('$param'), params: values });
    const next = resultQueue.shift() ?? [];
    return Promise.resolve(next);
  };
  return { mockSql, captured };
}

class TestRepository extends BaseRepository<unknown> {
  getUsers(pgUserId: string, budgetId: string): Promise<string[]> {
    return this.getBudgetUserIds(pgUserId, budgetId);
  }
}

function makeRepo(resultQueue: unknown[][]) {
  const { mockSql, captured } = makeMockSql(resultQueue);
  const repo = new TestRepository({
    transactionClient: mockSql as never,
    suppressEvents: true,
  });
  return { repo, captured };
}

describe('BaseRepository.getBudgetUserIds', () => {
  test('returns [] and runs no further queries when the caller has no access', async () => {
    const { repo, captured } = makeRepo([
      [], // access-check query: no row -> caller has no access
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual([]);
    expect(captured.length).toBe(1);
    // The access check verifies BOTH access paths before revealing anything
    expect(captured[0].sql).toContain('budget_access');
    expect(captured[0].sql).toContain('public_budget_users');
    expect(captured[0].sql).toContain('accepted_at IS NOT NULL');
    expect(captured[0].params).toEqual([BUDGET_ID, PG_USER_ID, PG_USER_ID]);
  });

  test('private budget: returns budget_access users only', async () => {
    const { repo, captured } = makeRepo([
      [{ access_type: ACCESS_TYPE.PRIVATE }],
      [{ firebase_uid: 'uid-owner' }, { firebase_uid: 'uid-shared' }],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual(['uid-owner', 'uid-shared']);
    expect(captured.length).toBe(2);
    const userQuery = captured[1];
    expect(userQuery.sql).toContain('budget_access');
    // The private branch must NOT include public subscribers
    expect(userQuery.sql).not.toContain('public_budget_users');
    expect(userQuery.sql).toContain('accepted_at IS NOT NULL');
    expect(userQuery.sql).toContain(
      'expires_at IS NULL OR ba.expires_at > NOW()',
    );
    expect(userQuery.params).toEqual([BUDGET_ID]);
  });

  test('shared budget: uses the same budget_access-only branch as private', async () => {
    const { repo, captured } = makeRepo([
      [{ access_type: ACCESS_TYPE.SHARED }],
      [{ firebase_uid: 'uid-a' }],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual(['uid-a']);
    expect(captured[1].sql).not.toContain('public_budget_users');
  });

  test('public budget: returns budget_access users plus public subscribers via UNION', async () => {
    const { repo, captured } = makeRepo([
      [{ access_type: ACCESS_TYPE.PUBLIC }],
      [
        { firebase_uid: 'uid-owner' },
        { firebase_uid: 'uid-subscriber-1' },
        { firebase_uid: 'uid-subscriber-2' },
      ],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual([
      'uid-owner',
      'uid-subscriber-1',
      'uid-subscriber-2',
    ]);
    expect(captured.length).toBe(2);
    const userQuery = captured[1];
    expect(userQuery.sql).toContain('UNION');
    expect(userQuery.sql).toContain('budget_access');
    expect(userQuery.sql).toContain('public_budget_users');
    expect(userQuery.sql).toContain(
      'expires_at IS NULL OR ba.expires_at > NOW()',
    );
    expect(userQuery.params).toEqual([BUDGET_ID, BUDGET_ID]);
  });
});
