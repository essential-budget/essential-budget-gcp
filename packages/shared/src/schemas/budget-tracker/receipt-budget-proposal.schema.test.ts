import { describe, it, expect } from 'vitest';
import {
  ReceiptBudgetProposalSchema,
  ProposedCategorySchema,
  ProposalAmountRevisionSchema,
  ApplyReceiptBudgetProposalRequestSchema,
  ApplyReceiptBudgetProposalResultSchema,
  RECEIPT_BUILD_MIN_SPAN_DAYS,
  RECEIPT_BUILD_MIN_RECEIPTS,
  RECEIPT_BUILD_MIN_DEPARTMENTS,
  RECEIPT_BUILD_DEPT_MIN_RECEIPTS,
} from './receipt-budget-proposal.schema';

/**
 * Receipt-based budgeting slice 4 (plan 2026-08-06, D8/D9/D10): the wire
 * contract between the deterministic proposal engine and the receipt-first
 * surfaces, plus the unlock dials (the ONE place the thresholds live).
 */

const basis = {
  receipts: 23,
  firstDate: '2026-06-01',
  lastDate: '2026-07-12',
  spanDays: 42,
  method: 'early' as const,
  months: 0,
};

const proposal = {
  dept: 'dairy-eggs',
  name: 'Dairy & eggs',
  amountCents: 6500,
  observedTotalCents: 8734,
  basis,
};

describe('ReceiptBudgetProposalSchema', () => {
  it('parses a collecting payload', () => {
    const parsed = ReceiptBudgetProposalSchema.parse({
      state: 'collecting',
      cur: 'USD',
      progress: { receipts: 8, spanDays: 12, proposableDepartments: 1 },
      proposals: [],
      update: null,
    });
    expect(parsed.state).toBe('collecting');
    expect(parsed.progress.receipts).toBe(8);
  });

  it('parses a ready payload with proposal rows', () => {
    const parsed = ReceiptBudgetProposalSchema.parse({
      state: 'ready',
      cur: 'USD',
      progress: { receipts: 23, spanDays: 42, proposableDepartments: 4 },
      proposals: [proposal],
      update: null,
    });
    expect(parsed.proposals[0].amountCents).toBe(6500);
    expect(parsed.proposals[0].basis.method).toBe('early');
  });

  it('parses a built payload with an update diff', () => {
    const parsed = ReceiptBudgetProposalSchema.parse({
      state: 'built',
      cur: 'USD',
      progress: { receipts: 40, spanDays: 90, proposableDepartments: 5 },
      proposals: [],
      update: {
        newCategories: [proposal],
        amountRevisions: [
          {
            dept: 'produce',
            categoryName: 'Produce',
            categoryId: 'c-1',
            flowId: 'f-1',
            flowName: 'Produce',
            scheduleId: 's-1',
            currentAmountCents: 5000,
            proposedAmountCents: 7200,
            basis: { ...basis, method: 'median', months: 3 },
          },
        ],
      },
    });
    expect(parsed.update!.amountRevisions[0].proposedAmountCents).toBe(7200);
  });

  it('rejects an unknown state', () => {
    expect(
      ReceiptBudgetProposalSchema.safeParse({
        state: 'done',
        cur: 'USD',
        progress: { receipts: 0, spanDays: 0, proposableDepartments: 0 },
        proposals: [],
        update: null,
      }).success,
    ).toBe(false);
  });

  it('rejects fractional or negative cents (money is integer cents)', () => {
    expect(
      ProposedCategorySchema.safeParse({
        ...proposal,
        amountCents: 65.5,
      }).success,
    ).toBe(false);
    expect(
      ProposedCategorySchema.safeParse({
        ...proposal,
        amountCents: -100,
      }).success,
    ).toBe(false);
    expect(
      ProposalAmountRevisionSchema.safeParse({
        dept: 'produce',
        categoryName: 'Produce',
        categoryId: 'c-1',
        flowId: 'f-1',
        flowName: 'Produce',
        scheduleId: 's-1',
        currentAmountCents: 50.5,
        proposedAmountCents: 7200,
        basis,
      }).success,
    ).toBe(false);
  });

  it('rejects a basis with an unknown method', () => {
    expect(
      ProposedCategorySchema.safeParse({
        ...proposal,
        basis: { ...basis, method: 'ai' },
      }).success,
    ).toBe(false);
  });
});

describe('unlock dials (D8)', () => {
  it('pins the locked thresholds', () => {
    // Owner-locked values (plan 2026-08-06 D8). Changing a dial is a product
    // decision: update the plan before touching these.
    expect(RECEIPT_BUILD_MIN_SPAN_DAYS).toBe(14);
    expect(RECEIPT_BUILD_MIN_RECEIPTS).toBe(10);
    expect(RECEIPT_BUILD_MIN_DEPARTMENTS).toBe(2);
    expect(RECEIPT_BUILD_DEPT_MIN_RECEIPTS).toBe(4);
  });
});

describe('ApplyReceiptBudgetProposalRequestSchema (slice 5, D10)', () => {
  const FLOW_ID = '11111111-1111-4111-8111-111111111111';
  const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222';
  const categorySelection = {
    kind: 'category',
    dept: 'produce',
    amountCents: 21800,
  };
  const revisionSelection = {
    kind: 'revision',
    flowId: FLOW_ID,
    scheduleId: SCHEDULE_ID,
    amountCents: 7200,
  };

  it('parses a build request (category selections + a new manual account)', () => {
    const parsed = ApplyReceiptBudgetProposalRequestSchema.parse({
      selections: [
        categorySelection,
        { kind: 'category', dept: 'dairy-eggs', amountCents: 27200 },
      ],
      account: { kind: 'new', nm: 'Checking', balCents: 150000 },
    });
    expect(parsed.selections).toHaveLength(2);
    expect(parsed.account).toEqual({
      kind: 'new',
      nm: 'Checking',
      balCents: 150000,
    });
  });

  it('parses an update request (revisions only, no account)', () => {
    const parsed = ApplyReceiptBudgetProposalRequestSchema.parse({
      selections: [revisionSelection],
    });
    expect(parsed.account).toBeUndefined();
    expect(parsed.selections[0]).toEqual({
      kind: 'revision',
      flowId: FLOW_ID,
      scheduleId: SCHEDULE_ID,
      amountCents: 7200,
    });
  });

  it('parses an existing-account choice', () => {
    const parsed = ApplyReceiptBudgetProposalRequestSchema.parse({
      selections: [categorySelection],
      account: { kind: 'existing', id: FLOW_ID },
    });
    expect(parsed.account).toEqual({ kind: 'existing', id: FLOW_ID });
  });

  it('rejects a department id outside the fixed taxonomy', () => {
    // The name is derived server side from the department, so a garbage id
    // must fail validation instead of falling through the label fallback.
    expect(
      ApplyReceiptBudgetProposalRequestSchema.safeParse({
        selections: [{ kind: 'category', dept: 'crypto', amountCents: 100 }],
      }).success,
    ).toBe(false);
  });

  it('rejects zero, negative, and fractional amounts (integer cents, > 0)', () => {
    for (const amountCents of [0, -100, 65.5]) {
      expect(
        ApplyReceiptBudgetProposalRequestSchema.safeParse({
          selections: [{ ...categorySelection, amountCents }],
        }).success,
      ).toBe(false);
      expect(
        ApplyReceiptBudgetProposalRequestSchema.safeParse({
          selections: [{ ...revisionSelection, amountCents }],
        }).success,
      ).toBe(false);
    }
  });

  it('rejects an empty selection list and non-uuid revision targets', () => {
    expect(
      ApplyReceiptBudgetProposalRequestSchema.safeParse({ selections: [] })
        .success,
    ).toBe(false);
    expect(
      ApplyReceiptBudgetProposalRequestSchema.safeParse({
        selections: [{ ...revisionSelection, flowId: 'not-a-uuid' }],
      }).success,
    ).toBe(false);
  });

  it('rejects a fractional starting balance and a blank account name', () => {
    for (const account of [
      { kind: 'new', nm: 'Checking', balCents: 10.5 },
      { kind: 'new', nm: '   ', balCents: 0 },
    ]) {
      expect(
        ApplyReceiptBudgetProposalRequestSchema.safeParse({
          selections: [categorySelection],
          account,
        }).success,
      ).toBe(false);
    }
  });
});

describe('ApplyReceiptBudgetProposalResultSchema (slice 5)', () => {
  it('parses a result payload', () => {
    const parsed = ApplyReceiptBudgetProposalResultSchema.parse({
      accountId: 'a-1',
      accountCreated: true,
      createdCategories: 2,
      reusedCategories: 1,
      createdFlows: 3,
      revisedFlows: 0,
      skipped: [{ name: 'Produce', reason: 'Already budgeted.' }],
    });
    expect(parsed.createdFlows).toBe(3);
    expect(parsed.skipped[0].reason).toBe('Already budgeted.');
  });

  it('rejects negative counters', () => {
    expect(
      ApplyReceiptBudgetProposalResultSchema.safeParse({
        accountCreated: false,
        createdCategories: -1,
        reusedCategories: 0,
        createdFlows: 0,
        revisedFlows: 0,
        skipped: [],
      }).success,
    ).toBe(false);
  });
});
