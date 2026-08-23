/**
 * The forecast period control shows the period in words ("1 Year"), not the
 * "1Y" glyph it used to box in the toolbar: a cryptic abbreviation in visible
 * UI (audit P2-8, presentation pass 5.1). The menu lists the same labels.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {
      forecastYears$: {
        subscribe: (next: (years: number) => void) => {
          next(2);
          return { unsubscribe: () => undefined };
        },
      },
      setForecastYears: vi.fn(),
    },
  }),
}));

vi.mock(
  '@/features/budget-tracker/planner/components/ForecastPeriodMenu',
  () => ({ default: () => null }),
);

import { ForecastPeriodButton } from './ForecastPeriodButton';

describe('ForecastPeriodButton', () => {
  it('shows the period in words, not the short glyph', () => {
    render(<ForecastPeriodButton />);
    const button = screen.getByRole('button', {
      name: 'Select forecast period',
    });
    expect(button).toHaveTextContent('2 Years');
    expect(button).not.toHaveTextContent('2Y');
  });
});
