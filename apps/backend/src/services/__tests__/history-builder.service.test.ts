/**
 * Pure builders for the history-entry payloads (slice 6.1: the row fields
 * these read renamed to flow_id / flow_name / flow_description with the DB).
 * The `item` sub-object KEY on the built payload is the shared FlowEvent
 * type's `.item` field - a recorded wire boundary, deliberately unchanged.
 */

import { describe, it, expect } from 'bun:test';
import {
  buildFromChangeRecord,
  buildFromBulkEventData,
  type ChangeWithFlowData,
  type BulkEventData,
} from '../history-builder.service';

const change: ChangeWithFlowData = {
  id: 'chg-1',
  budget_id: 'budget-1',
  flow_id: 'flow-1',
  schedule_id: 'sch-1',
  position: 4,
  name: null,
  description: null,
  category_id: 'cat-1',
  account_id: 'acct-1',
  transfer_to_account_id: null,
  sort_order: null,
  amount: 2500,
  status: 'P',
  pay_on_date: new Date('2026-06-15T12:00:00Z'),
  paid_date: null,
  in_history: false,
  flow_name: 'Groceries',
  flow_description: 'weekly shop',
};

describe('buildFromChangeRecord (flow_id / flow_name row fields)', () => {
  it('builds the payload off the flow row fields with change fallbacks', () => {
    const out = buildFromChangeRecord(change);
    expect(out.id).toBe('flow-1');
    expect(out.schId).toBe('sch-1');
    expect(out.pos).toBe(4);
    expect(out.amt).toBe(2500);
    expect(out.item.id).toBe('flow-1');
    expect(out.item.nm).toBe('Groceries'); // falls back to flow_name
    expect(out.item.des).toBe('weekly shop'); // falls back to flow_description
    expect(out.item.act).toBe('acct-1');
    expect(out.item.cat).toBe('cat-1');
  });

  it('prefers the change name/description and resolution overrides', () => {
    const out = buildFromChangeRecord(
      { ...change, name: 'Override nm', description: 'override des' },
      { flowId: 'flow-2', position: 9, actualAmount: 999, notes: 'note!' },
    );
    expect(out.id).toBe('flow-2'); // override wins over change.flow_id
    expect(out.pos).toBe(9);
    expect(out.amt).toBe(999);
    expect(out.item.nm).toBe('Override nm');
    expect(out.item.des).toBe('note!'); // notes beat both descriptions
  });
});

describe('buildFromBulkEventData (flow_name / flow_description row fields)', () => {
  const eventData: BulkEventData = {
    name: null,
    description: null,
    flow_name: 'Paycheck',
    flow_description: null,
    account_id: 'acct-1',
    category_id: 'cat-1',
    transfer_to_account_id: null,
    amt: 5000,
  } as unknown as BulkEventData;

  it('builds the payload with the flow-name fallback and no change block', () => {
    const out = buildFromBulkEventData(
      'flow-1',
      'sch-1',
      2,
      '2026-06-15',
      5000,
      4800,
      eventData,
      null,
      null,
    );
    expect(out.id).toBe('flow-1');
    expect(out.schId).toBe('sch-1');
    expect(out.pos).toBe(2);
    expect(out.amt).toBe(5000);
    expect(out.actualAmount).toBe(4800);
    expect(out.item.id).toBe('flow-1');
    expect(out.item.nm).toBe('Paycheck');
    expect(out.change).toBeUndefined();
  });

  it('attaches the change block with the earliest transaction date when a change exists', () => {
    const out = buildFromBulkEventData(
      'flow-1',
      'sch-1',
      2,
      '2026-06-15',
      5000,
      4800,
      eventData,
      'chg-9',
      '2026-06-10',
    );
    expect(out.change?.id).toBe('chg-9');
    expect(out.change?.amt).toBe(5000);
    expect(out.change?.pdOn).toEqual(new Date('2026-06-10'));
  });
});
