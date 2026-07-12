/**
 * Unit test for the computeProposedAssociation orchestrator. It proves the
 * service's OWN logic (the canonical extraction, the receipt-date normalization,
 * the null handling, and mapping the fetched data to the pure builder's input)
 * with every I/O dependency injected - no DB, no repository module, no global
 * mock.module - so it is immune to other suites' module mocks. The grouping /
 * allocation correctness lives in receipt-association.core.test.ts; the thin
 * default fetchers are exercised by the route test; the real RLS in integration.
 */

import { describe, it, expect, mock } from 'bun:test';
import type {
  Receipt,
  ReceiptLineItem,
  ProductFlowMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  computeProposedAssociation,
  confirmAssociation,
  type ProposalDeps,
  type ConfirmDeps,
} from '../receipt/receipt-association.service';
import type { BudgetFlowEvents } from '../receipt/budget-flow-events.loader';
import type { BuildProposalInput } from '../receipt/receipt-association.core';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r1',
    bgt: 'b1',
    dismissed: [],
    pst: 'C',
    cur: 'USD',
    lineCount: 1,
    corrected: false,
    review: false,
    segs: 1,
    src: 'camera',
    pdf: false,
    dt: new Date('2026-06-15T12:00:00.000Z'),
    sub: 399,
    tax: 0,
    tot: 399,
    cre: new Date('2026-06-15T12:00:00.000Z'),
    upd: new Date('2026-06-15T12:00:00.000Z'),
    ver: 1,
    ...over,
  };
}

function line(over: Partial<ReceiptLineItem> = {}): ReceiptLineItem {
  return {
    id: 'l1',
    rcptId: 'r1',
    bgt: 'b1',
    line: 1,
    raw: 'MILK 3.99',
    nm: 'milk',
    prod: 'milk',
    tot: 399,
    disc: false,
    ded: false,
    taxonomyVer: 1,
    cre: new Date('2026-06-15T12:00:00.000Z'),
    ...over,
  };
}

function mapping(over: Partial<ProductFlowMapping> = {}): ProductFlowMapping {
  return {
    id: 'm1',
    bgt: 'b1',
    prod: 'milk',
    taxonomyVer: 1,
    flowId: 'A',
    src: 'M',
    cre: new Date('2026-06-15T12:00:00.000Z'),
    upd: new Date('2026-06-15T12:00:00.000Z'),
    ver: 1,
    ...over,
  };
}

const events: BudgetFlowEvents = {
  flows: [{ id: 'A', nm: 'Groceries', trk: false }] as unknown as Flow[],
  events: [
    {
      schId: 'sch-A',
      pos: 0,
      payOn: new Date('2026-06-15T12:00:00.000Z'),
      dueOn: new Date('2026-06-15T12:00:00.000Z'),
      sts: 'S',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      displayName: 'Groceries Jun',
      item: { id: 'A' },
    },
  ] as never,
};

function deps(over: Partial<ProposalDeps> = {}): ProposalDeps {
  return {
    loadReceipt: async () => receipt(),
    loadLines: async () => [line()],
    resolveMappings: async () => [mapping()],
    loadEvents: async () => events,
    hasPostings: async () => false,
    resolvedPostingFlowIds: async () => [],
    ...over,
  };
}

const OPTS = { pgUserId: 'u1', budgetId: 'b1', receiptId: 'r1' };

describe('computeProposedAssociation', () => {
  it('returns null when the receipt is not accessible (RLS yields no row)', async () => {
    const result = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ loadReceipt: async () => null }),
    );
    expect(result).toBeNull();
  });

  it('reads the receipt, lines and rules, then builds the proposal', async () => {
    const loadEvents = mock(async (..._a: unknown[]) => events);
    const resolveMappings = mock(async (..._a: unknown[]) => [mapping()]);
    const result = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ loadEvents, resolveMappings }),
    );
    expect(result).not.toBeNull();
    expect(result!.receiptId).toBe('r1');
    expect(result!.buckets).toHaveLength(1);
    const bucket = result!.buckets[0];
    // Flow wire keys only (slice 5.1).
    expect(bucket.flowId).toBe('A');
    expect(bucket.flowNm).toBe('Groceries');
    expect(bucket.amt).toBe(399); // pool 0 (total == subtotal), no fee
    expect(bucket.event?.schId).toBe('sch-A');
    // D3: the bucket carries the Flow's open events as re-target candidates.
    expect(bucket.events.map((e) => e.schId)).toEqual(['sch-A']);
    expect(result!.canConfirm).toBe(true);
    // Mappings were resolved only for the real product canonical.
    expect(resolveMappings.mock.calls[0]?.[1]).toEqual(['milk']);
    // The loader was asked for the budget's events with a short horizon.
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(loadEvents.mock.calls[0]?.[2]).toEqual({ forecastMonths: 2 });
  });

  it('normalizes the noon-UTC receipt date to a timezone-stable YYYY-MM-DD', async () => {
    const result = await computeProposedAssociation(OPTS, undefined, deps());
    expect(result!.buckets[0].event?.periodStart).toBe('2026-06-01');
    // The date fell inside the June period, so the event was selected.
    expect(result!.buckets[0].event).not.toBeNull();
  });

  it('leaves the bucket event null when the receipt has no parsed date', async () => {
    const noDate = receipt();
    delete noDate.dt;
    const result = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ loadReceipt: async () => noDate }),
    );
    expect(result!.buckets[0].event).toBeNull();
    expect(result!.canConfirm).toBe(false);
  });

  it('surfaces an unmapped product line and blocks confirmation', async () => {
    const result = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({
        loadReceipt: async () => receipt({ sub: 599, tot: 599 }),
        loadLines: async () => [
          line(),
          line({ id: 'l2', prod: 'eggs', nm: 'eggs', tot: 200 }),
        ],
        resolveMappings: async () => [mapping()], // only milk mapped
      }),
    );
    expect(result!.needsMapping.map((l) => l.id)).toEqual(['l2']);
    expect(result!.canConfirm).toBe(false);
  });

  it('excludes discount lines from the resolved canonicals', async () => {
    const resolveMappings = mock(async (..._a: unknown[]) => [mapping()]);
    await computeProposedAssociation(
      OPTS,
      undefined,
      deps({
        loadLines: async () => [
          line(),
          line({ id: 'l2', prod: 'milk', disc: true, tot: -50 }),
          line({ id: 'l3', prod: undefined, nm: 'bag fee', tot: 10 }),
        ],
        resolveMappings,
      }),
    );
    // Only the real product canonical 'milk' is looked up (deduped, no discount).
    expect(resolveMappings.mock.calls[0]?.[1]).toEqual(['milk']);
  });

  it('stamps `associated` from hasPostings (the settled-state signal)', async () => {
    // No prior postings -> the preview reads as not-yet-associated.
    const fresh = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ hasPostings: async () => false }),
    );
    expect(fresh!.associated).toBe(false);

    // Already posted -> associated, so the UI shows a settled "Added to budget".
    const posted = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ hasPostings: async () => true }),
    );
    expect(posted!.associated).toBe(true);
  });

  it('stamps the filed Flow ids (both wire keys) and forces canConfirm off when the receipt is filed', async () => {
    // Fully mapped receipt (canConfirm would be true) whose posting to Flow A
    // resolved into History: the split is locked - the UI must not offer a
    // re-confirm - and the ids name which card carries the filed badge.
    const filed = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({
        hasPostings: async () => true,
        resolvedPostingFlowIds: async () => ['A'],
      }),
    );
    expect(filed!.resolvedPostings).toBe(true);
    expect(filed!.resolvedFlowIds).toEqual(['A']);
    expect(filed!.canConfirm).toBe(false);

    // Open postings only: the flag is off and canConfirm keeps its built value.
    const open = await computeProposedAssociation(
      OPTS,
      undefined,
      deps({ resolvedPostingFlowIds: async () => [] }),
    );
    expect(open!.resolvedPostings).toBe(false);
    expect(open!.resolvedFlowIds).toEqual([]);
  });
});

// A pure builder input the confirm orchestration is exercised against. The commit
// (reverse + track + engine post) is injected, so this proves ONLY the
// orchestration: load -> validate -> commit -> shape the response. The real commit
// is covered by integration tests; the validation by the core tests.
function input(over: Partial<BuildProposalInput> = {}): BuildProposalInput {
  return {
    receiptId: 'r1',
    receiptDateIso: '2026-06-15',
    totals: { sub: 399, tax: 0, tip: null, tot: 399 },
    lines: [{ id: 'l1', prod: 'milk', taxonomyVer: 1, tot: 399, disc: false }],
    rules: [{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }],
    flows: [{ id: 'A', nm: 'Groceries', trk: false }],
    events: [
      {
        schId: 'sch-A',
        pos: 0,
        payOn: new Date('2026-06-15T12:00:00.000Z'),
        dueOn: new Date('2026-06-15T12:00:00.000Z'),
        sts: 'S',
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        displayName: 'Groceries Jun',
        item: { id: 'A' },
      },
    ],
    ...over,
  };
}

function confirmDeps(over: Partial<ConfirmDeps> = {}): ConfirmDeps {
  return {
    loadInput: async () => ({
      input: input(),
      receiptDateIso: '2026-06-15',
      description: 'Test Mart',
      bankMatched: false,
    }),
    hasResolvedPostings: async () => false,
    commit: async () => ({ posted: 1, resolved: 0 }),
    ...over,
  };
}

describe('confirmAssociation', () => {
  it('returns null when the receipt is not accessible (-> 404)', async () => {
    const result = await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({ loadInput: async () => null }),
    );
    expect(result).toBeNull();
  });

  it('rejects with resolved-postings when part of the receipt is filed to History', async () => {
    // History is immutable: the reversal cannot move a resolved actual, so a
    // re-confirm would double-count. The commit must never run.
    const commit = mock(async (..._a: unknown[]) => ({
      posted: 1,
      resolved: 0,
    }));
    const result = await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({
        hasResolvedPostings: async () => true,
        commit: commit as never,
      }),
    );
    expect(result).toEqual({
      status: 'rejected',
      reason: 'resolved-postings',
    });
    expect(commit).not.toHaveBeenCalled();
  });

  it('commits a valid plan and reports what posted + which Flows were tracked (both wire keys)', async () => {
    const commit = mock(async (..._a: unknown[]) => ({
      posted: 1,
      resolved: 1,
    }));
    const result = await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({ commit: commit as never }),
    );
    expect(result).toEqual({
      status: 'ok',
      response: {
        posted: 1,
        resolved: 1,
        flowsTracked: ['A'],
      },
    });
    // The commit received the built matches + the off-tracking Flow to turn on.
    const args = commit.mock.calls[0]?.[0] as {
      matches: Array<{
        flowId: string;
        schId: string;
        pos: number;
        dueDate: string;
        amountCents: number;
      }>;
      flowsToTrack: string[];
      receiptDateIso: string;
      description: string;
      bankMatched: boolean;
    };
    expect(args.matches).toEqual([
      {
        flowId: 'A',
        schId: 'sch-A',
        pos: 0,
        dueDate: '2026-06-15',
        amountCents: 399,
      },
    ]);
    expect(args.flowsToTrack).toEqual(['A']);
    expect(args.receiptDateIso).toBe('2026-06-15');
    expect(args.description).toBe('Test Mart');
    expect(args.bankMatched).toBe(false); // D8: cash/unsynced -> balance moves
  });

  it('passes bankMatched through to the commit (D8 balance-inert annotation)', async () => {
    const commit = mock(async (..._a: unknown[]) => ({
      posted: 1,
      resolved: 0,
    }));
    await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({
        loadInput: async () => ({
          input: input(),
          receiptDateIso: '2026-06-15',
          description: 'Test Mart',
          bankMatched: true, // receipt matched to a bank transaction
        }),
        commit: commit as never,
      }),
    );
    const args = commit.mock.calls[0]?.[0] as { bankMatched: boolean };
    expect(args.bankMatched).toBe(true);
  });

  it('rejects (no commit) when a real product line is unmapped (-> 400)', async () => {
    const commit = mock(async (..._a: unknown[]) => ({
      posted: 0,
      resolved: 0,
    }));
    const result = await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({
        loadInput: async () => ({
          input: input({
            totals: { sub: 600, tax: 0, tip: null, tot: 600 },
            lines: [
              { id: 'l1', prod: 'milk', taxonomyVer: 1, tot: 399, disc: false },
              {
                id: 'l2',
                prod: 'bread',
                taxonomyVer: 1,
                tot: 201,
                disc: false,
              },
            ],
            // only milk mapped
          }),
          receiptDateIso: '2026-06-15',
          description: 'Test Mart',
          bankMatched: false,
        }),
        commit: commit as never,
      }),
    );
    expect(result).toEqual({ status: 'rejected', reason: 'unmapped' });
    expect(commit).not.toHaveBeenCalled();
  });

  it('treats a receipt that maps to nothing as a no-op success (-> 200, posted 0)', async () => {
    const commit = mock(async (..._a: unknown[]) => ({
      posted: 0,
      resolved: 0,
    }));
    const result = await confirmAssociation(
      OPTS,
      undefined,
      confirmDeps({
        loadInput: async () => ({
          input: input({
            totals: { sub: null, tax: null, tip: null, tot: 100 },
            lines: [{ id: 'l1', taxonomyVer: 1, tot: 100, disc: false }],
            rules: [],
            flows: [],
            events: [],
          }),
          receiptDateIso: '2026-06-15',
          description: 'Test Mart',
          bankMatched: false,
        }),
        commit: commit as never,
      }),
    );
    expect(result).toEqual({
      status: 'ok',
      response: { posted: 0, resolved: 0, flowsTracked: [] },
    });
    expect(commit).not.toHaveBeenCalled();
  });

  it('accepts flowId overrides and re-targets the bucket', async () => {
    const twoEvents = async () => ({
      input: input({
        events: [
          ...input().events,
          {
            schId: 'sch-A2',
            pos: 1,
            payOn: new Date('2026-06-20T12:00:00.000Z'),
            dueOn: new Date('2026-06-20T12:00:00.000Z'),
            sts: 'S',
            displayName: 'Groceries later',
            item: { id: 'A' },
          },
        ],
      }),
      receiptDateIso: '2026-06-15',
      description: 'Test Mart',
      bankMatched: false,
    });
    for (const override of [{ flowId: 'A', schId: 'sch-A2', pos: 1 }]) {
      const commit = mock(async (..._a: unknown[]) => ({
        posted: 1,
        resolved: 0,
      }));
      const result = await confirmAssociation(
        { ...OPTS, overrides: [override] },
        undefined,
        confirmDeps({ loadInput: twoEvents, commit: commit as never }),
      );
      expect(result?.status).toBe('ok');
      const args = commit.mock.calls[0]?.[0] as {
        matches: Array<{ flowId: string; schId: string; pos: number }>;
      };
      expect(args.matches).toEqual([
        expect.objectContaining({ flowId: 'A', schId: 'sch-A2', pos: 1 }),
      ]);
    }
  });
});
