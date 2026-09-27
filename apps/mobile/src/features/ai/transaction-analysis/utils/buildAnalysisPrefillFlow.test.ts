import { describe, it, expect } from 'vitest';
import {
  CreateFlowSchema,
  DateUtils,
  baseRecurringScheduleSchema,
  type AnalysisFirstOccurrence,
  type AnalysisNewFlow,
} from '@my-eb-app/shared';
import type { Account, Category } from '@my-eb-app/shared/types/budget-tracker';
import { buildAnalysisPrefillFlow } from './buildAnalysisPrefillFlow';

const accounts = [
  { id: 'acc-checking', nm: 'Everyday Checking' },
  { id: 'acc-card', nm: 'Credit Card' },
] as Account[];

const categories = [
  { id: 'cat-e-medical', nm: 'Medical', typ: 'E' },
  {
    id: 'cat-e-bills',
    nm: 'Bills',
    typ: 'E',
    children: [{ id: 'cat-e-phone', nm: 'Phone', typ: 'E' }],
  },
  { id: 'cat-i-medical', nm: 'Medical', typ: 'I' },
] as Category[];

const candidate: AnalysisFirstOccurrence = {
  txId: 'tx-dentist',
  nm: 'Bright Smiles Dental',
  bnk: 'Bright Smiles Dental',
  act: 'Credit Card',
  cat: 'Medical',
  amt: 18500,
  typ: 'E',
  date: '2026-08-28',
  reason: 'Seen once in the last 90 days',
};

const today = DateUtils.toDateAtNoon('2026-09-26');
const ymd = (d: Date) => DateUtils.toDateOnlyString(d);

describe('buildAnalysisPrefillFlow', () => {
  it('builds an unsaved flow from a payment seen once, scheduled from its date', () => {
    const flow = buildAnalysisPrefillFlow({
      suggestion: candidate,
      freq: 'quarterly',
      anchorDate: candidate.date,
      budgetId: 'budget-1',
      accounts,
      categories,
      today,
    });

    expect(flow).toMatchObject({
      id: '',
      bgt: 'budget-1',
      nm: 'Bright Smiles Dental',
      bnk: 'Bright Smiles Dental',
      act: 'acc-card',
      cat: 'cat-e-medical',
      auto: false,
    });
    expect(flow.plaidStreamId).toBeUndefined();
    expect(flow.sch).toHaveLength(1);
    expect(flow.sch[0]).toMatchObject({
      id: '',
      amt: 18500,
      rep: true,
      weekly: false,
      evy: 3,
      dts: [28],
    });
    expect(ymd(flow.sch[0].beg as Date)).toBe('2026-11-28');
  });

  it('biweekly from a payment seen once is weekly, every 2, on its weekday', () => {
    // 2026-09-10 is a Thursday: schedule day 5.
    const flow = buildAnalysisPrefillFlow({
      suggestion: candidate,
      freq: 'biweekly',
      anchorDate: '2026-09-10',
      budgetId: 'budget-1',
      accounts,
      categories,
      today,
    });
    expect(flow.sch[0]).toMatchObject({ weekly: true, evy: 2, dys: [5] });
    expect(ymd(flow.sch[0].beg as Date) >= ymd(today)).toBe(true);
  });

  it('passes the shared create-flow and recurring schedule schemas', () => {
    for (const freq of [
      'weekly',
      'biweekly',
      'semi_monthly',
      'monthly',
      'quarterly',
      'annually',
    ] as const) {
      const flow = buildAnalysisPrefillFlow({
        suggestion: candidate,
        freq,
        anchorDate: candidate.date,
        budgetId: 'budget-1',
        accounts,
        categories,
        today,
      });
      const schedule = { ...flow.sch[0], beg: ymd(flow.sch[0].beg as Date) };
      expect(baseRecurringScheduleSchema.safeParse(schedule).success).toBe(
        true,
      );
      const { id: _id, bgt: _bgt, upd: _upd, sort: _sort, ...body } = flow;
      expect(
        CreateFlowSchema.safeParse({ ...body, sch: [schedule] }).success,
      ).toBe(true);
    }
  });

  it('keeps a stream suggestion on the fixed defaults and carries its stream id', () => {
    const stream: AnalysisNewFlow = {
      nm: 'Spotify',
      bnk: 'Spotify',
      act: 'Everyday Checking',
      amt: 1199,
      freq: 'monthly',
      rng: true,
      typ: 'E',
      pld: 'stream-spotify',
      reason: 'Detected as a recurring monthly charge from Plaid',
    };
    const flow = buildAnalysisPrefillFlow({
      suggestion: stream,
      freq: stream.freq,
      budgetId: 'budget-1',
      accounts,
      categories,
      today,
    });
    expect(flow).toMatchObject({
      act: 'acc-checking',
      cat: '',
      plaidStreamId: 'stream-spotify',
      prg: true,
      rng: true,
    });
    expect(flow.sch[0].dts).toEqual([1]);
    expect(ymd(flow.sch[0].beg as Date)).toBe('2026-10-01');
  });

  it('resolves a nested category by name and never crosses income and expense', () => {
    const phone = buildAnalysisPrefillFlow({
      suggestion: { ...candidate, cat: 'Phone' },
      freq: 'monthly',
      budgetId: 'b',
      accounts,
      categories,
      today,
    });
    expect(phone.cat).toBe('cat-e-phone');

    const income = buildAnalysisPrefillFlow({
      suggestion: { ...candidate, typ: 'I' },
      freq: 'monthly',
      budgetId: 'b',
      accounts,
      categories,
      today,
    });
    expect(income.cat).toBe('cat-i-medical');

    const unknown = buildAnalysisPrefillFlow({
      suggestion: { ...candidate, cat: 'GENERAL_SERVICES', act: 'Gone' },
      freq: 'monthly',
      budgetId: 'b',
      accounts,
      categories,
      today,
    });
    expect(unknown.cat).toBe('');
    expect(unknown.act).toBe('');
  });
});
