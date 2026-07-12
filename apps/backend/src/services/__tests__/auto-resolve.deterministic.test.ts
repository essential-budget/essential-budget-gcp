/**
 * Unit Tests: auto-resolve.deterministic
 *
 * Test names mirror function names in implementation order (per plan §4.5).
 */

import { describe, it, expect } from 'bun:test';
import {
  withinDate,
  withinAmount,
  matchesBnk,
  computeAutoResolveMatches,
  parseAutoResolveCsvLine,
  parseAutoResolveCsvSection,
  type AutoResolveTransaction,
  type AutoResolveEvent,
  type AutoResolveAccount,
} from '../auto-resolve.deterministic';

// ============================================================================
// Fixtures
// ============================================================================

const NOW = new Date('2026-05-24T12:00:00Z');
const ACCT = 'acct-1';

function makeEvent(
  overrides: Partial<AutoResolveEvent> & { itemId: string },
): AutoResolveEvent {
  return {
    pos: 0,
    trk: false,
    amount: 10000,
    date: NOW,
    bnk: null,
    frequency: 'monthly',
    itemName: 'Test',
    ...overrides,
  };
}

function makeTx(
  overrides: Partial<AutoResolveTransaction> & { hash: string },
): AutoResolveTransaction {
  return {
    date: NOW,
    description: 'MERCHANT',
    amount: 10000,
    ...overrides,
  };
}

// ============================================================================
// withinDate
// ============================================================================

describe('withinDate', () => {
  it('exact date matches', () => {
    const tx = makeTx({ hash: 'h', date: NOW });
    const event = makeEvent({ itemId: 'e' });
    expect(withinDate(tx, event)).toBe(true);
  });
  it('monthly within ±5 days', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 4 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'monthly' });
    expect(withinDate(tx, event)).toBe(true);
  });
  it('monthly beyond ±5 days', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 6 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'monthly' });
    expect(withinDate(tx, event)).toBe(false);
  });
  it('weekly within ±2 days', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 2 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'weekly' });
    expect(withinDate(tx, event)).toBe(true);
  });
  it('weekly beyond ±2 days', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 3 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'weekly' });
    expect(withinDate(tx, event)).toBe(false);
  });
  it('daily within ±1 day', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 1 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'daily' });
    expect(withinDate(tx, event)).toBe(true);
  });
  it('daily beyond ±1 day', () => {
    const tx = makeTx({
      hash: 'h',
      date: new Date(NOW.getTime() + 2 * 86400000),
    });
    const event = makeEvent({ itemId: 'e', frequency: 'daily' });
    expect(withinDate(tx, event)).toBe(false);
  });

  // Time-component hardening (plan §4 items 2-3): CSV transaction dates
  // parse to midnight UTC, event dates and receipt dates carry other times.
  // Distances are calendar days, symmetric in direction.
  describe('with mixed time components', () => {
    it('tolerance boundary AFTER the event: midnight tx, noon event', () => {
      const event = makeEvent({
        itemId: 'e',
        frequency: 'monthly',
        date: new Date('2026-05-20T12:00:00Z'),
      });
      const atBoundary = makeTx({
        hash: 'h',
        date: new Date('2026-05-25T00:00:00Z'), // 5 calendar days after
      });
      const pastBoundary = makeTx({
        hash: 'h2',
        date: new Date('2026-05-26T00:00:00Z'), // 6 calendar days after
      });
      expect(withinDate(atBoundary, event)).toBe(true);
      expect(withinDate(pastBoundary, event)).toBe(false);
    });
    it('tolerance boundary BEFORE the event is symmetric (old impl rejected day 5)', () => {
      const event = makeEvent({
        itemId: 'e',
        frequency: 'monthly',
        date: new Date('2026-05-20T12:00:00Z'),
      });
      const atBoundary = makeTx({
        hash: 'h',
        date: new Date('2026-05-15T00:00:00Z'), // 5 calendar days before
      });
      const pastBoundary = makeTx({
        hash: 'h2',
        date: new Date('2026-05-14T00:00:00Z'), // 6 calendar days before
      });
      expect(withinDate(atBoundary, event)).toBe(true);
      expect(withinDate(pastBoundary, event)).toBe(false);
    });
    it('receipt-style intraday timestamps count as the same calendar day', () => {
      const event = makeEvent({
        itemId: 'e',
        frequency: 'weekly',
        date: new Date('2026-05-20T00:00:00Z'),
      });
      const tx = makeTx({
        hash: 'h',
        date: new Date('2026-05-22T18:43:09Z'), // 2 calendar days, 2.78 raw days
      });
      expect(withinDate(tx, event)).toBe(true);
    });
  });
});

// ============================================================================
// withinAmount
// ============================================================================

describe('withinAmount', () => {
  it('exact amount matches', () => {
    const tx = makeTx({ hash: 'h', amount: 10000 });
    const event = makeEvent({ itemId: 'e', amount: 10000 });
    expect(withinAmount(tx, event)).toBe(true);
  });
  it('within $5 flat tolerance (small amounts)', () => {
    const tx = makeTx({ hash: 'h', amount: 2000 });
    const event = makeEvent({ itemId: 'e', amount: 2400 });
    expect(withinAmount(tx, event)).toBe(true);
  });
  it('within 5% tolerance (large amounts)', () => {
    const tx = makeTx({ hash: 'h', amount: 10000 });
    const event = makeEvent({ itemId: 'e', amount: 10400 });
    expect(withinAmount(tx, event)).toBe(true);
  });
  it('outside both tolerances', () => {
    const tx = makeTx({ hash: 'h', amount: 10000 });
    const event = makeEvent({ itemId: 'e', amount: 12000 });
    expect(withinAmount(tx, event)).toBe(false);
  });
  // DELIBERATE: withinAmount compares absolute values. Bank CSVs sign
  // amounts by direction while the app stores transaction amounts unsigned
  // (sign is derived from the category type), so the matcher is sign-blind
  // by design. This test documents that contract — do not "fix" it.
  it('is sign-blind: negative tx amount matches positive event amount', () => {
    const tx = makeTx({ hash: 'h', amount: -10000 });
    const event = makeEvent({ itemId: 'e', amount: 10000 });
    expect(withinAmount(tx, event)).toBe(true);
  });
  it('is sign-blind: both negative matches', () => {
    const tx = makeTx({ hash: 'h', amount: -10200 });
    const event = makeEvent({ itemId: 'e', amount: -10000 });
    expect(withinAmount(tx, event)).toBe(true);
  });
});

// ============================================================================
// matchesBnk
// ============================================================================

describe('matchesBnk', () => {
  it('no bnk → matches anything', () => {
    const tx = makeTx({ hash: 'h', description: 'RANDOM' });
    const event = makeEvent({ itemId: 'e', bnk: null });
    expect(matchesBnk(tx, event)).toBe(true);
  });
  it('bnk substring match', () => {
    const tx = makeTx({ hash: 'h', description: 'ACME ELECTRIC COMPANY' });
    const event = makeEvent({ itemId: 'e', bnk: 'ACME ELECTRIC' });
    expect(matchesBnk(tx, event)).toBe(true);
  });
  it('bnk mismatch', () => {
    const tx = makeTx({ hash: 'h', description: 'SPOTIFY' });
    const event = makeEvent({ itemId: 'e', bnk: 'NETFLIX' });
    expect(matchesBnk(tx, event)).toBe(false);
  });
  it('short bnk (< 3 chars) defers to date/amount', () => {
    const tx = makeTx({ hash: 'h', description: 'ANYTHING' });
    const event = makeEvent({ itemId: 'e', bnk: 'AB' });
    expect(matchesBnk(tx, event)).toBe(true);
  });
});

// ============================================================================
// computeAutoResolveMatches
// ============================================================================

describe('computeAutoResolveMatches', () => {
  it('matches exact date/amount/bnk', () => {
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [
          makeTx({ hash: 'h1', amount: 10000, description: 'SPOTIFY' }),
        ],
        events: [makeEvent({ itemId: 'i1', amount: 10000, bnk: 'SPOTIFY' })],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
    expect(result[0].events).toHaveLength(1);
    expect(result[0].events[0].matches[0].hash).toBe('h1');
  });

  it('date within tolerance → match', () => {
    const eventDate = new Date('2026-05-20T12:00:00Z');
    const txDate = new Date('2026-05-23T12:00:00Z'); // 3 days off, within monthly ±5
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1', date: txDate, amount: 5000 })],
        events: [
          makeEvent({
            itemId: 'i1',
            date: eventDate,
            amount: 5000,
            frequency: 'monthly',
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
  });

  it('amount within max($5, 5%) → match', () => {
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1', amount: 10300 })],
        events: [makeEvent({ itemId: 'i1', amount: 10000 })],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
  });

  it('bnk mismatch → no match', () => {
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1', description: 'SPOTIFY' })],
        events: [makeEvent({ itemId: 'i1', bnk: 'NETFLIX' })],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(0);
  });

  it('two events compete for one transaction → oldest event wins', () => {
    const earlyDate = new Date('2026-05-15T12:00:00Z');
    const lateDate = new Date('2026-05-22T12:00:00Z');
    const txDate = new Date('2026-05-19T12:00:00Z');
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1', date: txDate, amount: 5000 })],
        events: [
          makeEvent({
            itemId: 'i-late',
            date: lateDate,
            amount: 5000,
            frequency: 'monthly',
          }),
          makeEvent({
            itemId: 'i-early',
            date: earlyDate,
            amount: 5000,
            frequency: 'monthly',
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
    expect(result[0].events[0].flowId).toBe('i-early');
  });

  it('two transactions compete for one event → closest date wins', () => {
    const eventDate = new Date('2026-05-20T12:00:00Z');
    const tx1 = makeTx({
      hash: 'h1',
      date: new Date('2026-05-21T12:00:00Z'),
      amount: 5000,
    }); // 1 day off
    const tx2 = makeTx({
      hash: 'h2',
      date: new Date('2026-05-24T12:00:00Z'),
      amount: 5000,
    }); // 4 days off
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [tx2, tx1],
        events: [
          makeEvent({
            itemId: 'i1',
            date: eventDate,
            amount: 5000,
            frequency: 'monthly',
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
    expect(result[0].events[0].matches[0].hash).toBe('h1');
  });

  it('duplicate hash → excluded from matching', () => {
    const existing = new Set(['h1']);
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1' }), makeTx({ hash: 'h2' })],
        events: [makeEvent({ itemId: 'i1' })],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: existing,
    });
    expect(result).toHaveLength(1);
    expect(result[0].events[0].matches[0].hash).toBe('h2');
  });

  it('tracking event with bnk → matches multiple transactions', () => {
    const periodStart = new Date('2026-05-01T00:00:00Z');
    const periodEnd = new Date('2026-05-31T23:59:59Z');
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [
          makeTx({
            hash: 'h1',
            description: 'WALMART',
            date: new Date('2026-05-05'),
            amount: 4000,
          }),
          makeTx({
            hash: 'h2',
            description: 'WALMART',
            date: new Date('2026-05-15'),
            amount: 6000,
          }),
          makeTx({
            hash: 'h3',
            description: 'SPOTIFY',
            date: new Date('2026-05-10'),
            amount: 1099,
          }),
        ],
        events: [
          makeEvent({
            itemId: 'i-trk',
            trk: true,
            bnk: 'WALMART',
            amount: 10000,
            date: new Date('2026-05-15'),
            periodStart,
            periodEnd,
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
    expect(result[0].events[0].matches).toHaveLength(2);
  });

  // Plan §4 item 2: periods arrive with noon timestamps while CSV
  // transactions parse to midnight UTC. Period membership is by calendar
  // day, so first- and last-day transactions are included.
  it('tracking period includes first-day transaction (midnight tx vs noon periodStart)', () => {
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [
          makeTx({
            hash: 'h-first',
            description: 'WALMART',
            date: new Date('2026-05-01T00:00:00Z'),
            amount: 4000,
          }),
          makeTx({
            hash: 'h-last',
            description: 'WALMART',
            date: new Date('2026-05-31T18:30:00Z'), // receipt-style real time
            amount: 2500,
          }),
          makeTx({
            hash: 'h-out',
            description: 'WALMART',
            date: new Date('2026-06-01T00:00:00Z'),
            amount: 3000,
          }),
        ],
        events: [
          makeEvent({
            itemId: 'i-trk',
            trk: true,
            bnk: 'WALMART',
            amount: 10000,
            date: new Date('2026-05-15T12:00:00Z'),
            periodStart: new Date('2026-05-01T12:00:00Z'),
            periodEnd: new Date('2026-05-31T12:00:00Z'),
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(1);
    const hashes = result[0].events[0].matches.map((m) => m.hash).sort();
    expect(hashes).toEqual(['h-first', 'h-last']);
  });

  it('tracking event with weak signal → matches none (conservative)', () => {
    const accounts: AutoResolveAccount[] = [
      {
        accountId: ACCT,
        accountName: 'Checking',
        transactions: [makeTx({ hash: 'h1', description: 'ANYTHING' })],
        events: [
          makeEvent({
            itemId: 'i-trk',
            trk: true,
            bnk: null,
            itemName: 'AB',
          }),
        ],
      },
    ];
    const result = computeAutoResolveMatches({
      accounts,
      existingHashes: new Set(),
    });
    expect(result).toHaveLength(0);
  });
});

// ============================================================================
// parseAutoResolveCsvLine / parseAutoResolveCsvSection
// ============================================================================

describe('parseAutoResolveCsvLine', () => {
  it('parses standard line', () => {
    const result = parseAutoResolveCsvLine(
      '2026-05-01,SPOTIFY,10.99,"a1b2c3d4e5f6a1b2"',
    );
    expect(result).not.toBeNull();
    expect(result!.hash).toBe('a1b2c3d4e5f6a1b2');
    expect(result!.description).toBe('SPOTIFY');
    expect(result!.amount).toBe(1099);
  });
  it('handles commas in description', () => {
    const result = parseAutoResolveCsvLine(
      '2026-05-01,ACME, INC. PAYMENT,10.00,"a1b2c3d4e5f6a1b2"',
    );
    expect(result).not.toBeNull();
    expect(result!.description).toBe('ACME, INC. PAYMENT');
    expect(result!.amount).toBe(1000);
  });
  // The frontend always quotes descriptions (`usePlannerMode.ts` emits
  // `Date,"Description",Amount,"hash"`); the quotes must not leak into the
  // description used for merchant matching.
  it('strips surrounding quotes from description (frontend always quotes)', () => {
    const result = parseAutoResolveCsvLine(
      '2026-05-01,"SPOTIFY",10.99,"a1b2c3d4e5f6a1b2"',
    );
    expect(result).not.toBeNull();
    expect(result!.description).toBe('SPOTIFY');
  });
  it('strips quotes around description containing commas', () => {
    const result = parseAutoResolveCsvLine(
      '2026-05-01,"ACME, INC. PAYMENT",10.00,"a1b2c3d4e5f6a1b2"',
    );
    expect(result).not.toBeNull();
    expect(result!.description).toBe('ACME, INC. PAYMENT');
  });
  it('parses negative amounts', () => {
    const result = parseAutoResolveCsvLine(
      '2026-05-01,"REFUND ACME",-10.99,"a1b2c3d4e5f6a1b2"',
    );
    expect(result).not.toBeNull();
    expect(result!.amount).toBe(-1099);
  });
  it('returns null for line without hash', () => {
    expect(parseAutoResolveCsvLine('2026-05-01,SPOTIFY,10.99')).toBeNull();
  });
  it('returns null for empty line', () => {
    expect(parseAutoResolveCsvLine('')).toBeNull();
  });
});

describe('parseAutoResolveCsvSection', () => {
  it('skips header and parses data lines', () => {
    const csv =
      'Date,Description,Amount,Hash\n2026-05-01,SPOTIFY,10.99,"abcdef1234567890"\n2026-05-02,NETFLIX,15.99,"1234567890abcdef"';
    const result = parseAutoResolveCsvSection(csv);
    expect(result).toHaveLength(2);
    expect(result[0].hash).toBe('abcdef1234567890');
    expect(result[1].hash).toBe('1234567890abcdef');
  });
  it('skips malformed data lines', () => {
    const csv = 'Header\nGARBAGE\n2026-05-01,OK,10.00,"aaaa111122223333"';
    const result = parseAutoResolveCsvSection(csv);
    expect(result).toHaveLength(1);
  });
});
