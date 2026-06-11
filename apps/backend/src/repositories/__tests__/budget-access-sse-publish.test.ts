import { describe, test, expect } from 'bun:test';
import { ACCESS_TYPE, type Budget } from '@my-eb-app/shared';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { BudgetRepository } = await import('../budget.repository');
type DataChangeEvent = import('../../types/events').DataChangeEvent;

/**
 * SSE publish coverage for the budget_access flows that previously fired
 * only dead local emits (premium expiration, item 1.1) plus the
 * addPublicBudget gap (item 1.4). Executed against a capturing mock sql
 * client (same technique as get-budget-user-ids.test.ts):
 *   1. demoteOwnerToEditor publishes personalized 'updated' to ALL members
 *   2. revokeAllNonOwnerShares publishes 'deleted' to each revoked user and
 *      'updated' to the remaining owner
 *   3. addPublicBudget publishes 'created' to the acting user
 *   4. events carry correlationId and queue (not publish) inside a transaction
 */

const BUDGET_ID = '22222222-2222-2222-2222-222222222222';
const OWNER_PG_ID = '11111111-1111-1111-1111-111111111111';
const EDITOR_PG_ID = '33333333-3333-3333-3333-333333333333';
const VIEWER_PG_ID = '44444444-4444-4444-4444-444444444444';

const FAKE_BUDGET = { id: BUDGET_ID, nm: 'Budget', cur: 'USD' } as Budget;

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

/** Captures publishEvent calls and stubs findById (its SQL uses nested fragments) */
class CapturingBudgetRepository extends BudgetRepository {
  publishedEvents: DataChangeEvent[] = [];
  findByIdCalls: Array<{ budgetId: string; forUserId?: string }> = [];

  protected override async publishEvent(event: DataChangeEvent): Promise<void> {
    this.publishedEvents.push(event);
  }

  override async findById(
    budgetId: string,
    forUserId?: string,
  ): Promise<Budget | null> {
    this.findByIdCalls.push({ budgetId, forUserId });
    return FAKE_BUDGET;
  }
}

/** Stubs findById but keeps the REAL publishEvent (for queueing tests) */
class QueueingBudgetRepository extends BudgetRepository {
  override async findById(): Promise<Budget | null> {
    return FAKE_BUDGET;
  }
}

describe('BudgetRepository.demoteOwnerToEditor SSE publishing', () => {
  test('publishes personalized budget updated events to all members', async () => {
    const { mockSql, captured } = makeMockSql([
      { match: 'set_config', rows: [] },
      { match: 'UPDATE budget_access', rows: [] },
      {
        match: 'b.access_type FROM budgets b',
        rows: [{ access_type: ACCESS_TYPE.SHARED }],
      },
      {
        match: 'SELECT DISTINCT u.firebase_uid, u.id',
        rows: [
          { firebase_uid: 'uid-demoted', user_id: OWNER_PG_ID },
          { firebase_uid: 'uid-other-owner', user_id: EDITOR_PG_ID },
        ],
      },
    ]);

    // No firebaseUid in options: webhook context must not require it
    const repo = new CapturingBudgetRepository({
      transactionClient: mockSql as never,
      correlationId: 'corr-demote',
    });

    await repo.demoteOwnerToEditor(BUDGET_ID, OWNER_PG_ID);

    // The demotion UPDATE ran with the demoted user's pg id
    const update = captured.find((q) => q.sql.includes('UPDATE budget_access'));
    expect(update).toBeDefined();
    expect(update!.params).toEqual([BUDGET_ID, OWNER_PG_ID]);

    // One personalized 'updated' event per member
    expect(repo.publishedEvents.length).toBe(2);
    const recipients = repo.publishedEvents.map((e) => e.sharedUserIds);
    expect(recipients).toEqual([['uid-demoted'], ['uid-other-owner']]);
    for (const event of repo.publishedEvents) {
      expect(event.eventType).toBe('budget');
      expect(event.operation).toBe('updated');
      expect(event.correlationId).toBe('corr-demote');
      expect('entityId' in event && event.entityId).toBe(BUDGET_ID);
    }

    // No dead local emits remain
    expect(repo.listenerCount('budget:access-changed')).toBe(0);
  });
});

describe('BudgetRepository.revokeAllNonOwnerShares SSE publishing', () => {
  function setup(revokedRows: unknown[], remainingMembers: unknown[]) {
    const { mockSql, captured } = makeMockSql([
      { match: 'FOR UPDATE OF ba', rows: revokedRows },
      { match: 'DELETE FROM budget_access', rows: [] },
      {
        match: 'b.access_type FROM budgets b',
        rows: [{ access_type: ACCESS_TYPE.SHARED }],
      },
      { match: 'SELECT DISTINCT u.firebase_uid, u.id', rows: remainingMembers },
    ]);
    const repo = new CapturingBudgetRepository({
      transactionClient: mockSql as never,
      correlationId: 'corr-revoke',
    });
    return { repo, captured };
  }

  test('publishes deleted to each revoked user and updated to the owner', async () => {
    const { repo } = setup(
      [
        { user_id: EDITOR_PG_ID, firebase_uid: 'uid-editor' },
        { user_id: VIEWER_PG_ID, firebase_uid: 'uid-viewer' },
      ],
      [{ firebase_uid: 'uid-owner', user_id: OWNER_PG_ID }],
    );

    const revoked = await repo.revokeAllNonOwnerShares(BUDGET_ID, OWNER_PG_ID);

    expect(revoked).toEqual([
      { userId: EDITOR_PG_ID, firebaseUid: 'uid-editor' },
      { userId: VIEWER_PG_ID, firebaseUid: 'uid-viewer' },
    ]);

    const deletedEvents = repo.publishedEvents.filter(
      (e) => e.operation === 'deleted',
    );
    const updatedEvents = repo.publishedEvents.filter(
      (e) => e.operation === 'updated',
    );

    // Each revoked user receives a 'deleted' budget event addressed only to them
    expect(deletedEvents.length).toBe(2);
    expect(deletedEvents.map((e) => e.sharedUserIds)).toEqual([
      ['uid-editor'],
      ['uid-viewer'],
    ]);
    for (const event of deletedEvents) {
      expect(event.eventType).toBe('budget');
      expect(event.correlationId).toBe('corr-revoke');
      expect('entityId' in event && event.entityId).toBe(BUDGET_ID);
    }

    // The remaining owner receives a personalized 'updated' event
    expect(updatedEvents.length).toBe(1);
    expect(updatedEvents[0].sharedUserIds).toEqual(['uid-owner']);
    expect(updatedEvents[0].eventType).toBe('budget');

    // No dead local emits remain
    expect(repo.listenerCount('budget:share-revoked')).toBe(0);
  });

  test('skips deleted events for revoked users without a firebase uid', async () => {
    const { repo } = setup(
      [{ user_id: EDITOR_PG_ID, firebase_uid: null }],
      [{ firebase_uid: 'uid-owner', user_id: OWNER_PG_ID }],
    );

    const revoked = await repo.revokeAllNonOwnerShares(BUDGET_ID, OWNER_PG_ID);

    // Still reported for notifications, but no SSE event without routing uid
    expect(revoked).toEqual([{ userId: EDITOR_PG_ID, firebaseUid: null }]);
    const deletedEvents = repo.publishedEvents.filter(
      (e) => e.operation === 'deleted',
    );
    expect(deletedEvents.length).toBe(0);
  });
});

describe('BudgetRepository.addPublicBudget SSE publishing', () => {
  test('publishes a created event to the acting user', async () => {
    const { mockSql } = makeMockSql([
      {
        match: 'fn_add_public_budget',
        rows: [{ fn_add_public_budget: 'new-access-id' }],
      },
    ]);
    const repo = new CapturingBudgetRepository({
      transactionClient: mockSql as never,
      correlationId: 'corr-add-public',
      firebaseUid: 'uid-subscriber',
    });

    const result = await repo.addPublicBudget(VIEWER_PG_ID, BUDGET_ID);

    expect(result).toEqual({ id: 'new-access-id' });
    expect(repo.publishedEvents.length).toBe(1);
    const event = repo.publishedEvents[0];
    expect(event.eventType).toBe('budget');
    expect(event.operation).toBe('created');
    expect(event.userId).toBe('uid-subscriber');
    expect(event.sharedUserIds).toEqual(['uid-subscriber']);
    expect(event.correlationId).toBe('corr-add-public');
    // Budget payload is personalized for the acting user
    expect(repo.findByIdCalls).toEqual([
      { budgetId: BUDGET_ID, forUserId: VIEWER_PG_ID },
    ]);
  });

  test('throws when firebaseUid is missing (cannot route SSE)', async () => {
    const { mockSql } = makeMockSql([
      {
        match: 'fn_add_public_budget',
        rows: [{ fn_add_public_budget: 'new-access-id' }],
      },
    ]);
    const repo = new CapturingBudgetRepository({
      transactionClient: mockSql as never,
    });

    await expect(repo.addPublicBudget(VIEWER_PG_ID, BUDGET_ID)).rejects.toThrow(
      'Missing firebaseUid',
    );
  });
});

describe('publishEvent transaction queueing', () => {
  test('events queue (not publish) inside a transaction and carry correlationId', async () => {
    const { mockSql } = makeMockSql([
      {
        match: 'fn_add_public_budget',
        rows: [{ fn_add_public_budget: 'new-access-id' }],
      },
      // isPublicBudget check inside the real publishEvent
      { match: 'SELECT access_type FROM budgets WHERE id', rows: [] },
    ]);
    const eventQueue: DataChangeEvent[] = [];
    const repo = new QueueingBudgetRepository({
      transactionClient: mockSql as never,
      eventQueue,
      correlationId: 'corr-queued',
      firebaseUid: 'uid-subscriber',
    });

    await repo.addPublicBudget(VIEWER_PG_ID, BUDGET_ID);

    // Queued for post-commit flush, not published directly
    expect(eventQueue.length).toBe(1);
    const queued = eventQueue[0];
    expect(queued.eventType).toBe('budget');
    expect(queued.operation).toBe('created');
    expect(queued.correlationId).toBe('corr-queued');
    // Metadata added by publishEvent for the acknowledgment system
    const queuedWithMetadata = queued as DataChangeEvent & {
      metadata?: { eventId: string };
    };
    expect(queuedWithMetadata.metadata?.eventId).toBeDefined();
  });
});
