import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import {
  BudgetAnalysisResponseSchema,
  CreateFlowSchema,
  DateUtils,
  NumberUtils,
  type AnalysisFirstOccurrence,
} from '@my-eb-app/shared';
import type {
  Account,
  Category,
  Flow,
} from '@my-eb-app/shared/types/budget-tracker';
// The analysis response the backend compute function produced for its main
// fixture (slice R004.2), so this test renders real backend output.
import fixtureJson from '../../../../../../../packages/shared/src/__fixtures__/compare-budget-first-occurrences.response.json';

// The dialog saves through the budget tracker service and then calls onSaved,
// the way FlowEditModal does; the section itself must never save.
const { mockSaveFlow, mockModalProps } = vi.hoisted(() => ({
  mockSaveFlow: vi.fn(),
  mockModalProps: vi.fn(),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({
      isOpen,
      onClose,
      onSaved,
      flow,
    }: {
      isOpen: boolean;
      onClose: () => void;
      onSaved?: () => void;
      flow?: Flow;
    }) => {
      if (!isOpen) return null;
      mockModalProps({ flow });
      return (
        <div data-testid="flow-edit-modal">
          <button onClick={onClose}>Close dialog</button>
          <button
            onClick={() => {
              mockSaveFlow(flow);
              onSaved?.();
              onClose();
            }}
          >
            Save dialog
          </button>
        </div>
      );
    },
  }),
);

// Native stand-ins for the Ionic controls jsdom cannot drive: a <select>
// with the placeholder as its empty option, and a real disabled <button>.
vi.mock('@ionic/react', async () => {
  const actual =
    await vi.importActual<typeof import('@ionic/react')>('@ionic/react');
  return {
    ...actual,
    IonSelect: ({
      children,
      value,
      placeholder,
      onIonChange,
      ...rest
    }: {
      children: React.ReactNode;
      value?: string;
      placeholder?: string;
      onIonChange?: (e: { detail: { value: string } }) => void;
      'aria-label'?: string;
    }) => (
      <select
        aria-label={rest['aria-label']}
        value={value ?? ''}
        onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
      >
        <option value="" disabled>
          {placeholder}
        </option>
        {children}
      </select>
    ),
    IonSelectOption: ({
      children,
      value,
    }: {
      children: React.ReactNode;
      value: string;
    }) => <option value={value}>{children}</option>,
    IonButton: ({
      children,
      onClick,
      disabled,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import { FirstOccurrenceSection } from './FirstOccurrenceSection';

const fixture = BudgetAnalysisResponseSchema.parse(fixtureJson);
const candidates = fixture.firstOccurrences ?? [];

const accounts = [
  { id: 'acc-checking', nm: 'Everyday Checking' },
  { id: 'acc-card', nm: 'Credit Card' },
] as Account[];
const categories = [] as Category[];

// Saturday 2026-09-26, local noon.
const TODAY = DateUtils.toDateAtNoon('2026-09-26');
const ymd = (d: Date) => DateUtils.toDateOnlyString(d);

function renderSection(
  overrides: Partial<{
    candidates: AnalysisFirstOccurrence[];
    truncated: boolean;
    onDismiss: (txId: string) => void;
  }> = {},
) {
  const onDismiss = overrides.onDismiss ?? vi.fn();
  render(
    <FirstOccurrenceSection
      candidates={overrides.candidates ?? candidates}
      truncated={overrides.truncated ?? false}
      onDismiss={onDismiss}
      accounts={accounts}
      categories={categories}
      budgetId="budget-1"
      currency="USD"
    />,
  );
  return { onDismiss };
}

const byName = (nm: string) => candidates.find((c) => c.nm === nm)!;
const rowFor = (nm: string) => {
  const row = screen.getByText(nm).closest('ion-item');
  if (!(row instanceof HTMLElement)) throw new Error(`no row for ${nm}`);
  return within(row);
};
const chooseCadence = (nm: string, value: string) =>
  fireEvent.change(
    rowFor(nm).getByRole('combobox', { name: `How often does ${nm} repeat?` }),
    { target: { value } },
  );
const lastPrefill = (): Flow => {
  const calls = mockModalProps.mock.calls;
  return calls[calls.length - 1][0].flow;
};

describe('FirstOccurrenceSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders every candidate of the shared backend response fixture', () => {
    expect(candidates.length).toBeGreaterThan(0);
    renderSection();

    expect(screen.getByText('Seen Once')).toBeTruthy();
    expect(
      screen.getByText(/seen only once in the last 90 days and may not repeat/),
    ).toBeTruthy();
    for (const c of candidates) {
      const row = rowFor(c.nm);
      expect(
        row.getByText(
          new RegExp(
            NumberUtils.formatCurrency(c.amt, 'USD').replace(/[$.]/g, '\\$&'),
          ),
        ),
      ).toBeTruthy();
      expect(
        row.getByText(
          new RegExp(DateUtils.formatDate(DateUtils.toDateAtNoon(c.date))),
        ),
      ).toBeTruthy();
      expect(row.getByText(c.act)).toBeTruthy();
    }
    // Income is labeled; expenses are not.
    expect(rowFor('Acme Payroll').getByText(/· Income/)).toBeTruthy();
    expect(rowFor('Google').queryByText(/· Income/)).toBeNull();
  });

  it('offers the six cadences and no preselected value', () => {
    renderSection();
    const select = rowFor('Google').getByRole('combobox');
    expect((select as HTMLSelectElement).value).toBe('');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'How often?',
      'Weekly',
      'Every 2 weeks',
      'Twice a month',
      'Monthly',
      'Quarterly',
      'Yearly',
    ]);
  });

  it('keeps Add disabled until a cadence is chosen', () => {
    renderSection();
    const add = rowFor('Google').getByRole('button', { name: 'Add' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(add);
    expect(screen.queryByTestId('flow-edit-modal')).toBeNull();

    chooseCadence('Google', 'monthly');
    expect((add as HTMLButtonElement).disabled).toBe(false);
    // Choosing a cadence on one row does not enable another.
    const other = rowFor('JOHN SMITH').getByRole('button', { name: 'Add' });
    expect((other as HTMLButtonElement).disabled).toBe(true);
  });

  it('ignores a select value outside the cadence list', () => {
    renderSection();
    chooseCadence('Google', 'fortnightly');
    const add = rowFor('Google').getByRole('button', { name: 'Add' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
  });

  it('Add opens the dialog with a prefill anchored on the payment date, and saves nothing', () => {
    renderSection();
    const dentist = byName('Bright Smiles Dental');
    chooseCadence(dentist.nm, 'quarterly');
    fireEvent.click(rowFor(dentist.nm).getByRole('button', { name: 'Add' }));

    expect(screen.getByTestId('flow-edit-modal')).toBeTruthy();
    expect(mockSaveFlow).not.toHaveBeenCalled();

    const flow = lastPrefill();
    expect(flow).toMatchObject({
      id: '',
      bgt: 'budget-1',
      nm: dentist.nm,
      bnk: dentist.bnk,
      act: 'acc-card',
    });
    // Paid Aug 28 (fixture), quarterly: the 28th, first one on or after today.
    expect(flow.sch[0]).toMatchObject({
      amt: dentist.amt,
      weekly: false,
      evy: 3,
      dts: [Number(dentist.date.slice(8))],
    });
    const beg = ymd(flow.sch[0].beg as Date);
    expect(beg >= ymd(TODAY)).toBe(true);
    expect(beg).toBe('2026-11-28');

    const { id: _i, bgt: _b, upd: _u, sort: _s, ...body } = flow;
    expect(
      CreateFlowSchema.safeParse({
        ...body,
        sch: [{ ...flow.sch[0], beg }],
      }).success,
    ).toBe(true);
  });

  it('Add on a fixture candidate prefills bnk with the candidate match text', () => {
    renderSection();
    for (const c of candidates) {
      chooseCadence(c.nm, 'monthly');
      fireEvent.click(rowFor(c.nm).getByRole('button', { name: 'Add' }));
      expect(lastPrefill().bnk).toBe(c.bnk);
      fireEvent.click(screen.getByText('Close dialog'));
    }
    expect(mockSaveFlow).not.toHaveBeenCalled();
  });

  it('biweekly gives a weekly, every-2-weeks schedule on the payment weekday', () => {
    renderSection();
    const zelle = byName('JOHN SMITH'); // 2026-09-10, a Thursday
    chooseCadence(zelle.nm, 'biweekly');
    fireEvent.click(rowFor(zelle.nm).getByRole('button', { name: 'Add' }));

    const expectedDay = DateUtils.toDateAtNoon(zelle.date).getDay() + 1;
    expect(lastPrefill().sch[0]).toMatchObject({
      weekly: true,
      evy: 2,
      dys: [expectedDay],
    });
    expect(ymd(lastPrefill().sch[0].beg as Date) >= ymd(TODAY)).toBe(true);
  });

  it('Close leaves the row and saves nothing', () => {
    const { onDismiss } = renderSection();
    chooseCadence('Google', 'monthly');
    fireEvent.click(rowFor('Google').getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByText('Close dialog'));

    expect(screen.queryByTestId('flow-edit-modal')).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(mockSaveFlow).not.toHaveBeenCalled();
    expect(screen.getByText('Google')).toBeTruthy();
  });

  it('saving dismisses exactly that row and saves once', () => {
    const { onDismiss } = renderSection();
    chooseCadence('Google', 'monthly');
    fireEvent.click(rowFor('Google').getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByText('Save dialog'));

    expect(mockSaveFlow).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(byName('Google').txId);
    expect(screen.queryByTestId('flow-edit-modal')).toBeNull();
  });

  it('Not recurring hides the row and saves nothing', () => {
    const { onDismiss } = renderSection();
    fireEvent.click(
      rowFor('Acme Payroll').getByRole('button', { name: 'Not recurring' }),
    );

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(byName('Acme Payroll').txId);
    expect(mockSaveFlow).not.toHaveBeenCalled();
    expect(screen.queryByTestId('flow-edit-modal')).toBeNull();
  });

  it('shows the truncation note only when the list was capped', () => {
    renderSection({ truncated: false });
    expect(screen.queryByText('Showing the 100 most recent.')).toBeNull();
  });

  it('shows the truncation note when the analysis flags it', () => {
    renderSection({ truncated: true });
    expect(screen.getByText('Showing the 100 most recent.')).toBeTruthy();
  });

  it('renders no group when there are no candidates', () => {
    renderSection({ candidates: [] });
    expect(screen.queryByText('Seen Once')).toBeNull();
  });
});
