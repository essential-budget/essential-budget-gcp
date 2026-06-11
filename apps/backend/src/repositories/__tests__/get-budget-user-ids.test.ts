import { describe, test, expect } from 'bun:test';
import { ACCESS_TYPE } from '@my-eb-app/shared';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { BaseRepository } = await import('../base.repository');

/**
 * getBudgetUserIds drives SSE fan-out for every entity repository. Since
 * S-M1/B-M3 it resolves access check, access_type, and the recipient list
 * in ONE statement, cached per repository instance (one round-trip per
 * budget per request instead of 2-3 per published event). These tests pin:
 *   1. caller without access -> [] from the single statement (no data leak),
 *      and no-access results are NOT cached
 *   2. private/shared budget -> budget_access users only (the public
 *      subscriber arm is gated on access_type = PUBLIC inside the SQL)
 *   3. public budget -> budget_access users + public_budget_users subscribers
 *   4. repeat lookups hit the per-request cache (no second query)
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
  test('returns [] when the caller has no access, and does not cache it', async () => {
    const { repo, captured } = makeRepo([
      [], // combined statement: zero rows -> caller has no access
      [], // second call must query again (no negative caching)
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual([]);
    expect(captured.length).toBe(1);
    // The caller-access CTE verifies BOTH access paths before revealing anything
    expect(captured[0].sql).toContain('budget_access');
    expect(captured[0].sql).toContain('public_budget_users');
    expect(captured[0].sql).toContain('accepted_at IS NOT NULL');
    expect(captured[0].params).toEqual([
      BUDGET_ID,
      PG_USER_ID,
      PG_USER_ID,
      BUDGET_ID,
      BUDGET_ID,
      ACCESS_TYPE.PUBLIC,
    ]);

    // A permission grant later in the same request must not be masked by a
    // cached denial.
    await repo.getUsers(PG_USER_ID, BUDGET_ID);
    expect(captured.length).toBe(2);
  });

  test('private budget: returns budget_access users in one statement', async () => {
    const { repo, captured } = makeRepo([
      [
        { access_type: ACCESS_TYPE.PRIVATE, firebase_uid: 'uid-owner' },
        { access_type: ACCESS_TYPE.PRIVATE, firebase_uid: 'uid-shared' },
      ],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual(['uid-owner', 'uid-shared']);
    expect(captured.length).toBe(1);
    const query = captured[0];
    // The public-subscriber arm exists in the statement but is gated on
    // access_type = PUBLIC, so private/shared budgets never include it.
    expect(query.sql).toContain('br.access_type =');
    expect(query.sql).toContain('accepted_at IS NOT NULL');
    expect(query.sql).toContain('expires_at IS NULL OR ba.expires_at > NOW()');
  });

  test('shared budget: same single-statement shape as private', async () => {
    const { repo, captured } = makeRepo([
      [{ access_type: ACCESS_TYPE.SHARED, firebase_uid: 'uid-a' }],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual(['uid-a']);
    expect(captured.length).toBe(1);
  });

  test('public budget: returns budget_access users plus public subscribers', async () => {
    const { repo, captured } = makeRepo([
      [
        { access_type: ACCESS_TYPE.PUBLIC, firebase_uid: 'uid-owner' },
        { access_type: ACCESS_TYPE.PUBLIC, firebase_uid: 'uid-subscriber-1' },
        { access_type: ACCESS_TYPE.PUBLIC, firebase_uid: 'uid-subscriber-2' },
      ],
    ]);

    const result = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(result).toEqual([
      'uid-owner',
      'uid-subscriber-1',
      'uid-subscriber-2',
    ]);
    expect(captured.length).toBe(1);
    expect(captured[0].sql).toContain('UNION');
    expect(captured[0].sql).toContain('public_budget_users');
  });

  test('repeat lookups for the same budget hit the per-request cache', async () => {
    const { repo, captured } = makeRepo([
      [{ access_type: ACCESS_TYPE.PRIVATE, firebase_uid: 'uid-owner' }],
    ]);

    const first = await repo.getUsers(PG_USER_ID, BUDGET_ID);
    const second = await repo.getUsers(PG_USER_ID, BUDGET_ID);

    expect(first).toEqual(['uid-owner']);
    expect(second).toEqual(['uid-owner']);
    // One DB round-trip total: the second call served from the instance
    // cache (repository instances are per-request).
    expect(captured.length).toBe(1);
  });
});
