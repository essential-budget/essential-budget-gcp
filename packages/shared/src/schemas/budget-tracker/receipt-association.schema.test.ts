import { describe, it, expect } from 'vitest';
import {
  ProposedAssociationSchema,
  ProposedBucketSchema,
  ProposedLineSchema,
  ProposedEventSchema,
  ConfirmAssociationRequestSchema,
  ConfirmAssociationResponseSchema,
  AssociationEventChoiceSchema,
  ConfirmRejectReasonSchema,
} from './receipt-association.schema';

const line = {
  id: 'l1',
  nm: 'Whole Milk',
  prod: 'milk',
  taxonomyVer: 1,
  tot: 399,
};

const event = {
  schId: 's1',
  pos: 0,
  payOn: '2026-06-15',
  dueOn: '2026-06-15',
  label: 'Groceries - Jun',
  periodStart: '2026-06-01',
  periodEnd: '2026-06-30',
};

const bucket = {
  flowId: 'i1',
  flowNm: 'Groceries',
  trk: false,
  event,
  events: [event],
  lines: [line],
  prodSub: 399,
  fee: { label: 'Receipt taxes/fees', amt: 31 },
  amt: 430,
};

const proposal = {
  receiptId: 'r1',
  buckets: [bucket],
  needsMapping: [],
  totals: {
    sub: 399,
    tax: 31,
    tip: null,
    tot: 430,
    pool: 31,
    attributed: 430,
    unmappedSub: 0,
  },
  canConfirm: true,
};

describe('receipt-association schemas', () => {
  it('parses a complete proposed association', () => {
    const parsed = ProposedAssociationSchema.parse(proposal);
    expect(parsed.buckets[0].amt).toBe(430);
    expect(parsed.canConfirm).toBe(true);
  });

  it('defaults `associated` to false when absent, and round-trips an explicit value', () => {
    // The fixture omits `associated` (an older payload / the pure builder) -> false.
    expect(ProposedAssociationSchema.parse(proposal).associated).toBe(false);
    expect(
      ProposedAssociationSchema.parse({ ...proposal, associated: true })
        .associated,
    ).toBe(true);
  });

  it('accepts a bucket with no chosen event (null) and an unmapped line', () => {
    const parsed = ProposedAssociationSchema.parse({
      ...proposal,
      buckets: [{ ...bucket, event: null }],
      needsMapping: [{ id: 'l2', taxonomyVer: 1, tot: 150 }],
      canConfirm: false,
    });
    expect(parsed.buckets[0].event).toBeNull();
    expect(parsed.needsMapping).toHaveLength(1);
  });

  it('accepts nullable totals (no printed total/tax)', () => {
    const parsed = ProposedAssociationSchema.parse({
      ...proposal,
      totals: { ...proposal.totals, sub: null, tax: null, tot: null },
    });
    expect(parsed.totals.tot).toBeNull();
  });

  it('rejects a non-integer cents amount', () => {
    expect(ProposedLineSchema.safeParse({ ...line, tot: 3.5 }).success).toBe(
      false,
    );
  });

  it('rejects a bucket missing its fee line', () => {
    const { fee: _fee, ...noFee } = bucket;
    expect(ProposedBucketSchema.safeParse(noFee).success).toBe(false);
  });

  it('requires the re-target candidate events array', () => {
    const { events: _events, ...noEvents } = bucket;
    expect(ProposedBucketSchema.safeParse(noEvents).success).toBe(false);
    // An empty candidate list is valid (a Flow with no open events).
    expect(
      ProposedBucketSchema.safeParse({ ...bucket, events: [] }).success,
    ).toBe(true);
  });

  it('requires the event period bounds to be strings when present', () => {
    expect(
      ProposedEventSchema.safeParse({ ...event, periodStart: 20260601 })
        .success,
    ).toBe(false);
  });
});

describe('confirm-association schemas', () => {
  it('parses a confirm request with per-bucket event overrides', () => {
    const parsed = ConfirmAssociationRequestSchema.parse({
      events: [{ flowId: 'i1', schId: 's2', pos: 3 }],
    });
    expect(parsed.events?.[0].pos).toBe(3);
  });

  it('accepts a confirm request with no overrides (defaults used)', () => {
    expect(ConfirmAssociationRequestSchema.parse({}).events).toBeUndefined();
  });

  it('rejects an event override that is not an array', () => {
    expect(
      ConfirmAssociationRequestSchema.safeParse({ events: 'nope' }).success,
    ).toBe(false);
  });

  it('rejects an event choice missing its position', () => {
    expect(
      AssociationEventChoiceSchema.safeParse({ flowId: 'i1', schId: 's1' })
        .success,
    ).toBe(false);
  });

  it('parses a confirm response and rejects a non-integer posted count', () => {
    const parsed = ConfirmAssociationResponseSchema.parse({
      posted: 2,
      resolved: 1,
      flowsTracked: ['i1', 'i2'],
    });
    expect(parsed.posted).toBe(2);
    expect(
      ConfirmAssociationResponseSchema.safeParse({
        posted: 1.5,
        resolved: 0,
        flowsTracked: [],
      }).success,
    ).toBe(false);
  });

  it('limits reject reasons to the user-facing blockers', () => {
    expect(ConfirmRejectReasonSchema.safeParse('unmapped').success).toBe(true);
    expect(ConfirmRejectReasonSchema.safeParse('missing-event').success).toBe(
      true,
    );
    expect(ConfirmRejectReasonSchema.safeParse('empty').success).toBe(false);
  });
});

describe('Flow wire keys only (flow rename slice 5.1, L5)', () => {
  it('rejects a bucket carrying only the retired legacy keys', () => {
    const { flowId: _f, flowNm: _n, ...legacyBucket } = bucket;
    expect(
      ProposedBucketSchema.safeParse({
        ...legacyBucket,
        itemId: 'i1',
        itemNm: 'Groceries',
      }).success,
    ).toBe(false);
  });

  it('defaults resolvedFlowIds to [] when absent (canonical key)', () => {
    const parsed = ProposedAssociationSchema.parse(proposal);
    expect(parsed.resolvedFlowIds).toEqual([]);
    const withResolved = ProposedAssociationSchema.parse({
      ...proposal,
      resolvedFlowIds: ['i1'],
    });
    expect(withResolved.resolvedFlowIds).toEqual(['i1']);
  });

  it('accepts an event choice keyed by flowId', () => {
    const parsed = AssociationEventChoiceSchema.parse({
      flowId: 'i1',
      schId: 's1',
      pos: 0,
    });
    expect(parsed.flowId).toBe('i1');
  });

  it('rejects an event choice keyed only by the retired legacy itemId', () => {
    expect(
      AssociationEventChoiceSchema.safeParse({
        itemId: 'i1',
        schId: 's1',
        pos: 0,
      }).success,
    ).toBe(false);
    expect(
      AssociationEventChoiceSchema.safeParse({ schId: 's1', pos: 0 }).success,
    ).toBe(false);
  });

  it('requires flowsTracked on a confirm response (itemsTracked is gone)', () => {
    const parsed = ConfirmAssociationResponseSchema.parse({
      posted: 1,
      resolved: 0,
      flowsTracked: ['i1'],
    });
    expect(parsed.flowsTracked).toEqual(['i1']);
    expect(
      ConfirmAssociationResponseSchema.safeParse({
        posted: 1,
        resolved: 0,
        itemsTracked: ['i1'],
      }).success,
    ).toBe(false);
  });
});
