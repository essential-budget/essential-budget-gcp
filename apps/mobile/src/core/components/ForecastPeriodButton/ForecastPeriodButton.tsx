import React, { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  DEFAULT_FORECAST_YEARS,
  FORECAST_OPTIONS,
} from '@/features/budget-tracker/services/state';
import ForecastPeriodMenu from '@/features/budget-tracker/planner/components/ForecastPeriodMenu';
import './ForecastPeriodButton.scss';

/** Shown when the stored value matches no option (never expected). */
const DEFAULT_OPTION =
  FORECAST_OPTIONS.find((o) => o.years === DEFAULT_FORECAST_YEARS) ??
  FORECAST_OPTIONS[0];

interface ForecastPeriodButtonProps {
  /** Optional test ID for testing */
  testId?: string;
}

/**
 * ForecastPeriodButton - Self-contained button for selecting forecast period
 *
 * Subscribes to centralized forecastYears state from BudgetTrackerService.
 * When changed, triggers FlowEventCalculator to regenerate events.
 */
export const ForecastPeriodButton: React.FC<ForecastPeriodButtonProps> = ({
  testId,
}) => {
  const { budgetTrackerService } = useApp();
  const [forecastYears, setForecastYears] = useState(DEFAULT_FORECAST_YEARS);
  const [menuOpen, setMenuOpen] = useState(false);

  // Subscribe to centralized forecast years state
  useEffect(() => {
    const subscription = budgetTrackerService.forecastYears$.subscribe(
      (years) => setForecastYears(years),
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const handleForecastChange = (years: number) => {
    budgetTrackerService.setForecastYears(years);
  };

  // The button shows the compact "1 Y" and names the full period ("currently
  // 1 Year") for assistive technology; the menu keeps the full labels. This
  // deliberately reverses audit item P2-8, which had widened the button to
  // "1 Year": the bug report (R006, D-117) asked for the exact "N Y" labels
  // so the toolbar stays compact.
  const option =
    FORECAST_OPTIONS.find((o) => o.years === forecastYears) ?? DEFAULT_OPTION;

  return (
    <>
      <button
        className="forecast-period-button"
        aria-label={`Select forecast period, currently ${option.label}`}
        onClick={() => setMenuOpen(true)}
        data-testid={testId}
      >
        <span className="forecast-period-label">{option.shortLabel}</span>
      </button>
      <ForecastPeriodMenu
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        forecastYears={forecastYears}
        onForecastYearsChange={handleForecastChange}
      />
    </>
  );
};

export default ForecastPeriodButton;
