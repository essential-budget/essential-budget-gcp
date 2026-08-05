/**
 * Slim resolve/delete wire-payload contract (C-M4).
 *
 * The backend's ResolveEventSchema defines the contract; the client must
 * upload exactly those fields and, critically, must NOT ship the item's
 * full schedules array or the change's transactions (previously multi-KB
 * per resolve on the upstream direction).
 */

import { describe, it, expect } from 'vitest';
import { toResolveEventPayload } from './FlowApiService';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const fatEvent = {
  schId: 'b3b1f6a0-0000-4000-8000-000000000001',
  pos: 3,
  dueOn: new Date('2026-06-01T16:00:00Z'),
  payOn: new Date('2026-06-02T16:00:00Z'),
  amt: 5000,
  schedule: { amt: 5000, on: new Date(), beg: new Date(), extra: 'x' },
  item: {
    id: 'b3b1f6a0-0000-4000-8000-000000000002',
    nm: 'Rent',
    des: 'Monthly rent',
    act: 'b3b1f6a0-0000-4000-8000-000000000003',
    cat: 'b3b1f6a0-0000-4000-8000-000000000004',
    xfr: undefined,
    prg: true,
    rng: true,
    // The fat part: every schedule on the item
    sch: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
    sort: 1,
  },
  change: {
    id: 'b3b1f6a0-0000-4000-8000-000000000005',
    nm: 'Adjusted',
    des: undefined,
    amt: 4500,
    act: undefined,
    cat: undefined,
    xfr: undefined,
    pdOn: new Date('2026-06-02T16:00:00Z'),
    // The other fat part: embedded transactions
    txs: [{ id: 't1', amount: 4500, date: new Date() }],
    ver: 7,
  },
} as unknown as FlowEvent;

describe('toResolveEventPayload (C-M4)', () => {
  it('ships only the backend contract fields', () => {
    const payload = toResolveEventPayload(fatEvent);

    expect(Object.keys(payload).sort()).toEqual(
      [
        'amt',
        'change',
        'dueOn',
        'item',
        'payOn',
        'pos',
        'schId',
        'schedule',
      ].sort(),
    );
    expect(Object.keys(payload.item).sort()).toEqual(
      ['act', 'cat', 'des', 'id', 'nm', 'prg', 'rng', 'xfr'].sort(),
    );
    expect(Object.keys(payload.change!).sort()).toEqual(
      ['act', 'amt', 'cat', 'des', 'id', 'nm', 'pdOn', 'xfr'].sort(),
    );
    expect(payload.schedule).toEqual({ amt: 5000 });
  });

  it('never ships the schedules array or transactions', () => {
    const json = JSON.stringify(toResolveEventPayload(fatEvent));
    expect(json).not.toContain('"sch"');
    expect(json).not.toContain('"txs"');
    expect(json).not.toContain('"ver"');
  });

  it('omits schedule and change cleanly when absent', () => {
    const minimal = {
      ...fatEvent,
      schedule: undefined,
      change: undefined,
    } as unknown as FlowEvent;
    const payload = toResolveEventPayload(minimal);
    expect(payload.schedule).toBeUndefined();
    expect(payload.change).toBeUndefined();
  });
});
