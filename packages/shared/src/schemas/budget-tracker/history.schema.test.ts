import { describe, it, expect } from 'vitest';
import { CreateHistoryEntrySchema } from './history.schema';

/**
 * POST /budgets/:budgetId/history request body (slice 5.1 wire rename):
 * the top-level request key is `flowEvent` (was `itemEvent`; legacy bodies
 * must fail parsing so the route 400s, matching the resolve-event/delete-event
 * treatment). The NESTED `item` sub-object mirrors the shared FlowEvent type's
 * `item` field and is a recorded wire boundary, not renamed.
 */

const flowEvent = {
  id: 'evt-1',
  schId: 'sch-1',
  pos: 3,
  dueOn: '2026-07-01T12:00:00.000Z',
  amt: 2500,
  schedule: { amt: 2000 },
  item: {
    id: 'flow-1',
    nm: 'Groceries',
    act: 'acc-1',
    cat: 'cat-1',
  },
};

describe('CreateHistoryEntrySchema (flowEvent request key)', () => {
  it('parses a flowEvent-keyed body and transforms date strings', () => {
    const parsed = CreateHistoryEntrySchema.parse({
      flowEvent,
      status: 'R',
    });
    expect(parsed.flowEvent.schId).toBe('sch-1');
    expect(parsed.flowEvent.pos).toBe(3);
    expect(parsed.flowEvent.item.id).toBe('flow-1');
    expect(parsed.flowEvent.dueOn).toBeInstanceOf(Date);
    expect(parsed.status).toBe('R');
  });

  it('rejects a legacy itemEvent-keyed body (slice 5.1 direct rename)', () => {
    const result = CreateHistoryEntrySchema.safeParse({
      itemEvent: flowEvent,
      status: 'R',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a status outside R/D (only resolve/delete create history)', () => {
    const result = CreateHistoryEntrySchema.safeParse({
      flowEvent,
      status: 'S',
    });
    expect(result.success).toBe(false);
  });
});
