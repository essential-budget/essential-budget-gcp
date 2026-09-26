/**
 * Unit tests for PlaidService.syncTransactions retry behaviour.
 *
 * Plaid's `/transactions/sync` docs say that if a response contains
 * `error_code: TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, an
 * underlying mutation invalidated the in-progress page set, and the
 * caller must restart pagination from the cursor used for the first page
 * of that update. The service wraps the pagination loop in a bounded
 * retry so high-churn items recover automatically; this file pins the
 * retry behaviour without exercising real Plaid traffic.
 *
 * Reference: https://plaid.com/docs/api/products/transactions/#transactionssync
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';

// PlaidService's constructor reads env vars; values don't matter because
// the SDK is mocked out below.
process.env.PLAID_CLIENT_ID = process.env.PLAID_CLIENT_ID || 'test-client-id';
process.env.PLAID_SECRET = process.env.PLAID_SECRET || 'test-secret';
process.env.PLAID_ENV = process.env.PLAID_ENV || 'sandbox';

interface SyncCall {
  cursor?: string;
}

const transactionsSync = mock(
  (..._args: unknown[]): Promise<unknown> =>
    Promise.resolve({
      data: {
        added: [],
        modified: [],
        removed: [],
        next_cursor: '',
        has_more: false,
      },
    }),
);
const linkTokenCreate = mock(
  (..._args: unknown[]): Promise<unknown> =>
    Promise.resolve({
      data: {
        link_token: 'link-update-token',
        expiration: '2026-05-09T00:00:00Z',
      },
    }),
);

mock.module('plaid', () => ({
  PlaidApi: class {
    transactionsSync = transactionsSync;
    linkTokenCreate = linkTokenCreate;
  },
  PlaidEnvironments: {
    sandbox: 'sandbox',
    development: 'development',
    production: 'production',
  },
  Configuration: class {},
  Products: { Transactions: 'transactions' },
  CountryCode: { Us: 'US' },
  DepositoryAccountSubtype: { Checking: 'checking', Savings: 'savings' },
}));

const { PlaidService } = await import('../PlaidService');

/**
 * Build a Plaid-shaped axios error for a specific error_code.
 */
function plaidErrorWithCode(errorCode: string): Error {
  const err = new Error(`Plaid: ${errorCode}`) as Error & { response: unknown };
  err.response = {
    data: {
      error_code: errorCode,
      error_message: `Mock ${errorCode}`,
      error_type: 'API_ERROR',
    },
  };
  return err;
}

describe('PlaidService.syncTransactions — pagination-mutation retry', () => {
  beforeEach(() => {
    transactionsSync.mockReset();
  });

  it('retries from the original cursor on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION and succeeds', async () => {
    const seenCursors: Array<string | undefined> = [];
    let attempt = 0;

    transactionsSync.mockImplementation((arg: unknown) => {
      const call = arg as SyncCall;
      seenCursors.push(call.cursor);
      attempt += 1;
      if (attempt === 1) {
        // First attempt fails with the mutation error. The service must
        // discard whatever pages it accumulated and retry from the
        // ORIGINAL cursor (the cursor we passed in initially), not the
        // cursor mid-pagination.
        return Promise.reject(
          plaidErrorWithCode('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'),
        );
      }
      // Second attempt succeeds with no pages.
      return Promise.resolve({
        data: {
          added: [],
          modified: [],
          removed: [],
          next_cursor: 'final-cursor',
          has_more: false,
        },
      });
    });

    const service = new PlaidService();
    const result = await service.syncTransactions(
      'access-token',
      'starting-cursor',
    );

    expect(result.nextCursor).toBe('final-cursor');
    expect(transactionsSync).toHaveBeenCalledTimes(2);
    // Both attempts must have started from the same original cursor.
    expect(seenCursors[0]).toBe('starting-cursor');
    expect(seenCursors[1]).toBe('starting-cursor');
  });

  it('retries up to 3 times then surfaces a typed PlaidApiError', async () => {
    transactionsSync.mockImplementation(() =>
      Promise.reject(
        plaidErrorWithCode('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'),
      ),
    );

    const service = new PlaidService();
    let caught: unknown;
    try {
      await service.syncTransactions('access-token', 'cursor');
    } catch (err) {
      caught = err;
    }

    // Initial attempt + 3 retries = 4 total calls. The constant
    // MAX_PAGINATION_RETRIES = 3 means we try a 4th time before bailing.
    expect(transactionsSync).toHaveBeenCalledTimes(4);
    expect(caught).toBeDefined();
    const errAny = caught as { code?: string; name?: string };
    expect(errAny.code).toBe('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION');
    expect(errAny.name).toBe('PlaidApiError');
  });

  it('does NOT retry on other Plaid errors', async () => {
    // ITEM_LOGIN_REQUIRED has its own typed handler upstream; we just
    // confirm that a non-mutation Plaid error short-circuits without
    // re-running the loop.
    transactionsSync.mockImplementation(() =>
      Promise.reject(plaidErrorWithCode('ITEM_LOGIN_REQUIRED')),
    );

    const service = new PlaidService();
    let caught: unknown;
    try {
      await service.syncTransactions('access-token', 'cursor');
    } catch (err) {
      caught = err;
    }

    expect(transactionsSync).toHaveBeenCalledTimes(1);
    expect(caught).toBeDefined();
    expect((caught as { name?: string }).name).toBe(
      'PlaidItemLoginRequiredError',
    );
  });

  it('paginates through has_more without retry on a clean run', async () => {
    let call = 0;
    transactionsSync.mockImplementation(() => {
      call += 1;
      if (call === 1) {
        return Promise.resolve({
          data: {
            added: [
              {
                transaction_id: 'tx-1',
                account_id: 'acct-1',
                date: '2026-05-01',
                name: 'Coffee',
                merchant_name: null,
                amount: 5,
                iso_currency_code: 'USD',
                pending: false,
              },
            ],
            modified: [],
            removed: [],
            next_cursor: 'page-2-cursor',
            has_more: true,
          },
        });
      }
      return Promise.resolve({
        data: {
          added: [],
          modified: [],
          removed: [],
          next_cursor: 'final-cursor',
          has_more: false,
        },
      });
    });

    const service = new PlaidService();
    const result = await service.syncTransactions('access-token', 'cursor');

    expect(transactionsSync).toHaveBeenCalledTimes(2);
    expect(result.nextCursor).toBe('final-cursor');
    expect(result.added).toHaveLength(1);
  });
});

describe('PlaidService.syncTransactions: identity mapping (migration 156)', () => {
  beforeEach(() => {
    transactionsSync.mockReset();
  });

  const zelleTx = {
    transaction_id: 'tx-zelle',
    account_id: 'acct-1',
    date: '2026-08-14',
    name: 'Zelle payment to JOHN SMITH Conf# 88213',
    merchant_name: null,
    amount: 250,
    iso_currency_code: 'USD',
    pending: false,
    personal_finance_category: {
      primary: 'TRANSFER_OUT',
      detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
    },
    counterparties: [
      {
        name: 'Zelle',
        type: 'payment_app',
        website: 'zellepay.com',
        logo_url: 'https://plaid-counterparty-logos.plaid.com/zelle.png',
        entity_id: 'ent-123',
        confidence_level: 'VERY_HIGH',
      },
    ],
    payment_meta: {
      payee: 'JOHN SMITH',
      payer: null,
      reference_number: '88213',
      ppd_id: null,
      by_order_of: null,
      payment_method: null,
      payment_processor: null,
      reason: null,
    },
  };

  it('maps counterparties ({name, type} only), payee and payer on added AND modified', async () => {
    transactionsSync.mockImplementation(() =>
      Promise.resolve({
        data: {
          added: [zelleTx],
          modified: [
            {
              ...zelleTx,
              transaction_id: 'tx-income',
              amount: -40,
              counterparties: [],
              payment_meta: {
                ...zelleTx.payment_meta,
                payee: null,
                payer: 'JANE DOE',
              },
            },
          ],
          removed: [],
          next_cursor: 'c',
          has_more: false,
        },
      }),
    );

    const result = await new PlaidService().syncTransactions('token', null);

    // Logos, websites and entity ids are dropped on purpose.
    expect(result.added[0].counterparties).toEqual([
      { name: 'Zelle', type: 'payment_app' },
    ]);
    expect(result.added[0].paymentPayee).toBe('JOHN SMITH');
    expect(result.added[0].paymentPayer).toBeNull();
    expect(result.added[0].personalFinanceCategory?.primary).toBe(
      'TRANSFER_OUT',
    );
    expect(result.modified[0].counterparties).toEqual([]);
    expect(result.modified[0].paymentPayee).toBeNull();
    expect(result.modified[0].paymentPayer).toBe('JANE DOE');
  });

  it('defaults absent counterparties and payment_meta to the empty identity', async () => {
    transactionsSync.mockImplementation(() =>
      Promise.resolve({
        data: {
          added: [
            {
              transaction_id: 'tx-1',
              account_id: 'acct-1',
              date: '2026-05-01',
              name: 'Coffee',
              merchant_name: 'Blue Bottle',
              amount: 5,
              iso_currency_code: 'USD',
              pending: false,
            },
          ],
          modified: [],
          removed: [],
          next_cursor: 'c',
          has_more: false,
        },
      }),
    );

    const [tx] = (await new PlaidService().syncTransactions('token', null))
      .added;

    expect(tx.merchantName).toBe('Blue Bottle');
    expect(tx.counterparties).toEqual([]);
    expect(tx.paymentPayee).toBeNull();
    expect(tx.paymentPayer).toBeNull();
  });
});

describe('PlaidService.createUpdateLinkToken', () => {
  beforeEach(() => {
    linkTokenCreate.mockReset();
    linkTokenCreate.mockImplementation(() =>
      Promise.resolve({
        data: {
          link_token: 'link-update-token',
          expiration: '2026-05-09T00:00:00Z',
        },
      }),
    );
  });

  it('enables Account Select when sending account_filters in update mode', async () => {
    const service = new PlaidService();

    const result = await service.createUpdateLinkToken('access-token');

    expect(result).toEqual({
      linkToken: 'link-update-token',
      expiration: '2026-05-09T00:00:00Z',
    });
    expect(linkTokenCreate).toHaveBeenCalledTimes(1);

    const payload = linkTokenCreate.mock.calls[0][0] as {
      access_token?: string;
      update?: unknown;
      account_filters?: unknown;
      products?: unknown;
    };
    expect(payload.access_token).toBe('access-token');
    expect(payload.update).toEqual({ account_selection_enabled: true });
    expect(payload.account_filters).toEqual({
      depository: { account_subtypes: ['checking', 'savings'] },
    });
    expect('products' in payload).toBe(false);
  });
});
