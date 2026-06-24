/**
 * Unit Tests: settlement reconciliation predicates (receipt plan 1, 7.7;
 * test plan 10.1 Phase 3). Fixtures: settlement lag, tip window, alias
 * match, exact-amount-no-merchant, dismissal.
 */

import { describe, it, expect } from 'bun:test';
import {
  matchSettlementPair,
  type GhostReceiptRecord,
  type IncomingBankTransaction,
} from '../receipt-reconcile.service';
import {
  scheduleToFrequency,
  merchantsMatch,
  amountsAgree,
} from '../receipt-suggest.service';

function ghost(
  overrides: Partial<GhostReceiptRecord> = {},
): GhostReceiptRecord {
  return {
    receiptId: 'r-1',
    merchantNormalized: 'WALMART',
    merchantRaw: 'Walmart',
    receiptDate: new Date('2026-06-08T12:00:00Z'),
    totalCents: 21431,
    tipCents: null,
    accountId: 'acct-1',
    dismissedHashes: [],
    thumbnailPath: null,
    ...overrides,
  };
}

function bank(
  overrides: Partial<IncomingBankTransaction> = {},
): IncomingBankTransaction {
  return {
    hash: 'bankhash00000001',
    date: '2026-06-10',
    description: 'WAL-MART #2392 BENTONVILLE AR',
    amount: 21431,
    accountId: 'acct-1',
    ...overrides,
  };
}

describe('matchSettlementPair', () => {
  it('the canonical pair matches (settlement lag + descriptor variant)', () => {
    const candidate = matchSettlementPair(ghost(), bank(), []);
    expect(candidate).not.toBeNull();
    expect(candidate!.tipDelta).toBe(0);
    expect(candidate!.lowConfidence).toBe(false);
  });

  it('different account never matches', () => {
    expect(
      matchSettlementPair(ghost(), bank({ accountId: 'acct-2' }), []),
    ).toBeNull();
  });

  it('settlement lag is forward: -1 day absorbs timezone edges, +5 max', () => {
    expect(
      matchSettlementPair(ghost(), bank({ date: '2026-06-07' }), []),
    ).not.toBeNull(); // -1 day
    expect(
      matchSettlementPair(ghost(), bank({ date: '2026-06-06' }), []),
    ).toBeNull(); // -2 days
    expect(
      matchSettlementPair(ghost(), bank({ date: '2026-06-13' }), []),
    ).not.toBeNull(); // +5
    expect(
      matchSettlementPair(ghost(), bank({ date: '2026-06-14' }), []),
    ).toBeNull(); // +6
  });

  it('tip window: no printed tip, bank within +30%, flagged low confidence', () => {
    const candidate = matchSettlementPair(
      ghost({ totalCents: 4000, tipCents: null }),
      bank({ amount: 4800 }), // +20% handwritten tip
      [],
    );
    expect(candidate).not.toBeNull();
    expect(candidate!.tipDelta).toBe(800);
    expect(candidate!.lowConfidence).toBe(true);
  });

  it('tip window closes when a tip was printed or 30% exceeded', () => {
    expect(
      matchSettlementPair(
        ghost({ totalCents: 4000, tipCents: 600 }),
        bank({ amount: 4800 }),
        [],
      ),
    ).toBeNull();
    expect(
      matchSettlementPair(
        ghost({ totalCents: 4000, tipCents: null }),
        bank({ amount: 5400 }), // +35%
        [],
      ),
    ).toBeNull();
  });

  it('learned alias matches when substring does not', () => {
    const g = ghost({ merchantNormalized: 'MOMS DINER' });
    const b = bank({ description: 'SQ *4421 RESTAURANT GROUP' });
    expect(matchSettlementPair(g, b, [])).toBeNull();
    expect(
      matchSettlementPair(g, b, [
        {
          receiptMerchant: 'MOMS DINER',
          bankDescriptor: 'SQ *4421 RESTAURANT GROUP',
        },
      ]),
    ).not.toBeNull();
  });

  it('exact-to-the-cent amount carries a merchantless receipt', () => {
    const g = ghost({ merchantNormalized: null, merchantRaw: null });
    expect(matchSettlementPair(g, bank({ amount: 21431 }), [])).not.toBeNull();
    expect(matchSettlementPair(g, bank({ amount: 21432 }), [])).toBeNull();
  });

  it('dismissed hashes are never proposed again', () => {
    expect(
      matchSettlementPair(
        ghost({ dismissedHashes: ['bankhash00000001'] }),
        bank(),
        [],
      ),
    ).toBeNull();
  });
});

describe('suggestion helper predicates', () => {
  it('scheduleToFrequency buckets schedule shapes', () => {
    expect(scheduleToFrequency({ rep: true, weekly: true, evy: 1 })).toBe(
      'weekly',
    );
    expect(scheduleToFrequency({ rep: true, weekly: true, evy: 2 })).toBe(
      'biweekly',
    );
    expect(scheduleToFrequency({ rep: true, weekly: false, evy: 1 })).toBe(
      'monthly',
    );
    expect(scheduleToFrequency({ rep: true, weekly: false, evy: 3 })).toBe(
      'quarterly',
    );
    expect(scheduleToFrequency({ rep: true, weekly: false, evy: 12 })).toBe(
      'annually',
    );
    expect(
      scheduleToFrequency({ rep: true, weekly: false, dts: [1, 15] }),
    ).toBe('semi_monthly');
    expect(scheduleToFrequency({ rep: false })).toBe('unknown');
  });

  it('merchantsMatch is substring-either-direction with a 3-char floor', () => {
    expect(merchantsMatch('WALMART', 'WAL-MART #2392')).toBe(true); // punctuation-insensitive
    expect(merchantsMatch('WALMART', 'WALMART SUPERCENTER 2392')).toBe(true);
    expect(merchantsMatch('WALMART SUPERCENTER', 'WALMART')).toBe(true);
    expect(merchantsMatch('AB', 'AB STORES')).toBe(false);
  });

  it('amountsAgree uses the matcher max($5, 5%) contract', () => {
    expect(amountsAgree(10000, 10499)).toBe(true);
    expect(amountsAgree(10000, 10501)).toBe(false);
    expect(amountsAgree(100000, 104900)).toBe(true); // 5% window
  });
});
