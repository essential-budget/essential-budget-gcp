/**
 * Exhaustive unit tests for the pure proposal builder (receipt-association.core).
 * No DB: grouping by mapped Flow, date-derived default event selection (D3),
 * proportional tax/fee allocation via the slice-1 allocator (D2), the
 * honest-while-mapping pool (unmapped product value never inflates fees or the
 * attributed total), and the canConfirm gate (D4: all real lines mapped + every
 * bucket has an event). The allocator's own arithmetic is proven in
 * allocate-receipt-totals.core.test.ts; here we prove the builder's wiring.
 */

import { describe, it, expect } from 'bun:test';
import {
  buildProposedAssociation,
  buildCommitPlan,
  toCommitEventOverrides,
  type BuildProposalInput,
  type ProposalLine,
  type ProposalRule,
  type ProposalFlow,
  type ProposalEvent,
} from '../receipt/receipt-association.core';

const D = '2026-06-15';

function line(
  id: string,
  prod: string | undefined,
  tot: number,
  over: Partial<ProposalLine> = {},
): ProposalLine {
  return {
    id,
    ...(prod !== undefined && { prod }),
    taxonomyVer: 1,
    tot,
    disc: false,
    nm: prod ? `${prod} name` : undefined,
    ...over,
  };
}

function rule(prod: string, flowId: string): ProposalRule {
  return { prod, taxonomyVer: 1, flowId };
}

function flow(id: string, nm: string, trk = false): ProposalFlow {
  return { id, nm, trk };
}

function evt(flowId: string, over: Partial<ProposalEvent> = {}): ProposalEvent {
  return {
    schId: `sch-${flowId}`,
    pos: 0,
    payOn: new Date('2026-06-15T12:00:00.000Z'),
    dueOn: new Date('2026-06-15T12:00:00.000Z'),
    sts: 'S',
    periodStart: '2026-06-01',
    periodEnd: '2026-06-30',
    displayName: `${flowId} event`,
    item: { id: flowId },
    ...over,
  };
}

describe('buildProposedAssociation', () => {
  it('splits a fully-mapped receipt across two events, allocating fees proportionally', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 600, tax: 60, tip: null, tot: 660 },
      lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
      rules: [rule('milk', 'A'), rule('bread', 'B')],
      flows: [flow('A', 'Groceries', true), flow('B', 'Bakery', true)],
      events: [evt('A'), evt('B')],
    });

    expect(out.buckets).toHaveLength(2);
    const [a, b] = out.buckets;
    // pool = 660 - 600 = 60, split 399:201 -> 39.9/20.1 -> A 40, B 20.
    // Flow wire keys only (slice 5.1): the legacy twins are gone.
    expect(a.flowId).toBe('A');
    expect(a.flowNm).toBe('Groceries');
    expect(a).not.toHaveProperty('itemId');
    expect(a).not.toHaveProperty('itemNm');
    expect(b.flowId).toBe('B');
    expect(b.flowNm).toBe('Bakery');
    expect(a.prodSub).toBe(399);
    expect(a.fee).toEqual({ label: 'Receipt taxes/fees', amt: 40 });
    expect(a.amt).toBe(439);
    expect(b.fee.amt).toBe(20);
    expect(b.amt).toBe(221);
    // Parts sum to the receipt total exactly.
    expect(a.amt + b.amt).toBe(660);
    expect(out.totals).toEqual({
      sub: 600,
      tax: 60,
      tip: null,
      tot: 660,
      pool: 60,
      attributed: 660,
      unmappedSub: 0,
    });
    expect(out.needsMapping).toHaveLength(0);
    expect(out.canConfirm).toBe(true);
  });

  it('attaches the date-derived open event and surfaces tracking + line display fields', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries', false)],
      events: [evt('A')],
    });
    const a = out.buckets[0];
    expect(a.trk).toBe(false); // confirming will turn tracking ON (Q-c)
    expect(a.event).toEqual({
      schId: 'sch-A',
      pos: 0,
      payOn: '2026-06-15',
      dueOn: '2026-06-15',
      label: 'A event',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
    });
    expect(a.lines[0]).toEqual({
      id: 'l1',
      nm: 'milk name',
      prod: 'milk',
      taxonomyVer: 1,
      tot: 399,
    });
  });

  it('excludes discount and non-product lines from mapping (their value rides the pool)', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      // product 399; a -50 discount and a 100 bag-fee (no canonical) are junk in
      // the pool. total 449 -> pool = 449 - 399 = 50.
      totals: { sub: 399, tax: 0, tip: null, tot: 449 },
      lines: [
        line('l1', 'milk', 399),
        line('l2', 'milk', -50, { disc: true }),
        line('l3', undefined, 100),
      ],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [evt('A')],
    });
    expect(out.buckets).toHaveLength(1);
    expect(out.buckets[0].lines).toHaveLength(1); // only the real product line
    expect(out.buckets[0].fee.amt).toBe(50);
    expect(out.buckets[0].amt).toBe(449);
    expect(out.needsMapping).toHaveLength(0); // junk is never user-mapped (Q-a)
  });

  it('keeps unmapped product value out of the fees and the attributed total (honest preview)', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 600, tax: 60, tip: null, tot: 660 },
      lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
      rules: [rule('milk', 'A')], // bread unmapped
      flows: [flow('A', 'Groceries')],
      events: [evt('A')],
    });
    // pool excludes bread's 201: allocatorTotal = 660 - 201 = 459; pool = 459-399 = 60.
    expect(out.buckets).toHaveLength(1);
    expect(out.buckets[0].fee.amt).toBe(60);
    expect(out.buckets[0].amt).toBe(459);
    expect(out.totals.attributed).toBe(459);
    expect(out.totals.unmappedSub).toBe(201);
    expect(out.totals.pool).toBe(60);
    // attributed + unmappedSub reconciles to the receipt total.
    expect(out.totals.attributed + out.totals.unmappedSub).toBe(660);
    expect(out.needsMapping).toEqual([
      { id: 'l2', nm: 'bread name', prod: 'bread', taxonomyVer: 1, tot: 201 },
    ]);
    expect(out.canConfirm).toBe(false); // blocked until bread is mapped
  });

  it('treats a rule pointing at a Flow not in this budget as unmapped', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'ghost')], // 'ghost' not in flows
      flows: [flow('A', 'Groceries')],
      events: [],
    });
    expect(out.buckets).toHaveLength(0);
    expect(out.needsMapping).toHaveLength(1);
    expect(out.canConfirm).toBe(false);
  });

  it('falls back to tax + tip for the pool when no grand total is printed', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 399, tax: 60, tip: 10, tot: null },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [evt('A')],
    });
    expect(out.totals.pool).toBe(70); // tax 60 + tip 10
    expect(out.buckets[0].amt).toBe(469);
    expect(out.totals.attributed).toBe(469);
  });

  it('leaves the event null when the receipt has no parsed date', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: null,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [evt('A')],
    });
    expect(out.buckets[0].event).toBeNull();
    expect(out.canConfirm).toBe(false); // no event target -> cannot confirm
  });

  it('leaves the event null when no open event covers the receipt date', () => {
    const julyDate = '2026-07-15';
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: julyDate,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [evt('A')], // period is June; July is outside it
    });
    expect(out.buckets[0].event).toBeNull();
    expect(out.canConfirm).toBe(false);
  });

  it('ignores non-open events and events for other flows when selecting a default', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [
        evt('A', { sts: 'R' }), // resolved, not open
        evt('B'), // open but a different flow
      ],
    });
    expect(out.buckets[0].event).toBeNull();
    // No open event for Flow A -> no re-target candidates either.
    expect(out.buckets[0].events).toEqual([]);
  });

  it('lists the Flow open events as re-target candidates, sorted, excluding resolved + other flows (D3)', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 399, tax: 0, tip: null, tot: 399 },
      lines: [line('l1', 'milk', 399)],
      rules: [rule('milk', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [
        // Out of order: a later A event before the date-matched one.
        evt('A', {
          schId: 'sch-A',
          pos: 1,
          payOn: new Date('2026-07-15T12:00:00.000Z'),
          dueOn: new Date('2026-07-15T12:00:00.000Z'),
          periodStart: '2026-07-01',
          periodEnd: '2026-07-31',
          displayName: 'A July',
        }),
        evt('A', { schId: 'sch-A', pos: 0, displayName: 'A June' }), // date-matched
        evt('A', { schId: 'sch-A', pos: 9, sts: 'R' }), // resolved -> excluded
        evt('B'), // different item -> excluded
      ],
    });
    const a = out.buckets[0];
    // Default is the date-matched June event.
    expect(a.event?.pos).toBe(0);
    // Candidates are only A's OPEN events, sorted by payOn (June before July).
    expect(a.events.map((e) => e.pos)).toEqual([0, 1]);
    expect(a.events.map((e) => e.label)).toEqual(['A June', 'A July']);
    // The default is one of the candidates (the picker pre-selects it).
    expect(
      a.events.some(
        (e) => e.schId === a.event?.schId && e.pos === a.event?.pos,
      ),
    ).toBe(true);
  });

  it('groups multiple lines under one Flow in first-seen order', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 700, tax: 0, tip: null, tot: 700 },
      lines: [
        line('l1', 'milk', 200),
        line('l2', 'eggs', 300),
        line('l3', 'milk', 200),
      ],
      rules: [rule('milk', 'A'), rule('eggs', 'A')],
      flows: [flow('A', 'Groceries')],
      events: [evt('A')],
    });
    expect(out.buckets).toHaveLength(1);
    expect(out.buckets[0].lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);
    expect(out.buckets[0].prodSub).toBe(700);
  });

  it('produces an empty, non-confirmable proposal when there are no real product lines', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: null, tax: null, tip: null, tot: 100 },
      lines: [line('l1', undefined, 100)], // non-product only
      rules: [],
      flows: [],
      events: [],
    });
    expect(out.buckets).toHaveLength(0);
    expect(out.needsMapping).toHaveLength(0);
    expect(out.canConfirm).toBe(false);
    expect(out.totals.attributed).toBe(0);
  });
});

describe('buildCommitPlan', () => {
  const base = (
    over: Partial<BuildProposalInput> = {},
  ): BuildProposalInput => ({
    receiptId: 'r1',
    receiptDateIso: D,
    totals: { sub: 399, tax: 0, tip: null, tot: 399 },
    lines: [line('l1', 'milk', 399)],
    rules: [rule('milk', 'A')],
    flows: [flow('A', 'Groceries', false)],
    events: [evt('A')],
    ...over,
  });

  it('emits a match per bucket and flags every off-tracking Flow to turn on (D4)', () => {
    const plan = buildCommitPlan(
      base({
        totals: { sub: 600, tax: 60, tip: null, tot: 660 },
        lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
        rules: [rule('milk', 'A'), rule('bread', 'B')],
        flows: [flow('A', 'Groceries', false), flow('B', 'Bakery', false)],
        events: [evt('A'), evt('B')],
      }),
    );
    expect(plan.valid).toBe(true);
    // Amounts mirror the proposal's allocated bucket amounts (399+40, 201+20).
    expect(plan.matches).toEqual([
      {
        flowId: 'A',
        schId: 'sch-A',
        pos: 0,
        dueDate: '2026-06-15',
        amountCents: 439,
      },
      {
        flowId: 'B',
        schId: 'sch-B',
        pos: 0,
        dueDate: '2026-06-15',
        amountCents: 221,
      },
    ]);
    expect(plan.flowsToTrack).toEqual(['A', 'B']);
  });

  it('snapshots each bucket per-line composition (lines + fee + subtotal) for provenance (slice 3d)', () => {
    // One bucket (A) holding two product lines, with a 60-cent fee pool from the
    // printed total. The composition mirrors the posted transaction's makeup.
    const plan = buildCommitPlan(
      base({
        totals: { sub: 600, tax: 60, tip: null, tot: 660 },
        lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
        rules: [rule('milk', 'A'), rule('bread', 'A')],
        flows: [flow('A', 'Groceries', false)],
        events: [evt('A')],
      }),
    );
    expect(plan.valid).toBe(true);
    expect(plan.compositions).toEqual([
      {
        flowId: 'A',
        schId: 'sch-A',
        pos: 0,
        amountCents: 660, // product subtotal 600 + fee 60
        prodSubtotalCents: 600,
        fee: { label: 'Receipt taxes/fees', amtCents: 60 },
        productLines: [
          { lineId: 'l1', nm: 'milk name', prod: 'milk', amtCents: 399 },
          { lineId: 'l2', nm: 'bread name', prod: 'bread', amtCents: 201 },
        ],
      },
    ]);
    // The snapshot total ties out to the posted transaction amount.
    expect(plan.compositions[0].amountCents).toBe(plan.matches[0].amountCents);
  });

  it('invalid plans carry no compositions to persist', () => {
    const plan = buildCommitPlan(base({ receiptDateIso: null }));
    expect(plan.valid).toBe(false);
    expect(plan.compositions).toEqual([]);
  });

  it('does not re-track a Flow whose tracking is already on', () => {
    const plan = buildCommitPlan(
      base({ flows: [flow('A', 'Groceries', true)] }),
    );
    expect(plan.valid).toBe(true);
    expect(plan.flowsToTrack).toEqual([]);
    expect(plan.matches).toHaveLength(1);
  });

  it('rejects when a real product line is unmapped (D4b)', () => {
    const plan = buildCommitPlan(
      base({
        totals: { sub: 600, tax: 0, tip: null, tot: 600 },
        lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
        rules: [rule('milk', 'A')], // bread unmapped
      }),
    );
    expect(plan.valid).toBe(false);
    expect(plan.reason).toBe('unmapped');
    expect(plan.matches).toEqual([]);
    expect(plan.flowsToTrack).toEqual([]);
  });

  it('reports empty when nothing maps to a Flow', () => {
    const plan = buildCommitPlan(
      base({
        totals: { sub: null, tax: null, tip: null, tot: 100 },
        lines: [line('l1', undefined, 100)],
        rules: [],
        flows: [],
        events: [],
      }),
    );
    expect(plan.valid).toBe(false);
    expect(plan.reason).toBe('empty');
  });

  it('rejects with missing-event when a bucket has no open event (no receipt date)', () => {
    const plan = buildCommitPlan(base({ receiptDateIso: null }));
    expect(plan.valid).toBe(false);
    expect(plan.reason).toBe('missing-event');
  });

  it('re-targets a bucket to the user-chosen event override (D3)', () => {
    const plan = buildCommitPlan(
      base({
        events: [
          evt('A', { schId: 'sch-A', pos: 0 }),
          evt('A', {
            schId: 'sch-A2',
            pos: 1,
            payOn: new Date('2026-06-20T12:00:00.000Z'),
            displayName: 'A later',
          }),
        ],
      }),
      [{ flowId: 'A', schId: 'sch-A2', pos: 1 }],
    );
    expect(plan.valid).toBe(true);
    expect(plan.matches[0]).toEqual({
      flowId: 'A',
      schId: 'sch-A2',
      pos: 1,
      dueDate: '2026-06-20',
      amountCents: 399,
    });
  });

  it('rejects an override that points at no open event of that Flow', () => {
    const plan = buildCommitPlan(base(), [
      { flowId: 'A', schId: 'sch-A', pos: 99 }, // pos does not exist
    ]);
    expect(plan.valid).toBe(false);
    expect(plan.reason).toBe('missing-event');
  });

  it('ignores an override for a Flow with no bucket and keeps the default for the rest', () => {
    const plan = buildCommitPlan(base(), [
      { flowId: 'ghost', schId: 'x', pos: 0 }, // no such bucket
    ]);
    expect(plan.valid).toBe(true);
    expect(plan.matches[0].schId).toBe('sch-A'); // default event used
  });
});

describe('Flow-only wire keys (flow rename slice 5.1)', () => {
  it('emits the Flow keys only on every bucket (legacy twins retired), and empty resolvedFlowIds', () => {
    const out = buildProposedAssociation({
      receiptId: 'r1',
      receiptDateIso: D,
      totals: { sub: 600, tax: 0, tip: null, tot: 600 },
      lines: [line('l1', 'milk', 399), line('l2', 'bread', 201)],
      rules: [rule('milk', 'A'), rule('bread', 'B')],
      flows: [flow('A', 'Groceries'), flow('B', 'Bakery')],
      events: [evt('A'), evt('B')],
    });
    for (const b of out.buckets) {
      expect(b.flowId).toBeDefined();
      expect(b.flowNm).toBeDefined();
      expect(b).not.toHaveProperty('itemId');
      expect(b).not.toHaveProperty('itemNm');
    }
    // The pure preview has no posting knowledge: nothing is filed yet.
    expect(out.resolvedFlowIds).toEqual([]);
    expect(out).not.toHaveProperty('resolvedItemIds');
  });
});

describe('toCommitEventOverrides', () => {
  it('passes a flowId choice through', () => {
    expect(
      toCommitEventOverrides([{ flowId: 'A', schId: 's1', pos: 2 }]),
    ).toEqual([{ flowId: 'A', schId: 's1', pos: 2 }]);
  });

  it('feeds buildCommitPlan: a flowId choice re-targets its bucket (D3)', () => {
    const plan = buildCommitPlan(
      {
        receiptId: 'r1',
        receiptDateIso: D,
        totals: { sub: 399, tax: 0, tip: null, tot: 399 },
        lines: [line('l1', 'milk', 399)],
        rules: [rule('milk', 'A')],
        flows: [flow('A', 'Groceries', false)],
        events: [
          evt('A', { schId: 'sch-A', pos: 0 }),
          evt('A', {
            schId: 'sch-A2',
            pos: 1,
            payOn: new Date('2026-06-20T12:00:00.000Z'),
          }),
        ],
      },
      toCommitEventOverrides([{ flowId: 'A', schId: 'sch-A2', pos: 1 }]),
    );
    expect(plan.valid).toBe(true);
    expect(plan.matches[0]).toEqual({
      flowId: 'A',
      schId: 'sch-A2',
      pos: 1,
      dueDate: '2026-06-20',
      amountCents: 399,
    });
  });
});
