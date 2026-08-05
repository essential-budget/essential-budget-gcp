import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

/**
 * The teardown deletes a local plaid_items row only after Plaid confirms
 * /item/remove (or reports the Item already gone). When Plaid does not
 * confirm and the caller asked for retention, which every caller now does
 * (cancellation, account deletion, and the reaper, D-013), the row and its
 * encrypted access token survive: the token is the only way to end Plaid's
 * per-Item billing, so deleting it during an outage would strand a billable
 * Item forever. The nightly reaper retries kept rows.
 */

let items: Array<{ id: string; institution_name: string | null }> = [];
const removeItem = mock(async (_token: string) => undefined);
const getAccessToken = mock(
  async (_pgUserId: string, _itemId: string): Promise<string | null> =>
    'token-1',
);
const deleteItem = mock(async (_pgUserId: string, _itemId: string) => true);
const txCalls: string[] = [];

// The transaction callback uses its client both as a tagged template (the
// accounts UPDATE) and as the repository's client.
const txClient = (strings: TemplateStringsArray, ...values: unknown[]) => {
  txCalls.push(strings.join('?').replace(/\s+/g, ' ').trim());
  void values;
  return Promise.resolve([]);
};

mock.module('../../db/config', () => ({
  // sql is included so this registration never narrows the module surface
  // for later test files (mock.module is process-global).
  sql: (strings: TemplateStringsArray, ..._values: unknown[]) => {
    void strings;
    return Promise.resolve([]);
  },
  transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(txClient),
}));
mock.module('../../repositories/plaid.repository', () => ({
  createPlaidRepository: () => ({
    getItemsByUserId: async () => items,
    getAccessToken,
    deleteItem,
  }),
}));
mock.module('../PlaidService', () => ({
  PlaidService: class {
    removeItem = removeItem;
  },
}));
mock.module('../PlaidRateLimiter', () => ({
  getPlaidRateLimiter: () => ({}),
}));

const { removePlaidConnectionsForUser } = await import(
  '../plaid-teardown.service'
);

beforeEach(() => {
  items = [{ id: 'item-1', institution_name: 'First Bank' }];
  txCalls.length = 0;
  removeItem.mockClear();
  removeItem.mockImplementation(async () => undefined);
  getAccessToken.mockClear();
  getAccessToken.mockImplementation(async () => 'token-1');
  deleteItem.mockClear();
});

afterEach(() => {
  mock.restore();
});

describe('removePlaidConnectionsForUser', () => {
  it('deletes the local row once Plaid confirms removal', async () => {
    const result = await removePlaidConnectionsForUser('user-1', {
      keepOnRemoteFailure: true,
    });

    expect(result).toEqual({ removed: 1, retained: 0, failures: [] });
    expect(removeItem).toHaveBeenCalledWith('token-1');
    expect(deleteItem).toHaveBeenCalledWith('user-1', 'item-1');
    expect(txCalls.some((q) => q.includes('SET plaid_account_id = NULL'))).toBe(
      true,
    );
  });

  it('keeps the row and its token when Plaid does not confirm (D-013)', async () => {
    removeItem.mockImplementation(async () => {
      throw new Error('Plaid unavailable');
    });

    const result = await removePlaidConnectionsForUser('user-1', {
      keepOnRemoteFailure: true,
    });

    // Nothing local is touched: the next reaper run retries with the same
    // token. Deleting here would leave the Item billing at Plaid with no
    // way left to reach it.
    expect(result.removed).toBe(0);
    expect(result.retained).toBe(1);
    expect(result.failures).toEqual([
      'item item-1 (First Bank): Plaid unavailable',
    ]);
    expect(deleteItem).not.toHaveBeenCalled();
    expect(txCalls).toEqual([]);
  });

  it('treats an already-removed Item as confirmed', async () => {
    removeItem.mockImplementation(async () => {
      throw Object.assign(new Error('gone'), { code: 'ITEM_NOT_FOUND' });
    });

    const result = await removePlaidConnectionsForUser('user-1', {
      keepOnRemoteFailure: true,
    });

    expect(result).toEqual({ removed: 1, retained: 0, failures: [] });
    expect(deleteItem).toHaveBeenCalledWith('user-1', 'item-1');
  });

  it('treats a row without a usable token as removable', async () => {
    getAccessToken.mockImplementation(async () => null);

    const result = await removePlaidConnectionsForUser('user-1', {
      keepOnRemoteFailure: true,
    });

    // No token means no way to reach Plaid, so keeping the row achieves
    // nothing.
    expect(result).toEqual({ removed: 1, retained: 0, failures: [] });
    expect(removeItem).not.toHaveBeenCalled();
    expect(deleteItem).toHaveBeenCalledWith('user-1', 'item-1');
  });
});
