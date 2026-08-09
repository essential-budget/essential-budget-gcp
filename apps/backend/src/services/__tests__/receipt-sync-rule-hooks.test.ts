/**
 * Unit tests for the attach/confirm rule-write hooks (receipt-based
 * budgeting v2, slice S3; decision E8). The hooks are swapped in via the
 * `receiptSyncRuleHookDeps` seam (the receiptQuotaContextDeps pattern): no
 * mock.module, no DB. Covers key derivation (byte-identical to the residue
 * grouping key), the routing/skip verdicts each hook writes, the silent
 * no-ops (no merchant, vanished schedule, no access), taxonomy grouping in
 * the skip-clear hook, and the non-fatal contract (a failing repository
 * logs, never throws). Route wiring is covered in
 * routes/__tests__/receipts-proposed-association-route.test.ts and
 * routes/__tests__/product-mappings-route.test.ts; real SQL is proven in
 * integration-tests/receipt-sync-rules-rls.test.ts.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  mock,
  spyOn,
} from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const {
  receiptSyncRuleHookDeps,
  recordMerchantRuleFromAttach,
  recordMerchantSkipFromItemize,
  clearProductSkipsForMappings,
} = await import('../receipt-sync-rule-hooks');

const SCOPE = { pgUserId: 'pg-user', budgetId: 'budget-1' };
const RECEIPT = 'receipt-1';
const SCHEDULE = 'schedule-1';

// Dispatching sql stub: receipts read -> merchantRows, schedule read -> flowRows.
const merchantRows = {
  value: [] as Array<{
    merchant_normalized: string | null;
    merchant_raw: string | null;
  }>,
};
const flowRows = { value: [] as Array<{ flow_id: string }> };

const stubSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  void values;
  const q = strings.join(' ');
  if (/FROM receipts r/.test(q)) return Promise.resolve(merchantRows.value);
  if (/FROM schedules s/.test(q)) return Promise.resolve(flowRows.value);
  return Promise.resolve([]);
}) as unknown as postgres.Sql;

const upsertUserRule = mock(async () => null);
const deleteProductSkips = mock(async () => 0);
const stubRepo = {
  upsertUserRule,
  deleteProductSkips,
} as unknown as ReturnType<
  typeof receiptSyncRuleHookDeps.createReceiptSyncRuleRepository
>;

// The established deps-seam discipline (receipt-quota-context.test.ts):
// originals captured at load, stubs installed per test in beforeEach, restored
// in afterEach - so the swap never lives across file boundaries even under
// bun's file preloading.
const originalDeps = { ...receiptSyncRuleHookDeps };
afterEach(() => {
  Object.assign(receiptSyncRuleHookDeps, originalDeps);
});

beforeEach(() => {
  receiptSyncRuleHookDeps.getSql = () => stubSql;
  receiptSyncRuleHookDeps.createReceiptSyncRuleRepository = () => stubRepo;
  upsertUserRule.mockClear();
  upsertUserRule.mockResolvedValue(null);
  deleteProductSkips.mockClear();
  deleteProductSkips.mockResolvedValue(0);
  merchantRows.value = [
    { merchant_normalized: 'test mart', merchant_raw: 'Test Mart #12' },
  ];
  flowRows.value = [{ flow_id: 'flow-1' }];
});

describe('recordMerchantRuleFromAttach', () => {
  it('writes a user ROUTING rule keyed like the residue grouping key', async () => {
    await recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE);
    expect(upsertUserRule).toHaveBeenCalledTimes(1);
    expect(upsertUserRule.mock.calls[0] as unknown[]).toEqual([
      'pg-user',
      'budget-1',
      { kind: 'M', key: 'test mart', flowId: 'flow-1' },
    ]);
  });

  it('falls back to the raw merchant when nothing normalized exists', async () => {
    merchantRows.value = [
      { merchant_normalized: null, merchant_raw: ' Test Mart #12 ' },
    ];
    await recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE);
    expect((upsertUserRule.mock.calls[0] as unknown[])[2]).toMatchObject({
      key: 'Test Mart #12',
    });
  });

  it('no-ops when the receipt has no merchant at all', async () => {
    merchantRows.value = [{ merchant_normalized: null, merchant_raw: '  ' }];
    await recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE);
    expect(upsertUserRule).not.toHaveBeenCalled();
  });

  it('no-ops when the receipt is not accessible', async () => {
    merchantRows.value = [];
    await recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE);
    expect(upsertUserRule).not.toHaveBeenCalled();
  });

  it('no-ops when the schedule vanished or is not in this budget', async () => {
    flowRows.value = [];
    await recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE);
    expect(upsertUserRule).not.toHaveBeenCalled();
  });

  it('is non-fatal: a failing rule write logs and resolves', async () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      upsertUserRule.mockRejectedValueOnce(new Error('db down'));
      await expect(
        recordMerchantRuleFromAttach(SCOPE, RECEIPT, SCHEDULE),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('recordMerchantSkipFromItemize', () => {
  it('writes a user SKIP verdict (flow null) for the merchant', async () => {
    await recordMerchantSkipFromItemize(SCOPE, RECEIPT);
    expect(upsertUserRule).toHaveBeenCalledTimes(1);
    expect(upsertUserRule.mock.calls[0] as unknown[]).toEqual([
      'pg-user',
      'budget-1',
      { kind: 'M', key: 'test mart', flowId: null },
    ]);
  });

  it('no-ops without a merchant key', async () => {
    merchantRows.value = [{ merchant_normalized: null, merchant_raw: null }];
    await recordMerchantSkipFromItemize(SCOPE, RECEIPT);
    expect(upsertUserRule).not.toHaveBeenCalled();
  });

  it('is non-fatal on a failing write', async () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      upsertUserRule.mockRejectedValueOnce(new Error('db down'));
      await expect(
        recordMerchantSkipFromItemize(SCOPE, RECEIPT),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('clearProductSkipsForMappings', () => {
  it('groups canonicals by taxonomy version, defaulting to the current one', async () => {
    await clearProductSkipsForMappings(SCOPE, [
      { prod: 'milk' }, // defaults to PRODUCT_TAXONOMY_VERSION (1)
      { prod: 'eggs', taxonomyVer: 1 },
      { prod: 'old-milk', taxonomyVer: 2 },
    ]);
    expect(deleteProductSkips).toHaveBeenCalledTimes(2);
    const calls = deleteProductSkips.mock.calls as unknown[][];
    expect(calls).toContainEqual(['pg-user', 'budget-1', ['milk', 'eggs'], 1]);
    expect(calls).toContainEqual(['pg-user', 'budget-1', ['old-milk'], 2]);
  });

  it('no-ops on an empty mapping set', async () => {
    await clearProductSkipsForMappings(SCOPE, []);
    expect(deleteProductSkips).not.toHaveBeenCalled();
  });

  it('is non-fatal on a failing delete', async () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      deleteProductSkips.mockRejectedValueOnce(new Error('db down'));
      await expect(
        clearProductSkipsForMappings(SCOPE, [{ prod: 'milk' }]),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
