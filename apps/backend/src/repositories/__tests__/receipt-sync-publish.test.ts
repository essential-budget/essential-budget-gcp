import { describe, test, expect } from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { ReceiptRepository } = await import('../receipt.repository');
type DataChangeEvent = import('../../types/events').DataChangeEvent;

/**
 * SSE publish coverage for `publishSyncEvent` (slice S4): the sync job's
 * progress/terminal events route to ALL budget members (getBudgetUserIds)
 * with the actor + correlation id attached, and a missing firebaseUid
 * (system/test context) is a silent no-op. Capturing-subclass technique from
 * budget-access-sse-publish.test.ts.
 */

const BUDGET_ID = '22222222-2222-2222-2222-222222222222';
const PG_USER_ID = '11111111-1111-1111-1111-111111111111';

function makeMemberSql(uids: string[]) {
  const mockSql = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join('$param');
    if (text.includes('firebase_uid')) {
      return Promise.resolve(uids.map((uid) => ({ firebase_uid: uid })));
    }
    return Promise.resolve([]);
  };
  return mockSql;
}

class CapturingReceiptRepository extends ReceiptRepository {
  publishedEvents: DataChangeEvent[] = [];

  protected override async publishEvent(event: DataChangeEvent): Promise<void> {
    this.publishedEvents.push(event);
  }
}

describe('ReceiptRepository.publishSyncEvent (S4)', () => {
  test('routes a progress event to all budget members with actor + correlation', async () => {
    const repo = new CapturingReceiptRepository({
      firebaseUid: 'uid-actor',
      correlationId: 'corr-sync',
      transactionClient: makeMemberSql(['uid-actor', 'uid-member']) as never,
    });

    await repo.publishSyncEvent('progress', PG_USER_ID, BUDGET_ID, {
      phase: 'model',
    });

    expect(repo.publishedEvents).toHaveLength(1);
    const event = repo.publishedEvents[0];
    expect(event.eventType).toBe('receipt-sync');
    expect(event.operation).toBe('progress');
    expect(event.userId).toBe('uid-actor');
    expect(event.correlationId).toBe('corr-sync');
    expect(event.sharedUserIds).toEqual(['uid-actor', 'uid-member']);
    expect((event as { budgetId: string }).budgetId).toBe(BUDGET_ID);
    expect((event as { data: { phase: string } }).data).toEqual({
      phase: 'model',
    });
  });

  test('carries the terminal complete payload (state + residue hash)', async () => {
    const repo = new CapturingReceiptRepository({
      firebaseUid: 'uid-actor',
      transactionClient: makeMemberSql(['uid-actor']) as never,
    });

    await repo.publishSyncEvent('complete', PG_USER_ID, BUDGET_ID, {
      state: 'ready',
      residueHash: 'hash-1',
    });

    expect(repo.publishedEvents).toHaveLength(1);
    expect(repo.publishedEvents[0].operation).toBe('complete');
    expect(
      (repo.publishedEvents[0] as { data: Record<string, unknown> }).data,
    ).toEqual({ state: 'ready', residueHash: 'hash-1' });
  });

  test('no firebaseUid (system/test context) publishes nothing', async () => {
    const repo = new CapturingReceiptRepository({
      transactionClient: makeMemberSql(['uid-member']) as never,
    });

    await repo.publishSyncEvent('complete', PG_USER_ID, BUDGET_ID, {
      state: 'failed',
      error: 'x',
    });

    expect(repo.publishedEvents).toHaveLength(0);
  });
});
