/**
 * Unit Tests: compare-budget.deterministic
 *
 * Test names mirror function names — grep a function name to find the
 * matching describe block, in implementation order (per plan §4.5).
 */

import { describe, it, expect } from 'bun:test';
import {
  normalizeMerchantString,
  meetsMinimumSignalLength,
  matchesByPlaidStreamId,
  matchesByNormalizedMerchant,
  matchesByToleranceCandidate,
  findExistingFlowForStream,
  findExistingFlowForTransaction,
  hasStableHistory,
  medianAmount,
  driftExceedsThreshold,
  syncCoversRemovalWindow,
  computeNewFlows,
  computeAmountChanges,
  computeInactive,
  computeCompareBudgetForPlaid,
  filterTransactionsForAIPrompt,
  computeAmountChangesForFile,
  computeInactiveForFile,
  type CompareBudgetFlow,
  type CompareBudgetTransaction,
  type PlaidAnalysisStream,
  type PlaidSyncStatus,
} from '../compare-budget.deterministic';
import { buildCompareBudgetSummary } from '@my-eb-app/shared';

// ============================================================================
// Test fixtures
// ============================================================================

const NOW = new Date('2026-05-24T00:00:00Z');
const ACCOUNT_A = '11111111-1111-1111-1111-111111111111';
const ACCOUNT_B = '22222222-2222-2222-2222-222222222222';

function makeItem(
  overrides: Partial<CompareBudgetFlow> & { id: string; nm: string },
): CompareBudgetFlow {
  return {
    act: ACCOUNT_A,
    bnk: null,
    trk: null,
    plaidStreamId: null,
    amt: 1000,
    freq: 'monthly',
    ...overrides,
  };
}

function makeStream(
  overrides: Partial<PlaidAnalysisStream> & { streamId: string },
): PlaidAnalysisStream {
  return {
    streamType: 'outflow',
    plaidAccountId: 'paid-1',
    budgetAccountId: ACCOUNT_A,
    accountName: 'Checking',
    merchantName: 'Spotify',
    description: 'Spotify',
    frequency: 'MONTHLY',
    averageAmount: 1099,
    lastAmount: 1099,
    firstDate: '2025-12-01',
    lastDate: '2026-05-01',
    predictedNextDate: '2026-06-01',
    categoryPrimary: 'ENTERTAINMENT',
    categoryDetailed: 'MUSIC',
    status: 'MATURE',
    lastFetchedAt: NOW,
    ...overrides,
  };
}

function makeTx(
  overrides: Partial<CompareBudgetTransaction> & { description: string },
): CompareBudgetTransaction {
  return {
    date: NOW,
    amount: 1099,
    budgetAccountId: ACCOUNT_A,
    ...overrides,
  };
}

const HEALTHY_SYNC: PlaidSyncStatus = {
  recurringSyncSucceededForAllItems: true,
  transactionSyncSucceededForAllItems: true,
  oldestTransactionDate: new Date('2026-01-01T00:00:00Z'),
  newestTransactionDate: NOW,
};

// ============================================================================
// normalizeMerchantString
// ============================================================================

describe('normalizeMerchantString', () => {
  it('uppercases and trims', () => {
    expect(normalizeMerchantString(' Starbucks Coffee ')).toBe(
      'STARBUCKS COFFEE',
    );
  });
  it('collapses internal whitespace', () => {
    expect(normalizeMerchantString('STARBUCKS  COFFEE')).toBe(
      'STARBUCKS COFFEE',
    );
  });
  it('returns empty string for null/undefined', () => {
    expect(normalizeMerchantString(null)).toBe('');
    expect(normalizeMerchantString(undefined)).toBe('');
  });
});

// ============================================================================
// meetsMinimumSignalLength
// ============================================================================

describe('meetsMinimumSignalLength', () => {
  it('rejects strings under 3 chars', () => {
    expect(meetsMinimumSignalLength('')).toBe(false);
    expect(meetsMinimumSignalLength('A')).toBe(false);
    expect(meetsMinimumSignalLength('AB')).toBe(false);
  });
  it('accepts strings of 3+ chars', () => {
    expect(meetsMinimumSignalLength('ABC')).toBe(true);
    expect(meetsMinimumSignalLength('STARBUCKS')).toBe(true);
  });
});

// ============================================================================
// matchesByPlaidStreamId (Rule 1)
// ============================================================================

describe('matchesByPlaidStreamId', () => {
  it('returns true on exact streamId match', () => {
    const item = makeItem({
      id: 'i1',
      nm: 'Spotify',
      plaidStreamId: 'stream-xyz',
    });
    const stream = makeStream({ streamId: 'stream-xyz' });
    expect(matchesByPlaidStreamId(item, stream)).toBe(true);
  });
  it('returns false when item has no pld', () => {
    const item = makeItem({ id: 'i1', nm: 'Spotify', plaidStreamId: null });
    const stream = makeStream({ streamId: 'stream-xyz' });
    expect(matchesByPlaidStreamId(item, stream)).toBe(false);
  });
  it('returns false on mismatched streamId', () => {
    const item = makeItem({ id: 'i1', nm: 'Spotify', plaidStreamId: 'a' });
    const stream = makeStream({ streamId: 'b' });
    expect(matchesByPlaidStreamId(item, stream)).toBe(false);
  });
});

// ============================================================================
// matchesByNormalizedMerchant (Rule 2)
// ============================================================================

describe('matchesByNormalizedMerchant', () => {
  it('matches when bnk is a substring of merchant', () => {
    const item = makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify' });
    const stream = makeStream({ streamId: 's1', merchantName: 'SPOTIFY USA' });
    expect(matchesByNormalizedMerchant(item, stream)).toBe(true);
  });
  it('matches when merchant is a substring of bnk', () => {
    const item = makeItem({
      id: 'i1',
      nm: 'Spotify USA Premium',
      bnk: 'spotify usa premium',
    });
    const stream = makeStream({ streamId: 's1', merchantName: 'SPOTIFY' });
    expect(matchesByNormalizedMerchant(item, stream)).toBe(true);
  });
  it('falls back to nm when bnk is missing', () => {
    const item = makeItem({ id: 'i1', nm: 'Spotify Premium', bnk: null });
    const stream = makeStream({ streamId: 's1', merchantName: 'SPOTIFY' });
    expect(matchesByNormalizedMerchant(item, stream)).toBe(true);
  });
  it('rejects matches across accounts', () => {
    const item = makeItem({
      id: 'i1',
      nm: 'Spotify',
      bnk: 'spotify',
      act: ACCOUNT_B,
    });
    const stream = makeStream({
      streamId: 's1',
      merchantName: 'SPOTIFY',
      budgetAccountId: ACCOUNT_A,
    });
    expect(matchesByNormalizedMerchant(item, stream)).toBe(false);
  });
  it('rejects when signal is under 3 chars', () => {
    const item = makeItem({ id: 'i1', nm: 'AB', bnk: 'AB' });
    const stream = makeStream({ streamId: 's1', merchantName: 'AB' });
    expect(matchesByNormalizedMerchant(item, stream)).toBe(false);
  });
});

// ============================================================================
// matchesByToleranceCandidate (Rule 3 — soft hint only)
// ============================================================================

describe('matchesByToleranceCandidate', () => {
  it('matches within ±10% amount in same account', () => {
    const item = makeItem({ id: 'i1', nm: 'X', amt: 1000 });
    const stream = makeStream({ streamId: 's1', lastAmount: 1050 }); // 5% drift
    expect(matchesByToleranceCandidate(item, stream)).toBe(true);
  });
  it('rejects outside ±10%', () => {
    const item = makeItem({ id: 'i1', nm: 'X', amt: 1000 });
    const stream = makeStream({ streamId: 's1', lastAmount: 1200 }); // 20%
    expect(matchesByToleranceCandidate(item, stream)).toBe(false);
  });
  it('rejects across accounts', () => {
    const item = makeItem({ id: 'i1', nm: 'X', amt: 1000, act: ACCOUNT_B });
    const stream = makeStream({
      streamId: 's1',
      lastAmount: 1000,
      budgetAccountId: ACCOUNT_A,
    });
    expect(matchesByToleranceCandidate(item, stream)).toBe(false);
  });
});

// ============================================================================
// findExistingFlowForStream — hierarchy
// ============================================================================

describe('findExistingFlowForStream', () => {
  it('exact pld match wins', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'A', bnk: 'spotify' }),
      makeItem({ id: 'i2', nm: 'B', plaidStreamId: 'sid' }),
    ];
    const stream = makeStream({ streamId: 'sid', merchantName: 'SPOTIFY' });
    const result = findExistingFlowForStream(stream, items);
    expect(result).not.toBeNull();
    if (result && 'match' in result) {
      expect(result.confidence).toBe('exact');
      expect(result.match.id).toBe('i2');
    }
  });
  it('semantic match (no pld) is suppression-strength', () => {
    const items = [makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify' })];
    const stream = makeStream({
      streamId: 's-new',
      merchantName: 'SPOTIFY USA',
    });
    const result = findExistingFlowForStream(stream, items);
    expect(result).not.toBeNull();
    if (result && 'match' in result) expect(result.confidence).toBe('semantic');
  });
  it('different account → not matched (new item)', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify', act: ACCOUNT_B }),
    ];
    const stream = makeStream({
      streamId: 's-new',
      merchantName: 'SPOTIFY',
      budgetAccountId: ACCOUNT_A,
    });
    expect(findExistingFlowForStream(stream, items)).toBeNull();
  });
  it('tolerance-only match is candidate, not suppression', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Unrelated', bnk: 'unrelated', amt: 1000 }),
    ];
    const stream = makeStream({
      streamId: 's-new',
      merchantName: 'TOTALLY DIFFERENT',
      lastAmount: 1050,
    });
    const result = findExistingFlowForStream(stream, items);
    expect(result).not.toBeNull();
    if (result && 'candidate' in result) {
      expect(result.confidence).toBe('tolerance');
      expect(result.candidate.id).toBe('i1');
    }
  });
  it('multiple semantic matches → returns the first item (stable order)', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Spotify Family', bnk: 'spotify' }),
      makeItem({ id: 'i2', nm: 'Spotify Premium', bnk: 'spotify' }),
    ];
    const stream = makeStream({ streamId: 's', merchantName: 'SPOTIFY' });
    const result = findExistingFlowForStream(stream, items);
    if (result && 'match' in result) expect(result.match.id).toBe('i1');
  });
});

// ============================================================================
// findExistingFlowForTransaction — file path (rule 2 only)
// ============================================================================

describe('findExistingFlowForTransaction', () => {
  it('matches bnk-only items (no nm signal needed)', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'starbucks' })];
    const tx = makeTx({ description: 'STARBUCKS #1234' });
    const result = findExistingFlowForTransaction(tx, items);
    expect(result).not.toBeNull();
    expect(result?.match.id).toBe('i1');
  });
  it('falls back to nm when bnk is missing', () => {
    const items = [makeItem({ id: 'i1', nm: 'Starbucks', bnk: null })];
    const tx = makeTx({ description: 'STARBUCKS COFFEE' });
    expect(findExistingFlowForTransaction(tx, items)).not.toBeNull();
  });
  it('does NOT suppress across accounts', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify', act: ACCOUNT_B }),
    ];
    const tx = makeTx({ description: 'SPOTIFY', budgetAccountId: ACCOUNT_A });
    expect(findExistingFlowForTransaction(tx, items)).toBeNull();
  });
  it('normalized whitespace/case variants suppress', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'starbucks coffee' })];
    const tx = makeTx({ description: 'STARBUCKS  COFFEE' });
    expect(findExistingFlowForTransaction(tx, items)).not.toBeNull();
  });
  it('min-length guard: 1-char bnk does NOT suppress', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'X' })];
    const tx = makeTx({ description: 'X-FILES MAX BOOKSTORE' });
    expect(findExistingFlowForTransaction(tx, items)).toBeNull();
  });
  it('min-length guard (fallback): 2-char nm does NOT suppress', () => {
    const items = [makeItem({ id: 'i1', nm: 'AB', bnk: null })];
    const tx = makeTx({ description: 'AB MARKETS' });
    expect(findExistingFlowForTransaction(tx, items)).toBeNull();
  });

  // Documents intentional catch-all behavior — a 6-char generic bnk
  // suppresses many transactions because it appears as a substring in each
  // description. This test exists so a future change that breaks the
  // behavior is a deliberate decision, not an accident.
  // See plan §4.5 / §3a.
  it('catch-all bnk: an item with bnk="COFFEE" suppresses every coffee transaction in the same account', () => {
    const items = [makeItem({ id: 'i1', nm: 'Coffee', bnk: 'COFFEE' })];
    const txs = [
      makeTx({ description: 'STARBUCKS COFFEE' }),
      makeTx({ description: "PEET'S COFFEE" }),
      makeTx({ description: 'BLUE BOTTLE COFFEE' }),
    ];
    for (const tx of txs) {
      expect(findExistingFlowForTransaction(tx, items)).not.toBeNull();
    }
    const filtered = filterTransactionsForAIPrompt(txs, items);
    expect(filtered).toHaveLength(0);
  });
});

// ============================================================================
// hasStableHistory / medianAmount / driftExceedsThreshold
// ============================================================================

describe('hasStableHistory', () => {
  it('requires ≥3 observations in lookback', () => {
    const item = makeItem({ id: 'i', nm: '', bnk: 'spotify' });
    const txs = [
      makeTx({
        description: 'SPOTIFY',
        amount: 1099,
        date: new Date('2026-05-01'),
      }),
      makeTx({
        description: 'SPOTIFY',
        amount: 1099,
        date: new Date('2026-04-01'),
      }),
    ];
    expect(hasStableHistory(item, txs, NOW)).toBe(false);

    const more = [
      ...txs,
      makeTx({
        description: 'SPOTIFY',
        amount: 1099,
        date: new Date('2026-03-01'),
      }),
    ];
    expect(hasStableHistory(item, more, NOW)).toBe(true);
  });
});

describe('medianAmount', () => {
  it('returns the median of absolute amounts', () => {
    const txs = [
      makeTx({ description: 'x', amount: 100 }),
      makeTx({ description: 'x', amount: 200 }),
      makeTx({ description: 'x', amount: 300 }),
    ];
    expect(medianAmount(txs)).toBe(200);
  });
  it('handles even-length arrays', () => {
    const txs = [
      makeTx({ description: 'x', amount: 100 }),
      makeTx({ description: 'x', amount: 300 }),
    ];
    expect(medianAmount(txs)).toBe(200);
  });
});

describe('driftExceedsThreshold', () => {
  it('rejects drift under the absolute floor ($10)', () => {
    expect(driftExceedsThreshold(10000, 10500)).toBe(false);
  });
  it('rejects drift under the relative floor (10%)', () => {
    expect(driftExceedsThreshold(100000, 105000)).toBe(false);
  });
  it('accepts drift exceeding both', () => {
    expect(driftExceedsThreshold(10000, 12000)).toBe(true);
  });
});

// ============================================================================
// syncCoversRemovalWindow
// ============================================================================

describe('syncCoversRemovalWindow', () => {
  it('rejects when recurring sync failed', () => {
    expect(
      syncCoversRemovalWindow(
        { ...HEALTHY_SYNC, recurringSyncSucceededForAllItems: false },
        NOW,
      ),
    ).toBe(false);
  });
  it('rejects when transaction sync failed', () => {
    expect(
      syncCoversRemovalWindow(
        { ...HEALTHY_SYNC, transactionSyncSucceededForAllItems: false },
        NOW,
      ),
    ).toBe(false);
  });
  it('rejects when oldest tx is younger than 90 days', () => {
    const recent = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(
      syncCoversRemovalWindow(
        { ...HEALTHY_SYNC, oldestTransactionDate: recent },
        NOW,
      ),
    ).toBe(false);
  });
  it('accepts when sync is healthy and coverage ≥ 90 days', () => {
    const oldEnough = new Date(NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
    expect(
      syncCoversRemovalWindow(
        { ...HEALTHY_SYNC, oldestTransactionDate: oldEnough },
        NOW,
      ),
    ).toBe(true);
  });
});

// ============================================================================
// computeNewFlows
// ============================================================================

describe('computeNewFlows', () => {
  it('suppresses streams with exact pld match', () => {
    const items = [makeItem({ id: 'i1', nm: 'Spotify', plaidStreamId: 'sid' })];
    const streams = [makeStream({ streamId: 'sid' })];
    expect(computeNewFlows(streams, items)).toHaveLength(0);
  });
  it('suppresses streams with semantic match', () => {
    const items = [makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify' })];
    const streams = [
      makeStream({ streamId: 'sid', merchantName: 'SPOTIFY USA' }),
    ];
    expect(computeNewFlows(streams, items)).toHaveLength(0);
  });
  it('surfaces tolerance-only matches as new with mergeCandidate hint', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Unrelated', bnk: 'unrelated', amt: 1000 }),
    ];
    const streams = [
      makeStream({
        streamId: 'sid',
        merchantName: 'NEW SERVICE',
        lastAmount: 1050,
      }),
    ];
    const result = computeNewFlows(streams, items);
    expect(result).toHaveLength(1);
    expect(result[0].mergeCandidate?.flowId).toBe('i1');
    expect(result[0].mergeCandidate?.confidence).toBe('tolerance');
  });
});

// ============================================================================
// computeAmountChanges
// ============================================================================

describe('computeAmountChanges', () => {
  it('excludes tracking items', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Spotify', trk: true, plaidStreamId: 'sid' }),
    ];
    const streams = [makeStream({ streamId: 'sid', merchantName: 'SPOTIFY' })];
    const txs: CompareBudgetTransaction[] = [];
    expect(computeAmountChanges(items, streams, txs, NOW)).toHaveLength(0);
  });
  it('no update when only 1 stream transaction', () => {
    const items = [
      makeItem({
        id: 'i1',
        nm: 'Spotify',
        bnk: 'spotify',
        plaidStreamId: 'sid',
        amt: 1000,
      }),
    ];
    const streams = [makeStream({ streamId: 'sid', merchantName: 'SPOTIFY' })];
    const txs = [makeTx({ description: 'SPOTIFY', amount: 1500 })];
    expect(computeAmountChanges(items, streams, txs, NOW)).toHaveLength(0);
  });
  it('no update when median is within threshold', () => {
    const items = [
      makeItem({
        id: 'i1',
        nm: '',
        bnk: 'spotify',
        plaidStreamId: 'sid',
        amt: 10000,
      }),
    ];
    const streams = [makeStream({ streamId: 'sid', merchantName: 'SPOTIFY' })];
    const txs = [
      makeTx({ description: 'SPOTIFY', amount: 10000 }),
      makeTx({ description: 'SPOTIFY', amount: 10100 }),
      makeTx({ description: 'SPOTIFY', amount: 10200 }),
    ];
    expect(computeAmountChanges(items, streams, txs, NOW)).toHaveLength(0);
  });
  it('update when median is outside threshold', () => {
    const items = [
      makeItem({
        id: 'i1',
        nm: '',
        bnk: 'spotify',
        plaidStreamId: 'sid',
        amt: 10000,
      }),
    ];
    const streams = [makeStream({ streamId: 'sid', merchantName: 'SPOTIFY' })];
    const txs = [
      makeTx({ description: 'SPOTIFY', amount: 13000 }),
      makeTx({ description: 'SPOTIFY', amount: 13000 }),
      makeTx({ description: 'SPOTIFY', amount: 13000 }),
    ];
    const result = computeAmountChanges(items, streams, txs, NOW);
    expect(result).toHaveLength(1);
    expect(result[0].suggestedAmt).toBe(13000);
  });
  it('Progressive scenario: lastAmount is way off but median is in range → no update', () => {
    const items = [
      makeItem({
        id: 'i1',
        nm: '',
        bnk: 'progressive',
        plaidStreamId: 'sid',
        amt: 7333,
      }),
    ];
    // lastAmount way larger, but median is right by the budgeted amount
    const streams = [
      makeStream({
        streamId: 'sid',
        merchantName: 'PROGRESSIVE',
        lastAmount: 28304,
      }),
    ];
    const txs = [
      makeTx({ description: 'PROGRESSIVE', amount: 7333 }),
      makeTx({ description: 'PROGRESSIVE', amount: 7333 }),
      makeTx({ description: 'PROGRESSIVE', amount: 7333 }),
    ];
    expect(computeAmountChanges(items, streams, txs, NOW)).toHaveLength(0);
  });
});

// ============================================================================
// computeInactive
// ============================================================================

describe('computeInactive', () => {
  it('does not flag pld-linked items with active streams', () => {
    const items = [
      makeItem({ id: 'i1', nm: '', bnk: 'spotify', plaidStreamId: 'sid' }),
    ];
    const streams = [makeStream({ streamId: 'sid' })];
    expect(computeInactive(items, streams, [], HEALTHY_SYNC, NOW)).toHaveLength(
      0,
    );
  });
  it('flags pld-linked item when its stream is missing (sync healthy)', () => {
    const items = [
      makeItem({
        id: 'i1',
        nm: 'Cancelled',
        bnk: 'cancelled',
        plaidStreamId: 'sid',
      }),
    ];
    const result = computeInactive(items, [], [], HEALTHY_SYNC, NOW);
    expect(result).toHaveLength(1);
  });
  it('does not flag non-pld item with bnk-matching transaction in window', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'spotify' })];
    const txs = [
      makeTx({ description: 'SPOTIFY', date: new Date('2026-05-01') }),
    ];
    expect(computeInactive(items, [], txs, HEALTHY_SYNC, NOW)).toHaveLength(0);
  });
  it('flags non-pld item with no bnk match in window', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'netflix' })];
    const txs = [makeTx({ description: 'SPOTIFY' })];
    expect(computeInactive(items, [], txs, HEALTHY_SYNC, NOW)).toHaveLength(1);
  });
  it('suppresses all removals when sync incomplete', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'netflix' })];
    const txs = [makeTx({ description: 'SPOTIFY' })];
    const result = computeInactive(
      items,
      [],
      txs,
      { ...HEALTHY_SYNC, transactionSyncSucceededForAllItems: false },
      NOW,
    );
    expect(result).toHaveLength(0);
  });
  it('suppresses all removals when coverage < 90 days', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'netflix' })];
    const recent = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
    const result = computeInactive(
      items,
      [],
      [],
      { ...HEALTHY_SYNC, oldestTransactionDate: recent },
      NOW,
    );
    expect(result).toHaveLength(0);
  });
  it('does not flag items without a usable signal', () => {
    const items = [makeItem({ id: 'i1', nm: 'AB', bnk: null })];
    expect(computeInactive(items, [], [], HEALTHY_SYNC, NOW)).toHaveLength(0);
  });
});

// ============================================================================
// computeCompareBudgetForPlaid — fresh-budget regression
// ============================================================================

describe('computeCompareBudgetForPlaid', () => {
  // This is the regression test for the user-reported bug. Items
  // created from Plaid streams must round-trip with zero findings.
  it('fresh-budget round trip: zero new items, updates, removals', () => {
    const streams = [
      makeStream({ streamId: 's1', merchantName: 'SPOTIFY', lastAmount: 1099 }),
      makeStream({
        streamId: 's2',
        merchantName: 'PROGRESSIVE',
        lastAmount: 7333,
      }),
      makeStream({
        streamId: 's3',
        merchantName: 'PAYROLL',
        streamType: 'inflow',
        lastAmount: 385081,
      }),
    ];
    const items: CompareBudgetFlow[] = streams.map((s, i) => ({
      id: `item-${i}`,
      nm: s.merchantName!.substring(0, 50),
      act: s.budgetAccountId,
      bnk: s.merchantName!.substring(0, 100),
      trk: false,
      plaidStreamId: s.streamId,
      amt: Math.abs(s.lastAmount),
      freq: 'monthly',
    }));

    const result = computeCompareBudgetForPlaid(
      {
        budgetFlows: items,
        streams,
        recentTransactions: [],
        accountMap: new Map(),
        syncStatus: HEALTHY_SYNC,
      },
      NOW,
    );

    expect(result.newFlows).toHaveLength(0);
    expect(result.updates).toHaveLength(0);
    expect(result.removals).toHaveLength(0);
    expect(result.summary).toBe('');
  });
});

// ============================================================================
// File path — regression test for v2.2
// ============================================================================

describe('filterTransactionsForAIPrompt (file path)', () => {
  // Regression test for the file-path version of the same bug.
  // Items created from a CSV that match transactions from the same CSV
  // must be filtered out before AI sees them.
  it('fresh-budget round trip: every transaction is suppressed', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify' }),
      makeItem({ id: 'i2', nm: 'Netflix', bnk: 'netflix' }),
    ];
    const txs = [
      makeTx({ description: 'SPOTIFY' }),
      makeTx({ description: 'NETFLIX' }),
      makeTx({ description: 'SPOTIFY' }),
    ];
    expect(filterTransactionsForAIPrompt(txs, items)).toHaveLength(0);
  });
  it('passes through transactions that do not match any item', () => {
    const items = [makeItem({ id: 'i1', nm: 'Spotify', bnk: 'spotify' })];
    const txs = [
      makeTx({ description: 'SPOTIFY' }),
      makeTx({ description: 'NEW MERCHANT' }),
    ];
    const result = filterTransactionsForAIPrompt(txs, items);
    expect(result).toHaveLength(1);
    expect(result[0].description).toBe('NEW MERCHANT');
  });
});

describe('computeAmountChangesForFile', () => {
  it('excludes tracking items', () => {
    const items = [
      makeItem({ id: 'i1', nm: 'X', bnk: 'spotify', trk: true, amt: 1000 }),
    ];
    const txs = [
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
    ];
    expect(computeAmountChangesForFile(items, txs, NOW)).toHaveLength(0);
  });
  it('surfaces update when ≥3 bnk-matched transactions and drift exceeds threshold', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'spotify', amt: 1000 })];
    const txs = [
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
      makeTx({ description: 'SPOTIFY', amount: 2000 }),
    ];
    const result = computeAmountChangesForFile(items, txs, NOW);
    expect(result).toHaveLength(1);
    expect(result[0].suggestedAmt).toBe(2000);
  });
});

describe('computeInactiveForFile', () => {
  it('suppresses all when coverage < 90 days', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'spotify' })];
    const txs = [
      makeTx({
        description: 'NETFLIX',
        date: new Date(NOW.getTime() - 10 * 24 * 60 * 60 * 1000),
      }),
    ];
    expect(computeInactiveForFile(items, txs, NOW)).toHaveLength(0);
  });
  it('flags items with no bnk match in 90-day-covered upload', () => {
    const items = [makeItem({ id: 'i1', nm: '', bnk: 'spotify' })];
    const old = new Date(NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
    const txs = [makeTx({ description: 'NETFLIX', date: old })];
    expect(computeInactiveForFile(items, txs, NOW)).toHaveLength(1);
  });
});

// ============================================================================
// summary (shared buildCompareBudgetSummary wiring)
// ============================================================================

describe('summary via shared buildCompareBudgetSummary', () => {
  it('empty string when all zero', () => {
    expect(buildCompareBudgetSummary(0, 0, 0)).toBe('');
  });
  it('single category', () => {
    expect(buildCompareBudgetSummary(2, 0, 0)).toBe('Found 2 new charges.');
  });
  it('two categories', () => {
    expect(buildCompareBudgetSummary(1, 1, 0)).toBe(
      'Found 1 new charge and 1 budget update.',
    );
  });
  it('three categories', () => {
    expect(buildCompareBudgetSummary(1, 1, 1)).toBe(
      'Found 1 new charge, 1 budget update, and 1 inactive flow.',
    );
  });
});
