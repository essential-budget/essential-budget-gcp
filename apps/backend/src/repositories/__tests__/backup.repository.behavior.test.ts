/**
 * Backup export/import wire format (Item -> Flow rename, slice 5.1 / locked
 * decision L7): EXPORT emits the `flows` array key; IMPORT accepts BOTH the
 * new `flows` key and the legacy `items` key (old exported files and the
 * AI-creation protocol outlive the rename) and reports `flowCount`.
 *
 * Drives the real repository over a dispatching `sql` stub (a
 * `transactionClient` binds `this.sqlClient`, so executeInTransaction joins
 * it) with the child repositories stubbed capture-then-delegate via
 * mock.module. Full SQL semantics live in integration-tests/backup-restore.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAT = '44444444-4444-4444-8444-444444444444';
const FLOW = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-07-01T12:00:00.000Z');

// ---- child repositories, capture-then-delegate (bun mock.module is
// process-global; later files must get the real factories back) ----
const realRepos = await import('../index');
const realBarrel = { ...realRepos };
let repoMockActive = true;
afterAll(() => {
  repoMockActive = false;
});

const budgetRepo = {
  create: mock(async () => ({ id: BUDGET, nm: 'Restored', cur: 'USD' })),
};
const accountRepo = {
  create: mock(async () => ({ id: ACC, nm: 'Checking' })),
};
const categoryRepo = {
  create: mock(async () => ({ id: CAT, nm: 'Salary' })),
  update: mock(async () => undefined),
};
const flowRepo = {
  create: mock(async () => ({ id: FLOW, nm: 'Paycheck' })),
};

const delegate = <T>(stub: T, real: (...a: never[]) => unknown) =>
  ((...args: never[]) => (repoMockActive ? stub : real(...args))) as never;

mock.module('../index', () => ({
  ...realBarrel,
  createBudgetRepository: delegate(
    budgetRepo,
    realRepos.createBudgetRepository,
  ),
  createAccountRepository: delegate(
    accountRepo,
    realRepos.createAccountRepository,
  ),
  createCategoryRepository: delegate(
    categoryRepo,
    realRepos.createCategoryRepository,
  ),
  createFlowRepository: delegate(flowRepo, realRepos.createFlowRepository),
}));

const { createBackupRepository } = await import('../backup.repository');

// ---- dispatching sql stub for exportBudget's reads ----
const FLOW2 = '55555555-5555-4555-8555-555555555555';
const RECEIPT = '66666666-6666-4666-8666-666666666666';

/** One completed receipt with two lines: one carrying a printed product code
 * (migration 132), one printing none. Only returned when `withReceipt` is set,
 * so every other test keeps its receipt-less export shape. */
const receiptRow = {
  id: RECEIPT,
  parse_status: 'C',
  merchant_raw: 'Walmart',
  merchant_normalized: 'WALMART',
  store_address_raw: null,
  store_city: null,
  store_state: null,
  store_postal: null,
  store_country: 'US',
  receipt_date: new Date('2026-08-09T12:00:00.000Z'),
  subtotal_amount: 482,
  tax_amount: 0,
  tip_amount: null,
  total_amount: 482,
  currency: 'USD',
  image_path: null,
  thumbnail_path: null,
  image_phash: null,
  image_sha256: null,
  parse_model: 'gemini-3.5-flash-lite',
  parse_confidence: 0.96,
  user_corrected: false,
  fingerprint: 'fp-1',
};
const receiptLineRows = [
  {
    receipt_id: RECEIPT,
    line_no: 1,
    raw_text: 'SBR 8OZ PN 040822346130',
    upc: '040822346130',
    name_normalized: 'Sabra Roasted Pine Nut Hummus',
    brand: 'Sabra',
    product_canonical: 'hummus',
    quantity: 1,
    unit: 'ea',
    unit_price: 348,
    total_price: 348,
    is_discount: false,
    category_hint: 'Groceries',
    is_taxable: false,
    is_tax_deductible: false,
    taxonomy_version: 1,
  },
  {
    receipt_id: RECEIPT,
    line_no: 2,
    raw_text: 'DELI COUNTER',
    upc: null,
    name_normalized: null,
    brand: null,
    product_canonical: null,
    quantity: null,
    unit: null,
    unit_price: null,
    total_price: 134,
    is_discount: false,
    category_hint: null,
    is_taxable: null,
    is_tax_deductible: false,
    taxonomy_version: 1,
  },
];

function stubSql(
  opts: {
    secondFlow?: boolean;
    receiptsFirst?: boolean;
    withReceipt?: boolean;
  } = {},
) {
  const fn = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const q = strings.join(' ');
    if (/SELECT \* FROM receipt_line_items/.test(q))
      return Promise.resolve(opts.withReceipt ? receiptLineRows : []);
    if (/SELECT \* FROM receipts/.test(q))
      return Promise.resolve(opts.withReceipt ? [receiptRow] : []);
    if (/FROM budgets b/.test(q))
      return Promise.resolve([
        {
          id: BUDGET,
          name: 'My Budget',
          currency: 'USD',
          receipts_first: opts.receiptsFirst ?? false,
        },
      ]);
    if (/SELECT \* FROM accounts/.test(q))
      return Promise.resolve([
        {
          id: ACC,
          name: 'Checking',
          description: null,
          balance: 100000,
          icon_name: 'Wallet',
          type: 1,
        },
      ]);
    if (/SELECT \* FROM categories/.test(q))
      return Promise.resolve([
        {
          id: CAT,
          name: 'Salary',
          type: 'I',
          icon_name: 'Cash',
          description: null,
          parent_id: null,
        },
      ]);
    if (/SELECT \* FROM flows/.test(q)) {
      const base = {
        budget_id: BUDGET,
        account_id: ACC,
        category_id: CAT,
        transfer_to_account_id: null,
        description: null,
        bank_description: null,
        plaid_stream_id: null,
        track_actuals: false,
        auto_pay: false,
        sort_order: 100,
        created_at: NOW,
        updated_at: NOW,
      };
      return Promise.resolve([
        { id: FLOW, name: 'Paycheck', ...base },
        ...(opts.secondFlow ? [{ id: FLOW2, name: 'Rent', ...base }] : []),
      ]);
    }
    if (/FROM schedule_monthly_dates smd/.test(q))
      return Promise.resolve([
        { schedule_id: 'sch-1', day_of_month: 1 },
        { schedule_id: 'sch-1', day_of_month: 15 },
      ]);
    if (/FROM schedule_weekdays sw/.test(q)) return Promise.resolve([]);
    if (/FROM schedules s/.test(q))
      return Promise.resolve([
        {
          id: 'sch-1',
          flow_id: FLOW,
          amount: 250000,
          is_repeating: true,
          is_weekly: false,
          interval_every: 1,
          start_date: NOW,
          end_date: null,
          has_end: false,
          one_time_date: null,
        },
      ]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(
  opts: {
    secondFlow?: boolean;
    receiptsFirst?: boolean;
    withReceipt?: boolean;
  } = {},
) {
  return createBackupRepository({ transactionClient: stubSql(opts) });
}

const legacyBackup = () => ({
  backupDate: '2026-07-01',
  backupType: 'complete' as const,
  budget: { nm: 'My Budget', cur: 'USD' },
  accounts: [
    { nm: 'Checking', des: '', bal: 100000, icn: 'Wallet', typ: 'checking' },
  ],
  categories: [{ typ: 'I', nm: 'Salary', icn: 'Cash' }],
  items: [
    {
      nm: 'Paycheck',
      act: 'Checking',
      cat: 'Salary',
      sch: [
        {
          amt: 250000,
          rep: true,
          weekly: false,
          dts: [1, 15],
          beg: '2026-01-01',
        },
      ],
    },
  ],
});

beforeEach(() => {
  budgetRepo.create.mockClear();
  accountRepo.create.mockClear();
  categoryRepo.create.mockClear();
  flowRepo.create.mockClear();
});

describe('BackupRepository.exportBudget (slice 5.1 wire format)', () => {
  it('emits the flows array key (no legacy items key) with name-based references', async () => {
    const backup = await makeRepo().exportBudget(USER, BUDGET);
    expect(backup).not.toBeNull();
    expect(backup!.flows).toHaveLength(1);
    expect(backup).not.toHaveProperty('items');
    expect(backup!.flows[0]).toMatchObject({
      nm: 'Paycheck',
      act: 'Checking',
      cat: 'Salary',
    });
    expect(backup!.flows[0].sch).toHaveLength(1);
  });

  it('never exports account balances (D-001: backups must not leak them)', async () => {
    const backup = await makeRepo().exportBudget(USER, BUDGET);
    expect(backup!.accounts[0]).not.toHaveProperty('bal');
    expect(backup!.backupType).toBe('complete');
  });

  it('filters to the selected flows and marks the export partial (D-001)', async () => {
    const backup = await makeRepo({ secondFlow: true }).exportBudget(
      USER,
      BUDGET,
      [FLOW],
    );
    expect(backup!.flows).toHaveLength(1);
    expect(backup!.flows[0].nm).toBe('Paycheck');
    expect(backup!.backupType).toBe('partial');
  });

  it('treats a selection covering every flow as complete, ignoring unknown ids', async () => {
    const backup = await makeRepo({ secondFlow: true }).exportBudget(
      USER,
      BUDGET,
      [FLOW, FLOW2, '99999999-9999-4999-8999-999999999999'],
    );
    expect(backup!.flows).toHaveLength(2);
    expect(backup!.backupType).toBe('complete');
  });

  it('exports receiptsFirst on a receipts-first budget (D2: the mode must survive backup)', async () => {
    const backup = await makeRepo({ receiptsFirst: true }).exportBudget(
      USER,
      BUDGET,
    );
    expect(backup!.budget.receiptsFirst).toBe(true);
  });

  it('omits receiptsFirst for a classic budget (backup file shape unchanged)', async () => {
    const backup = await makeRepo().exportBudget(USER, BUDGET);
    expect(backup!.budget).not.toHaveProperty('receiptsFirst');
  });

  it("exports a line's printed product code so a restore keeps the identity (migration 132)", async () => {
    const backup = await makeRepo({ withReceipt: true }).exportBudget(
      USER,
      BUDGET,
    );
    const lines = backup!.receipts![0].lines!;
    expect(lines).toHaveLength(2);
    expect(lines[0].upc).toBe('040822346130');
    expect(lines[0].nm).toBe('Sabra Roasted Pine Nut Hummus');
    // A line that printed no code carries none, rather than an empty string.
    expect(lines[1].upc).toBeUndefined();
  });
});

describe('BackupRepository.importBudget (both formats, L7)', () => {
  it('imports a legacy items-keyed file and reports flowCount', async () => {
    const result = await makeRepo().importBudget(
      USER,
      legacyBackup(),
      'Restored',
    );
    expect(result).toMatchObject({
      budgetId: BUDGET,
      flowCount: 1,
      accountCount: 1,
      categoryCount: 1,
    });
    expect(flowRepo.create).toHaveBeenCalledTimes(1);
  });

  it('imports a new flows-keyed file identically', async () => {
    const { items, ...rest } = legacyBackup();
    const result = await makeRepo().importBudget(
      USER,
      { ...rest, flows: items },
      'Restored',
    );
    expect(result.flowCount).toBe(1);
    expect(flowRepo.create).toHaveBeenCalledTimes(1);
  });

  it('dedupes duplicate flow names and auto-creates refs whose first create failed (6.1 fallback branches)', async () => {
    // The 'Savings' account and 'Extra income' category ARE in the backup
    // (the schema refinement requires it), but their bulk-phase create fails
    // (returns null), so the per-flow fallback re-creates them.
    const savingsSeen = { account: 0, category: 0 };
    accountRepo.create.mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (_u: string, data: any) => {
        if (data.nm === 'Savings' && savingsSeen.account++ === 0) return null;
        return { id: data.nm === 'Savings' ? 'acc-sav' : ACC, nm: data.nm };
      }) as never,
    );
    categoryRepo.create.mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (_u: string, data: any) => {
        if (data.nm === 'Extra income' && savingsSeen.category++ === 0)
          return null;
        return {
          id: data.nm === 'Extra income' ? 'cat-extra' : CAT,
          nm: data.nm,
        };
      }) as never,
    );

    const base = legacyBackup();
    const backup = {
      ...base,
      accounts: [
        ...base.accounts,
        { nm: 'Savings', des: '', bal: 0, icn: 'Wallet', typ: 'savings' },
      ],
      categories: [
        ...base.categories,
        { typ: 'I', nm: 'Extra income', icn: 'Cash' },
      ],
      items: [
        base.items[0],
        // duplicate name -> gets a " 2" suffix
        { ...base.items[0] },
        {
          nm: 'Side Salary',
          act: 'Savings',
          cat: 'Extra income',
          sch: [{ amt: 100, rep: false, on: '2026-02-01' }],
        },
      ],
    };
    const result = await makeRepo().importBudget(USER, backup, 'Restored');

    expect(result.flowCount).toBe(3);
    // The fallback create carries the auto-created marker + income type
    expect(accountRepo.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        nm: 'Savings',
        des: 'Auto-created from flow',
      }),
    );
    expect(categoryRepo.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        nm: 'Extra income',
        typ: 'I',
        des: 'Auto-created from flow',
      }),
    );
    const createdNames = flowRepo.create.mock.calls.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (c: any) => c[2].nm,
    );
    expect(createdNames).toEqual(['Paycheck', 'Paycheck 2', 'Side Salary']);

    accountRepo.create.mockImplementation((async () => ({
      id: ACC,
      nm: 'Checking',
    })) as never);
    categoryRepo.create.mockImplementation((async () => ({
      id: CAT,
      nm: 'Salary',
    })) as never);
  });

  it('skips a flow whose account can be neither resolved nor created', async () => {
    accountRepo.create.mockImplementation(
      // 'Vanished' never creates; 'Checking' works
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (_u: string, data: any) =>
        data.nm === 'Checking' ? { id: ACC, nm: 'Checking' } : null) as never,
    );
    const base = legacyBackup();
    const backup = {
      ...base,
      accounts: [
        ...base.accounts,
        { nm: 'Vanished', des: '', bal: 0, icn: 'Wallet', typ: 'checking' },
      ],
      items: [
        base.items[0],
        {
          nm: 'Orphan',
          act: 'Vanished',
          cat: 'Salary',
          sch: [{ amt: 100, rep: false, on: '2026-02-01' }],
        },
      ],
    };
    const result = await makeRepo().importBudget(USER, backup, 'Restored');
    expect(result.flowCount).toBe(1); // Orphan skipped, Paycheck restored
    accountRepo.create.mockImplementation((async () => ({
      id: ACC,
      nm: 'Checking',
    })) as never);
  });

  it('rejects an invalid backup with the validation-error shape', async () => {
    const bad = { ...legacyBackup(), accounts: [] }; // min(1) accounts
    await expect(
      makeRepo().importBudget(USER, bad, 'Restored'),
    ).rejects.toMatchObject({ message: 'Backup validation failed' });
    expect(budgetRepo.create).not.toHaveBeenCalled();
  });

  it('restores a receipts-first backup as a receipts-first budget (D2: restore is a creation entry point)', async () => {
    const base = legacyBackup();
    const backup = {
      ...base,
      budget: { ...base.budget, receiptsFirst: true },
    };
    await makeRepo().importBudget(USER, backup, 'Restored');
    expect(budgetRepo.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ nm: 'Restored', receiptsFirst: true }),
    );
  });

  it('restores a classic backup without a receiptsFirst key (create payload unchanged)', async () => {
    await makeRepo().importBudget(USER, legacyBackup(), 'Restored');
    expect(budgetRepo.create).toHaveBeenCalledTimes(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const createArgs = budgetRepo.create.mock.calls[0] as any[];
    expect(createArgs[1]).not.toHaveProperty('receiptsFirst');
  });
});
