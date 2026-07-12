/**
 * Runtime contract of the Flow-named budget-parent schemas (the Item -> Flow
 * rename's canonical definitions, slice 7.1): valid payloads parse, required
 * keys reject, and the root barrel re-exports the same runtime schema
 * objects.
 */

import { describe, it, expect } from 'vitest';
import {
  FlowBaseSchema,
  FlowSchema,
  CreateFlowSchema,
  UpdateFlowSchema,
} from './flow.schema';
import {
  FlowEventSchema,
  FlowEventHeaderSchema,
  GridFlowEventSchema,
} from './flow-event.schema';
import { FlowEventChangeSchema, UpsertChangeSchema } from './change.schema';
import { DashboardDataSchema } from './dashboard.schema';
import { CreateFlowSchema as RootCreateFlowSchema } from '../../index';

const flow = {
  id: 'flow-1',
  bgt: 'budget-1',
  nm: 'Groceries',
  des: '',
  act: 'acc-1',
  cat: 'cat-1',
  auto: false,
  sort: 1,
  upd: '2026-07-01T12:00:00.000Z',
  sch: [],
};

describe('Flow schemas (budget parent)', () => {
  it('parses a runtime flow and rejects one without a name', () => {
    expect(FlowSchema.safeParse(flow).success).toBe(true);
    // txHsh dates accept ISO strings (transformed to Date for lazy pruning).
    const withHashes = FlowSchema.safeParse({
      ...flow,
      txHsh: [{ h: 'abc123', d: '2026-07-01T12:00:00.000Z' }],
    });
    expect(withHashes.success).toBe(true);
    expect(withHashes.success && withHashes.data.txHsh?.[0].d).toBeInstanceOf(
      Date,
    );
    expect(FlowSchema.safeParse({ ...flow, nm: undefined }).success).toBe(
      false,
    );
  });

  it('CreateFlowSchema needs only the creation surface; UpdateFlowSchema is a partial', () => {
    expect(
      CreateFlowSchema.safeParse({ nm: 'Rent', act: 'acc-1', cat: 'cat-1' })
        .success,
    ).toBe(true);
    expect(
      CreateFlowSchema.safeParse({ act: 'acc-1', cat: 'cat-1' }).success,
    ).toBe(false);
    expect(UpdateFlowSchema.safeParse({ nm: 'Renamed' }).success).toBe(true);
  });

  it('FlowBaseSchema is the backup shape (no id/bgt required)', () => {
    const { id: _id, bgt: _bgt, upd: _upd, ...base } = flow;
    expect(FlowBaseSchema.safeParse(base).success).toBe(true);
  });
});

describe('FlowEvent schemas (calculated occurrences)', () => {
  const header = {
    header: true,
    id: 'hdr-1',
    nm: 'Week of Jul 5',
    inc: 250000,
    exp: -50000,
    diff: 200000,
    payOn: '2026-07-05T12:00:00.000Z',
  };
  const event = {
    header: false,
    id: 'evt-1',
    index: 0,
    schId: '44444444-4444-4444-8444-444444444444',
    pos: 1,
    nm: 'Groceries',
    displayName: 'Groceries (1)',
    sort: 0,
    amt: -50000,
    effAmt: -50000,
    remAmt: -50000,
    actAmt: -50000,
    txTotal: 0,
    sts: 'S',
    dueOn: '2026-07-05T12:00:00.000Z',
    payOn: '2026-07-05T12:00:00.000Z',
    adj: 0,
    totals: [],
    item: {},
    schedule: {},
  };

  it('parses events and headers, and the grid union accepts both', () => {
    expect(FlowEventSchema.safeParse(event).success).toBe(true);
    expect(FlowEventHeaderSchema.safeParse(header).success).toBe(true);
    expect(GridFlowEventSchema.safeParse(event).success).toBe(true);
    expect(GridFlowEventSchema.safeParse(header).success).toBe(true);
  });

  it('rejects an event with an invalid status code', () => {
    expect(FlowEventSchema.safeParse({ ...event, sts: 'X' }).success).toBe(
      false,
    );
  });

  it('DashboardData nests flow events under the flowEvents key', () => {
    expect(
      DashboardDataSchema.safeParse({
        ranges: [],
        income: 0,
        expenses: 0,
        difference: 0,
        totalBalance: 0,
        remaining: 0,
        categoryTotals: [],
        flowEvents: [event],
      }).success,
    ).toBe(true);
  });
});

describe('FlowEventChange schemas (persisted overrides)', () => {
  const change = {
    id: 'chg-1',
    budgetId: 'budget-1',
    itemId: 'flow-1', // stable wire key (bridges the renamed flow_id column)
    schId: 'sch-1',
    pos: 2,
    amt: -45000,
    upd: '2026-07-01T12:00:00.000Z',
  };

  it('parses a change and enforces the schId+pos identity on upserts', () => {
    expect(FlowEventChangeSchema.safeParse(change).success).toBe(true);
    expect(
      UpsertChangeSchema.safeParse({
        itemId: 'flow-1',
        schId: 'sch-1',
        pos: 2,
      }).success,
    ).toBe(true);
    expect(
      UpsertChangeSchema.safeParse({ itemId: 'flow-1', pos: 2 }).success,
    ).toBe(false);
  });
});

describe('root barrel', () => {
  it('re-exports the same runtime schema object', () => {
    expect(RootCreateFlowSchema).toBe(CreateFlowSchema);
  });
});
