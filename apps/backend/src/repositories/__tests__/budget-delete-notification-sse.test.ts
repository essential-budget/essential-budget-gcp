import { describe, test, expect } from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { BudgetRepository } = await import('../budget.repository');
const { UserRepository } = await import('../user.repository');
const { createNotificationChangeEvent, createNotificationsInvalidatedEvent } =
  await import('../../types/events');
type DataChangeEvent = import('../../types/events').DataChangeEvent;
type Notification = import('@my-eb-app/shared/schemas').Notification;

/**
 * Bug batch R010: deleting a budget deletes its notifications (migration 155's
 * trigger), and every user who held one is told to refetch.
 *
 * The contract pinned here, against a capturing fake sql client injected as
 * the transaction client (the same technique as user-delete-sse-publish.test.ts;
 * the SQL itself runs against the real database in
 * integration-tests/budget-delete-notifications.test.ts):
 *   - the recipients are read BEFORE the delete (the trigger removes the rows
 *     that name them), owner-gated in SQL, through the migration's predicate;
 *   - one `notification`/`deleted` event per recipient, routed to that user
 *     alone, with the budget id only inside `data`;
 *   - the events are queued last in the transaction, so a delete that fails
 *     at any step queues none (the queue is flushed only after commit).
 * Both entry points are covered: deleting the budget, and deleting the account
 * of the budget's only owner.
 */

const OWNER_PG = '11111111-1111-1111-1111-111111111111';
const BUDGET_A = '22222222-2222-2222-2222-222222222222';
const SURVIVING_BUDGET = '33333333-3333-3333-3333-333333333333';

/** Recipients: the owner, an editor and an invitee who never accepted. */
const RECIPIENT_ROWS = [
  { budget_id: BUDGET_A, firebase_uid: 'uid-owner' },
  { budget_id: BUDGET_A, firebase_uid: 'uid-editor' },
  { budget_id: BUDGET_A, firebase_uid: 'uid-invitee' },
];

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

interface SqlHandler {
  match: string;
  rows?: unknown[];
  error?: Error;
}

/** Fake sql client that routes results (or failures) by SQL text content. */
function makeMockSql(handlers: SqlHandler[]) {
  const captured: CapturedQuery[] = [];
  const mockSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$param');
    captured.push({ sql: text, params: values });
    const handler = handlers.find((h) => text.includes(h.match));
    if (handler?.error) return Promise.reject(handler.error);
    return Promise.resolve(handler?.rows ?? []);
  };
  return { mockSql, captured };
}

const RECIPIENTS_MATCH = 'fn_notification_references_budget';

function indexOf(captured: CapturedQuery[], match: string): number {
  return captured.findIndex((q) => q.sql.includes(match));
}

function notificationEvents(queue: DataChangeEvent[]) {
  return queue.filter((e) => e.eventType === 'notification') as Array<
    DataChangeEvent & { data: { reason: string; budgetId: string } }
  >;
}

function makeBudgetRepo(
  handlers: SqlHandler[],
  options: { firebaseUid?: string } = { firebaseUid: 'uid-owner' },
) {
  const { mockSql, captured } = makeMockSql(handlers);
  const eventQueue: DataChangeEvent[] = [];
  const repo = new BudgetRepository({
    transactionClient: mockSql as never,
    eventQueue,
    correlationId: 'corr-budget-delete',
    ...options,
  });
  return { repo, captured, eventQueue };
}

describe('BudgetRepository.delete notification invalidation', () => {
  test('reads recipients owner-gated BEFORE fn_delete_budget and queues one event per user, invitee included', async () => {
    const { repo, captured, eventQueue } = makeBudgetRepo([
      { match: RECIPIENTS_MATCH, rows: RECIPIENT_ROWS },
    ]);

    await repo.delete(OWNER_PG, BUDGET_A);

    const read = captured[indexOf(captured, RECIPIENTS_MATCH)];
    expect(read).toBeDefined();
    expect(indexOf(captured, RECIPIENTS_MATCH)).toBeLessThan(
      indexOf(captured, 'fn_delete_budget'),
    );
    // Owner gate embedded in the same statement, bound to the caller.
    expect(read.sql).toContain("ba.permission = 'owner'");
    expect(read.sql).toContain('ba.accepted_at IS NOT NULL');
    expect(read.params).toEqual([[BUDGET_A], OWNER_PG]);

    const events = notificationEvents(eventQueue);
    expect(events.map((e) => e.userId)).toEqual([
      'uid-owner',
      'uid-editor',
      'uid-invitee',
    ]);
    for (const event of events) {
      expect(event.operation).toBe('deleted');
      expect(event.data).toEqual({
        reason: 'budget-deleted',
        budgetId: BUDGET_A,
      });
      // Routed to its recipient alone; no top-level budget id, so it is not
      // treated as a budget event (the budget no longer exists).
      expect(event.sharedUserIds).toBeUndefined();
      expect('budgetId' in event).toBe(false);
      expect(event.correlationId).toBe('corr-budget-delete');
    }
  });

  test('queues the notification events after the budget cascade event', async () => {
    const { repo, eventQueue } = makeBudgetRepo([
      { match: RECIPIENTS_MATCH, rows: RECIPIENT_ROWS },
    ]);

    await repo.delete(OWNER_PG, BUDGET_A);

    expect(eventQueue.map((e) => e.eventType)).toEqual([
      'composite',
      'notification',
      'notification',
      'notification',
    ]);
  });

  test('none on rollback: fn_delete_budget refusing (for example two owners) queues nothing', async () => {
    const { repo, eventQueue } = makeBudgetRepo([
      { match: RECIPIENTS_MATCH, rows: RECIPIENT_ROWS },
      {
        match: 'fn_delete_budget',
        error: new Error(
          'Cannot delete budget with multiple owners (2 owners)',
        ),
      },
    ]);

    await expect(repo.delete(OWNER_PG, BUDGET_A)).rejects.toThrow(
      'multiple owners',
    );
    expect(eventQueue).toEqual([]);
  });

  test('none on rollback: a failure after fn_delete_budget queues nothing', async () => {
    const { repo, eventQueue } = makeBudgetRepo([
      { match: RECIPIENTS_MATCH, rows: RECIPIENT_ROWS },
      {
        match: 'INSERT INTO budget_creation_log',
        error: new Error('insert failed'),
      },
    ]);

    await expect(repo.delete(OWNER_PG, BUDGET_A)).rejects.toThrow(
      'insert failed',
    );
    expect(eventQueue).toEqual([]);
  });

  test('none on rollback: a missing Firebase UID fails the delete and queues nothing', async () => {
    const { repo, eventQueue } = makeBudgetRepo(
      [{ match: RECIPIENTS_MATCH, rows: RECIPIENT_ROWS }],
      {},
    );

    await expect(repo.delete(OWNER_PG, BUDGET_A)).rejects.toThrow(
      'Missing firebaseUid',
    );
    expect(eventQueue).toEqual([]);
  });

  test('queues no notification event when nobody held a notification about the budget', async () => {
    const { repo, eventQueue } = makeBudgetRepo([
      { match: RECIPIENTS_MATCH, rows: [] },
    ]);

    await repo.delete(OWNER_PG, BUDGET_A);

    expect(notificationEvents(eventQueue)).toEqual([]);
  });

  test('findNotificationRecipientsForBudgetDeletion runs no query for no budgets', async () => {
    const { repo, captured } = makeBudgetRepo([]);

    expect(
      await repo.findNotificationRecipientsForBudgetDeletion(OWNER_PG, []),
    ).toEqual([]);
    expect(captured).toEqual([]);
  });
});

describe('UserRepository.delete notification invalidation', () => {
  function userHandlers(extra: SqlHandler[] = []): SqlHandler[] {
    return [
      ...extra,
      {
        // Pre-deletion enumeration: A dies with the user, the other survives
        match: 'has_other_owner',
        rows: [
          { budget_id: BUDGET_A, has_other_owner: false },
          { budget_id: SURVIVING_BUDGET, has_other_owner: true },
        ],
      },
      { match: 'UNION', rows: [] },
      {
        match: 'SELECT firebase_uid FROM users',
        rows: [{ firebase_uid: 'uid-owner' }],
      },
      {
        match: RECIPIENTS_MATCH,
        rows: RECIPIENT_ROWS.filter((r) => r.firebase_uid !== 'uid-owner'),
      },
    ];
  }

  function makeUserRepo(handlers: SqlHandler[]) {
    const { mockSql, captured } = makeMockSql(handlers);
    const eventQueue: DataChangeEvent[] = [];
    // The real createBudgetRepositoryForEvents: the budget repository shares
    // this transaction's client and event queue.
    const repo = new UserRepository({
      transactionClient: mockSql as never,
      eventQueue,
      correlationId: 'corr-account-delete',
      firebaseUid: 'uid-owner',
    });
    return { repo, captured, eventQueue };
  }

  test('reads recipients for the budgets the deletion removes, before fn_delete_user, and queues one event each', async () => {
    const { repo, captured, eventQueue } = makeUserRepo(userHandlers());

    await repo.delete(OWNER_PG);

    const readIndex = indexOf(captured, RECIPIENTS_MATCH);
    expect(readIndex).toBeGreaterThanOrEqual(0);
    expect(readIndex).toBeLessThan(indexOf(captured, 'fn_delete_user'));
    // Only the budget that dies with the user, owner-gated to the user.
    expect(captured[readIndex].params).toEqual([[BUDGET_A], OWNER_PG]);

    const events = notificationEvents(eventQueue);
    expect(events.map((e) => e.userId)).toEqual(['uid-editor', 'uid-invitee']);
    for (const event of events) {
      expect(event.operation).toBe('deleted');
      expect(event.data).toEqual({
        reason: 'budget-deleted',
        budgetId: BUDGET_A,
      });
      expect(event.correlationId).toBe('corr-account-delete');
    }
  });

  test('none on rollback: fn_delete_user failing queues no notification event', async () => {
    const { repo, eventQueue } = makeUserRepo(
      userHandlers([
        { match: 'fn_delete_user', error: new Error('delete failed') },
      ]),
    );

    await expect(repo.delete(OWNER_PG)).rejects.toThrow('delete failed');
    expect(notificationEvents(eventQueue)).toEqual([]);
  });

  test('a user whose budgets all survive triggers no recipient query', async () => {
    const { repo, captured, eventQueue } = makeUserRepo([
      {
        match: 'has_other_owner',
        rows: [{ budget_id: SURVIVING_BUDGET, has_other_owner: true }],
      },
      { match: 'UNION', rows: [] },
      {
        match: 'SELECT firebase_uid FROM users',
        rows: [{ firebase_uid: 'uid-owner' }],
      },
    ]);

    await repo.delete(OWNER_PG);

    expect(indexOf(captured, RECIPIENTS_MATCH)).toBe(-1);
    expect(notificationEvents(eventQueue)).toEqual([]);
  });
});

describe('notification channel wire contract', () => {
  // The mobile NotificationContext subscribes to one 'notification' channel
  // and tells the two shapes apart by `operation` alone.
  test('a created event carries the row; an invalidation carries only the reason and budget', () => {
    const notification = {
      id: 'n-1',
      type: 'system',
      data: { title: 'Hi', message: 'There' },
      readAt: null,
      actionedAt: null,
      responseAction: null,
      createdAt: '2026-09-26T00:00:00.000Z',
    } as Notification;

    const created = createNotificationChangeEvent('uid-1', notification, 'c1');
    expect(created.eventType).toBe('notification');
    expect(created.operation).toBe('created');
    expect(created.userId).toBe('uid-1');
    expect(created.data).toEqual({ notification });

    const invalidated = createNotificationsInvalidatedEvent(
      'uid-2',
      BUDGET_A,
      'c2',
    );
    expect(invalidated.eventType).toBe('notification');
    expect(invalidated.operation).toBe('deleted');
    expect(invalidated.userId).toBe('uid-2');
    expect(invalidated.sharedUserIds).toBeUndefined();
    expect(invalidated.correlationId).toBe('c2');
    expect(invalidated.data).toEqual({
      reason: 'budget-deleted',
      budgetId: BUDGET_A,
    });
    expect('notification' in invalidated.data).toBe(false);
  });
});
