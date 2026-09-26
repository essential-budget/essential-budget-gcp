import { describe, test, expect } from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { UserRepository } = await import('../user.repository');
type DataChangeEvent = import('../../types/events').DataChangeEvent;
type BudgetRepository = import('../budget.repository').BudgetRepository;

/**
 * SSE publish coverage for account deletion (item 1.2). fn_delete_user
 * cascades budget_access rows (and sole-owner budgets entirely), so the
 * repository must capture the other members BEFORE deletion and publish:
 *   - composite 'budget-cascade-delete' to members of budgets that die
 *     with the user (no other accepted owner)
 *   - personalized budget 'updated' fan-out for budgets that survive
 *     (another owner exists)
 * Executed against a capturing mock sql client (same technique as
 * get-budget-user-ids.test.ts).
 */

const DELETED_PG_ID = '11111111-1111-1111-1111-111111111111';
const SOLE_OWNED_BUDGET = '22222222-2222-2222-2222-222222222222';
const SURVIVING_BUDGET = '33333333-3333-3333-3333-333333333333';
const MEMBER_1_PG = '44444444-4444-4444-4444-444444444444';
const MEMBER_2_PG = '55555555-5555-5555-5555-555555555555';
const CO_OWNER_PG = '66666666-6666-6666-6666-666666666666';

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

interface SqlHandler {
  match: string;
  rows: unknown[];
}

/** Mock sql client that routes results by SQL text content */
function makeMockSql(handlers: SqlHandler[]) {
  const captured: CapturedQuery[] = [];
  const mockSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$param');
    captured.push({ sql: text, params: values });
    const handler = handlers.find((h) => text.includes(h.match));
    return Promise.resolve(handler ? handler.rows : []);
  };
  return { mockSql, captured };
}

interface BudgetUpdateFanOutCall {
  operation: string;
  pgUserId: string;
  budgetId: string;
}

/** Captures publishEvent calls and stubs the budget repo fan-out */
class CapturingUserRepository extends UserRepository {
  publishedEvents: DataChangeEvent[] = [];
  budgetUpdateFanOuts: BudgetUpdateFanOutCall[] = [];

  protected override async publishEvent(event: DataChangeEvent): Promise<void> {
    this.publishedEvents.push(event);
  }

  protected override createBudgetRepositoryForEvents(): BudgetRepository {
    const calls = this.budgetUpdateFanOuts;
    return {
      publishBudgetUpdateToAllUsers: async (
        operation: string,
        pgUserId: string,
        budgetId: string,
      ) => {
        calls.push({ operation, pgUserId, budgetId });
      },
      // Notification invalidation on budget deletion (R010) is covered by
      // budget-delete-notification-sse.test.ts; nobody holds one here.
      findNotificationRecipientsForBudgetDeletion: async () => [],
      publishNotificationInvalidations: async () => {},
    } as unknown as BudgetRepository;
  }
}

function makeRepo(
  handlers: SqlHandler[],
  options: { correlationId?: string; firebaseUid?: string } = {},
) {
  const { mockSql, captured } = makeMockSql(handlers);
  const repo = new CapturingUserRepository({
    transactionClient: mockSql as never,
    ...options,
  });
  return { repo, captured };
}

/** Standard handler set: one sole-owned budget, one surviving shared budget */
function standardHandlers(): SqlHandler[] {
  return [
    {
      // Pre-deletion enumeration of the user's budgets
      match: 'has_other_owner',
      rows: [
        { budget_id: SOLE_OWNED_BUDGET, has_other_owner: false },
        { budget_id: SURVIVING_BUDGET, has_other_owner: true },
      ],
    },
    {
      // Other members of those budgets (UNION includes public subscribers)
      match: 'UNION',
      rows: [
        {
          budget_id: SOLE_OWNED_BUDGET,
          user_id: MEMBER_1_PG,
          firebase_uid: 'uid-member-1',
        },
        {
          budget_id: SOLE_OWNED_BUDGET,
          user_id: MEMBER_2_PG,
          firebase_uid: 'uid-member-2',
        },
        {
          budget_id: SURVIVING_BUDGET,
          user_id: CO_OWNER_PG,
          firebase_uid: 'uid-co-owner',
        },
      ],
    },
    {
      match: 'SELECT firebase_uid FROM users',
      rows: [{ firebase_uid: 'uid-deleted-user' }],
    },
    { match: 'fn_delete_user', rows: [] },
  ];
}

describe('UserRepository.delete SSE publishing', () => {
  test('publishes cascade-delete to members of sole-owned budgets and updated fan-out for surviving budgets', async () => {
    const { repo, captured } = makeRepo(standardHandlers(), {
      correlationId: 'corr-delete',
      firebaseUid: 'uid-deleted-user',
    });

    await repo.delete(DELETED_PG_ID, { correlationId: 'corr-delete' });

    // fn_delete_user ran with the pg user id
    const deleteCall = captured.find((q) => q.sql.includes('fn_delete_user'));
    expect(deleteCall).toBeDefined();
    expect(deleteCall!.params[0]).toBe(DELETED_PG_ID);

    // Enumeration happened BEFORE the deletion
    const enumIndex = captured.findIndex((q) =>
      q.sql.includes('has_other_owner'),
    );
    const deleteIndex = captured.findIndex((q) =>
      q.sql.includes('fn_delete_user'),
    );
    expect(enumIndex).toBeGreaterThanOrEqual(0);
    expect(enumIndex).toBeLessThan(deleteIndex);

    // Sole-owned budget cascades away: members get the composite
    // cascade-delete event (same shape as BudgetRepository.delete)
    expect(repo.publishedEvents.length).toBe(1);
    const event = repo.publishedEvents[0];
    expect(event.eventType).toBe('composite');
    expect(event.operation).toBe('deleted');
    expect(event.sharedUserIds).toEqual(['uid-member-1', 'uid-member-2']);
    expect(event.userId).toBe('uid-deleted-user');
    expect(event.correlationId).toBe('corr-delete');
    const composite = event as DataChangeEvent & {
      budgetId?: string;
      affectedEntities?: { budgets?: string[] };
      context?: { action?: string };
    };
    expect(composite.budgetId).toBe(SOLE_OWNED_BUDGET);
    expect(composite.affectedEntities?.budgets).toEqual([SOLE_OWNED_BUDGET]);
    expect(composite.context?.action).toBe('budget-cascade-delete');

    // Surviving budget: personalized 'updated' fan-out via a remaining member
    expect(repo.budgetUpdateFanOuts).toEqual([
      {
        operation: 'updated',
        pgUserId: CO_OWNER_PG,
        budgetId: SURVIVING_BUDGET,
      },
    ]);

    // No dead local emit remains
    expect(repo.listenerCount('user:deleted')).toBe(0);
  });

  test('falls back to the deleted user own firebase uid when options lack one', async () => {
    // Webhook/geo-block style context without firebaseUid in options
    const { repo } = makeRepo(standardHandlers());

    await repo.delete(DELETED_PG_ID);

    expect(repo.publishedEvents.length).toBe(1);
    expect(repo.publishedEvents[0].userId).toBe('uid-deleted-user');
  });

  test('publishes nothing for budgets with no other members', async () => {
    const { repo, captured } = makeRepo([
      {
        match: 'has_other_owner',
        rows: [{ budget_id: SOLE_OWNED_BUDGET, has_other_owner: false }],
      },
      { match: 'UNION', rows: [] },
      {
        match: 'SELECT firebase_uid FROM users',
        rows: [{ firebase_uid: 'uid-deleted-user' }],
      },
      { match: 'fn_delete_user', rows: [] },
    ]);

    await repo.delete(DELETED_PG_ID);

    expect(repo.publishedEvents.length).toBe(0);
    expect(repo.budgetUpdateFanOuts).toEqual([]);
    // Deletion still ran
    expect(captured.some((q) => q.sql.includes('fn_delete_user'))).toBe(true);
  });

  test('skips the member query entirely when the user has no budgets', async () => {
    const { repo, captured } = makeRepo([
      { match: 'has_other_owner', rows: [] },
      {
        match: 'SELECT firebase_uid FROM users',
        rows: [{ firebase_uid: 'uid-deleted-user' }],
      },
      { match: 'fn_delete_user', rows: [] },
    ]);

    await repo.delete(DELETED_PG_ID);

    expect(repo.publishedEvents.length).toBe(0);
    expect(repo.budgetUpdateFanOuts).toEqual([]);
    expect(captured.some((q) => q.sql.includes('UNION'))).toBe(false);
    expect(captured.some((q) => q.sql.includes('fn_delete_user'))).toBe(true);
  });
});
