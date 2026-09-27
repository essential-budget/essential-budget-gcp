/**
 * Unit Tests: compare-budget.first-occurrences (R004)
 *
 * Describe blocks mirror function names (plan §4.5). The counting cases are
 * built so a plausible wrong implementation fails them: dedupe by `hash`
 * instead of Plaid transaction id, count only uncovered rows, key on the raw
 * description.
 */

import { describe, it, expect } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BudgetAnalysisResponseSchema,
  MAX_FIRST_OCCURRENCES,
} from '@my-eb-app/shared';
import {
  computeFirstOccurrences,
  identifyTransaction,
  findMatchText,
  isLoanPayment,
  isOwnAccountTransfer,
  isMerchantRefund,
  belongsToStream,
  matchesActiveStream,
  seenBeforeIdentityCapture,
  dedupeByPlaidTransactionId,
  type FirstOccurrenceInput,
} from '../compare-budget.first-occurrences';
import {
  computeCompareBudgetForPlaid,
  computeNewFlows,
  computeAmountChanges,
  computeInactive,
  findExistingFlowForTransaction,
  type CompareBudgetFlow,
  type PlaidAnalysisStream,
  type PlaidSyncStatus,
} from '../compare-budget.deterministic';
import type { PlaidAnalysisTransaction } from '../plaid-budget.helpers';

// ============================================================================
// Fixtures
// ============================================================================

const NOW = new Date('2026-09-20T12:00:00Z');
const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';

let txSeq = 0;
function makeTx(
  overrides: Partial<PlaidAnalysisTransaction> = {},
): PlaidAnalysisTransaction {
  txSeq += 1;
  return {
    budgetAccountId: ACCOUNT_A,
    accountName: 'Everyday Checking',
    plaidTransactionId: `tx-${txSeq}`,
    streamId: null,
    date: new Date('2026-09-01T00:00:00Z'),
    description: 'Google',
    amount: -1999,
    merchantName: 'Google',
    counterparties: [{ name: 'Google', type: 'merchant' }],
    paymentPayee: null,
    paymentPayer: null,
    categoryPrimary: 'GENERAL_SERVICES',
    identityCaptured: true,
    ...overrides,
  };
}

/** A Zelle payment to a person, as Plaid sends it (no merchant_name). */
function zelle(
  person: string | null,
  overrides: Partial<PlaidAnalysisTransaction> = {},
): PlaidAnalysisTransaction {
  return makeTx({
    description: `Zelle payment to ${person ?? 'someone'} Conf# ${88000 + txSeq}`,
    merchantName: null,
    counterparties: [{ name: 'Zelle', type: 'payment_app' }],
    paymentPayee: person,
    categoryPrimary: 'TRANSFER_OUT',
    amount: -50000,
    ...overrides,
  });
}

function makeFlow(
  overrides: Partial<CompareBudgetFlow> & { id: string; nm: string },
): CompareBudgetFlow {
  return {
    act: ACCOUNT_A,
    bnk: null,
    rng: null,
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
    plaidAccountId: 'plaid-account-a',
    budgetAccountId: ACCOUNT_A,
    accountName: 'Everyday Checking',
    merchantName: 'Netflix',
    description: 'Netflix',
    frequency: 'MONTHLY',
    averageAmount: -1599,
    lastAmount: -1599,
    firstDate: '2026-06-15',
    lastDate: '2026-09-15',
    predictedNextDate: '2026-10-15',
    categoryPrimary: 'ENTERTAINMENT',
    categoryDetailed: null,
    status: 'MATURE',
    lastFetchedAt: NOW,
    ...overrides,
  };
}

function run(
  transactions: PlaidAnalysisTransaction[],
  extra: Partial<Omit<FirstOccurrenceInput, 'transactions'>> = {},
) {
  return computeFirstOccurrences({
    transactions,
    flows: extra.flows ?? [],
    streams: extra.streams ?? [],
  });
}

const ids = (result: ReturnType<typeof run>) =>
  result.firstOccurrences.map((c) => c.txId);

// ============================================================================
// identifyTransaction: the key rules, in order
// ============================================================================

describe('identifyTransaction', () => {
  it('rule 1: a payment app with a payee keys on app and person', () => {
    const identity = identifyTransaction(zelle('JOHN SMITH'));
    expect(identity).toEqual({
      key: 'ZELLE|JOHN SMITH',
      displayName: 'JOHN SMITH',
      source: 'payment_person',
      viaPaymentApp: true,
    });
  });

  it('rule 1: incoming money keys on the payer, and a bank channel is not a payment app', () => {
    const identity = identifyTransaction(
      makeTx({
        amount: 120000,
        merchantName: null,
        counterparties: [{ name: 'Chase', type: 'financial_institution' }],
        paymentPayer: 'Jane Doe',
        paymentPayee: 'Ignored Payee',
      }),
    );
    expect(identity?.key).toBe('CHASE|JANE DOE');
    expect(identity?.viaPaymentApp).toBe(false);
  });

  it('rule 1: a payment app beats a bank listed first (Zelle via Chase)', () => {
    const tx = zelle('JOHN SMITH', {
      counterparties: [
        { name: 'Chase', type: 'financial_institution' },
        { name: 'Zelle', type: 'payment_app' },
      ],
    });
    expect(identifyTransaction(tx)).toMatchObject({
      key: 'ZELLE|JOHN SMITH',
      source: 'payment_person',
      viaPaymentApp: true,
    });
  });

  it('viaPaymentApp follows any payment_app counterparty, whichever rule keyed the row', () => {
    const venmo = makeTx({
      merchantName: 'Venmo',
      counterparties: [{ name: 'Venmo', type: 'payment_app' }],
    });
    expect(identifyTransaction(venmo)).toMatchObject({
      key: 'VENMO',
      source: 'merchant_name',
      viaPaymentApp: true,
    });
    expect(identifyTransaction(makeTx())?.viaPaymentApp).toBe(false);
  });

  it('rule 2: merchant_name when there is no person', () => {
    expect(identifyTransaction(makeTx())?.key).toBe('GOOGLE');
    expect(identifyTransaction(makeTx())?.source).toBe('merchant_name');
  });

  it('rule 3: the first merchant-like counterparty when merchant_name is missing', () => {
    const identity = identifyTransaction(
      makeTx({
        merchantName: null,
        counterparties: [
          { name: 'Plaid Checkout', type: 'payment_terminal' },
          { name: 'Other Store', type: 'merchant' },
        ],
      }),
    );
    expect(identity?.key).toBe('PLAID CHECKOUT');
    expect(identity?.source).toBe('merchant_counterparty');
  });

  it('rule 3: an income source counts only for income (review F-11)', () => {
    const payroll = {
      merchantName: null,
      counterparties: [{ name: 'Gusto', type: 'income_source' }],
    };
    expect(
      identifyTransaction(makeTx({ ...payroll, amount: 250000 })),
    ).toMatchObject({ key: 'GUSTO', source: 'income_source' });
    expect(identifyTransaction(makeTx({ ...payroll, amount: -2500 }))).toBe(
      null,
    );
  });

  it('rule 4: a payment app without a payee keys on the app alone (F1)', () => {
    expect(identifyTransaction(zelle(null))).toMatchObject({
      key: 'ZELLE',
      source: 'payment_app',
      viaPaymentApp: true,
    });
  });

  it('rule 5: nothing usable, or a name under the 3-character floor, gives no key', () => {
    expect(
      identifyTransaction(
        makeTx({ merchantName: '  ', counterparties: [], description: 'X' }),
      ),
    ).toBe(null);
    expect(
      identifyTransaction(
        makeTx({
          merchantName: 'AB',
          counterparties: [{ name: 'AB', type: 'merchant' }],
        }),
      ),
    ).toBe(null);
  });

  it('a row stored before migration 156 has no identity at all', () => {
    expect(identifyTransaction(makeTx({ identityCaptured: false }))).toBe(null);
  });

  it('never keys on the raw description', () => {
    // Same merchant, two different reference-numbered descriptions: one key.
    const a = makeTx({ description: 'GOOGLE *YouTube REF 1111' });
    const b = makeTx({ description: 'GOOGLE *YouTube REF 2222' });
    expect(identifyTransaction(a)?.key).toBe(identifyTransaction(b)?.key);
  });
});

// ============================================================================
// findMatchText
// ============================================================================

describe('findMatchText', () => {
  it('picks the person for a person payment (it is inside the description)', () => {
    const tx = zelle('JOHN SMITH');
    expect(findMatchText(tx, identifyTransaction(tx)!)).toBe('JOHN SMITH');
  });

  it('a person payment never falls back to the app or bank name', () => {
    // "Zelle" and "Chase" are both in the description; the person is not.
    const tx = zelle('John Smith', {
      description: 'ZELLE TO SMITH J REF 99 CHASE',
      counterparties: [
        { name: 'Chase', type: 'financial_institution' },
        { name: 'Zelle', type: 'payment_app' },
      ],
    });
    expect(findMatchText(tx, identifyTransaction(tx)!)).toBe(null);
  });

  it('falls back to a later component that the description does contain', () => {
    const tx = makeTx({
      merchantName: 'Store #123',
      description: 'Store',
      counterparties: [{ name: 'Store', type: 'merchant' }],
    });
    expect(findMatchText(tx, identifyTransaction(tx)!)).toBe('Store');
  });

  it('is null when no component appears in the description', () => {
    const tx = makeTx({ description: 'POS 4411 TERMINAL' });
    expect(findMatchText(tx, identifyTransaction(tx)!)).toBe(null);
  });
});

// ============================================================================
// Exclusion rules (review F-9)
// ============================================================================

describe('isLoanPayment', () => {
  it('flags LOAN_PAYMENTS only', () => {
    expect(isLoanPayment(makeTx({ categoryPrimary: 'LOAN_PAYMENTS' }))).toBe(
      true,
    );
    expect(isLoanPayment(makeTx())).toBe(false);
  });
});

describe('isOwnAccountTransfer', () => {
  it('a transfer keyed without a payment app is an own-account move', () => {
    const tx = makeTx({
      merchantName: 'Online Transfer to Savings',
      categoryPrimary: 'TRANSFER_OUT',
    });
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(true);
  });

  it('a transfer through a bank channel to a person is still excluded', () => {
    const tx = makeTx({
      merchantName: null,
      counterparties: [{ name: 'Chase', type: 'financial_institution' }],
      paymentPayee: 'Jane Doe',
      categoryPrimary: 'TRANSFER_IN',
    });
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(true);
  });

  it('a Zelle transfer to a person stays in', () => {
    const tx = zelle('JOHN SMITH');
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(false);
  });

  it('a Zelle transfer stays in when the bank counterparty is listed first', () => {
    const tx = zelle('JOHN SMITH', {
      counterparties: [
        { name: 'Chase', type: 'financial_institution' },
        { name: 'Zelle', type: 'payment_app' },
      ],
    });
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(false);
  });

  it('a Venmo transfer keyed by merchant_name with no payee stays in', () => {
    const tx = makeTx({
      merchantName: 'Venmo',
      description: 'VENMO PAYMENT 1044',
      counterparties: [{ name: 'Venmo', type: 'payment_app' }],
      categoryPrimary: 'TRANSFER_OUT',
    });
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(false);
  });

  it('a non-transfer category is never a transfer', () => {
    const tx = makeTx({ categoryPrimary: null });
    expect(isOwnAccountTransfer(tx, identifyTransaction(tx)!)).toBe(false);
  });
});

describe('isMerchantRefund', () => {
  it('money in keyed by a merchant name or merchant counterparty is a refund', () => {
    const byName = makeTx({ amount: 1999 });
    expect(isMerchantRefund(byName, identifyTransaction(byName)!)).toBe(true);
    const byCounterparty = makeTx({ amount: 1999, merchantName: null });
    expect(
      isMerchantRefund(byCounterparty, identifyTransaction(byCounterparty)!),
    ).toBe(true);
  });

  it('money in from an income source or a person is not', () => {
    const payroll = makeTx({
      amount: 250000,
      merchantName: null,
      counterparties: [{ name: 'Gusto', type: 'income_source' }],
    });
    expect(isMerchantRefund(payroll, identifyTransaction(payroll)!)).toBe(
      false,
    );
    const spend = makeTx();
    expect(isMerchantRefund(spend, identifyTransaction(spend)!)).toBe(false);
  });

  it('money in through a payment app keyed by merchant_name is not a refund', () => {
    const tx = makeTx({
      amount: 40000,
      merchantName: 'Venmo',
      description: 'VENMO CASHOUT 5521',
      counterparties: [{ name: 'Venmo', type: 'payment_app' }],
      categoryPrimary: 'TRANSFER_IN',
    });
    expect(isMerchantRefund(tx, identifyTransaction(tx)!)).toBe(false);
  });
});

// ============================================================================
// Coverage rules
// ============================================================================

describe('belongsToStream', () => {
  it('is true only when Plaid stamped a stream id', () => {
    expect(belongsToStream(makeTx({ streamId: 'stream-1' }))).toBe(true);
    expect(belongsToStream(makeTx())).toBe(false);
  });
});

describe('matchesActiveStream', () => {
  it('matches a stream in the same account whose merchant is the key', () => {
    const tx = makeTx();
    const stream = makeStream({ streamId: 's1', merchantName: 'google' });
    expect(matchesActiveStream(tx, identifyTransaction(tx)!, [stream])).toBe(
      true,
    );
  });

  it('matches a person payment by the person name, and falls back to the stream description', () => {
    const tx = zelle('JOHN SMITH');
    const stream = makeStream({
      streamId: 's1',
      merchantName: null,
      description: 'John Smith',
    });
    expect(matchesActiveStream(tx, identifyTransaction(tx)!, [stream])).toBe(
      true,
    );
  });

  it('ignores a stream in another account and a different merchant', () => {
    const tx = makeTx();
    const streams = [
      makeStream({
        streamId: 's1',
        merchantName: 'Google',
        budgetAccountId: ACCOUNT_B,
      }),
      makeStream({ streamId: 's2', merchantName: 'Netflix' }),
    ];
    expect(matchesActiveStream(tx, identifyTransaction(tx)!, streams)).toBe(
      false,
    );
  });
});

describe('seenBeforeIdentityCapture', () => {
  it('matches a normalized pre-migration description that contains the text', () => {
    expect(
      seenBeforeIdentityCapture('John Smith', [
        'ZELLE PAYMENT TO JOHN SMITH CONF# 1',
      ]),
    ).toBe(true);
    expect(seenBeforeIdentityCapture('John Smith', ['NETFLIX'])).toBe(false);
  });
});

describe('dedupeByPlaidTransactionId', () => {
  it('keeps one row per Plaid transaction id, first wins', () => {
    const a = makeTx({ plaidTransactionId: 'dup', description: 'first' });
    const b = makeTx({ plaidTransactionId: 'dup', description: 'second' });
    const c = makeTx({ plaidTransactionId: 'other' });
    expect(dedupeByPlaidTransactionId([a, b, c])).toEqual([a, c]);
  });
});

// ============================================================================
// computeFirstOccurrences: the counting rule end to end
// ============================================================================

describe('computeFirstOccurrences', () => {
  it('lists a single occurrence with no freq field', () => {
    const tx = makeTx({ plaidTransactionId: 'g1' });
    const result = run([tx]);
    expect(result.firstOccurrences).toEqual([
      {
        txId: 'g1',
        nm: 'Google',
        bnk: 'Google',
        act: 'Everyday Checking',
        cat: 'GENERAL_SERVICES',
        amt: 1999,
        typ: 'E',
        date: '2026-09-01',
        reason: 'Seen once in the last 90 days',
      },
    ]);
    expect(result.firstOccurrences[0]).not.toHaveProperty('freq');
    expect(result).not.toHaveProperty('firstOccurrencesTruncated');
  });

  it('a flow covering it by bnk or nm in the same account excludes it', () => {
    const tx = makeTx();
    expect(
      ids(
        run([tx], { flows: [makeFlow({ id: 'f', nm: 'x', bnk: 'google' })] }),
      ),
    ).toEqual([]);
    expect(
      ids(run([tx], { flows: [makeFlow({ id: 'f', nm: 'Google' })] })),
    ).toEqual([]);
  });

  it('the same bnk on a flow in another account does not cover it', () => {
    const tx = makeTx();
    const flows = [
      makeFlow({ id: 'f', nm: 'x', bnk: 'Google', act: ACCOUNT_B }),
    ];
    expect(ids(run([tx], { flows }))).toEqual([tx.plaidTransactionId]);
  });

  it('a tracking flow covers it too (tracking coverage unchanged)', () => {
    const flows = [makeFlow({ id: 'f', nm: 'Google', rng: true })];
    expect(ids(run([makeTx()], { flows }))).toEqual([]);
  });

  it('a transaction Plaid put in a stream is excluded', () => {
    expect(ids(run([makeTx({ streamId: 'stream-g' })]))).toEqual([]);
  });

  it('a key equal to an active stream merchant in the same account is excluded', () => {
    const streams = [makeStream({ streamId: 's', merchantName: 'Google' })];
    expect(ids(run([makeTx()], { streams }))).toEqual([]);
  });

  it('a repeated Plaid transaction id is one payment, so it still appears', () => {
    const a = makeTx({ plaidTransactionId: 'same' });
    const b = makeTx({ plaidTransactionId: 'same' });
    expect(ids(run([a, b]))).toEqual(['same']);
  });

  it('two purchases with the same hash inputs but different ids are two payments (review F-2)', () => {
    // Same date, amount and description, so the content hash is equal. A
    // build that dedupes by hash would count 1 and list it.
    const common = {
      date: new Date('2026-09-05T00:00:00Z'),
      amount: -899,
      description: 'Google',
    };
    const result = run([
      makeTx({ ...common, plaidTransactionId: 'p1' }),
      makeTx({ ...common, plaidTransactionId: 'p2' }),
    ]);
    expect(ids(result)).toEqual([]);
  });

  it('a covered payment in one account hides the same key in another (F2, review F-1)', () => {
    // Account A's payment is covered by a flow; B's is not. Counting only
    // uncovered rows would list B's as "seen once".
    const covered = makeTx({ budgetAccountId: ACCOUNT_A });
    const uncovered = makeTx({
      budgetAccountId: ACCOUNT_B,
      accountName: 'Credit Card',
    });
    const flows = [makeFlow({ id: 'f', nm: 'Google', act: ACCOUNT_A })];
    expect(ids(run([covered, uncovered], { flows }))).toEqual([]);
  });

  it('an excluded row still counts toward its key', () => {
    const refund = makeTx({ amount: 1999 });
    const purchase = makeTx({ amount: -1999 });
    expect(ids(run([refund]))).toEqual([]);
    expect(ids(run([refund, purchase]))).toEqual([]);
  });

  it('a keyless row is never a candidate', () => {
    const keyless = makeTx({
      merchantName: null,
      counterparties: [],
      description: 'CHECK 1042',
    });
    expect(ids(run([keyless]))).toEqual([]);
  });

  it('a pre-migration row is never a candidate itself', () => {
    expect(ids(run([makeTx({ identityCaptured: false })]))).toEqual([]);
  });

  it('a keyless pre-migration row whose description contains the match text hides it (F3)', () => {
    const before = makeTx({
      identityCaptured: false,
      merchantName: null,
      counterparties: [],
      description: 'Zelle payment to JOHN SMITH Conf# 70001',
    });
    const now = zelle('JOHN SMITH');
    expect(ids(run([before, now]))).toEqual([]);
    const unrelated = makeTx({
      identityCaptured: false,
      description: 'NETFLIX',
    });
    expect(ids(run([unrelated, now]))).toEqual([now.plaidTransactionId]);
  });

  it('a keyless post-migration row whose description contains the match text hides it', () => {
    const keyless = makeTx({
      merchantName: null,
      counterparties: [],
      description: 'GOOGLE *CLOUD 7781',
    });
    const now = makeTx();
    expect(ids(run([keyless, now]))).toEqual([]);
    // It still never becomes a candidate itself.
    expect(ids(run([keyless]))).toEqual([]);
  });

  it('a pre-migration Zelle to someone else does not hide a payee missing from the bank text', () => {
    const before = makeTx({
      identityCaptured: false,
      merchantName: null,
      counterparties: [],
      description: 'ZELLE TO DOE JANE REF 12',
    });
    const john = zelle('John Smith', {
      plaidTransactionId: 'z-john-short',
      description: 'ZELLE TO SMITH J REF 99',
    });
    const result = run([before, john]);
    expect(ids(result)).toEqual(['z-john-short']);
    expect(result.firstOccurrences[0]).not.toHaveProperty('bnk');
  });

  it('Venmo keyed by merchant_name: the transfer out and the money in are both listed', () => {
    const venmo = {
      merchantName: 'Venmo',
      counterparties: [{ name: 'Venmo', type: 'payment_app' }],
    };
    const out = makeTx({
      ...venmo,
      plaidTransactionId: 'v-out',
      description: 'VENMO PAYMENT 1044',
      categoryPrimary: 'TRANSFER_OUT',
    });
    const incoming = makeTx({
      ...venmo,
      plaidTransactionId: 'v-in',
      amount: 40000,
      description: 'VENMO CASHOUT 5521',
      categoryPrimary: 'TRANSFER_IN',
    });
    expect(ids(run([out]))).toEqual(['v-out']);
    expect(ids(run([incoming]))).toEqual(['v-in']);
  });

  it('a pre-migration row hides a candidate with no match text by its name', () => {
    const before = makeTx({ identityCaptured: false, description: 'Google' });
    const now = makeTx({ description: 'POS 4411 TERMINAL' });
    expect(ids(run([before, now]))).toEqual([]);
  });

  it('Zelle: a payee appears, a second payee does not hide it, no payee groups under ZELLE', () => {
    const john = zelle('JOHN SMITH', { plaidTransactionId: 'z-john' });
    const jane = zelle('JANE DOE', { plaidTransactionId: 'z-jane' });
    const anon1 = zelle(null, { plaidTransactionId: 'z-anon-1' });
    const result = run([john, jane]);
    expect(ids(result).sort()).toEqual(['z-jane', 'z-john']);
    const johnRow = result.firstOccurrences.find((c) => c.txId === 'z-john');
    expect(johnRow).toMatchObject({ nm: 'JOHN SMITH', bnk: 'JOHN SMITH' });

    expect(ids(run([anon1]))).toEqual(['z-anon-1']);
    expect(ids(run([anon1, zelle(null)]))).toEqual([]);
    // An anonymous Zelle does not hide a named one, or vice versa.
    expect(ids(run([john, anon1])).sort()).toEqual(['z-anon-1', 'z-john']);
  });

  it('two reference-numbered descriptions with merchant_name Google are one key, count 2', () => {
    const a = makeTx({ description: 'GOOGLE *YouTube REF 1111' });
    const b = makeTx({ description: 'GOOGLE *YouTube REF 2222' });
    expect(ids(run([a, b]))).toEqual([]);
    const single = run([a]);
    expect(single.firstOccurrences).toHaveLength(1);
    expect(single.firstOccurrences[0].nm).toBe('Google');
  });

  it('amt is absolute and typ follows the sign', () => {
    const income = makeTx({
      amount: 250000,
      merchantName: null,
      counterparties: [{ name: 'Gusto Payroll', type: 'income_source' }],
      description: 'GUSTO PAYROLL',
      categoryPrimary: 'INCOME',
    });
    const [row] = run([income]).firstOccurrences;
    expect(row).toMatchObject({
      amt: 250000,
      typ: 'I',
      cat: 'Income',
      bnk: 'Gusto Payroll',
    });
    const [spend] = run([makeTx({ amount: -4250 })]).firstOccurrences;
    expect(spend).toMatchObject({ amt: 4250, typ: 'E' });
  });

  it('omits bnk when no identity component is in the description, and cat when Plaid has none', () => {
    const [row] = run([
      makeTx({ description: 'POS 4411 TERMINAL', categoryPrimary: null }),
    ]).firstOccurrences;
    expect(row).not.toHaveProperty('bnk');
    expect(row).not.toHaveProperty('cat');
  });

  it('a zero-amount row is never listed', () => {
    expect(ids(run([makeTx({ amount: 0 })]))).toEqual([]);
  });

  it('exclusions: loan payments, own-account transfers and refunds stay out; Zelle transfers stay in', () => {
    const loan = makeTx({
      merchantName: 'Navient',
      description: 'Navient',
      categoryPrimary: 'LOAN_PAYMENTS',
    });
    const ownTransfer = makeTx({
      merchantName: 'Transfer to Savings',
      description: 'Transfer to Savings',
      categoryPrimary: 'TRANSFER_OUT',
    });
    const refund = makeTx({
      merchantName: 'Target',
      description: 'Target',
      amount: 2599,
    });
    const zelleTransfer = zelle('JOHN SMITH', { plaidTransactionId: 'z' });
    expect(ids(run([loan, ownTransfer, refund, zelleTransfer]))).toEqual(['z']);
  });

  it('lists newest first, capped at the maximum with the truncation flag', () => {
    const rows = Array.from({ length: MAX_FIRST_OCCURRENCES + 5 }, (_, i) =>
      makeTx({
        plaidTransactionId: `m-${String(i).padStart(3, '0')}`,
        merchantName: `Merchant ${i}`,
        description: `Merchant ${i}`,
        counterparties: [],
        date: new Date(Date.UTC(2026, 6, 1) + i * 12 * 60 * 60 * 1000),
      }),
    );
    const result = run(rows);
    expect(result.firstOccurrences).toHaveLength(MAX_FIRST_OCCURRENCES);
    expect(result.firstOccurrencesTruncated).toBe(true);
    // The newest (highest index) first; the oldest are the ones dropped.
    expect(result.firstOccurrences[0].txId).toBe(
      `m-${MAX_FIRST_OCCURRENCES + 4}`,
    );
    const dates = result.firstOccurrences.map((c) => c.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(ids(result)).not.toContain('m-000');
  });

  it('breaks a date tie by transaction id so the order is stable', () => {
    const date = new Date('2026-09-02T00:00:00Z');
    const b = makeTx({
      plaidTransactionId: 'b',
      merchantName: 'Bravo Co',
      date,
    });
    const a = makeTx({
      plaidTransactionId: 'a',
      merchantName: 'Alpha Co',
      date,
    });
    const c = makeTx({
      plaidTransactionId: 'c',
      merchantName: 'Charlie Co',
      date,
    });
    expect(ids(run([b, c, a]))).toEqual(['a', 'b', 'c']);
  });

  it('a flow saved from the prefill covers the same payment next time (review F-5)', () => {
    for (const tx of [makeTx({ description: 'Google' }), zelle('JOHN SMITH')]) {
      const [candidate] = run([tx]).firstOccurrences;
      expect(candidate).toBeDefined();
      const saved = makeFlow({
        id: 'saved',
        nm: candidate.nm,
        bnk: candidate.bnk,
        act: tx.budgetAccountId,
      });
      expect(findExistingFlowForTransaction(tx, [saved])).not.toBe(null);
      expect(ids(run([tx], { flows: [saved] }))).toEqual([]);
    }
  });
});

// ============================================================================
// computeCompareBudgetForPlaid: first occurrences alongside the other lists
// ============================================================================

const HEALTHY_SYNC: PlaidSyncStatus = {
  recurringSyncSucceededForAllItems: true,
  transactionSyncSucceededForAllItems: true,
  oldestTransactionDate: new Date('2026-06-01T00:00:00Z'),
  newestTransactionDate: new Date('2026-09-15T00:00:00Z'),
};

/**
 * The main fixture: a budget with a Netflix flow and a stale gym flow, a
 * Spotify stream the budget does not have yet, and four once-seen payments
 * (a Google purchase, a Zelle to a person, a payroll deposit from a new
 * employer, a card-account purchase) plus the noise the rules must drop.
 */
function mainFixture() {
  const netflix = makeStream({ streamId: 'stream-netflix' });
  const spotify = makeStream({
    streamId: 'stream-spotify',
    merchantName: 'Spotify',
    description: 'Spotify',
    lastAmount: -1199,
    averageAmount: -1199,
  });
  const flows = [
    makeFlow({
      id: '33333333-3333-4333-8333-333333333333',
      nm: 'Netflix',
      bnk: 'Netflix',
      plaidStreamId: 'stream-netflix',
      amt: 1599,
    }),
    makeFlow({
      id: '44444444-4444-4444-8444-444444444444',
      nm: 'Pluto Gym',
      bnk: 'PLUTO GYM',
      amt: 4500,
    }),
  ];
  const transactions: PlaidAnalysisTransaction[] = [
    makeTx({
      plaidTransactionId: 'fx-netflix-1',
      streamId: 'stream-netflix',
      merchantName: 'Netflix',
      description: 'Netflix',
      amount: -1599,
      date: new Date('2026-09-15T00:00:00Z'),
    }),
    makeTx({
      plaidTransactionId: 'fx-google',
      merchantName: 'Google',
      description: 'Google',
      amount: -1999,
      date: new Date('2026-09-12T00:00:00Z'),
    }),
    zelle('JOHN SMITH', {
      plaidTransactionId: 'fx-zelle-john',
      description: 'Zelle payment to JOHN SMITH Conf# 88213',
      amount: -120000,
      date: new Date('2026-09-10T00:00:00Z'),
    }),
    makeTx({
      plaidTransactionId: 'fx-payroll',
      merchantName: null,
      counterparties: [{ name: 'Acme Payroll', type: 'income_source' }],
      description: 'ACME PAYROLL DIR DEP',
      categoryPrimary: 'INCOME',
      amount: 325000,
      date: new Date('2026-09-05T00:00:00Z'),
    }),
    makeTx({
      plaidTransactionId: 'fx-card-dentist',
      budgetAccountId: ACCOUNT_B,
      accountName: 'Credit Card',
      merchantName: 'Bright Smiles Dental',
      counterparties: [{ name: 'Bright Smiles Dental', type: 'merchant' }],
      description: 'Bright Smiles Dental',
      categoryPrimary: 'MEDICAL',
      amount: -18500,
      date: new Date('2026-08-28T00:00:00Z'),
    }),
    // Noise: a card payoff, and a grocery store seen twice.
    makeTx({
      plaidTransactionId: 'fx-card-payoff',
      merchantName: 'Chase Card Payment',
      description: 'Chase Card Payment',
      categoryPrimary: 'LOAN_PAYMENTS',
      amount: -90000,
      date: new Date('2026-09-02T00:00:00Z'),
    }),
    makeTx({
      plaidTransactionId: 'fx-grocer-1',
      merchantName: 'Kroger',
      description: 'Kroger',
      amount: -8400,
      date: new Date('2026-09-03T00:00:00Z'),
    }),
    makeTx({
      plaidTransactionId: 'fx-grocer-2',
      merchantName: 'Kroger',
      description: 'Kroger',
      budgetAccountId: ACCOUNT_B,
      accountName: 'Credit Card',
      amount: -6100,
      date: new Date('2026-09-09T00:00:00Z'),
    }),
  ];
  return {
    budgetFlows: flows,
    streams: [netflix, spotify],
    recentTransactions: transactions,
    accountMap: new Map(),
    syncStatus: HEALTHY_SYNC,
  };
}

const FIXTURE_PATH = join(
  import.meta.dir,
  '../../../../../packages/shared/src/__fixtures__/compare-budget-first-occurrences.response.json',
);

describe('computeCompareBudgetForPlaid (first occurrences)', () => {
  it('adds first occurrences and the fourth summary count without changing the other lists', () => {
    const input = mainFixture();
    const result = computeCompareBudgetForPlaid(input, NOW);

    expect(result.newFlows).toEqual(
      computeNewFlows(input.streams, input.budgetFlows),
    );
    expect(result.updates).toEqual(
      computeAmountChanges(
        input.budgetFlows,
        input.streams,
        input.recentTransactions,
        NOW,
      ),
    );
    expect(result.removals).toEqual(
      computeInactive(
        input.budgetFlows,
        input.streams,
        input.recentTransactions,
        input.syncStatus,
        NOW,
      ),
    );
    expect(result.newFlows.map((f) => f.nm)).toEqual(['Spotify']);
    expect(result.removals).toHaveLength(1);
    expect(result.firstOccurrences?.map((c) => c.txId)).toEqual([
      'fx-google',
      'fx-zelle-john',
      'fx-payroll',
      'fx-card-dentist',
    ]);
    expect(result.summary).toBe(
      'Found 1 new charge, 1 inactive flow, and 4 payments seen once.',
    );
  });

  it('matches the shared response fixture the mobile list renders (review F-12)', () => {
    // The fixture is this compute's real output for mainFixture(), so the
    // mobile tests render what the backend actually sends. Regenerate with
    // UPDATE_FIXTURES=1 after an intended change to the output.
    const result = computeCompareBudgetForPlaid(mainFixture(), NOW);
    const parsed = BudgetAnalysisResponseSchema.parse(result);
    expect(parsed).toEqual(result);
    if (process.env.UPDATE_FIXTURES === '1') {
      writeFileSync(FIXTURE_PATH, `${JSON.stringify(result, null, 2)}\n`);
    }
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
    expect(fixture).toEqual(JSON.parse(JSON.stringify(result)));
  });
});
