/**
 * Unit tests for the sync apply's pure backdating + backfill logic (slice
 * S5; decisions E5/E7): the cadence grid, the 3-event backdate cap (the
 * design's yearly-3-years and monthly-1-year cases), period selection
 * (fully past vs current, gap periods), the schedule input per cadence,
 * dominant attach targets, and composition snapshots.
 */

import { describe, test, expect } from 'bun:test';
import {
  currentPeriodStart,
  planScheduleBackdate,
  scheduleInputForCadence,
  selectBackfillTargets,
  dominantAttachTargets,
  compositionForEntry,
  isoToNoonUtc,
  type BackfillEventLite,
} from '../receipt-budget-apply.core';
import type { FlowEvidenceEntry } from '../receipt-budget-sync.core';

const TODAY = '2026-08-08';

const entry = (
  rcptId: string,
  date: string,
  cents: number,
  lines: FlowEvidenceEntry['lines'] = [],
): FlowEvidenceEntry => ({ rcptId, date, cents, lines });

// --- currentPeriodStart -----------------------------------------------------

describe('currentPeriodStart', () => {
  test('monthly: the 1st of the current month, phase-independent', () => {
    expect(currentPeriodStart('monthly', '2026-05-10', TODAY)).toBe(
      '2026-08-01',
    );
    expect(currentPeriodStart('monthly', '2026-08-08', TODAY)).toBe(
      '2026-08-01',
    );
  });

  test('quarterly: 3-month windows phased at the anchor month', () => {
    // Anchor July: windows Jul/Oct/Jan/Apr -> today sits in the July window.
    expect(currentPeriodStart('quarterly', '2026-07-15', TODAY)).toBe(
      '2026-07-01',
    );
    // Anchor November 2025: windows Nov/Feb/May/Aug -> August window.
    expect(currentPeriodStart('quarterly', '2025-11-03', TODAY)).toBe(
      '2026-08-01',
    );
  });

  test('yearly: 12-month windows phased at the anchor month', () => {
    // A bill observed each March is due March 1st, not January 1st.
    expect(currentPeriodStart('yearly', '2026-03-15', TODAY)).toBe(
      '2026-03-01',
    );
    // Anchor September 2025: Sep 2025..Aug 2026 contains today.
    expect(currentPeriodStart('yearly', '2025-09-01', TODAY)).toBe(
      '2025-09-01',
    );
  });

  test('weekly: 7-day windows on the anchor weekday', () => {
    // 2026-07-29 is a Wednesday; the current window starts Wed 2026-08-05.
    expect(currentPeriodStart('weekly', '2026-07-29', TODAY)).toBe(
      '2026-08-05',
    );
  });

  test('a future anchor clamps to today', () => {
    expect(currentPeriodStart('monthly', '2026-09-15', TODAY)).toBe(
      '2026-08-01',
    );
  });
});

// --- planScheduleBackdate (E5) ----------------------------------------------

describe('planScheduleBackdate (E5: cap = 3 events of the OWN cadence)', () => {
  test('monthly-1-year: a year of evidence backdates only 3 months', () => {
    const dates = [
      '2025-09-05',
      '2025-10-05',
      '2025-11-05',
      '2025-12-05',
      '2026-01-05',
      '2026-02-05',
      '2026-03-05',
      '2026-04-05',
      '2026-05-05',
      '2026-06-05',
      '2026-07-05',
      '2026-08-05',
    ];
    const plan = planScheduleBackdate('monthly', dates, TODAY);
    expect(plan.backdatedPeriods).toBe(3);
    expect(plan.begIso).toBe('2026-05-01');
    expect(plan.currentPeriodStartIso).toBe('2026-08-01');
    // Every backdated month holds evidence: all 3 will resolve (S7 preview).
    expect(plan.pastPeriodsWithEvidence).toBe(3);
  });

  test('yearly-3-years: three yearly receipts backdate two full years', () => {
    const plan = planScheduleBackdate(
      'yearly',
      ['2024-03-10', '2025-03-12', '2026-03-15'],
      TODAY,
    );
    // Newest receipt anchors the current (open) year; the two older ones
    // support two backdated yearly events.
    expect(plan.currentPeriodStartIso).toBe('2026-03-01');
    expect(plan.backdatedPeriods).toBe(2);
    expect(plan.begIso).toBe('2024-03-01');
    expect(plan.pastPeriodsWithEvidence).toBe(2);
  });

  test('yearly: four years of evidence hits the 3-event cap', () => {
    const plan = planScheduleBackdate(
      'yearly',
      ['2023-03-10', '2024-03-10', '2025-03-12', '2026-03-15'],
      TODAY,
    );
    expect(plan.backdatedPeriods).toBe(3);
    expect(plan.begIso).toBe('2023-03-01');
  });

  test('evidence only OLDER than the cap: no backdate at all', () => {
    const plan = planScheduleBackdate('monthly', ['2025-01-15'], TODAY);
    expect(plan.backdatedPeriods).toBe(0);
    expect(plan.begIso).toBe('2026-08-01');
  });

  test('a gap period does not shorten the backdate (E7 leaves it unresolved)', () => {
    // Evidence only in P3 (May); P1/P2 are empty but still covered.
    const plan = planScheduleBackdate('monthly', ['2026-05-20'], TODAY);
    expect(plan.backdatedPeriods).toBe(3);
    expect(plan.begIso).toBe('2026-05-01');
    // Only the ONE evidence-holding period resolves; the two gap months
    // backdate but stay unresolved (the S7 preview must not promise them).
    expect(plan.pastPeriodsWithEvidence).toBe(1);
  });

  test('no evidence: the schedule starts at the current period', () => {
    const plan = planScheduleBackdate('monthly', [], TODAY);
    expect(plan.backdatedPeriods).toBe(0);
    expect(plan.begIso).toBe('2026-08-01');
    expect(plan.pastPeriodsWithEvidence).toBe(0);
  });

  test('weekly: backdates by 7-day windows on the anchor weekday', () => {
    const plan = planScheduleBackdate(
      'weekly',
      ['2026-07-22', '2026-07-29', '2026-08-05'],
      TODAY,
    );
    expect(plan.currentPeriodStartIso).toBe('2026-08-05');
    expect(plan.backdatedPeriods).toBe(2);
    expect(plan.begIso).toBe('2026-07-22');
  });
});

// --- scheduleInputForCadence ------------------------------------------------

describe('scheduleInputForCadence', () => {
  test('monthly / quarterly / yearly: every 1/3/12 months on the 1st', () => {
    for (const [cadence, evy] of [
      ['monthly', 1],
      ['quarterly', 3],
      ['yearly', 12],
    ] as const) {
      const sch = scheduleInputForCadence(cadence, '2026-05-01', 12300);
      expect(sch).toEqual({
        amt: 12300,
        rep: true,
        weekly: false,
        evy,
        dts: [1],
        beg: isoToNoonUtc('2026-05-01'),
      });
    }
  });

  test('weekly: weekly on the start date weekday (1 = Sunday)', () => {
    // 2026-08-05 is a Wednesday -> schedule weekday 4.
    const sch = scheduleInputForCadence('weekly', '2026-08-05', 2500);
    expect(sch).toEqual({
      amt: 2500,
      rep: true,
      weekly: true,
      evy: 1,
      dys: [4],
      beg: isoToNoonUtc('2026-08-05'),
    });
  });

  test('beg is noon UTC (the stored-date convention)', () => {
    const sch = scheduleInputForCadence('monthly', '2026-05-01', 100);
    expect((sch.beg as Date).toISOString()).toBe('2026-05-01T12:00:00.000Z');
  });
});

// --- selectBackfillTargets (E7) ---------------------------------------------

const event = (
  pos: number,
  periodStart: string,
  periodEnd: string,
): BackfillEventLite => ({
  flowId: 'f1',
  schId: 's1',
  pos,
  dueDateIso: periodStart,
  periodStart,
  periodEnd,
});

describe('selectBackfillTargets', () => {
  const events = [
    event(1, '2026-05-01', '2026-05-31'),
    event(2, '2026-06-01', '2026-06-30'),
    event(3, '2026-07-01', '2026-07-31'),
    event(4, '2026-08-01', '2026-08-31'), // current (open) period
  ];

  test('maps entries into their period; past vs current split', () => {
    const targets = selectBackfillTargets(
      events,
      [
        entry('r1', '2026-05-05', 1000),
        entry('r2', '2026-05-20', 500),
        entry('r3', '2026-07-31', 700),
        entry('r4', '2026-08-03', 900),
      ],
      TODAY,
    );
    expect(targets.dropped).toEqual([]);
    const byPos = new Map(targets.matches.map((m) => [m.event.pos, m]));
    expect(byPos.get(1)?.entries.map((e) => e.rcptId)).toEqual(['r1', 'r2']);
    expect(byPos.get(1)?.isPast).toBe(true);
    expect(byPos.get(3)?.isPast).toBe(true);
    expect(byPos.get(4)?.isPast).toBe(false); // current period stays open
    // The June period got no receipts: NO match row exists for it, so the
    // apply never resolves it (E7: unreceipted periods stay unresolved).
    expect(byPos.has(2)).toBe(false);
  });

  test('evidence outside every period is dropped (E5: no backdate, no attach)', () => {
    const targets = selectBackfillTargets(
      events,
      [entry('r-old', '2026-04-15', 1200), entry('r-ok', '2026-06-10', 800)],
      TODAY,
    );
    expect(targets.dropped.map((e) => e.rcptId)).toEqual(['r-old']);
    expect(targets.matches).toHaveLength(1);
    expect(targets.matches[0].event.pos).toBe(2);
  });
});

// --- dominantAttachTargets --------------------------------------------------

describe('dominantAttachTargets', () => {
  test('a receipt split across flows attaches to its largest share', () => {
    const matches = [
      {
        event: event(1, '2026-05-01', '2026-05-31'),
        entries: [entry('r1', '2026-05-05', 300)],
        isPast: true,
      },
      {
        event: {
          ...event(1, '2026-05-01', '2026-05-31'),
          flowId: 'f2',
          schId: 's2',
        },
        entries: [
          entry('r1', '2026-05-05', 700),
          entry('r2', '2026-05-06', 50),
        ],
        isPast: true,
      },
    ];
    const targets = dominantAttachTargets(matches);
    expect(targets).toContainEqual({ receiptId: 'r1', schId: 's2', pos: 1 });
    expect(targets).toContainEqual({ receiptId: 'r2', schId: 's2', pos: 1 });
    expect(targets).toHaveLength(2);
  });

  test('ties break to the earlier due date, deterministically', () => {
    const a = {
      event: {
        ...event(2, '2026-06-01', '2026-06-30'),
        dueDateIso: '2026-06-01',
      },
      entries: [entry('r1', '2026-06-05', 500)],
      isPast: true,
    };
    const b = {
      event: {
        ...event(1, '2026-05-01', '2026-05-31'),
        schId: 's9',
        dueDateIso: '2026-05-01',
      },
      entries: [entry('r1', '2026-06-05', 500)],
      isPast: true,
    };
    expect(dominantAttachTargets([a, b])).toEqual([
      { receiptId: 'r1', schId: 's9', pos: 1 },
    ]);
  });

  test('full-tie chains fall through schedule id then position, deterministically', () => {
    // Same cents, same due date: the smaller schedule id wins.
    const bySchId = dominantAttachTargets([
      {
        event: { ...event(1, '2026-05-01', '2026-05-31'), schId: 's2' },
        entries: [entry('r1', '2026-05-05', 500)],
        isPast: true,
      },
      {
        event: { ...event(1, '2026-05-01', '2026-05-31'), schId: 's1' },
        entries: [entry('r1', '2026-05-05', 500)],
        isPast: true,
      },
    ]);
    expect(bySchId).toEqual([{ receiptId: 'r1', schId: 's1', pos: 1 }]);

    // Same cents, due date, and schedule: the smaller position wins.
    const byPos = dominantAttachTargets([
      {
        event: { ...event(2, '2026-05-01', '2026-05-31') },
        entries: [entry('r1', '2026-05-05', 500)],
        isPast: true,
      },
      {
        event: { ...event(1, '2026-05-01', '2026-05-31') },
        entries: [entry('r1', '2026-05-05', 500)],
        isPast: true,
      },
    ]);
    expect(byPos).toEqual([{ receiptId: 'r1', schId: 's1', pos: 1 }]);
  });
});

// --- compositionForEntry ----------------------------------------------------

describe('compositionForEntry', () => {
  test('routed lines at raw prices plus a reconciling fee share', () => {
    const composition = compositionForEntry(
      entry('r1', '2026-05-05', 1100, [
        { lineId: 'l1', nm: 'milk', prod: 'milk', cents: 300 },
        { lineId: 'l2', nm: 'bread', prod: 'bread', cents: 700 },
      ]),
    );
    expect(composition.prodSub).toBe(1000);
    expect(composition.fee.amt).toBe(100); // 1100 paid - 1000 lines
    expect(composition.lines).toEqual([
      { lineId: 'l1', nm: 'milk', prod: 'milk', amt: 300 },
      { lineId: 'l2', nm: 'bread', prod: 'bread', amt: 700 },
    ]);
  });

  test('a lineless (wholesale) entry is all fee', () => {
    const composition = compositionForEntry(entry('r1', '2026-05-05', 2500));
    expect(composition.lines).toEqual([]);
    expect(composition.prodSub).toBe(0);
    expect(composition.fee.amt).toBe(2500);
  });

  test('lines without an id fold into the fee (nothing durable to key on)', () => {
    const composition = compositionForEntry(
      entry('r1', '2026-05-05', 1000, [
        { lineId: 'l1', nm: 'milk', cents: 400 },
        { nm: 'mystery', cents: 600 },
      ]),
    );
    expect(composition.lines).toEqual([{ lineId: 'l1', nm: 'milk', amt: 400 }]);
    expect(composition.prodSub).toBe(400);
    expect(composition.fee.amt).toBe(600);
  });

  test('a discount-heavy receipt yields a negative fee share, still exact', () => {
    // Paid 800 but the routed lines list 1000: the fee line reconciles -200.
    const composition = compositionForEntry(
      entry('r1', '2026-05-05', 800, [
        { lineId: 'l1', nm: 'milk', prod: 'milk', cents: 1000 },
      ]),
    );
    expect(composition.fee.amt).toBe(-200);
    expect(composition.prodSub + composition.fee.amt).toBe(800);
  });
});
