/**
 * Backup / budget-data wire format (Item -> Flow rename, slice 5.1, locked
 * decision L7): EXPORT emits the `flows` array key; IMPORT accepts BOTH the
 * new `flows` key and the legacy `items` key (exported files outlive app
 * sessions, and the AI budget-creation protocol still emits `items`). Every
 * parse canonicalizes onto `flows`, so downstream code has exactly one shape.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  budgetDataSchema,
  legacyItemsKeyToFlows,
  strictBudgetDataSchema,
  validTransferFlows,
} from './index';
import { correctBackupDataDates } from '../backup/backup.schema';

const flow = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});

const backupBase = {
  backupDate: '2026-07-01',
  backupType: 'complete' as const,
  budget: { nm: 'My Budget', cur: 'USD' },
  accounts: [
    { nm: 'Checking', des: '', bal: 100000, icn: '', typ: 'checking' },
  ],
  categories: [{ typ: 'I', nm: 'Salary', icn: '' }],
};

describe('backup import accepts both formats (L7)', () => {
  it('parses a NEW flows-keyed backup file', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      flows: [flow()],
    });
    expect(parsed.flows).toHaveLength(1);
    expect(parsed.flows[0].nm).toBe('Paycheck');
  });

  it('parses an OLD items-keyed backup file onto the canonical flows key', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      items: [flow()],
    });
    expect(parsed.flows).toHaveLength(1);
    expect(parsed.flows[0].nm).toBe('Paycheck');
    expect(parsed).not.toHaveProperty('items');
  });

  it('prefers flows and strips the stray items key when both are present', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      flows: [flow({ nm: 'Canonical' })],
      items: [flow({ nm: 'Stray legacy' })],
    });
    expect(parsed.flows).toHaveLength(1);
    expect(parsed.flows[0].nm).toBe('Canonical');
    expect(parsed).not.toHaveProperty('items');
  });

  it('rejects a backup with neither flows nor items', () => {
    expect(strictBudgetDataSchema.safeParse({ ...backupBase }).success).toBe(
      false,
    );
  });

  it('cross-entity refinements run against the canonical key for BOTH input formats', () => {
    const badFlow = flow({ act: 'No Such Account' });
    expect(
      strictBudgetDataSchema.safeParse({ ...backupBase, flows: [badFlow] })
        .success,
    ).toBe(false);
    expect(
      strictBudgetDataSchema.safeParse({ ...backupBase, items: [badFlow] })
        .success,
    ).toBe(false);
    // Category branch of the same refinement (diagnostics name the flow).
    expect(
      strictBudgetDataSchema.safeParse({
        ...backupBase,
        flows: [flow({ cat: 'No Such Category' })],
      }).success,
    ).toBe(false);
  });
});

describe('AI budget data parse canonicalizes onto flows (creation protocol stays items-keyed)', () => {
  it('parses an items-keyed AI response (the raw Gemini protocol) to flows', () => {
    const parsed = budgetDataSchema.parse({
      ...backupBase,
      items: [flow()],
    }) as { flows: Array<{ nm: string }> };
    expect(parsed.flows).toHaveLength(1);
    expect(parsed.flows[0].nm).toBe('Paycheck');
  });
});

describe('receiptsFirst in backup files (receipt plan 2026-08-06 D2)', () => {
  it('round-trips receiptsFirst on the backup budget (the mode survives backup/restore)', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      budget: { ...backupBase.budget, receiptsFirst: true },
      flows: [flow()],
    });
    expect(parsed.budget.receiptsFirst).toBe(true);
  });

  it('leaves receiptsFirst absent when the backup omits it (classic files unchanged)', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      flows: [flow()],
    });
    expect(parsed.budget.receiptsFirst).toBeUndefined();
  });

  it('rejects a non-boolean receiptsFirst', () => {
    expect(
      strictBudgetDataSchema.safeParse({
        ...backupBase,
        budget: { ...backupBase.budget, receiptsFirst: 'yes' },
        flows: [flow()],
      }).success,
    ).toBe(false);
  });

  it('STRIPS receiptsFirst from AI budget data (AI creation cannot set the mode)', () => {
    const parsed = budgetDataSchema.parse({
      ...backupBase,
      budget: { ...backupBase.budget, receiptsFirst: true },
      items: [flow()],
    }) as { budget: Record<string, unknown> };
    expect(parsed.budget).not.toHaveProperty('receiptsFirst');
  });
});

describe('legacy `int` (Integrated AI) flag in older backup files (migration 141)', () => {
  // Bring Your Own AI is gone and with it the `int` field that recorded which
  // AI path made a budget. Backup files exported before that keep restoring:
  // both budget schemas strip unknown keys, so the field is dropped, not
  // rejected.
  it('a backup carrying int: true still restores, with the field dropped', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      budget: { ...backupBase.budget, ai: true, int: true },
      flows: [flow()],
    }) as { budget: Record<string, unknown> };
    expect(parsed.budget.ai).toBe(true);
    expect(parsed.budget).not.toHaveProperty('int');
  });

  it('the AI creation protocol drops it the same way', () => {
    const parsed = budgetDataSchema.parse({
      ...backupBase,
      budget: { ...backupBase.budget, int: true },
      items: [flow()],
    }) as { budget: Record<string, unknown> };
    expect(parsed.budget).not.toHaveProperty('int');
  });
});

describe('receipt line product code on restore (scan accuracy D1, migration 132)', () => {
  const withReceiptLine = (lineOver: Record<string, unknown>) => ({
    ...backupBase,
    flows: [flow()],
    receipts: [
      {
        mer: 'Walmart',
        dt: '2026-08-09',
        tot: 482,
        lines: [{ line: 1, raw: 'SBR 8OZ PN', tot: 348, ...lineOver }],
      },
    ],
  });

  it('restores a printed code, and a line that prints none', () => {
    const parsed = strictBudgetDataSchema.parse(
      withReceiptLine({ upc: '040822346130' }),
    );
    expect(parsed.receipts?.[0].lines?.[0].upc).toBe('040822346130');
    const bare = strictBudgetDataSchema.parse(withReceiptLine({}));
    expect(bare.receipts?.[0].lines?.[0].upc).toBeUndefined();
  });

  it('refuses a hand-edited backup that puts junk in the code', () => {
    // A backup file is user-editable text. The column is product identity, so
    // restore applies the same contract the editor save does instead of taking
    // whatever the file says.
    for (const upc of ['not-a-code', '', '1499', '08092026']) {
      expect(
        strictBudgetDataSchema.safeParse(withReceiptLine({ upc })).success,
      ).toBe(false);
    }
    expect(
      strictBudgetDataSchema.safeParse(
        withReceiptLine({ upc: '3499', tot: 3499 }),
      ).success,
    ).toBe(false);
  });
});

describe('legacyItemsKeyToFlows', () => {
  it('maps items -> flows only when flows is absent', () => {
    expect(legacyItemsKeyToFlows({ items: [1] })).toEqual({ flows: [1] });
    expect(legacyItemsKeyToFlows({ flows: [2], items: [1] })).toEqual({
      flows: [2],
      items: [1], // dropped later by the schema's .strip()
    });
  });

  it('passes through non-objects and arrays untouched', () => {
    expect(legacyItemsKeyToFlows(null)).toBeNull();
    expect(legacyItemsKeyToFlows('x')).toBe('x');
    expect(legacyItemsKeyToFlows([1, 2])).toEqual([1, 2]);
  });
});

describe('correctBackupDataDates operates on the canonical flows key', () => {
  it('returns corrected schedules under flows', () => {
    const parsed = strictBudgetDataSchema.parse({
      ...backupBase,
      items: [flow()],
    });
    const corrected = correctBackupDataDates(parsed);
    expect(corrected.flows).toHaveLength(1);
    expect(corrected.flows[0].sch[0].beg).toMatch(/^\d{4}-\d{2}-\d{2}/);
  });
});

describe('validTransferFlows logs each invalid transfer with Flow wording', () => {
  it('rejects a transfer-category flow without xfr and a flow whose xfr matches no account', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const data = {
      ...backupBase,
      categories: [
        { typ: 'T', nm: 'Transfers', icn: '' },
        { typ: 'I', nm: 'Salary', icn: '' },
      ],
      flows: [
        flow({ nm: 'Move Money', cat: 'Transfers' }), // transfer, missing xfr
        flow({ nm: 'Paycheck', cat: 'Salary', xfr: 'Nowhere' }), // xfr on non-transfer + unknown account
      ],
    };

    expect(validTransferFlows(data as never)).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Flow "Move Money"'),
    );
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Flow "Paycheck"'),
    );
    consoleError.mockRestore();
  });
});
