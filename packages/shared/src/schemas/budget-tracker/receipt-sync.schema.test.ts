import { describe, it, expect } from 'vitest';
import {
  RECEIPT_SYNC_AMOUNT_PERIODS,
  RECEIPT_SYNC_BACKDATE_EVENTS,
  RECEIPT_SYNC_OBSOLETE_PERIODS,
  ApplyProposalAccountSchema,
  ApplyReceiptSyncProposalRequestSchema,
  ApplyReceiptSyncProposalResultSchema,
  ReceiptSyncPhaseSchema,
  ReceiptSyncProposalSchema,
  ReceiptSyncStatusSchema,
  SyncAmountRevisionSchema,
  SyncObsoleteFlowSchema,
  SyncProposedFlowSchema,
  SyncProposalRuleSchema,
  TriggerReceiptSyncResponseSchema,
} from './receipt-sync.schema';

/**
 * Wire-contract pins for the Sync job payloads (slice S4). The backend job
 * and the S7 surfaces both type off these schemas, so shape drift must turn
 * a test red here.
 */

const validFlow = {
  ref: 1,
  name: 'Fresh Mart',
  categoryId: null,
  newCategoryRef: 1,
  cadence: 'monthly',
  amountBasis: 'variable',
  amountCents: 3500,
  basis: {
    receipts: 4,
    firstDate: '2026-05-05',
    lastDate: '2026-08-01',
    coveredPeriods: 2,
    periodTotalsCents: [5000, 2000],
    observedTotalCents: 10000,
  },
  history: { backdatedEvents: 2, resolvedPeriods: 2 },
};

const validRevision = {
  flowId: 'f-gym',
  flowName: 'Gym',
  categoryId: 'c-bills',
  categoryName: 'Bills',
  scheduleId: 's-gym',
  cadence: 'monthly',
  currentAmountCents: 5000,
  proposedAmountCents: 6000,
  basis: {
    receipts: 3,
    firstDate: '2026-06-01',
    lastDate: '2026-08-01',
    coveredPeriods: 2,
    periodTotalsCents: [6000, 6000],
    observedTotalCents: 18000,
  },
};

const validObsolete = {
  flowId: 'f-cable',
  flowName: 'Cable',
  categoryId: 'c-bills',
  categoryName: 'Bills',
  scheduleId: 's-cable',
  cadence: 'monthly',
  currentAmountCents: 8000,
  lastReceiptDate: '2026-06-01',
  quietPeriods: 2,
};

const validProposal = {
  residueHash: 'a'.repeat(64),
  model: 'gemini-3.1-pro-preview',
  cur: 'USD',
  newCategories: [
    { ref: 1, name: 'Groceries', parentCategoryId: null, parentRef: null },
  ],
  flows: [validFlow],
  rules: [
    {
      kind: 'merchant',
      key: 'FRESHMART',
      name: 'Fresh Mart',
      existingFlowId: null,
      newFlowRef: 1,
    },
  ],
  update: {
    amountRevisions: [validRevision],
    obsoleteFlows: [validObsolete],
  },
};

describe('receipt sync wire contract', () => {
  it('pins the E6 period count and the E9 obsolete threshold', () => {
    expect(RECEIPT_SYNC_AMOUNT_PERIODS).toBe(3);
    expect(RECEIPT_SYNC_OBSOLETE_PERIODS).toBe(2);
  });

  it('accepts the three job phases and nothing else', () => {
    for (const phase of ['evidence', 'model', 'finalize']) {
      expect(ReceiptSyncPhaseSchema.parse(phase)).toBe(phase);
    }
    expect(ReceiptSyncPhaseSchema.safeParse('queued').success).toBe(false);
  });

  it('accepts a complete proposal payload', () => {
    expect(ReceiptSyncProposalSchema.parse(validProposal)).toEqual(
      validProposal,
    );
  });

  it('accepts the empty caught-up proposal (model null) and requires the update diff', () => {
    const empty = {
      residueHash: 'b'.repeat(64),
      model: null,
      cur: 'USD',
      newCategories: [],
      flows: [],
      rules: [],
      update: { amountRevisions: [], obsoleteFlows: [] },
    };
    expect(ReceiptSyncProposalSchema.parse(empty)).toEqual(empty);
    // Update mode (S6) is always present - a caught-up budget can still owe
    // revisions and obsolete flags on its existing flows.
    const { update: _update, ...withoutUpdate } = empty;
    expect(ReceiptSyncProposalSchema.safeParse(withoutUpdate).success).toBe(
      false,
    );
  });

  it('pins the update-mode rows (S6): cadence-aware, integer cents', () => {
    expect(SyncAmountRevisionSchema.parse(validRevision)).toEqual(
      validRevision,
    );
    expect(SyncObsoleteFlowSchema.parse(validObsolete)).toEqual(validObsolete);
    expect(
      SyncAmountRevisionSchema.safeParse({ ...validRevision, cadence: 'daily' })
        .success,
    ).toBe(false);
    expect(
      SyncAmountRevisionSchema.safeParse({
        ...validRevision,
        proposedAmountCents: 60.5,
      }).success,
    ).toBe(false);
    expect(
      SyncObsoleteFlowSchema.safeParse({ ...validObsolete, quietPeriods: -1 })
        .success,
    ).toBe(false);
  });

  it('rejects a flow with a non-cadence or fractional amount', () => {
    expect(
      SyncProposedFlowSchema.safeParse({ ...validFlow, cadence: 'daily' })
        .success,
    ).toBe(false);
    expect(
      SyncProposedFlowSchema.safeParse({ ...validFlow, amountCents: 35.5 })
        .success,
    ).toBe(false);
  });

  it('requires the backdate/History preview on every flow (S7)', () => {
    expect(
      SyncProposedFlowSchema.safeParse({
        ...validFlow,
        history: undefined,
      }).success,
    ).toBe(false);
  });

  it('accepts a skip rule (both targets null)', () => {
    const skip = {
      kind: 'product',
      key: 'sofa',
      name: 'Sofa',
      existingFlowId: null,
      newFlowRef: null,
    };
    expect(SyncProposalRuleSchema.parse(skip)).toEqual(skip);
  });

  it('accepts every status state with its fields', () => {
    const base = {
      phase: null,
      evidence: null,
      proposal: null,
      error: null,
      retryable: null,
      blocked: null,
      built: false,
    };
    expect(
      ReceiptSyncStatusSchema.parse({
        ...base,
        state: 'running',
        phase: 'model',
        built: null, // the fast job-row answer skips the structure read
      }).state,
    ).toBe('running');
    expect(
      ReceiptSyncStatusSchema.parse({
        ...base,
        state: 'failed',
        error: 'The sync could not finish. Nothing was changed. Try again.',
        retryable: true,
        blocked: 'credits',
        evidence: { receipts: 4, residueMerchants: 1, residueProducts: 1 },
      }).blocked,
    ).toBe('credits');
    expect(
      ReceiptSyncStatusSchema.parse({
        ...base,
        state: 'ready',
        proposal: validProposal,
        evidence: { receipts: 4, residueMerchants: 1, residueProducts: 1 },
        built: true,
      }).state,
    ).toBe('ready');
    expect(ReceiptSyncStatusSchema.safeParse({ ...base }).success).toBe(false);
  });

  it('requires the built flag (the already-collecting notice reads it)', () => {
    const base = {
      state: 'idle',
      phase: null,
      evidence: { receipts: 0, residueMerchants: 0, residueProducts: 0 },
      proposal: null,
      error: null,
      retryable: null,
      blocked: null,
    };
    expect(ReceiptSyncStatusSchema.safeParse(base).success).toBe(false);
    expect(ReceiptSyncStatusSchema.parse({ ...base, built: false }).built).toBe(
      false,
    );
  });

  it('pins the trigger response shape', () => {
    expect(
      TriggerReceiptSyncResponseSchema.parse({
        state: 'running',
        alreadyRunning: false,
      }),
    ).toEqual({ state: 'running', alreadyRunning: false });
    expect(
      TriggerReceiptSyncResponseSchema.safeParse({ state: 'idle' }).success,
    ).toBe(false);
  });
});

describe('sync apply wire contract (S5)', () => {
  it('pins the E5 backdate cap', () => {
    expect(RECEIPT_SYNC_BACKDATE_EVENTS).toBe(3);
  });

  it('accepts a full apply request and defaults the selection arrays', () => {
    const parsed = ApplyReceiptSyncProposalRequestSchema.parse({
      residueHash: 'a'.repeat(64),
      account: { kind: 'new', nm: 'Checking', balCents: 150000 },
      flows: [{ ref: 1, amountCents: 3500 }],
      rules: [{ kind: 'merchant', key: 'FRESHMART' }],
    });
    expect(parsed.flows).toEqual([{ ref: 1, amountCents: 3500 }]);
    expect(parsed.rules).toEqual([{ kind: 'merchant', key: 'FRESHMART' }]);

    const rulesOnly = ApplyReceiptSyncProposalRequestSchema.parse({
      residueHash: 'h1',
      rules: [{ kind: 'product', key: 'sofa' }],
    });
    expect(rulesOnly.flows).toEqual([]);
    expect(rulesOnly.account).toBeUndefined();
  });

  it('rejects a selection-free request', () => {
    expect(
      ApplyReceiptSyncProposalRequestSchema.safeParse({
        residueHash: 'h1',
        flows: [],
        rules: [],
        revisions: [],
        removals: [],
      }).success,
    ).toBe(false);
  });

  it('accepts update-only applies (revisions/removals need no build content)', () => {
    const revisionsOnly = ApplyReceiptSyncProposalRequestSchema.parse({
      residueHash: 'h1',
      revisions: [{ flowId: 'f1', scheduleId: 's1', amountCents: 6000 }],
    });
    expect(revisionsOnly.flows).toEqual([]);
    expect(revisionsOnly.revisions).toEqual([
      { flowId: 'f1', scheduleId: 's1', amountCents: 6000 },
    ]);

    const removalsOnly = ApplyReceiptSyncProposalRequestSchema.parse({
      residueHash: 'h1',
      removals: [{ flowId: 'f1', scheduleId: 's1' }],
    });
    expect(removalsOnly.removals).toEqual([{ flowId: 'f1', scheduleId: 's1' }]);
  });

  it('rejects zero, negative, and fractional revision amounts', () => {
    for (const amountCents of [0, -100, 12.5]) {
      expect(
        ApplyReceiptSyncProposalRequestSchema.safeParse({
          residueHash: 'h1',
          revisions: [{ flowId: 'f1', scheduleId: 's1', amountCents }],
        }).success,
      ).toBe(false);
    }
  });

  it('rejects rule targets on the wire (targets are server-resolved)', () => {
    expect(
      ApplyReceiptSyncProposalRequestSchema.safeParse({
        residueHash: 'h1',
        rules: [{ kind: 'merchant', key: 'FRESHMART', newFlowRef: 1 }],
      }).success,
    ).toBe(true); // unknown keys are stripped, never trusted
    const parsed = ApplyReceiptSyncProposalRequestSchema.parse({
      residueHash: 'h1',
      rules: [{ kind: 'merchant', key: 'FRESHMART', newFlowRef: 1 }],
    });
    expect(parsed.rules[0]).toEqual({ kind: 'merchant', key: 'FRESHMART' });
  });

  it('validates the paying-account shapes (explicit, never inferred)', () => {
    const existing = {
      kind: 'existing',
      id: '9b2d5ab0-0000-4000-8000-000000000000',
    };
    expect(ApplyProposalAccountSchema.parse(existing)).toEqual(existing);
    // An existing pick must be a real uuid, never a free-form string.
    expect(
      ApplyProposalAccountSchema.safeParse({ kind: 'existing', id: 'acc-1' })
        .success,
    ).toBe(false);
    // A new manual account may start negative (like any manual account)...
    expect(
      ApplyProposalAccountSchema.parse({
        kind: 'new',
        nm: 'Checking',
        balCents: -5000,
      }).balCents,
    ).toBe(-5000);
    // ...but never fractional cents, and never nameless.
    expect(
      ApplyProposalAccountSchema.safeParse({
        kind: 'new',
        nm: 'Checking',
        balCents: 50.5,
      }).success,
    ).toBe(false);
    expect(
      ApplyProposalAccountSchema.safeParse({
        kind: 'new',
        nm: '',
        balCents: 0,
      }).success,
    ).toBe(false);
  });

  it('rejects zero and negative confirmed amounts (money is positive integer cents)', () => {
    for (const amountCents of [0, -100, 12.5]) {
      expect(
        ApplyReceiptSyncProposalRequestSchema.safeParse({
          residueHash: 'h1',
          account: {
            kind: 'existing',
            id: '9b2d5ab0-0000-4000-8000-000000000000',
          },
          flows: [{ ref: 1, amountCents }],
          rules: [{ kind: 'merchant', key: 'M' }],
        }).success,
      ).toBe(false);
    }
  });

  it('pins the apply result shape, backfill included', () => {
    const result = {
      accountId: 'acc-1',
      accountCreated: true,
      createdCategories: 1,
      reusedCategories: 0,
      createdFlows: 1,
      adoptedFlows: 0,
      revisedFlows: 1,
      removedFlows: 0,
      rulesWritten: 4,
      skipped: [{ name: 'milk', reason: 'Already mapped.' }],
      backfill: {
        postedTransactions: 4,
        resolvedPeriods: 3,
        attachedReceipts: 4,
        droppedReceipts: 1,
      },
    };
    expect(ApplyReceiptSyncProposalResultSchema.parse(result)).toEqual(result);
    expect(
      ApplyReceiptSyncProposalResultSchema.safeParse({
        ...result,
        backfill: undefined,
      }).success,
    ).toBe(false);
  });
});
