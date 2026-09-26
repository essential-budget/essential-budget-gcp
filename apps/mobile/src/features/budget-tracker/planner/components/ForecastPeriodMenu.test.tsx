/**
 * ForecastPeriodMenu (R006, plan locked decision L6).
 *
 * Only the toolbar button abbreviates the period ("1 Y"); the Forecast Period
 * dialog keeps the full labels, "1 Year" to "5 Years", in order, marks the
 * current one, and reports the chosen number of years.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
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

import ForecastPeriodMenu from './ForecastPeriodMenu';

const FULL_LABELS = ['1 Year', '2 Years', '3 Years', '4 Years', '5 Years'];

function renderMenu(forecastYears = 1) {
  const onForecastYearsChange = vi.fn();
  render(
    <ForecastPeriodMenu
      isOpen
      onClose={vi.fn()}
      forecastYears={forecastYears}
      onForecastYearsChange={onForecastYearsChange}
    />,
  );
  const dialog = screen.getByRole('dialog', { name: 'Forecast Period' });
  return { dialog, onForecastYearsChange };
}

describe('ForecastPeriodMenu', () => {
  it('lists the full labels "1 Year" to "5 Years", in order', () => {
    const { dialog } = renderMenu();
    const rows = within(dialog)
      .getAllByRole('button')
      .map((row) => row.textContent);

    expect(rows).toEqual(FULL_LABELS);
    expect(dialog).not.toHaveTextContent(/\b\d Y\b/);
  });

  it.each([1, 2, 3, 4, 5])('checks only the current period (%i)', (years) => {
    const { dialog } = renderMenu(years);
    const rows = within(dialog).getAllByRole('button');

    rows.forEach((row, i) => {
      const check = within(row).queryByTestId('selected-check');
      if (i + 1 === years) expect(check).not.toBeNull();
      else expect(check).toBeNull();
    });
  });

  it.each(FULL_LABELS.map((label, i) => [label, i + 1] as const))(
    'choosing "%s" reports %i years',
    (label, years) => {
      const { dialog, onForecastYearsChange } = renderMenu(years === 1 ? 2 : 1);
      fireEvent.click(within(dialog).getByText(label, { exact: true }));

      expect(onForecastYearsChange).toHaveBeenCalledTimes(1);
      expect(onForecastYearsChange).toHaveBeenCalledWith(years);
    },
  );
});
