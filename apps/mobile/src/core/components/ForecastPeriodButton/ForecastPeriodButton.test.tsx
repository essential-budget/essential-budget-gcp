/**
 * ForecastPeriodButton (R006, D-117; plan locked decision L6).
 *
 * The toolbar button shows exactly "N Y" for every forecast period and names
 * the full period for assistive technology ("Select forecast period,
 * currently N Year(s)"). Choosing a period in the REAL ForecastPeriodMenu
 * sends that number of years to the shared forecast state, and the button then
 * shows the matching short label. Only the modal chrome and Ionic's web
 * components are stubbed, so the rows clicked here are the menu's own.
 *
 * This deliberately reverses audit item P2-8, which had widened the button to
 * the full "1 Year": R006a asks for the exact "N Y" labels.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

// A minimal stand-in for BudgetTrackerService's forecast state: one current
// value, subscribers notified on subscribe and on every change, and a
// setForecastYears that records the call and publishes the new value (as the
// real ForecastMonthsState does after persisting it).
const { forecast } = vi.hoisted(() => {
  const listeners = new Set<(years: number) => void>();
  const state = {
    current: 1,
    emit(years: number) {
      state.current = years;
      listeners.forEach((l) => l(years));
    },
    forecastYears$: {
      subscribe(next: (years: number) => void) {
        listeners.add(next);
        next(state.current);
        return { unsubscribe: () => listeners.delete(next) };
      },
    },
    setForecastYears: vi.fn(async (years: number) => {
      state.emit(years);
      return true;
    }),
    reset() {
      listeners.clear();
      state.current = 1;
      state.setForecastYears.mockClear();
    },
  };
  return { forecast: state };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: forecast }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onClose }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <button onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <div role="list">{children}</div>,
  IonItem: ({ children, button, onClick }: any) => (
    <div role={button ? 'button' : 'listitem'} onClick={onClick}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="selected-check" />,
}));

import { ForecastPeriodButton } from './ForecastPeriodButton';

const PERIODS = [
  { years: 1, short: '1 Y', full: '1 Year' },
  { years: 2, short: '2 Y', full: '2 Years' },
  { years: 3, short: '3 Y', full: '3 Years' },
  { years: 4, short: '4 Y', full: '4 Years' },
  { years: 5, short: '5 Y', full: '5 Years' },
] as const;

function forecastButton() {
  return screen.getByRole('button', { name: /^Select forecast period/ });
}

beforeEach(() => {
  forecast.reset();
});

describe('ForecastPeriodButton', () => {
  it.each(PERIODS)(
    'shows exactly $short and names currently $full for $years',
    ({ years, short, full }) => {
      forecast.current = years;
      render(<ForecastPeriodButton testId="forecast-period-btn" />);

      const button = forecastButton();
      expect(button.textContent).toBe(short);
      expect(button).toHaveAccessibleName(
        `Select forecast period, currently ${full}`,
      );
    },
  );

  it.each(PERIODS)(
    'choosing $full in the menu sets $years years and shows $short',
    ({ years, short, full }) => {
      // Start from a different period so the change is observable.
      forecast.current = years === 1 ? 5 : 1;
      render(<ForecastPeriodButton />);

      fireEvent.click(forecastButton());
      const dialog = screen.getByRole('dialog', { name: 'Forecast Period' });
      fireEvent.click(within(dialog).getByText(full, { exact: true }));

      expect(forecast.setForecastYears).toHaveBeenCalledTimes(1);
      expect(forecast.setForecastYears).toHaveBeenCalledWith(years);
      const button = forecastButton();
      expect(button.textContent).toBe(short);
      expect(button).toHaveAccessibleName(
        `Select forecast period, currently ${full}`,
      );
    },
  );

  it('follows a change made elsewhere (the Planner and Reports share it)', () => {
    render(<ForecastPeriodButton />);
    expect(forecastButton().textContent).toBe('1 Y');

    act(() => forecast.emit(3));

    expect(forecastButton().textContent).toBe('3 Y');
    expect(forecastButton()).toHaveAccessibleName(
      'Select forecast period, currently 3 Years',
    );
  });

  it('falls back to the default period for a value no option matches', () => {
    forecast.current = 9;
    render(<ForecastPeriodButton />);

    expect(forecastButton().textContent).toBe('1 Y');
    expect(forecastButton()).toHaveAccessibleName(
      'Select forecast period, currently 1 Year',
    );
  });

  it('keeps the full labels in the menu, never the short ones', () => {
    forecast.current = 2;
    render(<ForecastPeriodButton />);

    fireEvent.click(forecastButton());
    const dialog = screen.getByRole('dialog', { name: 'Forecast Period' });
    const rows = within(dialog)
      .getAllByRole('button')
      .filter((b) => b.textContent !== 'Close')
      .map((b) => b.textContent);

    expect(rows).toEqual(PERIODS.map((p) => p.full));
  });
});
