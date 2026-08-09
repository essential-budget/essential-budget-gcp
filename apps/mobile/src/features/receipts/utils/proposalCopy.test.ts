/**
 * Sync proposal copy helpers (S7): cadence vocabulary, per-row disclosures,
 * the empty-proposal predicate, and the after-apply toast. These sentences
 * are the review's honesty surface, so each class is pinned.
 */

import { describe, it, expect } from 'vitest';
import type {
  ApplyReceiptSyncProposalResult,
  ReceiptSyncProposal,
  SyncFlowBasis,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  amountCentsFromText,
  cadenceEveryLabel,
  cadencePeriodNoun,
  describeHistoryPreview,
  describeQuietPeriods,
  describeSyncBasis,
  syncApplyToastMessage,
  syncProposalIsEmpty,
} from './proposalCopy';

const basis = (overrides: Partial<SyncFlowBasis> = {}): SyncFlowBasis => ({
  receipts: 4,
  firstDate: '2026-05-05',
  lastDate: '2026-08-01',
  coveredPeriods: 2,
  periodTotalsCents: [5000, 2000],
  observedTotalCents: 10000,
  ...overrides,
});

describe('cadence vocabulary', () => {
  it('labels every cadence as a plain frequency', () => {
    expect(cadenceEveryLabel('weekly')).toBe('each week');
    expect(cadenceEveryLabel('monthly')).toBe('each month');
    expect(cadenceEveryLabel('quarterly')).toBe('every 3 months');
    expect(cadenceEveryLabel('yearly')).toBe('each year');
  });

  it('has a period noun for every cadence', () => {
    expect(cadencePeriodNoun('weekly')).toBe('week');
    expect(cadencePeriodNoun('monthly')).toBe('month');
    expect(cadencePeriodNoun('quarterly')).toBe('quarter');
    expect(cadencePeriodNoun('yearly')).toBe('year');
  });
});

describe('describeSyncBasis (E6 honesty)', () => {
  it('variable: names the averaged full periods in the cadence noun', () => {
    expect(describeSyncBasis('monthly', 'variable', basis())).toBe(
      'From 4 receipts. The amount is the average of the last 2 full months.',
    );
    expect(
      describeSyncBasis('weekly', 'variable', basis({ coveredPeriods: 3 })),
    ).toBe(
      'From 4 receipts. The amount is the average of the last 3 full weeks.',
    );
  });

  it('fixed: names the most recent full period', () => {
    expect(describeSyncBasis('yearly', 'fixed', basis())).toBe(
      'From 4 receipts. The amount is the most recent full year.',
    );
  });

  it('no covered period: an early estimate that is NEVER scaled up', () => {
    expect(
      describeSyncBasis(
        'monthly',
        'variable',
        basis({ receipts: 1, coveredPeriods: 0 }),
      ),
    ).toBe(
      'Early estimate from 1 receipt: what you actually spent, since your receipts do not cover a full month yet.',
    );
  });
});

describe('describeHistoryPreview (E5/E7)', () => {
  it('promises exactly the periods the apply will resolve', () => {
    expect(
      describeHistoryPreview('monthly', {
        backdatedEvents: 3,
        resolvedPeriods: 2,
      }),
    ).toBe('2 past months of receipts will be added to History.');
    expect(
      describeHistoryPreview('yearly', {
        backdatedEvents: 2,
        resolvedPeriods: 1,
      }),
    ).toBe('1 past year of receipts will be added to History.');
  });

  it('says nothing when nothing will be backfilled', () => {
    expect(
      describeHistoryPreview('monthly', {
        backdatedEvents: 0,
        resolvedPeriods: 0,
      }),
    ).toBeNull();
  });
});

describe('describeQuietPeriods (E9)', () => {
  it('speaks the flow own cadence, never days', () => {
    expect(describeQuietPeriods('monthly', 2, '2026-06-01')).toBe(
      'No receipts in its last 2 months (last one 2026-06-01).',
    );
    expect(describeQuietPeriods('weekly', 5, '2026-07-01')).toBe(
      'No receipts in its last 5 weeks (last one 2026-07-01).',
    );
  });
});

describe('syncProposalIsEmpty', () => {
  const empty: ReceiptSyncProposal = {
    residueHash: 'h1',
    model: null,
    cur: 'USD',
    newCategories: [],
    flows: [],
    rules: [],
    update: { amountRevisions: [], obsoleteFlows: [] },
  };

  it('is true only when there is nothing at all to review', () => {
    expect(syncProposalIsEmpty(empty)).toBe(true);
    expect(
      syncProposalIsEmpty({
        ...empty,
        rules: [
          {
            kind: 'merchant',
            key: 'IKEA',
            name: 'IKEA',
            existingFlowId: null,
            newFlowRef: null,
          },
        ],
      }),
    ).toBe(false);
    expect(
      syncProposalIsEmpty({
        ...empty,
        update: {
          amountRevisions: [],
          obsoleteFlows: [
            {
              flowId: 'f1',
              flowName: 'Cable',
              categoryId: 'c1',
              categoryName: 'Bills',
              scheduleId: 's1',
              cadence: 'monthly',
              currentAmountCents: 8000,
              lastReceiptDate: '2026-06-01',
              quietPeriods: 2,
            },
          ],
        },
      }),
    ).toBe(false);
  });
});

describe('syncApplyToastMessage', () => {
  const result = (
    overrides: Partial<ApplyReceiptSyncProposalResult> = {},
  ): ApplyReceiptSyncProposalResult => ({
    accountCreated: false,
    createdCategories: 0,
    reusedCategories: 0,
    createdFlows: 0,
    adoptedFlows: 0,
    revisedFlows: 0,
    removedFlows: 0,
    rulesWritten: 0,
    skipped: [],
    backfill: {
      postedTransactions: 0,
      resolvedPeriods: 0,
      attachedReceipts: 0,
      droppedReceipts: 0,
    },
    ...overrides,
  });

  it('an initial build names the lines, the History backfill, and where to look', () => {
    expect(
      syncApplyToastMessage(
        result({
          createdFlows: 3,
          backfill: {
            postedTransactions: 6,
            resolvedPeriods: 2,
            attachedReceipts: 6,
            droppedReceipts: 0,
          },
        }),
      ),
    ).toBe(
      'Your budget was built from your receipts: 3 budget lines added, 2 past periods added to History. See it on the Setup and Planner tabs.',
    );
  });

  it('an update names revisions and removals without the build framing', () => {
    expect(
      syncApplyToastMessage(result({ revisedFlows: 2, removedFlows: 1 })),
    ).toBe(
      'Your budget was updated from your receipts: 2 amounts updated, 1 planned amount removed.',
    );
  });

  it('surfaces skips honestly, never dropping them', () => {
    expect(
      syncApplyToastMessage(
        result({
          revisedFlows: 1,
          skipped: [{ name: 'Gym', reason: 'Already up to date.' }],
        }),
      ),
    ).toBe(
      'Your budget was updated from your receipts: 1 amount updated. 1 suggestion needed no change.',
    );
  });

  it('a rules-only apply still reads as an update', () => {
    expect(syncApplyToastMessage(result({ rulesWritten: 3 }))).toBe(
      'Your budget was updated from your receipts.',
    );
  });
});

describe('amountCentsFromText', () => {
  it('parses currency text to integer cents through NumberUtils', () => {
    expect(amountCentsFromText('$123.45', 'USD')).toBe(12345);
    expect(amountCentsFromText(' 80 ', 'USD')).toBe(8000);
  });

  it('rejects empty and invalid text as null', () => {
    expect(amountCentsFromText('', 'USD')).toBeNull();
    expect(amountCentsFromText('   ', 'USD')).toBeNull();
    expect(amountCentsFromText('abc', 'USD')).toBeNull();
  });

  it('an unknown currency code reads as "not a valid amount", never a crash', () => {
    expect(amountCentsFromText('12.00', 'NOPE')).toBeNull();
  });
});
